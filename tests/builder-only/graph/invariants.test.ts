/**
 * The invariants the Canonical Application Graph is not allowed to break.
 *
 * Each one of these exists because breaking it produces a screen that lies
 * rather than a screen that errors, and a lie is the failure this product
 * cannot afford. A duplicated subject splits a route's relationships across two
 * rows so neither is complete. A dangling target draws an arrow to nothing. A
 * relationship with no provenance is an assertion Procli cannot back. An edge
 * carrying both a resolved target and an unresolved literal says two
 * contradictory things at once, and whichever the interface happens to read
 * first becomes the answer.
 *
 * Orphans and cycles are deliberately *not* violations. They are real shapes
 * real applications have, and the rule is that they must be reported rather
 * than quietly tidied away — a graph that dropped its orphans would look
 * tidier than the application is.
 */
import { describe, expect, it } from 'vitest';

import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
} from '@procli/contracts';
import {
  assertGraphInvariants,
  checkGraphInvariants,
  describeGraphShape,
} from '@procli/domain/application-knowledge';

const EVIDENCE = {
  id: 'ev_1',
  origin: 'REPOSITORY' as const,
  label: 'Import statement in source',
  path: 'apps/web/app/page.tsx',
  startLine: 3,
  endLine: 3,
  confidence: 'HIGH' as const,
};

function subject(id: string, over: Partial<KnowledgeSubjectDto> = {}): KnowledgeSubjectDto {
  return {
    id,
    type: 'ROUTE',
    humanName: id,
    derivation: 'PROVEN',
    evidence: [EVIDENCE],
    limitationCodes: [],
    ...over,
  };
}

function relationship(
  id: string,
  over: Partial<KnowledgeRelationshipDto> = {},
): KnowledgeRelationshipDto {
  return {
    id,
    type: 'NAVIGATES',
    sourceId: 'a',
    targetId: 'b',
    derivation: 'PROVEN',
    evidence: [EVIDENCE],
    limitationCodes: [],
    ...over,
  };
}

function graph(over: Partial<ApplicationKnowledgeGraphDto> = {}): ApplicationKnowledgeGraphDto {
  return {
    version: '1.0.0',
    projectId: 'prj_1',
    snapshotId: 'snp_1',
    subjects: [subject('a'), subject('b')],
    relationships: [relationship('r1')],
    coverage: [],
    ...over,
  };
}

function codesOf(input: ApplicationKnowledgeGraphDto): string[] {
  return checkGraphInvariants(input).violations.map((violation) => violation.code);
}

describe('a graph that holds', () => {
  it('reports no violations', () => {
    const report = checkGraphInvariants(graph());

    expect(report.violations).toEqual([]);
    expect(report.holds).toBe(true);
  });

  it('can be asserted without throwing', () => {
    expect(() => assertGraphInvariants(graph())).not.toThrow();
  });
});

describe('duplicate canonical identity', () => {
  it('is a violation naming the repeated id', () => {
    const report = checkGraphInvariants(
      graph({ subjects: [subject('a'), subject('b'), subject('a')] }),
    );

    expect(report.violations.map((violation) => violation.code)).toContain('DUPLICATE_SUBJECT_ID');
    expect(report.violations[0]?.subjectId).toBe('a');
  });

  /**
   * Two edges of the same type between the same pair mean the same thing said
   * twice. Left in, they double every relationship count a reader is shown.
   */
  it('catches a normalized relationship asserted twice', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1'),
            relationship('r2', { id: 'r2' }),
          ],
        }),
      ),
    ).toContain('DUPLICATE_RELATIONSHIP');
  });

  it('does not treat two different relationship types between one pair as duplicates', () => {
    expect(
      codesOf(
        graph({
          relationships: [relationship('r1'), relationship('r2', { type: 'RENDERS' })],
        }),
      ),
    ).not.toContain('DUPLICATE_RELATIONSHIP');
  });

  it('catches a repeated relationship id even between different pairs', () => {
    expect(
      codesOf(
        graph({
          subjects: [subject('a'), subject('b'), subject('c')],
          relationships: [relationship('r1'), relationship('r1', { targetId: 'c' })],
        }),
      ),
    ).toContain('DUPLICATE_RELATIONSHIP_ID');
  });
});

describe('dangling references', () => {
  it('catches a target that is not in the graph', () => {
    const report = checkGraphInvariants(
      graph({ relationships: [relationship('r1', { targetId: 'missing' })] }),
    );

    expect(report.violations.map((v) => v.code)).toContain('DANGLING_TARGET');
    expect(report.violations[0]?.relationshipId).toBe('r1');
  });

  it('catches a source that is not in the graph', () => {
    expect(
      codesOf(graph({ relationships: [relationship('r1', { sourceId: 'missing' })] })),
    ).toContain('DANGLING_SOURCE');
  });
});

describe('a relationship says one thing about its destination', () => {
  /**
   * The contradiction that matters most. An edge carrying both a resolved
   * target and the literal it could not resolve asserts that it both reached
   * something and did not, and the interface would show whichever it read
   * first as the answer.
   */
  it('may not carry a resolved target and an unresolved literal at once', () => {
    expect(
      codesOf(
        graph({
          relationships: [relationship('r1', { targetId: 'b', unresolvedTarget: '/maybe' })],
        }),
      ),
    ).toContain('RESOLVED_AND_UNRESOLVED_TARGET');
  });

  it('accepts an unresolved literal on its own', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', {
              targetId: undefined,
              unresolvedTarget: '/maybe',
              derivation: 'UNKNOWN',
              limitationCodes: ['DYNAMIC_TARGET'],
            }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  /**
   * An edge with neither a target nor a literal has lost the one thing that
   * made it worth keeping: what it was reaching for. It would render as an
   * arrow to nowhere with no explanation.
   */
  it('may not reach for nothing at all', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', { targetId: undefined, derivation: 'UNKNOWN' }),
          ],
        }),
      ),
    ).toContain('NO_TARGET_AND_NO_LITERAL');
  });
});

describe('provenance', () => {
  it('requires every relationship to carry evidence or say why it cannot', () => {
    expect(codesOf(graph({ relationships: [relationship('r1', { evidence: [] })] }))).toContain(
      'RELATIONSHIP_WITHOUT_PROVENANCE',
    );
  });

  /**
   * An inferred edge has no source range by definition, which is exactly why
   * it has to carry a limitation code saying so. Without one it is
   * indistinguishable from an edge somebody forgot to evidence.
   */
  it('accepts an inferred relationship that names its own limitation', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', {
              evidence: [],
              derivation: 'INFERRED',
              limitationCodes: ['INFERRED_FROM_CONVENTION'],
            }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('requires a resolved destination to be backed by evidence', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', {
              evidence: [],
              derivation: 'RESOLVED',
              limitationCodes: ['SOMETHING_ELSE'],
            }),
          ],
        }),
      ),
    ).toContain('RESOLVED_TARGET_WITHOUT_EVIDENCE');
  });

  it('requires every subject to carry evidence or a limitation', () => {
    expect(
      codesOf(graph({ subjects: [subject('a', { evidence: [] }), subject('b')] })),
    ).toContain('SUBJECT_WITHOUT_PROVENANCE');
  });
});

describe('honest state', () => {
  /**
   * BROKEN is a claim about the application: this reference goes nowhere. It
   * is the one derivation state that sends somebody hunting a bug, so it is
   * not allowed without a code saying which kind of broken it is.
   */
  it('requires a BROKEN relationship to name what is broken', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', {
              targetId: undefined,
              unresolvedTarget: '/missing',
              derivation: 'BROKEN',
            }),
          ],
        }),
      ),
    ).toContain('BROKEN_WITHOUT_REASON');
  });

  it('requires an UNKNOWN relationship to name what stopped it', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', {
              targetId: undefined,
              unresolvedTarget: '/${slug}',
              derivation: 'UNKNOWN',
            }),
          ],
        }),
      ),
    ).toContain('UNKNOWN_WITHOUT_LIMITATION');
  });

  /**
   * A resolved target and UNKNOWN are contradictory: the extractor followed
   * the reference and then reported that it could not.
   */
  it('rejects UNKNOWN on a relationship that did resolve', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r1', { derivation: 'UNKNOWN', limitationCodes: ['DYNAMIC_TARGET'] }),
          ],
        }),
      ),
    ).toContain('RESOLVED_TARGET_REPORTED_UNKNOWN');
  });
});

describe('stable ordering', () => {
  it('requires subjects to be sorted by canonical id', () => {
    expect(codesOf(graph({ subjects: [subject('b'), subject('a')] }))).toContain(
      'SUBJECTS_NOT_ORDERED',
    );
  });

  it('requires relationships to be sorted by canonical id', () => {
    expect(
      codesOf(
        graph({
          relationships: [
            relationship('r2', { type: 'RENDERS' }),
            relationship('r1'),
          ],
        }),
      ),
    ).toContain('RELATIONSHIPS_NOT_ORDERED');
  });
});

describe('assertGraphInvariants', () => {
  it('throws, naming every violation, so a broken graph cannot be served', () => {
    let message = '';
    try {
      assertGraphInvariants(graph({ relationships: [relationship('r1', { targetId: 'gone' })] }));
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain('DANGLING_TARGET');
    expect(message).toContain('r1');
  });

  /**
   * The message is read by somebody debugging an extractor, and it must not
   * become a place repository source leaks into a log.
   */
  it('names ids and codes without quoting source text', () => {
    let message = '';
    try {
      assertGraphInvariants(
        graph({
          relationships: [
            relationship('r1', {
              targetId: 'b',
              unresolvedTarget: 'const secret = "hunter2"',
            }),
          ],
        }),
      );
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toContain('hunter2');
  });
});

describe('graph shape', () => {
  /**
   * Orphans and cycles are reported, never removed. Both are shapes real
   * applications genuinely have, and a graph that tidied them away would be
   * tidier than the application — which is the one direction this analysis is
   * never allowed to err in.
   */
  it('names orphans rather than dropping them', () => {
    const shape = describeGraphShape(
      graph({ subjects: [subject('a'), subject('b'), subject('lonely')] }),
    );

    expect(shape.orphanSubjectIds).toEqual(['lonely']);
    expect(shape.orphanCount).toBe(1);
  });

  it('finds a cycle and names its members in a stable order', () => {
    const shape = describeGraphShape(
      graph({
        subjects: [subject('a'), subject('b'), subject('c')],
        relationships: [
          relationship('r1', { sourceId: 'a', targetId: 'b' }),
          relationship('r2', { sourceId: 'b', targetId: 'c' }),
          relationship('r3', { sourceId: 'c', targetId: 'a' }),
        ],
      }),
    );

    expect(shape.cyclic).toBe(true);
    expect(shape.cycleSubjectIds).toEqual(['a', 'b', 'c']);
  });

  it('finds a self-reference, which a naive walk misses', () => {
    const shape = describeGraphShape(
      graph({ relationships: [relationship('r1', { sourceId: 'a', targetId: 'a' })] }),
    );

    expect(shape.cyclic).toBe(true);
    expect(shape.cycleSubjectIds).toEqual(['a']);
  });

  it('reports an acyclic graph as acyclic', () => {
    const shape = describeGraphShape(graph());

    expect(shape.cyclic).toBe(false);
    expect(shape.cycleSubjectIds).toEqual([]);
  });

  it('counts unresolved and broken references separately', () => {
    const shape = describeGraphShape(
      graph({
        relationships: [
          relationship('r1', {
            targetId: undefined,
            unresolvedTarget: '/${slug}',
            derivation: 'UNKNOWN',
            limitationCodes: ['DYNAMIC_TARGET'],
          }),
          relationship('r2', {
            targetId: undefined,
            unresolvedTarget: '/missing',
            derivation: 'BROKEN',
            limitationCodes: ['BROKEN_REFERENCE'],
          }),
        ],
      }),
    );

    expect(shape.unresolvedCount).toBe(1);
    expect(shape.brokenCount).toBe(1);
  });

  it('is deterministic over an identical graph', () => {
    const input = graph({
      subjects: [subject('a'), subject('b'), subject('z')],
      relationships: [relationship('r1')],
    });

    expect(JSON.stringify(describeGraphShape(input))).toBe(
      JSON.stringify(describeGraphShape(input)),
    );
  });

  /**
   * A cycle detector written with recursion falls over on a deep chain long
   * before the repository is large enough to be interesting. 20,000 nodes is
   * inside the range this phase has to stay usable at.
   */
  it('survives a chain far deeper than any call stack', () => {
    const size = 20_000;
    const subjects = Array.from({ length: size }, (_, index) =>
      subject(`s${String(index).padStart(6, '0')}`),
    );
    const relationships = Array.from({ length: size - 1 }, (_, index) =>
      relationship(`r${String(index).padStart(6, '0')}`, {
        sourceId: subjects[index]!.id,
        targetId: subjects[index + 1]!.id,
      }),
    );

    const shape = describeGraphShape(graph({ subjects, relationships }));

    expect(shape.cyclic).toBe(false);
    expect(shape.orphanCount).toBe(0);
  });
});
