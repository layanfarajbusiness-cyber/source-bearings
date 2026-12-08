export function shouldIncludeRawFindings(input: unknown): boolean {
  const record = input as Record<string, unknown> | undefined;
  const localOptions = record?.options as Record<string, unknown> | undefined;
  const inputOptions = record?.inputOptions as Record<string, unknown> | undefined;

  return hasRawFlag(record) || hasRawFlag(localOptions) || hasRawFlag(inputOptions);
}

export function createPublicFindingsPayload<T>(input: {
  findings: T[];
  includeRawFindings: boolean;
}): T[] {
  return input.includeRawFindings ? input.findings : [];
}

function hasRawFlag(record: Record<string, unknown> | undefined): boolean {
  if (!record) return false;

  return (
    isTruthyFlag(record.includeRaw) ||
    isTruthyFlag(record.includeRawFindings) ||
    isTruthyFlag(record["include-raw"]) ||
    isTruthyFlag(record["include-raw-findings"]) ||
    isTruthyFlag(record.raw)
  );
}

function isTruthyFlag(value: unknown): boolean {
  return value === true || (typeof value === "string" && value.toLowerCase() === "true");
}
