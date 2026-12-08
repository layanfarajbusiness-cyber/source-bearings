/**
 * Change impact, projected for one reader.
 *
 * Runs over the subjects and relationships this reader may see, so the counts
 * describe their model rather than one they cannot inspect: a reader told "9
 * things are connected" who can only see 4 of them has been given a number
 * they cannot check.
 */
import type { SystemImpactDimension, SystemImpactResponse } from '@procli/contracts';
import {
  assessChangeImpact,
  normalizeRelationships,
  projectRelationships,
  projectSubjects,
  type SystemModelBundle,
} from '@procli/domain/system-model';

import { buildSystemContext, type SystemProjectionOptions } from './system-projection';

export function buildSystemImpact(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions & { readonly subjectId: string; readonly maxDepth?: number },
): SystemImpactResponse {
  const context = buildSystemContext(bundle, options);

  const subjects = projectSubjects(bundle.subjects, options.role);
  const visibleIds = new Set(subjects.map((subject) => subject.id));
  const relationships = projectRelationships(
    normalizeRelationships(bundle.relationships),
    visibleIds,
    options.role,
  );

  const impact = assessChangeImpact(subjects, relationships, {
    subjectId: options.subjectId,
    maxDepth: options.maxDepth,
  });

  const byId = new Map(subjects.map((subject) => [subject.id, subject]));

  const dimensions: SystemImpactDimension[] = impact.dimensions.map((dimension) => ({
    key: dimension.key,
    label: dimension.label,
    count: dimension.count,
    subjects: dimension.subjectIds
      .map((id) => byId.get(id))
      .filter((subject): subject is NonNullable<typeof subject> => subject !== undefined)
      .map((subject) => ({
        id: subject.id,
        humanName: subject.humanName,
        subjectType: subject.subjectType,
      })),
  }));

  return {
    context,
    subjectId: impact.subjectId,
    subjectName: byId.get(impact.subjectId)?.humanName ?? impact.subjectId,
    depth: impact.depth,
    dimensions,
    truncated: impact.truncated,
    limitations: [...impact.limitationCodes],
  };
}
