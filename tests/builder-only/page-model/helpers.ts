import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

/** Every node in the model, roots and descendants, in document order. */
export function allNodes(model: StaticPageModel): StaticPageNode[] {
  const out: StaticPageNode[] = [];
  const visit = (node: StaticPageNode): void => {
    out.push(node);
    node.children.forEach(visit);
  };
  model.roots.forEach(visit);
  return out;
}

export function findBySourceName(model: StaticPageModel, name: string): StaticPageNode[] {
  return allNodes(model).filter((node) => node.sourceName === name);
}

/** The route's page node, wherever the layout chain nests it. */
export function pageNode(model: StaticPageModel): StaticPageNode | undefined {
  return allNodes(model).find((node) => node.kind === 'PAGE');
}

/** The page node's subtree, excluding the layout chain and the state roots. */
export function pageSubtree(model: StaticPageModel): StaticPageNode[] {
  const page = pageNode(model);
  if (!page) return [];
  const out: StaticPageNode[] = [];
  const visit = (node: StaticPageNode): void => {
    out.push(node);
    node.children.forEach(visit);
  };
  visit(page);
  return out;
}
