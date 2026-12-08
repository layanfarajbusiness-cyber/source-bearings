import { requireUser } from "../../../../lib/auth/session";
import { getDocumentForUser } from "../../../../lib/services/documents";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  const user = await requireUser();

  const document = await getDocumentForUser(params.id, user.id, user.tenantId);

  if (!document) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  return Response.json(document);
}
