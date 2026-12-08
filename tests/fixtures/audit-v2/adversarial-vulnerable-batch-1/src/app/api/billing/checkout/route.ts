export async function POST(req: Request) {
  const body = await req.json();

  const trustedPlan = body.subscription?.tier;
  const allowed = trustedPlan === "pro" || trustedPlan === "enterprise";

  if (!allowed) {
    return Response.json({ error: "Upgrade required" }, { status: 403 });
  }

  const checkout = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: body.customer,
    line_items: body.items,
  });

  return Response.json({ url: checkout.url });
}
