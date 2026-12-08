/**
 * A finding, as one role may see it.
 *
 * A finding names things. That is what makes it useful — "the `submitOrder`
 * server action does not exist" is actionable and "something is missing" is
 * not — and it is also what makes it the most source-dense payload Builder
 * Only serves after the data flow. Every finding carries a technical
 * explanation full of identifiers, evidence with paths and ranges, and a
 * reconciliation table whose whole content is field names.
 *
 * So every finding is composed twice, by the analysis rather than here. The
 * plain explanation names no file and no symbol and is written to stand on its
 * own; the technical one may name both. This projection swaps one for the
 * other and drops the evidence locations. It never edits prose to remove
 * identifiers — that is a rule nobody can verify, and the one that got it
 * wrong would leak a column name into a reader's copy.
 *
 * What redaction removes is provenance, never the finding. A reader who may
 * not see source still needs to know that a control on their checkout page
 * leads nowhere; blanking the finding would hide a fact about their
 * application behind a rule about their permissions.
 *
 * The duplication comparison is the one place where that balance goes the
 * other way. Its whole content is normalized structure — a component tree, an
 * operation sequence, a schema's rules — and there is no source-free wording
 * that says anything useful about "these two schemas are identical". For a
 * reader without source entitlement the outlines are withheld and the
 * classification, the category and the affected routes remain, which is
 * honest: they are told that two things are duplicated and not what the two
 * things look like.
 */
import type {
  BackendCapabilityDto,
  DuplicationCandidateDto,
  FrontendRequirementDto,
  GapFindingDto,
  GapFindingGroupDto,
  ReconciliationFieldDto,
  ReconciliationFieldRowDto,
  ReconciliationRecordDto,
} from '@procli/contracts';
import { seesSource } from '@procli/domain/system-model';
import type { RoleProjection } from '@procli/domain/system-model';

import { narrowEvidenceRef } from './page-model-projection';

/** Said in place of a sentence that named files and symbols. */
const REDACTED_TECHNICAL =
  'Procli read this from the analysed source. Which files and symbols are not shown to this reader.';

/**
 * Said in place of a recommendation that named what the source wrote.
 *
 * The analyzers compose "open the place that names `./missing-actions`" from
 * the same literal the title is redacted for, so leaving it through would put
 * the withheld string back on the page two lines below the sentence that
 * withheld it. A stand-in rather than an edit, like every other swap here.
 */
const REDACTED_RECOMMENDATION =
  'Open the places listed above and check them against the evidence before changing anything.';

/** Said in place of a normalized structure that quotes source identifiers. */
const REDACTED_OUTLINE =
  'The structure that was compared is not shown to this reader.';

/**
 * A field name, withheld.
 *
 * Not blanked. A row with no name reads as a field nobody recorded, while this
 * reads as what it is: a field the comparison found and whose identifier the
 * product deliberately does not show.
 */
const REDACTED_FIELD = 'a field';

function narrowField(
  field: ReconciliationFieldDto,
  role: RoleProjection,
): ReconciliationFieldDto {
  const evidence = field.evidence.map((item) => narrowEvidenceRef(item, role));
  if (seesSource(role)) return { ...field, evidence };

  return {
    ...field,
    name: REDACTED_FIELD,
    // The declared type is a symbol as often as it is a primitive:
    // `Prisma.OrderCreateInput` is as much source as a path is.
    type: undefined,
    enumValues: undefined,
    // Constraints quote literals the source states — a regular expression, a
    // maximum length, a list of accepted values.
    constraints: [],
    evidence,
  };
}

function narrowFieldRow(
  row: ReconciliationFieldRowDto,
  role: RoleProjection,
): ReconciliationFieldRowDto {
  if (seesSource(role)) {
    return {
      ...row,
      frontend: row.frontend ? narrowField(row.frontend, role) : undefined,
      backend: row.backend ? narrowField(row.backend, role) : undefined,
    };
  }

  return {
    ...row,
    frontend: row.frontend ? narrowField(row.frontend, role) : undefined,
    backend: row.backend ? narrowField(row.backend, role) : undefined,
    // The difference is composed from both names and both types. The status
    // beside it still says what kind of disagreement this is, which is the part
    // a reader without source can act on.
    difference: undefined,
  };
}

function narrowFrontend(
  requirement: FrontendRequirementDto,
  role: RoleProjection,
): FrontendRequirementDto {
  const evidence = requirement.evidence.map((item) => narrowEvidenceRef(item, role));
  if (seesSource(role)) return { ...requirement, evidence };

  return {
    ...requirement,
    requestFields: requirement.requestFields.map((field) => narrowField(field, role)),
    expectedResponseFields: requirement.expectedResponseFields.map((field) =>
      narrowField(field, role),
    ),
    // The literal a resolver could not follow is source text, and often the
    // most revealing kind: an internal host, a private path, a feature flag.
    unresolvedTarget: undefined,
    evidence,
  };
}

function narrowBackend(
  capability: BackendCapabilityDto,
  role: RoleProjection,
): BackendCapabilityDto {
  const evidence = capability.evidence.map((item) => narrowEvidenceRef(item, role));
  if (seesSource(role)) return { ...capability, evidence };

  return {
    ...capability,
    acceptedFields: capability.acceptedFields.map((field) => narrowField(field, role)),
    responseFields: capability.responseFields.map((field) => narrowField(field, role)),
    validationSubjectId: undefined,
    evidence,
  };
}

export function narrowReconciliationRecord(
  record: ReconciliationRecordDto,
  role: RoleProjection,
): ReconciliationRecordDto {
  return {
    ...record,
    frontend: record.frontend ? narrowFrontend(record.frontend, role) : undefined,
    backend: record.backend ? narrowBackend(record.backend, role) : undefined,
    fields: record.fields.map((row) => narrowFieldRow(row, role)),
  };
}

export function narrowDuplicationCandidate(
  candidate: DuplicationCandidateDto,
  role: RoleProjection,
): DuplicationCandidateDto {
  if (seesSource(role)) {
    return {
      ...candidate,
      members: candidate.members.map((member) => ({
        ...member,
        evidence: member.evidence.map((item) => narrowEvidenceRef(item, role)),
      })),
    };
  }

  return {
    ...candidate,
    // The fingerprint *is* the normalized structure — it is shown rather than
    // hashed precisely so a reader can check the match, which makes it source.
    fingerprint: '',
    members: candidate.members.map((member) => ({
      ...member,
      normalizedOutline: [REDACTED_OUTLINE],
      operations: [],
      evidence: member.evidence.map((item) => narrowEvidenceRef(item, role)),
    })),
    sharedDimensions: candidate.sharedDimensions,
    // Both of these quote the outlines they were composed from.
    differences: [],
    sharedOperations: [],
    differentOperations: [],
  };
}

export function narrowGapFinding(
  finding: GapFindingDto,
  role: RoleProjection,
): GapFindingDto {
  const evidence = finding.evidence.map((item) => narrowEvidenceRef(item, role));
  if (seesSource(role)) return { ...finding, evidence };

  return {
    ...finding,
    // Swapped, never edited. The analysis composed both; rewriting prose to
    // remove identifiers is a rule nobody can check.
    //
    // The title and the explanation are swapped as well, and that is the part
    // that is easy to miss: the useful version of a broken reference names
    // what the source was reaching for, and that literal is source — a module
    // path, an internal host, a feature flag. Redacting `unresolvedTarget`
    // below while leaving the same string in the sentence above it would make
    // the redaction decorative.
    title: finding.plainTitle,
    explanation: finding.plainExplanation,
    technicalExplanation: REDACTED_TECHNICAL,
    // Composed from the same literal the title above was redacted for.
    recommendation:
      finding.recommendation === undefined ? undefined : REDACTED_RECOMMENDATION,
    primarySubject: { ...finding.primarySubject, unresolvedTarget: undefined },
    relatedSubjects: finding.relatedSubjects.map((subject) => ({
      ...subject,
      unresolvedTarget: undefined,
    })),
    evidence,
  };
}

export function narrowGapGroup(
  group: GapFindingGroupDto,
  role: RoleProjection,
): GapFindingGroupDto {
  return {
    ...group,
    primary: narrowGapFinding(group.primary, role),
    supporting: group.supporting.map((finding) => narrowGapFinding(finding, role)),
  };
}
