/**
 * A limitation code, said in words, without losing the code.
 *
 * Extractors report what they could not establish as a code —
 * `COMPONENT_DEPTH_LIMIT_REACHED`, `DYNAMIC_TEXT_CONTENT`. A code is exactly
 * right for a support conversation and exactly wrong for the reader this
 * product is for, who reads it as an error they caused.
 *
 * So both are shown, and the order matters: the sentence first, the code
 * beside it. Dropping the code would make the interface unverifiable — a
 * reader who wants to check what Source Bearings means, or quote it in a bug report,
 * has nothing to quote. Dropping the sentence would make it unreadable.
 *
 * A code this table does not know still gets a sentence. It has to: new
 * extractors will produce codes this file has never seen, and the alternative
 * is a panel that renders an unexplained shout of capital letters at the exact
 * moment it is describing something that did not work. The honest generic
 * sentence says what is true of every limitation code — something was not
 * established, and this is its name.
 */

export interface LimitationReading {
  /** The code as the extractor emitted it, unchanged. */
  readonly code: string;
  /** What it means, in a sentence a non-coder can act on. */
  readonly sentence: string;
  /** Whether the sentence is this code's own, or the generic reading. */
  readonly recognised: boolean;
}

/**
 * The codes Builder Only produces today.
 *
 * Each sentence says what Source Bearings did, not what the application does. That
 * distinction is the whole point of the section these appear in: "this could
 * not be followed" is a fact about the analysis, and reading it as a fault in
 * the application would send somebody looking for a bug that is not there.
 */
const SENTENCES: Readonly<Record<string, string>> = {
  /* page files */
  PAGE_FILE_NOT_IN_SNAPSHOT:
    'The file that renders this route was not in the analysed commit, so the page was rebuilt without it.',
  PAGE_FILE_DID_NOT_PARSE:
    'Source Bearings could not read the file that renders this route, so nothing below it was reconstructed.',
  FILE_DID_NOT_PARSE: 'Source Bearings could not read one of the files this page is built from.',
  NO_DEFAULT_EXPORT_COMPONENT:
    'The route file does not export a component Source Bearings recognises, so there was nothing to draw from it.',

  /* components */
  COMPONENT_NOT_RESOLVED:
    'Source Bearings found where this component is used but could not follow it to a definition it can read.',
  COMPONENT_RECURSION_STOPPED:
    'This component renders itself, so the page is drawn down to this point and no further.',
  COMPONENT_DEPTH_LIMIT_REACHED:
    'The chain of components reached the depth where this analysis stops, so what is inside was not reconstructed.',
  MULTIPLE_RETURN_BRANCHES_NOT_EXPANDED:
    'This component can return more than one shape of page, and only the first was drawn.',

  /* elements, text and styles */
  DYNAMIC_ELEMENT_TAG:
    'The kind of element here is chosen while the application runs, so Source Bearings could not say which one it is.',
  DYNAMIC_CLASS_NOT_RESOLVED:
    'A style class is built while the application runs, so the styling shown here is incomplete.',
  SPREAD_PROPERTIES_NOT_RESOLVED:
    'Properties are passed in as a bundle the source does not spell out, so some of them are not listed.',
  PROPERTY_NOT_STATICALLY_RESOLVABLE:
    'A property here is computed while the application runs, so its value is not shown.',
  NON_VISUAL_ELEMENT_SKIPPED:
    'Something here draws nothing on screen, so it is not in the replica.',
  UNMAPPED_HTML_ELEMENT:
    'This element has no equivalent among the shapes Source Bearings draws, so it is shown as a plain region.',
  DYNAMIC_TEXT_CONTENT:
    'The words here come from data the application loads, so Source Bearings describes them rather than inventing them.',

  /* destinations */
  NAVIGATION_TARGET_NOT_RESOLVED:
    'The destination is built while the application runs, so Source Bearings could not say where this goes.',
  ROUTE_SUBJECT_RESOLUTION_NOT_AVAILABLE:
    'Source Bearings could not match this destination to a route in this snapshot, so it is shown as a literal.',

  /* whole-page coverage */
  VIEWPORT_VARIANTS_NOT_EXTRACTED:
    'Screen-size variations are not analysed at this model version, so only one layout is shown.',
  THEME_VARIANTS_NOT_EXTRACTED:
    'Themes are not analysed at this model version, so only one appearance is shown.',
  PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET:
    'This snapshot had more routes than one scan rebuilds pages for, so this route was not reached.',
  PAGE_MODEL_EXTRACTION_FAILED:
    'Rebuilding this page failed, so nothing is shown for it rather than something partial.',
  NO_PAGE_ROUTES_IN_SNAPSHOT: 'No route in this snapshot renders a page Source Bearings can rebuild.',

  /* source excerpts */
  EXCERPT_WITHHELD_KEY_MATERIAL:
    'These lines look like they contain a key or a secret, so Source Bearings names the range and will not show the text.',
  EXCERPT_REDACTED_CREDENTIAL:
    'Something in these lines looked like a credential and was replaced before the excerpt was stored.',
  EXCERPT_REDACTED_HIGH_ENTROPY:
    'A long random-looking value in these lines was replaced before the excerpt was stored.',
  EXCERPT_TRUNCATED: 'These lines were longer than the window shown, so the excerpt is cut short.',
  EXCERPT_SOURCE_UNAVAILABLE:
    'The source behind this reference was not available when the page was rebuilt.',

  /* codes this interface raises about its own analysis */
  NO_EVIDENCE_RECORDED:
    'Nothing in the source was recorded as the reason for this, so there is no code to check it against.',
  SOURCE_WITHHELD_BY_ROLE:
    'This reader may not see repository source, so the locations behind these claims are not shown.',
  CROSS_ROUTE_COMPONENT_USAGE_NOT_ANALYSED:
    'Whether this component is used on other routes was not analysed for this snapshot, so no answer is given rather than an empty one.',
  COMPONENT_SUBJECTS_NOT_EXTRACTED:
    'Nothing extracted components for this snapshot, so where else one is used cannot be answered.',

  /* model coverage */
  NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0:
    'Nothing in this version of Source Bearings analyses this, so there is no answer to give rather than an empty one.',

  /* ------------------------------------------------- the experience model */

  NO_ROUTES_EXTRACTED_SO_NO_SCREENS_COULD_BE_BUILT:
    'No route was extracted from this commit, so there was nothing for a screen to be built from.',
  NO_EVIDENCED_INTERACTIONS_WERE_FOUND:
    'Nothing on these screens was found bound to a link, a form or a handler, so no movement between them could be traced.',
  NO_PAGES_WERE_RECONSTRUCTED_SO_ONLY_ROUTE_LEVEL_FACTS_WERE_READ:
    'No page was rebuilt for this commit, so only what the routing itself says was read — not what any screen draws.',
  THE_MODEL_WAS_TRUNCATED_AT_ITS_CONFIGURED_LIMIT:
    'This application is larger than one read of it covers, so the model stops at its limit rather than pretending to be the whole.',
  A_DECLARED_STEP_NAMES_A_ROUTE_THAT_IS_NOT_A_SCREEN:
    'A written-down journey names a route that is not a screen in this commit, so that step is kept as written rather than matched.',
  JOURNEY_SUBJECTS_INFERRED_FROM_ROUTE_NAMES_ARE_NOT_PRESENTED_AS_DECLARED:
    'Some journeys were guessed from route names elsewhere in Source Bearings. They are withheld here, because a guess shown beside a declaration reads as one.',

  /* states */
  SEVERAL_BRANCHES_GROUPED_INTO_ONE_STATE:
    'Several branches in the source draw the same thing, so they are shown as one state rather than as one state each.',
  STATE_CONTENT_NOT_ESTABLISHED_FROM_SOURCE:
    'The framework proves this state can be reached. What the person sees inside it was not established.',
  STATE_KIND_READ_FROM_THE_CONDITION_EXPRESSION:
    'What kind of state this is was read from how the branch is worded, which is weaker evidence than a framework convention.',
  ACCESS_CHECK_PROVES_A_REFUSAL_PATH_NOT_ITS_CONTENT:
    'A check on this route proves a person can be turned away here. What they are shown when that happens was not established.',
  RUNTIME_ONLY_UI_STATES_NOT_PROVABLE_FROM_SOURCE:
    'States a running application has and the source never spells out — a spinner, a toast — cannot be read from files, so their absence here is not their absence from your product.',
  NO_PAGE_RECONSTRUCTION_SO_ONLY_CONVENTIONS_WERE_READ:
    'No page was rebuilt for this screen, so its states come only from the files the framework treats as states.',

  /* interactions */
  INTERACTION_KIND_READ_FROM_THE_VISIBLE_LABEL:
    'What this control does was read from the words on it, which is weaker evidence than a binding in the source.',
  CONTROL_IS_RENDERED_INSIDE_A_BRANCH:
    'This control is only drawn when a condition holds, so it is not on the screen every time.',
  HANDLER_BODY_NOT_FOLLOWED_TO_ITS_EFFECT:
    'This control runs code Source Bearings did not follow, so the control is listed and where it leads is not claimed.',
  SEVERAL_BRANCHES_MATCH_THIS_CONTROL_SO_NONE_IS_CLAIMED:
    'More than one branch on this screen could be the one this control opens, so none of them is named.',
  CONTROLS_WITH_UNRESOLVED_HANDLERS_ARE_NOT_LISTED:
    'Controls whose handler could not be followed are left out, so this screen may offer more than is listed.',
  DESTINATION_RESOLVED_TO_SOMETHING_THAT_IS_NOT_A_SCREEN:
    'This leads somewhere real that is not a screen — a handler, an endpoint or a job — so no next screen is shown.',
  DESTINATION_IS_A_SCREEN_THIS_MODEL_WAS_TRUNCATED_BEFORE_REACHING:
    'This leads to a screen the model stopped short of including, so the destination is named rather than drawn.',
  WORK_CONTINUES_AFTER_THE_USER_LEAVES_THIS_SCREEN:
    'This hands work to a background process. Being accepted and being finished are different things, and the source proves only the first.',

  /* transitions */
  TRANSITION_REQUIRES_RUNTIME_TO_CONFIRM:
    'Both ends of this move are in the source. The move between them needs a running application to confirm.',
  TRANSITION_LEAVES_THE_APPLICATION:
    'This move leaves your application, so what happens next is outside anything the source can show.',
  TRANSITION_TARGET_COULD_NOT_BE_RESOLVED:
    'Source Bearings could not follow this move to a destination, so the move is kept and where it ends is not claimed.',
  TRANSITION_TARGET_MATCHES_SEVERAL_SCREENS:
    'More than one screen matches this destination, so all of them are reported rather than one being picked.',
  WORK_CONTINUES_AFTER_THIS_STEP_OUTSIDE_THE_USER_SESSION:
    'Work carries on after this step, outside the session the person is in. Static analysis does not prove when it finishes.',
  NO_RESULT_STATE_IS_EVIDENCED_FOR_THIS_SUBMISSION:
    'This submission goes somewhere, and the source does not draw what comes back, so no result state is shown for it.',
  SEVERAL_SUBMISSIONS_ON_THIS_SCREEN_SHARE_THIS_RESULT_STATE:
    'More than one submission on this screen can produce this result, so it is not claimed to belong to any one of them.',

  /* destinations, as the route matcher reports them */
  DESTINATION_IS_RELATIVE_AND_NEEDS_A_CURRENT_URL:
    'This destination is written relative to wherever the person already is, so it cannot be matched to one route.',
  DESTINATION_IS_COMPUTED_AT_RUNTIME:
    'This destination is put together while the application runs, so the source does not say where it goes.',
  DESTINATION_MATCHES_NO_ROUTE_IN_THIS_SNAPSHOT:
    'This destination was followed and matches no route in the analysed commit.',
  DESTINATION_MATCHES_SEVERAL_ROUTES:
    'This destination matches more than one route, and the source does not say which, so all of them are offered.',
  NO_DESTINATION_WAS_RECORDED:
    'Nothing in the source records where this goes, so no destination is shown rather than a likely one.',

  /* ------------------------------------------------------------- journeys */

  PATH_STOPPED_AT_THE_CONFIGURED_DEPTH_LIMIT:
    'This path was cut at the depth this search stops at. There is more beyond its last step that was not traced.',
  SOME_BRANCHES_WERE_NOT_EXPLORED_AT_THE_CONFIGURED_LIMIT:
    'More alternatives leave this path than the search followed, so the ones shown are not all of them.',
  THIS_PATH_RETURNS_TO_A_STEP_IT_HAS_ALREADY_VISITED:
    'This path comes back to a step it has already been through. The loop is drawn once rather than repeated forever.',
  THE_LAST_DESTINATION_ON_THIS_PATH_COULD_NOT_BE_RESOLVED:
    'The path stops because Source Bearings could not follow its next destination — which is where the evidence ends, not where your application does.',
  THE_LAST_DESTINATION_ON_THIS_PATH_REFERENCES_SOMETHING_THAT_DOES_NOT_EXIST:
    'The path stops at a destination that was followed and found missing from this commit.',
  SOME_STEPS_ON_THIS_PATH_NEED_A_RUNNING_APPLICATION_TO_CONFIRM:
    'Some moves on this path have both ends in the source and need a running application to confirm the move itself.',
  NO_PAGE_WAS_RECONSTRUCTED_FOR_THIS_SCREEN:
    'No page was rebuilt for this screen, so no preview is drawn for it. That is not a screen that draws nothing.',
  A_DECLARED_STEP_NAMES_A_ROUTE_THAT_IS_NOT_A_SCREEN_HERE:
    'This written-down step names a route that is not a screen in this commit, so it is kept as written rather than matched.',
  THE_ORDER_OF_THESE_STEPS_IS_DECLARED_NOT_EVIDENCED:
    'Somebody wrote this order down. Nothing in the source establishes that one step follows another.',
  THE_SEARCH_STOPPED_AT_ITS_DEPTH_LIMIT:
    'The search reached the depth it stops at before it reached your destination, so there may be a longer path it did not see.',
  THE_SEARCH_LOOKED_AT_AS_MUCH_OF_THE_APPLICATION_AS_IT_IS_ALLOWED_TO:
    'The search reached the amount of the application it is allowed to look at in one go, so there was more left to check when it stopped. Choosing a nearer starting screen usually settles it.',
  THE_SEARCH_MET_DESTINATIONS_IT_COULD_NOT_RESOLVE:
    'On the way, the search met destinations it could not follow, so an answer of no path would not be safe to give.',
  THE_PATH_CROSSES_A_SCREEN_BOUND_TO_AN_ACCESS_CHECK:
    'Somewhere on this path a screen is bound to an access check, so not everybody reaches the end of it.',
  THE_PATH_CROSSES_A_HAND_OFF_TO_BACKGROUND_WORK:
    'Somewhere on this path, work is handed to a background process, so the person moves on before it finishes.',
  COVERAGE_ENTRY_ABSENT:
    'This commit carries no coverage record for the analysis behind these figures, so silence is read as unavailable rather than as none.',
};

/** The reading for one code. Unknown codes get the honest generic sentence. */
export function readLimitation(code: string): LimitationReading {
  // Own properties only. An extractor is free to emit a code called
  // `constructor`, and a plain lookup would hand back something from the
  // prototype instead of admitting the table does not know it.
  const sentence = isRecognisedLimitation(code) ? SENTENCES[code] : undefined;
  if (sentence) return { code, sentence, recognised: true };

  return {
    code,
    // Says what is true of every limitation code without pretending to know
    // this one. The code stays beside it so the reader can still act on it.
    sentence: `Source Bearings recorded a limitation here that this interface has no plain-language reading for. Its name is \`${code}\`.`,
    recognised: false,
  };
}

/** Readings for a list of codes, de-duplicated, in the order given. */
export function readLimitations(codes: readonly string[]): readonly LimitationReading[] {
  const seen = new Set<string>();
  const out: LimitationReading[] = [];

  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(readLimitation(code));
  }

  return out;
}

/** Whether a code has its own sentence. Used by the test that keeps this table honest. */
export function isRecognisedLimitation(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(SENTENCES, code);
}
