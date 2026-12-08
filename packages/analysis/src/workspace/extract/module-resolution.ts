/**
 * One module resolver, for every extractor.
 *
 * Two of them existed before this, each with its own half of the problem
 * solved. The React extractor handled relative specifiers and nothing else; the
 * Next.js extractor added a hardcoded guess at `@/` and three places it might
 * mean. Neither read `tsconfig.json`, and neither followed a re-export.
 *
 * In a repository that aliases its imports and barrels its components — which
 * is to say, most of them — the consequence is specific and bad. A page imports
 * `Button` from `@/components`; the alias is not understood, so the specifier
 * resolves to nothing; the render edge has no target; the page appears to render
 * nothing at all. And it appears that way as an authoritative empty list rather
 * than as an unknown, because the extractor never knew it had failed. A reader
 * is told the screen is empty. The screen is not empty.
 *
 * Four outcomes, and the difference between them is the product:
 *
 *  - **RESOLVED** — a file in the snapshot, reached by a rule that can be named.
 *  - **BROKEN** — the specifier says it is local and there is nothing there.
 *    That is a defect in the application. Reporting it as unknown would hide a
 *    real bug behind a limitation of Procli.
 *  - **EXTERNAL** — a bare specifier that is not in the snapshot. `react` is not
 *    missing; it is outside what was analysed, and saying "broken" about it
 *    would fill the interface with defects that are not defects.
 *  - **UNRESOLVED** — the specifier could not be read as a path at all, with a
 *    named limitation. Never silently resolved to whichever file looks closest.
 *
 * Nothing here imports, requires, evaluates or executes anything belonging to
 * the repository under analysis. Resolution is string work over a list of file
 * paths, and the export scan is a regular-expression pass over file text. A
 * resolver that needed to load a module to find out where it pointed would be
 * running the code it is supposed to be describing.
 */

/** The minimum a file has to be for resolution: a path, and its text. */
export interface SourceFileLike {
  readonly path: string;
  readonly content: string;
}

/** How a specifier was resolved, kept so the inspector can say why. */
export type ResolutionRule = 'RELATIVE' | 'PATH_ALIAS' | 'BASE_URL' | 'CONVENTIONAL_ROOT';

export type ModuleResolution =
  | { readonly kind: 'RESOLVED'; readonly path: string; readonly via: ResolutionRule }
  | { readonly kind: 'EXTERNAL'; readonly packageName: string; readonly specifier: string }
  | { readonly kind: 'BROKEN'; readonly specifier: string }
  | {
      readonly kind: 'UNRESOLVED';
      readonly specifier: string;
      readonly limitation: string;
    };

export type ExportResolution =
  | {
      readonly kind: 'RESOLVED';
      readonly path: string;
      /** The name at the far end, which a rename on the way out changes. */
      readonly exportName: string;
      /** Every module the chain passed through, defining module last. */
      readonly hops: readonly string[];
    }
  | { readonly kind: 'EXTERNAL'; readonly packageName: string; readonly specifier: string }
  | { readonly kind: 'BROKEN'; readonly specifier: string; readonly exportName: string }
  | {
      readonly kind: 'UNRESOLVED';
      readonly specifier: string;
      readonly exportName: string;
      readonly limitation: string;
    };

export interface ModuleResolver {
  resolveModule(fromFile: string, specifier: string): ModuleResolution;
  resolveExport(fromFile: string, specifier: string, exportName: string): ExportResolution;
  /** What went wrong at construction, if anything. Never silently swallowed. */
  readonly limitationCodes: readonly string[];
}

/**
 * Extensions tried, in a fixed order.
 *
 * Order is not cosmetic. When both `thing.ts` and `thing.js` exist — a build
 * output beside its source, which is common — the two resolve the same arrow to
 * two different files, and a graph whose arrows move between runs cannot be
 * compared between commits. TypeScript first, matching what a bundler does.
 */
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'] as const;

/** Index files tried when a specifier names a directory. */
const INDEX_BASENAMES = ['index'] as const;

/**
 * Where `@/` points when no `tsconfig.json` says.
 *
 * A convention rather than a declaration, so it is tried only after the
 * declared aliases and is reported as `CONVENTIONAL_ROOT` rather than as a
 * path alias — the reader is entitled to know the difference between "the
 * repository said so" and "this is what it usually means".
 */
const CONVENTIONAL_ROOTS = ['src', '', 'app'] as const;

export const SPECIFIER_NOT_A_LITERAL = 'SPECIFIER_NOT_A_LITERAL';
export const SPECIFIER_DEPENDS_ON_RUNTIME_VALUE = 'SPECIFIER_DEPENDS_ON_RUNTIME_VALUE';
export const TSCONFIG_NOT_PARSEABLE = 'TSCONFIG_NOT_PARSEABLE';
export const RE_EXPORT_CHAIN_TOO_DEEP = 'RE_EXPORT_CHAIN_TOO_DEEP';

/** How many re-export hops to follow before giving up and saying so. */
const MAX_RE_EXPORT_HOPS = 24;

/** Slashes one way, no leading `./`, no duplicate separators, `.` segments gone. */
export function normalizeModulePath(value: string): string {
  const slashed = value.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  const segments: string[] = [];

  for (const segment of slashed.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      // Popping past the root is left as a literal `..`, so a specifier that
      // escapes the repository fails to resolve rather than wrapping around to
      // something plausible inside it.
      if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop();
      else segments.push('..');
      continue;
    }
    segments.push(segment);
  }

  return segments.join('/');
}

/**
 * `{ "@/*": ["src/*"] }`, flattened and sorted longest-prefix-first.
 *
 * Longest first so that `@/deep/*` wins over `@/*` for `@/deep/thing`. Sorted
 * rather than relying on the order the keys were written in, because object key
 * order is not something a repository author is thinking about and a resolution
 * that depended on it would be luck.
 */
interface AliasRule {
  readonly prefix: string;
  readonly suffix: string;
  readonly targets: readonly string[];
  readonly wildcard: boolean;
}

/**
 * Builds a resolver over one snapshot.
 *
 * Everything expensive happens once here: the path set, the alias table and the
 * per-file export scan are all built up front, because resolution is called once
 * per import in the repository and a resolver that rescanned on each call turns
 * a linear pass into a quadratic one.
 */
export function createModuleResolver(files: readonly SourceFileLike[]): ModuleResolver {
  const limitationCodes: string[] = [];

  const byPath = new Map<string, SourceFileLike>();
  for (const file of files) byPath.set(normalizeModulePath(file.path), file);

  const { aliases, baseUrl, failed } = readTsconfigs(files);
  if (failed) limitationCodes.push(TSCONFIG_NOT_PARSEABLE);

  // Parsed lazily and cached: most files are never the far end of a re-export
  // chain, and scanning every file's exports up front on a 10,000-file
  // repository is work thrown away.
  const exportsByPath = new Map<string, ModuleExports>();
  const exportsOf = (path: string): ModuleExports => {
    const cached = exportsByPath.get(path);
    if (cached) return cached;

    const scanned = scanExports(byPath.get(path)?.content ?? '');
    exportsByPath.set(path, scanned);
    return scanned;
  };

  /** The first candidate that exists, in the fixed candidate order. */
  const firstExisting = (base: string): string | undefined => {
    if (base === '') return undefined;
    if (byPath.has(base) && hasKnownExtension(base)) return base;

    for (const extension of EXTENSIONS) {
      const candidate = `${base}${extension}`;
      if (byPath.has(candidate)) return candidate;
    }

    for (const indexName of INDEX_BASENAMES) {
      for (const extension of EXTENSIONS) {
        const candidate = `${base}/${indexName}${extension}`;
        if (byPath.has(candidate)) return candidate;
      }
    }

    return undefined;
  };

  function resolveModule(fromFile: string, specifier: string): ModuleResolution {
    const raw = specifier.trim();

    if (raw.length === 0) {
      return { kind: 'UNRESOLVED', specifier, limitation: SPECIFIER_NOT_A_LITERAL };
    }

    // A template hole, a concatenation, anything that is not a path yet. The
    // literal is carried through untouched so the reference stays visible.
    if (/\$\{|\+|`/.test(raw)) {
      return {
        kind: 'UNRESOLVED',
        specifier: raw,
        limitation: SPECIFIER_DEPENDS_ON_RUNTIME_VALUE,
      };
    }

    /* -------------------------------------------------------------- relative */

    if (raw.startsWith('.')) {
      const directory = dirnameOf(normalizeModulePath(fromFile));
      const base = normalizeModulePath(directory === '' ? raw : `${directory}/${raw}`);
      const found = firstExisting(base);

      return found
        ? { kind: 'RESOLVED', path: found, via: 'RELATIVE' }
        : { kind: 'BROKEN', specifier: raw };
    }

    /* ------------------------------------------------------- declared alias */

    for (const alias of aliases) {
      if (!matchesAlias(alias, raw)) continue;

      const captured = alias.wildcard
        ? raw.slice(alias.prefix.length, raw.length - alias.suffix.length)
        : '';

      for (const target of alias.targets) {
        const base = normalizeModulePath(
          alias.wildcard ? target.replace('*', captured) : target,
        );
        const found = firstExisting(base);
        if (found) return { kind: 'RESOLVED', path: found, via: 'PATH_ALIAS' };
      }

      // The repository declared this prefix local and there is nothing at the
      // other end. That is broken, not external.
      return { kind: 'BROKEN', specifier: raw };
    }

    /* ------------------------------------------------------------- base url */

    if (baseUrl !== undefined) {
      const found = firstExisting(normalizeModulePath(`${baseUrl}/${raw}`));
      if (found) return { kind: 'RESOLVED', path: found, via: 'BASE_URL' };
    }

    /* -------------------------------------------- conventional @/ or ~/ root */

    const conventional = /^[@~]\//.test(raw) ? raw.slice(2) : undefined;
    if (conventional !== undefined) {
      for (const root of CONVENTIONAL_ROOTS) {
        const found = firstExisting(normalizeModulePath(root === '' ? conventional : `${root}/${conventional}`));
        if (found) return { kind: 'RESOLVED', path: found, via: 'CONVENTIONAL_ROOT' };
      }

      // An alias-shaped specifier that matched no declared alias and no
      // convention. When the tsconfig could not be read, that is why — and
      // saying "broken" would report every aliased import in the repository as
      // a defect on the strength of one unreadable config file.
      return failed
        ? { kind: 'UNRESOLVED', specifier: raw, limitation: TSCONFIG_NOT_PARSEABLE }
        : { kind: 'BROKEN', specifier: raw };
    }

    /* -------------------------------------------------------------- external */

    return { kind: 'EXTERNAL', packageName: packageNameOf(raw), specifier: raw };
  }

  function resolveExport(
    fromFile: string,
    specifier: string,
    exportName: string,
  ): ExportResolution {
    const entry = resolveModule(fromFile, specifier);

    if (entry.kind === 'EXTERNAL') {
      return { kind: 'EXTERNAL', packageName: entry.packageName, specifier: entry.specifier };
    }
    if (entry.kind === 'BROKEN') {
      return { kind: 'BROKEN', specifier: entry.specifier, exportName };
    }
    if (entry.kind === 'UNRESOLVED') {
      return {
        kind: 'UNRESOLVED',
        specifier: entry.specifier,
        exportName,
        limitation: entry.limitation,
      };
    }

    const hops: string[] = [];
    // Visited pairs rather than visited modules: two barrels re-exporting from
    // each other is a shape that occurs, and a module-only guard would refuse
    // to revisit a module for a different name that it genuinely carries.
    const seen = new Set<string>();

    let currentPath = entry.path;
    let currentName = exportName;

    for (let hop = 0; hop <= MAX_RE_EXPORT_HOPS; hop += 1) {
      const key = `${currentPath}\u0000${currentName}`;
      if (seen.has(key)) return { kind: 'BROKEN', specifier, exportName };
      seen.add(key);

      hops.push(currentPath);

      const moduleExports = exportsOf(currentPath);

      if (moduleExports.local.has(currentName)) {
        return { kind: 'RESOLVED', path: currentPath, exportName: currentName, hops };
      }

      const forwarded = moduleExports.reExported.get(currentName);
      if (forwarded) {
        const next = resolveModule(currentPath, forwarded.from);
        if (next.kind !== 'RESOLVED') {
          return next.kind === 'EXTERNAL'
            ? { kind: 'EXTERNAL', packageName: next.packageName, specifier: next.specifier }
            : next.kind === 'BROKEN'
              ? { kind: 'BROKEN', specifier: next.specifier, exportName: currentName }
              : {
                  kind: 'UNRESOLVED',
                  specifier: next.specifier,
                  exportName: currentName,
                  limitation: next.limitation,
                };
        }

        currentPath = next.path;
        currentName = forwarded.sourceName;
        continue;
      }

      // `export * from './x'`. The name is not declared here, so each star has
      // to be tried. Sorted, so which branch answers does not depend on the
      // order the statements were written in.
      const throughStar = firstThroughStar({
        stars: moduleExports.stars,
        currentPath,
        currentName,
        resolveModule,
        exportsOf,
        remainingHops: MAX_RE_EXPORT_HOPS - hop,
        seen,
      });

      if (throughStar.found) {
        return {
          kind: 'RESOLVED',
          path: throughStar.found.path,
          exportName: throughStar.found.exportName,
          hops: [...hops, ...throughStar.found.hops],
        };
      }

      // Not found and the search ran out of budget are different answers. Only
      // the first means the export does not exist; the second means Procli
      // stopped looking, and reporting that as a broken reference would put a
      // defect on screen that belongs to the analysis.
      return throughStar.truncated
        ? { kind: 'UNRESOLVED', specifier, exportName, limitation: RE_EXPORT_CHAIN_TOO_DEEP }
        : { kind: 'BROKEN', specifier, exportName };
    }

    return {
      kind: 'UNRESOLVED',
      specifier,
      exportName,
      limitation: RE_EXPORT_CHAIN_TOO_DEEP,
    };
  }

  return { resolveModule, resolveExport, limitationCodes };
}

/* ------------------------------------------------------------------ exports */

interface ForwardedExport {
  /** The specifier it comes from. */
  readonly from: string;
  /** Its name in that module, which a rename on the way out changes. */
  readonly sourceName: string;
}

interface ModuleExports {
  /** Names this module defines itself. */
  readonly local: ReadonlySet<string>;
  /** Names it forwards from somewhere else, by local name. */
  readonly reExported: ReadonlyMap<string, ForwardedExport>;
  /** `export * from` specifiers, sorted. */
  readonly stars: readonly string[];
}

const EXPORT_FROM = /export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
const EXPORT_STAR = /export\s*\*\s*(?:as\s+(\w+)\s+)?from\s*['"]([^'"]+)['"]/g;
/**
 * `export { Button }` — a local re-export, as opposed to `export { Button } from`.
 *
 * The lookahead sits directly after the brace and swallows the whitespace
 * itself. Written as `\}\s*(?!from)` it matches everything, because the greedy
 * `\s*` backtracks to zero characters and the lookahead then inspects a space
 * rather than the word — so every `export { X } from './y'` was also recorded as
 * a local definition of `X`, and every barrel file looked like the place its
 * components were defined. Re-export following stopped at the first barrel and
 * the graph pointed every component arrow at `index.ts`.
 */
const EXPORT_NAMED_LOCAL = /export\s*\{([^}]*)\}(?!\s*from)/g;
const EXPORT_DECLARATION =
  /export\s+(?:async\s+)?(?:default\s+)?(?:function\*?|class|const|let|var|type|interface|enum)\s+(\w+)/g;
const EXPORT_DEFAULT = /export\s+default\b/;

/**
 * The export surface of one module, read as text.
 *
 * A regular-expression pass rather than a parse. That is a deliberate trade:
 * this runs over every file that is the far end of a re-export chain in a
 * repository with thousands of them, and a full parse per file is the
 * difference between a scan that finishes and one that does not. The cost is
 * that an export written in a shape these patterns miss reads as absent — which
 * surfaces as a `BROKEN` reference rather than as a wrong one, so the failure
 * is visible rather than confidently incorrect.
 */
function scanExports(content: string): ModuleExports {
  const local = new Set<string>();
  const reExported = new Map<string, ForwardedExport>();
  const stars: string[] = [];

  for (const match of content.matchAll(EXPORT_FROM)) {
    const specifier = match[2]!;
    for (const clause of splitClauses(match[1]!)) {
      reExported.set(clause.exposedAs, { from: specifier, sourceName: clause.sourceName });
    }
  }

  for (const match of content.matchAll(EXPORT_STAR)) {
    const namespaceAlias = match[1];
    const specifier = match[2]!;

    if (namespaceAlias) {
      // `export * as ns from './x'` exposes one name — the namespace — and does
      // not forward the module's individual names.
      local.add(namespaceAlias);
      continue;
    }

    stars.push(specifier);
  }

  for (const match of content.matchAll(EXPORT_NAMED_LOCAL)) {
    for (const clause of splitClauses(match[1]!)) local.add(clause.exposedAs);
  }

  for (const match of content.matchAll(EXPORT_DECLARATION)) local.add(match[1]!);

  if (EXPORT_DEFAULT.test(content)) local.add('default');

  return { local, reExported, stars: [...stars].sort() };
}

/** `Button`, `Button as Primary`, `default as Card`. */
function splitClauses(clause: string): { sourceName: string; exposedAs: string }[] {
  return clause
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const renamed = /^(?:type\s+)?(\S+)\s+as\s+(\S+)$/.exec(part);
      if (renamed) return { sourceName: renamed[1]!, exposedAs: renamed[2]! };

      const plain = part.replace(/^type\s+/, '');
      return { sourceName: plain, exposedAs: plain };
    });
}

/**
 * The first star re-export that carries a name, searched breadth-first.
 *
 * Breadth-first rather than depth-first so a name available one hop away is not
 * reported from six hops down a different branch, and so a deep branch cannot
 * consume the whole hop budget before a shallow one is tried.
 */
function firstThroughStar(input: {
  stars: readonly string[];
  currentPath: string;
  currentName: string;
  resolveModule: (fromFile: string, specifier: string) => ModuleResolution;
  exportsOf: (path: string) => ModuleExports;
  remainingHops: number;
  seen: ReadonlySet<string>;
}): {
  found?: { path: string; exportName: string; hops: readonly string[] };
  /** True when the search stopped at the hop budget rather than exhausting. */
  truncated: boolean;
} {
  interface Frame {
    readonly fromPath: string;
    readonly specifier: string;
    readonly name: string;
    readonly hops: readonly string[];
    readonly depth: number;
  }

  const queue: Frame[] = input.stars.map((specifier) => ({
    fromPath: input.currentPath,
    specifier,
    name: input.currentName,
    hops: [],
    depth: 1,
  }));

  const visited = new Set<string>(input.seen);
  let truncated = false;

  while (queue.length > 0) {
    const frame = queue.shift()!;
    if (frame.depth > input.remainingHops) {
      truncated = true;
      continue;
    }

    const resolved = input.resolveModule(frame.fromPath, frame.specifier);
    if (resolved.kind !== 'RESOLVED') continue;

    const key = `${resolved.path}\u0000${frame.name}`;
    if (visited.has(key)) continue;
    visited.add(key);

    const hops = [...frame.hops, resolved.path];
    const moduleExports = input.exportsOf(resolved.path);

    if (moduleExports.local.has(frame.name)) {
      return { found: { path: resolved.path, exportName: frame.name, hops }, truncated };
    }

    const forwarded = moduleExports.reExported.get(frame.name);
    if (forwarded) {
      queue.push({
        fromPath: resolved.path,
        specifier: forwarded.from,
        name: forwarded.sourceName,
        hops,
        depth: frame.depth + 1,
      });
      continue;
    }

    for (const specifier of moduleExports.stars) {
      queue.push({
        fromPath: resolved.path,
        specifier,
        name: frame.name,
        hops,
        depth: frame.depth + 1,
      });
    }
  }

  return { truncated };
}

/* ----------------------------------------------------------------- tsconfig */

/**
 * The alias table, read from every `tsconfig.json` in the snapshot.
 *
 * Every one rather than only the root: a monorepo package declares its own
 * aliases, and reading only the root would leave every import inside that
 * package unresolvable. Aliases are resolved relative to the tsconfig that
 * declared them, which is what makes a per-package table correct rather than
 * merely additive.
 *
 * `extends` is deliberately not followed. It would need a second resolution
 * pass with its own failure modes, and an inherited alias that is missed
 * surfaces as `BROKEN` — visible — rather than as a wrong destination.
 */
function readTsconfigs(files: readonly SourceFileLike[]): {
  aliases: readonly AliasRule[];
  baseUrl: string | undefined;
  failed: boolean;
} {
  const configs = files
    .filter((file) => /(^|\/)tsconfig(\.[\w.-]+)?\.json$/.test(normalizeModulePath(file.path)))
    // Sorted by path so a repository with several configs builds one table in
    // one order, whatever order the files arrived in.
    .sort((left, right) => normalizeModulePath(left.path).localeCompare(normalizeModulePath(right.path)));

  const aliases: AliasRule[] = [];
  let baseUrl: string | undefined;
  let failed = false;

  for (const config of configs) {
    const parsed = parseJsonc(config.content);
    if (parsed === undefined) {
      failed = true;
      continue;
    }

    const options = (parsed as { compilerOptions?: Record<string, unknown> }).compilerOptions;
    if (!options) continue;

    const configDirectory = dirnameOf(normalizeModulePath(config.path));
    const declaredBase = typeof options.baseUrl === 'string' ? options.baseUrl : undefined;
    const resolvedBase = normalizeModulePath(
      [configDirectory, declaredBase ?? ''].filter((part) => part !== '' && part !== '.').join('/'),
    );

    // Only the root config's, and only when it is the root. A `baseUrl` is
    // relative to the tsconfig that declares it, so a sub-package declaring one
    // was being applied to imports from every file in the repository — whichever
    // config happened to sort first won, and a monorepo with several resolved
    // bare specifiers against the wrong directory. Per-directory baseUrl scoping
    // is not implemented; taking only the root's is the conservative half, and a
    // package-local baseUrl now simply goes unused rather than shadowing.
    if (declaredBase !== undefined && baseUrl === undefined && configDirectory === '') {
      baseUrl = resolvedBase;
    }

    const paths = options.paths;
    if (!paths || typeof paths !== 'object') continue;

    for (const [pattern, rawTargets] of Object.entries(paths as Record<string, unknown>)) {
      if (!Array.isArray(rawTargets)) continue;

      const targets = rawTargets
        .filter((target): target is string => typeof target === 'string')
        .map((target) =>
          normalizeModulePath(resolvedBase === '' ? target : `${resolvedBase}/${target}`),
        );

      if (targets.length === 0) continue;

      const star = pattern.indexOf('*');
      aliases.push(
        star === -1
          ? { prefix: pattern, suffix: '', targets, wildcard: false }
          : {
              prefix: pattern.slice(0, star),
              suffix: pattern.slice(star + 1),
              targets,
              wildcard: true,
            },
      );
    }
  }

  // Longest prefix first, so `@/deep/*` beats `@/*`. Exact (non-wildcard) rules
  // sort ahead of wildcard ones of the same length, since an exact declaration
  // is the more specific statement.
  aliases.sort(
    (left, right) =>
      right.prefix.length - left.prefix.length ||
      right.suffix.length - left.suffix.length ||
      Number(left.wildcard) - Number(right.wildcard) ||
      left.prefix.localeCompare(right.prefix),
  );

  return { aliases, baseUrl, failed };
}

function matchesAlias(alias: AliasRule, specifier: string): boolean {
  if (!alias.wildcard) return specifier === alias.prefix;

  return (
    specifier.length >= alias.prefix.length + alias.suffix.length &&
    specifier.startsWith(alias.prefix) &&
    specifier.endsWith(alias.suffix)
  );
}

/**
 * JSON with comments and trailing commas, which is what a `tsconfig.json`
 * actually is.
 *
 * `JSON.parse` rejects both, and a rejected tsconfig means no aliases, which
 * means every aliased import in the repository reads as broken. A commented
 * config file is not a repository defect and must not be reported as hundreds
 * of them.
 *
 * Returns `undefined` rather than throwing, so the caller can record the
 * failure as a limitation instead of losing the whole resolver to one bad file.
 */
function parseJsonc(content: string): unknown {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    // Fall through to the lenient pass.
  }

  try {
    const withoutComments = content
      // A `//` inside a string is not a comment. Strings are matched first so
      // that a path like "https://x" survives.
      .replace(/"(?:[^"\\]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match) =>
        match.startsWith('"') ? match : '',
      )
      .replace(/,(\s*[}\]])/g, '$1');

    return JSON.parse(withoutComments) as unknown;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ helpers */

function dirnameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function hasKnownExtension(path: string): boolean {
  return EXTENSIONS.some((extension) => path.endsWith(extension));
}

/** `@scope/name/sub` → `@scope/name`; `name/sub` → `name`. */
function packageNameOf(specifier: string): string {
  const segments = specifier.split('/');
  return specifier.startsWith('@') && segments.length >= 2
    ? `${segments[0]}/${segments[1]}`
    : segments[0]!;
}
