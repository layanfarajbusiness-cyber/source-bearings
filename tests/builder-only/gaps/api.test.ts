/**
 * Serving findings: the routes, the request validation, the notes and the
 * redaction.
 *
 * Four failures this guards against, none of which is visible from inside a
 * component:
 *
 * - A filter the server quietly ignores produces a screen showing more than
 *   the reader asked for with the chip still lit, and they will read the extra
 *   rows as matches. Every parameter is honoured or rejected, never dropped.
 * - A reader with no entitlement to source receiving a field name, a file path
 *   or a normalized structure. The projection is asserted per role rather than
 *   trusted.
 * - A note landing without an audit entry, or attaching to a finding that does
 *   not exist.
 * - A reader who may not annotate being told the path exists. They get a 404,
 *   because the alternative confirms that somebody else's project has findings
 *   worth annotating.
 */
import { describe, expect, test } from 'vitest';

import { BuilderOnlyQueryService } from '../../../packages/application/src/builder-only/builder-only-query-service';
import { routeBuilderOnly } from '../../../packages/application/src/builder-only/builder-only-router';
import { createInMemoryDataFlowStore } from '../../../packages/persistence/src/builder-only/data-flow-store';
import { createInMemoryPageModelStore } from '../../../packages/persistence/src/builder-only/page-model-store';
import {
  createInMemoryGapAnalysisStore,
  createInMemoryGapAnnotationStore,
  emptyGapState,
} from '../../../packages/persistence/src/builder-only/gap-store';
import type {
  DuplicationResponse,
  GapAnnotationDto,
  GapFindingView,
  GapsCatalogueResponse,
  ReconciliationResponse,
} from '../../../packages/contracts/src';
import type { SystemReadContext } from '../../../packages/domain/src/system-model';
import { bundle } from '../../system-model/fixtures';
import { buildGapCorpus, COMMIT_SHA, PREVIOUS_SNAPSHOT_ID, SNAPSHOT_ID } from './corpus';

const corpus = buildGapCorpus();

const CONTEXT = (role: SystemReadContext['role'] = 'BUILDER') => ({
  tenantId: 'ten_1',
  projectId: 'prj_1',
  userId: 'usr_1',
  role,
  snapshotId: SNAPSHOT_ID,
  correlationId: 'cor_1',
});

interface Harness {
  readonly queries: BuilderOnlyQueryService;
  readonly state: ReturnType<typeof emptyGapState>;
}

function harness(
  options: { analysed?: boolean; previous?: 'same' | 'weaker' | 'none' } = {},
): Harness {
  const state = emptyGapState();
  const gapAnalyses = createInMemoryGapAnalysisStore(() => state);
  const gapAnnotations = createInMemoryGapAnnotationStore(() => state);

  const dataFlows = createInMemoryDataFlowStore();
  const pages = createInMemoryPageModelStore();

  if (options.analysed !== false) {
    void gapAnalyses.saveGapAnalysis({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: SNAPSHOT_ID,
      findings: corpus.analysis.findings,
      reconciliation: corpus.analysis.reconciliation,
      duplication: corpus.analysis.duplication,
      coverage: corpus.analysis.coverage,
      truncated: corpus.analysis.truncated,
      limitationCodes: corpus.analysis.limitationCodes,
      excerpts: [],
      analyzerId: corpus.analysis.analyzerId,
      analyzerVersion: corpus.analysis.analyzerVersion,
      analysedAt: '2026-09-20T09:00:00.000Z',
    });
  }

  if (options.previous === 'same' || options.previous === 'weaker') {
    void gapAnalyses.saveGapAnalysis({
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: PREVIOUS_SNAPSHOT_ID,
      findings: corpus.analysis.findings,
      reconciliation: [],
      duplication: [],
      coverage:
        options.previous === 'weaker'
          ? corpus.analysis.coverage.map((entry) =>
              entry.domain === 'ROUTES'
                ? { ...entry, state: 'PARTIAL' as const, limitationCodes: ['TRUNCATED'] }
                : entry,
            )
          : corpus.analysis.coverage,
      truncated: false,
      limitationCodes: [],
      excerpts: [],
      analyzerId: corpus.analysis.analyzerId,
      analyzerVersion: corpus.analysis.analyzerVersion,
      analysedAt: '2026-09-19T09:00:00.000Z',
    });
  }

  const queries = new BuilderOnlyQueryService({
    gateway: {
      loadBundle: async () =>
        bundle({
          snapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
          latestSnapshot: { snapshotId: SNAPSHOT_ID, commitSha: COMMIT_SHA, branch: 'main' },
          subjects: corpus.subjects,
          relationships: corpus.relationships,
        }),
    },
    pages,
    dataFlows,
    gapAnalyses,
    gapAnnotations,
    previousAnalysedSnapshotId: async () =>
      options.previous === 'same' || options.previous === 'weaker'
        ? PREVIOUS_SNAPSHOT_ID
        : undefined,
    now: () => new Date('2026-09-20T10:00:00.000Z'),
  });

  return { queries, state };
}

async function get(
  segments: readonly string[],
  query: Readonly<Record<string, string>> = {},
  options: { role?: SystemReadContext['role']; previous?: 'same' | 'weaker' | 'none' } = {},
) {
  return routeBuilderOnly(
    { method: 'GET', segments, query, actor: CONTEXT(options.role) },
    { queries: harness({ previous: options.previous }).queries },
  );
}

describe('the catalogue route', () => {
  test('serves the summary, the groups and the facets together', async () => {
    const response = await get(['gaps']);
    const body = response.body as GapsCatalogueResponse;

    expect(response.status).toBe(200);
    expect(body.snapshotId).toBe(SNAPSHOT_ID);
    expect(body.groups.length).toBeGreaterThan(0);
    expect(body.facets.classifications.length).toBeGreaterThan(0);
    expect(body.coverage).toHaveLength(9);
  });

  test('a filter the contract does not accept is rejected, never ignored', async () => {
    const response = await get(['gaps'], { classification: 'NOT_A_THING' });

    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toContain('classification');
  });

  test('a filter the contract accepts narrows the result', async () => {
    const all = (await get(['gaps'])).body as GapsCatalogueResponse;
    const narrowed = (await get(['gaps'], { classification: 'CONFIRMED_DEFECT' }))
      .body as GapsCatalogueResponse;

    expect(narrowed.total).toBeLessThan(all.total);
    for (const group of narrowed.groups) {
      expect(group.primary.classification).toBe('CONFIRMED_DEFECT');
    }
  });

  test('a limit that is not a whole number is rejected', async () => {
    expect((await get(['gaps'], { limit: '12abc' })).status).toBe(400);
  });

  test('facets describe the same set the rows came from', async () => {
    const narrowed = (await get(['gaps'], { classification: 'CONFIRMED_DEFECT' }))
      .body as GapsCatalogueResponse;

    const counted = narrowed.facets.classifications.reduce(
      (total, entry) => total + entry.count,
      0,
    );

    expect(counted).toBe(narrowed.total);
  });

  test('a project with no analysis gets a summary of unavailability, never zeros', async () => {
    const response = await routeBuilderOnly(
      { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
      { queries: harness({ analysed: false }).queries },
    );
    const body = response.body as GapsCatalogueResponse;

    expect(response.status).toBe(200);
    expect(body.groups).toEqual([]);
    expect(body.limitationCodes).toContain('GAP_ANALYSIS_NOT_RUN_FOR_THIS_SNAPSHOT');
    // Not a zero. A zero is a claim that nothing is wrong with the
    // application, and nothing here supports one.
    expect(body.summary.newFindings.value).toBeUndefined();
    expect(body.summary.newFindings.unavailableReason).toBeDefined();
  });
});

describe('lifecycle through the service', () => {
  test('with no previous snapshot the change counts are unavailable', async () => {
    const body = (await get(['gaps'])).body as GapsCatalogueResponse;

    expect(body.summary.newFindings.value).toBeUndefined();
    expect(body.summary.comparisonLimitationCodes).toContain('NO_PREVIOUS_SNAPSHOT_TO_COMPARE');
  });

  test('with an identical previous snapshot everything is continuing', async () => {
    const body = (await get(['gaps'], {}, { previous: 'same' })).body as GapsCatalogueResponse;

    expect(body.summary.newFindings.value).toBe(0);
    expect(body.summary.continuingFindings.value).toBeGreaterThan(0);
    expect(body.summary.comparedToSnapshotId).toBe(PREVIOUS_SNAPSHOT_ID);
  });

  test('a stronger current snapshot does not invent resolutions', async () => {
    const body = (await get(['gaps'], {}, { previous: 'weaker' })).body as GapsCatalogueResponse;

    expect(body.summary.resolvedFindings.value).toBe(0);
  });
});

describe('one finding', () => {
  test('is addressed by fingerprint and carries its group', async () => {
    const catalogue = (await get(['gaps'])).body as GapsCatalogueResponse;
    const fingerprint = catalogue.groups[0]?.primary.fingerprint as string;

    const response = await get(['gaps', fingerprint]);
    const body = response.body as GapFindingView;

    expect(response.status).toBe(200);
    expect(body.group.primary.fingerprint).toBe(fingerprint);
  });

  test('a fingerprint this snapshot does not hold is a 404, never an empty finding', async () => {
    const response = await get(['gaps', 'ffffffffffffffff']);

    expect(response.status).toBe(404);
  });
});

describe('the reconciliation and duplication routes', () => {
  test('reconciliation is bounded and says what bound it', async () => {
    const response = await get(['reconciliation'], { limit: '1' });
    const body = response.body as ReconciliationResponse;

    expect(response.status).toBe(200);
    expect(body.records).toHaveLength(1);
    expect(body.limit).toBe(1);
    expect(body.total).toBeGreaterThan(1);
  });

  test('duplication is bounded the same way', async () => {
    const response = await get(['duplication'], { limit: '1' });
    const body = response.body as DuplicationResponse;

    expect(response.status).toBe(200);
    expect(body.candidates.length).toBeLessThanOrEqual(1);
  });

  test('the records past the first page can be asked for', async () => {
    // A bound with no way past it is a list that ends silently where the bound
    // is. Both tables page, so both routes have to answer an offset.
    const first = (await get(['reconciliation'], { limit: '1' })).body as ReconciliationResponse;
    const second = (await get(['reconciliation'], { limit: '1', offset: '1' }))
      .body as ReconciliationResponse;

    expect(second.offset).toBe(1);
    expect(second.records).toHaveLength(1);
    expect(second.records[0]?.id).not.toBe(first.records[0]?.id);
  });

  test('an annotation is only ever written by a POST', async () => {
    // The verb is the authorization boundary. A route that answered a GET the
    // same way would let a link write somebody's note.
    const response = await get(['gaps', 'ffffffffffffffff', 'annotation']);

    expect(response.status).toBe(404);
  });
});

describe('what each role may see', () => {
  test('a builder receives paths, field names and the compared structure', async () => {
    const body = (await get(['reconciliation'], {}, { role: 'BUILDER' }))
      .body as ReconciliationResponse;

    const named = body.records.find(
      (record) => (record.backend?.acceptedFields.length ?? 0) > 0,
    );

    expect(named?.backend?.acceptedFields[0]?.name).not.toBe('a field');
  });

  test('an observer receives no field name, no declared type and no rule', async () => {
    const body = (await get(['reconciliation'], {}, { role: 'OBSERVER' }))
      .body as ReconciliationResponse;

    for (const record of body.records) {
      for (const field of [
        ...(record.frontend?.requestFields ?? []),
        ...(record.backend?.acceptedFields ?? []),
      ]) {
        expect(field.name).toBe('a field');
        expect(field.type).toBeUndefined();
        expect(field.constraints).toEqual([]);
      }
    }
  });

  test('an observer receives no normalized structure to compare', async () => {
    const body = (await get(['duplication'], {}, { role: 'OBSERVER' })).body as DuplicationResponse;

    for (const candidate of body.candidates) {
      // The fingerprint *is* the normalized structure, shown rather than
      // hashed so a reader can check the match — which makes it source.
      expect(candidate.fingerprint).toBe('');
      for (const member of candidate.members) {
        expect(member.normalizedOutline).toEqual([
          'The structure that was compared is not shown to this reader.',
        ]);
      }
      // The classification survives. An observer is entitled to know that two
      // things are duplicated, and not to know what they look like.
      expect(candidate.classification).toBeDefined();
    }
  });

  test('an observer receives no technical explanation and no source path', async () => {
    const catalogue = (await get(['gaps'], {}, { role: 'OBSERVER' })).body as GapsCatalogueResponse;

    for (const group of catalogue.groups) {
      for (const finding of [group.primary, ...group.supporting]) {
        expect(finding.technicalExplanation).toContain('not shown to this reader');
        expect(finding.primarySubject.unresolvedTarget).toBeUndefined();
        for (const evidence of finding.evidence) expect(evidence.path).toBeUndefined();
      }
    }
  });

  test('an observer receives no literal the source wrote, in any sentence', async () => {
    // The leak this asserts is closed is the easy one to miss. Redacting
    // `unresolvedTarget` while leaving the same string quoted in the title
    // above it makes the redaction decorative, and the title is the one field
    // every surface renders.
    const catalogue = (await get(['gaps'], {}, { role: 'OBSERVER' })).body as GapsCatalogueResponse;

    // Module paths, symbols and field identifiers. A *route pattern* is
    // deliberately not on this list: the canonical visibility rules already
    // treat route addresses as plain detail, because any reader is entitled to
    // know the addresses of the application. The
    // literal a resolver could not follow is on it, because that one is as
    // often an internal host or a feature flag as it is an address.
    const literals = [
      '/chekout/review',
      'submitOrder',
      './missing-actions',
      'giftNote',
      'couponCode',
      'OrderSchema',
    ];

    for (const group of catalogue.groups) {
      for (const finding of [group.primary, ...group.supporting]) {
        for (const literal of literals) {
          expect(finding.title).not.toContain(literal);
          expect(finding.explanation).not.toContain(literal);
        }
      }
    }
  });

  test('a builder does receive those literals, because they are the point', async () => {
    // The redaction above is worth nothing if the unredacted version is also
    // vague. A builder gets the name of the thing that is missing.
    const catalogue = (await get(['gaps'], {}, { role: 'BUILDER' })).body as GapsCatalogueResponse;

    const everything = catalogue.groups
      .flatMap((group) => [group.primary, ...group.supporting])
      .map((finding) => `${finding.title} ${finding.explanation}`)
      .join(' ');

    expect(everything).toContain('/chekout/review');
  });

  test('an observer receives no recommendation composed from a withheld literal', async () => {
    // The recommendation is composed from the same string the title is
    // redacted for, so leaving it through would put the withheld literal back
    // on the page two lines below the sentence that withheld it.
    const catalogue = (await get(['gaps'], {}, { role: 'OBSERVER' })).body as GapsCatalogueResponse;

    for (const group of catalogue.groups) {
      for (const finding of [group.primary, ...group.supporting]) {
        if (finding.recommendation === undefined) continue;
        expect(finding.recommendation).not.toContain('/chekout/review');
        expect(finding.recommendation).not.toContain('giftNote');
      }
    }
  });

  test('a builder still gets a recommendation that names the thing', async () => {
    const catalogue = (await get(['gaps'], {}, { role: 'BUILDER' })).body as GapsCatalogueResponse;
    const recommendations = catalogue.groups
      .flatMap((group) => [group.primary, ...group.supporting])
      .map((finding) => finding.recommendation ?? '')
      .join(' ');

    expect(recommendations).toContain('/chekout/review');
  });

  test('an observer still receives the finding itself', async () => {
    // Blanking the finding would hide a fact about their application behind a
    // rule about their permissions.
    const catalogue = (await get(['gaps'], {}, { role: 'OBSERVER' })).body as GapsCatalogueResponse;

    expect(catalogue.groups.length).toBeGreaterThan(0);
    expect(catalogue.groups[0]?.primary.explanation.length).toBeGreaterThan(40);
  });
});

describe('notes on a finding', () => {
  async function annotate(
    fingerprint: string,
    body: unknown,
    role: SystemReadContext['role'] = 'BUILDER',
    shared?: Harness,
  ) {
    const built = shared ?? harness();

    return {
      response: await routeBuilderOnly(
        {
          method: 'POST',
          segments: ['gaps', fingerprint, 'annotation'],
          query: {},
          body,
          actor: CONTEXT(role),
        },
        { queries: built.queries },
      ),
      harness: built,
    };
  }

  test('a builder can mark a finding, and the note is stored with an audit entry', async () => {
    const catalogue = (await get(['gaps'])).body as GapsCatalogueResponse;
    const fingerprint = catalogue.groups[0]?.primary.fingerprint as string;

    const { response, harness: built } = await annotate(fingerprint, {
      status: 'INTENTIONAL',
      reason: 'The old address is kept for a partner integration.',
    });

    expect(response.status).toBe(200);
    expect((response.body as GapAnnotationDto).status).toBe('INTENTIONAL');
    expect(built.state.annotations.size).toBe(1);
    // One call, both rows. A decision that landed without a record of who made
    // it is the one thing this store must not allow.
    expect(built.state.audit).toHaveLength(1);
    expect(built.state.audit[0]?.actorUserId).toBe('usr_1');
  });

  test('the finding itself is untouched by the note', async () => {
    const built = harness();
    const catalogue = (
      await routeBuilderOnly(
        { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
        { queries: built.queries },
      )
    ).body as GapsCatalogueResponse;

    const before = catalogue.groups[0]?.primary;
    await annotate(before?.fingerprint as string, { status: 'FALSE_POSITIVE' }, 'BUILDER', built);

    const after = (
      await routeBuilderOnly(
        { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
        { queries: built.queries },
      )
    ).body as GapsCatalogueResponse;

    const marked = after.groups.find(
      (group) => group.primary.fingerprint === before?.fingerprint,
    );

    expect(marked?.primary.classification).toBe(before?.classification);
    expect(marked?.primary.explanation).toBe(before?.explanation);
    expect(marked?.annotation?.status).toBe('FALSE_POSITIVE');
  });

  test('a dismissal does not remove the finding from the catalogue', async () => {
    const built = harness();
    const before = (
      await routeBuilderOnly(
        { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
        { queries: built.queries },
      )
    ).body as GapsCatalogueResponse;

    await annotate(
      before.groups[0]?.primary.fingerprint as string,
      { status: 'FALSE_POSITIVE' },
      'BUILDER',
      built,
    );

    const after = (
      await routeBuilderOnly(
        { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
        { queries: built.queries },
      )
    ).body as GapsCatalogueResponse;

    expect(after.total).toBe(before.total);
  });

  test('a reader who may not annotate is told the path does not exist', async () => {
    const catalogue = (await get(['gaps'])).body as GapsCatalogueResponse;

    for (const role of ['REVIEWER', 'OBSERVER'] as const) {
      const { response } = await annotate(
        catalogue.groups[0]?.primary.fingerprint as string,
        { status: 'INTENTIONAL' },
        role,
      );

      // Not a 403. The alternative confirms that somebody else's project has
      // findings worth annotating.
      expect(response.status).toBe(404);
    }
  });

  test('a note against a finding this analysis does not hold is refused', async () => {
    const { response, harness: built } = await annotate('ffffffffffffffff', {
      status: 'INTENTIONAL',
    });

    expect(response.status).toBe(404);
    expect(built.state.annotations.size).toBe(0);
  });

  test('a status the contract does not define is rejected', async () => {
    const catalogue = (await get(['gaps'])).body as GapsCatalogueResponse;
    const { response } = await annotate(catalogue.groups[0]?.primary.fingerprint as string, {
      status: 'SOMETHING_ELSE',
    });

    expect(response.status).toBe(400);
  });

  test('a note longer than the bound is rejected', async () => {
    const catalogue = (await get(['gaps'])).body as GapsCatalogueResponse;
    const { response } = await annotate(catalogue.groups[0]?.primary.fingerprint as string, {
      status: 'ACKNOWLEDGED',
      note: 'x'.repeat(2001),
    });

    expect(response.status).toBe(400);
  });

  test('a note whose finding is gone becomes orphaned rather than reattached', async () => {
    const built = harness();
    const catalogue = (
      await routeBuilderOnly(
        { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
        { queries: built.queries },
      )
    ).body as GapsCatalogueResponse;

    await annotate(
      catalogue.groups[0]?.primary.fingerprint as string,
      { status: 'INTENTIONAL' },
      'BUILDER',
      built,
    );

    // Re-analyse into an analysis that holds none of the old fingerprints.
    built.state.analyses.clear();
    const stored = {
      tenantId: 'ten_1',
      projectId: 'prj_1',
      snapshotId: SNAPSHOT_ID,
      findings: [],
      reconciliation: [],
      duplication: [],
      coverage: corpus.analysis.coverage,
      truncated: false,
      limitationCodes: [],
      excerpts: [],
      analyzerId: corpus.analysis.analyzerId,
      analyzerVersion: corpus.analysis.analyzerVersion,
      analysedAt: '2026-09-21T09:00:00.000Z',
    };
    built.state.analyses.set(`ten_1::prj_1::${SNAPSHOT_ID}`, stored);

    const after = (
      await routeBuilderOnly(
        { method: 'GET', segments: ['gaps'], query: {}, actor: CONTEXT() },
        { queries: built.queries },
      )
    ).body as GapsCatalogueResponse;

    // The note survives and is not moved onto anything. Reattaching it to a
    // similar finding is how a decision about one problem excuses another.
    expect(after.groups).toEqual([]);
    expect(built.state.annotations.size).toBe(1);
  });

  test('every other verb on every other path is a 404, never a 405', async () => {
    for (const segments of [['gaps'], ['reconciliation'], ['duplication'], ['knowledge-graph']]) {
      const response = await routeBuilderOnly(
        { method: 'POST', segments, query: {}, actor: CONTEXT() },
        { queries: harness().queries },
      );

      // A 405 advertises that the path exists and takes other verbs somewhere.
      expect(response.status).toBe(404);
    }
  });
});

describe('names, never identifiers', () => {
  test('the duplication response names the routes it points at', async () => {
    // Reuse is shown and never filed, so its routes reach no finding and the
    // page has nowhere else to look a name up. Without this the interface
    // printed a subject id where a reader expects one of their own pages.
    const body = (await get(['duplication'])).body as DuplicationResponse;

    const pointedAt = new Set(
      body.candidates.flatMap((candidate) =>
        candidate.members.flatMap((member) => member.routeSubjectIds),
      ),
    );

    expect(pointedAt.size).toBeGreaterThan(0);
    for (const routeSubjectId of pointedAt) {
      expect(body.routeNames[routeSubjectId]).toBeDefined();
      expect(body.routeNames[routeSubjectId]).not.toMatch(/^sub_/);
    }
  });
});
