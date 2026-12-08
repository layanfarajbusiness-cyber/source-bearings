const allowedTypes = ["image/png", "image/jpeg"];
const MAX_UPLOAD_SIZE = 2_000_000;

export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("file") as File;

  if (!allowedTypes.includes(file.type)) {
    return Response.json({ error: "Bad type" }, { status: 400 });
  }

  if (file.size > MAX_UPLOAD_SIZE) {
    return Response.json({ error: "Too large" }, { status: 400 });
  }

  const result = await storage.upload(`uploads/${crypto.randomUUID()}`, file);
  return Response.json(result);
}
