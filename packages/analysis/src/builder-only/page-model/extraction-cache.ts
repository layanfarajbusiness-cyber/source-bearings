/**
 * The work that is about the snapshot, not about the route.
 *
 * Page extraction used to be quadratic and nobody had written that down. Each
 * route re-parsed every stylesheet in the repository, re-read the imports of
 * every file it touched, and re-resolved every component it met — all of which
 * depend on the snapshot alone and none of which change between routes. On a
 * repository with two thousand pages that is two thousand readings of the same
 * files, and it is the real reason page reconstruction shipped with a
 * two-hundred-and-fifty route ceiling: the ceiling was hiding the cost rather
 * than bounding it.
 *
 * So the snapshot-shaped work lives here, computed once and shared by every
 * route in the run. The cache is keyed by nothing, because it *is* the key: one
 * cache belongs to one snapshot, it is created beside the snapshot it reads,
 * and a different snapshot gets a different one. There is no invalidation
 * problem to get wrong.
 *
 * Everything cached is derived from immutable text, so sharing it across routes
 * cannot make two routes disagree — which is what keeps the determinism gate
 * meaningful after the sharing.
 */
import { bindingsFor, resolveComponent, type NameBinding, type ResolvedComponent } from './module-graph';
import type { Snapshot } from './source-project';
import { resolveTag, type TagResolution } from './tag-resolution';
import { moduleConstants, type StaticScope } from './static-values';
import { indexStylesheets, type StylesheetIndex } from './style-tokens';

export interface ExtractionCache {
  stylesheets(): StylesheetIndex;
  constantsOf(file: string): StaticScope;
  bindingsOf(file: string): ReadonlyMap<string, NameBinding>;
  componentOf(file: string, exportName: string): ResolvedComponent | undefined;
  /** What a JSX tag written in `file` refers to, followed through aliases and namespaces. */
  tagOf(file: string, tag: string): TagResolution;
  /** Counts of what was reused, for the performance gate to assert against. */
  readonly stats: ExtractionCacheStats;
}

export interface ExtractionCacheStats {
  stylesheetBuilds: number;
  constantReads: number;
  bindingReads: number;
  componentReads: number;
}

export function createExtractionCache(snapshot: Snapshot): ExtractionCache {
  let stylesheets: StylesheetIndex | undefined;
  const constants = new Map<string, StaticScope>();
  const bindings = new Map<string, ReadonlyMap<string, NameBinding>>();
  // `null` is a cached miss. Without it an unresolvable component is re-walked
  // on every page that renders it, which is the common case for a shared
  // third-party wrapper.
  const components = new Map<string, ResolvedComponent | null>();
  const tags = new Map<string, TagResolution>();

  const stats: ExtractionCacheStats = {
    stylesheetBuilds: 0,
    constantReads: 0,
    bindingReads: 0,
    componentReads: 0,
  };

  const cache: ExtractionCache = {
    stats,
    stylesheets() {
      if (!stylesheets) {
        stats.stylesheetBuilds += 1;
        stylesheets = indexStylesheets(snapshot);
      }
      return stylesheets;
    },
    constantsOf(file) {
      let found = constants.get(file);
      if (!found) {
        stats.constantReads += 1;
        found = moduleConstants(snapshot, file);
        constants.set(file, found);
      }
      return found;
    },
    bindingsOf(file) {
      let found = bindings.get(file);
      if (!found) {
        stats.bindingReads += 1;
        found = bindingsFor(snapshot, file);
        bindings.set(file, found);
      }
      return found;
    },
    componentOf(file, exportName) {
      const key = `${file}::${exportName}`;
      const cached = components.get(key);
      if (cached !== undefined) return cached ?? undefined;

      stats.componentReads += 1;
      const resolved = resolveComponent(snapshot, file, exportName) ?? null;
      components.set(key, resolved);
      return resolved ?? undefined;
    },
    tagOf(file, tag) {
      const key = `${file}::${tag}`;
      let found = tags.get(key);
      if (!found) {
        found = resolveTag({ snapshot, cache }, file, tag);
        tags.set(key, found);
      }
      return found;
    },
  };
  return cache;
}
