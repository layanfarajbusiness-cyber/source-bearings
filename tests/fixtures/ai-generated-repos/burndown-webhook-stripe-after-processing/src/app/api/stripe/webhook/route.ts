export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");
  const parsed = JSON.parse(rawBody);

  await activateAccount(parsed.data.object.customer);

  const event = stripe.webhooks.constructEvent(
    rawBody,
    signature!,
    process.env.STRIPE_WEBHOOK_SECRET!,
  );

  return Response.json({ received: true, id: event.id });
}
