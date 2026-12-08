/**
 * The worker's scheduler.
 *
 * One loop per pass, and a rule: a pass that throws is logged and the loop
 * continues. A worker that dies on the first transient database error stops
 * every projection in the deployment, and the failure mode of a stale read
 * model is visible on screen — the freshness banner says so — while the failure
 * mode of a dead worker is silence.
 *
 * Passes are serialized against each other, so a slow rebuild never overlaps
 * the next tick. `stop()` waits for a pass that has already started and does
 * not begin one that was merely queued: work underway finishes, so no rebuild
 * is left half-written, and a shutdown under load still terminates.
 */
export interface SchedulerPass {
  readonly name: string;
  readonly intervalMs: number;
  run(): Promise<void>;
}

export interface SchedulerDeps {
  /** Injected so a test can drive time rather than wait for it. */
  readonly setTimer?: (handler: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly onError?: (pass: string, error: unknown) => void;
}

export interface RunningScheduler {
  stop(): Promise<void>;
  /** Runs every pass once, in order. Exposed so a test needs no timers. */
  runOnce(): Promise<void>;
}

export function startScheduler(
  passes: readonly SchedulerPass[],
  deps: SchedulerDeps = {},
): RunningScheduler {
  const setTimer =
    deps.setTimer ??
    ((handler, ms) => {
      const handle = setInterval(handler, ms);
      // Unrefed where the runtime supports it, so a scheduler alone does not
      // hold the process open. The handle itself is still what `stop()` clears.
      (handle as { unref?: () => void }).unref?.();
      return handle;
    });
  const clearTimer = deps.clearTimer ?? ((handle) => clearInterval(handle as never));

  let stopped = false;
  let inFlight: Promise<void> = Promise.resolve();

  async function runPass(pass: SchedulerPass): Promise<void> {
    if (stopped) return;

    try {
      await pass.run();
    } catch (error) {
      // Never rethrown: see the note above about which failure is louder.
      (deps.onError ?? defaultOnError)(pass.name, error);
    }
  }

  const handles = passes.map((pass) =>
    setTimer(() => {
      inFlight = inFlight.then(() => runPass(pass));
    }, pass.intervalMs),
  );

  return {
    async stop() {
      stopped = true;
      for (const handle of handles) clearTimer(handle);
      await inFlight;
    },

    async runOnce() {
      for (const pass of passes) {
        await runPass(pass);
      }
    },
  };
}

function defaultOnError(pass: string, error: unknown): void {
  console.error(JSON.stringify({
    level: "error",
    service: "procli-worker",
    event: "scheduler_pass_failed",
    pass,
    errorType: error instanceof Error ? error.name : "UnknownError",
  }));
}
