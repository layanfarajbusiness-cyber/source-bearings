import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { buildApiCallerMap } from "./project-model/api-caller-map";
const COMPONENT_TEXT = "component";
const UI_COMPONENT = "ui_component";

const X011_RULE: QualityRule = {
  id: "X-011",
  name: "Client code calls internal API route directly",
  category: "crossFile",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: [COMPONENT_TEXT, UI_COMPONENT, "page", "service"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect: () => [],
  docs: {
    whyItMatters:
      "Direct frontend calls to internal API routes scatter API contracts across UI files and make validation, typing, error handling, and refactoring harder.",
    goodPattern:
      "Call internal API routes through a typed API client or feature-level data access function.",
    badPattern:
      "A client component directly calls fetch('/api/users') instead of using a typed users API client.",
  },
};

export const x011DirectInternalApiFetch: CrossFileDetector = {
  id: X011_RULE.id,
  name: X011_RULE.name,

  detect(context: CrossFileRuleContext): Finding[] {
    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const apiCallerMap = buildApiCallerMap(model.files);
    const fileByPath = new Map(
      model.files.map((file) => [getPath(file), file] as const),
    );

    const findings: Finding[] = [];
    const seen = new Set<string>();

    for (const caller of apiCallerMap.callers) {
      const file = fileByPath.get(caller.callerFilePath);

      if (!file) {
        continue;
      }

      const source = getSource(file);

      if (!isClientOrUiCaller(file, source)) {
        continue;
      }

      const key = `${caller.callerFilePath}:${caller.apiPath}:${caller.routeFilePath}`;

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);

      findings.push(
        createCrossFileFinding({
          rule: X011_RULE,
          filePath: caller.callerFilePath,
          source,
          startLine: caller.line,
          startColumn: caller.column,
          title: "Client code calls internal API route directly",
          problem:
            `File ${caller.callerFilePath} calls internal API route ${caller.apiPath}, which maps to ${caller.routeFilePath}.`,
          evidence: [
            `Caller: ${caller.callerFilePath}`,
            `API path: ${caller.apiPath}`,
            `Matched route file: ${caller.routeFilePath}`,
          ],
          recommendation:
            "Move the fetch call behind a typed feature API client or shared data access function, then call that wrapper from UI/client code.",
          relatedFiles: [caller.routeFilePath],
          tags: ["cross-file", "api-caller-map", "client", "api-route"],
          dedupeParts: [caller.callerFilePath, caller.apiPath, caller.routeFilePath],
        }),
      );
    }

    return findings;
  },
};

function getPath(file: unknown): string {
  const value = file as { relativePath?: unknown; filePath?: unknown };
  return String(value.relativePath ?? value.filePath ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function getSource(file: unknown): string {
  const value = file as { source?: unknown; content?: unknown };
  return typeof value.source === "string"
    ? value.source
    : typeof value.content === "string"
      ? value.content
      : "";
}

function isClientOrUiCaller(file: unknown, source: string): boolean {
  const value = file as {
    isClientFile?: unknown;
    classification?: {
      role?: unknown;
      roles?: unknown;
      runtime?: unknown;
    };
  };

  const role = String(value.classification?.role ?? "");
  const roles = Array.isArray(value.classification?.roles)
    ? value.classification.roles.map(String)
    : [];

  return (
    value.isClientFile === true ||
    value.classification?.runtime === "client" ||
    /^\s*["']use client["'];?/m.test(source) ||
    role === COMPONENT_TEXT ||
    role === UI_COMPONENT ||
    roles.includes(COMPONENT_TEXT) ||
    roles.includes(UI_COMPONENT)
  );
}

export default x011DirectInternalApiFetch;
