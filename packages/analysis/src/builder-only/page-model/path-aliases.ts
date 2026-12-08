/**
 * `@/components/Card` — the specifier that only means something to a config.
 *
 * Path aliases are the most common reason a component this pipeline could have
 * opened is drawn as a bounded box instead. A snapshot that uses them uses
 * them everywhere, so guessing wrong does not lose one component, it loses the
 * whole component layer of every page in the repository.
 *
 * So the mapping is read from the repository's own `tsconfig`, not inferred
 * from a list of popular roots. Reading it means parsing JSON with comments
 * and trailing commas, which `tsconfig.json` permits and `JSON.parse` does
 * not; the stripping below is deliberately conservative, and a config it
 * cannot read produces no aliases rather than made-up ones — the caller still
 * has its fixed fallback roots, and a specifier that resolves nowhere is
 * reported as unresolved, which is the honest answer.
 *
 * `extends` is followed within the snapshot, because a monorepo's real
 * `paths` almost always live in a shared base config.
 */

export interface PathAlias {
  /** The literal prefix before any `*`, e.g. `@/`. */
  readonly prefix: string;
  /** True when the pattern ended in `*` and the tail is substituted. */
  readonly wildcard: boolean;
  /** Candidate targets, in the order the config lists them. */
  readonly targets: readonly string[];
}

const CONFIG_NAMES = ['tsconfig.json', 'jsconfig.json'];

/**
 * JSON with comments and trailing commas, made parseable.
 *
 * String literals are copied through untouched, so a `//` inside a path never
 * eats the rest of the line — the bug this function exists to not have.
 */
export function parseJsonc(text: string): unknown {
  let out = '';
  let index = 0;

  while (index < text.length) {
    const char = text[index] as string;

    if (char === '"') {
      let end = index + 1;
      while (end < text.length) {
        if (text[end] === '\\') {
          end += 2;
          continue;
        }
        if (text[end] === '"') break;
        end += 1;
      }
      out += text.slice(index, Math.min(end + 1, text.length));
      index = end + 1;
      continue;
    }

    if (char === '/' && text[index + 1] === '/') {
      const end = text.indexOf('\n', index);
      index = end === -1 ? text.length : end;
      continue;
    }

    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }

    out += char;
    index += 1;
  }

  const withoutTrailingCommas = out.replace(/,(\s*[}\]])/g, '$1');

  try {
    return JSON.parse(withoutTrailingCommas);
  } catch {
    return undefined;
  }
}

function directoryOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function joinPath(base: string, relative: string): string {
  const segments = base === '' ? [] : base.split('/');
  for (const segment of relative.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return segments.join('/');
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The alias table a snapshot declares, nearest config first.
 *
 * Every config in the snapshot is read, not only the root one: a monorepo
 * keeps a `tsconfig` beside each application, and a page in `apps/web` has to
 * resolve against that one. Longer prefixes are tried before shorter ones so
 * `@/ui/*` wins over `@/*`, which is what the compiler does.
 */
export function readPathAliases(
  contents: ReadonlyMap<string, string>,
  has: (path: string) => boolean,
): readonly PathAlias[] {
  const aliases: PathAlias[] = [];
  const seen = new Set<string>();

  const configPaths = [...contents.keys()]
    .filter((path) => CONFIG_NAMES.includes(path.split('/').pop() ?? ''))
    .sort((left, right) => left.split('/').length - right.split('/').length || left.localeCompare(right));

  const read = (path: string, depth: number): void => {
    if (depth > 4 || seen.has(path)) return;
    seen.add(path);

    const parsed = asRecord(parseJsonc(contents.get(path) ?? ''));
    if (!parsed) return;

    const base = directoryOf(path);

    const extended = parsed.extends;
    if (typeof extended === 'string' && extended.startsWith('.')) {
      const target = joinPath(base, extended);
      for (const candidate of [target, `${target}.json`]) {
        if (has(candidate)) {
          read(candidate, depth + 1);
          break;
        }
      }
    }

    const options = asRecord(parsed.compilerOptions);
    if (!options) return;

    const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl : '.';
    const root = joinPath(base, baseUrl);
    const paths = asRecord(options.paths);
    if (!paths) return;

    for (const [pattern, value] of Object.entries(paths)) {
      if (!Array.isArray(value)) continue;
      const targets = value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => joinPath(root, entry.replace(/\*$/, '')));
      if (targets.length === 0) continue;

      aliases.push({
        prefix: pattern.replace(/\*$/, ''),
        wildcard: pattern.endsWith('*'),
        targets,
      });
    }
  };

  for (const path of configPaths) read(path, 0);

  // Longest prefix first: `@/ui/` must beat `@/`, exactly as the compiler
  // resolves them.
  return aliases.sort((left, right) => right.prefix.length - left.prefix.length);
}

/**
 * Every snapshot path an aliased specifier could mean, most specific first.
 *
 * The tail comes from the specifier, which is repository text, so the joined
 * candidate is normalised rather than concatenated. Nothing downstream can act
 * on a traversal — the only consumer looks the candidate up in the snapshot's
 * own map, and there is no filesystem anywhere on this path — but a candidate
 * carrying `..` is a string two readers would disagree about, and resolution
 * that depends on who is reading is the thing this module exists to remove.
 */
export function expandAlias(aliases: readonly PathAlias[], specifier: string): string[] {
  const candidates: string[] = [];

  for (const alias of aliases) {
    if (alias.wildcard) {
      if (!specifier.startsWith(alias.prefix)) continue;
      const tail = specifier.slice(alias.prefix.length);
      for (const target of alias.targets) {
        candidates.push(joinPath(target, tail));
      }
      continue;
    }

    if (specifier !== alias.prefix) continue;
    candidates.push(...alias.targets);
  }

  return candidates;
}
