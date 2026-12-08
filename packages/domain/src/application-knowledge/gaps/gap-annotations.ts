/**
 * What a builder says about a finding, kept apart from what Procli found.
 *
 * The separation is the feature. Extracted facts are reproducible from the
 * snapshot; an annotation is somebody's judgement about them. Merging the two
 * would mean a re-analysis either overwrites a person's decision or is
 * constrained by it, and both are wrong — the first loses the judgement, the
 * second lets one person's "this is intentional" suppress a real regression
 * that arrives later in the same place.
 *
 * So an annotation is stored beside the finding, addressed by the finding's
 * fingerprint, and it never edits a field of the finding. Three consequences
 * follow, and all three are deliberate:
 *
 * - A dismissed finding is still a finding. It is still counted, still
 *   returned, and still shown — marked as dismissed. Hiding it by default
 *   would mean the summary silently disagreed with the catalogue.
 * - When the underlying problem changes identity, the note becomes orphaned
 *   rather than reattached. Moving "this is intentional" onto the nearest
 *   similar finding is how a decision about one problem comes to excuse
 *   another.
 * - Every change is audited. "Who decided this was a false positive, and
 *   when?" is the first question asked when it turns out not to be one.
 */
import { GAP_ANNOTATION_STATUSES } from '@procli/contracts';
import type { GapAnnotationDto, GapAnnotationStatus } from '@procli/contracts';

import type { RoleProjection } from '../../system-model';

/** The longest note that will be stored. Enough for a paragraph, not a file. */
export const MAX_ANNOTATION_NOTE_CHARS = 2000;

/** The longest structured reason. A reason is a sentence, not an essay. */
export const MAX_ANNOTATION_REASON_CHARS = 400;

/**
 * The roles that may annotate.
 *
 * Builder Only is a builder's product, and an annotation is a statement about
 * the builder's own application. A reviewer may read the findings and may not
 * mark one intentional on the builder's behalf; an observer may do neither.
 */
const ANNOTATING_ROLES: ReadonlySet<RoleProjection> = new Set(['BUILDER']);

export function mayAnnotateGaps(role: RoleProjection): boolean {
  return ANNOTATING_ROLES.has(role);
}

export function isGapAnnotationStatus(value: string): value is GapAnnotationStatus {
  return (GAP_ANNOTATION_STATUSES as readonly string[]).includes(value);
}

export interface StoredGapAnnotation {
  readonly tenantId: string;
  readonly projectId: string;
  /**
   * The finding's stable fingerprint, not its id.
   *
   * An id is scoped to one snapshot; a fingerprint survives re-analysis. An
   * annotation keyed by id would come loose the moment the project was
   * analysed again, which is the moment it is most needed.
   */
  readonly findingFingerprint: string;
  readonly status: GapAnnotationStatus;
  readonly note?: string;
  readonly reason?: string;
  readonly authorUserId: string;
  readonly updatedAt: string;
}

/** One change to an annotation, kept forever. */
export interface GapAnnotationAuditEntry {
  readonly tenantId: string;
  readonly projectId: string;
  readonly findingFingerprint: string;
  readonly previousStatus?: GapAnnotationStatus;
  readonly status: GapAnnotationStatus;
  readonly actorUserId: string;
  readonly at: string;
  readonly reason?: string;
}

export interface GapAnnotationKey {
  readonly tenantId: string;
  readonly projectId: string;
}

export interface GapAnnotationStore {
  /** Every annotation for one project, sorted by fingerprint. */
  listAnnotations(key: GapAnnotationKey): Promise<StoredGapAnnotation[]>;
  /**
   * Writes one annotation and its audit entry together.
   *
   * One call rather than two, because an annotation that landed without its
   * audit entry is a decision nobody can trace — and the failure mode of a
   * two-call design is exactly that.
   */
  saveAnnotation(
    annotation: StoredGapAnnotation,
    audit: GapAnnotationAuditEntry,
  ): Promise<void>;
  /** The audit trail for one finding, oldest first. */
  listAnnotationAudit(
    key: GapAnnotationKey & { readonly findingFingerprint: string },
  ): Promise<GapAnnotationAuditEntry[]>;
}

/** A rejected annotation, with the reason a caller can show. */
export interface GapAnnotationRejection {
  readonly code:
    | 'NOT_AUTHORIZED'
    | 'UNKNOWN_STATUS'
    | 'NOTE_TOO_LONG'
    | 'REASON_TOO_LONG'
    | 'UNKNOWN_FINDING';
  readonly message: string;
}

/**
 * Checks an annotation before it is stored.
 *
 * The fingerprint is checked against the findings of the snapshot being read,
 * so a note cannot be attached to a finding that does not exist. That is not
 * bookkeeping: an endpoint that accepts arbitrary fingerprints is an endpoint
 * that will happily store a megabyte of notes against ids nobody can reach.
 */
export function validateGapAnnotation(input: {
  readonly role: RoleProjection;
  readonly status: string;
  readonly note?: string;
  readonly reason?: string;
  readonly knownFingerprints: ReadonlySet<string>;
  readonly findingFingerprint: string;
}): GapAnnotationRejection | undefined {
  if (!mayAnnotateGaps(input.role)) {
    return {
      code: 'NOT_AUTHORIZED',
      message: 'Only a builder on this project can annotate a finding.',
    };
  }

  if (!isGapAnnotationStatus(input.status)) {
    return {
      code: 'UNKNOWN_STATUS',
      message: `status accepts ${[...GAP_ANNOTATION_STATUSES].join(', ')}.`,
    };
  }

  if ((input.note?.length ?? 0) > MAX_ANNOTATION_NOTE_CHARS) {
    return {
      code: 'NOTE_TOO_LONG',
      message: `A note is at most ${String(MAX_ANNOTATION_NOTE_CHARS)} characters.`,
    };
  }

  if ((input.reason?.length ?? 0) > MAX_ANNOTATION_REASON_CHARS) {
    return {
      code: 'REASON_TOO_LONG',
      message: `A reason is at most ${String(MAX_ANNOTATION_REASON_CHARS)} characters.`,
    };
  }

  if (!input.knownFingerprints.has(input.findingFingerprint)) {
    return {
      code: 'UNKNOWN_FINDING',
      message: 'That finding is not in the analysis being annotated.',
    };
  }

  return undefined;
}

/**
 * An annotation as the interface reads it.
 *
 * `orphaned` is computed here rather than stored, because it is a statement
 * about the *current* snapshot: the same note is attached in one snapshot and
 * orphaned in the next without anybody having touched it.
 */
export function projectGapAnnotation(
  annotation: StoredGapAnnotation,
  liveFingerprints: ReadonlySet<string>,
): GapAnnotationDto {
  return {
    findingFingerprint: annotation.findingFingerprint,
    status: annotation.status,
    note: annotation.note,
    reason: annotation.reason,
    authorUserId: annotation.authorUserId,
    updatedAt: annotation.updatedAt,
    orphaned: !liveFingerprints.has(annotation.findingFingerprint),
  };
}
