export type RawInputSignal = {
  line: number;
  column: number;
  kind:
    | "request-json"
    | "request-form-data"
    | "search-params"
    | "route-params"
    | "headers"
    | "cookies"
    | "body"
    | "unknown";
  variableName?: string;
  statement: string;
  evidence: string;
};
