import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import {
  findMatchedSignals,
  hasAnySignal,
  hasRegexSignal,
} from "@procli/audit/patterns/shared/signal-utils";
import {
  hasAnySafetySignal,
  missingSafetySignal,
} from "@procli/audit/patterns/shared/safety-signals";
import {
  findBestLine,
  findRegexLine,
} from "@procli/audit/patterns/shared/line-finder";
import { inferConfidence } from "@procli/audit/patterns/shared/confidence";
import {
  hasAnyAuditRole,
  hasAuditRole,
  isLikelyPublicRoute,
  isTinyWrapper,
} from "@procli/audit/patterns/shared/file-role-guards";
import {
  redactKnownSecrets,
  redactSecret,
} from "@procli/shared/redaction";

function makeFile(roles: FileRole[]): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/users/route.ts",
    path: "src/app/api/users/route.ts",
    fileName: "route.ts",
    content: "export async function POST() {}",
    extension: ".ts",
    roles,
  };
}

describe("Audit V2 shared pattern utilities", () => {
  it("detects plain dangerous signals", () => {
    const content = "const token = 'sk_live_12345678901234567890';";

    expect(hasAnySignal(content, ["sk_live_", "gsk_"])).toBe(true);
    expect(findMatchedSignals(content, ["sk_live_", "gsk_"])).toEqual([
      "sk_live_",
    ]);
    expect(hasAnySignal(content, ["AKIA"])).toBe(false);
  });

  it("detects regex dangerous signals", () => {
    const content = "const key = 'AKIA1234567890ABCDEF';";

    expect(hasRegexSignal(content, [/AKIA[A-Z0-9]{16}/])).toBe(true);
    expect(hasRegexSignal(content, [/sk_live_[a-zA-Z0-9]{20,}/])).toBe(false);
  });

  it("detects present and missing safety signals", () => {
    const safeContent = "const key = process.env.STRIPE_SECRET_KEY;";
    const unsafeContent = "const key = 'sk_live_12345678901234567890';";

    expect(hasAnySafetySignal(safeContent, ["process.env"])).toBe(true);
    expect(missingSafetySignal(safeContent, ["process.env"])).toBe(false);

    expect(hasAnySafetySignal(unsafeContent, ["process.env"])).toBe(false);
    expect(missingSafetySignal(unsafeContent, ["process.env"])).toBe(true);
  });

  it("finds useful line numbers", () => {
    const content = [
      "const a = 1;",
      "const b = 2;",
      "const key = 'sk_live_12345678901234567890';",
    ].join("\n");

    expect(findBestLine(content, ["sk_live_"])).toBe(3);
    expect(findRegexLine(content, [/sk_live_[a-zA-Z0-9]{20,}/])).toBe(3);
    expect(findBestLine(content, ["missing"])).toBe(1);
  });

  it("infers confidence without hiding findings", () => {
    expect(inferConfidence({ hasKnownDangerousSignal: true })).toBe("high");

    expect(
      inferConfidence({
        hasKnownDangerousSignal: true,
        hasPossibleExternalSafety: true,
      }),
    ).toBe("medium");

    expect(
      inferConfidence({
        hasKnownDangerousSignal: true,
        isTinyWrapper: true,
      }),
    ).toBe("low");
  });

  it("checks file roles and route risk helpers", () => {
    const file = makeFile([FileRole.API_ROUTE, FileRole.SERVICE]);

    expect(hasAuditRole(file, FileRole.API_ROUTE)).toBe(true);
    expect(hasAuditRole(file, FileRole.PAGE)).toBe(false);
    expect(hasAnyAuditRole(file, [FileRole.PAGE, FileRole.SERVICE])).toBe(true);

    expect(isLikelyPublicRoute("src/app/api/health/route.ts")).toBe(true);
    expect(isLikelyPublicRoute("src/app/dashboard/page.tsx")).toBe(false);

    expect(isTinyWrapper("export { GET } from './handler';")).toBe(true);
    expect(
      isTinyWrapper(
        [
          "const a = 1;",
          "const b = 2;",
          "const c = 3;",
          "const d = 4;",
          "const e = 5;",
          "const f = 6;",
        ].join("\n"),
      ),
    ).toBe(false);
  });

  it("redacts secrets without exposing full values", () => {
    const secret = "sk_live_123456789012345678901234";
    const redacted = redactSecret(secret);

    expect(redacted).not.toContain(secret);
    expect(redacted).toContain("…");

    const content = `const key = "${secret}";`;
    const safe = redactKnownSecrets(content);

    expect(safe).not.toContain(secret);
    expect(safe).toContain("sk_liv");
  });
});
