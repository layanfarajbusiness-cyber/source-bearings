/**
 * Navigation signal extraction — the cross-route facts the journey graph draws.
 *
 * The graph has always known what a page *calls* (`fetch` → API route) but
 * nothing about where a page *leads*: a link, a redirect, and a form target are
 * how a person actually moves through an app, and none of them were extracted.
 * A journey graph built on call edges alone has one page and no path, which is
 * why it renders empty.
 *
 * Four families of signal, all read statically:
 *
 *  - **link** — `<Link href>`, `<a href>`, and the router-library equivalents
 *    (`<NavLink to>`, `<Navigate to>`);
 *  - **imperative navigation** — `router.push/replace`, `navigate(...)`,
 *    `history.push`, `window.location.assign/href`;
 *  - **redirect** — `redirect()` / `permanentRedirect()` from next/navigation,
 *    `NextResponse.redirect(new URL("/x", …))`, `res.redirect(...)`,
 *    `Response.redirect(...)`;
 *  - **form target** — `<form action>`, handled by the React extractor because a
 *    form is a node in its own right.
 *
 * Targets are canonicalized the same way request URLs are: a template segment
 * becomes `:param` so `/orders/${id}` matches the `/orders/:id` page. Anything
 * that is not a provable local path (an absolute URL, a computed expression, a
 * `#`/`mailto:` target) is classified rather than forced into a local match —
 * the journey graph would rather show an honest "external" or "dynamic" hop than
 * a fabricated one.
 */
import {
  Node,
  Project,
  SyntaxKind,
  type Expression,
  type SourceFile as TsSourceFile,
} from "ts-morph";

/** What kind of movement the signal declares. */
export type NavigationKind =
  /** A user-initiated hop: a link, or an imperative push. */
  | "link"
  /** A server- or client-side redirect the user does not choose. */
  | "redirect";

/** The syntax the signal was read from, kept for the reason string. */
export type NavigationTrigger =
  | "anchor"
  | "link-component"
  | "router-call"
  | "redirect-call"
  | "response-redirect"
  | "location-assignment";

/** How the target resolved. */
export type NavigationTargetKind =
  /** A concrete in-app path (`/orders/:id`). */
  | "local"
  /** An absolute URL to another origin. */
  | "external"
  /** Computed at runtime; no path can be claimed. */
  | "dynamic"
  /** `#`, `mailto:`, `tel:`, `javascript:` — not a route transition. */
  | "non-navigational";

export interface NavigationSignal {
  kind: NavigationKind;
  trigger: NavigationTrigger;
  targetKind: NavigationTargetKind;
  /** The target exactly as authored. */
  rawTarget: string;
  /** Canonical local path, or null when the target is not a local path. */
  target: string | null;
  /** The AST node to hang provenance on (the attribute or the call). */
  node: Node;
  line: number;
  column: number;
  /** Plain-language explanation of what was read and how it resolved. */
  reason: string;
}

/**
 * Whether anything in the snapshot could serve a path no route file matches.
 *
 * This decides between two very different sentences, and both have a claim on
 * being right. "The source references `/missing`, but that route does not exist"
 * is a defect the builder should go and fix. "Procli could not follow this" is a
 * limit of the analysis. Reporting the first when the second is true fills the
 * interface with false red; reporting the second when the first is true hides a
 * genuine broken link behind Procli's own hedging, which is the failure this
 * phase is explicitly not allowed to commit.
 *
 * The deciding fact is whether the repository contains anything that rewrites
 * paths. Middleware and a `next.config` with rewrites or redirects can both
 * serve a URL that no `page.tsx` matches, and neither can be followed
 * statically. With one of them present, an unmatched static path is honestly
 * unknown. With neither, nothing in the snapshot can serve that URL, and saying
 * so is a fact about the application rather than a guess.
 */
export function hasPathRewriteMachinery(
  files: readonly { readonly path: string; readonly content: string }[],
): boolean {
  return files.some((file) => {
    const path = file.path.replace(/\\/g, "/");

    if (/(^|\/)middleware\.[cm]?[jt]s$/.test(path)) return true;

    if (/(^|\/)next\.config\.[cm]?[jt]s$/.test(path)) {
      // The key alone, not a parse: a config that mentions rewrites is enough to
      // make an unmatched path unprovable either way.
      return /\b(rewrites|redirects)\b/.test(file.content);
    }

    return false;
  });
}

/** Said when a path matches no route and middleware or a rewrite could serve it. */
export const REWRITE_MAY_SERVE_PATH = "PATH_MAY_BE_SERVED_BY_MIDDLEWARE_OR_REWRITE";

/**
 * The status of a navigation edge whose target did or did not resolve.
 *
 * Shared by both extractors, which had diverged: one classified an unmatched
 * local path as unknown and the other did too, for slightly different stated
 * reasons, and neither could ever report a broken link.
 */
export function navigationEdgeStatus(input: {
  readonly targetKind: NavigationTargetKind;
  /** The target as authored, before template holes were canonicalized. */
  readonly rawTarget: string;
  readonly resolved: boolean;
  readonly rewriteCapable: boolean;
}): "external" | "structurally-verified" | "broken" | "unknown" {
  if (input.targetKind === "external") return "external";
  if (input.resolved) return "structurally-verified";

  // A computed destination was never followable. Only a concrete literal can be
  // shown to lead nowhere.
  if (input.targetKind !== "local") return "unknown";

  // `/${step}/confirm` canonicalizes to `/:step/confirm`, which is shaped like a
  // local path and is not one: the segment is decided at run time. Judging it by
  // the canonical form alone reported every computed destination as a broken
  // link — a defect in the application invented out of a limit of the analysis,
  // which is the exact inversion this classification exists to prevent.
  if (input.rawTarget.includes("${") || input.rawTarget.includes("`")) return "unknown";

  return input.rewriteCapable ? "unknown" : "broken";
}

/** Components whose `href` prop is a route transition. */
const HREF_COMPONENTS = /^(?:a|Link|NextLink|RouterLink|Anchor)$/;
/** Router-library components whose `to` prop is a route transition. */
const TO_COMPONENTS = /^(?:Link|NavLink|Navigate|Redirect)$/;
/** Components whose transition happens without the user choosing it. */
const REDIRECT_COMPONENTS = /^(?:Navigate|Redirect)$/;

/** Receivers whose `.push`/`.replace` is a navigation, not an array append. */
const ROUTER_RECEIVER = /^(?:router|Router|history|navigation|nav|useRouter\(\))$/;
/** Bare navigation functions (`useNavigate()` result, next/navigation). */
const NAVIGATE_FUNCTION = /^(?:navigate|push|redirectTo)$/;
const REDIRECT_FUNCTION = /^(?:redirect|permanentRedirect)$/;

function canonicalLocalPath(value: string): string {
  const withoutQuery = value.split("?")[0].split("#")[0];
  const collapsed = withoutQuery.replace(/\/+/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/$/, "") : collapsed;
}

/** `/orders/${id}` -> `/orders/:id`; `${base}/x` stays dynamic. */
function canonicalTemplate(value: string): string {
  return canonicalLocalPath(
    value.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, ":$1").replace(/\$\{[^}]*\}/g, ":param"),
  );
}

function classifyTarget(raw: string, fromTemplate: boolean): {
  targetKind: NavigationTargetKind;
  target: string | null;
  reason: string;
} {
  const value = raw.trim();
  if (value.length === 0) {
    return {
      targetKind: "non-navigational",
      target: null,
      reason: "Navigation target is empty, so it declares no transition.",
    };
  }
  if (/^(?:#|mailto:|tel:|sms:|javascript:|data:)/i.test(value)) {
    return {
      targetKind: "non-navigational",
      target: null,
      reason: `Target ${value.split(":")[0]} is not a route transition.`,
    };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    return {
      targetKind: "external",
      target: null,
      reason: "Absolute URL leaves the application, so no local route is claimed.",
    };
  }
  if (value.startsWith("/")) {
    const canonical = fromTemplate ? canonicalTemplate(value) : canonicalLocalPath(value);
    if (canonical.includes(":param")) {
      return {
        targetKind: "local",
        target: canonical,
        reason: `Target path was normalized to ${canonical}; one segment is an unnamed expression.`,
      };
    }
    return {
      targetKind: "local",
      target: canonical,
      reason: fromTemplate
        ? `Template target was normalized to the canonical path ${canonical}.`
        : `Literal target path ${canonical}.`,
    };
  }
  return {
    targetKind: "dynamic",
    target: null,
    reason: "Navigation target is relative or computed, so no canonical route can be proven.",
  };
}

/** The literal or template text of an expression, when it has one. */
function targetTextOf(expression: Expression | undefined): { text: string; template: boolean } | null {
  if (!expression) {
    return null;
  }
  if (Node.isStringLiteral(expression) || Node.isNoSubstitutionTemplateLiteral(expression)) {
    return { text: expression.getLiteralText(), template: false };
  }
  if (Node.isTemplateExpression(expression)) {
    // `getText()` keeps the `${…}` holes the canonicalizer needs.
    return { text: expression.getText().replace(/^`|`$/g, ""), template: true };
  }
  // `new URL("/x", request.url)` — the first argument is the path.
  if (Node.isNewExpression(expression) && expression.getExpression().getText() === "URL") {
    const [first] = expression.getArguments();
    if (first && Node.isExpression(first)) {
      return targetTextOf(first);
    }
  }
  if (Node.isAsExpression(expression) || Node.isParenthesizedExpression(expression)) {
    return targetTextOf(expression.getExpression());
  }
  return null;
}

function signalFor(input: {
  kind: NavigationKind;
  trigger: NavigationTrigger;
  node: Node;
  sourceFile: TsSourceFile;
  raw: string;
  template: boolean;
  detail: string;
}): NavigationSignal {
  const classified = classifyTarget(input.raw, input.template);
  const location = input.sourceFile.getLineAndColumnAtPos(input.node.getStart());
  return {
    kind: input.kind,
    trigger: input.trigger,
    targetKind: classified.targetKind,
    rawTarget: input.raw,
    target: classified.target,
    node: input.node,
    line: location.line,
    column: location.column,
    reason: `${input.detail} ${classified.reason}`,
  };
}

/** A dynamic-target signal, recorded so the hop is never silently dropped. */
function dynamicSignal(input: {
  kind: NavigationKind;
  trigger: NavigationTrigger;
  node: Node;
  sourceFile: TsSourceFile;
  expressionText: string;
  detail: string;
}): NavigationSignal {
  const location = input.sourceFile.getLineAndColumnAtPos(input.node.getStart());
  return {
    kind: input.kind,
    trigger: input.trigger,
    targetKind: "dynamic",
    rawTarget: input.expressionText.slice(0, 160),
    target: null,
    node: input.node,
    line: location.line,
    column: location.column,
    reason: `${input.detail} The target is computed at runtime, so no destination route is claimed.`,
  };
}

/** Reads a JSX attribute's value expression, unwrapping `{…}`. */
function jsxAttributeExpression(attribute: Node): Expression | undefined {
  if (!Node.isJsxAttribute(attribute)) {
    return undefined;
  }
  const initializer = attribute.getInitializer();
  if (!initializer) {
    return undefined;
  }
  if (Node.isJsxExpression(initializer)) {
    return initializer.getExpression();
  }
  if (Node.isExpression(initializer)) {
    return initializer;
  }
  return undefined;
}

function tagNameOf(element: Node): string {
  if (Node.isJsxOpeningElement(element) || Node.isJsxSelfClosingElement(element)) {
    return element.getTagNameNode().getText();
  }
  return "";
}

/**
 * Every navigation signal in one parsed source file, in source order.
 *
 * `form action` is intentionally absent: a form is its own graph node, so the
 * React extractor owns that edge and already emits it.
 */
export function extractNavigationSignals(sourceFile: TsSourceFile): NavigationSignal[] {
  const signals: NavigationSignal[] = [];

  const jsxElements: Node[] = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
  ];

  for (const element of jsxElements) {
    const tagName = tagNameOf(element);
    const wantsHref = HREF_COMPONENTS.test(tagName);
    const wantsTo = TO_COMPONENTS.test(tagName);
    if (!wantsHref && !wantsTo) {
      continue;
    }
    if (!Node.isJsxOpeningElement(element) && !Node.isJsxSelfClosingElement(element)) {
      continue;
    }
    const attribute =
      (wantsHref ? element.getAttribute("href") : undefined) ??
      (wantsTo ? element.getAttribute("to") : undefined);
    if (!attribute || !Node.isJsxAttribute(attribute)) {
      continue;
    }
    const kind: NavigationKind = REDIRECT_COMPONENTS.test(tagName) ? "redirect" : "link";
    const trigger: NavigationTrigger = tagName === "a" ? "anchor" : "link-component";
    const detail = `<${tagName}> declares a ${kind === "redirect" ? "redirect" : "navigation"} target.`;
    const expression = jsxAttributeExpression(attribute);
    const initializer = attribute.getInitializer();

    if (initializer && Node.isStringLiteral(initializer)) {
      signals.push(
        signalFor({
          kind,
          trigger,
          node: attribute,
          sourceFile,
          raw: initializer.getLiteralText(),
          template: false,
          detail,
        }),
      );
      continue;
    }
    const text = targetTextOf(expression);
    if (text) {
      signals.push(
        signalFor({
          kind,
          trigger,
          node: attribute,
          sourceFile,
          raw: text.text,
          template: text.template,
          detail,
        }),
      );
      continue;
    }
    if (expression) {
      signals.push(
        dynamicSignal({
          kind,
          trigger,
          node: attribute,
          sourceFile,
          expressionText: expression.getText(),
          detail,
        }),
      );
    }
  }

  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const [firstArgument] = call.getArguments();
    const argumentExpression =
      firstArgument && Node.isExpression(firstArgument) ? firstArgument : undefined;

    let kind: NavigationKind | null = null;
    let trigger: NavigationTrigger | null = null;
    let detail = "";

    if (Node.isPropertyAccessExpression(callee)) {
      const receiver = callee.getExpression().getText();
      const method = callee.getName();
      const receiverBase = receiver.replace(/^this\./, "");

      if (ROUTER_RECEIVER.test(receiverBase) && /^(?:push|replace|prefetch)$/.test(method)) {
        kind = method === "replace" ? "redirect" : "link";
        trigger = "router-call";
        detail = `${receiver}.${method}() navigates imperatively.`;
      } else if (/^(?:NextResponse|Response)$/.test(receiverBase) && method === "redirect") {
        kind = "redirect";
        trigger = "response-redirect";
        detail = `${receiverBase}.redirect() returns a redirect response.`;
      } else if (/^(?:res|response|reply)$/.test(receiverBase) && method === "redirect") {
        kind = "redirect";
        trigger = "response-redirect";
        detail = `${receiverBase}.redirect() sends a redirect response.`;
      } else if (
        /(?:^|\.)location$/.test(receiverBase) &&
        /^(?:assign|replace)$/.test(method)
      ) {
        kind = "redirect";
        trigger = "location-assignment";
        detail = `location.${method}() navigates the whole document.`;
      }
    } else if (Node.isIdentifier(callee)) {
      const name = callee.getText();
      if (REDIRECT_FUNCTION.test(name)) {
        kind = "redirect";
        trigger = "redirect-call";
        detail = `${name}() redirects before rendering.`;
      } else if (NAVIGATE_FUNCTION.test(name) && argumentExpression) {
        // `push(x)` is only navigation when the argument looks like a path;
        // `push(item)` on an array must not be mistaken for a route hop.
        const text = targetTextOf(argumentExpression);
        if (text && (text.text.startsWith("/") || /^[a-z]+:\/\//i.test(text.text))) {
          kind = "link";
          trigger = "router-call";
          detail = `${name}() navigates imperatively.`;
        }
      }
    }

    if (!kind || !trigger) {
      continue;
    }
    const text = targetTextOf(argumentExpression);
    if (text) {
      signals.push(
        signalFor({ kind, trigger, node: call, sourceFile, raw: text.text, template: text.template, detail }),
      );
      continue;
    }
    if (argumentExpression) {
      signals.push(
        dynamicSignal({
          kind,
          trigger,
          node: call,
          sourceFile,
          expressionText: argumentExpression.getText(),
          detail,
        }),
      );
    }
  }

  for (const assignment of sourceFile.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (assignment.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) {
      continue;
    }
    const left = assignment.getLeft().getText();
    if (!/(?:^|\.)location(?:\.href)?$/.test(left)) {
      continue;
    }
    const right = assignment.getRight();
    const text = targetTextOf(right);
    const detail = `Assigning ${left} navigates the whole document.`;
    signals.push(
      text
        ? signalFor({
            kind: "redirect",
            trigger: "location-assignment",
            node: assignment,
            sourceFile,
            raw: text.text,
            template: text.template,
            detail,
          })
        : dynamicSignal({
            kind: "redirect",
            trigger: "location-assignment",
            node: assignment,
            sourceFile,
            expressionText: right.getText(),
            detail,
          }),
    );
  }

  return signals.sort((a, b) => a.node.getStart() - b.node.getStart());
}

/**
 * Parses a standalone file body and reads its navigation signals. Used for route
 * handlers and server actions, which the React extractor does not parse.
 */
export function extractNavigationSignalsFromContent(content: string): NavigationSignal[] {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true, jsx: 1, skipLibCheck: true },
  });
  const sourceFile = project.createSourceFile("manifest-navigation-source.tsx", content, {
    overwrite: true,
  });
  return extractNavigationSignals(sourceFile);
}
