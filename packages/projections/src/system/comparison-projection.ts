/**
 * The snapshot comparison payload.
 *
 * Comparison is projected at the reader's visibility, like everything else
 * here: the diff is computed over the subjects this reader's role projection
 * yields, with technical identity already stripped for a reader without source
 * visibility, rather than computed fully and then redacted.
 */
import type { SystemComparisonResponse } from '@procli/contracts';
import {
  compareSystemModels,
  projectRelationships,
  projectSubjects,
  type SystemModelBundle,
} from '@procli/domain/system-model';

import { buildSystemContext, type SystemProjectionOptions } from './system-projection';

export function buildSystemComparison(
  base: SystemModelBundle,
  compare: SystemModelBundle,
  options: SystemProjectionOptions,
): SystemComparisonResponse {
  const baseSubjects = projectSubjects(base.subjects, options.role);
  const compareSubjects = projectSubjects(compare.subjects, options.role);

  const baseIds = new Set(baseSubjects.map((subject) => subject.id));
  const compareIds = new Set(compareSubjects.map((subject) => subject.id));

  const comparison = compareSystemModels({
    base: {
      snapshotId: base.snapshot?.snapshotId,
      subjects: baseSubjects,
      relationships: projectRelationships(base.relationships, baseIds, options.role),
    },
    compare: {
      snapshotId: compare.snapshot?.snapshotId,
      subjects: compareSubjects,
      relationships: projectRelationships(compare.relationships, compareIds, options.role),
    },
  });

  return {
    context: buildSystemContext(compare, options),
    baseSnapshotId: comparison.baseSnapshotId,
    compareSnapshotId: comparison.compareSnapshotId,
    // Unchanged subjects are dropped from the payload but stay in the summary
    // count. A diff of four hundred rows saying "no change" is not a diff.
    changes: comparison.subjectChanges
      .filter((change) => change.kind !== 'UNCHANGED')
      .map((change) => ({
        subjectId: change.subjectId,
        canonicalKey: change.canonicalKey,
        subjectType: change.subjectType,
        humanName: change.humanName,
        kind: change.kind,
        material: change.material,
        summary: change.summary,
      })),
    relationshipChanges: comparison.relationshipChanges.map((change) => ({
      relationshipId: change.relationshipId,
      kind: change.kind,
      relationshipType: change.relationshipType,
      material: change.material,
      summary: change.summary,
    })),
    staleness: comparison.staleness.map((assessment) => ({
      subjectId: assessment.subjectId,
      humanName: assessment.humanName,
      verdict: assessment.verdict,
      reason: assessment.reason,
    })),
    summary: comparison.summary,
  };
}
