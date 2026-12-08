/**
 * Manifest store — persistence for Assurance Graph scans (§15). The in-memory
 * implementation holds full `WorkspaceResult` objects, indexed by scan id and by
 * `repoHash` for content-addressed dedupe (identical inputs => identical scan).
 *
 * A Postgres implementation can back the same interface using
 * `serializeWorkspace`/`deserializeGraph` over migration `002_manifest_graph.sql`.
 */
import type { WorkspaceResult } from "@procli/analysis/workspace";
import type { Requirement } from "@procli/analysis/workspace";
import { hashRequirementSet } from "@procli/analysis/workspace";

export interface ScanSummaryRecord {
  id: string;
  repo: string;
  branch: string;
  commit: string;
  repoHash: string;
  coverage: number;
  overall: string;
}

export interface RequirementSetRecord {
  projectId: string;
  requirements: Requirement[];
  contentHash: string;
}

export interface WorkspaceTenantContext {
  tenantId: string;
  userId: string | null;
}

export interface WorkspaceStore {
  saveScan(result: WorkspaceResult, context?: WorkspaceTenantContext): Promise<void>;
  getScan(id: string, context?: WorkspaceTenantContext): Promise<WorkspaceResult | undefined>;
  /** Content-addressed lookup by composite inputs hash (§AA). */
  findByCacheKey(cacheKey: string, context?: WorkspaceTenantContext): Promise<WorkspaceResult | undefined>;
  listScans(context?: WorkspaceTenantContext): Promise<ScanSummaryRecord[]>;
  saveRequirements(projectId: string, requirements: Requirement[], context?: WorkspaceTenantContext): Promise<RequirementSetRecord>;
  getRequirements(projectId: string, context?: WorkspaceTenantContext): Promise<RequirementSetRecord | undefined>;
}

export function bindWorkspaceStore(store: WorkspaceStore, context: WorkspaceTenantContext): WorkspaceStore {
  return {
    saveScan: (result) => store.saveScan(result, context),
    getScan: (id) => store.getScan(id, context),
    findByCacheKey: (key) => store.findByCacheKey(key, context),
    listScans: () => store.listScans(context),
    saveRequirements: (projectId, requirements) => store.saveRequirements(projectId, requirements, context),
    getRequirements: (projectId) => store.getRequirements(projectId, context),
  };
}

/** The cache key for a scan: composite inputs hash, falling back to repo hash. */
export function cacheKeyForScan(scan: { inputsHash?: string; repoHash: string }): string {
  return scan.inputsHash ?? scan.repoHash;
}

export function createInMemoryWorkspaceStore(): WorkspaceStore {
  const scans = new Map<string, WorkspaceResult>();
  const byCacheKey = new Map<string, string>();
  const requirementsByProject = new Map<string, RequirementSetRecord>();

  return {
    async saveScan(result) {
      const id = result.graph.scan.id;
      scans.set(id, result);
      byCacheKey.set(cacheKeyForScan(result.graph.scan), id);
    },

    async getScan(id) {
      return scans.get(id);
    },

    async findByCacheKey(cacheKey) {
      const id = byCacheKey.get(cacheKey);
      return id ? scans.get(id) : undefined;
    },

    async listScans() {
      return [...scans.values()]
        .map((result) => ({
          id: result.graph.scan.id,
          repo: result.graph.scan.repo,
          branch: result.graph.scan.branch,
          commit: result.graph.scan.commit,
          repoHash: result.graph.scan.repoHash,
          coverage: result.graph.scan.coverage,
          overall: result.rollup.overall,
        }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },

    async saveRequirements(projectId, requirements) {
      const ordered = [...requirements].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const record = {
        projectId,
        requirements: ordered,
        contentHash: hashRequirementSet(ordered),
      };
      requirementsByProject.set(projectId, record);
      return record;
    },

    async getRequirements(projectId) {
      return requirementsByProject.get(projectId);
    },

  };
}
