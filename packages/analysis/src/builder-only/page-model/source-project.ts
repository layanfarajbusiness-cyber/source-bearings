/**
 * The only place the analysed repository is read.
 *
 * It is read as text. `ts-morph` runs over an in-memory file system holding
 * exactly the snapshot's contents, so nothing here can reach the real disk,
 * resolve a package, or emit anything — which is what makes "we never execute
 * repository code" a property of the setup rather than a habit of the caller.
 *
 * Files are normalised and sorted on the way in. That sort is load-bearing:
 * the same snapshot handed over in a different order has to produce the same
 * model byte for byte, and the cheapest way to guarantee that is to stop the
 * input order from being observable at all.
 */
import { Project, type SourceFile as TsSourceFile } from 'ts-morph';

import { normalizeSourcePath } from '../../system-model/identity';
import type { SourceFile } from '../../workspace/extract/shared';
import { readPathAliases, type PathAlias } from './path-aliases';

/** Extensions `ts-morph` is asked to parse. Everything else stays text. */
const PARSEABLE = /\.(tsx|ts|jsx|js|mts|cts|mjs|cjs)$/;

export interface Snapshot {
  /** Normalised, de-duplicated, sorted paths. */
  readonly paths: readonly string[];
  /** Raw text by normalised path, for stylesheets and for excerpting. */
  readonly contents: ReadonlyMap<string, string>;
  /** The parsed file, or undefined when the path is absent or not code. */
  parsed(path: string): TsSourceFile | undefined;
  /** True when the file is code that the TypeScript parser rejected. */
  hasSyntaxError(path: string): boolean;
  /** The repository's own `paths` mapping, read once per snapshot. */
  pathAliases(): readonly PathAlias[];
  /**
   * Packages declared inside the snapshot, by package name → directory.
   *
   * A monorepo's `@acme/ui` is source the scan has, not a package outside it;
   * resolving it as external would bound every shared component as opaque.
   */
  workspacePackages(): ReadonlyMap<string, WorkspacePackage>;
}

export interface WorkspacePackage {
  readonly directory: string;
  /** `main`, `module`, `types` and `exports['.']` entries as written, for source mapping. */
  readonly entries: readonly string[];
}

function readWorkspacePackages(contents: ReadonlyMap<string, string>): Map<string, WorkspacePackage> {
  const packages = new Map<string, WorkspacePackage>();
  for (const [path, content] of contents) {
    if (!/(^|\/)package\.json$/.test(path) || path.includes('node_modules/')) continue;
    let manifest: unknown;
    try {
      manifest = JSON.parse(content);
    } catch {
      continue;
    }
    if (!manifest || typeof manifest !== 'object') continue;
    const record = manifest as Record<string, unknown>;
    if (typeof record.name !== 'string') continue;

    const entries: string[] = [];
    for (const key of ['source', 'module', 'main', 'types']) {
      if (typeof record[key] === 'string') entries.push(record[key] as string);
    }
    const exported = record.exports;
    const root = exported && typeof exported === 'object' ? (exported as Record<string, unknown>)['.'] : exported;
    if (typeof root === 'string') entries.push(root);
    else if (root && typeof root === 'object') {
      for (const value of Object.values(root as Record<string, unknown>)) {
        if (typeof value === 'string') entries.push(value);
      }
    }

    const directory = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    // The shallowest declaration of a name wins, deterministically.
    const existing = packages.get(record.name);
    if (!existing || directory.split('/').length < existing.directory.split('/').length) {
      packages.set(record.name, { directory, entries });
    }
  }
  return packages;
}

export function loadSnapshot(files: readonly SourceFile[]): Snapshot {
  const contents = new Map<string, string>();

  for (const file of [...files].sort((left, right) => left.path.localeCompare(right.path))) {
    const path = normalizeSourcePath(file.path);
    // Last write wins only for an exact duplicate path, which a snapshot
    // should not contain; sorting first makes even that case deterministic.
    contents.set(path, file.content);
  }

  const paths = [...contents.keys()].sort((left, right) => left.localeCompare(right));

  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true, jsx: 1, skipLibCheck: true, noLib: true },
  });

  const parsed = new Map<string, TsSourceFile>();
  for (const path of paths) {
    if (!PARSEABLE.test(path)) continue;
    parsed.set(path, project.createSourceFile(path, contents.get(path) ?? '', { overwrite: true }));
  }

  const syntaxErrors = new Map<string, boolean>();
  let aliases: readonly PathAlias[] | undefined;
  let workspace: ReadonlyMap<string, WorkspacePackage> | undefined;

  return {
    paths,
    contents,
    workspacePackages() {
      workspace ??= readWorkspacePackages(contents);
      return workspace;
    },
    pathAliases() {
      aliases ??= readPathAliases(contents, (candidate) => contents.has(candidate));
      return aliases;
    },
    parsed: (path) => parsed.get(normalizeSourcePath(path)),
    hasSyntaxError(path) {
      const normalized = normalizeSourcePath(path);
      const cached = syntaxErrors.get(normalized);
      if (cached !== undefined) return cached;

      const file = parsed.get(normalized);
      if (!file) {
        syntaxErrors.set(normalized, false);
        return false;
      }

      // Syntactic diagnostics only. Type diagnostics would report every
      // unresolved import in a snapshot with no `node_modules`, which is every
      // snapshot — and a page is not less trustworthy because a type did not
      // resolve, only because the text did not parse.
      // The parser's own per-file diagnostics, read directly: asking the
      // language service instead binds the whole in-memory program, so one
      // pathological file would make every other file look unreadable.
      const parseDiagnostics = (file.compilerNode as { parseDiagnostics?: readonly unknown[] })
        .parseDiagnostics;
      if (Array.isArray(parseDiagnostics)) {
        const failed = parseDiagnostics.length > 0;
        syntaxErrors.set(normalized, failed);
        return failed;
      }

      let failed: boolean;
      try {
        const diagnostics = project
          .getLanguageService()
          .compilerObject.getSyntacticDiagnostics(file.getFilePath());
        failed = diagnostics.length > 0;
      } catch (error) {
        // TypeScript's binder recurses once per JSX level, so a pathologically
        // nested file exhausts the stack inside the parser library. A file the
        // parser cannot read is, for every purpose here, a file that did not
        // parse — and saying so costs its own region rather than the scan.
        if (!(error instanceof RangeError)) throw error;
        failed = true;
      }
      syntaxErrors.set(normalized, failed);
      return failed;
    },
  };
}
