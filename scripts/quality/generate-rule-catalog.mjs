#!/usr/bin/env node
/**
 * Regenerates `docs/quality/rule-catalog.md` from the rule registry and the
 * display-policy module.
 *
 * The catalog is the Part 1 audit: every rule, with every attribute the audit
 * asks for. It is generated rather than written because a 165-row table
 * maintained by hand is a table that is wrong within a month, and because a
 * catalog that disagrees with the code is worse than no catalog.
 *
 * Measured attributes — precision, recall, co-firing — come from the labelled
 * corpus and are read from a JSON file the corpus test writes, so this script
 * stays offline and deterministic. Rules with no corpus coverage say so
 * rather than being given a number.
 *
 * Usage:
 *   pnpm --filter @procli/quality build
 *   PROCLI_CORPUS_JSON=<path> npx vitest run tests/quality/display-policy/measure-manual.test.ts
 *   node scripts/quality/generate-rule-catalog.mjs
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const {
  QUALITY_RULE_DESCRIPTORS,
  RULE_FAMILIES,
  FAMILY_PRIMARY,
  FAMILY_EVIDENCE,
  resolveDisplayPolicy,
  isSecondaryInFamily,
} = require(join(repoRoot, "packages/quality/dist/rules/registry/display-policy.js"));

const measurementPath = join(repoRoot, "docs/quality/rule-corpus-measurement.json");
const measurement = existsSync(measurementPath)
  ? JSON.parse(readFileSync(measurementPath, "utf8"))
  : { precisionByRule: {}, familyCoFiring: {}, generatedFrom: "(not available)" };

const CATEGORY_LABEL = {
  structure: "structure",
  ui: "ui/components",
  state: "state",
  api: "api",
  typescript: "typescript",
  codeQuality: "code quality",
  performance: "performance",
  maintainability: "maintainability",
  testing: "testing",
  configuration: "configuration",
  crossFile: "cross-file",
};

const CATEGORY_ORDER = [
  "structure",
  "ui",
  "state",
  "api",
  "typescript",
  "codeQuality",
  "configuration",
  "crossFile",
  "maintainability",
  "performance",
  "testing",
];

/**
 * The audit's "recommendation" column.
 *
 * Derived from the policy so the recommendation cannot disagree with what the
 * code does. `merge` is the honest word for a family secondary: the rule is
 * kept and still detects, but its finding collapses into the family primary
 * before anything is rendered.
 */
function recommendation(descriptor, policy) {
  if (!policy.defaultEnabled) return "optional (off by default)";
  if (isSecondaryInFamily(descriptor.id)) return `merge into ${policy.ruleFamily} primary`;
  return "keep";
}

/**
 * False-positive risk, stated from what is known rather than guessed.
 *
 * Where the corpus measured the rule, the measurement is the answer. Where it
 * did not, the rule's own declared confidence and maturity are the answer, and
 * the catalog says which of the two it is using.
 */
function falsePositiveRisk(descriptor) {
  const measured = measurement.precisionByRule?.[descriptor.id];
  if (measured && typeof measured.precision === "number") {
    const pct = Math.round(measured.precision * 100);
    return `measured ${pct}% precision (${measured.truePositives}TP/${measured.falsePositives}FP)`;
  }
  if (descriptor.defaultConfidence === "possible") return "high (declared possible)";
  if (descriptor.maturity === "heuristic") return "medium (heuristic, unmeasured)";
  if (descriptor.defaultConfidence === "confirmed") return "low (declared confirmed, unmeasured)";
  return "medium (declared likely, unmeasured)";
}

function detectionApproach(descriptor) {
  const parts = [descriptor.requiresAst ? "AST" : "regex/heuristic"];
  if (descriptor.supportsCrossFile) parts.push("cross-file");
  return parts.join(", ");
}

function yesNo(value) {
  return value ? "yes" : "no";
}

function escapePipes(value) {
  return String(value).replace(/\|/g, "\\|");
}

const rows = [...QUALITY_RULE_DESCRIPTORS].sort((left, right) => {
  const byCategory =
    CATEGORY_ORDER.indexOf(left.category) - CATEGORY_ORDER.indexOf(right.category);
  return byCategory !== 0 ? byCategory : left.id.localeCompare(right.id);
});

const byCategory = new Map();
for (const descriptor of rows) {
  const list = byCategory.get(descriptor.category) ?? [];
  list.push(descriptor);
  byCategory.set(descriptor.category, list);
}

const policies = new Map(
  QUALITY_RULE_DESCRIPTORS.map((descriptor) => [descriptor.id, resolveDisplayPolicy(descriptor)]),
);

function countBy(selector) {
  const counts = new Map();
  for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
    const key = selector(descriptor, policies.get(descriptor.id));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

const lines = [];

lines.push("# Procli Quality rule catalog");
lines.push("");
lines.push("<!--");
lines.push("  GENERATED FILE. DO NOT EDIT BY HAND.");
lines.push("  pnpm --filter @procli/quality build && node scripts/quality/generate-rule-catalog.mjs");
lines.push("-->");
lines.push("");
lines.push(
  "Every rule in the Quality registry, with the attributes the display-policy",
  "audit asks for. Generated from `packages/quality/src/rules/registry/rule-descriptors.ts`",
  "and `packages/quality/src/rules/registry/display-policy.ts`, so it cannot drift from",
  "what the engine actually does.",
);
lines.push("");
lines.push(
  "Measured columns come from the labelled corpus in",
  "`tests/quality/display-policy/`. A rule the corpus does not cover says so",
  "rather than being given a number it has not earned.",
);
lines.push("");

lines.push("## Totals");
lines.push("");
lines.push(`- Rules: **${QUALITY_RULE_DESCRIPTORS.length}**`);
for (const [label, selector] of [
  ["Display tier", (_d, p) => p.displayTier],
  ["Scope", (_d, p) => p.scope],
  ["Declared confidence", (d) => d.defaultConfidence],
  ["Maturity", (d) => d.maturity],
  ["Detection", (d) => (d.requiresAst ? "AST" : "regex/heuristic")],
  ["Auto-fix", (_d, p) => p.autoFixPolicy],
]) {
  const counts = countBy(selector)
    .map(([key, count]) => `${key} ${count}`)
    .join(", ");
  lines.push(`- ${label}: ${counts}`);
}
lines.push(
  `- Buyer-visible: **${
    QUALITY_RULE_DESCRIPTORS.filter((d) => policies.get(d.id).buyerVisible).length
  }**`,
);
lines.push(
  `- Acceptance-blocking: **${
    QUALITY_RULE_DESCRIPTORS.filter((d) => policies.get(d.id).acceptanceBlocking).length
  }** (Procli Audit is authoritative for anything that blocks a release)`,
);
lines.push("");

lines.push("## Rule families");
lines.push("");
lines.push(
  "Rules that detect the same underlying problem. Findings within a family",
  "collapse to the primary before rendering, per element. `co-fired` means two",
  "or more members were observed producing visible findings on the same",
  "single-problem file in the corpus; `declared` means the members read the",
  "same signal but the corpus case did not trip both thresholds, so collapse is",
  "a no-op there rather than a proven deduplication.",
);
lines.push("");
lines.push("| Family | Primary | Members | Evidence | Observed co-firing |");
lines.push("| --- | --- | --- | --- | --- |");
for (const family of Object.keys(RULE_FAMILIES).sort()) {
  const observed = measurement.familyCoFiring?.[family];
  lines.push(
    `| ${family} | ${FAMILY_PRIMARY[family]} | ${RULE_FAMILIES[family].join(", ")} | ${
      FAMILY_EVIDENCE[family]
    } | ${observed?.length ? observed.join(", ") : "—"} |`,
  );
}
lines.push("");

lines.push("## Rules");
lines.push("");

for (const category of CATEGORY_ORDER) {
  const descriptors = byCategory.get(category) ?? [];
  if (descriptors.length === 0) continue;

  lines.push(`### ${CATEGORY_LABEL[category] ?? category} (${descriptors.length})`);
  lines.push("");
  lines.push(
    "| Rule | Name | Impact | Conf. | Maturity | Detection | Scope | Tier | Runtime | Buyer | FP risk | Family | Default | Scores | Auto-fix | Recommendation |",
  );
  lines.push(
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (const descriptor of descriptors) {
    const policy = policies.get(descriptor.id);
    lines.push(
      [
        descriptor.id,
        escapePipes(descriptor.name),
        descriptor.defaultImpact ?? "—",
        descriptor.defaultConfidence,
        descriptor.maturity,
        detectionApproach(descriptor),
        policy.scope,
        policy.displayTier,
        // "Runtime" is the audit's "affects runtime behaviour" column. Chart
        // tier is exactly the set that cleared that bar plus the severity and
        // confidence floors, so the tier is the honest answer.
        policy.displayTier === "chart" ? "yes" : "no",
        yesNo(policy.buyerVisible),
        falsePositiveRisk(descriptor),
        policy.ruleFamily === descriptor.id ? "—" : policy.ruleFamily,
        yesNo(policy.defaultEnabled),
        yesNo(policy.affectsScore),
        policy.autoFixPolicy,
        recommendation(descriptor, policy),
      ]
        .map((cell) => ` ${cell} `)
        .join("|")
        .replace(/^/, "|")
        .replace(/$/, "|"),
    );
  }
  lines.push("");
}

lines.push("## Column meanings");
lines.push("");
lines.push(
  "- **Impact / Conf. / Maturity / Detection** — as the registry declares them.",
  "- **Scope** — where a finding can meaningfully be attributed. `repository`",
  "  rules are project-wide facts with no route attribution at all.",
  "- **Tier** — where findings render. `chart` is drawn on the route flowchart;",
  "  `route-detail` is the route's finding list; `repository-health` is the",
  "  project health view; `off` is detected and reported but not surfaced.",
  "- **Runtime** — whether the finding describes something the running",
  "  application does differently, as opposed to something a maintainer would",
  "  rather read differently. This is the bar for chart visibility.",
  "- **Buyer** — whether a non-engineer is shown the consequence.",
  "- **FP risk** — measured where the corpus covers the rule, declared",
  "  otherwise, and the cell says which.",
  "- **Default / Scores** — whether the rule runs by default and whether it",
  "  moves the engineering health score.",
  "- **Recommendation** — `keep`, `merge into <family> primary` (kept and still",
  "  detecting; its finding collapses into the primary before rendering), or",
  "  `optional (off by default)`.",
);
lines.push("");
lines.push(
  "No rule is acceptance-blocking. Procli Audit remains authoritative for",
  "security findings and for anything that blocks a release; a Quality",
  "observation never holds up an acceptance decision.",
);
lines.push("");
lines.push(
  "Nothing in this catalog removes a rule or deletes a finding. Every rule",
  "still runs, every finding still reaches the JSON report, the technical",
  "views and engine history. `Tier` and `Default` govern attention, not",
  "existence.",
);
lines.push("");

const target = join(repoRoot, "docs/quality/rule-catalog.md");
writeFileSync(target, `${lines.join("\n")}`, "utf8");
console.log(
  `Wrote catalog for ${QUALITY_RULE_DESCRIPTORS.length} rules to ${target}` +
    (measurement.generatedFrom === "(not available)"
      ? " (no corpus measurement found; measured columns fall back to declared risk)"
      : ""),
);
