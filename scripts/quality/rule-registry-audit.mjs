import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const RULES_DIR = path.join(ROOT, "src", "quality", "rules");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".ts")) out.push(full);
  }
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).replaceAll(path.sep, "/");
}

function classifyRuleFile(file) {
  const r = rel(file);
  const base = path.basename(file);
  const parent = path.basename(path.dirname(file));

  const legacyNames = new Set([
    "structure-rules.ts",
    "ui-rules.ts",
    "state-rules.ts",
    "api-rules.ts",
    "typescript-rules.ts",
    "code-quality-rules.ts",
    "performance-rules.ts",
    "maintainability-rules.ts",
    "testing-rules.ts",
    "configuration-rules.ts",
    "cross-file-rules.ts",
  ]);

  if (legacyNames.has(base)) return "legacy-aggregate";
  if (/^[a-z][0-9]{3}-/.test(base)) return `atomic:${parent}`;
  if (base === "index.ts") return `category-index:${parent}`;
  if (base.startsWith("_")) return "internal-helper";
  if (base === "rule-registry.ts" || base === "rule.types.ts" || base === "run-rules.ts" || base === "apply-rule-config.ts") return "engine-core";
  return "other";
}

const files = walk(RULES_DIR);
const idMatches = [];

for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const regexes = [
    /\bid\s*:\s*["']([A-Z]-\d{3})["']/g,
    /\bruleId\s*:\s*["']([A-Z]-\d{3})["']/g,
  ];

  for (const rx of regexes) {
    let m;
    while ((m = rx.exec(text))) {
      idMatches.push({
        id: m[1],
        file: rel(file),
        kind: classifyRuleFile(file),
        line: text.slice(0, m.index).split(/\r?\n/).length,
      });
    }
  }
}

const byId = new Map();
for (const item of idMatches) {
  const arr = byId.get(item.id) ?? [];
  arr.push(item);
  byId.set(item.id, arr);
}

const duplicates = [...byId.entries()]
  .filter(([, items]) => items.length > 1)
  .sort(([a], [b]) => a.localeCompare(b));

const legacyWithIds = idMatches.filter((x) => x.kind === "legacy-aggregate");
const atomicWithIds = idMatches.filter((x) => x.kind.startsWith("atomic:"));

console.log("=== QUALITY RULE REGISTRY AUDIT ===");
console.log(`Files scanned: ${files.length}`);
console.log(`Rule ID mentions found: ${idMatches.length}`);
console.log(`Unique rule IDs found: ${byId.size}`);
console.log(`Legacy aggregate ID mentions: ${legacyWithIds.length}`);
console.log(`Atomic rule ID mentions: ${atomicWithIds.length}`);
console.log(`Duplicate rule IDs: ${duplicates.length}`);

console.log("\n=== FILE CLASSIFICATION ===");
for (const file of files.map(rel).sort()) {
  console.log(`${classifyRuleFile(path.join(ROOT, file))}\t${file}`);
}

console.log("\n=== RULE IDS BY FILE ===");
for (const item of idMatches.sort((a, b) => a.id.localeCompare(b.id) || a.file.localeCompare(b.file))) {
  console.log(`${item.id}\t${item.kind}\t${item.file}:${item.line}`);
}

console.log("\n=== DUPLICATE RULE IDS ===");
if (duplicates.length === 0) {
  console.log("No duplicate rule IDs found.");
} else {
  for (const [id, items] of duplicates) {
    console.log(`\n${id}`);
    for (const item of items) {
      console.log(`  - ${item.kind}\t${item.file}:${item.line}`);
    }
  }
}

console.log("\n=== LEGACY AGGREGATE FILES WITH RULE IDS ===");
if (legacyWithIds.length === 0) {
  console.log("No legacy aggregate rule IDs found.");
} else {
  for (const item of legacyWithIds.sort((a, b) => a.file.localeCompare(b.file) || a.id.localeCompare(b.id))) {
    console.log(`${item.id}\t${item.file}:${item.line}`);
  }
}

if (duplicates.length > 0 || legacyWithIds.length > 0) {
  process.exitCode = 1;
}
