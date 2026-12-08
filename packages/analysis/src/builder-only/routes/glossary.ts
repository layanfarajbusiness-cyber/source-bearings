/**
 * Every term this product uses, defined once.
 *
 * Builder Only is for somebody who did not write the code and may never have
 * written any. Words like "layout", "catch-all" and "inferred" are load-
 * bearing on every screen here, and a reader who has to guess what one means
 * is a reader forming a confident wrong belief about their own application.
 *
 * One source rather than copy per component, because definitions that live in
 * several places drift, and then the same word means two things in one
 * product. The definitions are deliberately short: this is a tooltip's worth
 * of help placed where the term appears, not documentation a reader has to
 * leave the screen for.
 */

export const GLOSSARY_TERMS = [
  'ROUTE',
  'PAGE',
  'API_ROUTE',
  'REDIRECT',
  'LAYOUT',
  'INHERITED_LAYOUT',
  'ROUTE_GROUP',
  'DYNAMIC_SEGMENT',
  'CATCH_ALL',
  'OPTIONAL_CATCH_ALL',
  'PARALLEL_ROUTE',
  'INTERCEPTING_ROUTE',
  'LOADING_STATE',
  'ERROR_STATE',
  'NOT_FOUND_STATE',
  'PROVEN',
  'RESOLVED',
  'INFERRED',
  'UNKNOWN',
  'BROKEN',
  'REACHABILITY',
  'AUTHENTICATION_EVIDENCE',
  'COVERAGE',
  'SNAPSHOT',
  'UNRESOLVED_RELATIONSHIP',
] as const;

export type GlossaryTerm = (typeof GLOSSARY_TERMS)[number];

export interface GlossaryEntry {
  readonly term: GlossaryTerm;
  /** The words as they appear on screen. */
  readonly label: string;
  /** One or two sentences, no jargon, no runtime claims. */
  readonly definition: string;
}

const ENTRIES: Readonly<Record<GlossaryTerm, GlossaryEntry>> = {
  ROUTE: {
    term: 'ROUTE',
    label: 'Route',
    definition:
      'One address in your application. Something reaches it — a visitor opening a page, or another program calling it.',
  },
  PAGE: {
    term: 'PAGE',
    label: 'Page',
    definition: 'A screen a visitor can open at this address.',
  },
  API_ROUTE: {
    term: 'API_ROUTE',
    label: 'API route',
    definition:
      'An address other software calls rather than a person visits. It answers with data instead of a screen.',
  },
  REDIRECT: {
    term: 'REDIRECT',
    label: 'Redirect',
    definition:
      'An address that sends the visitor straight on to another one instead of showing anything itself.',
  },
  LAYOUT: {
    term: 'LAYOUT',
    label: 'Layout',
    definition:
      'A frame drawn around the pages beneath it — a header, a sidebar, a shell. Every page inside it is drawn inside the frame.',
  },
  INHERITED_LAYOUT: {
    term: 'INHERITED_LAYOUT',
    label: 'Inherited layout',
    definition:
      'A layout this route sits inside because of where its file lives. The route does not ask for it; the folder it is in supplies it.',
  },
  ROUTE_GROUP: {
    term: 'ROUTE_GROUP',
    label: 'Route group',
    definition:
      'A folder in brackets, like (marketing). It organises the source files and does not appear in the address anyone visits.',
  },
  DYNAMIC_SEGMENT: {
    term: 'DYNAMIC_SEGMENT',
    label: 'Dynamic segment',
    definition:
      'A part of the address that stands for a value rather than fixed text — [projectId] matches any project.',
  },
  CATCH_ALL: {
    term: 'CATCH_ALL',
    label: 'Catch-all segment',
    definition:
      'A part of the address that matches everything remaining, however many pieces — [...slug] covers /docs/a and /docs/a/b alike.',
  },
  OPTIONAL_CATCH_ALL: {
    term: 'OPTIONAL_CATCH_ALL',
    label: 'Optional catch-all segment',
    definition:
      'A catch-all that also matches when nothing is there — [[...slug]] covers /docs as well as /docs/a/b.',
  },
  PARALLEL_ROUTE: {
    term: 'PARALLEL_ROUTE',
    label: 'Parallel route',
    definition:
      'A slot the framework fills alongside the main page, so two areas of one screen come from different files.',
  },
  INTERCEPTING_ROUTE: {
    term: 'INTERCEPTING_ROUTE',
    label: 'Intercepting route',
    definition:
      'A route that takes over another address in certain situations — typically to show it in a dialog instead of a full page.',
  },
  LOADING_STATE: {
    term: 'LOADING_STATE',
    label: 'Loading state',
    definition: 'What is shown while a page is still being prepared.',
  },
  ERROR_STATE: {
    term: 'ERROR_STATE',
    label: 'Error state',
    definition: 'What is shown when something in this part of the application fails.',
  },
  NOT_FOUND_STATE: {
    term: 'NOT_FOUND_STATE',
    label: 'Not-found state',
    definition: 'What is shown when the address matches nothing here.',
  },
  PROVEN: {
    term: 'PROVEN',
    label: 'Proven by source',
    definition: 'Procli read this directly in your code and can point at the lines.',
  },
  RESOLVED: {
    term: 'RESOLVED',
    label: 'Resolved',
    definition:
      'Procli followed this through the code — an import, a reference — to something it could identify.',
  },
  INFERRED: {
    term: 'INFERRED',
    label: 'Inferred',
    definition:
      'Procli concluded this from surrounding evidence rather than reading it outright. Worth checking.',
  },
  UNKNOWN: {
    term: 'UNKNOWN',
    label: 'Unknown',
    definition:
      'Procli could not establish this. It does not mean the answer is no — only that nothing here settles it.',
  },
  BROKEN: {
    term: 'BROKEN',
    label: 'Broken',
    definition:
      'Procli followed this and it leads nowhere. That is a finding about the code, not a limit of the analysis.',
  },
  REACHABILITY: {
    term: 'REACHABILITY',
    label: 'Reachability',
    definition:
      'Whether Procli found another part of the application that leads here. Finding none does not prove nobody can reach it.',
  },
  AUTHENTICATION_EVIDENCE: {
    term: 'AUTHENTICATION_EVIDENCE',
    label: 'Authentication evidence',
    definition:
      'Procli found a sign-in or permission check attached to this route. Finding none does not prove the route is open.',
  },
  COVERAGE: {
    term: 'COVERAGE',
    label: 'Coverage',
    definition:
      'How much of one kind of analysis actually ran for this commit. Where it did not run, counts are withheld rather than shown as zero.',
  },
  SNAPSHOT: {
    term: 'SNAPSHOT',
    label: 'Snapshot',
    definition:
      'One reading of your repository at one commit. Everything on screen describes that commit and not the branch as it stands now.',
  },
  UNRESOLVED_RELATIONSHIP: {
    term: 'UNRESOLVED_RELATIONSHIP',
    label: 'Unresolved destination',
    definition:
      'The code points somewhere Procli could not follow — often because the destination is decided while the application runs.',
  },
};

export function glossaryEntry(term: GlossaryTerm): GlossaryEntry {
  return ENTRIES[term];
}

export function glossaryEntries(): readonly GlossaryEntry[] {
  return GLOSSARY_TERMS.map((term) => ENTRIES[term]);
}
