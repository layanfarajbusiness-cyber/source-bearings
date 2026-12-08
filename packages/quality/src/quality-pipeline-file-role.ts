import type { QualityCommandOptions } from "./command/quality-command-options";
import type { ParsedFileResult } from "./parser/parser-result.types";

const PRODUCTSOURCE_TEXT = "productSource";
const DOCUMENTATION_TEXT = "documentation";
const TESTSOURCE_TEXT = "testSource";
const GENERATED_TEXT = "generated";

export type QualityPipelineFileRole =
  | "productSource"
  | "testSource"
  | "config"
  | "fixture"
  | "generated"
  | "artifact"
  | "documentation"
  | "asset"
  | "unknown";

export function classifyQualityPipelineFileRole(filePath: string): QualityPipelineFileRole {
  const normalizedPath = normalizeQualityPipelinePath(filePath);

  if (isQualityPipelineFixturePath(normalizedPath)) return "fixture";
  if (isQualityPipelineArtifactPath(normalizedPath)) return "artifact";
  if (isQualityPipelineGeneratedPath(normalizedPath)) return GENERATED_TEXT;
  if (isQualityPipelineDocumentationPath(normalizedPath)) return DOCUMENTATION_TEXT;
  if (isQualityPipelineAssetPath(normalizedPath)) return "asset";
  if (isQualityPipelineConfigPath(normalizedPath)) return "config";
  if (isQualityPipelineTestSourcePath(normalizedPath)) return TESTSOURCE_TEXT;
  if (isQualityPipelineProductSourcePath(normalizedPath)) return PRODUCTSOURCE_TEXT;

  return "unknown";
}

export function isEligibleQualityPipelineRole(
  role: QualityPipelineFileRole,
  options: QualityCommandOptions,
): boolean {
  if (role === PRODUCTSOURCE_TEXT) return true;
  if (role === TESTSOURCE_TEXT) return Reflect.get(options, "includeTests") !== false;
  if (role === "config") return true;
  if (role === DOCUMENTATION_TEXT) return true;

  if (role === GENERATED_TEXT) {
    return (
      Reflect.get(options, "includeGenerated") === true ||
      Reflect.get(options, "include-generated") === true
    );
  }

  return false;
}

export function isParsedFileRuleEligible(file: ParsedFileResult): boolean {
  const filePath = String(file.filePath ?? "").toLowerCase();

  if (!filePath) return false;
  if (/\.txt$/i.test(filePath)) return false;
  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|pdf|zip)$/i.test(filePath)) return false;
  if (/(^|\/)dist\//i.test(filePath)) return false;
  if (/(^|\/)build\//i.test(filePath)) return false;
  if (/(^|\/)coverage\//i.test(filePath)) return false;
  if (/(^|\/)node_modules\//i.test(filePath)) return false;

  return true;
}

function normalizeQualityPipelinePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .toLowerCase();
}

function isQualityPipelineFixturePath(filePath: string): boolean {
  return (
    /(^|\/)(fixtures|__fixtures__|test-fixtures|tests\/fixtures|test\/fixtures)(\/|$)/i.test(filePath) ||
    /(^|\/)(adversarial|vulnerable|secure-saas|vulnerable-saas|realistic-saas-vulnerable|realistic-saas-secure)(-|\/|$)/i.test(filePath) ||
    /\bfixture\b/i.test(filePath)
  );
}

function isQualityPipelineArtifactPath(filePath: string): boolean {
  return (
    /(^|\/)(quality-evaluation|coverage|dist|build|out|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|\.vite|\.vercel|\.parcel-cache)(\/|$)/i.test(filePath) ||
    /(^|\/)reports?(\/|$)/i.test(filePath) ||
    /\.(log|tmp|temp|cache)$/i.test(filePath)
  );
}

function isQualityPipelineGeneratedPath(filePath: string): boolean {
  return (
    /(^|\/)(generated|__generated__|gen)(\/|$)/i.test(filePath) ||
    /\.(generated|gen)\.(ts|tsx|js|jsx|json)$/i.test(filePath) ||
    /(^|\/)schema\.generated\./i.test(filePath)
  );
}

function isQualityPipelineDocumentationPath(filePath: string): boolean {
  return (
    /(^|\/)(docs|documentation)(\/|$)/i.test(filePath) ||
    /(^|\/)readme\.(md|mdx|txt)$/i.test(filePath) ||
    /\.(md|mdx|rst|txt|adoc)$/i.test(filePath)
  );
}

function isQualityPipelineAssetPath(filePath: string): boolean {
  return /\.(png|jpg|jpeg|gif|svg|webp|ico|pdf|zip|tar|gz|woff|woff2|ttf|eot|mp4|mp3|wav)$/i.test(filePath);
}

function isQualityPipelineConfigPath(filePath: string): boolean {
  return (
    /(^|\/)(package\.json|tsconfig.*\.json|jsconfig.*\.json|eslint\.config\.|prettier\.config\.|tailwind\.config\.|vite\.config\.|next\.config\.|vitest\.config\.|jest\.config\.|playwright\.config\.|\.gitignore|\.npmrc)$/i.test(filePath) ||
    /(^|\/)\.env\.example$/i.test(filePath)
  );
}

function isQualityPipelineTestSourcePath(filePath: string): boolean {
  return (
    /(^|\/)(__tests__|tests?|specs?)(\/|$)/i.test(filePath) ||
    /\.(test|spec|stories|story)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(filePath)
  );
}

function isQualityPipelineProductSourcePath(filePath: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs|json|css|md|mdx)$/i.test(filePath);
}
