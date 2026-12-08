import { migrationsDirectory, readMigrationFiles } from "./run-migrations";

/**
 * The newest migration this build of the code ships.
 *
 * Readiness used to be checked against a migration named by hand at each call
 * site — `022_tenant_relationship_guards.sql`. That answers "is there a schema
 * here at all", which was the question when it was written, and it stops
 * answering the question that matters the moment a later migration adds
 * something the running code calls.
 *
 * That is not hypothetical. `procli_heartbeat_job` arrived in 025. A database
 * migrated only as far as 022 passes every startup check, the API serves, the
 * worker reports healthy and claims jobs — and then every job dies on its first
 * heartbeat against a function that does not exist, is reclaimed when its lease
 * lapses, and dies again. Nothing anywhere says the schema is behind; the only
 * symptom is that queued work never finishes.
 *
 * So the expectation is derived from the migrations on disk rather than
 * restated. A migration added in a future change is covered without anyone
 * remembering to update a constant — which is precisely what did not happen.
 *
 * Read once and cached: the set cannot change while the process runs, and
 * readiness is on the startup path and the health path both.
 */
let cached: string | undefined;

export function latestMigrationFilename(): string {
  if (cached) return cached;

  const files = readMigrationFiles(migrationsDirectory())
    .map((file) => file.filename)
    // Lexicographic order is the apply order: every filename is zero-padded and
    // numerically prefixed, which is what the runner relies on too.
    .sort();

  const latest = files.at(-1);
  if (!latest) {
    throw new Error(
      "No migrations found on disk. The persistence package's SQL assets were not copied into the build — see scripts/build/copy-persistence-assets.mjs.",
    );
  }

  cached = latest;
  return latest;
}
