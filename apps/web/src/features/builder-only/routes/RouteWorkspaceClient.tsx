'use client';

import * as React from 'react';
import type { PageSourceExcerpt, StaticPageModel } from '@procli/contracts';

import { InspectorPanel, type ComponentUsageIndex } from '../inspector';
import {
  PageViewSurface,
  resolveSelection,
  type PageViewMode,
  type ReconstructionInput,
} from '../page-view';
import type { XrayOverlayId } from '../page-view';
import {
  parseWorkspaceSelection,
  routeWorkspaceHref,
  selectionSearch,
  type WorkspaceQueryParameters,
  type WorkspaceSelection,
} from './workspace-url';

/**
 * Where the replica and the inspector are put together, over one selection.
 *
 * Selection lives here rather than inside either of them. The renderer draws
 * pages and reports which node was picked; the inspector explains a node it is
 * given. Neither needs to know the other exists, and keeping it that way is
 * not tidiness — the renderer's safety tests assert that it renders no
 * component it does not own, and an import of the inspector would widen
 * exactly the surface those tests keep narrow.
 *
 * It also owns the URL. Every choice that changes what is on screen — the
 * element, the state, the view, the overlay, the evidence reference — is
 * written to the address bar, so a link to what the reader is looking at is a
 * link somebody else opens and sees the same thing.
 *
 * The write is `history` rather than a router navigation, deliberately.
 * Selecting a heading is not a page change: routing it through the server
 * would refetch the page model, throw away scroll position and make an
 * interaction that should be instant cost a round trip. A node change pushes,
 * because moving between elements is the movement a reader expects the back
 * button to undo; everything else replaces, because a history entry per
 * overlay toggle turns the back button into a list of things nobody did on
 * purpose.
 *
 * A selection that arrives from a URL is validated against the page before it
 * is used. Shared links outlive commits, and an id from last week names
 * nothing in this one.
 */
export function RouteWorkspaceClient({
  model,
  routeLabel,
  hierarchy,
  routeNames,
  excerpts,
  repository,
  commitSha,
  componentUsage,
  sourceVisible,
  reconstruction,
  basePath,
  parameters,
}: {
  model: StaticPageModel;
  routeLabel: string;
  hierarchy?: React.ReactNode;
  routeNames?: Readonly<Record<string, string>>;
  excerpts?: readonly PageSourceExcerpt[];
  repository?: string;
  commitSha?: string;
  componentUsage?: ComponentUsageIndex;
  sourceVisible?: boolean;
  /** What the server knew about this route before the model was read. */
  reconstruction?: Omit<ReconstructionInput, 'model'>;
  /** The workspace's own path, for links and for history writes. */
  basePath: string;
  /** The parameters this page was rendered with, kept so links survive filters. */
  parameters: WorkspaceQueryParameters;
}): React.JSX.Element {
  // The server's parameters, and the selection this component has written
  // since it last saw them.
  //
  // Held together rather than separately because they can disagree in one
  // direction only: a navigation to another route re-renders this component
  // with new parameters and React may keep the instance, at which point a
  // selection left over from the previous route would describe an element on a
  // page nobody is looking at. Comparing signatures makes the server's
  // parameters win exactly when they changed, and the reader's own selection
  // survive every render where they did not — including the history writes
  // below, which deliberately do not go through the server.
  const signature = JSON.stringify(parameters);
  const fromUrl = React.useMemo(() => parseWorkspaceSelection(parameters), [parameters]);
  const [written, setWritten] = React.useState<{
    readonly signature: string;
    readonly selection: WorkspaceSelection;
  }>({ signature, selection: fromUrl });

  const selection = written.signature === signature ? written.selection : fromUrl;

  const setSelection = React.useCallback(
    (next: WorkspaceSelection) => {
      setWritten({ signature, selection: next });
    },
    [signature],
  );

  // The back and forward buttons move through selections written by this
  // component, so the component has to follow them. Without this the address
  // bar changes and the workspace does not, which is the worst of both.
  React.useEffect(() => {
    function onPopState(): void {
      const search = new URLSearchParams(window.location.search);
      setSelection(parseWorkspaceSelection(Object.fromEntries(search.entries())));
    }

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
    // Re-bound when the writer changes, so a popstate after a navigation
    // records against the parameters the page is actually rendered with.
  }, [setSelection]);

  const resolution = resolveSelection(model, selection.nodeId, selection.stateId);
  const selectedNodeId = resolution.status === 'SELECTED' ? resolution.nodeId : undefined;

  function write(next: WorkspaceSelection, push: boolean): void {
    setSelection(next);

    if (typeof window === 'undefined') return;
    const search = selectionSearch(parameters, next);
    const href = search ? `${basePath}?${search}` : basePath;

    if (push) window.history.pushState(null, '', href);
    else window.history.replaceState(null, '', href);
  }

  function selectNode(nodeId: string): void {
    // A new element clears the evidence reference: keeping it would open the
    // source window on lines belonging to the element the reader just left.
    write({ ...selection, nodeId, evidenceId: undefined }, true);
  }

  return (
    <PageViewSurface
      model={model}
      routeLabel={routeLabel}
      hierarchy={hierarchy}
      reconstruction={reconstruction}
      selectedNodeId={selectedNodeId}
      // Owned here even when it resolves to nothing: a stale or hidden
      // selection must leave the replica with nothing highlighted rather than
      // letting it fall back to a selection of its own.
      selectionFromCaller
      mode={selection.mode}
      overlay={selection.overlay}
      stateId={selection.stateId}
      onSelectNode={selectNode}
      onModeChange={(mode: PageViewMode) => {
        write({ ...selection, mode }, false);
      }}
      onOverlayChange={(overlay: XrayOverlayId) => {
        write({ ...selection, overlay }, false);
      }}
      onStateChange={(stateId: string | undefined) => {
        write({ ...selection, stateId }, false);
      }}
      notice={
        <SelectionNotice
          resolution={resolution}
          model={model}
          onShowState={(stateId, nodeId) => {
            write({ ...selection, stateId, nodeId }, false);
          }}
          onClear={() => {
            write({ ...selection, nodeId: undefined, evidenceId: undefined }, false);
          }}
        />
      }
      inspector={
        <InspectorPanel
          model={model}
          selectedNodeId={selectedNodeId}
          routeNames={routeNames}
          excerpts={excerpts}
          repository={repository}
          commitSha={commitSha}
          componentUsage={componentUsage}
          sourceVisible={sourceVisible}
          selectedStateId={selection.stateId}
          selectedEvidenceId={selection.evidenceId}
          onSelectEvidence={(evidenceId: string) => {
            write({ ...selection, evidenceId }, false);
          }}
          onSelectNode={selectNode}
          routeHref={(routeSubjectId: string) => routeWorkspaceHref(basePath, routeSubjectId)}
        />
      }
    />
  );
}

/**
 * What to say when a shared selection no longer lands anywhere.
 *
 * Two different failures, two different offers. An element hidden by the
 * current state is one click from being right, so the notice offers that
 * click. An element that is not on this page at all is a stale link, and the
 * honest thing is to say the page moved on rather than to select something
 * nearby and let the reader believe it is what they were sent.
 */
function SelectionNotice({
  resolution,
  model,
  onShowState,
  onClear,
}: {
  resolution: ReturnType<typeof resolveSelection>;
  model: StaticPageModel;
  onShowState: (stateId: string | undefined, nodeId: string) => void;
  onClear: () => void;
}): React.JSX.Element | null {
  if (resolution.status === 'NONE' || resolution.status === 'SELECTED') return null;

  if (resolution.status === 'HIDDEN_IN_THIS_STATE') {
    const state = model.states.find((candidate) => candidate.id === resolution.shownInStateId);

    return (
      <div className="pc-notice pc-notice--warning" role="status">
        <div>
          <p className="pc-notice__title">That element is not drawn in this state</p>
          <p className="pc-notice__body">
            The link names an element this page only shows
            {state ? ` in "${state.label}"` : ' in another state'}. Nothing has been selected for
            you, because selecting something else would be answering a different question.
          </p>
          {state ? (
            <button
              type="button"
              className="pc-notice__action"
              onClick={() => {
                onShowState(state.id, resolution.requestedNodeId);
              }}
            >
              {`Show "${state.label}" and select it`}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="pc-notice pc-notice--warning" role="status">
      <div>
        <p className="pc-notice__title">That element is not on this page</p>
        <p className="pc-notice__body">
          The link names an element this reconstruction does not contain — usually because it was
          shared from a different commit. The page is shown as it is now, with nothing selected.
        </p>
        <button type="button" className="pc-notice__action" onClick={onClear}>
          Clear the stale selection
        </button>
      </div>
    </div>
  );
}
