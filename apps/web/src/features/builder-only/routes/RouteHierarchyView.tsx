import * as React from 'react';
import type { RouteTreeRow, RouteTreeView } from '@procli/analysis/builder-only/routes';
import { ROUTE_KIND_LABELS } from '@procli/analysis/builder-only/routes';

import { DerivationBadge } from '../components/DerivationBadge';
import { GlossaryTerm } from './GlossaryTerm';
import { RouteIcon, type RouteGlyph } from './RouteIcon';
import { TreeKeyboardScope } from './TreeKeyboardScope';
import {
  routesHref,
  selectRouteHref,
  toggleBranchHref,
  type RouteQueryParameters,
  type RouteView,
} from './query';

/**
 * The hierarchy, rendered one window at a time.
 *
 * The only list this component maps over is `view.rows`, which the tree
 * selection has already bounded. That is deliberate and it is the property
 * most easily lost here: a component that mapped over the index instead would
 * be correct on a fixture and would render two thousand rows on a real
 * application, whatever the row list around it was called.
 *
 * Every row carries what a reader scanning a tree needs and nothing else — the
 * name, the address, what kind of thing it is, how many routes are beneath it,
 * and whether anything about it is unresolved. Everything further belongs in
 * the inspector, because a tree row that tries to explain itself stops being
 * scannable, which is the only thing a tree is for.
 *
 * Two densities. As the main view the rows carry their address and their
 * readings; as the navigator beside a map or a page they carry the name and a
 * marker, because the column is narrow and its only job there is moving
 * between routes.
 */
export function RouteHierarchyView({
  basePath,
  parameters,
  view,
  selectionView,
  compact = false,
  expandMoreHref,
  emptyReason,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  view: RouteTreeView;
  /** Where a route link keeps the reader: a catalogue view, or the route's page. */
  selectionView: RouteView | 'page';
  compact?: boolean;
  /**
   * Where "one more level" goes, or nothing when there is no more to open.
   *
   * Absent rather than inert: a control that reloads the page unchanged
   * teaches a reader the tree has no more levels.
   */
  expandMoreHref?: string;
  emptyReason?: React.ReactNode;
}): React.JSX.Element {
  const shown = view.rows.length;
  const firstRow = shown > 0 ? view.offset + 1 : 0;

  return (
    <section
      className={['pc-rw-panel', 'pc-rw-tree', compact ? 'pc-rw-tree--compact' : '']
        .filter(Boolean)
        .join(' ')}
      aria-labelledby="pc-rw-tree-title"
    >
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-rw-tree-title">
          Application navigator
        </h2>
        <div className="pc-rw-tree__controls">
          {/* One level rather than everything, for a reader walking down a
              large tree who does not want two thousand rows to do it. */}
          {expandMoreHref ? (
            <a className="pc-rw-link" href={expandMoreHref}>
              Expand one more level
            </a>
          ) : null}
          <a
            className="pc-rw-link"
            href={routesHref(basePath, parameters, { expand: 'all', open: undefined })}
          >
            Expand everything
          </a>
          <a
            className="pc-rw-link"
            href={routesHref(basePath, parameters, { expand: undefined, open: undefined })}
          >
            Collapse all
          </a>
        </div>
      </header>

      <p className="pc-route-summary pc-rw-tree__summary" role="status" aria-live="polite">
        {view.matchedRoutes.toLocaleString()} routes match. Showing rows{' '}
        {firstRow.toLocaleString()}–{(view.offset + shown).toLocaleString()} of{' '}
        {view.totalRows.toLocaleString()} currently open.
      </p>

      <div className="pc-rw-tree__body">
        {shown === 0 ? (
          emptyReason ?? (
            <p className="pc-route-summary">
              Nothing matches this search and filter combination. That is a statement about the
              filters, not about the application.
            </p>
          )
        ) : (
          <TreeKeyboardScope label="Route hierarchy">
            {view.rows.map((row) => (
              <TreeRow
                key={row.id}
                row={row}
                basePath={basePath}
                parameters={parameters}
                selectionView={selectionView}
                compact={compact}
              />
            ))}
          </TreeKeyboardScope>
        )}

        {view.truncated ? (
          <p className="pc-route-summary">
            More rows are open than are drawn here. The rest are not shown, not absent.
          </p>
        ) : null}

        <Paging basePath={basePath} parameters={parameters} view={view} />
      </div>
    </section>
  );
}

function branchGlyph(row: RouteTreeRow): RouteGlyph {
  if (row.kind === 'APPLICATION') return 'app';
  if (row.kind === 'ROUTE_GROUP' || row.kind === 'PARALLEL_SLOT') return 'group';
  return 'folder';
}

function routeGlyph(row: RouteTreeRow): RouteGlyph {
  if (row.routeKind === 'API' || row.routeKind === 'WEBHOOK') return 'api';
  if (row.routeKind === 'LAYOUT' || row.routeKind === 'TEMPLATE') return 'layout';
  if (row.routeKind === 'SERVER_ACTION' || row.routeKind === 'JOB') return 'action';
  return 'file';
}

function TreeRow({
  row,
  basePath,
  parameters,
  selectionView,
  compact,
}: {
  row: RouteTreeRow;
  basePath: string;
  parameters: RouteQueryParameters;
  selectionView: RouteView | 'page';
  compact: boolean;
}): React.JSX.Element {
  const level = row.depth + 1;
  const depth = `pc-depth-${Math.min(row.depth, 8)}`;

  if (row.kind === 'ROUTE') {
    const needsAttention =
      (row.unresolvedOutbound ?? 0) > 0 || row.derivation === 'BROKEN';
    const address = row.urlPath ?? row.path;

    return (
      <div
        data-tree-row
        role="treeitem"
        aria-level={level}
        aria-selected={row.selected ?? false}
        className={['pc-route-row', depth, row.selected ? 'pc-route-row--selected' : '']
          .filter(Boolean)
          .join(' ')}
      >
        <a
          className="pc-route-cell__link"
          href={selectRouteHref(basePath, parameters, row.subjectId ?? row.id, selectionView)}
          aria-current={row.selected ? 'true' : undefined}
        >
          <span className="pc-rw-tree__spacer" aria-hidden="true" />
          <RouteIcon glyph={routeGlyph(row)} className="pc-rw-tree__glyph" />
          <span className="pc-rw-tree__label">{row.label}</span>
        </a>

        {compact ? (
          needsAttention ? (
            <span className="pc-rw-dot pc-rw-dot--attention" title="Something here is unresolved">
              <span className="pc-visually-hidden">Unresolved destination</span>
            </span>
          ) : null
        ) : (
          <>
            {address !== row.label ? (
              <code className="pc-route-cell__path">{address}</code>
            ) : null}
            <span className="pc-route-cell__badges">
              <span className="pc-tag">{ROUTE_KIND_LABELS[row.routeKind ?? 'UNKNOWN']}</span>
              {row.segmentKind && row.segmentKind !== 'STATIC' ? (
                <span className="pc-tag">{row.segmentKind}</span>
              ) : null}
              {row.authentication === 'REQUIRED' ? (
                <span className="pc-tag pc-tag--gate">Gate found</span>
              ) : null}
              {row.reachability === 'NO_INBOUND_EVIDENCE' ? (
                <span className="pc-tag pc-tag--unknown">No inbound path found</span>
              ) : null}
              {(row.unresolvedOutbound ?? 0) > 0 ? (
                <span className="pc-tag pc-tag--unresolved">Unresolved destination</span>
              ) : null}
              {row.derivation === 'BROKEN' ? (
                <span className="pc-tag pc-tag--broken">Leads nowhere</span>
              ) : null}
              {row.derivation && row.derivation !== 'BROKEN' ? (
                <DerivationBadge derivation={row.derivation} />
              ) : null}
            </span>
          </>
        )}
      </div>
    );
  }

  const expanded = row.expanded ?? false;

  return (
    <div
      data-tree-row
      role="treeitem"
      aria-level={level}
      aria-expanded={expanded}
      className={`pc-route-row pc-route-row--branch ${depth}`}
    >
      <a
        data-tree-toggle
        className="pc-route-cell__group"
        href={toggleBranchHref(basePath, parameters, row.id)}
      >
        <span className="pc-rw-tree__chevron" aria-hidden="true" data-open={expanded}>
          ›
        </span>
        <RouteIcon glyph={branchGlyph(row)} className="pc-rw-tree__glyph" />
        <span className="pc-rw-tree__label">{row.label}</span>
        <span className="pc-visually-hidden">
          {expanded ? ' — collapse this branch' : ' — expand this branch'}
        </span>
      </a>

      {!compact && row.kind === 'ROUTE_GROUP' ? (
        <span className="pc-tag pc-tag--not-in-url">
          <GlossaryTerm term="ROUTE_GROUP">
            Route group · not in the URL
          </GlossaryTerm>
        </span>
      ) : null}
      {!compact && row.kind === 'PARALLEL_SLOT' ? (
        <span className="pc-tag pc-tag--not-in-url">
          <GlossaryTerm term="PARALLEL_ROUTE">
            Parallel slot · not in the URL
          </GlossaryTerm>
        </span>
      ) : null}
      {!compact && (row.layoutIds?.length ?? 0) > 0 ? (
        <span className="pc-tag pc-tag--layout">
          <GlossaryTerm term="INHERITED_LAYOUT">
            {`Everything below inherits ${row.layoutIds!.length} layout${row.layoutIds!.length === 1 ? '' : 's'}`}
          </GlossaryTerm>
        </span>
      ) : null}

      <span className="pc-route-cell__count" title={`${(row.childCount ?? 0).toLocaleString()} direct`}>
        {compact ? (
          <>
            {(row.routeCount ?? 0).toLocaleString()}
            <span className="pc-visually-hidden"> routes</span>
          </>
        ) : (
          <>
            {(row.routeCount ?? 0).toLocaleString()} routes ·{' '}
            {(row.childCount ?? 0).toLocaleString()} direct
            {expanded ? '' : ' · not drawn'}
          </>
        )}
      </span>
    </div>
  );
}

function Paging({
  basePath,
  parameters,
  view,
}: {
  basePath: string;
  parameters: RouteQueryParameters;
  view: RouteTreeView;
}): React.JSX.Element | null {
  const previous = view.offset > 0 ? Math.max(0, view.offset - view.limit) : undefined;
  const next = view.truncated ? view.offset + view.limit : undefined;

  if (previous === undefined && next === undefined) return null;

  return (
    <nav className="pc-route-paging" aria-label="More hierarchy rows">
      {previous !== undefined ? (
        <a
          className="pc-route-paging__link"
          href={routesHref(basePath, parameters, { offset: String(previous) }, { resetOffset: false })}
        >
          Previous rows
        </a>
      ) : null}
      {next !== undefined ? (
        <a
          className="pc-route-paging__link"
          href={routesHref(basePath, parameters, { offset: String(next) }, { resetOffset: false })}
        >
          More rows
        </a>
      ) : null}
    </nav>
  );
}
