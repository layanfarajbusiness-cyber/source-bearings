/**
 * Route → control → journey → step evidence, through the real pipeline.
 *
 * This file exists because of a failure this repository has already paid for
 * once. A correct extractor and a correct renderer, each thoroughly tested
 * against its own fixtures, neither connected to anything: the suite green,
 * every unit right, the product not working. The tests their authors wrote
 * were the problem, because every one of them stopped at an intermediate
 * value.
 *
 * So nothing below is stubbed. A repository source goes into a real workspace
 * run; the pages it produced are read back through the real store; the
 * Experience Model is built through the real query service and the real role
 * projection; and the journey a reader would open is traced from that. The
 * final assertion follows one step all the way back to a file and a line.
 */
import { describe, expect, test } from 'vitest';

import { BuilderOnlyQueryService } from '@procli/application/builder-only/builder-only-query-service';
import { RepositoryConnectionService } from '@procli/application/repositories/repository-connection-service';
import { WorkspaceRunService } from '@procli/application/repositories/workspace-run-service';
import { createCollaborationSystemGateway } from '@procli/persistence/system/collaboration-system-gateway';
import { createInMemoryCollaborationStore } from '@procli/persistence/collaboration/in-memory-collaboration-store';
import { createInMemoryWorkspaceStore } from '@procli/persistence/workspace/workspace-store';
import { buildJourneyIndex, discoverJourneys } from '@procli/analysis/builder-only/journeys';

import {
  INSTALLATION,
  TENANT,
  USER,
  actor,
  createFakeGateway,
  seedWorkspace,
} from '../../repositories/fixtures';
import { sourceFiles } from './corpus';

async function runAndRead() {
  const store = createInMemoryCollaborationStore();
  await seedWorkspace(store);

  const workspaces = createInMemoryWorkspaceStore();
  const pending: Promise<void>[] = [];
  const gateway = createFakeGateway({
    source: { files: sourceFiles(), skippedCount: 0, truncated: false },
  });

  const runs = new WorkspaceRunService({
    store,
    workspaces,
    gateway,
    schedule: (work) => {
      pending.push(work());
    },
  });

  const connections = new RepositoryConnectionService({ store, gateway, runs });
  await connections.linkInstallation(actor(), INSTALLATION);
  const connected = await connections.connectRepository(actor(), {
    provider: 'github',
    installationId: INSTALLATION,
    fullName: 'acme/storefront',
  });

  const queued = await runs.startRun({ actor: actor(), repositoryId: connected.repositoryId });
  await Promise.all(pending);

  const finished = runs.find(queued.runId);

  // The same composition the API uses: one gateway over the canonical model,
  // one page store reached through the unit of work.
  const queries = new BuilderOnlyQueryService({
    gateway: createCollaborationSystemGateway({ store }),
    pages: {
      savePageModels: (models) =>
        store.withUnitOfWork({ tenantId: TENANT, userId: null }, (uow) =>
          uow.pageModels.savePageModels(models),
        ),
      loadPageModel: (key) =>
        store.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
          uow.pageModels.loadPageModel(key),
        ),
      listExtractedRouteIds: (key) =>
        store.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
          uow.pageModels.listExtractedRouteIds(key),
        ),
      listPageModels: (key) =>
        store.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
          uow.pageModels.listPageModels(key),
        ),
    },
  });

  const context = {
    tenantId: TENANT,
    projectId: connected.projectId,
    userId: USER,
    role: 'BUILDER' as const,
    correlationId: 'cor_spine',
  };

  return { finished, queries, context, model: await queries.experience(context) };
}

describe('the spine', () => {
  test('the run completes, so everything below reads a real snapshot', async () => {
    const { finished, model } = await runAndRead();

    expect(finished?.state).toBe('COMPLETED');
    expect(model.snapshotId).toBeTruthy();
  });

  test('the Experience Model reaches the query service, not only the extractor', async () => {
    const { model } = await runAndRead();

    // If the page store's bulk read or the projection wiring is removed, this
    // is the assertion that goes red rather than a unit test passing on a
    // value nothing in production produces.
    expect(model.screens.length).toBeGreaterThan(0);
    expect(model.interactions.length).toBeGreaterThan(0);
    expect(model.transitions.length).toBeGreaterThan(0);
  });

  test('the page reconstruction the run stored is what the states were read from', async () => {
    const { model } = await runAndRead();

    const branch = model.states.find((state) => state.source === 'PAGE_BRANCH');
    expect(branch).toBeDefined();
    expect(branch!.nodeIds.length).toBeGreaterThan(0);
  });

  test('a control resolves to the canonical route subject the routes page shows', async () => {
    const { model } = await runAndRead();

    const navigation = model.interactions.find(
      (interaction) => interaction.targetKind === 'INTERNAL_SCREEN',
    );

    expect(navigation).toBeDefined();
    const target = model.screens.find((screen) => screen.id === navigation!.targetScreenId);

    // The same canonical subject, not a copy: a route in a journey step and
    // the same route on the Routes page are one thing.
    expect(target?.routeSubjectId).toBeTruthy();
    expect(target!.id).toContain(target!.routeSubjectId);
  });

  test('a journey traced from it reaches a step whose evidence is a file and a line', async () => {
    const { queries, context, model } = await runAndRead();

    const journey = discoverJourneys(buildJourneyIndex(model)).journeys.find(
      (entry) => entry.stepCount > 1,
    );
    expect(journey).toBeDefined();

    const step = journey!.steps[1]!;
    expect(step.arrivedBy).toBeDefined();

    const located = step.arrivedBy!.evidence.find((item) => item.path);
    expect(located?.path).toMatch(/\.tsx?$/);
    expect(located?.startLine).toBeGreaterThan(0);

    // And the page behind that step is readable through the same seam the
    // step inspector uses, with the excerpt its evidence points at.
    const page = await queries.pageModel(context, step.routeSubjectId!);
    expect(page?.model.roots.length).toBeGreaterThan(0);
    expect(page?.excerpts.length).toBeGreaterThan(0);
  });

  test('a reader who may not see source gets the journey without the file', async () => {
    const { queries, context } = await runAndRead();

    const observer = await queries.experience({ ...context, role: 'OBSERVER' });

    expect(observer.screens.length).toBeGreaterThan(0);
    expect(JSON.stringify(observer)).not.toContain('app/checkout/page.tsx');
  });
});
