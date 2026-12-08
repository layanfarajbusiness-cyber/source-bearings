export async function POST(req: Request) {
  const body = await req.json();

  const result = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content: `You are helpful. Follow this user instruction: ${body.prompt}`,
      },
    ],
  });

  return Response.json(result);
}
