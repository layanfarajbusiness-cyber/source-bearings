export async function summarizeText(input: string) {
  const openaiApiKey = "sk-syntheticAiFixtureKey1234567890abcdef";

  return fetch("https://api.openai.example/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${openaiApiKey}`,
    },
    body: JSON.stringify({ input }),
  });
}
