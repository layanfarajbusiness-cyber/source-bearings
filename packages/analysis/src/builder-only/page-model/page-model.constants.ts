/**
 * The named reasons a page, or part of one, could not be established, and the
 * bounds that produce some of them.
 *
 * A leaf module on purpose. These codes are needed by the style resolver, the
 * property resolver and the JSX walk, and every one of those is also needed by
 * whatever builds the extraction request — so holding the codes beside the
 * request type made a cycle out of what is really a shared vocabulary. A
 * vocabulary depends on nothing.
 *
 * Codes rather than sentences because they are compared between snapshots and
 * counted in coverage. The sentence a builder reads is composed in the
 * interface from the code, so rewording the prose never silently changes what
 * is being counted.
 *
 * The extractor's own identity lives here for the same reason: a stored page
 * records which extractor built it, so the version is read by the evidence
 * writer, the store and the resume check alike.
 */
export const PAGE_MODEL_EXTRACTOR_ID = 'builder-only/static-page-model';
/**
 * 2.0.0 composes a route's layouts, templates and page as one nested tree
 * rather than sibling roots. A 1.x model is a different reading of the same
 * commit and must never be presented as a 2.x one.
 */
export const PAGE_MODEL_EXTRACTOR_VERSION = '2.0.0';

export const PAGE_LIMITATIONS = {
  PAGE_FILE_NOT_IN_SNAPSHOT: 'PAGE_FILE_NOT_IN_SNAPSHOT',
  PAGE_FILE_DID_NOT_PARSE: 'PAGE_FILE_DID_NOT_PARSE',
  FILE_DID_NOT_PARSE: 'FILE_DID_NOT_PARSE',
  NO_DEFAULT_EXPORT_COMPONENT: 'NO_DEFAULT_EXPORT_COMPONENT',
  COMPONENT_NOT_RESOLVED: 'COMPONENT_NOT_RESOLVED',
  /** A component draws more than one mutually exclusive view; each is a state. */
  MULTIPLE_RETURN_BRANCHES: 'MULTIPLE_RETURN_BRANCHES',
  BRANCH_LIMIT_REACHED: 'BRANCH_LIMIT_REACHED',
  STATIC_REPETITION_TRUNCATED: 'STATIC_REPETITION_TRUNCATED',
  /** A breakpoint width taken from the framework's default scale, not the repo's config. */
  RESPONSIVE_BREAKPOINT_ASSUMED: 'RESPONSIVE_BREAKPOINT_ASSUMED',
  /** This page's styling expresses no width-conditional rule this reader could find. */
  RESPONSIVE_VARIANTS_NOT_ESTABLISHED: 'RESPONSIVE_VARIANTS_NOT_ESTABLISHED',
  /** This page's styling expresses no theme-conditional rule this reader could find. */
  THEME_VARIANTS_NOT_ESTABLISHED: 'THEME_VARIANTS_NOT_ESTABLISHED',
  COMPONENT_RECURSION_STOPPED: 'COMPONENT_RECURSION_STOPPED',
  COMPONENT_DEPTH_LIMIT_REACHED: 'COMPONENT_DEPTH_LIMIT_REACHED',
  DYNAMIC_ELEMENT_TAG: 'DYNAMIC_ELEMENT_TAG',
  DYNAMIC_CLASS_NOT_RESOLVED: 'DYNAMIC_CLASS_NOT_RESOLVED',
  SPREAD_PROPERTIES_NOT_RESOLVED: 'SPREAD_PROPERTIES_NOT_RESOLVED',
  PROPERTY_NOT_STATICALLY_RESOLVABLE: 'PROPERTY_NOT_STATICALLY_RESOLVABLE',
  NON_VISUAL_ELEMENT_SKIPPED: 'NON_VISUAL_ELEMENT_SKIPPED',
  UNMAPPED_HTML_ELEMENT: 'UNMAPPED_HTML_ELEMENT',
  DYNAMIC_TEXT_CONTENT: 'DYNAMIC_TEXT_CONTENT',
  NAVIGATION_TARGET_NOT_RESOLVED: 'NAVIGATION_TARGET_NOT_RESOLVED',
  ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE: 'ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE',
  /** JSX nested past the walk's depth bound; the rest of that branch is not drawn. */
  JSX_NESTING_LIMIT_REACHED: 'JSX_NESTING_LIMIT_REACHED',
  /** An element's class list was longer than the bound; the rest was not read. */
  CLASS_LIST_TRUNCATED: 'CLASS_LIST_TRUNCATED',
  /** A `var()` no stylesheet in the snapshot declares; the declaration is left unapplied. */
  CSS_VARIABLE_NOT_RESOLVED: 'CSS_VARIABLE_NOT_RESOLVED',
  /** A package component no semantics adapter describes; drawn as a bounded box. */
  PACKAGE_COMPONENT_OPAQUE: 'PACKAGE_COMPONENT_OPAQUE',
  /** A layout or template never renders `children`; the rest of the route is appended to it. */
  ROUTE_SLOT_NOT_RENDERED: 'ROUTE_SLOT_NOT_RENDERED',
  /** A layout renders `children` more than once; the route is drawn at the first. */
  ROUTE_SLOT_RENDERED_MORE_THAN_ONCE: 'ROUTE_SLOT_RENDERED_MORE_THAN_ONCE',
} as const;

/** How deep component inlining goes before it stops and says so. */
export const MAX_COMPONENT_DEPTH = 12;

/**
 * How many mutually exclusive views one component may contribute.
 *
 * A component with a dozen independent guards can express more arrangements
 * than anyone can read, and expanding all of them would turn a state selector
 * into a combinatorial list. The cap keeps the selector meaningful; exceeding
 * it is reported as a limitation rather than absorbed.
 */
export const MAX_COMPONENT_BRANCHES = 12;
