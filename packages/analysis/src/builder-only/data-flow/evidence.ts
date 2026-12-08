/**
 * Provenance for a step, a mapping or a value.
 *
 * Built before the thing it belongs to rather than attached afterwards, so the
 * walk has no path that produces a step without it. The completion gate for
 * this phase says every step has evidence or an explicit limitation; making
 * the evidence a required argument is how that becomes impossible to get wrong
 * rather than merely required.
 *
 * A near-copy of the page-model evidence writer, and deliberately not a shared
 * one: the only thing the two have in common is the shape of `EvidenceRef`,
 * and the extractor id and version baked into each is precisely what must not
 * be shared — a data-flow claim that reported itself as produced by the page
 * extractor would be unverifiable against either extractor's behaviour.
 */
import { stableHash } from '@procli/shared/stable-hash';
import type { EvidenceRef } from '@procli/contracts';
import type { Node } from 'ts-morph';

import { DATA_FLOW_EXTRACTOR_ID, DATA_FLOW_EXTRACTOR_VERSION } from './data-flow.constants';

export interface EvidenceContext {
  readonly snapshotId?: string;
  readonly commitSha?: string;
}

export interface DataFlowEvidenceInput extends EvidenceContext {
  readonly path: string;
  readonly label: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly symbolName?: string;
  readonly confidence?: EvidenceRef['confidence'];
  readonly limitationCodes?: readonly string[];
}

export function dataFlowEvidence(input: DataFlowEvidenceInput): EvidenceRef {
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
    extractorId: DATA_FLOW_EXTRACTOR_ID,
    extractorVersion: DATA_FLOW_EXTRACTOR_VERSION,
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
  return dataFlowEvidence({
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
