import {
  buildRouteIndex,
  ROUTE_DERIVATION_LABELS,
} from '@procli/analysis/builder-only/routes';
import { buildSystemModel } from '@procli/analysis/system-model';
import { projectApplicationKnowledgeGraph } from '@procli/domain/application-knowledge';
import { allSystemDomainsAvailable } from '@procli/domain/system-model';

import { sampleFiles, sampleName } from './sample';

export function readDemoRoutes() {
  const tenantId = 'sample';
  const projectId = sampleName;
  const snapshotId = 'support-desk-v1';
  const now = () => new Date('2026-01-01T00:00:00.000Z');
  const model = buildSystemModel({
    tenantId,
    projectId,
    snapshotId,
    files: sampleFiles,
    repositoryName: sampleName,
    now,
  });
  const graph = projectApplicationKnowledgeGraph({
    tenantId,
    projectId,
    snapshot: { snapshotId },
    subjects: model.subjects,
    relationships: model.relationships,
    declarations: [],
    extractors: model.extractionRuns,
    findings: [],
    domains: allSystemDomainsAvailable(),
    calculatedAt: now().toISOString(),
  });
  const index = buildRouteIndex(graph);
  return index.routes
    .filter((route) => route.kind === 'PAGE' || route.kind === 'API')
    .map((route) => ({
      id: route.subjectId,
      path: route.urlPath ?? route.path,
      kind: route.kind === 'API' ? 'API' : 'Page',
      derivation: ROUTE_DERIVATION_LABELS[route.derivation],
      file: route.filePath,
      evidence: index.subjects
        .get(route.subjectId)
        ?.evidence.find((item) => item.path === route.filePath),
      source: sampleFiles.find(({ path }) => path === route.filePath)?.content,
      connections: (index.outgoing.get(route.subjectId) ?? [])
        .filter(
          (edge) =>
            edge.type === 'NAVIGATES' ||
            edge.type === 'REDIRECTS' ||
            edge.type === 'CALLS',
        )
        .map((edge) => {
          const target = edge.targetId
            ? index.bySubjectId.get(edge.targetId)
            : undefined;
          return {
            id: edge.id,
            type:
              edge.type === 'CALLS'
                ? 'Request'
                : edge.type === 'REDIRECTS'
                  ? 'Redirect'
                  : 'Navigation',
            targetId: target?.subjectId,
            label: target?.urlPath ?? target?.path ?? edge.unresolvedTarget,
            evidence: edge.evidence.find(
              (item) => item.path === route.filePath,
            ),
          };
        })
        .filter((edge) => edge.label),
    }))
    .sort((left, right) =>
      left.kind === right.kind
        ? left.path.localeCompare(right.path)
        : left.kind === 'Page'
          ? -1
          : 1,
    );
}

export type DemoRoute = ReturnType<typeof readDemoRoutes>[number];
