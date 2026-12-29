/**
 * What may be missing. `PRICE[i]` of a record the script wrote has the type `number`, whatever `i` is, and is undefined for
 * a key it has not got; so TypeScript says nothing where such a value is kept in a name, and nor does the name's type. This
 * finds the names a script asks about all the same: `asks`, whether somewhere what a name holds stands before a `??` or is
 * compared with undefined, there or by another name it went to; `may`, whether what an expression gives can be missing. A
 * name of which both hold is kept with whether it is there beside it (`declareMaybe` in structured.ts); one that is never
 * asked about stays the number alone, 0 for what is missing.
 */
import type TS from "typescript";
import { declarationOf } from "./hoist";

/** What takes a value off a list or finds one in it, and gives undefined where there is none. */
const TAKES: ReadonlySet<string> = new Set(["get", "at", "pop", "shift", "find", "findLast"]);

type Fn = TS.SignatureDeclaration & { body?: TS.Node };

export class Missing {
  private readonly ts: typeof TS;
  private readonly checker: TS.TypeChecker;
  private readonly files: readonly TS.SourceFile[];
  /** Every identifier of the script by its text: which of them name a declaration is asked of those alone. */
  private byText: Map<string, TS.Identifier[]> | undefined;
  private readonly asked = new Map<TS.Node, boolean>();
  private readonly mayBe = new Map<TS.Node, boolean>();

  constructor(ts: typeof TS, checker: TS.TypeChecker, files: readonly TS.SourceFile[]) {
    this.ts = ts;
    this.checker = checker;
    this.files = files;
  }

  /** `x`, `(x)`, `x!`, `x as T`: the wrappers that change nothing of what is there. */
  private unwrap(e: TS.Node): TS.Node {
    const { ts } = this;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    return e;
  }

  private nullish(type: TS.Type): boolean {
    return (type.isUnion() ? type.types : [type]).some((t) => (t.flags & (this.ts.TypeFlags.Null | this.ts.TypeFlags.Undefined)) !== 0);
  }

  /** Every use of what `d` declares, but for its own name. */
  private uses(d: TS.Node): TS.Identifier[] {
    const { ts } = this, name = (d as { name?: TS.Node }).name;
    if (!name || !ts.isIdentifier(name)) return [];
    if (!this.byText) {
      const all = this.byText = new Map<string, TS.Identifier[]>();
      const walk = (n: TS.Node): void => {
        if (ts.isIdentifier(n)) { const had = all.get(n.text); if (had) had.push(n); else all.set(n.text, [n]); }
        ts.forEachChild(n, walk);
      };
      this.files.forEach(walk);
    }
    return (this.byText.get(name.text) ?? []).filter((id) => id !== name && declarationOf(ts, this.checker, id) === d);
  }

  /** The function something stands in. */
  private functionOf(n: TS.Node): Fn | undefined {
    let on: TS.Node | undefined = n.parent;
    while (on && !this.ts.isFunctionLike(on)) on = on.parent;
    return on as Fn | undefined;
  }

  /** The function of the script a call runs. */
  runs(call: TS.CallLikeExpression): Fn | undefined {
    const d = this.checker.getResolvedSignature(call)?.declaration;
    return d && this.ts.isFunctionLike(d) && !!(d as Fn).body && !d.getSourceFile().isDeclarationFile ? d as Fn : undefined;
  }

  /** The calls of a function of the script. */
  private calls(fn: Fn): TS.CallExpression[] {
    const { ts } = this, named = (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent) ? fn.parent : fn;
    const out: TS.CallExpression[] = [];
    for (const id of this.uses(named)) {
      const on = ts.isPropertyAccessExpression(id.parent) && id.parent.name === id ? id.parent : id;
      if (ts.isCallExpression(on.parent) && on.parent.expression === on) out.push(on.parent);
    }
    return out;
  }

  /** What a function gives, at each of its returns. */
  private returns(fn: Fn): TS.Expression[] {
    const { ts } = this, out: TS.Expression[] = [];
    if (!fn.body) return out;
    if (!ts.isBlock(fn.body)) return [fn.body as TS.Expression];
    const walk = (n: TS.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
      ts.forEachChild(n, walk);
    };
    ts.forEachChild(fn.body, walk);
    return out;
  }

  /**
   * An answer that may lead back to itself (`a = b; b = a`), kept once it is known: a yes at once, a no when the whole
   * search it is part of came to none, since what was being asked further up counts as a no until then.
   */
  private find(known: Map<TS.Node, boolean>, n: TS.Node, look: () => boolean): boolean {
    const had = known.get(n) ?? (this.open.get(known)?.has(n) ? false : undefined);
    if (had !== undefined) return had;
    const top = !this.open.has(known), seen = this.open.get(known) ?? new Set<TS.Node>();
    if (top) this.open.set(known, seen);
    seen.add(n);
    let out = false;
    try { out = look(); } finally { if (top) this.open.delete(known); }
    if (out) known.set(n, true);
    else if (top) for (const x of seen) if (!known.has(x)) known.set(x, false);
    return out;
  }
  private readonly open = new Map<Map<TS.Node, boolean>, Set<TS.Node>>();

  /** Whether the script asks, anywhere, if what this name holds is there. */
  asks(d: TS.Node): boolean {
    return this.find(this.asked, d, () => this.uses(d).some((id) => this.askedAt(id.parent && this.ts.isPropertyAccessExpression(id.parent) && id.parent.name === id ? id.parent : id)));
  }

  /** The same of a name for a row (`const t = rows[i]`), which `t?.cost`, `if (t)` and `!t` ask about too. */
  asksRow(d: TS.Node): boolean {
    const { ts } = this, k = ts.SyntaxKind;
    return this.uses(d).some((id) => {
      let on: TS.Node = id;
      while (ts.isParenthesizedExpression(on.parent)) on = on.parent;
      const p = on.parent;
      return ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === on && !!p.questionDotToken)
        || ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === on) || ((ts.isConditionalExpression(p) || ts.isForStatement(p)) && p.condition === on)
        || (ts.isPrefixUnaryExpression(p) && p.operator === k.ExclamationToken) || (ts.isBinaryExpression(p) && (p.operatorToken.kind === k.AmpersandAmpersandToken || p.operatorToken.kind === k.BarBarToken)) || this.askedAt(on);
    });
  }

  /** Whether what a call of this function gives is asked about, at any of them. */
  asksResult(fn: TS.Node): boolean {
    return this.find(this.asked, fn, () => this.calls(fn as Fn).some((c) => this.askedAt(c)));
  }

  /** Whether an expression is asked about where it stands, or by what it is given to. */
  askedAt(e: TS.Node): boolean {
    const { ts } = this, p = e.parent;
    if (!p) return false;
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isTypeAssertionExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p) || ts.isAwaitExpression(p)) return this.askedAt(p);
    if (ts.isBinaryExpression(p)) {
      const k = ts.SyntaxKind, op = p.operatorToken.kind, left = p.left === e;
      if (op === k.QuestionQuestionToken) return left || this.askedAt(p);
      if (op === k.QuestionQuestionEqualsToken) return left || this.asksTarget(p.left) || this.askedAt(p);
      if (op === k.EqualsToken) return !left && (this.asksTarget(p.left) || this.askedAt(p));
      if (op === k.EqualsEqualsToken || op === k.EqualsEqualsEqualsToken || op === k.ExclamationEqualsToken || op === k.ExclamationEqualsEqualsToken) return this.nullish(this.checker.getTypeAtLocation(p.right)) || this.nullish(this.checker.getTypeAtLocation(p.left));
      return !left && (op === k.AmpersandAmpersandToken || op === k.BarBarToken || op === k.CommaToken) && this.askedAt(p);
    }
    // `name?.toUpperCase() ?? "none"`: what the chain gives is nothing where the name is.
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === e && p.questionDotToken) {
      let whole: TS.Node = p;
      while ((ts.isPropertyAccessExpression(whole.parent) || ts.isElementAccessExpression(whole.parent) || ts.isCallExpression(whole.parent)) && whole.parent.expression === whole) whole = whole.parent;
      return this.askedAt(whole);
    }
    if (ts.isConditionalExpression(p)) return p.condition !== e && this.askedAt(p);
    if (ts.isVariableDeclaration(p)) return p.initializer === e && ts.isIdentifier(p.name) && (this.nullish(this.checker.getTypeAtLocation(p.name)) || this.asks(p));
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === e)) {
      const fn = ts.isReturnStatement(p) ? this.functionOf(p) : p;
      return !!fn && this.asksResult(fn);
    }
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.includes(e as TS.Expression)) {
      const to = this.runs(p)?.parameters[p.arguments.indexOf(e as TS.Expression)];
      return !!to && !to.dotDotDotToken && (!!to.initializer || !!to.questionToken || this.nullish(this.checker.getTypeAtLocation(to.name)) || this.asks(to));
    }
    if (ts.isPropertyAssignment(p) && p.initializer === e) return this.asks(p) || this.asksField(p.name);
    if (ts.isShorthandPropertyAssignment(p) && p.name === e) return this.asks(p) || this.asksField(p.name);
    return ts.isSwitchStatement(p) && (this.nullish(this.checker.getTypeAtLocation(e)) || p.caseBlock.clauses.some((c) => ts.isCaseClause(c) && this.nullish(this.checker.getTypeAtLocation(c.expression))));
  }

  /** The same of a field of a record or an instance, by its name where it is written. */
  private asksField(name: TS.Node): boolean {
    const literal = name.parent.parent, type = this.ts.isObjectLiteralExpression(literal) ? this.checker.getContextualType(literal) : undefined;
    const d = this.ts.isIdentifier(name) ? type?.getProperty(name.text)?.valueDeclaration : undefined;
    return !!d && this.asks(d);
  }

  /** Whether what is assigned to a name is asked about. */
  private asksTarget(to: TS.Expression): boolean {
    const { ts } = this, u = this.unwrap(to);
    if (this.nullish(this.checker.getTypeAtLocation(to))) return true;
    const id = ts.isIdentifier(u) ? u : ts.isPropertyAccessExpression(u) && ts.isIdentifier(u.name) ? u.name : undefined;
    const d = id && declarationOf(ts, this.checker, id);
    return !!d && !d.getSourceFile().isDeclarationFile && this.asks(d);
  }

  /** Whether what an expression gives may be missing: a look-up, what is taken off a list, a name that was given one. */
  may(x: TS.Node): boolean {
    const { ts } = this, e = this.unwrap(x), k = ts.SyntaxKind;
    if (e.kind === k.NullKeyword || (ts.isIdentifier(e) && e.text === "undefined")) return true;
    if (ts.isElementAccessExpression(e)) return true;
    if (ts.isAwaitExpression(e)) return this.may(e.expression);
    if (ts.isConditionalExpression(e)) return this.may(e.whenTrue) || this.may(e.whenFalse);
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      return (op === k.QuestionQuestionToken || op === k.AmpersandAmpersandToken || op === k.BarBarToken || op === k.EqualsToken || op === k.CommaToken) && this.may(e.right);
    }
    if (ts.isCallExpression(e)) {
      const fn = this.runs(e);
      if (fn) return this.mayGive(fn);
      return (ts.isPropertyAccessExpression(e.expression) && (TAKES.has(e.expression.name.text) || !!e.expression.questionDotToken)) || this.nullish(this.checker.getTypeAtLocation(e));
    }
    if (ts.isPropertyAccessExpression(e)) {
      if (this.nullish(this.checker.getTypeAtLocation(e)) || (e.flags & ts.NodeFlags.OptionalChain && this.may(e.expression))) return true;
      const d = ts.isIdentifier(e.name) ? declarationOf(ts, this.checker, e.name) : undefined;
      return !!d && !d.getSourceFile().isDeclarationFile && this.mayHold(d);
    }
    if (!ts.isIdentifier(e)) return false;
    if (this.nullish(this.checker.getTypeAtLocation(e))) return true;
    const d = declarationOf(ts, this.checker, e);
    return !!d && this.mayHold(d);
  }

  /** Whether a call of a function may give nothing. */
  mayGive(fn: TS.Node): boolean {
    return this.find(this.mayBe, fn, () => this.returns(fn as Fn).some((r) => this.may(r)));
  }

  /** Whether a name may be given what is missing: where it is declared, by an assignment, or at a call. */
  mayHold(d: TS.Node): boolean {
    return this.find(this.mayBe, d, () => this.given(d));
  }
  private given(d: TS.Node): boolean {
    const { ts } = this;
    let out = false;
    const init = (d as { initializer?: TS.Node }).initializer;
    if (ts.isParameter(d)) {
      const fn = d.parent as Fn, i = fn.parameters.indexOf(d);
      out = !!d.questionToken || this.nullish(this.checker.getTypeAtLocation(d.name)) || (!init && this.calls(fn).some((c) => !!c.arguments[i] && this.may(c.arguments[i])));
    } else if (ts.isBindingElement(d)) out = !init && ts.isArrayBindingPattern(d.parent);
    else if (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) out = !!init && this.may(init);
    else if (ts.isShorthandPropertyAssignment(d)) out = this.may(d.name);
    out ||= !(ts.isVariableDeclaration(d) && (d.parent.flags & ts.NodeFlags.Const)) && this.uses(d).some((id) => {
      const to = ts.isPropertyAccessExpression(id.parent) && id.parent.name === id ? id.parent : id, p = to.parent;
      return ts.isBinaryExpression(p) && p.left === to && (p.operatorToken.kind === ts.SyntaxKind.EqualsToken || p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken) && this.may(p.right);
    });
    return out;
  }

  /** Whether a name is to be kept with whether it is there: it may not be, and the script asks. */
  lost(d: TS.Node): boolean {
    return this.asks(d) && this.mayHold(d);
  }
}
