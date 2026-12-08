import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const ORGANIZATION_WORKSPACE_TEXT = "organization-workspace";
const REMOTE_ENTITY_TEXT = "remote-entity";
const USER_SESSION_TEXT = "user-session";
const PERMISSIONS_TEXT = "permissions";
const CART_LIKE_TEXT = "cart-like";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type LocalSharedStateSignal = {
  line: number;
  column: number;
  stateName: string;
  setterName: string;
  kind:
    | "user-session"
    | "auth-like"
    | "permissions"
    | "organization-workspace"
    | "settings-preferences"
    | "remote-entity"
    | "cache-like"
    | "cart-like"
    | "cross-feature-selection"
    | "unknown";
  statement: string;
  evidence: string;
};

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(/;

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b|^\s*(?:export\s+)?(?:function|const)\s+(use[A-Z][A-Za-z0-9_]*)\b/;

const SHARED_STATE_PATTERNS: Array<{
  kind: LocalSharedStateSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: USER_SESSION_TEXT,
    pattern: /\b(currentUser|user|session|profile|account)\b/i,
    evidence: "User/session-like data is stored in local component state.",
  },
  {
    kind: "auth-like",
    pattern: /\b(auth|isAuthenticated|loggedIn|loginState|access|role)\b/i,
    evidence: "Auth/role-like data is stored in local component state.",
  },
  {
    kind: PERMISSIONS_TEXT,
    pattern: /\b(permission|permissions|can[A-Z]|allowed|entitlements)\b/i,
    evidence: "Permission/capability-like data is stored in local component state.",
  },
  {
    kind: ORGANIZATION_WORKSPACE_TEXT,
    pattern: /\b(organization|organisation|org|tenant|workspace|project|team)\b/i,
    evidence: "Organization/workspace/project context is stored in local component state.",
  },
  {
    kind: "settings-preferences",
    pattern: /\b(settings|preferences|theme|locale|language|timezone)\b/i,
    evidence: "Settings/preferences-like data is stored in local component state.",
  },
  {
    kind: REMOTE_ENTITY_TEXT,
    pattern: /\b(users|customers|orders|products|invoices|subscriptions|records|entities|items)\b/i,
    evidence: "Remote/entity collection appears to be stored as local component state.",
  },
  {
    kind: "cache-like",
    pattern: /\b(cache|cached|serverData|apiData|fetchedData|remoteData)\b/i,
    evidence: "Cache/server-data-like value is stored in local component state.",
  },
  {
    kind: CART_LIKE_TEXT,
    pattern: /\b(cart|basket|checkout|lineItems|shopping)\b/i,
    evidence: "Cart/checkout-like shared data is stored in local component state.",
  },
  {
    kind: "cross-feature-selection",
    pattern: /\b(selectedOrganization|selectedWorkspace|selectedProject|selectedTeam|activeOrganization|activeWorkspace|activeProject)\b/i,
    evidence: "Cross-feature selection context is stored in local component state.",
  },
];

const LOCAL_ONLY_STATE_RE =
  /^(isOpen|open|visible|isVisible|modal|dialog|drawer|input|value|query|search|filter|sort|page|pageSize|draft|editing|hovered|focused|expanded|collapsed|selectedTab|activeTab)$/i;

const SHARED_OWNER_HINT_RE =
  /\b(createContext|Provider|use[A-Z][A-Za-z0-9_]*Store|useQuery|useSWR|createStore|atom|selector|redux|zustand|jotai|recoil)\b/;

const PROP_DRILL_OR_CHILD_FORWARD_RE =
  /<[A-Z][A-Za-z0-9_.]*[^>]*(user|session|organization|workspace|permissions|settings|cart|orders|products|customers)\s*=\s*\{/i;

const STORAGE_SYNC_RE =
  /\b(localStorage|sessionStorage|BroadcastChannel|storage)\b/i;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_HOOK_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks)\//i;

export const c006LocalStateForSharedData: QualityRule = {
  id: "R-018",
  name: "Local state for shared data",
  category: "state",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["ui_component", "page", "hook", "state"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (!isUiOrHookFile(filePath)) {
        continue;
      }

      if (isLikelySharedStateOwner(source)) {
        continue;
      }

      const components = findComponentBlocks(source);
      const signals = findLocalSharedStateSignals(source);

      for (const signal of signals) {
        if (!shouldReportSignal(signal, source, components)) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: c006LocalStateForSharedData.id,
            ruleName: c006LocalStateForSharedData.name,
            category: c006LocalStateForSharedData.category,
            severity: c006LocalStateForSharedData.defaultSeverity,
            confidence: inferConfidence(signal, source),
            maturity: c006LocalStateForSharedData.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Shared data appears to be kept in local state",
            problem:
              "This component/hook appears to keep app-wide or cross-feature data in local state instead of a shared owner, data cache, provider, or store.",
            evidence: buildEvidence(signal, source),
            whyItMatters: c006LocalStateForSharedData.docs.whyItMatters,
            recommendation:
              "Move shared data to the correct owner: server/data cache for remote data, context/provider for scoped shared UI state, or a store when distant features need the same value. Keep local state for values owned only by this component.",
            impactAreas: ["architecture", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c006LocalStateForSharedData.id,
              filePath,
              stateName: signal.stateName,
              line: signal.line,
              kind: signal.kind,
            }),
            relatedFiles: [],
            tags: ["state", "local-state", "shared-data", "state-ownership"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Shared data needs a clear owner. When app-wide or cross-feature data is kept locally, other components may create their own copies, causing drift, duplicate loading, prop drilling, and harder tests.",
    goodPattern:
      "Keep remote data in a data cache, app context in a provider/store, and local UI details inside the component that owns them.",
    badPattern:
      "A page/component stores user, session, permissions, workspace, cart, settings, or remote entity lists in local useState even though other parts of the app need the same data.",
  },
};

export default c006LocalStateForSharedData;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    if (typeof file !== "object" || file === null) {
      return false;
    }

    return (file as MinimalParsedFile).ok === true;
  });
}

function getSource(file: MinimalParsedFile): string | undefined {
  if (typeof file.source === "string") {
    return file.source;
  }

  if (typeof file.content === "string") {
    return file.content;
  }

  return undefined;
}

function getFilePath(file: MinimalParsedFile): string | undefined {
  if (typeof file.filePath === "string") {
    return file.filePath;
  }

  if (typeof file.path === "string") {
    return file.path;
  }

  return undefined;
}

function shouldSkipFile(filePath: string, context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const requestedFile = value.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    TEST_PATH_RE.test(normalizedPath) ||
    STORY_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

function isUiOrHookFile(filePath: string): boolean {
  return UI_OR_HOOK_FILE_RE.test(filePath.replace(/\\/g, "/"));
}

function isLikelySharedStateOwner(source: string): boolean {
  return SHARED_OWNER_HINT_RE.test(source);
}

function findComponentBlocks(source: string): ComponentBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: ComponentBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = COMPONENT_DECLARATION_RE.exec(line);
    const name = match?.[1] ?? match?.[2];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);

    blocks.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  return blocks;
}

function findLocalSharedStateSignals(source: string): LocalSharedStateSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: LocalSharedStateSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);
    const stateMatch = USE_STATE_RE.exec(statement);

    if (!stateMatch?.[1] || !stateMatch[2]) {
      continue;
    }

    const stateName = stateMatch[1];

    if (LOCAL_ONLY_STATE_RE.test(stateName)) {
      continue;
    }

    const pattern = SHARED_STATE_PATTERNS.find((candidate) =>
      candidate.pattern.test(stateName) || candidate.pattern.test(statement),
    );

    if (!pattern) {
      continue;
    }

    signals.push({
      line: index + 1,
      column: Math.max(1, rawLine.indexOf(stateName) + 1),
      stateName,
      setterName: stateMatch[2],
      kind: pattern.kind,
      statement,
      evidence: pattern.evidence,
    });
  }

  return reduceSignals(signals);
}

function shouldReportSignal(
  signal: LocalSharedStateSignal,
  source: string,
  components: ComponentBlock[],
): boolean {
  if (
    signal.kind === REMOTE_ENTITY_TEXT ||
    signal.kind === USER_SESSION_TEXT ||
    signal.kind === PERMISSIONS_TEXT ||
    signal.kind === ORGANIZATION_WORKSPACE_TEXT ||
    signal.kind === CART_LIKE_TEXT
  ) {
    return true;
  }

  const componentCount = components.length;
  const forwardedToChild = PROP_DRILL_OR_CHILD_FORWARD_RE.test(source);
  const syncedToStorage = STORAGE_SYNC_RE.test(source);

  if (forwardedToChild || syncedToStorage) {
    return true;
  }

  return componentCount >= 2;
}

function inferConfidence(
  signal: LocalSharedStateSignal,
  source: string,
): Finding["confidence"] {
  if (
    signal.kind === USER_SESSION_TEXT ||
    signal.kind === PERMISSIONS_TEXT ||
    signal.kind === ORGANIZATION_WORKSPACE_TEXT
  ) {
    return "confirmed";
  }

  if (PROP_DRILL_OR_CHILD_FORWARD_RE.test(source) || STORAGE_SYNC_RE.test(source)) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  signal: LocalSharedStateSignal,
  source: string,
): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Local state candidate: "${signal.stateName}".`,
    `Detected shared-data pattern: ${signal.kind}.`,
  ];

  if (PROP_DRILL_OR_CHILD_FORWARD_RE.test(source)) {
    evidence.push("The data also appears to be passed into child components.");
  }

  if (STORAGE_SYNC_RE.test(source)) {
    evidence.push("The data appears to be synchronized with browser storage or cross-tab state.");
  }

  return evidence;
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 8);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (line.includes(";") || line.includes(")") || line.trim() === "}") {
      break;
    }
  }

  return collected.join("\n");
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{") {
        depth += 1;
        started = true;
      } else if (char === "}") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + 180);
}

function reduceSignals(signals: LocalSharedStateSignal[]): LocalSharedStateSignal[] {
  const seen = new Set<string>();
  const reduced: LocalSharedStateSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.stateName}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  stateName: string;
  line: number;
  kind: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.stateName,
    input.kind,
    String(input.line),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}
