/**
 * Provenance for a drawable thing.
 *
 * Evidence is built before the node it belongs to, not attached afterwards, so
 * the walk has no path that produces a node without it. The accuracy contract
 * says no visual element without provenance; making the provenance a required
 * argument is how that becomes impossible rather than merely required.
 *
 * Note what is *not* here: an excerpt. Page-model evidence is a range, and the
 * source text is fetched on demand by the inspector at an authorized commit.
 * Carrying excerpts through the model would put repository source into every
 * projection that ever stores a page.
 */
import { stableHash } from '@procli/shared/stable-hash';
import type { EvidenceRef } from '@procli/contracts';
import type { Node } from 'ts-morph';

import { PAGE_MODEL_EXTRACTOR_ID, PAGE_MODEL_EXTRACTOR_VERSION } from './page-model.constants';

export interface EvidenceContext {
  readonly snapshotId?: string;
  readonly commitSha?: string;
}

export interface NodeEvidenceInput extends EvidenceContext {
  readonly path: string;
  readonly label: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly symbolName?: string;
  readonly confidence?: EvidenceRef['confidence'];
  readonly limitationCodes?: readonly string[];
}

export function evidenceRef(input: NodeEvidenceInput): EvidenceRef {
  return {
    id: `ev_${stableHash(
      [
        input.snapshotId ?? '',
        input.path,
        input.symbolName ?? '',
        input.startLine,
        input.endLine,
        input.label,
      ].join('::'),
    )}`,
    origin: 'REPOSITORY',
    label: input.label,
    path: input.path,
    startLine: input.startLine,
    endLine: input.endLine,
    symbolName: input.symbolName,
    commitSha: input.commitSha,
    snapshotId: input.snapshotId,
    extractorId: PAGE_MODEL_EXTRACTOR_ID,
    extractorVersion: PAGE_MODEL_EXTRACTOR_VERSION,
    confidence: input.confidence ?? 'HIGH',
    limitationCodes: [...(input.limitationCodes ?? [])],
  };
}

/** Evidence covering the source range of one AST node. */
export function evidenceForAstNode(input: {
  readonly context: EvidenceContext;
  readonly path: string;
  readonly node: Node;
  readonly label: string;
  readonly symbolName?: string;
  readonly confidence?: EvidenceRef['confidence'];
  readonly limitationCodes?: readonly string[];
}): EvidenceRef {
  return evidenceRef({
    ...input.context,
    path: input.path,
    label: input.label,
    symbolName: input.symbolName,
    startLine: input.node.getStartLineNumber(),
    endLine: input.node.getEndLineNumber(),
    confidence: input.confidence,
    limitationCodes: input.limitationCodes,
  });
}

/** Evidence for a whole file, used where the convention is the evidence. */
export function evidenceForFile(input: {
  readonly context: EvidenceContext;
  readonly path: string;
  readonly label: string;
  readonly lineCount: number;
}): EvidenceRef {
  return evidenceRef({
    ...input.context,
    path: input.path,
    label: input.label,
    startLine: 1,
    endLine: Math.max(1, input.lineCount),
  });
}
