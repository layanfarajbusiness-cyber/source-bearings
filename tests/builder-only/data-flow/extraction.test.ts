/**
 * What the extractor establishes, end to end, over a realistic application.
 *
 * Every assertion here is about a claim a builder would read off the screen
 * and act on, which is why they are written against the whole fixture rather
 * than against a four-line snippet per construct. The interactions are where a
 * plausible implementation is wrong: a form's control names have to meet a
 * `formData.get` in another file, a schema declared in a third has to be
 * opened, and a Prisma client reached through a `lib/db` re-export has to
 * resolve — and none of those is exercised by a snippet.
 */
import { describe, expect, test } from 'vitest';

import { buildDataFlowCorpus, flowNamed, sourceFiles } from './corpus';
import { inputNames, lineageReaches, onlyStep, outputNames, stepsOf } from './helpers';

const corpus = buildDataFlowCorpus();

describe('entry points', () => {
  test('one flow per starting point, including each method of a route file', () => {
    const names = corpus.extraction.flows.map((record) => record.flow.name).sort();

    expect(names).toContain('GET /api/orders');
    // The regression this guards: a `route.ts` exporting both verbs used to
    // produce one flow, silently dropping every write endpoint in a repository
    // that puts its reads and writes in one file.
    expect(names).toContain('POST /api/orders');
    expect(names).toContain('Form on /checkout submitting to createOrder');
    expect(names).toContain('Loading /checkout/confirmation');
  });

  test('a form is bound to the server action it submits to, through the page’s own imports', () => {
    const flow = flowNamed(corpus, 'Form on /checkout');

    expect(flow.startKind).toBe('FORM');
    expect(flow.startRouteSubjectId).toBeDefined();
    expect(flow.startPageNodeId).toBeDefined();
  });

  test('every flow starts from a canonical subject the graph already holds', () => {
    const subjectIds = new Set(corpus.subjects.map((subject) => subject.id));

    for (const record of corpus.extraction.flows) {
      expect(subjectIds.has(record.flow.startSubjectId)).toBe(true);
    }
  });
});

describe('inputs', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('every control on the page arrives with its visible label and its rules', () => {
    const email = flow.inputs.find((input) => input.technicalName === 'email');

    expect(email).toBeDefined();
    expect(email?.visibleLabel).toBe('Email address');
    expect(email?.source).toBe('FORM_FIELD');
    expect(email?.required).toBe(true);
    expect(email?.expectedType).toBe('string');
    expect(email?.constraints.map((rule) => rule.rule)).toContain('required');
  });

  test('a control the source says nothing about is not reported as optional', () => {
    const note = flow.inputs.find((input) => input.technicalName === 'note');

    expect(note).toBeDefined();
    // Three-valued on purpose: absent is "the source does not say", which is
    // not the same claim as "this field is optional".
    expect(note?.required).toBeUndefined();
  });

  test('a request handler’s inputs are read from the request itself', () => {
    const post = flowNamed(corpus, 'POST /api/orders');
    expect(post.inputs.map((input) => input.source)).toContain('JSON_BODY');

    const get = flowNamed(corpus, 'GET /api/orders');
    expect(get.inputs.map((input) => input.source)).toContain('HEADER');
  });

  test('a page’s framework props are named as inputs and marked inferred', () => {
    const page = flowNamed(corpus, 'Loading /checkout/confirmation');
    const framework = stepsOf(page, 'SEARCH_PARAMETER').find(
      (step) => step.technicalSymbol === 'searchParams',
    );

    // Inferred rather than proven: nothing in the repository states that the
    // framework supplies this prop, so the claim rests on the framework's
    // documented contract and says so.
    expect(framework?.derivation).toBe('INFERRED');
    expect(framework?.evidence[0]?.label).toContain('App Router');
  });
});

describe('validation', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('a schema call is a validation step naming the schema', () => {
    const validations = stepsOf(flow, 'VALIDATION');
    const schema = validations.find((step) => step.technicalSymbol === 'CheckoutSchema.parse');

    expect(schema).toBeDefined();
    expect(schema?.derivation).toBe('PROVEN');
  });

  test('the schema’s own field rules are read, with the message the source defines', () => {
    const schema = stepsOf(flow, 'VALIDATION').find(
      (step) => step.technicalSymbol === 'CheckoutSchema.parse',
    );

    const labels = (schema?.evidence ?? []).map((evidence) => evidence.label);
    expect(labels.some((label) => label.includes('`email` must satisfy `email`'))).toBe(true);
    expect(labels.some((label) => label.includes('`amount` must satisfy `positive`'))).toBe(true);
  });

  test('a guard clause is a validation step with both arms visible', () => {
    const guard = stepsOf(flow, 'VALIDATION').find((step) => step.condition?.includes('!email'));

    expect(guard).toBeDefined();
    expect(guard?.conditionSummary).toBe('If the value is missing or false');

    const kinds = flow.edges
      .filter((edge) => edge.fromStepId === guard?.id)
      .map((edge) => edge.kind)
      .sort();

    // Both the rejected arm and the accepted one. Collapsing them would turn a
    // rejection path into nothing at all.
    expect(kinds).toEqual(['BRANCH_FALSE', 'BRANCH_TRUE']);
  });

  test('a failing check is recorded as an end point rather than as silence', () => {
    expect(flow.terminals.map((terminal) => terminal.kind)).toContain('ERROR_OUTPUT');
  });
});

describe('transformations', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('trim and lower-case are two named steps, not one vague one', () => {
    const labels = stepsOf(flow, 'NORMALIZATION').map((step) => step.label);

    expect(labels).toContain('The source removes the spaces around this value');
    expect(labels).toContain('The source converts this value to lower case');
  });

  test('a numeric conversion records the type it produces', () => {
    const parse = onlyStep(flow, 'PARSING');
    expect(outputNames(flow, parse)).toEqual(['number']);
    expect(flow.values.find((value) => value.name === 'number')?.typeName).toBe('number');
  });

  test('a calculation is a calculation, with both operands as inputs', () => {
    const calculation = onlyStep(flow, 'CALCULATION');
    expect(calculation.technicalSymbol).toBe('input.amount * 100');
    expect(inputNames(flow, calculation).length).toBeGreaterThan(0);
  });
});

describe('calls, and what they are not', () => {
  test('an import is never a call: only what the source invokes becomes a step', () => {
    const flow = flowNamed(corpus, 'Form on /checkout');

    // `actions.ts` imports `redirect`, `CheckoutSchema`, `createOrderRecord`,
    // `chargeCard` and `receipts`. Every one of them is also called, so the
    // negative case has to come from elsewhere: the orders service imports
    // `cache` and the checkout action does not, so no cache step may appear
    // attributed to a call the checkout action makes directly.
    const cacheSteps = stepsOf(flow, 'CACHE_DELETE');
    expect(cacheSteps).toHaveLength(1);
    expect(cacheSteps[0]?.evidence[0]?.path).toBe('src/lib/orders-service.ts');
  });

  test('a call into a service resolves to the canonical service subject where one exists', () => {
    const flow = flowNamed(corpus, 'Form on /checkout');
    const call = stepsOf(flow, 'SERVICE_CALL').find(
      (step) => step.technicalSymbol === 'createOrderRecord',
    );

    expect(call).toBeDefined();
    expect(call?.subjectId).toBeDefined();
    expect(corpus.subjects.some((subject) => subject.id === call?.subjectId)).toBe(true);
  });

  test('a call into a package is an external boundary naming the package', () => {
    const reports = flowNamed(corpus, 'POST /api/reports');
    const boundary = onlyStep(reports, 'EXTERNAL_BOUNDARY');

    expect(boundary.unresolvedTarget).toBe('money-lib');
    expect(boundary.derivation).toBe('UNKNOWN');
    expect(reports.unresolved.map((entry) => entry.reason)).toContain(
      '`money-lib` is outside the analysed repository, so what it does with this value was not established.',
    );
  });

  test('an unopened helper does not pass its input through unchanged', () => {
    const reports = flowNamed(corpus, 'POST /api/reports');
    const boundary = onlyStep(reports, 'EXTERNAL_BOUNDARY');

    // The output is a fresh unknown, never the input. Passing the input
    // through would be a claim that the helper does nothing.
    expect(boundary.outputValueIds).not.toEqual(boundary.inputValueIds);
    expect(
      reports.values.find((value) => value.id === boundary.outputValueIds[0])?.derivation,
    ).toBe('UNKNOWN');
  });
});

describe('external calls', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('an absolute URL is an external call naming the host', () => {
    const call = onlyStep(flow, 'EXTERNAL_API_CALL');
    expect(call.externalTarget).toBe('api.stripe.com');
    expect(flow.terminals.map((terminal) => terminal.kind)).toContain('EXTERNAL_SIDE_EFFECT');
  });

  test('reading the body of the response is deserialization, not an unopenable call', () => {
    expect(stepsOf(flow, 'DESERIALIZATION')).toHaveLength(1);
  });
});

describe('storage', () => {
  test('a create names the entity, the adapter and the fields it writes', () => {
    const flow = flowNamed(corpus, 'Form on /checkout');
    const create = onlyStep(flow, 'DATABASE_CREATE');

    expect(create.store?.entityName).toBe('orders');
    expect(create.store?.adapter).toBe('prisma');
    expect(create.store?.writtenFields).toEqual(['amount_cents', 'customer_email', 'note']);
    expect(flow.terminals.map((terminal) => terminal.kind)).toContain('PERSISTED_SIDE_EFFECT');
  });

  test('a read names the fields it selects and the keys it filters on', () => {
    const flow = flowNamed(corpus, 'GET /api/orders');
    const read = onlyStep(flow, 'DATABASE_READ');

    expect(read.store?.operation).toBe('DATABASE_READ');
    expect(read.store?.readFields).toEqual(['amount_cents', 'customer_email', 'id']);
    expect(read.store?.filterKeys).toEqual(['customer_email']);
  });

  test('a read, a write and a delete are three different operations', () => {
    const operations = new Set(
      corpus.extraction.flows.flatMap((record) =>
        record.flow.steps.map((step) => step.operation),
      ),
    );

    expect(operations.has('DATABASE_READ')).toBe(true);
    expect(operations.has('DATABASE_CREATE')).toBe(true);
    expect(operations.has('CACHE_DELETE')).toBe(true);
  });

  test('a query built from a variable reports the argument as unreadable rather than guessing', () => {
    const reports = flowNamed(corpus, 'POST /api/reports');
    const read = onlyStep(reports, 'DATABASE_READ');

    expect(read.store?.entityName).toBe('reports');
    expect(read.store?.readFields).toEqual([]);
    expect(read.store?.limitationCodes).toContain(
      'DATA_FLOW_STORE_ARGUMENT_NOT_STATICALLY_READABLE',
    );
  });
});

describe('outputs', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('a database write and a redirect are separate end points', () => {
    const kinds = flow.terminals.map((terminal) => terminal.kind);

    expect(kinds).toContain('PERSISTED_SIDE_EFFECT');
    expect(kinds).toContain('REDIRECT');
  });

  test('a redirect to a route in this snapshot resolves to that route subject', () => {
    const redirect = onlyStep(flow, 'REDIRECT_RESULT');
    expect(redirect.routeSubjectId).toBeDefined();
    expect(corpus.subjects.some((subject) => subject.id === redirect.routeSubjectId)).toBe(true);
  });

  test('a JSON response is a returned response carrying the values it was given', () => {
    const post = flowNamed(corpus, 'POST /api/orders');
    const responses = stepsOf(post, 'RETURNED_RESPONSE');

    expect(responses.length).toBeGreaterThan(0);
    expect(post.terminals.map((terminal) => terminal.kind)).toContain('SERVER_RESPONSE');
  });
});

describe('asynchronous work', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('a queue publish is marked asynchronous and drawn in its own lane', () => {
    const publish = onlyStep(flow, 'QUEUE_PUBLISH');

    expect(publish.asynchronous).toBe(true);
    expect(publish.lane).toBe('ASYNC');
  });

  test('what the worker does next is an end point, not part of this request', () => {
    const asynchronous = flow.terminals.find(
      (terminal) => terminal.kind === 'ASYNCHRONOUS_CONTINUATION',
    );

    expect(asynchronous).toBeDefined();
    expect(asynchronous?.limitationCodes).toContain(
      'DATA_FLOW_ASYNCHRONOUS_CONTINUATION_NOT_ESTABLISHED',
    );
  });
});

describe('field lineage, end to end', () => {
  const flow = flowNamed(corpus, 'Form on /checkout');

  test('the visible field reaches the column the source writes', () => {
    // "Email address" on the screen → `formData.get('email')` → trimmed →
    // lower-cased → checked by the schema → renamed → written to
    // `customer_email`. This is the whole phase in one assertion.
    expect(lineageReaches(flow, 'email', 'customer_email')).toBe(true);
  });

  test('the amount reaches the column after being parsed and multiplied', () => {
    expect(lineageReaches(flow, 'amount', 'amount_cents')).toBe(true);
  });

  test('the control on the page and the read inside the action are one value', () => {
    // Two separate values would leave the visible label stranded on the page
    // side of the form boundary, and a reader could not follow "Email address"
    // past the form. Later transformations mint new values, correctly — what
    // must be shared is the control and the read of it.
    const control = flow.inputs.find((input) => input.technicalName === 'email');
    const read = stepsOf(flow, 'USER_INPUT').find(
      (step) => step.technicalSymbol === "formData.get('email')",
    );

    expect(control?.valueId).toBeDefined();
    expect(read?.outputValueIds).toEqual([control?.valueId]);
    expect(flow.values.find((value) => value.id === control?.valueId)?.label).toBe(
      'Email address',
    );
  });
});

describe('determinism', () => {
  test('two runs over one snapshot produce byte-identical flows', () => {
    const again = buildDataFlowCorpus(sourceFiles());

    expect(JSON.stringify(again.extraction.flows.map((record) => record.flow))).toBe(
      JSON.stringify(corpus.extraction.flows.map((record) => record.flow)),
    );
  });

  test('a reordered file list produces the same flow ids', () => {
    const reordered = buildDataFlowCorpus([...sourceFiles()].reverse());

    expect(reordered.extraction.flows.map((record) => record.flowId).sort()).toEqual(
      corpus.extraction.flows.map((record) => record.flowId).sort(),
    );
  });
});
