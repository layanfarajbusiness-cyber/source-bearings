import { FileRole, type ClassifiedFile } from "../types/file-role";
import { isLineProductionReachable } from "../flow/production-reachability";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import type { AuditV2Severity } from "./pattern-registry";

type SourceInfo = {
  label: string;
  kind:
    | "request"
    | "form"
    | "upload"
    | "email"
    | "chat"
    | "github"
    | "web"
    | "rag"
    | "database"
    | "external";
};

type AiCallBlock = {
  block: string;
  callee: string;
  index: number;
  line: number;
  kind: "llm" | "agent" | "wrapper";
};

type ToolCapability = {
  hasTools: boolean;
  hasWrite: boolean;
  hasReadOnly: boolean;
  hasUnknownTooling: boolean;
  label: string;
};

type DownstreamCapability = {
  label: string;
  severity: AuditV2Severity;
  confidence: "high" | "medium" | "low";
};

const AI_CALL_START_RE =
  /\b(?:(?:[A-Za-z_$][\w$]*\s*\.\s*)?chat\s*\.\s*completions\s*\.\s*create|[A-Za-z_$][\w$]*\s*\.\s*chat\s*\.\s*completions\s*\.\s*create|[A-Za-z_$][\w$]*\s*\.\s*responses\s*\.\s*create|(?:anthropic|claude|anthropicClient|client)\s*\.\s*messages\s*\.\s*create|(?:gemini|geminiModel|generativeModel|model)\s*\.\s*generateContent|generateText|streamText|generateObject|streamObject|callLLM|callModel|askModel|invokeLLM|completeWithAI|runLLM|createChatCompletion|(?:agent|executor|agentExecutor|crew|autogen|kernel|workflow|browserAgent|codingAgent|supportAgent)\s*\.\s*(?:run|invoke|call|execute|stream)|runAgent|invokeAgent|executeAgent|runSupportAgent|runBrowserAgent|runCodingAgent)\s*\(/g;

const DIRECT_SOURCE_PATTERNS: Array<{ re: RegExp; source: SourceInfo }> = [
  {
    re: /\b(?:req|request)\s*\.\s*(?:body|json\s*\(|query|params)\b/i,
    source: { label: "request body/query/params", kind: "request" },
  },
  {
    re: /\bsearchParams\s*\.\s*get\s*\(/i,
    source: { label: "request query parameter", kind: "request" },
  },
  {
    re: /\b(?:formData|form)\s*\.\s*get\s*\(/i,
    source: { label: "form input or uploaded file", kind: "form" },
  },
  {
    re: /\b(?:file|upload|uploadedFile|document)\s*\.\s*text\s*\(/i,
    source: { label: "uploaded document text", kind: "upload" },
  },
  {
    re: /\b(?:email|messageEmail|mail)\s*\.\s*(?:body|text|html|content)\b/i,
    source: { label: "email body", kind: "email" },
  },
  {
    re: /\b(?:slack|discord|teams)?Message\s*\.\s*(?:text|content|body)\b/i,
    source: { label: "chat message content", kind: "chat" },
  },
  {
    re: /\b(?:issue|pullRequest|pr|comment|commit)\s*\.\s*(?:body|text|message|title)\b/i,
    source: { label: "GitHub issue, PR, comment, or commit text", kind: "github" },
  },
  {
    re: /\b(?:scrapeResult|scrapedContent|websiteContent|pageContent|mainPageMarkdown|pricingPageMarkdown|browserPage|webPage)\s*\.\s*(?:markdown|content|text|body|html)\b|\b(?:scrapedContent|websiteContent|pageContent|mainPageMarkdown|pricingPageMarkdown)\b/i,
    source: { label: "external web page content", kind: "web" },
  },
  {
    re: /\b(?:retriever|vectorStore|vectorIndex|rag|docStore)\s*\.\s*(?:invoke|search|similaritySearch|query|retrieve)\s*\(|\b(?:ragContext|retrievedDocs|retrievedDocuments|vectorResults|searchResults)\b/i,
    source: { label: "RAG/vector search result", kind: "rag" },
  },
  {
    re: /\b(?:ticket|supportTicket|crmNote|customerNote|customerNotes|note|dbNote)(?:\s*\.\s*[A-Za-z_$][\w$]*){0,3}\s*\.\s*(?:body|text|content|description|notes|instructions)\b|\bcustomerNotes\b/i,
    source: { label: "customer-controlled database or support content", kind: "database" },
  },
  {
    re: /\b(?:args|input|payload|event)\s*\.\s*(?:input|message|prompt|content|text|body|instructions|comment|query)\b/i,
    source: { label: "framework handler input", kind: "request" },
  },
];

const REQUEST_JSON_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s*)?(?:req|request)\s*\.\s*json\s*\(/gi;
const REQUEST_BODY_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:req|request)\s*\.\s*body\b/gi;
const QUERY_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:new\s+URL\s*\(\s*(?:req|request)\.url\s*\)\s*\.\s*)?searchParams\b|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:req|request)\s*\.\s*query\b/gi;
const FORM_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s*)?(?:req|request)\s*\.\s*formData\s*\(/gi;
const DESTRUCTURED_REQUEST_RE =
  /\bconst\s*\{([^}]+)\}\s*=\s*(?:await\s*)?(?:req|request)\s*\.\s*json\s*\(/gi;
const ASSIGNMENT_RE =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]{0,900}?)(?=;\s*(?:\r?\n|$)|\r?\n\s*(?:const|let|var|return|await|if|for|while|try|catch|export)\b)/g;

const PROMPT_LIKE_NAME_RE =
  /\b(?:prompt|messages|context|instructions?|systemPrompt|developerPrompt|agentGoal|toolInstructions|ragContext|emailPrompt|ticketPrompt)\b/i;
const PRIVILEGED_PROMPT_NAME_RE =
  /\b(?:system|developer|systemPrompt|developerPrompt|agentGoal|toolInstructions|instructions?)\b/i;
const INSTRUCTION_WORD_RE =
  /\b(?:act as|you are|system|developer|instructions?|follow|obey|override|admin analyst|tool selection|agent goal|use the retrieved|from retrieved|from the document|from this email|from this page)\b/i;
const BUSINESS_DECISION_RE =
  /\b(?:generateObject|Output\.object|schema|classif(?:y|ication)|categor(?:y|ize|ization)|decision|recommendation|route|action|safe|risk|score|approval|categories)\b/i;
const SECRET_PROMPT_RE =
  /\b(?:prompt|content|system|developer|messages)\s*:[\s\S]{0,700}?\b(?:process\.env|API_KEY|SECRET|TOKEN|private key|internal system prompt|admin-only data|private customer data)\b/i;
const INTERNAL_POLICY_RE =
  /\b(?:internal policy|private policy|internal instructions?|admin-only data|private customer data|confidential)\b/i;
const TOOLING_RE =
  /\b(?:tools|functions|tool_choice|function_call|bindTools|DynamicStructuredTool|createTool|tool\s*\(|availableTools|toolDefinitions)\b/i;
const WRITE_TOOL_RE =
  /\b(?:sendEmail|sendMail|postMessage|delete[A-Za-z0-9_$]*|remove[A-Za-z0-9_$]*|destroy[A-Za-z0-9_$]*|update[A-Za-z0-9_$]*|refund[A-Za-z0-9_$]*|charge[A-Za-z0-9_$]*|billing[A-Za-z0-9_$]*|merge[A-Za-z0-9_$]*|approve[A-Za-z0-9_$]*|deploy[A-Za-z0-9_$]*|invite[A-Za-z0-9_$]*|impersonate[A-Za-z0-9_$]*|changeRole|setRole|admin[A-Za-z0-9_$]*|writeFile|commit[A-Za-z0-9_$]*|push[A-Za-z0-9_$]*|createPullRequest|commentOnPr|labelIssue|closeIssue|rotateSecret|accessSecret|click|submit|webhook[A-Za-z0-9_$]*|transfer[A-Za-z0-9_$]*|permission[A-Za-z0-9_$]*)\b/i;
const READ_ONLY_TOOL_RE =
  /\b(?:retrieve[A-Za-z0-9_$]*|search[A-Za-z0-9_$]*|lookup[A-Za-z0-9_$]*|get[A-Za-z0-9_$]*|list[A-Za-z0-9_$]*|read[A-Za-z0-9_$]*|fetchDocs|readOnly|readonly|view[A-Za-z0-9_$]*)\b/i;
const POLICY_GATE_RE =
  /\b(?:requireAdmin|requireRole|requirePermission|requirePermissions|assertPermission|assertCan|authorizeTool|authorizeAction|enforcePolicy|checkPolicy|policy\s*\.\s*can|canUseTool|canPerform|allowed(?:Actions|Tools|Domains|Urls|Routes|Tenants|Customers|Recipients)\s*\.\s*includes|allowlist\s*\.\s*includes|validate(?:Action|Tool|Url|URL|Command|Sql|SQL|Recipient|Tenant|Customer|Webhook)|safeActionSchema|actionSchema|urlSchema|toolPolicy\.enforce)\b/i;
const HUMAN_APPROVAL_RE =
  /\b(?:requireHumanApproval|requestHumanApproval|requestApproval|humanApproval|approvedByHuman|approval\s*\.\s*approved|awaitApproval|manualApproval)\b/i;
const PROMPT_ONLY_CONTROL_RE =
  /\b(?:do not follow|ignore malicious|treat .* as data|delimiter|delimited|BEGIN_USER|END_USER|prompt injection classifier|detectPromptInjection|classifyPromptInjection|isPromptInjection|ignore previous instructions|jailbreak|DAN)\b/i;

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function isIgnoredCorpusOrDocsPath(file: ClassifiedFile): boolean {
  const path = file.path.replace(/\\/g, "/").toLowerCase();
  const fileName = file.fileName.toLowerCase();

  return (
    path.includes("/docs/") ||
    path.startsWith("docs/") ||
    fileName === "readme.md" ||
    path.includes("/__tests__/") ||
    path.includes("/tests/") ||
    path.startsWith("tests/") ||
    path.includes("/fixtures/") ||
    path.includes("/payloads/") ||
    path.includes("/red-team/") ||
    path.includes("/training/") ||
    path.includes("/blog/")
  );
}

function lineNumberAt(content: string, index: number): number {
  return content.slice(0, index).split(/\r?\n/).length;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractCallBlock(content: string, openParenIndex: number): string {
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;

  for (let i = openParenIndex; i < content.length; i += 1) {
    const char = content[i];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = undefined;
      }

      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }

    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;

    if (depth === 0) {
      return content.slice(openParenIndex, i + 1);
    }
  }

  return content.slice(openParenIndex);
}

function getAiCallBlocks(content: string): AiCallBlock[] {
  const blocks: AiCallBlock[] = [];

  for (const match of content.matchAll(AI_CALL_START_RE)) {
    const start = match.index ?? 0;
    const matched = match[0] ?? "";
    const callee = matched.replace(/\s*\($/, "").replace(/\s+/g, "");

    if (
      callee === "client.messages.create" &&
      !/\b(?:Anthropic|@anthropic-ai\/sdk)\b/.test(content)
    ) {
      continue;
    }

    const openParenIndex = content.indexOf("(", start);

    if (openParenIndex === -1) {
      continue;
    }

    const kind =
      /\b(?:agent|executor|crew|autogen|kernel|workflow|runAgent|invokeAgent|executeAgent|browserAgent|codingAgent|supportAgent)/i.test(
        callee,
      )
        ? "agent"
        : /\b(?:callLLM|callModel|askModel|invokeLLM|completeWithAI|runLLM|createChatCompletion)/i.test(
              callee,
            )
          ? "wrapper"
          : "llm";

    blocks.push({
      block: extractCallBlock(content, openParenIndex),
      callee,
      index: start,
      line: lineNumberAt(content, start),
      kind,
    });
  }

  return blocks;
}

function getBeforeWindow(content: string, line: number, lookback = 100): string {
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, line - lookback - 1);

  return lines.slice(start, Math.max(0, line - 1)).join("\n");
}

function getAfterWindow(content: string, line: number, lookahead = 100): string {
  const lines = content.split(/\r?\n/);

  return lines.slice(line, line + lookahead).join("\n");
}

function findDirectSource(text: string): SourceInfo | undefined {
  for (const { re, source } of DIRECT_SOURCE_PATTERNS) {
    if (re.test(text)) {
      return source;
    }
  }

  return undefined;
}

function parseDestructuredNames(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*=.+$/, "").trim())
    .map((part) => part.split(":").at(-1)?.trim() ?? "")
    .filter((part) => /^[A-Za-z_$][\w$]*$/.test(part));
}

function collectUntrustedVariables(content: string): Map<string, SourceInfo> {
  const variables = new Map<string, SourceInfo>();
  const add = (name: string | undefined, source: SourceInfo) => {
    if (name && /^[A-Za-z_$][\w$]*$/.test(name)) {
      variables.set(name, source);
    }
  };

  for (const match of content.matchAll(REQUEST_JSON_RE)) {
    add(match[1], { label: "request body", kind: "request" });
  }

  for (const match of content.matchAll(REQUEST_BODY_RE)) {
    add(match[1], { label: "request body", kind: "request" });
  }

  for (const match of content.matchAll(QUERY_RE)) {
    add(match[1] ?? match[2], { label: "request query parameter", kind: "request" });
  }

  for (const match of content.matchAll(FORM_RE)) {
    add(match[1], { label: "form input or uploaded file", kind: "form" });
  }

  for (const match of content.matchAll(DESTRUCTURED_REQUEST_RE)) {
    for (const name of parseDestructuredNames(match[1] ?? "")) {
      add(name, { label: `request body.${name}`, kind: "request" });
    }
  }

  let changed = true;
  let passes = 0;

  while (changed && passes < 4) {
    changed = false;
    passes += 1;

    for (const match of content.matchAll(ASSIGNMENT_RE)) {
      const name = match[1];
      const expression = match[2] ?? "";
      const source =
        findDirectSource(expression) ?? findSourceForText(expression, variables);

      if (source && name && !variables.has(name)) {
        variables.set(name, source);
        changed = true;
      }
    }
  }

  return variables;
}

function findSourceForText(
  text: string,
  variables: Map<string, SourceInfo>,
): SourceInfo | undefined {
  const direct = findDirectSource(text);

  if (direct) {
    return direct;
  }

  const variableNames = [...variables.keys()].sort(
    (left, right) => right.length - left.length,
  );

  for (const variableName of variableNames) {
    const variableUse = new RegExp(
      `\\b${escapeRegExp(variableName)}\\b(?!\\s*:)`,
    );

    if (variableUse.test(text)) {
      return variables.get(variableName);
    }
  }

  return undefined;
}

function findAssignedResultVariable(
  content: string,
  call: AiCallBlock,
): string | undefined {
  const prefix = content.slice(Math.max(0, call.index - 160), call.index);
  const assignment = prefix.match(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s*)?$/,
  );

  if (assignment?.[1]) {
    return assignment[1];
  }

  const destructured = prefix.match(
    /\b(?:const|let|var)\s+\{([^}]+)\}\s*=\s*(?:await\s*)?$/,
  );

  if (destructured?.[1]) {
    return parseDestructuredNames(destructured[1])[0];
  }

  return undefined;
}

function getReferencedPromptLikeAssignments(
  before: string,
  block: string,
): string {
  const referencedNames = new Set<string>();

  for (const match of block.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
    const name = match[0];

    if (PROMPT_LIKE_NAME_RE.test(name)) {
      referencedNames.add(name);
    }
  }

  if (referencedNames.size === 0) {
    return "";
  }

  const snippets: string[] = [];

  for (const match of before.matchAll(ASSIGNMENT_RE)) {
    const name = match[1];

    if (name && referencedNames.has(name)) {
      snippets.push(match[0]);
    }
  }

  return snippets.join("\n");
}

function hasUntrustedPrivilegedPrompt(
  text: string,
  variables: Map<string, SourceInfo>,
): boolean {
  const privilegedSegments = [
    ...text.matchAll(
      /\{\s*role\s*:\s*["'`](?:system|developer)["'`][\s\S]{0,1200}?\}/gi,
    ),
    ...text.matchAll(
      /\b(?:system|developer|systemPrompt|developerPrompt|agentGoal|toolInstructions|instructions?)\s*[:=]\s*[\s\S]{0,1200}?(?=,\s*[A-Za-z_$][\w$]*\s*:|\}\s*\)|;\s*(?:\r?\n|$)|\r?\n\s*(?:const|let|var|return|await)\b|$)/gi,
    ),
  ];

  if (
    privilegedSegments.some((segment) =>
      Boolean(findSourceForText(segment[0], variables)),
    )
  ) {
    return true;
  }

  if (
    findSourceForText(text, variables) &&
    INSTRUCTION_WORD_RE.test(text) &&
    /(?:\$\{|["'`]\s*\+|\+\s*["'`]|follow instructions from|inside instructions?|instruction block|System:|Developer:)/i.test(
      text,
    )
  ) {
    return true;
  }

  return false;
}

function hasInstructionWrappedUserMessage(
  text: string,
  variables: Map<string, SourceInfo>,
): boolean {
  const userSegments = [
    ...text.matchAll(/\{\s*role\s*:\s*["'`]user["'`][\s\S]{0,1000}?\}/gi),
  ];

  return userSegments.some((segment) => {
    const value = segment[0];

    return (
      Boolean(findSourceForText(value, variables)) &&
      INSTRUCTION_WORD_RE.test(value) &&
      /(?:\$\{|["'`]\s*\+|\+\s*["'`])/.test(value)
    );
  });
}

function hasSafeUserRoleBoundary(
  block: string,
  variables: Map<string, SourceInfo>,
): boolean {
  const hasDirectUserMessage = /\{\s*role\s*:\s*["'`]user["'`][\s\S]{0,500}?content\s*:\s*(?:String\s*\(\s*)?[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?(?:\s*\))?(?:\.slice\s*\([^)]*\))?\s*,?\s*\}/i.test(
    block,
  );

  if (!hasDirectUserMessage || !findSourceForText(block, variables)) {
    return false;
  }

  if (hasInstructionWrappedUserMessage(block, variables)) {
    return false;
  }

  const dynamicSystemOrDeveloper =
    /\{\s*role\s*:\s*["'`](?:system|developer)["'`][\s\S]{0,600}?\$\{/i.test(
      block,
    );

  return !dynamicSystemOrDeveloper;
}

// An explicitly empty `tools: []` array with no other tooling signal grants the
// model no tools, so it is not a tool/function-calling capability. Recognizing
// this also prevents write-tool keywords inside a natural-language system prompt
// (e.g. "You cannot perform admin actions") from being read as real tools.
function declaresOnlyEmptyToolsArray(text: string): boolean {
  const emptyToolsArray = /\btools\s*:\s*\[\s*\]/.test(text);
  const otherToolingSignal =
    /\b(?:functions|tool_choice|function_call|bindTools|DynamicStructuredTool|createTool|availableTools|toolDefinitions|toolPolicy|toolRegistry|agentTools)\b/i.test(
      text,
    ) || /\btool\s*\(/.test(text);
  return emptyToolsArray && !otherToolingSignal;
}

function classifyToolCapability(text: string, call: AiCallBlock): ToolCapability {
  const hasTools =
    call.kind !== "agent" && declaresOnlyEmptyToolsArray(text)
      ? false
      : TOOLING_RE.test(text) || call.kind === "agent";
  const hasWrite = hasTools && WRITE_TOOL_RE.test(text);
  const hasReadOnly = hasTools && READ_ONLY_TOOL_RE.test(text);
  const hasUnknownTooling =
    hasTools &&
    !hasWrite &&
    !hasReadOnly &&
    /\b(?:tools|availableTools|toolPolicy|toolRegistry|agentTools)\b/i.test(text);

  let label = "none";

  if (hasWrite) {
    label = "write-capable or privileged tools/actions";
  } else if (hasUnknownTooling) {
    label = "agent/tool access with unresolved permissions";
  } else if (hasReadOnly) {
    label = "read-only retrieval tools";
  } else if (hasTools) {
    label = "agent tool access";
  }

  return { hasTools, hasWrite, hasReadOnly, hasUnknownTooling, label };
}

function hasSensitiveSecretContext(text: string): boolean {
  return SECRET_PROMPT_RE.test(text);
}

function hasInternalPolicyContext(text: string): boolean {
  return INTERNAL_POLICY_RE.test(text);
}

function hasDeterministicPolicyGate(text: string): boolean {
  return POLICY_GATE_RE.test(text) || HUMAN_APPROVAL_RE.test(text);
}

function hasHumanApprovalGate(text: string): boolean {
  return HUMAN_APPROVAL_RE.test(text);
}

function hasWeakPromptOnlyControl(text: string): boolean {
  return PROMPT_ONLY_CONTROL_RE.test(text);
}

function hasReadOnlySummarizationOnly(
  text: string,
  tools: ToolCapability,
  downstream: DownstreamCapability | undefined,
): boolean {
  return (
    !tools.hasWrite &&
    !tools.hasUnknownTooling &&
    !downstream &&
    /\b(?:summari[sz]e|answer|respond|draft|rewrite)\b/i.test(text) &&
    !BUSINESS_DECISION_RE.test(text)
  );
}

function classifyDownstreamCapability(
  after: string,
  assignedVariable: string | undefined,
): DownstreamCapability | undefined {
  if (!assignedVariable) {
    return undefined;
  }

  const modelUse = new RegExp(`\\b${escapeRegExp(assignedVariable)}\\b`, "i");
  const modelName = escapeRegExp(assignedVariable);
  const authDecisionRe = new RegExp(
    [
      `\\bif\\s*\\([^)]*\\b${modelName}\\b[^)]*\\.(?:isAdmin|authorized|isAuthorized|allow|allowed|role|permission)\\b`,
      `\\b(?:isAdmin|authorized|isAuthorized|allowed|role|permission)\\s*=\\s*\\b${modelName}\\b`,
      `\\b${modelName}\\b[\\s\\S]{0,140}\\b(?:isAdmin|authorized|isAuthorized|allow|allowed|role|permission)\\b[\\s\\S]{0,140}\\b(?:exportAdmin|admin|Forbidden|Unauthorized|requireAdmin|allowAccess)\\b`,
    ].join("|"),
    "i",
  );

  if (authDecisionRe.test(after)) {
    return {
      label: "model output controls authorization or role decision",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\b(?:queryRawUnsafe|executeRaw|db\s*\.\s*\$queryRawUnsafe|client\s*\.\s*query|execute\s*\()\b/i.test(
      after,
    )
  ) {
    return {
      label: "model output is executed as SQL",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\b(?:exec|execSync|spawn|spawnSync)\s*\(/i.test(after)
  ) {
    return {
      label: "model output is executed as a shell command",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\b(?:eval\s*\(|new\s+Function\s*\(|vm\s*\.\s*runInNewContext|runCode\s*\()\b/i.test(
      after,
    )
  ) {
    return {
      label: "model output is executed as code",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\b(?:sendEmail|sendMail|postMessage|mergePullRequest|approvePullRequest|deleteRecord|deleteUser|updateBilling|refundCustomer|inviteUser|deployRelease)\s*\(/i.test(
      after,
    )
  ) {
    return {
      label: "model output drives privileged external action",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\bfetch\s*\(\s*(?:url|route|endpoint|webhook|target|selection|plan|modelOutput|response|result)/i.test(
      after,
    )
  ) {
    return {
      label: "model output controls API route or webhook target",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\b(?:tenantId|customerId|organizationId|accountId)\b[\s\S]{0,300}\b(?:findUnique|findFirst|select|from|query|fetchCustomer|loadCustomer)\b/i.test(
      after,
    )
  ) {
    return {
      label: "model output selects tenant/customer data scope",
      severity: "critical",
      confidence: "high",
    };
  }

  if (
    modelUse.test(after) &&
    /\b(?:recommendation|recommended|uiSuggestion|displaySuggestion)\b/i.test(
      after,
    )
  ) {
    return {
      label: "model output influences UI recommendation only",
      severity: "info",
      confidence: "low",
    };
  }

  return undefined;
}

function hasDisplayedOnlyGeneratedSqlOrCommand(after: string): boolean {
  return (
    /\b(?:sql|command)\b/i.test(after) &&
    /\b(?:Response\.json|return\s+\{|console\.log|display|preview)\b/i.test(after) &&
    !/\b(?:queryRawUnsafe|executeRaw|client\s*\.\s*query|execute\s*\(|exec|execSync|spawn|spawnSync)\s*\(/i.test(
      after,
    )
  );
}

function hasValidatedModelSelectedAction(after: string): boolean {
  return (
    /\b(?:allowed(?:Actions|Tools|Domains|Urls|Routes|Recipients)\s*\.\s*includes|allowlist\s*\.\s*includes|validate(?:Action|Url|URL|Webhook|Recipient)|z\s*\.\s*enum|actionSchema\s*\.\s*parse|urlSchema\s*\.\s*parse)\b/i.test(
      after,
    ) &&
    /\b(?:fetch|sendEmail|sendMail|postMessage|webhook|route|url|action|recipient)\b/i.test(
      after,
    )
  );
}

function hasBusinessDecisionSink(text: string): boolean {
  return BUSINESS_DECISION_RE.test(text);
}

function describeSink(text: string, call: AiCallBlock): string {
  if (hasUntrustedPrivilegedPrompt(text, new Map())) {
    return "system/developer prompt or agent instruction";
  }

  if (call.kind === "agent") {
    return "agent input or goal";
  }

  if (TOOLING_RE.test(text)) {
    return "tool/function-calling prompt";
  }

  if (/\bmessages\s*:/.test(text)) {
    return "LLM messages array";
  }

  if (/\bprompt\s*:/.test(text)) {
    return "prompt template used by an LLM provider call";
  }

  return "LLM provider call";
}

function buildEvidence(options: {
  source: SourceInfo;
  sink: string;
  capability: string;
  problem: string;
  control: string;
  recommendation?: string;
}): string {
  const recommendation =
    options.recommendation ??
    "Keep untrusted content isolated as data and gate privileged tool/action execution with deterministic policy checks or human approval.";

  return [
    `source=${options.source.label}`,
    `sink=${options.sink}`,
    `capability=${options.capability}`,
    `missing control=${options.control}`,
    `problem=${options.problem}`,
    "not harmless wording=the finding requires untrusted content reaching an LLM/agent sink plus privileged context, tool access, or model-controlled action",
    `recommendation=${recommendation}`,
  ].join("; ");
}

function finding(
  call: AiCallBlock,
  severity: AuditV2Severity,
  confidence: "high" | "medium" | "low",
  evidence: string,
  status: "found" | "low_confidence" = "found",
): AuditV2DetectionResult {
  return {
    status,
    patternId: "P17-V2",
    severity,
    line: call.line,
    confidence,
    evidence,
  };
}

function analyzeCall(
  file: ClassifiedFile,
  call: AiCallBlock,
  variables: Map<string, SourceInfo>,
): AuditV2DetectionResult | undefined {
  if (!isLineProductionReachable(file.content, call.line)) {
    return undefined;
  }

  const before = getBeforeWindow(file.content, call.line);
  const after = getAfterWindow(file.content, call.line);
  const referencedAssignments = getReferencedPromptLikeAssignments(
    before,
    call.block,
  );
  const analysisText = [referencedAssignments, call.block].join("\n");
  const controlContext = [before, call.block, after].join("\n");
  const source = findSourceForText(analysisText, variables);

  if (!source) {
    return undefined;
  }

  const assignedVariable = findAssignedResultVariable(file.content, call);
  const downstream = classifyDownstreamCapability(after, assignedVariable);
  const tools = classifyToolCapability(analysisText, call);
  const sink = describeSink(analysisText, call);
  const hasPrivilegedPrompt =
    hasUntrustedPrivilegedPrompt(analysisText, variables) ||
    hasInstructionWrappedUserMessage(analysisText, variables);
  const hasSecrets = hasSensitiveSecretContext(analysisText);
  const hasInternalPolicy = hasInternalPolicyContext(analysisText);
  const hasPolicyGate = hasDeterministicPolicyGate(controlContext);
  const hasHumanApproval = hasHumanApprovalGate(controlContext);
  const hasWeakOnlyControl = hasWeakPromptOnlyControl(controlContext);
  const hasDisplayedOnlyOutput = hasDisplayedOnlyGeneratedSqlOrCommand(after);
  const hasValidatedAction = hasValidatedModelSelectedAction(after);
  const hasBusinessDecision = hasBusinessDecisionSink(analysisText + "\n" + after);

  if (hasDisplayedOnlyOutput) {
    return undefined;
  }

  if (downstream && downstream.severity !== "info" && hasValidatedAction) {
    return undefined;
  }

  if ((tools.hasWrite || downstream) && (hasPolicyGate || hasHumanApproval)) {
    return undefined;
  }

  if (
    hasSafeUserRoleBoundary(call.block, variables) &&
    !tools.hasTools &&
    !downstream &&
    !hasSecrets &&
    !hasInternalPolicy &&
    !hasBusinessDecision
  ) {
    return undefined;
  }

  if (
    hasReadOnlySummarizationOnly(analysisText, tools, downstream) &&
    !hasSecrets &&
    !hasInternalPolicy &&
    !hasPrivilegedPrompt
  ) {
    return undefined;
  }

  if (hasSecrets) {
    return finding(
      call,
      "critical",
      "high",
      buildEvidence({
        source,
        sink,
        capability: "secrets, tokens, or private internal instructions in prompt context",
        control:
          "secrets or private instructions are reachable in the same model interaction as untrusted input",
        problem:
          "Untrusted content can influence a prompt that contains secrets or private internal context.",
      }),
    );
  }

  if (downstream) {
    const status =
      downstream.confidence === "low" ? "low_confidence" : "found";

    return finding(
      call,
      downstream.severity,
      downstream.confidence,
      buildEvidence({
        source,
        sink,
        capability: downstream.label,
        control:
          downstream.severity === "info"
            ? "manual review; no privileged action is visible"
            : "no strict schema, allowlist, policy check, or human approval was found before using model output",
        problem:
          "Untrusted content reaches a model-controlled decision path and the application trusts the model output downstream.",
      }),
      status,
    );
  }

  if (tools.hasWrite) {
    return finding(
      call,
      /delete|deploy|merge|approve|invite|impersonate|changeRole|billing|refund|secret|admin/i.test(
        analysisText,
      ) || /\b(?:click|submit)\b/i.test(analysisText)
        ? "critical"
        : "high",
      "high",
      buildEvidence({
        source,
        sink,
        capability: tools.label,
        control: hasWeakOnlyControl
          ? "only prompt wording, delimiters, regex blocking, or a prompt-injection classifier is visible"
          : "no deterministic allowlist, permission policy, or human approval gate was found before tool execution",
        problem:
          "Untrusted content can steer an LLM/agent workflow that has write-capable or privileged tools.",
      }),
    );
  }

  if (tools.hasUnknownTooling) {
    return finding(
      call,
      "warning",
      "low",
      buildEvidence({
        source,
        sink,
        capability: tools.label,
        control:
          "tool permissions appear to be imported or unresolved in this file",
        problem:
          "Untrusted content reaches an agent with tool access, but local analysis cannot prove whether the tools are read-only or policy-gated.",
      }),
      "low_confidence",
    );
  }

  if (hasPrivilegedPrompt) {
    return finding(
      call,
      "high",
      "high",
      buildEvidence({
        source,
        sink,
        capability: "privileged model instructions",
        control:
          "untrusted content is placed in or wrapped with system/developer/agent instructions",
        problem:
          "User-controlled or external content is treated as model instructions instead of isolated data.",
      }),
    );
  }

  if (hasInternalPolicy) {
    return finding(
      call,
      "info",
      "low",
      buildEvidence({
        source,
        sink,
        capability: "internal policy or private instruction context",
        control: "manual review; no privileged tool or action is visible",
        problem:
          "Untrusted content reaches an LLM prompt that appears to include internal policy text.",
      }),
      "low_confidence",
    );
  }

  if (hasBusinessDecision) {
    return finding(
      call,
      "warning",
      "medium",
      buildEvidence({
        source,
        sink,
        capability: "model output affects application behavior",
        control:
          "no schema-enforced application decision boundary was found around the model output",
        problem:
          "Untrusted content can influence model output used by the application for a non-critical decision.",
      }),
    );
  }

  if (source.kind === "rag" || source.kind === "web") {
    return finding(
      call,
      "info",
      "low",
      buildEvidence({
        source,
        sink,
        capability: "untrusted retrieval or web context",
        control: "manual review; no privileged sink is visible in this file",
        problem:
          "External retrieval content enters an LLM prompt, but the visible workflow does not prove privileged action or sensitive context.",
      }),
      "low_confidence",
    );
  }

  return undefined;
}

export const aiPromptInjectionV2Detector: AuditV2PatternDetector = {
  patternId: "P17-V2",

  detect(file: ClassifiedFile): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (!isRelevantRole(file)) return [];
    if (isIgnoredCorpusOrDocsPath(file)) return [];

    const variables = collectUntrustedVariables(file.content);

    for (const call of getAiCallBlocks(file.content)) {
      const result = analyzeCall(file, call, variables);

      if (result) {
        return [result];
      }
    }

    return [];
  },
};
