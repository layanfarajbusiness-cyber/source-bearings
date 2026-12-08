import type { QualityCommandOptions } from "../command/quality-command-options";

export function buildCliConfigOverrides(
  options: QualityCommandOptions,
): Record<string, unknown> {
  const overrides: Record<string, unknown> = {};

  const include = Reflect.get(options, "include");
  if (Array.isArray(include)) {
    overrides.include = include;
  }

  const exclude = Reflect.get(options, "exclude");
  if (Array.isArray(exclude)) {
    overrides.exclude = exclude;
  }

  const includeGenerated = Reflect.get(options, "includeGenerated");
  if (typeof includeGenerated === "boolean") {
    overrides.includeGenerated = includeGenerated;
  }

  const includeTests = Reflect.get(options, "includeTests");
  if (typeof includeTests === "boolean") {
    overrides.includeTests = includeTests;
  }

  const maxFileSizeBytes = Reflect.get(options, "maxFileSizeBytes");
  if (typeof maxFileSizeBytes === "number" && Number.isFinite(maxFileSizeBytes)) {
    overrides.maxFileSizeBytes = maxFileSizeBytes;
  }

  const failOnSeverity = Reflect.get(options, "failOnSeverity");
  if (
    typeof failOnSeverity === "string" &&
    ["none", "critical", "warning", "info"].includes(failOnSeverity)
  ) {
    overrides.failOnSeverity = failOnSeverity;
  }

  const output = buildCliOutputOverrides(options);

  if (Object.keys(output).length > 0) {
    overrides.output = output;
  }

  return overrides;
}

function buildCliOutputOverrides(options: QualityCommandOptions): Record<string, unknown> {
  const output: Record<string, unknown> = {};

  const outputFormats = Reflect.get(options, "outputFormats");
  const outputFormat = Reflect.get(options, "outputFormat");
  const format = Reflect.get(options, "format");

  if (Array.isArray(outputFormats)) {
    output.formats = outputFormats;
  } else if (typeof outputFormat === "string") {
    output.formats = [outputFormat];
  } else if (typeof format === "string") {
    output.formats = [format];
  }

  const writeToFile = Reflect.get(options, "writeToFile");
  if (typeof writeToFile === "boolean") {
    output.writeToFile = writeToFile;
  }

  const outputDir = Reflect.get(options, "outputDir");
  if (typeof outputDir === "string" && outputDir.trim()) {
    output.outputDir = outputDir;
  }

  const prettyJson = Reflect.get(options, "prettyJson");
  if (typeof prettyJson === "boolean") {
    output.prettyJson = prettyJson;
  }

  return output;
}
