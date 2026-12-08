/**
 * Turning reconciliation records into findings a reader can act on.
 *
 * Separate from the reconciliation engine on purpose. The engine answers "do
 * these two agree?", which is a factual question with an evidence trail. This
 * file answers "is that worth telling somebody about?", which is a product
 * judgement — and keeping them apart means the judgement can be argued with,
 * changed and tested without touching the evidence.
 *
 * Two judgements carry most of the weight.
 *
 * A backend capability nothing reaches is an **observation**, never a defect,
 * and the wording says so in full. It may serve a mobile client, a partner, a
 * script, or code this snapshot did not read. Upgrading it would need a
 * declaration that a frontend caller should exist, and nothing in this model
 * carries one.
 *
 * A required backend field the frontend never sends is the one contract
 * mismatch that is a **confirmed defect**, because both halves are established
 * and the consequence is not a matter of opinion: the request is rejected. A
 * field the frontend sends that the backend ignores is weaker — an extra field
 * is usually harmless and sometimes the whole bug — so it stays a concern.
 */
import type {
  BackendCapabilityDto,
  DataFlowDto,
  GapImpactDto,
  ReconciliationFieldRowDto,
  ReconciliationRecordDto,
} from '@procli/contracts';
import { CALLER_COVERAGE_LIMITATION } from '@procli/contracts';

import type { GapCandidate } from './types';
import { contractMismatchExplanation, investigationNote, notEstablishedExplanation } from './wording';

export interface ReconciliationFindingInput {
  readonly records: readonly ReconciliationRecordDto[];
  readonly dataFlows: readonly DataFlowDto[];
  readonly routeNameOf: (routeSubjectId: string) => string;
}

function impactsOf(record: ReconciliationRecordDto, routeNameOf: (id: string) => string): GapImpactDto[] {
  const impacts: GapImpactDto[] = [];
  const routeSubjectId = record.frontend?.routeSubjectId;

  if (routeSubjectId) {
    impacts.push({
      kind: 'ROUTE',
      id: routeSubjectId,
      humanName: routeNameOf(routeSubjectId),
      routeSubjectId,
      routePattern: record.frontend?.routePattern,
    });
  }

  if (record.frontend?.pageNodeId) {
    impacts.push({
      kind: 'PAGE_ELEMENT',
      id: record.frontend.pageNodeId,
      humanName: record.frontend.humanName,
      routeSubjectId,
    });
  }

  if (record.backend?.subjectId) {
    impacts.push({
      kind: 'BACKEND_SUBJECT',
      id: record.backend.subjectId,
      humanName: record.backend.humanName,
    });
  }

  return impacts;
}

/** The traced flow behind a record, for linking a field into Data Flow. */
function flowOf(
  record: ReconciliationRecordDto,
  dataFlows: readonly DataFlowDto[],
): DataFlowDto | undefined {
  const flowId = record.frontend?.id.split(':')[1];
  return flowId ? dataFlows.find((flow) => flow.flowId === flowId) : undefined;
}

export function reconciliationCandidates(input: ReconciliationFindingInput): GapCandidate[] {
  const candidates: GapCandidate[] = [];

  for (const record of input.records) {
    const flow = flowOf(record, input.dataFlows);
    const impacts = impactsOf(record, input.routeNameOf);
    const flowImpact: GapImpactDto[] = flow
      ? [{ kind: 'DATA_FLOW', id: flow.flowId, humanName: flow.name, routeSubjectId: flow.startRouteSubjectId }]
      : [];

    if (record.status === 'BACKEND_CAPABILITY_UNUSED' && record.backend) {
      candidates.push(unusedCapability(record, record.backend, impacts));
      continue;
    }

    if (record.status === 'FRONTEND_REQUIREMENT_UNMATCHED' && record.frontend) {
      candidates.push(unmatchedRequirement(record, [...impacts, ...flowImpact]));
      continue;
    }

    // Ambiguity is never a finding. Two possible destinations for one call is
    // a limit of the analysis, and it is already shown on the reconciliation
    // table as `AMBIGUOUS` with both candidates listed. Filing it here would
    // turn "Procli could not choose" into something in the reader's queue.
    //
    // `UNAVAILABLE` is skipped for the same reason and a sharper one: it means
    // one side's contract was never established, so every field of the other
    // side looks missing. Filing those would report "this field is sent and
    // not accepted" about an endpoint whose accepted fields nobody could read
    // — a gap in the analysis presented as a list of things the application
    // gets wrong, which is the exact failure the status exists to prevent.
    if (
      record.status === 'AMBIGUOUS' ||
      record.status === 'MATCHED' ||
      record.status === 'UNAVAILABLE'
    ) {
      continue;
    }

    for (const row of record.fields) {
      // A row that carries its own "not established" code is uncompared, not
      // disagreeing. It is shown on the table with that reason beside it and
      // never filed.
      if (row.limitationCodes.length > 0) continue;

      const candidate = fieldCandidate({ record, row, impacts: [...impacts, ...flowImpact] });
      if (candidate) candidates.push(candidate);
    }

    const synchrony = synchronyCandidate(record, [...impacts, ...flowImpact]);
    if (synchrony) candidates.push(synchrony);

    const access = accessCandidate(record, [...impacts, ...flowImpact]);
    if (access) candidates.push(access);

    const method = methodCandidate(record, [...impacts, ...flowImpact]);
    if (method) candidates.push(method);
  }

  return candidates;
}

function unusedCapability(
  record: ReconciliationRecordDto,
  backend: BackendCapabilityDto,
  impacts: readonly GapImpactDto[],
): GapCandidate {
  return {
    category: 'BACKEND_OBSERVATION',
    subcategory: 'NO_EVIDENCED_FRONTEND_CALLER',
    proposedClassification: 'INFORMATIONAL',
    derivation: backend.derivation,
    confidence: 0.5,
    primarySubject: {
      subjectId: backend.subjectId,
      kind: backend.kind,
      humanName: backend.humanName,
    },
    relatedSubjects: [],
    impacts: [...impacts],
    evidence: backend.evidence,
    title: `Nothing in this snapshot was found calling ${backend.humanName}`,
    explanation: notEstablishedExplanation({
      subject: backend.humanName,
      lookedFor: 'calling',
      scope: 'the front end and the journeys of this snapshot',
    }),
    technicalExplanation: `No resolved call path, binding or matching address reaches \`${backend.subjectId ?? backend.id}\`.`,
    impactExplanation:
      'This may be working exactly as intended. It is listed so that the people who know the application can decide.',
    limitationCodes: [CALLER_COVERAGE_LIMITATION, ...backend.limitationCodes],
    requiredCoverage: ['ROUTES', 'ACTIONS', 'RECONCILIATION'],
    causeFamily: 'BACKEND_WITHOUT_CALLER',
    causeSubjectKey: backend.subjectId ?? backend.id,
    identityKeys: [backend.id],
    reconciliationId: record.id,
    recommendation: investigationNote(`${backend.humanName} and the clients you expect to use it`),
  };
}

function unmatchedRequirement(
  record: ReconciliationRecordDto,
  impacts: readonly GapImpactDto[],
): GapCandidate {
  const frontend = record.frontend as NonNullable<ReconciliationRecordDto['frontend']>;
  const target = frontend.unresolvedTarget ?? frontend.path ?? 'the server';

  // A request that names a method and an address, where the address resolved
  // and nothing answers that method on it, is provable. One whose destination
  // was never resolved is not — the difference is whether the address is a
  // fact or a thing the walk could not follow.
  const addressed = frontend.path !== undefined && frontend.unresolvedTarget === undefined;

  return {
    category: 'FRONTEND_EXPECTATION',
    subcategory: addressed ? 'UNSUPPORTED_METHOD_OR_PATH' : 'ACTION_WITHOUT_BACKEND_TARGET',
    proposedClassification: addressed ? 'CONFIRMED_DEFECT' : 'PROBABLE_CONCERN',
    derivation: addressed ? 'RESOLVED' : 'UNKNOWN',
    confidence: addressed ? 0.9 : 0.4,
    primarySubject: {
      subjectId: frontend.subjectId,
      kind: 'FRONTEND_REQUEST',
      humanName: frontend.humanName,
      unresolvedTarget: frontend.unresolvedTarget,
    },
    relatedSubjects: [],
    impacts: [...impacts],
    evidence: frontend.evidence,
    title: addressed
      ? `${frontend.humanName} sends ${frontend.method ?? 'a request'} to ${target}, and nothing answers it`
      : `Where ${frontend.humanName} sends its request could not be established`,
    explanation: addressed
      ? `This request is addressed to ${target}${frontend.method ? ` using ${frontend.method}` : ''}, and no handler, endpoint or server action in this application answers it.`
      : `The destination of this request is decided while the application is running, so nothing here establishes what receives it. ` +
        'It may reach something that exists; it may not.',
    // The address is a literal out of the source. The method is not — it is
    // one of eight words the protocol defines — so it stays.
    plainTitle: addressed
      ? `${frontend.humanName} sends ${frontend.method ?? 'a request'} to an address nothing answers`
      : `Where ${frontend.humanName} sends its request could not be established`,
    plainExplanation: addressed
      ? `This request is addressed somewhere no handler, endpoint or server action in this application answers. The address is not shown to this reader.`
      : `The destination of this request is decided while the application is running, so nothing here establishes what receives it. ` +
        'It may reach something that exists; it may not.',
    technicalExplanation: `Frontend requirement \`${frontend.id}\` matched no backend capability.`,
    impactExplanation: addressed
      ? 'Whatever a person does here will not reach the server.'
      : 'Whether this works cannot be determined from the source alone.',
    limitationCodes: [...frontend.limitationCodes],
    requiredCoverage: ['ROUTES', 'ACTIONS', 'RECONCILIATION'],
    causeFamily: addressed ? 'MISSING_TARGET' : 'UNRESOLVED_REQUEST_TARGET',
    causeSubjectKey: addressed ? `?${target}` : frontend.id,
    identityKeys: [frontend.id],
    reconciliationId: record.id,
    recommendation: investigationNote(frontend.humanName),
  };
}

/** One field row that disagrees, as a finding. Rows that agree produce none. */
function fieldCandidate(input: {
  readonly record: ReconciliationRecordDto;
  readonly row: ReconciliationFieldRowDto;
  readonly impacts: readonly GapImpactDto[];
}): GapCandidate | undefined {
  const { record, row } = input;
  const frontend = record.frontend;
  const backend = record.backend;
  if (!frontend || !backend) return undefined;

  const shared = {
    relatedSubjects: [
      { subjectId: backend.subjectId, kind: backend.kind, humanName: backend.humanName },
    ],
    impacts: [...input.impacts],
    evidence: [...(row.frontend?.evidence ?? []), ...(row.backend?.evidence ?? [])],
    limitationCodes: [...row.limitationCodes],
    requiredCoverage: ['RECONCILIATION', 'DATA_FLOW'] as const,
    causeFamily: 'CONTRACT_DISAGREEMENT',
    causeSubjectKey: `${frontend.id}::${backend.id}`,
    reconciliationId: record.id,
  };

  const fieldName = row.frontend?.name ?? row.backend?.name ?? 'a field';

  /**
   * What a field is called without naming it.
   *
   * A field name is a source identifier — the projection replaces it with
   * exactly this string everywhere else on the reconciliation table — so a
   * sentence that quoted it would carry it past the redaction. The claim
   * survives: a reader without source entitlement is still told that a field
   * is sent and not accepted, which is the part they can act on.
   */
  const plainField = 'a field';

  if (row.status === 'MISSING_ON_BACKEND' && row.id.startsWith('response:')) {
    return {
      ...shared,
      category: 'FRONTEND_EXPECTATION',
      subcategory: 'RESPONSE_FIELD_NOT_RETURNED',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'INFERRED',
      confidence: 0.5,
      primarySubject: { subjectId: frontend.subjectId, kind: 'RESPONSE_FIELD', humanName: fieldName },
      title: `${frontend.humanName} reads “${fieldName}” from a response that does not contain it`,
      explanation: contractMismatchExplanation({
        frontend: `uses a value called “${fieldName}” from the answer it gets back`,
        backend: `returns ${backend.responseFields.map((field) => `“${field.name}”`).join(', ') || 'nothing this analysis could name'}`,
        difference: `“${fieldName}” is not among them`,
      }),
      plainTitle: `${frontend.humanName} reads ${plainField} from a response that does not contain it`,
      plainExplanation: contractMismatchExplanation({
        frontend: 'uses a value from the answer it gets back',
        backend: `returns ${String(backend.responseFields.length)} other value(s)`,
        difference: 'the value it reads is not among them. Which field it is is not shown to this reader',
      }),
      technicalExplanation: `Response field \`${fieldName}\` is read and not returned by \`${backend.subjectId ?? backend.id}\`.`,
      impactExplanation: 'Whatever this value is used for on the page will be empty.',
      identityKeys: [frontend.id, backend.id, row.id],
      recommendation: investigationNote(`what ${backend.humanName} returns`),
    };
  }

  if (row.status === 'MISSING_ON_BACKEND') {
    return {
      ...shared,
      category: 'FRONTEND_EXPECTATION',
      subcategory: 'FIELD_NOT_ACCEPTED_BY_BACKEND',
      proposedClassification: 'PROBABLE_CONCERN',
      derivation: 'RESOLVED',
      confidence: 0.6,
      primarySubject: { subjectId: frontend.subjectId, kind: 'REQUEST_FIELD', humanName: fieldName },
      title: `“${fieldName}” is sent to ${backend.humanName}, which does not declare it`,
      explanation: contractMismatchExplanation({
        frontend: `sends a field called “${fieldName}”`,
        backend: 'declares no field by that name and no rename carrying it',
        difference: `“${fieldName}” has nowhere to land`,
      }),
      plainTitle: `${plainField} is sent to ${backend.humanName}, which does not declare it`,
      plainExplanation: contractMismatchExplanation({
        frontend: 'sends a field',
        backend: 'declares no field by that name and no rename carrying it',
        difference: 'that field has nowhere to land. Which field it is is not shown to this reader',
      }),
      technicalExplanation: `\`${fieldName}\` is in the request and not in the accepted fields of \`${backend.subjectId ?? backend.id}\`.`,
      impactExplanation: 'Whatever a person types into this field may be discarded on arrival.',
      identityKeys: [frontend.id, backend.id, row.id],
      recommendation: investigationNote(`the shape ${backend.humanName} accepts`),
    };
  }

  if (row.status === 'MISSING_ON_FRONTEND' && row.backend?.required === true) {
    return {
      ...shared,
      category: 'FRONTEND_EXPECTATION',
      subcategory: 'REQUIRED_BACKEND_FIELD_ABSENT',
      proposedClassification: 'CONFIRMED_DEFECT',
      derivation: 'RESOLVED',
      confidence: 0.9,
      primarySubject: { subjectId: backend.subjectId, kind: 'REQUEST_FIELD', humanName: fieldName },
      title: `${backend.humanName} requires “${fieldName}”, and ${frontend.humanName} does not send it`,
      explanation: contractMismatchExplanation({
        frontend: `sends ${frontend.requestFields.map((field) => `“${field.name}”`).join(', ') || 'nothing this analysis could name'}`,
        backend: `requires “${fieldName}”`,
        difference: `“${fieldName}” is never sent`,
      }),
      plainTitle: `${backend.humanName} requires ${plainField} that ${frontend.humanName} does not send`,
      plainExplanation: contractMismatchExplanation({
        frontend: `sends ${String(frontend.requestFields.length)} field(s)`,
        backend: 'requires one this analysis did not find among them',
        difference: 'that field is never sent. Which field it is is not shown to this reader',
      }),
      technicalExplanation: `Required field \`${fieldName}\` of \`${backend.subjectId ?? backend.id}\` is absent from \`${frontend.id}\`.`,
      impactExplanation: 'The request is rejected, so what a person does here does not take effect.',
      identityKeys: [frontend.id, backend.id, row.id],
      recommendation: investigationNote(`what ${frontend.humanName} sends`),
    };
  }

  if (row.status === 'TYPE_CONFLICT') {
    return {
      ...shared,
      category: 'CONTRACT_MISMATCH',
      subcategory: 'FIELD_TYPE_MISMATCH',
      proposedClassification: 'CONFIRMED_DEFECT',
      derivation: 'RESOLVED',
      confidence: 0.85,
      primarySubject: { subjectId: backend.subjectId, kind: 'REQUEST_FIELD', humanName: fieldName },
      title: `“${fieldName}” is sent as one type and expected as another`,
      explanation: contractMismatchExplanation({
        frontend: `sends “${fieldName}” as ${row.frontend?.type ?? 'an unstated type'}`,
        backend: `declares it as ${row.backend?.type ?? 'an unstated type'}`,
        difference: row.difference ?? 'the two types are not the same',
      }),
      plainTitle: `${plainField} is sent as one type and expected as another`,
      plainExplanation: contractMismatchExplanation({
        frontend: 'sends a field as one type',
        backend: 'declares it as another',
        difference:
          'the two types are not the same. Which field, and which types, are not shown to this reader',
      }),
      technicalExplanation: `Type conflict on \`${fieldName}\`: ${row.difference ?? ''}`,
      impactExplanation: 'The value is rejected or silently misread when it arrives.',
      identityKeys: [frontend.id, backend.id, row.id],
      recommendation: investigationNote(`the type of “${fieldName}” on both sides`),
    };
  }

  if (row.status === 'CONSTRAINT_CONFLICT') {
    // Read from the value the comparison set, not from its sentence. Deciding
    // a subcategory by looking for the word "optional" in prose made the
    // classification a property of the wording.
    const kind = row.conflictKind ?? 'BOUND';
    const requiredness = kind === 'REQUIREDNESS';

    return {
      ...shared,
      category: 'CONTRACT_MISMATCH',
      subcategory:
        kind === 'REQUIREDNESS'
          ? 'FIELD_REQUIREDNESS_MISMATCH'
          : kind === 'ACCEPTED_VALUES'
            ? 'ENUM_VALUE_MISMATCH'
            : 'VALIDATION_CONSTRAINT_MISMATCH',
      proposedClassification: requiredness ? 'CONFIRMED_DEFECT' : 'PROBABLE_CONCERN',
      derivation: 'RESOLVED',
      confidence: requiredness ? 0.8 : 0.6,
      primarySubject: { subjectId: backend.subjectId, kind: 'REQUEST_FIELD', humanName: fieldName },
      title: `The rules for “${fieldName}” differ between the page and the server`,
      explanation: contractMismatchExplanation({
        frontend: `states ${row.frontend?.constraints.join(', ') || 'no rules'} for “${fieldName}”`,
        backend: `states ${row.backend?.constraints.join(', ') || 'no rules'}`,
        difference: row.difference ?? 'the rules are not the same',
      }),
      plainTitle: `The rules for ${plainField} differ between the page and the server`,
      plainExplanation: contractMismatchExplanation({
        frontend: 'states one set of rules for a field',
        backend: 'states another',
        difference:
          'the two sets are not the same. Which field, and which rules, are not shown to this reader',
      }),
      technicalExplanation: `Constraint conflict on \`${fieldName}\`: ${row.difference ?? ''}`,
      impactExplanation:
        'A person can fill this in a way the page accepts and the server refuses, and they may not be told why.',
      identityKeys: [frontend.id, backend.id, row.id],
      recommendation: investigationNote(`the rules for “${fieldName}”`),
    };
  }

  return undefined;
}

/** A front end waiting for work the back end does not finish before answering. */
function synchronyCandidate(
  record: ReconciliationRecordDto,
  impacts: readonly GapImpactDto[],
): GapCandidate | undefined {
  const frontend = record.frontend;
  const backend = record.backend;
  if (!frontend || !backend) return undefined;
  if (!frontend.expectsSynchronousCompletion || !backend.asynchronous) return undefined;

  return {
    category: 'FRONTEND_EXPECTATION',
    subcategory: 'SYNCHRONOUS_EXPECTATION_OF_ASYNC_WORK',
    proposedClassification: 'PROBABLE_CONCERN',
    derivation: 'INFERRED',
    confidence: 0.5,
    primarySubject: { subjectId: frontend.subjectId, kind: 'FRONTEND_REQUEST', humanName: frontend.humanName },
    relatedSubjects: [
      { subjectId: backend.subjectId, kind: backend.kind, humanName: backend.humanName },
    ],
    impacts: [...impacts],
    evidence: frontend.evidence,
    title: `${frontend.humanName} uses the answer from work that continues after the request returns`,
    explanation:
      `${backend.humanName} schedules work that carries on after it answers. ${frontend.humanName} then uses the answer as though everything were finished. ` +
      'What the scheduled work produces is not part of that answer.',
    technicalExplanation: `\`${frontend.id}\` consumes results of \`${backend.subjectId ?? backend.id}\`, which has asynchronous steps.`,
    impactExplanation:
      'A person may be shown a result before the work behind it has happened.',
    limitationCodes: [],
    requiredCoverage: ['RECONCILIATION', 'DATA_FLOW'],
    causeFamily: 'CONTRACT_DISAGREEMENT',
    causeSubjectKey: `${frontend.id}::${backend.id}`,
    identityKeys: [frontend.id, backend.id, 'SYNCHRONY'],
    reconciliationId: record.id,
    recommendation: investigationNote(`what ${backend.humanName} finishes before answering`),
  };
}

/** A protected operation reached from a page with no evidenced access check. */
function accessCandidate(
  record: ReconciliationRecordDto,
  impacts: readonly GapImpactDto[],
): GapCandidate | undefined {
  const frontend = record.frontend;
  const backend = record.backend;
  if (!frontend || !backend) return undefined;
  if (!backend.requiresAuthentication || frontend.requiresAuthentication) return undefined;

  return {
    category: 'FRONTEND_EXPECTATION',
    subcategory: 'AUTHENTICATED_CALL_WITHOUT_ACCESS_TRANSITION',
    proposedClassification: 'PROBABLE_CONCERN',
    derivation: 'INFERRED',
    confidence: 0.5,
    primarySubject: { subjectId: frontend.subjectId, kind: 'FRONTEND_REQUEST', humanName: frontend.humanName },
    relatedSubjects: [
      { subjectId: backend.subjectId, kind: backend.kind, humanName: backend.humanName },
    ],
    impacts: [...impacts],
    evidence: backend.evidence,
    title: `${frontend.humanName} calls something that checks who you are, and the page itself does not`,
    explanation:
      `${backend.humanName} is bound to an access check. The page this request is made from has no evidenced access check of its own, ` +
      'so a person can reach the page and only be stopped once they act.',
    technicalExplanation: `\`${backend.subjectId ?? backend.id}\` has an access relationship; the calling route has no access subjects.`,
    impactExplanation:
      'Somebody may be shown a page they cannot actually use, and only find out when they press the button.',
    limitationCodes: ['ACCESS_CHECKS_READ_FROM_EVIDENCED_RELATIONSHIPS_ONLY'],
    requiredCoverage: ['RECONCILIATION', 'ROUTES'],
    causeFamily: 'ACCESS_EXPECTATION',
    causeSubjectKey: backend.subjectId ?? backend.id,
    identityKeys: [frontend.id, backend.id, 'ACCESS'],
    reconciliationId: record.id,
    recommendation: investigationNote(`the access rules on ${frontend.humanName}`),
  };
}

/** Two sides agreeing on the address and disagreeing on the method. */
function methodCandidate(
  record: ReconciliationRecordDto,
  impacts: readonly GapImpactDto[],
): GapCandidate | undefined {
  const frontend = record.frontend;
  const backend = record.backend;
  if (!frontend || !backend) return undefined;
  if (!frontend.method || !backend.method) return undefined;
  if (frontend.method === backend.method) return undefined;

  // Both sides have to be talking about the same address before a difference
  // in method means anything. A pairing made by following a call has no
  // address at all, and the frontend's method there is scraped out of a step
  // label — so filing a confirmed defect from it accused an application of a
  // mismatch built from a regular expression over a label.
  if (!frontend.path || !backend.path || frontend.path !== backend.path) return undefined;

  return {
    category: 'CONTRACT_MISMATCH',
    subcategory: 'METHOD_MISMATCH',
    proposedClassification: 'CONFIRMED_DEFECT',
    derivation: 'RESOLVED',
    confidence: 0.9,
    primarySubject: { subjectId: backend.subjectId, kind: backend.kind, humanName: backend.humanName },
    relatedSubjects: [
      { subjectId: frontend.subjectId, kind: 'FRONTEND_REQUEST', humanName: frontend.humanName },
    ],
    impacts: [...impacts],
    evidence: [...frontend.evidence, ...backend.evidence],
    title: `${frontend.humanName} uses ${frontend.method} where ${backend.humanName} answers ${backend.method}`,
    explanation: contractMismatchExplanation({
      frontend: `sends a ${frontend.method} request`,
      backend: `answers ${backend.method} at that address`,
      difference: `${frontend.method} against ${backend.method}`,
    }),
    plainTitle: `${frontend.humanName} uses ${frontend.method} where ${backend.humanName} answers ${backend.method}`,
    plainExplanation: contractMismatchExplanation({
      frontend: `sends a ${frontend.method} request`,
      backend: `answers ${backend.method} at that address`,
      difference: `${frontend.method} against ${backend.method}`,
    }),
    technicalExplanation: `Method mismatch at \`${frontend.path ?? backend.path ?? ''}\`.`,
    impactExplanation: 'The request is refused before it reaches any of the application logic.',
    limitationCodes: [],
    requiredCoverage: ['RECONCILIATION', 'ROUTES'],
    causeFamily: 'CONTRACT_DISAGREEMENT',
    causeSubjectKey: `${frontend.id}::${backend.id}`,
    identityKeys: [frontend.id, backend.id, 'METHOD'],
    reconciliationId: record.id,
    recommendation: investigationNote(`the method used at ${frontend.path ?? backend.path ?? 'this address'}`),
  };
}
