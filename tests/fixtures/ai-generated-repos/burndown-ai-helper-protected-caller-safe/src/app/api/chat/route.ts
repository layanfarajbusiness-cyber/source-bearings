import { generateReply } from "../../../lib/ai";

export async function POST(request: Request) {
  await checkUserRateLimit(request);
  const body = await request.json();
  const completion = await generateReply(body.messages);

  return Response.json(completion);
}
