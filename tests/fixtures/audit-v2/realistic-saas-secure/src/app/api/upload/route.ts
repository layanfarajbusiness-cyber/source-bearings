import { auth } from "@clerk/nextjs/server";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png"]);
const MAX_FILE_SIZE = 5 * 1024 * 1024;

export async function POST(req: Request) {
  const { userId } = auth();

  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const formData = await req.formData();
  const file = formData.get("file");

  if (!(file instanceof File)) {
    return Response.json({ error: "Missing file" }, { status: 400 });
  }

  if (!ALLOWED_TYPES.has(file.type) || file.size > MAX_FILE_SIZE) {
    return Response.json({ error: "Invalid file" }, { status: 400 });
  }

  const result = await supabase.storage
    .from("uploads")
    .upload(`${userId}/${Date.now()}`, file);

  return Response.json(result);
}
