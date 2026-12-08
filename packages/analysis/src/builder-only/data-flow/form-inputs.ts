/**
 * What a person types, read off the reconstructed page.
 *
 * The page model already knows what every route draws, every control on it and
 * the evidence behind each. Re-deriving the form controls from source here
 * would be a second reading of the same files that could disagree with the
 * first — and the one on screen in Page View would be the one a reader
 * believes. So this reads the page model instead.
 *
 * The label is the interesting part. `customerEmail` is what the code calls
 * the field; "Email address" is what the person filling it in sees, and it is
 * the only name a non-coder can follow. Two source constructs establish it —
 * a `<label for>` pointing at the control's id, and a `<label>` wrapped around
 * it — and where neither exists the input has a technical name and no visible
 * label, which is stated rather than filled in with a prettified identifier.
 */
import type {
  DataFlowConstraintDto,
  DataFlowControlKind,
  DataFlowInputDto,
  EvidenceRef,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
} from '@procli/contracts';

import { lookup } from './builtins';
import type { ValueRegistry } from './values';

/** One control on the page, with everything the page model established about it. */
export interface PageFormField {
  readonly nodeId: string;
  readonly technicalName: string;
  readonly visibleLabel?: string;
  readonly controlKind: DataFlowControlKind;
  readonly required?: boolean;
  readonly defaultValue?: string;
  readonly expectedType?: string;
  readonly constraints: readonly DataFlowConstraintDto[];
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface PageForm {
  readonly nodeId: string;
  readonly action?: StaticPageAction;
  readonly fields: readonly PageFormField[];
}

const CONTROL_BY_TYPE: Readonly<Record<string, DataFlowControlKind>> = {
  text: 'TEXT',
  email: 'TEXT',
  password: 'TEXT',
  search: 'TEXT',
  tel: 'TEXT',
  url: 'TEXT',
  number: 'TEXT',
  date: 'TEXT',
  'datetime-local': 'TEXT',
  checkbox: 'CHECKBOX',
  radio: 'RADIO',
  hidden: 'HIDDEN',
  file: 'FILE',
};

/** The HTML attributes that state a rule, and the name each rule keeps. */
const CONSTRAINT_ATTRIBUTES: readonly string[] = [
  'required',
  'minLength',
  'maxLength',
  'min',
  'max',
  'pattern',
  'step',
  'accept',
];

/** The expected type an `input type` establishes, where it establishes one. */
const TYPE_BY_INPUT_TYPE: Readonly<Record<string, string>> = {
  number: 'number',
  range: 'number',
  checkbox: 'boolean',
  date: 'date',
  'datetime-local': 'date',
  email: 'string',
  text: 'string',
  password: 'string',
  tel: 'string',
  url: 'string',
  file: 'file',
};

function flatten(model: StaticPageModel): StaticPageNode[] {
  const out: StaticPageNode[] = [];
  const visit = (node: StaticPageNode): void => {
    out.push(node);
    for (const child of node.children) visit(child);
  };
  for (const root of model.roots) visit(root);
  return out;
}

function descendants(node: StaticPageNode): StaticPageNode[] {
  const out: StaticPageNode[] = [];
  const visit = (entry: StaticPageNode): void => {
    for (const child of entry.children) {
      out.push(child);
      visit(child);
    }
  };
  visit(node);
  return out;
}

/**
 * The visible label for each control on the page, by node id.
 *
 * Two mechanisms, both of which the source has to write down: `for`/`id`, and
 * a label element wrapped around the control. Proximity is deliberately not a
 * third — a heading above a field is not a label, and treating it as one puts
 * a name on screen that the application never attaches to that control.
 */
function labelsByFieldNode(nodes: readonly StaticPageNode[]): Map<string, string> {
  const labels = new Map<string, string>();
  const byId = new Map<string, StaticPageNode>();

  for (const node of nodes) {
    const id = node.properties?.id;
    if (id) byId.set(id, node);
  }

  for (const node of nodes) {
    const text = node.text?.literal?.trim();
    if (!text) continue;

    const htmlFor = node.properties?.htmlFor ?? node.properties?.for;
    if (htmlFor) {
      const target = byId.get(htmlFor);
      if (target) labels.set(target.id, text);
      continue;
    }

    // A control nested inside a *label* that carries the words.
    //
    // The element has to actually be a label. Without that check any ancestor
    // holding text labelled everything beneath it, so
    // `<div>Card details<input name="cardNumber"/><input name="cvc"/></div>`
    // gave both controls the visible label "Card details" - and for a reader
    // without source access that label is the only name they ever see for the
    // field, reported as proven. That is proximity, which the paragraph above
    // rules out on purpose.
    if (!isLabelElement(node)) continue;

    for (const child of descendants(node)) {
      if (child.kind === 'FIELD' && !labels.has(child.id)) labels.set(child.id, text);
    }
  }

  return labels;
}


/**
 * Whether this node is a `<label>`.
 *
 * Read from the element name the reconstruction recorded rather than from the
 * node kind, because a label is not one of the kinds the page model mints - it
 * is a `TEXT` or `REGION` node that happens to be written as `label`.
 */
function isLabelElement(node: StaticPageNode): boolean {
  return (node.sourceName ?? '').toLowerCase() === 'label';
}

/** Text of a label element that has no literal of its own but has text children. */
function labelTextOf(node: StaticPageNode): string | undefined {
  const own = node.text?.literal?.trim();
  if (own) return own;

  for (const child of node.children) {
    const childText = child.text?.literal?.trim();
    if (childText) return childText;
  }
  return undefined;
}

function readField(
  node: StaticPageNode,
  label: string | undefined,
): PageFormField | undefined {
  const technicalName = node.properties?.name;
  // A control with no `name` submits nothing. Recording it as an input would
  // put a field in the flow that never reaches the server.
  if (!technicalName) return undefined;

  const type = node.properties?.type;
  const controlKind: DataFlowControlKind =
    node.sourceName === 'textarea'
      ? 'TEXTAREA'
      : node.sourceName === 'select'
        ? 'SELECT'
        : type
          ? (lookup(CONTROL_BY_TYPE, type) ?? 'UNKNOWN')
          : 'TEXT';

  const constraints: DataFlowConstraintDto[] = [];
  for (const attribute of CONSTRAINT_ATTRIBUTES) {
    const value = node.properties?.[attribute];
    if (value === undefined) continue;
    constraints.push({
      id: `dfc_${node.id}_${attribute}`,
      rule: attribute,
      value: value === 'true' ? undefined : value,
      mechanism: 'HTML_ATTRIBUTE',
      derivation: 'PROVEN',
      evidence: [...node.evidence],
      limitationCodes: [],
    });
  }

  return {
    nodeId: node.id,
    technicalName,
    visibleLabel: label,
    controlKind,
    // Three-valued: absent means the source says nothing, which is not the
    // same as optional.
    required: node.properties?.required === 'true' ? true : undefined,
    defaultValue: node.properties?.defaultValue ?? node.properties?.value,
    expectedType: type ? lookup(TYPE_BY_INPUT_TYPE, type) : undefined,
    constraints,
    evidence: [...node.evidence],
    limitationCodes: [...node.limitationCodes],
  };
}

/**
 * Every form on one reconstructed page, with its controls.
 *
 * A control outside any form is still an input a person types into, so a page
 * with controls and no `<form>` produces one implicit form holding them. The
 * alternative — reporting no inputs — would be wrong about every page that
 * submits through a handler rather than a form element.
 */
export function formsOnPage(model: StaticPageModel): PageForm[] {
  const nodes = flatten(model);
  const labels = labelsByFieldNode(nodes);

  for (const node of nodes) {
    if (node.kind !== 'TEXT') continue;
    const text = labelTextOf(node);
    if (!text) continue;
    for (const child of descendants(node)) {
      if (child.kind === 'FIELD' && !labels.has(child.id)) labels.set(child.id, text);
    }
  }

  const actionsById = new Map((model.actions ?? []).map((action) => [action.id, action]));
  const forms: PageForm[] = [];
  const claimed = new Set<string>();

  for (const node of nodes) {
    if (node.kind !== 'FORM') continue;

    const fields: PageFormField[] = [];
    for (const child of descendants(node)) {
      if (child.kind !== 'FIELD') continue;
      const field = readField(child, labels.get(child.id));
      if (!field) continue;
      fields.push(field);
      claimed.add(child.id);
    }

    const action = node.actionIds
      .map((id) => actionsById.get(id))
      .find((entry): entry is StaticPageAction => entry !== undefined);

    forms.push({ nodeId: node.id, action, fields });
  }

  const loose: PageFormField[] = [];
  for (const node of nodes) {
    if (node.kind !== 'FIELD' || claimed.has(node.id)) continue;
    const field = readField(node, labels.get(node.id));
    if (field) loose.push(field);
  }

  if (loose.length > 0) {
    forms.push({ nodeId: `${model.routeSubjectId}::loose-controls`, fields: loose });
  }

  return forms.sort((left, right) => left.nodeId.localeCompare(right.nodeId));
}

/**
 * Page controls turned into flow inputs, with a value minted for each.
 *
 * The value id it returns per field is what connects a control on a page to
 * the `formData.get('email')` inside the action: the walk mints a value for
 * the read, and the flow builder binds the two by name so a reader can follow
 * "Email address" all the way through.
 */
export function inputsFromForm(input: {
  readonly form: PageForm;
  readonly routeSubjectId: string;
  readonly values: ValueRegistry;
}): { inputs: DataFlowInputDto[]; valueIdByName: Map<string, string> } {
  const inputs: DataFlowInputDto[] = [];
  const valueIdByName = new Map<string, string>();

  for (const field of input.form.fields) {
    const valueId = input.values.register({
      name: field.technicalName,
      visibleLabel: field.visibleLabel,
      kind: 'FIELD',
      typeName: field.expectedType,
      optional: field.required === true ? false : undefined,
      derivation: 'PROVEN',
      discriminator: `forminput::${input.form.nodeId}::${field.technicalName}`,
      evidence: [...field.evidence],
      limitationCodes: [...field.limitationCodes],
    });

    valueIdByName.set(field.technicalName, valueId);

    inputs.push({
      id: `dfi_${input.form.nodeId}_${field.technicalName}`,
      valueId,
      source: 'FORM_FIELD',
      visibleLabel: field.visibleLabel,
      technicalName: field.technicalName,
      expectedType: field.expectedType,
      required: field.required,
      controlKind: field.controlKind,
      defaultValue: field.defaultValue,
      constraints: field.constraints,
      pageNodeId: field.nodeId,
      routeSubjectId: input.routeSubjectId,
      derivation: 'PROVEN',
      evidence: [...field.evidence],
      limitationCodes: [...field.limitationCodes],
    });
  }

  return { inputs, valueIdByName };
}
