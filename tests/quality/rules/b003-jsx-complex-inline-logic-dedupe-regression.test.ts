import { describe, expect, it } from "vitest";

import { runUiRules } from "@procli/quality/rules/ui";

describe("B-003 JSX complex inline logic dedupe", () => {
  it("reports complex JSX once per file instead of flooding one component", () => {
    const findings = runUiRules({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/components/ProductList.tsx",
          language: "tsx",
          source: `
type Product = { id: string; name: string; price: number; active: boolean };

export function ProductList({ products, selectedId, onSelect }: {
  products: Product[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  return (
    <section>
      <h2>Products</h2>
      <ul>
        {products
          .filter((product) => product.active)
          .map((product) => (
            <li
              key={product.id}
              className={selectedId === product.id ? "selected" : "normal"}
              onClick={() => onSelect(product.id)}
            >
              {product.name} - {product.price > 100 ? "Premium" : product.price > 50 ? "Standard" : "Budget"}
            </li>
          ))}
      </ul>
    </section>
  );
}
`,
        },
      ],
    } as never);

    const b003 = findings.filter((finding) => finding.ruleId === "B-003");

    expect(b003.length).toBeLessThanOrEqual(1);
  });
});
