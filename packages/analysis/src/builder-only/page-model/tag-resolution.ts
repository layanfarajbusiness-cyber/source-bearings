/**
 * What a JSX tag refers to, followed as far as the source allows.
 *
 * `<Dialog.Content>` used to stop at the dot: anything reached through a
 * namespace was a bounded box whose internals "could not be established". But
 * the source usually says exactly what it is. `import * as Dialog from
 * '@radix-ui/react-dialog'` names the package; `const Dialog =
 * DialogPrimitive.Root` in a shadcn file is an alias; `const UI = { Card }`
 * is an object whose members are plain identifiers. Each of those is followed
 * here, statically — nothing is evaluated — until the tag lands on a package
 * export, a component declared in the snapshot, a context provider, or an
 * honest "unresolved".
 *
 * Bounded by depth and cycle-safe, because aliases can chain and a barrel can
 * import itself.
 */
import { Node, SyntaxKind, type SourceFile as TsSourceFile } from 'ts-morph';

import { resolveSpecifier, type NameBinding, type ResolvedComponent } from './module-graph';
import type { Snapshot } from './source-project';

export type TagResolution =
  /** A package export; the semantics registry says what it draws. */
  | { readonly kind: 'PACKAGE'; readonly specifier: string; readonly path: readonly string[] }
  /** A component declared in the snapshot, openable. */
  | { readonly kind: 'COMPONENT'; readonly file: string; readonly exportName: string }
  /** A declaration in the snapshot that does not itself return JSX (a `styled.div`, a `dynamic(...)`). */
  | { readonly kind: 'OPAQUE_DECLARATION'; readonly file: string; readonly name: string }
  /** `Something.Provider` where `Something` is a React context. */
  | {
      readonly kind: 'CONTEXT_PROVIDER';
      readonly contextName: string;
      /** True when the context's `createContext` call was read in the snapshot. */
      readonly proven: boolean;
    }
  | { readonly kind: 'UNRESOLVED_IMPORT'; readonly specifier: string }
  /** A member path the source does not settle (`Card.Header` assigned at runtime). */
  | { readonly kind: 'MEMBER_UNRESOLVED'; readonly file: string; readonly name: string }
  /** An alias for a plain element: `styled.nav`…``, `motion.div`. */
  | { readonly kind: 'ELEMENT_ALIAS'; readonly element: string; readonly via: string }
  /** A name nothing in scope declares. */
  | { readonly kind: 'UNKNOWN_NAME' };

const MAX_ALIAS_HOPS = 8;

/**
 * The parts of the extraction cache resolution reads. Declared here rather
 * than imported, because the cache memoises this module's answers and the two
 * must not depend on each other.
 */
interface ResolveInput {
  readonly snapshot: Snapshot;
  readonly cache: {
    bindingsOf(file: string): ReadonlyMap<string, NameBinding>;
    componentOf(file: string, exportName: string): ResolvedComponent | undefined;
  };
}

export function resolveTag(input: ResolveInput, file: string, tag: string): TagResolution {
  const [head, ...rest] = tag.split('.');
  if (!head) return { kind: 'UNKNOWN_NAME' };
  return resolveName(input, file, head, rest, new Set(), 0);
}

function resolveName(
  input: ResolveInput,
  file: string,
  name: string,
  rest: readonly string[],
  seen: Set<string>,
  depth: number,
): TagResolution {
  const key = `${file}::${name}::${rest.join('.')}`;
  if (depth > MAX_ALIAS_HOPS || seen.has(key)) return { kind: 'MEMBER_UNRESOLVED', file, name };
  seen.add(key);

  const binding = input.cache.bindingsOf(file).get(name);
  if (!binding) {
    // `const { Panel } = await import('./Panel')` inside a function: a
    // conditional or lazy import is still an import the source spells out.
    const loaded = dynamicImportBinding(input.snapshot, file, name);
    if (loaded) {
      const resolved = resolveSpecifier(input.snapshot, file, loaded.specifier);
      if ('file' in resolved) return resolveExport(input, resolved.file, loaded.exportName, rest, seen, depth + 1);
      if ('package' in resolved) {
        return { kind: 'PACKAGE', specifier: resolved.package, path: [loaded.exportName, ...rest] };
      }
      return { kind: 'UNRESOLVED_IMPORT', specifier: loaded.specifier };
    }
    return { kind: 'UNKNOWN_NAME' };
  }

  switch (binding.kind) {
    case 'PACKAGE':
      return {
        kind: 'PACKAGE',
        specifier: binding.specifier,
        path: binding.exportName === '*' ? rest : [binding.exportName, ...rest],
      };
    case 'UNRESOLVED':
      return { kind: 'UNRESOLVED_IMPORT', specifier: binding.specifier };
    case 'SNAPSHOT':
      if (binding.exportName === '*') {
        const [member, ...deeper] = rest;
        if (!member) return { kind: 'MEMBER_UNRESOLVED', file: binding.file, name };
        return resolveExport(input, binding.file, member, deeper, seen, depth + 1);
      }
      return resolveExport(input, binding.file, binding.exportName, rest, seen, depth + 1);
    case 'LOCAL':
      return resolveLocal(input, file, name, rest, seen, depth + 1);
  }
}

/** An exported name in another snapshot file, through declarations and re-exports. */
function resolveExport(
  input: ResolveInput,
  file: string,
  exportName: string,
  rest: readonly string[],
  seen: Set<string>,
  depth: number,
): TagResolution {
  // Re-export chains can be cyclic (`a` re-exports from `b`, which re-exports
  // from `a`), so this hop is guarded exactly like a name hop.
  const key = `${file}::export::${exportName}::${rest.join('.')}`;
  if (depth > MAX_ALIAS_HOPS || seen.has(key)) return { kind: 'MEMBER_UNRESOLVED', file, name: exportName };
  seen.add(key);

  const source = input.snapshot.parsed(file);
  if (!source || input.snapshot.hasSyntaxError(file)) {
    return { kind: 'MEMBER_UNRESOLVED', file, name: exportName };
  }

  if (exportName === 'default') {
    const target = defaultExportTarget(source);
    if (target?.identifier) return resolveName(input, file, target.identifier, rest, seen, depth);
    return rest.length === 0
      ? { kind: 'COMPONENT', file, exportName: 'default' }
      : { kind: 'MEMBER_UNRESOLVED', file, name: 'default' };
  }

  if (declares(source, exportName)) return resolveLocal(input, file, exportName, rest, seen, depth);

  for (const declaration of source.getExportDeclarations()) {
    const specifier = declaration.getModuleSpecifierValue();
    const named = declaration.getNamedExports();
    const match = named.find(
      (entry) => (entry.getAliasNode()?.getText() ?? entry.getNameNode().getText()) === exportName,
    );

    if (!specifier) {
      // `export { Button, buttonVariants }` or `export { Root as Dialog }` of a
      // name this file imported or declared.
      if (match) return resolveName(input, file, match.getNameNode().getText(), rest, seen, depth);
      continue;
    }

    if (named.length > 0 && !match) continue;
    const resolved = resolveSpecifier(input.snapshot, file, specifier);
    const inner = match ? match.getNameNode().getText() : exportName;
    if ('package' in resolved) {
      return { kind: 'PACKAGE', specifier: resolved.package, path: [inner, ...rest] };
    }
    if ('file' in resolved) {
      const found = resolveExport(input, resolved.file, inner, rest, seen, depth + 1);
      if (found.kind !== 'MEMBER_UNRESOLVED' || match) return found;
    }
  }

  // An imported name re-exported by a later `export { X }` is handled above;
  // one that is merely imported is not an export of this file.
  return { kind: 'MEMBER_UNRESOLVED', file, name: exportName };
}

function declares(source: TsSourceFile, name: string): boolean {
  if (source.getFunctions().some((fn) => fn.getName() === name)) return true;
  return source
    .getVariableStatements()
    .some((statement) => statement.getDeclarations().some((entry) => entry.getName() === name));
}

function defaultExportTarget(source: TsSourceFile): { identifier?: string } | undefined {
  const assignment = source.getExportAssignments().find((entry) => !entry.isExportEquals());
  const expression = assignment?.getExpression();
  if (expression && Node.isIdentifier(expression)) return { identifier: expression.getText() };
  return assignment || source.getFunctions().some((fn) => fn.isDefaultExport()) ? {} : undefined;
}

/** A name declared in this file: a component, an alias, or an object of components. */
function resolveLocal(
  input: ResolveInput,
  file: string,
  name: string,
  rest: readonly string[],
  seen: Set<string>,
  depth: number,
): TagResolution {
  const source = input.snapshot.parsed(file);
  if (!source) return { kind: 'MEMBER_UNRESOLVED', file, name };

  const fn = source.getFunctions().find((candidate) => candidate.getName() === name);
  if (fn) {
    return rest.length === 0
      ? { kind: 'COMPONENT', file, exportName: name }
      : { kind: 'MEMBER_UNRESOLVED', file, name: [name, ...rest].join('.') };
  }

  const variable = source
    .getVariableStatements()
    .flatMap((statement) => statement.getDeclarations())
    .find((entry) => entry.getName() === name);
  if (!variable) return { kind: 'MEMBER_UNRESOLVED', file, name };

  const initializer = unwrap(variable.getInitializer());

  if (rest[0] === 'Provider' && rest.length === 1 && initializer && isCreateContext(initializer)) {
    return { kind: 'CONTEXT_PROVIDER', contextName: name, proven: true };
  }

  if (initializer && (Node.isIdentifier(initializer) || Node.isPropertyAccessExpression(initializer))) {
    const parts = initializer.getText().split('.').map((part) => part.trim());
    const [head, ...tail] = parts;
    if (head) return resolveName(input, file, head, [...tail, ...rest], seen, depth);
  }

  if (initializer && rest.length === 0) {
    const element = styledElement(initializer);
    if (element) return { kind: 'ELEMENT_ALIAS', element, via: 'styled' };

    const loaded = dynamicImportTarget(initializer);
    if (loaded) {
      const resolved = resolveSpecifier(input.snapshot, file, loaded.specifier);
      if ('file' in resolved) return resolveExport(input, resolved.file, loaded.exportName, [], seen, depth + 1);
      if ('package' in resolved) {
        return { kind: 'PACKAGE', specifier: resolved.package, path: [loaded.exportName] };
      }
    }
  }

  if (initializer && Node.isObjectLiteralExpression(initializer) && rest.length > 0) {
    const [member, ...deeper] = rest;
    const property = initializer.getProperty(member ?? '');
    if (property && Node.isShorthandPropertyAssignment(property)) {
      return resolveName(input, file, property.getName(), deeper, seen, depth);
    }
    if (property && Node.isPropertyAssignment(property)) {
      const value = unwrap(property.getInitializer());
      if (value && (Node.isIdentifier(value) || Node.isPropertyAccessExpression(value))) {
        const [head, ...tail] = value.getText().split('.');
        if (head) return resolveName(input, file, head, [...tail, ...deeper], seen, depth);
      }
    }
    return { kind: 'MEMBER_UNRESOLVED', file, name: [name, ...rest].join('.') };
  }

  if (rest.length > 0) {
    if (rest[0] === 'Provider' && rest.length === 1) {
      return { kind: 'CONTEXT_PROVIDER', contextName: name, proven: false };
    }
    return { kind: 'MEMBER_UNRESOLVED', file, name: [name, ...rest].join('.') };
  }

  if (input.cache.componentOf(file, name)) return { kind: 'COMPONENT', file, exportName: name };
  return { kind: 'OPAQUE_DECLARATION', file, name };
}

/** `x as T`, `(x)`, `x!` — the expression underneath. */
function unwrap(node: Node | undefined): Node | undefined {
  let current = node;
  while (
    current &&
    (Node.isAsExpression(current) ||
      Node.isParenthesizedExpression(current) ||
      Node.isNonNullExpression(current) ||
      Node.isSatisfiesExpression(current))
  ) {
    current = current.getExpression();
  }
  return current;
}

function isCreateContext(node: Node): boolean {
  if (!Node.isCallExpression(node)) return false;
  const callee = node.getExpression().getText();
  return callee === 'createContext' || callee === 'React.createContext';
}

/** `styled.nav\`…\``, `styled('section')(…)`, `styled.div.attrs(…)\`…\`` → the element. */
function styledElement(node: Node): string | undefined {
  const head = Node.isTaggedTemplateExpression(node)
    ? node.getTag().getText()
    : Node.isCallExpression(node)
      ? node.getExpression().getText()
      : undefined;
  if (!head) return undefined;
  const dotted = /^styled\.([a-z][a-z0-9]*)\b/.exec(head);
  if (dotted) return dotted[1];
  const called = /^styled\(\s*['"]([a-z][a-z0-9]*)['"]\s*\)/.exec(head);
  return called?.[1];
}

/**
 * `dynamic(() => import('./Chart'))` and `lazy(() => import('./Chart'))`,
 * optionally `.then((m) => m.Chart)`: the module and export it loads.
 */
function dynamicImportTarget(node: Node): { specifier: string; exportName: string } | undefined {
  if (!Node.isCallExpression(node)) return undefined;
  const callee = node.getExpression().getText();
  if (!['dynamic', 'lazy', 'React.lazy'].includes(callee)) return undefined;

  const loader = node.getArguments()[0];
  if (!loader || !(Node.isArrowFunction(loader) || Node.isFunctionExpression(loader))) return undefined;

  const text = loader.getBody().getText();
  const imported = /import\(\s*['"]([^'"]+)['"]\s*\)/.exec(text);
  if (!imported?.[1]) return undefined;
  const picked = /\.then\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\1\.(\w+)/.exec(text);
  return { specifier: imported[1], exportName: picked?.[2] ?? 'default' };
}


/** A name bound by destructuring an `await import('…')` anywhere in the file. */
function dynamicImportBinding(
  snapshot: Snapshot,
  file: string,
  name: string,
): { specifier: string; exportName: string } | undefined {
  const source = snapshot.parsed(file);
  if (!source) return undefined;

  for (const declaration of source.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const pattern = declaration.getNameNode();
    if (!Node.isObjectBindingPattern(pattern)) continue;
    const initializer = unwrap(declaration.getInitializer());
    const text = initializer?.getText() ?? '';
    const imported = /^await\s+import\(\s*['"]([^'"]+)['"]\s*\)$/.exec(text);
    if (!imported?.[1]) continue;
    for (const element of pattern.getElements()) {
      if (element.getNameNode().getText() !== name) continue;
      return { specifier: imported[1], exportName: element.getPropertyNameNode()?.getText() ?? name };
    }
  }
  return undefined;
}
