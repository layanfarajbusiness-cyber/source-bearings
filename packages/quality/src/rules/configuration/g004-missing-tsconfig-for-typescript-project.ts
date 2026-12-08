import fs from "node:fs";
import path from "node:path";
import type { ConfigurationDetector } from "./configuration-rule-helpers";
import {
  activeFiles,
  basename,
  createFinding,
  pathOf,
} from "./configuration-rule-helpers";
const TSCONFIG_JSON = "tsconfig.json";

export const g004MissingTsconfigForTypeScriptProject: ConfigurationDetector = {
    id: "G-004",
    name: "Missing tsconfig for TypeScript project",
    detect(context) {
      const files = activeFiles(context);
      if (files.length === 0) return [];

      const hasTsSource = files.some((file) => /\.(ts|tsx)$/i.test(pathOf(file)));
      const hasTsconfig =
        files.some((file) => basename(pathOf(file)) === TSCONFIG_JSON) ||
        hasTsconfigNearScanRoot(context.rootPath);

      if (!hasTsSource || hasTsconfig) return [];

      return [
        createFinding({
          ruleId: "G-004",
          title: "TypeScript project is missing tsconfig.json",
          message:
            "TypeScript source files exist, but tsconfig.json is missing, so compiler behavior is unclear.",
          recommendation:
            "Add tsconfig.json with strict compiler options and project validation settings.",
          filePath: TSCONFIG_JSON,
          source: "",
          token: "tsconfig",
        }),
      ];
    },
  };


function hasTsconfigNearScanRoot(rootPath?: string): boolean {
  const normalizedRoot = String(rootPath ?? "").trim();

  if (!normalizedRoot || normalizedRoot === "repo") {
    return false;
  }

  return collectTsconfigCandidateRoots(normalizedRoot).some((candidateRoot) => {
    try {
      return fs.existsSync(path.join(candidateRoot, TSCONFIG_JSON));
    } catch {
      return false;
    }
  });
}

function collectTsconfigCandidateRoots(rootPath: string): string[] {
  const resolvedRoot = path.resolve(rootPath);
  const candidates = [resolvedRoot];

  let current = resolvedRoot;

  for (let index = 0; index < 5; index += 1) {
    const parent = path.dirname(current);

    if (parent === current) {
      break;
    }

    candidates.push(parent);
    current = parent;
  }

  return [...new Set(candidates)];
}
