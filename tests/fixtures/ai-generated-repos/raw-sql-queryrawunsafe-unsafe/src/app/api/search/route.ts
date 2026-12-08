export async function GET(req: Request) {
  const url = new URL(req.url);
  const email = url.searchParams.get("email");
  const sql = "SELECT * FROM users WHERE email = '" + email + "'";

  const rows = await prisma.$queryRawUnsafe(sql);

  return Response.json(rows);
}
