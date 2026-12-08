/**
 * Turning a provenance range into system-model evidence.
 *
 * The assurance graph already refuses to hold an element without a provenance
 * range — repo, commit, file, symbol, line range, content hash, producer. This
 * module carries that range across into the system model's evidence shape and
 * adds the two things the workspace needs that the fact layer does not: a
 * plain-language label saying what the evidence *is*, and a redacted excerpt.
 *
 * The excerpt is the risky part. A source range that leaves the repository ends
 * up in a projection, an export somebody downloads, and a log line. So it goes
 * through `safeExcerpt` first, and a range that cannot be made safe arrives with
 * no excerpt and a limitation code saying why — visibly withheld rather than
 * quietly absent.
 */
import { safeExcerpt } from '@procli/shared/redaction';
import type { Confidence, EvidenceOrigin, SourceEvidenceRef } from '@procli/domain/system-model';

import type { Provenance } from '../workspace/substrate/provenance.types';
import type { EvidenceLevel } from '../workspace/substrate/provenance.types';
import { evidenceId, normalizeSourcePath } from './identity';

/**
 * How an evidence level maps onto an origin.
 *
 * `inferred` becomes `INFERENCE` and not `REPOSITORY`, even though the
 * inference was drawn from repository content. The distinction is the point: a
 * reader must be able to tell "the source says this" from "we guessed this from
 * the source", and collapsing them is how a heuristic becomes a fact.
 */
export function originForEvidenceLevel(level: EvidenceLevel): EvidenceOrigin {
  switch (level) {
    case 'runtime':
      return 'RUNTIME';
    case 'inferred':
      return 'INFERENCE';
    case 'observed':
    case 'structural':
    default:
      return 'REPOSITORY';
  }
}

/**
 * Confidence for one piece of evidence.
 *
 * A structural resolution — a symbol that resolved, a route that matched — is
 * high. A direct observation without resolution is medium: the code is there,
 * but nothing yet proves it does what its name suggests. An inference is low,
 * always, regardless of how plausible it reads.
 */
export function confidenceForEvidenceLevel(level: EvidenceLevel): Confidence {
  switch (level) {
    case 'runtime':
    case 'structural':
      return 'HIGH';
    case 'observed':
      return 'MEDIUM';
    case 'inferred':
    default:
      return 'LOW';
  }
}

export interface EvidenceFromProvenanceInput {
  readonly snapshotId: string;
  readonly provenance: Provenance;
  readonly level: EvidenceLevel;
  /** What this evidence is, in words. Shown beside the range. */
  readonly label: string;
  readonly repositoryId?: string;
  /** File contents, keyed by normalized path, for excerpting. */
  readonly sources?: ReadonlyMap<string, string>;
  /** Distinguishes two pieces of evidence sharing one range. */
  readonly discriminator?: string;
}

/** Builds one evidence reference from a provenance range. */
export function evidenceFromProvenance(
  input: EvidenceFromProvenanceInput,
): SourceEvidenceRef {
  const { provenance } = input;
  const path = normalizeSourcePath(provenance.file);
  const excerpt = excerptFor(path, provenance, input.sources);

  return {
    id: evidenceId({
      snapshotId: input.snapshotId,
      path,
      symbol: provenance.symbol,
      startLine: provenance.startLine,
      endLine: provenance.endLine,
      discriminator: input.discriminator,
    }),
    origin: originForEvidenceLevel(input.level),
    label: input.label,
    repositoryId: input.repositoryId,
    snapshotId: input.snapshotId,
    commitSha: provenance.commit,
    path,
    contentHash: provenance.fileContentHash,
    startLine: provenance.startLine,
    endLine: provenance.endLine,
    symbolName: provenance.symbol,
    language: languageOf(path),
    excerptRedacted: excerpt.text,
    extractorId: provenance.producer,
    extractorVersion: provenance.producerVersion,
    confidence: confidenceForEvidenceLevel(input.level),
    limitationCodes: excerpt.limitationCodes,
  };
}

/** Lines covered by the range, redacted and bounded, or nothing if unsafe. */
function excerptFor(
  path: string,
  provenance: Provenance,
  sources?: ReadonlyMap<string, string>,
): { text?: string; limitationCodes: string[] } {
  const content = sources?.get(path);
  if (!content) {
    return { limitationCodes: ['EXCERPT_SOURCE_UNAVAILABLE'] };
  }

  const lines = content.split(/\r?\n/);
  const start = Math.max(1, provenance.startLine);
  // Bounded before redaction, not after: a fifty-line range is not an excerpt,
  // and reading it into memory to throw most of it away is wasted work on a
  // large repository.
  const end = Math.min(lines.length, Math.min(provenance.endLine, start + 4));

  const selected = lines.slice(start - 1, end).join('\n');
  if (selected.trim().length === 0) {
    return { limitationCodes: ['EXCERPT_SOURCE_UNAVAILABLE'] };
  }

  const result = safeExcerpt(selected);
  const limitations = [...result.limitationCodes];
  if (provenance.endLine > end) limitations.push('EXCERPT_TRUNCATED');

  return { text: result.text, limitationCodes: [...new Set(limitations)] };
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  sql: 'sql',
  prisma: 'prisma',
  py: 'python',
  go: 'go',
  rb: 'ruby',
  java: 'java',
  php: 'php',
  rs: 'rust',
  vue: 'vue',
  svelte: 'svelte',
  toml: 'toml',
};

function languageOf(path: string): string | undefined {
  const extension = path.split('.').pop()?.toLowerCase();
  return extension ? LANGUAGE_BY_EXTENSION[extension] : undefined;
}

/**
 * Evidence for something read from a manifest, lockfile or configuration file
 * where there is no symbol and the whole file is the evidence.
 */
export function fileEvidence(input: {
  readonly snapshotId: string;
  readonly path: string;
  readonly label: string;
  readonly commitSha?: string;
  readonly contentHash?: string;
  readonly repositoryId?: string;
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly confidence?: Confidence;
  readonly discriminator?: string;
  readonly limitationCodes?: readonly string[];
}): SourceEvidenceRef {
  const path = normalizeSourcePath(input.path);

  return {
    id: evidenceId({
      snapshotId: input.snapshotId,
      path,
      discriminator: input.discriminator,
    }),
    origin: 'REPOSITORY',
    label: input.label,
    repositoryId: input.repositoryId,
    snapshotId: input.snapshotId,
    commitSha: input.commitSha,
    path,
    contentHash: input.contentHash,
    language: languageOf(path),
    extractorId: input.extractorId,
    extractorVersion: input.extractorVersion,
    confidence: input.confidence ?? 'HIGH',
    limitationCodes: input.limitationCodes ?? [],
  };
}
