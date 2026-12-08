/**
 * Storage for the gap analysis, and for the notes people leave on it.
 *
 * Two stores in one file because they are two halves of one rule: what Procli
 * found and what a person decided about it are kept apart, and keeping them
 * apart is easier to check when both are visible at once.
 *
 * **The analysis** is one document per snapshot. Rebuilding commit B rewrites
 * commit B and touches nothing belonging to commit A, which is what makes the
 * comparison between them mean anything — a store that overwrote history would
 * turn "this was here last week" into "this is here now" every time a run
 * finished.
 *
 * **The annotations** are per project rather than per snapshot, keyed by the
 * finding's fingerprint. That is the whole point of a fingerprint: a note
 * written against a problem in commit A is still attached to the same problem
 * in commit B, and becomes orphaned rather than reattached when the problem's
 * identity genuinely changes.
 *
 * Every annotation write carries its audit entry into the same call. Two calls
 * would mean a decision could land without a record of who made it, and the
 * first question asked about a dismissed finding that turned out to be real is
 * exactly that one.
 */
import type {
  DuplicationCandidateDto,
  GapFindingDto,
  KnowledgeDomainCoverage,
  PageSourceExcerpt,
  ReconciliationRecordDto,
} from '@procli/contracts';
import type {
  GapAnalysisKey,
  GapAnalysisStore,
  GapAnnotationAuditEntry,
  GapAnnotationKey,
  GapAnnotationStore,
  StoredGapAnalysis,
  StoredGapAnnotation,
} from '@procli/domain/application-knowledge';

import type { PgClient } from '../database/pg-pool';

/* ----------------------------------------------------------------- in memory */

function analysisKey(key: GapAnalysisKey): string {
  return `${key.tenantId}::${key.projectId}::${key.snapshotId}`;
}

function annotationKey(key: GapAnnotationKey & { findingFingerprint: string }): string {
  return `${key.tenantId}::${key.projectId}::${key.findingFingerprint}`;
}

export interface InMemoryGapState {
  analyses: Map<string, StoredGapAnalysis>;
  annotations: Map<string, StoredGapAnnotation>;
  audit: GapAnnotationAuditEntry[];
}

export function emptyGapState(): InMemoryGapState {
  return { analyses: new Map(), annotations: new Map(), audit: [] };
}

export function cloneGapState(state: InMemoryGapState): InMemoryGapState {
  return {
    analyses: new Map(state.analyses),
    annotations: new Map(state.annotations),
    audit: [...state.audit],
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * An in-memory analysis store.
 *
 * Deep-copies in both directions, like the flow store beside it. Handing back
 * the object the caller stored would let a later mutation rewrite history, and
 * a test that passed because of a shared reference would not notice the
 * Postgres adapter dropping a field.
 */
export function createInMemoryGapAnalysisStore(
  readState: () => InMemoryGapState = (() => {
    const own = emptyGapState();
    return () => own;
  })(),
): GapAnalysisStore {
  return {
    async saveGapAnalysis(analysis) {
      readState().analyses.set(
        analysisKey({
          tenantId: analysis.tenantId,
          projectId: analysis.projectId,
          snapshotId: analysis.snapshotId,
        }),
        clone(analysis),
      );
    },

    async loadGapAnalysis(key) {
      const stored = readState().analyses.get(analysisKey(key));
      return stored ? clone(stored) : null;
    },

    async loadGapAnalysisSummary(key) {
      const stored = readState().analyses.get(analysisKey(key));
      // Excerpts dropped rather than copied: the port says this read does not
      // carry them, and an adapter that handed them over anyway would let a
      // caller work in tests and fail against Postgres.
      return stored ? { ...clone(stored), excerpts: [] } : null;
    },
  };
}

export function createInMemoryGapAnnotationStore(
  readState: () => InMemoryGapState = (() => {
    const own = emptyGapState();
    return () => own;
  })(),
): GapAnnotationStore {
  return {
    async listAnnotations(key) {
      return [...readState().annotations.values()]
        .filter(
          (record) => record.tenantId === key.tenantId && record.projectId === key.projectId,
        )
        .sort((left, right) => left.findingFingerprint.localeCompare(right.findingFingerprint))
        .map((record) => clone(record));
    },

    async saveAnnotation(annotation, audit) {
      const state = readState();
      state.annotations.set(annotationKey(annotation), clone(annotation));
      state.audit.push(clone(audit));
    },

    async listAnnotationAudit(key) {
      return readState()
        .audit.filter(
          (entry) =>
            entry.tenantId === key.tenantId &&
            entry.projectId === key.projectId &&
            entry.findingFingerprint === key.findingFingerprint,
        )
        .sort((left, right) => left.at.localeCompare(right.at))
        .map((entry) => clone(entry));
    },
  };
}

/* ------------------------------------------------------------------ postgres */

interface AnalysisRow {
  findings_json: unknown;
  reconciliation_json: unknown;
  duplication_json: unknown;
  coverage_json: unknown;
  limitation_codes: unknown;
  truncated: boolean;
  analyzer_id: string;
  analyzer_version: string;
  analysed_at: string;
}

interface ExcerptRow {
  evidence_id: string;
  path: string;
  start_line: number;
  end_line: number;
  excerpt_start_line: number;
  excerpt_text: string | null;
  language: string | null;
  limitation_codes: unknown;
}

interface AnnotationRow {
  finding_fingerprint: string;
  status: string;
  note: string | null;
  reason: string | null;
  author_user_id: string;
  updated_at: string;
}

interface AuditRow {
  finding_fingerprint: string;
  previous_status: string | null;
  status: string;
  actor_user_id: string;
  reason: string | null;
  at: string;
}

function jsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function jsonValue<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  return typeof value === 'string' ? (JSON.parse(value) as T) : (value as T);
}

export function createPostgresGapAnalysisStore(
  client: PgClient,
  tenantId: string,
): GapAnalysisStore {
  async function read(
    key: GapAnalysisKey,
    withExcerpts: boolean,
  ): Promise<StoredGapAnalysis | null> {
    const result = await client.query<AnalysisRow>(
      `select findings_json, reconciliation_json, duplication_json, coverage_json,
              limitation_codes, truncated, analyzer_id, analyzer_version, analysed_at
         from procli_builder_only_gap_analyses
        where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
      [tenantId, key.projectId, key.snapshotId],
    );

    const row = result.rows[0];
    if (!row) return null;

    const excerpts = withExcerpts ? await readExcerpts(key) : [];

    return {
      tenantId: key.tenantId,
      projectId: key.projectId,
      snapshotId: key.snapshotId,
      findings: jsonValue<GapFindingDto[]>(row.findings_json, []),
      reconciliation: jsonValue<ReconciliationRecordDto[]>(row.reconciliation_json, []),
      duplication: jsonValue<DuplicationCandidateDto[]>(row.duplication_json, []),
      coverage: jsonValue<KnowledgeDomainCoverage[]>(row.coverage_json, []),
      truncated: row.truncated,
      limitationCodes: jsonArray(row.limitation_codes),
      excerpts,
      analyzerId: row.analyzer_id,
      analyzerVersion: row.analyzer_version,
      analysedAt: row.analysed_at,
    };
  }

  async function readExcerpts(key: GapAnalysisKey): Promise<PageSourceExcerpt[]> {
    const result = await client.query<ExcerptRow>(
      `select evidence_id, path, start_line, end_line, excerpt_start_line,
              excerpt_text, language, limitation_codes
         from procli_builder_only_gap_excerpts
        where tenant_id = $1 and project_id = $2 and snapshot_id = $3
        order by evidence_id asc`,
      [tenantId, key.projectId, key.snapshotId],
    );

    return result.rows.map((row) => ({
      evidenceId: row.evidence_id,
      path: row.path,
      startLine: row.start_line,
      endLine: row.end_line,
      excerptStartLine: row.excerpt_start_line,
      // Null stays undefined rather than becoming an empty string: a withheld
      // excerpt and a blank one are different answers.
      text: row.excerpt_text ?? undefined,
      language: row.language ?? undefined,
      limitationCodes: jsonArray(row.limitation_codes),
    }));
  }

  return {
    async saveGapAnalysis(analysis) {
      // Excerpts first: deleting the analysis row first would orphan them if
      // the second statement failed.
      await client.query(
        `delete from procli_builder_only_gap_excerpts
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, analysis.projectId, analysis.snapshotId],
      );
      await client.query(
        `delete from procli_builder_only_gap_analyses
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, analysis.projectId, analysis.snapshotId],
      );

      await client.query(
        `insert into procli_builder_only_gap_analyses
           (tenant_id, project_id, snapshot_id, findings_json, reconciliation_json,
            duplication_json, coverage_json, limitation_codes, truncated,
            analyzer_id, analyzer_version, analysed_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          tenantId,
          analysis.projectId,
          analysis.snapshotId,
          JSON.stringify(analysis.findings),
          JSON.stringify(analysis.reconciliation),
          JSON.stringify(analysis.duplication),
          JSON.stringify(analysis.coverage),
          JSON.stringify([...analysis.limitationCodes]),
          analysis.truncated,
          analysis.analyzerId,
          analysis.analyzerVersion,
          analysis.analysedAt,
        ],
      );

      for (const excerpt of analysis.excerpts) {
        await client.query(
          `insert into procli_builder_only_gap_excerpts
             (tenant_id, project_id, snapshot_id, evidence_id, path, start_line,
              end_line, excerpt_start_line, excerpt_text, language, limitation_codes)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           on conflict (tenant_id, project_id, snapshot_id, evidence_id) do nothing`,
          [
            tenantId,
            analysis.projectId,
            analysis.snapshotId,
            excerpt.evidenceId,
            excerpt.path,
            excerpt.startLine,
            excerpt.endLine,
            excerpt.excerptStartLine,
            excerpt.text ?? null,
            excerpt.language ?? null,
            JSON.stringify([...excerpt.limitationCodes]),
          ],
        );
      }
    },

    loadGapAnalysis: (key) => read(key, true),
    loadGapAnalysisSummary: (key) => read(key, false),
  };
}

export function createPostgresGapAnnotationStore(
  client: PgClient,
  tenantId: string,
): GapAnnotationStore {
  return {
    async listAnnotations(key) {
      const result = await client.query<AnnotationRow>(
        `select finding_fingerprint, status, note, reason, author_user_id, updated_at
           from procli_builder_only_gap_annotations
          where tenant_id = $1 and project_id = $2
          order by finding_fingerprint asc`,
        [tenantId, key.projectId],
      );

      return result.rows.map((row) => ({
        tenantId: key.tenantId,
        projectId: key.projectId,
        findingFingerprint: row.finding_fingerprint,
        status: row.status as StoredGapAnnotation['status'],
        note: row.note ?? undefined,
        reason: row.reason ?? undefined,
        authorUserId: row.author_user_id,
        updatedAt: row.updated_at,
      }));
    },

    async saveAnnotation(annotation, audit) {
      await client.query(
        `insert into procli_builder_only_gap_annotations
           (tenant_id, project_id, finding_fingerprint, status, note, reason,
            author_user_id, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (tenant_id, project_id, finding_fingerprint)
         do update set status = excluded.status,
                       note = excluded.note,
                       reason = excluded.reason,
                       author_user_id = excluded.author_user_id,
                       updated_at = excluded.updated_at`,
        [
          tenantId,
          annotation.projectId,
          annotation.findingFingerprint,
          annotation.status,
          annotation.note ?? null,
          annotation.reason ?? null,
          annotation.authorUserId,
          annotation.updatedAt,
        ],
      );

      // Append-only. The annotation row is the current decision; this is the
      // record of how it got there, and nothing overwrites it.
      await client.query(
        `insert into procli_builder_only_gap_annotation_audit
           (tenant_id, project_id, finding_fingerprint, previous_status, status,
            actor_user_id, reason, at)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          tenantId,
          audit.projectId,
          audit.findingFingerprint,
          audit.previousStatus ?? null,
          audit.status,
          audit.actorUserId,
          audit.reason ?? null,
          audit.at,
        ],
      );
    },

    async listAnnotationAudit(key) {
      const result = await client.query<AuditRow>(
        `select finding_fingerprint, previous_status, status, actor_user_id, reason, at
           from procli_builder_only_gap_annotation_audit
          where tenant_id = $1 and project_id = $2 and finding_fingerprint = $3
          order by at asc`,
        [tenantId, key.projectId, key.findingFingerprint],
      );

      return result.rows.map((row) => ({
        tenantId: key.tenantId,
        projectId: key.projectId,
        findingFingerprint: row.finding_fingerprint,
        previousStatus: (row.previous_status ?? undefined) as
          | StoredGapAnnotation['status']
          | undefined,
        status: row.status as StoredGapAnnotation['status'],
        actorUserId: row.actor_user_id,
        reason: row.reason ?? undefined,
        at: row.at,
      }));
    },
  };
}
