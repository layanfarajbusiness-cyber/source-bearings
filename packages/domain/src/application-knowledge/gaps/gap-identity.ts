/**
 * What makes two findings the same finding.
 *
 * Every other part of this phase rests on this file. Snapshot comparison uses
 * it to decide whether a problem is new, continuing or resolved; the catalogue
 * uses it to collapse nine impacts of one cause into one row; annotations use
 * it to stay attached to the finding a person wrote them about. If identity
 * drifts, a reworded sentence reports a bug as fixed and a fresh one as found.
 *
 * So identity is built from three things and nothing else: what kind of
 * problem it is, what kind of problem inside that, and which canonical
 * subjects it concerns. Not the title, not the explanation, not the confidence
 * and not the file path — a title is prose, and prose gets edited.
 *
 * The root cause is a second, coarser key over the same material. The missing
 * `submitOrder` action is one cause; the button that cannot reach it, the
 * journey that stops at it and the flow that strands on it are three findings
 * that all name it. Grouping by the cause's key rather than by each finding's
 * own key is what keeps "how many problems do I have?" answerable.
 *
 * This module is server-only: it hashes with `node:crypto`, so importing it
 * from a browser bundle fails the build. Nothing in the web app needs finding
 * identity, and anything there that wants a neighbour of this module should
 * import that neighbour's own path rather than the `application-knowledge`
 * barrel, which re-exports this one.
 */
import { createHash } from 'node:crypto';

import type { GapCategory, GapSubcategory } from '@procli/contracts';

/**
 * The hash width, in hex characters.
 *
 * Sixteen rather than eight. A 32-bit key collides at even odds around
 * seventy thousand items, and a large repository produces findings in the tens
 * of thousands — a collision there silently merges two unrelated problems into
 * one row and moves somebody's annotation onto the wrong one. Sixty-four bits
 * puts the same risk past any repository that exists.
 */
const FINGERPRINT_HEX_LENGTH = 16;

function digest(parts: readonly string[]): string {
  return createHash('sha256')
    .update(parts.join('\u0000'))
    .digest('hex')
    .slice(0, FINGERPRINT_HEX_LENGTH);
}

/**
 * The parts a finding is identified by.
 *
 * `subjectKeys` are canonical ids or, where nothing resolved, the literal the
 * source wrote. The literal is deliberate: a link to `/chekout` that resolves
 * to nothing still has a stable identity across snapshots, and without one
 * every re-analysis would report the same typo as a new finding.
 */
export interface GapIdentityInput {
  readonly category: GapCategory;
  readonly subcategory: GapSubcategory;
  readonly subjectKeys: readonly string[];
}

/**
 * The identity of one finding.
 *
 * Subject keys are sorted before hashing, so an analyzer that happens to visit
 * two subjects in the other order produces the same fingerprint. Two findings
 * about the same pair of subjects in the same category are the same finding,
 * whichever one the walk reached first — which is exactly what duplication
 * comparison needs, since `A vs B` and `B vs A` are one candidate.
 */
export function gapFingerprint(input: GapIdentityInput): string {
  return digest([
    input.category,
    input.subcategory,
    ...[...input.subjectKeys].filter((key) => key.length > 0).sort(),
  ]);
}

/**
 * The identity of a root cause.
 *
 * Coarser than a finding's own key by construction: it takes the *cause*
 * subject alone and a cause family, so several findings naming one missing
 * action converge on one key. It never includes the affected route, the
 * journey or the element — those are the impacts, and folding an impact into
 * the cause key is precisely how one problem becomes four.
 */
export function rootCauseFingerprint(input: {
  readonly causeFamily: string;
  readonly causeSubjectKey: string;
}): string {
  return digest(['ROOT_CAUSE', input.causeFamily, input.causeSubjectKey]);
}

/**
 * The key for a subject that did not resolve.
 *
 * Prefixed so an unresolved literal can never collide with a canonical id that
 * happens to look like one. `?/chekout` and a subject literally called
 * `/chekout` are different things, and the prefix says so.
 */
export function unresolvedKey(literal: string): string {
  return `?${literal}`;
}
