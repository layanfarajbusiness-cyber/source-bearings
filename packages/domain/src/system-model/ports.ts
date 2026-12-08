/**
 * Ports for the system-model workspace.
 *
 * The query services depend on these rather
 * than on a database, so the workspace is exercised against an in-memory
 * gateway in tests and Postgres in production with the same assertions.
 */
import type { SystemModelBundle } from './source.types';
import type { RoleProjection } from './visibility';

export interface SystemReadContext {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly role: RoleProjection;
  /** Selected snapshot. Defaults to the latest extracted one. */
  readonly snapshotId?: string;
  readonly correlationId: string;
}

/**
 * Reads the canonical model for one project and snapshot.
 *
 * An implementation that cannot reach a domain marks it unavailable in the
 * bundle rather than returning an empty list — a system with no extracted data
 * stores and a system whose data-store extractor failed look identical
 * otherwise.
 */
export interface SystemModelGateway {
  loadBundle(context: SystemReadContext): Promise<SystemModelBundle>;
}

export interface StoredSystemProjection {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly role: RoleProjection;
  readonly routeKey: string;
  readonly projectionVersion: string;
  readonly projectedAt: string;
  readonly payload: unknown;
}

export interface SystemReadModelStore {
  find(key: {
    readonly tenantId: string;
    readonly projectId: string;
    readonly role: RoleProjection;
    readonly routeKey: string;
    readonly snapshotId?: string;
  }): Promise<StoredSystemProjection | null>;

  save(projection: StoredSystemProjection): Promise<void>;

  invalidateProject(tenantId: string, projectId: string): Promise<void>;
}
