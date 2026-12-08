/**
 * Audit-trail policy.
 *
 * Deliberately *not* a second audit store. The collaboration store already owns
 * the audit table, its append-only guarantee and its ten required facts, and a
 * parallel writer here would be a second lifecycle for the one record that has
 * to be beyond dispute.
 *
 * What is missing, and what this module supplies, is the check that runs before
 * an entry is written. An audit record is the artefact a delivery dispute turns
 * on, so an incomplete one is worse than a missing one: it looks like evidence
 * while failing to answer who did what to which object under whose authority.
 *
 * Two rules, both enforced here rather than left to each call site:
 *
 *  1. Every required fact is present. A blank actor or object is rejected.
 *  2. No free-text field carries a secret. Audit rows are exported into
 *     acceptance packs, which leave the system entirely.
 */
import { redactKnownSecrets } from "@procli/shared/redaction";

import { isForbiddenField, REDACTED } from "../logging/logger";

/**
 * The facts an entry must carry to be worth keeping.
 *
 * Matches the shape the collaboration store's `AuditEntryDraft` already
 * defines. Named here as data so the check is one list rather than ten
 * conditionals, and so a field added to the draft is a visible edit.
 */
export const REQUIRED_AUDIT_FIELDS = [
  "actorUserId",
  "actorRole",
  "organizationId",
  "tenantId",
  "projectId",
  "objectType",
  "objectId",
  "event",
] as const;

export type RequiredAuditField = (typeof REQUIRED_AUDIT_FIELDS)[number];

export interface AuditPolicyResult {
  readonly ok: boolean;
  /** Required facts that were absent or blank. */
  readonly missing: readonly RequiredAuditField[];
  /**
   * The entry with free text scrubbed.
   *
   * Returned even when `ok` is false, so a caller that decides to record a
   * partial entry anyway still records a safe one.
   */
  readonly entry: Readonly<Record<string, unknown>>;
}

function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === "string" && value.trim().length === 0;
}

/**
 * Checks an entry and scrubs its free text.
 *
 * `oldState` and `newState` are the fields that carry quoted input, so they get
 * the same credential scrub a log line gets. The identifying fields are left
 * exactly as given: an audit row whose actor id had been "helpfully" rewritten
 * would be useless for the one job it has.
 */
export function applyAuditPolicy(
  entry: Readonly<Record<string, unknown>>,
): AuditPolicyResult {
  const missing = REQUIRED_AUDIT_FIELDS.filter((field) => isBlank(entry[field]));

  const scrubbed: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(entry)) {
    if (isForbiddenField(name)) {
      scrubbed[name] = REDACTED;
    } else if (typeof value === "string") {
      scrubbed[name] = redactKnownSecrets(value);
    } else {
      scrubbed[name] = value;
    }
  }

  return { ok: missing.length === 0, missing, entry: scrubbed };
}

export class IncompleteAuditEntryError extends Error {
  constructor(public readonly missing: readonly RequiredAuditField[]) {
    super(`Audit entry is missing required facts: ${missing.join(", ")}.`);
    this.name = "IncompleteAuditEntryError";
  }
}

/**
 * Applies the policy and refuses an incomplete entry.
 *
 * Throwing is right here where it would be wrong for a metric: an audit write
 * that silently degrades is how a system ends up with a history it cannot
 * defend, and the command that was about to be recorded should fail with it.
 */
export function enforceAuditPolicy(
  entry: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const result = applyAuditPolicy(entry);
  if (!result.ok) throw new IncompleteAuditEntryError(result.missing);
  return result.entry;
}
