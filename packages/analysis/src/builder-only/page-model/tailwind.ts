/**
 * Tailwind utilities, expanded statically.
 *
 * The earlier position was that a utility class cannot be expanded without
 * running the project's config, so none was. That was safe and made every
 * Tailwind page render as unstyled boxes. The position here is narrower and
 * still honest:
 *
 * - Tailwind is expanded only where the snapshot shows it is in use.
 * - The standard dictionary is the framework's documented default scale.
 * - The config is *read*, never run: object literals of string values under
 *   `theme` and `theme.extend` are taken as written; anything computed makes
 *   the whole reading `INFERRED` instead of `RESOLVED`, and says so.
 * - Tailwind v4's `@theme` custom properties are read from the stylesheets.
 * - A class outside the dictionary stays an unexpanded class, as before.
 *
 * Every expanded declaration keeps the class it came from and which of those
 * sources produced it.
 */
import { Node, type ObjectLiteralExpression } from 'ts-morph';

import type { VariableEnvironment } from './css-variables';
import type { Snapshot } from './source-project';
import { DEFAULT_COLORS } from './tailwind-palette';

export type TailwindOrigin =
  | 'TAILWIND_STANDARD'
  | 'TAILWIND_CONFIG'
  | 'TAILWIND_ARBITRARY'
  | 'TAILWIND_THEME_CSS';

export interface TailwindDeclaration {
  readonly property: string;
  readonly value: string;
  readonly origin: TailwindOrigin;
}

export interface TailwindTheme {
  readonly detected: boolean;
  /** False when the config has a `theme` this reader could not read in full. */
  readonly configFullyRead: boolean;
  readonly configPath?: string;
  /** Colours from the config, flattened (`primary`, `primary-foreground`). */
  readonly configColors: ReadonlyMap<string, string>;
  /** True when the config replaces the palette rather than extending it. */
  readonly replacesColors: boolean;
  readonly configRadius: ReadonlyMap<string, string>;
  readonly configSpacing: ReadonlyMap<string, string>;
  readonly configFontSize: ReadonlyMap<string, string>;
  readonly variables: VariableEnvironment;
}

const CONFIG_PATH = /(^|\/)tailwind\.config\.(ts|js|mjs|cjs|mts|cts)$/;
const PACKAGE_JSON = /(^|\/)package\.json$/;
const TAILWIND_DEPENDENCY = /"(tailwindcss|@tailwindcss\/[a-z-]+)"\s*:/;
const TAILWIND_CSS = /@tailwind\s+(base|components|utilities)|@import\s+['"]tailwindcss/;

export function readTailwind(snapshot: Snapshot, variables: VariableEnvironment): TailwindTheme {
  const configPath = snapshot.paths
    .filter((path) => CONFIG_PATH.test(path))
    .sort((left, right) => left.split('/').length - right.split('/').length || left.localeCompare(right))[0];

  const detected =
    configPath !== undefined ||
    snapshot.paths.some(
      (path) => PACKAGE_JSON.test(path) && TAILWIND_DEPENDENCY.test(snapshot.contents.get(path) ?? ''),
    ) ||
    snapshot.paths.some((path) => /\.css$/.test(path) && TAILWIND_CSS.test(snapshot.contents.get(path) ?? ''));

  const config = configPath ? readConfig(snapshot, configPath) : undefined;

  return {
    detected,
    configFullyRead: config?.fullyRead ?? true,
    configPath,
    configColors: config?.colors ?? new Map(),
    replacesColors: config?.replacesColors ?? false,
    configRadius: config?.radius ?? new Map(),
    configSpacing: config?.spacing ?? new Map(),
    configFontSize: config?.fontSize ?? new Map(),
    variables,
  };
}

interface ConfigReading {
  fullyRead: boolean;
  replacesColors: boolean;
  colors: Map<string, string>;
  radius: Map<string, string>;
  spacing: Map<string, string>;
  fontSize: Map<string, string>;
}

function emptyReading(fullyRead: boolean): ConfigReading {
  return {
    fullyRead,
    replacesColors: false,
    colors: new Map(),
    radius: new Map(),
    spacing: new Map(),
    fontSize: new Map(),
  };
}

function readConfig(snapshot: Snapshot, path: string): ConfigReading {
  const source = snapshot.parsed(path);
  if (!source || snapshot.hasSyntaxError(path)) return emptyReading(false);

  const root = source
    .getDescendants()
    .find(
      (node): node is ObjectLiteralExpression =>
        Node.isObjectLiteralExpression(node) && objectProperty(node, 'theme') !== undefined,
    );
  const reading = emptyReading(true);
  if (!root) return reading;

  const theme = objectProperty(root, 'theme');
  if (!theme || !Node.isObjectLiteralExpression(theme)) {
    reading.fullyRead = false;
    return reading;
  }

  const extend = objectProperty(theme, 'extend');
  const sections: Array<[ObjectLiteralExpression, boolean]> = [[theme, false]];
  if (extend && Node.isObjectLiteralExpression(extend)) sections.push([extend, true]);
  else if (extend) reading.fullyRead = false;

  for (const [section, extending] of sections) {
    const colors = objectProperty(section, 'colors');
    if (colors) {
      if (!extending) reading.replacesColors = true;
      flatten(colors, '', reading.colors, reading);
    }
    const radius = objectProperty(section, 'borderRadius');
    if (radius) flatten(radius, '', reading.radius, reading);
    const spacing = objectProperty(section, 'spacing');
    if (spacing) flatten(spacing, '', reading.spacing, reading);
    const fontSize = objectProperty(section, 'fontSize');
    if (fontSize) flatten(fontSize, '', reading.fontSize, reading);
  }

  return reading;
}

function objectProperty(object: ObjectLiteralExpression, name: string): Node | undefined {
  for (const property of object.getProperties()) {
    if (!Node.isPropertyAssignment(property)) continue;
    if (property.getName().replace(/^['"]|['"]$/g, '') === name) return property.getInitializer();
  }
  return undefined;
}

/** `{ primary: { DEFAULT: 'x', foreground: 'y' } }` → `primary`, `primary-foreground`. */
function flatten(node: Node, prefix: string, into: Map<string, string>, reading: ConfigReading): void {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    into.set(prefix, node.getLiteralValue());
    return;
  }
  if (Node.isArrayLiteralExpression(node)) {
    // `fontSize: { sm: ['0.875rem', '1.25rem'] }`: the first entry is the size.
    const first = node.getElements()[0];
    if (first) flatten(first, prefix, into, reading);
    return;
  }
  if (!Node.isObjectLiteralExpression(node)) {
    reading.fullyRead = false;
    return;
  }
  for (const property of node.getProperties()) {
    if (!Node.isPropertyAssignment(property)) {
      reading.fullyRead = false;
      continue;
    }
    const key = property.getName().replace(/^['"]|['"]$/g, '');
    const next = key === 'DEFAULT' ? prefix : prefix ? `${prefix}-${key}` : key;
    const initializer = property.getInitializer();
    if (initializer) flatten(initializer, next, into, reading);
  }
}

/* ---------------------------------------------------------------- dictionary */

const FONT_SIZES: Readonly<Record<string, readonly [string, string]>> = {
  xs: ['0.75rem', '1rem'],
  sm: ['0.875rem', '1.25rem'],
  base: ['1rem', '1.5rem'],
  lg: ['1.125rem', '1.75rem'],
  xl: ['1.25rem', '1.75rem'],
  '2xl': ['1.5rem', '2rem'],
  '3xl': ['1.875rem', '2.25rem'],
  '4xl': ['2.25rem', '2.5rem'],
  '5xl': ['3rem', '1'],
  '6xl': ['3.75rem', '1'],
  '7xl': ['4.5rem', '1'],
  '8xl': ['6rem', '1'],
  '9xl': ['8rem', '1'],
};

const FONT_WEIGHTS: Readonly<Record<string, string>> = {
  thin: '100',
  extralight: '200',
  light: '300',
  normal: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  extrabold: '800',
  black: '900',
};

const RADIUS: Readonly<Record<string, string>> = {
  none: '0px',
  sm: '0.125rem',
  '': '0.25rem',
  md: '0.375rem',
  lg: '0.5rem',
  xl: '0.75rem',
  '2xl': '1rem',
  '3xl': '1.5rem',
  full: '9999px',
};

const SHADOWS: Readonly<Record<string, string>> = {
  sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  '': '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
  '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
  inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
  none: 'none',
};

const MAX_WIDTHS: Readonly<Record<string, string>> = {
  xs: '20rem',
  sm: '24rem',
  md: '28rem',
  lg: '32rem',
  xl: '36rem',
  '2xl': '42rem',
  '3xl': '48rem',
  '4xl': '56rem',
  '5xl': '64rem',
  '6xl': '72rem',
  '7xl': '80rem',
  prose: '65ch',
  none: 'none',
  'screen-sm': '640px',
  'screen-md': '768px',
  'screen-lg': '1024px',
  'screen-xl': '1280px',
  'screen-2xl': '1536px',
};

const LEADING: Readonly<Record<string, string>> = {
  none: '1',
  tight: '1.25',
  snug: '1.375',
  normal: '1.5',
  relaxed: '1.625',
  loose: '2',
};

const TRACKING: Readonly<Record<string, string>> = {
  tighter: '-0.05em',
  tight: '-0.025em',
  normal: '0em',
  wide: '0.025em',
  wider: '0.05em',
  widest: '0.1em',
};

type Pair = readonly [string, string];

/** Classes whose meaning does not depend on a scale. An empty list is a class with no visual effect in a still replica. */
const STATIC: Readonly<Record<string, readonly Pair[]>> = {
  block: [['display', 'block']],
  'inline-block': [['display', 'inline-block']],
  inline: [['display', 'inline']],
  flex: [['display', 'flex']],
  'inline-flex': [['display', 'inline-flex']],
  grid: [['display', 'grid']],
  'inline-grid': [['display', 'inline-grid']],
  contents: [['display', 'contents']],
  table: [['display', 'table']],
  hidden: [['display', 'none']],
  'sr-only': [['display', 'none']],
  'flex-row': [['flex-direction', 'row']],
  'flex-row-reverse': [['flex-direction', 'row-reverse']],
  'flex-col': [['flex-direction', 'column']],
  'flex-col-reverse': [['flex-direction', 'column-reverse']],
  'flex-wrap': [['flex-wrap', 'wrap']],
  'flex-nowrap': [['flex-wrap', 'nowrap']],
  'flex-1': [['flex-grow', '1'], ['flex-shrink', '1'], ['flex-basis', '0%']],
  'flex-auto': [['flex-grow', '1'], ['flex-shrink', '1'], ['flex-basis', 'auto']],
  'flex-initial': [['flex-grow', '0'], ['flex-shrink', '1'], ['flex-basis', 'auto']],
  'flex-none': [['flex-grow', '0'], ['flex-shrink', '0'], ['flex-basis', 'auto']],
  grow: [['flex-grow', '1']],
  'grow-0': [['flex-grow', '0']],
  shrink: [['flex-shrink', '1']],
  'shrink-0': [['flex-shrink', '0']],
  'items-start': [['align-items', 'flex-start']],
  'items-end': [['align-items', 'flex-end']],
  'items-center': [['align-items', 'center']],
  'items-baseline': [['align-items', 'baseline']],
  'items-stretch': [['align-items', 'stretch']],
  'justify-start': [['justify-content', 'flex-start']],
  'justify-end': [['justify-content', 'flex-end']],
  'justify-center': [['justify-content', 'center']],
  'justify-between': [['justify-content', 'space-between']],
  'justify-around': [['justify-content', 'space-around']],
  'justify-evenly': [['justify-content', 'space-evenly']],
  'justify-items-center': [['justify-items', 'center']],
  'justify-items-start': [['justify-items', 'start']],
  'justify-items-end': [['justify-items', 'end']],
  'justify-self-center': [['justify-self', 'center']],
  'justify-self-end': [['justify-self', 'end']],
  'justify-self-start': [['justify-self', 'start']],
  'content-center': [['align-content', 'center']],
  'content-between': [['align-content', 'space-between']],
  'content-start': [['align-content', 'flex-start']],
  'content-end': [['align-content', 'flex-end']],
  'self-auto': [['align-self', 'auto']],
  'self-start': [['align-self', 'flex-start']],
  'self-end': [['align-self', 'flex-end']],
  'self-center': [['align-self', 'center']],
  'self-stretch': [['align-self', 'stretch']],
  'place-items-center': [['place-items', 'center']],
  'place-content-center': [['place-content', 'center']],
  'place-self-center': [['place-self', 'center']],
  italic: [['font-style', 'italic']],
  'not-italic': [['font-style', 'normal']],
  'text-left': [['text-align', 'left']],
  'text-center': [['text-align', 'center']],
  'text-right': [['text-align', 'right']],
  'text-justify': [['text-align', 'justify']],
  'text-start': [['text-align', 'start']],
  'text-end': [['text-align', 'end']],
  uppercase: [['text-transform', 'uppercase']],
  lowercase: [['text-transform', 'lowercase']],
  capitalize: [['text-transform', 'capitalize']],
  'normal-case': [['text-transform', 'none']],
  underline: [['text-decoration', 'underline']],
  'line-through': [['text-decoration', 'line-through']],
  'no-underline': [['text-decoration', 'none']],
  truncate: [['overflow', 'hidden'], ['text-overflow', 'ellipsis'], ['white-space', 'nowrap']],
  'text-ellipsis': [['text-overflow', 'ellipsis']],
  'whitespace-normal': [['white-space', 'normal']],
  'whitespace-nowrap': [['white-space', 'nowrap']],
  'whitespace-pre': [['white-space', 'pre']],
  'whitespace-pre-wrap': [['white-space', 'pre-wrap']],
  'whitespace-pre-line': [['white-space', 'pre-line']],
  'break-words': [['overflow-wrap', 'break-word']],
  'break-all': [['word-break', 'break-all']],
  'font-sans': [['font-family', 'ui-sans-serif, system-ui, sans-serif']],
  'font-serif': [['font-family', 'ui-serif, Georgia, serif']],
  'font-mono': [['font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace']],
  border: [['border-width', '1px'], ['border-style', 'solid']],
  'border-solid': [['border-style', 'solid']],
  'border-dashed': [['border-style', 'dashed']],
  'border-dotted': [['border-style', 'dotted']],
  'border-none': [['border-style', 'none']],
  'overflow-hidden': [['overflow', 'hidden']],
  'overflow-auto': [['overflow', 'auto']],
  'overflow-scroll': [['overflow', 'auto']],
  'overflow-visible': [['overflow', 'visible']],
  'overflow-x-auto': [['overflow-x', 'auto']],
  'overflow-y-auto': [['overflow-y', 'auto']],
  'overflow-x-hidden': [['overflow-x', 'hidden']],
  'overflow-y-hidden': [['overflow-y', 'hidden']],
  static: [['position', 'static']],
  relative: [['position', 'relative']],
  absolute: [['position', 'absolute']],
  sticky: [['position', 'sticky']],
  fixed: [['position', 'fixed']],
  'object-cover': [['object-fit', 'cover']],
  'object-contain': [['object-fit', 'contain']],
  'object-fill': [['object-fit', 'fill']],
  'object-center': [['object-position', 'center']],
  'aspect-square': [['aspect-ratio', '1 / 1']],
  'aspect-video': [['aspect-ratio', '16 / 9']],
  'aspect-auto': [['aspect-ratio', 'auto']],
  'cursor-pointer': [['cursor', 'pointer']],
  'cursor-default': [['cursor', 'default']],
  'cursor-not-allowed': [['cursor', 'not-allowed']],
  visible: [['visibility', 'visible']],
  invisible: [['visibility', 'hidden']],
  container: [['width', '100%']],
  'mx-auto': [['margin-left', 'auto'], ['margin-right', 'auto']],
  'my-auto': [['margin-top', 'auto'], ['margin-bottom', 'auto']],
  ring: [['box-shadow', '0 0 0 3px rgb(59 130 246 / 0.5)']],
  'outline-none': [['outline-style', 'none']],
  'grid-cols-none': [['grid-template-columns', 'none']],
  'col-span-full': [['grid-column', '1 / -1']],
  'row-span-full': [['grid-row', '1 / -1']],
  antialiased: [],
  'subpixel-antialiased': [],
  'list-none': [],
  'select-none': [],
  'select-text': [],
  transition: [],
  'transition-all': [],
  'transition-colors': [],
  'transition-opacity': [],
  'transition-transform': [],
  'ease-in': [],
  'ease-out': [],
  'ease-in-out': [],
  'pointer-events-none': [],
  'pointer-events-auto': [],
  'will-change-transform': [],
  group: [],
  peer: [],
};

const SPACING_SIDES: Readonly<Record<string, readonly string[]>> = {
  '': [''],
  x: ['-left', '-right'],
  y: ['-top', '-bottom'],
  t: ['-top'],
  r: ['-right'],
  b: ['-bottom'],
  l: ['-left'],
  s: ['-left'],
  e: ['-right'],
};

const CORNERS: Readonly<Record<string, readonly string[]>> = {
  t: ['top-left', 'top-right'],
  r: ['top-right', 'bottom-right'],
  b: ['bottom-right', 'bottom-left'],
  l: ['top-left', 'bottom-left'],
  tl: ['top-left'],
  tr: ['top-right'],
  br: ['bottom-right'],
  bl: ['bottom-left'],
};

const SIZE_KEYWORDS: Readonly<Record<string, string>> = {
  auto: 'auto',
  full: '100%',
  min: 'min-content',
  max: 'max-content',
  fit: 'fit-content',
  svh: '100svh',
  dvh: '100dvh',
  lvh: '100lvh',
  px: '1px',
};

const UNSAFE_ARBITRARY = /url\(|image-set\(|expression\(|javascript:|[;{}<>\\@'"]/i;
const ARBITRARY_CHARACTERS = /^[A-Za-z0-9#%.,()\-\s/+*]+$/;

/** `[420px]`, `[#fafafa]`, `[280px_1fr]` → the value, or undefined when it is not a safe family. */
function arbitrary(key: string): string | undefined {
  const match = /^\[(.+)\]$/.exec(key);
  if (!match) return undefined;
  const value = (match[1] as string).replace(/_/g, ' ');
  if (value.length > 120 || UNSAFE_ARBITRARY.test(value) || !ARBITRARY_CHARACTERS.test(value)) {
    return undefined;
  }
  return value;
}

function isLengthLike(value: string): boolean {
  return /^-?[\d.]+(px|rem|em|%|vh|vw|ch|fr|svh|dvh)?$|^(calc|min|max|clamp|minmax|repeat)\(/.test(value);
}

function isColorLike(value: string): boolean {
  return /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color-mix|var)\(.*\)|[a-z]+)$/i.test(value);
}

interface Lookup {
  readonly value: string;
  readonly origin: TailwindOrigin;
}

const standard = (value: string): Lookup => ({ value, origin: 'TAILWIND_STANDARD' });

function spacingOf(key: string, theme: TailwindTheme): Lookup | undefined {
  const fromConfig = theme.configSpacing.get(key);
  if (fromConfig) return { value: fromConfig, origin: 'TAILWIND_CONFIG' };
  if (key === 'px') return standard('1px');
  if (/^\d+(\.\d+)?$/.test(key)) {
    const amount = Number(key);
    if (amount > 200) return undefined;
    return standard(amount === 0 ? '0px' : `${amount / 4}rem`);
  }
  const value = arbitrary(key);
  if (value && isLengthLike(value)) return { value, origin: 'TAILWIND_ARBITRARY' };
  return undefined;
}

function sizeOf(key: string, theme: TailwindTheme, axis: 'w' | 'h'): Lookup | undefined {
  // `w-screen` is the viewport's width; the replica's viewport is its canvas.
  if (key === 'screen') return standard(axis === 'w' ? '100%' : '100vh');
  const keyword = SIZE_KEYWORDS[key];
  if (keyword) return standard(keyword);
  const fraction = /^(\d+)\/(\d+)$/.exec(key);
  if (fraction) {
    const ratio = Number(fraction[1]) / Number(fraction[2]);
    if (!Number.isFinite(ratio)) return undefined;
    return standard(`${+(ratio * 100).toFixed(6)}%`);
  }
  return spacingOf(key, theme);
}

function hexToRgb(hex: string): string | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!match) return undefined;
  let digits = match[1] as string;
  if (digits.length === 3) digits = digits.split('').map((digit) => digit + digit).join('');
  const value = Number.parseInt(digits, 16);
  return `${(value >> 16) & 255} ${(value >> 8) & 255} ${value & 255}`;
}

function withOpacity(color: string, opacity: string | undefined): string | undefined {
  if (opacity === undefined) return color;
  const bracketed = arbitrary(opacity);
  const amount = bracketed !== undefined ? Number.parseFloat(bracketed) : Number(opacity) / 100;
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) return undefined;
  const rgb = hexToRgb(color);
  if (rgb) return `rgb(${rgb} / ${amount})`;
  if (color === 'transparent' || color === 'currentColor') return color;
  return `color-mix(in srgb, ${color} ${+(amount * 100).toFixed(2)}%, transparent)`;
}

function splitOpacity(name: string): [string, string | undefined] {
  if (name.startsWith('[')) {
    const close = name.lastIndexOf(']');
    const rest = name.slice(close + 1);
    return rest.startsWith('/') ? [name.slice(0, close + 1), rest.slice(1)] : [name, undefined];
  }
  const slash = name.indexOf('/');
  if (slash === -1) return [name, undefined];
  return [name.slice(0, slash), name.slice(slash + 1)];
}

/**
 * A colour name, from the project's own definitions before the defaults.
 *
 * A config colour wins over the palette; a v4 `--color-*` custom property is
 * read through the variable environment, so a theme override follows it.
 */
function colorOf(name: string, theme: TailwindTheme): Lookup | undefined {
  const [key, opacity] = splitOpacity(name);

  const configured = theme.configColors.get(key);
  if (configured) {
    const value = withOpacity(configured, opacity);
    return value ? { value, origin: 'TAILWIND_CONFIG' } : undefined;
  }

  const variable = `--color-${key}`;
  if ([...theme.variables.values()].some((scope) => scope.has(variable))) {
    const value = withOpacity(`var(${variable})`, opacity);
    return value ? { value, origin: 'TAILWIND_THEME_CSS' } : undefined;
  }

  const bracketed = arbitrary(key);
  if (bracketed && isColorLike(bracketed) && !isLengthLike(bracketed)) {
    const value = withOpacity(bracketed, opacity);
    return value ? { value, origin: 'TAILWIND_ARBITRARY' } : undefined;
  }

  if (theme.replacesColors) return undefined;
  const palette = DEFAULT_COLORS.get(key);
  if (!palette) return undefined;
  const value = withOpacity(palette, opacity);
  return value ? standard(value) : undefined;
}

function one(property: string, lookup: Lookup | undefined): TailwindDeclaration[] | undefined {
  return lookup ? [{ property, value: lookup.value, origin: lookup.origin }] : undefined;
}

function many(properties: readonly string[], lookup: Lookup | undefined): TailwindDeclaration[] | undefined {
  return lookup ? properties.map((property) => ({ property, value: lookup.value, origin: lookup.origin })) : undefined;
}

function negate(lookup: Lookup | undefined, negative: boolean): Lookup | undefined {
  if (!lookup || !negative || lookup.value === 'auto' || lookup.value === '0px') return lookup;
  return { ...lookup, value: `calc(${lookup.value} * -1)` };
}

function radiusOf(size: string, theme: TailwindTheme): Lookup | undefined {
  const configured = theme.configRadius.get(size);
  if (configured) return { value: configured, origin: 'TAILWIND_CONFIG' };
  const named = RADIUS[size];
  if (named !== undefined) return standard(named);
  const value = arbitrary(size);
  return value ? { value, origin: 'TAILWIND_ARBITRARY' } : undefined;
}

/**
 * The declarations one utility class stands for, or undefined when it is not
 * in the dictionary. Variants (`md:`, `dark:`) are split off by the caller.
 */
export function expandUtility(className: string, theme: TailwindTheme): TailwindDeclaration[] | undefined {
  if (!theme.detected) return undefined;
  const negative = className.startsWith('-');
  // `!p-4` (important) reads as `p-4`; importance is not modelled.
  const base = (negative ? className.slice(1) : className).replace(/^!/, '');

  const fixed = STATIC[base];
  if (fixed) return fixed.map(([property, value]) => ({ property, value, origin: 'TAILWIND_STANDARD' }));

  const dash = base.indexOf('-');
  const head = dash === -1 ? base : base.slice(0, dash);
  const key = dash === -1 ? '' : base.slice(dash + 1);

  const box = /^(p|m)([xytrblse]?)$/.exec(head);
  if (box && key) {
    const property = box[1] === 'p' ? 'padding' : 'margin';
    const sides = SPACING_SIDES[box[2] as string] ?? [''];
    const lookup = key === 'auto' && property === 'margin' ? standard('auto') : spacingOf(key, theme);
    return many(sides.map((side) => `${property}${side}`), negate(lookup, negative));
  }

  switch (head) {
    case 'gap':
      if (key.startsWith('x-')) return one('column-gap', spacingOf(key.slice(2), theme));
      if (key.startsWith('y-')) return one('row-gap', spacingOf(key.slice(2), theme));
      return one('gap', spacingOf(key, theme));
    case 'w':
      return one('width', sizeOf(key, theme, 'w'));
    case 'h':
      return one('height', sizeOf(key, theme, 'h'));
    case 'size':
      return many(['width', 'height'], sizeOf(key, theme, 'w'));
    case 'min':
      if (key.startsWith('w-')) return one('min-width', sizeOf(key.slice(2), theme, 'w'));
      if (key.startsWith('h-')) return one('min-height', sizeOf(key.slice(2), theme, 'h'));
      return undefined;
    case 'max': {
      if (key.startsWith('w-')) {
        const width = key.slice(2);
        const named = MAX_WIDTHS[width];
        return one('max-width', named ? standard(named) : sizeOf(width, theme, 'w'));
      }
      if (key.startsWith('h-')) return one('max-height', sizeOf(key.slice(2), theme, 'h'));
      return undefined;
    }
    case 'basis':
      return one('flex-basis', sizeOf(key, theme, 'w'));
    case 'inset':
      if (key.startsWith('x-')) return many(['left', 'right'], negate(sizeOf(key.slice(2), theme, 'w'), negative));
      if (key.startsWith('y-')) return many(['top', 'bottom'], negate(sizeOf(key.slice(2), theme, 'h'), negative));
      return many(['top', 'right', 'bottom', 'left'], negate(sizeOf(key, theme, 'w'), negative));
    case 'top':
    case 'right':
    case 'bottom':
    case 'left':
      return one(head, negate(sizeOf(key, theme, 'w'), negative));
    case 'z':
      return /^\d+$/.test(key) || key === 'auto' ? one('z-index', standard(key)) : undefined;
    case 'order':
      return /^\d+$/.test(key) ? one('order', standard(key)) : undefined;
    case 'opacity':
      return /^\d+$/.test(key) ? one('opacity', standard(String(Number(key) / 100))) : undefined;
    case 'grid': {
      const track = /^(cols|rows)-(.+)$/.exec(key);
      if (!track) return undefined;
      const property = track[1] === 'cols' ? 'grid-template-columns' : 'grid-template-rows';
      const amount = track[2] as string;
      if (/^\d+$/.test(amount)) return one(property, standard(`repeat(${amount}, minmax(0, 1fr))`));
      const value = arbitrary(amount);
      return value ? one(property, { value, origin: 'TAILWIND_ARBITRARY' }) : undefined;
    }
    case 'col':
    case 'row': {
      const property = head === 'col' ? 'grid-column' : 'grid-row';
      const span = /^span-(\d+)$/.exec(key);
      if (span) return one(property, standard(`span ${span[1]} / span ${span[1]}`));
      const start = /^start-(\d+)$/.exec(key);
      if (start) return one(`${property}-start`, standard(start[1] as string));
      return undefined;
    }
    case 'font': {
      const weight = FONT_WEIGHTS[key];
      return weight ? one('font-weight', standard(weight)) : undefined;
    }
    case 'leading': {
      const named = LEADING[key];
      return one('line-height', named ? standard(named) : spacingOf(key, theme));
    }
    case 'tracking': {
      const named = TRACKING[key];
      return named ? one('letter-spacing', standard(named)) : undefined;
    }
    case 'text': {
      const configured = theme.configFontSize.get(key);
      if (configured) return one('font-size', { value: configured, origin: 'TAILWIND_CONFIG' });
      const size = FONT_SIZES[key];
      if (size) {
        return [
          { property: 'font-size', value: size[0], origin: 'TAILWIND_STANDARD' },
          { property: 'line-height', value: size[1], origin: 'TAILWIND_STANDARD' },
        ];
      }
      const value = arbitrary(key);
      if (value && isLengthLike(value)) return one('font-size', { value, origin: 'TAILWIND_ARBITRARY' });
      return one('color', colorOf(key, theme));
    }
    case 'bg':
      return one('background-color', colorOf(key, theme));
    case 'border': {
      const side = /^([trblxy])(?:-(.+))?$/.exec(key);
      if (side) {
        const sides = SPACING_SIDES[side[1] as string] ?? [''];
        const rest = side[2];
        const width = rest === undefined ? '1px' : /^\d+$/.test(rest) ? `${rest}px` : undefined;
        if (width) {
          return sides.flatMap((suffix) => [
            { property: `border${suffix}-width`, value: width, origin: 'TAILWIND_STANDARD' as const },
            { property: `border${suffix}-style`, value: 'solid', origin: 'TAILWIND_STANDARD' as const },
          ]);
        }
        return many(sides.map((suffix) => `border${suffix}-color`), colorOf(rest as string, theme));
      }
      if (/^\d+$/.test(key)) {
        return [
          { property: 'border-width', value: `${key}px`, origin: 'TAILWIND_STANDARD' },
          { property: 'border-style', value: 'solid', origin: 'TAILWIND_STANDARD' },
        ];
      }
      return one('border-color', colorOf(key, theme));
    }
    case 'rounded': {
      const corner = /^(tl|tr|br|bl|t|r|b|l)(?:-(.*))?$/.exec(key);
      if (!corner) return one('border-radius', radiusOf(key, theme));
      const names = CORNERS[corner[1] as string] ?? [];
      return many(names.map((name) => `border-${name}-radius`), radiusOf(corner[2] ?? '', theme));
    }
    case 'shadow': {
      const shadow = SHADOWS[key];
      return shadow ? one('box-shadow', standard(shadow)) : undefined;
    }
    case 'ring':
      return /^\d+$/.test(key) ? one('box-shadow', standard(`0 0 0 ${key}px rgb(59 130 246 / 0.5)`)) : undefined;
    case 'aspect': {
      const value = arbitrary(key);
      return value ? one('aspect-ratio', { value, origin: 'TAILWIND_ARBITRARY' }) : undefined;
    }
    case 'line':
      return /^clamp-\d+$/.test(key) ? one('overflow', standard('hidden')) : undefined;
    default:
      return undefined;
  }
}
