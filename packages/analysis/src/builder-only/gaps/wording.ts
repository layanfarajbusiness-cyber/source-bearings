/**
 * The sentences a reader actually reads.
 *
 * Composed from what was established rather than written free-hand, for the
 * same reason the data-flow step explanations are: a sentence somebody typed
 * can say more than the model proved, and nobody notices until it is wrong in
 * front of a customer. Every function here takes the facts and returns the
 * sentence, so the sentence cannot outrun them.
 *
 * Two audiences, two registers, both always produced. The plain explanation
 * names no symbol and no file — a person who does not code has to be able to
 * read it and act. The technical one may name both, and is withheld from a
 * reader with no entitlement to source by the projection, which is why the
 * plain one has to stand alone rather than being a summary of the other.
 *
 * The verb rules are the product's, and they are not stylistic. Static
 * analysis never says "does", "works" or "fails at run time". It says "is
 * wired to", "the source states" and "nothing establishes" — because the
 * difference between "this button does nothing" and "nothing in the source
 * connects this button to anything" is the difference between a claim Procli
 * can support and one it cannot.
 */

/** A quantity with its noun, singular or plural, so no sentence reads "1 routes". */
export function plural(count: number, singular: string, pluralForm?: string): string {
  return `${String(count)} ${count === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

/** A list in prose: "a, b and c". Never a trailing comma, never "and" alone. */
export function list(items: readonly string[]): string {
  const values = items.filter((item) => item.length > 0);
  if (values.length === 0) return '';
  if (values.length === 1) return values[0] as string;

  return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1] as string}`;
}

/**
 * What a reader is told a broken reference means.
 *
 * The wording separates the two halves deliberately: what the source names,
 * and what was looked for and not found. A sentence that collapsed them —
 * "broken link" — leaves the reader with nothing to check.
 */
export function brokenReferenceExplanation(input: {
  readonly fromName: string;
  readonly whatItNames: string;
  readonly target: string;
}): string {
  return (
    `${input.fromName} names ${input.whatItNames} called “${input.target}”, ` +
    `and nothing in this commit provides it. ` +
    `This is not a case of Procli being unable to follow the reference: the reference was followed, and it ends nowhere.`
  );
}

/**
 * The wording for something Procli could not establish.
 *
 * Note what it never says. Not "unused", not "unreachable", not "missing" —
 * those are claims about the application. It says what was looked at and what
 * was not found in it, which is a claim about the analysis.
 */
export function notEstablishedExplanation(input: {
  readonly subject: string;
  readonly lookedFor: string;
  readonly scope: string;
}): string {
  return (
    `Nothing in ${input.scope} was found ${input.lookedFor} ${input.subject}. ` +
    `That is a statement about what this analysis covered, not a statement that nothing reaches it — ` +
    `it may be reached by code outside this snapshot, by a client Procli cannot see, or through a destination that is decided while the application is running.`
  );
}

/** What a mismatch between two established contracts means. */
export function contractMismatchExplanation(input: {
  readonly frontend: string;
  readonly backend: string;
  readonly difference: string;
}): string {
  return (
    `The front end ${input.frontend}. The back end ${input.backend}. ` +
    `The difference is ${input.difference}. Both sides were read from source, so this is a disagreement between two things that exist rather than one of them being absent.`
  );
}

/** How many experiences a root cause reaches, said once and said honestly. */
export function impactExplanation(input: {
  readonly routes: number;
  readonly journeys: number;
  readonly flows: number;
  readonly elements: number;
}): string {
  const parts = [
    input.routes > 0 ? plural(input.routes, 'route') : '',
    input.journeys > 0 ? plural(input.journeys, 'journey') : '',
    input.flows > 0 ? plural(input.flows, 'data flow') : '',
    input.elements > 0 ? plural(input.elements, 'element on a page') : '',
  ].filter((part) => part.length > 0);

  if (parts.length === 0) {
    return (
      'No route, journey or data flow was established as affected. ' +
      'That does not mean nothing is affected; it means nothing that was analysed reaches this.'
    );
  }

  return `This one cause reaches ${list(parts)}.`;
}

/**
 * The line on a finding that says what to go and look at.
 *
 * Always an inspection, never a change. Procli does not know whether the right
 * fix is to add the missing action, remove the button or change the link, and
 * a recommendation that picked one would be read as an instruction by somebody
 * who assumed Procli knew.
 */
export function investigationNote(what: string): string {
  return `Open ${what} and check it against the evidence below before changing anything.`;
}

/**
 * A broken reference described without quoting what the source wrote.
 *
 * The same claim as `brokenReferenceExplanation`, minus the one part of it
 * that is source text. A reader without entitlement to see source still needs
 * to know that a control on their page leads nowhere; what they do not get is
 * the module path, internal host or feature flag the source named.
 */
export function brokenReferencePlainExplanation(input: {
  readonly fromName: string;
  readonly whatItNames: string;
}): string {
  return (
    `${input.fromName} names ${input.whatItNames}, and nothing in this commit provides it. ` +
    `This is not a case of Procli being unable to follow the reference: the reference was followed, and it ends nowhere. ` +
    `What exactly it names is not shown to this reader.`
  );
}
