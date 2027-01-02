/**
 * Records given to a field: `t.cur = { hp: 7 }`, `t.cur = a`. In JavaScript the field has another record from then on; in the map it is the same
 * cells with other numbers in them. So a name for the record that was there (`const c = t.cur`) would be the new one, and a record given by its
 * name is there twice, each with numbers of its own. This goes through a program in the order it runs, into the functions it calls, and finds
 * where that shows. What cannot be followed is passed over.
 */
import type TS from "typescript";
import { declarationOf, fieldAt } from "./hoist";
import { CHANGES, MOVES, type Fn, type Move, type Moved } from "./moved";

/** One turn of a loop, or of what a list's method is given. `moves`: how often lists were moved until it began. */
interface Turn { of: TS.Node; pass: number; turn: number; moves: number }
/** The place in a list: `at` where it is written; `same` for two that are one place, as long as the list is not moved; `turn` where each turn of a loop has another. */
interface Cell { at?: string; same?: string; turn?: Turn }
/** From what a record is reached by to the next one: a field by its `key`; or a cell of a list. `waits`: how often the program had waited when it was asked. */
interface Step extends Cell { key?: string; waits?: number; type: TS.Type }
/** Where a record is: what was made or declared (`root`; `this` of a class where no more can be told), and the steps from there. `name`: the variable it is written by, the time that was made, and its fields. */
interface Place { root: TS.Node | undefined; type: TS.Type; steps: readonly Step[]; name?: { of: TS.Node; time: number; path: readonly string[] };
  /** Of a list that was moved since: where it was until then, by how many fields of the row, and how often lists were moved when that was said, when it no longer was so, and when it left the list. */
  was?: { place: Place; fields: number; from: number; to: number; gone?: number };
  /** By a name from before a list was moved: how often they were when it was given. */
  before?: number }
/** A call the walk is inside of, and the function it runs. */
interface Inside { fn: Fn; call: TS.Node; up: Inside | undefined }
/** Two places that are one record in JavaScript from `at` on. */
interface Shared { at: TS.BinaryExpression; to: readonly Place[]; from: readonly Place[]; /** How often lists were moved when that was given. */ moves: number; /** Done as the instance was made: by its constructor. */ made: boolean }
/** Something done in a function that goes on beside the program. */
interface Done { place: Place; write: boolean; node: TS.Node; given?: TS.BinaryExpression }
type State = ReadonlyMap<TS.Node, Move>;
/** What is said on a way goes by a text here. (The walk carries the keys along, and asks nothing of them.) */
const by = (text: string): TS.Node => text as unknown as TS.Node;
const textOf = (key: unknown): string => key as string;

/** `name` is for the record that was in `field`; `given` puts another there, and `use` asks for the name after. */
export interface Renewed { name: string; field: string; given: TS.Node; use: TS.Node }
/** `at` gives a field the record another name has; `write` changes it by the one, and `read` asks the other after. */
export interface Apart { at: TS.BinaryExpression; write: TS.Node; read: TS.Node }

/** How many places one name is followed to. */
const MANY = 8;
const LAST = "last";
/** What a list's method gives each of its rows to, one a turn. */
const EACH: ReadonlySet<string> = new Set(["forEach", "map", "flatMap", "filter", "some", "every", "find", "findLast", "findIndex", "findLastIndex"]);
/** How many of the records two fields share are followed to where the row they are in is given, and how deep. */
const PARTS = 32, DEEP = 6;
const FAR = 200_000;

export class RecordsGiven {
  readonly renewed: Renewed[] = [];
  readonly apart: Apart[] = [];
  private readonly ts: typeof TS;
  private readonly checker: TS.TypeChecker;
  private readonly moved: Moved;
  private readonly kept: (type: TS.Type) => boolean;
  private readonly known: (d: TS.VariableDeclaration) => boolean;
  private inside: Inside | undefined;
  /** How often a variable, or a parameter, was made so far on the walk. */
  private readonly times = new Map<TS.Node, number>();
  /** How often lists were moved when it was. */
  private readonly since = new Map<TS.Node, number>();
  private readonly names = new Map<TS.Node, { places: readonly Place[]; field: string }>();
  private readonly shared = new Map<string, Shared>();
  private readonly said = new Set<TS.Node>();
  /** The places written at a line, where that says by which name. */
  private readonly put = new Map<TS.Node, Place[]>();
  private others: Done[] | undefined;
  private readonly files: readonly TS.SourceFile[];
  /** The turn each loop is at, and how often one was begun, a list moved, and the program waited while something goes on beside it. */
  private readonly turns = new Map<TS.Node, Turn>();
  private passes = 0;
  private moves = 0;
  private waits = 0;
  /** While what goes on beside the program is looked through: at whatever turn. */
  private beyond = false;
  /** Something that goes on beside the program has to do with such records: whose turn it is there, and where a moved row is, is not followed then. */
  private crossed = false;

  /** `kept`: whether the instances of a type are kept by reference, which are one record here too; `known`: whether a variable is one the script knows, whose records are JavaScript's own. */
  constructor(ts: typeof TS, checker: TS.TypeChecker, files: readonly TS.SourceFile[], moved: Moved, root: TS.Node, kept: (type: TS.Type) => boolean, known: (d: TS.VariableDeclaration) => boolean) {
    this.ts = ts; this.checker = checker; this.moved = moved; this.kept = kept; this.known = known; this.files = files;
    if (!files.some((f) => !f.isDeclarationFile && this.gives(f))) return;
    this.crossed = this.touchedBeside();
    moved.flow(root, undefined, {
      anew: (n) => ts.isVariableDeclaration(n),
      made: (n, s) => this.declared(n as TS.VariableDeclaration, s),
      name: (n, s) => { this.read(n, s); return s; },
      after: (n, s) => this.after(n, s),
      asks: () => true,
      later: (s) => s,
      enter: (fn, call, s) => { this.inside = { fn, call, up: this.inside }; return this.handed(fn, call, s); },
      leave: () => { this.inside = this.inside?.up; },
      turn: (of, i) => { this.turns.set(of, { of, pass: i ? this.turns.get(of)!.pass : ++this.passes, turn: i, moves: this.moves }); },
      end: (s) => { this.beside(s); },
    }, FAR);
  }

  /** Whether a record is given whole somewhere in a piece of the script. */
  private gives(n: TS.Node): boolean {
    let is = false;
    if (this.ts.isBinaryExpression(n) && n.operatorToken.kind === this.ts.SyntaxKind.EqualsToken) this.moved.targets(n, (x) => { if (this.record(x)) is = true; });
    return is || !!this.ts.forEachChild(n, (c) => this.gives(c) || undefined);
  }

  /** Whether what goes on beside the program asks for, or changes, records of the types that are given whole somewhere, or of one in them. */
  private touchedBeside(): boolean {
    const { ts, checker } = this, bodies = this.moved.allBeside(), any = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter;
    if (!bodies) return true;
    if (!bodies.length) return false;
    const kinds = new Set<TS.Type>();
    const parts = (t: TS.Type): TS.Type[] => { const x = checker.getNonNullableType(t); return x.isUnion() ? x.types.flatMap(parts) : this.isList(x) ? parts(checker.getIndexTypeOfType(x, ts.IndexKind.Number)!) : x.flags & any || (x.flags & ts.TypeFlags.Object && !x.getCallSignatures().length && !x.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile)) ? [x] : []; };
    const add = (t: TS.Type): void => { for (const x of parts(t)) if (!kinds.has(x)) { kinds.add(x); for (const p of x.getProperties()) add(checker.getTypeOfSymbol(p)); } };
    const givenIn = (n: TS.Node): void => { if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) this.moved.targets(n, (x) => { if (this.record(x)) { add(checker.getTypeAtLocation(x)); add(checker.getTypeAtLocation(n.right)); } }); ts.forEachChild(n, givenIn); };
    this.files.forEach((f) => { if (!f.isDeclarationFile) givenIn(f); });
    const touches = (n: TS.Node): boolean => (ts.isExpression(n) && parts(checker.getTypeAtLocation(n)).some((t) => t.flags & any || [...kinds].some((k) => k.flags & any || this.like(k, t)))) || !!ts.forEachChild(n, (c) => touches(c) || undefined);
    return bodies.some(touches);
  }

  private unwrap(e: TS.Expression): TS.Expression { const { ts } = this; while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression; return e; }
  private typeOf(e: TS.Node): TS.Type { return this.checker.getNonNullableType(this.checker.getTypeAtLocation(e)); }
  private isList(t: TS.Type): boolean { return this.checker.isArrayType(t) || this.checker.isTupleType(t); }
  /** The type of a record of the script's, or of an instance that is its fields alone; nothing of any other. */
  private record(e: TS.Node): TS.Type | undefined {
    const t = this.typeOf(e);
    return t.flags & this.ts.TypeFlags.Object && !this.isList(t) && !t.getCallSignatures().length && !t.symbol?.declarations?.some((d) => d.getSourceFile().isDeclarationFile) && !this.kept(t) ? t : undefined;
  }
  private like(a: TS.Type, b: TS.Type): boolean { return a === b || this.checker.isTypeAssignableTo(a, b) || this.checker.isTypeAssignableTo(b, a); }

  /* ── Where a record is ── */

  private flags(p: Place, less = 0): Pick<Place, "was" | "before"> {
    const { was } = p, of = was && was.place.steps.length - less;
    return { ...(was && less <= was.fields ? { was: less ? { ...was, fields: was.fields - less, place: { root: was.place.root, type: was.place.type, steps: was.place.steps.slice(0, of) } } : was } : {}), ...(p.before === undefined ? {} : { before: p.before }) };
  }
  private step(on: readonly Place[], more: Step, name?: string): Place[] { return on.map((p) => ({ ...this.flags(p), root: p.root, type: p.type, steps: [...p.steps, more], ...(p.name && name !== undefined ? { name: { ...p.name, path: [...p.name.path, name] } } : {}) })); }

  /** The places a record an expression names may be in, none where that cannot be told. What a call makes, or the script writes out there, is a place of its own. */
  private places(e: TS.Expression, inside = this.inside, depth = 0): Place[] {
    const { ts, checker } = this, x = this.unwrap(e), type = this.typeOf(x), own = (root: TS.Node): Place[] => [{ root, type, steps: [] }];
    if (depth > 12) return [];
    if (ts.isIdentifier(x)) { const d = ts.isShorthandPropertyAssignment(x.parent) ? checker.getShorthandAssignmentValueSymbol(x.parent)?.valueDeclaration : declarationOf(ts, checker, x); return d ? this.declaredAs(d, type, inside, depth).map((p) => ({ ...p, name: { of: d, time: this.times.get(d) ?? 0, path: [] }, ...((this.since.get(d) ?? this.moves) < this.moves && p.steps.some((y) => y.key === undefined) ? { before: Math.min(p.before ?? Infinity, this.since.get(d)!) } : {}) })) : []; }
    if (x.kind === ts.SyntaxKind.ThisKeyword) {
      for (let i = inside; i; i = i.up) {
        if (ts.isArrowFunction(i.fn)) continue;
        if (ts.isNewExpression(i.call)) return own(i.call);
        const callee = ts.isCallExpression(i.call) ? this.unwrap(i.call.expression) : undefined;
        return callee && ts.isPropertyAccessExpression(callee) ? this.places(callee.expression, i.up, depth + 1) : [];
      }
      return [{ root: undefined, type, steps: [] }];
    }
    const f = fieldAt(ts, checker, x);
    if (f?.symbol?.declarations?.some((d) => ts.isGetAccessor(d))) return [];
    if (f) return this.step(this.places(f.on, inside, depth + 1), { key: f.key, type }, `.${f.key}`).slice(0, MANY);
    if (ts.isElementAccessExpression(x)) { const cell = this.cell(x.argumentExpression, inside, x.expression); return this.step(this.places(x.expression, inside, depth + 1), { type, waits: this.waits, ...cell }, cell.at === undefined ? undefined : `[${cell.at}]`); }
    if (ts.isConditionalExpression(x)) return [...this.places(x.whenTrue, inside, depth + 1), ...this.places(x.whenFalse, inside, depth + 1)].slice(0, MANY);
    if (ts.isCallExpression(x)) {
      const fn = this.moved.runs(x), callee = this.unwrap(x.expression);
      if (fn) { const at: Inside = { fn, call: x, up: inside }; return this.returned(fn).flatMap((r) => this.places(r, at, depth + 1)).slice(0, MANY); }
      if (ts.isPropertyAccessExpression(callee) && ["at", "find", "findLast"].includes(callee.name.text)) return this.step(this.places(callee.expression, inside, depth + 1), { type, waits: this.waits, ...(callee.name.text === "at" && x.arguments[0] && !this.crossed ? this.cell(x.arguments[0], inside, callee.expression) : {}) });
    }
    return own(x);
  }

  private readonly lets = new Map<TS.VariableDeclaration, boolean>();
  /** Whether a variable is given another value somewhere. */
  private again(d: TS.VariableDeclaration): boolean { let is = this.lets.get(d); if (is === undefined) this.lets.set(d, is = !(d.parent.flags & this.ts.NodeFlags.Const) && this.moved.givenAgain(d)); return is; }

  /** What is known of a place in a list, there or where a function is handed it. */
  private cell(e: TS.Expression, inside: Inside | undefined, list: TS.Expression): Cell {
    const { ts } = this, x = this.unwrap(e), d = ts.isIdentifier(x) ? declarationOf(ts, this.checker, x) : undefined;
    if (ts.isNumericLiteral(x)) return { at: x.text };
    if ((x.getText() === "-1" && ts.isCallExpression(e.parent)) || x.getText().replace(/\s/g, "") === `${list.getText()}.length-1`.replace(/\s/g, "")) return { same: LAST };
    if (!d) return {};
    if (ts.isParameter(d)) {
      let at = inside;
      while (at && at.fn !== d.parent) at = at.up;
      const given = at && ts.isCallExpression(at.call) && this.moved.runs(at.call) === at.fn ? at.call.arguments[at.fn.parameters.indexOf(d)] : undefined;
      const cell = given && !ts.isSpreadElement(given) ? this.cell(given, at!.up, list) : {};
      return cell.same === LAST ? {} : cell;
    }
    if (!ts.isVariableDeclaration(d) || this.beyond || this.crossed) return {};
    const turn = this.counts(d) ? this.turns.get(d.parent.parent) : undefined;
    if (turn) return { turn, same: `${this.id(d)}:${turn.pass}:${turn.turn}` };
    return this.again(d) ? {} : { same: `${this.id(d)}#${this.times.get(d) ?? 0}` };
  }
  private readonly counters = new Map<TS.VariableDeclaration, boolean>();
  /** `for (let i = 0; i < n; i++)`, and `i` is given nothing in between: another number each turn. */
  private counts(d: TS.VariableDeclaration): boolean {
    const { ts } = this, loop = d.parent.parent, had = this.counters.get(d);
    if (had !== undefined) return had;
    const step = ts.isForStatement(loop) && loop.initializer === d.parent ? loop.incrementor : undefined, names = (e: TS.Node): boolean => ts.isIdentifier(e) && declarationOf(ts, this.checker, e) === d;
    let is = !!step && (((ts.isPostfixUnaryExpression(step) || ts.isPrefixUnaryExpression(step)) && names(step.operand))
      || (ts.isBinaryExpression(step) && names(step.left) && [ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken].includes(step.operatorToken.kind) && ts.isNumericLiteral(step.right) && Number(step.right.text) !== 0));
    const look = (n: TS.Node): void => { this.moved.targets(n, (x) => { if (names(x)) is = false; }); ts.forEachChild(n, look); };
    if (is) { const { statement, condition } = loop as TS.ForStatement; look(statement); if (condition) look(condition); }
    this.counters.set(d, is);
    return is;
  }
  private turnOf(loop: TS.Node): Cell { const turn = this.beyond || this.crossed ? undefined : this.turns.get(loop); return turn ? { turn } : {}; }

  private returned(fn: Fn): TS.Expression[] {
    const { ts } = this, out: TS.Expression[] = [];
    if (!ts.isBlock(fn.body!)) return [fn.body as TS.Expression];
    const look = (n: TS.Node): void => { if (ts.isReturnStatement(n)) { if (n.expression) out.push(n.expression); } else if (!ts.isFunctionLike(n)) ts.forEachChild(n, look); };
    look(fn.body!);
    return out;
  }

  private declaredAs(d: TS.Node, type: TS.Type, inside: Inside | undefined, depth: number): Place[] {
    const { ts } = this, own: Place[] = [{ root: d, type, steps: [] }];
    if (ts.isParameter(d)) {
      let at = inside;
      while (at && at.fn !== d.parent) at = at.up;
      const i = (d.parent as Fn).parameters.indexOf(d);
      if (!at || !(ts.isCallExpression(at.call) || ts.isNewExpression(at.call))) return own;
      // (`fs.forEach((f) => …)`: one of the rows.)
      const callee = ts.isCallExpression(at.call) ? this.unwrap(at.call.expression) : undefined, over = callee && ts.isPropertyAccessExpression(callee) && !this.moved.runs(at.call as TS.CallExpression) && this.isList(this.typeOf(callee.expression)) ? callee.expression : undefined;
      if (over) return i ? own : this.step(this.places(over, at.up, depth + 1), { type, waits: this.waits, ...(EACH.has((callee as TS.PropertyAccessExpression).name.text) ? this.turnOf(at.call) : {}) });
      if (ts.isCallExpression(at.call) && this.moved.runs(at.call) !== at.fn) return own;
      const arg = at.call.arguments?.[i] ?? d.initializer;
      return arg && !ts.isSpreadElement(arg) ? this.places(arg, at.up, depth + 1) : own;
    }
    if (ts.isBindingElement(d)) {
      const from = d.parent.parent, k = d.propertyName ?? d.name;
      if (!ts.isObjectBindingPattern(d.parent) || d.dotDotDotToken || !ts.isIdentifier(k)) return own;
      const on = ts.isVariableDeclaration(from) && from.initializer ? this.places(from.initializer, inside, depth + 1) : ts.isVariableDeclaration(from) ? [] : this.declaredAs(from, this.typeOf(d.parent), inside, depth + 1);
      return this.step(on, { key: k.text, type });
    }
    if (!ts.isVariableDeclaration(d)) return own;
    if (ts.isForOfStatement(d.parent.parent)) return this.step(this.places(d.parent.parent.expression, inside, depth + 1), { type, waits: this.waits, ...this.turnOf(d.parent.parent) });
    if (!d.initializer || this.again(d)) return own;
    const made = this.unwrap(d.initializer);
    return ts.isObjectLiteralExpression(made) || ts.isArrayLiteralExpression(made) ? own : this.places(made, inside, depth + 1);
  }

  /** Whether two places may be one record. Two of which no more is known than their types are not taken to be. */
  private may(a: Place, b: Place): boolean {
    if (this.named(a, b)) return true;
    // (A name from before the row was moved: by where it was then, if it was there still, or already, when the name was given.)
    for (const [x, y] of [[a, b], [b, a]]) if (x.was && y.before !== undefined) return y.before < (x.was.gone ?? Infinity) && this.meet(x.was.place, y, false, y.before >= x.was.from && y.before < x.was.to);
    return this.meet(a, b, true, true);
  }
  /** `turns`: two rows of a list at two turns are two; `cells`: and so are two at two places that are written out. */
  private meet(a: Place, b: Place, turns: boolean, cells: boolean): boolean {
    let i = a.steps.length - 1, j = b.steps.length - 1;
    for (let own = true; i >= 0 && j >= 0; i--, j--) {
      const x = a.steps[i], y = b.steps[j];
      // (The rows of two turns; and what is in them, where nothing else is ever put there.)
      if (turns && own && x.key === undefined && y.key === undefined && this.otherTurn(a, i, b, j)) return false;
      if (x.key === undefined || this.asIs().fields.has(x.key)) own = false;
      if (x.key !== y.key || (cells && x.at !== undefined && y.at !== undefined && x.at !== y.at)) return false;
    }
    if (i < 0 && j < 0) return a.root === b.root || ((!a.root || !b.root) && this.like(a.type, b.type));
    // (`this` of a method nobody is seen to call: any instance of its class.)
    return i < 0 ? !a.root && this.like(a.type, b.steps[j].type) : !b.root && this.like(b.type, a.steps[i].type);
  }
  private named(a: Place, b: Place): boolean { return !!a.name && !!b.name && a.name.of === b.name.of && a.name.time === b.name.time && a.name.path.join() === b.name.path.join(); }
  /** Whether two cells are of one list, on one way through it that nothing moved, at two turns: two rows, in a list that has no record twice. */
  private otherTurn(a: Place, i: number, b: Place, j: number): boolean {
    const x = a.steps[i].turn, y = b.steps[j].turn;
    if (!x || !y || x.of !== y.of || x.pass !== y.pass || x.turn === y.turn || x.moves !== y.moves) return false;
    if (this.ts.isForStatement(x.of) && !(i === j && a.root && a.root === b.root && a.steps.slice(0, i).every((s, k) => { const t = b.steps[k]; return s.key === t.key && s.at === t.at && ((s.key ?? s.at) !== undefined || (!!s.turn && s.turn === t.turn)); }))) return false;
    return !this.asIs().rows.some((t) => this.like(t, a.steps[i].type));
  }

  private asPut: { rows: TS.Type[]; fields: Set<string> } | undefined;
  /** Records the script puts somewhere as they are, and not made there and then: the types of those put in a list, and the fields that are given one. */
  private asIs(): { rows: readonly TS.Type[]; fields: ReadonlySet<string> } {
    if (this.asPut) return this.asPut;
    const { ts } = this, rows: TS.Type[] = [], fields = new Set<string>(), been = new Map<Fn, boolean>();
    const held = (t: TS.Type): boolean => (t.isUnion() ? t.types : [t]).some((y) => !!(y.flags & (ts.TypeFlags.Object | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)));
    const gives = (fn: Fn): boolean => { if (!been.has(fn)) { been.set(fn, false); been.set(fn, this.returned(fn).every(made)); } return been.get(fn)!; };
    const made = (e: TS.Expression): boolean => {
      const x = this.unwrap(e);
      if (!held(this.typeOf(x)) || ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x) || ts.isNewExpression(x)) return true;
      if (ts.isConditionalExpression(x)) return made(x.whenTrue) && made(x.whenFalse);
      const fn = ts.isCallExpression(x) ? this.moved.runs(x) : undefined;
      return !!fn?.body && gives(fn);
    };
    const row = (e: TS.Node, list = false): void => { const t = this.typeOf(e), of = list ? this.checker.getIndexTypeOfType(t, ts.IndexKind.Number) : t; rows.push(of ?? t); };
    const look = (n: TS.Node): void => {
      if ((ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n)) && n.initializer) { if (!made(n.initializer)) fields.add(n.name.getText()); }
      else if (ts.isShorthandPropertyAssignment(n)) { if (held(this.typeOf(n.name))) fields.add(n.name.text); }
      else if (ts.isSpreadAssignment(n) || ts.isBindingElement(n)) { if (ts.isSpreadAssignment(n) || n.dotDotDotToken) this.checker.getTypeAtLocation(ts.isSpreadAssignment(n) ? n.expression : n).getProperties().forEach((p) => { if (held(this.checker.getTypeOfSymbol(p))) fields.add(p.name); }); }
      else if (ts.isParameter(n) && ts.isParameterPropertyDeclaration(n, n.parent)) { if (held(this.typeOf(n))) fields.add(n.name.getText()); }
      else if (ts.isArrayLiteralExpression(n)) { const on = n.elements.filter((x) => ts.isSpreadElement(x)); n.elements.forEach((x) => { if (ts.isSpreadElement(x)) { if (on.length > 1) row(x.expression, true); } else if (!ts.isOmittedExpression(x) && !made(x)) row(x); }); }
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) { if (!made(n.right)) this.moved.targets(n, (x) => { const f = fieldAt(ts, this.checker, x); if (f) fields.add(f.key); else if (!ts.isIdentifier(x)) row(x); }); }
      else if (ts.isCallExpression(n) && !this.moved.runs(n)) {
        const callee = this.unwrap(n.expression), name = ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
        if (["push", "unshift", "splice", "fill", "set", "add", "with", "toSpliced"].includes(name)) n.arguments.forEach((x) => { if (ts.isSpreadElement(x)) row(x.expression, true); else if (!made(x) || name === "fill") row(x); });
        else if (this.isList(this.typeOf(n)) && !["filter", "slice", "sort", "reverse", "toSorted", "toReversed"].includes(name)) {
          const by = n.arguments.map((x) => this.unwrap(x)).filter((x): x is TS.ArrowFunction | TS.FunctionExpression => ts.isArrowFunction(x) || ts.isFunctionExpression(x));
          if (!["map", "flatMap", "from"].includes(name) || by.length !== 1 || !this.returned(by[0]).every(made)) row(n, true);
        }
      }
      ts.forEachChild(n, look);
    };
    this.files.forEach((f) => { if (!f.isDeclarationFile) look(f); });
    return this.asPut = { rows, fields };
  }
  /** Whether they surely are. */
  private is(a: Place, b: Place): boolean {
    if (this.named(a, b)) return true;
    return !!a.root && a.root === b.root && a.steps.length === b.steps.length && a.steps.every((x, i) => x.key === b.steps[i].key && x.at === b.steps[i].at && (x.key ?? x.at) !== undefined);
  }
  private upTo(p: Place, k: number): Place { const less = p.steps.length - k; return less ? { ...this.flags(p, less), root: p.root, type: p.type, steps: p.steps.slice(0, k), ...(p.name && p.name.path.length >= less ? { name: { ...p.name, path: p.name.path.slice(0, -less) } } : {}) } : p; }
  /** The record `p` is, or is in, that is one of `those`: which step leads on from it, if any. */
  private in(p: Place, those: readonly Place[]): { field: string } | undefined {
    for (let k = p.steps.length; k >= 0; k--) { const it = this.upTo(p, k); if (those.some((q) => this.may(it, q))) return { field: p.steps[k] ? p.steps[k].key ?? "*" : "*" }; }
    return undefined;
  }

  /* ── What is done to one ── */

  /** `const c = t.cur`: a name for what is there now. What was said of the name before, a turn of a loop ago, is not of this one. */
  private declared(d: TS.VariableDeclaration, s: State): State {
    const { ts } = this, out = new Map(s), names = ts.isIdentifier(d.name) ? [d.name] : ts.isObjectBindingPattern(d.name) ? d.name.elements.flatMap((b) => (ts.isIdentifier(b.name) ? [b.name] : [])) : [];
    for (const name of names) {
      const of = name.parent;
      this.times.set(of, (this.times.get(of) ?? 0) + 1);
      this.since.set(of, this.moves);
      for (const k of s.keys()) if (textOf(k).startsWith(`${this.id(of)} `)) out.delete(k);
      this.anew(out, (root, made) => root === of || (!made && !!d.initializer && root === this.unwrap(d.initializer) && !this.takes(root)));
      if (!d.initializer || this.again(d) || !this.record(name) || ts.isForOfStatement(d.parent.parent)) continue;
      const from = this.unwrap(d.initializer), places = ts.isConditionalExpression(from) ? [] : this.declaredAs(of, this.typeOf(name), this.inside, 0);
      if (this.standsIn(places) && !this.ofScript(places[0])) { this.names.set(of, { places, field: of === d ? this.called(from) : `${from.getText()}.${((of as TS.BindingElement).propertyName ?? name).getText()}` }); out.set(by(`${this.id(of)} `), { node: of, via: of, how: "name" }); }
    }
    return out;
  }
  /** `q.shift()`: the row that was in the list, and not one made there. */
  private takes(n: TS.Node): boolean { const { ts } = this, on = ts.isCallExpression(n) ? this.unwrap(n.expression) : undefined; return !!on && ts.isPropertyAccessExpression(on) && !this.crossed && ["shift", "pop", "splice"].includes(on.name.text) && !this.moved.runs(n as TS.CallExpression); }
  /** A variable, or an instance, is made there: what was said of the one before it, a turn of a loop ago, is not of this one. */
  private anew(out: Map<TS.Node, Move>, is: (root: TS.Node | undefined, made: boolean) => boolean): void {
    for (const [id, x] of this.shared) if ([...x.to, ...x.from].some((p) => is(p.root, x.made))) for (const k of [...out.keys()]) if (textOf(k) === id || textOf(k).startsWith(`${id}|`)) out.delete(k);
  }

  /** What the message calls the place a name is for: that of the first name it goes by. */
  private called(e: TS.Expression): string { const x = this.unwrap(e), d = this.ts.isIdentifier(x) ? declarationOf(this.ts, this.checker, x) : undefined; return (d && this.names.get(d)?.field) ?? x.getText(); }
  private standsIn(places: readonly Place[]): boolean { return places.some((p) => p.steps.some((x) => x.key !== undefined)) && places.length === 1; }

  private readonly ids = new Map<TS.Node, number>();
  private id(n: TS.Node): number { let i = this.ids.get(n); if (i === undefined) this.ids.set(n, i = this.ids.size); return i; }

  /** What a function is handed goes by its parameter's name there. */
  private handed(fn: Fn, call: TS.Node, s: State): State {
    for (const p of fn.parameters) { this.times.set(p, (this.times.get(p) ?? 0) + 1); this.since.set(p, this.moves); }
    const { ts } = this, out = new Map(s);
    if (ts.isNewExpression(call)) { this.anew(out, (root) => root === call); return out; }
    if (!ts.isCallExpression(call) || this.moved.runs(call) !== fn) return s;
    fn.parameters.forEach((p, i) => {
      const arg = call.arguments[i];
      for (const k of s.keys()) if (textOf(k).startsWith(`${this.id(p)} `)) out.delete(k);
      if (!arg || !ts.isIdentifier(p.name) || !this.record(p.name) || ts.isSpreadElement(arg)) return;
      const places = this.places(arg, this.inside!.up);
      if (this.standsIn(places) && !this.ofScript(places[0])) { this.names.set(p, { places, field: this.called(arg) }); out.set(by(`${this.id(p)} `), { node: p, via: p, how: "name" }); }
    });
    return out;
  }

  /** A name, or `this`, where it is used: what it leads to is read, unless it is only written there. */
  private read(n: TS.Node, s: State): void {
    const { ts } = this, up = n.parent;
    if (!s.size || (ts.isPropertyAccessExpression(up) && up.name === n) || (ts.isPropertyAssignment(up) && up.name === n) || ts.isBindingElement(up)) return;
    let whole = n as TS.Expression;
    for (let on = whole.parent; ; on = whole.parent) {
      if (((ts.isPropertyAccessExpression(on) || ts.isElementAccessExpression(on)) && on.expression === whole && !(ts.isCallExpression(on.parent) && on.parent.expression === on)) || ts.isParenthesizedExpression(on) || ts.isNonNullExpression(on) || ts.isAsExpression(on)) whole = on as TS.Expression;
      else break;
    }
    const d = ts.isIdentifier(n) ? declarationOf(ts, this.checker, n) : undefined, known = d && this.names.get(d);
    if (known && s.has(by(`${this.id(d)} `)) && !this.said.has(d)) {
      const given = [...s].filter(([k]) => textOf(k).startsWith(`${this.id(d)} given`)).map(([, m]) => m.node);
      if (given.length && !this.stays(n as TS.Identifier, d, given, s)) { this.said.add(d); this.renewed.push({ name: (n as TS.Identifier).text, field: known.field, given: given[0], use: n }); }
    }
    const to = whole.parent;
    if (ts.isBinaryExpression(to) && to.left === whole && to.operatorToken.kind === ts.SyntaxKind.EqualsToken) return;
    // (Another name of the same one, or handed on: what is done with it there is seen there.)
    if (ts.isVariableDeclaration(to) || ts.isReturnStatement(to) || ts.isArrowFunction(to) || (ts.isForOfStatement(to) && to.expression === whole) || (ts.isCallExpression(to) && to.expression !== whole && this.moved.runs(to)) || (ts.isNewExpression(to) && to.expression !== whole)) { if (!this.plain(whole)) return; }
    if (ts.isCallExpression(to.parent) && ts.isPropertyAccessExpression(to) && to.expression === whole && this.moved.runs(to.parent)) return;
    for (const p of this.places(whole)) this.asked(p, n, s);
  }
  private plain(e: TS.Expression): boolean { const t = this.typeOf(e); return !(t.flags & this.ts.TypeFlags.Object); }

  /** A place is read: one of a record that was changed since by the other of two names. */
  private asked(p: Place, n: TS.Node, s: State): void {
    for (const [k, m] of s) {
      const [id, side, field] = textOf(k).split("|"), x = side ? this.shared.get(id) : undefined;
      if (!x || this.said.has(x.at)) continue;
      const at = this.in(p, side === "to" ? x.from : x.to);
      if (!at || (at.field !== field && at.field !== "*" && field !== "*")) continue;
      // (By the same words as it was changed: `gs[0].pos.x = 4; print(gs[0].pos.x)`.)
      if (this.in(p, side === "to" ? x.to : x.from) && this.put.get(m.node)?.every((q) => { const on = this.upTo(q, Math.max(0, q.steps.length - 1)); return this.is(on, p) || p.steps.some((_, j) => this.is(on, this.upTo(p, j))); })) continue;
      this.said.add(x.at);
      this.apart.push({ at: x.at, write: m.node, read: n });
    }
  }

  /** `p.y`, where whatever the field was given since has the same there: `m.pos = { x: p.x + 1, y: p.y }`, and its `y` was given nothing by itself. */
  private stays(n: TS.Identifier, d: TS.Node, given: readonly TS.Node[], s: State): boolean {
    const { ts, checker } = this, up = n.parent, f = ts.isPropertyAccessExpression(up) && up.expression === n ? fieldAt(ts, checker, up) : undefined, type = this.record(n);
    if (!f || !type || !this.plain(up as TS.Expression) || !this.names.get(d) || s.has(by(`${this.id(d)} put ${f.key}`)) || s.has(by(`${this.id(d)} put *`))) return false;
    const same = (e: TS.Expression): boolean => { const x = this.unwrap(e), g = fieldAt(ts, checker, x), on = g?.key === f.key ? this.unwrap(g.on) : undefined; return !!on && ((ts.isIdentifier(on) && declarationOf(ts, checker, on) === d) || on.getText() === this.names.get(d)!.field); };
    for (const g of given) {
      const made = ts.isBinaryExpression(g) ? this.unwrap(g.right) : undefined, p = made && ts.isObjectLiteralExpression(made) && !made.properties.some((y) => ts.isSpreadAssignment(y)) ? made.properties.find((y) => y.name?.getText() === f.key) : undefined;
      if (!p || !ts.isPropertyAssignment(p) || !same(p.initializer)) return false;
    }
    return true;
  }

  private after(n: TS.Node, s: State): State {
    const { ts } = this;
    if (ts.isAwaitExpression(n)) { if (!this.crossed && this.moved.goesOn().length) { this.waits++; this.moves++; } return this.beside(s); }
    if (ts.isCallExpression(n)) {
      const callee = this.unwrap(n.expression);
      if (ts.isPropertyAccessExpression(callee) && MOVES.has(callee.name.text) && !this.crossed) this.moves++;
      if (s.size && ts.isPropertyAccessExpression(callee) && (MOVES.has(callee.name.text) || CHANGES.has(callee.name.text)) && !this.moved.runs(n)) { const on = this.places(callee.expression); for (const p of on) s = this.changed(p, n, s); s = this.moveRows(n, callee.expression, on, this.cellAfter(n, callee), s); }
      return s;
    }
    this.moved.targets(n, (x) => {
      if (!this.crossed && this.isList(this.typeOf(x))) { this.moves++; s = this.moveRows(n, x, this.places(x), (c) => ({ at: c.at, unsure: true }), s); }
      const whole = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && !!this.record(x);
      for (const p of this.places(x)) s = whole ? this.given(p, x, n, s) : this.changed(p, n, s);
    });
    return s;
  }

  /** Where a cell is once a list was moved by `n`: gone, and which of those the call gave; or what is left to say of it. */
  private cellAfter(n: TS.CallExpression, callee: TS.PropertyAccessExpression): (c: Step) => { gone: number } | Cell & { unsure?: boolean } {
    const { ts } = this, how = callee.name.text, [first, second] = n.arguments, from = first ? this.cell(first, this.inside, callee.expression) : {}, numbers = from.at !== undefined && /^\d+$/.test(from.at) ? Number(from.at) : undefined, spread = n.arguments.some((x) => ts.isSpreadElement(x));
    const count = second && ts.isNumericLiteral(second) ? Number(second.text) : undefined, more = (k: number): Cell => ({ at: String(k) });
    return (c) => {
      const at = c.at !== undefined && /^\d+$/.test(c.at) ? Number(c.at) : undefined;
      if (how === "push") return { at: c.at, turn: c.turn, ...(c.same === LAST ? {} : { same: c.same }) };
      if (how === "pop") return c.same === LAST ? { gone: 0 } : { at: c.at };
      if (how === "shift") return at === 0 ? { gone: 0 } : at !== undefined ? more(at - 1) : {};
      if (how === "unshift" && !spread) return at !== undefined ? more(at + n.arguments.length) : {};
      if (how === "splice" && !spread && count !== undefined) {
        if (c.same !== undefined && c.same === from.same && count > 0) return { gone: 0 };
        if (numbers === undefined || at === undefined) return {};
        return at < numbers ? more(at) : at < numbers + count ? { gone: at - numbers } : more(at - count + n.arguments.length - 2);
      }
      return {};
    };
  }
  /** The rows of a list are moved by `n`, or it is given others: where the two places of a record are from then on. A row taken out is what the call gave. */
  private moveRows(n: TS.Node, of: TS.Expression, on: readonly Place[], cell: (c: Step) => { gone: number } | Cell & { unsure?: boolean }, s: State): State {
    const { ts } = this, el = this.isList(this.typeOf(of)) ? this.checker.getIndexTypeOfType(this.typeOf(of), ts.IndexKind.Number) : undefined;
    if (!el || this.crossed || ![...this.shared.keys()].some((id) => s.has(by(id)))) return s;
    let up = n.parent;
    while (ts.isNonNullExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up)) up = up.parent;
    // (`q.push(q.shift()!)`: it may be in a list again. Where nothing is done with it, what is said stays as it was: it may have been there twice.)
    const drop = ts.isExpressionStatement(up), followed = (drop || (ts.isVariableDeclaration(up) && ts.isIdentifier(up.name) && !this.again(up))) && !this.asIs().rows.some((t) => this.like(t, el)), out = new Map(s);
    const move = (p: Place, said: number): Place => {
      for (let k = p.steps.length - 1; k >= 0; k--) {
        const c = p.steps[k], list = this.upTo(p, k);
        if (c.key !== undefined || !this.like(c.type, el)) continue;
        const sure = on.length === 1 && this.is(list, on[0]) && !(list.root && ts.isVariableDeclaration(list.root) && this.again(list.root));
        // (A list that is reached by a name of which no more is known may be this one.)
        if (!sure && !on.some((q) => this.may(list, q) || [q, list].some((x) => !x.root || (!x.steps.length && ts.isVariableDeclaration(x.root) && this.again(x.root))))) continue;
        const now = sure && c.waits === this.waits ? cell(c) : {}, to = "gone" in now && !followed ? (drop ? { at: c.at, unsure: true } : {}) : now, rest = p.steps.slice(k + 1), name = p.name && !p.name.path.some((x) => x.startsWith("[")) ? { name: p.name } : {};
        const was = p.was ?? { place: { root: p.root, type: p.type, steps: p.steps }, fields: rest.length, from: said, to: this.moves };
        if ("gone" in to) return { was: { ...was, gone: this.moves }, root: n, type: this.typeOf(n), steps: [...(this.isList(this.typeOf(n)) ? [{ type: c.type, at: String(to.gone), waits: this.waits }] : []), ...rest], ...name };
        const { unsure, ...is } = to;
        return { was, root: p.root, type: p.type, steps: [...p.steps.slice(0, k), { type: c.type, waits: unsure ? -1 : this.waits, ...is }, ...rest], ...name };
      }
      return p;
    };
    const live = [...this.shared].filter(([id]) => s.has(by(id)));
    // (What the call gave the time before, a turn of a loop ago, is another.)
    if (this.takes(n)) this.anew(out, (root) => root === n);
    for (const [id, x] of live) if (out.has(by(id))) {
      const to = x.to.map((p) => move(p, x.moves)), from = x.from.map((p) => move(p, x.moves));
      if (to.every((p, i) => p === x.to[i]) && from.every((p, i) => p === x.from[i])) continue;
      const now = this.idOf(x.at, [...to, ...from]);
      if (!this.shared.has(now)) this.shared.set(now, { ...x, to, from });
      for (const [k, m] of s) if (out.has(k) && (textOf(k) === id || textOf(k).startsWith(`${id}|`))) { if (now !== id) out.delete(k); out.set(by(now + textOf(k).slice(id.length)), m); }
    }
    return out;
  }
  /** What one is known by; `turns` false: whichever turn that is of. */
  private idOf(at: TS.Node, all: readonly Place[], turns = true): string {
    const cell = (y: Step): string => !turns ? `[${y.at ?? ""}]` : `[${y.at ?? ""}${y.same ? `=${y.same}` : ""}${y.turn ? `~${y.turn.pass}:${y.turn.turn}:${y.turn.moves}` : ""}${y.waits ? `w${y.waits}` : ""}]`;
    return `${this.id(at)}:${all.map((q) => `${q.root ? this.id(q.root) : "?"}${q.steps.map((y) => (y.key === undefined ? cell(y) : `.${y.key}`)).join("")}${q.was ? `!${q.was.from}-${q.was.to}-${q.was.gone ?? ""}${q.was.place.steps.map((y) => (y.key === undefined ? cell(y) : `.${y.key}`)).join("")}` : ""}/${q.name ? `${this.id(q.name.of)}.${q.name.time}${q.name.path.join("")}` : ""}`).join()}`;
  }

  /** A field of a record is given something: of one that is in two places, by which of the two. */
  private changed(p: Place, n: TS.Node, s: State): State {
    let out: Map<TS.Node, Move> | undefined;
    for (const [id, x] of this.shared) if (s.has(by(id))) for (const side of ["to", "from"] as const) {
      const at = this.in(p, x[side]);
      // (All of it is given another: seen in `given`.)
      if (at && p.steps.length && !x[side].some((q) => this.may(p, q))) this.put.set(n, [...(this.put.get(n) ?? []).filter((q) => !this.is(q, p)), p]), (out ??= new Map(s)).set(by(`${id}|${side}|${at.field}|${this.id(n)}`), { node: n, via: n, how: "" });
    }
    // (And of one that took the place of the one a name is for.)
    for (const [d, { places }] of this.names) if ([...s.keys()].some((k) => textOf(k).startsWith(`${this.id(d)} given`))) {
      const at = this.in(p, places);
      if (at && !places.some((q) => this.may(p, q))) (out ??= new Map(s)).set(by(`${this.id(d)} put ${at.field}`), { node: n, via: n, how: "" });
    }
    return out ?? s;
  }

  /** Whether a record is one of the script's own, which JavaScript changes as the script is built. */
  private ofScript(p: Place): boolean {
    const { ts } = this;
    let d = p.root;
    while (d && !ts.isVariableDeclaration(d) && ts.isExpression(d)) d = d.parent;
    return !!d && ts.isVariableDeclaration(d) && this.known(d);
  }

  /** Whether something is done as the instance `made` is. */
  private within(made: TS.Node): boolean { for (let i = this.inside; i; i = i.up) if (i.call === made) return true; return false; }

  /** A record is given whole. */
  private given(p: Place, x: TS.Expression, n: TS.BinaryExpression, s: State): State {
    const { ts } = this, right = this.unwrap(n.right), simple = this.unwrap(n.left) === x, from = simple ? this.places(right) : [], out = new Map(this.changed(p, n, s));
    // (`t.cur = c`, the same one put back.)
    if (from.length === 1 && this.is(from[0], p)) return s;
    const put = p.steps.at(-1)?.key !== undefined || (!p.steps.length && !!p.root && ts.isVariableDeclaration(p.root));
    if (put) for (const [d, { places }] of this.names) if (out.has(by(`${this.id(d)} `)) && places.some((q) => q.steps.some((_, k) => this.may(this.upTo(q, k), p) && q.steps.slice(k).some((y) => y.key !== undefined)) || this.may(q, p))) out.set(by(`${this.id(d)} given ${this.id(n)}`), { node: n, via: n, how: "given" });
    for (const [id, { to, from }] of this.shared) {
      const all = (those: readonly Place[]): boolean => those.length === 1 && those[0].steps.some((_, k) => this.is(this.upTo(those[0], k), p)) || (those.length === 1 && this.is(those[0], p));
      for (const [side, those] of [["from", to], ["to", from]] as const) if (all(those)) { out.delete(by(id)); for (const k of [...out.keys()]) if (textOf(k).startsWith(`${id}|${side}|`)) out.delete(k); }
    }
    const type = this.record(x), known = from.filter((q) => q.steps.length || (q.root && (ts.isVariableDeclaration(q.root) || ts.isParameter(q.root) || (q.root !== right && this.takes(q.root)))));
    if (known.length && !(this.ofScript(p) && known.every((q) => this.ofScript(q))) && fieldAt(ts, this.checker, x) && type && !type.isClass()) {
      // (What was given the same one before, or gave it, has it too: `for (const f of fs) f.p = START;`.)
      const live = [...this.shared].filter(([id]) => out.has(by(id))).map(([, x]) => x), also = known.length === 1 ? live.flatMap(({ to, from }) => [[to, from], [from, to]].filter(([a]) => a.length === 1 && this.is(a[0], known[0])).map(([, b]) => b)).filter((b) => !b.some((q) => this.is(q, p))) : [];
      for (const given of [known, ...also.slice(0, MANY)]) {
        const id = this.idOf(n, [p, ...given]);
        if (!this.shared.has(id)) this.shared.set(id, { at: n, to: [p], from: given, moves: this.moves, made: !!p.root && ts.isNewExpression(p.root) && this.within(p.root) });
        // (Each row of a list is given it again, walk after walk: none of those is behind.)
        const same = this.idOf(n, [p, ...given], false);
        for (const [had, x] of this.shared) if (x.at === n && (had === id || this.idOf(n, [...x.to, ...x.from], false) === same)) for (const k of [...out.keys()]) if (textOf(k).startsWith(`${had}|`)) out.delete(k);
        out.set(by(id), { node: n, via: n, how: "" });
      }
      this.parts(p, known, s, out);
    }
    return out;
  }

  /** `f.last = f.pos; g.weak = f`: what two fields share is in the field the row is given to as well, a copy more: `g.weak.pos` is `g.weak.last`, and `f.last`. */
  private parts(p: Place, rows: readonly Place[], s: State, out: Map<TS.Node, Move>): void {
    const inRow = (q: Place): Place | undefined => {
      for (let k = q.steps.length - 1; k >= 0; k--) { const it = this.upTo(q, k); if (rows.some((row) => this.may(it, row))) return q.steps.slice(k).reduce<Place>((on, x) => this.step([on], x, x.key === undefined ? undefined : `.${x.key}`)[0], p); }
      return undefined;
    };
    let left = PARTS;
    for (const [had, x] of [...this.shared]) {
      if (!s.has(by(had))) continue;
      const [to, from] = [x.to, x.from].map((those) => those.map(inRow).filter((q): q is Place => !!q && q.steps.length <= DEEP));
      for (const [a, b] of [[to, x.from], [x.to, from], [to, from]] as const) {
        if (!a.length || !b.length || (a === x.to && b === x.from) || --left < 0) continue;
        const id = this.idOf(x.at, [...a, ...b]);
        if (!this.shared.has(id)) this.shared.set(id, { ...x, to: a, from: b, moves: this.moves });
        for (const [k, m] of s) if (textOf(k) === had || textOf(k).startsWith(`${had}|`)) out.set(by(id + textOf(k).slice(had.length)), m);
      }
    }
  }

  /** While a program waits, and once it is done: what goes on beside it may be done then. */
  private beside(s: State): State {
    if (!s.size) return s;
    const { ts } = this, inside = this.inside;
    if (!this.others) {
      const all: Done[] = this.others = [], seen = new Set<TS.Node>();
      this.inside = undefined;
      this.beyond = true;
      const look = (n: TS.Node): void => {
        this.moved.targets(n, (x) => { const given = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && this.record(x) ? n : undefined; for (const place of this.places(x)) all.push({ place, write: true, node: n, ...(given ? { given } : {}) }); });
        if (ts.isExpression(n) && this.plain(n) && fieldAt(ts, this.checker, n) && !(ts.isBinaryExpression(n.parent) && n.parent.left === n && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)) for (const place of this.places(n)) all.push({ place, write: false, node: n });
        ts.forEachChild(n, look);
      };
      for (const x of this.moved.goesOn()) for (const body of [x, ...this.moved.calls(x).map((f) => f.body!)]) if (!seen.has(body)) { seen.add(body); look(body); }
      this.beyond = false;
    }
    for (const x of this.others) if (x.write) s = x.given ? this.givenBeside(x.place, x.given, s) : this.changed(x.place, x.node, s);
    for (const x of this.others) if (!x.write) this.asked(x.place, x.node, s);
    this.inside = inside;
    return s;
  }
  private givenBeside(p: Place, n: TS.BinaryExpression, s: State): State {
    const out = new Map(s);
    if (p.steps.at(-1)?.key !== undefined) for (const [d, { places }] of this.names) if (out.has(by(`${this.id(d)} `)) && places.some((q) => this.may(q, p))) out.set(by(`${this.id(d)} given ${this.id(n)}`), { node: n, via: n, how: "given" });
    return out;
  }
}
