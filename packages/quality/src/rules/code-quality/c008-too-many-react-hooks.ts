import type { Finding } from "../../findings/finding.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_22 = 22;
const RULE_SCORE_24 = 24;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_42 = 42;
const RULE_SCORE_60 = 60;
const RULE_SCORE_62 = 62;
const RULE_SCORE_84 = 84;

const C008_TOO_MANY_11_THRESHOLD = 11;

type HookMetrics = {
  hookCount: number;
  stateHookCount: number;
  effectHookCount: number;
  memoHookCount: number;
  refHookCount: number;
  reducerHookCount: number;
  customHookCount: number;
  queryHookCount: number;
  formHookCount: number;
  handlerCount: number;
  responsibilityGroups: string[];
};

const HOOK_RE = /\buse[A-Z]\w*\s*\(/g;
const STATE_HOOK_RE = /\buseState\s*\(/g;
const EFFECT_HOOK_RE = /\buse(?:Effect|LayoutEffect)\s*\(/g;
const MEMO_HOOK_RE = /\buse(?:Memo|Callback)\s*\(/g;
const REF_HOOK_RE = /\buseRef\s*\(/g;
const REDUCER_HOOK_RE = /\buseReducer\s*\(|\buseMachine\s*\(/g;
const CUSTOM_HOOK_RE = /\buse(?!State|Effect|LayoutEffect|Memo|Callback|Ref|Reducer|Context|Id|Transition|DeferredValue|ImperativeHandle|DebugValue|SyncExternalStore)[A-Z]\w*\s*\(/g;
const QUERY_HOOK_RE = /\b(useQuery|useMutation|useSWR|useInfiniteQuery|trpc\.[a-zA-Z_$][\w$]*\.use(Query|Mutation))\s*\(/g;
const FORM_HOOK_RE = /\b(useForm|useController|useWatch|useFieldArray)\s*\(/g;
const HANDLER_RE = /\b(handle[A-Z][A-Za-z0-9_]*|on[A-Z][A-Za-z0-9_]*)\s*(?:=|\()/g;
const TEST_STORY_GENERATED_RE =
  /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(__tests__|tests|stories|generated|__generated__)\//i;

export const c008Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    high_hook_count: RULE_SCORE_30,
    very_high_hook_count: RULE_SCORE_18,
    multiple_state_hooks: RULE_SCORE_16,
    multiple_effect_hooks: RULE_SCORE_18,
    mixed_hook_responsibilities: RULE_SCORE_24,
    handler_state_coupling: RULE_SCORE_14,
    data_form_ui_mixed: RULE_SCORE_16,
  },
  negativeSignalWeights: {
    reducer_or_state_machine: RULE_SCORE_34,
    focused_custom_hook: RULE_SCORE_30,
    related_hook_group: RULE_SCORE_22,
    test_story_generated: RULE_SCORE_60,
  },
  maxVisiblePerFile: 2,
};

export const c008TooManyReactHooks: RuleDetector = {
  id: "C-008",
  name: "Too many React hooks",
  category: "codeQuality",
  defaultSeverity: "warning",
  description: "Many unrelated React hooks in one component can hide unclear state and effect ownership.",
  recommendation: "Group related state/effects behind custom hooks, reducers, or child components.",
  tags: ["code-quality", "react", "hooks", "state"],
  detect(context) {
    return h.eligibleFiles(context).flatMap((file) => {
      const filePath = h.filePathOf(file);
      const source = h.sourceOf(file);

      if (!/\.(tsx|jsx)$/i.test(filePath) || TEST_STORY_GENERATED_RE.test(filePath)) {
        return [];
      }

      const metrics = buildHookMetrics(source, file.metrics?.hookCount ?? 0);

      if (metrics.hookCount < 7) {
        return [];
      }

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(metrics),
        negativeSignals: collectNegativeSignals(metrics, source, filePath),
        calibration: c008Calibration,
        strongContext: hasStrongHookContext(metrics),
        baseScore: 8,
      });
      const line = h.lineOf(source, /\buse[A-Z]\w*\s*\(/);
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "C-008",
        ruleName: "Too many React hooks",
        category: "codeQuality",
        severity: "warning",
        confidence: "likely",
        maturity: "stable",
        filePath,
        startLine: line,
        startColumn: 1,
        title: "Component has too many unrelated React hooks",
        problem:
          "This component uses many React hooks and appears to mix state, effects, data loading, form behavior, refs, memoization, or handlers in one place.",
        evidence: buildEvidence(metrics),
        whyItMatters:
          "Many unrelated hooks make state ownership and side effects harder to reason about, test, and safely refactor.",
        recommendation:
          "Group related hooks into focused custom hooks, use a reducer/state machine for related transitions, or split independent behavior into child components.",
        impactAreas: ["maintainability", "state-management", "testability"],
        dedupeKey: `C-008:${filePath}:${line}:${metrics.hookCount}:${metrics.responsibilityGroups.join("|")}`,
        relatedFiles: [],
        tags: ["code-quality", "react", "hooks", "state"],
      });

      return finding ? [toLegacyFinding(finding)] : [];
    });
  },
};

type LegacyFindingWithQualityMetadata = h.QualityFindingLike &
  Finding & {
    line: number;
    column: number;
    message: string;
  };

function toLegacyFinding(finding: Finding): LegacyFindingWithQualityMetadata {
  return {
    ...finding,
    message: finding.problem,
    line: finding.startLine ?? 1,
    column: finding.startColumn ?? 1,
    fingerprint: finding.id,
  };
}

function buildHookMetrics(source: string, fallbackHookCount: number): HookMetrics {
  const stateHookCount = count(source, STATE_HOOK_RE);
  const effectHookCount = count(source, EFFECT_HOOK_RE);
  const memoHookCount = count(source, MEMO_HOOK_RE);
  const refHookCount = count(source, REF_HOOK_RE);
  const reducerHookCount = count(source, REDUCER_HOOK_RE);
  const customHookCount = count(source, CUSTOM_HOOK_RE);
  const queryHookCount = count(source, QUERY_HOOK_RE);
  const formHookCount = count(source, FORM_HOOK_RE);
  const handlerCount = count(source, HANDLER_RE);
  const hookCount = Math.max(fallbackHookCount, count(source, HOOK_RE));
  const responsibilityGroups = [
    stateHookCount > 0 ? "state" : "",
    effectHookCount > 0 ? "effects" : "",
    memoHookCount > 0 ? "memoization" : "",
    refHookCount > 0 ? "refs" : "",
    queryHookCount > 0 ? "data-loading" : "",
    formHookCount > 0 ? "form" : "",
    handlerCount > 0 ? "handlers" : "",
  ].filter(Boolean);

  return {
    hookCount,
    stateHookCount,
    effectHookCount,
    memoHookCount,
    refHookCount,
    reducerHookCount,
    customHookCount,
    queryHookCount,
    formHookCount,
    handlerCount,
    responsibilityGroups,
  };
}

function collectPositiveSignals(metrics: HookMetrics): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    {
      id: "high_hook_count",
      evidence: `Component uses ${metrics.hookCount} React hook call(s).`,
    },
  ];

  if (metrics.hookCount >= C008_TOO_MANY_11_THRESHOLD) {
    signals.push({
      id: "very_high_hook_count",
      evidence: `Hook count is very high at ${metrics.hookCount}.`,
    });
  }

  if (metrics.stateHookCount >= 4) {
    signals.push({
      id: "multiple_state_hooks",
      evidence: `Component uses ${metrics.stateHookCount} useState hook(s).`,
    });
  }

  if (metrics.effectHookCount >= 2) {
    signals.push({
      id: "multiple_effect_hooks",
      evidence: `Component uses ${metrics.effectHookCount} effect hook(s).`,
    });
  }

  if (metrics.responsibilityGroups.length >= 4) {
    signals.push({
      id: "mixed_hook_responsibilities",
      evidence: `Hooks span ${metrics.responsibilityGroups.length} responsibility group(s): ${metrics.responsibilityGroups.join(", ")}.`,
    });
  }

  if (metrics.handlerCount >= 3 && metrics.stateHookCount >= 3) {
    signals.push({
      id: "handler_state_coupling",
      evidence: "Several handlers and state hooks appear coupled in one component.",
    });
  }

  if (metrics.queryHookCount > 0 && metrics.formHookCount > 0 && metrics.stateHookCount > 0) {
    signals.push({
      id: "data_form_ui_mixed",
      evidence: "Data loading, form hooks, and local UI state are mixed in one component.",
    });
  }

  return signals;
}

function collectNegativeSignals(
  metrics: HookMetrics,
  source: string,
  filePath: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (TEST_STORY_GENERATED_RE.test(filePath)) {
    signals.push({
      id: "test_story_generated",
      evidence: "Test, story, or generated files are not treated as production hook ownership issues.",
    });
  }

  if (metrics.reducerHookCount > 0 || /\b(createMachine|useMachine|reducer|dispatch\s*\()/i.test(source)) {
    signals.push({
      id: "reducer_or_state_machine",
      evidence: "Reducer or state-machine pattern reduces scattered state ownership risk.",
    });
  }

  if (metrics.customHookCount >= Math.max(4, metrics.hookCount - 2)) {
    signals.push({
      id: "focused_custom_hook",
      evidence: "Most hooks are custom hooks, suggesting behavior may already be encapsulated.",
    });
  }

  if (
    metrics.responsibilityGroups.length <= 2 &&
    metrics.hookCount < C008_TOO_MANY_11_THRESHOLD &&
    (metrics.stateHookCount === metrics.hookCount || metrics.customHookCount >= metrics.hookCount - 1)
  ) {
    signals.push({
      id: "related_hook_group",
      evidence: "Hooks appear grouped around one clear responsibility.",
    });
  }

  return signals;
}

function hasStrongHookContext(metrics: HookMetrics): boolean {
  return (
    metrics.hookCount >= C008_TOO_MANY_11_THRESHOLD ||
    (metrics.hookCount >= 8 && metrics.responsibilityGroups.length >= 4) ||
    (metrics.stateHookCount >= 4 && metrics.effectHookCount >= 2 && metrics.handlerCount >= 3)
  );
}

function buildEvidence(metrics: HookMetrics): string[] {
  return [
    `React hook calls: ${metrics.hookCount}.`,
    `useState calls: ${metrics.stateHookCount}.`,
    `effect calls: ${metrics.effectHookCount}.`,
    `memo/callback calls: ${metrics.memoHookCount}.`,
    `ref calls: ${metrics.refHookCount}.`,
    `query/data hooks: ${metrics.queryHookCount}.`,
    `form hooks: ${metrics.formHookCount}.`,
    `handler signals: ${metrics.handlerCount}.`,
    `Responsibility groups: ${metrics.responsibilityGroups.join(", ") || "unknown"}.`,
  ];
}

function count(source: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return [...source.matchAll(new RegExp(pattern.source, flags))].length;
}
