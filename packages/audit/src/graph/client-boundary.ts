import * as Morph from "ts-morph";
import type { AstProject } from "../ast/ast-project";
import { normalizeProjectPath } from "../ast/ast-project";
import {
  hasUseServerDirective,
  inferAstFileKind,
  isClientFile,
  isServerFile,
} from "../ast/ast-file";
import {
  buildImportGraph,
  getImportsForFile,
  getTransitiveImports,
  getTransitiveImporters,
  type ImportEdge,
  type ImportGraph,
} from "./import-graph";
const SERVICE_ROLE = "service_role";
const CRITICAL_TEXT = "critical";

export type ClientBoundaryRiskKind =
  | "server_module_imported_by_client"
  | "secret_reachable_from_client"
  | "service_role_reachable_from_client"
  | "server_action_imported_by_client"
  | "unknown";

export type ClientBoundaryRisk = {
  kind: ClientBoundaryRiskKind;
  clientEntryPath: string;
  riskyFilePath: string;
  importChain: ImportEdge[];
  severity: "warning" | "high" | "critical";
  confidence: "low" | "medium" | "high";
  reason: string;
};

export type ClientBoundaryAnalysisResult = {
  clientEntryFiles: string[];
  serverOnlyFiles: string[];
  clientReachableFiles: string[];
  risks: ClientBoundaryRisk[];
};

const SECRET_TEXT_PATTERNS = [
  /\bSUPABASE_SERVICE_ROLE_KEY\b/,
  /\bSERVICE_ROLE_KEY\b/,
  /\bSTRIPE_SECRET_KEY\b/,
  /\bOPENAI_API_KEY\b/,
  /\bANTHROPIC_API_KEY\b/,
  /\bGROQ_API_KEY\b/,
  /\bRESEND_API_KEY\b/,
  /\bWEBHOOK_SECRET\b/,
  /\bJWT_SECRET\b/,
  /\bprocess\.env\.[A-Z0-9_]*(SECRET|TOKEN|PRIVATE|SERVICE_ROLE)[A-Z0-9_]*/,
];

const SERVER_ONLY_PATH_PARTS = [
  "/app/api/",
  "/pages/api/",
  "/server/",
  "/lib/server/",
  "/actions",
  ".server.",
];

export function analyzeClientBoundary(
  astProject: AstProject,
  graph: ImportGraph = buildImportGraph(astProject),
): ClientBoundaryAnalysisResult {
  const clientEntryFiles = getClientEntryFiles(astProject);
  const serverOnlyFiles = getServerOnlyFiles(astProject);
  const clientReachableFiles = getClientReachableFiles(astProject, graph);
  const risks = findClientBoundaryRisks(
    astProject,
    graph,
    clientEntryFiles,
    clientReachableFiles,
    serverOnlyFiles,
  );

  return {
    clientEntryFiles,
    serverOnlyFiles,
    clientReachableFiles,
    risks,
  };
}

export function getClientEntryFiles(astProject: AstProject): string[] {
  return astProject.files
    .filter((file) => isClientEntryFile(astProject, file.path))
    .map((file) => file.path)
    .sort();
}

export function getServerOnlyFiles(astProject: AstProject): string[] {
  return astProject.files
    .filter((file) => isServerOnlyFile(astProject, file.path))
    .map((file) => file.path)
    .sort();
}

export function getClientReachableFiles(
  astProject: AstProject,
  graph: ImportGraph = buildImportGraph(astProject),
): string[] {
  const reachable = new Set<string>();

  function walk(currentPath: string): void {
    const normalizedCurrentPath = normalizeProjectPath(currentPath);

    if (reachable.has(normalizedCurrentPath)) {
      return;
    }

    reachable.add(normalizedCurrentPath);

    for (const edge of getImportsForFile(graph, normalizedCurrentPath)) {
      if (!edge.toPath) {
        continue;
      }

      if (isClientTraversalBoundary(astProject, edge.toPath)) {
        continue;
      }

      walk(edge.toPath);
    }
  }

  for (const clientEntry of getClientEntryFiles(astProject)) {
    walk(clientEntry);
  }

  return [...reachable].sort();
}

export function isClientReachable(
  astProject: AstProject,
  filePath: string,
  graph: ImportGraph = buildImportGraph(astProject),
): boolean {
  return getClientReachableFiles(astProject, graph).includes(
    normalizeProjectPath(filePath),
  );
}

export function getClientImportChainsToFile(
  astProject: AstProject,
  graph: ImportGraph,
  targetPath: string,
): ImportEdge[][] {
  const normalizedTargetPath = normalizeProjectPath(targetPath);
  const chains: ImportEdge[][] = [];

  if (isClientTraversalBoundary(astProject, normalizedTargetPath)) {
    return chains;
  }

  for (const clientEntry of getClientEntryFiles(astProject)) {
    const chain = findClientRuntimeImportChain(
      astProject,
      graph,
      clientEntry,
      normalizedTargetPath,
    );

    if (chain) {
      chains.push(chain);
    }
  }

  return chains;
}

export function isClientEntryFile(
  astProject: AstProject,
  filePath: string,
): boolean {
  const file = astProject.fileMap.get(normalizeProjectPath(filePath));

  if (!file) {
    return false;
  }

  return isClientFile(file.sourceFile);
}

export function isServerOnlyFile(
  astProject: AstProject,
  filePath: string,
): boolean {
  const file = astProject.fileMap.get(normalizeProjectPath(filePath));

  if (!file) {
    return false;
  }

  const normalizedPath = `/${normalizeProjectPath(file.path)}`;
  const kind = inferAstFileKind(file.path, file.sourceFile);

  if (hasUseServerDirective(file.sourceFile)) {
    return true;
  }

  if (isServerFile(file.path, file.sourceFile)) {
    return true;
  }

  if (
    kind === "api_route" ||
    kind === "server_action" ||
    kind === "middleware"
  ) {
    return true;
  }

  return SERVER_ONLY_PATH_PARTS.some((part) => normalizedPath.includes(part));
}

export function fileContainsSecretLikeValue(
  astProject: AstProject,
  filePath: string,
): boolean {
  const file = astProject.fileMap.get(normalizeProjectPath(filePath));

  if (!file) {
    return false;
  }

  return SECRET_TEXT_PATTERNS.some((pattern) => pattern.test(file.content));
}

export const SERVICE_ROLE_ENV_NAMES = new Set([
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
  "SERVICE_ROLE_KEY",
]);

function unwrapServiceRoleExpression(
  expression: Morph.Expression,
): Morph.Expression {
  let current = expression;

  while (
    Morph.Node.isNonNullExpression(current) ||
    Morph.Node.isAsExpression(current) ||
    Morph.Node.isParenthesizedExpression(current)
  ) {
    current = current.getExpression();
  }

  return current;
}

function getServiceRoleEnvironmentName(input: Morph.Expression): string | null {
  const expression = unwrapServiceRoleExpression(input);

  if (Morph.Node.isPropertyAccessExpression(expression)) {
    const root = expression.getExpression().getText().replace(/\s+/g, "");

    if (root === "process.env" || root === "import.meta.env") {
      return expression.getName();
    }

    return null;
  }

  if (Morph.Node.isElementAccessExpression(expression)) {
    const root = expression.getExpression().getText().replace(/\s+/g, "");

    if (root !== "process.env" && root !== "import.meta.env") {
      return null;
    }

    const argument = expression.getArgumentExpression();

    if (
      argument &&
      (Morph.Node.isStringLiteral(argument) ||
        Morph.Node.isNoSubstitutionTemplateLiteral(argument))
    ) {
      return argument.getLiteralText();
    }
  }

  return null;
}

type ServiceRoleCredentialOrigin = "service_role" | "safe_public" | "unknown";

function classifyServiceRoleEnvironmentName(
  environmentName: string,
): ServiceRoleCredentialOrigin {
  if (
    SERVICE_ROLE_ENV_NAMES.has(environmentName) ||
    /(?:^|_)(?:SUPABASE_)?SERVICE_ROLE_KEY$/i.test(environmentName)
  ) {
    return SERVICE_ROLE;
  }

  if (
    /(?:^|_)(?:ANON|PUBLISHABLE|PUBLIC)_?KEY$/i.test(environmentName) ||
    /(?:ANON|PUBLISHABLE)/i.test(environmentName)
  ) {
    return "safe_public";
  }

  return "unknown";
}

function resolveServiceRoleCredentialOrigin(
  input: Morph.Expression,
  visitedIdentifiers: Set<string> = new Set(),
): ServiceRoleCredentialOrigin {
  const expression = unwrapServiceRoleExpression(input);
  const environmentName = getServiceRoleEnvironmentName(expression);

  if (environmentName) {
    return classifyServiceRoleEnvironmentName(environmentName);
  }

  if (!Morph.Node.isIdentifier(expression)) {
    return "unknown";
  }

  const identifierName = expression.getText();

  if (visitedIdentifiers.has(identifierName)) {
    return "unknown";
  }

  visitedIdentifiers.add(identifierName);

  const declaration = expression
    .getSourceFile()
    .getVariableDeclaration(identifierName);

  if (declaration) {
    const initializer = declaration.getInitializer();

    if (!initializer || !Morph.Node.isExpression(initializer)) {
      return "unknown";
    }

    return resolveServiceRoleCredentialOrigin(initializer, visitedIdentifiers);
  }

  return /^(?:supabase)?serviceRoleKey$|^service_role_key$/i.test(
    identifierName,
  )
    ? SERVICE_ROLE
    : "unknown";
}

function isServiceRoleArgument(input: Morph.Expression): boolean {
  return resolveServiceRoleCredentialOrigin(input) === SERVICE_ROLE;
}

function getSupabaseCreateClientNames(
  sourceFile: Morph.SourceFile,
): Set<string> {
  const names = new Set<string>();

  for (const declaration of sourceFile.getImportDeclarations()) {
    if (declaration.getModuleSpecifierValue() !== "@supabase/supabase-js") {
      continue;
    }

    for (const namedImport of declaration.getNamedImports()) {
      if (namedImport.getName() !== "createClient") {
        continue;
      }

      names.add(namedImport.getAliasNode()?.getText() ?? namedImport.getName());
    }

    const namespaceImport = declaration.getNamespaceImport();

    if (namespaceImport) {
      names.add(`${namespaceImport.getText()}.createClient`);
    }
  }

  return names;
}

function sourceFileCreatesServiceRoleClient(
  sourceFile: Morph.SourceFile,
): boolean {
  const acceptedCallNames = getSupabaseCreateClientNames(sourceFile);

  if (acceptedCallNames.size === 0) {
    return false;
  }

  const calls = sourceFile.getDescendantsOfKind(
    Morph.SyntaxKind.CallExpression,
  );

  for (const call of calls) {
    if (!acceptedCallNames.has(call.getExpression().getText())) {
      continue;
    }

    const hasServiceRoleArgument = call
      .getArguments()
      .some(
        (argument) =>
          Morph.Node.isExpression(argument) && isServiceRoleArgument(argument),
      );

    if (hasServiceRoleArgument) {
      return true;
    }
  }

  return false;
}

export function fileContainsSupabaseServiceRole(
  astProject: AstProject,
  filePath: string,
): boolean {
  const file = astProject.fileMap.get(normalizeProjectPath(filePath));

  if (!file) {
    return false;
  }

  return sourceFileCreatesServiceRoleClient(file.sourceFile);
}

function findClientBoundaryRisks(
  astProject: AstProject,
  graph: ImportGraph,
  clientEntryFiles: string[],
  clientReachableFiles: string[],
  serverOnlyFiles: string[],
): ClientBoundaryRisk[] {
  const risks: ClientBoundaryRisk[] = [];

  for (const reachablePath of clientReachableFiles) {
    if (clientEntryFiles.includes(reachablePath)) {
      continue;
    }

    const importChains = getClientImportChainsToFile(
      astProject,
      graph,
      reachablePath,
    );
    const firstChain = importChains[0] ?? [];

    if (serverOnlyFiles.includes(reachablePath)) {
      risks.push({
        kind: "server_module_imported_by_client",
        clientEntryPath: firstChain[0]?.fromPath ?? "unknown",
        riskyFilePath: reachablePath,
        importChain: firstChain,
        severity: "high",
        confidence: "high",
        reason:
          "A client-reachable file imports a server-only module. This can accidentally expose server logic, secrets, or privileged clients to the browser bundle.",
      });
    }

    if (fileContainsSupabaseServiceRole(astProject, reachablePath)) {
      risks.push({
        kind: "service_role_reachable_from_client",
        clientEntryPath: firstChain[0]?.fromPath ?? "unknown",
        riskyFilePath: reachablePath,
        importChain: firstChain,
        severity: CRITICAL_TEXT,
        confidence: "high",
        reason:
          "A client-reachable import chain reaches a file containing a Supabase service role key. The service role bypasses Row Level Security and must never be browser-reachable.",
      });

      continue;
    }

    if (fileContainsSecretLikeValue(astProject, reachablePath)) {
      risks.push({
        kind: "secret_reachable_from_client",
        clientEntryPath: firstChain[0]?.fromPath ?? "unknown",
        riskyFilePath: reachablePath,
        importChain: firstChain,
        severity: CRITICAL_TEXT,
        confidence: "high",
        reason:
          "A client-reachable import chain reaches a file containing secret-like environment access. Secrets must remain server-only.",
      });
    }

    const riskyFile = astProject.fileMap.get(reachablePath);

    if (riskyFile && hasUseServerDirective(riskyFile.sourceFile)) {
      risks.push({
        kind: "server_action_imported_by_client",
        clientEntryPath: firstChain[0]?.fromPath ?? "unknown",
        riskyFilePath: reachablePath,
        importChain: firstChain,
        severity: "high",
        confidence: "medium",
        reason:
          "A client-reachable import chain reaches a file marked with 'use server'. Confirm this is an intentional Server Action boundary and not a leaked server helper.",
      });
    }
  }

  return dedupeRisks(risks).sort(compareRisks);
}

function isClientTraversalBoundary(
  astProject: AstProject,
  filePath: string,
): boolean {
  const file = astProject.fileMap.get(normalizeProjectPath(filePath));

  if (!file) {
    return false;
  }

  return (
    inferAstFileKind(file.path, file.sourceFile) === "server_action" ||
    hasUseServerDirective(file.sourceFile)
  );
}

function findClientRuntimeImportChain(
  astProject: AstProject,
  graph: ImportGraph,
  fromPath: string,
  targetPath: string,
): ImportEdge[] | null {
  const normalizedFromPath = normalizeProjectPath(fromPath);
  const normalizedTargetPath = normalizeProjectPath(targetPath);
  const visited = new Set<string>();

  function walk(currentPath: string, chain: ImportEdge[]): ImportEdge[] | null {
    const normalizedCurrentPath = normalizeProjectPath(currentPath);

    if (visited.has(normalizedCurrentPath)) {
      return null;
    }

    visited.add(normalizedCurrentPath);

    for (const edge of getImportsForFile(graph, normalizedCurrentPath)) {
      if (!edge.toPath) {
        continue;
      }

      const nextPath = normalizeProjectPath(edge.toPath);

      if (isClientTraversalBoundary(astProject, nextPath)) {
        continue;
      }

      const nextChain = [...chain, edge];

      if (nextPath === normalizedTargetPath) {
        return nextChain;
      }

      const nested = walk(nextPath, nextChain);

      if (nested) {
        return nested;
      }
    }

    return null;
  }

  return walk(normalizedFromPath, []);
}

function findImportChain(
  graph: ImportGraph,
  fromPath: string,
  targetPath: string,
): ImportEdge[] | null {
  const normalizedFromPath = normalizeProjectPath(fromPath);
  const normalizedTargetPath = normalizeProjectPath(targetPath);

  const visited = new Set<string>();

  function walk(currentPath: string, chain: ImportEdge[]): ImportEdge[] | null {
    if (visited.has(currentPath)) {
      return null;
    }

    visited.add(currentPath);

    const imports = graph.nodes.get(currentPath)?.imports ?? [];

    for (const edge of imports) {
      if (!edge.toPath) {
        continue;
      }

      const nextChain = [...chain, edge];

      if (edge.toPath === normalizedTargetPath) {
        return nextChain;
      }

      const found = walk(edge.toPath, nextChain);

      if (found) {
        return found;
      }
    }

    return null;
  }

  if (normalizedFromPath === normalizedTargetPath) {
    return [];
  }

  return walk(normalizedFromPath, nullToEmptyChain());
}

function nullToEmptyChain(): ImportEdge[] {
  return [];
}

function dedupeRisks(risks: ClientBoundaryRisk[]): ClientBoundaryRisk[] {
  const seen = new Set<string>();
  const deduped: ClientBoundaryRisk[] = [];

  for (const risk of risks) {
    const key = `${risk.kind}:${risk.clientEntryPath}:${risk.riskyFilePath}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(risk);
  }

  return deduped;
}

function compareRisks(a: ClientBoundaryRisk, b: ClientBoundaryRisk): number {
  return (
    severityScore(b.severity) - severityScore(a.severity) ||
    a.clientEntryPath.localeCompare(b.clientEntryPath) ||
    a.riskyFilePath.localeCompare(b.riskyFilePath) ||
    a.kind.localeCompare(b.kind)
  );
}

function severityScore(severity: ClientBoundaryRisk["severity"]): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 3;
    case "high":
      return 2;
    case "warning":
      return 1;
  }
}

export function getClientBoundarySummary(
  result: ClientBoundaryAnalysisResult,
): {
  clientEntryFileCount: number;
  serverOnlyFileCount: number;
  clientReachableFileCount: number;
  riskCount: number;
  criticalRiskCount: number;
  highRiskCount: number;
} {
  return {
    clientEntryFileCount: result.clientEntryFiles.length,
    serverOnlyFileCount: result.serverOnlyFiles.length,
    clientReachableFileCount: result.clientReachableFiles.length,
    riskCount: result.risks.length,
    criticalRiskCount: result.risks.filter(
      (risk) => risk.severity === CRITICAL_TEXT,
    ).length,
    highRiskCount: result.risks.filter((risk) => risk.severity === "high")
      .length,
  };
}

export function explainImportChain(chain: ImportEdge[]): string {
  if (chain.length === 0) {
    return "No import chain available.";
  }

  return chain
    .map((edge, index) => {
      const prefix = index === 0 ? edge.fromPath : "  ↓";
      return `${prefix} imports ${edge.moduleSpecifier}${edge.toPath ? ` -> ${edge.toPath}` : ""}`;
    })
    .join("\n");
}

export function getClientImportersOfFile(
  astProject: AstProject,
  graph: ImportGraph,
  filePath: string,
): string[] {
  const normalizedPath = normalizeProjectPath(filePath);
  const clientEntries = new Set(getClientEntryFiles(astProject));

  return getTransitiveImporters(graph, normalizedPath)
    .filter((edge) => clientEntries.has(edge.fromPath))
    .map((edge) => edge.fromPath)
    .sort();
}
