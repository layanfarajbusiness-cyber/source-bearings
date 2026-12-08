import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { ImportGraphNode } from "../../project-model/import-graph";
import {
  getResolvedImportsForFile,
} from "../../project-model/import-graph";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { shouldRunFrontendBoundaryRules } from "./project-model/frontend-applicability";

const X006_RULE: QualityRule = {
  id: "X-006",
  name: "Client imports server-only code through barrel",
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
      "Client files must not depend on server-only modules, even indirectly through barrel files. A barrel can accidentally expose server code to the browser bundle.",
    goodPattern:
      "Keep client-safe exports and server-only exports in separate entry points. Import the client-safe module directly when possible.",
    badPattern:
      "A client component imports from an index barrel that re-exports modules using server-only APIs, next/headers, cookies, fs, secrets, or process.env.",
  },
  detect: () => [],
};

export const x006ClientImportsServerOnlyThroughBarrel: CrossFileDetector = {
  id: X006_RULE.id,
  name: X006_RULE.name,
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

        const barrelTargets = getResolvedImportsForFile(model.graph, barrelPath);

        const serverTarget = barrelTargets.find((targetEdge) => {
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
            rule: X006_RULE,
            filePath,
            source,
            startLine: directImport.line,
            startColumn: directImport.column,
            title: "Client component imports server-only module through barrel",
            problem:
              `Client file imports barrel ${barrelPath}, which exposes server-only module ${serverTarget.toPath}. This can leak server dependencies into the browser bundle.`,
            evidence: [
              `Client file: ${filePath}`,
              `Imported barrel: ${barrelPath}`,
              `Server-only target: ${serverTarget.toPath}`,
              `Import specifier: ${directImport.moduleSpecifier}`,
            ],
            recommendation:
              "Split client-safe exports from server-only exports, or import the client-safe module directly.",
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
