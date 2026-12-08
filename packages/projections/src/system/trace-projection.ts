/**
 * A trace, projected for one reader.
 *
 * The trace runs over the subjects and relationships this reader may see, so a
 * path cannot reach around the visibility rules to name something. What comes
 * back names both ends of every hop, the relationship between them and how
 * strong that claim is — because a highlighted line is not an explanation, and
 * this payload is what lets the interface say *why* two things are connected.
 */
import type {
  SystemTraceHop,
  SystemTraceResponse,
} from '@procli/contracts';
import {
  normalizeRelationships,
  projectRelationships,
  projectSubjects,
  traceSubject,
  type SystemModelBundle,
  type TraceDirection,
  type TraceIntent,
} from '@procli/domain/system-model';

import { buildSystemContext, type SystemProjectionOptions } from './system-projection';

export interface SystemTraceOptions extends SystemProjectionOptions {
  readonly startSubjectId: string;
  readonly intent?: TraceIntent;
  readonly direction?: TraceDirection;
  readonly maxDepth?: number;
}

export function buildSystemTrace(
  bundle: SystemModelBundle,
  options: SystemTraceOptions,
): SystemTraceResponse {
  const context = buildSystemContext(bundle, options);

  const visible = projectSubjects(bundle.subjects, options.role);
  const visibleIds = new Set(visible.map((subject) => subject.id));
  const relationships = projectRelationships(
    normalizeRelationships(bundle.relationships),
    visibleIds,
    options.role,
  );

  const result = traceSubject(visible, relationships, {
    startSubjectId: options.startSubjectId,
    intent: options.intent,
    direction: options.direction,
    maxDepth: options.maxDepth,
  });

  const byId = new Map(visible.map((subject) => [subject.id, subject]));
  const nameOf = (id: string | undefined): string | undefined => {
    if (!id) return undefined;
    return byId.get(id)?.humanName;
  };

  const hops: SystemTraceHop[] = result.hops.map((hop) => ({
    relationshipId: hop.relationshipId,
    sourceSubjectId: hop.sourceSubjectId,
    sourceName: nameOf(hop.sourceSubjectId) ?? hop.sourceSubjectId,
    targetSubjectId: hop.targetSubjectId,
    targetName: nameOf(hop.targetSubjectId),
    unresolvedTargetRef: hop.unresolvedTargetRef,
    relationshipType: hop.relationshipType,
    origin: hop.origin,
    confidence: hop.confidence,
    inferred: hop.inferred,
    runtimeObserved: hop.runtimeObserved,
    evidenceIds: [...hop.evidenceIds],
    limitations: hop.limitationCodes.length > 0 ? [...hop.limitationCodes] : undefined,
    depth: hop.depth,
    reversed: hop.reversed,
  }));

  return {
    context,
    startSubjectId: result.startSubjectId,
    startName: nameOf(result.startSubjectId) ?? result.startSubjectId,
    intent: result.intent,
    direction: result.direction,
    subjects: result.subjectIds
      .map((id) => byId.get(id))
      .filter((subject): subject is NonNullable<typeof subject> => subject !== undefined)
      .map((subject) => ({
        id: subject.id,
        humanName: nameOf(subject.id) ?? subject.humanName,
        subjectType: subject.subjectType,
      })),
    hops,
    terminalSubjectIds: [...result.terminalSubjectIds],
    unresolvedTerminations: result.unresolvedTerminations.map((termination) => ({
      relationshipId: termination.relationshipId,
      sourceSubjectId: termination.sourceSubjectId,
      unresolvedTargetRef: termination.unresolvedTargetRef,
    })),
    truncated: result.truncated,
    limitations: [...result.limitationCodes],
  };
}
