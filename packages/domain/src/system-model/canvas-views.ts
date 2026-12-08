/**
 * Saved canvas views: what a person arranged, wrote and drew on top of the
 * model.
 *
 * This is the one place in the system model where the content is authored by a
 * human rather than read from a repository, and the whole design exists to keep
 * the two apart. Nothing here is a subject, nothing here is a relationship, and
 * nothing here can become one. A note is a note; a hand-drawn arrow is a
 * hypothesis with somebody's name on it.
 *
 * The separation is structural rather than a convention to remember:
 *
 * - Positions, notes, manual groups and hypothesis links live in their own
 *   record, keyed by project and view. They are never written into a canonical
 *   subject or relationship, so a canonical read cannot pick them up by
 *   accident.
 * - A hypothesis link is its own type. It has no relationship type, no
 *   evidence and no confidence, so it cannot be passed anywhere a
 *   `CanonicalSystemRelationship` is expected — a trace, a graph, an overlay,
 *   an export — because it would not typecheck, let alone validate.
 * - An annotation attached to a subject that is no longer in the model is
 *   reported as orphaned. It is never reattached to a different subject that
 *   happens to share a name: two subjects called "Orders" in two snapshots are
 *   not evidence of being the same thing.
 */
import type { CanonicalSystemRelationship, CanonicalSystemSubject } from './source.types';

/** How a saved view decides which model it describes. */
export type CanvasSnapshotPolicy =
  /** Always the snapshot it was saved against. */
  | 'PINNED'
  /** Whatever the latest analysed snapshot is. Annotations may orphan. */
  | 'FOLLOW_LATEST';

export type CanvasViewVisibility = 'PRIVATE' | 'PROJECT';

/** A sticky note. Its text is a person's words, never a model claim. */
export interface CanvasNote {
  readonly id: string;
  readonly text: string;
  /** Where it sits on the canvas. Presentation only. */
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  /** Optionally anchored to a canonical subject or relationship. */
  readonly subjectId?: string;
  readonly relationshipId?: string;
  readonly authorId: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
}

/** A boundary somebody drew to explain something. Never a `CONTAINS`. */
export interface CanvasManualGroup {
  readonly id: string;
  readonly label: string;
  readonly subjectIds: readonly string[];
  readonly authorId: string;
  readonly createdAt: string;
}

/**
 * An arrow somebody drew between two subjects.
 *
 * A hypothesis, stated as one. It carries no relationship type, no evidence and
 * no confidence, because it is not a finding about the repository — and it is
 * deliberately not shaped like a canonical relationship so it cannot be handed
 * to anything that consumes one.
 */
export interface CanvasHypothesisLink {
  readonly id: string;
  readonly fromSubjectId: string;
  readonly toSubjectId: string;
  /** What the person thinks this connection is. Their words. */
  readonly note?: string;
  readonly authorId: string;
  readonly createdAt: string;
}

export interface CanvasViewRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly title: string;
  readonly description?: string;
  readonly snapshotPolicy: CanvasSnapshotPolicy;
  /** The snapshot a pinned view describes. Required when pinned. */
  readonly snapshotId?: string;
  readonly lens: string;
  /** Subject types hidden in this view. A filter, never a claim. */
  readonly hiddenSubjectTypes: readonly string[];
  /** Subject id → position. Presentation state, kept out of the model. */
  readonly nodePositions: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  readonly collapsedGroupIds: readonly string[];
  readonly pinnedSubjectIds: readonly string[];
  readonly notes: readonly CanvasNote[];
  readonly manualGroups: readonly CanvasManualGroup[];
  readonly hypothesisLinks: readonly CanvasHypothesisLink[];
  readonly visibility: CanvasViewVisibility;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * Bumped on every save.
   *
   * A save states the revision it was editing. Where that is not the stored
   * revision, someone else has written since, and the write is refused rather
   * than silently replacing their work.
   */
  readonly revision: number;
}

export const MAX_NOTE_LENGTH = 2000;
export const MAX_VIEW_TITLE_LENGTH = 120;
export const MAX_NOTES_PER_VIEW = 200;
export const MAX_HYPOTHESIS_LINKS_PER_VIEW = 200;

export interface CanvasViewViolation {
  readonly code: string;
  readonly message: string;
}

/**
 * What a stored view must satisfy.
 *
 * Bounds rather than opinions: a note longer than a page is a document, and a
 * view with thousands of annotations is a performance problem waiting to be
 * discovered by whoever opens it.
 */
export function validateCanvasView(
  view: Pick<
    CanvasViewRecord,
    'title' | 'snapshotPolicy' | 'snapshotId' | 'notes' | 'hypothesisLinks'
  >,
): CanvasViewViolation[] {
  const violations: CanvasViewViolation[] = [];

  if (view.title.trim().length === 0) {
    violations.push({ code: 'VIEW_TITLE_REQUIRED', message: 'A saved view needs a title.' });
  }

  if (view.title.length > MAX_VIEW_TITLE_LENGTH) {
    violations.push({
      code: 'VIEW_TITLE_TOO_LONG',
      message: `A title may be at most ${MAX_VIEW_TITLE_LENGTH} characters.`,
    });
  }

  if (view.snapshotPolicy === 'PINNED' && !view.snapshotId) {
    violations.push({
      code: 'PINNED_VIEW_NEEDS_A_SNAPSHOT',
      message:
        'A pinned view has to name the snapshot it describes, otherwise it is a follow-latest view wearing the wrong label.',
    });
  }

  if (view.notes.length > MAX_NOTES_PER_VIEW) {
    violations.push({
      code: 'TOO_MANY_NOTES',
      message: `A view may hold at most ${MAX_NOTES_PER_VIEW} notes.`,
    });
  }

  if (view.hypothesisLinks.length > MAX_HYPOTHESIS_LINKS_PER_VIEW) {
    violations.push({
      code: 'TOO_MANY_HYPOTHESIS_LINKS',
      message: `A view may hold at most ${MAX_HYPOTHESIS_LINKS_PER_VIEW} hypothesis links.`,
    });
  }

  for (const note of view.notes) {
    if (note.text.trim().length === 0) {
      violations.push({ code: 'EMPTY_NOTE', message: 'A note with no text says nothing.' });
    }
    if (note.text.length > MAX_NOTE_LENGTH) {
      violations.push({
        code: 'NOTE_TOO_LONG',
        message: `A note may be at most ${MAX_NOTE_LENGTH} characters.`,
      });
    }
  }

  return violations;
}

export interface ResolvedAnnotation<T> {
  readonly annotation: T;
  /**
   * True when what this annotation points at is not in the model being read.
   *
   * The annotation stays, with its author and text intact, and says its anchor
   * is gone. It is never reattached to something else.
   */
  readonly orphaned: boolean;
  readonly orphanReason?: string;
}

export interface ResolvedCanvasView {
  readonly view: CanvasViewRecord;
  readonly notes: readonly ResolvedAnnotation<CanvasNote>[];
  readonly manualGroups: readonly ResolvedAnnotation<CanvasManualGroup>[];
  readonly hypothesisLinks: readonly ResolvedAnnotation<CanvasHypothesisLink>[];
  /** Positions for subjects that are still in the model. */
  readonly nodePositions: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
  /** Positions kept for subjects that are no longer here, so nothing is lost. */
  readonly strandedPositionSubjectIds: readonly string[];
  readonly limitationCodes: readonly string[];
}

/**
 * Resolves a saved view against the model actually being read.
 *
 * The interesting case is a follow-latest view opened against a newer snapshot.
 * Subjects are removed, renamed and superseded between analyses, and the
 * tempting repair — reattach the note to the subject with the same name — is
 * exactly the one that puts somebody's words against the wrong thing. So an
 * annotation whose anchor is gone is reported as orphaned and left alone.
 */
export function resolveCanvasView(
  view: CanvasViewRecord,
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
): ResolvedCanvasView {
  // A stored view can be older than the shape this code expects, or damaged.
  // It resolves to an empty layer with the rest of the view intact rather than
  // throwing: a malformed annotation should cost its own note, not the map.
  const notesIn = Array.isArray(view.notes) ? view.notes : [];
  const groupsIn = Array.isArray(view.manualGroups) ? view.manualGroups : [];
  const linksIn = Array.isArray(view.hypothesisLinks) ? view.hypothesisLinks : [];
  const positionsIn =
    view.nodePositions && typeof view.nodePositions === 'object' ? view.nodePositions : {};

  const subjectIds = new Set(subjects.map((subject) => subject.id));
  const relationshipIds = new Set(relationships.map((relationship) => relationship.id));
  const limitations = new Set<string>();

  const notes = notesIn.map((note) => {
    if (note.subjectId && !subjectIds.has(note.subjectId)) {
      limitations.add('ANNOTATION_ANCHOR_NOT_IN_THIS_SNAPSHOT');
      return {
        annotation: note,
        orphaned: true,
        orphanReason:
          'The subject this note was attached to is not in the model being read. The note is kept as written and is not reattached to anything else.',
      };
    }

    if (note.relationshipId && !relationshipIds.has(note.relationshipId)) {
      limitations.add('ANNOTATION_ANCHOR_NOT_IN_THIS_SNAPSHOT');
      return {
        annotation: note,
        orphaned: true,
        orphanReason:
          'The relationship this note was attached to is not in the model being read.',
      };
    }

    return { annotation: note, orphaned: false };
  });

  const manualGroups = groupsIn.map((group) => {
    const members: readonly string[] = Array.isArray(group.subjectIds) ? group.subjectIds : [];
    const missing = members.filter((id) => !subjectIds.has(id));
    if (missing.length === 0) return { annotation: group, orphaned: false };

    limitations.add('MANUAL_GROUP_MEMBERS_NOT_IN_THIS_SNAPSHOT');
    return {
      annotation: group,
      orphaned: missing.length === members.length,
      orphanReason: `${missing.length} of ${members.length} grouped subjects are not in the model being read.`,
    };
  });

  const hypothesisLinks = linksIn.map((link) => {
    const missing = !subjectIds.has(link.fromSubjectId) || !subjectIds.has(link.toSubjectId);
    if (!missing) return { annotation: link, orphaned: false };

    limitations.add('HYPOTHESIS_LINK_ENDS_NOT_IN_THIS_SNAPSHOT');
    return {
      annotation: link,
      orphaned: true,
      orphanReason: 'One or both ends of this hand-drawn link are not in the model being read.',
    };
  });

  const positions: Record<string, { x: number; y: number }> = {};
  const stranded: string[] = [];

  for (const [subjectId, position] of Object.entries(positionsIn)) {
    if (subjectIds.has(subjectId)) positions[subjectId] = position;
    else stranded.push(subjectId);
  }

  if (stranded.length > 0) limitations.add('SAVED_POSITIONS_FOR_SUBJECTS_NOT_IN_THIS_SNAPSHOT');

  return {
    view,
    notes,
    manualGroups,
    hypothesisLinks,
    nodePositions: positions,
    strandedPositionSubjectIds: stranded,
    limitationCodes: [...limitations].sort(),
  };
}

/**
 * Where a newly appearing subject should sit in a hand-arranged view.
 *
 * Below everything the person placed, in the order the model lists them. A new
 * subject dropped into the middle of somebody's arrangement would look like
 * part of it; placed under the arrangement, it reads as what it is — something
 * that arrived after they finished.
 */
export function placementForNewSubjects(
  view: Pick<CanvasViewRecord, 'nodePositions'>,
  newSubjectIds: readonly string[],
  step = 96,
): Record<string, { x: number; y: number }> {
  const placed = Object.values(view.nodePositions);
  const baseY = placed.length > 0 ? Math.max(...placed.map((position) => position.y)) + step : 0;
  const baseX = placed.length > 0 ? Math.min(...placed.map((position) => position.x)) : 0;

  const placement: Record<string, { x: number; y: number }> = {};
  newSubjectIds.forEach((id, index) => {
    placement[id] = { x: baseX + index * step * 2.5, y: baseY };
  });

  return placement;
}
