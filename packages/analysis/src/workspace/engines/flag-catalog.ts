/**
 * Highest-value flag catalog (§18) — the tells of unfinished AI work. Each flag
 * is deterministic, evidence-backed, attaches to a node/path, and carries a
 * plain "why it matters". These are computed purely from the graph.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { incomingEdges, outgoingEdges } from "../substrate/graph";
import type { ReconciliationRow } from "./reconciliation.types";
import type { ClaimEvaluation } from "./claim-verification";

export type FlagCode =
  | "dead-action"
  | "call-without-route"
  | "method-mismatch"
  | "request-shape-conflict"
  | "response-shape-mismatch"
  | "write-without-validation"
  | "private-route-without-auth"
  | "query-without-ownership"
  | "route-without-caller"
  | "async-without-error-state"
  | "false-success"
  | "async-without-loading-state"
  | "production-mock-data"
  | "undocumented-env-var"
  | "requirement-without-implementation"
  | "ai-claim-incomplete";

export interface MapFlag {
  code: FlagCode;
  severity: "critical" | "high" | "medium" | "low" | "advisory";
  anchorNodeId: string;
  message: string;
  whyItMatters: string;
  evidence: string[];
}

export interface DetectFlagsOptions {
  /** Env var names documented in `.env.example`/config (§L undocumented-env). */
  documentedEnv?: string[];
}

export function detectFlags(
  graph: AssuranceGraph,
  options: DetectFlagsOptions = {},
): MapFlag[] {
  const flags: MapFlag[] = [];
  const documented = new Set(options.documentedEnv ?? []);

  for (const node of graph.nodes) {
    const out = outgoingEdges(graph, node.id);

    // Success shown before backend confirmation (fire-and-forget + success UI).
    if (node.meta.falseSuccess === true) {
      flags.push({
        code: "false-success",
        severity: "high",
        anchorNodeId: node.id,
        message: `${node.label} shows success before the backend confirms it.`,
        whyItMatters:
          "The UI tells the user an action succeeded while the request may still fail — the classic false-success bug.",
        evidence: [node.id],
      });
    }

    // Async path with no loading state.
    if (node.meta.asyncNoLoadingState === true) {
      flags.push({
        code: "async-without-loading-state",
        severity: "low",
        anchorNodeId: node.id,
        message: `${node.label} performs an async call with no loading state.`,
        whyItMatters:
          "Without a pending indicator the UI looks frozen and users double-submit.",
        evidence: [node.id],
      });
    }

    // Production path still using mock data.
    if (node.meta.usesMockData === true) {
      flags.push({
        code: "production-mock-data",
        severity: "high",
        anchorNodeId: node.id,
        message: `${node.label} still returns hardcoded mock/placeholder data.`,
        whyItMatters:
          "A production path wired to mock data looks finished but never touches real state.",
        evidence: [node.id],
      });
    }

    // Env var referenced but not documented.
    const envRefs = String(node.meta.envRefs ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
    for (const name of envRefs) {
      if (!documented.has(name)) {
        flags.push({
          code: "undocumented-env-var",
          severity: "low",
          anchorNodeId: node.id,
          message: `Env var ${name} is used but not documented.`,
          whyItMatters:
            "An undocumented required env var breaks the app in a fresh deployment with no hint why.",
          evidence: [node.id],
        });
      }
    }

    // Dead action: a frontend action/form with no calls/navigatesTo edge.
    if (
      (node.type === "action" || node.type === "form") &&
      !out.some((e) =>
        e.type === "calls" ||
        e.type === "navigatesTo" ||
        e.type === "navigates-to" ||
        e.type === "handles" ||
        e.type === "submits-to" ||
        e.type === "invokes-server-action"
      )
    ) {
      flags.push({
        code: "dead-action",
        severity: "high",
        anchorNodeId: node.id,
        message: `${node.label} has no effective handler.`,
        whyItMatters:
          "A button/form that triggers nothing looks finished but does nothing when clicked.",
        evidence: [node.id],
      });
    }

    // Async-without-error-state recorded via meta flag on the node.
    if (node.meta.asyncNoErrorState === true) {
      flags.push({
        code: "async-without-error-state",
        severity: "medium",
        anchorNodeId: node.id,
        message: `${node.label} performs an async call with no error state.`,
        whyItMatters:
          "A failed request shows nothing to the user; the UI silently misleads.",
        evidence: [node.id],
      });
    }

    // Route with no in-repo caller (advisory — may be a public/webhook entry).
    // Server actions are reached by form submissions / server-action invocations,
    // not `calls`, so those incoming edges count as callers too.
    if (
      (node.type === "api-route" || node.type === "server-action") &&
      incomingEdges(graph, node.id).filter(
        (e) =>
          e.type === "calls" ||
          e.type === "invokes-server-action" ||
          e.type === "submits-to",
      ).length === 0 &&
      node.meta.publicEntry !== true
    ) {
      flags.push({
        code: "route-without-caller",
        severity: "advisory",
        anchorNodeId: node.id,
        message: `${node.label} has no in-repo caller.`,
        whyItMatters:
          "An endpoint nothing calls is either dead code or an undocumented external surface.",
        evidence: [node.id],
      });
    }
  }

  for (const edge of graph.edges) {
    if (edge.type !== "calls") {
      continue;
    }
    if (edge.status === "broken") {
      const isMethod = (edge.reason ?? "").toLowerCase().includes("method");
      const isRequestShape = (edge.reason ?? "").toLowerCase().includes("payload");
      const isResponseShape = (edge.reason ?? "").toLowerCase().includes("return type");
      const code: FlagCode = isMethod
        ? "method-mismatch"
        : isRequestShape
          ? "request-shape-conflict"
          : isResponseShape
            ? "response-shape-mismatch"
            : "call-without-route";
      flags.push({
        code,
        severity: "high",
        anchorNodeId: edge.from,
        message: edge.reason ?? "Frontend call does not reach a valid backend route.",
        whyItMatters:
          "The frontend calls a backend that will reject or 404 the request at runtime.",
        evidence: [edge.id],
      });
    }

    // Write without validation / private route without auth / query without
    // ownership are surfaced from assurance flags recorded on the edge.
    const flagCodes = new Set(
      String(edge.meta.assuranceFlags ?? "")
        .split(",")
        .map((code) => code.trim())
        .filter((code) => code.length > 0),
    );
    if (flagCodes.has("no-validation") && edge.to) {
      flags.push({
        code: "write-without-validation",
        severity: "medium",
        anchorNodeId: edge.from,
        message: "Untrusted input reaches the backend without validation.",
        whyItMatters: "Unvalidated input is the root of injection and data-integrity bugs.",
        evidence: [edge.id],
      });
    }
    if (flagCodes.has("no-auth")) {
      flags.push({
        code: "private-route-without-auth",
        severity: "high",
        anchorNodeId: edge.from,
        message: "A private path does not verify identity.",
        whyItMatters: "Anyone can call a protected endpoint without signing in.",
        evidence: [edge.id],
      });
    }
    if (flagCodes.has("no-authorization")) {
      flags.push({
        code: "query-without-ownership",
        severity: "high",
        anchorNodeId: edge.from,
        message: "An object is accessed with no ownership/role check.",
        whyItMatters: "One user can read or modify another user's records (IDOR).",
        evidence: [edge.id],
      });
    }
    if (flagCodes.has("no-error-state")) {
      flags.push({
        code: "async-without-error-state",
        severity: "medium",
        anchorNodeId: edge.from,
        message: "The UI does not handle a rejected/error backend response.",
        whyItMatters:
          "A failed request shows nothing to the user; the UI silently misleads.",
        evidence: [edge.id],
      });
    }
  }

  // Deterministic ordering.
  return flags.sort((a, b) => {
    if (a.anchorNodeId !== b.anchorNodeId) {
      return a.anchorNodeId < b.anchorNodeId ? -1 : 1;
    }
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });
}

/**
 * Flags derived from the intended-vs-actual and claim verdicts (§L). These have
 * no graph node to anchor to, so they anchor to the requirement/claim id.
 */
export function verdictFlags(input: {
  reconciliation: ReconciliationRow[];
  claims: ClaimEvaluation[];
}): MapFlag[] {
  const flags: MapFlag[] = [];

  for (const row of input.reconciliation) {
    if (row.state === "intended-but-absent" && row.requirementId) {
      flags.push({
        code: "requirement-without-implementation",
        severity: "high",
        anchorNodeId: `requirement:${row.requirementId}`,
        message: `Requirement "${row.capability}" has no implementation.`,
        whyItMatters:
          "A promised capability that binds to no code was never built — the gap between contract and reality.",
        evidence: [],
      });
    }
  }

  for (const claim of input.claims) {
    if (claim.verdict !== "supported") {
      flags.push({
        code: "ai-claim-incomplete",
        severity: claim.verdict === "unsupported" ? "high" : "medium",
        anchorNodeId: `claim:${claim.claimId}`,
        message: `AI claim ${claim.claimId} is ${claim.verdict} (${claim.unmetItems.length} unmet).`,
        whyItMatters:
          "The agent asserted work is done that the graph cannot substantiate.",
        evidence: [],
      });
    }
  }

  return flags.sort((a, b) =>
    a.anchorNodeId < b.anchorNodeId ? -1 : a.anchorNodeId > b.anchorNodeId ? 1 : 0,
  );
}
