/**
 * The App Router files that make up one route, in the order the framework
 * applies them.
 *
 * Next.js composes a route out of files whose *position* is their meaning: a
 * `layout` wraps everything below it, a route group in parentheses wraps
 * without contributing to the URL, and `loading`, `error` and `not-found`
 * stand in for the page under conditions the framework decides. None of that
 * is written down in any of those files, so the convention is the evidence —
 * which is why this module is separate from the JSX walk, and why the chain it
 * returns is ordered rather than a set.
 *
 * Ordering outermost-first is the load-bearing part. A builder reading Page
 * View is being told what wraps what; reversed, the claim is false.
 */
import { normalizeSourcePath } from '../../system-model/identity';
import type { Snapshot } from './source-project';

const EXTENSIONS = ['tsx', 'jsx', 'ts', 'js'] as const;

export type ConventionalRole = 'LOADING' | 'ERROR' | 'NOT_FOUND';

/**
 * One file that wraps everything below it at its own directory level.
 *
 * Within a directory the framework applies the layout outside the template,
 * so a directory holding both contributes two consecutive wrappers.
 */
export interface RouteWrapper {
  readonly role: 'LAYOUT' | 'TEMPLATE';
  readonly file: string;
}

export interface RouteFileChain {
  /** Layout files, outermost first. */
  readonly layouts: readonly string[];
  /** Template files, outermost first. They re-mount where a layout does not. */
  readonly templates: readonly string[];
  /**
   * Layouts and templates interleaved in the order the framework nests them:
   * outermost directory first, and a layout before the template beside it.
   * This is the composition order; `layouts` and `templates` are views of it.
   */
  readonly wrappers: readonly RouteWrapper[];
  /** The page file itself. */
  readonly page: string;
  /** The nearest `loading`, `error` and `not-found` files, if any. */
  readonly conventional: readonly { readonly role: ConventionalRole; readonly file: string }[];
}

function directorySegments(pageFile: string): string[] {
  const parts = normalizeSourcePath(pageFile).split('/');
  parts.pop();
  return parts;
}

/**
 * Where the App Router tree starts.
 *
 * Layouts above the `app` directory are not route layouts, so the chain must
 * not climb past it. A path with no `app` segment is treated as rooted at the
 * top, which is conservative: it can include a directory that is not a route
 * ancestor only if that directory also happens to contain a `layout` file.
 */
function appRootIndex(segments: readonly string[]): number {
  const index = segments.findIndex((segment) => segment === 'app');
  return index === -1 ? 0 : index;
}

function findFile(snapshot: Snapshot, directory: string, base: string): string | undefined {
  for (const extension of EXTENSIONS) {
    const candidate = directory === '' ? `${base}.${extension}` : `${directory}/${base}.${extension}`;
    if (snapshot.contents.has(candidate)) return candidate;
  }
  return undefined;
}

export function routeFileChain(snapshot: Snapshot, pageFile: string): RouteFileChain {
  const page = normalizeSourcePath(pageFile);
  const segments = directorySegments(page);
  const start = appRootIndex(segments);

  const directories: string[] = [];
  for (let end = start + 1; end <= segments.length; end += 1) {
    directories.push(segments.slice(0, end).join('/'));
  }

  const wrappers: RouteWrapper[] = [];
  for (const directory of directories) {
    const layout = findFile(snapshot, directory, 'layout');
    if (layout) wrappers.push({ role: 'LAYOUT', file: layout });
    const template = findFile(snapshot, directory, 'template');
    if (template) wrappers.push({ role: 'TEMPLATE', file: template });
  }

  const layouts = wrappers.filter((wrapper) => wrapper.role === 'LAYOUT').map((wrapper) => wrapper.file);
  const templates = wrappers.filter((wrapper) => wrapper.role === 'TEMPLATE').map((wrapper) => wrapper.file);

  // `loading`, `error` and `not-found` resolve to the nearest one above the
  // page, exactly as the framework does — the innermost wins, and an outer one
  // is shadowed rather than shown as a second state.
  const nearest = (base: string): string | undefined => {
    for (const directory of [...directories].reverse()) {
      const found = findFile(snapshot, directory, base);
      if (found) return found;
    }
    return undefined;
  };

  const conventional: { role: ConventionalRole; file: string }[] = [];
  const loading = nearest('loading');
  if (loading) conventional.push({ role: 'LOADING', file: loading });
  const error = nearest('error');
  if (error) conventional.push({ role: 'ERROR', file: error });
  const notFound = nearest('not-found');
  if (notFound) conventional.push({ role: 'NOT_FOUND', file: notFound });

  return { layouts, templates, wrappers, page, conventional };
}
