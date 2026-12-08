import { Project, ScriptKind, SyntaxKind, type SourceFile } from "ts-morph";
import { describe, expect, it } from "vitest";
import { analyzeGuardDominance } from "@procli/audit/flow/bounded-path-analysis";
import { formatTaintEvidencePath } from "@procli/audit/flow/taint-evidence";
import {
  createTaintFlow,
  createTaintPropagation,
  createTaintSink,
  createTaintSource,
} from "@procli/audit/flow/taint";

function sourceFileFor(code: string): SourceFile {
  const project = new Project({ useInMemoryFileSystem: true });

  return project.createSourceFile("/repo/src/app/api/route.ts", code, {
    overwrite: true,
    scriptKind: ScriptKind.TS,
  });
}

function firstCallContaining(sourceFile: SourceFile, text: string) {
  const call = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((candidate) => candidate.getText().includes(text));

  if (!call) {
    throw new Error(`Missing call containing ${text}`);
  }

  return call;
}

describe("bounded audit control-flow and data-flow helpers", () => {
  it("marks analysis unresolved when the bounded prior-statement limit hides an earlier guard", () => {
    const sourceFile = sourceFileFor(`
      export async function POST(request: Request) {
        await checkRateLimit(request);
        const noise = 1;
        await openai.responses.create({ model: "gpt-4o-mini", input: "hello" });
      }
    `);
    const sink = firstCallContaining(sourceFile, "openai.responses.create");

    const result = analyzeGuardDominance(sink, "rate_limit_check", {
      maxPriorStatements: 1,
    });

    expect(result.status).toBe("unresolved");
    expect(result.limits).toContain("max_prior_statements");
    expect(result.evidence.join("\n")).toContain("Analysis unresolved");
  });

  it("formats a taint source-to-sink evidence path for taint-aware findings", () => {
    const source = createTaintSource({
      kind: "request_json",
      variableName: "body",
      propertyPath: ["command"],
      filePath: "src/app/api/run/route.ts",
      line: 3,
      text: "const body = await request.json();",
    });
    const propagation = createTaintPropagation({
      fromVariable: "body",
      toVariable: "command",
      filePath: "src/app/api/run/route.ts",
      line: 4,
      text: "const command = body.command;",
    });
    const sink = createTaintSink({
      kind: "external_api_call",
      variableName: "command",
      filePath: "src/app/api/run/route.ts",
      line: 8,
      text: "executeCommand(command);",
    });

    const path = formatTaintEvidencePath(
      createTaintFlow({ source, propagations: [propagation], sink }),
    );

    expect(path).toEqual([
      "Source src/app/api/run/route.ts:3 body.command (request_json)",
      "Flow src/app/api/run/route.ts:4 body -> command",
      "Sink src/app/api/run/route.ts:8 command (external_api_call)",
    ]);
  });
});
