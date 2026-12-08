/**
 * Style taxonomy for the Assurance Graph (§E, static-UI facts).
 *
 * The node taxonomy answers "what does this component *do*"; nothing in it
 * answers "what does this component *look like*". A reader inspecting a
 * component in the chart wants the CSS that governs it next to the code that
 * applies it, and until now no field in the model carried that link — the
 * stylesheet was not even in the snapshot.
 *
 * Two elements close the gap:
 *
 *  - a `StyleRule` is a rule *as authored* in a stylesheet: the selector, the
 *    class names it targets, its declarations, and the exact source range of the
 *    rule block;
 *  - a `StyleBinding` is the *application* of style to one graph element: the
 *    `className` token, CSS-module member, inline style object, or styled
 *    template that ties a component to zero or more rules, with the source range
 *    of the application itself.
 *
 * Both obey the same rules as the rest of the fact layer: every element carries
 * provenance, nothing is executed (no bundler, no PostCSS, no Tailwind
 * resolution), and a link that cannot be proven statically is recorded as
 * unresolved with the reason rather than guessed at.
 */
import type {
  ElementConfidence,
  EvidenceLevel,
  Provenance,
} from "./provenance.types";

/** The stylesheet dialects the deterministic parser reads. */
export type StyleDialect = "css" | "scss" | "sass" | "less";

/**
 * How a style reaches a component. The kind decides what a reader can be told:
 * a `css-module` binding resolves to an exact rule, a `utility-class` binding
 * names a framework class no stylesheet in the repo defines, and an
 * `inline-style` binding has declarations but no selector at all.
 */
export type StyleBindingKind =
  /** `import s from "./x.module.css"` + `s.card` — resolves to one rule. */
  | "css-module"
  /** A literal `className="card"` matched against a scanned rule. */
  | "class-literal"
  /** A class token no scanned stylesheet defines (Tailwind and friends). */
  | "utility-class"
  /** `style={{ … }}` — declarations with no selector. */
  | "inline-style"
  /** `styled.div\`…\`` / `css\`…\`` — declarations in a tagged template. */
  | "styled-template"
  /** A class expression that is computed at runtime and cannot be resolved. */
  | "dynamic-class";

/** One `property: value` pair, as authored. */
export interface StyleDeclaration {
  property: string;
  value: string;
}

/** A rule block as authored in a stylesheet. */
export interface StyleRule {
  id: string;
  /** Selector text exactly as written (`.card > .title:hover`). */
  selector: string;
  /** Bare class names the selector targets, deduped and sorted. */
  classNames: string[];
  declarations: StyleDeclaration[];
  /**
   * Enclosing at-rules, outermost first (`["@media (max-width: 600px)"]`), so a
   * panel can say *when* the rule applies rather than implying it always does.
   */
  atRules: string[];
  dialect: StyleDialect;
  /** True for `*.module.*` stylesheets, whose class names are locally scoped. */
  cssModule: boolean;
  /** Source range of the rule block, including its selector line. */
  provenance: Provenance;
}

/** The application of style to one graph element. */
export interface StyleBinding {
  id: string;
  /** Graph node id of the component/page/form/control the style applies to. */
  blockId: string;
  kind: StyleBindingKind;
  /**
   * What the binding is keyed by: a class name, a `styles.member` expression, a
   * styled-component tag, or `style` for an inline object.
   */
  token: string;
  /** Rules this binding resolved to; empty when nothing matched. */
  ruleIds: string[];
  /** Declarations carried by the binding itself (inline / styled template). */
  declarations: StyleDeclaration[];
  /** Stylesheet the binding resolved through, when it went through one. */
  stylesheet: string | null;
  /** Source range of the application — the attribute or template literal. */
  provenance: Provenance;
  evidence: EvidenceLevel;
  confidence: ElementConfidence;
  /** Plain-language explanation, always present (mirrors edge `reason`). */
  reason: string;
}

/** Per-stylesheet summary, so a reader can see what was parsed. */
export interface StylesheetSummary {
  file: string;
  dialect: StyleDialect;
  cssModule: boolean;
  ruleCount: number;
  /** Class names the stylesheet defines, deduped and sorted. */
  classNames: string[];
}

/**
 * The style index for one scan: every parsed rule, every binding, and the
 * indexes a per-component CSS panel reads.
 */
export interface StyleIndex {
  rules: StyleRule[];
  bindings: StyleBinding[];
  stylesheets: StylesheetSummary[];
  /** node id -> binding ids, in source order. */
  byBlockId: Record<string, string[]>;
  ruleById: Record<string, StyleRule>;
  /**
   * Class tokens applied in components that no scanned stylesheet defines.
   * Usually a utility framework; occasionally a typo, which is why they are
   * reported rather than dropped.
   */
  unresolvedClassTokens: string[];
}

export function emptyStyleIndex(): StyleIndex {
  return {
    rules: [],
    bindings: [],
    stylesheets: [],
    byBlockId: {},
    ruleById: {},
    unresolvedClassTokens: [],
  };
}

/**
 * Assembles the indexes from rules + bindings. Deterministic: bindings keep
 * their source order within a block, and every derived list is sorted.
 */
export function buildStyleIndex(input: {
  rules: StyleRule[];
  bindings: StyleBinding[];
  stylesheets: StylesheetSummary[];
}): StyleIndex {
  const ruleById: Record<string, StyleRule> = {};
  for (const rule of input.rules) {
    ruleById[rule.id] = rule;
  }

  const byBlockId: Record<string, string[]> = {};
  for (const binding of input.bindings) {
    const list = byBlockId[binding.blockId] ?? [];
    list.push(binding.id);
    byBlockId[binding.blockId] = list;
  }

  const unresolved = new Set<string>();
  for (const binding of input.bindings) {
    if (binding.kind === "utility-class" && binding.ruleIds.length === 0) {
      unresolved.add(binding.token);
    }
  }

  return {
    rules: input.rules,
    bindings: input.bindings,
    stylesheets: [...input.stylesheets].sort((a, b) => a.file.localeCompare(b.file)),
    byBlockId,
    ruleById,
    unresolvedClassTokens: [...unresolved].sort(),
  };
}
