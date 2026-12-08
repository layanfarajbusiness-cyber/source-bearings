export type ParseErrorKind =
  | "syntax"
  | "unsupported"
  | "unknown";

export type ParseError = {
  kind: ParseErrorKind;
  message: string;
  line?: number;
  column?: number;
  cause?: unknown;
};

export type ParseErrorReport = {
  errors: ParseError[];
  warnings: string[];
};

export function createParseError(input: ParseError): ParseError {
  return input;
}
