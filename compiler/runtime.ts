/**
 * The `trigscript` library as a script sees it at build time: ordinary functions that
 * *record* triggers. A script is real TypeScript that runs (in a worker) when it is
 * built; every `trigger()` it calls, directly or through whatever helpers it wrote,
 * pushes one record onto the collector, and `program()` pushes a marker that the
 * structured compiler later turns into a run of state-machine triggers.
 *
 * Conditions and actions are values (`bring(...)` returns a `Condition`), which is what
 * makes composition free — keep them in arrays, return them from functions, spread them.
 * Every enumerated argument takes the canonical word (`">="`, `"add"`) or StarEdit's own
 * label; a bad argument throws, and the runner reports it at the line that called.
 *
 * Nothing here touches TypeScript or the DOM: the same code runs under vitest.
 */
import {
  ActionFlag, Comparison, ConditionFlag, ActionType, ConditionType, emptyAction, emptyCondition, emptyTrigger, MAX_ACTIONS, MAX_CONDITIONS, PLAYER_GROUP_COUNT, PlayerGroup,
  type ActionRecord, type ConditionRecord, type TriggerRecord,
} from "../vendor/triggers";
import { aiScriptByName, type ActionDef, type ArgKind, type ConditionDef } from "../vendor/triggerDefs";
import { ACTION_IDENTS, CANONICAL, choiceOf, choiceWords, CONDITION_IDENTS, orderOfAction, scriptParams, TRIGGER_OPTION_NAMES } from "./api";
import { ACTION_FIELDS, CONDITION_FIELDS } from "./record";
import { hyperTriggers, negateCondition, PLAYER_SLOTS } from "./lower";
import { allTables, type NameTable, type ScriptNames } from "./names";
import { NO_UNIT_TYPE } from "./ir";
import type { RaceId, ReadSource, TableCell, TextPart, KnownFilter } from "./ir";
import { DEAF_KEYS, keyName, KEY_NAMES, LAST_SLOT, MOUSE_BUTTONS, parseChatPattern, type ChatPattern, type InputSource, type MouseButton } from "./input";
import { JSX_FRAGMENT, TEXT_COLORS, builtText, jsxAtBuild } from "./jsx";
import type { HoistedThunks } from "./hoist";
import { DAMAGE_TYPES, PLAYER_COLORS, SPARE_WEAPONS, TABLE_FIELDS, TABLE_SIZE, tableOfBrand, type TableField, type TableKind } from "./tables";
import { TURRET, weaponOfType } from "./weapons";
import { LOCAL_FIELDS, LOCATION_SIDES, localName, locationField, MEMORY_FIELDS, MEMORY_GROUPS, memoryTableField } from "./memory";
import { coverValue } from "./cover";
import { isVideo } from "./media";
import { clipFile, fm, isClip, mixdown, noise, pluck, silence, together, tone, type ClipFile } from "./sound";
import { makeSamples } from "./samples";

/** `memory(address, …)` reads `deaths` at player `EPD(address)`, unit 0: the deaths table starts here in 1.16.1's memory. */
export const DEATHS_TABLE_ADDRESS = 0x58a364;

/** A string a record refers to: text to intern, or an existing string-table index (raw forms). */
export type ScriptString = { text: string } | { index: number };

/** A source position the transformer stamps on calls: file index and 1-based line. */
export type At = [file: number, line: number];

export interface ConditionValue { readonly __trigscript: "condition"; readonly record: ConditionRecord }
export interface ActionValue { readonly __trigscript: "action"; readonly record: ActionRecord }
export interface TriggerValue { readonly __trigscript: "trigger"; readonly record: TriggerRecord }

export interface ProgramOptions {
  /** The player groups the program runs for: one slot, or All Players, a force, several slots. */
  owners: number[];
  /** Runs for several players at once: every variable is per player. */
  perPlayer: boolean;
  /** The script named the owner. A program given none is the map's own: it runs as Player 1 whether or not Player 1 is in the game. */
  owned?: boolean;
  /** What a test calls the program: `sim.program("waves")`. Without it, the constant the program is kept in. */
  name?: string;
}

/** What `seconds(2)`, `minutes(1)` and `frames(5)` return: a length of time for `sleep()`; `cycles` counts frames. */
export interface DurationValue { readonly __trigscript: "duration"; readonly ms?: number; readonly cycles?: number }
export const isDuration = (v: unknown): v is DurationValue => typeof v === "object" && v !== null && (v as DurationValue).__trigscript === "duration";

/**
 * What a read returns when the script is built — `deaths(P1, unit)`, `minerals(P1)`, `race(P2)`: not a
 * number, a description of where the game keeps one. A program's expression takes it as a value
 * (`let ore = minerals(P1)`); anywhere else it is a mistake, and using it in arithmetic when the
 * script is built says so. `equals` makes a boolean of it: `isHuman(p)` is the slot's byte being 2.
 */
export interface ReadValue { readonly __trigscript: "read"; readonly read: ReadSource; readonly equals?: number; readonly ident: string }
export const isRead = (v: unknown): v is ReadValue => typeof v === "object" && v !== null && (v as ReadValue).__trigscript === "read";

/** What `print(text, { to, position })` returns: a program's statement, never a trigger's action. */
export interface PrintValue { readonly __trigscript: "print"; readonly text: string; readonly to: number; readonly position: "chat" | "center" }
/** How many actions and prints the script's own code has made while it was worked out: how a call of the script's that made some and gave nothing back is found. */
export const made = { n: 0 };
/**
 * Whether a player is the one the program runs for, while something is worked out for a program (`isSelf`; it throws where that differs
 * from one run to another); none while the script itself runs. `asked`: how often it had to be known.
 */
/** Whether a table has something of CurrentPlayer's, by the 13: a Record the key, a list a cell written by it (`L[CurrentPlayer] = 5`), with nothing in one before. The fourteenth cell of a longer list, or of a text, is no player's. */
export const hasCurrent = (of: object | string): boolean => typeof of !== "string" && Object.hasOwn(of, PlayerGroup.CurrentPlayer) && !(Array.isArray(of) && Object.keys(of).slice(0, PlayerGroup.CurrentPlayer + 1).every((k, i) => k === String(i)));

export const running: { isSelf?: (player: number) => boolean; asked: number } = { asked: 0 };
export const isPrint = (v: unknown): v is PrintValue => typeof v === "object" && v !== null && (v as PrintValue).__trigscript === "print";

/**
 * What `unitsAt(…)`, `unitsOf(…)` and `allUnits(…)` return when the script is built: which units a
 * `for…of` inside program() runs over. The units themselves exist only in the game.
 */
export interface UnitQueryValue { readonly __trigscript: "units"; readonly filter: KnownFilter; readonly ident: string }
export const isUnitQuery = (v: unknown): v is UnitQueryValue => typeof v === "object" && v !== null && (v as UnitQueryValue).__trigscript === "units";

/** What `first(…)`, `nearest(…)` and `randomUnit(…)` return when the script is built: how the game is to pick one unit. */
export interface UnitPickValue { readonly __trigscript: "pick"; readonly by: "first" | "nearest" | "random"; readonly filter: KnownFilter; readonly near?: number; readonly mouse?: number; readonly within?: number; readonly ident: string }
export const isUnitPick = (v: unknown): v is UnitPickValue => typeof v === "object" && v !== null && (v as UnitPickValue).__trigscript === "pick";
/** `local.selected` (B5): the unit in a slot of this computer's selection. */
export interface SelectedValue { readonly __trigscript: "selected"; readonly index: number; readonly ident: string }
export const isSelected = (v: unknown): v is SelectedValue => typeof v === "object" && v !== null && (v as SelectedValue).__trigscript === "selected";
/** `local.selectionCount` (B5): how many units this computer has selected. */
export interface SelectionCountValue { readonly __trigscript: "selectionCount"; readonly ident: string }
export const isSelectionCount = (v: unknown): v is SelectionCountValue => typeof v === "object" && v !== null && (v as SelectionCountValue).__trigscript === "selectionCount";
/** The selection a computer keeps, twelve unit addresses (Remastered's emulator gives each unit's 1.16.1 address). */
export const SELECTION_ADDRESS = 0x6284b8;

/**
 * A property of `stats(…)`: a cell of the game's tables. Like a read it has no value when the
 * script is built; a program reads it as a number (or a boolean) and assigns to it.
 */
export interface TableValue { readonly __trigscript: "table"; readonly cell: TableCell; readonly field: TableField; readonly ident: string }
export const isTable = (v: unknown): v is TableValue => typeof v === "object" && v !== null && (v as TableValue).__trigscript === "table";

/**
 * What `keyPressed()`, `clicked()`, `mouse(p).x` and a value of `chatted()` are when the script is
 * built: which thing a player does the program is asking about. `boolean`: it reads as true or false.
 */
export interface InputValue { readonly __trigscript: "input"; readonly input: InputSource; readonly boolean: boolean; readonly ident: string }
export const isInput = (v: unknown): v is InputValue => typeof v === "object" && v !== null && (v as InputValue).__trigscript === "input";
/** What `mouse(p)` returns: the two numbers of where a player's mouse is. */
export interface MouseValue { readonly __trigscript: "mouse"; readonly x: InputValue; readonly y: InputValue }
export const isMouse = (v: unknown): v is MouseValue => typeof v === "object" && v !== null && (v as MouseValue).__trigscript === "mouse";
/** What `chatted(p, pattern)` returns: whether a line matching the pattern came in, and the values it carried by their names. */
export interface ChatValue { readonly __trigscript: "chat"; readonly pattern: ChatPattern; readonly matched: InputValue; readonly values: Readonly<Record<string, InputValue>> }
export const isChat = (v: unknown): v is ChatValue => typeof v === "object" && v !== null && (v as ChatValue).__trigscript === "chat";

const hex = (n: number) => `0x${n.toString(16).toUpperCase()}`;
/** `memory.u32` and the narrower ones: the game's memory as a list of cells by their address. */
export interface MemoryCells { readonly __trigscript: "memoryCells"; readonly width: 1 | 2 | 4; readonly ident: string }
export const isMemoryCells = (v: unknown): v is MemoryCells => typeof v === "object" && v !== null && (v as MemoryCells).__trigscript === "memoryCells";
/** One of them at an address known when the script is built: `memory.u32[0x6509B0]`. */
export interface MemoryCell { readonly __trigscript: "memoryCell"; readonly address: number; readonly width: 1 | 2 | 4; readonly ident: string }
export const isMemoryCell = (v: unknown): v is MemoryCell => typeof v === "object" && v !== null && (v as MemoryCell).__trigscript === "memoryCell";

/** A value only the game has: nothing the script computes when it is built may take it as a number. */
export const isGameValue = (v: unknown): v is ReadValue | TableValue | MemoryCell | UnitPickValue | InputValue | MouseValue | ChatValue | SelectedValue | SelectionCountValue => isRead(v) || isTable(v) || isMemoryCell(v) || isUnitPick(v) || isInput(v) || isMouse(v) || isChat(v) || isSelected(v) || isSelectionCount(v);

/** The colour byte for what a script wrote as a player colour: a word of `PLAYER_COLORS`, or the byte itself. */
export function playerColor(v: unknown): number {
  if (typeof v === "string") {
    const n = PLAYER_COLORS[v.trim().toLowerCase()];
    if (n === undefined) throw new ScriptError(`Unknown colour ${JSON.stringify(v)}: one of ${Object.keys(PLAYER_COLORS).map((w) => JSON.stringify(w)).join(", ")}.`);
    return n;
  }
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 255) return v;
  throw new ScriptError("A player colour is one of colors.*, a word such as \"teal\", or a palette entry from 0 to 255.");
}

/** A function of the library a program's expression calls for a value of the game: never computed when the script is built. */
export interface ReaderFunction { (...args: unknown[]): ReadValue; readonly __trigscript: "reader" }
export const isReader = (v: unknown): v is ReaderFunction => typeof v === "function" && (v as ReaderFunction).__trigscript === "reader";

/**
 * `name(p)` and `color(p)` are text only the game knows, so inside a string they travel as a mark
 * — two private-use characters around a letter and the player — which `textParts` takes out again
 * where a program shows the text. Text is text: the mark survives a template, a `+`, a helper.
 */
const MARK_OPEN = "\uE000";
const MARK_CLOSE = "\uE001";
const MARK = /\uE000([nc])(\d+)\uE001/g;
export const hasTextMark = (text: string): boolean => text.includes(MARK_OPEN);
const textMark = (letter: "n" | "c", player: number): string => `${MARK_OPEN}${letter}${player}${MARK_CLOSE}`;

/** What JavaScript writes for a record, and what a script whose text has it is told. */
export const TEXTLESS = "[object Object]";
export const TEXTLESS_SAID = "This text would show \"[object Object]\": what is put in it is a record, a condition or something else that has no text of its own. Show one of its fields, or a number.";

/** A text as the parts a `print` has: written text, and the names and colours marked in it. */
export function textParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  let from = 0;
  for (const m of text.matchAll(MARK)) {
    if (m.index > from) out.push({ kind: "text", text: text.slice(from, m.index) });
    out.push({ kind: m[1] === "n" ? "name" : "color", player: Number(m[2]) });
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push({ kind: "text", text: text.slice(from) });
  return out;
}

/** The conditions that compare a quantity: leave the comparison and the amount out and the call is a read of it. */
export const READ_ARITY: ReadonlyMap<string, number> = new Map(
  [...CONDITION_IDENTS].filter(([, def]) => def.args.some((a) => a.kind === "comparison") && def.args.some((a) => a.kind === "amount"))
    .map(([ident, def]) => [ident, def.args.length - 2]),
);
/** The library's functions that read the game, by the name a script calls them by. */
export const READER_NAMES = ["minerals", "gas", "resources", "countUnits", "kills", "countdown", "elapsed", "race", "slot", "isHuman", "hasLeft", "supply"] as const;
/** The library's functions about units on the map and the game's tables: the game's too, never computed when the script is built. */
export const UNIT_CALL_NAMES = ["unitsAt", "unitsOf", "allUnits", "first", "nearest", "randomUnit", "underMouse", "stats"] as const;
/** The library's functions about what the players do, and the one that moves a location to a point: the game's as well. */
export const INPUT_CALL_NAMES = ["keyPressed", "keyHeld", "clicked", "mouse", "chatted", "centerLocation"] as const;

/**
 * What the transformer turns `program(() => { … })` — and the arrow of `game(…)` — into:
 * where the body is, and a function returning one thunk per hoisted expression and one
 * memoised thunk per build-time constant, called by the compiler when its walk reaches
 * the expression (`HoistedThunks` in `hoist.ts`).
 */
export interface ProgramDescriptor {
  __trigscript: "program";
  at: At;
  /** Position of the arrow function in its file, to find the body again. */
  pos: number;
  hoisted: () => { h: (() => unknown)[]; c: (() => unknown)[] };
}

/**
 * What `game(fn)` returns: a function that throws when the script calls it (it runs in
 * the game, not when the script is built), carrying the descriptor the compiler inlines.
 */
export interface GameFunctionValue {
  (...args: unknown[]): never;
  readonly __trigscript: "gamefn";
  readonly descriptor: ProgramDescriptor;
}

/** A condition or action function of the library, as the compiler sees it: it knows the definition, so an argument can be a variable of a program. */
export interface BuilderFunction {
  /** A comparing condition called without its comparison and amount is a read of what it compares. */
  (...args: unknown[]): ConditionValue | ActionValue | ReadValue;
  readonly __trigscript: "builder";
  readonly kind: "condition" | "action";
  readonly def: ConditionDef | ActionDef;
  readonly ident: string;
}

export type Entry =
  | { kind: "trigger"; record: TriggerRecord; at: At | null }
  | { kind: "program"; descriptor: ProgramDescriptor; options: ProgramOptions; at: At | null };

/** Thrown for a bad argument; the runner reports it at the calling line. */
export class ScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptError";
  }
}

/** What a run of the script produces, in execution order. */
export class Collector {
  readonly entries: Entry[] = [];
  /** The classes at the top of the script's files, by where each is (`file:position`): what their bodies compute when the script is built. */
  readonly classes = new Map<string, { hoisted: () => HoistedThunks }>();
  /** The functions at the top of the script's files, by where they are: what their bodies compute when the script is built. */
  readonly functions = new Map<string, { hoisted: () => HoistedThunks }>();
  /** What each shared() variable at the top of a file starts as, by where its declaration stands. */
  readonly shared = new Map<string, unknown>();
  /** What is said where a program follows: CurrentPlayer was asked about as one more player, which is only right where nothing but triggers comes of it. */
  oneMore?: ScriptError;
  readonly strings: ScriptString[] = [];
  /** The clips the script plays, as the files the map's archive gets, by their names there (`sound.ts`). */
  readonly sounds = new Map<string, ClipFile>();
  /** Whether those files are made (a build), or only named (a check: `CompileOptions.sounds`). */
  soundContents = true;
  /** The script emitted hyper triggers: the trigger loop runs twelve times a second, not once in two. */
  hyper = false;
  /** Locations a library took with reserveLocation(), by the reason it gave: the location's number. */
  readonly reserved = new Map<string, number>();
  /** The weapons defined at the top of a file (`defineWeapon`), in order: the id each got, what it is a copy of, and what was written. */
  readonly weapons: { id: number; from: number; fields: [string, unknown][]; at: { file: string; line: number } | null }[] = [];
  /** Which line of the script is running, when the compiler can say. */
  where?: () => { file: string; line: number } | null;
  /**
   * The script's own statements are running — as opposed to a program's build-time parts, which the
   * compiler asks for afterwards. What a player does has no meaning there, and `if (keyPressed(…))`
   * would quietly be true (it is an object), so those functions refuse while this is set.
   */
  running = false;

  localString(s: ScriptString): number {
    const at = this.strings.findIndex((x) => ("text" in x && "text" in s ? x.text === s.text : "index" in x && "index" in s && x.index === s.index));
    if (at >= 0) return at + 1;
    this.strings.push(s);
    return this.strings.length;
  }
}

export const isCondition = (v: unknown): v is ConditionValue => typeof v === "object" && v !== null && (v as ConditionValue).__trigscript === "condition";
export const isAction = (v: unknown): v is ActionValue => typeof v === "object" && v !== null && (v as ActionValue).__trigscript === "action";
export const isTrigger = (v: unknown): v is TriggerValue => typeof v === "object" && v !== null && (v as TriggerValue).__trigscript === "trigger";
export const isProgramDescriptor = (v: unknown): v is ProgramDescriptor => typeof v === "object" && v !== null && (v as ProgramDescriptor).__trigscript === "program";
export const isGameFunction = (v: unknown): v is GameFunctionValue => typeof v === "function" && (v as GameFunctionValue).__trigscript === "gamefn";
export const isBuilder = (v: unknown): v is BuilderFunction => typeof v === "function" && (v as BuilderFunction).__trigscript === "builder";

const condition = (record: ConditionRecord): ConditionValue => ({ __trigscript: "condition", record });
const action = (record: ActionRecord): ActionValue => { made.n++; return { __trigscript: "action", record }; };

function describe(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 40 ? `${v.slice(0, 39)}…` : v);
  if (typeof v === "number" || typeof v === "boolean" || v === null || v === undefined) return String(v);
  if (isCondition(v)) return "a condition";
  if (isAction(v)) return "an action";
  if (isRead(v)) return `a value the game holds (${v.ident}())`;
  if (isTable(v)) return `a value the game holds (${v.ident})`;
  if (isUnitQuery(v)) return `the units of the game (${v.ident}())`;
  if (isUnitPick(v)) return `a unit of the game (${v.ident}())`;
  if (isInput(v) || isMouse(v) || isChat(v)) return `what a player does in the game (${isInput(v) ? v.ident : isMouse(v) ? "mouse()" : "chatted()"})`;
  if (isPrint(v)) return "a print()";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "function") return "a function";
  return "an object";
}

function integer(v: unknown, what: string): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v) >>> 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (isRead(v)) throw new ScriptError(`${what}: ${v.ident}() is a value the game holds, read while the game runs. Inside program() assign it to a variable or compare it; a trigger's condition or action takes numbers known when the script is built.`);
  if (isTable(v)) throw new ScriptError(`${what}: ${v.ident} is a value the game holds, read while the game runs. Inside program() assign it to a variable or compare it.`);
  throw new ScriptError(`${what}: expected a number, got ${describe(v)}.`);
}

function flatten(v: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(v)) for (const x of v) flatten(x, out);
  else if (v !== undefined && v !== null && v !== false) out.push(v);
  return out;
}

export interface RuntimeOptions {
  /** Comment actions on the hyper triggers; default true. */
  comments?: boolean;
}

/** The library for one run: the map's names as values plus every function, keyed by the name a script uses. */
export function createRuntime(names: ScriptNames, collector: Collector, options: RuntimeOptions = {}): Record<string, unknown> {
  const rt: Record<string, unknown> = {};
  const comment = options.comments === false ? undefined : (text: string) => collector.localString({ text });

  /* ── Names ── */
  for (const t of allTables(names)) {
    const table: Record<string, number> = {};
    for (const e of t.entries) for (const k of e.keys) table[k] = e.value;
    rt[t.object] = Object.freeze(table);
  }
  for (let i = 0; i < PLAYER_SLOTS; i++) rt[`P${i + 1}`] = i;
  rt.CurrentPlayer = PlayerGroup.CurrentPlayer;
  rt.AllPlayers = PlayerGroup.AllPlayers;

  /* ── Arguments ── */
  const argValue = (kind: ArgKind, v: unknown, what: string): number => {
    switch (kind) {
      case "text": case "wav":
        if (builtText(v) !== undefined) v = builtText(v);
        // A clip (`sound.ts`): its file goes in the map's archive, and the action plays it by the name it goes under. A
        // trigger's is a WAV whatever its length — the triggers play in 1.16.1 too, which plays no Ogg; a program's
        // (Remastered) is Ogg Vorbis when it is long.
        if (kind === "wav" && isClip(v)) { const file = clipFile(collector.running ? v.wav() : v, collector.soundContents); collector.sounds.set(file.path, file); v = file.path; }
        if (typeof v === "string") return v === "" ? 0 : collector.localString({ text: v });
        if (typeof v === "number") return v === 0 ? 0 : collector.localString({ index: integer(v, what) });
        throw new ScriptError(`${what}: expected text, got ${describe(v)}.`);
      case "count":
        if (typeof v === "string") { if (v.trim().toLowerCase() === "all") return 0; throw new ScriptError(`${what}: expected a count or "All", got ${describe(v)}.`); }
        return integer(v, what);
      case "aiScript":
        if (typeof v === "string") { const code = aiScriptByName(v); if (code === undefined) throw new ScriptError(`${what}: unknown AI script ${describe(v)}.`); return code; }
        return integer(v, what);
      case "textFlags":
        return v === undefined || v === true ? ActionFlag.AlwaysDisplay : v === false ? 0 : integer(v, what) & ActionFlag.AlwaysDisplay;
      default:
        if (typeof v === "string") {
          if (!CANONICAL[kind]) throw new ScriptError(`${what}: expected a number, got ${describe(v)}.`);
          const n = choiceOf(kind, v);
          if (n === undefined) throw new ScriptError(`${what}: unknown ${kind} ${describe(v)}: one of ${choiceWords(kind).map((w) => JSON.stringify(w)).join(", ")}.`);
          return n;
        }
        return kind === "order" ? orderOfAction(integer(v, what)) : integer(v, what);
    }
  };

  const fromDef = (ident: string, def: ConditionDef | ActionDef, kind: "condition" | "action"): BuilderFunction => Object.assign((...args: unknown[]) => {
    const params = scriptParams(def);
    const required = params.filter((p) => !p.optional).length;
    // deaths(P1, unit): the condition without its comparison and amount is a read of what it compares.
    if (kind === "condition" && READ_ARITY.get(ident) === args.length) return readOf(ident, def as ConditionDef, args);
    if (args.length < required || args.length > params.length) {
      throw new ScriptError(`${ident} takes ${required === params.length ? required : `${required} to ${params.length}`} argument${params.length === 1 ? "" : "s"}, got ${args.length}.`);
    }
    const record = (kind === "condition" ? { ...emptyCondition(), type: def.type } : { ...emptyAction(), type: def.type }) as unknown as Record<string, number>;
    params.forEach((p, i) => {
      const v = argValue(p.arg.kind, args[i], `${ident}: ${p.name}`);
      if (p.arg.kind === "textFlags") record.flags = (record.flags & ~ActionFlag.AlwaysDisplay) | v;
      else record[p.arg.field] = v;
      if (ident === "createUnit" && p.arg.kind === "unit" && v === NO_UNIT_TYPE) throw new ScriptError("createUnit: units.None is no unit to make. It is what u.morphingInto reads on a unit that isn't morphing.");
    });
    if (def.args.some((a) => a.kind === "unit")) record.flags |= kind === "condition" ? ConditionFlag.UnitTypeUsed : ActionFlag.UnitTypeUsed;
    return kind === "condition" ? condition(record as unknown as ConditionRecord) : action(record as unknown as ActionRecord);
  }, { __trigscript: "builder" as const, kind, def, ident });
  const read = (ident: string, source: ReadSource, equals?: number): ReadValue => {
    const fail = (): never => { throw new ScriptError(`${ident}() is a value the game holds, read while the game runs: it has no value when the script is built. Inside program(), assign it to a let or use it in the program's own arithmetic and comparisons.`); };
    return { __trigscript: "read", read: source, ident, ...(equals !== undefined ? { equals } : {}), valueOf: fail, toString: fail } as ReadValue;
  };
  const readOf = (ident: string, def: ConditionDef, args: unknown[]): ReadValue => {
    const record = { ...emptyCondition(), type: def.type, comparison: Comparison.AtLeast } as unknown as Record<string, number>;
    const params = scriptParams(def).filter((p) => p.arg.kind !== "comparison" && p.arg.kind !== "amount");
    params.forEach((p, i) => { record[p.arg.field] = argValue(p.arg.kind, args[i], `${ident}: ${p.name}`); });
    if (def.args.some((a) => a.kind === "unit")) record.flags |= ConditionFlag.UnitTypeUsed;
    return read(ident, { source: "condition", record: record as unknown as ConditionRecord });
  };
  for (const [ident, def] of CONDITION_IDENTS) rt[ident] = fromDef(ident, def, "condition");
  for (const [ident, def] of ACTION_IDENTS) rt[ident] = fromDef(ident, def, "action");
  rt.preserve = rt.preserveTrigger;

  /* ── Raw and EUD forms ── */
  const raw = (kind: "condition" | "action") => (...args: unknown[]) => {
    const fields: readonly string[] = kind === "condition" ? CONDITION_FIELDS : ACTION_FIELDS;
    const record = (kind === "condition" ? emptyCondition() : emptyAction()) as unknown as Record<string, number>;
    args.forEach((a, i) => { if (i < fields.length) record[fields[i]] = integer(a, `${kind}(): ${fields[i]}`); });
    // Raw text / wav numbers are string-table indices as written.
    if (kind === "action") for (const f of ["text", "wav"] as const) if (record[f]) record[f] = collector.localString({ index: record[f] });
    return kind === "condition" ? condition(record as unknown as ConditionRecord) : action(record as unknown as ActionRecord);
  };
  rt.condition = raw("condition");
  rt.action = raw("action");
  const epd = (address: unknown, what: string) => {
    const n = integer(address, what);
    if (n % 4 !== 0) throw new ScriptError(`${what}: expected a 4-byte-aligned memory address.`);
    return ((n - DEATHS_TABLE_ADDRESS) / 4) >>> 0;
  };
  /**
   * A dword as a Deaths names it: its EPD in the player field, unit 0. A dword 12 to 26 dwords into the deaths table
   * (Player 2's Ghosts to Player 3's Vultures) cannot be named so — the game reads the player group of that number
   * instead (13 the current player, 17 all players, 18 to 21 the forces) — and is the deaths of player e mod 12 of
   * unit e div 12, the same cell, so it is named as that in every build.
   */
  const deathsAt = (address: unknown, what: string): { player: number; unitId: number } => {
    const e = epd(address, what);
    return e >= 12 && e <= 26 ? { player: e % 12, unitId: Math.floor(e / 12) } : { player: e, unitId: 0 };
  };
  rt.memory = (address: unknown, comparison: unknown, value: unknown) =>
    condition({ ...emptyCondition(), type: ConditionType.Deaths, ...deathsAt(address, "memory: address"), comparison: argValue("comparison", comparison, "memory: comparison"), amount: integer(value, "memory: value") });
  rt.setMemory = (address: unknown, modifier: unknown, value: unknown) =>
    action({ ...emptyAction(), type: ActionType.SetDeaths, ...deathsAt(address, "setMemory: address"), modifier: argValue("modifier", modifier, "setMemory: modifier"), target: integer(value, "setMemory: value") });
  rt.disabled = (item: unknown) => {
    if (isCondition(item)) return condition({ ...item.record, flags: item.record.flags | ConditionFlag.Disabled });
    if (isAction(item)) return action({ ...item.record, flags: item.record.flags | ActionFlag.Disabled });
    throw new ScriptError(`disabled() takes a condition or an action, got ${describe(item)}.`);
  };
  // The opposite of a condition where one trigger condition can say it: a comparison flips ("at least 3" → "at most 2"),
  // a switch flips, always ↔ never. "Not exactly 3" is two conditions either of which may hold, which a list cannot say.
  rt.not = (item: unknown) => {
    if (!isCondition(item)) throw new ScriptError(`not() takes a condition, got ${describe(item)}.`);
    const flipped = negateCondition(item.record);
    if (!flipped || flipped.length !== 1) throw new ScriptError("The game has no single condition for the opposite of this one; inside program(), if (!…) can test it.");
    return condition(flipped[0]);
  };

  /* ── Triggers ── */
  // An empty list is allowed: a trigger nobody owns is valid data that never runs (the editor's own New Trigger makes one).
  const playersOf = (v: unknown, what: string): number[] => {
    if (v === undefined || v === null) throw new ScriptError(`${what}: expected a player or a list of players.`);
    return flatten(v).map((p) => {
      const n = integer(p, what);
      if (n >= PLAYER_GROUP_COUNT) throw new ScriptError(`${what}: player group ${n} is out of range (0–${PLAYER_GROUP_COUNT - 1}).`);
      return n;
    });
  };
  const items = <T>(v: unknown, test: (x: unknown) => x is T, what: string, wrong: (x: unknown) => x is unknown, wrongName: string): T[] =>
    flatten(v).map((x) => {
      if (test(x)) return x;
      if (isRead(x)) throw new ScriptError(`${what}: ${x.ident}() without a comparison reads the value, which only a program can do. In a trigger, give the comparison and the amount: ${x.ident}(…, ">=", 1).`);
      if (isPrint(x)) throw new ScriptError(`${what}: print() is a statement of a program; a trigger shows text with displayText().`);
      if (wrong(x)) throw new ScriptError(`${what}: ${describe(x)} belongs in the ${wrongName} list.`);
      throw new ScriptError(`${what}: expected ${what.endsWith("conditions") ? "conditions such as bring(...)" : "actions such as displayText(...)"}, got ${describe(x)}.`);
    });
  rt.trigger = (players: unknown, conditions: unknown, actions: unknown, options?: unknown, at?: unknown): TriggerValue => {
    const t = emptyTrigger();
    for (const p of playersOf(players, "trigger: players")) t.players[p] = 1;
    t.conditions = items(conditions, isCondition, "trigger: conditions", isAction, "actions").map((c) => ({ ...c.record }));
    t.actions = items(actions, isAction, "trigger: actions", isCondition, "conditions").map((a) => ({ ...a.record }));
    for (const a of t.actions) {
      const s = a.text > 0 ? collector.strings[a.text - 1] : undefined;
      if (s && "text" in s && s.text.includes(TEXTLESS)) throw new ScriptError(TEXTLESS_SAID);
      if (s && "text" in s && hasTextMark(s.text)) throw new ScriptError("name() and color() are filled in by a program while the game runs; a trigger's text is fixed when the script is built. Show this text from inside program().");
    }
    if (t.conditions.length > MAX_CONDITIONS) throw new ScriptError(`A trigger holds at most ${MAX_CONDITIONS} conditions (got ${t.conditions.length}).`);
    if (t.actions.length > MAX_ACTIONS) throw new ScriptError(`A trigger holds at most ${MAX_ACTIONS} actions (got ${t.actions.length}).`);
    if (options !== undefined && options !== null) {
      if (typeof options !== "object") throw new ScriptError(`trigger: options is an object such as { preserve: true }, got ${describe(options)}.`);
      for (const [key, value] of Object.entries(options as Record<string, unknown>)) {
        if (key === "flags") { t.flags |= integer(value, "trigger: flags"); continue; }
        const hit = TRIGGER_OPTION_NAMES.find(([, name]) => name === key);
        if (!hit) throw new ScriptError(`trigger: unknown option "${key}".`);
        if (value) t.flags |= hit[0];
      }
    }
    collector.entries.push({ kind: "trigger", record: t, at: isAt(at) ? at : null });
    return { __trigscript: "trigger", record: t };
  };
  rt.hyperTriggers = (owner: unknown = 0) => {
    const p = integer(owner, "hyperTriggers: owner");
    if (p >= PLAYER_SLOTS) throw new ScriptError(`hyperTriggers: the owner is a single player, P1 … P${PLAYER_SLOTS}.`);
    for (const record of hyperTriggers(p, comment)) collector.entries.push({ kind: "trigger", record, at: null });
    collector.hyper = true;
  };

  /* ── Time, and what only a program can do ── */
  const number = (v: unknown, what: string) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new ScriptError(`${what}: expected a number of at least 0, got ${describe(v)}.`);
    return v;
  };
  rt.seconds = (n: unknown): DurationValue => ({ __trigscript: "duration", ms: number(n, "seconds") * 1000 });
  rt.minutes = (n: unknown): DurationValue => ({ __trigscript: "duration", ms: number(n, "minutes") * 60_000 });
  rt.frames = (n: unknown): DurationValue => ({ __trigscript: "duration", cycles: Math.max(1, Math.round(number(n, "frames"))) });
  // The word from before 3.0, when a program's clock was the trigger cycle; a program's clock is the frame now.
  rt.cycles = (n: unknown): DurationValue => ({ __trigscript: "duration", cycles: Math.max(1, Math.round(number(n, "cycles"))) });
  rt.sleep = () => { throw new ScriptError("sleep() pauses a program: use it inside program(), as a statement — sleep(seconds(2))."); };
  rt.nextFrame = () => { throw new ScriptError("nextFrame() waits for the next frame: use it inside program(), as a statement — await nextFrame();"); };
  rt.start = () => { throw new ScriptError("start() starts a task inside a program: start(wave(3)), inside program(async () => { … })."); };
  rt.until = () => { throw new ScriptError("until() waits inside a program: await until(() => …), inside program(async () => { … })."); };
  rt.sync = () => { throw new ScriptError("sync() sends a player's value to every computer inside a program: const x = await sync(P1, local.camera.x), inside program(async () => { … })."); };
  rt.rose = () => { throw new ScriptError("rose() is true on the cycle its condition becomes true: use it inside program(), in an if."); };
  rt.once = () => { throw new ScriptError("once() is true the first time its condition holds: use it inside program(), in an if."); };
  // (`at`, `pos` and `name`: added to a declaration at the top of a file by hoist.ts#transformer, which has every use of it read `value`.)
  rt.shared = (start: unknown, at?: [number, number], pos?: number, name = "") => {
    if (!at || pos === undefined) throw new ScriptError("shared() goes on a declaration, at the top of a file or in a program: let total = shared(0).");
    collector.shared.set(`${at[0]}:${pos}`, Array.isArray(start) ? [...start] : start);
    const none = (): never => { throw new ScriptError(`${name} is shared(): it has its value while the map is played, and none when the script is built. Use it in a program; a test reads it with sim.program("…").${name}.`); };
    return Object.freeze({ get value(): never { return none(); }, set value(_v: unknown) { none(); } });
  };
  /** A number that may be below zero, as a program's can. */
  const signed = (v: unknown, what: string) => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new ScriptError(`${what}: expected a number, got ${describe(v)}.`);
    return v;
  };
  rt.u32 = (v: unknown) => signed(v, "u32: value") >>> 0;
  rt.i32 = (v: unknown) => signed(v, "i32: value") | 0;
  // A number's own value: when the script is built, numbers have their fractions already.
  rt.fixed = (v: unknown) => signed(v, "fixed: value");
  rt.clamp = (v: unknown, lo: unknown, hi: unknown) => Math.min(Math.max(signed(v, "clamp: value"), signed(lo, "clamp: low")), signed(hi, "clamp: high"));

  /* ── Reads: what the game holds, as a value of a program ── */
  const reader = (fn: (...args: unknown[]) => ReadValue): ReaderFunction => Object.assign(fn, { __trigscript: "reader" as const });
  // One player: a read is a number, and a group of players has one only where a condition sums it (a condition's read takes a group).
  const onePlayer = (v: unknown, what: string, slots = PLAYER_SLOTS): number => {
    const n = integer(v, what);
    if (n !== PlayerGroup.CurrentPlayer && n >= slots) throw new ScriptError(`${what}: expected one player, P1 … P${slots} or CurrentPlayer.`);
    return n;
  };
  const conditionRead = (ident: string, type: number, fields: Partial<ConditionRecord>): ReadValue =>
    read(ident, { source: "condition", record: { ...emptyCondition(), type, comparison: Comparison.AtLeast, ...fields } });
  const resourceRead = (ident: string, player: unknown, kind: unknown) =>
    conditionRead(ident, ConditionType.Accumulate, { player: argValue("player", player, `${ident}: player`), resource: argValue("resource", kind, `${ident}: resource`) });
  rt.minerals = reader((player) => resourceRead("minerals", player, "ore"));
  rt.gas = reader((player) => resourceRead("gas", player, "gas"));
  rt.resources = reader((player, kind) => resourceRead("resources", player, kind));
  rt.countUnits = reader((player, unit, location) => {
    const fields = { player: argValue("player", player, "countUnits: player"), unitId: argValue("unit", unit, "countUnits: unit"), flags: ConditionFlag.UnitTypeUsed };
    return location === undefined
      ? conditionRead("countUnits", ConditionType.Command, fields)
      : conditionRead("countUnits", ConditionType.Bring, { ...fields, location: argValue("location", location, "countUnits: location") });
  });
  rt.kills = reader((player, unit) => conditionRead("kills", ConditionType.Kill, { player: argValue("player", player, "kills: player"), unitId: argValue("unit", unit, "kills: unit"), flags: ConditionFlag.UnitTypeUsed }));
  rt.countdown = reader(() => conditionRead("countdown", ConditionType.CountdownTimer, {}));
  rt.elapsed = reader(() => conditionRead("elapsed", ConditionType.ElapsedTime, {}));
  rt.races = Object.freeze({ Zerg: 0, Terran: 1, Protoss: 2 });
  rt.slots = Object.freeze({ Empty: 0, Computer: 1, Human: 2, Rescuable: 3, Neutral: 7 });
  rt.race = reader((player) => read("race", { source: "player", fact: "race", player: onePlayer(player, "race: player", 12) }));
  rt.slot = reader((player) => read("slot", { source: "player", fact: "slot", player: onePlayer(player, "slot: player", 12) }));
  rt.isHuman = reader((player) => read("isHuman", { source: "player", fact: "slot", player: onePlayer(player, "isHuman: player", 12) }, 2));
  rt.hasLeft = reader((player) => read("hasLeft", { source: "player", fact: "left", player: onePlayer(player, "hasLeft: player") }, 1));
  rt.supply = reader((player, of = "used", race) => {
    if (of !== "used" && of !== "max" && of !== "provided") throw new ScriptError(`supply: expected "used", "max" or "provided", got ${describe(of)}.`);
    let r: RaceId | null = null;
    if (race !== undefined && race !== null) {
      const n = typeof race === "string" ? ["zerg", "terran", "protoss"].indexOf(race.trim().toLowerCase()) : integer(race, "supply: race");
      if (n !== 0 && n !== 1 && n !== 2) throw new ScriptError(`supply: the race is races.Zerg, races.Terran or races.Protoss, got ${describe(race)}.`);
      r = n;
    }
    return read("supply", { source: "supply", of, race: r, player: onePlayer(player, "supply: player", 12) });
  });

  /* ── Units on the map ── */
  const onlyInProgram = (ident: string, how: string): never => { throw new ScriptError(`${ident}() is about the units in the game, which exist while it runs: ${how}, inside program().`); };
  const filterOf = (ident: string, v: unknown, given: KnownFilter): KnownFilter => {
    const out: KnownFilter = { ...given };
    // `first(unitsAt(locations.Base, { owner: P1 }))`: the set's own filter.
    if (isUnitQuery(v)) v = v.filter;
    if (v !== undefined && v !== null) {
      if (typeof v !== "object" || Array.isArray(v) || isGameValue(v)) throw new ScriptError(`${ident}: the filter is an object such as { type: units.TerranMarine, owner: P1, at: locations.Base }, got ${describe(v)}.`);
      for (const [key, value] of Object.entries(v as Record<string, unknown>)) {
        if (value === undefined || value === null) continue;
        if (key !== "type" && key !== "owner" && key !== "at") throw new ScriptError(`${ident}: unknown filter "${key}"; a filter has type, owner and at.`);
        if (out[key] !== undefined) throw new ScriptError(`${ident}: ${key} is already given by the call's own argument.`);
        out[key] = integer(value, `${ident}: ${key}`);
      }
    }
    if (out.owner !== undefined) out.owner = onePlayer(out.owner, `${ident}: owner`, 12);
    if (out.type !== undefined) {
      // Any Unit is no filter at all; Men, Buildings and Factories are the classes a trigger knows.
      if (out.type === 229) delete out.type;
      else if (out.type < 0 || out.type >= names.unitTypes) throw new ScriptError(`${ident}: there is no unit type ${out.type}: they go from 0 to ${names.unitTypes - 1}.`);
    }
    // No location, and Anywhere, are everywhere.
    if (out.at !== undefined && (out.at === 0 || out.at === 64)) delete out.at;
    if (out.at !== undefined && out.at > 255) throw new ScriptError(`${ident}: at is one of locations.*.`);
    return out;
  };
  const query = (ident: string, filter: KnownFilter): UnitQueryValue => ({
    __trigscript: "units", filter, ident,
    [Symbol.iterator]: () => onlyInProgram(ident, `write for (const u of ${ident}(…)) { … }`),
  } as UnitQueryValue);
  const pick = (ident: string, by: UnitPickValue["by"], filter: KnownFilter, near?: number): UnitPickValue => {
    const fail = (): never => onlyInProgram(ident, `write const u = ${ident}(…); if (u) { … }`);
    return { __trigscript: "pick", by, filter, ident, ...(near !== undefined ? { near } : {}), valueOf: fail, toString: fail } as UnitPickValue;
  };
  rt.unitsAt = (location: unknown, filter?: unknown) => query("unitsAt", filterOf("unitsAt", filter, { at: argValue("location", location, "unitsAt: location") }));
  rt.unitsOf = (player: unknown, filter?: unknown) => query("unitsOf", filterOf("unitsOf", filter, { owner: integer(player, "unitsOf: player") }));
  rt.allUnits = (filter?: unknown) => query("allUnits", filterOf("allUnits", filter, {}));
  rt.first = (filter?: unknown) => pick("first", "first", filterOf("first", filter, {}));
  rt.randomUnit = (filter?: unknown) => pick("randomUnit", "random", filterOf("randomUnit", filter, {}));
  rt.nearest = (unit: unknown, location: unknown, filter?: unknown) => {
    const near = argValue("location", location, "nearest: location");
    if (near === 0 || near > 255) throw new ScriptError("nearest: the location to be near is one of locations.*.");
    return pick("nearest", "nearest", filterOf("nearest", filter, { type: argValue("unit", unit, "nearest: unit") }), near);
  };

  rt.underMouse = (player: unknown, filter?: unknown) => {
    let within = 48;
    let rest = filter;
    if (filter !== undefined && filter !== null && typeof filter === "object" && !Array.isArray(filter) && "within" in filter) {
      const { within: w, ...others } = filter as Record<string, unknown>;
      rest = others;
      if (w !== undefined && w !== null) {
        if (typeof w !== "number" || !Number.isInteger(w) || w < 1 || w > 4096) throw new ScriptError(`underMouse: within is a distance in pixels, 1 to 4096 (32 is a tile), got ${describe(w)}.`);
        within = w;
      }
    }
    const who = onePlayer(player, "underMouse: player", 8);
    return { ...pick("underMouse", "nearest", filterOf("underMouse", rest, {})), mouse: who, within } as UnitPickValue;
  };

  /* ── What the players do ── */
  const inputValue = (ident: string, input: InputSource, boolean: boolean): InputValue => {
    const fail = (): never => { throw new ScriptError(`${ident} is what a player does while the game runs: it has no value when the script is built. Inside program(), test it in an if or assign it to a let.`); };
    return { __trigscript: "input", input, boolean, ident, valueOf: fail, toString: fail } as InputValue;
  };
  // The players who can press a key: the eight slots a person can sit in.
  const human = (v: unknown, what: string) => {
    if (collector.running) throw new ScriptError(`${what.split(":")[0]}() asks what a player does while the game runs: use it inside program().`);
    return onePlayer(v, what, 8);
  };
  const keyRead = (what: "keyPressed" | "keyHeld") => (player: unknown, key: unknown) => {
    const name = typeof key === "string" ? keyName(key) : null;
    const deaf = typeof key === "string" ? DEAF_KEYS[key.trim().toUpperCase()] : undefined;
    if (deaf) throw new ScriptError(`${what}: ${deaf}.`);
    if (!name) throw new ScriptError(`${what}: the key is one of ${KEY_NAMES.slice(0, 3).map((k) => JSON.stringify(k)).join(", ")} … "F1" … "Space", "Enter", "Escape", "Left" …; got ${describe(key)}.`);
    return inputValue(`${what}(…, ${JSON.stringify(name)})`, { source: "key", key: name, player: human(player, `${what}: player`), ...(what === "keyHeld" ? { held: true } : {}) }, true);
  };
  rt.keyPressed = keyRead("keyPressed");
  rt.keyHeld = keyRead("keyHeld");
  rt.clicked = (player: unknown, button: unknown = "left") => {
    const b = typeof button === "string" ? button.trim().toLowerCase() : "";
    if (!(MOUSE_BUTTONS as readonly string[]).includes(b)) throw new ScriptError(`clicked: the button is "left", "right" or "middle", got ${describe(button)}.`);
    return inputValue(`clicked(…, ${JSON.stringify(b)})`, { source: "click", button: b as MouseButton, player: human(player, "clicked: player") }, true);
  };
  rt.mouse = (player: unknown): MouseValue => {
    const who = human(player, "mouse: player");
    return Object.freeze({ __trigscript: "mouse" as const, x: inputValue("mouse(…).x", { source: "mouse", axis: "x", player: who }, false), y: inputValue("mouse(…).y", { source: "mouse", axis: "y", player: who }, false) });
  };
  rt.chatted = (player: unknown, pattern: unknown): ChatValue => {
    if (typeof pattern !== "string") throw new ScriptError(`chatted: the pattern is text such as "-give {n}", got ${describe(pattern)}.`);
    let parsed: ChatPattern;
    try { parsed = parseChatPattern(pattern); } catch (err) { throw new ScriptError(err instanceof Error ? err.message : String(err)); }
    const who = human(player, "chatted: player");
    const values: Record<string, InputValue> = {};
    parsed.captures.forEach((c, i) => { values[c.name] = inputValue(`chatted(…).${c.name}`, { source: "chat", pattern, capture: i, player: who }, false); });
    return Object.freeze({ __trigscript: "chat" as const, pattern: parsed, matched: inputValue("chatted(…)", { source: "chat", pattern, capture: null, player: who }, true), values: Object.freeze(values) });
  };
  /**
   * For a library: a location of the map's first 63 that the map does not use, the highest free one — the one a map
   * maker reaches for last. Asked again with the same reason, the same location. Input's own (`input.ts`) keeps clear.
   */
  rt.reserveLocation = (why: unknown): number => {
    if (typeof why !== "string" || !why.trim()) throw new ScriptError(`reserveLocation() takes the reason, which the map's requirements show: reserveLocation("fog: where each brush is made").`);
    const had = collector.reserved.get(why);
    if (had !== undefined) return had;
    const used = new Set([...names.locations.entries.map((e) => e.value), ...collector.reserved.values()]);
    for (let n = LAST_SLOT + 1; n >= 1; n--) if (!used.has(n)) { collector.reserved.set(why, n); return n; }
    throw new ScriptError(`reserveLocation("${why}"): the map uses every one of its first 63 locations; free one for it.`);
  };
  /** Build-time: a picture's ink, or each frame of a video's, as the brushes of shapes that cover it (`cover.ts`). */
  rt.cover = (picture: unknown, shapes: unknown) => {
    try { return coverValue(picture, shapes, { isVideo }); } catch (err) { throw new ScriptError(err instanceof Error ? err.message : String(err)); }
  };
  /** Build-time: clips made from nothing (`sound.ts`). */
  const built = <A extends unknown[]>(f: (...a: A) => unknown) => (...a: A) => { try { return f(...a); } catch (err) { throw new ScriptError(err instanceof Error ? err.message : String(err)); } };
  rt.tone = built(tone);
  rt.noise = built(noise);
  rt.silence = built(silence);
  rt.mixdown = built(mixdown);
  rt.together = built(together);
  rt.samples = built(makeSamples);
  rt.fm = built(fm);
  rt.pluck = built(pluck);
  rt.centerLocation = () => { throw new ScriptError("centerLocation() moves a location while the game runs: use it inside program(), as a statement — centerLocation(locations.Cursor, x, y)."); };
  /** `bounds(location)`: the four edges as cells of the game's location table, read and written where the location is now. */
  rt.bounds = (location: unknown) => {
    const n = integer(location, "bounds: location");
    if (n < 1 || n > 255) throw new ScriptError("bounds() takes one of locations.*.");
    const who = `bounds(${names.locations.entries.find((l) => l.value === n)?.keys[0] ?? `location ${n}`})`;
    return Object.freeze(Object.fromEntries(LOCATION_SIDES.map((side) => {
      const field = locationField(side), ident = `${who}.${side}`;
      const fail = (): never => { throw new ScriptError(`${ident} is where the location is while the game runs: it has no value when the script is built. Inside program(), assign it to a let, or use it in the program's own arithmetic and comparisons.`); };
      const cell: TableCell = { name: `location.${side}`, base: field.base, stride: field.stride, index: n - 1, width: 4 };
      return [side, { __trigscript: "table", cell, field, ident, valueOf: fail, toString: fail } as TableValue];
    })));
  };

  /* ── The game's tables ── */
  const tableValue = (kind: TableKind, field: TableField, index: number, ident: string, key?: number): TableValue => {
    const broodWar = field.keyed?.broodWar;
    const row = broodWar && key !== undefined && key >= broodWar.from ? { base: broodWar.base, stride: broodWar.stride, key: key - broodWar.from } : { base: field.base, stride: field.stride, key };
    const cell: TableCell = {
      name: `${kind}.${field.name}`, base: row.base, stride: row.stride, index, width: field.width,
      ...(row.key !== undefined ? { key: row.key } : {}), ...(field.bit !== undefined ? { bit: field.bit } : {}), ...(field.scale ? { scale: field.scale } : {}),
      ...(kind === "player" ? { player: true } : {}), ...(field.special && field.special !== "splash" && field.special !== "projectile" ? { special: field.special } : {}),
    };
    const fail = (): never => { throw new ScriptError(`${ident} is a value the game holds: it has no value when the script is built. Inside program(), assign to it, assign it to a let, or use it in the program's own arithmetic and comparisons.`); };
    return { __trigscript: "table", cell, field, ident, valueOf: fail, toString: fail } as TableValue;
  };
  /** `stats(x)`; the compiler adds what kind of thing `x` is, which a plain number cannot say. */
  rt.stats = (of: unknown, brand?: unknown) => {
    const kind = typeof brand === "string" ? tableOfBrand(brand) : undefined;
    if (!kind) throw new ScriptError("stats() takes a unit type, a weapon, an upgrade, a technology or a player, written where the compiler can see which: stats(units.TerranMarine), stats(P3) — inside program().");
    const index = kind === "player" ? onePlayer(of, "stats: player", 12) : integer(of, `stats: ${kind}`);
    if (index !== PlayerGroup.CurrentPlayer && index >= TABLE_SIZE[kind]) throw new ScriptError(`stats: ${kind} ${index} is past the table (0–${TABLE_SIZE[kind] - 1}).`);
    const who = `stats(${entryName(kind, index)})`;
    const out: Record<string, unknown> = {};
    for (const field of TABLE_FIELDS[kind]) {
      // (A Goliath's guns are its turret's, a type of its own: the hull's cell holds none, and the game never looks at it.)
      const at = kind === "unit" && !names.dataSet && (field.name === "groundWeapon" || field.name === "airWeapon") ? TURRET[index] ?? index : index;
      if (!field.keyed) { out[field.name] = tableValue(kind, field, at, `${who}.${field.name}`); continue; }
      const { kind: keyKind } = field.keyed;
      out[field.name] = Object.freeze(Array.from({ length: TABLE_SIZE[keyKind] }, (_, k) => tableValue(kind, field, index, `${who}.${field.name}[${entryName(keyKind, k)}]`, k)));
    }
    return Object.freeze(out);
  };
  rt.damageTable = Object.freeze(Object.fromEntries(DAMAGE_TYPES.map((t, i) => {
    const row = {};
    for (const f of TABLE_FIELDS.damage) {
      const ident = `damageTable.${t}.${f.name}`, cell = tableValue("damage", f, i, ident);
      Object.defineProperty(row, f.name, { enumerable: true, get: () => cell, set: () => { throw new ScriptError(`${ident} is written while the game runs: inside program(), program(() => { ${ident} = 150; }).`); } });
    }
    return [t, Object.freeze(row)];
  })));
  rt.defineWeapon = (given: unknown, brand?: unknown): number => {
    const example = "const frost = defineWeapon({ from: weapons.STSPhotonCannon, damage: 5 });";
    if (!collector.running) throw new ScriptError(`defineWeapon() goes at the top of a file, outside the programs: ${example}`);
    if (typeof given !== "object" || given === null) throw new ScriptError(`defineWeapon() takes what the weapon is: ${example}`);
    const { from, ...rest } = given as Record<string, unknown>;
    if (from === undefined) throw new ScriptError(`defineWeapon(): from says which weapon it starts as: ${example}`);
    let base = integer(from, "defineWeapon: from");
    if (brand !== "weapon" && brand !== "unit" && brand !== "either") throw new ScriptError("defineWeapon(): whether from is a weapon or a unit type is told by what it is typed as, and that is not known here: call it as defineWeapon({ from: … }) with one of weapons.* or units.*. For a list of them, ROWS.map((r) => defineWeapon(r)).");
    if (brand === "either") throw new ScriptError("defineWeapon(): from may be a weapon or a unit type here, and the two are told apart by what they are typed as: give it one of weapons.*, or one of units.*.");
    if (brand === "unit") {
      if (names.dataSet) throw new ScriptError(`defineWeapon(): which weapon a unit type has is not known with ${names.dataSet.name} in use: give from the weapon, one of weapons.*.`);
      const weapon = weaponOfType(base);
      if (weapon === undefined) throw new ScriptError(`defineWeapon(): ${entryName("unit", base)} has no weapon to start from: give from a weapon, one of weapons.*, or a unit type that attacks.`);
      base = weapon;
    }
    if (base >= TABLE_SIZE.weapon) throw new ScriptError("defineWeapon(): from is a weapon, and weapons.None is none.");
    for (const key of Object.keys(rest)) if (!TABLE_FIELDS.weapon.some((f) => f.name === key)) throw new ScriptError(`defineWeapon(): a weapon has no ${key}: it takes from and ${TABLE_FIELDS.weapon.map((f) => f.name).join(", ")}.`);
    const spare = names.dataSet?.spareWeapons ?? SPARE_WEAPONS, id = spare[collector.weapons.length];
    if (id === undefined) throw new ScriptError(names.dataSet && spare.length < SPARE_WEAPONS.length
      ? `defineWeapon(): ${names.dataSet.name} has weapons of its own where the game's data leaves room, which leaves room for ${spare.length} of a map's own: change one of its weapons with stats() instead.`
      : `defineWeapon(): the game has room for ${spare.length} weapons of a map's own, and this is one more.`);
    collector.weapons.push({ id, from: base, fields: Object.entries(rest).filter(([, v]) => v !== undefined), at: collector.where?.() ?? null });
    return id;
  };
  /** `memory`: each field a table cell with no index (`memory.ts`), named by its path. */
  // On the trigger level's memory(address, …) condition, which keeps its name: memory.vision.countdown.
  Object.assign(rt.memory as object, Object.fromEntries(Object.keys(MEMORY_GROUPS).map((group) => [group, Object.freeze(Object.fromEntries(
    MEMORY_FIELDS.filter((f) => f.path[0] === group).map((f) => {
      const field = memoryTableField(f);
      const ident = `memory.${field.name}`;
      const fail = (): never => { throw new ScriptError(`${ident} is a value the game holds: it has no value when the script is built. Inside program(), assign to it, assign it to a let, or use it in the program's own arithmetic and comparisons.`); };
      const cell: TableCell = { name: ident, base: field.base, stride: 0, index: 0, width: field.width };
      return [f.path[1], { __trigscript: "table", cell, field, ident, valueOf: fail, toString: fail } as TableValue];
    }),
  ))])));
  // `memory.u32[address]`: any address known when the script is built gives its cell; one worked out in the game is the compiler's to read.
  Object.assign(rt.memory as object, Object.fromEntries(([1, 2, 4] as const).map((width) => {
    const ident = `memory.u${8 * width}`;
    const fail = (): never => { throw new ScriptError(`${ident} is the game's memory: it is read and written by an address, ${ident}[0x58A364], inside program().`); };
    const cells = { __trigscript: "memoryCells", width, ident, valueOf: fail, toString: fail };
    return [`u${8 * width}`, new Proxy(cells, {
      get: (of, key) => {
        if (typeof key !== "string" || Object.hasOwn(of, key)) return Reflect.get(of, key);
        const address = Number(key), at = `${ident}[${Number.isInteger(address) ? hex(address) : key}]`;
        if (key.trim() === "" || Number.isNaN(address)) return undefined;
        if (!Number.isInteger(address) || address < 0 || address > 0xffffffff) throw new ScriptError(`${at}: an address is a whole number from 0 to 0xFFFFFFFF.`);
        if (address % width) throw new ScriptError(`${at}: ${ident} reads and writes at multiples of ${width}, and the one below this is ${hex(address - (address % width))}. ${width === 4 ? "memory.u8 takes any address, memory.u16 every second one" : "memory.u8 takes any address"}.`);
        const none = (): never => { throw new ScriptError(`${at} is a value the game holds: it has no value when the script is built. Inside program(), assign to it, assign it to a let, or use it in the program's own arithmetic and comparisons.`); };
        return { __trigscript: "memoryCell", address, width, ident: at, valueOf: none, toString: none } as MemoryCell;
      },
      set: (_of, key) => { throw new ScriptError(`${ident}[${String(key)}] is written while the game runs: inside program(), program(() => { ${ident}[${String(key)}] = 1; }).`); },
    })];
  })));
  /** `local` (B5): the cells only this computer knows, read as `memory`'s are; the compiler keeps them from the game (`local.ts`). */
  const localCell = (f: (typeof LOCAL_FIELDS)[number]): TableValue => {
    const field = memoryTableField(f);
    const ident = localName(f);
    const fail = (): never => { throw new ScriptError(`${ident} is what this computer knows while the game runs: it has no value when the script is built. Inside program(), show it, or sync() it to act on it.`); };
    const cell: TableCell = { name: ident, base: field.base, stride: 0, index: 0, width: field.width };
    return { __trigscript: "table", cell, field: { ...field, name: ident.slice("local.".length) }, ident, valueOf: fail, toString: fail } as TableValue;
  };
  rt.local = Object.freeze({
    ...Object.fromEntries([...new Set(LOCAL_FIELDS.map((f) => f.path[0]))].map((g) => {
      const fs = LOCAL_FIELDS.filter((f) => f.path[0] === g);
      return [g, fs.length === 1 && !fs[0].path[1] ? localCell(fs[0]) : Object.freeze(Object.fromEntries(fs.map((f) => [f.path[1], localCell(f)])))];
    })),
    selected: Object.freeze({ __trigscript: "selected", index: 0, ident: "local.selected" } satisfies SelectedValue),
    selectionCount: Object.freeze({ __trigscript: "selectionCount", ident: "local.selectionCount" } satisfies SelectionCountValue),
  });
  rt.select = () => { throw new ScriptError("select() changes what a player has selected while the game runs: use it inside program()."); };
  const tableNames: Record<TableKind, NameTable> = { unit: names.units, weapon: names.weapons, upgrade: names.upgrades, tech: names.techs, player: names.players, damage: { ...names.techs, object: "damageTable", entries: [] } };
  const entryName = (kind: TableKind, value: number): string => {
    const own = kind === "weapon" ? collector.weapons.find((w) => w.id === value) : undefined;
    if (own) return own.at ? `the weapon defined on line ${own.at.line}` : "a weapon of the script's";
    const t = tableNames[kind];
    const e = t.entries.find((x) => x.value === value);
    return e ? `${t.object}.${e.keys[0]}` : String(value);
  };
  rt.colors = Object.freeze({ ...PLAYER_COLORS });

  /* ── JSX: a text as elements ── */
  // After each class at the top of a file (hoist.ts#transformer): what its bodies compute when the script is built, for a
  // program that makes an instance of it.
  rt.__class = (_cls: unknown, d: { at: [number, number]; pos: number; hoisted: () => HoistedThunks }) => { collector.classes.set(`${d.at[0]}:${d.pos}`, { hoisted: d.hoisted }); };
  /**
   * A comparison of players, or a list, a Map, a Set, a Record or a switch asked for one, that runs when the script is built (hoist.ts#asksPlayer):
   * CurrentPlayer is 13 there, and no player's equal; P9 to P12 play nothing, and are never him. For a program it is asked of the player it runs for; at the top of a script nobody can say.
   */
  const player = (x: unknown): x is number => typeof x === "number" && x < 8;
  /** What is to be looked for among `all` in place of `x`: the one of them that is CurrentPlayer, where `x` is him, or 13 where they have him and `x` is that player. */
  const him = (x: unknown, all: readonly unknown[], strict: boolean, also = ""): unknown => {
    const has = all.includes(PlayerGroup.CurrentPlayer);
    if (x === PlayerGroup.CurrentPlayer ? has || !all.some(player) : !has || !player(x) || all.includes(x)) return x;
    running.asked++;
    if (running.isSelf) return x === PlayerGroup.CurrentPlayer ? all.find((p) => player(p) && running.isSelf!(p)) ?? x : running.isSelf(x as number) ? PlayerGroup.CurrentPlayer : x;
    if (strict && x === PlayerGroup.CurrentPlayer) throw unknownPlayer(also);
    return x;
  };
  const unknownPlayer = (also = ""): ScriptError => new ScriptError("Which player it runs for is known only in the game, so CurrentPlayer cannot be asked about here, where things are worked out when the script is built: ask it inside a program(), or name the player himself, P1, in place of CurrentPlayer. For a trigger() of several players, make one for each: for (const p of [P1, P2]) trigger(p, …)." + also);
  /** Which cells of a list each helper filled by the players it was given (`seen[p] = true`). */
  const filled = new WeakMap<object, Map<string, string>>();
  const nothing = (v: unknown): boolean => v === undefined || v === null || v === false || v === 0 || v === "";
  /** Whether CurrentPlayer is one more player in a list, as `given` (hoist.ts#listPlace) asks it: where he is not certain to go into triggers alone, the script may have no program. */
  const oneMore = (given: string | undefined, of: object, there: boolean, writes: boolean): boolean => {
    if (!given || running.isSelf || !Array.isArray(of)) return false;
    const [by, none, stays] = given.split("|"), cells = filled.get(of);
    const kept = (writes || none !== "") && Object.keys(of).every((k) => cells?.get(k) === by || nothing(of[Number(k)]));
    if (!kept && !(none === "said" && !there)) return false;
    running.asked++;
    if (stays) return true;
    const why = unknownPlayer(" Beside a program() he is one more player only to a helper that does nothing with the answer but make triggers, and a list with a name of its own that nothing else uses.");
    if (collector.entries.some((e) => e.kind === "program")) throw why;
    collector.oneMore ??= why;
    return true;
  };
  rt.__player = (how: string, strict: boolean, x: unknown, of: unknown, given?: string): unknown => {
    if (how === "asked") return running.asked;
    // (`a == b`: null and undefined are one there.)
    if (how === "==" && ((x ?? null) === null || (of ?? null) === null)) return (x ?? null) === (of ?? null);
    if (how === "is" || how === "==") return x === PlayerGroup.CurrentPlayer ? him(x, [of], strict) === of : him(of, [x], strict) === x;
    if (how === "case") return him(x, of as unknown[], strict);
    // (`PRICE[p]`, `START[p]`, `START.at(p)`)
    if (how.startsWith("[") || how === "at" || how === "charAt") {
      const keys = of === null || of === undefined ? [] : Object.keys(of as object).map(Number), there = keys.includes(PlayerGroup.CurrentPlayer), writes = how === "[]=";
      // (The fourteenth cell of a long list is his where a helper that was given him filled it.)
      const own = there && (hasCurrent(of as object | string) || (!running.isSelf && !!given && !!filled.get(of as object)?.has(String(PlayerGroup.CurrentPlayer)))), his = x === PlayerGroup.CurrentPlayer;
      const place = (writes && (own || !there)) || (his && !own && keys.some(player) && oneMore(given, of as object, there, writes)) ? x : him(x, own ? keys : keys.filter((k) => k !== PlayerGroup.CurrentPlayer), strict || there,
        there ? " The fourteenth cell of a long list is not taken for his. For something of his own beside the players', keep a table: const names: Partial<Record<Player, string>> = { [P1]: \"red\", [CurrentPlayer]: \"you\" }." : "");
      if (writes && given && typeof of === "object" && of) { if (!filled.has(of)) filled.set(of, new Map()); filled.get(of)!.set(String(place), given.split("|")[0]); }
      if (writes) return place;
      return how === "[]" ? (of as Record<string, unknown>)[place as number] : (of as { [m: string]: (x: unknown) => unknown })[how](place);
    }
    const list = of as { [m: string]: (x: unknown) => unknown } & Iterable<unknown>;
    return list[how](him(x, list instanceof Map ? [...list.keys()] : [...list], strict));
  };
  rt.__fn = (_fn: unknown, d: { at: [number, number]; pos: number; hoisted: () => HoistedThunks }) => { collector.functions.set(`${d.at[0]}:${d.pos}`, { hoisted: d.hoisted }); };
  rt.textColors = TEXT_COLORS;
  rt.__jsx = jsxAtBuild;
  rt.__fragment = JSX_FRAGMENT;
  rt.ui = Object.freeze({
    lines: () => { throw new ScriptError("ui.lines() shows a text in a program's lines, inside program(async () => { … }): ui.lines(P1, () => <line>…</line>)."); },
  });
  const listens = (what: string, example: string) => () => { throw new ScriptError(`on.${what}() listens while the game runs: at the top of a script, or inside program(async () => { … }): ${example}.`); };
  rt.on = Object.freeze({
    created: listens("created", "on.created(units.ZergZergling, (u) => { … })"),
    died: listens("died", "on.died({ owner: P8 }, (u) => { … })"),
    killed: listens("killed", "on.killed({ owner: P8 }, (u, by) => { … })"),
    order: listens("order", "on.order(units.ProtossHighTemplar, orders.CastPsionicStorm, (u) => { … })"),
    morphed: listens("morphed", "on.morphed(units.TerranSiegeTankSiegeMode, (u, was) => { … })"),
    attacked: listens("attacked", "on.attacked({ owner: P8 }, (u, amount, by) => { … })"),
    chat: listens("chat", "on.chat(\"-give {n}\", (p, { n }) => { … })"),
    key: listens("key", "on.key(\"F7\", (p) => { … })"),
  });
  // `on.died(…)` at the top of a script: the transformer hands the call here as a program of its own, which listens from
  // the start of the game (hoist.ts#transformer).
  rt.__listen = (body: unknown, at?: unknown) => {
    if (!isProgramDescriptor(body)) throw new ScriptError("on.…() at the top of a script is written directly, as a statement of its own.");
    if (collector.oneMore) throw collector.oneMore;
    collector.entries.push({ kind: "program", descriptor: body, options: { owners: [0], perPlayer: false }, at: isAt(at) ? at : null });
  };

  /* ── Text a program fills in ── */
  rt.name = (player: unknown) => textMark("n", onePlayer(player, "name: player", 12));
  rt.color = (player: unknown) => textMark("c", onePlayer(player, "color: player", 12));
  rt.print = (text: unknown, options?: unknown): PrintValue => {
    if (builtText(text) !== undefined) text = builtText(text);
    if (typeof text !== "string") throw new ScriptError(`print: expected text, got ${describe(text)}.`);
    let to: number = PlayerGroup.CurrentPlayer;
    let position: PrintValue["position"] = "chat";
    if (options !== undefined && options !== null) {
      if (typeof options !== "object") throw new ScriptError(`print: options is an object such as { to: P2 }, got ${describe(options)}.`);
      for (const [key, value] of Object.entries(options as Record<string, unknown>)) {
        if (key === "to") {
          to = integer(value, "print: to");
          const groups: number[] = [PlayerGroup.CurrentPlayer, PlayerGroup.AllPlayers, PlayerGroup.Force1, PlayerGroup.Force2, PlayerGroup.Force3, PlayerGroup.Force4];
          if (to >= PLAYER_SLOTS && !groups.includes(to)) throw new ScriptError(`print: to is a player (P1 … P${PLAYER_SLOTS}), CurrentPlayer, AllPlayers or a force.`);
        } else if (key === "position") {
          if (value !== "chat" && value !== "center") throw new ScriptError(`print: position is "chat" or "center", got ${describe(value)}.`);
          position = value;
        } else throw new ScriptError(`print: unknown option "${key}".`);
      }
    }
    made.n++;
    return { __trigscript: "print", text, to, position };
  };

  /* ── Programs ── */
  rt.program = (body: unknown, options?: unknown, at?: unknown) => {
    if (!isProgramDescriptor(body)) {
      throw new ScriptError(typeof body === "function"
        ? "program() takes an arrow function written directly in the call: program(() => { … })."
        : `program() takes an arrow function, got ${describe(body)}.`);
    }
    const out: ProgramOptions = { owners: [0], perPlayer: false };
    if (options !== undefined && options !== null) {
      if (typeof options !== "object") throw new ScriptError(`program: options is an object such as { owner: P2 }, got ${describe(options)}.`);
      for (const [key, value] of Object.entries(options as Record<string, unknown>)) {
        switch (key) {
          case "owner": {
            const owners = playersOf(value, "program: owner");
            if (owners.length === 0) throw new ScriptError("program: owner is a player, All Players, a force, or a list of players.");
            const groups: number[] = [PlayerGroup.AllPlayers, PlayerGroup.Force1, PlayerGroup.Force2, PlayerGroup.Force3, PlayerGroup.Force4];
            // (Players 9 to 12 are nobody at a computer, and the game runs no triggers for them.)
            for (const o of owners) if (o >= 8 && o < PLAYER_SLOTS) throw new ScriptError(`program: Player ${o + 1} runs no program: the owner is one of P1 … P8, AllPlayers or a force. A program of any of them can use what P${o + 1} owns — unitsOf(P${o + 1}), createUnit(P${o + 1}, …) — and one with no owner is the map's own.`);
            for (const o of owners) if (o >= PLAYER_SLOTS && !groups.includes(o)) throw new ScriptError(`program: the owner is a player (P1 … P8), AllPlayers, a force (players.Force1), or a list of players — the program runs once for each of them, with CurrentPlayer as that player.`);
            out.owners = [...new Set(owners)];
            out.perPlayer = out.owners.length > 1 || out.owners[0] >= PLAYER_SLOTS;
            out.owned = true;
            break;
          }
          case "name":
            if (typeof value !== "string" || !value) throw new ScriptError(`program: name is a text, got ${describe(value)}.`);
            out.name = value;
            break;
          case "comments":
          case "variableUnits":
            throw new ScriptError(`program: "${key}" was for programs built as death-counter triggers. Since TrigScript 3 a program is built by eudplib and has no triggers or death counters of its own; remove the option.`);
          default:
            throw new ScriptError(`program: unknown option "${key}".`);
        }
      }
    }
    if (collector.oneMore) throw collector.oneMore;
    collector.entries.push({ kind: "program", descriptor: body, options: out, at: isAt(at) ? at : null });
  };
  rt.random = () => { throw new ScriptError("random() is a coin toss and random(n) a number from 0 to n − 1, both made by the game: use them inside program()."); };

  /* ── Game functions ── */
  rt.game = (body: unknown): GameFunctionValue => {
    if (!isProgramDescriptor(body)) {
      throw new ScriptError(typeof body === "function"
        ? "game() takes an arrow function written directly in the call: game((p: Player, n: number) => { … })."
        : `game() takes an arrow function, got ${describe(body)}.`);
    }
    const fn = () => { throw new ScriptError("A game() function runs in the game: call it inside program() or another game() function, not when the script is built."); };
    return Object.assign(fn, { __trigscript: "gamefn" as const, descriptor: body });
  };

  return rt;
}

const isAt = (v: unknown): v is At => Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number";

/** Every name the library exports, for the declarations, the linker's globals and the printer's imports. */
export function runtimeNames(names: ScriptNames): string[] {
  const out = allTables(names).map((t) => t.object);
  for (let i = 0; i < PLAYER_SLOTS; i++) out.push(`P${i + 1}`);
  out.push("CurrentPlayer", "AllPlayers");
  out.push(...CONDITION_IDENTS.keys(), ...ACTION_IDENTS.keys(), "preserve");
  out.push("condition", "action", "memory", "damageTable", "defineWeapon", "setMemory", "disabled", "not", "trigger", "hyperTriggers", "program", "game", "random");
  out.push("seconds", "minutes", "frames", "cycles", "sleep", "nextFrame", "until", "sync", "select", "local", "start", "rose", "once", "shared", "clamp", "u32", "i32", "fixed");
  out.push(...READER_NAMES, "races", "slots", "name", "color", "print");
  out.push(...UNIT_CALL_NAMES, "colors", ...INPUT_CALL_NAMES, "bounds");
  out.push("textColors", "ui", "on", "reserveLocation", "cover", "tone", "noise", "silence", "mixdown", "together", "samples", "fm", "pluck", "__jsx", "__fragment", "__class", "__fn", "__listen", "__player");
  return out;
}
