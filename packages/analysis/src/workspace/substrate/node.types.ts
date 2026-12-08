/**
 * Node taxonomy for the Assurance Graph (§1.1).
 *
 * Five node families, each a first-class type with provenance + evidence +
 * attached findings.
 */
import type {
  ElementConfidence,
  EvidenceLevel,
  Provenance,
} from "./provenance.types";

export type NodeFamily =
  | "product"
  | "frontend"
  | "backend"
  | "data"
  | "assurance";

export type ProductNodeType =
  | "business-capability"
  | "user-journey"
  | "acceptance-criterion";

export type FrontendNodeType =
  | "page"
  | "layout"
  | "component"
  | "component-definition"
  | "component-instance"
  | "form"
  | "action"
  | "state-store"
  | "hook"
  | "client-validator";

export type BackendNodeType =
  | "api-route"
  | "server-action"
  | "controller"
  | "service"
  | "worker"
  | "scheduled-job"
  | "queue-producer"
  | "queue-consumer"
  | "webhook";

export type DataNodeType =
  | "database"
  | "table"
  | "orm-model"
  | "cache"
  | "file-storage"
  | "external-api";

export type AssuranceNodeType =
  | "security-control"
  | "quality-finding"
  | "test"
  | "build"
  | "review"
  | "exception"
  | "ai-agent-claim";

export type NodeType =
  | ProductNodeType
  | FrontendNodeType
  | BackendNodeType
  | DataNodeType
  | AssuranceNodeType;

/** Lightweight reference from a node/edge to an attached finding (§7). */
export interface FindingRef {
  findingId: string;
  producer: "audit" | "quality";
  severity: "critical" | "high" | "medium" | "low" | "info";
  ruleId: string;
  title: string;
}

export interface GNode {
  id: string;
  family: NodeFamily;
  type: NodeType;
  /** Human-readable label (deterministic; see humanizer §7). */
  label: string;
  provenance: Provenance;
  evidence: EvidenceLevel;
  confidence: ElementConfidence;
  findings: FindingRef[];
  /** Free-form deterministic metadata (HTTP method, route pattern, etc.). */
  meta: Record<string, string | number | boolean>;
}

const NODE_FAMILY_BY_TYPE: Record<NodeType, NodeFamily> = {
  "business-capability": "product",
  "user-journey": "product",
  "acceptance-criterion": "product",
  page: "frontend",
  layout: "frontend",
  component: "frontend",
  "component-definition": "frontend",
  "component-instance": "frontend",
  form: "frontend",
  action: "frontend",
  "state-store": "frontend",
  hook: "frontend",
  "client-validator": "frontend",
  "api-route": "backend",
  "server-action": "backend",
  controller: "backend",
  service: "backend",
  worker: "backend",
  "scheduled-job": "backend",
  "queue-producer": "backend",
  "queue-consumer": "backend",
  webhook: "backend",
  database: "data",
  table: "data",
  "orm-model": "data",
  cache: "data",
  "file-storage": "data",
  "external-api": "data",
  "security-control": "assurance",
  "quality-finding": "assurance",
  test: "assurance",
  build: "assurance",
  review: "assurance",
  exception: "assurance",
  "ai-agent-claim": "assurance",
};

export function nodeFamilyForType(type: NodeType): NodeFamily {
  return NODE_FAMILY_BY_TYPE[type];
}

export function isNodeType(value: string): value is NodeType {
  return Object.prototype.hasOwnProperty.call(NODE_FAMILY_BY_TYPE, value);
}
