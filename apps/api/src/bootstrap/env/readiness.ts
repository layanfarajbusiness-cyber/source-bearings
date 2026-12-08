export type ServerReadinessIssue = {
  variable: string;
  message: string;
};

export type ServerReadinessResult = {
  ok: boolean;
  issues: ServerReadinessIssue[];
};

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

function requireString(input: {
  name: string;
  minLength: number;
  issues: ServerReadinessIssue[];
}): void {
  const value = readEnv(input.name);

  if (!value) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} is required.`,
    });
    return;
  }

  if (value.length < input.minLength) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} must be at least ${input.minLength} characters.`,
    });
  }
}

function requirePositiveInteger(input: {
  name: string;
  issues: ServerReadinessIssue[];
}): void {
  const value = readEnv(input.name);

  if (!value) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} is required.`,
    });
    return;
  }

  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} must be a positive integer.`,
    });
  }
}

function requirePositiveNumber(input: {
  name: string;
  issues: ServerReadinessIssue[];
}): void {
  const value = readEnv(input.name);

  if (!value) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} is required.`,
    });
    return;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} must be a positive number.`,
    });
  }
}

function validateOptionalPositiveInteger(input: {
  name: string;
  issues: ServerReadinessIssue[];
}): void {
  const value = readEnv(input.name);

  if (!value) {
    return;
  }

  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    input.issues.push({
      variable: input.name,
      message: `${input.name} must be a positive integer when provided.`,
    });
  }
}

function validateStoreMode(issues: ServerReadinessIssue[]): void {
  const value = readEnv("PROCLI_STORE_MODE") ?? "memory";

  if (value !== "memory" && value !== "postgres") {
    issues.push({
      variable: "PROCLI_STORE_MODE",
      message: "PROCLI_STORE_MODE must be either memory or postgres.",
    });
    return;
  }

  if (value === "postgres") {
    requireString({
      name: "DATABASE_URL",
      minLength: 20,
      issues,
    });
  }
}

function validateEngineMode(issues: ServerReadinessIssue[]): void {
  const value = readEnv("PROCLI_SERVER_ENGINE_MODE") ?? "production";

  if (value !== "production" && value !== "test-placeholder") {
    issues.push({
      variable: "PROCLI_SERVER_ENGINE_MODE",
      message:
        "PROCLI_SERVER_ENGINE_MODE must be either production or test-placeholder.",
    });
  }
}

/**
 * The GitHub App is optional, but half of one is not.
 *
 * A deployment with no GitHub credentials is a supported configuration: the
 * connect page states that repositories cannot be connected here, and offers
 * nothing that would fail. A deployment with a slug and no private key is a
 * different thing entirely — it offers the install button, takes the user
 * through GitHub, and fails on the way back, having already changed state on
 * GitHub's side. So: all three, or none.
 */
function validateGitHubApp(issues: ServerReadinessIssue[]): void {
  const slug = readEnv("GITHUB_APP_SLUG");
  const appId = readEnv("GITHUB_APP_ID");
  const privateKey =
    readEnv("GITHUB_APP_PRIVATE_KEY") ?? readEnv("GITHUB_APP_PRIVATE_KEY_BASE64");

  // The numeric app id and the OAuth client id are next to each other in
  // GitHub's own settings page, and only one of them can sign a JWT. Pasting
  // the wrong one produces a 401 from GitHub with nothing to suggest why.
  if (appId && !/^\d+$/.test(appId)) {
    issues.push({
      variable: "GITHUB_APP_ID",
      message:
        "GITHUB_APP_ID must be the numeric app id GitHub issues, not the client id.",
    });
  }

  const present = [slug, appId, privateKey].filter(Boolean).length;
  if (present === 0 || present === 3) return;

  for (const [name, value] of [
    ["GITHUB_APP_SLUG", slug],
    ["GITHUB_APP_ID", appId],
    ["GITHUB_APP_PRIVATE_KEY", privateKey],
  ] as const) {
    if (!value) {
      issues.push({
        variable: name,
        message:
          `${name} is required once any GITHUB_APP_* variable is set. ` +
          "Set all of GITHUB_APP_SLUG, GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY " +
          "(or GITHUB_APP_PRIVATE_KEY_BASE64), or none of them.",
      });
    }
  }
}

export function checkServerReadiness(): ServerReadinessResult {
  const issues: ServerReadinessIssue[] = [];

  validateStoreMode(issues);
  validateEngineMode(issues);
  validateGitHubApp(issues);

  requireString({
    name: "PROCLI_KEY_PEPPER",
    minLength: 32,
    issues,
  });

  requirePositiveInteger({
    name: "PROCLI_DAILY_LIMIT",
    issues,
  });

  requirePositiveInteger({
    name: "PROCLI_MONTHLY_LIMIT",
    issues,
  });

  requirePositiveNumber({
    name: "PROCLI_MAX_PAYLOAD_MB",
    issues,
  });

  validateOptionalPositiveInteger({
    name: "PROCLI_SERVER_PORT",
    issues,
  });

  return {
    ok: issues.length === 0,
    issues,
  };
}

export function assertServerReady(): void {
  const result = checkServerReadiness();

  if (result.ok) {
    return;
  }

  const details = result.issues
    .map((issue) => `- ${issue.variable}: ${issue.message}`)
    .join("\n");

  throw new Error(`Server is not ready for deployment:\n${details}`);
}
