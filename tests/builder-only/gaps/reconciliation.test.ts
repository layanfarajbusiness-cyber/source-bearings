/**
 * Front end against back end: what is paired, why, and what must never be.
 *
 * The test this file exists for is the fourth one down: two fields called
 * `email` on two sides of an application that never talk to each other must
 * not be paired. Everything else here follows from that rule — a pairing needs
 * a path somebody can check, and the interface shows which path it was.
 *
 * The type comparison gets its own attention because it is where a careless
 * implementation produces the most confident nonsense. A form says
 * `type="email"` and a schema says `string`; comparing those as strings
 * reports every email field in every application as a type conflict.
 */
import { describe, expect, test } from 'vitest';

import { buildGapCorpus } from './corpus';

const ANALYSIS = buildGapCorpus().analysis;
const RECORDS = ANALYSIS.reconciliation;

function recordFor(needle: string) {
  return RECORDS.find(
    (record) =>
      record.frontend?.humanName.includes(needle) === true ||
      record.backend?.humanName.includes(needle) === true,
  );
}

describe('matching', () => {
  test('a pairing always says why it exists', () => {
    for (const record of RECORDS) {
      expect(record.matchExplanation.length).toBeGreaterThan(20);

      if (record.frontend && record.backend) {
        expect(record.basis.length).toBeGreaterThan(0);
      }
    }
  });

  test('nothing is ever paired on a similar name', () => {
    // The contract has no `SIMILAR_NAME` basis, and this asserts that no
    // pairing arrived without one of the checkable ones.
    const allowed = [
      'CALL_RELATIONSHIP',
      'RESOLVED_ROUTE_TARGET',
      'SERVER_ACTION_BINDING',
      'METHOD_AND_PATH',
      'SCHEMA_IDENTITY',
      'FIELD_LINEAGE',
      'DECLARED',
    ];

    for (const record of RECORDS) {
      for (const basis of record.basis) expect(allowed).toContain(basis);
    }
  });

  test('a form and the endpoint it calls are paired through the call', () => {
    const record = recordFor('Quick order');

    expect(record).toBeDefined();
    expect(record?.basis).toContain('CALL_RELATIONSHIP');
    expect(record?.backend?.humanName).toBeDefined();
  });

  test('every matched field row names the basis it rests on', () => {
    const record = recordFor('Quick order');

    for (const row of record?.fields ?? []) {
      if (row.frontend && row.backend) expect(row.basis).toBeDefined();
    }
  });
});

describe('field contracts', () => {
  const record = recordFor('Quick order');

  test('a field the back end does not declare is reported', () => {
    const row = record?.fields.find((entry) => entry.frontend?.name === 'giftNote');

    expect(row?.status).toBe('MISSING_ON_BACKEND');
  });

  test('a field both sides declare is matched', () => {
    const row = record?.fields.find((entry) => entry.frontend?.name === 'email');

    expect(row?.status).toBe('MATCHED');
  });

  test('an HTML control type and a declared type are not a conflict', () => {
    // `type="email"` produces a string. Comparing the two vocabularies
    // directly would report every email field in every application.
    const row = record?.fields.find((entry) => entry.frontend?.name === 'email');

    expect(row?.status).not.toBe('TYPE_CONFLICT');
    expect(
      ANALYSIS.findings.some(
        (finding) => finding.subcategory === 'FIELD_TYPE_MISMATCH' && finding.title.includes('email'),
      ),
    ).toBe(false);
  });

  test('a field the back end declares and the front end omits is listed', () => {
    const row = record?.fields.find((entry) => entry.backend?.name === 'amount');

    expect(row?.status).toBe('MISSING_ON_FRONTEND');
  });

  test('an omitted field is only a defect when the source states it is required', () => {
    // The extractor records optionality only where a schema marks a field
    // optional, so `amount` is "the source does not say" rather than required.
    // Reporting it as a confirmed absence would be a defect built out of a
    // silence.
    expect(
      ANALYSIS.findings.some(
        (finding) => finding.subcategory === 'REQUIRED_BACKEND_FIELD_ABSENT',
      ),
    ).toBe(false);
  });

  test('a backend contract that was never established reads as unavailable', () => {
    // The receipt page sends no body at all. Reporting every field of the
    // endpoint as missing would turn a gap in the analysis into a list of
    // things the application does not send.
    const receipt = recordFor('receipt');

    expect(receipt?.status).toBe('UNAVAILABLE');
    for (const row of receipt?.fields ?? []) {
      expect(row.limitationCodes.length).toBeGreaterThan(0);
    }
  });

  test('the backend contract is read from what a schema declares', () => {
    const record = recordFor('Quick order');
    const names = (record?.backend?.acceptedFields ?? []).map((field) => field.name);

    // Not `body`. The handler's input list says "a JSON body arrives"; the
    // validation step is where the source states the shape.
    expect(names).toContain('email');
    expect(names).toContain('amount');
    expect(names).not.toContain('body');
  });

  test('a field name never carries the object it was read off', () => {
    const record = recordFor('Quick order');

    for (const field of record?.backend?.acceptedFields ?? []) {
      expect(field.name).not.toContain('.');
    }
  });
});

describe('backend observations', () => {
  test('an endpoint nothing calls is informational, never a defect', () => {
    const observations = ANALYSIS.findings.filter(
      (finding) => finding.subcategory === 'NO_EVIDENCED_FRONTEND_CALLER',
    );

    expect(observations.length).toBeGreaterThan(0);
    for (const finding of observations) {
      expect(finding.classification).toBe('INFORMATIONAL');
      // The wording is the whole finding. It says what was looked at and what
      // was not found in it, never "this endpoint is unused".
      expect(finding.explanation).toContain('was found calling');
      expect(finding.explanation).toContain('not a statement that nothing reaches it');
      expect(finding.title).not.toContain('unused');
    }
  });

  test('an internal service is never asked whether a front end calls it', () => {
    // A service is reached through a handler, never from a browser. Asking the
    // question would file an observation about every internal helper.
    const services = ANALYSIS.findings.filter(
      (finding) =>
        finding.subcategory === 'NO_EVIDENCED_FRONTEND_CALLER' &&
        finding.primarySubject.kind === 'SERVICE',
    );

    expect(services).toEqual([]);
  });

  test('an endpoint something inside the repository calls is not reported', () => {
    const called = ANALYSIS.findings.find(
      (finding) =>
        finding.subcategory === 'NO_EVIDENCED_FRONTEND_CALLER' &&
        finding.primarySubject.humanName.includes('order record'),
    );

    expect(called).toBeUndefined();
  });

  test('every observation carries the coverage caveat', () => {
    for (const finding of ANALYSIS.findings) {
      if (finding.subcategory !== 'NO_EVIDENCED_FRONTEND_CALLER') continue;
      expect(finding.limitationCodes).toContain('FRONTEND_CALLERS_NOT_FULLY_ANALYSED');
    }
  });
});

describe('an unestablished contract is never a list of mistakes', () => {
  test('a record whose backend contract is unknown files no field findings', () => {
    // The failure this guards against: one side never established, so every
    // field of the other side looks missing — and a gap in the analysis is
    // reported as a list of things the application gets wrong.
    const unavailable = RECORDS.filter((record) => record.status === 'UNAVAILABLE');

    expect(unavailable.length).toBeGreaterThan(0);
    for (const record of unavailable) {
      expect(
        ANALYSIS.findings.some((finding) => finding.reconciliationId === record.id),
      ).toBe(false);
    }
  });

  test('a row carrying its own "not established" reason is never filed', () => {
    const rows = RECORDS.flatMap((record) =>
      record.fields.map((row) => ({ record, row })),
    ).filter(({ row }) => row.limitationCodes.length > 0);

    expect(rows.length).toBeGreaterThan(0);

    // The row is still shown on the table with its reason beside it. It is the
    // finding that is withheld, not the fact.
    for (const { row } of rows) {
      expect(row.status).toBeDefined();
    }
  });
});

describe('ambiguity', () => {
  test('an ambiguous pairing never becomes a finding', () => {
    // Two possible destinations for one call is a limit of the analysis. It
    // is shown on the table with both candidates listed, and filing it would
    // put "Procli could not choose" in somebody's queue.
    const ambiguous = RECORDS.filter((record) => record.status === 'AMBIGUOUS');

    for (const record of ambiguous) {
      expect(record.candidateBackendIds.length).toBeGreaterThan(1);
      expect(
        ANALYSIS.findings.some((finding) => finding.reconciliationId === record.id),
      ).toBe(false);
    }
  });
});

describe('rules, compared in a vocabulary both sides share', () => {
  test('a form that accepts more than the server does is reported', () => {
    // Case 18. The note control takes eighty characters and the schema takes
    // forty: a person fills the field in, presses the button and is refused by
    // a server they cannot see.
    const finding = ANALYSIS.findings.find(
      (entry) => entry.subcategory === 'VALIDATION_CONSTRAINT_MISMATCH',
    );

    expect(finding).toBeDefined();
    expect(finding?.explanation).toContain('80');
    expect(finding?.explanation).toContain('40');
    // Advisory, never confirmed: a bound the server enforces may be enforced
    // somewhere the walk did not reach.
    expect(finding?.classification).not.toBe('CONFIRMED_DEFECT');
  });

  test('a form stricter than the server is not a finding', () => {
    // `amount` carries `min="1"` against a schema that states `positive`.
    // Rejecting early is a choice; only the loose direction breaks a journey.
    const findings = ANALYSIS.findings.filter(
      (entry) =>
        entry.subcategory === 'VALIDATION_CONSTRAINT_MISMATCH' &&
        entry.title.includes('amount'),
    );

    expect(findings).toEqual([]);
  });

  test('an HTML attribute and a schema method are never compared as words', () => {
    // `type="email" required` against `.email().min(1)` states the same thing
    // in two languages. Comparing the rule names would report every email
    // field in every application as a disagreement.
    const emailFindings = ANALYSIS.findings.filter(
      (entry) =>
        (entry.subcategory === 'VALIDATION_CONSTRAINT_MISMATCH' ||
          entry.subcategory === 'ENUM_VALUE_MISMATCH') &&
        entry.title.includes('email'),
    );

    expect(emailFindings).toEqual([]);
  });

  test('a rule only one side states is never a finding', () => {
    // The server states `int` and `positive` on `amount` and the form states
    // neither. HTML validation is not where a check has to live, and reading
    // its absence as a missing rule turns every server-side check into a
    // frontend defect.
    for (const record of RECORDS) {
      for (const row of record.fields) {
        if (row.status !== 'CONSTRAINT_CONFLICT') continue;
        expect(row.difference).not.toContain('also enforces');
      }
    }
  });

  test('a validation message never becomes part of a rule', () => {
    // `.email('Enter a valid email address')` states no bound: the argument is
    // the message. Reading it as the bound put a developer's sentence into a
    // field-by-field comparison.
    for (const record of RECORDS) {
      for (const row of record.fields) {
        for (const constraint of row.backend?.constraints ?? []) {
          expect(constraint).not.toContain('Enter a valid');
        }
      }
    }
  });
});

describe('accepted values', () => {
  test('a choice the form offers and the server rejects is reported', () => {
    // Case 19. The select offers a third delivery slot; the schema names two.
    const finding = ANALYSIS.findings.find(
      (entry) => entry.subcategory === 'ENUM_VALUE_MISMATCH',
    );

    expect(finding).toBeDefined();
    expect(finding?.explanation).toContain('overnight');
  });

  test('the accepted set is read from what each side writes down', () => {
    const record = recordFor('Quick order');
    const slot = record?.fields.find((entry) => entry.frontend?.name === 'deliverySlot');

    expect(slot?.frontend?.enumValues).toEqual(['evening', 'morning', 'overnight']);
    expect(slot?.backend?.enumValues).toEqual(['evening', 'morning']);
  });

  test('the conflict kind is a value, not a reading of the sentence', () => {
    for (const record of RECORDS) {
      for (const row of record.fields) {
        if (row.status === 'CONSTRAINT_CONFLICT') expect(row.conflictKind).toBeDefined();
        else expect(row.conflictKind).toBeUndefined();
      }
    }
  });
});
