/**
 * Things this application defines more than once.
 *
 * The hard problem here is not finding similarity. It is refusing to report
 * the three kinds of similarity that are not duplication, each of which is far
 * more common than the kind that is:
 *
 * - **Reuse.** Two pages rendering the same component is the component working.
 *   It is classified as `INTENTIONAL_REUSE` and shown, because a reader
 *   looking at two identical panels deserves to be told they are one panel —
 *   but it is never a finding.
 * - **Framework shape.** Every App Router page exports a default function that
 *   returns JSX. Every route handler takes a request and returns a response.
 *   Reporting that as duplication would report the framework.
 * - **Generated and vendored code.** A migration, a lockfile, a build output
 *   and a snapshot are all meant to repeat. They are excluded by path before
 *   anything is compared.
 *
 * Only an exact match between two *independently defined* subjects is
 * presented as confirmed. Everything else is advisory, and the difference is
 * carried in the classification rather than in the wording, so a reader
 * filtering on "confirmed" gets only the things that are.
 *
 * Nothing here compares raw text. Comparison is over normalized structure
 * derived from the canonical model — an operation sequence, a schema's rule
 * set, a component tree, a route pattern, a condition — because raw text
 * similarity finds two functions that share a comment header and misses two
 * that do the same thing with different variable names.
 */
import type {
  DataFlowDto,
  DuplicationCandidateDto,
  DuplicationCategory,
  DuplicationClassification,
  DuplicationMemberDto,
  EvidenceRef,
  StaticPageModel,
  StaticPageNode,
} from '@procli/contracts';
import { DUPLICATION_TRUNCATED_LIMITATION } from '@procli/contracts';
import { toKnowledgeEvidenceRef } from '@procli/domain/application-knowledge';
import type { CanonicalSystemSubject } from '@procli/domain/system-model';

import {
  answersAnAddress,
  methodsOf,
  normalizeRoutePattern,
  routePatternOf,
  type GapGraphIndex,
} from './graph-index';

/**
 * Paths whose contents are meant to repeat.
 *
 * Excluded before comparison rather than filtered after, so they never enter a
 * block and never consume its budget. Each pattern is something a repository
 * generates, vendors or copies deliberately — reporting duplication in a
 * migrations folder is reporting that migrations are append-only.
 */
const EXCLUDED_PATH_PATTERNS: readonly RegExp[] = [
  /(^|\/)node_modules\//,
  /(^|\/)vendor\//,
  /(^|\/)third[_-]party\//,
  /(^|\/)(dist|build|out|\.next|\.turbo|coverage)\//,
  /(^|\/)migrations?\//,
  /(^|\/)__(snapshots|fixtures|mocks|generated)__\//,
  /(^|\/)(fixtures|__tests__|test|tests)\//,
  /\.(lock|lockb)$/,
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|composer\.lock|Cargo\.lock|poetry\.lock)$/,
  /\.(generated|gen|snap|min)\.[^/]+$/,
  /\.d\.ts$/,
  /(^|\/)[^/]*\.(test|spec)\.[^/]+$/,
];

export function isExcludedFromDuplication(path: string | undefined): boolean {
  if (!path) return false;
  const normalized = path.replace(/\\/g, '/');
  return EXCLUDED_PATH_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Whether every piece of evidence for a subject sits in excluded territory. */
function subjectIsExcluded(subject: CanonicalSystemSubject): boolean {
  const paths = subject.evidence.map((evidence) => evidence.path).filter(Boolean);
  if (paths.length === 0) return false;
  return paths.every((path) => isExcludedFromDuplication(path));
}

export interface DuplicationInput {
  readonly index: GapGraphIndex;
  /** How a route is named on screen, so a comparison names pages not ids. */
  readonly routeNameOf: (routeSubjectId: string) => string;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly dataFlows: readonly DataFlowDto[];
  readonly pages: readonly { readonly routeSubjectId: string; readonly model: StaticPageModel }[];
  readonly blockLimit: number;
  readonly candidateLimit: number;
}

export interface DuplicationResult {
  readonly candidates: readonly DuplicationCandidateDto[];
  readonly eligible: number;
  readonly compared: number;
  readonly truncated: boolean;
}

/** One thing that can be compared, with its normalized shape. */
interface Comparable {
  readonly category: DuplicationCategory;
  /** The coarse key that puts two things in the same block. Never compared across. */
  readonly blockKey: string;
  /** The exact key. Two members sharing it are structurally identical. */
  readonly fingerprint: string;
  readonly subjectId?: string;
  readonly humanName: string;
  readonly outline: readonly string[];
  readonly operations: readonly string[];
  readonly routeSubjectIds: readonly string[];
  readonly evidence: readonly EvidenceRef[];
  /** Where it is defined, so two references to one definition are not two things. */
  readonly definitionKey: string;
  /**
   * This comparable's own identity, unique within the run.
   *
   * Distinct from `definitionKey` precisely where it matters: two usages of
   * one component share a definition key — that is what makes them reuse —
   * and building a candidate id out of the definition key alone gave every
   * reuse pair of that component the same id. Two rows with one id is a
   * lookup that returns the wrong one and a list React cannot key.
   */
  readonly memberKey: string;
}

/* ------------------------------------------------------- building the parts */

/**
 * The operation sequence a flow performs, normalized.
 *
 * The sequence rather than the set: a handler that validates then writes and
 * one that writes then validates are not the same handler, and a set-based
 * fingerprint would call them identical. Symbols are dropped and only the
 * operations kept, so two handlers doing the same work over different entities
 * land in the same block and are then separated by their entity names in the
 * exact key.
 */
function operationSequence(flow: DataFlowDto): string[] {
  return flow.steps.map((step) => step.operation);
}

function storeShape(flow: DataFlowDto): string[] {
  return flow.steps
    .filter((step) => step.store !== undefined)
    .map((step) => `${step.operation}:${step.store?.entityName ?? '?'}`)
    .sort();
}

/**
 * A validation schema reduced to the rules it states.
 *
 * Field names are kept, because two schemas validating different fields are
 * different schemas, and sorted, because declaration order is not part of what
 * a schema means.
 */
function schemaShape(flow: DataFlowDto): string[] {
  return flow.inputs
    .map((input) => {
      const rules = input.constraints
        .map((constraint) =>
          constraint.value === undefined ? constraint.rule : `${constraint.rule}=${constraint.value}`,
        )
        .sort()
        .join(',');
      return `${input.technicalName}:${input.expectedType ?? '?'}[${rules}]`;
    })
    .sort();
}

/**
 * A page's node tree, normalized to structure.
 *
 * Kinds and nesting only — no labels, no text, no styles. Two pages with the
 * same skeleton and different words are the same structure, which is the thing
 * worth knowing; two pages with the same words and a different skeleton are
 * not duplicated, they are similar prose.
 */
function nodeOutline(nodes: readonly StaticPageNode[], depth = 0): string[] {
  const lines: string[] = [];

  for (const node of nodes) {
    lines.push(`${'  '.repeat(depth)}${node.kind}`);
    lines.push(...nodeOutline(node.children, depth + 1));
  }

  return lines;
}

function fingerprintOf(parts: readonly string[]): string {
  // Joined rather than hashed. The fingerprint is shown in the comparison so a
  // reader can see what was matched, and a hash would make the one thing they
  // most want to check unreadable. Length is bounded by the outline caps.
  return parts.join('|');
}

/* ------------------------------------------------------ the comparable sets */

function routeComparables(input: DuplicationInput): Comparable[] {
  return input.subjects
    // Layouts are excluded for the same reason the address-conflict detector
    // excludes them: a layout and the page inside it share a pattern by
    // design, and reporting that reports the framework.
    .filter((subject) => answersAnAddress(subject) && !subjectIsExcluded(subject))
    .flatMap((subject) => {
      const pattern = routePatternOf(subject);
      if (!pattern) return [];

      const normalized = normalizeRoutePattern(pattern);
      const methods = methodsOf(subject);

      return [
        {
          category: 'ROUTE_PATTERN' as const,
          blockKey: `ROUTE_PATTERN::${normalized}`,
          fingerprint: fingerprintOf([normalized, methods.join('+') || 'ANY']),
          subjectId: subject.id,
          humanName: subject.humanName,
          outline: [normalized, ...(methods.length > 0 ? [methods.join(', ')] : [])],
          operations: methods,
          routeSubjectIds: [subject.id],
          evidence: subject.evidence.map(toKnowledgeEvidenceRef),
          definitionKey: subject.id,
          memberKey: subject.id,
        },
      ];
    });
}

function flowComparables(input: DuplicationInput): Comparable[] {
  const comparables: Comparable[] = [];

  for (const flow of input.dataFlows) {
    const subject = input.index.subjectsById.get(flow.startSubjectId);
    if (subject && subjectIsExcluded(subject)) continue;

    const operations = operationSequence(flow);
    if (operations.length === 0) continue;

    const category: DuplicationCategory =
      flow.startKind === 'ROUTE_HANDLER' || flow.startKind === 'SERVER_ACTION'
        ? 'HANDLER'
        : flow.startKind === 'SERVICE'
          ? 'SERVICE'
          : 'TRANSFORMATION';

    const evidence = subject?.evidence.map(toKnowledgeEvidenceRef) ?? [];

    comparables.push({
      category,
      // The block is the operation sequence alone. Two handlers that do the
      // same things in the same order get compared; two that do different
      // things never meet, so the comparison never becomes all-pairs.
      blockKey: `${category}::${operations.join('>')}`,
      fingerprint: fingerprintOf([operations.join('>'), ...storeShape(flow)]),
      subjectId: flow.startSubjectId,
      humanName: flow.name,
      outline: operations,
      operations,
      routeSubjectIds: flow.startRouteSubjectId ? [flow.startRouteSubjectId] : [],
      evidence,
      definitionKey: flow.startSubjectId,
      memberKey: `${flow.flowId}:body`,
    });

    const schema = schemaShape(flow);
    // A shape is only evidence of a shared schema when it states rules. Two
    // handlers that both read a JSON body have the same *shape* and no schema
    // at all between them, and comparing those reports every pair of endpoints
    // in the application as duplicated validation.
    const constrained = flow.inputs.filter((entry) => entry.constraints.length > 0).length;
    if (schema.length > 1 && constrained > 0) {
      const validation = flow.steps.find((step) => step.operation === 'VALIDATION');

      comparables.push({
        category: 'VALIDATION_SCHEMA',
        blockKey: `VALIDATION_SCHEMA::${schema.length.toString()}::${schema.map((entry) => entry.split(':')[0]).join(',')}`,
        fingerprint: fingerprintOf(schema),
        // The schema subject where the walk resolved one, so two flows reading
        // one shared schema are reuse rather than duplication.
        subjectId: validation?.subjectId ?? flow.startSubjectId,
        humanName: `The rules checked in ${flow.name}`,
        outline: schema,
        operations: ['VALIDATION'],
        routeSubjectIds: flow.startRouteSubjectId ? [flow.startRouteSubjectId] : [],
        evidence: validation?.evidence ?? evidence,
        definitionKey: validation?.subjectId ?? flow.startSubjectId,
        memberKey: `${flow.flowId}:schema`,
      });
    }

    const mappings = flow.steps
      .flatMap((step) => step.mappings)
      .map((mapping) => `${mapping.operation}:${mapping.kind}`)
      .sort();

    if (mappings.length > 1) {
      comparables.push({
        category: 'DATA_MAPPING',
        blockKey: `DATA_MAPPING::${mappings.length.toString()}`,
        fingerprint: fingerprintOf(mappings),
        subjectId: flow.startSubjectId,
        humanName: `The field mapping in ${flow.name}`,
        outline: mappings,
        operations: mappings,
        routeSubjectIds: flow.startRouteSubjectId ? [flow.startRouteSubjectId] : [],
        evidence,
        definitionKey: `${flow.startSubjectId}::mapping`,
        memberKey: `${flow.flowId}:mapping`,
      });
    }
  }

  return comparables;
}

/**
 * The page's own structure, with the frame it inherits removed.
 *
 * A page model is the layout chain and then the page. Every page in an
 * application shares that chain, so an outline including it makes two pages
 * with a heading and a paragraph look like a substantial shared structure.
 * Comparison starts at the page node, which is the part somebody wrote.
 */
function pageOwnRoots(model: StaticPageModel): StaticPageNode[] {
  const found: StaticPageNode[] = [];

  const walk = (node: StaticPageNode): void => {
    if (node.kind === 'PAGE') {
      found.push(node);
      return;
    }
    for (const child of node.children) walk(child);
  };

  for (const root of model.roots) walk(root);

  return found.length > 0 ? found : [...model.roots];
}

function pageComparables(input: DuplicationInput): Comparable[] {
  const comparables: Comparable[] = [];

  for (const page of input.pages) {
    const outline = nodeOutline(pageOwnRoots(page.model));
    // A page of ten nodes is a page with a heading, a paragraph and a list, and
    // every application has several. Structure only becomes evidence of
    // duplication once there is enough of it to be a decision rather than the
    // shape a page has by default.
    if (outline.length < 12) continue;

    comparables.push({
      category: 'PAGE_STRUCTURE',
      blockKey: `PAGE_STRUCTURE::${outline.length.toString()}`,
      fingerprint: fingerprintOf(outline),
      subjectId: page.routeSubjectId,
      humanName: `The structure of ${input.routeNameOf(page.routeSubjectId)}`,
      outline,
      operations: [],
      routeSubjectIds: [page.routeSubjectId],
      evidence: page.model.roots.flatMap((node) => node.evidence).slice(0, 4),
      definitionKey: page.routeSubjectId,
      memberKey: `${page.routeSubjectId}:structure`,
    });
  }

  return comparables;
}

/**
 * Components, one comparable per place they are rendered.
 *
 * Per *usage* rather than per component, and that is the whole point. Two
 * comparables for one component subject share a definition key, so the
 * classifier calls them `INTENTIONAL_REUSE` — which is how a reader looking at
 * two identical panels on two pages is told they are one panel rather than two
 * copies. A comparable per component instead would never produce a pair at
 * all, and the reuse case would be invisible.
 */
function componentComparables(input: DuplicationInput): Comparable[] {
  const comparables: Comparable[] = [];

  for (const subject of input.subjects) {
    if (subject.subjectType !== 'COMPONENT' && subject.subjectType !== 'SHARED_COMPONENT') {
      continue;
    }
    if (subjectIsExcluded(subject)) continue;

    const renderedBy = (input.index.incoming.get(subject.id) ?? []).filter(
      (relationship) =>
        relationship.relationshipType === 'RENDERS' || relationship.relationshipType === 'USES',
    );

    // One usage is not a comparison. It enters the eligible count anyway, so
    // coverage still says every component was looked at.
    if (renderedBy.length < 2) continue;

    for (const relationship of renderedBy) {
      const host = input.index.subjectsById.get(relationship.sourceSubjectId);

      comparables.push({
        category: 'COMPONENT',
        blockKey: `COMPONENT::${subject.canonicalKey}`,
        fingerprint: fingerprintOf([subject.canonicalKey]),
        subjectId: subject.id,
        humanName: `${subject.humanName} on ${host?.humanName ?? 'a page'}`,
        outline: [subject.canonicalKey],
        operations: [],
        routeSubjectIds: host ? [host.id] : [],
        evidence: relationship.evidence.map(toKnowledgeEvidenceRef),
        // The component, not the usage. Two usages of one component share
        // this, which is what makes them reuse.
        definitionKey: subject.id,
        // The usage, which is what tells two of them apart.
        memberKey: `${subject.id}@${relationship.id}`,
      });
    }
  }

  return comparables;
}

function subjectComparables(input: DuplicationInput): Comparable[] {
  // Components are deliberately absent: they are compared by usage above,
  // because two distinct component subjects never share a canonical key and a
  // key-based comparison would silently never fire.
  const byType: Partial<Record<string, DuplicationCategory>> = {
    ERROR_MESSAGE: 'ERROR_MESSAGE',
    ACCESS_CONTROL: 'ACCESS_RULE',
    CONDITION: 'BUSINESS_RULE',
  };

  return input.subjects
    .filter((subject) => byType[subject.subjectType] !== undefined && !subjectIsExcluded(subject))
    .map((subject) => {
      const category = byType[subject.subjectType] as DuplicationCategory;
      // The canonical key is the subject's stable identity: a normalized
      // message, a rule's structure, a component's export path. Comparing
      // those is comparing the thing rather than its name — two components
      // with the same canonical key *are* one component, which is reuse.
      const shape = subject.canonicalKey;

      return {
        category,
        blockKey: `${category}::${shape.length.toString()}`,
        fingerprint: fingerprintOf([shape]),
        subjectId: subject.id,
        humanName: subject.humanName,
        outline: [shape],
        operations: [],
        routeSubjectIds: [],
        evidence: subject.evidence.map(toKnowledgeEvidenceRef),
        definitionKey: subject.id,
        memberKey: subject.id,
      };
    });
}

/* --------------------------------------------------------------- comparing */

/**
 * How much two outlines have in common, as a fraction of the larger one.
 *
 * A multiset intersection rather than a sequence alignment: two handlers
 * differing by one inserted step should score high, and an alignment that
 * punished the shift would score them low. Bounded by the larger side so
 * containing a smaller thing entirely does not read as identity.
 */
function similarity(left: readonly string[], right: readonly string[]): number {
  if (left.length === 0 && right.length === 0) return 1;

  const counts = new Map<string, number>();
  for (const entry of left) counts.set(entry, (counts.get(entry) ?? 0) + 1);

  let shared = 0;
  for (const entry of right) {
    const remaining = counts.get(entry) ?? 0;
    if (remaining > 0) {
      shared += 1;
      counts.set(entry, remaining - 1);
    }
  }

  return shared / Math.max(left.length, right.length);
}

/** Above this, two things that are not identical are worth a second look. */
const STRONG_THRESHOLD = 0.85;

/** Above this, the similarity is real and consolidation may still be wrong. */
const SIMILAR_THRESHOLD = 0.6;

/**
 * Categories whose outline is written in too small a vocabulary to score.
 *
 * A page outline is a tree of node kinds — `PAGE`, `REGION`, `HEADING`,
 * `FORM`, `TEXT`, `FIELD`, `BUTTON`. Seven words, for every page ever written.
 * Two forms that collect different things for different endpoints score above
 * eighty per cent against each other, because a form is labels and fields and
 * a button whatever it is for. That is the structural version of matching on a
 * name, and acting on it means consolidating two pages that have nothing in
 * common but being pages.
 *
 * So for these, an identical fingerprint or nothing. The exact match is still
 * reported — two pages with the same tree, node for node, is a real find — and
 * it rests on the match rather than on a score.
 */
const EXACT_ONLY_CATEGORIES: ReadonlySet<string> = new Set(['PAGE_STRUCTURE']);

function variedEnoughToScore(left: Comparable, right: Comparable): boolean {
  return !EXACT_ONLY_CATEGORIES.has(left.category) && !EXACT_ONLY_CATEGORIES.has(right.category);
}

function classify(left: Comparable, right: Comparable): {
  classification: DuplicationClassification;
  confidence: number;
} {
  // Two references to one definition. Not duplication in any sense — it is the
  // thing being used twice, which is what a shared component is for.
  if (left.definitionKey === right.definitionKey) {
    return { classification: 'INTENTIONAL_REUSE', confidence: 1 };
  }

  if (left.fingerprint === right.fingerprint) {
    return { classification: 'EXACT_DUPLICATE', confidence: 1 };
  }

  const score = similarity(left.outline, right.outline);

  if (!variedEnoughToScore(left, right)) {
    return { classification: 'UNAVAILABLE', confidence: score };
  }

  if (score >= STRONG_THRESHOLD) {
    return { classification: 'STRONG_DUPLICATE_CANDIDATE', confidence: score };
  }
  if (score >= SIMILAR_THRESHOLD) {
    return { classification: 'SIMILAR_PATTERN', confidence: score };
  }

  return { classification: 'UNAVAILABLE', confidence: score };
}

function memberOf(comparable: Comparable): DuplicationMemberDto {
  return {
    subjectId: comparable.subjectId,
    humanName: comparable.humanName,
    // Capped. An outline is shown side by side, and a thousand-line one is not
    // a comparison anybody reads — it is a wall that hides the difference.
    normalizedOutline: comparable.outline.slice(0, 60),
    operations: comparable.operations,
    routeSubjectIds: comparable.routeSubjectIds,
    evidence: comparable.evidence.slice(0, 4),
  };
}

function differencesBetween(left: Comparable, right: Comparable): string[] {
  const leftOnly = left.outline.filter((entry) => !right.outline.includes(entry));
  const rightOnly = right.outline.filter((entry) => !left.outline.includes(entry));

  const differences: string[] = [];
  if (leftOnly.length > 0) {
    differences.push(`only in ${left.humanName}: ${leftOnly.slice(0, 8).join(', ')}`);
  }
  if (rightOnly.length > 0) {
    differences.push(`only in ${right.humanName}: ${rightOnly.slice(0, 8).join(', ')}`);
  }
  if (differences.length === 0 && left.fingerprint !== right.fingerprint) {
    differences.push('the same elements in a different order');
  }

  return differences;
}

/**
 * What consolidating would and would not achieve.
 *
 * Deliberately two-sided. Procli cannot know whether two identical validation
 * schemas are a copy-paste or two contracts that happen to agree today and
 * must be free to diverge tomorrow, and a note that only argued for merging
 * would be read as a recommendation to merge.
 */
function consolidationNote(
  category: DuplicationCategory,
  classification: DuplicationClassification,
): string {
  if (classification === 'INTENTIONAL_REUSE') {
    return 'These are the same definition used in more than one place. Nothing is duplicated.';
  }

  if (classification === 'EXACT_DUPLICATE') {
    return (
      'These are defined separately and are structurally identical. Sharing one definition would keep them in step — ' +
      'unless they are meant to be able to diverge, which the source does not say either way.'
    );
  }

  if (category === 'ROUTE_PATTERN') {
    return 'Two addresses that normalize to the same thing cannot both answer. This is worth resolving whether or not the code is shared.';
  }

  return (
    'The similarity is real and the differences below are not nothing. Consolidating is worth considering only if the differences turn out to be accidental.'
  );
}

/* ------------------------------------------------------------ the entry point */

export function detectDuplication(input: DuplicationInput): DuplicationResult {
  const comparables = [
    ...routeComparables(input),
    ...flowComparables(input),
    ...pageComparables(input),
    ...componentComparables(input),
    ...subjectComparables(input),
  ];

  const blocks = new Map<string, Comparable[]>();
  for (const comparable of comparables) {
    const existing = blocks.get(comparable.blockKey);
    if (existing) existing.push(comparable);
    else blocks.set(comparable.blockKey, [comparable]);
  }

  const candidates: DuplicationCandidateDto[] = [];
  let compared = 0;
  let truncated = false;

  // Blocks in a fixed order, and members inside them in a fixed order, so the
  // same snapshot truncates in the same place twice. A truncation that moved
  // between runs would make snapshot comparison report the shifting boundary
  // as change in the application.
  for (const blockKey of [...blocks.keys()].sort()) {
    const members = [...(blocks.get(blockKey) ?? [])].sort((left, right) =>
      left.memberKey < right.memberKey ? -1 : 1,
    );

    if (members.length < 2) {
      compared += members.length;
      continue;
    }

    const within = members.slice(0, input.blockLimit);
    if (within.length < members.length) truncated = true;

    // Counted only once the block has actually been compared. Incrementing
    // before the loops meant that after the candidate cap was reached every
    // remaining block still added its members while comparing nothing — so
    // `compared` caught up with `eligible`, coverage reported `AVAILABLE`, and
    // a truncated comparison stopped demoting the findings that rest on it.
    if (candidates.length >= input.candidateLimit) {
      truncated = true;
      continue;
    }

    compared += within.length;

    for (let i = 0; i < within.length; i += 1) {
      for (let j = i + 1; j < within.length; j += 1) {
        if (candidates.length >= input.candidateLimit) {
          truncated = true;
          break;
        }

        const left = within[i] as Comparable;
        const right = within[j] as Comparable;
        const { classification, confidence } = classify(left, right);

        // Below the similar threshold there is nothing to say. Emitting it
        // would fill the page with pairs whose only relationship is that they
        // landed in the same bucket.
        if (classification === 'UNAVAILABLE') continue;

        candidates.push({
          id: `dup:${left.memberKey}::${right.memberKey}`,
          category: left.category,
          classification,
          fingerprint: left.fingerprint === right.fingerprint ? left.fingerprint : blockKey,
          members: [memberOf(left), memberOf(right)],
          sharedDimensions: sharedDimensions(left, right),
          differences: classification === 'EXACT_DUPLICATE' ? [] : differencesBetween(left, right),
          sharedOperations: left.operations.filter((entry) => right.operations.includes(entry)),
          differentOperations: [
            ...left.operations.filter((entry) => !right.operations.includes(entry)),
            ...right.operations.filter((entry) => !left.operations.includes(entry)),
          ],
          consolidationNote: consolidationNote(left.category, classification),
          confidence,
          limitationCodes: truncated ? [DUPLICATION_TRUNCATED_LIMITATION] : [],
        });
      }
    }
  }

  return {
    candidates: candidates.sort((left, right) => (left.id < right.id ? -1 : 1)),
    eligible: comparables.length,
    compared,
    truncated,
  };
}

function sharedDimensions(left: Comparable, right: Comparable): string[] {
  const dimensions: string[] = [];

  if (left.category === right.category) dimensions.push(`both are ${left.category.toLowerCase().replace(/_/g, ' ')}`);
  if (left.fingerprint === right.fingerprint) dimensions.push('identical normalized structure');
  if (left.operations.length > 0 && left.operations.join('>') === right.operations.join('>')) {
    dimensions.push('the same operations in the same order');
  }
  if (left.outline.length === right.outline.length) dimensions.push('the same size');

  return dimensions;
}
