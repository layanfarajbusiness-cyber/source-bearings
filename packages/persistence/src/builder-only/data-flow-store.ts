/**
 * Storage for traced data flows.
 *
 * Two adapters behind one port, the same arrangement as the page-model store
 * beside it: in-memory for tests and local development, Postgres in
 * production, asserted against the same expectations.
 *
 * The write path is a replace scoped to one snapshot. Rebuilding the flows for
 * commit B rewrites the rows for commit B and touches nothing belonging to
 * commit A, so the flow a reviewer read last week is still the flow they read.
 *
 * The flow is stored as one JSON document rather than shredded into step,
 * value, mapping and edge tables. That is deliberate: `DataFlowDto` is a
 * frozen contract read as a whole by exactly one consumer, and a schema that
 * mirrored its graph would need migrating every time the contract gained a
 * field, for no query anybody makes. The catalogue's own columns are stored
 * beside it so a list of a thousand flows does not have to parse a thousand
 * documents to sort by completeness.
 *
 * Excerpts are separate rows because they are filtered by role, and a role
 * check that has to reach inside a JSON document is a role check waiting to be
 * forgotten.
 */
import type { DataFlowDto, PageSourceExcerpt } from '@procli/contracts';
import type {
  DataFlowSnapshotKey,
  DataFlowStore,
  DataFlowStoreKey,
  StoredDataFlow,
} from '@procli/domain/application-knowledge';

import type { PgClient } from '../database/pg-pool';

/* ----------------------------------------------------------------- in memory */

function flowKey(key: DataFlowStoreKey): string {
  return `${key.tenantId}::${key.projectId}::${key.snapshotId}::${key.flowId}`;
}

function snapshotPrefix(key: DataFlowSnapshotKey): string {
  return `${key.tenantId}::${key.projectId}::${key.snapshotId}::`;
}

export interface InMemoryDataFlowState {
  flows: Map<string, StoredDataFlow>;
}

export function emptyDataFlowState(): InMemoryDataFlowState {
  return { flows: new Map() };
}

export function cloneDataFlowState(state: InMemoryDataFlowState): InMemoryDataFlowState {
  return { flows: new Map(state.flows) };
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
export function createInMemoryDataFlowStore(
  // A getter rather than the state, so a caller that swaps the whole state
  // object on rollback is followed rather than left behind.
  readState: () => InMemoryDataFlowState = (() => {
    const own = emptyDataFlowState();
    return () => own;
  })(),
): DataFlowStore {
  return {
    async saveDataFlows(records) {
      if (records.length === 0) return;

      const state = readState();
      const snapshots = new Set(
        records.map((record) =>
          snapshotPrefix({
            tenantId: record.tenantId,
            projectId: record.projectId,
            snapshotId: record.snapshotId,
          }),
        ),
      );

      for (const existing of [...state.flows.keys()]) {
        if ([...snapshots].some((prefix) => existing.startsWith(prefix))) {
          state.flows.delete(existing);
        }
      }

      for (const record of records) {
        state.flows.set(
          flowKey({
            tenantId: record.tenantId,
            projectId: record.projectId,
            snapshotId: record.snapshotId,
            flowId: record.flowId,
          }),
          clone(record),
        );
      }
    },

    async loadDataFlow(key) {
      const stored = readState().flows.get(flowKey(key));
      return stored ? clone(stored) : null;
    },

    async listDataFlows(key) {
      return [...readState().flows.values()]
        .filter(
          (record) =>
            record.tenantId === key.tenantId &&
            record.projectId === key.projectId &&
            record.snapshotId === key.snapshotId,
        )
        .sort((left, right) => left.flowId.localeCompare(right.flowId))
        // Excerpts dropped rather than copied: the port says this read does
        // not carry them, and an in-memory adapter that handed them over
        // anyway would let a caller work in tests and fail in production.
        .map((record) => ({ ...clone(record), excerpts: [] }));
    },
  };
}

/* ------------------------------------------------------------------ postgres */

interface FlowRow {
  flow_id: string;
  start_subject_id: string;
  flow_json: unknown;
  eligible_entry_count: number;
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
  return typeof value === 'string' ? (JSON.parse(value) as T) : (value as T);
}

export function createPostgresDataFlowStore(
  client: PgClient,
  tenantId: string,
): DataFlowStore {
  async function readExcerpts(
    projectId: string,
    snapshotId: string,
    flowId: string,
  ): Promise<PageSourceExcerpt[]> {
    const result = await client.query<ExcerptRow>(
      `select evidence_id, path, start_line, end_line, excerpt_start_line,
              excerpt_text, language, limitation_codes
         from procli_builder_only_data_flow_excerpts
        where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          and flow_id = $4
        order by evidence_id asc`,
      [tenantId, projectId, snapshotId, flowId],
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
    async saveDataFlows(records) {
      if (records.length === 0) return;

      const snapshots = new Map<string, { projectId: string; snapshotId: string }>();
      for (const record of records) {
        snapshots.set(`${record.projectId}::${record.snapshotId}`, {
          projectId: record.projectId,
          snapshotId: record.snapshotId,
        });
      }

      for (const { projectId, snapshotId } of snapshots.values()) {
        // Excerpts first: they reference the flow rows, and deleting the
        // parent first would leave them orphaned if the second statement
        // failed.
        await client.query(
          `delete from procli_builder_only_data_flow_excerpts
            where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
          [tenantId, projectId, snapshotId],
        );
        await client.query(
          `delete from procli_builder_only_data_flows
            where tenant_id = $1 and project_id = $2 and snapshot_id = $3`,
          [tenantId, projectId, snapshotId],
        );
      }

      for (const record of records) {
        await client.query(
          `insert into procli_builder_only_data_flows
             (tenant_id, project_id, snapshot_id, flow_id, start_subject_id, flow_json,
              eligible_entry_count, extractor_id, extractor_version, extracted_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            tenantId,
            record.projectId,
            record.snapshotId,
            record.flowId,
            record.startSubjectId,
            JSON.stringify(record.flow),
            record.snapshotEligibleEntryCount,
            record.extractorId,
            record.extractorVersion,
            record.extractedAt,
          ],
        );

        for (const excerpt of record.excerpts) {
          await client.query(
            `insert into procli_builder_only_data_flow_excerpts
               (tenant_id, project_id, snapshot_id, flow_id, evidence_id,
                path, start_line, end_line, excerpt_start_line, excerpt_text,
                language, limitation_codes)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             on conflict (tenant_id, project_id, snapshot_id, flow_id, evidence_id)
             do nothing`,
            [
              tenantId,
              record.projectId,
              record.snapshotId,
              record.flowId,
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
    },

    async loadDataFlow(key) {
      const result = await client.query<FlowRow>(
        `select flow_id, start_subject_id, flow_json, eligible_entry_count,
                extractor_id, extractor_version, extracted_at
           from procli_builder_only_data_flows
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3 and flow_id = $4`,
        [tenantId, key.projectId, key.snapshotId, key.flowId],
      );

      const row = result.rows[0];
      if (!row) return null;

      return {
        tenantId: key.tenantId,
        projectId: key.projectId,
        snapshotId: key.snapshotId,
        flowId: row.flow_id,
        startSubjectId: row.start_subject_id,
        flow: jsonValue<DataFlowDto>(row.flow_json),
        snapshotEligibleEntryCount: row.eligible_entry_count,
        excerpts: await readExcerpts(key.projectId, key.snapshotId, key.flowId),
        extractorId: row.extractor_id,
        extractorVersion: row.extractor_version,
        extractedAt: row.extracted_at,
      };
    },

    async listDataFlows(key) {
      const result = await client.query<FlowRow>(
        `select flow_id, start_subject_id, flow_json, eligible_entry_count,
                extractor_id, extractor_version, extracted_at
           from procli_builder_only_data_flows
          where tenant_id = $1 and project_id = $2 and snapshot_id = $3
          order by flow_id asc`,
        [tenantId, key.projectId, key.snapshotId],
      );

      return result.rows.map((row) => ({
        tenantId: key.tenantId,
        projectId: key.projectId,
        snapshotId: key.snapshotId,
        flowId: row.flow_id,
        startSubjectId: row.start_subject_id,
        flow: jsonValue<DataFlowDto>(row.flow_json),
        snapshotEligibleEntryCount: row.eligible_entry_count,
        // No excerpt query at all, not an empty result from one. Joining the
        // excerpt table here would turn one read into the largest query this
        // store makes, for text no catalogue ever shows.
        excerpts: [],
        extractorId: row.extractor_id,
        extractorVersion: row.extractor_version,
        extractedAt: row.extracted_at,
      }));
    },
  };
}
