/**
 * What a name for a row of a list still is once the rows have moved. `const t = rows[i]` is, in the map, a place of the
 * list, and in JavaScript the record itself: after a `splice()`, a `shift()` or a `sort()` the place holds another. This
 * follows the ways through the code from where the name is made and finds the uses of it that come after such a move
 * (`Moved.uses`). A way that makes the name anew, leaves the loop or returns ends there, so that the usual
 * `const f = foes[i]; if (f.hp <= 0) { score += f.worth; foes.splice(i, 1); }` has none.
 */
import type TS from "typescript";
import { declarationOf, fieldAt, handsBackOf, isOnCall, libraryCallName } from "./hoist";

/** How much of a script one name is followed through: past it, nothing is said of it. */
const FAR = 60_000;

/** The methods that put other rows where the rows were. */
export const MOVES: ReadonlySet<string> = new Set(["splice", "shift", "unshift", "pop", "sort", "reverse"]);
/** And those that change a list some other way. */
export const CHANGES: ReadonlySet<string> = new Set(["push", "fill", "set", "add", "delete", "clear", "copyWithin"]);

export type Fn = TS.SignatureDeclaration & { body?: TS.Node };
/** What moved the rows (the method called, the assignment), and the call in the name's own function it is reached by, where it is in another. */
export interface Move { node: TS.Node; via: TS.Node; how: string; /** Only that it may have by then: a task, or an event's handler, goes on beside whatever else moves them. */ later?: true }
/** `move`: the first of the moves that come before the use; `all`: each of them. */
export interface MovedUse { move: Move; all: ReadonlySet<Move>; use: TS.Node }

type State = ReadonlyMap<TS.Node, Move> | undefined;
const NONE: ReadonlyMap<TS.Node, Move> = new Map();

/** What a walk through the ways of a script asks at what stands on them. */
interface Follow {
  /** A name declared there: made anew, nothing said before is of it. What is said of it instead, where `made` has it. */
  anew(n: TS.Node): boolean;
  made?(n: TS.Node, s: ReadonlyMap<TS.Node, Move>): State;
  /** What is said of it from the start, and again wherever it is made anew. */
  begun?: State;
  /** A name, or `this`, read or written; `via` is the call the walk is inside of, if it is. */
  name(n: TS.Node, s: ReadonlyMap<TS.Node, Move>, via: TS.Node | undefined): State;
  /** An assignment, a call or an `await`, once its parts are done. */
  after(n: TS.Node, s: ReadonlyMap<TS.Node, Move>, via: TS.Node | undefined): State;
  /** Whether a function of the script has anything to do with it. */
  asks(fn: Fn): boolean;
  /** What is said while a function handed to start(), until() or an event goes on, which runs beside the rest; without it those are passed over. */
  later?(s: ReadonlyMap<TS.Node, Move>): ReadonlyMap<TS.Node, Move>;
  /** A function is gone into at `call`, a `new` too where this is asked for, and left again. */
  enter?(fn: Fn, call: TS.Node, s: ReadonlyMap<TS.Node, Move>): ReadonlyMap<TS.Node, Move>;
  leave?(): void;
  /** A turn of a loop, or of what a list's method is given, begins: the first (0), and the next, which stands for all that come after another (1). */
  turn?(of: TS.Node, i: number): void;
  /** What is said once all is done. */
  end?(s: ReadonlyMap<TS.Node, Move>): void;
}

interface Way { label?: string; loop: boolean; breaks: State; continues: State }

/** Whether an event's handler has `{ max: 1 }`: while it waits, no other begins. */
function oneAtATime(ts: typeof TS, on: TS.Node): boolean {
  return ts.isCallExpression(on) && on.arguments.some((a) => ts.isObjectLiteralExpression(a) && a.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === "max" && p.initializer.getText() === "1"));
}

export class Moved {
  private readonly ts: typeof TS;
  private readonly checker: TS.TypeChecker;
  private readonly files: readonly TS.SourceFile[];
  private readonly moving = new Map<TS.Node, boolean>();
  private readonly known = new Map<TS.Node, { as?: TS.Node; key?: TS.Type; at?: TS.Node; all: MovedUse[]; row?: { list?: TS.Node; type: TS.Type } }[]>();
  private readonly rowOf = new Map<TS.Node, { list?: TS.Node; type: TS.Type }>();
  private readonly handing = new Map<TS.Node, boolean>();
  private runningBeside: Fn[] | undefined;
  private asking = 0;
  private readonly handsBack: (fn: TS.FunctionLikeDeclaration, i: number) => boolean;

  constructor(ts: typeof TS, checker: TS.TypeChecker, files: readonly TS.SourceFile[]) { this.ts = ts; this.checker = checker; this.files = files; this.handsBack = handsBackOf(ts, checker, (call) => this.runs(call) as TS.FunctionLikeDeclaration | undefined); }

  /** The functions that run while the program waits and move the rows of some list: an event's handler, a task's. */
  private beside(): Fn[] {
    if (this.runningBeside) return this.runningBeside;
    const { ts } = this, out: Fn[] = this.runningBeside = [];
    const look = (n: TS.Node): void => {
      const begun = this.begins(n);
      if (begun) {
        for (const a of begun) {
          const x = this.unwrap(a);
          if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) out.push(x);
          else if (ts.isCallExpression(x)) { const fn = this.runs(x); if (fn) out.push(fn); }
        }
      }
      ts.forEachChild(n, look);
    };
    this.files.forEach(look);
    this.runningBeside = out.filter((fn) => this.moves(fn));
    return this.runningBeside;
  }

  private fieldAt(n: TS.Node) { return fieldAt(this.ts, this.checker, n); }

  /** Whether `f[k]` is a field of a record: one named, or, k known in the game only, any of them. A cell of a list, or a value of a table by its key, is none. */
  private isField(x: TS.ElementAccessExpression): boolean {
    const { ts, checker } = this, f = this.fieldAt(x), on = checker.getNonNullableType(checker.getTypeAtLocation(x.expression));
    return f ? !!f.symbol : !checker.getIndexTypeOfType(on, ts.IndexKind.Number) && !checker.getIndexTypeOfType(on, ts.IndexKind.String);
  }

  private unwrap(e: TS.Expression): TS.Expression {
    const { ts } = this;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    return e;
  }

  /** Which list an expression is: the variable or the field it is kept in; undefined where that cannot be told (a parameter, what a call gives). */
  private listOf(e: TS.Expression, depth = 0): TS.Node | undefined {
    const { ts } = this;
    const x = this.unwrap(e);
    const field = this.fieldAt(x);
    if (field) return field.symbol?.declarations?.[0];
    if (ts.isIdentifier(x)) {
      const d = declarationOf(ts, this.checker, x);
      if (!d || ts.isParameter(d)) return undefined;
      const from = ts.isVariableDeclaration(d) && d.initializer && ts.isVariableDeclarationList(d.parent) && d.parent.flags & ts.NodeFlags.Const ? this.unwrap(d.initializer) : undefined;
      if (from && depth < 6 && (ts.isIdentifier(from) || this.fieldAt(from))) return this.listOf(from, depth + 1);
      return d;
    }
    return undefined;
  }

  private element(e: TS.Expression): TS.Type | undefined {
    const type = this.checker.getNonNullableType(this.checker.getTypeAtLocation(e));
    return this.checker.isArrayType(type) || this.checker.isTupleType(type) ? this.checker.getIndexTypeOfType(type, this.ts.IndexKind.Number) : undefined;
  }

  /** Whether a function of the script moves the rows of any list, itself or through another. */
  private moves(fn: TS.Node): boolean {
    const had = this.moving.get(fn);
    if (had !== undefined) return had;
    this.moving.set(fn, false);
    this.asking++;
    const { ts } = this;
    const look = (n: TS.Node): boolean => {
      if (ts.isCallExpression(n)) {
        if (ts.isPropertyAccessExpression(n.expression) && MOVES.has(n.expression.name.text)) return true;
        if (this.ran(n).some((to) => this.moves(to))) return true;
      }
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && !!this.assigned(n.left)) return true;
      return !!ts.forEachChild(n, (c) => look(c) || undefined);
    };
    const out = look((fn as Fn).body ?? fn);
    this.asking--;
    // (Not kept as a no while a function around it, which it may call, is being asked about.)
    if (out || !this.asking) this.moving.set(fn, out); else this.moving.delete(fn);
    return out;
  }

  runs(call: TS.CallExpression): Fn | undefined {
    const d = this.checker.getResolvedSignature(call)?.declaration;
    return d && this.ts.isFunctionLike(d) && !!(d as Fn).body && !d.getSourceFile().isDeclarationFile ? d as Fn : undefined;
  }

  /**
   * The functions a value that is one may be: by its name, a method's, one of two, and for a parameter what the calls of its function
   * hand over. None for one of JavaScript's or the library's; undefined where it cannot be told.
   */
  private functionsOf(e: TS.Expression, depth = 0): Fn[] | undefined {
    const { ts, checker } = this, x = this.unwrap(e);
    if (depth > 8) return undefined;
    if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) return [x];
    const both = (all: readonly TS.Expression[]): Fn[] | undefined => { const each = all.map((y) => this.functionsOf(y, depth + 1)); return all.length && each.every((y) => !!y) ? each.flat() as Fn[] : undefined; };
    if (ts.isConditionalExpression(x)) return both([x.whenTrue, x.whenFalse]);
    const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : this.fieldAt(x)?.symbol?.declarations?.[0];
    if (!d) return undefined;
    if (d.getSourceFile().isDeclarationFile) return [];
    if (ts.isFunctionLike(d) && (d as Fn).body) return [d as Fn];
    if (ts.isParameter(d)) {
      const i = (d.parent as Fn).parameters.indexOf(d);
      return both(this.callersOf(d.parent as Fn).map((call) => call.arguments[i] ?? d.initializer ?? call.expression));
    }
    const is = ts.isPropertyAssignment(d) || (ts.isVariableDeclaration(d) && d.parent.flags & ts.NodeFlags.Const) ? (d as TS.PropertyAssignment).initializer : undefined;
    return is && this.functionsOf(is, depth + 1);
  }

  private callers: Map<TS.Node, TS.CallExpression[]> | undefined;
  callersOf(fn: Fn): readonly TS.CallExpression[] {
    if (!this.callers) {
      const all = this.callers = new Map<TS.Node, TS.CallExpression[]>();
      const look = (n: TS.Node): void => { const to = this.ts.isCallExpression(n) ? this.runs(n) : undefined; if (to) all.set(to, [...all.get(to) ?? [], n as TS.CallExpression]); this.ts.forEachChild(n, look); };
      this.files.forEach(look);
    }
    return this.callers.get(fn) ?? [];
  }

  /**
   * The functions of the script a call runs: its own, and what it is handed by a name (`ms.forEach(use)`; one written there is seen where it
   * stands). `into`: the functions the walk came through, whose parameters were followed at their calls. `lost` is told of one that cannot be.
   */
  private ran(call: TS.CallExpression, into?: ReadonlySet<Fn>, lost?: (e: TS.Expression) => void): Fn[] {
    const { ts, checker } = this, own = this.runs(call), out = own ? [own] : [];
    const add = (e: TS.Expression): void => {
      const x = this.unwrap(e), d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined;
      if (ts.isArrowFunction(x) || ts.isFunctionExpression(x) || (d && ts.isParameter(d) && into?.has(d.parent as Fn))) return;
      const fns = this.functionsOf(x);
      if (fns) out.push(...fns); else lost?.(x);
    };
    if (!own && call.expression.kind !== ts.SyntaxKind.SuperKeyword) add(call.expression);
    for (const a of call.arguments) if (!ts.isSpreadElement(a) && checker.getSignaturesOfType(checker.getNonNullableType(checker.getTypeAtLocation(a)), ts.SignatureKind.Call).length) add(a);
    return out;
  }

  /** The list an assignment gives other rows: `rows = …`, `rows.length = n`, `rows[i] = …`. */
  private assigned(left: TS.Expression): { list: TS.Expression; how: string } | undefined {
    const { ts } = this, x = this.unwrap(left);
    const field = this.fieldAt(x);
    if (field?.key === "length" && this.element(field.on)) return { list: field.on, how: "length" };
    if (ts.isElementAccessExpression(x) && this.element(x.expression)) return { list: x.expression, how: "row" };
    // (`[rows[i], rows[j]] = [rows[j], rows[i]]`)
    if (ts.isArrayLiteralExpression(x)) { for (const y of x.elements) { const to = ts.isElementAccessExpression(this.unwrap(y)) ? this.assigned(y) : undefined; if (to) return to; } return undefined; }
    return (ts.isIdentifier(x) || field) && this.element(x) ? { list: x, how: "whole" } : undefined;
  }

  /**
   * The uses of `d` — a name for a row of the list `of`, or, a parameter, of some list of its type — that come after the
   * rows moved; of a method, those of the instance it is called on (`this`). `row`: a row whose type the list is of, where
   * the name is for a part of one; `as`: the name it is a second one of. What the walk cannot follow has none.
   */
  uses(d: TS.VariableDeclaration | TS.ParameterDeclaration | TS.MethodDeclaration | TS.BindingElement, of: TS.Expression | undefined, row?: TS.Expression, as?: TS.Node): readonly MovedUse[] {
    let had = this.known.get(d);
    if (!had) this.known.set(d, had = []);
    // (A function may be handed rows of more than one list: by what the records are.)
    const first = as && this.rowOf.get(as), key = first?.type ?? (row && !of ? this.checker.getNonNullableType(this.checker.getTypeAtLocation(row)) : undefined), at = first?.list;
    const uses = had.find((x) => x.as === as && x.key === key && x.at === at);
    if (uses) { if (uses.row) this.rowOf.set(d, uses.row); return uses.all; }
    const all = this.usesOf(d, of, row, as);
    had.push({ as, key, at, all, row: this.rowOf.get(d) });
    return all;
  }

  /** Where a name for a row is followed from, what a use of it is, and which lists may be its row's. */
  private nameOf(d: TS.VariableDeclaration | TS.ParameterDeclaration | TS.MethodDeclaration | TS.BindingElement, of: TS.Expression | undefined, row?: TS.Expression, as?: TS.Node) {
    const { ts, checker } = this, method = ts.isMethodDeclaration(d), name = d.name;
    if (!method && !ts.isIdentifier(name)) return undefined;
    let start: TS.Node = d;
    let around: TS.Node = d;
    while (ts.isBindingElement(around)) around = around.parent.parent;
    if (!ts.isVariableDeclaration(around)) { const body = method ? d.body : (around.parent as Fn).body; if (!body) return undefined; start = body; }
    else do start = start.parent; while (!ts.isBlock(start) && !ts.isSourceFile(start) && !ts.isCaseBlock(start) && !ts.isForOfStatement(start) && !ts.isForStatement(start));
    const first = as && this.rowOf.get(as), mine = first ? first.list : of && this.listOf(of);
    const type = first ? first.type : of ? this.element(of) : row ? checker.getNonNullableType(checker.getTypeAtLocation(row)) : method ? checker.getTypeAtLocation(d.parent) : checker.getNonNullableType(checker.getTypeAtLocation(name));
    if (!type) return undefined;
    this.rowOf.set(d, { type, ...(mine ? { list: mine } : {}) });
    const less = !of && !!(first || row);
    // (`this` in another method is another's.)
    const itself = (n: TS.Node): boolean => { let f = n.parent; while (f && (ts.isArrowFunction(f) || !ts.isFunctionLike(f))) f = f.parent; return f === d; };
    const isUse = (n: TS.Node): boolean => (method ? n.kind === ts.SyntaxKind.ThisKeyword && itself(n) : ts.isIdentifier(n) && n !== name && n.text === (name as TS.Identifier).text && declarationOf(ts, checker, n) === d);
    const same = (list: TS.Expression): boolean => {
      const other = this.listOf(list);
      if (mine && other) return mine === other;
      const el = this.element(list);
      // (A function may ask for less than the rows have, of the list as well: `(l: { id: number }[], t: { id: number }) => …`.)
      return !!el && (this.like(el, type) || (less && checker.isTypeAssignableTo(type, el)));
    };
    return { method, around, start, own: ts.isVariableDeclaration(around) ? undefined : method ? d : around.parent as TS.Node, isUse, same };
  }

  private usesOf(d: TS.VariableDeclaration | TS.ParameterDeclaration | TS.MethodDeclaration | TS.BindingElement, of: TS.Expression | undefined, row?: TS.Expression, as?: TS.Node): MovedUse[] {
    const { ts } = this, named = this.nameOf(d, of, row, as);
    if (!named) return [];
    const { method, around, start, own, isUse, same } = named;
    const tasks = this.files.some((f) => this.moves(f)) && this.handsOver(start);
    if (!tasks && !this.moves(start) && !(this.beside().length && this.waits(start))) return [];
    const out = new Map<TS.Node, MovedUse>();
    const asked = new Map<Fn, boolean>();
    const names = (n: TS.Node): boolean => (isUse(n) && !method) || !!ts.forEachChild(n, (c) => names(c) || undefined);
    const mark = (s: ReadonlyMap<TS.Node, Move>, node: TS.Node, how: string, via: TS.Node | undefined) => new Map([...s, [node, { node, via: via ?? node, how }]]);
    const anywhere = tasks ? this.files.flatMap((f) => this.movesIn({ body: f } as unknown as Fn, same)) : [];
    const done = this.flow(start, own, {
      anew: (n) => n === around,
      name: (n, s) => {
        // (Handed to a task: what moves the rows while that runs comes before its use there.)
        const at = tasks && !method && isUse(n) ? this.handedTo(n) : undefined, late = at ? this.movedUnder(at, n, same) : [];
        if (late.length) { out.set(n, { move: late[0], all: new Set([...late, ...s.values()]), use: n }); return s; }
        if (s.size && isUse(n)) { const had = out.get(n), all = [...s.values()]; out.set(n, { move: had?.move ?? all[0], all: new Set([...had?.all ?? [], ...all]), use: n }); }
        return s;
      },
      after: (n, s, via) => {
        // While it waits, whatever runs beside it may move them.
        if (ts.isAwaitExpression(n)) { for (const fn of this.beside()) for (const m of this.movesIn(fn, same)) s = mark(s, m.node, m.how, via); return s; }
        if (ts.isBinaryExpression(n)) { const to = n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? this.assigned(n.left) : undefined; return to && same(to.list) ? mark(s, n, to.how, via) : s; }
        const callee = ts.isCallExpression(n) ? this.unwrap(n.expression) : undefined;
        return callee && ts.isPropertyAccessExpression(callee) && MOVES.has(callee.name.text) && !this.fresh(callee.expression) && same(callee.expression) ? mark(s, n, callee.name.text, via) : s;
      },
      asks: (fn) => { let is = asked.get(fn); if (is === undefined) asked.set(fn, is = this.moves(fn) || names(fn.body!) || this.calls(fn.body!).some((to) => names(to.body!))); return is; },
      later: (s) => new Map([...anywhere.map((m): [TS.Node, Move] => [m.node, { ...m, via: m.node, later: true }]), ...s]),
    });
    return done ? [...out.values()] : [];
  }

  /** The ways through `start` in the order they run, `at` told of what stands on them. False where that is too much to follow. */
  flow(start: TS.Node, own: TS.Node | undefined, at: Follow, far = FAR): boolean {
    const { ts, checker } = this;
    let left = far;
    const running: TS.Node[] = [];
    const ways: Way[] = [];
    let via: TS.Node | undefined;
    /** The try blocks around: what is said where one may be left by an error, and by any other way than its end. */
    const tries: { thrown: State; left: State }[] = [];
    const join = (a: State, b: State): State => (!a ? b : !b || b === a || !b.size ? a : !a.size ? b : new Map([...a, ...b]));
    const all = (nodes: readonly TS.Node[], s: State): State => { for (const n of nodes) s = visit(n, s); return s; };
    /** What may run any number of times: `turn` twice shows all a turn can bring the next. */
    const loop = (of: TS.Node, s: State, turn: (s: State) => State, label?: string, once = false): State => {
      const way: Way = { loop: true, breaks: undefined, continues: undefined, ...(label ? { label } : {}) };
      ways.push(way);
      let now = s;
      for (let i = 0; i < 2; i++) { way.continues = undefined; at.turn?.(of, i); now = join(once && i === 0 ? undefined : s, join(turn(now), way.continues)); }
      ways.pop();
      return join(now, way.breaks);
    };
    /** The body of a function, run here. */
    const run = (fn: Fn, s: State, from: TS.Node): State => {
      if (!fn.body || running.includes(fn) || running.length > 12) return s;
      if (!at.asks(fn)) return s;
      const outer = via, back = ways.splice(0), marks = tries.map((t) => t.left);
      via ??= from;
      running.push(fn);
      const way: Way = { loop: false, breaks: undefined, continues: undefined, label: "(return)" };
      ways.push(way);
      const end = visit(fn.body, s && (at.enter?.(fn, from, s) ?? s));
      at.leave?.();
      running.pop();
      ways.splice(0, ways.length, ...back);
      via = outer;
      // (What it leaves by its own return stays in it.)
      tries.forEach((t, i) => { if (i < marks.length) t.left = marks[i]; });
      return join(end, way.breaks);
    };
    /** What start(), until() or an event is given: it begins once the rest waits, and what it moves is asked there (`after`). */
    const beside = (fn: Fn | undefined, s: State, from: TS.Node): void => { if (fn && s && at.later) run(fn, at.later(s), from); };
    /** After what may have changed what is said: an error may be thrown from here on. */
    const moved = (before: State, now: State): State => { const t = tries[tries.length - 1]; if (t && now !== before) t.thrown = join(t.thrown, now); return now; };
    const leave = (s: State): void => { for (const t of tries) t.left = join(t.left, s); };
    const visit = (n: TS.Node | undefined, s: State): State => {
      if (!n || !s || ts.isTypeNode(n) || --left < 0) return s;
      if (ts.isVariableDeclaration(n) && at.anew(n)) { s = visit(n.initializer, s); return s && (at.made?.(n, s) ?? at.begun ?? NONE); }
      if (ts.isIdentifier(n) || n.kind === ts.SyntaxKind.ThisKeyword) return at.name(n, s, via);
      if (ts.isAwaitExpression(n)) { s = visit(n.expression, s); return s && moved(s, at.after(n, s, via)); }
      if (ts.isFunctionLike(n)) return s;
      if (ts.isIfStatement(n)) { s = visit(n.expression, s); return join(visit(n.thenStatement, s), visit(n.elseStatement, s)); }
      if (ts.isConditionalExpression(n)) { s = visit(n.condition, s); return join(visit(n.whenTrue, s), visit(n.whenFalse, s)); }
      if (ts.isLabeledStatement(n)) {
        if (ts.isIterationStatement(n.statement, false)) return loops(n.statement, s, n.label.text);
        const way: Way = { loop: false, label: n.label.text, breaks: undefined, continues: undefined };
        ways.push(way);
        const end = visit(n.statement, s);
        ways.pop();
        return join(end, way.breaks);
      }
      if (ts.isIterationStatement(n, false)) return loops(n, s);
      if (ts.isBreakOrContinueStatement(n)) {
        leave(s);
        const way = [...ways].reverse().find((w) => (n.label ? w.label === n.label.text : w.label !== "(return)" && (w.loop || (ts.isBreakStatement(n) && !w.label))));
        if (way) { if (ts.isBreakStatement(n)) way.breaks = join(way.breaks, s); else way.continues = join(way.continues, s); }
        return undefined;
      }
      if (ts.isReturnStatement(n)) { s = visit(n.expression, s); leave(s); const way = ways.find((w) => w.label === "(return)"); if (way) way.breaks = join(way.breaks, s); return undefined; }
      if (ts.isThrowStatement(n)) { s = visit(n.expression, s); const t = tries[tries.length - 1]; if (t) t.thrown = join(t.thrown, s); return undefined; }
      if (ts.isTryStatement(n)) {
        const t: { thrown: State; left: State } = { thrown: s, left: undefined };
        tries.push(t);
        const body = visit(n.tryBlock, s);
        tries.pop();
        // (Thrown in the catch, or left by it: the finally runs all the same.)
        const u: { thrown: State; left: State } = { thrown: undefined, left: t.left };
        if (n.finallyBlock) tries.push(u);
        const caught = n.catchClause ? visit(n.catchClause.block, join(t.thrown, body)) : undefined;
        if (!n.finallyBlock) { const up = tries[tries.length - 1]; if (up && !n.catchClause) up.thrown = join(up.thrown, t.thrown); return join(body, caught); }
        tries.pop();
        const end = join(body, caught), last = visit(n.finallyBlock, join(join(join(t.thrown, end), u.thrown), u.left));
        // What the finally moved is moved for whoever left through it, too.
        if (u.left && last) for (const w of ways) { if (w.breaks) w.breaks = join(w.breaks, last); if (w.continues) w.continues = join(w.continues, last); }
        const up = tries[tries.length - 1];
        if (up) up.thrown = join(up.thrown, last);
        return end && last;
      }
      if (ts.isSwitchStatement(n)) {
        s = visit(n.expression, s);
        const way: Way = { loop: false, breaks: undefined, continues: undefined };
        ways.push(way);
        let now: State;
        for (const c of n.caseBlock.clauses) { if (ts.isCaseClause(c)) s = visit(c.expression, s); now = all(c.statements, join(now, s)); }
        ways.pop();
        return join(join(now, way.breaks), n.caseBlock.clauses.some(ts.isDefaultClause) ? undefined : s);
      }
      if (ts.isBinaryExpression(n)) {
        const op = n.operatorToken.kind;
        if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) { s = visit(n.left, s); return join(s, visit(n.right, s)); }
        s = visit(n.right, visit(n.left, s));
        return s && moved(s, at.after(n, s, via));
      }
      if (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) { s = visit(n.operand, s); return s && moved(s, at.after(n, s, via)); }
      if (ts.isCallExpression(n)) {
        const callee = this.unwrap(n.expression);
        s = visit(ts.isPropertyAccessExpression(callee) ? callee.expression : callee, s);
        const lib = isOnCall(ts, checker, n) ? "on" : libraryCallName(ts, checker, n), given: Fn[] = [], tasks: TS.CallExpression[] = [];
        const sorts = ts.isPropertyAccessExpression(callee) && callee.name.text === "sort";
        for (const a of n.arguments) {
          const x = this.unwrap(a);
          const by = checker.getSignaturesOfType(checker.getTypeAtLocation(x), ts.SignatureKind.Call).length ? this.functionsOf(x) : undefined;
          if (by?.length) given.push(...by);
          else if (lib === "start" && at.later && ts.isCallExpression(x) && this.runs(x)) { s = all([x.expression, ...x.arguments], s); tasks.push(x); }
          else s = visit(a, s);
        }
        // (A sort's function is asked while the rows move.)
        if (sorts && s && given.length) s = moved(s, at.after(n, s, via));
        for (const fn of given) { if (lib) beside(fn, s, n); else s = loop(n, s, (x) => run(fn, x, n)); }
        for (const x of tasks) beside(this.runs(x), s, x);
        const fn = this.runs(n);
        if (fn) s = run(fn, s, n);
        return s && moved(s, at.after(n, s, via));
      }
      const kids: TS.Node[] = [];
      ts.forEachChild(n, (c) => { kids.push(c); });
      s = all(kids, s);
      const makes = at.enter && ts.isNewExpression(n) ? checker.getResolvedSignature(n)?.declaration : undefined;
      return makes && ts.isConstructorDeclaration(makes) ? run(makes, s, n) : s;
    };
    const loops = (n: TS.IterationStatement, s: State, label?: string): State => {
      if (ts.isForStatement(n)) { s = visit(n.initializer, s); return loop(n, s, (x) => visit(n.incrementor, body(n, visit(n.condition, x))), label); }
      if (ts.isForOfStatement(n) || ts.isForInStatement(n)) { s = visit(n.expression, s); const own = ts.isVariableDeclarationList(n.initializer) ? n.initializer.declarations.find((d) => at.anew(d)) : undefined; return loop(n, s, (x) => body(n, x && own ? at.made?.(own, x) ?? at.begun ?? NONE : x), label); }
      if (ts.isWhileStatement(n)) return loop(n, s, (x) => body(n, visit(n.expression, x)), label);
      return loop(n, s, (x) => visit((n as TS.DoStatement).expression, body(n, x)), label, true);
    };
    /** A loop's body with its `continue`s, which go on to what follows it. */
    const body = (n: TS.IterationStatement, s: State): State => { const end = visit(n.statement, s), way = ways[ways.length - 1]; const on = join(end, way.continues); way.continues = undefined; return on; };
    if (own) { running.push(own); ways.push({ loop: false, breaks: undefined, continues: undefined, label: "(return)" }); }
    const done = visit(start, at.begun ?? NONE);
    if (done) at.end?.(done);
    return left >= 0;
  }

  /**
   * `b = a`, `const pick = c ? a : rows[0]`, which here copies the fields where TypeScript has one record under two names:
   * the first change of a field through one of them that is then read through the other (`write`, `read`), with neither
   * given another record in between. `to` is what is given it, `from` what it is given. Only where that is sure; but where
   * a side is a `let` that is given one record and then another (`let cur = a; const prev = cur; cur = b;`), whose record
   * `to` has is not followed: a change of any such record counts, and a read of any.
   */
  drift(at: TS.Node, to: TS.Node, from: readonly TS.Expression[], lists = false): { write: TS.Node; read: TS.Node } | undefined {
    const { ts, checker } = this;
    let start: TS.Node | undefined;
    for (let n = at.parent; n; n = n.parent) if (ts.isFunctionLike(n)) start = (n as Fn).body;
    start ??= at.getSourceFile();
    // What each side is reached by: a name, and of a list which row (`any`: one a loop is at).
    // (`path`: by which fields, `st.who`.)
    interface Side { decl: TS.Node; to: boolean; row?: TS.Expression | "any" | "each"; path?: readonly string[] }
    const sides: Side[] = [{ decl: to, to: true }];
    const lets: TS.Node[] = [];
    const reached = (e: TS.Expression, depth = 0): void => {
      const x = this.unwrap(e), path: string[] = [];
      let root = x;
      for (let f = this.fieldAt(root); f; f = this.fieldAt(root)) { path.unshift(f.key); root = this.unwrap(f.on); }
      const cell = ts.isElementAccessExpression(x) && !path.length ? x : undefined, list = cell ? this.unwrap(cell.expression) : root;
      const decl = ts.isIdentifier(list) ? declarationOf(ts, checker, list) : undefined;
      if (!decl || decl === to || sides.some((y) => y.decl === decl)) return;
      sides.push({ decl, to: false, ...(path.length ? { path } : {}), ...(cell ? { row: cell.argumentExpression } : lists && checker.isArrayType(checker.getTypeAtLocation(x)) ? { row: "each" as const } : {}) });
      const loop = ts.isVariableDeclaration(decl) && ts.isForOfStatement(decl.parent.parent) ? this.unwrap(decl.parent.parent.expression) : undefined, over = loop && ts.isIdentifier(loop) ? declarationOf(ts, checker, loop) : undefined;
      if (over) sides.push({ decl: over, to: false, row: "any" });
      if (lists || !ts.isVariableDeclaration(decl)) return;
      if (!loop && !(decl.parent.flags & ts.NodeFlags.Const) && this.givenAgain(decl)) lets.push(decl);
      // (`const x = foes[0]`, `const st = { who: a }`: by what it was made from as well.)
      if (depth > 6 || !decl.initializer) return;
      let made: TS.Expression | undefined = this.unwrap(decl.initializer);
      for (const key of path) {
        const p: TS.ObjectLiteralElementLike | undefined = made && ts.isObjectLiteralExpression(made) ? made.properties.find((y) => y.name?.getText() === key) : undefined;
        made = p && ts.isPropertyAssignment(p) ? this.unwrap(p.initializer) : undefined;
        // (`{ who }`)
        if (p && ts.isShorthandPropertyAssignment(p) && key === path[path.length - 1]) { const d = checker.getShorthandAssignmentValueSymbol(p)?.valueDeclaration; if (d && d !== to && !sides.some((y) => y.decl === d)) sides.push({ decl: d, to: false }); }
      }
      if (made && (ts.isIdentifier(made) || ts.isPropertyAccessExpression(made) || ts.isElementAccessExpression(made))) reached(made, depth + 1);
    };
    for (const e of from) reached(e);
    const one = sides.length === 2;
    // (`const c = a`: another name of the same one.)
    if (!lists) {
      const also = (n: TS.Node): void => {
        if (ts.isVariableDeclaration(n) && n !== to && n.initializer && n.parent.flags & ts.NodeFlags.Const && ts.isIdentifier(n.name)) {
          const x = this.unwrap(n.initializer), d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined, side = d && sides.find((y) => !y.to && !y.row && !y.path && y.decl === d);
          if (side && !sides.some((y) => y.decl === n)) sides.push({ decl: n, to: false });
        }
        ts.forEachChild(n, also);
      };
      also(start);
    }
    const names = new Set(sides.map((x) => (x.decl as TS.VariableDeclaration).name?.getText()));
    /** Which side a name is, and the field asked for (undefined: all of it). Nothing where it may be another row. */
    const access = (n: TS.Identifier, until?: TS.Node): { side: Side; field?: string; whole: TS.Expression; perhaps?: boolean } | undefined => {
      if (!names.has(n.text)) return undefined;
      const d = declarationOf(ts, checker, n), side = sides.find((x) => x.decl === d);
      if (!side || n === (d as TS.VariableDeclaration).name) return undefined;
      let whole: TS.Expression = n, field: string | undefined, row = !side.row, perhaps = false;
      const path = [...side.path ?? []];
      while (whole !== until) {
        const up: TS.Node = whole.parent;
        if (ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up) || ts.isAsExpression(up)) { whole = up; continue; }
        const at = this.fieldAt(up), key = at && at.on === whole && (row || ts.isPropertyAccessExpression(up)) ? at.key : undefined;
        if (path.length) { if (key !== path.shift()) return undefined; whole = up as TS.Expression; continue; }
        if (row && this.givenOn(whole, up)) { whole = up as TS.Expression; continue; }
        if (row && key !== undefined && ts.isElementAccessExpression(up)) { field ??= key; whole = up; continue; }
        if (ts.isElementAccessExpression(up) && up.expression === whole) {
          if (!row) { if (side.row === "any") return undefined; if (side.row !== "each" && !sameRow(up.argumentExpression, side.row as TS.Expression)) { if (lists || otherRow(up.argumentExpression, side.row as TS.Expression)) return undefined; perhaps = true; } row = true; }
          whole = up;
          continue;
        }
        if (!ts.isPropertyAccessExpression(up) || up.expression !== whole) break;
        // (`rows.map(…)` asks every row; `rows.length` and `rows.push(…)` none.)
        if (!row) return ["map", "forEach", "some", "every", "find", "findLast", "findIndex", "reduce", "filter", "sort"].includes(up.name.text) ? { side, whole } : undefined;
        field ??= up.name.text;
        whole = up;
      }
      return { side, whole, ...(field === undefined ? {} : { field }), ...(perhaps ? { perhaps } : {}) };
    };
    const otherRow = (a: TS.Expression, b: TS.Expression): boolean => ts.isNumericLiteral(this.unwrap(a)) && ts.isNumericLiteral(this.unwrap(b));
    const sameRow = (a: TS.Expression, b: TS.Expression): boolean => {
      const x = this.unwrap(a), y = this.unwrap(b);
      if (ts.isNumericLiteral(x) && ts.isNumericLiteral(y)) return x.text === y.text;
      const d = ts.isIdentifier(x) && ts.isIdentifier(y) ? declarationOf(ts, checker, x) : undefined;
      return !!d && d === declarationOf(ts, checker, y as TS.Identifier) && ts.isVariableDeclaration(d) && !!(d.parent.flags & ts.NodeFlags.Const);
    };
    const begun: ReadonlyMap<TS.Node, Move> = new Map([[at, { node: at, via: at, how: "" }]]);
    let found: { write: TS.Node; read: TS.Node } | undefined;
    if (lets.length) return this.anyDrift(at, to, start, lets);
    const rootOf = (e: TS.Expression): TS.Expression => { let x = this.unwrap(e); for (;;) { const on = ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) ? x.expression : ts.isCallExpression(x) ? x.arguments.find((a) => this.givenOn(a, x)) : undefined; if (!on) return x; x = this.unwrap(on); } };
    const by = (side: Side, fields: readonly string[]): string => `${side.to ? "to" : "from"}.${fields.includes("*") ? "*" : fields.join(",")}`;
    /** `strike(who)`: what the function changes of the record it is handed. */
    const handed = (call: TS.CallExpression, s: ReadonlyMap<TS.Node, Move>): State => {
      for (const [i, arg] of call.arguments.entries()) {
        const root = rootOf(arg), a = ts.isIdentifier(root) ? access(root, arg) : undefined, fields = a && !a.perhaps && this.unwrap(a.whole) === this.unwrap(arg) ? this.changedBy(call, i) : [];
        if (a && fields.length) s = new Map([...s, [arg, { node: call, via: call, how: by(a.side, a.field === undefined ? fields : [a.field]) }]]);
      }
      return s;
    };
    this.flow(start, undefined, {
      anew: (n) => n === at || sides.some((x) => x.decl === n && x.row !== "any"),
      made: (n) => (n === at ? begun : undefined),
      name: (n, s) => {
        if (found || !s.size || !ts.isIdentifier(n)) return s;
        const a = access(n), up = a?.whole.parent;
        if (!a || (up && ts.isBinaryExpression(up) && up.left === a.whole && up.operatorToken.kind === ts.SyntaxKind.EqualsToken)) return s;
        // (One that may be the row: of what is changed through the copy alone.)
        for (const m of s.values()) if (m.how && m.how.startsWith(a.side.to ? "from." : "to.") && (a.field === undefined || m.how.endsWith(".*") || m.how.slice(m.how.indexOf(".") + 1).split(",").includes(a.field))) found = { write: m.node, read: n };
        // (`const w = who`: what is changed through that name, from here on.)
        const also = s.has(at) ? this.otherName(a.whole) : undefined, fields = also ? this.fieldsGiven(also) : [];
        return fields.length ? new Map([...s, [n, { node: also!, via: n, how: by(a.side, a.field === undefined ? fields : [a.field]) }]]) : s;
      },
      after: (n, s) => {
        if (ts.isCallExpression(n)) return s.has(at) ? handed(n, s) : s;
        if (n === at) return begun;
        this.targets(n, (left) => {
          const root = rootOf(left), a = ts.isIdentifier(root) ? access(root) : undefined;
          if (!a || a.perhaps) return;
          // Given whole, a name is another record's from here on: what was changed through it before still is, in the other's eyes.
          if (a.field === undefined) s = new Map([...s].filter(([k, m]) => k !== at && !(a.side.to ? m.how.startsWith("from.") : one && m.how.startsWith("to."))));
          else if (s.has(at)) s = new Map([...s, [left, { node: ts.isBinaryExpression(n) && this.unwrap(n.left) !== left ? left : n, via: n, how: by(a.side, [a.field]) }]]);
        });
        return s;
      },
      asks: (fn) => { const look = (n: TS.Node): boolean => (ts.isIdentifier(n) && !!access(n)) || !!ts.forEachChild(n, (c) => look(c) || undefined); return look(fn.body!); },
    });
    return found;
  }

  /** Whether a variable is given another value somewhere: `cur = b`, `[cur, last] = …`. */
  givenAgain(d: TS.VariableDeclaration): boolean {
    const { ts, checker } = this;
    let home: TS.Node = d, is = false;
    while (home.parent && !ts.isBlock(home) && !ts.isFunctionLike(home) && !ts.isSourceFile(home) && !ts.isCaseBlock(home)) home = home.parent;
    const look = (n: TS.Node): void => { this.targets(n, (x) => { if (ts.isIdentifier(x) && declarationOf(ts, checker, x) === d) is = true; }); if (!is) ts.forEachChild(n, look); };
    look(home);
    return is;
  }

  /**
   * `drift` where it cannot be told which record `to` is given at `at`: the first change of any such record after it, and what is read then
   * through `to`, or, of a change through `to`, by any other name. One of the `lets` it came from is no such name once it has a record made there (`cur = { x: 1 }`).
   */
  private anyDrift(at: TS.Node, to: TS.Node, start: TS.Node, lets: readonly TS.Node[]): { write: TS.Node; read: TS.Node } | undefined {
    const { ts, checker } = this, name = (to as TS.VariableDeclaration).name, type = checker.getNonNullableType(checker.getTypeAtLocation(name)), writes = this.writesOf([type]);
    const names = this.namesOf(to), isTo = (x: TS.Node): boolean => { const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined; return !!d && names.has(d); };
    const mine = (e: TS.Expression): boolean => { let x = this.unwrap(e); while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = this.unwrap(x.expression); return isTo(x); };
    const letOf = (e: TS.Expression): TS.Node | undefined => { let x = this.unwrap(e); while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = this.unwrap(x.expression); const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined; return d && lets.includes(d) ? d : undefined; };
    /** A variable `to` was given that has had a new record since, on every way. */
    const anew = (e: TS.Expression, s: ReadonlyMap<TS.Node, Move>): boolean => { const d = letOf(e); return !!d && s.has(at) && !s.has(d); };
    /** Whether the record `to` is goes on being had there by something that is no name for it: a list, a field, whoever called the function. */
    const kept = (n: TS.Node): boolean => {
      let up = n.parent, e = n;
      while (ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up) || ts.isAsExpression(up) || ts.isConditionalExpression(up)) { if (ts.isConditionalExpression(up) && up.condition === e) return false; e = up; up = up.parent; }
      return ts.isReturnStatement(up) || ts.isArrowFunction(up) || ts.isPropertyAssignment(up) || ts.isShorthandPropertyAssignment(up) || ts.isArrayLiteralExpression(up) || ts.isNewExpression(up) || (ts.isBinaryExpression(up) && up.right === e && up.operatorToken.kind === ts.SyntaxKind.EqualsToken) || (ts.isCallExpression(up) && up.expression !== e && !this.runs(up));
    };
    const such = (e: TS.Node): boolean => { const t = checker.getNonNullableType(checker.getTypeAtLocation(e)); return !!(t.flags & ts.TypeFlags.Object) && checker.isTypeAssignableTo(t, type); };
    /** The name whose record is asked for, or handed on, where `n` stands: `cur.hp`, `st.who.hp`, `foes[0].hp`. */
    const asks = (n: TS.Identifier): boolean => { let e: TS.Node = n; for (;;) { if (such(e)) return true; const up: TS.Node = e.parent; if (!((ts.isPropertyAccessExpression(up) || ts.isElementAccessExpression(up) || ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up) || ts.isAsExpression(up)) && up.expression === e)) return false; e = up; } };
    const whole = (n: TS.Node): boolean => { const up = n.parent; return ts.isBinaryExpression(up) && up.left === n && up.operatorToken.kind === ts.SyntaxKind.EqualsToken; };
    const begun: ReadonlyMap<TS.Node, Move> = new Map([at, ...lets].map((n) => [n, { node: at, via: at, how: "" }])), mark = (s: ReadonlyMap<TS.Node, Move>, node: TS.Node, by: "to" | "from" | "kept") => new Map([...s, [node, { node, via: node, how: by }]]);
    const changed = (n: TS.Node): TS.Expression | undefined => { let x: TS.Expression | undefined; const look = (m: TS.Node): void => { x ??= writes(m); if (!x) ts.forEachChild(m, look); }; look(n); if (!x) for (const fn of this.calls(n)) if (!x) look(fn.body!); return x; };
    let home: TS.Node = to, found: { write: TS.Node; read: TS.Node } | undefined;
    while (home.parent && !ts.isFunctionLike(home)) home = home.parent;
    // (Given in a function inside the one that has the name: what is done after that function is not on the way followed here.)
    const away = !ts.isSourceFile(home) && (home as Fn).body !== start ? changed(home) : undefined;
    if (away) return { write: away, read: at };
    const done = this.flow(start, undefined, {
      anew: (n) => n === at || n === to,
      made: (n) => (n === at ? begun : undefined),
      name: (n, s) => {
        if (found || !s.size || !ts.isIdentifier(n) || whole(n)) return s;
        const is = isTo(n);
        if (is || (asks(n) && !anew(n, s))) for (const m of s.values()) if (m.how === (is ? "from" : "to")) found = { write: m.node, read: n };
        if (!is || !s.has(at) || !kept(n)) return s;
        // (Given back: what is changed after the call is not on the way followed here.)
        let up = n.parent;
        while (ts.isExpression(up) && !ts.isArrowFunction(up)) up = up.parent;
        const x = ts.isReturnStatement(up) || ts.isArrowFunction(up) ? this.files.map(changed).find((y) => y) : undefined;
        if (x) found = { write: x, read: n };
        return mark(s, n, "kept");
      },
      after: (n, s) => {
        if (n === at) return begun;
        // (`to = …`: another record from here on. What was changed through it before still is, for the others.)
        if (names.size === 1 && ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && isTo(this.unwrap(n.left))) return new Map([...s].filter(([k, m]) => k !== at && m.how !== "from"));
        // While it waits, what is handed to start(), or to an event, goes on.
        if (ts.isAwaitExpression(n) && s.has(at)) { const x = this.goesOn().map(changed).find((y) => y); return x ? mark(s, x, "from") : s; }
        const own = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(this.unwrap(n.left)) && ts.isObjectLiteralExpression(this.unwrap(n.right)) ? letOf(n.left) : undefined;
        if (own) return new Map([...s].filter(([k]) => k !== own));
        const x = ((w) => (w && anew(w, s) ? undefined : w))(writes(n)), had = x && [...s.values()].find((m) => m.how === "kept");
        if (had) found ??= { write: x, read: had.node };
        if (!s.has(at)) return s;
        if (x) return mark(s, x, mine(x) ? "to" : "from");
        // (A function that cannot be followed may change any.)
        return ts.isCallExpression(n) && !this.runs(n) && !this.functionsOf(n.expression) && !checker.getResolvedSignature(n)?.declaration?.getSourceFile().isDeclarationFile ? mark(s, n, "from") : s;
      },
      asks: () => true,
      later: (s) => s,
    });
    return found ?? (done ? undefined : { write: at, read: at });
  }

  /** `const [prev] = [cur]; cur = b; print(prev.hp)`: the variable a pattern of the declaration `at` is given, that is given another record before `name` is used again. */
  givenSince(at: TS.VariableDeclaration, name: TS.BindingElement): TS.Node | undefined {
    const { ts, checker } = this, lets = new Set<TS.Node>(), names = this.namesOf(name);
    const look = (n: TS.Node): void => { const d = ts.isIdentifier(n) ? declarationOf(ts, checker, n) : undefined; if (d && ts.isVariableDeclaration(d) && !(d.parent.flags & ts.NodeFlags.Const) && !checker.getTypeAtLocation(n).getCallSignatures().length && checker.getNonNullableType(checker.getTypeAtLocation(n)).flags & ts.TypeFlags.Object && this.givenAgain(d)) lets.add(d); ts.forEachChild(n, look); };
    look(at.initializer!);
    if (!lets.size) return undefined;
    let start: TS.Node = at, found: TS.Node | undefined;
    while (start.parent && !ts.isFunctionLike(start.parent)) start = start.parent;
    const begun: ReadonlyMap<TS.Node, Move> = new Map([[at, { node: at, via: at, how: "" }]]);
    const done = this.flow(start, undefined, {
      anew: (n) => n === at,
      made: () => begun,
      name: (n, s) => { const d = ts.isIdentifier(n) ? declarationOf(ts, checker, n) : undefined; if (d && names.has(d)) found ??= [...s.values()].find((m) => m.how)?.node; return s; },
      after: (n, s) => { this.targets(n, (x) => { const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined; if (d && lets.has(d)) s = new Map([...s, [n, { node: n, via: n, how: "given" }]]); }); return s; },
      asks: () => true,
      later: (s) => s,
    });
    return found ?? (done ? undefined : at);
  }

  /** The names one record goes by, from `d` on: `const w = prev`, and in the functions it is handed to. */
  private namesOf(d: TS.Node): ReadonlySet<TS.Node> {
    const { ts, checker } = this, names = new Set<TS.Node>([d]);
    let more = true;
    const add = (x: TS.Node | undefined): void => { if (x && !names.has(x)) { names.add(x); more = true; } };
    const look = (n: TS.Node): void => {
      const is = ts.isIdentifier(n) ? declarationOf(ts, checker, n) : undefined;
      if (is && names.has(is) && (is as TS.VariableDeclaration).name !== n) {
        let whole = n as TS.Expression;
        for (let up = whole.parent; ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up) || ts.isAsExpression(up) || (ts.isConditionalExpression(up) && up.condition !== whole) || this.givenOn(whole, up); up = whole.parent) { if (ts.isCallExpression(up)) add(this.runs(up)?.parameters[up.arguments.indexOf(whole)]); whole = up as TS.Expression; }
        const up = whole.parent;
        add(this.otherName(whole));
        if (ts.isCallExpression(up) && up.expression !== whole) add(this.runs(up)?.parameters[up.arguments.indexOf(whole)]);
      }
      ts.forEachChild(n, look);
    };
    while (more) { more = false; this.files.forEach(look); }
    return names;
  }

  /** The functions that go on while the program waits: an event's handler, a task's. */
  goesOn(): TS.Node[] {
    const { ts } = this, out: TS.Node[] = [];
    const look = (n: TS.Node): void => { if (ts.isCallExpression(n) && (isOnCall(ts, this.checker, n) || libraryCallName(ts, this.checker, n) === "start")) out.push(...n.arguments); ts.forEachChild(n, look); };
    this.files.forEach(look);
    return out;
  }

  /** All that may run while the program waits, by its name too: what an event, a task or a call that is not waited for does. Undefined where that cannot be told. */
  allBeside(): TS.Node[] | undefined {
    const { ts } = this, out = new Set<TS.Node>();
    let known = true;
    const add = (e: TS.Expression): void => {
      const x = this.unwrap(e), fns = ts.isCallExpression(x) ? [this.runs(x)] : this.checker.getSignaturesOfType(this.checker.getTypeAtLocation(x), ts.SignatureKind.Call).length ? this.functionsOf(x) ?? [undefined] : [];
      out.add(x);
      for (const fn of fns) if (fn?.body) whole(fn.body); else known = false;
    };
    // (What a `new` and a getter run is seen as well.)
    const whole = (body: TS.Node): void => {
      if (out.has(body)) return;
      out.add(body);
      this.calls(body, () => { known = false; }).forEach((f) => { whole(f.body!); });
      const runs = (n: TS.Node): void => {
        const made = ts.isNewExpression(n) ? this.checker.getTypeAtLocation(n).symbol?.valueDeclaration : undefined, get = ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) ? this.fieldAt(n)?.symbol?.declarations?.find((d) => ts.isAccessor(d)) : undefined;
        for (const d of [made, get]) if (d && !d.getSourceFile().isDeclarationFile) whole(d);
        ts.forEachChild(n, runs);
      };
      runs(body);
    };
    const look = (n: TS.Node): void => {
      const begun = this.begins(n), fn = !begun && ts.isCallExpression(n) ? this.runs(n) : undefined;
      if (begun) begun.forEach(add);
      else if (fn && ts.getCombinedModifierFlags(fn as unknown as TS.Declaration) & ts.ModifierFlags.Async) {
        let up = n.parent;
        while (ts.isParenthesizedExpression(up)) up = up.parent;
        if (!ts.isAwaitExpression(up)) add(n as TS.CallExpression);
      }
      ts.forEachChild(n, look);
    };
    this.files.forEach((f) => { if (!f.isDeclarationFile) look(f); });
    return known ? [...out] : undefined;
  }

  /** Whether `up` is a call that may give back the record `e` it is handed: `same(who)`. */
  private givenOn(e: TS.Node, up: TS.Node): boolean {
    const { ts, checker } = this;
    if (!ts.isCallExpression(up) || up.expression === e) return false;
    const i = up.arguments.indexOf(e as TS.Expression), fn = i < 0 ? undefined : this.runs(up), given = checker.getNonNullableType(checker.getTypeAtLocation(up));
    return !!fn && !!(given.flags & ts.TypeFlags.Object) && !this.element(up) && this.like(given, checker.getNonNullableType(checker.getTypeAtLocation(e))) && this.handsBack(fn as TS.FunctionLikeDeclaration, i);
  }

  /** The other name a record is given where it stands: `const w = who`, `for (const f of [who, foe])`, `for (const f of foes)`. */
  private otherName(whole: TS.Expression): TS.VariableDeclaration | undefined {
    const { ts } = this;
    let up: TS.Node = whole.parent;
    if (ts.isVariableDeclaration(up) && up.initializer === whole) return ts.isIdentifier(up.name) ? up : undefined;
    if (ts.isArrayLiteralExpression(up)) up = up.parent;
    const to = ts.isForOfStatement(up) && whole.pos < up.statement.pos && ts.isVariableDeclarationList(up.initializer) ? up.initializer.declarations[0] : undefined;
    return to && ts.isIdentifier(to.name) ? to : undefined;
  }

  /** The fields a call changes of the record, or of the list's records, it is handed in the place `i`; "*" where that cannot be told. */
  private changedBy(call: TS.CallExpression, i: number, seen?: Set<TS.Node>): readonly string[] {
    const own = this.runs(call), fns = own ? [own] : this.functionsOf(call.expression);
    if (!fns) return ["*"];
    return fns.flatMap((fn) => { const p = fn.parameters[i]; return p && this.ts.isIdentifier(p.name) ? this.fieldsGiven(p, seen) : []; });
  }

  private readonly given = new Map<TS.Node, readonly string[]>();
  /** The fields of the record a name is (or of the records of the list it is) that are changed through it: there, by a function it is handed to, or through another name of it. */
  fieldsGiven(d: TS.VariableDeclaration | TS.ParameterDeclaration, seen: Set<TS.Node> = new Set()): readonly string[] {
    const { ts, checker } = this, had = this.given.get(d);
    if (had) return had;
    if (seen.has(d) || !ts.isIdentifier(d.name)) return [];
    const first = !seen.size, name = d.name, out = new Set<string>();
    seen.add(d);
    let home: TS.Node = d;
    while (home.parent && !ts.isBlock(home) && !ts.isFunctionLike(home) && !ts.isSourceFile(home)) home = home.parent;
    const to = new Set<TS.Node>(), places = (n: TS.Node): void => { this.targets(n, (x) => { to.add(x); }); ts.forEachChild(n, places); };
    places(home);
    const look = (n: TS.Node): void => {
      ts.forEachChild(n, look);
      if (!ts.isIdentifier(n) || n === name || n.text !== name.text || declarationOf(ts, checker, n) !== d) return;
      let whole: TS.Expression = n;
      const path: string[] = [], add = (fields: readonly string[]): void => { if (fields.length) (path.length ? [path[0]] : fields).forEach((f) => out.add(f)); };
      for (let up: TS.Node = whole.parent; ; up = whole.parent) {
        if ((ts.isPropertyAccessExpression(up) || ts.isElementAccessExpression(up)) && up.expression === whole) { const f = this.fieldAt(up); if (f) path.push(f.key); }
        // (`hurt(same(who))`: what the call gives is the record itself.)
        else if (this.givenOn(whole, up)) add(this.changedBy(up as TS.CallExpression, (up as TS.CallExpression).arguments.indexOf(whole), seen));
        else if (!ts.isParenthesizedExpression(up) && !ts.isNonNullExpression(up) && !ts.isAsExpression(up)) break;
        whole = up as TS.Expression;
      }
      const up = whole.parent;
      if (path.length && to.has(this.unwrap(whole))) out.add(path[0]);
      if (ts.isCallExpression(up) && up.expression === whole) {
        // (`f.log.push(3)`; `foes.forEach(hurt)`.)
        if (path.length > 1 && (MOVES.has(path[path.length - 1]) || CHANGES.has(path[path.length - 1]))) out.add(path[0]);
        else if (path.length === 1 && !this.runs(up)) for (const fn of up.arguments.flatMap((a) => (checker.getSignaturesOfType(checker.getTypeAtLocation(a), ts.SignatureKind.Call).length ? this.functionsOf(a) ?? [] : []))) for (const p of fn.parameters.slice(0, 2)) this.fieldsGiven(p, seen).forEach((f) => out.add(f));
      } else if (ts.isCallExpression(up)) add(this.changedBy(up, up.arguments.indexOf(whole), seen));
      const also = this.otherName(whole);
      if (also) add(this.fieldsGiven(also, seen));
    };
    look(home);
    const all = [...out];
    // (Not kept while a name it may go by is being asked about: that one's are not all known.)
    if (first) this.given.set(d, all);
    return all;
  }

  /** Whether a function may call itself, through others too. */
  callsItself(fn: TS.Node): boolean {
    const { ts } = this, seen = new Set<TS.Node>();
    const look = (n: TS.Node): boolean => {
      const to = ts.isCallExpression(n) ? this.runs(n) : undefined;
      if (to === fn) return true;
      if (to && !seen.has(to)) { seen.add(to); if (look(to.body!)) return true; }
      return !!ts.forEachChild(n, (c) => look(c) || undefined);
    };
    return !!(fn as Fn).body && look((fn as Fn).body!);
  }

  /** Whether a function calls itself, and hands on in each such call the very record its parameter `p` is. */
  handsOn(fn: TS.Node, p: TS.ParameterDeclaration): boolean {
    if (!this.callsItself(fn)) return false;
    const { ts } = this, i = (fn as Fn).parameters.indexOf(p);
    const look = (n: TS.Node): boolean => {
      if (ts.isCallExpression(n) && this.runs(n) === fn) { const a = n.arguments[i] && this.unwrap(n.arguments[i]), d = a && ts.isIdentifier(a) ? declarationOf(ts, this.checker, a) : undefined; if (!d || !ts.isParameter(d)) return false; }
      return !ts.forEachChild(n, (c) => !look(c) || undefined);
    };
    return [fn as Fn, ...this.calls((fn as Fn).body!)].every((f) => look(f.body!));
  }

  /** Whether a list keeps its rows where they are all through `region`, the functions it calls and what runs beside it while it waits. */
  still(region: TS.Node, list: TS.Expression): boolean {
    const type = this.element(list);
    return !!type && this.stay(region, type, this.listOf(list));
  }

  /** The same of every list of such records. */
  stay(region: TS.Node, type: TS.Type, mine?: TS.Node): boolean {
    const same = (other: TS.Expression): boolean => {
      const theirs = this.listOf(other), el = this.element(other);
      return mine && theirs ? mine === theirs : !!el && this.like(el, type);
    };
    const waits = this.waits(region) || this.calls(region).some((fn) => this.waits(fn.body!));
    return !this.movesIn({ body: region } as unknown as Fn, same).length && !(waits && this.beside().some((fn) => this.movesIn(fn, same).length));
  }

  /** Where the record in a field, `f.pos`, is replaced by another in `region` or a function it calls: `foes[2].pos = { x: 50 }`. */
  givenWhole(region: TS.Node, field: TS.Expression, key: string): TS.Expression | undefined {
    const { ts, checker } = this, type = checker.getNonNullableType(checker.getTypeAtLocation(field));
    let found: TS.Expression | undefined;
    const look = (n: TS.Node): void => {
      this.targets(n, (x) => { if ((ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) && (this.fieldAt(x)?.key ?? key) === key && this.like(checker.getNonNullableType(checker.getTypeAtLocation(x)), type)) found ??= x; });
      ts.forEachChild(n, look);
    };
    look(region);
    for (const fn of this.calls(region)) look(fn.body!);
    if (this.waits(region)) for (const fn of this.beside()) look(fn.body!);
    return found;
  }

  /** The places an assignment, `++` or `--` gives something, each of a pattern too: `[a.hp, b.hp] = …`, `({ x: p.x } = …)`, `for (f.hp of …)`. */
  targets(n: TS.Node, each: (x: TS.Expression) => void): void {
    const { ts } = this;
    const target = (e: TS.Expression): void => {
      const x = this.unwrap(e);
      if (ts.isArrayLiteralExpression(x)) x.elements.forEach((y) => target(ts.isSpreadElement(y) ? y.expression : ts.isBinaryExpression(y) ? y.left : y));
      else if (ts.isObjectLiteralExpression(x)) x.properties.forEach((y) => { if (ts.isPropertyAssignment(y)) target(ts.isBinaryExpression(y.initializer) ? y.initializer.left : y.initializer); else if (ts.isShorthandPropertyAssignment(y)) each(y.name); else if (ts.isSpreadAssignment(y)) target(y.expression); });
      else each(x);
    };
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target(n.left);
    else if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) target(n.operand);
    else if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) target(n.initializer);
  }

  private like(a: TS.Type, b: TS.Type): boolean { return a === b || (this.checker.isTypeAssignableTo(a, b) && this.checker.isTypeAssignableTo(b, a)); }

  /* ── What runs beside a task ── */

  /** What an expression starts to run beside the rest: `start(wave(3))`, `void wave(3)`, an event's handler. */
  private begins(n: TS.Node): readonly TS.Expression[] | undefined {
    const { ts } = this;
    if (ts.isCallExpression(n)) return isOnCall(ts, this.checker, n) || libraryCallName(ts, this.checker, n) === "start" ? n.arguments : undefined;
    const x = ts.isVoidExpression(n) ? this.unwrap(n.expression) : undefined, fn = x && ts.isCallExpression(x) ? this.runs(x) : undefined;
    return fn && ts.getCombinedModifierFlags(fn as unknown as TS.Declaration) & ts.ModifierFlags.Async ? [x!] : undefined;
  }

  /** The function something started runs. */
  private startedBy(a: TS.Expression): Fn | undefined {
    const x = this.unwrap(a);
    return this.ts.isCallExpression(x) ? this.runs(x) : this.functionsOf(x)?.[0];
  }

  /** The start a name, or a record in it, is an argument of: `start(burn(boss))`, `start(move(boss.pos))`. */
  private handedTo(n: TS.Node): TS.Node | undefined {
    const { ts } = this, out = (x: TS.Node): TS.Node => { while (ts.isParenthesizedExpression(x.parent) || ts.isNonNullExpression(x.parent) || ts.isAsExpression(x.parent)) x = x.parent; return x; };
    let e = out(n);
    while (this.fieldAt(e.parent)?.on === e && this.checker.getTypeAtLocation(e.parent).flags & ts.TypeFlags.Object) e = out(e.parent);
    const call = e.parent;
    if (!ts.isCallExpression(call) || call.expression === e) return undefined;
    const at = out(call).parent;
    return this.begins(at) ? at : undefined;
  }

  private places: Map<TS.Node, TS.Node[]> | undefined;
  /** Where a function of the script is run from: its calls, the starts of it, and the calls that are handed it. */
  private placesOf(fn: TS.Node): readonly TS.Node[] {
    if (!this.places) {
      const { ts } = this, all = this.places = new Map<TS.Node, TS.Node[]>();
      const add = (to: TS.Node, at: TS.Node) => { all.set(to, [...all.get(to) ?? [], at]); };
      const look = (n: TS.Node): void => {
        const begun = this.begins(n), calls = (begun ?? []).map((a) => this.unwrap(a)).filter(ts.isCallExpression);
        for (const c of calls) { const fn = this.runs(c); if (fn) add(fn, n); }
        if (ts.isCallExpression(n)) {
          if (!(begun === undefined && this.started(n))) for (const to of this.ran(n)) add(to, n);
          for (const a of n.arguments) { const x = this.unwrap(a); if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) add(x, n); }
        }
        ts.forEachChild(n, look);
      };
      this.files.forEach(look);
    }
    return this.places.get(fn) ?? [];
  }
  /** Whether a call is the one a start() or a `void` starts. */
  private started(call: TS.CallExpression): boolean {
    let n: TS.Node = call;
    while (this.ts.isParenthesizedExpression(n.parent)) n = n.parent;
    return !!this.begins(n.parent)?.some((a) => this.unwrap(a) === call);
  }

  /** What a name for a row is made from, where the task started at `at` makes it itself, in no loop and before it waits for anything: `foes[1]`. */
  madeFirst(at: TS.Node, d: TS.Node): TS.Expression | undefined {
    const { ts } = this, given = this.begins(at)?.[0], fn = given && this.startedBy(given);
    let n: TS.Node = d, x: TS.Expression | undefined;
    // (By way of other names of it, and of the calls it is handed on by.)
    for (let more = 8; fn?.body && more--;) {
      const call = ts.isParameter(d) && d.parent !== fn ? this.placesOf(d.parent) : [];
      if (ts.isVariableDeclaration(d)) { x = d.initializer; n = d; } else if (ts.isParameter(d) && call.length === 1 && ts.isCallExpression(call[0]) && !this.begins(call[0])) { n = call[0]; x = call[0].arguments[(d.parent as Fn).parameters.indexOf(d)]; } else return undefined;
      const named = x && ts.isIdentifier(this.unwrap(x)) ? declarationOf(ts, this.checker, this.unwrap(x) as TS.Identifier) : undefined;
      if (!named || named.pos < fn.pos || named.end > fn.end) break;
      d = named;
    }
    if (!x || !fn?.body || this.around(n) !== fn) return undefined;
    for (let up = n.parent; up !== fn; up = up.parent) if (ts.isIterationStatement(up, false)) return undefined;
    const waits = (y: TS.Node): boolean => y.pos < n.pos && ((ts.isAwaitExpression(y) && y.end <= n.pos) || !!ts.forEachChild(y, (c) => (!ts.isFunctionLike(c) && waits(c)) || undefined));
    const own = (y: TS.Node): boolean => { const of = ts.isIdentifier(y) ? declarationOf(ts, this.checker, y) : undefined; return (!!of && of.pos >= fn.pos && of.end <= fn.end && !(of.pos >= x!.pos && of.end <= x!.end)) || !!ts.forEachChild(y, (c) => own(c) || undefined); };
    return waits(fn.body) || own(x) ? undefined : this.unwrap(x);
  }

  private around(n: TS.Node): TS.Node | undefined {
    let f: TS.Node | undefined = n.parent;
    while (f && !this.ts.isFunctionLike(f)) f = f.parent;
    return f;
  }

  /** Whether what is started or called at `n` is waited for there, and what Promise.all() runs beside it. */
  private waitedFor(n: TS.Node): { waited: boolean; beside: TS.Node[] } {
    const { ts } = this, beside: TS.Node[] = [];
    let e = n;
    for (;;) {
      const up = e.parent;
      if (ts.isArrayLiteralExpression(up)) beside.push(...up.elements.filter((x) => x !== e));
      else if (!ts.isParenthesizedExpression(up) && !ts.isNonNullExpression(up) && !ts.isAsExpression(up) && !(ts.isCallExpression(up) && up.expression.getText() === "Promise.all")) break;
      e = up;
    }
    const up = e.parent, fn = ts.isReturnStatement(up) || ts.isArrowFunction(up) ? (ts.isArrowFunction(up) ? up : this.around(up)) : undefined;
    return { waited: ts.isAwaitExpression(up) || (!!fn && !!(ts.getCombinedModifierFlags(fn as TS.Declaration) & ts.ModifierFlags.Async)), beside };
  }

  /** What may run after `at` in the function it stands in. Of a task nothing else outlives, no further than where it is waited for (`const t = start(…); … await t;`). */
  private next(at: TS.Node, task: boolean): { nodes: TS.Node[]; waited: boolean } {
    const { ts } = this, nodes: TS.Node[] = [];
    let name: TS.Node | undefined, gone: "return" | "break" | "continue" | undefined;
    for (let n = at, p = at.parent; p && !ts.isFunctionLike(n); n = p, p = p.parent) {
      if (task && ts.isVariableDeclaration(p) && p.initializer === n) name = p;
      if (ts.isReturnStatement(n)) gone = "return";
      const then = (c: TS.Node | undefined) => { if (c && !gone) nodes.push(c); };
      if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isCaseOrDefaultClause(p)) {
        for (const s of p.statements) {
          if (s.pos < n.end || gone) continue;
          const on = ts.isExpressionStatement(s) && ts.isAwaitExpression(s.expression) ? s.expression.expression : undefined;
          if (name && on && ts.isIdentifier(on) && declarationOf(ts, this.checker, on) === name) return { nodes, waited: true };
          nodes.push(s);
          if (ts.isReturnStatement(s) || ts.isThrowStatement(s)) gone = "return";
          else if (ts.isBreakOrContinueStatement(s)) gone = s.label ? undefined : ts.isBreakStatement(s) ? "break" : "continue";
        }
      } else if (ts.isIterationStatement(p, false)) {
        if (gone !== "return" && !((ts.isForOfStatement(p) || ts.isForInStatement(p)) && n === p.expression)) { const left = gone === "break"; gone = undefined; if (!left) then(p); } else then(p.statement);
      } else if (ts.isTryStatement(p)) { if (n === p.tryBlock) then(p.catchClause); if (n !== p.finallyBlock && p.finallyBlock) nodes.push(p.finallyBlock); }
      else if (ts.isIfStatement(p) || ts.isConditionalExpression(p)) { if (n === (ts.isIfStatement(p) ? p.expression : p.condition)) ts.forEachChild(p, (c) => { if (c !== n) then(c); }); }
      else if (ts.isSwitchStatement(p)) { if (gone === "break") gone = undefined; else if (n === p.expression) then(p.caseBlock); }
      else ts.forEachChild(p, (c) => { if (c.pos >= n.end && !ts.isTypeNode(c)) then(c); });
    }
    return { nodes, waited: false };
  }

  /** Whether one of two things that are started is over, waited for, before the other begins. */
  private over(a: TS.Node, b: TS.Node): boolean {
    const { ts } = this;
    for (let c = a, left = 8; left--;) {
      const fn = this.around(c);
      let to: TS.Node | undefined = b;
      for (let more = 8; to && this.around(to) !== fn && more--;) { const f = this.around(to), at: readonly TS.Node[] = f ? this.placesOf(f) : []; to = at.length === 1 ? at[0] : undefined; }
      if (to && this.around(to) === fn && to.pos >= c.end) {
        let loop: TS.Node | undefined = c.parent;
        while (loop && loop !== fn && !(ts.isIterationStatement(loop, false) && to.end <= loop.end)) loop = loop.parent;
        return (!loop || loop === fn) && (this.waitedFor(c).waited || (this.next(c, true).waited && !this.next(c, true).nodes.some((x) => x.pos <= to!.pos && x.end >= to!.end)));
      }
      const at: readonly TS.Node[] = fn ? this.placesOf(fn) : [];
      if (!this.waitedFor(c).waited || at.length !== 1 || !ts.isAwaitExpression(at[0].parent)) return false;
      c = at[0];
    }
    return false;
  }

  private readonly alongside = new Map<TS.Node, { bodies: TS.Node[]; once?: Fn }>();
  /**
   * What may run while a task does that is started at `at`: what comes after it in the program, and after each call of the functions it is
   * started in, unless it is waited for there; each other task and handler that is not over by then. `once`: what the task runs itself,
   * where a loop around the start() starts it only once.
   */
  private runsBeside(at: TS.Node): { bodies: TS.Node[]; once?: Fn } {
    const had = this.alongside.get(at);
    if (had) return had;
    const { ts } = this, bodies: TS.Node[] = [], chain = new Set<TS.Node>(), known: { bodies: TS.Node[]; once?: Fn } = { bodies };
    this.alongside.set(at, known);
    const up = (n: TS.Node, outlives: boolean): void => {
      if (chain.has(n)) return;
      chain.add(n);
      const fn = this.around(n), { waited, beside } = this.waitedFor(n), task = !!this.begins(n);
      bodies.push(...beside);
      if (outlives || (task && !waited)) { const next = this.next(n, task && !outlives); bodies.push(...next.nodes); outlives ||= !next.waited; }
      for (const c of fn ? this.placesOf(fn) : []) {
        if (ts.isCallExpression(c) && libraryCallName(ts, this.checker, c) === "program") continue;
        const event = ts.isCallExpression(c) && isOnCall(ts, this.checker, c);
        // (An event's handler, and what an array method is handed, run again while the task goes on.)
        if (outlives && !(event && oneAtATime(ts, c)) && !this.begins(c) && ts.isCallExpression(c) && !this.runs(c)) bodies.push((fn as Fn).body!);
        if (outlives && event && !oneAtATime(ts, c)) bodies.push((fn as Fn).body!);
        up(c, outlives || event);
      }
    };
    up(at, false);
    if (ts.isCallExpression(at) && isOnCall(ts, this.checker, at) && !oneAtATime(ts, at)) for (const a of this.begins(at) ?? []) { const fn = this.startedBy(a)?.body; if (fn) bodies.push(fn); }
    const look = (n: TS.Node): void => {
      if (!chain.has(n)) for (const a of this.begins(n) ?? []) { const fn = this.startedBy(a); if (fn && this.moves(fn) && !this.over(n, at) && !this.over(at, n)) bodies.push(fn.body!); }
      ts.forEachChild(n, look);
    };
    this.files.forEach(look);
    // (`if (once(…)) start(boss());` in the loop a program waits in.)
    for (let n = at; n.parent && !ts.isFunctionLike(n); n = n.parent) if (ts.isIfStatement(n.parent) && n.parent.thenStatement === n && this.asksOnce(n.parent.expression)) { const fn = this.startedBy(this.begins(at)![0]); if (fn) known.once = fn; }
    return known;
  }

  /** `once(…)`, or that and something more. */
  private asksOnce(e: TS.Expression): boolean {
    const { ts } = this, x = this.unwrap(e);
    return ts.isCallExpression(x) ? libraryCallName(ts, this.checker, x) === "once" : ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && (this.asksOnce(x.left) || this.asksOnce(x.right));
  }

  /** The places that may move the rows of such a list while the task started at `at` runs, other than what it does itself. */
  private movesBeside(at: TS.Node, same: (list: TS.Expression) => boolean): Move[] {
    const { bodies, once } = this.runsBeside(at), out = new Map<TS.Node, Move>();
    for (const body of bodies) for (const m of this.movesIn({ body } as unknown as Fn, same, new Set(once ? [once] : []))) out.set(m.node, { ...m, via: m.node, later: true });
    return [...out.values()];
  }

  /**
   * What moves the rows before a task is done with the row it is handed as `arg`, by what it does itself too: nothing where it never uses it
   * after. (A task begins once the program waits: what is done until then comes before its first use.)
   */
  movedUnder(at: TS.Node, arg: TS.Node, list: TS.Expression | undefined | ((list: TS.Expression) => boolean)): Move[] {
    const { ts } = this, given = this.begins(at)?.[0], x = given && this.unwrap(given), fn = given && this.startedBy(given);
    if (!x || !fn?.body) return [];
    const mine = typeof list === "function" || !list ? undefined : this.listOf(list), type = typeof list === "function" ? undefined : list ? this.element(list) : this.checker.getNonNullableType(this.checker.getTypeAtLocation(arg));
    const same = typeof list === "function" ? list : (l: TS.Expression): boolean => { const other = this.listOf(l), el = this.element(l); return mine && other ? mine === other : !!el && !!type && this.like(el, type); };
    const beside = this.movesBeside(at, same), own = this.movesIn(fn, same).map((m): Move => ({ ...m, via: m.node, later: true }));
    if (!beside.length && !own.length) return [];
    // (Its parameter, or what the function written there reads from around it.)
    const i = ts.isCallExpression(x) ? x.arguments.findIndex((a) => arg.pos >= a.pos && arg.end <= a.end) : -1, p = i < 0 ? undefined : fn.parameters[i];
    const read = this.unwrap(arg as TS.Expression), d = p ? p : ts.isIdentifier(read) ? declarationOf(ts, this.checker, read) : undefined, name = d && (d as TS.VariableDeclaration).name;
    // (`async ({ hp }: Foe) => …`: taken apart as the task begins.)
    if (p && !ts.isIdentifier(p.name)) return beside;
    if (!d || !name || !ts.isIdentifier(name)) return [...beside, ...own];
    let found = false;
    const begun: ReadonlyMap<TS.Node, Move> = new Map(beside.map((m) => [m.node, m]));
    this.flow(fn.body, fn, {
      begun,
      anew: () => false,
      name: (n, s) => { if (s.size && ts.isIdentifier(n) && n !== name && n.text === name.text && declarationOf(ts, this.checker, n) === d) found = true; return s; },
      after: (n, s) => { const m = own.find((y) => y.node === n); return m ? new Map([...s, [n, m]]) : s; },
      asks: (f) => this.moves(f) || this.writes(f.body!, name.text),
      later: (s) => s,
    });
    return found ? [...beside, ...own] : [];
  }
  private writes(n: TS.Node, name: string): boolean { return (this.ts.isIdentifier(n) && n.text === name) || !!this.ts.forEachChild(n, (c) => this.writes(c, name) || undefined); }

  /**
   * The uses of a name a task made (one started at `at`, or an event's handler that waits) that come after a wait in which something else may
   * have moved the rows: what moved them. Not once the task has taken the row out itself (`takes`). `helpers`: and after another function that
   * the task calls moved them.
   */
  strays(d: TS.VariableDeclaration | TS.ParameterDeclaration | TS.MethodDeclaration | TS.BindingElement, of: TS.Expression | undefined, at: TS.Node, o: { row?: TS.Expression; as?: TS.Node; takes(m: Move): boolean; helpers: boolean }): { use: TS.Node; moves: Move[] } | undefined {
    const { ts } = this, named = this.nameOf(d, of, o.row, o.as);
    if (!named) return undefined;
    const { around, start, own, isUse, same } = named, beside = this.waits(start) ? this.movesBeside(at, same) : [];
    if (!beside.length && !(o.helpers && this.moves(start))) return undefined;
    const IN: ReadonlyMap<TS.Node, Move> = new Map([[d, { node: d, via: d, how: "in" }]]), home = this.around(d), moves = new Map<TS.Node, Move>();
    let use: TS.Node | undefined;
    const given = (n: TS.Node): boolean => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && isUse(this.unwrap(n.left));
    this.flow(start, own, {
      begun: IN,
      anew: (n) => n === around,
      name: (n, s) => {
        if (!isUse(n) || (given(n.parent) && (n.parent as TS.BinaryExpression).left === n)) return s;
        for (const [k, m] of s) if (k !== d) { moves.set(k, m); use ??= n; }
        return s;
      },
      after: (n, s, via) => {
        if (given(n)) return IN;
        if (!s.has(d)) return s;
        if (ts.isAwaitExpression(n)) return beside.length ? new Map([...s, ...beside.map((m): [TS.Node, Move] => [m.node, m])]) : s;
        const how = this.movesAt(n, same);
        if (!how) return s;
        const m: Move = { node: n, via: via ?? n, how };
        if (o.helpers && this.around(n) !== home) return new Map([...s, [n, m]]);
        return o.takes(m) ? new Map([...s].filter(([k]) => k !== d)) : s;
      },
      asks: (fn) => this.moves(fn) || (ts.isIdentifier(d.name) && this.writes(fn.body!, d.name.text)),
    });
    return use && { use, moves: [...moves.values()] };
  }

  /** How a call or an assignment moves the rows of such a list. */
  private movesAt(n: TS.Node, same: (list: TS.Expression) => boolean): string | undefined {
    const { ts } = this;
    if (ts.isBinaryExpression(n)) { const to = n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? this.assigned(n.left) : undefined; return to && same(to.list) ? to.how : undefined; }
    const callee = ts.isCallExpression(n) ? this.unwrap(n.expression) : undefined;
    return callee && ts.isPropertyAccessExpression(callee) && MOVES.has(callee.name.text) && !this.fresh(callee.expression) && same(callee.expression) ? callee.name.text : undefined;
  }

  /** Whether a piece of the script hands a function to start(), until() or an event, or starts a task. */
  private handsOver(n: TS.Node): boolean {
    const { ts, checker } = this, had = this.handing.get(n);
    if (had !== undefined) return had;
    const look = (x: TS.Node): boolean => {
      if (ts.isVoidExpression(x) && this.begins(x)) return true;
      const lib = ts.isCallExpression(x) && x.arguments.length > 0 && (isOnCall(ts, checker, x) ? "on" : libraryCallName(ts, checker, x));
      if (lib && (lib === "start" || (x as TS.CallExpression).arguments.some((a) => { const y = this.unwrap(a); return ts.isArrowFunction(y) || ts.isFunctionExpression(y); }))) return true;
      return !!ts.forEachChild(x, (c) => look(c) || undefined);
    };
    const out = look(n);
    this.handing.set(n, out);
    return out;
  }

  /** The functions of the script a piece of it calls, and those they call. */
  calls(n: TS.Node, lost?: (e: TS.Expression) => void): Fn[] {
    const seen = new Set<Fn>();
    const look = (x: TS.Node): void => {
      if (this.ts.isCallExpression(x)) for (const to of this.ran(x, seen, lost)) if (!seen.has(to)) { seen.add(to); look(to.body!); }
      this.ts.forEachChild(x, look);
    };
    look(n);
    return [...seen];
  }

  /** The places in `region`, and in the functions it calls, that change a field of a record such a list holds, or a field of a record in one. */
  changes(region: TS.Node, list: TS.Expression): TS.Expression[] {
    const { ts, checker } = this, el = this.element(list), kinds: TS.Type[] = [], out: TS.Expression[] = [];
    if (!el) return [];
    const add = (t: TS.Type): void => {
      const type = checker.getNonNullableType(t);
      // (Records that have not all the same fields: `[one, { hp: 2 }]`.)
      if (type.isUnion()) return type.types.forEach(add);
      if (kinds.includes(type) || kinds.length > 12 || !(type.flags & ts.TypeFlags.Object) || checker.isArrayType(type) || checker.isTupleType(type) || type.getCallSignatures().length || type.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile)) return;
      kinds.push(type);
      for (const p of type.getProperties()) add(checker.getTypeOfSymbol(p));
    };
    add(el);
    const field = (e: TS.Expression): boolean => {
      for (let x = this.unwrap(e); ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x); x = this.unwrap(x.expression)) {
        // (`f["hp"]`, and `f[k]`, k any of its fields.)
        if (ts.isElementAccessExpression(x) && !this.isField(x)) continue;
        const given = checker.getNonNullableType(checker.getTypeAtLocation(x.expression)), of = checker.getBaseConstraintOfType(given) ?? given;
        if (kinds.some((k) => this.like(k, of) || checker.isTypeAssignableTo(k, of))) return true;
      }
      return false;
    };
    // (`bump(f.at)`, `const at = f.at;`: a list of the record's under another name, and what may change it through that.)
    let named = false;
    const held: TS.Expression[] = [], isList = (e: TS.Node): boolean => { const t = checker.getNonNullableType(checker.getTypeAtLocation(e)); return checker.isArrayType(t) || checker.isTupleType(t); };
    const other = (e: TS.Expression): void => {
      let x = this.unwrap(e);
      while (ts.isElementAccessExpression(x) && !this.isField(x)) x = this.unwrap(x.expression);
      const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined;
      if (d && isList(x) && !(ts.isVariableDeclaration(d) && d.initializer && this.fresh(d.initializer)) && kinds.some((k) => k.getProperties().some((p) => { const t = checker.getNonNullableType(checker.getTypeOfSymbol(p)); return (checker.isArrayType(t) || checker.isTupleType(t)) && checker.isTypeAssignableTo(t, checker.getNonNullableType(checker.getTypeAtLocation(x))); }))) held.push(e);
    };
    const look = (n: TS.Node): void => {
      this.targets(n, (x) => { if (field(x)) out.push(x); else if (ts.isElementAccessExpression(x)) other(x.expression); });
      // (`f.log.push(3)`: a list the record has.)
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && (MOVES.has(n.expression.name.text) || CHANGES.has(n.expression.name.text))) { if (field(n.expression.expression)) out.push(n.expression.expression); else other(n.expression.expression); }
      if (ts.isExpression(n) && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && !named && isList(n) && field(n)) { const up = n.parent; named = (ts.isCallExpression(up) && up.expression !== n) || ts.isVariableDeclaration(up) || ts.isArrowFunction(up) || ts.isReturnStatement(up); }
      if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && isList(n.name)) named = true;
      ts.forEachChild(n, look);
    };
    look(region);
    // (One that cannot be followed may do anything to what it takes.)
    const takes = (e: TS.Expression): boolean => checker.getSignaturesOfType(checker.getNonNullableType(checker.getTypeAtLocation(e)), ts.SignatureKind.Call).some((s) => s.getParameters().some((p) => { const t = checker.getNonNullableType(checker.getTypeOfSymbol(p)), of = checker.isArrayType(t) ? checker.getIndexTypeOfType(t, ts.IndexKind.Number)! : t; return kinds.some((k) => checker.isTypeAssignableTo(k, of)); }));
    for (const fn of this.calls(region, (e) => { if (takes(e)) out.push(e); })) look(fn.body!);
    if (this.waits(region)) for (const fn of this.beside()) look(fn.body!);
    return named ? [...out, ...held] : out;
  }

  /** The first place in `region`, and in the functions it calls, that changes a record or a list of one of these types, or one in it; not one of a list the script made under that name. `counts`: whether what is changed may be the one asked about. */
  changesOf(region: TS.Node, types: readonly TS.Type[], counts: (changed: TS.Expression) => boolean = () => true): TS.Expression | undefined {
    const writes = this.writesOf(types);
    let found: TS.Expression | undefined;
    const look = (n: TS.Node): void => { const x = found ? undefined : writes(n); if (x && counts(x)) found = x; ts.forEachChild(n, look); }, { ts } = this;
    look(region);
    for (const fn of this.calls(region)) look(fn.body!);
    if (this.waits(region)) for (const fn of this.beside()) look(fn.body!);
    return found;
  }

  /** What an assignment, `++` or a method called changes of a record or a list of one of these types, or of one in it. */
  private writesOf(types: readonly TS.Type[]): (n: TS.Node) => TS.Expression | undefined {
    const { ts, checker } = this, list = (t: TS.Type) => checker.isArrayType(t) || checker.isTupleType(t);
    const lists: { type: TS.Type; key?: string }[] = [], records: TS.Type[] = [];
    // (`pos` of a record that has a record in it, `pos.at`: that one too. An instance in one is the instance.)
    const add = (t: TS.Type, key?: string): void => {
      const type = checker.getNonNullableType(t);
      if (type.isUnion()) { type.types.forEach((x) => add(x, key)); return; }
      if (records.includes(type) || records.length + lists.length > 16 || !(type.flags & ts.TypeFlags.Object)) return;
      if (list(type)) {
        if (lists.some((l) => l.type === type && l.key === key)) return;
        lists.push({ type, ...(key === undefined ? {} : { key }) });
        const row = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
        if (row && !list(row)) add(row, key ?? "");
        return;
      }
      const inner = key !== undefined && (!!type.getCallSignatures().length || type.isClass() || type.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile || ts.isClassDeclaration(d)));
      if (inner) return;
      records.push(type);
      if (type.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile || ts.isClassDeclaration(d))) return;
      for (const p of type.getProperties()) add(checker.getTypeOfSymbol(p), p.name);
    };
    types.forEach((t) => add(t));
    const ofList = (e: TS.Expression): boolean => {
      const x = this.unwrap(e), d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined;
      if (d && ts.isVariableDeclaration(d) && d.initializer && this.fresh(d.initializer)) return false;
      const type = checker.getNonNullableType(checker.getTypeAtLocation(x));
      // (A list in a record is named by its field there, or goes by a name of its own.)
      let root = x;
      while (ts.isElementAccessExpression(root) && !this.fieldAt(root)) root = this.unwrap(root.expression);
      // (A pair goes by the name of a `number[]` as well: `{ at: number[] }` beside `{ at: [number, number] }` in one list.)
      const kinds = type.isUnion() ? type.types : [type];
      return lists.some((l) => kinds.some((t) => list(t) && checker.isTypeAssignableTo(l.type, t)) && (l.key === undefined || (this.fieldAt(root)?.key ?? l.key) === l.key));
    };
    return (n) => {
      let found: TS.Expression | undefined;
      this.targets(n, (x) => {
        if (ts.isPropertyAccessExpression(x) || (ts.isElementAccessExpression(x) && this.isField(x))) {
          const of = checker.getNonNullableType(checker.getTypeAtLocation(x.expression)), base = checker.getBaseConstraintOfType(of) ?? of;
          if (list(of) ? ofList(x.expression) : records.some((r) => checker.isTypeAssignableTo(r, base))) found ??= x;
        } else if (ts.isElementAccessExpression(x) && ofList(x.expression)) found ??= x;
      });
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && (MOVES.has(n.expression.name.text) || CHANGES.has(n.expression.name.text)) && ofList(n.expression.expression)) found ??= n.expression.expression;
      return found;
    };
  }

  /** What is run at `e` and after it: its statement and those that follow, a loop around it whole, and all of `root` where it is in a function. */
  after(e: TS.Node, root: TS.Node): TS.Node[] {
    const { ts } = this, out: TS.Node[] = [];
    for (let n = e, p = e.parent; n !== root && p; n = p, p = p.parent) {
      if (ts.isFunctionLike(n)) return [root];
      if (ts.isIterationStatement(n, false)) out.length = 0;
      if (ts.isBlock(p) || ts.isCaseOrDefaultClause(p) || ts.isSourceFile(p)) out.push(...p.statements.filter((s) => s.pos >= n.pos));
      else if (ts.isStatement(n)) out.push(n);
      if (ts.isCaseOrDefaultClause(p)) out.push(p.parent);
    }
    return out;
  }

  /** Whether what a variable starts as is a list of its own: written out, or made by a method that makes one. */
  ownList(d: TS.VariableDeclaration): boolean {
    const { ts } = this;
    return !!d.initializer && ts.isVariableDeclarationList(d.parent) && !!(d.parent.flags & ts.NodeFlags.Let) && ts.isVariableStatement(d.parent.parent) && this.fresh(d.initializer);
  }

  /** Whether an expression makes a list there, which has no other name yet. */
  private fresh(e: TS.Expression): boolean {
    const { ts } = this, x = this.unwrap(e);
    if (ts.isArrayLiteralExpression(x) || ts.isNewExpression(x)) return true;
    if (!ts.isCallExpression(x) || !ts.isPropertyAccessExpression(x.expression)) return false;
    const method = x.expression.name.text;
    return ["filter", "map", "slice", "concat", "toSorted", "toReversed", "split", "from", "of"].includes(method) || (["sort", "reverse", "fill"].includes(method) && this.fresh(x.expression.expression));
  }

  /**
   * Where the list a variable has goes on being used after the variable was given another: under a second name, in a loop
   * over it, by a function it was handed to or that is handed one of its rows. Whatever cannot be told counts.
   */
  listNamed(d: TS.VariableDeclaration): TS.Node | undefined {
    const { ts, checker } = this;
    const mine = (n: TS.Node): boolean => ts.isIdentifier(n) && n !== d.name && n.text === (d.name as TS.Identifier).text && declarationOf(ts, checker, n) === d;
    const gives = (n: TS.Node): boolean => (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && mine(this.unwrap(n.left))) || !!ts.forEachChild(n, (c) => gives(c) || undefined);
    const givesIn = (n: TS.Node): boolean => gives(n) || this.calls(n).some((fn) => gives(fn.body!)) || (this.waits(n) || this.calls(n).some((fn) => this.waits(fn.body!)));
    const COPIES = ["filter", "map", "slice", "concat", "toSorted", "toReversed", "join", "indexOf", "includes", "lastIndexOf", "at", "push", "pop", "shift", "unshift", "splice", "find", "findLast", "findIndex", "findLastIndex", "some", "every", "reduce", "reduceRight", "forEach", "keys", "values", "entries"];
    let found: TS.Node | undefined;
    const look = (n: TS.Node): void => {
      if (found) return;
      if (mine(n)) {
        let at: TS.Node = n;
        while (ts.isParenthesizedExpression(at.parent) || ts.isNonNullExpression(at.parent) || ts.isAsExpression(at.parent) || ts.isSatisfiesExpression(at.parent)) at = at.parent;
        const up = at.parent;
        const fine = ts.isElementAccessExpression(up) && up.expression === at ? true
          : ts.isPropertyAccessExpression(up) ? up.name.text === "length" || (ts.isCallExpression(up.parent) && up.parent.expression === up && !up.parent.arguments.some((a) => givesIn(a) || (!ts.isArrowFunction(a) && !!checker.getTypeAtLocation(a).getCallSignatures().length))
            && (COPIES.includes(up.name.text) ? !["keys", "values", "entries"].includes(up.name.text) || ts.isSpreadElement(up.parent.parent) || (ts.isForOfStatement(up.parent.parent) && !givesIn(up.parent.parent.statement)) : ["sort", "reverse", "fill"].includes(up.name.text) && ts.isExpressionStatement(up.parent.parent)
              || (ts.isBinaryExpression(up.parent.parent) && up.parent.parent.right === up.parent && mine(this.unwrap(up.parent.parent.left)))))
          : ts.isBinaryExpression(up) ? up.operatorToken.kind === ts.SyntaxKind.EqualsToken && (up.left === at || mine(this.unwrap(up.left)))
          : ts.isForOfStatement(up) ? !givesIn(up.statement)
          : ts.isSpreadElement(up) ? true
          : ts.isCallExpression(up) && up.expression !== at ? ((fn) => !!fn && !givesIn(fn.body!) && !ts.isReturnStatement(up.parent))(this.runs(up)) && !(ts.isCallExpression(up.parent) && libraryCallName(ts, checker, up.parent) === "start") && this.kept(up)
          : ts.isVariableDeclaration(up) && ts.isArrayBindingPattern(up.name) && !(checker.getTypeAtLocation(up.name).getNumberIndexType()?.flags! & ts.TypeFlags.Object);
        if (!fine) { found = up; return; }
      }
      ts.forEachChild(n, look);
    };
    this.files.forEach(look);
    return found;
  }

  /**
   * Whether the record a name has may go into a list as a copy: made under that name, nowhere else since, and not used
   * after `at` — or only read, with nothing in the script that changes a field of it or of the list's.
   */
  leaves(name: TS.Identifier, at: TS.Node, list: TS.Expression, root: TS.Node): boolean {
    const { ts, checker } = this, d = declarationOf(ts, checker, name);
    if (!d || !ts.isVariableDeclaration(d) || !d.initializer || !ts.isIdentifier(d.name)) return false;
    const init = this.unwrap(d.initializer), taken = ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && ["pop", "shift"].includes(init.expression.name.text);
    if (!taken && !ts.isObjectLiteralExpression(init)) return false;
    const home = (n: TS.Node): TS.Node => { let f = n.parent; while (f && !ts.isFunctionLike(f) && !ts.isSourceFile(f)) f = f.parent; return f; };
    const mine = (n: TS.Node): boolean => ts.isIdentifier(n) && n !== d.name && n.text === name.text && (ts.isShorthandPropertyAssignment(n.parent) ? checker.getShorthandAssignmentValueSymbol(n.parent)?.valueDeclaration : declarationOf(ts, checker, n)) === d;
    let fine = home(at) === home(d), written = false;
    const look = (n: TS.Node): void => {
      if (mine(n) && n !== name) {
        let x: TS.Node = n;
        while (ts.isParenthesizedExpression(x.parent) || ts.isNonNullExpression(x.parent) || ts.isAsExpression(x.parent) || this.fieldAt(x.parent)?.on === x) x = x.parent;
        const plain = x !== n && !(checker.getTypeAtLocation(x).flags & ts.TypeFlags.Object), up = x.parent;
        // (`t.x`, `{ ...t }`, `if (t)`: read, with nothing of it kept.)
        if (!(plain || ts.isSpreadAssignment(up) || (ts.isIfStatement(up) && up.expression === x) || (ts.isPrefixUnaryExpression(up) && up.operator === ts.SyntaxKind.ExclamationToken)) || home(n) !== home(d)) fine = false;
        if ((ts.isBinaryExpression(up) && up.left === x && up.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && up.operatorToken.kind <= ts.SyntaxKind.LastAssignment) || ts.isPostfixUnaryExpression(up) || (ts.isPrefixUnaryExpression(up) && up.operator !== ts.SyntaxKind.ExclamationToken)) written = true;
      }
      ts.forEachChild(n, look);
    };
    const start = home(d);
    look(ts.isSourceFile(start) ? start : (start as Fn).body!);
    if (!fine) return false;
    const begun: ReadonlyMap<TS.Node, Move> = new Map([[at, { node: at, via: at, how: "in" }]]);
    let again = false;
    const done = this.flow(ts.isSourceFile(start) ? start : (start as Fn).body!, undefined, {
      anew: (n) => n === d,
      name: (n, s) => { if (s.has(at) && mine(n)) again = true; return n === name ? begun : s; },
      after: (_n, s) => s,
      asks: () => false,
    });
    return done && (!again || (!written && !this.changes(root, list).length));
  }

  /** Whether a call of the script's gives nothing that could be, or hold, a list it was handed. */
  private kept(call: TS.CallExpression): boolean {
    const { ts } = this, type = this.checker.getTypeAtLocation(call);
    return !!(type.flags & (ts.TypeFlags.VoidLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.StringLike)) || (type.isUnion() && type.types.every((t) => !!(t.flags & (ts.TypeFlags.BooleanLike | ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null))));
  }

  waits(n: TS.Node): boolean { return this.ts.isAwaitExpression(n) || !!this.ts.forEachChild(n, (c) => this.waits(c) || undefined); }

  /** What a function, or one it calls, moves the rows of such a list by. */
  private movesIn(fn: Fn, same: (list: TS.Expression) => boolean, seen = new Set<TS.Node>()): { node: TS.Node; how: string }[] {
    if (seen.has(fn)) return [];
    seen.add(fn);
    const { ts } = this, out: { node: TS.Node; how: string }[] = [];
    const look = (n: TS.Node): void => {
      // (A function written here that was asked already, or is left out.)
      if (ts.isFunctionLike(n) && seen.has(n)) return;
      if (ts.isCallExpression(n)) {
        if (ts.isPropertyAccessExpression(n.expression) && MOVES.has(n.expression.name.text) && !this.fresh(n.expression.expression) && same(n.expression.expression)) out.push({ node: n, how: n.expression.name.text });
        for (const to of this.ran(n, seen as Set<Fn>)) out.push(...this.movesIn(to, same, seen));
      }
      const to = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? this.assigned(n.left) : undefined;
      if (to && same(to.list)) out.push({ node: n, how: to.how });
      ts.forEachChild(n, look);
    };
    look(fn.body!);
    return out;
  }
}
