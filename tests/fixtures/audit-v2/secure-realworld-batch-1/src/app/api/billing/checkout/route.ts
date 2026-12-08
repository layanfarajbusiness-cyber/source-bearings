import { requireUser } from "../../../../lib/auth/session";
import { requireRateLimit } from "../../../../lib/security/rate-limit";

export async function POST() {
  const user = await requireUser();
  await requireRateLimit(`checkout:${user.id}`);

  const subscription = await prisma.subscription.findFirst({
    where: { userId: user.id },
  });

  if (subscription?.status === "active") {
    return Response.json({ error: "Already subscribed" }, { status: 400 });
  }

  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      customer: user.id,
      line_items: [{ price: process.env.STRIPE_PRICE_ID!, quantity: 1 }],
    },
    {
      idempotencyKey: `checkout:${user.id}`,
    },
  );

  return Response.json({ url: session.url });
}
