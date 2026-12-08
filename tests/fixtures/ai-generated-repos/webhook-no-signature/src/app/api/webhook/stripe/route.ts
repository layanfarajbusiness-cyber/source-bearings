export async function POST(req: Request) {
  const event = await req.json();

  if (event.type === "checkout.session.completed") {
    await activateSubscription(event.data.object.customer);
  }

  return Response.json({ ok: true });
}
