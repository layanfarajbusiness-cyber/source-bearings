# Deploying Source Bearings

The web app, API, and worker run as separate processes. The API and worker
share a PostgreSQL database. The web app talks to the API but does not connect
to the database directly.

## Configure each service

| Service | Build and start | Example settings |
| --- | --- | --- |
| Web | Run `pnpm build:web`, then `PROCLI_SERVICE=web pnpm start` | [Web environment](../apps/web/.env.example) |
| API | Run `pnpm build:api`, then `PROCLI_SERVICE=api pnpm start` | [API environment](../apps/api/.env.example) |
| Worker | Run `pnpm build:worker`, then `PROCLI_SERVICE=worker pnpm start` | [Worker environment](../apps/worker/.env.example) |

You can also build from the repository root with the Dockerfile in each app
directory. Provide the public Clerk key and the web/API origins as web build
arguments. Keep server secrets out of build arguments and images. Inject
runtime settings through the deployment platform; a local example file is
not itself a secret store.

The web build requires `PROCLI_WEB_PUBLIC_ORIGIN` and `PROCLI_API_URL`. Both
must be HTTPS origins. Set `PROCLI_WEB_ORIGIN` on the API to the same public
web origin and include it in `CLERK_AUTHORIZED_PARTIES`. Configure Clerk and
GitHub App credentials for your instance; the examples do not grant access
to a hosted service.

## Accounts and costs

Supply credentials from accounts you operate. The source template has no payment
provider, hosted deployment target, or automatic publishing. Any infrastructure,
authentication, and database costs depend on the services the operator
provisions. The bundled demo requires none of those services.

The GitHub Actions workflows are manual. Run `pnpm check` locally for the same
repository checks without starting a hosted runner.

## Connect GitHub

1. Register a GitHub App with read-only **Contents** and **Metadata**
   repository permissions.
2. Set its **Setup URL** to
   `https://<your-web-host>/api/github/callback`. Use the installation setup
   flow with **Request user authorization (OAuth) during installation**
   disabled. [GitHub App setup options](https://docs.github.com/en/apps/maintaining-github-apps/modifying-a-github-app-registration#adding-or-updating-a-setup-url)
3. Set `GITHUB_APP_SLUG`, `GITHUB_APP_ID`, and the app private key in the API
   and worker environment. Both services need access to the same GitHub App.
4. Sign in to the workspace and start the installation from **Repositories**.
   Select a repository you can share with this deployment. After it connects,
   start an analysis and verify that the workspace shows the branch, commit,
   and at least one route you can identify in the source.

## Apply the database schema

Run `pnpm db:migrate` with `PROCLI_MIGRATION_DATABASE_URL` using an owner
role. Read the [database setup notes](../infrastructure/database/README.md)
before provisioning the runtime role. The API and worker must use a
restricted account in `DATABASE_URL`, not the migration owner or a role
that bypasses row-level security.

Check `/health` and `/ready` before sending traffic to the web and API.
Check the worker logs separately; a healthy web process does not prove that
jobs are being processed.

## Preview deployments

Fixture mode is for local development and is rejected in production. The
separate shared-secret preview mode does not provide per-user access
control. Use it only for isolated instances with disposable data and never
on an instance that holds customer repositories or production credentials.

The CLI requires an explicit `PROCLI_API_URL`. See the
[CLI guide](../apps/cli/README.md) for what it sends.
