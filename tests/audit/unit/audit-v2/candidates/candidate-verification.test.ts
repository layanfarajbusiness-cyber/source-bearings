import { describe, expect, it } from "vitest";
import {
  createCandidateCheck,
  decideAuditCandidate,
  isConfirmedCandidate,
  isManualReviewCandidate,
  isSuppressedCandidate,
  type AuditDetectionCandidate,
} from "@procli/audit/candidates/candidate-verification";

const candidate: AuditDetectionCandidate = {
  patternId: "P06-V2",
  filePath: "src/app/api/orders/route.ts",
  line: 12,
  signal: "Request-controlled record ID reaches an object lookup",
  sourceType: "dataflow",
};

describe("audit candidate verification", () => {
  it("confirms a candidate only when every required check passes", () => {
    const result = decideAuditCandidate(
      candidate,
      {
        checks: [
          createCandidateCheck(
            "runtime_context",
            "verified",
            "The lookup executes inside the request handler.",
          ),
          createCandidateCheck(
            "source_type",
            "verified",
            "The ID originates from route parameters.",
          ),
          createCandidateCheck(
            "call_identity",
            "verified",
            "The call is a database object lookup.",
          ),
          createCandidateCheck(
            "file_role",
            "verified",
            "The file is an API route.",
          ),
          createCandidateCheck(
            "reachability",
            "verified",
            "The source reaches the lookup sink.",
          ),
        ],
        supportingEvidence: [
          "Request parameter params.id reaches prisma.order.findUnique().",
        ],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: [
          "runtime_context",
          "source_type",
          "call_identity",
          "file_role",
          "reachability",
        ],
      },
    );

    expect(result.decision).toBe("confirmed");
    expect(isConfirmedCandidate(result)).toBe(true);
    expect(result.reasons).toContain(
      "Support: Request parameter params.id reaches prisma.order.findUnique().",
    );
  });

  it("sends a credible but incomplete candidate to manual review", () => {
    const result = decideAuditCandidate(
      candidate,
      {
        checks: [
          createCandidateCheck("runtime_context", "verified"),
          createCandidateCheck("source_type", "verified"),
          createCandidateCheck("call_identity", "verified"),
          createCandidateCheck("file_role", "verified"),
          createCandidateCheck(
            "reachability",
            "unverified",
            "The helper implementation could not be resolved.",
          ),
        ],
        supportingEvidence: [],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: [
          "runtime_context",
          "source_type",
          "call_identity",
          "file_role",
          "reachability",
        ],
      },
    );

    expect(result.decision).toBe("manual_review");
    expect(isManualReviewCandidate(result)).toBe(true);
    expect(result.reasons.join("\n")).toContain(
      "helper implementation could not be resolved",
    );
  });

  it("suppresses a candidate when strong contradictory evidence exists", () => {
    const result = decideAuditCandidate(
      candidate,
      {
        checks: [
          createCandidateCheck("runtime_context", "verified"),
          createCandidateCheck("source_type", "verified"),
          createCandidateCheck("call_identity", "verified"),
          createCandidateCheck("file_role", "verified"),
          createCandidateCheck("reachability", "verified"),
        ],
        supportingEvidence: ["A request-derived ID reaches a lookup."],
        contradictoryEvidence: [
          "The same query is scoped by the authenticated owner ID.",
        ],
      },
      {
        requiredChecks: [
          "runtime_context",
          "source_type",
          "call_identity",
          "file_role",
          "reachability",
        ],
      },
    );

    expect(result.decision).toBe("suppressed");
    expect(isSuppressedCandidate(result)).toBe(true);
  });

  it("suppresses a candidate when a required check is contradicted", () => {
    const result = decideAuditCandidate(
      candidate,
      {
        checks: [
          createCandidateCheck("runtime_context", "verified"),
          createCandidateCheck("source_type", "verified"),
          createCandidateCheck(
            "call_identity",
            "contradicted",
            "The matched update() call belongs to a cryptographic hash.",
          ),
          createCandidateCheck("file_role", "verified"),
          createCandidateCheck("reachability", "verified"),
        ],
        supportingEvidence: [],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: [
          "runtime_context",
          "source_type",
          "call_identity",
          "file_role",
          "reachability",
        ],
      },
    );

    expect(result.decision).toBe("suppressed");
    expect(result.reasons.join("\n")).toContain("cryptographic hash");
  });

  it("does not confirm raw text evidence by default", () => {
    const result = decideAuditCandidate(
      {
        ...candidate,
        sourceType: "text_fallback",
      },
      {
        checks: [
          createCandidateCheck("runtime_context", "verified"),
          createCandidateCheck("source_type", "verified"),
        ],
        supportingEvidence: [],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: ["runtime_context", "source_type"],
      },
    );

    expect(result.decision).toBe("manual_review");
    expect(result.reasons).toContain(
      "Text-only evidence is insufficient for a confirmed finding.",
    );
  });

  it("can suppress incomplete candidates instead of exposing manual review", () => {
    const result = decideAuditCandidate(
      candidate,
      {
        checks: [createCandidateCheck("file_role", "verified")],
        supportingEvidence: [],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: ["file_role", "reachability"],
        allowManualReview: false,
      },
    );

    expect(result.decision).toBe("suppressed");
  });

  it("supports checks that do not apply to a detector", () => {
    const result = decideAuditCandidate(
      {
        patternId: "P03-V2",
        filePath: ".env.local",
        line: 1,
        signal: "Environment file is not ignored",
        sourceType: "structured_config",
      },
      {
        checks: [
          createCandidateCheck("runtime_context", "not_applicable"),
          createCandidateCheck("source_type", "verified"),
          createCandidateCheck("call_identity", "not_applicable"),
          createCandidateCheck("file_role", "verified"),
          createCandidateCheck("reachability", "not_applicable"),
        ],
        supportingEvidence: [
          ".env.local exists and no matching ignore rule was found.",
        ],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: [
          "runtime_context",
          "source_type",
          "call_identity",
          "file_role",
          "reachability",
        ],
      },
    );

    expect(result.decision).toBe("confirmed");
  });

  it("does not confirm when a required check was never evaluated", () => {
    const result = decideAuditCandidate(
      candidate,
      {
        checks: [createCandidateCheck("file_role", "verified")],
        supportingEvidence: [],
        contradictoryEvidence: [],
      },
      {
        requiredChecks: ["file_role", "reachability"],
      },
    );

    expect(result.decision).toBe("manual_review");
    expect(result.reasons).toContain(
      "Required check reachability was not evaluated.",
    );
  });
});
