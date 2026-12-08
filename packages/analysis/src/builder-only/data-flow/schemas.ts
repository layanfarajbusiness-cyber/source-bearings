/**
 * Reading what a validation schema says about each field.
 *
 * A schema is the one place in a typical repository where the rules a value
 * has to satisfy are written down in full, so it is worth opening rather than
 * merely naming. What this reader produces is the field list and the rules
 * attached to each — `email` must be a string, must look like an email
 * address, must be at least one character — every one of them pinned to the
 * line that states it.
 *
 * Two limits are deliberate. It reads the schema *as written*: a schema
 * composed at run time from a configuration object is named and not expanded,
 * because expanding it would require running the composition. And it never
 * claims that validation happened — only that the source defines these rules
 * and calls this schema. Whether the call is reached at run time is not a
 * question static analysis answers.
 */
import { Node, SyntaxKind, type SourceFile as TsSourceFile } from 'ts-morph';
import { stableHash } from '@procli/shared/stable-hash';
import type { DataFlowConstraintDto, EvidenceRef } from '@procli/contracts';

import { evidenceForAstNode, type EvidenceContext } from './evidence';
import { DATA_FLOW_LIMITATIONS } from './data-flow.constants';

/** One field a schema declares, with the rules it states about it. */
export interface SchemaField {
  readonly name: string;
  /** `string`, `number`, `boolean`, `date`, `object`, `array`, or undefined. */
  readonly typeName?: string;
  /** False only where the schema proves optionality. Absent means not stated. */
  readonly optional?: boolean;
  readonly constraints: readonly DataFlowConstraintDto[];
  readonly evidence: readonly EvidenceRef[];
}

export interface SchemaShape {
  readonly name: string;
  readonly fields: readonly SchemaField[];
  readonly limitationCodes: readonly string[];
  readonly evidence: readonly EvidenceRef[];
}

/**
 * Method names on a schema field that state a rule rather than a type.
 *
 * Listed rather than matched by shape, because a schema library's fluent API
 * mixes rules (`min`, `email`) with combinators (`optional`, `nullable`) and
 * with escape hatches (`transform`, `refine`) that this reader must *not*
 * present as rules it understands.
 */
const RULE_METHODS: ReadonlySet<string> = new Set([
  'min',
  'max',
  'length',
  'email',
  'url',
  'uuid',
  'cuid',
  'regex',
  'gt',
  'gte',
  'lt',
  'lte',
  'int',
  'positive',
  'nonnegative',
  'startsWith',
  'endsWith',
  'includes',
  'trim',
  'toLowerCase',
  'toUpperCase',
  'datetime',
  'required',
  'matches',
  'oneOf',
]);

/** Combinators that make a field optional rather than adding a rule. */
const OPTIONAL_METHODS: ReadonlySet<string> = new Set(['optional', 'nullish', 'notRequired']);

/**
 * Rules whose first argument is the message, not a bound.
 *
 * `z.string().email('Enter a valid email address')` states no bound: the one
 * argument is the message the application shows. Reading it as the bound made
 * the rule read `email Enter a valid email address` everywhere it was shown or
 * compared, which puts a developer's sentence into a field-by-field
 * comparison — and makes two identical rules with different messages look like
 * two different rules.
 */
const BOUNDLESS_RULE_METHODS: ReadonlySet<string> = new Set([
  'email',
  'url',
  'uuid',
  'cuid',
  'int',
  'positive',
  'nonnegative',
  'trim',
  'toLowerCase',
  'toUpperCase',
  'datetime',
  'required',
]);

/** Methods whose effect is a transformation the schema performs, not a check. */
export const SCHEMA_TRANSFORM_METHODS: ReadonlySet<string> = new Set([
  'trim',
  'toLowerCase',
  'toUpperCase',
  'transform',
  'coerce',
  'default',
  'catch',
  'pipe',
]);

/** Base type constructors, by the library's own name for them. */
const TYPE_METHODS: ReadonlySet<string> = new Set([
  'string',
  'number',
  'boolean',
  'date',
  'bigint',
  'object',
  'array',
  'enum',
  'literal',
  'union',
  'record',
  'any',
  'unknown',
  'coerce',
]);

/**
 * The declaration a schema name refers to, in the file that uses it.
 *
 * Only a declaration in the same file or one import hop away. A schema reached
 * through three barrels is named and not expanded — the field rules it would
 * contribute are worth less than the risk of following the wrong `Schema`.
 */
export function findSchemaDeclaration(
  source: TsSourceFile,
  name: string,
): Node | undefined {
  for (const statement of source.getVariableStatements()) {
    for (const declaration of statement.getDeclarations()) {
      if (declaration.getName() !== name) continue;
      return declaration.getInitializer();
    }
  }
  return undefined;
}

/**
 * The fields and rules of an object schema.
 *
 * Returns the shape with a limitation code where the schema could be found but
 * not expanded — a schema built by a function call, say. That is a different
 * answer from a schema that was never found, and the caller renders them
 * differently.
 */
export function readSchemaShape(input: {
  readonly context: EvidenceContext;
  readonly path: string;
  readonly name: string;
  readonly declaration: Node;
}): SchemaShape {
  const { declaration, name, path, context } = input;
  const limitationCodes: string[] = [];

  const objectArgument = findObjectShapeArgument(declaration);

  if (!objectArgument) {
    return {
      name,
      fields: [],
      limitationCodes: [DATA_FLOW_LIMITATIONS.HELPER_BODY_NOT_ESTABLISHED],
      evidence: [
        evidenceForAstNode({
          context,
          path,
          node: declaration,
          label: `Validation schema \`${name}\` declared here`,
          symbolName: name,
          confidence: 'MEDIUM',
        }),
      ],
    };
  }

  const fields: SchemaField[] = [];

  for (const property of objectArgument.getProperties()) {
    if (Node.isSpreadAssignment(property)) {
      limitationCodes.push(DATA_FLOW_LIMITATIONS.SPREAD_NOT_RESOLVED);
      continue;
    }
    if (!Node.isPropertyAssignment(property)) continue;

    const key = literalPropertyName(property.getNameNode());
    if (key === undefined) {
      limitationCodes.push(DATA_FLOW_LIMITATIONS.DYNAMIC_PROPERTY_KEY);
      continue;
    }

    const initializer = property.getInitializer();
    if (!initializer) continue;

    fields.push(readField(key, initializer, { context, path, schemaName: name }));
  }

  return {
    name,
    fields,
    limitationCodes: [...new Set(limitationCodes)].sort(),
    evidence: [
      evidenceForAstNode({
        context,
        path,
        node: declaration,
        label: `Validation schema \`${name}\` declared here`,
        symbolName: name,
      }),
    ],
  };
}

/** The object literal a schema's shape is declared in, if the source writes one. */
function findObjectShapeArgument(declaration: Node): Node & { getProperties(): Node[] } | undefined {
  // `z.object({ … })`, `yup.object({ … })`, `v.object({ … })` — the first
  // object literal argument of a call whose leaf method is `object`.
  const calls = [
    ...(Node.isCallExpression(declaration) ? [declaration] : []),
    ...declaration.getDescendantsOfKind(SyntaxKind.CallExpression),
  ];

  for (const call of calls) {
    const expression = call.getExpression();
    const leaf = Node.isPropertyAccessExpression(expression)
      ? expression.getName()
      : Node.isIdentifier(expression)
        ? expression.getText()
        : undefined;
    if (leaf !== 'object' && leaf !== 'shape') continue;

    const [argument] = call.getArguments();
    if (argument && Node.isObjectLiteralExpression(argument)) {
      return argument as unknown as Node & { getProperties(): Node[] };
    }
  }

  return undefined;
}

function readField(
  name: string,
  initializer: Node,
  scope: { context: EvidenceContext; path: string; schemaName: string },
): SchemaField {
  const constraints: DataFlowConstraintDto[] = [];
  let typeName: string | undefined;
  let optional: boolean | undefined;

  // Walk the fluent chain from the outside in. `z.string().email().min(1)` is
  // a call whose expression is a property access on a call, so unwinding it
  // outermost-first visits `min`, then `email`, then `string`.
  let cursor: Node | undefined = initializer;

  while (cursor && Node.isCallExpression(cursor)) {
    const expression: Node = cursor.getExpression();
    if (!Node.isPropertyAccessExpression(expression)) break;

    const method = expression.getName();
    const args = cursor.getArguments();

    if (TYPE_METHODS.has(method) && typeName === undefined && method !== 'coerce') {
      typeName = method;
    }

    // `z.enum(['small', 'large'])` is the accepted set written down. It
    // arrives as a type method rather than a rule method, so without this the
    // one place the source states what a field may contain produced a type
    // called `enum` and nothing else.
    if (method === 'enum' || method === 'oneOf') {
      const members = arrayLiteralMembers(args[0]);
      if (members.length > 0) {
        constraints.push({
          id: `dfc_${stableHash(
            [scope.path, scope.schemaName, name, method, String(cursor.getStartLineNumber())].join(
              '::',
            ),
          )}`,
          rule: 'enum',
          value: members.join(','),
          mechanism: 'SCHEMA',
          derivation: 'PROVEN',
          evidence: [
            evidenceForAstNode({
              context: scope.context,
              path: scope.path,
              node: cursor,
              label: `\`${name}\` accepts one of a stated list in \`${scope.schemaName}\``,
              symbolName: `${scope.schemaName}.${name}`,
            }),
          ],
          limitationCodes: [],
        });
      }
    }

    if (OPTIONAL_METHODS.has(method)) optional = true;

    if (RULE_METHODS.has(method)) {
      constraints.push({
        // Hashed, not spelled out. An id built by joining the schema name, the
        // field and the rule is a readable sentence about the source, and an
        // id is the one field no projection narrows — it travelled whole to a
        // reader entitled to none of those three words.
        id: `dfc_${stableHash(
          [scope.path, scope.schemaName, name, method, String(cursor.getStartLineNumber())].join(
            '::',
          ),
        )}`,
        rule: method,
        value: BOUNDLESS_RULE_METHODS.has(method) ? undefined : literalArgumentText(args[0]),
        // The message the source defines, never one composed here. A rule with
        // no stated message has none, and inventing "Email is invalid" would
        // put words on screen that the application never shows.
        message: BOUNDLESS_RULE_METHODS.has(method)
          ? (stringArgument(args[0]) ?? messageFromOptions(args[0]))
          : (stringArgument(args[1]) ?? messageFromOptions(args[1]) ?? messageFromOptions(args[0])),
        mechanism: 'SCHEMA',
        derivation: 'PROVEN',
        evidence: [
          evidenceForAstNode({
            context: scope.context,
            path: scope.path,
            node: cursor,
            label: `\`${name}\` must satisfy \`${method}\` in \`${scope.schemaName}\``,
            symbolName: `${scope.schemaName}.${name}`,
          }),
        ],
        limitationCodes: [],
      });
    }

    cursor = expression.getExpression();
  }

  return {
    name,
    typeName,
    optional,
    // Outermost-first walking produced them in reverse source order; reversing
    // restores the order a reader sees in the file.
    constraints: constraints.reverse(),
    evidence: [
      evidenceForAstNode({
        context: scope.context,
        path: scope.path,
        node: initializer,
        label: `\`${name}\` declared in \`${scope.schemaName}\``,
        symbolName: `${scope.schemaName}.${name}`,
      }),
    ],
  };
}

/** The property name, when the source writes a literal one. */
export function literalPropertyName(nameNode: Node): string | undefined {
  if (Node.isIdentifier(nameNode)) return nameNode.getText();
  if (Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) {
    return nameNode.getLiteralText();
  }
  if (Node.isNumericLiteral(nameNode)) return nameNode.getText();
  return undefined;
}

/**
 * The string members of an array literal, where every member is one.
 *
 * All or nothing: a list holding one spread or one computed member is a list
 * whose contents the source does not state here, and reporting the members it
 * does state would present a partial set as the accepted set — which is how a
 * comparison ends up calling a valid value unaccepted.
 */
function arrayLiteralMembers(argument: Node | undefined): string[] {
  if (!argument || !Node.isArrayLiteralExpression(argument)) return [];

  const members: string[] = [];
  for (const element of argument.getElements()) {
    if (!Node.isStringLiteral(element)) return [];
    members.push(element.getLiteralText());
  }
  return members;
}

function literalArgumentText(argument: Node | undefined): string | undefined {
  if (!argument) return undefined;
  if (Node.isNumericLiteral(argument)) return argument.getText();
  if (Node.isStringLiteral(argument)) return argument.getLiteralText();
  if (Node.isRegularExpressionLiteral(argument)) return argument.getText();
  return undefined;
}

function stringArgument(argument: Node | undefined): string | undefined {
  if (argument && Node.isStringLiteral(argument)) return argument.getLiteralText();
  return undefined;
}

/** `z.string().min(1, { message: 'Required' })` — the message inside the options. */
function messageFromOptions(argument: Node | undefined): string | undefined {
  if (!argument || !Node.isObjectLiteralExpression(argument)) return undefined;

  for (const property of argument.getProperties()) {
    if (!Node.isPropertyAssignment(property)) continue;
    if (literalPropertyName(property.getNameNode()) !== 'message') continue;
    return stringArgument(property.getInitializer());
  }
  return undefined;
}
