/**
 * Folding the values a file spells out, and refusing the ones it does not.
 *
 * Static evaluation is the most dangerous thing this extractor does. Every
 * step of it moves a rendered string one hop further from text a reader can
 * check, and the failure mode is not a crash — it is a page that looks
 * finished and is wrong. So the rule is drawn tightly and in one place: a
 * value is folded only when *every* part of it is a literal the snapshot
 * declares, and the first part that is not turns the whole result into a
 * described placeholder rather than a half-filled string.
 *
 * Nothing here calls anything. There is no path from a repository expression
 * to an evaluated function: `+` on two proven strings is concatenation this
 * module performs on its own values, and a call expression is unresolvable by
 * construction rather than by omission.
 *
 * The scope a value resolves against is assembled by the caller from two
 * layers — the module's own `const` declarations, and the props a call site
 * passed in — so a component reads the same whether its title arrived as a
 * literal in its own file or as an attribute one level up.
 */
import { Node, SyntaxKind } from 'ts-morph';

import type { Snapshot } from './source-project';

/**
 * A value the source proves, or a named reason it does not.
 *
 * `JSX` carries nodes rather than a rendered result because children passed
 * through a prop have to be walked in the file that wrote them — their
 * evidence belongs to the call site, not to the component that received them.
 * `DYNAMIC` is a first-class answer, not a failure: it is how a prop whose
 * value only the running application has reaches the placeholder that says so.
 */
export type StaticValue =
  | {
      readonly kind: 'LITERAL';
      readonly value: string;
      readonly proven: boolean;
      /**
       * True when the source wrote a number.
       *
       * Values are carried as strings because the model stringifies
       * everything, but `+` means two different operations depending on this
       * flag, and losing it turns `{a + b}` with 2 and 3 into "23".
       */
      readonly numeric?: boolean;
    }
  | { readonly kind: 'ARRAY'; readonly items: readonly StaticValue[] }
  | { readonly kind: 'OBJECT'; readonly entries: ReadonlyMap<string, StaticValue> }
  | {
      readonly kind: 'JSX';
      readonly file: string;
      readonly nodes: readonly Node[];
      readonly scope: StaticScope;
    }
  | { readonly kind: 'DYNAMIC'; readonly description: string }
  /**
   * The App Router's `children` for a layout or template: the next layer of
   * the route, not JSX any file in scope wrote. It names a slot the extractor
   * fills, so wherever the layout forwards `children` — through a provider, a
   * shell component, `props.children` — the nested route lands exactly there.
   */
  | { readonly kind: 'ROUTE_SLOT'; readonly slotId: string };

export type StaticScope = ReadonlyMap<string, StaticValue>;

export const EMPTY_SCOPE: StaticScope = new Map();

/** How many entries of a statically declared collection are ever drawn. */
export const MAX_STATIC_REPETITION = 24;

const MAX_FOLDED_LENGTH = 2000;

export function literalValue(value: string, proven = false, numeric = false): StaticValue {
  return { kind: 'LITERAL', value, proven, numeric };
}

/** The same value, no longer claimed as written in place. */
function dereference(value: StaticValue | undefined): StaticValue | undefined {
  if (value?.kind !== 'LITERAL' || !value.proven) return value;
  return { kind: 'LITERAL', value: value.value, proven: false, numeric: value.numeric };
}

/**
 * The top-level constants of one file, by name.
 *
 * `const` only, and only when nothing in the file assigns to the name. The
 * keyword alone is close enough in practice, but a snapshot is untrusted input
 * and the assignment sweep costs one pass — a value folded from a binding the
 * file later rewrites would be a wrong string presented as a fact.
 */
export function moduleConstants(snapshot: Snapshot, file: string): StaticScope {
  const source = snapshot.parsed(file);
  if (!source) return EMPTY_SCOPE;

  const assigned = new Set<string>();
  for (const expression of source.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    const operator = expression.getOperatorToken().getText();
    if (!operator.endsWith('=') || ['===', '!==', '==', '!=', '<=', '>='].includes(operator)) continue;
    const left = expression.getLeft();
    if (Node.isIdentifier(left)) assigned.add(left.getText());
  }
  for (const unary of source.getDescendantsOfKind(SyntaxKind.PostfixUnaryExpression)) {
    assigned.add(unary.getOperand().getText());
  }

  const scope = new Map<string, StaticValue>();

  // A string or number enum is a lookup table the source spells out in full.
  for (const declaration of source.getEnums()) {
    const entries = new Map<string, StaticValue>();
    let complete = true;
    for (const member of declaration.getMembers()) {
      const initializer = member.getInitializer();
      const value = initializer ? evaluate(initializer, scope) : undefined;
      if (value?.kind !== 'LITERAL') {
        complete = false;
        break;
      }
      entries.set(member.getName(), value);
    }
    if (complete) scope.set(declaration.getName(), { kind: 'OBJECT', entries });
  }

  for (const statement of source.getVariableStatements()) {
    if (statement.getDeclarationKind() !== 'const') continue;
    for (const declaration of statement.getDeclarations()) {
      const name = declaration.getNameNode();
      const initializer = declaration.getInitializer();
      if (!initializer) continue;

      // `const { title, links } = SITE` — each name is the property it binds.
      if (Node.isObjectBindingPattern(name)) {
        const source = evaluate(initializer, scope);
        if (source?.kind !== 'OBJECT') continue;
        for (const element of name.getElements()) {
          const local = element.getNameNode();
          if (!Node.isIdentifier(local) || assigned.has(local.getText())) continue;
          const key = element.getPropertyNameNode()?.getText() ?? local.getText();
          const value = source.entries.get(key);
          if (value && value.kind !== 'DYNAMIC') scope.set(local.getText(), value);
        }
        continue;
      }

      if (!Node.isIdentifier(name)) continue;
      if (assigned.has(name.getText())) continue;
      const value = evaluate(initializer, scope);
      if (value && value.kind !== 'DYNAMIC') scope.set(name.getText(), value);
    }
  }

  return scope;
}

/** `a` overlaid by `b`; `b` wins, which is what makes a prop beat a constant. */
export function overlayScope(base: StaticScope, over: StaticScope): StaticScope {
  if (over.size === 0) return base;
  if (base.size === 0) return over;
  return new Map([...base, ...over]);
}

/**
 * What an expression proves, given a scope.
 *
 * Returns `undefined` rather than a `DYNAMIC` when the expression is simply
 * not a kind this module reads: the caller has richer wording for that case
 * from the expression text itself, and inventing a description here would
 * flatten every unreadable shape into the same sentence.
 */
export function evaluate(node: Node, scope: StaticScope): StaticValue | undefined {
  if (Node.isParenthesizedExpression(node)) return evaluate(node.getExpression(), scope);
  if (Node.isAsExpression(node)) return evaluate(node.getExpression(), scope);
  if (Node.isNonNullExpression(node)) return evaluate(node.getExpression(), scope);
  if (Node.isSatisfiesExpression(node)) return evaluate(node.getExpression(), scope);

  // JSX held in static data — `{ icon: <HomeIcon />, label: 'Home' }` — is
  // carried as JSX so the element that renders it draws the real thing.
  if (Node.isJsxElement(node) || Node.isJsxSelfClosingElement(node) || Node.isJsxFragment(node)) {
    return { kind: 'JSX', file: node.getSourceFile().getFilePath().replace(/^\//, ''), nodes: [node], scope };
  }

  if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.ExclamationToken) {
    const operand = evaluate(node.getOperand(), scope);
    const truth = truthOf(operand);
    return truth === undefined ? undefined : literalValue(String(!truth));
  }

  if (Node.isConditionalExpression(node)) {
    const truth = truthOf(evaluate(node.getCondition(), scope));
    if (truth === undefined) return undefined;
    return evaluate(truth ? node.getWhenTrue() : node.getWhenFalse(), scope);
  }

  if (Node.isBinaryExpression(node)) {
    const operator = node.getOperatorToken().getText();
    if (operator === '&&' || operator === '||' || operator === '??') {
      const left = evaluate(node.getLeft(), scope);
      if (operator === '??') {
        if (left === undefined) return undefined;
        const nullish = left.kind === 'LITERAL' && (left.value === 'null' || left.value === 'undefined');
        return nullish ? evaluate(node.getRight(), scope) : left;
      }
      const truth = truthOf(left);
      if (truth === undefined) return undefined;
      if (operator === '&&') return truth ? evaluate(node.getRight(), scope) : left;
      return truth ? left : evaluate(node.getRight(), scope);
    }
    if (['===', '!==', '==', '!='].includes(operator)) {
      const left = evaluate(node.getLeft(), scope);
      const right = evaluate(node.getRight(), scope);
      if (left?.kind !== 'LITERAL' || right?.kind !== 'LITERAL') return undefined;
      const equal = left.value === right.value && Boolean(left.numeric) === Boolean(right.numeric);
      return literalValue(String(operator.startsWith('=') ? equal : !equal));
    }
  }

  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return literalValue(node.getLiteralValue(), true);
  }
  if (Node.isNumericLiteral(node)) return literalValue(String(node.getLiteralValue()), true, true);
  if (Node.isTrueLiteral(node) || Node.isFalseLiteral(node)) {
    return literalValue(node.getText(), true);
  }

  // A value reached through a name is `RESOLVED`, never `PROVEN`: the reader
  // has to trust one hop of this extractor's reading — that the name means
  // what the declaration says — which a literal written in place does not ask
  // of them. The distinction survives all the way to the derivation badge.
  if (Node.isIdentifier(node)) return dereference(scope.get(node.getText()));

  if (Node.isPropertyAccessExpression(node)) {
    const target = evaluate(node.getExpression(), scope);
    if (target?.kind !== 'OBJECT') return undefined;
    return dereference(target.entries.get(node.getName()));
  }

  if (Node.isElementAccessExpression(node)) {
    const target = evaluate(node.getExpression(), scope);
    const argument = node.getArgumentExpression();
    if (!target || !argument) return undefined;
    const key = evaluate(argument, scope);
    if (key?.kind !== 'LITERAL') return undefined;
    if (target.kind === 'OBJECT') return dereference(target.entries.get(key.value));
    if (target.kind === 'ARRAY') {
      const index = Number.parseInt(key.value, 10);
      return Number.isInteger(index) ? dereference(target.items[index]) : undefined;
    }
    return undefined;
  }

  if (Node.isTemplateExpression(node)) {
    let text = node.getHead().getLiteralText();
    for (const span of node.getTemplateSpans()) {
      const part = evaluate(span.getExpression(), scope);
      if (part?.kind !== 'LITERAL') return undefined;
      text += part.value + span.getLiteral().getLiteralText();
      if (text.length > MAX_FOLDED_LENGTH) return undefined;
    }
    return literalValue(text);
  }

  if (Node.isBinaryExpression(node) && node.getOperatorToken().getText() === '+') {
    const left = evaluate(node.getLeft(), scope);
    const right = evaluate(node.getRight(), scope);
    if (left?.kind !== 'LITERAL' || right?.kind !== 'LITERAL') return undefined;

    // `+` is addition between two numbers and concatenation otherwise, and
    // the difference is not cosmetic: folding `2 + 3` to "23" produces a
    // number the source does not contain and labels it resolved.
    if (left.numeric && right.numeric) {
      const sum = Number(left.value) + Number(right.value);
      return Number.isFinite(sum) ? literalValue(String(sum), false, true) : undefined;
    }

    const value = left.value + right.value;
    return value.length > MAX_FOLDED_LENGTH ? undefined : literalValue(value);
  }

  if (Node.isArrayLiteralExpression(node)) {
    const items: StaticValue[] = [];
    for (const element of node.getElements()) {
      if (Node.isSpreadElement(element)) {
        const spread = evaluate(element.getExpression(), scope);
        if (spread?.kind !== 'ARRAY') return undefined;
        items.push(...spread.items);
        continue;
      }
      const item = evaluate(element, scope);
      // One unreadable element makes the whole collection unreadable. A
      // partially folded array would draw some rows and silently omit others,
      // which is the one outcome worse than drawing none of them.
      if (!item || item.kind === 'DYNAMIC') return undefined;
      items.push(item);
    }
    return { kind: 'ARRAY', items };
  }

  if (Node.isObjectLiteralExpression(node)) {
    const entries = new Map<string, StaticValue>();
    for (const property of node.getProperties()) {
      if (Node.isShorthandPropertyAssignment(property)) {
        const value = scope.get(property.getName());
        if (!value || value.kind === 'DYNAMIC') return undefined;
        entries.set(property.getName(), value);
        continue;
      }
      if (Node.isSpreadAssignment(property)) {
        const spread = evaluate(property.getExpression(), scope);
        if (spread?.kind !== 'OBJECT') return undefined;
        for (const [key, value] of spread.entries) entries.set(key, value);
        continue;
      }
      if (!Node.isPropertyAssignment(property)) return undefined;
      const initializer = property.getInitializer();
      if (!initializer) return undefined;
      const value = evaluate(initializer, scope);
      if (!value || value.kind === 'DYNAMIC') return undefined;
      entries.set(property.getName().replace(/^['"]|['"]$/g, ''), value);
    }
    return { kind: 'OBJECT', entries };
  }

  return undefined;
}

/**
 * Whether a folded value is truthy, by JavaScript's rules for the values this
 * module produces. Undefined when the value is not known.
 */
export function truthOf(value: StaticValue | undefined): boolean | undefined {
  if (!value || value.kind === 'DYNAMIC' || value.kind === 'ROUTE_SLOT') return undefined;
  if (value.kind !== 'LITERAL') return true;
  if (value.numeric) return Number(value.value) !== 0 && !Number.isNaN(Number(value.value));
  // Booleans are carried as the text `true`/`false`, so the string "false"
  // and the boolean are one value here; reading both as false is the
  // conservative choice, since a class or branch is then not claimed.
  return !['', 'false', 'null', 'undefined'].includes(value.value);
}

/** The proven string an expression folds to, or nothing. */
export function evaluateToString(
  node: Node,
  scope: StaticScope,
): { readonly value: string; readonly proven: boolean } | undefined {
  const value = evaluate(node, scope);
  return value?.kind === 'LITERAL' ? { value: value.value, proven: value.proven } : undefined;
}
