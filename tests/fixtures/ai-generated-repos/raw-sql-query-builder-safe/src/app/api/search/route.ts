export async function GET(req: Request) {
  const user = await requireUser(req);
  const url = new URL(req.url);
  const email = url.searchParams.get("email");

  const { data } = await supabase
    .from("users")
    .select("id,email")
    .eq("owner_id", user.id)
    .eq("email", email);

  return Response.json(data);
}
