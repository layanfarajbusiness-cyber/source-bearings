/**
 * HTML and known components, mapped onto the sixteen kinds the renderer draws.
 *
 * The set is closed on purpose. A renderer that can only draw sixteen things
 * cannot be talked into drawing a seventeenth by anything in a repository, and
 * the mapping below is the only place a repository name turns into one of
 * them. An element this table does not know becomes a `REGION` carrying a
 * limitation — a plain box, still evidenced, still labelled with the tag as
 * written — rather than an unexplained gap in the page.
 */
import type { StaticPageNodeKind } from '@procli/contracts';

const ELEMENT_KINDS: Readonly<Record<string, StaticPageNodeKind>> = {
  a: 'LINK',
  article: 'REGION',
  aside: 'REGION',
  blockquote: 'TEXT',
  body: 'REGION',
  button: 'BUTTON',
  caption: 'TEXT',
  dd: 'LIST',
  details: 'DIALOG',
  dialog: 'DIALOG',
  div: 'REGION',
  dl: 'LIST',
  dt: 'LIST',
  em: 'TEXT',
  fieldset: 'FORM',
  figure: 'REGION',
  figcaption: 'TEXT',
  footer: 'REGION',
  form: 'FORM',
  h1: 'HEADING',
  h2: 'HEADING',
  h3: 'HEADING',
  h4: 'HEADING',
  h5: 'HEADING',
  h6: 'HEADING',
  header: 'REGION',
  hr: 'REGION',
  html: 'REGION',
  img: 'IMAGE',
  input: 'FIELD',
  // A `<label>` draws words, not a control. Reading it as a field produced
  // "Unlabelled field / Project name" beside the input it names — two fields
  // where the source has one.
  label: 'TEXT',
  legend: 'TEXT',
  li: 'LIST',
  main: 'REGION',
  menu: 'LIST',
  nav: 'REGION',
  ol: 'LIST',
  optgroup: 'FIELD',
  option: 'FIELD',
  p: 'TEXT',
  picture: 'IMAGE',
  pre: 'TEXT',
  section: 'REGION',
  select: 'FIELD',
  small: 'TEXT',
  span: 'TEXT',
  strong: 'TEXT',
  summary: 'TEXT',
  svg: 'ICON',
  table: 'TABLE',
  tbody: 'TABLE',
  td: 'TABLE',
  textarea: 'FIELD',
  tfoot: 'TABLE',
  th: 'TABLE',
  thead: 'TABLE',
  tr: 'TABLE',
  ul: 'LIST',
  video: 'IMAGE',
};

/**
 * Elements that carry no visible content of their own, and whose *content* is
 * code or styling rather than text. They are not drawn, and the page records
 * that one was skipped rather than leaving the omission silent.
 */
export const NON_VISUAL_ELEMENTS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'head',
  'meta',
  'title',
  'base',
  'link',
]);

export function kindForElement(tag: string): StaticPageNodeKind | undefined {
  return ELEMENT_KINDS[tag];
}

/**
 * Components from packages whose rendered shape is a framework convention
 * rather than a guess.
 *
 * Each entry is a claim this pipeline is willing to make in the product's
 * voice: `next/link` renders an anchor, `next/image` renders an image. A
 * component not listed here is a bounded box, which is the honest answer for
 * anything whose internals live outside the snapshot.
 */
const PACKAGE_COMPONENT_KINDS: ReadonlyArray<{
  readonly specifier: RegExp;
  readonly exportName: string;
  readonly kind: StaticPageNodeKind;
}> = [
  { specifier: /^next\/link$/, exportName: 'default', kind: 'LINK' },
  { specifier: /^next\/image$/, exportName: 'default', kind: 'IMAGE' },
  { specifier: /^next\/form$/, exportName: 'default', kind: 'FORM' },
];

export function kindForPackageComponent(
  specifier: string,
  exportName: string,
): StaticPageNodeKind | undefined {
  return PACKAGE_COMPONENT_KINDS.find(
    (entry) => entry.specifier.test(specifier) && entry.exportName === exportName,
  )?.kind;
}
