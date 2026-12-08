import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import { collectNodes } from './view-model';

/**
 * How much of this page is actually established, said five ways.
 *
 * One percentage would be the wrong answer to the right question. A page whose
 * structure is complete and whose styling is entirely unexpanded utility
 * classes averages out to something reassuring, and the reader has no way to
 * see which half they are looking at. Strong structure would hide weak
 * styling, and the whole point of this product is that a reader can tell a
 * fact from a resemblance without opening the source.
 *
 * So the dimensions are reported separately and never combined. Each one names
 * the question it answers, because "62%" means nothing without it.
 *
 * `NOT_APPLICABLE` is a real reading, and keeping it distinct from `COMPLETE`
 * is what stops the worst failure here: a page that reconstructed almost
 * nothing scoring perfectly on every dimension because it had nothing to be
 * wrong about. A page with no images has complete asset coverage in the sense
 * that nobody cares, and saying so is different from claiming every image
 * resolved.
 */
export type FidelityDimension = 'STRUCTURE' | 'CONTENT' | 'STYLE' | 'STATE' | 'ASSET';

export type FidelityState = 'COMPLETE' | 'PARTIAL' | 'NONE' | 'NOT_APPLICABLE';

export interface FidelityReading {
  readonly dimension: FidelityDimension;
  readonly label: string;
  /** The question this number answers, in the reader's words. */
  readonly question: string;
  readonly established: number;
  readonly total: number;
  readonly state: FidelityState;
  /** One plain sentence. Never a bare percentage. */
  readonly summary: string;
}

const LABELS: Readonly<Record<FidelityDimension, { label: string; question: string; unit: string }>> = {
  STRUCTURE: {
    label: 'Structure',
    question: 'How much of the page layout was established from source?',
    unit: 'elements',
  },
  CONTENT: {
    label: 'Visible content',
    question: 'How much of the text on this page is the text the source spells out?',
    unit: 'pieces of text',
  },
  STYLE: {
    label: 'Styling',
    question: 'How much of the styling resolved to real declarations?',
    unit: 'style declarations',
  },
  STATE: {
    label: 'States',
    question: 'How firmly are this page’s branches established?',
    unit: 'states',
  },
  ASSET: {
    label: 'Assets',
    question: 'How many images and icons resolved to a file in the repository?',
    unit: 'assets',
  },
};

function reading(
  dimension: FidelityDimension,
  established: number,
  total: number,
  nothingToEstablish: string,
): FidelityReading {
  const { label, question, unit } = LABELS[dimension];

  if (total === 0) {
    return {
      dimension,
      label,
      question,
      established: 0,
      total: 0,
      state: 'NOT_APPLICABLE',
      summary: nothingToEstablish,
    };
  }

  const state: FidelityState =
    established === total ? 'COMPLETE' : established === 0 ? 'NONE' : 'PARTIAL';

  const summary =
    state === 'COMPLETE'
      ? `All ${total} ${unit} on this page were established from source.`
      : state === 'NONE'
        ? `None of the ${total} ${unit} on this page could be established from source.`
        : `${established} of ${total} ${unit} were established from source; the rest are shown as unresolved.`;

  return { dimension, label, question, established, total, state, summary };
}

function isEstablished(node: StaticPageNode): boolean {
  if (node.kind === 'UNKNOWN' || node.kind === 'COMPONENT') return false;
  return node.derivation === 'PROVEN' || node.derivation === 'RESOLVED';
}

/**
 * Five readings of one page, in a fixed order.
 *
 * Pure, so the numbers a reader sees are the numbers a test can assert. Fixed
 * order because this is rendered as a row and a row that reshuffles between
 * routes is a row nobody learns to read.
 */
export function pageFidelity(model: StaticPageModel): readonly FidelityReading[] {
  const nodes = collectNodes(model);

  const textNodes = nodes.filter((node) => node.text !== undefined);
  const literalText = textNodes.filter((node) => typeof node.text?.literal === 'string');

  const tokens = nodes.flatMap((node) => node.styles ?? []);
  const resolvedTokens = tokens.filter((token) => token.property !== 'utility-class');

  const assetNodes = nodes.filter((node) => node.kind === 'IMAGE' || node.kind === 'ICON');
  const resolvedAssets = assetNodes.filter((node) => node.asset?.path);

  const states = model.states ?? [];
  const firmStates = states.filter(
    (state) => state.derivation === 'PROVEN' || state.derivation === 'RESOLVED',
  );

  return [
    reading(
      'STRUCTURE',
      nodes.filter(isEstablished).length,
      nodes.length,
      'Nothing of this page’s structure was reconstructed, so there is nothing to report on.',
    ),
    reading(
      'CONTENT',
      literalText.length,
      textNodes.length,
      'No text was found on this page. That is not the same as a page with no words on it.',
    ),
    reading(
      'STYLE',
      resolvedTokens.length,
      tokens.length,
      'No styling was found for this page’s elements.',
    ),
    reading(
      'STATE',
      firmStates.length,
      states.length,
      'The source does not express a branch for this page.',
    ),
    reading(
      'ASSET',
      resolvedAssets.length,
      assetNodes.length,
      'This page draws no images or icons.',
    ),
  ];
}

/**
 * The one sentence shown above the canvas.
 *
 * Deliberately not a score. It says what happened — source was read, the
 * application was not run — and then names the dimensions that came back
 * incomplete, so a reader knows which part of what they are looking at to
 * treat as an approximation before they start treating any of it as fact.
 */
export function fidelityHeadline(readings: readonly FidelityReading[]): string {
  const weak = readings.filter((entry) => entry.state === 'PARTIAL' || entry.state === 'NONE');

  const opening =
    'This is a static reconstruction from source. Source Bearings did not run the application.';

  if (weak.length === 0) {
    return `${opening} Everything drawn here was established from the files at this commit.`;
  }

  const names = weak.map((entry) => entry.label.toLowerCase());
  const listed =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] as string}`;

  return `${opening} Some of the ${listed} could not be established, and is shown as unresolved rather than filled in.`;
}
