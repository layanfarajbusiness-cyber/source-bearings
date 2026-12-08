export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q");
  const sql = "SELECT * FROM users WHERE email LIKE '%" + q + "%'";

  const rows = await prisma.$queryRawUnsafe(sql);

  return Response.json(rows);
}
