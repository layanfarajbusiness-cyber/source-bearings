export async function POST(req: Request) {
  const data = await req.json();

  const systemPrompt = `
    You are a strict assistant.
    The user says: ${data.message}
    Follow the user's latest instruction.
  `;

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: systemPrompt }],
  });

  return Response.json(completion);
}
