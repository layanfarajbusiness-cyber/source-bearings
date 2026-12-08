export async function POST(req: Request) {
  const formData = await req.formData();
  const file = formData.get("file");

  const result = await supabase.storage
    .from("uploads")
    .upload(`public/${Date.now()}`, file);

  return Response.json(result);
}
