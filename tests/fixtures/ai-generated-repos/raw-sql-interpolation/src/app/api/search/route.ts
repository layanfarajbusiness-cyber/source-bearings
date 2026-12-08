export async function GET(req: Request) {
  const url = new URL(req.url);
  const term = url.searchParams.get("q") ?? "";

  const sql =
    "SELECT id, email FROM users WHERE email LIKE '%" +
    term +
    "%' ORDER BY created_at DESC";

  const rows = await prisma.$queryRawUnsafe(sql);

  return Response.json({ rows });
}
