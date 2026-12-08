/**
 * Proves the runtime role can actually log in with the configured password.
 *
 * The schema task can create a role, grant it everything, and report success
 * while every service still fails to start — because what the services use is
 * not the role and the password separately, it is a connection URL somebody
 * assembled from them by hand. Two things go wrong there and neither is visible
 * from either side:
 *
 *   - the URL still carries a previous password, so the services authenticate
 *     as a credential that no longer exists;
 *   - the password contains a character that means something in a URI — `@`,
 *     `:`, `/`, `?`, `#`, `%` — and pasting it raw silently truncates or
 *     misparses it, so the URL is wrong even though the value was copied
 *     correctly.
 *
 * Both surface identically, as `password authentication failed`, and both look
 * like the database is broken rather than the string being wrong. So this
 * connects as the role, with the password, the way a service would.
 *
 * It never prints the password. What it prints is whether the login worked and
 * whether the value needs percent-encoding before it goes in a URL.
 */
import { loadPgPoolConstructor } from "./pg-pool";

export interface AppLoginCheck {
  readonly ok: boolean;
  readonly roleName: string;
  /** True when the raw value cannot be pasted into a URL unescaped. */
  readonly needsEncoding: boolean;
  readonly detail: string;
}

/** The characters that change a URI's meaning, so must be escaped in one. */
export function needsPercentEncoding(value: string): boolean {
  return encodeURIComponent(value) !== value;
}

/**
 * Rebuilds the admin URL as the runtime role.
 *
 * Deriving host, port and database from the admin URL rather than asking for
 * them again is deliberate: the two must point at the same database for the
 * check to mean anything, and a second set of variables is a second thing to
 * get wrong.
 */
export function runtimeConnectionUrl(adminUrl: string, roleName: string, password: string): string {
  const url = new URL(adminUrl);
  // The URL setters percent-encode already. Encoding first would double-encode
  // any reserved character, so a password containing one would be sent wrong
  // and this check would fail against a role whose password is correct.
  url.username = roleName;
  url.password = password;
  return url.toString();
}

/**
 * A connection string with nothing secret in it.
 *
 * `password authentication failed for user "x"` names the role and nothing
 * else, so two connections that differ in database, host or TLS look identical
 * in the failure. Postgres matches `pg_hba.conf` on database and address as
 * well as role, so those differences decide whether the same credential is
 * accepted — which makes them the first thing worth comparing and the one thing
 * the error never says.
 */
export function describeConnection(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    const database = decodeURIComponent(url.pathname.replace(/^\//, "")) || "(none)";
    const sslmode = url.searchParams.get("sslmode") ?? "(unset)";
    return (
      `role=${decodeURIComponent(url.username) || "(none)"} ` +
      `host=${url.hostname}:${url.port || "5432"} ` +
      `database=${database} sslmode=${sslmode}`
    );
  } catch {
    return "(unparseable connection string)";
  }
}

/**
 * What a failing DATABASE_URL says about its password, without printing it.
 *
 * `password authentication failed` is the same message whichever of the two
 * mistakes was made, and the operator cannot tell them apart by reading the URL
 * either — a stale password and a correctly copied one that needed escaping
 * both look like a plausible secret. But the check already holds the value the
 * role was provisioned with, so it can compare the two and say which it is.
 *
 * Nothing here is logged verbatim. The comparisons are equality tests; what
 * comes back is a verdict.
 */
export type RuntimePasswordVerdict = "matches" | "unescaped" | "differs" | "unparseable";

export function diagnoseRuntimeUrlPassword(
  connectionString: string,
  expectedPassword: string,
): RuntimePasswordVerdict {
  let raw: string;
  try {
    raw = new URL(connectionString).password;
  } catch {
    return "unparseable";
  }

  // The raw form is what the URL literally carries; the decoded form is what
  // the driver will send. A password pasted in unescaped is equal to the raw
  // form and not to the decoded one.
  if (raw === expectedPassword && needsPercentEncoding(expectedPassword)) {
    return "unescaped";
  }

  try {
    // A stray `%` makes this throw, which is itself a raw paste of a password
    // that needed escaping.
    if (decodeURIComponent(raw) === expectedPassword) {
      return "matches";
    }
  } catch {
    return needsPercentEncoding(expectedPassword) ? "unescaped" : "differs";
  }

  return "differs";
}

/**
 * The fields two connection strings disagree on.
 *
 * Postgres matches `pg_hba.conf` on database and address as well as role, so a
 * difference in any of these can refuse a credential that is otherwise right.
 * Listing only the ones that actually differ matters: naming all four when all
 * four are identical sends the operator to check things that are already
 * correct, and reads as though the check does not know either.
 */
export function connectionDifferences(left: string, right: string): string[] {
  const parse = (value: string): Record<string, string> | undefined => {
    try {
      const url = new URL(value);
      return {
        role: decodeURIComponent(url.username),
        host: `${url.hostname}:${url.port || "5432"}`,
        database: decodeURIComponent(url.pathname.replace(/^\//, "")),
        sslmode: url.searchParams.get("sslmode") ?? "(unset)",
      };
    } catch {
      return undefined;
    }
  };

  const a = parse(left);
  const b = parse(right);
  if (!a || !b) {
    return [];
  }

  return Object.keys(a).filter((field) => a[field] !== b[field]);
}

/** Opens the given connection string exactly as given, and reports the outcome. */
export async function verifyConnection(
  connectionString: string,
): Promise<{ ok: boolean; error?: string }> {
  const Pool = await loadPgPoolConstructor();
  const pool = new Pool({ connectionString });

  try {
    await pool.query("select 1");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "unknown error" };
  } finally {
    await (pool as { end?: () => Promise<void> }).end?.();
  }
}

export async function verifyAppLogin(input: {
  adminUrl: string;
  roleName: string;
  password: string;
}): Promise<AppLoginCheck> {
  const needsEncoding = needsPercentEncoding(input.password);
  const Pool = await loadPgPoolConstructor();
  const pool = new Pool({
    connectionString: runtimeConnectionUrl(input.adminUrl, input.roleName, input.password),
  });

  try {
    const result = await pool.query<{ role: string }>("select current_user as role");
    const role = result.rows[0]?.role ?? "";
    return {
      ok: true,
      roleName: input.roleName,
      needsEncoding,
      detail:
        `Connected as ${role}.` +
        (needsEncoding
          ? " NOTE: this password contains characters that must be percent-encoded in a connection URL. " +
            "Pasting it raw into DATABASE_URL will not work, even though it is the right password."
          : " DATABASE_URL on every service must carry this same password."),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    return {
      ok: false,
      roleName: input.roleName,
      needsEncoding,
      detail:
        `Could not log in as ${input.roleName}: ${message}. ` +
        "The role's password is not the value in PROCLI_APP_ROLE_PASSWORD. " +
        "Set PROCLI_APP_ROLE_ROTATE_PASSWORD=1 to make it so, then update DATABASE_URL on every service.",
    };
  } finally {
    // The pool type here is the minimal shape the codebase shares; the driver's
    // own `end` is present at runtime and closing it keeps the task from
    // holding a connection open after it has reported.
    await (pool as { end?: () => Promise<void> }).end?.();
  }
}

/**
 * Verifies the string the services actually use, when there is one.
 *
 * Rebuilding a connection from the admin URL with the role's credentials
 * substituted checks something *adjacent* to what matters: it keeps the admin
 * URL's database, port and TLS settings, and Postgres matches `pg_hba.conf` on
 * database and address as well as role. So that check can pass while every
 * service still fails to authenticate with its own DATABASE_URL — which is
 * exactly the contradiction a real deployment hit, with the schema task
 * reporting a healthy login beside an API that could not connect at all.
 *
 * DATABASE_URL is what the services present, so that is what gets tested. The
 * rebuilt form remains the fallback for a schema task run somewhere the runtime
 * connection is not configured.
 */
async function main(): Promise<void> {
  const adminUrl = process.env.PROCLI_ADMIN_DATABASE_URL?.trim();
  const roleName = process.env.PROCLI_APP_ROLE_NAME?.trim() || "procli_app";
  const password = process.env.PROCLI_APP_ROLE_PASSWORD?.trim();
  const runtimeUrl = process.env.DATABASE_URL?.trim();

  if (!adminUrl || !password) {
    console.log("Skipped: PROCLI_ADMIN_DATABASE_URL and PROCLI_APP_ROLE_PASSWORD are both required.");
    process.exit(0);
  }

  if (runtimeUrl) {
    const check = await verifyConnection(runtimeUrl);

    if (check.ok) {
      console.log(
        `DATABASE_URL connects. ${describeConnection(runtimeUrl)}. ` +
          "Every service must carry this exact value.",
      );
      process.exit(0);
    }

    /*
     * A refusal on its own does not say what to change, and the two candidates
     * need opposite fixes: a stale password means copy the new value across
     * every service, while a raw-pasted one means the value is already right
     * and only its escaping is wrong. Re-running the login as the role, with
     * the password this task holds, separates them — if that connection works,
     * the credential is fine and the URL is not.
     */
    const rebuilt = await verifyAppLogin({ adminUrl, roleName, password });
    const verdict = diagnoseRuntimeUrlPassword(runtimeUrl, password);
    const differences = connectionDifferences(runtimeUrl, adminUrl).filter(
      // The runtime URL is *meant* to name a different role than the admin one,
      // so that difference is the design rather than a fault.
      (field) => field !== "role",
    );

    const cause = !rebuilt.ok
      ? `The role itself cannot log in with PROCLI_APP_ROLE_PASSWORD either, so the ` +
        `problem is upstream of the URL: ${roleName}'s password in the database is not that ` +
        "value. Run the schema task with PROCLI_APP_ROLE_ROTATE_PASSWORD=1 to set it, then " +
        "update DATABASE_URL everywhere."
      : verdict === "matches"
        ? "The role and password are correct — a login with them succeeds against " +
          `${describeConnection(adminUrl)}, and DATABASE_URL carries that same password. So ` +
          "what differs is the rest of the connection" +
          (differences.length > 0
            ? `: ${differences.join(", ")}. Postgres matches pg_hba.conf on database and ` +
              "address as well as role, so that is enough for it to refuse the same credential."
            : ", or the server's pg_hba.conf refuses this role from this address.")
        : verdict === "unescaped"
          ? "The role and password are correct, and DATABASE_URL carries that value pasted in " +
            "raw. It contains characters that mean something in a URI, so the driver is not " +
            "sending what you copied. Percent-encode the password inside DATABASE_URL — the " +
            "value itself does not need to change."
          : verdict === "unparseable"
            ? "The role and password are correct, but DATABASE_URL is not a parseable URL, so " +
              "nothing can be concluded from its contents. Rebuild it from scratch."
            : "The role and password are correct — a login with them succeeds. DATABASE_URL " +
              "carries a different password, which is what a rotation leaves behind: the URL " +
              "still has the previous one. Copy the current PROCLI_APP_ROLE_PASSWORD into " +
              "DATABASE_URL on every service (api, worker and web) and redeploy them.";

    console.log(
      `DATABASE_URL could NOT connect: ${check.error}. ${describeConnection(runtimeUrl)}. ` +
        cause,
    );
    process.exit(1);
  }

  const check = await verifyAppLogin({ adminUrl, roleName, password });
  console.log(
    `${check.detail} (DATABASE_URL is not set on this service, so the rebuilt connection was ` +
      "tested instead — it keeps the admin URL's database and TLS settings, which the services' own may not.)",
  );
  process.exit(check.ok ? 0 : 1);
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
