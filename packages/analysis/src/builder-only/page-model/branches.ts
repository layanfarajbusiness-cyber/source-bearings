/**
 * Every shape a component can return, and the condition that reaches it.
 *
 * A React component is written as one function and rendered as one of several
 * pages. The early return for the loading case, the `if` that returns a
 * permission notice, the `switch` over a status — each of those is a distinct
 * thing a builder's users see, and only one of them is ever on screen at once.
 *
 * The obvious readings are both wrong. Drawing the first return and stopping
 * loses every other view of the route, silently, exactly where the page is
 * most interesting. Drawing all of them at once composes a page the
 * application can never be in. So each returning branch becomes a *state*: all
 * of them are reachable from the state selector, and no two are drawn
 * together.
 *
 * The guard is read from the syntax that encloses the return — which `if` arm
 * it sits in, which `case` it belongs to — rather than from the return itself.
 * That is the only part a reader can check against the file, and it is what
 * lets the interface say "the source returns this when `isLoading`" instead of
 * "branch 2".
 */
import { Node, SyntaxKind } from 'ts-morph';

/** One thing a component returns, with the conditions that lead to it. */
export interface ReturningBranch {
  /** The outermost JSX of this return. */
  readonly root: Node;
  /** Conditions that must hold, as written, outermost first. Empty for the fall-through. */
  readonly conditions: readonly string[];
  /** True when this is the branch taken if no earlier guard matched. */
  readonly fallThrough: boolean;
  /** Source order, which is the order the framework evaluates the guards in. */
  readonly order: number;
}

const CONDITION_LIMIT = 100;

function conditionText(node: Node): string {
  const text = node.getText().replace(/\s+/g, ' ').trim();
  return text.length > CONDITION_LIMIT ? `${text.slice(0, CONDITION_LIMIT - 1)}…` : text;
}

/** The function-like node a declaration carries, if any. */
export function functionOf(declaration: Node): Node | undefined {
  const candidates = [
    declaration,
    Node.isVariableDeclaration(declaration) ? declaration.getInitializer() : undefined,
    Node.isExportAssignment(declaration) ? declaration.getExpression() : undefined,
  ].filter((node): node is Node => node !== undefined);

  for (const candidate of candidates) {
    if (
      Node.isFunctionDeclaration(candidate) ||
      Node.isArrowFunction(candidate) ||
      Node.isFunctionExpression(candidate)
    ) {
      return candidate;
    }
  }
  return undefined;
}

function isFunctionLike(node: Node): boolean {
  return (
    Node.isFunctionDeclaration(node) ||
    Node.isArrowFunction(node) ||
    Node.isFunctionExpression(node) ||
    Node.isMethodDeclaration(node)
  );
}

/** The outermost JSX nodes of an expression: siblings, never nested pairs. */
export function outermostJsxIn(node: Node): Node[] {
  const all = [
    ...node.getDescendantsOfKind(SyntaxKind.JsxElement),
    ...node.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
    ...node.getDescendantsOfKind(SyntaxKind.JsxFragment),
  ].sort((left, right) => left.getPos() - right.getPos());

  if (Node.isJsxElement(node) || Node.isJsxSelfClosingElement(node) || Node.isJsxFragment(node)) {
    all.unshift(node);
  }

  return all.filter(
    (candidate) =>
      !all.some(
        (other) =>
          other !== candidate &&
          other.getPos() <= candidate.getPos() &&
          other.getEnd() >= candidate.getEnd(),
      ),
  );
}

/**
 * The guards enclosing one statement, read from its ancestors.
 *
 * An `else` arm is recorded as the negation of its own `if`, and a `case` as
 * an equality against the switch subject. Both are the expression as written,
 * never a paraphrase: the plain-language reading is composed later, and
 * composing it here would leave nothing to check it against.
 */
function guardsFor(statement: Node, stop: Node): string[] {
  const conditions: string[] = [];

  let current: Node | undefined = statement;
  let child: Node | undefined;

  while (current && current !== stop) {
    if (Node.isIfStatement(current) && child) {
      const elseArm = current.getElseStatement();
      const inElse = elseArm !== undefined && elseArm === child;
      const text = conditionText(current.getExpression());
      conditions.unshift(inElse ? `!(${text})` : text);
    }

    if (Node.isCaseClause(current)) {
      const parent = current.getParentIfKind(SyntaxKind.CaseBlock)?.getParentIfKind(
        SyntaxKind.SwitchStatement,
      );
      if (parent) {
        conditions.unshift(
          `${conditionText(parent.getExpression())} === ${conditionText(current.getExpression())}`,
        );
      }
    }

    if (Node.isDefaultClause(current)) {
      const parent = current.getParentIfKind(SyntaxKind.CaseBlock)?.getParentIfKind(
        SyntaxKind.SwitchStatement,
      );
      if (parent) conditions.unshift(`no other \`${conditionText(parent.getExpression())}\` case`);
    }

    child = current;
    current = current.getParent();
  }

  return conditions;
}

/**
 * Every branch of a component that draws something.
 *
 * Returns at most `limit` branches. The cap is what stops a component with a
 * dozen independent guards producing a combinatorial state list nobody can
 * read; the caller reports the truncation rather than hiding it.
 */
export function returningBranches(declaration: Node, limit: number): {
  readonly branches: readonly ReturningBranch[];
  readonly truncated: boolean;
} {
  const fn = functionOf(declaration);
  const scopeRoot = fn ?? declaration;

  const found: ReturningBranch[] = [];

  const add = (root: Node, conditions: readonly string[], fallThrough: boolean): void => {
    found.push({ root, conditions, fallThrough, order: found.length });
  };

  /** A returned `a ? <X/> : <Y/>` is two branches, not one element with two halves. */
  const addExpression = (expression: Node, conditions: readonly string[]): void => {
    if (Node.isParenthesizedExpression(expression)) {
      addExpression(expression.getExpression(), conditions);
      return;
    }

    if (Node.isConditionalExpression(expression)) {
      const test = conditionText(expression.getCondition());
      addExpression(expression.getWhenTrue(), [...conditions, test]);
      addExpression(expression.getWhenFalse(), [...conditions, `!(${test})`]);
      return;
    }

    const roots = outermostJsxIn(expression);
    if (roots.length === 0) return;
    // Sibling roots of one return are one view, so they share a branch through
    // a fragment-like grouping: the first carries the guard and the rest
    // follow it in source order.
    for (const root of roots) add(root, conditions, conditions.length === 0);
  };

  if (fn && Node.isArrowFunction(fn)) {
    const body = fn.getBody();
    if (!Node.isBlock(body)) {
      addExpression(body, []);
      return { branches: found.slice(0, limit), truncated: found.length > limit };
    }
  }

  const returns = scopeRoot
    .getDescendantsOfKind(SyntaxKind.ReturnStatement)
    .filter((statement) => {
      let parent: Node | undefined = statement.getParent();
      while (parent !== undefined && parent !== scopeRoot) {
        if (isFunctionLike(parent)) return false;
        parent = parent.getParent();
      }
      return parent === scopeRoot;
    })
    .sort((left, right) => left.getPos() - right.getPos());

  for (const statement of returns) {
    const expression = statement.getExpression();
    if (!expression) continue;
    addExpression(expression, guardsFor(statement, scopeRoot));
  }

  if (found.length === 0) {
    // No return statement of this function's own renders JSX. Falling back to
    // the whole declaration keeps a component written in a shape this reader
    // does not know from vanishing; it is drawn, and it is drawn as one view.
    for (const root of outermostJsxIn(scopeRoot)) add(root, [], true);
  }

  return { branches: found.slice(0, limit), truncated: found.length > limit };
}
