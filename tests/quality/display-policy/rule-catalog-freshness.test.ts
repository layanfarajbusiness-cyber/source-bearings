/**
 * The catalog document has to agree with the code.
 *
 * A generated document nobody regenerates is a document that lies, and this
 * one is the audit of record for 165 rules. This test regenerates the tables
 * in memory and compares, so a policy change that is not reflected in
 * `docs/quality/rule-catalog.md` fails here rather than in a review six weeks
 * later.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  QUALITY_RULE_DESCRIPTORS,
  RULE_FAMILIES,
  FAMILY_PRIMARY,
  displayPolicyForRule,
} from "@procli/quality/rules/registry/display-policy";

const catalogPath = join(process.cwd(), "docs", "quality", "rule-catalog.md");
const catalog = readFileSync(catalogPath, "utf8");

/** The regeneration command, stated once so the failure messages can carry it. */
const REGENERATE =
  "npm run build:cli && node scripts/quality/generate-rule-catalog.mjs";

describe("quality rule catalog", () => {
  it("lists every rule in the registry", () => {
    const missing = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) => !catalog.includes(`| ${descriptor.id} |`),
    ).map((descriptor) => descriptor.id);

    expect(missing, `stale catalog — run: ${REGENERATE}`).toEqual([]);
  });

  it("states each rule's current tier, scope and default", () => {
    const wrong: string[] = [];

    for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
      const policy = displayPolicyForRule(descriptor.id);
      if (!policy) continue;

      const row = catalog
        .split("\n")
        .find((line) => line.startsWith(`| ${descriptor.id} |`));
      if (!row) {
        wrong.push(`${descriptor.id}: no row`);
        continue;
      }

      const cells = row.split("|").map((cell) => cell.trim());
      if (!cells.includes(policy.displayTier)) {
        wrong.push(`${descriptor.id}: tier is ${policy.displayTier}, row says otherwise`);
      }
      if (!cells.includes(policy.scope)) {
        wrong.push(`${descriptor.id}: scope is ${policy.scope}, row says otherwise`);
      }
      if (!cells.includes(policy.autoFixPolicy)) {
        wrong.push(`${descriptor.id}: auto-fix is ${policy.autoFixPolicy}`);
      }
    }

    expect(wrong, `stale catalog — run: ${REGENERATE}`).toEqual([]);
  });

  it("states the current rule families", () => {
    const missing: string[] = [];

    for (const [family, members] of Object.entries(RULE_FAMILIES)) {
      const row = catalog.split("\n").find((line) => line.startsWith(`| ${family} |`));
      if (!row) {
        missing.push(`${family}: no row`);
        continue;
      }
      if (!row.includes(FAMILY_PRIMARY[family])) {
        missing.push(`${family}: primary is ${FAMILY_PRIMARY[family]}`);
      }
      for (const member of members) {
        if (!row.includes(member)) missing.push(`${family}: missing member ${member}`);
      }
    }

    expect(missing, `stale catalog — run: ${REGENERATE}`).toEqual([]);
  });

  it("states the correct rule total", () => {
    expect(
      catalog.includes(`- Rules: **${QUALITY_RULE_DESCRIPTORS.length}**`),
      `stale catalog — run: ${REGENERATE}`,
    ).toBe(true);
  });

  it("records that no Quality rule blocks acceptance", () => {
    // The one claim in the document that must never quietly change.
    expect(catalog).toContain("Acceptance-blocking: **0**");
    expect(catalog).toContain("Procli Audit remains authoritative");
  });

  it("records that nothing is deleted", () => {
    expect(catalog).toContain("govern attention, not");
  });
});
