import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { sensitiveConsoleLogV2Detector } from "@procli/audit/patterns/sensitive-console-log-detector-v2";

function makeFile(
  content: string,
  overrides: Partial<ClassifiedFile> = {},
): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/debug/route.ts",
    path: "src/app/api/debug/route.ts",
    fileName: "route.ts",
    extension: ".ts",
    content,
    roles: [FileRole.API_ROUTE],
    ...overrides,
  };
}

function detect(content: string) {
  return sensitiveConsoleLogV2Detector.detect(makeFile(content));
}

describe("P14-V2 Phase 6 sensitive-log semantic truth table", () => {
  describe("real console call identity", () => {
    it.each([
      ["console.log", "console.log(credentials);"],
      ["console.error", "console.error(credentials);"],
      ["console.warn", "console.warn(credentials);"],
      ["console.info", "console.info(credentials);"],
      ["console.debug", "console.debug(credentials);"],
    ])("detects sensitive runtime data passed to %s", (_name, content) => {
      const findings = detect(`
        const credentials = {
          accessToken: process.env.PROVIDER_ACCESS_TOKEN,
          refreshToken: process.env.PROVIDER_REFRESH_TOKEN,
        };

        ${content}
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });

    it("does not treat a custom object named console as the global console", () => {
      expect(
        detect(`
          const console = {
            error(value: unknown) {
              return value;
            },
          };

          const credentials = getCredentials();
          console.error(credentials);
        `),
      ).toEqual([]);
    });

    it("does not flag console syntax stored inside a string", () => {
      expect(
        detect(`
          export const example =
            "console.error({ token, password, session })";
        `),
      ).toEqual([]);
    });

    it("does not flag console syntax stored inside a regular expression", () => {
      expect(
        detect(`
          export const matcher =
            /console\\.(?:log|error|warn)\$begin:math:text$\(\?\:token\|password\)\\$end:math:text$/;
        `),
      ).toEqual([]);
    });
  });

  describe("safe static and operational arguments", () => {
    it.each([
      'console.log("token");',
      'console.error("Missing access token");',
      'console.warn("Password field was not supplied");',
      'console.info("Session cleanup completed");',
      'console.debug("Authorization check started");',
    ])("does not flag static diagnostic text: %s", (content) => {
      expect(detect(content)).toEqual([]);
    });

    it("does not flag static sensitive field-name metadata", () => {
      expect(
        detect(`
          console.log({
            requiredFields: ["email", "password", "token"],
            operation: "credential-validation",
          });
        `),
      ).toEqual([]);
    });

    it("does not flag safe IDs, counts, statuses, or booleans", () => {
      expect(
        detect(`
          console.log({
            userId: user.id,
            requestId,
            processedCount: records.length,
            success: true,
            status: response.status,
          });
        `),
      ).toEqual([]);
    });

    it("does not flag safe scalar properties extracted from sensitive objects", () => {
      expect(
        detect(`
          console.log({
            userId: user.id,
            sessionId: session.id,
            status: payment.status,
            itemCount: request.body.items.length,
          });
        `),
      ).toEqual([]);
    });

    it("does not flag explicitly redacted literal values", () => {
      expect(
        detect(`
          console.log({
            token: "[REDACTED]",
            password: "***",
            authorization: "<masked>",
            cookie: "[removed]",
          });
        `),
      ).toEqual([]);
    });

    it.each([
      "console.log(redactSecrets(credentials));",
      "console.error(maskToken(accessToken));",
      "console.warn(sanitizeLogPayload(request.body));",
      "console.info(toSafeLogObject(session));",
    ])(
      "does not flag recognized redaction or safe-log wrappers: %s",
      (content) => {
        expect(detect(content)).toEqual([]);
      },
    );

    it("does not flag hashes or lengths instead of raw values", () => {
      expect(
        detect(`
          console.log({
            tokenHash: hashToken(accessToken),
            passwordLength: password.length,
            bodySize: JSON.stringify(request.body).length,
          });
        `),
      ).toEqual([]);
    });
  });

  describe("complete sensitive runtime objects", () => {
    it.each([
      ["request object", "console.log(request);"],
      ["request body", "console.log(request.body);"],
      ["request headers", "console.log(request.headers);"],
      ["session object", "console.log(session);"],
      ["credentials object", "console.log(credentials);"],
      ["authentication result", "console.log(authResult);"],
      ["token response", "console.log(tokenResponse);"],
      ["cookie collection", "console.log(cookies);"],
    ])("detects logging the complete %s", (_label, content) => {
      const findings = detect(content);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });

    it("detects an object literal containing raw credentials", () => {
      const findings = detect(`
        console.error({
          email: user.email,
          password,
          accessToken,
          refreshToken,
        });
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
        confidence: "high",
      });
    });

    it("detects a complete authorization header value", () => {
      const findings = detect(`
        console.log(request.headers.get("authorization"));
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });

    it("detects complete cookies read from the request", () => {
      const findings = detect(`
        console.log(request.headers.get("cookie"));
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });
  });

  describe("aliases and destructuring", () => {
    it("detects a request-body alias passed to console", () => {
      const findings = detect(`
        const payload = request.body;
        console.log(payload);
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });

    it("detects a credentials alias passed to console", () => {
      const findings = detect(`
        const providerCredentials = credentials;
        const debugValue = providerCredentials;

        console.error(debugValue);
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });

    it("detects destructured raw credential values", () => {
      const findings = detect(`
        const {
          accessToken,
          refreshToken,
        } = tokenResponse;

        console.log(accessToken, refreshToken);
      `);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
      });
    });

    it("does not treat a safe destructured identifier as a credential dump", () => {
      expect(
        detect(`
          const { id, status } = payment;
          console.log(id, status);
        `),
      ).toEqual([]);
    });
  });

  describe("ambiguous logger calls", () => {
    it("does not confirm an unknown logger receiver merely from argument names", () => {
      expect(
        detect(`
          logger.info(credentials);
          auditLogger.error(session);
          telemetry.debug(request.body);
        `),
      ).toEqual([]);
    });

    it("does not flag detector metadata describing sensitive logging", () => {
      expect(
        detect(`
          export const detectorMetadata = {
            patternId: "P14-V2",
            dangerousSignals: [
              "console.log(token)",
              "console.error(request.body)",
            ],
          };

          console.log({
            patternId: detectorMetadata.patternId,
            signalCount: detectorMetadata.dangerousSignals.length,
          });
        `),
      ).toEqual([]);
    });
  });
});
