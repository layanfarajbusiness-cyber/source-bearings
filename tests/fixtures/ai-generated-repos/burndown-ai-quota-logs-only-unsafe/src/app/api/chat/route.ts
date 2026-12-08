export async function POST(request: Request) {
  const body = await request.json();
  recordQuotaMetric(body.userId);

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: body.messages,
  });

  return Response.json(completion);
}
