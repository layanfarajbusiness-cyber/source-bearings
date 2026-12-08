import { serializeWorkspace, hashRequirementSet } from '@procli/analysis/workspace';
import type { Requirement, WorkspaceResult } from '@procli/analysis/workspace';
import { cacheKeyForScan, type RequirementSetRecord, type ScanSummaryRecord, type WorkspaceStore, type WorkspaceTenantContext } from './workspace-store';

interface QueryResult<Row> { rows: Row[]; }
export interface PgQueryable {
  query<Row = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<Row>>;
}
export interface PgClient extends PgQueryable { release(): void; }
export interface PgPool extends PgQueryable { connect?: () => Promise<PgClient>; }
type PgPoolConstructor = new (config: { connectionString: string; ssl?: { rejectUnauthorized: boolean } }) => PgPool;

export interface CreatePostgresManifestStoreInput {
  connectionString?: string;
  ssl?: boolean;
  pool?: PgPool;
}

async function loadPgPoolConstructor(): Promise<PgPoolConstructor> {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<{ Pool: PgPoolConstructor }>;
  try { return (await dynamicImport('pg')).Pool; }
  catch { throw new Error('The pg package is required when PROCLI_STORE_MODE=postgres. Install it: npm install pg'); }
}

/**
 * The most bind parameters this store will put in one statement.
 *
 * These inserts used to be one statement per table, however many rows the scan
 * produced, and that is fine until a repository is big enough. A run against a
 * real repository died at BUILDING_WORKSPACE with
 *
 *   bind message has 1824 parameter formats but 0 parameters
 *
 * on every attempt — 304 journeys times six columns, deterministic, and fatal
 * to the whole run. A Bind that large is also close to nothing anyone tests:
 * Postgres caps a statement at 65535 parameters, so an unbounded insert is a
 * repository-size bomb even where the driver serialises it correctly.
 *
 * Bounding by parameters rather than rows keeps that ceiling the same whatever
 * a table's column count is, and the chunks run in the caller's transaction, so
 * a scan is still all-or-nothing.
 */
const MAX_BIND_PARAMETERS = 1000;

/**
 * One insert per chunk of rows, in order.
 *
 * Returns an array rather than a statement so the caller cannot accidentally
 * run only the first chunk: there is no single-statement form to reach for.
 */
function buildBulkInserts(
  table: string,
  columns: string[],
  rows: Array<Array<string | number | boolean | null>>,
): Array<{ text: string; values: Array<string | number | boolean | null> }> {
  if (rows.length === 0) return [];

  // At least one row per statement even for an implausibly wide table: a chunk
  // size of zero would loop forever.
  const rowsPerStatement = Math.max(1, Math.floor(MAX_BIND_PARAMETERS / columns.length));
  const statements: Array<{ text: string; values: Array<string | number | boolean | null> }> = [];

  for (let start = 0; start < rows.length; start += rowsPerStatement) {
    const chunk = rows.slice(start, start + rowsPerStatement);
    const values: Array<string | number | boolean | null> = [];
    // Numbering restarts per statement, because each is bound on its own.
    let parameter = 1;
    const tuples = chunk.map((row) => {
      values.push(...row);
      return `(${row.map(() => `$${parameter++}`).join(', ')})`;
    });
    statements.push({
      text: `insert into ${table} (${columns.join(', ')}) values ${tuples.join(', ')}`,
      values,
    });
  }

  return statements;
}

function parseDocument(value: unknown): WorkspaceResult {
  return typeof value === 'string' ? JSON.parse(value) as WorkspaceResult : value as WorkspaceResult;
}

export async function createPostgresWorkspaceStore(input: CreatePostgresManifestStoreInput = {}): Promise<WorkspaceStore> {
  const pool = input.pool ?? new (await loadPgPoolConstructor())({
    connectionString: input.connectionString ?? '',
    ssl: input.ssl === true ? { rejectUnauthorized: false } : undefined,
  });

  async function scoped<T>(context: WorkspaceTenantContext | undefined, work: (db: PgQueryable, tenantId: string) => Promise<T>): Promise<T> {
    // Unit fakes predate tenant context and have no connect(). A real pool must
    // never execute an autocommit manifest query because RLS context is local to
    // one checked-out transaction.
    if (!pool.connect) return work(pool, context?.tenantId ?? 'tenant_test');
    if (!context?.tenantId) throw new Error('WorkspaceStore requires verified tenant context.');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [context.tenantId]);
      await client.query("select set_config('app.user_id', $1, true)", [context.userId ?? '']);
      const result = await work(client, context.tenantId);
      await client.query('commit');
      return result;
    } catch (error) {
      try { await client.query('rollback'); } catch { /* original error wins */ }
      throw error;
    } finally { client.release(); }
  }

  async function persistRows(db: PgQueryable, result: WorkspaceResult, tenantId: string): Promise<void> {
    const persisted = serializeWorkspace(result);
    const scanId = result.graph.scan.id;
    for (const table of ['procli_nodes','procli_edges','procli_findings','procli_reconciliation','procli_claims','procli_runtime_evidence','procli_journeys']) {
      await db.query(`delete from ${table} where tenant_id = $1 and scan_id = $2`, [tenantId, scanId]);
    }
    const inserts = [
      ...buildBulkInserts('procli_nodes', ['scan_id','id','family','type','label','provenance_json','evidence','confidence','meta_json','tenant_id'], persisted.nodes.map((n) => [n.scanId,n.id,n.family,n.type,n.label,n.provenanceJson,n.evidence,n.confidence,n.metaJson,tenantId])),
      ...buildBulkInserts('procli_edges', ['scan_id','id','from_id','to_id','type','status','evidence','provenance_json','reason','tenant_id'], persisted.edges.map((e) => [e.scanId,e.id,e.fromId,e.toId,e.type,e.status,e.evidence,e.provenanceJson,e.reason,tenantId])),
      ...buildBulkInserts('procli_findings', ['scan_id','id','producer','rule_id','severity','title','target_node','target_edge','loc_json','tenant_id'], persisted.findings.map((f) => [f.scanId,f.id,f.producer,f.ruleId,f.severity,f.title,f.targetNode,f.targetEdge,f.locJson,tenantId])),
      ...buildBulkInserts('procli_reconciliation', ['scan_id','row_id','requirement_id','state','bound_by','evidence_refs_json','tenant_id'], persisted.reconciliation.map((r) => [r.scanId,r.rowId,r.requirementId,r.state,r.boundBy,r.evidenceRefsJson,tenantId])),
      ...buildBulkInserts('procli_claims', ['scan_id','id','template_id','verdict','bound_by','unmet_json','tenant_id'], persisted.claims.map((c) => [c.scanId,c.id,c.templateId,c.verdict,c.boundBy,c.unmetJson,tenantId])),
      ...buildBulkInserts('procli_runtime_evidence', ['scan_id','path_key','kind','covered','source_report','tenant_id'], persisted.runtimeEvidence.map((r) => [r.scanId,r.pathKey,r.kind,r.covered,r.sourceReport,tenantId])),
      ...buildBulkInserts('procli_journeys', ['scan_id','id','capability','ordered_node_ids_json','status','tenant_id'], persisted.journeys.map((j) => [j.scanId,j.id,j.capability,j.orderedNodeIdsJson,j.status,tenantId])),
    ];
    for (const insert of inserts) await db.query(insert.text, insert.values);
  }

  return {
    async saveScan(result, context) {
      return scoped(context, async (db, tenantId) => {
        const scan = result.graph.scan;
        await db.query([
          'insert into procli_scans (id, repo, branch, commit, repo_hash, stack, status, coverage, finished_at, tenant_id)',
          "values ($1,$2,$3,$4,$5,$6,'finished',$7,now(),$8)",
          "on conflict (id) do update set status='finished',coverage=excluded.coverage,finished_at=now()",
        ].join(' '), [scan.id,scan.repo,scan.branch,scan.commit,scan.repoHash,scan.stack,scan.coverage,tenantId]);
        await persistRows(db, result, tenantId);
        await db.query([
          'insert into procli_scan_documents (scan_id, repo_hash, overall, document_json, tenant_id)',
          'values ($1,$2,$3,$4,$5)',
          'on conflict (scan_id) do update set repo_hash=excluded.repo_hash,overall=excluded.overall,document_json=excluded.document_json',
        ].join(' '), [scan.id,cacheKeyForScan(scan),result.rollup.overall,JSON.stringify(result),tenantId]);
      });
    },
    async getScan(id, context) {
      return scoped(context, async (db, tenantId) => {
        const result = await db.query<{ document_json: unknown }>('select document_json from procli_scan_documents where scan_id=$1 and tenant_id=$2 limit 1', [id,tenantId]);
        return result.rows[0] ? parseDocument(result.rows[0].document_json) : undefined;
      });
    },
    async findByCacheKey(cacheKey, context) {
      return scoped(context, async (db, tenantId) => {
        const result = await db.query<{ document_json: unknown }>('select document_json from procli_scan_documents where repo_hash=$1 and tenant_id=$2 order by created_at asc limit 1', [cacheKey,tenantId]);
        return result.rows[0] ? parseDocument(result.rows[0].document_json) : undefined;
      });
    },
    async listScans(context): Promise<ScanSummaryRecord[]> {
      return scoped(context, async (db, tenantId) => {
        const result = await db.query<Record<string, unknown>>([
          'select s.id,s.repo,s.branch,s.commit,s.repo_hash,s.coverage,d.overall',
          'from procli_scans s join procli_scan_documents d on d.tenant_id=s.tenant_id and d.scan_id=s.id',
          'where s.tenant_id=$1 order by s.id asc',
        ].join(' '), [tenantId]);
        return result.rows.map((row) => ({ id:String(row.id),repo:String(row.repo),branch:String(row.branch),commit:String(row.commit),repoHash:String(row.repo_hash),coverage:Number(row.coverage),overall:String(row.overall) }));
      });
    },
    async saveRequirements(projectId, requirements, context): Promise<RequirementSetRecord> {
      return scoped(context, async (db, tenantId) => {
        const ordered = [...requirements].sort((a,b) => a.id.localeCompare(b.id));
        await db.query('delete from procli_requirements where tenant_id=$1 and project_id=$2', [tenantId,projectId]);
        const inserts = buildBulkInserts('procli_requirements', ['project_id','id','capability','journey_json','expects_json','anchors_json','tenant_id'], ordered.map((requirement) => [projectId,requirement.id,requirement.capability,JSON.stringify(requirement.journey ?? null),JSON.stringify(requirement.expects ?? null),JSON.stringify(requirement.anchors ?? null),tenantId]));
        for (const insert of inserts) await db.query(insert.text, insert.values);
        return { projectId, requirements: ordered, contentHash: hashRequirementSet(ordered) };
      });
    },
    async getRequirements(projectId, context): Promise<RequirementSetRecord | undefined> {
      return scoped(context, async (db, tenantId) => {
        const result = await db.query<Record<string, unknown>>('select id,capability,journey_json,expects_json,anchors_json from procli_requirements where tenant_id=$1 and project_id=$2 order by id', [tenantId,projectId]);
        if (result.rows.length === 0) return undefined;
        const requirements: Requirement[] = result.rows.map((row) => ({
          id:String(row.id), capability:String(row.capability),
          ...(row.journey_json ? { journey: typeof row.journey_json === 'string' ? JSON.parse(row.journey_json) : row.journey_json } : {}),
          ...(row.expects_json ? { expects: typeof row.expects_json === 'string' ? JSON.parse(row.expects_json) : row.expects_json } : {}),
          ...(row.anchors_json ? { anchors: typeof row.anchors_json === 'string' ? JSON.parse(row.anchors_json) : row.anchors_json } : {}),
        }));
        return { projectId, requirements, contentHash: hashRequirementSet(requirements) };
      });
    },
  };
}
