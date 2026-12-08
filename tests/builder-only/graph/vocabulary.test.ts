/**
 * The canonical vocabulary, asserted once.
 *
 * Two copies of the subject and relationship vocabularies used to exist — one
 * in `@procli/contracts` and one in `@procli/domain` — and nothing stopped them
 * drifting. A drifted vocabulary is not a cosmetic problem: an extractor
 * emitting a subject type the contract does not carry produces a node the
 * interface silently cannot render, which is the "unsupported relationship
 * quietly dropped" failure the product promises never to commit.
 *
 * So the vocabulary now has one home, in contracts, and the domain re-exports
 * it. These tests assert that arrangement holds, that every name the Canonical
 * Application Graph promises is present, and that no name means the same thing
 * twice.
 */
import { describe, expect, it } from 'vitest';

import {
  SYSTEM_RELATIONSHIP_TYPES,
  SYSTEM_SUBJECT_TYPES,
  RETIRED_RELATIONSHIP_TYPES,
  migrateRelationshipType,
} from '@procli/contracts';
import type { SystemRelationshipType, SystemSubjectType } from '@procli/contracts';
import * as domain from '@procli/domain/system-model';

/**
 * Every canonical subject family the supported profile must be able to name.
 *
 * Listed literally rather than derived from the vocabulary, so that deleting a
 * family from the vocabulary fails here instead of silently reducing what the
 * graph can describe.
 */
const REQUIRED_SUBJECTS: readonly SystemSubjectType[] = [
  'REPOSITORY',
  'APPLICATION',
  'PACKAGE',
  'MODULE',
  'ROUTE_GROUP',
  'LAYOUT',
  'ROUTE',
  'SCREEN',
  'SCREEN_STATE',
  'COMPONENT',
  'VISIBLE_ELEMENT',
  'ACTION',
  'CONDITION',
  'VALIDATION',
  'ERROR_MESSAGE',
  'API_ENDPOINT',
  'ROUTE_HANDLER',
  'SERVER_ACTION',
  'SERVICE',
  'TRANSFORMATION',
  'SCHEMA',
  'DATA_ENTITY',
  'DATA_STORE',
  'CACHE',
  'QUEUE',
  'BACKGROUND_JOB',
  'WEBHOOK',
  'EXTERNAL_INTEGRATION',
  'AUTH_PROVIDER',
  'ACCESS_CONTROL',
  'TEST',
  'EVIDENCE_ARTIFACT',
  'UNRESOLVED_TARGET',
  'EXTERNAL_BOUNDARY',
];

const REQUIRED_RELATIONSHIPS: readonly SystemRelationshipType[] = [
  'CONTAINS',
  'INHERITS',
  'IMPORTS',
  'EXPORTS',
  'RENDERS',
  'DISPLAYS',
  'CONDITIONALLY_DISPLAYS',
  'TRIGGERS',
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'CALLS',
  'VALIDATES',
  'TRANSFORMS',
  'READS',
  'WRITES',
  'DELETES',
  'EMITS',
  'AUTHENTICATES_WITH',
  'AUTHORIZES',
  'HANDLES',
  'CATCHES',
  'RETRIES',
  'FALLS_BACK',
  'TESTED_BY',
  'EVIDENCED_BY',
  'UNRESOLVED_REFERENCE_TO',
];

describe('canonical subject vocabulary', () => {
  it.each(REQUIRED_SUBJECTS)('carries the %s family', (subject) => {
    expect(SYSTEM_SUBJECT_TYPES).toContain(subject);
  });

  it('has no duplicate names', () => {
    expect(new Set(SYSTEM_SUBJECT_TYPES).size).toBe(SYSTEM_SUBJECT_TYPES.length);
  });

  it('is sorted, so two builds enumerate it identically', () => {
    expect([...SYSTEM_SUBJECT_TYPES]).toEqual([...SYSTEM_SUBJECT_TYPES].sort());
  });
});

describe('canonical relationship vocabulary', () => {
  it.each(REQUIRED_RELATIONSHIPS)('carries the %s relationship', (relationship) => {
    expect(SYSTEM_RELATIONSHIP_TYPES).toContain(relationship);
  });

  it('has no duplicate names', () => {
    expect(new Set(SYSTEM_RELATIONSHIP_TYPES).size).toBe(SYSTEM_RELATIONSHIP_TYPES.length);
  });

  it('is sorted, so two builds enumerate it identically', () => {
    expect([...SYSTEM_RELATIONSHIP_TYPES]).toEqual([...SYSTEM_RELATIONSHIP_TYPES].sort());
  });

  it('carries no retired name, so one meaning never has two live names', () => {
    for (const retired of Object.keys(RETIRED_RELATIONSHIP_TYPES)) {
      expect(SYSTEM_RELATIONSHIP_TYPES).not.toContain(retired as SystemRelationshipType);
    }
  });
});

describe('retired relationship migration', () => {
  /**
   * `ROUTES_TO` used to mean four different things at once: a link a person
   * chooses, a push the code performs, a redirect that happens to them, and a
   * framework binding. A non-coder cannot act on a single word covering all
   * four, so the vocabulary now names them separately and the old name
   * migrates rather than lingering as a second spelling.
   */
  it('reads a stored ROUTES_TO as a redirect when the mechanism says so', () => {
    expect(migrateRelationshipType('ROUTES_TO', { mechanism: 'REDIRECT' })).toBe('REDIRECTS');
    expect(migrateRelationshipType('ROUTES_TO', { mechanism: 'PERMANENT_REDIRECT' })).toBe(
      'REDIRECTS',
    );
  });

  it('reads every other stored ROUTES_TO as a navigation', () => {
    expect(migrateRelationshipType('ROUTES_TO', { mechanism: 'LINK' })).toBe('NAVIGATES');
    expect(migrateRelationshipType('ROUTES_TO', {})).toBe('NAVIGATES');
    expect(migrateRelationshipType('ROUTES_TO', undefined)).toBe('NAVIGATES');
  });

  it('leaves a live name untouched', () => {
    expect(migrateRelationshipType('CONTAINS', undefined)).toBe('CONTAINS');
    expect(migrateRelationshipType('NAVIGATES', { mechanism: 'REDIRECT' })).toBe('NAVIGATES');
  });

  it('is deterministic, so the same stored edge always reads the same way', () => {
    const readings = Array.from({ length: 8 }, () =>
      migrateRelationshipType('ROUTES_TO', { mechanism: 'FORM_ACTION' }),
    );
    expect(new Set(readings).size).toBe(1);
  });
});

describe('one vocabulary, not two', () => {
  /**
   * The domain used to declare its own copies. It now re-exports the
   * contract's, and these assertions are what keep a well-meaning future edit
   * from reintroducing a second list that starts out identical and does not
   * stay that way.
   */
  it('exposes the contract arrays through the domain', () => {
    expect(domain.SYSTEM_SUBJECT_TYPES).toBe(SYSTEM_SUBJECT_TYPES);
    expect(domain.SYSTEM_RELATIONSHIP_TYPES).toBe(SYSTEM_RELATIONSHIP_TYPES);
  });
});
