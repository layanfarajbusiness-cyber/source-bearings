/**
 * Which screens a person can get to, and — much more carefully — which they
 * cannot.
 *
 * "Unreachable" is the single most dangerous word this product can print. It
 * sends somebody to delete a page. So the bar for saying it is deliberately
 * high, and everything short of that bar gets a sentence that says what was
 * actually established instead.
 *
 * Proving a screen unreachable needs four things at once:
 *
 * 1. Every route in the application was inventoried. Without that, the link
 *    into this screen may sit on a route nobody read.
 * 2. Interactions and navigation were fully analysed. Without that, the link
 *    may sit on a page that was read and not reconstructed.
 * 3. At least one entry point was established. A graph with no entry points
 *    makes every screen unreachable, which is an artefact of the analysis
 *    rather than a property of the application.
 * 4. No unresolved transition anywhere in the graph. One `router.push(next)`
 *    with a computed destination can reach anything, and a screen it might
 *    reach is not proven unreachable — it is unproven either way.
 *
 * Miss any one of them and the answer is "no inbound path was established",
 * which is true, checkable, and does not tell anybody to delete a page.
 *
 * Folder nesting is never evidence. A route living under `app/admin/` is not
 * reachable because of where its file is, and a product that implied otherwise
 * would be reading the file system as though it were the application.
 */
import type {
  ExperienceModelDto,
  ExperienceScreenDto,
  GapSubcategory,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '@procli/contracts';
import { REACHABILITY_COVERAGE_LIMITATION } from '@procli/contracts';

import type { GapCandidate } from './types';
import { investigationNote, notEstablishedExplanation } from './wording';

/** How a screen was found to be reachable, or why it was not. */
export type ReachabilityVerdict =
  | 'REACHED_FROM_ENTRY_POINT'
  | 'REACHED_BY_DECLARATION_ONLY'
  | 'REACHED_THROUGH_UNRESOLVED_ONLY'
  | 'NO_INBOUND_PATH'
  | 'PROVEN_UNREACHABLE'
  | 'UNAVAILABLE';

export interface ScreenReachability {
  readonly screenId: string;
  readonly verdict: ReachabilityVerdict;
  readonly limitationCodes: readonly string[];
}

const REQUIRED_COVERAGE: readonly KnowledgeDomain[] = ['ROUTES', 'ACTIONS', 'JOURNEYS'];

function coverageState(
  coverage: readonly KnowledgeDomainCoverage[],
  domain: KnowledgeDomain,
): KnowledgeDomainCoverage['state'] {
  return coverage.find((entry) => entry.domain === domain)?.state ?? 'UNAVAILABLE';
}

/**
 * Whether this graph is complete enough for "unreachable" to mean anything.
 *
 * All four conditions, and the function returns the reasons rather than a
 * boolean, because the reasons are what the finding says when the answer is
 * no. A bare `false` here would produce a screen that said "no inbound path"
 * without saying why Procli could not do better.
 */
export function unreachabilityIsProvable(input: {
  readonly experience: ExperienceModelDto;
  readonly coverage: readonly KnowledgeDomainCoverage[];
}): { provable: boolean; reasons: readonly string[] } {
  const reasons: string[] = [];

  for (const domain of REQUIRED_COVERAGE) {
    const state = coverageState(input.coverage, domain);
    if (state !== 'AVAILABLE') reasons.push(`${domain}_NOT_FULLY_COVERED`);
  }

  if (realEntryPoints(input.experience).length === 0) {
    reasons.push('NO_ENTRY_POINT_ESTABLISHED');
  }

  // One unfollowable destination anywhere can reach anywhere. This is the
  // condition that most often stops a proof, and it is the one most worth
  // keeping: a single `router.push(computed)` genuinely does make every
  // "unreachable" verdict in the application unsound.
  //
  // A reference established as *broken* is excluded, and the distinction is
  // the same one the whole phase rests on. "Procli could not follow this"
  // leaves open where it goes; "Procli followed this and it ends nowhere"
  // does not — a destination that does not exist reaches no screen, so it
  // cannot be the hidden path into one. Counting it would mean a single
  // broken link anywhere in an application permanently downgraded every
  // reachability answer in it, which is the opposite of what finding the
  // broken link is worth.
  const unresolvedTransitions = input.experience.transitions.some(
    (transition) =>
      transition.derivation !== 'BROKEN' &&
      transition.toStateId === undefined &&
      transition.toScreenId === undefined,
  );
  const unresolvedInteractions = input.experience.interactions.some(
    (interaction) =>
      interaction.targetKind === 'UNKNOWN' || interaction.targetKind === 'CANDIDATES',
  );

  if (unresolvedTransitions || unresolvedInteractions) {
    reasons.push(REACHABILITY_COVERAGE_LIMITATION);
  }

  if (input.experience.truncation.screensTruncated) reasons.push('SCREEN_LIST_TRUNCATED');
  if (input.experience.truncation.interactionsTruncated) reasons.push('INTERACTION_LIST_TRUNCATED');
  if (input.experience.truncation.transitionsTruncated) reasons.push('TRANSITION_LIST_TRUNCATED');

  return { provable: reasons.length === 0, reasons };
}

/**
 * Every screen's reachability, from the evidence the experience model holds.
 *
 * A forward walk from the established entry points rather than an inbound-edge
 * count. The two differ on exactly the case that matters: a cluster of screens
 * linking only to each other has inbound edges and is still cut off from
 * everywhere a person can start.
 */
export function assessReachability(input: {
  readonly experience: ExperienceModelDto;
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly maxNodes: number;
}): ScreenReachability[] {
  const { experience } = input;

  if (coverageState(input.coverage, 'ROUTES') === 'UNAVAILABLE') {
    return experience.screens.map((screen) => ({
      screenId: screen.id,
      verdict: 'UNAVAILABLE' as const,
      limitationCodes: ['ROUTES_NOT_COVERED'],
    }));
  }

  const { provable, reasons } = unreachabilityIsProvable(input);

  // Three forward graphs rather than one, because how a screen is reached
  // changes what may be said about it. A screen reached only because somebody
  // wrote a journey down is not reached by anything the source does.
  const resolved = new Map<string, Set<string>>();
  const unresolvedOnly = new Map<string, Set<string>>();

  const link = (graph: Map<string, Set<string>>, from: string, to: string): void => {
    const existing = graph.get(from);
    if (existing) existing.add(to);
    else graph.set(from, new Set([to]));
  };

  for (const interaction of experience.interactions) {
    if (interaction.targetScreenId) {
      link(resolved, interaction.screenId, interaction.targetScreenId);
      continue;
    }
    // A control whose destination matched several routes reaches all of them
    // as far as this question is concerned. Treating candidates as nothing
    // would make a screen look cut off because Procli could not choose.
    for (const candidate of interaction.candidateScreenIds) {
      link(unresolvedOnly, interaction.screenId, candidate);
    }
  }

  for (const transition of experience.transitions) {
    if (!transition.toScreenId) continue;

    // A transition whose origin state is not in the model is an edge Procli
    // cannot place. Linking it from an empty string put it in the graph
    // attached to nothing, so the destination it reaches was silently dropped
    // — and a screen only that transition reaches could then be graded proven
    // unreachable.
    const from = screenOf(experience, transition.fromStateId);
    if (from === undefined) {
      link(unresolvedOnly, transition.toScreenId, transition.toScreenId);
      continue;
    }

    link(resolved, from, transition.toScreenId);
  }

  const declared = new Map<string, Set<string>>();
  for (const journey of experience.declaredJourneys) {
    const steps = [...journey.steps].sort((left, right) => left.order - right.order);
    for (let index = 1; index < steps.length; index += 1) {
      const from = steps[index - 1]?.screenId;
      const to = steps[index]?.screenId;
      if (from && to) link(declared, from, to);
    }
  }

  const entryIds = realEntryPoints(experience);

  const byResolved = walk(entryIds, [resolved], input.maxNodes);
  const withUnresolved = walk(entryIds, [resolved, unresolvedOnly], input.maxNodes);
  const withDeclared = walk(entryIds, [resolved, unresolvedOnly, declared], input.maxNodes);

  const reachedByResolved = byResolved.seen;
  const reachedWithUnresolved = withUnresolved.seen;
  const reachedWithDeclared = withDeclared.seen;

  // A walk that stopped on its own bound did not finish looking, so nothing it
  // failed to reach is proven anything. Without this, a screen past the bound
  // was graded `PROVEN_UNREACHABLE` with no limitation beside it — an
  // accusation built entirely out of Procli having stopped early.
  const bounded = byResolved.bounded || withUnresolved.bounded || withDeclared.bounded;
  const provableHere = provable && !bounded;
  const reasonsHere = bounded ? [...reasons, REACHABILITY_WALK_BOUNDED] : reasons;

  return experience.screens.map((screen) => {
    if (reachedByResolved.has(screen.id)) {
      return { screenId: screen.id, verdict: 'REACHED_FROM_ENTRY_POINT' as const, limitationCodes: [] };
    }

    if (reachedWithUnresolved.has(screen.id)) {
      return {
        screenId: screen.id,
        verdict: 'REACHED_THROUGH_UNRESOLVED_ONLY' as const,
        limitationCodes: [REACHABILITY_COVERAGE_LIMITATION],
      };
    }

    if (reachedWithDeclared.has(screen.id)) {
      return {
        screenId: screen.id,
        verdict: 'REACHED_BY_DECLARATION_ONLY' as const,
        limitationCodes: ['REACHED_ONLY_THROUGH_A_WRITTEN_DOWN_JOURNEY'],
      };
    }

    return {
      screenId: screen.id,
      verdict: provableHere ? ('PROVEN_UNREACHABLE' as const) : ('NO_INBOUND_PATH' as const),
      limitationCodes: provableHere ? [] : reasonsHere,
    };
  });
}

/**
 * The screens a person can actually start on.
 *
 * `NO_INBOUND_NAVIGATION` is deliberately excluded, and excluding it is what
 * makes this whole file work. The experience model lists a screen nothing
 * links to as an entry point, which is the right answer to *its* question —
 * somebody could type the address. It is the wrong answer here: treating "no
 * route links to this" as "a person starts here" makes every unreachable page
 * reachable from itself, and the one finding this analyzer exists to produce
 * can never be produced.
 *
 * `ROOT_ROUTE` and `EXTERNAL_INBOUND` are real starts: one is where a visitor
 * lands, the other is somewhere the source says they arrive from outside.
 */
function realEntryPoints(experience: ExperienceModelDto): string[] {
  return experience.entryPoints
    .filter((entry) => entry.reason === 'ROOT_ROUTE' || entry.reason === 'EXTERNAL_INBOUND')
    .map((entry) => entry.screenId);
}

function screenOf(experience: ExperienceModelDto, stateId: string): string | undefined {
  return experience.states.find((state) => state.id === stateId)?.screenId;
}

/** Said when the walk stopped on its own bound rather than on the graph. */
export const REACHABILITY_WALK_BOUNDED = 'REACHABILITY_WALK_STOPPED_AT_ITS_LIMIT';

/**
 * A breadth-first walk over several graphs at once, bounded.
 *
 * The bound is on nodes visited rather than on depth: a depth bound on a wide
 * graph stops early while claiming completeness, which is the failure this
 * whole file exists to avoid.
 *
 * It also reports *whether* it stopped early, which is the same failure one
 * level down. A walk that quietly hit its ceiling and handed back a partial
 * set would let every screen it never reached be graded proven unreachable.
 */
function walk(
  starts: readonly string[],
  graphs: readonly ReadonlyMap<string, ReadonlySet<string>>[],
  maxNodes: number,
): { seen: Set<string>; bounded: boolean } {
  const seen = new Set<string>();
  const queue = [...starts];
  // An index rather than `shift`, which is linear in the queue length and
  // turns a wide graph into a quadratic walk.
  let position = 0;

  while (position < queue.length) {
    if (seen.size >= maxNodes) return { seen, bounded: true };

    const current = queue[position] as string;
    position += 1;
    if (seen.has(current)) continue;
    seen.add(current);

    for (const graph of graphs) {
      for (const next of graph.get(current) ?? []) {
        if (!seen.has(next)) queue.push(next);
      }
    }
  }

  return { seen, bounded: false };
}

const SUBCATEGORY: Partial<Record<ReachabilityVerdict, GapSubcategory>> = {
  PROVEN_UNREACHABLE: 'PROVEN_UNREACHABLE_ROUTE',
  NO_INBOUND_PATH: 'NO_INBOUND_PATH_ESTABLISHED',
  REACHED_BY_DECLARATION_ONLY: 'REACHED_ONLY_BY_DECLARATION',
  REACHED_THROUGH_UNRESOLVED_ONLY: 'REACHED_ONLY_THROUGH_UNRESOLVED_TRANSITION',
  UNAVAILABLE: 'REACHABILITY_UNAVAILABLE',
};

/**
 * Reachability verdicts turned into findings.
 *
 * Only four of the six verdicts produce one. A screen reached from an entry
 * point is not a finding, and neither is one reached through a destination
 * Procli could not follow *and* through one it could — the first is fine, and
 * the second is already covered by the resolved path.
 */
export function reachabilityCandidates(input: {
  readonly experience: ExperienceModelDto;
  readonly reachability: readonly ScreenReachability[];
  readonly screensById: ReadonlyMap<string, ExperienceScreenDto>;
}): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const entry of input.reachability) {
    const subcategory = SUBCATEGORY[entry.verdict];
    if (!subcategory) continue;

    const screen = input.screensById.get(entry.screenId);
    if (!screen) continue;

    candidates.push(toCandidate({ screen, entry, subcategory }));
  }

  return candidates;
}

function toCandidate(input: {
  readonly screen: ExperienceScreenDto;
  readonly entry: ScreenReachability;
  readonly subcategory: GapSubcategory;
}): GapCandidate {
  const { screen, entry, subcategory } = input;

  const shared = {
    category: 'REACHABILITY' as const,
    subcategory,
    derivation: 'RESOLVED' as const,
    primarySubject: {
      subjectId: screen.routeSubjectId,
      kind: 'ROUTE',
      humanName: screen.humanName,
    },
    relatedSubjects: [],
    impacts: [
      {
        kind: 'ROUTE' as const,
        id: screen.routeSubjectId,
        humanName: screen.humanName,
        routeSubjectId: screen.routeSubjectId,
        routePattern: screen.routePattern,
      },
    ],
    evidence: screen.evidence,
    limitationCodes: entry.limitationCodes,
    requiredCoverage: REQUIRED_COVERAGE,
    causeFamily: 'REACHABILITY',
    causeSubjectKey: screen.routeSubjectId,
    identityKeys: [screen.routeSubjectId],
  };

  if (subcategory === 'PROVEN_UNREACHABLE_ROUTE') {
    return {
      ...shared,
      proposedClassification: 'CONFIRMED_DEFECT',
      confidence: 1,
      title: `Nothing in this application leads to ${screen.humanName}`,
      explanation:
        `Every route in this application was inventoried, every control and navigation was analysed, and no path from any place a person can start reaches ${screen.humanName}. ` +
        'It can still be opened by typing its address, and nothing here says whether that is intended.',
      technicalExplanation:
        `No resolved navigation, redirect or transition reaches route subject \`${screen.routeSubjectId}\` from any established entry point.`,
      impactExplanation:
        'A person using the application cannot get here by following the application itself.',
      recommendation: investigationNote(`${screen.humanName} and whatever used to link to it`),
    };
  }

  if (subcategory === 'NO_INBOUND_PATH_ESTABLISHED') {
    return {
      ...shared,
      proposedClassification: 'PROBABLE_CONCERN',
      confidence: 0.5,
      title: `No path to ${screen.humanName} was established`,
      explanation: notEstablishedExplanation({
        subject: screen.humanName,
        lookedFor: 'leading to',
        scope: 'the part of this application that was analysed',
      }),
      technicalExplanation:
        `No resolved path reaches \`${screen.routeSubjectId}\`, and the analysis is not complete enough for that to prove anything: ${entry.limitationCodes.join(', ')}.`,
      impactExplanation:
        'This may be a page nobody can get to, or a page reached from somewhere Procli could not read. The two look identical here.',
      recommendation: investigationNote(`${screen.humanName} and the pages you expect to link to it`),
    };
  }

  if (subcategory === 'REACHED_ONLY_BY_DECLARATION') {
    return {
      ...shared,
      proposedClassification: 'INFORMATIONAL',
      confidence: 0.6,
      title: `${screen.humanName} is only reached by a journey somebody wrote down`,
      explanation:
        `A written-down journey names ${screen.humanName} as a step, and no control, link or redirect in the source was found leading to it. ` +
        'The written journey is a statement of intent; it is not evidence that the application does this.',
      technicalExplanation:
        `\`${screen.routeSubjectId}\` is reached in a declared journey and by no resolved navigation.`,
      impactExplanation:
        'What somebody intended and what the source does may differ here, and only the intention is recorded.',
      recommendation: investigationNote(`${screen.humanName} and the journey that names it`),
    };
  }

  if (subcategory === 'REACHED_ONLY_THROUGH_UNRESOLVED_TRANSITION') {
    return {
      ...shared,
      proposedClassification: 'PROBABLE_CONCERN',
      confidence: 0.4,
      title: `${screen.humanName} is only reached through a destination that is decided while the application runs`,
      explanation:
        `The only ways into ${screen.humanName} that were found go through a control whose destination is computed rather than written down. ` +
        'Whether a person ever arrives here depends on data that only exists when the application is running.',
      technicalExplanation:
        `Every inbound edge to \`${screen.routeSubjectId}\` is a candidate set or an unresolved target.`,
      impactExplanation:
        'This page may be reachable, unreachable, or reachable only in some circumstances. The source does not say which.',
      recommendation: investigationNote(`${screen.humanName} and the control that computes its address`),
    };
  }

  return {
    ...shared,
    proposedClassification: 'ANALYSIS_LIMITATION',
    confidence: 0,
    title: `Procli could not work out how ${screen.humanName} is reached`,
    explanation:
      'Route analysis did not complete for this commit, so nothing can be said about how this screen is reached.',
    technicalExplanation: `Reachability was not computed for \`${screen.routeSubjectId}\`.`,
    impactExplanation: 'This is a gap in the analysis, not a problem found in the application.',
  };
}
