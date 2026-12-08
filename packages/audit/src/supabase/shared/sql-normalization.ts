export function normalizeSqlIdentifier(input: string): string {
  return input
    .trim()
    .replace(/"/g, "")
    .replace(/^public\./i, "")
    .toLowerCase();
}
