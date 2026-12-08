#!/usr/bin/env node
/**
 * Regenerates `packages/quality/src/rules/registry/rule-descriptors.ts` from the live
 * rule registry.
 *
 * The descriptor table exists so that consumers which only need a rule's
 * *metadata* — the display-policy derivation, the route chart, the catalog
 * document — do not have to import 165 detector modules to read six fields off
 * each one. It is generated rather than hand-maintained, and a contract test
 * fails if it drifts from the registry.
 *
 * Usage: pnpm --filter @procli/quality build && node scripts/quality/generate-rule-descriptors.mjs
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const { getDefaultQualityRules } = require(
  join(repoRoot, "packages/quality/dist/rules/registry/default-quality-rules.js"),
);

const rules = [...getDefaultQualityRules()].sort((left, right) => left.id.localeCompare(right.id));

const entries = rules
  .map((rule) => {
    const fields = [
      `    id: ${JSON.stringify(rule.id)},`,
      `    name: ${JSON.stringify(rule.name)},`,
      `    category: ${JSON.stringify(rule.category)},`,
      `    defaultImpact: ${JSON.stringify(rule.defaultImpact ?? null)},`,
      `    defaultScope: ${JSON.stringify(rule.defaultScope ?? null)},`,
      `    defaultConfidence: ${JSON.stringify(rule.defaultConfidence)},`,
      `    maturity: ${JSON.stringify(rule.maturity)},`,
      `    requiresAst: ${rule.requiresAst === true},`,
      `    supportsCrossFile: ${rule.supportsCrossFile === true},`,
    ].join("\n");
    return `  {\n${fields}\n  },`;
  })
  .join("\n");

const contents = `/**
 * Rule metadata, generated from the default rule registry.
 *
 * DO NOT EDIT BY HAND. Run:
 *   npm run build:cli && node scripts/quality/generate-rule-descriptors.mjs
 *
 * Why this exists: the display-policy derivation, the route chart and the rule
 * catalog document all need the same six or seven fields off every rule. Every
 * one of them importing the registry would drag 165 detector modules into read
 * models that never run a detector. This table carries the metadata alone, and
 * \`tests/quality/display-policy/rule-descriptors-contract.test.ts\` fails if it
 * stops matching the registry.
 */
import type { RuleDescriptor } from "./rule-descriptor.types";

export const QUALITY_RULE_DESCRIPTORS: readonly RuleDescriptor[] = [
${entries}
];

const BY_ID: ReadonlyMap<string, RuleDescriptor> = new Map(
  QUALITY_RULE_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor]),
);

/** The descriptor for a rule id, or undefined for an id the registry does not know. */
export function findRuleDescriptor(ruleId: string): RuleDescriptor | undefined {
  return BY_ID.get(ruleId);
}
`;

const target = join(repoRoot, "packages/quality/src/rules/registry/rule-descriptors.ts");
writeFileSync(target, contents, "utf8");
console.log(`Wrote ${rules.length} rule descriptors to ${target}`);
