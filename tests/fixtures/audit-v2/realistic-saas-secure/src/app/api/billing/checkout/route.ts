import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

const checkoutSchema = z.object({
  priceId: z.string().min(1),
});

export async function POST(req: Request) {
  if (!isSameOriginRequest(req)) {
    return sameOriginRequiredJson();
  }

  const { userId } = auth();

  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const allowed = await checkRateLimit(userId);

  if (!allowed) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }

  const subscription = await getSubscription(userId);

  if (subscription?.status === "active") {
    return Response.json({ error: "Already subscribed" }, { status: 400 });
  }

  const body = await req.json();
  const input = checkoutSchema.parse(body);

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: await getStripeCustomerId(userId),
    line_items: [{ price: input.priceId, quantity: 1 }],
    idempotencyKey: userId,
  });

  return Response.json(session);
}
