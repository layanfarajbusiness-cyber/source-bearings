/**
 * Storage for reconstructed pages.
 *
 * Two adapters behind one port, the same arrangement as the system-model store
 * beside it: in-memory for tests and local development, Postgres in
 * production, asserted against the same expectations.
 *
 * The write path is a replace scoped to one snapshot. Rebuilding the pages for
 * commit B rewrites the rows for commit B and touches nothing belonging to
 * commit A, so the page a reviewer looked at last week is still the page they
 * looked at.
 *
 * The model is stored as one JSON document rather than shredded into node,
 * state and action tables. That is deliberate: `StaticPageModel` is a frozen
 * contract read as a whole by exactly one consumer, and a schema that mirrored
 * its tree would have to be migrated every time the contract gained a field,
 * for no query anybody makes. Excerpts are separate rows because they are
 * filtered by role, and a role check that has to reach inside a JSON document
 * is a role check waiting to be forgotten.
 */
import type {
  PageModelSnapshotKey,
  PageModelStore,
  PageModelStoreKey,
  PageReconstructionStore,
  StoredPageModel,
  StoredPageReconstruction,
} from '@procli/domain/application-knowledge';
import type { PageSourceExcerpt, StaticPageModel } from '@procli/contracts';

import type { PgClient } from '../database/pg-pool';

/* ------------------------------------------------------------------ in memory */

function pageKey(key: PageModelStoreKey): string {
  return `${key.tenantId}::${key.projectId}::${key.snapshotId}::${key.routeSubjectId}`;
}

function snapshotPrefix(key: PageModelSnapshotKey): string {
  return `${key.tenantId}::${key.projectId}::${key.snapshotId}::`;
}

export interface InMemoryPageModelState {
  pages: Map<string, StoredPageModel>;
}

export function emptyPageModelState(): InMemoryPageModelState {
  return { pages: new Map() };
}

export function clonePageModelState(state: InMemoryPageModelState): InMemoryPageModelState {
  return { pages: new Map(state.pages) };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * An in-memory store.
 *
 * Deep-copies on the way in and out. Returning the object the caller handed
 * over would let a later mutation of it silently rewrite stored history, and a
 * test passing because of a shared reference would not notice the Postgres
 * adapter dropping a field.
 */
export function createInMemoryPageModelStore(
  // A getter rather than the state, so a caller that swaps the whole state
  // object on rollback is followed rather than left behind.
  readState: () => InMemoryPageModelState = (() => {
    const own = emptyPageModelState();
    return () => own;
  })(),
): PageModelStore {
  return {
    async savePageModels(models) {
      if (models.length === 0) return;

      const state = readState();
      const snapshots = new Set(
        models.map((model) =>
          snapshotPrefix({
            tenantId: model.tenantId,
            projectId: model.projectId,
            snapshotId: model.snapshotId,
          }),
        ),
      );

      for (const existing of [...state.pages.keys()]) {
        if ([...snapshots].some((prefix) => existing.startsWith(prefix))) {
          state.pages.delete(existing);
        }
      }

      for (const model of models) {
        state.pages.set(
          pageKey({
            tenantId: model.tenantId,
            projectId: model.projectId,
            snapshotId: model.snapshotId,
            routeSubjectId: model.routeSubjectId,
          }),
          clone(model),
        );
      }
    },

    async appendPageModels(models) {
      const state = readState();
      for (const model of models) {
        state.pages.set(
          pageKey({
            tenantId: model.tenantId,
            projectId: model.projectId,
            snapshotId: model.snapshotId,
            routeSubjectId: model.routeSubjectId,
          }),
          clone(model),
        );
      }
    },

    async loadPageModel(key) {
      const stored = readState().pages.get(pageKey(key));
      return stored ? clone(stored) : null;
    },

    async listExtractedRouteIds(key) {
      const ids = [...readState().pages.values()]
        .filter(
          (page) =>
            page.tenantId === key.tenantId &&
            page.projectId === key.projectId &&
            page.snapshotId === key.snapshotId,
        )
        .map((page) => page.routeSubjectId);

      // Sorted and de-duplicated, so a catalogue comparing two snapshots does
      // not read reordering as change.
      return [...new Set(ids)].sort((left, right) => left.localeCompare(right));
    },

    async listPageModels(key) {
      return [...readState().pages.values()]
        .filter(
          (page) =>
            page.tenantId === key.tenantId &&
            page.projectId === key.projectId &&
            page.snapshotId === key.snapshotId,
        )
        .sort((left, right) => left.routeSubjectId.localeCompare(right.routeSubjectId))
        // Excerpts dropped rather than copied: the port says this read does
        // not carry them, and an in-memory adapter that handed them over
        // anyway would let a caller work in tests and fail in production.
        .map((page) => ({ ...clone(page), excerpts: [] }));
    },
  };
}

/* ------------------------------------------------------------------- postgres */

interface PageRow {
  route_subject_id: string;
  model_json: unknown;
  extractor_id: string;
  extractor_version: string;
  extracted_at: string;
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

function jsonValue<T>(value: unknown): T {
  return (typeof value === 'string' ? (JSON.parse(value) as T) : (value as T));
}

export function createPostgresPageModelStore(
  client: PgClient,
  tenantId: string,
): PageModelStore {
  async function readExcerpts(
    projectId: string,
    snapshotId: string,
    routeSubjectId: string,
  ): Promise<PageSourceExcerpt[]> {
    const result = await client.query<ExcerptRow>(
      `select evidence_id, path, start_line, end_line, excerpt_start_line,
              excerpt_text, language, limitation_codes
         from procli_builder_only_page_excerpts
        where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          and route_subject_id = $4
        order by evidence_id asc`,
      [tenantId, projectId, snapshotId, routeSubjectId],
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
    async savePageModels(models) {
      if (models.length === 0) return;

      const snapshots = new Map<string, { projectId: string; snapshotId: string }>();
      for (const model of models) {
        snapshots.set(`${model.projectId}::${model.snapshotId}`, {
          projectId: model.projectId,
          snapshotId: model.snapshotId,
        });
      }

      for (const { projectId, snapshotId } of snapshots.values()) {
        // Excerpts first: they reference the page rows, and deleting the
        // parent first would leave them orphaned if the second statement
        // failed.
        await client.query(
          `delete from procli_builder_only_page_excerpts
            where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
          [tenantId, projectId, snapshotId],
        );
        await client.query(
          `delete from procli_builder_only_page_models
            where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
          [tenantId, projectId, snapshotId],
        );
      }

      await insertPages(models);
    },

    async appendPageModels(models) {
      // Upserted route by route: a continuation adds the routes an earlier
      // pass did not reach and leaves that pass's pages exactly as stored.
      await insertPages(models);
    },

    async loadPageModel(key) {
      return loadOne(key);
    },

    async listExtractedRouteIds(key) {
      return listIds(key);
    },

    async listPageModels(key) {
      return listAll(key);
    },
  };

  async function insertPages(models: readonly StoredPageModel[]): Promise<void> {
      for (const model of models) {
        await client.query(
          `insert into procli_builder_only_page_models
             (tenant_id, project_id, snapshot_id, route_subject_id, model_json,
              extractor_id, extractor_version, extracted_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict (tenant_id, project_id, snapshot_id, route_subject_id) do update set
             model_json = excluded.model_json,
             extractor_id = excluded.extractor_id,
             extractor_version = excluded.extractor_version,
             extracted_at = excluded.extracted_at`,
          [
            tenantId,
            model.projectId,
            model.snapshotId,
            model.routeSubjectId,
            JSON.stringify(model.model),
            model.extractorId,
            model.extractorVersion,
            model.extractedAt,
          ],
        );

        for (const excerpt of model.excerpts) {
          await client.query(
            `insert into procli_builder_only_page_excerpts
               (tenant_id, project_id, snapshot_id, route_subject_id, evidence_id,
                path, start_line, end_line, excerpt_start_line, excerpt_text,
                language, limitation_codes)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             on conflict (tenant_id, project_id, snapshot_id, route_subject_id, evidence_id)
             do nothing`,
            [
              tenantId,
              model.projectId,
              model.snapshotId,
              model.routeSubjectId,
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
      }
  }

  async function loadOne(key: PageModelStoreKey): Promise<StoredPageModel | null> {
      const result = await client.query<PageRow>(
        `select route_subject_id, model_json, extractor_id, extractor_version, extracted_at
           from procli_builder_only_page_models
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
            and route_subject_id = $4`,
        [tenantId, key.projectId, key.snapshotId, key.routeSubjectId],
      );

      const row = result.rows[0];
      if (!row) return null;

      return {
        tenantId: key.tenantId,
        projectId: key.projectId,
        snapshotId: key.snapshotId,
        routeSubjectId: row.route_subject_id,
        model: jsonValue<StaticPageModel>(row.model_json),
        excerpts: await readExcerpts(key.projectId, key.snapshotId, key.routeSubjectId),
        extractorId: row.extractor_id,
        extractorVersion: row.extractor_version,
        extractedAt: row.extracted_at,
      };
  }

  async function listIds(key: PageModelSnapshotKey): Promise<string[]> {
      const result = await client.query<{ route_subject_id: string }>(
        `select route_subject_id
           from procli_builder_only_page_models
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by route_subject_id asc`,
        [tenantId, key.projectId, key.snapshotId],
      );

      return result.rows.map((row) => row.route_subject_id);
  }

  async function listAll(key: PageModelSnapshotKey): Promise<StoredPageModel[]> {
      const result = await client.query<PageRow>(
        `select route_subject_id, model_json, extractor_id, extractor_version, extracted_at
           from procli_builder_only_page_models
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by route_subject_id asc`,
        [tenantId, key.projectId, key.snapshotId],
      );

      return result.rows.map((row) => ({
        tenantId: key.tenantId,
        projectId: key.projectId,
        snapshotId: key.snapshotId,
        routeSubjectId: row.route_subject_id,
        model: jsonValue<StaticPageModel>(row.model_json),
        // No excerpt query at all, not an empty result from one. Joining the
        // excerpt table here would turn one read into the largest query this
        // store makes, for text no journey ever shows.
        excerpts: [],
        extractorId: row.extractor_id,
        extractorVersion: row.extractor_version,
        extractedAt: row.extracted_at,
      }));
  }
}

/* ------------------------------------------------------ reconstruction records */

function reconstructionKey(record: PageModelStoreKey): string {
  return pageKey(record);
}

export interface InMemoryPageReconstructionState {
  records: Map<string, StoredPageReconstruction>;
}

export function emptyPageReconstructionState(): InMemoryPageReconstructionState {
  return { records: new Map() };
}

export function clonePageReconstructionState(
  state: InMemoryPageReconstructionState,
): InMemoryPageReconstructionState {
  return { records: new Map(state.records) };
}

export function createInMemoryPageReconstructionStore(
  readState: () => InMemoryPageReconstructionState = (() => {
    const own = emptyPageReconstructionState();
    return () => own;
  })(),
): PageReconstructionStore {
  const inSnapshot = (record: StoredPageReconstruction, key: PageModelSnapshotKey): boolean =>
    record.tenantId === key.tenantId &&
    record.projectId === key.projectId &&
    record.snapshotId === key.snapshotId;

  return {
    async savePageReconstructions(records) {
      const state = readState();
      for (const record of records) state.records.set(reconstructionKey(record), clone(record));
    },

    async loadPageReconstruction(key) {
      const stored = readState().records.get(reconstructionKey(key));
      return stored ? clone(stored) : null;
    },

    async listPageReconstructions(key) {
      return [...readState().records.values()]
        .filter((record) => inSnapshot(record, key))
        .sort((left, right) => left.routeSubjectId.localeCompare(right.routeSubjectId))
        .map(clone);
    },
  };
}

interface ReconstructionRow {
  route_subject_id: string;
  status: StoredPageReconstruction['status'];
  reason_code: StoredPageReconstruction['reason'];
  page_file: string | null;
  attempted: boolean;
  extractor_id: string;
  extractor_version: string;
  completed_at: string | Date;
  limitation_codes: unknown;
  retryable: boolean;
  deferred: boolean;
}

const RECONSTRUCTION_COLUMNS = `route_subject_id, status, reason_code, page_file, attempted,
  extractor_id, extractor_version, completed_at, limitation_codes, retryable, deferred`;

function reconstructionFromRow(
  key: PageModelSnapshotKey,
  row: ReconstructionRow,
): StoredPageReconstruction {
  return {
    tenantId: key.tenantId,
    projectId: key.projectId,
    snapshotId: key.snapshotId,
    routeSubjectId: row.route_subject_id,
    status: row.status,
    reason: row.reason_code,
    pageFile: row.page_file ?? undefined,
    attempted: row.attempted,
    extractorId: row.extractor_id,
    extractorVersion: row.extractor_version,
    completedAt:
      row.completed_at instanceof Date ? row.completed_at.toISOString() : String(row.completed_at),
    limitationCodes: jsonArray(row.limitation_codes),
    retryable: row.retryable,
    deferred: row.deferred,
  };
}

export function createPostgresPageReconstructionStore(
  client: PgClient,
  tenantId: string,
): PageReconstructionStore {
  return {
    async savePageReconstructions(records) {
      for (const record of records) {
        await client.query(
          `insert into procli_builder_only_page_reconstructions
             (tenant_id, project_id, snapshot_id, ${RECONSTRUCTION_COLUMNS})
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           on conflict (tenant_id, project_id, snapshot_id, route_subject_id) do update set
             status = excluded.status,
             reason_code = excluded.reason_code,
             page_file = excluded.page_file,
             attempted = excluded.attempted,
             extractor_id = excluded.extractor_id,
             extractor_version = excluded.extractor_version,
             completed_at = excluded.completed_at,
             limitation_codes = excluded.limitation_codes,
             retryable = excluded.retryable,
             deferred = excluded.deferred`,
          [
            tenantId,
            record.projectId,
            record.snapshotId,
            record.routeSubjectId,
            record.status,
            record.reason,
            record.pageFile ?? null,
            record.attempted,
            record.extractorId,
            record.extractorVersion,
            record.completedAt,
            JSON.stringify([...record.limitationCodes]),
            record.retryable,
            record.deferred,
          ],
        );
      }
    },

    async loadPageReconstruction(key) {
      const result = await client.query<ReconstructionRow>(
        `select ${RECONSTRUCTION_COLUMNS}
           from procli_builder_only_page_reconstructions
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
            and route_subject_id = $4`,
        [tenantId, key.projectId, key.snapshotId, key.routeSubjectId],
      );
      const row = result.rows[0];
      return row ? reconstructionFromRow(key, row) : null;
    },

    async listPageReconstructions(key) {
      const result = await client.query<ReconstructionRow>(
        `select ${RECONSTRUCTION_COLUMNS}
           from procli_builder_only_page_reconstructions
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by route_subject_id asc`,
        [tenantId, key.projectId, key.snapshotId],
      );
      return result.rows.map((row) => reconstructionFromRow(key, row));
    },
  };
}
