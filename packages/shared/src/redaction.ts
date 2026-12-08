/**
 * Redaction for anything read out of a repository and shown to a person.
 *
 * Both analysis engines need this and neither may import the other, so it lives
 * here. Audit uses it to quote the line a finding sits on; the system model uses
 * it to attach a source excerpt to a claim. Same risk in both cases: a quoted
 * line is source that has left the repository, and if it carried a credential
 * it now sits in a report, a projection, an export, and a log.
 *
 * The posture is deliberately asymmetric. Failing to redact leaks a secret;
 * over-redacting costs a reader some context they can recover by opening the
 * file. So when a line looks like it assigns a credential, the value goes even
 * if the "credential" turns out to be the word `changeme` — and when a line
 * cannot be made safe at all, `safeExcerpt` returns nothing rather than a
 * partially scrubbed version.
 */

const SECRET_VISIBLE_PREFIX = 6;
const SECRET_VISIBLE_SUFFIX = 4;

/** Masks a value, keeping just enough for a human to match it against a rotation. */
export function redactSecret(value: string): string {
  const trimmed = value.trim();

  if (trimmed.length <= 10) {
    return "[REDACTED]";
  }

  return `${trimmed.slice(0, SECRET_VISIBLE_PREFIX)}…${trimmed.slice(-SECRET_VISIBLE_SUFFIX)}`;
}

/** Masks credentials whose shape identifies the issuer. */
export function redactKnownSecrets(text: string): string {
  return text
    .replace(/sk_live_[a-zA-Z0-9]{20,}/g, (match) => redactSecret(match))
    .replace(/sk_test_[a-zA-Z0-9]{20,}/g, (match) => redactSecret(match))
    .replace(/sk-[a-zA-Z0-9]{20,}/g, (match) => redactSecret(match))
    .replace(/gsk_[a-zA-Z0-9]{20,}/g, (match) => redactSecret(match))
    .replace(/AKIA[A-Z0-9]{16}/g, (match) => redactSecret(match))
    .replace(/ghp_[a-zA-Z0-9]{36}/g, (match) => redactSecret(match))
    .replace(/postgres:\/\/[^\s'"]{10,}/g, (match) => redactSecret(match))
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]{10,}/g, (match) => redactSecret(match));
}

/**
 * A string or template literal assigned to a sensitive-looking name.
 *
 * Matches `apiKey = "…"`, `"clientSecret": '…'`, `API_KEY="…"` and the
 * backtick form, which between them cover how a credential is written by hand.
 *
 * Written as one literal rather than composed from a name pattern: composing it
 * shifts the group numbers that the closing-quote backreference depends on, and
 * the failure mode of getting that wrong is silent — the regex simply stops
 * matching and secrets pass through unredacted.
 *
 * Groups: 1 name, 2 operator, 3 quote, 4 value.
 */
const SENSITIVE_ASSIGNMENT =
  /([A-Za-z0-9_$."'[\]-]*(?:secret|password|passwd|pwd|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|auth[_-]?key|client[_-]?secret|session[_-]?key|signing[_-]?key|encryption[_-]?key|connection[_-]?string|dsn)[A-Za-z0-9_$."'[\]-]*)(\s*[:=]\s*)(['"`])([^'"`]*)\3/gi;

/** A PEM block. Never quotable, whatever else is on the line. */
const PRIVATE_KEY_BLOCK = /-----BEGIN[A-Z ]*PRIVATE KEY-----/;

/** A JWT: three base64url segments. Long enough to be unambiguous. */
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

/**
 * A long unbroken high-entropy run — base64 or hex — that is not obviously
 * prose. Bounded at 40 to keep hashes, ids and class-name soups out of it.
 */
const HIGH_ENTROPY_RUN = /\b[A-Za-z0-9+/_-]{40,}={0,2}\b/g;

/** Characters that make a rendered excerpt behave as markup rather than text. */
const MARKUP = /[<>]/g;

export interface ExcerptOptions {
  /** Hard cap on returned length. Excerpts are context, not file contents. */
  readonly maxLength?: number;
}

export interface ExcerptResult {
  /** The safe excerpt, or undefined when the text cannot be shown at all. */
  readonly text?: string;
  /** Why it was withheld or altered. Empty when the text is unmodified. */
  readonly limitationCodes: readonly string[];
}

const DEFAULT_MAX_LENGTH = 300;

/**
 * Prepares a source excerpt for display.
 *
 * Returns no text at all for a private key block: there is no prefix of a PEM
 * body that is meaningfully safer than another, and a truncated key is still
 * key material.
 */
export function safeExcerpt(source: string, options: ExcerptOptions = {}): ExcerptResult {
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH;
  const limitations: string[] = [];

  if (PRIVATE_KEY_BLOCK.test(source)) {
    return { text: undefined, limitationCodes: ["EXCERPT_WITHHELD_KEY_MATERIAL"] };
  }

  // Bounded before the patterns run, not after.
  //
  // The caller passes a source range, and a single line of a minified bundle is
  // megabytes. Several of the patterns below scan with two adjacent unbounded
  // quantifiers, which is quadratic in the input — fine on a line of code, a
  // stall on a bundle. Cutting first also cannot hide a credential: the excerpt
  // is truncated to `maxLength` regardless, so anything past this bound was
  // never going to be shown.
  const scanLimit = Math.max(maxLength * 4, 2000);
  const bounded = source.length > scanLimit ? source.slice(0, scanLimit) : source;
  if (bounded.length < source.length) limitations.push("EXCERPT_TRUNCATED");

  let text = bounded.replace(/\r?\n/g, " ").trim();

  const withoutKnown = redactKnownSecrets(text);
  if (withoutKnown !== text) limitations.push("EXCERPT_REDACTED_CREDENTIAL");
  text = withoutKnown;

  const withoutAssignments = text.replace(
    SENSITIVE_ASSIGNMENT,
    (_match: string, name: string, operator: string, quote: string) =>
      `${name}${operator}${quote}[REDACTED]${quote}`,
  );
  if (withoutAssignments !== text) limitations.push("EXCERPT_REDACTED_CREDENTIAL");
  text = withoutAssignments;

  const withoutJwt = text.replace(JWT, "[REDACTED]");
  if (withoutJwt !== text) limitations.push("EXCERPT_REDACTED_CREDENTIAL");
  text = withoutJwt;

  const withoutEntropy = text.replace(HIGH_ENTROPY_RUN, (match) => redactSecret(match));
  if (withoutEntropy !== text) limitations.push("EXCERPT_REDACTED_HIGH_ENTROPY");
  text = withoutEntropy;

  // Excerpts are rendered into HTML. Stripping the angle brackets here means a
  // consumer that forgets to escape cannot turn a repository file into markup.
  text = text.replace(MARKUP, " ");

  if (text.length > maxLength) {
    // The ellipsis counts. Slicing to `maxLength` and then appending one more
    // character returns `maxLength + 1`, and `maxLength` is not a suggestion —
    // the page-model store caps an excerpt at 4,000 with a database CHECK, and
    // the insert shares its unit of work with the system-model save. One excerpt
    // a single character over the line therefore rolled back the entire
    // workspace run, so a repository with one long JSX expression in it analysed
    // to nothing at all.
    //
    // `trimEnd` can shorten this further, which is fine: the guarantee is an
    // upper bound, not an exact length.
    text = `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
    limitations.push("EXCERPT_TRUNCATED");
  }

  return {
    text: text.length > 0 ? text : undefined,
    limitationCodes: [...new Set(limitations)],
  };
}
