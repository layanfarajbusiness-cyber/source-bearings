# Database

Procli's schema, migrations and row-level-security policies live in
`packages/persistence/src/database/` — that's where the code that runs
against PostgreSQL belongs (see `docs/ARCHITECTURE.md` §2.7).

This directory is for infrastructure concerns that aren't application code:
provisioning scripts for a managed PostgreSQL instance, connection-pooling
configuration, backup/restore runbooks, and environment-specific parameter
groups. Nothing here yet — add it as the deployment targets are chosen.
