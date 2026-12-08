import { openai } from "@ai-sdk/openai";
import { streamText } from "ai";

async function withQuotaLogger<T>(run: () => Promise<T>): Promise<T> {
  console.info("quota check will be added later");
  return run();
}

export async function POST(req: Request) {
  return withQuotaLogger(async () => {
    const body = await req.json();
    const result = await streamText({
      model: openai("gpt-4o-mini"),
      prompt: body.prompt,
    });

    return result.toDataStreamResponse();
  });
}
