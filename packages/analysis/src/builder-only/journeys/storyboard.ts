/**
 * A journey laid out, and the same journey in words.
 *
 * Two outputs from one function on purpose. A storyboard whose text
 * alternative is generated somewhere else is a storyboard whose text
 * alternative drifts, and the drift is invisible to everybody who can see the
 * picture. Here the diagram and the prose are two renderings of one list, so a
 * step that appears in one appears in the other by construction.
 *
 * The layout is a grid rather than a force-directed graph. A force layout on a
 * journey produces a different picture every time it runs, on a shape that is
 * fundamentally a sequence — the reader loses the one property they came for.
 * So the followed path runs straight down column zero in step order, branches
 * hang off their own step at column one, and nothing moves between runs.
 *
 * The text alternative is the whole path, not a summary of it. "A five-step
 * journey from Home to Confirmation" is a title; somebody reading with a
 * screen reader needs the five steps.
 */
import type { JourneyBranch, JourneyRecord, JourneyStepRecord } from './types';

export type StoryboardOrientation = 'VERTICAL' | 'HORIZONTAL';

/**
 * How a limitation code is said in words.
 *
 * Injected rather than imported. The sentences live in one table beside the
 * inspector, in the web application, and this package may not reach into it —
 * but a text alternative that ends in a line of shouted capitals is the one
 * part of the storyboard a screen-reader user cannot skip past. So the caller
 * that has the table passes it in, and the default keeps the code, which is
 * what a caller without one should show rather than nothing.
 */
export type LimitationPhrasing = (code: string) => string;

const KEEP_THE_CODE: LimitationPhrasing = (code) => code;

export interface StoryboardOptions {
  readonly orientation?: StoryboardOrientation;
  readonly phraseLimitation?: LimitationPhrasing;
}

export interface StoryboardNode {
  readonly id: string;
  readonly stepId: string;
  readonly order: number;
  readonly title: string;
  /** The route pattern, where the screen has one. */
  readonly subtitle?: string;
  readonly stateName?: string;
  readonly reconstructed: boolean;
  readonly routeSubjectId?: string;
  readonly screenId?: string;
  readonly derivation: JourneyStepRecord['derivation'];
  readonly limitationCodes: readonly string[];
  /** Grid position. Deterministic; never computed from a layout simulation. */
  readonly column: number;
  readonly row: number;
  /** True for the terminal card that stands in for an unresolved ending. */
  readonly ending?: JourneyRecord['ending'];
}

export interface StoryboardEdge {
  readonly id: string;
  readonly fromNodeId: string;
  /** Absent when the edge ends at a boundary rather than at a card. */
  readonly toNodeId?: string;
  readonly label: string;
  /** True when this edge is an alternative the followed path does not take. */
  readonly branch: boolean;
  readonly asynchronous: boolean;
  readonly runtimeRequired: boolean;
  readonly outcome?: JourneyBranch['outcome'];
  readonly derivation: JourneyStepRecord['derivation'];
  readonly transitionId?: string;
  readonly interactionId?: string;
  /** Set when this edge returns to a card earlier on the path. */
  readonly loopsToNodeId?: string;
}

export interface StoryboardModel {
  readonly journeyId: string;
  readonly orientation: StoryboardOrientation;
  readonly nodes: readonly StoryboardNode[];
  readonly edges: readonly StoryboardEdge[];
  readonly columns: number;
  readonly rows: number;
  /** The whole path in sentences, in reading order. Never a summary. */
  readonly textAlternative: readonly string[];
}

function nodeIdFor(journeyId: string, key: string): string {
  return `${journeyId}:node:${key}`;
}

/**
 * Lay one journey out.
 *
 * `orientation` only changes how a renderer reads the grid; the grid itself is
 * the same either way, so a reader switching between them sees the same
 * journey rather than a re-flowed one.
 */
export function buildStoryboard(
  journey: JourneyRecord,
  orientation: StoryboardOrientation | StoryboardOptions = 'VERTICAL',
  options: StoryboardOptions = {},
): StoryboardModel {
  // The positional orientation wins over one in the options object. Spreading
  // the other way round let `buildStoryboard(journey, 'HORIZONTAL', {...})`
  // lay out vertically, which is the opposite of what the call says.
  const settings: StoryboardOptions =
    typeof orientation === 'string' ? { ...options, orientation } : orientation;
  const laidOut = settings.orientation ?? 'VERTICAL';

  const nodes: StoryboardNode[] = [];
  const edges: StoryboardEdge[] = [];

  for (const step of journey.steps) {
    const id = nodeIdFor(journey.id, `step-${step.order}`);

    nodes.push({
      id,
      stepId: step.id,
      order: step.order,
      title: step.screenName,
      subtitle: step.routePattern,
      stateName: step.stateKind === 'DEFAULT' ? undefined : step.stateName,
      reconstructed: step.reconstructed,
      routeSubjectId: step.routeSubjectId,
      screenId: step.screenId,
      derivation: step.derivation,
      limitationCodes: step.limitationCodes,
      column: 0,
      row: step.order - 1,
    });

    if (step.arrivedBy) {
      const previous = nodeIdFor(journey.id, `step-${step.order - 1}`);

      edges.push({
        id: `${journey.id}:edge:${step.order - 1}-${step.order}`,
        fromNodeId: previous,
        toNodeId: id,
        label: step.arrivedBy.conditionSummary
          ? `${step.arrivedBy.label} — ${step.arrivedBy.conditionSummary}`
          : step.arrivedBy.label,
        branch: false,
        asynchronous: step.arrivedBy.asynchronous,
        runtimeRequired: step.arrivedBy.runtimeRequired,
        derivation: step.arrivedBy.derivation,
        transitionId: step.arrivedBy.transitionId,
        interactionId: step.arrivedBy.interactionId,
        loopsToNodeId: step.loopsToStepId
          ? nodeIdFor(journey.id, `step-${Number(step.loopsToStepId.split('-').pop())}`)
          : undefined,
      });
    }

    // Alternatives hang off their own step rather than continuing the path.
    // Each one gets a card only when it reaches somewhere nameable; a branch
    // into an unresolved destination is an edge to nothing, drawn as a stub so
    // the gap is visible rather than absent.
    step.branches.forEach((branch, position) => {
      const branchNodeId = nodeIdFor(journey.id, `branch-${step.order}-${position}`);
      const nameable = branch.outcome === 'SCREEN' || branch.outcome === 'STATE';

      if (nameable && branch.targetName) {
        nodes.push({
          id: branchNodeId,
          stepId: step.id,
          order: step.order,
          title: branch.targetName,
          stateName: branch.outcome === 'STATE' ? branch.targetName : undefined,
          reconstructed: false,
          screenId: branch.targetScreenId,
          derivation: branch.connector.derivation,
          limitationCodes: branch.connector.limitationCodes,
          column: 1,
          row: step.order - 1,
        });
      }

      edges.push({
        id: `${journey.id}:branch:${step.order}-${position}`,
        fromNodeId: id,
        toNodeId: nameable && branch.targetName ? branchNodeId : undefined,
        label: branch.label,
        branch: true,
        asynchronous: branch.connector.asynchronous,
        runtimeRequired: branch.connector.runtimeRequired,
        outcome: branch.outcome,
        derivation: branch.connector.derivation,
        transitionId: branch.connector.transitionId,
        interactionId: branch.connector.interactionId,
      });
    });
  }

  return {
    journeyId: journey.id,
    orientation: laidOut,
    nodes,
    edges,
    columns: nodes.some((node) => node.column === 1) ? 2 : 1,
    rows: journey.steps.length,
    textAlternative: storyboardText(journey, settings.phraseLimitation),
  };
}

/**
 * The whole journey in sentences.
 *
 * Written so it reads correctly on its own: a person who never sees the
 * diagram gets the same steps, the same branch labels, the same boundaries and
 * the same statement of where the evidence stopped.
 */
export function storyboardText(
  journey: JourneyRecord,
  phraseLimitation: LimitationPhrasing = KEEP_THE_CODE,
): string[] {
  const lines: string[] = [];

  lines.push(
    `${journey.name}. ${sourceSentence(journey)} ${journey.steps.length} ${
      journey.steps.length === 1 ? 'step' : 'steps'
    }, ${journey.branchCount} ${journey.branchCount === 1 ? 'branch' : 'branches'}, classified ${journey.completeness.toLowerCase()}.`,
  );

  for (const step of journey.steps) {
    const where = step.routePattern ? `${step.screenName} (${step.routePattern})` : step.screenName;
    const state = step.stateKind && step.stateKind !== 'DEFAULT' ? `, in its ${step.stateName} state` : '';

    if (step.arrivedBy) {
      const how = step.arrivedBy.conditionSummary
        ? `${step.arrivedBy.label}, ${step.arrivedBy.conditionSummary}`
        : step.arrivedBy.label;
      lines.push(`Step ${step.order}: ${how}, arriving at ${where}${state}.`);
    } else {
      lines.push(`Step ${step.order}: starts at ${where}${state}.`);
    }

    if (step.arrivedBy?.asynchronous) {
      lines.push(
        `Step ${step.order} hands work to a background process. Static analysis does not prove when that work finishes.`,
      );
    }

    if (step.arrivedBy?.runtimeRequired) {
      lines.push(
        `Step ${step.order} needs a running application to confirm. Both ends are evidenced in source; the move between them is not.`,
      );
    }

    if (!step.reconstructed) {
      lines.push(`Step ${step.order} has no reconstructed page, so no preview is drawn for it.`);
    }

    for (const branch of step.branches) {
      lines.push(`Step ${step.order} alternative: ${branch.label}.`);
    }

    if (step.loopsToStepId) {
      lines.push(
        `Step ${step.order} returns to a step this path has already visited. The loop is shown once rather than repeated.`,
      );
    }
  }

  lines.push(`Ending: ${journey.endingSummary}`);

  // One line per limitation rather than one line listing them all. A reader
  // moving line by line through this list meets each caveat where it can be
  // taken in, instead of one sentence carrying four of them.
  for (const code of journey.limitationCodes) {
    lines.push(`Recorded limitation: ${phraseLimitation(code)}`);
  }

  return lines;
}

function sourceSentence(journey: JourneyRecord): string {
  switch (journey.source) {
    case 'EXTRACTED':
      return 'Traced from source.';
    case 'DECLARED':
      return 'Declared, not traced from source.';
    case 'SELECTED':
      return 'Calculated for the endpoints you chose.';
  }
}
