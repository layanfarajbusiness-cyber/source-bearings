export async function GET(request: Request) {
  const url = new URL(request.url);
  const term = url.searchParams.get("q") ?? "";
  const sql = `SELECT id, email FROM users WHERE email LIKE '%${term}%'`;

  const rows = await prisma.$queryRawUnsafe(sql);

  return Response.json({ rows });
}
