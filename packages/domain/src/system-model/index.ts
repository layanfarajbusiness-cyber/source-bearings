/**
 * The system-model domain.
 *
 * Pure, deterministic rules for "How is the system built?": evidence and claim
 * resolution, canonical identity, relationship eligibility, graph construction,
 * journey assembly, per-page inventory rules, model freshness and role
 * projections.
 *
 * The invariant running through all of it: no claim is presented as stronger
 * than its evidence. An import is not a call, a declaration is not source, a
 * runtime observation is not every path, and an unresolved target stays
 * unresolved rather than being guessed to make a graph look complete.
 */

export * from './source.types';
export * from './claims';
export * from './identity';
export * from './relationships';
export * from './experience';
export * from './graph';
export * from './impact';
export * from './canvas-views';
export * from './questions';
export * from './trace';
export * from './journeys';
export * from './inventories';
export * from './freshness';
export * from './visibility';
export * from './ports';
export * from './store';
export * from './comparison';

/**
 * The logic version behind every system projection.
 *
 * Bump it when a rule changes. Stored projections carry it, so a read model
 * built by older logic is rebuilt rather than served.
 */
export const SYSTEM_MODEL_LOGIC_VERSION = '1.1.0';
