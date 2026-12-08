/**
 * The workspace in the address bar.
 *
 * What is asserted here is that a link is worth sending. Six choices decide
 * what is on screen — route, element, state, view, overlay, evidence — and all
 * six survive a copy, a paste and a reload, or the link restores something the
 * sender was not looking at.
 *
 * The other half is what the URL refuses. A value the interface does not have
 * is dropped rather than carried inwards, because a forwarded unknown reaches
 * a comparison that matches nothing and the page then draws an empty overlay
 * for a route full of components.
 */
import { describe, expect, test } from 'vitest';

import {
  DEFAULT_OVERLAY,
  overlayToParameter,
  parameterToOverlay,
  parseWorkspaceSelection,
  routeWorkspaceHref,
  selectionSearch,
  workspaceHref,
} from '../../../apps/web/src/features/builder-only/routes/workspace-url';

describe('reading the URL', () => {
  test('restores every choice that changes what is on screen', () => {
    expect(
      parseWorkspaceSelection({
        route: 'route_checkout',
        node: 'n_submit',
        state: 'st_has_items',
        view: 'xray',
        overlay: 'errors-and-validation',
        evidence: 'ev_submit',
      }),
    ).toEqual({
      nodeId: 'n_submit',
      stateId: 'st_has_items',
      mode: 'XRAY',
      overlay: 'ERRORS_AND_VALIDATION',
      evidenceId: 'ev_submit',
    });
  });

  test('falls back to the plain page view when nothing is asked for', () => {
    expect(parseWorkspaceSelection({})).toEqual({
      nodeId: undefined,
      stateId: undefined,
      mode: 'PAGE',
      overlay: DEFAULT_OVERLAY,
      evidenceId: undefined,
    });
  });

  test('drops an overlay and a view the interface does not have', () => {
    const selection = parseWorkspaceSelection({ view: 'wireframe', overlay: 'everything' });

    expect(selection.mode).toBe('PAGE');
    expect(selection.overlay).toBe(DEFAULT_OVERLAY);
  });

  test('takes the first value when a parameter is repeated', () => {
    expect(parseWorkspaceSelection({ node: ['n_one', 'n_two'] }).nodeId).toBe('n_one');
  });

  test('carries a node id through unvalidated, because only the page can judge it', () => {
    // Validation happens against the model, where a stale id becomes a named
    // recovery. Dropping it here would turn a shared link into a silent
    // no-selection with nothing said about why.
    expect(parseWorkspaceSelection({ node: 'n_from_another_commit' }).nodeId).toBe(
      'n_from_another_commit',
    );
  });

  test('round-trips every overlay spelling', () => {
    for (const overlay of ['COMPONENT_BOUNDARIES', 'ERRORS_AND_VALIDATION', 'UNRESOLVED'] as const) {
      expect(parameterToOverlay(overlayToParameter(overlay))).toBe(overlay);
    }
  });
});

describe('writing the URL', () => {
  const parameters = { route: 'route_checkout', q: 'checkout', family: ['PAGE'] };

  test('keeps the catalogue’s own filters when the selection changes', () => {
    const search = selectionSearch(parameters, {
      nodeId: 'n_submit',
      mode: 'PAGE',
      overlay: DEFAULT_OVERLAY,
    });

    expect(search).toContain('q=checkout');
    expect(search).toContain('family=PAGE');
    expect(search).toContain('node=n_submit');
  });

  test('removes a parameter rather than leaving it empty', () => {
    const search = selectionSearch(
      { ...parameters, node: 'n_submit', evidence: 'ev_1' },
      { nodeId: undefined, mode: 'PAGE', overlay: DEFAULT_OVERLAY },
    );

    expect(search).not.toContain('node=');
    expect(search).not.toContain('evidence=');
  });

  test('leaves the default view and overlay out, so an untouched workspace has a clean link', () => {
    const search = selectionSearch({}, { mode: 'PAGE', overlay: DEFAULT_OVERLAY });

    expect(search).toBe('');
  });

  test('writes the overlay only where an overlay is being shown', () => {
    expect(selectionSearch({}, { mode: 'PAGE', overlay: 'CONDITIONS' })).toBe('');
    expect(selectionSearch({}, { mode: 'XRAY', overlay: 'CONDITIONS' })).toBe(
      'overlay=conditions&view=xray',
    );
  });

  test('produces a stable ordering, so two identical views share one link', () => {
    const one = workspaceHref('/understand/workspace/p1/routes', parameters, { node: 'n_a' });
    const two = workspaceHref('/understand/workspace/p1/routes', { ...parameters }, { node: 'n_a' });

    expect(one).toBe(two);
  });

  test('links to another route’s workspace without carrying this element into it', () => {
    const href = routeWorkspaceHref('/understand/workspace/p1/routes', 'route_cart');

    expect(href).toBe('/understand/workspace/p1/routes?route=route_cart');
    expect(href).not.toContain('node=');
  });

  test('encodes a route id that would otherwise change where the link goes', () => {
    expect(routeWorkspaceHref('/base', 'route/../../admin?x=1')).toBe(
      '/base?route=route%2F..%2F..%2Fadmin%3Fx%3D1',
    );
  });
});
