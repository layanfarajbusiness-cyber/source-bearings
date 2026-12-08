const CONFIRMED_TEXT_2 = "confirmed";
const POSSIBLE_TEXT_2 = "possible";

const CONFIRMED_TEXT = CONFIRMED_TEXT_2;
const POSSIBLE_TEXT = POSSIBLE_TEXT_2;
const THRESHOLD_35 = 35;
const THRESHOLD_40 = 40;
const THRESHOLD_78 = 78;
const THRESHOLD_80 = 80;
const THRESHOLD_82 = 82;
const THRESHOLD_86 = 86;
const THRESHOLD_88 = 88;
const THRESHOLD_90 = 90;
const THRESHOLD_95 = 95;
const THRESHOLD_100 = 100;

type FileLike = {
  filePath?: string;
  relativePath?: string;
  source?: string;
  content?: string;
};

export type FrameworkName =
  | "next"
  | "react"
  | "vite"
  | "remix"
  | "astro"
  | "sveltekit"
  | "svelte"
  | "nuxt"
  | "vue"
  | "express"
  | "nestjs"
  | "unknown";

export type FrameworkSignal = {
  framework: FrameworkName;
  source: string;
  filePath: string;
  weight: number;
  confidence: "confirmed" | "likely" | "possible";
  reason: string;
  evidence: string;
};

export type FrameworkDetectionSummary = {
  totalSignals: number;
  totalWeight: number;
  byFramework: Record<string, number>;
  topFramework: FrameworkName;
  topFrameworkWeight: number;
};

export type FrameworkDetectionResult = {
  frameworks: FrameworkName[];
  libraries: string[];
  primaryFramework: FrameworkName;
  hasFramework: boolean;
  hasReact: boolean;
  hasNext: boolean;
  signals: FrameworkSignal[];
  summary: FrameworkDetectionSummary;
};

export const FRAMEWORK_DETECTION_PATTERNS = {
  next: [/next\.config\.[cm]?[jt]s$/, /src\/app\/page\.[jt]sx?$/, /src\/pages\/api\/.+\.[jt]sx?$/],
  react: [/\.[jt]sx$/, /src\/components\/.+\.[jt]sx?$/],
  vite: [/vite\.config\.[cm]?[jt]s$/],
  remix: [/app\/routes\/.+\.[jt]sx?$/],
  astro: [/astro\.config\.[cm]?[jt]s$/, /\.astro$/],
  sveltekit: [/svelte\.config\.[cm]?js$/, /src\/routes\/\+page\.svelte$/],
  nuxt: [/nuxt\.config\.[jt]s$/],
  vue: [/\.vue$/],
  express: [/server\.[jt]s$/, /app\.[jt]s$/],
  nestjs: [/\.module\.ts$/, /main\.ts$/],
};

const PRIORITY: Record<string, number> = {
  next: THRESHOLD_100,
  remix: THRESHOLD_95,
  astro: THRESHOLD_90,
  sveltekit: THRESHOLD_88,
  nuxt: THRESHOLD_86,
  vite: THRESHOLD_82,
  nestjs: THRESHOLD_80,
  express: THRESHOLD_78,
  react: THRESHOLD_40,
  vue: THRESHOLD_35,
  svelte: THRESHOLD_35,
  unknown: 0,
};

export function detectFramework(input: FileLike[] | { files?: Record<string, string> | FileLike[] }): FrameworkDetectionResult {
  if (Array.isArray(input)) return detectFrameworkFromFiles(input);
  if (Array.isArray(input.files)) return detectFrameworkFromFiles(input.files);
  const files = Object.entries(input.files ?? {}).map(([filePath, source]) => ({ filePath, relativePath: filePath, source, content: source }));
  return detectFrameworkFromFiles(files);
}

export function detectFrameworkFromFiles(files: FileLike[]): FrameworkDetectionResult {
  const signals: FrameworkSignal[] = [];
  const libraries = new Set<string>();

  for (const file of files) {
    const filePath = normalizePath(file.relativePath ?? file.filePath ?? "");
    const source = file.source ?? file.content ?? "";

    if (filePath.endsWith("package.json")) {
      const pkg = safeJson(source);
      Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }).forEach((dep) => {
        if (dep === "next") signals.push(createFrameworkSignal({ framework: "next", source: "dependency", filePath, weight: 8, confidence: CONFIRMED_TEXT, reason: "next dependency found.", evidence: '"next": "latest"' }));
        if (dep === "react") { libraries.add("react"); signals.push(createFrameworkSignal({ framework: "react", source: "dependency", filePath, weight: 5, confidence: CONFIRMED_TEXT, reason: "react dependency found.", evidence: '"react": "latest"' })); }
        if (dep === "vite" || dep === "@vitejs/plugin-react") signals.push(createFrameworkSignal({ framework: "vite", source: "dependency", filePath, weight: 6, confidence: CONFIRMED_TEXT, reason: "vite dependency found.", evidence: dep }));
        if (dep === "@remix-run/react" || dep === "@remix-run/node") signals.push(createFrameworkSignal({ framework: "remix", source: "dependency", filePath, weight: 8, confidence: CONFIRMED_TEXT, reason: "remix dependency found.", evidence: dep }));
        if (dep === "astro") signals.push(createFrameworkSignal({ framework: "astro", source: "dependency", filePath, weight: 8, confidence: CONFIRMED_TEXT, reason: "astro dependency found.", evidence: dep }));
        if (dep === "@sveltejs/kit") { libraries.add("svelte"); signals.push(createFrameworkSignal({ framework: "sveltekit", source: "dependency", filePath, weight: 8, confidence: CONFIRMED_TEXT, reason: "sveltekit dependency found.", evidence: dep })); }
        if (dep === "svelte") libraries.add("svelte");
        if (dep === "nuxt") { libraries.add("vue"); signals.push(createFrameworkSignal({ framework: "nuxt", source: "dependency", filePath, weight: 8, confidence: CONFIRMED_TEXT, reason: "nuxt dependency found.", evidence: dep })); }
        if (dep === "vue") { libraries.add("vue"); signals.push(createFrameworkSignal({ framework: "vue", source: "dependency", filePath, weight: 5, confidence: CONFIRMED_TEXT, reason: "vue dependency found.", evidence: dep })); }
        if (dep === "express") signals.push(createFrameworkSignal({ framework: "express", source: "dependency", filePath, weight: 7, confidence: CONFIRMED_TEXT, reason: "express dependency found.", evidence: dep }));
        if (dep === "@nestjs/core" || dep === "@nestjs/common") signals.push(createFrameworkSignal({ framework: "nestjs", source: "dependency", filePath, weight: 8, confidence: CONFIRMED_TEXT, reason: "nestjs dependency found.", evidence: dep }));
      });
    }

    for (const [framework, patterns] of Object.entries(FRAMEWORK_DETECTION_PATTERNS)) {
      if (patterns.some((pattern) => pattern.test(filePath))) {
        signals.push(createFrameworkSignal({ framework: framework as FrameworkName, source: "file-path", filePath, weight: 4, confidence: "likely", reason: `${framework} file convention found.`, evidence: filePath }));
      }
    }
  }

  return createFrameworkDetectionResult({
    frameworks: unique(signals.map((signal) => signal.framework).filter((item) => item !== "unknown")),
    libraries: [...libraries],
    signals,
  });
}

export function detectFrameworkFromPackageJson(pkg: Record<string, unknown>): FrameworkDetectionResult {
  return detectFrameworkFromFiles([{ filePath: "package.json", source: JSON.stringify(pkg) }]);
}

export function createFrameworkSignal(input: Partial<FrameworkSignal> & { framework: FrameworkName; source: string; filePath: string }): FrameworkSignal {
  return normalizeFrameworkSignal(input);
}

export function normalizeFrameworkSignal(input: Partial<FrameworkSignal> & { framework: FrameworkName; source: string; filePath: string }): FrameworkSignal {
  return {
    framework: clean(input.framework) as FrameworkName,
    source: clean(input.source),
    filePath: normalizePath(input.filePath),
    weight: Math.max(0, Number(input.weight ?? 0)),
    confidence: normalizeConfidence(input.confidence),
    reason: clean(input.reason),
    evidence: clean(input.evidence),
  };
}

export function createFrameworkDetectionResult(input: Partial<FrameworkDetectionResult>): FrameworkDetectionResult {
  return normalizeFrameworkDetectionResult(input);
}

export function normalizeFrameworkDetectionResult(input: Partial<FrameworkDetectionResult>): FrameworkDetectionResult {
  const signals = (input.signals ?? []).map((signal) => normalizeFrameworkSignal(signal));
  const frameworks = unique((input.frameworks ?? signals.map((signal) => signal.framework)).map((item) => clean(item) as FrameworkName).filter((item) => item && item !== "unknown"));
  const libraries = unique((input.libraries ?? []).map(clean));
  const summary = getFrameworkDetectionSummary(signals);
  const primaryFramework = choosePrimary(frameworks.length ? frameworks : summary.topFramework === "unknown" ? [] : [summary.topFramework]);

  return {
    frameworks,
    libraries,
    primaryFramework,
    hasFramework: frameworks.length > 0,
    hasReact: frameworks.includes("react") || libraries.includes("react"),
    hasNext: frameworks.includes("next"),
    signals,
    summary: {
      ...summary,
      topFramework: primaryFramework,
      topFrameworkWeight: summary.byFramework[primaryFramework] ?? 0,
    },
  };
}

export function getFrameworkDetectionSummary(signals: FrameworkSignal[]): FrameworkDetectionSummary {
  const byFramework: Record<string, number> = {};
  let totalWeight = 0;

  for (const signal of signals.map((item) => normalizeFrameworkSignal(item))) {
    byFramework[signal.framework] = (byFramework[signal.framework] ?? 0) + signal.weight;
    totalWeight += signal.weight;
  }

  const topFramework = choosePrimary(Object.keys(byFramework) as FrameworkName[]);

  return {
    totalSignals: signals.length,
    totalWeight,
    byFramework,
    topFramework,
    topFrameworkWeight: byFramework[topFramework] ?? 0,
  };
}

export function hasDetectedFramework(result: FrameworkDetectionResult, framework: FrameworkName): boolean {
  return result.frameworks.includes(framework);
}

function choosePrimary(frameworks: FrameworkName[]): FrameworkName {
  return frameworks.slice().sort((a, b) => (PRIORITY[b] ?? 0) - (PRIORITY[a] ?? 0))[0] ?? "unknown";
}

function safeJson(source: string): Record<string, unknown> {
  try { return JSON.parse(source || "{}"); } catch { return {}; }
}

function normalizePath(value: string): string {
  return clean(value).replace(/\\/g, "/").replace(/^\.\//, "");
}

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

function unique<T extends string>(items: T[]): T[] {
  return [...new Set(items.filter(Boolean))];
}


function normalizeConfidence(value: unknown): "confirmed" | "likely" | "possible" {
  return value === CONFIRMED_TEXT || value === "likely" || value === POSSIBLE_TEXT
    ? value
    : POSSIBLE_TEXT;
}
