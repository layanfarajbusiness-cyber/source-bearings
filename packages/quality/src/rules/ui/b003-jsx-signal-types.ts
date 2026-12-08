export type ComplexJsxSignal = {
  line: number;
  column: number;
  kind:
    | "nested-ternary-in-jsx"
    | "multiple-conditions-in-jsx"
    | "inline-map-with-logic"
    | "inline-filter-map-chain"
    | "inline-iife-in-jsx"
    | "large-jsx-expression"
    | "mixed-render-decision"
    | "unknown";
  expression: string;
  statement: string;
  evidence: string;
  metrics: {
    ternaryCount: number;
    logicalOperatorCount: number;
    mapCount: number;
    filterCount: number;
    expressionLength: number;
  };
};
