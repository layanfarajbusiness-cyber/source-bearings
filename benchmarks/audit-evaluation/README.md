# Local audit evaluation

Copy [`manifest.example.json`](manifest.example.json) to
`.audit-lab/manifest.json`. Set the path and pinned commit of a checkout you
have permission to review, then enable that entry.

```sh
pnpm audit:v2:real-repo-eval --manifest .audit-lab/manifest.json
```

The evaluator reads source; it does not build or run the target repository.
Results go to `.audit-review/` by default. Keep local manifests and reports
out of Git: they can contain file paths, source excerpts, and unconfirmed
findings.

Use the [review template](manual-review-template.md) and [reason codes](reason-codes.md)
to record decisions locally.
