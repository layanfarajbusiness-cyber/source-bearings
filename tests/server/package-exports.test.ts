import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, test } from 'vitest';

/**
 * Every subpath import must be reachable through the package's `exports` map.
 *
 * This catches a failure that no other gate in the repository can see. `tsc`
 * and vitest both resolve `@procli/x/y` through the `paths` in
 * tsconfig.base.json, which point at `src` and let TypeScript fold a directory
 * into its `index.ts`. Node does not: at runtime the specifier goes through
 * `exports`, and the `./*` pattern there expands to `./dist/*.js` — a file.
 *
 * So an import of a directory typechecks, passes every test, builds without a
 * word, and then throws MODULE_NOT_FOUND on the first require in production:
 *
 *   Cannot find module '.../@procli/analysis/dist/builder-only/page-model.js'
 *
 * which is what took the deployed API down. The packages that got this right
 * declare the directory explicitly (`./workspace`, `./system-model`); the five
 * builder-only subpaths added later did not.
 *
 * Checked against `src` rather than `dist` so this runs in a clean checkout
 * with nothing built.
 */

const repoRoot = resolve(__dirname, '../..');

interface Package {
  readonly directory: string;
  readonly exports: Record<string, unknown>;
}

function workspacePackages(): Map<string, Package> {
  const packages = new Map<string, Package>();

  for (const group of ['packages', 'apps']) {
    const groupDirectory = join(repoRoot, group);
    if (!existsSync(groupDirectory)) continue;

    for (const entry of readdirSync(groupDirectory)) {
      const manifestPath = join(groupDirectory, entry, 'package.json');
      if (!existsSync(manifestPath)) continue;

      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        name?: string;
        exports?: Record<string, unknown>;
      };

      if (manifest.name && manifest.exports) {
        packages.set(manifest.name, {
          directory: join(groupDirectory, entry),
          exports: manifest.exports,
        });
      }
    }
  }

  return packages;
}

/** Every `@procli/<package>/<subpath>` specifier imported anywhere in source. */
function importedSubpaths(): string[] {
  const found = new Set<string>();
  // Quoted, because a specifier in source is always quoted and a package name
  // in a doc comment is not. Matching bare text flagged `@procli/persistence/
  // collaboration` from a sentence describing the package, which is not an
  // import and has no index to resolve to.
  const pattern = /['"](@procli\/[a-z0-9-]+\/[a-zA-Z0-9\-_./]+)['"]/g;

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== 'dist') walk(path);
        continue;
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;

      for (const match of readFileSync(path, 'utf8').matchAll(pattern)) {
        found.add(match[1]);
      }
    }
  };

  for (const group of ['packages', 'apps']) {
    const groupDirectory = join(repoRoot, group);
    if (!existsSync(groupDirectory)) continue;

    for (const entry of readdirSync(groupDirectory)) {
      const source = join(groupDirectory, entry, 'src');
      if (existsSync(source)) walk(source);
    }
  }

  return [...found].sort();
}

/**
 * The source file the exports map points at, or undefined when nothing matches.
 *
 * `dist/x.js` is read back as `src/x.ts`, which is the same question asked of a
 * tree that has not been built.
 */
function resolvedSource(pkg: Package, subpath: string): string | undefined {
  const key = `./${subpath}`;
  const entry = pkg.exports[key] ?? pkg.exports['./*'];
  if (!entry) return undefined;

  const target =
    typeof entry === 'string' ? entry : (entry as { default?: string }).default;
  if (!target) return undefined;

  const relative = target.replace('*', subpath).replace(/^\.\//, '');
  return join(pkg.directory, relative.replace(/^dist\//, 'src/').replace(/\.js$/, '.ts'));
}

describe('workspace package exports', () => {
  const packages = workspacePackages();
  const subpaths = importedSubpaths();

  test('finds the subpath imports it is meant to check', () => {
    // A regex that silently matched nothing would make every assertion below
    // vacuous, and this suite would pass while the deployment kept failing.
    expect(subpaths.length).toBeGreaterThan(50);
  });

  test('every imported subpath resolves to a real module', () => {
    const unreachable: string[] = [];

    for (const specifier of subpaths) {
      const [scope, name, ...rest] = specifier.split('/');
      const pkg = packages.get(`${scope}/${name}`);
      if (!pkg || rest.length === 0) continue;

      const subpath = rest.join('/');
      const source = resolvedSource(pkg, subpath);

      if (!source || !existsSync(source)) {
        const directory = join(pkg.directory, 'src', subpath);
        const isDirectory = existsSync(directory) && statSync(directory).isDirectory();

        unreachable.push(
          `${specifier} -> ${source ? source.replace(repoRoot, '.') : '(no matching exports entry)'}` +
            (isDirectory
              ? `\n    it is a directory; add an explicit "./${subpath}" entry pointing at ` +
                `"./dist/${subpath}/index.js"`
              : ''),
        );
      }
    }

    expect(unreachable, `unreachable at runtime:\n  ${unreachable.join('\n  ')}`).toEqual([]);
  });
});
