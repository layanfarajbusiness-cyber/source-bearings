/**
 * Labelled corpus for display-policy decisions.
 *
 * The existing precision corpus (`tests/quality/evaluation/`) covers ten rules
 * and is typed to those ten. Every rule this redesign promotes to the route
 * chart, marks as a buyer consequence, or turns off by default needs evidence,
 * and for most of them no labelled case existed. These are those cases.
 *
 * A case is a small, realistic file plus a claim: this rule should fire here,
 * or this rule should stay quiet here. The claim is written down in
 * `rationale`, because a labelled corpus whose labels are unexplained is just
 * a second opinion with better formatting.
 *
 * Measurement runs one real `runQualityScan` over a project containing every
 * case, which is what makes duplication measurable: the same scan that tells
 * us whether B-012 fired on its own case tells us which *other* rules fired on
 * the same lines.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import type { Finding } from "@procli/quality/findings/finding.types";

export type CaseLabel = "positive" | "negative";

export type LabelledCase = {
  /** Unique; becomes the directory the case's files live in. */
  readonly id: string;
  /** The rule this case is a labelled example for. */
  readonly ruleId: string;
  readonly label: CaseLabel;
  /** Why this is, or is not, a real defect. */
  readonly rationale: string;
  /** Path (relative to the case directory) the rule is expected to fire on. */
  readonly subject: string;
  /** Case-relative path to source. */
  readonly files: Readonly<Record<string, string>>;
};

export type RulePrecision = {
  readonly ruleId: string;
  readonly positives: number;
  readonly negatives: number;
  /** Positive cases where the rule fired on the subject file. */
  readonly truePositives: number;
  /** Negative cases where the rule fired anyway. */
  readonly falsePositives: number;
  /** Positive cases where the rule stayed silent. */
  readonly falseNegatives: number;
  /** TP / (TP + FP); null when the rule never fired at all. */
  readonly precision: number | null;
  /** TP / positives; null when the corpus has no positive case. */
  readonly recall: number | null;
};

export type CoFiring = {
  readonly ruleId: string;
  /** Other rule ids that fired on the same file as this rule, with counts. */
  readonly overlaps: ReadonlyArray<{ ruleId: string; files: number }>;
};

export type CorpusMeasurement = {
  /**
   * Scored over *visible* findings only. A shadowed finding is never shown to
   * anyone, so it cannot be a false positive for a policy that governs
   * display — counting it would condemn rules the noise calibrator has
   * already handled.
   */
  readonly precisionByRule: ReadonlyMap<string, RulePrecision>;
  readonly coFiringByRule: ReadonlyMap<string, CoFiring>;
  /** Every finding the scan produced, visible and shadow. */
  readonly findings: readonly Finding[];
  /** Visible findings only, by normalized file path. */
  readonly rulesFiredByFile: ReadonlyMap<string, ReadonlySet<string>>;
  /** Shadowed findings only, by normalized file path. */
  readonly shadowedRulesByFile: ReadonlyMap<string, ReadonlySet<string>>;
};

const CASE_ROOT = "src/cases";

function caseDir(labelled: LabelledCase): string {
  return `${CASE_ROOT}/${labelled.id}`;
}

/**
 * Writes every case into one project.
 *
 * One project rather than one per case: a single scan is both far faster and
 * the only way to observe co-firing, and rules are file-scoped so cases do not
 * contaminate each other. The two exceptions are project-level rules (missing
 * README, missing tests), which fire once for the whole synthetic project and
 * are never the rule under measurement here.
 */
export function createCorpusProject(cases: readonly LabelledCase[]): string {
  const rootPath = join(tmpdir(), `procli-display-policy-corpus-${process.pid}-${cases.length}`);
  rmSync(rootPath, { recursive: true, force: true });
  mkdirSync(rootPath, { recursive: true });

  writeFileSync(
    join(rootPath, "package.json"),
    JSON.stringify(
      {
        name: "display-policy-corpus",
        private: true,
        scripts: { test: "vitest run" },
        dependencies: { next: "15.0.0", react: "19.0.0", "react-dom": "19.0.0" },
        devDependencies: { typescript: "5.3.3", vitest: "4.1.8" },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(rootPath, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          jsx: "preserve",
          target: "ES2020",
          module: "ESNext",
          moduleResolution: "Bundler",
        },
        include: ["src/**/*"],
      },
      null,
      2,
    ),
  );
  writeFileSync(join(rootPath, "next.config.ts"), "export default {};\n");
  writeFileSync(join(rootPath, "README.md"), "# display policy corpus\n");
  writeFileSync(join(rootPath, ".gitignore"), "node_modules\n.next\ndist\n");
  writeFileSync(join(rootPath, ".prettierrc"), "{}\n");

  for (const labelled of cases) {
    for (const [relativePath, source] of Object.entries(labelled.files)) {
      const filePath = join(rootPath, caseDir(labelled), relativePath);
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, source.replace(/^\n/, ""));
    }
  }

  return rootPath;
}

function normalizePath(value: string, rootPath: string): string {
  const root = rootPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalized = value.replace(/\\/g, "/").replace(/^\.\//, "");
  return normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
}

/** Runs the corpus through a real scan and scores every rule under measurement. */
export async function measureCorpus(cases: readonly LabelledCase[]): Promise<CorpusMeasurement> {
  const rootPath = createCorpusProject(cases);
  const report = await runQualityScan({
    rootPath,
    options: {
      includeRaw: true,
      includeRawFindings: true,
      includeShadow: true,
      includeShadowFindings: true,
      includeHeuristic: true,
      includeExperimental: true,
      mode: "deep",
      failOn: "none",
    },
  });

  const visible = report.findings ?? [];
  const shadowed = report.shadowFindings ?? [];
  const findings = [...visible, ...shadowed];

  const index = (source: readonly Finding[]): Map<string, Set<string>> => {
    const byFile = new Map<string, Set<string>>();
    for (const finding of source) {
      const file = normalizePath(finding.filePath ?? "", rootPath);
      if (!file) {
        continue;
      }
      const existing = byFile.get(file) ?? new Set<string>();
      existing.add(finding.ruleId);
      byFile.set(file, existing);
    }
    return byFile;
  };

  const rulesFiredByFile = index(visible);
  const shadowedRulesByFile = index(shadowed);

  const precisionByRule = new Map<string, RulePrecision>();
  const measuredRules = new Set(cases.map((labelled) => labelled.ruleId));

  for (const ruleId of [...measuredRules].sort()) {
    const ruleCases = cases.filter((labelled) => labelled.ruleId === ruleId);
    let truePositives = 0;
    let falsePositives = 0;
    let falseNegatives = 0;

    for (const labelled of ruleCases) {
      const subjectPath = `${caseDir(labelled)}/${labelled.subject}`;
      const fired = rulesFiredByFile.get(subjectPath)?.has(ruleId) === true;

      if (labelled.label === "positive") {
        if (fired) {
          truePositives += 1;
        } else {
          falseNegatives += 1;
        }
      } else if (fired) {
        falsePositives += 1;
      }
    }

    const positives = ruleCases.filter((labelled) => labelled.label === "positive").length;
    const negatives = ruleCases.length - positives;
    const fired = truePositives + falsePositives;

    precisionByRule.set(ruleId, {
      ruleId,
      positives,
      negatives,
      truePositives,
      falsePositives,
      falseNegatives,
      precision: fired === 0 ? null : truePositives / fired,
      recall: positives === 0 ? null : truePositives / positives,
    });
  }

  const coFiringByRule = new Map<string, CoFiring>();
  for (const ruleId of [...measuredRules].sort()) {
    const counts = new Map<string, number>();
    for (const fired of rulesFiredByFile.values()) {
      if (!fired.has(ruleId)) {
        continue;
      }
      for (const other of fired) {
        if (other !== ruleId) {
          counts.set(other, (counts.get(other) ?? 0) + 1);
        }
      }
    }
    coFiringByRule.set(ruleId, {
      ruleId,
      overlaps: [...counts.entries()]
        .map(([other, files]) => ({ ruleId: other, files }))
        .sort((left, right) => right.files - left.files || left.ruleId.localeCompare(right.ruleId)),
    });
  }

  rmSync(rootPath, { recursive: true, force: true });

  return { precisionByRule, coFiringByRule, findings, rulesFiredByFile, shadowedRulesByFile };
}
