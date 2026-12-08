import { openai } from "@ai-sdk/openai";
import { streamText } from "ai";

export async function POST(req: Request) {
  const user = await requireUser(req);
  await checkUserRateLimit(user.id);
  await consumeQuota(user.id, "chat");

  const body = await req.json();
  const result = await streamText({
    model: openai("gpt-4o-mini"),
    prompt: body.prompt,
  });

  return result.toDataStreamResponse();
}
