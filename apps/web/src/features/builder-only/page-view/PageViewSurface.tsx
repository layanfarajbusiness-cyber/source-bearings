'use client';

import * as React from 'react';
import type { StaticPageModel } from '@procli/contracts';

import {
  CANVAS_PRESETS,
  DEFAULT_ZOOM,
  activeViewportIds,
  canvasWidthsFor,
  clampCanvasWidth,
  fitZoom,
  zoomIn,
  zoomOut,
} from './canvas-model';
import { pageFidelity } from './fidelity';
import { FidelityNotice } from './FidelityNotice';
import { PageCanvas } from './PageCanvas';
import { PageReplica } from './PageReplica';
import { PageToolbar } from './PageToolbar';
import { ReconstructionNotice } from './ReconstructionNotice';
import { reconstructionStatus, type ReconstructionInput } from './reconstruction-status';
import { RouteWorkspace } from './RouteWorkspace';
import { moveSelection, type SelectionMove } from './selection';
import type { PageViewMode } from './view-model';
import type { XrayOverlayId } from './xray';

/**
 * The one piece of this feature that holds state.
 *
 * Everything it holds is a way of looking: which view, which overlay, which
 * state, which width, which zoom, which theme, which node. None of it is a
 * change to the model, which arrives as a value and leaves untouched — that is
 * what lets the parity tests assert the two views are the same page.
 *
 * Selection is reported outward rather than acted on: this component says
 * which node the reader picked and draws it as picked, and nothing else.
 *
 * Each way of looking is controlled or uncontrolled, the ordinary React way.
 * Left alone this component keeps its own, which is what the fixture tests
 * use. Driven from outside it follows the caller, which is how the workspace
 * puts the view in the URL and shows an inspector beside the replica without
 * this file having to import one — the renderer draws pages, and a renderer
 * that reached into a sibling feature to draw something else would be widening
 * exactly the surface its safety tests exist to keep narrow.
 */
export interface PageViewSurfaceProps {
  readonly model: StaticPageModel;
  readonly routeLabel: string;
  readonly hierarchy?: React.ReactNode;
  readonly inspector?: React.ReactNode;
  /** Everything the caller knows about why this page is, or is not, drawable. */
  readonly reconstruction?: Omit<ReconstructionInput, 'model'>;
  /** Set to drive selection from outside; omit to let this component own it. */
  readonly selectedNodeId?: string;
  /**
   * Whether the caller owns the selection even while nothing is selected.
   *
   * Without this, "the caller has selected nothing" and "there is no caller"
   * are the same value, and a workspace whose shared link pointed at a stale
   * element would fall back to this component's own selection — highlighting
   * something the inspector beside it is not describing. Defaults to whether a
   * selection was passed, which keeps the uncontrolled fixtures working.
   */
  readonly selectionFromCaller?: boolean;
  /**
   * The rest of the way of looking, also controllable from outside.
   *
   * Which view, which overlay and which state are as much a part of "what the
   * reader is looking at" as the selection is, and a link that restored the
   * element but not the state it is visible in would restore nothing. So the
   * workspace can own all four and put them in the URL; left alone, this
   * component keeps them itself, which is what the fixture tests use.
   */
  readonly mode?: PageViewMode;
  readonly overlay?: XrayOverlayId;
  readonly stateId?: string;
  readonly initialMode?: PageViewMode;
  readonly initialOverlay?: XrayOverlayId;
  readonly initialCanvasWidth?: number;
  readonly onSelectNode?: (nodeId: string) => void;
  readonly onModeChange?: (mode: PageViewMode) => void;
  readonly onOverlayChange?: (overlay: XrayOverlayId) => void;
  readonly onStateChange?: (stateId: string | undefined) => void;
  /** Shown above the replica: a stale selection, a hidden element, a notice. */
  readonly notice?: React.ReactNode;
}

const DEFAULT_WIDTH = CANVAS_PRESETS[2]?.width ?? 1280;

export function PageViewSurface(props: PageViewSurfaceProps): React.JSX.Element {
  const { model, routeLabel, hierarchy, inspector, onSelectNode } = props;

  const [ownMode, setOwnMode] = React.useState<PageViewMode>(props.initialMode ?? 'PAGE');
  const [ownOverlay, setOwnOverlay] = React.useState<XrayOverlayId>(
    props.initialOverlay ?? 'COMPONENT_BOUNDARIES',
  );
  const [ownStateId, setOwnStateId] = React.useState<string | undefined>(model.states[0]?.id);

  const mode = props.mode ?? ownMode;
  const overlay = props.overlay ?? ownOverlay;
  const stateId = props.stateId ?? ownStateId;

  function setMode(next: PageViewMode): void {
    if (props.mode === undefined) setOwnMode(next);
    props.onModeChange?.(next);
  }

  function setOverlay(next: XrayOverlayId): void {
    if (props.overlay === undefined) setOwnOverlay(next);
    props.onOverlayChange?.(next);
  }

  function setStateId(next: string | undefined): void {
    if (props.stateId === undefined) setOwnStateId(next);
    props.onStateChange?.(next);
  }

  const [ownSelectedNodeId, setOwnSelectedNodeId] = React.useState<string | undefined>(undefined);
  const [canvasWidth, setCanvasWidth] = React.useState<number>(
    clampCanvasWidth(props.initialCanvasWidth ?? defaultWidthFor(model)),
  );
  const [zoom, setZoom] = React.useState<number>(DEFAULT_ZOOM);
  const [theme, setTheme] = React.useState<string | undefined>(undefined);
  const [showLayoutBoundaries, setShowLayoutBoundaries] = React.useState(false);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [hierarchyCollapsed, setHierarchyCollapsed] = React.useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = React.useState(false);

  const frameRef = React.useRef<HTMLDivElement | null>(null);

  /**
   * Which page the choices this component owns were made about.
   *
   * A state id, a node id, a theme id and the default width all belong to one
   * page's model, and this component stays mounted when the reader opens a
   * different route. `ownStateId` is seeded once from the first state of the
   * first page, so left alone it kept pointing at a state belonging to the page
   * before — and every node conditional on a state was then filtered out of the
   * new page while the picker showed a state the new page does not have. A
   * reader was shown an emptier screen than the application has, which is the
   * one thing this product must not do.
   *
   * Zoom and the boundary outline survive the move. They are preferences about
   * this reader rather than facts about this page, and resetting them would
   * undo a choice the reader made deliberately every time they changed route.
   *
   * Only the state this component owns is reset. A caller driving `stateId` or
   * the selection from the URL is resynced by the caller; reaching for
   * `setStateId` here would fire their `onStateChange` during render, which is
   * a side effect in the middle of rendering rather than a correction to it.
   *
   * Reset during render rather than in an effect: React re-renders immediately
   * with the corrected value, so the stale state never reaches the DOM.
   */
  const [shownRouteId, setShownRouteId] = React.useState(model.routeSubjectId);

  if (shownRouteId !== model.routeSubjectId) {
    setShownRouteId(model.routeSubjectId);
    setOwnStateId(model.states[0]?.id);
    setOwnSelectedNodeId(undefined);
    setCanvasWidth(clampCanvasWidth(defaultWidthFor(model)));
    setTheme(undefined);
  }

  const controlled = props.selectionFromCaller ?? props.selectedNodeId !== undefined;
  const selectedNodeId = controlled ? props.selectedNodeId : ownSelectedNodeId;

  const status = reconstructionStatus({ ...props.reconstruction, model });
  const readings = pageFidelity(model);
  const viewportIds = activeViewportIds(model, canvasWidth);

  function select(nodeId: string): void {
    if (!controlled) setOwnSelectedNodeId(nodeId);
    onSelectNode?.(nodeId);
  }

  /**
   * A keyboard move, resolved against the model.
   *
   * A move that lands nowhere — next at the end of the page, a parent that the
   * current state hides — leaves the selection alone rather than wrapping. A
   * reader who pressed a key and was sent to the top of the page has been
   * moved somewhere they did not ask to go.
   */
  function move(direction: SelectionMove, fromNodeId: string): void {
    const next = moveSelection(model, fromNodeId, direction, stateId);
    if (next) select(next);
  }

  function fitToWidth(): void {
    // Falls back to actual size rather than guessing a ratio when the frame
    // has not been measured — in a server render or a test there is no layout
    // to fit to, and inventing one would move the page under the reader.
    const available = frameRef.current?.clientWidth ?? 0;
    setZoom(available > 0 ? fitZoom(canvasWidth, available) : DEFAULT_ZOOM);
  }

  function reset(): void {
    setCanvasWidth(clampCanvasWidth(defaultWidthFor(model)));
    setZoom(DEFAULT_ZOOM);
    setTheme(undefined);
    setStateId(model.states[0]?.id);
    setShowLayoutBoundaries(false);
  }

  return (
    <RouteWorkspace
      routeLabel={routeLabel}
      hierarchy={hierarchy}
      inspector={inspector}
      hierarchyCollapsed={hierarchyCollapsed}
      inspectorCollapsed={inspectorCollapsed}
      onToggleHierarchy={() => setHierarchyCollapsed((value) => !value)}
      onToggleInspector={() => setInspectorCollapsed((value) => !value)}
      toolbar={
        <PageToolbar
          model={model}
          mode={mode}
          overlay={overlay}
          canvasWidth={canvasWidth}
          zoom={zoom}
          theme={theme}
          stateId={stateId}
          showLayoutBoundaries={showLayoutBoundaries}
          advancedOpen={advancedOpen}
          onModeChange={setMode}
          onOverlayChange={setOverlay}
          onCanvasWidthChange={(width) => setCanvasWidth(clampCanvasWidth(width))}
          onZoomIn={() => setZoom((value) => zoomIn(value))}
          onZoomOut={() => setZoom((value) => zoomOut(value))}
          onFitToWidth={fitToWidth}
          onActualSize={() => setZoom(DEFAULT_ZOOM)}
          onReset={reset}
          onThemeChange={setTheme}
          onStateChange={setStateId}
          onToggleLayoutBoundaries={() => setShowLayoutBoundaries((value) => !value)}
          onToggleAdvanced={() => setAdvancedOpen((value) => !value)}
        />
      }
    >
      {props.notice}

      <FidelityNotice
        status={status}
        readings={readings}
        limitationCodes={model.limitations}
        unresolvedCount={unresolvedNodeCount(model)}
      />

      {status.drawsReplica ? (
        <PageCanvas
          width={canvasWidth}
          zoom={zoom}
          label={`Reconstruction of ${routeLabel}`}
          frameRef={frameRef}
        >
          <PageReplica
            model={model}
            mode={mode}
            overlay={mode === 'XRAY' ? overlay : undefined}
            selectedNodeId={selectedNodeId}
            selectedStateId={stateId}
            viewportIds={viewportIds}
            theme={theme}
            showLayoutBoundaries={showLayoutBoundaries}
            onSelectNode={select}
            onMoveSelection={move}
          />
        </PageCanvas>
      ) : (
        <ReconstructionNotice status={status} />
      )}
    </RouteWorkspace>
  );
}

/**
 * The width a page opens at.
 *
 * The narrowest breakpoint the source declares, when it declares any: a page
 * that expresses a mobile layout should be shown the layout it expresses
 * rather than a desktop default that hides the very rules it has. Otherwise a
 * desktop preset, which claims nothing.
 */
function defaultWidthFor(model: StaticPageModel): number {
  const fromSource = canvasWidthsFor(model).find((entry) => entry.kind === 'SOURCE');
  return fromSource?.width ?? DEFAULT_WIDTH;
}

/** Elements drawn as placeholders: opaque components, unknown regions, dynamic text. */
function unresolvedNodeCount(model: StaticPageModel): number {
  let count = 0;
  const visit = (nodes: StaticPageModel['roots']): void => {
    for (const node of nodes) {
      if (node.kind === 'COMPONENT' || node.kind === 'UNKNOWN' || node.text?.dynamicDescription) count += 1;
      visit(node.children ?? []);
    }
  };
  visit(model.roots ?? []);
  return count;
}
