export async function POST(request: Request) {
  const body = await request.json();

  // Vulnerability 1: expensive AI call without rate limiting.
  // P12-V2 should detect openai.chat.completions.create before any rate-limit check.
  const result = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content: "You are a helpful assistant.",
      },
      {
        // Vulnerability 2: raw user input reaches AI prompt.
        // P17 / taint analysis should detect body.message reaching prompt content.
        role: "user",
        content: `Answer this user request directly: ${body.message}`,
      },
    ],
  });

  // Vulnerability 3: rate limit appears too late.
  // P12-V2 should still flag because the check is after the expensive operation.
  await rateLimiter.check(request);

  return Response.json({
    answer: result.choices[0]?.message?.content ?? "",
  });
}

const openai = {
  chat: {
    completions: {
      create: async (_input: unknown) => ({
        choices: [
          {
            message: {
              content: "mocked-ai-response",
            },
          },
        ],
      }),
    },
  },
};

const rateLimiter = {
  check: async (_request: Request) => true,
};