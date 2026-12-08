export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");

  const result = await supabase.storage
    .from("uploads")
    .upload(file.name, file);

  return Response.json(result);
}
