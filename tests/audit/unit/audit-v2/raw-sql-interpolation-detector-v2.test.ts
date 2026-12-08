import { describe, expect, it } from "vitest";
import { rawSqlInterpolationV2Detector } from "@procli/audit/patterns/raw-sql-interpolation-detector-v2";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

type Fixture = {
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
};

const RULE_ID = "SEC-SQL-RAW-INTERPOLATION-001";

function makeFile(fixture: Fixture): ClassifiedFile {
  const path = fixture.path ?? "src/app/api/search/route.ts";

  return {
    absolutePath: `/workspace/${path}`,
    path,
    fileName: path.split("/").at(-1) ?? "route.ts",
    content: fixture.content,
    extension: ".ts",
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function nextRoute(body: string): string {
  return `
    export async function GET(req: Request, { params }: { params: { id: string } }) {
      const url = new URL(req.url);
      const q = url.searchParams.get("q") ?? "";
      const sort = url.searchParams.get("sort") ?? "created_at";
      const limit = url.searchParams.get("limit") ?? "25";
      ${body}
    }
  `;
}

function bodyRoute(body: string): string {
  return `
    export async function POST(req: Request) {
      const body = await req.json();
      ${body}
    }
  `;
}

function expressRoute(body: string): Fixture {
  return {
    name: "",
    path: "src/server/routes/search.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function register(app) {
        app.get("/api/search", async (req, res) => {
          ${body}
        });
      }
    `,
  };
}

function serverAction(body: string): Fixture {
  return {
    name: "",
    path: "src/app/actions.ts",
    roles: [FileRole.SERVER_ACTION],
    content: `
      "use server";

      export async function searchUsers(formData: FormData) {
        ${body}
      }
    `,
  };
}

const positiveFixtures: Fixture[] = [
  {
    name: "001 Next.js searchParams q reaches prisma.$queryRawUnsafe",
    content: nextRoute(`
      const sql = \`SELECT * FROM users WHERE email LIKE '%\${q}%'\`;
      const rows = await prisma.$queryRawUnsafe(sql);
      return Response.json(rows);
    `),
  },
  {
    name: "002 Next.js params.id concatenated into db.query",
    content: nextRoute(`
      const sql = "SELECT * FROM projects WHERE id = " + params.id;
      const rows = await db.query(sql);
      return Response.json(rows);
    `),
  },
  {
    ...expressRoute(`
      const sql = "SELECT * FROM users WHERE email = '" + req.query.email + "'";
      const rows = await db.query(sql);
      res.json(rows);
    `),
    name: "003 Express req.query.email concatenated into SQL",
  },
  {
    name: "004 Fastify request.body.name template-interpolated into SQL",
    path: "src/server/fastify-search.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function register(fastify) {
        fastify.post("/api/search", async (request, reply) => {
          const sql = \`SELECT * FROM users WHERE name = '\${request.body.name}'\`;
          const rows = await db.query(sql);
          reply.send(rows);
        });
      }
    `,
  },
  {
    name: "005 Koa query param used in LIKE pattern",
    path: "src/server/koa-search.ts",
    roles: [FileRole.SERVICE],
    content: `
      export function register(koaRouter) {
        koaRouter.get("/api/search", async (ctx) => {
          const q = ctx.query.q;
          const rows = await db.query(\`SELECT * FROM users WHERE name LIKE '%\${q}%'\`);
          ctx.body = rows;
        });
      }
    `,
  },
  {
    name: "006 Hono query param used in LIKE pattern",
    path: "src/server/hono-search.ts",
    roles: [FileRole.SERVICE],
    content: `
      const app = new Hono();
      app.get("/api/search", async (c) => {
        const q = c.req.query("q");
        const sql = \`SELECT * FROM users WHERE email ILIKE '%\${q}%'\`;
        return c.json(await db.query(sql));
      });
    `,
  },
  {
    name: "007 GraphQL args.id interpolated into raw query",
    path: "src/server/graphql-search.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const resolvers = {
        Query: {
          user: async (_root, args) => {
            return db.query(\`SELECT * FROM users WHERE id = \${args.id}\`);
          },
        },
      };
    `,
  },
  {
    name: "008 tRPC input.search interpolated into raw query",
    path: "src/server/trpc-search.ts",
    roles: [FileRole.SERVICE],
    content: `
      export const router = t.router({
        search: publicProcedure.input(schema).query(({ input }) => {
          return db.query(\`SELECT * FROM users WHERE email LIKE '%\${input.search}%'\`);
        }),
      });
    `,
  },
  {
    ...serverAction(`
      const email = formData.get("email");
      const rows = await db.query(\`SELECT * FROM users WHERE email = '\${email}'\`);
      return rows;
    `),
    name: "009 Server action formData value interpolated into SQL",
  },
  {
    name: "010 $queryRawUnsafe with user-influenced query variable",
    content: nextRoute(`
      const sql = "SELECT * FROM users WHERE email LIKE '%" + q + "%'";
      const rows = await prisma.$queryRawUnsafe(sql);
      return Response.json(rows);
    `),
  },
  {
    name: "011 $executeRawUnsafe with user input",
    content: nextRoute(`
      await prisma.$executeRawUnsafe(\`DELETE FROM users WHERE id = \${params.id}\`);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "012 $queryRaw called as function with interpolated string",
    content: nextRoute(`
      const rows = await prisma.$queryRaw(\`SELECT * FROM users WHERE email = '\${q}'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "013 Prisma.raw receives req query orderBy",
    content: nextRoute(`
      const orderBy = url.searchParams.get("orderBy") ?? "created_at";
      const raw = Prisma.raw(orderBy);
      const rows = await prisma.$queryRaw\`SELECT * FROM users ORDER BY \${raw}\`;
      return Response.json(rows);
    `),
  },
  {
    name: "014 Prisma.sql with Prisma.raw(user input)",
    content: nextRoute(`
      const raw = Prisma.sql\`ORDER BY \${Prisma.raw(sort)}\`;
      const rows = await prisma.$queryRaw\`SELECT * FROM users \${raw}\`;
      return Response.json(rows);
    `),
  },
  {
    name: "015 postgres.js sql.unsafe with request input",
    content: nextRoute(`
      const rows = await sql.unsafe(\`SELECT * FROM users WHERE email = '\${q}'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "016 node-postgres pool.query concatenates input",
    content: nextRoute(`
      const rows = await pool.query("SELECT * FROM users WHERE email = '" + q + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "017 node-postgres client.query template-interpolates input",
    content: nextRoute(`
      const rows = await client.query(\`SELECT * FROM users WHERE id = \${params.id}\`);
      return Response.json(rows);
    `),
  },
  {
    name: "018 mysql query concatenates input",
    content: nextRoute(`
      const rows = await mysql.query("SELECT * FROM users WHERE email = '" + q + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "019 mysql execute template-interpolates input without bind array",
    content: nextRoute(`
      const rows = await mysql.execute(\`SELECT * FROM users WHERE email = '\${q}'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "020 better-sqlite3 prepare interpolates input",
    content: nextRoute(`
      const stmt = db.prepare(\`SELECT * FROM users WHERE id = \${params.id}\`);
      return Response.json(stmt.get());
    `),
  },
  {
    name: "021 sqlite all concatenates input",
    content: nextRoute(`
      const rows = await sqlite.all("SELECT * FROM users WHERE email = '" + q + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "022 knex.raw with interpolated request value",
    content: nextRoute(`
      const rows = await knex.raw(\`SELECT * FROM users WHERE email = '\${q}'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "023 knex.whereRaw interpolates request value without bindings",
    content: nextRoute(`
      const rows = await knex("users").whereRaw(\`email = '\${q}'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "024 sequelize.query with interpolated sort",
    content: nextRoute(`
      const rows = await sequelize.query(\`SELECT * FROM users ORDER BY \${sort}\`);
      return Response.json(rows);
    `),
  },
  {
    name: "025 TypeORM query with concatenated table",
    content: nextRoute(`
      const table = url.searchParams.get("table") ?? "users";
      const rows = await dataSource.query("SELECT * FROM " + table);
      return Response.json(rows);
    `),
  },
  {
    name: "026 QueryRunner query with interpolated where clause",
    content: nextRoute(`
      const whereClause = url.searchParams.get("where") ?? "1=1";
      const rows = await queryRunner.query("SELECT * FROM users WHERE " + whereClause);
      return Response.json(rows);
    `),
  },
  {
    name: "027 Drizzle sql.raw with request input",
    content: nextRoute(`
      const fragment = sql.raw(sort);
      return Response.json(await db.execute(fragment));
    `),
  },
  {
    name: "028 Kysely sql.raw with user input",
    content: nextRoute(`
      const fragment = sql.raw(url.searchParams.get("column") ?? "email");
      return Response.json(await db.execute(fragment));
    `),
  },
  {
    name: "029 Slonik unsafe with user input",
    content: nextRoute(`
      const rows = await unsafe(\`SELECT * FROM users WHERE email = '\${q}'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "030 raw ORDER BY from query sort",
    content: nextRoute(`
      const rows = await db.query("SELECT * FROM users ORDER BY " + sort);
      return Response.json(rows);
    `),
  },
  {
    name: "031 raw GROUP BY from query group",
    content: nextRoute(`
      const group = url.searchParams.get("group") ?? "role";
      const rows = await db.query("SELECT role, count(*) FROM users GROUP BY " + group);
      return Response.json(rows);
    `),
  },
  {
    name: "032 raw LIMIT from query limit without bounds",
    content: nextRoute(`
      const rows = await db.query("SELECT * FROM users LIMIT " + limit);
      return Response.json(rows);
    `),
  },
  {
    name: "033 raw OFFSET from query offset without bounds",
    content: nextRoute(`
      const offset = url.searchParams.get("offset") ?? "0";
      const rows = await db.query("SELECT * FROM users OFFSET " + offset);
      return Response.json(rows);
    `),
  },
  {
    name: "034 raw table name from request",
    content: nextRoute(`
      const tableName = url.searchParams.get("table") ?? "users";
      const rows = await db.query("SELECT * FROM " + tableName);
      return Response.json(rows);
    `),
  },
  {
    name: "035 raw column name from request",
    content: nextRoute(`
      const columnName = url.searchParams.get("column") ?? "email";
      const rows = await db.query("SELECT " + columnName + " FROM users");
      return Response.json(rows);
    `),
  },
  {
    name: "036 raw schema name from request",
    content: nextRoute(`
      const schemaName = url.searchParams.get("schema") ?? "public";
      const rows = await db.query("SELECT * FROM " + schemaName + ".users");
      return Response.json(rows);
    `),
  },
  {
    name: "037 raw operator from request",
    content: nextRoute(`
      const operator = url.searchParams.get("operator") ?? "=";
      const rows = await db.query("SELECT * FROM users WHERE age " + operator + " 18");
      return Response.json(rows);
    `),
  },
  {
    name: "038 raw WHERE clause from request",
    content: nextRoute(`
      const whereClause = url.searchParams.get("where") ?? "active = true";
      const rows = await db.query("SELECT * FROM users WHERE " + whereClause);
      return Response.json(rows);
    `),
  },
  {
    name: "039 raw IN list from user-controlled ids.join",
    content: bodyRoute(`
      const ids = body.ids;
      const rows = await db.query(\`SELECT * FROM users WHERE id IN (\${ids.join(",")})\`);
      return Response.json(rows);
    `),
  },
  {
    name: "040 raw LIKE pattern from request",
    content: nextRoute(`
      const rows = await db.query(\`SELECT * FROM users WHERE email LIKE '%\${q}%'\`);
      return Response.json(rows);
    `),
  },
  {
    name: "041 util.format SQL with user input",
    content: nextRoute(`
      const sql = util.format("SELECT * FROM users WHERE email = '%s'", q);
      const rows = await db.query(sql);
      return Response.json(rows);
    `),
  },
  {
    name: "042 sprintf SQL with user input",
    content: nextRoute(`
      const sql = sprintf("SELECT * FROM users WHERE email = '%s'", q);
      const rows = await db.query(sql);
      return Response.json(rows);
    `),
  },
  {
    name: "043 SQL template replace injects user filter",
    content: nextRoute(`
      const userFilter = url.searchParams.get("filter") ?? "1=1";
      const sql = "SELECT * FROM users WHERE {{filter}}".replace("{{filter}}", userFilter);
      const rows = await db.query(sql);
      return Response.json(rows);
    `),
  },
  {
    name: "044 conditional query variable appends user input",
    content: nextRoute(`
      let sql = "SELECT * FROM users WHERE deleted_at IS NULL";
      sql += " AND email LIKE '%" + q + "%'";
      const rows = await db.query(sql);
      return Response.json(rows);
    `),
  },
  {
    name: "045 saved report filter inserted as raw SQL",
    content: nextRoute(`
      const filterSql = savedReport.filter;
      const rows = await db.query("SELECT * FROM invoices WHERE " + filterSql);
      return Response.json(rows);
    `),
  },
  {
    name: "046 tenant config customWhere inserted as raw SQL",
    content: nextRoute(`
      const customWhere = tenantConfig.customWhere;
      const rows = await db.query("SELECT * FROM projects WHERE " + customWhere);
      return Response.json(rows);
    `),
  },
  {
    name: "047 LLM-generated SQL executed directly",
    content: nextRoute(`
      const llmSql = modelOutput.sql;
      const rows = await db.query(llmSql);
      return Response.json(rows);
    `),
  },
  {
    name: "048 uploaded CSV column name inserted into raw SQL",
    content: bodyRoute(`
      const csvColumn = body.csvColumn;
      const rows = await db.query("SELECT " + csvColumn + " FROM imports");
      return Response.json(rows);
    `),
  },
  {
    name: "049 webhook payload value inserted without signature trust",
    content: bodyRoute(`
      const payload = body;
      const rows = await db.query("SELECT * FROM events WHERE provider_id = '" + payload.providerId + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "050 auth login query interpolates username and password",
    content: bodyRoute(`
      const rows = await db.query("SELECT * FROM users WHERE email = '" + body.email + "' AND password = '" + body.password + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "051 billing query interpolates invoiceId",
    content: nextRoute(`
      const invoiceId = url.searchParams.get("invoiceId") ?? "";
      const rows = await db.query("SELECT * FROM invoices WHERE id = '" + invoiceId + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "052 DELETE query interpolates params.id",
    content: nextRoute(`
      await db.query("DELETE FROM users WHERE id = " + params.id);
      return Response.json({ ok: true });
    `),
  },
  {
    name: "053 UPDATE query interpolates body.status",
    content: bodyRoute(`
      await db.query("UPDATE invoices SET status = '" + body.status + "' WHERE id = 1");
      return Response.json({ ok: true });
    `),
  },
  {
    name: "054 INSERT query interpolates body values",
    content: bodyRoute(`
      await db.query("INSERT INTO users(email) VALUES ('" + body.email + "')");
      return Response.json({ ok: true });
    `),
  },
  {
    name: "055 stored procedure name interpolated from request",
    content: nextRoute(`
      const procedureName = url.searchParams.get("procedure") ?? "refresh_reports";
      await db.query("CALL " + procedureName + "()");
      return Response.json({ ok: true });
    `),
  },
  {
    name: "056 stored procedure dynamic SQL built from request",
    content: nextRoute(`
      const filter = url.searchParams.get("filter") ?? "1=1";
      await db.query("EXEC run_report '" + filter + "'");
      return Response.json({ ok: true });
    `),
  },
  {
    name: "057 denylist removes quotes but query still interpolates input",
    content: nextRoute(`
      const safeish = q.replaceAll("'", "");
      const rows = await db.query("SELECT * FROM users WHERE email = '" + safeish + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "058 mysql.escape used then concatenated",
    content: nextRoute(`
      const escaped = mysql.escape(q);
      const rows = await mysql.query("SELECT * FROM users WHERE email = " + escaped);
      return Response.json(rows);
    `),
  },
  {
    name: "059 escapeSql helper used as only defense",
    content: nextRoute(`
      const escaped = escapeSql(q);
      const rows = await db.query("SELECT * FROM users WHERE email = '" + escaped + "'");
      return Response.json(rows);
    `),
  },
  {
    name: "060 parameter array exists but order value is still interpolated",
    content: nextRoute(`
      const rows = await pool.query("SELECT * FROM users WHERE email = $1 ORDER BY " + sort, [q]);
      return Response.json(rows);
    `),
  },
];

const negativeFixtures: Fixture[] = [
  { name: "061 constant raw SQL query", content: nextRoute("return Response.json(await db.query(\"SELECT * FROM users\"));") },
  { name: "062 Prisma queryRaw safe tagged template", content: nextRoute("return Response.json(await prisma.$queryRaw`SELECT * FROM User WHERE id = ${params.id}`);") },
  { name: "063 Prisma executeRaw safe tagged template", content: bodyRoute("return Response.json(await prisma.$executeRaw`UPDATE User SET name = ${body.name}`);") },
  { name: "064 node-postgres bind parameters", content: nextRoute("return Response.json(await pool.query(\"SELECT * FROM users WHERE id = $1\", [params.id]));") },
  { name: "065 mysql execute with bind array", content: nextRoute("return Response.json(await mysql.execute(\"SELECT * FROM users WHERE id = ?\", [params.id]));") },
  { name: "066 better-sqlite3 prepared get", content: nextRoute("return Response.json(db.prepare(\"SELECT * FROM users WHERE id = ?\").get(params.id));") },
  { name: "067 sqlite prepared bind params", content: nextRoute("return Response.json(await sqlite.prepare(\"SELECT * FROM users WHERE id = ?\").get(params.id));") },
  { name: "068 TypeORM query with named params", content: nextRoute("return Response.json(await dataSource.query(\"SELECT * FROM users WHERE id = :id\", { id: params.id }));") },
  { name: "069 Sequelize query with replacements", content: nextRoute("return Response.json(await sequelize.query(\"SELECT * FROM users WHERE id = :id\", { replacements: { id: params.id } }));") },
  { name: "070 knex query builder where", content: nextRoute("return Response.json(await knex(\"users\").where(\"id\", params.id));") },
  { name: "071 knex.raw with bindings", content: nextRoute("return Response.json(await knex.raw(\"SELECT * FROM users WHERE id = ?\", [params.id]));") },
  { name: "072 whereRaw with bindings", content: nextRoute("return Response.json(await knex(\"users\").whereRaw(\"id = ?\", [params.id]));") },
  { name: "073 Drizzle/Kysely safe tagged sql values", content: nextRoute("return Response.json(await db.execute(sql`SELECT * FROM users WHERE id = ${params.id}`));") },
  { name: "074 Slonik safe tagged template", content: nextRoute("return Response.json(await pool.any(sql`SELECT * FROM users WHERE id = ${params.id}`));") },
  { name: "075 ORM safe where object", content: nextRoute("return Response.json(await orm.user.findMany({ where: { id: params.id } }));") },
  { name: "076 Prisma findMany where object", content: nextRoute("return Response.json(await prisma.user.findMany({ where: { email: q } }));") },
  {
    name: "077 allowlisted sort column mapping before ORDER BY",
    content: nextRoute(`
      const orderColumns = { newest: "created_at", email: "email" } as const;
      const column = orderColumns[sort as keyof typeof orderColumns] ?? "created_at";
      return Response.json(await db.query("SELECT * FROM users ORDER BY " + column));
    `),
  },
  {
    name: "078 allowlisted sort direction enum",
    content: nextRoute(`
      const direction = sort === "asc" ? "ASC" : "DESC";
      return Response.json(await db.query("SELECT * FROM users ORDER BY created_at " + direction));
    `),
  },
  {
    name: "079 allowlisted table name mapping",
    content: nextRoute(`
      const tableMap = { users: "users", projects: "projects" } as const;
      const tableName = tableMap[sort as keyof typeof tableMap] ?? "users";
      return Response.json(await db.query("SELECT * FROM " + tableName));
    `),
  },
  {
    name: "080 allowlisted column mapping",
    content: nextRoute(`
      const columnMap = { email: "email", name: "name" } as const;
      const columnName = columnMap[sort as keyof typeof columnMap] ?? "email";
      return Response.json(await db.query("SELECT " + columnName + " FROM users"));
    `),
  },
  {
    name: "081 numeric limit parsed bounded and used safely",
    content: nextRoute(`
      const limitValue = Math.min(100, Math.max(1, Number(limit)));
      return Response.json(await db.query("SELECT * FROM users LIMIT " + limitValue));
    `),
  },
  { name: "082 pagination take clamped before safe ORM query", content: nextRoute("const take = Math.min(100, Math.max(1, Number(limit))); return Response.json(await prisma.user.findMany({ take }));") },
  { name: "083 stored procedure called with parameters", content: nextRoute("return Response.json(await db.query(\"CALL refresh_user($1)\", [params.id]));") },
  { name: "084 GraphQL args used in parameterized query", path: "src/server/graphql-safe.ts", roles: [FileRole.SERVICE], content: "export const resolver = (_r, args) => pool.query(\"SELECT * FROM users WHERE id = $1\", [args.id]);" },
  { name: "085 tRPC input used in ORM where object", path: "src/server/trpc-safe.ts", roles: [FileRole.SERVICE], content: "export const router = t.router({ byId: publicProcedure.query(({ input }) => prisma.user.findMany({ where: { id: input.id } })) });" },
  { name: "086 LLM generated SQL displayed only", content: nextRoute("const llmSql = modelOutput.sql; return Response.json({ suggestion: llmSql });") },
  { name: "087 saved report filter parsed into parameterized builder", content: nextRoute("const query = buildParameterizedQuery(savedReport.filter); return Response.json(await pool.query(query.text, query.values));") },
  { name: "088 docs contain SQL injection example", path: "docs/sql-injection.md", roles: [FileRole.API_ROUTE], content: nextRoute("return Response.json(await db.query(\"SELECT * FROM users WHERE email = '\" + q + \"'\"));") },
  { name: "089 tests contain vulnerable sample query", path: "tests/raw-sql.test.ts", roles: [FileRole.API_ROUTE], content: nextRoute("return Response.json(await db.query(\"SELECT * FROM users WHERE email = '\" + q + \"'\"));") },
  { name: "090 fixtures contain raw SQL example", path: "fixtures/raw-sql.ts", roles: [FileRole.API_ROUTE], content: nextRoute("return Response.json(await db.query(\"SELECT * FROM users WHERE email = '\" + q + \"'\"));") },
  { name: "091 migration uses static SQL", path: "migrations/001_init.ts", roles: [FileRole.SERVICE], content: "export async function up(db) { await db.query(\"CREATE TABLE users(id text)\"); }" },
  { name: "092 seed script uses static SQL", path: "seeds/users.ts", roles: [FileRole.SERVICE], content: "export async function seed(db) { await db.query(\"INSERT INTO users(email) VALUES ('demo@example.invalid')\"); }" },
  { name: "093 generated SQL file under safe path", path: "src/generated/sql.ts", roles: [FileRole.SERVICE], content: "export const sql = `SELECT * FROM users WHERE email = ${q}`;" },
  { name: "094 SQL string constant documentation only", content: nextRoute("const example = \"SELECT * FROM users WHERE email = ?\"; return Response.json({ example });") },
  { name: "095 query logged but not executed", content: nextRoute("const sql = \"SELECT * FROM users WHERE email = '\" + q + \"'\"; console.log(sql); return Response.json({ ok: true });") },
  { name: "096 user value used only as parameter array", content: nextRoute("return Response.json(await pool.query(\"SELECT * FROM users WHERE email = $1\", [q]));") },
  { name: "097 safe helper returns text and values", content: nextRoute("const query = buildParameterizedQuery(q); return Response.json(await pool.query(query.text, query.values));") },
  { name: "098 safe identifier helper resolved and used", content: nextRoute("const column = safeSqlIdentifier(sort); return Response.json(await db.query(\"SELECT \" + column + \" FROM users\"));") },
  { name: "099 admin maintenance script static SQL not request reachable", path: "src/server/maintenance.ts", roles: [FileRole.SERVICE], content: "export async function vacuum() { await db.query(\"VACUUM ANALYZE\"); }" },
  { name: "100 raw SQL benchmark under safe test path", path: "tests/benchmarks/raw-sql.ts", roles: [FileRole.API_ROUTE], content: nextRoute("return Response.json(await db.query(\"SELECT * FROM users WHERE email = '\" + q + \"'\"));") },
  { name: "101 Prisma.raw only with server enum mapping", content: nextRoute("const orderColumns = { newest: \"created_at\" } as const; const column = orderColumns[sort as keyof typeof orderColumns] ?? \"created_at\"; return Response.json(Prisma.raw(column));") },
  { name: "102 sql.unsafe with constant static SQL only", content: nextRoute("return Response.json(await sql.unsafe(\"SELECT * FROM users ORDER BY created_at DESC\"));") },
  { name: "103 query variable built from constants only", content: nextRoute("const sql = \"SELECT * FROM users\" + \" ORDER BY created_at\"; return Response.json(await db.query(sql));") },
  { name: "104 raw SQL uses fixed view name from config constant", content: nextRoute("const viewName = SERVER_DEFINED_PUBLIC_VIEW; return Response.json(await db.query(\"SELECT * FROM public_user_view\"));") },
  { name: "105 IDOR-prone ORM findUnique by params.id but no raw SQL", content: nextRoute("return Response.json(await prisma.project.findUnique({ where: { id: params.id } }));") },
];

const manualReviewFixtures: Fixture[] = [
  { name: "106 query builder helper imported but unresolved", content: nextRoute("const sql = buildSql(q); return Response.json(await executeQuery(sql));") },
  { name: "107 custom sanitizer escape helper behavior unclear", content: nextRoute("const sql = sanitizeSql(q); return Response.json(await executeQuery(sql));") },
  { name: "108 raw query wrapper imported unavailable", content: nextRoute("return Response.json(await rawQuery(buildSql(q)));") },
  { name: "109 dynamic SQL exists but execution sink unresolved", content: nextRoute("const sql = buildWhere(q); return Response.json(await runQuery(sql));") },
  { name: "110 SQL sink exists but source trust unclear through helper", content: nextRoute("const sql = compileSql(q); return Response.json(await db.query(sql));") },
  { name: "111 admin SQL console route safety unclear", path: "src/app/api/admin/sql/route.ts", content: nextRoute("await requireAdmin(); const sql = validateSql(q); return Response.json(await executeQuery(sql));") },
  { name: "112 identifier allowlist imported values unavailable", content: nextRoute("const sql = buildOrderBy(sort); return Response.json(await executeQuery(sql));") },
  { name: "113 LLM SQL validator helper unresolved", content: nextRoute("const sql = validateSql(modelOutput.sql); return Response.json(await executeQuery(sql));") },
  { name: "114 stored procedure wrapper may parameterize", content: nextRoute("const sql = buildQuery(params.id); return Response.json(await executeQuery(sql));") },
  { name: "115 migration-like file outside standard path", path: "scripts/manual-migration.ts", roles: [FileRole.SERVICE], content: "export async function run(req) { const sql = buildSql(req.query.name); return executeQuery(sql); }" },
  { name: "116 tenant config trust unclear", content: nextRoute("const sql = buildWhere(tenantConfig.customWhere); return Response.json(await executeQuery(sql));") },
  { name: "117 report builder service unavailable", content: nextRoute("const sql = reportBuilder(savedReport.filter); return Response.json(await executeQuery(sql));") },
  { name: "118 safe tagged template library cannot be identified", content: nextRoute("const sql = formatSql(q); return Response.json(await executeQuery(sql));") },
  { name: "119 numeric parse exists but bounds unclear", content: nextRoute("const sql = buildSql(parseInt(limit, 10)); return Response.json(await executeQuery(sql));") },
  { name: "120 dynamic ORDER BY mapping unresolved", content: nextRoute("const sql = buildOrderBy(sort); return Response.json(await executeQuery(sql));") },
];

describe("P19-V2 raw SQL interpolation detector", () => {
  it("keeps the Pack 013 corpus size explicit", () => {
    expect(positiveFixtures).toHaveLength(60);
    expect(negativeFixtures).toHaveLength(45);
    expect(manualReviewFixtures).toHaveLength(15);
  });

  it.each(positiveFixtures)("$name", (fixture) => {
    const findings = rawSqlInterpolationV2Detector.detect(makeFile(fixture));

    expect(findings, fixture.name).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P19-V2",
    });
    expect(findings[0]?.evidence, fixture.name).toContain(`ruleId: ${RULE_ID}`);
    expect(findings[0]?.evidence, fixture.name).toContain("surface:");
    expect(findings[0]?.evidence, fixture.name).toContain("surfaceType:");
    expect(findings[0]?.evidence, fixture.name).toContain("source:");
    expect(findings[0]?.evidence, fixture.name).toContain("sink:");
    expect(findings[0]?.evidence, fixture.name).toContain("queryPart:");
    expect(findings[0]?.evidence, fixture.name).toContain(
      "missingControl: parameterized query or strict allowlisted SQL fragment mapping",
    );
    expect(findings[0]?.evidence, fixture.name).toContain("problem:");
    expect(findings[0]?.evidence, fixture.name).toContain("recommendation:");
  });

  it.each(negativeFixtures)("$name", (fixture) => {
    expect(rawSqlInterpolationV2Detector.detect(makeFile(fixture))).toEqual([]);
  });

  it.each(manualReviewFixtures)("$name", (fixture) => {
    const findings = rawSqlInterpolationV2Detector.detect(makeFile(fixture));

    expect(findings, fixture.name).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "low_confidence",
      patternId: "P19-V2",
      severity: "info",
      confidence: "low",
    });
    expect(findings[0]?.evidence, fixture.name).toContain(`ruleId: ${RULE_ID}`);
  });

  it("does not duplicate IDOR for safe ORM findUnique without raw SQL", () => {
    const file = makeFile({
      name: "plain ORM lookup",
      content: nextRoute(
        "return Response.json(await prisma.project.findUnique({ where: { id: params.id } }));",
      ),
    });

    expect(rawSqlInterpolationV2Detector.detect(file)).toEqual([]);
  });
});
