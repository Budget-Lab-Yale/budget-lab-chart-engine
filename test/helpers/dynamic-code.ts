// The AST scan for dynamic code (`eval`, `Function`, `new Function`) behind the CSP invariant in
// AGENTS.md, shared by test/invariants-scan.test.ts (src/ and standalone pages' inline scripts) and
// test/standalone-bundle.test.ts (every module esbuild puts in live.js or validate.js). An AST, not a text
// search, so comments that name `eval` (src/spec/expr.ts explains why it is not used) do not trip it.
import ts from "typescript";

const GLOBALS = new Set(["globalThis", "window", "self", "global"]);

/** `(eval)`, `(0, eval)`, `eval as any` all call the same global. */
function unwrap(e: ts.Expression): ts.Expression {
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.CommaToken) e = e.right;
    else return e;
  }
}

/** `eval(...)`, `Function(...)`, `new Function(...)`, also reached through a global object
 *  (`globalThis.eval`, `window["Function"]`). A method merely named `eval` on another object is not
 *  dynamic code and is not flagged. */
export function dynamicCodeSites(sf: ts.SourceFile): string[] {
  const hits: string[] = [];
  const onGlobal = (e: ts.Expression) => {
    const r = unwrap(e);
    return ts.isIdentifier(r) && GLOBALS.has(r.text);
  };
  const calleeName = (callee: ts.Expression): string | undefined => {
    const e = unwrap(callee);
    if (ts.isIdentifier(e)) return e.text;
    if (ts.isPropertyAccessExpression(e) && onGlobal(e.expression)) return e.name.text;
    if (ts.isElementAccessExpression(e) && onGlobal(e.expression) &&
        ts.isStringLiteralLike(e.argumentExpression)) return e.argumentExpression.text;
    return undefined;
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const name = calleeName(node.expression);
      if (name === "eval" || name === "Function") {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        hits.push(`${name} at line ${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}
