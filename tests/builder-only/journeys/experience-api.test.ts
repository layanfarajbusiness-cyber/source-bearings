/**
 * The Experience Model as it is served, and to whom.
 *
 * Builder Only is a builder's product, but a project can have observers who
 * may not see source, and a journey carries a file path and a line range on
 * every step. A reader who may not see source must still be able
 * to see the journey — stripping the steps would show them an application
 * nobody can move through, which is a lie about the system caused by a rule
 * about permissions.
 *
 * So redaction removes provenance and never structure, and the branch
 * expressions go with it: a condition as written is source text.
 */
import { describe, expect, test } from 'vitest';

import { buildBuilderOnlyExperienceModel } from '../../../packages/projections/src/builder-only';
import { routeBuilderOnly } from '../../../packages/application/src/builder-only/builder-only-router';
import type { SystemReadContext } from '../../../packages/domain/src/system-model';
import type { ExperienceModelDto } from '@procli/contracts';

import { buildCorpus } from './corpus';

const CORPUS = buildCorpus();

function context(role: SystemReadContext['role'] = 'BUILDER'): SystemReadContext {
  return {
    tenantId: 'ten_1',
    projectId: 'prj_1',
    userId: 'usr_1',
    role,
    snapshotId: 'snp_journeys_1',
    correlationId: 'cor_1',
  };
}

function model(role: SystemReadContext['role']): ExperienceModelDto {
  return buildBuilderOnlyExperienceModel(CORPUS.bundle, { role, pages: CORPUS.pages });
}

describe('the projection', () => {
  test('gives a builder the evidence location', () => {
    const built = model('BUILDER');
    const located = built.screens.flatMap((screen) => screen.evidence).find((item) => item.path);

    expect(located?.path).toBeTruthy();
    expect(located?.startLine).toBeGreaterThan(0);
  });

  test('keeps the evidence reference but drops its location for an observer', () => {
    const built = model('OBSERVER');

    for (const screen of built.screens) {
      for (const item of screen.evidence) {
        expect(item.path).toBeUndefined();
        expect(item.startLine).toBeUndefined();
        // Still evidenced: a reader who may not see where must not be told
        // the claim rests on nothing.
        expect(item.id.length).toBeGreaterThan(0);
      }
    }
  });

  test('never serialises a repository path for a reader who may not see source', () => {
    expect(JSON.stringify(model('OBSERVER'))).not.toContain('app/checkout/page.tsx');
  });

  test('withholds branch expressions from an observer and keeps the plain-language summary', () => {
    const observer = model('OBSERVER');
    const branch = observer.states.find((state) => state.source === 'PAGE_BRANCH');

    expect(branch).toBeDefined();
    expect(branch!.condition).toBeUndefined();
    expect(branch!.conditionSummary).toBeTruthy();
  });

  test('withholds the literal an unresolved destination was reaching for', () => {
    const observer = model('OBSERVER');

    expect(JSON.stringify(observer)).not.toContain('/orders/nowhere-at-all/receipt');
    // The gap is not hidden, only the string: the target kind still says so.
    expect(observer.interactions.some((entry) => entry.targetKind === 'UNKNOWN')).toBe(true);
  });

  test('lets no branch expression reach a reader through any field', () => {
    const observer = model('OBSERVER');
    const serialized = JSON.stringify(observer);

    // Every expression the corpus writes, checked against the whole payload
    // rather than against the one field it is expected to be in. The leak this
    // guards against was a plain-language summary that embedded the expression
    // whenever the classifier could not name it — a field nothing redacted,
    // carrying the exact identifiers redaction exists to withhold.
    for (const expression of [
      'items.length',
      'lines.length',
      'isSizeGuideOpen',
      'isPending',
      'isSuccess',
      'isError',
      'setIsSizeGuideOpen',
      'retryPayment',
      'cancelCheckout',
      'placeOrder',
    ]) {
      expect(serialized).not.toContain(expression);
    }
  });

  test('keeps a plain-language summary for a reader who may not see source', () => {
    const observer = model('OBSERVER');
    const branches = observer.states.filter((state) => state.source === 'PAGE_BRANCH');

    expect(branches.length).toBeGreaterThan(0);
    for (const branch of branches) {
      // Withholding the summary too would leave an observer a list of states with
      // no way to tell one from another.
      expect(branch.conditionSummary).toBeTruthy();
    }
  });

  test('leaves the structure intact for every reader', () => {
    const observer = model('OBSERVER');
    const builder = model('BUILDER');

    // Every screen and every state a builder sees, an observer sees. Redaction
    // takes the provenance, never the shape of the application: a journey
    // stripped of its steps would tell an observer their product has no paths
    // through it, which is a lie about the system caused by a permission rule.
    expect(observer.screens.map((screen) => screen.id).sort()).toEqual(
      builder.screens.map((screen) => screen.id).sort(),
    );
    expect(observer.states.map((state) => state.id).sort()).toEqual(
      builder.states.map((state) => state.id).sort(),
    );

    // Transitions are never fewer than a builder's.
    expect(observer.transitions.length).toBeGreaterThanOrEqual(builder.transitions.length);
  });
});

describe('the endpoint', () => {
  const queries = {
    knowledgeGraph: async () => {
      throw new Error('not used here');
    },
    pageModel: async () => null,
    experience: async (read: SystemReadContext) =>
      buildBuilderOnlyExperienceModel(CORPUS.bundle, { role: read.role, pages: CORPUS.pages }),
  };

  test('answers a GET for the experience model', async () => {
    const response = await routeBuilderOnly(
      { method: 'GET', segments: ['experience'], query: {}, actor: { ...context(), correlationId: 'cor_1' } },
      { queries },
    );

    expect(response.status).toBe(200);
    expect((response.body as ExperienceModelDto).screens.length).toBeGreaterThan(0);
  });

  test('answers 404 rather than 405 for a write', async () => {
    const response = await routeBuilderOnly(
      { method: 'POST', segments: ['experience'], query: {}, actor: { ...context(), correlationId: 'cor_1' } },
      { queries },
    );

    expect(response.status).toBe(404);
  });

  test('answers 404 for a path below it, rather than ignoring the extra segment', async () => {
    const response = await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['experience', 'something'],
        query: {},
        actor: { ...context(), correlationId: 'cor_1' },
      },
      { queries },
    );

    expect(response.status).toBe(404);
  });

  test('carries the selected snapshot into the read', async () => {
    let seen: string | undefined;

    await routeBuilderOnly(
      {
        method: 'GET',
        segments: ['experience'],
        query: { snapshot: 'snp_other' },
        actor: { ...context(), correlationId: 'cor_1' },
      },
      {
        queries: {
          ...queries,
          experience: async (read) => {
            seen = read.snapshotId;
            return buildBuilderOnlyExperienceModel(CORPUS.bundle, {
              role: read.role,
              pages: CORPUS.pages,
            });
          },
        },
      },
    );

    expect(seen).toBe('snp_other');
  });

  test('answers with a model rather than 404 when nothing was analysed', async () => {
    const empty = buildCorpus([
      { path: 'package.json', content: JSON.stringify({ name: 'empty' }) },
    ]);

    const response = await routeBuilderOnly(
      { method: 'GET', segments: ['experience'], query: {}, actor: { ...context(), correlationId: 'cor_1' } },
      {
        queries: {
          ...queries,
          experience: async (read) =>
            buildBuilderOnlyExperienceModel(empty.bundle, { role: read.role, pages: empty.pages }),
        },
      },
    );

    // "Not found" would make an unanalysed application indistinguishable from
    // a project that does not exist.
    expect(response.status).toBe(200);
    expect((response.body as ExperienceModelDto).limitationCodes).toContain(
      'NO_ROUTES_EXTRACTED_SO_NO_SCREENS_COULD_BE_BUILT',
    );
  });
});
