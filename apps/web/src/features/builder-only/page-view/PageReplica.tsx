import * as React from 'react';
import type { StaticPageModel } from '@procli/contracts';

import { PageNode } from './PageNode';
import type { SelectionMove } from './selection';
import type { PageViewMode } from './view-model';
import { XRAY_OVERLAYS, overlayPlan, type XrayOverlayId } from './xray';

/**
 * The page replica: one model, drawn once, in whichever view is asked for.
 *
 * Page View and X-ray View are the same call with different arguments. That is
 * the whole design. If the two views had separate drawing code they would
 * drift, and a builder comparing them would have no way to know which one had
 * stopped telling the truth.
 *
 * The replica is a tree rather than a document: every node is a `treeitem`
 * with a name and a selected state, nested in groups that mirror the model.
 * A reader with a keyboard reaches everything a reader with a mouse can click.
 */
export interface PageReplicaProps {
  readonly model: StaticPageModel;
  readonly mode: PageViewMode;
  readonly overlay?: XrayOverlayId;
  readonly selectedNodeId?: string;
  readonly selectedStateId?: string;
  /** Viewport variants the current canvas width falls inside. */
  readonly viewportIds?: readonly string[];
  readonly theme?: string;
  /** Outlines inherited layout chrome so it reads apart from page-owned content. */
  readonly showLayoutBoundaries?: boolean;
  readonly onSelectNode?: (nodeId: string) => void;
  readonly onMoveSelection?: (move: SelectionMove, fromNodeId: string) => void;
}

export function PageReplica(props: PageReplicaProps): React.JSX.Element {
  const { model, mode, overlay, selectedNodeId, selectedStateId, onSelectNode, onMoveSelection } =
    props;

  // Which conditional declarations are in force: the width the canvas is set
  // to and the theme the reader picked. Decided here so every node applies the
  // same answer.
  const conditions = { viewportIds: props.viewportIds, theme: props.theme };

  // Which annotations are drawn is decided once for the page rather than per
  // node, so a dense page narrows to one coherent region instead of each
  // branch making its own decision about what it can afford to draw.
  const plan =
    mode === 'XRAY' && overlay
      ? overlayPlan(model, overlay, { selectedNodeId, selectedStateId })
      : undefined;

  const legend = overlay ? XRAY_OVERLAYS.find((entry) => entry.id === overlay) : undefined;

  const roots = (model.roots ?? []).map((node) => (
    <PageNode
      key={node.id}
      model={model}
      node={node}
      mode={mode}
      overlay={overlay}
      selectedNodeId={selectedNodeId}
      selectedStateId={selectedStateId}
      conditions={conditions}
      showLayoutBoundaries={props.showLayoutBoundaries}
      annotate={plan?.annotate}
      onSelectNode={onSelectNode}
      onMoveSelection={onMoveSelection}
    />
  ));

  const limitations = model.limitations ?? [];

  return (
    <div
      className="pc-pv-replica"
      data-view={mode}
      data-route={model.routeSubjectId}
      data-theme={props.theme ?? 'base'}
    >
      {plan && legend ? (
        <div
          className="pc-pv-legend"
          // Overlay chrome, marked as such: it belongs to the emphasised
          // overlay and disappears with it, and the parity tests strip it by
          // this attribute along with every other annotation.
          data-overlay={overlay}
          role="note"
          aria-label={`${legend.label} legend`}
        >
          <p className="pc-pv-legend__title">{legend.label}</p>
          <p className="pc-pv-legend__description">{legend.description}</p>
          <ul className="pc-pv-legend__list">
            {legend.legend.map((line) => (
              <li className="pc-pv-legend__item" key={line}>
                {line}
              </li>
            ))}
          </ul>
          {plan.summary ? (
            // Always said, never implied by there being fewer labels than
            // elements. A partial overlay a reader believes is complete is
            // worse than no overlay.
            <p className="pc-pv-legend__bound" role="status">
              {plan.summary}
            </p>
          ) : null}
        </div>
      ) : null}
      {roots.length > 0 ? (
        <div className="pc-pv-replica__tree" role="tree" aria-label="Page elements">
          {roots}
        </div>
      ) : (
        <p className="pc-pv-replica__empty">
          Nothing about the structure of this page has been established yet, so there is nothing to
          draw. This is not a page with no content in it.
        </p>
      )}

      {/* Limitations stay under the page rather than over it. A permanent
          technical overlay on someone's own application is an overlay they
          learn to look past, and the notice above the canvas is where the
          reader is told there is something to look at. */}
      {/* X-ray only: in Page View the same codes sit behind the one-line
          reconstruction status above the canvas. */}
      {mode === 'XRAY' && limitations.length > 0 ? (
        <div className="pc-pv-limitations">
          <span className="pc-pv-limitations__title">Not established for this page</span>
          <ul className="pc-pv-limitations__list">
            {limitations.map((code) => (
              <li className="pc-pv-limitations__item" key={code}>
                {code}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
