export async function POST(request: Request) {
  const body = await request.json();

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: body.messages,
  });

  await checkRateLimit(request);

  return Response.json(completion);
}
