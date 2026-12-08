/**
 * Where a JSX name comes from.
 *
 * A capitalised tag is just an identifier until something says what it refers
 * to. This module answers that by following imports, re-exports and path
 * aliases inside the snapshot, and it answers "I could not" explicitly rather
 * than falling back to a guess — because the difference between a component
 * this pipeline can open and one it cannot is the difference between drawing a
 * page and drawing a labelled box, and both of those are honest while a guess
 * is not.
 *
 * Resolution never leaves the snapshot. A bare specifier is a package, and a
 * package is outside the analysed repository by definition.
 */
import { Node, SyntaxKind, type SourceFile as TsSourceFile } from 'ts-morph';

import { normalizeSourcePath } from '../../system-model/identity';
import { expandAlias } from './path-aliases';
import type { Snapshot } from './source-project';

export type NameBinding =
  /** Declared in this file. */
  | { readonly kind: 'LOCAL'; readonly file: string; readonly exportName: string }
  /** Imported from another file in the snapshot. */
  | { readonly kind: 'SNAPSHOT'; readonly file: string; readonly exportName: string }
  /** Imported from a package; outside the repository, so not openable. */
  | { readonly kind: 'PACKAGE'; readonly specifier: string; readonly exportName: string }
  /** A specifier that looks repository-relative but matched no file. */
  | { readonly kind: 'UNRESOLVED'; readonly specifier: string };

const CANDIDATE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.cts', '.mjs', '.cjs'];
/**
 * Prefixes an aliased specifier is tried against when the repository declares
 * no `paths` of its own. Fixed and ordered, so two roots that both contain the
 * file always resolve the same way.
 */
const ALIAS_ROOTS = ['', 'src/', 'app/', 'src/app/'];

function directoryOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

/** Resolves `..`/`.` segments without touching the file system. */
function joinPath(base: string, relative: string): string {
  const segments = base === '' ? [] : base.split('/');
  for (const segment of relative.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return segments.join('/');
}

function firstExisting(snapshot: Snapshot, base: string): string | undefined {
  const candidates = [
    base,
    ...CANDIDATE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...CANDIDATE_EXTENSIONS.map((extension) => `${base}/index${extension}`),
  ];
  return candidates.find((candidate) => snapshot.contents.has(candidate));
}

/**
 * A module specifier resolved against the snapshot.
 *
 * The repository's own `paths` mapping is consulted first, because a snapshot
 * that uses aliases uses them everywhere: guessing wrong does not cost one
 * component, it costs the component layer of every page in the repository. A
 * specifier no declared alias matches falls back to a fixed, ordered list of
 * conventional roots, so a repository with no config still resolves the same
 * way on every run rather than a different way on each.
 *
 * A declared alias whose prefix matches settles the question. If none of its
 * targets contains the file, the specifier is unresolved — falling through to
 * the conventional roots after the config already answered would be inventing
 * a second, contradictory reading of the same repository.
 */
export function resolveSpecifier(
  snapshot: Snapshot,
  fromFile: string,
  specifier: string,
): { readonly file: string } | { readonly package: string } | { readonly unresolved: string } {
  if (specifier.startsWith('.')) {
    const found = firstExisting(snapshot, joinPath(directoryOf(fromFile), specifier));
    return found ? { file: found } : { unresolved: specifier };
  }

  const aliases = snapshot.pathAliases();
  const mapped = expandAlias(aliases, specifier);
  if (mapped.length > 0) {
    for (const candidate of mapped) {
      const found = firstExisting(snapshot, candidate);
      if (found) return { file: found };
    }
    return { unresolved: specifier };
  }

  if (/^[@~]\//.test(specifier) || specifier.startsWith('#')) {
    const tail = specifier.replace(/^[@~#]\//, '').replace(/^#/, '');
    for (const root of ALIAS_ROOTS) {
      const found = firstExisting(snapshot, `${root}${tail}`);
      if (found) return { file: found };
    }
    return { unresolved: specifier };
  }

  const workspace = workspaceFile(snapshot, specifier);
  if (workspace) return { file: workspace };

  return { package: specifier };
}

/**
 * A bare specifier that names a package declared inside the snapshot.
 *
 * Built output (`dist/index.js`) is not in a source snapshot, so a declared
 * entry is mapped back to source (`src/index.ts`) before the conventional
 * locations are tried.
 */
function workspaceFile(snapshot: Snapshot, specifier: string): string | undefined {
  const packages = snapshot.workspacePackages();
  if (packages.size === 0) return undefined;

  const parts = specifier.split('/');
  const nameLength = specifier.startsWith('@') ? 2 : 1;
  const name = parts.slice(0, nameLength).join('/');
  const found = packages.get(name);
  if (!found) return undefined;

  const prefix = found.directory === '' ? '' : `${found.directory}/`;
  const subpath = parts.slice(nameLength).join('/');

  if (subpath) {
    return (
      firstExisting(snapshot, `${prefix}${subpath}`) ??
      firstExisting(snapshot, `${prefix}src/${subpath}`)
    );
  }

  const candidates: string[] = [];
  for (const entry of found.entries) {
    const relative = entry.replace(/^\.\//, '');
    candidates.push(relative);
    candidates.push(
      relative
        .replace(/^(dist|build|lib|out)\//, 'src/')
        .replace(/\.d\.ts$/, '')
        .replace(/\.(c|m)?js$/, ''),
    );
  }
  candidates.push('src/index', 'index');

  for (const candidate of candidates) {
    const file = firstExisting(snapshot, `${prefix}${candidate}`);
    if (file && /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/.test(file)) return file;
  }
  return undefined;
}

/**
 * Every JSX-usable name in scope in a file, by local name.
 *
 * Local declarations are included alongside imports because a page that
 * defines a helper component beside its default export is ordinary, and a
 * component declared in the same file is exactly as resolvable as an imported
 * one.
 */
export function bindingsFor(snapshot: Snapshot, file: string): ReadonlyMap<string, NameBinding> {
  const source = snapshot.parsed(file);
  const bindings = new Map<string, NameBinding>();
  if (!source) return bindings;

  for (const declaration of source.getImportDeclarations()) {
    const specifier = declaration.getModuleSpecifierValue();
    const resolved = resolveSpecifier(snapshot, file, specifier);

    const bind = (localName: string, exportName: string): void => {
      if ('file' in resolved) bindings.set(localName, { kind: 'SNAPSHOT', file: resolved.file, exportName });
      else if ('package' in resolved)
        bindings.set(localName, { kind: 'PACKAGE', specifier: resolved.package, exportName });
      else bindings.set(localName, { kind: 'UNRESOLVED', specifier: resolved.unresolved });
    };

    const defaultImport = declaration.getDefaultImport();
    if (defaultImport) bind(defaultImport.getText(), 'default');
    for (const named of declaration.getNamedImports()) {
      bind(named.getAliasNode()?.getText() ?? named.getNameNode().getText(), named.getNameNode().getText());
    }
    const namespaceImport = declaration.getNamespaceImport();
    if (namespaceImport) bind(namespaceImport.getText(), '*');
  }

  for (const fn of source.getFunctions()) {
    const name = fn.getName();
    if (name) bindings.set(name, { kind: 'LOCAL', file, exportName: name });
  }
  for (const statement of source.getVariableStatements()) {
    for (const declaration of statement.getDeclarations()) {
      bindings.set(declaration.getName(), { kind: 'LOCAL', file, exportName: declaration.getName() });
    }
  }

  return bindings;
}

/** A component declaration that renders JSX, found by exported name. */
export interface ResolvedComponent {
  readonly file: string;
  readonly name: string;
  readonly declaration: Node;
  /** The JSX the component returns, or nothing when it returns none. */
  readonly body: Node;
}

function rendersJsx(node: Node): boolean {
  return (
    node.getDescendantsOfKind(SyntaxKind.JsxElement).length > 0 ||
    node.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).length > 0 ||
    node.getDescendantsOfKind(SyntaxKind.JsxFragment).length > 0
  );
}

function declarationFor(source: TsSourceFile, exportName: string): Node | undefined {
  if (exportName === 'default') {
    const assignment = source.getExportAssignments().find((entry) => !entry.isExportEquals());
    const exportedFunction = source.getFunctions().find((fn) => fn.isDefaultExport());
    if (exportedFunction) return exportedFunction;
    if (assignment) return assignment;
  }

  const named = source.getFunctions().find((fn) => fn.getName() === exportName);
  if (named) return named;

  for (const statement of source.getVariableStatements()) {
    const declaration = statement.getDeclarations().find((entry) => entry.getName() === exportName);
    if (declaration) return declaration;
  }

  // A re-export (`export { Card } from './card'`) is followed one hop, which
  // is what a barrel file is; deeper chains resolve through the same path
  // because the hop lands in another file and is asked again.
  return undefined;
}

/**
 * Follows a name to the component it renders, through re-export barrels.
 *
 * `seen` stops a cyclic barrel from spinning. A cycle is a real shape in real
 * repositories and the honest answer to one is "unresolved", not a stack
 * overflow inside a scan job.
 */
export function resolveComponent(
  snapshot: Snapshot,
  file: string,
  exportName: string,
  seen: ReadonlySet<string> = new Set(),
): ResolvedComponent | undefined {
  const key = `${file}::${exportName}`;
  if (seen.has(key)) return undefined;

  const source = snapshot.parsed(file);
  if (!source || snapshot.hasSyntaxError(file)) return undefined;

  const declaration = declarationFor(source, exportName);
  if (declaration) {
    if (!rendersJsx(declaration)) return undefined;
    return {
      file,
      name: exportName === 'default' ? defaultComponentName(declaration, file) : exportName,
      declaration,
      body: declaration,
    };
  }

  for (const exportDeclaration of source.getExportDeclarations()) {
    const specifier = exportDeclaration.getModuleSpecifierValue();
    if (!specifier) continue;
    const resolved = resolveSpecifier(snapshot, file, specifier);
    if (!('file' in resolved)) continue;

    const named = exportDeclaration
      .getNamedExports()
      .find((entry) => (entry.getAliasNode()?.getText() ?? entry.getNameNode().getText()) === exportName);

    const nextName = exportDeclaration.getNamedExports().length === 0
      ? exportName
      : named?.getNameNode().getText();
    if (!nextName) continue;

    const found = resolveComponent(snapshot, resolved.file, nextName, new Set([...seen, key]));
    if (found) return found;
  }

  return undefined;
}

function defaultComponentName(declaration: Node, file: string): string {
  if (Node.isFunctionDeclaration(declaration)) {
    const name = declaration.getName();
    if (name) return name;
  }
  return normalizeSourcePath(file).split('/').pop() ?? 'default';
}
