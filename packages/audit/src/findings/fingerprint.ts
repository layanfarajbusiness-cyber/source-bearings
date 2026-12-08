import crypto from "node:crypto";
import path from "node:path";

export type AuditFindingFingerprintInput = {
  ruleId: string;
  file: string;
  rootDir?: string;
  semanticLocation?: string;
  sourceKind?: string;
  sinkKind?: string;
  evidence?: string;
  line?: number;
};

export function createAuditFindingFingerprint(
  input: AuditFindingFingerprintInput,
): string {
  const normalizedFile = normalizeFindingPath(input.file, input.rootDir);
  const normalizedEvidence = normalizeEvidence(input.evidence ?? "");
  const evidenceHash = sha256(normalizedEvidence).slice(0, 16);
  const location =
    normalizeToken(input.semanticLocation) ||
    normalizeToken(input.sourceKind) ||
    normalizeToken(input.sinkKind) ||
    (normalizedEvidence.length > 0 ? "evidence" : `line:${input.line ?? 1}`);

  const canonical = JSON.stringify({
    ruleId: normalizeToken(input.ruleId),
    file: normalizedFile,
    location,
    sourceKind: normalizeToken(input.sourceKind),
    sinkKind: normalizeToken(input.sinkKind),
    evidenceHash,
  });

  return `audit-${sha256(canonical).slice(0, 24)}`;
}

export function normalizeFindingPath(file: string, rootDir?: string): string {
  // A finding scanned from a Windows checkout carries drive-letter or UNC paths.
  // POSIX `path.isAbsolute` reports those as relative, so the repository root
  // would never be stripped and the fingerprint would change with the checkout
  // location — the exact instability this normalization exists to prevent.
  // Pick the path flavour that matches the input rather than the host.
  const flavour =
    isWindowsStylePath(file) || isWindowsStylePath(rootDir) ? path.win32 : path;


  const root = rootDir ? flavour.resolve(rootDir) : undefined;
  const candidate = root && flavour.isAbsolute(file)
    ? flavour.relative(root, flavour.resolve(file))
    : file;

  return candidate
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .toLowerCase();
}

function isWindowsStylePath(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\");
}

function normalizeEvidence(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeToken(value: string | undefined): string | undefined {
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized && normalized.length > 0 ? normalized : undefined;
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}
