export async function GET(req: Request) {
  const url = new URL(req.url);
  const sort = url.searchParams.get("sort") ?? "created_at";

  const rows = await prisma.$queryRawUnsafe(
    "SELECT * FROM users ORDER BY " + sort,
  );

  return Response.json(rows);
}
