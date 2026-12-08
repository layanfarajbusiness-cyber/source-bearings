const orderColumns = {
  newest: "created_at",
  email: "email",
} as const;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sort = url.searchParams.get("sort") ?? "newest";
  const column = orderColumns[sort as keyof typeof orderColumns] ?? "created_at";

  const rows = await prisma.$queryRawUnsafe(
    "SELECT * FROM users ORDER BY " + column,
  );

  return Response.json(rows);
}
