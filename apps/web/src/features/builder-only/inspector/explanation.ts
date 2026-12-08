/**
 * A claim, and what makes it one.
 *
 * Everything the inspector says about an element is an `Explanation`, and an
 * `Explanation` cannot be built without saying how well it is established and
 * what backs it. That is the shape of the product's central promise written
 * into a type: a sentence with no evidence and no named limitation is not a
 * finding, it is an assertion, and this interface exists precisely because
 * assertions about somebody's own system are worthless to them.
 *
 * So `ground` is required, and it is one of two things. Either the claim rests
 * on evidence — file and line ranges the reader can open — or it rests on a
 * named limitation, which is Source Bearings saying what it could not establish and
 * why. There is no third option and deliberately no way to express one.
 *
 * The claims themselves are built from templates over canonical facts. Nothing
 * here generates prose freely: the same model always produces the same
 * sentence, which is what makes an explanation something a reader can learn to
 * read rather than something they have to evaluate afresh every time. It is
 * also what makes the tests below meaningful — a generated sentence can only
 * be asserted against loosely, and loose assertions are how an interface
 * starts quietly saying the wrong thing.
 *
 * Wording is static-analysis wording throughout. "The source wires this button
 * to the checkout route" is a claim Source Bearings can support. "This button goes to
 * checkout" is a claim about a running application nobody here has run.
 */
import type { KnowledgeDerivationState } from '@procli/contracts';

import { DERIVATION_TERMS, termsIn, type GlossaryTerm } from './glossary';
import { readLimitations, type LimitationReading } from './limitation-language';

export interface Explanation {
  /** The answer, in plain language, read before anything else. */
  readonly claim: string;
  /** How well it is established. Always said, never implied by tone. */
  readonly derivation: KnowledgeDerivationState;
  /** Evidence ids backing the claim, in source order. */
  readonly evidenceIds: readonly string[];
  /** What could not be established, in words and by code. */
  readonly limitations: readonly LimitationReading[];
  /** Glossary words the claim uses, so the panel can define them in place. */
  readonly terms: readonly GlossaryTerm[];
}

export interface ExplanationInput {
  readonly claim: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidenceIds?: readonly string[];
  readonly limitationCodes?: readonly string[];
}

/**
 * Build one explanation.
 *
 * The grounding rule is enforced here rather than trusted: a claim with
 * neither evidence nor a limitation gains one — the admission that it has no
 * evidence — rather than being allowed through bare. Throwing would be the
 * other option and it is the wrong one: a panel that crashes on an
 * under-evidenced node tells the reader nothing at all, where a panel that
 * says "nothing backs this" tells them exactly the thing they most need.
 */
export function explain(input: ExplanationInput): Explanation {
  const evidenceIds = [...(input.evidenceIds ?? [])];
  const limitationCodes = [...(input.limitationCodes ?? [])];

  if (evidenceIds.length === 0 && limitationCodes.length === 0) {
    limitationCodes.push(NO_EVIDENCE_RECORDED);
  }

  return {
    claim: input.claim,
    derivation: input.derivation,
    evidenceIds,
    limitations: readLimitations(limitationCodes),
    terms: termsIn(input.claim),
  };
}

/**
 * The code for a claim nothing backs.
 *
 * It is a limitation code like any other so it travels the same path: it is
 * translated by the same table, shown in the same place, and countable in the
 * same audit. An unevidenced claim is a gap in the analysis, and the interface
 * treats it as one rather than as a formatting problem.
 */
export const NO_EVIDENCE_RECORDED = 'NO_EVIDENCE_RECORDED';

/** Whether a claim rests on something a reader can check. */
export function isGrounded(explanation: Explanation): boolean {
  return explanation.evidenceIds.length > 0 || explanation.limitations.length > 0;
}

/**
 * The derivation, as a short phrase to put beside a claim.
 *
 * Read as a sentence about the analysis rather than a label, because a bare
 * "INFERRED" beside a sentence is a word a reader has to already know to use.
 */
export function derivationPhrase(derivation: KnowledgeDerivationState): string {
  switch (derivation) {
    case 'PROVEN':
      return 'The source states this directly.';
    case 'RESOLVED':
      return 'Source Bearings followed the source to establish this.';
    case 'INFERRED':
      return 'Source Bearings concluded this from a pattern, not from a direct statement.';
    case 'UNKNOWN':
      return 'Source Bearings could not establish this without running the application.';
    case 'BROKEN':
      return 'The source reaches for something this snapshot does not contain.';
  }
}

/** The glossary word a derivation state is defined under. */
export function derivationTerm(derivation: KnowledgeDerivationState): GlossaryTerm {
  return DERIVATION_TERMS[derivation];
}
