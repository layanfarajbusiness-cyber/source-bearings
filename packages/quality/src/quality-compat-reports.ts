function asCompatRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function buildSarifReport(result: Record<string, unknown>): Record<string, unknown> {
  const findings = Array.isArray(result.findings) ? result.findings : [];

  return {
    version: "2.1.0",
    "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [
      {
        tool: {
          driver: {
            name: "procli quality",
            informationUri: "https://example.com/procli-quality",
            rules: [],
          },
        },
        results: findings.map((finding) => {
          const record = asCompatRecord(finding);
          const filePath = String(record.filePath ?? record.relativePath ?? "");
          const line = typeof record.line === "number" ? record.line : 1;

          return {
            ruleId: String(record.ruleId ?? "quality.finding"),
            level: record.severity === "critical" ? "error" : "warning",
            message: {
              text: String(record.message ?? record.title ?? "Quality finding"),
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: {
                    uri: filePath,
                  },
                  region: {
                    startLine: line,
                  },
                },
              },
            ],
          };
        }),
      },
    ],
  };
}

export async function writeCompatibilityReports(input: {
  rootPath: string;
  outputDir: string;
  formats: string[];
  result: Record<string, unknown>;
}): Promise<string[]> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");

  const absoluteOutputDir = path.isAbsolute(input.outputDir)
    ? input.outputDir
    : path.join(input.rootPath, input.outputDir);

  await fs.mkdir(absoluteOutputDir, { recursive: true });

  const writeTasks: Array<Promise<void>> = [];
  const writtenFiles: string[] = [];

  if (input.formats.includes("json")) {
    const jsonPath = path.join(absoluteOutputDir, "quality-report.json");
    writtenFiles.push(jsonPath);
    writeTasks.push(fs.writeFile(jsonPath, JSON.stringify(input.result, null, 2), "utf8"));
  }

  if (input.formats.includes("sarif")) {
    const sarifPath = path.join(absoluteOutputDir, "quality-report.sarif");
    writtenFiles.push(sarifPath);
    writeTasks.push(
      fs.writeFile(
        sarifPath,
        JSON.stringify(buildSarifReport(input.result), null, 2),
        "utf8",
      ),
    );
  }

  await Promise.all(writeTasks);

  return writtenFiles;
}
