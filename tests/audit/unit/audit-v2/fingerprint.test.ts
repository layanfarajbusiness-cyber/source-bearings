import { describe, expect, it } from "vitest";
import { createAuditFindingFingerprint } from "@procli/audit/findings/fingerprint";

describe("audit finding fingerprints", () => {
  it("returns the same fingerprint for the same finding input", () => {
    const input = {
      ruleId: "P18-V2",
      file: "src/app/auth/callback/route.ts",
      evidence:
        "Source: searchParams.get('next'); Sink: NextResponse.redirect(next); Missing: allowlist",
      line: 19,
    };

    expect(createAuditFindingFingerprint(input)).toBe(
      createAuditFindingFingerprint(input),
    );
  });

  it("does not change when the absolute repository root changes", () => {
    const first = createAuditFindingFingerprint({
      ruleId: "P18-V2",
      rootDir: "C:/tmp/repo-one",
      file: "C:/tmp/repo-one/src/app/auth/callback/route.ts",
      evidence: "Source: next; Sink: redirect; Missing: allowlist",
      line: 19,
    });
    const second = createAuditFindingFingerprint({
      ruleId: "P18-V2",
      rootDir: "D:/work/repo-two",
      file: "D:/work/repo-two/src/app/auth/callback/route.ts",
      evidence: "Source: next; Sink: redirect; Missing: allowlist",
      line: 19,
    });

    expect(first).toBe(second);
  });

  it("changes when materially different evidence is present", () => {
    const base = {
      ruleId: "P18-V2",
      file: "src/app/auth/callback/route.ts",
      line: 19,
    };

    expect(
      createAuditFindingFingerprint({
        ...base,
        evidence: "Source: next; Sink: redirect; Missing: allowlist",
      }),
    ).not.toBe(
      createAuditFindingFingerprint({
        ...base,
        evidence: "Source: returnTo; Sink: redirect; Missing: allowlist",
      }),
    );
  });

  it("changes when the rule or file changes", () => {
    const base = {
      evidence: "Source: next; Sink: redirect; Missing: allowlist",
      line: 19,
    };

    const original = createAuditFindingFingerprint({
      ...base,
      ruleId: "P18-V2",
      file: "src/app/auth/callback/route.ts",
    });

    expect(
      createAuditFindingFingerprint({
        ...base,
        ruleId: "P19-V2",
        file: "src/app/auth/callback/route.ts",
      }),
    ).not.toBe(original);
    expect(
      createAuditFindingFingerprint({
        ...base,
        ruleId: "P18-V2",
        file: "src/app/api/search/route.ts",
      }),
    ).not.toBe(original);
  });

  it("does not churn when only the line number changes and evidence is stable", () => {
    const input = {
      ruleId: "P18-V2",
      file: "src/app/auth/callback/route.ts",
      evidence: "Source: next; Sink: redirect; Missing: allowlist",
    };

    expect(createAuditFindingFingerprint({ ...input, line: 19 })).toBe(
      createAuditFindingFingerprint({ ...input, line: 23 }),
    );
  });
});
