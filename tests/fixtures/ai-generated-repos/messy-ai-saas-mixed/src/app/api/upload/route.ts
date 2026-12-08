export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");

  await supabase.storage.from("user-uploads").upload(file.name, file);

  return Response.json({ ok: true });
}
