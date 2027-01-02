/**
 * The program interpreter: runs `program()` bodies from the IR, one player, frame by
 * frame. It is what Simulate shows and what the tests prove programs with; the model is
 * the backend's (`compiler/backend/`, the map of our own), which is what the game runs — and was
 * the Python lowering's (`python/trigscript.py`), which laid the same programs out through eudplib
 * until TrigScript 4's step 17; the gate before it (step 16, `tests/random-scripts.test.ts`) holds
 * the two to the same lines.
 *
 * A program is a coroutine the game resumes every frame. Its body runs until it sleeps or
 * ends: loops run to completion within the frame, only `sleep` gives the frame back
 * (`sleep(frames(n))` is n frames, `seconds` at twenty-four a second), and a program whose
 * body ends stops for good. A map with a program is built with eudTurbo, so the game goes
 * through its trigger list every frame from frame 2; with a world of the caller's on the
 * game's schedule (`Simulation.tick`), the programs run inside its passes, as the build
 * runs them, and the `trigger()` records beside them in the same pass.
 *
 * Numbers keep the one contract: 32 bits, signed unless the variable is a `u32`, wrapping
 * at either end as `x | 0` does; a `u8` / `u16` stops at 0 and at its maximum. The world — death
 * counters the script names, switches, the conditions the interpreter cannot answer,
 * the strings — is a trigger `Simulation`, shared with any `trigger()` records run beside
 * the programs, so an action a program takes is seen by a hand trigger and the other way
 * round.
 *
 * Units are the world's (`world.ts`): the ones the caller supplies (`units`, the map's placed
 * ones in the editor), in the order of the game's unit table, with the map's locations as
 * boxes (`locations`), and the ones `createUnit` makes from then on. A loop over units, a
 * pick and every field and verb work on that table; a unit that is killed or removed is gone
 * from the next line on, and its place is the next unit's. What the simulation does not
 * model is the game itself: nothing walks, nothing fights. The game's tables (`stats()`)
 * hold what the program wrote and otherwise what `table` answers, else 0.
 *
 * With the map's player settings (`players`, `forces`) a program runs once a frame for each
 * of its owners who is in the game, each with its own variables (a `shared` one is
 * everybody's), as the lowering runs it. Without them there is the one player.
 *
 * What the players do is fed in by the caller: `press`, `click`, `type` and `moveMouse` say what
 * the next frame finds. A key, a click and a typed line last that one frame, as they do in the
 * game; the mouse stays where it was put.
 */
import { startCell } from "./numbers";
import { fixedAtan2, fixedDiv, fixedMul, fixedSin, fixedSqrt, fixedText, fixedValue } from "./fixedMath";
import { ActionType, Comparison, ConditionType, SetModifier, SWITCH_COUNT, SwitchAction, SwitchState, type ActionRecord, type ConditionRecord } from "../vendor/triggers";
import { emptyAction } from "../vendor/triggers";
import { ANIMATED_CASTS, CAST_ANIMATION, CASTS, GATHER_ORDERS, GATHER_WORKERS, MINE_EDGE, ORDER_OF_VERB, RECALL_ORDER, STOP_ORDER, TECH_ENERGY, type CastSpell } from "./orders";
import { ATTACK_BY, BUILD_BYTES, ERROR_CODES, FIELD_AMONG, innerDeclarations, rowsOfColumns, isAmong, HEAP_CELLS, HEAP_SMALLEST, MORPH_ORDERS, NO_UNIT_TYPE, STACK_DEPTH, STACK_OVERFLOW_MESSAGE, NO_TEXT, asksForText, wholeText, TEXT_BYTES, TEXT_FIELD_BYTES, CENTRE_TEXT_BYTES, UNIT_FLAGS, eachStart, heapCells, isNumExpr, isUnitExpr, isTextExpr, programDeclarations, stackDepth, variableNamesOf } from "./ir";
import type { ActionVariable, TextExpr, ArrayDecl, At, BoolExpr, Call, EventSource, KnownFilter, NumExpr, Program, ReadSource, Stmt, TableCell, TextPart, UnitAsk, UnitExpr, UnitFilter, UnitNumField, UnitVerb, VarDecl } from "./ir";
import { cellMax, UNIT_DIMENSIONS } from "./tables";
import { inputsOf, keyName, matchChat, parseChatPattern, type ChatPattern, type InputSource, type MouseButton } from "./input";
import { LAST_GROUP, Simulation, unmodelled, type SimulationOptions } from "./simulate";
import { DAMAGE_DEFAULTS, TABLE_FIELDS } from "./tables";
import { cellsInDword } from "./memoryCells";
import { FOG_SHAPES } from "./fogShapes";

/** The tiles across and down the simulator's fog keeps: the largest map's. */
const FOG_SIZE = 256;
import type { SimBounds, SimUnit, SimUnitInit, World } from "./world";

export type { SimBounds, SimUnit, SimUnitInit, SimUnitProperties } from "./world";

export const FRAMES_PER_SECOND = 24;
/** The deaths table: a dword a player, twelve a unit type. A Deaths or a Set Deaths of a player past the groups (26) is of the dword that many after it, which is how `memory()` and `setMemory()` name any. */
const DEATHS_AT = 0x58a364, DEATHS_CELLS = 12 * 228;
const isMemory = (player: number, unitId: number): boolean => player > LAST_GROUP && unitId < 228;
const memoryOf = (player: number, unitId: number): number => (DEATHS_AT + 4 * (12 * unitId + player)) % 2 ** 32;
/** The mark a masked Deaths or Set Deaths carries ('SC'), its mask in its location field. */
const MASKED = 0x4353;

/** What Elapsed Time and the countdown count: a game second is sixteen frames (the slice 2 probe: 21 after 336 frames), not the twenty-four of a second at Fastest. */
export const FRAMES_PER_GAME_SECOND = 16;
const U32 = 0x1_0000_0000;
/** The words for a player or a location out of a value that is none of the game's (`FIELD_AMONG`), and what comes of it. */
const noSuch = (what: "player" | "location", value: number, then: string): string =>
  `The ${what} here is ${(value | 0).toLocaleString("en-US")}, and there is no such ${what} (${what === "player" ? "P1 is 0, P12 is 11, CurrentPlayer is 13" : "locations go from 1 to 255"}): ${then}.`;
/** Frames with no message before a held key counts as let go; the backend's input has the same number (`compiler/backend/input.ts`). */
const HELD_GRACE = 2;

/** The code of the game's texts nearest each player's colour, by slot, when the map does not change them: red, blue, teal, purple, orange, brown, white, yellow. */
const SLOT_COLOR_CODES = [8, 14, 15, 16, 17, 21, 22, 23];

export interface ProgramEvent {
  /** 0-based run of the programs. */
  cycle: number;
  /** The game's frame it happened in (with a world of the caller's on the game's schedule, the first is frame 2). */
  frame: number;
  /** Index of the program in the list. */
  program: number;
  /** The player the program was running as. */
  player: number;
  at: At;
  action: ActionRecord;
  text?: string;
  /** Of a print(): who it is for, as an action's player. (In `action` Player 1's 0 reads as nobody named.) */
  to?: number;
}

/** The actions that take units away. */
const KILLS: ReadonlySet<number> = new Set([ActionType.KillUnit, ActionType.KillUnitAt, ActionType.RemoveUnit, ActionType.RemoveUnitAt]);
/** The most a field of a unit holds: a byte for the timers, the cooldown and the kills, 255 points of energy, a word of resources. */
const UNIT_FIELD_MAX: Partial<Record<UnitNumField, number>> = { hp: 0xff_ffff, shields: 0xff_ffff, energy: 255, kills: 255, cooldown: 255, resources: 0xffff, stim: 255, ensnare: 255, plague: 255, lockdown: 255, maelstrom: 255, irradiate: 255, stasis: 255, buildTime: 0xffff, rank: 255, matrix: 255 };
export interface ProgramSimulationOptions extends Pick<SimulationOptions, "player" | "condition" | "random" | "strings" | "players" | "forces" | "properties"> {
  /** The trigger interpreter holding the world; one is made when absent. */
  world?: Simulation;
  /** A runaway guard: statements one program may run in one frame; default 100 000. */
  maxStepsPerCycle?: number;
  /**
   * What a read finds, for the values the simulation does not hold itself (unit counts, kills,
   * scores, the clocks, the player tables). Undefined falls back to the simulation's own answer:
   * deaths and resources from its world, the simulated player a human, 0 for the rest.
   */
  read?: (read: ReadSource, sim: ProgramSimulation) => number | undefined;
  /** The hit points, shields and energy a type is made with, where `table` has no answer (it is asked `unit.maxHp` and `unit.maxShields` first). */
  unitStats?: SimulationOptions["unitStats"];
  /** A player's name in a printed text; default "Player 1" … */
  playerName?: (player: number) => string;
  /** The code of the game's texts a player's colour is (8 red, 14 blue, …); default the colour of the player's slot when a map does not change it. */
  playerColor?: (player: number) => number;
  /** The units on the map, in the order of the game's unit table. With a `world` of the caller's they are added to it. */
  units?: SimUnitInit[];
  /** The map's locations as boxes, by their 1-based number. A location the simulation does not know holds every unit. */
  locations?: Record<number, SimBounds>;
  /** What a cell of the game's tables holds before the program writes it, in the script's units (points, seconds); default 0. Null: the game has a number there and the caller does not know it, which a read says (`notes`). */
  table?: (cell: TableCell) => number | null | undefined;
  /** Whether a unit type is of a trigger class (230 Men, 231 Buildings, 232 Factories); default by id range. */
  unitClass?: (type: number, cls: number) => boolean;
  /** The cells of the heap the programs' growing arrays share: the map's script setting; default `HEAP_CELLS`. */
  heapCells?: number;
  /** How many calls deep a function that calls itself may go: the map's script setting; default `STACK_DEPTH`. */
  stackDepth?: number;
  /** The unit type a name typed in chat means, the name in lower case: what a `{…:unit}` capture asks. Default: no name is known. */
  unitByName?: (lower: string) => number | undefined;
}

type Flow = "next" | "break" | "continue" | "return";
type Exec = Gen<Flow>;
type Value = number | boolean;
/**
 * A piece of a program's run. What it yields is the frame (`undefined`: a sleep, and the rest of the run waits for the
 * next frame) or a body to be run apart from it (`Apart`), whose outcome is what the `yield` then evaluates to.
 */
type Gen<T> = Generator<Apart | undefined, T, unknown>;
/**
 * The body of a call that may come back into its own function, handed to the run's loop (`ProgramRun.drive`) instead
 * of being run inside the caller: each `yield*` is a frame of JavaScript's own stack, a thousand calls deep would be
 * ten thousand of those, and the browser's stack ends long before the map's does.
 */
interface Apart { run: Exec }

interface Ctx {
  /** Inside an inlined call: where `return` writes. */
  fn?: { result?: VarDecl };
}

class Halt extends Error {}
/** The program stops for good, as the game stops it: its stack ran out. Said as a fault where it happened. */
class Stopped extends Error {}
/** An error of the program's is in flight (`Program.errors` holds it), on its way to the nearest `try`. */
class Thrown extends Error {}

/** A slot of a `start`: the task in it (none: free), its generation, the frame it last ran in, and its own cells. */
interface TaskSlot {
  exec: Exec | null;
  apart: Exec[];
  gen: number;
  ran: number;
  vars: Map<string, Value>;
  units: Map<string, SimUnit | null>;
  texts: Map<string, HeldText>;
  arrays: Map<string, Held>;
  latches: Map<object | number | string, boolean>;
}
/** A `start` statement's tasks: its slots, and the ids of the variables and arrays a slot has a copy of. */
interface TaskPool { start: Extract<Stmt, { kind: "start" }>; vars: string[]; arrays: ArrayDecl[]; slots: TaskSlot[]; said: boolean }

/** One program's run: its variables, its latches, and the coroutine that is its body. */
/** What a recursive function holds, kept for the length of a call that may come back into it. */
interface Frame {
  vars: [string, Value][];
  units: [string, SimUnit | null][];
  /** The texts the function holds: each keeps its block, and the variable holds none for the length of the call. */
  texts: [string, HeldText][];
  arrays: { a: { decl: ArrayDecl; cells: Value[]; room: number }; cells: Value[]; room: number }[];
}

/** A text a variable holds: the characters, and the cells of the block of the heap it owns (0: it owns none — a text of the map's table). */
interface HeldText { s: string; room: number }
/** A text as an expression gives it. `taken`: the block is the value's own — nothing else holds it — so what receives the value keeps the block or gives it back; a variable's is only looked at. */
interface TextValue extends HeldText { taken: boolean }

const UTF8 = new TextEncoder();
/** The bytes a text is in the game, where it is UTF-8. */
const bytesOf = (s: string): number => UTF8.encode(s).length;
/** The cells of the block a made text of that many bytes takes: one that says the block's size, the bytes four to a cell, the text's end. */
export function textRoom(bytes: number): number {
  let room = HEAP_SMALLEST;
  while (room < Math.floor(bytes / 4) + 2) room *= 2;
  return room;
}
/** A text cut to at most `bytes` bytes, never inside a character. */
function cutTo(s: string, bytes: number): string {
  let out = "";
  let used = 0;
  for (const ch of s) {
    const n = bytesOf(ch);
    if (used + n > bytes) break;
    out += ch;
    used += n;
  }
  return out;
}
/** Two texts by the numbers of their characters, as the game compares their bytes (UTF-8 keeps that order): below zero, zero, above. */
function compareTexts(a: string, b: string): number {
  if (a === NO_TEXT || b === NO_TEXT) return Number(a !== NO_TEXT) - Number(b !== NO_TEXT);
  const x = [...a], y = [...b];
  for (let i = 0; i < x.length && i < y.length; i++) { const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!; if (d) return d; }
  return x.length - y.length;
}

/** An array's cells, and the room its block has when it is one that grows. */
interface Held { decl: ArrayDecl; cells: Value[]; room: number }

/** What the runs of one program have in common: the `shared` variables and arrays, one for every player. */
interface Common {
  ids: Set<string>;
  vars: Map<string, Value>;
  unitVars: Map<string, SimUnit | null>;
  textVars: Map<string, HeldText>;
  arrays: Map<string, Held>;
}
const newCommon = (): Common => ({ ids: new Set(), vars: new Map(), unitVars: new Map(), textVars: new Map(), arrays: new Map() });
/** A shared variable's or cell's value as the game starts. */
const startValue = (decl: VarDecl | ArrayDecl, start: number | boolean): Value => { const v = startCell(decl, start); return decl.kind === "boolean" ? v !== 0 : decl.unsigned ? v >>> 0 : v; };

/** A run's variables of one kind: its own, but for the ids that are `shared`, which are the program's. */
class Cells<V> extends Map<string, V> {
  private readonly allIds: ReadonlySet<string>;
  private readonly all: Map<string, V>;
  private readonly ids: ReadonlySet<string>;
  private readonly common: Map<string, V>;
  /** `all`: what every program of the script shares. */
  constructor(allIds: ReadonlySet<string>, all: Map<string, V>, ids: ReadonlySet<string>, common: Map<string, V>) { super(); this.allIds = allIds; this.all = all; this.ids = ids; this.common = common; }
  private of(id: string): Map<string, V> | undefined { return this.allIds.has(id) ? this.all : this.ids.has(id) ? this.common : undefined; }
  override get(id: string): V | undefined { const m = this.of(id); return m ? m.get(id) : super.get(id); }
  override has(id: string): boolean { const m = this.of(id); return m ? m.has(id) : super.has(id); }
  override set(id: string, value: V): this { const m = this.of(id); if (m) m.set(id, value); else super.set(id, value); return this; }
}

class ProgramRun {
  readonly vars: Map<string, Value>;
  /** The variables that hold a unit, or none. */
  readonly unitVars: Map<string, SimUnit | null>;
  /** The variables that hold a text. */
  readonly textVars: Map<string, HeldText>;
  readonly bits = new Map<string, 8 | 16>();
  /** The `u32` variables. */
  readonly unsigned = new Set<string>();
  /** Every latch's state; a task has its own, swapped in while it runs. */
  latches = new Map<object | number | string, boolean>();
  /** The units of on.died() turns: read as they died, though they are gone. */
  readonly asDied = new Set<string>();
  /** The program's arrays: their cells, as a variable's value is kept. */
  readonly arrays: Map<string, Held> = new (class extends Map<string, Held> {
    run!: ProgramRun;
    /** An array that grows inside another is found through the outer one's cells, every time it is asked for. */
    override get(id: string): Held | undefined { const a = super.get(id); return a?.decl.through ? this.run.inner(a.decl, (k) => super.get(k)) : a; }
  })();
  body: Exec | null;
  done = false;
  steps = 0;
  /** Where the statement being run is: for what a condition of the game's in it has to say. */
  private line?: At;
  /** How many calls deep the program is in functions that call themselves: frames on the stack. Nothing is on it between frames. */
  depth = 0;
  /** The bodies being run apart from the one that called them, innermost last (`Apart`). */
  private apart: Exec[] = [];
  /** The number of the task whose turn it is (`taskHandle`); 0 in the program's own turn. */
  private taskNow = 0;
  /** Where the error in flight was thrown: what an uncaught one is said at. */
  private thrownAt: At | undefined;
  /** The `start` statements' tasks, in order of their numbers. */
  private readonly pools: TaskPool[] = [];
  /** Frames the tasks have run, for a slot to tell whether it has had its turn in this one. */
  private taskFrame = 0;
  /** A task was started during this frame's turn of the tasks: they are gone through again, for it to start in this frame too. */
  private again = false;
  readonly sim: ProgramSimulation;
  readonly index: number;
  readonly program: Program;
  /** The player this run is: who Current Player is while it runs. */
  readonly player: number;
  private readonly common: Common;
  private readonly across: Common;
  /** Those of the variables every program shares that this one names. */
  private readonly ofAll = new Set<string>();
  /** The variables the closures count (`VarDecl.held`): read by their own declare, 0 before it. */
  private readonly held: ReadonlySet<string>;
  /** The variables of the functions it calls. */
  private readonly ofFunctions: ReadonlySet<string>;

  constructor(sim: ProgramSimulation, index: number, program: Program, player: number, common: Common = newCommon(), across: Common = newCommon()) {
    this.held = new Set(programDeclarations(program).filter((d) => d.held).map((d) => d.id));
    this.ofFunctions = innerDeclarations(program);
    this.sim = sim;
    this.index = index;
    this.program = program;
    this.player = player;
    this.common = common;
    this.across = across;
    this.vars = new Cells(across.ids, across.vars, common.ids, common.vars);
    this.unitVars = new Cells(across.ids, across.unitVars, common.ids, common.unitVars);
    this.textVars = new Cells(across.ids, across.textVars, common.ids, common.textVars);
    (this.arrays as unknown as { run: ProgramRun }).run = this;
    for (const decl of program.arrays ?? []) {
      // A shared array is the same cells for every player's run; any other is this run's own.
      const cells = decl.across ? across.arrays : common.arrays;
      const held = (decl.shared ? cells.get(decl.id) : undefined) ?? { decl, room: 0, cells: decl.start ? decl.start.map((v) => startValue(decl, v)) : decl.values ? [...decl.values] : decl.dynamic ? [] : new Array<Value>(decl.length).fill(decl.kind === "number" ? 0 : false) };
      if (decl.shared) cells.set(decl.id, held);
      this.arrays.set(decl.id, held);
    }
    // What the runs share is there before the first of them runs, at what it starts as.
    for (const { decl, start } of program.sharedVars ?? []) {
      const of = decl.across ? across : common;
      of.ids.add(decl.id);
      if (decl.bits) this.bits.set(decl.id, decl.bits);
      if (decl.unsigned) this.unsigned.add(decl.id);
      if (!of.vars.has(decl.id)) of.vars.set(decl.id, startValue(decl, start));
      if (decl.across) this.ofAll.add(decl.id);
    }
    this.body = this.run();
    const decls = programDeclarations(this.program);
    const starts: Extract<Stmt, { kind: "start" }>[] = [];
    eachStart([program.body, program.functions ?? []], (st) => starts.push(st));
    starts.sort((a, b) => a.task - b.task);
    for (const start of starts) {
      const slots = Array.from({ length: start.max }, (): TaskSlot => ({ exec: null, apart: [], gen: 0, ran: 0, vars: new Map(), units: new Map(), texts: new Map(), arrays: new Map(), latches: new Map() }));
      this.pools.push({ start, vars: [...new Set(decls.filter((d) => d.task === start.task).map((d) => d.id))], arrays: (program.arrays ?? []).filter((a) => a.task === start.task), slots, said: false });
    }
  }

  private *run(): Exec {
    const flow = yield* this.block(this.program.body, {});
    void flow;
    return "next";
  }

  /** One frame: resume the body until it gives the frame back or ends, then each task that is running. */
  tick(): void {
    this.steps = 0;
    if (!this.done && this.body) {
      try {
        if (this.drive(this.body)) { this.done = true; this.body = null; }
      } catch (err) {
        this.apart.length = 0;
        if (!(err instanceof Stopped)) throw err;
        this.done = true;
        this.body = null;
        this.depth = 0;
      }
    }
    this.runTasks();
  }

  /** The pools in the order they have their turn: those that listen for attacks first, for a hit to be heard before the death it is. */
  private get inTurn(): readonly TaskPool[] {
    const hears = (p: TaskPool) => p.start.listen?.source === "attacked";
    return (this.turnOrder ??= [...this.pools.filter(hears), ...this.pools.filter((p) => !hears(p))]);
  }
  private turnOrder?: readonly TaskPool[];

  /** Whether a task of the program is still running. */
  get tasksRunning(): boolean { return this.pools.some((p) => p.slots.some((s) => s.exec)); }

  /**
   * The tasks' turn, after the program's: each that is running goes on until it gives the frame back or ends, in order of
   * their start's number and then of their slot. A task started meanwhile has its first turn in this frame too.
   */
  private runTasks(): void {
    if (!this.pools.length) return;
    this.taskFrame++;
    do {
      this.again = false;
      for (const pool of this.inTurn) {
        for (const slot of pool.slots) {
          if (!slot.exec || slot.ran === this.taskFrame) continue;
          slot.ran = this.taskFrame;
          this.runSlot(pool, slot);
        }
      }
    } while (this.again);
  }

  /** A task's turn: its cells in place of the slot's, its body driven as the program's is. */
  private runSlot(pool: TaskPool, slot: TaskSlot): void {
    const exec = slot.exec!;
    const outer = this.apart, latches = this.latches;
    this.taskNow = pool.slots.indexOf(slot) | (pool.start.task << 8) | (slot.gen << 16);
    this.swap(pool, slot, true);
    this.apart = slot.apart;
    this.latches = slot.latches;
    try {
      if (this.drive(exec)) { slot.exec = null; slot.apart.length = 0; }
    } catch (err) {
      slot.apart.length = 0;
      if (!(err instanceof Stopped)) throw err;
      slot.exec = null;
      this.depth = 0;
    } finally {
      this.taskNow = 0;
      this.apart = outer;
      this.latches = latches;
      this.swap(pool, slot, false);
    }
  }

  /** A slot's cells into the run's (`into`), or back out of them: between turns nothing of a task is among the run's. */
  private swap(pool: TaskPool, slot: TaskSlot, into: boolean): void {
    const move = <V>(run: Map<string, V>, own: Map<string, V>, id: string) => {
      if (into) { if (own.has(id)) run.set(id, own.get(id)!); else run.delete(id); }
      else { if (run.has(id)) own.set(id, run.get(id)!); else own.delete(id); run.delete(id); }
    };
    for (const id of pool.vars) { move(this.vars, slot.vars, id); move(this.unitVars, slot.units, id); move(this.textVars, slot.texts, id); }
    for (const a of pool.arrays) {
      if (into) this.arrays.set(a.id, slot.arrays.get(a.id) ?? this.newHeld(a));
      else { const held = (this.arrays as Map<string, Held>).get(a.id); if (held) slot.arrays.set(a.id, held); }
    }
  }

  private newHeld(decl: ArrayDecl): Held {
    return { decl, room: 0, cells: decl.values ? [...decl.values] : decl.dynamic ? [] : new Array<Value>(decl.length).fill(decl.kind === "number" ? 0 : false) };
  }

  /** The pool and slot a task's number names, while that task is in it; undefined for a number that is no running task's. */
  private taskOf(handle: number): { pool: TaskPool; slot: TaskSlot } | undefined {
    const pool = this.pools.find((p) => p.start.task === ((handle >>> 8) & 0xff));
    const slot = pool?.slots[handle & 0xff];
    return pool && slot?.exec && slot.gen === handle >>> 16 ? { pool, slot } : undefined;
  }

  /** The run until it gives the frame back (false) or ends (true): the body, and above it each body that was handed over to be run apart. */
  private drive(body: Exec): boolean {
    let send: unknown;
    // An error thrown in a body run apart goes on in the body that called it, at the call.
    let thrown: Thrown | undefined;
    for (;;) {
      const top = this.apart[this.apart.length - 1] ?? body;
      let r: IteratorResult<Apart | undefined, Flow>;
      try {
        r = thrown ? top.throw(thrown) : top.next(send);
      } catch (err) {
        if (!(err instanceof Thrown) || !this.apart.length) throw err;
        this.apart.pop();
        thrown = err;
        continue;
      }
      thrown = undefined;
      send = undefined;
      if (r.done) {
        if (!this.apart.length) return true;
        this.apart.pop();
        send = r.value;
      } else if (r.value === undefined) return false;
      else this.apart.push(r.value.run);
    }
  }

  private step(): void {
    if (++this.steps > this.sim.maxSteps) throw new Halt(`A program ran more than ${this.sim.maxSteps} statements in one frame: is there a loop with no sleep() in it?`);
  }

  /* ── storage ── */

  private read(id: string, at?: At): Value {
    const v = this.vars.get(id);
    if (v === undefined && this.held.has(id)) return 0;
    if (v === undefined) throw new Error(`The variable ${id} was read before it was declared${at ? ` (line ${at.line})` : ""}.`);
    return v;
  }

  /** A number is kept as its type reads the 32 bits: a `u32` 0 and up, a `u8` / `u16` stopped at its top, anything else signed. */
  private store(id: string, value: Value): void {
    if (typeof value === "number") {
      const bits = this.bits.get(id);
      this.vars.set(id, bits ? Math.min(value >>> 0, 2 ** bits - 1) : this.unsigned.has(id) ? value >>> 0 : value | 0);
    } else {
      this.vars.set(id, value);
    }
  }

  /** A value as a cell of its type keeps it: a `u32` from 0 up, a `u8` / `u16` stopped at its top, anything else signed. */
  private kept(value: Value, type: { bits?: 8 | 16; unsigned?: boolean }): Value {
    if (typeof value !== "number") return value;
    return type.bits ? Math.min(value >>> 0, 2 ** type.bits - 1) : type.unsigned ? value >>> 0 : value | 0;
  }

  /**
   * The cell an index names, or undefined past either end — where the game reads 0 and drops a store without a word.
   * Here it is said (`faults`): an index off the end is a mistake in every script that has one, but where the script asks
   * for just that beside it (`asked`, no `what`).
   */
  private *cell(array: string, index: NumExpr, at: At, what: string): Gen<{ cells: Value[]; decl: ArrayDecl; i: number } | undefined> {
    const a = this.arrays.get(array);
    if (!a) throw new Error(`The array ${array} is not one of the program's (line ${at.line}).`);
    const i = yield* this.num(index);
    if (a.decl.slice) {
      // A window on another array: inside its own ends, and inside those of what it is a window on.
      const of = this.arrays.get(a.decl.slice.of);
      if (!of) throw new Error(`The array ${a.decl.slice.of} is not one of the program's (line ${at.line}).`);
      const j = (Number(this.read(a.decl.slice.offset)) | 0) + i;
      const length = a.decl.slice.length !== undefined ? Number(this.read(a.decl.slice.length)) | 0 : a.decl.length;
      if (i >= 0 && i < length && j >= 0 && j < (of.decl.dynamic ? of.cells.length : of.decl.length)) return { decl: a.decl, cells: of.cells, i: j };
      if (what) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `${a.decl.name}[${i}] is past the end of the row (its length is ${length}): ${what}.` });
      return undefined;
    }
    const length = a.decl.dynamic ? a.cells.length : a.decl.length;
    if (i >= 0 && i < length) return { ...a, i };
    // (Whether a Map has a key is what `(has)` is asked for: one it has not got is no mistake.)
    if (what && !a.decl.name.endsWith(" (has)")) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `${a.decl.name.replace(/ \(there\)$/, "")}[${i}] is past the end of the array (its length is ${length}): ${what}.` });
    return undefined;
  }

  /**
   * Room for `cells` in a growing array, as the game finds it (`compiler/backend/heap.ts`): a block twice the size from the
   * heap, the old one given back. False, and said once, when the heap has none left.
   */
  private grow(a: { decl: ArrayDecl; cells: Value[]; room: number }, cells: number, at: At): boolean {
    if (cells <= a.room) return true;
    let room = Math.max(a.room, HEAP_SMALLEST);
    while (room < cells) room *= 2;
    if (!this.sim.heap.take(room)) {
      this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `Out of memory: ${a.decl.name} could not grow to ${cells} cells (the heap the programs' arrays share is ${this.sim.heap.cells} cells; the script's settings set it).` });
      return false;
    }
    if (a.room) this.sim.heap.give(a.room);
    a.room = room;
    return true;
  }

  /**
   * The array a handle in another's cells leads to (`ArrayDecl.through`). The cell holds a number that stands for the
   * block — nothing yet is 0, and the first use makes one, as the game's first push does. A number whose block was given
   * back (the row was popped, and this is a copy of its handle kept somewhere) leads nowhere: in the game that is some
   * other array's cells by now, and here it is said.
   */
  inner(decl: ArrayDecl, plain: (id: string) => Held | undefined, release = false): Held {
    const nothing = (): Held => ({ decl, cells: [], room: 0 });
    const ptrs = plain(decl.through!.ptr);
    const i = Number(this.read(decl.through!.index)) | 0;
    if (!ptrs || i < 0 || i >= ptrs.cells.length) return nothing();
    const ptr = Number(ptrs.cells[i]);
    if (release) {
      const held = this.sim.inner.get(ptr);
      if (held?.room) this.sim.heap.give(held.room);
      this.sim.inner.delete(ptr);
      ptrs.cells[i] = 0;
      return nothing();
    }
    if (!ptr) { const made: Held = { decl, cells: [], room: 0 }; ptrs.cells[i] = ++this.sim.lastInner; this.sim.inner.set(this.sim.lastInner, made); return made; }
    const held = this.sim.inner.get(ptr);
    if (!held) { this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: decl.at, message: `${decl.name} was given back — the row that held it was popped, cut off or declared again — and this is a copy of its handle: in the game it reads whatever has the block now.` }); return nothing(); }
    held.decl = decl;
    return held;
  }

  private declare(decl: VarDecl): void {
    // One cell for every player: what any of them puts in it, all of them read.
    if (decl.shared && this.program.perPlayer) this.common.ids.add(decl.id);
    if (decl.kind === "unit") { this.unitVars.set(decl.id, null); return; }
    // A text declared again keeps what it held until the new one is put in it, which is when its block goes back.
    if (decl.kind === "text") { if (!this.textVars.has(decl.id)) this.textVars.set(decl.id, { s: "", room: 0 }); return; }
    if (decl.bits) this.bits.set(decl.id, decl.bits);
    if (decl.unsigned) this.unsigned.add(decl.id);
    this.vars.set(decl.id, decl.kind === "number" ? 0 : false);
  }

  /* ── units ── */

  /** The unit an expression names; null for none. A unit that has died is still the value — what reads it finds it gone. */
  private *unit(e: UnitExpr): Gen<SimUnit | null> {
    switch (e.kind) {
      case "unitNull": return null;
      case "unitVar": return this.unitVars.get(e.id) ?? null;
      case "pick": {
        const f = yield* this.asked(e, e.at);
        return f && this.sim.pick(e.by, f.filter, f.near, e.mouse, e.within);
      }
      // A kept unit is its place in the table, from 1, and the place's uniqueness byte: a unit made since in that place is another.
      case "unitAt": { const ptr = (yield* this.num(e.ptr)) >>> 0; yield* this.num(e.epd); const uid = (yield* this.num(e.uid)) >>> 0; return ptr >= 1 ? this.sim.game.at(ptr - 1, uid) : null; }
      case "call": { yield* this.call(e.call); return e.call.result ? this.unitVars.get(e.call.result.decl.id) ?? null : null; }
      case "selected": return this.sim.selectedUnit(e.index);
      case "unitOrderTarget": return (yield* this.reading(e.unit))?.orderTarget ?? null;
      case "unitMoveTarget": return (yield* this.reading(e.unit))?.moveTarget ?? null;
    }
  }

  /**
   * What a loop over units or a pick asks by, its values worked out in order; null when one is no player or no location,
   * which matches no unit.
   */
  private *asked(a: UnitAsk, at: At): Gen<{ filter: KnownFilter; near?: number } | null> {
    let none = false;
    const wrong = (what: "player" | "location", value: number) => {
      if (!none) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: noSuch(what, value, "no unit matches") });
      none = true;
    };
    const near = typeof a.near === "object" ? yield* this.amount(a.near) : a.near;
    if (typeof a.near === "object" && (near! < 1 || near! > 255)) wrong("location", near!);
    const filter: KnownFilter = {};
    for (const key of Object.keys(a.filter) as (keyof UnitFilter)[]) {
      const v = a.filter[key], to = key === "place" ? "at" : key;
      if (typeof v !== "object") { filter[to] = v; continue; }
      const n = yield* this.amount(v);
      if (to === "owner" ? n > 11 && n !== 13 : n > 255) wrong(to === "owner" ? "player" : "location", n);
      if (to === "owner" || (n !== 0 && n !== 64)) filter[to] = n;
    }
    return none ? null : { filter, ...(near !== undefined ? { near } : {}) };
  }

  /** The unit, when there is one and it is still on the map. */
  private *living(e: UnitExpr): Gen<SimUnit | null> {
    const u = yield* this.unit(e);
    // The unit a loop or a handler has in hand is read as it is, dead or not, and so is one an attack killed in the frame on.attacked() hears of it.
    if (u && ((e.kind === "unitVar" && this.asDied.has(e.id)) || this.sim.fallen.has(u))) return u;
    return u?.alive ? u : null;
  }

  /** The unit a number is read of: one that was killed still has its own while its record does, as in the game. */
  private *reading(e: UnitExpr): Gen<SimUnit | null> {
    const u = yield* this.unit(e);
    return u && this.sim.game.recorded(u) ? u : yield* this.living(e);
  }

  private *unitDo(e: UnitExpr, verb: UnitVerb, at: At): Gen<void> {
    const u = yield* this.living(e);
    // The amount is computed whether or not there is a unit, as the game computes it.
    const amount = verb.do === "damage" || verb.do === "heal" ? yield* this.amount(verb.amount) : 0;
    const target = verb.do === "gather" || (verb.do === "cast" && "target" in verb) ? yield* this.living(verb.target) : null;
    let point = verb.do === "cast" && "x" in verb ? { x: yield* this.amount(verb.x), y: yield* this.amount(verb.y) } : undefined;
    const who = (verb.do === "damage" || verb.do === "kill") && verb.by !== undefined ? this.sim.slotOf(typeof verb.by === "object" ? yield* this.amount(verb.by) : verb.by) : undefined;
    if (!u?.alive) return;
    // Whose kill it is: a player's own unit is nobody's, as in the game.
    const by = who !== undefined && who < 8 && who !== u.owner ? who : undefined;
    switch (verb.do) {
      case "kill": case "remove": if (by !== undefined) u.hp = 0; this.sim.game.gone(u, verb.do === "kill", by, by !== undefined); this.sim.unitEvent(this, verb.do === "kill" ? ActionType.KillUnit : ActionType.RemoveUnit, u, at); break;
      case "give": { const to = this.sim.slotOf(verb.to); if (to < 12) this.sim.game.setOwner(u, to); break; }
      // (The unit takes up the order and keeps it here: the simulator moves nothing, so it never arrives.)
      case "order": u.orderId = ORDER_OF_VERB[verb.order]; this.sim.unitEvent(this, ActionType.Order, u, at, { location: verb.target, text: verb.order }); break;
      case "locate": this.sim.centre(verb.location, u.x, u.y); break;
      // (The worker takes up the order and keeps it here: the simulator mines nothing.)
      case "gather": {
        if (!target || !GATHER_WORKERS.includes(u.type) || u.burrowed || u.inTransport) break;
        const order = GATHER_ORDERS.find((g) => g.targets.includes(target.type))?.order;
        if (order !== undefined) { u.orderId = order; u.orderTarget = target; u.hasTarget = true; }
        break;
      }
      // (The caster takes up the order and keeps it here: the simulator casts nothing. What it asks is what the map does, compiler/backend/units.ts.)
      case "cast": {
        const spell = CASTS.find((c) => c.tech === verb.tech), aimed = "target" in verb;
        if ("location" in verb) point = this.sim.middle(verb.location);
        if (!spell || !(spell.casters ?? CAST_ANIMATION).includes(u.type) || u.burrowed || u.inTransport) break;
        // (A test says with orderState that the last spell is paid and on its way: the simulator brings no cast that far.)
        if (u.orderId === RECALL_ORDER ? u.orderState >= 1 : u.orderState === 2 && ANIMATED_CASTS.some(([a, b]) => u.orderId >= a && u.orderId <= b)) break;
        if (aimed && (!target?.alive || target.inTransport || (spell.notSelf && target === u))) break;
        if (spell.at === "ground") {
          if (u.mines === undefined) this.sim.note("The simulator does not know how many mines a Vulture has, and takes it to have one: in the game one that has none lays none. Run the tests in the game to see it.", at, u.owner);
          else if (u.mines < 1) break;
        }
        const map = this.sim.mapTiles(), edge = spell.at === "ground" ? MINE_EDGE : 0;
        const within = (v: number, tiles: number) => Math.max(edge, Math.min(v, 32 * tiles - (edge || 1)));
        const to = point ? { x: within(point.x, map.width), y: within(point.y, map.height) } : target!, unit = aimed && spell.at !== "spot" ? target! : undefined;
        // (At this very cast already: left to get on with it.)
        if (u.orderId === spell.order && u.orderState !== 2 && u.orderTarget === unit && (unit || (u.orderTargetX === to.x && u.orderTargetY === to.y))) break;
        // (The energy of a unit nobody gave any is not known here; the game's casters begin with some.)
        const cost = this.sim.castCost(spell, at, u.owner);
        if (u.energyKnown || u.energy > 0) { if (u.energy < cost) break; }
        else if (cost > 0) this.sim.note(`The simulator does not know how much energy this unit has, and takes it to have enough: in the game it casts nothing with less than ${cost}. Run the tests in the game to see it.`, at, u.owner);
        u.orderId = spell.order; u.orderState = 0; u.orderTargetX = to.x; u.orderTargetY = to.y;
        u.orderTarget = unit;
        u.hasTarget = unit !== undefined;
        break;
      }
      case "stop": if (u.burrowed || u.inTransport) break; u.orderId = STOP_ORDER; u.orderState = 0; this.sim.stopped.add(u); break;
      case "damage": case "heal": {
        // In the game's own units, 256 to a point, as the lowering computes it.
        const step = verb.percent ? Math.floor((u.maxHp * 256 * amount) / 100) : amount * 256;
        const had = this.sim.game.points(u), raw = verb.do === "damage" ? Math.max(0, had - step) : Math.min(u.maxHp * 256, had + step);
        // (One it kills still reads its own hit points in the turn that has it in hand, as in the game, unless it is somebody's kill.)
        u.hadHp = raw > 0 || by !== undefined ? undefined : u.hp;
        this.sim.game.setPoints(u, raw);
        this.sim.wrote(u);
        if (u.hp === 0) { this.sim.game.gone(u, true, by, by !== undefined); this.sim.unitEvent(this, ActionType.KillUnit, u, at); }
        break;
      }
    }
  }

  /* ── expressions ── */

  /**
   * A number, the way the game computes it (`compiler/backend/emit.ts`): 32 bits, given here as the
   * signed reading of them (`| 0`). + − × and the bitwise operators are the same bits whichever
   * way they are read; what reads them one way or the other — ÷, %, a shift right, min and max, a
   * comparison — says which in the IR. A divisor of 0 gives 0, as `(a / 0) | 0` does.
   */
  private *num(e: NumExpr): Gen<number> {
    switch (e.kind) {
      case "const": return e.value | 0;
      case "var": return Number(this.read(e.id)) | 0;
      case "element": { const c = yield* this.cell(e.array, e.index, e.at, e.asked ? "" : "it reads 0"); return c ? Number(c.cells[c.i]) | 0 : 0; }
      case "length": return this.arrays.get(e.array)?.cells.length ?? 0;
      case "taskHandle": return this.taskNow;
      case "pop": return Number(this.arrays.get(e.array)?.cells.pop() ?? 0) | 0;
      case "unary": return -(yield* this.num(e.expr)) | 0;
      case "cast": return yield* this.num(e.expr);
      case "binary": {
        const a = yield* this.num(e.left);
        const b = yield* this.num(e.right);
        switch (e.op) {
          case "+": return (a + b) | 0;
          case "-": return (a - b) | 0;
          case "*": return Math.imul(a, b);
          case "/": return b === 0 ? 0 : e.unsigned ? Math.floor((a >>> 0) / (b >>> 0)) | 0 : (a / b) | 0;
          case "%": return b === 0 ? 0 : e.unsigned ? ((a >>> 0) % (b >>> 0)) | 0 : (a % b) | 0;
          case "&": return a & b;
          case "|": return a | b;
          case "^": return a ^ b;
          // A shift by 32 or more (or by a number below zero) leaves nothing but the sign, where JavaScript would shift by the remainder.
          case "<<": return b >>> 0 >= 32 ? 0 : a << b;
          case ">>": return b >>> 0 >= 32 ? (a < 0 ? -1 : 0) : a >> b;
          case ">>>": return b >>> 0 >= 32 ? 0 : (a >>> b) | 0;
        }
        return 0;
      }
      case "read": return this.sim.read(e.read, e.at, this.player) | 0;
      case "unitField": {
        const u = yield* this.reading(e.unit);
        if (u && e.field === "morphingInto" && !MORPH_ORDERS.includes(u.orderId)) return NO_UNIT_TYPE;
        if (u && e.field === "hp" && !u.alive && u.hadHp !== undefined) return u.hadHp;
        return u ? u[e.field] | 0 : e.none ? 255 : 0;
      }
      case "unitDistance": {
        const a = yield* this.reading(e.from), b = yield* this.reading(e.to);
        if (!a || !b) return 0;
        // Each unit's box from its type's dimensions (left, up, right, down), as the game's unit_sprite_bounding_box has it.
        const box = (u: SimUnit) => {
          const side = (key: number) => this.sim.tableRead({ name: "unit.dimensions", base: UNIT_DIMENSIONS, stride: 8, index: u.type, key, width: 2 }) || (this.sim.game.stats(u.type)?.size?.[key / 2] ?? 0);
          return { left: u.x - side(0), top: u.y - side(2), right: u.x + side(4) + 1, bottom: u.y + side(6) + 1 };
        };
        const p = box(a), q = box(b);
        const gap = (from1: number, to1: number, from2: number, to2: number) => (from1 > to2 ? from1 - to2 : from2 > to1 ? from2 - to1 : 0);
        let x = gap(p.left, p.right, q.left, q.right), y = gap(p.top, p.bottom, q.top, q.bottom);
        if (x < y) [x, y] = [y, x];
        // The game's xy_length: the longer side, with a share of the shorter added once they are far enough from a line.
        if (Math.floor(x / 4) < y) x = x - Math.floor(x / 16) + Math.floor((y * 3) / 8) - Math.floor(x / 64) + Math.floor((y * 3) / 256);
        return x | 0;
      }
      case "unitPart": { const u = yield* this.unit(e.unit); return u ? (e.part === "uid" ? u.uid : u.slot + 1) : 0; }
      case "tableRead": return this.sim.tableRead(e.cell, e.at, this.player) | 0;
      case "memoryRead": return this.sim.memoryRead(this.aligned((yield* this.num(e.address)) >>> 0, e.width, e.at), e.width, e.at, this.player) | 0;
      case "input": return this.sim.input(e.input) | 0;
      case "randomInt": {
        const n = (yield* this.num(e.bound)) >>> 0;
        return n === 0 ? 0 : Math.min(n - 1, Math.floor(this.sim.random() * n)) | 0;
      }
      case "ternary": return (yield* this.bool(e.cond)) ? yield* this.num(e.whenTrue) : yield* this.num(e.whenFalse);
      case "intrinsic": {
        const args: number[] = [];
        for (const a of e.args) args.push(yield* this.num(a));
        if (e.name === "abs") return Math.abs(args[0]) | 0;
        if (e.name === "fmul") return fixedMul(args[0], args[1]);
        if (e.name === "fdiv") return fixedDiv(args[0], args[1]);
        if (e.name === "sqrt") return fixedSqrt(args[0], !!e.unsigned);
        if (e.name === "atan2" || e.name === "sin" || e.name === "cos") {
          const table = (this.arrays.get(e.table ?? "")?.cells ?? []).map((c) => Number(c) | 0);
          return e.name === "atan2" ? fixedAtan2(args[0], args[1], table) : fixedSin(args[0], args[1], table, e.name === "cos");
        }
        const seen = e.unsigned ? args.map((a) => a >>> 0) : args;
        return (e.name === "min" ? Math.min(...seen) : Math.max(...seen)) | 0;
      }
      case "call": return Number(yield* this.call(e.call)) | 0;
      case "textLength": { const t = yield* this.whole(e.of); this.used(t); return [...t.s].length; }
      case "textIndexOf": {
        const t = yield* this.whole(e.of);
        const find = yield* this.whole(e.find);
        const from = e.from ? Math.max(0, yield* this.num(e.from)) : 0;
        this.used(t, find);
        const at = t.s.indexOf(find.s, [...t.s].slice(0, from).join("").length);
        return at < 0 ? -1 : [...t.s.slice(0, at)].length;
      }
      case "textCode": { const t = yield* this.whole(e.of); const i = yield* this.num(e.index); this.used(t); return [...t.s][i]?.codePointAt(0) ?? -1; }
    }
  }

  /* ── texts ── */

  /**
   * A text that was just made, as the game keeps it (`compiler/backend/texts.ts`): past `TEXT_BYTES` it is cut, and its
   * bytes go into a block of the heap. When the heap has none, the text is empty — and both are said.
   */
  private made(s: string, at: At, cameTo = bytesOf(s)): TextValue {
    if (bytesOf(s) > TEXT_BYTES) {
      this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `This text came to ${cameTo.toLocaleString("en-US")} bytes, and a text that is made holds ${TEXT_BYTES.toLocaleString("en-US")}: it is cut off there, as it is in the game.` });
      s = cutTo(s, TEXT_BYTES);
    }
    const room = textRoom(bytesOf(s));
    if (!this.sim.heap.take(room)) {
      this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `Out of memory: no room for this text (the heap the programs' arrays and texts share is ${this.sim.heap.cells} cells; the script's settings set it). It is empty instead, as it is in the game.` });
      return { s: "", room: 0, taken: true };
    }
    return { s, room, taken: true };
  }

  /** Values that have been used: a block that was the value's own goes back to the heap. */
  private used(...values: TextValue[]): void {
    for (const v of values) if (v.taken && v.room) this.sim.heap.give(v.room);
  }

  /** A value as something to keep: its own block as it is, a copy of a variable's. */
  private owned(v: TextValue, at: At): HeldText {
    if (v.taken || !v.room) return { s: v.s, room: v.room };
    const copy = this.made(v.s, at);
    return { s: copy.s, room: copy.room };
  }

  private *parts(parts: TextPart[], used: TextValue[]): Gen<string> {
    let out = "";
    for (const p of parts) {
      if (p.kind === "number") out += p.fixed ? fixedText(yield* this.num(p.expr)) : String(p.unsigned ? yield* this.amount(p.expr) : yield* this.num(p.expr));
      // A colour code is a character of the text, as in the game: it counts in the length, and the log shows it.
      else if (p.kind === "char") { const code = (yield* this.num(p.expr)) & 0xff; if (code) out += String.fromCharCode(code); }
      else if (p.kind === "value") { const v = yield* this.whole(p.text); used.push(v); out += v.s; }
      else out += this.sim.partText(p);
    }
    return out;
  }

  /** A text that is shown, measured or put in another: none reads as the empty one. */
  private *whole(e: TextExpr): Gen<TextValue> {
    const v = yield* this.text(e);
    return v.s === NO_TEXT ? { ...v, s: "" } : v;
  }

  private *text(e: TextExpr): Gen<TextValue> {
    // (Where no program asks whether there is one, no text is the empty text: `asksForText`.)
    const none = this.sim.asksForText ? NO_TEXT : "";
    switch (e.kind) {
      case "text": return { s: e.text === NO_TEXT ? none : e.text, room: 0, taken: true };
      case "textVar": { const v = this.textVars.get(e.id); if (!v) throw new Error(`The variable ${e.id} was read before it was declared.`); return { ...v, taken: false }; }
      case "textAt": {
        // The cells hold the number the text is kept under here (where it is, in the game); 0 is a cell never given one.
        const c = yield* this.cell(e.addr, e.index, e.at, e.asked ? "" : "it reads as no text");
        const held = c ? this.cellTexts.get(c.cells[c.i] as number) : undefined;
        return { s: held?.s ?? none, room: held?.room ?? 0, taken: false };
      }
      case "textOf": {
        const a = this.arrays.get(e.array);
        const i = yield* this.num(e.index);
        const found = a?.decl.texts?.[i];
        if (found === undefined && !e.asked) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: e.at, message: `${a?.decl.name ?? e.array}[${i}] is past the end of the list (its length is ${a?.decl.texts?.length ?? 0}): it reads an empty text.` });
        return { s: found === undefined || found === NO_TEXT ? none : found, room: 0, taken: true };
      }
      case "template": {
        const used: TextValue[] = [];
        const s = yield* this.parts(e.parts, used);
        const out = this.made(s, e.at);
        this.used(...used);
        return out;
      }
      case "textTernary": {
        const v = (yield* this.bool(e.cond)) ? yield* this.text(e.whenTrue) : yield* this.text(e.whenFalse);
        return { ...this.owned(v, e.at), taken: true };
      }
      case "textSlice": {
        const of = yield* this.whole(e.of);
        const chars = [...of.s];
        const start = e.start ? Math.min(chars.length, Math.max(0, yield* this.num(e.start))) : 0;
        const end = e.end ? Math.min(chars.length, Math.max(0, yield* this.num(e.end))) : chars.length;
        if (e.one && start >= end) { this.used(of); return { s: none, room: 0, taken: true }; }
        const out = this.made(chars.slice(start, Math.max(start, end)).join(""), e.at);
        this.used(of);
        return out;
      }
      case "textPad": {
        const of = yield* this.whole(e.of);
        const width = yield* this.num(e.width);
        const fill = yield* this.whole(e.with);
        const chars = [...of.s], pad = [...fill.s];
        let padding = "";
        if (pad.length) for (let i = 0; chars.length + i < width; i++) padding += pad[i % pad.length];
        const out = this.made(e.side === "start" ? padding + of.s : of.s + padding, e.at);
        this.used(of, fill);
        return out;
      }
      case "textRepeat": {
        const of = yield* this.whole(e.of);
        const n = yield* this.num(e.count);
        // Past what a text holds there is nothing more to see of it, and JavaScript would run out long before.
        const out = this.made(n >= 1 ? of.s.repeat(Math.min(n, Math.ceil((TEXT_BYTES + 1) / Math.max(1, bytesOf(of.s))))) : "", e.at, Math.max(0, n) * bytesOf(of.s));
        this.used(of);
        return out;
      }
      case "built": return { s: this.sim.buffers.get(e.buffer) ?? "", room: 0, taken: false };
      case "textCall": {
        yield* this.call(e.call);
        const held = e.call.result ? this.textVars.get(e.call.result.decl.id) : undefined;
        if (!held) return { s: "", room: 0, taken: true };
        // Taken out of the call's result, which holds no block from here on.
        const out: TextValue = { ...held, taken: true };
        held.room = 0;
        return out;
      }
    }
  }

  /** A text into a variable: worked out first, then what the variable held goes back. */
  /** The texts kept in cells of arrays, by the number the cells hold for one: what moves a row moves numbers, and the text goes with them. */
  private readonly cellTexts = new Map<number, HeldText>();
  private lastCellText = 0;

  private releaseCellText(key: number): void {
    const old = key ? this.cellTexts.get(key) : undefined;
    if (!old) return;
    if (old.room) this.sim.heap.give(old.room);
    this.cellTexts.delete(key);
  }

  private *putText(id: string, e: TextExpr, at: At): Gen<void> {
    const v = this.owned(yield* this.text(e), at);
    const old = this.textVars.get(id);
    if (old?.room) this.sim.heap.give(old.room);
    this.textVars.set(id, v);
  }

  /** A made text where the game shows at most `most` bytes of one: an action's field, a unit type's name, the centre of the screen. */
  private shown(v: Pick<TextValue, "s" | "room">, at: At, where: string, most = TEXT_FIELD_BYTES): string {
    if (!v.room || bytesOf(v.s) <= most) return v.s;
    this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `This text is ${bytesOf(v.s)} bytes, and ${where} shows ${most} of a text that was made: it is cut off there, as it is in the game.` });
    return cutTo(v.s, most);
  }

  /** A number as the game takes one: the 32 bits from 0 up. What goes to a unit, a table, an action or the map is never below zero by then (the compiler saw to it). */
  private *amount(e: NumExpr): Gen<number> {
    return (yield* this.num(e)) >>> 0;
  }

  private *bool(e: BoolExpr): Gen<boolean> {
    switch (e.kind) {
      case "const": return e.value;
      case "cond": return this.sim.condition(e.record, this.line, this.player);
      case "var": return Boolean(this.read(e.id));
      case "element": { const c = yield* this.cell(e.array, e.index, e.at, e.asked ? "" : "it reads false"); return c ? Boolean(c.cells[c.i]) : false; }
      case "pop": return Boolean(this.arrays.get(e.array)?.cells.pop() ?? false);
      case "test": return (yield* this.num(e.expr)) !== 0;
      case "compare": {
        let a = yield* this.num(e.left);
        let b = yield* this.num(e.right);
        // Each side as its type reads it: a number below zero is smaller than any u32.
        if (e.unsigned === true || e.unsigned === "left") a = a >>> 0;
        if (e.unsigned === true || e.unsigned === "right") b = b >>> 0;
        switch (e.op) {
          case "<": return a < b;
          case "<=": return a <= b;
          case ">": return a > b;
          case ">=": return a >= b;
          case "==": return a === b;
          case "!=": return a !== b;
        }
        return false;
      }
      case "and": { for (const i of e.items) if (!(yield* this.bool(i))) return false; return true; }
      case "or": { for (const i of e.items) if (yield* this.bool(i)) return true; return false; }
      case "not": return !(yield* this.bool(e.expr));
      case "random": return this.sim.random() < 0.5;
      case "unitAlive": return (yield* this.living(e.unit))?.alive === true;
      case "unitSame": { const a = yield* this.unit(e.left); const b = yield* this.unit(e.right); return a !== null && a === b; }
      case "unitFlag": { const u = yield* this.living(e.unit); return u?.alive ? u[e.flag] : false; }
      case "edge": {
        const held = yield* this.bool(e.cond);
        const latch = e.latch ?? e, was = this.latches.get(latch) ?? false;
        if (held) {
          if (was) return false;
          this.latches.set(latch, true);
          return true;
        }
        if (e.edge === "rose") this.latches.set(latch, false);
        return false;
      }
      case "ternary": return (yield* this.bool(e.cond)) ? yield* this.bool(e.whenTrue) : yield* this.bool(e.whenFalse);
      case "running": return !!this.taskOf((yield* this.num(e.task)) >>> 0);
      case "call": return Boolean(yield* this.call(e.call));
      case "textCompare": {
        const a = yield* this.text(e.left);
        const b = yield* this.text(e.right);
        this.used(a, b);
        const d = compareTexts(a.s, b.s);
        return e.op === "==" ? d === 0 : e.op === "!=" ? d !== 0 : e.op === "<" ? d < 0 : e.op === "<=" ? d <= 0 : e.op === ">" ? d > 0 : d >= 0;
      }
      case "textTest": {
        const of = yield* this.whole(e.of);
        const find = yield* this.whole(e.find);
        this.used(of, find);
        return e.test === "startsWith" ? of.s.startsWith(find.s) : e.test === "endsWith" ? of.s.endsWith(find.s) : of.s.includes(find.s);
      }
    }
  }

  private *init(e: NumExpr | BoolExpr, kind: "number" | "boolean"): Gen<Value> {
    return kind === "number" ? yield* this.num(e as NumExpr) : yield* this.bool(e as BoolExpr);
  }

  /** A declaration's, a parameter's or a return's value into its variable, whatever it holds. */
  private *put(decl: { id: string; kind: VarDecl["kind"]; at?: At }, e: NumExpr | BoolExpr | UnitExpr | TextExpr, at?: At): Gen<void> {
    if (decl.kind === "text" || isTextExpr(e)) { yield* this.putText(decl.id, e as TextExpr, at ?? decl.at ?? { file: "", line: 0, column: 0 }); return; }
    if (decl.kind === "unit") this.unitVars.set(decl.id, yield* this.unit(e as UnitExpr));
    else this.store(decl.id, yield* this.init(e as NumExpr | BoolExpr, decl.kind));
  }

  /** A task's body, as its slot runs it: what it returns into is the task's own, and nothing reads it. */
  private *taskBody(c: Call): Exec {
    if (c.result) this.declare(c.result.decl);
    const flow = yield* this.block(c.body, { fn: { result: c.result?.decl } });
    if (flow === "break" || flow === "continue") throw new Error(`${flow} inside a task reached its end (line ${c.at.line}).`);
    return "next";
  }

  private *call(c: Call): Gen<Value> {
    if (c.result) this.declare(c.result.decl);
    const fn = c.fn ? this.program.functions?.find((f) => f.id === c.fn) : undefined;
    if (c.fn && !fn) throw new Error(`The function ${c.fn} is not one of the program's (line ${c.at.line}).`);
    let kept: Frame | undefined;
    if (fn) {
      // A called function: every argument first — one of them may be a call of the same function — then its parameters, then its one body.
      const values: (Value | SimUnit | HeldText | null)[] = [];
      // A text is a copy of its own by the time the parameter takes it: what it was made from may be the parameter itself.
      for (const p of c.params) values.push(p.decl.kind === "unit" ? yield* this.unit(p.init as UnitExpr) : p.decl.kind === "text" ? this.owned(yield* this.text(p.init as TextExpr), c.at) : yield* this.init(p.init as NumExpr | BoolExpr, p.decl.kind));
      if (c.saves) kept = this.keep(c);
      c.params.forEach((p, i) => {
        this.declare(p.decl);
        if (p.decl.kind === "unit") this.unitVars.set(p.decl.id, values[i] as SimUnit | null);
        else if (p.decl.kind === "text") { const old = this.textVars.get(p.decl.id); if (old?.room) this.sim.heap.give(old.room); this.textVars.set(p.decl.id, values[i] as HeldText); }
        else this.store(p.decl.id, values[i] as Value);
      });
    } else {
      for (const p of c.params) {
        this.declare(p.decl);
        yield* this.put(p.decl, p.init);
      }
    }
    const ctx: Ctx = { fn: { result: c.result?.decl } };
    let flow: Flow;
    try {
      flow = kept && fn ? ((yield { run: this.block(fn.body, ctx) }) as Flow) : yield* this.block(fn ? fn.body : c.body, ctx);
    } catch (err) {
      // The error goes on out of the call; what the function holds comes back first, as it does when the function returns.
      if (kept && err instanceof Thrown) this.bringBack(kept);
      throw err;
    }
    if (flow === "break" || flow === "continue") throw new Error(`${flow} inside a function reached its end (line ${c.at.line}).`);
    if (kept) this.bringBack(kept);
    return c.result && c.result.kind !== "unit" && c.result.kind !== "text" ? this.read(c.result.decl.id) : 0;
  }

  /**
   * A call that may come back into the function it is in: what that function holds goes on the stack, as the game
   * keeps it (`compiler/backend/emit.ts`, `Emitter.keep`) — its variables, and the handle of each array declared in it, which is "no block"
   * for the length of the call. Past the depth the map allows the program stops, and says where.
   */
  private keep(c: Call): Frame {
    const saves = c.saves!;
    if (this.depth >= this.sim.stackDepth && this.program.errors) {
      // A RangeError, as JavaScript's: where the call is, before anything of it is kept.
      this.store(this.program.errors.thrown, ERROR_CODES.RangeError);
      const old = this.textVars.get(this.program.errors.message);
      if (old?.room) this.sim.heap.give(old.room);
      this.textVars.set(this.program.errors.message, { s: STACK_OVERFLOW_MESSAGE, room: 0 });
      this.thrownAt = c.at;
      throw new Thrown();
    }
    if (this.depth >= this.sim.stackDepth) {
      this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: c.at, message: `Stack overflow in ${saves.within}: ${this.sim.stackDepth.toLocaleString("en-US")} calls deep, which is as deep as the script's settings allow. The program has stopped, as it does in the game.` });
      throw new Stopped();
    }
    this.depth++;
    const frame: Frame = { vars: [], units: [], texts: [], arrays: [] };
    for (const id of saves.vars) {
      if (this.textVars.has(id)) { frame.texts.push([id, this.textVars.get(id)!]); this.textVars.set(id, { s: "", room: 0 }); }
      else if (this.unitVars.has(id)) frame.units.push([id, this.unitVars.get(id) ?? null]);
      else if (this.vars.has(id)) frame.vars.push([id, this.vars.get(id)!]);
    }
    for (const id of saves.arrays) {
      const a = this.arrays.get(id);
      if (!a) continue;
      frame.arrays.push({ a, cells: a.cells, room: a.room });
      a.cells = [];
      a.room = 0;
    }
    return frame;
  }

  private bringBack(frame: Frame): void {
    for (const [id, v] of frame.vars) this.vars.set(id, v);
    for (const [id, u] of frame.units) this.unitVars.set(id, u);
    // The block the inner run left in a text goes back to the heap before the text is the outer run's again.
    for (const [id, t] of frame.texts) { const left = this.textVars.get(id); if (left?.room) this.sim.heap.give(left.room); this.textVars.set(id, t); }
    for (const k of frame.arrays) {
      // The block the inner run left in the handle goes back to the heap first.
      if (k.a.room) this.sim.heap.give(k.a.room);
      k.a.cells = k.cells;
      k.a.room = k.room;
    }
    this.depth--;
  }

  /* ── statements ── */

  private *block(body: Stmt[], ctx: Ctx): Exec {
    for (const s of body) {
      const flow = yield* this.stmt(s, ctx);
      if (flow !== "next") return flow;
    }
    return "next";
  }

  /** An address as the game takes it: of a dword or a word, the multiple of its width at or below it, which is said. */
  private aligned(address: number, width: 1 | 2 | 4, at: At): number {
    const over = address % width;
    if (over) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `0x${address.toString(16).toUpperCase()} is no multiple of ${width}, and memory.u${8 * width} reads and writes only at those: this is 0x${(address - over).toString(16).toUpperCase()}, as it is in the game.` });
    return address - over;
  }

  private *stmt(s: Stmt, ctx: Ctx): Exec {
    // (What keeps and lets go of instances and closures is not the script's own.)
    if ((s as { label?: string }).label !== "(closures)") this.step();
    this.line = s.at;
    switch (s.kind) {
      case "declare": {
        this.declare(s.decl);
        if (!s.failed) yield* this.put(s.decl, s.init);
        return "next";
      }
      case "assignUnit": this.unitVars.set(s.target, yield* this.unit(s.value)); return "next";
      case "assignText": yield* this.putText(s.target, s.value, s.at); return "next";
      case "storeText": {
        const i = yield* this.num(s.index);
        const v = this.owned(yield* this.text(s.value), s.at);
        const cells = [s.addr, s.block, s.chars].map((id) => this.arrays.get(id));
        if (cells.some((a) => !a || i < 0 || i >= a.cells.length)) {
          this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: s.at, message: `${cells[0]?.decl.name ?? s.addr}[${i}] is past the end of the array (its length is ${cells[0]?.cells.length ?? 0}): nothing is stored.` });
          if (v.room) this.sim.heap.give(v.room);
          return "next";
        }
        const [addr, block, chars] = cells as Held[];
        this.releaseCellText(block.cells[i] as number);
        const key = ++this.lastCellText;
        this.cellTexts.set(key, v);
        addr.cells[i] = key;
        block.cells[i] = v.room ? key : 0;
        chars.cells[i] = [...wholeText(v.s)].length;
        return "next";
      }
      case "releaseText": {
        const c = yield* this.cell(s.block, s.index, s.at, "nothing is given back");
        if (c) { this.releaseCellText(c.cells[c.i] as number); c.cells[c.i] = 0; }
        return "next";
      }
      case "textLoop": {
        this.declare(s.decl);
        // The text as it is when the loop starts: a copy of a variable's, so that assigning the variable inside changes nothing here.
        const over = this.owned(yield* this.text(s.of), s.at);
        let flow: Flow = "next";
        try {
          for (const ch of over.s) {
            const old = this.textVars.get(s.decl.id);
            const turn = this.made(ch, s.at);
            if (old?.room) this.sim.heap.give(old.room);
            this.textVars.set(s.decl.id, { s: turn.s, room: turn.room });
            flow = yield* this.block(s.body, ctx);
            if (flow === "break" || flow === "return") break;
          }
        } catch (err) {
          // An error out of the body: the text the loop holds goes back on its way, as the game gives it back.
          if (err instanceof Thrown && over.room) this.sim.heap.give(over.room);
          throw err;
        }
        if (over.room) this.sim.heap.give(over.room);
        return flow === "return" ? flow : "next";
      }
      case "unitLoop": {
        const f = yield* this.asked(s, s.at);
        if (!f) return "next";
        this.declare(s.decl);
        // The units as they are when the loop starts, in table order; one that dies on the way is passed over. Those of
        // the frame's events pass (`on.created` / `on.died`): the ones that came on, and the ones that died, read as they died.
        const dead = s.source === "died" || s.source === "killed";
        // (One the turn itself kills reads as it was till the turn ends, as in the game, whose loop has the unit in hand.)
        this.asDied.add(s.decl.id);
        if (s.was) this.declare(s.was);
        for (const { u, was } of s.source ? this.sim.eventUnits(s.source, f.filter, s.event) : this.sim.matching(f.filter).map((u) => ({ u, was: 0 }))) {
          if (!dead && !u.alive && s.source !== "attacked") continue;
          this.unitVars.set(s.decl.id, u);
          if (s.was) this.store(s.was.id, was);
          const flow = yield* this.block(s.body, ctx);
          if (flow === "break") break;
          if (flow === "return") return flow;
        }
        return "next";
      }
      case "unitWrite": {
        const u = yield* this.living(s.unit);
        const field = s.field;
        if ((UNIT_FLAGS as readonly string[]).includes(field)) { const on = yield* this.bool(s.value as BoolExpr); if (u?.alive) (u as unknown as Record<string, boolean>)[field] = on; return "next"; }
        const value = yield* this.amount(s.value as NumExpr);
        if (!u?.alive) return "next";
        // (Written down to 0, it dies with the hit points it had, as in the game.)
        if (field === "hp" && value === 0) u.hadHp = u.hp;
        if (field === "energy") u.energyKnown = true;
        (u as unknown as Record<string, number>)[field] = Math.min(value, UNIT_FIELD_MAX[field as UnitNumField] ?? 0xffff_ffff);
        // (Whole points are written, whatever part of one a hit had left.)
        if (u.part && (field === "hp" || field === "shields")) u.part = { ...u.part, ...(field === "hp" ? { under: 0 } : { over: 0 }) };
        // (And a type without shields has none, whatever is written: it reads 0, as in the game.)
        if (field === "shields" && !u.maxShields) u.shields = 0;
        if (field === "hp" || field === "shields") this.sim.wrote(u);
        if (field === "matrix") u.matrixLeft = value > 0 ? 250 * 256 : 0;
        if (field === "hp" && u.hp === 0) { this.sim.game.gone(u, true, undefined, false); this.sim.unitEvent(this, ActionType.KillUnit, u, s.at); }
        return "next";
      }
      case "unitDo": yield* this.unitDo(s.unit, s.verb, s.at); return "next";
      case "tableWrite": {
        if (isTextExpr(s.value)) { const v = yield* this.whole(s.value); this.sim.tableWrite(s.cell, 0, false, this.shown(v, s.at, "a unit type's name")); this.used(v); return "next"; }
        const value = s.boolean ? ((yield* this.bool(s.value as BoolExpr)) ? 1 : 0) : yield* this.amount(s.value as NumExpr);
        this.sim.tableWrite(s.cell, value, s.scaled === true);
        return "next";
      }
      case "memoryWrite": {
        const address = this.aligned((yield* this.num(s.address)) >>> 0, s.width, s.at);
        this.sim.memoryWrite(address, yield* this.num(s.value), s.width, s.own === true);
        return "next";
      }
      case "copyCells": for (const c of s.cells) this.sim.tableCopy(c.from, c.to); return "next";
      case "assign": this.store(s.target, yield* this.num(s.value)); return "next";
      case "declareArray": {
        const a = this.arrays.get(s.array);
        if (!a) throw new Error(`The array ${s.array} is not one of the program's (line ${s.at.line}).`);
        const value = function* (run: ProgramRun, e: NumExpr | BoolExpr): Gen<Value> { return a.decl.kind === "number" ? yield* run.num(e as NumExpr) : yield* run.bool(e as BoolExpr); };
        if (a.decl.through) {
          // Given back through the outer array's cell, which is 0 again; what it is declared with makes a new one.
          this.inner(a.decl, (k) => Map.prototype.get.call(this.arrays, k) as Held | undefined, true);
          const fresh: Value[] = [];
          for (const e of s.init ?? []) fresh.push(this.kept(yield* value(this, e), a.decl));
          if (fresh.length) { const made = this.arrays.get(s.array)!; if (this.grow(made, fresh.length, s.at)) made.cells.push(...fresh); }
          return "next";
        }
        if (a.decl.dynamic) {
          // Declared again, it gives back the block it held and starts over.
          if (a.room) { this.sim.heap.give(a.room); a.room = 0; }
          a.cells.length = 0;
          const fresh: Value[] = [];
          if (s.fill) { const v = this.kept(yield* value(this, s.fill), a.decl); for (let i = 0; i < a.decl.length; i++) fresh.push(v); }
          else for (const e of s.init ?? []) fresh.push(this.kept(yield* value(this, e), a.decl));
          if (fresh.length === 0 || this.grow(a, fresh.length, s.at)) a.cells.push(...fresh);
          return "next";
        }
        if (s.fill) { const v = this.kept(yield* value(this, s.fill), a.decl); a.cells.fill(v); }
        else for (let i = 0; i < a.decl.length; i++) a.cells[i] = this.kept(s.init?.[i] ? yield* value(this, s.init[i]) : a.decl.kind === "number" ? 0 : false, a.decl);
        return "next";
      }
      case "push": {
        const a = this.arrays.get(s.array);
        if (!a) throw new Error(`The array ${s.array} is not one of the program's (line ${s.at.line}).`);
        const v = a.decl.kind === "boolean" ? yield* this.bool(s.value as BoolExpr) : yield* this.num(s.value as NumExpr);
        if (this.grow(a, a.cells.length + 1, s.at)) a.cells.push(this.kept(v, a.decl));
        return "next";
      }
      case "pop": this.arrays.get(s.array)?.cells.pop(); return "next";
      case "setLength": {
        const a = this.arrays.get(s.array);
        const n = yield* this.amount(s.value);
        if (a && n < a.cells.length) a.cells.length = n;
        return "next";
      }
      case "store": {
        const a = this.arrays.get(s.array);
        // (Which cell first, then the value, as JavaScript has it: a call in the value may change the index.)
        const i = yield* this.num(s.index);
        const v = a?.decl.kind === "boolean" ? yield* this.bool(s.value as BoolExpr) : yield* this.num(s.value as NumExpr);
        // xs[xs.length] = v is a push, as it is in JavaScript; farther out than that is past the end.
        if (a?.decl.dynamic) {
          if (i === a.cells.length) { if (this.grow(a, i + 1, s.at)) a.cells.push(this.kept(v, a.decl)); return "next"; }
          if (i >= 0 && i < a.cells.length) a.cells[i] = this.kept(v, a.decl);
          else this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: s.at, message: `${a.decl.name}[${i}] is past the end of the array (its length is ${a.cells.length}): nothing is stored.` });
          return "next";
        }
        const c = yield* this.cell(s.array, { kind: "const", value: i }, s.at, "nothing is stored");
        if (c) c.cells[c.i] = this.kept(v, c.decl);
        return "next";
      }
      case "assignBool": this.store(s.target, yield* this.bool(s.value)); return "next";
      case "if": {
        if (yield* this.bool(s.cond)) return yield* this.block(s.then, ctx);
        return s.else ? yield* this.block(s.else, ctx) : "next";
      }
      case "while": {
        for (;;) {
          if (s.cond && !(yield* this.bool(s.cond))) return "next";
          const flow = yield* this.block(s.body, ctx);
          if (flow === "break") return "next";
          if (flow === "return") return flow;
        }
      }
      case "do": {
        for (;;) {
          const flow = yield* this.block(s.body, ctx);
          if (flow === "break") return "next";
          if (flow === "return") return flow;
          if (!(yield* this.bool(s.cond))) return "next";
        }
      }
      case "for": {
        for (;;) {
          if (s.cond && !(yield* this.bool(s.cond))) return "next";
          const flow = yield* this.block(s.body, ctx);
          if (flow === "break") return "next";
          if (flow === "return") return flow;
          const up = yield* this.block(s.update, ctx);
          if (up === "return") return up;
        }
      }
      case "unrolled": {
        for (const iteration of s.iterations) {
          const flow = yield* this.block(iteration, ctx);
          if (flow === "break") return "next";
          if (flow === "return") return flow;
        }
        return "next";
      }
      case "switch": {
        const v = yield* this.num(s.value);
        let from = s.cases.findIndex((c) => c.value !== null && !Number.isNaN(c.value) && (c.value | 0) === v);
        if (from < 0) from = s.cases.findIndex((c) => c.value === null);
        if (from < 0) return "next";
        for (let i = from; i < s.cases.length; i++) {
          const flow = yield* this.block(s.cases[i].body, ctx);
          if (flow === "break") return "next";
          if (flow !== "next") return flow;
        }
        return "next";
      }
      case "break": return "break";
      case "continue": return "continue";
      case "return": {
        if (s.value && ctx.fn?.result) yield* this.put(ctx.fn.result, s.value, s.at);
        // (Nobody takes it, but what it does is done: `const act: () => void = () => createUnit(…)`.)
        else if (s.value) yield* this.put({ id: "(let go)", kind: isUnitExpr(s.value) ? "unit" : isTextExpr(s.value) ? "text" : isNumExpr(s.value) ? "number" : "boolean" }, s.value, s.at);
        return "return";
      }
      case "sleep": {
        const n = s.cycles ?? Math.max(1, Math.round((s.ms ?? 0) / 1000 * FRAMES_PER_SECOND));
        for (let i = 0; i < n; i++) yield;
        return "next";
      }
      case "parallel": {
        // Each branch a coroutine of its own: started here in order, then once a frame each one still running goes on, in
        // order. A body run apart (a recursive call) inside a branch is handed up to the run's loop and its outcome back.
        const branches = s.branches.map((b) => this.block(b, {}));
        const done = branches.map(() => false);
        for (;;) {
          for (let i = 0; i < branches.length; i++) {
            if (done[i]) continue;
            let send: unknown;
            // An error from a body the branch had run apart goes on inside the branch, which may catch it.
            let thrown: Thrown | undefined;
            for (;;) {
              const r = thrown ? branches[i].throw(thrown) : branches[i].next(send);
              send = undefined;
              thrown = undefined;
              if (r.done) { done[i] = true; break; }
              if (r.value === undefined) break;
              try { send = yield r.value; } catch (err) { if (!(err instanceof Thrown)) throw err; thrown = err; }
            }
            // The first to end wins a race; the others stop where they are.
            if (done[i] && s.mode === "race") return "next";
          }
          if (done.every(Boolean)) return "next";
          yield;
        }
      }
      case "action": {
        const record: ActionRecord = { ...s.record };
        // A unit count is that many units (the game does the action once for each), whatever a byte could hold; from a value
        // that comes to 0 the action is not done, as in the map (`counted` in backend/emit.ts). A 0 in the record itself is the
        // game's: one unit made, or every unit taken.
        let wrong: { of: ActionVariable; value: number } | undefined, nobody = false;
        for (const v of s.variables ?? []) {
          const value = yield* this.amount(v.expr);
          (record as unknown as Record<string, number>)[v.field as string] = value;
          if (v.among && !isAmong(value, v.among)) wrong ??= { of: v, value };
          if (v.field === "modifier" && value === 0) nobody = true;
        }
        if (wrong) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: s.at, message: noSuch(wrong.of.among === FIELD_AMONG.location ? "location" : "player", wrong.value, "the action is not done") });
        if (nobody && !wrong) return "next";
        if (s.text) {
          const v = yield* this.whole(s.text);
          // (A text of written pieces and numbers alone is a string of the map as long as it needs, and shows whole.)
          const whole = s.text.kind === "template" && s.text.parts.every((p) => p.kind === "text" || p.kind === "number" || p.kind === "char");
          if (!wrong) this.sim.act(this, record, s.at, whole ? v.s : this.shown(v, s.at, "this action"));
          this.used(v);
          return "next";
        }
        const made = wrong ? [] : this.sim.act(this, record, s.at);
        if (!wrong && (record.type === ActionType.ModifyHitPoints || record.type === ActionType.ModifyShields)) this.sim.rewrote();
        if (!wrong && KILLS.has(record.type)) this.sim.slew = true;
        if (s.made !== undefined) this.unitVars.set(s.made, made[0] ?? null);
        return "next";
      }
      case "print": {
        const used: TextValue[] = [];
        const text = yield* this.parts(s.parts, used);
        this.used(...used);
        // (The game shows no line for an empty text; at the centre it clears the line there.)
        if (text || s.position === "center") this.sim.print(this, s.position === "center" ? this.shown({ s: text, room: 1 }, s.at, "the line at the centre of the screen", CENTRE_TEXT_BYTES) : text, s.to, s.at);
        return "next";
      }
      case "buildText": {
        const used: TextValue[] = [];
        const more = yield* this.parts(s.parts, used);
        this.used(...used);
        const was = s.reset ? "" : this.sim.buffers.get(s.buffer) ?? "";
        let text = was + more;
        // Past what a buffer holds the text is cut, as it is in the game, and said once a buffer.
        if (bytesOf(text) > BUILD_BYTES) {
          if (bytesOf(was) <= BUILD_BYTES) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: s.at, message: `This text came to more than the ${BUILD_BYTES.toLocaleString("en-US")} bytes a text put together piece by piece holds: it is cut off there, as it is in the game.` });
          text = cutTo(text, BUILD_BYTES);
        }
        this.sim.buffers.set(s.buffer, text);
        return "next";
      }
      case "select": {
        const units: SimUnit[] = [];
        for (const u of s.units) { const got = yield* this.unit(u); if (got?.alive && units.length < 12) units.push(got); }
        this.sim.selectUnits(units, this.sim.slotOf(s.player));
        return "next";
      }
      case "syncSend": {
        this.sim.readAt(s.player);
        let value: number;
        try { value = yield* this.num(s.value); } finally { this.sim.readAt(null); }
        this.sim.syncSend(s.slot, s.player, value);
        return "next";
      }
      case "centerLocation": {
        const x = yield* this.amount(s.x); const y = yield* this.amount(s.y);
        const size = s.size ? { width: yield* this.amount(s.size.width), height: yield* this.amount(s.size.height) } : undefined;
        this.sim.centre(s.location, x, y, size);
        return "next";
      }
      case "start": {
        const pool = this.pools.find((p) => p.start === s);
        if (!pool) throw new Error(`The start of task ${s.task} is not one of the program's (line ${s.at.line}).`);
        // The arguments as they are now, before any parameter is set.
        const values: (Value | SimUnit | HeldText | null)[] = [];
        for (const p of s.call.params) values.push(p.decl.kind === "unit" ? yield* this.unit(p.init as UnitExpr) : p.decl.kind === "text" ? this.owned(yield* this.text(p.init as TextExpr), s.at) : this.kept(yield* this.init(p.init as NumExpr | BoolExpr, p.decl.kind), p.decl));
        const i = pool.slots.findIndex((slot) => !slot.exec);
        if (i < 0) {
          for (const v of values) if (v && typeof v === "object" && "room" in v && v.room) this.sim.heap.give(v.room);
          if (!pool.said && !s.quiet) this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at: s.at, message: `${s.call.name ?? "The task"} did not start: all ${s.max} of this start's tasks are running. start(…, { max: … }) lets more run at once.` });
          pool.said = true;
          if (s.handle) this.store(s.handle, 0);
          return "next";
        }
        const slot = pool.slots[i];
        slot.gen = slot.gen >= 0xffff ? 1 : slot.gen + 1;
        s.call.params.forEach((p, k) => {
          this.declare(p.decl);
          if (p.decl.kind === "unit") slot.units.set(p.decl.id, values[k] as SimUnit | null);
          else if (p.decl.kind === "text") { const old = slot.texts.get(p.decl.id); if (old?.room) this.sim.heap.give(old.room); slot.texts.set(p.decl.id, values[k] as HeldText); }
          else slot.vars.set(p.decl.id, values[k] as Value);
          // (declare() put the parameter among the run's own: it is the slot's.)
          this.vars.delete(p.decl.id);
          this.unitVars.delete(p.decl.id);
          this.textVars.delete(p.decl.id);
        });
        slot.exec = this.taskBody(s.call);
        slot.apart = [];
        slot.ran = 0;
        this.again = true;
        if (s.handle) this.store(s.handle, i | (s.task << 8) | (slot.gen << 16));
        return "next";
      }
      case "cancel": {
        const t = this.taskOf((yield* this.num(s.task)) >>> 0);
        if (t) { t.slot.exec = null; t.slot.apart.length = 0; }
        return "next";
      }
      case "call": { yield* this.call(s.call); return "next"; }
      case "block": return yield* this.block(s.body, ctx);
      case "try": {
        try {
          return yield* this.block(s.body, ctx);
        } catch (err) {
          if (!(err instanceof Thrown)) throw err;
          return yield* this.block(s.catch, ctx);
        }
      }
      case "throw": {
        if (!s.rethrow) this.thrownAt = s.at;
        throw new Thrown();
      }
      case "uncaught": {
        const errors = this.program.errors;
        if (!errors) throw new Error(`An uncaught error, but the program keeps none (line ${s.at.line}).`);
        const code = this.read(errors.thrown) as number;
        const names = this.arrays.get(errors.names);
        const name = names?.decl.texts?.[names.cells[code] as number] || "Error";
        const message = this.textVars.get(errors.message)?.s ?? "";
        const at = this.thrownAt ?? s.at;
        this.sim.faults.push({ cycle: this.sim.cycle, frame: this.sim.frame, program: this.index, at, message: `Uncaught ${name}${message ? `: ${message}` : ""}` });
        // The game says it in red to the player it ran as (`compiler/backend/errors.ts`).
        this.sim.print(this, `\x06TrigScript: uncaught ${name}: ${message}, line ${at.line}.`, 13, s.at);
        this.store(errors.thrown, 0);
        return "next";
      }
      case "remark": return "next";
      // (A map of our own's own statements, which only its backend makes and never hands the simulator.)
      case "textBlock": case "showText": case "watch": throw new Error(`the simulator does not run a ${s.kind}`);
    }
  }

  /** The last of a name among what the program declares, or else among what the functions it calls do: `n` is the program's own, whatever a parameter is called. */
  private called<T>(entries: Iterable<readonly [string, T]>, name: string): T | undefined {
    let own: { v: T } | undefined, theirs: { v: T } | undefined;
    for (const [id, v] of entries) if (id === name || id.startsWith(`${name}#`)) { if (this.ofFunctions.has(id)) theirs = { v }; else own = { v }; }
    return (own ?? theirs)?.v;
  }

  /** The unit a variable holds, by its source name; null for none or a unit that is gone. */
  unitValue(name: string): SimUnit | null {
    const found = this.called<SimUnit | null>([...this.unitVars, ...this.common.unitVars], name);
    return found?.alive ? found : null;
  }

  /** What every program shares, in the order this one uses it: two files may each have a `score`. */
  private shareds(): (readonly [string, Value])[] {
    return [...this.ofAll].map((id) => [id, this.across.vars.get(id)!] as const);
  }

  /** Every number and boolean the program names: what every program shares, then what its runs do, then its own. */
  private everyVar(): (readonly [string, Value])[] {
    return [...this.shareds(), ...this.common.vars, ...this.vars];
  }

  /** A user variable's value by its source name (the last declared with that name). */
  value(name: string): Value | undefined {
    return this.called<Value>(this.everyVar(), name);
  }

  /** A text variable's characters by its source name (the last declared with that name). */
  textValue(name: string): string | undefined {
    const held = this.called([...this.textVars, ...this.common.textVars], name);
    return held && wholeText(held.s);
  }

  /**
   * What the source calls `name`, whatever it is: a number, a boolean, a text, an array's cells, a unit (null for none or
   * one that is gone), a record as an object of its fields, an array of records as a list of them. A number with a fraction
   * is that number, not its cell. Undefined for no such name, and for one not declared yet (`names`).
   */
  lookup(name: string): unknown {
    const fixed = (this.fixed ??= new Set([...programDeclarations(this.program), ...this.program.arrays].filter((d) => d.fixed).map((d) => d.id)));
    const plain = (id: string, v: Value): Value => (fixed.has(id) && typeof v === "number" ? fixedValue(v) : v);
    // (The program's own, a number or a text, before any of a function it calls.)
    const own = (entries: Iterable<readonly [string, unknown]>) => [...entries].some(([id]) => !this.ofFunctions.has(id) && (id === name || id.startsWith(`${name}#`)));
    const value = this.called<Value>(this.everyVar().map(([id, v]) => [id, plain(id, v)] as const), name), text = this.textValue(name);
    if (text !== undefined && (value === undefined || (own([...this.textVars, ...this.common.textVars]) && !own([...this.common.vars, ...this.vars])))) return text;
    const list = this.list(name);
    if (value !== undefined && (list === undefined || own([...this.common.vars, ...this.vars]))) return value;
    if (list !== undefined) { let of = ""; for (const id of this.arrays.keys()) if (id === name || id.startsWith(`${name}#`)) of = id; return list.map((v) => plain(of, v)); }
    for (const id of [...this.unitVars.keys(), ...this.common.unitVars.keys()]) if (id === name || id.startsWith(`${name}#`)) return this.unitValue(name);
    // A record is a variable a field (`pos.x`), a list of records an array a field (`rows.a`).
    const field = (id: string) => (id.startsWith(`${name}.`) ? id.slice(name.length + 1).split("#")[0] : null);
    const record: Record<string, unknown> = {};
    for (const [id, v] of this.everyVar()) { const f = field(id); if (f && !f.includes(" (")) record[f] = plain(id, v); }
    for (const [id, v] of [...this.textVars, ...this.common.textVars]) { const f = field(id); if (f) record[f] = wholeText(v.s); }
    if (Object.keys(record).length) return record;
    // (A text's cell is the number it is kept under, a unit's its place in the world's list and one more: `textAt`, `unitAt`.)
    return rowsOfColumns(name, [...this.arrays].map(([id, a]) => ({ id, cells: a.cells.map((c) => plain(id, c)) })), (key) => wholeText(this.cellTexts.get(key)?.s ?? ""), (ptr, uid) => { const u = ptr >= 1 ? this.sim.game.at(ptr - 1, uid) : null; return u?.alive ? u : null; });
  }

  private fixed?: ReadonlySet<string>;
  /**
   * What `lookup` can be asked for: the names of the program's variables and arrays, declared yet or not, `theirs` those of the
   * functions it calls among them. (A started task's are in its slots, where `lookup` does not go.)
   */
  names(theirs = false): string[] {
    return variableNamesOf([...programDeclarations(this.program), ...this.program.arrays].filter((d) => d.task === undefined && (theirs || !this.ofFunctions.has(d.id))));
  }

  /** An array's cells by its name in the source. */
  list(name: string): Value[] | undefined {
    let found: Value[] | undefined;
    for (const [id, a] of this.arrays) if (id === name || id.startsWith(`${name}#`)) found = a.cells;
    return found;
  }
}

/** The most units of a kind a pass hands on in a frame, as the game's (`backend/units.ts`). */
const EVENT_CAP = 512;
/** Whether a piece of the IR loops over the events pass's units of a source. */
const hears = (x: unknown, source: EventSource): boolean => (Array.isArray(x) ? x.some((y) => hears(y, source))
  : !!x && typeof x === "object" && (((x as { kind?: string }).kind === "unitLoop" && (x as { source?: string }).source === source) || Object.values(x).some((y) => !!y && typeof y === "object" && hears(y, source))));

export class ProgramSimulation {
  readonly world: Simulation;
  readonly runs: ProgramRun[];
  readonly events: ProgramEvent[] = [];
  /** What the game would let pass without a word and is a mistake all the same: an index past the end of an array. */
  /** What a program did that is always a mistake — an index past an array's end, a push the heap had no room for — and the frame it happened in. */
  readonly faults: { at: At; message: string; cycle: number; frame: number; program: number }[] = [];
  /**
   * The heap the programs' growing arrays share, counted as the game counts it: blocks are powers of two, a block given
   * back waits in its size's list for the next array that wants that size, and new ground is taken from the bottom up
   * up to its end. Only the counting is here: the cells are the arrays' own.
   */
  /** The arrays that grow inside others, by the number their handle's cell holds. */
  readonly inner = new Map<number, Held>();
  lastInner = 0;
  /** What each buffer of `buildText` holds: one for the whole game, as in the game. */
  readonly buffers = new Map<string, string>();
  readonly heap = {
    cells: HEAP_CELLS,
    top: 1,
    stack: HEAP_CELLS,
    free: new Map<number, number>(),
    take(room: number): boolean {
      const waiting = this.free.get(room) ?? 0;
      if (waiting > 0) { this.free.set(room, waiting - 1); return true; }
      if (this.top + room > this.stack) return false;
      this.top += room;
      return true;
    },
    give(room: number): void { this.free.set(room, (this.free.get(room) ?? 0) + 1); },
  };
  /** How deep the stack of a function that calls itself goes; it is an array of its own in the built map, so the heap has no part in it. */
  readonly stackDepth: number = STACK_DEPTH;
  readonly maxSteps: number;
  readonly random: () => number;
  private readonly conditionOf?: SimulationOptions["condition"];
  private readonly readOf?: ProgramSimulationOptions["read"];
  private readonly nameOf: (player: number) => string;
  private readonly colorOf: (player: number) => number;
  /** The units, the locations and who the players are: the trigger interpreter's, so both see one game. */
  readonly game: World;
  /** What the programs wrote into the game's tables, as the cell stores it; a name as its text. */
  readonly tables = new Map<string, number | string | null>();
  private readonly tableOf?: ProgramSimulationOptions["table"];
  /** The typed-line patterns of all the programs, in the order the game tries them: the first that matches a line is the one that line is. */
  private readonly chats: ChatPattern[] = [];
  private readonly unitByName: (lower: string) => number | undefined;
  /** What the players did, for the next frame and for the one running: "key:0:F7", "click:0:left", and a typed line as the pattern it matched with its values. */
  private queued: { events: Set<string>; lines: Map<number, { pattern: string; values: number[] }> } = { events: new Set(), lines: new Map() };
  private current = this.queued;
  /** The keys and buttons down on the last frame, and on this one (what keyHeld() finds). */
  private down = new Set<string>();
  private downNow = new Set<string>();
  private readonly lastDown = new Map<string, number>();
  /** Whether a program reads a held key: then a press is worked out from the held keys, as the game does. */
  private heldKeys = false;
  /** Where each player's mouse is, in map pixels. */
  readonly mice = new Map<number, { x: number; y: number }>();
  /** Where each player's screen is on the map, its top left corner in pixels (`local.camera`; B5). */
  readonly cameras = new Map<number, { x: number; y: number }>();
  /** sync() (B5): what arrived this frame, "slot:player" → the value + 1; and what was sent, arriving at the next frame. */
  private readonly synced = new Map<string, number>();
  private sending: [key: string, value: number][] = [];
  cycle = 0;
  /** The world is the caller's, run on the game's schedule: the programs run in its passes, and its frame is the game's. */
  private readonly shared: boolean;
  /** Whether any of the programs asks if there is a text. */
  readonly asksForText: boolean;
  /**
   * The game's frame the programs stand in. A world of the caller's says (a map with a program has a pass every frame
   * from frame 2, and the programs run in it); one of their own has the programs run every frame from frame 1.
   */
  get frame(): number { return this.shared ? this.world.frame : this.cycle + 1; }

  constructor(programs: Program[], options: ProgramSimulationOptions) {
    this.world = options.world ?? new Simulation([], {
      player: options.player ?? (options.players ? undefined : programs[0]?.owner ?? 0), condition: options.condition, random: options.random, strings: options.strings,
      players: options.players, forces: options.forces, units: options.units, locations: options.locations, unitClass: options.unitClass, properties: options.properties,
    });
    this.game = this.world.game;
    // (The triggers beside the programs write and read the same memory: `setMemory()` in a trigger, `memory.u32[…]` here.)
    this.world.memory = {
      read: (player, unit) => this.dwordAt(memoryOf(player, unit)).value,
      write: (player, unit, modifier, amount) => this.changeMemory(player, unit, modifier, amount),
    };
    this.shared = options.world !== undefined;
    this.asksForText = asksForText(programs);
    // A world of the caller's gets the units and locations handed here, as it would have had them handed to itself.
    if (options.world) {
      for (const [n, b] of Object.entries(options.locations ?? {})) this.game.locations.set(Number(n), { ...b });
      for (const u of options.units ?? []) this.game.make(u);
    }
    this.maxSteps = options.maxStepsPerCycle ?? 100_000;
    this.heap.cells = this.heap.stack = heapCells(options.heapCells);
    this.stackDepth = stackDepth(options.stackDepth);
    this.random = options.random ?? Math.random;
    this.conditionOf = options.condition;
    this.readOf = options.read;
    this.nameOf = options.playerName ?? ((p) => `Player ${p + 1}`);
    this.colorOf = options.playerColor ?? ((p) => SLOT_COLOR_CODES[p] ?? SLOT_COLOR_CODES[7]);
    this.tableOf = options.table;
    // A unit is made with what its type has now: what a program wrote into the game's tables, else what the caller says.
    const cellOf = (name: string, type: number): TableCell => { const f = TABLE_FIELDS.unit.find((x) => x.name === name)!; return { name: `unit.${name}`, base: f.base, stride: f.stride, index: type, width: f.width, ...(f.scale ? { scale: f.scale } : {}) }; };
    const given = options.unitStats ?? this.game.stats;
    this.game.stats = (type) => {
      const g = given(type) ?? {};
      return { ...g, hp: this.tableRead(cellOf("maxHp", type)) || g.hp, shields: this.tableRead(cellOf("maxShields", type)) || g.shields };
    };
    this.game.now = () => this.frame;
    this.unitByName = options.unitByName ?? (() => undefined);
    for (const s of inputsOf(programs).sources) if (s.source === "chat" && !this.chats.some((c) => c.pattern === s.pattern)) this.chats.push(parseChatPattern(s.pattern));
    this.heldKeys = inputsOf(programs).sources.some((s) => s.source === "key" && s.held);
    this.current = { events: new Set(), lines: new Map() };
    // A program runs once a frame for each of its owners who is in the game, each run with its own variables; one that
    // is not per player runs as the first of them, and one given no owner as Player 1, in the game or not. Without the map's player settings there is the one player and one run.
    const across = newCommon();
    this.runs = programs.flatMap((p, i) => {
      const common = newCommon();
      const slots = this.ownersOf(p);
      return (p.perPlayer ? slots : slots.slice(0, 1)).map((slot) => new ProgramRun(this, i, p, slot, common, across));
    });
    // (The weapons' program before the rest, as in the map.)
    this.runs.sort((a, b) => Number(!!b.program.first) - Number(!!a.program.first));
  }

  /** The simulated player: the only one without the map's player settings, else the one a key, a click and a log default to. */
  get player(): number { return this.world.player; }
  /** The units there have been, in the order they were made; one that is gone stays, `alive` false. */
  get units(): SimUnit[] { return this.game.units; }
  get locations(): Map<number, SimBounds> { return this.game.locations; }

  /** The slots a program runs for: its owners who are in the game. */
  private ownersOf(p: Program): number[] {
    const players = this.game.players;
    if (players.loose) return [this.world.player];
    // (A program given no owner runs as Player 1 whoever is in the game.)
    if (p.always) return [p.owner];
    const out: number[] = [];
    for (const o of p.owners?.length ? p.owners : [p.owner]) for (const slot of players.of(o, this.world.player)) if (players.slots.includes(slot) && !out.includes(slot)) out.push(slot);
    return out.sort((a, b) => a - b);
  }

  /** Deaths, switches, always and never against the world; anything else the caller's, else false. `at`: the program's line that asks. */
  condition(c: ConditionRecord, at?: At, player = this.player): boolean {
    switch (c.type) {
      case ConditionType.Always: return true;
      case ConditionType.Never: return false;
      case ConditionType.Deaths: {
        const v = this.deathsOf(c, at, player);
        const n = c.amount >>> 0;
        return c.comparison === Comparison.AtLeast ? v >= n : c.comparison === Comparison.AtMost ? v <= n : c.comparison === Comparison.Exactly ? v === n : false;
      }
      case ConditionType.Switch: return c.comparison === SwitchState.Set ? this.world.switches[c.resource] === 1 : this.world.switches[c.resource] === 0;
      default: {
        const held = this.conditionOf?.(c, this.world) ?? this.game.holds(c, this.world.current);
        const why = held === undefined && at ? unmodelled(c.type, "this is false here, and the game has an answer of its own") : undefined;
        // (Once a condition: in a loop's second turn the line is its body's.)
        if (why && !this.asked.has(c)) { this.asked.add(c); this.note(why, at!, player); }
        return held ?? false;
      }
    }
  }

  /** The players a player number means, to the run that is running. */
  slotsOf(player: number): number[] { return this.game.players.of(player, this.world.current); }
  /** The one player a player number means where one is wanted (a mouse, a name, a table's row): the first of a group. */
  slotOf(player: number): number { return this.slotsOf(player)[0] ?? player; }

  /** A player's ore and gas; a group's are its players' together. */
  resourcesOf(player: number): [ore: number, gas: number] { return this.game.resources(this.slotsOf(player)); }

  /** The quantity a comparing condition tests, where the simulation holds it. */
  private quantity(c: ConditionRecord): number | undefined {
    switch (c.type) {
      case ConditionType.Deaths: return this.deathsOf(c);
      case ConditionType.ElapsedTime: return Math.floor((this.shared ? this.world.frame : this.cycle) / FRAMES_PER_GAME_SECOND);
      default: return this.game.quantity(c, this.world.current);
    }
  }

  /** What a read finds: the caller's answer, else the simulation's own, else 0. `at`: where the program reads it. */
  read(r: ReadSource, at?: At, player = this.player): number {
    if (r.source === "player" && r.fact === "self") return this.slotOf(r.player);
    const given = this.readOf?.(r, this);
    if (given !== undefined) return Math.max(0, Math.trunc(given)) % U32;
    if (r.source === "condition") {
      const n = this.quantity(r.record), why = n === undefined && at ? unmodelled(r.record.type, "this reads 0, and the game has a number of its own") : undefined;
      if (why) this.note(why, at!, player);
      return n ?? 0;
    }
    // Without the map's player settings the simulated player is a human and nobody else is there; with them, those in the game are (a computer is not told apart).
    if (r.source === "player" && r.fact === "slot") return this.game.players.slots.includes(this.slotOf(r.player)) ? 2 : 0;
    return 0;
  }

  /* ── what the players do ── */

  /** A key goes down: the next frame finds it. `player` is a slot (default: the simulated player). */
  press(key: string, player = this.player): this { this.queued.events.add(`key:${player}:${keyName(key) ?? key}`); return this; }
  click(button: MouseButton = "left", player = this.player): this { this.queued.events.add(`click:${player}:${button}`); return this; }
  moveMouse(x: number, y: number, player = this.player): this { this.mice.set(player, { x, y }); return this; }
  /** What each player has selected (B5): \`local.selected\`, \`local.selectionCount\`; select() and the tests set it. */
  readonly selections = new Map<number, SimUnit[]>();
  /** A player selects units: what \`local.selected\` reads at their computer, and what select() makes it. */
  selectUnits(units: readonly SimUnit[], player = this.player): this { this.selections.set(player, units.slice(0, 12)); return this; }
  /** As the map at the start of a frame: a unit that is gone leaves the selection, and the ones after it move up. Until then its slot is still taken. */
  private letGo(): void { for (const [player, units] of this.selections) if (units.some((u) => !u.alive)) this.selections.set(player, units.filter((u) => u.alive)); }
  /** The unit in a slot of the selection at the computer a program reads (\`localRead\`'s), if it is still there. */
  selectedUnit(index: number): SimUnit | null {
    const u = this.selections.get(this.sendingFrom ?? this.slotOf(13))?.[index];
    return u?.alive ? u : null;
  }
  /** A player's screen moves: its top left corner to this place on the map, in pixels (what \`local.camera\` reads). */
  moveCamera(x: number, y: number, player = this.player): this { this.cameras.set(player, { x, y }); return this; }

  /**
   * \`local.…\` (B5): what this computer knows. The simulator runs every computer's programs at once, so a program reads
   * the computer of the player it runs for, and a sync()'s value is read at the computer of the player it is sent from
   * (\`sendingFrom\`).
   */
  private sendingFrom: number | null = null;
  private localRead(name: string): number | undefined {
    const at = this.sendingFrom ?? this.slotOf(13);
    const camera = this.cameras.get(at) ?? { x: 0, y: 0 };
    const mouse = this.mice.get(at) ?? camera;
    switch (name) {
      case "local.player": return at;
      case "local.camera.x": return camera.x;
      case "local.camera.y": return camera.y;
      case "local.mouse.x": return mouse.x - camera.x;
      case "local.mouse.y": return mouse.y - camera.y;
      // A click is a button down for the frame it arrives on.
      case "local.mouse.buttons": return (this.current.events.has(`click:${at}:left`) ? 2 : 0) + (this.current.events.has(`click:${at}:right`) ? 8 : 0);
      case "local.card.buttonSet": {
        // The selection's own type when it is one type, as the game's sets are numbered for most units; 244 for several.
        const selected = (this.selections.get(at) ?? []).filter((u) => u.alive);
        if (selected.length === 0) return 0xffff;
        return selected.every((u) => u.type === selected[0].type) ? selected[0].type : 244;
      }
      case "local.screen.width": return 640;
      default: {
        // A selection slot: the unit's place in the table, from 1, as a kept unit's number is here; 0 for none.
        const slot = /^local\.selection\[(\d+)\]$/.exec(name);
        if (!slot) return undefined;
        const u = this.selections.get(at)?.[Number(slot[1])];
        return u ? u.slot + 1 : 0;
      }
    }
  }

  /** While a sync()'s value is worked out: whose computer's local values it reads. */
  readAt(player: number | null): void { this.sendingFrom = player === null ? null : this.slotOf(player); }
  /** sync()'s first half: the slot's arrival cleared everywhere, and the value on its way, arriving at the next frame. */
  syncSend(slot: number, player: number, value: number): void {
    const key = `${slot}:${this.slotOf(player)}`;
    this.synced.delete(key);
    this.sending.push([key, Math.min(Math.max(0, Math.trunc(value)), 1048574) + 1]);
  }
  /** A player sends a line of chat: the next frame finds it, as the first of the programs' patterns it matches — or not at all. */
  type(line: string, player = this.player): this {
    for (const c of this.chats) {
      const values = matchChat(c, line, this.unitByName);
      if (values) { this.queued.lines.set(player, { pattern: c.pattern, values }); break; }
    }
    return this;
  }

  /** What a program's `input` finds this frame. */
  input(i: InputSource): number {
    const p = this.slotOf(i.player);
    switch (i.source) {
      case "key": return (i.held ? this.downNow : this.current.events).has(`key:${p}:${i.key}`) ? 1 : 0;
      case "click": return this.current.events.has(`click:${p}:${i.button}`) ? 1 : 0;
      case "mouse": return this.mice.get(p)?.[i.axis] ?? 0;
      case "sync": return this.synced.get(`${i.slot}:${p}`) ?? 0;
      case "chat": {
        const line = this.current.lines.get(p);
        if (!line || line.pattern !== i.pattern) return 0;
        return i.capture === null ? 1 : line.values[i.capture] ?? 0;
      }
    }
  }

  /* ── units and tables ── */

  /** The living units a filter matches, in the order a program's loop comes to them (the players' lists: `World.listed`). */
  matching(f: KnownFilter): SimUnit[] {
    return this.game.listed(f.owner === undefined ? undefined : this.slotsOf(f.owner), f.type, f.at);
  }

  /** One of the matching units: the first, the nearest to a location's centre by |dx| + |dy| (the first of equals), or one at random. */
  pick(by: "first" | "nearest" | "random", f: KnownFilter, near?: number, mouse?: number, within?: number): SimUnit | null {
    const all = this.matching(f);
    if (all.length === 0) return null;
    if (by === "first") return all[0];
    if (by === "random") return all[Math.min(all.length - 1, Math.floor(this.random() * all.length))];
    const box = near === undefined ? undefined : this.locations.get(near);
    const pointer = mouse === undefined ? undefined : this.mice.get(this.slotOf(mouse)) ?? { x: 0, y: 0 };
    const cx = pointer ? pointer.x : box ? Math.floor((box.left + box.right) / 2) : 0;
    const cy = pointer ? pointer.y : box ? Math.floor((box.top + box.bottom) / 2) : 0;
    let best: SimUnit | null = null;
    let least = within === undefined ? Infinity : within + 1;
    for (const u of all) { const d = Math.abs(u.x - cx) + Math.abs(u.y - cy); if (d < least) { least = d; best = u; } }
    return best;
  }

  /** A location centred on a point, its size kept. */
  centre(location: number, x: number, y: number, size?: { width: number; height: number }): void { this.game.centre(location, x, y, size); }

  private cellKey(c: TableCell): string {
    return `${c.name}:${c.player ? this.slotOf(c.index) : c.index}${c.key !== undefined ? `:${c.base.toString(16)}:${c.key}` : ""}`;
  }

  /** What a program asked that the simulator does not know, once a line: a column of the game's tables nobody has numbers for, the countdown, a score. It read 0, or false. */
  readonly notes: { at: At; frame: number; player: number; message: string }[] = [];
  private unknown(c: TableCell, at: At, player: number): void {
    const [table, field] = c.name.split("."), what = `${table === "upgrade" ? "an" : "a"} ${table === "tech" ? "technology" : table === "unit" ? "unit type" : table}'s ${field}`;
    this.note(`The simulator does not know ${what} before a program writes it: this reads 0, and the game has a number of its own.`, at, player);
  }
  /** The conditions a note was made for. */
  private readonly asked = new Set<ConditionRecord>();
  /** The lines a note of an address was made for: one is enough of a line that goes through a table. */
  private readonly askedMemory = new Set<string>();
  private noteMemory(address: number, at: At, player: number): void {
    const line = `${at.file}:${at.line}`;
    if (this.askedMemory.has(line)) return;
    this.askedMemory.add(line);
    this.note(`The simulator does not know what the game keeps at 0x${address.toString(16).toUpperCase()} before a program writes it: this reads 0. Run the tests in the game to see what is there.`, at, player);
  }
  note(message: string, at: At, player: number): void {
    if (!this.notes.some((n) => n.message === message && n.at.file === at.file && n.at.line === at.line)) this.notes.push({ at, frame: this.frame, player, message });
  }

  /** A cell copied into another as it is: known or not. */
  tableCopy(from: TableCell, to: TableCell): void {
    const stored = this.tables.get(this.cellKey(from));
    if (stored === null || (stored === undefined && this.tableOf?.(from) === null)) this.tables.set(this.cellKey(to), null);
    else this.tableWrite(to, this.tableRead(from), false);
  }

  /** A cell of the game's tables, in the script's units: what a program wrote, else the caller's answer, else 0. `at`: the program's read of it. */
  tableRead(c: TableCell, at?: At, player = this.player): number {
    // The game's own count of frames, which a program can read and never write (memory.ts).
    if (c.name === "memory.game.frame") return (this.frame + this.frameShift) >>> 0;
    const own = c.name.startsWith("local.") ? this.ownRead(c.name) : undefined;
    if (own !== undefined) return own;
    // The vision countdown, run down by the frames (visionStep) as much as written by the programs.
    if (c.name === "memory.vision.countdown") return this.countdown;
    const local = c.name.startsWith("local.") ? this.localRead(c.name) : undefined;
    if (local !== undefined) return local;
    // A location's edge (bounds()): the location as the simulator holds it, which centerLocation() moves too.
    if (c.name.startsWith("location.")) return this.locations.get(c.index + 1)?.[c.name.slice("location.".length) as keyof SimBounds] ?? 0;
    const stored = this.tables.get(this.cellKey(c));
    if (typeof stored === "number") return Math.floor(stored / (c.scale ?? 1));
    // (The damage table is the game's own whatever the map; its cells are 256ths, and the numbers here percent.)
    const start = stored === null ? null : this.tableOf?.(c);
    if (start === null && at) this.unknown(c, at, player);
    const given = start ?? (c.name.startsWith("damage.") ? DAMAGE_DEFAULTS[c.index]?.[(c.base - 0x515b88) / 4] * 2.56 : undefined);
    return given === undefined ? 0 : Math.max(0, Math.trunc(given));
  }

  /**
   * The fog of war, as far as the simulator draws it: each player's tiles, 0 never seen, 1 seen before, 2 seen now. A
   * unit lights the tiles of its sight when it is made — a unit whose type's sight a program set (\`stats(t).sight\`),
   * with the shape a flying unit of that sight has in the game (FOG_SHAPES), which is what the fog library draws with —
   * and the vision countdown (\`memory.vision.countdown\`) run down to 0 at the start of a frame puts every tile seen
   * now back to seen before and has the units there light theirs again, as the game's frame step does.
   */
  private readonly vision = new Map<number, Uint8Array>();
  private countdown = 0;
  private visionOf(player: number): Uint8Array {
    let v = this.vision.get(player);
    if (!v) { v = new Uint8Array(FOG_SIZE * FOG_SIZE); this.vision.set(player, v); }
    return v;
  }
  private reveal(u: SimUnit): void {
    const sight = this.tables.get(`unit.sight:${u.type}`);
    if (typeof sight !== "number" || sight < 1 || u.owner > 7) return;
    const shape = FOG_SHAPES[Math.min(sight, FOG_SHAPES.length) - 1];
    const cy = shape.findIndex((r) => r.includes("@")), cx = shape[cy].indexOf("@");
    const tx = Math.floor(u.x / 32), ty = Math.floor(u.y / 32), v = this.visionOf(u.owner);
    shape.forEach((row, dy) => { for (let dx = 0; dx < row.length; dx++) if (row[dx] !== ".") { const x = tx + dx - cx, y = ty + dy - cy; if (x >= 0 && y >= 0 && x < FOG_SIZE && y < FOG_SIZE) v[y * FOG_SIZE + x] = 2; } });
  }
  /** At the start of a frame: the countdown, and the wipe when it runs out. */
  private visionStep(): void {
    if (this.countdown <= 0) return;
    if (--this.countdown > 0) return;
    this.countdown = 100;
    for (const v of this.vision.values()) for (let i = 0; i < v.length; i++) if (v[i] === 2) v[i] = 1;
    for (const u of this.world.game.units) if (u.alive) this.reveal(u);
  }
  /** The units told to stop: the order is theirs at once, and what the one before was aimed at is let go of as the game comes to it, the next frame here. */
  readonly stopped = new Set<SimUnit>();
  private stoppedStep(): void {
    for (const u of this.stopped) if (u.orderId === STOP_ORDER) { u.orderTarget = undefined; u.hasTarget = false; }
    this.stopped.clear();
  }
  /** The middle of a location where it is now, as `cast()` takes it: half of what its two sides come to, in 32 bits. */
  middle(location: number): { x: number; y: number } {
    const b = this.locations.get(location) ?? { left: 0, top: 0, right: 0, bottom: 0 };
    return { x: (b.left + b.right) >> 1, y: (b.top + b.bottom) >> 1 };
  }
  /** The energy a spell takes: what a program wrote to `stats(tech).energy`, else what the map begins with, else the game's own. */
  castCost(spell: CastSpell, at: At, player: number): number {
    const cell: TableCell = { name: "tech.energy", base: TECH_ENERGY, stride: 2, index: spell.tech, width: 2 }, known = this.storedIn(cell);
    if (known !== undefined) return known;
    if (this.tables.get(this.cellKey(cell)) === null || this.tableOf?.(cell) === null) this.note(`The simulator does not know how much energy this takes on the map, and goes by StarCraft's own ${spell.energy}.`, at, player);
    return spell.energy;
  }
  /** The map's size in tiles: what `memory.map.width` and `memory.map.height` read, else 128 by 128. */
  mapTiles(): { width: number; height: number } {
    return {
      width: this.tableOf?.({ name: "memory.map.width", base: 0x57f1d4, stride: 0, index: 0, width: 2 }) || 128,
      height: this.tableOf?.({ name: "memory.map.height", base: 0x57f1d6, stride: 0, index: 0, width: 2 }) || 128,
    };
  }

  /**
   * Center View: the player's 640 × 480 screen (Classic graphics) centered on the location, snapped down to 8 pixels and
   * kept on the map. The mouse stays where it is on the screen.
   */
  private centerCamera(player: number, location: number): void {
    const { x, y } = this.game.centreOf(location);
    const map = this.mapTiles();
    const kept = (value: number, most: number) => Math.max(0, Math.min(value, most)) & ~7;
    // Played in Classic graphics: Center View stops the screen 648 pixels short of the map's right edge and 488 short of its bottom.
    const now = { x: kept(x - 320, map.width * 32 - 648), y: kept(y - 240, map.height * 32 - 488) };
    const was = this.cameras.get(player) ?? { x: 0, y: 0 };
    const mouse = this.mice.get(player);
    if (mouse) this.mice.set(player, { x: mouse.x + now.x - was.x, y: mouse.y + now.y - was.y });
    this.cameras.set(player, now);
  }

  /** What a player sees of the fog, as GameSim.fog gives it from the game: "#" now, "+" before, "." never. */
  fog(player: number, area?: { x: number; y: number; width: number; height: number }): string[] {
    const map = this.mapTiles();
    const { x = 0, y = 0, width = map.width, height = map.height } = area ?? {};
    const v = this.visionOf(player), rows: string[] = [];
    for (let ty = y; ty < Math.min(y + height, FOG_SIZE); ty++) {
      let row = "";
      for (let tx = x; tx < Math.min(x + width, FOG_SIZE); tx++) row += ".+#"[v[ty * FOG_SIZE + tx]];
      rows.push(row);
    }
    return rows;
  }

  /** `scaled`: the value is already what the cell stores. A cell holds what its width allows and no more. */
  tableWrite(c: TableCell, value: number, scaled: boolean, text?: string, own = false): void {
    if (c.name === "memory.vision.countdown") this.countdown = value;
    if (c.name === "memory.game.frame") { this.frameShift = value - this.frame; return; }
    if (c.name.startsWith("local.")) { this.ownWrite(c.name, value, own); return; }
    if (c.name.startsWith("location.")) {
      const n = c.index + 1, b = this.locations.get(n) ?? { left: 0, top: 0, right: 0, bottom: 0 };
      this.locations.set(n, { ...b, [c.name.slice("location.".length)]: Math.min(value, cellMax(4)) });
      return;
    }
    if (text !== undefined) { this.tables.set(this.cellKey(c), text); return; }
    const raw = scaled ? value : value * (c.scale ?? 1);
    this.tables.set(this.cellKey(c), Math.min(raw, cellMax(c.width)));
    // The game asks the type's table for a unit's most, so the units on the map have the new one at once.
    if (c.name === "unit.maxHp" || c.name === "unit.maxShields") {
      const most = this.tableRead(c);
      for (const u of this.game.units) if (u.alive && u.type === c.index) { if (c.name === "unit.maxHp") u.maxHp = Math.max(1, most); else u.maxShields = this.game.shieldsOf(u.type); }
    }
  }

  /** The game's memory where a program wrote it and no cell the simulator knows by another name holds all of it: the dwords, by address. */
  private readonly written = new Map<number, { value: number; known: number }>();
  /** How far a program moved the game's count of frames, and what it wrote over what this computer has of its own: of the mouse, for the frame, since the game writes it again. */
  private frameShift = 0;
  private readonly ownWritten = new Map<string, { value: number; frame: number; selected: readonly SimUnit[] | undefined }>();
  /** `own`: written under a test of a Local value or from one, so at the writing program's computer only; else every computer runs the write. */
  private ownWrite(name: string, value: number, own: boolean): void {
    for (const at of own ? [this.slotOf(13)] : Array.from({ length: 12 }, (_, i) => i)) this.ownWritten.set(`${at}:${name}`, { value, frame: this.frame, selected: this.selections.get(at) });
  }
  /** What was written, until the game writes it again: the mouse every frame, the command card when the selection changes. */
  private ownRead(name: string): number | undefined {
    const at = this.sendingFrom ?? this.slotOf(13), w = this.ownWritten.get(`${at}:${name}`);
    if (!w || (name.startsWith("local.mouse.") && w.frame !== this.frame) || (name.startsWith("local.card.") && w.selected !== this.selections.get(at))) return undefined;
    return w.value;
  }
  /** A dword of the game's memory as far as the simulator knows it, and which of its bits those are: the deaths, the tables as `stats()` has them, the locations, what a program wrote there. */
  private dwordAt(address: number): { value: number; known: number } {
    const death = (address - DEATHS_AT) / 4;
    if (death >= 0 && death < DEATHS_CELLS) return { value: this.world.death(death % 12, Math.floor(death / 12)), known: 0xffffffff };
    const held = this.written.get(address);
    let value = held?.value ?? 0, known = held?.known ?? 0;
    for (const { cell, shift, mask } of cellsInDword(address)) {
      const n = this.storedIn(cell);
      if (n === undefined) continue;
      value = ((value & ~mask) | ((n * 2 ** shift) & mask)) >>> 0;
      known = (known | mask) >>> 0;
    }
    return { value: value >>> 0, known };
  }
  /** What a cell of the tables holds, as the game stores it (not in the script's units); undefined when nobody said. */
  private storedIn(c: TableCell): number | undefined {
    if (c.name.startsWith("local.") || c.name.startsWith("location.") || c.name === "memory.game.frame" || c.name === "memory.vision.countdown") return this.tableRead(c);
    const stored = this.tables.get(this.cellKey(c));
    if (typeof stored === "number") return stored;
    const start = stored === null ? undefined : this.tableOf?.(c);
    if (typeof start === "number") return Math.max(0, Math.round(start * (c.scale ?? 1)));
    return c.name.startsWith("damage.") ? this.tableRead(c) : undefined;
  }
  private writeDword(address: number, value: number, mask: number, own = false): void {
    const now = this.dwordAt(address).value, next = ((now & ~mask) | (value & mask)) >>> 0;
    const death = (address - DEATHS_AT) / 4;
    if (death >= 0 && death < DEATHS_CELLS) { this.world.setDeath(death % 12, Math.floor(death / 12), next); return; }
    const cells = cellsInDword(address);
    // (Remastered takes no write of the camera, and the line was warned of.)
    if (cells.some((x) => x.cell.name.startsWith("local.camera.") || x.cell.name.startsWith("local.screen."))) return;
    this.written.set(address, { value: next, known: ((this.written.get(address)?.known ?? 0) | mask) >>> 0 });
    for (const x of cells) if (x.mask & mask) this.tableWrite(x.cell, ((next & x.mask) >>> 0) / 2 ** x.shift, true, undefined, own);
  }
  /** `memory.u32[address]`: an address that is a multiple of the width. */
  memoryRead(address: number, width: 1 | 2 | 4, at?: At, player = this.player): number {
    const low = address & 3, d = this.dwordAt((address - low) >>> 0), mask = width === 4 ? 0xffffffff : ((2 ** (8 * width) - 1) * 2 ** (8 * low)) >>> 0;
    if (at && (d.known & mask) >>> 0 !== mask) this.noteMemory(address, at, player);
    return ((d.value & mask) >>> 0) / 2 ** (8 * low);
  }
  memoryWrite(address: number, value: number, width: 1 | 2 | 4, own = false): void {
    const low = address & 3, mask = width === 4 ? 0xffffffff : ((2 ** (8 * width) - 1) * 2 ** (8 * low)) >>> 0;
    this.writeDword((address - low) >>> 0, ((value >>> 0) * 2 ** (8 * low)) % 2 ** 32, mask, own);
  }
  /** A Set Deaths of a player past the groups: the dword it names set, added to or subtracted from (which stops at 0), or its bits of a mask. */
  private changeMemory(player: number, unitId: number, modifier: number, amount: number, mask = 0xffffffff): void {
    const address = memoryOf(player, unitId), now = (this.dwordAt(address).value & mask) >>> 0, by = amount >>> 0;
    this.writeDword(address, modifier === SetModifier.SetTo ? by : modifier === SetModifier.Add ? now + by : Math.max(0, now - by), mask);
  }
  /** What a Deaths condition asks: a player's deaths, or (`memory()`, a player past the groups) the dword it names. */
  private deathsOf(c: ConditionRecord, at?: At, player = this.player): number {
    if (!isMemory(c.player, c.unitId)) return this.world.death(c.player, c.unitId);
    const address = memoryOf(c.player, c.unitId), mask = c.mask === MASKED ? c.location >>> 0 : 0xffffffff, d = this.dwordAt(address);
    if (at && (d.known & mask) >>> 0 !== mask) this.noteMemory(address, at, player);
    return (d.value & mask) >>> 0;
  }

  /** What a program did to a unit, for the log: the game's nearest action, with the unit in words. */
  unitEvent(run: ProgramRun, type: number, u: SimUnit, at: At, extra: { location?: number; text?: string } = {}): void {
    const what = `unit ${u.slot} (type ${u.type}, P${u.owner + 1})`;
    this.events.push({ cycle: this.cycle, frame: this.frame, program: run.index, player: run.player, at, action: { ...emptyAction(), type, player: u.owner, unitId: u.type, ...(extra.location ? { location: extra.location } : {}) }, text: extra.text ? `${extra.text}: ${what}` : what });
  }

  partText(p: Exclude<TextPart, { kind: "number" | "value" | "char" }>): string {
    // A player's colour is the code of the game's texts nearest it: one character, as the game puts it there.
    return p.kind === "text" ? p.text : p.kind === "name" ? this.nameOf(this.slotOf(p.player)) : p.kind === "color" ? String.fromCharCode(this.colorOf(this.slotOf(p.player))) : "";
  }

  /** A printed text: an event like a Display Text action's, the text already filled in. */
  print(run: ProgramRun, text: string, to: number, at: At): void {
    this.events.push({ cycle: this.cycle, frame: this.frame, program: run.index, player: run.player, at, action: { ...emptyAction(), type: ActionType.DisplayText, player: to }, text, to });
  }

  /** An action a program takes: the world's own kinds are applied, the rest logged. */
  /** An action done; the units a Create Unit made. */
  act(run: ProgramRun, a: ActionRecord, at: At, programText?: string): SimUnit[] {
    if (a.type === ActionType.CenterView) this.centerCamera(run.player, a.location);
    switch (a.type) {
      case ActionType.SetDeaths:
        if (isMemory(a.player, a.unitId)) { this.changeMemory(a.player, a.unitId, a.modifier, a.target, a.mask === MASKED ? a.location >>> 0 : undefined); return []; }
        this.world.changeDeath(a.player, a.unitId, a.modifier, a.target);
        return [];
      case ActionType.SetSwitch: {
        const i = a.target;
        if (i < 0 || i >= SWITCH_COUNT) return [];
        switch (a.modifier) {
          case SwitchAction.Set: this.world.switches[i] = 1; break;
          case SwitchAction.Clear: this.world.switches[i] = 0; break;
          case SwitchAction.Toggle: this.world.switches[i] ^= 1; break;
          case SwitchAction.Randomize: this.world.switches[i] = this.random() < 0.5 ? 0 : 1; break;
        }
        return [];
      }
      case ActionType.Comment: case ActionType.PreserveTrigger: return [];
      default: {
        // What is done to units is done, and said like everything else.
        const made: SimUnit[] = [];
        this.game.act(a, run.player, made);
        for (const u of made) this.reveal(u);
        const ev: ProgramEvent = { cycle: this.cycle, frame: this.frame, program: run.index, player: run.player, at, action: a };
        const text = programText ?? this.world.text(a.text);
        if (text !== undefined) ev.text = text;
        this.events.push(ev);
        return made;
      }
    }
  }

  /**
   * The frame's events pass (on.created / on.died), as the game's lowering has it: a unit is seen the first time a pass
   * finds it on the map, and its death is found by the first pass after it, once. A unit made and gone between two
   * passes is neither. Each list is the latest first, as the game's lists keep them.
   */
  private eventsFrom = 0;
  /** Each unit seen on the map, with its order and type as the pass before found them (on.order / on.morphed), and what it had to lose (on.attacked). */
  private readonly seen = new Map<SimUnit, { order: number; type: number; life: number }>();
  private events_: Record<EventSource, { u: SimUnit; was: number }[]> = { created: [], died: [], killed: [], ordered: [], morphed: [], attacked: [] };
  /** The units an attack killed that this frame's pass hands to on.attacked(): read as they died in it. */
  readonly fallen = new Set<SimUnit>();
  /** Whether a program of the script listens to on.attacked(). */
  private hearsAttacks?: boolean;
  /** A program wrote a unit's hit points or shields: what the pass finds it has lost starts from there. */
  wrote(u: SimUnit): void { const last = this.seen.get(u); if (last) last.life = this.game.life(u); }
  /** The same after a modifyHitPoints() or a modifyShields() of a program's. */
  rewrote(): void { for (const [u, last] of this.seen) if (u.alive) last.life = this.game.life(u); }
  /** A program killed or removed units by an action since the last pass: of one that is gone with a point or more no hit is heard. */
  slew = false;
  private eventsPass(): void {
    const out: Record<EventSource, { u: SimUnit; was: number }[]> = { created: [], died: [], killed: [], ordered: [], morphed: [], attacked: [] };
    const attacks = (this.hearsAttacks ??= this.runs.some((r) => hears(r.program, "attacked")));
    this.fallen.clear();
    // Latest first, as the game's lists keep them: what was seen before this pass, then what came on since.
    for (const [u, last] of [...this.seen].reverse()) {
      if (attacks) {
        // (With the list full a unit attacked waits as it is for the next frame's pass, its death with it.)
        if (u.hurtBy !== undefined && out.attacked.length >= EVENT_CAP) continue;
        // (Another type has another type's numbers: no loss.)
        const life = this.game.life(u), lost = u.type === last.type ? last.life - life : 0;
        if (u.hurtBy !== undefined && lost > 0 && (u.alive || u.hp < 1 || !this.slew)) {
          out.attacked.push({ u, was: Math.ceil(lost / 256) + u.hurtBy * ATTACK_BY });
          if (!u.alive) this.fallen.add(u);
        }
        last.life = life;
        u.hurtBy = undefined;
      }
      if (!u.alive) {
        out.died.push({ u, was: 0 });
        if (u.killedBy !== undefined) out.killed.push({ u, was: u.killedBy });
        this.seen.delete(u);
        continue;
      }
      if (u.orderId !== last.order) { out.ordered.push({ u, was: last.order }); last.order = u.orderId; }
      if (u.type !== last.type) { out.morphed.push({ u, was: last.type }); last.type = u.type; }
    }
    const all = this.game.units;
    for (; this.eventsFrom < all.length; this.eventsFrom++) { const u = all[this.eventsFrom]; if (u.alive) { out.created.push({ u, was: 0 }); u.hurtBy = undefined; this.seen.set(u, { order: u.orderId, type: u.type, life: this.game.life(u) }); } }
    // (Those that came on in one frame in the order they did, as the game goes over places nothing was in before.)
    this.slew = false;
    this.events_ = out;
  }

  /**
   * What this frame's events pass found that a filter matches, each with what the unit was (the killer, the order it had,
   * the type it was, what it lost and who hit it): the units that came on, took up an order or turned into another type
   * and are still here, or the ones that died, as they died, and the ones hit, dead of it or not.
   */
  eventUnits(source: EventSource, f: KnownFilter, event: { order?: number; by?: number } = {}): { u: SimUnit; was: number }[] {
    const owners = f.owner === undefined ? undefined : this.slotsOf(f.owner);
    const by = event.by === undefined ? undefined : this.slotsOf(event.by);
    const dead = source === "died" || source === "killed" || source === "attacked";
    return this.events_[source].filter(({ u, was }) => (dead || u.alive) && this.game.fits(u, owners, f.type, f.at)
      && (event.order === undefined || u.orderId === event.order) && (!by || by.includes(source === "attacked" ? Math.floor(was / ATTACK_BY) : was)));
  }

  /** One frame: every program in order, from where it left off. */
  step(): void {
    this.letGo();
    this.stoppedStep();
    this.eventsPass();
    this.visionStep();
    // What was done since the last frame is what this one finds, and only this one.
    this.current = this.queued;
    this.queued = { events: new Set(), lines: new Map() };
    // What was sent arrives on this frame and only this one, as MSQC's cell holds it (B5).
    this.synced.clear();
    for (const [key, value] of this.sending) this.synced.set(key, value);
    this.sending = [];
    // A key or a button down on this frame and the last is held, not pressed again: the game reports the frame it goes
    // down (MSQC's KeyDown / MouseDown), however many frames a tap lasts.
    const down = new Set([...this.current.events].filter((e) => e.startsWith("key:") || e.startsWith("click:")));
    for (const e of down) if (this.down.has(e)) this.current.events.delete(e);
    this.down = down;
    // keyHeld(): down now, or let go no more than HELD_GRACE frames ago — as the game's lowering has it, which covers a
    // message that went missing on its way between the players' computers.
    for (const e of down) this.lastDown.set(e, this.frame);
    const was = this.downNow;
    this.downNow = new Set([...this.lastDown].filter(([, f]) => this.frame - f <= HELD_GRACE).map(([e]) => e));
    // With a held key in the game every key goes as held, and a press is held now and not before (compiler/input.ts).
    if (this.heldKeys) for (const e of [...this.current.events]) if (e.startsWith("key:") && (!this.downNow.has(e) || was.has(e))) this.current.events.delete(e);
    for (const run of this.runs) {
      this.world.current = run.player;
      try { run.tick(); } catch (err) { if (err instanceof Halt) throw new Error(err.message); throw err; }
    }
    this.world.current = this.world.player;
    this.cycle++;
  }

  run(cycles: number): this {
    for (let i = 0; i < cycles; i++) this.step();
    return this;
  }

  /** Whether every program has ended. */
  finished(): boolean { return this.runs.every((r) => r.done && !r.tasksRunning); }

  /** A program's run: the program by its place in the list or its name, and of a per-player program the player's (the first by default). */
  runOf(program: number | string = 0, player?: number): ProgramRun | undefined {
    return this.runs.find((r) => (typeof program === "number" ? r.index === program : r.program.name === program) && (player === undefined || r.player === player));
  }

  /** The unit a variable holds by its source name, in a program (the first by default). */
  unit(name: string, program: number | string = 0, player?: number): SimUnit | null { return this.runOf(program, player)?.unitValue(name) ?? null; }

  /** A variable's value by its source name, in a program (the first by default). */
  value(name: string, program: number | string = 0, player?: number): Value | undefined { return this.runOf(program, player)?.value(name); }
  /** A text variable's characters by its source name, in a program (the first by default). */
  text(name: string, program: number | string = 0, player?: number): string | undefined { return this.runOf(program, player)?.textValue(name); }
  /** An array's cells, by its name in the source. */
  list(name: string, program: number | string = 0, player?: number): Value[] | undefined { return this.runOf(program, player)?.list(name); }
}

/** Run a compile's programs for `cycles` frames. */
export function simulatePrograms(programs: Program[], cycles: number, options: ProgramSimulationOptions): ProgramSimulation {
  return new ProgramSimulation(programs, options).run(cycles);
}
