/**
 * A traced flow, as one role may see it.
 *
 * A flow carries more source than anything else Builder Only serves: a file
 * and a range on every step, the expression a branch tests, the symbol a call
 * names, the literal a resolver could not follow, and a window of source
 * beside each. Builder Only is a builder's product, but a project can have
 * readers without source visibility, so the same flow has to be servable to
 * somebody who may not see source at all.
 *
 * What redaction removes is provenance, never structure. A flow stripped of
 * its steps would render as an application where nothing happens to a value —
 * the reader would be shown a lie about their system because of a rule about
 * their permissions. So the steps, the lanes, the mappings, the plain-language
 * explanations and the terminals all survive; the paths, ranges, symbols,
 * conditions, unresolved literals and excerpts do not.
 *
 * A value marked `sensitive` — a configuration value, a token, a connection
 * string — is described and never quoted, for every reader. Its *name* is
 * source like any other identifier, so it travels to a reader entitled to see
 * source and not to anyone else; its contents travel to nobody, because the
 * extractor never reads them in the first place.
 *
 * Nothing here edits prose to remove identifiers. The step and every mapping
 * carry a second, source-free wording composed by the analysis, and this
 * swaps one for the other. Rewriting "renamed from `email` to `customerEmail`"
 * into something safe is a rule nobody can verify, and the one that got it
 * wrong would leak a column name into a reader's mapping table.
 */
import type {
  DataFlowDto,
  DataFlowEdgeDto,
  DataFlowInputDto,
  DataFlowStepDto,
  DataFlowValueDto,
  DataFlowView,
} from '@procli/contracts';
import { DATA_FLOW_MODEL_VERSION } from '@procli/contracts';
import type { StoredDataFlow } from '@procli/domain/application-knowledge';
import { seesSource } from '@procli/domain/system-model';
import type { RoleProjection } from '@procli/domain/system-model';

import { narrowEvidenceRef } from './page-model-projection';

/** Said in place of a sentence that named a file or a symbol. */
const REDACTED_BELIEF =
  'Procli read this from the analysed source. Where in the source is not shown to this reader.';

const REDACTED_UNRESOLVED =
  'Part of this step could not be established from the source alone. What it was reaching for is not shown to this reader.';

/**
 * The name a sensitive value is shown under.
 *
 * Not a blank. A value with no name reads as a value nobody recorded, while
 * this reads as what it is: something the source uses whose identity the
 * product deliberately withholds.
 */
const SENSITIVE_NAME = 'a configuration value';

function narrowValue(value: DataFlowValueDto, role: RoleProjection): DataFlowValueDto {
  const evidence = value.evidence.map((item) => narrowEvidenceRef(item, role));

  if (seesSource(role)) return { ...value, evidence };

  // The identifier is source. The label is the product's own wording, composed
  // from the identifier by a fixed rule and safe to show — any reader is entitled
  // to know that an email address moves through this flow, and not entitled to
  // know the column it lands in.
  return {
    ...value,
    name: value.sensitive ? SENSITIVE_NAME : value.label,
    // The same rule the inputs get, for the same reason: the rule is a fact
    // about the shape and travels, the bound and the developer's own message
    // are source and do not. Spreading the value would have carried a regular
    // expression written in a file this reader may not open.
    constraints: value.constraints?.map((constraint) => ({
      ...constraint,
      value: undefined,
      message: undefined,
      evidence: constraint.evidence.map((item) => narrowEvidenceRef(item, role)),
    })),
    // The label is humanized from the identifier, so for a sensitive value it
    // is the identifier with different capitalisation. Redacting the name and
    // keeping the label would put `Authorization` on screen beside "a
    // configuration value".
    label: value.sensitive ? SENSITIVE_NAME : value.label,
    // The type as the source writes it: `Prisma.OrderCreateInput`,
    // `InternalAdminRequest`. `narrowEvidenceRef` strips `symbolName` for this
    // reader, and this is a symbol.
    typeName: undefined,
    evidence,
  };
}

function narrowStep(step: DataFlowStepDto, role: RoleProjection): DataFlowStepDto {
  const evidence = step.evidence.map((item) => narrowEvidenceRef(item, role));
  const mappings = step.mappings.map((mapping) => ({
    ...mapping,
    summary: seesSource(role) ? mapping.summary : mapping.plainSummary,
    fallbackReason: seesSource(role) ? mapping.fallbackReason : undefined,
    evidence: mapping.evidence.map((item) => narrowEvidenceRef(item, role)),
  }));

  if (seesSource(role)) return { ...step, evidence, mappings };

  return {
    ...step,
    evidence,
    mappings,
    // The technical label names the field, the entity or the function. The
    // plain one says what happened without naming anything.
    label: step.plainLabel,
    // The symbol as written — a function name, a table name, a call chain.
    // `narrowEvidenceRef` strips exactly this as `symbolName`; leaving it here
    // would make that strip decorative.
    technicalSymbol: undefined,
    // The branch expression as written: identifiers, flag names, permission
    // checks. The plain-language summary beside it is source-free by
    // construction and is what the interface shows, so removing the expression
    // costs this reader nothing.
    condition: undefined,
    // Whatever the source wrote where a destination should be. The step still
    // reports itself unresolved through its derivation and limitation codes,
    // so the gap stays visible; only the literal goes.
    unresolvedTarget: undefined,
    // The host or package a call leaves through - `api.stripe.com`, an
    // internal package name. Which third parties an application integrates
    // with, and what its private dependencies are called, is exactly what a
    // reader without source access is not being shown. The step keeps its
    // operation, so "this leaves the application" survives.
    externalTarget: undefined,
    store: step.store
      ? {
          ...step.store,
          // Column names are the shape of the customer's data model. The
          // operation and the entity survive, because "this writes to orders"
          // is what any reader is entitled to know.
          writtenFields: [],
          readFields: [],
          filterKeys: [],
        }
      : undefined,
    explanation: {
      ...step.explanation,
      // "What this step does" is the technical label as a sentence. The plain
      // label is the same step without naming anything, and it has to be
      // swapped here too — the label was redacted above and the explanation
      // beside it would otherwise carry the identifier through untouched.
      action: asSentence(step.plainLabel),
      belief: REDACTED_BELIEF,
      unresolved:
        step.unresolvedTarget === undefined ? step.explanation.unresolved : REDACTED_UNRESOLVED,
    },
  };
}

function asSentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function narrowEdge(edge: DataFlowEdgeDto, role: RoleProjection): DataFlowEdgeDto {
  const evidence = edge.evidence.map((item) => narrowEvidenceRef(item, role));
  if (seesSource(role)) return { ...edge, evidence };

  return { ...edge, evidence, condition: undefined, unresolvedTarget: undefined };
}

function narrowInput(input: DataFlowInputDto, role: RoleProjection): DataFlowInputDto {
  const evidence = input.evidence.map((item) => narrowEvidenceRef(item, role));
  const constraints = input.constraints.map((constraint) => ({
    ...constraint,
    // The rule survives - "this is required", "this has a maximum length" is
    // what a reader came for. The bound and the developer's own message do
    // not: a `pattern` is a regular expression out of the source, and a
    // message is source text somebody wrote.
    value: seesSource(role) ? constraint.value : undefined,
    message: seesSource(role) ? constraint.message : undefined,
    evidence: constraint.evidence.map((item) => narrowEvidenceRef(item, role)),
  }));

  if (input.source === 'CONFIGURATION') {
    // The value is never read, so it cannot leak. The name is source, and goes
    // the way every other identifier goes.
    return {
      ...input,
      technicalName: seesSource(role) ? input.technicalName : SENSITIVE_NAME,
      visibleLabel: 'A configuration value',
      defaultValue: undefined,
      evidence,
      constraints,
    };
  }

  if (seesSource(role)) return { ...input, evidence, constraints };

  return {
    ...input,
    // Never the raw identifier. Inputs minted from a handler's own reads have
    // no `visibleLabel` at all - `header.x-customer-email`, `searchParams.email`
    // - and falling back to the identifier is how a header name reaches a
    // reader who gets no paths, no symbols and no excerpts for the same flow.
    technicalName: input.visibleLabel ?? humanize(input.technicalName),
    // A literal the source writes into a control. A hidden field carrying a
    // token is a literal like any other, and nothing upstream redacts it, so
    // it does not travel to a reader who may not read the file it came from.
    defaultValue: undefined,
    // The type as the source states it, same reasoning as `value.typeName`.
    expectedType: undefined,
    evidence,
    constraints,
  };
}

/**
 * An identifier as words.
 *
 * The same rule `humanizeValueName` applies in the analysis, repeated here
 * because an input's technical name does not pass through the value registry.
 * It removes the punctuation that makes a string read as source; it is not a
 * redaction, and nothing secret is allowed to rely on it.
 */
function humanize(name: string): string {
  const words = name
    .replace(/^[a-z]+\./i, '')
    .replace(/[_.\-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (words.length === 0) return 'A value';
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

export function buildDataFlowView(
  stored: StoredDataFlow,
  options: { readonly role: RoleProjection },
): DataFlowView {
  const { role } = options;
  const flow = stored.flow;

  return {
    version: DATA_FLOW_MODEL_VERSION,
    flow: {
      ...flow,
      inputs: flow.inputs.map((input) => narrowInput(input, role)),
      values: flow.values.map((value) => narrowValue(value, role)),
      steps: flow.steps.map((step) => narrowStep(step, role)),
      edges: flow.edges.map((edge) => narrowEdge(edge, role)),
      unresolved: flow.unresolved.map((entry) => ({
        ...entry,
        target: seesSource(role) ? entry.target : undefined,
        // The reason quotes the same specifier `target` withholds one line
        // above. Stripping one and keeping the other left the string on the
        // screen and the strip looking done.
        reason: seesSource(role) ? entry.reason : entry.plainReason,
      })),
      // A group is labelled with the function or route it was opened for, and
      // the interface renders that list. Everything else on the flow is
      // narrowed by name above; these three ride the spread, which is why
      // they have to be named explicitly rather than left to it.
      groups: flow.groups.map((group) => ({
        ...group,
        label: seesSource(role) ? group.label : group.plainLabel,
      })),
      // Terminal labels are composed from source literals: the host a request
      // is sent to, the route a redirect reaches, the table a write lands in.
      // The kind's own wording says what *kind* of ending it is, which is what
      // this reader is entitled to.
      terminals: flow.terminals.map((terminal) => ({
        ...terminal,
        label: seesSource(role) ? terminal.label : terminal.plainLabel,
      })),
      // `narrowFlowForCatalogue` already withholds this from the row. Leaving
      // it on the detail view meant opening the flow showed the route the
      // catalogue had just refused.
      routePattern: seesSource(role) ? flow.routePattern : undefined,
      // The flow's own name embeds a route and a symbol. A reader who may not
      // see either still needs something to call it.
      name: seesSource(role) ? flow.name : plainFlowName(flow),
    },
    // All or nothing. A partially redacted excerpt is still source text, and
    // there is no version of "some of the file" that is safe for a reader who
    // may not see the file.
    excerpts: seesSource(role) ? stored.excerpts : [],
    extractorId: stored.extractorId,
    extractorVersion: stored.extractorVersion,
    extractedAt: stored.extractedAt,
  };
}

/**
 * A name for a flow that names nothing from the source.
 *
 * Composed from the kind of thing it starts at rather than from the route or
 * the symbol. Deliberately vague, and deliberately not blank: a row with no
 * name is a row a reader cannot refer to.
 */
function plainFlowName(flow: DataFlowDto): string {
  switch (flow.startKind) {
    case 'FORM':
      return 'Something submitted from a form';
    case 'PAGE_FIELD':
      return 'Something typed into a field';
    case 'SERVER_ACTION':
      return 'Something handled by a server function';
    case 'ROUTE_HANDLER':
      return 'Something handled by a request handler';
    case 'PAGE_LOAD':
      return 'Data read when a page loads';
    case 'SERVICE':
      return 'Something handled by a service';
    default:
      return 'Work done in the background';
  }
}

/**
 * A flow narrowed for counting and listing rather than for display.
 *
 * The catalogue never shows a step, but it does show store names and route
 * patterns, and those go through the same rules — a row that leaked what the
 * detail view withholds would be the leak nobody looks for.
 */
export function narrowFlowForCatalogue(
  flow: DataFlowDto,
  role: RoleProjection,
): DataFlowDto {
  if (seesSource(role)) return flow;

  return {
    ...flow,
    name: plainFlowName(flow),
    routePattern: undefined,
    steps: flow.steps.map((step) => narrowStep(step, role)),
    values: flow.values.map((value) => narrowValue(value, role)),
    inputs: flow.inputs.map((input) => narrowInput(input, role)),
    edges: flow.edges.map((edge) => narrowEdge(edge, role)),
  };
}
