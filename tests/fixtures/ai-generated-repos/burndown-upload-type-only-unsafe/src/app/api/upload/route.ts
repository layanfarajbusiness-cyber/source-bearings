const allowedTypes = ["image/png", "image/jpeg"];

export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("file") as File;

  if (!allowedTypes.includes(file.type)) {
    return Response.json({ error: "Bad type" }, { status: 400 });
  }

  const result = await storage.upload(`uploads/${file.name}`, file);
  return Response.json(result);
}
