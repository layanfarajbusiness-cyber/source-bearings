export async function POST(req: Request) {
  const body = await req.json();

  await processStripeEvent(body);

  return Response.json({ received: true });
}
