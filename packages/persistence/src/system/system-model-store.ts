/**
 * Storage for the canonical system model.
 *
 * Two adapters behind one port. The in-memory one is what tests and local
 * development run against; the Postgres one is production.
 *
 * The write path is a replace, scoped to one snapshot. Rebuilding the model for
 * commit B deletes and rewrites the rows for commit B and touches nothing
 * belonging to commit A — the model for A remains exactly what a reviewer saw
 * when they signed off on it.
 *
 * Evidence is stored once and referenced. A source range that supports six
 * subjects is one row with six references, not six copies that can drift apart
 * and then disagree about what the same lines of code say.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  CanvasViewRecord,
  ExtractorRun,
  PersistedSystemModel,
  SourceEvidenceRef,
  SystemDeclarationRecord,
  SystemDomain,
  SystemDomainStatus,
  SystemModelBuildRecord,
  SystemModelStore,
  SystemModelStoreKey,
  SystemSubjectType,
} from '@procli/domain/system-model';

import type { PgClient } from '../database/pg-pool';

/* ------------------------------------------------------------------ in memory */

function modelKey(key: SystemModelStoreKey): string {
  return `${key.projectId}::${key.snapshotId}`;
}

/**
 * The mutable state behind the in-memory store.
 *
 * Exposed so the in-memory collaboration store can snapshot and restore it
 * alongside its own tables. Without that, a unit of work that throws would roll
 * back every table except this one, and a test asserting that a failed command
 * left nothing behind would pass while a model sat in memory.
 */
export interface InMemorySystemModelState {
  readonly models: Map<string, PersistedSystemModel>;
  declarations: SystemDeclarationRecord[];
  /** Saved canvas views: what a person arranged, wrote and drew. */
  canvasViews: CanvasViewRecord[];
}

export function emptySystemModelState(): InMemorySystemModelState {
  return { models: new Map(), declarations: [], canvasViews: [] };
}

export function cloneSystemModelState(
  state: InMemorySystemModelState,
): InMemorySystemModelState {
  return {
    models: new Map(state.models),
    declarations: [...state.declarations],
    canvasViews: [...state.canvasViews],
  };
}

/**
 * An in-memory store.
 *
 * Deep-copies on the way in and out. Handing back the same object the caller
 * saved would let a later mutation of that object silently rewrite "stored"
 * history, and a test that passes because of shared references would not catch
 * the Postgres adapter failing to persist a field.
 */
export function createInMemorySystemModelStore(
  // A getter rather than the state itself, so a caller that swaps the whole
  // state object on rollback is followed rather than left behind.
  readState: () => InMemorySystemModelState = (() => {
    const own = emptySystemModelState();
    return () => own;
  })(),
): SystemModelStore {
  return {
    async saveModel(model) {
      readState().models.set(
        modelKey({ projectId: model.build.projectId, snapshotId: model.build.snapshotId }),
        clone(model),
      );
    },

    async loadModel(key) {
      const stored = readState().models.get(modelKey(key));
      return stored ? clone(stored) : null;
    },

    async listBuilds(projectId) {
      return [...readState().models.values()]
        .filter((model) => model.build.projectId === projectId)
        .map((model) => clone(model.build))
        .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
    },

    async appendDeclaration(declaration) {
      const state = readState();

      const existing = state.declarations.find(
        (row) =>
          row.tenantId === declaration.tenantId &&
          row.projectId === declaration.projectId &&
          row.idempotencyKey === declaration.idempotencyKey,
      );
      if (existing) return clone(existing);

      state.declarations = [...state.declarations, clone(declaration)];
      return clone(declaration);
    },

    async listDeclarations(projectId, snapshotId) {
      return readState()
        .declarations.filter((row) => row.projectId === projectId)
        .filter((row) => !snapshotId || !row.snapshotId || row.snapshotId === snapshotId)
        .map(clone)
        .sort((left, right) => left.declaredAt.localeCompare(right.declaredAt));
    },

    async saveCanvasView(view, expectedRevision) {
      const state = readState();
      const existing = state.canvasViews.find(
        (row) => row.projectId === view.projectId && row.id === view.id,
      );

      // Someone else wrote while this editor was open. The store refuses and
      // hands back what is stored, so the caller can show both rather than
      // quietly replacing work nobody saw disappear.
      if (existing && existing.revision !== (expectedRevision ?? 0)) {
        return { conflict: clone(existing) };
      }

      const saved = clone(view);
      state.canvasViews = [
        ...state.canvasViews.filter(
          (row) => !(row.projectId === view.projectId && row.id === view.id),
        ),
        saved,
      ];

      return { saved: clone(saved) };
    },

    async listCanvasViews(projectId) {
      return readState()
        .canvasViews.filter((row) => row.projectId === projectId)
        .map(clone)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    },

    async loadCanvasView(projectId, viewId) {
      const found = readState().canvasViews.find(
        (row) => row.projectId === projectId && row.id === viewId,
      );
      return found ? clone(found) : null;
    },

    async deleteCanvasView(projectId, viewId) {
      const state = readState();
      const before = state.canvasViews.length;
      state.canvasViews = state.canvasViews.filter(
        (row) => !(row.projectId === projectId && row.id === viewId),
      );
      return state.canvasViews.length < before;
    },
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/* -------------------------------------------------------------------- postgres */

interface SubjectRow {
  id: string;
  subject_type: string;
  canonical_key: string;
  human_name: string;
  technical_name: string | null;
  purpose: string | null;
  primary_evidence_ids: unknown;
  supporting_evidence_ids: unknown;
  origin: string;
  confidence: string;
  lifecycle_state: string;
  detail_json: unknown;
  limitation_codes: unknown;
  extractor_id: string | null;
  extractor_version: string | null;
  snapshot_id: string;
  updated_at: string;
}

interface RelationshipRow {
  id: string;
  source_subject_id: string;
  target_subject_id: string | null;
  unresolved_target_ref: string | null;
  candidate_target_ids: unknown;
  relationship_type: string;
  evidence_ids: unknown;
  origin: string;
  confidence: string;
  direction: string;
  runtime_observed: boolean;
  inferred: boolean;
  limitation_codes: unknown;
  detail_json: unknown;
}

interface EvidenceRow {
  id: string;
  origin: string;
  label: string;
  repository_id: string | null;
  snapshot_id: string | null;
  commit_sha: string | null;
  path: string | null;
  content_hash: string | null;
  start_line: number | null;
  end_line: number | null;
  symbol_name: string | null;
  symbol_kind: string | null;
  language: string | null;
  excerpt_redacted: string | null;
  scenario_json: unknown;
  extractor_id: string | null;
  extractor_version: string | null;
  derivation_version: string | null;
  validity_state: string;
  confidence: string;
  limitation_codes: unknown;
}

interface BuildRow {
  project_id: string;
  snapshot_id: string;
  model_version: string;
  logic_version: string;
  state: string;
  domain_status_json: unknown;
  limitation_codes: unknown;
  subject_count: number;
  relationship_count: number;
  unresolved_count: number;
  started_at: string;
  completed_at: string | null;
}

interface RunRow {
  extractor_id: string;
  extractor_version: string;
  outcome: string;
  subject_types: unknown;
  subject_count: number;
  expected_subjects: number | null;
  limitation: string | null;
}

function jsonArray(value: unknown): string[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
}

/** The extractor-recorded facts on a relationship, or nothing. */
function relationshipDetail(value: unknown): CanonicalSystemRelationship['detail'] {
  const parsed = jsonObject(value);
  return Object.keys(parsed).length > 0
    ? (parsed as CanonicalSystemRelationship['detail'])
    : undefined;
}

/** A stored array of objects, e.g. the notes on a canvas view. */
function jsonList<T>(value: unknown): T[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function jsonObject(value: unknown): Record<string, unknown> {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

/**
 * The Postgres adapter.
 *
 * Bound to one tenant at construction, matching the rest of this layer: the
 * tenant is never taken from a parameter a caller could get wrong, and every
 * statement runs on the client whose transaction already carries the tenant
 * setting that row-level security reads.
 */
export function createPostgresSystemModelStore(
  client: PgClient,
  tenantId: string,
): SystemModelStore {
  async function readEvidence(
    projectId: string,
    snapshotId: string,
  ): Promise<Map<string, SourceEvidenceRef>> {
    const result = await client.query<EvidenceRow>(
      `select id, origin, label, repository_id, snapshot_id, commit_sha, path, content_hash,
              start_line, end_line, symbol_name, symbol_kind, language, excerpt_redacted,
              scenario_json, extractor_id, extractor_version, derivation_version,
              validity_state, confidence, limitation_codes
         from procli_system_evidence
        where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
      [tenantId, projectId, snapshotId],
    );

    return new Map(
      result.rows.map((row) => [
        row.id,
        {
          id: row.id,
          origin: row.origin as SourceEvidenceRef['origin'],
          label: row.label,
          repositoryId: row.repository_id ?? undefined,
          snapshotId: row.snapshot_id ?? undefined,
          commitSha: row.commit_sha ?? undefined,
          path: row.path ?? undefined,
          contentHash: row.content_hash ?? undefined,
          startLine: row.start_line ?? undefined,
          endLine: row.end_line ?? undefined,
          symbolName: row.symbol_name ?? undefined,
          symbolKind: row.symbol_kind ?? undefined,
          language: row.language ?? undefined,
          excerptRedacted: row.excerpt_redacted ?? undefined,
          extractorId: row.extractor_id ?? undefined,
          extractorVersion: row.extractor_version ?? undefined,
          derivationVersion: row.derivation_version ?? undefined,
          confidence: row.confidence as SourceEvidenceRef['confidence'],
          limitationCodes: jsonArray(row.limitation_codes),
          scenario: (row.scenario_json ? jsonObject(row.scenario_json) : undefined) as
            | SourceEvidenceRef['scenario']
            | undefined,
          // A row whose snapshot is not the one being read is evidence borrowed
          // from elsewhere, and the reader is told so rather than shown it as
          // if it described this commit.
          foreignSnapshot: Boolean(row.snapshot_id && row.snapshot_id !== snapshotId),
          invalid: row.validity_state === 'INVALID',
        },
      ]),
    );
  }

  async function listDeclarations(
    projectId: string,
    snapshotId?: string,
  ): Promise<SystemDeclarationRecord[]> {
    const result = await client.query<{
      id: string;
      snapshot_id: string | null;
      subject_id: string | null;
      subject_canonical_key: string | null;
      field: string;
      statement: string;
      reason: string | null;
      corrects_statement_id: string | null;
      supersedes_declaration_id: string | null;
      revision: number;
      declared_by: string;
      declared_at: string;
      idempotency_key: string;
    }>(
      // A declaration written without a snapshot is a statement about the
      // system rather than about one commit, so it stays visible on every
      // snapshot instead of disappearing when the model is rebuilt.
      `select id, snapshot_id, subject_id, subject_canonical_key, field, statement, reason,
              corrects_statement_id, supersedes_declaration_id, revision,
              declared_by, declared_at, idempotency_key
         from procli_system_declarations
        where tenant_id = $1 and project_id = $2
          and ($3::text is null or snapshot_id is null or snapshot_id = $3)
        order by declared_at asc`,
      [tenantId, projectId, snapshotId ?? null],
    );

    return result.rows.map((row) => ({
      id: row.id,
      tenantId,
      projectId,
      snapshotId: row.snapshot_id ?? undefined,
      subjectId: row.subject_id ?? undefined,
      subjectCanonicalKey: row.subject_canonical_key ?? undefined,
      field: row.field,
      statement: row.statement,
      reason: row.reason ?? undefined,
      correctsStatementId: row.corrects_statement_id ?? undefined,
      supersedesDeclarationId: row.supersedes_declaration_id ?? undefined,
      revision: row.revision,
      declaredBy: row.declared_by,
      declaredAt: new Date(row.declared_at).toISOString(),
      idempotencyKey: row.idempotency_key,
    }));
  }

  interface CanvasViewRow {
    id: string;
    project_id: string;
    title: string;
    description: string | null;
    snapshot_policy: string;
    snapshot_id: string | null;
    lens: string;
    hidden_subject_types: unknown;
    node_positions: unknown;
    collapsed_group_ids: unknown;
    pinned_subject_ids: unknown;
    notes: unknown;
    manual_groups: unknown;
    hypothesis_links: unknown;
    visibility: string;
    created_by: string;
    created_at: string;
    updated_at: string;
    revision: number;
  }

  const CANVAS_VIEW_COLUMNS =
    'id, project_id, title, description, snapshot_policy, snapshot_id, lens, ' +
    'hidden_subject_types, node_positions, collapsed_group_ids, pinned_subject_ids, ' +
    'notes, manual_groups, hypothesis_links, visibility, created_by, created_at, ' +
    'updated_at, revision';

  function toCanvasView(row: CanvasViewRow): CanvasViewRecord {
    return {
      id: row.id,
      tenantId,
      projectId: row.project_id,
      title: row.title,
      description: row.description ?? undefined,
      snapshotPolicy: row.snapshot_policy as CanvasViewRecord['snapshotPolicy'],
      snapshotId: row.snapshot_id ?? undefined,
      lens: row.lens,
      hiddenSubjectTypes: jsonArray(row.hidden_subject_types),
      nodePositions: jsonObject(row.node_positions) as CanvasViewRecord['nodePositions'],
      collapsedGroupIds: jsonArray(row.collapsed_group_ids),
      pinnedSubjectIds: jsonArray(row.pinned_subject_ids),
      notes: jsonList<CanvasViewRecord['notes'][number]>(row.notes),
      manualGroups: jsonList<CanvasViewRecord['manualGroups'][number]>(row.manual_groups),
      hypothesisLinks: jsonList<CanvasViewRecord['hypothesisLinks'][number]>(row.hypothesis_links),
      visibility: row.visibility as CanvasViewRecord['visibility'],
      createdBy: row.created_by,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      revision: row.revision,
    };
  }

  async function listCanvasViews(projectId: string): Promise<CanvasViewRecord[]> {
    const result = await client.query<CanvasViewRow>(
      'select ' +
        CANVAS_VIEW_COLUMNS +
        ' from procli_system_canvas_views where tenant_id = $1 and project_id = $2' +
        ' order by updated_at desc',
      [tenantId, projectId],
    );

    return result.rows.map(toCanvasView);
  }

  async function loadCanvasView(
    projectId: string,
    viewId: string,
  ): Promise<CanvasViewRecord | null> {
    const result = await client.query<CanvasViewRow>(
      'select ' +
        CANVAS_VIEW_COLUMNS +
        ' from procli_system_canvas_views' +
        ' where tenant_id = $1 and project_id = $2 and id = $3',
      [tenantId, projectId, viewId],
    );

    const row = result.rows[0];
    return row ? toCanvasView(row) : null;
  }

  return {
    async saveModel(model) {
      const { projectId, snapshotId } = model.build;

      // Replace this snapshot's model and nothing else. Relationships and
      // evidence go first: relationships reference subjects, and deleting
      // subjects first would either cascade or fail depending on the order the
      // planner picks.
      await client.query(
        `delete from procli_system_relationships
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, projectId, snapshotId],
      );
      await client.query(
        `delete from procli_system_subjects
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, projectId, snapshotId],
      );
      await client.query(
        `delete from procli_system_evidence
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, projectId, snapshotId],
      );
      await client.query(
        `delete from procli_system_extraction_runs
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, projectId, snapshotId],
      );

      for (const evidence of collectEvidence(model)) {
        await client.query(
          `insert into procli_system_evidence
             (id, tenant_id, project_id, snapshot_id, evidence_type, origin, label,
              repository_id, commit_sha, path, content_hash, start_line, end_line,
              symbol_name, symbol_kind, language, excerpt_redacted, scenario_json,
              extractor_id, extractor_version, derivation_version, validity_state,
              confidence, limitation_codes)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                   $16, $17, $18::jsonb, $19, $20, $21, $22, $23, $24::jsonb)
           on conflict (id) do nothing`,
          [
            evidence.id,
            tenantId,
            projectId,
            snapshotId,
            evidence.symbolName ? 'SYMBOL' : evidence.path ? 'SOURCE_RANGE' : 'ARTIFACT',
            evidence.origin,
            evidence.label,
            evidence.repositoryId ?? null,
            evidence.commitSha ?? null,
            evidence.path ?? null,
            evidence.contentHash ?? null,
            evidence.startLine ?? null,
            evidence.endLine ?? null,
            evidence.symbolName ?? null,
            evidence.symbolKind ?? null,
            evidence.language ?? null,
            evidence.excerptRedacted ?? null,
            evidence.scenario ? JSON.stringify(evidence.scenario) : null,
            evidence.extractorId ?? null,
            evidence.extractorVersion ?? null,
            evidence.derivationVersion ?? null,
            evidence.invalid ? 'INVALID' : 'CURRENT',
            evidence.confidence,
            JSON.stringify(evidence.limitationCodes ?? []),
          ],
        );
      }

      for (const subject of model.subjects) {
        await client.query(
          `insert into procli_system_subjects
             (id, tenant_id, project_id, snapshot_id, subject_type, canonical_key, human_name,
              technical_name, purpose, primary_evidence_ids, supporting_evidence_ids, origin,
              confidence, lifecycle_state, detail_json,
              limitation_codes, extractor_id, extractor_version, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14,
                   $15::jsonb, $16::jsonb, $17, $18, $19)`,
          [
            subject.id,
            tenantId,
            projectId,
            snapshotId,
            subject.subjectType,
            subject.canonicalKey,
            subject.humanName,
            subject.technicalName ?? null,
            subject.purpose ?? null,
            JSON.stringify(subject.evidence.slice(0, 1).map((item) => item.id)),
            JSON.stringify(subject.evidence.slice(1).map((item) => item.id)),
            subject.origin,
            subject.confidence,
            subject.lifecycleState,
            JSON.stringify(subject.detail ?? {}),
            JSON.stringify(subject.limitationCodes),
            subject.extractorId ?? null,
            subject.extractorVersion ?? null,
            subject.updatedAt ?? model.build.startedAt,
          ],
        );
      }

      for (const relationship of model.relationships) {
        await client.query(
          `insert into procli_system_relationships
             (id, tenant_id, project_id, snapshot_id, source_subject_id, target_subject_id,
              unresolved_target_ref, candidate_target_ids, relationship_type, evidence_ids,
              origin, confidence, direction, runtime_observed, inferred,
              limitation_codes, detail_json)
           values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12, $13,
                   $14, $15, $16::jsonb, $17::jsonb)`,
          [
            relationship.id,
            tenantId,
            projectId,
            snapshotId,
            relationship.sourceSubjectId,
            relationship.targetSubjectId ?? null,
            relationship.unresolvedTargetRef ?? null,
            JSON.stringify(relationship.candidateTargetIds ?? []),
            relationship.relationshipType,
            JSON.stringify(relationship.evidence.map((item) => item.id)),
            relationship.origin,
            relationship.confidence,
            relationship.direction,
            relationship.runtimeObserved,
            relationship.inferred,
            JSON.stringify(relationship.limitationCodes),
            JSON.stringify(relationship.detail ?? {}),
          ],
        );
      }

      for (const run of model.extractionRuns) {
        await client.query(
          `insert into procli_system_extraction_runs
             (id, tenant_id, project_id, snapshot_id, extractor_id, extractor_version,
              configuration_hash, outcome, subject_types, input_manifest_hash, subject_count,
              expected_subjects, limitation, started_at, completed_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15)`,
          [
            `${snapshotId}:${run.extractorId}`,
            tenantId,
            projectId,
            snapshotId,
            run.extractorId,
            run.extractorVersion,
            model.build.modelVersion,
            run.outcome,
            JSON.stringify(run.subjectTypes),
            model.build.modelVersion,
            run.extractedSubjects ?? 0,
            run.expectedSubjects ?? null,
            run.limitation ?? null,
            model.build.startedAt,
            model.build.completedAt ?? null,
          ],
        );
      }

      await client.query(
        `insert into procli_system_model_builds
           (tenant_id, project_id, snapshot_id, model_version, logic_version, state,
            domain_status_json, limitation_codes, subject_count, relationship_count,
            unresolved_count, started_at, completed_at)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12, $13)
         on conflict (tenant_id, project_id, snapshot_id) do update set
           model_version = excluded.model_version,
           logic_version = excluded.logic_version,
           state = excluded.state,
           domain_status_json = excluded.domain_status_json,
           limitation_codes = excluded.limitation_codes,
           subject_count = excluded.subject_count,
           relationship_count = excluded.relationship_count,
           unresolved_count = excluded.unresolved_count,
           started_at = excluded.started_at,
           completed_at = excluded.completed_at,
           updated_at = now()`,
        [
          tenantId,
          projectId,
          snapshotId,
          model.build.modelVersion,
          model.build.logicVersion,
          model.build.state,
          JSON.stringify(model.build.domains),
          JSON.stringify(model.build.limitationCodes),
          model.build.subjectCount,
          model.build.relationshipCount,
          model.build.unresolvedCount,
          model.build.startedAt,
          model.build.completedAt ?? null,
        ],
      );
    },

    async loadModel(key) {
      const buildResult = await client.query<BuildRow>(
        `select project_id, snapshot_id, model_version, logic_version, state,
                domain_status_json, limitation_codes, subject_count, relationship_count,
                unresolved_count, started_at, completed_at
           from procli_system_model_builds
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
        [tenantId, key.projectId, key.snapshotId],
      );

      const buildRow = buildResult.rows[0];
      if (!buildRow) return null;

      const evidence = await readEvidence(key.projectId, key.snapshotId);

      const subjectResult = await client.query<SubjectRow>(
        `select id, subject_type, canonical_key, human_name, technical_name, purpose,
                primary_evidence_ids, supporting_evidence_ids, origin, confidence,
                lifecycle_state, detail_json,
                limitation_codes, extractor_id, extractor_version, snapshot_id, updated_at
           from procli_system_subjects
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by subject_type, canonical_key`,
        [tenantId, key.projectId, key.snapshotId],
      );

      const relationshipResult = await client.query<RelationshipRow>(
        `select id, source_subject_id, target_subject_id, unresolved_target_ref,
                candidate_target_ids, relationship_type, evidence_ids, origin, confidence,
                direction, runtime_observed, inferred, limitation_codes,
                detail_json
           from procli_system_relationships
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by source_subject_id, relationship_type`,
        [tenantId, key.projectId, key.snapshotId],
      );

      const runResult = await client.query<RunRow>(
        `select extractor_id, extractor_version, outcome, subject_types, subject_count,
                expected_subjects, limitation
           from procli_system_extraction_runs
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by extractor_id`,
        [tenantId, key.projectId, key.snapshotId],
      );

      const referenced = new Set<string>();
      for (const row of subjectResult.rows) {
        for (const id of [...jsonArray(row.primary_evidence_ids), ...jsonArray(row.supporting_evidence_ids)]) {
          referenced.add(id);
        }
      }
      for (const row of relationshipResult.rows) {
        for (const id of jsonArray(row.evidence_ids)) referenced.add(id);
      }

      return {
        build: toBuildRecord(tenantId, buildRow),
        subjects: subjectResult.rows.map((row) => toSubject(row, evidence)),
        relationships: relationshipResult.rows.map((row) => toRelationship(row, evidence)),
        extractionRuns: runResult.rows.map(toExtractorRun),
        looseEvidence: [...evidence.values()].filter((item) => !referenced.has(item.id)),
      };
    },

    async listBuilds(projectId) {
      const result = await client.query<BuildRow>(
        `select project_id, snapshot_id, model_version, logic_version, state,
                domain_status_json, limitation_codes, subject_count, relationship_count,
                unresolved_count, started_at, completed_at
           from procli_system_model_builds
          where tenant_id = $1 and project_id = $2
          order by started_at desc`,
        [tenantId, projectId],
      );

      return result.rows.map((row) => toBuildRecord(tenantId, row));
    },

    async appendDeclaration(declaration) {
      // `do nothing` on the idempotency key, then read back. A retried request
      // returns the original statement rather than creating a second one that
      // would appear in history as the builder saying it twice.
      await client.query(
        `insert into procli_system_declarations
           (id, tenant_id, project_id, snapshot_id, subject_id, subject_canonical_key, field,
            statement, reason, corrects_statement_id, supersedes_declaration_id, revision,
            declared_by, declared_at, idempotency_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         on conflict (tenant_id, project_id, idempotency_key) do nothing`,
        [
          declaration.id,
          tenantId,
          declaration.projectId,
          declaration.snapshotId ?? null,
          declaration.subjectId ?? null,
          declaration.subjectCanonicalKey ?? null,
          declaration.field,
          declaration.statement,
          declaration.reason ?? null,
          declaration.correctsStatementId ?? null,
          declaration.supersedesDeclarationId ?? null,
          declaration.revision,
          declaration.declaredBy,
          declaration.declaredAt,
          declaration.idempotencyKey,
        ],
      );

      const stored = await listDeclarations(declaration.projectId);
      return stored.find((row) => row.idempotencyKey === declaration.idempotencyKey) ?? declaration;
    },

    listDeclarations,

    /**
     * Saves a canvas view.
     *
     * The revision is part of the update predicate rather than checked and then
     * written: two people saving at once would both pass a read-then-check and
     * one would silently lose their work. Here the second update matches no row
     * and the store answers with what is stored.
     */
    async saveCanvasView(view, expectedRevision) {
      const payload = [
        view.id,
        tenantId,
        view.projectId,
        view.title,
        view.description ?? null,
        view.snapshotPolicy,
        view.snapshotId ?? null,
        view.lens,
        JSON.stringify(view.hiddenSubjectTypes),
        JSON.stringify(view.nodePositions),
        JSON.stringify(view.collapsedGroupIds),
        JSON.stringify(view.pinnedSubjectIds),
        JSON.stringify(view.notes),
        JSON.stringify(view.manualGroups),
        JSON.stringify(view.hypothesisLinks),
        view.visibility,
        view.createdBy,
        view.createdAt,
        view.updatedAt,
        view.revision,
      ];

      const result = await client.query<{ id: string }>(
        `insert into procli_system_canvas_views
           (id, tenant_id, project_id, title, description, snapshot_policy, snapshot_id, lens,
            hidden_subject_types, node_positions, collapsed_group_ids, pinned_subject_ids,
            notes, manual_groups, hypothesis_links, visibility, created_by, created_at,
            updated_at, revision)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb,
                 $13::jsonb, $14::jsonb, $15::jsonb, $16, $17, $18, $19, $20)
         on conflict (id) do update set
           title = excluded.title,
           description = excluded.description,
           snapshot_policy = excluded.snapshot_policy,
           snapshot_id = excluded.snapshot_id,
           lens = excluded.lens,
           hidden_subject_types = excluded.hidden_subject_types,
           node_positions = excluded.node_positions,
           collapsed_group_ids = excluded.collapsed_group_ids,
           pinned_subject_ids = excluded.pinned_subject_ids,
           notes = excluded.notes,
           manual_groups = excluded.manual_groups,
           hypothesis_links = excluded.hypothesis_links,
           visibility = excluded.visibility,
           updated_at = excluded.updated_at,
           revision = excluded.revision
         where procli_system_canvas_views.tenant_id = excluded.tenant_id
           and procli_system_canvas_views.revision = $21
         returning id`,
        [...payload, expectedRevision ?? null],
      );

      if (result.rows.length > 0) {
        const saved = await loadCanvasView(view.projectId, view.id);
        return saved ? { saved } : {};
      }

      // No row was written. Either something is stored with a different
      // revision — a conflict — or the write lost a race it cannot recover.
      const stored = await loadCanvasView(view.projectId, view.id);
      return stored ? { conflict: stored } : {};
    },

    listCanvasViews,
    loadCanvasView,

    async deleteCanvasView(projectId, viewId) {
      const result = await client.query<{ id: string }>(
        `delete from procli_system_canvas_views
          where tenant_id = $1 and project_id = $2 and id = $3
          returning id`,
        [tenantId, projectId, viewId],
      );

      return result.rows.length > 0;
    },
  };
}

/** Every distinct evidence row a model references, deduplicated by id. */
export function collectEvidence(model: PersistedSystemModel): SourceEvidenceRef[] {
  const byId = new Map<string, SourceEvidenceRef>();

  for (const subject of model.subjects) {
    for (const evidence of subject.evidence) byId.set(evidence.id, evidence);
  }
  for (const relationship of model.relationships) {
    for (const evidence of relationship.evidence) byId.set(evidence.id, evidence);
  }
  for (const evidence of model.looseEvidence ?? []) byId.set(evidence.id, evidence);

  return [...byId.values()];
}

function toBuildRecord(tenantId: string, row: BuildRow): SystemModelBuildRecord {
  return {
    tenantId,
    projectId: row.project_id,
    snapshotId: row.snapshot_id,
    modelVersion: row.model_version,
    logicVersion: row.logic_version,
    state: row.state as SystemModelBuildRecord['state'],
    domains: jsonObject(row.domain_status_json) as Record<SystemDomain, SystemDomainStatus>,
    limitationCodes: jsonArray(row.limitation_codes),
    subjectCount: row.subject_count,
    relationshipCount: row.relationship_count,
    unresolvedCount: row.unresolved_count,
    startedAt: new Date(row.started_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : undefined,
  };
}

function toSubject(
  row: SubjectRow,
  evidence: ReadonlyMap<string, SourceEvidenceRef>,
): CanonicalSystemSubject {
  const evidenceIds = [
    ...jsonArray(row.primary_evidence_ids),
    ...jsonArray(row.supporting_evidence_ids),
  ];

  return {
    id: row.id,
    subjectType: row.subject_type as SystemSubjectType,
    canonicalKey: row.canonical_key,
    humanName: row.human_name,
    technicalName: row.technical_name ?? undefined,
    purpose: row.purpose ?? undefined,
    origin: row.origin as CanonicalSystemSubject['origin'],
    confidence: row.confidence as CanonicalSystemSubject['confidence'],
    lifecycleState: row.lifecycle_state as CanonicalSystemSubject['lifecycleState'],
    evidence: evidenceIds
      .map((id) => evidence.get(id))
      .filter((item): item is SourceEvidenceRef => item !== undefined),
    limitationCodes: jsonArray(row.limitation_codes),
    snapshotId: row.snapshot_id,
    extractorId: row.extractor_id ?? undefined,
    extractorVersion: row.extractor_version ?? undefined,
    detail: jsonObject(row.detail_json) as CanonicalSystemSubject['detail'],
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toRelationship(
  row: RelationshipRow,
  evidence: ReadonlyMap<string, SourceEvidenceRef>,
): CanonicalSystemRelationship {
  return {
    id: row.id,
    sourceSubjectId: row.source_subject_id,
    targetSubjectId: row.target_subject_id ?? undefined,
    unresolvedTargetRef: row.unresolved_target_ref ?? undefined,
    candidateTargetIds: jsonArray(row.candidate_target_ids),
    relationshipType: row.relationship_type as CanonicalSystemRelationship['relationshipType'],
    origin: row.origin as CanonicalSystemRelationship['origin'],
    confidence: row.confidence as CanonicalSystemRelationship['confidence'],
    evidence: jsonArray(row.evidence_ids)
      .map((id) => evidence.get(id))
      .filter((item): item is SourceEvidenceRef => item !== undefined),
    direction: row.direction as CanonicalSystemRelationship['direction'],
    runtimeObserved: row.runtime_observed,
    inferred: row.inferred,
    limitationCodes: jsonArray(row.limitation_codes),
    // Absent rather than empty, so a relationship the extractor recorded
    // nothing extra about does not claim an empty set of observations.
    detail: relationshipDetail(row.detail_json),
  };
}

function toExtractorRun(row: RunRow): ExtractorRun {
  return {
    extractorId: row.extractor_id,
    extractorVersion: row.extractor_version,
    subjectTypes: jsonArray(row.subject_types) as SystemSubjectType[],
    outcome: row.outcome as ExtractorRun['outcome'],
    limitation: row.limitation ?? undefined,
    expectedSubjects: row.expected_subjects ?? undefined,
    extractedSubjects: row.subject_count,
  };
}
