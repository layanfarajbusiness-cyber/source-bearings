import type { ClassifiedFile } from "../types/file-role";
const ENV_CONVENTION_ID = "env_convention";
const CONFIRMED_TEXT = "confirmed";

const SUPABASE_TEXT = "supabase";

export type AuditFrameworkName = "next" | "supabase" | "express" | "nestjs" | "prisma";

export type AuditFrameworkStatus = "confirmed" | "likely" | "absent";

export type AuditFrameworkEvidenceKind =
  | "package_dependency"
  | "config_file"
  | "route_convention"
  | "source_import"
  | "schema_file"
  | "env_convention";

export type AuditFrameworkEvidence = {
  framework: AuditFrameworkName;
  kind: AuditFrameworkEvidenceKind;
  filePath: string;
  weight: number;
  description: string;
};

export type AuditFrameworkProfile = {
  framework: AuditFrameworkName;
  status: AuditFrameworkStatus;
  score: number;
  evidence: AuditFrameworkEvidence[];
  supportedCases: string[];
  limitations: string[];
};

export type AuditFrameworkModel = {
  profiles: Record<AuditFrameworkName, AuditFrameworkProfile>;
  primaryFrameworks: AuditFrameworkName[];
  evidence: AuditFrameworkEvidence[];
};

const FRAMEWORKS: AuditFrameworkName[] = [
  "next",
  SUPABASE_TEXT,
  "express",
  "nestjs",
  "prisma",
];

const SUPPORTED_CASES: Record<AuditFrameworkName, string[]> = {
  next: [
    "App Router route handlers",
    "Pages Router API routes",
    "Server actions",
    "Middleware and parent layout auth evidence",
    "NEXT_PUBLIC environment-variable exposure semantics",
  ],
  supabase: [
    "Browser/public anon key distinction",
    "Service-role key exposure detection",
    "Supabase client import detection",
    "Server-only service-role usage context",
  ],
  express: [
    "Express dependency/import detection",
    "Basic app/router entrypoint recognition",
  ],
  nestjs: [
    "NestJS dependency/import detection",
    "Module/controller file convention recognition",
  ],
  prisma: [
    "Prisma dependency/import detection",
    "schema.prisma and @prisma/client recognition",
  ],
};

const LIMITATIONS: Record<AuditFrameworkName, string[]> = {
  next: [
    "Does not prove runtime middleware matcher behavior beyond static matcher/path evidence.",
    "Does not infer custom deployment rewrites as route protection.",
  ],
  supabase: [
    "Does not assume Row Level Security is enabled unless a detector has explicit evidence.",
    "Does not treat anon keys as service-role keys.",
  ],
  express: [
    "Does not build full Express router middleware order in Phase 6.",
  ],
  nestjs: [
    "Does not resolve decorators into complete guard coverage in Phase 6.",
  ],
  prisma: [
    "Does not parse Prisma schema relations for authorization guarantees in Phase 6.",
  ],
};

export function buildAuditFrameworkModel(files: ClassifiedFile[]): AuditFrameworkModel {
  const evidence = collectFrameworkEvidence(files);
  const profiles = createProfiles(evidence);
  const primaryFrameworks = FRAMEWORKS
    .filter((framework) => profiles[framework].status !== "absent")
    .sort((left, right) => profiles[right].score - profiles[left].score);

  return {
    profiles,
    primaryFrameworks,
    evidence,
  };
}

export function hasAuditFramework(
  model: AuditFrameworkModel,
  framework: AuditFrameworkName,
): boolean {
  return model.profiles[framework].status !== "absent";
}

export function isAuditFrameworkConfirmed(
  model: AuditFrameworkModel,
  framework: AuditFrameworkName,
): boolean {
  return model.profiles[framework].status === CONFIRMED_TEXT;
}

export function getAuditFrameworkEvidence(
  model: AuditFrameworkModel,
  framework: AuditFrameworkName,
): AuditFrameworkEvidence[] {
  return model.profiles[framework].evidence;
}

export function explainAuditFramework(
  model: AuditFrameworkModel,
  framework: AuditFrameworkName,
): string {
  const profile = model.profiles[framework];

  if (profile.status === "absent") {
    return `${framework} framework context was not activated; no sufficient dependency, config, import, or convention evidence was found.`;
  }

  const evidence = profile.evidence
    .slice(0, 4)
    .map((item) => `${item.kind} in ${item.filePath}`)
    .join("; ");

  return `${framework} framework context is ${profile.status} with score ${profile.score}. Evidence: ${evidence}.`;
}

function collectFrameworkEvidence(files: ClassifiedFile[]): AuditFrameworkEvidence[] {
  const evidence: AuditFrameworkEvidence[] = [];

  for (const file of files) {
    const path = normalizePath(file.path);
    const content = file.content;

    evidence.push(...packageEvidence(file, path, content));
    evidence.push(...configEvidence(path));
    evidence.push(...routeConventionEvidence(path));
    evidence.push(...sourceImportEvidence(path, content));
    evidence.push(...schemaEvidence(path));
    evidence.push(...envEvidence(path, content));
  }

  return dedupeEvidence(evidence);
}

function packageEvidence(
  file: ClassifiedFile,
  path: string,
  content: string,
): AuditFrameworkEvidence[] {
  if (file.fileName !== "package.json" && !path.endsWith("/package.json")) {
    return [];
  }

  const packageJson = safeJson(content);
  const dependencies = new Set([
    ...Object.keys(objectValue(packageJson.dependencies)),
    ...Object.keys(objectValue(packageJson.devDependencies)),
    ...Object.keys(objectValue(packageJson.peerDependencies)),
    ...Object.keys(objectValue(packageJson.optionalDependencies)),
  ]);
  const evidence: AuditFrameworkEvidence[] = [];

  addDependencyEvidence(evidence, dependencies, path, "next", ["next"], 8);
  addDependencyEvidence(evidence, dependencies, path, SUPABASE_TEXT, ["@supabase/supabase-js", "@supabase/ssr", "@supabase/auth-helpers-nextjs"], 7);
  addDependencyEvidence(evidence, dependencies, path, "express", ["express"], 7);
  addDependencyEvidence(evidence, dependencies, path, "nestjs", ["@nestjs/core", "@nestjs/common"], 8);
  addDependencyEvidence(evidence, dependencies, path, "prisma", ["prisma", "@prisma/client"], 7);

  return evidence;
}

function addDependencyEvidence(
  evidence: AuditFrameworkEvidence[],
  dependencies: Set<string>,
  filePath: string,
  framework: AuditFrameworkName,
  names: string[],
  weight: number,
): void {
  for (const name of names) {
    if (!dependencies.has(name)) continue;
    evidence.push({
      framework,
      kind: "package_dependency",
      filePath,
      weight,
      description: `package.json dependency ${name}`,
    });
  }
}

function configEvidence(path: string): AuditFrameworkEvidence[] {
  const evidence: AuditFrameworkEvidence[] = [];

  if (/(^|\/)next\.config\.(js|mjs|cjs|ts)$/.test(path)) {
    evidence.push(configSignal("next", path, "Next.js config file"));
  }

  if (/(^|\/)nest-cli\.json$/.test(path)) {
    evidence.push(configSignal("nestjs", path, "NestJS CLI config file"));
  }

  return evidence;
}

function configSignal(
  framework: AuditFrameworkName,
  filePath: string,
  description: string,
): AuditFrameworkEvidence {
  return {
    framework,
    kind: "config_file",
    filePath,
    weight: 6,
    description,
  };
}

function routeConventionEvidence(path: string): AuditFrameworkEvidence[] {
  const evidence: AuditFrameworkEvidence[] = [];

  if (/(^|\/)(src\/)?app\/.*\/(page|layout|route)\.(ts|tsx|js|jsx)$/.test(path)) {
    evidence.push(routeSignal("next", path, "Next.js App Router convention"));
  }

  if (/(^|\/)(src\/)?pages\/api\/.*\.(ts|tsx|js|jsx)$/.test(path)) {
    evidence.push(routeSignal("next", path, "Next.js Pages API convention"));
  }

  if (/(^|\/)src\/.*\.controller\.ts$/.test(path) || /(^|\/)src\/.*\.module\.ts$/.test(path)) {
    evidence.push(routeSignal("nestjs", path, "NestJS controller/module convention"));
  }

  if (/(^|\/)src\/(server|app|index)\.(ts|js)$/.test(path)) {
    evidence.push(routeSignal("express", path, "Node server entrypoint convention"));
  }

  return evidence;
}

function routeSignal(
  framework: AuditFrameworkName,
  filePath: string,
  description: string,
): AuditFrameworkEvidence {
  return {
    framework,
    kind: "route_convention",
    filePath,
    weight: 4,
    description,
  };
}

function sourceImportEvidence(path: string, content: string): AuditFrameworkEvidence[] {
  const evidence: AuditFrameworkEvidence[] = [];

  if (/from\s+["'`]next(?:\/[^"'`]*)?["'`]|require\s*\(\s*["'`]next/.test(content)) {
    evidence.push(importSignal("next", path, "Next.js import"));
  }

  if (/from\s+["'`]@supabase\//.test(content)) {
    evidence.push(importSignal(SUPABASE_TEXT, path, "Supabase import"));
  }

  if (/from\s+["'`]express["'`]|require\s*\(\s*["'`]express["'`]/.test(content)) {
    evidence.push(importSignal("express", path, "Express import"));
  }

  if (/from\s+["'`]@nestjs\/(?:common|core|platform-express)["'`]/.test(content)) {
    evidence.push(importSignal("nestjs", path, "NestJS import"));
  }

  if (/from\s+["'`]@prisma\/client["'`]|new\s+PrismaClient\s*\(/.test(content)) {
    evidence.push(importSignal("prisma", path, "Prisma client import or constructor"));
  }

  return evidence;
}

function importSignal(
  framework: AuditFrameworkName,
  filePath: string,
  description: string,
): AuditFrameworkEvidence {
  return {
    framework,
    kind: "source_import",
    filePath,
    weight: 5,
    description,
  };
}

function schemaEvidence(path: string): AuditFrameworkEvidence[] {
  if (/(^|\/)prisma\/schema\.prisma$/.test(path)) {
    return [{
      framework: "prisma",
      kind: "schema_file",
      filePath: path,
      weight: 7,
      description: "Prisma schema file",
    }];
  }

  return [];
}

function envEvidence(path: string, content: string): AuditFrameworkEvidence[] {
  const evidence: AuditFrameworkEvidence[] = [];

  if (/\.env/.test(path) && /NEXT_PUBLIC_/.test(content)) {
    evidence.push({
      framework: "next",
      kind: ENV_CONVENTION_ID,
      filePath: path,
      weight: 2,
      description: "NEXT_PUBLIC environment variable convention",
    });
  }

  if (/SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY)/.test(content)) {
    evidence.push({
      framework: SUPABASE_TEXT,
      kind: ENV_CONVENTION_ID,
      filePath: path,
      weight: 3,
      description: "Supabase environment variable convention",
    });
  }

  return evidence;
}

function createProfiles(evidence: AuditFrameworkEvidence[]): Record<AuditFrameworkName, AuditFrameworkProfile> {
  const profiles = Object.fromEntries(
    FRAMEWORKS.map((framework) => [
      framework,
      {
        framework,
        status: "absent" as AuditFrameworkStatus,
        score: 0,
        evidence: [] as AuditFrameworkEvidence[],
        supportedCases: SUPPORTED_CASES[framework],
        limitations: LIMITATIONS[framework],
      },
    ]),
  ) as Record<AuditFrameworkName, AuditFrameworkProfile>;

  for (const framework of FRAMEWORKS) {
    const frameworkEvidence = evidence.filter((item) => item.framework === framework);
    const score = frameworkEvidence.reduce((sum, item) => sum + item.weight, 0);
    const distinctKinds = new Set(frameworkEvidence.map((item) => item.kind));
    const hasStrongEvidence = frameworkEvidence.some((item) => item.weight >= 7);

    profiles[framework] = {
      ...profiles[framework],
      score,
      evidence: frameworkEvidence.sort((left, right) => right.weight - left.weight),
      status: score >= 10 || (hasStrongEvidence && distinctKinds.size >= 2)
        ? CONFIRMED_TEXT
        : score >= 5 || distinctKinds.size >= 2
          ? "likely"
          : "absent",
    };
  }

  return profiles;
}

function dedupeEvidence(evidence: AuditFrameworkEvidence[]): AuditFrameworkEvidence[] {
  const seen = new Set<string>();
  const deduped: AuditFrameworkEvidence[] = [];

  for (const item of evidence) {
    const key = [item.framework, item.kind, item.filePath, item.description].join(":");
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  return deduped;
}

function safeJson(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
}
