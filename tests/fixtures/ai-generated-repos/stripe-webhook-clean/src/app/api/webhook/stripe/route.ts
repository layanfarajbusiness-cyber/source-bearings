import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get("stripe-signature");

  if (!signature) {
    return Response.json({ error: "Missing signature" }, { status: 400 });
  }

  const event = stripe.webhooks.constructEvent(
    rawBody,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET!,
  );

  const processedEvent = await findProcessedEvent(event.id);
  if (processedEvent) {
    return Response.json({ received: true, duplicate: true });
  }

  await handleStripeEvent(event);

  return Response.json({ received: true });
}
