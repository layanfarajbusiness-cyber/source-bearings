import * as React from 'react';
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import { safeStyle, type StyleConditions } from './safe-styles';
import {
  headingLevel,
  isNodeInState,
  isUnattributed,
  NODE_KIND_WORDS,
  nodeAccessibleName,
  propertyPairs,
  readNodeText,
  type PageViewMode,
} from './view-model';
import { overlayAnnotations, type XrayOverlayId } from './xray';
import type { SelectionMove } from './selection';

/**
 * One node of a `StaticPageModel`, drawn.
 *
 * This is the only file in the product that turns extracted data into
 * elements, and everything about it is shaped by what it must not do. It
 * receives data and returns elements of its own choosing; there is no path
 * from a model field to a component, a tag name, a handler or a markup string.
 * A kind it does not recognise cannot occur — the contract closes the set — and
 * if one somehow did, it is drawn as an unknown region rather than skipped.
 *
 * Nothing drawn here is a working control. A control node is a styled span, a
 * link node is a styled span carrying its destination in words, and a field is
 * an inert box. A replica that could navigate or accept typing would be a
 * second application sitting inside the one the reader is using, built out of
 * a repository Source Bearings has deliberately never run.
 *
 * Selection is carried by the wrapper instead, as a `treeitem`. That gives
 * every node a name, a place in the tab order and an `aria-selected` state
 * without nesting interactive controls inside one another, which a page full
 * of buttons and links would otherwise force.
 */
export interface PageNodeProps {
  readonly model: StaticPageModel;
  readonly node: StaticPageNode;
  readonly mode: PageViewMode;
  readonly overlay?: XrayOverlayId;
  readonly selectedNodeId?: string;
  readonly selectedStateId?: string;
  readonly layoutName?: string;
  /** Which conditional declarations apply to the width and theme on screen. */
  readonly conditions?: StyleConditions;
  readonly showLayoutBoundaries?: boolean;
  /** True when this node is inherited layout chrome rather than page-owned content. */
  readonly inheritedLayout?: boolean;
  /**
   * The nodes this overlay may annotate. Omitted means all of them.
   *
   * A dense page produces hundreds of annotations, and hundreds of labels is
   * not an explanation — it is the page made unreadable by the thing that was
   * supposed to explain it. The plan is computed once for the whole page so
   * the choice of what to draw is consistent rather than per-branch.
   */
  readonly annotate?: ReadonlySet<string>;
  readonly onSelectNode?: (nodeId: string) => void;
  /** Keyboard movement, resolved against the model by the surface. */
  readonly onMoveSelection?: (move: SelectionMove, fromNodeId: string) => void;
}

/**
 * Page mode draws the application; X-ray explains it. The same node renders
 * its uncertainty quietly in one and in full in the other, so the page is not
 * buried under the analysis of itself.
 */
const QuietContext = React.createContext(false);

function Text({ node }: { readonly node: StaticPageNode }): React.JSX.Element | null {
  const text = readNodeText(node.text);
  const quiet = React.useContext(QuietContext);

  if (text.kind === 'LITERAL') {
    return <span className="pc-pv-text">{text.value}</span>;
  }

  if (text.kind === 'DYNAMIC' && quiet) {
    // Still marked as not-real text, never a plausible invented value.
    return (
      <span className="pc-pv-placeholder pc-pv-placeholder--quiet" title="Dynamic content">
        {text.description}
      </span>
    );
  }

  if (text.kind === 'DYNAMIC') {
    return (
      <span className="pc-pv-placeholder">
        <span className="pc-pv-placeholder__tag">Dynamic content</span>
        <span className="pc-pv-placeholder__source">{text.description}</span>
      </span>
    );
  }

  return null;
}

function Heading({ node }: { readonly node: StaticPageNode }): React.JSX.Element {
  const content = <Text node={node} />;
  // Written out rather than computed, so no value from the model can ever
  // decide which element is created.
  switch (headingLevel(node)) {
    case 1:
      return <h1 className="pc-pv-heading pc-pv-heading--1">{content}</h1>;
    case 2:
      return <h2 className="pc-pv-heading pc-pv-heading--2">{content}</h2>;
    case 3:
      return <h3 className="pc-pv-heading pc-pv-heading--3">{content}</h3>;
    case 4:
      return <h4 className="pc-pv-heading pc-pv-heading--4">{content}</h4>;
    case 5:
      return <h5 className="pc-pv-heading pc-pv-heading--5">{content}</h5>;
    default:
      return <h6 className="pc-pv-heading pc-pv-heading--6">{content}</h6>;
  }
}

function Caption({ node }: { readonly node: StaticPageNode }): React.JSX.Element | null {
  if (!node.label) return null;
  return <span className="pc-pv-caption">{node.label}</span>;
}

function Asset({ node }: { readonly node: StaticPageNode }): React.JSX.Element {
  const asset = node.asset;
  const word = node.kind === 'ICON' ? 'Icon' : 'Image';

  return (
    <span className={`pc-pv-asset pc-pv-asset--${node.kind.toLowerCase()}`}>
      <span className="pc-pv-asset__tag">{word}</span>
      <span className="pc-pv-asset__detail">
        {asset?.alt ?? node.label ?? 'No alternative text in the source'}
      </span>
      {asset ? <span className="pc-pv-asset__path">{asset.path}</span> : null}
    </span>
  );
}

function Properties({ node }: { readonly node: StaticPageNode }): React.JSX.Element | null {
  const pairs = propertyPairs(node);
  if (pairs.length === 0) return null;

  return (
    <span className="pc-pv-properties">
      {pairs.map(([key, value]) => (
        <span className="pc-pv-properties__pair" key={key}>
          <span className="pc-pv-properties__key">{key}</span>
          <span className="pc-pv-properties__value">{value}</span>
        </span>
      ))}
    </span>
  );
}

function Bounded({ node }: { readonly node: StaticPageNode }): React.JSX.Element | null {
  if (React.useContext(QuietContext)) {
    // A component drawn with its children lets them speak; an empty one is a
    // small labelled box rather than a paragraph of analysis.
    if ((node.children ?? []).length > 0) return null;
    return (
      <span className="pc-pv-bounded pc-pv-bounded--quiet" title="Not reconstructed — see X-ray">
        <span className="pc-pv-bounded__name">{node.sourceName ?? 'Unresolved component'}</span>
      </span>
    );
  }

  return (
    <span className="pc-pv-bounded">
      <span className="pc-pv-bounded__tag">{NODE_KIND_WORDS.COMPONENT}</span>
      <span className="pc-pv-bounded__name">{node.sourceName ?? 'An unnamed component'}</span>
      {node.label ? <span className="pc-pv-bounded__label">{node.label}</span> : null}
      <span className="pc-pv-bounded__note">
        Its internals were not reconstructed.
        {node.unknownReason ? ` ${node.unknownReason}` : ''}
      </span>
      <Properties node={node} />
    </span>
  );
}

function Unknown({ node }: { readonly node: StaticPageNode }): React.JSX.Element {
  if (React.useContext(QuietContext)) {
    return (
      <span className="pc-pv-unknown pc-pv-unknown--quiet" title="Not reconstructed — see X-ray">
        Unresolved content
      </span>
    );
  }

  return (
    <span className="pc-pv-unknown">
      <span className="pc-pv-unknown__tag">{NODE_KIND_WORDS.UNKNOWN}</span>
      <span className="pc-pv-unknown__note">
        {node.unknownReason ?? 'The source does not establish what is drawn here.'}
      </span>
      {node.sourceName ? <span className="pc-pv-unknown__source">{node.sourceName}</span> : null}
    </span>
  );
}

/**
 * The name a field shows when the source did not give it one.
 *
 * A placeholder, a `name` or an `aria-label` is what the application's own
 * user would see or hear, so it beats "Unlabelled field" — which is a
 * statement about this analysis dressed up as part of the page. The fallback
 * stays, because a field with nothing naming it is a real finding.
 */
function fieldName(node: StaticPageNode): string {
  return (
    node.label ??
    node.properties?.['aria-label'] ??
    node.properties?.placeholder ??
    node.properties?.name ??
    node.properties?.id ??
    'Unlabelled field'
  );
}

function Field({ node }: { readonly node: StaticPageNode }): React.JSX.Element {
  return (
    <span className="pc-pv-field">
      <span className="pc-pv-field__label">{fieldName(node)}</span>
      <span className="pc-pv-field__control">
        <Text node={node} />
      </span>
    </span>
  );
}

function Content({ node }: { readonly node: StaticPageNode }): React.JSX.Element | null {
  switch (node.kind) {
    case 'HEADING':
      return <Heading node={node} />;
    case 'TEXT':
      return <Text node={node} />;
    case 'LINK':
      return (
        <span className="pc-pv-link">
          <Text node={node} />
        </span>
      );
    case 'BUTTON':
      return (
        <span className="pc-pv-button">
          <Text node={node} />
        </span>
      );
    case 'FIELD':
      return <Field node={node} />;
    case 'IMAGE':
    case 'ICON':
      return <Asset node={node} />;
    case 'TABLE':
      return (
        <span className="pc-pv-table">
          <Caption node={node} />
          <Properties node={node} />
          <Text node={node} />
        </span>
      );
    case 'LIST':
    case 'DIALOG':
    case 'FORM':
      return (
        <span className={`pc-pv-group pc-pv-group--${node.kind.toLowerCase()}`}>
          <Caption node={node} />
          <Text node={node} />
        </span>
      );
    case 'COMPONENT':
      return <Bounded node={node} />;
    case 'UNKNOWN':
      return <Unknown node={node} />;
    default:
      return <Text node={node} />;
  }
}

function Overlay({
  model,
  node,
  overlay,
  layoutName,
}: {
  readonly model: StaticPageModel;
  readonly node: StaticPageNode;
  readonly overlay: XrayOverlayId;
  readonly layoutName?: string;
}): React.JSX.Element | null {
  const annotations = overlayAnnotations(model, node, overlay, { layoutName });
  if (annotations.length === 0) return null;

  return (
    <span className="pc-pv-overlay" data-overlay={overlay}>
      {annotations.map((annotation, index) => (
        <span className="pc-pv-overlay__line" key={`${annotation.term}-${index}`}>
          <span className="pc-pv-overlay__term">{annotation.term}</span>
          <span className="pc-pv-overlay__detail">{annotation.detail}</span>
          {annotation.derivation ? (
            <span className="pc-pv-overlay__derivation">{annotation.derivation}</span>
          ) : null}
        </span>
      ))}
    </span>
  );
}

export function PageNode(props: PageNodeProps): React.JSX.Element | null {
  const {
    model,
    node,
    mode,
    overlay,
    selectedNodeId,
    selectedStateId,
    annotate,
    onSelectNode,
    onMoveSelection,
  } = props;

  const isSelected = selectedNodeId === node.id;
  const self = React.useRef<HTMLDivElement>(null);

  /**
   * Focus follows the selection, but only when the reader is already in the
   * page.
   *
   * Without this an arrow key moves the highlight and leaves focus behind, so
   * the next press moves from the element the reader has already left and they
   * walk in circles. Applied unconditionally it would be worse: opening a
   * shared link would yank focus into the middle of the replica before the
   * reader has read anything. The guard is the difference — move focus when it
   * is already inside this tree, and otherwise leave it where the reader put
   * it.
   *
   * Declared above the visibility check because a hook cannot be conditional:
   * a node hidden by a state change must run the same hooks as one that is
   * drawn, or React loses track of which state belongs to which element.
   */
  React.useEffect(() => {
    if (!isSelected) return;
    const element = self.current;
    if (!element || element.contains(document.activeElement)) return;

    const tree = element.closest('[role="tree"]');
    if (tree?.contains(document.activeElement)) element.focus();
  }, [isSelected]);

  if (!isNodeInState(node, selectedStateId)) return null;

  const selected = isSelected;
  // A layout's own subtree is inherited chrome; the page nested in its slot,
  // and the loading/error/not-found content beside it, is where page-owned
  // content resumes. Carrying the distinction down the tree is what lets a
  // reader tell "this header comes from a layout two levels up" from "this
  // header belongs to the page" without entering X-ray.
  const ownsRoute = resumesRouteContent(node);
  const layoutName =
    node.kind === 'LAYOUT' ? (node.sourceName ?? node.label) : ownsRoute ? undefined : props.layoutName;
  const inheritedLayout = node.kind === 'LAYOUT' ? true : ownsRoute ? false : props.inheritedLayout;

  const children = (node.children ?? [])
    .map((child) => (
      <PageNode
        key={child.id}
        model={model}
        node={child}
        mode={mode}
        overlay={overlay}
        selectedNodeId={selectedNodeId}
        selectedStateId={selectedStateId}
        layoutName={layoutName}
        conditions={props.conditions}
        showLayoutBoundaries={props.showLayoutBoundaries}
        inheritedLayout={inheritedLayout}
        annotate={annotate}
        onSelectNode={onSelectNode}
        onMoveSelection={onMoveSelection}
      />
    ))
    .filter((child) => child !== null);

  function select(): void {
    onSelectNode?.(node.id);
  }


  /**
   * The tree keys, on a tree.
   *
   * Down and up move through the page in the order it is drawn, left goes to
   * the containing element and right goes into the first child — the standard
   * arrangement for a `tree`, and the one a screen-reader user will already
   * have tried before reading any instructions. Without them a reader with a
   * keyboard reaches every node by tabbing through all of them, which on a
   * three-hundred-node page is not reaching them at all.
   */
  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      select();
      return;
    }

    const move =
      event.key === 'ArrowDown'
        ? 'NEXT'
        : event.key === 'ArrowUp'
          ? 'PREVIOUS'
          : event.key === 'ArrowLeft'
            ? 'PARENT'
            : event.key === 'ArrowRight'
              ? 'FIRST_CHILD'
              : undefined;

    if (!move || !onMoveSelection) return;
    event.preventDefault();
    event.stopPropagation();
    onMoveSelection(move, node.id);
  }

  function onClick(event: React.MouseEvent<HTMLDivElement>): void {
    event.stopPropagation();
    select();
  }

  return (
    <div
      ref={self}
      className={`pc-pv-node pc-pv-node--${node.kind.toLowerCase()}${
        selected ? ' pc-pv-node--selected' : ''
      }`}
      data-node-id={node.id}
      data-kind={node.kind}
      data-derivation={node.derivation}
      data-inherited-layout={inheritedLayout ? 'true' : undefined}
      data-boundaries={props.showLayoutBoundaries && node.kind === 'LAYOUT' ? 'true' : undefined}
      role="treeitem"
      tabIndex={0}
      aria-selected={selected}
      aria-label={nodeAccessibleName(node)}
      style={safeStyle(node.styles ?? [], props.conditions)}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {selected ? <span className="pc-pv-sr">Selected</span> : null}
      {props.showLayoutBoundaries && node.kind === 'LAYOUT' ? (
        <span className="pc-pv-boundary">
          Inherited from {node.sourceName ?? 'a layout'}
        </span>
      ) : null}
      <span className="pc-pv-node__body">
        <QuietContext.Provider value={mode !== 'XRAY'}>
          <Content node={node} />
        </QuietContext.Provider>
      </span>
      {isUnattributed(node) ? (
        <span className="pc-pv-unattributed">
          No evidence was recorded for this element, so it is shown without provenance.
        </span>
      ) : null}
      {mode === 'XRAY' && overlay && (annotate === undefined || annotate.has(node.id)) ? (
        <Overlay model={model} node={node} overlay={overlay} layoutName={layoutName} />
      ) : null}
      {children.length > 0 ? (
        <div className="pc-pv-node__children" role="group">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The page, its route-file siblings, and an unfilled route slot are the
 * route's own content even though a layout encloses them.
 */
function resumesRouteContent(node: StaticPageNode): boolean {
  if (node.kind === 'PAGE' || node.sourceName === 'children') return true;
  return node.kind !== 'LAYOUT' && node.properties?.file !== undefined;
}
