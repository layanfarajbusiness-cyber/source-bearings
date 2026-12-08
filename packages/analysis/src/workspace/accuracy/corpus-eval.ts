/**
 * Golden-corpus accuracy evaluator (§Y). Measures the *extractor + pipeline* over
 * labeled source repos and reports aggregate false-positive / false-negative
 * rates, so a CI gate can enforce a hard accuracy bar (< 2%).
 *
 * Each scenario is a small real repo (`SourceFile[]`) whose correct answer is
 * known. We extract + run the pipeline and compare the produced graph against the
 * labels. Everything is deterministic, so the numbers are reproducible.
 *
 * Metric definitions (per scenario, summed across the corpus):
 *  - false negative — a true fact the backend failed to produce (a connection it
 *    missed, a break it did not detect, a route/control it did not extract).
 *  - false positive — a fact the backend asserted that is not true (a false-broken
 *    "red", a phantom call/route, an over-claimed connection or classification).
 *
 * fnRate = Σ falseNegatives / Σ expectedFacts
 * fpRate = Σ falsePositives / Σ assertedFacts
 */
import { extractWorkspaceInput } from "../extract/select-extractor";
import { runWorkspacePipeline } from "../pipeline";
import type { SourceFile } from "../extract/shared";
import type { DetectedStack } from "../extract/select-extractor";
import type { Requirement } from "../requirement.types";
import type { AgentClaim } from "../claim.types";
import type { ConnStatus } from "../substrate/edge.types";

export interface CorpusExpectation {
  /** Connections that must resolve to a working (structural/runtime) status. */
  connectedCalls?: number;
  /** Connections that must be a definite, static break. */
  brokenCalls?: number;
  /** Connections that must resolve to an external provider. */
  externalCalls?: number;
  /** Connections that must land in a non-committal status (dynamic/unknown). */
  otherCalls?: number;
  /** Exact number of api-route nodes expected. */
  routes?: number;
  /** Synthesized authentication control edges expected. */
  authEdges?: number;
  /** Synthesized validation control edges expected. */
  validateEdges?: number;
  /** The stack the dispatcher must detect. */
  stack?: DetectedStack;
  /** Route patterns that must NOT be produced (phantom-route guard). */
  forbidRoutePatterns?: string[];
}

export interface CorpusScenario {
  id: string;
  description: string;
  files: SourceFile[];
  requirements?: Requirement[];
  claims?: AgentClaim[];
  expect: CorpusExpectation;
}

export interface ScenarioScore {
  id: string;
  description: string;
  falsePositives: number;
  falseNegatives: number;
  expectedFacts: number;
  assertedFacts: number;
  detail: string[];
}

export interface CorpusReport {
  scenarios: ScenarioScore[];
  totalFalsePositives: number;
  totalFalseNegatives: number;
  totalExpected: number;
  totalAsserted: number;
  falsePositiveRate: number;
  falseNegativeRate: number;
}

const CONNECTED_STATUSES = new Set<ConnStatus>(["structurally-verified", "runtime-verified"]);
const OTHER_STATUSES = new Set<ConnStatus>([
  "unknown",
  "ambiguous",
  "partially-resolved",
  "suppressed",
]);

export function evaluateScenario(scenario: CorpusScenario): ScenarioScore {
  const scan = {
    id: `corpus-${scenario.id}`,
    repo: "corpus/repo",
    branch: "main",
    commit: "corpus-commit",
    repoHash: `corpus-${scenario.id}`,
    stack: "",
    coverage: 0,
  };
  const extracted = extractWorkspaceInput({ scan, files: scenario.files });
  const result = runWorkspacePipeline({
    ...extracted.input,
    ...(scenario.requirements ? { requirements: scenario.requirements } : {}),
    ...(scenario.claims ? { claims: scenario.claims } : {}),
  });

  const calls = result.graph.edges.filter((edge) => edge.type === "calls");
  const connected = calls.filter((edge) => CONNECTED_STATUSES.has(edge.status)).length;
  const broken = calls.filter((edge) => edge.status === "broken").length;
  const external = calls.filter((edge) => edge.status === "external").length;
  const other = calls.filter((edge) => OTHER_STATUSES.has(edge.status)).length;
  const routes = result.graph.nodes.filter((node) => node.type === "api-route").length;
  const authEdges = result.graph.edges.filter((edge) => edge.type === "authenticatesThrough").length;
  const validateEdges = result.graph.edges.filter((edge) => edge.type === "validates").length;

  const exp = scenario.expect;
  const eConnected = exp.connectedCalls ?? 0;
  const eBroken = exp.brokenCalls ?? 0;
  const eExternal = exp.externalCalls ?? 0;
  const eOther = exp.otherCalls ?? 0;
  const eRoutes = exp.routes ?? 0;
  const eAuth = exp.authEdges ?? 0;
  const eValidate = exp.validateEdges ?? 0;

  const detail: string[] = [];
  let falseNegatives = 0;
  let falsePositives = 0;
  const fn = (n: number, msg: string) => {
    if (n > 0) {
      falseNegatives += n;
      detail.push(`FN(${n}): ${msg}`);
    }
  };
  const fp = (n: number, msg: string) => {
    if (n > 0) {
      falsePositives += n;
      detail.push(`FP(${n}): ${msg}`);
    }
  };

  // False negatives — true facts we failed to produce.
  fn(Math.max(0, eConnected - connected), `expected ${eConnected} connected call(s), got ${connected}`);
  fn(Math.max(0, eBroken - broken), `expected ${eBroken} broken call(s), got ${broken}`);
  fn(Math.max(0, eExternal - external), `expected ${eExternal} external call(s), got ${external}`);
  fn(Math.max(0, eRoutes - routes), `expected ${eRoutes} route(s), got ${routes}`);
  fn(Math.max(0, eAuth - authEdges), `expected ${eAuth} auth control edge(s), got ${authEdges}`);
  fn(Math.max(0, eValidate - validateEdges), `expected ${eValidate} validation edge(s), got ${validateEdges}`);

  // False positives — facts asserted that are not true.
  fp(Math.max(0, broken - eBroken), `${broken - eBroken} false-broken call(s)`);
  fp(Math.max(0, external - eExternal), `${external - eExternal} over-external call(s)`);
  fp(Math.max(0, other - eOther), `${other - eOther} phantom unknown/ambiguous call(s)`);
  fp(Math.max(0, connected - eConnected), `${connected - eConnected} over-connected call(s)`);
  fp(Math.max(0, routes - eRoutes), `${routes - eRoutes} phantom route(s)`);

  if (exp.forbidRoutePatterns && exp.forbidRoutePatterns.length > 0) {
    const forbidden = new Set(exp.forbidRoutePatterns);
    const present = result.graph.nodes.filter(
      (node) => node.type === "api-route" && forbidden.has(String(node.meta.routePattern ?? "")),
    );
    fp(present.length, `forbidden route pattern(s): ${present.map((n) => n.meta.routePattern).join(", ")}`);
  }

  if (exp.stack && extracted.stack !== exp.stack) {
    fp(1, `stack detected "${extracted.stack}", expected "${exp.stack}"`);
  }

  const forbidCount = exp.forbidRoutePatterns?.length ?? 0;
  const stackCount = exp.stack ? 1 : 0;
  const expectedFacts =
    eConnected + eBroken + eExternal + eOther + eRoutes + eAuth + eValidate + forbidCount + stackCount;
  const assertedFacts =
    connected + broken + external + other + routes + authEdges + validateEdges + forbidCount + stackCount;

  return {
    id: scenario.id,
    description: scenario.description,
    falsePositives,
    falseNegatives,
    expectedFacts,
    assertedFacts,
    detail,
  };
}

export function evaluateCorpus(scenarios: CorpusScenario[]): CorpusReport {
  const scored = scenarios.map(evaluateScenario);
  const totalFalsePositives = scored.reduce((sum, s) => sum + s.falsePositives, 0);
  const totalFalseNegatives = scored.reduce((sum, s) => sum + s.falseNegatives, 0);
  const totalExpected = scored.reduce((sum, s) => sum + s.expectedFacts, 0);
  const totalAsserted = scored.reduce((sum, s) => sum + s.assertedFacts, 0);

  return {
    scenarios: scored,
    totalFalsePositives,
    totalFalseNegatives,
    totalExpected,
    totalAsserted,
    falsePositiveRate: totalAsserted === 0 ? 0 : totalFalsePositives / totalAsserted,
    falseNegativeRate: totalExpected === 0 ? 0 : totalFalseNegatives / totalExpected,
  };
}
