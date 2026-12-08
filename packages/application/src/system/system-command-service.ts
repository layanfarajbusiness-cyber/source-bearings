/**
 * Writes against the system model.
 *
 * Neither changes what the extractor found. A builder declaration adds a
 * statement beside the extraction; a canvas view stores an arrangement and
 * notes in its own table. Repository evidence is not editable through this or
 * any other path, because a model whose facts can be overwritten by whoever
 * objects to them is not evidence of anything.
 *
 * Two rules are enforced here rather than trusted to callers.
 *
 * Authority is checked by role, not asserted by the client. A builder or
 * reviewer may declare and save views; an observer may do neither.
 *
 * Every write is idempotent by key. A retried request returns the original
 * record instead of adding a second entry to a history that is meant to be a
 * record of what people actually did.
 */
import { createHash } from 'node:crypto';

import { collaborationError } from '@procli/domain/collaboration';
import type {
  CanvasViewPayload,
  CreateSystemDeclarationRequest,
  SaveCanvasViewRequest,
  SystemDeclarationResponse,
} from '@procli/contracts';
import type {
  CanvasViewRecord,
  RoleProjection,
  SystemDeclarationRecord,
  SystemModelStore,
} from '@procli/domain/system-model';
import { validateCanvasView } from '@procli/domain/system-model';

export interface SystemCommandActor {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly role: RoleProjection;
  readonly correlationId: string;
}

export interface SystemCommandDeps {
  /** Runs `work` inside one tenant-bound transaction. */
  readonly withStore: <T>(
    actor: SystemCommandActor,
    work: (store: SystemModelStore) => Promise<T>,
  ) => Promise<T>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

/** Roles that may state something about the system as the party who built it. */
const MAY_DECLARE: ReadonlySet<RoleProjection> = new Set(['BUILDER', 'REVIEWER']);

/** A statement longer than this is a document, and belongs somewhere else. */
const MAX_STATEMENT_LENGTH = 2000;

/** Roles that may keep a saved view of the canvas. */
const MAY_SAVE_VIEW: ReadonlySet<RoleProjection> = new Set(['BUILDER', 'REVIEWER']);

/** Raised when a save states a revision somebody else has already moved past. */
export interface CanvasViewConflict {
  readonly conflict: CanvasViewPayload;
}

export class SystemCommandService {
  constructor(private readonly deps: SystemCommandDeps) {}

  /**
   * Saves a canvas view: an arrangement, some notes, some hand-drawn links.
   *
   * Nothing written here touches a subject or a relationship. The view is
   * stored in its own table, authored by the person saving it, and every
   * annotation carries their id and the time they wrote it — because a note
   * whose author is unknown is indistinguishable from something the system
   * concluded, which is the failure this whole feature has to avoid.
   *
   * A save states the revision it was editing. Where somebody else has written
   * since, the write is refused and their version comes back, rather than one
   * person's afternoon of arranging silently replacing another's.
   */
  async saveCanvasView(
    actor: SystemCommandActor,
    request: SaveCanvasViewRequest,
  ): Promise<CanvasViewPayload | CanvasViewConflict> {
    if (!MAY_SAVE_VIEW.has(actor.role)) {
      throw collaborationError('SYSTEM_ACTION_NOT_PERMITTED', {
        correlationId: actor.correlationId,
      });
    }

    const now = this.timestamp();

    return this.deps.withStore(actor, async (store) => {
      const id = request.id ?? this.id('vw');
      const existing = await store.loadCanvasView(actor.projectId, id);

      if (existing && existing.createdBy !== actor.userId && existing.visibility === 'PRIVATE') {
        // A private view belongs to the person who made it.
        throw collaborationError('SYSTEM_ACTION_NOT_PERMITTED', {
          correlationId: actor.correlationId,
        });
      }

      const record: CanvasViewRecord = {
        id,
        tenantId: actor.tenantId,
        projectId: actor.projectId,
        title: request.title.trim(),
        description: request.description?.trim() || undefined,
        snapshotPolicy: request.snapshotPolicy,
        snapshotId: request.snapshotId,
        lens: request.lens ?? 'architecture',
        hiddenSubjectTypes: request.hiddenSubjectTypes ?? [],
        nodePositions: request.nodePositions ?? {},
        collapsedGroupIds: request.collapsedGroupIds ?? [],
        pinnedSubjectIds: request.pinnedSubjectIds ?? [],
        // Author and timestamps are set here, never taken from the client: a
        // note is somebody's words, and whose words it is is not the client's
        // to assert.
        notes: (request.notes ?? []).map((note) => {
          const prior = existing?.notes.find((candidate) => candidate.id === note.id);
          return {
            ...note,
            authorId: prior?.authorId ?? actor.userId,
            createdAt: prior?.createdAt ?? now,
            updatedAt: prior ? now : undefined,
          };
        }),
        manualGroups: (request.manualGroups ?? []).map((group) => {
          const prior = existing?.manualGroups.find((candidate) => candidate.id === group.id);
          return {
            ...group,
            authorId: prior?.authorId ?? actor.userId,
            createdAt: prior?.createdAt ?? now,
          };
        }),
        hypothesisLinks: (request.hypothesisLinks ?? []).map((link) => {
          const prior = existing?.hypothesisLinks.find((candidate) => candidate.id === link.id);
          return {
            ...link,
            authorId: prior?.authorId ?? actor.userId,
            createdAt: prior?.createdAt ?? now,
          };
        }),
        visibility: request.visibility ?? existing?.visibility ?? 'PRIVATE',
        createdBy: existing?.createdBy ?? actor.userId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        revision: (existing?.revision ?? 0) + 1,
      };

      const violations = validateCanvasView(record);
      if (violations.length > 0) {
        throw collaborationError('SYSTEM_VIEW_INVALID', {
          correlationId: actor.correlationId,
          message: violations.map((violation) => violation.message).join(' '),
        });
      }

      const result = await store.saveCanvasView(record, request.expectedRevision ?? 0);

      if (result.conflict) {
        return { conflict: toViewPayload(result.conflict) };
      }

      if (!result.saved) {
        // The store neither wrote nor found a conflicting row. Reported as a
        // refusal rather than answered with the record the caller sent, which
        // would claim a save that did not happen.
        throw collaborationError('SYSTEM_VIEW_INVALID', {
          correlationId: actor.correlationId,
          message: 'The view could not be stored. Nothing was saved.',
        });
      }

      return toViewPayload(result.saved);
    });
  }

  /** Deletes a view. Only its author, or anybody for a shared project view. */
  async deleteCanvasView(actor: SystemCommandActor, viewId: string): Promise<boolean> {
    if (!MAY_SAVE_VIEW.has(actor.role)) {
      throw collaborationError('SYSTEM_ACTION_NOT_PERMITTED', {
        correlationId: actor.correlationId,
      });
    }

    return this.deps.withStore(actor, async (store) => {
      const existing = await store.loadCanvasView(actor.projectId, viewId);
      if (!existing) return false;

      if (existing.visibility === 'PRIVATE' && existing.createdBy !== actor.userId) {
        throw collaborationError('SYSTEM_ACTION_NOT_PERMITTED', {
          correlationId: actor.correlationId,
        });
      }

      return store.deleteCanvasView(actor.projectId, viewId);
    });
  }

  /**
   * Records a builder declaration.
   *
   * `idempotencyKey` comes from the caller's request header. Two clicks on a
   * slow form must not produce a builder who said the same thing twice.
   */
  async declare(
    actor: SystemCommandActor,
    request: CreateSystemDeclarationRequest,
    idempotencyKey: string,
  ): Promise<SystemDeclarationResponse> {
    if (!MAY_DECLARE.has(actor.role)) {
      throw collaborationError('SYSTEM_ACTION_NOT_PERMITTED', { correlationId: actor.correlationId });
    }

    const statement = cleanStatement(request.statement, actor.correlationId);
    const field = cleanField(request.field, actor.correlationId);

    return this.deps.withStore(actor, async (store) => {
      // Revision is derived from what is already stored rather than sent by the
      // client: a client-supplied revision is a client-supplied position in
      // someone else's history.
      const existing = await store.listDeclarations(actor.projectId);
      const priorForField = existing.filter(
        (record) => record.field === field && record.subjectId === request.subjectId,
      );

      const record: SystemDeclarationRecord = {
        id: this.id('dec'),
        tenantId: actor.tenantId,
        projectId: actor.projectId,
        subjectId: request.subjectId,
        field,
        statement,
        reason: request.reason ? cleanStatement(request.reason, actor.correlationId) : undefined,
        correctsStatementId: request.correctsStatementId,
        supersedesDeclarationId: priorForField[priorForField.length - 1]?.id,
        revision: priorForField.length + 1,
        declaredBy: actor.userId,
        declaredAt: this.timestamp(),
        idempotencyKey,
      };

      const stored = await store.appendDeclaration(record);

      return {
        id: stored.id,
        subjectId: stored.subjectId,
        field: stored.field,
        statement: stored.statement,
        revision: stored.revision,
        declaredBy: stored.declaredBy,
        declaredAt: stored.declaredAt,
      };
    });
  }

  private timestamp(): string {
    return (this.deps.now ? this.deps.now() : new Date()).toISOString();
  }

  private id(prefix: string): string {
    return this.deps.newId ? this.deps.newId() : `${prefix}_${cryptoRandom()}`;
  }
}

/**
 * Validates and neutralises free text.
 *
 * Declarations are written by people and rendered in a workspace other people
 * also read. Angle brackets are stripped rather than escaped at render time: the
 * value passes through a database, an export and a projection, and relying on
 * every one of those consumers to escape correctly is how one that does not
 * becomes stored cross-site scripting.
 */
function cleanStatement(value: string | undefined, correlationId: string): string {
  const trimmed = (value ?? '').trim();

  if (trimmed.length === 0 || trimmed.length > MAX_STATEMENT_LENGTH) {
    throw collaborationError('VALIDATION_FAILED', { correlationId });
  }

  return trimmed.replace(/[<>]/g, '');
}

function cleanField(value: string | undefined, correlationId: string): string {
  const trimmed = (value ?? '').trim();

  // A field name is an identifier, not prose. Constraining it keeps it usable
  // as a grouping key and keeps arbitrary text out of a position the interface
  // treats as structural.
  if (!/^[A-Za-z0-9_.-]{1,60}$/.test(trimmed)) {
    throw collaborationError('VALIDATION_FAILED', { correlationId });
  }

  return trimmed;
}

function cryptoRandom(): string {
  return createHash('sha256')
    .update(`${Date.now()}:${Math.random()}`)
    .digest('hex')
    .slice(0, 24);
}

/** The stored view, as the API returns it. */
function toViewPayload(view: CanvasViewRecord): CanvasViewPayload {
  return {
    id: view.id,
    projectId: view.projectId,
    title: view.title,
    description: view.description,
    snapshotPolicy: view.snapshotPolicy,
    snapshotId: view.snapshotId,
    lens: view.lens,
    hiddenSubjectTypes: [...view.hiddenSubjectTypes],
    nodePositions: { ...view.nodePositions },
    collapsedGroupIds: [...view.collapsedGroupIds],
    pinnedSubjectIds: [...view.pinnedSubjectIds],
    notes: view.notes.map((note) => ({ ...note })),
    manualGroups: view.manualGroups.map((group) => ({ ...group, subjectIds: [...group.subjectIds] })),
    hypothesisLinks: view.hypothesisLinks.map((link) => ({ ...link })),
    visibility: view.visibility,
    createdBy: view.createdBy,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    revision: view.revision,
  };
}
