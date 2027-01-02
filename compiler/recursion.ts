/**
 * Recursion. A called function's parameters, locals and temporaries are cells of the program, one of each
 * (`structured.ts`), so a function that comes back into itself — directly, or through others — would write over what
 * its outer run still needs. This pass, run over the IR once the numbers are typed, finds the functions on a cycle of
 * the call graph (`FuncDecl.recursive`) and makes each of them safe to re-enter:
 *
 * - **Every call that may come back is a statement of its own.** `fib(n - 1) + fib(n - 2)` becomes two call
 *   statements and an addition of their results. A backend computes an expression through temporaries of its own that
 *   no frame knows of, so nothing may be half computed when such a call is made. What JavaScript evaluates before the
 *   call is evaluated before it still: an operand to the left of one goes into a variable first (unless it is a
 *   constant, or a variable of the function's own, which comes back with the frame). `c ? f(x) : 0`, `a && f(x)` and a
 *   loop's condition with such a call in it become the `if`s they mean, so the call runs only when JavaScript runs it.
 * - **Such a call says what to keep** (`Call.saves`): every variable of the function it is in but the call's own
 *   result and the made texts of an inlined call that no such call is in (they are done with where that call ends),
 *   and the handle of every array declared in it. A backend puts those on the stack before the call and takes
 *   them back after, with where the function returns to. A local function that is called uses the variables of the
 *   function it is written in as they are (`borrowed`): a call of it leaves those alone, and a call it makes that
 *   starts that function again keeps them.
 * - **An array declared in a recursive function is one that grows**, whatever it was: its cells are a block of the heap
 *   reached through a handle, so a run of the function has its own by keeping four cells, not the whole array.
 *
 * A function off every cycle is left exactly as it was, and so is the program's body: only what recurses pays.
 */
import { askValues, mapAsk, STACK_DEPTH, UNIT_FLAGS, declarations, eachCall, borrowed, isTextExpr, mapText, mapTextOperands, mapTextParts, textHasId, type TextExpr, type TextMap, type At, type BoolExpr, type Call, type FuncDecl, type NumExpr, type Program, type Stmt, type UnitExpr, type VarDecl } from "./ir";
import type { ProgramDiagnostic } from "./check";

type Kind = "number" | "boolean" | "unit";
type Expr = NumExpr | BoolExpr | UnitExpr;
/** A kind as an expression of the pass has one. A text is never one of those: it is rewritten by `rewriteText`. */
const framed = (kind: VarDecl["kind"] | undefined): Kind => (kind === undefined || kind === "text" ? "number" : kind);
/** What a frame keeps of a variable, in cells: a text kept as its id is one, as a number is; one that was made is three — where it is, its block, its length. */
const cellsOf = (d: VarDecl): number => (d.kind === "unit" || (d.kind === "text" && d.text !== "id") ? 3 : 1);

const FLAGS: ReadonlySet<string> = new Set(UNIT_FLAGS);
const HANDLE_CELLS = 4;

/** Whether a node of this kind is anywhere in a piece of IR. */
function mentions(root: unknown, kind: string): boolean {
  if (Array.isArray(root)) return root.some((x) => mentions(x, kind));
  if (!root || typeof root !== "object") return false;
  const o = root as Record<string, unknown>;
  if (o.kind === kind) return true;
  return Object.values(o).some((v) => !!v && typeof v === "object" && mentions(v, kind));
}

/** Statements that show in the game, or that wait: `touches` has them write it. */
const ACTS: ReadonlySet<string> = new Set(["action", "unitWrite", "unitDo", "tableWrite", "memoryWrite", "copyCells", "centerLocation", "syncSend", "select", "print", "buildText", "sleep", "start", "cancel", "throw", "parallel"]);
/** Expressions that read the game. */
const LOOKS: ReadonlySet<string> = new Set(["read", "tableRead", "memoryRead", "cond", "edge", "unitField", "unitAlive", "unitFlag", "unitDistance", "unitOrderTarget", "unitMoveTarget", "pick", "running", "built"]);
const ARRAY_WRITES: ReadonlySet<string> = new Set(["store", "push", "pop", "setLength", "declareArray"]);
const THE_GAME = "(the game)";

/** What a piece of IR reads and writes, by id. */
interface Touches { reads: Set<string>; writes: Set<string> }

/** What a piece of IR reads and writes, what the functions it calls do (`effects`) with it. */
function touches(root: unknown, effects: Map<string, Touches>): Touches {
  const reads = new Set<string>(), writes = new Set<string>();
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>, kind = o.kind as string;
    if ((kind === "var" || kind === "unitVar" || kind === "textVar") && typeof o.id === "string") reads.add(o.id);
    if (typeof o.target === "string") writes.add(o.target);
    if (typeof o.array === "string") (ARRAY_WRITES.has(kind) ? writes : reads).add(o.array);
    if (kind === "textAt") reads.add(o.addr as string);
    if (kind === "storeText") writes.add(o.addr as string);
    if (ACTS.has(kind)) writes.add(THE_GAME);
    if (LOOKS.has(kind)) reads.add(THE_GAME);
    const f = (kind === "call" || kind === "textCall") && o.call ? effects.get((o.call as Call).fn ?? "") : undefined;
    f?.reads.forEach((id) => reads.add(id));
    f?.writes.forEach((id) => writes.add(id));
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
  };
  walk(root);
  return { reads, writes };
}

/** What a call of each function reads and writes: its own variables aside, which each run has anew. */
function effectsOf(functions: FuncDecl[]): Map<string, Touches> {
  const out = new Map<string, Touches>(functions.map((f) => [f.id, { reads: new Set(), writes: new Set() }]));
  for (let more = true; more;) {
    more = false;
    for (const f of functions) {
      const t = touches(f.body, out), was = out.get(f.id)!;
      for (const d of [...f.params, ...(f.result ? [f.result.decl] : []), ...declarations(f.body)]) { t.reads.delete(d.id); t.writes.delete(d.id); }
      if (t.reads.size !== was.reads.size || t.writes.size !== was.writes.size) { out.set(f.id, t); more = true; }
    }
  }
  return out;
}

/** The cells of one frame: what the call keeps, and where its function returns to. */
export function frameCells(program: Pick<Program, "body" | "functions">, saves: NonNullable<Call["saves"]>, cells?: Map<string, number>): number {
  const k = cells ?? kindsOf(program);
  return 1 + saves.arrays.length * HANDLE_CELLS + saves.vars.reduce((n, id) => n + (k.get(id) ?? 1), 0);
}

/** How many cells a frame keeps of each variable. */
function kindsOf(program: Pick<Program, "body" | "functions">): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of declarations(program.body)) out.set(d.id, cellsOf(d));
  for (const f of program.functions ?? []) for (const d of [...f.params, ...(f.result ? [f.result.decl] : []), ...declarations(f.body)]) out.set(d.id, cellsOf(d));
  return out;
}

/** The largest frame any of the programs has; 0 when nothing recurses. */
export function largestFrame(programs: readonly Program[]): number {
  let most = 0;
  for (const p of programs) {
    if (!p.functions?.some((f) => f.recursive)) continue;
    const kinds = kindsOf(p);
    eachCall(p.functions, (c) => { if (c.saves) most = Math.max(most, frameCells(p, c.saves, kinds)); });
  }
  return most;
}

/** The functions on a cycle of the call graph, by id: Tarjan's strongly connected components over who calls whom. */
function cycles(functions: FuncDecl[]): Map<string, number> {
  const ids = new Set(functions.map((f) => f.id));
  const edges = new Map<string, Set<string>>();
  for (const f of functions) {
    const to = new Set<string>();
    eachCall(f.body, (c) => { if (c.fn && ids.has(c.fn)) to.add(c.fn); });
    edges.set(f.id, to);
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const component = new Map<string, number>();
  let next = 0;
  let components = 0;
  // Iterative, so a long chain of functions is not a deep recursion of the compiler's own.
  for (const root of ids) {
    if (index.has(root)) continue;
    const work: { id: string; out: string[]; i: number }[] = [];
    const enter = (id: string) => { index.set(id, next); low.set(id, next); next++; stack.push(id); on.add(id); work.push({ id, out: [...edges.get(id)!], i: 0 }); };
    enter(root);
    while (work.length) {
      const w = work[work.length - 1];
      if (w.i < w.out.length) {
        const to = w.out[w.i++];
        if (!index.has(to)) enter(to);
        else if (on.has(to)) low.set(w.id, Math.min(low.get(w.id)!, index.get(to)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(w.id)!));
      if (low.get(w.id) !== index.get(w.id)) continue;
      const members: string[] = [];
      for (;;) { const id = stack.pop()!; on.delete(id); members.push(id); if (id === w.id) break; }
      if (members.length > 1 || edges.get(w.id)!.has(w.id)) { for (const id of members) component.set(id, components); components++; }
    }
  }
  return component;
}

/**
 * Which functions are on a cycle, said before anything checks the program: `recursive` on each, and a word more in the
 * hint its line carries. `settleRecursion` does the rest once the program has been checked as the script wrote it.
 */
export function markRecursion(program: Program): void {
  const functions = program.functions ?? [];
  const component = cycles(functions);
  for (const f of functions) {
    if (!component.has(f.id)) continue;
    f.recursive = true;
    const remark = f.body[0];
    if (remark?.kind !== "remark") continue;
    remark.short = `${remark.short ?? "called"}, calls itself`;
    remark.text = `${remark.text} It calls itself: around each such call its variables are kept on a stack, as deep as the script's Settings allow (${STACK_DEPTH.toLocaleString("en-US")} calls unless the map says otherwise).`;
  }
}

export function settleRecursion(program: Program): ProgramDiagnostic[] {
  const functions = program.functions ?? [];
  const component = cycles(functions);
  if (!component.size) return [];
  const errors: ProgramDiagnostic[] = [];
  const arrays = new Map(program.arrays.map((a) => [a.id, a]));
  const kinds = new Map([program.body, ...functions.map((f) => f.body)].flatMap(declarations).concat(functions.flatMap((f) => f.params)).map((d) => [d.id, d.text]));
  const keptAs = (id: string) => kinds.get(id);
  const lent = borrowed(functions, program.arrays), effects = effectsOf(functions);
  let nextId = 0;

  // An array declared in a function that calls itself is each run's own: a block of the heap, so that a frame keeps its handle.
  const local = new Map<string, Set<string>>(functions.map((f) => [f.id, new Set()]));
  const handles = (root: unknown, into: Set<string>): void => {
    if (Array.isArray(root)) { root.forEach((x) => handles(x, into)); return; }
    if (!root || typeof root !== "object") return;
    const o = root as Record<string, unknown>;
    const a = o.kind === "declareArray" ? arrays.get(o.array as string) : undefined;
    // A window or an array reached through another's cells has no handle of its own for a frame to keep.
    if (a && !a.values && !a.slice && !a.through) { a.dynamic = true; into.add(a.id); }
    for (const v of Object.values(o)) if (v && typeof v === "object") handles(v, into);
  };
  for (const f of functions) if (component.has(f.id)) handles(f.body, local.get(f.id)!);
  const isLocal = new Set([...local.values()].flatMap((x) => [...x]));

  for (const f of functions) {
    const mine = component.get(f.id);
    if (mine === undefined) continue;
    f.recursive = true;

    /** The function's own variables: what a frame brings back, so a read of one needs no copy made before a call. */
    const own = new Set<string>([...f.params, ...(f.result ? [f.result.decl] : []), ...declarations(f.body)].map((d) => d.id));
    const comesBack = (c: Call): boolean => (c.fn ? component.get(c.fn) === mine : risky([c.params.map((p) => p.init), c.body]));
    const risky = (root: unknown): boolean => { let found = false; eachCall(root, (c) => { if (c.fn && component.get(c.fn) === mine) found = true; }); return found; };

    const temp = (name: string, kind: Kind, at: At): VarDecl => {
      const decl: VarDecl = { id: `(${name})#r${nextId++}`, name: `(${name})`, kind, shared: false, temp: true, at };
      own.add(decl.id);
      return decl;
    };
    const ref = (decl: VarDecl): Expr => (decl.kind === "unit" ? { kind: "unitVar", id: decl.id } : { kind: "var", id: decl.id });

    /** Where a statement made here says it is: the statement being rewritten. */
    interface Where { at: At; label: string }

    /** Whether an operand, already rewritten, reads the same after a call as before it, `later` what else is worked out in between: `n++` beside the call moves a variable of the function's own. */
    const steady = (e: Expr, later: unknown): boolean => e.kind === "const" || e.kind === "unitNull" || ((e.kind === "var" || e.kind === "unitVar") && own.has(e.id) && !touches(later, effects).writes.has(e.id));

    /** Operands in the order JavaScript evaluates them: each rewritten, and kept in a variable when a later one holds a call that may come back. */
    const operands = <E extends Expr | TextExpr = Expr>(items: { e: E; kind: Kind | "text" }[], pre: Stmt[], w: Where): E[] => {
      let last = -1;
      items.forEach((x, i) => { if (risky(x.e)) last = i; });
      return items.map((x, i) => {
        if (x.kind === "text") {
          const t = rewriteText(x.e as TextExpr, pre, w);
          return (i >= last ? t : settledText(t, items.slice(i + 1, last + 1).map((y) => y.e), pre, w)) as E;
        }
        const e = rewrite(x.e as Expr, x.kind, pre, w) as E & Expr;
        if (i >= last || steady(e, items.slice(i + 1, last + 1).map((y) => y.e))) return e;
        return kept(e, x.kind, pre, w) as E;
      });
    };

    /** A value put in a variable where the script works it out. */
    const kept = (e: Expr, kind: Kind, pre: Stmt[], w: Where): Expr => {
      const decl = temp("kept", kind, w.at);
      pre.push({ kind: "declare", decl, init: e, at: w.at, label: w.label });
      return ref(decl);
    };

    /** The numbers, conditions and texts something is worked out from (`map` hands them out in the order the script has them), as `operands` has them. */
    const inOrder = <T>(map: (m: TextMap) => T, pre: Stmt[], w: Where): T => {
      const items: { e: Expr | TextExpr; kind: Kind | "text" }[] = [];
      map({ num: (e) => { items.push({ e, kind: "number" }); return e; }, bool: (e) => { items.push({ e, kind: "boolean" }); return e; }, text: (e) => { items.push({ e, kind: "text" }); return e; }, call: (c) => c });
      const done = operands<Expr | TextExpr>(items, pre, w);
      let i = 0;
      return map({ num: () => done[i++] as NumExpr, bool: () => done[i++] as BoolExpr, text: () => done[i++] as TextExpr, call: (c) => c });
    };

    /**
     * A text that stands to the left of a call that may come back, `later` what is worked out before it is read. It is
     * still made after the call, from the numbers it had before — a frame keeps numbers for less than a text — unless
     * what it is made from may be changed on the way: then it is made, and kept.
     */
    const settledText = (t: TextExpr, later: unknown[], pre: Stmt[], w: Where): TextExpr => {
      // (Each is before what follows it in the text too: `s.slice(q, q++)`.)
      const settled = (x: Expr | TextExpr, kind: Kind | "text", after: unknown[]): Expr | TextExpr => (isTextExpr(x) ? settledText(x, [...after, ...later], pre, w) : steady(x, [...after, ...later]) ? x : kept(x, framed(kind), pre, w));
      const made = (): TextExpr => {
        const decl: VarDecl = { id: `(kept)#r${nextId++}`, name: "(kept)", kind: "text", text: textHasId(t, keptAs) ? "id" : "made", shared: false, temp: true, at: w.at };
        own.add(decl.id);
        pre.push({ kind: "declare", decl, init: t, at: w.at, label: w.label });
        return { kind: "textVar", id: decl.id };
      };
      switch (t.kind) {
        case "text": case "built": return t;
        case "textVar": return touches(later, effects).writes.has(t.id) ? made() : t;
        case "textAt": if (touches(later, effects).writes.has(t.addr)) return made(); break;
        case "textTernary": return sidesOf(t, (x, into) => settledText(x, later, into, w), pre, w, later);
        case "textCall": {
          const c = t.call, after = touches(later, effects), inside = new Set([...c.params.map((p) => p.decl), ...(c.result ? [c.result.decl] : []), ...declarations(c.body)].map((d) => d.id));
          const meets = (a: Set<string>, b: Set<string>) => [...a].some((id) => !inside.has(id) && b.has(id));
          const clash = (x: unknown) => { const { reads, writes } = touches(x, effects); return meets(writes, after.writes) || meets(writes, after.reads) || meets(reads, after.writes); };
          if (!clash(t)) return t;
          if (clash({ ...t, call: { ...c, params: [] } })) return made();
          // (What it is handed is all that changes: that is worked out now, and the text made after the call still.)
          return { ...t, call: { ...c, params: c.params.map((p, i) => ({ ...p, init: settled(p.init, p.decl.kind, c.params.slice(i + 1).map((x) => x.init)) })) } } as TextExpr;
        }
        default: break;
      }
      const parts: unknown[] = [];
      mapText(t, { num: (e) => { parts.push(e); return e; }, bool: (e) => { parts.push(e); return e; }, text: (x) => { parts.push(x); return x; }, call: (c) => c });
      let i = 0;
      const one = (kind: Kind | "text") => (x: Expr | TextExpr) => settled(x, kind, parts.slice(++i));
      return mapText(t, { num: one("number") as (e: NumExpr) => NumExpr, bool: one("boolean") as (e: BoolExpr) => BoolExpr, text: one("text") as (x: TextExpr) => TextExpr, call: (c) => c });
    };

    /** `c ? a : b` of two texts, what each needs done first (`side`) done only when it is the one taken; `later`, what is worked out before the text is read. */
    const sidesOf = (t: TextExpr & { kind: "textTernary" }, side: (x: TextExpr, into: Stmt[]) => TextExpr, pre: Stmt[], w: Where, later: unknown[] = []): TextExpr => {
      const given = rewrite(t.cond, "boolean", pre, w) as BoolExpr;
      const cond = (steady(given, [t.whenTrue, t.whenFalse, ...later]) ? given : kept(given, "boolean", pre, w)) as BoolExpr;
      const arm = (x: TextExpr, taken: BoolExpr): TextExpr => {
        const inner: Stmt[] = [];
        const value = side(x, inner);
        if (inner.length) pre.push({ kind: "if", cond: taken, then: inner, at: w.at, label: w.label });
        return value;
      };
      return { ...t, cond, whenTrue: arm(t.whenTrue, cond), whenFalse: arm(t.whenFalse, { kind: "not", expr: cond }) };
    };

    /** A call's arguments, and an inlined call's body. */
    const settleCall = (c: Call, pre: Stmt[], w: Where) => {
      const inits = operands(c.params.map((p) => ({ e: p.init as Expr | TextExpr, kind: isTextExpr(p.init) ? "text" as const : framed(p.decl.kind) })), pre, w);
      c.params.forEach((p, i) => { p.init = inits[i]; });
      if (!c.fn) c.body = body(c.body, c.result ? framed(c.result.kind) : undefined);
    };

    /** A value worked out by an `if`: the variable it ends up in. */
    const choice = (kind: "number" | "boolean", cond: BoolExpr, whenTrue: Expr, whenFalse: Expr, pre: Stmt[], w: Where): Expr => {
      const decl = temp("chosen", kind, w.at);
      const arm = (e: Expr): Stmt[] => {
        const inner: Stmt[] = [];
        const value = rewrite(e, kind, inner, w);
        inner.push(kind === "number" ? { kind: "assign", target: decl.id, value: value as NumExpr, at: w.at, label: w.label } : { kind: "assignBool", target: decl.id, value: value as BoolExpr, at: w.at, label: w.label });
        return inner;
      };
      const c = rewrite(cond, "boolean", pre, w) as BoolExpr;
      pre.push({ kind: "declare", decl, init: kind === "number" ? { kind: "const", value: 0 } : { kind: "const", value: false }, at: w.at, label: w.label });
      pre.push({ kind: "if", cond: c, then: arm(whenTrue), else: arm(whenFalse), at: w.at, label: w.label });
      return ref(decl);
    };

    /** `a && f(x)`, `a || f(x)`: what stands before the first call that may come back is one condition; each item from there on runs only when the ones before it have not decided. */
    const chain = (e: BoolExpr & { kind: "and" | "or" }, pre: Stmt[], w: Where): BoolExpr => {
      const k = e.items.findIndex((item, i) => i >= 1 && risky(item));
      if (k < 0) return { ...e, items: operands(e.items.map((x) => ({ e: x, kind: "boolean" as const })), pre, w) as BoolExpr[] };
      const head = e.items.slice(0, k).map((x) => rewrite(x, "boolean", pre, w) as BoolExpr);
      const decl = temp("so far", "boolean", w.at);
      pre.push({ kind: "declare", decl, init: head.length === 1 ? head[0] : { kind: e.kind, items: head }, at: w.at, label: w.label });
      const undecided: BoolExpr = e.kind === "and" ? { kind: "var", id: decl.id } : { kind: "not", expr: { kind: "var", id: decl.id } };
      for (const item of e.items.slice(k)) {
        const inner: Stmt[] = [];
        const value = rewrite(item, "boolean", inner, w) as BoolExpr;
        inner.push({ kind: "assignBool", target: decl.id, value, at: w.at, label: w.label });
        pre.push({ kind: "if", cond: undecided, then: inner, at: w.at, label: w.label });
      }
      return { kind: "var", id: decl.id };
    };

    /**
     * A text with every call that may come back taken out of it, into `pre`. One whose own value is such a call is
     * that call's result afterwards — a text that is looked at, where a `textCall` takes it: a copy, and the result
     * keeps its block until the next return, as it always does.
     */
    const rewriteText = (t: TextExpr, pre: Stmt[], w: Where): TextExpr => {
      if (!risky(t)) return t;
      if (t.kind === "textCall") {
        const c = t.call;
        if (!comesBack(c)) { settleCall(c, pre, w); return t; }
        settleCall(c, pre, { at: c.at, label: c.label });
        pre.push({ kind: "call", call: c, at: c.at, label: c.label });
        return c.result ? { kind: "textVar", id: c.result.decl.id } : { kind: "text", text: "" };
      }
      if (t.kind === "textTernary" && (risky(t.whenTrue) || risky(t.whenFalse))) return sidesOf(t, (x, into) => rewriteText(x, into, w), pre, w);
      return inOrder((m) => mapText(t, m), pre, w);
    };

    /** An expression with every call that may come back taken out of it, into `pre`. */
    const rewrite = (e: Expr, kind: Kind, pre: Stmt[], w: Where): Expr => {
      if (!risky(e)) return e;
      // A number or a condition worked out from texts: `f(n - 1).length`, `a == g(n)`.
      if (e.kind !== "call") {
        const look: TextMap = { num: (x) => x, bool: (x) => x, call: (c) => c, text: (x) => x };
        if (mapTextOperands(e as NumExpr | BoolExpr, look)) return inOrder((m) => mapTextOperands(e as NumExpr | BoolExpr, m)!, pre, w);
      }
      const one = (x: Expr, k: Kind) => rewrite(x, k, pre, w);
      switch (e.kind) {
        case "call": {
          const c = e.call;
          if (!comesBack(c)) { settleCall(c, pre, w); return e; }
          settleCall(c, pre, { at: c.at, label: c.label });
          pre.push({ kind: "call", call: c, at: c.at, label: c.label });
          return c.result ? ref(c.result.decl) : kind === "number" ? { kind: "const", value: 0 } : kind === "boolean" ? { kind: "const", value: false } : { kind: "unitNull" };
        }
        case "ternary":
          if (risky(e.whenTrue) || risky(e.whenFalse)) return choice(kind === "boolean" ? "boolean" : "number", e.cond, e.whenTrue, e.whenFalse, pre, w);
          return { ...e, cond: one(e.cond, "boolean") } as Expr;
        case "and": case "or": return chain(e, pre, w);
        case "not": return { ...e, expr: one(e.expr, "boolean") as BoolExpr };
        case "test": return { ...e, expr: one(e.expr, "number") as NumExpr };
        case "edge": return { ...e, cond: one(e.cond, "boolean") as BoolExpr };
        case "unary": case "cast": return { ...e, expr: one(e.expr, "number") as NumExpr } as Expr;
        case "element": return { ...e, index: one(e.index, "number") as NumExpr } as Expr;
        case "randomInt": return { ...e, bound: one(e.bound, "number") as NumExpr };
        case "memoryRead": return { ...e, address: one(e.address, "number") as NumExpr };
        case "unitField": case "unitPart": return { ...e, unit: one(e.unit, "unit") as UnitExpr } as Expr;
        case "unitAlive": case "unitFlag": return { ...e, unit: one(e.unit, "unit") as UnitExpr } as Expr;
        case "binary": case "compare": {
          const [left, right] = operands([{ e: e.left, kind: "number" }, { e: e.right, kind: "number" }], pre, w) as NumExpr[];
          return { ...e, left, right } as Expr;
        }
        case "unitSame": {
          const [left, right] = operands([{ e: e.left, kind: "unit" }, { e: e.right, kind: "unit" }], pre, w) as UnitExpr[];
          return { ...e, left, right };
        }
        case "unitDistance": {
          const [from, to] = operands([{ e: e.from, kind: "unit" }, { e: e.to, kind: "unit" }], pre, w) as UnitExpr[];
          return { ...e, from, to };
        }
        case "intrinsic": return { ...e, args: operands(e.args.map((a) => ({ e: a, kind: "number" as const })), pre, w) as NumExpr[] };
        case "unitOrderTarget": case "unitMoveTarget": return { ...e, unit: one(e.unit, "unit") as UnitExpr };
        case "unitAt": {
          const [ptr, epd, uid] = operands([e.ptr, e.epd, e.uid].map((x) => ({ e: x, kind: "number" as const })), pre, w) as NumExpr[];
          return { ...e, ptr, epd, uid };
        }
        case "pick": {
          const values = operands(askValues(e).map((x) => ({ e: x, kind: "number" as const })), pre, w) as NumExpr[];
          return mapAsk(e, () => values.shift()!);
        }
        default: return e;
      }
    };

    /** A loop whose condition holds such a call: `while (true)` with the condition worked out, and left on, at the head of its body. */
    const leaveUnless = (cond: BoolExpr, w: Where): Stmt[] => {
      const pre: Stmt[] = [];
      const c = rewrite(cond, "boolean", pre, w) as BoolExpr;
      pre.push({ kind: "if", cond: { kind: "not", expr: c }, then: [{ kind: "break", at: w.at, label: w.label }], at: w.at, label: w.label });
      return pre;
    };

    const body = (statements: Stmt[], returns: Kind | undefined): Stmt[] => {
      const out: Stmt[] = [];
      for (const s of statements) {
        if (!risky(s)) { out.push(s); continue; }
        const w: Where = { at: s.at, label: "label" in s ? s.label : "" };
        const pre: Stmt[] = [];
        const value = (e: Expr, k: Kind) => rewrite(e, k, pre, w);
        const arrayKind = (id: string): Kind => arrays.get(id)?.kind ?? "number";
        switch (s.kind) {
          case "declare": s.init = isTextExpr(s.init) ? rewriteText(s.init, pre, w) : value(s.init, framed(s.decl.kind)); break;
          case "assignText": s.value = rewriteText(s.value, pre, w); break;
          case "storeText": { const [i, v] = operands<Expr | TextExpr>([{ e: s.index, kind: "number" }, { e: s.value, kind: "text" }], pre, w); s.value = v as TextExpr; s.index = i as NumExpr; break; }
          case "releaseText": s.index = value(s.index, "number") as NumExpr; break;
          case "assign": s.value = value(s.value, "number") as NumExpr; break;
          case "assignBool": s.value = value(s.value, "boolean") as BoolExpr; break;
          case "assignUnit": s.value = value(s.value, "unit") as UnitExpr; break;
          case "declareArray":
            if (s.init) s.init = operands(s.init.map((e) => ({ e, kind: arrayKind(s.array) })), pre, w) as (NumExpr | BoolExpr)[];
            if (s.fill) s.fill = value(s.fill, arrayKind(s.array)) as NumExpr | BoolExpr;
            break;
          case "store": {
            // (Which cell first, then the value, as JavaScript has it.)
            const [i, v] = operands([{ e: s.index, kind: "number" }, { e: s.value, kind: arrayKind(s.array) }], pre, w);
            s.value = v as NumExpr | BoolExpr;
            s.index = i as NumExpr;
            break;
          }
          case "push": s.value = value(s.value, arrayKind(s.array)) as NumExpr | BoolExpr; break;
          case "setLength": s.value = value(s.value, "number") as NumExpr; break;
          case "unitWrite": {
            const [u, v] = operands<Expr>([{ e: s.unit, kind: "unit" }, { e: s.value, kind: FLAGS.has(s.field) ? "boolean" : "number" }], pre, w);
            s.unit = u as UnitExpr;
            s.value = v as NumExpr | BoolExpr;
            break;
          }
          case "select": { s.units = operands(s.units.map((e) => ({ e, kind: "unit" as const })), pre, w) as UnitExpr[]; break; }
          case "unitDo": {
            const items: { e: Expr; kind: Kind }[] = [{ e: s.unit, kind: "unit" }];
            if (s.verb.do === "damage" || s.verb.do === "heal") items.push({ e: s.verb.amount, kind: "number" });
            if (s.verb.do === "gather" || s.verb.do === "cast") items.push({ e: s.verb.target, kind: "unit" });
            const done = operands(items, pre, w);
            s.unit = done[0] as UnitExpr;
            if (s.verb.do === "damage" || s.verb.do === "heal") s.verb.amount = done[1] as NumExpr;
            if (s.verb.do === "gather" || s.verb.do === "cast") s.verb.target = done[1] as UnitExpr;
            break;
          }
          case "tableWrite": s.value = isTextExpr(s.value) ? rewriteText(s.value, pre, w) : (value(s.value, s.boolean ? "boolean" : "number") as NumExpr | BoolExpr); break;
          case "return": if (s.value) s.value = isTextExpr(s.value) ? rewriteText(s.value, pre, w) : value(s.value, returns ?? "number"); break;
          case "action": {
            const done = operands<Expr | TextExpr>([...(s.variables ?? []).map((v) => ({ e: v.expr, kind: "number" as const })), ...(s.text ? [{ e: s.text, kind: "text" as const }] : [])], pre, w);
            s.variables?.forEach((v, i) => { v.expr = done[i] as NumExpr; });
            if (s.text) s.text = done[done.length - 1] as TextExpr;
            break;
          }
          case "memoryWrite": { [s.address, s.value] = operands([s.address, s.value].map((e) => ({ e, kind: "number" as const })), pre, w) as NumExpr[]; break; }
          case "syncSend": { s.value = (operands([{ e: s.value, kind: "number" as const }], pre, w) as NumExpr[])[0]; break; }
          case "centerLocation": {
            const done = operands([s.x, s.y, ...(s.size ? [s.size.width, s.size.height] : [])].map((e) => ({ e, kind: "number" as const })), pre, w) as NumExpr[];
            [s.x, s.y] = done;
            if (s.size) s.size = { width: done[2], height: done[3] };
            break;
          }
          case "print": case "buildText": { const parts = s.parts; s.parts = inOrder((m) => mapTextParts(parts, m), pre, w); break; }
          case "switch":
            s.value = value(s.value, "number") as NumExpr;
            for (const c of s.cases) c.body = body(c.body, returns);
            break;
          case "if":
            s.cond = value(s.cond, "boolean") as BoolExpr;
            s.then = body(s.then, returns);
            if (s.else) s.else = body(s.else, returns);
            break;
          case "while":
            s.body = body(s.body, returns);
            if (s.cond && risky(s.cond)) { s.body = [...leaveUnless(s.cond, w), ...s.body]; delete s.cond; }
            break;
          case "for":
            s.body = body(s.body, returns);
            s.update = body(s.update, returns);
            if (s.cond && risky(s.cond)) { s.body = [...leaveUnless(s.cond, w), ...s.body]; delete s.cond; }
            break;
          case "do": {
            const inner = body(s.body, returns);
            if (!risky(s.cond)) { s.body = inner; break; }
            // The condition is asked before every turn but the first; `continue` comes to the head, which is where it is asked.
            const first = temp("first turn", "boolean", s.at);
            const check: Where = { at: s.at, label: s.condLabel };
            out.push({ kind: "declare", decl: first, init: { kind: "const", value: true }, at: s.at, label: s.label });
            out.push({ kind: "while", at: s.at, label: s.label, body: [
              { kind: "if", cond: { kind: "not", expr: { kind: "var", id: first.id } }, then: leaveUnless(s.cond, check), at: s.at, label: s.condLabel },
              { kind: "assignBool", target: first.id, value: { kind: "const", value: false }, at: s.at, label: s.label },
              ...inner,
            ] });
            continue;
          }
          case "unrolled": s.iterations = s.iterations.map((i) => body(i, returns)); break;
          case "parallel": s.branches = s.branches.map((b) => body(b, returns)); break;
          case "block": s.body = body(s.body, returns); break;
          case "try": s.body = body(s.body, returns); s.catch = body(s.catch, returns); break;
          case "textLoop":
            errors.push({ at: s.at, message: `${f.name} calls itself, and this loop over a text holds such a call: the loop's place in the text is not something a call can keep. Walk it by place — for (let i = 0; i < s.length; i++) — which a call keeps as it keeps any number.` });
            s.body = body(s.body, returns);
            break;
          case "unitLoop": {
            const values = operands(askValues(s).map((x) => ({ e: x, kind: "number" as const })), pre, w) as NumExpr[];
            s.filter = mapAsk(s, () => values.shift()!).filter;
            if (!risky(s.body)) { s.body = body(s.body, returns); break; }
            errors.push({ at: s.at, message: `${f.name} calls itself, and this loop over units holds such a call: the loop's place among the game's units is not something a call can keep. Collect what the loop finds into an array first, and make the calls from a loop over that array.` });
            s.body = body(s.body, returns);
            break;
          }
          case "call": settleCall(s.call, pre, w); break;
          default: break;
        }
        out.push(...pre, s);
      }
      return out;
    };

    f.body = body(f.body, f.result ? framed(f.result.kind) : undefined);

    // Every call that may come back is a statement by now, so a function with no way out is easy to see.
    const never = (statements: Stmt[]): boolean => {
      for (const s of statements) {
        if (s.kind === "call" && s.call.fn === f.id) return true;
        if (s.kind === "if" && s.else && never(s.then) && never(s.else)) return true;
        if (s.kind === "block" && never(s.body)) return true;
        // Anything else that holds a return or a throw (or is one) may be the way out.
        if (s.kind !== "remark" && (mentions(s, "return") || mentions(s, "throw"))) return false;
      }
      return false;
    };
    if (never(f.body)) errors.push({ at: f.at, message: `${f.name} calls itself on every path through it, so no call of it ever returns: the stack would run out the first time it is called. Give it a way out — an if that returns (or throws) before the call.` });

    // What each call that may come back keeps: everything of the function's but what the call itself is about to write
    // — and what the function borrows of the one it is written in, for a call that runs that one again; but nothing the
    // called function borrows itself, which is this very run's.
    // A made text an inlined call keeps to itself is done with where that call ends: no other call finds it in use.
    const times = (root: unknown, count = new Map<string, number>()): Map<string, number> => {
      if (typeof root === "string") count.set(root, (count.get(root) ?? 0) + 1);
      else if (root && typeof root === "object") for (const v of Object.values(root)) times(v, count);
      return count;
    };
    const made = (d: VarDecl) => d.kind === "text" && d.text !== "id";
    const everywhere = declarations(f.body).some(made) ? times(f.body) : new Map<string, number>();
    const passing = new Set<string>();
    eachCall(f.body, (c) => {
      if (comesBack(c)) return;
      const texts = [...c.params.map((p) => p.decl), ...(c.result ? [c.result.decl] : []), ...(c.fn ? [] : declarations(c.body))].filter(made);
      const within = texts.length ? times(c) : undefined;
      for (const d of texts) if (within!.get(d.id) === everywhere.get(d.id)) passing.add(d.id);
    });
    const takes = [...lent.get(f.id)!];
    const all = [...[...f.params, ...declarations(f.body)].filter((d) => !passing.has(d.id)).map((d) => d.id), ...takes.filter((id) => !arrays.has(id))];
    const held = [...local.get(f.id)!, ...takes.filter((id) => isLocal.has(id))];
    eachCall(f.body, (c) => {
      if (!c.fn || component.get(c.fn) !== mine) return;
      const result = c.result?.decl.id, theirs = lent.get(c.fn)!;
      c.saves = { vars: all.filter((id) => id !== result && !theirs.has(id)), arrays: held.filter((id) => !theirs.has(id)), within: f.name };
    });
  }

  return errors;
}
