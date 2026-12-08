/**
 * The language's own operations, and what each one does to a value.
 *
 * A table rather than a chain of conditionals, because the alternative is what
 * this phase exists to avoid: `trim`, `toLowerCase` and `Number` all becoming
 * one vague "transforms" because nobody wanted to write the third `else if`.
 * Every entry names a specific supported operation and the sentence a reader
 * sees, so adding a construct is adding a row.
 *
 * Kept apart from the walk for the same reason the adapter matrix is: this is
 * vocabulary, and vocabulary depends on nothing.
 */
import type { DataFlowOperation } from '@procli/contracts';

export interface BuiltinSpec {
  readonly operation: DataFlowOperation;
  readonly label: string;
  readonly summary: string;
  readonly outputName: string;
  readonly typeName?: string;
}

export const STRING_BUILTINS: Readonly<Record<string, BuiltinSpec>> = {
  trim: {
    operation: 'NORMALIZATION',
    label: 'The source removes the spaces around this value',
    summary: 'whitespace trimmed',
    outputName: 'trimmed',
    typeName: 'string',
  },
  trimStart: {
    operation: 'NORMALIZATION',
    label: 'The source removes leading spaces from this value',
    summary: 'leading whitespace trimmed',
    outputName: 'trimmed',
    typeName: 'string',
  },
  trimEnd: {
    operation: 'NORMALIZATION',
    label: 'The source removes trailing spaces from this value',
    summary: 'trailing whitespace trimmed',
    outputName: 'trimmed',
    typeName: 'string',
  },
  toLowerCase: {
    operation: 'NORMALIZATION',
    label: 'The source converts this value to lower case',
    summary: 'converted to lower case',
    outputName: 'lowercased',
    typeName: 'string',
  },
  toUpperCase: {
    operation: 'NORMALIZATION',
    label: 'The source converts this value to upper case',
    summary: 'converted to upper case',
    outputName: 'uppercased',
    typeName: 'string',
  },
  normalize: {
    operation: 'NORMALIZATION',
    label: 'The source normalizes the text of this value',
    summary: 'text normalized',
    outputName: 'normalized',
    typeName: 'string',
  },
  replace: {
    operation: 'FORMATTING',
    label: 'The source replaces part of this value',
    summary: 'part of the text replaced',
    outputName: 'replaced',
    typeName: 'string',
  },
  replaceAll: {
    operation: 'FORMATTING',
    label: 'The source replaces part of this value',
    summary: 'part of the text replaced',
    outputName: 'replaced',
    typeName: 'string',
  },
  slice: {
    operation: 'FORMATTING',
    label: 'The source takes part of this value',
    summary: 'shortened',
    outputName: 'shortened',
  },
  padStart: {
    operation: 'FORMATTING',
    label: 'The source pads this value',
    summary: 'padded',
    outputName: 'padded',
    typeName: 'string',
  },
  toFixed: {
    operation: 'FORMATTING',
    label: 'The source formats this number to a fixed number of decimals',
    summary: 'formatted to fixed decimals',
    outputName: 'formatted',
    typeName: 'string',
  },
  split: {
    operation: 'FORMATTING',
    label: 'The source splits this value into a list',
    summary: 'split into a list',
    outputName: 'parts',
  },
  join: {
    operation: 'FORMATTING',
    label: 'The source joins this list into one piece of text',
    summary: 'joined into text',
    outputName: 'joined',
    typeName: 'string',
  },
  toISOString: {
    operation: 'FORMATTING',
    label: 'The source formats this date as text',
    summary: 'formatted as an ISO date',
    outputName: 'formatted',
    typeName: 'string',
  },
  map: {
    operation: 'MAPPING',
    label: 'The source converts every item in this list',
    summary: 'every item converted',
    outputName: 'mapped',
  },
  filter: {
    operation: 'FILTERING',
    label: 'The source keeps only some items of this list',
    summary: 'some items kept',
    outputName: 'filtered',
  },
  flatMap: {
    operation: 'MAPPING',
    label: 'The source converts every item in this list and flattens the result',
    summary: 'every item converted and flattened',
    outputName: 'mapped',
  },
  flat: {
    operation: 'MAPPING',
    label: 'The source flattens this list',
    summary: 'flattened',
    outputName: 'flattened',
  },
  find: {
    operation: 'FILTERING',
    label: 'The source picks one item out of this list',
    summary: 'one item picked out',
    outputName: 'found',
  },
  reduce: {
    operation: 'AGGREGATION',
    label: 'The source combines this list into one value',
    summary: 'combined into one value',
    outputName: 'total',
  },
  forEach: {
    operation: 'MAPPING',
    label: 'The source does something with every item in this list',
    summary: 'every item visited',
    outputName: 'items',
  },
  sort: {
    operation: 'MAPPING',
    label: 'The source sorts this list',
    summary: 'sorted',
    outputName: 'sorted',
  },
};

export const GLOBAL_BUILTINS: Readonly<Record<string, BuiltinSpec>> = {
  Number: {
    operation: 'PARSING',
    label: 'The source reads this value as a number',
    summary: 'read as a number',
    outputName: 'number',
    typeName: 'number',
  },
  parseInt: {
    operation: 'PARSING',
    label: 'The source reads this value as a whole number',
    summary: 'read as a whole number',
    outputName: 'number',
    typeName: 'number',
  },
  parseFloat: {
    operation: 'PARSING',
    label: 'The source reads this value as a decimal number',
    summary: 'read as a decimal number',
    outputName: 'number',
    typeName: 'number',
  },
  String: {
    operation: 'FORMATTING',
    label: 'The source reads this value as text',
    summary: 'read as text',
    outputName: 'text',
    typeName: 'string',
  },
  Boolean: {
    operation: 'PARSING',
    label: 'The source reads this value as true or false',
    summary: 'read as true or false',
    outputName: 'flag',
    typeName: 'boolean',
  },
  'JSON.stringify': {
    operation: 'SERIALIZATION',
    label: 'The source converts this value into JSON text',
    summary: 'converted to JSON text',
    outputName: 'json',
    typeName: 'string',
  },
  'JSON.parse': {
    operation: 'DESERIALIZATION',
    label: 'The source reads this JSON text back into a value',
    summary: 'read back from JSON text',
    outputName: 'parsed',
  },
  'Object.assign': {
    operation: 'OBJECT_MERGE',
    label: 'The source merges these objects together',
    summary: 'merged together',
    outputName: 'merged',
  },
  'Date.parse': {
    operation: 'PARSING',
    label: 'The source reads this value as a date',
    summary: 'read as a date',
    outputName: 'date',
  },
};

/**
 * A table lookup that cannot return something the table does not contain.
 *
 * `TABLE[name]` on an object literal reaches the prototype, so `toString`,
 * `valueOf`, `constructor` and `__proto__` all come back truthy from a table
 * that lists none of them. Every table in this feature is keyed by a name read
 * out of the analysed source — `order.id.toString()`, `<input type="constructor">`
 * — so the source chooses the key, and a method the table never listed was
 * being treated as a listed one.
 *
 * Every lookup against a source-supplied key goes through this.
 */
export function lookup<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}
