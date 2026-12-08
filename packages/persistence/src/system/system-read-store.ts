/**
 * Storage for system-model read models.
 *
 * Projections are derived and disposable; losing them costs a reprojection,
 * never a fact. What is stored alongside each one is the logic version that
 * built it, so a stale-logic row is identifiable rather than quietly served.
 */
import type { StoredSystemProjection, SystemReadModelStore } from '@procli/domain/system-model';
import type { PgClient } from '../database/pg-pool';

function projectionKey(key: {
  tenantId: string;
  projectId: string;
  role: string;
  routeKey: string;
  snapshotId?: string;
}): string {
  return [key.tenantId, key.projectId, key.role, key.routeKey, key.snapshotId ?? ''].join('::');
}

export function createInMemorySystemReadStore(): SystemReadModelStore {
  const rows = new Map<string, StoredSystemProjection>();

  return {
    async find(key) {
      return rows.get(projectionKey(key)) ?? null;
    },

    async save(projection) {
      rows.set(projectionKey(projection), projection);
    },

    async invalidateProject(tenantId, projectId) {
      for (const [key, row] of rows) {
        if (row.tenantId === tenantId && row.projectId === projectId) rows.delete(key);
      }
    },
  };
}

export function createPostgresSystemReadStore(
  client: PgClient,
  tenantId: string,
): SystemReadModelStore {
  return {
    async find(key) {
      const result = await client.query<{
        snapshot_id: string;
        role_projection: string;
        route_key: string;
        projection_version: string;
        projected_at: string;
        payload_json: unknown;
      }>(
        `select snapshot_id, role_projection, route_key, projection_version, projected_at, payload_json
           from procli_system_projections
          where tenant_id = $1 and project_id = $2 and role_projection = $3
            and route_key = $4 and snapshot_id = $5`,
        [tenantId, key.projectId, key.role, key.routeKey, key.snapshotId ?? ''],
      );

      const row = result.rows[0];
      if (!row) return null;

      return {
        tenantId,
        projectId: key.projectId,
        snapshotId: row.snapshot_id || undefined,
        role: row.role_projection as StoredSystemProjection['role'],
        routeKey: row.route_key,
        projectionVersion: row.projection_version,
        projectedAt: new Date(row.projected_at).toISOString(),
        payload:
          typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json,
      };
    },

    async save(projection) {
      await client.query(
        `insert into procli_system_projections
           (tenant_id, project_id, snapshot_id, role_projection, route_key,
            projection_version, projected_at, payload_json)
         values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         on conflict (tenant_id, project_id, role_projection, route_key, snapshot_id)
           do update set projection_version = excluded.projection_version,
                         projected_at = excluded.projected_at,
                         payload_json = excluded.payload_json,
                         updated_at = now()`,
        [
          tenantId,
          projection.projectId,
          projection.snapshotId ?? '',
          projection.role,
          projection.routeKey,
          projection.projectionVersion,
          projection.projectedAt,
          JSON.stringify(projection.payload),
        ],
      );
    },

    async invalidateProject(_tenantId, projectId) {
      await client.query(
        `delete from procli_system_projections where tenant_id = $1 and project_id = $2`,
        [tenantId, projectId],
      );
    },
  };
}
