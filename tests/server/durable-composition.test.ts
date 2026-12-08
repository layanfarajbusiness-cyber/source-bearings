/**
 * Production cannot start on in-memory durability.
 *
 * The failure this guards against is quiet by construction. An in-memory
 * adapter and its Postgres counterpart satisfy the same interface — that is
 * what a port is for — so a deployment composed against the wrong one boots
 * cleanly, answers health checks, serves requests, and then loses every
 * connection, analysis and projection the first time the process restarts. Nothing observable distinguishes it from a working system until
 * the data is already gone.
 *
 * So the tests below are about the distinction being detectable, and about it
 * being detected at the one moment where the answer is still cheap: startup.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDurableComposition,
  checkDurability,
  durableBacking,
  inheritDurability,
  markDurable,
} from '@procli/persistence/durability';
import { createInMemoryCollaborationStore } from '@procli/persistence/collaboration/in-memory-collaboration-store';
import { createStoreBackedSystemReadStore } from '@procli/persistence/system/store-backed-system-stores';
import { createInMemorySystemReadStore } from '@procli/persistence/system/system-read-store';

describe('durability marking', () => {
  it('leaves an unmarked adapter reporting no backing', () => {
    expect(durableBacking(createInMemorySystemReadStore())).toBeNull();
    expect(durableBacking(createInMemoryCollaborationStore())).toBeNull();
  });

  it('records what backs a durable adapter', () => {
    expect(durableBacking(markDurable({ ok: true }, 'postgres'))).toBe('postgres');
  });

  it('keeps the mark out of serialization and enumeration', () => {
    // A mark that showed up in a snapshot, a spread or a JSON body would be a
    // second thing to keep in sync, and one that leaks composition detail into
    // responses.
    const adapter = markDurable({ ok: true }, 'postgres');

    expect(Object.keys(adapter)).toEqual(['ok']);
    expect(JSON.parse(JSON.stringify(adapter))).toEqual({ ok: true });
    expect({ ...adapter }).toEqual({ ok: true });
  });

  it('does not mistake a plain value for an adapter', () => {
    expect(durableBacking(null)).toBeNull();
    expect(durableBacking('postgres')).toBeNull();
    expect(durableBacking(undefined)).toBeNull();
  });
});

describe('inherited durability', () => {
  it('refuses to call a wrapper durable when the store behind it is not', () => {
    // This is the case that matters. The read store is a thin wrapper that opens
    // a unit of work on whichever store it was handed, so marking it
    // unconditionally would let the startup assertion pass on a process running
    // entirely in memory — the precise failure the assertion exists to catch.
    const store = createInMemoryCollaborationStore();

    expect(durableBacking(createStoreBackedSystemReadStore({ store }))).toBeNull();
  });

  it('carries the backing through when the store behind it is durable', () => {
    const store = markDurable(createInMemoryCollaborationStore(), 'postgres');

    expect(durableBacking(createStoreBackedSystemReadStore({ store }))).toBe('postgres');
  });

  it('leaves an adapter unchanged apart from the mark', () => {
    const adapter = { call: () => 'value' };
    expect(inheritDurability(adapter, markDurable({}, 'postgres'))).toBe(adapter);
    expect(adapter.call()).toBe('value');
  });
});

describe('the startup assertion', () => {
  it('accepts a composition where every port is durable', () => {
    const result = assertDurableComposition({
      collaborationStore: markDurable({}, 'postgres'),
      saasStore: markDurable({}, 'postgres'),
    });

    expect(result.ok).toBe(true);
    expect(result.satisfied).toEqual([
      { port: 'collaborationStore', backing: 'postgres' },
      { port: 'saasStore', backing: 'postgres' },
    ]);
  });

  it('refuses a composition with an in-memory port', () => {
    expect(() =>
      assertDurableComposition({
        collaborationStore: markDurable({}, 'postgres'),
        systemReadModels: createInMemorySystemReadStore(),
      }),
    ).toThrow(/systemReadModels/);
  });

  it('names every missing port, not just the first', () => {
    // An operator who has misconfigured two adapters should learn that from one
    // failed boot rather than from two.
    const result = checkDurability({
      collaborationStore: createInMemoryCollaborationStore(),
      systemReadModels: createInMemorySystemReadStore(),
      saasStore: markDurable({}, 'postgres'),
    });

    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(['collaborationStore', 'systemReadModels']);
  });

  it('names ports rather than the values behind them', () => {
    // A startup failure is logged. It must not carry a connection string or
    // anything else reachable from inside the adapter. The value below is
    // assembled at runtime so this file never contains a credential-shaped
    // literal for a scanner to find.
    const host = ['db', 'internal'].join('.');
    const opaque = ['a', 'secret', 'value'].join('-');
    const misconfigured = { connectionString: `postgres://user:${opaque}@${host}:5432/procli` };

    let message = '';
    try {
      assertDurableComposition({ systemReadModels: misconfigured });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }

    expect(message).toContain('systemReadModels');
    expect(message).not.toContain(opaque);
    expect(message).not.toContain(host);
  });
});
