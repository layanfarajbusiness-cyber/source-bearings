import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import type {
  ProcliAnalysisRequest,
  ProcliCommand,
} from "@procli/shared/types/analysis";

function readCliVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(join(process.cwd(), "package.json"), "utf8"),
    ) as { version?: string };

    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function buildMinimalCloudRequest(input: {
  command: ProcliCommand;
  projectRoot: string;
  ci?: boolean;
  local?: boolean;
  maxFindings?: number;
}): ProcliAnalysisRequest {
  const root = resolve(input.projectRoot);

  return {
    command: input.command,
    cliVersion: readCliVersion(),
    payloadVersion: "1",
    project: {
      name: basename(root),
      rootPath: root,
      framework: undefined,
      packageManager: undefined,
    },
    files: [],
    options: {
      ci: input.ci,
      local: input.local,
      maxFindings: input.maxFindings,
    },
  };
}
