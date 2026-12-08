import * as React from 'react';

/**
 * The three-region route workspace from the product design.
 *
 * Its value is that it does not move. A builder learns one arrangement —
 * hierarchy on the left, the page in the middle, detail on the right — and
 * every route they open afterwards is read with the same eyes. So the regions
 * are fixed here, and their contents are not: the hierarchy and the inspector
 * belong to other workstreams and arrive as slots.
 *
 * Collapsing a side region is what makes the replica dominant on a small
 * screen, so the toggles stay present and named even when the region they
 * control is collapsed, and the region a toggle controls stays in the document
 * so the control still points at something.
 */
export interface RouteWorkspaceProps {
  readonly routeLabel: string;
  readonly hierarchy?: React.ReactNode;
  readonly inspector?: React.ReactNode;
  readonly hierarchyCollapsed?: boolean;
  readonly inspectorCollapsed?: boolean;
  readonly onToggleHierarchy?: () => void;
  readonly onToggleInspector?: () => void;
  readonly toolbar?: React.ReactNode;
  readonly children: React.ReactNode;
}

function Side({
  id,
  region,
  title,
  collapsed,
  onToggle,
  children,
}: {
  readonly id: string;
  /** Which region this is, for layout rules that differ between the two. */
  readonly region: 'hierarchy' | 'inspector';
  readonly title: string;
  readonly collapsed: boolean;
  readonly onToggle?: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <aside
      className="pc-pv-workspace__side"
      aria-label={title}
      data-region={region}
      data-collapsed={collapsed}
    >
      <div className="pc-pv-workspace__sidehead">
        <span className="pc-pv-workspace__sidetitle">{title}</span>
        <button
          type="button"
          className="pc-pv-workspace__toggle"
          aria-expanded={!collapsed}
          aria-controls={id}
          onClick={onToggle}
        >
          {collapsed ? 'Show' : 'Hide'}
          <span className="pc-visually-hidden"> {title.toLowerCase()}</span>
        </button>
      </div>
      <div className="pc-pv-workspace__sidebody" id={id} hidden={collapsed}>
        {collapsed ? null : children}
      </div>
    </aside>
  );
}

export function RouteWorkspace(props: RouteWorkspaceProps): React.JSX.Element {
  const {
    routeLabel,
    hierarchy,
    inspector,
    hierarchyCollapsed = false,
    inspectorCollapsed = false,
    onToggleHierarchy,
    onToggleInspector,
    toolbar,
    children,
  } = props;

  return (
    <div
      className="pc-pv-workspace"
      data-hierarchy-collapsed={hierarchyCollapsed}
      data-inspector-collapsed={inspectorCollapsed}
      // A side region that was never passed is not in the document, so the
      // grid must not keep a column for it — otherwise the replica, the thing
      // the workspace exists for, is squeezed into the narrowest track.
      data-has-hierarchy={hierarchy === undefined ? 'false' : 'true'}
      data-has-inspector={inspector === undefined ? 'false' : 'true'}
    >
      {hierarchy === undefined ? null : (
        <Side
          id="pc-pv-hierarchy"
          region="hierarchy"
          title="Route hierarchy"
          collapsed={hierarchyCollapsed}
          onToggle={onToggleHierarchy}
        >
          {hierarchy}
        </Side>
      )}

      <section className="pc-pv-workspace__centre" aria-label="Page replica">
        <div className="pc-pv-workspace__head">
          <span className="pc-pv-workspace__route">{routeLabel}</span>
          {toolbar}
        </div>
        <div className="pc-pv-surface">{children}</div>
      </section>

      {inspector === undefined ? null : (
        <Side
          id="pc-pv-inspector"
          region="inspector"
          title="Inspector"
          collapsed={inspectorCollapsed}
          onToggle={onToggleInspector}
        >
          {inspector}
        </Side>
      )}
    </div>
  );
}
