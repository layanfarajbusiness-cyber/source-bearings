# Source Bearings CLI

The CLI sends selected source and configuration files to your configured
Source Bearings API. Use it with an instance you operate or trust.

From the repository root, build the CLI and set the API origin and a key from
that instance.

```sh
pnpm build:cli
export PROCLI_API_URL=https://api.example.test
node apps/cli/dist/public-cli.js login
```

The CLI stores the key under `~/.config/source-bearings/config.json` and
uses it only for the configured origin. When changing servers or upgrading
from a previous template, run `login` again with a key from the target
instance. For scripts, set both `PROCLI_API_URL` and `PROCLI_API_KEY`. The
client accepts HTTPS origins and HTTP on loopback for local development.

```sh
node apps/cli/dist/public-cli.js quality --path ./my-app
node apps/cli/dist/public-cli.js audit --path ./my-app --summary
```

Use `quality` for maintainability, typing, and test coverage findings.
Use `audit` for security-sensitive code that warrants review. Use `--json`
for machine-readable output, or `--help` for the supported options.

The package is private in this template. Change its name and publication
settings if you plan to distribute your own client.

[Data handling](../../PRIVACY.md)
