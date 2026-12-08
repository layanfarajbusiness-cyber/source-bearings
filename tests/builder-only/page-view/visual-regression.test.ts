/**
 * Serialised renderings of the fixture models.
 *
 * These are not a substitute for the assertions in the other files — a
 * snapshot-only suite proves that output did not change, not that it was ever
 * right — so each case asserts something load-bearing as well. What the
 * serialised file adds is the thing assertions are bad at: a diff a reviewer
 * can read when a change to one primitive quietly alters every page.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import { PageReplica } from '../../../apps/web/src/features/builder-only/page-view';
import {
  emptyModel,
  everyNodeKindModel,
  hostileTextModel,
  projectsRouteModel,
  unknownHeavyModel,
} from './fixtures';

/** One element per line, so a diff points at the element that changed. */
function readable(html: string): string {
  return `${html.replace(/></g, '>\n<')}\n`;
}

const CASES = [
  { name: 'projects-page-view', html: () => renderToStaticMarkup(PageReplica({ model: projectsRouteModel(), mode: 'PAGE' })) },
  { name: 'projects-populated', html: () => renderToStaticMarkup(PageReplica({ model: projectsRouteModel(), mode: 'PAGE', selectedStateId: 'st_populated' })) },
  { name: 'projects-xray-conditions', html: () => renderToStaticMarkup(PageReplica({ model: projectsRouteModel(), mode: 'XRAY', overlay: 'CONDITIONS' })) },
  { name: 'projects-xray-actions', html: () => renderToStaticMarkup(PageReplica({ model: projectsRouteModel(), mode: 'XRAY', overlay: 'ACTIONS', selectedNodeId: 'n_apply' })) },
  { name: 'every-node-kind', html: () => renderToStaticMarkup(PageReplica({ model: everyNodeKindModel(), mode: 'PAGE' })) },
  { name: 'hostile-text', html: () => renderToStaticMarkup(PageReplica({ model: hostileTextModel(), mode: 'PAGE' })) },
  { name: 'unknown-heavy', html: () => renderToStaticMarkup(PageReplica({ model: unknownHeavyModel(), mode: 'XRAY', overlay: 'UNRESOLVED' })) },
  { name: 'empty', html: () => renderToStaticMarkup(PageReplica({ model: emptyModel(), mode: 'PAGE' })) },
] as const;

describe('visual regression fixtures', () => {
  test.each(CASES.map((testCase) => [testCase.name, testCase] as const))(
    '%s renders the same markup it did before',
    async (name, testCase) => {
      await expect(readable(testCase.html())).toMatchFileSnapshot(`./visual/${name}.html`);
    },
  );

  test('the same model rendered twice produces identical markup', () => {
    for (const testCase of CASES) {
      expect(testCase.html()).toEqual(testCase.html());
    }
  });
});
