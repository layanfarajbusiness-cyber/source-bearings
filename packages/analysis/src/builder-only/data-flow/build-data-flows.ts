/**
 * Tracing every flow a snapshot can support, in the run that captured it.
 *
 * This is the only moment the repository archive exists. The provider reads
 * whole archives and has no single-file read, so a flow traced later would
 * mean downloading the repository again; a flow traced now costs nothing
 * beyond a parse of files the page extractor has already loaded. Everything
 * about the shape of this module follows from that.
 *
 * Three properties it has to hold, none of which are about output quality.
 *
 * **Bounded, without a dead end.** The snapshot is parsed once and every entry
 * point shares that work. What remains is bounded by wall clock,
 * deterministically ordered and resumable: an entry point this pass did not
 * reach is named and carried in a resume token rather than being permanently
 * invisible because it sorted late.
 *
 * **Never fatal.** A flow that throws costs its own entry point. The run
 * service calls this after the system model and the pages are built and before
 * it commits; an exception escaping here would lose a whole scan over one
 * handler nobody can parse.
 *
 * **Honest about what it did.** The outcome list is as much the product as the
 * flows are. Coverage is computed from it, and coverage is what stops the
 * interface rendering a budget-truncated flow set as a complete one.
 */
import { safeExcerpt } from '@procli/shared/redaction';
import { stableHash } from '@procli/shared/stable-hash';
import type {
  DataFlowDto,
  DataFlowEdgeDto,
  DataFlowGroupDto,
  DataFlowInputDto,
  DataFlowStartKind,
  DataFlowStepDto,
  DataFlowTerminalDto,
  DataFlowUnresolvedDto,
  DataFlowValueDto,
  EvidenceRef,
  KnowledgeDerivationState,
  PageSourceExcerpt,
  StaticPageModel,
} from '@procli/contracts';
import { DATA_FLOW_MODEL_VERSION } from '@procli/contracts';
import {
  MAX_DATA_FLOW_EXCERPT_CHARS,
  MAX_DATA_FLOW_EXCERPT_LINES,
  type StoredDataFlow,
} from '@procli/domain/application-knowledge';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '@procli/domain/system-model';
import { Node } from 'ts-morph';

import { normalizeSourcePath } from '../../system-model/identity';
import { bindingsFor } from '../page-model/module-graph';
import { loadSnapshot, type Snapshot } from '../page-model/source-project';
import type { SourceFile } from '../../workspace/extract/shared';
import {
  DATA_FLOW_EXCERPT_CONTEXT_LINES,
  DATA_FLOW_EXTRACTOR_ID,
  DATA_FLOW_EXTRACTOR_VERSION,
  DATA_FLOW_LIMITATIONS,
  DATA_FLOW_TIME_BUDGET_MS,
  LANE_BY_OPERATION,
  LAYER_BY_OPERATION,
  MAX_CALL_DEPTH,
  MAX_EXCERPTS_PER_FLOW,
  MAX_STEPS_PER_FLOW,
} from './data-flow.constants';
import { formsOnPage, inputsFromForm, type PageForm } from './form-inputs';
import {
  OPERATION_LABELS,
  PLAIN_LANE_PHRASES,
  TERMINAL_LABELS,
  explainStep,
} from './narrative';
import { SubjectIndex } from './subject-index';
import { createTraceState, traceFunction, type TraceState } from './trace-function';

/* ----------------------------------------------------------- entry points */

/** One place a flow can start, and everything needed to walk it. */
interface EntryPoint {
  readonly key: string;
  readonly startKind: DataFlowStartKind;
  readonly subject: CanonicalSystemSubject;
  readonly file: string;
  readonly symbolName: string;
  readonly name: string;
  readonly routeSubjectId?: string;
  readonly routePattern?: string;
  readonly form?: { readonly routeSubjectId: string; readonly form: PageForm };
}

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function detailString(subject: CanonicalSystemSubject, key: string): string | undefined {
  const value = subject.detail?.[key];
  return typeof value === 'string' ? value : undefined;
}

function sourcePathOf(subject: CanonicalSystemSubject): string | undefined {
  const path =
    detailString(subject, 'sourcePath') ?? subject.evidence.find((item) => item.path)?.path;
  return path ? normalizeSourcePath(path) : undefined;
}

function symbolOf(subject: CanonicalSystemSubject): string | undefined {
  const fromEvidence = subject.evidence.find((item) => item.symbolName)?.symbolName;
  if (fromEvidence) return fromEvidence;
  if (subject.technicalName?.includes('#')) return subject.technicalName.split('#')[1];
  return undefined;
}

/**
 * The declaration an entry point names, or nothing.
 *
 * Nothing is a real outcome with a code attached, not a silent skip: a server
 * action whose file is missing from the snapshot and one whose flow is empty
 * look identical on screen, and only one of them is a fact about the
 * application.
 */
function declarationFor(
  snapshot: Snapshot,
  file: string,
  symbolName: string,
): Node | undefined {
  const source = snapshot.parsed(file);
  if (!source) return undefined;

  const fn = source.getFunctions().find((entry) => entry.getName() === symbolName);
  if (fn) return fn;

  if (symbolName === 'default') {
    const exported = source.getFunctions().find((entry) => entry.isDefaultExport());
    if (exported) return exported;
  }

  for (const statement of source.getVariableStatements()) {
    for (const declaration of statement.getDeclarations()) {
      if (declaration.getName() !== symbolName) continue;
      const initializer = declaration.getInitializer();
      if (
        initializer &&
        (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer))
      ) {
        return initializer;
      }
    }
  }

  return undefined;
}

/**
 * The forms on reconstructed pages, keyed by the server action each submits to.
 *
 * Resolved through the page file's own import bindings rather than by name
 * matching across the repository: two applications can both export a
 * `createOrder`, and binding a form to the wrong one would attribute a
 * person's typing to a handler they never reach.
 */
function formsByActionSubject(input: {
  readonly snapshot: Snapshot;
  readonly subjects: SubjectIndex;
  readonly pages: readonly { routeSubjectId: string; model: StaticPageModel }[];
  readonly routeFiles: ReadonlyMap<string, string>;
}): Map<string, { routeSubjectId: string; form: PageForm }> {
  const byAction = new Map<string, { routeSubjectId: string; form: PageForm }>();

  for (const page of input.pages) {
    const pageFile = input.routeFiles.get(page.routeSubjectId);

    for (const form of formsOnPage(page.model)) {
      const action = form.action;
      if (!action) continue;

      if (action.targetSubjectId) {
        if (!byAction.has(action.targetSubjectId)) {
          byAction.set(action.targetSubjectId, { routeSubjectId: page.routeSubjectId, form });
        }
        continue;
      }

      // `action={createOrder}` — the page model recorded the expression it
      // could not resolve. The binding in the page file is what says which
      // `createOrder` that is.
      const symbol = action.unresolvedTarget?.trim();
      if (!symbol || !pageFile || !/^[A-Za-z_$][\w$]*$/.test(symbol)) continue;

      const binding = bindingsFor(input.snapshot, pageFile).get(symbol);
      if (binding?.kind !== 'SNAPSHOT' && binding?.kind !== 'LOCAL') continue;

      const subject = input.subjects.atLocation(
        {
          path: binding.file,
          symbolName: binding.exportName === 'default' ? undefined : binding.exportName,
        },
        ['SERVER_ACTION'],
      );
      if (!subject) continue;

      if (!byAction.has(subject.id)) {
        byAction.set(subject.id, { routeSubjectId: page.routeSubjectId, form });
      }
    }
  }

  return byAction;
}

function discoverEntryPoints(input: {
  readonly snapshot: Snapshot;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly index: SubjectIndex;
  readonly forms: ReadonlyMap<string, { routeSubjectId: string; form: PageForm }>;
}): EntryPoint[] {
  const entries: EntryPoint[] = [];

  for (const subject of input.subjects) {
    const file = sourcePathOf(subject);
    if (!file) continue;

    if (subject.subjectType === 'SERVER_ACTION') {
      const symbolName = symbolOf(subject) ?? subject.humanName;
      const form = input.forms.get(subject.id);
      entries.push({
        key: subject.canonicalKey,
        startKind: form ? 'FORM' : 'SERVER_ACTION',
        subject,
        file,
        symbolName,
        name: form
          ? `Form on ${detailString(input.index.subject(form.routeSubjectId) ?? subject, 'routePattern') ?? 'a page'} submitting to ${symbolName}`
          : `Server function ${symbolName}`,
        routeSubjectId: form?.routeSubjectId,
        routePattern: form
          ? detailString(input.index.subject(form.routeSubjectId) ?? subject, 'routePattern')
          : undefined,
        form,
      });
      continue;
    }

    if (subject.subjectType === 'API_ENDPOINT') {
      const pattern = detailString(subject, 'routePattern');

      // One flow per handler function, not one per route file. A `route.ts`
      // exporting `GET` and `POST` answers two different questions with two
      // different bodies, and tracing only the first would silently drop every
      // write endpoint in a repository that puts both in one file. They share
      // the endpoint subject, because the endpoint is one canonical thing.
      const declared = (detailString(subject, 'methods') ?? detailString(subject, 'method') ?? '')
        .split(',')
        .map((method) => method.trim().toUpperCase())
        .filter((method) => HTTP_METHODS.includes(method));

      const methods = declared.length > 0 ? declared : ['GET'];
      const present = methods.filter(
        (method) => declarationFor(input.snapshot, file, method) !== undefined,
      );

      for (const method of present.length > 0 ? present : methods.slice(0, 1)) {
        entries.push({
          key: `${subject.canonicalKey}#${method}`,
          startKind: 'ROUTE_HANDLER',
          subject,
          file,
          symbolName: method,
          name: `${method} ${pattern ?? subject.humanName}`,
          routePattern: pattern,
        });
      }
      continue;
    }

    if (subject.subjectType === 'BACKGROUND_JOB' || subject.subjectType === 'EVENT_CONSUMER') {
      const symbolName = symbolOf(subject) ?? 'default';
      entries.push({
        key: subject.canonicalKey,
        startKind: 'BACKGROUND_JOB',
        subject,
        file,
        symbolName,
        name: `Background work: ${subject.humanName}`,
      });
      continue;
    }

    if (subject.subjectType === 'ROUTE' && detailString(subject, 'routeKind') !== 'LAYOUT') {
      // Only a page whose component the framework runs on the server can read
      // data at load. A client component's page load reads nothing the server
      // can see, and building a flow for it would draw a database call onto a
      // page that never makes one.
      if (!/(^|\/)page\.(tsx|ts|jsx|js)$/.test(file)) continue;
      const source = input.snapshot.parsed(file);
      if (!source) continue;
      if (/^\s*['"]use client['"]/m.test(input.snapshot.contents.get(file) ?? '')) continue;

      const declaration = declarationFor(input.snapshot, file, 'default');
      if (!declaration) continue;
      if (!isAsync(declaration)) continue;

      entries.push({
        key: subject.canonicalKey,
        startKind: 'PAGE_LOAD',
        subject,
        file,
        symbolName: 'default',
        name: `Loading ${detailString(subject, 'routePattern') ?? subject.humanName}`,
        routeSubjectId: subject.id,
        routePattern: detailString(subject, 'routePattern'),
      });
    }
  }

  // Sorted by canonical key so a budget applies to the same entry points on
  // every run, rather than to whichever the extractor happened to see first.
  return entries.sort((left, right) => left.key.localeCompare(right.key));
}

function isAsync(declaration: Node): boolean {
  if (
    Node.isFunctionDeclaration(declaration) ||
    Node.isArrowFunction(declaration) ||
    Node.isFunctionExpression(declaration) ||
    Node.isMethodDeclaration(declaration)
  ) {
    return declaration.isAsync();
  }
  return false;
}

/* -------------------------------------------------------------- the build */

export interface DataFlowExtractionInput {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly commitSha?: string;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships?: readonly CanonicalSystemRelationship[];
  readonly files: readonly SourceFile[];
  /** Pages already reconstructed in this run, used for form inputs. */
  readonly pages?: readonly { routeSubjectId: string; model: StaticPageModel }[];
  /** A hard cap on entry points for this pass. */
  readonly entryBudget?: number;
  readonly timeBudgetMs?: number;
  readonly clock?: () => number;
  readonly resume?: DataFlowResumeToken;
  readonly now?: () => Date;
}

/**
 * Where a truncated pass stopped, so the next one starts there.
 *
 * Pinned to both the snapshot and the extractor version. A token from a
 * different commit, or from before an extractor change, describes a plan that
 * no longer exists — resuming against it would leave a flow set mixing two
 * readings of the application — so it is refused and the pass starts over.
 */
export interface DataFlowResumeToken {
  readonly snapshotId: string;
  readonly extractorVersion: string;
  readonly nextEntryKey: string;
  readonly completedEntryCount: number;
}

export type DataFlowOutcomeState =
  | 'EXTRACTED'
  | 'SKIPPED_BUDGET'
  | 'NO_SOURCE_FILE'
  | 'NO_DECLARATION'
  | 'FAILED';

export interface DataFlowOutcome {
  readonly entryKey: string;
  readonly startSubjectId: string;
  readonly state: DataFlowOutcomeState;
  readonly limitationCode?: string;
}

export interface DataFlowExtractionResult {
  readonly flows: readonly StoredDataFlow[];
  readonly outcomes: readonly DataFlowOutcome[];
  readonly eligibleEntryCount: number;
  readonly extractedFlowCount: number;
  readonly budgetExhausted: boolean;
  /** Entry points this pass did not reach, by canonical key. */
  readonly deferredEntryKeys: readonly string[];
  readonly resume?: DataFlowResumeToken;
}

/**
 * Trace the data flows for one snapshot.
 *
 * Pure: the same subjects, files and pages produce byte-identical output,
 * which the determinism gate depends on and which is also what makes the
 * budget meaningful — entry points are sorted by canonical key before the
 * budget applies, so two scans of one commit trace the same flows rather than
 * whichever ones the walk happened to reach first.
 */
export function extractDataFlowsForSnapshot(
  input: DataFlowExtractionInput,
): DataFlowExtractionResult {
  const snapshot = loadSnapshot(input.files);
  const index = new SubjectIndex(input.subjects);
  const owners = applicationOwners(input.subjects, input.relationships ?? []);

  const routeFiles = new Map<string, string>();
  for (const subject of input.subjects) {
    if (subject.subjectType !== 'ROUTE') continue;
    const file = sourcePathOf(subject);
    if (file) routeFiles.set(subject.id, file);
  }

  const forms = formsByActionSubject({
    snapshot,
    subjects: index,
    pages: input.pages ?? [],
    routeFiles,
  });

  const entries = discoverEntryPoints({ snapshot, subjects: input.subjects, index, forms });

  const clock = input.clock ?? (() => Date.now());
  const started = clock();
  const timeBudget = input.timeBudgetMs ?? DATA_FLOW_TIME_BUDGET_MS;
  const now = input.now ?? ((): Date => new Date());

  const resumeFrom =
    input.resume &&
    input.resume.snapshotId === input.snapshotId &&
    input.resume.extractorVersion === DATA_FLOW_EXTRACTOR_VERSION
      ? entries.findIndex((entry) => entry.key === input.resume?.nextEntryKey)
      : -1;

  const startAt = resumeFrom >= 0 ? resumeFrom : 0;

  const flows: StoredDataFlow[] = [];
  const outcomes: DataFlowOutcome[] = [];
  const deferred: string[] = [];
  let budgetExhausted = false;

  for (let cursor = startAt; cursor < entries.length; cursor += 1) {
    const entry = entries[cursor]!;

    const withinCount =
      input.entryBudget === undefined || flows.length < input.entryBudget;
    const withinTime = clock() - started < timeBudget;

    if (!withinCount || !withinTime) {
      budgetExhausted = true;
      for (let rest = cursor; rest < entries.length; rest += 1) {
        deferred.push(entries[rest]!.key);
        outcomes.push({
          entryKey: entries[rest]!.key,
          startSubjectId: entries[rest]!.subject.id,
          state: 'SKIPPED_BUDGET',
          limitationCode: DATA_FLOW_LIMITATIONS.NOT_EXTRACTED_WITHIN_BUDGET,
        });
      }
      break;
    }

    try {
      const built = buildFlow({
        entry,
        snapshot,
        index,
        owners,
        snapshotId: input.snapshotId,
        commitSha: input.commitSha,
      });

      if (!built) {
        // Three outcomes, not two. A file that is present and does not parse
        // is `BROKEN` - the source demonstrably contradicts itself - while a
        // file that parses and has no such symbol is `UNKNOWN`: we looked and
        // it is not there. Reporting the first as the second told a reader
        // their handler is missing when what is missing is a parse, and
        // `ENTRY_FILE_DID_NOT_PARSE` could never be emitted at all because
        // the code that raises it discards the state it raises it into.
        const broken = snapshot.hasSyntaxError(entry.file);
        const present = snapshot.parsed(entry.file);

        outcomes.push({
          entryKey: entry.key,
          startSubjectId: entry.subject.id,
          state: broken ? 'FAILED' : present ? 'NO_DECLARATION' : 'NO_SOURCE_FILE',
          limitationCode: broken
            ? DATA_FLOW_LIMITATIONS.ENTRY_FILE_DID_NOT_PARSE
            : present
              ? DATA_FLOW_LIMITATIONS.ENTRY_SYMBOL_NOT_FOUND
              : DATA_FLOW_LIMITATIONS.ENTRY_FILE_NOT_IN_SNAPSHOT,
        });
        continue;
      }

      flows.push({
        tenantId: input.tenantId,
        projectId: input.projectId,
        snapshotId: input.snapshotId,
        flowId: built.flow.flowId,
        startSubjectId: built.flow.startSubjectId,
        flow: built.flow,
        snapshotEligibleEntryCount: entries.length,
        excerpts: built.excerpts(snapshot.contents),
        extractorId: DATA_FLOW_EXTRACTOR_ID,
        extractorVersion: DATA_FLOW_EXTRACTOR_VERSION,
        extractedAt: now().toISOString(),
      });

      outcomes.push({
        entryKey: entry.key,
        startSubjectId: entry.subject.id,
        state: 'EXTRACTED',
      });
    } catch {
      // A flow that throws costs its own entry point. The run service calls
      // this before it commits; an exception escaping here would lose a scan.
      outcomes.push({
        entryKey: entry.key,
        startSubjectId: entry.subject.id,
        state: 'FAILED',
        limitationCode: DATA_FLOW_LIMITATIONS.EXTRACTION_FAILED,
      });
    }
  }

  return {
    flows,
    outcomes,
    eligibleEntryCount: entries.length,
    extractedFlowCount: flows.length,
    budgetExhausted,
    deferredEntryKeys: deferred,
    resume:
      deferred.length > 0
        ? {
            snapshotId: input.snapshotId,
            extractorVersion: DATA_FLOW_EXTRACTOR_VERSION,
            nextEntryKey: deferred[0]!,
            completedEntryCount: flows.length,
          }
        : undefined,
  };
}

/**
 * Which application owns each subject, read from containment.
 *
 * Read from `CONTAINS` relationships rather than from the path, because a
 * repository is free to lay its applications out however it likes and the
 * containment edge is the graph's own answer. The lowest-sorting container
 * wins so a reordered graph files a flow the same way on every run.
 */
function applicationOwners(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
): Map<string, { id: string; name: string }> {
  const containers = new Map<string, CanonicalSystemSubject>();
  for (const subject of subjects) {
    if (
      subject.subjectType === 'APPLICATION' ||
      subject.subjectType === 'SYSTEM' ||
      subject.subjectType === 'WORKSPACE_PACKAGE' ||
      subject.subjectType === 'PACKAGE'
    ) {
      containers.set(subject.id, subject);
    }
  }

  const owners = new Map<string, { id: string; name: string }>();
  for (const relationship of relationships) {
    if (relationship.relationshipType !== 'CONTAINS') continue;
    if (!relationship.targetSubjectId) continue;
    const container = containers.get(relationship.sourceSubjectId);
    if (!container) continue;

    const existing = owners.get(relationship.targetSubjectId);
    if (!existing || container.id < existing.id) {
      owners.set(relationship.targetSubjectId, { id: container.id, name: container.humanName });
    }
  }

  return owners;
}

/* ----------------------------------------------------------- one flow */

interface BuiltFlow {
  readonly flow: DataFlowDto;
  excerpts(sources: ReadonlyMap<string, string>): PageSourceExcerpt[];
}

function buildFlow(input: {
  readonly entry: EntryPoint;
  readonly snapshot: Snapshot;
  readonly index: SubjectIndex;
  readonly owners: ReadonlyMap<string, { id: string; name: string }>;
  readonly snapshotId: string;
  readonly commitSha?: string;
}): BuiltFlow | undefined {
  const { entry, snapshot, index } = input;

  const flowId = `dff_${stableHash(`${input.snapshotId}::${entry.key}`)}`;
  const state: TraceState = createTraceState({
    snapshot,
    context: { snapshotId: input.snapshotId, commitSha: input.commitSha },
    subjects: index,
    flowKey: flowId,
  });

  if (snapshot.hasSyntaxError(entry.file)) {
    state.limitations.add(DATA_FLOW_LIMITATIONS.ENTRY_FILE_DID_NOT_PARSE);
    return undefined;
  }

  const declaration = declarationFor(snapshot, entry.file, entry.symbolName);
  if (!declaration) return undefined;

  // The form's controls are minted before the walk, so a `formData.get('email')`
  // inside the action binds to the value the page already established for the
  // control named `email` — which is what lets a reader follow "Email address"
  // from the screen into the database.
  const inputs: DataFlowInputDto[] = [];
  let formValueIds = new Map<string, string>();

  if (entry.form) {
    const built = inputsFromForm({
      form: entry.form.form,
      routeSubjectId: entry.form.routeSubjectId,
      values: state.values,
    });
    inputs.push(...built.inputs);
    formValueIds = built.valueIdByName;
    for (const [name, valueId] of built.valueIdByName) state.formValues.set(name, valueId);
  }

  const entrySubjectId = entry.subject.id;

  const result = traceFunction(state, {
    file: entry.file,
    declaration,
    label: entry.name,
    symbolName: entry.symbolName,
    subjectId: entrySubjectId,
    depth: 0,
    frameworkProps: entry.startKind === 'PAGE_LOAD',
  });

  void result;

  // Bind each page control to the matching read inside the action. Matched on
  // the submitted field name, which is the only thing the two sides share, and
  // never on the label — two controls can show the same words.
  const bound = bindFormValues(state, formValueIds);

  const values = state.values.all();
  const valuesById = new Map(values.map((value) => [value.id, value]));

  const steps: DataFlowStepDto[] = state.steps.map((step) => ({
    id: step.id,
    subjectId: step.subjectId,
    operation: step.operation,
    lane:
      step.asynchronous && LANE_BY_OPERATION[step.operation] !== 'ASYNC'
        ? 'ASYNC'
        : LANE_BY_OPERATION[step.operation],
    layer: LAYER_BY_OPERATION[step.operation],
    label: step.label,
    // The same step without naming anything from the source, composed from the
    // operation alone. The projection swaps it in for a reader with no source
    // entitlement rather than editing the technical label, because editing
    // prose to remove identifiers is a rule nobody can verify.
    plainLabel: OPERATION_LABELS[step.operation],
    technicalSymbol: step.technicalSymbol,
    inputValueIds: step.inputValueIds,
    outputValueIds: step.outputValueIds,
    mappings: step.mappings,
    condition: step.condition,
    conditionSummary: step.conditionSummary,
    asynchronous: step.asynchronous,
    store: step.store,
    externalTarget: step.externalTarget,
    unresolvedTarget: step.unresolvedTarget,
    routeSubjectId: step.routeSubjectId,
    groupId: step.groupId,
    explanation: explainStep({ step, values: valuesById }),
    derivation: step.derivation,
    evidence: step.evidence,
    limitationCodes: step.limitationCodes,
  }));

  const edges: DataFlowEdgeDto[] = state.edges.map((edge) => ({
    id: edge.id,
    fromStepId: edge.fromStepId,
    toStepId: edge.toStepId,
    kind: edge.kind,
    carriedValueIds: edge.carriedValueIds,
    label: edgeLabel(edge.kind, edge.carriedValueIds, valuesById),
    condition: edge.condition,
    conditionSummary: edge.conditionSummary,
    unresolvedTarget: edge.unresolvedTarget,
    derivation: edge.derivation,
    evidence: edge.evidence,
    limitationCodes: edge.limitationCodes,
  }));

  const groups: DataFlowGroupDto[] = state.groups.map((group, index) => {
    const lane = steps.find((step) => step.groupId === group.id)?.lane ?? 'SERVICE_DOMAIN';
    return {
      id: group.id,
      label: group.label,
      // Composed here rather than in the projection, for the same reason every
      // other plain wording is: the numbering keeps two sections in the same
      // lane distinguishable, which is what the collapsed list needs to stay
      // usable once the symbols are gone.
      plainLabel:
        index === 0
          ? `The first section, ${PLAIN_LANE_PHRASES[lane]}`
          : `Section ${String(index + 1)}, ${PLAIN_LANE_PHRASES[lane]}`,
      subjectId: group.subjectId,
      stepIds: [...group.stepIds],
      lane,
    };
  });

  const terminals: DataFlowTerminalDto[] = state.terminals.map((terminal) => ({
    stepId: terminal.stepId,
    kind: terminal.kind,
    label: terminal.label,
    plainLabel: TERMINAL_LABELS[terminal.kind],
    limitationCodes: terminal.limitationCodes,
  }));

  const unresolved: DataFlowUnresolvedDto[] = state.unresolved.map((item) => ({
    stepId: item.stepId,
    target: item.target,
    reason: item.reason,
    plainReason: item.plainReason,
    limitationCodes: item.limitationCodes,
  }));

  const limitationCodes = [...state.limitations].sort();
  const derivation = weakestDerivation(steps);
  const completeness = readCompleteness({
    steps,
    terminals,
    unresolved,
    truncated: state.truncation.depth || state.truncation.steps,
  });

  const owner = input.owners.get(entrySubjectId);

  const flow: DataFlowDto = {
    version: DATA_FLOW_MODEL_VERSION,
    flowId,
    snapshotId: input.snapshotId,
    commitSha: input.commitSha,
    name: entry.name,
    startKind: entry.startKind,
    startSubjectId: entrySubjectId,
    startRouteSubjectId: entry.routeSubjectId,
    startPageNodeId: entry.form?.form.nodeId,
    applicationSubjectId: owner?.id,
    applicationName: owner?.name,
    routePattern: entry.routePattern,
    inputs: [
      ...inputs,
      ...inputsFromSteps(steps, valuesById, new Set(inputs.map((entry) => entry.valueId))),
    ].sort((left, right) => left.id.localeCompare(right.id)),
    // Only the values something references. A registry entry nothing points at
    // is a value the walk minted and then did not use, and shipping it would
    // put rows in the mapping table that connect to nothing.
    values: state.values.used(referencedValueIds(state.values, steps, edges, inputs)),
    steps,
    edges,
    groups,
    terminals,
    unresolved,
    derivation,
    completeness,
    truncation: {
      depthTruncated: state.truncation.depth,
      stepsTruncated: state.truncation.steps,
      depthLimit: MAX_CALL_DEPTH,
      stepLimit: MAX_STEPS_PER_FLOW,
    },
    limitationCodes: [...new Set([...limitationCodes, ...bound.limitationCodes])].sort(),
  };

  return {
    flow,
    excerpts: (sources) => buildExcerpts(flow, sources),
  };
}

/**
 * Connects a page control to the read of the same field inside the action.
 *
 * Matched on the submitted name only. A label match would join two controls
 * that happen to show the same words, and a positional match would join
 * whichever happened to sort alike — both of which are the "merge unrelated
 * values with the same field name" error this phase must not make. Where a
 * form field is never read by the action, that stays visible as a limitation
 * rather than being quietly dropped.
 */
function bindFormValues(
  state: TraceState,
  formValueIds: ReadonlyMap<string, string>,
): { limitationCodes: string[] } {
  if (formValueIds.size === 0) return { limitationCodes: [] };

  const read = new Set<string>();

  for (const step of state.steps) {
    if (step.operation !== 'USER_INPUT') continue;
    for (const outputId of step.outputValueIds) {
      const value = state.values.get(outputId);
      if (value && formValueIds.has(value.name)) read.add(value.name);
    }
  }

  const unread = [...formValueIds.keys()].filter((name) => !read.has(name));
  return {
    limitationCodes:
      unread.length > 0 ? [DATA_FLOW_LIMITATIONS.FIELD_LINEAGE_NOT_ESTABLISHED] : [],
  };
}

/**
 * The inputs the walk itself found, as opposed to the ones the page supplied.
 *
 * A route handler has no form behind it, so everything entering it is read
 * from the request — and the catalogue's "what enters here" column would be
 * empty for every API in the repository without this.
 */
function inputsFromSteps(
  steps: readonly DataFlowStepDto[],
  values: ReadonlyMap<string, DataFlowValueDto>,
  /** Values a reconstructed control already contributed, listed once. */
  alreadyListed: ReadonlySet<string>,
): DataFlowInputDto[] {
  const sources: Readonly<Partial<Record<string, DataFlowInputDto['source']>>> = {
    USER_INPUT: 'FORM_DATA_KEY',
    ROUTE_PARAMETER: 'ROUTE_PARAMETER',
    SEARCH_PARAMETER: 'SEARCH_PARAMETER',
    REQUEST_BODY: 'JSON_BODY',
    REQUEST_HEADER: 'HEADER',
    REQUEST_COOKIE: 'COOKIE',
    CONFIGURATION_INPUT: 'CONFIGURATION',
  };

  const inputs: DataFlowInputDto[] = [];

  for (const step of steps) {
    const source = sources[step.operation];
    if (!source) continue;

    for (const valueId of step.outputValueIds) {
      if (alreadyListed.has(valueId)) continue;
      const value = values.get(valueId);
      if (!value) continue;

      inputs.push({
        id: `dfi_${step.id}_${valueId}`,
        valueId,
        source,
        technicalName: value.name,
        expectedType: value.typeName,
        constraints: [],
        derivation: value.derivation,
        evidence: [...value.evidence],
        limitationCodes: [...value.limitationCodes],
      });
    }
  }

  return inputs;
}

/**
 * Every value the served flow has to carry.
 *
 * The steps, the edges and the mappings are the obvious part. The part that is
 * easy to get wrong — and was — is the *origins*: a rename and a property read
 * produce a value with an origin and no step of its own, so dropping origins
 * cuts the lineage chain exactly where the mapping table needs it most.
 * Following `email` into `customerEmail` requires the value between them to
 * still be there.
 *
 * Transitive, so a chain of renames survives whole rather than to its first
 * link.
 */
function referencedValueIds(
  values: ValueLookup,
  steps: readonly DataFlowStepDto[],
  edges: readonly DataFlowEdgeDto[],
  inputs: readonly DataFlowInputDto[],
): Set<string> {
  const referenced = new Set<string>();
  const queue: string[] = [];

  const add = (id: string): void => {
    if (referenced.has(id)) return;
    referenced.add(id);
    queue.push(id);
  };

  for (const input of inputs) add(input.valueId);
  for (const edge of edges) for (const id of edge.carriedValueIds) add(id);

  for (const step of steps) {
    for (const id of step.inputValueIds) add(id);
    for (const id of step.outputValueIds) add(id);
    for (const map of step.mappings) {
      for (const id of map.inputValueIds) add(id);
      for (const id of map.outputValueIds) add(id);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const origin of values.get(current)?.candidateOriginValueIds ?? []) add(origin);
  }

  return referenced;
}

/** Just enough of the registry for the closure above. */
interface ValueLookup {
  get(id: string): DataFlowValueDto | undefined;
}

function edgeLabel(
  kind: DataFlowEdgeDto['kind'],
  carried: readonly string[],
  values: ReadonlyMap<string, DataFlowValueDto>,
): string {
  const names = carried
    .map((id) => values.get(id)?.label)
    .filter((label): label is string => label !== undefined);

  const carrying =
    names.length === 0
      ? ''
      : names.length <= 2
        ? ` carrying ${names.map((name) => `“${name}”`).join(' and ')}`
        : ` carrying ${String(names.length)} values`;

  switch (kind) {
    case 'BRANCH_TRUE':
      return `If the check passes${carrying}`;
    case 'BRANCH_FALSE':
      return `Otherwise${carrying}`;
    case 'MERGE':
      return `Both paths continue here${carrying}`;
    case 'ASYNC_HANDOFF':
      return `Handed to background work${carrying}`;
    case 'RETURN':
      return `Back to the caller${carrying}`;
    case 'UNRESOLVED':
      return 'The trail stops here';
    default:
      return `Then${carrying}`;
  }
}

const DERIVATION_RANK: Readonly<Record<KnowledgeDerivationState, number>> = {
  PROVEN: 0,
  RESOLVED: 1,
  INFERRED: 2,
  UNKNOWN: 3,
  BROKEN: 4,
};

function weakestDerivation(steps: readonly DataFlowStepDto[]): KnowledgeDerivationState {
  let weakest: KnowledgeDerivationState = 'PROVEN';
  for (const step of steps) {
    if (DERIVATION_RANK[step.derivation] > DERIVATION_RANK[weakest]) weakest = step.derivation;
  }
  return steps.length === 0 ? 'UNKNOWN' : weakest;
}

/**
 * How complete a trace is, in three words.
 *
 * `COMPLETE` needs an established end and nothing left unresolved along the
 * way; a truncated walk is never complete however much it found. `UNRESOLVED`
 * is reserved for a flow that reached no end at all — which is a real and
 * common outcome for a handler whose whole body is one call into a library.
 */
function readCompleteness(input: {
  readonly steps: readonly DataFlowStepDto[];
  readonly terminals: readonly DataFlowTerminalDto[];
  readonly unresolved: readonly DataFlowUnresolvedDto[];
  readonly truncated: boolean;
}): DataFlowDto['completeness'] {
  if (input.steps.length === 0) return 'UNRESOLVED';
  if (input.terminals.length === 0) return 'UNRESOLVED';
  if (input.unresolved.length > 0 || input.truncated) return 'PARTIAL';
  if (input.steps.some((step) => step.derivation === 'UNKNOWN')) return 'PARTIAL';
  return 'COMPLETE';
}

/* ---------------------------------------------------------------- excerpts */

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
};

/**
 * A redacted window around each evidence range the flow references.
 *
 * Bounded twice, in lines and in characters, because the two limits catch
 * different things: a wide range of short lines and a narrow range of minified
 * ones. Both bounds are the store's contract rather than tuning — a bounded
 * excerpt is evidence, an unbounded one is a copy of the file.
 */
function buildExcerpts(
  flow: DataFlowDto,
  sources: ReadonlyMap<string, string>,
): PageSourceExcerpt[] {
  const byId = new Map<string, EvidenceRef>();

  const add = (evidence: readonly EvidenceRef[]): void => {
    for (const item of evidence) if (!byId.has(item.id)) byId.set(item.id, item);
  };

  for (const step of flow.steps) {
    add(step.evidence);
    for (const map of step.mappings) add(map.evidence);
  }
  for (const value of flow.values) add(value.evidence);
  for (const input of flow.inputs) {
    add(input.evidence);
    for (const constraint of input.constraints) add(constraint.evidence);
  }

  const ordered = [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
  const excerpts: PageSourceExcerpt[] = [];

  for (const evidence of ordered) {
    if (excerpts.length >= MAX_EXCERPTS_PER_FLOW) break;
    const excerpt = excerptFor(evidence, sources);
    if (excerpt) excerpts.push(excerpt);
  }

  return excerpts;
}

function excerptFor(
  evidence: EvidenceRef,
  sources: ReadonlyMap<string, string>,
): PageSourceExcerpt | undefined {
  const { path, startLine, endLine } = evidence;
  if (!path || startLine === undefined) return undefined;

  const content = sources.get(path);
  if (content === undefined) {
    return {
      evidenceId: evidence.id,
      path,
      startLine,
      endLine: endLine ?? startLine,
      excerptStartLine: startLine,
      limitationCodes: ['EXCERPT_SOURCE_UNAVAILABLE'],
    };
  }

  const lines = content.split(/\r?\n/);
  const rangeEnd = Math.min(lines.length, endLine ?? startLine);
  const from = Math.max(1, startLine - DATA_FLOW_EXCERPT_CONTEXT_LINES);
  const to = Math.min(lines.length, rangeEnd + DATA_FLOW_EXCERPT_CONTEXT_LINES);

  const limitationCodes: string[] = [];

  let selected = lines.slice(from - 1, to);
  if (selected.length > MAX_DATA_FLOW_EXCERPT_LINES) {
    selected = selected.slice(0, MAX_DATA_FLOW_EXCERPT_LINES);
    limitationCodes.push('EXCERPT_TRUNCATED');
  }

  const result = safeExcerpt(selected.join('\n'), { maxLength: MAX_DATA_FLOW_EXCERPT_CHARS });
  for (const code of result.limitationCodes) {
    if (!limitationCodes.includes(code)) limitationCodes.push(code);
  }

  return {
    evidenceId: evidence.id,
    path,
    startLine,
    endLine: endLine ?? startLine,
    excerptStartLine: from,
    // Absent rather than empty when nothing could be made safe: a refusal with
    // a reason and a blank file are different answers.
    text: result.text && result.text.length > 0 ? result.text : undefined,
    language: LANGUAGE_BY_EXTENSION[path.split('.').pop() ?? ''],
    limitationCodes,
  };
}
