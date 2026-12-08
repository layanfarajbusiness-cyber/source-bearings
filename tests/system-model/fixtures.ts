/**
 * Builders for system-model bundles.
 *
 * Defaults describe a small, fully-readable system. A test asserting a degraded
 * model has to say which domain degraded, which keeps the honest-count
 * assertions meaningful.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SourceEvidenceRef,
  SystemModelBundle,
} from '../../packages/domain/src/system-model';
import { allSystemDomainsAvailable } from '../../packages/domain/src/system-model';

export function repositoryEvidence(
  overrides: Partial<SourceEvidenceRef> = {},
): SourceEvidenceRef {
  return {
    id: 'ev_1',
    origin: 'REPOSITORY',
    label: 'Route definition',
    snapshotId: 'snp_1',
    commitSha: 'abc1234',
    path: 'apps/web/src/app/checkout/page.tsx',
    contentHash: 'hash',
    startLine: 12,
    endLine: 40,
    extractorId: 'next-app-router',
    extractorVersion: '2.4.0',
    confidence: 'HIGH',
    limitationCodes: [],
    ...overrides,
  };
}

export function runtimeEvidence(overrides: Partial<SourceEvidenceRef> = {}): SourceEvidenceRef {
  return repositoryEvidence({
    id: 'ev_runtime',
    origin: 'RUNTIME',
    label: 'Observed request',
    path: undefined,
    startLine: undefined,
    scenario: { environment: 'staging', actor: 'shopper', observedAt: '2026-07-30T10:00:00.000Z' },
    ...overrides,
  });
}

export function subject(overrides: Partial<CanonicalSystemSubject> = {}): CanonicalSystemSubject {
  return {
    id: 'sub_route',
    subjectType: 'ROUTE',
    canonicalKey: 'route:app:next:GET:/checkout/confirm',
    humanName: 'Confirm payment',
    technicalName: '/checkout/confirm',
    origin: 'REPOSITORY',
    confidence: 'HIGH',
    lifecycleState: 'ACTIVE',
    evidence: [repositoryEvidence()],
    limitationCodes: [],
    snapshotId: 'snp_1',
    ...overrides,
  };
}

export function relationship(
  overrides: Partial<CanonicalSystemRelationship> = {},
): CanonicalSystemRelationship {
  return {
    id: 'rel_1',
    sourceSubjectId: 'sub_route',
    targetSubjectId: 'sub_service',
    relationshipType: 'CALLS',
    origin: 'REPOSITORY',
    confidence: 'HIGH',
    evidence: [repositoryEvidence({ limitationCodes: ['CALL_EXPRESSION'] })],
    direction: 'DIRECTED',
    runtimeObserved: false,
    inferred: false,
    limitationCodes: [],
    ...overrides,
  };
}

export function bundle(overrides: Partial<SystemModelBundle> = {}): SystemModelBundle {
  return {
    tenantId: 'ten_1',
    projectId: 'prj_1',
    projectName: 'Northwind Storefront',
    snapshot: { snapshotId: 'snp_1', commitSha: 'abc1234', branch: 'main' },
    latestSnapshot: { snapshotId: 'snp_1', commitSha: 'abc1234', branch: 'main' },
    modelVersion: 'system-1.0.0',
    extractedAt: '2026-07-31T08:00:00.000Z',
    subjects: [],
    relationships: [],
    declarations: [],
    extractors: [
      {
        extractorId: 'next-app-router',
        extractorVersion: '2.4.0',
        subjectTypes: ['ROUTE'],
        outcome: 'SUCCEEDED',
        expectedSubjects: 10,
        extractedSubjects: 10,
      },
    ],
    findings: [],
    domains: allSystemDomainsAvailable(),
    calculatedAt: '2026-07-31T08:00:00.000Z',
    ...overrides,
  };
}
