import { describe, expect, it } from "vitest";
import { runWorkspacePipeline, computeInputsHash } from "@procli/analysis/workspace";
import type { WorkspaceInput, RawConnection } from "@procli/analysis/workspace";
import {
  createPostgresWorkspaceStore,
  type PgPool,
} from "@procli/persistence/workspace/postgres-workspace-store";
import { scan, prov, node } from "./fixtures";

/**
 * A fake pg pool that records writes and serves reads from an in-memory table
 * map, so the store's SQL-shaping and round-trip logic is testable without a
 * live database.
 */
function createFakePool(): PgPool & { queries: string[] } {
  const documents = new Map<string, { repo_hash: string; overall: string; document_json: string }>();
  const acceptance: Array<Record<string, unknown>> = [];
  const queries: string[] = [];

  return {
    queries,
    async query<Row = Record<string, unknown>>(text: string, values: unknown[] = []) {
      queries.push(text);
      const rows: Row[] = [];

      if (text.startsWith("insert into procli_scan_documents")) {
        documents.set(String(values[0]), {
          repo_hash: String(values[1]),
          overall: String(values[2]),
          document_json: String(values[3]),
        });
      } else if (text.includes("from procli_scan_documents where scan_id")) {
        const doc = documents.get(String(values[0]));
        if (doc) rows.push({ document_json: doc.document_json } as Row);
      } else if (text.includes("from procli_scan_documents where repo_hash")) {
        for (const doc of documents.values()) {
          if (doc.repo_hash === String(values[0])) {
            rows.push({ document_json: doc.document_json } as Row);
            break;
          }
        }
      } else if (text.startsWith("insert into procli_acceptance")) {
        acceptance.push({
          scan_id: values[1],
          capability: values[2],
          decision: values[3],
          decided_by: values[4],
          decided_at: values[5] ?? "2026-07-15T00:00:00.000Z",
        });
      } else if (text.includes("from procli_acceptance where scan_id")) {
        for (const record of acceptance) {
          if (record.scan_id === String(values[0])) rows.push(record as Row);
        }
      }

      return { rows };
    },
  };
}

function buildInput(): WorkspaceInput {
  const page = node({ type: "page", label: "Login", provenance: prov("app/login/page.tsx", 1, 20) });
  const route = node({
    type: "api-route",
    label: "POST /api/login",
    provenance: prov("app/login/api/route.ts", 1, 30),
    meta: { method: "POST", routePattern: "/api/login" },
  });
  const connection: RawConnection = {
    edge: { from: page.id, to: route.id, type: "calls", provenance: prov("app/login/page.tsx", 8, 9) },
    candidate: { callerExists: true, routeExists: true, callerMethod: "POST", routeMethods: ["POST"] },
  };
  return { scan: scan(), nodes: [page, route], edges: [], connections: [connection] };
}

describe("Postgres manifest store (§8/§15)", () => {
  it("persists structured rows + document and reads the scan back", async () => {
    const pool = createFakePool();
    const store = await createPostgresWorkspaceStore({ pool });
    const result = runWorkspacePipeline(buildInput());

    await store.saveScan(result);

    // Wrote structured rows for nodes and edges, plus the document.
    expect(pool.queries.some((q) => q.startsWith("insert into procli_nodes"))).toBe(true);
    expect(pool.queries.some((q) => q.startsWith("insert into procli_edges"))).toBe(true);
    expect(pool.queries.some((q) => q.startsWith("insert into procli_scan_documents"))).toBe(true);

    const restored = await store.getScan("scan-1");
    expect(restored?.graph.scan.id).toBe("scan-1");
    expect(restored?.rollup.overall).toBe(result.rollup.overall);
    expect(restored?.graph.nodes.length).toBe(result.graph.nodes.length);
  });

  it("finds a scan by composite cache key (content-addressed)", async () => {
    const pool = createFakePool();
    const store = await createPostgresWorkspaceStore({ pool });
    await store.saveScan(runWorkspacePipeline(buildInput()));

    const key = computeInputsHash({ repoHash: "hash-1" });
    const found = await store.findByCacheKey(key);
    expect(found?.graph.scan.id).toBe("scan-1");
    expect(await store.findByCacheKey("nope")).toBeUndefined();
  });
});

/**
 * Bulk inserts are chunked, so statement size does not grow with the repository.
 *
 * These inserts were one statement per table, however many rows the scan
 * produced. That works until a repository is big enough, and then a real run
 * died at BUILDING_WORKSPACE on every one of five attempts with
 *
 *   bind message has 1824 parameter formats but 0 parameters
 *
 * — 304 journeys times six columns. Deterministic, and fatal to the whole run.
 * Postgres also caps a statement at 65535 parameters, so an unbounded insert is
 * a repository-size bomb regardless of how any one driver serialises it.
 *
 * The fake pool records every statement, so what is asserted here is the thing
 * that actually failed: how many parameters went into one Bind.
 */
describe("bulk insert chunking", () => {
  /** Re-implements the store's own bound so the assertion names a number. */
  const MAX_BIND_PARAMETERS = 1000;

  function countPlaceholders(text: string): number {
    return text.match(/\$\d+/g)?.length ?? 0;
  }

  it("keeps every statement under the parameter ceiling", async () => {
    const pool = createFakePool();
    const recorded: Array<{ text: string; values: unknown[] }> = [];
    const original = pool.query.bind(pool);
    pool.query = (async (text: string, values: unknown[] = []) => {
      if (text.startsWith("insert into procli_")) recorded.push({ text, values });
      return original(text, values);
    }) as typeof pool.query;

    const store = await createPostgresWorkspaceStore({ pool });

    // Comfortably more rows than one statement may carry, so chunking has to
    // happen rather than merely being possible.
    const requirements = Array.from({ length: 450 }, (_, index) => ({
      id: `requirement-${String(index).padStart(4, "0")}`,
      capability: `capability-${index}`,
    }));

    await store.saveRequirements("project-1", requirements, {
      tenantId: "tenant_test",
      userId: "user-1",
    });

    const bulk = recorded.filter((entry) => entry.text.includes("insert into procli_requirements"));
    expect(bulk.length).toBeGreaterThan(1);

    for (const statement of bulk) {
      expect(countPlaceholders(statement.text)).toBeLessThanOrEqual(MAX_BIND_PARAMETERS);
      // The declared placeholders and the supplied values must agree — the
      // mismatch between them is exactly what Postgres refused.
      expect(statement.values.length).toBe(countPlaceholders(statement.text));
    }
  });

  it("writes every row across the chunks, in order", async () => {
    const pool = createFakePool();
    const store = await createPostgresWorkspaceStore({ pool });

    const requirements = Array.from({ length: 450 }, (_, index) => ({
      id: `requirement-${String(index).padStart(4, "0")}`,
      capability: `capability-${index}`,
    }));

    // Chunking that dropped or reordered a row would be worse than the failure
    // it replaces: a silently short requirement set reads as a smaller project.
    const saved = await store.saveRequirements("project-1", requirements, {
      tenantId: "tenant_test",
      userId: "user-1",
    });

    expect(saved.requirements).toHaveLength(450);
    expect(saved.requirements[0]?.id).toBe("requirement-0000");
    expect(saved.requirements.at(-1)?.id).toBe("requirement-0449");
  });
});
