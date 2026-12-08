# Contributing

## Setup

```
corepack enable
pnpm install --frozen-lockfile
pnpm test
```

Node 22 or newer, pnpm 10 (`corepack enable` picks up the version pinned in
`package.json#packageManager`).

## Before you open a pull request

```
pnpm check
```

That runs repository hygiene, type checking, the audit benchmark gate, and the
full test suite—the same checks as CI. To compile the service packages and
CLI separately, run `pnpm build`.

Narrower loops while you work:

```
pnpm typecheck
pnpm exec vitest run tests/quality/rules          # one area
pnpm exec vitest run --reporter=dot               # everything, ~2 minutes
pnpm quality:beta-gate                   # quality release gate
pnpm security:package                    # published-package surface
```

## Where code goes

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before adding a file, and
[`docs/quality/quality-architecture-map.md`](docs/quality/quality-architecture-map.md)
before touching the quality engine.

The short version: every concern has exactly one canonical area. If you find
yourself adding a second module that does what an existing one does, delete the
first in the same change.

## Adding a quality rule

1. `packages/quality/src/rules/<category>/<id>-<slug>.ts` — one rule per file, exporting
   a `QualityRule` with `detect`, `appliesTo`, and `docs`.
2. Register it in that category's `index.ts`.
3. Add `tests/quality/rules/<id>-<slug>.test.ts` with positive, negative, and
   edge cases. A rule with only positive cases will produce false positives on
   real repositories.
4. `pnpm quality:beta-gate`.

Do not rename an existing rule ID. Baselines, suppressions, and stored reports
key off them.

## Compatibility shims

Avoid them. When one is genuinely unavoidable:

- it re-exports or adapts a canonical module and holds no logic of its own;
- its header comment says what it wraps and when it goes away;
- it is listed in `docs/quality/quality-architecture-map.md`, section 4 or 5.

The architecture contract test fails on any `legacy`/`compat` file under
`packages/quality` that the map does not name. That is deliberate: an
undocumented shim reads as canonical to the next person.

## Deleting

Deleting superseded code is part of the change that supersedes it, not
follow-up work. If a new rule covers what a detector did, the detector goes in
the same commit.

Before deleting, check reachability from the real entry points —
`apps/cli/src/cli.ts`, `apps/cli/src/public-cli.ts`, `packages/analysis/src/index.ts`,
`apps/api/src/main.ts`, `apps/worker/src/main.ts`, and the database scripts —
not just whether something imports it. Code reachable only from its own tests
is not in the product.

`tests/contract/no-unreachable-modules-contract.test.ts` runs that check for
you. It fails on any module reachable from neither production nor a test, and
on any folder of a dozen or more modules that ships nowhere — the shape a
second generation has before anyone names it. If you are deliberately landing
an unshipped area, add it to that test's allowlist with a reason and record
the decision in the architecture map.

## Tests

`tests/` mirrors `packages/`. Cross-subsystem contract tests go in `tests/contract/`.

Contract tests assert structure, not behaviour. When one fails, the default is
that the structure regressed. Widening an allowlist to silence one is a change
that needs its own justification.

## Benchmark output

Benchmark inputs and instructions live in `benchmarks/`. Keep generated
reports and local manifests out of Git, even when they were produced from
public repositories.

## Commits

Explain why the change is right, not what the diff shows. State the problem the
change solves and the reasoning behind the approach.
