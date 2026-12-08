export async function POST(request: Request) {
  await checkRateLimit(request);
  const body = await request.json();

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: body.messages,
  });

  return Response.json(completion);
}
