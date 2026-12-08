/**
 * The words this product uses, defined once.
 *
 * The inspector is written for somebody who did not build the application and
 * may not write code at all, and it still has to say "layout", "handler" and
 * "server action", because those are the things that are there. The way out is
 * not to avoid the word — a sentence that dances around "condition" says less,
 * not more — but to make every word explainable in place.
 *
 * One source, for a reason worth stating. Definitions written beside each use
 * drift: the same word ends up meaning two things in two panels, and a reader
 * who learned it in one is quietly misled by the other. So a term is defined
 * here and nowhere else, and the panels attach the definition rather than
 * rewriting it.
 *
 * The five derivation words are in the same table as the domain words on
 * purpose. "Proven" and "inferred" are the terms a reader is most likely to
 * skim past as ordinary English, and they are the two that carry the most
 * weight: everything Source Bearings claims is qualified by one of them.
 */
import type { KnowledgeDerivationState } from '@procli/contracts';

export type GlossaryTerm =
  | 'component'
  | 'layout'
  | 'condition'
  | 'state'
  | 'handler'
  | 'server action'
  | 'route'
  | 'source evidence'
  | 'proven'
  | 'resolved'
  | 'inferred'
  | 'unknown'
  | 'broken';

export const GLOSSARY: Readonly<Record<GlossaryTerm, string>> = {
  component:
    'A named, reusable piece of a page. One component can be used on many pages, and changing it changes all of them.',
  layout:
    'A frame the framework wraps around a page — a header or a sidebar, say. The page does not contain it; it is inherited from a file beside the page.',
  condition:
    'A test in the source that decides whether something appears. "Shown when the cart is not empty" is a condition.',
  state:
    'One version of the page the source proves exists — loading, empty, an error. Two mutually exclusive states are never on screen at once.',
  handler:
    'Code the source attaches to a control, to run when somebody uses it. Source Bearings reads where it is attached; it does not run it.',
  'server action':
    'A function the source marks as running on the server, called from the page. It is how a form reaches the backend without a separate endpoint.',
  route:
    'One address in the application — a URL a person or another system can reach.',
  'source evidence':
    'The file and line range Source Bearings read to make a claim. Every claim here has one, or says why it does not.',
  proven:
    'The source states this directly. Source Bearings read it rather than worked it out.',
  resolved:
    'Source Bearings followed the source to establish this — through an import, a route file or a resolved name.',
  inferred:
    'Source Bearings concluded this from a pattern rather than from a direct statement. It is the weakest claim shown as a claim.',
  unknown:
    'Source Bearings could not establish this without running the application. It does not mean there is nothing there.',
  broken:
    'The source reaches for something that does not exist in this snapshot.',
};

export const GLOSSARY_TERMS = Object.keys(GLOSSARY) as readonly GlossaryTerm[];

/** The glossary word for a derivation state, so the two vocabularies stay one. */
export const DERIVATION_TERMS: Readonly<Record<KnowledgeDerivationState, GlossaryTerm>> = {
  PROVEN: 'proven',
  RESOLVED: 'resolved',
  INFERRED: 'inferred',
  UNKNOWN: 'unknown',
  BROKEN: 'broken',
};

/** A definition, or nothing. Never a guess at a word the glossary does not hold. */
export function defineTerm(term: string): string | undefined {
  const key = term.trim().toLowerCase() as GlossaryTerm;
  return Object.prototype.hasOwnProperty.call(GLOSSARY, key) ? GLOSSARY[key] : undefined;
}

/**
 * The glossary words a sentence actually uses.
 *
 * Whole words only, and longest first, so "server action" is matched as the
 * term it is rather than as "action" plus a stray word — and so a sentence
 * about a `<Router>` component does not pick up "route".
 */
export function termsIn(text: string): readonly GlossaryTerm[] {
  const lower = text.toLowerCase();
  const found: GlossaryTerm[] = [];

  for (const term of [...GLOSSARY_TERMS].sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(`(^|[^a-z])${term.replace(' ', '\\s')}(s|es)?($|[^a-z])`);
    if (pattern.test(lower) && !found.some((seen) => seen.includes(term))) found.push(term);
  }

  return found.sort();
}
