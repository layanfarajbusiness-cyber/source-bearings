/**
 * Claim template catalog (§10). Each known claim type maps to a checklist of
 * required graph facts. A template requirement is evaluated against the graph;
 * the verdict is deterministic once the template is chosen.
 *
 * A required item is expressed as a predicate over the graph so evaluation stays
 * pure — no AI, no fabricated evidence.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import type { EdgeType } from "../substrate/edge.types";

export interface ClaimRequirement {
  key: string;
  description: string;
  /** True when the graph satisfies this required fact. */
  satisfied: (graph: AssuranceGraph) => boolean;
}

export interface ClaimTemplate {
  id: string;
  /** Keywords used for inferred binding when no explicit templateId is given. */
  keywords: string[];
  title: string;
  requirements: ClaimRequirement[];
}

function hasNodeType(graph: AssuranceGraph, type: GNode["type"]): boolean {
  return graph.nodes.some((node) => node.type === type);
}

function hasEdgeType(graph: AssuranceGraph, type: EdgeType): boolean {
  return graph.edges.some((edge) => edge.type === type);
}

function hasRuntimeVerifiedEdge(graph: AssuranceGraph): boolean {
  return graph.edges.some(
    (edge) => edge.status === "runtime-verified" || edge.evidence === "runtime",
  );
}

function hasNodeLabelMatch(graph: AssuranceGraph, needle: string): boolean {
  const n = needle.toLowerCase();
  return graph.nodes.some((node) =>
    `${node.label} ${node.provenance.file}`.toLowerCase().includes(n),
  );
}

export const CLAIM_TEMPLATES: ClaimTemplate[] = [
  {
    id: "authentication-implemented",
    keywords: ["auth", "authentication", "login", "sign in", "signin"],
    title: "Authentication is fully implemented",
    requirements: [
      {
        key: "login-page",
        description: "A login page exists",
        satisfied: (g) => hasNodeLabelMatch(g, "login") || hasNodeLabelMatch(g, "sign in"),
      },
      {
        key: "auth-endpoint",
        description: "An auth endpoint exists",
        satisfied: (g) =>
          hasNodeType(g, "api-route") || hasNodeType(g, "server-action"),
      },
      {
        key: "credentials-validated",
        description: "Credentials are validated",
        satisfied: (g) => hasEdgeType(g, "validates"),
      },
      {
        key: "session-verified",
        description: "Protected routes verify identity",
        satisfied: (g) => hasEdgeType(g, "authenticatesThrough"),
      },
      {
        key: "integration-test",
        description: "An integration/E2E test exercises the path",
        satisfied: hasRuntimeVerifiedEdge,
      },
    ],
  },
  {
    id: "authorization-implemented",
    keywords: ["authorization", "ownership", "rbac", "permission", "access control"],
    title: "Authorization/ownership is enforced",
    requirements: [
      {
        key: "protected-endpoint",
        description: "A protected endpoint exists",
        satisfied: (g) => hasNodeType(g, "api-route"),
      },
      {
        key: "ownership-check",
        description: "Object ownership/role is checked",
        satisfied: (g) => hasEdgeType(g, "authorizes"),
      },
      {
        key: "integration-test",
        description: "An integration/E2E test exercises the path",
        satisfied: hasRuntimeVerifiedEdge,
      },
    ],
  },
  {
    id: "input-validated",
    keywords: ["validation", "validated", "input", "sanitize", "zod", "schema"],
    title: "Untrusted input is validated",
    requirements: [
      {
        key: "validator-present",
        description: "Validation runs on untrusted input",
        satisfied: (g) => hasEdgeType(g, "validates"),
      },
      {
        key: "endpoint-present",
        description: "The validated endpoint exists",
        satisfied: (g) =>
          hasNodeType(g, "api-route") || hasNodeType(g, "server-action"),
      },
    ],
  },
  {
    id: "persistence-implemented",
    keywords: ["database", "persist", "saved", "stored", "prisma", "supabase"],
    title: "Data is persisted",
    requirements: [
      {
        key: "write-edge",
        description: "A write to storage exists",
        satisfied: (g) => hasEdgeType(g, "writes"),
      },
      {
        key: "data-node",
        description: "A table/model exists",
        satisfied: (g) => hasNodeType(g, "table") || hasNodeType(g, "orm-model"),
      },
    ],
  },
];

export function findTemplateById(id: string): ClaimTemplate | undefined {
  return CLAIM_TEMPLATES.find((template) => template.id === id);
}

/** Keyword-matches a claim to a template. Returns undefined if none match. */
export function inferTemplate(claimText: string): ClaimTemplate | undefined {
  const text = claimText.toLowerCase();
  // Deterministic: first template (catalog order) with a keyword hit wins.
  for (const template of CLAIM_TEMPLATES) {
    if (template.keywords.some((keyword) => text.includes(keyword))) {
      return template;
    }
  }
  return undefined;
}
