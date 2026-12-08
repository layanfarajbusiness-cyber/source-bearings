"use server";

import { openai } from "@ai-sdk/openai";
import { generateText } from "ai";

export async function generateTitleFromMessage(message: string) {
  const result = await generateText({
    model: openai("gpt-4o-mini"),
    prompt: `Create a short title for: ${message}`,
  });

  return result.text;
}
