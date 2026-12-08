# Data handling

## Bundled sample

The local demo analyzes the sample source bundled with the web app. It has no
repository upload, account, database, or remote analysis service.

## Connected repositories

The web workspace reads repositories selected during GitHub App installation.
Configure the app and credentials on infrastructure you control. The worker
stores derived analysis and bounded, redacted source excerpts for authorized
workspace readers. Treat the database and backups as sensitive.

## CLI scans

The CLI sends selected source and configuration files to the API configured
in `PROCLI_API_URL`. A key saved by `procli login` is used only for the API
origin it was saved against. Set `PROCLI_API_URL` and sign in again when
switching servers. The CLI skips its own credential file and filters common
credential files, dependency directories, build output, and lockfiles. Review the files you
include in a scan before sending source to someone else's deployment.

Source Bearings uses static analysis. The demo and repository analysis do not
run the application source. Each operator is responsible for access, logging,
retention, and deletion on their own instance.
