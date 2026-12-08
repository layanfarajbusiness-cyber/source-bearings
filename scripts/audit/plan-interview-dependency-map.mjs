import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE_ROOTS = [
  "src/core/interview",
  "src/terminal",
  "src/core/behavior",
  "src/core/planner",
  "src/core/generator",
  "src/knowledge",
  "src/types",
];

function walk(dir) {
  const out = [];

  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);

    if (stat.isDirectory()) {
      out.push(...walk(path));
    } else if (path.endsWith(".ts")) {
      out.push(path);
    }
  }

  return out;
}

function read(path) {
  return readFileSync(path, "utf8");
}

function lineNumber(text, index) {
  return text.slice(0, index).split("\n").length;
}

function blockAround(text, index) {
  let start = text.lastIndexOf("{", index);
  if (start < 0) start = index;

  let depth = 0;
  let end = start;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;

    if (depth === 0 && i > start) {
      end = i + 1;
      break;
    }
  }

  return text.slice(start, end);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))].sort();
}

function extractMatches(text, regex, group = 1) {
  return [...text.matchAll(regex)].map((match) => match[group]).filter(Boolean);
}

function sourceReferences(files, value) {
  return files
    .filter((file) => read(file).includes(value))
    .map((file) => file)
    .sort();
}

function classifyExportCoverage(refs) {
  const generatorRefs = refs.filter((file) => file.includes("src/core/generator"));
  const plannerRefs = refs.filter((file) => file.includes("src/core/planner"));
  const interviewRefs = refs.filter((file) => file.includes("src/core/interview"));
  const terminalRefs = refs.filter((file) => file.includes("src/terminal"));

  return {
    interview: interviewRefs.length > 0,
    terminal: terminalRefs.length > 0,
    planner: plannerRefs.length > 0,
    generator: generatorRefs.length > 0,
  };
}

const files = SOURCE_ROOTS.flatMap((root) => walk(root));

const questionFiles = files.filter((file) =>
  file.includes("interview") ||
  file.includes("plan-prompts") ||
  file.includes("terminal")
);

const questions = [];

for (const file of questionFiles) {
  const text = read(file);

  for (const match of text.matchAll(/\bid:\s*["'`]([a-zA-Z0-9_-]+)["'`]/g)) {
    const id = match[1];
    const block = blockAround(text, match.index ?? 0);

    const questionText =
      block.match(/\btext:\s*["'`]([^"'`]+)["'`]/)?.[1] ??
      block.match(/\btitle:\s*["'`]([^"'`]+)["'`]/)?.[1] ??
      block.match(/\blabel:\s*["'`]([^"'`]+)["'`]/)?.[1] ??
      block.match(/\bmessage:\s*["'`]([^"'`]+)["'`]/)?.[1] ??
      "";

    const options = unique([
      ...extractMatches(block, /\bvalue:\s*["'`]([^"'`]+)["'`]/g),
      ...extractMatches(block, /\bkey:\s*["'`]([^"'`]+)["'`]/g),
    ]);

    const dependencyLines = block
      .split("\n")
      .map((line) => line.trim())
      .filter((line) =>
        /\b(depends|showIf|visibleIf|requiredIf|when|condition|next|follow|if\s*\()/i.test(line)
      );

    const refs = sourceReferences(files, id);
    const coverage = classifyExportCoverage(refs);

    questions.push({
      id,
      file,
      line: lineNumber(text, match.index ?? 0),
      questionText,
      options,
      dependencyLines,
      refs,
      coverage,
    });
  }
}

const categories = unique(
  files.flatMap((file) =>
    extractMatches(
      read(file),
      /\b(public_website|marketplace_booking|ai_tool|developer_tool|content_media|internal_tool|saas_dashboard|unknown)\b/g,
      1
    )
  )
);

const primitives = unique(
  files.flatMap((file) =>
    extractMatches(
      read(file),
      /\b(AUTH|INPUT|UPLOAD|STORE|DISPLAY|SEARCH|PROCESS|SCHEDULE|PAYMENT|SHARE|NOTIFY|ADMIN|PERMISSION|FETCH)\b/g,
      1
    )
  )
);

const generatedOutputs = unique(
  files.flatMap((file) =>
    extractMatches(
      read(file),
      /\b(PRODUCT_CONTRACT\.md|config\.json|rules\.json|decisions\.md|README_PLAN\.md)\b/g,
      1
    )
  )
);

const possibleSignals = unique(
  files.flatMap((file) =>
    extractMatches(
      read(file),
      /["'`]([a-z][a-z0-9_-]{2,60})["'`]/g,
      1
    )
  )
).filter((value) =>
  /upload|search|book|booking|payment|checkout|seo|landing|admin|approval|audio|video|image|pdf|draw|story|notification|email|calendar|maps|privacy|terms|cookie|child|children|kids|auth|login|account|dashboard|marketplace|provider|seller|buyer|customer|public|private|internal|offline|ai|openai|stripe|storage|share|comment|review|moderation/i.test(value)
);

let md = "";

md += "# procli plan — Interview Input and Dependency Map\n\n";
md += "This report lists the input surface of `procli plan`: interview questions, possible options, dependencies, categories, primitives, and generated-output coverage.\n\n";

md += "## 1. Product categories detected in source\n\n";
for (const category of categories) md += `- ${category}\n`;

md += "\n## 2. Primitives detected in source\n\n";
for (const primitive of primitives) md += `- ${primitive}\n`;

md += "\n## 3. Generated plan outputs detected in source\n\n";
for (const output of generatedOutputs) md += `- ${output}\n`;

md += "\n## 4. Possible user input signals detected in source\n\n";
for (const signal of possibleSignals) md += `- ${signal}\n`;

md += "\n## 5. Interview questions and dependencies\n\n";

for (const q of questions) {
  md += `### ${q.id}\n\n`;
  md += `- Source: \`${q.file}:${q.line}\`\n`;
  if (q.questionText) md += `- Question text: ${q.questionText}\n`;

  md += `- Referenced in interview layer: ${q.coverage.interview ? "yes" : "no"}\n`;
  md += `- Referenced in planner layer: ${q.coverage.planner ? "yes" : "no"}\n`;
  md += `- Referenced in generator layer: ${q.coverage.generator ? "yes" : "no"}\n`;

  if (q.options.length > 0) {
    md += `\nPossible options/values:\n`;
    for (const option of q.options) md += `- ${option}\n`;
  } else {
    md += `\nPossible options/values:\n- Free text or derived value\n`;
  }

  if (q.dependencyLines.length > 0) {
    md += `\nDependency / conditional logic found:\n`;
    for (const line of q.dependencyLines) md += `- \`${line}\`\n`;
  } else {
    md += `\nDependency / conditional logic found:\n- None detected directly in this question block\n`;
  }

  md += `\nReferenced files:\n`;
  for (const ref of q.refs.slice(0, 12)) md += `- \`${ref}\`\n`;
  if (q.refs.length > 12) md += `- ...and ${q.refs.length - 12} more\n`;

  md += "\n";
}

md += "## 6. Potential export gaps to review\n\n";

for (const q of questions) {
  const isOnlyPrompt =
    (q.coverage.interview || q.coverage.terminal) &&
    !q.coverage.planner &&
    !q.coverage.generator;

  if (isOnlyPrompt) {
    md += `- \`${q.id}\` appears in prompt/interview code but not clearly in planner/generator code. Check whether its answer is exported into generated files for init.\n`;
  }
}

md += "\n## 7. Recommended next design rule\n\n";
md += "Every interview answer should be preserved in at least one of these places:\n\n";
md += "- `PlanningResult.identity`\n";
md += "- `PlanningResult.mvpFeatures`\n";
md += "- `PlanningResult.pages`\n";
md += "- `PlanningResult.dataEntities`\n";
md += "- `PlanningResult.auth`\n";
md += "- `PlanningResult.monetization`\n";
md += "- `PlanningResult.integrations`\n";
md += "- `PlanningResult.risks`\n";
md += "- `.procli/config.json`\n";
md += "- `.procli/rules.json`\n";
md += "- `PRODUCT_CONTRACT.md`\n\n";
md += "For `procli init`, the safest improvement is adding a structured `generationIntent` section to `.procli/config.json`.\n";

writeFileSync("PLAN_INPUT_DEPENDENCY_MAP.md", md);

console.log("Created PLAN_INPUT_DEPENDENCY_MAP.md");
console.log(`Questions found: ${questions.length}`);
console.log(`Categories found: ${categories.length}`);
console.log(`Primitives found: ${primitives.length}`);
console.log(`Possible signals found: ${possibleSignals.length}`);
