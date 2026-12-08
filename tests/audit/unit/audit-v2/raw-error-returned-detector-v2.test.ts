import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { rawErrorReturnedV2Detector } from "@procli/audit/patterns/raw-error-returned-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
};

const RULE_ID = "SEC-ERROR-RAW-RETURN-001";

function makeFile(fixture: Fixture): ClassifiedFile {
  const path = fixture.path ?? "src/app/api/projects/route.ts";

  return {
    absolutePath: `/workspace/${path}`,
    path,
    fileName: path.split("/").at(-1) ?? "route.ts",
    content: fixture.content,
    extension: path.endsWith(".tsx") ? ".tsx" : ".ts",
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function nextCatch(response: string): string {
  return `
    import { NextResponse } from "next/server";

    export async function GET(request: Request) {
      try {
        await loadInternalReport(request);

        return NextResponse.json({ ok: true });
      } catch (error) {
        ${response}
      }
    }
  `;
}

function responseCatch(response: string): string {
  return `
    export async function GET(request: Request) {
      try {
        await loadInternalReport(request);

        return Response.json({ ok: true });
      } catch (err) {
        ${response}
      }
    }
  `;
}

function expressCatch(response: string): string {
  return `
    export function register(app) {
      app.get("/api/projects", async (req, res) => {
        try {
          await loadInternalReport(req);
        } catch (err) {
          ${response}
        }
      });
    }
  `;
}

function serviceRoute(response: string): Fixture {
  return {
    name: "",
    path: "src/server/routes/errors.ts",
    roles: [FileRole.SERVICE],
    content: expressCatch(response),
  };
}

function serverAction(response: string): Fixture {
  return {
    name: "",
    path: "src/app/actions.ts",
    roles: [FileRole.SERVER_ACTION],
    content: `
      "use server";

      export async function saveReport() {
        try {
          await writePrivateReport();

          return { ok: true };
        } catch (error) {
          ${response}
        }
      }
    `,
  };
}

const pack012PositiveFixtures: Fixture[] = [
  {
    name: "001 Next.js route returns NextResponse.json({ error })",
    content: nextCatch("return NextResponse.json({ error }, { status: 500 });"),
  },
  {
    name: "002 Next.js route returns NextResponse.json(error)",
    content: nextCatch("return NextResponse.json(error, { status: 500 });"),
  },
  {
    name: "003 Next.js route returns unknown error.message",
    content: nextCatch(
      "return NextResponse.json({ message: error.message }, { status: 500 });",
    ),
  },
  {
    name: "004 Next.js route returns error.stack",
    content: nextCatch(
      "return NextResponse.json({ stack: error.stack }, { status: 500 });",
    ),
  },
  {
    name: "005 Next.js route returns error.cause",
    content: nextCatch(
      "return NextResponse.json({ cause: error.cause }, { status: 500 });",
    ),
  },
  {
    name: "006 Next.js route returns details: error",
    content: nextCatch(
      "return NextResponse.json({ details: error }, { status: 500 });",
    ),
  },
  {
    name: "007 Response.json(err) in catch block",
    content: responseCatch("return Response.json(err, { status: 500 });"),
  },
  {
    name: "008 new Response(error.stack)",
    content: nextCatch("return new Response(error.stack, { status: 500 });"),
  },
  {
    ...serviceRoute("res.status(500).json(err);"),
    name: "009 Express res.status(500).json(err)",
  },
  {
    ...serviceRoute("res.json({ error: err });"),
    name: "010 Express res.json({ error: err })",
  },
  {
    ...serviceRoute("res.send(err.stack);"),
    name: "011 Express res.send(err.stack)",
  },
  {
    name: "012 Fastify reply.send(error)",
    path: "src/server/fastify-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function register(fastify) {
        fastify.get("/api/projects", async (request, reply) => {
          try {
            await loadInternalReport(request);
          } catch (error) {
            reply.send(error);
          }
        });
      }
    `,
  },
  {
    name: "013 Koa ctx.body = error",
    path: "src/server/koa-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function register(koaRouter) {
        koaRouter.get("/api/projects", async (ctx) => {
          try {
            await loadInternalReport(ctx);
          } catch (error) {
            ctx.body = error;
          }
        });
      }
    `,
  },
  {
    name: "014 Hono c.json({ error })",
    path: "src/server/hono-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      const app = new Hono();

      app.get("/api/projects", async (c) => {
        try {
          await loadInternalReport(c);
        } catch (error) {
          return c.json({ error }, 500);
        }
      });
    `,
  },
  {
    name: "015 Nest exception filter serializes raw exception",
    path: "src/server/nest-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      @Catch()
      export class AllExceptionsFilter {
        catch(exception, host) {
          const response = host.switchToHttp().getResponse();

          response.status(500).json(exception);
        }
      }
    `,
  },
  {
    name: "016 GraphQL formatter returns originalError",
    path: "src/server/graphql-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const server = new ApolloServer({
        formatError: (error) => ({
          message: "GraphQL failed",
          originalError: error.originalError,
        }),
      });
    `,
  },
  {
    name: "017 GraphQL formatter returns extensions.exception.stacktrace",
    path: "src/server/graphql-stacktrace.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const server = new ApolloServer({
        formatError: (error) => ({
          extensions: {
            exception: {
              stacktrace: error.extensions.exception.stacktrace,
            },
          },
        }),
      });
    `,
  },
  {
    name: "018 Apollo formatter returns raw error extensions",
    path: "src/server/apollo-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const server = new ApolloServer({
        formatError: (error) => ({
          message: error.message,
          extensions: {
            exception: error.extensions.exception,
          },
        }),
      });
    `,
  },
  {
    name: "019 tRPC error formatter exposes cause",
    path: "src/server/trpc-errors.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const t = initTRPC.create({
        errorFormatter: ({ error, shape }) => ({
          ...shape,
          cause: error.cause,
        }),
      });
    `,
  },
  {
    name: "020 tRPC error formatter exposes stack",
    path: "src/server/trpc-stack.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const t = initTRPC.create({
        errorFormatter: ({ error, shape }) => ({
          ...shape,
          stack: error.stack,
        }),
      });
    `,
  },
  {
    name: "021 TRPCError exposes unknown error.message",
    content: nextCatch(`
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: error.message,
      });
    `),
  },
  {
    name: "022 Prisma error returned with meta/details",
    content: nextCatch(`
      if (error.code === "P2002") {
        return NextResponse.json({ meta: error.meta, details: error.details }, { status: 500 });
      }
    `),
  },
  {
    name: "023 SQL error message returned to client",
    content: nextCatch(
      "return NextResponse.json({ message: error.message, query: error.query }, { status: 500 });",
    ),
  },
  {
    name: "024 Mongoose or Mongo error returned raw",
    content: responseCatch(
      "return Response.json({ database: \"Mongo\", error: err }, { status: 500 });",
    ),
  },
  {
    name: "025 Sequelize or TypeORM error returned raw",
    content: responseCatch(
      "return Response.json({ orm: \"TypeORM\", error: err }, { status: 500 });",
    ),
  },
  {
    name: "026 Stripe provider error object returned raw",
    content: nextCatch(`
      await stripe.customers.create();

      return NextResponse.json({ provider: "Stripe", error }, { status: 500 });
    `),
  },
  {
    name: "027 GitHub provider response/config returned raw",
    content: nextCatch(
      "return NextResponse.json({ response: error.response, config: error.config }, { status: 500 });",
    ),
  },
  {
    name: "028 OpenAI provider error returned raw",
    content: nextCatch(`
      await openai.chat.completions.create({});

      return NextResponse.json({ provider: "OpenAI", error }, { status: 500 });
    `),
  },
  {
    name: "029 Axios error returned with config/headers",
    content: nextCatch(
      "return NextResponse.json({ config: error.config, headers: error.headers }, { status: 500 });",
    ),
  },
  {
    name: "030 Fetch/provider error returned with response/request details",
    content: nextCatch(
      "return NextResponse.json({ response: error.response, request: error.request }, { status: 500 });",
    ),
  },
  {
    name: "031 Error response includes request headers",
    content: `
      export async function POST(request: Request) {
        try {
          await loadInternalReport(request);
        } catch (error) {
          return Response.json({ headers: request.headers, message: error.message }, { status: 500 });
        }
      }
    `,
  },
  {
    name: "032 Error response includes cookies/session",
    content: `
      export async function POST(request) {
        try {
          await loadInternalReport(request);
        } catch (error) {
          return Response.json({ cookies: request.cookies, session: request.session, message: error.message }, { status: 500 });
        }
      }
    `,
  },
  {
    name: "033 Error response includes process.env",
    content: nextCatch(
      "return NextResponse.json({ env: process.env, message: error.message }, { status: 500 });",
    ),
  },
  {
    name: "034 Error response includes full config object",
    content: nextCatch(
      "return NextResponse.json({ debug: config, message: error.message }, { status: 500 });",
    ),
  },
  {
    name: "035 Debug endpoint returns lastError",
    path: "src/app/api/debug/route.ts",
    content: `
      export async function GET() {
        return Response.json({ debug: true, lastError });
      }
    `,
  },
  {
    name: "036 Diagnostics endpoint returns stack trace",
    path: "src/app/api/diagnostics/route.ts",
    content: `
      export async function GET() {
        return Response.json({ diagnostics: true, stack: lastError.stack });
      }
    `,
  },
  {
    name: "037 Status endpoint returns internal error object",
    path: "src/app/api/status/route.ts",
    content: nextCatch(
      "return NextResponse.json({ status: \"down\", error }, { status: 500 });",
    ),
  },
  {
    name: "038 Validation error returns raw input values",
    content: nextCatch(
      "return NextResponse.json({ input: error.input, value: error.value }, { status: 400 });",
    ),
  },
  {
    name: "039 ZodError issues returned raw with paths/input",
    content: nextCatch(
      "return NextResponse.json({ issues: error.issues }, { status: 400 });",
    ),
  },
  {
    name: "040 String(error) returned from unknown internal catch",
    content: nextCatch(
      "return NextResponse.json({ error: String(error) }, { status: 500 });",
    ),
  },
  {
    name: "041 error.toString() returned from unknown internal catch",
    content: nextCatch(
      "return NextResponse.json({ error: error.toString() }, { status: 500 });",
    ),
  },
  {
    name: "042 JSON.stringify(error) returned to client",
    content: nextCatch(
      "return NextResponse.json({ error: JSON.stringify(error) }, { status: 500 });",
    ),
  },
  {
    name: "043 Spread raw error returned",
    content: nextCatch(
      "return NextResponse.json({ ...error }, { status: 500 });",
    ),
  },
  {
    name: "044 Deleting stack still returns raw meta/config",
    content: nextCatch(`
      delete error.stack;

      return NextResponse.json({ meta: error.meta, config: error.config }, { status: 500 });
    `),
  },
  {
    name: "045 Logger call before raw error return",
    content: nextCatch(`
      logger.error(error);

      return NextResponse.json({ error }, { status: 500 });
    `),
  },
  {
    name: "046 Sentry capture before raw error return",
    content: nextCatch(`
      Sentry.captureException(error);

      return NextResponse.json({ message: error.message }, { status: 500 });
    `),
  },
  {
    name: "047 Sanitizer imported but raw error returned",
    content: `
      import { sanitizeError } from "@/lib/errors";

      export async function GET() {
        try {
          await loadInternalReport();
        } catch (error) {
          return NextResponse.json({ error }, { status: 500 });
        }
      }
    `,
  },
  {
    name: "048 Sanitizer result computed but ignored",
    content: nextCatch(`
      const safe = sanitizeError(error);

      return NextResponse.json({ error }, { status: 500 });
    `),
  },
  {
    name: "049 Sanitization after response construction",
    content: nextCatch(`
      const response = NextResponse.json({ error }, { status: 500 });
      sanitizeError(error);

      return response;
    `),
  },
  {
    name: "050 NODE_ENV development check lacks production-safe branch",
    content: nextCatch(`
      if (process.env.NODE_ENV !== "production") {
        return NextResponse.json({ stack: error.stack }, { status: 500 });
      }
    `),
  },
  {
    name: "051 Production branch returns error.stack",
    content: nextCatch(`
      if (process.env.NODE_ENV === "production") {
        return NextResponse.json({ stack: error.stack }, { status: 500 });
      }

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    ...serverAction("return { error };"),
    name: "052 Server action returns raw error object",
  },
  {
    ...serverAction("return { message: error.message };"),
    name: "053 Server action returns unknown error.message",
  },
  {
    ...serverAction("return { message: error.message, code: error.code };"),
    name: "054 Route action returns database exception message",
  },
  {
    name: "055 Webhook returns provider exception details",
    path: "src/app/api/webhooks/stripe/route.ts",
    content: nextCatch(
      "return NextResponse.json({ provider: \"Stripe\", response: error.response, headers: error.headers }, { status: 500 });",
    ),
  },
  {
    name: "056 Error page renders error.stack",
    path: "src/app/error.tsx",
    roles: [FileRole.PAGE],
    content: `
      export default function ErrorPage({ error }: { error: Error }) {
        return <pre>{error.stack}</pre>;
      }
    `,
  },
  {
    name: "057 Error page renders server exception message",
    path: "src/app/dashboard/error.tsx",
    roles: [FileRole.PAGE],
    content: `
      export default function ErrorPage({ error }: { error: Error }) {
        return <div>{error.message}</div>;
      }
    `,
  },
  {
    name: "058 Raw unknown error is cast to Error and returned",
    content: nextCatch(`
      const err = error as Error;

      return NextResponse.json({ message: err.message }, { status: 500 });
    `),
  },
  {
    name: "059 Custom ApiError private debug field is spread",
    content: nextCatch(`
      const apiError = error as ApiError;

      return NextResponse.json({ ...error, debug: apiError.debug }, { status: 500 });
    `),
  },
  {
    name: "060 Public endpoint returns full exception file path and line details",
    path: "src/app/api/public/status/route.ts",
    content: nextCatch(
      "return NextResponse.json({ stack: error.stack, path: error.path, line: error.line }, { status: 500 });",
    ),
  },
];

const pack012NegativeFixtures: Fixture[] = [
  {
    name: "061 console.error(error) then generic response",
    content: nextCatch(`
      console.error(error);

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "062 logger.error(error) then generic response",
    content: nextCatch(`
      logger.error(error);

      return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
    `),
  },
  {
    name: "063 Sentry.captureException(error) then generic response",
    content: nextCatch(`
      Sentry.captureException(error);

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "064 OpenTelemetry records exception then generic response",
    content: nextCatch(`
      span.recordException(error);

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "065 NextResponse.json({ error: \"Internal server error\" })",
    content: nextCatch(
      "return NextResponse.json({ error: \"Internal server error\" }, { status: 500 });",
    ),
  },
  {
    name: "066 NextResponse.json({ code: \"INTERNAL_ERROR\" })",
    content: nextCatch(
      "return NextResponse.json({ code: \"INTERNAL_ERROR\" }, { status: 500 });",
    ),
  },
  {
    name: "067 safeErrorResponse(error) result returned",
    content: nextCatch("return NextResponse.json(safeErrorResponse(error));"),
  },
  {
    name: "068 sanitizeError(error) result returned",
    content: nextCatch("return NextResponse.json(sanitizeError(error));"),
  },
  {
    name: "069 toPublicError(error) result returned",
    content: nextCatch("return NextResponse.json(toPublicError(error));"),
  },
  {
    name: "070 createErrorResponse(error) maps unknown error safely",
    content: nextCatch("return createErrorResponse(error);"),
  },
  {
    name: "071 AppError.publicMessage returned",
    content: nextCatch(
      "return NextResponse.json({ message: error.publicMessage }, { status: 400 });",
    ),
  },
  {
    name: "072 PublicError safeMessage returned",
    content: nextCatch(
      "return NextResponse.json({ message: error.safeMessage }, { status: 400 });",
    ),
  },
  {
    name: "073 Known business error mapped to conflict message",
    content: nextCatch(
      "return NextResponse.json({ error: \"Already exists\" }, { status: 409 });",
    ),
  },
  {
    name: "074 Prisma unique constraint mapped to safe conflict message",
    content: nextCatch(`
      if (error.code === "P2002") {
        return NextResponse.json({ error: "Already exists" }, { status: 409 });
      }

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "075 Database error mapped to generic message",
    content: nextCatch(
      "return NextResponse.json({ error: \"Database unavailable\" }, { status: 503 });",
    ),
  },
  {
    name: "076 Provider error mapped to safe provider-unavailable message",
    content: nextCatch(
      "return NextResponse.json({ error: \"Provider unavailable\" }, { status: 503 });",
    ),
  },
  {
    name: "077 Validation error mapped to safe field messages only",
    content: nextCatch(
      "return NextResponse.json({ fieldErrors: { email: \"Invalid email\" } }, { status: 400 });",
    ),
  },
  {
    name: "078 Zod error formatted to safe issue codes without input",
    content: nextCatch(
      "return NextResponse.json({ fieldErrors: error.flatten().fieldErrors }, { status: 400 });",
    ),
  },
  {
    name: "079 GraphQL formatter strips stack/cause/originalError",
    path: "src/server/graphql-safe.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const server = new ApolloServer({
        formatError: () => ({
          message: "Internal server error",
          extensions: { code: "INTERNAL_SERVER_ERROR" },
        }),
      });
    `,
  },
  {
    name: "080 tRPC formatter strips cause/stack in production",
    path: "src/server/trpc-safe.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const t = initTRPC.create({
        errorFormatter: ({ shape }) => ({
          message: "Internal server error",
          code: shape.code,
        }),
      });
    `,
  },
  {
    name: "081 Global error handler returns generic response",
    content: nextCatch("return publicErrorResponse(error);"),
  },
  {
    name: "082 Production branch safe, development branch returns stack",
    content: nextCatch(`
      if (process.env.NODE_ENV !== "production") {
        return NextResponse.json({ stack: error.stack }, { status: 500 });
      }

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "083 Development-only fixture excluded by safe-file policy",
    path: "examples/dev-error-route.ts",
    roles: [FileRole.API_ROUTE],
    content: nextCatch("return NextResponse.json({ error }, { status: 500 });"),
  },
  {
    name: "084 Docs contain raw error example",
    path: "docs/raw-error-example.md",
    roles: [FileRole.SERVICE],
    content: nextCatch("return NextResponse.json({ error }, { status: 500 });"),
  },
  {
    name: "085 Tests contain vulnerable raw error sample",
    path: "tests/raw-error-example.test.ts",
    roles: [FileRole.API_ROUTE],
    content: nextCatch("return NextResponse.json({ error }, { status: 500 });"),
  },
  {
    name: "086 Fixtures contain error disclosure examples",
    path: "fixtures/raw-error-route.ts",
    roles: [FileRole.API_ROUTE],
    content: nextCatch("return NextResponse.json({ error }, { status: 500 });"),
  },
  {
    name: "087 Generated client has Error type only",
    path: "src/generated/client.ts",
    roles: [FileRole.SERVICE],
    content: "export type ApiError = { message: string; stack?: string };",
  },
  {
    name: "088 Route throws error and relies on framework handler",
    content: `
      export async function GET() {
        throw new Error("boom");
      }
    `,
  },
  {
    name: "089 notFound helper",
    content: nextCatch("return notFound();"),
  },
  {
    name: "090 unauthorized helper",
    content: nextCatch("return unauthorized();"),
  },
  {
    name: "091 forbidden helper",
    content: nextCatch("return forbidden();"),
  },
  {
    name: "092 Route returns 404 with safe message",
    content: nextCatch(
      "return NextResponse.json({ error: \"Not found\" }, { status: 404 });",
    ),
  },
  {
    name: "093 Route returns 401 with safe message",
    content: nextCatch(
      "return NextResponse.json({ error: \"Unauthorized\" }, { status: 401 });",
    ),
  },
  {
    name: "094 Route returns validation error Invalid email only",
    content: nextCatch(
      "return NextResponse.json({ error: \"Invalid email\" }, { status: 400 });",
    ),
  },
  {
    name: "095 Route returns correlation ID only",
    content: nextCatch(`
      const errorId = createErrorId();
      logger.error({ error, errorId });

      return NextResponse.json({ errorId }, { status: 500 });
    `),
  },
  {
    name: "096 problem+json safe title/status/detail only",
    content: nextCatch(`
      return NextResponse.json(
        { type: "about:blank", title: "Invalid request", status: 400, detail: "Invalid request", instance: requestId },
        { status: 400, headers: { "content-type": "application/problem+json" } },
      );
    `),
  },
  {
    name: "097 Health route returns ok false",
    path: "src/app/api/health/route.ts",
    content: `
      export async function GET() {
        return Response.json({ ok: false });
      }
    `,
  },
  {
    name: "098 Status route returns version only",
    path: "src/app/api/status/route.ts",
    content: `
      export async function GET() {
        return Response.json({ ok: true, version: "1.2.3" });
      }
    `,
  },
  {
    name: "099 Client-side error boundary displays generic message",
    path: "src/components/ErrorBoundary.tsx",
    roles: [FileRole.COMPONENT],
    content: `
      export function ErrorBoundary() {
        return <div>Something went wrong</div>;
      }
    `,
  },
  {
    name: "100 Server logs stack but public page shows generic text",
    path: "src/app/page.tsx",
    roles: [FileRole.PAGE],
    content: `
      export default function Page() {
        console.error(new Error("server stack"));

        return <main>Something went wrong</main>;
      }
    `,
  },
  {
    name: "101 Custom error class private fields but response only returns public code",
    content: nextCatch(
      "return NextResponse.json({ code: error.publicCode ?? \"INTERNAL_ERROR\" }, { status: 500 });",
    ),
  },
  {
    name: "102 Raw error variable exists but never reaches response",
    content: nextCatch(`
      const internalError = error;
      logger.error(internalError);

      return NextResponse.json({ ok: false }, { status: 500 });
    `),
  },
  {
    name: "103 error.message used only to select log level",
    content: nextCatch(`
      const level = error.message.includes("timeout") ? "warn" : "error";
      logger[level](error);

      return NextResponse.json({ error: "Request failed" }, { status: 500 });
    `),
  },
  {
    name: "104 Response includes error: true boolean only",
    content: nextCatch(
      "return NextResponse.json({ error: true }, { status: 500 });",
    ),
  },
  {
    name: "105 Route returns safe enum from controlled map",
    content: nextCatch(`
      const code = error instanceof ConflictError ? "CONFLICT" : "INTERNAL_ERROR";
      const publicMessage = PUBLIC_ERROR_MESSAGES[code];

      return NextResponse.json({ code, error: publicMessage }, { status: 500 });
    `),
  },
];

const pack012ManualReviewFixtures: Fixture[] = [
  {
    name: "106 Imported sanitizer helper cannot be resolved",
    content: nextCatch("return NextResponse.json(toClientError(error), { status: 500 });"),
  },
  {
    name: "107 Custom formatError helper behavior unclear",
    content: nextCatch("return NextResponse.json(formatError(error), { status: 500 });"),
  },
  {
    name: "108 Global framework error handler may sanitize but config unavailable",
    content: nextCatch("return NextResponse.json(handleErrorResponse(error), { status: 500 });"),
  },
  {
    name: "109 Custom AppError message public/private boundary unclear",
    content: nextCatch("return NextResponse.json(mapError(error), { status: 400 });"),
  },
  {
    name: "110 Validation formatter may include input values",
    content: nextCatch("return NextResponse.json(buildErrorResponse(error), { status: 400 });"),
  },
  {
    name: "111 Shared package error response helper unavailable",
    content: nextCatch("return NextResponse.json(formatException(error), { status: 500 });"),
  },
  {
    name: "112 NODE_ENV gating exists but production resolution unclear",
    content: nextCatch(`
      if (envFlag("verboseErrors")) {
        return NextResponse.json(formatError(error), { status: 500 });
      }

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "113 Debug endpoint appears internal-only but reachability unclear",
    path: "src/app/api/debug/route.ts",
    content: nextCatch("return NextResponse.json(serializeError(error), { status: 500 });"),
  },
  {
    name: "114 GraphQL plugin behavior unclear",
    path: "src/server/graphql-plugin.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const server = new ApolloServer({
        formatError: (error) => formatError(error),
      });
    `,
  },
  {
    name: "115 tRPC formatter imported from another file unavailable",
    path: "src/server/trpc-imported-formatter.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const t = initTRPC.create({
        errorFormatter: ({ error }) => toClientError(error),
      });
    `,
  },
  {
    name: "116 Framework default error behavior unclear in production",
    content: nextCatch("return NextResponse.json(handleErrorResponse(error), { status: 500 });"),
  },
  {
    name: "117 Error details are returned only under unclear feature flag",
    content: nextCatch(`
      if (flags.verboseErrors) {
        return NextResponse.json(formatError(error), { status: 500 });
      }

      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    `),
  },
  {
    name: "118 Provider error mapping exists but allowed fields unresolved",
    content: nextCatch("return NextResponse.json(mapError(error), { status: 502 });"),
  },
  {
    name: "119 response contains error.details but details source unclear",
    content: nextCatch("return NextResponse.json(buildErrorResponse(error), { status: 500 });"),
  },
  {
    name: "120 Error returned to authenticated admin route but sanitization unclear",
    path: "src/app/api/admin/reports/route.ts",
    content: nextCatch(`
      await requireAdmin();

      return NextResponse.json(formatError(error), { status: 500 });
    `),
  },
];

describe("P13-V2 raw error returned detector", () => {
  it("registers P13 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P13-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P13-V2");
  });

  it("keeps the Pack 012 corpus size explicit", () => {
    expect(pack012PositiveFixtures).toHaveLength(60);
    expect(pack012NegativeFixtures).toHaveLength(45);
    expect(pack012ManualReviewFixtures).toHaveLength(15);
  });

  it.each(pack012PositiveFixtures)("$name", (fixture) => {
    const findings = rawErrorReturnedV2Detector.detect(makeFile(fixture));

    expect(findings, fixture.name).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P13-V2",
    });
    expect(findings[0]?.line, fixture.name).toBeGreaterThan(0);
    expect(findings[0]?.evidence, fixture.name).toContain(`ruleId: ${RULE_ID}`);
    expect(findings[0]?.evidence, fixture.name).toContain("surface:");
    expect(findings[0]?.evidence, fixture.name).toContain("surfaceType:");
    expect(findings[0]?.evidence, fixture.name).toContain("errorSource:");
    expect(findings[0]?.evidence, fixture.name).toContain("sink:");
    expect(findings[0]?.evidence, fixture.name).toContain("exposedDetail:");
    expect(findings[0]?.evidence, fixture.name).toContain(
      "missingControl: safe public error mapping or sanitization",
    );
    expect(findings[0]?.evidence, fixture.name).toContain("problem:");
    expect(findings[0]?.evidence, fixture.name).toContain("recommendation:");
  });

  it.each(pack012NegativeFixtures)("$name", (fixture) => {
    expect(rawErrorReturnedV2Detector.detect(makeFile(fixture))).toEqual([]);
  });

  it.each(pack012ManualReviewFixtures)("$name", (fixture) => {
    const findings = rawErrorReturnedV2Detector.detect(makeFile(fixture));

    expect(findings, fixture.name).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "low_confidence",
      patternId: "P13-V2",
      severity: "info",
      confidence: "low",
    });
    expect(findings[0]?.evidence, fixture.name).toContain(`ruleId: ${RULE_ID}`);
    expect(findings[0]?.evidence, fixture.name).toContain(
      "unresolved error formatter/helper",
    );
  });

  it("points raw error object findings to the shorthand property line", () => {
    const file = makeFile({
      name: "line precision for shorthand",
      content: `
        export async function GET() {
          try {
            return Response.json(await loadPrivateReport());
          } catch (error) {
            return Response.json(
              {
                error,
              },
              {
                status: 500,
              },
            );
          }
        }
      `,
    });

    const findings = rawErrorReturnedV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P13-V2",
      status: "found",
      confidence: "high",
      line: 8,
    });
  });

  it("points DubApiError findings to the raw error.message line", () => {
    const file = makeFile({
      name: "line precision for DubApiError",
      content: `
        export async function POST() {
          try {
            return Response.json(await doWork());
          } catch (error) {
            if (error.code === "P2002") {
              throw new DubApiError({
                code: "conflict",
                message: "Already exists.",
              });
            }

            throw new DubApiError({
              code: "unprocessable_entity",
              message: error.message,
            });
          }
        }
      `,
    });

    const findings = rawErrorReturnedV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P13-V2",
      confidence: "medium",
    });
    expect(findings[0]?.line).toBe(15);
  });

  it("does not confuse unrelated response shorthand with the caught error", () => {
    const file = makeFile({
      name: "safe shorthand response before catch",
      content: `
        export async function GET() {
          try {
            const result = await loadPrivateReport();

            return Response.json({
              result,
            });
          } catch (error) {
            console.error(error);

            return Response.json(
              {
                message: "Internal server error",
              },
              {
                status: 500,
              },
            );
          }
        }
      `,
    });

    expect(rawErrorReturnedV2Detector.detect(file)).toEqual([]);
  });

  it("does not treat a keyword inside a constant message string as a raw detail", () => {
    const file = makeFile({
      name: "constant message containing the word config",
      content: `
        export async function POST() {
          try {
            await writeProcliConfig();
            return Response.json({ ok: true });
          } catch (error) {
            return Response.json(
              { error: "Couldn't write the Procli config. Please retry." },
              { status: 500 },
            );
          }
        }
      `,
    });

    expect(rawErrorReturnedV2Detector.detect(file)).toEqual([]);
  });

  it("still flags a genuinely serialized error config object", () => {
    const file = makeFile({
      name: "serialized error.config",
      content: `
        export async function GET() {
          try {
            return Response.json({ ok: true });
          } catch (error) {
            return Response.json({ config: error.config }, { status: 500 });
          }
        }
      `,
    });

    expect(rawErrorReturnedV2Detector.detect(file).length).toBeGreaterThan(0);
  });

  it("does not become a generic secret scanner for non-error response data", () => {
    const file = makeFile({
      name: "non-error secret-shaped response",
      content: `
        export async function POST() {
          const session = await getServerSession();
          const user = await db.users.findUnique({
            where: { id: session.user.id },
            select: { role: true },
          });

          if (user.role === "admin") {
            return Response.json({ secret: "admin-data" });
          }

          return Response.json({ error: "Forbidden" }, { status: 403 });
        }
      `,
    });

    expect(rawErrorReturnedV2Detector.detect(file)).toEqual([]);
  });
});
