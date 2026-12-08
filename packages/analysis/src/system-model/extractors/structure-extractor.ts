/**
 * The system and its applications.
 *
 * Every other subject hangs off one of these, which is what makes the
 * architecture map a connected graph rather than a scatter of unrelated nodes.
 * Two rules matter.
 *
 * An application boundary comes from the repository layout, not from a guess
 * about intent. A directory under `apps/` with its own manifest is an
 * application; a directory called `frontend` with nothing in it is not. Where
 * the repository has no such structure the whole snapshot is one application,
 * stated as such, rather than a set of applications invented from folder names.
 *
 * The system subject carries no purpose statement of its own. A confident
 * sentence about what a system is *for* cannot be derived from a package name
 * or a directory listing, and generating one produces exactly the plausible,
 * unfounded prose this workspace exists to avoid. Purpose arrives from a
 * builder declaration, or it stays unresolved.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '@procli/domain/system-model';

import type { SourceFile } from '../../workspace/extract/shared';
import { fileEvidence } from '../evidence';
import { canonicalKey, normalizeSourcePath, relationshipId, subjectId } from '../identity';
import { humanize } from '../subject-mapping';

export const STRUCTURE_EXTRACTOR_ID = 'system-model.structure';
export const STRUCTURE_EXTRACTOR_VERSION = '1.0.0';

export interface StructureExtractionInput {
  readonly snapshotId: string;
  readonly files: readonly SourceFile[];
  readonly repositoryId?: string;
  readonly repositoryName?: string;
  readonly commitSha?: string;
}

export interface StructureExtractionResult {
  readonly systemSubject: CanonicalSystemSubject;
  readonly applications: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  /** Application root path → application subject id, for containment. */
  readonly applicationIdByRoot: ReadonlyMap<string, string>;
  readonly limitationCodes: readonly string[];
}

const APPLICATION_MANIFEST = /^(apps|packages|services)\/([^/]+)\/package\.json$/;
const ROOT_MANIFEST = /^package\.json$/;

export function extractStructure(input: StructureExtractionInput): StructureExtractionResult {
  const limitations: string[] = [];

  const rootManifest = input.files.find((file) => ROOT_MANIFEST.test(normalizeSourcePath(file.path)));
  const rootName = readManifestName(rootManifest?.content);

  const systemKey = canonicalKey({
    subjectType: 'SYSTEM',
    parts: [input.repositoryId ?? input.repositoryName ?? rootName ?? 'system'],
  });

  const systemSubject: CanonicalSystemSubject = {
    id: subjectId({ snapshotId: input.snapshotId, subjectType: 'SYSTEM', canonicalKey: systemKey }),
    subjectType: 'SYSTEM',
    canonicalKey: systemKey,
    humanName: rootName ? humanize(stripScope(rootName)) : (input.repositoryName ?? 'This system'),
    technicalName: rootName ?? input.repositoryName,
    origin: 'REPOSITORY',
    confidence: 'HIGH',
    lifecycleState: 'ACTIVE',
    evidence: rootManifest
      ? [
          fileEvidence({
            snapshotId: input.snapshotId,
            path: normalizeSourcePath(rootManifest.path),
            label: 'Root package manifest',
            commitSha: input.commitSha,
            repositoryId: input.repositoryId,
            extractorId: STRUCTURE_EXTRACTOR_ID,
            extractorVersion: STRUCTURE_EXTRACTOR_VERSION,
            discriminator: 'system',
          }),
        ]
      : [],
    // The name is a fact; what the system is for is not derivable from it.
    limitationCodes: ['PURPOSE_NOT_ESTABLISHED_FROM_SOURCE'],
    snapshotId: input.snapshotId,
    extractorId: STRUCTURE_EXTRACTOR_ID,
    extractorVersion: STRUCTURE_EXTRACTOR_VERSION,
    detail: { repository: input.repositoryName ?? null, rootManifest: rootManifest ? normalizeSourcePath(rootManifest.path) : null },
  };

  if (!rootManifest) limitations.push('NO_ROOT_MANIFEST_FOUND');

  const applications: CanonicalSystemSubject[] = [];
  const applicationIdByRoot = new Map<string, string>();
  const relationships: CanonicalSystemRelationship[] = [];

  for (const file of input.files) {
    const path = normalizeSourcePath(file.path);
    const match = APPLICATION_MANIFEST.exec(path);
    if (!match) continue;

    const root = `${match[1]}/${match[2]}`;
    const manifestName = readManifestName(file.content) ?? match[2]!;

    const key = canonicalKey({ subjectType: 'APPLICATION', parts: [root] });
    const id = subjectId({
      snapshotId: input.snapshotId,
      subjectType: 'APPLICATION',
      canonicalKey: key,
    });

    applications.push({
      id,
      subjectType: 'APPLICATION',
      canonicalKey: key,
      humanName: humanize(stripScope(manifestName)),
      technicalName: root,
      origin: 'REPOSITORY',
      confidence: 'HIGH',
      lifecycleState: 'ACTIVE',
      evidence: [
        fileEvidence({
          snapshotId: input.snapshotId,
          path,
          label: `Package manifest for ${manifestName}`,
          commitSha: input.commitSha,
          repositoryId: input.repositoryId,
          extractorId: STRUCTURE_EXTRACTOR_ID,
          extractorVersion: STRUCTURE_EXTRACTOR_VERSION,
          discriminator: `application:${root}`,
        }),
      ],
      limitationCodes: [],
      snapshotId: input.snapshotId,
      extractorId: STRUCTURE_EXTRACTOR_ID,
      extractorVersion: STRUCTURE_EXTRACTOR_VERSION,
      detail: { root, packageName: manifestName },
    });

    applicationIdByRoot.set(root, id);

    relationships.push({
      id: relationshipId({
        snapshotId: input.snapshotId,
        sourceSubjectId: systemSubject.id,
        targetSubjectId: id,
        relationshipType: 'CONTAINS',
      }),
      sourceSubjectId: systemSubject.id,
      targetSubjectId: id,
      relationshipType: 'CONTAINS',
      origin: 'REPOSITORY',
      confidence: 'HIGH',
      evidence: [
        fileEvidence({
          snapshotId: input.snapshotId,
          path,
          label: `${manifestName} is a workspace member of this repository`,
          commitSha: input.commitSha,
          repositoryId: input.repositoryId,
          extractorId: STRUCTURE_EXTRACTOR_ID,
          extractorVersion: STRUCTURE_EXTRACTOR_VERSION,
          discriminator: `contains:${root}`,
        }),
      ],
      direction: 'DIRECTED',
      runtimeObserved: false,
      inferred: false,
      limitationCodes: [],
    });
  }

  // A repository with no workspace layout is one application. Saying so beats
  // leaving every route unparented, and beats inventing boundaries from
  // directory names that mean nothing outside their author's head.
  if (applications.length === 0) {
    const key = canonicalKey({ subjectType: 'APPLICATION', parts: ['.'] });
    const id = subjectId({
      snapshotId: input.snapshotId,
      subjectType: 'APPLICATION',
      canonicalKey: key,
    });

    applications.push({
      ...systemSubject,
      id,
      subjectType: 'APPLICATION',
      canonicalKey: key,
      limitationCodes: ['SINGLE_APPLICATION_ASSUMED_FROM_LAYOUT'],
      detail: { root: '.', packageName: rootName ?? null },
    });

    applicationIdByRoot.set('.', id);

    relationships.push({
      id: relationshipId({
        snapshotId: input.snapshotId,
        sourceSubjectId: systemSubject.id,
        targetSubjectId: id,
        relationshipType: 'CONTAINS',
      }),
      sourceSubjectId: systemSubject.id,
      targetSubjectId: id,
      relationshipType: 'CONTAINS',
      origin: 'REPOSITORY',
      confidence: 'MEDIUM',
      evidence: systemSubject.evidence,
      direction: 'DIRECTED',
      runtimeObserved: false,
      inferred: false,
      limitationCodes: ['SINGLE_APPLICATION_ASSUMED_FROM_LAYOUT'],
    });
  }

  return {
    systemSubject,
    applications,
    relationships,
    applicationIdByRoot,
    limitationCodes: limitations,
  };
}

function readManifestName(content?: string): string | undefined {
  if (!content) return undefined;

  try {
    const parsed = JSON.parse(content) as { name?: unknown };
    return typeof parsed.name === 'string' ? parsed.name : undefined;
  } catch {
    return undefined;
  }
}

function stripScope(name: string): string {
  return name.startsWith('@') ? (name.split('/')[1] ?? name) : name;
}
