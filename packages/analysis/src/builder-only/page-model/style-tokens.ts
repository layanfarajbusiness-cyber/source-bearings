/**
 * Styling as tokens, each one saying where it came from.
 *
 * "The button is blue" is a different claim depending on whether it came from
 * an inline style, a CSS-module rule the extractor followed, a global
 * stylesheet it matched by name, or a utility class it could not expand. The
 * `source` field carries that difference all the way to the screen, so a
 * builder can tell a fact from a resemblance.
 *
 * A utility class is recorded, never expanded. Expanding Tailwind means
 * reading a config to find out what the project redefined, and the only
 * faithful way to read that config is to run it — which is the one thing this
 * product does not do. An unexpanded class is a small gap; a wrong colour
 * presented as proven is a lie about the application.
 */
import { Node, type JsxAttributeLike } from 'ts-morph';
import type {
  KnowledgeDerivationState,
  StaticStyleToken,
  StaticThemeVariant,
  StaticViewportVariant,
} from '@procli/contracts';

import type { EvidenceContext } from './evidence';
import { evidenceForAstNode, evidenceForFile } from './evidence';
import { PAGE_LIMITATIONS } from './page-model.constants';
import { resolveSpecifier } from './module-graph';
import type { Snapshot } from './source-project';
import { EMPTY_SCOPE, evaluate, truthOf, type StaticScope } from './static-values';
import { literalOf } from './text-content';
import {
  BASE_THEME,
  substituteVariables,
  variableScopeOf,
  type VariableEnvironment,
} from './css-variables';
import { expandUtility, readTailwind, type TailwindTheme } from './tailwind';

/**
 * One CSS rule, with the conditions that decide whether it applies.
 *
 * The conditions are the whole reason this is a parsed structure rather than a
 * regular expression over class names. A `@media (min-width: 1024px)` rule
 * folded into the base style makes a phone page and a desktop page render
 * identically, and neither of them is what the repository says. The same goes
 * for a dark-theme rule: applied unconditionally it is not a theme, it is a
 * wrong colour.
 */
export interface CssRule {
  readonly declarations: readonly [string, string][];
  readonly viewportId?: string;
  readonly theme?: string;
}

export interface StylesheetIndex {
  /** Class name → rules, per stylesheet path. */
  readonly byFile: ReadonlyMap<string, ReadonlyMap<string, readonly CssRule[]>>;
  readonly modulePaths: readonly string[];
  readonly globalPaths: readonly string[];
  /** Viewport variants the stylesheets themselves declare, by id. */
  readonly viewports: ReadonlyMap<string, StaticViewportVariant>;
  /** Theme ids the stylesheets themselves declare. */
  readonly themes: ReadonlySet<string>;
  /** Custom properties declared on document scopes, by theme. */
  readonly variables: VariableEnvironment;
  /** Whether and how the snapshot uses Tailwind, read without running its config. */
  readonly tailwind: TailwindTheme;
}

/** A stable id and a readable label for one width window. */
export function viewportVariant(
  minWidth: number | undefined,
  maxWidth: number | undefined,
  derivation: KnowledgeDerivationState,
  limitationCodes: readonly string[] = [],
): StaticViewportVariant | undefined {
  if (minWidth === undefined && maxWidth === undefined) return undefined;

  const id =
    minWidth !== undefined && maxWidth !== undefined
      ? `vp_${minWidth}_${maxWidth}`
      : minWidth !== undefined
        ? `vp_min_${minWidth}`
        : `vp_max_${maxWidth}`;

  const label =
    minWidth !== undefined && maxWidth !== undefined
      ? `${minWidth}–${maxWidth}px wide`
      : minWidth !== undefined
        ? `${minWidth}px and wider`
        : `up to ${maxWidth}px wide`;

  return { id, label, minWidth, maxWidth, derivation, limitationCodes };
}

/** The condition an at-rule prelude stack places a rule under. */
function conditionsOf(stack: readonly string[]): {
  readonly viewport?: StaticViewportVariant;
  readonly theme?: string;
} {
  let minWidth: number | undefined;
  let maxWidth: number | undefined;
  let theme: string | undefined;

  for (const prelude of stack) {
    if (!/^@media/i.test(prelude)) continue;

    const min = /\(\s*min-width\s*:\s*([\d.]+)(px|rem|em)\s*\)/i.exec(prelude);
    if (min) minWidth = toPixels(min[1] as string, min[2] as string);

    const max = /\(\s*max-width\s*:\s*([\d.]+)(px|rem|em)\s*\)/i.exec(prelude);
    if (max) maxWidth = toPixels(max[1] as string, max[2] as string);

    const scheme = /prefers-color-scheme\s*:\s*(dark|light)/i.exec(prelude);
    if (scheme) theme = (scheme[1] as string).toLowerCase();
  }

  return { viewport: viewportVariant(minWidth, maxWidth, 'RESOLVED'), theme };
}

/** The root em the CSS spec assumes when nothing says otherwise. */
const ROOT_FONT_SIZE = 16;

function toPixels(value: string, unit: string): number {
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(unit === 'px' ? amount : amount * ROOT_FONT_SIZE);
}

/** The theme a selector scopes itself to, from the conventions repositories use. */
function themeOfSelector(selector: string): string | undefined {
  const attribute = /\[data-theme\s*=\s*['"]?([A-Za-z0-9_-]+)['"]?\]/.exec(selector);
  if (attribute) return (attribute[1] as string).toLowerCase();
  if (/(^|[\s>~+])(?:html|body|:root)?\.dark\b/.test(selector)) return 'dark';
  if (/(^|[\s>~+])(?:html|body|:root)?\.light\b/.test(selector)) return 'light';
  return undefined;
}

/**
 * Past a string literal or a comment, if one starts here. Otherwise `from`.
 *
 * An unterminated string or comment runs to the end of the file, which is
 * what a browser does with one and is also the safe answer: the remainder
 * contributes no rules rather than a misattributed rule.
 */
function skipInert(content: string, from: number): number {
  const character = content[from];

  if (character === '"' || character === "'") {
    let index = from + 1;
    while (index < content.length) {
      if (content[index] === '\\') {
        index += 2;
        continue;
      }
      if (content[index] === character) return index + 1;
      index += 1;
    }
    return content.length;
  }

  if (character === '/' && content[from + 1] === '*') {
    const end = content.indexOf('*/', from + 2);
    return end === -1 ? content.length : end + 2;
  }

  return from;
}

/** The `}` that closes the block starting at `from`, ignoring inert spans. */
function closingBrace(content: string, from: number): number {
  let index = from;
  while (index < content.length) {
    const skipped = skipInert(content, index);
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    if (content[index] === '}') return index;
    index += 1;
  }
  return content.length;
}

function parseDeclarations(block: string): [string, string][] {
  const declarations: [string, string][] = [];
  for (const chunk of block.split(';')) {
    const separator = chunk.indexOf(':');
    if (separator === -1) continue;
    const property = chunk.slice(0, separator).trim();
    const value = chunk.slice(separator + 1).trim();
    if (property && value) declarations.push([property, value]);
  }
  return declarations;
}

/**
 * The class a selector styles, when it styles exactly one.
 *
 * Only the rightmost compound matters — `.card .title` styles `.title` — and a
 * compound carrying a pseudo-class or pseudo-element is skipped entirely. A
 * `:hover` rule applied to a replica nobody can hover is a style the reader
 * would see and the application's user would not.
 */
function targetClassOf(selector: string): string | undefined {
  const compounds = selector.trim().split(/\s+|>|~|\+/).filter(Boolean);
  const last = compounds.at(-1);
  if (!last) return undefined;
  if (last.includes('::') || /:(?!root\b)/.test(last)) return undefined;

  const matches = [...last.matchAll(/\.([A-Za-z0-9_-]+)/g)];
  return matches.length === 1 ? (matches[0]?.[1] as string) : undefined;
}

export function isCssModulePath(path: string): boolean {
  return /\.module\.(css|scss|sass|less)$/.test(path);
}

function isStylesheetPath(path: string): boolean {
  return /\.(css|scss|sass|less)$/.test(path);
}

/**
 * Every stylesheet in the snapshot, read as rules rather than as text.
 *
 * The scanner walks braces instead of matching a pattern, because the two
 * things that matter most here — which rules sit inside a media query, and
 * which sit inside a theme scope — are exactly the things a flat pattern
 * cannot see. It is not a CSS parser and does not need to be: a construct it
 * does not understand contributes no rule, which costs some styling and
 * claims none.
 *
 * It does have to know about strings and comments, though, and for a reason
 * sharper than tidiness. A `}` inside `content: "}"` would otherwise close
 * the rule *and* pop the enclosing `@media`, so every rule after it in that
 * block would be indexed as unconditional and applied at every width. A
 * stylesheet can carry that by accident; a hostile one can carry it on
 * purpose.
 */
export function indexStylesheets(snapshot: Snapshot): StylesheetIndex {
  const byFile = new Map<string, Map<string, CssRule[]>>();
  const viewports = new Map<string, StaticViewportVariant>();
  const themes = new Set<string>();
  const variables = new Map<string, Map<string, string>>();
  const declareVariables = (theme: string, declarations: readonly [string, string][]): void => {
    for (const [property, value] of declarations) {
      if (!property.startsWith('--')) continue;
      let scope = variables.get(theme);
      if (!scope) {
        scope = new Map();
        variables.set(theme, scope);
      }
      scope.set(property, value.replace(/\s*!important\s*$/i, ''));
    }
  };

  for (const path of snapshot.paths) {
    if (!isStylesheetPath(path)) continue;

    const content = snapshot.contents.get(path) ?? '';
    const classes = new Map<string, CssRule[]>();
    const stack: string[] = [];

    let index = 0;
    let buffer = '';

    while (index < content.length) {
      const skipped = skipInert(content, index);
      if (skipped !== index) {
        buffer += content.slice(index, skipped);
        index = skipped;
        continue;
      }

      const character = content[index] as string;

      if (character === '{') {
        // Comments before a rule are part of the scanned text, not of its selector.
        const prelude = buffer.replace(/\/\*[\s\S]*?\*\//g, "").trim();
        buffer = '';

        // Tailwind v4 declares its theme as custom properties directly inside
        // `@theme { … }` — declarations with no selector, which the rule
        // scanner below would otherwise drop.
        if (/^@theme\b/.test(prelude)) {
          const end = closingBrace(content, index + 1);
          declareVariables(BASE_THEME, parseDeclarations(content.slice(index + 1, end)));
          index = Math.min(end + 1, content.length);
          continue;
        }

        if (prelude.startsWith('@')) {
          stack.push(prelude);
          index += 1;
          continue;
        }

        const end = closingBrace(content, index + 1);
        const block = content.slice(index + 1, end);
        const declarations = parseDeclarations(block);
        const context = conditionsOf(stack);

        if (declarations.length > 0) {
          for (const selector of prelude.split(',')) {
            const variableScope = variableScopeOf(selector);
            if (variableScope !== undefined && !context.viewport) {
              const scopeTheme = variableScope === BASE_THEME ? (context.theme ?? BASE_THEME) : variableScope;
              declareVariables(scopeTheme, declarations);
              if (scopeTheme !== BASE_THEME) themes.add(scopeTheme);
            }

            const className = targetClassOf(selector);
            if (!className) continue;

            const theme = context.theme ?? themeOfSelector(selector);
            if (context.viewport) viewports.set(context.viewport.id, context.viewport);
            if (theme) themes.add(theme);

            const rule: CssRule = {
              declarations,
              viewportId: context.viewport?.id,
              theme,
            };
            const existing = classes.get(className);
            if (existing) existing.push(rule);
            else classes.set(className, [rule]);
          }
        }

        index = Math.min(end + 1, content.length);
        continue;
      }

      if (character === '}') {
        stack.pop();
        buffer = '';
        index += 1;
        continue;
      }

      // A top-level statement (`@import …;`, `@charset …;`) ends at its
      // semicolon. Left in the buffer it would become the prelude of the next
      // rule, and that rule would be read as an at-rule and lost.
      if (character === ';') {
        buffer = '';
        index += 1;
        continue;
      }

      buffer += character;
      index += 1;
    }

    byFile.set(path, classes);
  }

  const paths = [...byFile.keys()].sort();

  return {
    byFile,
    modulePaths: paths.filter(isCssModulePath),
    globalPaths: paths.filter((path) => !isCssModulePath(path)),
    viewports,
    themes,
    variables,
    tailwind: readTailwind(snapshot, variables),
  };
}

/** `backgroundColor` as authored becomes `background-color` as applied. */
function kebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export interface StyleResolutionInput {
  readonly snapshot: Snapshot;
  readonly stylesheets: StylesheetIndex;
  readonly context: EvidenceContext;
  readonly file: string;
  readonly attributes: readonly JsxAttributeLike[];
  /** Constants and props in scope, so a class list assembled from them resolves. */
  readonly scope?: StaticScope;
  /**
   * Where a variant this element actually uses is recorded.
   *
   * Registered per token rather than per stylesheet: a page must not offer a
   * desktop viewport because some unrelated stylesheet in the repository
   * declares one. The selector offers what this page's own styling conditions
   * on, and nothing else.
   */
  readonly variants?: VariantSink;
}

/** Collects the viewport and theme variants a page's own styling depends on. */
export interface VariantSink {
  readonly viewports: Map<string, StaticViewportVariant>;
  readonly themes: Map<string, StaticThemeVariant>;
}

export function createVariantSink(): VariantSink {
  return { viewports: new Map(), themes: new Map() };
}

const THEME_LABELS: Readonly<Record<string, string>> = { dark: 'Dark', light: 'Light' };

function rememberTheme(sink: VariantSink | undefined, id: string, derivation: KnowledgeDerivationState): void {
  if (!sink || sink.themes.has(id)) return;
  sink.themes.set(id, {
    id,
    label: THEME_LABELS[id] ?? `${id.charAt(0).toUpperCase()}${id.slice(1)}`,
    derivation,
  });
}

function rememberViewport(sink: VariantSink | undefined, variant: StaticViewportVariant): void {
  if (!sink || sink.viewports.has(variant.id)) return;
  sink.viewports.set(variant.id, variant);
}

/**
 * The default breakpoint scale of the utility frameworks in common use.
 *
 * Assumed, and said to be assumed. A repository can redefine these in a config
 * whose only faithful reading is to run it, which this product does not do — so
 * a viewport derived from a prefix is `INFERRED` and carries a limitation code,
 * while one read from a media query is `RESOLVED`.
 */
const UTILITY_BREAKPOINTS: Readonly<Record<string, number>> = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
};

const UTILITY_THEMES = new Set(['dark', 'light']);

export interface ResolvedStyles {
  readonly styles: readonly StaticStyleToken[];
  readonly limitationCodes: readonly string[];
}

/**
 * A utility class split into the conditions it carries and the class itself.
 *
 * `md:dark:flex` applies `flex` above the `md` breakpoint in the dark theme.
 * A prefix this reader does not know — `hover:`, `group-focus:` — leaves the
 * class whole, so it is recorded verbatim as unexpanded rather than silently
 * applied under a condition nobody established.
 */
export function splitUtilityClass(
  className: string,
  sink: VariantSink | undefined,
): { readonly base: string; readonly viewportId?: string; readonly theme?: string } {
  if (!className.includes(':')) return { base: className };

  const parts = className.split(':');
  const base = parts.pop() as string;

  let viewport: StaticViewportVariant | undefined;
  let theme: string | undefined;

  // Every prefix is read before anything is registered. Registering as we go
  // would let `md:hover:flex` — which this reader gives up on — still put a
  // "Source" width in the toolbar that nothing on the page is conditioned on.
  for (const prefix of parts) {
    const width = UTILITY_BREAKPOINTS[prefix];
    if (width !== undefined) {
      viewport = viewportVariant(width, undefined, 'INFERRED', [
        PAGE_LIMITATIONS.RESPONSIVE_BREAKPOINT_ASSUMED,
      ]);
      continue;
    }

    if (UTILITY_THEMES.has(prefix)) {
      theme = prefix;
      continue;
    }

    // An unrecognised prefix is a condition this reader cannot name, so the
    // class stays exactly as written and claims nothing.
    return { base: className };
  }

  if (viewport) rememberViewport(sink, viewport);
  if (theme) rememberTheme(sink, theme, 'INFERRED');

  return { base, viewportId: viewport?.id, theme };
}

export function resolveStyles(input: StyleResolutionInput): ResolvedStyles {
  const styles: StaticStyleToken[] = [];
  const limitationCodes = new Set<string>();

  for (const attribute of input.attributes) {
    if (!Node.isJsxAttribute(attribute)) continue;
    const name = attribute.getNameNode().getText();

    if (name === 'style') {
      styles.push(...inlineStyles(attribute, input, limitationCodes));
      continue;
    }
    if (name === 'className' || name === 'class') {
      styles.push(...classStyles(attribute, input, limitationCodes));
    }
  }

  return {
    styles: substituteTokens(styles, input.stylesheets, input.variants, limitationCodes),
    limitationCodes: [...limitationCodes].sort(),
  };
}

/**
 * Every `var()` replaced from the stylesheets' variable environment.
 *
 * A declaration whose variables have a theme-specific value is emitted once
 * for the base scope and once per theme, conditioned on it — which is how a
 * shadcn page gets its dark mode without anything being evaluated. A `var()`
 * nothing declares stays as written; the renderer refuses it and X-ray names
 * why.
 */
function substituteTokens(
  tokens: readonly StaticStyleToken[],
  stylesheets: StylesheetIndex,
  sink: VariantSink | undefined,
  limitationCodes: Set<string>,
): StaticStyleToken[] {
  const out: StaticStyleToken[] = [];

  for (const token of tokens) {
    if (!/var\(/i.test(token.value)) {
      out.push(token);
      continue;
    }

    const theme = token.theme ?? BASE_THEME;
    const base = substituteVariables(token.value, stylesheets.variables, theme);
    if (!base.resolved) {
      limitationCodes.add(PAGE_LIMITATIONS.CSS_VARIABLE_NOT_RESOLVED);
      out.push(token);
      continue;
    }

    out.push({
      ...token,
      value: base.value,
      authoredValue: token.value,
      origin: token.origin ?? 'CSS_VARIABLE',
    });

    if (token.theme !== undefined) continue;
    for (const themeId of [...base.themed].sort()) {
      const themed = substituteVariables(token.value, stylesheets.variables, themeId);
      if (!themed.resolved || themed.value === base.value) continue;
      rememberTheme(sink, themeId, 'RESOLVED');
      out.push({
        ...token,
        value: themed.value,
        authoredValue: token.value,
        origin: token.origin ?? 'CSS_VARIABLE',
        source: 'THEME_TOKEN',
        theme: themeId,
      });
    }
  }

  return out;
}

function inlineStyles(
  attribute: JsxAttributeLike,
  input: StyleResolutionInput,
  limitationCodes: Set<string>,
): StaticStyleToken[] {
  if (!Node.isJsxAttribute(attribute)) return [];
  const initializer = attribute.getInitializer();
  if (!initializer || !Node.isJsxExpression(initializer)) return [];
  const expression = initializer.getExpression();
  if (!expression || !Node.isObjectLiteralExpression(expression)) {
    limitationCodes.add(PAGE_LIMITATIONS.PROPERTY_NOT_STATICALLY_RESOLVABLE);
    return [];
  }

  const tokens: StaticStyleToken[] = [];
  for (const property of expression.getProperties()) {
    if (!Node.isPropertyAssignment(property)) {
      limitationCodes.add(PAGE_LIMITATIONS.PROPERTY_NOT_STATICALLY_RESOLVABLE);
      continue;
    }
    const value = literalOf(property.getInitializer() ?? property);
    if (value === undefined) {
      limitationCodes.add(PAGE_LIMITATIONS.PROPERTY_NOT_STATICALLY_RESOLVABLE);
      continue;
    }
    tokens.push({
      property: kebabCase(property.getName().replace(/^['"]|['"]$/g, '')),
      value,
      source: 'INLINE',
      derivation: 'PROVEN',
      evidence: evidenceForAstNode({
        context: input.context,
        path: input.file,
        node: property,
        label: 'Inline style declaration',
      }),
    });
  }
  return tokens;
}

/** The CSS-module file a local binding such as `styles` points at. */
function cssModuleFor(input: StyleResolutionInput, localName: string): string | undefined {
  const source = input.snapshot.parsed(input.file);
  if (!source) return undefined;

  for (const declaration of source.getImportDeclarations()) {
    if (declaration.getDefaultImport()?.getText() !== localName) continue;
    const resolved = resolveSpecifier(
      input.snapshot,
      input.file,
      declaration.getModuleSpecifierValue(),
    );
    if ('file' in resolved && isCssModulePath(resolved.file)) return resolved.file;
  }
  return undefined;
}

function tokensFromStylesheet(
  input: StyleResolutionInput,
  stylesheet: string,
  className: string,
  source: StaticStyleToken['source'],
  derivation: KnowledgeDerivationState,
): StaticStyleToken[] {
  const rules = input.stylesheets.byFile.get(stylesheet)?.get(className) ?? [];
  const lineCount = (input.snapshot.contents.get(stylesheet) ?? '').split(/\r?\n/).length;

  const tokens: StaticStyleToken[] = [];

  // Unconditional rules first, then conditional ones: the renderer applies
  // them in order, so a media-query override has to arrive after the base
  // declaration it overrides, exactly as the cascade resolves it.
  const ordered = [...rules].sort(
    (left, right) =>
      Number(Boolean(left.viewportId ?? left.theme)) - Number(Boolean(right.viewportId ?? right.theme)),
  );

  for (const rule of ordered) {
    if (rule.viewportId) {
      const variant = input.stylesheets.viewports.get(rule.viewportId);
      if (variant) rememberViewport(input.variants, variant);
    }
    if (rule.theme) rememberTheme(input.variants, rule.theme, 'RESOLVED');

    for (const [property, value] of rule.declarations) {
      tokens.push({
        property,
        value,
        source: rule.theme ? 'THEME_TOKEN' : source,
        derivation,
        viewportId: rule.viewportId,
        theme: rule.theme,
        evidence: evidenceForFile({
          context: input.context,
          path: stylesheet,
          label: `Rule .${className}`,
          lineCount,
        }),
      });
    }
  }

  return tokens;
}

function classStyles(
  attribute: JsxAttributeLike,
  input: StyleResolutionInput,
  limitationCodes: Set<string>,
): StaticStyleToken[] {
  if (!Node.isJsxAttribute(attribute)) return [];
  const initializer = attribute.getInitializer();
  if (!initializer) return [];

  if (Node.isStringLiteral(initializer)) {
    return boundedClasses(initializer.getLiteralValue().split(/\s+/).filter(Boolean), limitationCodes).flatMap(
      (token) => literalClassTokens(input, token, attribute),
    );
  }

  if (Node.isJsxExpression(initializer)) {
    const expression = initializer.getExpression();

    if (expression && Node.isPropertyAccessExpression(expression)) {
      const localName = expression.getExpression().getText();
      const member = expression.getName();
      const stylesheet = cssModuleFor(input, localName);
      if (stylesheet) {
        return tokensFromStylesheet(input, stylesheet, member, 'CSS_MODULE', 'RESOLVED');
      }
    }

    const folded = expression ? staticClassList(expression, input.scope ?? EMPTY_SCOPE) : undefined;
    if (folded !== undefined) {
      return boundedClasses(folded, limitationCodes).flatMap((token) => literalClassTokens(input, token, attribute));
    }

    const literal = expression ? literalOf(expression) : undefined;
    if (typeof literal === 'string') {
      return literal
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((token) => literalClassTokens(input, token, attribute));
    }

    // `cx(...)`, a ternary, a template with substitutions: the class list
    // depends on runtime values, so no class is claimed at all.
    limitationCodes.add(PAGE_LIMITATIONS.DYNAMIC_CLASS_NOT_RESOLVED);
  }

  return [];
}

/** The most classes read from one element; a real class list is a few dozen. */
const MAX_CLASSES_PER_ELEMENT = 200;

function boundedClasses(classes: readonly string[], limitationCodes: Set<string>): readonly string[] {
  if (classes.length <= MAX_CLASSES_PER_ELEMENT) return classes;
  limitationCodes.add(PAGE_LIMITATIONS.CLASS_LIST_TRUNCATED);
  return classes.slice(0, MAX_CLASSES_PER_ELEMENT);
}

/** The class-combining helpers whose result is a join of their arguments. */
const CLASS_COMBINERS = new Set(['clsx', 'classnames', 'classNames', 'cn', 'cx', 'twMerge', 'twJoin']);

/**
 * The class list an expression proves, or nothing.
 *
 * `clsx('card', active && 'card--active')` is read the way the helper reads
 * it: a string argument contributes, an object contributes the keys whose
 * value the scope proves truthy, and an argument whose truth only the running
 * application knows contributes nothing — it is a class that *may* apply, and
 * claiming it would paint a state the page is not in.
 *
 * The whole expression is refused if any argument is a shape this reader does
 * not know, so a partially understood call never produces a partially styled
 * element presented as complete.
 */
export function staticClassList(expression: Node, scope: StaticScope): string[] | undefined {
  const folded = evaluate(expression, scope);
  if (folded?.kind === 'LITERAL') return folded.value.split(/\s+/).filter(Boolean);

  if (!Node.isCallExpression(expression)) return undefined;

  const callee = expression.getExpression();
  const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
  if (!CLASS_COMBINERS.has(name)) return variantClassList(expression, scope);

  const classes: string[] = [];

  for (const argument of expression.getArguments()) {
    const value = evaluate(argument, scope);
    if (value?.kind === 'LITERAL') {
      // `active && 'x'` with `active` known false folds to `false`, which
      // contributes no class — exactly what the helper does with it.
      if (truthOf(value)) classes.push(...value.value.split(/\s+/).filter(Boolean));
      continue;
    }

    if (Node.isObjectLiteralExpression(argument)) {
      for (const property of argument.getProperties()) {
        if (!Node.isPropertyAssignment(property)) return undefined;
        const initializer = property.getInitializer();
        const condition = initializer ? evaluate(initializer, scope) : undefined;
        // Only a proven `true` adds the class. An unprovable condition is
        // skipped, never assumed either way.
        if (condition?.kind === 'LITERAL' && condition.value === 'true') {
          classes.push(...property.getName().replace(/^['"]|['"]$/g, '').split(/\s+/).filter(Boolean));
        }
      }
      continue;
    }

    if (Node.isBinaryExpression(argument) && argument.getOperatorToken().getText() === '&&') {
      const guard = evaluate(argument.getLeft(), scope);
      if (guard?.kind === 'LITERAL' && guard.value === 'true') {
        const right = evaluate(argument.getRight(), scope);
        if (right?.kind !== 'LITERAL') return undefined;
        classes.push(...right.value.split(/\s+/).filter(Boolean));
      }
      // A guard the source does not settle contributes nothing, which is the
      // honest reading: the class applies in a state this page is not showing.
      continue;
    }

    if (Node.isCallExpression(argument)) {
      const nested = staticClassList(argument, scope);
      if (nested === undefined) return undefined;
      classes.push(...nested);
      continue;
    }

    if (Node.isConditionalExpression(argument)) continue;
    if (Node.isIdentifier(argument) || Node.isPropertyAccessExpression(argument)) continue;

    return undefined;
  }

  return classes;
}

/**
 * A literal class name, resolved against the snapshot's global stylesheets.
 *
 * A match is `INFERRED`, not `RESOLVED`: nothing proves that the stylesheet
 * declaring `.card` is the one loaded on this route, only that the snapshot
 * contains a rule by that name. A token nothing declares is kept as an
 * unexpanded utility class with `UNKNOWN` derivation, which is the honest
 * reading of a Tailwind class this pipeline refuses to run a config to expand.
 */
function literalClassTokens(
  input: StyleResolutionInput,
  className: string,
  attribute: JsxAttributeLike,
): StaticStyleToken[] {
  const split = splitUtilityClass(className, input.variants);

  for (const stylesheet of input.stylesheets.globalPaths) {
    if (input.stylesheets.byFile.get(stylesheet)?.has(split.base)) {
      return tokensFromStylesheet(input, stylesheet, split.base, 'GLOBAL_CSS', 'INFERRED').map(
        (token) => ({
          ...token,
          viewportId: token.viewportId ?? split.viewportId,
          theme: token.theme ?? split.theme,
        }),
      );
    }
  }

  const expanded = expandUtility(split.base, input.stylesheets.tailwind);
  if (expanded) {
    // Standard and arbitrary utilities are resolved against the documented
    // scale; when the project's config could not be read in full, a class it
    // may have redefined is only inferred.
    const derivation: KnowledgeDerivationState = input.stylesheets.tailwind.configFullyRead
      ? 'RESOLVED'
      : 'INFERRED';
    const evidence = evidenceForAstNode({
      context: input.context,
      path: input.file,
      node: attribute,
      label: `Utility class \`${className}\``,
    });
    return expanded.map((declaration) => ({
      property: declaration.property,
      value: declaration.value,
      source: split.theme ? 'THEME_TOKEN' : 'UTILITY_CLASS',
      derivation: declaration.origin === 'TAILWIND_ARBITRARY' ? 'RESOLVED' : derivation,
      viewportId: split.viewportId,
      theme: split.theme,
      utilityClass: className,
      origin: declaration.origin,
      evidence,
    }));
  }

  return [
    {
      property: 'utility-class',
      value: split.base,
      source: split.theme ? 'THEME_TOKEN' : 'UTILITY_CLASS',
      derivation: 'UNKNOWN',
      viewportId: split.viewportId,
      theme: split.theme,
      evidence: evidenceForAstNode({
        context: input.context,
        path: input.file,
        node: attribute,
        label: `Unexpanded class \`${className}\``,
        confidence: 'LOW',
      }),
    },
  ];
}

/**
 * `buttonVariants({ variant, size })` where `buttonVariants = cva(base, {
 * variants, defaultVariants })` in the same file — the shadcn pattern.
 *
 * Read as `cva` defines it: the base classes, then for each variant the
 * classes of the value the call passes, or of its default when the call's
 * value is not known. A variant with neither contributes nothing.
 */
function variantClassList(call: Node, scope: StaticScope): string[] | undefined {
  if (!Node.isCallExpression(call)) return undefined;
  const callee = call.getExpression();
  if (!Node.isIdentifier(callee)) return undefined;

  const declaration = call
    .getSourceFile()
    .getVariableDeclarations()
    .find((entry) => entry.getName() === callee.getText());
  const definition = declaration?.getInitializer();
  if (!definition || !Node.isCallExpression(definition)) return undefined;
  if (!['cva', 'tv'].includes(definition.getExpression().getText())) return undefined;

  const [baseNode, configNode] = definition.getArguments();
  const classes: string[] = [];
  const base = baseNode ? evaluate(baseNode, EMPTY_SCOPE) : undefined;
  if (base?.kind === 'LITERAL') classes.push(...base.value.split(/\s+/).filter(Boolean));
  else if (base?.kind === 'ARRAY') {
    for (const item of base.items) if (item.kind === 'LITERAL') classes.push(...item.value.split(/\s+/).filter(Boolean));
  }

  const config = configNode ? evaluate(configNode, EMPTY_SCOPE) : undefined;
  if (config?.kind !== 'OBJECT') return classes;
  const variants = config.entries.get('variants');
  const defaults = config.entries.get('defaultVariants');
  if (variants?.kind !== 'OBJECT') return classes;

  const argument = call.getArguments()[0];
  const chosen = new Map<string, string>();
  if (argument && Node.isObjectLiteralExpression(argument)) {
    for (const property of argument.getProperties()) {
      const key = Node.isShorthandPropertyAssignment(property) || Node.isPropertyAssignment(property)
        ? property.getName()
        : undefined;
      if (!key) continue;
      const value = Node.isShorthandPropertyAssignment(property)
        ? scope.get(key)
        : Node.isPropertyAssignment(property) && property.getInitializer()
          ? evaluate(property.getInitializer() as Node, scope)
          : undefined;
      if (key === 'className' || key === 'class') {
        if (value?.kind === 'LITERAL') classes.push(...value.value.split(/\s+/).filter(Boolean));
        continue;
      }
      if (value?.kind === 'LITERAL') chosen.set(key, value.value);
    }
  }

  for (const [variant, options] of variants.entries) {
    if (options.kind !== 'OBJECT') continue;
    const fallback = defaults?.kind === 'OBJECT' ? defaults.entries.get(variant) : undefined;
    const pick = chosen.get(variant) ?? (fallback?.kind === 'LITERAL' ? fallback.value : undefined);
    const option = pick !== undefined ? options.entries.get(pick) : undefined;
    if (option?.kind === 'LITERAL') classes.push(...option.value.split(/\s+/).filter(Boolean));
  }

  return classes;
}
