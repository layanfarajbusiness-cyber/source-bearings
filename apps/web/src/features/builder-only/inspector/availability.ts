/**
 * Why a section has nothing to say.
 *
 * "Empty" is not an answer. A section showing no actions can mean the element
 * triggers nothing, or that actions are not analysed in this build, or that
 * one was found and could not be followed, or that this reader is not
 * permitted to see it. Those are four different situations and exactly one of
 * them — the first — is a fact about the application. Rendering all four as an
 * empty list is the single most effective way for an analysis product to
 * mislead somebody while telling no individual lie.
 *
 * So every section carries one of these, every one has a word the reader sees,
 * and every one has a sentence that says what it means. The word is never the
 * only signal: a tint or a dimmed panel is unreadable to the reader most
 * likely to be checking whether a section is empty or unanalysed.
 */

export type SectionAvailability =
  | 'ANSWERED'
  | 'NOTHING_FOUND'
  | 'NOT_APPLICABLE'
  | 'NOT_ANALYSED'
  | 'UNAVAILABLE'
  | 'UNSUPPORTED'
  | 'UNAUTHORIZED'
  | 'UNRESOLVED'
  | 'BROKEN';

export interface AvailabilityReading {
  readonly word: string;
  readonly meaning: string;
}

export const AVAILABILITY_READINGS: Readonly<Record<SectionAvailability, AvailabilityReading>> = {
  ANSWERED: {
    word: 'Answered',
    meaning: 'Source Bearings established this from the source.',
  },
  NOTHING_FOUND: {
    word: 'Nothing found',
    meaning: 'Source Bearings looked and the source does not establish anything here.',
  },
  NOT_APPLICABLE: {
    word: 'Not applicable',
    meaning: 'This question does not apply to this kind of element.',
  },
  NOT_ANALYSED: {
    word: 'Not analysed',
    meaning: 'Nothing in this version of Source Bearings analyses this, so there is no answer to give.',
  },
  UNAVAILABLE: {
    word: 'Unavailable',
    meaning: 'The analysis that would answer this did not run for this commit.',
  },
  UNSUPPORTED: {
    word: 'Unsupported',
    meaning: 'The source uses something this analysis cannot read.',
  },
  UNAUTHORIZED: {
    word: 'Not shown',
    meaning: 'This reader may not see this. It is a statement about permission, not about content.',
  },
  UNRESOLVED: {
    word: 'Unresolved',
    meaning: 'Source Bearings found something here and could not establish what it points at.',
  },
  BROKEN: {
    word: 'Broken',
    meaning: 'The source reaches for something this snapshot does not contain.',
  },
};

/** Whether the section holds an answer, as opposed to an explained absence. */
export function isAnswered(availability: SectionAvailability): boolean {
  return availability === 'ANSWERED';
}
