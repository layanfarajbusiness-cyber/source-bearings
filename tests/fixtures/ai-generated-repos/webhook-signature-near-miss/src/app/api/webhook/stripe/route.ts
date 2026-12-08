import { verifyWebhookSignature } from "@/lib/webhooks";

export async function POST(req: Request) {
  const event = await req.json();

  await handleStripeEvent(event);

  return Response.json({ ok: true });
}
