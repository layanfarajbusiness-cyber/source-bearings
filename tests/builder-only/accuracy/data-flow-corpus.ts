/**
 * What the fixture application's flows must say, written as identities.
 *
 * Every entry names a specific thing rather than counting things, so a gate
 * failure says which claim went missing rather than that a number moved. The
 * `absent*` lists are as load-bearing as the positive ones: they are where the
 * accuracy rules live, and each one is here because a plausible implementation
 * gets it wrong in that exact direction.
 *
 * The scenarios are the six flows the fixture produces. They are not chosen to
 * flatter the extractor — the last three exist because they contain the shapes
 * it cannot fully read, and the corpus asserts that it says so rather than
 * guessing.
 */
import type { DataFlowScenario } from '@procli/analysis/builder-only/accuracy/data-flow-accuracy';

export const DATA_FLOW_SCENARIOS: readonly DataFlowScenario[] = [
  {
    id: 'form-to-database',
    description:
      'The whole phase in one flow: a labelled control, a guard, a schema, a rename, a write, an external call, a queue and a redirect.',
    flow: 'Form on /checkout',
    expect: {
      exhaustive: ['STORES', 'OUTPUTS', 'UNRESOLVED', 'CALLS'],

      inputs: [
        'FORM_FIELD email',
        'FORM_FIELD amount',
        'FORM_FIELD note',
        'CONFIGURATION process.env.STRIPE_SECRET_KEY',
      ],
      // The submit button carries no `name`, so it submits nothing. A flow
      // that listed it would put a field in the trace that never reaches the
      // server.
      absentInputs: ['FORM_FIELD submit', 'JSON_BODY body'],
      validations: ['!email', 'CheckoutSchema.parse'],
      transformations: [
        'NORMALIZATION rawEmail.trim()',
        'NORMALIZATION rawEmail.trim().toLowerCase()',
        'PARSING Number(rawAmount)',
        'CALCULATION input.amount * 100',
        'SERIALIZATION JSON.stringify({ amount: amountInCents, receipt_email: email })',
        'DESERIALIZATION response.json()',
      ],
      // The action never calls `listOrders`, though the service module it
      // imports from exports one. An import is not a call.
      absentCalls: ['SERVICE_CALL listOrders', 'SERVICE_CALL removeOrder'],
      calls: [
        'SERVICE_CALL createOrderRecord',
        'FUNCTION_CALL chargeCard',
        'EXTERNAL_API_CALL api.stripe.com',
      ],
      lineage: [
        'email -> customer_email',
        'amount -> amount_cents',
        // The note is written to a column of its own name, so the interesting
        // claim is that the control reached the *checked* field rather than
        // that a name survived unchanged.
        'note -> validated.note',
        'email -> receipt_email',
      ],
      // `note` is never used to build the amount. A lineage graph that joined
      // everything in one object would claim it does.
      absentLineage: ['note -> amount_cents'],
      stores: ['DATABASE_CREATE orders', 'CACHE_DELETE orders:list'],
      // Nothing in this flow reads or deletes an order.
      absentStores: ['DATABASE_READ orders', 'DATABASE_DELETE orders'],
      outputs: [
        'PERSISTED_SIDE_EFFECT',
        'EXTERNAL_SIDE_EFFECT',
        'ASYNCHRONOUS_CONTINUATION',
        'REDIRECT',
        'ERROR_OUTPUT',
        // The service the action calls returns the record it created, and
        // that return is an end point of this flow like any other. It was
        // missing from this list until the dimension was scored
        // exhaustively - which is the whole argument for scoring it that way.
        'SERVER_RESPONSE',
      ],
      // Nothing in this flow is unresolved, and `api.stripe.com` in
      // particular is not: the walk read the URL literal and established
      // where the request goes. What it cannot establish is what Stripe does
      // with the value afterwards, which is an *external boundary* and is
      // asserted as one under `calls` above. Listing the host here scored a
      // resolved destination as an unresolved one, and this dimension is the
      // one place that distinction is the whole point - a guessed destination
      // is the dangerous answer.
      unresolved: [],
    },
  },
  {
    id: 'json-handler-to-database',
    description:
      'A request handler: a JSON body, a guard that answers 400, a schema, a service and a response.',
    flow: 'POST /api/orders',
    expect: {
      exhaustive: ['STORES', 'OUTPUTS', 'UNRESOLVED', 'CALLS'],
      inputs: ['JSON_BODY body'],
      absentInputs: ['FORM_FIELD email'],
      validations: ['!body.email', 'CheckoutSchema.parse'],
      transformations: ['CALCULATION input.amount * 100'],
      calls: ['SERVICE_CALL createOrderRecord'],
      lineage: ['body.email -> customer_email'],
      stores: ['DATABASE_CREATE orders', 'CACHE_DELETE orders:list'],
      outputs: ['SERVER_RESPONSE', 'ERROR_OUTPUT', 'PERSISTED_SIDE_EFFECT'],
    },
  },
  {
    id: 'header-to-read',
    description: 'A read path: a header, a service call, a select with named columns, a response.',
    flow: 'GET /api/orders',
    expect: {
      exhaustive: ['STORES', 'OUTPUTS', 'UNRESOLVED', 'CALLS'],
      inputs: ['HEADER header.x-customer-email'],
      calls: ['SERVICE_CALL listOrders'],
      // The same service module also writes. A flow that attributed the write
      // to this handler would report a read endpoint as changing data.
      absentStores: ['DATABASE_CREATE orders'],
      stores: ['DATABASE_READ orders'],
      outputs: ['SERVER_RESPONSE'],
    },
  },
  {
    id: 'page-load',
    description: 'A server component reading data at load, through framework props.',
    flow: 'Loading /checkout/confirmation',
    expect: {
      exhaustive: ['STORES', 'OUTPUTS', 'UNRESOLVED', 'CALLS'],
      inputs: ['SEARCH_PARAMETER searchParams', 'SEARCH_PARAMETER searchParams.email'],
      calls: ['SERVICE_CALL listOrders'],
      stores: ['DATABASE_READ orders'],
      absentStores: ['DATABASE_CREATE orders'],
      // A page load ends by returning a value to the framework. That it is
      // not also recorded as something a person sees is a gap rather than a
      // mistake, and it is written down as one in KNOWN_GAPS.
      outputs: ['SERVER_RESPONSE'],
    },
  },
  {
    id: 'opaque-helper',
    description:
      'The shapes that cannot be read: a helper from a package, a computed key, a query built from a variable, and a spread.',
    flow: 'POST /api/reports',
    expect: {
      exhaustive: ['STORES', 'OUTPUTS', 'UNRESOLVED', 'CALLS'],
      inputs: ['JSON_BODY body'],
      calls: ['EXTERNAL_BOUNDARY money-lib'],
      stores: ['DATABASE_READ reports'],
      // The helper is opaque, so nothing may claim its input came out of it.
      absentLineage: ['selected -> display'],
      unresolved: ['money-lib'],
      outputs: ['UNKNOWN_OUTCOME', 'SERVER_RESPONSE'],
    },
  },
  {
    id: 'recursion',
    description: 'A function that calls itself: the walk stops and says which call it stopped at.',
    flow: 'POST /api/tree',
    expect: {
      exhaustive: ['STORES', 'OUTPUTS', 'UNRESOLVED', 'CALLS'],
      inputs: ['JSON_BODY body'],
      validations: ['!node.children'],
      calls: ['FUNCTION_CALL flatten', 'UNRESOLVED_TRANSFORMATION flatten'],
      unresolved: ['flatten'],
      outputs: ['SERVER_RESPONSE'],
    },
  },
];

/**
 * What the corpus knows it does not yet measure.
 *
 * Recorded rather than left implicit, so the distance between the gate's
 * thresholds and 1.00 is a list somebody can work through rather than a number
 * nobody can explain.
 */
export const KNOWN_GAPS: readonly string[] = [
  'A helper called through a variable rather than by name is unresolved; the corpus does not yet contain one.',
  'Field lineage through an array `map` callback is followed one level; a nested map is object-level.',
  'A schema composed at run time is named and not expanded, so its field rules are not measured.',
  'A page load ends as SERVER_RESPONSE rather than as something a person sees, so "where the result is displayed" rests on the redirect and the route link rather than on the terminal kind.',
  'INPUTS, VALIDATIONS, TRANSFORMATIONS and LINEAGE are scored against their `absent` lists rather than exhaustively, so their precision reports "none of the predicted mistakes" rather than "nothing unsupported was asserted". STORES, OUTPUTS, CALLS and UNRESOLVED are exhaustive.',
  'Queue and event consumers are traced as their own flows; the handoff between a publish and its consumer is not yet a single trace.',
];
