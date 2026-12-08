/**
 * The Application Knowledge Graph.
 *
 * One facade over the canonical System Model, in the vocabulary Builder Only
 * speaks. Every Builder Only workstream reads the application through here;
 * none of them reads the System Model directly, and none of them defines a
 * second route, evidence or derivation type of its own.
 */

export * from './graph';
export * from './invariants';
export * from './coverage';
export * from './page';
export * from './experience';
export * from './data-flow';
export * from './gaps';
