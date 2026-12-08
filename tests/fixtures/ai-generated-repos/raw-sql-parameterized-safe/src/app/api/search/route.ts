export async function GET(req: Request) {
  await requireUser(req);

  const url = new URL(req.url);
  const email = url.searchParams.get("email");

  const rows = await pool.query(
    "SELECT * FROM users WHERE email = $1",
    [email],
  );

  return Response.json(rows);
}
