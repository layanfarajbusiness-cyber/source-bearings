"use server";

export async function summarizeNotes(notes: string) {
  return openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: notes }],
  });
}
