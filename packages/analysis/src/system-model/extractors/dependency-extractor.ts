/**
 * Dependencies: what is declared, what was resolved, and what is used.
 *
 * These are three separate facts and the whole value of this page is refusing
 * to collapse them.
 *
 * A manifest range is not a version. `^2.1.0` records what was permitted, not
 * what was installed, and a report that prints the range as the version is how
 * an install that resolved to a vulnerable 2.9.x goes unnoticed for months. So
 * the declared range and the lockfile-resolved version are separate fields, and
 * when there is no lockfile the resolved version is null with a stated
 * limitation rather than backfilled from the range.
 *
 * A dependency with no import is not necessarily unused. Frameworks, build
 * plugins, type packages and runtime-loaded adapters are reached without an
 * ordinary import appearing anywhere in source. Calling those unused invites
 * someone to remove one and break the build, so the model reports "no source
 * import found" — a fact — and never "unused", a conclusion the evidence does
 * not support.
 *
 * A workspace package is not a registry package. It resolves to local source,
 * so its version comes from its own manifest and the graph edge points at code
 * in this repository rather than at something downloaded.
 */
import type { CanonicalSystemSubject, SourceEvidenceRef } from '@procli/domain/system-model';

import type { SourceFile } from '../../workspace/extract/shared';
import { canonicalKey, normalizeSourcePath, subjectId } from '../identity';
import { fileEvidence } from '../evidence';

export const DEPENDENCY_EXTRACTOR_ID = 'system-model.dependencies';
export const DEPENDENCY_EXTRACTOR_VERSION = '1.0.0';

export type DependencyScope = 'RUNTIME' | 'DEV' | 'PEER' | 'OPTIONAL';

interface DeclaredDependency {
  readonly name: string;
  readonly range: string;
  readonly scope: DependencyScope;
  /** Manifest that declared it. */
  readonly manifestPath: string;
}

export interface DependencyExtractionResult {
  readonly subjects: readonly CanonicalSystemSubject[];
  /** Workspace package names, so relationship building can tell them apart. */
  readonly workspacePackageNames: ReadonlySet<string>;
  readonly limitationCodes: readonly string[];
  /** Manifests found, whether or not they parsed. */
  readonly manifestCount: number;
}

export interface DependencyExtractionInput {
  readonly snapshotId: string;
  readonly files: readonly SourceFile[];
  readonly repositoryId?: string;
  readonly commitSha?: string;
}

const MANIFEST = /(^|\/)package\.json$/;
const NODE_MODULES = /(^|\/)node_modules\//;

/** Extracts dependency and workspace-package subjects from a snapshot. */
export function extractDependencies(
  input: DependencyExtractionInput,
): DependencyExtractionResult {
  const limitations = new Set<string>();

  const manifests = input.files.filter(
    (file) => MANIFEST.test(normalizeSourcePath(file.path)) && !NODE_MODULES.test(normalizeSourcePath(file.path)),
  );

  if (manifests.length === 0) {
    return {
      subjects: [],
      workspacePackageNames: new Set(),
      limitationCodes: ['NO_PACKAGE_MANIFEST_FOUND'],
      manifestCount: 0,
    };
  }

  const declared: DeclaredDependency[] = [];
  const workspacePackages: { name: string; version?: string; path: string }[] = [];

  for (const manifest of manifests) {
    const path = normalizeSourcePath(manifest.path);
    let parsed: Record<string, unknown>;

    try {
      parsed = JSON.parse(manifest.content) as Record<string, unknown>;
    } catch {
      // A manifest that will not parse is a gap in the inventory, not a reason
      // to report fewer dependencies as though the project had fewer.
      limitations.add('MANIFEST_UNREADABLE');
      continue;
    }

    const name = typeof parsed.name === 'string' ? parsed.name : undefined;
    if (name) {
      workspacePackages.push({
        name,
        version: typeof parsed.version === 'string' ? parsed.version : undefined,
        path,
      });
    }

    declared.push(...readDeclared(parsed, path));
  }

  const workspaceNames = new Set(workspacePackages.map((pkg) => pkg.name));

  const resolution = resolveVersions(input.files);
  if (resolution.limitationCode) limitations.add(resolution.limitationCode);

  const usage = collectImportedSpecifiers(input.files);

  const subjects: CanonicalSystemSubject[] = [];

  for (const pkg of workspacePackages) {
    subjects.push(
      workspacePackageSubject({
        snapshotId: input.snapshotId,
        repositoryId: input.repositoryId,
        commitSha: input.commitSha,
        name: pkg.name,
        version: pkg.version,
        manifestPath: pkg.path,
        used: usage.has(pkg.name),
      }),
    );
  }

  // One subject per (package, scope-set), merged by name: a package declared in
  // two workspaces is one dependency with two declaring manifests, and listing
  // it twice would make an inventory of 40 packages read as 90.
  const byName = new Map<string, DeclaredDependency[]>();
  for (const dependency of declared) {
    if (workspaceNames.has(dependency.name)) continue;
    const existing = byName.get(dependency.name);
    if (existing) existing.push(dependency);
    else byName.set(dependency.name, [dependency]);
  }

  for (const [name, declarations] of byName) {
    subjects.push(
      dependencySubject({
        snapshotId: input.snapshotId,
        repositoryId: input.repositoryId,
        commitSha: input.commitSha,
        name,
        declarations,
        resolvedVersions: resolution.versions.get(name) ?? [],
        lockfilePath: resolution.lockfilePath,
        used: usage.has(name),
      }),
    );
  }

  return {
    subjects,
    workspacePackageNames: workspaceNames,
    limitationCodes: [...limitations],
    manifestCount: manifests.length,
  };
}

function readDeclared(
  manifest: Record<string, unknown>,
  manifestPath: string,
): DeclaredDependency[] {
  const sections: readonly [string, DependencyScope][] = [
    ['dependencies', 'RUNTIME'],
    ['devDependencies', 'DEV'],
    ['peerDependencies', 'PEER'],
    ['optionalDependencies', 'OPTIONAL'],
  ];

  const declared: DeclaredDependency[] = [];

  for (const [key, scope] of sections) {
    const section = manifest[key];
    if (typeof section !== 'object' || section === null) continue;

    for (const [name, range] of Object.entries(section as Record<string, unknown>)) {
      if (typeof range !== 'string') continue;
      declared.push({ name, range, scope, manifestPath });
    }
  }

  return declared;
}

/* --------------------------------------------------------------- lockfiles */

interface VersionResolution {
  /** Package name → every version the lockfile resolved. */
  readonly versions: ReadonlyMap<string, string[]>;
  readonly lockfilePath?: string;
  readonly limitationCode?: string;
}

/**
 * Reads resolved versions from whichever lockfile is present.
 *
 * Deliberately shallow. It reads the `name@version` pairs each format records
 * and does not attempt to reconstruct the dependency tree — the question this
 * page answers is "which version is actually installed", and a partial answer
 * with a stated limitation beats a reimplementation of three resolvers that is
 * subtly wrong in ways nobody notices.
 */
function resolveVersions(files: readonly SourceFile[]): VersionResolution {
  const find = (pattern: RegExp): SourceFile | undefined =>
    files.find((file) => pattern.test(normalizeSourcePath(file.path)));

  const pnpm = find(/(^|\/)pnpm-lock\.yaml$/);
  if (pnpm) {
    return { versions: parsePnpmLock(pnpm.content), lockfilePath: normalizeSourcePath(pnpm.path) };
  }

  const npm = find(/(^|\/)package-lock\.json$/);
  if (npm) {
    const parsed = parseNpmLock(npm.content);
    return parsed
      ? { versions: parsed, lockfilePath: normalizeSourcePath(npm.path) }
      : { versions: new Map(), limitationCode: 'LOCKFILE_UNREADABLE' };
  }

  const yarn = find(/(^|\/)yarn\.lock$/);
  if (yarn) {
    return { versions: parseYarnLock(yarn.content), lockfilePath: normalizeSourcePath(yarn.path) };
  }

  return { versions: new Map(), limitationCode: 'NO_LOCKFILE_FOUND' };
}

/** pnpm keys look like `/name@1.2.3(peer@4)` or `name@1.2.3`. */
function parsePnpmLock(content: string): Map<string, string[]> {
  const versions = new Map<string, string[]>();
  const entry = /^ {2}'?\/?((?:@[^/\s']+\/)?[^@/\s']+)@([^:'()\s]+)/;

  for (const line of content.split(/\r?\n/)) {
    const match = entry.exec(line);
    if (!match) continue;
    add(versions, match[1]!, match[2]!);
  }

  return versions;
}

/** npm v2/v3 keys the installed tree under `packages["node_modules/<name>"]`. */
function parseNpmLock(content: string): Map<string, string[]> | null {
  let parsed: { packages?: Record<string, { version?: string }> };

  try {
    parsed = JSON.parse(content) as typeof parsed;
  } catch {
    return null;
  }

  const versions = new Map<string, string[]>();

  for (const [key, value] of Object.entries(parsed.packages ?? {})) {
    const index = key.lastIndexOf('node_modules/');
    if (index === -1) continue;

    const name = key.slice(index + 'node_modules/'.length);
    if (name.length > 0 && typeof value?.version === 'string') add(versions, name, value.version);
  }

  return versions;
}

/** Classic yarn: a quoted descriptor block, then an indented `version "x"`. */
function parseYarnLock(content: string): Map<string, string[]> {
  const versions = new Map<string, string[]>();
  const lines = content.split(/\r?\n/);

  let pending: string | null = null;

  for (const line of lines) {
    const descriptor = /^"?((?:@[^/\s"]+\/)?[^@\s"]+)@/.exec(line);
    if (descriptor && !line.startsWith(' ')) {
      pending = descriptor[1]!;
      continue;
    }

    const version = /^\s+version:?\s+"?([^"\s]+)"?/.exec(line);
    if (version && pending) {
      add(versions, pending, version[1]!);
      pending = null;
    }
  }

  return versions;
}

function add(versions: Map<string, string[]>, name: string, version: string): void {
  const existing = versions.get(name);
  if (existing) {
    if (!existing.includes(version)) existing.push(version);
  } else {
    versions.set(name, [version]);
  }
}

/* -------------------------------------------------------------------- usage */

const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|vue|svelte)$/;
const IMPORT_SPECIFIER =
  /(?:import\s+[^'"]*from\s*|import\s*|require\s*\(\s*|import\s*\(\s*|export\s+[^'"]*from\s*)['"]([^'"]+)['"]/g;

/**
 * Bare package names imported anywhere in source.
 *
 * Used to mark a dependency as source-imported. Its absence is reported as
 * "no source import found", never as "unused" — see the module comment.
 */
function collectImportedSpecifiers(files: readonly SourceFile[]): Set<string> {
  const imported = new Set<string>();

  for (const file of files) {
    const path = normalizeSourcePath(file.path);
    if (!SOURCE_FILE.test(path) || NODE_MODULES.test(path)) continue;

    for (const match of file.content.matchAll(IMPORT_SPECIFIER)) {
      const specifier = match[1];
      if (!specifier || specifier.startsWith('.') || specifier.startsWith('/')) continue;

      // `@scope/pkg/sub` and `pkg/sub` both attribute to the package.
      const parts = specifier.split('/');
      const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
      if (name) imported.add(name);
    }
  }

  return imported;
}

/* ----------------------------------------------------------------- subjects */

function dependencySubject(input: {
  snapshotId: string;
  repositoryId?: string;
  commitSha?: string;
  name: string;
  declarations: readonly DeclaredDependency[];
  resolvedVersions: readonly string[];
  lockfilePath?: string;
  used: boolean;
}): CanonicalSystemSubject {
  const key = canonicalKey({ subjectType: 'DEPENDENCY', parts: ['npm', input.name] });

  const scopes = [...new Set(input.declarations.map((declaration) => declaration.scope))];
  const ranges = [...new Set(input.declarations.map((declaration) => declaration.range))];

  const evidence: SourceEvidenceRef[] = input.declarations.map((declaration) =>
    fileEvidence({
      snapshotId: input.snapshotId,
      path: declaration.manifestPath,
      label: `Declared as a ${declaration.scope.toLowerCase()} dependency at ${declaration.range}`,
      commitSha: input.commitSha,
      repositoryId: input.repositoryId,
      extractorId: DEPENDENCY_EXTRACTOR_ID,
      extractorVersion: DEPENDENCY_EXTRACTOR_VERSION,
      discriminator: `${input.name}:${declaration.scope}`,
    }),
  );

  if (input.lockfilePath && input.resolvedVersions.length > 0) {
    evidence.push(
      fileEvidence({
        snapshotId: input.snapshotId,
        path: input.lockfilePath,
        label: `Lockfile resolved ${input.name} to ${input.resolvedVersions.join(', ')}`,
        commitSha: input.commitSha,
        repositoryId: input.repositoryId,
        extractorId: DEPENDENCY_EXTRACTOR_ID,
        extractorVersion: DEPENDENCY_EXTRACTOR_VERSION,
        discriminator: `${input.name}:lock`,
      }),
    );
  }

  const limitations: string[] = [];
  if (input.resolvedVersions.length === 0) limitations.push('VERSION_UNRESOLVED');
  // More than one resolved version is a real property of the install, not a
  // parsing artefact to be tidied away by picking the highest.
  if (input.resolvedVersions.length > 1) limitations.push('MULTIPLE_RESOLVED_VERSIONS');
  if (!input.used) limitations.push('NO_SOURCE_IMPORT_FOUND');

  return {
    id: subjectId({ snapshotId: input.snapshotId, subjectType: 'DEPENDENCY', canonicalKey: key }),
    subjectType: 'DEPENDENCY',
    canonicalKey: key,
    humanName: input.name,
    technicalName: input.name,
    origin: 'REPOSITORY',
    confidence: input.resolvedVersions.length === 1 ? 'HIGH' : 'MEDIUM',
    lifecycleState: 'ACTIVE',
    evidence,
    limitationCodes: limitations,
    snapshotId: input.snapshotId,
    extractorId: DEPENDENCY_EXTRACTOR_ID,
    extractorVersion: DEPENDENCY_EXTRACTOR_VERSION,
    detail: {
      ecosystem: 'npm',
      declaredRange: ranges.join(' | '),
      // Null, not the range. A reader must never be able to mistake what was
      // permitted for what was installed.
      lockedVersion: input.resolvedVersions.length === 1 ? input.resolvedVersions[0]! : null,
      resolvedVersions: input.resolvedVersions.join(', ') || null,
      direct: true,
      devOnly: scopes.length === 1 && scopes[0] === 'DEV',
      optional: scopes.includes('OPTIONAL'),
      peer: scopes.includes('PEER'),
      sourceImportFound: input.used,
      declaringManifests: input.declarations.map((d) => d.manifestPath).join(', '),
    },
  };
}

function workspacePackageSubject(input: {
  snapshotId: string;
  repositoryId?: string;
  commitSha?: string;
  name: string;
  version?: string;
  manifestPath: string;
  used: boolean;
}): CanonicalSystemSubject {
  const key = canonicalKey({ subjectType: 'WORKSPACE_PACKAGE', parts: [input.name] });

  return {
    id: subjectId({
      snapshotId: input.snapshotId,
      subjectType: 'WORKSPACE_PACKAGE',
      canonicalKey: key,
    }),
    subjectType: 'WORKSPACE_PACKAGE',
    canonicalKey: key,
    humanName: input.name,
    technicalName: input.manifestPath,
    origin: 'REPOSITORY',
    confidence: 'HIGH',
    lifecycleState: 'ACTIVE',
    evidence: [
      fileEvidence({
        snapshotId: input.snapshotId,
        path: input.manifestPath,
        label: `Workspace package manifest for ${input.name}`,
        commitSha: input.commitSha,
        repositoryId: input.repositoryId,
        extractorId: DEPENDENCY_EXTRACTOR_ID,
        extractorVersion: DEPENDENCY_EXTRACTOR_VERSION,
        discriminator: `workspace:${input.name}`,
      }),
    ],
    limitationCodes: input.used ? [] : ['NO_SOURCE_IMPORT_FOUND'],
    snapshotId: input.snapshotId,
    extractorId: DEPENDENCY_EXTRACTOR_ID,
    extractorVersion: DEPENDENCY_EXTRACTOR_VERSION,
    detail: {
      ecosystem: 'workspace',
      // A workspace package resolves to local source, so its manifest version
      // is what it is, not what a registry would have served.
      lockedVersion: input.version ?? null,
      declaredRange: 'workspace:*',
      manifestPath: input.manifestPath,
      sourceImportFound: input.used,
    },
  };
}
