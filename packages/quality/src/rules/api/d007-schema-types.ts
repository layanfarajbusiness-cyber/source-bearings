export type BoundaryFunction = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

export type SchemaSignal = {
  line: number;
  kind:
    | "zod"
    | "yup"
    | "joi"
    | "valibot"
    | "arktype"
    | "schema-object"
    | "safe-parse"
    | "parse";
  evidence: string;
};
