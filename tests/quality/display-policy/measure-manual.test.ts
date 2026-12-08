/**
 * Prints the corpus measurement.
 *
 * Not a gate — the gates live in `display-policy-precision.test.ts`. This is
 * the tool used to *make* the policy decisions, kept in the tree so the next
 * person can re-derive them instead of trusting a table.
 *
 * Run: PROCLI_CORPUS_OUT=/path/to/report.txt \
 *        npx vitest run tests/quality/display-policy/measure-manual.test.ts
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { allDisplayPolicyCases, duplicationCases } from "./display-policy-cases";
import { measureCorpus } from "./display-policy-corpus";
import { RULE_FAMILIES } from "@procli/quality/rules/registry/display-policy";

test("print display policy corpus measurement", { timeout: 600_000 }, async () => {
  const measurement = await measureCorpus(allDisplayPolicyCases);

  const lines: string[] = ["", "RULE      POS NEG  TP  FP  FN  PRECISION  RECALL"];
  for (const [ruleId, precision] of [...measurement.precisionByRule].sort()) {
    lines.push(
      [
        ruleId.padEnd(9),
        String(precision.positives).padStart(3),
        String(precision.negatives).padStart(3),
        String(precision.truePositives).padStart(3),
        String(precision.falsePositives).padStart(3),
        String(precision.falseNegatives).padStart(3),
        (precision.precision === null ? "  n/a" : precision.precision.toFixed(2)).padStart(10),
        (precision.recall === null ? " n/a" : precision.recall.toFixed(2)).padStart(7),
      ].join(" "),
    );
  }

  lines.push("", "SHADOWED ON LABELLED SUBJECTS");
  for (const labelled of allDisplayPolicyCases) {
    const subject = `src/cases/${labelled.id}/${labelled.subject}`;
    const shadowed = [...(measurement.shadowedRulesByFile.get(subject) ?? [])].sort();
    if (shadowed.includes(labelled.ruleId)) {
      lines.push(`  ${labelled.id.padEnd(34)} ${labelled.ruleId} shadowed (${labelled.label})`);
    }
  }

  lines.push("", "FAMILY CO-FIRING (visible findings on the family's single-problem case file)");
  for (const labelled of duplicationCases) {
    const subject = `src/cases/${labelled.id}/${labelled.subject}`;
    const fired = [...(measurement.rulesFiredByFile.get(subject) ?? [])].sort();
    const familyName =
      Object.entries(RULE_FAMILIES).find(([, members]) => members.includes(labelled.ruleId))?.[0] ??
      "(none)";
    const members = new Set(RULE_FAMILIES[familyName] ?? []);
    lines.push(
      `${labelled.id.padEnd(34)} family=${familyName}`,
      `    family members fired: ${fired.filter((id) => members.has(id)).join(", ") || "(none)"}`,
      `    other rules fired:    ${fired.filter((id) => !members.has(id)).join(", ") || "(none)"}`,
    );
  }

  const target =
    process.env.PROCLI_CORPUS_OUT ?? join(tmpdir(), "procli-corpus-measurement.txt");
  writeFileSync(target, lines.join("\n"), "utf8");

  // The machine-readable half, which `scripts/quality/generate-rule-catalog.mjs`
  // reads so the catalog's measured columns come from a real scan rather than
  // from a number someone typed. Committed to `docs/` alongside the catalog.
  const precisionByRule: Record<string, unknown> = {};
  for (const [ruleId, precision] of measurement.precisionByRule) {
    precisionByRule[ruleId] = {
      positives: precision.positives,
      negatives: precision.negatives,
      truePositives: precision.truePositives,
      falsePositives: precision.falsePositives,
      falseNegatives: precision.falseNegatives,
      precision: precision.precision,
      recall: precision.recall,
    };
  }

  const familyCoFiring: Record<string, string[]> = {};
  const otherRulesOnSubject: Record<string, string[]> = {};
  for (const labelled of duplicationCases) {
    const subject = `src/cases/${labelled.id}/${labelled.subject}`;
    const fired = [...(measurement.rulesFiredByFile.get(subject) ?? [])].sort();
    const familyName =
      Object.entries(RULE_FAMILIES).find(([, members]) =>
        members.includes(labelled.ruleId),
      )?.[0] ?? labelled.ruleId;
    const members = new Set(RULE_FAMILIES[familyName] ?? []);
    familyCoFiring[familyName] = fired.filter((id) => members.has(id));
    otherRulesOnSubject[familyName] = fired.filter((id) => !members.has(id));
  }

  const jsonTarget =
    process.env.PROCLI_CORPUS_JSON ??
    join(tmpdir(), "procli-corpus-measurement.json");
  writeFileSync(
    jsonTarget,
    `${JSON.stringify(
      {
        generatedFrom: "tests/quality/display-policy/display-policy-cases.ts",
        caseCount: allDisplayPolicyCases.length,
        totalFindings: measurement.findings.length,
        precisionByRule,
        familyCoFiring,
        otherRulesOnSubject,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  expect(measurement.findings.length).toBeGreaterThan(0);
});
