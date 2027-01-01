/**
 * What may be missing. `PRICE[i]` of a record the script wrote has the type `number`, whatever `i` is, and is undefined for
 * a key it has not got; so TypeScript says nothing where such a value is kept in a name, and nor does the name's type. This
 * finds the names a script asks about all the same: `asks`, whether somewhere what a name holds stands before a `??` or is
 * compared with undefined, there or by another name it went to; `may`, whether what an expression gives can be missing. A
 * name of which both hold is kept with whether it is there beside it (`declareMaybe` in structured.ts); one that is never
 * asked about stays the number alone, 0 for what is missing.
 *
 * `may` is no only where that is sure: what it cannot tell may be missing, and is refused where it is asked about and
 * nothing beside it says (`leaf` in structured.ts). Fields and methods go by their names, whichever class or type has them.
 */
import type TS from "typescript";
import { declarationOf } from "./hoist";

/** What takes a value off a list or finds one in it, and gives undefined where there is none. */
const TAKES: ReadonlySet<string> = new Set(["get", "at", "pop", "shift", "find", "findLast"]);
/** What gives a list of what was in the one it is asked of. */
const SAME_ITEMS: ReadonlySet<string> = new Set(["filter", "slice", "sort", "toSorted", "reverse", "toReversed", "splice", "toSpliced", "with"]);
/** What a function handed to one of these is given first: an item of the list. */
const EACH: ReadonlySet<string> = new Set(["forEach", "map", "flatMap", "filter", "some", "every", "find", "findLast", "findIndex", "findLastIndex"]);

type Fn = TS.SignatureDeclaration & { body?: TS.Node };

export class Missing {
  private readonly ts: typeof TS;
  private readonly checker: TS.TypeChecker;
  private readonly files: readonly TS.SourceFile[];
  /** Whether this is about what goes into a list, where a place of another list and `x!` are taken to be there (`xs[i] = xs[j]`). */
  private readonly put: boolean;
  /** Every identifier of the script by its text: which of them name a declaration is asked of those alone. And every `new` and `super(…)`. */
  private byText: Map<string, TS.Identifier[]> | undefined;
  private readonly made: (TS.NewExpression | TS.CallExpression)[] = [];
  private readonly asked = new Map<TS.Node, boolean>();
  private readonly mayBe = new Map<TS.Node, boolean>();
  private readonly inLists = new Map<TS.Node, boolean>();
  private readonly puts: Missing;
  /** Whether this is about names whose type says that they are there, and which are asked about under such a name (`says`). */
  private readonly bare: boolean;
  private readonly bares: Missing;
  /** Whether a field is only what its own type or class has under the name (`itself`). */
  private readonly own: boolean;
  private readonly owns: Missing;

  constructor(ts: typeof TS, checker: TS.TypeChecker, files: readonly TS.SourceFile[], put = false, bare = false, own = false) {
    this.ts = ts;
    this.checker = checker;
    this.files = files;
    this.put = put;
    this.bare = bare;
    this.puts = put || bare ? this : new Missing(ts, checker, files, true);
    this.bares = put || bare ? this : new Missing(ts, checker, files, false, true);
    this.own = own;
    this.owns = put || bare || own ? this : new Missing(ts, checker, files, false, false, true);
  }

  /** `x`, `(x)`, `x!`, `x as T`: the wrappers that change nothing of what is there. */
  private unwrap(e: TS.Node): TS.Node {
    const { ts } = this;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || (ts.isNonNullExpression(e) && !this.put) || ts.isSatisfiesExpression(e)) e = e.expression;
    return e;
  }

  private nullish(type: TS.Type): boolean {
    return (type.isUnion() ? type.types : [type]).some((t) => (t.flags & (this.ts.TypeFlags.Null | this.ts.TypeFlags.Undefined)) !== 0);
  }

  /** Whether the type of what stands there has undefined or null in it. */
  private typedSo(n: TS.Node): boolean {
    return this.nullish(this.checker.getTypeAtLocation(n));
  }

  private givesSo(fn: Fn): boolean {
    const signature = this.checker.getSignatureFromDeclaration(fn);
    return !!signature && this.nullish(this.checker.getAwaitedType(signature.getReturnType()) ?? signature.getReturnType());
  }

  /** Whether an expression is undefined or null and nothing else. */
  private isNone(e: TS.Node): boolean {
    const type = this.checker.getTypeAtLocation(e);
    return (type.flags & (this.ts.TypeFlags.Null | this.ts.TypeFlags.Undefined)) !== 0;
  }

  private isList(e: TS.Node): boolean {
    const type = this.checker.getTypeAtLocation(e);
    return this.checker.isArrayType(type) || this.checker.isTupleType(type);
  }

  /** Every identifier of the script that is written so. */
  private named(text: string): readonly TS.Identifier[] {
    const { ts } = this;
    if (!this.byText) {
      const all = this.byText = new Map<string, TS.Identifier[]>();
      const walk = (n: TS.Node): void => {
        if (ts.isIdentifier(n)) { const had = all.get(n.text); if (had) had.push(n); else all.set(n.text, [n]); }
        if (ts.isNewExpression(n) || (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.SuperKeyword)) this.made.push(n);
        ts.forEachChild(n, walk);
      };
      this.files.forEach(walk);
    }
    return this.byText.get(text) ?? [];
  }

  /** Every use of what `d` declares, but for its own name. */
  private uses(d: TS.Node): TS.Identifier[] {
    const { ts } = this, name = (d as { name?: TS.Node }).name;
    if (!name || !ts.isIdentifier(name)) return [];
    return this.named(name.text).filter((id) => id !== name && declarationOf(ts, this.checker, id) === d);
  }

  /** `id`, or `o.id` where it is the name of a field. */
  private whole(id: TS.Identifier): TS.Expression {
    return this.ts.isPropertyAccessExpression(id.parent) && id.parent.name === id ? id.parent : id;
  }

  /** The function something stands in. */
  functionOf(n: TS.Node): Fn | undefined {
    let on: TS.Node | undefined = n.parent;
    while (on && !this.ts.isFunctionLike(on)) on = on.parent;
    return on as Fn | undefined;
  }

  /** The function of the script a call runs, as far as its types say. */
  runs(call: TS.CallLikeExpression): Fn | undefined {
    const d = this.checker.getResolvedSignature(call)?.declaration;
    return d && this.ts.isFunctionLike(d) && !!(d as Fn).body && !d.getSourceFile().isDeclarationFile ? d as Fn : undefined;
  }

  /** The same where only the object says which function it is: a method an interface or an abstract class of the script speaks of. */
  gives(call: TS.CallLikeExpression): Fn | undefined {
    const d = this.checker.getResolvedSignature(call)?.declaration;
    return this.runs(call) ?? (d && this.isMethod(d) && !d.getSourceFile().isDeclarationFile ? d as Fn : undefined);
  }

  /** Whether a function is a method, a getter, or what an interface or an abstract class says of one: which function a call runs goes by the object. */
  private isMethod(fn: TS.Node): boolean {
    const { ts } = this;
    return ts.isMethodDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isMethodSignature(fn);
  }

  /** The methods and getters of a name. */
  private methods(name: string): Fn[] {
    return this.named(name).flatMap((id) => (this.isMethod(id.parent) && (id.parent as { name?: TS.Node }).name === id && (id.parent as Fn).body ? [id.parent as Fn] : []));
  }

  /** The calls of a function of the script, and whether they are all there are: not one that is handed on as a value. */
  private calls(fn: Fn): { calls: (TS.CallExpression | TS.NewExpression)[]; all: boolean } {
    const { ts } = this;
    if (ts.isConstructorDeclaration(fn)) { this.named(""); return { calls: this.made.filter((n) => this.runs(n) === fn), all: true }; }
    const own = (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) ? (ts.isVariableDeclaration(fn.parent) && (fn.parent.parent.flags & ts.NodeFlags.Const) !== 0 ? fn.parent : undefined) : fn;
    const name = (own as { name?: TS.Node } | undefined)?.name;
    if (!own || !name || !ts.isIdentifier(name)) return { calls: [], all: false };
    const uses = this.isMethod(fn) ? this.named(name.text).filter((id) => ts.isPropertyAccessExpression(id.parent) && id.parent.name === id) : this.uses(own);
    let all = true;
    const calls = uses.flatMap((id) => {
      const on = this.whole(id);
      if (ts.isCallExpression(on.parent) && on.parent.expression === on) return [on.parent];
      if (!ts.isImportSpecifier(id.parent) && !ts.isExportSpecifier(id.parent)) all = false;
      return [];
    });
    return { calls, all };
  }

  /** What a function gives, at each of its returns, or each `yield` of a generator. */
  private returns(fn: Fn, yields = false): TS.Expression[] {
    const { ts } = this, out: TS.Expression[] = [];
    if (!fn.body) return out;
    if (!ts.isBlock(fn.body)) return [fn.body as TS.Expression];
    const walk = (n: TS.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if ((yields ? ts.isYieldExpression(n) : ts.isReturnStatement(n)) && (n as TS.ReturnStatement).expression) out.push((n as TS.ReturnStatement).expression!);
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
    const top = !this.open.size, seen = this.open.get(known) ?? new Set<TS.Node>();
    this.open.set(known, seen);
    seen.add(n);
    let out = false;
    try {
      out = look();
      if (out) known.set(n, true);
      else if (top) for (const [map, open] of this.open) for (const x of open) if (!map.has(x)) map.set(x, false);
    } finally { if (top) this.open.clear(); }
    return out;
  }
  private readonly open = new Map<Map<TS.Node, boolean>, Set<TS.Node>>();

  /* ── Whether it is asked ── */

  /** Whether the script asks, anywhere, if what this name holds is there. */
  asks(d: TS.Node): boolean {
    if (this.bare && this.typedSo((d as { name?: TS.Node }).name ?? d)) return false;
    return this.find(this.asked, d, () => this.uses(d).some((id) => this.askedAt(this.whole(id))) || this.taken(d).some((el) => !!el.initializer || this.asks(el))
      || (this.fromAsked(d) && this.uses(d).some((id) => this.equalled(this.whole(id)))));
  }

  /** Whether a name was given what another says of itself (`a ??= 0; const b = a`) or a `??` whose both sides may be missing: `b === 0` of one that is missing is false. */
  private fromAsked(d: TS.Node): boolean {
    const { ts } = this;
    if (this.bare || !ts.isVariableDeclaration(d) || !d.initializer) return false;
    const e = this.unwrap(d.initializer), of = ts.isIdentifier(e) ? declarationOf(ts, this.checker, e) : undefined;
    return (of ? of !== d && this.asks(of) : ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) && this.may(e);
  }

  /** `x === 0`, `switch (x)`. */
  private equalled(e: TS.Node): boolean {
    const { ts } = this, k = ts.SyntaxKind, p = e.parent;
    if (ts.isParenthesizedExpression(p)) return this.equalled(p);
    return (ts.isSwitchStatement(p) && p.expression === e) || (ts.isBinaryExpression(p) && [k.EqualsEqualsToken, k.EqualsEqualsEqualsToken, k.ExclamationEqualsToken, k.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind));
  }

  /** The names a field is taken out under: `{ cost }`, `{ cost: c = 5 }`. */
  private taken(d: TS.Node): TS.BindingElement[] {
    const { ts } = this, name = (d as { name?: TS.Node }).name;
    if (!name || !ts.isIdentifier(name) || !(ts.isPropertySignature(d) || ts.isPropertyDeclaration(d) || ts.isPropertyAssignment(d) || ts.isShorthandPropertyAssignment(d))) return [];
    return this.named(name.text).flatMap((id) => {
      const el = id.parent;
      return ts.isBindingElement(el) && (el.propertyName ?? el.name) === id && ts.isObjectBindingPattern(el.parent) && this.checker.getTypeAtLocation(el.parent).getProperty(name.text)?.valueDeclaration === d ? [el] : [];
    });
  }

  /**
   * Whether a name whose type says that it is there is asked about, by itself or by another such name it goes to; the same of what a function
   * gives. What such a one is given has to say whether it is there. (One that goes to a `number | undefined` is taken as its type says.)
   */
  says(d: TS.Node): boolean {
    return this.ts.isFunctionLike(d) ? this.bares.asksResult(d) : this.bares.asks(d);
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
    if (this.bare && this.givesSo(fn as Fn)) return false;
    if (this.ts.isGetAccessorDeclaration(fn)) return this.asks(fn);
    return this.find(this.asked, fn, () => this.calls(fn as Fn).calls.some((c) => {
      const loop = c.parent;
      if ((fn as TS.FunctionDeclaration).asteriskToken) return this.ts.isForOfStatement(loop) && loop.expression === c && this.ts.isVariableDeclarationList(loop.initializer) && this.asks(loop.initializer.declarations[0]);
      return this.askedAt(c);
    }));
  }

  /** `${r.note}`, `"note: " + r.note`: a text whose type says there may be none, shown in another, where JavaScript writes the word for none. */
  shown(e: TS.Node): boolean {
    const { ts } = this;
    let on = e;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    while (ts.isParenthesizedExpression(on.parent)) on = on.parent;
    const p = on.parent;
    // (`r.note = undefined;` and then `${r.note}`: nothing, as TypeScript sees it here, and a text by what the name is declared as.)
    const now = this.checker.getNonNullableType(this.checker.getTypeAtLocation(e)), named = now.flags & ts.TypeFlags.Never ? this.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(e) ? e.name : e) : undefined;
    const some = named ? this.checker.getNonNullableType(this.checker.getTypeOfSymbol(named)) : now;
    return (ts.isTemplateSpan(p) || (ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.PlusToken || (p.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && p.right === on)))
      || (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "String" && p.arguments[0] === on))
      && (this.typedSo(e) || (e.flags & ts.NodeFlags.OptionalChain) !== 0) && !(some.flags & ts.TypeFlags.Never) && (some.isUnion() ? some.types : [some]).every((t) => (t.flags & ts.TypeFlags.StringLike) !== 0);
  }

  /** Whether an expression is asked about where it stands, or by what it is given to. */
  askedAt(e: TS.Node): boolean {
    const { ts } = this, p = e.parent;
    if (!p) return false;
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isTypeAssertionExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p) || ts.isAwaitExpression(p)) return this.askedAt(p);
    if (this.shown(e)) return true;
    if (ts.isBinaryExpression(p)) {
      const k = ts.SyntaxKind, op = p.operatorToken.kind, left = p.left === e;
      if (op === k.QuestionQuestionToken) return left || this.askedAt(p);
      if (op === k.QuestionQuestionEqualsToken) return left || this.asksTarget(p.left) || this.askedAt(p);
      if (op === k.EqualsToken) return !left && (this.asksTarget(p.left) || this.askedAt(p));
      if (op === k.EqualsEqualsToken || op === k.EqualsEqualsEqualsToken || op === k.ExclamationEqualsToken || op === k.ExclamationEqualsEqualsToken) return this.bare ? this.isNone(p.right) || this.isNone(p.left) : this.nullish(this.checker.getTypeAtLocation(p.right)) || this.nullish(this.checker.getTypeAtLocation(p.left));
      return !left && (op === k.AmpersandAmpersandToken || op === k.BarBarToken || op === k.CommaToken) && this.askedAt(p);
    }
    // `name?.toUpperCase() ?? "none"`: what the chain gives is nothing where the name is.
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === e && p.questionDotToken) {
      let whole: TS.Node = p;
      while ((ts.isPropertyAccessExpression(whole.parent) || ts.isElementAccessExpression(whole.parent) || ts.isCallExpression(whole.parent)) && whole.parent.expression === whole) whole = whole.parent;
      return this.askedAt(whole);
    }
    if (ts.isConditionalExpression(p)) return p.condition !== e && this.askedAt(p);
    if (ts.isVariableDeclaration(p)) return p.initializer === e && ts.isIdentifier(p.name) && ((!this.bare && this.typedSo(p.name)) || this.asks(p));
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === e)) {
      const fn = ts.isReturnStatement(p) ? this.functionOf(p) : p;
      return !!fn && this.asksResult(fn);
    }
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.includes(e as TS.Expression)) {
      // (Of a method, any of its name: which one a call runs goes by the object.)
      const fn = this.gives(p), at = p.arguments.indexOf(e as TS.Expression), name = fn && this.isMethod(fn) ? (fn as { name?: TS.Node }).name : undefined;
      const to = !fn ? [] : name && ts.isIdentifier(name) ? [fn, ...this.methods(name.text)] : [fn];
      return to.some((f) => { const x = f.parameters[at]; return !!x && !x.dotDotDotToken && ((!this.bare && (!!x.initializer || !!x.questionToken || this.typedSo(x.name))) || this.asks(x)); });
    }
    // `yield PRICE[i]`: where a loop walks what the generator gives.
    if (ts.isYieldExpression(p) && !p.asteriskToken) {
      const fn = this.functionOf(p);
      return !!fn && this.asksResult(fn);
    }
    if (ts.isPropertyAssignment(p) && p.initializer === e) return this.asks(p) || this.asksField(p.name);
    if (ts.isShorthandPropertyAssignment(p) && p.name === e) return this.asks(p) || this.asksField(p.name);
    return ts.isSwitchStatement(p) && ((!this.bare && this.typedSo(e)) || p.caseBlock.clauses.some((c) => ts.isCaseClause(c) && this.nullish(this.checker.getTypeAtLocation(c.expression))));
  }

  /** The getter of a class of the script that `o.x` runs. */
  getterOf(e: TS.PropertyAccessExpression): Fn | undefined {
    const d = this.ts.isIdentifier(e.name) ? declarationOf(this.ts, this.checker, e.name) : undefined;
    return d && this.ts.isGetAccessorDeclaration(d) ? d : undefined;
  }

  /** `may` of what is written in the script about this very name: not what another type or class has under the same one. */
  itself(e: TS.Node): boolean {
    return this.owns.may(e);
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
    if (this.typedSo(to)) return !this.bare;
    const id = ts.isIdentifier(u) ? u : ts.isPropertyAccessExpression(u) && ts.isIdentifier(u.name) ? u.name : undefined;
    const d = id && declarationOf(ts, this.checker, id);
    return !!d && !d.getSourceFile().isDeclarationFile && this.asks(d);
  }

  /* ── Whether it may be missing ── */

  /** Whether what an expression gives may be missing: a look-up, what is taken off a list, a name that was given one — and whatever cannot be told. */
  may(x: TS.Node): boolean {
    const { ts } = this, e = this.unwrap(x), k = ts.SyntaxKind;
    if (e.kind === k.NullKeyword || (ts.isIdentifier(e) && e.text === "undefined")) return true;
    if (ts.isNonNullExpression(e)) return false;
    if (ts.isElementAccessExpression(e)) return this.put && this.isList(e.expression) ? this.holds(e.expression) : true;
    if (ts.isAwaitExpression(e)) return this.may(e.expression);
    if (ts.isConditionalExpression(e)) return this.may(e.whenTrue) || this.may(e.whenFalse);
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === k.AmpersandAmpersandToken) return this.may(e.left) || this.may(e.right);
      return (op === k.QuestionQuestionToken || op === k.BarBarToken || op === k.EqualsToken || op === k.CommaToken || op === k.QuestionQuestionEqualsToken) && this.may(e.right);
    }
    if (ts.isCallExpression(e)) {
      if (e.expression.kind === k.ImportKeyword || e.expression.kind === k.SuperKeyword) return false;
      const d = this.checker.getResolvedSignature(e)?.declaration;
      if (this.nullish(this.checker.getTypeAtLocation(e)) || (e.flags & ts.NodeFlags.OptionalChain) !== 0) return true;
      if (d && d.getSourceFile().isDeclarationFile) return ts.isPropertyAccessExpression(e.expression) && TAKES.has(e.expression.name.text) && (!this.put || !this.isList(e.expression.expression));
      return !d || this.mayGive(d);
    }
    if (ts.isPropertyAccessExpression(e)) {
      if (this.nullish(this.checker.getTypeAtLocation(e)) || (e.flags & ts.NodeFlags.OptionalChain) !== 0) return true;
      const d = ts.isIdentifier(e.name) ? declarationOf(ts, this.checker, e.name) : undefined;
      return ts.isPrivateIdentifier(e.name) || !d || (!d.getSourceFile().isDeclarationFile && this.mayHold(d));
    }
    // (A number written out, a sum, a text, a test, what `new` makes.)
    if (!ts.isIdentifier(e)) return false;
    if (this.nullish(this.checker.getTypeAtLocation(e))) return true;
    const d = declarationOf(ts, this.checker, e);
    return !d || (!d.getSourceFile().isDeclarationFile && this.mayHold(d));
  }

  /** Whether a call of a function may give nothing: a method, any of its name. */
  mayGive(fn: TS.Node): boolean {
    return this.find(this.mayBe, fn, () => {
      const name = (fn as { name?: TS.Node }).name;
      if (this.isMethod(fn)) return !name || !this.ts.isIdentifier(name) || this.methods(name.text).some((m) => this.returns(m).some((r) => this.may(r)));
      return !(fn as Fn).body || this.returns(fn as Fn).some((r) => this.may(r));
    });
  }

  /** Whether a name may be given what is missing: where it is declared, by an assignment, or at a call. */
  mayHold(d: TS.Node): boolean {
    return this.find(this.mayBe, d, () => this.given(d));
  }

  private given(d: TS.Node): boolean {
    const { ts } = this, name = (d as { name?: TS.Node }).name;
    if (ts.isFunctionDeclaration(d) || ts.isClassDeclaration(d) || ts.isEnumDeclaration(d) || ts.isEnumMember(d) || ts.isModuleDeclaration(d)) return false;
    if (ts.isPropertyAssignment(d) || ts.isShorthandPropertyAssignment(d) || ts.isPropertyDeclaration(d) || ts.isPropertySignature(d) || this.isMethod(d)) return !name || !ts.isIdentifier(name) || this.typedBoolean(name) || this.fieldGiven(name.text, d);
    if (!name || !ts.isIdentifier(name)) return true;
    if (this.nullish(this.checker.getTypeAtLocation(name))) return true;
    if (ts.isParameter(d)) {
      // (One that is a field as well is given as a field too.)
      if (this.parameterGiven(d) || (!!d.modifiers?.length && this.assigned(this.named(name.text).filter((id) => this.whole(id) !== id)))) return true;
    } else if (ts.isBindingElement(d)) {
      if (d.initializer ? this.may(d.initializer) : this.elementGiven(d)) return true;
    } else if (ts.isVariableDeclaration(d)) {
      const loop = d.parent.parent;
      if (ts.isForOfStatement(loop) ? this.yields(loop.expression) ?? this.holds(loop.expression) : !ts.isForInStatement(loop) && (!d.initializer || this.may(d.initializer))) return true;
      if (d.parent.flags & ts.NodeFlags.Const) return false;
    } else return true;
    return this.assigned(this.uses(d));
  }

  /** Whether a generator of the script's may yield what is missing; undefined of anything else a loop walks. */
  private yields(x: TS.Expression): boolean | undefined {
    const e = this.unwrap(x), fn = this.ts.isCallExpression(e) ? this.runs(e) : undefined;
    return fn && (fn as TS.FunctionDeclaration).asteriskToken ? this.returns(fn, true).some((y) => this.may(y)) : undefined;
  }

  /** Whether one of these uses gives the name what may be missing. */
  private assigned(uses: readonly TS.Identifier[]): boolean {
    const { ts } = this, k = ts.SyntaxKind;
    return uses.some((id) => {
      const to = this.whole(id), p = to.parent;
      if (ts.isBinaryExpression(p) && p.left === to) return [k.EqualsToken, k.QuestionQuestionEqualsToken, k.BarBarEqualsToken, k.AmpersandAmpersandEqualsToken].includes(p.operatorToken.kind) && this.may(p.right);
      return this.inPattern(to);
    });
  }

  /** Whether something is a place in a pattern that is assigned: `[a, b] = …`, `({ x: a } = …)`, `for (a of …)`. */
  private inPattern(to: TS.Node): boolean {
    const { ts } = this;
    let on: TS.Node = to, p = to.parent;
    while (ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadElement(p) || ts.isParenthesizedExpression(p) || (ts.isBinaryExpression(p) && p.left === on && p.parent && ts.isArrayLiteralExpression(p.parent))) { on = p; p = p.parent; }
    return (on !== to && ts.isBinaryExpression(p) && p.left === on && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) || (ts.isForOfStatement(p) && p.initializer === on);
  }

  /** What a field of this name is given, in any record or class: where it is written, assigned, or a parameter of a constructor; a getter, what it gives. */
  private fieldGiven(name: string, d: TS.Node): boolean {
    const { ts } = this;
    return this.named(name).some((id) => {
      const p = id.parent;
      if (this.own && !this.sameField(id, d)) return false;
      if (ts.isPropertyAssignment(p) && p.name === id) return !this.inPattern(p.initializer) && this.may(p.initializer);
      if (ts.isShorthandPropertyAssignment(p) && p.name === id) {
        const d = this.checker.getShorthandAssignmentValueSymbol(p)?.valueDeclaration;
        return !d || this.nullish(this.checker.getTypeAtLocation(id)) || this.mayHold(d);
      }
      if (ts.isPropertyDeclaration(p) && p.name === id) return !!p.initializer && this.may(p.initializer);
      if (ts.isParameter(p) && p.name === id) return !!p.modifiers?.length && this.parameterGiven(p);
      if (ts.isGetAccessorDeclaration(p) && p.name === id) return this.returns(p).some((r) => this.may(r));
      return ts.isPropertyAccessExpression(p) && p.name === id && this.assigned([id]);
    });
  }

  /** Whether a field is typed `boolean | undefined`: left out of a record, it is not there. (A number typed so is always kept with whether it is.) */
  private typedBoolean(name: TS.Node): boolean {
    const type = this.checker.getTypeAtLocation(name);
    return this.nullish(type) && type.isUnion() && type.types.some((t) => (t.flags & this.ts.TypeFlags.BooleanLike) !== 0);
  }

  /** Whether a field written here is the one `d` declares, or may be: one of a class that extends or implements another type is taken to be. */
  private sameField(id: TS.Identifier, d: TS.Node): boolean {
    const { ts } = this, p = id.parent;
    const literal = (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name === id ? p.parent : undefined;
    const of = literal ? this.checker.getContextualType(literal)?.getProperty(id.text)?.valueDeclaration ?? p : ts.isPropertyAccessExpression(p) ? declarationOf(ts, this.checker, id) : p;
    const cls = (x: TS.Node | undefined) => (x && ts.isClassLike(x.parent) ? x.parent : x && ts.isParameter(x) && ts.isClassLike(x.parent.parent) ? x.parent.parent : undefined);
    return !of || of === d || !!cls(of)?.heritageClauses?.length || !!cls(d)?.heritageClauses?.length;
  }

  /** What a parameter is given, at every call: its default where that is missing. */
  private parameterGiven(d: TS.ParameterDeclaration): boolean {
    const { ts } = this, fn = d.parent as Fn, i = fn.parameters.indexOf(d);
    if (d.initializer) return this.may(d.initializer);
    if (d.questionToken) return true;
    // `xs.forEach((x, i) => …)`: an item of the list, and its place.
    const to = (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isCallExpression(fn.parent) && fn.parent.arguments[0] === fn ? fn.parent.expression : undefined;
    if (to && ts.isPropertyAccessExpression(to) && this.isList(to.expression) && EACH.has(to.name.text)) return i === 0 && this.holds(to.expression);
    const { calls, all } = this.calls(fn);
    return !all || calls.some((c) => (c.arguments ?? []).slice(0, i + 1).some((a) => ts.isSpreadElement(a)) || !c.arguments?.[i] || this.may(c.arguments[i]));
  }

  /** What a name taken out of a record or a list is given. */
  private elementGiven(d: TS.BindingElement): boolean {
    const { ts } = this, key = d.propertyName ?? d.name;
    if (!ts.isObjectBindingPattern(d.parent) || d.dotDotDotToken || !ts.isIdentifier(key)) return true;
    const field = this.checker.getTypeAtLocation(d.parent).getProperty(key.text)?.valueDeclaration;
    return !field || (!field.getSourceFile().isDeclarationFile && this.mayHold(field));
  }

  /**
   * Whether a list may have been given what was missing, which it holds as 0: `ys.push(PRICE[i])`, `ids.map((id) => PRICE[id])`. (Not
   * `xs[i] = xs[j]`: past the end of a list is a mistake, which a dry run tells of.)
   */
  holds(x: TS.Node): boolean {
    if (!this.put) return this.puts.holds(x);
    const { ts } = this, e = this.unwrap(x);
    if (ts.isArrayLiteralExpression(e)) return e.elements.some((v) => (ts.isSpreadElement(v) ? this.holds(v.expression) : ts.isArrayLiteralExpression(this.unwrap(v)) ? this.holds(v) : this.may(v)));
    if (ts.isConditionalExpression(e)) return this.holds(e.whenTrue) || this.holds(e.whenFalse);
    if (ts.isElementAccessExpression(e)) return this.holds(e.expression);
    if (ts.isCallExpression(e)) {
      const fn = this.runs(e);
      if (fn) return this.find(this.inLists, fn, () => this.returns(fn, !!(fn as TS.FunctionDeclaration).asteriskToken).some((r) => ((fn as TS.FunctionDeclaration).asteriskToken ? this.may(r) : this.holds(r))));
      if (!ts.isPropertyAccessExpression(e.expression)) return false;
      const method = e.expression.name.text, first = e.arguments[0] && this.unwrap(e.arguments[0]);
      if (method === "map" || method === "flatMap") return !!first && (ts.isArrowFunction(first) || ts.isFunctionExpression(first)) ? this.returns(first).some((r) => this.may(r)) : true;
      if (method === "from" && e.arguments[1]) { const made = this.unwrap(e.arguments[1]); return ts.isArrowFunction(made) ? this.returns(made).some((r) => this.may(r)) : true; }
      if (method === "concat") return this.holds(e.expression.expression) || e.arguments.some((a) => this.holds(a));
      return (SAME_ITEMS.has(method) || method === "values") && this.holds(e.expression.expression);
    }
    const id = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) ? e.name : undefined;
    const d = id && declarationOf(ts, this.checker, id);
    if (!d || d.getSourceFile().isDeclarationFile) return false;
    return this.find(this.inLists, d, () => {
      const init = (d as { initializer?: TS.Node }).initializer;
      if (init && this.holds(init)) return true;
      if (ts.isParameter(d) && this.calls(d.parent as Fn).calls.some((c) => { const a = c.arguments?.[(d.parent as Fn).parameters.indexOf(d)]; return !!a && this.holds(a); })) return true;
      return this.uses(d).some((use) => {
        // (`g[y].push(v)`, `g[y][x] = v`, `this.xs.push(v)`: what is done with it, however deep.)
        let on: TS.Node = this.whole(use);
        while ((ts.isElementAccessExpression(on.parent) && on.parent.expression === on) || ts.isParenthesizedExpression(on.parent) || ts.isNonNullExpression(on.parent)) on = on.parent;
        const p = on.parent;
        const put = (v: TS.Node) => (this.isList(v) ? this.holds(v) : this.may(v));
        if (ts.isBinaryExpression(p) && p.left === on) return p.operatorToken.kind === ts.SyntaxKind.EqualsToken && put(p.right);
        if (!ts.isPropertyAccessExpression(p) || p.expression !== on || !ts.isCallExpression(p.parent) || p.parent.expression !== p) return false;
        const args = p.parent.arguments, from = p.name.text === "push" || p.name.text === "unshift" || p.name.text === "fill" ? 0 : p.name.text === "splice" ? 2 : args.length;
        return args.slice(from).some((a) => (ts.isSpreadElement(a) ? this.holds(a.expression) : put(a)));
      });
    });
  }

  /** Whether a name is to be kept with whether it is there: it may not be, and the script asks. */
  lost(d: TS.Node): boolean {
    const { ts } = this;
    return (this.asks(d) || ((ts.isPropertyAssignment(d) || ts.isShorthandPropertyAssignment(d)) && this.asksField(d.name))) && this.mayHold(d);
  }
}
