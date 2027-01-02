/**
 * What the compiler checks a program's IR for before the backend gets it (`checkProgram`):
 * what would freeze the game or cannot be built, said at the node, and what its lines are
 * worth a word about (`hints`).
 *
 * The rule a program has to keep: a loop that never sleeps never gives the frame back. The
 * body of a program runs to completion within the frame, so a loop whose condition never
 * moves would freeze the game. A loop with no `sleep()` on some path around it, whose
 * condition does not mention a variable the body assigns, is an error naming the loop.
 */
import { askValues, bodiesOf, declarations, eachCall, isTextExpr, isUnitExpr, mapText, mapTextOperands, mapTextParts, NO_UNIT_TYPE, programDeclarations, type ArrayDecl, type At, type BoolExpr, type Call, type FuncDecl, type NumExpr, type Program, type Stmt, type TextExpr, type TextMap, type UnitExpr, type VarDecl } from "./ir";
import type { LineHint } from "./compiler";
import { ActionType, ConditionType, ResourceType } from "../vendor/triggers";

/** The actions that make units, whose count is their `modifier`. */
const MAKES: ReadonlySet<number> = new Set([ActionType.CreateUnit, ActionType.CreateUnitWithProperties]);

/** The actions that change which units there are, whose they are, or where a unit or a location is. */
const CHANGES_UNITS: ReadonlySet<number> = new Set([...MAKES, ActionType.KillUnit, ActionType.KillUnitAt, ActionType.RemoveUnit, ActionType.RemoveUnitAt, ActionType.MoveUnit, ActionType.MoveLocation, ActionType.GiveUnits]);

/** `endless`: a loop that would freeze the game, as far as what compiled of it says. */
export interface ProgramDiagnostic { at: At; message: string; endless?: boolean }

/** A program's faults, each with the node it is at, and what its lines are worth a word about. */
export function checkProgram(program: Program): { errors: ProgramDiagnostic[]; hints: LineHint[] } {
  const errors: ProgramDiagnostic[] = [];
  const functions = new Map((program.functions ?? []).map((f) => [f.id, f]));
  const decls = new Map(programDeclarations(program).map((d) => [d.id, d]));
  const hints: LineHint[] = [];
  let made: Names | undefined;
  const names: Names = (id) => (made ??= namesOf(program))(id);
  // The program's body, then the body of every function that is called: each is checked as the statements it is.
  for (const body of bodiesOf(program)) {
    WINDOWS = new Map((program.arrays ?? []).flatMap((a) => (a.slice ? [[a.id, a.slice.of] as const] : a.through ? [[a.id, a.through.ptr] as const] : [])));
    checkSleeps(body, errors, functions, names);
    checkDivisions(body, errors);
    checkWidths(body, errors, decls, new Map((program.arrays ?? []).map((a) => [a.id, a])));
    checkUnitLoops(body, errors);
    checkTextLoops(body, errors);
    remarks(body, hints);
  }
  scans(program, hints);
  return { errors, hints };
}

/** Every expression of a statement list, calls' bodies included. */
function expressions(body: Stmt[], visit: (e: NumExpr | BoolExpr) => void, pick?: (u: UnitExpr & { kind: "pick" }) => void, calls?: (c: Call) => void) {
  const unit = (u: UnitExpr): void => { if (u.kind === "call") call(u.call); else if (u.kind === "pick") { pick?.(u); askValues(u).forEach(expr); } else if (u.kind === "unitAt") { expr(u.ptr); expr(u.epd); expr(u.uid); } else if (u.kind === "unitOrderTarget" || u.kind === "unitMoveTarget") unit(u.unit); };
  const any = (e: NumExpr | BoolExpr | UnitExpr | TextExpr) => (isTextExpr(e) ? text(e) : isUnitExpr(e) ? unit(e) : expr(e));
  const looks: TextMap = { num: (e) => { expr(e); return e; }, bool: (e) => { expr(e); return e; }, call: (c) => { call(c); return c; } };
  const text = (t: TextExpr) => { mapText(t, looks); };
  const expr = (e: NumExpr | BoolExpr) => {
    visit(e);
    if (mapTextOperands(e, looks)) return;
    switch (e.kind) {
      case "unitField": case "unitPart": case "unitAlive": case "unitFlag": unit(e.unit); break;
      case "unitSame": unit(e.left); unit(e.right); break;
      case "unitDistance": unit(e.from); unit(e.to); break;
      case "unary": case "cast": expr(e.expr); break;
      case "element": expr(e.index); break;
      case "binary": case "compare": expr(e.left); expr(e.right); break;
      case "ternary": expr(e.cond); expr(e.whenTrue); expr(e.whenFalse); break;
      case "intrinsic": e.args.forEach(expr); break;
      case "randomInt": expr(e.bound); break;
      case "memoryRead": expr(e.address); break;
      case "and": case "or": e.items.forEach(expr); break;
      case "not": expr(e.expr); break;
      case "test": expr(e.expr); break;
      case "edge": expr(e.cond); break;
      case "running": expr(e.task); break;
      case "call": call(e.call); break;
      default: break;
    }
  };
  const call = (c: Call) => { calls?.(c); for (const p of c.params) any(p.init); c.body.forEach(stmt); };
  const stmt = (s: Stmt) => {
    switch (s.kind) {
      case "declare": if (!s.failed) any(s.init); break;
      case "assign": case "assignBool": expr(s.value); break;
      case "declareArray": s.init?.forEach(expr); if (s.fill) expr(s.fill); break;
      case "store": expr(s.index); expr(s.value); break;
      case "push": expr(s.value); break;
      case "setLength": expr(s.value); break;
      case "assignUnit": unit(s.value); break;
      case "assignText": text(s.value); break;
      case "storeText": expr(s.index); text(s.value); break;
      case "releaseText": expr(s.index); break;
      case "textLoop": text(s.of); s.body.forEach(stmt); break;
      case "unitLoop": askValues(s).forEach(expr); s.body.forEach(stmt); break;
      case "unitWrite": unit(s.unit); expr(s.value); break;
      case "unitDo": unit(s.unit); if (s.verb.do === "damage" || s.verb.do === "heal") expr(s.verb.amount); if (s.verb.do === "gather" || s.verb.do === "cast") unit(s.verb.target); break;
      case "select": s.units.forEach(unit); break;
      case "tableWrite": any(s.value); break;
      case "memoryWrite": expr(s.address); expr(s.value); break;
      case "if": expr(s.cond); s.then.forEach(stmt); s.else?.forEach(stmt); break;
      case "while": if (s.cond) expr(s.cond); s.body.forEach(stmt); break;
      case "do": s.body.forEach(stmt); expr(s.cond); break;
      case "for": if (s.cond) expr(s.cond); s.update.forEach(stmt); s.body.forEach(stmt); break;
      case "unrolled": s.iterations.forEach((i) => i.forEach(stmt)); break;
      case "parallel": s.branches.forEach((b) => b.forEach(stmt)); break;
      // (A started task runs once this has let the frame go: nothing it assigns is assigned here, `assigned`.)
      case "start": if (calls) s.call.params.forEach((p) => any(p.init)); else call(s.call); break;
      case "cancel": expr(s.task); break;
      case "switch": expr(s.value); s.cases.forEach((c) => c.body.forEach(stmt)); break;
      case "return": if (s.value) any(s.value); break;
      case "action": for (const v of s.variables ?? []) expr(v.expr); if (s.text) text(s.text); break;
      case "centerLocation": expr(s.x); expr(s.y); if (s.size) { expr(s.size.width); expr(s.size.height); } break;
      case "syncSend": expr(s.value); break;
      case "print": case "buildText": mapTextParts(s.parts, looks); break;
      case "call": call(s.call); break;
      case "block": s.body.forEach(stmt); break;
      case "try": s.body.forEach(stmt); s.catch.forEach(stmt); break;
      default: break;
    }
  };
  body.forEach(stmt);
}

/** Every statement of a list, nested ones and calls' bodies (as statements) included; a started task's body unless `tasks` is false. */
function statements(body: Stmt[], visit: (s: Stmt) => void, tasks = true) {
  const stmt = (s: Stmt) => {
    visit(s);
    switch (s.kind) {
      case "if": s.then.forEach(stmt); s.else?.forEach(stmt); break;
      case "while": case "do": case "unitLoop": case "textLoop": s.body.forEach(stmt); break;
      case "for": s.body.forEach(stmt); s.update.forEach(stmt); break;
      case "unrolled": s.iterations.forEach((i) => i.forEach(stmt)); break;
      case "parallel": s.branches.forEach((b) => b.forEach(stmt)); break;
      case "start": if (tasks) s.call.body.forEach(stmt); break;
      case "switch": s.cases.forEach((c) => c.body.forEach(stmt)); break;
      case "call": s.call.body.forEach(stmt); break;
      case "block": s.body.forEach(stmt); break;
      case "try": s.body.forEach(stmt); s.catch.forEach(stmt); break;
      default: break;
    }
  };
  body.forEach(stmt);
}

/** A loop over units runs within the frame it starts in: the unit table moves between frames, so there is no place to come back to. */
function checkUnitLoops(body: Stmt[], out: ProgramDiagnostic[]) {
  statements(body, (s) => {
    if (s.kind !== "unitLoop") return;
    statements(s.body, (inner) => {
      if (inner.kind === "parallel") out.push({ at: inner.at, message: "await inside a loop over units: the loop looks at the game's units as they are in one frame and cannot be left half way. Collect the units into an array first, and await in a loop over that array." });
      if (inner.kind === "sleep") out.push({ at: inner.at, message: "sleep() inside a loop over units: the loop looks at the game's units as they are in one frame and cannot be left half way. To do something to one unit at a time, find it again after each sleep: while (true) { const u = first(…); if (!u) break; u.kill(); sleep(seconds(1)); }" });
    }, false);
  });
}

/** A loop over a text walks it once, within the frame: where it has got to is not something a sleep can keep. */
function checkTextLoops(body: Stmt[], out: ProgramDiagnostic[]) {
  statements(body, (s) => {
    if (s.kind !== "textLoop") return;
    statements(s.body, (inner) => {
      if (inner.kind === "parallel") out.push({ at: inner.at, message: "await inside a for…of over a text: the loop walks the text once, within the frame. A loop over its places can wait between turns: for (let i = 0; i < s.length; i++) { … }" });
      if (inner.kind === "sleep") out.push({ at: inner.at, message: "sleep() inside a for…of over a text: the loop walks the text once, within the frame. A loop over its places can sleep between turns: for (let i = 0; i < s.length; i++) { const ch = s[i]; … sleep(frames(2)); }" });
    }, false);
  });
}

/**
 * The actions a body comes to with no `if` on the way: those inside one are left out, and those after one that may leave
 * (`if (!n) return;`), for what is asked there may be the very thing (`if (w.count > 0) createUnit(…)` over a list of the script's).
 */
function unasked(body: Stmt[], visit: (s: Stmt) => void): void {
  const goes = (s: Stmt): boolean => { let out = false; statements([s], (t) => { if (t.kind === "return" || t.kind === "break" || t.kind === "continue" || t.kind === "throw") out = true; }); return out; };
  /** Whether what follows the list is still come to whatever was asked. */
  const list = (xs: Stmt[]): boolean => {
    for (const s of xs) {
      switch (s.kind) {
        case "if": case "switch": case "try": if (goes(s)) return false; break;
        case "while": case "do": case "for": case "unitLoop": case "textLoop": list(s.body); break;
        case "unrolled": s.iterations.forEach(list); break;
        case "parallel": s.branches.forEach(list); break;
        case "call": case "start": list(s.call.body); break;
        case "block": if (!list(s.body)) return false; break;
        case "return": case "break": case "continue": case "throw": return false;
        default: visit(s);
      }
    }
    return true;
  };
  list(body);
}

/** What a loop over units, or a pick, costs: a word at the end of the line. */
function scans(program: Program, out: LineHint[]) {
  const SLOTS = "every unit on the map (the game's unit table, as far as the units in use reach)";
  const each = program.perPlayer ? ", once for each player the program runs for" : "";
  const seen = new Set<string>();
  const hint = (at: At, label: string, note: string) => {
    const key = `${at.file}:${at.line}:${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ file: at.file, line: at.line, label, note });
  };
  for (const body of bodiesOf(program)) statements(body, (s) => { if (s.kind === "for" && s.sorts) hint(s.at, "sorts in the frame", `${s.sorts} is sorted where it stands, within the frame: each item is taken in hand and the ones that go after it moved up. Nearly in order already, that is a pass over the list; in no order it is the length squared — a few dozen items are nothing, a few hundred every frame will be felt.`); });
  // A call that stands in an expression (`unitsOf(P1).some(…)` in an if) has statements of its own, which the walk over statements does not reach.
  const everywhere = (body: Stmt[], visit: (s: Stmt) => void) => { statements(body, visit); expressions(body, (e) => { if (e.kind === "call") statements(e.call.body, visit); }); };
  // createUnit() with a count of 0 known when the script is built.
  for (const body of bodiesOf(program)) unasked(body, (s) => { if (s.kind === "action" && MAKES.has(s.record.type) && s.record.modifier === 0 && !s.variables?.some((v) => v.field === "modifier")) hint(s.at, "0 makes one unit", "A count of 0 that is known when the script is built makes one unit: the game's own Create Unit does. A count held in a variable that comes to 0 makes none. For none here, leave the line out, or put it under an if."); });
  // on.order() / on.morphed(): the frame's events pass looks at every unit on the map, for as long as the game runs.
  for (const body of bodiesOf(program)) everywhere(body, (s) => { if (s.kind === "unitLoop" && (s.source === "ordered" || s.source === "morphed")) hint(s.at, "watches every unit", `Every frame, for the rest of the game, each unit on the map has its ${s.source === "ordered" ? "order" : "type"} looked at: about 100 conditions and actions a unit (on.order() and on.morphed() together, about 140), so 200 units cost about 20,000 a frame of Remastered's 500,000. Paid once however many listeners there are.`); });
  // on.attacked(): the same, and five things of each.
  for (const body of bodiesOf(program)) everywhere(body, (s) => { if (s.kind === "unitLoop" && s.source === "attacked") hint(s.at, "watches every unit", "Every frame, for the rest of the game, each unit on the map has its hit points, its shields, its type and its last attacker looked at: 200 units take about 0.02 ms a frame, and each hit about 0.013 ms more. A frame has about 15 ms on a fast computer before the game stutters. The map is about 120 KB larger. Paid once however many listeners there are, on.order() and on.morphed() among them."); });
  for (const body of bodiesOf(program)) everywhere(body, (s) => { if (s.kind === "unitLoop" && !s.source) hint(s.at, "scans units", `Looks at ${SLOTS} every time the line runs${each}, and runs the body for the ones that match. Fine once or a few times a second; inside a loop that runs every frame, ask whether it needs to.`); });
  for (const body of bodiesOf(program)) expressions(body, () => {}, (u) => hint(u.at, u.by === "random" ? "scans units ×2" : "scans units", u.by === "random"
    ? `Looks at ${SLOTS} twice every time the line runs${each}: once to count the units that match, once to take the one drawn.`
    : `Looks at ${SLOTS} every time the line runs${each}. Keep the unit in a variable when several lines need it.`));
}

/** A divisor known when the script is built has to be a whole number other than 0; a variable that is 0 in the game gives 0. */
function checkDivisions(body: Stmt[], out: ProgramDiagnostic[]) {
  expressions(body, (e) => {
    if (e.kind !== "binary" || (e.op !== "/" && e.op !== "%") || e.right.kind !== "const") return;
    const d = e.right.value;
    if (!Number.isInteger(d) || d === 0) out.push({ at: e.at, message: `Divide by a whole number other than 0, not ${d}.` });
  });
}

/**
 * A constant put into a `u8` / `u16` has to fit: the game would stop it at the top without a word. A cell of a `u8[]` /
 * `u16[]` as much as a variable — stored, pushed or declared with.
 */
function checkWidths(body: Stmt[], out: ProgramDiagnostic[], decls: Map<string, VarDecl>, arrays: Map<string, ArrayDecl>) {
  const fits = (id: string, value: NumExpr | BoolExpr | UnitExpr | TextExpr, at: At) => {
    const d = decls.get(id);
    if (!d?.bits || value.kind !== "const" || typeof value.value !== "number") return;
    const max = 2 ** d.bits - 1;
    if (value.value > max || value.value < 0) out.push({ at, message: `${d.name} is a u${d.bits} and holds 0 … ${max}, not ${value.value}.` });
  };
  const cell = (id: string, value: NumExpr | BoolExpr | undefined, at: At) => {
    const a = arrays.get(id);
    if (!a?.bits || !value || value.kind !== "const" || typeof value.value !== "number") return;
    const max = 2 ** a.bits - 1;
    if (value.value > max || value.value < 0) out.push({ at, message: `${a.name} is an array of u${a.bits} and each cell holds 0 … ${max}, not ${value.value}.` });
  };
  const stmt = (s: Stmt) => {
    switch (s.kind) {
      case "declare": if (!s.failed) fits(s.decl.id, s.init, s.at); break;
      case "assign": fits(s.target, s.value, s.at); break;
      case "store": case "push": cell(s.array, s.value, s.at); break;
      case "declareArray": for (const v of s.init ?? []) cell(s.array, v, s.at); cell(s.array, s.fill, s.at); break;
      case "if": s.then.forEach(stmt); s.else?.forEach(stmt); break;
      case "while": case "do": case "unitLoop": case "textLoop": s.body.forEach(stmt); break;
      case "for": s.body.forEach(stmt); s.update.forEach(stmt); break;
      case "unrolled": s.iterations.forEach((i) => i.forEach(stmt)); break;
      case "parallel": s.branches.forEach((b) => b.forEach(stmt)); break;
      case "start": for (const p of s.call.params) fits(p.decl.id, p.init, s.call.at); s.call.body.forEach(stmt); break;
      case "switch": s.cases.forEach((c) => c.body.forEach(stmt)); break;
      case "call": for (const p of s.call.params) fits(p.decl.id, p.init, s.call.at); s.call.body.forEach(stmt); break;
      case "block": s.body.forEach(stmt); break;
      case "try": s.body.forEach(stmt); s.catch.forEach(stmt); break;
      default: break;
    }
  };
  body.forEach(stmt);
}

/** The `remark` statements, as hints for their lines: those of calls inside expressions too. */
function remarks(body: Stmt[], out: LineHint[]) {
  const visit = (root: unknown): void => {
    if (Array.isArray(root)) { root.forEach(visit); return; }
    if (!root || typeof root !== "object") return;
    const o = root as Record<string, unknown>;
    if (o.kind === "remark") {
      // (A function's body inlined at several calls says the same of its line each time: once is enough.)
      const r = o as Extract<Stmt, { kind: "remark" }>;
      if (r.short && !out.some((h) => h.file === r.at.file && h.line === r.at.line && h.label === r.short)) out.push({ file: r.at.file, line: r.at.line, label: r.short, note: r.text, ...(r.warning ? { warning: true } : {}) });
      return;
    }
    Object.values(o).forEach((v) => { if (v && typeof v === "object") visit(v); });
  };
  visit(body);
}

/** The variables a statement list assigns (declares count too), by id — and `THE_GAME` when it takes an action, which may change what a read finds. */
function assigned(body: Stmt[], functions: Map<string, FuncDecl>, into = new Set<string>()): Set<string> {
  const followed = new Set<string>();
  const stmt = (s: Stmt) => {
    switch (s.kind) {
      case "action": case "unitWrite": case "unitDo": case "tableWrite": case "memoryWrite": case "centerLocation": case "syncSend": case "select": into.add(THE_GAME); unitsChanged(s).forEach((id) => into.add(id)); if (s.kind === "action" && s.made !== undefined) into.add(s.made); break;
      case "declare": into.add(s.decl.id); break;
      case "assign": case "assignBool": case "assignUnit": case "assignText": into.add(s.target); break;
      case "textLoop": into.add(s.decl.id); s.body.forEach(stmt); break;
      case "store": case "declareArray": case "push": case "pop": case "setLength": into.add(whole(s.array)); break;
      case "storeText": into.add(whole(s.addr)); break;
      case "releaseText": into.add(whole(s.block)); break;
      case "unitLoop": into.add(s.decl.id); if (s.was) into.add(s.was.id); s.body.forEach(stmt); break;
      case "if": s.then.forEach(stmt); s.else?.forEach(stmt); break;
      case "while": case "for": s.body.forEach(stmt); if (s.kind === "for") s.update.forEach(stmt); break;
      case "do": s.body.forEach(stmt); break;
      case "unrolled": s.iterations.forEach((i) => i.forEach(stmt)); break;
      case "parallel": s.branches.forEach((b) => b.forEach(stmt)); break;
      case "switch": s.cases.forEach((c) => c.body.forEach(stmt)); break;
      case "call": call(s.call); break;
      case "block": s.body.forEach(stmt); break;
      case "try": s.body.forEach(stmt); s.catch.forEach(stmt); break;
      default: break;
    }
  };
  // What a called function assigns — a variable of the program it closes over, an array it was passed — the call assigns.
  const call = (c: Call) => {
    for (const p of c.params) into.add(p.decl.id);
    if (c.result) into.add(c.result.decl.id);
    c.body.forEach(stmt);
    const f = c.fn ? functions.get(c.fn) : undefined;
    if (f && !followed.has(f.id)) { followed.add(f.id); f.body.forEach(stmt); pops(f.body); }
  };
  // A pop() whose value is used — `const i = queue.pop()!` — is an expression, and shortens the array as the statement
  // does; a call used as a value — `xs[n++] = 1`, whose index is the update's call — assigns what its body does.
  const pops = (stmts: Stmt[]) => expressions(stmts, (e) => { if (e.kind === "pop") into.add(whole(e.array)); }, undefined, call);
  body.forEach(stmt);
  pops(body);
  return into;
}

/** What stands in `reads()` for "this expression reads the game": an id no variable has. */
const THE_GAME = "(the game)";
/**
 * … and for "which unit this is depends on those on the map" (`first(unitsOf(P1))`): ids made of whose units and of what type, which a pick and what
 * changes the units share where they may be about the same ones. `moves`: the ids of a pick that goes by where the units are, and of what moves them.
 */
const UNITS = "(the units";
function unitIds(by: "picks" | "changes", owner: unknown, type: unknown, moves = false): string[] {
  const sides = (known: boolean, what: unknown): string[] => (by === "picks" ? [known ? `${what}` : "any", "unknown"] : known ? [`${what}`, "any"] : ["unknown"]);
  const types = sides(typeof type === "number" && type < NO_UNIT_TYPE, type);
  return sides(typeof owner === "number" && owner < 12, owner).flatMap((o) => types.map((t) => `${UNITS}${moves ? " there" : ""} of ${o}, ${t})`));
}
function unitsChanged(s: Stmt): string[] {
  // (What is made, goes or changes hands changes a pick by place too; what is moved changes no other.)
  const ids = (owner?: unknown, type?: unknown): string[] => unitIds("changes", owner, type), moved = (owner?: unknown, type?: unknown): string[] => unitIds("changes", owner, type, true);
  if (s.kind === "centerLocation") return moved();
  // (The game's memory, written by address, holds the units too.)
  if (s.kind === "memoryWrite") return [...ids(), ...moved()];
  if (s.kind === "action") {
    const known = (field: "player" | "unitId") => (s.variables?.some((v) => v.field === field) ? undefined : s.record[field]), act = s.record.type;
    return !CHANGES_UNITS.has(act) ? [] : act === ActionType.MoveLocation ? moved() : act === ActionType.MoveUnit ? moved(known("player"), known("unitId")) : ids(act === ActionType.GiveUnits ? undefined : known("player"), known("unitId"));
  }
  if (s.kind !== "unitDo") return [];
  const of = s.unit.kind === "pick" ? s.unit.filter : {};
  return ["kill", "remove", "damage"].includes(s.verb.do) ? ids(of.owner, of.type) : s.verb.do === "give" ? ids(undefined, of.type) : s.verb.do === "locate" ? moved() : [];
}

/** A window on an array (a row of a grid) is that array, for what reads and what writes it: set by `checkProgram` for the program it checks. */
let WINDOWS = new Map<string, string>();
const whole = (array: string): string => WINDOWS.get(array) ?? array;

/** The unit variable a unit is read through, `THE_GAME` when it is the unit another one's order is aimed at or the one it was sent toward, and `unitIds` when it is picked. */
function unitReads(u: UnitExpr, into: Set<string>, number: (e: NumExpr | BoolExpr) => void): void {
  if (u.kind === "unitVar") into.add(u.id);
  else if (u.kind === "pick") {
    const { owner, type, at, place } = u.filter;
    for (const id of [...unitIds("picks", owner, type), ...(u.by === "nearest" || [at, place, u.near, u.mouse].some((x) => x !== undefined) ? unitIds("picks", owner, type, true) : [])]) into.add(id);
    askValues(u).forEach(number);
  }
  else if (u.kind === "unitAt") [u.ptr, u.epd, u.uid].forEach(number);
  else if (u.kind === "call") number(u);
  else if (u.kind === "unitOrderTarget" || u.kind === "unitMoveTarget") { into.add(THE_GAME); unitReads(u.unit, into, number); }
}

/** The variables an expression reads, by id — and `THE_GAME` when it reads a value of the game or tests a condition. */
function reads(e: NumExpr | BoolExpr, into = new Set<string>(), functions?: Map<string, FuncDecl>, followed = new Set<string>()): Set<string> {
  // A text reads the variables it is made from; a list of texts the script has never changes.
  const texts: TextMap = { num: (x) => { reads(x, into, functions, followed); return x; }, bool: (x) => { reads(x, into, functions, followed); return x; }, call: (c) => { reads({ kind: "call", call: c }, into, functions, followed); return c; }, text: (t) => { if (t.kind === "textVar") into.add(t.id); if (t.kind === "textAt") into.add(whole(t.addr)); return mapText(t, texts); } };
  if (mapTextOperands(e, texts)) return into;
  const number = (x: NumExpr | BoolExpr): void => { reads(x, into, functions, followed); };
  switch (e.kind) {
    case "var": into.add(e.id); break;
    case "element": into.add(whole(e.array)); reads(e.index, into, functions, followed); break;
    case "length": case "pop": into.add(whole(e.array)); break;
    case "read": case "cond": case "tableRead": into.add(THE_GAME); break;
    // What the players did is as it was when the frame began: nothing a loop does within the frame changes it.
    case "input": break;
    case "unitField": case "unitAlive": case "unitFlag": into.add(THE_GAME); unitReads(e.unit, into, number); break;
    case "unitSame": for (const u of [e.left, e.right]) unitReads(u, into, number); break;
    case "unitDistance": into.add(THE_GAME); for (const u of [e.from, e.to]) unitReads(u, into, number); break;
    case "randomInt": reads(e.bound, into, functions, followed); break;
    case "memoryRead": into.add(THE_GAME); reads(e.address, into, functions, followed); break;
    case "unary": case "cast": reads(e.expr, into, functions, followed); break;
    case "binary": case "compare": reads(e.left, into, functions, followed); reads(e.right, into, functions, followed); break;
    case "ternary": reads(e.cond, into, functions, followed); reads(e.whenTrue, into, functions, followed); reads(e.whenFalse, into, functions, followed); break;
    case "intrinsic": e.args.forEach((a) => reads(a, into, functions, followed)); break;
    case "and": case "or": e.items.forEach((i) => reads(i, into, functions, followed)); break;
    case "not": reads(e.expr, into, functions, followed); break;
    case "test": reads(e.expr, into, functions, followed); break;
    case "edge": reads(e.cond, into, functions, followed); break;
    // A call reads what it is handed and what its body reads: `while (xs.some((x) => x > 0))` reads xs.
    case "call": {
      for (const p of e.call.params) { if (isTextExpr(p.init)) texts.text!(p.init); else if (p.init.kind !== "unitVar" && p.init.kind !== "unitNull") reads(p.init as NumExpr | BoolExpr, into, functions, followed); }
      // (Of a called function, what is not its own.)
      const f = functions?.get(e.call.fn ?? "");
      if (f && !followed.has(f.id)) {
        followed.add(f.id);
        const its = new Set<string>(), own = new Set([...declarations(f.body), ...f.params].map((d) => d.id));
        expressions(f.body, (inner) => { reads(inner, its, functions, followed); }, (u) => unitReads(u, its, (x) => { reads(x, its, functions, followed); }));
        for (const id of its) if (!own.has(id)) into.add(id);
      }
      expressions(e.call.body, (inner) => { if (inner.kind !== "call") reads(inner, into, functions, followed); }, (u) => unitReads(u, into, number));
      break;
    }
    default: break;
  }
  return into;
}

/** Whether every way through a statement list reaches a `sleep` (or leaves the loop for good). */
function sleepsOnEveryPath(body: Stmt[]): boolean {
  for (const s of body) {
    switch (s.kind) {
      case "sleep": return true;
      case "break": case "return": case "throw": return true; // Leaves the loop: no freeze on this path.
      case "continue": return false;
      case "if": if (s.else && sleepsOnEveryPath(s.then) && sleepsOnEveryPath(s.else)) return true; break;
      case "block": if (sleepsOnEveryPath(s.body)) return true; break;
      // A throw inside the body goes to the catch: that path sleeps when the body slept before anything that can throw, or the catch sleeps or throws on.
      case "try": if (sleepsOnEveryPath(s.body) && (sleepsBeforeThrowing(s.body) || sleepsOnEveryPath(s.catch) || s.catch.some((c) => c.kind === "throw"))) return true; break;
      case "unrolled": if (s.iterations.some(sleepsOnEveryPath)) return true; break;
      // `all` waits for every branch, so one that always sleeps is enough; `race` goes on when the first ends, so every one has to.
      case "parallel": if (s.mode === "all" ? s.branches.some(sleepsOnEveryPath) : s.branches.length > 0 && s.branches.every(sleepsOnEveryPath)) return true; break;
      case "switch": {
        const hasDefault = s.cases.some((c) => c.value === null);
        if (hasDefault && s.cases.every((c) => sleepsOnEveryPath(c.body))) return true;
        break;
      }
      case "while": case "do": case "for": if (sleepsOnEveryPath(s.body)) return true; break;
      case "call": if (sleepsOnEveryPath(s.call.body)) return true; break;
      default: break;
    }
  }
  return false;
}

/** Whether a statement list reaches a `sleep` before anything that may throw (a `throw`, a call). */
function sleepsBeforeThrowing(body: Stmt[]): boolean {
  const mayThrow = (root: unknown): boolean => {
    if (Array.isArray(root)) return root.some(mayThrow);
    if (!root || typeof root !== "object") return false;
    const o = root as Record<string, unknown>;
    if (o.kind === "throw" || ((o.kind === "call" || o.kind === "textCall") && o.call)) return true;
    return Object.values(o).some((v) => !!v && typeof v === "object" && mayThrow(v));
  };
  for (const s of body) {
    if (s.kind === "sleep") return true;
    if (mayThrow(s)) return false;
  }
  return false;
}

/** Whether a loop's body can leave it: a `break` of its own (not of a loop or a switch inside it), or a `return`. */
function leaves(body: Stmt[]): boolean {
  // `caught`: inside the body of a try, where a throw goes to its catch and not out of the loop.
  const stmt = (s: Stmt, own: boolean, caught: boolean): boolean => {
    switch (s.kind) {
      case "break": return own;
      case "return": return true;
      case "throw": return !caught;
      case "if": return s.then.some((x) => stmt(x, own, caught)) || !!s.else?.some((x) => stmt(x, own, caught));
      case "block": return s.body.some((x) => stmt(x, own, caught));
      case "try": return s.body.some((x) => stmt(x, own, true)) || s.catch.some((x) => stmt(x, own, caught));
      case "unrolled": return s.iterations.some((i) => i.some((x) => stmt(x, own, caught)));
      case "while": case "do": case "for": return s.body.some((x) => stmt(x, false, caught));
      case "switch": return s.cases.some((c) => c.body.some((x) => stmt(x, false, caught)));
      default: return false;
    }
  };
  return body.some((s) => stmt(s, true, false));
}

/** Whether a condition is known to be `value`, by what it is made of: `who === CurrentPlayer` is two questions, and the ranges answer each. */
function always(c: BoolExpr, value: boolean): boolean {
  switch (c.kind) {
    case "const": return c.value === value;
    case "not": return always(c.expr, !value);
    case "and": case "or": return (c.kind === "and") === value ? c.items.every((i) => always(i, value)) : c.items.some((i) => always(i, value));
    default: return false;
  }
}

/** Whether something in a tree, a called function's body included, is one that `is` looks for. */
function somewhere(root: unknown, is: (o: { kind?: string }) => boolean, functions: Map<string, FuncDecl>, seen = new Set<string>()): boolean {
  if (Array.isArray(root)) return root.some((x) => somewhere(x, is, functions, seen));
  if (!root || typeof root !== "object") return false;
  const o = root as { kind?: string; fn?: unknown }, f = typeof o.fn === "string" && !seen.has(o.fn) ? functions.get(o.fn) : undefined;
  if (f) seen.add(f.id);
  return is(o) || (!!f && somewhere(f.body, is, functions, seen)) || Object.values(o).some((v) => !!v && typeof v === "object" && somewhere(v, is, functions, seen));
}

/** Whether a condition asks something that is drawn anew each time: a number, or which unit `randomUnit()` is (whether there is one is not). */
function draws(cond: unknown, functions: Map<string, FuncDecl>): boolean {
  const unit = (u: unknown) => !!u && somewhere(u, (o) => o.kind === "pick" && (o as UnitExpr & { kind: "pick" }).by === "random", functions);
  return somewhere(cond, (o) => o.kind === "random" || o.kind === "randomInt"
    || (["unitSame", "unitField", "unitFlag", "unitDistance"].includes(o.kind ?? "") && Object.values(o).some((v) => !!v && typeof v === "object" && unit(v))), functions);
}

/** Two pieces of a program that are the same but for where they stand. */
const alike = (e: unknown): string => JSON.stringify(e, (key, value) => (key === "at" || key === "label" ? undefined : value));

/** A condition with `t.running` of each task the loop comes to cancel (`t.cancel()` in its body, or under a test that may turn) and gives no other in its place (`t = start(…)`) taken for the no it then is. */
function afterCancels(cond: BoolExpr, round: Stmt[], functions: Map<string, FuncDecl>): BoolExpr {
  const ended = new Set<string>();
  let given: Set<string> | undefined;
  const again = (task: NumExpr): boolean => {
    given ??= assigned(round, functions);
    const its = reads(task, undefined, functions);
    return [...its].some((id) => given!.has(id)) || somewhere(round, (o) => o.kind === "start" && its.has((o as { handle?: string }).handle ?? ""), functions);
  };
  const look = (s: Stmt): void => {
    if (s.kind === "cancel") { if (!again(s.task)) ended.add(alike(s.task)); }
    else if (s.kind === "block") s.body.forEach(look);
    else if (s.kind === "call" && !somewhere(s.call.body, (o) => o.kind === "return", functions)) s.call.body.forEach(look);
    else if (s.kind === "if" && mayTurn(s.cond, round, functions)) [...s.then, ...(s.else ?? [])].forEach(look);
  };
  round.forEach(look);
  if (!ended.size) return cond;
  const after = (c: BoolExpr): BoolExpr => (c.kind === "running" && ended.has(alike(c.task)) ? { kind: "const", value: false } : c.kind === "not" ? { ...c, expr: after(c.expr) } : c.kind === "and" || c.kind === "or" ? { ...c, items: c.items.map(after) } : c);
  return after(cond);
}

/** Whether a condition may come out another way each time round a loop: it reads what the loop assigns, draws something, or calls what changes something outside itself. */
function mayTurn(cond: BoolExpr, round: Stmt[], functions: Map<string, FuncDecl>): boolean {
  const changed = assigned(round, functions);
  if ([...reads(cond, undefined, functions)].some((id) => changed.has(id)) || draws(cond, functions)) return true;
  let turns = false;
  // A call in the condition that changes what is outside it may change what the condition finds: `while (move(0, 1, 0)) {}`.
  eachCall(cond, (c) => {
    const fn = c.fn ? functions.get(c.fn) : undefined;
    const own = new Set([...declarations(fn ? fn.body : c.body), ...(fn ? fn.params : c.params.map((p) => p.decl))].map((d) => d.id));
    if (c.result) own.add(c.result.decl.id);
    if (fn?.result) own.add(fn.result.decl.id);
    if ([...assigned([{ kind: "call", call: c, at: c.at, label: c.label }], functions)].some((id) => !own.has(id))) turns = true;
  });
  return turns;
}

/** The resource a condition asks the game about (`minerals(P1) > 50`), and that alone; none where it asks more, or none of the game's. */
function resourceAsked(cond: BoolExpr): number | undefined {
  if (cond.kind === "not") return resourceAsked(cond.expr);
  const read = cond.kind === "compare" ? [cond.left, cond.right].find((x) => x.kind === "read") : undefined, other = cond.kind === "compare" ? (cond.left === read ? cond.right : cond.left) : undefined;
  const r = read?.kind === "read" && read.read.source === "condition" ? read.read.record : undefined;
  return r?.type === ConditionType.Accumulate && (r.resource === ResourceType.Ore || r.resource === ResourceType.Gas) && other?.kind === "const" ? r.resource : undefined;
}

/** What a variable of the program stands for that is made once from others nothing changes later: `easy` of `const easy = !hard`. */
type Names = (id: string) => BoolExpr | undefined;
function namesOf(program: Program): Names {
  const made = new Map<string, BoolExpr>(), set = new Map<string, number>(), declared = new Map<string, number>();
  let n = 0;
  const note = (ids: Iterable<string>, when = Infinity) => { for (const id of ids) set.set(id, Math.max(set.get(id) ?? 0, when)); };
  // (A task runs beside the rest, and a function whenever it is called: what they set is set at any time.)
  for (const f of program.functions ?? []) note(assigned(f.body, new Map()));
  statements(program.body, (s) => {
    n++;
    if (s.kind === "start") note(assigned(s.call.body, new Map()));
    if (s.kind === "parallel") note(assigned(s.branches.flat(), new Map()));
    if (s.kind === "declare" && s.decl.kind === "boolean" && !declared.has(s.decl.id)) { declared.set(s.decl.id, n); made.set(s.decl.id, s.init as BoolExpr); }
    else if (s.kind === "assign" || s.kind === "assignBool" || s.kind === "declare") note([s.kind === "declare" ? s.decl.id : s.target], n);
  });
  expressions(program.body, () => undefined, undefined, (c) => note(assigned(c.body, new Map())));
  const plain = (e: NumExpr | BoolExpr): boolean => e.kind === "const" || e.kind === "var" || (e.kind === "compare" ? plain(e.left) && plain(e.right) : e.kind === "not" ? plain(e.expr) : (e.kind === "and" || e.kind === "or") && e.items.every(plain));
  return (id) => { const e = made.get(id), when = declared.get(id)!; return e && plain(e) && !set.has(id) && [...reads(e)].every((of) => (set.get(of) ?? 0) < when) ? e : undefined; };
}

const OPPOSITE: Record<string, string> = { "!=": "==", "<=": ">", ">=": "<" };
/** What a comparison asks, however it asks it, and whether it is the other way round: `a !== b` asks what `a === b` does. */
function question(c: BoolExpr): { key: string; not: boolean } {
  const not = c.kind === "compare" ? OPPOSITE[c.op] : undefined;
  return { key: c.kind === "unitSame" ? [alike(c.left), alike(c.right)].sort().join(" is ") : alike(not ? { ...c, op: not } : c), not: !!not };
}
/** The questions a condition is made of. */
const questions = (c: BoolExpr): string[] => (c.kind === "not" ? questions(c.expr) : c.kind === "and" || c.kind === "or" ? c.items.flatMap(questions) : [question(c).key]);

/** Whether one of some conditions is true whatever the program's variables are: each question they are made of is tried both ways. */
function coversAll(conds: BoolExpr[], names: Names): boolean {
  const asked: string[] = [];
  const ask = (c: BoolExpr, yes: ReadonlySet<string>, depth: number): boolean => {
    const name = c.kind === "var" && depth < 8 ? names(c.id) : undefined;
    if (name) return ask(name, yes, depth + 1);
    if (c.kind === "const") return c.value;
    if (c.kind === "not") return !ask(c.expr, yes, depth);
    if (c.kind === "and") return c.items.every((i) => ask(i, yes, depth));
    if (c.kind === "or") return c.items.some((i) => ask(i, yes, depth));
    const { key, not } = question(c);
    if (!asked.includes(key)) asked.push(key);
    return yes.has(key) === !not;
  };
  // (Every question is met before the tries: nothing stops at the first answer.)
  const meet = (c: BoolExpr, depth = 0): void => { const name = c.kind === "var" && depth < 8 ? names(c.id) : undefined; if (name) meet(name, depth + 1); else if (c.kind === "not") meet(c.expr, depth); else if (c.kind === "and" || c.kind === "or") c.items.forEach((i) => meet(i, depth)); else ask(c, new Set(), depth); };
  conds.forEach((c) => meet(c));
  if (asked.length > 6) return false;
  for (let bits = 0; bits < 2 ** asked.length; bits++) { const yes = new Set(asked.filter((_, i) => bits & (1 << i))); if (!conds.some((c) => ask(c, yes, 0))) return false; }
  return true;
}

/**
 * Whether a loop that never sleeps is left only by an `if` whose test nothing in it changes: one that does not leave the first time round
 * never does. Not where two such tests, or one and the loop's own, read the same, which may be each other's opposite (the game's minerals and
 * its gas are not the same), nor for a way out of a switch, a loop or a try.
 */
function leavesInVain(cond: BoolExpr | undefined, round: Stmt[], body: Stmt[], functions: Map<string, FuncDecl>, names: Names): boolean {
  if (somewhere(round, (o) => o.kind === "sleep" || o.kind === "throw", functions)) return false;
  const asked: { ids: Set<string>; questions: string[]; resource?: number }[] = [], out: BoolExpr[] = [];
  if (cond) { asked.push({ ids: reads(cond, undefined, functions), questions: questions(cond) }); out.push({ kind: "not", expr: cond }); }
  const quits = (l: Stmt[]): boolean => l.some((s) => s.kind === "break" || s.kind === "return" || (s.kind === "block" && quits(s.body)));
  /** Whether a test asks nothing that one before it asked. (Of picked units, only the same of the same ones: `first(…) === a` and `first(…) === b` are no opposites.) */
  const isNew = (c: BoolExpr): boolean => {
    const ids = reads(c, undefined, functions), resource = resourceAsked(c), its = questions(c);
    return !asked.some((a) => [...ids].some((id) => a.ids.has(id) && (!id.startsWith(UNITS) || its.some((q) => a.questions.includes(q))) && !(ofGame && resource !== undefined && a.resource !== undefined && a.resource !== resource)));
  };
  const nextRound = (l: Stmt[]): boolean => { const s = l.at(-1); return s?.kind === "continue" || (s?.kind === "block" && nextRound(s.body)); };
  const own = (l: Stmt[]): Stmt[] => l.flatMap((s) => (s.kind === "block" ? own(s.body) : [s])), straight = new Set(own(body));
  // (A loop that asks the game alone, one question after another: no variable of the program is a way out of it.)
  const ofGame = !cond && !draws(round, functions) && [...straight].every((s) => s.kind !== "if" || ([...reads(s.cond, undefined, functions)].every((id) => id === THE_GAME) && !somewhere([s.then, s.else], (o) => o.kind === "if", functions)));
  let again = false;
  const stays = (s: Stmt): boolean => {
    if (again) return true;
    if (s.kind === "block") return s.body.every(stays);
    if (s.kind !== "if") return !leaves([s]) && !returns(s);
    const then = s.then.every(stays), other = (s.else ?? []).every(stays);
    if (always(s.cond, true) || then === other) {
      // (`if (minerals(P1) <= 50) continue; break;`: the round that goes on is the one before over again.)
      if (then && ofGame && straight.has(s) && !s.else && nextRound(s.then) && !always(s.cond, false) && reads(s.cond, undefined, functions).size && !mayTurn(s.cond, round, functions)) again = isNew(s.cond);
      return then;
    }
    if (always(s.cond, false)) return other;
    if (mayTurn(s.cond, round, functions)) return false;
    const fresh = isNew(s.cond);
    asked.push({ ids: reads(s.cond, undefined, functions), questions: questions(s.cond), resource: resourceAsked(s.cond) });
    // (Certain to be left by what these tests are together: each is come to every time round, and leaves where it is so.)
    if (fresh && straight.has(s) && quits(then ? s.else ?? [] : s.then) && !somewhere(round, (o) => o.kind === "continue", functions)) {
      if (always(afterCancels(s.cond, round, functions), !then)) return false;
      out.push(then ? { kind: "not", expr: s.cond } : s.cond);
      return !coversAll(out, names);
    }
    return fresh;
  };
  // (A `return` of a function called here is that function's.)
  const returns = (x: unknown): boolean => !!x && typeof x === "object" && ((x as { kind?: string }).kind === "return" || Object.entries(x).some(([k, v]) => k !== "call" && returns(v)));
  return body.every(stays);
}

function checkSleeps(body: Stmt[], out: ProgramDiagnostic[], functions: Map<string, FuncDecl>, names: Names) {
  const stmt = (s: Stmt) => {
    switch (s.kind) {
      case "while": case "for": case "do": {
        const round = s.kind === "for" ? [...s.body, ...s.update] : s.body, moves = !!s.cond && (mayTurn(s.cond, round, functions) || (!somewhere(round, (o) => o.kind === "continue", functions) && always(afterCancels(s.cond, round, functions), false)));
        const stuck = !moves && !(s.kind === "do" && always(s.cond, false));
        if (stuck && !sleepsOnEveryPath(s.body) && !leaves(s.body)) out.push({ at: s.at, endless: true, message: s.cond
          ? "This loop's condition never changes inside it, and no path around it sleeps. A program runs until it sleeps or ends, all within one frame of the game, so this loop would never give the frame back and the game would freeze. Add sleep(frames(1)) inside it, or change what it tests."
          : "A loop without an end needs a sleep() on every path around it. A program runs until it sleeps or ends, all within one frame of the game, so this loop would freeze the game. Add sleep(frames(1)) at the end of its body." });
        else if (stuck && leaves(s.body) && leavesInVain(s.cond, round, s.body, functions, names)) out.push({ at: s.at, endless: true, message: "Nothing in this loop changes what it asks before it breaks, and it never sleeps: all of it runs within one frame of the game. If it does not break the first time round it never does, and the game would freeze. Add sleep(frames(1)) at the end of its body, or change what it asks." });
        s.body.forEach(stmt);
        if (s.kind === "for") s.update.forEach(stmt);
        break;
      }
      case "if": s.then.forEach(stmt); s.else?.forEach(stmt); break;
      case "unitLoop": s.body.forEach(stmt); break;
      case "unrolled": s.iterations.forEach((i) => i.forEach(stmt)); break;
      case "parallel": s.branches.forEach((b) => b.forEach(stmt)); break;
      case "start": s.call.body.forEach(stmt); break;
      case "switch": s.cases.forEach((c) => c.body.forEach(stmt)); break;
      case "call": s.call.body.forEach(stmt); break;
      case "block": s.body.forEach(stmt); break;
      case "try": s.body.forEach(stmt); s.catch.forEach(stmt); break;
      default: break;
    }
  };
  body.forEach(stmt);
}
