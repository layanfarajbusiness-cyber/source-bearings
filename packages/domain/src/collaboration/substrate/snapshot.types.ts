/**
 * Snapshot identity.
 *
 * A snapshot is one immutable commit of one repository in one project. Every
 * repository-derived fact — the System Model, the reconstructed pages, the
 * data flows and the gaps — hangs off exactly one of these (INV-01).
 *
 * This is deliberately not `procli_scans`. That table is an analysis *run*: its
 * id arrives in the request body, it carries no tenant, and it is
 * content-address-deduped across callers, so two tenants scanning the same
 * open-source commit resolve to a single row. Pointing a tenant's analysis at
 * that would be both a correctness and a privacy defect. A snapshot also has to
 * support several runs — the initial analysis, then a rescan of the same commit
 * after a fix — which a 1:1 scan row cannot express.
 */

export type RepositoryProvider = "github" | "gitlab" | "uploaded_git" | "uploaded_snapshot";

/**
 * The grant a tenant holds on a source provider — for GitHub, an App
 * installation.
 *
 * Holding the grant is not the same as having connected a repository: an
 * installation can share ten repositories of which none is yet part of a
 * project. Keeping the two separate is what lets the interface say "GitHub is
 * connected, choose a repository" instead of conflating an empty project list
 * with an absent integration.
 */
export interface ProviderInstallation {
  readonly tenantId: string;
  readonly provider: RepositoryProvider;
  readonly installationId: string;
  /** The account the app is installed on. */
  readonly accountLogin: string;
  readonly accountType: "User" | "Organization" | "Unknown";
  readonly repositorySelection: "all" | "selected";
  readonly linkedBy: string;
  readonly linkedAt: string;
  readonly lastReadAt: string | null;
}

export type RepositoryConnectionStatus = "connected" | "disconnected";

export type RepositoryVisibility = "private" | "internal" | "public";

export interface RepositoryRef {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly provider: RepositoryProvider;
  readonly ownerName: string | null;
  readonly repositoryName: string;
  readonly defaultBranch: string | null;
  /** The provider's own id for the repository. Survives a rename; the name does not. */
  readonly providerRepositoryId: string | null;
  readonly visibility: RepositoryVisibility | null;
  /**
   * Points at the grant that lets Procli read this repository — for GitHub, the
   * App installation, as `github-installation:<id>`.
   *
   * Never a token. The grant is what is recorded; the short-lived credential it
   * yields is minted per request and never stored, so a database read can no
   * more access the repository than a stranger can.
   */
  readonly credentialReference: string | null;
  readonly connectionStatus: RepositoryConnectionStatus;
  readonly connectedAt: string;
  readonly disconnectedAt: string | null;
}

/** Builds the credential reference for a GitHub App installation. */
export function githubInstallationReference(installationId: string): string {
  return `github-installation:${installationId}`;
}

/** Reads a GitHub installation id back out of a credential reference. */
export function installationIdFromReference(reference: string | null): string | null {
  if (!reference) return null;
  const match = /^github-installation:(.+)$/.exec(reference);
  return match ? match[1] : null;
}

export interface RepositorySnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly repositoryId: string;
  /** Contextual only. A branch moves; the commit is the identity. */
  readonly branchName: string;
  readonly commitSha: string;
  readonly treeSha: string | null;
  readonly capturedAt: string;
  /** Links to the manifest fact layer's analysis run, when one exists. */
  readonly manifestScanId: string | null;
  readonly analysisCoverage: AnalysisCoverage;
}

/**
 * What the analysis actually managed to cover for this snapshot.
 *
 * Carried with the snapshot because a reading of partial analysis is a
 * different reading from one of complete analysis, and the record has to say
 * which it was. A zero-finding scan is not a guarantee (INV-06); this is the
 * structure that keeps the qualification attached to the claim.
 */
export interface AnalysisCoverage {
  /** Fraction of authored application files the extractor understood, 0–1. */
  readonly extractionCoverage: number;
  readonly qualityEngineRan: boolean;
  readonly auditEngineRan: boolean;
  readonly routeExtractionRan: boolean;
  readonly runtimeRenderRan: boolean;
  /** Stage names that failed, so a partial result is visibly partial. */
  readonly incompleteStages: readonly string[];
  /** Engine-reported limitations, surfaced verbatim rather than summarised away. */
  readonly limitations: readonly string[];
}

export const EMPTY_ANALYSIS_COVERAGE: AnalysisCoverage = {
  extractionCoverage: 0,
  qualityEngineRan: false,
  auditEngineRan: false,
  routeExtractionRan: false,
  runtimeRenderRan: false,
  incompleteStages: [],
  limitations: [],
};
