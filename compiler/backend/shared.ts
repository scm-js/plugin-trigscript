/**
 * The variables programs share (`shared(…)`), in a map of our own: each a cell of its own, a list of one.
 *
 * A run keeps what it last gave a variable at the places that read it, and freshens them where it writes it (`emit.ts`).
 * Another run, or another program, writes a shared one without a word to them, so those places would hold what the
 * variable was. A cell of a list is read where it is used, every time, and so is right whoever wrote it. What it starts as
 * is in the map's data (`ArrayDecl.start`): there before the first program runs, and put back by nothing.
 */
import type { ArrayDecl, NumExpr, Program, Stmt } from "../ir";
import { startCell } from "../numbers";

/**
 * A program with the shared variables that something besides this run may write as cells: those at the top of a file, and
 * every one when the program has `several` runs. In a program that runs once, one of its own is a variable set as it starts.
 */
export function sharedCells(program: Program, several: boolean): Program {
  const vars = program.sharedVars ?? [];
  if (!vars.length) return program;
  const cells = vars.filter((s) => several || s.decl.across), own = vars.filter((s) => !cells.includes(s));
  const start: Stmt[] = own.map(({ decl, start }) => ({ kind: "declare", decl, init: decl.kind === "boolean" ? { kind: "const", value: start !== false } : { kind: "const", value: startCell(decl, start) }, at: decl.at, label: "" }));
  if (!cells.length) return { ...program, body: [...start, ...program.body] };
  const ids = new Set(cells.map((s) => s.decl.id));
  const zero: NumExpr = { kind: "const", value: 0 };
  const seen = new WeakMap<object, unknown>();
  const walk = (x: unknown): unknown => {
    if (!x || typeof x !== "object") return x;
    const known = seen.get(x);
    if (known !== undefined) return known;
    let out: unknown;
    if (Array.isArray(x)) {
      const list = x.map(walk);
      out = list.some((v, i) => v !== x[i]) ? list : x;
    } else {
      const o = x as Record<string, unknown>;
      let changed = false;
      const copy: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(o)) { const w = key === "at" ? v : walk(v); if (w !== v) changed = true; copy[key] = w; }
      if (o.kind === "var" && ids.has(o.id as string)) out = { kind: "element", array: o.id, index: zero, at: program.at, ...(o.range ? { range: o.range } : {}) };
      else if ((o.kind === "assign" || o.kind === "assignBool") && ids.has(o.target as string)) out = { kind: "store", array: o.target, index: zero, value: copy.value, at: o.at, label: o.label };
      else out = changed ? copy : x;
    }
    seen.set(x, out);
    return out;
  };
  const arrays = cells.map(({ decl, start }): ArrayDecl => ({
    id: decl.id, name: decl.name, kind: decl.kind === "boolean" ? "boolean" : "number", length: 1, shared: true, start: [Number(start)], at: decl.at,
    ...(decl.across ? { across: true } : {}), ...(decl.bits ? { bits: decl.bits } : {}), ...(decl.unsigned ? { unsigned: true } : {}), ...(decl.fixed ? { fixed: true } : {}),
  }));
  return {
    ...program,
    arrays: [...program.arrays, ...arrays],
    ...(program.functions ? { functions: walk(program.functions) as Program["functions"] } : {}),
    ...(program.pass ? { pass: walk(program.pass) as Stmt[] } : {}),
    ...(program.after ? { after: walk(program.after) as Stmt[] } : {}),
    ...(program.early ? { early: walk(program.early) as Stmt[] } : {}),
    body: [...start, ...(walk(program.body) as Stmt[])],
  };
}
