/**
 * The intermediate representation: what a `program(() => { … })` body means, with
 * everything TypeScript-specific already settled — build-time values evaluated, records
 * split into their fields, functions inlined at their calls, `for…of` unrolled — and
 * nothing about triggers decided yet. `structured.ts` emits it from the TS AST, the
 * backend (`backend/emit.ts`) lowers it to triggers, `simulateIr.ts` interprets it.
 * Plain data, JSON-serialisable; `docs/ir.md` is the reference.
 */
import type { ActionRecord, ConditionRecord } from "../vendor/triggers";
import type { InputSource } from "./input";

/**
 * 26: a `graph` statement — a loop the emitter (`backend/emit.ts`) lowered to triggers of its own, which a backend makes as they are; `original` is the loop, for what does not lower (the simulator).
 * 25: value ranges — `range` on a number of the IR, `[lowest, highest]` of its signed reading, which `ranges.ts` found it can never leave (absent: any 32 bits). A backend may take only the bits a range has; it is never told anything that is not so, and one that reads no ranges does what it did.
 * 24: closures over locals — `VarDecl.held`: a variable that holds a reference the closures count, read by its own `declare` (what it held is let go of) and so 0 before it was ever declared. Everything else of closures is the front end's: an environment is a row of arrays of the program, and the counting is statements.
 * 22: exceptions — `taskHandle`, the number of the task an expression runs in; `try` (a body, and the statements that run when an error is thrown in it), `throw` (the error in flight goes to the nearest `try` around it, out through the calls it is in), `uncaught` (the error in flight is said in red and given up), and `Program.errors`, the variables an error in flight is kept in. A called function that may throw returns at once with the error in flight, and its call goes on to the nearest `try`. A function that calls itself throws a `RangeError` when the stack runs out, where it used to stop the program.
 * 21: functions as values — `fn` on a `const`: the number is a function's, the id of the `FuncDecl` it runs, which is what keeps that function in the map. A call through such a number is a call of a function the front end made (a *dispatcher*, a `switch` on its first parameter), so no new kind of statement. A function may now be called, and so lowered, before a variable it uses is declared: a backend makes a variable where it is first used.
 * 20: fixed-point numbers — `VarDecl.fixed` / `ArrayDecl.fixed` (a 16.16 number: the cell holds the value times 65 536), `fixed` on a `const` (its value is the raw cell), the intrinsics `fmul` / `fdiv` (a product and a quotient of two fixed numbers, rounded towards zero), `sqrt` (of a fixed, rounded down) and `atan2` (`table`: the program's array of arc tangents it reads), and `fixed` on a printed number (shown as a decimal). `numbers.ts` writes them; a backend never works a type out.
 * 19: more events — `unitLoop.source` also `killed` (a death in a fight, the killer in `was`), `ordered` (a unit that took up a new order, the one it had in `was`) and `morphed` (a unit that turned into another type, the type it was in `was`); `unitLoop.event` filters them by the new order or the killer.
 * 18: events — `unitLoop.source`: the units that came onto the map (`created`) or died (`died`) since the frame before, as the frame's events pass found them, where a loop without one goes through the unit table.
 * 17: texts built a piece at a time — `buildText` writes parts into a buffer (`reset` starts it empty) and `built` is what the buffer holds, which is how a JSX text is put together without copying it at every piece; `char` among the parts, one byte from a number (a colour code).
 * 16: tasks — `start`: a task that runs beside what started it, a copy of an async function's body with the arguments it was started with; `cancel` and `running` on what `start()` gives back. A task's variables and arrays (`VarDecl.task`, `ArrayDecl.task`) are a row a task, as many rows as tasks of it can run at once.
 * 15: `parallel` — `await Promise.all([…])` / `Promise.race([…])`: branches that run side by side, each a coroutine of its own inside the program's frame.
 * 14: a text in the cells of three arrays — `textAt`, `storeText`, `releaseText` — which is what lets a row of an array of records hold one.
 * 13: texts — a `text` variable (`VarDecl.text`: the id of a text of the built map's table, or a text that was made: where it is, the block of the heap it owns, its length in characters), `TextExpr`, `assignText`, `textLoop`, a text among a `print`'s parts, in an action's text field (`action.text`) and as a unit type's name; `textLength` / `textIndexOf` / `textCode` among the numbers, `textCompare` / `textTest` among the conditions; `ArrayDecl.texts`.
 * 12: arrays inside things — `ArrayDecl.slice` (a window on another array's cells) and `ArrayDecl.through` (a growing array whose handle is a cell of four others).
 * 11: recursion — `FuncDecl.recursive`, and `Call.saves` on a call that may come back into the function it is in: what that function keeps on the stack around the call.
 * 10: functions that are called — `Program.functions`, and `Call.fn` naming one: the call sets the function's parameters and runs its one body, where a call without `fn` carries a body of its own.
 * 9: a unit as the three numbers it is (`unitAt`, `unitPart`), which is what lets an array hold units.
 * 8: arrays that grow — `ArrayDecl.dynamic`, `push`, `pop`, `setLength`, `length` — out of a heap the programs share.
 * 7: arrays — `Program.arrays`, `declareArray`, `element` and `store` — of numbers and booleans, indexed by a constant or a variable; a list known when the script was built and indexed by a variable is an array too, one nothing writes (`values`).
 * 6: numbers are signed — `VarDecl.unsigned` marks a `u32`, `>>>` is an operator apart from `>>`, and `unsigned` on a division, a `min` / `max`, a printed number and a comparison says which reading the operation takes. The two-sided reading of `+` and `−` that made an unsigned cell mean a difference is gone.
 * 5: what the players do (`input`: keys, clicks, the mouse, typed lines), a pick near a player's mouse, `centerLocation`, and an action with several fields from the program (`variables`, where 4 had one `variable`).
 * 4: units on the map — `unit` variables, `unitLoop`, picks, unit fields, flags and verbs — and the cells of the game's tables (`tableRead` / `tableWrite`).
 * 3: reads (`read`), `random(n)` as a number, the bitwise operators and `print` with its text in parts.
 * 2: a record's text and sound are written out in the JSON (1 had the map's string indices); `cyclesPerSecond` is gone.
 */
/** The most a buffer of `buildText` holds, in bytes. Past it the text is cut. */
export const BUILD_BYTES = 2047;

/** Where a node came from; `column` is 1-based like `line`. */
export interface At { file: string; line: number; column: number }

/** A variable of the program. `id` is unique within the program; `name` is the source's. */
export interface VarDecl {
  id: string;
  name: string;
  /** `unit`: a unit on the map, or none — a pointer the lowering re-checks before each use, since the game reuses a dead unit's slot. */
  kind: "number" | "boolean" | "unit" | "text";
  /**
   * How a `text` variable is kept. `id`: it only ever receives texts known when the script is built, so it holds the
   * text's id in the built map's string table — one cell, assigning is copying a number, any action's text field takes
   * it. `made`: three cells — where the text is, the block of the heap it owns (0 when it owns none: a text of the
   * table), its length in characters. What holds a made text owns its block: assigning copies it (a value that was
   * just made is moved), and assigning or declaring again gives the old block back first.
   */
  text?: "id" | "made";
  /**
   * A map of our own only (`compiler/backend/texts.ts`): kept in one cell and read where it is used, as a variable the
   * emitter copies is — for one read in many places and written often (a write is one action, not one a place).
   */
  routed?: boolean;
  /**
   * A map of our own only (`compiler/backend/heap.ts`): never below zero and at most this, whatever is written — a copy
   * of it into a place that holds a multiple of it is then worked out over only the bits it can have.
   */
  top?: number;
  /**
   * A map of our own only (`compiler/backend/heap.ts`): one cell for the whole map — every program and every run of one
   * — that no program declares, 0 as the map starts, and read where it is used (`routed` too).
   */
  global?: boolean;
  /**
   * A map of our own only (`compiler/backend/heap.ts`): kept in every place it is read, however many — written seldom and
   * read often (where an array's block starts), so that a read never copies it in, as a variable past a trigger's worth
   * of places otherwise is.
   */
  everywhere?: boolean;
  /**
   * A map of our own only (`compiler/backend/heap.ts`): declared in a loop's body and read nowhere outside the loop — a
   * `for…of`'s variable — so its cell need not hold what is read into it.
   */
  scoped?: boolean;
  /** `shared(…)`: one cell for every player of a per-player program. */
  shared: boolean;
  /** `let total = shared(0)` at the top of a file: one cell for every program that names it, whose writes this one does not see. */
  across?: boolean;
  /** A `u8` / `u16` annotation; unset for the full 32 bits. */
  bits?: 8 | 16;
  /** A `u32`: the 32 bits read as 0 … 4 294 967 295. Unset, a number is signed (a `u8` / `u16` never goes below zero either way). */
  unsigned?: boolean;
  /** A `fixed`: a 16.16 number, the cell the value times 65 536 (signed). Declared so, or found by `numbers.ts` to be stored a fraction. */
  fixed?: boolean;
  /** A backend's scratch value that dies with the statement (a function's result). */
  temp?: boolean;
  /** A variable of a task's body (`start`, its `task`): a cell for each of its slots, within each player's row. */
  task?: number;
  /** A reference the closures count (24): its declare lets go of what it held before, so it is read first — 0 the first time, as a backend's cell is. */
  held?: boolean;
  at: At;
}

/**
 * An array of the program: `length` cells of one kind, known when the script is built. A per-player
 * program has one for every player unless it is `shared`. `values`: a list the script computed when it
 * was built, which a program only reads — `const price = [50, 100, 150]; price[level]` — one for
 * everyone, never initialised in the game and never written. Reading past either end gives 0 (false);
 * a store past either end does nothing.
 */
export interface ArrayDecl {
  id: string;
  name: string;
  kind: "number" | "boolean";
  length: number;
  shared: boolean;
  /** A shared one declared at the top of a file: the same cells for every program that names it. */
  across?: boolean;
  /** A shared one's cells as the game starts, in the script's numbers (0 or 1 a boolean): there before anything runs, never put back. */
  start?: number[];
  bits?: 8 | 16;
  unsigned?: boolean;
  /** Its cells are `fixed` numbers (16.16), as a variable's are; `values` are then the raw cells. */
  fixed?: boolean;
  values?: number[];
  /** A list of texts the script has, which a program indexes with a variable (`titles[level]`): `values` are their places here, the lowering's their ids in the built map's table. */
  texts?: string[];
  /** An array declared in a task's body (`start`, its `task`): its cells once for each of its slots. */
  task?: number;
  /**
   * The array grows: something pushes to it, pops from it or sets its length. Its cells are a block of the
   * programs' heap (`HEAP_CELLS`), reached through a handle — where the block is, how many cells are in use, how
   * many it has room for — and `length` is only how many it starts with. A block that is full is exchanged for
   * one twice the size. Declared again (in a loop, in a function called again) it gives back the block it held.
   */
  dynamic?: boolean;
  /** One of the arrays a Map or a Set over any number is kept in, and what the script calls it: for a message about it. */
  table?: { of: "Map" | "Set"; name: string };
  /**
   * The array is a window on another's cells — a row of a grid (`grid[y]`, which is `length` cells of one flat array):
   * cell i of it is cell `offset + i` of `of`, where `offset` is a variable of the program set before the window is
   * used. It has no cells of its own and is never declared; past its own end it reads 0 and stores nothing, as any
   * array does, so a row never reaches into the next.
   */
  /** `length`: a variable with how many of the window's cells are the row's, where rows differ (a table the script has). */
  slice?: { of: string; offset: string; length?: string };
  /**
   * The array is one that grows *inside* another — `buckets[i]` of `let buckets: number[][] = [[], []]`, the `path` of
   * `squads[i]`: its handle is not cells of its own but cell `index` (a variable of the program, set before this is
   * used) of four arrays the outer one keeps, a handle a row. What holds the handle owns the block: the front end gives
   * a row's block back (`declareArray` of this, empty) before the row goes — popped, cut off, the outer declared again.
   * A copy of the four cells is a second name for the same block, as a copy of a reference is, and no second owner.
   */
  through?: { ptr: string; len: string; room: string; k: string; index: string };
  at: At;
}

/**
 * The cells of the heap every program's growing arrays share, unless the map's script settings say otherwise
 * (`script.ts#ScriptSettings`, carried to the lowering as the IR file's `heap`); a block is a power of two of
 * them, four at least. Four bytes a cell in the built map, all zeros, so the saved file barely grows with it.
 */
export const HEAP_CELLS = 16384;
export const HEAP_CELLS_MIN = 1024;
export const HEAP_CELLS_MAX = 1 << 20;
/**
 * Up to this many heap cells, growing arrays keep cells of their own beside the heap's (72 bytes each while the map is
 * played, read and written in a few triggers); past it they share the heap's four-byte cells, as in 3.x, and a read
 * takes about three times as long.
 */
export const CELL_HEAP_MOST = 1 << 16;
/** A heap size as the build takes it: whole, within the limits; the default for anything that is not a number. */
export function heapCells(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(HEAP_CELLS_MAX, Math.max(HEAP_CELLS_MIN, Math.floor(value))) : HEAP_CELLS;
}
export const HEAP_SMALLEST = 4;

/**
 * How many calls deep a function that calls itself may go, unless the map's script settings say otherwise (carried to
 * the lowering as the IR file's `stack`). The stack is an array of its own in the built map — this many frames of the
 * largest frame any program has — and only there when some function recurses, so the limit is the same whatever the
 * programs' arrays hold: the simulator and the game stop at the same call.
 */
/** How many tasks of one `start` can run at once, unless the start says (`{ max }`, 1 … 255). */
export const TASK_MAX = 16;
export const STACK_DEPTH = 1024;
export const STACK_DEPTH_MIN = 16;
export const STACK_DEPTH_MAX = 65536;
/** The most cells the stack may come to (depth × the largest frame): four bytes each while the map is played. */
export const STACK_CELLS_MAX = 1 << 20;
/** A depth as the build takes it: whole, within the limits; the default for anything that is not a number. */
export function stackDepth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(STACK_DEPTH_MAX, Math.max(STACK_DEPTH_MIN, Math.floor(value))) : STACK_DEPTH;
}

/** A player's race as the game holds it; what `race(p)` gives and `supply()` takes. */
export type RaceId = 0 | 1 | 2;

/**
 * What a `read` reads. `condition`: the quantity a trigger condition tests — the record is
 * that condition with "at least 0" in it, so whatever the condition can be asked (a force's
 * minerals, the Marines a player brought to a location) can be read. `player`: a byte of
 * the game's player tables, or (`self`) which player it is: with 13 the number of the one the program runs for. `supply`: a player's supply as the top bar shows it, of one
 * race or (`race` null) of the race the player is. `player` is a slot, or 13 for the
 * current player.
 */
/**
 * `epd` (a map of our own only, `compiler/backend/texts.ts`): the condition's player field is this value — a Deaths of
 * unit 0 then reads the dword at that EPD, wherever it is.
 */
export type ReadSource =
  | { source: "condition"; record: ConditionRecord; epd?: NumExpr }
  | { source: "player"; fact: "race" | "slot" | "left" | "self"; player: number }
  | { source: "supply"; of: "used" | "max" | "provided"; race: RaceId | null; player: number };

/** A unit filter every part of which is known when the script is built (`UnitFilter`): what `unitsOf()` and the rest give. */
export interface KnownFilter { type?: number; owner?: number; at?: number }

/**
 * Which units a loop or a pick looks at: a unit type (230 Men, 231 Buildings, 232 Factories are the trigger classes),
 * known when the script is built, an owner (a slot, or 13 for the current player) and a location the unit's centre is
 * inside (1-based). An absent part matches all. The owner may be a value of the program, and so may the location, which
 * is then `place` (`at` is where a statement stands to whatever walks the IR, and is passed over): each worked out
 * once, when the loop or the pick starts, in the order the parts stand in the filter. A number that is no player or no
 * location matches no unit; a `place` of 0 or 64, Anywhere, is everywhere.
 */
export interface UnitFilter { type?: number; owner?: number | NumExpr; at?: number; place?: NumExpr }

/** What a loop over units or a pick asks by: its filter, and the location a pick is near. */
export interface UnitAsk { filter: UnitFilter; near?: number | NumExpr }

/** The parts of a loop's or a pick's asking that are values of the program, in the order they are worked out. */
export function askValues(a: UnitAsk): NumExpr[] {
  const out: NumExpr[] = [];
  if (typeof a.near === "object") out.push(a.near);
  for (const key of Object.keys(a.filter) as (keyof UnitFilter)[]) { const v = a.filter[key]; if (typeof v === "object") out.push(v); }
  return out;
}

/** The same loop or pick with each of those (`askValues`) what `f` makes of it. */
export function mapAsk<T extends UnitAsk>(a: T, f: (e: NumExpr) => NumExpr): T {
  if (!askValues(a).length) return a;
  const out = { ...a };
  if (typeof a.near === "object") out.near = f(a.near);
  out.filter = Object.fromEntries(Object.entries(a.filter).map(([key, v]) => [key, typeof v === "object" ? f(v as NumExpr) : v])) as UnitFilter;
  return out;
}

/**
 * Where the units of an events pass loop come from (`unitLoop.source`): the ones that came onto the map, died, died in a
 * fight, took up a new order, turned into another type or were hit by another player since the pass of the frame before.
 */
export type EventSource = "created" | "died" | "killed" | "ordered" | "morphed" | "attacked";
/** What `was` holds for an `attacked`: the whole points lost, and the player times this above them. */
export const ATTACK_AMOUNT = 0x1ffffff, ATTACK_BY = 0x2000000;

/**
 * A number of a unit on the map. Hit points, shields and energy are whole points; the timers, the cooldown and the
 * remaining build time frames; `matrix` the defensive matrix's frames; `speed` the current speed in 256ths of a pixel a frame.
 */
export type UnitNumField = "hp" | "maxHp" | "shields" | "maxShields" | "energy" | "owner" | "type" | "x" | "y" | "kills" | "orderId" | "cooldown" | "resources"
  | "stim" | "ensnare" | "plague" | "lockdown" | "maelstrom" | "irradiate" | "stasis" | "buildTime" | "rank" | "matrix" | "speed" | "orderTargetX" | "orderTargetY"
  | "acidSpores" | "orderState" | "queuedOrders" | "morphingInto";
/** The ones a program may write; the rest the game keeps for itself (a position write moves nothing). */
export const UNIT_WRITABLE: ReadonlySet<string> = new Set(["hp", "shields", "energy", "kills", "cooldown", "resources", "stim", "ensnare", "plague", "lockdown", "maelstrom", "irradiate", "stasis", "buildTime", "rank", "matrix", "invincible", "hallucinated", "speedUpgrade"]);
export const UNIT_NUM_FIELDS: readonly UnitNumField[] = ["hp", "maxHp", "shields", "maxShields", "energy", "owner", "type", "x", "y", "kills", "orderId", "cooldown", "resources", "stim", "ensnare", "plague", "lockdown", "maelstrom", "irradiate", "stasis", "buildTime", "rank", "matrix", "speed", "orderTargetX", "orderTargetY", "acidSpores", "orderState", "queuedOrders", "morphingInto"];
/** The orders of a unit that is morphing — ZergUnitMorph (an Egg, a Lurker Egg, a Cocoon), ZergBuildingMorph and IncompleteMorphing (a building) — which `morphingInto` is read under. */
export const MORPH_ORDERS: readonly number[] = [42, 43, 45];
/** The game's "no unit type", `units.None`: an empty build queue entry, and what `morphingInto` reads on a unit that isn't morphing. */
export const NO_UNIT_TYPE = 228;
/** A true / false of a unit on the map; `invincible`, `hallucinated` and `speedUpgrade` take a write. */
export type UnitFlag = "hallucinated" | "cloaked" | "burrowed" | "invincible" | "underAttack" | "speedUpgrade" | "hasTarget" | "inTransport" | "opticalFlare";
export const UNIT_FLAGS: readonly UnitFlag[] = ["hallucinated", "cloaked", "burrowed", "invincible", "underAttack", "speedUpgrade", "hasTarget", "inTransport", "opticalFlare"];

/** A unit on the map, or none. */
export type UnitExpr =
  | { kind: "unitNull" }
  | { kind: "unitVar"; id: string }
  /**
   * One unit among those the filter matches: the first in the game's unit table, the nearest to the
   * centre of location `near` (by |dx| + |dy|), or one at random. None when nothing matches.
   * `mouse` in place of `near`: nearest to that player's mouse (a slot, or 13 for the current
   * player), and no farther from it than `within` pixels.
   */
  | { kind: "pick"; by: "first" | "nearest" | "random"; filter: UnitFilter; near?: number | NumExpr; mouse?: number; within?: number; at: At; label: string }
  /**
   * The unit three numbers name — what `unitPart` gave of one, kept in cells of the program (an array of units is three
   * arrays of numbers). None when `ptr` is 0; like any kept unit it is re-checked before use.
   */
  | { kind: "unitAt"; ptr: NumExpr; epd: NumExpr; uid: NumExpr; at: At }
  /** A call inlined here whose result is a unit. */
  | { kind: "call"; call: Call }
  /** The unit in slot `index` of this computer's selection (`local.selected` is slot 0; B5), or none: a Local value. */
  | { kind: "selected"; index: number; at: At }
  /** The unit `unit`'s order is aimed at (`u.orderTarget`), or none. */
  | { kind: "unitOrderTarget"; unit: UnitExpr; at: At }
  /** The unit `unit` was last sent toward by an order at a unit (`u.moveTarget`), or none. */
  | { kind: "unitMoveTarget"; unit: UnitExpr; at: At };

/** What a unit is told to do. `to` and `target` are known when the script is built; an amount is the program's. */
export type UnitVerb =
  /** `by`: the player whose kill it is, known when built, 13 (the current player) or a value of the program. */
  | { do: "kill"; by?: number | NumExpr }
  | { do: "remove" }
  | { do: "give"; to: number }
  /** The game's own Order, reaching this unit alone. `target` is a location. */
  | { do: "order"; order: "move" | "patrol" | "attack"; target: number }
  /** Hit points down (at 0 the unit dies) or up (to the type's maximum), by points or by a percentage of the maximum. */
  | { do: "heal"; amount: NumExpr; percent: boolean }
  /** (`by`: as a kill's, when it takes the last of them.) */
  | { do: "damage"; amount: NumExpr; percent: boolean; by?: number | NumExpr }
  /** Centre a location on the unit, its size kept. */
  | { do: "locate"; location: number }
  /** A worker sent to mine a mineral field or harvest a gas building, as a right-click on it sends one. */
  | { do: "gather"; target: UnitExpr }
  /** A spell cast at a unit, at a point of the map in pixels, or at the middle of a location, where that is then: `tech` is one of `CASTS`'. */
  | { do: "cast"; tech: number; target: UnitExpr }
  | { do: "cast"; tech: number; x: NumExpr; y: NumExpr }
  | { do: "cast"; tech: number; location: number }
  /** The order Stop, as the Stop button gives it. */
  | { do: "stop" };

/**
 * A verb with what it is told besides its unit rewritten, in the order JavaScript works it out: its numbers by `number`,
 * its units by `unit`. What looks through a program looks through a verb with this, so that none of them is passed over.
 */
export function mapVerb(v: UnitVerb, number: (e: NumExpr) => NumExpr, unit: (e: UnitExpr) => UnitExpr): UnitVerb {
  switch (v.do) {
    case "kill": return typeof v.by === "object" ? { ...v, by: number(v.by) } : v;
    case "heal": return { ...v, amount: number(v.amount) };
    case "damage": { const amount = number(v.amount); return typeof v.by === "object" ? { ...v, amount, by: number(v.by) } : { ...v, amount }; }
    case "gather": return { ...v, target: unit(v.target) };
    case "cast": { if ("location" in v) return v; if ("target" in v) return { ...v, target: unit(v.target) }; const x = number(v.x); return { ...v, x, y: number(v.y) }; }
    default: return v;
  }
}
/** What a verb is told besides its unit, each in order. */
export function eachOfVerb(v: UnitVerb, number: (e: NumExpr) => void, unit: (e: UnitExpr) => void): void {
  mapVerb(v, (e) => { number(e); return e; }, (e) => { unit(e); return e; });
}

/**
 * One cell of the game's tables (`tables.ts`): `base + index × stride + key`, `width` bytes or one
 * bit. `index` 13 in a player table is the current player. `scale`: stored = value × scale.
 */
export interface TableCell {
  /** "unit.minerals", "player.upgrades": the table and the field, for a log and the simulator. */
  name: string;
  base: number;
  stride: number;
  index: number;
  /** The second index of a keyed field (the upgrade of `stats(P1).upgrades[…]`), in bytes from the row's start. */
  key?: number;
  width: 1 | 2 | 4 | "bit";
  bit?: number;
  scale?: number;
  /** The index is a player: 13 means whoever the program is running as. */
  player?: boolean;
  special?: "speed" | "color" | "name";
}

/** `>>` keeps the sign of what it shifts; `>>>` fills with zeros. */
export type ArithOp = "+" | "-" | "*" | "/" | "%" | "&" | "|" | "^" | "<<" | ">>" | ">>>";

/** The largest and the smallest a `number` holds, and the largest a `u32` does. */
export const I32_MAX = 0x7fffffff;
export const I32_MIN = -0x80000000;
export const U32_MAX = 0xffffffff;

/**
 * A number of the IR. Any of them may carry `range: [lo, hi]` (IR 25): `ranges.ts` found its signed reading always
 * between the two, both included. It is a promise a backend may lean on — take only the bits a value can have, drop a
 * check that cannot fail — and never needs to.
 */
export type NumExpr =
  /** `fixed`: a 16.16 number, `value` its raw cell (the value times 65 536); `numbers.ts` reads it so, a backend takes `value` as it is. */
  /** `fn`: the number is a function kept as a value (B3), the id of the function it stands for — what keeps that function in the map. */
  | { kind: "const"; value: number; fixed?: boolean; fn?: string }
  | { kind: "var"; id: string }
  /** `hp[i]`: a cell of an array of numbers; 0 when the index is past either end. */
  | { kind: "element"; array: string; index: NumExpr; at: At; /** Whether it is a place of the array is asked beside it: one that is not is no mistake. */ asked?: true }
  /**
   * One of the three numbers a unit is kept as: where it is in the game's unit table (`ptr`, 0 for none), the same as an
   * EPD, and the slot's uniqueness byte as it was when the unit was taken. Only ever stored and handed back to `unitAt`.
   */
  | { kind: "unitPart"; unit: UnitExpr; part: "ptr" | "epd" | "uid"; at: At }
  /** `xs.length`. Of an array that does not grow it is a constant, and `numbers.ts` makes it one. */
  | { kind: "length"; array: string; at: At }
  /** `xs.pop()`: the last cell, which the array then no longer has; 0 when it is empty. */
  | { kind: "pop"; array: string; at: At }
  | { kind: "unary"; op: "-"; expr: NumExpr; at: At }
  /** `u32(x)` / `i32(x)`: the same 32 bits read the other way. Nothing is computed; it is there for `numbers.ts`, which works out what each operation reads its sides as. */
  | { kind: "cast"; to: "u32" | "i32" | "fixed"; expr: NumExpr; at: At }
  /** `unsigned`, on `/` and `%`: both sides are `u32`s. Unset, the division is signed and rounds towards zero, the remainder taking the dividend's sign. */
  // (`selected`: `local.selectionCount` whole, the twelve slots that hold a unit counted. A map with a `select()` of its own counts otherwise.)
  | { kind: "binary"; op: ArithOp; left: NumExpr; right: NumExpr; unsigned?: boolean; selected?: boolean; at: At; label: string }
  /** A value of the game, read when the expression is evaluated. */
  | { kind: "read"; read: ReadSource; at: At; label: string }
  /** `random(n)`: a whole number from 0 to n − 1, fresh at every evaluation; 0 when n is 0. */
  | { kind: "randomInt"; bound: NumExpr; at: At; label: string }
  /** A number of a unit on the map; 0 when the unit is none or gone. */
  /** `none`: 255 of no unit, or one that is gone, for asking whose it is (a 0 is Player 1). */
  | { kind: "unitField"; unit: UnitExpr; field: UnitNumField; none?: true; at: At; label: string }
  /** How far apart two units are, in pixels, as the game measures a weapon's or a spell's range: between the edges of their boxes. 0 when either is none or gone. */
  | { kind: "unitDistance"; from: UnitExpr; to: UnitExpr; at: At; label: string }
  /** A cell of the game's tables, unscaled: a flag reads 1 or 0. */
  | { kind: "tableRead"; cell: TableCell; at: At; label: string }
  /**
   * `memory.u32[address]` (`u16`, `u8`): the dword, word or byte of the game's memory at an address, which may be worked
   * out while the map is played. An address that is no multiple of the width is the multiple below it.
   */
  | { kind: "memoryRead"; address: NumExpr; width: 1 | 2 | 4; at: At; label: string }
  /** What a player did, as it reached every computer (`input.ts`): a key or a click reads 1 on its frame, the mouse its place on the map, a typed line 1 or a value it carried. */
  | { kind: "input"; input: InputSource; at: At; label: string }
  | { kind: "ternary"; cond: BoolExpr; whenTrue: NumExpr; whenFalse: NumExpr; at: At; label: string }
  /**
   * `unsigned`, on `min` and `max`: the arguments are compared as `u32`s. `abs` is of a signed number.
   * Of fixed numbers (16.16, raw cells): `fmul` is a × b / 65 536 and `fdiv` a × 65 536 / b, each rounded towards zero
   * and wrapping at 32 bits (a divisor of 0 gives 0); `sqrt` is the square root of a fixed, rounded down (0 below
   * zero), or with `unsigned` of a whole number read from 0 up, the root still a fixed; `atan2` of (y, x) is the angle in radians, a fixed from −π to π, read from `table`, an array of the program
   * whose 1 025 cells are atan(i / 1 024), between its cells; `sin` / `cos` of (x, scale) read `table`, the 4 096 cells
   * sin(2π i / 4 096), at fmul(x, scale) (a quarter turn on for `cos`), between its cells. The front end also gives
   * `floor` / `ceil` / `round` / `trunc`, which `numbers.ts` turns into the operations above and no backend meets
   * (`spare`: two variables it may keep the sides of a product or a quotient in, and one for what comes out).
   */
  | { kind: "intrinsic"; name: "min" | "max" | "abs" | "fmul" | "fdiv" | "sqrt" | "atan2" | "sin" | "cos" | "floor" | "ceil" | "round" | "trunc"; args: NumExpr[]; unsigned?: boolean; table?: string; spare?: VarDecl[]; at: At; label: string }
  /** `s.length`, in characters (code points). */
  | { kind: "textLength"; of: TextExpr; at: At; label: string }
  /** `s.indexOf(find, from)`: the place of the first character of the first match at or after `from`, in characters; −1 when there is none. */
  | { kind: "textIndexOf"; of: TextExpr; find: TextExpr; from?: NumExpr; at: At; label: string }
  /** `s.codePointAt(i)`: the character's number; −1 past either end. */
  | { kind: "textCode"; of: TextExpr; index: NumExpr; at: At; label: string }
  /** The number of the task this runs in — what `start()` gave for it, `slot | task << 8 | generation << 16` — or 0 outside a task (B4: where a task's error is kept for an `await` of it). */
  | { kind: "taskHandle"; at: At }
  /** A call inlined here: its body runs, its result is the number. */
  | { kind: "call"; call: Call };

/** The most bytes a text that was made holds (UTF-8, its end not counted): what is written past it is cut off, and said. */
export const TEXT_BYTES = 1023;
/** The most bytes of a made text an action's field or a unit type's name shows: the room of the table string it is written over. */
export const TEXT_FIELD_BYTES = 255;
/** The most bytes a text at the centre of the screen shows: the game's line of errors is 218 bytes with the 0 it ends with. */
export const CENTRE_TEXT_BYTES = 217;

/**
 * No text at all: what JavaScript has as undefined where a text could be (`xs[i]` past the end, `let s: string | undefined;`). It is a text of
 * its own, below every other, that no script can write, and reads as the empty one wherever a text is shown, measured or put in another. A
 * cell of a list that was never given a text (0) and a place past its end are it too.
 */
export const NO_TEXT = "\u0000no text\u0000";
/** A text as it is shown, measured and put in another: none is the empty one. */
export const wholeText = (s: string): string => (s === NO_TEXT ? "" : s);
/**
 * Whether any of a map's programs asks if there is a text (a comparison with `NO_TEXT`, or of one that may be none). Where none does, none and the empty text are one thing,
 * as they were before they were told apart, and nothing is spent on it.
 */
export function asksForText(x: unknown, seen = new Set<unknown>()): boolean {
  if (!x || typeof x !== "object" || seen.has(x)) return false;
  seen.add(x);
  const o = x as { kind?: string; told?: true; none?: true; left?: { text?: unknown }; right?: { text?: unknown } };
  if (o.told || (o.kind === "textCompare" && (o.none || o.left?.text === NO_TEXT || o.right?.text === NO_TEXT))) return true;
  return Object.values(o).some((v) => asksForText(v, seen));
}

/**
 * A text. `text` is one known when the script was built; a variable is one of the two ways `VarDecl.text` says; `textOf`
 * is a cell of a list of texts the script has. Those, and a `ternary` between them, are texts of the built map's table,
 * which have an id. Everything else is made while the map is played, into a block of the heap that the value owns
 * until something takes it (a variable, which keeps it) or has used it (a comparison, a `print`, which give it back).
 */
export type TextExpr =
  | { kind: "text"; text: string; /** `NO_TEXT` the script itself gives (undefined): told from the empty text. */ told?: true }
  | { kind: "textVar"; id: string }
  | { kind: "textOf"; array: string; index: NumExpr; /** The script asks whether there is one: past the end is no mistake. */ asked?: true; at: At }
  /**
   * A text kept in cell `index` of three arrays — where it is, the block of the heap it owns (0 for a text of the map's
   * table, which owns none), its length in characters: a row's (`waves[i].name`). Looked at, as a variable's is. Cells
   * that were never given a text are 0, which is no text (`NO_TEXT`).
   */
  | { kind: "textAt"; addr: string; block: string; chars: string; index: NumExpr; asked?: true; at: At }
  /** A template, texts joined with `+`, `String(n)`: the parts one after another. */
  | { kind: "template"; parts: TextPart[]; at: At; label: string }
  | { kind: "textTernary"; cond: BoolExpr; whenTrue: TextExpr; whenFalse: TextExpr; at: At; label: string }
  /** The characters from `start` (0 when absent) up to `end` (the text's end when absent), both already inside 0 … length: `slice`, `substring`, `s[i]`, `at`, `charAt`. `one`: a character by its place, which is no text past either end (`s[i]`, `at`). */
  | { kind: "textSlice"; of: TextExpr; start?: NumExpr; end?: NumExpr; one?: true; at: At; label: string }
  /** `padStart` / `padEnd`: `with` over and over on that side until the text is `width` characters; unchanged when it is that long already or `with` is empty. */
  | { kind: "textPad"; of: TextExpr; side: "start" | "end"; width: NumExpr; with: TextExpr; at: At; label: string }
  /** `s.repeat(n)`; nothing when n is below 1. */
  | { kind: "textRepeat"; of: TextExpr; count: NumExpr; at: At; label: string }
  /** A call inlined here whose result is a text: the value is taken out of the call's result, which then holds none. */
  | { kind: "textCall"; call: Call }
  /** What buffer `buffer` holds, as the `buildText` statements before it left it: looked at where it is, never owned. */
  | { kind: "built"; buffer: string };

const TEXT_KINDS: ReadonlySet<string> = new Set(["text", "textVar", "textOf", "textAt", "template", "textTernary", "textSlice", "textPad", "textRepeat", "textCall", "built"]);
export const isTextExpr = (e: { kind: string }): e is TextExpr => TEXT_KINDS.has(e.kind);

/** What a pass that walks or rewrites every expression does with the numbers, the conditions and the calls inside a text; the texts inside it are walked here. */
export interface TextMap { num: (e: NumExpr) => NumExpr; bool: (e: BoolExpr) => BoolExpr; call: (c: Call) => Call; /** For a pass that has something of its own to do with a text inside a text; absent, it is walked as the outer one is. */ text?: (t: TextExpr) => TextExpr }

const innerText = (t: TextExpr, f: TextMap): TextExpr => (f.text ? f.text(t) : mapText(t, f));

export function mapTextParts(parts: TextPart[], f: TextMap): TextPart[] {
  return parts.map((p) => (p.kind === "number" || p.kind === "char" ? { ...p, expr: f.num(p.expr) } : p.kind === "value" ? { ...p, text: innerText(p.text, f) } : p));
}

/** A text with everything it is worked out from handed to `f` — a copy; a pass that only looks gives back what it was handed. */
export function mapText(t: TextExpr, f: TextMap): TextExpr {
  switch (t.kind) {
    case "textOf": case "textAt": return { ...t, index: f.num(t.index) };
    case "template": return { ...t, parts: mapTextParts(t.parts, f) };
    case "textTernary": return { ...t, cond: f.bool(t.cond), whenTrue: innerText(t.whenTrue, f), whenFalse: innerText(t.whenFalse, f) };
    case "textSlice": return { ...t, of: innerText(t.of, f), ...(t.start ? { start: f.num(t.start) } : {}), ...(t.end ? { end: f.num(t.end) } : {}) };
    case "textPad": return { ...t, of: innerText(t.of, f), width: f.num(t.width), with: innerText(t.with, f) };
    case "textRepeat": return { ...t, of: innerText(t.of, f), count: f.num(t.count) };
    case "textCall": return { ...t, call: f.call(t.call) };
    default: return t;
  }
}

/** The same for a number or a condition that is worked out from texts (`s.length`, `a == b`); undefined for any other. */
export function mapTextOperands<E extends NumExpr | BoolExpr>(e: E, f: TextMap): E | undefined {
  switch (e.kind) {
    case "textLength": return { ...e, of: innerText(e.of, f) };
    case "textIndexOf": return { ...e, of: innerText(e.of, f), find: innerText(e.find, f), ...(e.from ? { from: f.num(e.from) } : {}) };
    case "textCode": return { ...e, of: innerText(e.of, f), index: f.num(e.index) };
    case "textCompare": return { ...e, left: innerText(e.left, f), right: innerText(e.right, f) };
    case "textTest": return { ...e, of: innerText(e.of, f), find: innerText(e.find, f) };
    default: return undefined;
  }
}

/** Whether a text is one of the built map's table whatever happens when the map is played: it has an id. `kinds` says how each variable is kept. */
export function textHasId(e: TextExpr, kinds: (id: string) => "id" | "made" | undefined): boolean {
  switch (e.kind) {
    case "text": case "textOf": return true;
    case "textVar": return kinds(e.id) === "id";
    case "textTernary": return textHasId(e.whenTrue, kinds) && textHasId(e.whenFalse, kinds);
    default: return false;
  }
}

export type BoolExpr =
  | { kind: "const"; value: boolean }
  /** A trigger condition the script wrote, its fields known when the script is built. */
  /**
   * `amount`: a map of our own's backend only (`Rewriter.asked`), a read compared with a value — the condition's
   * amount that value plus `add`, a place of it.
   */
  | { kind: "cond"; record: ConditionRecord; amount?: { expr: NumExpr; add: number }; epd?: NumExpr }
  /** A boolean variable. */
  | { kind: "var"; id: string }
  /** `alive[i]`: a cell of an array of booleans; false when the index is past either end. */
  | { kind: "element"; array: string; index: NumExpr; at: At; /** Whether it is a place of the array is asked beside it: one that is not is no mistake. */ asked?: true }
  /** `flags.pop()` of an array of booleans; false when it is empty. */
  | { kind: "pop"; array: string; at: At }
  /** A number expression tested as a truth value: `!= 0`. */
  | { kind: "test"; expr: NumExpr; at: At; label: string }
  /**
   * `unsigned` true: both sides are read as `u32`s (or neither can be below zero, which comes to the same and costs less).
   * "left" / "right": that side is a `u32` and the other a signed number, compared exactly — a number below zero is smaller than any `u32`.
   * `mine`: the left side is a player and the right the one the program runs for; settled and taken off (`nobody.ts`) before anything else reads the program.
   */
  | { kind: "compare"; op: CompareOp; left: NumExpr; right: NumExpr; unsigned?: boolean | "left" | "right"; mine?: true | "beside"; at: At; label: string }
  | { kind: "and"; items: BoolExpr[] }
  | { kind: "or"; items: BoolExpr[] }
  | { kind: "not"; expr: BoolExpr }
  /** `random()`: a coin toss, fresh at every evaluation. */
  | { kind: "random"; at: At }
  /** `t.running`: the task the number stands for (what `start()` gave) has not ended, nor been cancelled. 0 is no task. */
  | { kind: "running"; task: NumExpr; at: At }
  /** `if (target)`: the variable holds a unit and that unit is still on the map. */
  | { kind: "unitAlive"; unit: UnitExpr; at: At; label: string }
  /** `u == target`: both name the same unit of the game (and there is one). */
  | { kind: "unitSame"; left: UnitExpr; right: UnitExpr; at: At; label: string }
  /** A true / false of a unit; false when the unit is none or gone. */
  | { kind: "unitFlag"; unit: UnitExpr; flag: UnitFlag; at: At; label: string }
  /** `rose(c)` / `once(c)`: an edge on a condition, with a latch of its own, or the one all with the same `latch` share: the copies of a handler, one a player, and those of a `finally`, one a way out. (A map of our own gives each slot of a task its own.) */
  | { kind: "edge"; edge: "rose" | "once"; cond: BoolExpr; latch?: number | string; at: At; label: string }
  | { kind: "ternary"; cond: BoolExpr; whenTrue: BoolExpr; whenFalse: BoolExpr; at: At; label: string }
  /** Two texts compared: the same characters, or the order of their characters' numbers (which is JavaScript's for every character the game draws). With `NO_TEXT`: whether there is one. */
  | { kind: "textCompare"; op: CompareOp; left: TextExpr; right: TextExpr; /** One of them may be none, which the empty text is not. */ none?: true; at: At; label: string }
  /** `s.startsWith(find)`, `s.endsWith(find)`, `s.includes(find)`. */
  | { kind: "textTest"; test: "startsWith" | "endsWith" | "includes"; of: TextExpr; find: TextExpr; at: At; label: string }
  /** A call inlined here whose boolean result is tested. */
  | { kind: "call"; call: Call };

/** A piece of a `print`'s text: written text, a number's digits, a player's name, the colour code of a player's colour. */
export type TextPart =
  | { kind: "text"; text: string }
  /** `unsigned`: printed as a `u32`; unset, a number below zero has its minus sign. `fixed`: a 16.16 number, printed as a decimal of up to four places (3.5, -0.25). */
  | { kind: "number"; expr: NumExpr; unsigned?: boolean; fixed?: boolean }
  | { kind: "name"; player: number }
  | { kind: "color"; player: number }
  /** A text of the program: a variable's, a function's result. */
  | { kind: "value"; text: TextExpr }
  /** One byte, the number's low eight bits: a colour code chosen when the map is played. 0 writes nothing. */
  | { kind: "char"; expr: NumExpr }
  /**
   * The text of the case `by` equals: only a map of our own makes it (`compiler/backend/texts.ts`), for a text known
   * when built chosen while the game runs; `by` is a variable or a constant, always one case's `when` or between it
   * and its `upTo`.
   */
  | { kind: "pick"; by: NumExpr; cases: { when: NumExpr; upTo?: NumExpr; text: string }[] };

/**
 * A field of an action filled in by the program: `bits` 8 is a unit count (done once per unit), 16 a unit type, 32 an
 * amount, a player or a location. `among`: the lowest and highest number the field may hold (`FIELD_AMONG`) — the game
 * would read or write what is no player or no location past them, so with any other value the action is not done.
 */
export interface ActionVariable { field: keyof ActionRecord; bits: 8 | 16 | 32; name: string; expr: NumExpr; among?: readonly [number, number] }

/**
 * The numbers an action's player and location may be when they come from a value: a player or a group as the game counts
 * them (0 to 11 the players, 13 the current one, to 26 the groups — past them a Set Deaths writes somewhere else), and a
 * location (1 to 255; 0 is none, which the game takes for a place before its table). `NOT_A_PLAYER`: the one between
 * them that is none, whose deaths would be the first player's of the next unit type.
 */
export const FIELD_AMONG = { player: [0, 26], location: [1, 255] } as const;
export const NOT_A_PLAYER = 12;
/** Whether a number is one the field may hold (`ActionVariable.among`). */
export const isAmong = (value: number, among: readonly [number, number]): boolean => value >= among[0] && value <= among[1] && !(among[1] === FIELD_AMONG.player[1] && value === NOT_A_PLAYER);

export type CompareOp = "<" | "<=" | ">" | ">=" | "==" | "!=";

/**
 * A function that is called: one body in the built map, which every `Call` naming it (`fn`) runs. Its parameters are
 * variables of its own that a call sets; `return` writes `result`, which the call copies into its own. It never sleeps.
 * `recursive`: it is on a cycle of the call graph — it calls itself, directly or round about (`recursion.ts`). Its
 * cells are still the program's own, one of each, so a call in its body that may come back into it keeps what the
 * function holds on the stack meanwhile (`Call.saves`), and such a call is always a statement of its own.
 */
export interface FuncDecl {
  id: string;
  name: string;
  params: VarDecl[];
  result?: { decl: VarDecl; kind: "number" | "boolean" | "unit" | "text" };
  recursive?: boolean;
  body: Stmt[];
  at: At;
}

/**
 * What a recursive function keeps on the stack around a call that may come back into it, and takes back after: the
 * variables (a cell each, three for a unit), the handles of the growing arrays declared in it (four cells each, set to
 * "no block" for the call — the block the inner run leaves is given back before the handle is taken back) and, not
 * listed, where the function returns to. `within` names the function the call is in, for the words of an overflow.
 */
export interface Saves { vars: string[]; arrays: string[]; within: string }

/**
 * A function at a call. Inlined (no `fn`): parameter copies, the body, and what it returns into. Called (`fn`): the
 * function is one of `Program.functions`; `params` are that function's own, each with this call's argument — all of
 * them worked out before any is set — `body` is empty, and `result` is this call's copy of what the function returned.
 */
export interface Call {
  name?: string;
  fn?: string;
  at: At;
  label: string;
  /** Parameters bound by copy (the function assigns them): a variable each, initialised from the argument. */
  params: { decl: VarDecl; init: NumExpr | BoolExpr | UnitExpr | TextExpr; label: string }[];
  /** What the call returns, when it returns something: the variable `return` writes. */
  result?: { decl: VarDecl; kind: "number" | "boolean" | "unit" | "text" };
  /** On a call inside a recursive function that may come back into it; such a call is a statement, never inside an expression. */
  saves?: Saves;
  body: Stmt[];
}

export type Stmt =
  /** `failed`: the initializer did not compile (reported already); the variable still exists, unset. */
  | { kind: "declare"; decl: VarDecl; init: NumExpr | BoolExpr | UnitExpr | TextExpr; failed?: boolean; at: At; label: string }
  /** `s = value`, `s += "!"`: the text the variable held is given back once the new one is worked out. */
  | { kind: "assignText"; target: string; value: TextExpr; at: At; label: string }
  /** A text into cell `index` of the three arrays a `textAt` reads: worked out first, then what the cells held gives its block back, then the cells take the text — a copy of one that is only looked at. */
  | { kind: "storeText"; addr: string; block: string; chars: string; index: NumExpr; value: TextExpr; at: At; label: string }
  /** The block cell `index` of `block` names goes back to the heap, and the cell is 0: what a row that holds a text does before it goes. */
  | { kind: "releaseText"; block: string; index: NumExpr; at: At; label: string }
  /** `for (const ch of s)`: the body once a character, the text walked once — no `sleep` inside. `decl` is a made text of one character. */
  | { kind: "textLoop"; decl: VarDecl; of: TextExpr; body: Stmt[]; at: At; label: string }
  | { kind: "assign"; target: string; value: NumExpr; at: At; label: string }
  /** `let hp = [a, b, 0]` (`init`, a value a cell) or `new Array(12).fill(v)` (`fill`, one value for every cell): the array's cells are set, here and now. */
  | { kind: "declareArray"; array: string; init?: (NumExpr | BoolExpr)[]; fill?: NumExpr | BoolExpr; at: At; label: string }
  /** `hp[i] = value`; nothing happens when the index is past either end (the value is evaluated either way). */
  | { kind: "store"; array: string; index: NumExpr; value: NumExpr | BoolExpr; at: At; label: string }
  /** `xs.push(value)`: one more cell at the end. When the heap has no block left for it, nothing is pushed and the game says so once. */
  | { kind: "push"; array: string; value: NumExpr | BoolExpr; at: At; label: string }
  /** `xs.pop();` with its value unused. */
  | { kind: "pop"; array: string; at: At; label: string }
  /** `xs.length = n`: the array is cut to n cells; an n above its length changes nothing. */
  | { kind: "setLength"; array: string; value: NumExpr; at: At; label: string }
  | { kind: "assignBool"; target: string; value: BoolExpr; at: At; label: string }
  | { kind: "assignUnit"; target: string; value: UnitExpr; at: At; label: string }
  /**
   * `for (const u of unitsAt(…))`: the body once for every unit the filter matches, in the order of
   * the game's unit table, all within the frame — no `sleep` inside. `decl` is the unit of the turn.
   * `source` (`on.created` / `on.died`): instead of the table, the units of this frame's events pass — the ones that
   * came onto the map since the pass of the frame before (`created`; one that has gone since is passed over), or that
   * died or were removed since then (`died`; the unit of the turn is the dead one, its fields read as it died, and
   * nothing done to it does anything); `killed` (those of `died` that died in a fight: their hit points 0, a player's
   * attack the last that hurt them); `ordered` (living units whose order is not the one the pass before found); `morphed`
   * (living units whose type is not the one the pass before found). `was`, when there: set at each turn to the killer,
   * the order the unit had, or the type it was. `event`: `ordered` only the units whose new order is `order`; `killed`
   * only the units `by` killed.
   */
  | { kind: "unitLoop"; decl: VarDecl; filter: UnitFilter; source?: EventSource; was?: VarDecl; event?: { order?: number; by?: number }; body: Stmt[]; at: At; label: string }
  /** `u.hp = 40`, `u.invincible = true`: nothing happens when the unit is none or gone. */
  | { kind: "unitWrite"; unit: UnitExpr; field: UnitNumField | UnitFlag; value: NumExpr | BoolExpr; at: At; label: string }
  /** `u.kill()`, `u.order("move", there)`: nothing happens when the unit is none or gone. */
  | { kind: "unitDo"; unit: UnitExpr; verb: UnitVerb; at: At; label: string }
  /** `stats(units.TerranMarine).minerals = 25`. `scaled`: the value is already what the cell stores (a fraction known when the script was built); `boolean`: the value is a truth value, stored 1 or 0. `shows`: a map of our own only, for a name made while the map is played: the block it was made into just before. */
  | { kind: "tableWrite"; cell: TableCell; value: NumExpr | BoolExpr | TextExpr; scaled?: boolean; boolean?: boolean; shows?: string; at: At; label: string }
  /** `memory.u32[address] = value`: as `memoryRead` reads it. The value's low bits, as many as the width holds: nothing is stopped at a top or at 0. The address is worked out first. */
  | { kind: "memoryWrite"; address: NumExpr; value: NumExpr; width: 1 | 2 | 4; own?: boolean; at: At; label: string }
  /**
   * Cells of the game's tables copied into others as the game has them now, one after another (`defineWeapon`): one routine for all of
   * them, a cell each a few hundred bytes less than a read and a write. `low`: only so many of its lower bytes are, the rest set to 0.
   */
  | { kind: "copyCells"; cells: { from: TableCell; to: TableCell; low?: number }[]; at: At; label: string }
  | { kind: "if"; cond: BoolExpr; then: Stmt[]; else?: Stmt[]; at: At; label: string; /** A map of our own only (`compiler/backend/texts.ts`): what follows a start of this task, done to the slot that took it — `cond` its number — once a slot. */ slotOf?: number }
  /** `cond` absent means `while (true)`. */
  | { kind: "while"; cond?: BoolExpr; body: Stmt[]; at: At; label: string }
  /** `before`: statements run before the test each turn, a `continue` included — made by the emitter's rewriter for a map of our own (a test that needs a value computed first); the front end writes none. */
  | { kind: "do"; body: Stmt[]; cond: BoolExpr; at: At; label: string; condLabel: string; before?: Stmt[] }
  /** `for` over a variable: `init` ran already (it is emitted before), this is the loop with its update. */
  | { kind: "for"; cond?: BoolExpr; update: Stmt[]; body: Stmt[]; at: At; label: string; /** The loop is `name.sort(…)`: for the hint on its line; a lowering takes no notice. */ sorts?: string }
  /** A loop unrolled when the script was built: the body once per value, in order. */
  | { kind: "unrolled"; iterations: Stmt[][]; at: At; label: string }
  | { kind: "switch"; value: NumExpr; cases: { value: number | null; body: Stmt[] }[]; at: At; label: string }
  | { kind: "break"; at: At; label: string }
  | { kind: "continue"; at: At; label: string }
  /** Inside an inlined call: leaves it, writing the result first when there is one. */
  | { kind: "return"; value?: NumExpr | BoolExpr | UnitExpr | TextExpr; at: At; label: string }
  /** `cycles` is a count of frames (`frames(n)`; `cycles(n)` is the older word for the same). */
  | { kind: "sleep"; ms?: number; cycles?: number; at: At; label: string }
  /**
   * `await Promise.all([…])` (`all`) / `await Promise.race([…])` (`race`): each branch is a coroutine of its own, started
   * here, in order, within this frame. From then on, every frame the program is here, each branch that has not ended
   * goes on from where it slept, in order, and the program goes on past this statement on the frame the last branch
   * ends (`all`) or the first does (`race`, whose other branches then stop where they are). A branch's `sleep` is its
   * own; `break`, `continue` and `return` never leave a branch.
   */
  | { kind: "parallel"; mode: "all" | "race"; branches: Stmt[][]; at: At; label: string }
  /**
   * `start(wave(n))`: a task — `call`, an async function's body inlined, its parameters copies of this start's arguments —
   * that runs beside what started it. Each `start` statement is a body of its own, `task` its number (they are numbered
   * from 1 in the order they are met, a task inside another's body after it), with `max` slots: that many of its tasks can
   * run at once, and a start with every slot taken starts nothing (the game says so once). A task starts in the frame it
   * is started in, once the program has given the frame back (it slept, waited or ended); from then on it goes on every
   * frame, after the program, the tasks in order of their number and slot. It runs on after the program ends. `handle`:
   * the variable that takes a number for the task — `slot | task << 8 | generation << 16`, the generation one more at
   * every start in the slot — or 0 when nothing started.
   */
  /**
   * `listen` (on.created, on.died, on.chat, on.key): the task is a listener, whose body waits a frame at the top of a loop
   * that hands on what happened, so a turn when nothing did does nothing. Once it has begun, it is given a turn only in
   * a frame the events pass found units of `source`, or one of `inputs` arrived. A lowering may also give it every turn.
   *
   * `quiet`: with every one of its tasks running it starts nothing and says nothing (on.attacked()'s handler).
   */
  | { kind: "start"; task: number; max: number; call: Call; handle?: string; listen?: { source?: EventSource; inputs?: InputSource[] }; quiet?: boolean; at: At; label: string }
  /** `t.cancel()`: the task stops where it is. Nothing happens when it has ended, or the number is no task's. */
  | { kind: "cancel"; task: NumExpr; at: At; label: string }
  /** A trigger action; each of `variables` names a field that takes an expression's value instead of the record's. */
  /**
   * `text`: the action's text is the program's. One of the table goes into the action as its id. One that was made is
   * written over a string of the table the build keeps for this kind of field — the objectives, a leaderboard's label, a
   * transmission: a player has one of each at a time — and only on the computer of a player the action is for, since the
   * game reads the string again whenever it draws; past `TEXT_FIELD_BYTES` it is cut.
   *
   * `made`: a unit variable that takes the unit a Create Unit of one unit made, or none when the game made none.
   *
   * `shows`: a map of our own only (`compiler/backend/texts.ts`): the block its text was made into just before.
   */
  | { kind: "action"; record: ActionRecord; variables?: ActionVariable[]; text?: TextExpr; made?: string; shows?: string; at: At; label: string }
  /** Centre a location on a point of the map, in pixels, its size kept. */
  /** `size`: the location takes it too, centred on the point (nothing of the old size is read). */
  /**
   * `sync(player, value)`'s first half (B5): on every computer, `player`'s arrival cell of slot `slot` (the `sync` input
   * source) is cleared to 0; on `player`'s own computer `value` + 1 is put where the input plugin sends it from, to arrive
   * on every computer as that cell a few frames later. `value` may be a `Local` one: it is the one thing that may be.
   */
  | { kind: "syncSend"; slot: number; player: number; value: NumExpr; at: At; label: string }
  /**
   * `select(player, units)` (B5): on `player`'s own computer, its selection becomes these units (up to 12, none left out
   * but those that are gone) — the panel told to show them again — and a Select command goes to every computer, so the
   * player's orders go to them everywhere. Done on every other computer, it does nothing.
   */
  | { kind: "select"; player: number; units: UnitExpr[]; at: At; label: string }
  | { kind: "centerLocation"; location: number; x: NumExpr; y: NumExpr; size?: { width: NumExpr; height: NumExpr }; at: At; label: string }
  /**
   * Text with values in it, shown to `to` — a slot, 13 for the current player, All Players or a
   * force — in the chat area or on the line in the middle of the screen the game's own errors use.
   *
   * `fill`: a map of our own only, at the centre (`compiler/backend/texts.ts`): what writes the text into that line, in
   * place of `parts`, on the computers of those who see it.
   */
  | { kind: "print"; parts: TextPart[]; to: number; position: "chat" | "center"; fill?: Stmt[]; at: At; label: string }
  /**
   * The parts written at the end of buffer `buffer` (`reset`: the buffer emptied first): a text put together a piece at a
   * time, read back with `built`. A buffer is one place for the whole game, used up within the frame it is built in.
   */
  | { kind: "buildText"; buffer: string; parts: TextPart[]; reset?: boolean; at: At; label: string }
  | { kind: "call"; call: Call; at: At; label: string }
  /** A block only for scoping; nothing of its own. */
  | { kind: "block"; body: Stmt[]; at: At }
  /**
   * `try { … } catch { … }`: `body` runs; when an error is thrown in it — a `throw`, a call that comes back with an error in
   * flight, a stack that ran out — the body stops there and `catch` runs, with the error still in flight
   * (`Program.errors`): its first statements are the front end's, which take the error and set `thrown` back to 0.
   * `finally` is the front end's too: a copy of it before every way out, and a `try` around the whole that runs it and
   * throws again. A `break`, `continue` or `return` inside `body` leaves it as it would leave a block.
   */
  | { kind: "try"; body: Stmt[]; catch: Stmt[]; at: At; label: string }
  /**
   * The error in flight (`Program.errors`, which the statements before this one set) goes to the nearest `try` around this
   * statement: the `catch` of one in this body, or, inside a called function, out of the function — which returns at
   * once, the error still in flight, to a call that goes on in the same way. `rethrow`: the error is one that was caught
   * and is thrown again, so where it was first thrown is still where it came from.
   */
  | { kind: "throw"; rethrow?: boolean; at: At; label: string }
  /**
   * The error in flight reached the end of a program, a task or a handler with nothing to catch it: said in red, as a fault
   * of the game's is — its class's name (`Program.errors.names` at `thrown`), its message and the line it was thrown at — and
   * given up (`thrown` 0). What it was thrown in then ends, as JavaScript's does: a program or a task stops, a handler of
   * an event gives up only this turn.
   */
  | { kind: "uncaught"; at: At; label: string }
  /** A word for the editor about a line: a loop unrolled when the script was built. */
  | { kind: "remark"; text: string; short?: string; /** Said as a warning: the line is marked as one. */ warning?: true; at: At }
  /**
   * A map of our own only (`compiler/backend/texts.ts`): `decl`, a number, declared as the EPD of block `block` — a
   * string of the map's `bytes` long, laid out for it (one block for every statement that names it), empty at first or
   * holding `text`. `data`: bytes of the payload's instead, never shown as a string (the pool of blocks the cells of
   * arrays of texts that grow take: the game's own table of strings names only its first 64 KB in 1.16.1).
   */
  | { kind: "textBlock"; decl: VarDecl; block: string; bytes: number; text?: string; data?: boolean; at: At }
  /** A map of our own only: Display Text of block `block` as it is now, to `to` as a print's is. */
  | { kind: "showText"; block: string; bytes: number; to: number; at: At }
  /**
   * A map of our own only (`compiler/backend/units.ts`): the events pass's watch of the game's unit places — a trigger
   * for each, whose conditions read `fields` of the unit record where it is (`dword` into it, `mask`) against what the
   * trigger saw there last, its own numbers. A place as it was goes on to the next; one that changed runs `handler`,
   * with `@ev.e` the record's EPD and `@ev.wk` that of the first number the trigger keeps (`emit.ts`).
   */
  | { kind: "watch"; fields: { dword: number; mask?: number; compare: "atLeast" | "exactly" }[]; handler: Stmt[]; gate?: boolean; /** In a map with on.attacked(): the programs' own writes find what a place's trigger keeps. */ kept?: boolean; at: At; label: string };

export interface SharedVar { decl: VarDecl; start: number | boolean }

export interface Program {
  name?: string;
  owner: number;
  owners: number[];
  perPlayer: boolean;
  /**
   * The script gave the program no owner: it is the map's own, and runs as Player 1 for as long as anyone is in the
   * game. A program whose owner is named runs only while that player is in the game, as a trigger of theirs does.
   */
  always?: boolean;
  /** The build's own (`defineWeapon`): its first turn comes before every other program's, wherever it is in the list. */
  first?: boolean;
  /** Every array of the program, those of inlined functions included: what a backend allocates before anything runs. */
  arrays: ArrayDecl[];
  /**
   * The shared variables of the program (`shared(…)`), those at the top of a file it names among them, and what each holds
   * as the game starts, in the script's numbers. No statement declares one: it is there before the first program runs, and
   * a loop around its declaration does not put it back. (The variables of an error in flight are declared, and not here.)
   */
  sharedVars?: SharedVar[];
  /** The functions that are called rather than inlined; absent when there is none. */
  functions?: FuncDecl[];
  /** Present when the program throws or catches anything (B4): where an error in flight is kept. */
  errors?: ProgramErrors;
  /**
   * A map of our own only (`compiler/backend/units.ts`): the frame's events pass — what came onto the map, died, took up
   * an order or turned into another type since the pass before — run before the programs' turns, once for the map.
   */
  pass?: Stmt[];
  /**
   * A map of our own only (`compiler/backend/input.ts`): the frame's send pass — what this computer's player did,
   * sent to every computer as game commands — run after the programs' turns, once for the map.
   */
  after?: Stmt[];
  /**
   * A map of our own only (`compiler/backend/selection.ts`): what a `select()` needs done before the map's own triggers and `trigger()`'s,
   * which run ahead of every program.
   */
  early?: Stmt[];
  body: Stmt[];
  at: At;
}

/**
 * The error in flight, between a `throw` and the `catch` that takes it: `thrown` is its class's code — 0 when no error is
 * in flight, `ERROR_CODES` for the built-in classes, 16 and up for a program's own — and `message` its message, a made
 * text. Both are `shared` variables of the program, declared at the start of its body: an error is never in flight
 * across a frame, so one of each serves every player and every task. A class's own fields go through variables of their
 * own, which the front end copies; a backend knows only these two. `names` is the array of texts of the classes' names
 * by their code, which an uncaught error is said with.
 */
export interface ProgramErrors { thrown: string; message: string; names: string }

/** The codes of the built-in classes of error; a program's own classes are numbered from `FIRST_ERROR_CLASS`. */
export const ERROR_CODES = { Error: 1, RangeError: 2, TypeError: 3 } as const;
export const FIRST_ERROR_CLASS = 16;
/** What a stack that ran out throws, as JavaScript's does. */
export const STACK_OVERFLOW_MESSAGE = "Maximum call stack size exceeded";

/** Every statement list of a program: its body, then the body of each function that is called. */
export function bodiesOf(program: Pick<Program, "body" | "functions">): Stmt[][] {
  return [program.body, ...(program.functions ?? []).map((f) => f.body)];
}

/** The names in the source of what has these ids, a record's once: `pos` of `pos.x#5`, `squad` of a list of units' `squad (ptr)#7`. What the compiler made for itself has no such name. */
export function variableNamesOf(ids: Iterable<{ id: string }>): string[] {
  const out = new Set<string>();
  for (const { id } of ids) { const name = /^[\p{L}_$][\p{L}\p{N}_$]*(?=$|[.#]| \(ptr\)#)/u.exec(id)?.[0]; if (name) out.add(name); }
  return [...out];
}

/**
 * A list of records, of texts or of units as a test reads it (`sim.program()`), out of the arrays it is kept in, a column
 * a field: `rows.hp#1`; three for a text (`rows.t.addr#2`, `names.(text).addr#3`) and three for a unit (`rows.u.ptr#4`,
 * `squad (ptr)#5`), which `text` and `unit` read. Undefined when the name has no column, and [] of an empty list.
 */
export function rowsOfColumns(name: string, columns: Iterable<{ id: string; cells: readonly unknown[] }>, text: (addr: number, chars: number) => string, unit: (ptr: number, uid: number) => unknown): unknown[] | undefined {
  const of = new Map<string, readonly unknown[]>();
  for (const { id, cells } of columns) {
    const unitPart = id.startsWith(`${name} (`) ? /^ \((ptr|epd|uid)\)#/.exec(id.slice(name.length)) : null;
    const field = id.startsWith(`${name}.`) ? id.slice(name.length + 1) : unitPart ? `(unit).${unitPart[1]}` : undefined;
    if (field !== undefined) of.set(field.split("#")[0], cells);
  }
  if (!of.size) return undefined;
  const parts = (field: string, names: string[]) => { const base = names.reduce((b, n) => (field.endsWith(`.${n}`) ? field.slice(0, -n.length - 1) : b), ""); return base && names.every((n) => of.has(`${base}.${n}`)) ? base : undefined; };
  const rows: Record<string, unknown>[] = [];
  for (const [field, cells] of of) {
    const said = parts(field, ["addr", "block", "chars"]), held = parts(field, ["ptr", "epd", "uid"]), first = said ? `${said}.addr` : held ? `${held}.ptr` : field;
    // (Read once, where its first column is.)
    if (first !== field) continue;
    const other = said ? of.get(`${said}.chars`)! : held ? of.get(`${held}.uid`)! : cells;
    cells.forEach((cell, i) => { (rows[i] ??= {})[said ?? held ?? field] = said ? text(cell as number, other[i] as number) : held ? unit(cell as number, other[i] as number) : cell; });
  }
  return of.has("(text).addr") ? rows.map((r) => r["(text)"]) : of.has("(unit).ptr") ? rows.map((r) => r["(unit)"]) : rows;
}

/** Every declaration of a program: its body's, and each called function's parameters, result and body. */
export function programDeclarations(program: Pick<Program, "body" | "functions" | "sharedVars">): VarDecl[] {
  return [...(program.sharedVars ?? []).map((s) => s.decl), ...declarations(program.body), ...functionDeclarations(program)];
}

function functionDeclarations(program: Pick<Program, "functions">): VarDecl[] {
  const out: VarDecl[] = [];
  for (const f of program.functions ?? []) {
    out.push(...f.params);
    if (f.result) out.push(f.result.decl);
    out.push(...declarations(f.body));
  }
  return out;
}

/** Those of them that are a function's, called or copied into the program: what a test calls `n` is the program's own first. */
export function innerDeclarations(program: Pick<Program, "body" | "functions">): Set<string> {
  const out = new Set(functionDeclarations(program).map((d) => d.id));
  eachCall(program.body, (c) => { for (const d of [...c.params.map((p) => p.decl), ...declarations(c.body)]) out.add(d.id); });
  return out;
}

/** Every call in a piece of IR — statements and expressions alike, those inside a call's arguments and body included. */
export function eachCall(root: unknown, visit: (c: Call) => void): void {
  if (Array.isArray(root)) { for (const x of root) eachCall(x, visit); return; }
  if (!root || typeof root !== "object") return;
  const o = root as Record<string, unknown>;
  if ((o.kind === "call" || o.kind === "textCall") && o.call && typeof o.call === "object") visit(o.call as Call);
  for (const v of Object.values(o)) if (v && typeof v === "object") eachCall(v, visit);
}

/**
 * What each function uses of others' variables (their arrays too), itself or in what it calls: a local function called
 * from more than one place is one of `functions`, and reaches by name the variables of the function it is written in —
 * those of the run that called it. So a call that hands such a run on leaves them as they are, and one that starts that
 * other function anew keeps them (`Call.saves`).
 */
export function borrowed(functions: readonly FuncDecl[], arrays: readonly ArrayDecl[] = []): Map<string, Set<string>> {
  const owner = new Map<string, string>(), under = new Map(arrays.map((a) => [a.id, [a.slice?.of, a.through?.ptr, a.through?.len, a.through?.room, a.through?.k].filter((x) => x !== undefined)]));
  const eachArray = (x: unknown, found: (id: string) => void): void => {
    if (!x || typeof x !== "object") return;
    const o = x as { kind?: string; array?: string };
    if (o.kind === "declareArray") found(o.array!);
    for (const v of Object.values(x)) eachArray(v, found);
  };
  for (const f of functions) {
    for (const d of [...f.params, ...(f.result ? [f.result.decl] : []), ...declarations(f.body)]) owner.set(d.id, f.id);
    eachArray(f.body, (id) => owner.set(id, f.id));
  }
  const out = new Map<string, Set<string>>(), calls = new Map<string, Set<string>>();
  for (const f of functions) {
    const uses = new Set<string>(), to = new Set<string>();
    const name = (id: string): void => { const of = owner.get(id); if (of !== undefined && of !== f.id) uses.add(id); under.get(id)?.forEach(name); };
    // (The parameters a call sets and what another call keeps are named there too, and are not used.)
    const walk = (x: unknown): void => {
      if (typeof x === "string") name(x);
      else if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === "object") {
        const c = x as Partial<Call>;
        if (typeof c.fn === "string" && Array.isArray(c.params)) { to.add(c.fn); walk(c.params.map((p) => p.init)); if (c.result) walk(c.result.decl.id); }
        else Object.values(x).forEach(walk);
      }
    };
    walk(f.body);
    out.set(f.id, uses);
    calls.set(f.id, to);
  }
  for (let more = true; more;) {
    more = false;
    for (const f of functions) for (const to of calls.get(f.id)!) for (const id of out.get(to) ?? []) {
      if (owner.get(id) !== f.id && !out.get(f.id)!.has(id)) { out.get(f.id)!.add(id); more = true; }
    }
  }
  return out;
}

const ONCE: ReadonlySet<string> = new Set(["call", "textCall", "pop", "edge", "random", "randomInt"]);
/** Whether an expression is to be worked out once, and never not at all: it does something — a call, a pop, `rose()` — or is by chance. */
export function isOnce(x: unknown): boolean {
  if (Array.isArray(x)) return x.some(isOnce);
  if (!x || typeof x !== "object") return false;
  return ONCE.has((x as { kind: string }).kind) || Object.values(x).some((v) => !!v && typeof v === "object" && isOnce(v));
}

/** Every `start` of a piece of IR, in the order of their numbers: outer ones before the ones in their bodies. */
export function eachStart(root: unknown, visit: (s: Extract<Stmt, { kind: "start" }>) => void): void {
  if (Array.isArray(root)) { for (const x of root) eachStart(x, visit); return; }
  if (!root || typeof root !== "object") return;
  const o = root as Record<string, unknown>;
  if (o.kind === "start" && typeof o.task === "number" && o.call && typeof o.call === "object") visit(o as Extract<Stmt, { kind: "start" }>);
  for (const v of Object.values(o)) if (v && typeof v === "object") eachStart(v, visit);
}

/**
 * The names a task's statements use on both sides of a wait (a `sleep`, a `parallel`): what is written before the task
 * lets the frame go and read after it wakes, which another slot of the same task must not write between. Read in the
 * order the statements are in, a loop that waits taken whole for what its head names. The body of a task started
 * inside is that task's own.
 */
export function acrossWaits(root: unknown): Set<string> {
  const first = new Map<string, number>(), out = new Set<string>();
  let waits = 0;
  const name = (id: string) => {
    const at = first.get(id);
    if (at === undefined) first.set(id, waits);
    else if (at !== waits) out.add(id);
  };
  const walk = (x: unknown): void => {
    if (typeof x === "string") { name(x); return; }
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    const o = x as Record<string, unknown>;
    if (o.kind === "sleep" || o.kind === "parallel") waits++;
    if (o.kind === "start" && o.call) { walk((o.call as Call).params); return; }
    const loop = o.kind === "while" || o.kind === "do" || o.kind === "for" || o.kind === "unitLoop" || o.kind === "textLoop";
    const before = waits;
    for (const [k, v] of Object.entries(o)) if (k !== "kind" && k !== "at" && k !== "label" && k !== "original") walk(v);
    if (loop && waits !== before) for (const [k, v] of Object.entries(o)) if (k !== "body" && v && typeof v === "object" && k !== "at") walk(v);
    if (o.kind === "parallel") waits++;
  };
  walk(root);
  return out;
}

export const isUnitExpr = (e: NumExpr | BoolExpr | UnitExpr | TextExpr): e is UnitExpr =>
  e.kind === "unitNull" || e.kind === "unitVar" || e.kind === "pick" || e.kind === "unitAt" || e.kind === "unitOrderTarget" || e.kind === "unitMoveTarget" || (e.kind === "call" && e.call.result?.kind === "unit");

export const isNumExpr = (e: NumExpr | BoolExpr | UnitExpr | TextExpr): e is NumExpr => {
  switch (e.kind) {
    case "textLength": case "textIndexOf": case "textCode": return true;
    case "const": return typeof e.value === "number";
    case "var": return false; // ambiguous by shape; callers know the variable's kind
    case "element": case "pop": return false; // ambiguous by shape, as a variable is
    case "length": case "unitPart": return true;
    case "unary": case "cast": case "binary": case "intrinsic": case "read": case "randomInt": case "unitField": case "unitDistance": case "tableRead": case "memoryRead": case "input": case "taskHandle": return true;
    case "ternary": return isNumExpr(e.whenTrue);
    case "call": return e.call.result?.kind === "number";
    default: return false;
  }
};

/** Every declaration in a body, in order, calls included. */
export function declarations(body: Stmt[]): VarDecl[] {
  const out: VarDecl[] = [];
  const stmt = (s: Stmt) => {
    switch (s.kind) {
      case "declare": out.push(s.decl); init(s.init); break;
      case "assign": expr(s.value); break;
      case "declareArray": s.init?.forEach(init); if (s.fill) init(s.fill); break;
      case "store": expr(s.index); init(s.value); break;
      case "push": init(s.value); break;
      case "setLength": expr(s.value); break;
      case "assignBool": init(s.value); break;
      case "assignUnit": unit(s.value); break;
      case "assignText": text(s.value); break;
      case "storeText": expr(s.index); text(s.value); break;
      case "releaseText": expr(s.index); break;
      case "textLoop": text(s.of); out.push(s.decl); s.body.forEach(stmt); break;
      case "unitLoop": askValues(s).forEach(expr); out.push(s.decl); if (s.was) out.push(s.was); s.body.forEach(stmt); break;
      case "unitWrite": unit(s.unit); init(s.value); break;
      case "unitDo": unit(s.unit); eachOfVerb(s.verb, expr, unit); break;
      case "select": s.units.forEach(unit); break;
      case "tableWrite": init(s.value); break;
      case "memoryWrite": expr(s.address); expr(s.value); break;
      case "if": init(s.cond); s.then.forEach(stmt); s.else?.forEach(stmt); break;
      case "while": if (s.cond) init(s.cond); s.body.forEach(stmt); break;
      case "do": s.body.forEach(stmt); init(s.cond); break;
      case "for": if (s.cond) init(s.cond); s.update.forEach(stmt); s.body.forEach(stmt); break;
      case "unrolled": s.iterations.forEach((i) => i.forEach(stmt)); break;
      case "parallel": s.branches.forEach((b) => b.forEach(stmt)); break;
      case "start": call(s.call); break;
      case "cancel": expr(s.task); break;
      case "switch": expr(s.value); s.cases.forEach((c) => c.body.forEach(stmt)); break;
      case "return": if (s.value) init(s.value); break;
      case "action": for (const v of s.variables ?? []) expr(v.expr); if (s.text) text(s.text); break;
      case "centerLocation": expr(s.x); expr(s.y); if (s.size) { expr(s.size.width); expr(s.size.height); } break;
      case "syncSend": expr(s.value); break;
      case "print": case "buildText": parts(s.parts); break;
      case "call": call(s.call); break;
      case "block": s.body.forEach(stmt); break;
      case "try": s.body.forEach(stmt); s.catch.forEach(stmt); break;
      default: break;
    }
  };
  const call = (c: Call) => {
    if (c.result) out.push(c.result.decl);
    // A called function's parameters are the function's own: `programDeclarations` lists them once.
    for (const p of c.params) { if (!c.fn) out.push(p.decl); init(p.init); }
    c.body.forEach(stmt);
  };
  const init = (e: NumExpr | BoolExpr | UnitExpr | TextExpr) => (isTextExpr(e) ? text(e) : isUnitExpr(e) ? unit(e) : isNumExpr(e) ? expr(e) : bool(e));
  const parts = (ps: TextPart[]) => { for (const p of ps) { if (p.kind === "number" || p.kind === "char") expr(p.expr); else if (p.kind === "value") text(p.text); } };
  const text = (t: TextExpr) => {
    switch (t.kind) {
      case "textOf": case "textAt": expr(t.index); break;
      case "template": parts(t.parts); break;
      case "textTernary": bool(t.cond); text(t.whenTrue); text(t.whenFalse); break;
      case "textSlice": text(t.of); if (t.start) expr(t.start); if (t.end) expr(t.end); break;
      case "textPad": text(t.of); expr(t.width); text(t.with); break;
      case "textRepeat": text(t.of); expr(t.count); break;
      case "textCall": call(t.call); break;
      default: break;
    }
  };
  const unit = (u: UnitExpr): void => { if (u.kind === "call") call(u.call); else if (u.kind === "unitAt") { expr(u.ptr); expr(u.epd); expr(u.uid); } else if (u.kind === "unitOrderTarget" || u.kind === "unitMoveTarget") unit(u.unit); else if (u.kind === "pick") askValues(u).forEach(expr); };
  const expr = (e: NumExpr) => {
    switch (e.kind) {
      case "unitField": case "unitPart": unit(e.unit); break;
      case "unitDistance": unit(e.from); unit(e.to); break;
      case "element": expr(e.index); break;
      case "unary": case "cast": expr(e.expr); break;
      case "binary": expr(e.left); expr(e.right); break;
      case "ternary": bool(e.cond); expr(e.whenTrue); expr(e.whenFalse); break;
      case "intrinsic": e.args.forEach(expr); break;
      case "randomInt": expr(e.bound); break;
      case "memoryRead": expr(e.address); break;
      case "textLength": text(e.of); break;
      case "textIndexOf": text(e.of); text(e.find); if (e.from) expr(e.from); break;
      case "textCode": text(e.of); expr(e.index); break;
      case "call": call(e.call); break;
      default: break;
    }
  };
  const bool = (b: BoolExpr) => {
    switch (b.kind) {
      case "unitAlive": case "unitFlag": unit(b.unit); break;
      case "unitSame": unit(b.left); unit(b.right); break;
      case "element": expr(b.index); break;
      case "test": expr(b.expr); break;
      case "compare": expr(b.left); expr(b.right); break;
      case "and": case "or": b.items.forEach(bool); break;
      case "not": bool(b.expr); break;
      case "edge": bool(b.cond); break;
      case "ternary": bool(b.cond); bool(b.whenTrue); bool(b.whenFalse); break;
      case "textCompare": text(b.left); text(b.right); break;
      case "textTest": text(b.of); text(b.find); break;
      case "running": expr(b.task); break;
      case "call": call(b.call); break;
      default: break;
    }
  };
  body.forEach(stmt);
  return out;
}
