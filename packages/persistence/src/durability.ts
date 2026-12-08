/**
 * Durability marking for composed adapters.
 *
 * Phase 3 removed the in-memory adapters from the API's production composition.
 * The marking exists so that removal cannot quietly come back: an in-memory
 * adapter and a Postgres one satisfy the same interface by design — that is the
 * point of the port — so nothing in the type system distinguishes the
 * composition that survives a restart from the one that does not.
 *
 * A durable adapter therefore carries a mark naming what backs it. The startup
 * assertion refuses to boot a production process when a required port is
 * unmarked, which turns "someone swapped a store while debugging" from a
 * silent data-loss bug into a failed deploy.
 *
 * The mark is a non-enumerable symbol property, so it does not show up in
 * serialization, spreads, or test snapshots of an adapter.
 */

const DURABLE_BACKING = Symbol.for("procli.persistence.durableBacking");

/**
 * Records what durable service backs an adapter, and returns it unchanged.
 *
 * `backing` is a short name for the operator reading a startup failure —
 * "postgres", or the name of an explicitly configured external service.
 */
export function markDurable<T extends object>(adapter: T, backing: string): T {
  Object.defineProperty(adapter, DURABLE_BACKING, {
    value: backing,
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return adapter;
}

/** The durable backing behind an adapter, or null when it has none. */
export function durableBacking(adapter: unknown): string | null {
  if (typeof adapter !== "object" || adapter === null) return null;
  const value = (adapter as Record<symbol, unknown>)[DURABLE_BACKING];
  return typeof value === "string" ? value : null;
}

/**
 * Marks an adapter durable exactly when the thing it delegates to is.
 *
 * The store-backed read models are the case this exists for: each one is a thin
 * wrapper that opens a unit of work on whichever collaboration store it was
 * given, so it is durable when that store is Postgres and not durable when it
 * is the in-memory store. Marking the wrapper unconditionally would make the
 * startup assertion pass while the process ran entirely on memory, which is the
 * exact failure the assertion exists to catch.
 */
export function inheritDurability<T extends object>(adapter: T, source: unknown): T {
  const backing = durableBacking(source);
  return backing ? markDurable(adapter, backing) : adapter;
}

export interface DurabilityCheckResult {
  readonly ok: boolean;
  /** Port names that carry no durable backing, in the order they were given. */
  readonly missing: readonly string[];
  /** Every port that is durable, and what backs it. */
  readonly satisfied: readonly { readonly port: string; readonly backing: string }[];
}

/**
 * Checks that every named port is backed by a durable service.
 *
 * Deliberately reports *all* missing ports rather than throwing on the first:
 * an operator who has misconfigured two adapters should learn that from one
 * failed boot, not from two.
 */
export function checkDurability(
  ports: Readonly<Record<string, unknown>>,
): DurabilityCheckResult {
  const missing: string[] = [];
  const satisfied: { port: string; backing: string }[] = [];

  for (const [port, adapter] of Object.entries(ports)) {
    const backing = durableBacking(adapter);
    if (backing) satisfied.push({ port, backing });
    else missing.push(port);
  }

  return { ok: missing.length === 0, missing, satisfied };
}

/**
 * Refuses to continue when a required port is not durable.
 *
 * The message names the ports rather than the values behind them, so a startup
 * log never carries a connection string or any other adapter internals.
 */
export function assertDurableComposition(
  ports: Readonly<Record<string, unknown>>,
): DurabilityCheckResult {
  const result = checkDurability(ports);

  if (!result.ok) {
    throw new Error(
      `Refusing to start: these ports have no durable backing — ${result.missing.join(", ")}. ` +
        "In-memory adapters are for tests and explicitly selected local development only.",
    );
  }

  return result;
}
