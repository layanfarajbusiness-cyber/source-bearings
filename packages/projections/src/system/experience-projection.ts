/**
 * The experience model, projected for one reader.
 *
 * The domain builds the model; this turns it into the payload the interface
 * reads, under the same visibility rules as every other system projection. A
 * reader without source visibility sees the screens, named the way a person
 * would name them, and does not see the file the button lives in — so there is
 * nothing in the payload for the browser to hide.
 *
 * Nothing is added here. Counts are counts of what the model holds; a screen
 * with no evidenced action reports none rather than borrowing one.
 */
import type {
  ExperienceActionPayload,
  ExperienceNavigationPayload,
  ExperienceScreenPayload,
  ExperienceStatePayload,
  SystemExperienceResponse,
} from '@procli/contracts';
import {
  buildExperienceModel,
  normalizeRelationships,
  projectRelationships,
  projectSubjects,
  seesSource,
  type RoleProjection,
  type SystemModelBundle,
} from '@procli/domain/system-model';

import { buildSystemContext, type SystemProjectionOptions } from './system-projection';

export function buildSystemExperience(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions,
): SystemExperienceResponse {
  const context = buildSystemContext(bundle, options);
  const role: RoleProjection = options.role;

  // The same two projections every system read starts from: a subject this
  // reader may not see is withheld, and a relationship with a withheld end
  // goes with it. The experience model is then built from what remains, so it
  // can never reach around the visibility rules to name something.
  const visible = projectSubjects(bundle.subjects, role);
  const visibleIds = new Set(visible.map((subject) => subject.id));
  const relationships = projectRelationships(
    normalizeRelationships(bundle.relationships),
    visibleIds,
    role,
  );

  const model = buildExperienceModel(visible, relationships, {
    snapshotId: bundle.snapshot?.snapshotId,
  });

  const stateCounts = countBy(model.states, (state) => state.screenId);
  const actionCounts = countBy(model.actions, (action) => action.screenId);

  const screens: ExperienceScreenPayload[] = model.screens.map((screen) => ({
    id: screen.id,
    routeSubjectId: screen.routeSubjectId,
    humanName: screen.humanName,
    // Withheld entirely for a reader without source visibility, rather than
    // sent and styled away.
    technicalName: seesSource(role) ? screen.technicalName : undefined,
    routePattern: screen.routePattern,
    layoutSubjectId: screen.layoutSubjectId,
    applicationSubjectId: screen.applicationSubjectId,
    origin: screen.origin,
    confidence: screen.confidence,
    evidenceCount: screen.evidence.length,
    limitations: screen.limitationCodes.length > 0 ? [...screen.limitationCodes] : undefined,
    dynamic: screen.dynamic,
    accessSubjectIds: [...screen.accessSubjectIds],
    stateCount: stateCounts.get(screen.id) ?? 0,
    actionCount: actionCounts.get(screen.id) ?? 0,
  }));

  const states: ExperienceStatePayload[] = model.states.map((state) => ({
    id: state.id,
    screenId: state.screenId,
    kind: state.kind,
    humanName: state.humanName,
    subjectId: state.subjectId,
    convention: state.convention,
    origin: state.origin,
    confidence: state.confidence,
    evidenceCount: state.evidence.length,
    limitations: state.limitationCodes.length > 0 ? [...state.limitationCodes] : undefined,
  }));

  const actions: ExperienceActionPayload[] = model.actions.map((action) => ({
    id: action.id,
    screenId: action.screenId,
    kind: action.kind,
    humanName: action.humanName,
    subjectId: action.subjectId,
    relationshipId: action.relationshipId,
    relationshipType: action.relationshipType,
    targetSubjectId: action.targetSubjectId,
    // The literal an unresolved target was reaching for is source text, and a
    // reader without source visibility does not read source text. The action still says it is unresolved,
    // through its limitation code — the gap is never hidden, only the string.
    unresolvedTargetRef: seesSource(role) ? action.unresolvedTargetRef : undefined,
    navigationKind: action.navigationKind,
    asynchronous: action.asynchronous,
    origin: action.origin,
    confidence: action.confidence,
    evidenceCount: action.evidence.length,
    limitations: action.limitationCodes.length > 0 ? [...action.limitationCodes] : undefined,
  }));

  const navigation: ExperienceNavigationPayload[] = model.navigation.map((step) => ({
    id: step.id,
    relationshipId: step.relationshipId,
    fromScreenId: step.fromScreenId,
    toScreenId: step.toScreenId,
    unresolvedTargetRef: seesSource(role) ? step.unresolvedTargetRef : undefined,
    kind: step.kind,
    origin: step.origin,
    confidence: step.confidence,
    inferred: step.inferred,
    evidenceCount: step.evidence.length,
    limitations: step.limitationCodes.length > 0 ? [...step.limitationCodes] : undefined,
  }));

  return {
    context,
    screens,
    states,
    actions,
    navigation,
    limitations: [...model.limitationCodes],
  };
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}
