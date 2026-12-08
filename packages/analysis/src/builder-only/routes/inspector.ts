/**
 * One route, explained in a fixed order, in words before jargon.
 *
 * The order is the same on every route and in every view, because a reader
 * learning an unfamiliar application is learning the shape of the explanation
 * at the same time as the application. A panel that reorders itself by what
 * happens to be available makes them re-find the answer every time.
 *
 * Nine sections, and the first eight say what they know in plain sentences.
 * Technical identity — the file, the line, the extractor, the limitation codes
 * — is section nine, marked as such, so a reader who does not read code never
 * has to and a reader who does can check every claim above it.
 *
 * Nothing here is computed twice. Containment, inbound paths and downstream
 * neighbours all come from the bounded focus projection, so the inspector and
 * the local-context panel cannot disagree about the same route.
 */
import type { EvidenceRef, KnowledgeDerivationState } from '@procli/contracts';
import {
  renderCapabilityOf,
  type RouteRenderCapability,
} from '@procli/domain/application-knowledge/page';

import { DEFAULT_FOCUS_BAND_LIMIT, projectFocusedRoute } from './focus';
import type { GlossaryTerm } from './glossary';
import { ROUTE_KIND_LABELS } from './types';
import type { RouteIndex, RouteKind, RouteRecord, RouteSegment } from './types';

export const ROUTE_INSPECTOR_SECTIONS = [
  'WHAT_IT_IS',
  'WHERE_IT_APPEARS',
  'HOW_THE_URL_IS_FORMED',
  'WHAT_CONTAINS_IT',
  'WHAT_IT_CONTAINS',
  'WHAT_CAN_REACH_IT',
  'WHERE_IT_LEADS',
  'CONDITIONS',
  'SOURCE_EVIDENCE',
] as const;

export type RouteInspectorSectionKey = (typeof ROUTE_INSPECTOR_SECTIONS)[number];

export const ROUTE_INSPECTOR_SECTION_TITLES: Readonly<
  Record<RouteInspectorSectionKey, string>
> = {
  WHAT_IT_IS: 'What this route is',
  WHERE_IT_APPEARS: 'Where it appears',
  HOW_THE_URL_IS_FORMED: 'How its URL is formed',
  WHAT_CONTAINS_IT: 'What contains it',
  WHAT_IT_CONTAINS: 'What it contains',
  WHAT_CAN_REACH_IT: 'What can reach it',
  WHERE_IT_LEADS: 'What it can lead to',
  CONDITIONS: 'Conditions and limitations',
  SOURCE_EVIDENCE: 'Source evidence',
};

export interface InspectorLine {
  readonly text: string;
  /** A glossary term this line uses, so help can sit beside the word. */
  readonly term?: GlossaryTerm;
  /** A route this line refers to, so the reader can open it. */
  readonly subjectId?: string;
  readonly path?: string;
  /** Technical identity, hidden behind a disclosure by default. */
  readonly technical?: boolean;
}

export interface InspectorSection {
  readonly key: RouteInspectorSectionKey;
  readonly title: string;
  readonly lines: readonly InspectorLine[];
  /** True when this section was capped and more exists. */
  readonly truncated?: boolean;
  readonly total?: number;
}

export interface RouteInspection {
  readonly subjectId: string;
  readonly title: string;
  readonly path: string;
  readonly urlPath?: string;
  readonly kind: RouteKind;
  readonly derivation: KnowledgeDerivationState;
  readonly sections: readonly InspectorSection[];
  readonly evidence: readonly EvidenceRef[];
  /** The URL broken into its parts, for the segment explainer. */
  readonly segments: readonly RouteSegment[];
  /** What this route can show in Page View, from the one shared policy. */
  readonly capability: RouteRenderCapability;
  /**
   * For a layout, template or state file: the pages it is drawn inside, each
   * of which opens in Page View with this file in its real composition.
   * Absent for a route that has a Page View of its own.
   */
  readonly composedInto?: ComposedInto;
}

export interface ComposedIntoPage {
  readonly subjectId: string;
  readonly title: string;
  readonly path: string;
  readonly urlPath?: string;
}

export interface ComposedInto {
  readonly pages: readonly ComposedIntoPage[];
  /** Every page it is drawn inside; `pages` is capped. */
  readonly total: number;
}

/** How many pages the inspector lists for one layout before summarising. */
export const MAX_COMPOSED_INTO_PAGES = 12;

/** Routes a kind is drawn inside, as a policy question rather than a kind list. */
export function routeRenderCapability(kind: RouteKind): RouteRenderCapability {
  return renderCapabilityOf(kind);
}

const DERIVATION_SENTENCES: Readonly<Record<KnowledgeDerivationState, string>> = {
  PROVEN: 'Procli read this route directly in your code and can point at the lines.',
  RESOLVED: 'Procli followed this route through the code to something it could identify.',
  INFERRED:
    'Procli concluded this route from surrounding evidence rather than reading it outright. It is worth checking.',
  UNKNOWN:
    'Procli could not establish this route from the source it read. That is a limit of the analysis, not a finding about the application.',
  BROKEN:
    'Procli followed something here and it leads nowhere. That is a finding about the code rather than a limit of the analysis.',
};

const KIND_SENTENCES: Readonly<Record<RouteKind, (url: string) => string>> = {
  PAGE: (url) => `This is a page visitors can open at ${url}.`,
  API: (url) => `This is an address other software calls at ${url}. It answers with data, not a screen.`,
  REDIRECT: (url) => `Opening ${url} sends the visitor straight on somewhere else.`,
  LAYOUT: (url) => `This is a frame drawn around everything beneath ${url}.`,
  TEMPLATE: (url) => `This is a frame re-created for each visit beneath ${url}.`,
  LOADING: (url) => `This is what is shown while ${url} is being prepared.`,
  ERROR: (url) => `This is what is shown when something beneath ${url} fails.`,
  NOT_FOUND: (url) => `This is what is shown when an address beneath ${url} matches nothing.`,
  DEFAULT: (url) => `This fills a parallel slot beneath ${url} when nothing else matches.`,
  SERVER_ACTION: () => 'This is an action the application runs on the server when something submits to it.',
  WEBHOOK: (url) => `This is an address an outside service calls at ${url}.`,
  JOB: () => 'This is work the application runs on its own rather than something a person opens.',
  UNKNOWN: () =>
    'Procli could not establish what kind of route this is. It read the route but not enough about it to say.',
};

const KIND_TERMS: Readonly<Partial<Record<RouteKind, GlossaryTerm>>> = {
  PAGE: 'PAGE',
  API: 'API_ROUTE',
  REDIRECT: 'REDIRECT',
  LAYOUT: 'LAYOUT',
  LOADING: 'LOADING_STATE',
  ERROR: 'ERROR_STATE',
  NOT_FOUND: 'NOT_FOUND_STATE',
};

const SEGMENT_SENTENCES: Readonly<
  Record<RouteSegment['kind'], (text: string) => { text: string; term?: GlossaryTerm }>
> = {
  STATIC: (text) => ({ text: `${text} — fixed text that must match exactly.` }),
  DYNAMIC: (text) => ({
    text: `${text} — stands for a value. Any single value matches here.`,
    term: 'DYNAMIC_SEGMENT',
  }),
  CATCH_ALL: (text) => ({
    text: `${text} — matches everything remaining, however many parts.`,
    term: 'CATCH_ALL',
  }),
  OPTIONAL: (text) => ({
    text: `${text} — matches everything remaining, and also matches when nothing is there.`,
    term: 'OPTIONAL_CATCH_ALL',
  }),
};

function cap<T>(items: readonly T[], limit = DEFAULT_FOCUS_BAND_LIMIT): readonly T[] {
  return items.slice(0, limit);
}

/**
 * Explain one route.
 *
 * Returns nothing for a subject that is not a route, rather than an empty
 * explanation: "this is not a route" and "this route has nothing to say" are
 * different answers and the caller has to tell them apart.
 */
export function projectRouteInspection(
  index: RouteIndex,
  subjectId: string,
): RouteInspection | undefined {
  const route = index.bySubjectId.get(subjectId);
  if (!route) return undefined;

  const focus = projectFocusedRoute(index, subjectId);
  const url = route.urlPath ?? route.path;

  const sections: InspectorSection[] = [
    whatItIs(route, url),
    whereItAppears(route),
    howTheUrlIsFormed(route),
    whatContainsIt(route, index),
    whatItContains(route, index),
    whatCanReachIt(route, focus),
    whereItLeads(route, focus),
    conditions(route),
    sourceEvidence(route, index),
  ];

  return {
    subjectId,
    title: route.humanName,
    path: route.path,
    urlPath: route.urlPath,
    kind: route.kind,
    derivation: route.derivation,
    sections,
    evidence: index.subjects.get(subjectId)?.evidence ?? [],
    segments: route.segments,
    capability: renderCapabilityOf(route.kind),
    composedInto: composedInto(route, index),
  };
}

/**
 * The pages a non-page route file is drawn inside.
 *
 * A layout is read from each page's own inherited-layout chain, which is the
 * fact the index already established. Templates and state files have no such
 * chain recorded, so they are matched by folder: the framework applies them to
 * every page beneath the folder that holds them.
 */
function composedInto(route: RouteRecord, index: RouteIndex): ComposedInto | undefined {
  const capability = renderCapabilityOf(route.kind);
  if (capability.canOpenStandalonePageView || !capability.participatesInComposition) return undefined;

  const directory = route.directory;
  const pages = index.routes.filter((candidate) => {
    if (candidate.subjectId === route.subjectId) return false;
    if (!renderCapabilityOf(candidate.kind).canOpenStandalonePageView) return false;
    if (route.kind === 'LAYOUT' && candidate.inheritedLayoutIds.includes(route.subjectId)) return true;
    if (directory === undefined || candidate.directory === undefined) return false;
    return candidate.directory === directory || candidate.directory.startsWith(`${directory}/`);
  });

  const listed = pages
    .slice()
    .sort((left, right) => (left.urlPath ?? left.path).localeCompare(right.urlPath ?? right.path))
    .slice(0, MAX_COMPOSED_INTO_PAGES)
    .map((page) => ({
      subjectId: page.subjectId,
      title: page.humanName,
      path: page.path,
      urlPath: page.urlPath,
    }));

  return { pages: listed, total: pages.length };
}

function whatItIs(route: RouteRecord, url: string): InspectorSection {
  const lines: InspectorLine[] = [
    { text: KIND_SENTENCES[route.kind](url), term: KIND_TERMS[route.kind] },
    { text: DERIVATION_SENTENCES[route.derivation], term: route.derivation },
  ];

  if (route.pathConflict) {
    // Both spellings, neither preferred. Picking one would hide a disagreement
    // the reader is the only one able to settle.
    lines.push({
      text: `Two sources describe this route differently: the source tree says ${url}, and the extracted route pattern says ${route.pathConflict}. Both are shown because nothing here can settle which is right.`,
    });
  }

  if (route.intercepting) {
    lines.push({
      text: `This route takes over ${route.intercepting.segment} in certain situations, using the ${route.intercepting.marker} marker.`,
      term: 'INTERCEPTING_ROUTE',
    });
  }

  for (const slot of route.parallelSlots) {
    lines.push({
      text: `It fills the ${slot} slot, which the framework draws alongside the main page.`,
      term: 'PARALLEL_ROUTE',
    });
  }

  return { key: 'WHAT_IT_IS', title: ROUTE_INSPECTOR_SECTION_TITLES.WHAT_IT_IS, lines };
}

function whereItAppears(route: RouteRecord): InspectorSection {
  const lines: InspectorLine[] = [
    {
      text:
        route.applicationName === 'Application not established'
          ? 'Nothing established which application owns this route.'
          : `It belongs to ${route.applicationName}.`,
    },
  ];

  if (route.filePath) {
    lines.push({ text: `Defined in ${route.filePath}.`, technical: true });
  } else {
    lines.push({
      text: 'No source file is recorded for this route in this snapshot, so its structure could not be read from the file tree.',
    });
  }

  return {
    key: 'WHERE_IT_APPEARS',
    title: ROUTE_INSPECTOR_SECTION_TITLES.WHERE_IT_APPEARS,
    lines,
  };
}

function howTheUrlIsFormed(route: RouteRecord): InspectorSection {
  const lines: InspectorLine[] = [];

  if (route.segments.length === 0) {
    lines.push({ text: 'This is the root address: nothing follows the site name.' });
  }

  for (const segment of route.segments) {
    const { text, term } = SEGMENT_SENTENCES[segment.kind](segment.text);
    lines.push({ text, term });
  }

  for (const group of route.routeGroups) {
    lines.push({
      text: `The ${group} group organises the source files but does not appear in the URL.`,
      term: 'ROUTE_GROUP',
    });
  }

  if (!route.source.recognised) {
    lines.push({
      text: 'Procli could not read this route from a file-tree convention it recognises, so the address above comes from the extracted route pattern alone.',
    });
  }

  return {
    key: 'HOW_THE_URL_IS_FORMED',
    title: ROUTE_INSPECTOR_SECTION_TITLES.HOW_THE_URL_IS_FORMED,
    lines,
  };
}

function whatContainsIt(route: RouteRecord, index: RouteIndex): InspectorSection {
  const lines: InspectorLine[] = [];

  for (const layoutId of route.inheritedLayoutIds) {
    const layout = index.bySubjectId.get(layoutId);
    lines.push({
      text: layout
        ? `This route is drawn inside the ${layout.humanName} layout, inherited from ${layout.directory ?? 'a folder above it'}.`
        : 'This route inherits a layout Procli recorded but could not name.',
      term: 'INHERITED_LAYOUT',
      subjectId: layoutId,
      path: layout?.path,
    });
  }

  if (route.inheritedLayoutIds.length === 0) {
    lines.push({
      text: 'No layout above this route was established. That is not a claim that it has no frame around it — only that none was read.',
      term: 'INHERITED_LAYOUT',
    });
  }

  for (const groupId of route.routeGroupIds) {
    const group = index.subjects.get(groupId);
    if (group) lines.push({ text: `Filed under ${group.humanName}.`, term: 'ROUTE_GROUP' });
  }

  return {
    key: 'WHAT_CONTAINS_IT',
    title: ROUTE_INSPECTOR_SECTION_TITLES.WHAT_CONTAINS_IT,
    lines,
  };
}

/**
 * What sits beneath this route: nested routes and the states beside it.
 *
 * "Beneath" is read from the source tree, so a route with no nested routes and
 * a route whose nesting was never read produce different sentences.
 */
function whatItContains(route: RouteRecord, index: RouteIndex): InspectorSection {
  const prefix = route.branchKeys.join('/');

  const children = index.routes.filter(
    (candidate) =>
      candidate.subjectId !== route.subjectId &&
      candidate.branchKeys.length > route.branchKeys.length &&
      candidate.branchKeys.join('/').startsWith(`${prefix}/`),
  );

  const siblingStates = index.routes.filter(
    (candidate) =>
      candidate.subjectId !== route.subjectId &&
      candidate.directory !== undefined &&
      candidate.directory === route.directory &&
      ['LOADING', 'ERROR', 'NOT_FOUND', 'TEMPLATE', 'DEFAULT'].includes(candidate.kind),
  );

  const lines: InspectorLine[] = [];

  for (const child of cap(children)) {
    lines.push({
      text: `${child.humanName} at ${child.urlPath ?? child.path}`,
      subjectId: child.subjectId,
      path: child.path,
    });
  }

  if (children.length === 0) {
    lines.push({
      text: route.source.recognised
        ? 'Nothing is nested beneath this route in the source tree.'
        : 'Procli could not read this route from the file tree, so whether anything is nested beneath it was not established.',
    });
  }

  for (const state of siblingStates) {
    lines.push({
      text: `${ROUTE_KIND_LABELS[state.kind]}: ${state.filePath ?? state.humanName}`,
      subjectId: state.subjectId,
      path: state.path,
    });
  }

  return {
    key: 'WHAT_IT_CONTAINS',
    title: ROUTE_INSPECTOR_SECTION_TITLES.WHAT_IT_CONTAINS,
    lines,
    truncated: children.length > DEFAULT_FOCUS_BAND_LIMIT,
    total: children.length,
  };
}

type Focus = ReturnType<typeof projectFocusedRoute>;

function whatCanReachIt(route: RouteRecord, focus: Focus): InspectorSection {
  const band = focus?.bands.find((entry) => entry.key === 'INBOUND');
  const lines: InspectorLine[] = [];

  if (!band || band.items.length === 0) {
    lines.push({
      text: 'No inbound route was established. This does not prove the page is unreachable — only that nothing Procli read leads here.',
      term: 'REACHABILITY',
    });
  } else {
    for (const item of band.items) {
      lines.push({
        text: `${item.label} leads here (${item.relationshipType ?? 'relationship'}).`,
        subjectId: item.subjectId,
      });
    }
  }

  if (route.authentication === 'REQUIRED') {
    lines.push({
      text: 'Procli found a sign-in or permission check on this route.',
      term: 'AUTHENTICATION_EVIDENCE',
    });
  } else {
    lines.push({
      text: 'No sign-in or permission check was found on this route. That is not proof the route is open.',
      term: 'AUTHENTICATION_EVIDENCE',
    });
  }

  return {
    key: 'WHAT_CAN_REACH_IT',
    title: ROUTE_INSPECTOR_SECTION_TITLES.WHAT_CAN_REACH_IT,
    lines,
    truncated: band?.truncated,
    total: band?.total,
  };
}

function whereItLeads(_route: RouteRecord, focus: Focus): InspectorSection {
  const lines: InspectorLine[] = [];
  let truncated = false;
  let total = 0;

  for (const key of ['ACTIONS', 'DOWNSTREAM'] as const) {
    const band = focus?.bands.find((entry) => entry.key === key);
    if (!band) continue;
    total += band.total;
    truncated = truncated || band.truncated;

    for (const item of band.items) {
      lines.push(
        item.unresolvedTarget
          ? {
              text: `The source reaches for ${item.unresolvedTarget} and nothing here resolves it. The destination depends on a value known only while the application runs, or on code Procli could not follow.`,
              term: 'UNRESOLVED_RELATIONSHIP',
            }
          : {
              text: `${item.label} (${item.relationshipType ?? 'relationship'}).`,
              subjectId: item.subjectId,
            },
      );
    }
  }

  if (lines.length === 0) {
    lines.push({
      text: 'Nothing leading away from this route was established.',
    });
  }

  return {
    key: 'WHERE_IT_LEADS',
    title: ROUTE_INSPECTOR_SECTION_TITLES.WHERE_IT_LEADS,
    lines,
    truncated,
    total,
  };
}

function conditions(route: RouteRecord): InspectorSection {
  const lines: InspectorLine[] = [];

  if (route.unresolvedOutbound > 0) {
    lines.push({
      text: `${route.unresolvedOutbound} destination${route.unresolvedOutbound === 1 ? '' : 's'} referenced from this route could not be followed.`,
      term: 'UNRESOLVED_RELATIONSHIP',
    });
  }

  if (route.limitationCodes.length === 0 && route.unresolvedOutbound === 0) {
    lines.push({ text: 'Nothing about this route was recorded as limited or unresolved.' });
  }

  for (const code of route.limitationCodes) {
    // Verbatim. These are the named reasons an area was degraded, they are
    // what a support conversation needs, and inventing friendly copy for each
    // would mean inventing copy for codes never seen here.
    lines.push({ text: code, technical: true });
  }

  return { key: 'CONDITIONS', title: ROUTE_INSPECTOR_SECTION_TITLES.CONDITIONS, lines };
}

function sourceEvidence(route: RouteRecord, index: RouteIndex): InspectorSection {
  const evidence = index.subjects.get(route.subjectId)?.evidence ?? [];
  const lines: InspectorLine[] = [];

  for (const item of cap(evidence)) {
    const where = item.path
      ? `${item.path}${item.startLine ? `:${item.startLine}${item.endLine && item.endLine !== item.startLine ? `-${item.endLine}` : ''}` : ''}`
      : 'location withheld for this reader';

    lines.push({
      text: `${item.label} — ${where}${item.commitSha ? ` at ${item.commitSha}` : ''}${
        item.extractorId ? ` (read by ${item.extractorId}${item.extractorVersion ? ` ${item.extractorVersion}` : ''})` : ''
      }`,
      technical: true,
    });
  }

  if (evidence.length === 0) {
    lines.push({
      text: 'No source evidence is attached to this route for this reader. The claim above rests on the extracted model rather than on lines this view can cite.',
    });
  }

  return {
    key: 'SOURCE_EVIDENCE',
    title: ROUTE_INSPECTOR_SECTION_TITLES.SOURCE_EVIDENCE,
    lines,
    truncated: evidence.length > DEFAULT_FOCUS_BAND_LIMIT,
    total: evidence.length,
  };
}
