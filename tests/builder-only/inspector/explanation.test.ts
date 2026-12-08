/**
 * The explanation system, checked for the two things that make it worth having.
 *
 * It is deterministic: the same facts produce the same sentence, every time.
 * An interface whose wording moves is one a reader cannot learn, and — worse —
 * one whose tests can only assert loosely, which is how an interface starts
 * saying something slightly wrong without anybody noticing.
 *
 * And it is grounded: no claim reaches a reader without either evidence or a
 * named limitation. That is the product promise in a single assertion.
 */
import { describe, expect, test } from 'vitest';

import {
  DERIVATION_TERMS,
  GLOSSARY,
  GLOSSARY_TERMS,
  defineTerm,
  termsIn,
} from '../../../apps/web/src/features/builder-only/inspector/glossary';
import {
  isRecognisedLimitation,
  readLimitation,
  readLimitations,
} from '../../../apps/web/src/features/builder-only/inspector/limitation-language';
import {
  NO_EVIDENCE_RECORDED,
  derivationPhrase,
  derivationTerm,
  explain,
  isGrounded,
} from '../../../apps/web/src/features/builder-only/inspector/explanation';

describe('the glossary', () => {
  test('defines every term it names, in a sentence rather than a synonym', () => {
    for (const term of GLOSSARY_TERMS) {
      expect(GLOSSARY[term].length).toBeGreaterThan(30);
      expect(GLOSSARY[term]).toMatch(/\.$/);
    }
  });

  test('defines all five derivation words, so a claim can always explain its own qualifier', () => {
    for (const derivation of ['PROVEN', 'RESOLVED', 'INFERRED', 'UNKNOWN', 'BROKEN'] as const) {
      expect(defineTerm(DERIVATION_TERMS[derivation])).toBeDefined();
    }
  });

  test('looks a term up whatever case it is written in', () => {
    expect(defineTerm('Server Action')).toBe(GLOSSARY['server action']);
    expect(defineTerm('  route ')).toBe(GLOSSARY.route);
  });

  test('defines nothing it was not given a definition for', () => {
    expect(defineTerm('hydration')).toBeUndefined();
    expect(defineTerm('constructor')).toBeUndefined();
    expect(defineTerm('__proto__')).toBeUndefined();
  });

  test('finds the terms a sentence actually uses, and no others', () => {
    expect(termsIn('This is a component inside a layout.')).toEqual(['component', 'layout']);
    expect(termsIn('The source wires this to a server action.')).toContain('server action');
    expect(termsIn('Nothing technical is said here at all.')).toEqual([]);
  });
});

describe('limitation codes, said in words', () => {
  test('gives a recognised code its own sentence and keeps the code', () => {
    const reading = readLimitation('DYNAMIC_TEXT_CONTENT');

    expect(reading.recognised).toBe(true);
    expect(reading.code).toBe('DYNAMIC_TEXT_CONTENT');
    expect(reading.sentence).toContain('data the application loads');
  });

  test('gives an unknown code an honest sentence rather than shouting the code', () => {
    const reading = readLimitation('SOME_FUTURE_EXTRACTOR_LIMIT');

    expect(reading.recognised).toBe(false);
    // Named, so a reader can still quote it, and framed as a limitation of
    // Source Bearings rather than a fault in the application.
    expect(reading.sentence).toContain('SOME_FUTURE_EXTRACTOR_LIMIT');
    expect(reading.sentence).toContain('Source Bearings');
  });

  test('reads each code once, in the order given', () => {
    const readings = readLimitations(['EXCERPT_TRUNCATED', 'DYNAMIC_TEXT_CONTENT', 'EXCERPT_TRUNCATED']);

    expect(readings.map((reading) => reading.code)).toEqual([
      'EXCERPT_TRUNCATED',
      'DYNAMIC_TEXT_CONTENT',
    ]);
  });

  test('says of every recognised code what Source Bearings did, not what the application does', () => {
    // The distinction this section exists for. A sentence that reads as a bug
    // report about the customer's application would send them looking for a
    // fault that is not there.
    const codes = [
      'COMPONENT_NOT_RESOLVED',
      'DYNAMIC_ELEMENT_TAG',
      'NAVIGATION_TARGET_NOT_RESOLVED',
      'EXCERPT_WITHHELD_KEY_MATERIAL',
    ];

    for (const code of codes) {
      expect(isRecognisedLimitation(code)).toBe(true);
      expect(readLimitation(code).sentence).toMatch(/Source Bearings|not analysed|is not shown|were not|was not|could not|not spelled|no equivalent/);
    }
  });
});

describe('an explanation', () => {
  test('carries the claim, the derivation and the evidence behind it', () => {
    const explanation = explain({
      claim: 'The source wires this control to the checkout route.',
      derivation: 'RESOLVED',
      evidenceIds: ['ev_1'],
    });

    expect(explanation.claim).toBe('The source wires this control to the checkout route.');
    expect(explanation.derivation).toBe('RESOLVED');
    expect(explanation.evidenceIds).toEqual(['ev_1']);
    expect(isGrounded(explanation)).toBe(true);
  });

  test('is not grounded when nothing backs it — the state `explain` refuses to produce', () => {
    // Built by hand rather than through `explain`, which is what makes the
    // assertion mean something: the builder's job is to make this shape
    // unreachable, so the predicate has to be able to recognise it.
    expect(
      isGrounded({
        claim: 'This is a heading.',
        derivation: 'PROVEN',
        evidenceIds: [],
        limitations: [],
        terms: [],
      }),
    ).toBe(false);
  });

  test('admits when nothing backs it rather than passing a bare assertion through', () => {
    const explanation = explain({ claim: 'This is a heading.', derivation: 'PROVEN' });

    expect(explanation.limitations.map((limitation) => limitation.code)).toEqual([
      NO_EVIDENCE_RECORDED,
    ]);
    expect(isGrounded(explanation)).toBe(true);
  });

  test('is grounded by a named limitation when there is no evidence to give', () => {
    const explanation = explain({
      claim: 'Source Bearings could not follow this destination.',
      derivation: 'UNKNOWN',
      limitationCodes: ['NAVIGATION_TARGET_NOT_RESOLVED'],
    });

    expect(explanation.evidenceIds).toEqual([]);
    expect(explanation.limitations[0]?.recognised).toBe(true);
  });

  test('produces the same explanation twice for the same facts', () => {
    const input = {
      claim: 'This layout wraps every page in this route group.',
      derivation: 'PROVEN' as const,
      evidenceIds: ['ev_2', 'ev_3'],
      limitationCodes: ['EXCERPT_TRUNCATED'],
    };

    expect(explain(input)).toEqual(explain(input));
  });

  test('offers a definition for every glossary word its claim uses', () => {
    const explanation = explain({
      claim: 'This component is shown by a condition in the layout.',
      derivation: 'PROVEN',
      evidenceIds: ['ev_4'],
    });

    expect(explanation.terms).toContain('component');
    expect(explanation.terms).toContain('condition');
    for (const term of explanation.terms) expect(defineTerm(term)).toBeDefined();
  });

  test('says each derivation state as a sentence about the analysis', () => {
    expect(derivationPhrase('PROVEN')).toContain('source states this directly');
    expect(derivationPhrase('UNKNOWN')).toContain('without running the application');
    expect(derivationPhrase('BROKEN')).toContain('does not contain');
    expect(defineTerm(derivationTerm('INFERRED'))).toBeDefined();
  });
});
