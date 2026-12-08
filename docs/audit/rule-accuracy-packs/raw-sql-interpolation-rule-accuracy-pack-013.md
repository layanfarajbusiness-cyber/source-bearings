# Rule Accuracy Pack 013: Raw SQL Interpolation / Unsafe Query Construction Detector

Internal detector ID: `P19-V2`
External rule ID: `SEC-SQL-RAW-INTERPOLATION-001`

## Purpose

P19 reports only when user-controlled or untrusted input influences raw SQL text, identifiers, clauses, fragments, stored procedure names, or generated SQL that reaches a database/ORM/raw-query execution sink without proven parameter binding, safe query builder semantics, safe tagged template binding, or strict allowlisted mapping. It must not become a generic "raw SQL exists" rule.

## Reportable Sources

- Route params, query params, request body fields, formData fields, headers, cookies, GraphQL args/input, tRPC input, server action inputs, and webhook payload fields.
- User profile fields, tenant config, saved filters, saved reports, dashboard settings, search strings, custom SQL snippets, dynamic segments, slugs, uploaded CSV/report config fields, external API data, and LLM/model output.
- Runtime/environment config only when user- or tenant-controlled, and unresolved helpers that may carry untrusted SQL fragments across a trust boundary.

## Reportable Sinks

- Prisma `$queryRawUnsafe`, `$executeRawUnsafe`, misused `$queryRaw`/`$executeRaw` function calls, `Prisma.raw`, and `Prisma.sql` containing untrusted `Prisma.raw`.
- postgres.js `sql.unsafe`, `sql.raw`, Slonik unsafe calls, Drizzle/Kysely raw fragments, and raw `db.execute` calls.
- node-postgres `client.query`/`pool.query`, mysql/mysql2 `.query`/`.execute`, sqlite/better-sqlite3 `.prepare`/`.all`/`.get`/`.run`/`.exec`, `knex.raw`, `whereRaw`, `sequelize.query`, TypeORM/QueryRunner `.query`, and generic `query`/`execute`/`raw` SQL wrappers.
- Raw `WHERE`, `ORDER BY`, `GROUP BY`, `HAVING`, `LIMIT`, `OFFSET`, `IN`, `LIKE`, table, column, schema, operator, stored procedure, full-text/vector SQL, report, tenant, or LLM-generated SQL fragments that reach execution.

## Valid Protections

- Prepared statements and parameterized queries with placeholders plus separate values array/object.
- Prisma `$queryRaw`/`$executeRaw` tagged templates without untrusted `Prisma.raw`.
- postgres.js, Slonik, Kysely, Drizzle, or equivalent `sql` tagged templates that safely bind values.
- knex, TypeORM, Sequelize, and ORM query builders using bindings, named parameters, replacements, bind options, `where` objects, `whereIn`, or safe builder semantics.
- Strict server-side allowlists for identifiers, table names, column names, sort keys, sort directions, operators, schemas, report fields, and stored procedure names, when the mapped value is the one used.
- Numeric `LIMIT`/`OFFSET` values parsed, clamped, and used only as bounded numbers.
- LLM-generated SQL displayed but not executed, or parsed into a strict allowlisted AST and converted to parameterized SQL.

## Invalid Protections

- Input validation alone, Zod string schemas, `typeof` checks, UUID checks, parse-only numeric logic for general fragments, regex denylists, `startsWith`/`includes`, TypeScript types, comments, TODOs, auth, admin checks, CORS, CSRF, rate limits, or query logging.
- Manual escaping such as `mysql.escape`, `escapeSql`, `sanitizeSql`, quote replacement, HTML escaping, URL encoding, `JSON.stringify`, Base64, or partial escaping as the only defense.
- `$queryRawUnsafe`, `$executeRawUnsafe`, `Prisma.raw`, `sql.unsafe`, `sql.raw`, `.raw`, `whereRaw`, or raw fragments with user-influenced text.
- Allowlist/sanitizer result computed but not used, parameter array present while a separate user-controlled value still controls table/order/where text, and validation after execution.

## Duplicate Boundaries

- P19 owns SQL injection and unsafe query construction when untrusted input controls SQL values, identifiers, fragments, clauses, stored procedure names, or generated SQL reaching execution.
- P01 owns actual secret values in source/config/files.
- P02 owns public/static/client exposure.
- P04 owns missing authentication.
- P06/P07 own object ownership and write validation. P19 owns injection risk even when a query is authenticated or correctly ownership-scoped.
- P08 owns missing admin authorization.
- P10 owns client-trusted role, tenant, or privilege claims.
- P12 owns abuse throttling.
- P13 owns raw error/debug disclosure.
- P17 owns prompt-injection workflow exposure. When LLM output is executed as raw SQL, P19 owns the SQL execution risk.
- P18 owns unsafe redirects.
- P21 owns broader SaaS boundary workflows.

## Pack 013 Corpus

`tests/audit/unit/audit-v2/raw-sql-interpolation-detector-v2.test.ts` includes:

- 60 positive fixtures for Next.js route handlers, server actions, Express, Fastify, Koa, Hono, Nest-style services, GraphQL, tRPC, Prisma, postgres.js, node-postgres, mysql, SQLite, knex, Sequelize, TypeORM, Drizzle/Kysely, Slonik, dynamic clauses, identifiers, IN/LIKE, format/replace/join/appended SQL, saved filters, tenant config, LLM SQL, uploaded CSV fields, webhooks, auth/billing/write/destructive SQL, stored procedures, escaping-only defenses, and mixed parameter/interpolation cases.
- 45 negative fixtures for constant SQL, parameterized queries, safe tagged templates, prepared statements, safe ORM where objects, query builders with bindings, strict allowlists, bounded numeric limits, safe report builders, docs/tests/fixtures/examples/generated/migrations/seeds, logging-only SQL, display-only LLM SQL, static maintenance SQL, constant unsafe calls, and IDOR-only ORM lookups.
- 15 manual-review fixtures for unresolved query builders, custom escaping helpers, unavailable raw-query wrappers, unclear execution sinks, admin SQL consoles, imported allowlists, LLM validators, stored procedure wrappers, migration-like files, tenant config trust, report builder services, unknown tagged template libraries, weak numeric bounds, and unresolved ORDER BY mappings.

Findings include `ruleId`, `surface`, `surfaceType`, `source`, `sink`, `queryPart`, `missingControl`, `problem`, evidence, severity, confidence, and recommendation.
