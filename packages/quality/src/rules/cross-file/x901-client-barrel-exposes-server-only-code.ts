import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { ImportGraphNode } from "../../project-model/import-graph";
import { getResolvedImportsForFile } from "../../project-model/import-graph";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { shouldRunFrontendBoundaryRules } from "./project-model/frontend-applicability";

const X901_RULE: QualityRule = {
  id: "X-901",
  name: "Client barrel exposes server-only code",
  category: "crossFile",
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["ui_component", "page", "barrel", "service"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  docs: {
    whyItMatters:
      "A barrel file can accidentally expose server-only modules to client code. This creates client/server boundary drift and can leak server-only dependencies into the browser bundle.",
    goodPattern:
      "Split client-safe exports and server-only exports into separate entry points, or import only the safe module directly.",
    badPattern:
      "A client component imports from an index barrel that re-exports server-only code using next/headers, cookies, fs, server-only, secrets, or process.env.",
  },
  detect: () => [],
};

export const x901ClientBarrelExposesServerOnlyCode: CrossFileDetector = {
  id: X901_RULE.id,
  name: X901_RULE.name,
  detect(context: CrossFileRuleContext): Finding[] {
  if (!shouldRunFrontendBoundaryRules({ files: context.files })) {
    return [];
  }

    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const findings: Finding[] = [];
    const seen = new Set<string>();

    for (const file of model.files) {
      const filePath = filePathOf(file);
      const source = sourceOf(file);

      if (!filePath || !source || !isClientLikeFile(file, source)) {
        continue;
      }

      const directImports = getResolvedImportsForFile(model.graph, filePath);

      for (const directImport of directImports) {
        const barrelPath = directImport.toPath;

        if (!barrelPath) {
          continue;
        }

        const barrelNode = model.graph.nodes.get(barrelPath);

        if (!barrelNode || !isBarrelLikeNode(barrelNode)) {
          continue;
        }

        const reExportTargets = getResolvedImportsForFile(model.graph, barrelPath).filter(
          (edge) => edge.isReExport,
        );

        const serverTarget = reExportTargets.find((targetEdge) => {
          if (!targetEdge.toPath) return false;

          const targetNode = model.graph.nodes.get(targetEdge.toPath);
          const targetFile = findModelFile(model.files, targetEdge.toPath);
          const targetSource = targetFile ? sourceOf(targetFile) : "";

          return isServerOnlyTarget(targetEdge.toPath, targetNode, targetFile, targetSource);
        });

        if (!serverTarget?.toPath) {
          continue;
        }

        const key = `${filePath}:${barrelPath}:${serverTarget.toPath}`;

        if (seen.has(key)) {
          continue;
        }

        seen.add(key);

        findings.push(
          createCrossFileFinding({
            rule: X901_RULE,
            filePath,
            source,
            startLine: directImport.line,
            startColumn: directImport.column,
            title: "Client imports server-only code through barrel",
            problem:
              `Client file imports barrel ${barrelPath}, which re-exports server-only module ${serverTarget.toPath}. This can leak server-only modules into the client bundle.`,
            evidence: [
              `Client file: ${filePath}`,
              `Imported barrel: ${barrelPath}`,
              `Server-only re-export target: ${serverTarget.toPath}`,
              `Import specifier: ${directImport.moduleSpecifier}`,
            ],
            recommendation:
              "Split the barrel into client-safe and server-only entry points, or import only the client-safe module directly.",
            relatedFiles: [barrelPath, serverTarget.toPath],
            tags: ["cross-file", "client-server-boundary", "barrel", "server-only"],
            dedupeParts: [filePath, barrelPath, serverTarget.toPath],
          }),
        );
      }
    }

    return findings;
  },
};

function findModelFile(files: FileContext[], filePath: string): FileContext | undefined {
  return files.find((file) => filePathOf(file) === filePath);
}

function filePathOf(file: FileContext): string {
  return normalizePath(file.relativePath ?? file.filePath);
}

function sourceOf(file: FileContext): string {
  const value = file as FileContext & {
    source?: unknown;
    content?: unknown;
  };

  if (typeof value.source === "string") {
    return value.source;
  }

  if (typeof value.content === "string") {
    return value.content;
  }

  return "";
}

function isClientLikeFile(file: FileContext, source: string): boolean {
  if (file.isClientFile === true) {
    return true;
  }

  return /^\s*["']use client["'];?/m.test(source);
}

function isBarrelLikeNode(node: ImportGraphNode): boolean {
  const filePath = normalizePath(node.filePath);

  return (
    node.isBarrel === true ||
    node.isBarrelFile === true ||
    /(^|\/)index\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(filePath)
  );
}

function isServerOnlyTarget(
  filePath: string,
  node: ImportGraphNode | undefined,
  file: FileContext | undefined,
  source: string,
): boolean {
  const normalizedPath = normalizePath(filePath);

  if (file?.isServerFile === true && file.isClientFile !== true) {
    return true;
  }

  if (node?.runtime === "server") {
    return true;
  }

  return (
    /(^|\/)server(\/|\.|-)/i.test(normalizedPath) ||
    /\bserver-only\b/.test(source) ||
    /\bprocess\.env\b/.test(source) ||
    /\bfrom\s+["']next\/headers["']/.test(source) ||
    /\bfrom\s+["']fs["']/.test(source) ||
    /\bcookies\s*\(/.test(source) ||
    /\bheaders\s*\(/.test(source)
  );
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
