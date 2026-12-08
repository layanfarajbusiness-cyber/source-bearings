/**
 * Deterministic stylesheet reader (CSS / SCSS / SASS / LESS).
 *
 * A hand-written block scanner rather than a CSS parser dependency, for the same
 * reason the rest of the extractor is hand-written: it must never execute or
 * resolve anything (no PostCSS plugins, no `@import` following, no Tailwind
 * expansion), it must survive syntax it does not understand, and identical input
 * must always produce identical rules.
 *
 * What it handles: nested blocks, at-rules (`@media`, `@supports`, `@layer`),
 * SCSS/LESS nesting with `&` parent references, comments, and multiple selectors
 * per rule. What it deliberately does not do: evaluate variables, mixins, or
 * `@extend`. A declaration whose value is a variable is recorded verbatim —
 * `color: $brand` is the truth about what the author wrote.
 */
import type { ScanMeta } from "../substrate/graph.types";
import type {
  StyleDeclaration,
  StyleDialect,
  StyleRule,
  StylesheetSummary,
} from "../substrate/style.types";
import { buildStyleRuleId, normalizePath } from "../substrate/ids";
import { locationOfIndex, provOf, type SourceFile } from "./shared";

const STYLESHEET_EXT = /\.(css|scss|sass|less)$/i;

/** True when the path is a stylesheet the parser reads. */
export function isStylesheet(path: string): boolean {
  return STYLESHEET_EXT.test(normalizePath(path));
}

/** True for `*.module.css` and friends, whose class names are locally scoped. */
export function isCssModule(path: string): boolean {
  return /\.module\.(css|scss|sass|less)$/i.test(normalizePath(path));
}

function dialectOf(path: string): StyleDialect {
  const match = normalizePath(path).toLowerCase().match(STYLESHEET_EXT);
  const ext = match ? match[1] : "css";
  return ext === "scss" || ext === "sass" || ext === "less" ? ext : "css";
}

/** Strips comments, preserving byte offsets so provenance stays accurate. */
function blankComments(content: string): string {
  let out = "";
  let index = 0;
  while (index < content.length) {
    if (content.startsWith("/*", index)) {
      const end = content.indexOf("*/", index + 2);
      const stop = end === -1 ? content.length : end + 2;
      for (let i = index; i < stop; i += 1) {
        out += content[i] === "\n" ? "\n" : " ";
      }
      index = stop;
      continue;
    }
    // `//` line comments are SCSS/LESS only, but a bare `//` cannot legally
    // start a CSS declaration either, so blanking it is safe in every dialect.
    if (content.startsWith("//", index) && !isInsideUrl(content, index)) {
      let stop = content.indexOf("\n", index);
      if (stop === -1) {
        stop = content.length;
      }
      out += " ".repeat(stop - index);
      index = stop;
      continue;
    }
    out += content[index];
    index += 1;
  }
  return out;
}

/** Guards against blanking the `//` in `url(https://…)`. */
function isInsideUrl(content: string, index: number): boolean {
  const before = content.slice(Math.max(0, index - 12), index);
  return /url\(\s*['"]?[a-z]+:$/i.test(before) || /:$/.test(before);
}

/** Splits a selector list on top-level commas (ignoring `:not(a, b)`). */
function splitSelectorList(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of selector) {
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current.trim());
  return parts.filter((part) => part.length > 0);
}

/** Resolves one nested selector against its parent chain (`&` aware). */
function resolveNestedSelector(parents: string[], selector: string): string {
  if (parents.length === 0) {
    return selector;
  }
  const parent = parents[parents.length - 1];
  if (selector.includes("&")) {
    return selector.replace(/&/g, parent).trim();
  }
  return `${parent} ${selector}`.trim();
}

/** Bare class names a selector targets, deduped and sorted. */
export function classNamesInSelector(selector: string): string[] {
  const names = new Set<string>();
  const re = /\.(-?[_a-zA-Z][\w-]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(selector)) !== null) {
    names.add(match[1]);
  }
  return [...names].sort();
}

function parseDeclarations(body: string): StyleDeclaration[] {
  const declarations: StyleDeclaration[] = [];
  let depth = 0;
  let current = "";
  const flush = (): void => {
    const text = current.trim();
    current = "";
    if (text.length === 0) {
      return;
    }
    const colon = text.indexOf(":");
    if (colon <= 0) {
      return;
    }
    const property = text.slice(0, colon).trim();
    const value = text.slice(colon + 1).trim();
    if (property.length === 0 || value.length === 0) {
      return;
    }
    // A nested block that slipped through is not a declaration.
    if (property.includes("{") || value.includes("{")) {
      return;
    }
    declarations.push({ property, value });
  };
  for (const ch of body) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return declarations;
}

/** True for a block header that is an at-rule wrapper rather than a selector. */
function isAtRuleWrapper(header: string): boolean {
  return /^@(media|supports|layer|container|scope|document)\b/i.test(header.trim());
}

/** True for an at-rule block whose body is declarations (`@font-face`). */
function isAtRuleWithDeclarations(header: string): boolean {
  return /^@(font-face|page|viewport|counter-style|property)\b/i.test(header.trim());
}

interface ParsedBlock {
  /** Resolved selector text (or the at-rule header for declaration at-rules). */
  selector: string;
  atRules: string[];
  declarations: StyleDeclaration[];
  startIndex: number;
  endIndex: number;
}

interface BlockFrame {
  /** Resolved selector, or "" for a wrapper that owns no declarations. */
  selector: string;
  atRules: string[];
  /** True for `@media`-style wrappers, which push an at-rule context. */
  wrapper: boolean;
  declarations: StyleDeclaration[];
  headerStart: number;
}

/** Length of the leading run of whitespace in `text`. */
function leadingWhitespace(text: string): number {
  return text.length - text.trimStart().length;
}

/**
 * Scans one stylesheet into flat rule blocks. Nested blocks each become their
 * own rule with the resolved selector, so `.card { &:hover { … } }` yields both
 * `.card` and `.card:hover` — which is what a reader inspecting `.card` needs.
 *
 * Declarations written before *and* after a nested block belong to the same
 * rule, so they are accumulated on the open frame and emitted once when the
 * block closes.
 */
function scanBlocks(content: string): ParsedBlock[] {
  const source = blankComments(content);
  const blocks: ParsedBlock[] = [];
  const stack: BlockFrame[] = [];

  let pending = "";
  let index = 0;
  let quote: string | null = null;

  const currentSelector = (): string => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].selector.length > 0) {
        return stack[i].selector;
      }
    }
    return "";
  };
  const currentAtRules = (): string[] =>
    stack.flatMap((frame) => (frame.wrapper ? frame.atRules : []));

  /** Adds text's declarations to the innermost open block. */
  const absorb = (text: string): void => {
    if (stack.length === 0) {
      return;
    }
    stack[stack.length - 1].declarations.push(...parseDeclarations(text));
  };

  while (index < source.length) {
    const ch = source[index];

    if (quote) {
      pending += ch;
      if (ch === quote) {
        quote = null;
      }
      index += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      pending += ch;
      index += 1;
      continue;
    }

    if (ch === "{") {
      // Anything up to the last `;` belongs to the enclosing block; the rest is
      // this block's header. Without this split, `.card { color: red; &:hover {`
      // would read "color: red; &:hover" as the nested selector.
      const pendingStart = index - pending.length;
      const lastSemicolon = pending.lastIndexOf(";");
      const declarationText = lastSemicolon >= 0 ? pending.slice(0, lastSemicolon + 1) : "";
      const headerText = lastSemicolon >= 0 ? pending.slice(lastSemicolon + 1) : pending;
      absorb(declarationText);

      const header = headerText.trim();
      const headerStart = pendingStart + declarationText.length + leadingWhitespace(headerText);
      pending = "";
      index += 1;

      if (isAtRuleWrapper(header) || (header.startsWith("@") && !isAtRuleWithDeclarations(header))) {
        // A wrapper adds an at-rule context and keeps the enclosing selector, so
        // SCSS `.card { @media … { color: red } }` resolves to `.card`.
        stack.push({
          selector: "",
          atRules: [header.replace(/\s+/g, " ")],
          wrapper: true,
          declarations: [],
          headerStart,
        });
        continue;
      }

      const selector = isAtRuleWithDeclarations(header)
        ? header.replace(/\s+/g, " ")
        : splitSelectorList(header)
            .map((part) => resolveNestedSelector(currentSelector() ? [currentSelector()] : [], part))
            .join(", ");
      stack.push({
        selector,
        atRules: [],
        wrapper: false,
        declarations: [],
        headerStart,
      });
      continue;
    }

    if (ch === "}") {
      absorb(pending);
      pending = "";
      const frame = stack.pop();
      index += 1;
      if (!frame) {
        continue;
      }
      // A wrapper's own declarations (SCSS `@media { color: red }` inside a
      // rule) belong to the enclosing selector under that at-rule context.
      const selector = frame.selector.length > 0 ? frame.selector : currentSelector();
      if (frame.declarations.length > 0 && selector.length > 0) {
        blocks.push({
          selector,
          atRules: frame.wrapper ? [...currentAtRules(), ...frame.atRules] : currentAtRules(),
          declarations: frame.declarations,
          // The block range starts at the selector so a "jump to CSS" click
          // lands on the selector, not the first declaration.
          startIndex: frame.headerStart,
          endIndex: index - 1,
        });
      }
      continue;
    }

    pending += ch;
    index += 1;
  }

  return blocks;
}

export interface ParsedStylesheets {
  rules: StyleRule[];
  stylesheets: StylesheetSummary[];
  /** class name -> rule ids that define it, across every stylesheet. */
  rulesByClassName: Map<string, string[]>;
  /** file -> (class name -> rule ids), for CSS-module resolution. */
  rulesByFileAndClassName: Map<string, Map<string, string[]>>;
}

/**
 * Parses every stylesheet in the snapshot into rules plus the indexes the
 * binding resolver needs. Rules are sorted by file then start line, so the
 * output is stable regardless of snapshot ordering.
 */
export function parseStylesheets(input: {
  scan: ScanMeta;
  files: SourceFile[];
}): ParsedStylesheets {
  const rules: StyleRule[] = [];
  const stylesheets: StylesheetSummary[] = [];

  const sheets = input.files
    .filter((file) => isStylesheet(file.path))
    .sort((a, b) => normalizePath(a.path).localeCompare(normalizePath(b.path)));

  for (const sheet of sheets) {
    const file = normalizePath(sheet.path);
    const dialect = dialectOf(file);
    const cssModule = isCssModule(file);
    const sheetClassNames = new Set<string>();
    let ruleCount = 0;

    for (const block of scanBlocks(sheet.content)) {
      if (block.selector.length === 0) {
        continue;
      }
      const start = locationOfIndex(sheet.content, block.startIndex);
      const end = locationOfIndex(sheet.content, block.endIndex);
      const classNames = classNamesInSelector(block.selector);
      const provenance = provOf(input.scan, file, start.line, end.line, block.selector, {
        source: sheet.content,
        startColumn: start.column,
        endColumn: end.column,
        producer: "manifest-stylesheet-reader",
        producerVersion: "stylesheet-v1",
        reason: "Rule block read from an authored stylesheet in the snapshot.",
      });
      const rule: StyleRule = {
        id: buildStyleRuleId({
          selector: block.selector,
          atRules: block.atRules,
          provenance,
        }),
        selector: block.selector,
        classNames,
        declarations: block.declarations,
        atRules: block.atRules,
        dialect,
        cssModule,
        provenance,
      };
      rules.push(rule);
      ruleCount += 1;
      for (const name of classNames) {
        sheetClassNames.add(name);
      }
    }

    stylesheets.push({
      file,
      dialect,
      cssModule,
      ruleCount,
      classNames: [...sheetClassNames].sort(),
    });
  }

  rules.sort(
    (a, b) =>
      a.provenance.file.localeCompare(b.provenance.file) ||
      a.provenance.startLine - b.provenance.startLine ||
      a.selector.localeCompare(b.selector),
  );

  const rulesByClassName = new Map<string, string[]>();
  const rulesByFileAndClassName = new Map<string, Map<string, string[]>>();
  for (const rule of rules) {
    const perFile =
      rulesByFileAndClassName.get(rule.provenance.file) ?? new Map<string, string[]>();
    for (const name of rule.classNames) {
      const global = rulesByClassName.get(name) ?? [];
      global.push(rule.id);
      rulesByClassName.set(name, global);

      const local = perFile.get(name) ?? [];
      local.push(rule.id);
      perFile.set(name, local);
    }
    rulesByFileAndClassName.set(rule.provenance.file, perFile);
  }

  return { rules, stylesheets, rulesByClassName, rulesByFileAndClassName };
}
