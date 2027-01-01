/**
 * Rows that are lists or pairs, held in two places. In JavaScript `c.push(grid[0])`, `{ at: pos }`, `grid.filter(…)` put the row itself there; in the
 * map each list, and each field, has cells of its own, and gets a copy. That is the same until a row is changed through one holder and read
 * through another. This goes through the program in the order it runs, into the functions it calls, and asks that of every place a row is put
 * somewhere. What cannot be told counts as the same row: a script is refused then, and not wrong without a word.
 *
 * A *slot* is where the map keeps a list: a variable's own cells, a field (by its name, of whatever record), or a list in one of those. A name for a
 * row (`const r = grid[0]`, a parameter, the variable of a for…of) has none, and is the slot it is a name for.
 */
import type TS from "typescript";
import { declarationOf, fieldAt, isOnCall, libraryCallName } from "./hoist";

/** How much of a program is gone through, a function again at each call of it: past it, whatever could be wrong is taken to be. */
const FAR = 150_000;
/** How deep a list of lists is looked into. */
const DEEP = [0, 1, 2] as const;

type Fn = TS.SignatureDeclaration & { body?: TS.Node };
/** One of the calls that lead to a place, and last the place itself. `again`: it runs what it is handed any number of times; `beside`: while the program goes on. */
interface Step { node: TS.Node; again?: boolean; beside?: boolean }
interface Root { id: string; at: readonly Step[] | undefined }
/** `at`: the place in the list it is a row of, where that is written: `grid[0]`. */
interface Slot { root: Root; depth: number; at?: number }
interface Env { id: number; fn: Fn | undefined; up: Env | undefined; path: readonly Step[]; before: boolean; built: boolean; slots: Map<TS.Node, Slot[]>; fns: Map<TS.Node, Closure[] | undefined>; stands: Map<TS.Node, Stand[]>; known: Map<TS.Node, Slot[]> }
interface Closure { fn: Fn; env: Env }
interface Event { node: TS.Node; steps: readonly Step[]; slots: readonly Slot[]; /** Done outside the program, before it. */ before: boolean; /** Worked out as the script is built, on the lists themselves. */ built: boolean }
/** A row put into a slot. `turn`: the loop, or the call, that gives another row each time (`for (const r of grid) c.push(r)`). */
interface Put extends Event { to: Slot; turn?: TS.Node; from?: TS.Expression; /** Put there as the script is built, and not only known then. */ early: boolean }

/** Where a row stands: in a list, at `place` where that is written; or in a field of a record. */
interface Stand { in: Slot; place?: number }
interface Name extends Event { d: TS.Node; stands: readonly Stand[]; uses: Event[] }

/** `name` is for a row that stood in `list`; by the time of `use`, `move` may have put another there, or have taken it out. */
export interface MovedOn { name: TS.VariableDeclaration | TS.ParameterDeclaration | TS.BindingElement; use: TS.Node; move: TS.Node }

/** `row` is put somewhere at `at`, and is the same list there in JavaScript; `write` changes it in one of the places, and `read` asks the other after. */
export interface HeldTwice { at: TS.Node; row: TS.Expression | undefined; write: TS.Node; read: TS.Node; /** Not the list itself: a row in it. */ inside?: true }

const key = (s: Slot, more = 0): string => `${s.root.id}:${s.depth + more}`;
const CELLS: ReadonlySet<string> = new Set(["push", "unshift", "splice", "fill", "pop", "shift", "sort", "reverse", "copyWithin"]);
const COPIES: ReadonlySet<string> = new Set(["filter", "slice", "concat", "toSorted", "toReversed", "toSpliced", "with"]);
const TAKES: ReadonlySet<string> = new Set(["pop", "shift", "splice"]);
const GIVES: ReadonlySet<string> = new Set(["at", "find", "findLast"]);
/** The methods whose result is followed by itself. (Of any other, what it gives may be the rows of all it was handed.) */
const TELLS: ReadonlySet<string> = new Set([...COPIES, ...GIVES, "get", "sort", "reverse", "fill", "values", "reduce", "reduceRight", "map", "flatMap", "push", "unshift", "set", "add"]);

export class Held {
  private readonly ts: typeof TS;
  private readonly checker: TS.TypeChecker;
  private readonly root: TS.Node;
  private readonly workedOut: ReadonlySet<TS.Node>;
  private readonly madeBuilt: ReadonlySet<TS.Node>;
  private readonly ownCells: ReadonlySet<TS.Node>;
  private readonly constants: ReadonlySet<TS.Node>;
  private left = FAR;
  private readonly module: Env;
  private envs = 0;
  private readonly made = new Map<TS.Node, Map<string, Env>>();
  private readonly ids = new Map<TS.Node, number>();
  private readonly ownFields = new Map<TS.Node, string>();
  private readonly files: readonly TS.SourceFile[];
  private readonly roots = new Map<string, Root>();
  private readonly puts: Put[] = [];
  private readonly writes: Event[] = [];
  private readonly reads: Event[] = [];
  private readonly edges = new Map<string, Set<string>>();
  private readonly gone = new Set<TS.Node>();
  private readonly asking = new Set<string>();
  /** The names of rows that stand somewhere, each time one is made, and by the environment it is one of. */
  private readonly names = new Map<string, Name>();
  private readonly moves: (Event & { row?: number; from?: number })[] = [];

  /** `root`: the program's body; `workedOut`: what is worked out as the script is built, `builtLists` the lists changed then alone; `reached`: every function it may come to; `ownCells`: the names whose list, known as the script is built, was given cells of its own; `constants`: what the constants are made of. */
  constructor(ts: typeof TS, checker: TS.TypeChecker, files: readonly TS.SourceFile[], root: TS.Node, workedOut: ReadonlySet<TS.Node>, builtLists: ReadonlySet<TS.Node>, reached: readonly TS.Node[], beside: boolean, ownCells: ReadonlySet<TS.Node>, constants: ReadonlySet<TS.Node>) {
    this.ts = ts; this.ownCells = ownCells; this.constants = constants; this.checker = checker; this.files = files; this.root = root; this.workedOut = workedOut;
    this.madeBuilt = new Set([...builtLists].flatMap((d) => (ts.isVariableDeclaration(d) && d.initializer ? [this.unwrap(d.initializer)] : [])));
    this.module = this.env(undefined, undefined, [], true, true);
    for (const f of files) for (const s of f.statements) if (!this.within(root, s)) this.walk(s, this.module);
    const home = ts.isFunctionLike(root.parent) ? root.parent as Fn : undefined, main = this.env(home, this.module, [], false);
    this.walk(root, main);
    // (Of a function nobody is seen to call: what it is handed cannot be told, nor when.)
    for (const fn of reached) if (!this.gone.has(fn) && (fn as Fn).body) { const env = this.env(fn as Fn, this.within(fn, root) ? main : this.module, [{ node: fn, again: true, beside }], false); this.gone.add(fn); this.walk((fn as Fn).body!, env); }
  }

  /** A place where a row is put somewhere, or gets a name, in a program there was more of than is gone through. */
  get lost(): TS.Node | undefined { return this.left < 0 ? this.puts.find((p) => !this.isFresh(p))?.node ?? [...this.names.values()].find((n) => n.uses.length)?.d : undefined; }
  /** `l.push([1, 2])`: a row written there is nowhere else. (The rows in it may be: `{ l: [a] }`.) */
  private isFresh(p: Put): boolean { return !!p.from && p.slots.every((s) => !s.depth && s.root.at?.at(-1)?.node === this.unwrap(p.from!)); }

  private env(fn: Fn | undefined, up: Env | undefined, path: readonly Step[], built: boolean, before = false): Env { return { id: ++this.envs, fn, up, path, built, before, slots: new Map(), fns: new Map(), stands: new Map(), known: new Map() }; }
  private within(n: TS.Node, of: TS.Node): boolean { for (let p: TS.Node | undefined = n; p; p = p.parent) if (p === of) return true; return false; }
  private unwrap(e: TS.Expression): TS.Expression {
    const { ts } = this;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
    return e;
  }

  /** Whether a value may be a list: not a number, a text, a record. */
  private mayList(n: TS.Node): boolean { return this.listType(this.checker.getTypeAtLocation(n)); }
  private listType(t: TS.Type, depth = 0): boolean {
    const { ts, checker } = this;
    if (t.isUnionOrIntersection()) return depth < 4 && t.types.some((x) => this.listType(x, depth + 1));
    return !!(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) || checker.isArrayType(t) || checker.isTupleType(t);
  }

  /** Whether what stands in a slot may be a list, where its own type is a `T` of the function it goes by: `xs[i]` of `swap<T>(xs: T[], …)`. */
  private rows(e: TS.Node, slots: readonly Slot[]): Slot[] {
    const { ts, checker } = this;
    const own = checker.getTypeAtLocation(e), open = (t: TS.Type): boolean => !!(t.flags & ts.TypeFlags.TypeParameter) || (t.isUnionOrIntersection() && t.types.some(open));
    if (!open(own)) return [...slots];
    return slots.filter((s) => {
      const made = s.root.at?.at(-1)?.node;
      let t = made && checker.getTypeAtLocation(ts.isVariableDeclaration(made) || ts.isParameter(made) ? made.name : made);
      for (let d = 0; t && d < s.depth; d++) t = checker.getIndexTypeOfType(checker.getNonNullableType(t), ts.IndexKind.Number);
      return !t || this.listType(checker.getNonNullableType(t));
    });
  }

  /* ── Which slot an expression is ── */

  private slot(n: TS.Node, env: Env): Slot {
    let num = this.ids.get(n);
    if (num === undefined) this.ids.set(n, num = this.ids.size);
    return { root: this.rootNamed(`${num}@${env.id}`, [...env.path, { node: n }]), depth: 0 };
  }
  private field(name: string): Slot { return { root: this.rootNamed(`.${name}`, undefined), depth: 0 }; }
  /** `me.at`: of a record nobody else has, its own; else that of any record with such a field. */
  private fieldOf(on: TS.Expression, name: string): Slot { const x = this.unwrap(on), d = this.ts.isIdentifier(x) ? declarationOf(this.ts, this.checker, x) : undefined; return this.field(name + this.alone(d)); }
  /** The variable an object written out is the value of. */
  private declaredBy(o: TS.Expression): TS.Node { let up = o.parent; while (this.ts.isAsExpression(up) || this.ts.isParenthesizedExpression(up) || this.ts.isSatisfiesExpression(up)) up = up.parent; return up; }
  /** `const me = { hp: 5, at: [1, 1] };` in a function, only ever named as `me.…`: what its fields are told by, "" of any other. */
  private alone(d: TS.Node | undefined): string {
    const { ts } = this;
    if (!d || !ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name) || !d.initializer || !(d.parent.flags & ts.NodeFlags.Const) || !ts.isVariableStatement(d.parent.parent) || ts.isSourceFile(d.parent.parent.parent)) return "";
    const had = this.ownFields.get(d), { name } = d, made = this.unwrap(d.initializer);
    if (had !== undefined) return had;
    const handed = (n: TS.Node): boolean => {
      if (!ts.isIdentifier(n) || n === name || n.text !== name.text) return !!ts.forEachChild(n, (c) => handed(c) || undefined);
      return !(ts.isPropertyAccessExpression(n.parent) && (n.parent.expression === n || n.parent.name === n)) && (ts.isShorthandPropertyAssignment(n.parent) || declarationOf(ts, this.checker, n) === d);
    };
    const by = ts.isObjectLiteralExpression(made) && made.properties.every((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && !this.runsCode(p.initializer)) && !this.files.some(handed) ? `@${this.ownFields.size + 1}` : "";
    this.ownFields.set(d, by);
    return by;
  }
  /** Whether there is a function in something, or `this`. */
  private runsCode(n: TS.Node): boolean { return this.ts.isFunctionLike(n) || n.kind === this.ts.SyntaxKind.ThisKeyword || !!this.ts.forEachChild(n, (c) => this.runsCode(c) || undefined); }
  private rootNamed(id: string, at: readonly Step[] | undefined): Root { let r = this.roots.get(id); if (!r) this.roots.set(id, r = { id, at }); return r; }
  private inside(slots: readonly Slot[]): Slot[] { return slots.map((s) => ({ root: s.root, depth: s.depth + 1 })); }
  private all(...many: readonly (readonly Slot[])[]): Slot[] { const by = new Map(many.flat().map((s) => [`${key(s)}/${s.at ?? ""}`, s])); return [...by.values()]; }

  /** The environment a name is one of. */
  private home(d: TS.Node, env: Env): Env {
    let fn: TS.Node | undefined = d.parent;
    while (fn && !this.ts.isFunctionLike(fn)) fn = fn.parent;
    if (this.ts.isParameter(d)) fn = d.parent;
    for (let e: Env | undefined = env; e; e = e.up) if (e.fn === fn) return e;
    return this.module;
  }

  /** The slots a list may be kept in. */
  of(e: TS.Expression, env: Env): Slot[] {
    const x = this.unwrap(e), had = env.known.get(x), id = `${this.ids.get(x) ?? this.ids.set(x, this.ids.size).get(x)}@${env.id}`;
    if (had) return had;
    if (this.asking.has(id)) return [];
    this.asking.add(id);
    const out = this.found(x, env);
    this.asking.delete(id);
    if (!this.asking.size) env.known.set(x, out);
    return out;
  }

  private found(x: TS.Expression, env: Env): Slot[] {
    const { ts, checker } = this;
    if (ts.isIdentifier(x)) { const d = declarationOf(ts, checker, x); return d ? this.named(d, env) : []; }
    const f = fieldAt(ts, checker, x);
    if (f && !(this.mayList(f.on) && /^\d+$/.test(f.key))) {
      const d = f.symbol?.valueDeclaration;
      if (d && ts.isVariableDeclaration(d)) return this.named(d, env);
      // (`get rows() { return this.all; }`)
      if (d && ts.isGetAccessor(d) && d.body) return this.all(...this.returned(d as Fn).map((r) => this.of(r, this.env(d as Fn, this.home(d, env), env.path, env.built, env.before))));
      // (`o.a` of an object made of pairs: whatever was put in it.)
      return f.symbol ? [this.fieldOf(f.on, f.key)] : [this.field(f.key), ...this.inside(this.of(f.on, env))];
    }
    if (ts.isElementAccessExpression(x)) {
      const on = this.unwrap(x.expression), at = this.unwrap(x.argumentExpression);
      if (ts.isArrayLiteralExpression(on) && ts.isNumericLiteral(at) && on.elements[+at.text] && !on.elements.some((y) => ts.isSpreadElement(y))) return this.of(on.elements[+at.text], env);
      const place = ts.isNumericLiteral(at) ? +at.text : undefined;
      return this.inside(this.of(on, env)).map((s) => (place === undefined ? s : { ...s, at: place }));
    }
    if (ts.isConditionalExpression(x)) return this.all(this.of(x.whenTrue, env), this.of(x.whenFalse, env));
    if (ts.isBinaryExpression(x)) {
      const op = x.operatorToken.kind, K = ts.SyntaxKind;
      if (op === K.QuestionQuestionToken || op === K.BarBarToken || op === K.AmpersandAmpersandToken) return this.all(this.of(x.left, env), this.of(x.right, env));
      if (op === K.CommaToken || op === K.EqualsToken) return this.of(x.right, env);
    }
    if (ts.isCallExpression(x)) return this.called(x, env);
    return [this.slot(x, env)];
  }

  private named(d: TS.Node, env: Env): Slot[] {
    const { ts } = this, home = this.home(d, env);
    if (ts.isParameter(d)) return home.slots.get(d) ?? [this.slot(d, home)];
    if (ts.isBindingElement(d)) return this.taken(d, env);
    if (!ts.isVariableDeclaration(d)) return [this.slot(d, home)];
    if (ts.isForOfStatement(d.parent.parent)) return this.each(d.parent.parent.expression, home);
    if (!d.initializer || this.ownList(d, home)) return [this.slot(d, home)];
    return this.of(d.initializer, home);
  }

  /** What a for…of over an expression gives each turn: a row, or of `entries()` nothing that is a list itself. */
  private each(e: TS.Expression, env: Env): Slot[] { return this.entries(e) ? [] : this.inside(this.of(e, env)); }
  private entries(e: TS.Expression): TS.Expression | undefined { const { ts } = this, x = this.unwrap(e); return ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "entries" && !this.target(x) ? x.expression.expression : undefined; }

  /** `[a, b]` or `{ at }` of a pattern: the row, or the field, a name in it is for. */
  private taken(d: TS.BindingElement, env: Env): Slot[] {
    const { ts } = this, pattern = d.parent, of = pattern.parent, home = this.home(d, env);
    if (ts.isObjectBindingPattern(pattern)) return d.dotDotDotToken ? [] : [this.field((d.propertyName ?? d.name).getText().replace(/^["']|["']$/g, ""))];
    const i = pattern.elements.indexOf(d), loop = ts.isVariableDeclaration(of) && ts.isForOfStatement(of.parent.parent) ? of.parent.parent.expression : undefined, over = loop && this.entries(loop);
    if (over) return i === 1 ? this.inside(this.of(over, home)) : [];
    if (d.dotDotDotToken) return [this.slot(d, home)];
    if (ts.isVariableDeclaration(of) && !loop && of.initializer) {
      const made = this.unwrap(of.initializer);
      if (ts.isArrayLiteralExpression(made) && made.elements[i] && !made.elements.slice(0, i + 1).some((y) => ts.isSpreadElement(y))) return this.of(made.elements[i], home);
    }
    const from = ts.isBindingElement(of) ? this.taken(of, env) : ts.isParameter(of) ? home.slots.get(of) ?? [] : loop ? this.each(loop, home) : of.initializer ? this.of(of.initializer, home) : [];
    return this.inside(from);
  }

  private readonly again = new Map<TS.Node, boolean>();
  /** Whether a variable is given another list whole: it has cells of its own then, which are filled anew. */
  private givenAgain(d: TS.VariableDeclaration): boolean {
    const { ts } = this, had = this.again.get(d);
    if (had !== undefined) return had;
    let is = false;
    const look = (n: TS.Node): void => { if (is) return; if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && this.places(n.left).some((x) => ts.isIdentifier(x) && declarationOf(ts, this.checker, x) === d)) is = true; ts.forEachChild(n, look); };
    if (!(d.parent.flags & ts.NodeFlags.Const)) look(this.ts.isSourceFile(d.parent.parent.parent) ? this.root.getSourceFile() : d.parent.parent.parent);
    this.again.set(d, is);
    return is;
  }

  /** Whether a name has cells of its own: given another list whole, or `const q = P[0]` of what the script knew, changed through `q`. */
  private ownList(d: TS.VariableDeclaration, env: Env): boolean {
    if (this.givenAgain(d)) return true;
    const made = d.initializer && this.unwrap(d.initializer);
    return !!made && this.ownCells.has(d) && this.of(made, env).some((s) => { const by = s.root.at?.at(-1)?.node; return !by || !this.within(by, made); });
  }

  /** The places an assignment gives something, each of a pattern too. */
  private places(e: TS.Expression): TS.Expression[] {
    const { ts } = this, x = this.unwrap(e);
    if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap((y) => (ts.isOmittedExpression(y) ? [] : this.places(ts.isSpreadElement(y) ? y.expression : ts.isBinaryExpression(y) ? y.left : y)));
    if (ts.isObjectLiteralExpression(x)) return x.properties.flatMap((y) => (ts.isPropertyAssignment(y) ? this.places(ts.isBinaryExpression(y.initializer) ? y.initializer.left : y.initializer) : ts.isShorthandPropertyAssignment(y) ? [y.name] : []));
    return [x];
  }

  /* ── Functions ── */

  /** The function of the script a call runs, by its name; one handed to it is `closures`. */
  private target(call: TS.CallExpression): Fn | undefined {
    const { ts } = this, d = this.checker.getResolvedSignature(call)?.declaration;
    if (d && ts.isFunctionLike(d) && (d as Fn).body && !d.getSourceFile().isDeclarationFile) return d as Fn;
    // (`const add = game((l: number[], n) => …)`)
    const by = ts.isIdentifier(call.expression) ? declarationOf(ts, this.checker, call.expression) : undefined, init = by && ts.isVariableDeclaration(by) && by.initializer ? this.unwrap(by.initializer) : undefined, only = init && ts.isCallExpression(init) && init.arguments.length === 1 ? this.unwrap(init.arguments[0]) : undefined;
    return only && (ts.isArrowFunction(only) || ts.isFunctionExpression(only)) ? only : undefined;
  }

  /** The functions a value may be; undefined where that cannot be told. */
  private closures(e: TS.Expression, env: Env, depth = 0): Closure[] | undefined {
    const { ts } = this, x = this.unwrap(e);
    if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) return [{ fn: x, env }];
    if (depth > 8) return undefined;
    if (ts.isConditionalExpression(x)) { const a = this.closures(x.whenTrue, env, depth + 1), b = this.closures(x.whenFalse, env, depth + 1); return a && b && [...a, ...b]; }
    if (ts.isCallExpression(x)) {
      const own = this.runs(x, env)?.map((c) => { const inner = this.deep(c.fn, env) ? undefined : this.enteredBy(c, x, env); return inner && this.returned(c.fn).map((r) => this.closures(r, inner, depth + 1)); });
      return own?.every((all) => all?.length && all.every((y) => y)) ? own.flatMap((all) => all!.flatMap((y) => y!)) : undefined;
    }
    const d = ts.isIdentifier(x) ? declarationOf(ts, this.checker, x) : undefined;
    if (!d) return undefined;
    const home = this.home(d, env);
    if (ts.isParameter(d)) return home.fns.get(d);
    if (ts.isFunctionDeclaration(d) && d.body) return [{ fn: d, env: home }];
    return ts.isVariableDeclaration(d) && d.initializer && d.parent.flags & ts.NodeFlags.Const ? this.closures(d.initializer, home, depth + 1) : undefined;
  }

  private runs(call: TS.CallExpression, env: Env): Closure[] | undefined {
    const fn = this.target(call);
    // (`rowsOf(P)()`, and `get()` of `const get = rowsOf(P)`: the function given back, with what the one that gave it was handed.)
    const by = fn && !this.ts.isPropertyAccessExpression(call.expression) ? this.closures(call.expression, env) : undefined;
    if (by) return by;
    // (Of a parameter that is a function, `g(r)`, the signature names its type, and no body.)
    return fn ? [{ fn, env: this.home(this.ts.isVariableDeclaration(fn.parent) ? fn.parent : fn, env) }] : this.closures(call.expression, env);
  }

  /** What a function runs with: the same for the same call in the same run of the function around it. */
  private entered({ fn, env: up }: Closure, call: TS.Node, env: Env, step: Omit<Step, "node">, given: (i: number, p: TS.ParameterDeclaration) => { slots?: Slot[]; fns?: Closure[]; stands?: Stand[] }): Env {
    let by = this.made.get(call);
    if (!by) this.made.set(call, by = new Map());
    const id = `${env.id}/${up.id}/${this.ids.get(fn) ?? this.ids.set(fn, this.ids.size).get(fn)}`, had = by.get(id);
    if (had) return had;
    const made = this.env(fn, up, [...env.path, { node: call, ...step }], env.built || this.isBuilt(call), env.before);
    by.set(id, made);
    fn.parameters.forEach((p, i) => {
      const { slots, fns, stands } = given(i, p);
      made.fns.set(p, fns);
      if (stands) made.stands.set(p, stands);
      made.slots.set(p, slots ?? (p.initializer ? this.of(p.initializer, made) : [this.slot(p, made)]));
    });
    return made;
  }

  private enteredBy(c: Closure, call: TS.CallExpression | TS.NewExpression, env: Env, step: Omit<Step, "node"> = {}): Env {
    const { ts } = this, args = call.arguments ?? [];
    return this.entered(c, call, env, step, (i, p) => {
      if (p.dotDotDotToken) return { slots: [this.slot(p, env)] };
      const spread = args.findIndex((a) => ts.isSpreadElement(a)), a = args[i];
      if (spread >= 0 && i >= spread) return { slots: this.inside(this.of((args[spread] as TS.SpreadElement).expression, env)) };
      return a ? { slots: this.of(a, env), fns: this.closures(a, env), stands: ts.isArrayBindingPattern(p.name) ? this.laidOut(a, env) : this.stands(a, env) } : {};
    });
  }

  private readonly gives = new Map<TS.Node, TS.Expression[]>();
  private returned(fn: Fn): TS.Expression[] {
    const { ts } = this;
    let out = this.gives.get(fn);
    if (out) return out;
    this.gives.set(fn, out = []);
    const look = (n: TS.Node): void => { if (ts.isReturnStatement(n)) { if (n.expression) out!.push(n.expression); } else if (!ts.isFunctionLike(n)) ts.forEachChild(n, look); };
    if (fn.body && ts.isBlock(fn.body)) ts.forEachChild(fn.body, look); else if (fn.body) out.push(fn.body as TS.Expression);
    return out;
  }

  /** How often a function is being gone through already: one that calls itself is followed once more. */
  private deep(fn: Fn, env: Env): boolean {
    let times = 0;
    const { path } = env, runs = (n: TS.Node): boolean => this.ts.isCallExpression(n) && this.target(n) === fn;
    for (const s of path) if (runs(s.node)) times++;
    return times > 1 || path.length > 40;
  }

  /** The function a list's method, `l.forEach(f)`, `Array.from(l, f)`, is given, run with the rows. */
  private handed(call: TS.CallExpression, env: Env): { closures: Closure[] | undefined; enter(c: Closure): Env } | undefined {
    const { ts } = this, on = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined, method = on && (call.expression as TS.PropertyAccessExpression).name.text;
    if (!on) return undefined;
    const from = method === "from" && ts.isIdentifier(on) && on.text === "Array", by = call.arguments[from ? 1 : 0];
    if (!by || !this.checker.getSignaturesOfType(this.checker.getNonNullableType(this.checker.getTypeAtLocation(by)), ts.SignatureKind.Call).length) return undefined;
    const list = this.of(from ? call.arguments[0] : on, env), row = this.inside(list), start = call.arguments[1];
    return {
      closures: this.closures(by, env),
      enter: (c) => this.entered(c, call, env, { again: true }, (i, p) => {
        if (p.dotDotDotToken) return {};
        if (method === "reduce" || method === "reduceRight") return i === 0 ? { slots: this.all(start ? this.of(start, env) : row, ...this.returned(c.fn).filter((r) => !ts.isIdentifier(this.unwrap(r))).map(() => [] as Slot[])) } : i === 1 ? { slots: row } : { slots: list };
        return i === 0 ? { slots: row, stands: list.map((s) => ({ in: s })) } : { slots: i === 1 && (method === "sort" || method === "toSorted") ? row : i === 2 ? list : [] };
      }),
    };
  }

  /** What a call gives, where that is a list. */
  private called(call: TS.CallExpression, env: Env): Slot[] {
    const { ts } = this, own = this.runs(call, env);
    if (own) return this.all(...own.map((c) => (this.deep(c.fn, env) ? [this.slot(call, env)] : ((e) => this.all(...this.returned(c.fn).map((r) => this.of(r, e))))(this.enteredBy(c, call, env)))));
    const on = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined, method = on && (call.expression as TS.PropertyAccessExpression).name.text;
    if (on && method && !libraryCallName(ts, this.checker, call)) {
      if (GIVES.has(method) || method === "get") return this.inside(this.of(on, env));
      if (method === "sort" || method === "reverse" || method === "fill" || (method === "values" && !this.isGlobal(on))) return this.of(on, env);
      if (method === "reduce" || method === "reduceRight") {
        const by = this.handed(call, env);
        return this.all(call.arguments[1] ? this.of(call.arguments[1], env) : this.inside(this.of(on, env)), ...(by?.closures ?? []).flatMap((c) => this.returned(c.fn).map((r) => this.of(r, by!.enter(c)))));
      }
    }
    return [this.slot(call, env)];
  }

  /* ── What is done, in the order it is done ── */

  private isBuilt(n: TS.Node): boolean { for (let p: TS.Node | undefined = n; p && p !== this.root && !this.ts.isFunctionLike(p); p = p.parent) if (this.workedOut.has(p)) return true; return false; }
  /** Whether what is put somewhere at a place is put there as the script is built: in a constant, by a line that is worked out whole. (`c.push({ at: P[0] })` puts what is known then, in the game.) */
  private madeEarly(n: TS.Node): boolean { for (let p: TS.Node | undefined = n; p && p !== this.root && !this.ts.isFunctionLike(p); p = p.parent) if (this.workedOut.has(p) && (this.constants.has(p) || this.ts.isExpressionStatement(p.parent))) return true; return false; }
  private event(n: TS.Node, env: Env, slots: readonly Slot[]): Event { return { node: n, steps: [...env.path, { node: n }], slots, before: env.before, built: env.built || this.isBuilt(n) }; }

  private read(e: TS.Node, slots: readonly Slot[], env: Env): void { if (slots.length) this.reads.push(this.event(e, env, slots)); }
  /** A list handed on whole: its cells are read, and those of its rows. */
  private whole(e: TS.Expression, env: Env): void { if (this.mayList(e)) { const s = this.of(e, env); this.read(e, this.all(s, this.inside(s), this.inside(this.inside(s))), env); } }
  private write(n: TS.Node, list: TS.Expression, env: Env): void { const s = this.of(list, env); if (s.length) this.writes.push(this.event(n, env, s)); }
  /** Rows put where others were, taken out, or in another order: `row`, the one place that is given another; `from`, the first that is. */
  private move(n: TS.Node, slots: readonly Slot[], env: Env, which: { row?: number; from?: number } = {}): void { if (slots.length) this.moves.push({ ...this.event(n, env, slots), ...which }); }

  /** A list put into a slot: a copy of it in the map. */
  private put(at: TS.Node, from: readonly Slot[], to: readonly Slot[], env: Env, row?: TS.Expression, turn?: TS.Node): void {
    if (!from.length) return;
    this.read(at, this.all(from, this.inside(from), this.inside(this.inside(from))), env);
    for (const t of to) {
      this.puts.push({ ...this.event(at, env, from), early: env.built || this.madeEarly(at), to: t, ...(turn ? { turn } : {}), ...(row ? { from: row } : {}) });
      for (const s of from) for (const d of DEEP) { const a = key(s, d), b = key(t, d); let set = this.edges.get(a); if (!set) this.edges.set(a, set = new Set()); set.add(b); }
    }
  }
  /** `P` of `P.filter(…).slice(1)`: whose rows they are all along. */
  private kept(e: TS.Expression): TS.Expression { const { ts } = this, x = this.unwrap(e); return ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && COPIES.has(x.expression.name.text) ? this.kept(x.expression.expression) : e; }
  private store(e: TS.Expression, to: readonly Slot[], env: Env, at: TS.Node = e): void {
    this.pass(e, env);
    // (`s = s.sort(…)`: the list itself.)
    if (this.mayList(e)) this.put(at, this.rows(e, this.of(e, env)), to.filter((t) => t.depth || !t.root.at || !this.of(e, env).some((s) => key(s) === key(t))), env, e, this.turnOf(e, env));
  }

  /** The loop, or the call that runs a function for each row, that a name is the row of. */
  private turnOf(e: TS.Expression, env: Env): TS.Node | undefined {
    const { ts } = this, x = this.unwrap(e), d = ts.isIdentifier(x) ? declarationOf(ts, this.checker, x) : undefined;
    let of: TS.Node | undefined = d;
    while (of && ts.isBindingElement(of) && ts.isArrayBindingPattern(of.parent)) of = of.parent.parent;
    if (of && ts.isVariableDeclaration(of) && ts.isForOfStatement(of.parent.parent)) return of.parent.parent;
    if (d && ts.isParameter(d) && d.parent.parameters[0] === d) { const last = this.home(d, env).path.at(-1); return last?.again ? last.node : undefined; }
    return undefined;
  }

  /** Goes through an expression whose value goes on under a name, or is asked for a part: the list itself is not read there. */
  private pass(e: TS.Expression, env: Env): void {
    const { ts } = this, x = this.unwrap(e);
    if (ts.isIdentifier(x)) { this.used(x, env); return; }
    if (x.kind === ts.SyntaxKind.ThisKeyword) return;
    if (ts.isPropertyAccessExpression(x)) { this.pass(x.expression, env); if (x.name.text === "length") this.read(x, this.mayList(x.expression) ? this.of(x.expression, env) : [], env); return; }
    if (ts.isElementAccessExpression(x)) { this.pass(x.expression, env); this.walk(x.argumentExpression, env); if (this.mayList(x.expression)) this.read(x, this.of(x.expression, env), env); return; }
    if (ts.isConditionalExpression(x)) { this.walk(x.condition, env); this.pass(x.whenTrue, env); this.pass(x.whenFalse, env); return; }
    if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(x.operatorToken.kind)) { this.pass(x.left, env); this.pass(x.right, env); return; }
    if (ts.isCallExpression(x)) { this.call(x, env); return; }
    this.walk(x, env);
  }

  private walk(n: TS.Node, env: Env): void {
    const { ts } = this;
    if (--this.left < 0 || ts.isTypeNode(n) || ts.isFunctionLike(n) || ts.isImportDeclaration(n) || ts.isInterfaceDeclaration(n)) return;
    if (ts.isClassLike(n)) { for (const m of n.members) if (ts.isPropertyDeclaration(m) && m.initializer) this.store(m.initializer, [this.field(m.name.getText())], env); return; }
    if (ts.isVariableDeclaration(n)) {
      const e = n.initializer;
      if (!e) { if (ts.isForOfStatement(n.parent.parent)) this.name(n.name, env); return; }
      if (ts.isIdentifier(n.name) && this.ownList(n, env) && this.mayList(n.name)) this.store(e, this.named(n, env), env);
      else { this.pass(e, env); if (ts.isArrayBindingPattern(n.name)) this.read(e, this.of(e, env), env); }
      this.name(n.name, env);
      return;
    }
    if (ts.isForOfStatement(n)) { this.pass(n.expression, env); if (this.mayList(n.expression)) this.read(n.expression, this.of(n.expression, env), env); this.walk(n.initializer, env); this.walk(n.statement, env); return; }
    if (ts.isReturnStatement(n)) { if (n.expression) this.pass(n.expression, env); return; }
    if (ts.isExpressionStatement(n)) { this.pass(n.expression, env); return; }
    if (ts.isArrayLiteralExpression(n)) { this.literal(n, env); return; }
    if (ts.isObjectLiteralExpression(n)) {
      for (const p of n.properties) {
        if (ts.isPropertyAssignment(p)) { if (this.mayList(p.initializer) && !ts.isComputedPropertyName(p.name)) this.store(p.initializer, [this.field(p.name.getText().replace(/^["']|["']$/g, "") + this.alone(this.declaredBy(n)))], env); else this.walk(p.initializer, env); }
        else if (ts.isShorthandPropertyAssignment(p)) { if (this.mayList(p.name)) this.store(p.name, [this.field(p.name.text)], env); else this.used(p.name, env); }
        else if (ts.isSpreadAssignment(p)) this.pass(p.expression, env);
      }
      return;
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) { this.assign(n, env); return; }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) { this.pass(n.operand, env); this.changed(n, this.unwrap(n.operand), env); return; }
    if (ts.isCallExpression(n)) { this.call(n, env); this.whole(n, env); return; }
    if (ts.isNewExpression(n)) { this.fresh(n, env); return; }
    if (ts.isIdentifier(n)) { if (!(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && ts.isExpression(n) && !ts.isJsxAttribute(n.parent)) { this.used(n, env); this.whole(n, env); } return; }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) { this.pass(n, env); this.whole(n, env); return; }
    if (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) { this.walk(n.expression, env); return; }
    ts.forEachChild(n, (c) => this.walk(c, env));
  }

  /** The names a declaration makes for rows that stand somewhere. */
  private name(n: TS.BindingName, env: Env): void {
    const { ts } = this;
    if (!ts.isIdentifier(n)) { for (const el of n.elements) if (ts.isBindingElement(el)) { this.name(el.name, env); if (el.initializer) this.walk(el.initializer, env); } return; }
    const d = n.parent;
    if (!(ts.isVariableDeclaration(d) || ts.isBindingElement(d) || ts.isParameter(d)) || !this.mayList(n) || (ts.isVariableDeclaration(d) && this.ownList(d, env))) return;
    const stands = this.rows(n, this.named(d, env)).length ? this.standsOf(d, env) : [], id = `${this.ids.get(d) ?? this.ids.set(d, this.ids.size).get(d)}@${env.id}`;
    if (stands.length) this.names.set(id, { ...this.event(d, env, []), d, stands, uses: [] });
  }
  private used(x: TS.Identifier, env: Env): void {
    const d = declarationOf(this.ts, this.checker, x);
    if (d && x !== (d as TS.NamedDeclaration).name) this.names.get(`${this.ids.get(d)}@${this.home(d, env).id}`)?.uses.push(this.event(x, env, []));
  }

  /** Where the row, or the record, an expression names stands: in which list, or field, and in what that is. */
  private stands(e: TS.Expression, env: Env, depth = 0): Stand[] {
    const { ts, checker } = this, x = this.unwrap(e), f = fieldAt(ts, checker, x), next = (y: TS.Expression, of = env): Stand[] => this.stands(y, of, depth + 1);
    if (depth > 10) return [];
    if (ts.isIdentifier(x)) { const d = declarationOf(ts, checker, x); return d ? this.standsOf(d, env, depth + 1) : []; }
    if (f && !(this.mayList(f.on) && /^\d+$/.test(f.key))) return [{ in: this.fieldOf(f.on, f.key) }, ...next(f.on)];
    if (ts.isElementAccessExpression(x)) { const at = this.unwrap(x.argumentExpression); return [...this.of(x.expression, env).map((s) => ({ in: s, ...(ts.isNumericLiteral(at) ? { place: +at.text } : {}) })), ...next(x.expression)]; }
    if (ts.isConditionalExpression(x)) return [...next(x.whenTrue), ...next(x.whenFalse)];
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return [...next(x.left), ...next(x.right)];
    if (!ts.isCallExpression(x)) return [];
    const own = this.runs(x, env);
    if (own) return own.flatMap((c) => { if (this.deep(c.fn, env)) return []; const inner = this.enteredBy(c, x, env); return this.returned(c.fn).flatMap((r) => next(r, inner)); });
    const on = ts.isPropertyAccessExpression(x.expression) && GIVES.has(x.expression.name.text) ? x.expression.expression : undefined;
    return on ? [...this.of(on, env).map((s) => ({ in: s })), ...next(on)] : [];
  }
  /** `[P[0], P[1]]`, taken apart by a pattern: where the rows written there stand. */
  private laidOut(e: TS.Expression, env: Env, depth = 0): Stand[] {
    const { ts } = this, x = this.unwrap(e);
    return ts.isArrayLiteralExpression(x) && depth < 6 ? x.elements.flatMap((y) => this.laidOut(ts.isSpreadElement(y) ? y.expression : y, env, depth + 1)) : this.stands(x, env, depth);
  }
  private standsOf(d: TS.Node, env: Env, depth = 0): Stand[] {
    const { ts } = this, home = this.home(d, env);
    if (ts.isParameter(d)) return home.stands.get(d) ?? [];
    if (ts.isVariableDeclaration(d)) {
      const loop = ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : undefined;
      return loop ? (this.entries(loop) ? [] : [...this.of(loop, home).map((s) => ({ in: s })), ...this.stands(loop, home, depth + 1)]) : d.initializer && !this.ownList(d, home) ? this.stands(d.initializer, home, depth + 1) : [];
    }
    if (!ts.isBindingElement(d) || d.dotDotDotToken) return [];
    const of = d.parent.parent, i = d.parent.elements.indexOf(d as never), loop = ts.isVariableDeclaration(of) && ts.isForOfStatement(of.parent.parent) ? of.parent.parent.expression : undefined, over = loop && this.entries(loop);
    if (over) return i === 1 ? this.of(over, home).map((s) => ({ in: s })) : [];
    const made = ts.isVariableDeclaration(of) ? loop ?? of.initializer : undefined, laid = made && this.unwrap(made);
    const outer = laid && ts.isArrayLiteralExpression(laid) ? this.laidOut(!loop && laid.elements[i] && !laid.elements.slice(0, i + 1).some((y) => ts.isSpreadElement(y)) ? laid.elements[i] : laid, home) : this.standsOf(of, env, depth + 1);
    if (ts.isObjectBindingPattern(d.parent)) return [{ in: this.field((d.propertyName ?? d.name).getText().replace(/^["']|["']$/g, "")) }, ...outer];
    const list = ts.isParameter(of) ? home.slots.get(of) ?? [] : ts.isBindingElement(of) ? this.taken(of, env) : loop ? this.each(loop, home) : of.initializer ? this.of(of.initializer, home) : [];
    return [...list.map((s) => ({ in: s, place: i })), ...outer];
  }

  private literal(n: TS.ArrayLiteralExpression, env: Env): void {
    const { ts } = this, to = this.inside([this.slot(n, env)]);
    for (const y of n.elements) {
      if (!ts.isSpreadElement(y)) { if (this.mayList(y)) this.store(y, to, env); else this.walk(y, env); continue; }
      this.pass(y.expression, env);
      this.read(y.expression, this.of(y.expression, env), env);
      this.put(y, this.inside(this.of(y.expression, env)), to, env, y.expression, y);
    }
  }

  /** `l[i] = …`, `l.length = 0`: a cell of a list. */
  private changed(at: TS.Node, x: TS.Expression, env: Env): void {
    const { ts } = this, whole = this.ts.isBinaryExpression(at) && this.mayList(x);
    if (ts.isElementAccessExpression(x) && this.mayList(x.expression)) {
      this.write(at, x.expression, env);
      const i = this.unwrap(x.argumentExpression);
      if (!this.plain(x)) this.move(at, this.of(x.expression, env), env, ts.isNumericLiteral(i) ? { row: +i.text } : {});
    } else if (ts.isPropertyAccessExpression(x) && x.name.text === "length" && this.mayList(x.expression)) { this.write(at, x.expression, env); this.move(at, this.of(x.expression, env), env); }
    else if (whole) this.move(at, this.of(x, env), env);
  }
  private plain(n: TS.Node): boolean { const t = this.checker.getTypeAtLocation(n), { ts } = this; return !!(t.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.StringLike)); }

  private assign(n: TS.BinaryExpression, env: Env): void {
    const { ts } = this, left = this.unwrap(n.left), right = this.unwrap(n.right), text = (x: TS.Node) => x.getText().replace(/\s+/g, "");
    const into = (x: TS.Expression, e: TS.Expression | undefined): void => {
      if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) this.pass(x.expression, env);
      if (ts.isElementAccessExpression(x)) this.walk(x.argumentExpression, env);
      if (e) { if (this.mayList(e) && this.mayList(x)) { if (this.givenOn(n, x, e)) this.pass(e, env); else this.store(e, this.of(x, env), env, n); } else this.walk(e, env); }
      this.changed(n, x, env);
    };
    if (!ts.isArrayLiteralExpression(left)) {
      if (ts.isObjectLiteralExpression(left)) { this.pass(right, env); for (const x of this.places(left)) into(x, undefined); }
      else into(left, right);
      return;
    }
    // (`[l[i], l[j]] = [l[j], l[i]]`: the same rows, in other places of the list.)
    const same = ts.isArrayLiteralExpression(right) && text(left).slice(1, -1).split(",").sort().join() === text(right).slice(1, -1).split(",").sort().join();
    if (!ts.isArrayLiteralExpression(right)) { this.pass(right, env); if (this.mayList(right)) this.read(right, this.of(right, env), env); }
    left.elements.forEach((y, i) => { if (ts.isOmittedExpression(y)) return; const e = ts.isArrayLiteralExpression(right) ? right.elements[i] : undefined; if (same && e) this.pass(e, env); for (const x of this.places(ts.isSpreadElement(y) ? y.expression : y)) into(x, same || !e || ts.isSpreadElement(e) ? undefined : e); });
  }

  /** `l[i] = l[j]; l[j] = …;`: the row is in two places until the next statement alone. */
  private givenOn(n: TS.BinaryExpression, x: TS.Expression, e: TS.Expression): boolean {
    const { ts } = this, from = this.unwrap(e), line = n.parent, text = (y: TS.Node) => y.getText().replace(/\s+/g, "");
    if (!ts.isElementAccessExpression(x) || !ts.isElementAccessExpression(from) || !ts.isExpressionStatement(line) || !(ts.isBlock(line.parent) || ts.isSourceFile(line.parent))) return false;
    const next = line.parent.statements[line.parent.statements.indexOf(line) + 1], then = next && ts.isExpressionStatement(next) && ts.isBinaryExpression(next.expression) && next.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken ? next.expression : undefined;
    return !!then && text(then.left) === text(from) && !text(then.right).includes(text(x));
  }

  private fresh(n: TS.NewExpression, env: Env): void {
    const { ts } = this, d = this.checker.getSymbolAtLocation(n.expression), cls = d?.declarations?.find((x) => ts.isClassLike(x)) as TS.ClassLikeDeclaration | undefined;
    if (!cls || cls.getSourceFile().isDeclarationFile) { n.arguments?.forEach((a) => this.walk(a, env)); this.passedOn(n, n.arguments ?? [], env); return; }
    const by = this.checker.getResolvedSignature(n)?.declaration as Fn | undefined;
    this.args(n, env);
    this.fields(cls, env);
    if (by?.body && ts.isConstructorDeclaration(by)) this.enter(by, this.enteredBy({ fn: by, env: this.home(cls, env) }, n, env));
  }
  /** What the fields of a class start as, those of the classes it is made from too. */
  private fields(cls: TS.ClassLikeDeclaration, env: Env, depth = 0): void {
    const { ts } = this, made = this.home(cls, env);
    for (const m of cls.members) if (ts.isPropertyDeclaration(m) && m.initializer) this.store(m.initializer, [this.field(m.name.getText())], made.built ? { ...env, fn: undefined, up: made } : env);
    const base = cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0], up = base && this.checker.getSymbolAtLocation(base.expression)?.declarations?.find((x) => ts.isClassLike(x)) as TS.ClassLikeDeclaration | undefined;
    if (up && depth < 6) this.fields(up, env, depth + 1);
  }

  private enter(fn: Fn, env: Env): void {
    const { ts } = this;
    this.gone.add(fn);
    // (`constructor(public at: number[])`)
    if (ts.isConstructorDeclaration(fn)) for (const p of fn.parameters) if (ts.isIdentifier(p.name) && ts.canHaveModifiers(p) && ts.getModifiers(p)?.length && this.mayList(p.name)) { const by = env.path.at(-1)?.node, given = by && ts.isNewExpression(by) ? by.arguments?.[fn.parameters.indexOf(p)] : undefined; this.put(given ?? p, env.slots.get(p) ?? [], [this.field(p.name.text)], env, given ?? p.name); }
    for (const p of fn.parameters) this.name(p.name, env);
    if (ts.isBlock(fn.body!)) this.walk(fn.body, env); else this.pass(fn.body as TS.Expression, env);
  }

  private args(n: TS.CallExpression | TS.NewExpression, env: Env): void { for (const a of n.arguments ?? []) { const x = this.ts.isSpreadElement(a) ? a.expression : a; this.pass(x, env); if (x !== a) this.read(x, this.of(x, env), env); } }

  private call(n: TS.CallExpression, env: Env): void {
    const { ts, checker } = this, lib = isOnCall(ts, checker, n) ? "on" : libraryCallName(ts, checker, n);
    if (lib === "program" || lib === "trigger") return;
    const own = lib ? undefined : this.runs(n, env);
    if (own) {
      if (ts.isPropertyAccessExpression(n.expression)) this.pass(n.expression.expression, env);
      this.args(n, env);
      for (const c of own) if (!this.deep(c.fn, env)) {
        const inner = this.enteredBy(c, n, env), rest = c.fn.parameters.find((p) => p.dotDotDotToken);
        // (`...rows`: a list the call makes.)
        if (rest) for (const a of (n.arguments ?? []).slice(c.fn.parameters.indexOf(rest))) { const x = ts.isSpreadElement(a) ? a.expression : a; if (this.mayList(x)) this.put(a, x === a ? this.of(x, env) : this.inside(this.of(x, env)), this.inside(inner.slots.get(rest) ?? []), env, x, x === a ? undefined : a); }
        this.enter(c.fn, inner);
      }
      return;
    }
    if (lib) {
      for (const a of n.arguments) {
        const x = this.unwrap(a), given = checker.getSignaturesOfType(checker.getTypeAtLocation(x), ts.SignatureKind.Call).length ? this.closures(x, env) : undefined;
        // (What is handed to start(), until() or an event goes on beside the rest.)
        if (given) { for (const c of given) this.enter(c.fn, this.entered(c, n, env, { again: true, beside: true }, () => ({}))); continue; }
        const task = lib === "start" && ts.isCallExpression(x) ? this.runs(x, env) : undefined;
        if (task) { this.args(x as TS.CallExpression, env); for (const c of task) if (!this.deep(c.fn, env)) this.enter(c.fn, this.enteredBy(c, x as TS.CallExpression, env, { beside: true })); continue; }
        this.walk(a, env);
      }
      if (ts.isPropertyAccessExpression(n.expression)) this.pass(n.expression.expression, env);
      this.passedOn(n, n.arguments, env);
      return;
    }
    const on = ts.isPropertyAccessExpression(n.expression) ? n.expression.expression : undefined, method = on && (n.expression as TS.PropertyAccessExpression).name.text;
    // (`f.call(null, P)`)
    if (!on || !method || (["call", "apply", "bind"].includes(method) && checker.getTypeAtLocation(on).getCallSignatures().length)) { this.unknown(n, env); return; }
    const array = ts.isIdentifier(on) && on.text === "Array", list = this.mayList(on), slots = list ? this.of(on, env) : [], to = [this.slot(n, env)];
    this.pass(on, env);
    if (list && !TAKES.has(method)) this.read(n, slots, env);
    const by = this.handed(n, env);
    if (by) {
      if (array) this.pass(n.arguments[0], env);
      if (!by.closures) this.unknown(n, env, slots);
      for (const c of by.closures ?? []) if (!this.deep(c.fn, env)) {
        const inner = by.enter(c), rest = c.fn.parameters.find((p) => p.dotDotDotToken);
        // (`map((...a) => a[0])`)
        if (rest) this.put(n, this.all(slots, this.inside(slots)), this.inside(inner.slots.get(rest) ?? []), env, on);
        this.enter(c.fn, inner);
        // (`map((r) => r)`: the rows themselves.)
        if (method === "map" || method === "flatMap" || (array && method === "from")) for (const r of this.returned(c.fn)) if (this.mayList(r)) this.put(r, method === "flatMap" ? this.inside(this.of(r, inner)) : this.rows(r, this.of(r, inner)), this.inside(to), inner, r, this.turnOf(r, inner));
      }
      for (const a of n.arguments.slice(1)) this.pass(a, env);
      if (method === "sort") { if (slots.length) { this.writes.push(this.event(n, env, slots)); this.move(n, slots, env); } return; }
      if (!COPIES.has(method)) return;
    }
    if (method === "push" || method === "unshift" || method === "splice" || method === "fill" || method === "set" || method === "add" || method === "with" || method === "toSpliced" || method === "concat" || array) {
      const into = this.inside(["with", "toSpliced", "concat"].includes(method) || array ? to : this.of(on, env)), from = array && method === "from";
      n.arguments.forEach((a, i) => {
        if (by && i > 0) return;
        if (ts.isSpreadElement(a)) { this.pass(a.expression, env); const s = this.of(a.expression, env), rows = this.inside(s); this.read(a.expression, s, env); this.put(a, method === "concat" ? this.all(rows, this.inside(rows)) : rows, into, env, a.expression, a); }
        else if (from || (method === "concat" && checker.isArrayType(checker.getTypeAtLocation(on)) && checker.isTypeAssignableTo(checker.getTypeAtLocation(a), checker.getTypeAtLocation(on)))) { this.pass(a, env); if (!by) this.put(a, this.inside(this.of(a, env)), into, env, a, a); }
        else if (this.mayList(a)) { this.pass(a, env); this.put(a, this.rows(a, this.of(a, env)), into, env, a, method === "fill" ? undefined : this.turnOf(a, env)); if (method === "fill") this.put(a, into, into, env, a); }
        else this.walk(a, env);
      });
    } else if (!by) for (const a of n.arguments) this.walk(a, env);
    if (list && COPIES.has(method)) this.put(n, this.inside(slots), this.inside(to), env, this.kept(on), n);
    if (list && CELLS.has(method) && slots.length) {
      const [at, count] = n.arguments, first = at && ts.isNumericLiteral(this.unwrap(at)) ? +(this.unwrap(at) as TS.NumericLiteral).text : undefined;
      this.writes.push(this.event(n, env, slots));
      if (method !== "push") this.move(n, slots, env, method === "splice" && first !== undefined && count ? { from: first } : {});
    }
    // (Of a list with a name, what is taken out is in it no more.)
    if ((!TELLS.has(method) || this.isGlobal(on)) && (!TAKES.has(method) || slots.every((s) => s.root.at && this.within(s.root.at.at(-1)!.node, on)))) this.passedOn(n, [on, ...n.arguments], env);
    if (list && !by && !CELLS.has(method) && !COPIES.has(method) && !GIVES.has(method)) this.read(n, this.all(this.inside(slots), this.inside(this.inside(slots))), env);
  }

  /** A function that cannot be told: it may read, and change, all it is given. */
  private unknown(n: TS.CallExpression, env: Env, more: readonly Slot[] = []): void {
    this.args(n, env);
    const s = [...more, ...n.arguments.flatMap((a) => (this.mayList(a) ? this.of(this.ts.isSpreadElement(a) ? a.expression : a, env) : []))], all = this.all(s, this.inside(s), this.inside(this.inside(s)));
    if (all.length) { this.reads.push(this.event(n, env, all)); this.writes.push(this.event(n, env, all)); }
    const { expression: by } = n;
    if (this.ts.isPropertyAccessExpression(by)) this.pass(by.expression, env); else if (this.ts.isCallExpression(this.unwrap(by))) this.pass(by, env);
    // (`rowsOf(P)()`: what the function that was given back has from the call that made it.)
    const made = this.unwrap(by);
    this.passedOn(n, [...n.arguments, ...(this.ts.isCallExpression(made) ? made.arguments : [])], env, true);
  }

  /** `new Set(P)`, `Object.values(o)`, `[P, Q].flat()`: a list, or anything that may hold one, of whatever was handed over. `itself`: or that very list. */
  private passedOn(n: TS.CallExpression | TS.NewExpression, given: readonly TS.Expression[], env: Env, itself = false): void {
    const { ts, checker } = this, made = checker.getTypeAtLocation(n), rows = this.listsIn(made), one = this.slot(n, env), to = [...this.inside([one]), ...this.inside(this.inside([one]))];
    const like = (t: TS.Type | undefined, of: readonly TS.Type[]): boolean => !t || of.some((x) => checker.isTypeAssignableTo(t, x) || checker.isTypeAssignableTo(x, t)) || (t.isUnion() && t.types.some((x) => like(x, of)));
    for (const a of given) {
      const x = ts.isSpreadElement(a) ? a.expression : a, type = checker.getNonNullableType(checker.getTypeAtLocation(x));
      if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Any | ts.TypeFlags.TypeParameter)) && !type.isUnion()) continue;
      if (type.getCallSignatures().length || this.isGlobal(x)) continue;
      const list = this.listType(type), held: Slot[] = [];
      let slots = list || !this.isRecord(type) ? this.of(x, env) : [], t: TS.Type | undefined = list ? type : undefined;
      if (itself && list && like(t, [made])) this.put(n, slots, [one], env, x);
      for (const p of list || !this.isRecord(type) ? [] : type.getProperties()) { const of = checker.getTypeOfSymbol(p); if (this.listType(of)) { held.push(...[this.field(p.name)].filter(() => like(of, rows))); const row = checker.getIndexTypeOfType(checker.getNonNullableType(of), ts.IndexKind.Number); if (row && this.listType(row) && like(row, rows)) held.push(...this.inside([this.field(p.name)])); } }
      for (let d = 0; d < 3; d++) {
        if ((list || d) && (!t || (this.listType(t) && !(t.flags & ts.TypeFlags.Any))) && like(t, rows)) held.push(...slots);
        t = t && checker.getIndexTypeOfType(checker.getNonNullableType(t), ts.IndexKind.Number); slots = this.inside(slots);
        if (list && !t) break;
      }
      if (rows.length && held.length) this.put(n, this.all(held), to, env, x);
    }
  }
  /** `Object`, `Array`: no list. */
  private isGlobal(on: TS.Expression): boolean { const { ts } = this, d = ts.isIdentifier(on) ? declarationOf(ts, this.checker, on) : undefined; return !!d && d.getSourceFile().isDeclarationFile && !this.mayList(on); }
  private isRecord(t: TS.Type): boolean { return !this.checker.getIndexInfosOfType(t).length && !t.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile); }
  /** The lists something of a type may hold: of a `Set<number[]>`, of an `[string, number[]][]`. */
  private listsIn(t: TS.Type, depth = 0, out: TS.Type[] = []): TS.Type[] {
    const { ts, checker } = this, type = checker.getNonNullableType(t), on = (x: TS.Type | undefined): void => { if (!x) return; if (this.listType(x)) out.push(checker.getNonNullableType(x)); this.listsIn(x, depth + 1, out); };
    if (depth > 3 || !(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union))) return out;
    if (type.isUnion()) { type.types.forEach((x) => (depth ? on(x) : void this.listsIn(x, depth + 1, out))); return out; }
    checker.getIndexInfosOfType(type).forEach((x) => on(x.type));
    if (type.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile) && !checker.isArrayType(type) && !checker.isTupleType(type)) checker.getTypeArguments(type as TS.TypeReference)?.forEach(on);
    return out;
  }

  /* ── What comes after what ── */

  private readonly loops = new Map<TS.Node, readonly TS.Node[]>();
  /** The loops around a place, in its function. */
  private around(n: TS.Node): readonly TS.Node[] {
    const { ts } = this;
    let out = this.loops.get(n);
    if (out) return out;
    const all: TS.Node[] = [];
    for (let x = n, p = n.parent; p && !ts.isFunctionLike(p); x = p, p = p.parent) if (ts.isIterationStatement(p, false) && !(ts.isForOfStatement(p) && x === p.expression) && !(ts.isForStatement(p) && x === p.initializer)) all.push(p);
    this.loops.set(n, out = all);
    return out;
  }
  private readonly lives = new Map<Root, ReadonlySet<TS.Node>>();
  /** The loops a list is made anew in each turn of. */
  private life(r: Root): ReadonlySet<TS.Node> {
    let out = this.lives.get(r);
    if (!out) this.lives.set(r, out = new Set((r.at ?? []).flatMap((s) => [...this.around(s.node), ...(s.again ? [s.node] : [])])));
    return out;
  }

  /** Whether `b` may be done after `a`, with none of the loops `within` begun anew between them. */
  private follows(a: Event, b: Event, ...within: ReadonlySet<TS.Node>[]): boolean {
    if (a.before !== b.before) return a.before;
    const anew = (l: TS.Node): boolean => !within.some((w) => w.has(l));
    for (let i = 0; ; i++) {
      const x = a.steps[i], y = b.steps[i];
      if (!x || !y) return true;
      if (x.node === y.node && i < a.steps.length - 1 && i < b.steps.length - 1) { if ((x.again && anew(x.node)) || this.around(x.node).some(anew)) return true; continue; }
      if (x.beside || y.beside) return true;
      if (x.node === y.node) return true;
      const theirs = this.around(y.node);
      if (this.around(x.node).some((l) => theirs.includes(l) && anew(l))) return true;
      return y.node.end >= x.node.end && !this.parted(x.node, y.node);
    }
  }
  /** Whether what stands at `y`, further on, is not come to from `x` in the same turn: in the other half of an if, or after a return. */
  private parted(x: TS.Node, y: TS.Node): boolean {
    const { ts } = this;
    for (let n = x, p = x.parent; p; n = p, p = p.parent) {
      const both = p.pos <= y.pos && y.end <= p.end;
      if (both) return (ts.isIfStatement(p) || ts.isConditionalExpression(p)) && n !== (ts.isIfStatement(p) ? p.expression : p.condition) && !(n.pos <= y.pos && y.end <= n.end);
      if (ts.isTryStatement(p) || ts.isFunctionLike(p)) return false;
      const last = ts.isBlock(p) ? p.statements.at(-1) : ts.isIfStatement(p) && ts.isStatement(n) ? n : undefined;
      if (!last) continue;
      if (ts.isReturnStatement(last) || ts.isThrowStatement(last)) return true;
      if (ts.isBreakOrContinueStatement(last) && !last.label) { let l: TS.Node = last; while (l.parent && !ts.isIterationStatement(l, false) && !(ts.isBreakStatement(last) && ts.isSwitchStatement(l))) l = l.parent; if (l.pos <= y.pos && y.end <= l.end) return true; }
    }
    return false;
  }

  /* ── The question ── */

  /** Which lists made in the script may be in each slot. */
  private lists(): Map<string, Set<string>> {
    const in_ = new Map<string, Set<string>>(), todo: string[] = [];
    for (const r of this.roots.values()) for (const d of [0, 1, 2, 3, 4]) { const k = `${r.id}:${d}`; in_.set(k, new Set([k])); todo.push(k); }
    while (todo.length) {
      const k = todo.pop()!, has = in_.get(k)!;
      for (const to of this.edges.get(k) ?? []) {
        let set = in_.get(to), more = false;
        if (!set) in_.set(to, set = new Set());
        for (const o of has) if (!set.has(o)) { set.add(o); more = true; }
        if (more) todo.push(to);
      }
    }
    return in_;
  }

  /** The places a row is put where, in JavaScript, it is one with another that is changed, or read, after: each once. */
  twice(): HeldTwice[] {
    const out: HeldTwice[] = [], said = new Set<TS.Node>(), { writes, reads } = this;
    if (!this.puts.length || !writes.length) return out;
    const built = new Set(writes.filter((w) => w.built || w.slots.every((s) => this.madeBuilt.has(s.root.at?.at(-1)?.node as TS.Node))));
    const lists = this.lists();
    for (const p of this.puts) {
      if (said.has(p.node)) continue;
      const fresh = this.isFresh(p), known = p.early;
      for (const d of DEEP) {
        if (fresh && !d) continue;
        const to = key(p.to, d), rows: ReadonlySet<string> = new Set(p.slots.flatMap((s) => [...lists.get(key(s, d)) ?? []]));
        // (`rows = [[1, 2]]`: made there, all of them.)
        if (fresh && [...rows].every((k) => { const made = this.rootOf(k).at; return made && this.within(made.at(-1)!.node, p.from!); }) && !this.sameTwice(p, d, lists)) continue;
        const others = this.holders(rows, to), many = this.manyIn(p, rows, d, lists, fresh) || this.sameTwice(p, d, lists);
        const mine = (e: Event): Slot[] => e.slots.filter((s) => { const k = key(s); return k === to || others.has(k); });
        // (What is changed as the script is built is seen by what is made of it then alone.)
        const changed = (known ? writes.filter((w) => !built.has(w)) : writes).map((w) => ({ w, slots: mine(w) })).filter((x) => x.slots.length), asked = changed.length ? reads.map((r) => ({ r, slots: mine(r) })).filter((x) => x.slots.length) : [];
        const apart = (w: Event, a: Slot, r: Event, b: Slot): boolean => {
          const one = key(a) === key(b);
          if (key(a) !== to && key(b) !== to) return false;
          // (A field is one slot whoever's it is: `x.rows[0]` and `y.rows[0]` are two places.)
          if (one && (!many || (a.at !== undefined && a.at === b.at && !!a.root.at))) return false;
          const la = this.life(a.root), lb = this.life(b.root);
          return this.follows(p, w, la, lb) && this.follows(w, r, lb) && this.follows(p, r, lb);
        };
        const found = changed.flatMap(({ w, slots }) => asked.filter(({ r, slots: theirs }) => r !== w && slots.some((a) => theirs.some((b) => apart(w, a, r, b)))).slice(0, 1).map(({ r }) => ({ w, r })))[0];
        if (!found) continue;
        said.add(p.node);
        out.push({ at: p.node, row: p.from, write: found.w.node, read: found.r.node, ...(d ? { inside: true as const } : {}) });
        break;
      }
    }
    return out;
  }

  /** The names that are used after the row they are for may have left its place: each once. */
  movedOn(): MovedOn[] {
    const out: MovedOn[] = [], said = new Set<TS.Node>(), moves = this.moves.filter((m) => !m.built);
    for (const n of this.names.values()) {
      if (said.has(n.d)) continue;
      const life = new Set(n.steps.flatMap((s) => [...this.around(s.node), ...(s.again ? [s.node] : [])]));
      for (const m of moves) {
        if (n.steps.some((s) => s.node === m.node) || !n.stands.some((s) => m.slots.some((x) => key(x) === key(s.in)) && !(s.place !== undefined && ((m.row !== undefined && m.row !== s.place) || (m.from !== undefined && m.from > s.place)))) || !this.follows(n, m, life)) continue;
        const use = n.uses.find((u) => this.follows(m, u, life));
        if (!use) continue;
        said.add(n.d);
        out.push({ name: n.d as MovedOn["name"], use: use.node, move: m.node });
        break;
      }
    }
    return out;
  }

  /** The slots any of these rows gets into without going through `to`. */
  private holders(rows: ReadonlySet<string>, to: string): ReadonlySet<string> {
    const out = new Set<string>(), todo = [...rows].filter((k) => k !== to);
    while (todo.length) { const k = todo.pop()!; if (out.has(k)) continue; out.add(k); for (const x of this.edges.get(k) ?? []) if (x !== to) todo.push(x); }
    return out;
  }

  private rootOf(k: string): Root { return this.roots.get(k.slice(0, k.lastIndexOf(":")))!; }
  /** `[a, a]`: one row in two places of a list written out, which is put somewhere whole. */
  private sameTwice(p: Put, d: number, lists: Map<string, Set<string>>): boolean {
    if (!d) return false;
    const { ts } = this, into = new Set(p.slots.map((s) => key(s, d))), all = this.puts.filter((q) => into.has(key(q.to)) && ts.isArrayLiteralExpression(q.node.parent)), rowsOf = (q: Put) => q.slots.flatMap((s) => [...lists.get(key(s)) ?? []]);
    return all.some((q, i) => { const rows = new Set(rowsOf(q)); return all.slice(i + 1).some((z) => z.node !== q.node && z.node.parent === q.node.parent && !this.twoRows(q, z) && rowsOf(z).some((k) => rows.has(k))); });
  }

  /** Whether one row may be in two places of the slot it is put into: put there again, from there, or by another line. */
  private manyIn(p: Put, rows: ReadonlySet<string>, d: number, lists: Map<string, Set<string>>, fresh: boolean): boolean {
    const to = key(p.to, d);
    if (p.slots.some((s) => key(s, d) === to)) return true;
    // (Of a list written out there: how long the rows in it live.)
    const of = fresh ? [...rows].map((k) => this.rootOf(k)) : p.slots.map((s) => s.root), lives = of.map((r) => this.life(r)), kept = this.life(p.to.root);
    const own = fresh ? new Set([...lives[0] ?? []].filter((l) => lives.every((x) => x.has(l)))) : new Set(lives.flatMap((x) => [...x]));
    const turns = p.steps.flatMap((s) => [...this.around(s.node), ...(s.again ? [s.node] : [])]);
    if (turns.some((l) => l !== p.turn && !own.has(l) && !kept.has(l))) return true;
    return this.puts.some((q) => q !== p && DEEP.some((k) => key(q.to, k) === to && !this.twoRows(p, q) && q.slots.some((s) => { for (const o of lists.get(key(s, k)) ?? []) if (rows.has(o)) return true; return false; })));
  }
  /** `c.push(l[0]); c.push(l[1]);`, where nothing puts the rows of `l` elsewhere: two rows. */
  private twoRows(p: Put, q: Put): boolean {
    const [a] = p.slots, [b] = q.slots;
    if (p.slots.length !== 1 || q.slots.length !== 1 || a.at === undefined || b.at === undefined || a.at === b.at || key(a) !== key(b)) return false;
    const list = `${a.root.id}:${a.depth - 1}`;
    return !this.writes.some((w) => w.slots.some((s) => key(s) === list && !(this.ts.isCallExpression(w.node) && this.ts.isPropertyAccessExpression(w.node.expression) && w.node.expression.name.text === "push"))) && !this.puts.some((x) => key(x.to) === key(a) && x.slots.some((s) => key(s) === key(a)));
  }
}
