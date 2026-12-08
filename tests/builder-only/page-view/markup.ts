/**
 * Reading rendered markup without a DOM.
 *
 * The suite runs in Node and the components are exercised with
 * `renderToStaticMarkup`, so these helpers walk tags rather than nodes. That
 * is a deliberate trade: adding jsdom to assert on nesting and a handful of
 * attributes would be a dependency the rest of the repository does not carry.
 */
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);

interface Tag {
  readonly index: number;
  readonly end: number;
  readonly name: string;
  readonly closing: boolean;
  readonly selfClosing: boolean;
  readonly raw: string;
}

function tags(html: string): Tag[] {
  return [...html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)].map((match) => ({
    index: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
    name: (match[2] as string).toLowerCase(),
    closing: match[1] === '/',
    selfClosing: (match[3] as string).trimEnd().endsWith('/') || VOID_TAGS.has((match[2] as string).toLowerCase()),
    raw: match[0],
  }));
}

/** The markup of the element carrying `data-node-id="<id>"`, children included. */
export function subtreeOf(html: string, nodeId: string): string {
  const all = tags(html);
  const startIndex = all.findIndex((tag) => !tag.closing && tag.raw.includes(`data-node-id="${nodeId}"`));
  if (startIndex < 0) throw new Error(`no element carries data-node-id="${nodeId}"`);

  const start = all[startIndex] as Tag;
  if (start.selfClosing) return start.raw;

  let depth = 0;
  for (let i = startIndex; i < all.length; i += 1) {
    const tag = all[i] as Tag;
    if (tag.selfClosing) continue;
    if (tag.closing) {
      depth -= 1;
      if (depth === 0) return html.slice(start.index, tag.end);
    } else {
      depth += 1;
    }
  }
  throw new Error(`element ${nodeId} is never closed`);
}

/** Every `data-node-id` in document order. */
export function nodeIdsIn(html: string): string[] {
  return [...html.matchAll(/data-node-id="([^"]+)"/g)].map((match) => match[1] as string);
}

/** Visible text, with overlay chrome removed, collapsed to single spaces. */
export function visibleText(html: string): string {
  return stripOverlays(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same markup with every `data-overlay` element and its contents removed. */
export function stripOverlays(html: string): string {
  let out = html;
  for (;;) {
    const all = tags(out);
    const startIndex = all.findIndex((tag) => !tag.closing && tag.raw.includes('data-overlay="'));
    if (startIndex < 0) return out;
    const start = all[startIndex] as Tag;
    if (start.selfClosing) {
      out = out.slice(0, start.index) + out.slice(start.end);
      continue;
    }
    let depth = 0;
    let cut = -1;
    for (let i = startIndex; i < all.length; i += 1) {
      const tag = all[i] as Tag;
      if (tag.selfClosing) continue;
      if (tag.closing) {
        depth -= 1;
        if (depth === 0) {
          cut = tag.end;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (cut < 0) return out;
    out = out.slice(0, start.index) + out.slice(cut);
  }
}

/** The opening tag of the element carrying `data-node-id="<id>"`. */
export function openingTagOf(html: string, nodeId: string): string {
  const tag = tags(html).find((candidate) => candidate.raw.includes(`data-node-id="${nodeId}"`));
  if (!tag) throw new Error(`no element carries data-node-id="${nodeId}"`);
  return tag.raw;
}

/** Every opening tag that carries a `data-node-id`. */
export function nodeTags(html: string): string[] {
  return tags(html)
    .filter((tag) => !tag.closing && tag.raw.includes('data-node-id="'))
    .map((tag) => tag.raw);
}
