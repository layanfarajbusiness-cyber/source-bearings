export async function generateReply(messages: unknown[]) {
  return openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages,
  });
}
