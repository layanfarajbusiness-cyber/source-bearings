/**
 * The safe page representation, version 1.0.0.
 *
 * Page View shows a builder what a route looks like. The obvious way to build
 * that — import the repository's component and render it — is the one thing
 * Procli must never do: it would execute arbitrary customer code inside the
 * platform, and it would turn an analysis product into a runtime.
 *
 * So the extractor produces this instead. A `StaticPageModel` is inert data.
 * Every node is one of sixteen primitives the Procli renderer knows how to
 * draw, text is a string the renderer escapes, styling is a token list, and an
 * asset is a reference the renderer resolves through its own proxy. There is
 * deliberately no field that can carry a component, a constructor, a handler,
 * a raw HTML string or a source fragment to evaluate — a shape that cannot
 * express executable content cannot be tricked into carrying it.
 *
 * The second rule is that nothing is drawn without provenance. `evidence` is
 * required on every node, so a builder can always ask "why do you think this
 * is here?" and get a file and a line rather than an assertion. Where the
 * source could not be resolved the node is `UNKNOWN` and stays visible;
 * silently dropping what the extractor could not understand would make a page
 * look complete precisely where it is least trustworthy.
 */
import type { EvidenceRef } from '../system';
import type { KnowledgeDerivationState } from './knowledge.types';

export const STATIC_PAGE_MODEL_VERSION = '1.0.0';

/**
 * The closed set of things the renderer can draw.
 *
 * `COMPONENT` is a bounded box for a component whose internals are known by
 * name but not reconstructable — a third-party chart, say. `UNKNOWN` is a
 * region the extractor could not resolve at all. Both are rendered, labelled,
 * and never mistaken for the real thing.
 */
export type StaticPageNodeKind =
  | 'PAGE'
  | 'LAYOUT'
  | 'REGION'
  | 'TEXT'
  | 'HEADING'
  | 'LINK'
  | 'BUTTON'
  | 'FORM'
  | 'FIELD'
  | 'IMAGE'
  | 'ICON'
  | 'LIST'
  | 'TABLE'
  | 'DIALOG'
  | 'COMPONENT'
  | 'UNKNOWN';

export const STATIC_PAGE_NODE_KINDS = [
  'PAGE',
  'LAYOUT',
  'REGION',
  'TEXT',
  'HEADING',
  'LINK',
  'BUTTON',
  'FORM',
  'FIELD',
  'IMAGE',
  'ICON',
  'LIST',
  'TABLE',
  'DIALOG',
  'COMPONENT',
  'UNKNOWN',
] as const satisfies readonly StaticPageNodeKind[];

/**
 * One resolved styling declaration, with where it came from.
 *
 * Styles are tokens rather than a CSS string so the renderer applies an
 * allowlisted property to an allowlisted value. `source` says which mechanism
 * produced it, because "the button is blue" is a different claim depending on
 * whether it came from an inline style or from a Tailwind class the resolver
 * had to guess at.
 */
export interface StaticStyleToken {
  readonly property: string;
  readonly value: string;
  readonly source: 'INLINE' | 'CSS_MODULE' | 'GLOBAL_CSS' | 'UTILITY_CLASS' | 'THEME_TOKEN';
  readonly derivation: KnowledgeDerivationState;
  readonly evidence?: EvidenceRef;
  /** The utility class this declaration was expanded from (`p-4`). */
  readonly utilityClass?: string;
  /**
   * Which definition produced an expanded or substituted value: the
   * framework's default scale, the project's config, an arbitrary value
   * written in the class, a `@theme` custom property, or a `var()` resolved
   * from the stylesheets.
   */
  readonly origin?:
    | 'TAILWIND_STANDARD'
    | 'TAILWIND_CONFIG'
    | 'TAILWIND_ARBITRARY'
    | 'TAILWIND_THEME_CSS'
    | 'CSS_VARIABLE';
  /** The value as written, before custom properties were substituted. */
  readonly authoredValue?: string;
  /**
   * The viewport variant this declaration is conditional on, if any.
   *
   * Absent means unconditional. A token that applies only above a breakpoint
   * has to say so rather than be applied everywhere: a media-query rule
   * flattened into the base style makes the desktop page and the phone page
   * look identical, which is a claim about the application nobody made.
   */
  readonly viewportId?: string;
  /** The theme this declaration is conditional on, if any. Absent means all themes. */
  readonly theme?: string;
}

/** Literal text, or a named stand-in for content only runtime can supply. */
export interface StaticTextContent {
  /** Present only when the source proves the literal string. */
  readonly literal?: string;
  /**
   * What the runtime would put here, in words — "Project rows from the
   * `projects` query". Present instead of a literal, never alongside it.
   * Procli does not invent plausible customer data to fill a page out.
   */
  readonly dynamicDescription?: string;
  readonly derivation: KnowledgeDerivationState;
}

/** A repository asset, by path. The renderer resolves it; the model never inlines it. */
export interface StaticAssetRef {
  readonly path: string;
  readonly kind: 'IMAGE' | 'ICON' | 'FONT' | 'OTHER';
  readonly alt?: string;
  readonly derivation: KnowledgeDerivationState;
}

/**
 * Something the user can do here, and where the evidence says it goes.
 *
 * `targetRouteSubjectId` is set only when the destination resolved to a real
 * route subject. When it did not, `unresolvedTarget` carries the literal, and
 * the interface shows a broken destination rather than a working-looking link.
 */
export interface StaticPageAction {
  readonly id: string;
  readonly kind: 'NAVIGATE' | 'SUBMIT' | 'SERVER_ACTION' | 'HANDLER' | 'EXTERNAL' | 'UNKNOWN';
  readonly label: string;
  /**
   * The DOM event the binding is attached to, as the source names it —
   * `click`, `submit`, `change`, `navigation`.
   *
   * Carried because "the user clicks this" and "the user changes this" are
   * different sentences in a journey, and the attribute name is the only place
   * the source says which. Absent where the binding names no event.
   */
  readonly event?: string;
  readonly targetRouteSubjectId?: string;
  readonly targetSubjectId?: string;
  readonly unresolvedTarget?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/**
 * A branch of the page the source proves exists.
 *
 * `condition` is the expression as written; `conditionSummary` is that
 * expression in plain language. Both are kept: the summary is what a
 * non-coder reads, the expression is what stops the summary being trusted
 * further than it should be.
 */
export interface StaticPageState {
  readonly id: string;
  readonly kind:
    | 'DEFAULT'
    | 'LOADING'
    | 'EMPTY'
    | 'POPULATED'
    | 'VALIDATION_ERROR'
    | 'REQUEST_ERROR'
    | 'PERMISSION_DENIED'
    | 'SUCCESS'
    | 'NOT_FOUND'
    | 'VARIANT';
  readonly label: string;
  readonly condition?: string;
  /**
   * True when this state is the arm taken while `condition` is *false*.
   *
   * Both arms of a choice record the same expression, because that is what the
   * source wrote once. Without this flag the two are indistinguishable, and
   * anything matching a control to a branch by the identifier it mentions —
   * `setPanelOpen(true)` to the branch on `panelOpen` — has a fifty per cent
   * chance of binding "open" to the arm where the thing is closed.
   */
  readonly conditionNegated?: boolean;
  readonly conditionSummary?: string;
  /** Nodes shown only in this state. Mutually exclusive states never combine. */
  readonly nodeIds: readonly string[];
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface StaticPageNode {
  readonly id: string;
  readonly kind: StaticPageNodeKind;
  /** The component or element name as written, for the inspector. */
  readonly sourceName?: string;
  /** Plain-language label shown on the node itself. */
  readonly label?: string;
  readonly text?: StaticTextContent;
  readonly asset?: StaticAssetRef;
  readonly styles: readonly StaticStyleToken[];
  /**
   * Statically resolvable properties, as strings. Values are stringified on
   * purpose: a property bag that can hold arbitrary structures is a property
   * bag that can hold a function.
   */
  readonly properties?: Readonly<Record<string, string>>;
  readonly actionIds: readonly string[];
  /** States this node belongs to. Empty means it is present in every state. */
  readonly stateIds: readonly string[];
  readonly children: readonly StaticPageNode[];
  readonly derivation: KnowledgeDerivationState;
  /** Required. Nothing is drawn that cannot say where it came from. */
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
  /** Why this region could not be reconstructed. Set on UNKNOWN and COMPONENT. */
  readonly unknownReason?: string;
  /**
   * Structural wrappers this node sits inside that draw nothing themselves —
   * a context provider, a fragment, a library root — outermost first.
   *
   * Page View draws through them; X-ray lists them, with how sure the
   * transparency is. Carried on the node rather than as a node so the page's
   * layout is the application's, not the component tree's.
   */
  readonly wrappers?: readonly StaticWrapperRef[];
}

export type StaticWrapperRole =
  | 'FRAGMENT'
  | 'STRICT_MODE'
  | 'SUSPENSE'
  | 'CONTEXT_PROVIDER'
  | 'LIBRARY_PROVIDER'
  | 'PRIMITIVE_ROOT'
  | 'PORTAL'
  | 'SLOT';

export interface StaticWrapperRef {
  readonly role: StaticWrapperRole;
  /** The tag as written. Redacted for readers who may not see source. */
  readonly name: string;
  readonly confidence: 'PROVEN_TRANSPARENT' | 'KNOWN_LIBRARY_TRANSPARENT' | 'INFERRED_TRANSPARENT';
  readonly evidence: EvidenceRef;
}

/**
 * A viewport the source expresses a distinct layout for.
 *
 * `derivation` matters here more than it looks. A width read out of a
 * `@media (min-width: 768px)` rule is resolved; a width inferred from a
 * utility-class prefix such as `md:` is the framework's default scale, which
 * the repository may have redefined in a config this pipeline will not run.
 * Both are useful; only one is a fact.
 */
export interface StaticViewportVariant {
  readonly id: string;
  readonly label: string;
  readonly minWidth?: number;
  readonly maxWidth?: number;
  readonly derivation: KnowledgeDerivationState;
  readonly limitationCodes?: readonly string[];
}

/** A theme the source expresses distinct styling for. */
export interface StaticThemeVariant {
  readonly id: string;
  readonly label: string;
  readonly derivation: KnowledgeDerivationState;
}

export interface StaticPageModel {
  readonly version: typeof STATIC_PAGE_MODEL_VERSION;
  readonly routeSubjectId: string;
  readonly snapshotId?: string;
  /** How well the page as a whole is established. */
  readonly derivation: KnowledgeDerivationState;
  /** Ordered outermost-first: the layout chain, then the page. */
  readonly roots: readonly StaticPageNode[];
  readonly states: readonly StaticPageState[];
  readonly actions?: readonly StaticPageAction[];
  readonly viewports?: readonly StaticViewportVariant[];
  readonly themeVariants?: readonly StaticThemeVariant[];
  /** What could not be established for this page. Never implied by silence. */
  readonly limitations: readonly string[];
}

/* ----------------------------------------------------- serving a page model */

/**
 * A redacted window of source, pinned to the evidence it explains.
 *
 * `startLine`/`endLine` are the evidence's own range. `excerptStartLine` is
 * where the stored text begins, which is at or above it, because a reader
 * needs the lines around a range to understand it — keeping both lets a viewer
 * number the lines correctly and still highlight the range that matters.
 *
 * It lives in the contract rather than in the store because it is a wire
 * payload: the web app receives it, and a type the web app reads cannot live
 * in a package the web app is not allowed to depend on.
 */
export interface PageSourceExcerpt {
  readonly evidenceId: string;
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  /** The first line of `text`. Never greater than `startLine`. */
  readonly excerptStartLine: number;
  /**
   * The redacted text, or absent when it could not be made safe.
   *
   * Absent is a real state with its own limitation code. An excerpt withheld
   * for key material must not arrive as an empty string, which reads as a
   * blank file rather than as a deliberate refusal.
   */
  readonly text?: string;
  readonly language?: string;
  readonly limitationCodes: readonly string[];
}

/**
 * One reconstructed page as served, after role projection.
 *
 * `excerpts` is empty for a reader who may not see source. The model itself is
 * always complete: redaction removes provenance, never structure, because a
 * page stripped of its nodes would render as an application with nothing in
 * it — a lie about the system caused by a rule about permissions.
 */
export interface PageModelView {
  readonly routeSubjectId: string;
  readonly snapshotId: string;
  readonly model: StaticPageModel;
  readonly excerpts: readonly PageSourceExcerpt[];
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly extractedAt: string;
}

/**
 * How far a route's page was reconstructed, as three outcomes.
 *
 * Success and failure are not enough: a page with one opaque chart and a page
 * whose file would not parse are both "not complete" and need opposite
 * treatment on screen. The status says whether there is a page to draw; the
 * reason, carried separately, says why it is not the whole page.
 */
export const PAGE_RECONSTRUCTION_STATUSES = ['RECONSTRUCTED', 'PARTIAL', 'UNAVAILABLE'] as const;
export type PageReconstructionStatus = (typeof PAGE_RECONSTRUCTION_STATUSES)[number];

export const PAGE_RECONSTRUCTION_REASONS = [
  // RECONSTRUCTED
  'COMPLETE',
  // PARTIAL — a page is drawn, some of it is not established.
  'COMPONENT_UNRESOLVED',
  'PACKAGE_COMPONENT_OPAQUE',
  'DYNAMIC_CONTENT',
  'STYLE_PARTIAL',
  'PARSE_FAILED',
  'UNSUPPORTED_SYNTAX',
  'DETAILS_UNRESOLVED',
  // UNAVAILABLE — nothing to draw.
  'NOT_RENDERABLE_ROUTE',
  'PAGE_FILE_MISSING',
  'NO_VISUAL_OUTPUT',
  'EXTRACTION_FAILED',
  'EXTRACTION_DEFERRED',
  'NOT_ATTEMPTED',
  'SNAPSHOT_MISSING',
] as const;
export type PageReconstructionReason = (typeof PAGE_RECONSTRUCTION_REASONS)[number];

/**
 * One route's reconstruction outcome, as the API returns it.
 *
 * Returned with status 200 for every route that exists, whether or not a page
 * was built. HTTP 404 is kept for a project or route that does not exist, so
 * the interface never has to guess what a missing page means from a status
 * code.
 */
export interface PageReconstructionResult {
  readonly routeSubjectId: string;
  readonly snapshotId: string;
  readonly status: PageReconstructionStatus;
  readonly reason: PageReconstructionReason;
  /** Safe classification codes only; never an exception message from customer source. */
  readonly limitationCodes: readonly string[];
  /** Whether another pass over the same commit could change the answer. */
  readonly retryable: boolean;
  /** The extractor that produced this outcome, when one ran. */
  readonly extractorVersion?: string;
  /** True when the outcome was recorded by an older extractor than the current one. */
  readonly legacyExtractor?: boolean;
  /** The page, when there is one to draw. */
  readonly page: PageModelView | null;
}
