/**
 * The Experience Model contract, version 1.0.0.
 *
 * Screens, the states they can be found in, what a person can do on them, and
 * where each of those things leads. It is the shape the Journeys destination
 * reads, and like the Application Knowledge Graph beside it, it is a
 * projection rather than a second model: every screen carries the canonical
 * route subject id, every interaction the canonical relationship or the page
 * action that evidenced it, and every claim the evidence that proves it.
 *
 * Three rules run through every type here, each written because the opposite
 * reads as a fact about the application rather than about the analysis:
 *
 * - **A resolved target and an unresolved one are different answers.** A
 *   destination is either a canonical subject, a literal the resolver could
 *   not follow, a set of candidates, or an external boundary. It is never a
 *   guess dressed as a resolution, and a control whose destination could not
 *   be established stays visible with its destination marked unknown.
 * - **A branch is not a state until the source establishes a different
 *   screen.** Conditional rendering produces a state only where the page
 *   reconstruction proved a different region is drawn; a boolean read in a
 *   template does not become a UX state.
 * - **A transition the source only implies is marked as implied.** Nothing
 *   here infers order from the order statements appear in a file.
 */
import type { EvidenceRef, ExperienceStateKind } from '../system';
import type { KnowledgeDerivationState, KnowledgeDomainCoverage } from './knowledge.types';

export const EXPERIENCE_MODEL_VERSION = '1.0.0';

/* ------------------------------------------------------------------- states */

/**
 * The normalized state families, re-exported from their one definition.
 *
 * Declared in the system contract rather than here: the experience vocabulary
 * predates Builder Only, and a second union over the same concept would drift
 * the moment either gained a member.
 */
export type { ExperienceStateKind };

export const EXPERIENCE_STATE_KINDS = [
  'DEFAULT',
  'LOADING',
  'PENDING',
  'SUCCESS',
  'EMPTY',
  'POPULATED',
  'ERROR',
  'VALIDATION_ERROR',
  'PERMISSION_DENIED',
  'UNAUTHENTICATED',
  'NOT_FOUND',
  'MODAL_OPEN',
  'DRAWER_OPEN',
  'MENU_OPEN',
  'SELECTED',
  'UNSELECTED',
  'ENABLED',
  'DISABLED',
  'FEATURE_ENABLED',
  'FEATURE_DISABLED',
  'CUSTOM',
  'UNKNOWN',
] as const satisfies readonly ExperienceStateKind[];

/** Where the evidence for a state came from. */
export type ExperienceStateSource =
  /** The route renders this when nothing else applies. */
  | 'ROUTE_DEFAULT'
  /** A framework state file: App Router `loading`, `error`, `not-found`. */
  | 'FRAMEWORK_CONVENTION'
  /** A branch in the reconstructed page that draws a different region. */
  | 'PAGE_BRANCH'
  /** A control on the screen opens or closes it. */
  | 'CONTROL_TOGGLED'
  /** An access check the route is bound to. */
  | 'ACCESS_CHECK';

export interface ExperienceScreenStateDto {
  readonly id: string;
  readonly screenId: string;
  readonly kind: ExperienceStateKind;
  readonly humanName: string;
  readonly source: ExperienceStateSource;
  /**
   * The branch expression as written, where there is one.
   *
   * Source text. Withheld from a reader with no entitlement to see source,
   * which is why the summary beside it has to stand on its own.
   */
  readonly condition?: string;
  /**
   * True when this state is the arm taken while `condition` is false.
   *
   * Carried rather than folded into the condition text because both arms
   * record the same expression, and anything binding a control to a branch by
   * the identifier it mentions needs to know which arm it is looking at.
   * Absent where the state is not one arm of a choice.
   */
  readonly conditionNegated?: boolean;
  /**
   * What that branch means, in words.
   *
   * Source-free by construction rather than by redaction: it never embeds the
   * expression, so it can be shown to every reader. It is also the weaker of
   * the two readings — it comes from classifying how the expression is worded
   * — and a reader entitled to the expression should check it against one.
   */
  readonly conditionSummary?: string;
  /** The framework convention that proves it, e.g. `loading`. */
  readonly convention?: string;
  /** Page nodes drawn only in this state. Empty means the whole screen. */
  readonly nodeIds: readonly string[];
  /** Interactions available while the screen is in this state. */
  readonly interactionIds: readonly string[];
  /** Other states of the same screen this one is exclusive with. */
  readonly siblingStateIds: readonly string[];
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------- interactions */

/** What kind of thing a person does. */
export type ExperienceInteractionKind =
  | 'NAVIGATE'
  | 'SUBMIT'
  | 'SERVER_ACTION'
  | 'HANDLER'
  | 'REDIRECT'
  | 'OPEN_STATE'
  | 'CLOSE_STATE'
  | 'SELECT'
  | 'RETRY'
  | 'CANCEL'
  | 'PAGINATE'
  | 'EXTERNAL'
  | 'UNKNOWN';

export const EXPERIENCE_INTERACTION_KINDS = [
  'NAVIGATE',
  'SUBMIT',
  'SERVER_ACTION',
  'HANDLER',
  'REDIRECT',
  'OPEN_STATE',
  'CLOSE_STATE',
  'SELECT',
  'RETRY',
  'CANCEL',
  'PAGINATE',
  'EXTERNAL',
  'UNKNOWN',
] as const satisfies readonly ExperienceInteractionKind[];

/** The browser event, where the source names one. */
export type ExperienceEventType =
  | 'CLICK'
  | 'SUBMIT'
  | 'CHANGE'
  | 'NAVIGATION'
  | 'AUTOMATIC'
  | 'UNSPECIFIED';

/**
 * How well a destination is established.
 *
 * `CANDIDATES` is the honest answer where a literal matched more than one
 * route — a link to `/docs/intro` under both `/docs/[slug]` and a static
 * `/docs/intro` — and picking one would be a guess presented as a fact.
 */
export type ExperienceTargetKind =
  | 'INTERNAL_SCREEN'
  | 'SAME_SCREEN_STATE'
  | 'HANDLER'
  | 'EXTERNAL'
  | 'CANDIDATES'
  | 'UNKNOWN'
  | 'BROKEN';

export interface ExperienceInteractionDto {
  readonly id: string;
  readonly screenId: string;
  /** The page node the control was read from, where there is one. */
  readonly nodeId?: string;
  /** The canonical component subject the control was read from. */
  readonly subjectId?: string;
  /** The canonical relationship that evidenced the binding. */
  readonly relationshipId?: string;
  /** The evidenced label. Never invented from an icon or a class name. */
  readonly label: string;
  readonly kind: ExperienceInteractionKind;
  readonly eventType: ExperienceEventType;
  readonly targetKind: ExperienceTargetKind;
  /** The screen reached, when the destination resolved to one. */
  readonly targetScreenId?: string;
  /** The state reached, when the destination is on this screen. */
  readonly targetStateId?: string;
  /** A resolved non-screen subject: a handler, an endpoint, a queue. */
  readonly targetSubjectId?: string;
  /** Every screen a literal matched, when more than one did. */
  readonly candidateScreenIds: readonly string[];
  /** What the resolver was reaching for when it could not follow it. */
  readonly unresolvedTarget?: string;
  /** The state the screen must be in for this control to be present. */
  readonly requiredStateId?: string;
  readonly condition?: string;
  /** True when the evidenced reach leaves the user's session. */
  readonly asynchronous: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* -------------------------------------------------------------- transitions */

/**
 * A movement from one state to another.
 *
 * `runtimeRequired` is the load-bearing flag. A submit that leads to a
 * pending state and then to a success state is three source facts and one
 * runtime promise; marking the promise is what stops a storyboard reading as
 * a recording of the application working.
 */
export interface ExperienceStateTransitionDto {
  readonly id: string;
  readonly fromStateId: string;
  /** Absent when the target state could not be established. Never guessed. */
  readonly toStateId?: string;
  /** The interaction that triggers it, where one does. */
  readonly interactionId?: string;
  /** The screen reached, when the transition leaves this screen. */
  readonly toScreenId?: string;
  readonly condition?: string;
  readonly conditionSummary?: string;
  readonly sameScreen: boolean;
  readonly runtimeRequired: boolean;
  readonly asynchronous: boolean;
  readonly unresolvedTarget?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------------ screens */

export interface ExperienceScreenDto {
  readonly id: string;
  /** The canonical route subject. The screen never replaces it. */
  readonly routeSubjectId: string;
  readonly humanName: string;
  /** The URL pattern as the framework states it. Never a capability label. */
  readonly routePattern?: string;
  readonly applicationSubjectId?: string;
  readonly applicationName?: string;
  readonly layoutSubjectId?: string;
  readonly dynamic: boolean;
  /**
   * Access checks the route is bound to.
   *
   * A non-empty list means a check was evidenced. An empty list never means
   * the screen is open; it means nothing was found, which the limitations say.
   */
  readonly accessSubjectIds: readonly string[];
  /** True when a page was reconstructed for this route. */
  readonly reconstructed: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------- entries, ends, declared */

/** Why a screen is treated as somewhere a person can start. */
export type ExperienceEntryReason =
  | 'ROOT_ROUTE'
  | 'NO_INBOUND_NAVIGATION'
  | 'EXTERNAL_INBOUND';

export interface ExperienceEntryPointDto {
  readonly screenId: string;
  readonly reason: ExperienceEntryReason;
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes: readonly string[];
}

/** Why a path stops here. */
export type ExperienceTerminalReason =
  | 'NO_OUTGOING_INTERACTIONS'
  | 'SUCCESS_STATE'
  | 'EXTERNAL_BOUNDARY'
  | 'ASYNCHRONOUS_BOUNDARY'
  | 'UNRESOLVED_TARGET'
  | 'BROKEN_TARGET';

export interface ExperienceTerminalDto {
  readonly screenId: string;
  readonly stateId?: string;
  readonly reason: ExperienceTerminalReason;
  readonly limitationCodes: readonly string[];
}

/**
 * A journey somebody wrote down, as opposed to one the source proves.
 *
 * Kept in its own list rather than merged into the extracted paths, because a
 * declaration is a statement of intent and the whole product rests on the
 * reader being able to tell the two apart.
 */
export interface ExperienceDeclaredJourneyDto {
  readonly id: string;
  readonly humanName: string;
  readonly actor: string;
  readonly outcome?: string;
  readonly steps: readonly {
    readonly id: string;
    readonly order: number;
    readonly humanName: string;
    readonly routeSubjectId?: string;
    /** The screen this step names, when the route resolved to one. */
    readonly screenId?: string;
    readonly asynchronous: boolean;
    readonly derivation: KnowledgeDerivationState;
    readonly gapReason?: string;
  }[];
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------------- model */

/**
 * What the model could not reach, stated rather than implied.
 *
 * Truncation is reported per kind so an interface can say which limit it hit.
 * A silent cutoff would make a bounded answer look like a complete one, which
 * is the one thing a bounded answer must never do.
 */
export interface ExperienceTruncationDto {
  readonly screensTruncated: boolean;
  readonly interactionsTruncated: boolean;
  readonly transitionsTruncated: boolean;
  /** The caps that were in force, so a reader can see what was applied. */
  readonly screenLimit: number;
  readonly interactionLimit: number;
  readonly transitionLimit: number;
}

export interface ExperienceModelDto {
  readonly version: typeof EXPERIENCE_MODEL_VERSION;
  readonly projectId: string;
  /** Absent when no snapshot has been captured. Never faked to zero-state. */
  readonly snapshotId?: string;
  readonly screens: readonly ExperienceScreenDto[];
  readonly states: readonly ExperienceScreenStateDto[];
  readonly interactions: readonly ExperienceInteractionDto[];
  readonly transitions: readonly ExperienceStateTransitionDto[];
  readonly entryPoints: readonly ExperienceEntryPointDto[];
  readonly terminals: readonly ExperienceTerminalDto[];
  readonly declaredJourneys: readonly ExperienceDeclaredJourneyDto[];
  /**
   * Per-domain coverage, carried on the model rather than fetched beside it.
   *
   * Every count the Journeys destination shows is read against this before it
   * exists, and a second read to get it would be a second chance for the two
   * to disagree — a page reporting counts from one snapshot against coverage
   * from another is worse than a page with no counts at all.
   */
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly truncation: ExperienceTruncationDto;
  readonly limitationCodes: readonly string[];
}
