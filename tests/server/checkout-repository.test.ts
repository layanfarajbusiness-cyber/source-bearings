import { describe, expect, test } from "vitest";

import { checkoutRepository } from "@procli/analysis/cloud/checkout-repository";

describe("checkoutRepository", () => {
  test("rejects unsupported repository URLs before download", async () => {
    await expect(
      checkoutRepository({ repoUrl: "https://example.com/acme/app" }),
    ).rejects.toThrow(
      "Dashboard scans currently require a GitHub repository URL.",
    );
  });
});
