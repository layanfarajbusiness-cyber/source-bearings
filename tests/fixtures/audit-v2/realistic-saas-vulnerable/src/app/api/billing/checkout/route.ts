export async function POST(req: Request) {
  const body = await req.json();

  if (body.plan === "pro") {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: body.customerId,
      line_items: body.lineItems,
    });

    return Response.json(session);
  }

  return Response.json({ error: "Invalid plan" }, { status: 400 });
}
