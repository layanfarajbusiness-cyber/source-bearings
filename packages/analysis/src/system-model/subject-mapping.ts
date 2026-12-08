/**
 * Assurance-graph nodes become canonical system subjects.
 *
 * The fact layer's taxonomy is organised around how something was found (a
 * page, a component definition, an ORM model). The system model's taxonomy is
 * organised around what a reader is asking about (a route, a shared component,
 * a data entity). This module is the translation, and it is where three
 * decisions live that the rest of the workspace then depends on.
 *
 * What becomes a subject at all. Assurance-family nodes — findings, tests,
 * builds, reviews — do not. Audit and Quality stay canonical for those; the
 * system model references them as overlays and never restates them, because a
 * second copy of a finding is a second severity waiting to disagree.
 *
 * What each subject is called. A reader sees "Create invoice", not
 * `app/(billing)/invoices/new/page.tsx`. The human name is generated from the
 * route or symbol and the technical name is kept beside it — never instead of
 * it, because the generated name is a convenience and the path is the fact.
 * A reader without source visibility is served the human name with the
 * technical one stripped by the role projection.
 */
import type {
  CanonicalSystemSubject,
  Confidence,
  SourceEvidenceRef,
  SystemSubjectType,
} from '@procli/domain/system-model';

import type { GNode, NodeType } from '../workspace/substrate/node.types';
import { applicationRootOf, canonicalKey, normalizeRoutePattern, subjectId } from './identity';
import { confidenceForEvidenceLevel, evidenceFromProvenance, originForEvidenceLevel } from './evidence';

/**
 * The subject type each node type becomes, or null where it becomes nothing.
 *
 * `component-instance` maps to nothing on purpose: an instance is a *usage* of a
 * component, which the model already carries as a RENDERS relationship. Making
 * it a subject too would double-count every button in the shared-component
 * inventory.
 */
const SUBJECT_TYPE_BY_NODE_TYPE: Readonly<Record<NodeType, SystemSubjectType | null>> = {
  'business-capability': 'CAPABILITY',
  'user-journey': 'JOURNEY',
  'acceptance-criterion': null,

  page: 'ROUTE',
  layout: 'ROUTE',
  component: 'COMPONENT',
  'component-definition': 'COMPONENT',
  'component-instance': null,
  form: 'COMPONENT',
  action: 'COMPONENT',
  'state-store': 'COMPONENT',
  hook: 'COMPONENT',
  'client-validator': 'COMPONENT',

  'api-route': 'API_ENDPOINT',
  'server-action': 'SERVER_ACTION',
  controller: 'SERVICE',
  service: 'SERVICE',
  worker: 'BACKGROUND_JOB',
  'scheduled-job': 'SCHEDULE',
  'queue-producer': 'EVENT_PRODUCER',
  'queue-consumer': 'EVENT_CONSUMER',
  webhook: 'WEBHOOK',

  database: 'DATA_STORE',
  table: 'DATA_ENTITY',
  'orm-model': 'DATA_ENTITY',
  cache: 'DATA_STORE',
  'file-storage': 'DATA_STORE',
  'external-api': 'EXTERNAL_INTEGRATION',

  'security-control': 'ACCESS_CONTROL',

  // Audit and Quality remain canonical for everything below. The system model
  // links to their findings; it does not restate them as subjects.
  'quality-finding': null,
  test: null,
  build: null,
  review: null,
  exception: null,
  'ai-agent-claim': null,
};

/**
 * The kind of component behind a `COMPONENT` subject.
 *
 * Six node types collapse into one subject type, which is right for the
 * inventory — they are all components a change could reach — and wrong for the
 * experience model, which has to know that a form can be submitted and a hook
 * cannot. The classification is the fact layer's, not a new one.
 */
const COMPONENT_KIND_BY_NODE_TYPE: Readonly<Partial<Record<NodeType, string>>> = {
  component: 'COMPONENT',
  'component-definition': 'COMPONENT',
  form: 'FORM',
  action: 'CONTROL',
  'state-store': 'STATE_STORE',
  hook: 'HOOK',
  'client-validator': 'VALIDATOR',
};

export function subjectTypeForNode(node: GNode): SystemSubjectType | null {
  return SUBJECT_TYPE_BY_NODE_TYPE[node.type];
}

/* ------------------------------------------------------------------- naming */

const ROUTE_VERB_BY_SEGMENT: Readonly<Record<string, string>> = {
  new: 'Create',
  create: 'Create',
  edit: 'Edit',
  update: 'Update',
  delete: 'Delete',
  settings: 'Manage',
  review: 'Review',
  overview: 'View',
  detail: 'View',
  list: 'Browse',
  search: 'Search',
  export: 'Export',
  import: 'Import',
  invite: 'Invite',
  'sign-in': 'Sign in to',
  signin: 'Sign in to',
  login: 'Sign in to',
  register: 'Register for',
  'sign-up': 'Register for',
};

/**
 * A human name for a route: action, business object, context.
 *
 * Falls back to the path when no verb can be established — a made-up verb reads
 * as knowledge the model does not have, and "Users" is a more honest label than
 * a confidently wrong "Manage users".
 */
export function humanNameForRoute(pattern: string, method?: string): string {
  const segments = pattern.split('/').filter((segment) => segment && !segment.startsWith(':'));

  if (segments.length === 0) return method ? `${method} home` : 'Home';

  const last = segments[segments.length - 1]!;
  const verb = ROUTE_VERB_BY_SEGMENT[last.toLowerCase()];

  if (verb) {
    const object = segments.length >= 2 ? humanize(segments[segments.length - 2]!) : 'page';
    return `${verb} ${singularizeForVerb(verb, object)}`;
  }

  // A method on a resource path is an action on that resource even without a
  // verb segment, and saying so beats repeating the path back.
  if (method && method !== 'GET') {
    const action = method === 'POST' ? 'Create' : method === 'DELETE' ? 'Delete' : 'Update';
    return `${action} ${singularizeForVerb(action, humanize(last))}`;
  }

  return humanize(last);
}

/**
 * A layout's name, distinguished by the scope it wraps.
 *
 * The plain form is used where the layout wraps the whole of its URL, which is
 * the common case and reads best. Where it wraps a route group the group is
 * named, because that is precisely the case where two layouts serve one URL and
 * the plain form would produce two identical rows.
 */
function layoutName(routeName: string, scope: unknown): string {
  const plain = `Layout for ${routeName.toLowerCase()}`;
  if (typeof scope !== 'string' || scope === '') return plain;

  // Only when the layout sits directly inside a route group. That is exactly the
  // case the URL cannot distinguish, because the group contributes nothing to it.
  // A layout deeper inside the group — `(shop)/basket/checkout/layout.tsx` — is
  // already told apart by its URL, and naming it after the group would call it
  // "Shop layout" alongside the group's own layout, which is the collision this
  // is here to avoid.
  const segments = scope.split('/');
  const innermost = segments[segments.length - 1] ?? '';

  return /^\(.*\)$/.test(innermost) ? `${humanize(innermost.slice(1, -1))} layout` : plain;
}

function singularizeForVerb(verb: string, object: string): string {
  const singularVerbs = new Set(['Create', 'Edit', 'Update', 'Delete', 'View']);
  if (!singularVerbs.has(verb)) return object.toLowerCase();

  const lower = object.toLowerCase();
  if (lower.endsWith('ies')) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith('sses') || lower.endsWith('shes') || lower.endsWith('ches')) {
    return lower.slice(0, -2);
  }
  if (lower.endsWith('s') && !lower.endsWith('ss')) return lower.slice(0, -1);
  return lower;
}

/** `user-settings` / `userSettings` / `user_settings` → `User settings`. */
export function humanize(value: string): string {
  const words = value
    .replace(/[-_.]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();

  return words.length === 0 ? value : words.charAt(0).toUpperCase() + words.slice(1);
}

/* ------------------------------------------------------------------ mapping */

export interface SubjectMappingInput {
  readonly snapshotId: string;
  readonly node: GNode;
  readonly repositoryId?: string;
  readonly sources?: ReadonlyMap<string, string>;
}

/** The canonical key for a node, by subject type. */
export function canonicalKeyForNode(node: GNode, subjectType: SystemSubjectType): string {
  const application = applicationRootOf(node.provenance.file);
  const meta = node.meta;

  const routePattern = typeof meta.routePattern === 'string' ? meta.routePattern : undefined;
  const method = typeof meta.method === 'string' ? meta.method : undefined;

  switch (subjectType) {
    case 'ROUTE':
      // The framework's route pattern, not the file that implements it. Moving
      // `page.tsx` between route groups does not change which URL a user visits,
      // so a route group is correctly absent from a page's identity.
      //
      // Two framework facts do belong in it, and leaving them out cost the graph
      // whole routes. A layout's scope — the directory it wraps — distinguishes
      // the layouts of a nested chain, which all serve the same URL; without it
      // `app/layout.tsx` and `app/(shop)/layout.tsx` share a key and the root
      // layout disappears behind the group layout. A parallel slot distinguishes
      // `app/feed/@sidebar/page.tsx` from `app/feed/page.tsx`, which serve one
      // URL and are two different things on the screen; without it one silently
      // replaced the other and the application lost a page.
      return canonicalKey({
        subjectType,
        application,
        parts: [
          normalizeRoutePattern(routePattern ?? (typeof meta.path === 'string' ? meta.path : node.label)),
          node.type === 'layout' ? 'layout' : 'page',
          ...(node.type === 'layout' && typeof meta.layoutScope === 'string'
            ? [`scope=${meta.layoutScope}`]
            : []),
          ...(typeof meta.parallelSlot === 'string' ? [`slot=${meta.parallelSlot}`] : []),
        ],
      });

    case 'API_ENDPOINT':
      return canonicalKey({
        subjectType,
        application,
        parts: [normalizeRoutePattern(routePattern ?? node.label), method ?? 'ANY'],
      });

    case 'SERVER_ACTION':
    case 'SERVICE':
    case 'COMPONENT':
      // Package path plus exported symbol. Renaming the file that holds an
      // exported service does not make it a different service; renaming the
      // export does.
      return canonicalKey({
        subjectType,
        application,
        parts: [symbolPathOf(node), symbolNameOf(node)],
      });

    case 'DATA_ENTITY':
      return canonicalKey({
        subjectType,
        application,
        parts: [typeof meta.table === 'string' ? meta.table : node.label],
      });

    case 'DATA_STORE':
      return canonicalKey({
        subjectType,
        application,
        parts: [node.type, typeof meta.technology === 'string' ? meta.technology : node.label],
      });

    case 'EXTERNAL_INTEGRATION':
      return canonicalKey({
        subjectType,
        application,
        parts: [typeof meta.provider === 'string' ? meta.provider : node.label],
      });

    case 'WEBHOOK':
      // Direction is part of identity. An inbound webhook a provider calls and
      // an outbound one the system sends are different things that frequently
      // share a name.
      return canonicalKey({
        subjectType,
        application,
        parts: [
          typeof meta.direction === 'string' ? meta.direction : 'UNKNOWN_DIRECTION',
          routePattern ? normalizeRoutePattern(routePattern) : node.label,
        ],
      });

    case 'QUEUE':
    case 'EVENT_PRODUCER':
    case 'EVENT_CONSUMER':
      return canonicalKey({
        subjectType,
        application,
        parts: [typeof meta.queue === 'string' ? meta.queue : node.label, symbolNameOf(node)],
      });

    default:
      return canonicalKey({
        subjectType,
        application,
        parts: [symbolPathOf(node), symbolNameOf(node)],
      });
  }
}

function symbolPathOf(node: GNode): string {
  const metaPath = node.meta.path;
  return typeof metaPath === 'string' ? metaPath : node.provenance.file;
}

function symbolNameOf(node: GNode): string {
  const metaSymbol = node.meta.symbol;
  if (typeof metaSymbol === 'string' && metaSymbol.length > 0) return metaSymbol;
  return node.provenance.symbol || node.label;
}

/**
 * The name to show a person, as distinct from the name that establishes identity.
 *
 * These were the same function, and that was the bug. A control's provenance
 * symbol has to be unique within its file, so it is built from the owner, the tag
 * and a character offset — and the human name was derived from it, which put
 * `/basket/button/238` on screen as the name of a thing a non-coder is supposed
 * to recognise.
 *
 * The node's `label` is the substrate's human-readable name by its own
 * definition, so it comes first. The symbol stays exactly as it was for the
 * canonical key, because an identity built on a display label changes whenever
 * the wording does — and then every copy edit reads as a deletion and an addition
 * to the person reading the change list.
 */
function displayNameOf(node: GNode): string {
  if (node.label.length > 0) return node.label;
  return symbolNameOf(node);
}

/**
 * Maps one node to a canonical subject, or nothing when its type does not
 * belong in the system model.
 */
export function toCanonicalSubject(
  input: SubjectMappingInput,
): CanonicalSystemSubject | undefined {
  const { node, snapshotId } = input;
  const subjectType = subjectTypeForNode(node);
  if (!subjectType) return undefined;

  const key = canonicalKeyForNode(node, subjectType);
  const method = typeof node.meta.method === 'string' ? node.meta.method : undefined;
  const routePattern =
    typeof node.meta.routePattern === 'string'
      ? node.meta.routePattern
      : typeof node.meta.path === 'string'
        ? node.meta.path
        : undefined;

  const routeName =
    subjectType === 'ROUTE' || subjectType === 'API_ENDPOINT'
      ? humanNameForRoute(routePattern ?? node.label, method)
      : undefined;

  // A layout and the page it wraps share a URL and would otherwise share a
  // name, leaving two rows called "Home" that a reader cannot tell apart. Where
  // several layouts wrap one URL — a root layout and a route group's layout both
  // serve `/` — the scope is named too, because "Layout for home" twice is no
  // better than "Home" twice.
  //
  // A parallel slot is named after the slot rather than after the URL it shares
  // with the page beside it, for the same reason: they are two things on one
  // screen, and a reader has to be able to say which one they are looking at.
  const humanName =
    routeName === undefined
      ? humanize(displayNameOf(node))
      : typeof node.meta.parallelSlot === 'string'
        ? `${humanize(node.meta.parallelSlot)} slot in ${routeName.toLowerCase()}`
        : node.type === 'layout'
          ? layoutName(routeName, node.meta.layoutScope)
          : routeName;

  const evidence: SourceEvidenceRef[] = [
    evidenceFromProvenance({
      snapshotId,
      provenance: node.provenance,
      level: node.evidence,
      label: labelForSubjectEvidence(subjectType, node),
      repositoryId: input.repositoryId,
      sources: input.sources,
    }),
  ];

  const confidence: Confidence =
    node.confidence === 'inferred' ? 'LOW' : confidenceForEvidenceLevel(node.evidence);

  return {
    id: subjectId({ snapshotId, subjectType, canonicalKey: key }),
    subjectType,
    canonicalKey: key,
    humanName,
    technicalName: technicalNameFor(subjectType, node, routePattern, method),
    origin: originForEvidenceLevel(node.evidence),
    confidence,
    lifecycleState: node.confidence === 'inferred' ? 'UNRESOLVED' : 'ACTIVE',
    evidence,
    limitationCodes:
      node.evidence === 'inferred'
        ? ['SUBJECT_INFERRED_NOT_OBSERVED']
        : [],
    snapshotId,
    extractorId: node.provenance.producer,
    extractorVersion: node.provenance.producerVersion,
    detail: detailFor(subjectType, node, routePattern, method),
  };
}

function technicalNameFor(
  subjectType: SystemSubjectType,
  node: GNode,
  routePattern?: string,
  method?: string,
): string | undefined {
  if (subjectType === 'API_ENDPOINT') {
    return routePattern ? `${method ?? 'ANY'} ${routePattern}` : node.label;
  }
  if (subjectType === 'ROUTE') return routePattern ?? node.label;
  return `${symbolPathOf(node)}${symbolNameOf(node) ? `#${symbolNameOf(node)}` : ''}`;
}

function labelForSubjectEvidence(subjectType: SystemSubjectType, node: GNode): string {
  switch (subjectType) {
    case 'ROUTE':
      return 'Route file discovered by framework convention';
    case 'API_ENDPOINT':
      return 'Request handler declared in source';
    case 'SERVER_ACTION':
      return 'Server function declared in source';
    case 'SERVICE':
      return 'Service module exported from source';
    case 'COMPONENT':
      return 'Component defined in source';
    case 'DATA_ENTITY':
      return 'Data entity referenced by a data-access call';
    case 'DATA_STORE':
      return 'Data store referenced in source';
    case 'EXTERNAL_INTEGRATION':
      return 'Outbound call to an external provider';
    case 'ACCESS_CONTROL':
      return 'Access control found in source';
    default:
      return `${humanize(node.type)} found in source`;
  }
}

/**
 * Evidence-backed facts for the detail panel.
 *
 * Everything here is read straight off the node's extractor metadata. Nothing
 * is derived, summarised or softened: the panel exists so a reader can check
 * the model against the repository, and a helpful paraphrase defeats that.
 */
function detailFor(
  subjectType: SystemSubjectType,
  node: GNode,
  routePattern?: string,
  method?: string,
): Record<string, string | number | boolean | null> {
  const detail: Record<string, string | number | boolean | null> = {
    sourcePath: node.provenance.file,
    sourceStartLine: node.provenance.startLine,
    sourceEndLine: node.provenance.endLine,
  };

  if (routePattern) detail.routePattern = routePattern;
  if (method) detail.method = method;

  if (subjectType === 'ROUTE') {
    detail.routeKind = node.type === 'layout' ? 'LAYOUT' : routePattern?.includes(':') ? 'DYNAMIC' : 'PAGE';
  }
  if (subjectType === 'API_ENDPOINT') {
    detail.routeKind = 'API';
    if (typeof node.meta.methods === 'string') detail.methods = node.meta.methods;
    if (typeof node.meta.publicEntry === 'boolean') detail.publicEntry = node.meta.publicEntry;
  }
  if (subjectType === 'COMPONENT') {
    // Which kind of component this is, kept because the experience model has
    // to tell a form from a hook and cannot do it from a name. This is the
    // fact layer's own classification, carried through rather than re-derived.
    detail.componentKind = COMPONENT_KIND_BY_NODE_TYPE[node.type] ?? 'COMPONENT';

    // A route-segment state file: the framework convention proves a
    // user-visible state exists for that route.
    if (typeof node.meta.uiState === 'string') detail.uiState = node.meta.uiState;
    if (typeof node.meta.stateConvention === 'string') {
      detail.stateConvention = node.meta.stateConvention;
    }

    // The element the control was read from — `button`, `input`, `form`. The
    // tag is evidence; what the control is *for* is not, and no label is
    // invented from it here.
    if (node.type === 'action' || node.type === 'form') detail.controlTag = node.label;

    // The render was inside a condition or a list. Stated because a component
    // that only appears under a branch is not always on the screen, and a map
    // that draws it as always-present overstates what was found.
    if (typeof node.meta.conditional === 'string') detail.conditionalRender = true;
    if (typeof node.meta.repetition === 'string') detail.repeatedRender = true;
  }
  if (subjectType === 'SERVICE' && typeof node.meta.serviceKind === 'string') {
    detail.serviceKind = node.meta.serviceKind;
  }
  if (subjectType === 'DATA_ENTITY' && typeof node.meta.table === 'string') {
    detail.entity = node.meta.table;
  }
  if (subjectType === 'WEBHOOK') {
    detail.direction = typeof node.meta.direction === 'string' ? node.meta.direction : 'UNKNOWN';
  }

  return detail;
}
