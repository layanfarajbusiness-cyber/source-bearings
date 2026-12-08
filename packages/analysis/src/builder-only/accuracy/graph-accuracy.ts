/**
 * Measuring whether the Canonical Application Graph tells the truth, and how
 * much of the truth it tells.
 *
 * The page-accuracy harness beside this one gates precision and merely reports
 * recall, for a good reason: a page that omits something is incomplete, and
 * incompleteness is survivable when it is labelled, whereas a page that shows
 * something which is not there is a lie. That asymmetry is right for a
 * reconstruction of one screen.
 *
 * It is wrong for the graph, and this file exists because of the specific way
 * it is wrong. A resolver that resolves nothing has perfect precision. It
 * asserts no false relationship because it asserts no relationship, and under a
 * precision-only gate it scores 1.00 and ships. That is not a hypothetical: a
 * component imported through a path alias used to resolve to nothing, so pages
 * reported themselves as rendering nothing, and no precision gate anywhere
 * could see it — every claim that survived was true, and almost none survived.
 *
 * So recall is gated here too, per dimension, and a scenario that expected
 * relationships and found none fails however clean its precision is.
 *
 * Expectations are written as identities rather than counts, in a notation an
 * owner can read and check against the fixture beside it:
 *
 *     'RENDERS Home -> Button'          a resolved relationship
 *     'NAVIGATES Basket -> ?/${slug}'   a reference that must stay unresolved
 *     'NAVIGATES Basket -> !/missing'   a reference that must be reported broken
 *
 * Counting would say a page has three components. Naming says which three,
 * which is the only version that catches a graph that found the right number of
 * the wrong things.
 */
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
} from '@procli/contracts';

/** The marker that says a destination must remain unresolved. */
export const UNRESOLVED_MARKER = '?';
/** The marker that says a destination must be reported as genuinely broken. */
export const BROKEN_MARKER = '!';

export interface AccuracyBucket {
  readonly expected: number;
  readonly actual: number;
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly falseNegative: number;
  /**
   * TP / (TP + FP), and 1 when nothing was asserted.
   *
   * The `1` is why this number cannot be gated alone: asserting nothing is
   * perfectly precise.
   */
  readonly precision: number;
  /** TP / (TP + FN), and 1 when nothing was expected. Gated. */
  readonly recall: number;
}

export type AccuracyDimension =
  | 'SUBJECTS'
  | 'RELATIONSHIPS'
  | 'UNRESOLVED'
  | 'BROKEN'
  | 'EVIDENCE'
  | 'DERIVATION';

export const ACCURACY_DIMENSIONS = [
  'SUBJECTS',
  'RELATIONSHIPS',
  'UNRESOLVED',
  'BROKEN',
  'EVIDENCE',
  'DERIVATION',
] as const satisfies readonly AccuracyDimension[];

export interface EvidenceExpectation {
  /** The subject's human name, as the interface shows it. */
  readonly subject: string;
  /** The file the evidence must point at. */
  readonly path: string;
  /** The line it must cover, where the fixture pins one. */
  readonly line?: number;
}

export interface DerivationExpectation {
  /** A relationship in the `TYPE source -> target` notation. */
  readonly relationship: string;
  readonly derivation: KnowledgeDerivationState;
  /** A limitation code the relationship must carry. */
  readonly limitationCode?: string;
}

export interface GraphExpectation {
  /** Subject human names that must exist. */
  readonly subjects?: readonly string[];
  /**
   * Subject human names that must NOT exist.
   *
   * An imported-but-never-rendered component belongs here: it is in the file,
   * it is not on any screen, and a graph that shows it as a rendered element has
   * invented something a person would go looking for.
   */
  readonly absentSubjects?: readonly string[];
  /** Resolved relationships, as `TYPE source -> target`. */
  readonly relationships?: readonly string[];
  /** Relationships that must NOT be asserted, in the same notation. */
  readonly absentRelationships?: readonly string[];
  /** References that must stay unresolved, as `TYPE source -> ?literal`. */
  readonly unresolved?: readonly string[];
  /** References that must be reported broken, as `TYPE source -> !literal`. */
  readonly broken?: readonly string[];
  readonly evidence?: readonly EvidenceExpectation[];
  readonly derivations?: readonly DerivationExpectation[];
}

export interface GraphAccuracyScenario {
  readonly id: string;
  /** What this scenario is for, in words an owner reviewing it can check. */
  readonly description: string;
  readonly expect: GraphExpectation;
}

export interface ScenarioScore {
  readonly id: string;
  readonly description: string;
  /** Readable offences, so a gate failure is worth reading. */
  readonly offences: readonly string[];
  readonly buckets: Readonly<Record<AccuracyDimension, AccuracyBucket>>;
}

export interface CorpusScore {
  readonly scenarios: readonly ScenarioScore[];
  readonly overall: Readonly<Record<AccuracyDimension, AccuracyBucket>>;
  readonly offences: readonly string[];
}

/* --------------------------------------------------------------- notation */

interface ParsedRelationship {
  readonly type: string;
  readonly source: string;
  readonly target: string;
  readonly expectation: 'RESOLVED' | 'UNRESOLVED' | 'BROKEN';
}

/**
 * Reads one line of the expectation notation.
 *
 * Deliberately strict. A typo in a corpus entry that parsed as something else
 * would be an expectation quietly testing the wrong thing, which is worse than
 * a corpus that refuses to load.
 */
export function parseRelationshipExpectation(line: string): ParsedRelationship {
  const match = /^([A-Z_]+)\s+(.+?)\s*->\s*(.+)$/.exec(line.trim());
  if (!match) {
    throw new Error(
      `Corpus expectation is not in the form "TYPE source -> target": ${JSON.stringify(line)}`,
    );
  }

  const [, type, source, rawTarget] = match as unknown as [string, string, string, string];

  if (rawTarget.startsWith(UNRESOLVED_MARKER)) {
    return {
      type,
      source,
      target: rawTarget.slice(UNRESOLVED_MARKER.length),
      expectation: 'UNRESOLVED',
    };
  }

  if (rawTarget.startsWith(BROKEN_MARKER)) {
    return { type, source, target: rawTarget.slice(BROKEN_MARKER.length), expectation: 'BROKEN' };
  }

  return { type, source, target: rawTarget, expectation: 'RESOLVED' };
}

/* ----------------------------------------------------------------- scoring */

function bucket(input: {
  expected: readonly string[];
  actual: readonly string[];
}): AccuracyBucket {
  const expectedSet = new Set(input.expected);
  const actualSet = new Set(input.actual);

  let truePositive = 0;
  for (const item of expectedSet) if (actualSet.has(item)) truePositive += 1;

  const falseNegative = expectedSet.size - truePositive;
  const falsePositive = 0;

  return {
    expected: expectedSet.size,
    actual: actualSet.size,
    truePositive,
    falsePositive,
    falseNegative,
    precision: 1,
    recall: expectedSet.size === 0 ? 1 : truePositive / expectedSet.size,
  };
}

/**
 * A bucket that also counts what was asserted and should not have been.
 *
 * Separate from `bucket` because a false positive here is not "something extra
 * was found" — a graph is allowed to find more than the corpus names — but
 * specifically something the corpus said must not be there.
 */
function bucketWithForbidden(input: {
  expected: readonly string[];
  found: readonly string[];
  forbidden: readonly string[];
  present: (item: string) => boolean;
}): AccuracyBucket {
  const base = bucket({ expected: input.expected, actual: input.found });
  const falsePositive = input.forbidden.filter((item) => input.present(item)).length;

  const denominator = base.truePositive + falsePositive;

  return {
    ...base,
    falsePositive,
    precision: denominator === 0 ? 1 : base.truePositive / denominator,
  };
}

const EMPTY_BUCKET: AccuracyBucket = {
  expected: 0,
  actual: 0,
  truePositive: 0,
  falsePositive: 0,
  falseNegative: 0,
  precision: 1,
  recall: 1,
};

/**
 * A name per subject that identifies exactly one subject.
 *
 * Human names are not unique, and legitimately so: a page at `/orders` and the
 * endpoint at `/api/orders` are both "Orders", and a reader looking at either in
 * context knows which is which. A corpus expectation has no context, so a shared
 * name is qualified with the subject's family — `Orders (ROUTE)` against
 * `Orders (API_ENDPOINT)`.
 *
 * Only shared names are qualified. Qualifying every name would make the corpus
 * unreadable, which is the one thing it cannot afford to be: its whole value is
 * that an owner can check an expectation against the fixture beside it.
 */
function displayNames(graph: ApplicationKnowledgeGraphDto): Map<string, string> {
  const counts = new Map<string, number>();
  for (const subject of graph.subjects) {
    counts.set(subject.humanName, (counts.get(subject.humanName) ?? 0) + 1);
  }

  return new Map(
    graph.subjects.map((subject) => [
      subject.id,
      (counts.get(subject.humanName) ?? 0) > 1
        ? `${subject.humanName} (${subject.type})`
        : subject.humanName,
    ]),
  );
}

/**
 * Names one relationship the way the corpus notation does.
 *
 * Resolved edges use the target's human name; an unresolved or broken one uses
 * the literal, prefixed by its marker, so the three cases can never be confused
 * for each other when an expectation is matched.
 */
function describe(
  relationship: KnowledgeRelationshipDto,
  nameOf: (id: string) => string | undefined,
): string {
  const source = nameOf(relationship.sourceId) ?? relationship.sourceId;

  if (relationship.targetId !== undefined) {
    const target = nameOf(relationship.targetId) ?? relationship.targetId;
    return `${relationship.type} ${source} -> ${target}`;
  }

  const marker = relationship.derivation === 'BROKEN' ? BROKEN_MARKER : UNRESOLVED_MARKER;
  return `${relationship.type} ${source} -> ${marker}${relationship.unresolvedTarget ?? ''}`;
}

/**
 * Scores one scenario against the graph built from its fixture.
 *
 * Every dimension is scored separately rather than averaged. One number would
 * let strong route discovery hide weak navigation resolution, which is exactly
 * the failure a reader cannot see from outside — on screen, every claim looks
 * equally confident.
 */
export function scoreScenario(
  scenario: GraphAccuracyScenario,
  graph: ApplicationKnowledgeGraphDto,
): ScenarioScore {
  const offences: string[] = [];
  const expect = scenario.expect;

  const nameById = displayNames(graph);
  const nameOf = (id: string): string | undefined => nameById.get(id);

  const subjectNames = [...nameById.values()];
  const subjectNameSet = new Set(subjectNames);

  /* -------------------------------------------------------------- subjects */

  const subjects = bucketWithForbidden({
    expected: expect.subjects ?? [],
    found: (expect.subjects ?? []).filter((name) => subjectNameSet.has(name)),
    forbidden: expect.absentSubjects ?? [],
    present: (name) => subjectNameSet.has(name),
  });

  for (const name of expect.subjects ?? []) {
    if (!subjectNameSet.has(name)) offences.push(`Expected a subject named ${name}; none exists.`);
  }
  for (const name of expect.absentSubjects ?? []) {
    if (subjectNameSet.has(name)) {
      offences.push(`A subject named ${name} exists and the fixture says it must not.`);
    }
  }

  /* --------------------------------------------------------- relationships */

  const described = new Set(graph.relationships.map((relationship) => describe(relationship, nameOf)));
  const has = (line: string): boolean => described.has(line.trim());

  const relationships = bucketWithForbidden({
    expected: expect.relationships ?? [],
    found: (expect.relationships ?? []).filter(has),
    forbidden: expect.absentRelationships ?? [],
    present: has,
  });

  for (const line of expect.relationships ?? []) {
    if (!has(line)) offences.push(`Expected relationship not found: ${line}`);
  }
  for (const line of expect.absentRelationships ?? []) {
    if (has(line)) offences.push(`Relationship asserted that must not be: ${line}`);
  }

  /* -------------------------------------------------------------- unresolved */

  const unresolved = bucket({
    expected: expect.unresolved ?? [],
    actual: (expect.unresolved ?? []).filter(has),
  });

  for (const line of expect.unresolved ?? []) {
    if (has(line)) continue;

    // The failure worth naming precisely: the reference was resolved to
    // something. A graph that guesses a dynamic destination is worse than one
    // that admits it cannot follow it, because the guess is indistinguishable
    // from a fact on screen.
    const parsed = parseRelationshipExpectation(line);
    const guessed = graph.relationships.find(
      (relationship) =>
        relationship.type === parsed.type &&
        nameOf(relationship.sourceId) === parsed.source &&
        relationship.targetId !== undefined,
    );

    offences.push(
      guessed
        ? `A reference that cannot be followed was resolved anyway: ${line} became ${describe(guessed, nameOf)}`
        : `Expected an unresolved reference to stay visible: ${line}`,
    );
  }

  /* ------------------------------------------------------------------ broken */

  const broken = bucket({
    expected: expect.broken ?? [],
    actual: (expect.broken ?? []).filter(has),
  });

  for (const line of expect.broken ?? []) {
    if (!has(line)) {
      offences.push(
        `Expected a broken reference to be reported as broken rather than merely unknown: ${line}`,
      );
    }
  }

  /* ---------------------------------------------------------------- evidence */

  const evidenceExpectations = expect.evidence ?? [];
  const evidenceHits: string[] = [];

  for (const expectation of evidenceExpectations) {
    const key = `${expectation.subject}@${expectation.path}${expectation.line ?? ''}`;
    const subject = graph.subjects.find(
      (candidate) => nameById.get(candidate.id) === expectation.subject,
    );

    const matched = subject?.evidence.some((evidence) => {
      if (evidence.path !== expectation.path) return false;
      if (expectation.line === undefined) return true;

      // A range that contains the pinned line, not one that merely starts at it:
      // a declaration spans lines, and pinning the first is brittle.
      const start = evidence.startLine ?? 0;
      const end = evidence.endLine ?? start;
      return expectation.line >= start && expectation.line <= end;
    });

    if (matched) evidenceHits.push(key);
    else {
      offences.push(
        `Expected ${expectation.subject} to be evidenced at ${expectation.path}${
          expectation.line === undefined ? '' : `:${expectation.line}`
        }.`,
      );
    }
  }

  const evidence = bucket({
    expected: evidenceExpectations.map(
      (expectation) => `${expectation.subject}@${expectation.path}${expectation.line ?? ''}`,
    ),
    actual: evidenceHits,
  });

  /* -------------------------------------------------------------- derivation */

  const derivationExpectations = expect.derivations ?? [];
  const derivationHits: string[] = [];

  for (const expectation of derivationExpectations) {
    const key = `${expectation.relationship}=${expectation.derivation}`;
    const parsed = parseRelationshipExpectation(expectation.relationship);

    const found = graph.relationships.find(
      (relationship) => describe(relationship, nameOf) === expectation.relationship.trim(),
    );

    if (!found) {
      offences.push(`Cannot check derivation: relationship not found: ${expectation.relationship}`);
      continue;
    }

    if (found.derivation !== expectation.derivation) {
      offences.push(
        `${expectation.relationship} should be ${expectation.derivation} and is ${found.derivation}.`,
      );
      continue;
    }

    if (
      expectation.limitationCode !== undefined &&
      !found.limitationCodes.includes(expectation.limitationCode)
    ) {
      offences.push(
        `${expectation.relationship} is ${expectation.derivation} but does not carry ${expectation.limitationCode}, so a reader cannot tell why.`,
      );
      continue;
    }

    // `parsed` is read only to validate the notation; a malformed expectation
    // should fail loudly rather than silently never match.
    void parsed;
    derivationHits.push(key);
  }

  const derivation = bucket({
    expected: derivationExpectations.map(
      (expectation) => `${expectation.relationship}=${expectation.derivation}`,
    ),
    actual: derivationHits,
  });

  return {
    id: scenario.id,
    description: scenario.description,
    offences,
    buckets: { SUBJECTS: subjects, RELATIONSHIPS: relationships, UNRESOLVED: unresolved, BROKEN: broken, EVIDENCE: evidence, DERIVATION: derivation },
  };
}

/** Sums buckets across scenarios, so the corpus has one score per dimension. */
export function combineScores(scores: readonly ScenarioScore[]): CorpusScore {
  const overall = {} as Record<AccuracyDimension, AccuracyBucket>;

  for (const dimension of ACCURACY_DIMENSIONS) {
    const parts = scores.map((score) => score.buckets[dimension]);

    const expected = sum(parts.map((part) => part.expected));
    const actual = sum(parts.map((part) => part.actual));
    const truePositive = sum(parts.map((part) => part.truePositive));
    const falsePositive = sum(parts.map((part) => part.falsePositive));
    const falseNegative = sum(parts.map((part) => part.falseNegative));
    const precisionDenominator = truePositive + falsePositive;

    overall[dimension] = {
      expected,
      actual,
      truePositive,
      falsePositive,
      falseNegative,
      precision: precisionDenominator === 0 ? 1 : truePositive / precisionDenominator,
      recall: expected === 0 ? 1 : truePositive / expected,
    };
  }

  return {
    scenarios: scores,
    overall,
    offences: scores.flatMap((score) => score.offences.map((offence) => `[${score.id}] ${offence}`)),
  };
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export { EMPTY_BUCKET };
