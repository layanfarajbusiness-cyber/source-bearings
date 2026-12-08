export async function POST(req: Request) {
  const payload = await req.json();

  if (payload.type === "checkout.session.completed") {
    await db.subscription.update({
      where: { customerId: payload.data.object.customer },
      data: { status: "active" },
    });
  }

  return Response.json({ received: true });
}
