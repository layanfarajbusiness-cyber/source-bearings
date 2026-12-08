/**
 * How Source Bearings got from the thing you clicked to the code that produced it.
 *
 * A single source window answers "where is this written". It does not answer
 * the question a builder actually has, which is "why does pressing this send
 * an order" — and that question has a shape: this element, inside that
 * component, declared in that file, wired to that action, which lands on that
 * route. Each hop is a fact Source Bearings established; together they are the chain.
 *
 * The rule that makes the chain trustworthy is that every step is built from a
 * canonical identity and carries the evidence for itself. Not from file names:
 * a step reading "defined in `CheckoutForm.tsx`" because the component is
 * called `CheckoutForm` is a coincidence dressed as a derivation, and it is
 * wrong precisely in the repositories where names have drifted from contents —
 * which is most of the repositories worth analysing. So a component step
 * exists only when the extractor resolved a declaration, and a destination
 * step exists only when the action resolved to a route subject. Where a hop
 * could not be established the chain says so and stops, which is a more useful
 * answer than a chain that looks complete.
 */
import type { StaticPageAction, StaticPageModel, StaticPageNode } from '@procli/contracts';

import { displayTarget } from '../page-view/xray';
import { ancestorsOf } from '../page-view/selection';
import { NODE_KIND_WORDS } from '../page-view/view-model';
import { componentIdentity } from './component-identity';

export type EvidenceChainStepKind =
  | 'SELECTED'
  | 'RENDERED_BY'
  | 'DEFINED_IN'
  | 'WIRED_TO'
  | 'LANDS_ON'
  | 'STOPS_HERE';

export interface EvidenceChainStep {
  readonly kind: EvidenceChainStepKind;
  /** The step, in words. */
  readonly text: string;
  /** The reference that establishes it. Absent only on `STOPS_HERE`. */
  readonly evidenceId?: string;
  readonly derivation: StaticPageNode['derivation'];
}

function label(node: StaticPageNode): string {
  const word = (NODE_KIND_WORDS[node.kind] ?? 'element').toLowerCase();
  const name = node.label ?? node.text?.literal ?? node.sourceName;
  return name ? `${word} "${name}"` : word;
}

/**
 * The nearest enclosing node whose component Source Bearings resolved.
 *
 * Nearest rather than outermost: a reader asking what renders a button wants
 * the form it sits in, not the root layout. Walking outwards from the element
 * and stopping at the first resolved declaration is what produces that.
 */
function renderingComponent(
  model: StaticPageModel,
  node: StaticPageNode,
): StaticPageNode | undefined {
  const ancestors = [...ancestorsOf(model, node.id)].reverse();
  return ancestors.find((ancestor) => componentIdentity(ancestor) !== null);
}

function actionsOf(model: StaticPageModel, node: StaticPageNode): readonly StaticPageAction[] {
  return (model.actions ?? []).filter((action) => (node.actionIds ?? []).includes(action.id));
}

export interface EvidenceChainOptions {
  /** Route subject ids to the paths a reader recognises. */
  readonly routeNames?: Readonly<Record<string, string>>;
}

export function buildEvidenceChain(
  model: StaticPageModel,
  node: StaticPageNode,
  options: EvidenceChainOptions = {},
): readonly EvidenceChainStep[] {
  const steps: EvidenceChainStep[] = [];
  const routeNames = options.routeNames ?? {};

  steps.push({
    kind: 'SELECTED',
    text: `The ${label(node)} you selected`,
    evidenceId: (node.evidence ?? [])[0]?.id,
    derivation: node.derivation,
  });

  const own = componentIdentity(node);
  const host = own ? undefined : renderingComponent(model, node);
  const identity = own ?? (host ? componentIdentity(host) : null);

  if (host && identity) {
    steps.push({
      kind: 'RENDERED_BY',
      text: `is rendered by \`${host.sourceName ?? identity.symbolName}\``,
      evidenceId: (host.evidence ?? [])[0]?.id,
      derivation: host.derivation,
    });
  }

  if (identity) {
    steps.push({
      kind: 'DEFINED_IN',
      text: `which is declared as \`${identity.symbolName}\` in \`${identity.path}\``,
      evidenceId: identity.evidenceId,
      derivation: 'RESOLVED',
    });
  } else if (node.sourceName && (node.kind === 'COMPONENT' || node.kind === 'UNKNOWN')) {
    // Named and unresolved is a real state, and it is only this state when the
    // extractor says so by drawing a bounded or unknown region. A `<Link>` that
    // became a link primitive was resolved; reporting it as a component Source Bearings
    // could not follow would invent a gap where there is none.
    steps.push({
      kind: 'STOPS_HERE',
      text: `Source Bearings could not follow \`${node.sourceName}\` to a declaration it can read, so the chain stops here.`,
      derivation: 'UNKNOWN',
    });
  }

  for (const action of actionsOf(model, node)) {
    steps.push({
      kind: 'WIRED_TO',
      text: `the source wires "${action.label}" here`,
      evidenceId: (action.evidence ?? [])[0]?.id,
      derivation: action.derivation,
    });

    if (action.targetRouteSubjectId) {
      const name = routeNames[action.targetRouteSubjectId];
      steps.push({
        kind: 'LANDS_ON',
        text: name
          ? `which resolves to the route \`${name}\``
          : `which resolves to a route in this snapshot`,
        evidenceId: (action.evidence ?? [])[0]?.id,
        derivation: action.derivation,
      });
    } else if (action.unresolvedTarget) {
      steps.push({
        kind: 'STOPS_HERE',
        text: `its destination is built while the application runs, so the chain stops at \`${displayTarget(action.unresolvedTarget)}\`.`,
        derivation: 'UNKNOWN',
      });
    }
  }

  return steps;
}
