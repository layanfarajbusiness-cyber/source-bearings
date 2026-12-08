/**
 * The application knowledge graph, as one role may see it.
 *
 * The domain facade turns the canonical System Model into the Builder Only
 * contract. This adds the part that cannot live in the facade: who is reading.
 *
 * It matters because every claim in the graph carries a repository path and a
 * line range, and a reader without source visibility must not receive them. The
 * redaction is the canonical one from the system-model visibility rules rather
 * than a second implementation — a rule applied twice is a rule that will
 * eventually be applied differently, and the version that is wrong here leaks
 * source.
 *
 * What survives redaction is the evidence *reference*. A reader who may not
 * see where a claim comes from must still be able to see that it comes from
 * somewhere; stripping the reference entirely would tell that reader the system is
 * unevidenced precisely because they are not allowed to see the evidence.
 */
import type { ApplicationKnowledgeGraphDto } from '@procli/contracts';
import { projectApplicationKnowledgeGraph } from '@procli/domain/application-knowledge';
import {
  projectEvidence,
  projectRelationships,
  projectSubjects,
} from '@procli/domain/system-model';
import type { DomainCoverageOptions } from '@procli/domain/application-knowledge';
import type { RoleProjection, SystemModelBundle } from '@procli/domain/system-model';

export function buildApplicationKnowledgeGraph(
  bundle: SystemModelBundle,
  options: DomainCoverageOptions & { readonly role: RoleProjection },
): ApplicationKnowledgeGraphDto {
  const subjects = projectSubjects(bundle.subjects, options.role).map((subject) => ({
    ...subject,
    evidence: subject.evidence.map((item) => projectEvidence(item, options.role)),
  }));

  const visibleIds = new Set(subjects.map((subject) => subject.id));

  return projectApplicationKnowledgeGraph(
    {
      ...bundle,
      subjects,
      relationships: projectRelationships(bundle.relationships, visibleIds, options.role),
    },
    { pageExtraction: options.pageExtraction },
  );
}
