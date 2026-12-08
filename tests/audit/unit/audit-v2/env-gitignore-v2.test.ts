import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { envGitignoreV2Detector } from "@procli/audit/patterns/env-gitignore-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  target: string;
  files: ClassifiedFile[];
  severity?: string;
  confidence?: string;
  status?: "found" | "low_confidence";
  evidence?: string;
};

function makeFile(
  fileName: string,
  content: string,
  roles: FileRole[] = [FileRole.CONFIG],
): ClassifiedFile {
  const name = fileName.split(/[\\/]/).at(-1) ?? fileName;

  return {
    absolutePath: `/repo/${fileName}`,
    path: fileName,
    fileName: name,
    content,
    extension: name,
    roles,
  };
}

function findTarget(files: ClassifiedFile[], target: string): ClassifiedFile {
  const file = files.find((candidate) => candidate.path === target);

  if (!file) {
    throw new Error(`Missing fixture target ${target}`);
  }

  return file;
}

function detectFixture(fixture: Fixture) {
  return envGitignoreV2Detector.detect(
    findTarget(fixture.files, fixture.target),
    fixture.files,
  );
}

function expectFinding(fixture: Fixture): void {
  const findings = detectFixture(fixture);

  expect(findings, fixture.name).toHaveLength(1);
  expect(findings[0]).toMatchObject({
    status: fixture.status ?? "found",
    patternId: "P03-V2",
    confidence: fixture.confidence ?? "high",
  });

  if (fixture.severity) {
    expect(findings[0]?.severity).toBe(fixture.severity);
  }

  expect(findings[0]?.evidence).toContain("SEC-SECRETS-ENV-IGNORE-001");
  expect(findings[0]?.evidence).toContain("envFile=");
  expect(findings[0]?.evidence).toContain("problem=");
  expect(findings[0]?.evidence).toContain("recommendation=");

  if (fixture.evidence) {
    expect(findings[0]?.evidence).toContain(fixture.evidence);
  }
}

function expectQuiet(fixture: Fixture): void {
  expect(detectFixture(fixture), fixture.name).toEqual([]);
}

describe("P03-V2 Rule Accuracy Pack 005 environment file ignore detector", () => {
  describe("positive corpus", () => {
    const positiveFixtures: Fixture[] = [
      {
        name: "committed .env file exists",
        target: ".env",
        files: [makeFile(".env", "SECRET=value")],
        severity: "high",
        evidence: ".env",
      },
      {
        name: "committed .env.local file exists",
        target: ".env.local",
        files: [makeFile(".env.local", "SECRET=value")],
        severity: "high",
      },
      {
        name: "committed .env.production file exists",
        target: ".env.production",
        files: [
          makeFile(
            ".env.production",
            "DATABASE_URL=postgres://db.internal/prod",
          ),
        ],
        severity: "critical",
      },
      {
        name: "committed .env.prod file exists",
        target: ".env.prod",
        files: [makeFile(".env.prod", "PAYMENT_SECRET=prod-secret-value")],
        severity: "critical",
      },
      {
        name: "committed .env.secrets file exists",
        target: ".env.secrets",
        files: [makeFile(".env.secrets", "API_TOKEN=prod-secret-value")],
        severity: "critical",
      },
      {
        name: "root .gitignore missing env ignore while repo references .env",
        target: "package.json",
        files: [
          makeFile(".gitignore", "node_modules\n.next\n"),
          makeFile(
            "package.json",
            JSON.stringify({ scripts: { dev: "dotenv -e .env next dev" } }),
          ),
        ],
        severity: "warning",
        evidence: "package.json references .env",
      },
      {
        name: ".gitignore ignores .env only but repo references .env.local",
        target: "package.json",
        files: [
          makeFile(".gitignore", ".env\n"),
          makeFile(
            "package.json",
            JSON.stringify({ scripts: { dev: "dotenv -e .env.local next dev" } }),
          ),
        ],
        severity: "warning",
      },
      {
        name: ".gitignore ignores .env only but repo references .env.production",
        target: "package.json",
        files: [
          makeFile(".gitignore", ".env\n"),
          makeFile(
            "package.json",
            JSON.stringify({
              scripts: { build: "dotenv -e .env.production next build" },
            }),
          ),
        ],
        severity: "high",
      },
      {
        name: ".gitignore has star env but repo uses .env.local",
        target: ".env.local",
        files: [makeFile(".gitignore", "*.env\n"), makeFile(".env.local", "SECRET=value")],
        severity: "high",
      },
      {
        name: ".gitignore has env without dot",
        target: ".gitignore",
        files: [makeFile(".gitignore", "env\n")],
        severity: "warning",
        confidence: "medium",
      },
      {
        name: ".gitignore has .env directory pattern only",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env/\n")],
        severity: "warning",
        confidence: "medium",
      },
      {
        name: ".gitignore unignores .env after .env star",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env*\n!.env\n")],
        severity: "high",
        evidence: "!.env",
      },
      {
        name: ".gitignore unignores .env.production after .env star",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env*\n!.env.production\n")],
        severity: "high",
      },
      {
        name: ".gitignore allows .env.local",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env*\n!.env.local\n")],
        severity: "high",
      },
      {
        name: "docker-compose references .env.production without git ignore",
        target: "docker-compose.yml",
        files: [
          makeFile("docker-compose.yml", "services:\n  web:\n    env_file: .env.production\n"),
          makeFile(".gitignore", "node_modules\n"),
        ],
        severity: "high",
      },
      {
        name: "package script references .env.staging without git ignore",
        target: "package.json",
        files: [
          makeFile(
            "package.json",
            JSON.stringify({ scripts: { deploy: "dotenv -e .env.staging deploy" } }),
          ),
        ],
        severity: "high",
      },
      {
        name: "Next.js app has .env.local not ignored",
        target: "apps/web/.env.local",
        files: [
          makeFile("apps/web/next.config.ts", "export default {};"),
          makeFile("apps/web/.env.local", "NEXTAUTH_SECRET=local-secret"),
        ],
        severity: "high",
      },
      {
        name: "Vite app has .env.production not ignored",
        target: "apps/site/.env.production",
        files: [
          makeFile("apps/site/vite.config.ts", "export default {};"),
          makeFile("apps/site/.env.production", "VITE_API_URL=https://api.internal"),
        ],
        severity: "critical",
      },
      {
        name: "monorepo app env file not covered by root or local ignore",
        target: "apps/web/.env.local",
        files: [
          makeFile(".gitignore", "node_modules\n"),
          makeFile("apps/web/.gitignore", "dist\n"),
          makeFile("apps/web/.env.local", "AUTH_SECRET=local-secret"),
        ],
        severity: "high",
      },
      {
        name: "monorepo service production env file not covered",
        target: "services/api/.env.production",
        files: [
          makeFile(".gitignore", ".env\n"),
          makeFile("services/api/.gitignore", "dist\n"),
          makeFile("services/api/.env.production", "DATABASE_URL=postgres://db.internal/api"),
        ],
        severity: "critical",
      },
      {
        name: ".dockerignore ignores env but .gitignore does not",
        target: ".dockerignore",
        files: [makeFile(".dockerignore", ".env\n"), makeFile(".gitignore", "node_modules\n")],
        severity: "high",
      },
      {
        name: ".npmignore ignores env but .gitignore does not",
        target: ".npmignore",
        files: [makeFile(".npmignore", ".env\n"), makeFile(".gitignore", "node_modules\n")],
        severity: "high",
      },
      {
        name: ".vercelignore ignores env but .gitignore does not",
        target: ".vercelignore",
        files: [makeFile(".vercelignore", ".env\n"), makeFile(".gitignore", "node_modules\n")],
        severity: "high",
      },
      {
        name: ".gitignore only ignores .env.example",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env.example\n")],
        severity: "warning",
        confidence: "medium",
      },
      {
        name: ".envrc exports real-looking secrets and is not ignored",
        target: ".envrc",
        files: [makeFile(".envrc", "export API_KEY=abcdefghijklmnopqrstuvwxyz123456\n")],
        severity: "high",
      },
      {
        name: ".env.production appears with likely production values",
        target: ".env.production",
        files: [makeFile(".env.production", "STRIPE_SECRET_KEY=sk_live_1234567890abcdef\n")],
        severity: "critical",
      },
      {
        name: ".env contains DATABASE_URL with non-placeholder value",
        target: ".env",
        files: [makeFile(".env", "DATABASE_URL=postgres://db.internal/app\n")],
        severity: "critical",
      },
      {
        name: ".env contains API key-like value",
        target: ".env",
        files: [makeFile(".env", "API_KEY=abcdefghijklmnopqrstuvwxyz123456\n")],
        severity: "critical",
      },
      {
        name: ".env is referenced by app config and no ignore rule exists",
        target: "next.config.ts",
        files: [makeFile("next.config.ts", 'dotenv.config({ path: ".env" });')],
        severity: "warning",
      },
      {
        name: "nested package local gitignore does not cover env file",
        target: "packages/api/.env.local",
        files: [
          makeFile("packages/api/.gitignore", "dist\n"),
          makeFile("packages/api/.env.local", "API_TOKEN=local-secret"),
        ],
        severity: "high",
      },
    ];

    for (const fixture of positiveFixtures) {
      it(`flags ${fixture.name}`, () => {
        expectFinding(fixture);
      });
    }
  });

  describe("negative corpus", () => {
    const negativeFixtures: Fixture[] = [
      {
        name: ".gitignore has .env star and safe unignore",
        target: ".env.local",
        files: [
          makeFile(".gitignore", ".env*\n!.env.example\n"),
          makeFile(".env.local", "SECRET=value"),
        ],
      },
      {
        name: ".gitignore has .env star and several safe template exceptions",
        target: ".gitignore",
        files: [
          makeFile(
            ".gitignore",
            ".env*\n!.env.example\n!.env.template\n!.env.schema\n",
          ),
        ],
      },
      {
        name: "root .gitignore has globstar env ignore and safe exceptions",
        target: "apps/web/.env.production",
        files: [
          makeFile(".gitignore", "**/.env*\n!.env.example\n!.env.template\n"),
          makeFile("apps/web/.env.production", "DATABASE_URL=postgres://db.internal/app"),
        ],
      },
      {
        name: "local package gitignore covers package .env.local",
        target: "apps/web/.env.local",
        files: [
          makeFile(".gitignore", "node_modules\n"),
          makeFile("apps/web/.gitignore", ".env.local\n"),
          makeFile("apps/web/.env.local", "SECRET=value"),
        ],
      },
      {
        name: ".env.example contains placeholders only",
        target: ".env.example",
        files: [makeFile(".env.example", "DATABASE_URL=\nAPI_KEY=replace-me\n")],
      },
      {
        name: ".env.sample contains placeholders only",
        target: ".env.sample",
        files: [makeFile(".env.sample", "AUTH_SECRET=<auth-secret>\n")],
      },
      {
        name: ".env.template contains placeholders only",
        target: ".env.template",
        files: [makeFile(".env.template", "TOKEN=your-token\n")],
      },
      {
        name: ".env.schema contains empty keys only",
        target: ".env.schema",
        files: [makeFile(".env.schema", "DATABASE_URL=\nPAYMENT_SECRET=\n")],
      },
      {
        name: "README explains how to create .env",
        target: "README.md",
        files: [makeFile("README.md", "Copy .env.example to .env for local setup.")],
      },
      {
        name: "tests include fake .env fixture",
        target: "tests/fixtures/.env.production",
        files: [makeFile("tests/fixtures/.env.production", "SECRET=fake")],
      },
      {
        name: "docs include .env.production as an example string",
        target: "docs/setup.md",
        files: [makeFile("docs/setup.md", "Use .env.production on your server.")],
      },
      {
        name: "generated example project contains placeholder .env.example",
        target: "generated/example/.env.example",
        files: [makeFile("generated/example/.env.example", "DATABASE_URL=example")],
      },
      {
        name: "package script copies .env.example to .env and .env is ignored",
        target: "package.json",
        files: [
          makeFile(".gitignore", ".env*\n!.env.example\n"),
          makeFile(
            "package.json",
            JSON.stringify({ scripts: { setup: "cp .env.example .env" } }),
          ),
        ],
      },
      {
        name: "docker-compose references .env and .env is ignored",
        target: "docker-compose.yml",
        files: [
          makeFile(".gitignore", ".env*\n!.env.example\n"),
          makeFile("docker-compose.yml", "services:\n  api:\n    env_file: .env\n"),
        ],
      },
      {
        name: "Next.js project has .env.local ignored through .env star",
        target: ".env.local",
        files: [makeFile(".gitignore", ".env*\n"), makeFile(".env.local", "SECRET=value")],
      },
      {
        name: "Vite project has .env.production ignored through .env star",
        target: ".env.production",
        files: [makeFile(".gitignore", ".env*\n"), makeFile(".env.production", "SECRET=value")],
      },
      {
        name: "CI workflow uses GitHub secrets expression",
        target: ".github/workflows/ci.yml",
        files: [makeFile(".github/workflows/ci.yml", "API_KEY: ${{ secrets.API_KEY }}")],
      },
      {
        name: ".dockerignore plus .gitignore both ignore .env",
        target: ".dockerignore",
        files: [makeFile(".dockerignore", ".env\n"), makeFile(".gitignore", ".env*\n")],
      },
      {
        name: ".gitignore unignores only .env.example",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env*\n!.env.example\n")],
      },
      {
        name: "env file path is under tests fixtures",
        target: "tests/fixtures/project/.env.local",
        files: [makeFile("tests/fixtures/project/.env.local", "SECRET=value")],
      },
    ];

    for (const fixture of negativeFixtures) {
      it(`does not flag ${fixture.name}`, () => {
        expectQuiet(fixture);
      });
    }
  });

  describe("ambiguous and manual-review corpus", () => {
    const manualFixtures: Fixture[] = [
      {
        name: "unusual production.env file exists",
        target: "production.env",
        files: [makeFile("production.env", "SECRET=value")],
        status: "low_confidence",
        confidence: "low",
        severity: "info",
      },
      {
        name: ".envrc loads external secret manager but no direct secret is visible",
        target: ".envrc",
        files: [makeFile(".envrc", "use dotenv\nop run -- echo ready\n")],
        status: "low_confidence",
        confidence: "low",
        severity: "info",
      },
      {
        name: ".env.example contains suspicious but inconclusive value",
        target: ".env.example",
        files: [makeFile(".env.example", "API_KEY=abcdefghijklmnopqrstuvwxyz123456\n")],
        status: "low_confidence",
        confidence: "low",
        severity: "info",
      },
      {
        name: "nested gitignore applicability cannot be resolved",
        target: "packages/api/package.json",
        files: [
          makeFile("packages/api/.gitignore", ".env*\n"),
          makeFile(
            "packages/api/package.json",
            JSON.stringify({
              scripts: { start: "dotenv -e ../.env.production node server.js" },
            }),
          ),
        ],
        status: "low_confidence",
        confidence: "low",
        severity: "info",
      },
      {
        name: "env file appears under sample app that may be a template",
        target: "samples/example-app/.env.production",
        files: [makeFile("samples/example-app/.env.production", "DATABASE_URL=example")],
        status: "low_confidence",
        confidence: "low",
        severity: "info",
      },
    ];

    for (const fixture of manualFixtures) {
      it(`marks ${fixture.name} for manual review`, () => {
        expectFinding(fixture);
      });
    }
  });

  describe("regression expectations", () => {
    it("does not flag .env.example with placeholders", () => {
      expectQuiet({
        name: "placeholder env example",
        target: ".env.example",
        files: [makeFile(".env.example", "DATABASE_URL=\nAPI_KEY=replace-me\n")],
      });
    });

    it("does not flag .env star with safe .env.example unignore", () => {
      expectQuiet({
        name: "safe unignore",
        target: ".gitignore",
        files: [makeFile(".gitignore", ".env*\n!.env.example\n")],
      });
    });

    it("still flags .env only when .env.local is referenced", () => {
      expectFinding({
        name: ".env only misses local",
        target: "package.json",
        files: [
          makeFile(".gitignore", ".env\n"),
          makeFile(
            "package.json",
            JSON.stringify({ scripts: { dev: "dotenv -e .env.local next dev" } }),
          ),
        ],
        severity: "warning",
      });
    });

    it("does not let .dockerignore alone suppress a git exposure finding", () => {
      expectFinding({
        name: "dockerignore alone",
        target: ".dockerignore",
        files: [makeFile(".dockerignore", ".env\n")],
        severity: "high",
      });
    });

    it("does not flag docs or tests mentioning .env.production", () => {
      expectQuiet({
        name: "docs mention",
        target: "docs/env.md",
        files: [makeFile("docs/env.md", ".env.production is a real env file name.")],
      });
      expectQuiet({
        name: "test mention",
        target: "tests/env.test.ts",
        files: [makeFile("tests/env.test.ts", 'const name = ".env.production";')],
      });
    });

    it("does not treat star env as equivalent to .env star for dotfile variants", () => {
      expectFinding({
        name: "star env not env star",
        target: ".env.local",
        files: [makeFile(".gitignore", "*.env\n"), makeFile(".env.local", "SECRET=value")],
        severity: "high",
      });
    });
  });

  it("registers P03 while leaving the remaining detector build honest", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P03-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P01-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P02-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P03-V2");
  });
});
