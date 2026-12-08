import AdmZip from "adm-zip";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, test } from "vitest";

import { createGitHubAppJwt } from "@procli/github/app-credentials";
import { readGitHubAppConfig, gitHubAppInstallUrl } from "@procli/github/github-app-config";
import {
  archiveByteCountRefusal,
  archiveEntryCountRefusal,
  forgetInstallationToken,
  readArchive,
} from "@procli/github/github-client";
import { GitHubRepositoryGateway } from "@procli/github/github-repository-gateway";
import { RepositoryConnectionError } from "@procli/application/repositories/repository-ports";
import {
  GitHubApiError,
  GitHubCredentialsInvalidError,
  GitHubNotConfiguredError,
} from "@procli/github/github-errors";

const ENV_KEYS = [
  "GITHUB_APP_SLUG",
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_PRIVATE_KEY_BASE64",
] as const;

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

function pemKey(): string {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  }).privateKey;
}

function zipOf(entries: Record<string, string | Buffer>): Buffer {
  const zip = new AdmZip();

  for (const [path, content] of Object.entries(entries)) {
    zip.addFile(path, Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"));
  }

  return zip.toBuffer();
}

describe("GitHub App configuration", () => {
  test("a deployment missing any one credential is not configured", () => {
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";

    expect(readGitHubAppConfig().isConfigured).toBe(false);
    // The install link needs only the slug, so it is still offered — and the
    // caller decides what to do with a configured-but-unusable deployment.
    expect(gitHubAppInstallUrl()).toContain("procli");
  });

  test("no slug means no install link, rather than a broken one", () => {
    expect(gitHubAppInstallUrl()).toBeNull();
  });

  /**
   * The install entry point has to be the one that carries `state` back.
   *
   * A regression test for a real failure. This used to point at
   * `installations/select_target`, the account picker GitHub's own Install
   * button links to. It is not documented to preserve arbitrary query
   * parameters, and the whole handshake depends on `state` returning to the
   * setup URL — a state that does not come back is, at the callback,
   * indistinguishable from a forged installation id, so it is refused and
   * connecting a repository fails with INSTALL_HANDSHAKE_INVALID however many
   * times it is retried.
   *
   * `installations/new` is the entry point GitHub documents as carrying it.
   */
  test("uses the install entry point that preserves the handshake state", () => {
    process.env.GITHUB_APP_SLUG = "procli";

    const url = gitHubAppInstallUrl();
    expect(url).toBe("https://github.com/apps/procli/installations/new");
    expect(url).not.toContain("select_target");

    // And it must stay a base a query string can be appended to: the API adds
    // `?state=…` before redirecting.
    const withState = new URL(url!);
    withState.searchParams.set("state", "abc");
    expect(withState.toString()).toBe(
      "https://github.com/apps/procli/installations/new?state=abc",
    );
  });
});

describe("GitHub App credentials", () => {
  test("an unconfigured deployment is told so, not shown a signing error", () => {
    expect(() => createGitHubAppJwt()).toThrow(GitHubNotConfiguredError);
  });

  test.each([
    ["a plain PEM", (key: string) => key],
    // Every one of these is the same key, mangled by a different secret editor.
    ["a PEM with escaped newlines", (key: string) => key.replace(/\n/g, "\\n")],
    ["a quoted PEM", (key: string) => `"${key}"`],
    ["a PEM with its newlines stripped", (key: string) => key.replace(/\n/g, "")],
  ])("signs from %s", (_label, mangle) => {
    const key = pemKey();
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY = mangle(key);

    const token = createGitHubAppJwt();

    expect(token.split(".")).toHaveLength(3);
  });

  test("signs from a base64-wrapped PEM", () => {
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = Buffer.from(pemKey(), "utf8").toString("base64");

    expect(createGitHubAppJwt().split(".")).toHaveLength(3);
  });

  test("a key that cannot be parsed is reported as invalid credentials, never as a GitHub outage", () => {
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY = "not-a-key";

    expect(() => createGitHubAppJwt()).toThrow(GitHubCredentialsInvalidError);
  });

  test("the JWT is backdated so a slightly fast clock does not produce random 401s", () => {
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY = pemKey();

    const now = 1_800_000_000_000;
    const [, payload] = createGitHubAppJwt(now).split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));

    expect(claims.iat).toBe(Math.floor(now / 1000) - 60);
    expect(claims.exp).toBeGreaterThan(claims.iat);
    expect(claims.iss).toBe("12345");
  });
});

describe("repository archive reading", () => {
  test("GitHub's wrapper directory is stripped so paths match the repository", () => {
    const snapshot = readArchive(
      zipOf({ "acme-storefront-c0ffee/app/page.tsx": "export default () => null;" }),
    );

    expect(snapshot.files.map((file) => file.path)).toEqual(["app/page.tsx"]);
  });

  test("dependencies and build output are not read as authored source", () => {
    const snapshot = readArchive(
      zipOf({
        "root/app/page.tsx": "export default () => null;",
        "root/node_modules/left-pad/index.js": "module.exports = 1;",
        "root/.next/static/chunk.js": "console.log(1);",
        "root/dist/bundle.js": "console.log(2);",
      }),
    );

    expect(snapshot.files.map((file) => file.path)).toEqual(["app/page.tsx"]);
    expect(snapshot.skippedCount).toBe(3);
  });

  test("a binary is skipped rather than decoded into mojibake and presented as source", () => {
    const snapshot = readArchive(
      zipOf({
        "root/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
        // An allowlisted extension holding binary content still has to be caught
        // by the content check, not only by its name.
        "root/app/corrupt.ts": Buffer.from([0x61, 0x00, 0x62]),
        "root/app/page.tsx": "export default () => null;",
      }),
    );

    expect(snapshot.files.map((file) => file.path)).toEqual(["app/page.tsx"]);
  });

  test("environment examples are read, because they carry stack facts", () => {
    const snapshot = readArchive(
      zipOf({ "root/.env.example": "DATABASE_URL=\nSTRIPE_KEY=" }),
    );

    expect(snapshot.files.map((file) => file.path)).toEqual([".env.example"]);
  });

  test("nothing readable is an empty snapshot, not an error", () => {
    const snapshot = readArchive(zipOf({ "root/logo.png": Buffer.from([0x89, 0x00]) }));

    expect(snapshot.files).toHaveLength(0);
    expect(snapshot.truncated).toBe(false);
  });
});

/**
 * A repository too big to read is a named outcome, not an unexplained one.
 *
 * The limits below are Procli's, not GitHub's: the request succeeded and the
 * archive was refused on arrival. Before this, that refusal travelled as an
 * unclassified GitHub failure and reached the reader as "could not complete
 * this, and could not determine why" — which invites them to retry a
 * repository that will be refused identically every time.
 */
describe("a repository larger than this deployment reads", () => {
  function withStubbedGitHub(
    respondToArchive: () => Response,
    assertions: (gateway: GitHubRepositoryGateway) => Promise<void>,
  ): Promise<void> {
    process.env.GITHUB_APP_SLUG = "procli";
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY = pemKey();

    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);

      if (url.includes("/access_tokens")) {
        return new Response(JSON.stringify({ token: "ghs_test", expires_at: null }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }

      return respondToArchive();
    }) as typeof globalThis.fetch;

    return assertions(new GitHubRepositoryGateway()).finally(() => {
      globalThis.fetch = originalFetch;
      // The token cache is process-wide, and a stub token left in it would be
      // handed to the next test's real code path.
      forgetInstallationToken("42");
    });
  }

  const readSource = (gateway: GitHubRepositoryGateway) =>
    gateway.readSource({
      installationId: "42",
      owner: "acme",
      repo: "monorepo",
      commitSha: "c0ffee",
    });

  test("is refused by name, with both sizes and a next step that can work", async () => {
    await withStubbedGitHub(
      () =>
        new Response(new Uint8Array(), {
          status: 200,
          headers: { "content-length": String(400 * 1024 * 1024) },
        }),
      async (gateway) => {
        const error = await readSource(gateway).catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(RepositoryConnectionError);
        const failure = error as RepositoryConnectionError;

        expect(failure.code).toBe("REPOSITORY_TOO_LARGE");
        // Not retryable: the same repository at the same commit is the same
        // size, so "try again" is advice that cannot succeed.
        expect(failure.retryable).toBe(false);
        expect(failure.message).toContain("400 MB");
        expect(failure.message).toContain("250 MB");
        expect(failure.message).toContain("smaller branch");
      },
    );
  });

  test("is still caught when GitHub declares no length at all", async () => {
    await withStubbedGitHub(
      () => new Response(new Uint8Array(300 * 1024 * 1024), { status: 200 }),
      async (gateway) => {
        const error = await readSource(gateway).catch((thrown: unknown) => thrown);

        expect((error as RepositoryConnectionError).code).toBe("REPOSITORY_TOO_LARGE");
      },
    );
  });

  /**
   * The third way a repository is too big, and the one a byte limit misses.
   *
   * An archive of two hundred thousand one-line files compresses to a few
   * megabytes and passes every size check, then exhausts the process entry by
   * entry. It is refused by count — and it has to be refused as the same
   * named, measured failure, because a reader told "could not determine why"
   * has no way to learn that splitting the repository is what would help.
   *
   * Asserted against the refusal itself rather than a built archive: a zip
   * with enough entries to trip the limit takes half a minute to construct,
   * which is a test nobody will keep running.
   */
  test("refuses an archive by entry count, naming both counts", () => {
    const failure = archiveEntryCountRefusal(200_001);

    expect(failure).toBeInstanceOf(GitHubApiError);
    expect(failure.kind).toBe("too_large");
    expect(failure.message).toContain("200,001");
    expect(failure.message).toContain("200,000");
  });

  test("an entry-count refusal reaches the reader as a named size failure", async () => {
    // The same `too_large` kind the byte limits raise, so the gateway's
    // translation is the one already proven above rather than a second path.
    expect(archiveEntryCountRefusal(200_001).kind).toBe(
      archiveByteCountRefusal(400 * 1024 * 1024).kind,
    );
  });

  test("an archive within the entry limit is read rather than refused", () => {
    const zip = new AdmZip();
    zip.addFile("acme-monorepo-c0ffee/app/page.tsx", Buffer.from("export default function P() {}"));

    expect(readArchive(zip.toBuffer()).files.map((file) => file.path)).toEqual([
      "app/page.tsx",
    ]);
  });
});
