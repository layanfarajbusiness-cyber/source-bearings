/**
 * The shape of a finding, and the rules that shape enforces.
 *
 * Every assertion here protects a property something downstream depends on
 * silently. A fingerprint that is not stable breaks snapshot comparison and
 * every annotation attached to it; a classification ceiling with a hole in it
 * lets an analyzer promote a guess to a defect; a finding with no plain
 * explanation reaches a non-coder as a blank.
 *
 * The one worth reading twice is the coverage demotion. A confirmed defect
 * rests on having read the whole domain it concerns, and a snapshot that read
 * half of it cannot prove a route is missing — it can only say it did not find
 * one. That demotion is the difference between a product that is careful and
 * one that is confidently wrong on a partial scan.
 */
import { describe, expect, test } from 'vitest';

import {
  GAP_CATEGORIES,
  GAP_CLASSIFICATIONS,
  GAP_LIFECYCLE_STATES,
  GAPS_MODEL_VERSION,
} from '../../../packages/contracts/src';
import type { GapSubcategory, KnowledgeDomainCoverage } from '../../../packages/contracts/src';
import {
  classificationCeiling,
  gapFingerprint,
  resolveClassification,
  rootCauseFingerprint,
  unresolvedKey,
} from '../../../packages/domain/src/application-knowledge';
import { buildGapCorpus } from './corpus';

const ANALYSIS = buildGapCorpus().analysis;

const AVAILABLE: KnowledgeDomainCoverage[] = [
  { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
  { domain: 'ACTIONS', state: 'AVAILABLE', limitationCodes: [] },
];

const PARTIAL: KnowledgeDomainCoverage[] = [
  { domain: 'ROUTES', state: 'PARTIAL', limitationCodes: ['ROUTES_TRUNCATED'] },
  { domain: 'ACTIONS', state: 'AVAILABLE', limitationCodes: [] },
];

describe('the finding contract', () => {
  test('every finding carries everything the interface reads', () => {
    expect(ANALYSIS.findings.length).toBeGreaterThan(0);

    for (const finding of ANALYSIS.findings) {
      expect(finding.id).toContain(finding.fingerprint);
      expect(finding.fingerprint).toMatch(/^[0-9a-f]{16}$/);
      expect(finding.rootCauseFingerprint).toMatch(/^[0-9a-f]{16}$/);
      expect(GAP_CATEGORIES).toContain(finding.category);
      expect(GAP_CLASSIFICATIONS).toContain(finding.classification);
      expect(GAP_LIFECYCLE_STATES).toContain(finding.lifecycle);

      // A non-coder reads the first of these and never sees the second. Both
      // are composed by the analysis, so neither can be blank.
      expect(finding.title.length).toBeGreaterThan(10);
      expect(finding.explanation.length).toBeGreaterThan(40);
      expect(finding.technicalExplanation.length).toBeGreaterThan(10);
      expect(finding.impactExplanation.length).toBeGreaterThan(20);

      expect(finding.confidence).toBeGreaterThanOrEqual(0);
      expect(finding.confidence).toBeLessThanOrEqual(1);
      expect(finding.requiredCoverage.length).toBeGreaterThan(0);
      expect(finding.analyzerId).toBe('builder-only.gaps');
      expect(finding.analyzerVersion).toBe('1.0.0');
    }
  });

  test('a plain explanation never names a file path', () => {
    for (const finding of ANALYSIS.findings) {
      // The plain wording is what a reader without source entitlement sees. A
      // path in it would survive redaction, because redaction swaps the
      // technical wording for a stand-in and never edits prose.
      expect(finding.explanation).not.toMatch(/\.tsx?\b/);
      expect(finding.explanation).not.toMatch(/\bsrc\//);
      expect(finding.title).not.toMatch(/\bsrc\//);
    }
  });

  test('the model version is the one the contract declares', () => {
    expect(GAPS_MODEL_VERSION).toBe('1.0.0');
  });
});

describe('fingerprints', () => {
  test('the same problem produces the same fingerprint whatever the wording', () => {
    const first = gapFingerprint({
      category: 'BROKEN_REFERENCE',
      subcategory: 'LINK_TO_MISSING_ROUTE',
      subjectKeys: ['sub_a', unresolvedKey('/chekout')],
    });
    const second = gapFingerprint({
      category: 'BROKEN_REFERENCE',
      subcategory: 'LINK_TO_MISSING_ROUTE',
      // The other order. Two analyzers reaching one conclusion from opposite
      // ends must not produce two rows.
      subjectKeys: [unresolvedKey('/chekout'), 'sub_a'],
    });

    expect(first).toBe(second);
  });

  test('a different subject produces a different fingerprint', () => {
    const first = gapFingerprint({
      category: 'BROKEN_REFERENCE',
      subcategory: 'LINK_TO_MISSING_ROUTE',
      subjectKeys: ['sub_a'],
    });
    const second = gapFingerprint({
      category: 'BROKEN_REFERENCE',
      subcategory: 'LINK_TO_MISSING_ROUTE',
      subjectKeys: ['sub_b'],
    });

    expect(first).not.toBe(second);
  });

  test('an unresolved literal cannot collide with a subject of the same name', () => {
    expect(
      gapFingerprint({
        category: 'BROKEN_REFERENCE',
        subcategory: 'LINK_TO_MISSING_ROUTE',
        subjectKeys: ['/checkout'],
      }),
    ).not.toBe(
      gapFingerprint({
        category: 'BROKEN_REFERENCE',
        subcategory: 'LINK_TO_MISSING_ROUTE',
        subjectKeys: [unresolvedKey('/checkout')],
      }),
    );
  });

  test('a root cause is coarser than the findings that name it', () => {
    const cause = rootCauseFingerprint({
      causeFamily: 'MISSING_TARGET',
      causeSubjectKey: unresolvedKey('submitOrder'),
    });

    // The same cause reached from two different places is one key. That is
    // what makes "one missing action, four impacts" one row.
    expect(
      rootCauseFingerprint({
        causeFamily: 'MISSING_TARGET',
        causeSubjectKey: unresolvedKey('submitOrder'),
      }),
    ).toBe(cause);

    expect(
      rootCauseFingerprint({
        causeFamily: 'MISSING_TARGET',
        causeSubjectKey: unresolvedKey('somethingElse'),
      }),
    ).not.toBe(cause);
  });

  test('the whole analysis is deterministic for one snapshot', () => {
    const again = buildGapCorpus().analysis;

    expect(again.findings.map((finding) => finding.fingerprint)).toEqual(
      ANALYSIS.findings.map((finding) => finding.fingerprint),
    );
    expect(again.duplication.map((candidate) => candidate.id)).toEqual(
      ANALYSIS.duplication.map((candidate) => candidate.id),
    );
    expect(again.reconciliation.map((record) => record.id)).toEqual(
      ANALYSIS.reconciliation.map((record) => record.id),
    );
  });
});

describe('the classification ceiling', () => {
  test('every subcategory a finding carries has a ceiling', () => {
    for (const finding of ANALYSIS.findings) {
      expect(classificationCeiling(finding.subcategory)).toBeDefined();
    }
  });

  test('an analyzer cannot claim more than its subcategory allows', () => {
    // A missing-state observation proposing a confirmed defect is capped. This
    // is the rule that stops a confident sentence becoming a confident claim.
    const resolved = resolveClassification({
      subcategory: 'ERROR_RESPONSE_WITHOUT_PRESENTATION',
      proposed: 'CONFIRMED_DEFECT',
      requiredCoverage: ['ROUTES'],
      coverage: AVAILABLE,
    });

    expect(resolved.classification).toBe('PROBABLE_CONCERN');
  });

  test('an analyzer may claim less than its ceiling', () => {
    const resolved = resolveClassification({
      subcategory: 'LINK_TO_MISSING_ROUTE',
      proposed: 'PROBABLE_CONCERN',
      requiredCoverage: ['ROUTES'],
      coverage: AVAILABLE,
    });

    expect(resolved.classification).toBe('PROBABLE_CONCERN');
  });

  test('partial coverage demotes a confirmed defect to a concern', () => {
    const resolved = resolveClassification({
      subcategory: 'LINK_TO_MISSING_ROUTE',
      proposed: 'CONFIRMED_DEFECT',
      requiredCoverage: ['ROUTES'],
      coverage: PARTIAL,
    });

    expect(resolved.classification).toBe('PROBABLE_CONCERN');
    expect(resolved.limitationCodes).toContain('ROUTES_PARTIALLY_COVERED');
  });

  test('missing coverage is treated as unavailable rather than as available', () => {
    const resolved = resolveClassification({
      subcategory: 'LINK_TO_MISSING_ROUTE',
      proposed: 'CONFIRMED_DEFECT',
      requiredCoverage: ['DATA_FLOW'],
      coverage: AVAILABLE,
    });

    expect(resolved.classification).toBe('PROBABLE_CONCERN');
    expect(resolved.limitationCodes).toContain('DATA_FLOW_NOT_COVERED');
  });

  test('incomplete coverage never promotes an observation', () => {
    // The demotion only goes downwards. An informational observation on a
    // partially analysed domain is still informational.
    const resolved = resolveClassification({
      subcategory: 'NO_EVIDENCED_FRONTEND_CALLER',
      proposed: 'INFORMATIONAL',
      requiredCoverage: ['ROUTES'],
      coverage: PARTIAL,
    });

    expect(resolved.classification).toBe('INFORMATIONAL');
  });

  test('no subcategory in use lets a missing-state claim become a defect', () => {
    const stateSubcategories: GapSubcategory[] = [
      'ERROR_RESPONSE_WITHOUT_PRESENTATION',
      'VALIDATION_REJECTION_WITHOUT_MESSAGE',
      'ASYNC_SUBMISSION_WITHOUT_PENDING_STATE',
      'EMPTY_BRANCH_WITHOUT_CONTENT',
      'RETRY_WITHOUT_TARGET',
      'PERMISSION_DENIAL_WITHOUT_STATE',
    ];

    for (const subcategory of stateSubcategories) {
      expect(classificationCeiling(subcategory)).not.toBe('CONFIRMED_DEFECT');
    }
  });

  test('a backend with no caller can never be a defect', () => {
    expect(classificationCeiling('NO_EVIDENCED_FRONTEND_CALLER')).toBe('INFORMATIONAL');
  });
});
