/**
 * A map of our own: what a task does between its waits, laid out once for all its slots.
 *
 * A task (`start`) that can run several times at once is laid out once for each of its slots (`planTasks` in `emit.ts`), an
 * async handler of `on.killed()` with `by` once more for each player: 128 copies of a short handler, and 800 with `max:
 * 100`. A slot's variables are its own, so the copies differ in the cells they name — but a run of statements with no
 * wait in it goes from its first to its last while nothing else runs, and one copy serves every slot: a function, the
 * slot's variables handed to it and those it writes taken back. It is what a function of the script's own, called from
 * the handler, always was.
 *
 * Only in a program whose tasks are large (`TASKS_LARGE`): a call takes a few triggers more than the statements where
 * they are, and a small map is the same as before.
 */
import { append } from "./graph";
import type { BoolExpr, Call, FuncDecl, NumExpr, Program, Stmt, VarDecl } from "../ir";

type StartStmt = Extract<Stmt, { kind: "start" }>;

/** The parts of the IR a program's tasks take, over all their slots, from which on they share. */
const TASKS_LARGE = 30_000;
/** The fewest parts a run of statements has that is worth a call, and how many more for each variable handed over. */
const RUN_LEAST = 10, HAND_OVER = 2;
/** The most of a slot's variables handed to one function. */
const HANDS_MOST = 12;

/** Statements a function shared by the slots cannot hold: they wait, start or stop something, or go through an error. */
const NEVER = new Set(["sleep", "parallel", "start", "cancel", "uncaught", "throw", "try", "watch", "textBlock", "edge", "taskHandle", "running"]);
const LOOPS = new Set(["while", "for", "do", "unitLoop", "textLoop"]);

/** Every string in a piece of IR: the names it uses are among them. */
function strings(x: unknown, into: Set<string>): Set<string> {
  if (typeof x === "string") into.add(x);
  else if (x && typeof x === "object") for (const v of Object.values(x)) strings(v, into);
  return into;
}

/** The parts of a piece of IR, about as many as the triggers it takes: those the emitter writes out into far more counted so. */
export function sizeOf(x: unknown): number {
  if (!x || typeof x !== "object") return 0;
  const s = x as { kind?: string; size?: unknown; parts?: { kind: string }[] };
  let n = Array.isArray(x) ? 0 : s.kind === "centerLocation" ? (s.size ? 40 : 250) : s.kind === "print" && s.parts ? 5 + 15 * s.parts.filter((p) => p.kind !== "text").length : 1;
  for (const v of Object.values(x)) if (v && typeof v === "object") n += sizeOf(v);
  return n;
}

function declared(x: unknown, into: Map<string, VarDecl>): Map<string, VarDecl> {
  if (!x || typeof x !== "object") return into;
  if (Array.isArray(x)) { for (const y of x) declared(y, into); return into; }
  const d = (x as { decl?: VarDecl }).decl;
  if (d && typeof d === "object" && typeof d.id === "string" && typeof d.kind === "string") into.set(d.id, d);
  for (const v of Object.values(x)) if (v && typeof v === "object") declared(v, into);
  return into;
}

/** The blocks of a task's texts, each slot's its own: `block` of every `textBlock` whose variable is the task's. */
function blocksOf(x: unknown, task: number, into = new Set<string>()): Set<string> {
  if (!x || typeof x !== "object") return into;
  const o = x as { kind?: string; decl?: VarDecl; block?: string };
  if (o.kind === "textBlock" && o.decl?.task === task) into.add(o.block!);
  for (const v of Object.values(x)) blocksOf(v, task, into);
  return into;
}

/** The starts that may run in several slots (`planTasks`'s own rule: in a loop, or met twice; it takes none inside one of those). */
function manyStarts(body: Stmt[]): StartStmt[] {
  const seen = new Map<StartStmt, number>(), many = new Set<StartStmt>();
  const visit = (x: unknown, looped: boolean): void => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) { for (const y of x) visit(y, looped); return; }
    const o = x as Record<string, unknown>;
    if (o.kind === "start" && typeof o.task === "number" && o.call) {
      const s = o as unknown as StartStmt;
      seen.set(s, (seen.get(s) ?? 0) + 1);
      if (looped || seen.get(s)! > 1) many.add(s);
      visit(s.call.params, looped);
      visit(s.call.body, false);
      return;
    }
    const loop = typeof o.kind === "string" && LOOPS.has(o.kind);
    for (const v of Object.values(o)) if (v && typeof v === "object") visit(v, looped || loop);
  };
  visit(body, false);
  return [...many].filter((s) => s.max > 1);
}

/** The functions an error may come out of: one with a `throw` outside its own `try`s, one that may run out of stack, or a call of such a one (as the emitter's `mayThrow`). */
function throwers(functions: FuncDecl[]): Set<string> {
  const out = new Set<string>();
  const escapes = (x: unknown): boolean => {
    if (!x || typeof x !== "object") return false;
    if (Array.isArray(x)) return x.some(escapes);
    const o = x as Record<string, unknown>;
    if (o.kind === "throw" || o.saves || (typeof o.fn === "string" && out.has(o.fn))) return true;
    if (o.kind === "try") return escapes(o.catch);
    return Object.values(o).some(escapes);
  };
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of functions) if (!out.has(f.id) && escapes(f.body)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** The program with what its tasks' slots can share in functions of its own; the same program when that is not worth it. */
export function outlined(program: Program): Program {
  const many = manyStarts(program.body);
  if (many.reduce((n, s) => n + s.max * sizeOf(s.call.body), 0) < TASKS_LARGE) return program;
  const functions = new Map((program.functions ?? []).map((f) => [f.id, f])), arrays = new Map(program.arrays.map((a) => [a.id, a]));
  const throwing = throwers(program.functions ?? []);
  const made: FuncDecl[] = [], bodies = new Map<StartStmt, Stmt[]>();
  // How often each name stands in the program, a task's body apart: a name of a run that stands nowhere else is the run's.
  const mentions = new Map<string, number>();
  const count = (x: unknown, by: number, into: Map<string, number>): void => {
    if (typeof x === "string") into.set(x, (into.get(x) ?? 0) + by);
    else if (x && typeof x === "object") for (const v of Object.values(x)) count(v, by, into);
  };
  count([program.body, program.functions ?? [], program.arrays, program.pass ?? [], program.after ?? [], program.early ?? []], 1, mentions);
  /** What a function names, itself or through another it calls. */
  const reached = new Map<string, Set<string>>();
  const reach = (id: string): Set<string> => {
    let out = reached.get(id);
    if (out) return out;
    reached.set(id, (out = new Set()));
    const names = strings(functions.get(id)!, new Set());
    for (const n of names) out.add(n);
    for (const n of names) if (n !== id && functions.has(n)) for (const m of reach(n)) out.add(m);
    return out;
  };
  const all = declared(program.body, new Map());
  for (const s of many) {
    // (Those of the task's variables. One declared in it without the task's number is worked out and used up in one step, and
    // has one cell for all: a list's scratch numbers.)
    const mine = new Map([...all.values()].filter((d) => d.task === s.task).map((d) => [d.id, d]));
    // (A text's block is named where it is written and printed, and cannot be handed over: a function that names one is laid
    // out for each slot after all, `planTasks`.)
    const blocks = blocksOf(program.body, s.task);
    // (A name with no declaration that the rewriters keep between parts of one expression: `planTasks`.)
    const kept = (id: string) => /^@t.+\.\d+$/.test(id) && !all.has(id);
    /** A run as a call of a function of its own; null when it cannot be one, or is not worth it. */
    const share = (given: Stmt[]): Stmt[] | null => {
      const size = sizeOf(given);
      if (size < RUN_LEAST) return null;
      const before = new Map<string, number>();
      count(given, 1, before);
      // (A variable declared in the run and read after it is declared before it, and given its value in it.)
      const lifted = given.filter((x): x is Extract<Stmt, { kind: "declare" }> => x.kind === "declare" && !x.decl.held && (x.decl.kind === "number" || x.decl.kind === "boolean") && mine.has(x.decl.id) && before.get(x.decl.id) !== mentions.get(x.decl.id));
      const run = given.map((x): Stmt => (x.kind === "declare" && lifted.includes(x) ? ({ kind: x.decl.kind === "boolean" ? "assignBool" : "assign", target: x.decl.id, value: x.init, at: x.at, label: x.label } as Stmt) : x));
      const inside = declared(run, new Map()), here = new Map<string, number>();
      count(run, 1, here);
      const reads = new Set<string>(), writes = new Set<string>();
      let ok = [...inside.values()].every((d) => !d.held && d.kind !== "unit" && d.kind !== "text" && (!mine.has(d.id) || here.get(d.id) === mentions.get(d.id)));
      // What it names of the slot's: read as a value or given one, and nothing else.
      const walk = (x: unknown): void => {
        if (!ok || !x) return;
        if (typeof x === "string") { if (mine.has(x) && !inside.has(x)) ok = false; else if (kept(x) && here.get(x) !== mentions.get(x)) ok = false; return; }
        if (typeof x !== "object") return;
        if (Array.isArray(x)) { for (const y of x) walk(y); return; }
        const o = x as Record<string, unknown>;
        for (const [k, v] of Object.entries(o)) {
          const own = typeof v === "string" && mine.has(v) && !inside.has(v);
          if (own && k === "id" && o.kind === "var") reads.add(v);
          else if (own && k === "target" && (o.kind === "assign" || o.kind === "assignBool")) writes.add(v);
          else walk(v);
        }
      };
      walk(run);
      if (!ok) return null;
      const hands = [...new Set([...reads, ...writes])];
      if (hands.length > HANDS_MOST || size < RUN_LEAST + HAND_OVER * (hands.length + writes.size)) return null;
      if (hands.some((id) => { const d = mine.get(id)!; return d.kind !== "number" && d.kind !== "boolean"; })) return null;
      for (const id of here.keys()) {
        if (blocks.has(id)) return null;
        const f = functions.get(id), a = arrays.get(id);
        if (f && [...reach(id)].some((n) => mine.has(n) || kept(n) || blocks.has(n))) return null;
        if (a && [...strings(a, new Set())].some((n) => mine.has(n) && !inside.has(n))) return null;
      }
      const at = (run.find((x) => "at" in x) as { at: FuncDecl["at"] }).at, id = `@shared.${s.task}.${made.length}`;
      const cell = new Map(hands.map((h): [string, VarDecl] => {
        const { task: _, everywhere: _e, scoped: _s, ...d } = mine.get(h)!;
        return [h, { ...d, id: `${id}.${h}`, routed: true }];
      }));
      const renamed = (x: unknown): unknown => {
        if (Array.isArray(x)) return x.map(renamed);
        if (!x || typeof x !== "object") return typeof x === "string" ? cell.get(x)?.id ?? x : x;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(x)) {
          if (k === "decl" && v && typeof v === "object") { const { task: _, ...d } = v as VarDecl; out[k] = d; }
          else out[k] = renamed(v);
        }
        return out;
      };
      made.push({ id, name: id, params: [...cell.values()], body: renamed(run) as Stmt[], at });
      const call: Call = { fn: id, name: id, at, label: "", params: hands.map((h) => ({ decl: cell.get(h)!, init: { kind: "var", id: h }, label: "" })), body: [] };
      return [
        ...lifted.map((x): Stmt => ({ ...x, init: x.decl.kind === "boolean" ? { kind: "const", value: false } as BoolExpr : { kind: "const", value: 0 } as NumExpr })),
        { kind: "call", call, at, label: "" },
        ...[...writes].map((h): Stmt => (mine.get(h)!.kind === "boolean" ? { kind: "assignBool", target: h, value: { kind: "var", id: cell.get(h)!.id } as BoolExpr, at, label: "" } : { kind: "assign", target: h, value: { kind: "var", id: cell.get(h)!.id } as NumExpr, at, label: "" })),
      ];
    };
    /** Whether a statement goes on to the one after it by itself, with no wait in it (`brk`, `cont`, `called`: a break, a continue, a return in it stays in what is around it). */
    const whole = (x: unknown, brk = false, cont = false, called = false): boolean => {
      if (!x || typeof x !== "object") return true;
      if (Array.isArray(x)) return x.every((y) => whole(y, brk, cont, called));
      const o = x as Record<string, unknown>, kind = typeof o.kind === "string" ? o.kind : "";
      // (An error out of a function leaves for the task's `catch` past what hands the slot its variables back.)
      if (NEVER.has(kind) || typeof o.slotOf === "number" || o.saves || (typeof o.fn === "string" && throwing.has(o.fn))) return false;
      if ((kind === "break" && !brk) || (kind === "continue" && !cont) || (kind === "return" && !called)) return false;
      // (An inlined call's body: a return in it leaves the call, a break none of the loops around the call.)
      if (Array.isArray(o.params) && Array.isArray(o.body)) return whole(o.params, false, false, called) && whole(o.body, false, false, true);
      // (A break in a switch ends the switch; a continue is the loop's around it.)
      const loop = LOOPS.has(kind) || kind === "unrolled";
      return Object.values(o).every((v) => !v || typeof v !== "object" || whole(v, brk || loop || kind === "switch", cont || loop, called));
    };
    /** A run shared, or each half of it that can be. */
    const split = (run: Stmt[]): Stmt[] => {
      const as = share(run);
      if (as) return as;
      if (sizeOf(run) < RUN_LEAST) return run;
      if (run.length === 1) return [inner(run[0])];
      const half = run.length >> 1;
      return [...split(run.slice(0, half)), ...split(run.slice(half))];
    };
    const list = (stmts: Stmt[]): Stmt[] => {
      const out: Stmt[] = [];
      let run: Stmt[] = [];
      const flush = () => {
        if (run.length) append(out, split(run));
        run = [];
      };
      for (const x of stmts) {
        if (whole(x)) { run.push(x); continue; }
        flush();
        out.push(inner(x));
      }
      flush();
      return out;
    };
    /** A statement that waits somewhere: the lists in it. */
    const inner = (x: Stmt): Stmt => {
      switch (x.kind) {
        case "if": return { ...x, then: list(x.then), ...(x.else ? { else: list(x.else) } : {}) };
        case "while": case "for": case "do": case "block": return { ...x, body: list(x.body) } as Stmt;
        case "unrolled": return { ...x, iterations: x.iterations.map(list) };
        case "switch": return { ...x, cases: x.cases.map((c) => ({ ...c, body: list(c.body) })) };
        case "try": return { ...x, body: list(x.body), catch: list(x.catch) };
        case "parallel": return { ...x, branches: x.branches.map(list) };
        case "call": return x.call.fn === undefined ? { ...x, call: { ...x.call, body: list(x.call.body) } } : x;
        default: return x;
      }
    };
    bodies.set(s, list(s.call.body));
  }
  if (!made.length) return program;
  // (The same statement met twice stays one: a condition's latch, and a start's slots, go by it.)
  const put = <T,>(x: T, seen = new Map<object, unknown>()): T => {
    if (!x || typeof x !== "object") return x;
    if (seen.has(x)) return seen.get(x) as T;
    let to: unknown = x;
    const body = bodies.get(x as unknown as StartStmt);
    if (body) to = { ...x, call: { ...(x as unknown as StartStmt).call, body } };
    else if (Array.isArray(x)) { const items = x.map((y) => put(y, seen)); if (items.some((y, i) => y !== x[i])) to = items; }
    else {
      const changed = Object.entries(x).flatMap(([k, v]) => { const n: unknown = put(v, seen); return n === v ? [] : [[k, n]]; });
      if (changed.length) to = { ...x, ...Object.fromEntries(changed) };
    }
    seen.set(x, to);
    return to as T;
  };
  return { ...program, body: put(program.body), functions: [...(program.functions ?? []), ...made] };
}
