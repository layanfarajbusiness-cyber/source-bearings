/**
 * Route chart (the per-route detail view).
 *
 * `buildRouteCatalog` answers "what routes exist and how healthy is each?".
 * This module answers the follow-up: the user picks one route and gets the full
 * connected picture of it — who calls it, what controls guard it, what it reads
 * and writes, what tests cover it, which connections are broken, and every
 * Audit/Quality finding sitting on that path.
 *
 * It walks the graph outward from the route node in both directions (bounded
 * depth) and buckets each reachable element into a lane the renderer draws as a
 * flow: callers → [controls] → route → downstream (services / data / external /
 * tests). An `overlay` mode filters which findings surface, so the same chart
 * can be read as "just the security mistakes" or "just the quality mistakes".
 *
 * Pure read-model over a `WorkspaceResult`; adds no facts.
 */
import type { GNode, NodeFamily, NodeType } from "../substrate/node.types";
import type { GEdge, ConnStatus, EdgeType } from "../substrate/edge.types";
import type { EvidenceLevel, ElementConfidence, Provenance } from "../substrate/provenance.types";
import type { FindingSeverity } from "../substrate/finding.types";
import type { MapFlag } from "./flag-catalog";
import type {
  StyleBinding,
  StyleDeclaration,
  StyleIndex,
  StyleRule,
  StylesheetSummary,
} from "../substrate/style.types";
import type { WorkspaceResult } from "../pipeline.types";
import type {
  WorkspaceFindingAttachment,
  WorkspaceOverlayConfidence,
} from "./overlay-integration";
import { outgoingEdges, incomingEdges } from "../substrate/graph";
import { FINDING_SEVERITY_RANK } from "../substrate/finding.types";
import { buildRouteCatalog, type RouteSummary } from "./route-catalog";
import {
  buildRouteJourneyFromCatalog,
  type JourneyOptions,
  type RouteJourney,
} from "./route-journey";
import {
  displayPolicyForRule,
  primaryForRule,
} from "@procli/quality/rules/registry/display-policy";
import {
  meetsConfidenceFloor,
  meetsImpactFloor,
  type QualityMinimumConfidence,
  type QualityMinimumImpact,
} from "@procli/quality/rules/registry/display-policy.types";

export type RouteChartOverlay = "all" | "security" | "quality";

/**
 * Where a finding is allowed to appear in this chart.
 *
 * The chart used to have one bucket per producer, which meant `overlay=quality`
 * drew every Quality finding attached anywhere on the route — a missing README
 * and a database call inside a component rendered with the same weight, and 57
 * of the 165 rules are repository-scoped and cannot be a fact about a route at
 * all. This is the replacement: the surface is decided per finding, from the
 * rule's declared display policy plus the finding's own confidence and
 * severity.
 *
 * Nothing is discarded. A finding that is not `chart` is still on the chart
 * object, in the collection for its surface, with full provenance.
 */
export type ChartFindingSurface =
  | "chart"
  | "route-detail"
  | "repository-health"
  /** A duplicate of a stronger finding from the same rule family. */
  | "family-duplicate";

/** Which lane an element sits in relative to the selected route. */
export type ChartLane =
  | "caller"
  | "route"
  | "control"
  | "service"
  | "data"
  | "external"
  | "test"
  | "downstream";

export interface ChartFinding {
  findingId: string;
  producer: "audit" | "quality";
  ruleId: string;
  title: string;
  severity: FindingSeverity;
  bucket: "security" | "quality" | "other";
  file: string;
  startLine: number;
  endLine: number;
  /** Which surface this finding is allowed on. */
  surface: ChartFindingSurface;
  /**
   * Why it landed on that surface, in one sentence. Written for a reader
   * asking "why is this not on the chart?" — a policy that cannot answer that
   * is indistinguishable from a bug.
   */
  surfaceReason: string;
  /** True when the finding is a consequence a non-engineer can act on. */
  buyerVisible: boolean;
  /** Engine confidence, carried through unchanged. */
  confidence: WorkspaceOverlayConfidence;
  /** How Procli knows this, carried through unchanged. */
  evidenceTier: EvidenceLevel;
  /** Commit the finding was observed at. */
  commit: string;
  /** Every source range the finding cites. */
  sourceRanges: Provenance[];
  /** The rule whose finding this one lost to, when `surface` is a duplicate. */
  supersededBy?: string;
}

/**
 * What the CSS/code panel needs for one element: the styles applied to it, the
 * authored rules those styles resolve to, and the stylesheets involved.
 *
 * Declarations are carried as parsed `property: value` pairs rather than raw file
 * text, so the panel can render the rule exactly as written without the payload
 * ever containing an unbounded slice of source.
 */
export interface ChartNodeStyles {
  /** Every style applied to this element, in source order. */
  bindings: StyleBinding[];
  /** The authored rules those bindings resolve to, deduped. */
  rules: StyleRule[];
  /** Class tokens applied here, deduped and in source order. */
  classTokens: string[];
  /** Class tokens no stylesheet in the snapshot defines (utility classes). */
  utilityClasses: string[];
  /** Declarations written directly on the element or in a styled template. */
  ownDeclarations: StyleDeclaration[];
  /** Stylesheets this element's styles came from. */
  stylesheets: string[];
  summary: {
    bindings: number;
    rules: number;
    declarations: number;
    classTokens: number;
    utilityClasses: number;
    /** Bindings that resolved to no rule at all. */
    unresolved: number;
  };
}

export interface ChartNode {
  id: string;
  lane: ChartLane;
  family: NodeFamily;
  type: NodeType;
  label: string;
  file: string;
  startLine: number;
  endLine: number;
  evidence: EvidenceLevel;
  confidence: ElementConfidence;
  /** Hops from the route node (0 = the route itself). */
  depth: number;
  /**
   * Findings drawn on this element. Chart surface only — a renderer can mark
   * every one of these without deciding anything.
   */
  findings: ChartFinding[];
  /**
   * Everything else attached to this element: route-detail findings, repository
   * health facts, and family duplicates, each carrying the reason it is not
   * drawn. Present so that "not on the chart" never means "not available".
   */
  otherFindings: ChartFinding[];
  flags: string[];
  /**
   * The styles that govern this element's appearance. Empty when the element
   * applies none, or when the snapshot contained no stylesheet to resolve
   * against — never absent, so a panel never has to guess whether the field
   * exists.
   */
  styles: ChartNodeStyles;
}

export interface ChartEdge {
  id: string;
  from: string;
  to: string | null;
  type: EdgeType;
  status: ConnStatus;
  evidence: EvidenceLevel;
  reason: string | null;
  broken: boolean;
  /** Human labels of the endpoints, for renderers that don't hold the node map. */
  fromLabel: string;
  toLabel: string | null;
}

export interface RouteChartSummary {
  health: RouteSummary["health"];
  security: number;
  quality: number;
  critical: number;
  high: number;
  brokenConnections: number;
  missingAuth: boolean;
  /** Findings drawn on the flowchart. */
  chartVisible: number;
  /** Findings kept in the route's list but not drawn. */
  routeDetail: number;
  /** Project-wide facts that were attached to this route's elements. */
  repositoryHealth: number;
  /** Findings collapsed into a stronger member of the same rule family. */
  familyDuplicates: number;
  /** Findings phrased as a consequence a non-engineer can act on. */
  buyerVisible: number;
  /** Every finding attached anywhere on this route, across all surfaces. */
  attachedTotal: number;
}

export interface RouteChart {
  overlay: RouteChartOverlay;
  route: RouteSummary;
  /**
   * Where this route sits in the user's journey: the screens that lead to it,
   * the ones it leads to, and the transitions between them, lifted to route
   * level. Populated from the cross-route navigation facts (links, redirects,
   * form targets) — the graph the chart alone could not show.
   */
  journey: RouteJourney;
  routeNode: ChartNode;
  callers: ChartNode[];
  controls: ChartNode[];
  downstream: ChartNode[];
  tests: ChartNode[];
  edges: ChartEdge[];
  brokenConnections: ChartEdge[];
  /**
   * Findings drawn on the flowchart: Audit findings, and Quality findings from
   * rules that change how this route behaves, at high impact and non-degraded
   * confidence. Worst-first.
   */
  findings: ChartFinding[];
  /**
   * Quality findings that belong to this route but not on the flowchart —
   * how the code reads rather than how it behaves. Each carries the reason.
   */
  routeDetailFindings: ChartFinding[];
  /**
   * Project-wide facts (a missing README, a loose tsconfig) that attached to
   * an element on this route. Kept separate because they are true of the
   * repository, not of the route, and rendering them as route findings is
   * what made every route look equally bad.
   */
  repositoryHealthFindings: ChartFinding[];
  /**
   * Findings collapsed into a stronger member of the same rule family, each
   * naming the rule it lost to. Recorded rather than dropped: the finding is
   * real, it is just the same problem counted twice.
   */
  familyDuplicateFindings: ChartFinding[];
  /** The subset phrased as a consequence a non-engineer can act on. */
  buyerFindings: ChartFinding[];
  /**
   * Every finding attached to this route across all surfaces, worst-first.
   *
   * This is the completeness guarantee in one field: whatever the display
   * policy decides, nothing attached to the route leaves the chart object.
   */
  allFindings: ChartFinding[];
  /** Diagnostic flags anchored on any element in the chart. */
  flags: MapFlag[];
  /** Every stylesheet any element on this route resolves styles through. */
  stylesheets: StylesheetSummary[];
  summary: RouteChartSummary;
}

const AUTH_EDGE_TYPES = new Set<EdgeType>([
  "authenticatesThrough",
  "authenticated-by",
  "authorizes",
  "authorized-by",
  "ownership-checked-by",
  "validates",
  "validated-by",
  "sanitized-by",
  "rate-limited-by",
  "idempotency-protected-by",
  "feature-gated-by",
]);

const TEST_EDGE_TYPES = new Set<EdgeType>(["testedBy", "tested-by"]);

const UPSTREAM_EDGE_TYPES = new Set<EdgeType>([
  "calls",
  "submits-to",
  "invokes-server-action",
  "navigatesTo",
  "navigates-to",
  "triggers",
  "handles",
  "renders",
  "contains",
  "wraps",
]);

const MAX_DOWNSTREAM_DEPTH = 4;
const MAX_UPSTREAM_DEPTH = 3;

/**
 * Relationships whose unresolved target is a journey gap, not route breakage —
 * see the same list in `route-catalog.ts`, which must agree with this one or a
 * route's health and its chart would disagree about the same edge.
 */
const JOURNEY_EDGE_TYPES = new Set<EdgeType>(["navigatesTo", "navigates-to", "redirects-to"]);

function isBrokenEdge(edge: GEdge): boolean {
  if (JOURNEY_EDGE_TYPES.has(edge.type)) {
    return edge.status === "broken";
  }
  return (
    edge.status === "broken" ||
    edge.status === "unknown" ||
    (edge.to === null && edge.status !== "external" && edge.status !== "suppressed")
  );
}

function bucketFor(attachment: {
  isSecurityRisk: boolean;
  isCriticalQuality: boolean;
  producer: "audit" | "quality";
}): ChartFinding["bucket"] {
  if (attachment.isSecurityRisk) return "security";
  if (attachment.isCriticalQuality) return "quality";
  return attachment.producer === "audit" ? "security" : "quality";
}

function passesOverlay(bucket: ChartFinding["bucket"], overlay: RouteChartOverlay): boolean {
  if (overlay === "all") return true;
  if (overlay === "security") return bucket === "security";
  return bucket === "quality";
}

/** The overlay's assurance severity mapped onto the policy's impact floor. */
function attachmentImpactLevel(attachment: WorkspaceFindingAttachment): QualityMinimumImpact {
  switch (attachment.severity) {
    case "blocker":
    case "critical":
      return "blocker";
    case "high":
      return "high";
    case "medium":
      return "medium";
    default:
      return "advisory";
  }
}

/**
 * The overlay's four-level confidence mapped onto the policy's three levels.
 *
 * `strong` is the engine's `likely`, which is where the great majority of the
 * catalog sits; treating it as medium rather than high is what makes the
 * per-finding floor a demotion check rather than a second copy of the
 * rule-level bar.
 */
function attachmentConfidenceLevel(
  attachment: WorkspaceFindingAttachment,
): QualityMinimumConfidence {
  switch (attachment.confidence) {
    case "certain":
      return "high";
    case "strong":
    case "moderate":
      return "medium";
    default:
      return "low";
  }
}

type SurfaceDecision = {
  surface: ChartFindingSurface;
  reason: string;
  buyerVisible: boolean;
};

/**
 * Decides which surface one finding belongs on.
 *
 * Audit is untouched: Procli Audit is authoritative for security findings, so
 * an Audit finding keeps whatever standing the overlay gave it and goes on the
 * chart. Everything below applies to Quality only.
 *
 * The order matters. A rule that is off, or repository-scoped, is not a fact
 * about this route however severe the individual finding is — severity cannot
 * promote a missing README onto a flowchart. Only after scope is settled do
 * the finding's own confidence and severity get a say, and they can only
 * demote.
 */
function decideSurface(
  attachment: WorkspaceFindingAttachment,
  familyPrimaryOnNode: ReadonlyMap<string, string>,
): SurfaceDecision {
  if (attachment.producer !== "quality") {
    return {
      surface: "chart",
      reason: "Audit finding; Procli Audit is authoritative for security findings.",
      buyerVisible: false,
    };
  }

  const policy = displayPolicyForRule(attachment.ruleId);
  if (!policy) {
    return {
      surface: "route-detail",
      reason: `Rule ${attachment.ruleId} is not in the current registry, so no display policy applies. Kept in the route detail rather than drawn on the chart.`,
      buyerVisible: false,
    };
  }

  if (!policy.defaultEnabled || policy.displayTier === "off") {
    return {
      surface: "route-detail",
      reason: `Rule ${attachment.ruleId} is off by default because the engine declares its confidence as possible. Recorded, not surfaced.`,
      buyerVisible: false,
    };
  }

  if (policy.scope === "repository") {
    return {
      surface: "repository-health",
      reason: `Rule ${attachment.ruleId} is a project-wide fact with no route attribution, so it belongs to repository health rather than to this route.`,
      buyerVisible: false,
    };
  }

  const buyerVisible = policy.buyerVisible;

  // Family collapse: when a stronger member of the same family already fired
  // on this node, this finding is the same problem counted twice.
  const winner = familyPrimaryOnNode.get(policy.ruleFamily);
  if (winner && winner !== attachment.ruleId) {
    return {
      surface: "family-duplicate",
      reason: `The same problem is already reported on this element by ${winner}, the primary rule for the ${policy.ruleFamily} family.`,
      buyerVisible,
    };
  }

  if (policy.displayTier !== "chart") {
    return {
      surface: "route-detail",
      reason: `Rule ${attachment.ruleId} describes how the code reads rather than how the route behaves, so it belongs in the route's finding list rather than on the flowchart.`,
      buyerVisible,
    };
  }

  const confidence = attachmentConfidenceLevel(attachment);
  if (!meetsConfidenceFloor(confidence, policy.minimumConfidence)) {
    return {
      surface: "route-detail",
      reason: `This finding's confidence (${confidence}) is below the ${policy.minimumConfidence} floor the chart requires, so it is listed rather than drawn.`,
      buyerVisible,
    };
  }

  const impact = attachmentImpactLevel(attachment);
  if (!meetsImpactFloor(impact, policy.minimumImpact)) {
    return {
      surface: "route-detail",
      reason: `This finding's impact (${impact}) is below the ${policy.minimumImpact} floor the chart requires, so it is listed rather than drawn.`,
      buyerVisible,
    };
  }

  return {
    surface: "chart",
    reason: `Rule ${attachment.ruleId} changes how this route behaves, at ${impact} impact and ${confidence} confidence.`,
    buyerVisible,
  };
}

const EMPTY_NODE_STYLES: ChartNodeStyles = {
  bindings: [],
  rules: [],
  classTokens: [],
  utilityClasses: [],
  ownDeclarations: [],
  stylesheets: [],
  summary: {
    bindings: 0,
    rules: 0,
    declarations: 0,
    classTokens: 0,
    utilityClasses: 0,
    unresolved: 0,
  },
};

/** Collects the CSS panel for one element from the scan's style index. */
export function stylesForNode(styleIndex: StyleIndex, nodeId: string): ChartNodeStyles {
  const bindingIds = styleIndex.byBlockId[nodeId] ?? [];
  if (bindingIds.length === 0) {
    return EMPTY_NODE_STYLES;
  }
  const bindingById = new Map(styleIndex.bindings.map((binding) => [binding.id, binding]));
  const bindings: StyleBinding[] = [];
  for (const id of bindingIds) {
    const binding = bindingById.get(id);
    if (binding) {
      bindings.push(binding);
    }
  }

  const rules: StyleRule[] = [];
  const seenRules = new Set<string>();
  const classTokens: string[] = [];
  const utilityClasses: string[] = [];
  const ownDeclarations: StyleDeclaration[] = [];
  const stylesheets = new Set<string>();
  let unresolved = 0;

  for (const binding of bindings) {
    for (const ruleId of binding.ruleIds) {
      if (seenRules.has(ruleId)) continue;
      const rule = styleIndex.ruleById[ruleId];
      if (!rule) continue;
      seenRules.add(ruleId);
      rules.push(rule);
      stylesheets.add(rule.provenance.file);
    }
    if (binding.stylesheet) {
      stylesheets.add(binding.stylesheet);
    }
    if (binding.kind === "css-module" || binding.kind === "class-literal") {
      const token = binding.token.includes(".")
        ? binding.token.slice(binding.token.lastIndexOf(".") + 1)
        : binding.token;
      if (!classTokens.includes(token)) classTokens.push(token);
    }
    if (binding.kind === "utility-class") {
      if (!classTokens.includes(binding.token)) classTokens.push(binding.token);
      if (!utilityClasses.includes(binding.token)) utilityClasses.push(binding.token);
    }
    ownDeclarations.push(...binding.declarations);
    if (binding.ruleIds.length === 0 && binding.declarations.length === 0) {
      unresolved += 1;
    }
  }

  return {
    bindings,
    rules,
    classTokens,
    utilityClasses,
    ownDeclarations,
    stylesheets: [...stylesheets].sort(),
    summary: {
      bindings: bindings.length,
      rules: rules.length,
      declarations: ownDeclarations.length,
      classTokens: classTokens.length,
      utilityClasses: utilityClasses.length,
      unresolved,
    },
  };
}

function laneForNode(node: GNode, isControl: boolean, isTest: boolean): ChartLane {
  if (isControl) return "control";
  if (isTest) return "test";
  switch (node.family) {
    case "data":
      return "data";
    case "backend":
      return "service";
    default:
      return node.type === "external-api" ? "external" : "downstream";
  }
}

/**
 * Builds the detail chart for one route. Throws if the id is not a known route.
 */
export function buildRouteChart(
  result: WorkspaceResult,
  routeId: string,
  options: { overlay?: RouteChartOverlay; journey?: JourneyOptions } = {},
): RouteChart {
  const overlay = options.overlay ?? "all";
  const graph = result.graph;
  const overlayIndex = result.overlays;

  const catalog = buildRouteCatalog(result);
  const route = catalog.routes.find((r) => r.routeId === routeId);
  if (!route) {
    throw new Error(`Unknown route: ${routeId}`);
  }
  const routeGraphNode = graph.byId[routeId];
  if (!routeGraphNode) {
    throw new Error(`Route node not found in graph: ${routeId}`);
  }

  const flagsByNode = new Map<string, string[]>();
  const flagsInChart = new Map<string, MapFlag>();
  for (const flag of result.flags) {
    const list = flagsByNode.get(flag.anchorNodeId) ?? [];
    list.push(flag.code);
    flagsByNode.set(flag.anchorNodeId, list);
  }

  const commit = graph.scan.commit;

  /**
   * Every overlay-visible finding on a node, each labelled with the surface it
   * belongs on.
   *
   * Family collapse is resolved per node, not globally: two members of one
   * family firing on two different components are two problems, and only
   * findings sitting on the same element are the same problem counted twice.
   */
  const findingsForNode = (nodeId: string): ChartFinding[] => {
    const ids = overlayIndex.byBlockId[nodeId] ?? [];
    const attachments: WorkspaceFindingAttachment[] = [];
    for (const findingId of ids) {
      const attachment = overlayIndex.byFindingId[findingId];
      if (!attachment) continue;
      if (!passesOverlay(bucketFor(attachment), overlay)) continue;
      attachments.push(attachment);
    }

    // Which family member wins on this node. The declared primary wins when it
    // is present; otherwise the first member seen keeps the family, so a
    // family whose primary did not fire still collapses to one finding.
    const familyPrimaryOnNode = new Map<string, string>();
    for (const attachment of attachments) {
      if (attachment.producer !== "quality") continue;
      const policy = displayPolicyForRule(attachment.ruleId);
      if (!policy || policy.ruleFamily === attachment.ruleId) continue;
      const declaredPrimary = primaryForRule(attachment.ruleId);
      const current = familyPrimaryOnNode.get(policy.ruleFamily);
      if (attachment.ruleId === declaredPrimary) {
        familyPrimaryOnNode.set(policy.ruleFamily, attachment.ruleId);
      } else if (!current) {
        familyPrimaryOnNode.set(policy.ruleFamily, attachment.ruleId);
      }
    }

    const out: ChartFinding[] = [];
    for (const attachment of attachments) {
      const decision = decideSurface(attachment, familyPrimaryOnNode);
      out.push({
        findingId: attachment.findingId,
        producer: attachment.producer,
        ruleId: attachment.ruleId,
        title: attachment.title,
        severity: attachment.originalSeverity,
        bucket: bucketFor(attachment),
        file: attachment.location.file,
        startLine: attachment.location.startLine,
        endLine: attachment.location.endLine,
        surface: decision.surface,
        surfaceReason: decision.reason,
        buyerVisible: decision.buyerVisible,
        confidence: attachment.confidence,
        evidenceTier: attachment.evidenceTier,
        commit,
        sourceRanges: attachment.sourceRanges,
        ...(decision.surface === "family-duplicate"
          ? { supersededBy: familyPrimaryOnNode.get(
              displayPolicyForRule(attachment.ruleId)?.ruleFamily ?? "",
            ) }
          : {}),
      });
    }

    return out.sort(
      (a, b) => FINDING_SEVERITY_RANK[b.severity] - FINDING_SEVERITY_RANK[a.severity],
    );
  };

  const collectedEdges = new Map<string, ChartEdge>();
  const recordEdge = (edge: GEdge): void => {
    if (collectedEdges.has(edge.id)) return;
    collectedEdges.set(edge.id, {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      type: edge.type,
      status: edge.status,
      evidence: edge.evidence,
      reason: edge.reason,
      broken: isBrokenEdge(edge),
      fromLabel: graph.byId[edge.from]?.label ?? edge.from,
      toLabel: edge.to ? (graph.byId[edge.to]?.label ?? edge.to) : null,
    });
  };

  const toChartNode = (node: GNode, lane: ChartLane, depth: number): ChartNode => {
    const allNodeFindings = findingsForNode(node.id);
    return {
    id: node.id,
    lane,
    family: node.family,
    type: node.type,
    label: node.label,
    file: node.provenance.file,
    startLine: node.provenance.startLine,
    endLine: node.provenance.endLine,
    evidence: node.evidence,
    confidence: node.confidence,
    depth,
    findings: allNodeFindings.filter((finding) => finding.surface === "chart"),
    otherFindings: allNodeFindings.filter((finding) => finding.surface !== "chart"),
    flags: (flagsByNode.get(node.id) ?? []).sort(),
    styles: stylesForNode(result.styles, node.id),
    };
  };

  const visited = new Set<string>([routeId]);

  // --- Downstream (route -> services -> data / external / controls / tests) ---
  const controls: ChartNode[] = [];
  const tests: ChartNode[] = [];
  const downstream: ChartNode[] = [];
  const downQueue: Array<{ id: string; depth: number }> = [{ id: routeId, depth: 0 }];
  while (downQueue.length > 0) {
    const current = downQueue.shift() as { id: string; depth: number };
    if (current.depth >= MAX_DOWNSTREAM_DEPTH) continue;
    for (const edge of outgoingEdges(graph, current.id)) {
      recordEdge(edge);
      if (!edge.to) continue;
      if (visited.has(edge.to)) continue;
      const target = graph.byId[edge.to];
      if (!target) continue;
      visited.add(edge.to);
      const isControl = AUTH_EDGE_TYPES.has(edge.type) || target.type === "security-control";
      const isTest = TEST_EDGE_TYPES.has(edge.type) || target.type === "test";
      const lane = laneForNode(target, isControl, isTest);
      const chartNode = toChartNode(target, lane, current.depth + 1);
      if (isControl) controls.push(chartNode);
      else if (isTest) tests.push(chartNode);
      else downstream.push(chartNode);
      // Keep walking through services/controls, not through leaf data/tests.
      if (!isTest && target.family !== "data") {
        downQueue.push({ id: edge.to, depth: current.depth + 1 });
      }
    }
  }

  // --- Upstream callers (page/form/action -> route) ---
  const callers: ChartNode[] = [];
  const upQueue: Array<{ id: string; depth: number }> = [{ id: routeId, depth: 0 }];
  const upVisited = new Set<string>([routeId]);
  while (upQueue.length > 0) {
    const current = upQueue.shift() as { id: string; depth: number };
    if (current.depth >= MAX_UPSTREAM_DEPTH) continue;
    for (const edge of incomingEdges(graph, current.id)) {
      if (!UPSTREAM_EDGE_TYPES.has(edge.type)) continue;
      recordEdge(edge);
      const source = graph.byId[edge.from];
      if (!source || upVisited.has(edge.from)) continue;
      upVisited.add(edge.from);
      callers.push(toChartNode(source, "caller", current.depth + 1));
      upQueue.push({ id: edge.from, depth: current.depth + 1 });
    }
  }

  // Broken edges reachable directly from the route are always surfaced, even if
  // the loop above skipped their (null) targets.
  for (const edge of [...outgoingEdges(graph, routeId), ...incomingEdges(graph, routeId)]) {
    if (isBrokenEdge(edge)) recordEdge(edge);
  }

  const routeNode = toChartNode(routeGraphNode, "route", 0);

  // Aggregate flags for every element that made it into the chart.
  const chartNodeIds = new Set<string>([
    routeId,
    ...callers.map((n) => n.id),
    ...controls.map((n) => n.id),
    ...downstream.map((n) => n.id),
    ...tests.map((n) => n.id),
  ]);
  for (const flag of result.flags) {
    if (chartNodeIds.has(flag.anchorNodeId)) {
      flagsInChart.set(flag.code + ":" + flag.anchorNodeId, flag);
    }
  }

  // Every overlay-visible finding across the whole chart, deduped, worst-first,
  // then split by surface. Deduplication is by finding id, so a finding
  // attached to several elements is counted once.
  const allFindings = new Map<string, ChartFinding>();
  for (const chartNode of [routeNode, ...callers, ...controls, ...downstream, ...tests]) {
    for (const finding of [...chartNode.findings, ...chartNode.otherFindings]) {
      allFindings.set(finding.findingId, finding);
    }
  }
  const worstFirst = (left: ChartFinding, right: ChartFinding): number =>
    FINDING_SEVERITY_RANK[right.severity] - FINDING_SEVERITY_RANK[left.severity];
  const everyFinding = [...allFindings.values()].sort(worstFirst);

  const findings = everyFinding.filter((finding) => finding.surface === "chart");
  const routeDetailFindings = everyFinding.filter(
    (finding) => finding.surface === "route-detail",
  );
  const repositoryHealthFindings = everyFinding.filter(
    (finding) => finding.surface === "repository-health",
  );
  const familyDuplicateFindings = everyFinding.filter(
    (finding) => finding.surface === "family-duplicate",
  );
  const buyerFindings = everyFinding.filter((finding) => finding.buyerVisible);

  const edges = [...collectedEdges.values()].sort((a, b) => a.id.localeCompare(b.id));
  const brokenConnections = edges.filter((edge) => edge.broken);

  const summary: RouteChartSummary = {
    health: route.health,
    // Counts describe what the chart draws, so they match what a reader sees.
    // The full counts are one `.length` away on the other collections.
    security: findings.filter((f) => f.bucket === "security").length,
    quality: findings.filter((f) => f.bucket === "quality").length,
    critical: findings.filter((f) => f.severity === "critical").length,
    high: findings.filter((f) => f.severity === "high").length,
    brokenConnections: brokenConnections.length,
    missingAuth:
      (route.kind === "api-route" || route.kind === "webhook") &&
      !route.isPublic &&
      controls.length === 0,
    chartVisible: findings.length,
    routeDetail: routeDetailFindings.length,
    repositoryHealth: repositoryHealthFindings.length,
    familyDuplicates: familyDuplicateFindings.length,
    buyerVisible: buyerFindings.length,
    attachedTotal: everyFinding.length,
  };

  // The stylesheets any element on this chart resolves through, so the CSS panel
  // can name its sources without walking every node.
  const chartStylesheetFiles = new Set<string>();
  for (const chartNode of [routeNode, ...callers, ...controls, ...downstream, ...tests]) {
    for (const file of chartNode.styles.stylesheets) {
      chartStylesheetFiles.add(file);
    }
  }
  const stylesheets = result.styles.stylesheets.filter((sheet) =>
    chartStylesheetFiles.has(sheet.file),
  );

  return {
    overlay,
    route,
    journey: buildRouteJourneyFromCatalog({
      result,
      catalog,
      routeId,
      options: options.journey,
    }),
    routeNode,
    callers: callers.sort((a, b) => a.label.localeCompare(b.label)),
    controls: controls.sort((a, b) => a.label.localeCompare(b.label)),
    downstream: downstream.sort((a, b) => a.depth - b.depth || a.label.localeCompare(b.label)),
    tests: tests.sort((a, b) => a.label.localeCompare(b.label)),
    edges,
    brokenConnections,
    findings,
    routeDetailFindings,
    repositoryHealthFindings,
    familyDuplicateFindings,
    buyerFindings,
    allFindings: everyFinding,
    flags: [...flagsInChart.values()].sort((a, b) => a.code.localeCompare(b.code)),
    stylesheets,
    summary,
  };
}
