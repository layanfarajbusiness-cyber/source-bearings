export function verifyDashboardSecret(headerValue: string | string[] | undefined): void {
  const expected = process.env.PROCLI_DASHBOARD_SECRET;

  if (!expected || expected.trim().length === 0) {
    throw new Error("PROCLI_DASHBOARD_SECRET is not configured.");
  }

  const received = Array.isArray(headerValue) ? headerValue[0] : headerValue;

  if (!received || received !== expected) {
    throw new Error("Invalid dashboard secret.");
  }
}
