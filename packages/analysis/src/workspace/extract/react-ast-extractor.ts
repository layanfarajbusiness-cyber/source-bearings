import {
  Node,
  Project,
  SyntaxKind,
  type ArrowFunction,
  type FunctionDeclaration,
  type JsxAttribute,
  type JsxOpeningElement,
  type JsxSelfClosingElement,
  type SourceFile as TsSourceFile,
  type VariableDeclaration,
} from "ts-morph";
import path from "path";
import type { ScanMeta } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import type { StyleBinding } from "../substrate/style.types";
import { buildEdgeId, normalizePath } from "../substrate/ids";
import { resolveHandler } from "../engines/handler-resolution";
import {
  locationOfIndex,
  makeNode,
  patternMatches,
  provOf,
  type SourceFile,
} from "./shared";
import {
  extractNavigationSignals,
  hasPathRewriteMachinery,
  navigationEdgeStatus,
  type NavigationSignal,
} from "./navigation";
import { createModuleResolver, type ModuleResolver } from "./module-resolution";
import type { ParsedStylesheets } from "./stylesheets";
import {
  bindingsForStyleAttributes,
  bindingsForStyledTemplates,
  collectStylesheetImports,
  stylesheetPathsOf,
} from "./styles";

interface RouteTarget {
  node: GNode;
  pattern: string;
}

interface ReactAstInput {
  scan: ScanMeta;
  files: SourceFile[];
  pageByFile: Map<string, GNode>;
  routes: RouteTarget[];
  /**
   * Navigable page targets, so a `<Link href="/orders">` can resolve to the page
   * that serves it. Without these the journey graph has no cross-route edge to
   * draw.
   */
  pages?: RouteTarget[];
  /** Parsed stylesheets, for resolving a class token to the rule it uses. */
  stylesheets?: ParsedStylesheets;
}

interface ReactAstFacts {
  nodes: GNode[];
  edges: GEdge[];
  /** Component → style links (§item 10), one per applied class/inline style. */
  styles: StyleBinding[];
}

interface DefinitionRecord {
  node: GNode;
  file: string;
  exportedNames: string[];
  isDefault: boolean;
}

interface ImportRecord {
  localName: string;
  importedName: string;
  moduleSpecifier: string;
  namespace?: boolean;
}

interface EdgeInput {
  from: string;
  to: string | null;
  type: GEdge["type"];
  status: GEdge["status"];
  provenance: GEdge["provenance"];
  evidence?: GEdge["evidence"];
  reason?: string | null;
  candidateTargetIds?: string[];
  resolutionPath?: GEdge["resolutionPath"];
  meta?: Record<string, string | number | boolean>;
  attributes?: Record<string, unknown>;
  /** Resolver name used for the default single-step resolution path. */
  resolver?: string;
  /** Range of the resolved target, required by the invariants on confirmed
   * containment/render/instance/handler edges. */
  targetRange?: GEdge["targetRange"];
}

const COMPONENT_PRODUCER = "manifest-react-ast-extractor";
const COMPONENT_PRODUCER_VERSION = "react-ast-v1";
const COMPONENT_TAG_RE = /^[A-Z]/;

function isAstSourceFile(file: SourceFile): boolean {
  const path = normalizePath(file.path);
  return /\.(tsx|jsx)$/.test(path) || (/^["']use server["']/m.test(file.content) && /\.[jt]s$/.test(path));
}

function isComponentName(name: string | undefined): name is string {
  return !!name && COMPONENT_TAG_RE.test(name);
}

function createSourceFiles(files: SourceFile[]): Map<string, TsSourceFile> {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      jsx: 1,
      skipLibCheck: true,
    },
  });
  const parsed = new Map<string, TsSourceFile>();
  for (const file of files.filter(isAstSourceFile)) {
    const path = normalizePath(file.path);
    parsed.set(path, project.createSourceFile(path, file.content, { overwrite: true }));
  }
  return parsed;
}

function sourceContent(files: SourceFile[], path: string): string {
  return files.find((file) => normalizePath(file.path) === path)?.content ?? "";
}

function nodeRange(input: {
  scan: ScanMeta;
  file: string;
  content: string;
  sourceFile: TsSourceFile;
  node: Node;
  symbol: string;
  reason: string;
}) {
  const start = input.node.getStart();
  const end = input.node.getEnd();
  const startLoc = input.sourceFile.getLineAndColumnAtPos(start);
  const endLoc = input.sourceFile.getLineAndColumnAtPos(end);
  return provOf(
    input.scan,
    input.file,
    startLoc.line,
    endLoc.line,
    input.symbol,
    {
      source: input.content,
      startColumn: startLoc.column,
      endColumn: endLoc.column,
      producer: COMPONENT_PRODUCER,
      producerVersion: COMPONENT_PRODUCER_VERSION,
      reason: input.reason,
    },
  );
}

function makeEdge(input: EdgeInput): GEdge {
  const id = buildEdgeId({
    from: input.from,
    to: input.to,
    type: input.type,
    provenance: input.provenance,
  });
  const status = input.status;
  return {
    id,
    from: input.from,
    to: input.to,
    type: input.type,
    status,
    evidence: input.evidence ?? (status === "unknown" ? "inferred" : "structural"),
    provenance: input.provenance,
    // The universal edge properties the invariants require: a JSX-declared
    // relationship is always direct, and always cites the range it was read from.
    directness: "direct",
    sourceRange: input.provenance,
    targetRange: input.targetRange ?? null,
    evidenceIds: [`ev:${id}`],
    reason: input.reason ?? null,
    candidateTargetIds: input.candidateTargetIds ?? [],
    resolutionPath: input.resolutionPath ?? [
      {
        resolver: input.resolver ?? "react-ast-extractor",
        status:
          status === "structurally-verified" || status === "runtime-verified"
            ? "resolved"
            : status,
        reason: input.reason ?? "Relationship read from parsed React source.",
        targetId: input.to ?? undefined,
        evidenceId: `ev:${id}`,
      },
    ],
    attributes: input.attributes,
    findings: [],
    meta: input.meta ?? {},
  };
}

function functionName(fn: FunctionDeclaration): string | undefined {
  return fn.getName() ?? undefined;
}

function variableName(variable: VariableDeclaration): string {
  return variable.getName();
}

/**
 * The default export of an App Router convention file.
 *
 * Every one of these files already has a node of its own — a page, a layout, a
 * state — and its default export is that thing's implementation rather than a
 * component beside it. Only `page.tsx` was recognised, so a layout arrived twice:
 * once as the ROUTE `Layout for home` and once as the COMPONENT `Root layout`,
 * two rows for one file with the relationships split between them, and nothing on
 * screen to say they were the same thing.
 *
 * Exactly one canonical identity per thing is the rule the whole model rests on,
 * and a reader who checks one of two rows walks away with half the picture and no
 * reason to doubt it.
 */
const CONVENTION_FILE =
  /\/(page|layout|template|default|error|global-error|loading|not-found)\.[cm]?[jt]sx?$/;

function isPageDefaultFunction(file: string, fn: FunctionDeclaration): boolean {
  return CONVENTION_FILE.test(normalizePath(file)) && fn.isDefaultExport();
}

/**
 * The same test for a component written as a variable rather than a function.
 *
 * `exportedNamesForVariable` is not enough on its own. It reads the default
 * export through `getDefaultExportSymbol().getName()`, which returns `"default"`
 * rather than the declaration's name for the `export default Layout;` form — so
 * the commonest way of writing an arrow component slipped through the check
 * entirely. The export assignment is inspected directly instead.
 */
function isConventionDefaultVariable(
  file: string,
  sourceFile: TsSourceFile,
  variable: VariableDeclaration,
): boolean {
  if (!CONVENTION_FILE.test(normalizePath(file))) return false;
  if (exportedNamesForVariable(sourceFile, variable).includes("default")) return true;

  const name = variable.getName();

  // `export default Layout;` — a separate statement referring to the variable.
  return sourceFile
    .getExportAssignments()
    .some((assignment) => assignment.getExpression().getText().trim() === name);
}

function hasJsxReturn(node: Node): boolean {
  return (
    node.getDescendantsOfKind(SyntaxKind.JsxElement).length > 0 ||
    node.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).length > 0 ||
    node.getDescendantsOfKind(SyntaxKind.JsxFragment).length > 0
  );
}

function exportedNamesForFunction(fn: FunctionDeclaration): string[] {
  const names: string[] = [];
  const name = fn.getName();
  if (name && fn.isExported()) {
    names.push(name);
  }
  if (fn.isDefaultExport()) {
    names.push("default");
  }
  return names;
}

function exportedNamesForVariable(sourceFile: TsSourceFile, variable: VariableDeclaration): string[] {
  const names: string[] = [];
  const name = variable.getName();
  const statement = variable.getFirstAncestorByKind(SyntaxKind.VariableStatement);
  if (statement?.isExported()) {
    names.push(name);
  }
  if (sourceFile.getDefaultExportSymbol()?.getName() === name) {
    names.push("default");
  }
  return names;
}

function collectImports(sourceFile: TsSourceFile): ImportRecord[] {
  const imports: ImportRecord[] = [];
  for (const declaration of sourceFile.getImportDeclarations()) {
    const moduleSpecifier = declaration.getModuleSpecifierValue();
    const defaultImport = declaration.getDefaultImport();
    if (defaultImport) {
      imports.push({
        localName: defaultImport.getText(),
        importedName: "default",
        moduleSpecifier,
      });
    }
    const namespaceImport = declaration.getNamespaceImport();
    if (namespaceImport) {
      imports.push({
        localName: namespaceImport.getText(),
        importedName: "*",
        moduleSpecifier,
        namespace: true,
      });
    }
    for (const named of declaration.getNamedImports()) {
      imports.push({
        localName: named.getAliasNode()?.getText() ?? named.getName(),
        importedName: named.getName(),
        moduleSpecifier,
      });
    }
  }
  return imports;
}

/**
 * One resolver per file list, built once.
 *
 * Resolution is called once per import in the repository, and the resolver
 * builds a path set and an alias table at construction. Rebuilding those per
 * call turned a linear pass into a quadratic one on exactly the repositories
 * this is supposed to stay usable on.
 */
const RESOLVERS = new WeakMap<SourceFile[], ModuleResolver>();

function resolverFor(files: SourceFile[]): ModuleResolver {
  const existing = RESOLVERS.get(files);
  if (existing) return existing;

  const created = createModuleResolver(files);
  RESOLVERS.set(files, created);
  return created;
}

/**
 * The file a specifier names, or nothing.
 *
 * This used to handle relative specifiers and refuse everything else, which in a
 * repository that imports through `@/components` meant every component a page
 * renders resolved to nothing — and the page then reported itself as rendering
 * nothing at all, as a fact rather than as an unknown. It now goes through the
 * shared resolver, so aliases declared in `tsconfig.json`, index files and
 * workspace paths all resolve.
 *
 * Still `string | null`, because the callers here only need to know whether
 * there is a file at the other end. The four-way outcome — broken, external,
 * unresolved — is carried by the canonical graph, not by the fact layer.
 */
function resolveModuleSpecifier(
  fromFile: string,
  specifier: string,
  files: SourceFile[],
): string | null {
  const resolved = resolverFor(files).resolveModule(fromFile, specifier);
  return resolved.kind === "RESOLVED" ? resolved.path : null;
}

function collectDefinitionRecords(input: {
  scan: ScanMeta;
  files: SourceFile[];
  parsed: Map<string, TsSourceFile>;
}): DefinitionRecord[] {
  const definitions: DefinitionRecord[] = [];
  for (const [file, sourceFile] of input.parsed) {
    const content = sourceContent(input.files, file);
    const useServer = /^["']use server["']/m.test(content);

    for (const fn of sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) {
      const name = functionName(fn);
      if (!name) {
        continue;
      }
      if (useServer && fn.isExported()) {
        definitions.push({
          node: makeNode({
            type: "server-action",
            label: name,
            provenance: nodeRange({
              scan: input.scan,
              file,
              content,
              sourceFile,
              node: fn,
              symbol: name,
              reason: "Exported function in a use-server file defines a server action.",
            }),
            meta: { path: file },
          }),
          file,
          exportedNames: exportedNamesForFunction(fn),
          isDefault: fn.isDefaultExport(),
        });
        continue;
      }
      if (!isComponentName(name) || !hasJsxReturn(fn) || isPageDefaultFunction(file, fn)) {
        continue;
      }
      definitions.push({
        node: makeNode({
          type: "component-definition",
          label: name,
          provenance: nodeRange({
            scan: input.scan,
            file,
            content,
            sourceFile,
            node: fn,
            symbol: name,
            reason: "React component function declaration with JSX body.",
          }),
          meta: { symbol: name },
        }),
        file,
        exportedNames: exportedNamesForFunction(fn),
        isDefault: fn.isDefaultExport(),
      });
    }

    for (const variable of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const name = variableName(variable);
      const initializer = variable.getInitializer();
      if (!initializer) {
        continue;
      }
      if (useServer && exportedNamesForVariable(sourceFile, variable).length > 0) {
        definitions.push({
          node: makeNode({
            type: "server-action",
            label: name,
            provenance: nodeRange({
              scan: input.scan,
              file,
              content,
              sourceFile,
              node: variable,
              symbol: name,
              reason: "Exported variable in a use-server file defines a server action.",
            }),
            meta: { path: file },
          }),
          file,
          exportedNames: exportedNamesForVariable(sourceFile, variable),
          isDefault: exportedNamesForVariable(sourceFile, variable).includes("default"),
        });
        continue;
      }
      if (!isComponentName(name) || !hasJsxReturn(initializer)) {
        continue;
      }
      // The same rule the function-declaration branch applies, which this branch
      // was missing: the default export of an App Router convention file already
      // has a node of its own. `const Layout = () => …; export default Layout` was
      // therefore still producing a duplicate COMPONENT beside the ROUTE — the
      // arrow-function spelling of a bug fixed for the `function` spelling only,
      // and arrow components are at least as common.
      if (isConventionDefaultVariable(file, sourceFile, variable)) {
        continue;
      }
      definitions.push({
        node: makeNode({
          type: "component-definition",
          label: name,
          provenance: nodeRange({
            scan: input.scan,
            file,
            content,
            sourceFile,
            node: variable,
            symbol: name,
            reason: "React component variable declaration with JSX body.",
          }),
          meta: { symbol: name },
        }),
        file,
        exportedNames: exportedNamesForVariable(sourceFile, variable),
        isDefault: exportedNamesForVariable(sourceFile, variable).includes("default"),
      });
    }
  }
  return definitions;
}

/**
 * What a control says on it, read from the source and never invented.
 *
 * Tried in the order a person would read it: the visible text, then the
 * accessible name, then the placeholder or value. Only a static literal counts —
 * text assembled at run time is not something static analysis can claim, and a
 * half-interpolated string on screen is worse than a tag name.
 */
function controlLabel(
  jsx: JsxOpeningElement | JsxSelfClosingElement,
): string | undefined {
  const element = jsx.getParent();

  if (Node.isJsxElement(element)) {
    const text = element
      .getJsxChildren()
      .filter(Node.isJsxText)
      .map((child) => child.getLiteralText().trim())
      .filter((value) => value.length > 0)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (text.length > 0 && text.length <= 60) return text;
  }

  for (const name of ["aria-label", "placeholder", "value", "name"]) {
    const attribute = jsx.getAttribute(name);
    if (!attribute || !Node.isJsxAttribute(attribute)) continue;

    const initializer = attribute.getInitializer();
    // A string literal only. `aria-label={t("x")}` is not a label this analysis
    // has read; it is a call it cannot evaluate.
    if (!initializer || !Node.isStringLiteral(initializer)) continue;

    const value = initializer.getLiteralText().trim();
    if (value.length > 0 && value.length <= 60) return value;
  }

  return undefined;
}

/**
 * What a form is called, read from the submit control inside it.
 *
 * A form has no text of its own, and its `action` is a function reference rather
 * than a name a person would use. What people call a form is what its button
 * says, so the first submit-shaped control inside it supplies the name. Where
 * there is none, the form stays unnamed rather than being given a synthesised
 * one — an invented name is worse than a generic one.
 */
function formLabel(jsx: JsxOpeningElement | JsxSelfClosingElement): string | undefined {
  const element = jsx.getParent();
  if (!Node.isJsxElement(element)) return undefined;

  const controls = [
    ...element.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ...element.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
  ];

  for (const control of controls) {
    const tag = control.getTagNameNode().getText();
    if (tag !== 'button' && tag !== 'input') continue;

    const label = controlLabel(control);
    if (label !== undefined) return label;
  }

  return undefined;
}

function collectActionNodes(input: {
  scan: ScanMeta;
  files: SourceFile[];
  parsed: Map<string, TsSourceFile>;
  existingIds: Set<string>;
}): { nodes: GNode[]; byFile: Map<string, Map<string, GNode>> } {
  const nodes: GNode[] = [];
  const byFile = new Map<string, Map<string, GNode>>();
  const add = (file: string, name: string, sourceFile: TsSourceFile, content: string, node: Node): void => {
    if (isComponentName(name)) {
      return;
    }
    const action = makeNode({
      type: "action",
      label: name,
      provenance: nodeRange({
        scan: input.scan,
        file,
        content,
        sourceFile,
        node,
        symbol: name,
        reason: "Local function can be used as an interactive handler.",
      }),
      meta: { symbol: name },
    });
    if (input.existingIds.has(action.id)) {
      return;
    }
    input.existingIds.add(action.id);
    nodes.push(action);
    const fileMap = byFile.get(file) ?? new Map<string, GNode>();
    fileMap.set(name, action);
    byFile.set(file, fileMap);
  };

  for (const [file, sourceFile] of input.parsed) {
    const content = sourceContent(input.files, file);

    // Every exported function in a `use server` file is a server action and
    // already has a node of its own. Adding a handler node beside it produced two
    // subjects for one function — `Subscribe` as a component and `Subscribe` as a
    // server action — with the relationships split between them.
    if (/^["']use server["']/m.test(content)) continue;

    for (const fn of sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) {
      const name = fn.getName();
      if (name) {
        add(file, name, sourceFile, content, fn);
      }
    }
    for (const variable of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const initializer = variable.getInitializer();
      if (
        initializer &&
        (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer))
      ) {
        add(file, variable.getName(), sourceFile, content, variable);
      }
    }
  }
  return { nodes, byFile };
}

function buildDefinitionIndexes(records: DefinitionRecord[], files: SourceFile[]) {
  const byFileAndExport = new Map<string, Map<string, DefinitionRecord>>();
  const byFileAndName = new Map<string, Map<string, DefinitionRecord>>();
  for (const record of records) {
    const nameMap = byFileAndName.get(record.file) ?? new Map<string, DefinitionRecord>();
    nameMap.set(record.node.label, record);
    byFileAndName.set(record.file, nameMap);

    const exportMap = byFileAndExport.get(record.file) ?? new Map<string, DefinitionRecord>();
    exportMap.set(record.node.label, record);
    for (const exported of record.exportedNames) {
      exportMap.set(exported, record);
    }
    if (record.isDefault) {
      exportMap.set("default", record);
    }
    byFileAndExport.set(record.file, exportMap);
  }

  return {
    byFileAndName,
    byFileAndExport,
    /**
     * The definition behind an import, following re-exports.
     *
     * A single hop is not enough. A repository that groups its components
     * behind `components/index.ts` — the barrel pattern, which is everywhere —
     * has the page importing from a module that defines nothing. One hop lands
     * on the barrel, finds no definition there, and returns null; the render
     * edge then has no target and the page looks like it renders nothing.
     *
     * So the direct hop is tried first, because it is the common case and
     * cheap, and the re-export chain is followed only when it misses.
     */
    resolveImport(fromFile: string, record: ImportRecord): DefinitionRecord | null {
      const targetFile = resolveModuleSpecifier(fromFile, record.moduleSpecifier, files);
      if (targetFile) {
        const direct = byFileAndExport.get(targetFile)?.get(record.importedName);
        if (direct) return direct;
      }

      const followed = resolverFor(files).resolveExport(
        fromFile,
        record.moduleSpecifier,
        record.importedName,
      );

      if (followed.kind !== "RESOLVED") return null;

      return (
        byFileAndExport.get(followed.path)?.get(followed.exportName) ??
        // A default export renamed on the way out arrives here as `default`,
        // which the export map holds under that key; the name map holds it
        // under the declaration's own name, which is the friendlier label.
        byFileAndName.get(followed.path)?.get(followed.exportName) ??
        null
      );
    },
    resolveNamespace(fromFile: string, record: ImportRecord, member: string): DefinitionRecord | null {
      const targetFile = resolveModuleSpecifier(fromFile, record.moduleSpecifier, files);
      if (targetFile) {
        const direct =
          byFileAndExport.get(targetFile)?.get(member) ?? byFileAndName.get(targetFile)?.get(member);
        if (direct) return direct;
      }

      const followed = resolverFor(files).resolveExport(fromFile, record.moduleSpecifier, member);
      if (followed.kind !== "RESOLVED") return null;

      return (
        byFileAndExport.get(followed.path)?.get(followed.exportName) ??
        byFileAndName.get(followed.path)?.get(followed.exportName) ??
        null
      );
    },
  };
}

function collectLazyImports(input: {
  file: string;
  sourceFile: TsSourceFile;
  files: SourceFile[];
  byFileAndExport: Map<string, Map<string, DefinitionRecord>>;
  byFileAndName: Map<string, Map<string, DefinitionRecord>>;
}): Map<string, DefinitionRecord> {
  const lazy = new Map<string, DefinitionRecord>();
  for (const variable of input.sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const name = variable.getName();
    if (!isComponentName(name)) {
      continue;
    }
    const initializerText = variable.getInitializer()?.getText() ?? "";
    const match = initializerText.match(/\bimport\(\s*["']([^"']+)["']\s*\)/);
    if (!match) {
      continue;
    }
    const targetFile = resolveModuleSpecifier(input.file, match[1], input.files);
    if (!targetFile) {
      continue;
    }
    const target =
      input.byFileAndExport.get(targetFile)?.get("default") ??
      [...(input.byFileAndName.get(targetFile)?.values() ?? [])][0];
    if (target) {
      lazy.set(name, target);
    }
  }
  return lazy;
}

/**
 * The component (or page) that owns a node.
 *
 * Every enclosing function is tried from the inside out, not just the innermost
 * one: an event handler, a `map` callback, or a render prop is a function too,
 * and the element inside it still belongs to the component that declares it.
 * Stopping at the first function ancestor loses everything written inside a
 * callback — including `onClick={() => router.push("/orders")}`, which is exactly
 * where imperative navigation lives.
 */
function closestOwner(input: {
  file: string;
  jsxNode: Node;
  pageByFile: Map<string, GNode>;
  definitionsByFileAndName: Map<string, Map<string, DefinitionRecord>>;
}): GNode | null {
  const definitions = input.definitionsByFileAndName.get(input.file);
  let ancestor: Node | undefined = input.jsxNode.getParent();
  while (ancestor) {
    if (Node.isFunctionDeclaration(ancestor)) {
      const name = ancestor.getName();
      const component = name ? definitions?.get(name)?.node : undefined;
      if (component) {
        return component;
      }
    }
    if (Node.isArrowFunction(ancestor) || Node.isFunctionExpression(ancestor)) {
      // `const Card = () => …` and `const Card = function () { … }` both name the
      // component through the variable the function initializes.
      const parent = ancestor.getParent();
      if (parent && Node.isVariableDeclaration(parent)) {
        const component = definitions?.get(parent.getName())?.node;
        if (component) {
          return component;
        }
      }
    }
    ancestor = ancestor.getParent();
  }
  return input.pageByFile.get(input.file) ?? null;
}

function tagNameOf(element: JsxOpeningElement | JsxSelfClosingElement): string {
  return element.getTagNameNode().getText();
}

function isExternalComponentTag(tagName: string): boolean {
  return COMPONENT_TAG_RE.test(tagName) || /^[A-Z]\w*\./.test(tagName);
}

function instanceMeta(jsxNode: Node): Record<string, string | number | boolean> {
  const meta: Record<string, string | number | boolean> = {};
  const conditional = jsxNode.getFirstAncestor((ancestor) =>
    Node.isConditionalExpression(ancestor) ||
    Node.isIfStatement(ancestor) ||
    Node.isBinaryExpression(ancestor) && /&&|\|\|/.test(ancestor.getOperatorToken().getText()),
  );
  if (conditional) {
    meta.conditional = conditional.getText().slice(0, 120);
  }
  const mapCall = jsxNode.getFirstAncestor((ancestor) => {
    if (!Node.isCallExpression(ancestor)) {
      return false;
    }
    const expression = ancestor.getExpression();
    return Node.isPropertyAccessExpression(expression) && expression.getName() === "map";
  });
  if (mapCall) {
    meta.repetition = mapCall.getText().slice(0, 120);
  }
  return meta;
}

function collectObjectHandlerMap(input: {
  sourceFile: TsSourceFile;
  actionByName: Map<string, GNode>;
}): Record<string, string> {
  const objectHandlers: Record<string, string> = {};
  for (const variable of input.sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const initializer = variable.getInitializerIfKind(SyntaxKind.ObjectLiteralExpression);
    if (!initializer) {
      continue;
    }
    const objectName = variable.getName();
    for (const property of initializer.getProperties()) {
      if (Node.isPropertyAssignment(property)) {
        const name = property.getName();
        const value = property.getInitializer()?.getText();
        if (value && input.actionByName.has(value)) {
          objectHandlers[`${objectName}.${name}`] = input.actionByName.get(value)?.id ?? value;
        }
      }
      if (Node.isShorthandPropertyAssignment(property)) {
        const name = property.getName();
        if (input.actionByName.has(name)) {
          objectHandlers[`${objectName}.${name}`] = input.actionByName.get(name)?.id ?? name;
        }
      }
      if (Node.isMethodDeclaration(property)) {
        objectHandlers[`${objectName}.${property.getName()}`] = property.getName();
      }
    }
  }
  return objectHandlers;
}

function collectDestructuredHandlerMap(input: {
  sourceFile: TsSourceFile;
  objectHandlers: Record<string, string>;
}): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const variable of input.sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const nameNode = variable.getNameNode();
    if (!Node.isObjectBindingPattern(nameNode)) {
      continue;
    }
    const initializer = variable.getInitializer()?.getText();
    if (!initializer) {
      continue;
    }
    for (const element of nameNode.getElements()) {
      const localName = element.getNameNode().getText();
      const propertyName = element.getPropertyNameNode()?.getText() ?? localName;
      const target = input.objectHandlers[`${initializer}.${propertyName}`];
      if (target) {
        aliases[localName] = target;
      }
    }
  }
  return aliases;
}

function objectLiteralHandlerProperties(
  objectLiteral: Node,
  actionByName: Map<string, GNode>,
): Record<string, string> {
  const targets: Record<string, string> = {};
  if (!Node.isObjectLiteralExpression(objectLiteral)) {
    return targets;
  }
  for (const property of objectLiteral.getProperties()) {
    if (Node.isPropertyAssignment(property)) {
      const name = property.getName();
      const value = property.getInitializer()?.getText();
      if (value && actionByName.has(value)) {
        targets[name] = actionByName.get(value)?.id ?? value;
      }
    }
    if (Node.isShorthandPropertyAssignment(property)) {
      const name = property.getName();
      if (actionByName.has(name)) {
        targets[name] = actionByName.get(name)?.id ?? name;
      }
    }
  }
  return targets;
}

function collectHookReturnHandlerMap(input: {
  sourceFile: TsSourceFile;
  actionByName: Map<string, GNode>;
}): Record<string, string> {
  const hookReturns = new Map<string, Record<string, string>>();

  for (const fn of input.sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) {
    const name = fn.getName();
    if (!name || !/^use[A-Z]/.test(name)) {
      continue;
    }
    for (const statement of fn.getDescendantsOfKind(SyntaxKind.ReturnStatement)) {
      const expression = statement.getExpression();
      if (expression) {
        const targets = objectLiteralHandlerProperties(expression, input.actionByName);
        if (Object.keys(targets).length > 0) {
          hookReturns.set(name, targets);
        }
      }
    }
  }

  for (const variable of input.sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const name = variable.getName();
    if (!/^use[A-Z]/.test(name)) {
      continue;
    }
    const initializer = variable.getInitializer();
    if (!initializer) {
      continue;
    }
    for (const objectLiteral of initializer.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)) {
      const targets = objectLiteralHandlerProperties(objectLiteral, input.actionByName);
      if (Object.keys(targets).length > 0) {
        hookReturns.set(name, targets);
        break;
      }
    }
  }

  const aliases: Record<string, string> = {};
  for (const variable of input.sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const nameNode = variable.getNameNode();
    if (!Node.isObjectBindingPattern(nameNode)) {
      continue;
    }
    const initializer = variable.getInitializer();
    if (!initializer || !Node.isCallExpression(initializer)) {
      continue;
    }
    const hookName = initializer.getExpression().getText();
    const returned = hookReturns.get(hookName);
    if (!returned) {
      continue;
    }
    for (const element of nameNode.getElements()) {
      const localName = element.getNameNode().getText();
      const propertyName = element.getPropertyNameNode()?.getText() ?? localName;
      const target = returned[propertyName];
      if (target) {
        aliases[localName] = target;
      }
    }
  }
  return aliases;
}

function getAttributeExpression(attribute: JsxAttribute): string | null {
  const initializer = attribute.getInitializer();
  if (!initializer) {
    return null;
  }
  if (Node.isJsxExpression(initializer)) {
    return initializer.getExpression()?.getText() ?? null;
  }
  return initializer.getText().replace(/^["']|["']$/g, "");
}

function isExternalImport(record: ImportRecord | undefined): boolean {
  return !!record && !record.moduleSpecifier.startsWith(".");
}

function routeForAction(action: string, routes: RouteTarget[]): GNode | null {
  return routes.find((route) => patternMatches(route.pattern, action))?.node ?? null;
}

/**
 * The page a navigation target resolves to. Longest pattern first, so
 * `/orders/new` wins over `/orders/:id` when both could match — which is also
 * how the framework routes it.
 */
function pageForTarget(target: string, pages: RouteTarget[]): GNode | null {
  const matches = pages.filter((page) => patternMatches(page.pattern, target));
  if (matches.length === 0) {
    return null;
  }
  const literalSegments = (pattern: string): number =>
    pattern.split("/").filter((segment) => segment.length > 0 && !segment.startsWith(":")).length;
  return [...matches].sort(
    (a, b) =>
      literalSegments(b.pattern) - literalSegments(a.pattern) ||
      b.pattern.length - a.pattern.length ||
      a.pattern.localeCompare(b.pattern),
  )[0].node;
}

/** The edge type a navigation signal declares. */
function navigationEdgeType(signal: NavigationSignal): GEdge["type"] {
  return signal.kind === "redirect" ? "redirects-to" : "navigates-to";
}

/**
 * Status for a navigation edge.
 *
 * An unresolved navigation target is a *gap in the journey*, not a broken route:
 * a path can be served by middleware, a rewrite, or a host outside the snapshot,
 * none of which the extractor can see. So it resolves to `unknown` with the
 * reason, and the journey graph reports it as an unresolved transition — never
 * as false-red breakage (§5's posture).
 */
function navigationStatus(
  signal: NavigationSignal,
  resolved: boolean,
  rewriteCapable: boolean,
): GEdge["status"] {
  return navigationEdgeStatus({
    targetKind: signal.targetKind,
    rawTarget: signal.rawTarget,
    resolved,
    rewriteCapable,
  });
}

export function extractReactAstFacts(input: ReactAstInput): ReactAstFacts {
  // Decided once for the whole snapshot: whether an unmatched static path is a
  // broken reference or something Procli genuinely cannot follow.
  const rewriteCapable = hasPathRewriteMachinery(input.files);
  const parsed = createSourceFiles(input.files);
  const definitionRecords = collectDefinitionRecords({
    scan: input.scan,
    files: input.files,
    parsed,
  });
  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  const styles: StyleBinding[] = [];
  const seenNodeIds = new Set<string>();
  const pages = input.pages ?? [];
  const stylesheetPaths = stylesheetPathsOf(input.files);
  const parsedStylesheets: ParsedStylesheets =
    input.stylesheets ?? {
      rules: [],
      stylesheets: [],
      rulesByClassName: new Map(),
      rulesByFileAndClassName: new Map(),
    };

  for (const record of definitionRecords) {
    if (!seenNodeIds.has(record.node.id)) {
      seenNodeIds.add(record.node.id);
      nodes.push(record.node);
    }
  }

  const actions = collectActionNodes({
    scan: input.scan,
    files: input.files,
    parsed,
    existingIds: seenNodeIds,
  });
  nodes.push(...actions.nodes);

  const definitionIndexes = buildDefinitionIndexes(definitionRecords, input.files);

  for (const [file, sourceFile] of parsed) {
    const content = sourceContent(input.files, file);
    const imports = collectImports(sourceFile);
    const importedByLocal = new Map(imports.filter((record) => !record.namespace).map((record) => [record.localName, record]));
    const namespaceImports = new Map(imports.filter((record) => record.namespace).map((record) => [record.localName, record]));
    const lazyImports = collectLazyImports({
      file,
      sourceFile,
      files: input.files,
      byFileAndExport: definitionIndexes.byFileAndExport,
      byFileAndName: definitionIndexes.byFileAndName,
    });
    const actionByName = actions.byFile.get(file) ?? new Map<string, GNode>();
    const objectProperties = collectObjectHandlerMap({ sourceFile, actionByName });
    const destructuredAliases = collectDestructuredHandlerMap({ sourceFile, objectHandlers: objectProperties });
    const hookReturnHandlers = collectHookReturnHandlerMap({ sourceFile, actionByName });

    const rangeOf = (node: Node, symbol: string, reason: string) =>
      nodeRange({ scan: input.scan, file, content, sourceFile, node, symbol, reason });

    // --- Styles: which stylesheets this file pulls in, and what it applies. ---
    const stylesheetImports = collectStylesheetImports({
      scan: input.scan,
      file,
      sourceFile,
      stylesheetPaths,
      rangeOf,
    });
    styles.push(
      ...bindingsForStyledTemplates({
        sourceFile,
        blockIdForName: (name) =>
          definitionIndexes.byFileAndName.get(file)?.get(name)?.node.id ?? null,
        rangeOf,
      }),
    );

    /**
     * Records the style applied by one JSX element against a graph element.
     * Called for the owning component (which is what a per-component CSS panel
     * asks about) and again for the element's own node when it has one, so a
     * form or control carries the styles written on it.
     */
    const addStyleBindings = (
      jsx: JsxOpeningElement | JsxSelfClosingElement,
      blockId: string,
    ): void => {
      const classAttribute = jsx.getAttribute("className") ?? jsx.getAttribute("class");
      const styleAttribute = jsx.getAttribute("style");
      if (!Node.isJsxAttribute(classAttribute) && !Node.isJsxAttribute(styleAttribute)) {
        return;
      }
      styles.push(
        ...bindingsForStyleAttributes({
          blockId,
          classAttribute: Node.isJsxAttribute(classAttribute) ? classAttribute : null,
          styleAttribute: Node.isJsxAttribute(styleAttribute) ? styleAttribute : null,
          stylesheetImports,
          parsed: parsedStylesheets,
          rangeOf,
        }),
      );
    };

    const jsxElements: Array<JsxOpeningElement | JsxSelfClosingElement> = [
      ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
      ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ].sort((a, b) => a.getStart() - b.getStart());

    for (const jsx of jsxElements) {
      const tagName = tagNameOf(jsx);
      const owner = closestOwner({
        file,
        jsxNode: jsx,
        pageByFile: input.pageByFile,
        definitionsByFileAndName: definitionIndexes.byFileAndName,
      });
      const range = nodeRange({
        scan: input.scan,
        file,
        content,
        sourceFile,
        node: jsx,
        symbol: `${owner?.label ?? "unknown"}/${tagName}/${jsx.getStart()}`,
        reason: "JSX element instance observed in parsed React source.",
      });

      // The component that renders the element owns its appearance, whether or
      // not the element itself becomes a node.
      if (owner) {
        addStyleBindings(jsx, owner.id);
      }

      if (tagName === "form") {
        // Named after its submit button where it has one, because that is what a
        // person calls the form: "the subscribe form". The label was the bare word
        // `form`, and the canonical naming then built an identity out of the file
        // and a character offset, so a non-coder was shown `Home/form/101` as the
        // name of a thing they are meant to recognise.
        const submitText = formLabel(jsx);

        const formNode = makeNode({
          type: "form",
          label: submitText === undefined ? "form" : `${submitText} form`,
          provenance: range,
          meta: {
            ...instanceMeta(jsx),
            ...(submitText !== undefined ? { formLabel: submitText } : {}),
          },
        });
        if (!seenNodeIds.has(formNode.id)) {
          seenNodeIds.add(formNode.id);
          nodes.push(formNode);
        }
        addStyleBindings(jsx, formNode.id);
        if (owner) {
          edges.push(makeEdge({
            from: owner.id,
            to: formNode.id,
            type: "contains",
            status: "structurally-verified",
            provenance: range,
            targetRange: formNode.provenance,
            reason: "Form is rendered inside its owner JSX tree.",
          }));
          edges.push(makeEdge({
            from: owner.id,
            to: formNode.id,
            type: "renders",
            status: "structurally-verified",
            provenance: range,
            targetRange: formNode.provenance,
            reason: "Form render relationship observed in JSX.",
          }));
        }
        const actionAttr = jsx.getAttribute("action");
        if (Node.isJsxAttribute(actionAttr)) {
          const expression = getAttributeExpression(actionAttr);
          const actionRange = nodeRange({
            scan: input.scan,
            file,
            content,
            sourceFile,
            node: actionAttr,
            symbol: "form.action",
            reason: "Form action attribute declares a submission target.",
          });
          if (expression?.startsWith("/")) {
            const route = routeForAction(expression, input.routes);
            edges.push(makeEdge({
              from: formNode.id,
              to: route?.id ?? null,
              type: "submits-to",
              status: route ? "structurally-verified" : "external",
              provenance: actionRange,
              reason: route ? "Native form action resolves to a local route." : "Native form action is outside the scanned local route table.",
              candidateTargetIds: route ? [route.id] : [],
            }));
          } else if (expression) {
            const imported = importedByLocal.get(expression);
            const target = imported ? definitionIndexes.resolveImport(file, imported)?.node : actionByName.get(expression);
            edges.push(makeEdge({
              from: formNode.id,
              to: target?.id ?? null,
              type: "invokes-server-action",
              status: target ? "structurally-verified" : "unknown",
              provenance: actionRange,
              reason: target ? "Form action resolves to a server action symbol." : "Form action expression could not be resolved to an in-repo server action.",
              candidateTargetIds: target ? [target.id] : [],
            }));
          }
        }
        continue;
      }

      // Case-sensitive, and that is the whole point. In JSX a lowercase tag is an
      // intrinsic HTML element and an uppercase one is a component — not a
      // heuristic, but how JSX is defined. This test used to be
      // case-insensitive, so `<Button />` matched the HTML-control branch, and a
      // `<Button>` with no inline `on*` handler was dropped and never became a
      // component instance at all. `Button`, `Input` and `Select` are among the
      // most common component names there are: a design system's button,
      // rendered on every page in the application, was invisible to the graph.
      if (/^(button|input|select|textarea)$/.test(tagName)) {
        const handlerAttr = jsx.getAttributes().find((attribute) =>
          Node.isJsxAttribute(attribute) && /^on[A-Z]/.test(attribute.getNameNode().getText()),
        );
        const spreads = jsx.getAttributes().filter(Node.isJsxSpreadAttribute);
        const required = jsx.getAttribute("data-manifest-required-handler");
        if (!handlerAttr && spreads.length === 0 && !required) {
          continue;
        }
        const control = makeNode({
          type: "action",
          // What the control says on it, where it says anything. The label was
          // just the tag name, and the canonical naming then built an identity
          // out of the file and a character offset — so a non-coder opening the
          // Routes page was shown `/basket/button/238` as the name of a thing
          // they are supposed to recognise. The text on the button is what they
          // would actually call it.
          label: controlLabel(jsx) ?? tagName,
          provenance: range,
          meta: {
            ...instanceMeta(jsx),
            controlTag: tagName,
            ...(controlLabel(jsx) !== undefined ? { controlText: controlLabel(jsx)! } : {}),
          },
        });
        if (!seenNodeIds.has(control.id)) {
          seenNodeIds.add(control.id);
          nodes.push(control);
        }
        addStyleBindings(jsx, control.id);
        if (owner) {
          edges.push(makeEdge({
            from: owner.id,
            to: control.id,
            type: "contains",
            status: "structurally-verified",
            provenance: range,
            targetRange: control.provenance,
            reason: "Control is rendered inside its owner JSX tree.",
          }));
          edges.push(makeEdge({
            from: owner.id,
            to: control.id,
            type: "renders",
            status: "structurally-verified",
            provenance: range,
            targetRange: control.provenance,
            reason: "Control render relationship observed in JSX.",
          }));
        }
        if (handlerAttr && Node.isJsxAttribute(handlerAttr)) {
          const expression = getAttributeExpression(handlerAttr) ?? "";
          const result = resolveHandler({
            expression,
            localHandlers: [...actionByName.keys()],
            objectProperties,
            destructuredAliases,
            hookReturnHandlers,
          });
          const target = result.target ? actionByName.get(result.target) ?? [...actions.nodes, ...definitionRecords.map((r) => r.node)].find((node) => node.id === result.target) : undefined;
          edges.push(makeEdge({
            from: control.id,
            to: target?.id ?? null,
            type: "handles",
            status: target ? result.status : result.status === "structurally-verified" ? "unknown" : result.status,
            evidence: target ? "structural" : "inferred",
            provenance: nodeRange({
              scan: input.scan,
              file,
              content,
              sourceFile,
              node: handlerAttr,
              symbol: handlerAttr.getNameNode().getText(),
              reason: "Event handler attribute declares a handler relationship.",
            }),
            reason: target ? result.reason : `${result.reason} No in-repo target node was proven.`,
            candidateTargetIds: result.candidateTargets,
            resolutionPath: result.resolutionPath,
          }));
        } else {
          for (const spread of spreads) {
            const expression = spread.getExpression().getText();
            const candidate = objectProperties[`${expression}.onClick`];
            const result = resolveHandler({
              expression: `...${expression}`,
              spreadPropCandidates: candidate ? [candidate] : [],
            });
            edges.push(makeEdge({
              from: control.id,
              to: null,
              type: "handles",
              status: result.status,
              evidence: "inferred",
              provenance: nodeRange({
                scan: input.scan,
                file,
                content,
                sourceFile,
                node: spread,
                symbol: "spread-handler",
                reason: "Spread props may provide an event handler.",
              }),
              reason: result.reason,
              candidateTargetIds: result.candidateTargets,
              resolutionPath: result.resolutionPath,
            }));
          }
          if (spreads.length === 0 && required) {
            edges.push(makeEdge({
              from: control.id,
              to: null,
              type: "handles",
              status: "broken",
              evidence: "structural",
              provenance: nodeRange({
                scan: input.scan,
                file,
                content,
                sourceFile,
                node: required,
                symbol: "required-handler",
                reason: "Required handler marker declares this control must have an effective handler.",
              }),
              reason: "Required interactive control has no direct handler, native form behavior, spread-prop candidate, or server action.",
              resolutionPath: [
                {
                  resolver: "required-handler-completeness",
                  status: "broken",
                  reason: "All applicable handler resolvers were exhausted for an explicitly required control.",
                },
              ],
            }));
          }
        }
        continue;
      }

      if (!isExternalComponentTag(tagName)) {
        continue;
      }

      const [namespaceName, memberName] = tagName.split(".");
      const localDefinition = definitionIndexes.byFileAndName.get(file)?.get(tagName);
      const imported = importedByLocal.get(tagName);
      const namespaceImport = memberName ? namespaceImports.get(namespaceName) : undefined;
      const definition =
        localDefinition ??
        lazyImports.get(tagName) ??
        (imported ? definitionIndexes.resolveImport(file, imported) : null) ??
        (namespaceImport && memberName ? definitionIndexes.resolveNamespace(file, namespaceImport, memberName) : null);
      const externalImport = isExternalImport(imported) || isExternalImport(namespaceImport);

      const instance = makeNode({
        type: "component-instance",
        label: `${tagName} instance`,
        provenance: range,
        meta: {
          ...instanceMeta(jsx),
          definitionId: definition?.node.id ?? "",
        },
      });
      if (!seenNodeIds.has(instance.id)) {
        seenNodeIds.add(instance.id);
        nodes.push(instance);
      }
      addStyleBindings(jsx, instance.id);
      if (owner) {
        // The tag, and where it came from, on the edge itself. An instance whose
        // definition is outside the snapshot — `<Link>` from `next/link` is the
        // universal case — never becomes a canonical subject, so the edge
        // pointing at it arrives unresolved. Carrying the tag name and the
        // package lets the interface say "renders Link, from next/link, which is
        // outside what was analysed" instead of showing an unexplained unknown
        // with a machine-written instance label where a destination belongs.
        const instanceEdgeMeta: Record<string, string | number | boolean> = {
          ...instanceMeta(jsx),
          componentTag: tagName,
          ...(imported?.moduleSpecifier !== undefined
            ? { importedFrom: imported.moduleSpecifier }
            : {}),
        };

        // `external` rather than `structurally-verified` where the far end is
        // outside the snapshot: the render is proven, the thing rendered is not
        // something this analysis can describe, and those are different claims.
        const instanceEdgeStatus: GEdge["status"] =
          definition || !externalImport ? "structurally-verified" : "external";

        edges.push(makeEdge({
          from: owner.id,
          to: instance.id,
          type: "contains",
          status: instanceEdgeStatus,
          meta: instanceEdgeMeta,
          provenance: range,
          targetRange: instance.provenance,
          reason: "Component instance is rendered inside its owner JSX tree.",
        }));
        edges.push(makeEdge({
          from: owner.id,
          to: instance.id,
          type: "renders",
          status: instanceEdgeStatus,
          // The guard travels on the edge, not only on the instance node. The
          // canonical mapping reads edge meta, so without it a component rendered
          // inside `{isAdmin && ...}` came through as unconditionally rendered —
          // the graph telling every reader that every visitor sees the admin
          // panel.
          meta: instanceEdgeMeta,
          provenance: range,
          targetRange: instance.provenance,
          reason:
            definition || !externalImport
              ? "Component render relationship observed in JSX."
              : `<${tagName}> is rendered here, and is defined outside the analysed snapshot.`,
        }));
      }
      edges.push(makeEdge({
        from: instance.id,
        to: definition?.node.id ?? null,
        targetRange: definition?.node.provenance ?? null,
        type: "instance-of",
        status: definition ? "structurally-verified" : externalImport ? "external" : imported || namespaceImport ? "unknown" : "external",
        evidence: definition ? "structural" : "inferred",
        provenance: range,
        reason: definition
          ? "JSX tag resolves to a component definition."
          : externalImport
            ? "Imported component target is outside the analyzed repository scope."
            : imported || namespaceImport
            ? "Imported component target could not be resolved inside the scanned snapshot."
            : "Component appears to come from an external or global design-system boundary.",
        candidateTargetIds: definition ? [definition.node.id] : [],
      }));
    }

    // --- Cross-route navigation: links, imperative pushes, redirects. ---
    for (const signal of extractNavigationSignals(sourceFile)) {
      if (signal.targetKind === "non-navigational") {
        continue;
      }
      const source = closestOwner({
        file,
        jsxNode: signal.node,
        pageByFile: input.pageByFile,
        definitionsByFileAndName: definitionIndexes.byFileAndName,
      });
      if (!source) {
        continue;
      }
      const target = signal.target ? pageForTarget(signal.target, pages) : null;
      // A page linking to itself is not a journey step.
      if (target && target.id === source.id) {
        continue;
      }
      const status = navigationStatus(signal, Boolean(target), rewriteCapable);
      const type = navigationEdgeType(signal);
      const provenance = rangeOf(
        signal.node,
        signal.target ?? signal.rawTarget,
        `${signal.trigger} declares a ${signal.kind} target.`,
      );
      edges.push(
        makeEdge({
          from: source.id,
          to: target?.id ?? null,
          type,
          status,
          evidence: target ? "structural" : "inferred",
          provenance,
          targetRange: target?.provenance ?? null,
          reason: target
            ? `${signal.reason} It resolves to the page that serves ${signal.target}.`
            : signal.targetKind === "external"
              ? signal.reason
              : signal.targetKind === "dynamic"
                ? signal.reason
                : rewriteCapable
                  ? `${signal.reason} No page in the snapshot serves that path. This repository has middleware or configured rewrites, either of which could serve it, so the destination cannot be resolved either way.`
                  : `${signal.reason} No page in the snapshot serves that path, and nothing in this repository rewrites paths, so the reference leads nowhere.`,
          candidateTargetIds: target ? [target.id] : [],
          resolver: "navigation-target-resolver",
          meta: {
            navigationKind: signal.kind,
            navigationTrigger: signal.trigger,
            navigationTargetKind: signal.targetKind,
            rawNavigationTarget: signal.rawTarget,
            ...(signal.target ? { navigationTarget: signal.target } : {}),
          },
        }),
      );
    }
  }

  return { nodes, edges, styles };
}
