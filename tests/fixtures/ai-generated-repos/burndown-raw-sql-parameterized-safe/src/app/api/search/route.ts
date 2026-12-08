export async function GET(request: Request) {
  const url = new URL(request.url);
  const term = url.searchParams.get("q") ?? "";

  const rows = await prisma.$queryRaw`
    SELECT id, email FROM users WHERE email LIKE ${"%" + term + "%"}
  `;

  return Response.json({ rows });
}
