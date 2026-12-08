/**
 * What a flow may show, and to whom.
 *
 * A traced flow carries more source than anything else Builder Only serves: a
 * path and a range on every step, the expression a branch tests, the symbol a
 * call names, the column names a query writes, and a window of source beside
 * each. Every one of those is a separate way to leak the same thing, which is
 * why the assertions below are written as "this string does not appear
 * anywhere in the payload" rather than as "this field is undefined" — a field
 * check passes while the same value travels in the field beside it.
 *
 * The configuration rule is split on purpose. A configuration value's
 * *contents* reach nobody, because the extractor never reads them. Its *name*
 * is source like any other identifier — useful to a builder debugging their
 * own application, withheld from a reader with no source entitlement.
 */
import { describe, expect, test } from 'vitest';
import { buildDataFlowView } from '@procli/projections/builder-only';
import type { RoleProjection } from '@procli/domain/system-model';

import { buildDataFlowCorpus, file, sourceFiles } from './corpus';

const corpus = buildDataFlowCorpus();

/**
 * A stand-in for a credential, chosen not to look like one.
 *
 * The redaction under test keys off the *name* being assigned to — `apiKey`,
 * `token`, `clientSecret` — rather than off the shape of the value, which is
 * the stronger of the two rules and the one worth proving. Using a value that
 * also matched a provider's token pattern would leave a live-looking key in
 * the repository for every secret scanner to flag, and the next person would
 * delete the fixture rather than read it.
 */
const PLACEHOLDER_VALUE = 'placeholder-value-not-a-real-credential';

function stored(nameFragment: string) {
  const found = corpus.extraction.flows.find((record) => record.flow.name.includes(nameFragment));
  if (!found) throw new Error(`no stored flow matching ${nameFragment}`);
  return found;
}

function viewFor(role: RoleProjection, nameFragment = 'Form on /checkout') {
  return buildDataFlowView(stored(nameFragment), { role });
}

const BUILDER_VIEW = viewFor('BUILDER');
const OBSERVER_VIEW = viewFor('OBSERVER');
const OBSERVER_PAYLOAD = JSON.stringify(OBSERVER_VIEW);
const BUILDER_PAYLOAD = JSON.stringify(BUILDER_VIEW);

describe('a builder sees the whole flow', () => {
  test('paths, ranges and excerpts are present', () => {
    expect(BUILDER_VIEW.excerpts.length).toBeGreaterThan(0);
    expect(BUILDER_VIEW.flow.steps.some((step) => step.evidence[0]?.path !== undefined)).toBe(true);
  });

  test('the branch expression and the symbols are present', () => {
    expect(BUILDER_VIEW.flow.steps.some((step) => step.condition !== undefined)).toBe(true);
    expect(BUILDER_VIEW.flow.steps.some((step) => step.technicalSymbol !== undefined)).toBe(true);
  });

  test('the columns a query writes are present', () => {
    const create = BUILDER_VIEW.flow.steps.find((step) => step.operation === 'DATABASE_CREATE');
    expect(create?.store?.writtenFields).toContain('customer_email');
  });
});

describe('a reader without source entitlement', () => {
  test('receives the structure: the steps, lanes and end points all survive', () => {
    // Redaction removes provenance, never structure. A flow stripped of its
    // steps renders as an application where nothing happens to a value.
    expect(OBSERVER_VIEW.flow.steps).toHaveLength(BUILDER_VIEW.flow.steps.length);
    expect(OBSERVER_VIEW.flow.terminals).toHaveLength(BUILDER_VIEW.flow.terminals.length);
    expect(OBSERVER_VIEW.flow.edges).toHaveLength(BUILDER_VIEW.flow.edges.length);
  });

  test('receives no excerpts at all', () => {
    expect(OBSERVER_VIEW.excerpts).toEqual([]);
  });

  test('receives no repository path, in any field', () => {
    expect(OBSERVER_PAYLOAD).not.toContain('src/app/checkout/actions.ts');
    expect(OBSERVER_PAYLOAD).not.toContain('src/lib/orders-service.ts');
  });

  test('receives no branch expression and no call symbol', () => {
    expect(OBSERVER_VIEW.flow.steps.every((step) => step.condition === undefined)).toBe(true);
    expect(OBSERVER_VIEW.flow.steps.every((step) => step.technicalSymbol === undefined)).toBe(true);
    expect(OBSERVER_PAYLOAD).not.toContain('CheckoutSchema.parse');
  });

  test('keeps the plain-language summary, which is what makes the branch readable', () => {
    expect(OBSERVER_VIEW.flow.steps.some((step) => step.conditionSummary !== undefined)).toBe(true);
  });

  test('receives no column names, though it still learns that data is stored', () => {
    const create = OBSERVER_VIEW.flow.steps.find((step) => step.operation === 'DATABASE_CREATE');

    expect(create).toBeDefined();
    expect(create?.store?.entityName).toBe('orders');
    expect(create?.store?.writtenFields).toEqual([]);
    // Not just the field list: the identifier must not survive in a value
    // name, a mapping summary or a step label either.
    expect(OBSERVER_PAYLOAD).not.toContain('customer_email');
  });

  test('receives a step label that names nothing from the source', () => {
    const create = OBSERVER_VIEW.flow.steps.find((step) => step.operation === 'DATABASE_CREATE');
    expect(create?.label).toBe('Storing new data');
  });

  test('receives a mapping summary that names no field', () => {
    for (const step of OBSERVER_VIEW.flow.steps) {
      for (const mapping of step.mappings) expect(mapping.summary).not.toContain('`');
    }
  });

  test('receives a flow name that names neither the route nor the symbol', () => {
    expect(OBSERVER_VIEW.flow.name).toBe('Something submitted from a form');
  });

  test('is told a claim is evidenced without being told where', () => {
    const step = OBSERVER_VIEW.flow.steps[0];
    expect(step?.explanation.belief).toContain('Where in the source is not shown');
  });

  test('receives no unresolved literal', () => {
    expect(OBSERVER_VIEW.flow.unresolved.every((entry) => entry.target === undefined)).toBe(true);
    expect(OBSERVER_VIEW.flow.steps.every((step) => step.unresolvedTarget === undefined)).toBe(true);
  });
});

/**
 * Every flow, every non-source role, one list of forbidden strings.
 *
 * The block above checks the checkout flow field by field, which is how the
 * first leaks were found and is still the clearest way to read what the rule
 * is. It is also how the next leak gets missed: a field nobody thought of is a
 * field nobody asserted on, and the projection spreads the whole flow, so
 * anything added to the contract arrives on the wire redacted by default only
 * if somebody remembered to narrow it.
 *
 * So this sweeps instead. Every stored flow, every role with no source
 * entitlement, one payload, one list of strings that exist nowhere but in the
 * fixture's source. A new field carrying a symbol, a host, a path, a table or
 * a package fails here without anybody having to predict which field it is.
 */
describe('no source string survives into any non-source role, in any flow', () => {
  const ROLES: readonly RoleProjection[] = ['OBSERVER'];

  /** Strings that appear only in the fixture's source, one per kind of leak. */
  const FORBIDDEN = [
    // file paths
    'src/app/checkout/actions.ts',
    'src/lib/orders-service.ts',
    'src/lib/payments.ts',
    // function and schema symbols
    'createOrderRecord',
    'chargeCard',
    'listOrders',
    'CheckoutSchema',
    // entity and column names
    'customer_email',
    'amount_cents',
    // a third party the application talks to
    'api.stripe.com',
    // a package outside the snapshot
    'money-lib',
    // a request header the handler reads
    'x-customer-email',
  ];

  for (const role of ROLES) {
    test(`${role} receives none of them`, () => {
      for (const record of corpus.extraction.flows) {
        const payload = JSON.stringify(buildDataFlowView(record, { role }));

        for (const forbidden of FORBIDDEN) {
          expect(
            payload.includes(forbidden),
            `${forbidden} reached ${role} in flow ${record.flow.name}`,
          ).toBe(false);
        }
      }
    });
  }

  test('an observer is still told the shape of every flow', () => {
    // The sweep above passes trivially against an empty payload, so this is
    // the half that stops redaction being implemented as deletion.
    for (const record of corpus.extraction.flows) {
      const view = buildDataFlowView(record, { role: 'OBSERVER' });

      expect(view.flow.steps).toHaveLength(record.flow.steps.length);
      expect(view.flow.groups).toHaveLength(record.flow.groups.length);
      expect(view.flow.terminals).toHaveLength(record.flow.terminals.length);
      expect(view.flow.steps.every((step) => step.label.length > 0)).toBe(true);
      expect(view.flow.groups.every((group) => group.label.length > 0)).toBe(true);
      expect(view.flow.terminals.every((terminal) => terminal.label.length > 0)).toBe(true);
    }
  });

  test('a builder still receives the same strings, so the sweep is not vacuous', () => {
    const all = corpus.extraction.flows
      .map((record) => JSON.stringify(buildDataFlowView(record, { role: 'BUILDER' })))
      .join('');

    for (const forbidden of FORBIDDEN) expect(all).toContain(forbidden);
  });

  test('a hidden control carrying a literal never reaches an observer', () => {
    // `defaultValue` is the one field that carries a *value* out of the source
    // rather than a name, so a hidden input holding a token is a leak that no
    // amount of name-based redaction upstream would catch.
    const HIDDEN_LITERAL = 'placeholder-token-not-a-real-credential';

    const builderSees = corpus.extraction.flows.some((record) =>
      buildDataFlowView(record, { role: 'BUILDER' }).flow.inputs.some(
        (input) => input.defaultValue === HIDDEN_LITERAL,
      ),
    );
    // Without this the assertion below passes against a corpus that simply has
    // no literal in it.
    expect(builderSees).toBe(true);

    for (const record of corpus.extraction.flows) {
      const payload = JSON.stringify(buildDataFlowView(record, { role: 'OBSERVER' }));
      expect(payload).not.toContain(HIDDEN_LITERAL);
    }
  });

  test('the route a flow belongs to is withheld consistently', () => {
    // The catalogue row withheld this and the detail view did not, so opening
    // a flow showed the route the list had just refused to show.
    for (const record of corpus.extraction.flows) {
      const view = buildDataFlowView(record, { role: 'OBSERVER' });
      expect(view.flow.routePattern).toBeUndefined();
    }
  });
});

describe('configuration values', () => {
  test('are never quoted: the value itself reaches nobody', () => {
    // The extractor reads the name of the environment variable and never its
    // contents, so there is nothing to leak — and the source of the fixture
    // does not contain the value either.
    for (const payload of [BUILDER_PAYLOAD, OBSERVER_PAYLOAD]) {
      expect(payload).not.toContain('sk_test');
      expect(payload).not.toContain('=sk');
    }
  });

  test('are named for a reader entitled to source, and not for anyone else', () => {
    expect(BUILDER_PAYLOAD).toContain('STRIPE_SECRET_KEY');
    expect(OBSERVER_PAYLOAD).not.toContain('STRIPE_SECRET_KEY');
  });

  test('still appear as an input, so the flow does not hide that one is used', () => {
    const configuration = BUILDER_VIEW.flow.inputs.filter(
      (input) => input.source === 'CONFIGURATION',
    );
    const observerConfiguration = OBSERVER_VIEW.flow.inputs.filter(
      (input) => input.source === 'CONFIGURATION',
    );

    expect(configuration.length).toBeGreaterThan(0);
    expect(observerConfiguration.length).toBe(configuration.length);
    expect(observerConfiguration[0]?.technicalName).toBe('a configuration value');
  });

  test('carry the limitation that says the value itself is withheld', () => {
    const value = BUILDER_VIEW.flow.values.find((entry) => entry.sensitive);
    expect(value?.limitationCodes).toContain('DATA_FLOW_CONFIGURATION_VALUE_DESCRIBED_NOT_SHOWN');
  });
});

describe('secret-looking source', () => {
  const withSecret = buildDataFlowCorpus([
    ...sourceFiles(),
    file('.env', [`EXAMPLE_TOKEN=${PLACEHOLDER_VALUE}`]),
    file('src/app/api/keys/route.ts', [
      'export async function POST(request) {',
      '  const body = await request.json();',
      `  const apiKey = '${PLACEHOLDER_VALUE}';`,
      '  const response = await fetch("https://api.example.com/charge", {',
      '    method: "POST",',
      '    headers: { Authorization: `Bearer ${apiKey}` },',
      '    body: JSON.stringify(body),',
      '  });',
      '  return Response.json(await response.json());',
      '}',
    ]),
  ]);

  const payload = JSON.stringify(withSecret.extraction.flows);

  test('a value assigned to a credential-shaped name never reaches a stored excerpt', () => {
    expect(payload).not.toContain(PLACEHOLDER_VALUE);
  });

  test('the excerpt that would have held it records that it was redacted', () => {
    const codes = withSecret.extraction.flows.flatMap((record) =>
      record.excerpts.flatMap((excerpt) => excerpt.limitationCodes),
    );
    expect(codes).toContain('EXCERPT_REDACTED_CREDENTIAL');
  });

  test('an env file is never parsed, so its contents cannot be traced at all', () => {
    // The extractor parses code and nothing else. The assertion is on the
    // payload rather than on the parser, because what matters is that the
    // contents never leave.
    expect(payload).not.toContain('EXAMPLE_TOKEN=');
  });
});

describe('every excerpt is bounded', () => {
  test('no stored excerpt exceeds the store’s contract', () => {
    for (const record of corpus.extraction.flows) {
      for (const excerpt of record.excerpts) {
        expect((excerpt.text ?? '').length).toBeLessThanOrEqual(4000);
        expect(excerpt.excerptStartLine).toBeLessThanOrEqual(excerpt.startLine);
        expect(excerpt.endLine).toBeGreaterThanOrEqual(excerpt.startLine);
      }
    }
  });

  test('an excerpt that could not be made safe is absent rather than blank', () => {
    for (const record of corpus.extraction.flows) {
      for (const excerpt of record.excerpts) {
        if (excerpt.text === undefined) continue;
        expect(excerpt.text.length).toBeGreaterThan(0);
      }
    }
  });
});
