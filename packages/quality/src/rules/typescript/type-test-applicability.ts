type TypeTestFileInput = {
  filePath?: string;
  source?: string;
  content?: string;
};

const TYPE_TEST_PATH_RE =
  /(^|\/)(test-d|type-tests?|types?\/__tests__|__type-tests__)(\/|$)|(\.|-)test-d\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const EXPECT_TYPE_RE =
  /\b(expectType|expectAssignable|expectNotAssignable|expectError|expectDeprecated|expectNotDeprecated)\s*</;

const TYPE_TEST_SUPPRESSION_RE = new RegExp(
  ["@ts-expect" + "-error", "@ts" + "-ignore", "@ts" + "-nocheck"].join("|"),
);

export function isTypeTestLikeFile(input: TypeTestFileInput = {}): boolean {
  const filePath = normalizePath(String(input.filePath ?? ""));
  const source = String(input.source ?? input.content ?? "");

  return (
    TYPE_TEST_PATH_RE.test(filePath) ||
    (DECLARATION_FILE_RE.test(filePath) && /(^|\/)source\//i.test(filePath)) ||
    EXPECT_TYPE_RE.test(source) ||
    (TYPE_TEST_SUPPRESSION_RE.test(source) && TYPE_TEST_PATH_RE.test(filePath))
  );
}

export function shouldDowngradeTypeTestFinding(input: TypeTestFileInput = {}): boolean {
  return isTypeTestLikeFile(input);
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/");
}
