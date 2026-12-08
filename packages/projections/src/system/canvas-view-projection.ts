/**
 * Saved canvas views, projected for one reader.
 *
 * The one rule that shapes this file: a view is human-authored content shown
 * beside the model, and projecting it must not become a way to learn something
 * about the model the reader is not allowed to see.
 *
 * So an annotation anchored to a subject this reader cannot see is resolved
 * against *their* model, which means it comes back as orphaned — the note's
 * own words are kept, and the identity it points at is not disclosed. A shared
 * view does not widen anybody's visibility.
 */
import type {
  CanvasHypothesisLinkPayload,
  CanvasManualGroupPayload,
  CanvasNotePayload,
  CanvasViewListResponse,
  CanvasViewPayload,
  CanvasViewResponse,
} from '@procli/contracts';
import {
  normalizeRelationships,
  projectRelationships,
  projectSubjects,
  resolveCanvasView,
  type CanvasViewRecord,
  type SystemModelBundle,
} from '@procli/domain/system-model';

import { buildSystemContext, type SystemProjectionOptions } from './system-projection';

export function buildCanvasViewList(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions,
  views: readonly CanvasViewRecord[],
): CanvasViewListResponse {
  return {
    context: buildSystemContext(bundle, options),
    // Titles and policies only. Resolving every view against every subject to
    // draw a list of names is work nobody asked for.
    views: views.map((view) => toPayload(view)),
  };
}

export function buildCanvasView(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions,
  view: CanvasViewRecord,
): CanvasViewResponse {
  const subjects = projectSubjects(bundle.subjects, options.role);
  const visibleIds = new Set(subjects.map((subject) => subject.id));
  const relationships = projectRelationships(
    normalizeRelationships(bundle.relationships),
    visibleIds,
    options.role,
  );

  const resolved = resolveCanvasView(view, subjects, relationships);

  const notes: CanvasNotePayload[] = resolved.notes.map((entry) => ({
    id: entry.annotation.id,
    text: entry.annotation.text,
    x: entry.annotation.x,
    y: entry.annotation.y,
    width: entry.annotation.width,
    height: entry.annotation.height,
    // An orphaned note does not disclose what it used to point at: that id is
    // either gone from the model or withheld from this reader, and both are
    // answered the same way.
    subjectId: entry.orphaned ? undefined : entry.annotation.subjectId,
    relationshipId: entry.orphaned ? undefined : entry.annotation.relationshipId,
    authorId: entry.annotation.authorId,
    createdAt: entry.annotation.createdAt,
    updatedAt: entry.annotation.updatedAt,
    orphaned: entry.orphaned || undefined,
    orphanReason: entry.orphanReason,
  }));

  const manualGroups: CanvasManualGroupPayload[] = resolved.manualGroups.map((entry) => ({
    id: entry.annotation.id,
    label: entry.annotation.label,
    subjectIds: entry.annotation.subjectIds.filter((id) => visibleIds.has(id)),
    authorId: entry.annotation.authorId,
    createdAt: entry.annotation.createdAt,
    orphaned: entry.orphaned || undefined,
    orphanReason: entry.orphanReason,
  }));

  const hypothesisLinks: CanvasHypothesisLinkPayload[] = resolved.hypothesisLinks.map((entry) => ({
    id: entry.annotation.id,
    fromSubjectId: entry.annotation.fromSubjectId,
    toSubjectId: entry.annotation.toSubjectId,
    note: entry.annotation.note,
    authorId: entry.annotation.authorId,
    createdAt: entry.annotation.createdAt,
    orphaned: entry.orphaned || undefined,
    orphanReason: entry.orphanReason,
  }));

  return {
    context: buildSystemContext(bundle, options),
    view: {
      ...toPayload(view),
      notes,
      manualGroups,
      hypothesisLinks,
      nodePositions: { ...resolved.nodePositions },
      strandedPositionSubjectIds:
        resolved.strandedPositionSubjectIds.length > 0
          ? [...resolved.strandedPositionSubjectIds]
          : undefined,
      limitations: resolved.limitationCodes.length > 0 ? [...resolved.limitationCodes] : undefined,
    },
  };
}

function toPayload(view: CanvasViewRecord): CanvasViewPayload {
  return {
    id: view.id,
    projectId: view.projectId,
    title: view.title,
    description: view.description,
    snapshotPolicy: view.snapshotPolicy,
    snapshotId: view.snapshotId,
    lens: view.lens,
    hiddenSubjectTypes: [...view.hiddenSubjectTypes],
    nodePositions: { ...view.nodePositions },
    collapsedGroupIds: [...view.collapsedGroupIds],
    pinnedSubjectIds: [...view.pinnedSubjectIds],
    notes: view.notes.map((note) => ({ ...note })),
    manualGroups: view.manualGroups.map((group) => ({
      ...group,
      subjectIds: [...group.subjectIds],
    })),
    hypothesisLinks: view.hypothesisLinks.map((link) => ({ ...link })),
    visibility: view.visibility,
    createdBy: view.createdBy,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    revision: view.revision,
  };
}
