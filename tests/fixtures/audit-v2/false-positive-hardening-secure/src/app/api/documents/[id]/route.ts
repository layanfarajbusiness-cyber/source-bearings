import { requireAuth } from "../../../../lib/auth/session";
import { getDocumentForUser } from "../../../../lib/services/documents";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  const user = await requireAuth();
  const document = await getDocumentForUser(params.id, user.id);

  if (!document) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  return Response.json(document);
}
