/**
 * The system-model gateway.
 *
 * Reads the project, its snapshots and the model built for the selected one,
 * and assembles the bundle every page of the workspace projects from.
 *
 * What it does with absence is the whole design. There are three different
 * kinds of nothing here and they mean entirely different things:
 *
 * - no snapshot: nobody has analysed this repository yet;
 * - a snapshot with no model: the analysis ran but no model was built from it;
 * - a model whose data-store extractor failed: we looked and could not see.
 *
 * All three produce an empty subject list, and a gateway that returned the same
 * bundle for all three would render a system with no routes, no data stores and
 * no integrations — which reads as "we checked and there is nothing there". For
 * a workspace whose entire job is describing what was built, telling those
 * apart is the product.
 */
import {
  allSystemDomainsUnavailable,
  type BuilderDeclaration,
  type SystemDomain,
  type SystemDomainStatus,
  type SystemModelBundle,
  type SystemModelGateway,
  type SystemReadContext,
  type SystemSnapshotRef,
} from '@procli/domain/system-model';

import type { CollaborationStore } from '../collaboration/collaboration-store';

export interface CollaborationSystemGatewayDeps {
  readonly store: CollaborationStore;
  readonly now?: () => Date;
}

export function createCollaborationSystemGateway(
  deps: CollaborationSystemGatewayDeps,
): SystemModelGateway {
  return {
    async loadBundle(context: SystemReadContext): Promise<SystemModelBundle> {
      const now = deps.now ? deps.now() : new Date();

      return deps.store.withUnitOfWork(
        { tenantId: context.tenantId, userId: context.userId },
        async (unitOfWork) => {
          const project = await unitOfWork.projects.find(context.projectId);

          if (!project) {
            return emptyBundle(
              context,
              now,
              allSystemDomainsUnavailable('This project could not be read.'),
            );
          }

          const snapshots = await unitOfWork.snapshots.listForProject(context.projectId);
          const latest = await unitOfWork.snapshots.latestForProject(context.projectId);

          const selected = context.snapshotId
            ? snapshots.find((snapshot) => snapshot.id === context.snapshotId)
            : latest;

          const base: SystemModelBundle = {
            ...emptyBundle(context, now, allSystemDomainsUnavailable('Not read.')),
            projectName: project.name,
            snapshot: selected ? toSnapshotRef(selected) : undefined,
            latestSnapshot: latest ? toSnapshotRef(latest) : undefined,
          };

          if (!selected) {
            return {
              ...base,
              domains: {
                ...allSystemDomainsUnavailable(
                  'No repository snapshot has been captured for this project yet.',
                ),
                // The snapshot domain is readable; it is simply empty, which is
                // a different statement from being unable to read it.
                SNAPSHOT: { availability: 'AVAILABLE' },
              },
            };
          }

          // Declarations are read whether or not a model
          // was built. A builder's statement about the system does not stop
          // being true because extraction has not run, and withholding it would
          // make a correction disappear at the moment it matters most.
          const declarationRecords = await unitOfWork.systemModel.listDeclarations(
            context.projectId,
            selected.id,
          );

          const declarations: BuilderDeclaration[] = declarationRecords.map((record) => ({
            id: record.id,
            subjectId: record.subjectId,
            field: record.field,
            statement: record.statement,
            declaredBy: record.declaredBy,
            declaredAt: record.declaredAt,
            correctsStatementId: record.correctsStatementId,
          }));

          const model = await unitOfWork.systemModel.loadModel({
            projectId: context.projectId,
            snapshotId: selected.id,
          });

          if (!model) {
            return {
              ...base,
              declarations,
              domains: {
                ...allSystemDomainsUnavailable(
                  'This snapshot was captured but no system model has been built from it.',
                ),
                SNAPSHOT: { availability: 'AVAILABLE' },
              },
            };
          }

          return {
            ...base,
            modelVersion: model.build.modelVersion,
            extractedAt: model.build.completedAt ?? model.build.startedAt,
            extractionInProgress: model.build.state === 'BUILDING',
            subjects: model.subjects,
            relationships: model.relationships,
            declarations,
            extractors: model.extractionRuns,
            // Findings are Audit's and Quality's to state. The overlay reads
            // them from those canonical engines; this bundle carries none, and
            // the domain status says so rather than implying a count of zero.
            findings: [],
            domains: model.build.domains as Record<SystemDomain, SystemDomainStatus>,
          };
        },
      );
    },
  };
}

interface SnapshotRow {
  readonly id: string;
  readonly commitSha?: string | null;
  readonly treeSha?: string | null;
  readonly branchName?: string | null;
  readonly repositoryId?: string | null;
  readonly capturedAt?: string | null;
}

function toSnapshotRef(snapshot: SnapshotRow): SystemSnapshotRef {
  return {
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha ?? undefined,
    treeSha: snapshot.treeSha ?? undefined,
    branch: snapshot.branchName ?? undefined,
    repository: snapshot.repositoryId ?? undefined,
    capturedAt: snapshot.capturedAt ?? undefined,
  };
}

function emptyBundle(
  context: SystemReadContext,
  now: Date,
  domains: Record<SystemDomain, SystemDomainStatus>,
): SystemModelBundle {
  return {
    tenantId: context.tenantId,
    projectId: context.projectId,
    subjects: [],
    relationships: [],
    declarations: [],
    extractors: [],
    findings: [],
    domains,
    calculatedAt: now.toISOString(),
  };
}

/** A gateway serving a fixed bundle, for tests and the projection worker. */
export function createStaticSystemGateway(bundle: SystemModelBundle): SystemModelGateway {
  return { async loadBundle() { return bundle; } };
}
