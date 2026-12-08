import { openai } from "@ai-sdk/openai";
import { streamText } from "ai";
import { z } from "zod";

const bodySchema = z.object({
  prompt: z.string().min(1).max(2000),
});

async function checkIpRateLimit(req: Request) {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  if (!ip) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  return null;
}

export async function POST(req: Request) {
  const blocked = await checkIpRateLimit(req);
  if (blocked) return blocked;

  const input = bodySchema.parse(await req.json());
  const result = await streamText({
    model: openai("gpt-4o-mini"),
    prompt: input.prompt,
  });

  return result.toDataStreamResponse();
}
