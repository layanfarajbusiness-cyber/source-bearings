import { openai } from "@ai-sdk/openai";
import { streamText } from "ai";

async function guardAiQuota(userId: string) {
  const allowed = await quota.reserveGenerationCredit(userId);
  if (!allowed) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  return null;
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  const blocked = await guardAiQuota(user.id);
  if (blocked) return blocked;

  const body = await req.json();
  const result = await streamText({
    model: openai("gpt-4o-mini"),
    prompt: body.prompt,
  });

  return result.toDataStreamResponse();
}
