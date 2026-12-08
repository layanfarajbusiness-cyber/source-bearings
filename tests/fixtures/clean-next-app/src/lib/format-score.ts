export function formatScore(score: number): string {
  const safeScore = Math.max(0, Math.min(100, Math.round(score)));
  return `${safeScore}/100`;
}
