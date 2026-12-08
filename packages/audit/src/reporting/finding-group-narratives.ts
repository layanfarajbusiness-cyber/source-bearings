import type { AuditFindingGroup } from "./finding-groups";

const FIX_ORDER_BY_PATTERN: Record<string, string> = {
  "P01-V2":
    "Move the secret to an environment variable and rotate the exposed key.",
  "P02-V2": "Remove the NEXT_PUBLIC_ secret and keep it server-side.",
  "P03-V2":
    "Add env files to .gitignore and check whether secrets were already committed.",
  "P04-V2":
    "Add server-side authentication before reading data or executing the action.",
  "P05-V2": "Add an auth check at the start of the server action.",
  "P06-V2":
    "Scope the query by authenticated user, owner, tenant, or organization.",
  "P07-V2":
    "Validate request input with a runtime schema before writing to storage.",
  "P08-V2": "Add admin role authorization from a trusted server-side source.",
  "P09-V2": "Verify the webhook signature using the raw request body.",
  "P10-V2":
    "Read role, plan, or subscription from the database or trusted session.",
  "P11-V2": "Validate file type and file size before accepting the upload.",
  "P12-V2":
    "Add rate limiting, quota checks, abuse controls, or idempotency before the external call.",
  "P13-V2": "Log the real error server-side and return a generic client error.",
  "P14-V2": "Remove sensitive logs or redact private fields.",
  "P15-V2": "Move the Supabase service role key to server-only code.",
  "P16-V2":
    "Verify deployed security headers or add them in Next.js/hosting configuration.",
  "P17-V2":
    "Separate system instructions from user content and bound user input.",
  "P18-V2":
    "Constrain redirect targets with an allowlist, same-origin validation, or internal-route enum.",
  "P19-V2":
    "Replace raw SQL string construction with parameters, a query builder, or an allowlisted dynamic segment.",
  "P21-V2":
    "Verify the SaaS boundary server-side before syncing, scanning, returning JSON, accepting rootPath, or running admin/beta actions.",
};

const PROBLEM_BY_PATTERN: Record<string, string> = {
  "P01-V2": "hardcoded secret",
  "P02-V2": "public secret exposure",
  "P03-V2": "env file not protected by gitignore",
  "P04-V2": "missing auth guard",
  "P05-V2": "server action without auth",
  "P06-V2": "object access without ownership scope",
  "P07-V2": "unvalidated input before write",
  "P08-V2": "missing admin role check",
  "P09-V2": "webhook without signature verification",
  "P10-V2": "client-trusted role or plan",
  "P11-V2": "upload without type or size validation",
  "P12-V2": "expensive provider call without abuse control",
  "P13-V2": "raw error returned to client",
  "P14-V2": "sensitive console log",
  "P15-V2": "Supabase service role reachable from client",
  "P16-V2": "security header configuration review",
  "P17-V2": "prompt injection risk",
  "P18-V2": "unsafe redirect target",
  "P19-V2": "raw SQL interpolation risk",
  "P21-V2": "SaaS access-control boundary gap",
};

const FIX_PRIORITY = [
  "P01-V2",
  "P02-V2",
  "P03-V2",
  "P04-V2",
  "P08-V2",
  "P06-V2",
  "P10-V2",
  "P09-V2",
  "P07-V2",
  "P05-V2",
  "P11-V2",
  "P12-V2",
  "P13-V2",
  "P15-V2",
  "P14-V2",
  "P17-V2",
  "P18-V2",
  "P19-V2",
  "P21-V2",
  "P16-V2",
];

export type AuditFindingGroupNarrative = AuditFindingGroup & {
  riskNarrative: string;
  problems: string[];
  fixOrder: string[];
  isReviewOnly: boolean;
};

export function enrichFindingGroups(
  groups: AuditFindingGroup[],
): AuditFindingGroupNarrative[] {
  return groups.map((group) => {
    const orderedPatternIds = [...group.patternIds].sort(
      (a, b) => priorityOf(a) - priorityOf(b),
    );

    const problems = orderedPatternIds.map(
      (patternId) => PROBLEM_BY_PATTERN[patternId] ?? patternId,
    );

    const fixOrder = orderedPatternIds.map(
      (patternId) => FIX_ORDER_BY_PATTERN[patternId] ?? `Review ${patternId}.`,
    );

    return {
      ...group,
      problems,
      fixOrder,
      isReviewOnly:
        group.highestConfidence === "low" ||
        group.primaryFinding.confidence === "low",
      riskNarrative: buildRiskNarrative(group, problems),
    };
  });
}

function buildRiskNarrative(
  group: AuditFindingGroup,
  problems: string[],
): string {
  const fileKind = inferFileKind(group.file);
  const problemText = problems.slice(0, 3).join(", ");

  if (group.launchBlockingCount > 0) {
    return `${fileKind} has ${group.launchBlockingCount} launch-blocking risk(s): ${problemText}.`;
  }

  return `${fileKind} has non-blocking security hardening issue(s): ${problemText}.`;
}

function inferFileKind(file: string): string {
  if (file.includes("/api/admin/")) return "Admin API route";
  if (file.includes("/api/billing/")) return "Billing API route";
  if (file.includes("/api/webhook")) return "Webhook route";
  if (file.includes("/api/upload")) return "Upload route";
  if (file.includes("/api/ai")) return "AI route";
  if (file.includes("/actions/")) return "Server action";
  if (file.includes("/components/")) return "Client component";
  if (file.includes("next.config")) return "Next.js config";
  if (file.startsWith(".env")) return "Environment file";
  return "File";
}

function priorityOf(patternId: string): number {
  const index = FIX_PRIORITY.indexOf(patternId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}
