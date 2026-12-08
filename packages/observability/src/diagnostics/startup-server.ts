/**
 * A listener for a process that cannot start.
 *
 * When configuration is incomplete these services throw and exit. That is
 * correct — a half-configured API must not serve anything — but it produces the
 * least useful possible symptom: the platform's router finds no upstream and
 * shows a bare `Bad Gateway`, which says only that something is wrong and
 * nothing about what. The reason exists, in the container's runtime log, in a
 * place an operator working from a browser may not be able to reach.
 *
 * So instead of exiting silently, the process binds this and serves its own
 * diagnosis. Every response is 503: the service genuinely is unavailable, the
 * platform should keep treating it as unhealthy, and nothing here pretends
 * otherwise. What changes is that the operator can read the reason by opening
 * the URL they already have.
 *
 * **What it discloses, and why that is acceptable.** The body lists variable
 * *names* and the rules they broke — never values, because the collectors that
 * produce these strings never include them. It reveals that a deployment is
 * misconfigured and roughly what it is built from. Against that: the service is
 * already down and serving nothing, and the alternative is an operator unable
 * to deploy at all. It is gone on the next deploy after configuration is
 * complete, because the process then starts normally and this is never
 * constructed.
 *
 * It is deliberately not a permanent debug endpoint. It exists only on the path
 * where the process would otherwise have died.
 *
 * **It does not retry, and the page says so.** The process that binds this has
 * already failed to start; nothing here re-attempts it, so a deployment stays
 * on this page after the underlying fault is fixed until someone redeploys.
 * The wording used to be "served only while configuration is incomplete",
 * which reads as a promise that it clears itself — and cost a real deployment
 * an hour of looking at a stale message about a password that had since been
 * corrected.
 */
import { createServer, type Server } from "node:http";

export interface StartupDiagnosticServerInput {
  readonly service: string;
  readonly port: number;
  readonly host?: string;
  /** Variable names and broken rules. Never values. */
  readonly problems: readonly string[];
  /** Where an operator should look. A doc path, not a log location. */
  readonly documentation?: string;
  readonly onListening?: (port: number) => void;
}

export function startStartupDiagnosticServer(input: StartupDiagnosticServerInput): Server {
  const { service, port, host = "0.0.0.0", problems, documentation, onListening } = input;

  const server = createServer((request, response) => {
    const wantsJson = (request.headers.accept ?? "").includes("application/json");

    const body = wantsJson
      ? JSON.stringify({
          status: "misconfigured",
          service,
          problems,
          ...(documentation ? { documentation } : {}),
          /*
           * The same envelope every other error uses.
           *
           * This listener answers *every* request, including the API calls a
           * frontend makes. Those clients read `error.code` and `error.message`
           * and fall back to the bare status when neither is present — so the
           * diagnosis was sitting in the response body while the screen showed
           * only "HTTP_503", which is exactly the dead end this whole file
           * exists to prevent. The problems are already free of values, so
           * putting them in `message` discloses nothing the body did not.
           */
          error: {
            code: "SERVICE_NOT_CONFIGURED",
            message: `${service} cannot start. ${problems.join(" ")}`,
          },
        })
      : [
          `${service} cannot start.`,
          "",
          `${problems.length} configuration problem(s):`,
          ...problems.map((problem) => `  - ${problem}`),
          "",
          documentation ? `See ${documentation}` : "",
          "Fixing the above does not clear this page on its own — this process already",
          "failed to start and does not retry. Redeploy the service afterwards.",
        ].join("\n");

    response.writeHead(503, {
      "content-type": wantsJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      // Nothing here should ever be framed, indexed or linked from elsewhere.
      "x-frame-options": "DENY",
      "x-robots-tag": "noindex",
      "referrer-policy": "no-referrer",
    });
    response.end(body);
  });

  server.on("error", () => {
    // Binding failed as well. Nothing further can be done from inside the
    // process; the runtime log remains the only channel.
  });

  server.listen(port, host, () => onListening?.(port));
  return server;
}
