import { describe, expect, it } from "vitest";
import { parseStylesheets, classNamesInSelector } from "@procli/analysis/workspace/extract/stylesheets";
import {
  classTokens,
  cssModuleMembers,
  inlineStyleDeclarations,
  resolveStylesheetPath,
  templateDeclarations,
} from "@procli/analysis/workspace/extract/styles";
import { extractNavigationSignalsFromContent } from "@procli/analysis/workspace/extract/navigation";
import { scan } from "./fixtures";

function rulesOf(content: string, path = "src/app.css") {
  return parseStylesheets({ scan: scan({}), files: [{ path, content }] }).rules;
}

describe("stylesheet reader", () => {
  it("reads a rule with its selector range and declarations", () => {
    const [rule] = rulesOf(`.card {\n  color: red;\n  padding: 4px;\n}\n`);
    expect(rule.selector).toBe(".card");
    expect(rule.classNames).toEqual(["card"]);
    expect(rule.declarations).toEqual([
      { property: "color", value: "red" },
      { property: "padding", value: "4px" },
    ]);
    // The range starts on the selector, so a jump-to-CSS click lands there.
    expect(rule.provenance.startLine).toBe(1);
    expect(rule.provenance.endLine).toBe(4);
  });

  it("keeps declarations written before and after a nested block on one rule", () => {
    const rules = rulesOf(
      `.card {\n  color: red;\n  &:hover { color: blue; }\n  padding: 8px;\n}\n`,
      "src/app.scss",
    );
    const card = rules.find((rule) => rule.selector === ".card");
    expect(card?.declarations).toEqual([
      { property: "color", value: "red" },
      { property: "padding", value: "8px" },
    ]);
    const hover = rules.find((rule) => rule.selector === ".card:hover");
    expect(hover?.declarations).toEqual([{ property: "color", value: "blue" }]);
    expect(hover?.dialect).toBe("scss");
  });

  it("resolves nested selectors without an ampersand against the parent", () => {
    const rules = rulesOf(`.card {\n  .title { font-weight: 700; }\n}\n`, "src/app.scss");
    expect(rules.map((rule) => rule.selector)).toContain(".card .title");
  });

  it("records the at-rule context a rule sits under", () => {
    const rules = rulesOf(
      `@media (max-width: 600px) {\n  .card { display: block; }\n}\n`,
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].selector).toBe(".card");
    expect(rules[0].atRules).toEqual(["@media (max-width: 600px)"]);
  });

  it("ignores comments without shifting line numbers", () => {
    const rules = rulesOf(`/* leading\n   comment */\n.card { color: red; }\n`);
    expect(rules[0].provenance.startLine).toBe(3);
  });

  it("does not mistake a url's slashes for a line comment", () => {
    const rules = rulesOf(`.hero { background: url("https://cdn.example.com/a.png"); }`);
    expect(rules[0].declarations[0].value).toContain("https://cdn.example.com/a.png");
  });

  it("splits a selector list and keeps every class in it", () => {
    const rules = rulesOf(`.a, .b > .c { color: red; }`);
    expect(rules[0].classNames).toEqual(["a", "b", "c"]);
  });

  it("marks module stylesheets and indexes their classes per file", () => {
    const parsed = parseStylesheets({
      scan: scan({}),
      files: [
        { path: "a/one.module.css", content: `.card { color: red; }` },
        { path: "b/two.module.css", content: `.card { color: blue; }` },
      ],
    });
    expect(parsed.stylesheets.every((sheet) => sheet.cssModule)).toBe(true);
    // Two modules that both define `.card` stay separate, so a component's
    // `styles.card` resolves only against its own module.
    expect(parsed.rulesByFileAndClassName.get("a/one.module.css")?.get("card")).toHaveLength(1);
    expect(parsed.rulesByFileAndClassName.get("b/two.module.css")?.get("card")).toHaveLength(1);
    expect(parsed.rulesByClassName.get("card")).toHaveLength(2);
  });

  it("survives an unbalanced block rather than throwing", () => {
    expect(() => rulesOf(`.card { color: red;`)).not.toThrow();
  });

  it("extracts class names from a selector", () => {
    expect(classNamesInSelector(`.a:hover .b[data-x="1"] > .c`)).toEqual(["a", "b", "c"]);
  });
});

describe("style application", () => {
  it("splits a class attribute into deduped tokens", () => {
    expect(classTokens("  btn   btn primary ")).toEqual(["btn", "primary"]);
  });

  it("finds css-module members in dotted and bracket form", () => {
    const members = cssModuleMembers("`${styles.card} ${styles[\"wide\"]}`", new Set(["styles"]));
    expect(members.map((member) => member.member).sort()).toEqual(["card", "wide"]);
  });

  it("converts inline style properties to their CSS spelling", () => {
    expect(inlineStyleDeclarations(`{ paddingTop: 8, "--brand": "red" }`)).toEqual([
      { property: "padding-top", value: "8" },
      { property: "--brand", value: "red" },
    ]);
  });

  it("reads declarations out of a styled template", () => {
    expect(templateDeclarations("styled.div`color: red; padding: 4px;`")).toEqual([
      { property: "color", value: "red" },
      { property: "padding", value: "4px" },
    ]);
  });

  it("resolves relative and aliased stylesheet imports, and nothing else", () => {
    const paths = new Set(["app/ui/card.module.css", "styles/base.css"]);
    expect(resolveStylesheetPath("app/ui/card.tsx", "./card.module.css", paths)).toBe(
      "app/ui/card.module.css",
    );
    expect(resolveStylesheetPath("app/page.tsx", "@/styles/base.css", paths)).toBe(
      "styles/base.css",
    );
    // A package stylesheet is outside the repo, and a non-stylesheet is not ours.
    expect(resolveStylesheetPath("app/page.tsx", "normalize.css", paths)).toBeNull();
    expect(resolveStylesheetPath("app/page.tsx", "./card", paths)).toBeNull();
  });
});

describe("navigation signals", () => {
  it("reads a link, a router push, and a redirect", () => {
    const signals = extractNavigationSignalsFromContent(`
import Link from "next/link";
import { redirect } from "next/navigation";
export default function P({ router }) {
  if (!ok) redirect("/login");
  return <>
    <Link href="/orders">Orders</Link>
    <button onClick={() => router.push("/orders/new")}>New</button>
  </>;
}
`);
    const byTarget = new Map(signals.map((signal) => [signal.target, signal]));
    expect(byTarget.get("/orders")?.kind).toBe("link");
    expect(byTarget.get("/orders/new")?.kind).toBe("link");
    expect(byTarget.get("/orders/new")?.trigger).toBe("router-call");
    expect(byTarget.get("/login")?.kind).toBe("redirect");
  });

  it("normalizes a template target to a canonical route pattern", () => {
    const [signal] = extractNavigationSignalsFromContent(
      "const A = () => <a href={`/orders/${id}`}>x</a>;",
    );
    expect(signal.target).toBe("/orders/:id");
    expect(signal.targetKind).toBe("local");
  });

  it("classifies external, fragment, and computed targets honestly", () => {
    const signals = extractNavigationSignalsFromContent(`
const A = () => <>
  <a href="https://example.com">out</a>
  <a href="#top">top</a>
  <a href="mailto:hi@example.com">mail</a>
  <a href={buildUrl(x)}>computed</a>
</>;
`);
    const kinds = signals.map((signal) => signal.targetKind);
    expect(kinds).toContain("external");
    expect(kinds).toContain("non-navigational");
    expect(kinds).toContain("dynamic");
    // Nothing was silently invented for the computed target.
    expect(signals.find((signal) => signal.targetKind === "dynamic")?.target).toBeNull();
  });

  it("reads a redirect response from a route handler", () => {
    const [signal] = extractNavigationSignalsFromContent(`
import { NextResponse } from "next/server";
export function POST(request) {
  return NextResponse.redirect(new URL("/checkout", request.url));
}
`);
    expect(signal.kind).toBe("redirect");
    expect(signal.trigger).toBe("response-redirect");
    expect(signal.target).toBe("/checkout");
  });

  it("does not mistake an array push for navigation", () => {
    const signals = extractNavigationSignalsFromContent(
      `const items = []; items.push("value"); push(item);`,
    );
    expect(signals).toHaveLength(0);
  });

  it("reads a whole-document navigation assignment", () => {
    const [signal] = extractNavigationSignalsFromContent(`window.location.href = "/goodbye";`);
    expect(signal.kind).toBe("redirect");
    expect(signal.trigger).toBe("location-assignment");
    expect(signal.target).toBe("/goodbye");
  });

  it("is order-stable for the same input", () => {
    const content = `const A = () => <><a href="/b">b</a><a href="/a">a</a></>;`;
    expect(
      extractNavigationSignalsFromContent(content).map((signal) => signal.target),
    ).toEqual(["/b", "/a"]);
  });
});
