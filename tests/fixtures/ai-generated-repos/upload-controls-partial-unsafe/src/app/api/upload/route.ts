export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");

  if (!String(file.name).endsWith(".png")) {
    return Response.json({ error: "Bad extension" }, { status: 400 });
  }

  await storage.put("uploads/" + file.name, file);

  return Response.json({ ok: true });
}
