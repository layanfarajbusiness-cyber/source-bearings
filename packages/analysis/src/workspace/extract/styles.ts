/**
 * Component → style resolution: the other half of the CSS panel.
 *
 * `stylesheets.ts` reads what the stylesheets *declare*; this module reads what
 * the components *apply*, and joins the two. For one JSX element it answers:
 * which class tokens does it carry, where does each token come from (a CSS
 * module member, a literal string, a utility framework), which authored rule
 * does it resolve to, and what inline or styled-template declarations does it
 * carry directly.
 *
 * Resolution is deterministic and conservative, mirroring the connection engine:
 *
 *  - a CSS-module member (`styles.card`) resolves only against the stylesheet
 *    that module specifier actually points at, so two modules that both define
 *    `.card` never cross-contaminate;
 *  - a literal `className="card"` resolves against globally-imported stylesheets
 *    first, and only then against any stylesheet in the snapshot, at a lower
 *    evidence tier;
 *  - a token no stylesheet defines is recorded as a utility class rather than
 *    dropped or guessed at — Tailwind is not expanded, because expanding it
 *    would mean executing a config;
 *  - a computed `className={cx(...)}` is recorded as `dynamic-class` with the
 *    expression, never resolved to a rule it might not use.
 */
import { Node, SyntaxKind, type JsxAttribute, type SourceFile as TsSourceFile } from "ts-morph";
import type { ScanMeta } from "../substrate/graph.types";
import type { Provenance } from "../substrate/provenance.types";
import type {
  StyleBinding,
  StyleBindingKind,
  StyleDeclaration,
} from "../substrate/style.types";
import { buildStyleBindingId, normalizePath } from "../substrate/ids";
import type { ParsedStylesheets } from "./stylesheets";
import { isCssModule, isStylesheet } from "./stylesheets";
import type { SourceFile } from "./shared";

/** Style-carrying tagged templates: styled-components, emotion, linaria. */
const STYLED_TAG = /^(?:styled(?:\.[A-Za-z0-9_$]+|\([^)]*\))?|css|createGlobalStyle|keyframes)$/;

/** How a stylesheet import reaches a component file. */
export interface StylesheetImport {
  /** Resolved repo-relative path of the stylesheet. */
  file: string;
  /** Local binding name for a CSS-module default import, else null. */
  localName: string | null;
  cssModule: boolean;
  /** Source range of the import statement. */
  provenance: Provenance;
}

/**
 * Resolves a stylesheet module specifier against the snapshot. Stylesheet
 * imports are relative or alias-prefixed in practice; a bare package specifier
 * (`import "normalize.css"`) is outside the repo and resolves to null.
 */
export function resolveStylesheetPath(
  fromFile: string,
  specifier: string,
  stylesheetPaths: Set<string>,
): string | null {
  if (!isStylesheet(specifier)) {
    return null;
  }
  const bases: string[] = [];
  if (specifier.startsWith(".")) {
    const parts = normalizePath(fromFile).split("/");
    parts.pop();
    for (const segment of specifier.split("/")) {
      if (segment === "." || segment === "") continue;
      if (segment === "..") {
        parts.pop();
        continue;
      }
      parts.push(segment);
    }
    bases.push(normalizePath(parts.join("/")));
  } else if (specifier.startsWith("@/") || specifier.startsWith("~/")) {
    const rest = specifier.slice(2);
    bases.push(
      normalizePath(rest),
      normalizePath(`src/${rest}`),
      normalizePath(`app/${rest}`),
      normalizePath(`styles/${rest}`),
    );
  } else {
    return null;
  }
  return bases.find((candidate) => stylesheetPaths.has(candidate)) ?? null;
}

/** Every stylesheet one component file pulls in, module and global alike. */
export function collectStylesheetImports(input: {
  scan: ScanMeta;
  file: string;
  sourceFile: TsSourceFile;
  stylesheetPaths: Set<string>;
  rangeOf: (node: Node, symbol: string, reason: string) => Provenance;
}): StylesheetImport[] {
  const imports: StylesheetImport[] = [];
  for (const declaration of input.sourceFile.getImportDeclarations()) {
    const specifier = declaration.getModuleSpecifierValue();
    const resolved = resolveStylesheetPath(input.file, specifier, input.stylesheetPaths);
    if (!resolved) {
      continue;
    }
    const defaultImport = declaration.getDefaultImport();
    const namespaceImport = declaration.getNamespaceImport();
    imports.push({
      file: resolved,
      localName: defaultImport?.getText() ?? namespaceImport?.getText() ?? null,
      cssModule: isCssModule(resolved),
      provenance: input.rangeOf(
        declaration,
        specifier,
        "Stylesheet import declares which rules are in scope for this file.",
      ),
    });
  }
  return imports;
}

/** Splits a literal class attribute into bare tokens, order preserved. */
export function classTokens(value: string): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of value.split(/\s+/)) {
    const token = raw.trim();
    if (token.length === 0 || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

/**
 * CSS-module members referenced by an expression, with the local module name.
 * `styles.card`, `styles["card"]`, and `` `${styles.card} ${styles.wide}` `` all
 * yield their member names.
 */
export function cssModuleMembers(
  expression: string,
  moduleLocalNames: Set<string>,
): Array<{ localName: string; member: string }> {
  const found: Array<{ localName: string; member: string }> = [];
  const seen = new Set<string>();
  for (const localName of moduleLocalNames) {
    const escaped = localName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(
      `\\b${escaped}(?:\\.([A-Za-z_$][\\w$]*)|\\[\\s*["'\`]([^"'\`]+)["'\`]\\s*\\])`,
      "g",
    );
    let match: RegExpExecArray | null;
    while ((match = re.exec(expression)) !== null) {
      const member = match[1] ?? match[2];
      if (!member) continue;
      const key = `${localName}.${member}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ localName, member });
    }
  }
  return found;
}

/** Literal class tokens inside a computed expression's string literals. */
function literalTokensInExpression(expression: string): string[] {
  const tokens: string[] = [];
  const re = /["'`]([^"'`]*)["'`]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(expression)) !== null) {
    for (const token of classTokens(match[1])) {
      // Skip fragments that are obviously not class names.
      if (/^[\w-]+$/.test(token)) {
        tokens.push(token);
      }
    }
  }
  return [...new Set(tokens)];
}

/** Parses `style={{ color: "red", fontSize: 12 }}` into declarations. */
export function inlineStyleDeclarations(expression: string): StyleDeclaration[] {
  const declarations: StyleDeclaration[] = [];
  const body = expression.replace(/^\{\s*/, "").replace(/\s*\}$/, "");
  const re = /(?:^|,)\s*(?:["']([^"']+)["']|([A-Za-z_$][\w$-]*))\s*:\s*([^,]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    const property = (match[1] ?? match[2] ?? "").trim();
    const value = match[3].trim().replace(/^["']|["']$/g, "");
    if (property.length === 0 || value.length === 0) continue;
    declarations.push({ property: cssPropertyName(property), value });
  }
  return declarations;
}

/** `fontSize` -> `font-size`; already-hyphenated and custom props pass through. */
function cssPropertyName(property: string): string {
  if (property.startsWith("--") || property.includes("-")) {
    return property;
  }
  return property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Declarations authored inside a `styled.x\`…\`` template. */
export function templateDeclarations(templateText: string): StyleDeclaration[] {
  const body = templateText.replace(/^[^`]*`/, "").replace(/`$/, "");
  const declarations: StyleDeclaration[] = [];
  for (const chunk of body.split(";")) {
    const text = chunk.trim();
    if (text.length === 0 || text.startsWith("&") || text.includes("{")) {
      continue;
    }
    const colon = text.indexOf(":");
    if (colon <= 0) continue;
    const property = text.slice(0, colon).trim();
    const value = text.slice(colon + 1).trim();
    if (property.length === 0 || value.length === 0) continue;
    declarations.push({ property, value });
  }
  return declarations;
}

interface BindingDraft {
  kind: StyleBindingKind;
  token: string;
  ruleIds: string[];
  declarations: StyleDeclaration[];
  stylesheet: string | null;
  provenance: Provenance;
  evidence: StyleBinding["evidence"];
  confidence: StyleBinding["confidence"];
  reason: string;
}

function toBinding(blockId: string, draft: BindingDraft): StyleBinding {
  return {
    id: buildStyleBindingId({
      blockId,
      kind: draft.kind,
      token: draft.token,
      provenance: draft.provenance,
    }),
    blockId,
    kind: draft.kind,
    token: draft.token,
    ruleIds: draft.ruleIds,
    declarations: draft.declarations,
    stylesheet: draft.stylesheet,
    provenance: draft.provenance,
    evidence: draft.evidence,
    confidence: draft.confidence,
    reason: draft.reason,
  };
}

export interface StyleAttributeInput {
  /** Graph node id the style applies to. */
  blockId: string;
  /** The `className`/`class` attribute, when present. */
  classAttribute: JsxAttribute | null;
  /** The `style` attribute, when present. */
  styleAttribute: JsxAttribute | null;
  stylesheetImports: StylesheetImport[];
  parsed: ParsedStylesheets;
  rangeOf: (node: Node, symbol: string, reason: string) => Provenance;
}

/** Reads an attribute's value: literal text, or the expression source. */
function attributeValue(attribute: JsxAttribute): { text: string; literal: boolean } | null {
  const initializer = attribute.getInitializer();
  if (!initializer) {
    return null;
  }
  if (Node.isStringLiteral(initializer)) {
    return { text: initializer.getLiteralText(), literal: true };
  }
  if (Node.isJsxExpression(initializer)) {
    const expression = initializer.getExpression();
    if (!expression) {
      return null;
    }
    if (
      Node.isStringLiteral(expression) ||
      Node.isNoSubstitutionTemplateLiteral(expression)
    ) {
      return { text: expression.getLiteralText(), literal: true };
    }
    return { text: expression.getText(), literal: false };
  }
  return { text: initializer.getText().replace(/^["']|["']$/g, ""), literal: true };
}

/**
 * Builds the style bindings for one JSX element's `className`/`style`
 * attributes. Returns them in source order: module members, then literal
 * classes, then utility classes, then inline declarations.
 */
export function bindingsForStyleAttributes(input: StyleAttributeInput): StyleBinding[] {
  const drafts: BindingDraft[] = [];
  const moduleImports = input.stylesheetImports.filter(
    (entry) => entry.cssModule && entry.localName,
  );
  const globalImports = input.stylesheetImports.filter((entry) => !entry.cssModule);
  const moduleLocalNames = new Set(
    moduleImports.map((entry) => entry.localName as string),
  );

  if (input.classAttribute) {
    const value = attributeValue(input.classAttribute);
    const attributeName = input.classAttribute.getNameNode().getText();
    const provenance = input.rangeOf(
      input.classAttribute,
      attributeName,
      "Class attribute applies stylesheet rules to this element.",
    );

    if (value) {
      const members = value.literal
        ? []
        : cssModuleMembers(value.text, moduleLocalNames);
      for (const member of members) {
        const stylesheet =
          moduleImports.find((entry) => entry.localName === member.localName)?.file ?? null;
        const ruleIds = stylesheet
          ? (input.parsed.rulesByFileAndClassName.get(stylesheet)?.get(member.member) ?? [])
          : [];
        drafts.push({
          kind: "css-module",
          token: `${member.localName}.${member.member}`,
          ruleIds,
          declarations: [],
          stylesheet,
          provenance,
          evidence: ruleIds.length > 0 ? "structural" : "inferred",
          confidence: ruleIds.length > 0 ? "certain" : "inferred",
          reason:
            ruleIds.length > 0
              ? `CSS-module member resolves to ${ruleIds.length} rule${ruleIds.length === 1 ? "" : "s"} in ${stylesheet}.`
              : stylesheet
                ? `CSS-module member .${member.member} is not defined in ${stylesheet}; the class resolves to no rule.`
                : "CSS-module member could not be traced to a stylesheet in the snapshot.",
        });
      }

      const tokens = value.literal
        ? classTokens(value.text)
        : literalTokensInExpression(value.text);
      for (const token of tokens) {
        // A global import that defines the token is the strongest evidence; any
        // other stylesheet in the snapshot is weaker but still a fact.
        const globalMatch = globalImports
          .flatMap(
            (entry) => input.parsed.rulesByFileAndClassName.get(entry.file)?.get(token) ?? [],
          );
        const anyMatch = input.parsed.rulesByClassName.get(token) ?? [];
        const ruleIds = globalMatch.length > 0 ? globalMatch : anyMatch;
        const stylesheet =
          ruleIds.length > 0
            ? (input.parsed.rules.find((rule) => rule.id === ruleIds[0])?.provenance.file ?? null)
            : null;
        if (ruleIds.length > 0) {
          drafts.push({
            kind: "class-literal",
            token,
            ruleIds,
            declarations: [],
            stylesheet,
            provenance,
            evidence: globalMatch.length > 0 ? "structural" : "inferred",
            confidence: globalMatch.length > 0 ? "certain" : "inferred",
            reason:
              globalMatch.length > 0
                ? `Class .${token} is defined in ${stylesheet}, which this file imports.`
                : `Class .${token} is defined in ${stylesheet}, which is in the snapshot but not imported here; the match is by name only.`,
          });
        } else {
          drafts.push({
            kind: "utility-class",
            token,
            ruleIds: [],
            declarations: [],
            stylesheet: null,
            provenance,
            evidence: "observed",
            confidence: "inferred",
            reason: `Class .${token} is applied here but defined by no stylesheet in the snapshot — typically a utility framework class, which Procli does not expand because that would mean running a config.`,
          });
        }
      }

      if (!value.literal && members.length === 0 && tokens.length === 0) {
        drafts.push({
          kind: "dynamic-class",
          token: value.text.slice(0, 160),
          ruleIds: [],
          declarations: [],
          stylesheet: null,
          provenance,
          evidence: "inferred",
          confidence: "inferred",
          reason:
            "Class names are computed at runtime, so which rules apply cannot be proven statically.",
        });
      }
    }
  }

  if (input.styleAttribute) {
    const value = attributeValue(input.styleAttribute);
    const provenance = input.rangeOf(
      input.styleAttribute,
      "style",
      "Inline style attribute declares styles directly on this element.",
    );
    const declarations = value ? inlineStyleDeclarations(value.text) : [];
    drafts.push({
      kind: "inline-style",
      token: "style",
      ruleIds: [],
      declarations,
      stylesheet: null,
      provenance,
      evidence: declarations.length > 0 ? "observed" : "inferred",
      confidence: declarations.length > 0 ? "certain" : "inferred",
      reason:
        declarations.length > 0
          ? `Inline style declares ${declarations.length} propert${declarations.length === 1 ? "y" : "ies"} on this element, outside any stylesheet.`
          : "Inline style is computed at runtime; the declared properties could not be read statically.",
    });
  }

  return drafts.map((draft) => toBinding(input.blockId, draft));
}

/**
 * Bindings for styled-components / emotion templates in one file, attributed to
 * the component whose declaration the template initializes.
 */
export function bindingsForStyledTemplates(input: {
  sourceFile: TsSourceFile;
  /** Resolves a declared name in this file to a graph node id. */
  blockIdForName: (name: string) => string | null;
  rangeOf: (node: Node, symbol: string, reason: string) => Provenance;
}): StyleBinding[] {
  const bindings: StyleBinding[] = [];
  for (const variable of input.sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const initializer = variable.getInitializer();
    if (!initializer || !Node.isTaggedTemplateExpression(initializer)) {
      continue;
    }
    const tag = initializer.getTag().getText();
    if (!STYLED_TAG.test(tag)) {
      continue;
    }
    const blockId = input.blockIdForName(variable.getName());
    if (!blockId) {
      continue;
    }
    const declarations = templateDeclarations(initializer.getText());
    bindings.push(
      toBinding(blockId, {
        kind: "styled-template",
        token: tag,
        ruleIds: [],
        declarations,
        stylesheet: null,
        provenance: input.rangeOf(
          initializer,
          variable.getName(),
          "Styled template declares this component's styles in the component source.",
        ),
        evidence: "observed",
        confidence: declarations.length > 0 ? "certain" : "inferred",
        reason:
          declarations.length > 0
            ? `${tag} template declares ${declarations.length} propert${declarations.length === 1 ? "y" : "ies"} for this component.`
            : `${tag} template declares this component's styles; the declarations are interpolated and were not read statically.`,
      }),
    );
  }
  return bindings;
}

/** Set of stylesheet paths in a snapshot, for import resolution. */
export function stylesheetPathsOf(files: SourceFile[]): Set<string> {
  return new Set(
    files.filter((file) => isStylesheet(file.path)).map((file) => normalizePath(file.path)),
  );
}
