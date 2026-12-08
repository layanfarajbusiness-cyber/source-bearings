/**
 * The canonical vocabulary of the system model.
 *
 * One list of subject families and one list of relationship names, in one
 * place. They used to be declared twice — once here and once in
 * `@procli/domain` — with nothing but discipline keeping them equal. Two
 * vocabularies over one graph drift, and a drifted vocabulary fails silently:
 * an extractor emits a family the contract does not carry, the projection has
 * no branch for it, and a node the analysis genuinely found never reaches the
 * screen. The interface then shows a smaller application than the one that
 * exists, with nothing to say it did.
 *
 * So the vocabulary lives here, the domain re-exports it, and both arrays are
 * exported as values rather than as types alone. A value is what lets a
 * projection prove it handled every case, a test enumerate the families, and a
 * reader reject a name that is not in the vocabulary at all.
 *
 * Both arrays are sorted, and a test asserts it. Ordering is not cosmetic
 * here: several projections iterate the vocabulary to build per-type tallies,
 * and the determinism gate compares their output byte for byte between runs.
 */

/** Subject kinds the workspace can show. */
export type SystemSubjectType =
  | 'ACCESS_CONTROL'
  | 'ACTION'
  | 'API_ENDPOINT'
  | 'APPLICATION'
  | 'AUTH_PROVIDER'
  | 'BACKGROUND_JOB'
  | 'CACHE'
  | 'CAPABILITY'
  | 'COMPONENT'
  | 'CONDITION'
  | 'DATA_ENTITY'
  | 'DATA_OPERATION'
  | 'DATA_STORE'
  | 'DEPENDENCY'
  | 'ERROR_MESSAGE'
  | 'EVENT_CONSUMER'
  | 'EVENT_PRODUCER'
  | 'EVIDENCE_ARTIFACT'
  | 'EXTERNAL_BOUNDARY'
  | 'EXTERNAL_INTEGRATION'
  | 'GRAPHQL_OPERATION'
  | 'JOURNEY'
  | 'JOURNEY_STEP'
  | 'LAYOUT'
  | 'MODULE'
  | 'PACKAGE'
  | 'PERMISSION'
  | 'QUEUE'
  | 'REPOSITORY'
  | 'ROLE'
  | 'ROUTE'
  | 'ROUTE_GROUP'
  | 'ROUTE_HANDLER'
  | 'RPC_PROCEDURE'
  | 'SCHEDULE'
  | 'SCHEMA'
  | 'SCREEN'
  | 'SCREEN_STATE'
  | 'SERVER_ACTION'
  | 'SERVICE'
  | 'SHARED_COMPONENT'
  | 'SYSTEM'
  | 'TEST'
  | 'TRANSFORMATION'
  | 'UNRESOLVED_TARGET'
  | 'VALIDATION'
  | 'VISIBLE_ELEMENT'
  | 'WEBHOOK'
  | 'WORKSPACE_PACKAGE';

/**
 * Subject families.
 *
 * Every family here is something a static analyser can point at a file and a
 * line for. There is deliberately no family for a concept that exists only at
 * runtime — no "request", no "session", no "signed-in user" — because a node
 * with no possible source evidence is a node the graph would have to invent.
 */
export const SYSTEM_SUBJECT_TYPES = [
  /** A rule that decides who may reach something. */
  'ACCESS_CONTROL',
  /** Something the application does when a person asks it to. */
  'ACTION',
  'API_ENDPOINT',
  'APPLICATION',
  'AUTH_PROVIDER',
  'BACKGROUND_JOB',
  /** A deliberate, named cache: a revalidate tag, a store, a memo boundary. */
  'CACHE',
  'CAPABILITY',
  'COMPONENT',
  /** A branch that decides whether something is shown or done. */
  'CONDITION',
  'DATA_ENTITY',
  'DATA_OPERATION',
  'DATA_STORE',
  'DEPENDENCY',
  /** A message the application shows when something goes wrong. */
  'ERROR_MESSAGE',
  'EVENT_CONSUMER',
  'EVENT_PRODUCER',
  'EVIDENCE_ARTIFACT',
  /**
   * The edge of what was analysed.
   *
   * A third-party origin, a package outside the snapshot, a host the code
   * talks to. It is a node rather than an absence, so an edge leaving the
   * repository still lands somewhere a reader can see and understand rather
   * than stopping in mid-air.
   */
  'EXTERNAL_BOUNDARY',
  'EXTERNAL_INTEGRATION',
  'GRAPHQL_OPERATION',
  'JOURNEY',
  'JOURNEY_STEP',
  /** A frame that wraps routes and is inherited by the routes beneath it. */
  'LAYOUT',
  /** One source file, as an importable unit. */
  'MODULE',
  'PACKAGE',
  'PERMISSION',
  'QUEUE',
  /** The scan root: the repository the snapshot was taken from. */
  'REPOSITORY',
  'ROLE',
  'ROUTE',
  'ROUTE_GROUP',
  /** The server-side handler behind a URL, as distinct from the URL itself. */
  'ROUTE_HANDLER',
  'RPC_PROCEDURE',
  'SCHEDULE',
  /** A declared shape: a validator, a type contract, a table definition. */
  'SCHEMA',
  /** What a route renders: the page a person actually looks at. */
  'SCREEN',
  /** One of the states a screen can be in — loading, empty, error, ready. */
  'SCREEN_STATE',
  'SERVER_ACTION',
  'SERVICE',
  'SHARED_COMPONENT',
  'SYSTEM',
  /** A test, as the thing that evidences a claim rather than as source. */
  'TEST',
  /** A named reshaping of data on its way between two places. */
  'TRANSFORMATION',
  /**
   * Something the source reaches for that could not be followed.
   *
   * This family is the reason `UNKNOWN` never has to mean absent. A dynamic
   * destination gets a node carrying the literal that was actually written, so
   * the reference stays on screen as an open question instead of vanishing and
   * leaving the graph looking more complete than the analysis was.
   */
  'UNRESOLVED_TARGET',
  'VALIDATION',
  /** Something a person can see or press on a screen. */
  'VISIBLE_ELEMENT',
  'WEBHOOK',
  'WORKSPACE_PACKAGE',
] as const satisfies readonly SystemSubjectType[];

export type SystemRelationshipType =
  | 'AFFECTS'
  | 'AUTHENTICATES_WITH'
  | 'AUTHORIZES'
  | 'CALLS'
  | 'CATCHES'
  | 'CONDITIONALLY_DISPLAYS'
  | 'CONSUMES'
  | 'CONTAINS'
  | 'DECLARES'
  | 'DELETES'
  | 'DEPENDS_ON'
  | 'DISPLAYS'
  | 'EMITS'
  | 'ENFORCES'
  | 'EVIDENCED_BY'
  | 'EXPORTS'
  | 'FALLS_BACK'
  | 'HANDLES'
  | 'IMPLEMENTS'
  | 'IMPORTS'
  | 'INHERITS'
  | 'INVOKES'
  | 'NAVIGATES'
  | 'PROVES'
  | 'PUBLISHES'
  | 'READS'
  | 'RECEIVES_WEBHOOK'
  | 'REDIRECTS'
  | 'RENDERS'
  | 'RETRIES'
  | 'SATISFIES'
  | 'SCHEDULES'
  | 'SENDS_WEBHOOK'
  | 'STORES_IN'
  | 'SUBMITS'
  | 'TESTED_BY'
  | 'TESTS'
  | 'TRANSFERS_TO'
  | 'TRANSFORMS'
  | 'TRIGGERS'
  | 'UNRESOLVED_REFERENCE_TO'
  | 'USES'
  | 'VALIDATES'
  | 'WRITES';

/**
 * Relationship names.
 *
 * One name per meaning. The rule reads as an obvious one and is the easiest in
 * the model to break: a new extractor needs an edge, the closest existing name
 * is not quite right, and a near-synonym gets added beside it. Two names for
 * one meaning split every count and every filter that uses them, and a reader
 * has no way to know they have seen only half of something.
 *
 * Where a name genuinely covers two meanings it is split rather than
 * overloaded — see `RETIRED_RELATIONSHIP_TYPES` for the one split so far.
 */
export const SYSTEM_RELATIONSHIP_TYPES = [
  'AFFECTS',
  'AUTHENTICATES_WITH',
  'AUTHORIZES',
  'CALLS',
  /** Handles a failure that has already happened. */
  'CATCHES',
  /** Shown or done only when a condition holds. */
  'CONDITIONALLY_DISPLAYS',
  'CONSUMES',
  'CONTAINS',
  'DECLARES',
  'DELETES',
  'DEPENDS_ON',
  /** Puts something on the screen for a person to read. */
  'DISPLAYS',
  /** Sends out an event or a message. */
  'EMITS',
  'ENFORCES',
  /** Backed by a recorded artefact: a test run, an audit, an observation. */
  'EVIDENCED_BY',
  /** Makes a symbol available to other modules. */
  'EXPORTS',
  /** Substitutes something else when the first choice is unavailable. */
  'FALLS_BACK',
  /** Answers a request at this address. */
  'HANDLES',
  'IMPLEMENTS',
  'IMPORTS',
  /** Receives behaviour from an enclosing frame, such as a nested layout. */
  'INHERITS',
  /** Runs a named server-side operation, such as a server action. */
  'INVOKES',
  /**
   * A transition the person chooses: a link they click, or a push the code
   * makes on their behalf while they are the one driving.
   */
  'NAVIGATES',
  'PROVES',
  'PUBLISHES',
  'READS',
  'RECEIVES_WEBHOOK',
  /** A transition that happens to the person rather than one they choose. */
  'REDIRECTS',
  'RENDERS',
  /** Tries the same thing again after a failure. */
  'RETRIES',
  'SATISFIES',
  'SCHEDULES',
  'SENDS_WEBHOOK',
  'STORES_IN',
  /** Sends collected input somewhere, such as a form to its action. */
  'SUBMITS',
  /** Covered by a test, read from the test rather than claimed by the code. */
  'TESTED_BY',
  'TESTS',
  'TRANSFERS_TO',
  /** Reshapes data on its way between two places. */
  'TRANSFORMS',
  'TRIGGERS',
  /**
   * The source reaches for something that could not be followed.
   *
   * Always carries the literal that was written and never a target, so the
   * open question survives into the interface instead of the edge disappearing.
   */
  'UNRESOLVED_REFERENCE_TO',
  'USES',
  'VALIDATES',
  'WRITES',
] as const satisfies readonly SystemRelationshipType[];

/**
 * Names that were once written into stored models and are no longer live.
 *
 * `ROUTES_TO` meant four things at once: a link a person clicks, a push the
 * code performs, a redirect that happens to them, and a framework binding
 * between a layout and a route. A builder can hold those apart from context; a
 * non-coder reading "routes to" cannot, and the difference between choosing to
 * go somewhere and being sent there is exactly what they came to find out.
 *
 * The name is therefore split rather than kept as a synonym beside its
 * replacements. Stored edges migrate on read through
 * `migrateRelationshipType`, so an old snapshot resolves into the current
 * vocabulary deterministically instead of failing — or, worse, surfacing a
 * name that nothing downstream has a branch for.
 */
export const RETIRED_RELATIONSHIP_TYPES: Readonly<Record<string, string>> = {
  ROUTES_TO: 'NAVIGATES or REDIRECTS, decided by the recorded mechanism',
};

/** Mechanisms that describe a transition the person did not choose. */
const REDIRECT_MECHANISMS: readonly string[] = [
  'LOCATION_ASSIGNMENT',
  'PERMANENT_REDIRECT',
  'REDIRECT',
  'RESPONSE_REDIRECT',
  'ROUTER_REPLACE',
];

/**
 * Reads a possibly-retired relationship name in the current vocabulary.
 *
 * Total and deterministic: every input resolves to a live name, and the same
 * input always resolves to the same one. A migration that could fail to decide
 * would leave a stored edge carrying a name no projection handles, which is
 * precisely the silent drop this function exists to prevent.
 *
 * An undecidable `ROUTES_TO` reads as `NAVIGATES` rather than `REDIRECTS`,
 * because a link is the overwhelmingly common case and because calling a link
 * a redirect tells the reader something happened to them that did not.
 */
export function migrateRelationshipType(
  storedType: string,
  detail: Readonly<Record<string, unknown>> | undefined,
): SystemRelationshipType {
  if (storedType !== 'ROUTES_TO') return storedType as SystemRelationshipType;

  const mechanism = detail?.mechanism;

  return typeof mechanism === 'string' && REDIRECT_MECHANISMS.includes(mechanism.toUpperCase())
    ? 'REDIRECTS'
    : 'NAVIGATES';
}

/** Whether a name belongs to the live vocabulary. */
export function isSystemSubjectType(value: string): value is SystemSubjectType {
  return (SYSTEM_SUBJECT_TYPES as readonly string[]).includes(value);
}

export function isSystemRelationshipType(value: string): value is SystemRelationshipType {
  return (SYSTEM_RELATIONSHIP_TYPES as readonly string[]).includes(value);
}
