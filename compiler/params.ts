/**
 * A parameter handed a variable, by value as JavaScript has it — and at no cost where that shows nothing. The front end
 * gives each one a variable of its own, a copy of what it was handed; once the whole program is walked, this pass takes
 * the copy away again, the parameter the caller's variable itself, where that variable stays as it is for as long as the
 * parameter may be read: nothing the call runs writes it (its body, the arguments after it, the functions it calls),
 * and, when the call waits, nothing that runs meanwhile does (a task, the program beside a task, another branch).
 */
import { declarations, type ArrayDecl, type Call, type FuncDecl, type Program, type Stmt, type VarDecl } from "./ir";

/** What runs on its own beside the rest: the program, a task, a branch of a `parallel`. */
interface Strand { parent: Strand | null; task: boolean; own: Set<string> }
/** What a piece of the program does: the variables and arrays it writes, the functions it calls, whether it waits. */
interface Does { writes: Set<string>; calls: Set<string>; waits: boolean }
/** A copy that may go: what it is a copy of, what runs while it may be read, and how it is taken away. */
interface Copy { decl: VarDecl; init: object; while: unknown[]; strand: Strand; inside?: string; drop: () => void }

type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => !!x && typeof x === "object";
const READS = new Set(["var", "textVar", "unitVar"]);

function without<T>(list: T[], x: T | undefined): void {
  const i = list.indexOf(x as T);
  if (i >= 0) list.splice(i, 1);
}

/** The variables and the arrays a value reads. */
function readsOf(x: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(x)) { for (const y of x) readsOf(y, into); return into; }
  if (!isNode(x)) return into;
  if (READS.has(x.kind as string)) into.add(x.id as string);
  if (typeof x.array === "string") into.add(x.array);
  for (const v of Object.values(x)) if (isNode(v)) readsOf(v, into);
  return into;
}

/** What `x` writes itself, by name (a declaration apart: it writes a variable only when `declares`). */
function written(x: Node, add: (id: string) => void, declares: boolean): void {
  if (typeof x.target === "string") add(x.target);
  if (typeof x.handle === "string") add(x.handle);
  if (typeof x.array === "string" && x.kind !== "element" && x.kind !== "length" && x.kind !== "textOf") add(x.array);
  if (x.kind === "storeText") for (const k of ["addr", "block", "chars"]) add(x[k] as string);
  if (isNode(x.was)) add(x.was.id as string);
  if (isNode(x.decl) && (declares || x.kind !== "declare")) add(x.decl.id as string);
}

/**
 * Takes away every copy among `copies` (the ids of the variables the front end made for them) that shows nothing.
 * `also`: other pieces of IR that name the same variables. What each one gone was a copy of, by its id, for whoever
 * kept its name.
 */
export function settleCopies(program: Program, functions: FuncDecl[], copies: ReadonlySet<string>, also: unknown): Map<string, string> {
  const gone = new Map<string, string>();
  if (!copies.size) return gone;
  const byId = new Map(functions.map((f) => [f.id, f]));
  const arrays = new Map<string, ArrayDecl>(program.arrays.map((a) => [a.id, a]));

  const does = (x: unknown, out: Does = { writes: new Set(), calls: new Set(), waits: false }): Does => {
    if (Array.isArray(x)) { for (const y of x) does(y, out); return out; }
    if (!isNode(x)) return out;
    written(x, (id) => out.writes.add(id), true);
    if (x.kind === "sleep" || x.kind === "parallel") out.waits = true;
    if (typeof x.fn === "string" && x.kind === undefined) out.calls.add(x.fn);
    // (A task started runs once this has given the frame back: what it writes counts where this waits.)
    if (x.kind === "start") { does((x.call as Call).params, out); return out; }
    for (const v of Object.values(x)) if (isNode(v)) does(v, out);
    return out;
  };
  const ofFunction = new Map<string, Does>();
  const inFunction = (id: string): Does | undefined => {
    if (!ofFunction.has(id) && byId.has(id)) ofFunction.set(id, does(byId.get(id)!.body));
    return ofFunction.get(id);
  };
  const own = (id: string): Set<string> => new Set([...byId.get(id)!.params, ...declarations(byId.get(id)!.body)].map((d) => d.id));
  /** Everything a piece writes, the functions it calls included, all the way down — but not the variables of `inside`, the function it is in, which a call of it again keeps (`Call.saves`): what else it writes, the program's variables and fields, counts. */
  const reaches = (d: Does, inside?: string): Set<string> => {
    const out = new Set(d.writes), seen = new Set<string>(), left = [...d.calls];
    while (left.length) {
      const id = left.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const f = inFunction(id);
      const kept = id === inside ? own(id) : undefined;
      f?.writes.forEach((w) => { if (!kept?.has(w)) out.add(w); });
      f?.calls.forEach((c) => left.push(c));
    }
    return out;
  };

  // Each strand's writes, and every copy with what runs while it is read.
  const main: Strand = { parent: null, task: false, own: new Set() };
  const writers = new Map<string, Set<Strand>>(), assigned = new Set<string>(), shared = new Set<string>(), found: Copy[] = [];
  const add = (id: string, strand: Strand) => {
    for (let a = arrays.get(id); a; a = a.slice && arrays.get(a.slice.of)) id = a.id;
    let w = writers.get(id);
    if (!w) writers.set(id, (w = new Set()));
    w.add(strand);
  };
  for (const a of program.arrays) if (a.shared) shared.add(a.id);
  for (const { decl } of program.sharedVars ?? []) shared.add(decl.id);
  /** Those another program may write while this one waits. */
  const across = new Set([...program.arrays.filter((a) => a.across).map((a) => a.id), ...(program.sharedVars ?? []).filter((s) => s.decl.across).map((s) => s.decl.id)]);
  const walk = (x: unknown, strand: Strand, inside?: string): void => {
    if (Array.isArray(x)) {
      x.forEach((s, i) => {
        if (isNode(s) && s.kind === "declare" && copies.has((s.decl as VarDecl).id)) {
          const st = s as unknown as Extract<Stmt, { kind: "declare" }>;
          found.push({ decl: st.decl, init: st.init, while: x.slice(i + 1), strand, inside, drop: () => without(x, s) });
        }
        walk(s, strand, inside);
      });
      return;
    }
    if (!isNode(x)) return;
    written(x, (id) => add(id, strand), true);
    written(x, (id) => assigned.add(id), false);
    if (isNode(x.decl)) { strand.own.add(x.decl.id as string); if (x.decl.shared) shared.add(x.decl.id as string); }
    if (x.kind === "start") {
      const c = x.call as Call, task: Strand = { parent: strand, task: true, own: new Set(c.params.map((p) => p.decl.id)) };
      for (const p of c.params) { add(p.decl.id, task); walk(p.init, strand, inside); }
      walk(c.body, task, inside);
      return;
    }
    if (x.kind === "parallel") { for (const b of x.branches as Stmt[][]) walk(b, { parent: strand, task: false, own: new Set() }, inside); return; }
    if (x.kind === undefined && Array.isArray(x.params) && Array.isArray(x.body)) {
      const c = x as unknown as Call;
      if (!c.fn) c.params.forEach((p, i) => { if (copies.has(p.decl.id)) found.push({ decl: p.decl, init: p.init, while: [c.params.slice(i + 1), c.body], strand, inside, drop: () => without(c.params, p) }); });
      if (c.fn && byId.has(c.fn)) for (const id of reaches({ writes: new Set(), calls: new Set([c.fn]), waits: false })) add(id, strand);
    }
    for (const v of Object.values(x)) if (isNode(v)) walk(v, strand, inside);
  };
  walk(program.body, main);
  for (const f of functions) walk(f.body, { parent: null, task: false, own: new Set() }, f.id);

  /** Whether something that runs while `mine` waits writes `id`: any strand but it and what waits for it — and, for a variable a task did not declare, another task of the same `start`. */
  const elsewhere = (id: string, mine: Strand): boolean => {
    const waiting = new Set([mine]);
    let root = mine;
    while (!root.task && root.parent) waiting.add((root = root.parent));
    const slots = root.task && ![...waiting].some((s) => s.own.has(id));
    return across.has(id) || (program.perPlayer && shared.has(id) && assigned.has(id)) || [...(writers.get(id) ?? [])].some((s) => slots || !waiting.has(s));
  };
  /** Whether a task started in `x` reads it: on a later frame, whatever has been written by then. */
  const startReads = (x: unknown, id: string, within = false): boolean => {
    if (Array.isArray(x)) return x.some((y) => startReads(y, id, within));
    if (!isNode(x)) return false;
    if (x.kind === "start") { const c = x.call as Call; return startReads(c.params, id, within) || startReads(c.body, id, true); }
    if (within && READS.has(x.kind as string) && x.id === id) return true;
    return Object.values(x).some((v) => isNode(v) && startReads(v, id, within));
  };

  const inits = new Map<string, object>();
  for (const c of found) {
    const reads = [...readsOf(c.init)];
    const region = does(c.while);
    const writes = reads.some((id) => assigned.has(id)) ? reaches(region, c.inside) : new Set<string>();
    if (reads.some((id) => writes.has(id) || (region.waits && elsewhere(id, c.strand)) || (assigned.has(id) && startReads(c.while, c.decl.id)))) continue;
    c.drop();
    inits.set(c.decl.id, c.init);
  }
  if (!inits.size) return gone;

  // The parameter read is what it was handed, read (which may be a parameter gone as well).
  const seen = new Set<object>();
  const put = (x: unknown): void => {
    if (!isNode(x) || seen.has(x)) return;
    seen.add(x);
    if (Array.isArray(x)) { x.forEach(put); return; }
    for (let by: object | undefined; READS.has(x.kind as string) && (by = inits.get(x.id as string));) Object.assign(x, structuredClone(by));
    for (const v of Object.values(x)) if (isNode(v)) put(v);
  };
  put([program.body, functions.map((f) => f.body), also]);
  for (const id of inits.keys()) {
    let to = inits.get(id) as Node;
    while (READS.has(to.kind as string) && inits.has(to.id as string)) to = inits.get(to.id as string) as Node;
    if (READS.has(to.kind as string)) gone.set(id, to.id as string);
  }
  return gone;
}
