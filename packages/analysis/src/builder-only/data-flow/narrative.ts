/**
 * Saying what a step does, in words a non-coder can act on.
 *
 * Every sentence here is composed from what the walk recorded — the operation,
 * the values, the evidence, the limitations — by a fixed template. None of it
 * is written by the walk, and none of it can say more than the walk
 * established: a step with no evidence produces the sentence "nothing in the
 * source was recorded for this step", because a blank line would read as
 * "nothing to say" when what is meant is "nothing was established".
 *
 * The templates avoid unexplained jargon on purpose. Where a technical word is
 * unavoidable — validation, serialization, upstream — it appears in the
 * glossary below, and the interface links it there.
 */
import type {
  DataFlowLane,
  DataFlowMappingKind,
  DataFlowOperation,
  DataFlowStepExplanationDto,
  DataFlowTerminalKind,
  DataFlowValueDto,
} from '@procli/contracts';

import type { DraftStep } from './types';

/** The one-line description each operation carries in lists and legends. */
export const OPERATION_LABELS: Readonly<Record<DataFlowOperation, string>> = {
  USER_INPUT: 'Something a person typed',
  ROUTE_PARAMETER: 'A value taken from the address',
  SEARCH_PARAMETER: 'A value taken from the query string',
  REQUEST_BODY: 'The body of the request',
  REQUEST_HEADER: 'A request header',
  REQUEST_COOKIE: 'A cookie',
  CONFIGURATION_INPUT: 'A configuration value',
  LITERAL_DEFAULT: 'A value written into the source',
  VALIDATION: 'A check on the value',
  PARSING: 'Reading a value as another type',
  NORMALIZATION: 'Tidying the value up',
  FILTERING: 'Keeping some items and dropping others',
  MAPPING: 'Converting every item',
  AGGREGATION: 'Combining many values into one',
  CALCULATION: 'Working a value out',
  FORMATTING: 'Presenting a value differently',
  OBJECT_CONSTRUCTION: 'Building a record from values',
  OBJECT_MERGE: 'Merging records together',
  FIELD_RENAME: 'Giving a value a different name',
  SERIALIZATION: 'Turning a record into text',
  DESERIALIZATION: 'Turning text back into a record',
  FUNCTION_CALL: 'Handing the value to some code',
  SERVER_ACTION: 'Handing the value to a server function',
  ROUTE_HANDLER: 'Handing the value to a request handler',
  SERVICE_CALL: 'Handing the value to a service',
  INTERNAL_API_CALL: 'Calling this application’s own API',
  EXTERNAL_API_CALL: 'Calling another company’s API',
  DATABASE_READ: 'Reading stored data',
  DATABASE_CREATE: 'Storing new data',
  DATABASE_UPDATE: 'Changing stored data',
  DATABASE_UPSERT: 'Storing or changing data',
  DATABASE_DELETE: 'Deleting stored data',
  CACHE_READ: 'Reading from a cache',
  CACHE_WRITE: 'Writing to a cache',
  CACHE_DELETE: 'Clearing a cache',
  QUEUE_PUBLISH: 'Queueing work for later',
  EVENT_EMIT: 'Announcing that something happened',
  BACKGROUND_PROCESSING: 'Work done after the request',
  RETURNED_RESPONSE: 'The answer sent back',
  REDIRECT_RESULT: 'Sending the person to another page',
  RENDERED_OUTPUT: 'Something shown on screen',
  ERROR_OUTPUT: 'An error result',
  UNRESOLVED_TRANSFORMATION: 'Something Procli could not follow',
  EXTERNAL_BOUNDARY: 'The edge of what Procli can read',
};

/**
 * A mapping said without naming a field.
 *
 * One sentence per kind, so a reader with no entitlement to see identifiers
 * still learns what shape the change had. Fixed rather than derived from the
 * technical summary: rewriting prose to remove identifiers is a rule nobody
 * can verify, and the one that got it wrong would leak a column name into a
 * reader's mapping table.
 */
export const PLAIN_MAPPING_SUMMARIES: Readonly<Record<DataFlowMappingKind, string>> = {
  ONE_TO_ONE: 'carried through as one value',
  ONE_TO_MANY: 'split into several values',
  MANY_TO_ONE: 'combined with other values',
  RENAME: 'carried through under a different name',
  DERIVED: 'worked out from other values',
  REMOVED: 'dropped at this point',
  DEFAULTED: 'given a default the source states',
  OBJECT_LEVEL: 'the whole record moved, not field by field',
  UNKNOWN: 'what came out of this was not established',
};

export const TERMINAL_LABELS: Readonly<Record<DataFlowTerminalKind, string>> = {
  USER_VISIBLE_OUTPUT: 'Shown to the person',
  SERVER_RESPONSE: 'Sent back by the server',
  PERSISTED_SIDE_EFFECT: 'Stored',
  EXTERNAL_SIDE_EFFECT: 'Sent to another system',
  ASYNCHRONOUS_CONTINUATION: 'Continues in the background',
  ERROR_OUTPUT: 'Ends in an error',
  REDIRECT: 'Sends the person elsewhere',
  UNKNOWN_OUTCOME: 'Outcome not established',
};

function listValues(values: readonly DataFlowValueDto[]): string {
  const named = values.filter((value) => value.name !== 'literal');
  if (named.length === 0) return '';
  if (named.length === 1) return `“${named[0]!.label}”`;
  if (named.length === 2) return `“${named[0]!.label}” and “${named[1]!.label}”`;
  return `${named
    .slice(0, 3)
    .map((value) => `“${value.label}”`)
    .join(', ')} and ${String(named.length - 3)} more`;
}

/**
 * The seven answers the Step Inspector shows.
 *
 * Composed once, stored on the step, so the page, the text alternative and the
 * mobile view all read the same sentence. Three places composing it
 * independently is three places for the wording to drift from what the model
 * actually holds.
 */
export function explainStep(input: {
  readonly step: DraftStep;
  readonly values: ReadonlyMap<string, DataFlowValueDto>;
}): DataFlowStepExplanationDto {
  const { step } = input;
  const inputs = step.inputValueIds
    .map((id) => input.values.get(id))
    .filter((value): value is DataFlowValueDto => value !== undefined);
  const outputs = step.outputValueIds
    .map((id) => input.values.get(id))
    .filter((value): value is DataFlowValueDto => value !== undefined);

  const enteringList = listValues(inputs);
  const leavingList = listValues(outputs);

  const entering =
    enteringList === ''
      ? 'Nothing arrives here from an earlier step — this is where the value starts.'
      : `${enteringList} arrives here.`;

  const leaving =
    leavingList === ''
      ? step.store
        ? 'Nothing carries on from here; this step changes stored data and the flow ends.'
        : 'Nothing carries on from here that Procli could follow.'
      : `${leavingList} carries on from here.`;

  const belief =
    step.evidence.length > 0
      ? `Procli read this from ${describeEvidence(step)}.`
      : 'Nothing in the source was recorded for this step, so it is shown with its limitation rather than as a fact.';

  const conditions = step.conditionSummary
    ? `This step happens ${step.conditionSummary.replace(/^If /, 'if ').toLowerCase()}.`
    : 'The source does not put a condition on this step.';

  const failures = describeFailures(step);

  const unresolved =
    step.limitationCodes.length === 0 && step.derivation !== 'UNKNOWN'
      ? 'Nothing about this step was left unestablished.'
      : step.unresolvedTarget
        ? `Procli could not follow \`${step.unresolvedTarget}\`, so the trail stops here.`
        : 'Part of this step could not be established from the source alone; the limitations beside it say which part.';

  return {
    entering,
    // The label is a phrase on a diagram node; here it is one of seven
    // sentences a reader reads in sequence, so it is punctuated as one.
    action: sentence(step.label),
    leaving,
    belief,
    conditions,
    failures,
    unresolved,
  };
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function describeEvidence(step: DraftStep): string {
  const first = step.evidence[0];
  if (!first) return 'the source';
  if (!first.path) return 'the analysed source';
  const range =
    first.startLine === undefined
      ? ''
      : first.endLine !== undefined && first.endLine > first.startLine
        ? ` lines ${String(first.startLine)}–${String(first.endLine)}`
        : ` line ${String(first.startLine)}`;
  return `${first.path}${range}`;
}

function describeFailures(step: DraftStep): string {
  switch (step.operation) {
    case 'VALIDATION':
      // Which arm stops is not claimed. The shape the source writes - an `if`
      // with no `else` whose body leaves - is the same for a check that
      // rejects a bad value and for a shortcut that returns a good one early,
      // and `if (cached) return cached` was being described as "a value that
      // does not pass this check does not carry on", which is the reverse of
      // what it does. The two arms are drawn with their own labels, so the
      // reader can see which is which without this sentence guessing.
      return 'One of the two paths from this check ends here instead of carrying on.';
    case 'DATABASE_CREATE':
    case 'DATABASE_UPDATE':
    case 'DATABASE_UPSERT':
    case 'DATABASE_DELETE':
      return 'If the store rejects this change, nothing here establishes what the application does next.';
    case 'EXTERNAL_API_CALL':
      return 'If the other system is unavailable or refuses the request, nothing here establishes what the application does next.';
    case 'QUEUE_PUBLISH':
    case 'EVENT_EMIT':
      return 'What happens to this work afterwards is not part of this request and was not established here.';
    case 'UNRESOLVED_TRANSFORMATION':
    case 'EXTERNAL_BOUNDARY':
      return 'Procli could not open this, so it cannot say what fails inside it.';
    default:
      return 'Nothing in the source states what happens if this step fails.';
  }
}

/**
 * The shared glossary.
 *
 * Every term the Data Flow surfaces use that a non-coder would not be expected
 * to know. Kept here rather than in the interface so the same definition
 * serves the page, the text alternative and any export.
 */
export interface DataFlowGlossaryTerm {
  readonly term: string;
  readonly definition: string;
}

export const DATA_FLOW_GLOSSARY: readonly DataFlowGlossaryTerm[] = [
  {
    term: 'validation',
    definition:
      'A check the source performs on a value before using it — that an email looks like an email, that a number is positive. Procli can say the source defines and calls a check; it cannot say the check ran.',
  },
  {
    term: 'transformation',
    definition:
      'Any change the source makes to a value on its way through: trimming spaces, converting text to a number, renaming a field.',
  },
  {
    term: 'handler',
    definition:
      'The piece of code the framework runs when a request arrives at a particular address.',
  },
  {
    term: 'service',
    definition:
      'A module the application calls to do a job, rather than one tied to a single page or address.',
  },
  {
    term: 'entity',
    definition:
      'A kind of record the application stores — orders, customers, invoices. Usually one table or collection.',
  },
  {
    term: 'database write',
    definition:
      'The source changing stored data: creating a record, updating one, or deleting one. Distinct from reading data, which changes nothing.',
  },
  {
    term: 'serialization',
    definition:
      'Turning a record into text so it can be sent somewhere or stored. Turning it back is deserialization.',
  },
  {
    term: 'asynchronous',
    definition:
      'Work that continues after the person has already been given an answer — a queued job, a background task. It is drawn in its own lane because it is not part of the request that started it.',
  },
  {
    term: 'external integration',
    definition:
      'Another company’s system the application calls. Procli reads that the call is made; it never makes the call.',
  },
  {
    term: 'upstream',
    definition: 'Where a value came from — the steps before the one you are looking at.',
  },
  {
    term: 'downstream',
    definition: 'Where a value goes — the steps after the one you are looking at.',
  },
  {
    term: 'proven',
    definition:
      'The source states this directly, and Procli can point at the exact lines that state it.',
  },
  {
    term: 'resolved',
    definition:
      'Procli worked this out by following references within the analysed source, rather than reading it in one place.',
  },
  {
    term: 'inferred',
    definition:
      'Procli reached this from a convention the framework defines rather than from something written in the repository.',
  },
  {
    term: 'unknown',
    definition:
      'Not established. It does not mean there is nothing there — it means this analysis could not determine what is.',
  },
  {
    term: 'broken',
    definition:
      'The source refers to something that is missing or contradicts itself. This is a finding about the repository, not about the analysis.',
  },
];

/**
 * A lane said as a phrase that can sit inside a sentence.
 *
 * Separate from `LANE_LABELS`, which are headings. These complete "Section 2,
 * ..." for a reader who is shown a collapsed section whose function name they
 * may not see.
 */
export const PLAIN_LANE_PHRASES: Readonly<Record<DataFlowLane, string>> = {
  BROWSER_UI: 'in the browser',
  NEXT_SERVER: 'on the server',
  SERVICE_DOMAIN: "in the application's own code",
  PERSISTENCE: 'where data is kept',
  EXTERNAL: 'outside this application',
  ASYNC: 'continuing after the answer is sent',
  RETURNED_UI: 'back to the person',
};
