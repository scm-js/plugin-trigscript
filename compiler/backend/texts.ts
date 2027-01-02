/**
 * Texts known when the map is built, chosen while the game runs (TrigScript 4, the backend: step 8, part 1). A text
 * whatever it is in the game is one of a few the script wrote — a `?:` of texts, a list of them read at a value, a
 * variable only ever given such texts (`VarDecl.text` "id") — is a number in a map of our own: its place in the
 * script's pool of texts, which the map's strings hold one after another from `base` on, sorted as texts compare. So
 * nothing of it is ever copied: a print of it alone is Display Text of the string its number names; two of them
 * compare as their numbers; what a function of one gives — its length, a search in it, a character, a slice — is
 * worked out for each text it can be when the map is built, and looked up. A printed text with such a text in it is
 * printed once for each text it can be, under a test of which it is. A text made while the game runs is part 2's.
 *
 * `knownTexts` rewrites a program's IR so; what it does not take it leaves as it was, for the emitter to refuse.
 */
import { NO_TEXT, wholeText, HEAP_CELLS, CENTRE_TEXT_BYTES, TEXT_FIELD_BYTES, acrossWaits, declarations, eachStart, isOnce as once, isTextExpr, isUnitExpr, programDeclarations, type ArrayDecl, type Call, type FuncDecl, type At, type BoolExpr, type CompareOp, type NumExpr, type Program, type Stmt, type TextExpr, type TextPart, type UnitExpr, type VarDecl } from "../ir";
import { counts } from "../nobody";
import { CENTRE_BYTES, CENTRE_LINE, centreBytes, refusedAt } from "./emit";

/** The most texts one choice may be: past it, part 2's way. */
const MOST_CHOICES = 16;
/** The most times a printed text is printed, once for each text it can be; past it, its choices are written byte by byte. */
const MOST_PRINTS = 4;
/** The most texts of a list read at a value that one looked into is told among by a test of each; past it, by tables. */
const FEW_READ = 4;
/** The most cells a table of what a function of a text gives at each value of a number may have. */
const MOST_CELLS = 512;

/** Texts compared as the simulator compares them: character by character, by their numbers. */
export function compareTexts(a: string, b: string): number {
  if (a === NO_TEXT || b === NO_TEXT) return Number(a !== NO_TEXT) - Number(b !== NO_TEXT);
  const x = [...a], y = [...b];
  for (let i = 0; i < x.length && i < y.length; i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

/**
 * The script's texts that a program chooses between while the game runs, numbered once all are known: sorted as texts
 * compare, so that a number's order is its text's. The constants and the cells of tables that hold a text's number are
 * filled in then.
 */
export class TextPool {
  private readonly refs: { node: { value: number }; text: string }[] = [];
  private readonly tables: { values: number[]; texts: (string | null)[] }[] = [];
  private done: string[] | null = null;
  /** What no text is in this map: a text of its own, before every other, where one of its programs asks for it, else the empty one. */
  readonly none: string;

  constructor(asked = false) { this.none = asked ? NO_TEXT : ""; }

  /** A text's number, as a constant of the IR filled in by `finish`. */
  id(text: string): NumExpr {
    if (this.done) throw new Error("the pool of texts is finished");
    const node = { kind: "const" as const, value: 0, pooled: text };
    this.refs.push({ node, text });
    return node;
  }

  /** Cells holding texts' numbers (a cell of `null` keeps its value), filled in by `finish`. */
  table(values: number[], texts: (string | null)[]): void {
    this.tables.push({ values, texts });
  }

  /** The pool as it is now, to be put back to by what this gives: for what is only tried. */
  mark(): () => void {
    const refs = this.refs.length, tables = this.tables.length;
    return () => { this.refs.length = refs; this.tables.length = tables; };
  }

  get size(): number {
    return new Set([...this.refs.map((r) => r.text), ...this.tables.flatMap((t) => t.texts.filter((x): x is string => x !== null))]).size;
  }

  /** The texts in the order of their numbers, as the map's strings have them. */
  finish(): string[] {
    if (this.done) return this.done.map(wholeText);
    const all = [...new Set([...this.refs.map((r) => r.text), ...this.tables.flatMap((t) => t.texts.filter((x): x is string => x !== null))])].sort(compareTexts);
    const index = new Map(all.map((t, i) => [t, i]));
    for (const r of this.refs) r.node.value = index.get(r.text)!;
    for (const t of this.tables) t.texts.forEach((x, i) => { if (x !== null) t.values[i] = index.get(x)!; });
    return (this.done = all).map(wholeText);
  }
}

/**
 * A text that is one of `texts` in the game: `expr` is its number in the pool. `over`: it is the `index`-th of
 * `results`, a table's, read at a value (what a function of a text known when built gives at a variable). `list`: the
 * same of a list the script has, read at a value.
 */
interface Choice { expr: NumExpr; texts: string[]; over?: { index: NumExpr; results: string[] }; list?: { index: NumExpr; results: string[] } }

const k = (value: number): NumExpr => ({ kind: "const", value });
const chars = (s: string) => [...s];
/** The characters of a text as a made one says them: -1 for none at all. */
const counted = (s: string) => (s === NO_TEXT ? -1 : chars(s).length);

/** A number worked out from the values of the variables it reads, when it is of the few kinds this knows. */
function evaluate(e: NumExpr, env: Map<string, number>): number | undefined {
  switch (e.kind) {
    case "const": return e.fixed || (e as { pooled?: string }).pooled !== undefined ? undefined : e.value;
    case "var": return env.get(e.id);
    case "unary": { const x = evaluate(e.expr, env); return x === undefined ? undefined : -x | 0; }
    case "binary": {
      const a = evaluate(e.left, env), b = evaluate(e.right, env);
      if (a === undefined || b === undefined || e.unsigned) return undefined;
      switch (e.op) {
        case "+": return (a + b) | 0;
        case "-": return (a - b) | 0;
        case "*": return Math.imul(a, b);
        default: return undefined;
      }
    }
    case "intrinsic": {
      if (e.unsigned) return undefined;
      const xs = e.args.map((x) => evaluate(x, env));
      if (xs.some((x) => x === undefined)) return undefined;
      const v = xs as number[];
      return e.name === "min" ? Math.min(...v) : e.name === "max" ? Math.max(...v) : e.name === "abs" ? Math.abs(v[0]) | 0 : undefined;
    }
    case "ternary": {
      const c = test(e.cond, env);
      return c === undefined ? undefined : evaluate(c ? e.whenTrue : e.whenFalse, env);
    }
    default: return undefined;
  }
}

function test(e: BoolExpr, env: Map<string, number>): boolean | undefined {
  switch (e.kind) {
    case "const": return e.value;
    case "not": { const x = test(e.expr, env); return x === undefined ? undefined : !x; }
    case "compare": {
      const a = evaluate(e.left, env), b = evaluate(e.right, env);
      if (a === undefined || b === undefined) return undefined;
      // (A side read from 0 up: `unsigned`.)
      return compare(e.op, e.unsigned === true || e.unsigned === "left" ? a >>> 0 : a, e.unsigned === true || e.unsigned === "right" ? b >>> 0 : b);
    }
    default: return undefined;
  }
}

const compare = (op: CompareOp, a: number, b: number) => (op === "==" ? a === b : op === "!=" ? a !== b : op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : a >= b);

/** The variables a number reads, or null when it reads anything else of the game's or the program's. */
function readsOf(e: NumExpr, out = new Set<string>()): Set<string> | null {
  switch (e.kind) {
    case "const": return out;
    case "var": out.add(e.id); return out;
    case "unary": return readsOf(e.expr, out);
    case "binary": return readsOf(e.left, out) && readsOf(e.right, out);
    case "intrinsic": return e.args.every((x) => readsOf(x, out)) ? out : null;
    case "ternary": return boolReads(e.cond, out) && readsOf(e.whenTrue, out) && readsOf(e.whenFalse, out);
    default: return null;
  }
}
function boolReads(e: BoolExpr, out: Set<string>): Set<string> | null {
  switch (e.kind) {
    case "const": return out;
    case "not": return boolReads(e.expr, out);
    case "compare": return readsOf(e.left, out) && readsOf(e.right, out);
    default: return null;
  }
}

/**
 * The values of a variable where numbers of it can be inside `-span … span`: for every part of them that is a line of
 * the variable (worked out at a few values), the values that put it there, all of them together, a value either side.
 * Null when no part is a line of it, or one is too steep to say.
 */
function windowOf(nums: (NumExpr | undefined)[], v: string, span: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const look = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(look); return; }
    if (!x || typeof x !== "object") return;
    const e = x as NumExpr;
    if (typeof e.kind === "string" && e.kind !== "const") {
      const f = (t: number) => evaluate(e, new Map([[v, t]]));
      const b = f(0), a = f(1) === undefined || b === undefined ? undefined : f(1)! - b;
      if (a !== undefined && a !== 0 && [-1000, -7, 3, 1000].every((t) => f(t) === ((b! + a * t) | 0))) {
        const ends = [(-span - b!) / a, (span - b!) / a];
        lo = Math.min(lo, Math.floor(Math.min(...ends)) - 1);
        hi = Math.max(hi, Math.ceil(Math.max(...ends)) + 1);
      }
    }
    for (const y of Object.values(x)) if (y && typeof y === "object") look(y);
  };
  look(nums);
  return lo <= hi && hi - lo < 4096 ? [lo, hi] : null;
}

/** The values a variable can have, as the front end's ranges say where the numbers read it (`[lowest, highest]`). */
function rangeOf(nums: (NumExpr | undefined)[], id: string): [number, number] | undefined {
  let out: [number, number] | undefined;
  const look = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(look); return; }
    if (!x || typeof x !== "object") return;
    const o = x as { kind?: string; id?: string; range?: [number, number] };
    if (o.kind === "var" && o.id === id && o.range) out = out ? [Math.max(out[0], o.range[0]), Math.min(out[1], o.range[1])] : [o.range[0], o.range[1]];
    for (const v of Object.values(o)) if (v && typeof v === "object") look(v);
  };
  look(nums);
  return out && out[0] <= out[1] ? out : undefined;
}

/** A number with every test of which text `pick` is answered as for `text`. */
function settled(e: NumExpr, pick: NumExpr, text: string): NumExpr {
  const same = JSON.stringify(pick);
  const map = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(map);
    if (!x || typeof x !== "object") return x;
    const o = x as { kind?: string; op?: string; left?: unknown; right?: { pooled?: string } };
    if (o.kind === "compare" && (o.op === "==" || o.op === "!=") && o.right?.pooled !== undefined && JSON.stringify(o.left) === same) return { kind: "const", value: (o.right.pooled === text) === (o.op === "==") };
    if ((o as { pooled?: string }).pooled !== undefined) return x;
    return Object.fromEntries(Object.entries(o).map(([key, v]) => [key, map(v)]));
  };
  return map(e) as NumExpr;
}

/** A number with each scratch variable the front end declared just before it (`decl.temp`) seen through. */
function through(e: NumExpr, temps: Map<string, NumExpr>): NumExpr {
  const map = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(map);
    if (!x || typeof x !== "object") return x;
    const o = x as { kind?: string; id?: string };
    if (o.kind === "var" && temps.has(o.id!)) return map(temps.get(o.id!));
    return Object.fromEntries(Object.entries(o).map(([key, v]) => [key, map(v)]));
  };
  return map(e) as NumExpr;
}

/**
 * Rewrites a program's texts known when built as numbers of `pool`; `base` is the string the pool's first text is
 * among the map's. Gives back the program as rewritten (its arrays, the tables' too), or why it is not.
 */
export function knownTexts(program: Program, pool: TextPool, base: number): Program | string {
  // (Every declaration, a call's parameters and result among them, wherever the call is.)
  const decls = new Map(programDeclarations(program).map((d) => [d.id, d]));
  const deep = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(deep); return; }
    if (!x || typeof x !== "object") return;
    const o = x as { decl?: VarDecl };
    if (o.decl && typeof o.decl === "object" && typeof o.decl.id === "string" && !decls.has(o.decl.id)) decls.set(o.decl.id, o.decl);
    for (const v of Object.values(o)) if (v && typeof v === "object") deep(v);
  };
  deep(program);
  const arrays: ArrayDecl[] = [...(program.arrays ?? [])];
  const arrayById = new Map(arrays.map((a) => [a.id, a]));
  let n = 0;
  const fresh = (what: string) => `@text.${what}${n++}`;
  // (A scratch variable the front end declares just before the text that reads it, `(index)` = i + 4: what it was
  // set to, so that a table can be of the one variable both read.)
  const temps = new Map<string, NumExpr>();
  // (No text, where nothing asks for it, is the empty one from here on.)
  const none = pool.none, apart = none === NO_TEXT, known0 = (s: string | null | undefined): string => (s === NO_TEXT || s === undefined || s === null ? none : s);

  // The texts each variable of known texts is ever given: what its declaration and its assignments are, until no
  // more come in (one may be given another's).
  const idVars = new Map<string, Set<string>>();
  for (const d of decls.values()) if (d.kind === "text" && d.text === "id") idVars.set(d.id, new Set());
  const writes: { target: string; value: TextExpr }[] = [];
  const collect = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(collect); return; }
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (o.kind === "declare" && idVars.has((o.decl as VarDecl).id)) writes.push({ target: (o.decl as VarDecl).id, value: o.init as TextExpr });
    else if (o.kind !== "declare" && o.decl && o.init && idVars.has((o.decl as VarDecl).id)) writes.push({ target: (o.decl as VarDecl).id, value: o.init as TextExpr });
    if (o.kind === "assignText" && idVars.has(o.target as string)) writes.push({ target: o.target as string, value: o.value as TextExpr });
    for (const v of Object.values(o)) if (v && typeof v === "object") collect(v);
  };
  collect([program.body, program.functions ?? []]);
  /** What a list of texts can read at an index: its texts, and the empty one unless the index is known to be inside it. */
  const listTexts = (a: ArrayDecl, index: NumExpr): string[] => {
    const at = index.kind === "const" ? [index.value, index.value] : (index as { range?: [number, number] }).range;
    const inside = !!at && at[0] >= 0 && at[1] < (a.values?.length ?? 0);
    if (!inside) pool.id(none);
    return [...new Set(inside ? a.texts!.map(known0) : [...a.texts!.map(known0), none])];
  };
  const possible = (t: TextExpr): string[] | null => {
    switch (t.kind) {
      case "text": return [known0(t.text)];
      case "textVar": return idVars.has(t.id) ? [...idVars.get(t.id)!] : null;
      case "textTernary": { const a = possible(t.whenTrue), b = possible(t.whenFalse); return a && b ? [...a, ...b] : null; }
      case "textOf": { const a = arrayById.get(t.array); return a?.texts ? listTexts(a, t.index) : null; }
      default: return null;
    }
  };
  for (let grew = true; grew;) {
    grew = false;
    for (const w of writes) {
      const s = idVars.get(w.target)!;
      for (const t of possible(w.value) ?? []) if (!s.has(t)) { s.add(t); grew = true; }
    }
  }
  // (A variable given a text it cannot know, a copy the front end made of one on the way, holds a made one from then
  // on: so does each given it.)
  for (let gone = true; gone;) {
    gone = false;
    for (const w of writes) if (idVars.has(w.target) && !possible(w.value)) { idVars.delete(w.target); gone = true; }
  }

  /** A text's choice, its numbers and conditions rewritten; null when it is not one of texts known when built. */
  const choice = (t: TextExpr): Choice | null => {
    switch (t.kind) {
      case "text": return { expr: pool.id(known0(t.text)), texts: [known0(t.text)] };
      case "textVar": {
        const s = idVars.get(t.id);
        return s ? { expr: { kind: "var", id: t.id }, texts: [...s] } : null;
      }
      case "textTernary": {
        const a = choice(t.whenTrue), b = choice(t.whenFalse);
        if (!a || !b) return null;
        const texts = [...new Set([...a.texts, ...b.texts])];
        if (texts.length > MOST_CHOICES) return null;
        return { expr: { kind: "ternary", cond: bool(t.cond), whenTrue: a.expr, whenFalse: b.expr, at: t.at, label: t.label }, texts };
      }
      case "textOf": {
        const a = arrayById.get(t.array);
        if (!a?.texts || !a.values) return null;
        // (A list of the texts' numbers in the pool, read at the index.)
        const id = `${a.id}@texts`;
        if (!arrayById.has(id)) {
          const values = a.values.map(() => 0);
          pool.table(values, a.values.map((v) => known0(a.texts![v])));
          const decl: ArrayDecl = { id, name: a.name, kind: "number", length: values.length, shared: true, values, at: a.at };
          arrays.push(decl);
          arrayById.set(id, decl);
        }
        // (Past its end a list reads 0, and the pool's texts are in order: with none among them, it is that one.)
        const index = num(t.index);
        return { expr: { kind: "element", array: id, index, at: t.at }, texts: listTexts(a, t.index), list: { index, results: a.values.map((v) => known0(a.texts![v])) } };
      }
      case "textSlice": {
        const of = choice(t.of);
        if (!of) return null;
        return made(of, [t.start, t.end], ([s], [start, end]) => {
          const c = chars(s);
          const a = start === undefined ? 0 : Math.min(c.length, Math.max(0, start)), b = end === undefined ? c.length : Math.min(c.length, Math.max(0, end));
          return t.one && a >= b ? none : c.slice(a, Math.max(a, b)).join("");
        }, t.at);
      }
      default: return null;
    }
  };

  /**
   * What `f` gives — a number, or a text — of the texts `of` and the numbers `nums` (absent: undefined), worked out
   * when built: for each text a choice can be (two choices, for each two of theirs, when they are few), the numbers
   * known; or, the texts one each, for each value of the one variable the numbers read. Null when there is more to it
   * than that.
   */
  const table = <R extends number | string>(of: Choice[], nums: (NumExpr | undefined)[], given: (texts: string[], nums: (number | undefined)[]) => R, at: At): { expr: NumExpr; results: R[]; index?: NumExpr } | null => {
    const f = (texts: string[], ns: (number | undefined)[]) => given(texts.map(wholeText), ns);
    const many = of.filter((c) => c.texts.length > 1);
    const known = nums.map((x) => (x === undefined ? undefined : evaluate(x, new Map())));
    const fixed = nums.every((x, i) => x === undefined || known[i] !== undefined);
    const value = (r: R): NumExpr => (typeof r === "string" ? pool.id(r) : k(r));
    // (One of two is asked once below. Of one, or of more than two, what picks it is asked not at all, or again at each
    // test: not when that does something, or is by chance — it is then kept in a number first, `looked`.)
    if (of.some((c) => c.texts.length !== 2 && once(c.expr))) return null;
    if (!many.length && fixed) {
      const r = f(of.map((c) => c.texts[0]), known);
      return { expr: value(r), results: [r] };
    }
    if (many.length === 1 && fixed) {
      // One choice: a test of which text it is, for each but the last. Of more texts than that, but read at a value:
      // a table of what f gives of each, read there.
      const c = many[0], read = c.list ?? c.over;
      if (c.texts.length > MOST_CHOICES && c.list && c.texts.includes(none)) {
        const rs = [...c.list.results, none].map((s) => f(of.map((x) => (x === c ? s : x.texts[0])), known)), end = k(rs.length - 1);
        if (rs.length <= MOST_CELLS) return cells(rs, { kind: "ternary", cond: { kind: "compare", op: "<", left: c.list.index, right: end, unsigned: true, at, label: "" }, whenTrue: c.list.index, whenFalse: end, at, label: "" }, at);
      }
      if (c.texts.length > MOST_CHOICES && read && read.results.length <= MOST_CELLS) return cells(read.results.map((s) => f(of.map((x) => (x === c ? s : x.texts[0])), known)), read.index, at);
      if (c.texts.length > MOST_CHOICES) return null;
      const results = c.texts.map((s) => f(of.map((x) => (x === c ? s : x.texts[0])), known));
      let expr = value(results[results.length - 1]);
      for (let i = results.length - 2; i >= 0; i--) expr = { kind: "ternary", cond: { kind: "compare", op: "==", left: c.expr, right: pool.id(c.texts[i]), at, label: "" }, whenTrue: value(results[i]), whenFalse: expr, at, label: "" };
      return { expr, results };
    }
    if (many.length && many.reduce((m, c) => m * c.texts.length, 1) <= MOST_CHOICES) {
      // One choice, and numbers that read a variable: for each text it can be, a table of the variable (below), the one
      // its text is picked by a test of which it is. Two choices: for each text of the one, the other's.
      const c = many[0];
      const each = c.texts.map((s) => table(of.map((x) => (x === c ? { expr: pool.id(s), texts: [s] } : x)), nums.map((x) => (x ? settled(x, c.expr, s) : x)), f, at));
      if (each.some((t) => !t)) return null;
      let expr = each[each.length - 1]!.expr;
      for (let i = each.length - 2; i >= 0; i--) expr = { kind: "ternary", cond: { kind: "compare", op: "==", left: c.expr, right: pool.id(c.texts[i]), at, label: "" }, whenTrue: each[i]!.expr, whenFalse: expr, at, label: "" };
      return { expr, results: each.flatMap((t) => t!.results) };
    }
    if (many.length) return null;
    // The texts known; the numbers read one variable: a table of what f gives at each of its values, as far as it
    // changes, read at the variable held between the table's ends.
    nums = nums.map((x) => (x ? through(x, temps) : x));
    const reads = new Set<string>();
    for (const x of nums) if (x && !readsOf(x, reads)) return null;
    if (reads.size !== 1) return null;
    const [v] = reads;
    const texts = of.map((c) => c.texts[0]);
    // (`unknown`: a number of them is not one this can work out, which would read as one left out.)
    let unknown = false;
    const at_ = (i: number) => {
      const env = new Map([[v, i]]), values = nums.map((x) => (x === undefined ? undefined : evaluate(x, env)));
      unknown ||= values.some((x, j) => x === undefined && nums[j] !== undefined);
      return f(texts, values);
    };
    // Where it can change: where each part of the numbers that moves with the variable as a line does (`c - 97`) is
    // within the texts' lengths, and a little more; past those it is the same as at their ends.
    const span = Math.max(...texts.map((s) => chars(s).length)) + 2;
    const window = windowOf(nums, v, span);
    if (!window) return null;
    let [lo, hi] = window;
    if (at_(lo) !== at_(lo - 1000) || at_(hi) !== at_(hi + 1000) || at_(lo) !== at_(lo - 1) || at_(hi) !== at_(hi + 1)) return null;
    while (lo < hi && at_(lo + 1) === at_(lo)) lo++;
    while (hi > lo && at_(hi - 1) === at_(hi)) hi--;
    // (Within the values the variable can have, when the front end's ranges know them.)
    const range = rangeOf(nums, v);
    if (range) { lo = Math.max(lo, range[0]); hi = Math.max(lo, Math.min(hi, range[1])); }
    if (hi - lo + 1 > MOST_CELLS) return null;
    const results: R[] = [];
    for (let i = lo; i <= hi; i++) results.push(at_(i));
    if (unknown) return null;
    // (The variable held between lo and hi, as a value of the table's place: lo from it.)
    const held: NumExpr = { kind: "intrinsic", name: "max", args: [k(lo), { kind: "intrinsic", name: "min", args: [{ kind: "var", id: v }, k(hi)], at, label: "" }], at, label: "" };
    return cells(results, { kind: "binary", op: "-", left: held, right: k(lo), at, label: "" }, at);
  };
  /** A table of numbers, or of texts' numbers, read at an index. */
  const cells = <R extends number | string>(results: R[], index: NumExpr, at: At): { expr: NumExpr; results: R[]; index: NumExpr } => {
    const id = fresh("table");
    const values = results.map((r) => (typeof r === "number" ? r : 0));
    if (results.some((r) => typeof r === "string")) pool.table(values, results.map((r) => (typeof r === "string" ? r : null)));
    arrays.push({ id, name: id, kind: "number", length: values.length, shared: true, values, at });
    return { expr: { kind: "element", array: id, index, at }, results, index };
  };
  const made = (of: Choice, nums: (NumExpr | undefined)[], f: (texts: string[], nums: (number | undefined)[]) => string, at: At): Choice | null => {
    const t = table([of], nums.map((x) => (x ? num(x) : undefined)), f, at);
    if (!t) return null;
    return { expr: t.expr, texts: [...new Set(t.results)], ...(t.index ? { over: { index: t.index, results: t.results } } : {}) };
  };

  /** The one text a choice comes to, when working out which does nothing of its own. */
  const knownOf = (c: Choice | null): string | undefined => (c?.texts.length === 1 && !once(c.expr) ? c.texts[0] : undefined);

  const num = (e: NumExpr): NumExpr => {
    switch (e.kind) {
      case "textLength": {
        if (madeOf(e.of)) return lengthIn(madeOf(e.of)!);
        const of = choice(e.of);
        const t = of && table([of], [], ([s]) => chars(s).length, e.at);
        return t ? t.expr : e;
      }
      case "textIndexOf": {
        const of = choice(e.of), find = choice(e.find);
        if (!of || !find) return e;
        const t = table([of, find], [e.from ? num(e.from) : undefined], ([s, f], [from]) => {
          const i = s.indexOf(f, chars(s).slice(0, Math.max(0, from ?? 0)).join("").length);
          return i < 0 ? -1 : chars(s.slice(0, i)).length;
        }, e.at);
        return t ? t.expr : e;
      }
      case "textCode": {
        const of = choice(e.of);
        const t = of && table([of], [num(e.index)], ([s], [i]) => chars(s)[i!]?.codePointAt(0) ?? -1, e.at);
        return t ? t.expr : e;
      }
      default: return copy(e) as NumExpr;
    }
  };
  const bool = (e: BoolExpr): BoolExpr => {
    switch (e.kind) {
      case "textCompare": {
        // (Whether there are characters in it, `if (s)`: of one that is there for certain, that it is not the empty one.)
        if (e.op === ">" && e.right.kind === "text" && e.right.text === "" && !misses(e.left)) return bool({ ...e, op: "!=" });
        const a = choice(e.left), b = choice(e.right);
        // A made text and a known one, the same or not.
        const mv = madeOf;
        const [m, known] = mv(e.left) && knownOf(b) !== undefined ? [mv(e.left), knownOf(b)] : mv(e.right) && knownOf(a) !== undefined ? [mv(e.right), knownOf(a)] : [undefined, undefined];
        if (m && known !== undefined && (e.op === "==" || e.op === "!=" || (e.op === ">" && known === "" && madeOf(e.left)))) return equalsKnown(m, known, e.op);
        if (!a || !b) return e;
        // (Numbered as their texts compare: the same text, the same number.)
        return { kind: "compare", op: e.op, left: a.expr, right: b.expr, at: e.at, label: e.label };
      }
      case "textTest": {
        const of = choice(e.of), find = choice(e.find);
        const t = of && find && table([of, find], [], ([s, f]) => (e.test === "startsWith" ? s.startsWith(f) : e.test === "endsWith" ? s.endsWith(f) : s.includes(f)) ? 1 : 0, e.at);
        return t ? { kind: "compare", op: "==", left: t.expr, right: k(1), at: e.at, label: e.label } : e;
      }
      default: return copy(e) as BoolExpr;
    }
  };

  /**
   * Anything else with every number, condition and statement inside it rewritten: a list of statements as statements,
   * a number or a condition of a text as one (`num`, `bool`), anything else field by field.
   */
  const NUMS = new Set(["textLength", "textIndexOf", "textCode"]), BOOLS = new Set(["textCompare", "textTest"]);
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.length && isStmt(x[0]) ? stmts(x as Stmt[]) : x.map(walk);
    if (!x || typeof x !== "object") return x;
    const kind = (x as { kind?: unknown }).kind;
    if (typeof kind === "string" && NUMS.has(kind)) return num(x as NumExpr);
    if (typeof kind === "string" && BOOLS.has(kind)) return bool(x as BoolExpr);
    return copy(x);
  };
  const copy = (x: unknown): unknown => {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(x as Record<string, unknown>)) out[key] = v && typeof v === "object" ? walk(v) : v;
    return out;
  };


  // ── Texts made while the game runs (part 2) ──
  //
  // A made text variable has a block of its own — a string of the map's, so that printing it alone is Display Text of
  // it as it is — and two numbers beside it: its length in bytes and in characters. Its block's EPD is a variable set
  // once where it is declared (`textBlock`). A text is made at the program's one cursor — a dword (an EPD), the byte in
  // it, and the bytes and characters written — from a block's start: a known text's bytes as constant writes (one test
  // of the byte the cursor is at), anything else by the run time's functions, laid out once for the program and called
  // (`fn`): another text's dwords copied whole, a number's digits, one byte. What a text needs made first — a call's
  // result, a text read from — is made before the text it is in is begun, so that one text is made at a time.
  //
  // One that is no text at all (`NO_TEXT`) has no bytes, and -1 for its characters, which goes with it as it is copied
  // whole. `may`: that it can be, as far as what it is given says; of any other nothing is asked.
  interface Made { e: string; n: string; c: string; block: string; may?: boolean }
  const mayMiss = new Set<string>();
  const resultFrom = (c: Call): string | undefined => (c.fn ? (program.functions ?? []).find((f) => f.id === c.fn)?.result : c.result)?.decl.id;
  const misses = (t: TextExpr): boolean => {
    if (!apart) return false;
    switch (t.kind) {
      case "text": return t.text === NO_TEXT;
      case "textVar": return idVars.get(t.id)?.has(NO_TEXT) ?? madeVars.get(t.id)?.may ?? mayMiss.has(t.id);
      case "textOf": { const a = arrayById.get(t.array); return !a?.texts || listTexts(a, t.index).includes(NO_TEXT); }
      case "textAt": {
        const a = arrayById.get(t.addr), at = t.index.kind === "const" ? [t.index.value, t.index.value] : (t.index as { range?: [number, number] }).range;
        return mayMiss.has(t.addr) || !(counts(t.index) || (!!a && !a.dynamic && !a.slice && !a.through && !!at && at[0] >= 0 && at[1] < a.length));
      }
      case "textTernary": return misses(t.whenTrue) || misses(t.whenFalse);
      case "textSlice": return !!t.one;
      case "textCall": { const id = resultFrom(t.call); return !!id && mayMiss.has(id); }
      default: return false;
    }
  };
  const madeVars = new Map<string, Made>();
  if (apart) {
    const puts: { to: string; value: TextExpr }[] = [];
    const look = (x: unknown, result?: string): void => {
      if (Array.isArray(x)) { for (const y of x) look(y, result); return; }
      if (!x || typeof x !== "object") return;
      const o = x as { kind?: string; decl?: VarDecl; init?: TextExpr; target?: string; value?: TextExpr; addr?: string; call?: Call };
      if (o.decl?.kind === "text" && o.init) puts.push({ to: o.decl.id, value: o.init });
      if (o.kind === "assignText") puts.push({ to: o.target!, value: o.value! });
      if (o.kind === "storeText") puts.push({ to: o.addr!, value: o.value! });
      if (o.kind === "return" && result && o.value && isTextExpr(o.value)) puts.push({ to: result, value: o.value });
      for (const [key, v] of Object.entries(o)) if (v && typeof v === "object") look(v, key === "call" ? (v as Call).result?.decl.id : result);
    };
    for (const f of program.functions ?? []) look(f.body, f.result?.decl.id);
    look(program.body);
    // (One that every program sees may be given none by another.)
    for (const d of decls.values()) if (d.kind === "text" && d.id.includes("#shared")) mayMiss.add(d.id);
    for (let more = true; more;) {
      more = false;
      for (const { to, value } of puts) if (!mayMiss.has(to) && misses(value)) { mayMiss.add(to); more = true; }
    }
  }
  for (const d of decls.values()) if (d.kind === "text" && (d.text === "made" || (d.text === "id" && !idVars.has(d.id)))) madeVars.set(d.id, { e: `${d.id}@e`, n: `${d.id}@n`, c: `${d.id}@c`, block: `${d.id}@block`, ...(mayMiss.has(d.id) ? { may: true } : {}) });
  // (A task's texts are each slot's own, as its variables are: their blocks and lengths marked as the task's, for
  // `planTasks`. A temporary is read in the frame it is made, and one block does for every slot — unless something in
  // the expression it is for waits, `${await name(1)} ${await name(2)}`: those are found once the program is lowered.)
  const taskOf = new Map<string, number>();
  for (const [id, m] of madeVars) { const d = decls.get(id)!; if (d.task !== undefined && !d.temp) taskOf.set(m.block, d.task); }
  const SCRATCH: Made = { e: "@text.scratch@e", n: "@text.scratch@n", c: "@text.scratch@c", block: "@text.scratch" };
  // (A buffer JSX is put together in — `buildText`, read as `built` — is a made text of its own.)
  const buffers = new Map<string, Made>();
  const bufferOf = (id: string): Made => {
    if (!buffers.has(id)) buffers.set(id, { e: `${id}@e`, n: `${id}@n`, c: `${id}@c`, block: `${id}@block` });
    return buffers.get(id)!;
  };
  /** The made text a text is as it stands — a made variable, or a buffer as built — if it is one. */
  const madeOf = (t: TextExpr): Made | undefined => (t.kind === "textVar" ? madeVars.get(t.id) : t.kind === "built" ? bufferOf(t.buffer) : undefined);
  let here: At = { file: "", line: 0, column: 0 };
  const V = (id: string): NumExpr => ({ kind: "var", id });
  const bin = (op: "+" | "-" | "*" | "&" | ">>>", a: NumExpr, b: NumExpr): NumExpr => ({ kind: "binary", op, left: a, right: b, at: here, label: "" });
  const cmp = (op: CompareOp, a: NumExpr, b: NumExpr, unsigned = false): BoolExpr => ({ kind: "compare", op, left: a, right: b, ...(unsigned ? { unsigned: true } : {}), at: here, label: "" });
  const set = (target: string, value: NumExpr): Stmt => ({ kind: "assign", target, value, at: here, label: "" });
  const add = (target: string, n: NumExpr | number): Stmt => set(target, bin("+", V(target), typeof n === "number" ? k(n) : n));
  const dec = (id: string, init: NumExpr, routed = false): Stmt => ({ kind: "declare", decl: { id, name: "(text)", kind: "number", shared: false, at: here, ...(routed ? { routed: true } : {}) }, init, at: here, label: "" });
  const when = (cond: BoolExpr, then: Stmt[], otherwise?: Stmt[]): Stmt => ({ kind: "if", cond, then, ...(otherwise?.length ? { else: otherwise } : {}), at: here, label: "" });
  const loop = (cond: BoolExpr, body: Stmt[]): Stmt => ({ kind: "while", cond, body, at: here, label: "" });
  const all = (...items: BoolExpr[]): BoolExpr => ({ kind: "and", items });
  const any = (...items: BoolExpr[]): BoolExpr => ({ kind: "or", items });
  /** A made text's characters, as a number to count with: 0 of none. */
  const lengthIn = (m: { c: string; may?: boolean }): NumExpr => atLeast0(V(m.c), m.may);
  const atLeast0 = (c: NumExpr, may?: boolean): NumExpr => (may ? { kind: "intrinsic", name: "max", args: [c, k(0)], at: here, label: "" } : c);
  const u32 = (n: number) => ((n % 2 ** 32) + 2 ** 32) % 2 ** 32;
  const ranged = (e: NumExpr, lo: number, hi: number): NumExpr => ({ ...e, range: [lo, hi] }) as unknown as NumExpr;
  /** The bytes `from` to `to` (0 to 3) of a dword, as a mask. */
  const bytesMask = (from: number, to: number) => { let m = 0; for (let j = from; j <= to; j++) m += 0xff * 2 ** (8 * j); return m; };
  /** A Set Deaths of the dword at an EPD: the value written, or its bits of the mask. */
  const poke = (epd: NumExpr, value: NumExpr, mask?: number): Stmt => {
    const whole = mask === undefined || u32(mask) === 0xffffffff;
    const record = { location: whole ? 0 : u32(mask!), text: 0, wav: 0, time: 0, player: 0, target: value.kind === "const" ? u32(value.value) : 0, unitId: 0, type: 45, modifier: 7, flags: 0, padding: 0, mask: whole ? 0 : 0x4353 };
    const variables = [{ field: "player" as const, bits: 32 as const, name: "at", expr: epd }, ...(value.kind === "const" ? [] : [{ field: "target" as const, bits: 32 as const, name: "n", expr: value }])];
    return { kind: "action", record, variables, at: here, label: "" };
  };
  /** The dword at an EPD, or its bits of the mask moved down `shift` (up, below 0). */
  const peek = (epd: NumExpr, mask?: number, shift = 0): NumExpr => {
    const whole = mask === undefined;
    const r: NumExpr = { kind: "read", read: { source: "condition", record: { location: whole ? 0 : u32(mask!), player: 0, amount: 0, unitId: 0, comparison: 0, type: 15, resource: 0, flags: 0, mask: whole ? 0 : 0x4353 }, epd }, at: here, label: "" } as NumExpr;
    if (shift > 0) return { kind: "binary", op: ">>>", left: r, right: k(shift), at: here, label: "" };
    if (shift < 0) return { kind: "binary", op: "*", left: r, right: k(2 ** -shift), at: here, label: "" };
    return r;
  };
  /**
   * Through the current player, as eudplib reads and writes: a condition's or an action's player field 13 is the dword
   * the current player is the EPD of, so one write of the current player points every read and write after it there
   * (no place of the address in each), and moving it on is an addition. Every function that moves it gives it back to
   * the program's own player (`ME`) before it ends.
   */
  const AT_CURRENT = k(CURRENT_PLAYER);
  const pointAt = (epd: NumExpr): Stmt => poke(k(CURRENT), epd);
  const moveBy = (by: NumExpr): Stmt => ({ kind: "action", record: { location: 0, text: 0, wav: 0, time: 0, player: 0, target: by.kind === "const" ? u32(by.value) : 0, unitId: 0, type: 45, modifier: 8, flags: 0, padding: 0, mask: 0 }, variables: [{ field: "player", bits: 32, name: "at", expr: k(CURRENT) }, ...(by.kind === "const" ? [] : [{ field: "target" as const, bits: 32 as const, name: "n", expr: by }])], at: here, label: "" } as Stmt);
  /** One of four statement lists by the byte a cursor is at (0 to 3). */
  const byByte = (at: string, each: (o: number) => Stmt[]): Stmt => when(cmp("==", V(at), k(0)), each(0), [when(cmp("==", V(at), k(1)), each(1), [when(cmp("==", V(at), k(2)), each(2), each(3))])]);
  /** The byte at a dword and a byte of it, into a variable. */
  const readByte = (target: string, e: string, o: string): Stmt[] => [pointAt(V(e)), byByte(o, (b) => [set(target, peek(AT_CURRENT, 0xff * 2 ** (8 * b), 8 * b))]), pointAt(V(ME))];
  /** Whether a byte starts a character (UTF-8: not 10xxxxxx). */
  const starts = (b: string): BoolExpr => any(cmp("<", V(b), k(0x80), true), cmp(">=", V(b), k(0xc0), true));
  const enc = new TextEncoder();
  /** The most a known text written at once may run past a made text's most: the room a block has after it. */
  const SLACK = 256;
  const BLOCK = TEXT_BYTES + 1 + SLACK;

  // The run time: its variables, one of each for the program (declared at its start), and its functions.
  const globals = new Set<string>();
  const G = (name: string) => { const id = `@t.${name}`; globals.add(id); return id; };
  const CE = G("ce"), CO = G("co"), CN = G("cn"), CC = G("cc"), B = G("b"), SE = G("se"), SN = G("sn"), SC = G("sc"), RV = G("rv");
  const runtime = new Map<string, FuncDecl | null>();
  /** A call of the run time's function `name`, its body made the first time it is called. */
  const fn = (name: string, body: () => Stmt[]): Stmt => {
    const id = `@text.fn.${name}`;
    if (!runtime.has(id)) {
      runtime.set(id, null);
      const at = here;
      runtime.set(id, { id, name: id, params: [], body: body(), at });
    }
    return { kind: "call", call: { fn: id, name: id, at: here, label: "", params: [], body: [] }, at: here, label: "" } as Stmt;
  };
  /** The cursor at a block's start. */
  const begin = (e: NumExpr): Stmt[] => [set(CE, e), set(CO, k(0)), set(CN, k(0)), set(CC, k(0))];
  /**
   * A known text's bytes at the cursor. Up to a block's room past its most: written by a function of the run time's of
   * its own (one a text, called wherever it is written), in one trigger for each byte of a dword the cursor may be at —
   * the current player pointed at the cursor and moved on a dword at each write, as eudplib writes a known text, then
   * back to the program's own player (`ME`, read at the program's start). Nothing written once the text is at its most.
   * A longer one: copied from a block of the program's that holds it, as a made text's are (`keptText`).
   */
  const known = new Map<string, string>();
  const ME = G("me");
  const CURRENT = (0x6509b0 - DEATHS) / 4;
  const written = new Map<string, number>();
  /**
   * The current player pointed at the cursor: one function for every known text, so that the cursor is read in one
   * action (an action's field from a value is a place its variable is copied into at every write).
   */
  const point = (): Stmt => fn("point", () => [poke(k(CURRENT), V(CE))]);
  const writeKnown = (text: string): Stmt => {
    if (!written.has(text)) written.set(text, written.size);
    return fn(`known${written.get(text)}`, () => {
      const bytes = [...enc.encode(text)];
      const ADV = G(`adv${written.get(text)}`);
      const variant = (o: number): Stmt[] => {
        const out: Stmt[] = [];
        for (let d = 0; 4 * d < o + bytes.length; d++) {
          let value = 0, mask = 0;
          for (let j = 0; j < 4; j++) {
            const b = 4 * d + j - o;
            if (b < 0 || b >= bytes.length) continue;
            value += bytes[b] * 2 ** (8 * j);
            mask += 0xff * 2 ** (8 * j);
          }
          if (d) out.push(moveBy(k(1)));
          out.push(toCurrent(k(value), mask));
        }
        // (How many dwords the cursor goes on, set here and added once after, with the current player given back: the
        // cursor written, and the program's player read, in one place.)
        const to = o + bytes.length;
        return [...out, set(ADV, k(to >> 2)), set(CO, k(to & 3))];
      };
      return [when(cmp("<", V(CN), k(TEXT_BYTES), true), [point(), byByte(CO, variant), pointAt(V(ME)), add(CE, V(ADV))]), add(CN, bytes.length), add(CC, chars(text).length)];
    });
  };
  const writeConst = (text: string): Stmt[] | null => {
    if (text === NO_TEXT) return [add(CC, -1)];
    const b = enc.encode(text).length;
    if (!b) return [];
    if (b <= SLACK) return [writeKnown(text)];
    return [...operands(keptText(text)), copyText()];
  };
  /** A text to look into: the EPD of its first dword, its length in bytes and in characters. */
  interface Looked { e: NumExpr; n: NumExpr; c: NumExpr; /** It may be none: -1 for its characters then. */ may?: boolean }
  /** A known text in a block of the program's that holds it from the start. */
  const keptText = (text: string): Looked => {
    if (text === NO_TEXT) return { ...keptText(""), c: k(-1), may: true };
    if (!known.has(text)) known.set(text, `@text.known${known.size}`);
    return { e: V(`${known.get(text)!}@e`), n: k(enc.encode(text).length), c: k(chars(text).length) };
  };
  /**
   * A dword where the current player points: a value, or its bytes of the mask. (The cursor is read through the
   * current player, in one place a function: a variable read in an action's field is copied into each such place at
   * every write, and the cursor is written at every text.)
   */
  const toCurrent = (value: NumExpr, mask = 0xffffffff): Stmt => {
    const whole = u32(mask) === 0xffffffff;
    return { kind: "action", record: { location: whole ? 0 : u32(mask), text: 0, wav: 0, time: 0, player: CURRENT_PLAYER, target: value.kind === "const" ? u32(value.value) : 0, unitId: 0, type: 45, modifier: 7, flags: 0, padding: 0, mask: whole ? 0 : 0x4353 }, ...(value.kind === "const" ? {} : { variables: [{ field: "target", bits: 32, name: "n", expr: value }] }), at: here, label: "" } as Stmt;
  };
  /** The byte in `B` at the cursor, the cursor on past it (a variable for each byte of a dword it may go in). */
  const put = (): Stmt => fn("put", () => [
    pointAt(V(CE)),
    byByte(CO, (o) => {
      if (!o) return [toCurrent(V(B), 0xff)];
      const b = G(`b${o}`);
      return [set(b, ranged(V(B), 0, 255)), toCurrent(bin("*", V(b), k(2 ** (8 * o))), 0xff * 2 ** (8 * o))];
    }),
    pointAt(V(ME)),
    add(CO, 1),
    when(cmp("==", V(CO), k(4)), [set(CO, k(0)), add(CE, 1)]),
    add(CN, 1),
  ]);
  /** A character of one byte (a value) at the cursor. */
  const putChar = (byte: NumExpr): Stmt[] => [set(B, byte), put(), add(CC, 1)];
  /**
   * The made text at `SE` (`SN` bytes, `SC` characters) at the cursor, no more than a made text holds: its dwords whole
   * when the cursor is at a dword's start; else each dword read once, as two masked reads that put its bytes where they
   * go in the two dwords it falls in. What runs past its end is written over, or is past the 0 the text ends with. Read
   * and written through the current player (`pointAt`), pointed at the one and then the other a dword at a time.
   */
  const copyText = (): Stmt => fn("copy", () => {
    const n = G("n"), w = G("w"), i = G("i"), pos = G("pos");
    const write = toCurrent;
    return [
      set(n, V(SN)),
      when(cmp(">=", V(CN), k(TEXT_BYTES)), [set(n, k(0))], [when(cmp(">", V(n), bin("-", k(TEXT_BYTES), V(CN)), true), [set(n, bin("-", k(TEXT_BYTES), V(CN)))])]),
      set(w, bin(">>>", bin("+", V(n), k(3)), k(2))),
      set(i, k(0)),
      // (Each byte of a dword the cursor may be at has the text's and the cursor's dwords of its own, each read in one
      // place: the current player pointed at the one, then the other.)
      byByte(CO, (o) => {
        const p = G(`p${o}`), q = G(`q${o}`), step = [add(p, 1), add(q, 1), add(i, 1)];
        const from = [set(p, V(SE)), set(q, V(CE))];
        if (o === 0) {
          const d = G("d0");
          return [...from, loop(cmp("<", V(i), V(w)), [pointAt(V(p)), set(d, peek(AT_CURRENT)), pointAt(V(q)), write(V(d)), ...step])];
        }
        const lo = G(`lo${o}`), hi = G(`hi${o}`);
        return [...from, loop(cmp("<", V(i), V(w)), [
          pointAt(V(p)),
          set(lo, peek(AT_CURRENT, 2 ** (32 - 8 * o) - 1, -8 * o)),
          set(hi, peek(AT_CURRENT, u32(-(2 ** (32 - 8 * o))), 32 - 8 * o)),
          pointAt(V(q)), write(V(lo), bytesMask(o, 3)), moveBy(k(1)), write(V(hi), bytesMask(0, o - 1)),
          ...step,
        ])];
      }),
      pointAt(V(ME)),
      set(pos, bin("+", V(CO), V(n))),
      add(CE, bin(">>>", V(pos), k(2))),
      set(CO, bin("&", V(pos), k(3))),
      add(CN, V(n)),
      add(CC, V(SC)),
    ];
  });
  /** A made text at the cursor (`part`: among others, where none is the empty one). */
  const writeMade = (m: Made, part = false): Stmt[] => [set(SE, V(m.e)), set(SN, V(m.n)), set(SC, part ? lengthIn(m) : V(m.c)), copyText()];
  /** A number's digits at the cursor (`X`), with its minus sign unless `unsigned`: from 10^9 down, 8, 4, 2, 1 off. */
  const X = G("x");
  const number = (unsigned: boolean): Stmt => fn(unsigned ? "unumber" : "number", () => {
    const r = G("r"), started = G("started"), d = G("d10");
    const out: Stmt[] = [set(r, V(X)), set(started, k(0))];
    if (!unsigned) out.push(when(cmp("<", V(r), k(0)), [...writeConst("-")!, set(r, bin("-", k(0), V(r)))]));
    for (let p = 9; p >= 0; p--) {
      out.push(set(d, k(48)));
      for (const m of [8, 4, 2, 1]) {
        const step = m * 10 ** p;
        if (step >= 2 ** 32) continue;
        out.push(when(cmp(">=", V(r), k(u32(step) | 0), true), [set(r, bin("-", V(r), k(step | 0))), add(d, m)]));
      }
      const digit = putChar(V(d));
      out.push(p ? when(any(cmp(">=", V(d), k(49)), cmp(">=", V(started), k(1))), [set(started, k(1)), ...digit]) : digit[0], ...(p ? [] : digit.slice(1)));
    }
    return out;
  });
  /**
   * A number with a fraction (16.16) at the cursor (`X`), as `fixedText` writes it: its whole part, and up to four places
   * of the rest rounded half up, the zeros at their end left off; the minus sign unless what is shown is 0.
   */
  const fixed = (): Stmt => fn("fixed", () => {
    const m = G("fm"), below = G("fneg"), whole = G("fw"), rest = G("fr"), d = G("fd");
    // (The places from 1000 down, each put and the next asked only while something is left.)
    const places = (p: number): Stmt[] => [
      set(d, k(48)),
      ...[8, 4, 2, 1].map((n) => when(cmp(">=", V(rest), k(n * 10 ** p)), [add(rest, -n * 10 ** p), add(d, n)])),
      ...putChar(V(d)),
      ...(p ? [when(cmp("!=", V(rest), k(0)), places(p - 1))] : []),
    ];
    return [
      set(m, V(X)), set(below, k(0)),
      when(cmp("<", V(m), k(0)), [set(m, bin("-", k(0), V(m))), set(below, k(1))]),
      set(whole, bin(">>>", V(m), k(16))),
      set(rest, bin("&", V(m), k(0xffff))),
      set(rest, bin(">>>", bin("+", bin("*", V(rest), k(10000)), k(32768)), k(16))),
      when(cmp("==", V(rest), k(10000)), [add(whole, 1), set(rest, k(0))]),
      when(all(cmp("==", V(below), k(1)), any(cmp("!=", V(whole), k(0)), cmp("!=", V(rest), k(0)))), writeConst("-")!),
      set(X, V(whole)), number(true),
      when(cmp("!=", V(rest), k(0)), [...writeConst(".")!, ...places(3)]),
    ];
  });
  /** The player whose name or colour is put at the cursor (0 to 7). */
  const PL = G("pl");
  const N: Reader = { se: G("ne"), so: G("no"), i: G("ni"), b: G("nb") };
  /**
   * A player's name at the cursor (`PL`): its bytes from the game's table of players — 36 bytes a player at 0x57EEE0,
   * the name 11 in — to its 0, 24 at the most (eudplib's `PName` prints from there).
   */
  const name = (): Stmt => fn("name", () => [
    set(N.se, bin("+", k((0x57eee8 - DEATHS) / 4), bin("*", V(PL), k(9)))), set(N.so, k(3)), set(N.i, k(0)), set(N.b, k(1)),
    loop(all(cmp("<", V(N.i), k(24)), cmp("!=", V(N.b), k(0))), [...next(N), when(cmp("!=", V(N.b), k(0)), [set(B, V(N.b)), put(), when(starts(N.b), [add(CC, 1)])])]),
  ]);
  /**
   * The name of a player known when the map is built, at the cursor: where it is, so its length is a condition a byte
   * (the first 0, no byte read) and whether a byte starts a character one more; its first byte put alone, the rest
   * copied a dword at a time from the dword after.
   */
  const nameOf = (player: number): Stmt => fn(`name${player}`, () => {
    const L = G(`nl${player}`), C = G(`nc${player}`);
    const at = (0x57eee8 + 36 * player - DEATHS) / 4;
    const byteIs = (j: number, value: number, mask = 0xff): BoolExpr => {
      const o = (j + 3) & 3;
      const record = { location: u32(mask * 2 ** (8 * o)), player: 0, amount: u32(value * 2 ** (8 * o)), unitId: 0, comparison: 10, type: 15, resource: 0, flags: 0, mask: 0x4353 };
      return { kind: "cond", record, epd: k(at + ((j + 3) >> 2)) } as BoolExpr;
    };
    let length: Stmt[] = [set(L, k(24))];
    for (let j = 23; j >= 0; j--) length = [when(byteIs(j, 0), [set(L, k(j))], length)];
    const high = any(...Array.from({ length: 7 }, (_, d) => cmp(">=", peek(k(at + d), d === 0 ? 0x80000000 : 0x80808080), k(1), true)));
    return [
      ...length,
      set(C, V(L)),
      // (A byte that goes on a character, 10xxxxxx, is no character of its own.)
      when(high, Array.from({ length: 24 }, (_, j) => when(all(cmp(">", V(L), k(j)), byteIs(j, 0x80, 0xc0)), [add(C, -1)]))),
      when(cmp(">=", V(L), k(1)), [set(B, peek(k(at), 0xff000000, 24)), put()]),
      when(cmp(">=", V(L), k(2)), [set(SE, k(at + 1)), set(SN, bin("-", V(L), k(1))), set(SC, k(0)), copyText()]),
      add(CC, V(C)),
    ];
  });
  /**
   * A player's colour at the cursor (`PL`), as a code of the game's texts: the first shade of the player's colour (8
   * bytes a player at 0x581D76) and the code nearest it, eudplib's table of them (its `PColor`).
   */
  const colourTable = (): string => {
    const id = "@text.colours";
    if (!arrays.some((a) => a.id === id)) arrays.push({ id, name: id, kind: "number", length: 256, shared: true, values: COLOUR_CODES, at: here });
    return id;
  };
  const colour = (): Stmt => fn("colour", () => [
    set(B, { kind: "element", array: colourTable(), index: ranged(peek(bin("+", k((0x581d74 - DEATHS) / 4), bin("*", V(PL), k(2))), 0xff0000, 16), 0, 255), at: here } as NumExpr),
    when(cmp("!=", V(B), k(0)), [put(), add(CC, 1)]),
  ]);
  /** The 0 after a made text — at its most, which cuts it there, when it ran past — the rest of its dword 0s too. */
  const BLK = G("blk");
  const end = (): Stmt => fn("end", () => [
    when(cmp(">", V(CN), k(TEXT_BYTES), true), [set(CN, k(TEXT_BYTES)), set(CC, k(TEXT_BYTES)), poke(bin("+", V(BLK), k(TEXT_BYTES >> 2)), k(0), u32(-(2 ** (8 * (TEXT_BYTES & 3)))))], [
      pointAt(V(CE)), byByte(CO, (o) => [toCurrent(k(0), u32(-(2 ** (8 * o))))]), pointAt(V(ME)),
    ]),
  ]);
  /** The text being made ended, its lengths into `into`. */
  const finish = (into: Made): Stmt[] => [set(BLK, V(into.e)), end(), set(into.n, V(CN)), set(into.c, V(CC))];
  /** A reader of a made text's bytes: the dword, the byte, how many read, the byte read. */
  interface Reader { se: string; so: string; i: string; b: string }
  const reader = (names: Reader, m: { e: NumExpr }): Stmt[] => [set(names.se, m.e), set(names.so, k(0)), set(names.i, k(0)), set(names.b, k(0))];
  /** The reader's byte into its `b`, and the reader on past it. */
  const next = (r: Reader): Stmt[] => [...readByte(r.b, r.se, r.so), add(r.so, 1), when(cmp("==", V(r.so), k(4)), [set(r.so, k(0)), add(r.se, 1)]), add(r.i, 1)];
  const R: Reader = { se: G("re"), so: G("ro"), i: G("ri"), b: G("rb") };
  const LO = G("slo"), HI = G("shi");
  /**
   * Characters `LO` up to `HI` of the made text at `SE` at the cursor. Of one byte a character, the bytes from `LO`
   * read and put; any other walked, a character counted at each byte that starts one.
   */
  const slice = (): Stmt => fn("slice", () => {
    const ci = G("ci"), lo = G("lo2"), hi = G("hi2");
    return [
      set(lo, { kind: "intrinsic", name: "min", args: [{ kind: "intrinsic", name: "max", args: [V(LO), k(0)], at: here, label: "" }, V(SC)], at: here, label: "" } as NumExpr),
      set(hi, { kind: "intrinsic", name: "min", args: [{ kind: "intrinsic", name: "max", args: [V(HI), V(lo)], at: here, label: "" }, V(SC)], at: here, label: "" } as NumExpr),
      when(cmp("==", V(SC), V(SN)), [
        set(R.se, bin("+", V(SE), bin(">>>", V(lo), k(2)))), set(R.so, bin("&", V(lo), k(3))), set(R.i, V(lo)),
        loop(all(cmp("<", V(R.i), V(hi)), cmp("<", V(CN), k(TEXT_BYTES), true)), [...next(R), set(B, V(R.b)), put(), add(CC, 1)]),
      ], [
        ...reader(R, { e: V(SE) }), set(ci, k(-1)),
        loop(all(cmp("<", V(R.i), V(SN), true), cmp("<", V(CN), k(TEXT_BYTES), true)), [
          ...next(R),
          when(starts(R.b), [add(ci, 1)]),
          when(all(cmp(">=", V(ci), V(lo)), cmp("<", V(ci), V(hi))), [set(B, V(R.b)), put(), when(starts(R.b), [add(CC, 1)])]),
        ]),
      ]),
    ];
  });
  /** Characters `from` up to `to` (absent: to its end) of a made text at the cursor. */
  const writeSlice = (src: Made, from: NumExpr, to: NumExpr | undefined): Stmt[] => [set(SE, V(src.e)), set(SN, V(src.n)), set(SC, V(src.c)), set(LO, from), set(HI, to ?? V(src.c)), slice()];
  /** A known text's characters at the cursor until `count` are written (each whole), no more than a made text holds. */
  const fill = (text: string, count: NumExpr): Stmt[] | null => {
    const cs = chars(text);
    if (!cs.length) return [];
    const j = fresh("j"), ph = fresh("ph"), times = fresh("times");
    const each = cs.map((ch) => writeConst(ch));
    if (each.some((x) => !x)) return null;
    let one: Stmt[] = each[cs.length - 1]!;
    for (let x = cs.length - 2; x >= 0; x--) one = [when(cmp("==", V(ph), k(x)), each[x]!, one)];
    return [
      dec(times, count), dec(j, k(0)), dec(ph, k(0)),
      loop(all(cmp("<", V(j), V(times)), cmp("<", V(CN), k(TEXT_BYTES), true)), [
        ...one,
        ...(cs.length > 1 ? [add(ph, 1), when(cmp("==", V(ph), k(cs.length)), [set(ph, k(0))])] : []),
        add(j, 1),
      ]),
    ];
  };

  /** What a text needs done before it is begun (`pre`), and what writes it at the cursor (`body`). */
  interface Writing { pre: Stmt[]; body: Stmt[] }
  /** A fresh made text with a block of its own, for a text made only to be read. */
  const temp = (may = false): Made => {
    const id = fresh("made");
    return { e: `${id}@e`, n: `${id}@n`, c: `${id}@c`, block: `${id}@block`, ...(may ? { may } : {}) };
  };
  /** A text as a made one to read from: a made variable as it is, anything else made into a block of its own first. */
  const source = (t: TextExpr): { pre: Stmt[]; m: Made } | null => {
    if (madeOf(t)) return { pre: [], m: madeOf(t)! };
    if (t.kind === "textAt") return cellOf(t);
    const m = temp(misses(t));
    const body = make(t, m);
    return body ? { pre: [...blockOf(m), ...body], m } : null;
  };
  /** A text written at the cursor; null when it is of a kind this does not make yet. `part`: among others, where none is the empty one. */
  const write = (t: TextExpr, part = false): Writing | null => {
    if (madeOf(t)) return { pre: [], body: writeMade(madeOf(t)!, part) };
    if (t.kind === "textAt") { const c = cellOf(t); return c ? { pre: c.pre, body: writeMade(c.m, part) } : null; }
    if (t.kind === "textCall") {
      const r = call(t.call);
      return r?.result ? { pre: r.pre, body: writeMade(r.result, part) } : null;
    }
    const whole = part ? wholeText : (s: string) => s;
    const c = choice(t);
    if (c) {
      // (One text it can be: written as it is — its test still asked when a call in it does something, `f() ? t : t`.)
      if (c.texts.length === 1) { const body = writeConst(whole(c.texts[0])); return body ? { pre: once(c.expr) ? [dec(fresh("pick"), c.expr)] : [], body } : null; }
      // One of the texts it can be, by a test of its number.
      const pick = fresh("pick");
      const each = c.texts.map((text) => writeConst(whole(text)));
      if (each.some((x) => !x)) return null;
      let rest: Stmt[] = each[each.length - 1]!;
      for (let j = c.texts.length - 2; j >= 0; j--) rest = [when(cmp("==", V(pick), pool.id(c.texts[j])), each[j]!, rest)];
      return { pre: [dec(pick, c.expr)], body: rest };
    }
    switch (t.kind) {
      case "textTernary": {
        // (Each side's own needs not done before: they would be done whichever side is taken. What only reads numbers —
        // a cell of an array of texts, where it is and its lengths — is done in its side, as the side is written: it
        // makes no text, so the cursor is left as it is.)
        const a = write(t.whenTrue, part), b = write(t.whenFalse, part);
        if (!a || !b) return null;
        if (!a.pre.length && !b.pre.length) return { pre: [], body: [when(bool(t.cond), a.body, b.body)] };
        // (The test is asked once, before the text is begun, its answer kept in a number of its own — it may call a
        // function, which may make a text of its own at the cursor — and what the side it picks needs done first is done
        // then, under it, as JavaScript does only the side taken. The sides' bodies write under the same answer.)
        const c = fresh("cond");
        const test = cmp("!=", V(c), k(0));
        const pre: Stmt[] = [dec(c, { kind: "ternary", cond: bool(t.cond), whenTrue: k(1), whenFalse: k(0), at: here, label: "" })];
        if (a.pre.length || b.pre.length) pre.push(when(test, a.pre, b.pre));
        return { pre, body: [when(test, a.body, b.body)] };
      }
      case "template": return writeParts(t.parts);
      case "textSlice": {
        // (A character past the end is none at all: the text begun here has none in it then.)
        const none = t.one && apart && !part ? [when(cmp("==", V(CC), k(0)), [set(CC, k(-1))])] : [];
        // (Of a known text longer than a made one holds, or of several with such a one among them: read where it is kept.)
        if (choice(t.of)?.texts.some((s) => enc.encode(s).length > TEXT_BYTES)) {
          const pre: Stmt[] = [], x = looked(t.of, pre)!;
          return { pre, body: [set(SE, x.e), set(SN, x.n), set(SC, x.c), set(LO, t.start ? num(t.start) : k(0)), set(HI, t.end ? num(t.end) : x.c), slice(), ...none] };
        }
        const src = source(t.of);
        return src ? { pre: src.pre, body: [...writeSlice(src.m, t.start ? num(t.start) : k(0), t.end ? num(t.end) : undefined), ...none] } : null;
      }
      case "textPad": {
        // The text made first (its length is wanted), then the fill — a known text — before or after it.
        const by = choice(t.with);
        const src = by?.texts.length === 1 ? source(t.of) : null;
        if (!src) return null;
        const pad = fill(by!.texts[0], bin("-", num(t.width), lengthIn(src.m)));
        if (!pad) return null;
        const text = writeMade(src.m, true);
        return { pre: src.pre, body: t.side === "start" ? [...pad, ...text] : [...text, ...pad] };
      }
      case "textRepeat": {
        // A known text written whole each time; any other made first and copied.
        const one = choice(t.of);
        const times = fresh("times"), j = fresh("j");
        const again = (body: Stmt[]): Stmt[] => [dec(times, num(t.count)), dec(j, k(0)), loop(all(cmp("<", V(j), V(times)), cmp("<", V(CN), k(TEXT_BYTES), true)), [...body, add(j, 1)])];
        if (one?.texts.length === 1) {
          const w = writeConst(wholeText(one.texts[0]));
          return w ? { pre: [], body: again(w) } : null;
        }
        const src = source(t.of);
        return src ? { pre: src.pre, body: again(writeMade(src.m, true)) } : null;
      }
      default: return null;
    }
  };
  /** (A part calls nothing: what does was put in variables before the text is begun, `hoist`.) */
  const writeParts = (parts: TextPart[]): Writing | null => {
    const out: Writing = { pre: [], body: [] };
    for (const p of parts) {
      let part: Writing | null;
      if (p.kind === "text") { const body = writeConst(wholeText(p.text)); part = body ? { pre: [], body } : null; }
      else if (p.kind === "number") part = { pre: [], body: [set(X, num(p.expr)), p.fixed ? fixed() : number(!!p.unsigned)] };
      else if (p.kind === "value") part = write(p.text, true);
      else if (p.kind === "char") part = { pre: [], body: [set(B, bin("+", num(p.expr), k(0))), when(cmp("!=", V(B), k(0)), [put(), add(CC, 1)])] };
      else if (p.kind === "name" || p.kind === "color") {
        // (The current player: the one the game says it is when the text is made, the program's own.)
        const who = p.player < 8 ? k(p.player) : p.player === CURRENT_PLAYER ? peek(k((0x6509b0 - DEATHS) / 4)) : null;
        part = !who ? null : p.kind === "name" && p.player < 8 ? { pre: [], body: [nameOf(p.player)] } : { pre: [], body: [set(PL, who), p.kind === "name" ? name() : colour()] };
      }
      else part = null;
      if (!part) return null;
      out.pre.push(...part.pre);
      out.body.push(...part.body);
    }
    return out;
  };
  /** A text made into a made text's block from its start; null when it is of a kind this does not make yet. */
  const make = (t: TextExpr, into: Made): Stmt[] | null => {
    const w = write(t);
    return w ? [...w.pre, ...begin(V(into.e)), ...w.body, ...finish(into)] : null;
  };
  /**
   * The block of a made text (or the scratch one) and its numbers: laid out once, at the program's start (a block never
   * moves), its address kept in a cell read where it is used.
   */
  const blocks = new Map<string, Made>();
  const blockOf = (m: Made): Stmt[] => {
    blocks.set(m.block, m);
    return [];
  };
  /** The text at `SE` cut to what fits where it is copied to, never inside a character: `SN`, the bytes of it. */
  const fit = (most: number): Stmt => fn(`fit${most}`, () => {
    const b = G("cutb"), e = G("cute"), o = G("cuto");
    // (Back from the first byte left out while that is one a character goes on with.)
    return [when(cmp(">", V(SN), k(most), true), [
      set(SN, k(most + 1)), set(b, k(0x80)),
      loop({ kind: "not", expr: starts(b) }, [add(SN, -1), set(e, bin("+", V(SE), bin(">>>", V(SN), k(2)))), set(o, bin("&", V(SN), k(3))), ...readByte(b, e, o)]),
    ])];
  });
  /** A made text copied to a place of `most` bytes and the 0 after them, cut to it: `to`, the place's EPD. */
  const copyInto = (from: { e: string; n: string; c: string }, to: NumExpr, most: number): Stmt[] => [
    set(SE, V(from.e)), set(SN, V(from.n)), set(SC, V(from.c)), fit(most), ...begin(to), copyText(), set(BLK, to), end(),
  ];
  /**
   * The strings the game reads again whenever it draws — the objectives, a leaderboard's label, a unit type's name — and
   * a transmission's, which are made into a block of their own (`TEXT_FIELD_BYTES`), which nothing else writes until the
   * action runs again: one for each such kind, since a player has one of it at a time, and one for each unit type; one
   * for each Transmission written in the script, since one may be waiting for another's time to be over.
   */
  const fieldBlocks = new Map<string, string>();
  const fieldBlock = (what: string): string => {
    const id = `@text.field.${what}`;
    fieldBlocks.set(id, `${id}@e`);
    return id;
  };
  /** A made text in such a block; null when it is of a kind this does not make. */
  const intoField = (t: TextExpr, block: string): Stmt[] | null => {
    const as = madeOf(t), body = as ? [] : make(t, SCRATCH);
    return body && [...blockOf(as ?? SCRATCH), ...body, ...copyInto(as ?? SCRATCH, V(fieldBlocks.get(block)!), TEXT_FIELD_BYTES)];
  };
  /** Whether a text is made while the game runs, in a way an action's own template (`Emitter.template`) does not hold. */
  const blockMade = (t: TextExpr | undefined): boolean => {
    switch (t?.kind) {
      case undefined: case "text": case "textOf": return false;
      case "textVar": return madeVars.has(t.id);
      case "textTernary": return blockMade(t.whenTrue) || blockMade(t.whenFalse) || t.whenTrue.kind === "template" || t.whenFalse.kind === "template";
      case "template": return !t.parts.every((p) => p.kind === "text" || p.kind === "number" || p.kind === "char");
      default: return true;
    }
  };
  /** Whether a text reads a variable. */
  const mentions = (x: unknown, id: string): boolean => {
    if (Array.isArray(x)) return x.some((y) => mentions(y, id));
    if (!x || typeof x !== "object") return false;
    const o = x as { kind?: string; id?: string; buffer?: string };
    if ((o.kind === "textVar" && o.id === id) || (o.kind === "built" && o.buffer === id)) return true;
    return Object.values(o).some((v) => v && typeof v === "object" && mentions(v, id));
  };
  /**
   * An array of texts the program makes is three arrays of numbers (the front end's): where each cell's text is, the
   * block it owns, its length in characters. Here each cell's text has a block of its own, laid out with the made
   * variables', its EPD in the first array as soon as the array is declared; the second holds its length in bytes.
   * An array that grows (`grows`, step 9: its three arrays the heap's, `heap.ts`) takes a block for a cell from a pool
   * of them the first time a text is stored there — its EPD then in the first array, 0 before — and gives it back
   * when the cell's text is let go of (popped, cut off, declared again).
   */
  /** `length`: of one that does not grow but is too long for a block a cell (`MOST_TEXT_CELLS`), which takes its blocks as one that grows does. */
  interface TextArray { addr: string; block: string; chars: string; cells: Made[]; grows?: boolean; length?: number }
  const textArrays = new Map<string, TextArray>();
  const findTextArrays = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(findTextArrays); return; }
    if (!x || typeof x !== "object") return;
    const o = x as { kind?: string; addr?: string; block?: string; chars?: string };
    if ((o.kind === "storeText" || o.kind === "textAt") && !textArrays.has(o.addr!)) {
      const a = arrayById.get(o.addr!);
      if (a && !a.dynamic && !a.slice && !a.through && a.length <= MOST_TEXT_CELLS) {
        textArrays.set(o.addr!, { addr: o.addr!, block: o.block!, chars: o.chars!, cells: Array.from({ length: a.length }, (_, i) => ({ e: `${o.addr}.${i}@e`, n: `${o.addr}.${i}@n`, c: `${o.addr}.${i}@c`, block: `${o.addr}.${i}@block` })) });
      }
      else if (a && a.dynamic && !a.slice && !a.through && a.task === undefined) textArrays.set(o.addr!, { addr: o.addr!, block: o.block!, chars: o.chars!, cells: [], grows: true });
      // (Longer: its cells' blocks from the pool, the first time a text is stored in each — the messages of the errors
      // a program's tasks end on, a cell a slot, which few of them ever hold.)
      else if (a && !a.dynamic && !a.slice && !a.through) textArrays.set(o.addr!, { addr: o.addr!, block: o.block!, chars: o.chars!, cells: [], grows: true, length: a.length });
    }
    for (const v of Object.values(o)) if (v && typeof v === "object") findTextArrays(v);
  };
  findTextArrays([program.body, program.functions ?? []]);
  const element = (array: string, index: NumExpr): NumExpr => ({ kind: "element", array, index, at: here });
  const store = (array: string, index: NumExpr, value: NumExpr): Stmt => ({ kind: "store", array, index, value, at: here, label: "" });
  /**
   * A cell of an array of texts as a made text to read: where it is and its lengths, read from the arrays. (A cell of
   * one that grows with no block yet, or past its end, is the pool's empty block.)
   */
  const cellOf = (t: Extract<TextExpr, { kind: "textAt" }>): { pre: Stmt[]; m: Made } | null => {
    const a = textArrays.get(t.addr);
    if (!a) return null;
    const at = fresh("at"), m: Made = { e: fresh("e"), n: fresh("n"), c: fresh("c"), block: "" };
    // (Past the end, or never given one: no text.)
    if (misses(t)) {
      m.may = true;
      return { pre: [dec(at, num(t.index)), dec(m.e, element(a.addr, V(at))), dec(m.n, element(a.block, V(at))), dec(m.c, element(a.chars, V(at))), when(cmp("==", V(m.e), k(0)), [...(a.grows ? [set(m.e, V(cellPool().empty))] : []), set(m.c, k(-1))])], m };
    }
    const where: Stmt[] = a.grows
      ? [dec(m.e, element(a.addr, V(at))), when(cmp("==", V(m.e), k(0)), [set(m.e, V(cellPool().empty))])]
      : [dec(m.e, element(a.addr, V(at)))];
    return { pre: [dec(at, num(t.index)), ...where, dec(m.n, element(a.block, V(at))), dec(m.c, element(a.chars, V(at)))], m };
  };
  /**
   * The pool the cells of arrays of texts that grow take their blocks from: `POOL_BLOCKS` blocks laid out once, one
   * after another, handed out from the bottom up and, given back, from a list of them; and a block of nothing for a cell
   * with no text. When none is left, the text stored is empty, and the game says so once (as the Python side does).
   */
  let pooled: { e: string; empty: string; count: string; next: string; said: string; free: string } | null = null;
  const cellPool = () => (pooled ??= { e: "@text.pool@e", empty: "@text.empty@e", count: G("pooln"), next: G("poolnext"), said: G("poolsaid"), free: "@text.free" });
  /** A block from the pool into `e` (0 when there is none, said once). */
  const takeBlock = (e: string): Stmt[] => {
    const P = cellPool();
    return [when(cmp("!=", V(P.count), k(0)), [add(P.count, -1), set(e, element(P.free, V(P.count)))], [
      when(cmp("<", V(P.next), k(POOL_BLOCKS), true), [set(e, bin("+", V(P.e), bin("*", V(P.next), k(BLOCK / 4)))), add(P.next, 1)], [
        set(e, k(0)),
        when(cmp("==", V(P.said), k(0)), [set(P.said, k(1)), { kind: "print", parts: [{ kind: "text", text: `\x06TrigScript: out of memory - a text could not be made (the programs' arrays and texts share ${HEAP_CELLS} cells).` }], to: CURRENT_PLAYER, position: "chat", at: here, label: "" } as Stmt]),
      ]),
    ])];
  };
  /** A block back to the pool's list. */
  const giveBack = (e: string): Stmt[] => { const P = cellPool(); return [store(P.free, V(P.count), V(e)), add(P.count, 1)]; };
  /** Whether a text reads a cell of an array of texts. */
  const readsArray = (x: unknown, addr: string): boolean => {
    if (Array.isArray(x)) return x.some((y) => readsArray(y, addr));
    if (!x || typeof x !== "object") return false;
    const o = x as { kind?: string; addr?: string };
    if (o.kind === "textAt" && o.addr === addr) return true;
    return Object.values(o).some((v) => v && typeof v === "object" && readsArray(v, addr));
  };
  /** One made text copied into another's block. */
  const copyBlock = (from: Made, into: Made): Stmt[] => [...begin(V(into.e)), ...writeMade(from), ...finish(into)];
  /** A made text equal to a known one (or not): its length, and each dword of the known one's bytes and 0 where it is. */
  const equalsKnown = (m: Made, text: string, op: CompareOp): BoolExpr => {
    // (Whether there is one, and whether one that may be none has characters in it, are its count of them.)
    if (text === NO_TEXT || (text === "" && m.may)) return cmp(op, V(m.c), k(text ? -1 : 0));
    // (After a made text's 0 its dword is 0s, as the known one's is here.)
    const b = [...enc.encode(text), 0];
    const items: BoolExpr[] = [cmp("==", V(m.n), k(b.length - 1))];
    for (let w = 0; 4 * w < b.length; w++) {
      const value = b.slice(4 * w, 4 * w + 4).reduce((n, x, j) => n + x * 2 ** (8 * j), 0);
      items.push({ kind: "cond", record: { location: 0, player: 0, amount: value, unitId: 0, comparison: 10, type: 15, resource: 0, flags: 0, mask: 0 }, epd: w ? bin("+", V(m.e), k(w)) : V(m.e) });
    }
    const both: BoolExpr = { kind: "and", items };
    return op === "==" ? both : { kind: "not", expr: both };
  };

  /**
   * The made text a `return` of the function or inlined call being rewritten makes its value into, and whether one
   * could not be made (the call is then refused whole: its result would be left empty without a word).
   */
  const results: { into?: Made; failed: boolean }[] = [];
  const recursive = new Set((program.functions ?? []).filter((f) => f.recursive).map((f) => f.id));
  /**
   * A call whose parameters or result are made texts: each such parameter made into its block before it (the call no
   * longer sets it), the call a statement whose `return`s make the result into its block. Null when one of them is not
   * a text this makes, or the function calls itself (its texts would need a block for each call).
   */
  const call = (c: Call): { pre: Stmt[]; result?: Made } | null => {
    if (c.fn && recursive.has(c.fn)) return null;
    const pre: Stmt[] = [];
    const params: Call["params"] = [];
    // (All of them worked out before any is set: one may be a call of the same function.)
    const inits = list(c.params.map((p) => p.init), pre, true);
    for (const [i, p] of c.params.entries()) {
      if (p.decl.kind !== "text") { params.push({ ...p, init: walk(inits[i]) as NumExpr }); continue; }
      const m = madeVars.get(p.decl.id);
      if (m) {
        const body = make(inits[i] as TextExpr, m);
        if (!body) return null;
        pre.push(...blockOf(m), ...body);
        continue;
      }
      const ch = idVars.has(p.decl.id) ? choice(inits[i] as TextExpr) : null;
      if (!ch) return null;
      pre.push({ kind: "declare", decl: { ...p.decl, kind: "number", text: undefined }, init: ch.expr, at: here, label: p.label });
    }
    // (A called function makes its text into its own result's block — one for the function, whichever call — so a call
    // of it reads that block; an inlined call has a result of its own, which its body's returns make.)
    const fnResult = c.fn ? (program.functions ?? []).find((f) => f.id === c.fn)?.result : undefined;
    const result = c.result?.kind === "text" ? madeVars.get(fnResult?.kind === "text" ? fnResult.decl.id : c.result.decl.id) : undefined;
    if (c.result?.kind === "text" && !result) return null;
    if (result) pre.push(...blockOf(result));
    results.push({ into: result, failed: false });
    const was = here;
    const body = c.fn ? c.body : stmts(c.body);
    here = was;
    if (results.pop()!.failed) return null;
    const { result: _, ...rest } = c;
    void _;
    pre.push({ kind: "call", call: { ...rest, params, body, ...(result ? {} : c.result ? { result: c.result } : {}) }, at: c.at, label: c.label } as Stmt);
    return { pre, ...(result ? { result } : {}) };
  };

  // What is read of a made text — a character, a search, a test, an order — by the run time's functions, each called
  // with its operands in the run time's variables, its answer in `RV`.
  const IDX = G("idx"), FE = G("fe"), FN = G("fn"), FROM = G("from"), OFF = G("off");
  /**
   * The number of character `IDX` of the made text at `SE`, or −1 past either end. Of one byte a character, its byte
   * `IDX` read where it is; any other walked: each byte that starts a character counted, the one at `IDX` decoded
   * from it and the bytes after it.
   */
  const code = (): Stmt => fn("code", () => {
    const ci = G("ci3"), more = G("more"), we = G("we"), wo = G("wo");
    const and = (n: number): NumExpr => bin("&", V(R.b), k(n));
    return [
      set(RV, k(-1)),
      when(cmp("==", V(SC), V(SN)), [
        when(all(cmp(">=", V(IDX), k(0)), cmp("<", V(IDX), V(SN))), [set(we, bin("+", V(SE), bin(">>>", V(IDX), k(2)))), set(wo, bin("&", V(IDX), k(3))), ...readByte(RV, we, wo)]),
      ], [
        ...reader(R, { e: V(SE) }), set(ci, k(-1)), set(more, k(-1)),
        loop(all(cmp("<", V(R.i), V(SN), true), cmp("!=", V(more), k(0))), [
          ...next(R),
          when(starts(R.b), [
            add(ci, 1),
            when(cmp("==", V(ci), V(IDX)), [
              when(cmp("<", V(R.b), k(0x80), true), [set(RV, V(R.b)), set(more, k(0))], [
                when(cmp(">=", V(R.b), k(0xf0), true), [set(RV, and(7)), set(more, k(3))], [
                  when(cmp(">=", V(R.b), k(0xe0), true), [set(RV, and(15)), set(more, k(2))], [set(RV, and(31)), set(more, k(1))]),
                ]),
              ]),
            ]),
          ], [when(cmp(">=", V(more), k(1)), [set(RV, bin("+", bin("*", V(RV), k(64)), and(63))), add(more, -1)])]),
        ]),
      ]),
    ];
  });
  /**
   * Whether the `FN` bytes of the made text at `FE` are at byte `OFF` of the one at `SE` (1 or 0): the two read side
   * by side until it ends or a byte differs.
   */
  const T: Reader = { se: G("te"), so: G("to"), i: G("ti"), b: G("tb") }, F: Reader = { se: G("fe2"), so: G("fo"), i: G("fi"), b: G("fb") };
  const prefix = (): Stmt => fn("prefix", () => [
    set(T.se, bin("+", V(SE), bin(">>>", V(OFF), k(2)))), set(T.so, bin("&", V(OFF), k(3))), set(T.i, k(0)),
    ...reader(F, { e: V(FE) }), set(RV, k(1)),
    loop(all(cmp("<", V(F.i), V(FN), true), cmp("==", V(RV), k(1))), [...next(F), ...next(T), when(cmp("!=", V(T.b), V(F.b)), [set(RV, k(0))])]),
  ]);
  /**
   * The place in characters of the first match of the made text at `FE` in the one at `SE`, at or after character
   * `FROM`, or −1: at each byte that starts a character from there, `prefix` asked. (Nothing is found where it is
   * looked for from, or at the end when that is past it, as JavaScript's indexOf.)
   */
  const find = (): Stmt => fn("find", () => {
    const ci = G("ci4"), at = G("at4"), found = G("found");
    return [
      set(FROM, { kind: "intrinsic", name: "max", args: [V(FROM), k(0)], at: here, label: "" } as NumExpr), set(found, k(-1)),
      when(cmp("==", V(FN), k(0)), [set(found, { kind: "intrinsic", name: "min", args: [V(FROM), V(SC)], at: here, label: "" } as NumExpr)], [
        ...reader(R, { e: V(SE) }), set(ci, k(0)),
        loop(all(cmp("<", V(R.i), V(SN), true), cmp("<", V(found), k(0))), [
          set(at, V(R.i)),
          ...readByte(R.b, R.se, R.so),
          when(all(cmp(">=", V(ci), V(FROM)), starts(R.b)), [set(OFF, V(at)), prefix(), when(cmp("==", V(RV), k(1)), [set(found, V(ci))])]),
          ...next(R),
          when(starts(R.b), [add(ci, 1)]),
        ]),
      ]),
      set(RV, V(found)),
    ];
  });
  /** The made texts at `SE` and `FE` compared byte by byte (UTF-8's order of bytes is its characters'): below 0, 0, above. */
  const order = (): Stmt => fn("order", () => [
    ...reader(R, { e: V(SE) }), ...reader(F, { e: V(FE) }), set(RV, k(0)),
    loop(cmp("==", V(RV), k(0)), [
      ...next(R), ...next(F),
      when(cmp("!=", V(R.b), V(F.b)), [set(RV, bin("-", V(R.b), V(F.b)))], [when(cmp("==", V(R.b), k(0)), [{ kind: "break", at: here, label: "" } as Stmt])]),
    ]),
  ]);
  const operands = (t: Looked): Stmt[] => [set(SE, t.e), set(SN, t.n), set(SC, t.c)];
  const needle = (t: Looked): Stmt[] => [set(FE, t.e), set(FN, t.n)];
  /**
   * `find` from `from` of the made text at `FE` in a known one with characters of one byte in it: a function of its
   * own, which reads the place of a text of one byte (a character, `"0123456789".indexOf(ch)`) from a table by its
   * code, from the lowest of the known text's to the highest. Any other goes the long way. Null: no such character.
   */
  const findIn = (text: string, from: number): Stmt | null => {
    const places = new Map<number, number>();
    for (const [i, c] of chars(text).entries()) if (i >= from && c.codePointAt(0)! < 0x80 && !places.has(c.codePointAt(0)!)) places.set(c.codePointAt(0)!, i);
    if (!places.size) return null;
    const lo = Math.min(...places.keys()), hi = Math.max(...places.keys()), key = `${from} ${text}`;
    if (!alphabets.has(key)) alphabets.set(key, alphabets.size);
    return fn(`findIn${alphabets.get(key)}`, () => {
      const table = cells(Array.from({ length: hi - lo + 1 }, (_, i) => places.get(lo + i) ?? -1), ranged(bin("-", V(R.b), k(lo)), 0, hi - lo), here).expr;
      return [when(cmp("==", V(FN), k(1)), [
        set(RV, k(-1)), pointAt(V(FE)), set(R.b, peek(AT_CURRENT, 0xff)), pointAt(V(ME)),
        when(all(cmp(">=", V(R.b), k(lo)), cmp("<=", V(R.b), k(hi))), [set(RV, table)]),
      ], [...operands(keptText(text)), set(FROM, k(from)), find()])];
    });
  };
  const alphabets = new Map<string, number>();
  /**
   * A text to look into, whatever it is: a known one in a block that holds it from the start; one of several known
   * ones where the one it is is, by a test of which it is, or, read at a value, by tables of where each is in one
   * block of them all and of its lengths; a made variable as it is; anything else made into a block of its own first
   * (`pre`).
   */
  const looked = (t: TextExpr, pre: Stmt[]): Looked | null => {
    const c = choice(t);
    if (c?.texts.length === 1) {
      if (once(c.expr)) pre.push(dec(fresh("pick"), c.expr));
      return keptText(c.texts[0]);
    }
    const read = c?.list ?? c?.over;
    if (c && read && read.results.length > FEW_READ && read.results.length <= MOST_CELLS) {
      // (Each text once, from a dword's start.)
      const i = fresh("at"), starts = new Map<string, number>();
      let all = "";
      for (const text of read.results.map(wholeText)) if (!starts.has(text)) { starts.set(text, enc.encode(all).length / 4); all += text + "\0".repeat(4 - (enc.encode(text).length & 3)); }
      const of = (f: (text: string) => number) => cells(read.results.map(f), V(i), here).expr;
      const e = fresh("e"), n = fresh("n"), c = fresh("c");
      pre.push(dec(i, read.index), dec(e, bin("+", keptText(all).e, of((text) => starts.get(wholeText(text))!))), dec(n, of((text) => enc.encode(wholeText(text)).length)), dec(c, of(counted)));
      return { e: V(e), n: V(n), c: V(c), ...(read.results.includes(NO_TEXT) || misses(t) ? { may: true } : {}) };
    }
    if (c) {
      const pick = fresh("pick"), m: Made = { e: fresh("e"), n: fresh("n"), c: fresh("c"), block: "" };
      const each = c.texts.map((text) => { const x = keptText(text); return [set(m.e, x.e), set(m.n, x.n), set(m.c, x.c)]; });
      let rest = each[each.length - 1];
      for (let j = each.length - 2; j >= 0; j--) rest = [when(cmp("==", V(pick), pool.id(c.texts[j])), each[j], rest)];
      pre.push(dec(pick, c.expr), dec(m.e, k(0)), dec(m.n, k(0)), dec(m.c, k(0)), ...rest);
      return { e: V(m.e), n: V(m.n), c: V(m.c), ...(c.texts.includes(NO_TEXT) ? { may: true } : {}) };
    }
    const src = source(t);
    if (src) pre.push(...src.pre);
    return src && { e: V(src.m.e), n: V(src.m.n), c: V(src.m.c), ...(src.m.may ? { may: true } : {}) };
  };
  /**
   * Whether a number or a test of texts known when built is one worked out when built (`num`, `bool`): asked of them,
   * and what they made for the answer — tables, texts' numbers in the pool — taken out again.
   */
  const worked = (o: { kind?: string }): boolean => {
    const back = pool.mark(), count = arrays.length, was = n;
    const can = (NUMS.has(o.kind!) ? num(o as NumExpr) : bool(o as BoolExpr)) !== o;
    back();
    for (const a of arrays.splice(count)) arrayById.delete(a.id);
    n = was;
    return can;
  };
  /**
   * A number or a test of texts that are not all known when built, or not worked out when built, worked out by
   * statements before the statement it is in: its value then a variable. Null when it is not one of those, or one of
   * its texts is not made by this. (What is in it is worked out already, `hoist`, and calls nothing.)
   */
  const measured = (o: Record<string, unknown>, pre: Stmt[]): NumExpr | BoolExpr | null => {
    if (["of", "find", "left", "right"].every((f) => !o[f] || choice(o[f] as TextExpr)) && worked(o)) return o as unknown as NumExpr;
    const out = fresh("v");
    const answer = (stmts: Stmt[]): NumExpr => { pre.push(...stmts, dec(out, V(RV))); return V(out); };
    switch (o.kind) {
      case "textLength": { const m = looked(o.of as TextExpr, pre); return m && atLeast0(m.c, m.may); }
      case "textCode": {
        const m = looked(o.of as TextExpr, pre);
        if (!m) return null;
        return answer([...operands(m), set(IDX, num(o.index as NumExpr)), code()]);
      }
      case "textIndexOf": case "textTest": {
        const known = knownOf(choice(o.of as TextExpr)), test = o.test as Extract<BoolExpr, { kind: "textTest" }>["test"] | undefined;
        const from = o.from ? evaluate(o.from as NumExpr, new Map()) : 0;
        if (known !== undefined && from !== undefined && !choice(o.find as TextExpr) && (!test || test === "includes")) {
          // (A made text in a known one: a character's place from a table.)
          const f = looked(o.find as TextExpr, pre), quick = f && findIn(known, Math.max(0, from));
          if (!f) return null;
          const at = answer(quick ? [...needle(f), quick] : [...operands(keptText(known)), ...needle(f), set(FROM, k(from)), find()]);
          return test ? cmp(">=", at, k(0)) : at;
        }
        const m = looked(o.of as TextExpr, pre), f = m && looked(o.find as TextExpr, pre);
        if (!m || !f) return null;
        if (!test) return answer([...operands(m), ...needle(f), set(FROM, o.from ? num(o.from as NumExpr) : k(0)), find()]);
        if (test === "includes") return cmp(">=", answer([...operands(m), ...needle(f), set(FROM, k(0)), find()]), k(0));
        // (Where it would start: 0, or the text's length less the other's, in bytes; nothing when it is longer.)
        const off = test === "startsWith" ? k(0) : bin("-", m.n, f.n);
        pre.push(dec(out, k(0)), when(cmp(">=", m.n, f.n, true), [...operands(m), ...needle(f), set(OFF, off), prefix(), set(out, V(RV))]));
        return cmp("==", V(out), k(1));
      }
      case "textCompare": {
        let e = o as unknown as Extract<BoolExpr, { kind: "textCompare" }>;
        const more = e.op === ">" && e.right.kind === "text" && e.right.text === "";
        if (more && !misses(e.left)) e = { ...e, op: "!=" };
        // (A made variable the same as a known text, or not: one condition a dword, `equalsKnown`.)
        const known = (t: TextExpr) => knownOf(choice(t));
        const mv = (t: TextExpr) => !!madeOf(t);
        if ((e.op === "==" || e.op === "!=") && ((mv(e.left) && known(e.right) !== undefined) || (mv(e.right) && known(e.left) !== undefined))) return e;
        if (more && e.op === ">" && madeOf(e.left)) return e;
        const a = looked(e.left, pre), b = a && looked(e.right, pre);
        if (!a || !b) return null;
        // (Whether there is one, or characters in it.)
        const asked = (t: TextExpr) => t.kind === "text" && t.text === NO_TEXT;
        if (asked(e.left) || asked(e.right)) return cmp(e.op, asked(e.left) ? b.c : a.c, k(-1));
        if (more && e.op === ">") return cmp(">", a.c, k(0));
        const same = cmp(e.op, answer([set(SE, a.e), set(FE, b.e), order()]), k(0));
        // (None has no characters, as the empty text has none, and is not the same.)
        return (a.may || b.may) && (e.op === "==" || e.op === "!=") ? { kind: e.op === "==" ? "and" : "or", items: [same, cmp(e.op, a.c, b.c)] } : same;
      }
      default: return null;
    }
  };

  // ── In what order ──
  //
  // What is worked out by statements before the statement it is in — a text looked into, a call that is handed or gives
  // a text — is worked out sooner than what stands to its left in the script, and whether or not its side of a `?:`,
  // `&&` or `||` is taken. So, where it matters: what stands to the left is put in variables first (`list`), and what
  // is on a side is worked out inside that side (`sides`). It matters when one changes what the other reads.

  /** What a piece of the script reads and writes, as far as that says whether two may change places. */
  interface Effects { reads: Set<string>; writes: Set<string>; stops: boolean; /** It lets the frame go, and other tasks run meanwhile: whatever is read may change. */ waits: boolean }
  const ofFunction = new Map<string, Effects>();
  const effects = (x: unknown, inside?: Set<string>): Effects => {
    const out: Effects = { reads: new Set(), writes: new Set(), stops: false, waits: false }, own = new Set<string>();
    const look = (y: unknown): void => {
      if (Array.isArray(y)) { y.forEach(look); return; }
      if (!y || typeof y !== "object") return;
      const o = y as Record<string, unknown>, kind = o.kind as string;
      for (const d of [o.decl, o.was] as (VarDecl | undefined)[]) if (typeof d?.id === "string") own.add(d.id);
      if (typeof o.target === "string") out.writes.add(o.target);
      if (typeof o.handle === "string") out.writes.add(o.handle);
      if (typeof o.buffer === "string") (kind === "built" ? out.reads : out.writes).add(o.buffer);
      if (kind === "var" || kind === "textVar" || kind === "unitVar") {
        // (A made text by its lengths and where it is, `@c`: by the text's own name.)
        out.reads.add((o.id as string).replace(/@[enc]$/, ""));
        // (A scratch variable a table is made of what it was set to: `through`.)
        if (temps.has(o.id as string)) look(temps.get(o.id as string));
      }
      else if (CELL_READS.has(kind) && !arrayById.get(o.array as string)?.values) out.reads.add("#cells");
      if (CELL_WRITES.has(kind)) out.writes.add("#cells");
      if (GAME_READS.has(kind)) out.reads.add("#game");
      // (What the statements of a program do to the game; a print only says something.)
      if (kind === "print" || kind === "showText") out.writes.add("#said");
      else if (kind === "edge" || GAME_WRITES.has(kind)) out.writes.add("#game");
      if (kind === "throw" || kind === "sleep" || kind === "parallel") out.stops = true;
      if (kind === "sleep" || kind === "parallel") out.waits = true;
      const call = o.call as Call | undefined;
      if (call?.saves) out.stops = true;
      // (What a called function does, once for each: what it calls in turn is looked at with it.)
      if (call?.fn && !inside?.has(call.fn)) {
        const f = program.functions?.find((g) => g.id === call.fn);
        if (inside) { inside.add(call.fn); look(f); }
        else {
          if (!ofFunction.has(call.fn)) ofFunction.set(call.fn, effects(f, new Set([call.fn])));
          const e = ofFunction.get(call.fn)!;
          e.reads.forEach((r) => out.reads.add(r));
          e.writes.forEach((w) => out.writes.add(w));
          out.stops ||= e.stops;
          out.waits ||= e.waits;
        }
      }
      for (const [key, v] of Object.entries(o)) if (v && typeof v === "object" && key !== "at" && key !== "record" && key !== "decl" && key !== "was") look(v);
    };
    look(x);
    for (const f of [...(inside ?? [])].map((id) => program.functions?.find((g) => g.id === id))) for (const d of f?.params ?? []) own.add(d.id);
    for (const id of own) { out.reads.delete(id); out.writes.delete(id); }
    return out;
  };
  /** Whether two pieces of the script may not change places: one writes what the other reads or writes, or never comes back from. */
  const clash = (a: Effects, b: Effects): boolean => {
    const meets = (x: Set<string>, y: Set<string>) => [...x].some((id) => y.has(id));
    return meets(a.writes, b.reads) || meets(a.writes, b.writes) || meets(a.reads, b.writes) || (a.stops && (b.stops || b.writes.size > 0)) || (b.stops && a.writes.size > 0) || (a.waits && b.reads.size > 0) || (b.waits && a.reads.size > 0);
  };

  /** Why the program is not rewritten: something that would be worked out in the wrong order. */
  let refused: string | undefined;
  const refuse = (why: string) => { refused ??= `${why}${refusedAt(here)}`; };
  const kindOf = (e: { kind?: string }): "number" | "boolean" | "unit" | "text" => {
    const o = e as Record<string, unknown>;
    if (isTextExpr(e as { kind: string })) return "text";
    switch (e.kind) {
      case "const": return typeof o.value === "boolean" ? "boolean" : "number";
      case "var": return decls.get(o.id as string)?.kind === "boolean" ? "boolean" : "number";
      case "element": case "pop": return arrayById.get(o.array as string)?.kind ?? "number";
      case "ternary": return kindOf(o.whenTrue as object);
      case "call": return (o.call as Call).result?.kind ?? "number";
      default: return BOOL_KINDS.has(e.kind!) ? "boolean" : isUnitExpr(e as UnitExpr) ? "unit" : "number";
    }
  };
  const resultOf = (c: Call): NumExpr | BoolExpr | UnitExpr => ({ kind: c.result!.kind === "unit" ? "unitVar" : "var", id: c.result!.decl.id });
  const truth = (e: BoolExpr): NumExpr => ({ kind: "ternary", cond: bool(e), whenTrue: k(1), whenFalse: k(0), at: here, label: "" });
  /** A value as it is now, kept in a variable (`pre`): what is read of it from then on. */
  const keep = (x: unknown, pre: Stmt[]): unknown => {
    if (Array.isArray(x)) return x.map((y) => keep(y, pre));
    if (!x || typeof x !== "object") return x;
    const e = x as { kind?: string };
    if (!isExpr(e)) return Object.fromEntries(Object.entries(x).map(([key, v]) => [key, NOT_VALUES.has(key) ? v : keep(v, pre)]));
    const { reads, writes } = effects(e);
    if (!writes.size && !acts(e) && [...reads].every((id) => id.startsWith("@text."))) return e;
    // (A call: a statement, and its result read from then on.)
    const call = e.kind === "call" ? (e as { call: Call }).call : undefined;
    // (One that only keeps a value and gives it, the front end's `twice`: the variable it is kept in.)
    const [first, last] = call && !call.fn && !call.params.length && call.body.length === 2 ? call.body : [];
    if (first?.kind === "declare" && last?.kind === "return" && last.value?.kind === "var" && last.value.id === first.decl.id) { pre.push(...stmts([first])); return last.value; }
    // (One that is a single `return` of a number stays a value: the emitter puts what it gives in its place.)
    const does = (call?.fn ? (program.functions ?? []).find((f) => f.id === call.fn)?.body : call?.body)?.filter((x) => x.kind !== "remark");
    const plain = call?.result?.kind === "number" && does?.length === 1 && does[0].kind === "return";
    if (call?.result && !plain) { pre.push(walk({ kind: "call", call, at: call.at, label: call.label }) as Stmt); return resultOf(call); }
    const id = fresh("part");
    switch (kindOf(e)) {
      case "number": pre.push(dec(id, num(e as NumExpr))); return V(id);
      case "boolean": pre.push(dec(id, truth(e as BoolExpr))); return cmp("!=", V(id), k(0));
      case "unit": pre.push({ kind: "declare", decl: { id, name: "(unit)", kind: "unit", shared: false, at: here }, init: walk(e) as UnitExpr, at: here, label: "" }); return { kind: "unitVar", id };
      case "text": {
        const t = e as TextExpr;
        if (t.kind === "textOf") return { ...t, index: keep(t.index, pre) };
        // (Texts known when built, chosen among: the choice's number kept, its texts the new variable's.)
        const c = choice(t);
        if (c) { pre.push(dec(id, c.expr)); idVars.set(id, new Set(c.texts)); return { kind: "textVar", id }; }
        const m = temp(misses(t)), body = make(t, m);
        if (!body) { refuse("a text with a call after it that may change it: keep the text in a variable of its own first"); return t; }
        pre.push(...blockOf(m), ...body);
        madeVars.set(m.block, m);
        return { kind: "textVar", id: m.block };
      }
    }
  };

  /**
   * Values worked out one after another, each hoisted: what one needs done first is done after what stands before it
   * and may not wait. `calm`: every call in them, and whatever else does something as it is worked out, is done first
   * too (the values are a text's, which is written, or looked into, at one place of the program's a call may use too).
   */
  const list = (values: unknown[], pre: Stmt[], calm: boolean): unknown[] => {
    const out: unknown[] = [];
    for (const x of values) {
      const was = here, p: Stmt[] = [], y = hoist(x, p, calm);
      here = was;
      if (p.length) {
        const kept = [effects(x)], keeps = new Set<number>();
        for (let j = out.length - 1; j >= 0; j--) {
          const e = effects(out[j]);
          if (kept.some((other) => clash(e, other))) { keeps.add(j); kept.push(e); }
        }
        for (const [j, e] of out.entries()) if (keeps.has(j)) out[j] = keep(e, pre);
        pre.push(...p);
      }
      out.push(y);
    }
    return out;
  };
  /** What is in an expression, or in a statement but for its lists of statements (rewritten as theirs), hoisted. */
  const fields = (o: object, pre: Stmt[], calm = false): object => {
    const keys = Object.keys(o).filter((key) => { const v = (o as Record<string, unknown>)[key]; return v && typeof v === "object" && !NOT_VALUES.has(key); });
    const values = list(keys.map((key) => (o as Record<string, unknown>)[key]), pre, calm);
    return { ...o, ...Object.fromEntries(keys.map((key, i) => [key, values[i]])) };
  };

  /**
   * `?:`, `&&` and `||`: what a side needs done first done inside that side, when it does something — as `if`s, the
   * answer in a variable — or reads what the parts before it change. What only looks at texts is done before the whole.
   */
  const sides = (o: { kind?: string }, pre: Stmt[], calm: boolean): unknown => {
    const inside = (before: unknown, x: unknown, p: Stmt[]) => p.length > 0 && (acts(x) || clash(effects(before), effects(x)));
    const hoisted = (x: unknown, still = calm) => { const p: Stmt[] = []; return { x, p, e: hoist(x, p, still) }; };
    if (o.kind === "and" || o.kind === "or") {
      const items = (o as { items: BoolExpr[] }).items.map((x) => hoisted(x));
      if (!items.some((s, i) => i > 0 && inside(items.slice(0, i).map((b) => b.e), s.x, s.p))) {
        for (const s of items) pre.push(...s.p);
        return { ...o, items: items.map((s) => s.e) };
      }
      // (Every part so: the answer is that of the last. The parts that need nothing done first with the one before them.)
      const v = fresh("side"), and = o.kind === "and";
      let then = [set(v, k(and ? 1 : 0))];
      for (let last = items.length - 1; last >= 0;) {
        let first = last;
        while (first > 0 && !items[first].p.length) first--;
        const parts = items.slice(first, last + 1).map((s) => bool(s.e as BoolExpr));
        const test: BoolExpr = parts.length === 1 ? parts[0] : { kind: o.kind, items: parts };
        then = [...items[first].p, when(and ? test : { kind: "not", expr: test }, then)];
        last = first - 1;
      }
      pre.push(dec(v, k(and ? 0 : 1)), ...then);
      return cmp("!=", V(v), k(0));
    }
    const t = o as Extract<NumExpr, { kind: "ternary" }>, text = o.kind === "textTernary";
    const cond = hoisted(t.cond, calm || text), yes = hoisted(t.whenTrue), no = hoisted(t.whenFalse);
    if (!inside(cond.e, yes.x, yes.p) && !inside(cond.e, no.x, no.p)) {
      pre.push(...cond.p, ...yes.p, ...no.p);
      return { ...o, cond: cond.e, whenTrue: yes.e, whenFalse: no.e };
    }
    const v = fresh("side"), test = bool(cond.e as BoolExpr);
    if (text) {
      const a = choice(yes.e as TextExpr), b = choice(no.e as TextExpr), texts = new Set([...(a?.texts ?? []), ...(b?.texts ?? [])]);
      if (a && b && texts.size <= MOST_CHOICES) {
        pre.push(...cond.p, dec(v, k(0)), when(test, [...yes.p, set(v, a.expr)], [...no.p, set(v, b.expr)]));
        idVars.set(v, texts);
        return { kind: "textVar", id: v };
      }
      const m = temp(misses(yes.e as TextExpr) || misses(no.e as TextExpr)), left = make(yes.e as TextExpr, m), right = make(no.e as TextExpr, m);
      if (!left || !right) { refuse("a ?: of texts with a call in one side: write it as an if and an else"); return o; }
      pre.push(...cond.p, ...blockOf(m), when(test, [...yes.p, ...left], [...no.p, ...right]));
      madeVars.set(m.block, m);
      return { kind: "textVar", id: m.block };
    }
    const truths = kindOf(t) === "boolean", value = (e: unknown) => set(v, truths ? truth(e as BoolExpr) : num(e as NumExpr));
    pre.push(...cond.p, dec(v, k(0)), when(test, [...yes.p, value(yes.e)], [...no.p, value(no.e)]));
    return truths ? cmp("!=", V(v), k(0)) : V(v);
  };

  /**
   * An expression whose texts are only made to be looked at — a call's result, a text compared or measured — with them
   * made first (`pre`), each into a block of its own, and looked at there. (`calm`: `list`.)
   */
  const hoist = (x: unknown, pre: Stmt[], calm = false): unknown => {
    if (Array.isArray(x)) return list(x, pre, calm);
    if (!x || typeof x !== "object") return x;
    const o = x as { kind?: string };
    if (o.kind === "textCall") {
      const c = (o as Extract<TextExpr, { kind: "textCall" }>).call;
      const r = call(c);
      if (!r?.result) return o;
      pre.push(...r.pre);
      const id = [...madeVars].find(([, m]) => m === r.result)![0];
      // (A called function's result block is the function's, one for every call: what this call gave is copied into a
      // block of its own before another call of it — `${f(a)} and ${f(b)}` — writes the block again.)
      if (c.fn) {
        const m = temp(r.result.may);
        const body = make({ kind: "textVar", id }, m);
        if (body) { pre.push(...blockOf(m), ...body); madeVars.set(m.block, m); return { kind: "textVar", id: m.block }; }
      }
      return { kind: "textVar", id };
    }
    // (A call of a number, a condition or a unit with texts among its parameters: a statement first, its result read after.)
    const c = (o as { call?: Call }).call;
    if (o.kind === "call" && c?.params.some((p) => p.decl.kind === "text") && c.result && c.result.kind !== "text") {
      const r = call(c);
      if (!r) return o;
      pre.push(...r.pre);
      return resultOf(c);
    }
    let out: unknown;
    if (o.kind === "ternary" || o.kind === "textTernary" || o.kind === "and" || o.kind === "or") out = sides(o, pre, calm);
    else {
      const looks = NUMS.has(o.kind!) || BOOLS.has(o.kind!), text = !!o.kind && isTextExpr(o as { kind: string });
      out = fields(o, pre, calm || looks || text);
      // (A made variable's length, and a made text against a known one, need no statements: `num`, `bool`.)
      if (looks && !(o.kind === "textLength" && madeOf((out as { of: TextExpr }).of))) out = measured(out as Record<string, unknown>, pre) ?? out;
    }
    return calm && ACTS.has((out as { kind: string }).kind) && isExpr(out as object) && !isTextExpr(out as { kind: string }) ? keep(out, pre) : out;
  };

  const stmts = (body: Stmt[]): Stmt[] => body.flatMap((s) => {
    // (A text call where a text is only looked at: made first. In a `while`'s test, which is asked again and again, the
    // loop asks it at the top of its body: `while (true) { …; if (!test) break; … }`.)
    if (s.kind === "while") {
      if ("at" in s && s.at) here = s.at;
      const pre: Stmt[] = [];
      const cond = hoist(s.cond, pre) as BoolExpr;
      if (!pre.length) return stmt(s);
      return [{ ...s, cond: { kind: "const", value: true }, body: [...pre, when({ kind: "not", expr: bool(cond) }, [{ kind: "break", at: here, label: "" } as Stmt]), ...stmts(s.body)] }];
    }
    // (A `do`'s test is asked at every turn's end: what it needs made first goes before it there, `before`, where a
    // `continue` lands too. A `for`'s, at the top of each turn, as a `while`'s.)
    if (s.kind === "do") {
      if ("at" in s && s.at) here = s.at;
      const pre: Stmt[] = [];
      const cond = hoist(s.cond, pre) as BoolExpr;
      if (!pre.length) return stmt(s);
      return [{ ...s, cond: bool(cond), before: [...(s.before ?? []), ...pre], body: stmts(s.body) }];
    }
    if (s.kind === "for") {
      if (!s.cond) return stmt(s);
      if ("at" in s && s.at) here = s.at;
      const pre: Stmt[] = [];
      const cond = hoist(s.cond, pre) as BoolExpr;
      if (!pre.length) return stmt(s);
      return [{ ...s, cond: undefined, body: [...pre, when({ kind: "not", expr: bool(cond) }, [{ kind: "break", at: here, label: "" } as Stmt]), ...stmts(s.body)], update: stmts(s.update) }];
    }
    const pre: Stmt[] = [];
    // (A printed text is written at one place, as any made one; so is an action's, whose other fields may call a
    // function that writes there too.)
    const t = fields(s, pre, s.kind === "print" || s.kind === "buildText" || (s.kind === "action" && blockMade(s.text))) as Stmt;
    return [...pre, ...stmt(t)];
  });
  /** How many cells an array of made texts has: fixed, or its length as it is. */
  const lengthOf = (a: { addr: string; length?: number }): NumExpr => (a.length !== undefined ? k(a.length) : ({ kind: "length", array: a.addr, at: here } as NumExpr));
  const stmt = (s: Stmt): Stmt[] => {
    if ("at" in s && s.at) here = s.at;
    switch (s.kind) {
      case "return": {
        const top = results[results.length - 1];
        if (!top?.into || !s.value || !isTextExpr(s.value as { kind: string })) break;
        const body = make(s.value as TextExpr, top.into);
        if (!body) { top.failed = true; return [walk(s) as Stmt]; }
        return [...body, { kind: "return", at: s.at, label: s.label }];
      }
      case "declare": {
        if (s.decl.temp && s.decl.kind === "number" && readsOf(s.init as NumExpr)) temps.set(s.decl.id, s.init as NumExpr);
        if (madeVars.has(s.decl.id)) {
          const m = madeVars.get(s.decl.id)!;
          const body = make(s.init as TextExpr, m);
          return body ? [...blockOf(m), ...body] : [walk(s) as Stmt];
        }
        if (s.decl.kind !== "text" || !idVars.has(s.decl.id)) break;
        const c = choice(s.init as TextExpr);
        if (!c) break;
        return [{ ...s, decl: { ...s.decl, kind: "number", text: undefined }, init: c.expr }];
      }
      case "assignText": {
        if (madeVars.has(s.target)) {
          // Into its own block, unless the text reads the variable: then made in the scratch block and copied over.
          const m = madeVars.get(s.target)!;
          if (!mentions(s.value, s.target)) return make(s.value, m) ?? [walk(s) as Stmt];
          const body = make(s.value, SCRATCH);
          return body ? [...blockOf(SCRATCH), ...body, ...copyBlock(SCRATCH, m)] : [walk(s) as Stmt];
        }
        if (!idVars.has(s.target)) break;
        const c = choice(s.value);
        if (!c) break;
        return [{ kind: "assign", target: s.target, value: c.expr, at: s.at, label: s.label }];
      }
      case "print": return print(s);
      case "declareArray": {
        // An array of texts' first array: each cell where its text's block is.
        const a = textArrays.get(s.array);
        if (!a) break;
        return [walk(s) as Stmt, ...a.cells.flatMap((m, i) => [...blockOf(m), store(a.addr, k(i), V(m.e))])];
      }
      case "storeText": {
        // Made into the cell's block (through the scratch block when it reads the array), its lengths into the arrays;
        // past the array's end, nothing, as a store of a number.
        const a = textArrays.get(s.addr);
        const w = a ? write(s.value) : null;
        if (!a || !w) break;
        if (a.grows) {
          // (A cell of an array that grows: its block taken from the pool the first time; none left, an empty text.)
          const at = fresh("at"), into: Made = { e: fresh("e"), n: fresh("n"), c: fresh("c"), block: "" };
          const reads = readsArray(s.value, a.addr);
          const made = reads ? [...blockOf(SCRATCH), ...w.pre, ...begin(V(SCRATCH.e)), ...w.body, ...finish(SCRATCH)] : w.pre;
          const fill = reads ? copyBlock(SCRATCH, into) : [...begin(V(into.e)), ...w.body, ...finish(into)];
          return [dec(at, num(s.index)), ...made, when(cmp("<", V(at), lengthOf(a), true), [
            dec(into.e, element(a.addr, V(at))), dec(into.n, k(0)), dec(into.c, k(0)),
            when(cmp("==", V(into.e), k(0)), [...takeBlock(into.e), store(a.addr, V(at), V(into.e))]),
            when(cmp("!=", V(into.e), k(0)), fill),
            store(a.block, V(at), V(into.n)), store(a.chars, V(at), V(into.c)),
          ])];
        }
        const at = fresh("at"), into: Made = { e: fresh("e"), n: fresh("n"), c: fresh("c"), block: "" };
        const cell = [dec(into.e, element(a.addr, V(at))), dec(into.n, k(0)), dec(into.c, k(0))];
        const lengths = [store(a.block, V(at), V(into.n)), store(a.chars, V(at), V(into.c))];
        if (readsArray(s.value, a.addr)) {
          return [dec(at, num(s.index)), ...blockOf(SCRATCH), ...w.pre, ...begin(V(SCRATCH.e)), ...w.body, ...finish(SCRATCH), when(cmp("<", V(at), k(a.cells.length), true), [...cell, ...copyBlock(SCRATCH, into), ...lengths])];
        }
        return [dec(at, num(s.index)), ...w.pre, when(cmp("<", V(at), k(a.cells.length), true), [...cell, ...begin(V(into.e)), ...w.body, ...finish(into), ...lengths])];
      }
      case "releaseText": {
        // (A cell's block is its own for good: nothing to give back. A cell of an array that grows gives its pool's back.)
        const a = [...textArrays.values()].find((x) => x.block === s.block);
        if (a?.grows) {
          const at = fresh("at"), e = fresh("e");
          return [dec(at, num(s.index)), when(cmp("<", V(at), lengthOf(a), true), [
            dec(e, element(a.addr, V(at))),
            when(cmp("!=", V(e), k(0)), [...giveBack(e), store(a.addr, V(at), k(0))]),
            store(a.block, V(at), k(0)), store(a.chars, V(at), k(0)),
          ])];
        }
        // (Of an array nothing puts a text in or reads one from: there is none to give back.)
        if (a || !arrayById.get(s.block)?.across) return [];
        break;
      }
      case "buildText": {
        // Into its buffer from its start, or on from its end: the cursor where its bytes and characters end.
        const m = bufferOf(s.buffer);
        if (mentions(s.parts, s.buffer)) break;
        const w = writeParts(s.parts);
        if (!w) break;
        const resume = [set(CE, bin("+", V(m.e), bin(">>>", V(m.n), k(2)))), set(CO, bin("&", V(m.n), k(3))), set(CN, V(m.n)), set(CC, V(m.c))];
        return [...blockOf(m), ...w.pre, ...(s.reset ? begin(V(m.e)) : resume), ...w.body, ...finish(m)];
      }
      case "call": {
        if (!s.call.params.some((p) => p.decl.kind === "text") && s.call.result?.kind !== "text") break;
        const r = call(s.call);
        return r ? r.pre : [walk(s) as Stmt];
      }
      case "start": {
        // A text handed to a task: made as it is now into a block of the start's, and copied into the slot the task took.
        if (!s.call.params.some((p) => p.decl.kind === "text")) break;
        const pre: Stmt[] = [], into: Stmt[] = [], params: Call["params"] = [];
        const last = s.call.params.map((p) => p.decl.kind === "text").lastIndexOf(true);
        const inits = list(s.call.params.map((p) => p.init), pre, true);
        for (const [i, p0] of s.call.params.entries()) {
          const p = { ...p0, init: (i < last && p0.decl.kind !== "text" ? keep(inits[i], pre) : inits[i]) as typeof p0.init };
          if (p.decl.kind !== "text") { params.push({ ...p, init: walk(p.init) as NumExpr }); continue; }
          const m = madeVars.get(p.decl.id);
          if (!m) {
            const ch = idVars.has(p.decl.id) ? choice(p.init as TextExpr) : null;
            if (!ch) return [walk(s) as Stmt];
            params.push({ decl: { ...p.decl, kind: "number", text: undefined }, init: ch.expr, label: p.label });
            continue;
          }
          const given: Made = { e: `${m.e}@given`, n: `${m.n}@given`, c: `${m.c}@given`, block: `${m.block}@given` };
          const body = make(p.init as TextExpr, given);
          if (!body) return [walk(s) as Stmt];
          pre.push(...blockOf(given), ...body);
          into.push(...blockOf(m), ...copyBlock(given, m));
        }
        const handle = s.handle ?? `@started${s.task}`;
        results.push({ failed: false });
        const body = stmts(s.call.body);
        results.pop();
        const started = { ...s, handle, call: { ...s.call, params, body } } as Stmt;
        if (!into.length) return [started];
        return [...pre, ...(s.handle ? [] : [dec(handle, k(0))]), started, { ...when(cmp(">", V(handle), k(0)), into), slotOf: s.task } as Stmt];
      }
      case "textLoop": {
        // Each character made into the loop's variable — the byte that starts it and those after it — then the body.
        // (The walk's own reader: the body may read texts with the run time's.)
        const m = madeVars.get(s.decl.id);
        let src: { pre: Stmt[]; m: Made } | null = null;
        if (m && choice(s.of)?.texts.some((x) => enc.encode(x).length > TEXT_BYTES)) {
          const pre: Stmt[] = [], x = looked(s.of, pre)!, kept: Made = { e: fresh("e"), n: fresh("n"), c: "", block: "" };
          src = { pre: [...pre, dec(kept.e, x.e), dec(kept.n, x.n)], m: kept };
        } else if (m) src = source(s.of);
        if (!m || !src) break;
        const does = effects(s.body);
        if ((madeOf(s.of) || s.of.kind === "textAt") && ([...effects(s.of).reads].some((id) => does.writes.has(id)) || does.waits)) {
          const own = temp(src.m.may);
          src = { pre: [...src.pre, ...blockOf(own), ...copyBlock(src.m, own)], m: own };
        }
        const r: Reader = { se: fresh("se"), so: fresh("so"), i: fresh("i"), b: fresh("b") }, look = fresh("look");
        return [
          ...src.pre, ...blockOf(m), dec(r.se, V(src.m.e)), dec(r.so, k(0)), dec(r.i, k(0)), dec(r.b, k(0)), dec(look, k(0)),
          loop(cmp("<", V(r.i), V(src.m.n), true), [
            ...begin(V(m.e)),
            ...next(r), set(B, V(r.b)), put(), add(CC, 1),
            ...readByte(look, r.se, r.so),
            loop(all(cmp("<", V(r.i), V(src.m.n), true), { kind: "not", expr: starts(look) }), [...next(r), set(B, V(r.b)), put(), ...readByte(look, r.se, r.so)]),
            ...finish(m),
            ...stmts(s.body),
          ]),
        ];
      }
      case "tableWrite": {
        if (s.cell.special !== "name" || !isTextExpr(s.value as { kind: string }) || (s.value as TextExpr).kind === "text") break;
        const named = nameWrite(s);
        if (!named) break;
        return named;
      }
      case "action": {
        if (!s.text) break;
        const c = choice(s.text);
        // The text field from the value: the string its number names. (The rest rewritten first: the choice's numbers
        // are the pool's to fill in, and a copy of them would not be.)
        const { text, ...rest } = s;
        if (!c) {
          // Made while the game runs: numbers alone in it, the action's own template; anything else, a block of its own.
          if (!blockMade(text)) break;
          const type = s.record.type, block = fieldBlock(type === MISSION_OBJECTIVES ? "objectives" : type === TRANSMISSION ? `said${fieldBlocks.size}` : LABELS.has(type) ? "label" : `action${type}`);
          const made = intoField(text, block);
          if (!made) break;
          return [...made, { ...(walk(rest) as Extract<Stmt, { kind: "action" }>), shows: block }];
        }
        const done = walk(rest) as Extract<Stmt, { kind: "action" }>;
        if (c.texts.length === 1) {
          // (One text it can be: its number in a variable, so that the field is a place of it as any other's.)
          const one = fresh("one");
          return [dec(one, c.expr), { ...done, variables: [...(done.variables ?? []), { field: "text", bits: 32, name: "text", expr: { kind: "binary", op: "+", left: V(one), right: k(base), at: s.at, label: s.label } }] }];
        }
        return [{ ...done, variables: [...(done.variables ?? []), { field: "text", bits: 32, name: "text", expr: { kind: "binary", op: "+", left: c.expr, right: k(base), at: s.at, label: s.label } }] }];
      }
    }
    return [walk(s) as Stmt];
  };
  /** A unit type's name that is not one text known when built: the number of the one it is, or of the block it is made into. */
  const nameWrite = (s: Extract<Stmt, { kind: "tableWrite" }>): Stmt[] | null => {
    const t = s.value as TextExpr, c = choice(t);
    if (c?.texts.length === 1 && !once(c.expr)) return [{ ...s, value: { kind: "text", text: wholeText(c.texts[0]) } }];
    if (c) return [{ ...s, cell: { ...s.cell, special: undefined }, value: { kind: "binary", op: "+", left: c.expr, right: k(base), at: s.at, label: s.label } }];
    const block = fieldBlock(`name${s.cell.index}`), made = intoField(t, block);
    return made && [...made, { ...s, value: { kind: "text", text: "" }, shows: block }];
  };

  /**
   * A print with texts known when built in it. One of them alone: Display Text of the string its number names (to the
   * current player). Otherwise printed once for each text each can be, under a test of which it is — each choice
   * worked out once, into a variable of its own.
   */
  const print = (s: Extract<Stmt, { kind: "print" }>): Stmt[] => {
    const parts = s.parts.map((p) => (p.kind === "value" ? choice(p.text) : null));
    if (s.parts.some((p, i) => (p.kind === "value" && !parts[i]) || p.kind === "name" || p.kind === "color") && s.position === "chat") {
      // A made text in it, or a player's name or colour. Alone: its block shown as it is. Else the printed text made
      // in the scratch block, shown.
      const [first] = s.parts;
      if (s.parts.length === 1 && first.kind === "value" && madeOf(first.text)) return [...blockOf(madeOf(first.text)!), { kind: "showText", block: madeOf(first.text)!.block, bytes: BLOCK, to: s.to, at: s.at }];
      const body = make({ kind: "template", parts: s.parts, at: s.at, label: s.label }, SCRATCH);
      if (!body) return [walk(s) as Stmt];
      return [...blockOf(SCRATCH), ...body, { kind: "showText", block: SCRATCH.block, bytes: BLOCK, to: s.to, at: s.at }];
    }
    if (s.position === "center") {
      const varied = s.parts.some((p, i) => p.kind !== "text" && !(parts[i]?.texts.length === 1));
      if (varied && !centreHolds(s.parts, parts)) {
        // At the centre, what a template does not hold — a made text, a name, more than fits the line for certain: made
        // first, then copied into the game's line, cut to it, on the computers of those who see it.
        const [first] = s.parts, as = s.parts.length === 1 && first.kind === "value" ? madeOf(first.text) : undefined;
        const body = as ? [] : make({ kind: "template", parts: s.parts, at: s.at, label: s.label }, SCRATCH);
        if (!body) return [walk(s) as Stmt];
        const from = as ?? SCRATCH, kept = { e: G("lne"), n: G("lnn"), c: G("lnc") };
        return [...blockOf(from), ...body, set(kept.e, V(from.e)), set(kept.n, V(from.n)), set(kept.c, V(from.c)), { ...s, parts: [], fill: copyInto(kept, k((CENTRE_LINE - DEATHS) / 4), CENTRE_TEXT_BYTES) }];
      }
    }
    if (!parts.some((c) => c && c.texts.length > 1)) {
      // (A choice that comes to one text — `f() ? t : t` — still asks its test: a call in it runs, for what it does.)
      const asked = parts.flatMap((c) => (c && once(c.expr) ? [dec(fresh("pick"), c.expr)] : []));
      const plain = s.parts.map((p, i) => (parts[i] ? ({ kind: "text", text: wholeText(parts[i]!.texts[0]) } as TextPart) : p));
      return [...asked, walk({ ...s, parts: plain }) as Stmt];
    }
    if (s.parts.some((p, i) => p.kind === "value" && !parts[i])) return [walk(s) as Stmt];
    const choices = parts.filter((c): c is Choice => !!c && c.texts.length > 1);
    if (choices.reduce((m, c) => m * c.texts.length, 1) > MOST_PRINTS) return bytes(s, parts);
    const one = s.parts.length === 1 && s.position === "chat" && s.to === CURRENT_PLAYER && !choices[0].texts.some((x) => !wholeText(x));
    if (one) {
      const record = { location: 0, text: 0, wav: 0, time: 0, player: 0, target: 0, unitId: 0, type: DISPLAY_TEXT, modifier: 0, flags: 4, padding: 0, mask: 0 };
      return [{ kind: "action", record, variables: [{ field: "text", bits: 32, name: "text", expr: { kind: "binary", op: "+", left: choices[0].expr, right: k(base), at: s.at, label: s.label } }], at: s.at, label: s.label }];
    }
    const out: Stmt[] = [];
    const picks = choices.map((c) => {
      const decl: VarDecl = { id: fresh("pick"), name: "(text)", kind: "number", shared: false, at: s.at };
      out.push({ kind: "declare", decl, init: c.expr, at: s.at, label: s.label });
      return { c, id: decl.id };
    });
    // Each text of the first choice, under a test of it; inside, each of the next's; the print at the bottom.
    const nest = (i: number, chosen: Map<Choice, string>): Stmt[] => {
      if (i === picks.length) {
        const plain = s.parts.map((p, j) => (parts[j] ? ({ kind: "text", text: wholeText(chosen.get(parts[j]!) ?? parts[j]!.texts[0]) } as TextPart) : p));
        return [walk({ ...s, parts: plain }) as Stmt];
      }
      const { c, id } = picks[i];
      let rest: Stmt[] = nest(i + 1, new Map([...chosen, [c, c.texts[c.texts.length - 1]]]));
      for (let j = c.texts.length - 2; j >= 0; j--) {
        rest = [{ kind: "if", cond: { kind: "compare", op: "==", left: { kind: "var", id }, right: pool.id(c.texts[j]), at: s.at, label: s.label }, then: nest(i + 1, new Map([...chosen, [c, c.texts[j]]])), else: rest, at: s.at, label: s.label }];
      }
      return rest;
    };
    out.push(...nest(0, new Map()));
    return out;
  };

  /** Whether the line at the centre holds a text whatever its values are, as the emitter writes one there (`Emitter.template`): each choice as long as its longest text. */
  const centreHolds = (given: TextPart[], choices: (Choice | null)[]): boolean => {
    if (given.some((p, i) => (p.kind === "value" && !choices[i]) || p.kind === "name" || p.kind === "color")) return false;
    // (Printed once for each text, or in a field that takes the longest: `print`, below.)
    const picked = choices.reduce((m, c) => m * (c?.texts.length ?? 1), 1) > MOST_PRINTS;
    return centreBytes(given.map((p, i): TextPart => {
      const texts = choices[i]?.texts.map(wholeText);
      if (!texts) return p;
      return picked && texts.length > 1 ? { kind: "pick", by: k(0), cases: texts.map((text) => ({ when: k(0), text })) } : { kind: "text", text: texts.reduce((a, b) => (enc.encode(b).length > enc.encode(a).length ? b : a)) };
    })) <= CENTRE_BYTES;
  };

  /**
   * A print with texts of many choices in it: each of them a field of the printed text, which the text it is is
   * written into whole (a `pick`: a case for each text, by its number; or by its place in the table it is read from).
   * What it is picked by is worked out once, into a variable of its own.
   */
  const bytes = (s: Extract<Stmt, { kind: "print" }>, parts: (Choice | null)[]): Stmt[] => {
    const out: Stmt[] = [];
    const once = (e: NumExpr): NumExpr => {
      if (e.kind === "var" || e.kind === "const") return e;
      const decl: VarDecl = { id: fresh("at"), name: "(text)", kind: "number", shared: false, at: s.at };
      out.push({ kind: "declare", decl, init: e, at: s.at, label: s.label });
      return { kind: "var", id: decl.id };
    };
    const printed: TextPart[] = [];
    for (const [i, p] of s.parts.entries()) {
      const c = parts[i];
      if (!c || c.texts.length === 1) { printed.push(c ? { kind: "text", text: wholeText(c.texts[0]) } : (walk(p) as TextPart)); continue; }
      if (c.over) {
        // (Places next to each other with the same text, one case from the first to the last.)
        const cases: { when: NumExpr; upTo?: NumExpr; text: string }[] = [];
        c.over.results.map(wholeText).forEach((text, j) => {
          const last = cases[cases.length - 1];
          if (last && last.text === text) last.upTo = k(j);
          else cases.push({ when: k(j), text });
        });
        printed.push({ kind: "pick", by: once(c.over.index), cases });
      }
      else printed.push({ kind: "pick", by: once(c.expr), cases: c.texts.map((text) => ({ when: pool.id(text), text: wholeText(text) })) });
    }
    out.push({ ...(walk({ ...s, parts: [] }) as Extract<Stmt, { kind: "print" }>), parts: printed });
    return out;
  };

  /**
   * The functions as rewritten, their calls that may come back (`Call.saves`) keeping no number that went with the
   * call it was the result of: what is still a parameter or declared in one of them. (A made text stays on the list,
   * for the emitter to refuse.)
   */
  const savesOnly = (functions: FuncDecl[]): FuncDecl[] => {
    const still = new Set<string>([...madeVars.keys(), ...functions.flatMap((f) => f.params.map((p) => p.id))]);
    const find = (x: unknown): void => {
      if (!x || typeof x !== "object") return;
      const o = x as { decl?: VarDecl };
      if (o.decl && typeof o.decl.id === "string") still.add(o.decl.id);
      for (const v of Object.values(o)) find(v);
    };
    find(functions.map((f) => f.body));
    const trim = <T>(x: T): T => {
      if (!x || typeof x !== "object") return x;
      if (Array.isArray(x)) { const to = x.map(trim); return to.some((v, i) => v !== x[i]) ? (to as T) : x; }
      const to = Object.entries(x).map(([key, v]) => [key, key === "saves" && v ? { ...v, vars: (v as { vars: string[] }).vars.filter((id) => still.has(id)) } : trim(v)] as const);
      return to.some(([key, v]) => v !== (x as Record<string, unknown>)[key]) ? (Object.fromEntries(to) as T) : x;
    };
    return functions.map((f) => (recursive.has(f.id) ? { ...f, body: trim(f.body) } : f));
  };

  const body = stmts(program.body);
  // (A called function that gives back a made text makes it into its result's block, and has no result of its own.)
  const functions = program.functions && savesOnly(program.functions.map((f) => {
    const result = f.result?.kind === "text" && !recursive.has(f.id) ? madeVars.get(f.result.decl.id) : undefined;
    results.push({ into: result, failed: false });
    const fbody = stmts(f.body);
    // (One of its texts not made: the function as it was, for the emitter to refuse.)
    if (results.pop()!.failed) return f;
    return { ...f, body: fbody, ...(result ? { result: undefined } : {}) };
  }));
  if (refused) return refused;
  // The run time's variables declared at the program's start, its functions beside the program's.
  here = program.at;
  // (The shared ones kept in one cell each — the cursor, the reader, the operands — and so each block's address.)
  const ROUTED = new Set([CE, CO, CN, CC, B, SE, SN, SC, RV, X, BLK, IDX, FE, FN, FROM, OFF, LO, HI, R.se, R.so, R.i, R.b, T.se, T.so, T.i, T.b, F.se, F.so, F.i, F.b]);
  // (Only those the program reads: a program with no made text pays nothing at its start.)
  const fns = [...runtime.values()].filter((f): f is FuncDecl => !!f);
  const read = new Set<string>();
  const reads = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(reads); return; }
    if (!x || typeof x !== "object") return;
    const o = x as { kind?: string; id?: string };
    if (o.kind === "var" && typeof o.id === "string") read.add(o.id);
    for (const v of Object.values(o)) if (v && typeof v === "object") reads(v);
  };
  reads([body, fns, functions ?? []]);
  // (The pool of blocks the cells of arrays of texts that grow take, when there are any: laid out once, and its list.)
  const P = pooled as { e: string; empty: string; free: string } | null;
  if (P) arrays.push({ id: P.free, name: "(text blocks given back)", kind: "number", length: POOL_BLOCKS, shared: true, at: here });
  // (Not the block of a variable of the program's, of a cell of an array or of a function that is called: one for every task.)
  const one = new Set([...textArrays.values()].flatMap((a) => a.cells.map((c) => c.block)));
  const called = new Set((program.functions ?? []).flatMap((f) => [...f.params, ...(f.result ? [f.result.decl] : []), ...declarations(f.body)].map((d) => d.id)));
  for (const [id, m] of madeVars) { const d = decls.get(id); if (d && (called.has(id) || (d.task === undefined && !d.temp))) one.add(m.block); }
  eachStart(body, (st) => {
    const across = acrossWaits(st.call.body);
    for (const m of blocks.values()) if (!one.has(m.block) && [m.e, m.n, m.c, m.block].some((id) => across.has(id)) && !taskOf.has(m.block)) taskOf.set(m.block, st.task);
  });
  const start: Stmt[] = [
    // (The program's own player, as the game has it now: the one a known text's writing gives it back to.)
    ...[...globals].filter((id) => read.has(id)).map((id) => dec(id, id === ME ? peek(k(CURRENT)) : k(0), ROUTED.has(id))),
    ...(P ? [
      { kind: "textBlock", decl: { id: P.e, name: "(text)", kind: "number", shared: false, at: here, routed: true }, block: "@text.pool", bytes: POOL_BLOCKS * BLOCK, data: true, at: here } as Stmt,
      { kind: "textBlock", decl: { id: P.empty, name: "(text)", kind: "number", shared: false, at: here, routed: true }, block: "@text.empty", bytes: 4, at: here } as Stmt,
    ] : []),
    ...[...known].map(([text, id]) => ({ kind: "textBlock", decl: { id: `${id}@e`, name: "(text)", kind: "number", shared: false, at: here, routed: true }, block: id, bytes: enc.encode(text).length + 1, text, at: here }) as Stmt),
    ...[...fieldBlocks].map(([block, e]) => ({ kind: "textBlock", decl: { id: e, name: "(text)", kind: "number", shared: false, at: here, routed: true }, block, bytes: TEXT_FIELD_BYTES + 1, at: here }) as Stmt),
    ...[...blocks.values()].flatMap((m) => {
      const task = taskOf.has(m.block) ? { task: taskOf.get(m.block)! } : {};
      const length = (id: string): Stmt => { const s = dec(id, k(0)) as Extract<Stmt, { kind: "declare" }>; return { ...s, decl: { ...s.decl, ...task } }; };
      return [
        { kind: "textBlock", decl: { id: m.e, name: "(text)", kind: "number", shared: false, at: here, routed: true, ...task }, block: m.block, bytes: BLOCK, at: here } as Stmt,
        length(m.n),
        length(m.c),
      ];
    }),
  ];
  return { ...program, body: [...start, ...body], ...(functions || fns.length ? { functions: [...(functions ?? []), ...fns] } : {}), arrays };
}

const CURRENT_PLAYER = 13;
/** The most cells an array of texts may have here: each a block of its own. */
const MOST_TEXT_CELLS = 64;
/** The blocks the cells of arrays of texts that grow share (`pool`): as many texts at once, a made text's room each. */
const POOL_BLOCKS = 64;
const DEATHS = 0x58a364;
/** The code of the game's texts nearest each colour of the palette (eudplib's `_pcolor`). */
const COLOUR_CODES = [
  21, 14, 16, 14, 14, 14, 14, 28, 16, 14, 28, 28, 28, 28, 16, 16, 21, 21, 21, 21, 21, 21, 21, 6, 21, 21, 21, 8, 17, 17, 8, 17,
  17, 3, 24, 24, 24, 24, 29, 29, 14, 14, 14, 14, 14, 14, 14, 14, 28, 28, 28, 28, 31, 14, 28, 31, 31, 31, 31, 31, 22, 23, 25, 25,
  21, 21, 21, 21, 21, 14, 21, 21, 21, 16, 30, 29, 29, 29, 30, 29, 29, 22, 22, 22, 22, 4, 21, 21, 21, 21, 21, 21, 21, 21, 21, 21,
  21, 24, 21, 21, 21, 24, 21, 6, 17, 21, 29, 17, 6, 17, 8, 8, 8, 8, 27, 17, 3, 7, 14, 16, 14, 14, 14, 14, 14, 28, 28, 2,
  31, 29, 29, 3, 3, 3, 27, 23, 25, 25, 21, 21, 21, 21, 21, 21, 21, 16, 16, 24, 21, 28, 30, 30, 27, 27, 30, 2, 17, 24, 15, 15,
  14, 16, 14, 16, 16, 14, 3, 3, 21, 21, 21, 21, 21, 21, 6, 8, 6, 8, 8, 17, 17, 21, 24, 24, 24, 24, 24, 24, 29, 29, 29, 29,
  14, 14, 14, 28, 28, 28, 30, 2, 21, 21, 21, 21, 21, 14, 14, 21, 21, 21, 21, 21, 21, 21, 21, 29, 21, 21, 21, 21, 21, 21, 21, 21,
  21, 21, 21, 21, 24, 24, 24, 16, 14, 14, 21, 21, 21, 21, 21, 21, 21, 21, 21, 21, 21, 21, 14, 21, 21, 21, 14, 28, 28, 28, 4, 4,
];
/** The most a made text holds, in bytes (`compiler/ir.ts` has the same). */
const TEXT_BYTES = 1023;
const DISPLAY_TEXT = 9, MISSION_OBJECTIVES = 12, TRANSMISSION = 7;
/** The actions that put up a leaderboard: each takes the place of the last one. */
const LABELS = new Set([17, 18, 19, 20, 21, 33, 34, 35, 36, 37, 40]);
// (`call` and `pop` are numbers too: a list of numbers that starts with one is walked as statements, which does to
// each what walking it as a number would.)
const STMT_KINDS = new Set(["action", "assign", "assignBool", "assignText", "assignUnit", "block", "break", "buildText", "call", "cancel", "centerLocation", "continue", "copyCells", "declare", "declareArray", "do", "for", "if", "parallel", "pop", "print", "push", "releaseText", "remark", "return", "select", "setLength", "sleep", "start", "store", "storeText", "switch", "syncSend", "memoryWrite", "tableWrite", "textLoop", "throw", "try", "uncaught", "unitDo", "unitLoop", "unitWrite", "unrolled", "watch", "while"]);
/** The fields of a statement or an expression that are no values of it to work out: what it declares, and its lists of statements. */
const NOT_VALUES = new Set(["at", "decl", "was", "result", "record", "range", "saves", "body", "then", "else", "catch", "update", "before", "handler", "iterations", "branches"]);
const BOOL_KINDS = new Set(["cond", "test", "compare", "and", "or", "not", "random", "running", "unitAlive", "unitSame", "unitFlag", "edge", "textCompare", "textTest"]);
const NUM_KINDS = new Set(["const", "var", "element", "pop", "ternary", "call", "unitPart", "length", "unary", "cast", "binary", "read", "randomInt", "unitField", "unitDistance", "tableRead", "memoryRead", "input", "intrinsic", "textLength", "textIndexOf", "textCode", "taskHandle"]);
/** Whether it is an expression: a number, a condition, a unit or a text (not what holds some, as a printed text's part). */
const isExpr = (o: { kind?: string }): boolean => !!o.kind && (NUM_KINDS.has(o.kind) || BOOL_KINDS.has(o.kind) || isTextExpr(o as { kind: string }) || UNIT_KINDS.has(o.kind));
const UNIT_KINDS = new Set(["unitNull", "unitVar", "pick", "unitAt", "selected", "unitOrderTarget", "unitMoveTarget"]);
/** What reads the cells of the program's arrays, what writes them, what reads the game, and the statements that change it. */
const CELL_READS = new Set(["element", "length", "pop", "textAt", "textOf"]);
const CELL_WRITES = new Set(["pop", "push", "store", "setLength", "declareArray", "storeText", "releaseText"]);
const GAME_READS = new Set(["cond", "read", "running", "taskHandle", "tableRead", "memoryRead", "input", "unitAlive", "unitSame", "unitFlag", "unitField", "unitDistance", "unitPart", "unitLoop", ...UNIT_KINDS].filter((x) => x !== "unitNull" && x !== "unitVar"));
const GAME_WRITES = new Set(["action", "centerLocation", "tableWrite", "memoryWrite", "copyCells", "unitWrite", "unitDo", "select", "syncSend", "start", "cancel", "sleep", "parallel", "uncaught"]);
/** Whether an expression holds one of these kinds, but for what a call's body does. */
const holds = (x: unknown, kinds: ReadonlySet<string>): boolean => {
  if (Array.isArray(x)) return x.some((y) => holds(y, kinds));
  if (!x || typeof x !== "object") return false;
  return kinds.has((x as { kind: string }).kind) || Object.entries(x).some(([key, v]) => v && typeof v === "object" && !NOT_VALUES.has(key) && holds(v, kinds));
};
const ACTS = new Set(["call", "textCall", "pop", "edge"]);
/** Whether working an expression out does something: a call, a pop, `rose()`. */
const acts = (x: unknown): boolean => holds(x, ACTS);
function isStmt(o: unknown): boolean {
  return !!o && typeof o === "object" && STMT_KINDS.has((o as { kind?: string }).kind ?? "");
}
