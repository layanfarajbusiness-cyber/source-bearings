export async function POST(req: Request) {
  const body = await req.text();
  const signature = req.headers.get("stripe-signature");

  const event = stripe.webhooks.constructEvent(
    body,
    signature!,
    process.env.STRIPE_WEBHOOK_SECRET!,
  );

  const processedEvent = await findProcessedEvent(event.id);
  if (processedEvent) {
    return Response.json({ received: true, duplicate: true });
  }

  await processStripeEvent(event);

  return Response.json({ received: true });
}
