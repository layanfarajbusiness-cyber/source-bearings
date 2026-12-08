import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { webhookSignatureV2Detector } from "@procli/audit/patterns/webhook-signature-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  path?: string;
  roles?: FileRole[];
  content: string;
};

const DEFAULT_PATH = "src/app/api/stripe/webhook/route.ts";

function makeFile(fixture: Fixture): ClassifiedFile {
  const path = fixture.path ?? DEFAULT_PATH;
  const fileName = path.split("/").at(-1) ?? "route.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content: fixture.content,
    extension: fileName.includes(".") ? `.${fileName.split(".").at(-1)}` : ".ts",
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function route(body: string): string {
  return `
    export async function POST(request: Request) {
      ${body}
    }
  `;
}

function expressRoute(body: string): string {
  return `
    import express from "express";
    const app = express();
    const router = express.Router();

    ${body}
  `;
}

function verifiedStripeRoute(body: string): string {
  return route(`
    const rawBody = await request.text();
    const signature = request.headers.get("stripe-signature");
    const event = stripe.webhooks.constructEvent(
      rawBody,
      signature!,
      process.env.STRIPE_WEBHOOK_SECRET!,
    );
    const processedEvent = await findProcessedEvent(event.id);
    if (processedEvent) {
      return new Response(null, { status: 204 });
    }
    ${body}
    return Response.json({ received: true });
  `);
}

const positiveFixtures: Fixture[] = [
  {
    name: "Stripe webhook parses request.json() and updates billing without constructEvent",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.data.object.customer);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Stripe webhook uses constructEvent after DB write",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      const parsed = JSON.parse(rawBody);
      await db.webhookEvents.create({ data: { providerEventId: parsed.id } });
      const event = stripe.webhooks.constructEvent(
        rawBody,
        signature!,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
      return Response.json({ received: true, event: event.id });
    `),
  },
  {
    name: "Stripe webhook uses request.json() body in constructEvent instead of raw body",
    content: route(`
      const body = await request.json();
      const signature = request.headers.get("stripe-signature");
      const event = stripe.webhooks.constructEvent(
        body,
        signature!,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
      await updateSubscription(event.data.object.customer);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Stripe webhook reads Stripe-Signature but never verifies",
    content: route(`
      const signature = request.headers.get("stripe-signature");
      const body = await request.json();
      await updateSubscription(body.data.object.customer ?? signature);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Stripe constructEvent result ignored",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      stripe.webhooks.constructEvent(
        rawBody,
        signature!,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
      const event = JSON.parse(rawBody);
      await updateSubscription(event.data.object.customer);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Stripe verification catch continues processing",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      try {
        stripe.webhooks.constructEvent(
          rawBody,
          signature!,
          process.env.STRIPE_WEBHOOK_SECRET!,
        );
      } catch (error) {
        console.warn(error);
      }
      const event = JSON.parse(rawBody);
      await updateSubscription(event.data.object.customer);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Express Stripe route uses express.json before webhook verification",
    path: "src/server/stripe-webhook.ts",
    content: expressRoute(`
      app.use(express.json());
      router.post("/api/stripe/webhook", async (req, res) => {
        const signature = req.headers["stripe-signature"];
        const event = stripe.webhooks.constructEvent(
          req.body,
          signature,
          process.env.STRIPE_WEBHOOK_SECRET!,
        );
        await updateSubscription(event.data.object.customer);
        res.json({ received: true });
      });
    `),
  },
  {
    name: "GitHub webhook updates repo/installations without X-Hub-Signature-256 verification",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await syncInstallation(body.installation.id);
      return Response.json({ received: true });
    `),
  },
  {
    name: "GitHub webhook uses SHA1 X-Hub-Signature only",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-hub-signature");
      const digest = createHmac("sha1", process.env.GITHUB_WEBHOOK_SECRET!)
        .update(rawBody)
        .digest("hex");
      if (!signature?.startsWith("sha1=")) {
        return new Response("bad", { status: 401 });
      }
      await syncRepository(JSON.parse(rawBody).repository.id);
      return Response.json({ received: true, digest });
    `),
  },
  {
    name: "GitHub HMAC uses string comparison",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-hub-signature-256");
      const digest = createHmac("sha256", process.env.GITHUB_WEBHOOK_SECRET!)
        .update(rawBody)
        .digest("hex");
      if (digest === signature) {
        await syncRepository(JSON.parse(rawBody).repository.id);
      }
      return Response.json({ received: true });
    `),
  },
  {
    name: "GitHub signature computed but result ignored",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-hub-signature-256");
      const valid = await verifyGithubSignature(rawBody, signature);
      await syncRepository(JSON.parse(rawBody).repository.id ?? valid);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Svix webhook parses JSON before verify and then mutates users",
    path: "src/app/api/svix/webhook/route.ts",
    content: route(`
      const body = await request.json();
      const webhook = new Webhook(process.env.SVIX_WEBHOOK_SECRET!);
      webhook.verify(JSON.stringify(body), {
        "svix-id": request.headers.get("svix-id")!,
        "svix-timestamp": request.headers.get("svix-timestamp")!,
        "svix-signature": request.headers.get("svix-signature")!,
      });
      await updateUser(body.data.userId);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Svix headers read but Webhook.verify not called",
    path: "src/app/api/clerk/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("svix-signature");
      await updateUser(JSON.parse(rawBody).data.id ?? signature);
      return Response.json({ received: true });
    `),
  },
  {
    name: "Slack events route missing X-Slack-Signature verification",
    path: "src/app/api/slack/events/route.ts",
    content: route(`
      const body = await request.json();
      await queue.add("slack-event", body.event);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Slack route verifies signature but no timestamp freshness",
    path: "src/app/api/slack/events/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-slack-signature");
      const ok = await verifySlackSignature(
        rawBody,
        signature,
        process.env.SLACK_SIGNING_SECRET!,
      );
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      await queue.add("slack-event", JSON.parse(rawBody));
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Twilio webhook missing X-Twilio-Signature validation",
    path: "src/app/api/twilio/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await db.messages.create({ data: { from: body.From } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "SendGrid event webhook missing signature validation",
    path: "src/app/api/sendgrid/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await sendgrid.messages.create({ events: body });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Mailgun webhook missing token/signature validation",
    path: "src/app/api/mailgun/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await db.emailEvents.create({ data: { messageId: body["Message-Id"] } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Shopify webhook missing HMAC validation",
    path: "src/app/api/shopify/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await db.orders.update({ where: { id: body.id }, data: { paid: true } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "PayPal webhook missing transmission signature verification",
    path: "src/app/api/paypal/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await markPaymentSucceeded(body.resource.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Discord interaction missing Ed25519 signature verification",
    path: "src/app/api/discord/interactions/route.ts",
    content: route(`
      const body = await request.json();
      await updateIssue(body.data.custom_id);
      return Response.json({ type: 1 });
    `),
  },
  {
    name: "Generic webhook route writes DB with no signature/HMAC",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Generic webhook route creates job with no signature/HMAC",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await queue.add("provider-event", body);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook validates only event.type",
    content: route(`
      const body = await request.json();
      if (body.type !== "checkout.session.completed") {
        return Response.json({ ignored: true });
      }
      await updateSubscription(body.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook validates only user-agent",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const userAgent = request.headers.get("user-agent");
      const body = await request.json();
      if (!userAgent?.includes("GitHub-Hookshot")) {
        return new Response("bad", { status: 401 });
      }
      await syncRepository(body.repository.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook validates only origin/referer",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const origin = request.headers.get("origin") ?? request.headers.get("referer");
      const body = await request.json();
      if (!origin) {
        return new Response("bad", { status: 401 });
      }
      await db.providerEvents.create({ data: { source: origin, payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook validates IP allowlist only",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const ip = request.headers.get("x-forwarded-for");
      const body = await request.json();
      if (!allowedProviderIp(ip)) {
        return new Response("bad", { status: 401 });
      }
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook validates shared secret query param only",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const url = new URL(request.url);
      const secret = url.searchParams.get("secret");
      const body = await request.json();
      if (secret !== process.env.WEBHOOK_SHARED_SECRET) {
        return new Response("bad", { status: 401 });
      }
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook validates body.secret only",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      if (body.secret !== process.env.WEBHOOK_SHARED_SECRET) {
        return new Response("bad", { status: 401 });
      }
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook uses API key header only for Stripe provider event",
    content: route(`
      const apiKey = request.headers.get("x-api-key");
      const body = await request.json();
      if (apiKey !== process.env.PROVIDER_API_KEY) {
        return new Response("bad", { status: 401 });
      }
      await updateSubscription(body.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook uses requireAuth only",
    content: route(`
      await requireAuth();
      const body = await request.json();
      await updateSubscription(body.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook uses CORS, CSRF, and rate limit only",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      await rateLimit(request);
      await csrf(request);
      const body = await request.json();
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Zod validates webhook payload only",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      const parsed = webhookSchema.parse(body);
      await db.providerEvents.create({ data: { payload: parsed } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Signature verification imported but unused",
    content: `
      import { verifyWebhookSignature } from "@/lib/webhooks";
      ${route(`
        const body = await request.json();
        await updateSubscription(body.data.object.customer);
        return Response.json({ ok: true });
      `)}
    `,
  },
  {
    name: "Verification result computed but ignored",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      const valid = await verifyWebhookSignature(rawBody, signature);
      const event = JSON.parse(rawBody);
      await updateSubscription(event.data.object.customer ?? valid);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Async verification missing await",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      verifyWebhookSignature(rawBody, signature);
      const event = JSON.parse(rawBody);
      await updateSubscription(event.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verification after queue job creation",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await queue.add("provider-event", body);
      await verifyWebhookSignature(JSON.stringify(body), request.headers.get("x-webhook-signature"));
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verification after provider API call",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const body = await request.json();
      await fetch("/internal/provider-sync", { method: "POST", body: JSON.stringify(body) });
      await verifyWebhookSignature(JSON.stringify(body), request.headers.get("x-webhook-signature"));
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verification after cache invalidation",
    path: "src/app/api/vercel/webhook/route.ts",
    content: route(`
      const body = await request.json();
      revalidateTag(body.projectId);
      await verifyWebhookSignature(JSON.stringify(body), request.headers.get("x-webhook-signature"));
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verification after billing update",
    content: route(`
      const body = await request.json();
      await updateBilling(body.data.object.customer);
      await verifyWebhookSignature(JSON.stringify(body), request.headers.get("stripe-signature"));
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verification after user/account update",
    path: "src/app/api/clerk/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await updateUser(body.data.id);
      await verifyWebhookSignature(JSON.stringify(body), request.headers.get("svix-signature"));
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook catch unauthorized and continues",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      try {
        await verifyWebhookSignature(rawBody, signature);
      } catch (error) {
        console.warn("bad webhook", error);
      }
      const event = JSON.parse(rawBody);
      await updateSubscription(event.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Provider event ID dedupe exists but no signature verification",
    content: route(`
      const body = await request.json();
      const processedEvent = await findProcessedEvent(body.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await updateSubscription(body.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verified signature but duplicate payment side effect lacks idempotency",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      const event = stripe.webhooks.constructEvent(
        rawBody,
        signature!,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
      await updateSubscription(event.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Middleware matcher misses webhook route",
    path: "src/app/api/stripe/webhook/route.ts",
    content: route(`
      const middlewareCoverage = "matcher miss api/nonwebhook";
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      await updateSubscription(JSON.parse(rawBody).data.object.customer ?? signature ?? middlewareCoverage);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook secret hardcoded literal in handler",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      const event = stripe.webhooks.constructEvent(
        rawBody,
        signature!,
        "whsec_abcdefghijklmnop",
      );
      await updateSubscription(event.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook secret in NEXT_PUBLIC env prefix",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("stripe-signature");
      const event = stripe.webhooks.constructEvent(
        rawBody,
        signature!,
        process.env.NEXT_PUBLIC_STRIPE_WEBHOOK_SECRET!,
      );
      await updateSubscription(event.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook returns full payload to caller and processes without verification",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.data.object.customer);
      return Response.json({ received: true, body });
    `),
  },
  {
    name: "GitHub app installation webhook triggers repository sync without signature",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await syncInstallation(body.installation.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Stripe Connect webhook updates connected account state without signature",
    path: "src/app/api/stripe/connect/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await updateConnectedAccount(body.account);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Supabase webhook updates records without verifying secret/signature",
    path: "src/app/api/supabase/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await db.records.update({ where: { id: body.record.id }, data: body.record });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Vercel webhook deploys or invalidates cache without verification",
    path: "src/app/api/vercel/webhook/route.ts",
    content: route(`
      const body = await request.json();
      triggerDeploy(body.projectId);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Linear webhook updates project issue state without signature",
    path: "src/app/api/linear/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await updateProjectIssue(body.data.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Email provider inbound webhook creates ticket without signature",
    path: "src/app/api/mailgun/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await db.tickets.create({ data: { subject: body.subject } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook writes to storage/delete file without signature",
    path: "src/app/api/webhooks/storage/route.ts",
    content: route(`
      const body = await request.json();
      await storage.delete(body.key);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook triggers scan/export/report job without signature",
    path: "src/app/api/webhooks/scan/route.ts",
    content: route(`
      const body = await request.json();
      await createScan(body.repositoryId);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook uses raw provider object IDs to mutate before authenticity check",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const body = await request.json();
      await updateCustomer(body.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook processes provider callback with request-controlled event payload",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const body = await request.json();
      await processProviderCallback(body);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook verification helper called with wrong secret variable or missing header",
    content: route(`
      const rawBody = await request.text();
      const event = stripe.webhooks.constructEvent(
        rawBody,
        undefinedSignature,
        process.env.WRONG_WEBHOOK_SECRET!,
      );
      await updateSubscription(event.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook verification exists but failure does not return or throw",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-webhook-signature");
      const ok = await verifyWebhookSignature(rawBody, signature);
      if (!ok) {
        console.warn("bad webhook");
      }
      await db.providerEvents.create({ data: { payload: JSON.parse(rawBody) } });
      return Response.json({ ok: true });
    `),
  },
];

const negativeFixtures: Fixture[] = [
  {
    name: "Stripe constructEvent with raw body before processing",
    content: verifiedStripeRoute(`
      await updateSubscription(event.data.object.customer);
    `),
  },
  {
    name: "Stripe route uses raw text/body and Stripe-Signature before DB update",
    content: verifiedStripeRoute(`
      await db.subscriptions.update({
        where: { customerId: event.data.object.customer },
        data: { active: true },
      });
    `),
  },
  {
    name: "GitHub Webhooks.verify before repo update",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-hub-signature-256");
      const ok = await webhooks.verify(rawBody, signature);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.deliveryId);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await syncRepository(event.repository.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "GitHub HMAC SHA-256 with timingSafeEqual before processing",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const rawPayload = await request.text();
      const signature = request.headers.get("x-hub-signature-256");
      const digest = createHmac("sha256", process.env.GITHUB_WEBHOOK_SECRET!)
        .update(rawPayload)
        .digest();
      const ok = timingSafeEqual(Buffer.from(signature!.replace("sha256=", ""), "hex"), digest);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawPayload);
      const processedEvent = await findProcessedEvent(event.deliveryId);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await syncRepository(event.repository.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Svix Webhook.verify with svix headers and raw body before mutation",
    path: "src/app/api/svix/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const headers = {
        "svix-id": request.headers.get("svix-id")!,
        "svix-timestamp": request.headers.get("svix-timestamp")!,
        "svix-signature": request.headers.get("svix-signature")!,
      };
      const event = new Webhook(process.env.SVIX_WEBHOOK_SECRET!).verify(rawBody, headers);
      const processedEvent = await findProcessedEvent(headers["svix-id"]);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await updateUser(event.data.userId);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Clerk webhook verified through Svix before user update",
    path: "src/app/api/clerk/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const event = await verifyClerkWebhook(rawBody, {
        "svix-id": request.headers.get("svix-id")!,
        "svix-timestamp": request.headers.get("svix-timestamp")!,
        "svix-signature": request.headers.get("svix-signature")!,
      });
      const processedEvent = await findProcessedEvent(event.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await updateUser(event.data.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Slack signature plus timestamp verification before event handling",
    path: "src/app/api/slack/events/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-slack-signature");
      const timestamp = request.headers.get("x-slack-request-timestamp");
      const ok = await verifySlackSignature(
        rawBody,
        signature,
        timestamp,
        process.env.SLACK_SIGNING_SECRET!,
      );
      if (!ok || !isFreshSlackTimestamp(timestamp, Date.now())) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.event_id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await queue.add("slack-event", event);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Twilio validateRequest before processing",
    path: "src/app/api/twilio/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-twilio-signature");
      const ok = validateRequest(process.env.TWILIO_AUTH_TOKEN!, signature, request.url, rawBody);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.MessageSid);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await db.messages.create({ data: { from: event.From } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "SendGrid signature verification before processing",
    path: "src/app/api/sendgrid/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("X-Twilio-Email-Event-Webhook-Signature");
      const timestamp = request.headers.get("X-Twilio-Email-Event-Webhook-Timestamp");
      const ok = verifySendGridSignature(rawBody, signature, timestamp);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.sg_event_id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await sendgrid.messages.create({ events: event });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Mailgun signature verification before processing",
    path: "src/app/api/mailgun/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-signature");
      const timestamp = request.headers.get("timestamp");
      const ok = verifyMailgunSignature(rawBody, signature, timestamp);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await db.emailEvents.create({ data: { messageId: event.id } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Shopify HMAC verification before processing",
    path: "src/app/api/shopify/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("X-Shopify-Hmac-Sha256");
      const ok = verifyShopifyHmac(rawBody, signature);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await db.orders.update({ where: { id: event.id }, data: { paid: true } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "PayPal verifyWebhookSignature before mutation",
    path: "src/app/api/paypal/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("PayPal-Transmission-Sig");
      const ok = await verifyPaypalWebhookSignature(rawBody, signature);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await markPaymentSucceeded(event.resource.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Discord interaction signature verification before handling",
    path: "src/app/api/discord/interactions/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("X-Signature-Ed25519");
      const timestamp = request.headers.get("X-Signature-Timestamp");
      const ok = verifyDiscordSignature(rawBody, signature, timestamp);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await updateIssue(event.data.custom_id);
      return Response.json({ type: 1 });
    `),
  },
  {
    name: "Generic internal webhook HMAC over raw body with timing-safe compare",
    path: "src/app/api/webhooks/internal/route.ts",
    content: route(`
      const rawPayload = await request.text();
      const signature = request.headers.get("x-webhook-signature");
      const digest = createHmac("sha256", process.env.INTERNAL_WEBHOOK_SECRET!)
        .update(rawPayload)
        .digest();
      const ok = timingSafeEqual(Buffer.from(signature!, "hex"), digest);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawPayload);
      const processedEvent = await findProcessedEvent(event.id);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      await db.providerEvents.create({ data: { payload: event } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Internal callback protected by mTLS/server-signed JWT/API key before processing",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const service = await verifyMtlsClient(request);
      const eventId = request.headers.get("x-event-id");
      const body = await request.json();
      if (!service || !eventId) {
        return new Response("bad", { status: 401 });
      }
      await db.providerEvents.create({ data: { eventId, payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook only returns 204 and performs no side effect",
    path: "src/app/api/stripe/webhook/route.ts",
    content: route(`
      const body = await request.json();
      console.info("received", body.type);
      return new Response(null, { status: 204 });
    `),
  },
  {
    name: "Webhook utility implementation only",
    path: "src/lib/webhooks/stripe.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function verifyStripeSignature(rawBody: string, signature: string) {
        return stripe.webhooks.constructEvent(
          rawBody,
          signature,
          process.env.STRIPE_WEBHOOK_SECRET!,
        );
      }
    `,
  },
  {
    name: "Docs contain vulnerable webhook example",
    path: "docs/webhooks/stripe.md",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Tests contain webhook fixture",
    path: "tests/fixtures/stripe-webhook.test.ts",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Generated example webhook under safe path",
    path: "src/generated/webhooks/stripe.ts",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Local Stripe CLI test fixture under safe path",
    path: "local-fixtures/stripe/webhook-route.ts",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verified webhook maps provider customer ID to org before mutation",
    content: verifiedStripeRoute(`
      const org = await findOrgByStripeCustomer(event.data.object.customer);
      await db.subscriptions.update({
        where: { orgId: org.id },
        data: { active: true },
      });
    `),
  },
  {
    name: "Verified webhook dedupes event ID before side effect",
    content: verifiedStripeRoute(`
      await updateSubscription(event.data.object.customer);
    `),
  },
  {
    name: "Verified webhook queues job after verification and dedupe",
    content: verifiedStripeRoute(`
      await queue.add("billing-sync", { eventId: event.id });
    `),
  },
  {
    name: "Verified webhook handles retry idempotently",
    content: verifiedStripeRoute(`
      await markPaymentSucceeded(event.data.object.payment_intent);
    `),
  },
  {
    name: "Provider event parsed only after successful verification",
    content: verifiedStripeRoute(`
      const parsed = JSON.parse(rawBody);
      await db.webhookEvents.create({ data: { providerEventId: parsed.id } });
    `),
  },
  {
    name: "User-authenticated OAuth callback without provider webhook processing",
    path: "src/app/api/oauth/callback/route.ts",
    content: route(`
      const code = new URL(request.url).searchParams.get("code");
      await exchangeOauthCode(code);
      return Response.redirect("/settings/integrations");
    `),
  },
  {
    name: "Generic POST route with DB write is not a webhook",
    path: "src/app/api/contact/route.ts",
    content: route(`
      const body = await request.json();
      await db.messages.create({ data: { email: body.email } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook route only logs receipt without side effect",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      console.info("provider webhook received", body.type);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verified route with provider event and no duplicate side effect",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-webhook-signature");
      const ok = await verifyWebhookSignature(rawBody, signature);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      return Response.json({ id: event.id });
    `),
  },
  {
    name: "Authenticated callback route is not a provider webhook",
    path: "src/app/api/callback/route.ts",
    content: route(`
      await requireAuth();
      const body = await request.json();
      await updateUser(body.profile);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Verified provider maps external ID before mutation and dedupes",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const rawBody = await request.text();
      const signature = request.headers.get("x-hub-signature-256");
      const ok = await verifyGithubSignature(rawBody, signature);
      if (!ok) {
        return new Response("bad", { status: 401 });
      }
      const event = JSON.parse(rawBody);
      const processedEvent = await findProcessedEvent(event.deliveryId);
      if (processedEvent) {
        return new Response(null, { status: 204 });
      }
      const repo = await mapInstallationToRepository(event.installation.id);
      await syncRepository(repo.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Webhook helper service without reachable request source",
    path: "src/services/webhook-dispatcher.ts",
    roles: [FileRole.SERVICE],
    content: `
      export async function dispatchWebhookEvent(event: ProviderEvent) {
        return event.type;
      }
    `,
  },
  {
    name: "Safe static fixture path is excluded",
    path: "fixtures/webhooks/stripe-route.ts",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Migration seed webhook example is excluded",
    path: "migrations/001_seed_webhook.ts",
    content: route(`
      const body = await request.json();
      await updateSubscription(body.customer);
      return Response.json({ ok: true });
    `),
  },
];

const manualReviewFixtures: Fixture[] = [
  {
    name: "Custom webhook verifier helper unresolved before billing update",
    content: route(`
      const body = await request.json();
      await customVerifyWebhook(request);
      await updateSubscription(body.data.object.customer);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Gateway may verify webhook but config is unavailable",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await gatewayVerifiedWebhook(request);
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Shared webhook verifier wrapper unresolved",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await sharedWebhookVerifier(request);
      await queue.add("provider-event", body);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Proxy verified webhook signal cannot be proven locally",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const body = await request.json();
      await proxyVerifiedWebhook(request);
      await processProviderCallback(body);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Maybe verifier helper before storage action requires manual review",
    path: "src/app/api/webhooks/storage/route.ts",
    content: route(`
      const body = await request.json();
      await maybeVerifyWebhook(request);
      await storage.delete(body.key);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Custom compare signature helper unresolved",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await customCompareSignature(request);
      await syncRepository(body.repository.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Platform webhook adapter may verify but order is unclear",
    path: "src/app/api/vercel/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await platformWebhookAdapter(request);
      triggerDeploy(body.projectId);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Internal webhook policy helper unresolved",
    path: "src/app/api/provider/callback/route.ts",
    content: route(`
      const body = await request.json();
      await internalWebhookPolicy(request);
      await fetch("/internal/provider-sync", { method: "POST", body: JSON.stringify(body) });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Provider webhook helper unresolved",
    path: "src/app/api/paypal/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await verifyProviderWebhook(request);
      await markPaymentSucceeded(body.resource.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Dedupe helper unclear and signature verification unresolved",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await maybeDedupeWebhook(body.id);
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Timestamp freshness helper unclear",
    path: "src/app/api/slack/events/route.ts",
    content: route(`
      const body = await request.json();
      await maybeTimestampFresh(request);
      await queue.add("slack-event", body);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Unknown webhook auth helper unresolved",
    path: "src/app/api/webhooks/route.ts",
    content: route(`
      const body = await request.json();
      await unknownWebhookAuth(request);
      await db.providerEvents.create({ data: { payload: body } });
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Custom internal webhook auth helper before account update",
    path: "src/app/api/clerk/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await maybeVerifyWebhook(request);
      await updateUser(body.data.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Gateway verified payment route still needs manual review",
    path: "src/app/api/payment/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await gatewayVerifiedWebhook(request);
      await processPayment(body.paymentId);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "Unresolved helper before repository workflow",
    path: "src/app/api/github/webhook/route.ts",
    content: route(`
      const body = await request.json();
      await sharedWebhookVerifier(request);
      await startWorkflow(body.repository.id);
      return Response.json({ ok: true });
    `),
  },
];

describe("P09-V2 webhook signature verification detector", () => {
  it("defines the Pack 021 corpus size", () => {
    expect(positiveFixtures).toHaveLength(60);
    expect(negativeFixtures).toHaveLength(35);
    expect(manualReviewFixtures).toHaveLength(15);
  });

  for (const fixture of positiveFixtures) {
    it(`reports: ${fixture.name}`, () => {
      const findings = webhookSignatureV2Detector.detect(makeFile(fixture));

      expect(findings, fixture.name).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P09-V2",
      });
      expect(findings[0]?.confidence).not.toBe("low");
    });
  }

  for (const fixture of negativeFixtures) {
    it(`stays quiet: ${fixture.name}`, () => {
      expect(webhookSignatureV2Detector.detect(makeFile(fixture))).toEqual([]);
    });
  }

  for (const fixture of manualReviewFixtures) {
    it(`manual review: ${fixture.name}`, () => {
      const findings = webhookSignatureV2Detector.detect(makeFile(fixture));

      expect(findings, fixture.name).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P09-V2",
        severity: "info",
        confidence: "low",
      });
    });
  }

  it("includes the required Pack 021 evidence fields", () => {
    const findings = webhookSignatureV2Detector.detect(
      makeFile(positiveFixtures[0]!),
    );
    const evidence = findings[0]?.evidence ?? "";

    for (const field of [
      "ruleId: SEC-WEBHOOK-SIGNATURE-VERIFY-001",
      "title: Webhook processes provider event without signature verification",
      "surface:",
      "surfaceType:",
      "provider:",
      "webhookSignal:",
      "sideEffect:",
      "missingControl:",
      "problem:",
      "evidence:",
      "severity:",
      "confidence:",
      "file:",
      "line:",
      "recommendation:",
    ]) {
      expect(evidence).toContain(field);
    }
  });

  it("does not leak raw webhook secret or signature values in evidence", () => {
    const findings = webhookSignatureV2Detector.detect(
      makeFile({
        name: "sensitive values",
        content: route(`
          const rawBody = await request.text();
          const signature = request.headers.get("stripe-signature") ?? "sig_live_sensitive_value";
          const event = stripe.webhooks.constructEvent(
            rawBody,
            signature,
            "whsec_abcdefghijklmnop",
          );
          await updateSubscription(event.data.object.customer);
          return Response.json({ ok: true });
        `),
      }),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain("whsec_abcdefghijklmnop");
    expect(findings[0]?.evidence).not.toContain("sig_live_sensitive_value");
  });

  it("registers P09 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P09-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P09-V2");
  });
});
