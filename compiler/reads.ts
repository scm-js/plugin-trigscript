/**
 * What the script made outside the program, or a function of the script's made for it, is worked out as the script is built, and so is a call that
 * changes it, `heal(T.a, 2);`. That is right as long as every place that reads it stands on one side of the change: a function is written once for
 * all its calls, so one that is called before the change and after it, `show(); heal(T.a, 2); show();`, has what it read the first time. This says
 * where that is so.
 */
import type TS from "typescript";
import { declarationOf, fieldAt, isCallbackArgument, libraryCallName } from "./hoist";

/** What a change is made to: the variable, the fields from it on (`a` of `T.a`), and the names of the fields given something else, where those are known. */
export interface Changed { of: TS.Node; path: readonly string[]; fields?: ReadonlySet<string> }

/** What the reader needs of the plan it is asked from. */
export interface Plan {
  files: readonly TS.SourceFile[];
  /** The body of the program, where the plan is of one and not of a function. */
  program?: TS.Node;
  usedAt: (d: TS.Node) => readonly TS.Identifier[];
  functionOf: (call: TS.CallExpression) => TS.FunctionLikeDeclaration | undefined;
  /** Whether each call of a function is worked out by itself as the script is built, all of it. */
  worked: (fn: TS.Node, calls: readonly TS.CallExpression[]) => boolean;
}

/** One way the program comes to a place: the calls on it from the program's own lines on, and the place. `later`: at some time after that, and not there and then. */
interface Way { at: readonly TS.Node[]; later: boolean }

const CELL = "[]", LISTS: ReadonlySet<string> = new Set(["filter", "slice", "toSorted", "toReversed", "sort", "reverse"]), ROWS: ReadonlySet<string> = new Set(["find", "findLast", "at", "pop", "shift"]);

export class Reads {
  readonly ts: typeof TS;
  readonly checker: TS.TypeChecker;
  readonly plan: Plan;
  constructor(ts: typeof TS, checker: TS.TypeChecker, plan: Plan) { this.ts = ts; this.checker = checker; this.plan = plan; }

  /** Whether something the script works out once is read both as it was before `by` changes it and as it is after. */
  acrossChange(by: TS.Node, made: readonly Changed[]): boolean {
    const changed = made.flatMap((c) => this.named(c));
    const here = this.ways(by);
    if (here && !here.length) return false;
    for (const c of changed) {
      const places = new Set<TS.Node>();
      this.follow(c.of, [], [], (at, path, whole) => { if (!this.within(at, by) && this.overlaps(c, path, whole)) places.add(at); }, new Set());
      for (const at of places) if (this.both(at, by, here, new Set())) return true;
    }
    return false;
  }

  /** What is changed by all the names it was made from: `T` too, of `S.a` with `const S = { a: T };`. */
  private named(c: Changed, seen = new Set<TS.Node>()): Changed[] {
    const { ts, checker } = this, out = [c];
    if (seen.has(c.of) || !ts.isVariableDeclaration(c.of) || !c.of.initializer) return out;
    seen.add(c.of);
    const from = (e: TS.Expression, path: readonly string[]): void => {
      while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
      const [k, ...rest] = path;
      if (ts.isObjectLiteralExpression(e)) { for (const p of e.properties) if (k === undefined || p.name?.getText() === k) { if (ts.isPropertyAssignment(p)) from(p.initializer, rest); else if (ts.isShorthandPropertyAssignment(p)) from(p.name, rest); } return; }
      if (ts.isArrayLiteralExpression(e)) { e.elements.forEach((x, i) => { if (k === undefined || k === CELL || k === String(i)) from(x, rest); }); return; }
      let on = path;
      for (let f = fieldAt(ts, checker, e); ; f = fieldAt(ts, checker, e)) { if (f) { on = [f.key, ...on]; e = f.on; } else if (ts.isElementAccessExpression(e)) { on = [CELL, ...on]; e = e.expression; } else break; }
      const d = ts.isIdentifier(e) && checker.getNonNullableType(checker.getTypeAtLocation(e)).flags & ts.TypeFlags.Object ? declarationOf(ts, checker, e) : undefined;
      if (d && !seen.has(d)) out.push(...this.named({ ...c, of: d, path: on }, seen));
    };
    from(c.of.initializer, c.path);
    return out;
  }

  private within(n: TS.Node, of: TS.Node): boolean { return n.getSourceFile() === of.getSourceFile() && n.pos >= of.pos && n.end <= of.end; }

  private overlaps(c: Changed, path: readonly string[], whole: boolean): boolean {
    for (let i = 0; i < Math.min(c.path.length, path.length); i++) if (c.path[i] !== path[i] && c.path[i] !== CELL && path[i] !== CELL) return false;
    const rest = path.slice(c.path.length);
    return whole || !c.fields || !rest.length || rest.some((k) => c.fields!.has(/^\d+$/.test(k) ? CELL : k));
  }

  /** Where what a name stands for is read, and which fields of it: by the name itself, or by one it gives it to. `skip`: what of the name leads to it, `a` of `{ a: T }`. */
  private follow(d: TS.Node, skip: readonly string[], path: readonly string[], each: (at: TS.Node, path: readonly string[], whole: boolean) => void, seen: Set<string>): void {
    const key = `${d.getSourceFile().fileName} ${d.pos} ${skip.join(".")} ${path.join(".")}`;
    if (seen.has(key) || seen.size > 2000) return;
    seen.add(key);
    for (const u of this.plan.usedAt(d)) this.read(u, skip, path, each, seen);
  }

  private read(x: TS.Expression, skip: readonly string[], path: readonly string[], each: (at: TS.Node, path: readonly string[], whole: boolean) => void, seen: Set<string>): void {
    const { ts, checker } = this;
    let p = x.parent;
    const cell = (): [readonly string[], readonly string[]] => (skip.length ? [skip.slice(1), path] : [skip, [...path, CELL]]);
    for (; ; x = p as TS.Expression, p = x.parent) {
      if (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) continue;
      const f = fieldAt(ts, checker, p), cellOf = !f && ts.isElementAccessExpression(p) && p.expression === x;
      if (!(f?.on === x || cellOf) || (ts.isCallExpression(p.parent) && p.parent.expression === p)) break;
      // (`get all() { return this.a.hp; }`)
      if (f?.symbol?.declarations?.some(ts.isAccessor)) { each(x, path, true); return; }
      const k = f ? f.key : ts.isNumericLiteral((p as TS.ElementAccessExpression).argumentExpression) ? ((p as TS.ElementAccessExpression).argumentExpression as TS.NumericLiteral).text : CELL;
      if (!skip.length) { path = [...path, k]; continue; }
      if (skip[0] !== k && skip[0] !== CELL && k !== CELL) return;
      skip = skip.slice(1);
    }
    const all = (): void => each(x, path, true), type = checker.getNonNullableType(checker.getTypeAtLocation(x));
    if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter))) { each(x, path, false); return; }
    const named = (n: TS.BindingName, s: readonly string[], to: readonly string[], on = each): void => {
      if (ts.isIdentifier(n)) { this.follow(n.parent, s, to, on, seen); if (!(checker.getNonNullableType(checker.getTypeAtLocation(n)).flags & ts.TypeFlags.Object)) each(x, to, false); return; }
      n.elements.forEach((b, i) => {
        if (ts.isOmittedExpression(b)) return;
        const by = b.propertyName ?? b.name, k = ts.isArrayBindingPattern(n) ? String(i) : ts.isIdentifier(by) || ts.isStringLiteralLike(by) ? by.text : undefined;
        if (b.dotDotDotToken || k === undefined) { all(); return; }
        if (!s.length) named(b.name, s, [...to, k], on); else if (s[0] === k || s[0] === CELL || k === CELL) named(b.name, s.slice(1), to, on);
      });
    };
    const long = (): void => each(x, [...path, "length"], false);
    if (ts.isForOfStatement(p) && p.expression === x && ts.isVariableDeclarationList(p.initializer)) { long(); named(p.initializer.declarations[0].name, ...cell()); return; }
    if (ts.isVariableDeclaration(p) && p.initializer === x) { named(p.name, skip, path); return; }
    // (`if (c.hp > b.hp) b = c;`)
    if (ts.isBinaryExpression(p) && p.left === x && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(x) && ts.isExpressionStatement(p.parent)) return;
    const to = ts.isBinaryExpression(p) && p.right === x && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(p.left) && ts.isExpressionStatement(p.parent) ? declarationOf(ts, checker, p.left) : undefined;
    if (to && ts.isVariableDeclaration(to)) { this.follow(to, skip, path, each, seen); return; }
    if (ts.isPropertyAccessExpression(p) && ts.isCallExpression(p.parent) && p.parent.expression === p) {
      const [to] = p.parent.arguments, fn = to && isCallbackArgument(ts, to) ? to : undefined, method = p.name.text;
      if (!checker.isArrayLikeType(type) || method === "reduce") { all(); return; }
      if (fn?.parameters[0]) named(fn.parameters[0].name, ...cell());
      if (fn?.parameters[2]) named(fn.parameters[2].name, skip, path);
      if (LISTS.has(method)) { long(); this.read(p.parent, skip, path, each, seen); return; }
      if (ROWS.has(method)) { long(); this.read(p.parent, ...cell(), each, seen); return; }
      if (fn && ["forEach", "some", "every", "findIndex", "findLastIndex"].includes(method)) { long(); return; }
      if (fn && method === "map" && !(checker.getTypeAtLocation(fn.body).flags & ts.TypeFlags.Object) && !ts.isBlock(fn.body)) { long(); return; }
      all();
      return;
    }
    if (ts.isCallExpression(p) && p.expression !== x) {
      const fn = this.plan.functionOf(p), to = fn?.parameters[p.arguments.indexOf(x)];
      if (!to || to.dotDotDotToken || p.arguments.some(ts.isSpreadElement)) { all(); return; }
      // (It is read there as it is where it is handed over.)
      named(to.name, skip, path, (_, of, whole) => each(x, of, whole));
      return;
    }
    // (`const S = { a: T }`, `[T, U]`: by the name of that one.)
    let made: TS.Node = x, on = skip;
    for (let q = p; ; made = q, q = q.parent) {
      if (ts.isPropertyAssignment(q) && (ts.isIdentifier(q.name) || ts.isStringLiteralLike(q.name))) on = [q.name.text, ...on];
      else if (ts.isShorthandPropertyAssignment(q)) on = [q.name.text, ...on];
      else if (ts.isArrayLiteralExpression(q)) on = [CELL, ...on];
      else if (ts.isVariableDeclaration(q) && made !== x && ts.isIdentifier(q.name)) { this.follow(q, on, path, each, seen); return; }
      else if (!ts.isObjectLiteralExpression(q) && !ts.isParenthesizedExpression(q) && !ts.isAsExpression(q) && !ts.isSatisfiesExpression(q)) break;
    }
    // (`() => T.a`: what its calls give.)
    let fn: TS.Node | undefined = ts.isReturnStatement(p) ? p : ts.isArrowFunction(p) && p.body === x ? p : undefined;
    while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
    if (fn && !isCallbackArgument(ts, fn)) for (const u of this.callsOf(fn)) this.read(u, skip, path, each, seen);
    all();
  }

  private callsOf(fn: TS.Node): TS.CallExpression[] {
    const { ts } = this, out: TS.CallExpression[] = [];
    const look = (n: TS.Node): void => { if (ts.isCallExpression(n) && this.plan.functionOf(n) === fn) out.push(n); ts.forEachChild(n, look); };
    this.plan.files.forEach(look);
    return out;
  }

  /** Whether the one place, which is written once, is come to before the change and after it. */
  private both(at: TS.Node, by: TS.Node, here: readonly Way[] | undefined, seen: Set<TS.Node>): boolean {
    const { ts } = this;
    for (let p = at.parent; p && p !== this.plan.program; p = p.parent) if (ts.isFunctionLike(p) && !isCallbackArgument(ts, p)) {
      // (`() => T.a.hp`, worked out at each of its calls: read there.)
      const calls = this.callsOf(p);
      if (!calls.length || !this.plan.worked(p, calls) || seen.has(p)) break;
      seen.add(p);
      return calls.some((u) => !this.within(u, by) && this.both(u, by, here, seen));
    }
    const ways = this.ways(at);
    if (!ways || !here) return !ways || ways.some((w) => w.at.length > 1);
    return here.some((h) => ways.some((w) => w.at.length > 1 && this.before(w.at, h.at)) && ways.some((w) => w.at.length > 1 && (this.before(h.at, w.at) || (w.later && this.before(w.at, h.at)))));
  }

  /** Whether the one is come to before the other: each at a time where a loop is around both. */
  private before(a: readonly TS.Node[], b: readonly TS.Node[]): boolean {
    const { ts } = this, i = a.findIndex((x, k) => x !== b[k]);
    if (i < 0 || i >= b.length) return false;
    for (let p = a[i].parent; p && !ts.isFunctionLike(p); p = p.parent) if (ts.isIterationStatement(p, false) && this.within(b[i], p)) return true;
    return this.within(a[i], b[i]) || (!this.within(b[i], a[i]) && a[i].pos < b[i].pos);
  }

  /** Every way from the program's own lines to a place; undefined where there are too many, or one that is not followed. */
  private ways(x: TS.Node, seen: ReadonlySet<TS.Node> = new Set()): Way[] | undefined {
    const { ts, checker, plan } = this;
    for (let p = x.parent; p; p = p.parent) {
      if (p === plan.program || ts.isSourceFile(p)) return [{ at: [x], later: false }];
      const field = ts.isPropertyDeclaration(p) && !p.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
      if (!(ts.isFunctionLike(p) && !isCallbackArgument(ts, p)) && !field) continue;
      if (seen.has(p)) return [];
      const fn = p as TS.FunctionLikeDeclaration | TS.PropertyDeclaration, around = new Set(seen).add(p), out: Way[] = [];
      let waits = false;
      const look = (n: TS.Node): void => { if (ts.isAwaitExpression(n) && (n.pos < x.pos || this.before([n], [x]))) waits = true; if (!ts.isFunctionLike(n)) ts.forEachChild(n, look); };
      if (ts.isFunctionLike(fn) && fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) && fn.body) look(fn.body);
      // (Another program, which starts where it is written.)
      if (ts.isCallExpression(p.parent) && libraryCallName(ts, checker, p.parent) === "program") return [{ at: [p.parent, x], later: waits }];
      for (const { at, later } of this.runAt(fn)) {
        const up = this.ways(at, around);
        if (!up || out.length + up.length > 300) return undefined;
        for (const w of up) out.push({ at: [...w.at, x], later: w.later || later || (waits && !ts.isAwaitExpression(at.parent)) });
      }
      return out;
    }
    return [{ at: [x], later: false }];
  }

  /** The places that run a function, or what a field of a class starts with. `later`: one that only hands it over, to be run from there on. */
  private runAt(fn: TS.FunctionLikeDeclaration | TS.PropertyDeclaration): { at: TS.Node; later: boolean }[] {
    const { ts, checker } = this, out: { at: TS.Node; later: boolean }[] = [];
    if (ts.isConstructorDeclaration(fn) || ts.isPropertyDeclaration(fn) || ts.isAccessor(fn)) {
      const makes = (n: TS.Expression): boolean => { for (let t: TS.Type | undefined = checker.getTypeAtLocation(n); t; t = (t as TS.InterfaceType).isClass?.() ? checker.getBaseTypes(t as TS.InterfaceType)[0] : undefined) if (t.symbol?.declarations?.includes(fn.parent as TS.ClassDeclaration)) return true; return false; };
      const look = (n: TS.Node): void => { if (ts.isAccessor(fn) ? ts.isPropertyAccessExpression(n) && checker.getSymbolAtLocation(n.name)?.declarations?.includes(fn) : ts.isNewExpression(n) && makes(n)) out.push({ at: n, later: false }); ts.forEachChild(n, look); };
      this.plan.files.forEach(look);
      return out;
    }
    const calls = this.callsOf(fn);
    for (const at of calls) out.push({ at, later: false });
    let up = fn.parent;
    while (ts.isParenthesizedExpression(up) || ts.isAsExpression(up) || ts.isSatisfiesExpression(up)) up = up.parent;
    const name = ts.isFunctionDeclaration(fn) ? fn : ts.isVariableDeclaration(up) && ts.isIdentifier(up.name) ? up : undefined;
    if (!name && !ts.isMethodDeclaration(fn) && !calls.length) out.push(...this.handedAt(fn));
    if (name) for (const u of this.plan.usedAt(name)) if (!(ts.isCallExpression(u.parent) && u.parent.expression === u)) out.push(...this.handedAt(u));
    return out;
  }

  /** Where a function that is handed over is run: by the calls of the parameter it is there, or at some time from here on. */
  private handedAt(x: TS.Node): { at: TS.Node; later: boolean }[] {
    const { ts, checker } = this, call = x.parent, k = ts.isCallExpression(call) ? call.arguments.indexOf(x as TS.Expression) : -1;
    if (k < 0) return [{ at: x, later: true }];
    const fn = this.plan.functionOf(call as TS.CallExpression), to = fn?.parameters[k], uses = to && ts.isIdentifier(to.name) ? this.plan.usedAt(to) : undefined;
    if (uses?.length && uses.every((u) => ts.isCallExpression(u.parent) && u.parent.expression === u)) return uses.map((u) => ({ at: u.parent, later: false }));
    const does = !fn && ts.isPropertyAccessExpression((call as TS.CallExpression).expression) && ["forEach", "map", "filter", "some", "every", "find", "findIndex", "reduce", "sort"].includes(((call as TS.CallExpression).expression as TS.PropertyAccessExpression).name.text);
    return [{ at: x, later: !does && libraryCallName(ts, checker, call as TS.CallExpression) !== "start" }];
  }
}
