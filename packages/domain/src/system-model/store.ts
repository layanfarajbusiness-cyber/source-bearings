/**
 * The canonical system-model store port.
 *
 * `SystemModelGateway` (in `ports.ts`) is the read seam the workspace queries
 * go through. This is the seam underneath it: the place a built model is
 * written to and read back from, and the only place declarations are
 * appended.
 *
 * Two rules are structural rather than advisory here.
 *
 * A model belongs to one snapshot. `saveModel` replaces the model for exactly
 * one (project, snapshot) pair and touches no other, so analysing a new commit
 * produces a second model beside the first rather than rewriting history a
 * review decision already pointed at.
 *
 * Declarations are append-only. There is no update and no delete. A builder
 * changing their mind is a superseding declaration. Editing in place would
 * rewrite what someone was shown at the moment they read it.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  ExtractorRun,
  SourceEvidenceRef,
  SystemDomain,
  SystemDomainStatus,
} from './source.types';

import type { CanvasViewRecord } from './canvas-views';

export type SystemModelBuildState =
  | 'BUILDING'
  | 'COMPLETE'
  | 'COMPLETE_WITH_LIMITATIONS'
  | 'PARTIAL'
  | 'FAILED';

/**
 * The outcome of one model build.
 *
 * Read before any subject is read. It is what lets the workspace distinguish
 * "extraction ran and this system has no queues" from "the async extractor
 * failed" — the two look identical in an empty subject list, and only one of
 * them means the system has no queues.
 */
export interface SystemModelBuildRecord {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  /** Identifies this build. Changes every time the model is rebuilt. */
  readonly modelVersion: string;
  /** The modelling logic that produced it, so stale-logic builds are visible. */
  readonly logicVersion: string;
  readonly state: SystemModelBuildState;
  readonly domains: Readonly<Record<SystemDomain, SystemDomainStatus>>;
  readonly limitationCodes: readonly string[];
  readonly subjectCount: number;
  readonly relationshipCount: number;
  readonly unresolvedCount: number;
  readonly startedAt: string;
  readonly completedAt?: string;
}

/**
 * A whole model, as stored.
 *
 * Evidence is carried inline on subjects and relationships; the adapter splits
 * it into its own rows on write and rehydrates on read. Callers work with one
 * shape either way, and evidence shared by several subjects is stored once.
 */
export interface PersistedSystemModel {
  readonly build: SystemModelBuildRecord;
  readonly extractionRuns: readonly ExtractorRun[];
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  /** Evidence not reachable from a subject or relationship, such as artifacts. */
  readonly looseEvidence?: readonly SourceEvidenceRef[];
}

/** A builder's statement about the system. Additive; never an edit. */
export interface SystemDeclarationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly subjectId?: string;
  /**
   * The subject's canonical key, kept alongside the id.
   *
   * Rebuilding a model mints new subject rows, so an id captured last week no
   * longer resolves. The canonical key survives that, and re-associates the
   * declaration with the same route or service in the new model.
   */
  readonly subjectCanonicalKey?: string;
  readonly field: string;
  readonly statement: string;
  readonly reason?: string;
  /** The generated statement this corrects. The original stays readable. */
  readonly correctsStatementId?: string;
  readonly supersedesDeclarationId?: string;
  readonly revision: number;
  readonly declaredBy: string;
  readonly declaredAt: string;
  readonly idempotencyKey: string;
}

export interface SystemModelStoreKey {
  readonly projectId: string;
  readonly snapshotId: string;
}

export interface SystemModelStore {
  /**
   * Writes the model for one snapshot, replacing any previous build of that
   * same snapshot. Atomic: a partially written model is never readable.
   */
  saveModel(model: PersistedSystemModel): Promise<void>;

  /** The stored model, or null when this snapshot has never been built. */
  loadModel(key: SystemModelStoreKey): Promise<PersistedSystemModel | null>;

  /** Build records for a project, most recent first. Used for comparison. */
  listBuilds(projectId: string): Promise<SystemModelBuildRecord[]>;

  /**
   * Appends a declaration, or returns the existing one when this idempotency
   * key has already been used — a retried request must not create a second
   * statement in the history.
   */
  appendDeclaration(declaration: SystemDeclarationRecord): Promise<SystemDeclarationRecord>;

  listDeclarations(projectId: string, snapshotId?: string): Promise<SystemDeclarationRecord[]>;

  /**
   * Saves a canvas view.
   *
   * `expectedRevision` is the revision the writer was editing. Where it does
   * not match what is stored, someone else has written since and the store
   * refuses rather than replacing their work; the caller turns that into a
   * conflict the person can see. Undefined means a new view.
   */
  saveCanvasView(
    view: CanvasViewRecord,
    expectedRevision?: number,
  ): Promise<{ readonly saved?: CanvasViewRecord; readonly conflict?: CanvasViewRecord }>;

  /** Views for a project, most recently updated first. */
  listCanvasViews(projectId: string): Promise<CanvasViewRecord[]>;

  loadCanvasView(projectId: string, viewId: string): Promise<CanvasViewRecord | null>;

  deleteCanvasView(projectId: string, viewId: string): Promise<boolean>;
}
