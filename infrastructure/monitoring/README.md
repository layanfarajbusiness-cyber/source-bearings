# Monitoring

Application-level logging, metrics and tracing interfaces live in
`packages/observability/` (see `docs/ARCHITECTURE.md` §2 and §7).

This directory holds the infrastructure side: dashboards, alert rules, and
collector/exporter configuration for whichever observability backend the
deployment uses. Nothing here yet — add it alongside the first real
deployment target.
