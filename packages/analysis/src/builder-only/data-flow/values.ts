/**
 * The values a flow is following, and what to call them.
 *
 * A value is minted once and referenced by id everywhere after, which is what
 * makes a mapping table possible: `email` on the left of one row and `email`
 * on the right of another are the same value only when they are the same id.
 * Two identifiers that merely share a name are two values — merging them would
 * join unrelated lineages that happen to have picked the same word, which is
 * one of the specific errors this phase must not make.
 *
 * Labels are composed from the technical name by a fixed rule, never guessed
 * at. `customerEmail` becomes "Customer email" because that is what splitting
 * on case and sentence-casing produces; it does not become "The customer's
 * email address" because nothing in the source says that. Where the page
 * reconstruction found a visible label, that label is used instead — it is the
 * one name the application itself gives the field.
 */
import { stableHash } from '@procli/shared/stable-hash';
import type {
  DataFlowConstraintDto,
  DataFlowValueDto,
  DataFlowValueKind,
  EvidenceRef,
  KnowledgeDerivationState,
} from '@procli/contracts';

import { DATA_FLOW_LIMITATIONS, MAX_VALUES_PER_FLOW } from './data-flow.constants';

/**
 * Names whose *value* is never shown, whatever the source contains.
 *
 * Matched on the name rather than the content, because the content is exactly
 * what must not be inspected and stored. A flow may say "a configuration value
 * is read here and passed to the payment provider"; it may never say which
 * value or what it holds.
 */
const SENSITIVE_NAME = new RegExp(
  [
    'secret',
    'password',
    'passwd',
    'pwd',
    'token',
    'api[_-]?key',
    'apikey',
    'access[_-]?key',
    'private[_-]?key',
    'credential',
    'auth[_-]?key',
    'client[_-]?secret',
    'session[_-]?key',
    'signing[_-]?key',
    'encryption[_-]?key',
    'connection[_-]?string',
    'database[_-]?url',
    'dsn',
    'authorization',
    'cookie',
  ].join('|'),
  'i',
);

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME.test(name);
}

/**
 * A technical name turned into something a non-coder reads.
 *
 * Deterministic and lossless in one direction: the name is always shown beside
 * the label in the inspector, so a reader can check the rewriting rather than
 * trust it.
 */
export function humanizeValueName(name: string): string {
  const leaf = name.split('.').pop() ?? name;

  const words = leaf
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .toLowerCase();

  if (words.length === 0) return leaf;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface RegisterValueInput {
  /** The identifier or property path as the source writes it. */
  readonly name: string;
  readonly kind: DataFlowValueKind;
  /** The label the application itself shows, where the page reconstruction found one. */
  readonly visibleLabel?: string;
  readonly typeName?: string;
  readonly optional?: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence?: readonly EvidenceRef[];
  readonly limitationCodes?: readonly string[];
  readonly candidateOriginValueIds?: readonly string[];
  /**
   * Distinguishes two values that share a name in one flow.
   *
   * A handler with `const email = …` in two branches has two values, and
   * telling them apart is what stops a mapping table joining one branch's
   * lineage to the other's.
   */
  readonly discriminator: string;
  /** The rules the source states about this value. Never inferred from a name. */
  readonly constraints?: readonly DataFlowConstraintDto[];
  readonly sensitive?: boolean;
}

/**
 * Every value in one flow, minted once and addressed by id.
 *
 * Bounded. A flow that mints more values than a reader could hold has stopped
 * being a flow and become a transcript, so past the cap the registry stops
 * minting and records why — the caller then falls back to object-level
 * lineage, which is a smaller true answer rather than a larger unreadable one.
 */
export class ValueRegistry {
  private readonly values = new Map<string, DataFlowValueDto>();

  private readonly order: string[] = [];

  /**
   * The fields each object value is known to have, by name.
   *
   * This is what stops a lineage graph joining two unrelated fields that
   * travelled inside one object. Without it, `parsed` binds to the object
   * *and* to every field of it, so `parsed.amount` inherits `note` as a
   * possible origin and the mapping table claims a delivery note reached an
   * amount column. With it, a property access finds the one field it names.
   */
  private readonly fields = new Map<string, Map<string, string>>();

  private capped = false;

  constructor(private readonly flowKey: string) {}

  /** True once the cap was hit, so a caller can record the fallback. */
  get exhausted(): boolean {
    return this.capped;
  }

  register(input: RegisterValueInput): string {
    const id = `dfv_${stableHash([this.flowKey, input.name, input.discriminator].join('::'))}`;

    const existing = this.values.get(id);
    if (existing) return id;

    if (this.values.size >= MAX_VALUES_PER_FLOW) {
      this.capped = true;
      return this.registerOverflow();
    }

    const sensitive = input.sensitive ?? isSensitiveName(input.name);

    this.values.set(id, {
      id,
      name: input.name,
      label: input.visibleLabel ?? humanizeValueName(input.name),
      kind: input.kind,
      typeName: input.typeName,
      optional: input.optional,
      candidateOriginValueIds:
        input.candidateOriginValueIds && input.candidateOriginValueIds.length > 0
          ? [...input.candidateOriginValueIds].sort()
          : undefined,
      constraints:
        input.constraints && input.constraints.length > 0 ? [...input.constraints] : undefined,
      sensitive: sensitive ? true : undefined,
      derivation: input.derivation,
      evidence: input.evidence ? [...input.evidence] : [],
      limitationCodes: [
        ...new Set([
          ...(input.limitationCodes ?? []),
          ...(sensitive ? [DATA_FLOW_LIMITATIONS.SECRET_VALUE_NEVER_SHOWN] : []),
          ...(input.candidateOriginValueIds && input.candidateOriginValueIds.length > 1
            ? [DATA_FLOW_LIMITATIONS.AMBIGUOUS_ORIGIN]
            : []),
        ]),
      ].sort(),
    });
    this.order.push(id);

    return id;
  }

  /**
   * The one value every overflowing lineage collapses into.
   *
   * Named rather than silent: a reader following a field into this value is
   * told the flow stopped tracking individual fields, which is a different
   * answer from the field disappearing.
   */
  private registerOverflow(): string {
    const id = `dfv_${stableHash([this.flowKey, '__overflow__'].join('::'))}`;
    if (!this.values.has(id)) {
      this.values.set(id, {
        id,
        name: 'value',
        label: 'A value this flow stopped tracking field by field',
        kind: 'UNKNOWN',
        derivation: 'UNKNOWN',
        evidence: [],
        limitationCodes: [DATA_FLOW_LIMITATIONS.OBJECT_LEVEL_FALLBACK],
      });
      this.order.push(id);
    }
    return id;
  }

  get(id: string): DataFlowValueDto | undefined {
    return this.values.get(id);
  }

  /** Records that `parentId` has a field called `name`, which is `childId`. */
  setField(parentId: string, name: string, childId: string): void {
    const existing = this.fields.get(parentId);
    if (existing) existing.set(name, childId);
    else this.fields.set(parentId, new Map([[name, childId]]));
  }

  /** The field of `parentId` called `name`, if one was recorded. */
  field(parentId: string, name: string): string | undefined {
    return this.fields.get(parentId)?.get(name);
  }

  /**
   * Gives `toId` the same fields `fromId` has.
   *
   * Used when a value is renamed. `const parsed = Schema.parse(…)` mints a new
   * value for `parsed`, and without this the fields the schema established sit
   * on the old one — so `parsed.email` mints a *third* value with no path back
   * to the control the person typed into, and the lineage a reader came to
   * follow stops at the rename.
   */
  copyFields(fromId: string, toId: string): void {
    const source = this.fields.get(fromId);
    if (!source) return;
    for (const [name, childId] of source) this.setField(toId, name, childId);
  }

  /** Every value, in mint order, which is source order for a single pass. */
  all(): readonly DataFlowValueDto[] {
    return this.order
      .map((id) => this.values.get(id))
      .filter((value): value is DataFlowValueDto => value !== undefined);
  }

  /** Only the values something actually references, in a stable order. */
  used(referenced: ReadonlySet<string>): readonly DataFlowValueDto[] {
    return this.all().filter((value) => referenced.has(value.id));
  }
}
