# Deployment

Four runtime units, from `docs/ARCHITECTURE.md` §7:

| Unit | Source | Image |
| --- | --- | --- |
| Web application | `apps/web` | `apps/web/Dockerfile` |
| API application | `apps/api` | `apps/api/Dockerfile` |
| Worker application | `apps/worker` | `apps/worker/Dockerfile` |
| PostgreSQL | managed / `infrastructure/docker/docker-compose.yml` for local dev | — |

The local Compose file exposes PostgreSQL, the API, and the web app on
loopback. Set `SOURCE_BEARINGS_POSTGRES_PASSWORD` in the Compose environment
and provide the service settings in the repository root `.env`. Use the
`postgres` service hostname in the database URLs passed to containers.
Provision the runtime roles and apply the migrations before serving traffic.

Deployment-target-specific manifests (Terraform, Kubernetes, a PaaS config)
belong in this directory once a target is chosen. See `docs/deployment.md`
for the operational checklist that applies regardless of target.
