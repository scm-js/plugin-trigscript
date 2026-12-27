/**
 * The structured level's front end: walks a `program(() => { … })` body — `let`
 * variables and records, assignments, `if` / `while` / `do` / `for` / `switch`,
 * `break` / `continue`, action statements, calls to functions declared in the body and
 * to `game()` functions from any file — and emits the IR (`ir.ts`), which
 * `python/trigscript.py` lowers to eudplib when the map is saved.
 *
 * What the language means, in the game's terms:
 *
 * - A `let` holding a number is a variable of 32 bits: signed and wrapping at its ends as
 *   `x | 0` does, a `u32` unsigned and wrapping, a `u8` / `u16` stopping at its ends
 *   (`numbers.ts` writes which into every operation); a `let` holding a boolean is a flag; a `let` holding an object literal is a record, each
 *   field a variable of its own. A `const` is computed when the script is built when it
 *   can be, and is a variable like a `let` (one the checker keeps from being reassigned)
 *   when its value needs the program's variables.
 * - Statements run in order, within one frame, until a `sleep()` or the end of the body;
 *   `while (true) { …; sleep(frames(1)); }` is a game loop running once per frame. A `for`
 *   whose start, bound and step are known when the script is built is unrolled, the loop
 *   variable a value and not a variable of the program.
 * - `if (bring(…) && x >= 3 || !flag)`: conditions are trigger conditions, comparisons
 *   of variables with constants, comparisons between variables, `&&`, `||`, `!`,
 *   `random()`, `rose()`, `once()`. `&&` and `||` short-circuit: when the right side has
 *   an effect (an edge, a call of a game function), it is lowered as control flow and
 *   only runs when the left side has not decided.
 * - `x = y + 3`, `x += y`, `x++`, `x = y * 3`, `x = y / 4`, `y % 4`, `Math.min`, `Math.max`,
 *   `Math.abs`, `clamp()`, `c ? a : b`: arithmetic over variables, each one call of
 *   eudplib's underneath.
 * - Functions declared in the body, and `game()` functions, are inlined at a call.
 *   Arguments pass by value, as in TypeScript: a parameter bound to a build-time value
 *   is that value, one bound to a variable reads that variable directly when the
 *   function never assigns it (free) and is a copy when it does. A function may return a
 *   number, a boolean or a unit, through a temp.
 * - A function met a second time is *called* instead, when it can be: one body in the
 *   built map (`Program.functions`) whose parameters are variables every call sets. It
 *   can be when it never sleeps, keeps no edge of its own (`rose` / `once`) and compiles
 *   with every parameter a variable — a parameter that reaches a field only a build-time
 *   value can fill keeps it inlined. An array reaches a function as itself, so a function
 *   that takes one is a copy an array passed. See `inline` and `settleFunctions`.
 * - A function that calls itself is a called one from the call inside itself on, whether
 *   or not anything else calls it twice (`recursion.ts` is what makes that safe). One
 *   that cannot be called — it sleeps, a parameter reaches a build-time-only field — can
 *   only be copies inside copies, which is an error sixteen deep.
 * - `if (false) …` and `while (false) …` are pruned: what is inside never runs, when the
 *   script is built or in the game.
 * - The amount of `setResources` / `setDeaths` / `setScore` / `setCountdownTimer`, the
 *   unit count of `createUnit` / `killUnitAt` / `removeUnitAt` / `giveUnits` and an
 *   action's unit type may be variables.
 * - What the players do — `keyPressed`, `clicked`, `mouse`, `chatted` — is an `input`
 *   expression; `const m = chatted(…)` and `const at = mouse(…)` are records of the
 *   program's numbers taken when the line runs (`input.ts` has what carries them).
 *
 * Everything the body reads from outside — the library's conditions and actions, the
 * script's constants and helpers — arrives as *hoisted values* (`hoist.ts`): the plan
 * numbers those expressions and the run handed back a thunk for each, called when the
 * walk reaches the expression, so where the source says `bring(P1, units.Marine, base,
 * ">=", 1)` this walker sees a condition record. A thunk that throws is reported at the
 * expression, with a note that it ran when the script was built.
 */
import type * as TS from "typescript";
import { ActionFlag, ActionType, ConditionFlag, PlayerGroup } from "../vendor/triggers";
import type { ActionRecord } from "../vendor/triggers";
import type { HoistedThunks, ProgramPlan } from "./hoist";
import { actsInGame, keepsUnit, clockCall, declarationOf, functionActs, givesUnit, madeUnit, isOnCall, isScriptClass, isScriptFunction, keepsState, libraryCallName, ON_EVENTS, scriptArrow } from "./hoist";
import { CAST_ORDERS, ORDER_NAMES } from "./orders";
import { TECH_NAMES } from "../vendor/gameNames";
import { DEAF_KEYS, KEY_NAMES, keyName, parseChatPattern, type ChatPattern, type InputSource } from "./input";
import { scriptParams } from "./api";
import { brandOfType, runsUnseen, wholeArithmetic, wholeQuotient } from "./hoist";
import { hasTextMark, isAction, isBuilder, isChat, isCondition, isDuration, isGameFunction, isGameValue, isInput, isMouse, isPrint, isRead, isReader, isTable, isTrigger, isUnitPick, isUnitQuery, made, playerColor, READ_ARITY, ScriptError, textParts, type ConditionValue, type GameFunctionValue, type InputValue, type ReadValue, type ScriptString, type TableValue, type UnitPickValue, type UnitQueryValue, isSelected, isSelectionCount, SELECTION_ADDRESS } from "./runtime";
import { cellMax } from "./tables";
import { markViewWrites, type View } from "./views";
import { DEFAULT_COLOR, EMPTY_CELL, EMPTY_COLOR, FILLED_CELL, JSX_ELEMENTS, TEXT_COLORS, colorCode } from "./jsx";
import { settleCopies } from "./params";
import { CLOSURE_CAP, countReferences, FN_BASE, makePool, type ClosurePool, type PoolMaker } from "./closures";
import { HANDLE_PARTS, Scope, TEXT_PARTS, THIS, UNIT_PARTS, type Binding, type FnValue, type Place, type RowField, type RowShape, type TypeArgs } from "./scope";
import { ACTIONS_WITH_MODIFIER, LowerError } from "./lower";
import { FIXED_MAX, FIXED_MIN, fixedRaw } from "./numbers";
import { ERROR_CODES, FIELD_AMONG, FIRST_ERROR_CLASS, I32_MAX, I32_MIN, TASK_MAX, TEXT_BYTES, U32_MAX, UNIT_FLAGS, UNIT_NUM_FIELDS, UNIT_WRITABLE, declarations, eachCall, eachStart, isOnce, programDeclarations, textHasId, type ActionVariable, type ArithOp, type ArrayDecl, type At, type BoolExpr, type Call, type CompareOp, type EventSource, type FuncDecl, type KnownFilter, type NumExpr, type Program, type Stmt, type TextExpr, type TextPart, type UnitAsk, type UnitExpr, type UnitFlag, type UnitNumField, type UnitVerb, type VarDecl } from "./ir";

/** Where the numbers that say which class a row of the object table is start (B9), in the pool's function column: apart from functions', for whoever reads the column. */
const OBJECT_TAG = 1 << 22;

/** Bindings that are there once they are made, never null or undefined: what `x !== undefined` of one is known to be. */
const PRESENT_KINDS: ReadonlySet<string> = new Set(["array", "records", "record", "grid", "lists", "texts", "hash", "keyed", "row"]);

/** The outcome of a thunk, kept so it runs once whatever asks. */
type Outcome = { ok: true; value: unknown } | { ok: false; error: unknown };
/** What an on.…() of units looks for, known when the script is built: the units, and on.order()'s order or on.killed()'s killer. */
interface EventFilter { type?: number; owner?: number; at?: number; order?: number; by?: number }

/** A body the walker can be in: a program's, or a `game()` function's from any file. */
export interface Body {
  plan: ProgramPlan;
  sf: TS.SourceFile;
  values: HoistedThunks;
  memo: Map<number, Outcome>;
  constMemo: Map<number, Outcome>;
  /** The function's name, for labels; unset for a program. */
  name?: string;
}

/** A label around the statement being walked, the loop it is of, and the jumps to it from a loop or a switch inside. */
interface LabelFrame { name: string; loop: TS.IterationStatement; jumps: (TS.BreakStatement | TS.ContinueStatement)[]; brk?: VarDecl; cont?: VarDecl }

/** The body being walked, the labels around it and what its expressions were bound to so far: what `enterBody` puts aside for `leaveBody`. */
interface Walked { body: Body; pinned: Map<TS.Node, Binding>; madeHere: Map<TS.Node, Binding | null>; labels: LabelFrame[] }

export function newBody(plan: ProgramPlan, sf: TS.SourceFile, values: HoistedThunks, name?: string): Body {
  return { plan, sf, values, memo: new Map(), constMemo: new Map(), ...(name ? { name } : {}) };
}

export interface StructuredContext {
  ts: typeof TS;
  checker: TS.TypeChecker;
  body: Body;
  owner: number;
  owners: readonly number[];
  perPlayer: boolean;
  /** The run's strings, by the local id a record's text holds: a text with name() or color() in it becomes a print. */
  strings: readonly ScriptString[];
  error(node: TS.Node, message: string, source?: "compiler" | "script"): void;
  /** The body of a `game()` function, from the value the run made for it; undefined when the compiler cannot place it. */
  resolve(fn: GameFunctionValue): Body | undefined;
  /** The body of a class at the top of one of the script's files (`hoist.ts#planClass`); undefined when there is none. */
  classBody?(cls: TS.ClassDeclaration): Body | undefined;
  /** The body of a function at the top of one of the script's files (`hoist.ts#planFunction`); undefined when there is none. */
  functionBody?(fn: TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression): Body | undefined;
  /** Closures over locals: the declarations a walk before found kept functions using, kept in environments this walk. */
  boxed?: ReadonlySet<TS.Node>;
  /** References (B9): the classes a walk before found the program keeping by reference, whose instances are rows of the object table this walk. */
  refs?: ReadonlySet<TS.ClassDeclaration>;
  /** Every class declared in the script's files, top-level or not: what a type may be an instance of. */
  classes?: readonly TS.ClassDeclaration[];
  /** Every file of the script that is part of the build: where a field of the program's may be written (`fieldWrites`). */
  files?: readonly TS.SourceFile[];
  /** How many unit type ids an event's filter may name below (`ScriptNames.unitTypes`); 65,536 when not said. */
  unitTypes?: number;
}

/** A hoisted expression threw when it was evaluated: reported at the expression, as the script's own error. */
class ValueError extends LowerError {
  readonly node: TS.Node;
  constructor(node: TS.Node, message: string) {
    super(message);
    this.node = node;
  }
}

interface Ctx {
  /** Inside a loop (or, for `break`, a switch): what the jump statements may do here. */
  canBreak?: boolean;
  canContinue?: boolean;
  /**
   * Inside an inlined function: what it returns. `instance`: it returns an instance — which one is settled as its body is walked, and kept here.
   * `finallies`: the `finally` blocks a `return` here leaves, innermost last (B4), each run before it; `inFinally`: this is one, which nothing leaves.
   */
  fn?: { kind: Kind | "text" | "void"; instance?: { name: string; made?: Binding; list?: boolean }; finallies?: TS.Block[]; inFinally?: boolean };
  /** Inside the body of a for…of over a generator, walked where a `yield` is: `break` sets this first, and the generator then leaves. */
  breakFlag?: VarDecl;
  /** The `finally` blocks a `break` or a `continue` here leaves, innermost last (B4): a loop starts with none, a switch keeps its loop's for `continue`. */
  exits?: { break: TS.Block[]; continue: TS.Block[] };
  /** Walking a `finally` block, outside any loop of its own: a `break` or `continue` here would leave it. */
  inFinally?: boolean;
}

/** The built-in classes of error a program throws: their names. */
type BuiltinError = keyof typeof ERROR_CODES;

/**
 * What a `catch (e)` takes (B4): the error in flight, copied into variables of the catch's own as the body reads it —
 * `e.message`, `e.name`, a field of its class — so that another error thrown and caught inside the catch changes none
 * of them. `entry` is the catch's first statement, filled once the whole program has been walked (`finishErrors`).
 */
interface Caught {
  name: string;
  at: At;
  label: string;
  entry: Stmt & { kind: "block" };
  /** The code of its class, for `instanceof`, `e.name` and throwing it on. */
  code?: VarDecl;
  message?: VarDecl;
  jsName?: VarDecl;
  /** The fields of its class it was read for, by `name:kind`, each the copy of the variable the error in flight keeps it in. */
  fields: Map<string, VarDecl>;
  /** Something throws it on: all of it is copied, so that it goes on whole. */
  rethrown: boolean;
}

/** The error in flight (`Program.errors`): its class's code, its message, the fields of its class by `name:kind`, the names of the classes by their code. */
interface Flight { thrown: VarDecl; message: VarDecl; fields: Map<string, VarDecl>; names: ArrayDecl }

/** The fields of a caught error, made as they are asked for: `make` gives the binding of one, or undefined for a name no error has. */
class CaughtFields extends Map<string, Binding> {
  private readonly make: (key: string) => Binding | undefined;
  constructor(make: (key: string) => Binding | undefined) { super(); this.make = make; }
  override get(key: string): Binding | undefined {
    let b = super.get(key);
    if (!b) { b = this.make(key); if (b) super.set(key, b); }
    return b;
  }
  override has(key: string): boolean { return this.get(key) !== undefined; }
}

/** What a variable of a program holds. */
type Kind = "number" | "boolean" | "unit";

const MAX_INLINE_DEPTH = 16;
/** A call of the script's own function that made actions or showed lines while the script was built, and gave none of them back. */
const LOST = "This function shows a line or makes actions, which only the program can do, but it was made when the script was built and gives nothing back: what it does would be lost. Write it as a function of its own at the top of the file and call it by its name, or as an arrow that is the one call — run: () => print(\"…\").";
const LABEL_LENGTH = 48;
/** The most iterations a `for` is unrolled to. */
export const MAX_UNROLL = 256;
/** Actions whose unit count may be a variable: doing them with n is doing them bit by bit. */
/** The actions whose text may be one made while the map is played: played 2026-09-19, each shows a string written over just before it runs. */
const MADE_TEXT_ACTIONS: ReadonlySet<number> = new Set([ActionType.SetMissionObjectives, ActionType.Transmission, ActionType.LeaderboardControl, ActionType.LeaderboardControlAt, ActionType.LeaderboardResources, ActionType.LeaderboardKills, ActionType.LeaderboardPoints, ActionType.LeaderboardGoalControl, ActionType.LeaderboardGoalControlAt, ActionType.LeaderboardGoalResources, ActionType.LeaderboardGoalKills, ActionType.LeaderboardGoalPoints, ActionType.LeaderboardGreed]);
const COUNT_ACTIONS: ReadonlySet<number> = new Set([ActionType.CreateUnit, ActionType.CreateUnitWithProperties, ActionType.KillUnitAt, ActionType.RemoveUnitAt, ActionType.GiveUnits]);

/** A value the run computed for a hoisted expression (or a parameter bound to one). */
interface Hoisted { value: unknown }

function describe(v: unknown): string {
  if (isCondition(v)) return "a condition";
  if (isAction(v)) return "an action";
  if (isTrigger(v)) return "a trigger";
  if (isDuration(v)) return "a duration";
  if (isRead(v)) return `a value the game holds (${v.ident}())`;
  if (isTable(v)) return `a value the game holds (${v.ident})`;
  if (isUnitQuery(v)) return `the units of the game (${v.ident}())`;
  if (isUnitPick(v)) return `a unit of the game (${v.ident}())`;
  if (isInput(v)) return `what a player does in the game (${v.ident})`;
  if (isMouse(v)) return "where a player's mouse is (mouse())";
  if (isChat(v)) return "what a player typed (chatted())";
  if (isPrint(v)) return "a print()";
  if (isGameFunction(v)) return "a game function";
  if (Array.isArray(v)) return "an array";
  if (typeof v === "string") return "text";
  if (typeof v === "function") return "a function";
  if (v === null || v === undefined) return String(v);
  return typeof v === "object" ? "an object" : `${typeof v} ${String(v)}`;
}

/** The player a trigger is running for, as a player number. */
const CURRENT_PLAYER = 13;
/** A view of ui.lines nothing changed is shown again after this many frames: the game's lines fade in less than six seconds. */
const REFRESH_FRAMES = 24;

/** JSX that is a text: an element, one that closes itself, or a fragment. */
type JsxNode = TS.JsxElement | TS.JsxSelfClosingElement | TS.JsxFragment;
/** A colour a piece of JSX is written in: `key` tells two apart when the script is built, `part` says it in the text. */
interface JsxColor { key: string; part: TextPart; v?: VarDecl }
/** A JSX text being lowered: its buffer, the parts not yet written, whether something was written (in the game: `started`), the colour showing. */
interface JsxBuild { buffer: string; pending: TextPart[]; written: "no" | "yes" | "maybe"; started?: VarDecl; shown: string | null; at: At; label: string }

/** JSX text between elements as React reads it: a line break and the spaces around it go, and lines with nothing else join with a space. */
function jsxWhitespace(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  if (lines.length === 1) return raw;
  return lines.map((l, i) => {
    let t = l.replace(/\t/g, " ");
    if (i > 0) t = t.trimStart();
    if (i < lines.length - 1) t = t.trimEnd();
    return t;
  }).filter((t) => t.length).join(" ");
}

/** Neighbouring pieces of written text as one. */
function mergeText(parts: TextPart[]): TextPart[] {
  const out: TextPart[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (p.kind === "text" && last?.kind === "text") out[out.length - 1] = { kind: "text", text: last.text + p.text };
    else out.push(p);
  }
  return out;
}

/** How many ids of a kind the game has: what a table keyed by that kind has a cell for. */
const KEY_DOMAINS: Record<string, { size: number; what: string }> = {
  player: { size: 12, what: "a player, P1 … P12" },
  unit: { size: 228, what: "a unit type" },
  location: { size: 256, what: "a location" },
  switch: { size: 256, what: "a switch" },
  weapon: { size: 130, what: "a weapon" },
  upgrade: { size: 61, what: "an upgrade" },
  tech: { size: 44, what: "a technology" },
};
type Keyed = Extract<Binding, { kind: "keyed" }>;
type Records = Extract<Binding, { kind: "records" }>;
type Hash = Extract<Binding, { kind: "hash" }>;
type Texts = Extract<Binding, { kind: "texts" }>;
/** The one field of the array of records an array of texts is. No field of a script can be called it. */
const TEXT_FIELD = "(text)";
/** The slots a Map or a Set over any number starts with: a power of two, as every size of it is. */
const HASH_START = 8;
/**
 * What a row is given: a value a column, and what fills the arrays and texts it holds once the row is there. `ahead`: what
 * of those is kept in a row itself, copied — for a row that takes another's place, or moves others (`rs[i] = { ...rs[i], id: 9 }`).
 */
interface RowValues { cells: Map<string, NumExpr | BoolExpr>; fill: ((of: Records, index: NumExpr) => boolean)[]; ahead?: (() => void)[]; /** Something in the literal does something: each value is worked out where it stands. */ acts?: boolean; /** What `ahead` keeps is found by a length. */ reads?: boolean }
/** Where a field's value comes from: the script has it, it is written there, or it is something of the program's. */
type FieldSource = { value: unknown } | { expr: TS.Expression } | { binding: Binding };
/** A record — and, with `cls`, an instance of a class of the program. */
type Instance = Extract<Binding, { kind: "record" }>;

/** The most cells an array of a program has: each is four bytes of the built map, twelve times over in a per-player program. */
const MAX_ARRAY = 4096;
/**
 * A list the script worked out when it was built and a program only reads (a table: `price[level]`, a video's brushes):
 * in the map as it loads, four bytes an entry, and never initialised by a trigger, so it may be far longer than an
 * array of the program. What bounds it is the build's data (the IR is packed for it, `eud.ts#serializeIr`).
 */
const MAX_TABLE = 1 << 20;
/** How many text lines the game shows at once (the UI spike, 2026-10-16). */
const TEXT_LINES = 11;
const TRUE: BoolExpr = { kind: "const", value: true };
const FALSE: BoolExpr = { kind: "const", value: false };
const num = (value: number): NumExpr => ({ kind: "const", value });
const varRef = (v: VarDecl): NumExpr => ({ kind: "var", id: v.id });
const boolRef = (v: VarDecl): BoolExpr => ({ kind: "var", id: v.id });

/** Whether a value may read an array's cells (a text's too) or its length, itself or in a call: what a store or a push before it would change. */
function readsCells(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some(readsCells);
  const o = v as Record<string, unknown>;
  return o.kind === "call" || o.kind === "textAt" || typeof o.array === "string" || Object.values(o).some(readsCells);
}
const unitRef = (v: VarDecl): UnitExpr => ({ kind: "unitVar", id: v.id });
/** A variable as the value it holds, whatever that is. */
const refOf = (v: VarDecl): NumExpr | BoolExpr | UnitExpr | TextExpr => (v.kind === "number" ? varRef(v) : v.kind === "unit" ? unitRef(v) : v.kind === "text" ? { kind: "textVar", id: v.id } : boolRef(v));
/** Whether an array has the cells it was made with, all of them its own: none that grows, no row of a table whose rows differ. */
const isFixedSize = (a: ArrayDecl): boolean => !a.dynamic && a.slice?.length === undefined;
/** Whether a value the script has is a record of a table: an object, not a list and nothing of the library's. */
const isRow = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Map) && !(v instanceof Set) && !("__trigscript" in v);
const NO_UNIT: UnitExpr = { kind: "unitNull" };
/** Whether a unit is to be worked out once however often it is read: one a call gives, or that a value of the program picks. */
const worksOnce = (u: UnitExpr): boolean => isOnce(u) || (u.kind === "pick" && u.by === "random");
/** The actions that make units. */
const MAKES_UNIT: ReadonlySet<number> = new Set([ActionType.CreateUnit, ActionType.CreateUnitWithProperties]);
/** What a value known at a call is made of besides (`allKnown`). */
const KNOWN_KINDS: ReadonlySet<string> = new Set(["const", "binary", "unary", "cast", "intrinsic", "ternary", "compare", "and", "or", "not"]);
const ORDERS: readonly string[] = ["move", "patrol", "attack"];

/** A list of the program: an array, an array of records, an array of units. */
type List = Extract<Binding, { kind: "array" | "records" | "units" }>;
type Grid = Extract<Binding, { kind: "grid" }>;
type Row = Extract<Binding, { kind: "row" }>;
type Lists = Extract<Binding, { kind: "lists" }>;
/** What a method that takes a function runs over: a list of the program, the units of the game (`unitsOf(…)`), or a list the script has. */
type Over = List | Grid | Lists | { kind: "query"; name: string; filter: KnownFilter; values: AskParts } | { kind: "values"; name: string; items: unknown[] };
/** The methods that give a list: a new one, or (`sort`, `reverse`) the one they were called on. */
/**
 * The parts of a unit query that are values of the program — `unitsOf(p)`, `{ at: spots[i] }` — as they are written, in
 * the order they are: worked out where the loop or the pick is made (`UnitFilter`).
 */
type AskParts = Partial<Record<"owner" | "at" | "near", TS.Expression>>;
/** What the arguments of each query are; `pick` for the ones that find one unit. */
const UNIT_QUERIES: Record<string, { args: ("owner" | "at" | "near" | "filter" | "known")[]; pick: boolean }> = {
  unitsAt: { args: ["at", "filter"], pick: false }, unitsOf: { args: ["owner", "filter"], pick: false }, allUnits: { args: ["filter"], pick: false },
  first: { args: ["filter"], pick: true }, randomUnit: { args: ["filter"], pick: true }, nearest: { args: ["known", "near", "filter"], pick: true }, underMouse: { args: ["known", "filter"], pick: true },
};
/** What a value of the program stands as while the query is checked: a player and a location any query takes. */
const ASK_STAND_IN = { owner: 0, at: 1, near: 1 } as const;

const LIST_MAKERS = new Set(["map", "filter", "sort", "reverse"]);
/** The methods that take a function and give a value. */
const SEARCHES = new Set(["some", "every", "find", "findLast", "findIndex", "findLastIndex", "reduce"]);

/** What a call passes for a parameter: the value a parameter that is a variable is set to, or the array (the record) the parameter stands for. */
type CallArgument = { init: NumExpr | BoolExpr | UnitExpr | TextExpr; label: string; /** The instance a method is called on, by reference (B9): the classes it may be, for its `this`. */ self?: readonly TS.ClassDeclaration[] } | { binding: Binding };

/** What a call that is not written as one hands `inline`: a method's instance, and — for `new`, a getter, a setter — the arguments, that nothing comes back, and what runs first in the body. */
interface MethodCall { /** A function kept as a value (B3): the scope it was written in, which its body sees. */ closure?: Scope | null; /** A generator, walked by a for…of: a copy of its body at each loop. */ generator?: boolean; self?: Binding; args?: readonly TS.Expression[]; nothing?: boolean; first?: (scope: Scope) => void; /** The call gives an instance: where the one it returns is kept, and the name one it makes is declared under. */ instance?: { name: string; made?: Binding }; /** What runs before the body, inside the call: the calls before this one in a chain (`v.add(w).scale(2)`), so that they run where the expression does. */ before?: Stmt[] }

/** Something a task was handed as itself: the variables and arrays it is kept in, what the script calls it, and — an instance — its class. */
interface Handed { ids: Set<string>; name: string; what: "instance" | "record" | "array" | "variable"; cls?: TS.ClassDeclaration; node: TS.Node; /** The variable could be kept in an environment instead: its declaration. */ box?: TS.Node }

/** An instance handed to a task whose class has to be kept by reference for it: at which start(), and why the class cannot be, when its fields say so. */
export interface TaskRef { node: TS.Node; name: string; cls: string; why?: string; /** Kept by reference it would compile, and lose what a field of its shares (`sharedRecord`): refused all the same. */ never?: boolean }

/** What a value of a function's parameters or result is, for a function kept as a value. */
type ValueKind = Kind | "text";

/** A function kept as a value (B3): its number, the function that is called through it, and what it takes and gives. `env`: the parameter it is handed the environment it was made in through, the environment of `envScope` (closures over locals). */
interface FnTarget { id: number; fd: FuncDecl; params: ValueKind[]; result: ValueKind | "void"; name: string; env?: VarDecl; envScope?: Scope }

/** A variable kept in an environment: its cell there, at any environment's row, and how a row's copy of it is made from another's. */
interface BoxedCell { home: Scope; at: (index: NumExpr) => Binding; copy: (to: NumExpr, from: NumExpr) => Stmt[] }

/** The function a call through a value goes through, for calls of one shape: its first parameter is the number of the function to run. */
interface Dispatcher { fd: FuncDecl; params: ValueKind[]; result: ValueKind | "void"; at: At; label: string }

/** A function at one set of arrays passed: inlined where it was first met, called from then on (`fn`), or never to be (`never` says why). */
interface FunctionSite {
  first?: { call: Call; args: CallArgument[]; /** Where the ids stood when it was met. */ born: number };
  fn?: FuncDecl;
  never?: string;
  /** Being tried as a called function right now. */
  busy?: boolean;
  /** The function that attempt is making: a call of itself met inside its body is a call of this — recursion. */
  making?: FuncDecl;
  /** What its body names from outside it, for the calls that do not walk it. */
  names?: [Binding, Scope, TS.Node][];
  /** How many inlined copies of the body are being walked right now: above zero, a call met is the function inside itself. */
  walking?: number;
}

/** Whether a node of this kind is anywhere in a piece of IR. */
function mentions(root: unknown, kind: string): boolean {
  if (Array.isArray(root)) return root.some((x) => mentions(x, kind));
  if (!root || typeof root !== "object") return false;
  const o = root as Record<string, unknown>;
  if (o.kind === kind) return true;
  return Object.values(o).some((v) => !!v && typeof v === "object" && mentions(v, kind));
}

/** What `run()` hands back: the IR, and the way back from any of its nodes to the source, for diagnostics a backend raises. */
export interface Emitted {
  program: Program;
  nodeOf(node: object): TS.Node | undefined;
  /** Declarations kept functions use that this walk did not keep in environments: walk again with them in `boxed`. */
  boxes?: TS.Node[];
  /** The variables that hold an environment (a function that calls itself may not declare one yet). */
  envVars?: ReadonlySet<string>;
  /** Classes this walk found the program needs to keep by reference that it did not: walk again with them in `refs`. */
  refs?: TS.ClassDeclaration[];
  /** Which of them a start() asked for (`keepOwn`). */
  refsForTasks?: TaskRef[];
}

/** A field of a value of the build, read as the program is lowered: a getter that refuses says why, as a call would. */
function readField(value: unknown, name: string): unknown {
  try {
    return (value as Record<string, unknown>)[name];
  } catch (err) {
    throw new LowerError(err instanceof Error ? err.message : String(err));
  }
}

export class Structured {
  private readonly c: StructuredContext;
  private readonly ts: typeof TS;
  /** The body being walked: the program's, or the game function being inlined. */
  private body: Body;
  /** The program's own body, whatever is being walked: a class's or a function's is `body` meanwhile. */
  private readonly main: Body;
  private inlineDepth = 0;
  /** An async function with no await in it (nor a for await): its name or the node to say so at; undefined for any other. */
  private neverAwaits(decl: TS.Node): TS.Node | undefined {
    const { ts } = this;
    if (!(ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl) || ts.isArrowFunction(decl) || ts.isFunctionExpression(decl)) || decl.asteriskToken || !decl.body) return undefined;
    if (!ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return undefined;
    let found = false;
    const look = (n: TS.Node): void => { if (found || (n !== decl.body && ts.isFunctionLike(n))) return; if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier)) { found = true; return; } ts.forEachChild(n, look); };
    look(decl.body);
    return found ? undefined : (decl.name ?? decl);
  }

  /** What a `yield` does in each generator a for…of is walking, innermost last. */
  private yields: ((y: TS.YieldExpression) => void)[] = [];
  /** The `start` statements so far: the next one's number is one more. */
  private taskCount = 0;
  /** The views of `ui.lines` in the program: their flags, and what puts each text together. */
  private readonly views: View[] = [];
  /** The variables of parameters that are handed a variable and never assigned: copies, which `settleCopies` takes away where nothing shows. */
  private readonly copiedArgs = new Set<string>();
  /** The inline depth at which the next call is a task's (`start(wave(n))`): its parameters are copies of the arguments, never the caller's variables. */
  private copyArgsAt = -1;
  /** That call: one made on the way to it — `start(new Wave(n).run())`, a getter's — is not the task. */
  private startedCall: TS.Expression | null = null;
  /** What the start() being walked hands its task as itself, not as a copy: settled once the program is walked (`checkTasks`). */
  private handing: Handed[] = [];
  private readonly handedTo = new Map<number, Handed[]>();
  /** The classes `start()` made ones kept by reference: where, for what, and what in one cannot be. */
  private readonly refsForTasks: TaskRef[] = [];
  /** What the functions of the start() that hands these over have of their own already (`ownFunction`): the same for each of them, as a variable two of them read is one. `open`: how many are being followed. */
  private readonly owned = new WeakMap<Handed[], { functions: Map<FnValue, FnValue>; taken: Map<Binding, Binding>; any: boolean; open: number }>();
  /** An async arrow given to start(), as the task has it (`ownFunction`): the scope its body is walked in, and what is handed over as it starts. */
  private captured: { closure: Scope | null; params: Call["params"] } | null = null;
  /** The arguments of a started method that several classes give bodies of their own, worked out once for all of them. */
  private readonly takenArgs = new Map<TS.Expression, (Binding | undefined)[]>();
  private scope: Scope = new Scope(null);
  /** The program's outermost scope: what an inlined function of the body closes over. */
  private readonly topScope = this.scope;
  /** The statement list being filled. */
  private out: Stmt[] = [];
  private readonly nodes = new WeakMap<object, TS.Node>();
  private nextId = 0;
  /** The functions that are called, and what is known of each function at each set of arrays passed to it. */
  private readonly functions: FuncDecl[] = [];
  private readonly sites = new Map<string, FunctionSite>();
  /** Which function of the source a call, inlined or not, is of — and why one stays inlined, for the hint on its line. */
  private readonly callees = new WeakMap<Call, TS.Node>();
  private readonly inlinedBecause = new Map<TS.Node, { why: string; name: string; at: At }>();
  private readonly declared = new Map<FuncDecl, TS.Node>();
  /** How many inlined copies of each function's body are being walked right now: how a call finds that it is inside its own function. */
  private readonly walkingBodies = new Map<TS.Node, number>();
  private readonly identities = new WeakMap<object, number>();
  private lastIdentity = 0;
  /** A function by name (a declared one, a const of the script's) as a value: one each, so that it is the same function wherever it is named. */
  private readonly fnValues = new Map<TS.Node, FnValue>();
  /** The functions kept as values (B3): each a number, and a function that is called through it. */
  private readonly targets = new Map<FnValue, FnTarget>();
  /** What a call through a value goes through: one function a shape of call, which runs the function whose number it is handed. */
  private readonly dispatchers = new Map<string, Dispatcher>();
  /** Functions given a number whose bodies are still to be walked: once the program's is, so that they see every name it declares, as JavaScript's do. */
  /** How many attempts to make a function one that is called are under way (`callable`): their errors are caught. */
  private attempts = 0;
  private readonly pendingTargets: { fn: FnValue; t: FnTarget; node: TS.Node; returned: TS.Type; typeArgs?: TypeArgs[] }[] = [];
  /** What type parameters stand for while a generic class's instance or a generic function's call is walked: innermost last. */
  private typeArgs: TypeArgs[] = [];

  /** A type parameter as what it stands for here; any other type as it is. */
  private resolveType(t: TS.Type): TS.Type {
    for (let depth = 0; depth < 8 && t.flags & this.ts.TypeFlags.TypeParameter; depth++) {
      let found: TS.Type | undefined;
      for (let i = this.typeArgs.length - 1; i >= 0 && !found; i--) found = t.symbol ? this.typeArgs[i].get(t.symbol) : undefined;
      if (!found) break;
      t = found;
    }
    return t;
  }

  /** A union's members (or the one type), each type parameter as what it stands for. */
  private membersOf(type: TS.Type): TS.Type[] {
    return (type.isUnion() ? type.types : [type]).map((t) => this.resolveType(t));
  }

  /** `fn` with these type arguments in force (none: as it is). */
  private withTypeArgs<T>(args: TypeArgs | undefined, fn: () => T): T {
    if (!args || !args.size) return fn();
    this.typeArgs.push(args);
    try { return fn(); } finally { this.typeArgs.pop(); }
  }

  /** What a generic class's type parameters are in `new C<…>(…)`, by what the checker says the instance is. */
  private classTypeArgs(cls: TS.ClassDeclaration, at: TS.Node): TypeArgs | undefined {
    return cls.typeParameters?.length ? this.typeArgsOf(cls, this.c.checker.getTypeAtLocation(at)) : undefined;
  }

  private typeArgsOf(cls: TS.ClassDeclaration, type: TS.Type): TypeArgs | undefined {
    if (!cls.typeParameters?.length) return undefined;
    const args = (type.flags & this.ts.TypeFlags.Object) && ((type as TS.ObjectType).objectFlags & this.ts.ObjectFlags.Reference) ? this.c.checker.getTypeArguments(type as TS.TypeReference) : [];
    const out: TypeArgs = new Map();
    cls.typeParameters.forEach((tp, i) => { const sym = this.c.checker.getSymbolAtLocation(tp.name); if (sym && args[i]) out.set(sym, this.resolveType(args[i])); });
    return out;
  }

  /**
   * What a generic function's type parameters are at a call (`shuffle(names)`), by the types the checker gave its
   * parameters there: one declared `T` is the argument's type, one declared `T[]` its element's.
   */
  private callTypeArgs(decl: TS.Node, call: TS.Expression): TypeArgs | undefined {
    const { ts } = this;
    const params = (decl as { typeParameters?: TS.NodeArray<TS.TypeParameterDeclaration> }).typeParameters;
    if (!params?.length || !ts.isCallExpression(call)) return undefined;
    const signature = this.c.checker.getResolvedSignature(call);
    const declared = (decl as TS.SignatureDeclaration).parameters ?? [];
    const out: TypeArgs = new Map();
    for (const tp of params) {
      const sym = this.c.checker.getSymbolAtLocation(tp.name);
      if (!sym) continue;
      declared.forEach((p, i) => {
        if (out.has(sym) || !p.type || !signature?.parameters[i]) return;
        const given = this.c.checker.getTypeOfSymbolAtLocation(signature.parameters[i], call);
        let node: TS.TypeNode = p.type;
        while (ts.isTypeOperatorNode(node)) node = node.type;
        if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === tp.name.text) out.set(sym, given);
        else if (ts.isArrayTypeNode(node) && ts.isTypeReferenceNode(node.elementType) && ts.isIdentifier(node.elementType.typeName) && node.elementType.typeName.text === tp.name.text) {
          const element = this.c.checker.getIndexTypeOfType(this.c.checker.getNonNullableType(given), ts.IndexKind.Number);
          if (element) out.set(sym, element);
        }
      });
    }
    return out;
  }

  /** The scope each function declaration of the body was written in, as its block is walked. */
  private readonly declaredIn = new Map<TS.Node, Scope>();

  /* Closures over locals (TrigScript 4): see `closures.ts`. */
  /** The declarations kept in environments in this walk, which a walk before found kept functions using. */
  private readonly boxed: ReadonlySet<TS.Node>;
  /** Those this walk found that are not among them yet. */
  private readonly boxesFound = new Set<TS.Node>();
  private pool: ClosurePool | null = null;

  /* References (TrigScript 4, B9). */
  /** The classes kept by reference in this walk: their instances are rows of the object table, a reference a row. */
  private readonly refs: ReadonlySet<TS.ClassDeclaration>;
  /** Those this walk found the program needs that are not among them yet. */
  private readonly refsFound = new Set<TS.ClassDeclaration>();
  /** The object table, made when the first class kept by reference is: its columns, and each class's number in the pool's function column. */
  private objectsTable: { table: Records; tags: Map<TS.ClassDeclaration, number>; merged: Set<TS.ClassDeclaration>; columns: Set<string> } | null = null;
  /** The variable holding the environment of a run of each scope that keeps variables in one. */
  private readonly scopeEnv = new Map<Scope, VarDecl>();
  /** What each such scope keeps, for a loop's copy of its variables at each turn. */
  private readonly scopeCells = new Map<Scope, BoxedCell[]>();
  /** Scopes whose environment has been made (the make emitted). */
  private readonly envMade = new Set<Scope>();
  /**
   * Where the code runs somewhere other than the scope above it says: the top scope of a function kept as a value (it
   * runs later, handed the environment it was made in) and a function inlined there that was written outside it. `expr`
   * is the environment of `env` as reached from inside.
   */
  private readonly envBoundaries = new Map<Scope, { expr: NumExpr; env: Scope | null }>();
  private readonly boxedCells = new WeakMap<Binding, BoxedCell>();
  /** Copies into environments of parameters bound before their function's body is walked: made where it starts. */
  private readonly pendingBoxes = new Map<Scope, (() => void)[]>();
  /** What a function already made one names is being gone through, not a body walked. */
  private through = false;
  private readonly reached: { ids: Set<string>; node: TS.Node; message: string }[] = [];
  /** The top scope of the function kept as a value being walked. */
  private targetTop: Scope | null = null;
  private envUnreachable = false;

  constructor(c: StructuredContext) {
    // Generics: what the checker says a type is, a type parameter given as what it stands for in the instance or the
    // call being walked (`typeArgs`), so a kind is worked out of `T` as of `number`.
    const raw = c.checker;
    const resolve = (t: TS.Type) => this.resolveType(t);
    const RESOLVED = new Set(["getTypeAtLocation", "getTypeOfSymbolAtLocation", "getTypeOfSymbol", "getReturnTypeOfSignature", "getIndexTypeOfType", "getNonNullableType", "getAwaitedType", "getContextualType", "getTypeFromTypeNode", "getTypeOfPropertyOfType", "getBaseTypeOfLiteralType"]);
    const checker = new Proxy(raw, {
      get: (target, prop) => {
        const v = (target as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof v !== "function") return v;
        if (typeof prop === "string" && RESOLVED.has(prop)) return (...args: unknown[]) => { const out = (v as (...a: unknown[]) => TS.Type | undefined).apply(target, args); return out ? resolve(out) : out; };
        return (v as (...a: unknown[]) => unknown).bind(target);
      },
    });
    this.c = { ...c, checker };
    this.ts = c.ts;
    this.body = c.body;
    this.main = c.body;
    this.boxed = c.boxed ?? new Set();
    this.refs = c.refs ?? new Set();
  }

  run(): Emitted {
    const statements = this.body.plan.body.statements;
    const at = this.at(this.body.plan.body);
    const program: Program = { ...(this.body.name ? { name: this.body.name } : {}), owner: this.c.owner, owners: [...this.c.owners], perPlayer: this.c.perPlayer, arrays: this.arrays, body: [], at };
    this.nodes.set(program, this.body.plan.body);
    this.out = program.body;
    const hooks = { boxer: Scope.boxer, resolver: Scope.resolver, created: Scope.created };
    if (this.boxed.size) {
      Scope.boxer = (scope, decl, b) => this.boxBinding(scope, decl, b);
      Scope.resolver = (b, _found, from) => this.resolveBoxed(b, from);
      Scope.created = (scope) => this.scopeCreated(scope);
    }
    try {
      return this.runBody(program, statements, at);
    } finally {
      Scope.boxer = hooks.boxer;
      Scope.resolver = hooks.resolver;
      Scope.created = hooks.created;
    }
  }

  private runBody(program: Program, statements: readonly TS.Statement[], at: At): Emitted {
    try {
      this.declareScriptClasses(this.body.plan.root);
      this.block(statements, {}, this.topScope);
    } catch (err) {
      if (!(err instanceof LowerError)) throw err;
      this.c.error(statements[statements.length - 1] ?? this.body.plan.body, err.message);
    }
    try {
      this.walkTargets();
    } catch (err) {
      if (!(err instanceof LowerError)) throw err;
      this.c.error(statements[statements.length - 1] ?? this.body.plan.body, err.message);
    }
    this.fillDispatchers(program);
    // (A parameter that may as well be the caller's variable is: what names it by its id names that one from here on.)
    const same = settleCopies(program, this.functions, this.copiedArgs, this.views);
    for (const { ids } of [...this.reached, ...[...this.handedTo.values()].flat()]) for (const [copy, id] of same) if (ids.has(copy)) ids.add(id);
    if (this.pool) {
      for (const p of countReferences(program, this.functions, this.pool, this.poolMaker(), this.freshStores)) this.c.error(this.body.plan.body, p.message);
    }
    if (this.envUnreachable) this.c.error(statements[0] ?? this.body.plan.body, "A function kept as a value uses a variable declared after it was made: declare the variable first.");
    this.settleFunctions(program);
    this.checkReached(program);
    this.checkTasks(program);
    this.finishErrors(program);
    markViewWrites(program, this.views);
    const boxes = [...this.boxesFound].filter((d) => !this.boxed.has(d));
    const refs = [...this.refsFound].filter((c) => !this.refs.has(c));
    void at;
    return { program, nodeOf: (node) => this.nodes.get(node), ...(boxes.length ? { boxes } : {}), ...(refs.length ? { refs } : {}), ...(this.refsForTasks.length ? { refsForTasks: this.refsForTasks } : {}), ...(this.pool ? { envVars: this.pool.envVars } : {}) };
  }

  private lineOf(node: TS.Node): number {
    return this.body.sf.getLineAndCharacterOfPosition(node.getStart(this.body.sf)).line + 1;
  }

  /** "L12: while (x < 3)" — the comment a generated trigger carries; "waves.ts L12: …" inside a game function from another file. */
  private label(node: TS.Node): string {
    let text = node.getText(this.body.sf).replace(/\s+/g, " ").trim();
    const brace = text.indexOf("{");
    if (brace > 0) text = text.slice(0, brace).trim();
    if (text.length > LABEL_LENGTH) text = `${text.slice(0, LABEL_LENGTH - 1)}…`;
    const file = this.body.sf === this.c.body.sf ? "" : `${this.body.sf.fileName} `;
    return `${file}L${this.lineOf(node)}: ${text}`;
  }

  private line(node: TS.Node): number {
    return this.lineOf(node);
  }

  /** Where a node is, for the IR. */
  private at(node: TS.Node): At {
    return this.sourceOf(node);
  }

  /** Remember which source node an IR node came from, and hand the IR node back. */
  private mark<T extends object>(ir: T, node: TS.Node): T {
    this.nodes.set(ir, node);
    return ir;
  }

  private emit<T extends Stmt>(s: T, node: TS.Node): T {
    // A field written through a reference (B9) that may be none: nothing written, so that a field of none still reads 0.
    const column = s.kind === "store" ? s.array : s.kind === "storeText" ? s.addr : undefined;
    const index = s.kind === "store" || s.kind === "storeText" ? s.index : undefined;
    if (column && index && index.kind !== "const" && !(index.kind === "var" && this.freshRows.has(index.id)) && this.objectsTable?.columns.has(column) && (s.kind === "store" || s.kind === "storeText")) {
      this.out.push(this.mark<Stmt>({ kind: "if", cond: { kind: "compare", op: "!=", left: index, right: num(0), at: s.at, label: s.label }, then: [this.mark(s, node)], at: s.at, label: s.label }, node));
      return s;
    }
    this.out.push(this.mark(s, node));
    return s;
  }

  /** A statement list filled by `fill`, handed back. */
  private collect(fill: () => void): Stmt[] {
    const saved = this.out;
    const list: Stmt[] = [];
    this.out = list;
    try { fill(); } finally { this.out = saved; }
    return list;
  }

  /** Every array of the program, in the order they were met; tables (lists known at build time) once per list. */
  private readonly arrays: ArrayDecl[] = [];
  private readonly tables = new Map<unknown, ArrayDecl>();
  /** A keyed object of the script as the list with gaps it is looked up in, and a Map or a Set of the script as the tables it became: once each. */
  private readonly objects = new Map<object, unknown[]>();
  private readonly collections = new Map<object, Keyed>();
  private readonly recordLists = new Map<object, Extract<Binding, { kind: "records" }>>();
  private readonly columnLists = new Map<object, (index: NumExpr) => Binding>();

  private newArray(name: string, kind: "number" | "boolean", length: number, at: At, extra: { shared?: boolean; bits?: 8 | 16; unsigned?: boolean; fixed?: boolean; values?: number[]; texts?: string[] } = {}): ArrayDecl {
    const a: ArrayDecl = { id: `${name}#${this.nextId++}`, name, kind, length, shared: extra.shared ?? false, ...(extra.bits ? { bits: extra.bits } : {}), ...(extra.unsigned ? { unsigned: true } : {}), ...(extra.fixed ? { fixed: true } : {}), ...(extra.values ? { values: extra.values } : {}), ...(extra.texts ? { texts: extra.texts } : {}), at };
    this.arrays.push(a);
    return a;
  }

  private newVar(name: string, kind: VarDecl["kind"], at: At, extra: { shared?: boolean; bits?: 8 | 16; unsigned?: boolean; fixed?: boolean; temp?: boolean; text?: "id" | "made" } = {}): VarDecl {
    const v: VarDecl = { id: `${name}#${this.nextId++}`, name, kind, shared: extra.shared ?? false, ...(extra.bits ? { bits: extra.bits } : {}), ...(extra.unsigned ? { unsigned: true } : {}), ...(extra.fixed ? { fixed: true } : {}), ...(extra.temp ? { temp: true } : {}), ...(kind === "text" ? { text: extra.text ?? "made" } : {}), at };
    if (kind === "text") this.textKinds.set(v.id, v.text ?? "made");
    if (extra.temp) this.temps.add(v.id);
    return v;
  }

  /* ── Values and bindings ── */

  private stripParens(e: TS.Expression): TS.Expression {
    while (this.ts.isParenthesizedExpression(e)) e = e.expression;
    return e;
  }

  /** Strip parentheses, `as`, `satisfies`, `!` — the wrappers that change nothing. */
  private unwrap(expr: TS.Expression): TS.Expression {
    const { ts } = this;
    for (;;) {
      // `await f()` is what f gives: an async function is inlined, and where it waits the program waits.
      if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isAwaitExpression(expr)) expr = expr.expression;
      else return expr;
    }
  }

  /** The declaration of an identifier when it is one of the body's own (a let, a parameter, a function). */
  private gameDeclaration(id: TS.Identifier): TS.Node | undefined {
    const { ts } = this;
    let decl: TS.Node | undefined = declarationOf(ts, this.c.checker, id);
    while (decl && (ts.isBindingElement(decl) || ts.isArrayBindingPattern(decl) || ts.isObjectBindingPattern(decl))) decl = decl.parent;
    return decl && this.body.plan.game.has(decl) ? decl : undefined;
  }

  /** What an identifier, or a field of a record (`p.lives`, `p["lives"]`), is bound to. */
  /** Expressions bound for the statement being walked to something else than they name: `cost[s] = 3` walked once for each field `s` may be (`fieldWrite`). */
  private pinned = new Map<TS.Node, Binding>();
  /** The arrays that are rows of a table the script has (`windowOf`). */
  private readonly windows = new Set<string>();
  /** The same of the unit whose field is written and given (`updateValue`). */
  private readonly pinnedUnits = new Map<TS.Node, UnitExpr>();

  private bindingOf(expr: TS.Expression): Binding | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    const pin = this.pinned.get(e);
    if (pin) return pin;
    // `new P(4).x`: the instance made where it is written, under no name, its fields then read as any instance's.
    if (ts.isNewExpression(e)) {
      const cls = this.classOf(e.expression);
      if (!cls || this.isRefClass(cls)) return undefined;
      // (Once a statement: an unrolled loop walks the same `new` again each turn, and makes another there.)
      if (this.madeHere.has(e)) return this.madeHere.get(e) ?? undefined;
      const made = this.instantiate(e, "(made)");
      if (made) this.madeHere.set(e, made);
      return made ?? undefined;
    }
    if (ts.isIdentifier(e)) {
      // A name taken out of a pattern (`for (const [k, v] of lost)`) is bound by its own element, not by the declaration it is part of.
      const raw = declarationOf(ts, this.c.checker, e);
      if (raw && ts.isBindingElement(raw)) { const own = this.scope.lookup(raw); if (own) return own; }
      const decl = this.gameDeclaration(e);
      return decl ? this.scope.lookup(decl) : undefined;
    }
    // `this` inside a method, a getter, a constructor: the instance it was called on.
    if (e.kind === ts.SyntaxKind.ThisKeyword) return this.scope.lookup(THIS);
    if (ts.isPropertyAccessExpression(e) && (ts.isIdentifier(e.name) || ts.isPrivateIdentifier(e.name))) {
      // `Squad.count`: a static field, which is a variable of the program's.
      const cls = this.classOf(e.expression);
      if (cls) { const field = this.memberOf(cls, (m) => ts.isPropertyDeclaration(m) && this.isStatic(m) && this.memberKey(m.name) === e.name.text); return field ? this.statics.get(field) : undefined; }
      const inner = this.unwrap(e.expression);
      // A field (not a getter: that runs the call inside it) of what a call gives.
      const field = this.c.checker.getSymbolAtLocation(e.name)?.declarations?.[0];
      const isField = !!field && (ts.isPropertyDeclaration(field) || ts.isPropertySignature(field) || ts.isPropertyAssignment(field) || ts.isShorthandPropertyAssignment(field) || ts.isParameter(field));
      // Through a reference (B9): the row it is, its cells read where the reference is now.
      const classes = this.refClasses(this.c.checker.getTypeAtLocation(e.expression));
      if (classes && !ts.isCallExpression(inner)) {
        const self = inner.kind === ts.SyntaxKind.ThisKeyword ? this.scope.lookup(THIS) : undefined;
        if (self?.kind === "record") return self.fields.get(e.name.text);
        const place = this.num(inner);
        return place ? this.refRow(place, classes, e)?.fields.get(e.name.text) : undefined;
      }
      const obj = ts.isCallExpression(inner) ? (isField ? this.madeByCall(inner) ?? undefined : undefined) : this.bindingOf(e.expression);
      return obj?.kind === "record" ? this.fieldOf(obj, e.name.text, e) : undefined;
    }
    if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)) {
      const obj = this.bindingOf(e.expression);
      return obj?.kind === "record" ? this.fieldOf(obj, e.argumentExpression.text, e) : undefined;
    }
    if (ts.isElementAccessExpression(e)) {
      // `waves[i]` of an array of records: a record whose fields are the cells at i.
      const obj = this.bindingOf(e.expression);
      if (!obj) return this.tableAt(e);
      // `grid[y]`: a row of it, which costs nothing until something needs it as an array.
      if (obj?.kind === "texts") {
        const at = this.evaluate(e.argumentExpression);
        const index = at ? (() => { const i = this.asInteger(at, e.argumentExpression); return i === null ? null : num(i); })() : this.num(e.argumentExpression);
        return index ? this.textAtIndex(obj, index) : undefined;
      }
      if (obj?.kind === "grid") return this.partOf(obj, e.argumentExpression, e);
      if (obj?.kind === "lists") {
        const h = this.evaluate(e.argumentExpression);
        const i = h ? this.asInteger(h, e.argumentExpression) : null;
        if (h && i === null) return undefined;
        if (i !== null && (i < 0 || (!obj.ptr.dynamic && i >= obj.ptr.length))) { this.c.error(e.argumentExpression, `${obj.name} has ${obj.ptr.length} row${obj.ptr.length === 1 ? "" : "s"}, 0 … ${obj.ptr.length - 1}; there is no ${obj.name}[${i}].`); return undefined; }
        const index = i !== null ? num(i) : this.num(e.argumentExpression);
        return index ? { kind: "inner", lists: obj, index } : undefined;
      }
      if (obj?.kind !== "records") return undefined;
      const index = this.rowIndex(obj, e.argumentExpression);
      return index ? this.rowOf(obj, index) : undefined;
    }
    return undefined;
  }

  /** Whether a call is of a function of the script's own that goes on with a unit it makes (`keepsUnit` in hoist.ts). */
  private goesOnWithUnit(call: TS.CallExpression): boolean {
    const fn = this.c.checker.getResolvedSignature(call)?.declaration;
    return !!fn && this.ts.isFunctionLike(fn) && !fn.getSourceFile().isDeclarationFile && keepsUnit(this.ts, this.c.checker, fn);
  }

  /** Whether a call is of a function of the script's own that changes what outlives the call (`keepsState` in hoist.ts). */
  private keepsState(call: TS.CallExpression): boolean {
    const decl = this.c.checker.getResolvedSignature(call)?.declaration;
    return !!decl && this.ts.isFunctionLike(decl) && !!(decl as TS.FunctionLikeDeclaration).body && !decl.getSourceFile().isDeclarationFile && keepsState(this.ts, this.c.checker, decl);
  }

  /** Whether a call is of a function of the script's own that makes an action and lets it go (`actsInGame` in hoist.ts). */
  private actsInGame(call: TS.CallExpression): boolean {
    const decl = this.c.checker.getResolvedSignature(call)?.declaration;
    return !!decl && this.ts.isFunctionLike(decl) && !!(decl as TS.FunctionLikeDeclaration).body && !decl.getSourceFile().isDeclarationFile && actsInGame(this.ts, this.c.checker, decl);
  }

  private varOf(expr: TS.Expression): VarDecl | undefined {
    const b = this.bindingOf(expr);
    return b?.kind === "var" ? b.v : undefined;
  }

  /**
   * The build-time value of an expression, when it has one: a hoisted expression's, a
   * parameter's bound to one, or — so that `createUnit(p, units.Zergling, count, at)`
   * works inside a function whose `p` and `count` were bound at the call — a call,
   * member access, arithmetic or template over such values, evaluated now. Undefined
   * when a variable of the program is involved, or a game function is called.
   */
  private evaluate(expr: TS.Expression, depth = 0): Hoisted | undefined {
    const { ts } = this;
    let e = expr;
    for (;;) {
      const k = this.body.plan.index.get(e);
      if (k !== undefined) return { value: this.hoistedValue(k, e) };
      if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
      else break;
    }
    if (depth > 32) return undefined;
    const sub = (x: TS.Expression) => this.evaluate(x, depth + 1);
    // (A value of the game's — a read, a table, a pick, an input — and a condition of the game, which is a record here
    // and true or false only when the map is played: nothing is worked out of either.)
    const inGame = (v: unknown): boolean => isGameValue(v) || isCondition(v);
    if (ts.isIdentifier(e)) {
      const b = this.bindingOf(e);
      if (!b && e.text === "undefined") return { value: undefined };
      // A constant of the body is no binding: its value — what a text read in the game (`readsMark` in hoist.ts) starts from.
      if (!b) {
        const decl = this.c.checker.getSymbolAtLocation(e)?.valueDeclaration;
        if (decl && ts.isVariableDeclaration(decl) && this.body.plan.consts.has(decl)) return { value: this.constValue(decl) };
      }
      return b?.kind === "value" ? { value: b.value } : undefined;
    }
    if (e.kind === ts.SyntaxKind.TrueKeyword) return { value: true };
    if (e.kind === ts.SyntaxKind.FalseKeyword) return { value: false };
    if (e.kind === ts.SyntaxKind.NullKeyword) return { value: null };
    if (ts.isNumericLiteral(e)) return { value: Number(e.text) };
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { value: e.text };
    if (ts.isPropertyAccessExpression(e)) {
      // A field of a record of the program that is known when the script is built: what on.died({ owner: P8 }, …) says of `u.owner`.
      if (ts.isIdentifier(e.expression)) {
        const r = this.bindingOf(e.expression);
        if (r?.kind === "record") { const f = r.fields.get(e.name.text); return f?.kind === "value" ? { value: f.value } : undefined; }
      }
      const obj = sub(e.expression);
      if (!obj || obj.value === null || obj.value === undefined) return undefined;
      // A field of the unit selected (\`local.selected.hp\`) is read when the map is played, as any unit's is — and so is
      // one of a unit picked (`first(…)?.hp`), which, worked out here, was the pick's own field: undefined.
      // (Nor of a unit made by a createUnit() kept when the script was built, which `unitExpr` has a word on.)
      if (isSelected(obj.value) || isSelectionCount(obj.value) || isUnitPick(obj.value) || (isAction(obj.value) && MAKES_UNIT.has(obj.value.record.type))) return undefined;
      // The length of a text with name() or color() in it is the game's (`readsMark` in hoist.ts).
      if (typeof obj.value === "string" && hasTextMark(obj.value)) return undefined;
      return { value: readField(obj.value, e.name.text) };
    }
    if (ts.isElementAccessExpression(e)) {
      const obj = sub(e.expression);
      const key = sub(e.argumentExpression);
      if (!obj || !key || obj.value === null || obj.value === undefined || inGame(key.value)) return undefined;
      if (typeof obj.value === "string" && hasTextMark(obj.value)) return undefined;
      return { value: readField(obj.value, String(key.value)) };
    }
    if (ts.isCallExpression(e)) {
      const callee = sub(e.expression);
      if (!callee || typeof callee.value !== "function" || isGameFunction(callee.value)) return undefined;
      // A function that changes what outlives the call (`keepsState`) — a closure made when the script was built, a method
      // writing its instance — would change it once, here, however often the program calls it.
      if (this.keepsState(e)) return undefined;
      // One that makes an action and lets it go (`function pay(p, n) { setResources(…); }`) gives back undefined here, and
      // the action would go nowhere: its body is walked as the program's.
      if (this.actsInGame(e) || e.arguments.some((a) => functionActs(ts, this.c.checker, a))) return undefined;
      // A unit the game makes (`const u = createUnit(…)`): made where the program gets there (`unitExpr`).
      // And one of a function that goes on with a unit it makes, wherever the function is kept.
      if (givesUnit(ts, this.c.checker, e) || this.goesOnWithUnit(e)) return undefined;
      const self = ts.isPropertyAccessExpression(e.expression) ? sub(e.expression.expression)?.value : undefined;
      const args: unknown[] = [];
      for (const a of e.arguments) {
        if (ts.isSpreadElement(a)) { const v = sub(a.expression); if (!v || !Array.isArray(v.value)) return undefined; args.push(...(v.value as unknown[])); continue; }
        const v = sub(a);
        // A read among the arguments makes the call the program's: an action with that amount, a function inlined.
        if (!v || inGame(v.value)) return undefined;
        args.push(v.value);
      }
      // A text's method over name() or color() — on one, or given one — is the game's too.
      if (typeof self === "string" && [self, ...args].some((a) => typeof a === "string" && hasTextMark(a))) return undefined;
      // stats(x): a table's index is a plain number when the script runs; its type says which table.
      if (this.isLibraryCall(e, "stats") && e.arguments.length === 1) args.push(this.brandOf(e.arguments[0]));
      try {
        const before = made.n, value = (callee.value as (...a: unknown[]) => unknown).apply(self, args);
        if (value === undefined && made.n > before && runsUnseen(this.ts, this.c.checker, e)) throw new LowerError(LOST);
        // (Math.abs of a whole number is the game's: 32 bits, so abs(−2 147 483 648) is −2 147 483 648, as `| 0` has it.)
        return { value: callee.value === Math.abs && typeof value === "number" && Number.isInteger(value) && this.brandOf(e.arguments[0]) !== "fixed" ? value | 0 : value };
      } catch (err) {
        throw new LowerError(err instanceof Error ? err.message : String(err));
      }
    }
    if (ts.isTemplateExpression(e)) {
      let out = e.head.text;
      for (const span of e.templateSpans) {
        const v = sub(span.expression);
        if (!v || inGame(v.value)) return undefined;
        out += String(v.value) + span.literal.text;
      }
      return { value: out };
    }
    // `{ to: p }` where p is known when the script is built, as a handler's player is (on.chat): an object of values.
    if (ts.isObjectLiteralExpression(e)) {
      const out: Record<string, unknown> = {};
      for (const p of e.properties) {
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) { const v = sub(p.initializer); if (!v || inGame(v.value)) return undefined; out[p.name.text] = v.value; continue; }
        if (ts.isShorthandPropertyAssignment(p)) { const v = sub(p.name); if (!v || inGame(v.value)) return undefined; out[p.name.text] = v.value; continue; }
        return undefined;
      }
      return { value: out };
    }
    if (ts.isArrayLiteralExpression(e)) {
      const out: unknown[] = [];
      for (const el of e.elements) {
        if (ts.isSpreadElement(el)) { const v = sub(el.expression); if (!v || !Array.isArray(v.value)) return undefined; out.push(...(v.value as unknown[])); continue; }
        if (ts.isOmittedExpression(el)) { out.push(undefined); continue; }
        const v = sub(el);
        if (!v) return undefined;
        out.push(v.value);
      }
      return { value: out };
    }
    if (ts.isPrefixUnaryExpression(e)) {
      const v = sub(e.operand);
      // A read has no value yet: arithmetic over it is the program's, not the script's.
      if (!v || inGame(v.value)) return undefined;
      switch (e.operator) {
        // (The negative of a whole number wraps as the game's does: −(−2 147 483 648) is −2 147 483 648 — a literal past the top is a u32 by the type.)
        case ts.SyntaxKind.MinusToken: return { value: typeof v.value === "number" && Number.isInteger(v.value) && !ts.isNumericLiteral(this.unwrap(e.operand)) && brandOfType(ts, this.c.checker, this.c.checker.getTypeAtLocation(e.operand)) !== "fixed" ? -(v.value) | 0 : -(v.value as number) };
        case ts.SyntaxKind.PlusToken: return { value: +(v.value as number) };
        case ts.SyntaxKind.TildeToken: return { value: ~(v.value as number) };
        default: return undefined;
      }
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
      // The class of every instance is known when the script is built, so this is a question the script answers.
      const b = this.bindingOf(e.left);
      const cls = this.classOf(e.right);
      // A reference (B9) that may be of several classes is the game's question, unless they all answer it alike.
      if (b?.kind === "record" && b.ref && cls) { const yes = b.ref.classes.filter((c) => this.chainOf(c).includes(cls)).length; return yes === 0 ? { value: false } : undefined; }
      return b?.kind === "record" && b.cls && cls ? { value: this.chainOf(b.cls).includes(cls) } : undefined;
    }
    // `shaded !== undefined` of an optional parameter: an array, a record or a collection the call gave is there, whatever
    // is in it (a unit is not one of these: it may be null while the game runs).
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(e.operatorToken.kind)) {
      const nothing = (x: TS.Expression) => { const u = this.unwrap(x); return u.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(u) && u.text === "undefined" && !this.bindingOf(u)); };
      const other = nothing(e.left) ? e.right : nothing(e.right) ? e.left : null;
      const b = other ? this.bindingOf(other) : undefined;
      // (Not a record that may not be there — what find() or chatted() found — nor one kept by reference.)
      if (b && PRESENT_KINDS.has(b.kind) && !(b.kind === "record" && (b.truth || b.ref))) {
        const equal = e.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || e.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken;
        return { value: !equal };
      }
    }
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) {
      // `options.width ?? 3`, `a || b`, `a && b` of values known when the script is built: as JavaScript decides them,
      // the right side only looked at when the left does not decide.
      const l = sub(e.left);
      if (!l || inGame(l.value)) return undefined;
      const k = e.operatorToken.kind;
      // Only of plain values: a condition or an action of the library is an object, and its truth is the game's.
      const v = l.value;
      const plain = v === null || v === undefined || typeof v === "number" || typeof v === "boolean" || typeof v === "string";
      if (!plain && (k !== ts.SyntaxKind.QuestionQuestionToken || isBuilder(v))) return undefined;
      const decided = k === ts.SyntaxKind.QuestionQuestionToken ? v !== null && v !== undefined : k === ts.SyntaxKind.BarBarToken ? !!v : !v;
      if (decided) return l;
      const r = sub(e.right);
      return r && !inGame(r.value) ? r : undefined;
    }
    if (ts.isBinaryExpression(e)) {
      const l = sub(e.left);
      const r = sub(e.right);
      if (!l || !r || inGame(l.value) || inGame(r.value)) return undefined;
      // A text with name() or color() in it is put together with `+` here, and compared in the game (`readsMark` in hoist.ts).
      const markIn = (v: unknown) => typeof v === "string" && hasTextMark(v);
      if ((markIn(l.value) || markIn(r.value)) && e.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
      switch (e.operatorToken.kind) {
        case ts.SyntaxKind.EqualsEqualsEqualsToken: return { value: l.value === r.value };
        case ts.SyntaxKind.ExclamationEqualsEqualsToken: return { value: l.value !== r.value };
        // (== and != as TypeScript lets them be written between two values of one type: the same as === and !==.)
        case ts.SyntaxKind.EqualsEqualsToken: return { value: l.value === r.value };
        case ts.SyntaxKind.ExclamationEqualsToken: return { value: l.value !== r.value };
      }
      const a = l.value as number;
      const b = r.value as number;
      // (Whole numbers add, subtract and multiply as the game does, in 32 bits — wrapping at the ends, or from 0 up for a
      // u32 — here as there: `i + 2147483647` for i = 1 is −2 147 483 648. A fraction on either side computes as one.)
      const bits = wholeArithmetic(ts, this.c.checker, e);
      const whole = typeof a === "number" && typeof b === "number" && Number.isInteger(a) && Number.isInteger(b) && bits !== "fraction";
      const wrap = (v: number) => (bits === "u32" ? v >>> 0 : v | 0);
      switch (e.operatorToken.kind) {
        case ts.SyntaxKind.PlusToken: return { value: whole ? wrap(a + b) : (a as unknown as string) + (b as unknown as string) };
        case ts.SyntaxKind.MinusToken: return { value: whole ? wrap(a - b) : a - b };
        case ts.SyntaxKind.AsteriskToken: return { value: whole ? wrap(Math.imul(a, b)) : a * b };
        // (Whole numbers divide as whole numbers, towards zero, here as in the game: `7 / 2` is 3, `7 / fixed(2)` 3.5. A
        // fraction on either side divides as a fraction; a divisor of 0 is left to the check that names it.)
        case ts.SyntaxKind.SlashToken: return { value: wholeQuotient(ts, this.c.checker, e) && Number.isInteger(a) && Number.isInteger(b) && b !== 0 ? Math.trunc(a / b) : a / b };
        case ts.SyntaxKind.PercentToken: return { value: a % b };
        case ts.SyntaxKind.AsteriskAsteriskToken: return { value: a ** b };
        // (A shift by 32 or more, or by a number below zero, leaves nothing but the sign, as the game's does — JavaScript would shift by the remainder.)
        case ts.SyntaxKind.LessThanLessThanToken: return { value: b >>> 0 >= 32 ? 0 : a << b };
        case ts.SyntaxKind.GreaterThanGreaterThanToken: return { value: b >>> 0 >= 32 ? (a < 0 ? -1 : 0) : a >> b };
        case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return { value: b >>> 0 >= 32 ? 0 : a >>> b };
        case ts.SyntaxKind.AmpersandToken: return { value: a & b };
        case ts.SyntaxKind.BarToken: return { value: a | b };
        case ts.SyntaxKind.CaretToken: return { value: a ^ b };
        case ts.SyntaxKind.LessThanToken: return { value: a < b };
        case ts.SyntaxKind.LessThanEqualsToken: return { value: a <= b };
        case ts.SyntaxKind.GreaterThanToken: return { value: a > b };
        case ts.SyntaxKind.GreaterThanEqualsToken: return { value: a >= b };
        default: return undefined;
      }
    }
    if (ts.isConditionalExpression(e)) {
      const c = sub(e.condition);
      if (!c || inGame(c.value)) return undefined;
      return c.value ? sub(e.whenTrue) : sub(e.whenFalse);
    }
    return undefined;
  }

  /** A thunk's outcome, computed the first time and kept — an error is thrown again at every use. */
  private force(memo: Map<number, Outcome>, k: number, thunk: () => unknown, at: TS.Node): unknown {
    let o = memo.get(k);
    if (!o) {
      const before = made.n;
      try { o = { ok: true, value: thunk() }; if (o.value === undefined && made.n > before && this.ts.isCallExpression(at) && runsUnseen(this.ts, this.c.checker, at)) o = { ok: false, error: new LowerError(LOST) }; } catch (error) { o = { ok: false, error }; }
      memo.set(k, o);
    }
    if (o.ok) return o.value;
    const err = o.error;
    const message = err instanceof Error ? err.message : String(err);
    const i = (err as { __trigscriptConst?: number } | null)?.__trigscriptConst;
    const decl = i !== undefined ? this.body.plan.constList[i] : undefined;
    // Inside a `try`, an error the script's own code threw as it was worked out — `try { total += check(9); }` with a
    // `check` that throws for 9 — is the program's, thrown where the expression stands, as JavaScript would throw it:
    // the catch takes it. (0 stands where the value would have, after the throw, which nothing reaches.)
    if (!decl && this.tries > 0 && err instanceof Error && !(err instanceof LowerError) && !(err instanceof ScriptError) && Object.hasOwn(ERROR_CODES, err.name)) {
      this.throwBuilt(err.name as BuiltinError, err.message, at);
      return 0;
    }
    if (decl?.initializer) throw new ValueError(decl.initializer, `${message} — this constant is computed when the script is built, not in the game.`);
    throw new ValueError(at, `${message} — this expression is computed when the script is built, not in the game.`);
  }

  /** A hoisted expression's value: its thunk, called the first time the walk reaches it. */
  private hoistedValue(k: number, at: TS.Node): unknown {
    return this.force(this.body.memo, k, this.body.values.h[k], at);
  }

  /** A build-time constant of the body, computed now if nothing needed it before. */
  private constValue(decl: TS.VariableDeclaration): unknown {
    const i = this.body.plan.consts.get(decl)!;
    return this.force(this.body.constMemo, i, this.body.values.c[i], decl.initializer!);
  }

  private isLibraryCall(e: TS.Expression, name: string): boolean {
    const { ts } = this;
    return ts.isCallExpression(e) && libraryCallName(ts, this.c.checker, e) === name;
  }

  /** The variable an expression that could not be hoisted depends on — for the message. */
  private blamedVariable(expr: TS.Node): string | null {
    const { ts } = this;
    let found: string | null = null;
    const walk = (n: TS.Node) => {
      if (found) return;
      if (ts.isIdentifier(n) && this.gameDeclaration(n) && this.bindingOf(n)?.kind !== "value") { found = n.text; return; }
      ts.forEachChild(n, walk);
    };
    walk(expr);
    return found;
  }

  /** Why a call of a function kept in a field or reached through a namespace, whose actions are the program's to run, is not one of the program's. */
  private keptInField(call: TS.CallExpression, callee: TS.PropertyAccessExpression): void {
    const name = callee.name.text;
    const of = this.unwrap(callee.expression), ofDecl = this.ts.isIdentifier(of) ? this.c.checker.getSymbolAtLocation(of)?.declarations?.[0] : undefined;
    if (!ofDecl || !(this.ts.isNamespaceImport(ofDecl) || this.ts.isModuleDeclaration(ofDecl))) {
      this.c.error(call, `${callee.getText()}() shows a line or makes actions, which only the program can do, and a program does not run a function kept in a field of something outside it. Write it as a function of its own at the top of the file and call it by its name (which of several: a switch), or have it return its actions.`);
      return;
    }
    this.c.error(call, `${callee.getText()}() makes actions, which only the program can run, and a program runs such a function when it calls it by its name. Import it by name (import { ${name} } from …) and call ${name}(…), or have it return its actions.`);
  }

  private notConstant(expr: TS.Expression, what: string) {
    // Date.now(), Math.random(): the plan has said what to write instead.
    if (clockCall(this.ts, this.c.checker, this.unwrap(expr))) return;
    const call = this.unwrap(expr);
    if (this.ts.isCallExpression(call) && this.ts.isPropertyAccessExpression(call.expression) && this.goesOnWithUnit(call)) { this.keptInField(call, call.expression); return; }
    const v = this.blamedVariable(expr);
    this.c.error(expr, v
      ? `${what} must be known when the script is built, but ${v} is a variable of the program. Compare or assign variables in the program's own statements instead.`
      : `${what} must be known when the script is built.`);
  }

  /* ── Statements ── */

  private block(statements: readonly TS.Statement[], ctx: Ctx, scope = new Scope(this.scope)) {
    const outer = this.scope;
    this.scope = scope;
    this.flushBoxes();
    // A function declared here sees this block's variables, as JavaScript's does.
    for (const s of statements) if (this.ts.isFunctionDeclaration(s)) this.declaredIn.set(s, scope);
    for (const s of statements) {
      try {
        this.statement(s, ctx);
      } catch (err) {
        if (!(err instanceof LowerError)) throw err;
        if (err instanceof ValueError) this.c.error(err.node, err.message, "script");
        else this.c.error(s, err.message);
      }
    }
    this.scope = outer;
  }

  /** A statement's IR, as a list of its own (a block a backend scopes). */
  private sub(s: TS.Statement, ctx: Ctx): Stmt[] {
    return this.collect(() => this.statement(s, ctx));
  }

  /** The context of the statement being walked: what a `yield` inside an expression leaves through (B4: the generator's finally blocks). */
  private ctxNow: Ctx = {};

  private statement(s: TS.Statement, ctx: Ctx) {
    const was = this.ctxNow;
    const made = this.madeHere;
    this.ctxNow = ctx;
    this.madeHere = new Map();
    try { this.statementIn(s, ctx); this.afterLabelledJumps(s, ctx); } finally { this.ctxNow = was; this.madeHere = made; }
  }

  /** What a call that gives an instance or a record gave, in the statement being walked: `v.rotate(a).x` and `.y` of the same call make it once. */
  private madeHere = new Map<TS.Node, Binding | null>();

  /** The instance or record a call gives (`v.rotate(a)`), made where the statement is, once a statement; undefined for a call that gives neither. */
  private madeByCall(e: TS.CallExpression): Binding | null | undefined {
    if (this.madeHere.has(e)) return this.madeHere.get(e);
    // A reference a call gives (B9): the call made once, its row what is read.
    const made = this.refClasses(this.c.checker.getTypeAtLocation(e)) ? this.objectOf(e) ?? null : this.instanceCall(e, "(made)");
    if (made !== undefined) this.madeHere.set(e, made);
    return made;
  }

  private statementIn(s: TS.Statement, ctx: Ctx) {
    const { ts } = this;
    // (An enum's members are values the script has: the plan made it where the build-time parts run.)
    if (ts.isEmptyStatement(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isEnumDeclaration(s)) return;
    if (ts.isClassDeclaration(s)) { this.declareClass(s); return; }
    if (ts.isVariableStatement(s)) { this.declare(s.declarationList); return; }
    if (ts.isBlock(s)) { const body = this.collect(() => this.block(s.statements, ctx)); this.emit({ kind: "block", body, at: this.at(s) }, s); return; }
    if (ts.isExpressionStatement(s)) { this.expressionStatement(s.expression); return; }
    if (ts.isIfStatement(s)) { this.ifStatement(s, ctx); return; }
    if (ts.isWhileStatement(s)) { this.whileStatement(s, ctx); return; }
    if (ts.isDoStatement(s)) { this.doStatement(s, ctx); return; }
    if (ts.isForStatement(s)) { this.forStatement(s, ctx); return; }
    if (ts.isBreakStatement(s) || ts.isContinueStatement(s)) {
      const kind = ts.isBreakStatement(s) ? "break" : "continue";
      if (s.label) {
        let frame: LabelFrame | undefined;
        for (const f of this.labels) if (f.name === s.label.text) frame = f;
        if (!frame) { this.c.error(s, `${kind} ${s.label.text} names a loop this one is not inside.`); return; }
        // A jump to the loop it is directly in is a plain one; from deeper, a flag of the label's, and out a level at a time.
        if (!this.labelDirect(s)) {
          const flag = kind === "break" ? frame.brk! : frame.cont!;
          this.emit({ kind: "assignBool", target: flag.id, value: TRUE, at: this.at(s), label: this.label(s) }, s);
          this.jump("break", ctx, s);
          return;
        }
      }
      this.jump(kind, ctx, s);
      return;
    }
    if (ts.isLabeledStatement(s)) { this.labelled(s, ctx); return; }
    if (ts.isReturnStatement(s)) { this.returnStatement(s, ctx); return; }
    if (ts.isSwitchStatement(s)) { this.switchStatement(s, ctx); return; }
    if (ts.isForOfStatement(s)) { this.forOfStatement(s, ctx); return; }
    if (ts.isForInStatement(s)) { this.c.error(s, "for…in is not supported in a program; for…of over a list known when the script is built is unrolled."); return; }
    if (ts.isThrowStatement(s)) { this.throwStatement(s); return; }
    if (ts.isTryStatement(s)) { this.tryStatement(s, ctx); return; }
    this.c.error(s, "This statement is not supported in a program.");
  }

  /** A `break` or a `continue` of the loop (or, for `break`, the switch) it is in: out through the finally blocks it leaves, the innermost first. */
  private jump(kind: "break" | "continue", ctx: Ctx, s: TS.Node) {
    if (ctx.inFinally && (kind === "break" ? !ctx.canBreak : !ctx.canContinue)) { this.c.error(s, `A finally block cannot ${kind} out of it, because it also runs when an error is thrown. Set a variable instead, and test it after the try statement.`); return; }
    if (kind === "break" ? !ctx.canBreak : !ctx.canContinue) { this.c.error(s, `${kind} outside a loop.`); return; }
    const through = (kind === "break" ? ctx.exits?.break : ctx.exits?.continue) ?? [];
    for (let i = through.length - 1; i >= 0; i--) this.finallyBody(through[i], ctx.fn);
    if (kind === "break" && ctx.breakFlag) this.emit({ kind: "assignBool", target: ctx.breakFlag.id, value: TRUE, at: this.at(s), label: this.label(s) }, s);
    this.emit({ kind, at: this.at(s), label: this.label(s) }, s);
  }

  /**
   * The labels around the statement being walked (`outer: for …`). A `break outer` or a `continue outer` from a loop or a
   * switch inside the labelled loop sets the label's flag and breaks out of where it is; after each loop or switch it
   * leaves, the flag is tested and broken out of again, until the labelled loop's own body, where it breaks or continues
   * that loop and the flag is cleared. `brk` and `cont` are made only when such a jump is there.
   */
  private labels: LabelFrame[] = [];

  /** The loop or switch a statement is in (`loops` false: the loop), within its function; a label is passed through. */
  private enclosing(n: TS.Node, loops = false): TS.Node | undefined {
    const { ts } = this;
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isIterationStatement(p, false) || (!loops && ts.isSwitchStatement(p))) return p;
      if (ts.isFunctionLike(p) || ts.isClassLike(p) || ts.isSourceFile(p)) return undefined;
    }
    return undefined;
  }

  /** The loop a labelled statement labels: the statement under its labels (`a: b: for …`). */
  private labelTarget(s: TS.LabeledStatement): TS.Statement {
    let inner: TS.Statement = s.statement;
    while (this.ts.isLabeledStatement(inner)) inner = inner.statement;
    return inner;
  }

  /** Whether a labelled jump is to the loop it is directly in: `break` with no loop or switch between, `continue` with no loop. */
  private labelDirect(s: TS.BreakStatement | TS.ContinueStatement): boolean {
    let named: TS.Node | undefined = s.parent;
    while (named && !(this.ts.isLabeledStatement(named) && named.label.text === s.label!.text)) named = named.parent;
    if (!named) return false;
    return this.enclosing(s, this.ts.isContinueStatement(s)) === this.labelTarget(named as TS.LabeledStatement);
  }

  private labelled(s: TS.LabeledStatement, ctx: Ctx) {
    const { ts } = this;
    const loop = this.labelTarget(s);
    if (!ts.isIterationStatement(loop, false)) { this.c.error(s.label, "Only a loop can have a label: outer: for (…) { … break outer; }. To leave a block early, move it into a function and return from it."); return; }
    const jumps: (TS.BreakStatement | TS.ContinueStatement)[] = [];
    const scan = (n: TS.Node): void => {
      if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
      if ((ts.isBreakStatement(n) || ts.isContinueStatement(n)) && n.label?.text === s.label.text && !this.labelDirect(n)) jumps.push(n);
      // A label of the same name inside names its own loop.
      if (ts.isLabeledStatement(n) && n !== s && n.label.text === s.label.text) return;
      ts.forEachChild(n, scan);
    };
    scan(s.statement);
    const at = this.at(s), label = this.label(s);
    const frame: LabelFrame = { name: s.label.text, loop, jumps };
    if (jumps.some((j) => ts.isBreakStatement(j))) { frame.brk = this.newVar(`(break ${frame.name})`, "boolean", at); this.emit({ kind: "declare", decl: frame.brk, init: FALSE, at, label }, s); }
    if (jumps.some((j) => ts.isContinueStatement(j))) { frame.cont = this.newVar(`(continue ${frame.name})`, "boolean", at); this.emit({ kind: "declare", decl: frame.cont, init: FALSE, at, label }, s); }
    this.labels.push(frame);
    try { this.statement(loop, ctx); } finally { this.labels.pop(); }
  }

  /** After a loop or a switch inside labelled loops: a labelled jump out of it goes on out, or, in the labelled loop's own body, does what it says. */
  private afterLabelledJumps(s: TS.Statement, ctx: Ctx) {
    const { ts } = this;
    if (!this.labels.length || !(ts.isIterationStatement(s, false) || ts.isSwitchStatement(s))) return;
    const inside = (j: TS.Node) => { for (let p: TS.Node | undefined = j.parent; p; p = p.parent) if (p === s) return true; return false; };
    const near = this.enclosing(s);
    const at = this.at(s), label = this.label(s);
    for (const f of this.labels) {
      if (f.loop === s) continue;
      const out = f.jumps.filter(inside);
      if (!out.length) continue;
      const brk = out.some((j) => ts.isBreakStatement(j)) ? f.brk : undefined;
      const cont = out.some((j) => ts.isContinueStatement(j)) ? f.cont : undefined;
      if (near === f.loop) {
        for (const [flag, kind] of [[brk, "break"], [cont, "continue"]] as const) {
          if (!flag) continue;
          const then = this.collect(() => { this.emit({ kind: "assignBool", target: flag.id, value: FALSE, at, label }, s); this.jump(kind, ctx, s); });
          this.emit({ kind: "if", cond: { kind: "var", id: flag.id }, then, at, label }, s);
        }
      } else {
        const flags = [brk, cont].filter((x): x is VarDecl => !!x).map((x): BoolExpr => ({ kind: "var", id: x.id }));
        const cond: BoolExpr = flags.length === 1 ? flags[0] : { kind: "or", items: flags };
        this.emit({ kind: "if", cond, then: this.collect(() => this.jump("break", ctx, s)), at, label }, s);
      }
    }
  }

  /** `return ITEMS[n]`: the row it is as the function returns, whatever the index becomes afterwards. */
  private givenRow<T extends Binding | null | undefined>(made: T, at: TS.Node): T {
    return made?.kind === "record" ? this.atOnePlace(made, at) as T : made;
  }

  private returnStatement(s: TS.ReturnStatement, ctx: Ctx) {
    if (!ctx.fn) {
      // `if (!raider) return;` at the top of a program: the program ends there, for good.
      if (s.expression) { this.c.error(s.expression, "A program cannot return a value. Use return; on its own to end it."); return; }
      this.emit({ kind: "return", at: this.at(s), label: this.label(s) }, s);
      return;
    }
    const { fn } = ctx, { ts } = this;
    if (fn.inFinally) { this.c.error(s, "A finally block cannot return, because it also runs when an error is thrown. Return after the try statement instead."); return; }
    if (fn.finallies?.length) { this.returnThrough(s, ctx); return; }
    if (fn.instance || (fn.kind === "void" && s.expression && this.classOfType(this.c.checker.getTypeAtLocation(s.expression)))) {
      // `return this`, `return new Wave(n)`, `return other`: which instance the call gives, settled here. A call that does nothing with it only leaves.
      if (fn.instance?.list && s.expression) {
        // `return xs`: the array the call gives, one of the function's own or one it was handed; every return the same one.
        const given = this.unwrap(s.expression);
        const made = ts.isArrayLiteralExpression(given) ? this.returnedArray(given, fn.instance.name) : ts.isCallExpression(given) ? this.listOf(given) ?? this.instanceCall(given, fn.instance.name) : this.bindingOf(given);
        if (!made || !Structured.LIST_KINDS.has(made.kind)) { if (made !== null) this.c.error(s.expression, "A function can return only an array it created (const xs: number[] = []; …; return xs), an array literal, or an array passed to it."); return; }
        if (fn.instance.made && fn.instance.made !== made) { this.c.error(s, "Every return of this function has to give the same array: which one a call gives is settled when the script is built. Fill one array and return it."); return; }
        fn.instance.made = made;
        this.emit({ kind: "return", at: this.at(s), label: this.label(s) }, s);
        return;
      }
      if (fn.instance && s.expression) {
        const given = this.unwrap(s.expression);
        const made = this.givenRow(this.madeInstance(given, fn.instance.name), given);
        if (made?.kind !== "record") { if (made !== null) this.c.error(s.expression, "A function gives a record or an instance it made (return { x, y }, return new Wave(…)), itself (return this), or one it was handed."); return; }
        if (fn.instance.made && fn.instance.made !== made && made.cls && this.needRef(this.instanceClasses(this.c.checker.getTypeAtLocation(s.expression)) ?? [made.cls])) { this.c.error(s, "This function gives one instance or another: their class is kept by reference."); return; }
        if (fn.instance.made && fn.instance.made !== made) { this.c.error(s, "Every return of this function must give the same instance, because which one a call returns is decided when the script is built. Return the index of a row in an array instead, and let the caller read the row."); return; }
        fn.instance.made = made;
      }
      this.emit({ kind: "return", at: this.at(s), label: this.label(s) }, s);
      return;
    }
    if (fn.kind === "void") {
      if (s.expression) {
        // An expression-bodied game function returning an action: the action runs.
        const h = this.evaluate(s.expression);
        const made = this.unwrap(s.expression);
        if (h && (isAction(h.value) || (Array.isArray(h.value) && h.value.every(isAction)))) this.hoistedStatement(made, h);
        else if (this.isCreateUnit(made)) this.callStatement(made);
        else { this.c.error(s.expression, "This function returns nothing the game can hold: a function returns a number or a boolean."); return; }
      }
      this.emit({ kind: "return", at: this.at(s), label: this.label(s) }, s);
      return;
    }
    if (!s.expression) {
      this.c.error(s, `The function returns a ${fn.kind}; return one here.`);
      return;
    }
    if (fn.kind === "number") {
      const value = this.num(s.expression);
      if (!value) return;
      this.emit({ kind: "return", value, at: this.at(s), label: this.label(s) }, s);
    } else if (fn.kind === "unit") {
      // `return n > 2 ? createUnit(…) : null`: the one of the two the program gets to.
      const chosen = this.unwrap(s.expression);
      if (ts.isConditionalExpression(chosen) && !this.evaluate(chosen.condition)) {
        const cond = this.bool(chosen.condition);
        const arm = (x: TS.Expression) => this.collect(() => { const value = this.unitExpr(x); if (value) this.emit({ kind: "return", value, at: this.at(x), label: this.label(x) }, x); });
        this.emit({ kind: "if", cond, then: arm(chosen.whenTrue), else: arm(chosen.whenFalse), at: this.at(s), label: this.label(s) }, s);
        return;
      }
      const value = this.unitExpr(s.expression);
      if (value) this.emit({ kind: "return", value, at: this.at(s), label: this.label(s) }, s);
    } else if (fn.kind === "text") {
      const value = this.text(s.expression);
      if (value) this.emit({ kind: "return", value, at: this.at(s), label: this.label(s) }, s);
    } else {
      const value = this.boolValue(s.expression);
      this.emit({ kind: "return", value, at: this.at(s), label: this.label(s) }, s);
    }
  }

  /* ── Errors (B4) ── */

  /** The error in flight, made when the program first throws or catches; null while it does neither. */
  private flight: Flight | null = null;
  /** The program's classes of error that something throws, each with its code. */
  private readonly errorCodes = new Map<TS.ClassDeclaration, number>();
  /** What a caught error's record is: `instanceof`, `e.name` and `throw e` look it up here. */
  private readonly caughtRecords = new WeakMap<Binding, Caught>();
  /** The texts of the classes' names as `e.name` gives them, by code; made when a catch first reads `e.name`. */
  private jsNames: ArrayDecl | null = null;
  /** What is filled in once the whole program has been walked, when every class that is thrown and every field is known. */
  private readonly errorFills: (() => void)[] = [];
  /** Each `throw` of a new error, for its `stack` — made there only when a catch reads one: the name, and where. */
  private readonly stackSites: { block: Stmt & { kind: "block" }; name: string; at: At; label: string }[] = [];
  private stackRead = false;
  /** The same for what a finally puts aside, after the others: those may still add a field to the error in flight. */
  private readonly keepFills: (() => void)[] = [];
  /** Each `await t` of a task: what it fills in once the program is known to throw — a mark that it waits, and the task's error thrown on. */
  /** The `sync()` slots of this program, 0, 1, …; the compiler numbers them across programs afterwards (`numberSyncSlots`). */
  private syncSlots = 0;
  private readonly awaitedTasks: { h: VarDecl; watch: Stmt & { kind: "block" }; check: Stmt & { kind: "block" }; at: At; label: string }[] = [];
  /** What an error leaving a statement has to undo on its way (a loop through a Map counted out): put in a `try` once the program is known to throw. */
  private readonly unwinds: { held: Stmt & { kind: "block" }; cleanup: Stmt[] }[] = [];
  /** The `try` around each handler of an event that runs within the frame: a block again when the program throws nothing. */
  private readonly guards: Stmt[] = [];

  private flightOf(at: TS.Node): Flight {
    if (this.flight) return this.flight;
    const where = this.at(at);
    const thrown = this.newVar("(error thrown)", "number", where, { shared: true });
    const message = this.newVar("(error message)", "text", where, { shared: true, text: "made" });
    const names = this.newArray("(error classes)", "number", 1, where, { shared: true, values: [0] });
    names.texts = ["Error"];
    return (this.flight = { thrown, message, fields: new Map(), names });
  }

  /** The variable the error in flight keeps a field of its class in: one for each name and kind, whichever class it is of. */
  private flightField(key: string, kind: VarDecl["kind"], at: At): VarDecl {
    const f = this.flight!;
    const k = `${key}:${kind}`;
    let v = f.fields.get(k);
    if (!v) { v = this.newVar(`(error ${key})`, kind, at, { shared: true }); f.fields.set(k, v); }
    return v;
  }

  /** "RangeError: too far", or the name alone when the message is empty: what JavaScript writes an error as. */
  private errorText(name: TextExpr, message: TextExpr, at: At, label: string): TextExpr {
    const rest: TextExpr = { kind: "textTernary", cond: { kind: "compare", op: ">", left: { kind: "textLength", of: message, at, label }, right: num(0), at, label }, whenTrue: { kind: "template", parts: [{ kind: "text", text: ": " }, { kind: "value", text: message }], at, label }, whenFalse: { kind: "text", text: "" }, at, label };
    return { kind: "template", parts: [{ kind: "value", text: name }, { kind: "value", text: rest }], at, label };
  }

  /** `to = from`, whatever the two hold. */
  private copyOf(to: VarDecl, from: VarDecl, at: At, label: string): Stmt {
    switch (to.kind) {
      case "number": return { kind: "assign", target: to.id, value: varRef(from), at, label };
      case "boolean": return { kind: "assignBool", target: to.id, value: boolRef(from), at, label };
      case "unit": return { kind: "assignUnit", target: to.id, value: unitRef(from), at, label };
      default: return { kind: "assignText", target: to.id, value: { kind: "textVar", id: from.id }, at, label };
    }
  }

  /** `Error`, `RangeError` or `TypeError` of the language, when the expression names one. */
  private builtinError(expr: TS.Expression): BuiltinError | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (!ts.isIdentifier(e) || !Object.hasOwn(ERROR_CODES, e.text)) return undefined;
    const decl = this.c.checker.getSymbolAtLocation(e)?.declarations?.[0];
    const sf = decl?.getSourceFile();
    return sf && (sf.hasNoDefaultLib || /(^|\/)lib(\.[^/]*)?\.d\.ts$/.test(sf.fileName)) ? (e.text as BuiltinError) : undefined;
  }

  /** The built-in class a class's own `extends` names: `class OutOfGold extends Error`. */
  private extendsBuiltin(cls: TS.ClassDeclaration): BuiltinError | undefined {
    const clause = cls.heritageClauses?.find((h) => h.token === this.ts.SyntaxKind.ExtendsKeyword)?.types[0];
    return clause ? this.builtinError(clause.expression) : undefined;
  }

  /** The built-in class of error a class is one of, through what it extends; undefined for a class that is not an error. */
  private builtinBase(cls: TS.ClassDeclaration): BuiltinError | undefined {
    for (const c of this.chainOf(cls)) { const b = this.extendsBuiltin(c); if (b) return b; }
    return undefined;
  }

  private errorCode(cls: TS.ClassDeclaration): number {
    let code = this.errorCodes.get(cls);
    if (code === undefined) { code = FIRST_ERROR_CLASS + this.errorCodes.size; this.errorCodes.set(cls, code); }
    return code;
  }

  /** What `e.name` is for an error of a class: the `name` it gives itself (`name = "OutOfGold"`, `this.name = …` in its constructor), else what it extends gives, as JavaScript has it. */
  private errorName(cls: TS.ClassDeclaration): string {
    const { ts } = this;
    for (const c of this.chainOf(cls)) {
      for (const m of c.members) {
        if (ts.isPropertyDeclaration(m) && !this.isStatic(m) && this.memberKey(m.name) === "name" && m.initializer && ts.isStringLiteralLike(m.initializer)) return m.initializer.text;
        if (ts.isConstructorDeclaration(m) && m.body) {
          for (const st of m.body.statements) {
            const x = ts.isExpressionStatement(st) ? st.expression : undefined;
            if (x && ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(x.left) && x.left.expression.kind === ts.SyntaxKind.ThisKeyword && x.left.name.text === "name" && ts.isStringLiteralLike(x.right)) return x.right.text;
          }
        }
      }
    }
    return this.builtinBase(cls) ?? "Error";
  }

  /**
   * What `super(message)` of a class that extends `Error` makes, and `new OutOfGold("…")` of one with no constructor: the
   * instance's `message` — the text handed over, or nothing — and its `name`.
   */
  private errorFields(self: Instance, message: TS.Expression | undefined, name: string, at: TS.Node): boolean {
    const where = this.at(at), label = this.label(at);
    if (this.onRow.has(self)) { this.c.error(at, "Create an error where you throw it (throw new OutOfGold(…)). Errors cannot be stored in an array."); return false; }
    const text = message ? this.text(message) : { kind: "text" as const, text: "" };
    if (!text) return false;
    const m = this.newVar(`${name}.message`, "text", where, { text: "made" });
    this.emit({ kind: "declare", decl: m, init: text, at: where, label }, at);
    self.fields.set("message", { kind: "var", v: m });
    const n = this.newVar(`${name}.name`, "text", where, { text: "made" });
    this.emit({ kind: "declare", decl: n, init: { kind: "text", text: self.cls ? this.errorName(self.cls) : "Error" }, at: where, label }, at);
    self.fields.set("name", { kind: "var", v: n });
    return true;
  }

  /** The kind of a field that a class of error declares under that name, in any class of error the program has; undefined when none does. */
  private errorFieldKind(key: string): VarDecl["kind"] | undefined {
    const { ts } = this;
    for (const cls of this.classBodies.keys()) {
      if (!this.builtinBase(cls)) continue;
      for (const m of cls.members) {
        const node = ts.isPropertyDeclaration(m) && !this.isStatic(m) && this.memberKey(m.name) === key ? m.name
          : ts.isConstructorDeclaration(m) ? m.parameters.find((p) => ts.getModifiers(p)?.length && ts.isIdentifier(p.name) && p.name.text === key)?.name : undefined;
        if (!node) continue;
        const type = this.c.checker.getTypeAtLocation(node);
        if (this.isTextType(type)) return "text";
        const kind = this.kindOf(type);
        if (kind) return kind;
      }
    }
    return undefined;
  }

  /** A field of a caught error as the catch's body asks for it: a copy of its own, made at the catch's start. */
  private caughtField(caught: Caught, key: string): Binding | undefined {
    const at = caught.at;
    if (key === "message") return { kind: "var", v: (caught.message ??= this.newVar(`${caught.name}.message`, "text", at, { text: "made" })) };
    if (key === "name") {
      caught.code ??= this.newVar(`${caught.name} (class)`, "number", at);
      return { kind: "var", v: (caught.jsName ??= this.newVar(`${caught.name}.name`, "text", at, { text: "made" })) };
    }
    if (key === "stack") this.stackRead = true;
    const kind = key === "stack" ? "text" : this.errorFieldKind(key);
    if (!kind) return undefined;
    const k = `${key}:${kind}`;
    let v = caught.fields.get(k);
    if (!v) { v = this.newVar(`${caught.name}.${key}`, kind, at); caught.fields.set(k, v); }
    return { kind: "var", v };
  }

  /**
   * `e.describe()`, `e.short` of a caught error: the method or getter of the class the error is, which is known only while
   * the map is played. Every class of error it may be (the type `instanceof` narrowed `e` to, and what extends it) is
   * asked for the member; when they all have the same one it is inlined, `this` the caught error, and when they do not,
   * each is, behind a test of the error's code. Undefined when `e` is no caught error, or no class has the member.
   */
  private caughtMember(call: TS.Expression, access: TS.PropertyAccessExpression, getter: boolean): Call | null | undefined {
    const { ts } = this;
    const self = this.bindingOf(access.expression);
    const caught = self && this.caughtRecords.get(self);
    if (!self || !caught) return undefined;
    const name = access.name.text;
    const pick = (m: TS.ClassElement) => !this.isStatic(m) && (getter ? ts.isGetAccessorDeclaration(m) : ts.isMethodDeclaration(m)) && this.memberKey(m.name) === name;
    const narrowed = this.classOfType(this.c.checker.getTypeAtLocation(access.expression));
    const groups = new Map<TS.ClassElement, TS.ClassDeclaration[]>();
    for (const cls of this.classBodies.keys()) {
      if (!this.builtinBase(cls) || (narrowed && !this.chainOf(cls).includes(narrowed))) continue;
      const m = this.memberOf(cls, pick);
      if (m) groups.set(m, [...(groups.get(m) ?? []), cls]);
    }
    if (!groups.size) return undefined;
    const make = (m: TS.ClassElement): Call | undefined => {
      const owner = m.parent as TS.ClassDeclaration;
      const target = this.classBodies.get(owner) ?? this.body;
      const full = `${this.className(owner)}.${name}`;
      if (getter) return this.inline(call, [], (m as TS.GetAccessorDeclaration).body, target, full, m, { self, args: [] });
      const method = m as TS.MethodDeclaration;
      if (!method.body) { this.c.error(call, `${full} has no body here: it is abstract.`); return undefined; }
      return this.inline(call, method.parameters, method.body, target, full, method, { self });
    };
    if (groups.size === 1) return make([...groups.keys()][0]) ?? null;
    const at = this.at(call), label = this.label(call);
    const code = (caught.code ??= this.newVar(`${caught.name} (class)`, "number", caught.at));
    const made = [...groups].map(([m, classes]) => ({ classes, c: make(m) }));
    if (made.some((x) => !x.c)) return null;
    const first = made[0].c!;
    const result = first.result ? { decl: this.newVar(`(${name})`, first.result.decl.kind, at, first.result.decl.kind === "text" ? { text: "made" } : {}), kind: first.result.kind } : undefined;
    let chain: Stmt[] = [];
    for (const { classes, c } of made.reverse()) {
      const test: Extract<BoolExpr, { kind: "or" }> = { kind: "or", items: [] };
      this.errorFills.push(() => {
        const codes = classes.flatMap((k) => (this.errorCodes.has(k) ? [this.errorCodes.get(k)!] : []));
        test.items = codes.length ? codes.map((k): BoolExpr => ({ kind: "compare", op: "==", left: varRef(code), right: num(k), at, label })) : [FALSE];
      });
      const then: Stmt[] = [{ kind: "call", call: c!, at, label }, ...(result && c!.result ? [this.copyOf(result.decl, c!.result.decl, at, label)] : [])];
      chain = [{ kind: "if", cond: test, then, ...(chain.length ? { else: chain } : {}), at, label }];
    }
    return this.mark<Call>({ name: `${caught.name}.${name}`, at, label, params: [], ...(result ? { result } : {}), body: chain }, call);
  }

  /** The start of a catch: the copies its body reads (all of it when it throws the error on), then nothing in flight. */
  private caughtEntry(caught: Caught): Stmt[] {
    const f = this.flight!;
    const { at, label } = caught;
    if (caught.rethrown) {
      caught.code ??= this.newVar(`${caught.name} (class)`, "number", at);
      caught.message ??= this.newVar(`${caught.name}.message`, "text", at, { text: "made" });
      for (const [k, v] of f.fields) if (!caught.fields.has(k)) caught.fields.set(k, this.newVar(`${caught.name}.${k.split(":")[0]}`, v.kind, at));
    }
    const out: Stmt[] = [];
    if (caught.code) out.push({ kind: "declare", decl: caught.code, init: varRef(f.thrown), at, label });
    if (caught.jsName) out.push({ kind: "declare", decl: caught.jsName, init: { kind: "textOf", array: this.jsNamesArray(at).id, index: varRef(caught.code!), at }, at, label });
    if (caught.message) out.push({ kind: "declare", decl: caught.message, init: { kind: "textVar", id: f.message.id }, at, label });
    for (const [k, v] of caught.fields) {
      const [key, kind] = k.split(":") as [string, VarDecl["kind"]];
      out.push({ kind: "declare", decl: v, init: refOf(this.flightField(key, kind, at)), at, label });
    }
    out.push({ kind: "assign", target: f.thrown.id, value: num(0), at, label });
    return out;
  }

  private jsNamesArray(at: At): ArrayDecl {
    if (!this.jsNames) { this.jsNames = this.newArray("(error names)", "number", 1, at, { shared: true, values: [0] }); this.jsNames.texts = ["Error"]; }
    return this.jsNames;
  }

  /** `e instanceof RangeError`, `e instanceof OutOfGold` of a caught error: its code is one of the class's or of a class that extends it. */
  private caughtIs(caught: Caught, right: TS.Expression, node: TS.Node): BoolExpr {
    const builtin = this.builtinError(right);
    const cls = builtin ? undefined : this.classOf(right);
    if (builtin === "Error") return TRUE;
    if (!builtin && !(cls && this.builtinBase(cls))) { this.c.error(right, "What a catch takes is an error: instanceof tells apart Error, RangeError, TypeError and the classes that extend them."); return FALSE; }
    const code = (caught.code ??= this.newVar(`${caught.name} (class)`, "number", caught.at));
    const at = this.at(node), label = this.label(node);
    const test: Extract<BoolExpr, { kind: "or" }> = { kind: "or", items: [] };
    this.errorFills.push(() => {
      const codes = builtin
        ? [ERROR_CODES[builtin], ...[...this.errorCodes].filter(([c]) => this.builtinBase(c) === builtin).map(([, k]) => k)]
        : [...this.errorCodes].filter(([c]) => this.chainOf(c).includes(cls!)).map(([, k]) => k);
      test.items = codes.length ? codes.map((k): BoolExpr => ({ kind: "compare", op: "==", left: varRef(code), right: num(k), at, label })) : [FALSE];
    });
    return test;
  }

  /**
   * `throw new Error("…")`, `throw new OutOfGold(need)`, `throw e`: the error is put in flight — its message, its class's
   * fields, its class's code last — and goes to the nearest `try` around it, out through the calls it is in.
   */
  /** How many `try` bodies the walk is inside: an error a build-time call throws there is the program's (`force`). */
  private tries = 0;

  /** A built-in error thrown where `node` stands, with its message: what `throw new Error("…")` emits. */
  private throwBuilt(name: BuiltinError, message: string, node: TS.Node) {
    const at = this.at(node), label = this.label(node);
    const f = this.flightOf(node);
    this.emit({ kind: "assignText", target: f.message.id, value: { kind: "text", text: message }, at, label }, node);
    const block: Stmt & { kind: "block" } = { kind: "block", body: [], at };
    this.stackSites.push({ block, name, at, label });
    this.emit(block, node);
    this.emit({ kind: "assign", target: f.thrown.id, value: num(ERROR_CODES[name]), at, label }, node);
    this.emit({ kind: "throw", at, label }, node);
  }

  private throwStatement(s: TS.ThrowStatement) {
    const { ts } = this;
    const at = this.at(s), label = this.label(s);
    const f = this.flightOf(s);
    const e = this.unwrap(s.expression);
    const go = (code: number, name: string) => {
      const block: Stmt & { kind: "block" } = { kind: "block", body: [], at };
      this.stackSites.push({ block, name, at, label });
      this.emit(block, s);
      this.emit({ kind: "assign", target: f.thrown.id, value: num(code), at, label }, s);
      this.emit({ kind: "throw", at, label }, s);
    };
    const b = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || e.kind === ts.SyntaxKind.ThisKeyword ? this.bindingOf(e) : undefined;
    const caught = b ? this.caughtRecords.get(b) : undefined;
    if (caught) {
      // Thrown on: the copies the catch took go back in flight, its class's code last.
      caught.rethrown = true;
      const restore: Stmt & { kind: "block" } = { kind: "block", body: [], at };
      this.emit(restore, s);
      this.errorFills.push(() => {
        const out: Stmt[] = [this.copyOf(f.message, caught.message!, at, label)];
        for (const [k, v] of caught.fields) { const [key, kind] = k.split(":") as [string, VarDecl["kind"]]; out.push(this.copyOf(this.flightField(key, kind, at), v, at, label)); }
        out.push(this.copyOf(f.thrown, caught.code!, at, label));
        restore.body = out;
      });
      this.emit({ kind: "throw", rethrow: true, at, label }, s);
      return;
    }
    // `new Error("…")` the script made when it was built.
    const h = !b ? this.evaluate(s.expression) : undefined;
    if (h) {
      const v = h.value as { name?: unknown; message?: unknown } | null;
      if (v && typeof v === "object" && typeof v.name === "string" && Object.hasOwn(ERROR_CODES, v.name) && typeof v.message === "string") {
        this.emit({ kind: "assignText", target: f.message.id, value: { kind: "text", text: v.message }, at, label }, s);
        go(ERROR_CODES[v.name as BuiltinError], v.name);
        return;
      }
      this.c.error(s.expression, `throw takes an error — throw new Error("…"), or an instance of a class that extends Error — and this is ${describe(h.value)}.`);
      return;
    }
    const builtin = (ts.isNewExpression(e) || ts.isCallExpression(e)) ? this.builtinError(e.expression) : undefined;
    if (builtin && (ts.isNewExpression(e) || ts.isCallExpression(e))) {
      if (e.arguments && e.arguments.length > 1) { this.c.error(e.arguments[1], "An error carries its message and its class's fields; a cause is not kept. Put what it needs in a field of a class that extends Error."); return; }
      const arg = e.arguments?.[0];
      const message = arg ? this.text(arg) : { kind: "text" as const, text: "" };
      if (!message) return;
      this.emit({ kind: "assignText", target: f.message.id, value: message, at, label }, s);
      go(ERROR_CODES[builtin], builtin);
      return;
    }
    const cls = ts.isNewExpression(e) ? this.classOf(e.expression) : undefined;
    const made = ts.isNewExpression(e) && cls ? this.instantiate(e, `(${this.className(cls)})`) : b;
    if (made?.kind !== "record" || !made.cls || !this.builtinBase(made.cls)) {
      if (made !== null) this.c.error(s.expression, "throw takes an error: throw new Error(\"…\"), new RangeError(\"…\"), or an instance of a class that extends Error.");
      return;
    }
    for (const [key, field] of made.fields) {
      if (key === "name") continue;
      if (field.kind === "var") { this.emit(this.copyOf(key === "message" ? f.message : this.flightField(key, field.v.kind, at), field.v, at, label), s); continue; }
      if (field.kind === "value" && (typeof field.value === "number" || typeof field.value === "boolean" || typeof field.value === "string")) {
        const v = field.value;
        const to = key === "message" ? f.message : this.flightField(key, typeof v === "string" ? "text" : typeof v === "number" ? "number" : "boolean", at);
        this.emit(typeof v === "string" ? { kind: "assignText", target: to.id, value: { kind: "text", text: v }, at, label } : typeof v === "number" ? { kind: "assign", target: to.id, value: num(v), at, label } : { kind: "assignBool", target: to.id, value: { kind: "const", value: v }, at, label }, s);
        continue;
      }
      this.c.error(s.expression, `${this.className(made.cls)}'s ${key} is not a number, a boolean, a unit or a text: an error carries those, which is what a catch can take.`);
      return;
    }
    go(this.errorCode(made.cls), this.errorName(made.cls));
  }

  /**
   * `try { … } catch (e) { … } finally { … }`. The finally runs on every way out: copied before each `break`, `continue`
   * and `return` that leaves the try, after it on the way out at its end, and — on an error's way — inside a `try` around
   * the whole, which puts the error aside, runs the finally, and throws it on.
   */
  private tryStatement(s: TS.TryStatement, ctx: Ctx) {
    const at = this.at(s), label = this.label(s);
    this.flightOf(s);
    // A finally is walked once for every way out; what it may not do is said once, and it is then left out.
    const leaving = s.finallyBlock && this.leavesFinally(s.finallyBlock);
    if (leaving) this.c.error(leaving, `${this.ts.isReturnStatement(leaving) ? "A finally block cannot return, because it also runs when an error is thrown. Return after the try statement instead" : `A finally block cannot ${this.ts.isBreakStatement(leaving) ? "break" : "continue"} out of it, because it also runs when an error is thrown. Set a variable instead, and test it after the try statement`}.`);
    const fin = leaving ? undefined : s.finallyBlock;
    const inner: Ctx = fin
      ? { ...ctx, ...(ctx.fn ? { fn: { ...ctx.fn, finallies: [...(ctx.fn.finallies ?? []), fin] } } : {}), exits: { break: [...(ctx.exits?.break ?? []), fin], continue: [...(ctx.exits?.continue ?? []), fin] } }
      : ctx;
    this.tries++;
    let body: Stmt[];
    try { body = this.collect(() => this.block(s.tryBlock.statements, inner)); } finally { this.tries--; }
    const guarded: Stmt = s.catchClause ? { kind: "try", body, catch: this.catchBody(s.catchClause, inner), at, label } : { kind: "block", body, at };
    if (!fin) { this.emit(guarded, s); return; }
    const { save, restore } = this.keepFlight(at, label);
    const onError = this.collect(() => {
      this.out.push(save);
      this.finallyBody(fin, ctx.fn);
      this.out.push(restore);
      this.emit({ kind: "throw", rethrow: true, at, label }, s);
    });
    this.emit({ kind: "try", body: [guarded], catch: onError, at, label }, s);
    this.finallyBody(fin, ctx.fn);
  }

  /**
   * Two blocks filled once the program is walked: `save` puts the error in flight aside — another error thrown and caught
   * meanwhile would write over it — and leaves nothing in flight; `restore` puts it back, its class's code last.
   */
  private keepFlight(at: At, label: string): { save: Stmt & { kind: "block" }; restore: Stmt & { kind: "block" } } {
    const save: Stmt & { kind: "block" } = { kind: "block", body: [], at }, restore: Stmt & { kind: "block" } = { kind: "block", body: [], at };
    this.keepFills.push(() => {
      const f = this.flight!;
      const kept = [f.thrown, f.message, ...f.fields.values()].map((v) => ({ v, mine: this.newVar(`(kept ${v.name})`, v.kind, at) }));
      save.body = [...kept.map(({ v, mine }): Stmt => ({ kind: "declare", decl: mine, init: refOf(v), at, label })), { kind: "assign", target: f.thrown.id, value: num(0), at, label }];
      restore.body = [...kept.slice(1), kept[0]].map(({ v, mine }) => this.copyOf(v, mine, at, label));
    });
    return { save, restore };
  }

  /** A `return`, `break` or `continue` that would leave a finally block; undefined when there is none. */
  private leavesFinally(f: TS.Block): TS.Statement | undefined {
    const { ts } = this;
    let found: TS.Statement | undefined;
    const walk = (n: TS.Node, loop: boolean, breakable: boolean): void => {
      if (found || (n !== f && ts.isFunctionLike(n)) || ts.isClassLike(n)) return;
      if (ts.isReturnStatement(n) || (ts.isBreakStatement(n) && !breakable) || (ts.isContinueStatement(n) && !loop)) { found = n; return; }
      const isLoop = ts.isIterationStatement(n, false);
      ts.forEachChild(n, (c) => walk(c, loop || isLoop, breakable || isLoop || ts.isSwitchStatement(n)));
    };
    walk(f, false, false);
    return found;
  }

  private catchBody(c: TS.CatchClause, ctx: Ctx): Stmt[] {
    const { ts } = this;
    const at = this.at(c), label = this.label(c);
    const d = c.variableDeclaration;
    const caught: Caught = { name: d && ts.isIdentifier(d.name) ? d.name.text : "(caught)", at, label, entry: { kind: "block", body: [], at }, fields: new Map(), rethrown: false };
    const scope = new Scope(this.scope);
    if (d) {
      if (!ts.isIdentifier(d.name)) this.c.error(d.name, "Destructuring is not supported in catch. Write catch (e) and read e.message inside it.");
      else {
        const record: Instance = { kind: "record", fields: new CaughtFields((key) => this.caughtField(caught, key)) };
        this.caughtRecords.set(record, caught);
        scope.bind(d, record);
      }
    }
    this.errorFills.push(() => { caught.entry.body = this.caughtEntry(caught); });
    return this.collect(() => {
      this.out.push(caught.entry);
      this.block(c.block.statements, ctx, scope);
    });
  }

  /**
   * `await t` of a task that ended on an error throws that error, as awaiting a promise that was rejected does. Every slot
   * of every start keeps, beside its task, the error it ended on: the task's number (`failed`), the error's class, its
   * message and its class's fields, in arrays a cell a slot, found from a task's number through `offsets` (where each
   * start's slots begin). A task that ends on an error stores it there, and says it in red unless something is waiting
   * for it (`watched`), as an unhandled rejection is said. Gives what the end of a task's body does with its error.
   */
  private taskFailures(program: Program, f: Flight): (at: At) => Stmt[] {
    const at = program.at, label = "(errors)";
    const starts: Extract<Stmt, { kind: "start" }>[] = [];
    eachStart([program.body, program.functions ?? []], (st) => starts.push(st));
    const top = Math.max(0, ...starts.map((st) => st.task));
    const offsets: number[] = new Array(top + 1).fill(0);
    let total = 0;
    for (const st of [...starts].sort((a, b) => a.task - b.task)) { offsets[st.task] = total; total += st.max; }
    total = Math.max(1, total);
    const array = (name: string, values?: number[]) => this.newArray(`(task errors ${name})`, "number", values?.length ?? total, at, { shared: true, ...(values ? { values } : {}) });
    const offsetOf = array("offsets", offsets);
    const failedAt = array("failed"), watched = array("watched"), code = array("class");
    const text = (name: string) => ({ addr: array(`${name} addr`), block: array(`${name} block`), chars: array(`${name} chars`) });
    const message = text("message");
    // Each field of the error in flight: a column, or three for a unit or a text.
    type Columns = { cell: ArrayDecl } | { ptr: ArrayDecl; epd: ArrayDecl; uid: ArrayDecl } | { addr: ArrayDecl; block: ArrayDecl; chars: ArrayDecl };
    const columns = [...f.fields].map(([k, v]): { v: VarDecl; cols: Columns } => ({ v, cols: v.kind === "text" ? text(k) : v.kind === "unit" ? { ptr: array(`${k} ptr`), epd: array(`${k} epd`), uid: array(`${k} uid`) } : { cell: array(k) } }));
    const bits = (h: NumExpr, shift: number): NumExpr => ({ kind: "binary", op: "&", left: shift ? { kind: "binary", op: ">>>", left: h, right: num(shift), at, label } : h, right: num(255), at, label });
    const indexOf = (h: NumExpr): NumExpr => ({ kind: "binary", op: "+", left: { kind: "element", array: offsetOf.id, index: bits(h, 8), at }, right: bits(h, 0), at, label });
    const el = (a: ArrayDecl, i: VarDecl): NumExpr => ({ kind: "element", array: a.id, index: varRef(i), at });
    for (const site of this.awaitedTasks) {
      const i = this.newVar("(awaited slot)", "number", site.at);
      site.watch.body = [
        { kind: "declare", decl: i, init: indexOf(varRef(site.h)), at: site.at, label: site.label },
        { kind: "if", cond: { kind: "running", task: varRef(site.h), at: site.at }, then: [{ kind: "store", array: watched.id, index: varRef(i), value: varRef(site.h), at: site.at, label: site.label }], at: site.at, label: site.label },
      ];
      const back: Stmt[] = [{ kind: "assignText", target: f.message.id, value: { kind: "textAt", addr: message.addr.id, block: message.block.id, chars: message.chars.id, index: varRef(i), at: site.at }, at: site.at, label: site.label }];
      for (const { v, cols } of columns) {
        if ("cell" in cols) back.push(v.kind === "boolean" ? { kind: "assignBool", target: v.id, value: { kind: "test", expr: el(cols.cell, i), at: site.at, label: site.label }, at: site.at, label: site.label } : { kind: "assign", target: v.id, value: el(cols.cell, i), at: site.at, label: site.label });
        else if ("ptr" in cols) back.push({ kind: "assignUnit", target: v.id, value: { kind: "unitAt", ptr: el(cols.ptr, i), epd: el(cols.epd, i), uid: el(cols.uid, i), at: site.at }, at: site.at, label: site.label });
        else back.push({ kind: "assignText", target: v.id, value: { kind: "textAt", addr: cols.addr.id, block: cols.block.id, chars: cols.chars.id, index: varRef(i), at: site.at }, at: site.at, label: site.label });
      }
      back.push({ kind: "assign", target: f.thrown.id, value: el(code, i), at: site.at, label: site.label }, { kind: "throw", at: site.at, label: site.label });
      const cmp = (left: NumExpr, op: CompareOp, right: NumExpr): BoolExpr => ({ kind: "compare", op, left, right, at: site.at, label: site.label });
      site.check.body = [{ kind: "if", cond: { kind: "and", items: [cmp(varRef(site.h), "!=", num(0)), cmp(el(failedAt, i), "==", varRef(site.h))] }, then: back, at: site.at, label: site.label }];
    }
    return (where: At): Stmt[] => {
      const me = this.newVar("(this task)", "number", where);
      const i = this.newVar("(this task's slot)", "number", where);
      const keep: Stmt[] = [
        { kind: "declare", decl: me, init: { kind: "taskHandle", at: where }, at: where, label },
        { kind: "declare", decl: i, init: indexOf(varRef(me)), at: where, label },
        { kind: "store", array: failedAt.id, index: varRef(i), value: varRef(me), at: where, label },
        { kind: "store", array: code.id, index: varRef(i), value: varRef(f.thrown), at: where, label },
        { kind: "storeText", addr: message.addr.id, block: message.block.id, chars: message.chars.id, index: varRef(i), value: { kind: "textVar", id: f.message.id }, at: where, label },
      ];
      for (const { v, cols } of columns) {
        if ("cell" in cols) keep.push({ kind: "store", array: cols.cell.id, index: varRef(i), value: v.kind === "boolean" ? { kind: "ternary", cond: boolRef(v), whenTrue: num(1), whenFalse: num(0), at: where, label } : varRef(v), at: where, label });
        else if ("ptr" in cols) for (const part of ["ptr", "epd", "uid"] as const) keep.push({ kind: "store", array: cols[part].id, index: varRef(i), value: { kind: "unitPart", unit: unitRef(v), part, at: where }, at: where, label });
        else keep.push({ kind: "storeText", addr: cols.addr.id, block: cols.block.id, chars: cols.chars.id, index: varRef(i), value: { kind: "textVar", id: v.id }, at: where, label });
      }
      keep.push({ kind: "if", cond: { kind: "compare", op: "==", left: { kind: "element", array: watched.id, index: varRef(i), at: where }, right: varRef(me), at: where, label }, then: [{ kind: "assign", target: f.thrown.id, value: num(0), at: where, label }], else: [{ kind: "uncaught", at: where, label }], at: where, label });
      return keep;
    };
  }

  /** A finally block, where the walk is: nothing in it leaves it. */
  private finallyBody(f: TS.Block, fn: Ctx["fn"]) {
    const body = this.collect(() => this.block(f.statements, { ...(fn ? { fn: { ...fn, finallies: [], inFinally: true } } : {}), inFinally: true }));
    this.emit({ kind: "block", body, at: this.at(f) }, f);
  }

  /** `return …` out through a try's finally: the value worked out first, as JavaScript does, then each finally, the innermost first, then the return. */
  private returnThrough(s: TS.ReturnStatement, ctx: Ctx) {
    const fn = ctx.fn!;
    const through = fn.finallies ?? [];
    const outer: Ctx = { ...ctx, fn: { ...fn, finallies: [] } };
    const run = () => { for (let i = through.length - 1; i >= 0; i--) this.finallyBody(through[i], outer.fn); };
    if (!s.expression || fn.instance || fn.kind === "void") { run(); this.returnStatement(s, outer); return; }
    const at = this.at(s), label = this.label(s);
    const kind = fn.kind;
    const init = kind === "number" ? this.num(s.expression) : kind === "unit" ? this.unitExpr(s.expression) : kind === "text" ? this.text(s.expression) : this.boolValue(s.expression);
    if (!init) return;
    const v = this.newVar("(returned)", kind, at, kind === "text" ? { text: "made" } : {});
    this.emit({ kind: "declare", decl: v, init, at, label }, s);
    run();
    this.emit({ kind: "return", value: refOf(v), at, label }, s);
  }

  /**
   * Once the whole program is walked: every class that is thrown is known, and every field that goes through the error in
   * flight. The catches' copies are filled in, the names of the classes, the variables declared at the start, and the
   * program, every task and every handler of an event inside a `try` that says what nothing caught.
   */
  private finishErrors(program: Program) {
    const f = this.flight;
    if (!f) {
      for (const g of this.guards) { const t = g as Extract<Stmt, { kind: "try" }>; Object.assign(g, { kind: "block", body: t.body }); delete (g as Partial<typeof t>).catch; }
      return;
    }
    if (this.stackRead) {
      // "OutOfGold: need 20 more\n    at main.ts:12": made where each error is thrown, in the field a caught one copies.
      const stack = this.flightField("stack", "text", program.at);
      for (const site of this.stackSites) {
        const where = `\n    at ${site.at.file}:${site.at.line}:${site.at.column}`;
        site.block.body = [{ kind: "assignText", target: stack.id, value: { kind: "template", parts: [{ kind: "value", text: this.errorText({ kind: "text", text: site.name }, { kind: "textVar", id: f.message.id }, site.at, site.label) }, { kind: "text", text: where }], at: site.at, label: site.label }, at: site.at, label: site.label }];
      }
    }
    for (const fill of [...this.errorFills, ...this.keepFills]) fill();
    for (const { held, cleanup } of this.unwinds) {
      const { at } = held;
      if (mentions(held.body, "throw") || mentions(held.body, "call")) held.body = [{ kind: "try", body: held.body, catch: [...cleanup, { kind: "throw", rethrow: true, at, label: "(errors)" }], at, label: "(errors)" }];
    }
    const top = Math.max(ERROR_CODES.TypeError, ...this.errorCodes.values());
    const names = (named: (code: number) => string | undefined) => Array.from({ length: top + 1 }, (_, code) => named(code) ?? "Error");
    const builtins = new Map<number, string>(Object.entries(ERROR_CODES).map(([k, v]) => [v, k]));
    const byCode = new Map([...this.errorCodes].map(([c, k]) => [k, c]));
    const fill = (a: ArrayDecl, texts: string[]) => { a.texts = texts; a.values = texts.map((_, i) => i); a.length = texts.length; };
    fill(f.names, names((code) => builtins.get(code) ?? (byCode.get(code) ? this.className(byCode.get(code)!) : undefined)));
    if (this.jsNames) fill(this.jsNames, names((code) => builtins.get(code) ?? (byCode.get(code) ? this.errorName(byCode.get(code)!) : undefined)));
    // (settleFunctions kept only the arrays something named then; these are named by what was filled in since.)
    for (const a of [f.names, this.jsNames]) if (a && !this.arrays.includes(a)) this.arrays.push(a);
    // (newArray puts the tasks' error arrays in as they are made.)
    const at = program.at, label = "(errors)";
    const declares: Stmt[] = [f.thrown, f.message, ...f.fields.values()].map((v) => ({
      kind: "declare", decl: v, at, label,
      init: v.kind === "number" ? num(0) : v.kind === "boolean" ? FALSE : v.kind === "unit" ? NO_UNIT : { kind: "text", text: "" },
    }));
    const guard = (body: Stmt[], at: At, caught: Stmt[] = [{ kind: "uncaught", at, label }]): Stmt[] => [{ kind: "try", body, catch: caught, at, label }];
    const failed = this.awaitedTasks.length ? this.taskFailures(program, f) : undefined;
    eachStart([program.body, program.functions ?? []], (st) => { st.call.body = guard(st.call.body, st.at, failed?.(st.at)); });
    program.body = [...declares, ...guard(program.body, at)];
    program.errors = { thrown: f.thrown.id, message: f.message.id, names: f.names.id };
  }

  private declare(list: TS.VariableDeclarationList) {
    const { ts } = this;
    for (const d of list.declarations) {
      // Computed when the script is built — now, so a helper it calls runs where the source has it — and its uses are hoisted expressions.
      if (this.body.plan.consts.has(d)) { this.constValue(d); continue; }
      if (!ts.isIdentifier(d.name)) {
        // `const { x, y } = mouse(P1)`, `const [a, b] = pair`: every name a variable of its own.
        if (!d.initializer) { this.c.error(d, "A destructuring pattern needs a value to take apart, for example const { x, y } = p."); continue; }
        let given: TS.Expression = d.initializer;
        while (ts.isParenthesizedExpression(given)) given = given.expression;
        const all = ts.isAwaitExpression(given) ? this.unwrap(given.expression) : undefined;
        if (all && ts.isCallExpression(all) && this.promiseCall(all) === "all" && ts.isArrayBindingPattern(d.name)) { this.allValues(d.name, all, d); continue; }
        // `const [x, y] = await sync(P1, a, b)` (B5): every value sent on the same frame, a name for each.
        if (all && ts.isCallExpression(all) && this.isLibraryCall(all, "sync") && ts.isArrayBindingPattern(d.name)) {
          const vars = this.syncValues(all);
          if (vars) this.bindPattern(d.name, d, vars.map((v) => ({ kind: "var", v }) as Binding), this.scope);
          continue;
        }
        const from = this.patternSource(d.initializer, d);
        if (from) this.bindPattern(d.name, d, from, this.scope);
        continue;
      }
      if (!d.initializer) { this.c.error(d, `Give ${d.name.text} an initial value: let ${d.name.text} = 0 or = false.`); continue; }
      // `const f = (x: number) => x + 1` (B3): the function itself, known when the script is built, so a call of f is a call of its body.
      if (list.flags & ts.NodeFlags.Const) {
        const written = this.unwrap(d.initializer);
        if (ts.isArrowFunction(written) || ts.isFunctionExpression(written)) {
          const fn = this.fnValueOf(written);
          if (fn) { fn.name = d.name.text; this.scope.bind(d, { kind: "fn", fn }); }
          continue;
        }
      }
      // `const count = layout.count` in a game function whose `layout` is known when the script is built: a value too, as
      // a const the plan computed is (a number, a boolean or a text: an object's fields may still be assigned).
      if (list.flags & ts.NodeFlags.Const) {
        const known = this.evaluate(d.initializer);
        const v = known?.value;
        if (known && (typeof v === "number" || typeof v === "boolean" || typeof v === "string")) { this.scope.bind(d, { kind: "value", value: v }); continue; }
      }
      const init = this.unwrap(d.initializer);
      if (ts.isCallExpression(init) && ts.isIdentifier(init.expression)) {
        const g = this.gameDeclaration(init.expression);
        if (g && ts.isFunctionDeclaration(g) && g.asteriskToken) { this.c.error(init, `${init.expression.text} is a generator: a program walks one with for…of — for (const w of ${init.expression.text}(…)) { … }.`); continue; }
      }
      if (ts.isCallExpression(init) && this.isLibraryCall(init, "sync") && init.arguments.length > 2) { this.c.error(init, "sync() of several values gives one for each: take them apart where it is awaited — const [x, y] = await sync(P1, a, b)."); continue; }
      if (ts.isAwaitExpression(this.stripParens(d.initializer)) && ts.isCallExpression(init) && this.promiseCall(init) === "all") { this.c.error(init, "Promise.all() gives a value for each item: take them apart where it is awaited — const [a, b] = await Promise.all([…])."); continue; }
      if (ts.isObjectLiteralExpression(init) && !this.keyedForm(init, this.c.checker.getTypeAtLocation(d.name))) {
        const record = this.declareRecord(d.name.text, init, this.c.checker.getTypeAtLocation(d.name), d);
        if (record) this.scope.bind(d, record);
        continue;
      }
      // `const s = new Squad(P1)`: an instance, which is a record whose class is known. One kept by reference (B9) is a number below.
      if (ts.isNewExpression(init) && this.classOf(init.expression) && !this.isRefClass(this.classOf(init.expression))) {
        const instance = this.instantiate(init, d.name.text);
        if (instance) this.scope.bind(d, instance);
        continue;
      }
      // `const w = make(3)`, `const sum = v.add(w)`: the instance the call gives, under this name when the call makes it.
      if (ts.isCallExpression(init)) {
        const given = this.instanceCall(init, d.name.text);
        if (given !== undefined) { if (given) this.scope.bind(d, given); continue; }
      }
      // `const r = c ? { x: 1 } : { x: 2 }`, `const v = c ? a.add(b) : a` (B9): a record made empty, and one or the other copied in.
      if (ts.isConditionalExpression(init)) {
        const type = this.c.checker.getTypeAtLocation(d.name);
        const cls = this.classOfType(type);
        if ((this.plainRecordType(type) || (cls && !this.refClasses(type) && this.isValueClass(cls))) && !this.kindOf(type)) {
          const record = this.zeroRecord(d.name.text, type, d, cls);
          if (record) { this.assignWhole(record, init, d); this.scope.bind(d, record); }
          continue;
        }
      }
      // `const boss = s`, `const p = this.pos`: another name for the same instance, as it is for an object.
      if (ts.isIdentifier(init) || ts.isPropertyAccessExpression(init) || init.kind === ts.SyntaxKind.ThisKeyword) {
        const same = this.bindingOf(init);
        if (same?.kind === "inner" || same?.kind === "innerUnits") { this.scope.bind(d, this.takenCopy(same, d.name.text, d)); continue; }
        if (same?.kind === "record" && !same.truth) {
          // Given whole somewhere — this name, or the one it is taken from (B9): a copy of its own, since a record given whole
          // is copied into. A copy is what JavaScript shows only while nobody writes a field of either: said otherwise.
          const from = ts.isIdentifier(init) ? declarationOf(ts, this.c.checker, init) : undefined;
          const mine = !(list.flags & ts.NodeFlags.Const) && this.assigns(this.body.plan.body, d);
          const theirs = !!from && this.assigns(this.body.plan.body, from);
          if ((mine || theirs) && !same.ref) {
            if (!same.cls && (this.fieldsWritten(d) || (from && this.fieldsWritten(from)))) { this.c.error(d, `${d.name.text} would be a second name for the same record, and a field of one of them is changed, so the two would drift apart. Copy the fields it needs ({ ...${init.getText(this.body.sf)} }), or keep one name.`); continue; }
            this.scope.bind(d, this.recordCopy(same, d.name.text, d));
            continue;
          }
          // (A record inside a row, `const p = ITEMS[i].pos`: of the row it is now.)
          this.scope.bind(d, ts.isPropertyAccessExpression(init) ? this.atOnePlace(same, d) : same);
          continue;
        }
      }
      // `const t = enemies.find((e) => e.hp > 0)`: the row found, and whether one was, as what chatted() found is.
      if (ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && (init.expression.name.text === "find" || init.expression.name.text === "findLast")) {
        const all = this.overOf(init.expression.expression);
        const over = all?.kind === "values" ? this.recordTable(init.expression.expression) : all;
        if (over?.kind === "records") { const row = this.foundRow(init, over, d.name.text, d); if (row) this.scope.bind(d, row); continue; }
      }
      if (ts.isCallExpression(init) && (this.isLibraryCall(init, "mouse") || this.isLibraryCall(init, "chatted"))) {
        const record = this.declareInput(d.name.text, init, d);
        if (record) this.scope.bind(d, record);
        continue;
      }
      // `let big = hp.filter((h) => h > 100)`: the list the method makes, under the declaration's name.
      if (ts.isCallExpression(init) && this.makesList(init)) {
        const made = this.madeList(init, d.name.text, d);
        if (made) this.scope.bind(d, made);
        continue;
      }
      // `const rest = xs.slice(1)`, `const ks = [...m.keys()]` is below; `Array.from(m.values())`: a copy, under the declaration's name.
      if (ts.isCallExpression(init) && this.copiesList(init)) {
        const made = this.copiedList(init, d.name.text, d);
        if (made) this.scope.bind(d, made);
        continue;
      }
      const type = this.c.checker.getTypeAtLocation(d.name);
      // `const row = grid[y]`: the row as it is now — where it starts is taken once, so moving `y` afterwards does not move `row`.
      if (ts.isPropertyAccessExpression(init)) {
        // `const spots = ITEMS[i].spots`: the row of the table's lists it is now.
        const part = this.bindingOf(init);
        if (part?.kind === "row") { this.scope.bind(d, { kind: "array", a: this.windowOf({ ...part, name: d.name.text }, d) }); continue; }
      }
      // `const note = ITEMS[i].note`: a text or nothing, as it is now.
      if (this.isTextType(type)) {
        // (Of a record known when the script is built, which has none.)
        const known = list.flags & ts.NodeFlags.Const ? this.evaluate(init) : undefined;
        if (known && known.value === undefined) { this.scope.bind(d, { kind: "value", value: undefined }); continue; }
        const missing = this.maybeOf(init);
        if (missing) {
          if (!(list.flags & ts.NodeFlags.Const) && this.assigns(this.body.plan.body, d)) { this.c.error(d, `${d.name.text} would be a text or nothing, which a variable that is assigned cannot be: say what it is when there is none — ${init.getText(this.body.sf)} ?? "".`); continue; }
          const truth = this.foundBase(init), copy = this.takenCopy(missing, d.name.text, d) as Extract<Binding, { kind: "maybe" }>;
          if (truth && copy.there.kind === "var") this.emit({ kind: "assignBool", target: copy.there.v.id, value: { kind: "and", items: [boolRef(truth), boolRef(copy.there.v)] }, at: this.at(d), label: this.label(d) }, d);
          this.scope.bind(d, copy);
          continue;
        }
      }
      if (ts.isElementAccessExpression(init)) {
        const part = this.bindingOf(init);
        if (part?.kind === "row") { this.scope.bind(d, { kind: "array", a: this.windowOf({ ...part, name: d.name.text }, d) }); continue; }
        if (part?.kind === "inner") { this.scope.bind(d, { kind: "array", a: this.innerOf(part.lists, part.index, d, d.name.text) }); continue; }
        if (part?.kind === "grid") { this.scope.bind(d, { ...part, name: d.name.text, offset: part.offset ? this.temp(part.offset, d, true) : null }); continue; }
      }
      const gridShape = this.gridType(type);
      if (gridShape && !this.bindingOf(init)) {
        // Every row one length and none of them growing is one flat array; anything else is rows that grow, a handle each.
        const grid = this.innerGrows(d) ? undefined : this.declareGrid(d.name.text, d.initializer, gridShape, d);
        const held = grid === undefined ? this.declareLists(d.name.text, d.initializer, gridShape, d) : grid;
        if (held) this.scope.bind(d, held);
        continue;
      }
      // `const w = waves[i]`: the record at i, as it is now — the index is taken once, so moving `i` afterwards does not move `w`.
      if (ts.isElementAccessExpression(init)) {
        const held = this.bindingOf(init.expression);
        // (Its place known when the script is built, in a loop written out turn by turn: the record itself.)
        const known = !held || held.kind === "value" ? this.evaluate(init) : undefined;
        if (known && isRow(known.value) && !((list.flags & ts.NodeFlags.Const) === 0 && this.assigns(this.body.plan.body, d))) { this.scope.bind(d, { kind: "value", value: known.value }); continue; }
        const of = held && held.kind !== "value" ? held : !this.evaluate(init) || this.givenRows(init.expression, d) ? this.recordTable(init.expression) : undefined;
        if (of?.kind === "records") {
          const index = this.rowIndex(of, init.argumentExpression);
          if (!index) continue;
          if (!(list.flags & ts.NodeFlags.Const) && this.assigns(this.body.plan.body, d)) {
            // `let cur = waves[0]; … cur = waves[i]`: which row it is is a variable, and giving it another row of the array sets that.
            const place = this.newVar(`${d.name.text} (row of ${of.name})`, "number", this.sourceOf(d.name));
            this.emit({ kind: "declare", decl: place, init: index, at: this.at(d), label: this.label(d) }, d);
            const row = this.rowOf(of, varRef(place));
            this.rowVars.set(row, { of, place });
            this.scope.bind(d, row);
            continue;
          }
          const place = this.temp(index, d, true), row = this.rowOf(of, place);
          this.rowPlaces.set(row, { of, place });
          this.scope.bind(d, row);
          continue;
        }
      }
      if ((this.c.checker.isArrayType(type) || this.c.checker.isTupleType(type)) && this.kindOf(this.c.checker.getIndexTypeOfType(type, ts.IndexKind.Number) ?? type) === "unit") {
        const squad = this.declareUnits(d.name.text, init, d);
        if (squad) this.scope.bind(d, squad);
        continue;
      }
      // An array of a type more than one class fits, or that may hold none (B9): its classes kept by reference.
      {
        const isList = this.c.checker.isArrayType(type) || this.c.checker.isTupleType(type);
        const el = isList ? this.c.checker.getIndexTypeOfType(type, ts.IndexKind.Number) : undefined;
        const wanted = el && !this.kindOf(el) ? this.refWanted(el) : null;
        if (wanted && this.needRef(wanted)) { this.c.error(d, `${d.name.text} holds ${this.c.checker.typeToString(el!)}, which more than one class fits or which may be none: its classes are kept by reference.`); continue; }
      }
      const rowClass = this.rowClass(type, d);
      if (rowClass === null) continue;
      const why: string[] = [];
      const recordsOf = rowClass ? this.shapeOf(this.instanceType(rowClass), why) : this.recordFields(type, why);
      if (!recordsOf && why.length) { this.c.error(d, `${d.name.text} cannot be an array of ${rowClass ? `${this.className(rowClass)}s` : "records"}: ${why[0]}. A row holds numbers, booleans, units, arrays of those, and records or instances of the same.`); continue; }
      if (recordsOf) {
        const records = this.declareRecords(d.name.text, init, recordsOf, d, rowClass);
        if (records) this.scope.bind(d, records);
        continue;
      }
      const keyedAs = this.keyedForm(init, type);
      if (keyedAs && keyedAs !== "record" && this.anyNumberKeys(type)) {
        const hash = this.declareHash(d.name.text, keyedAs, init, type, d);
        if (hash) this.scope.bind(d, hash);
        continue;
      }
      if (keyedAs) {
        const keyed = this.declareKeyed(d.name.text, keyedAs, init, type, d);
        if (keyed) this.scope.bind(d, keyed);
        continue;
      }
      if ((this.c.checker.isArrayType(type) || this.c.checker.isTupleType(type)) && this.isTextType(this.c.checker.getIndexTypeOfType(type, ts.IndexKind.Number) ?? type)) {
        const texts = this.declareTexts(d.name.text, d.initializer, d);
        if (texts) this.scope.bind(d, texts);
        continue;
      }
      if (this.c.checker.isArrayType(type) || this.c.checker.isTupleType(type)) {
        const a = this.declareArray(d.name.text, d.initializer, type, d);
        if (a) this.scope.bind(d, { kind: "array", a });
        continue;
      }
      if (this.isTextType(type)) {
        if (ts.isCallExpression(init) && this.isLibraryCall(init, "shared")) { this.c.error(init, "shared() holds a number or a boolean."); continue; }
        const v = this.declareText(d.name.text, d.initializer, this.textKept(d.initializer, (left) => ts.isIdentifier(left) && declarationOf(ts, this.c.checker, left) === d), this.sourceOf(d.name), d);
        this.scope.bind(d, { kind: "var", v });
        continue;
      }
      const kind = this.kindOf(type);
      // `let best: number | undefined`, `const x = xs.find(…)` (B9): the value and whether there is one.
      const maybe = kind && kind !== "boolean" ? null : this.maybeKind(type);
      if (maybe) { const b = this.declareMaybe(d.name.text, maybe, type, d.initializer, d); if (b) this.scope.bind(d, b); continue; }
      // `const x = xs.find(…)` would be a number or undefined: searchCall says what to write instead.
      if (!kind && ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && (init.expression.name.text === "find" || init.expression.name.text === "findLast")) {
        const over = this.overOf(init.expression.expression);
        if (over) { this.searchCall(init, over, init.expression.name.text, over.kind === "array" ? over.a.kind : "number"); continue; }
      }
      // `const v = await Promise.race([wave(), sleep(…)])` is a number or nothing.
      const race = !kind ? this.promiseCall(init) : undefined;
      if (race && race !== "all") { this.c.error(d, `${d.name.text} would be ${this.c.checker.typeToString(type)}: Promise.${race} gives the value of the branch that ends first, so every branch gives one. Give a sleep() or an until() a value with .then(() => …).`); continue; }
      // `let target: Enemy | null`, `let s: Shape = …` (B9): a variable that may be none, or one of several classes — they are kept by reference.
      if (!kind) { const wanted = this.instanceClasses(type); if (wanted && this.needRef(wanted)) { this.c.error(d, `${d.name.text} is ${this.c.checker.typeToString(type)}: its classes are kept by reference.`); continue; } }
      // `const both = command(…) && bring(…)`: conditions of the game, kept to be asked where the name is tested, as
      // `const there = bring(…)` is (the script hoists that one itself; `&&` of two is the program's).
      if (!kind) { const conds = this.conditionsOf(init); if (conds) { this.scope.bind(d, { kind: "value", value: conds }); continue; } }
      if (!kind) { this.c.error(d, `Variables hold numbers, booleans, texts, units of the game or records of them ({ lives: 3 }); ${d.name.text} is ${this.c.checker.typeToString(type)}.`); continue; }
      // `let total = shared(0)`: one cell for every player of a per-player program, initialised with the argument.
      const shared = ts.isCallExpression(init) && this.isLibraryCall(init, "shared") ? init : null;
      if (shared && shared.arguments.length !== 1) { this.c.error(init, "shared() takes the initial value: shared(0) or shared(false)."); continue; }
      if (shared && kind === "unit") { this.c.error(init, "shared() holds a number or a boolean."); continue; }
      const initializer = shared ? shared.arguments[0] : d.initializer;
      const v = this.newVar(d.name.text, kind, this.sourceOf(d.name), { shared: !!shared, ...(kind === "number" ? this.widthOf(type) : {}) });
      this.emitDeclare(v, initializer, d);
      // Bound after the initialiser: `let x = x` is the checker's error, not a self-reference here.
      this.scope.bind(d, { kind: "var", v });
    }
  }

  /** `declare` with its initial value; a number's that fails to compile still declares the variable (as before, the cell is taken). */
  private emitDeclare(v: VarDecl, initializer: TS.Expression, at: TS.Node) {
    const { ts } = this;
    if (v.kind === "number") {
      const value = this.num(initializer);
      // (`const p = OWN[i];` of a parameter known at the call is known there too.)
      if (this.attempts && value && ts.isVariableDeclaration(at) && at.parent.flags & ts.NodeFlags.Const && this.allKnown(value)) this.knownAtCall.add(v.id);
      this.emit({ kind: "declare", decl: v, init: value ?? num(0), ...(value ? {} : { failed: true }), at: this.at(at), label: this.label(at) }, at);
    } else if (v.kind === "unit") {
      const value = this.unitExpr(initializer);
      this.emit({ kind: "declare", decl: v, init: value ?? NO_UNIT, ...(value ? {} : { failed: true }), at: this.at(at), label: this.label(at) }, at);
    } else {
      this.emit({ kind: "declare", decl: v, init: this.boolValue(initializer), at: this.at(at), label: this.label(at) }, at);
    }
  }

  /** The three arrays of an array of units, in the order a unit's parts are kept. */
  private unitArrays(of: Extract<Binding, { kind: "units" }>): [ArrayDecl, "ptr" | "epd" | "uid"][] {
    return [[of.ptr, "ptr"], [of.epd, "epd"], [of.uid, "uid"]];
  }

  /** A unit as something whose three parts can be taken without finding it three times: a variable as it is, anything else into a temporary. */
  private unitTemp(unit: UnitExpr, at: TS.Node): UnitExpr {
    if (unit.kind === "unitVar" || unit.kind === "unitNull") return unit;
    const t = this.newVar("(unit)", "unit", this.at(at), { temp: true });
    this.emit({ kind: "declare", decl: t, init: unit, at: this.at(at), label: this.label(at) }, at);
    return unitRef(t);
  }

  /** `let squad: Unit[] = []`, `let pair = [first(a), first(b)]`: three arrays of numbers, a unit a cell of each. */
  private declareUnits(name: string, initializer: TS.Expression, at: TS.Node): Binding | null {
    const { ts } = this;
    const init = this.unwrap(initializer);
    if (ts.isArrayLiteralExpression(init) && init.elements.length > 0 && init.elements.every((x) => ts.isSpreadElement(x))) {
      // `[...squad]`, `[...marked.keys(), ...others]`: a copy, one that grows.
      const parts: Extract<Binding, { kind: "units" }>[] = [];
      for (const x of init.elements) { const from = this.listOf((x as TS.SpreadElement).expression); const units = from?.kind === "hash" ? this.hashList(from, "keys", undefined, x) : from; if (units?.kind !== "units") { this.c.error(x, "... here spreads an array of units."); return null; } parts.push(units); }
      const made = this.emptyLike(parts[0], name, at);
      for (const from of parts) this.appendList(made, from, at);
      return made;
    }
    if (!ts.isArrayLiteralExpression(init) || init.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) { this.c.error(init, `${name} is written out unit by unit ([first(…), nearest(…)]), or starts empty and is pushed to.`); return null; }
    // Written empty, it can only be one that grows — pushed to here, or by a function it is handed to.
    const dynamic = this.body.plan.grows.has(at) || init.elements.length === 0;
    if (init.elements.length < (dynamic ? 0 : 1) || init.elements.length > MAX_ARRAY) { this.c.error(init, dynamic ? `An array of a program starts with at most ${MAX_ARRAY} units.` : `An array of a program has 1 to ${MAX_ARRAY} units; one that starts empty is one something pushes to.`); return null; }
    const units: UnitExpr[] = [];
    for (const x of init.elements) { const u = this.unitExpr(x); if (!u) return null; units.push(this.unitTemp(u, x)); }
    const make = (part: string) => { const a = this.newArray(`${name} (${part})`, "number", units.length, this.sourceOf(at), { unsigned: true }); if (dynamic) a.dynamic = true; return a; };
    const squad = { kind: "units" as const, name, ptr: make("ptr"), epd: make("epd"), uid: make("uid") };
    for (const [a, part] of this.unitArrays(squad)) this.emit({ kind: "declareArray", array: a.id, init: units.map((unit): NumExpr => ({ kind: "unitPart", unit, part, at: this.at(at) })), at: this.at(at), label: this.label(at) }, at);
    return squad;
  }

  /** `squad[i]` as a unit: the three numbers at i. An index that is more than a constant or a variable is worked out once. */
  private unitAtIndex(of: Extract<Binding, { kind: "units" }>, index: NumExpr, at: TS.Node): UnitExpr {
    const i = this.temp(index, at);
    const cell = (a: ArrayDecl): NumExpr => ({ kind: "element", array: a.id, index: i, at: this.at(at) });
    return this.mark<UnitExpr>({ kind: "unitAt", ptr: cell(of.ptr), epd: cell(of.epd), uid: cell(of.uid), at: this.at(at) }, at);
  }

  /** `squad.push(u)`, `squad.pop()` standing on their own; the three arrays move together. */
  /**
   * The rows of a list from `start` on: `remove` of them taken out (their blocks given back, when `owner` says its rows
   * own any), room made for `insert` new ones in their place, the rest moved up or down to close or open the gap — as
   * JavaScript's `splice` has it, `start` counted from the end when below zero and both kept inside the list. The new
   * rows are left empty (their cells 0) for the caller to fill; what comes back is the place of the first.
   */
  private spliceRows(columns: ArrayDecl[], owner: Records | null, start: NumExpr, remove: NumExpr | null, insert: number, e: TS.Node): VarDecl {
    const b = this.irAt(e);
    for (const a of columns) a.dynamic = true;
    const len = b.num("(length)"), s0 = b.num("(start)"), d = b.num("(removed)"), k = b.num("(row)"), g = b.num("(gap)");
    const length = (): NumExpr => ({ kind: "length", array: columns[0].id, at: b.at });
    const move = (to: NumExpr, from: NumExpr): Stmt[] => columns.map((a): Stmt => ({ kind: "store", array: a.id, index: to, value: { kind: "element", array: a.id, index: from, at: b.at }, at: b.at, label: b.label }));
    const min = (x: NumExpr, y: NumExpr): NumExpr => ({ kind: "intrinsic", name: "min", args: [x, y], at: b.at, label: b.label });
    const max = (x: NumExpr, y: NumExpr): NumExpr => ({ kind: "intrinsic", name: "max", args: [x, y], at: b.at, label: b.label });
    this.emit(b.declare(len, length()), e);
    this.emit(b.declare(s0, { kind: "ternary", cond: b.cmp("<", start, b.n(0)), whenTrue: max(b.add(b.ref(len), start), b.n(0)), whenFalse: min(start, b.ref(len)), at: b.at, label: b.label }), e);
    this.emit(b.declare(d, remove ? max(b.n(0), min(remove, b.sub(b.ref(len), b.ref(s0)))) : b.sub(b.ref(len), b.ref(s0))), e);
    if (owner && this.owns(owner)) {
      this.emit(b.declare(k, b.ref(s0)), e);
      this.out.push(b.loop(b.cmp("<", b.ref(k), b.add(b.ref(s0), b.ref(d))), [...this.collect(() => this.releaseRow(owner, b.ref(k), e)), b.set(k, b.add(b.ref(k), b.n(1)))]));
    } else this.emit(b.declare(k, b.n(0)), e);
    // Fewer rows: those after the gap move down, and the end is cut off (what it held has moved, so nothing goes back).
    this.out.push(b.when(b.cmp(">", b.ref(d), b.n(insert)), [
      b.declare(g, b.sub(b.ref(d), b.n(insert))),
      b.set(k, b.add(b.ref(s0), b.n(insert))),
      b.loop(b.cmp("<", b.add(b.ref(k), b.ref(g)), b.ref(len)), [...move(b.ref(k), b.add(b.ref(k), b.ref(g))), b.set(k, b.add(b.ref(k), b.n(1)))]),
      ...columns.map((a): Stmt => ({ kind: "setLength", array: a.id, value: b.sub(b.ref(len), b.ref(g)), at: b.at, label: b.label })),
    ]));
    // More rows: as many pushed at the end, and those after the gap move up into them, the last first.
    this.out.push(b.when(b.cmp("<", b.ref(d), b.n(insert)), [
      b.declare(g, b.sub(b.n(insert), b.ref(d))),
      b.set(k, b.n(0)),
      b.loop(b.cmp("<", b.ref(k), b.ref(g)), [...columns.map((a): Stmt => ({ kind: "push", array: a.id, value: num(0), at: b.at, label: b.label })), b.set(k, b.add(b.ref(k), b.n(1)))]),
      b.set(k, b.sub(b.add(b.ref(len), b.ref(g)), b.n(1))),
      b.loop(b.cmp(">=", b.ref(k), b.add(b.ref(s0), b.n(insert))), [...move(b.ref(k), b.sub(b.ref(k), b.ref(g))), b.set(k, b.sub(b.ref(k), b.n(1)))]),
    ]));
    // The new rows hold copies of rows that moved: emptied, so that filling them gives nothing of those back.
    for (let i = 0; i < insert; i++) for (const a of columns) this.emit({ kind: "store", array: a.id, index: b.add(b.ref(s0), b.n(i)), value: a.kind === "boolean" ? FALSE : num(0), at: b.at, label: b.label }, e);
    return s0;
  }

  /** A place counted from the end when below zero: `at(-1)` is the last. */
  private fromEnd(i: NumExpr, length: NumExpr, e: TS.Node): NumExpr {
    if (i.kind === "const") return i.value >= 0 ? i : { kind: "binary", op: "+", left: length, right: i, at: this.at(e), label: this.label(e) };
    const [first, t] = this.twice(i, e);
    return { kind: "ternary", cond: { kind: "compare", op: "<", left: first, right: num(0), at: this.at(e), label: this.label(e) }, whenTrue: { kind: "binary", op: "+", left: length, right: t, at: this.at(e), label: this.label(e) }, whenFalse: t, at: this.at(e), label: this.label(e) };
  }

  /** `start` and `deleteCount` of a `splice`, and the items after them; `shift` and `unshift` are splices too. Null with a diagnostic. */
  private spliceArgs(e: TS.CallExpression, method: string): { start: NumExpr; remove: NumExpr | null; items: readonly TS.Expression[] } | null {
    const args = e.arguments;
    if (args.some((a) => this.ts.isSpreadElement(a))) { this.c.error(e, `${method}() of a program takes its items one by one.`); return null; }
    if (method === "shift") return args.length ? (this.c.error(e, "shift() takes nothing."), null) : { start: num(0), remove: num(1), items: [] };
    if (method === "unshift") return { start: num(0), remove: num(0), items: args };
    if (!args.length) return { start: num(0), remove: num(0), items: [] };
    const start = this.num(args[0]);
    const remove = args[1] ? this.num(args[1]) : null;
    if (!start || (args[1] && !remove)) return null;
    return { start: this.temp(start, e), remove, items: args.slice(2) };
  }

  private unitsCall(e: TS.CallExpression, of: Extract<Binding, { kind: "units" }>, method: string) {
    const at = this.at(e);
    const label = this.label(e);
    if (method === "shift" || method === "unshift" || method === "splice") {
      const sp = this.spliceArgs(e, method);
      if (!sp) return;
      const units: UnitExpr[] = [];
      for (const x of sp.items) { const u = this.unitExpr(x); if (!u) return; units.push(this.unitTemp(u, x)); }
      const s0 = this.spliceRows(this.unitArrays(of).map(([a]) => a), null, sp.start, sp.remove, units.length, e);
      units.forEach((unit, i) => { for (const [a, part] of this.unitArrays(of)) this.emit({ kind: "store", array: a.id, index: { kind: "binary", op: "+", left: varRef(s0), right: num(i), at, label }, value: { kind: "unitPart", unit, part, at }, at, label }, e); });
      return;
    }
    if (method === "push" && e.arguments.length > 0) {
      for (const arg of e.arguments) {
        const found = this.unitExpr(arg);
        if (!found) return;
        const unit = this.unitTemp(found, arg);
        for (const [a, part] of this.unitArrays(of)) { a.dynamic = true; this.emit({ kind: "push", array: a.id, value: { kind: "unitPart", unit, part, at }, at, label }, e); }
      }
      return;
    }
    if (method === "pop" && e.arguments.length === 0) {
      for (const [a] of this.unitArrays(of)) { a.dynamic = true; this.emit({ kind: "pop", array: a.id, at, label }, e); }
      return;
    }
    this.c.error(e, `An array of units has push(unit), pop(), shift(), unshift(unit), splice(…), length, for…of, and forEach, filter, some, every, find, findIndex, sort and reverse; ${method}() is not one of them.`);
  }

  /** A number of the program as something that can be read twice without being worked out twice: itself when it is a constant or a variable, else a temporary holding it. */
  private temp(value: NumExpr, at: TS.Node, keep = false): NumExpr {
    // `keep`: the value as it is now, for good — a variable is copied too, since it may move afterwards.
    if (value.kind === "const" || (value.kind === "var" && !keep)) return value;
    const t = this.newVar("(index)", "number", this.at(at), { temp: true });
    this.emit({ kind: "declare", decl: t, init: value, at: this.at(at), label: this.label(at) }, at);
    return varRef(t);
  }

  /** What a row of an array of records holds, when a type is such an array. Null — with `why` filled in when a field is what stops it — otherwise. */
  private recordFields(type: TS.Type, why?: string[]): RowShape | null {
    const { ts } = this;
    const checker = this.c.checker;
    if (!checker.isArrayType(type) && !checker.isTupleType(type)) return null;
    const element = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
    // `Event[]` of `{ kind: "hit"; dmg: number } | { kind: "heal"; amt: number }` (B9): a row holds every kind's fields.
    const recordUnion = !!element?.isUnion() && element.types.every((t) => (t.flags & ts.TypeFlags.Object) !== 0 && !checker.isArrayType(t) && !checker.isTupleType(t) && !this.instanceClasses(t));
    if (!element || this.kindOf(element) || (!(element.flags & ts.TypeFlags.Object) && !recordUnion) || checker.isArrayType(element) || checker.isTupleType(element)) return null;
    return this.shapeOf(element, why);
  }

  /**
   * The fields of a record type, or of a class's instances — its methods and accessors are no fields, and a static is
   * the class's. A number, a boolean, a unit, an array of those (which a row keeps as one that grows), a record or an
   * instance of the same.
   */
  private shapeOf(element: TS.Type, why?: string[], within: readonly TS.Type[] = []): RowShape | null {
    const { ts } = this;
    const checker = this.c.checker;
    const fields: RowShape = new Map();
    const no = (what: string) => { why?.push(what); return null; };
    if (within.includes(element)) return no("it holds itself, and a row has every one of its cells when the script is built");
    if (within.length > 8) return no("it is nested more than nine deep, one record inside another");
    // A union of records (B9): every member's fields, one column each; a field of one kind only is empty in the others' rows.
    if (element.isUnion() && element.types.every((t) => (t.flags & ts.TypeFlags.Object) !== 0)) {
      for (const t of element.types) {
        const one = this.shapeOf(t, why, within);
        if (!one) return null;
        for (const [k, f] of one) {
          const had = fields.get(k);
          if (had && JSON.stringify(had) !== JSON.stringify(f)) return no(`${k} is of two kinds in the records it may be`);
          fields.set(k, f);
        }
      }
      this.unionShapes.add(fields);
      return fields;
    }
    for (const p of checker.getPropertiesOfType(element)) {
      const d = p.valueDeclaration;
      if (d && (ts.isMethodDeclaration(d) || ts.isAccessor(d))) continue;
      const t = checker.getTypeOfSymbol(p);
      // `#hp` is kept under the name it is written with, not the one the checker makes of it.
      const key = d && (ts.isPropertyDeclaration(d) || ts.isParameter(d)) ? this.memberKey(d.name as TS.PropertyName) ?? p.name : p.name;
      const kind = this.kindOf(t);
      if (kind === "number" || kind === "boolean") { fields.set(key, { kind, width: kind === "number" ? this.widthOf(t) : {} }); continue; }
      const maybe = kind ? null : this.maybeKind(t);
      if (maybe) { fields.set(key, { kind: "maybe", of: maybe, width: maybe === "number" ? this.widthOf(checker.getNonNullableType(t)) : {} }); continue; }
      if (kind === "unit") { fields.set(key, { kind: "unit" }); continue; }
      if (this.isTextType(t)) { fields.set(key, { kind: "text" }); continue; }
      if (checker.isArrayType(t) || checker.isTupleType(t)) {
        const el = checker.getIndexTypeOfType(t, ts.IndexKind.Number);
        const of = el ? this.kindOf(el) : null;
        if (of === "unit") fields.set(key, { kind: "squad" });
        else if (of) fields.set(key, { kind: "list", of, width: of === "number" && el ? this.widthOf(el) : {} });
        else if (el && this.instanceClasses(el) && this.needRef(this.instanceClasses(el)!)) return no(`${key} is an array of instances, which are kept by reference`);
        else return no(`${key} is an array of something other than numbers, booleans or units`);
        continue;
      }
      { const wanted = this.refWanted(t); if (wanted && this.needRef(wanted)) return no(`${key} is ${checker.typeToString(t)}, whose classes are kept by reference`); }
      if (!(t.flags & ts.TypeFlags.Object)) return no(`${key} is ${checker.typeToString(t)}`);
      if (["Map", "Set"].includes(t.symbol?.name ?? "") && t.symbol?.declarations?.every((x) => x.getSourceFile().isDeclarationFile)) return no(`${key} is a ${t.symbol.name}`);
      const cls = this.classOfType(t);
      // An instance made elsewhere (`new Boss(game, i)`) is still the one it was: a row holds which, not a copy of what changes.
      if (cls) {
        const of = this.classOfType(element);
        if ((of ? this.sharedField(of, key) : this.sharedInRecords(key)) && this.typeChanges(t, cls, true) && this.needRef([cls])) return no(`${key} is ${checker.typeToString(t)}, whose classes are kept by reference`);
      }
      const inner = this.shapeOf(t, why, [...within, element]);
      if (!inner) return null;
      const typeArgs = cls && this.typeArgsOf(cls, t);
      fields.set(key, { kind: "record", shape: inner, ...(cls ? { cls } : {}), ...(typeArgs ? { typeArgs } : {}) });
    }
    return fields.size ? fields : no("it has no fields");
  }

  /** A row's shape: what the binding says, or — of an array whose every field is a number or a boolean — read off its arrays. */
  private rowShape(of: Records): RowShape {
    return of.shape ?? new Map([...of.fields].map(([f, a]) => [f, { kind: a.kind, width: {} }]));
  }

  /** The plain arrays a shape is kept in, by the key of each. */
  private columnsOf(shape: RowShape, prefix = ""): { key: string; kind: "number" | "boolean"; width: { bits?: 8 | 16; unsigned?: boolean } }[] {
    const handle = (key: string) => HANDLE_PARTS.map((part) => ({ key: `${key} ${part}`, kind: "number" as const, width: { unsigned: true } }));
    return [...shape].flatMap(([name, f]) => {
      const key = prefix + name;
      switch (f.kind) {
        case "unit": return UNIT_PARTS.map((part) => ({ key: `${key} ${part}`, kind: "number" as const, width: { unsigned: true } }));
        case "list": return handle(key);
        case "text": return TEXT_PARTS.map((part) => ({ key: `${key} ${part}`, kind: "number" as const, width: { unsigned: true } }));
        case "squad": return UNIT_PARTS.flatMap((part) => handle(`${key} ${part}`));
        case "record": return this.columnsOf(f.shape, `${key} `);
        case "maybe": return [{ key, kind: f.of, width: f.width }, { key: `${key} there`, kind: "boolean" as const, width: {} }];
        default: return [{ key, kind: f.kind, width: f.width }];
      }
    });
  }

  /** An array that grows inside a row, as the array of arrays that grow its four columns are. */
  private listsAt(of: Records, key: string, f: { of: "number" | "boolean"; width: { bits?: 8 | 16; unsigned?: boolean } }): Lists {
    const [ptr, len, room, k] = HANDLE_PARTS.map((part) => of.fields.get(`${key} ${part}`)!);
    return { kind: "lists", name: `${of.name}[…].${key.replace(/ /g, ".")}`, ptr, len, room, k, of: f.of, ...f.width };
  }

  /** Every array of arrays that grow a row's shape holds: what a row that goes has to give back. */
  private ownedLists(of: Records, shape = of.shape, prefix = ""): Lists[] {
    if (!shape) return [];
    return [...shape].flatMap(([name, f]): Lists[] => {
      const key = prefix + name;
      if (f.kind === "list") return [this.listsAt(of, key, f)];
      if (f.kind === "squad") return UNIT_PARTS.map((part) => this.listsAt(of, `${key} ${part}`, { of: "number", width: { unsigned: true } }));
      return f.kind === "record" ? this.ownedLists(of, f.shape, `${key} `) : [];
    });
  }

  /** Every text a row's shape holds, as the three columns each is kept in. */
  private ownedTexts(of: Records, shape = of.shape, prefix = ""): Extract<Binding, { kind: "textAt" }>[] {
    if (!shape) return [];
    return [...shape].flatMap(([name, f]) => {
      const key = prefix + name;
      if (f.kind === "text") return [this.textCells(of, key, num(0))];
      return f.kind === "record" ? this.ownedTexts(of, f.shape, `${key} `) : [];
    });
  }

  private textCells(of: Records, key: string, index: NumExpr): Extract<Binding, { kind: "textAt" }> {
    const [addr, block, chars] = TEXT_PARTS.map((part) => of.fields.get(`${key} ${part}`)!);
    return { kind: "textAt", addr, block, chars, index };
  }

  /** Whether a row owns blocks of the heap — arrays that grow, texts — which it gives back when it goes, and which a copy of it has to have its own of. */
  private owns(of: Records): boolean {
    return this.ownedLists(of).length + this.ownedTexts(of).length > 0;
  }

  /** The row at `index` gives back the blocks of the arrays and the texts it holds. */
  private releaseRow(of: Records, index: NumExpr, node: TS.Node) {
    if (!this.owns(of)) return;
    const i = this.temp(index, node);
    for (const l of this.ownedLists(of)) this.emit({ kind: "declareArray", array: this.innerOf(l, i, node).id, init: [], at: this.at(node), label: this.label(node) }, node);
    for (const t of this.ownedTexts(of)) this.emit({ kind: "releaseText", block: t.block.id, index: i, at: this.at(node), label: this.label(node) }, node);
  }

  /** The rows from `from` on give their blocks back: they are about to go. */
  private releaseFrom(of: Records, from: NumExpr, node: TS.Node) {
    for (const l of this.ownedLists(of)) this.releaseRows(l, from, node);
    const texts = this.ownedTexts(of);
    if (!texts.length) return;
    const at = this.at(node);
    const label = this.label(node);
    const i = this.newVar(`(row of ${of.name})`, "number", at, { temp: true });
    this.emit({ kind: "declare", decl: i, init: from, at, label }, node);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: texts[0].block.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }],
      body: texts.map((t): Stmt => ({ kind: "releaseText", block: t.block.id, index: varRef(i), at, label })), at, label }, node);
  }

  /** A text kept in cells, as the text it is. */
  private textAtCells(b: Extract<Binding, { kind: "textAt" | "textOf" }>, at: TS.Node): TextExpr {
    if (b.kind === "textOf") return this.mark<TextExpr>({ kind: "textOf", array: b.a.id, index: b.index, at: this.at(at) }, at);
    return this.mark<TextExpr>({ kind: "textAt", addr: b.addr.id, block: b.block.id, chars: b.chars.id, index: b.index, at: this.at(at) }, at);
  }

  private storeTextAt(b: Extract<Binding, { kind: "textAt" }>, value: TextExpr, node: TS.Node) {
    this.emit({ kind: "storeText", addr: b.addr.id, block: b.block.id, chars: b.chars.id, index: b.index, value, at: this.at(node), label: this.label(node) }, node);
  }

  /**
   * The class an array of instances holds. Every instance's class is known when the script is built and a row has the
   * fields of one class, so an array declared of a class that others extend holds what is put into it — every `new`
   * written into its first value, pushed to it or stored in it, which have to be of one class. Undefined when the
   * elements are not instances; null, with a diagnostic, when they are of two classes.
   */
  private rowClass(type: TS.Type, d: TS.VariableDeclaration | TS.PropertyDeclaration): TS.ClassDeclaration | null | undefined {
    const { ts } = this;
    if (!this.c.checker.isArrayType(type) && !this.c.checker.isTupleType(type)) return undefined;
    const element = this.c.checker.getIndexTypeOfType(type, ts.IndexKind.Number);
    // An array of references (B9) is an array of numbers.
    if (element && this.refClasses(element)) return undefined;
    const declared = element && this.classOfType(element);
    if (!declared) return undefined;
    const made = new Set<TS.ClassDeclaration>();
    const take = (x: TS.Expression) => { const n = this.unwrap(x); const c = ts.isNewExpression(n) ? this.classOf(n.expression) : undefined; if (c) made.add(c); };
    const mine = (x: TS.Expression): boolean => {
      const e = this.unwrap(x);
      if (ts.isIdentifier(e)) return declarationOf(ts, this.c.checker, e) === d;
      return ts.isPropertyAccessExpression(e) && this.c.checker.getSymbolAtLocation(e.name)?.valueDeclaration === d;
    };
    const walk = (n: TS.Node) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "push" && mine(n.expression.expression)) n.arguments.forEach(take);
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isElementAccessExpression(n.left) && mine(n.left.expression)) take(n.right);
      ts.forEachChild(n, walk);
    };
    walk(this.body.plan.root);
    const init = d.initializer && this.unwrap(d.initializer);
    if (init && ts.isArrayLiteralExpression(init)) init.elements.forEach(take);
    if (made.size > 1 && this.needRef([...made, ...(this.instanceClasses(element) ?? [])])) { this.c.error(d, `${d.name.getText(this.body.sf)} holds instances of several classes, so they are kept by reference.`); return null; }
    if (made.size > 1) { this.c.error(d, `${d.name.getText(this.body.sf)} would hold ${[...made].map((c) => this.className(c)).join(" and ")}: an array of instances holds one class, since a row has the fields of one. Keep an array for each.`); return null; }
    return [...made][0] ?? declared;
  }

  /** The type of a class's instances. */
  private instanceType(cls: TS.ClassDeclaration): TS.Type {
    return this.c.checker.getDeclaredTypeOfSymbol(this.c.checker.getSymbolAtLocation(cls.name ?? cls)!);
  }

  /**
   * A row of an array of instances from `new Wave(3, 40)`: a row of nothing, and the constructor run on it — the row is
   * `this`, so what the class declares and what the constructor assigns go straight into its cells. When what `new` is
   * handed may read the array itself (`waves.push(new Wave(waves.length))`, a call among the arguments), the row is not
   * there yet in JavaScript while they are worked out: then the instance is made on its own and copied in. Null with a diagnostic.
   */
  private newRow(of: { name: string; cls?: TS.ClassDeclaration }, made: TS.NewExpression, shape: RowShape, held?: Records): RowValues | null {
    const { ts } = this;
    const cls = this.classOf(made.expression);
    if (!of.cls || cls !== of.cls) { this.c.error(made, of.cls ? `${of.name} holds instances of ${this.className(of.cls)}, and a row has the fields of that class; this is ${cls ? `a ${this.className(cls)}` : "something else"}.` : `${of.name} holds records written out: { … }.`); return null; }
    let reads = false;
    const look = (n: TS.Node) => {
      if (reads) return;
      if (ts.isCallExpression(n)) { reads = true; return; }
      if (held && (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || n.kind === ts.SyntaxKind.ThisKeyword) && this.bindingOf(n as TS.Expression) === held) { reads = true; return; }
      ts.forEachChild(n, look);
    };
    for (const arg of made.arguments ?? []) if (!this.evaluate(arg)) look(arg);
    if (reads) return this.copiedRow(of, made, shape, cls);
    const out: RowValues = { cells: new Map(this.columnsOf(shape).map(({ key, kind }) => [key, kind === "number" ? num(0) : FALSE])), fill: [] };
    out.fill.push((records, index) => {
      const self = this.rowOf(records, index) as Instance;
      this.onRow.set(self, { of: records, index, shape });
      return this.construct(cls, made.arguments ?? [], self, made, `${of.name}[…]`);
    });
    return out;
  }

  /** The variables that are a row of an array and may be given another: which array, and the variable that says which row. */
  private readonly rowVars = new WeakMap<Binding, { of: Records; place: VarDecl }>();
  /** The rows a name that is not given another holds (`const it = ITEMS[i]`, what find() gave): of which array, and which. */
  private readonly rowPlaces = new WeakMap<Binding, { of: Records; place: NumExpr }>();

  /** The rows a constructor is running on, by the instance each is: where a field's first value goes. */
  private readonly onRow = new WeakMap<Instance, { of: Records; index: NumExpr; shape: RowShape }>();

  /** A field of a row given a value while its constructor runs: what the class declares it with, or the constructor's parameter that declares it. */
  private rowFieldGiven(self: Instance, key: string, src: FieldSource, at: TS.Node): boolean {
    const row = this.onRow.get(self)!;
    const f = row.shape.get(key);
    if (!f) { this.c.error(at, `${row.of.name} has no ${key} in its rows.`); return false; }
    const out: RowValues = { cells: new Map(), fill: [] };
    if (!this.rowField(row.of.name, key, f, src, out, at)) return false;
    // An array's handle and a text's cells are nothing in a new row, and are filled below: only what is a value is stored.
    const fresh = row.index.kind === "var" && this.freshRows.has(row.index.id);
    if (f.kind !== "list" && f.kind !== "squad" && f.kind !== "text") for (const [column, value] of out.cells) { const st = this.emit({ kind: "store", array: row.of.fields.get(column)!.id, index: row.index, value, at: this.at(at), label: this.label(at) }, at); if (fresh) this.freshStores.add(st); }
    return out.fill.every((fill) => fill(row.of, row.index));
  }

  /** The instance made in variables of its own, and its fields the row's values. */
  private copiedRow(of: { name: string }, made: TS.NewExpression, shape: RowShape, cls: TS.ClassDeclaration): RowValues | null {
    const instance = this.instantiate(made, `(new ${this.className(cls)})`);
    if (!instance) return null;
    const out: RowValues = { cells: new Map(), fill: [] };
    for (const [field, f] of shape) if (!this.rowField(of.name, field, f, instance.fields.has(field) ? { binding: instance.fields.get(field)! } : undefined, out, made)) return null;
    // The instance was only made to be the row: the arrays it held were copied into the row's, and give their blocks back.
    out.fill.push(() => { this.releaseHeld(instance, made); return true; });
    return out;
  }

  /** The arrays that grow of a record nothing reaches any more give their blocks back. */
  private releaseHeld(b: Binding, node: TS.Node) {
    const free = (a: ArrayDecl) => { if (a.dynamic && !a.through && !a.slice) this.emit({ kind: "declareArray", array: a.id, init: [], at: this.at(node), label: this.label(node) }, node); };
    if (b.kind === "var" && b.v.kind === "text" && b.v.text === "made") this.emit({ kind: "assignText", target: b.v.id, value: { kind: "text", text: "" }, at: this.at(node), label: this.label(node) }, node);
    else if (b.kind === "array") free(b.a);
    else if (b.kind === "units") [b.ptr, b.epd, b.uid].forEach(free);
    else if (b.kind === "record") for (const inner of b.fields.values()) this.releaseHeld(inner, node);
  }

  /**
   * One field of a row from what it is given — a value the script has, an expression, or something of the program's —
   * as the values of its columns; an array it holds is filled once the row is there (`fill`), since it is reached
   * through the row. False with a diagnostic.
   */
  private rowField(name: string, key: string, f: RowField, src: FieldSource | undefined, out: RowValues, at: TS.Node): boolean {
    const { ts } = this;
    const field = key.replace(/ /g, ".");
    if (!src) { this.c.error(at, `${name}: ${field} is missing.`); return false; }
    const where = "expr" in src ? src.expr : at;
    const zero = (k: string) => HANDLE_PARTS.forEach((part) => out.cells.set(`${k} ${part}`, num(0)));
    switch (f.kind) {
      case "number": case "boolean": {
        let v: NumExpr | BoolExpr | null;
        if ("value" in src) {
          if (f.kind === "boolean") { if (typeof src.value !== "boolean") { this.c.error(where, `${name}: ${field} is true or false, got ${describe(src.value)}.`); return false; } v = { kind: "const", value: src.value }; }
          else v = this.constOf({ value: src.value }, where);
        } else if ("expr" in src) v = f.kind === "number" ? this.num(src.expr) : this.boolValue(src.expr);
        // (An instance kept by reference — `new Boss(this)` — is its row.)
        else v = src.binding.kind === "record" ? (f.kind === "number" && src.binding.ref ? (src.binding.ref.place as NumExpr) : null) : (this.valueOf(src.binding, f.kind, where) as NumExpr | BoolExpr | null);
        if (!v) { if ("binding" in src && src.binding.kind === "record") this.c.error(where, `${name}: ${field} takes an instance that is kept by reference, and this one is kept in variables of its own.`); return false; }
        out.cells.set(key, out.acts ? this.heldCell(v, where, { ...f.width, kind: f.kind }) : v);
        return true;
      }
      case "maybe": {
        let got: { value: NumExpr | BoolExpr; there: BoolExpr } | null;
        if ("value" in src) got = src.value === undefined || src.value === null ? { value: f.of === "number" ? num(0) : FALSE, there: FALSE } : (() => { const v = f.of === "number" ? this.constOf({ value: src.value }, where) : typeof src.value === "boolean" ? { kind: "const" as const, value: src.value } : null; return v ? { value: v, there: TRUE } : null; })();
        else if ("expr" in src) got = this.maybeValue(src.expr, f.of);
        else if (src.binding.kind === "maybe") { const both = this.bothOf(src.binding, where, true); got = { value: this.valueOf(both.value, f.of, where) as NumExpr | BoolExpr, there: this.thereOf(both, where) }; }
        else got = (() => { const v = this.valueOf(src.binding, f.of, where) as NumExpr | BoolExpr | null; return v ? { value: v, there: TRUE } : null; })();
        if (!got) return false;
        out.cells.set(key, out.acts ? this.heldCell(got.value, where, { ...f.width, kind: f.of }) : got.value);
        out.cells.set(`${key} there`, out.acts ? this.heldCell(got.there, where, { kind: "boolean" }) : got.there);
        return true;
      }
      case "unit": {
        let u: UnitExpr | null;
        if ("value" in src) { if (src.value !== null && src.value !== undefined) { this.c.error(where, `${name}: ${field} is a unit of the game, got ${describe(src.value)}.`); return false; } u = NO_UNIT; }
        else u = "expr" in src ? this.unitExpr(src.expr) : (this.valueOf(src.binding, "unit", where) as UnitExpr | null);
        if (!u) return false;
        const unit = this.unitTemp(u, where);
        for (const part of UNIT_PARTS) out.cells.set(`${key} ${part}`, { kind: "unitPart", unit, part, at: this.at(where) });
        return true;
      }
      case "text": {
        for (const part of TEXT_PARTS) out.cells.set(`${key} ${part}`, num(0));
        // One that reads cells (`n${rs.length}`), or beside something that does: made before the row is there, or its old fields are gone.
        let held: VarDecl | undefined, early: TextExpr | null = null;
        if ("expr" in src) {
          early = this.text(src.expr);
          if (!early) return false;
          if (readsCells(early) || ((ts.isObjectLiteralExpression(at) || ts.isNewExpression(at)) && this.does(at))) {
            held = this.newVar(`(${field})`, "text", this.at(where), { temp: true, text: "made" });
            this.emit({ kind: "declare", decl: held, init: early, at: this.at(where), label: this.label(where) }, where);
          }
        }
        if ("binding" in src && src.binding.kind === "textAt") {
          const from = src.binding;
          if (readsCells(from.index)) out.reads = true;
          (out.ahead ??= []).push(() => {
            held = this.newVar(`(${field})`, "text", this.at(where), { temp: true, text: "made" });
            this.emit({ kind: "declare", decl: held, init: this.textAtCells(from, where), at: this.at(where), label: this.label(where) }, where);
          });
        }
        out.fill.push((of, index) => {
          let value: TextExpr | null;
          if (held) {
            this.storeTextAt(this.textCells(of, key, index), { kind: "textVar", id: held.id }, where);
            this.emit({ kind: "assignText", target: held.id, value: { kind: "text", text: "" }, at: this.at(where), label: this.label(where) }, where);
            return true;
          }
          if ("value" in src) { if (typeof src.value !== "string") { this.c.error(where, `${name}: ${field} is a text, got ${describe(src.value)}.`); return false; } value = this.literalText(src.value, where); }
          else if ("expr" in src) value = early;
          else if (src.binding.kind === "value" && typeof src.binding.value === "string") value = this.literalText(src.binding.value, where);
          else value = src.binding.kind === "var" && src.binding.v.kind === "text" ? { kind: "textVar", id: src.binding.v.id } : src.binding.kind === "textAt" || src.binding.kind === "textOf" ? this.textAtCells(src.binding, where) : null;
          if (!value) { if (!("expr" in src)) this.c.error(where, `${name}: ${field} is a text.`); return false; }
          this.storeTextAt(this.textCells(of, key, index), value, where);
          return true;
        });
        return true;
      }
      case "list": {
        zero(key);
        const early = "expr" in src ? this.writtenOut(src.expr, f) : undefined;
        if (early === null) return false;
        const source = (): ArrayDecl | undefined => {
          if ("value" in src) return undefined;
          const b = "expr" in src ? this.listOf(src.expr) : src.binding.kind === "inner" ? { kind: "array" as const, a: this.innerOf(src.binding.lists, src.binding.index, where) } : src.binding.kind === "row" ? { kind: "array" as const, a: this.windowOf(src.binding, where) } : src.binding;
          return b?.kind === "array" && b.a.kind === f.of ? b.a : undefined;
        };
        let kept: ArrayDecl | undefined, copied = false;
        const keep = () => {
          if ("expr" in src) { const e = this.unwrap(src.expr); if (ts.isArrayLiteralExpression(e) && e.elements.length === 0) return; }
          kept = source();
          if (kept?.through) { kept = this.copyAside(kept, field, where); copied = true; }
        };
        if (!early && !("value" in src) && !("expr" in src && this.evaluate(src.expr))) {
          // (A call beside something else that acts — `{ list: roll(), id: next() }` — where it stands.)
          if (out.acts && "expr" in src && this.does(src.expr)) keep(); else (out.ahead ??= []).push(keep);
        }
        if ("binding" in src ? src.binding.kind === "inner" && readsCells(src.binding.index) : "expr" in src && this.placedByLength(src.expr)) out.reads = true;
        out.fill.push((of, index) => {
          const into = () => this.innerOf(this.listsAt(of, key, f), index, where);
          if (kept) {
            this.copyCells(into(), kept, where);
            if (copied) this.emit({ kind: "declareArray", array: kept.id, init: [], at: this.at(where), label: this.label(where) }, where);
            return true;
          }
          if ("value" in src) {
            if (!Array.isArray(src.value)) { this.c.error(where, `${name}: ${field} is an array, got ${describe(src.value)}.`); return false; }
            if (src.value.length === 0) return true;
            const inner = into();
            for (const v of src.value as unknown[]) {
              const n = f.of === "boolean" ? (typeof v === "boolean" ? v : null) : this.asInteger({ value: v }, where);
              if (n === null) { if (f.of === "boolean") this.c.error(where, `Expected true or false, got ${describe(v)}.`); return false; }
              this.emit({ kind: "push", array: inner.id, value: typeof n === "boolean" ? { kind: "const", value: n } : num(n), at: this.at(where), label: this.label(where) }, where);
            }
            return true;
          }
          if (early) { const inner = into(); for (const v of early) this.emit({ kind: "push", array: inner.id, value: v, at: this.at(where), label: this.label(where) }, where); return true; }
          if ("expr" in src) { const e = this.unwrap(src.expr); return ts.isArrayLiteralExpression(e) && e.elements.length === 0 ? true : this.fillInner(into(), f.of, src.expr); }
          const from = source();
          if (!from) { this.c.error(where, `${name}: ${field} is an array of ${f.of}s.`); return false; }
          this.copyCells(into(), from, where);
          return true;
        });
        return true;
      }
      case "squad": {
        for (const part of UNIT_PARTS) zero(`${key} ${part}`);
        let kept: Record<(typeof UNIT_PARTS)[number], ArrayDecl> | undefined;
        if ("binding" in src ? src.binding.kind === "innerUnits" && readsCells(src.binding.index) : "expr" in src && this.placedByLength(src.expr)) out.reads = true;
        if ("binding" in src || ("expr" in src && !ts.isArrayLiteralExpression(this.unwrap(src.expr)))) (out.ahead ??= []).push(() => {
          const b = "expr" in src ? this.listOf(this.unwrap(src.expr)) : "binding" in src ? this.unitsOf(src.binding, where) : undefined;
          if (b?.kind !== "units") return;
          const aside = (a: ArrayDecl) => (a.through ? this.copyAside(a, field, where) : a);
          kept = { ptr: aside(b.ptr), epd: aside(b.epd), uid: aside(b.uid) };
        });
        out.fill.push((of, index) => {
          const i = this.temp(index, where, true);
          const inners = () => UNIT_PARTS.map((part) => [this.innerOf(this.listsAt(of, `${key} ${part}`, { of: "number", width: { unsigned: true } }), i, where), part] as const);
          if ("value" in src) { if (Array.isArray(src.value) && src.value.length === 0) return true; this.c.error(where, `${name}: ${field} is an array of units, which starts empty or with units of the game.`); return false; }
          if (kept) { for (const [a, part] of inners()) this.copyCells(a, kept[part], where); return true; }
          const e = "expr" in src ? this.unwrap(src.expr) : undefined;
          if (e && ts.isArrayLiteralExpression(e)) {
            if (e.elements.length === 0) return true;
            const into = inners();
            for (const x of e.elements) {
              const found = ts.isSpreadElement(x) || ts.isOmittedExpression(x) ? null : this.unitExpr(x);
              if (!found) { if (ts.isSpreadElement(x) || ts.isOmittedExpression(x)) this.c.error(x, `${field} is written out unit by unit.`); return false; }
              const unit = this.unitTemp(found, x);
              for (const [a, part] of into) this.emit({ kind: "push", array: a.id, value: { kind: "unitPart", unit, part, at: this.at(x) }, at: this.at(x), label: this.label(x) }, x);
            }
            return true;
          }
          const b = e ? this.listOf(e) : "binding" in src ? this.unitsOf(src.binding, where) : undefined;
          if (b?.kind !== "units") { this.c.error(where, `${name}: ${field} is an array of units.`); return false; }
          const from = { ptr: b.ptr, epd: b.epd, uid: b.uid };
          for (const [a, part] of inners()) this.copyCells(a, from[part], where);
          return true;
        });
        return true;
      }
      case "record": {
        let get: (sub: string) => FieldSource | undefined, order = [...f.shape];
        if ("value" in src) {
          const o = src.value;
          if (!o || typeof o !== "object" || Array.isArray(o)) { this.c.error(where, `${name}: ${field} is a record, got ${describe(o)}.`); return false; }
          get = (sub) => (sub in o ? { value: (o as Record<string, unknown>)[sub] } : undefined);
        } else {
          let b: Binding | null | undefined = "binding" in src ? src.binding : undefined;
          if ("expr" in src) {
            const e = this.unwrap(src.expr);
            if (ts.isObjectLiteralExpression(e)) { const from = this.literalSource(e); if (!from) return false; get = from; b = null; order = this.asWritten(e, f.shape); }
            else b = ts.isNewExpression(e) && this.classOf(e.expression) ? this.instantiate(e, `(new ${field})`) : this.bindingOf(e);
          }
          if (b !== null) {
            if (b?.kind !== "record") { if (b !== null) this.c.error(where, `${name}: ${field} is a record: { … }${f.cls ? `, or new ${this.className(f.cls)}(…)` : ""}.`); return false; }
            if (f.cls && b.cls !== f.cls) { this.c.error(where, `${name}: ${field} is a ${this.className(f.cls)} in every row, since a row has the fields of one class${b.cls ? `; this is a ${this.className(b.cls)}` : ""}.`); return false; }
            const fields = b.fields;
            get = (sub) => (fields.has(sub) ? { binding: fields.get(sub)! } : undefined);
          }
        }
        for (const [sub, inner] of order) if (!this.rowField(name, `${key} ${sub}`, inner, get!(sub), out, where)) return false;
        return true;
      }
    }
  }

  /** What `{ count: 4, ...w }` gives each field: the last to say what it is wins, as in JavaScript. Null with a diagnostic. */
  private literalSource(literal: TS.ObjectLiteralExpression): ((field: string) => FieldSource | undefined) | null {
    const { ts } = this;
    const whole = this.evaluate(literal)?.value;
    if (whole && typeof whole === "object") return (field) => (field in whole ? { value: (whole as Record<string, unknown>)[field] } : undefined);
    const spreads = new Map<TS.SpreadAssignment, Map<string, Binding>>();
    for (const x of literal.properties) if (ts.isSpreadAssignment(x)) { const from = this.spreadFields(x.expression); if (!from) return null; spreads.set(x, from); }
    return (field) => {
      for (const x of [...literal.properties].reverse()) {
        if ((ts.isPropertyAssignment(x) || ts.isShorthandPropertyAssignment(x)) && (ts.isIdentifier(x.name) || ts.isStringLiteralLike(x.name)) && x.name.text === field) return { expr: ts.isPropertyAssignment(x) ? x.initializer : x.name };
        const b = ts.isSpreadAssignment(x) ? spreads.get(x)?.get(field) : undefined;
        if (b) return b.kind === "value" ? { value: b.value } : { binding: b };
      }
      return undefined;
    };
  }

  /** Every cell of `from` pushed to `into`: what a copy of an array is. */
  private copyCells(into: ArrayDecl, from: ArrayDecl, node: TS.Node) {
    const at = this.at(node);
    const label = this.label(node);
    const i = this.newVar(`(index of ${from.name})`, "number", at, { temp: true });
    this.emit({ kind: "declare", decl: i, init: num(0), at, label }, node);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: from.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "push", array: into.id, value: { kind: "element", array: from.id, index: varRef(i), at }, at, label }], at, label }, node);
  }

  /** A binding as the array of units it is, a row's made one where it is used. */
  private unitsOf(b: Binding, node: TS.Node): Binding {
    if (b.kind !== "innerUnits") return b;
    const i = this.temp(b.index, node, true);
    return { kind: "units", name: b.name, ptr: this.innerOf(b.ptr, i, node, `${b.name} (ptr)`), epd: this.innerOf(b.epd, i, node, `${b.name} (epd)`), uid: this.innerOf(b.uid, i, node, `${b.name} (uid)`) };
  }

  /** A field of a record; of a row of a table, one that a program cannot look up is said to be so. */
  private fieldOf(of: Extract<Binding, { kind: "record" }>, name: string, at: TS.Node): Binding | undefined {
    const field = of.fields.get(name), why = field ? undefined : of.not?.get(name);
    if (why) throw new ValueError(at, why);
    return field;
  }

  /**
   * `waves[i]` where `waves` is a list the script made when it was built — the wave table written above the program — and
   * `i` a value of the program: a row of the table, whose columns are in the map once and which nothing writes. Of a
   * list of numbers, booleans or texts, which a program looks up as they are, only one with holes (`undefined`, null).
   */
  private tableAt(e: TS.ElementAccessExpression): Binding | undefined {
    if (this.evaluate(e.argumentExpression)) return undefined;
    const records = this.recordTable(e.expression);
    if (records) { const index = this.rowIndex(records, e.argumentExpression); return index ? this.rowOf(records, index) : undefined; }
    const list = this.evaluate(e.expression)?.value;
    if (!Array.isArray(list) || !list.length || !list.some((v) => v === undefined || v === null || Array.isArray(v))) return undefined;
    let column = this.columnLists.get(list);
    if (!column) {
      const made = this.tableColumn(e.expression.getText(this.body.sf).replace(/\s+/g, " "), list, e.expression, () => {});
      if (typeof made === "string") throw new ValueError(e, made);
      this.columnLists.set(list, column = made);
    }
    const index = this.num(e.argumentExpression);
    return index ? column(index) : undefined;
  }

  /** A list of records the script has, as the array of records a program reads: a table a field. */
  private recordTable(expr: TS.Expression): Records | undefined {
    const list = this.evaluate(expr)?.value;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ARRAY || !list.every(isRow)) return undefined;
    const known = this.recordLists.get(list);
    if (known) return known;
    const name = expr.getText(this.body.sf).replace(/\s+/g, " ");
    const fields = new Map<string, ArrayDecl>();
    const row = this.tableRow(name, list as Record<string, unknown>[], expr, (key, a) => fields.set(key, a), this.elementType(expr));
    // (A table of nothing a program can look up still has its length, and says of each field why not.)
    // (And one whose first column is of lists, many cells a row: the first is the one that has the table's length.)
    let columns = fields;
    if ([...fields.values()][0]?.length !== list.length) columns = new Map([["", this.newArray(name, "number", list.length, this.at(expr), { shared: true, values: list.map(() => 0) })], ...fields]);
    const records: Records = { kind: "records", name, fields: columns, table: row, rows: list };
    this.recordLists.set(list, records);
    return records;
  }

  /** The type of what a list holds. */
  private elementType(list: TS.Expression): TS.Type | undefined {
    return this.c.checker.getIndexTypeOfType(this.c.checker.getTypeAtLocation(list), this.ts.IndexKind.Number);
  }

  /** The columns of a table's records, those inside them too: the row at an index. */
  private tableRow(name: string, rows: Record<string, unknown>[], at: TS.Expression, keep: (key: string, a: ArrayDecl) => void, type?: TS.Type): (index: NumExpr) => Extract<Binding, { kind: "record" }> {
    const columns = new Map<string, (index: NumExpr) => Binding>(), not = new Map<string, string>();
    // (A field the rows may have, and none of them has: nothing, in every row.)
    const may = (type && this.c.checker.getPropertiesOfType(type)) ?? [];
    for (const field of new Set([...rows.flatMap((r) => Object.keys(r)), ...may.filter((p) => p.flags & this.ts.SymbolFlags.Optional).map((p) => p.name)])) {
      const prop = may.find((p) => p.name === field), of = prop && this.c.checker.getTypeOfSymbolAtLocation(prop, at);
      const column = this.tableColumn(`${name}.${field}`, rows.map((r) => r[field]), at, (key, a) => keep(key ? `${field} ${key}` : field, a), of);
      if (typeof column === "string") not.set(field, column); else columns.set(field, column);
    }
    return (index) => ({ kind: "record", fields: new Map([...columns].map(([field, column]) => [field, column(index)])), ...(not.size ? { not } : {}) });
  }

  /**
   * One column of a table the script has, by what is in it: numbers, booleans, texts, records of those, lists of numbers
   * or of booleans — each a table in the map — and, where some rows have nothing, beside it which do. What the cell at an
   * index is, or why a program cannot look one up.
   */
  private tableColumn(name: string, column: unknown[], at: TS.Expression, keep: (key: string, a: ArrayDecl) => void, type?: TS.Type): ((index: NumExpr) => Binding) | string {
    const where = this.at(at);
    const table = (key: string, kind: "number" | "boolean", values: number[], more: { fixed?: boolean; texts?: string[] } = {}): ArrayDecl => {
      const a = this.newArray(key ? `${name} (${key})` : name, kind, values.length, where, { shared: true, values, ...(values.some((v) => v > I32_MAX) ? { unsigned: true } : {}), ...more });
      keep(key, a);
      return a;
    };
    const there = column.map((v) => v !== undefined && v !== null), present = column.filter((_, i) => there[i]), whole = present.length === column.length;
    if (!present.length) return () => ({ kind: "maybe", value: { kind: "value", value: 0 }, there: { kind: "value", value: false } });
    /** The column itself where every row has a value; else with whether the row has one. */
    const some = (cell: (index: NumExpr) => Binding): ((index: NumExpr) => Binding) => {
      if (whole) return cell;
      const has = table("there", "boolean", there.map(Number));
      return (index) => ({ kind: "maybe", value: cell(index), there: { kind: "cell", a: has, index } });
    };
    if (present.every((v) => typeof v === "boolean")) {
      const a = table("", "boolean", column.map((v) => (v ? 1 : 0)));
      return some((index) => ({ kind: "cell", a, index }));
    }
    if (present.every((v) => typeof v === "number")) {
      const cells = this.tableCells(name, column.map((v) => (v ?? 0) as number));
      if (typeof cells === "string") return cells;
      const a = table("", "number", cells.values, cells.fixed ? { fixed: true } : {});
      return some((index) => ({ kind: "cell", a, index }));
    }
    if (present.every((v) => typeof v === "string")) {
      const texts = column.map((v) => (v ?? "") as string);
      if (texts.some((t) => hasTextMark(t))) return `A text in ${name} has name() or color() in it, which the game fills in when it is shown: such a text is written where it is used, not looked up.`;
      const a = table("", "number", texts.map((_, i) => i), { texts });
      return some((index) => ({ kind: "textOf", a, index }));
    }
    const varies = `${name} is not the same kind of thing in every record, so a program cannot look it up by a variable: choose with a switch, or an if.`;
    if (present.every((v) => typeof v === "function")) return `${name} is a function, and which one a call runs is settled when the script is built: choose with a switch on the record's place, or walk the table with for…of, where each record is known.`;
    if (present.every(Array.isArray)) {
      const rows = present as unknown[][], cells = rows.flat();
      const kind = cells.every((v) => typeof v === "number") ? "number" as const : cells.every((v) => typeof v === "boolean") ? "boolean" as const : null;
      if (!whole) return `${name} is a list in some records and nothing in others: write [] in those, and a program can look it up by a variable.`;
      if (!kind) return `${name} is a list of something other than numbers or booleans, which a program cannot look up by a variable: make it a table of its own, a record a row.`;
      const width = Math.max(1, ...rows.map((r) => r.length)), even = rows.every((r) => r.length === width);
      if (width * rows.length > MAX_TABLE) return `${name} comes to ${(width * rows.length).toLocaleString("en-US")} cells, every list as long as the longest: a program looks a value up in at most ${MAX_TABLE.toLocaleString("en-US")}.`;
      const flat = this.tableCells(name, rows.flatMap((r) => Array.from({ length: width }, (_, i) => Number(r[i] ?? 0))));
      if (typeof flat === "string") return flat;
      const a = table("", kind, flat.values, flat.fixed ? { fixed: true } : {});
      const uses = even ? undefined : table("length", "number", rows.map((r) => r.length));
      const again = (index: NumExpr): Row => ({ kind: "row", name, a, offset: this.scaled(index, width, null, at), length: width, ...(uses ? { uses: { kind: "element", array: uses.id, index, at: where } } : {}), of: { index, again } });
      return again;
    }
    if (present.every(isRow)) {
      if (!whole) return `${name} is a record in some rows of the table and nothing in others, which a program cannot look up by a variable: give every row one.`;
      return this.tableRow(name, present as Record<string, unknown>[], at, keep, type);
    }
    return varies;
  }

  /** The numbers of a table as its cells hold them, or why they cannot be. */
  private tableCells(name: string, list: number[]): { values: number[]; fixed?: boolean } | string {
    const bad = list.find((v) => !Number.isFinite(v) || (Number.isInteger(v) ? v < I32_MIN || v > U32_MAX : v < FIXED_MIN || v > FIXED_MAX));
    if (bad !== undefined) return `${name} holds ${bad}, which no number of a program can be.`;
    const cells = this.listCells(list);
    const out = cells.fixed ? list.find((v) => v < FIXED_MIN || v > FIXED_MAX) : undefined;
    return out === undefined ? cells : `${name} holds fractions, which makes every number in it a fixed one, and ${out} is past what one of those holds (−32 768 … 32 767.99998).`;
  }

  /** Whether a variable that starts as a row of a table the script has is given only rows of it, and no field of it is written: which row it is, then, is the variable. */
  private givenRows(table: TS.Expression, d: TS.VariableDeclaration): boolean {
    const { ts } = this;
    const list = this.evaluate(table)?.value;
    if (!Array.isArray(list) || !this.assigns(this.body.plan.body, d) || this.fieldsWritten(d)) return false;
    const over = (x: TS.Expression): boolean => { const h = this.evaluate(x); return !!h && h.value === list; };
    const row = (x: TS.Expression, depth = 0): boolean => {
      const e = this.unwrap(x), h = this.evaluate(x);
      if (h) return list.includes(h.value);
      if (ts.isElementAccessExpression(e)) return over(e.expression);
      const from = ts.isIdentifier(e) && depth < 8 ? declarationOf(ts, this.c.checker, e) : undefined;
      if (from === d) return true;
      if (!from || !ts.isVariableDeclaration(from)) return false;
      const loop = from.parent.parent;
      return ts.isForOfStatement(loop) ? over(loop.expression) : !!from.initializer && !!(from.parent.flags & ts.NodeFlags.Const) && row(from.initializer, depth + 1);
    };
    let ok = true;
    const walk = (n: TS.Node): void => {
      const to = ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? this.unwrap(n.left) : undefined;
      if (to && ts.isBinaryExpression(n) && (ts.isIdentifier(to) ? declarationOf(ts, this.c.checker, to) === d : this.assigns(to, d) || ((ts.isArrayLiteralExpression(to) || ts.isObjectLiteralExpression(to)) && this.assigns(n, d))) && !(ts.isIdentifier(to) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && row(n.right))) ok = false;
      if (ok) ts.forEachChild(n, walk);
    };
    walk(this.body.plan.body);
    return ok;
  }

  /** `cur = ITEMS[0]`, `cur = SWORD`: the place of a record the script has in the table it is one of. */
  private knownRow(of: Records, given: TS.Expression): NumExpr | undefined {
    const h = of.rows && this.evaluate(given), i = h ? of.rows!.indexOf(h.value) : -1;
    return i < 0 ? undefined : num(i);
  }

  private rowIndex(of: Extract<Binding, { kind: "records" }>, e: TS.Expression): NumExpr | null {
    const h = this.evaluate(e);
    if (!h) return this.num(e);
    const i = this.asInteger(h, e);
    if (i === null) return null;
    const first = [...of.fields.values()][0];
    if (!first.dynamic && (i < 0 || i >= first.length)) { this.c.error(e, `${of.name} has ${first.length} record${first.length === 1 ? "" : "s"}, 0 … ${first.length - 1}; there is no ${of.name}[${i}].`); return null; }
    return num(i);
  }

  private rowOf(of: Records, index: NumExpr): Binding {
    if (of.table) return of.table(index);
    const place = (key: string): Place => ({ a: of.fields.get(key)!, index });
    const build = (shape: RowShape, prefix: string): Map<string, Binding> => new Map([...shape].map(([name, f]): [string, Binding] => {
      const key = prefix + name;
      switch (f.kind) {
        case "unit": return [name, { kind: "unitAt", ptr: place(`${key} ptr`), epd: place(`${key} epd`), uid: place(`${key} uid`) }];
        case "list": return [name, { kind: "inner", lists: this.listsAt(of, key, f), index }];
        case "text": return [name, this.textCells(of, key, index)];
        case "squad": { const [ptr, epd, uid] = UNIT_PARTS.map((part) => this.listsAt(of, `${key} ${part}`, { of: "number", width: { unsigned: true } })); return [name, { kind: "innerUnits", name: `${of.name}[…].${key.replace(/ /g, ".")}`, ptr, epd, uid, index }]; }
        case "record": return [name, { kind: "record", fields: build(f.shape, `${key} `), ...(f.cls ? { cls: f.cls } : {}), ...(f.typeArgs ? { typeArgs: f.typeArgs } : {}) }];
        case "maybe": return [name, { kind: "maybe", value: { kind: "cell", a: of.fields.get(key)!, index }, there: { kind: "cell", a: of.fields.get(`${key} there`)!, index } }];
        default: return [name, { kind: "cell", a: of.fields.get(key)!, index }];
      }
    }));
    return { kind: "record", fields: build(this.rowShape(of), ""), ...(of.cls ? { cls: of.cls } : {}) };
  }

  /**
   * `let waves = [{ count: 4, delay: 2 }, { count: 6, delay: 1 }]`, `let log: Hit[] = []`: an array a column, all of
   * one length. The fields are the element type's; a record of the list gives each its value. Declared again, the rows
   * it had give the blocks of their arrays back first.
   */
  private declareRecords(name: string, initializer: TS.Expression, shape: RowShape, at: TS.Node, cls?: TS.ClassDeclaration): Binding | null {
    const { ts } = this;
    const init = this.unwrap(initializer);
    const grows = this.body.plan.grows.has(at);
    const rows: RowValues[] = [];
    const whole = this.evaluate(init);
    const items: (FieldSource | TS.Expression)[] = [];
    if (whole) {
      if (!Array.isArray(whole.value)) { this.c.error(init, `Expected a list of records to start ${name} with, got ${describe(whole.value)}.`); return null; }
      items.push(...(whole.value as unknown[]).map((value) => ({ value })));
    } else if (ts.isArrayLiteralExpression(init)) items.push(...init.elements);
    else { this.c.error(init, `${name}'s records have to be written out ([{ … }, { … }]), or it starts empty and is pushed to.`); return null; }
    for (const item of items) {
      if ("value" in item) {
        const row: RowValues = { cells: new Map(), fill: [] };
        const o = item.value as Record<string, unknown> | null;
        for (const [field, f] of shape) if (!this.rowField(name, field, f, o && typeof o === "object" && field in o ? { value: o[field] } : { value: undefined }, row, init)) return null;
        rows.push(row);
        continue;
      }
      const literal = this.unwrap(item as TS.Expression);
      if (!ts.isNewExpression(literal) && !ts.isObjectLiteralExpression(literal)) { this.c.error(item as TS.Expression, `${name} is written out record by record: [{ … }, { … }].`); return null; }
      const row = ts.isNewExpression(literal) ? this.newRow({ name, cls }, literal, shape) : this.rowValues(name, literal, shape);
      if (!row) return null;
      rows.push(row);
    }
    return this.recordsFrom(name, shape, rows, init, at, grows, cls);
  }

  /** The arrays of an array of records, a column each, declared with the rows it starts with. */
  private recordsFrom(name: string, shape: RowShape, rows: RowValues[], init: TS.Node, at: TS.Node, grows: boolean, cls?: TS.ClassDeclaration): Records | null {
    // Written empty, it can only be one that grows — pushed to here, or by a function it is handed to.
    const dynamic = grows || rows.length === 0;
    if (rows.length < (dynamic ? 0 : 1) || rows.length > MAX_ARRAY) { this.c.error(init, dynamic ? `An array of a program starts with at most ${MAX_ARRAY} records.` : `An array of a program has 1 to ${MAX_ARRAY} records (got ${rows.length}); one that starts empty is one something pushes to.`); return null; }
    const fields = new Map<string, ArrayDecl>();
    for (const { key, kind, width } of this.columnsOf(shape)) {
      const a = this.newArray(`${name}.${key.replace(/ /g, ".")}`, kind, rows.length, this.sourceOf(at), width);
      if (dynamic) a.dynamic = true;
      fields.set(key, a);
    }
    const plain = [...shape.values()].every((f) => f.kind === "number" || f.kind === "boolean");
    const records: Records = { kind: "records", name, fields, ...(cls ? { cls } : {}), ...(plain ? {} : { shape }) };
    if (!plain && !shape.has(TEXT_FIELD)) this.emit({ kind: "remark", short: `rows of ${fields.size} cells`, text: `Each row of ${name} is ${fields.size} cells, one in each of ${fields.size} arrays that move together: a number or a boolean is one, a unit three, a text three (where it is, its block, its length), an array that grows four (its block, its length, its room, its size) and an array of units twelve. The row owns the blocks of its arrays and its made texts: they go back when the row does.`, at: this.at(at) }, at);
    this.releaseFrom(records, num(0), at);
    for (const [key, a] of fields) this.emit({ kind: "declareArray", array: a.id, init: rows.map((r) => r.cells.get(key)!), at: this.at(at), label: this.label(at) }, at);
    for (const [k, row] of rows.entries()) for (const fill of row.fill) if (!fill(records, num(k))) return null;
    return records;
  }

  /** A shape's fields in the order a literal has them, which is the order JavaScript works them out in. */
  private asWritten(literal: TS.ObjectLiteralExpression, shape: RowShape): [string, RowField][] {
    const { ts } = this, names = literal.properties.map((x) => (x.name && (ts.isIdentifier(x.name) || ts.isStringLiteralLike(x.name)) ? x.name.text : ""));
    return [...shape].sort(([a], [b]) => names.indexOf(a) - names.indexOf(b));
  }

  /** The values of `{ count: 4, delay: d }` by column, every field of the shape given and no other. */
  private rowValues(name: string, literal: TS.ObjectLiteralExpression, shape: RowShape): RowValues | null {
    const from = this.literalSource(literal);
    if (!from) return null;
    const out: RowValues = { cells: new Map(), fill: [], ...(this.does(literal) ? { acts: true } : {}) };
    for (const [field, f] of this.asWritten(literal, shape)) {
      // An optional field left out (B9) is undefined; a field of another kind of a union of records, empty.
      const src = from(field) ?? (f.kind === "maybe" ? { value: undefined } : this.unionShapes.has(shape) ? this.emptyField(f) : undefined);
      if (!src) { this.c.error(literal, `${name}: a record has ${[...shape.keys()].join(", ")}; ${field} is missing.`); return null; }
      if (!this.rowField(name, field, f, src, out, literal)) return null;
    }
    return out;
  }

  /**
   * `this.members = []`, `squads[i].seen = [a, b]`, `s.path = other`: an array a record's field leads to starts over
   * with what it is given, copied — the field stays the array it is, so this is what assigning one comes to. One of a
   * fixed length takes as many cells as it has.
   */
  private assignList(e: TS.BinaryExpression, field: Binding, op: TS.SyntaxKind) {
    const { ts } = this;
    const at = this.at(e);
    const label = this.label(e);
    if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "An array takes = only."); return; }
    const given = this.unwrap(e.right);
    const empty = ts.isArrayLiteralExpression(given) && given.elements.length === 0;
    const b = field.kind === "inner" ? { kind: "array" as const, a: this.innerOf(field.lists, field.index, e) } : this.unitsOf(field, e);
    if (b.kind === "array") {
      if (!b.a.dynamic && !b.a.through) { this.c.error(e.left, `${b.a.name} has a fixed size of ${b.a.length} cells. Assign its cells one at a time, or declare it empty ([]) and push to it if it must be cleared and refilled.`); return; }
      if (empty) this.emit({ kind: "declareArray", array: b.a.id, init: [], at, label }, e);
      else this.refill(b.a, e.right, e);
      return;
    }
    if (b.kind !== "units") return;
    if (!b.ptr.dynamic) { this.c.error(e.left, `${b.name} has ${b.ptr.length} units for good; assign them one by one, or declare it empty ([]) and push to it.`); return; }
    const from = empty ? undefined : this.listOf(e.right);
    if (!empty && from?.kind !== "units") { this.c.error(e.right, `${b.name} starts over empty ([]), or as a copy of another array of units.`); return; }
    for (const [a, part] of this.unitArrays(b as Extract<Binding, { kind: "units" }>)) {
      this.emit({ kind: "declareArray", array: a.id, init: [], at, label }, e);
      if (from?.kind === "units") this.copyCells(a, from[part], e);
    }
  }

  /** `waves[i] = { count: 1, delay: 2 }`: every field of the record at i. What the row held of arrays goes back first. */
  private storeRow(e: TS.BinaryExpression, op: TS.SyntaxKind) {
    const { ts } = this;
    const left = this.unwrap(e.left);
    const of = ts.isElementAccessExpression(left) ? this.bindingOf(left.expression) : undefined;
    const literal = this.unwrap(e.right);
    if (of?.kind !== "records" || !ts.isElementAccessExpression(left)) { this.c.error(e.left, "An array of records is assigned record by record: waves[i] = { … }."); return; }
    if (op !== ts.SyntaxKind.EqualsToken || !(ts.isObjectLiteralExpression(literal) || ts.isNewExpression(literal))) { this.c.error(e, `A record of ${of.name} is given whole, ${of.name}[i] = ${of.cls ? `new ${this.className(of.cls)}(…)` : "{ … }"}, or field by field, ${of.name}[i].${[...this.rowShape(of).keys()][0]} = 1.`); return; }
    const shape = this.rowShape(of);
    const place = this.rowIndex(of, left.argumentExpression);
    const index = place && this.placeIndex(place, e, literal, true);
    const row = ts.isNewExpression(literal) ? this.newRow(of, literal, shape, of) : this.rowValues(of.name, literal, shape);
    if (!row || !index) return;
    const i = this.temp(index, e, (row.fill.length > 0 || this.owns(of)) && !(index.kind === "var" && this.isTemp(index.id)));
    // `rs[i] = { x: rs[i].y, y: rs[i].x }`: each value as it is before any is stored, when one after the first may read a cell
    // (any of them, of a row whose lists and texts go back first: `{ list: [...rs[i].list, 9], k: rs[i].list.length }`).
    // (A text's cells are its own `storeText`'s: of an array of a fixed size the first is where the cell's block is, for good.)
    const texts = new Set(this.ownedTexts(of).flatMap((t) => [t.addr, t.block, t.chars]));
    const cells = [...of.fields].filter(([, a]) => !texts.has(a)).map(([key, a]) => [a, row.cells.get(key)!] as const);
    const held = cells.slice(this.owns(of) ? 0 : 1).some(([, v]) => readsCells(v)) ? cells.map(([a, v]) => [a, this.heldCell(v, e, a)] as const) : cells;
    row.ahead?.forEach((keep) => keep());
    this.releaseRow(of, i, e);
    for (const [a, value] of held) this.emit({ kind: "store", array: a.id, index: i, value, at: this.at(e), label: this.label(e) }, e);
    for (const fill of row.fill) if (!fill(of, i)) return;
  }

  /** Whether an expression has a `.length` or an `.at(` in it: a row it leads to may be another once one is added. */
  private placedByLength(x: TS.Node): boolean {
    const { ts } = this;
    return (ts.isPropertyAccessExpression(x) && (x.name.text === "length" || x.name.text === "at")) || !!ts.forEachChild(x, (c) => this.placedByLength(c) || undefined);
  }

  /** An array's cells as they are now, in an array of their own. */
  private copyAside(a: ArrayDecl, name: string, node: TS.Node): ArrayDecl {
    const own = this.newArray(`(${name})`, a.kind, 0, this.sourceOf(node), { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}), ...(a.fixed ? { fixed: true } : {}) });
    own.dynamic = true;
    this.emit({ kind: "declareArray", array: own.id, init: [], at: this.at(node), label: this.label(node) }, node);
    this.copyCells(own, a, node);
    return own;
  }

  /** What goes into a cell of `a`, worked out now into a variable of the cell's own kind and width, for a store that comes later. */
  private heldCell(v: NumExpr | BoolExpr, e: TS.Node, a: { kind: string; bits?: 8 | 16; unsigned?: boolean; fixed?: boolean }): NumExpr | BoolExpr {
    if (v.kind === "const") return v;
    const width = { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}), ...(a.fixed ? { fixed: true } : {}) };
    const t = this.newVar("(cell)", a.kind as "number" | "boolean", this.at(e), { temp: true, ...(a.kind === "number" ? width : {}) });
    this.emit({ kind: "declare", decl: t, init: v, at: this.at(e), label: this.label(e) }, e);
    return a.kind === "number" ? varRef(t) : boolRef(t);
  }

  /** `waves.push({ … })`, `waves.pop()`: every column moves together, and a row that goes gives the blocks of its arrays back. */
  private recordsCall(e: TS.CallExpression, of: Records, method: string) {
    const { ts } = this;
    const at = this.at(e);
    const label = this.label(e);
    if (method === "push") {
      if (e.arguments.length === 0) { this.c.error(e, "push() takes the record to add."); return; }
      // `q.push(hit ? { kind: "hit", n } : { kind: "heal", h })`: the one the condition picks, each written out.
      const several = e.arguments.length > 1 && !e.arguments.some((x) => ts.isConditionalExpression(this.unwrap(x))), rows: (() => boolean)[] = [];
      const pushOne = (arg: TS.Expression): boolean => {
        const literal = this.unwrap(arg);
        if (ts.isConditionalExpression(literal)) {
          const cond = this.boolValue(literal.condition);
          let ok = true;
          const then = this.collect(() => { ok = pushOne(literal.whenTrue) && ok; });
          const otherwise = this.collect(() => { ok = pushOne(literal.whenFalse) && ok; });
          this.emit({ kind: "if", cond, then, else: otherwise, at, label }, e);
          return ok;
        }
        if (!ts.isObjectLiteralExpression(literal) && !ts.isNewExpression(literal) && of.cls && this.needRef(this.instanceClasses(this.instanceType(of.cls)) ?? [of.cls])) { this.c.error(arg, `${of.name} is given an instance kept elsewhere: its class is kept by reference.`); return false; }
        if (!ts.isObjectLiteralExpression(literal) && !ts.isNewExpression(literal)) { this.c.error(arg, of.cls ? `${of.name}.push(new ${this.className(of.cls)}(…)) takes an instance made there: a row is the instance, so one kept in a variable would be copied, and changing it afterwards would not change the row.` : `${of.name}.push({ … }) takes a record written out, or c ? { … } : { … }. To put a copy of one in, spread it: ${of.name}.push({ ...${literal.getText(this.body.sf)} }).`); return false; }
        const shape = this.rowShape(of);
        const row = ts.isNewExpression(literal) ? this.newRow(of, literal, shape, of) : this.rowValues(of.name, literal, shape);
        if (!row) return false;
        // (Of several, each is worked out before any is there; so is `{ name, id: rs.length }`, whose name makes the array longer.)
        const early = several || [...of.fields.keys()].slice(1).some((key) => readsCells(row.cells.get(key)));
        const cells = [...of.fields].map(([key, a]) => [a, early ? this.heldCell(row.cells.get(key)!, arg, a) : row.cells.get(key)!] as const);
        // `rs.push({ ...rs[rs.length - 1], id })`: what it takes from a row is taken before one more is there.
        if (row.reads || several) row.ahead?.forEach((keep) => keep());
        const add = () => {
          const place = row.fill.length ? this.newVar(`(row of ${of.name})`, "number", at, { temp: true }) : undefined;
          if (place) this.emit({ kind: "declare", decl: place, init: { kind: "length", array: cells[0][0].id, at }, at, label }, e);
          for (const [a, value] of cells) { a.dynamic = true; this.emit({ kind: "push", array: a.id, value, at, label }, e); }
          for (const fill of row.fill) if (!fill(of, varRef(place!))) return false;
          return true;
        };
        if (several) { rows.push(add); return true; }
        return add();
      };
      for (const arg of e.arguments) if (!pushOne(arg)) return;
      for (const add of rows) if (!add()) return;
      return;
    }
    if (method === "shift" || method === "unshift" || method === "splice") {
      const sp = this.spliceArgs(e, method);
      if (!sp) return;
      const shape = this.rowShape(of);
      const rows: RowValues[] = [];
      for (const arg of sp.items) {
        const literal = this.unwrap(arg);
        if (!ts.isObjectLiteralExpression(literal) && !ts.isNewExpression(literal)) { this.c.error(arg, `${of.name}.${method}(…) takes records written out, or instances made there.`); return; }
        const row = ts.isNewExpression(literal) ? this.newRow(of, literal, shape, of) : this.rowValues(of.name, literal, shape);
        if (!row) return;
        // Worked out before anything moves, as JavaScript's arguments are.
        row.ahead?.forEach((keep) => keep());
        const held = new Map([...row.cells].map(([key, v]) => [key, this.heldCell(v, arg, of.fields.get(key)!)]));
        rows.push({ ...row, cells: held });
      }
      const s0 = this.spliceRows([...of.fields.values()], of, sp.start, sp.remove, rows.length, e);
      rows.forEach((row, i) => {
        const place = this.temp({ kind: "binary", op: "+", left: varRef(s0), right: num(i), at, label }, e, true);
        for (const [key, a] of of.fields) this.emit({ kind: "store", array: a.id, index: place, value: row.cells.get(key)!, at, label }, e);
        for (const fill of row.fill) fill(of, place);
      });
      return;
    }
    if (method === "pop" && e.arguments.length === 0) {
      const first = [...of.fields.values()][0];
      const pops = this.collect(() => {
        if (of.shape) this.releaseRow(of, { kind: "binary", op: "-", left: { kind: "length", array: first.id, at }, right: num(1), at, label }, e);
        for (const a of of.fields.values()) { a.dynamic = true; this.emit({ kind: "pop", array: a.id, at, label }, e); }
      });
      if (this.owns(of)) this.emit({ kind: "if", cond: { kind: "compare", op: ">", left: { kind: "length", array: first.id, at }, right: num(0), at, label }, then: pops, at, label }, e);
      else this.out.push(...pops);
      return;
    }
    this.c.error(e, `An array of records has push({ … }), pop(), shift(), unshift({ … }), splice(…), length, for…of, and forEach, filter, some, every, findIndex, reduce, sort and reverse; ${method}() is not one of them. (pop() stands on its own: read ${of.name}[${of.name}.length - 1] first for what it takes off.)`);
  }

  /** The `__kind` a branded type of the library carries ("unit", "player", …), if it carries one. */
  private brandOfType(type: TS.Type): string | undefined {
    for (const t of type.isUnion() ? type.types : [type]) {
      for (const part of t.isIntersection() ? t.types : [t]) {
        const p = part.getProperty("__kind");
        if (!p) continue;
        const pt = this.c.checker.getTypeOfSymbol(p);
        const name = (pt.isUnion() ? pt.types : [pt]).find((x): x is TS.StringLiteralType => x.isStringLiteral());
        if (name) return name.value;
      }
    }
    return undefined;
  }

  /** Whether a Map's or a Set's keys are any number — no id of the game, which has a cell for every one. */
  private anyNumberKeys(type: TS.Type): boolean {
    const keyType = this.c.checker.getTypeArguments(type as TS.TypeReference)[0];
    if (!keyType) return false;
    const brand = this.brandOfType(keyType);
    return !(brand && KEY_DOMAINS[brand]) && (this.kindOf(keyType) === "number" || this.kindOf(keyType) === "unit");
  }

  /** Whether a declaration is a table keyed by an id of the game: `new Map<K, V>(…)`, `new Set<K>(…)`, or an object literal typed `Record<K, V>`. */
  private keyedForm(init: TS.Expression, type: TS.Type): Keyed["as"] | null {
    const { ts } = this;
    if (ts.isNewExpression(init) && ts.isIdentifier(init.expression) && (init.expression.text === "Map" || init.expression.text === "Set")) return init.expression.text === "Map" ? "map" : "set";
    if (ts.isObjectLiteralExpression(init) && this.c.checker.getIndexInfosOfType(type).some((i) => this.brandOfType(i.keyType) !== undefined)) return "record";
    return null;
  }

  /**
   * `const price: Record<UnitType, number> = { [units.TerranMarine]: 50 }`, `new Map<Player, number>()`, `new Set<UnitType>()`:
   * an array with a cell for every id of the key's kind — and, for a Map or a Set, one of booleans beside it that says
   * which keys were set, and a count — so a key of the game (`u.type`, `u.owner`) is one read. Nothing new reaches a backend.
   */
  private declareKeyed(name: string, as: Keyed["as"], init: TS.Expression, type: TS.Type, at: TS.Node): Keyed | null {
    const { ts } = this;
    const checker = this.c.checker;
    const args = as === "record" ? [] : checker.getTypeArguments(type as TS.TypeReference);
    const keyType = as === "record" ? checker.getIndexInfosOfType(type).find((i) => this.brandOfType(i.keyType))?.keyType : args[0];
    const valueType = as === "record" ? checker.getIndexInfosOfType(type).find((i) => this.brandOfType(i.keyType))?.type : as === "map" ? args[1] : undefined;
    // `Map<"red" | "blue", number>`: texts of a union, a cell each.
    const literals = keyType ? this.literalTexts(keyType) : undefined;
    const key = literals ? "text" : keyType ? this.brandOfType(keyType) : undefined;
    const domain = literals ? { size: literals.length, what: literals.map((l) => JSON.stringify(l)).join(" | ") } : key ? KEY_DOMAINS[key] : undefined;
    // `new Set<Enemy>()` (B9): instances as keys are references, numbers.
    const instanceKeys = keyType ? this.instanceClasses(keyType) : null;
    if ((!key || !domain) && instanceKeys && this.needRef(instanceKeys)) { this.c.error(at, `${name}'s keys are instances: they are kept by reference.`); return null; }
    if (!key || !domain) {
      this.c.error(at, `${name}'s keys have to be numbers, ids of the game — UnitType, Player, Location, Switch, Weapon, Upgrade or Tech — or texts of a union known when the script is built: ${as === "set" ? "new Set<UnitType>()" : as === "map" ? "new Map<UnitType, number>(), new Map<\"red\" | \"blue\", number>()" : "Record<UnitType, number>"}. For numbers of your own, an array does it.`);
      return null;
    }
    const kind = valueType ? this.kindOf(valueType) : null;
    if (as !== "set" && kind !== "number" && kind !== "boolean" && valueType && this.instanceClasses(valueType) && this.needRef(this.instanceClasses(valueType)!)) { this.c.error(at, `${name} holds instances: they are kept by reference.`); return null; }
    if (as !== "set" && kind !== "number" && kind !== "boolean") { this.c.error(at, `${name} holds numbers or booleans.`); return null; }
    const where = this.sourceOf(at);
    const atIr = this.at(at);
    const label = this.label(at);
    const values = as === "set" ? undefined : this.newArray(name, kind as "number" | "boolean", domain.size, where, kind === "number" ? this.widthOf(valueType!) : {});
    const present = as === "record" ? undefined : this.newArray(`${name} (has)`, "boolean", domain.size, where);
    const size = as === "record" ? undefined : this.newVar(`${name}.size`, "number", where);
    const keyed: Keyed = { kind: "keyed", as, name, domain: domain.size, key, ...(values ? { values } : {}), ...(present ? { present } : {}), ...(size ? { size } : {}), ...(literals ? { literals } : {}) };
    if (values) this.emit({ kind: "declareArray", array: values.id, fill: values.kind === "number" ? num(0) : FALSE, at: atIr, label }, at);
    if (present) this.emit({ kind: "declareArray", array: present.id, fill: FALSE, at: atIr, label }, at);
    if (size) this.emit({ kind: "declare", decl: size, init: num(0), at: atIr, label }, at);
    // What it starts with. An initialiser with nothing of the program in it was worked out whole when the script was built.
    const whole = this.evaluate(init)?.value;
    const start = (entries: [unknown, unknown][]) => {
      const seen = new Set<number>();
      for (const [k, v] of entries) {
        const index = this.keyConstant(keyed, typeof k === "string" && /^\d+$/.test(k) ? Number(k) : k, init);
        if (index === null) continue;
        if (values) {
          const value: NumExpr | BoolExpr | null = values.kind === "boolean" ? (typeof v === "boolean" ? { kind: "const", value: v } : null) : this.constOf({ value: v }, init);
          if (!value) { if (values.kind === "boolean") this.c.error(init, `Expected true or false, got ${describe(v)}.`); continue; }
          this.emit({ kind: "store", array: values.id, index: num(index), value, at: atIr, label }, at);
        }
        if (present) this.emit({ kind: "store", array: present.id, index: num(index), value: TRUE, at: atIr, label }, at);
        seen.add(index);
      }
      if (size && seen.size) this.emit({ kind: "assign", target: size.id, value: num(seen.size), at: atIr, label }, at);
    };
    if (whole instanceof Map) { start([...whole.entries()]); return keyed; }
    if (whole instanceof Set) { start([...whole.values()].map((k) => [k, true])); return keyed; }
    if (whole && typeof whole === "object") { start(Object.entries(whole)); return keyed; }
    if (as === "record") {
      for (const p of (init as TS.ObjectLiteralExpression).properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isComputedPropertyName(p.name)) { this.c.error(p, `${name}'s keys are ids of the game, written [units.TerranMarine]: 50.`); continue; }
        const index = this.keyIndex(keyed, p.name.expression);
        const value = values!.kind === "number" ? this.num(p.initializer) : this.boolValue(p.initializer);
        if (index && value) this.emit({ kind: "store", array: values!.id, index, value, at: this.at(p), label: this.label(p) }, p);
      }
      return keyed;
    }
    const first = (init as TS.NewExpression).arguments?.[0];
    if (first) {
      const h = this.evaluate(first);
      let entries: unknown[];
      try {
        if (!h || typeof h.value !== "object" || h.value === null || !(Symbol.iterator in h.value)) throw new Error("not a list");
        entries = Array.from(h.value as Iterable<unknown>);
      } catch {
        this.c.error(first, `What ${name} starts with has to be known when the script is built: ${as === "map" ? "new Map([[units.TerranMarine, 50]])" : "new Set([units.TerranMarine])"}. Add the rest with ${as === "map" ? "set()" : "add()"}.`);
        return keyed;
      }
      start(entries.map((entry) => (as === "map" ? [(entry as unknown[])?.[0], (entry as unknown[])?.[1]] : [entry, true]) as [unknown, unknown]));
    }
    return keyed;
  }

  /**
   * A Map or a Set the script made when it was built (`const price = new Map([[units.TerranMarine, 50]])`), asked with a key of
   * the program: the tables it is looked up in, which nothing writes. Undefined when the expression is not one.
   */
  private collectionOf(e: TS.Expression): Keyed | undefined {
    const value = this.evaluate(e)?.value;
    if (!(value instanceof Map) && !(value instanceof Set)) return undefined;
    const known = this.collections.get(value);
    if (known) return known;
    const name = e.getText(this.body.sf).replace(/\s+/g, " ");
    const entries: [unknown, unknown][] = value instanceof Map ? [...value.entries()] : [...value.values()].map((k) => [k, true]);
    if (entries.length === 0 || !entries.every(([k]) => typeof k === "number" && Number.isInteger(k) && k >= 0 && k < MAX_ARRAY)) { this.c.error(e, `${name}'s keys have to be ids of the game (whole numbers from 0) for a program to look one up.`); return undefined; }
    const length = Math.max(...entries.map(([k]) => k as number)) + 1;
    const booleans = entries.every(([, v]) => typeof v === "boolean");
    const cells = new Array<number>(length).fill(0);
    const has = new Array<number>(length).fill(0);
    for (const [k, v] of entries) {
      const n = booleans ? (v ? 1 : 0) : this.asInteger({ value: v }, e);
      if (n === null) return undefined;
      cells[k as number] = n;
      has[k as number] = 1;
    }
    const at = this.at(e);
    const as = value instanceof Map ? "map" : "set";
    const keyed: Keyed = {
      kind: "keyed", as, name, domain: length, key: "unit",
      ...(as === "map" ? { values: this.newArray(name, booleans ? "boolean" : "number", length, at, { shared: true, values: cells, ...(cells.some((v) => v > I32_MAX) ? { unsigned: true } : {}) }) } : {}),
      present: this.newArray(`${name} (has)`, "boolean", length, at, { shared: true, values: has }),
    };
    this.collections.set(value, keyed);
    return keyed;
  }

  /** A key known when the script is built, as a cell's number; null, with a diagnostic, when it is not one of the kind's ids. */
  private keyConstant(b: Keyed, value: unknown, at: TS.Node): number | null {
    if (b.literals) {
      const i = typeof value === "string" ? b.literals.indexOf(value) : -1;
      if (i < 0) { this.c.error(at, `${b.name}'s keys are ${b.literals.map((l) => JSON.stringify(l)).join(", ")}; got ${describe(value)}.`); return null; }
      return i;
    }
    const what = KEY_DOMAINS[b.key].what;
    if (typeof value !== "number" || !Number.isInteger(value)) { this.c.error(at, `${b.name}'s keys are ${what}; got ${describe(value)}.`); return null; }
    if (b.key === "player" && value === PlayerGroup.CurrentPlayer) { this.c.error(at, `CurrentPlayer is not a key of ${b.name}: it would be one cell for everybody. In a program of every player a plain variable is already one per player.`); return null; }
    if (value < 0 || value >= b.domain) { this.c.error(at, `${b.name}'s keys are ${what} (0 … ${b.domain - 1}); got ${value}.`); return null; }
    return value;
  }

  /** A key as the index of its cell: a constant checked here, or a number of the program (`u.type`, `u.owner`), which the array's own ends bound. */
  private keyIndex(b: Keyed, e: TS.Expression): NumExpr | null {
    const h = this.evaluate(e);
    if (h && !isGameValue(h.value)) { const k = this.keyConstant(b, h.value, e); return k === null ? null : num(k); }
    if (b.literals) return this.literalPlace(b.literals, e);
    return this.num(e);
  }

  /** The texts of a union of string literals (`"red" | "blue"`, or one alone), in the order the type has them; undefined for any other type. */
  private literalTexts(type: TS.Type): string[] | undefined {
    const parts = type.isUnion() ? type.types : [type];
    if (!parts.length || !parts.every((t) => t.isStringLiteral())) return undefined;
    return parts.map((t) => (t as TS.StringLiteralType).value);
  }

  /**
   * `costs[state]`, `table[state]()`, `NAMES[team]`: a record (of the program's, or one the script has) read at a text of
   * the program whose type is a union of texts, each of them a field. Each field, and the test that picks it (the last
   * one the field taken when none of the others is). Undefined when the expression is not of that form.
   */
  private fieldAtText(e: TS.Expression): { field: Binding; when?: BoolExpr }[] | null | undefined {
    const { ts } = this;
    if (!ts.isElementAccessExpression(e) || this.evaluate(e.argumentExpression)) return undefined;
    const literals = this.literalTexts(this.c.checker.getTypeAtLocation(e.argumentExpression));
    if (!literals) return undefined;
    const b = this.bindingOf(e.expression);
    const known = b ? undefined : this.evaluate(e.expression);
    const obj = known && known.value && typeof known.value === "object" && !Array.isArray(known.value) && !isGameValue(known.value) ? known.value as Record<string, unknown> : undefined;
    if (b?.kind !== "record" && !obj) return undefined;
    const fields: Binding[] = [];
    for (const l of literals) {
      const f = b?.kind === "record" ? b.fields.get(l) : obj && l in obj ? { kind: "value", value: obj[l] } as Binding : undefined;
      if (!f) { this.c.error(e, `${e.expression.getText(this.body.sf)} has no field ${JSON.stringify(l)}, which ${e.argumentExpression.getText(this.body.sf)} may be.`); return null; }
      fields.push(f);
    }
    const given = this.text(e.argumentExpression);
    if (!given) return null;
    const of = this.textTemp(given, e);
    const at = this.at(e), label = this.label(e);
    return fields.map((field, i) => (i === fields.length - 1 ? { field } : { field, when: { kind: "textCompare", op: "==", left: of, right: { kind: "text", text: literals[i] }, at, label } }));
  }

  /**
   * `cost[state] = 3`, `cost[state]++`, `open[door] = true`: the statement walked once for each field the text may be,
   * the left side that field there, each under its test. False when the statement is not of that form.
   */
  private fieldWrite(e: TS.Expression, again: () => void): boolean {
    const { ts } = this;
    const assigns = ts.isBinaryExpression(e) && e.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && e.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
    const steps = (ts.isPostfixUnaryExpression(e) || ts.isPrefixUnaryExpression(e)) && (e.operator === ts.SyntaxKind.PlusPlusToken || e.operator === ts.SyntaxKind.MinusMinusToken);
    const target = assigns ? this.unwrap((e as TS.BinaryExpression).left) : steps ? this.unwrap((e as TS.PostfixUnaryExpression).operand) : undefined;
    if (!target || !ts.isElementAccessExpression(target) || this.pinned.has(target)) return false;
    const picked = this.fieldAtText(target);
    if (picked === undefined) return false;
    if (picked === null) return true;
    const at = this.at(e), label = this.label(e);
    const walk = (field: Binding) => this.collect(() => { this.pinned.set(target, field); try { again(); } finally { this.pinned.delete(target); } });
    let chain = walk(picked[picked.length - 1].field);
    for (let i = picked.length - 2; i >= 0; i--) chain = [{ kind: "if", cond: picked[i].when!, then: walk(picked[i].field), else: chain, at, label } as Stmt];
    for (const st of chain) this.emit(st, e);
    return true;
  }

  /** What fieldAtText found, as one value: the fields' values chosen by their tests. */
  private pickField<T>(picked: { field: Binding; when?: BoolExpr }[], value: (b: Binding) => T | null, choose: (cond: BoolExpr, a: T, b: T) => T): T | null {
    let acc = value(picked[picked.length - 1].field);
    for (let i = picked.length - 2; i >= 0 && acc !== null; i--) {
      const v = value(picked[i].field);
      if (v === null) return null;
      acc = choose(picked[i].when!, v, acc);
    }
    return acc;
  }

  /** The place of a text of the program among a union's texts: the first it equals, worked out as a number (as a switch over texts is). */
  private literalPlace(literals: readonly string[], e: TS.Expression): NumExpr | null {
    const given = this.text(e);
    if (!given) return null;
    const of = this.textTemp(given, e);
    const at = this.at(e), label = this.label(e);
    let which: NumExpr = num(0);
    for (let i = literals.length - 1; i >= 1; i--) which = { kind: "ternary", cond: { kind: "textCompare", op: "==", left: of, right: { kind: "text", text: literals[i] }, at, label }, whenTrue: num(i), whenFalse: which, at, label };
    return which;
  }

  /**
   * A method of a keyed table: `get`, `set`, `has`, `delete`, `clear` of a Map; `add`, `has`, `delete`, `clear` of a Set.
   * What comes back is as `arrayCall`'s. A key that is more than a constant or a variable is worked out once, into a temporary.
   */
  private keyedCall(e: TS.CallExpression, b: Keyed, method: string, as: "statement" | "number" | "boolean"): NumExpr | BoolExpr | true | null {
    const at = this.at(e);
    const label = this.label(e);
    const wrong = (what: string) => { this.c.error(e, what); return null; };
    if (b.as === "record") return wrong(`${b.name} is read and written by its keys: ${b.name}[key].`);
    if (b.present?.values && method !== "get" && method !== "has") return wrong(`${b.name} was made when the script was built and is only read in a program; make it inside the program to change it.`);
    const cell = (a: ArrayDecl, index: NumExpr) => ({ kind: "element" as const, array: a.id, index, at });
    const key = (): NumExpr | null => {
      if (e.arguments.length < 1) { this.c.error(e, `${method}() takes a key.`); return null; }
      const index = this.keyIndex(b, e.arguments[0]);
      if (!index || index.kind === "const" || index.kind === "var" || as !== "statement") return index;
      const t = this.newVar(`(key of ${b.name})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: t, init: index, at, label }, e);
      return varRef(t);
    };
    const present = b.present!;
    const size = b.size!;
    const bump = (by: "+" | "-"): Stmt => ({ kind: "assign", target: size.id, value: { kind: "binary", op: by, left: varRef(size), right: num(1), at, label }, at, label });
    switch (method) {
      case "has": {
        if (as !== "boolean") return wrong(`${b.name}.has(…) is true or false.`);
        const index = key();
        return index ? this.mark<BoolExpr>(cell(present, index), e) : null;
      }
      case "get": {
        if (b.as !== "map" || !b.values) return wrong("A Set has has(), add() and delete().");
        if (as === "statement") return wrong(`${b.name}.get(…) is a value: use it or store it.`);
        if ((as === "number") !== (b.values.kind === "number")) return wrong(`${b.name} holds ${b.values.kind}s.`);
        const index = key();
        return index ? this.mark<NumExpr | BoolExpr>(cell(b.values, index), e) : null;
      }
      case "set": case "add": {
        if ((method === "set") !== (b.as === "map")) return wrong(b.as === "map" ? "A Map takes set(key, value)." : "A Set takes add(key).");
        if (as !== "statement") return wrong(`${b.name}.${method}(…) stands on its own.`);
        if (e.arguments.length !== (b.as === "map" ? 2 : 1)) return wrong(b.as === "map" ? "set() takes a key and a value." : "add() takes a key.");
        const index = key();
        if (!index) return null;
        const value = b.values ? (b.values.kind === "number" ? this.num(e.arguments[1]) : this.boolValue(e.arguments[1])) : null;
        if (b.values && !value) return null;
        if (b.values) this.emit({ kind: "store", array: b.values.id, index, value: value!, at, label }, e);
        this.emit({ kind: "if", cond: { kind: "not", expr: cell(present, index) }, then: [bump("+"), { kind: "store", array: present.id, index, value: TRUE, at, label }], at, label }, e);
        return true;
      }
      case "delete": {
        if (as !== "statement") return wrong(`${b.name}.delete(…) stands on its own; ask has() first for whether it was there.`);
        const index = key();
        if (!index) return null;
        const then: Stmt[] = [bump("-"), { kind: "store", array: present.id, index, value: FALSE, at, label }];
        if (b.values) then.push({ kind: "store", array: b.values.id, index, value: b.values.kind === "number" ? num(0) : FALSE, at, label });
        this.emit({ kind: "if", cond: cell(present, index), then, at, label }, e);
        return true;
      }
      case "clear": {
        if (as !== "statement" || e.arguments.length) return wrong(`${b.name}.clear() stands on its own and takes nothing.`);
        if (b.values) this.emit({ kind: "declareArray", array: b.values.id, fill: b.values.kind === "number" ? num(0) : FALSE, at, label }, e);
        this.emit({ kind: "declareArray", array: present.id, fill: FALSE, at, label }, e);
        this.emit({ kind: "assign", target: size.id, value: num(0), at, label }, e);
        return true;
      }
      default:
        return wrong(`${b.as === "map" ? "A Map of a program has get, set, has, delete, clear and size" : "A Set of a program has add, has, delete, clear and size"}; ${method}() is not one of them.`);
    }
  }

  /** Whether an array is a row of a table the script has, which a program only reads: said. */
  private onlyRead(a: ArrayDecl, at: TS.Node): boolean {
    if (this.windows.has(a.id)) this.c.error(at, `${a.name} is a row of a table that was computed when the script was built, and is only read in a program: copy it (const own = [...${a.name}]) and write to the copy.`);
    return this.windows.has(a.id);
  }

  /** An array something pushes to, pops from or sets the length of grows. One met through a parameter is found here; a list computed when the script was built cannot. */
  private grows(a: ArrayDecl, at: TS.Node): boolean {
    if (this.onlyRead(a, at)) return false;
    if (a.slice) { this.c.error(at, `${a.name} is a row of a nested array, which is stored as one flat array with ${a.length} cells in every row. A row cannot grow or shrink; push whole rows to the outer array instead.`); return false; }
    if (a.values) { this.c.error(at, `${a.name} was computed when the script was built and is only read in a program; declare it with let inside the program to change it.`); return false; }
    a.dynamic = true;
    return true;
  }

  /**
   * A method of an array: `push`, `pop`, `fill`, `includes`, `indexOf`. `as` is where the call stands — a statement,
   * a number or a boolean — and what comes back is the expression (true for a statement), or null with a diagnostic.
   * `includes` and `indexOf` are a function of the compiler's own, inlined as any function is: a loop over the cells.
   */
  private arrayCall(e: TS.CallExpression, a: ArrayDecl, method: string, as: "statement" | "number" | "boolean"): NumExpr | BoolExpr | true | null {
    const at = this.at(e);
    const label = this.label(e);
    const one = (x: TS.Expression): NumExpr | BoolExpr | null => (a.kind === "number" ? this.num(x) : this.boolValue(x));
    const wrong = (what: string) => { this.c.error(e, what); return null; };
    switch (method) {
      case "push": {
        if (as !== "statement") return wrong(`${a.name}.push(…) stands on its own; the new length is ${a.name}.length.`);
        if (e.arguments.length === 0) return wrong("push() takes what to add.");
        if (!this.grows(a, e)) return null;
        // `xs.push(xs.length, xs.length)`: every argument is worked out before any is added.
        const acts = e.arguments.length > 1 && e.arguments.some((x) => this.does(x)), given: (NumExpr | BoolExpr)[] = [];
        for (const x of e.arguments) { const value = one(x); if (!value) return null; given.push(acts ? this.heldCell(value, x, a) : value); }
        const held = !acts && given.slice(1).some(readsCells) ? given.map((v, i) => this.heldCell(v, e.arguments[i], a)) : given;
        for (const value of held) this.emit({ kind: "push", array: a.id, value, at, label }, e);
        return true;
      }
      case "pop": {
        if (e.arguments.length) return wrong("pop() takes no argument.");
        if (!this.grows(a, e)) return null;
        if (as === "statement") { this.emit({ kind: "pop", array: a.id, at, label }, e); return true; }
        if ((as === "number") !== (a.kind === "number")) return wrong(`${a.name} holds ${a.kind}s.`);
        return this.mark<NumExpr | BoolExpr>({ kind: "pop", array: a.id, at }, e);
      }
      case "fill": {
        if (this.onlyRead(a, e)) return null;
        if (as !== "statement" || e.arguments.length < 1 || e.arguments.length > 3) return wrong(`${a.name}.fill(value, start?, end?) stands on its own.`);
        if (a.values) return wrong(`${a.name} was computed when the script was built and is only read in a program.`);
        const value = one(e.arguments[0]);
        if (!value) return null;
        // The value once, then every cell: a loop the game runs, as for…of is. With `start` and `end` (JavaScript's,
        // counted from the end when negative, cut to the array), from the one to before the other.
        const v = this.newVar(`(fill of ${a.name})`, a.kind, at, { temp: true, ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) });
        const i = this.newVar(`(index of ${a.name})`, "number", at, { temp: true });
        const length: NumExpr = { kind: "length", array: a.id, at };
        const from = e.arguments[1] ? this.sliceEnd(e.arguments[1], length, e.arguments[1]) : num(0);
        const to = e.arguments[2] ? this.sliceEnd(e.arguments[2], length, e.arguments[2]) : length;
        if (!from || !to) return null;
        this.emit({ kind: "declare", decl: v, init: value, at, label }, e);
        this.emit({ kind: "declare", decl: i, init: from, at, label }, e);
        this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: to, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }],
          body: [{ kind: "store", array: a.id, index: varRef(i), value: a.kind === "number" ? varRef(v) : boolRef(v), at, label }], at, label }, e);
        return true;
      }
      case "includes": case "indexOf": {
        if (e.arguments.length !== 1) return wrong(`${method}() takes the value to look for.`);
        if (as === "statement") return wrong(`${a.name}.${method}(…) is a value: use it in an if or store it.`);
        if ((method === "includes") !== (as === "boolean")) return wrong(method === "includes" ? `${a.name}.includes(…) is true or false.` : `${a.name}.indexOf(…) is a number: the place of the value, or -1.`);
        const wanted = one(e.arguments[0]);
        if (!wanted) return null;
        const w = this.newVar(`(${method} of ${a.name})`, a.kind, at, { temp: true });
        const i = this.newVar(`(index of ${a.name})`, "number", at, { temp: true });
        const result = this.newVar(`(${a.name}.${method} result)`, method === "includes" ? "boolean" : "number", at, { temp: true });
        const cell = { kind: "element" as const, array: a.id, index: varRef(i), at };
        const same: BoolExpr = a.kind === "number"
          ? { kind: "compare", op: "==", left: cell, right: varRef(w), at, label }
          : { kind: "or", items: [{ kind: "and", items: [cell, boolRef(w)] }, { kind: "and", items: [{ kind: "not", expr: cell }, { kind: "not", expr: boolRef(w) }] }] };
        const found: Stmt[] = [{ kind: "return", value: method === "includes" ? TRUE : varRef(i), at, label }];
        const call: Call = {
          name: `${a.name}.${method}`, at, label, params: [{ decl: w, init: wanted, label }], result: { decl: result, kind: method === "includes" ? "boolean" : "number" },
          body: [
            { kind: "declare", decl: i, init: num(0), at, label },
            { kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: a.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "if", cond: same, then: found, at, label }], at, label },
            { kind: "return", value: method === "includes" ? FALSE : num(-1), at, label },
          ],
        };
        return this.mark<NumExpr | BoolExpr>({ kind: "call", call }, e);
      }
      case "at": {
        if (e.arguments.length !== 1) return wrong("at() takes one index; a negative index counts from the end.");
        if (as === "statement") return wrong(`${a.name}.at(…) is a value: use it or store it.`);
        if ((as === "number") !== (a.kind === "number")) return wrong(`${a.name} holds ${a.kind}s.`);
        const i = this.num(e.arguments[0]);
        if (!i) return null;
        return this.mark<NumExpr | BoolExpr>({ kind: "element", array: a.id, index: this.fromEnd(i, { kind: "length", array: a.id, at }, e), at }, e);
      }
      case "lastIndexOf": {
        if (e.arguments.length !== 1) return wrong("lastIndexOf() takes the value to look for.");
        if (as !== "number") return wrong(`${a.name}.lastIndexOf(…) is a number: the place of the last such value, or -1.`);
        const wanted = one(e.arguments[0]);
        if (!wanted) return null;
        const b = this.irAt(e);
        const w = this.newVar(`(lastIndexOf of ${a.name})`, a.kind, at, { temp: true });
        const i = b.num(`(index of ${a.name})`);
        const cell = { kind: "element" as const, array: a.id, index: varRef(i), at };
        const same: BoolExpr = a.kind === "number" ? b.cmp("==", cell, varRef(w))
          : b.or(b.and(cell, boolRef(w)), b.and(b.not(cell), b.not(boolRef(w))));
        const call: Call = { name: `${a.name}.lastIndexOf`, at, label, params: [{ decl: w, init: wanted, label }], result: { decl: b.num(`(${a.name}.lastIndexOf result)`), kind: "number" },
          body: [b.declare(i, b.sub({ kind: "length", array: a.id, at }, b.n(1))), b.loop(b.cmp(">=", b.ref(i), b.n(0)), [b.when(same, [b.ret(b.ref(i))]), b.set(i, b.sub(b.ref(i), b.n(1)))]), b.ret(b.n(-1))] };
        return this.mark<NumExpr>({ kind: "call", call }, e);
      }
      case "shift": case "unshift": case "splice": {
        if (!this.grows(a, e)) return null;
        const sp = this.spliceArgs(e, method);
        if (!sp) return null;
        if (method === "splice" && as !== "statement") return wrong(`${a.name}.splice(…) of a program stands on its own: read what it takes out first (${a.name}.slice(start, end)).`);
        if (method === "shift" && as !== "statement" && (as === "number") !== (a.kind === "number")) return wrong(`${a.name} holds ${a.kind}s.`);
        if (method === "unshift" && as === "boolean") return wrong(`${a.name}.unshift(…) gives the new length, a number.`);
        const items: (NumExpr | BoolExpr)[] = [];
        for (const x of sp.items) { const v = one(x); if (!v) return null; items.push(a.kind === "number" ? this.temp(v as NumExpr, x, true) : v); }
        const b = this.irAt(e);
        const first = method === "shift" && as !== "statement" ? this.newVar(`(${a.name}.shift)`, a.kind, at, { temp: true }) : null;
        const body = this.collect(() => {
          if (first) this.emit(b.declare(first, { kind: "element", array: a.id, index: num(0), at }), e);
          const s0 = this.spliceRows([a], null, sp.start, sp.remove, items.length, e);
          items.forEach((v, i) => this.emit({ kind: "store", array: a.id, index: b.add(b.ref(s0), b.n(i)), value: v, at, label }, e));
        });
        if (as === "statement") { this.out.push(...body); return true; }
        const value: NumExpr | BoolExpr = first ? (a.kind === "number" ? varRef(first) : boolRef(first)) : { kind: "length", array: a.id, at };
        const call: Call = { name: `${a.name}.${method}`, at, label, params: [], result: { decl: this.newVar(`(${a.name}.${method} result)`, a.kind === "boolean" && first ? "boolean" : "number", at, { temp: true }), kind: a.kind === "boolean" && first ? "boolean" : "number" }, body: [...body, b.ret(value)] };
        return this.mark<NumExpr | BoolExpr>({ kind: "call", call }, e);
      }
      default:
        return wrong(`An array of a program has push, pop, shift, unshift, splice, fill, at, includes, indexOf, lastIndexOf, join, length, for…of, and the methods that take a function (forEach, map, filter, some, every, find, findIndex, reduce, sort) with reverse, and the copies (slice, concat, toSorted, toReversed); ${method}() is not one of them.`);
    }
  }

  /* ── Arrays of arrays of a fixed shape ── */

  /** `index * by + plus`, with what the script knows worked out. */
  private scaled(index: NumExpr, by: number, plus: NumExpr | null, node: TS.Node): NumExpr {
    const at = this.at(node);
    const label = this.label(node);
    if (index.kind === "const" && (!plus || plus.kind === "const")) return num(index.value * by + (plus ? plus.value : 0));
    const times: NumExpr = by === 1 ? index : index.kind === "const" ? num(index.value * by) : { kind: "binary", op: "*", left: index, right: num(by), at, label };
    if (!plus || (plus.kind === "const" && plus.value === 0)) return times;
    return { kind: "binary", op: "+", left: plus, right: times, at, label };
  }

  /** `grid[i]`: a row of it — or, of a deeper one, the grid inside. A constant past a known end is an error, as it is for an array. */
  private partOf(grid: Grid, e: TS.Expression, node: TS.Node): Binding | undefined {
    const h = this.evaluate(e);
    let index: NumExpr | null;
    if (h) {
      const i = this.asInteger(h, e);
      if (i === null) return undefined;
      if (i < 0 || (grid.dims[0] > 0 && i >= grid.dims[0])) { this.c.error(e, `${grid.name} has ${grid.dims[0]} row${grid.dims[0] === 1 ? "" : "s"}, 0 … ${grid.dims[0] - 1}; there is no ${grid.name}[${i}].`); return undefined; }
      index = num(i);
    } else index = this.num(e);
    return index ? this.partAt(grid, index, node) : undefined;
  }

  private partAt(grid: Grid, index: NumExpr, node: TS.Node): Binding {
    const stride = grid.dims.slice(1).reduce((n, d) => n * d, 1);
    const offset = this.scaled(index, stride, grid.offset, node);
    const name = `${grid.name}[${index.kind === "const" ? index.value : "…"}]`;
    return grid.dims.length === 2 ? { kind: "row", name, a: grid.a, offset, length: grid.dims[1] } : { kind: "grid", name, a: grid.a, dims: grid.dims.slice(1), offset };
  }

  /**
   * `row[x]` as a cell of the flat array. Past the row's end the index is -1 — which reads 0 and stores nothing, as past
   * the end of any array — so a row never reaches into the next one. Null, with a diagnostic, for a constant that is.
   */
  private rowCell(row: Row, e: TS.Expression, node: TS.Node): { a: ArrayDecl; index: NumExpr } | null {
    const at = this.at(node);
    const label = this.label(node);
    const h = this.evaluate(e);
    if (h) {
      const x = this.asInteger(h, e);
      if (x === null) return null;
      if (x < 0 || x >= row.length) { this.c.error(e, `${row.name} has ${row.length} cell${row.length === 1 ? "" : "s"}, 0 … ${row.length - 1}; there is no ${row.name}[${x}].`); return null; }
      return { a: row.a, index: this.scaled(num(x), 1, row.offset, node) };
    }
    const given = this.num(e);
    if (!given) return null;
    // (`t[i][next()]`: the row first, as it is before the column's value is worked out.)
    if (isOnce(given) && row.offset.kind !== "const") row = { ...row, offset: this.temp(row.offset, node, true) };
    const x = this.temp(given, node);
    const inside: BoolExpr = { kind: "compare", op: "<", left: x, right: num(row.length), unsigned: true, at, label };
    return { a: row.a, index: { kind: "ternary", cond: inside, whenTrue: this.scaled(x, 1, row.offset, node), whenFalse: num(-1), at, label } };
  }

  /** A row as an array in its own right — for a loop, a method, a function it is handed to: a window on the flat array, from where the row starts now. */
  private windowOf(row: Row, node: TS.Node): ArrayDecl {
    const at = this.at(node);
    // (`J[i++]`: one place for where the row starts and how long it is.)
    if (row.uses && row.of && isOnce(row.of.index)) row = { ...row.of.again(this.temp(row.of.index, node, true)), name: row.name };
    const start = this.newVar(`(start of ${row.name})`, "number", at, { temp: true });
    this.emit({ kind: "declare", decl: start, init: row.offset, at, label: this.label(node) }, node);
    const a = this.newArray(row.name, row.a.kind, row.length, this.sourceOf(node), { ...(row.a.bits ? { bits: row.a.bits } : {}), ...(row.a.unsigned ? { unsigned: true } : {}) });
    a.slice = { of: row.a.id, offset: start.id };
    if (row.a.fixed) a.fixed = true;
    if (row.a.values) this.windows.add(a.id);
    if (row.uses) {
      const uses = this.newVar(`(length of ${row.name})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: uses, init: row.uses, at, label: this.label(node) }, node);
      a.slice.length = uses.id;
    }
    return a;
  }

  /** What the binding of an expression is once a row has to be an array: the row's window, anything else as it is. */
  private arrayOf(expr: TS.Expression): Binding | undefined {
    const b = this.bindingOf(expr);
    if (b?.kind === "inner") return { kind: "array", a: this.innerOf(b.lists, b.index, expr) };
    if (b?.kind === "innerUnits") return this.unitsOf(b, expr);
    return b?.kind === "row" ? { kind: "array", a: this.windowOf(b, expr) } : b;
  }

  /** How many rows a grid has: a constant, or — when the outer array grows — its cells by the cells of a row. */
  private rowsOf(grid: Grid, node: TS.Node): NumExpr {
    if (grid.dims[0] > 0) return num(grid.dims[0]);
    const stride = grid.dims.slice(1).reduce((n, d) => n * d, 1);
    const cells: NumExpr = { kind: "length", array: grid.a.id, at: this.at(node) };
    return stride === 1 ? cells : { kind: "binary", op: "/", left: cells, right: num(stride), at: this.at(node), label: this.label(node) };
  }

  /** The kind a type's cells are and how deep its arrays go, when it is an array of arrays (of arrays…) of numbers or of booleans. */
  private gridType(type: TS.Type): { kind: "number" | "boolean"; depth: number; leaf: TS.Type } | null {
    const { ts } = this;
    let depth = 0;
    let t = type;
    while (this.c.checker.isArrayType(t) || this.c.checker.isTupleType(t)) {
      const inner = this.c.checker.getIndexTypeOfType(t, ts.IndexKind.Number);
      if (!inner) return null;
      t = inner;
      depth++;
    }
    const kind = this.kindOf(t);
    return depth >= 2 && (kind === "number" || kind === "boolean") ? { kind, depth, leaf: t } : null;
  }

  /** Whether something pushes to, pops from or sets the length of a *row* of a declaration (`buckets[i].push(v)`): then its rows grow, whatever lengths they start with. */
  private innerGrows(decl: TS.Node): boolean {
    const { ts } = this;
    let found = false;
    const rowOfDecl = (x: TS.Expression): boolean => { const u = this.unwrap(x); return ts.isElementAccessExpression(u) && ts.isIdentifier(this.unwrap(u.expression)) && declarationOf(ts, this.c.checker, this.unwrap(u.expression) as TS.Identifier) === decl; };
    const walk = (n: TS.Node) => {
      if (found) return;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && (n.expression.name.text === "push" || n.expression.name.text === "pop") && rowOfDecl(n.expression.expression)) found = true;
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === "length" && rowOfDecl(n.left.expression)) found = true;
      else ts.forEachChild(n, walk);
    };
    walk(this.body.plan.root);
    return found;
  }

  /** The length of every row literal something pushes to a declaration: what says how wide a grid that starts empty is. */
  private pushedWidths(decl: TS.Node): number[] {
    const { ts } = this;
    const out: number[] = [];
    const walk = (n: TS.Node) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "push" && ts.isIdentifier(n.expression.expression) && declarationOf(ts, this.c.checker, n.expression.expression) === decl) {
        for (const x of n.arguments) { const row = this.unwrap(x); out.push(ts.isArrayLiteralExpression(row) && !row.elements.some((y) => ts.isSpreadElement(y)) ? row.elements.length : -1); }
      }
      ts.forEachChild(n, walk);
    };
    walk(this.body.plan.root);
    return out;
  }

  /**
   * `let grid = [[0, 0, 0], [0, 0, 0]]`, `new Array(8).fill(0).map(() => new Array(8).fill(0))`, `let path: number[][] = []`
   * that only whole rows of one width are pushed to: every row the same length, so the whole is one flat array read at
   * `y * width + x`. Undefined when the shape is not of that kind (rows of different lengths, a row that grows) — that
   * is an array of arrays that grow, which is another thing; null with a diagnostic.
   */
  private declareGrid(name: string, initializer: TS.Expression, shape: NonNullable<ReturnType<Structured["gridType"]>>, at: TS.Node): Binding | null | undefined {
    const { ts } = this;
    const init = this.unwrap(initializer);
    const cells: (NumExpr | BoolExpr)[] = [];
    const dims: number[] = [];
    let ragged = false;
    const size = (depth: number, n: number) => { if (dims[depth] === undefined) dims[depth] = n; else if (dims[depth] !== n) ragged = true; };
    const constant = (v: unknown, where: TS.Node): boolean => {
      if (shape.kind === "boolean") { if (typeof v !== "boolean") { this.c.error(where, `Expected true or false, got ${describe(v)}.`); return false; } cells.push({ kind: "const", value: v }); return true; }
      const n = this.asInteger({ value: v }, where);
      if (n === null) return false;
      cells.push(num(n));
      return true;
    };
    const known = (v: unknown, depth: number, where: TS.Node): boolean => {
      if (depth === shape.depth) return constant(v, where);
      if (!Array.isArray(v)) { this.c.error(where, `Expected a list here, got ${describe(v)}.`); return false; }
      size(depth, v.length);
      return v.every((x) => known(x, depth + 1, where));
    };
    const written = (e: TS.Expression, depth: number): boolean => {
      const h = this.evaluate(e);
      if (h) return known(h.value, depth, e);
      if (depth === shape.depth) { const v = shape.kind === "number" ? this.num(e) : this.boolValue(e); if (!v) return false; cells.push(v); return true; }
      const list = this.unwrap(e);
      if (!ts.isArrayLiteralExpression(list) || list.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) { ragged = true; return true; }
      size(depth, list.elements.length);
      return list.elements.every((x) => written(x, depth + 1));
    };
    if (!written(init, 0)) return null;
    // Started empty, how wide a row is comes from the rows that are pushed; one width, or it is not a grid.
    const grows = this.body.plan.grows.has(at);
    if (shape.depth === 2 && dims[0] === 0 && dims[1] === undefined) {
      const widths = this.pushedWidths(at);
      if (widths.length && widths.every((w) => w === widths[0] && w > 0)) dims[1] = widths[0];
    } else if (grows && shape.depth === 2 && this.pushedWidths(at).some((w) => w !== dims[1])) ragged = true;
    if (ragged || dims.length !== shape.depth || dims.slice(1).some((d) => !d) || (!grows && !dims[0])) return undefined;
    const total = dims.reduce((n, d) => n * d, 1);
    if (total > MAX_ARRAY) { this.c.error(init, `An array of a program starts with at most ${MAX_ARRAY} cells (this is ${dims.join(" × ")}, ${total}).`); return null; }
    const a = this.newArray(name, shape.kind, total, this.sourceOf(at), shape.kind === "number" ? this.widthOf(shape.leaf) : {});
    if (grows) a.dynamic = true;
    const same = cells.length > 4 && cells.every((v) => v.kind === "const" && v.value === (cells[0] as { value: unknown }).value);
    this.emit({ kind: "remark", text: `One flat array, ${name}[y][x] read at y × ${dims.slice(1).reduce((n, d) => n * d, 1)} + x: every row has ${dims[1]} cells and none of them grows${grows ? "; whole rows are pushed and popped" : ""}. A row past its own end reads 0.`, short: `flat, ${grows ? "rows" : dims[0]} × ${dims.slice(1).join(" × ")}`, at: this.at(at) }, at);
    this.emit({ kind: "declareArray", array: a.id, ...(same ? { fill: cells[0] } : { init: cells }), at: this.at(at), label: this.label(at) }, at);
    return { kind: "grid", name, a, dims: grows ? [0, ...dims.slice(1)] : dims, offset: null };
  }

  /** The cells of a row given to a grid — `grid.push([x, y])`, `grid[i] = [0, 0, 0]`: written out, and as many as a row has. */
  private rowCells(grid: Grid, e: TS.Expression): (NumExpr | BoolExpr)[] | null {
    const { ts } = this;
    const width = grid.dims.slice(1).reduce((n, d) => n * d, 1);
    const out: (NumExpr | BoolExpr)[] = [];
    const take = (x: TS.Expression, depth: number): boolean => {
      if (depth === grid.dims.length) { const v = grid.a.kind === "number" ? this.num(x) : this.boolValue(x); if (!v) return false; out.push(v); return true; }
      const list = this.unwrap(x);
      if (ts.isArrayLiteralExpression(list) && !list.elements.some((y) => ts.isSpreadElement(y) || ts.isOmittedExpression(y))) {
        if (list.elements.length !== grid.dims[depth]) { this.c.error(x, `A row of ${grid.name} has ${grid.dims[depth]} cell${grid.dims[depth] === 1 ? "" : "s"}; this one has ${list.elements.length}.`); return false; }
        return list.elements.every((y) => take(y, depth + 1));
      }
      const b = this.arrayOf(x);
      if (depth === grid.dims.length - 1 && b?.kind === "array" && isFixedSize(b.a) && b.a.length === grid.dims[depth] && b.a.kind === grid.a.kind) { for (let k = 0; k < b.a.length; k++) out.push({ kind: "element", array: b.a.id, index: num(k), at: this.at(x) }); return true; }
      this.c.error(x, `A row of ${grid.name} is written out — [a, b] — or is an array of the same ${grid.dims[depth]} cells.`);
      return false;
    };
    return take(e, 1) && out.length === width ? out : null;
  }

  /** `grid.push([x, y])`, `grid.pop()` on their own: whole rows, which is what keeps it a grid. */
  private gridCall(e: TS.CallExpression, grid: Grid, method: string) {
    const at = this.at(e);
    const label = this.label(e);
    const width = grid.dims.slice(1).reduce((n, d) => n * d, 1);
    if (grid.offset) { this.c.error(e, `${grid.name} is a part of a larger array of arrays; rows are pushed to the whole.`); return; }
    if (method === "push" && e.arguments.length > 0) {
      if (!this.grows(grid.a, e)) return;
      for (const arg of e.arguments) { const cells = this.rowCells(grid, arg); if (!cells) return; const held = cells.map((v) => (v.kind === "const" || v.kind === "var" ? v : null)); for (const [k, v] of cells.entries()) this.emit({ kind: "push", array: grid.a.id, value: held[k] ?? v, at, label }, e); }
      return;
    }
    if (method === "pop" && e.arguments.length === 0) {
      if (!this.grows(grid.a, e)) return;
      this.emit({ kind: "setLength", array: grid.a.id, value: { kind: "binary", op: "-", left: { kind: "length", array: grid.a.id, at }, right: num(width), at, label }, at, label }, e);
      return;
    }
    this.c.error(e, `An array of arrays has push([…]), pop(), length, for…of, forEach, some, every, findIndex, reduce and map; ${method}() is not one of them.`);
  }

  /* ── Arrays that grow, inside an array ── */

  /** The four arrays an array of arrays that grow is: a handle a row. */
  private handlesOf(l: Lists): ArrayDecl[] {
    return [l.ptr, l.len, l.room, l.k];
  }

  /**
   * `buckets[i]` as the growing array it is: reached through cell i of the four. Where `i` stands now is taken into a
   * variable of its own, so what is made here stays that row whatever happens to `i` after.
   */
  private innerOf(l: Lists, index: NumExpr, node: TS.Node, name?: string): ArrayDecl {
    const at = this.at(node);
    const i = this.newVar(`(row of ${l.name})`, "number", at, { temp: true });
    this.emit({ kind: "declare", decl: i, init: index, at, label: this.label(node) }, node);
    return this.innerAt(l, i, node, name);
  }

  /**
   * The values of a list written out — `[gr[i][1], gr[i][2], n]` — worked out now, for a row that is emptied or added
   * before they go in. Undefined of anything else, and of one the script knows; null with a diagnostic.
   */
  private writtenOut(x: TS.Expression, lists: { of: "number" | "boolean"; width?: object; bits?: 8 | 16; unsigned?: boolean; fixed?: boolean }): (NumExpr | BoolExpr)[] | null | undefined {
    const { ts } = this, list = this.unwrap(x), of = lists.of;
    if (!ts.isArrayLiteralExpression(list) || list.elements.length === 0 || list.elements.some((y) => ts.isSpreadElement(y) || ts.isOmittedExpression(y)) || this.evaluate(x)) return undefined;
    const vs: (NumExpr | BoolExpr)[] = [];
    for (const y of list.elements) { const v = of === "number" ? this.num(y) : this.boolValue(y); if (!v) return null; vs.push(this.heldCell(v, y, { ...lists, ...lists.width, kind: of })); }
    return vs;
  }


  private innerAt(l: Lists, i: VarDecl, node: TS.Node, name?: string): ArrayDecl {
    const a = this.newArray(name ?? `${l.name}[…]`, l.of, 0, this.sourceOf(node), { ...(l.bits ? { bits: l.bits } : {}), ...(l.unsigned ? { unsigned: true } : {}) });
    a.dynamic = true;
    a.through = { ptr: l.ptr.id, len: l.len.id, room: l.room.id, k: l.k.id, index: i.id };
    return a;
  }

  /** The rows from `from` on give their blocks back: what holds a handle owns the block, and these rows are about to go. */
  private releaseRows(l: Lists, from: NumExpr, node: TS.Node) {
    const at = this.at(node);
    const label = this.label(node);
    const i = this.newVar(`(row of ${l.name})`, "number", at, { temp: true });
    const row = this.innerAt(l, i, node);
    this.emit({ kind: "declare", decl: i, init: from, at, label }, node);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: l.ptr.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }],
      body: [{ kind: "declareArray", array: row.id, init: [], at, label }], at, label }, node);
  }

  /**
   * An array that starts over with what it is given — `[a, b]`, `[]`, an array of the program, one made there — copied.
   * What is given may read the cells it had (`gr[i] = [...gr[i], 9]`), so it is worked out before they go.
   */
  private refill(into: ArrayDecl, right: TS.Expression, e: TS.Node) {
    const { ts } = this;
    const at = this.at(e), label = this.label(e), list = this.unwrap(right);
    const clear = () => this.emit({ kind: "declareArray", array: into.id, init: [], at, label }, e);
    const early = this.writtenOut(right, { ...into, of: into.kind as "number" | "boolean" });
    if (early === null) return;
    if (early) { clear(); for (const value of early) this.emit({ kind: "push", array: into.id, value, at, label }, e); return; }
    if (this.evaluate(right) || (ts.isArrayLiteralExpression(list) && list.elements.length === 0)) { clear(); this.fillInner(into, into.kind as "number" | "boolean", right); return; }
    const b = this.listOf(right);
    if (b?.kind !== "array" || b.a.kind !== into.kind) { this.c.error(right, `A row is written out — [a, b], [] — or is an array of ${into.kind}s, whose cells are copied.`); return; }
    if (b.a.id === into.id) return;
    // `gr[i] = gr[j]`: a row given itself stays as it is.
    const same = b.a.through && into.through && b.a.through.ptr === into.through.ptr;
    const copy = () => { clear(); this.copyCells(into, b.a, e); };
    if (!same) { copy(); return; }
    this.emit({ kind: "if", cond: { kind: "compare", op: "!=", left: { kind: "var", id: into.through!.index }, right: { kind: "var", id: b.a.through!.index }, at, label }, then: this.collect(copy), else: [], at, label }, e);
  }

  /** The cells a row is given — `[a, b]`, `[]`, or an array of the program, copied. Pushed into `into`. False with a diagnostic. */
  private fillInner(into: ArrayDecl, of: "number" | "boolean", e: TS.Expression): boolean {
    const { ts } = this;
    const at = this.at(e);
    const label = this.label(e);
    const h = this.evaluate(e);
    if (h) {
      if (!Array.isArray(h.value)) { this.c.error(e, `Expected a list here, got ${describe(h.value)}.`); return false; }
      for (const v of h.value as unknown[]) {
        if (of === "boolean") { if (typeof v !== "boolean") { this.c.error(e, `Expected true or false, got ${describe(v)}.`); return false; } this.emit({ kind: "push", array: into.id, value: { kind: "const", value: v }, at, label }, e); }
        else { const n = this.constOf({ value: v }, e); if (n === null) return false; this.emit({ kind: "push", array: into.id, value: n, at, label }, e); }
      }
      return true;
    }
    const list = this.unwrap(e);
    if (ts.isArrayLiteralExpression(list) && !list.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) {
      for (const x of list.elements) { const v = of === "number" ? this.num(x) : this.boolValue(x); if (!v) return false; this.emit({ kind: "push", array: into.id, value: v, at, label }, e); }
      return true;
    }
    const b = this.listOf(e);
    if (b?.kind === "array" && b.a.kind === of) {
      const i = this.newVar(`(index of ${b.a.name})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: i, init: num(0), at, label }, e);
      this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: b.a.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "push", array: into.id, value: { kind: "element", array: b.a.id, index: varRef(i), at }, at, label }], at, label }, e);
      return true;
    }
    this.c.error(e, `A row is written out — [a, b], [] — or is an array of ${of}s, whose cells are copied.`);
    return false;
  }

  /**
   * `let buckets: number[][] = [[], [], []]`, `let rows = [[1, 2], [3]]`: an array of arrays that grow — four arrays, a
   * handle a row, each row a block of the heap once something is pushed to it. Declared again, the rows it had give
   * their blocks back first.
   */
  private declareLists(name: string, initializer: TS.Expression, shape: NonNullable<ReturnType<Structured["gridType"]>>, at: TS.Node): Lists | null {
    const { ts } = this;
    if (shape.depth !== 2) { this.c.error(at, `${name} is arrays three deep whose rows are not all one length; an array that grows inside one that grows inside another is not supported. Two deep is, and so is any depth of one shape.`); return null; }
    const init = this.unwrap(initializer);
    const h = this.evaluate(init);
    const rows: (TS.Expression | unknown[])[] = [];
    if (h) {
      if (!Array.isArray(h.value) || !(h.value as unknown[]).every((r) => Array.isArray(r))) { this.c.error(init, `Expected a list of lists to start ${name} with, got ${describe(h.value)}.`); return null; }
      rows.push(...(h.value as unknown[][]));
    } else if (ts.isArrayLiteralExpression(init) && !init.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) rows.push(...init.elements);
    else { this.c.error(init, `${name} is written out row by row ([[a, b], []]), or starts empty and is pushed to.`); return null; }
    const dynamic = this.body.plan.grows.has(at) || rows.length === 0;
    if (rows.length > MAX_ARRAY) { this.c.error(init, `An array of a program starts with at most ${MAX_ARRAY} rows.`); return null; }
    const make = (part: string) => { const a = this.newArray(`${name} (${part})`, "number", rows.length, this.sourceOf(at), { unsigned: true }); if (dynamic) a.dynamic = true; return a; };
    const lists: Lists = { kind: "lists", name, ptr: make("block"), len: make("length"), room: make("room"), k: make("size"), of: shape.kind, ...(shape.kind === "number" ? this.widthOf(shape.leaf) : {}) };
    this.emit({ kind: "remark", text: `Rows that grow: each row of ${name} is a block of the heap of its own, found through the outer array — a few more triggers a read than one flat array, which is what it would be with every row one length and nothing pushed to a row.`, short: "rows that grow", at: this.at(at) }, at);
    this.releaseRows(lists, num(0), at);
    for (const a of this.handlesOf(lists)) this.emit({ kind: "declareArray", array: a.id, ...(rows.length > 4 ? { fill: num(0) } : { init: rows.map(() => num(0)) }), at: this.at(at), label: this.label(at) }, at);
    for (const [r, row] of rows.entries()) {
      if (Array.isArray(row) ? row.length === 0 : ts.isArrayLiteralExpression(this.unwrap(row)) && (this.unwrap(row) as TS.ArrayLiteralExpression).elements.length === 0) continue;
      const inner = this.innerOf(lists, num(r), at, `${name}[${r}]`);
      if (Array.isArray(row)) {
        for (const v of row) {
          if (shape.kind === "boolean") { if (typeof v !== "boolean") { this.c.error(init, `Expected true or false, got ${describe(v)}.`); return null; } this.emit({ kind: "push", array: inner.id, value: { kind: "const", value: v }, at: this.at(at), label: this.label(at) }, at); }
          else { const n = this.constOf({ value: v }, init); if (n === null) return null; this.emit({ kind: "push", array: inner.id, value: n, at: this.at(at), label: this.label(at) }, at); }
        }
      } else if (!this.fillInner(inner, shape.kind, row)) return null;
    }
    return lists;
  }

  /** `buckets.push([1, 2])`, `buckets.push([])`, `buckets.pop()` on their own; the four arrays move together, and a row that goes gives its block back. */
  private listsCall(e: TS.CallExpression, l: Lists, method: string) {
    const { ts } = this;
    const at = this.at(e);
    const label = this.label(e);
    if (method === "push" && e.arguments.length > 0) {
      for (const a of this.handlesOf(l)) if (!this.grows(a, e)) return;
      // `gr.push([gr.length, 1], gr[gr.length - 1])`: every row is worked out before any is there.
      const rows: { arg: TS.Expression; vs?: (NumExpr | BoolExpr)[]; from?: ArrayDecl; own?: boolean }[] = [];
      for (const arg of e.arguments) {
        const vs = this.writtenOut(arg, l);
        if (vs === null) return;
        const known = !vs && this.evaluate(arg), b = !vs && !known && (e.arguments.length > 1 || this.placedByLength(arg)) && !(ts.isArrayLiteralExpression(this.unwrap(arg)) && (this.unwrap(arg) as TS.ArrayLiteralExpression).elements.length === 0) ? this.listOf(arg) : undefined;
        if (b && b.kind === "array" && b.a.kind === l.of) rows.push({ arg, from: b.a.through ? this.copyAside(b.a, "row", arg) : b.a, own: !!b.a.through });
        else rows.push({ arg, ...(vs ? { vs } : {}) });
      }
      for (const { arg, vs, from, own } of rows) {
        const place = this.newVar(`(row of ${l.name})`, "number", at, { temp: true });
        this.emit({ kind: "declare", decl: place, init: { kind: "length", array: l.ptr.id, at }, at, label }, e);
        for (const a of this.handlesOf(l)) this.emit({ kind: "push", array: a.id, value: num(0), at, label }, e);
        const into = this.innerAt(l, place, arg);
        if (vs) for (const value of vs) this.emit({ kind: "push", array: into.id, value, at, label }, e);
        else if (from) { this.copyCells(into, from, arg); if (own) this.emit({ kind: "declareArray", array: from.id, init: [], at, label }, e); }
        else if (!this.fillInner(into, l.of, arg)) return;
      }
      return;
    }
    if (method === "pop" && e.arguments.length === 0) {
      for (const a of this.handlesOf(l)) if (!this.grows(a, e)) return;
      const last: NumExpr = { kind: "binary", op: "-", left: { kind: "length", array: l.ptr.id, at }, right: num(1), at, label };
      const body = this.collect(() => {
        this.emit({ kind: "declareArray", array: this.innerOf(l, last, e).id, init: [], at, label }, e);
        for (const a of this.handlesOf(l)) this.emit({ kind: "pop", array: a.id, at, label }, e);
      });
      this.emit({ kind: "if", cond: { kind: "compare", op: ">", left: { kind: "length", array: l.ptr.id, at }, right: num(0), at, label }, then: body, at, label }, e);
      return;
    }
    this.c.error(e, `An array of arrays that grow has push([…]), pop() on its own, length, for…of, forEach, some, every, findIndex, reduce and map; ${method}() is not one of them.`);
  }

  /* ── Destructuring and spread ── */

  /**
   * What a pattern takes its values from: a record, a list, a value the script has — or, for `[a, b] = [b, a + 1]`, the
   * items of an array written out, each worked out into a temporary first, so that a swap is one. Null with a diagnostic.
   */
  private patternSource(init: TS.Expression, at: TS.Node): Binding | Binding[] | null {
    const { ts } = this;
    const e = this.unwrap(init);
    const h = this.evaluate(init);
    if (h) return { kind: "value", value: h.value };
    if (ts.isArrayLiteralExpression(e)) {
      const items: Binding[] = [];
      for (const x of e.elements) {
        if (ts.isSpreadElement(x) || ts.isOmittedExpression(x)) { this.c.error(x, "An array that is taken apart where it is written has its items written out: [a, b] = [b, a]."); return null; }
        const known = this.evaluate(x);
        if (known) { items.push({ kind: "value", value: known.value }); continue; }
        const held = this.bindingOf(x);
        if (held && held.kind !== "var" && held.kind !== "cell") { items.push(held); continue; }
        if (this.isTextTyped(x)) {
          // A text: a copy of its own, made before anything is stored — which is the whole of `[a, b] = [b, a]`.
          const given = this.text(x);
          if (!given) return null;
          const copy = this.newVar("(taken)", "text", this.at(x), { temp: true, text: "made" });
          this.emit({ kind: "declare", decl: copy, init: given, at: this.at(x), label: this.label(x) }, x);
          items.push({ kind: "var", v: copy });
          continue;
        }
        const kind = this.kindOf(this.c.checker.getTypeAtLocation(x));
        if (!kind) { this.c.error(x, `This is ${this.c.checker.typeToString(this.c.checker.getTypeAtLocation(x))}; a pattern takes numbers, booleans, texts, units and records.`); return null; }
        const v = this.newVar("(taken)", kind, this.at(x), { temp: true, ...(kind === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(x)) : {}) });
        this.emitDeclare(v, x, x);
        items.push({ kind: "var", v });
      }
      return items;
    }
    if (ts.isObjectLiteralExpression(e)) return this.declareRecord("(taken)", e, this.c.checker.getTypeAtLocation(e), at);
    if (ts.isCallExpression(e) && (this.isLibraryCall(e, "mouse") || this.isLibraryCall(e, "chatted"))) return this.declareInput("(taken)", e, at);
    if (ts.isCallExpression(e)) { const given = this.instanceCall(e, "(taken)"); if (given !== undefined) return given; }
    const b = this.listOf(init);
    if (b) return b;
    this.c.error(init, "Only a record, an array, or what mouse() and chatted() give can be taken apart in a program.");
    return null;
  }

  /** The fields `...p` spreads: a record's, or those of an object the script has. Null with a diagnostic. */
  private spreadFields(expr: TS.Expression): Map<string, Binding> | null {
    const b = this.bindingOf(expr);
    if (b?.kind === "record") return (this.atOnePlace(b, expr) as Extract<Binding, { kind: "record" }>).fields;
    const h = b ? undefined : this.evaluate(expr);
    if (h && typeof h.value === "object" && h.value !== null) return new Map(Object.entries(h.value as Record<string, unknown>).map(([k, value]) => [k, { kind: "value", value } as Binding]));
    this.c.error(expr, "... inside { } spreads a record.");
    return null;
  }

  /** A field of a record of the program from whatever a spread gave it: always a variable of its own, since a field can be assigned. */
  private fieldCopy(b: Binding, name: string, at: TS.Node): Binding {
    if (b.kind === "record") return { kind: "record", fields: new Map([...b.fields].map(([field, inner]) => [field, this.fieldCopy(inner, `${name}.${field}`, at)])) };
    if (b.kind === "maybe") return { kind: "maybe", value: this.fieldCopy(b.value, name, at), there: this.fieldCopy(b.there, `${name} (there)`, at) };
    if (b.kind !== "value") return this.takenCopy(b, name, at);
    const kind: Kind = typeof b.value === "boolean" ? "boolean" : "number";
    const v = this.newVar(name, kind, this.sourceOf(at));
    const n = kind === "number" ? this.constOf({ value: b.value }, at) : null;
    this.emit({ kind: "declare", decl: v, init: kind === "boolean" ? { kind: "const", value: b.value as boolean } : n ?? num(0), at: this.at(at), label: this.label(at) }, at);
    return { kind: "var", v };
  }

  /** A copy of what a binding holds, under a name of its own — what a name in a pattern is, since numbers are copied; a record or a list stays itself, as an object does. */
  private takenCopy(from: Binding, name: string, at: TS.Node): Binding {
    // A row is itself, as an array is — the one it is now, whatever its index becomes.
    if (from.kind === "row") return { kind: "array", a: this.windowOf({ ...from, name }, at) };
    if (from.kind === "inner") return { kind: "array", a: this.innerOf(from.lists, from.index, at, name) };
    if (from.kind === "innerUnits") return this.unitsOf({ ...from, name }, at);
    if (from.kind === "maybe") { const both = this.bothOf(from, at, true); return { kind: "maybe", value: this.takenCopy(both.value, name, at), there: this.takenCopy(both.there, `${name} (there)`, at) }; }
    if (from.kind === "textAt" || from.kind === "textOf") {
      const v = this.newVar(name, "text", this.sourceOf(at), { text: "made" });
      this.emit({ kind: "declare", decl: v, init: this.textAtCells(from, at), at: this.at(at), label: this.label(at) }, at);
      return { kind: "var", v };
    }
    if (from.kind === "unitAt") {
      const v = this.newVar(name, "unit", this.sourceOf(at));
      this.emit({ kind: "declare", decl: v, init: this.unitAtPlaces(from, at), at: this.at(at), label: this.label(at) }, at);
      return { kind: "var", v };
    }
    if (from.kind !== "var" && from.kind !== "cell") return from;
    const like = from.kind === "var" ? from.v : from.a;
    const v = this.newVar(name, like.kind, this.sourceOf(at), { ...(like.bits ? { bits: like.bits } : {}), ...(like.unsigned ? { unsigned: true } : {}) });
    const init: NumExpr | BoolExpr | UnitExpr | TextExpr = from.kind === "cell" ? { kind: "element", array: from.a.id, index: from.index, at: this.at(at) } : refOf(from.v);
    // (`const { who } = T[i]` of a parameter known at the call is known there too.)
    const named = this.ts.isIdentifier(at) ? at.parent : at;
    if (this.attempts && like.kind === "number" && this.allKnown(init as NumExpr) && !this.assigns(this.body.plan.body, named)) this.knownAtCall.add(v.id);
    this.emit({ kind: "declare", decl: v, init, at: this.at(at), label: this.label(at) }, at);
    return { kind: "var", v };
  }

  /** `{ bonus = 4 }` of a field that may be missing: the value there, or the default. */
  private orDefault(b: Extract<Binding, { kind: "maybe" }>, el: TS.BindingElement): Binding | null {
    const { ts } = this;
    const init = el.initializer!, at = this.at(el), label = this.label(el), name = ts.isIdentifier(el.name) ? el.name.text : "(taken)";
    if (this.membersOf(this.c.checker.getTypeAtLocation(el.name)).some((t) => t.flags & ts.TypeFlags.Null)) { this.c.error(el, `A default stands in for undefined only, and ${name} may be null, which stays null: take it without a default and write ${name} ?? … where it is used.`); return null; }
    const both = this.bothOf(b, el), cond = this.thereOf(both, el);
    const text = this.isTextType(this.c.checker.getTypeAtLocation(el.name));
    const kind: Kind = text ? "text" as Kind : both.value.kind === "var" ? both.value.v.kind as Kind : both.value.kind === "cell" ? both.value.a.kind : typeof this.evaluate(init)?.value === "boolean" ? "boolean" : "number";
    const v = text ? this.newVar(name, "text", this.sourceOf(el.name), { text: "made" }) : this.newVar(name, kind, this.sourceOf(el.name), kind === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(el.name)) : {});
    const whenTrue = text ? this.valueText(both.value, el) : this.valueOf(both.value, kind, el), whenFalse = text ? this.text(init) : kind === "boolean" ? this.boolValue(init) : this.num(init);
    if (!whenTrue || !whenFalse) return null;
    this.emit({ kind: "declare", decl: v, init: { kind: text ? "textTernary" : "ternary", cond, whenTrue, whenFalse, at, label } as NumExpr, at, label }, el);
    return { kind: "var", v };
  }

  /** What a pattern's name is when what it is taken from has nothing there: its default, a value of the script or of the program. */
  private patternDefault(el: TS.BindingElement, what: string): Binding | null {
    const { ts } = this;
    const name = ts.isIdentifier(el.name) ? el.name.text : "(taken)";
    // A name whose type says it may be undefined (an optional prop left out) is that, a value the script knows: `note ?? ""`.
    if (!el.initializer && ts.isIdentifier(el.name) && (this.c.checker.getTypeAtLocation(el.name).flags & ts.TypeFlags.Undefined || this.c.checker.getTypeAtLocation(el.name).isUnion() && (this.c.checker.getTypeAtLocation(el.name) as TS.UnionType).types.some((t) => t.flags & ts.TypeFlags.Undefined))) return { kind: "value", value: undefined };
    if (!el.initializer) { this.c.error(el, `${what}, and ${name} has no default: it would be undefined, which does not exist when the map is played.`); return null; }
    const h = this.evaluate(el.initializer);
    if (h) return { kind: "value", value: h.value };
    const kind = this.kindOf(this.c.checker.getTypeAtLocation(el.initializer));
    if (!kind) { this.c.error(el.initializer, "A default is a number, a boolean or a unit."); return null; }
    const v = this.newVar(name, kind, this.sourceOf(el.name), kind === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(el.initializer)) : {});
    this.emitDeclare(v, el.initializer, el);
    return { kind: "var", v };
  }

  /** A record of an array — `path[i++]`, `cs[p]` — at the place it is at now, worked out once for all of its fields. */
  private atOnePlace(of: Binding, e: TS.Node): Binding {
    const places = new Map<NumExpr, NumExpr>();
    const settle = (b: Binding): Binding => {
      if (b.kind === "record") {
        if (b.ref) return b;
        const fields = [...b.fields].map(([k, f]) => [k, settle(f)] as const);
        return fields.some(([k, f]) => b.fields.get(k) !== f) ? { ...b, fields: new Map(fields) } : b;
      }
      if (b.kind === "maybe") { const value = settle(b.value), there = settle(b.there); return value === b.value && there === b.there ? b : { ...b, value, there }; }
      if (b.kind === "row") {
        const from = b.of?.index ?? b.offset;
        if (from.kind === "const" || (from.kind === "var" && this.temps.has(from.id))) return b;
        if (!places.has(from)) places.set(from, this.temp(from, e, true));
        return b.of ? { ...b.of.again(places.get(from)!), name: b.name } : { ...b, offset: places.get(from)! };
      }
      if (b.kind === "unitAt" || !("index" in b) || !b.index) return b;
      const index = b.index as NumExpr;
      if (index.kind === "const" || (index.kind === "var" && this.temps.has(index.id))) return b;
      if (!places.has(index)) places.set(index, this.temp(index, e, true));
      return { ...b, index: places.get(index)! } as Binding;
    };
    return settle(of);
  }

  /**
   * `const { x, y: py, ...rest } = p`, `const [a, , b = 0, ...tail] = xs`, as deep as it is written: every name bound in
   * `scope` to a copy of what it names (a record or a list inside stays itself). A default is for what is not there — a
   * field the record has not got, a place past a fixed array's end — since nothing that is there is ever undefined.
   */
  private bindPattern(pattern: TS.BindingName, key: TS.Node, from: Binding | Binding[], scope: Scope): boolean {
    const { ts } = this;
    if (ts.isIdentifier(pattern)) {
      if (Array.isArray(from)) { this.c.error(pattern, `${pattern.text} would be an array written out where it is used; give it a declaration of its own: let ${pattern.text} = [a, b].`); return false; }
      scope.bind(key, this.takenCopy(from, pattern.text, pattern));
      return true;
    }
    // `{ hp } = m`, m kept by reference: the fields of its row.
    if (ts.isObjectBindingPattern(pattern) && !Array.isArray(from) && from.kind !== "record" && from.kind !== "value") {
      const classes = this.refClasses(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(ts.isVariableDeclaration(pattern.parent) ? pattern.parent.initializer ?? pattern : pattern.parent)));
      const place = classes && (this.valueOf(from, "number", pattern) as NumExpr | null), row = place && this.refRow(this.temp(place, pattern, true), classes, pattern);
      if (row) from = row;
    }
    // `const { x, y } = path[i++]`: one place for them all.
    // Of a row whose record inside it, or value that may be missing, is taken whole: the row it is now, whatever its index becomes.
    if (!Array.isArray(from) && from.kind === "record" && !from.ref && ((ts.isVariableDeclaration(pattern.parent) && pattern.parent.initializer && this.does(pattern.parent.initializer)) || [...from.fields.values()].some((f) => f.kind === "record" || f.kind === "maybe"))) from = this.atOnePlace(from, pattern);
    let ok = true;
    if (ts.isObjectBindingPattern(pattern)) {
      const fields: Map<string, Binding> | null = !Array.isArray(from) && from.kind === "record" ? from.fields
        : !Array.isArray(from) && from.kind === "value" && typeof from.value === "object" && from.value !== null ? new Map(Object.entries(from.value as Record<string, unknown>).map(([k, value]) => [k, { kind: "value", value } as Binding]))
        : null;
      if (!fields) { this.c.error(pattern, "{ … } takes the fields of a record."); return false; }
      const taken = new Set<string>();
      for (const el of pattern.elements) {
        if (el.dotDotDotToken) {
          // The rest: a record of its own, of copies, as JavaScript makes one.
          const rest = new Map<string, Binding>();
          for (const [field, b] of fields) if (!taken.has(field)) rest.set(field, this.takenCopy(b, `${ts.isIdentifier(el.name) ? el.name.text : "rest"}.${field}`, el));
          scope.bind(el, { kind: "record", fields: rest });
          continue;
        }
        const prop = el.propertyName ?? el.name;
        const field = ts.isIdentifier(prop) || ts.isStringLiteralLike(prop) ? prop.text : ts.isComputedPropertyName(prop) ? String(this.evaluate(prop.expression)?.value ?? "") : "";
        if (!field) { this.c.error(el, "The name of a field in a pattern is written out, or known when the script is built."); ok = false; continue; }
        taken.add(field);
        const b = fields.get(field);
        const why = !b && !Array.isArray(from) && from.kind === "record" ? from.not?.get(field) : undefined;
        if (why) { this.c.error(el, why); ok = false; continue; }
        const present = b?.kind === "maybe" && el.initializer ? this.orDefault(b, el) : b && !(b.kind === "value" && b.value === undefined) ? b : this.patternDefault(el, `There is no ${field} here`);
        if (!present || !this.bindPattern(el.name, el, present, scope)) ok = false;
      }
      return ok;
    }
    // [a, b, ...tail]
    const at = (i: number): Binding | undefined => {
      if (Array.isArray(from)) return from[i];
      if (from.kind === "value") return Array.isArray(from.value) && i < from.value.length ? { kind: "value", value: (from.value as unknown[])[i] } : undefined;
      if (from.kind === "array") return from.a.dynamic || i < from.a.length ? { kind: "cell", a: from.a, index: num(i) } : undefined;
      if (from.kind === "records") return this.rowOf(from, num(i));
      if (from.kind === "texts") return this.textAtIndex(from, num(i));
      if (from.kind === "grid") return from.dims[0] === 0 || i < from.dims[0] ? this.partAt(from, num(i), pattern) : undefined;
      if (from.kind === "lists") return from.ptr.dynamic || i < from.ptr.length ? { kind: "inner", lists: from, index: num(i) } : undefined;
      return undefined;
    };
    if (!Array.isArray(from) && from.kind !== "value" && from.kind !== "array" && from.kind !== "records" && from.kind !== "texts" && from.kind !== "units" && from.kind !== "grid" && from.kind !== "lists") { this.c.error(pattern, "[ … ] takes the items of an array."); return false; }
    pattern.elements.forEach((el, i) => {
      if (ts.isOmittedExpression(el)) return;
      if (el.dotDotDotToken) {
        const rest = this.restOf(from, i, ts.isIdentifier(el.name) ? el.name.text : "rest", el);
        if (!rest || !this.bindPattern(el.name, el, rest, scope)) ok = false;
        return;
      }
      if (!Array.isArray(from) && from.kind === "units") {
        const v = this.newVar(ts.isIdentifier(el.name) ? el.name.text : "(taken)", "unit", this.sourceOf(el.name));
        this.emit({ kind: "declare", decl: v, init: this.unitAtIndex(from, num(i), el), at: this.at(el), label: this.label(el) }, el);
        scope.bind(el, { kind: "var", v });
        return;
      }
      const b = at(i);
      if (el.initializer && !Array.isArray(from) && from.kind === "array" && !isFixedSize(from.a)) { this.c.error(el, `How many items ${from.a.name} has is known only when the map is played, so a default cannot stand in for one: ${from.a.name}.length > ${i} ? ${from.a.name}[${i}] : ${el.initializer.getText(this.body.sf)}.`); ok = false; return; }
      const present = b && !(b.kind === "value" && b.value === undefined) ? b : this.patternDefault(el, `There is no item ${i} here`);
      if (!present || !this.bindPattern(el.name, el, present, scope)) ok = false;
    });
    return ok;
  }

  /**
   * The left of `[a, hp[i], { x }] = …`: what each target is to be given is copied out now, and `stores` collects what
   * writes them — run by the caller after every copy is made, which is what makes `[a, b] = [b, a]` a swap.
   */
  private assignPattern(left: TS.Expression, from: Binding | Binding[], stores: (() => void)[]): boolean {
    const { ts } = this;
    const target = this.unwrap(left);
    if (ts.isArrayLiteralExpression(target)) {
      if (!Array.isArray(from) && from.kind !== "value" && from.kind !== "array" && from.kind !== "records") { this.c.error(target, "[ … ] takes the items of an array."); return false; }
      let ok = true;
      target.elements.forEach((x, i) => {
        if (ts.isOmittedExpression(x)) return;
        if (ts.isSpreadElement(x)) { this.c.error(x, "...rest makes an array, which is declared, not assigned: const [first, ...rest] = xs."); ok = false; return; }
        const item: Binding | undefined = Array.isArray(from) ? from[i]
          : from.kind === "value" ? (Array.isArray(from.value) && i < from.value.length ? { kind: "value", value: (from.value as unknown[])[i] } : undefined)
          : from.kind === "array" ? (from.a.dynamic || i < from.a.length ? { kind: "cell", a: from.a, index: num(i) } : undefined)
          : from.kind === "records" ? this.rowOf(from, num(i)) : undefined;
        if (!item) { this.c.error(x, `There is no item ${i} to give it.`); ok = false; return; }
        if (!this.assignPattern(x, item, stores)) ok = false;
      });
      return ok;
    }
    if (ts.isObjectLiteralExpression(target)) {
      const fields = !Array.isArray(from) && from.kind === "record" ? from.fields : !Array.isArray(from) && from.kind === "value" && typeof from.value === "object" && from.value !== null ? new Map(Object.entries(from.value as Record<string, unknown>).map(([k, value]) => [k, { kind: "value", value } as Binding])) : null;
      if (!fields) { this.c.error(target, "{ … } takes the fields of a record."); return false; }
      let ok = true;
      for (const p of target.properties) {
        const to = ts.isShorthandPropertyAssignment(p) ? p.name : ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.initializer : null;
        const item = to && fields.get((p.name as TS.Identifier).text);
        if (!to || !item) { this.c.error(p, to ? `There is no ${(p.name as TS.Identifier).text} to give it.` : "In a pattern that is assigned, a field is written out: ({ x, y: py } = p)."); ok = false; continue; }
        if (!this.assignPattern(to, item, stores)) ok = false;
      }
      return ok;
    }
    if (Array.isArray(from) || (from.kind !== "var" && from.kind !== "cell" && from.kind !== "value")) { this.c.error(target, "A record or an array is assigned field by field, cell by cell: take it apart further."); return false; }
    // Where it goes: a variable, or a cell (`hp[i]`, `p.x`, `waves[i].count`).
    const to = this.bindingOf(target);
    const el = !to && ts.isElementAccessExpression(target) ? this.elementOf(target) : undefined;
    if (el === null) return false;
    const kind = to?.kind === "var" ? to.v.kind : to?.kind === "cell" ? to.a.kind : el ? el.a.kind : undefined;
    if (!kind) { this.c.error(target, "A pattern assigns to the program's variables, cells and fields."); return false; }
    if (kind === "text") {
      // A text is copied as any value is: taken first, stored once every other has been taken.
      const given = from.kind === "var" && from.v.kind === "text" ? refOf(from.v) as TextExpr : from.kind === "value" && typeof from.value === "string" ? this.literalText(from.value, target) : null;
      if (!given || to?.kind !== "var") { this.c.error(target, "Expected a text here."); return false; }
      // Out of an array written out it is a copy already; out of a record it is the field itself, which a store made earlier in the same pattern may change — so a copy here too.
      const held = from.kind === "var" && from.v.temp ? given : this.textTemp(given.kind === "textVar" ? this.mark<TextExpr>({ kind: "template", parts: [{ kind: "value", text: given }], at: this.at(target), label: this.label(target) }, target) : given, target);
      const at = this.at(target), label = this.label(target);
      stores.push(() => this.emit({ kind: "assignText", target: to.v.id, value: held, at, label }, target));
      return true;
    }
    const held = this.takenCopy(from, "(taken)", target);
    const value = this.valueOf(held, kind, target);
    if (!value) return false;
    const at = this.at(target);
    const label = this.label(target);
    stores.push(() => {
      if (to?.kind === "var") this.emit(kind === "number" ? { kind: "assign", target: to.v.id, value: value as NumExpr, at, label } : kind === "unit" ? { kind: "assignUnit", target: to.v.id, value: value as UnitExpr, at, label } : { kind: "assignBool", target: to.v.id, value: value as BoolExpr, at, label }, target);
      else if (to?.kind === "cell") this.emit({ kind: "store", array: to.a.id, index: to.index, value: value as NumExpr | BoolExpr, at, label }, target);
      else if (el) this.emit({ kind: "store", array: el.a.id, index: el.index, value: value as NumExpr | BoolExpr, at, label }, target);
    });
    return true;
  }

  /** `...tail`: what is left from place `start` on, in an array of its own. */
  private restOf(of: Binding | Binding[], start: number, name: string, el: TS.Node): Binding | null {
    const at = this.at(el);
    const label = this.label(el);
    if (!Array.isArray(of) && of.kind === "value") return { kind: "value", value: Array.isArray(of.value) ? (of.value as unknown[]).slice(start) : [] };
    if (!Array.isArray(of) && of.kind === "array") {
      const a = of.a;
      const left = a.length - start, fixed = isFixedSize(a);
      const tail = this.newArray(name, a.kind, !fixed || left < 1 ? 0 : left, this.sourceOf(el), { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) });
      if (fixed && left >= 1) {
        this.emit({ kind: "declareArray", array: tail.id, init: Array.from({ length: left }, (_, k): NumExpr => ({ kind: "element", array: a.id, index: num(start + k), at })), at, label }, el);
        return { kind: "array", a: tail };
      }
      tail.dynamic = true;
      this.emit({ kind: "declareArray", array: tail.id, init: [], at, label }, el);
      const i = this.newVar(`(index of ${a.name})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: i, init: num(start), at, label }, el);
      this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: a.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "push", array: tail.id, value: { kind: "element", array: a.id, index: varRef(i), at }, at, label }], at, label }, el);
      return { kind: "array", a: tail };
    }
    this.c.error(el, "...rest takes the tail of an array of numbers or booleans.");
    return null;
  }

  /* ── Methods that take a function ── */

  /** How deep the walk is inside a function given to such a method: nothing in there may sleep. */
  private inCallback = 0;
  /** How deep the walk is inside the condition of a loop, which is worked out again every turn: an array cannot be made there. */
  private inLoopCondition = 0;

  /** The array whose length is the list's. */
  private lengthArray(list: List): ArrayDecl {
    return list.kind === "array" ? list.a : list.kind === "units" ? list.ptr : [...list.fields.values()][0];
  }

  /** Every array of a list: one, an array a field, or a unit's three. */
  private arraysOf(list: List): ArrayDecl[] {
    return list.kind === "array" ? [list.a] : list.kind === "units" ? [list.ptr, list.epd, list.uid] : [...list.fields.values()];
  }

  /** A list, or what makes one: `xs`, `xs.filter(…)`, `xs.map(…).sort(…)`. Making one emits the statements that fill it, so ask once. */
  private listOf(expr: TS.Expression): Binding | undefined {
    const { ts } = this;
    const b = this.arrayOf(expr);
    if (b) return b;
    const e = this.unwrap(expr);
    if (this.isProgramLiteral(e)) { const a = this.declareArray(`(${e.getText(this.body.sf).replace(/\s+/g, " ")})`, e, this.c.checker.getTypeAtLocation(e), e); return a ? { kind: "array", a } : { kind: "array", a: this.newArray("(not made)", "number", 1, this.sourceOf(e)) }; }
    if (ts.isCallExpression(e) && this.isSplit(e)) {
      if (this.testOf(e) && !this.splitAhead(e, e)) this.c.error(e, "This array of a text's pieces is made on the side, and a loop's condition is worked out again every turn: make it in the loop's body (or before the loop) into a variable, and test that.");
      return this.splitTexts(e, "(split)", e) ?? undefined;
    }
    if (ts.isCallExpression(e) && this.makesList(e)) {
      // Refused, and said so: an array of nothing stands in, so the one mistake is the one message.
      return this.madeList(e, undefined, e) ?? { kind: "array", a: this.newArray("(not made)", "number", 1, this.sourceOf(e)) };
    }
    if (ts.isCallExpression(e) && this.copiesList(e)) return this.copiedList(e, undefined, e) ?? { kind: "array", a: this.newArray("(not made)", "number", 1, this.sourceOf(e)) };
    if (ts.isCallExpression(e) && !this.body.plan.index.has(e)) {
      const made = this.madeByCall(e);
      if (made && Structured.LIST_KINDS.has(made.kind)) return made;
    }
    return undefined;
  }

  /**
   * `[n, 2, 8]` written where a list is used, a value of the program among it, numbers or booleans: an array of the
   * program made there, as `const xs = [n, 2, 8]` would make one. (One known when the script is built is the script's.)
   */
  private isProgramLiteral(e: TS.Expression): e is TS.ArrayLiteralExpression {
    const { ts } = this;
    if (!ts.isArrayLiteralExpression(e) || e.elements.length === 0) return false;
    try { if (this.evaluate(e)) return false; } catch { return false; }
    const element = this.c.checker.getIndexTypeOfType(this.c.checker.getTypeAtLocation(e), ts.IndexKind.Number);
    const kind = element ? this.kindOf(element) : null;
    return kind === "number" || kind === "boolean";
  }

  /** Whether a list is made where it is used: written out (`isProgramLiteral`), or given by `map`, `filter`, `slice`, …. */
  private listMadeHere(expr: TS.Expression): boolean {
    const { ts } = this;
    const e = this.unwrap(expr);
    return this.isProgramLiteral(e) || (ts.isCallExpression(e) && (this.makesList(e) || this.copiesList(e)));
  }

  /** A list made where it is used (`listMadeHere`), made: what `arrayOf` is for a variable. */
  private listHere(expr: TS.Expression): Binding | undefined {
    return this.listMadeHere(expr) ? this.listOf(expr) : undefined;
  }

  /** The methods that give a copy: a new array with what another holds, or a Map's keys or values as one. */
  private static readonly COPIERS = new Set(["slice", "concat", "toSorted", "toReversed", "keys", "values"]);

  /** Whether a call gives a copy of a list of the program: `xs.slice(1)`, `xs.concat(ys)`, `xs.toSorted(f)`, `xs.toReversed()`, `m.keys()`, `m.values()`, `Array.from(…)` of any of those. */
  private copiesList(e: TS.CallExpression): boolean {
    const { ts } = this;
    if (this.body.plan.index.has(e) || !ts.isPropertyAccessExpression(e.expression)) return false;
    const method = e.expression.name.text;
    const receiver = this.unwrap(e.expression.expression);
    if (method === "from" && ts.isIdentifier(receiver) && receiver.text === "Array" && e.arguments.length === 1) { const b = this.peek(e.arguments[0]); return !!b; }
    if (!Structured.COPIERS.has(method)) return false;
    const b = this.peek(receiver);
    if (method === "keys" || method === "values") return b === "hash";
    return b === "array" || b === "units";
  }

  /** What kind of list an expression is, without making anything: for deciding what a call is before it is compiled. */
  private peek(expr: TS.Expression): Binding["kind"] | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    const b = this.bindingOf(e);
    if (b && b.kind !== "value") return b.kind === "inner" || b.kind === "row" ? "array" : b.kind === "innerUnits" ? "units" : b.kind;
    // A list the script has is an array a program may copy.
    let h: Hoisted | undefined;
    try { h = this.evaluate(e); } catch { return undefined; }
    if (h) return this.isPlainList(h.value) ? "array" : undefined;
    if (this.isProgramLiteral(e)) return "array";
    if (!ts.isCallExpression(e)) return undefined;
    if (this.copiesList(e)) {
      if (!ts.isPropertyAccessExpression(e.expression)) return "array";
      const of = this.bindingOf(e.expression.expression);
      if (of?.kind === "hash") return of.units && e.expression.name.text === "keys" ? "units" : "array";
      return this.peek(e.expression.expression) === "units" ? "units" : "array";
    }
    if (this.makesList(e)) return "array";
    return undefined;
  }

  private isPlainList(v: unknown): v is (number | boolean)[] {
    return Array.isArray(v) && v.length > 0 && v.length <= MAX_TABLE && (v.every((x) => typeof x === "number" && (Number.isInteger(x) || (Number.isFinite(x) && x >= FIXED_MIN && x <= FIXED_MAX))) || v.every((x) => typeof x === "boolean"));
  }

  /** A list the script has, as the array nothing writes that a program reads it through: once a list. */
  private scriptList(expr: TS.Expression): Extract<Binding, { kind: "array" }> | undefined {
    const list = this.evaluate(expr)?.value;
    if (!this.isPlainList(list)) return undefined;
    let a = this.tables.get(list);
    if (!a) {
      const booleans = typeof list[0] === "boolean";
      const cells = this.listCells(list.map((v) => (typeof v === "boolean" ? (v ? 1 : 0) : v)));
      const values = cells.values;
      a = this.newArray(expr.getText(this.body.sf).replace(/\s+/g, " "), booleans ? "boolean" : "number", values.length, this.at(expr), { shared: true, values, ...(cells.fixed ? { fixed: true } : {}), ...(values.some((v) => v > I32_MAX) ? { unsigned: true } : {}) });
      this.tables.set(list, a);
    }
    return { kind: "array", a };
  }

  /** The keys or the values of a Map or a Set over any number, as an array of their own: in the order they went in. */
  private hashList(h: Hash, what: "keys" | "values", name: string | undefined, where: TS.Node): Binding {
    if (h.units && !(what === "values" && h.values)) {
      // The units it is keyed by, as an array of units.
      const made = this.emptyLike({ kind: "units", name: h.name, ...h.units }, name ?? `(${h.name}.keys)`, where);
      this.hashLoop(h, where, (key) => { for (const [a, part] of this.unitArrays(made as Extract<Binding, { kind: "units" }>)) this.emit({ kind: "push", array: a.id, value: { kind: "unitPart", unit: unitRef(key), part, at: this.at(where) }, at: this.at(where), label: this.label(where) }, where); });
      return made;
    }
    const from = what === "values" && h.values ? h.values : h.keys;
    const a = this.newArray(name ?? `(${h.name}.${what})`, from.kind, 0, this.sourceOf(where), { ...(from.bits ? { bits: from.bits } : {}), ...(from.unsigned ? { unsigned: true } : {}) });
    a.dynamic = true;
    this.emit({ kind: "declareArray", array: a.id, init: [], at: this.at(where), label: this.label(where) }, where);
    this.hashLoop(h, where, (key, value) => { const v = what === "values" && value ? value : key; this.emit({ kind: "push", array: a.id, value: v.kind === "number" ? varRef(v) : boolRef(v), at: this.at(where), label: this.label(where) }, where); });
    return { kind: "array", a };
  }

  /** A new list that grows, of the kind `like` is, with nothing in it. */
  private emptyLike(like: Extract<Binding, { kind: "array" | "units" }>, name: string, where: TS.Node): Extract<Binding, { kind: "array" | "units" }> {
    const grow = (n: string, of: ArrayDecl) => { const a = this.newArray(n, of.kind, 0, this.sourceOf(where), { ...(of.bits ? { bits: of.bits } : {}), ...(of.unsigned ? { unsigned: true } : {}) }); a.dynamic = true; this.emit({ kind: "declareArray", array: a.id, init: [], at: this.at(where), label: this.label(where) }, where); return a; };
    return like.kind === "array" ? { kind: "array", a: grow(name, like.a) } : { kind: "units", name, ptr: grow(`${name} (ptr)`, like.ptr), epd: grow(`${name} (epd)`, like.epd), uid: grow(`${name} (uid)`, like.uid) };
  }

  /** The cells of `from` — all of them, or those from `start` up to `end` — pushed to `into`, every array of the list together. */
  private appendList(into: Extract<Binding, { kind: "array" | "units" }>, from: Extract<Binding, { kind: "array" | "units" }>, where: TS.Node, start?: NumExpr, end?: NumExpr) {
    const at = this.at(where);
    const label = this.label(where);
    const pairs = into.kind === "array" && from.kind === "array" ? [[into.a, from.a]] : into.kind === "units" && from.kind === "units" ? [[into.ptr, from.ptr], [into.epd, from.epd], [into.uid, from.uid]] : [];
    const i = this.newVar("(index)", "number", at, { temp: true });
    const stop = end ?? ({ kind: "length", array: pairs[0][1].id, at } as NumExpr);
    this.emit({ kind: "declare", decl: i, init: start ?? num(0), at, label }, where);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: stop, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }],
      body: pairs.map(([to, of]): Stmt => ({ kind: "push", array: to.id, value: { kind: "element", array: of.id, index: varRef(i), at }, at, label })), at, label }, where);
  }

  /**
   * Conditions of the game known when the script is built, joined by `&&` — `command(…) && bring(…)` — each as the
   * script made it. Null when the expression is anything else (a `!`, a comparison of a variable: the program's own).
   */
  private conditionsOf(e: TS.Expression): ConditionValue[] | null {
    const { ts } = this;
    const x = this.unwrap(e);
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const l = this.conditionsOf(x.left), r = this.conditionsOf(x.right);
      return l && r ? [...l, ...r] : null;
    }
    let h: Hoisted | undefined;
    try { h = this.evaluate(x); } catch { return null; }
    if (!h) return null;
    if (isCondition(h.value)) return [h.value];
    return Array.isArray(h.value) && h.value.length > 0 && h.value.every(isCondition) ? (h.value as ConditionValue[]) : null;
  }

  /**
   * `a ** n` and `Math.pow(a, n)`: the base multiplied into itself, `n` known when the script is built (the game has
   * no power of a variable — a loop of products says it). `a ** 0` is 1.
   */
  private power(baseE: TS.Expression, expE: TS.Expression, e: TS.Expression): NumExpr | null {
    const h = this.evaluate(expE);
    const n = h ? this.asInteger(h, expE) : null;
    if (n === null) { if (!h) this.c.error(expE, "The power is known when the script is built: a ** 2, Math.pow(a, 3). For one the game works out, multiply in a loop."); return null; }
    if (n < 0) { this.c.error(expE, "A negative power is a fraction below 1, which a whole number of the game has no room for."); return null; }
    const base = this.num(baseE);
    if (!base) return null;
    if (n === 0) return num(1);
    const at = this.at(e), label = this.label(e);
    const product = (): NumExpr => {
      const x = n > 1 ? this.temp(base, baseE) : base;
      let acc: NumExpr = x;
      for (let i = 1; i < n; i++) acc = { kind: "binary", op: "*", left: acc, right: x, at, label };
      return this.mark<NumExpr>(acc, e);
    };
    // (A base that calls is worked out where the power stands: after what is to its left, and only if the program gets there.)
    return n > 1 && mentions(base, "call") ? this.ownCall("(power)", "number", e, product, this.widthOf(this.c.checker.getTypeAtLocation(e))) : product();
  }

  /** A place a `slice` is given, as JavaScript reads it: below zero it counts from the end, and it stays inside 0 … length. */
  private sliceEnd(given: TS.Expression, length: NumExpr, where: TS.Node): NumExpr | null {
    const n = this.num(given);
    if (!n) return null;
    const at = this.at(where);
    const label = this.label(where);
    if (n.kind === "const" && n.value >= 0) return this.temp({ kind: "intrinsic", name: "min", args: [n, length], at, label }, where, true);
    const v = this.temp(n, where, true);
    const fromEnd: NumExpr = { kind: "intrinsic", name: "max", args: [{ kind: "binary", op: "+", left: length, right: v, at, label }, num(0)], at, label };
    return this.temp({ kind: "ternary", cond: { kind: "compare", op: "<", left: v, right: num(0), at, label }, whenTrue: fromEnd, whenFalse: { kind: "intrinsic", name: "min", args: [v, length], at, label }, at, label }, where, true);
  }

  /** The copy such a call gives, under `name` or a temporary's. Null with a diagnostic. */
  private copiedList(e: TS.CallExpression, name: string | undefined, where: TS.Node): Binding | null {
    const { ts } = this;
    if (!ts.isPropertyAccessExpression(e.expression)) return null;
    if (this.inLoopCondition > 0) { this.c.error(e, "This creates an array in a loop condition, which is evaluated again on every pass. Create it before the loop or inside the loop body."); return null; }
    const method = e.expression.name.text;
    const source = method === "from" ? e.arguments[0] : e.expression.expression;
    const held = this.bindingOf(source);
    if (held?.kind === "hash") return this.hashList(held, method === "values" ? "values" : "keys", name, where);
    // `Array.from(m.keys())`, `Array.from(xs.slice(1))`: what is inside makes the array already, under the name.
    const inner = this.unwrap(source);
    if (method === "from" && ts.isCallExpression(inner) && (this.copiesList(inner) || this.makesList(inner))) return this.copiesList(inner) ? this.copiedList(inner, name, where) : this.madeList(inner, name, where);
    const from = this.listOf(source) ?? this.scriptList(source);
    if (from?.kind !== "array" && from?.kind !== "units") { this.c.error(source, `${method}() copies an array of numbers, of booleans or of units here; for rows, filter(() => true) gives each its own.`); return null; }
    const given = name ?? `(${from.kind === "array" ? from.a.name : from.name}.${method})`;
    const length: NumExpr = { kind: "length", array: (from.kind === "array" ? from.a : from.ptr).id, at: this.at(e) };
    switch (method) {
      case "slice": {
        if (e.arguments.length > 2) { this.c.error(e, "slice() takes where to start and where to stop."); return null; }
        const start = e.arguments[0] ? this.sliceEnd(e.arguments[0], length, e) : num(0);
        const end = e.arguments[1] ? this.sliceEnd(e.arguments[1], length, e) : undefined;
        if (!start || end === null) return null;
        const made = this.emptyLike(from, given, where);
        this.appendList(made, from, e, start, end);
        return made;
      }
      case "concat": {
        const made = this.emptyLike(from, given, where);
        this.appendList(made, from, e);
        for (const arg of e.arguments) {
          const more = this.listOf(arg) ?? this.scriptList(arg);
          if (more?.kind === from.kind && (more.kind === "array" || more.kind === "units")) { this.appendList(made, more, arg); continue; }
          const written = this.unwrap(arg);
          if (made.kind === "array" && ts.isArrayLiteralExpression(written) && !written.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) {
            // `[n, 8]` written there: its items, worked out where they stand.
            for (const x of written.elements) { const v = made.a.kind === "number" ? this.num(x) : this.boolValue(x); if (!v) return null; this.emit({ kind: "push", array: made.a.id, value: v, at: this.at(x), label: this.label(x) }, x); }
            continue;
          }
          if (made.kind === "units") { const found = this.unitExpr(arg); if (!found) return null; const unit = this.unitTemp(found, arg); for (const [a, part] of this.unitArrays(made)) this.emit({ kind: "push", array: a.id, value: { kind: "unitPart", unit, part, at: this.at(arg) }, at: this.at(arg), label: this.label(arg) }, arg); continue; }
          const value = made.a.kind === "number" ? this.num(arg) : this.boolValue(arg);
          if (!value) return null;
          this.emit({ kind: "push", array: made.a.id, value, at: this.at(arg), label: this.label(arg) }, arg);
        }
        return made;
      }
      case "from": case "toReversed": case "toSorted": {
        const made = this.emptyLike(from, given, where);
        this.appendList(made, from, e);
        if (method === "toReversed" && !this.reverseList(e, made)) return null;
        if (method === "toSorted" && !this.sortList(e, made)) return null;
        return made;
      }
      default:
        return null;
    }
  }

  /** What a method that takes a function runs over: a list of the program, the units of the game, or a list the script has. */
  private overOf(expr: TS.Expression): Over | undefined {
    const b = this.listOf(expr);
    if (b?.kind === "array" || b?.kind === "records" || b?.kind === "units" || b?.kind === "grid" || b?.kind === "lists") return b;
    // A list the script has, handed in as a value (a component's prop, a parameter): unrolled.
    if (b?.kind === "value" && Array.isArray(b.value)) return { kind: "values", name: expr.getText(this.body.sf).replace(/\s+/g, " ").slice(0, 40), items: b.value as unknown[] };
    if (b) return undefined;
    const h = this.evaluate(expr);
    if (!h) {
      const asked = this.unitAsk(expr);
      // (Said already what was wrong with it: a query of nothing, so that the caller says no more.)
      if (asked === null) return { kind: "query", name: "", filter: {}, values: {} };
      return asked && isUnitQuery(asked.value) ? this.queryOver(asked.value, asked.parts) : undefined;
    }
    if (isUnitQuery(h.value)) return this.queryOver(h.value, {});
    if (Array.isArray(h.value)) return { kind: "values", name: expr.getText(this.body.sf).replace(/\s+/g, " ").slice(0, 40), items: h.value as unknown[] };
    return undefined;
  }

  private queryOver(v: UnitQueryValue, values: AskParts): Extract<Over, { kind: "query" }> {
    return { kind: "query", name: `${v.ident}(…)`, filter: { ...v.filter }, values };
  }

  /** The query of the game's units a call is, by its name in `UNIT_QUERIES`: whatever its arguments are. */
  private unitQueryName(expr: TS.Expression): string | null {
    const e = this.unwrap(expr);
    const name = this.ts.isCallExpression(e) ? libraryCallName(this.ts, this.c.checker, e) : null;
    return name !== null && Object.hasOwn(UNIT_QUERIES, name) ? name : null;
  }

  /**
   * A query of the game's units with values of the program among its parts: the query as it is with a stand-in for each,
   * so that everything known is checked as it always is, and the parts themselves. Null, with a diagnostic, when a part
   * that must be known is not; undefined when this is no such query.
   */
  private unitAsk(expr: TS.Expression): { value: UnitQueryValue | UnitPickValue; parts: AskParts } | null | undefined {
    const { ts } = this;
    const name = this.unitQueryName(expr);
    if (name === null) return undefined;
    const e = this.unwrap(expr) as TS.CallExpression;
    const fn = this.evaluate(e.expression)?.value;
    if (typeof fn !== "function") return undefined;
    const parts: AskParts = {};
    /** A part's value when it is known, or its stand-in, the part kept. */
    const part = (key: keyof AskParts, x: TS.Expression): unknown => {
      const h = this.evaluate(x);
      if (h && !isGameValue(h.value)) return h.value;
      parts[key] = x;
      return ASK_STAND_IN[key];
    };
    const known = (x: TS.Expression, what: string): { value: unknown } | null => {
      const h = this.evaluate(x);
      if (h && !isGameValue(h.value)) return h;
      this.notConstant(x, what);
      return null;
    };
    const args: unknown[] = [];
    for (const [i, a] of e.arguments.entries()) {
      const is = UNIT_QUERIES[name].args[i] ?? "known";
      if (ts.isSpreadElement(a)) { this.notConstant(a.expression, `${name}()'s arguments`); return null; }
      if (is === "known") { const h = known(a, `${name}()'s ${name === "nearest" ? "unit type" : name === "underMouse" ? "player" : "arguments"}`); if (!h) return null; args.push(h.value); continue; }
      if (is !== "filter") { args.push(part(is, a)); continue; }
      const h = this.evaluate(a);
      if (h) { args.push(h.value); continue; }
      const inner = this.unitAsk(a);
      if (inner === null) return null;
      if (inner) { Object.assign(parts, inner.parts); args.push(inner.value); continue; }
      const given = this.unwrap(a);
      if (!ts.isObjectLiteralExpression(given)) { this.notConstant(a, "A unit filter kept in a variable"); return null; }
      const filter: Record<string, unknown> = {};
      for (const p of given.properties) {
        const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
        const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : null;
        if (key === null || !value) { this.c.error(p, "A unit filter with a value of the program in it is written out, part by part: { type: units.TerranMarine, owner: p }."); return null; }
        if (key === "owner" || key === "at") { filter[key] = part(key, value); continue; }
        const h = known(value, key === "type" ? "A unit filter's type" : `A unit filter's ${key}`);
        if (!h) return null;
        filter[key] = h.value;
      }
      args.push(filter);
    }
    let value: unknown;
    try { value = (fn as (...a: unknown[]) => unknown)(...args); } catch (err) { throw new ValueError(e, err instanceof Error ? err.message : String(err)); }
    return isUnitQuery(value) || isUnitPick(value) ? { value, parts } : undefined;
  }

  /** What a loop or a pick asks by, the program's values among its parts worked out here. Null, with a diagnostic, when one is no number. */
  private askOf(filter: KnownFilter, parts: AskParts, near?: number): UnitAsk | null {
    const out: UnitAsk = { filter: { ...filter }, ...(near !== undefined ? { near } : {}) };
    for (const [key, x] of Object.entries(parts) as [keyof AskParts, TS.Expression][]) {
      const v = this.num(x);
      if (!v) return null;
      this.placing(v);
      if (key === "near") { out.near = v; continue; }
      // (The filter's parts stand in the order they are written, which is the order they are worked out in.)
      delete out.filter[key];
      out.filter[key === "at" ? "place" : key] = v;
    }
    return out;
  }

  private overName(over: Over): string {
    return over.kind === "array" ? over.a.name : over.name;
  }

  /** Whether a call is of a method that gives a list — `map`, `filter`, or `sort` / `reverse`, which give their own — on something such a method runs over. */
  private makesList(e: TS.CallExpression): boolean {
    const { ts } = this;
    if (!ts.isPropertyAccessExpression(e.expression) || !LIST_MAKERS.has(e.expression.name.text) || this.body.plan.index.has(e)) return false;
    const receiver = this.unwrap(e.expression.expression);
    if (this.bindingOf(receiver)) { const b = this.bindingOf(receiver)!; return b.kind === "array" || b.kind === "records" || b.kind === "units" || b.kind === "grid" || b.kind === "row" || b.kind === "lists" || b.kind === "inner"; }
    if (ts.isCallExpression(receiver) && (this.makesList(receiver) || this.copiesList(receiver))) return true;
    if (this.isProgramLiteral(receiver)) return true;
    const h = this.evaluate(receiver);
    if (!h) { const query = this.unitQueryName(receiver); return query !== null && !UNIT_QUERIES[query].pick; }
    return !!h && (isUnitQuery(h.value) || Array.isArray(h.value));
  }

  /** The function a method is given: written there, or the name of one declared in the body. */
  private functionOf(arg: TS.Expression | undefined, method: string, e: TS.Node, waits = false): { parameters: readonly TS.ParameterDeclaration[]; body: TS.Block | TS.Expression; closure: Scope | null; name?: string; target?: Body } | null {
    const { ts } = this;
    if (!arg) { this.c.error(e, `${method}() takes a function: xs.${method}((x) => …).`); return null; }
    const fn = this.unwrap(arg);
    if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
      if (fn.asteriskToken) { this.c.error(fn, "Generators are not supported in a program yet."); return null; }
      if (!waits && fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) { this.c.error(fn, `An async function given to ${method}(): the method is one loop within the frame, and nothing waits for what the function gives. A for…of over the same list can await between its turns.`); return null; }
      return { parameters: fn.parameters, body: fn.body, closure: this.scope };
    }
    if (ts.isIdentifier(fn)) {
      const decl = this.gameDeclaration(fn);
      if (decl && ts.isFunctionDeclaration(decl) && decl.body) return { parameters: decl.parameters, body: decl.body, closure: this.body === this.c.body ? this.topScope : null, name: decl.name?.text };
    }
    // `xs.forEach(f)` with a const or a parameter that is a function (B3).
    const known = this.fnValueOf(fn);
    if (known && !known.decl.asteriskToken) return { parameters: known.parameters, body: known.body, closure: known.closure, name: this.functionName(known), target: known.target as Body | undefined };
    this.c.error(arg, `A function is not a value when the map is played: write it where it is used — xs.${method}((x) => …) — or name one declared with function in the program.`);
    return null;
  }

  /**
   * The function given to a method, inlined with its parameters bound to what the method hands it — the item of the turn,
   * its place, the list. A variable it uses from outside is the program's own cell, so nothing is captured and nothing
   * is made when the map is played. `kind` is what it has to give back; "any" takes what it says it returns.
   */
  private callback(arg: TS.Expression | undefined, method: string, bound: Binding[], kind: Kind | "void" | "any", e: TS.CallExpression, waits = false): Call | undefined {
    const { ts } = this;
    // `waits`: an async arrow called where it is written, whose body is the program's own and may wait.
    const fn = this.functionOf(arg, method, e, waits);
    if (!fn) return undefined;
    if (kind === "any") {
      const signature = this.c.checker.getSignaturesOfType(this.c.checker.getTypeAtLocation(arg!), ts.SignatureKind.Call)[0];
      kind = (signature && this.kindOf(this.c.checker.getReturnTypeOfSignature(signature))) ?? "void";
    }
    const at = this.at(arg!);
    const label = this.label(e);
    const out: Call = { name: fn.name ?? `${method}'s function`, at, label, params: [], body: [] };
    if (kind !== "void") out.result = { decl: this.newVar(`(${method}'s function result)`, kind, at, { temp: true }), kind };
    this.mark(out, arg!);
    const scope = new Scope(waits && this.captured ? this.captured.closure : fn.closure);
    let ok = true;
    if (waits && this.captured) {
      out.params.push(...this.captured.params);
      this.captured = null;
    }
    // `waves.forEach(({ count, delay }) => …)`: taken apart when the function starts, inside its body, where a turn's copies belong.
    const patterns: (() => void)[] = [];
    fn.parameters.forEach((p, i) => {
      if (p.dotDotDotToken) { this.c.error(p, "An array method's callback receives the item, its index and the array. A rest parameter is not supported here."); ok = false; return; }
      if (!ts.isIdentifier(p.name)) {
        const from = bound[i];
        if (!from) { this.c.error(p, `${method}() hands its function ${bound.length} value${bound.length === 1 ? "" : "s"}; there is nothing here to take apart.`); ok = false; return; }
        const pattern = p.name;
        patterns.push(() => { this.bindPattern(pattern, p, from, scope); });
        return;
      }
      const b = bound[i];
      if (!b) {
        const h = p.initializer ? this.evaluate(p.initializer) : undefined;
        if (h) { scope.bind(p, { kind: "value", value: h.value }); return; }
        this.c.error(p, `${method}() hands its function ${bound.length} value${bound.length === 1 ? "" : "s"}; ${p.name.text} would be undefined.`);
        ok = false;
        return;
      }
      // By value, as TypeScript has it: a parameter the function assigns is a variable of its own that starts from what it was handed.
      if (b.kind === "var" && this.assigns(fn.body, p)) {
        const copy = this.newVar(p.name.text, b.v.kind, this.sourceOf(p.name), { ...(b.v.bits ? { bits: b.v.bits } : {}), ...(b.v.unsigned ? { unsigned: true } : {}) });
        out.params.push({ decl: copy, init: refOf(b.v), label });
        scope.bind(p, { kind: "var", v: copy });
        return;
      }
      if (b.kind === "value" && this.assigns(fn.body, p)) { this.c.error(p, `${p.name.text} is fixed when the script is built, so it is not a variable. To change it, copy it into a let inside the function.`); ok = false; return; }
      scope.bind(p, b);
    });
    if (!ok) return undefined;
    if (!waits) this.inCallback++;
    try { out.body = this.walkFunction(fn.body, kind, fn.target ?? this.body, scope, () => patterns.forEach((take) => take())); } finally { if (!waits) this.inCallback--; }
    return out;
  }

  /** The function's answer as a condition: what it returns, a number being true when it is not 0. */
  private predicate(arg: TS.Expression | undefined, method: string, bound: Binding[], e: TS.CallExpression): BoolExpr | null {
    const call = this.callback(arg, method, bound, "any", e);
    if (!call) return null;
    if (call.result?.kind === "boolean") return this.mark<BoolExpr>({ kind: "call", call }, e);
    if (call.result?.kind === "number") return this.mark<BoolExpr>({ kind: "test", expr: this.mark<NumExpr>({ kind: "call", call }, e), at: this.at(e), label: this.label(e) }, e);
    this.c.error(arg ?? e, `${method}()'s function answers true or false.`);
    return null;
  }

  /** `xs.find(…) ?? 0`: what was found, or the value to the right when nothing was. Undefined when the expression is not that. */
  private findOr(e: TS.BinaryExpression, as: "number" | "boolean"): NumExpr | BoolExpr | null | undefined {
    const { ts } = this;
    const left = this.unwrap(e.left);
    if (!ts.isCallExpression(left) || !ts.isPropertyAccessExpression(left.expression) || (left.expression.name.text !== "find" && left.expression.name.text !== "findLast")) return undefined;
    const over = this.overOf(left.expression.expression);
    return over ? (this.searchCall(left, over, left.expression.name.text, as, e.right) as NumExpr | BoolExpr | null) : undefined;
  }

  /** A number where it is kept, read. */
  private placeRead(p: Place, at: TS.Node): NumExpr {
    return "v" in p ? varRef(p.v) : { kind: "element", array: p.a.id, index: p.index, at: this.at(at) };
  }

  /** A unit kept as three numbers, as the unit it is. */
  private unitAtPlaces(b: Extract<Binding, { kind: "unitAt" }>, at: TS.Node): UnitExpr {
    return this.mark<UnitExpr>({ kind: "unitAt", ptr: this.placeRead(b.ptr, at), epd: this.placeRead(b.epd, at), uid: this.placeRead(b.uid, at), at: this.at(at) }, at);
  }

  /** `squads[i].leader = u`: the unit's three numbers, each stored where it is kept. */
  private storeUnitAt(b: Extract<Binding, { kind: "unitAt" }>, value: UnitExpr, e: TS.Node) {
    const unit = this.unitTemp(value, e);
    const at = this.at(e);
    const label = this.label(e);
    for (const part of UNIT_PARTS) {
      const p = b[part];
      const v: NumExpr = { kind: "unitPart", unit, part, at };
      if ("v" in p) this.emit({ kind: "assign", target: p.v.id, value: v, at, label }, e);
      else this.emit({ kind: "store", array: p.a.id, index: p.index, value: v, at, label }, e);
    }
  }

  /** What a binding is as a value of `kind`, where a method stores or returns the item or its place. */
  private valueOf(b: Binding, kind: Kind, at: TS.Node): NumExpr | BoolExpr | UnitExpr | null {
    if (b.kind === "var" && b.v.kind === kind) return kind === "number" ? varRef(b.v) : kind === "unit" ? unitRef(b.v) : boolRef(b.v);
    if (b.kind === "cell" && b.a.kind === kind) return { kind: "element", array: b.a.id, index: b.index, at: this.at(at) };
    if (b.kind === "unitAt" && kind === "unit") return this.unitAtPlaces(b, at);
    // (A function handed over, `constructor(public done: () => void)`, kept in a row: its number.)
    if (b.kind === "fn" && kind === "number") return this.functionId(b.fn, at);
    if (b.kind === "value") {
      if (kind === "boolean" && typeof b.value === "boolean") return { kind: "const", value: b.value };
      if (kind === "number") return this.constOf({ value: b.value }, at);
    }
    this.c.error(at, `Expected a ${kind} here.`);
    return null;
  }

  /**
   * The loop a method is: `turn` is called with the item and its place where the loop's body goes. A list of the
   * program is a loop the game runs, the item what `for…of` would have; the units of the game are the loop over units,
   * which come in no order and so have no place; a list the script has is unrolled, `turn` called once an item.
   */
  private loopOver(over: Over, e: TS.CallExpression, turn: (item: Binding, index: Binding | undefined) => void, reverse = false) {
    const { ts } = this;
    const given = e.arguments[0] && this.unwrap(e.arguments[0]);
    const first = given && (ts.isArrowFunction(given) || ts.isFunctionExpression(given)) ? given.parameters[0] : undefined;
    this.loopOf(over, e, first && ts.isIdentifier(first.name) ? first.name.text : `(item of ${this.overName(over)})`, turn, reverse);
  }

  /** The loop itself, for whatever statement wants one: a method's call, or a `for…of` whose variable is a pattern. */
  private loopOf(over: Over, e: TS.Node, itemName: string, turn: (item: Binding, index: Binding | undefined) => void, reverse = false) {
    const at = this.at(e);
    const label = this.label(e);
    if (over.kind === "values") {
      const items = over.items.map((value, i) => [value, i] as const);
      for (const [value, i] of reverse ? items.reverse() : items) turn({ kind: "value", value }, { kind: "value", value: i });
      return;
    }
    if (over.kind === "query") {
      const ask = this.askOf(over.filter, over.values);
      if (!ask) return;
      const v = this.newVar(itemName, "unit", at, { temp: true });
      const body = this.collect(() => turn({ kind: "var", v }, undefined));
      this.emit({ kind: "unitLoop", decl: v, filter: ask.filter, body, at, label }, e);
      return;
    }
    if (over.kind === "lists") {
      // The rows of an array of arrays that grow, each reached through its handle. As many as there are when the loop starts.
      const y = this.newVar(`(row of ${over.name})`, "number", at, { temp: true });
      const rows = this.temp({ kind: "length", array: over.ptr.id, at }, e, true);
      const body = this.collect(() => turn({ kind: "array", a: this.innerOf(over, varRef(y), e) }, { kind: "var", v: y }));
      const by = (op: "+" | "-"): Stmt => ({ kind: "assign", target: y.id, value: { kind: "binary", op, left: varRef(y), right: num(1), at, label }, at, label });
      this.emit({ kind: "declare", decl: y, init: reverse ? { kind: "binary", op: "-", left: rows, right: num(1), at, label } : num(0), at, label }, e);
      this.emit({ kind: "for", cond: reverse ? { kind: "compare", op: ">=", left: varRef(y), right: num(0), at, label } : { kind: "compare", op: "<", left: varRef(y), right: rows, at, label }, update: [by(reverse ? "-" : "+")], body, at, label }, e);
      return;
    }
    if (over.kind === "grid") {
      // The rows of an array of arrays, each a window on the flat array (or, of a deeper one, the grid inside).
      const y = this.newVar(`(row of ${over.name})`, "number", at, { temp: true });
      const rows = this.temp(this.rowsOf(over, e), e);
      const body = this.collect(() => { const part = this.partAt(over, varRef(y), e); turn(part.kind === "row" ? { kind: "array", a: this.windowOf(part, e) } : part, { kind: "var", v: y }); });
      const by = (op: "+" | "-"): Stmt => ({ kind: "assign", target: y.id, value: { kind: "binary", op, left: varRef(y), right: num(1), at, label }, at, label });
      this.emit({ kind: "declare", decl: y, init: reverse ? { kind: "binary", op: "-", left: rows, right: num(1), at, label } : num(0), at, label }, e);
      this.emit({ kind: "for", cond: reverse ? { kind: "compare", op: ">=", left: varRef(y), right: num(0), at, label } : { kind: "compare", op: "<", left: varRef(y), right: rows, at, label }, update: [by(reverse ? "-" : "+")], body, at, label }, e);
      return;
    }
    const i = this.newVar(`(index of ${this.overName(over)})`, "number", at, { temp: true });
    const length: NumExpr = { kind: "length", array: this.lengthArray(over).id, at };
    const body = this.collect(() => {
      let item: Binding;
      if (over.kind === "records") item = this.rowOf(over, varRef(i));
      else {
        const v = over.kind === "units" ? this.newVar(itemName, "unit", at, { temp: true }) : this.newVar(itemName, over.a.kind, at, { temp: true, ...(over.a.bits ? { bits: over.a.bits } : {}), ...(over.a.unsigned ? { unsigned: true } : {}) });
        this.emit({ kind: "declare", decl: v, init: over.kind === "units" ? this.unitAtIndex(over, varRef(i), e) : { kind: "element", array: over.a.id, index: varRef(i), at }, at, label }, e);
        item = { kind: "var", v };
      }
      turn(item, { kind: "var", v: i });
    });
    const step = (by: "+" | "-"): Stmt => ({ kind: "assign", target: i.id, value: { kind: "binary", op: by, left: varRef(i), right: num(1), at, label }, at, label });
    if (reverse) {
      this.emit({ kind: "declare", decl: i, init: { kind: "binary", op: "-", left: length, right: num(1), at, label }, at, label }, e);
      this.emit({ kind: "for", cond: { kind: "compare", op: ">=", left: varRef(i), right: num(0), at, label }, update: [step("-")], body, at, label }, e);
      return;
    }
    // JavaScript takes the length once, before the first turn: what the function pushes is not visited.
    let end: NumExpr = length;
    if (this.arraysOf(over).some((a) => a.dynamic)) {
      const n = this.newVar(`(length of ${this.overName(over)})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: n, init: length, at, label }, e);
      end = varRef(n);
    }
    this.emit({ kind: "declare", decl: i, init: num(0), at, label }, e);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: end, at, label }, update: [step("+")], body, at, label }, e);
  }

  /** What `turn` is handed, as the arguments of the function: the item, its place where there is one, the list where it is the program's. */
  private handed(over: Over, item: Binding, index: Binding | undefined): Binding[] {
    return [item, ...(index ? [index, ...(over.kind === "values" || over.kind === "query" ? [] : [over as Binding])] : [])];
  }

  /**
   * A method that takes a function and gives a value — `some`, `every`, `findIndex`, `find`, `reduce` — as a function of
   * the compiler's own, as `includes` is: the loop inside it, `return` leaving it. Everything is inside the call, so it
   * is worked out again wherever the expression is, a loop's condition included. `otherwise` is what `find` gives when
   * nothing is found (`xs.find(…) ?? 0`).
   */
  private searchCall(e: TS.CallExpression, over: Over, method: string, as: Kind, otherwise?: TS.Expression, found?: VarDecl): NumExpr | BoolExpr | UnitExpr | null {
    const at = this.at(e);
    const label = this.label(e);
    const name = `${this.overName(over)}.${method}`;
    const wrong = (what: string) => { this.c.error(e, what); return null; };
    const fn = e.arguments[0];
    let ok = true;
    const ret = (value: NumExpr | BoolExpr | UnitExpr | null): Stmt[] => { if (!value) { ok = false; return []; } return [{ kind: "return", value, at, label } as Stmt]; };
    let kind: Kind;
    let body: Stmt[];
    switch (method) {
      case "some": case "every": {
        if (as !== "boolean") return wrong(`${name}(…) is true or false.`);
        kind = "boolean";
        const some = method === "some";
        body = this.collect(() => {
          this.loopOver(over, e, (item, index) => {
            const p = this.predicate(fn, method, this.handed(over, item, index), e);
            if (!p) { ok = false; return; }
            this.emit({ kind: "if", cond: some ? p : { kind: "not", expr: p }, then: ret(some ? TRUE : FALSE), at, label }, e);
          });
          this.out.push(...ret(some ? FALSE : TRUE));
        });
        break;
      }
      case "findIndex": case "findLastIndex": {
        if (as !== "number") return wrong(`${name}(…) is a number: the place of what was found, or -1.`);
        if (over.kind === "query") return wrong("The units of the game come in no order, so none has a place; find() gives the unit.");
        kind = "number";
        body = this.collect(() => {
          this.loopOver(over, e, (item, index) => {
            const p = this.predicate(fn, method, this.handed(over, item, index), e);
            if (!p) { ok = false; return; }
            this.emit({ kind: "if", cond: p, then: ret(this.valueOf(index!, "number", e)), at, label }, e);
          }, method === "findLastIndex");
          this.out.push(...ret(num(-1)));
        });
        break;
      }
      case "find": case "findLast": {
        if (over.kind === "grid" || over.kind === "lists") return wrong(`${name}(…) would be a row or undefined, and there is no undefined when the map is played: take its place with ${method === "find" ? "findIndex" : "findLastIndex"}(…), which is -1 when nothing is found, and read ${over.name}[i].`);
        if (over.kind === "records") return wrong(`${name}(…) would be a record or undefined, and there is no undefined when the map is played: take its place with ${method === "find" ? "findIndex" : "findLastIndex"}(…), which is -1 when nothing is found, and read ${this.overName(over)}[i].`);
        if (over.kind === "query" && method === "findLast") return wrong("The units of the game come in no order: find() gives one that matches.");
        const holds: Kind = over.kind === "units" || over.kind === "query" ? "unit" : over.kind === "array" ? over.a.kind : as;
        if (as !== holds) return wrong(`${name}(…) gives what ${this.overName(over)} holds: a ${holds}.`);
        // A unit that was not found is no unit, as first() gives; a number has nothing of the kind.
        let none: NumExpr | BoolExpr | UnitExpr | null = holds === "unit" ? NO_UNIT : null;
        // (An instance kept by reference that was not found is null, which is 0.)
        if (holds === "number" && this.refClasses(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(e)))) none = num(0);
        else if (holds !== "unit" && found) none = holds === "number" ? num(0) : FALSE;
        else if (holds !== "unit") {
          if (!otherwise) return wrong(`${name}(…) is undefined when nothing is found, and there is no undefined when the map is played: say what it is then — ${name}(…) ?? 0 — or take the place with ${method === "find" ? "findIndex" : "findLastIndex"}(…), which is -1.`);
          none = holds === "number" ? this.num(otherwise) : this.boolValue(otherwise);
          if (!none) return null;
        }
        kind = holds;
        body = this.collect(() => {
          this.loopOver(over, e, (item, index) => {
            const p = this.predicate(fn, method, this.handed(over, item, index), e);
            if (!p) { ok = false; return; }
            // Kept as a number or nothing (B9): whether one was found, beside it.
            this.emit({ kind: "if", cond: p, then: [...(found ? [{ kind: "assignBool", target: found.id, value: TRUE, at, label } as Stmt] : []), ...ret(this.valueOf(item, holds, e))], at, label }, e);
          }, method === "findLast");
          if (found) this.out.push({ kind: "assignBool", target: found.id, value: FALSE, at, label });
          this.out.push(...ret(none));
        });
        break;
      }
      case "reduce": {
        if (as === "unit") return wrong(`${name}(…) adds up to a number or a boolean.`);
        if (e.arguments.length < 2) return wrong(`${name}() wants what it starts from — ${this.overName(over)}.reduce((sum, x) => sum + x, 0): without it JavaScript throws on an empty array.`);
        kind = as;
        const start = as === "number" ? this.num(e.arguments[1]) : this.boolValue(e.arguments[1]);
        if (!start) return null;
        const acc = this.newVar(`(${name} so far)`, as, at, { temp: true, ...(as === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(e)) : {}) });
        body = this.collect(() => {
          this.emit({ kind: "declare", decl: acc, init: start, at, label }, e);
          this.loopOver(over, e, (item, index) => {
            const call = this.callback(fn, method, [{ kind: "var", v: acc }, ...this.handed(over, item, index)], as, e);
            if (!call) { ok = false; return; }
            if (as === "number") this.emit({ kind: "assign", target: acc.id, value: this.mark<NumExpr>({ kind: "call", call }, e), at, label }, e);
            else this.emit({ kind: "assignBool", target: acc.id, value: this.mark<BoolExpr>({ kind: "call", call }, e), at, label }, e);
          });
          this.out.push(...ret(as === "number" ? varRef(acc) : boolRef(acc)));
        });
        break;
      }
      default:
        return wrong(`${method}() is not a method of ${this.overName(over)} that gives a value.`);
    }
    if (!ok) return null;
    const result = this.newVar(`(${name} result)`, kind, at, { temp: true, ...(kind === "number" && over.kind === "array" && method !== "reduce" && !method.endsWith("Index") ? { ...(over.a.bits ? { bits: over.a.bits } : {}), ...(over.a.unsigned ? { unsigned: true } : {}) } : {}) });
    const call: Call = { name, at, label, params: [], result: { decl: result, kind }, body };
    return this.mark<NumExpr | BoolExpr | UnitExpr>({ kind: "call", call }, e);
  }

  /** `xs.forEach((x) => …)`: the loop, the function its body. */
  private forEachCall(e: TS.CallExpression, over: Over) {
    if (e.arguments.length > 1) { this.c.error(e.arguments[1], "forEach() takes the function alone; there is no this in a program."); return; }
    this.loopOver(over, e, (item, index) => {
      const call = this.callback(e.arguments[0], "forEach", this.handed(over, item, index), "void", e);
      if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e);
    });
  }

  /**
   * `xs.map(…)`, `xs.filter(…)`: a new list, named by the declaration it is for or a temporary's. `map` has the length of
   * what it runs over — fixed when that is, else one that grows; `filter` always grows. `sort` and `reverse` give the list
   * they were called on, changed in place, as they do in JavaScript. Null with a diagnostic.
   */
  private madeList(e: TS.CallExpression, name: string | undefined, where: TS.Node): Binding | null {
    const { ts } = this;
    if (!ts.isPropertyAccessExpression(e.expression)) return null;
    const method = e.expression.name.text;
    const at = this.at(e);
    const label = this.label(e);
    const over = this.overOf(e.expression.expression);
    if (!over) { this.notConstant(e.expression.expression, `What ${method}() runs over`); return null; }
    if (method === "sort" || method === "reverse") {
      if (over.kind === "grid" || over.kind === "lists") return (method === "sort" ? this.sortList(e, over) : this.reverseList(e, over)) ? over : null;
      if (over.kind === "values" || over.kind === "query") { this.c.error(e, over.kind === "query" ? "Units from the game have no fixed order, so they cannot be sorted or reordered directly. Copy them into an array first: unitsOf(…).filter(() => true)." : `${over.name} is a list the script has; ${method}() changes a list in place, which takes an array of the program.`); return null; }
      if (this.arraysOf(over).some((a) => a.values)) { this.c.error(e, `${this.overName(over)} was computed when the script was built and is only read in a program.`); return null; }
      if (over.kind === "array" && this.onlyRead(over.a, e)) return null;
      return (method === "sort" ? this.sortList(e, over) : this.reverseList(e, over)) ? over : null;
    }
    if (this.inLoopCondition > 0) { this.c.error(e, `${method}() creates an array in a loop condition, which is evaluated again on every pass. Create it before the loop or inside the loop body.`); return null; }
    if (e.arguments.length > 1) { this.c.error(e.arguments[1], `${method}() takes the function alone; there is no this in a program.`); return null; }
    const given = name ?? `(${this.overName(over)}.${method})`;
    const source = this.sourceOf(where);
    let ok = true;
    if (method === "map") {
      const signature = e.arguments[0] ? this.c.checker.getSignaturesOfType(this.c.checker.getTypeAtLocation(e.arguments[0]), ts.SignatureKind.Call)[0] : undefined;
      const returns = signature ? this.c.checker.getReturnTypeOfSignature(signature) : undefined;
      const kind = returns ? this.kindOf(returns) : null;
      if (kind !== "number" && kind !== "boolean") { this.c.error(e, `map() makes an array of numbers or of booleans here${returns ? `; this one would hold ${this.c.checker.typeToString(returns)}` : ""}. For units or records, push to an array in a for…of.`); return null; }
      const fixed = over.kind === "values" ? over.items.length : over.kind === "grid" ? over.dims[0] || null : over.kind === "lists" ? (over.ptr.dynamic ? null : over.ptr.length) : over.kind === "query" || !this.arraysOf(over).every(isFixedSize) ? null : this.lengthArray(over).length;
      if (fixed !== null && (fixed < 1 || fixed > MAX_ARRAY)) { this.c.error(e, `An array of a program has 1 to ${MAX_ARRAY} cells (this would have ${fixed}).`); return null; }
      const a = this.newArray(given, kind, fixed ?? 0, source, kind === "number" && returns ? this.widthOf(returns) : {});
      if (fixed === null) a.dynamic = true;
      this.emit({ kind: "declareArray", array: a.id, ...(fixed === null ? { init: [] } : { fill: kind === "number" ? num(0) : FALSE }), at, label }, e);
      this.loopOver(over, e, (item, index) => {
        const call = this.callback(e.arguments[0], "map", this.handed(over, item, index), kind, e);
        if (!call) { ok = false; return; }
        const value = this.mark<NumExpr | BoolExpr>({ kind: "call", call }, e);
        if (fixed === null) this.emit({ kind: "push", array: a.id, value, at, label }, e);
        else this.emit({ kind: "store", array: a.id, index: this.valueOf(index!, "number", e) as NumExpr, value, at, label }, e);
      });
      return ok ? { kind: "array", a } : null;
    }
    // filter: what it runs over, fewer of them.
    const grow = (n: string, from: { kind: "number" | "boolean"; bits?: 8 | 16; unsigned?: boolean }) => {
      const a = this.newArray(n, from.kind, 0, source, { ...(from.bits ? { bits: from.bits } : {}), ...(from.unsigned ? { unsigned: true } : {}) });
      a.dynamic = true;
      this.emit({ kind: "declareArray", array: a.id, init: [], at, label }, e);
      return a;
    };
    let made: List;
    if (over.kind === "grid" || over.kind === "lists") return this.filterRows(e, over, given, where);
    if (over.kind === "units" || over.kind === "query") made = { kind: "units", name: given, ptr: grow(`${given} (ptr)`, { kind: "number", unsigned: true }), epd: grow(`${given} (epd)`, { kind: "number", unsigned: true }), uid: grow(`${given} (uid)`, { kind: "number", unsigned: true }) };
    else if (over.kind === "records") {
      // The columns first, so that — made again, in a loop — the rows it had give the blocks of their arrays back before it starts over.
      const columns = new Map([...over.fields].map(([field, a]) => { const c = this.newArray(`${given}.${field.replace(/ /g, ".")}`, a.kind, 0, source, { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) }); c.dynamic = true; return [field, c] as const; }));
      made = { kind: "records", name: given, fields: columns, ...(over.cls ? { cls: over.cls } : {}), ...(over.shape ? { shape: over.shape } : {}) };
      this.releaseFrom(made, num(0), e);
      for (const c of columns.values()) this.emit({ kind: "declareArray", array: c.id, init: [], at, label }, e);
    }
    else if (over.kind === "array") made = { kind: "array", a: grow(given, over.a) };
    else {
      const kinds = new Set(over.items.map((v) => typeof v));
      if (kinds.size !== 1 || !(kinds.has("number") || kinds.has("boolean"))) { this.c.error(e, `filter() of a list the script has makes an array of numbers or of booleans; ${over.name} holds something else. A for…of over it runs the same turns.`); return null; }
      made = { kind: "array", a: grow(given, { kind: kinds.has("number") ? "number" : "boolean" }) };
    }
    this.loopOver(over, e, (item, index) => {
      const p = this.predicate(e.arguments[0], "filter", this.handed(over, item, index), e);
      if (!p) { ok = false; return; }
      const keep = this.collect(() => {
        if (made.kind === "units") {
          const unit = this.valueOf(item, "unit", e) as UnitExpr | null;
          if (!unit) { ok = false; return; }
          for (const [a, part] of this.unitArrays(made)) this.emit({ kind: "push", array: a.id, value: { kind: "unitPart", unit, part, at }, at, label }, e);
        } else if (made.kind === "records" && over.kind === "records" && index?.kind === "var") {
          const owned = this.ownedLists(made);
          const place = this.owns(made) ? this.newVar(`(row of ${made.name})`, "number", at, { temp: true }) : undefined;
          if (place) this.emit({ kind: "declare", decl: place, init: { kind: "length", array: [...made.fields.values()][0].id, at }, at, label }, e);
          for (const [field, a] of made.fields) this.emit({ kind: "push", array: a.id, value: { kind: "element", array: over.fields.get(field)!.id, index: varRef(index.v), at }, at, label }, e);
          // A row owns the arrays it holds, so the new row gets arrays of its own with the same cells: its handles start over, and are filled.
          const theirs = this.ownedLists(over);
          owned.forEach((l, k) => {
            for (const a of this.handlesOf(l)) this.emit({ kind: "store", array: a.id, index: varRef(place!), value: num(0), at, label }, e);
            this.copyCells(this.innerAt(l, place!, e), this.innerOf(theirs[k], varRef(index.v), e), e);
          });
          const texts = this.ownedTexts(over);
          this.ownedTexts(made).forEach((t, k) => {
            for (const a of [t.addr, t.block, t.chars]) this.emit({ kind: "store", array: a.id, index: varRef(place!), value: num(0), at, label }, e);
            this.storeTextAt({ ...t, index: varRef(place!) }, this.textAtCells({ ...texts[k], index: varRef(index.v) }, e), e);
          });
        } else if (made.kind === "array") {
          const value = this.valueOf(item, made.a.kind, e) as NumExpr | BoolExpr | null;
          if (!value) { ok = false; return; }
          this.emit({ kind: "push", array: made.a.id, value, at, label }, e);
        }
      });
      this.emit({ kind: "if", cond: p, then: keep, at, label }, e);
    });
    return ok ? made : null;
  }

  /** `grid.filter(…)`, `buckets.filter(…)`: the rows the function keeps, each a copy of its own — of a grid whole rows of one flat array, of rows that grow a block each. */
  private filterRows(e: TS.CallExpression, over: Grid | Lists, given: string, where: TS.Node): Binding | null {
    const at = this.at(e);
    const label = this.label(e);
    const source = this.sourceOf(where);
    let ok = true;
    if (over.kind === "grid") {
      if (over.dims.length !== 2 || over.offset) { this.c.error(e, `${over.name} is arrays more than two deep, or a part of one; filter() takes rows two deep.`); return null; }
      const w = over.dims[1];
      const flat = this.newArray(given, over.a.kind, 0, source, { ...(over.a.bits ? { bits: over.a.bits } : {}), ...(over.a.unsigned ? { unsigned: true } : {}) });
      flat.dynamic = true;
      this.emit({ kind: "declareArray", array: flat.id, init: [], at, label }, e);
      this.loopOver(over, e, (item, index) => {
        const p = this.predicate(e.arguments[0], "filter", this.handed(over, item, index), e);
        if (!p || index?.kind !== "var") { ok = false; return; }
        const keep = Array.from({ length: w }, (_, k): Stmt => ({ kind: "push", array: flat.id, value: { kind: "element", array: over.a.id, index: this.scaled(varRef(index.v), w, num(k), e), at }, at, label }));
        this.emit({ kind: "if", cond: p, then: keep, at, label }, e);
      });
      return ok ? { kind: "grid", name: given, a: flat, dims: [0, w], offset: null } : null;
    }
    const make = (part: string) => { const a = this.newArray(`${given} (${part})`, "number", 0, source, { unsigned: true }); a.dynamic = true; return a; };
    const made: Lists = { kind: "lists", name: given, ptr: make("block"), len: make("length"), room: make("room"), k: make("size"), of: over.of, ...(over.bits ? { bits: over.bits } : {}), ...(over.unsigned ? { unsigned: true } : {}) };
    // Made again, in a loop, the rows it had give their blocks back first.
    this.releaseRows(made, num(0), e);
    for (const a of this.handlesOf(made)) this.emit({ kind: "declareArray", array: a.id, init: [], at, label }, e);
    this.loopOver(over, e, (item, index) => {
      const p = this.predicate(e.arguments[0], "filter", this.handed(over, item, index), e);
      if (!p || item.kind !== "array") { ok = false; return; }
      const keep = this.collect(() => {
        const place = this.newVar(`(row of ${given})`, "number", at, { temp: true });
        this.emit({ kind: "declare", decl: place, init: { kind: "length", array: made.ptr.id, at }, at, label }, e);
        for (const a of this.handlesOf(made)) this.emit({ kind: "push", array: a.id, value: num(0), at, label }, e);
        this.copyCells(this.innerAt(made, place, e), item.a, e);
      });
      this.emit({ kind: "if", cond: p, then: keep, at, label }, e);
    });
    return ok ? made : null;
  }

  /** `a[i] = b[j]` over every array of a list, a row moved as one. */
  private moveRow(list: List, to: NumExpr, from: NumExpr, e: TS.Node): Stmt[] {
    const at = this.at(e);
    const label = this.label(e);
    return this.arraysOf(list).map((a): Stmt => ({ kind: "store", array: a.id, index: to, value: { kind: "element", array: a.id, index: from, at }, at, label }));
  }

  /** A row taken out into temporaries — what a sort holds in its hand, what a swap needs — with what puts it back at a place. */
  private heldRow(list: List, index: NumExpr, e: TS.Node): { binding: Binding; put: (to: NumExpr) => Stmt[] } {
    const at = this.at(e);
    const label = this.label(e);
    if (list.kind === "units") {
      const v = this.newVar(`(held of ${list.name})`, "unit", at, { temp: true });
      this.emit({ kind: "declare", decl: v, init: this.unitAtIndex(list, index, e), at, label }, e);
      return { binding: { kind: "var", v }, put: (to) => this.unitArrays(list).map(([a, part]): Stmt => ({ kind: "store", array: a.id, index: to, value: { kind: "unitPart", unit: unitRef(v), part, at }, at, label })) };
    }
    const hold = (a: ArrayDecl) => {
      const v = this.newVar(`(held of ${a.name})`, a.kind, at, { temp: true, ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) });
      this.emit({ kind: "declare", decl: v, init: { kind: "element", array: a.id, index, at }, at, label }, e);
      return v;
    };
    if (list.kind === "records" && this.owns(list)) {
      // A row that holds arrays is reached through a row, so the hand is one: a row past the end, which goes again when the row is put back.
      const columns = [...list.fields.values()];
      const place = this.newVar(`(held of ${list.name})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: place, init: { kind: "length", array: columns[0].id, at }, at, label }, e);
      for (const a of columns) { a.dynamic = true; this.emit({ kind: "push", array: a.id, value: { kind: "element", array: a.id, index, at }, at, label }, e); }
      return { binding: this.rowOf(list, varRef(place)), put: (to) => [...columns.map((a): Stmt => ({ kind: "store", array: a.id, index: to, value: { kind: "element", array: a.id, index: varRef(place), at }, at, label })), ...columns.map((a): Stmt => ({ kind: "pop", array: a.id, at, label }))] };
    }
    const back = (a: ArrayDecl, v: VarDecl, to: NumExpr): Stmt => ({ kind: "store", array: a.id, index: to, value: a.kind === "number" ? varRef(v) : boolRef(v), at, label });
    if (list.kind === "array") { const v = hold(list.a); return { binding: { kind: "var", v }, put: (to) => [back(list.a, v, to)] }; }
    const held = [...list.fields].map(([field, a]) => [field, a, hold(a)] as const);
    const kept = new Map(held.map(([key, , v]) => [key, v]));
    // The row in the hand, by its shape: a unit is its three numbers; an array it holds is reached through a row, and this is none.
    const build = (shape: RowShape, prefix: string): Map<string, Binding> => new Map([...shape].flatMap(([name, f]): [string, Binding][] => {
      const key = prefix + name;
      if (f.kind === "unit") return [[name, { kind: "unitAt", ptr: { v: kept.get(`${key} ptr`)! }, epd: { v: kept.get(`${key} epd`)! }, uid: { v: kept.get(`${key} uid`)! } }]];
      if (f.kind === "record") return [[name, { kind: "record", fields: build(f.shape, `${key} `), ...(f.cls ? { cls: f.cls } : {}) }]];
      return f.kind === "list" || f.kind === "squad" || f.kind === "text" ? [] : [[name, { kind: "var", v: kept.get(key)! }]];
    }));
    return { binding: { kind: "record", fields: build(this.rowShape(list), ""), ...(list.cls ? { cls: list.cls } : {}) }, put: (to) => held.map(([, a, v]) => back(a, v, to)) };
  }

  /**
   * What a sort and a reverse need of a list, whatever its rows are: how many, the row at a place, one row moved onto
   * another, and a row taken in hand with what puts it back. An array of arrays that grow is its four arrays of handles
   * seen as an array of records with one field; a grid's rows are runs of its flat array, the hand a run past its end.
   */
  private rowOps(list: List | Grid | Lists, e: TS.CallExpression): { length: NumExpr; row: (i: NumExpr) => Binding; move: (to: NumExpr, from: NumExpr) => Stmt[]; hold: (i: NumExpr) => { binding: Binding; put: (to: NumExpr) => Stmt[] } } | null {
    const at = this.at(e);
    const label = this.label(e);
    if (list.kind === "lists") {
      const view: Records = { kind: "records", name: list.name, fields: new Map(HANDLE_PARTS.map((part, k) => [`row ${part}`, this.handlesOf(list)[k]])), shape: new Map([["row", { kind: "list", of: list.of, width: { ...(list.bits ? { bits: list.bits } : {}), ...(list.unsigned ? { unsigned: true } : {}) } }]]) };
      const inner = (b: Binding): Binding => (b.kind === "record" ? b.fields.get("row")! : b);
      return { length: { kind: "length", array: list.ptr.id, at }, row: (i) => inner(this.rowOf(view, i)), move: (to, from) => this.moveRow(view, to, from, e), hold: (i) => { const held = this.heldRow(view, i, e); return { binding: inner(held.binding), put: held.put }; } };
    }
    if (list.kind === "grid") {
      if (list.dims.length !== 2 || list.offset) { this.c.error(e, `${list.name} is arrays more than two deep, or a part of one; its rows are sorted and reversed two deep.`); return null; }
      if (list.a.values) { this.c.error(e, `${list.name} was computed when the script was built and is only read in a program.`); return null; }
      const w = list.dims[1];
      const cellAt = (row: NumExpr, k: number): NumExpr => this.scaled(row, w, num(k), e);
      const window = (offset: NumExpr): Binding => ({ kind: "array", a: this.windowOf({ kind: "row", name: `${list.name}[…]`, a: list.a, offset, length: w }, e) });
      return {
        length: this.rowsOf(list, e),
        row: (i) => window(this.scaled(i, w, null, e)),
        move: (to, from) => Array.from({ length: w }, (_, k): Stmt => ({ kind: "store", array: list.a.id, index: cellAt(to, k), value: { kind: "element", array: list.a.id, index: cellAt(from, k), at }, at, label })),
        hold: (i) => {
          // The hand is a row past the end, so that what is asked of it — `a[0] - b[0]` — is asked of a row.
          list.a.dynamic = true;
          const place = this.newVar(`(held of ${list.name})`, "number", at, { temp: true });
          this.emit({ kind: "declare", decl: place, init: { kind: "length", array: list.a.id, at }, at, label }, e);
          for (let k = 0; k < w; k++) this.emit({ kind: "push", array: list.a.id, value: { kind: "element", array: list.a.id, index: cellAt(i, k), at }, at, label }, e);
          return { binding: window(varRef(place)), put: (to) => [...Array.from({ length: w }, (_, k): Stmt => ({ kind: "store", array: list.a.id, index: cellAt(to, k), value: { kind: "element", array: list.a.id, index: { kind: "binary", op: "+", left: varRef(place), right: num(k), at, label }, at }, at, label })), ...Array.from({ length: w }, (): Stmt => ({ kind: "pop", array: list.a.id, at, label }))] };
        },
      };
    }
    return {
      length: { kind: "length", array: this.lengthArray(list).id, at },
      row: (i) => {
        if (list.kind === "records") return this.rowOf(list, i);
        const v = list.kind === "units" ? this.newVar("(before)", "unit", at, { temp: true }) : this.newVar("(before)", list.a.kind, at, { temp: true, ...(list.a.bits ? { bits: list.a.bits } : {}), ...(list.a.unsigned ? { unsigned: true } : {}) });
        this.emit({ kind: "declare", decl: v, init: list.kind === "units" ? this.unitAtIndex(list, i, e) : { kind: "element", array: list.a.id, index: i, at }, at, label }, e);
        return { kind: "var", v };
      },
      move: (to, from) => this.moveRow(list, to, from, e),
      hold: (i) => this.heldRow(list, i, e),
    };
  }

  /** `xs.reverse()`: the two ends exchanged, inwards, within the frame. */
  private reverseList(e: TS.CallExpression, list: List | Grid | Lists): boolean {
    const at = this.at(e);
    const label = this.label(e);
    if (e.arguments.length) { this.c.error(e, "reverse() takes no argument."); return false; }
    const ops = this.rowOps(list, e);
    if (!ops) return false;
    const i = this.newVar(`(front of ${this.overName(list)})`, "number", at, { temp: true });
    const j = this.newVar(`(back of ${this.overName(list)})`, "number", at, { temp: true });
    const step = (v: VarDecl, by: "+" | "-"): Stmt => ({ kind: "assign", target: v.id, value: { kind: "binary", op: by, left: varRef(v), right: num(1), at, label }, at, label });
    this.emit({ kind: "declare", decl: i, init: num(0), at, label }, e);
    this.emit({ kind: "declare", decl: j, init: { kind: "binary", op: "-", left: ops.length, right: num(1), at, label }, at, label }, e);
    const body = this.collect(() => {
      const held = ops.hold(varRef(i));
      this.out.push(...ops.move(varRef(i), varRef(j)), ...held.put(varRef(j)), step(i, "+"), step(j, "-"));
    });
    this.emit({ kind: "while", cond: { kind: "compare", op: "<", left: varRef(i), right: varRef(j), at, label }, body, at, label }, e);
    return true;
  }

  /**
   * `xs.sort((a, b) => a - b)`: an insertion sort within the frame — each item taken in hand and the larger ones before
   * it moved up one. It keeps the order of equals, as JavaScript's sort does, and is quick on a list nearly in order;
   * a list in no order costs its length squared, which is what the hint is about.
   */
  private sortList(e: TS.CallExpression, list: List | Grid | Lists, outOfOrder?: (before: Binding, held: Binding) => BoolExpr | null): boolean {
    const at = this.at(e);
    const label = this.label(e);
    const name = this.overName(list);
    if (!e.arguments[0] && !outOfOrder) { this.c.error(e, `sort() needs a compare function, for example ${name}.sort((a, b) => a - b). Without one, JavaScript sorts numbers as text (10 before 9).`); return false; }
    const ops = this.rowOps(list, e);
    if (!ops) return false;
    const i = this.newVar(`(index of ${name})`, "number", at, { temp: true });
    const j = this.newVar(`(place in ${name})`, "number", at, { temp: true });
    const next: NumExpr = { kind: "binary", op: "+", left: varRef(j), right: num(1), at, label };
    let ok = true;
    const body = this.collect(() => {
      const held = ops.hold(varRef(i));
      this.emit({ kind: "declare", decl: j, init: { kind: "binary", op: "-", left: varRef(i), right: num(1), at, label }, at, label }, e);
      const inner = this.collect(() => {
        const before = ops.row(varRef(j));
        let after: BoolExpr;
        if (outOfOrder) {
          const cond = outOfOrder(before, held.binding);
          if (!cond) { ok = false; return; }
          after = cond;
        } else {
          const call = this.callback(e.arguments[0], "sort", [before, held.binding], "any", e);
          if (!call) { ok = false; return; }
          if (call.result?.kind !== "number") { this.c.error(e.arguments[0], "sort()'s function gives a number — below 0 when a goes first, above when b does: (a, b) => a - b."); ok = false; return; }
          after = { kind: "compare", op: ">", left: this.mark<NumExpr>({ kind: "call", call }, e), right: num(0), at, label };
        }
        this.emit({ kind: "if", cond: { kind: "not", expr: after }, then: [{ kind: "break", at, label }], at, label }, e);
        this.out.push(...ops.move(next, varRef(j)), { kind: "assign", target: j.id, value: { kind: "binary", op: "-", left: varRef(j), right: num(1), at, label }, at, label });
      });
      this.emit({ kind: "while", cond: { kind: "compare", op: ">=", left: varRef(j), right: num(0), at, label }, body: inner, at, label }, e);
      this.out.push(...held.put(next));
    });
    if (!ok) return false;
    this.emit({ kind: "declare", decl: i, init: num(1), at, label }, e);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: ops.length, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body, at, label, sorts: name }, e);
    return true;
  }

  /**
   * The index of a place something goes to, as JavaScript has it: worked out once (`xs[i++] += 2` reads and stores one
   * cell), and before the value is (`right`), which may change what the index reads. A bare variable is left to the
   * `store` itself, which settles its own index first; `several`: more than one store goes there, so it is copied.
   */
  private placeIndex(index: NumExpr, at: TS.Node, right?: TS.Node, several = false): NumExpr {
    const calls = (x: unknown): boolean => !!x && typeof x === "object" && (Array.isArray(x) ? x.some(calls) : (x as { kind?: string }).kind === "call" || (x as { kind?: string }).kind === "pop" || Object.values(x).some(calls));
    const own = index.kind === "const" || (index.kind === "var" && this.isTemp(index.id));
    return !own && (calls(index) || (right && this.does(right))) ? this.temp(index, at, several) : index;
  }

  /** `placeIndex`, of what a name is bound to: a field of a row, which may be several cells. */
  private placed<T extends Binding | undefined>(b: T, at: TS.Node, right?: TS.Node): T {
    const once = new Map<NumExpr, NumExpr>();
    const settle = <P extends object>(p: P, several: boolean): P => {
      if (!("index" in p)) return p;
      const index = p.index as NumExpr;
      if (!once.has(index)) once.set(index, this.placeIndex(index, at, right, several));
      return { ...p, index: once.get(index)! };
    };
    if (b?.kind === "textAt" || b?.kind === "textOf") return settle(b, false);
    if (b?.kind === "unitAt") return { ...b, ptr: settle(b.ptr, true), epd: settle(b.epd, true), uid: settle(b.uid, true) };
    if (b?.kind === "maybe") return { ...b, value: settle(b.value, true), there: settle(b.there, true) };
    return b;
  }

  /** `hp[i] = v`, `hp[i] += v`: a store into a cell. */
  private storeElement(e: TS.BinaryExpression, el: { a: ArrayDecl; index: NumExpr }, op: TS.SyntaxKind) {
    const { ts } = this;
    const { a } = el;
    if (this.windows.has(a.id)) { this.onlyRead(a, e.left); return; }
    if (a.values) { this.c.error(e.left, `${a.name} was computed when the script was built and is only read in a program; declare it with let inside the program to write to it.`); return; }
    const index = this.placeIndex(el.index, e.left, e.right);
    const emit = (value: NumExpr | BoolExpr) => this.emit({ kind: "store", array: a.id, index, value, at: this.at(e), label: this.label(e) }, e);
    if (a.kind === "boolean") {
      if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "Booleans take = only."); return; }
      emit(this.boolValue(e.right));
      return;
    }
    const rhs = this.num(e.right);
    if (!rhs) return;
    if (op === ts.SyntaxKind.EqualsToken) { emit(rhs); return; }
    const arith = compoundOp(ts, op);
    if (!arith) { this.c.error(e, "Only = += -= *= /= %= &= |= ^= <<= >>= >>>= assign a number."); return; }
    emit(this.mark<NumExpr>({ kind: "binary", op: arith, left: { kind: "element", array: a.id, index, at: this.at(e) }, right: rhs, at: this.at(e), label: this.label(e) }, e));
  }

  /**
   * `let hp = [0, 0, 0]`, `let lives: u8[] = new Array(12).fill(3)`, `let seen = [a, b, false]`: an array of the
   * program. Its length is known when the script is built — from the list when the whole initialiser is, from the
   * literal's elements, or from `new Array(n).fill(v)` with a value of the program — and its cells are set here.
   */
  private declareArray(name: string, initializer: TS.Expression, type: TS.Type, at: TS.Node): ArrayDecl | null {
    const { ts } = this;
    const element = this.c.checker.getIndexTypeOfType(type, ts.IndexKind.Number);
    let kind = element ? this.kindOf(element) : null;
    // `let xs = []` says nothing of what it holds, and TypeScript works it out from the pushes; a program wants it said.
    if (element && !kind && element.flags & (ts.TypeFlags.Any | ts.TypeFlags.Never) && ts.isArrayLiteralExpression(this.unwrap(initializer)) && (this.unwrap(initializer) as TS.ArrayLiteralExpression).elements.length === 0) {
      this.c.error(at, `An empty array needs a type: let ${name}: number[] = [] (or boolean[]).`);
      return null;
    }
    // `new Array(12).fill(0)` is an any[] to TypeScript: what it is filled with says what it holds.
    if (element && !kind && element.flags & ts.TypeFlags.Any) {
      const made = this.unwrap(initializer);
      const filled = ts.isCallExpression(made) && ts.isPropertyAccessExpression(made.expression) && made.expression.name.text === "fill" && made.arguments.length === 1 ? made.arguments[0] : undefined;
      if (filled) kind = this.kindOf(this.c.checker.getTypeAtLocation(filled));
    }
    if (element && !kind && this.isTextType(element)) {
      this.c.error(at, `${name} is an array of texts, which a program cannot fill yet. A list of texts the script has can be looked up with a number of the program — const titles = ["Easy", "Hard"] outside the program, titles[level] inside it — and a text a program makes is kept in a variable or a record's field.`);
      return null;
    }
    if (!element || (kind !== "number" && kind !== "boolean")) {
      this.c.error(at, `An array of a program holds numbers or booleans; ${name} is ${this.c.checker.typeToString(type)}.`);
      return null;
    }
    const shared = ts.isCallExpression(this.unwrap(initializer)) && this.isLibraryCall(this.unwrap(initializer) as TS.CallExpression, "shared") ? (this.unwrap(initializer) as TS.CallExpression) : null;
    if (shared && shared.arguments.length !== 1) { this.c.error(initializer, "shared() takes the initial value: shared([0, 0, 0])."); return null; }
    const init = this.unwrap(shared ? shared.arguments[0] : initializer);
    const width = kind === "number" ? this.widthOf(element) : {};
    const grows = this.body.plan.grows.has(at);
    const make = (length: number) => {
      // Written empty, it can only be one that grows — pushed to here, or by a function it is handed to.
      const dynamic = grows || length === 0;
      if (length < (dynamic ? 0 : 1) || length > MAX_ARRAY) { this.c.error(init, dynamic ? `An array of a program starts with at most ${MAX_ARRAY} cells (got ${length}).` : `An array of a program has 1 to ${MAX_ARRAY} cells (got ${length}); one that starts empty is one something pushes to.`); return null; }
      const a = this.newArray(name, kind, length, this.sourceOf(at), { shared: !!shared, ...width });
      if (dynamic) a.dynamic = true;
      return a;
    };
    const constant = (v: unknown, where: TS.Node): NumExpr | BoolExpr | null => {
      if (kind === "boolean") { if (typeof v === "boolean") return { kind: "const", value: v }; this.c.error(where, `Expected true or false, got ${describe(v)}.`); return null; }
      return this.constOf({ value: v }, where);
    };
    const h = this.evaluate(init);
    if (h) {
      // The whole list was known when the script was built.
      if (!Array.isArray(h.value)) { this.c.error(init, `Expected a list to start the array with, got ${describe(h.value)}.`); return null; }
      const values: (NumExpr | BoolExpr)[] = [];
      for (const v of h.value as unknown[]) { const c = constant(v, init); if (!c) return null; values.push(c); }
      const a = make(values.length);
      if (!a) return null;
      const same = values.length > 4 && values.every((v) => (v as { value: unknown }).value === (values[0] as { value: unknown }).value);
      this.emit({ kind: "declareArray", array: a.id, ...(same ? { fill: values[0] } : { init: values }), at: this.at(at), label: this.label(at) }, at);
      return a;
    }
    const one = (e: TS.Expression): NumExpr | BoolExpr | null => (kind === "number" ? this.num(e) : this.boolValue(e));
    if (ts.isArrayLiteralExpression(init) && init.elements.some((x) => ts.isSpreadElement(x))) return this.spreadArray(name, init, kind, width, !!shared, at);
    if (ts.isArrayLiteralExpression(init)) {
      if (init.elements.some((x) => ts.isOmittedExpression(x))) { this.c.error(init, "An array of a program is written out value by value: [a, b, 0]."); return null; }
      const values: (NumExpr | BoolExpr)[] = [];
      for (const x of init.elements) { const v = one(x); if (!v) return null; values.push(v); }
      const a = make(values.length);
      if (a) this.emit({ kind: "declareArray", array: a.id, init: values, at: this.at(at), label: this.label(at) }, at);
      return a;
    }
    // new Array(n).fill(v) / Array(n).fill(v) with a value of the program.
    if (ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && init.expression.name.text === "fill" && init.arguments.length === 1) {
      const made = this.unwrap(init.expression.expression);
      if ((ts.isNewExpression(made) || ts.isCallExpression(made)) && made.arguments?.length === 1) {
        const n = this.evaluate(made.arguments[0]);
        if (n && typeof n.value === "number" && Number.isInteger(n.value)) {
          const fill = one(init.arguments[0]);
          const a = fill ? make(n.value) : null;
          if (a && fill) this.emit({ kind: "declareArray", array: a.id, fill, at: this.at(at), label: this.label(at) }, at);
          return a;
        }
      }
    }
    this.c.error(init, "An array's length has to be known when the script is built: write its values out ([a, b, 0]) or give it a size (new Array(12).fill(0)).");
    return null;
  }

  /**
   * `[...xs, v, ...ys]`: the cells copied one by one. Of fixed arrays it is a fixed array, every value read before any is
   * stored; with one that grows among them it grows, filled by pushes and a loop an array.
   */
  private spreadArray(name: string, init: TS.ArrayLiteralExpression, kind: "number" | "boolean", width: { bits?: 8 | 16; unsigned?: boolean }, shared: boolean, where: TS.Node): ArrayDecl | null {
    const { ts } = this;
    const at = this.at(where);
    const label = this.label(where);
    type Part = { a: ArrayDecl } | { value: NumExpr | BoolExpr };
    const parts: Part[] = [];
    for (const x of init.elements) {
      if (ts.isOmittedExpression(x)) { this.c.error(x, "An array of a program has no holes."); return null; }
      if (!ts.isSpreadElement(x)) { const value = kind === "number" ? this.num(x) : this.boolValue(x); if (!value) return null; parts.push({ value }); continue; }
      const h = this.evaluate(x.expression);
      if (h) {
        if (!Array.isArray(h.value)) { this.c.error(x, `... spreads a list, got ${describe(h.value)}.`); return null; }
        for (const v of h.value as unknown[]) {
          if (kind === "boolean") { if (typeof v !== "boolean") { this.c.error(x, `Expected true or false, got ${describe(v)}.`); return null; } parts.push({ value: { kind: "const", value: v } }); }
          else { const n = this.constOf({ value: v }, x); if (n === null) return null; parts.push({ value: n }); }
        }
        continue;
      }
      const spread = this.listOf(x.expression);
      const b = spread?.kind === "hash" ? this.hashList(spread, "keys", undefined, x) : spread;
      if (b?.kind !== "array") { this.c.error(x, "... inside [ ] spreads an array of numbers or of booleans."); return null; }
      if (b.a.kind !== kind) { this.c.error(x, `${b.a.name} holds ${b.a.kind}s, and ${name} ${kind}s.`); return null; }
      parts.push({ a: b.a });
    }
    const grows = this.body.plan.grows.has(where) || parts.some((p) => "a" in p && !isFixedSize(p.a));
    const length = parts.reduce((n, p) => n + ("a" in p ? p.a.length : 1), 0);
    if (length > MAX_ARRAY) { this.c.error(init, `An array of a program starts with at most ${MAX_ARRAY} cells (got ${length}).`); return null; }
    if (!grows && length < 1) { this.c.error(init, `${name} would be empty, and nothing pushes to it.`); return null; }
    const made = this.newArray(name, kind, grows ? 0 : length, this.sourceOf(where), { shared, ...width });
    if (!grows) {
      const values = parts.flatMap((p): (NumExpr | BoolExpr)[] => ("a" in p ? Array.from({ length: p.a.length }, (_, k) => ({ kind: "element" as const, array: p.a.id, index: num(k), at })) : [p.value]));
      this.emit({ kind: "declareArray", array: made.id, init: values, at, label }, where);
      return made;
    }
    made.dynamic = true;
    // What is written out is worked out before the array is made again: `xs = [...xs, v]` in a loop reads the old xs.
    const held = parts.map((p): Part => { if ("a" in p || p.value.kind === "const") return p; const t = this.newVar("(spread)", kind, at, { temp: true, ...width }); this.emit({ kind: "declare", decl: t, init: p.value, at, label }, where); return { value: kind === "number" ? varRef(t) : boolRef(t) }; });
    this.emit({ kind: "declareArray", array: made.id, init: [], at, label }, where);
    for (const p of held) {
      if (!("a" in p)) { this.emit({ kind: "push", array: made.id, value: p.value, at, label }, where); continue; }
      const i = this.newVar(`(index of ${p.a.name})`, "number", at, { temp: true });
      this.emit({ kind: "declare", decl: i, init: num(0), at, label }, where);
      this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: p.a.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "push", array: made.id, value: { kind: "element", array: p.a.id, index: varRef(i), at }, at, label }], at, label }, where);
    }
    return made;
  }

  /**
   * `hp[i]`: the array and the index — a game array by its binding, or a list known when the script was built
   * (`const price = [50, 100, 150]`) indexed by a value of the program, which becomes an array nothing writes.
   * Undefined when the expression is neither; null, with a diagnostic, when it is one and cannot compile.
   */
  private elementOf(e: TS.ElementAccessExpression): { a: ArrayDecl; index: NumExpr } | null | undefined {
    const pin = this.pinned.get(e);
    if (pin?.kind === "cell") return pin;
    // `grid[y][x]`: straight to the cell of the flat array.
    const row = this.bindingOf(e.expression);
    if (row?.kind === "row") return this.rowCell(row, e.argumentExpression, e);
    const b = row && row.kind !== "inner" ? row : this.listOf(e.expression);
    if (b?.kind === "keyed") {
      if (b.as !== "record" || !b.values) { this.c.error(e, `${b.name} is read with ${b.as === "map" ? "get(key)" : "has(key)"}, as a ${b.as === "map" ? "Map" : "Set"} is.`); return null; }
      const index = this.keyIndex(b, e.argumentExpression);
      return index ? { a: b.values, index } : null;
    }
    let a = b?.kind === "array" ? b.a : undefined;
    if (!a) {
      let list = this.evaluate(e.expression)?.value;
      if (this.evaluate(e.argumentExpression)) return undefined;
      // `const price: Record<UnitType, number> = { [units.TerranMarine]: 50 }` outside the program: a list with gaps, 0 where nothing was written.
      if (list && typeof list === "object" && !Array.isArray(list) && !(list instanceof Map) && !(list instanceof Set)) {
        const keys = Object.keys(list);
        if (keys.length === 0 || !keys.every((k) => /^\d+$/.test(k))) return undefined;
        let dense = this.objects.get(list);
        if (!dense) {
          const booleans = Object.values(list).every((v) => typeof v === "boolean");
          dense = new Array<unknown>(Math.max(...keys.map(Number)) + 1).fill(booleans ? false : 0);
          for (const k of keys) dense[Number(k)] = (list as Record<string, unknown>)[k];
          this.objects.set(list, dense);
        }
        list = this.objects.get(list as object) ?? list;
      }
      if (!Array.isArray(list) || list.some((v) => v === undefined || v === null)) return undefined;
      a = this.tables.get(list);
      if (!a) {
        const booleans = list.length > 0 && list.every((v) => typeof v === "boolean");
        const raw: number[] = [];
        for (const v of list as unknown[]) {
          if (!booleans && typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v)) {
            if (v < FIXED_MIN || v > FIXED_MAX) { this.c.error(e.expression, `${v} has a fraction, which makes it a fixed number, and a fixed number holds −32 768 … 32 767.99998.`); return null; }
            raw.push(v);
            continue;
          }
          const n = booleans ? (v ? 1 : 0) : this.asInteger({ value: v }, e.expression);
          if (n === null) return null;
          raw.push(n);
        }
        const cells = this.listCells(raw);
        const values = cells.values;
        if (values.length < 1 || values.length > MAX_TABLE) { this.c.error(e.expression, `A list a program looks a value up in has 1 to ${MAX_TABLE.toLocaleString("en-US")} entries (got ${values.length.toLocaleString("en-US")}).`); return null; }
        const name = e.expression.getText(this.body.sf).replace(/\s+/g, " ");
        a = this.newArray(name, booleans ? "boolean" : "number", values.length, this.at(e.expression), { shared: true, values, ...(cells.fixed ? { fixed: true } : {}), ...(values.some((v) => v > I32_MAX) ? { unsigned: true } : {}) });
        this.tables.set(list, a);
      }
    }
    const h = this.evaluate(e.argumentExpression);
    if (h) {
      const i = this.asInteger(h, e.argumentExpression);
      if (i === null) return null;
      if (!a.dynamic && (i < 0 || i >= a.length)) { this.c.error(e.argumentExpression, `${a.name} has ${a.length} cell${a.length === 1 ? "" : "s"}, 0 … ${a.length - 1}; there is no ${a.name}[${i}].`); return null; }
      return { a, index: num(i) };
    }
    const index = this.num(e.argumentExpression);
    return index ? { a, index } : null;
  }

  /** `let p = { lives: 3, alive: true, pos: { x: 0, y: 0 } }`: a variable per field, the record a binding over them. */
  private declareRecord(name: string, literal: TS.ObjectLiteralExpression, type: TS.Type, at: TS.Node): Binding | null {
    const { ts } = this;
    const fields = new Map<string, Binding>();
    let ok = true;
    for (const p of literal.properties) {
      let key: string;
      let init: TS.Expression;
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) { key = p.name.text; init = p.initializer; }
      else if (ts.isShorthandPropertyAssignment(p)) { key = p.name.text; init = p.name; }
      else if (ts.isSpreadAssignment(p)) {
        // `{ ...p, y: 9 }`: every field of p copied, as JavaScript copies them; what is written after it replaces its own.
        const from = this.spreadFields(p.expression);
        if (!from) { ok = false; continue; }
        for (const [field, b] of from) fields.set(field, this.fieldCopy(b, `${name}.${field}`, p));
        continue;
      }
      else { this.c.error(p, "A record's fields are plain values: { lives: 3, alive: true }."); ok = false; continue; }
      const prop = type.getProperty(key);
      const ft = prop ? this.c.checker.getTypeOfSymbol(prop) : this.c.checker.getTypeAtLocation(init);
      const held = this.declareField(`${name}.${key}`, init, ft, prop, p, p.name, at);
      if (held) fields.set(key, held);
      else ok = false;
    }
    return ok ? { kind: "record", fields } : null;
  }

  /**
   * One field of a record, or of an instance: a variable under the record's name, or what that name leads to — a record
   * inside it, an instance, an array. `init` is absent for a field of a class that is declared without a value
   * (`hp: number;`), which starts at 0, false, no unit or no text, as the constructor then finds it.
   */
  private declareField(full: string, init: TS.Expression | undefined, ft: TS.Type, prop: TS.Symbol | undefined, p: TS.Node, nameNode: TS.Node, at: TS.Node): Binding | null {
    const { ts } = this;
    const inner = init && this.unwrap(init);
    if (inner && ts.isObjectLiteralExpression(inner)) return this.declareRecord(full, inner, ft, p);
    if (inner && ts.isNewExpression(inner) && this.classOf(inner.expression) && !this.isRefClass(this.classOf(inner.expression))) return this.instantiate(inner, full);
    // `counts = new Map<number, number>()`: a table the record's name leads to.
    const keyedAs = inner ? this.keyedForm(inner, ft) : null;
    if (inner && keyedAs && keyedAs !== "record") return this.anyNumberKeys(ft) ? this.declareHash(full, keyedAs, inner, ft, p) : this.declareKeyed(full, keyedAs, inner, ft, p);
    // `path: [0, 0, 0]`, `seen: [] as number[]`, `squad: [] as Unit[]`, `grid: [[0, 0], [0, 0]]`: an array the record's name leads to.
    if (this.c.checker.isArrayType(ft) || this.c.checker.isTupleType(ft)) {
      if (!init) { this.c.error(p, `${full} is an array: give it its first value where it is declared — ${full.split(".").pop()} = [] — so that there is an array for the constructor to fill.`); return null; }
      const element = this.c.checker.getIndexTypeOfType(ft, ts.IndexKind.Number);
      const gridShape = this.gridType(ft);
      if (gridShape) return this.declareGrid(full, init, gridShape, p) ?? this.declareLists(full, init, gridShape, p) ?? null;
      if (element && this.kindOf(element) === "unit") return this.declareUnits(full, init, p);
      if (element && this.isTextType(element)) return this.declareTexts(full, init, p);
      // `members: Soldier[]` (B9): an array of instances inside an instance holds them by reference.
      { const wanted = element && !this.kindOf(element) ? this.instanceClasses(element) : null; if (wanted && this.needRef(wanted)) { this.c.error(p, `${full} is an array of instances inside a record or an instance: they are kept by reference.`); return null; } }
      const a = this.declareArray(full, init, ft, p);
      return a ? { kind: "array", a } : null;
    }
    if (this.isTextType(ft)) {
      // `name: "Boss"`: a text variable the record's name leads to, kept by what `p.name = …` anywhere gives it.
      // Handed to a function (`say(P1, talk, …)`), the record may be given a made text there, where this cannot look: made.
      const handed = this.handedToCall(at);
      // A field of a class is written in the class's own methods too, wherever the class is declared.
      const cls = prop?.valueDeclaration?.parent;
      const keptAs = prop && !handed ? this.textKept(init, (left) => ts.isPropertyAccessExpression(left) && this.isMember(left.name, prop), cls && ts.isClassDeclaration(cls) ? cls : undefined) : "made";
      if (init) return { kind: "var", v: this.declareText(full, init, keptAs, this.sourceOf(nameNode), at) };
      const v = this.newVar(full, "text", this.sourceOf(nameNode), { text: keptAs });
      this.emit({ kind: "declare", decl: v, init: { kind: "text", text: "" }, at: this.at(at), label: this.label(at) }, at);
      return { kind: "var", v };
    }
    const kind = this.kindOf(ft);
    // `cooldown?: number` (B9): the value and whether there is one.
    const maybe = kind ? null : this.maybeKind(ft);
    if (maybe) return this.declareMaybe(full, maybe, ft, init, at);
    // `next: Node | null`, `target: Unit | Building` (B9): their classes kept by reference.
    if (!kind) { const wanted = this.instanceClasses(ft); if (wanted && this.needRef(wanted)) { this.c.error(p, `${full} is ${this.c.checker.typeToString(ft)}: its classes are kept by reference.`); return null; } }
    if (!kind) { this.c.error(p, `A record's fields hold numbers, booleans, texts, units, arrays of them, records or instances; ${full} is ${this.c.checker.typeToString(ft)}${init ? "" : " and has no first value"}.`); return null; }
    const v = this.newVar(full, kind, this.sourceOf(nameNode), kind === "number" ? this.widthOf(ft) : {});
    if (init) this.emitDeclare(v, init, at);
    else this.emit({ kind: "declare", decl: v, init: kind === "number" ? num(0) : kind === "unit" ? NO_UNIT : FALSE, at: this.at(at), label: this.label(at) }, at);
    return { kind: "var", v };
  }

  /**
   * `const at = mouse(p)`, `const m = chatted(p, "-give {n}")`: what the player did, taken when the
   * line runs and kept — a record of numbers, and for a typed line the boolean `if (m)` asks.
   */
  private declareInput(name: string, call: TS.CallExpression, at: TS.Node): Binding | null {
    const h = this.evaluate(call);
    if (!h) { this.notConstant(call, "Which player, and what to look for,"); return null; }
    const fields = new Map<string, Binding>();
    const keep = (field: string, value: InputValue) => {
      const v = this.newVar(`${name}.${field}`, "number", this.sourceOf(at));
      this.emit({ kind: "declare", decl: v, init: this.inputValue(value, call), at: this.at(at), label: this.label(at) }, at);
      fields.set(field, { kind: "var", v });
    };
    if (isMouse(h.value)) {
      keep("x", h.value.x);
      keep("y", h.value.y);
      return { kind: "record", fields };
    }
    if (isChat(h.value)) {
      const truth = this.newVar(name, "boolean", this.sourceOf(at));
      this.emit({ kind: "declare", decl: truth, init: this.inputBool(h.value.matched, call), at: this.at(at), label: this.label(at) }, at);
      for (const [field, value] of Object.entries(h.value.values)) keep(field, value);
      return { kind: "record", fields, truth };
    }
    this.c.error(call, `Expected mouse() or chatted(), got ${describe(h.value)}.`);
    return null;
  }

  /** What a player did, as a number of the program: a key or a click counts 1 or 0. */
  private inputValue(v: InputValue, at: TS.Node): NumExpr {
    return this.mark<NumExpr>({ kind: "input", input: { ...v.input }, at: this.at(at), label: this.label(at) }, at);
  }

  private inputBool(v: InputValue, at: TS.Node): BoolExpr {
    return this.mark<BoolExpr>({ kind: "test", expr: this.inputValue(v, at), at: this.at(at), label: this.label(at) }, at);
  }

  /** Where a declaration's name is, for the editor's hover. */
  private sourceOf(node: TS.Node): { file: string; line: number; column: number } {
    const p = this.body.sf.getLineAndCharacterOfPosition(node.getStart(this.body.sf));
    return { file: this.body.sf.fileName, line: p.line + 1, column: p.character + 1 };
  }

  /** What a `u8` / `u16` / `u32` annotation declares, read off the brand in the type; nothing for a plain number, which is signed. */
  private widthOf(type: TS.Type): { bits?: 8 | 16; unsigned?: boolean; fixed?: boolean } {
    type = this.awaited(type);
    for (const t of type.isIntersection() ? type.types : [type]) {
      const p = t.getProperty("__kind");
      if (!p) continue;
      const pt = this.c.checker.getTypeOfSymbol(p);
      const names = (pt.isUnion() ? pt.types : [pt]).filter((x): x is TS.StringLiteralType => x.isStringLiteral()).map((x) => x.value);
      if (names.includes("u8")) return { bits: 8 };
      if (names.includes("u16")) return { bits: 16 };
      if (names.includes("u32")) return { unsigned: true };
      if (names.includes("fixed")) return { fixed: true };
    }
    // `fixed[]` read as its element's type is the caller's to ask; a `number` is whole until something stores a fraction into it.
    return {};
  }

  /** What a promise gives once it is awaited (an async function's `Promise<number>` is a number); any other type as it is. */
  private awaited(type: TS.Type): TS.Type {
    return this.c.checker.getAwaitedType(type) ?? type;
  }

  private kindOf(type: TS.Type): Kind | null {
    const { ts } = this;
    // What start() gives back: a number of the program that stands for the task.
    if (this.isTaskType(type)) return "number";
    type = this.awaited(type);
    // `c ? 1 : 0` is `0 | 1`: a union of numbers is a number.
    const isNumber = (t: TS.Type): boolean => { t = this.resolveType(t); return (t.flags & ts.TypeFlags.NumberLike) !== 0 || (t.isIntersection() && t.types.some(isNumber)) || (t.isUnion() && t.types.every(isNumber)); };
    if (type.flags & ts.TypeFlags.BooleanLike) return "boolean";
    if (isNumber(type)) return "number";
    // `Unit | null`: a unit of the game, or none.
    const bare = this.membersOf(type).filter((t) => (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0);
    if (bare.length > 0 && bare.every((t) => (t.flags & ts.TypeFlags.BooleanLike) !== 0)) return "boolean";
    if (bare.length > 0 && bare.every((t) => !!t.getProperty("__unit"))) return "unit";
    // A function (B3): kept as a number, which function it is; `f?: () => void` is one or undefined, 0.
    if (bare.length > 0 && bare.every((t) => this.isFunctionType(t))) return "number";
    // An instance of a class kept by reference (B9): the row of the object table it is; none is 0.
    if (this.refClasses(type)) return "number";
    return null;
  }

  /** Whether `undefined` or `null` here stands for no function: as written (`undefined as (() => void) | undefined`), or where it goes (`let f: Fn | undefined = undefined`). */
  private noFunction(expr: TS.Expression): boolean {
    const { checker } = this.c;
    const fits = (t: TS.Type | undefined) => !!t && (this.isFunctionType(checker.getNonNullableType(t)) || !!this.refClasses(t));
    return fits(checker.getTypeAtLocation(expr)) || fits(checker.getContextualType(expr));
  }

  /**
   * The reference an optional chain asks about first (B9): `target` of `target?.hp`, `a.next` of `a.next?.value`. Undefined
   * when the expression is no optional chain through a reference.
   */
  /** In `t?.hp`, `t?.pos.x`: whether there is a `t`, when it is a record that may not be there (what find() or chatted() found). */
  private foundBase(expr: TS.Expression): VarDecl | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    const inner = ts.isCallExpression(e) ? this.unwrap(e.expression) : e;
    if (!ts.isPropertyAccessExpression(inner) && !ts.isElementAccessExpression(inner)) return undefined;
    if (inner.questionDotToken) { const b = this.bindingOf(inner.expression); if (b?.kind === "record" && b.truth) return b.truth; }
    return this.foundBase(inner.expression);
  }

  private optionalBase(expr: TS.Expression): TS.Expression | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (!(ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isElementAccessExpression(e))) return undefined;
    const inner = ts.isCallExpression(e) ? this.unwrap(e.expression) : e;
    if (!ts.isPropertyAccessExpression(inner) && !ts.isElementAccessExpression(inner)) return undefined;
    if (inner.questionDotToken && this.refClasses(this.c.checker.getTypeAtLocation(inner.expression))) return inner.expression;
    return this.optionalBase(inner.expression);
  }

  /** Whether a type is a function a program may keep: something called, not a game() function or a unit. */
  private isFunctionType(type: TS.Type): boolean {
    return type.getCallSignatures().length > 0 && (type.flags & this.ts.TypeFlags.Any) === 0 && !type.getProperty("__game") && !type.getProperty("__unit") && !type.getProperty("__task");
  }

  /** Whether a type is the Task start() gives back. */
  private isTaskType(type: TS.Type): boolean {
    return !!type.getProperty("__task") && (type.flags & this.ts.TypeFlags.Any) === 0;
  }

  private isUnitTyped(e: TS.Expression): boolean {
    return this.kindOf(this.c.checker.getTypeAtLocation(e)) === "unit";
  }

  /** The `__kind` brand of an expression's type (`"unit"`, `"player"`, …): what tells `stats(units.X)` from `stats(P3)`. */
  private brandOf(e: TS.Expression): string | undefined {
    const type = this.c.checker.getTypeAtLocation(e);
    for (const t of type.isIntersection() ? type.types : [type]) {
      const p = t.getProperty("__kind");
      if (!p) continue;
      const pt = this.c.checker.getTypeOfSymbol(p);
      const name = (pt.isUnion() ? pt.types : [pt]).find((x): x is TS.StringLiteralType => x.isStringLiteral());
      if (name) return name.value;
    }
    return undefined;
  }

  /** An expression statement whose value was computed at build time: actions run, nothing else does anything. */
  private hoistedStatement(expr: TS.Expression, h: Hoisted) {
    const v = h.value;
    if (v === undefined || v === null) return;
    if (isDuration(v)) { this.c.error(expr, "A duration on its own does nothing. To pause, pass it to sleep: sleep(seconds(2))."); return; }
    if (isAction(v)) { this.emitAction(v.record, expr); return; }
    if (isPrint(v)) { this.emitPrint(textParts(v.text), v.to, v.position, expr); return; }
    if (isRead(v)) { this.c.error(expr, `${v.ident}() reads a value and does nothing on its own: assign it to a variable, or compare it in an if.`); return; }
    if (isTable(v)) { this.c.error(expr, `${v.ident} reads a value and does nothing on its own: assign to it, or compare it in an if.`); return; }
    if (isUnitPick(v)) { this.c.error(expr, `${v.ident}() finds a unit and does nothing on its own: const u = ${v.ident}(…); if (u) u.kill();`); return; }
    if (isUnitQuery(v)) { this.c.error(expr, `${v.ident}() names units and does nothing on its own: for (const u of ${v.ident}(…)) { … }`); return; }
    if (isInput(v) || isMouse(v) || isChat(v)) { this.c.error(expr, "This asks what a player did and does nothing on its own: test it in an if, or keep it in a const."); return; }
    if (Array.isArray(v) && v.length > 0 && v.every(isAction)) { for (const a of v) this.emitAction(a.record, expr); return; }
    if (Array.isArray(v) && v.length === 0) return;
    if (isCondition(v)) { this.c.error(expr, "This is a condition; test it in an if or a while."); return; }
    this.c.error(expr, `This statement produces ${describe(v)}, which does nothing in the game. A statement here is an action, an assignment or a call.`);
  }

  private emitAction(a: ActionRecord, at: TS.Node) {
    // Every generated trigger is preserved already: a word, and nothing emitted.
    if (a.type === ActionType.PreserveTrigger) { this.emit({ kind: "remark", short: "does nothing in a program", text: "preserve() keeps a trigger running after it has fired. A program runs on its own until it ends, so this does nothing here and can go.", at: this.at(at) }, at); return; }
    if (a.flags & ActionFlag.Disabled) { this.c.error(at, "disabled() switches an action of a trigger off, which the game then skips. In a program, leave the action out instead."); return; }
    const s = a.text > 0 ? this.c.strings[a.text - 1] : undefined;
    if (s && "text" in s && hasTextMark(s.text)) {
      // name() or color() in the text: only displayText has a form the game fills in.
      if (a.type !== ActionType.DisplayText) { this.c.error(at, "name() and color() are filled in while the game runs, which displayText() and print() can do; this action's text is fixed when the script is built."); return; }
      // (A print is always displayed: the flag an action carries has no place in it.)
      if (!(a.flags & ActionFlag.AlwaysDisplay)) this.emit({ kind: "remark", short: "always displayed", text: "A text with name() or color() in it is filled in while the game runs, as print() fills one, and such a text is always displayed: the false here changes nothing.", at: this.at(at) }, at);
      this.emitPrint(textParts(s.text), CURRENT_PLAYER, "chat", at);
      return;
    }
    this.emit({ kind: "action", record: { ...a }, at: this.at(at), label: this.label(at) }, at);
  }

  private emitPrint(parts: TextPart[], to: number, position: "chat" | "center", at: TS.Node) {
    if (!parts.length) return;
    this.emit({ kind: "print", parts: mergeText(parts), to, position, at: this.at(at), label: this.label(at) }, at);
  }

  /* ── Texts ── */

  /** Whether a type is a string's: `string`, a text written out, a union of those (`undefined` beside it is what `at()` adds, and is nothing here). */
  private isTextType(type: TS.Type): boolean {
    const { ts } = this;
    type = this.awaited(type);
    const bare = this.membersOf(type).filter((t) => (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0);
    return bare.length > 0 && bare.every((t) => (t.flags & ts.TypeFlags.StringLike) !== 0);
  }

  private isTextTyped(e: TS.Expression): boolean {
    return this.isTextType(this.c.checker.getTypeAtLocation(e));
  }

  /** A text the script has, as the program's: one of the table, or — with name() or color() in it — one the game fills in. */
  private literalText(value: string, at: TS.Node): TextExpr {
    if (hasTextMark(value)) return this.mark<TextExpr>({ kind: "template", parts: mergeText(textParts(value)), at: this.at(at), label: this.label(at) }, at);
    // A character past U+FFFF is two of JavaScript's and one here, and the game draws a dark square for each (played 2026-09-19).
    if ([...value].some((ch) => ch.codePointAt(0)! > 0xffff)) this.emit({ kind: "remark", short: "a character the game cannot draw", text: "This text holds a character past U+FFFF (an emoji, a rare ideograph). StarCraft draws a dark square in its place, and where JavaScript counts it as two characters a program counts it as one.", at: this.at(at) }, at);
    return { kind: "text", text: value };
  }

  /** Parts as the text they are: one written out when nothing of the program is in them, the text itself when it is the only part. */
  private textFrom(parts: TextPart[], at: TS.Node): TextExpr {
    const merged = mergeText(parts);
    if (merged.length === 0) return { kind: "text", text: "" };
    if (merged.length === 1 && merged[0].kind === "text") return { kind: "text", text: merged[0].text };
    if (merged.length === 1 && merged[0].kind === "value") return merged[0].text;
    return this.mark<TextExpr>({ kind: "template", parts: merged, at: this.at(at), label: this.label(at) }, at);
  }

  /** A text as the parts of a larger one. */
  private partsOf(t: TextExpr): TextPart[] {
    return t.kind === "text" ? (t.text ? [{ kind: "text", text: t.text }] : []) : t.kind === "template" ? t.parts : [{ kind: "value", text: t }];
  }

  /** How each text variable met so far is kept, for `textHasId`. */
  private readonly textKinds = new Map<string, "id" | "made">();
  private keptAs = (id: string) => this.textKinds.get(id);

  /** A list of texts the script has, as the table a program looks one up in: once a list. */
  private textTable(list: unknown[], at: TS.Expression): ArrayDecl | null {
    let a = this.tables.get(list);
    if (a) return a;
    if (list.length < 1 || list.length > MAX_ARRAY) { this.c.error(at, `A list a program looks a text up in has 1 to ${MAX_ARRAY} entries (got ${list.length}).`); return null; }
    const texts = list as string[];
    if (texts.some((t) => hasTextMark(t))) { this.c.error(at, "A text in this list has name() or color() in it, which the game fills in when it is shown: such a text is written where it is used, not looked up."); return null; }
    a = this.newArray(at.getText(this.body.sf).replace(/\s+/g, " "), "number", texts.length, this.at(at), { shared: true, values: texts.map((_, i) => i), texts });
    this.tables.set(list, a);
    return a;
  }

  /** Whether a text will have an id whatever happens in the game: written out, picked between two that are, looked up in a list the script has, or a variable kept that way. */
  private hasId(expr: TS.Expression): boolean {
    const { ts } = this;
    const e = this.unwrap(expr);
    let h: Hoisted | undefined;
    // Asked before the walk reaches the expression: one that cannot be worked out yet is simply not known to have an id.
    try { h = this.evaluate(e); } catch { return false; }
    if (h) return !isGameValue(h.value) && (typeof h.value === "number" || typeof h.value === "boolean" || (typeof h.value === "string" && !hasTextMark(h.value)));
    if (ts.isConditionalExpression(e)) return this.hasId(e.whenTrue) && this.hasId(e.whenFalse);
    if (ts.isElementAccessExpression(e)) {
      let list: Hoisted | undefined;
      try { list = this.evaluate(e.expression); } catch { return false; }
      return !!list && Array.isArray(list.value) && list.value.length > 0 && list.value.every((v) => typeof v === "string" && !hasTextMark(v));
    }
    const b = this.bindingOf(e);
    return b?.kind === "textOf" || (b?.kind === "var" && b.v.kind === "text" && b.v.text === "id");
  }

  /**
   * How a text variable is kept: as the id of a text of the built map's table when everything it is ever given has one —
   * its first value and every `=` in the body — and as a text that is made otherwise (`+=` makes one). `isTarget` says
   * whether the left of an assignment is this variable.
   */
  /** Whether a declared variable is handed to a call anywhere in the body, as itself (`f(x)`). */
  private handedToCall(decl: TS.Node): boolean {
    const { ts } = this;
    if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) return false;
    let found = false;
    const walk = (n: TS.Node) => {
      if (found) return;
      if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && n.arguments?.some((a) => ts.isIdentifier(a) && declarationOf(ts, this.c.checker, a) === decl)) { found = true; return; }
      if (ts.isJsxAttribute(n) && n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression && ts.isIdentifier(n.initializer.expression) && declarationOf(ts, this.c.checker, n.initializer.expression) === decl) { found = true; return; }
      ts.forEachChild(n, walk);
    };
    walk(this.body.plan.root);
    return found;
  }

  private textKept(initializer: TS.Expression | undefined, isTarget: (left: TS.Expression) => boolean, also?: TS.Node): "id" | "made" {
    const { ts } = this;
    if (initializer && !this.hasId(initializer)) return "made";
    let made = false;
    const walk = (n: TS.Node) => {
      if (made) return;
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && isTarget(this.unwrap(n.left))) {
        // What a parameter is (`this.value = v`) is known only at a call: made, which takes any text.
        if (n.operatorToken.kind !== ts.SyntaxKind.EqualsToken || !this.hasId(n.right) || (ts.isIdentifier(this.unwrap(n.right)) && ts.isParameter(declarationOf(ts, this.c.checker, this.unwrap(n.right) as TS.Identifier) ?? n))) made = true;
      }
      ts.forEachChild(n, walk);
    };
    walk(this.body.plan.body);
    if (also && !made) walk(also);
    // A field of a class made while the class's own body is walked: what the program gives it counts as well.
    if (!made && this.body !== this.main) {
      const was = this.body;
      this.body = this.main;
      try { walk(this.main.plan.body); } finally { this.body = was; }
    }
    return made ? "made" : "id";
  }

  /** Whether a name after a dot is the member `prop`: the checker may have a symbol of its own for it at each use, with the one declaration. */
  private isMember(name: TS.Node, prop: TS.Symbol): boolean {
    const found = this.c.checker.getSymbolAtLocation(name);
    return found === prop || (!!found?.valueDeclaration && found.valueDeclaration === prop.valueDeclaration);
  }

  /** A text variable with its first value. */
  private declareText(name: string, initializer: TS.Expression, keptAs: "id" | "made", where: At, at: TS.Node, extra: { temp?: boolean } = {}): VarDecl {
    const v = this.newVar(name, "text", where, { text: keptAs, ...extra });
    const value = this.text(initializer);
    const fits = !value || keptAs === "made" || textHasId(value, this.keptAs);
    if (!fits) this.c.error(initializer, `${name} was set up to hold only text written in the script, but this text is built while the map is played. Declare it with text built at play time, such as let ${name} = String(…), and it is stored that way instead.`);
    this.emit({ kind: "declare", decl: v, init: value && fits ? value : { kind: "text", text: "" }, ...(value && fits ? {} : { failed: true }), at: this.at(at), label: this.label(at) }, at);
    if (!extra.temp) this.emit({ kind: "remark", short: keptAs === "id" ? "a text of the map" : "a text that is made", text: keptAs === "id"
      ? `${name} only ever holds texts written in the script, so it is kept as the text's number in the built map's string table: assigning it and comparing it cost what a number's do, and any action's text takes it.`
      : `${name} holds a text made while the map is played: its characters are in a block of the memory the programs' arrays and texts share, which ${name} owns — assigning it copies them, and what it held before goes back. At most ${TEXT_BYTES.toLocaleString("en-US")} bytes.`, at: this.at(at) }, at);
    return v;
  }

  /** A number where a text's characters are counted from: inside 0 … the text's length, a place below zero counted from the end when `fromEnd`. */
  private placeIn(of: TextExpr, index: NumExpr, fromEnd: boolean, at: TS.Node): NumExpr {
    const length: NumExpr = this.mark<NumExpr>({ kind: "textLength", of, at: this.at(at), label: this.label(at) }, at);
    if (index.kind === "const") {
      if (index.value >= 0) return index;
      if (!fromEnd) return num(0);
      return this.mark<NumExpr>({ kind: "intrinsic", name: "max", args: [this.mark<NumExpr>({ kind: "binary", op: "+", left: length, right: index, at: this.at(at), label: this.label(at) }, at), num(0)], at: this.at(at), label: this.label(at) }, at);
    }
    const [first, i] = this.twice(index, at);
    const inside = (x: NumExpr) => this.mark<NumExpr>({ kind: "intrinsic", name: "max", args: [x, num(0)], at: this.at(at), label: this.label(at) }, at);
    if (!fromEnd) return inside(first);
    const back = this.mark<NumExpr>({ kind: "intrinsic", name: "max", args: [this.mark<NumExpr>({ kind: "binary", op: "+", left: length, right: i, at: this.at(at), label: this.label(at) }, at), num(0)], at: this.at(at), label: this.label(at) }, at);
    return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: "<", left: first, right: num(0), at: this.at(at), label: this.label(at) }, whenTrue: back, whenFalse: inside(i), at: this.at(at), label: this.label(at) }, at);
  }

  /**
   * Whether a part of a text is worked out where it stands, not ahead of its statement: in a loop's condition, which is
   * worked out again every turn, and in a statement that does something besides (a call, `i++`) — which may stand to its
   * left, or be on a side of a `?:` that is not taken.
   */
  private staysPut(at: TS.Node): boolean {
    const top = this.topOf(at);
    if (this.testOf(at)) return true;
    // (What an assignment writes, it writes last.)
    return this.ts.isBinaryExpression(top) && isAssignment(this.ts, top) ? this.does(top.left) || this.does(top.right) : this.does(top);
  }

  /** The whole expression of a statement (or of an arrow function) that something stands in. */
  private topOf(at: TS.Node): TS.Node {
    const { ts } = this;
    let top = at;
    while (top.parent && !ts.isStatement(top.parent) && !ts.isFunctionLike(top.parent)) top = top.parent;
    return top;
  }

  /** The loop something stands in the test of, which is worked out again every turn. */
  private testOf(at: TS.Node): TS.IterationStatement | undefined {
    const { ts } = this;
    const top = this.topOf(at), s = top.parent;
    if (!s) return undefined;
    if (ts.isWhileStatement(s) || ts.isDoStatement(s)) return s.expression === top ? s : undefined;
    return ts.isForStatement(s) && s.condition === top ? s : undefined;
  }

  /**
   * Whether something is the first thing its statement works out, once each time the statement is reached: what it needs
   * done first may then stand ahead of the statement. Not so in a loop's test, on a side of `?:`, `&&`, `||` or `??`, or
   * to the right of anything.
   */
  private leads(at: TS.Node): boolean {
    const { ts } = this;
    for (let n = at; ; n = n.parent) {
      const p = n.parent;
      if (!p || ts.isStatement(p) || ts.isFunctionLike(p)) return !this.testOf(at);
      if (ts.isVariableDeclaration(p)) return true;
      if (ts.isBinaryExpression(p) ? (isAssignment(ts, p) ? p.right === n && ts.isIdentifier(p.left) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken : p.left === n)
        : ts.isConditionalExpression(p) ? p.condition === n
          : ts.isCallExpression(p) ? p.expression === n || (p.arguments[0] === n && ts.isIdentifier(p.expression))
            : ts.isTemplateExpression(p) ? p.templateSpans[0] === n
              : ts.isTemplateSpan(p) || ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) ? p.expression === n
                : ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isPrefixUnaryExpression(p)) continue;
      return false;
    }
  }

  /** A text or a number whose working out takes statements of its own, `made`: they and it in a call of its own, which stands where the value does. */
  private ownCall(name: string, kind: "text", at: TS.Node, made: () => TextExpr | null): TextExpr | null;
  private ownCall(name: string, kind: "number", at: TS.Node, made: () => NumExpr | null, width?: object): NumExpr | null;
  private ownCall(name: string, kind: "text" | "number", at: TS.Node, made: () => TextExpr | NumExpr | null, width: object = {}): TextExpr | NumExpr | null {
    const where = { at: this.at(at), label: this.label(at) };
    let value: TextExpr | NumExpr | null = null;
    const body = this.collect(() => {
      value = made();
      if (value) this.emit({ kind: "return", value, ...where }, at);
    });
    if (!value) return null;
    const decl = this.newVar(name, kind, where.at, { temp: true, ...(kind === "text" ? { text: "made" as const } : width) });
    if (kind === "text") this.textKinds.set(decl.id, "made");
    const call = { name, ...where, params: [], result: { decl, kind }, body };
    return this.mark<TextExpr | NumExpr>(kind === "text" ? { kind: "textCall", call } : { kind: "call", call }, at);
  }

  /**
   * Whether a value may be another once `by` has run: a variable it reads is assigned in there, or in a function while
   * something there calls one. What cannot be followed (a parameter, a field, a cell) may be.
   */
  private changes(by: readonly TS.Node[], value: TS.Expression): boolean {
    const { ts } = this;
    const e = this.unwrap(value);
    if (this.evaluate(e)) return false;
    if (!ts.isIdentifier(e)) return ts.isElementAccessExpression(e) || ts.isPropertyAccessExpression(e) || this.does(e) || !!ts.forEachChild(e, (c) => (ts.isExpression(c) && this.changes(by, c)) || undefined);
    const decl = declarationOf(ts, this.c.checker, e);
    if (!decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) return true;
    const names = (n: TS.Node): boolean => (ts.isIdentifier(n) ? declarationOf(ts, this.c.checker, n) === decl : !ts.isElementAccessExpression(n) && !ts.isPropertyAccessExpression(n) && !!ts.forEachChild(n, (c) => names(c) || undefined));
    const holds = (n: TS.Node, x: TS.Node) => n.getSourceFile() === x.getSourceFile() && n.pos <= x.pos && x.end <= n.end;
    const assigned = (n: TS.Node, inFunction: boolean): boolean => {
      if (!inFunction && ts.isBinaryExpression(n) && isAssignment(ts, n) && names(n.left)) return true;
      if (!inFunction && (ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && names(n.operand) && this.does(n)) return true;
      if (!inFunction && ts.isForOfStatement(n) && !ts.isVariableDeclarationList(n.initializer) && names(n.initializer)) return true;
      // (`inFunction`: only what is assigned in a function counts, one the variable is not declared in — nor the program
      // `by` is in, which nothing calls.)
      const out = inFunction && ts.isFunctionLike(n) && !holds(n, decl) && !(holds(n, by[0]) && !ts.isFunctionDeclaration(n) && !this.within(n));
      return !!ts.forEachChild(n, (c) => assigned(c, inFunction && !out) || undefined);
    };
    if (by.some((n) => assigned(n, false))) return true;
    const waits = (n: TS.Node): boolean => !ts.isFunctionLike(n) && (ts.isAwaitExpression(n) || !!ts.forEachChild(n, (c) => waits(c) || undefined));
    if (this.functionAround(by[0]) !== this.functionAround(decl) && by.some(waits)) return assigned(decl.getSourceFile(), false);
    return by.some((n) => this.does(n, false)) && assigned(decl.getSourceFile(), true);
  }

  /** Whether something stands inside a function or a class. */
  private within(n: TS.Node): boolean {
    for (let p = n.parent; p; p = p.parent) if (this.ts.isFunctionLike(p) || this.ts.isClassLike(p)) return true;
    return false;
  }

  /** Whether working an expression out does something that shows: a call of a function (not a method of a text, nor Math's), an assignment, `i++`. `assigns` false: a call only (or a wait, or an accessor). */
  private does(n: TS.Node, assigns = true): boolean {
    const { ts } = this;
    if (ts.isFunctionLike(n)) return false;
    if (ts.isCallExpression(n)) {
      const f = n.expression;
      const plain = ts.isPropertyAccessExpression(f) ? this.isTextTyped(f.expression) || (ts.isIdentifier(f.expression) && /^(Math|Number)$/.test(f.expression.text) && this.isGlobal(f)) : ts.isIdentifier(f) && /^(String|Number|parseInt|isNaN|i32|u32)$/.test(f.text) && !this.gameDeclaration(f);
      if (!plain) return true;
    }
    if (ts.isNewExpression(n) || ts.isAwaitExpression(n) || ts.isYieldExpression(n) || ts.isTaggedTemplateExpression(n) || ts.isDeleteExpression(n)) return true;
    if (assigns && (ts.isPostfixUnaryExpression(n) || (ts.isPrefixUnaryExpression(n) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)))) return true;
    if (assigns && ts.isBinaryExpression(n) && isAssignment(ts, n)) return true;
    if (ts.isPropertyAccessExpression(n) && (this.c.checker.getSymbolAtLocation(n.name)?.flags ?? 0) & ts.SymbolFlags.Accessor) return true;
    return !!ts.forEachChild(n, (c) => this.does(c, assigns) || undefined);
  }

  /**
   * A number read more than once while one value is worked out: how it is read first, and how from then on. As `temp`
   * has it; or, where it is to stay (`staysPut`), worked out at the first reading, in a call of its own.
   */
  private twice(value: NumExpr, at: TS.Node): [NumExpr, NumExpr] {
    const plain = (x: NumExpr) => x.kind === "const" || x.kind === "var";
    if (plain(value) || !this.staysPut(at)) { const t = this.temp(value, at); return [t, t]; }
    if (value.kind === "binary" && (value.op === "+" || value.op === "-") && plain(value.left) && plain(value.right)) return [value, value];
    const where = { at: this.at(at), label: this.label(at) };
    const kept = this.newVar("(index)", "number", where.at, { temp: true }), decl = this.newVar("(index)", "number", where.at, { temp: true });
    const body: Stmt[] = [{ kind: "declare", decl: kept, init: value, ...where }, { kind: "return", value: varRef(kept), ...where }];
    return [this.mark<NumExpr>({ kind: "call", call: { name: "(index)", ...where, params: [], result: { decl, kind: "number" }, body } }, at), varRef(kept)];
  }

  /**
   * A text made from one that is looked at more than once, `made` from the text to look at. Where it is to stay
   * (`staysPut`) and that text (`source` in the script) is more than a variable, or a place in it (`places`) may change
   * it: all of it in a call of its own, with a copy of the text.
   */
  private fromText(given: TextExpr, source: TS.Expression, places: readonly TS.Expression[], at: TS.Node, made: (of: TextExpr) => TextExpr | null): TextExpr | null {
    const own = given.kind !== "text" && (given.kind !== "textVar" || (places.some((p) => this.does(p)) && this.changes(places, source))) && this.staysPut(at);
    if (!own) return made(this.textTemp(given, at));
    return this.ownCall("(part of a text)", "text", at, () => {
      const kept = given.kind === "textVar" && textHasId(given, this.keptAs) ? "id" as const : "made" as const;
      const copy = this.newVar("(text)", "text", this.at(at), { temp: true, text: kept });
      this.textKinds.set(copy.id, kept);
      this.emit({ kind: "declare", decl: copy, init: given, at: this.at(at), label: this.label(at) }, at);
      return made({ kind: "textVar", id: copy.id });
    });
  }

  /** `names.pop()`, `names.shift()`: the text it takes off, a copy — the row's own goes back with the row. Of an empty array it is no text, and nothing is read. */
  private takenText(e: TS.CallExpression, of: Texts, method: "pop" | "shift"): TextExpr {
    const where = { at: this.at(e), label: this.label(e) };
    const taken = this.newVar(method === "pop" ? "(popped)" : `(${of.name}.shift)`, "text", where.at, { temp: true, text: "made" });
    const length: NumExpr = { kind: "length", array: [...of.rows.fields.values()][0].id, at: where.at };
    const held = this.textAtCells(this.textAtIndex(of, method === "pop" ? { kind: "binary", op: "-", left: length, right: num(1), ...where } : num(0)), e);
    this.emit({ kind: "declare", decl: taken, init: this.mark<TextExpr>({ kind: "textTernary", cond: { kind: "compare", op: ">", left: length, right: num(0), ...where }, whenTrue: held, whenFalse: { kind: "text", text: "" }, ...where }, e), ...where }, e);
    if (method === "pop") this.recordsCall(e, of.rows, "pop"); else this.textsCall(e, of, "shift");
    return { kind: "textVar", id: taken.id };
  }

  /** A text whose working out takes statements of its own (`names.pop()`): they ahead of the statement when it is the first thing that does (`leads`), else in a call of its own. */
  private kept(at: TS.Node, made: () => TextExpr | null): TextExpr | null {
    return this.leads(at) || !this.staysPut(at) ? made() : this.ownCall("(taken)", "text", at, made);
  }

  /** A text that is looked at more than once while one value is worked out: itself when that costs nothing, else a temporary holding it. */
  private textTemp(t: TextExpr, at: TS.Node): TextExpr {
    if (t.kind === "text" || t.kind === "textVar") return t;
    // What is kept here is kept once, where the statement stands — and a loop's condition is worked out again every turn.
    if (this.inLoopCondition > 0) this.c.error(at, "This text is worked out through a value kept on the side, and a loop's condition is worked out again every turn: work it out in the loop's body (or before the loop) into a variable, and test that.");
    const v = this.newVar("(text)", "text", this.at(at), { temp: true, text: "made" });
    this.textKinds.set(v.id, "made");
    this.emit({ kind: "declare", decl: v, init: t, at: this.at(at), label: this.label(at) }, at);
    return { kind: "textVar", id: v.id };
  }

  /** The one character at a place, or nothing past either end: `s[i]`, `s.charAt(i)`, `s.at(i)`. */
  private characterAt(of: TextExpr, source: TS.Expression, index: TS.Expression, fromEnd: boolean, at: TS.Node): TextExpr | null {
    return this.fromText(of, source, [index], at, (held) => {
      const given = this.num(index);
      if (!given) return null;
      // A place below zero that is not counted from the end is past the start: nothing.
      if (!fromEnd && given.kind === "const" && given.value < 0) return { kind: "text", text: "" };
      const where = { at: this.at(at), label: this.label(at) };
      const slice = (start: NumExpr, again = start, inside = (x: NumExpr) => x): TextExpr => this.mark<TextExpr>({ kind: "textSlice", of: held, start: inside(start), end: inside(this.mark<NumExpr>({ kind: "binary", op: "+", left: again, right: num(1), ...where }, at)), ...where }, at);
      const [first, i] = this.twice(given, at);
      if (i.kind === "const" && i.value >= 0) return slice(i);
      if (fromEnd) return slice(...this.twice(this.placeInSigned(held, first, i, at), at));
      // (Worked out in the text's own order, the text before the place: both ends inside it.)
      if (first !== i) return slice(first, i, (x) => this.mark<NumExpr>({ kind: "intrinsic", name: "max", args: [x, num(0)], ...where }, at));
      return this.mark<TextExpr>({ kind: "textTernary", cond: { kind: "compare", op: "<", left: i, right: num(0), ...where }, whenTrue: { kind: "text", text: "" }, whenFalse: slice(i), ...where }, at);
    });
  }

  /** `at(i)`'s place: counted from the end when below zero, and past the end (so: nothing) when that is still below zero. */
  private placeInSigned(of: TextExpr, first: NumExpr, i: NumExpr, at: TS.Node): NumExpr {
    const length = this.mark<NumExpr>({ kind: "textLength", of, at: this.at(at), label: this.label(at) }, at);
    const back = this.mark<NumExpr>({ kind: "binary", op: "+", left: length, right: i, at: this.at(at), label: this.label(at) }, at);
    if (i.kind === "const" && i.value >= 0) return i;
    const whenBelow = this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: "<", left: back, right: num(0), at: this.at(at), label: this.label(at) }, whenTrue: length, whenFalse: back, at: this.at(at), label: this.label(at) }, at);
    if (i.kind === "const") return whenBelow;
    return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: "<", left: first, right: num(0), at: this.at(at), label: this.label(at) }, whenTrue: whenBelow, whenFalse: i, at: this.at(at), label: this.label(at) }, at);
  }

  private static readonly TEXT_METHODS = "slice, substring, at, charAt, indexOf, lastIndexOf, includes, startsWith, endsWith, padStart, padEnd, repeat, concat, trim, trimStart, trimEnd, replace, replaceAll, toUpperCase, toLowerCase, split, codePointAt, toString and length";

  /** A method of a text that gives a text. Null with a diagnostic. */
  private textCall(e: TS.CallExpression, receiver: TS.Expression, method: string): TextExpr | null {
    const args = e.arguments;
    const wants = (min: number, max: number, how: string): boolean => {
      if (args.length >= min && args.length <= max && !args.some((a) => this.ts.isSpreadElement(a))) return true;
      this.c.error(e, `${method}() takes ${how}.`);
      return false;
    };
    switch (method) {
      case "toString": case "valueOf": return wants(0, 0, "nothing") ? this.text(receiver) : null;
      case "concat": {
        const parts: TextPart[] = [];
        for (const x of [receiver, ...args]) { const p = this.textOf(x); if (!p) return null; parts.push(...p); }
        return this.textFrom(parts, e);
      }
      case "charAt": case "at": {
        if (!wants(1, 1, "the character's place")) return null;
        const of = this.text(receiver);
        return of ? this.characterAt(of, receiver, args[0], method === "at", e) : null;
      }
      case "slice": case "substring": {
        if (!wants(0, 2, "where to start and, optionally, where to stop")) return null;
        const given = this.text(receiver);
        if (!given) return null;
        if (args.length === 0) return given;
        return this.fromText(given, receiver, args, e, (of) => {
          const fromEnd = method === "slice";
          const a = this.num(args[0]);
          const b = args[1] ? this.num(args[1]) : undefined;
          if (!a || b === null) return null;
          let start = this.placeIn(of, a, fromEnd, e);
          let end = b ? this.placeIn(of, b, fromEnd, e) : undefined;
          if (method === "substring" && end) {
            // substring(5, 2) is substring(2, 5).
            const [s1, s] = this.twice(start, e), [t1, t] = this.twice(end, e);
            start = this.mark<NumExpr>({ kind: "intrinsic", name: "min", args: [s1, t1], at: this.at(e), label: this.label(e) }, e);
            end = this.mark<NumExpr>({ kind: "intrinsic", name: "max", args: [s, t], at: this.at(e), label: this.label(e) }, e);
          }
          return this.mark<TextExpr>({ kind: "textSlice", of, start, ...(end ? { end } : {}), at: this.at(e), label: this.label(e) }, e);
        });
      }
      case "padStart": case "padEnd": {
        if (!wants(1, 2, "the length and, optionally, what to fill with")) return null;
        const of = this.text(receiver);
        const width = this.num(args[0]);
        const fill = args[1] ? this.text(args[1]) : ({ kind: "text", text: " " } as TextExpr);
        if (!of || !width || !fill) return null;
        return this.mark<TextExpr>({ kind: "textPad", of, side: method === "padStart" ? "start" : "end", width, with: fill, at: this.at(e), label: this.label(e) }, e);
      }
      case "repeat": {
        if (!wants(1, 1, "how many times")) return null;
        const of = this.text(receiver);
        const count = this.num(args[0]);
        return of && count ? this.mark<TextExpr>({ kind: "textRepeat", of, count, at: this.at(e), label: this.label(e) }, e) : null;
      }
      case "trim": case "trimStart": case "trimEnd": {
        if (!wants(0, 0, "nothing")) return null;
        const of = this.text(receiver);
        return of ? this.textTrim(of, method === "trim" ? "both" : method === "trimStart" ? "start" : "end", e) : null;
      }
      case "replace": case "replaceAll": {
        if (!wants(2, 2, "the text to find and the text to put in its place")) return null;
        if (this.ts.isRegularExpressionLiteral(this.unwrap(args[0]))) { this.c.error(args[0], `In a program, ${method}() searches for plain text, not a regular expression: ${method}("a", "b").`); return null; }
        if (this.isFunctionType(this.c.checker.getTypeAtLocation(args[1]))) { this.c.error(args[1], `${method}() of a program puts a text in place of what it finds, not what a function gives.`); return null; }
        const of = this.text(receiver), find = this.text(args[0]), by = this.text(args[1]);
        return of && find && by ? this.textReplace(of, find, by, method === "replaceAll", e) : null;
      }
      case "toUpperCase": case "toLowerCase": case "toLocaleUpperCase": case "toLocaleLowerCase": {
        if (!wants(0, method.includes("Locale") ? 1 : 0, "nothing")) return null;
        const of = this.text(receiver);
        return of ? this.textCase(of, method.includes("Upper"), e) : null;
      }
      default:
        this.c.error(e, `Text in a program does not support ${method}(). It supports ${Structured.TEXT_METHODS}. Text fixed when the script is built (with nothing from the program in it) supports every JavaScript method.`);
        return null;
    }
  }

  /* ── The compiler's own functions over texts: trim, replace, case, lastIndexOf, split, parseInt ── */

  /** What writing IR by hand takes, for the compiler's own functions: at one place, under one label. */
  private irAt(e: TS.Node) {
    const at = this.at(e);
    const label = this.label(e);
    const n = (v: number): NumExpr => num(v);
    return {
      at, label, n,
      num: (name: string) => this.newVar(name, "number", at, { temp: true }),
      txt: (name: string) => this.newVar(name, "text", at, { temp: true, text: "made" }),
      ref: (v: VarDecl): NumExpr => varRef(v),
      tref: (v: VarDecl): TextExpr => ({ kind: "textVar", id: v.id }),
      declare: (decl: VarDecl, init: NumExpr | BoolExpr | UnitExpr | TextExpr): Stmt => ({ kind: "declare", decl, init, at, label }),
      set: (v: VarDecl, value: NumExpr): Stmt => ({ kind: "assign", target: v.id, value, at, label }),
      setText: (v: VarDecl, value: TextExpr): Stmt => ({ kind: "assignText", target: v.id, value, at, label }),
      add: (left: NumExpr, right: NumExpr): NumExpr => ({ kind: "binary", op: "+", left, right, at, label }),
      sub: (left: NumExpr, right: NumExpr): NumExpr => ({ kind: "binary", op: "-", left, right, at, label }),
      mul: (left: NumExpr, right: NumExpr): NumExpr => ({ kind: "binary", op: "*", left, right, at, label }),
      cmp: (op: CompareOp, left: NumExpr, right: NumExpr): BoolExpr => ({ kind: "compare", op, left, right, at, label }),
      and: (...items: BoolExpr[]): BoolExpr => ({ kind: "and", items }),
      or: (...items: BoolExpr[]): BoolExpr => ({ kind: "or", items }),
      not: (expr: BoolExpr): BoolExpr => ({ kind: "not", expr }),
      loop: (cond: BoolExpr, body: Stmt[]): Stmt => ({ kind: "while", cond, body, at, label }),
      when: (cond: BoolExpr, then: Stmt[], otherwise?: Stmt[]): Stmt => ({ kind: "if", cond, then, ...(otherwise ? { else: otherwise } : {}), at, label }),
      ret: (value?: NumExpr | BoolExpr | UnitExpr | TextExpr): Stmt => ({ kind: "return", ...(value ? { value } : {}), at, label }),
      brk: (): Stmt => ({ kind: "break", at, label }),
      len: (of: TextExpr): NumExpr => ({ kind: "textLength", of, at, label }),
      code: (of: TextExpr, index: NumExpr): NumExpr => ({ kind: "textCode", of, index, at, label }),
      find: (of: TextExpr, find: TextExpr, from?: NumExpr): NumExpr => ({ kind: "textIndexOf", of, find, ...(from ? { from } : {}), at, label }),
      slice: (of: TextExpr, start: NumExpr, end?: NumExpr): TextExpr => ({ kind: "textSlice", of, start, ...(end ? { end } : {}), at, label }),
      join: (...parts: TextExpr[]): TextExpr => ({ kind: "template", parts: parts.map((t): TextPart => ({ kind: "value", text: t })), at, label }),
      /** A call inlined where the value is: its parameters copies of what it is handed, its body, its result. */
      call: <K extends "number" | "boolean" | "text">(name: string, kind: K, params: [VarDecl, NumExpr | BoolExpr | TextExpr][], body: Stmt[]): Call =>
        ({ name, at, label, params: params.map(([decl, init]) => ({ decl, init, label })), result: { decl: this.newVar(`(${name})`, kind, at, { temp: true, ...(kind === "text" ? { text: "made" as const } : {}) }), kind }, body }),
    };
  }

  /** A space as `trim` takes one: a space, a tab, a line's end. */
  private isSpaceCode(c: NumExpr, b: ReturnType<Structured["irAt"]>): BoolExpr {
    return b.or(b.cmp("==", c, b.n(32)), b.cmp("==", c, b.n(9)), b.cmp("==", c, b.n(10)), b.cmp("==", c, b.n(13)), b.cmp("==", c, b.n(11)), b.cmp("==", c, b.n(12)));
  }

  /** `s.trim()`, `trimStart()`, `trimEnd()`: the characters between the spaces at either end. */
  private textTrim(of: TextExpr, side: "both" | "start" | "end", e: TS.Node): TextExpr {
    const b = this.irAt(e);
    const s = b.txt("(trimmed)"), len = b.num("(length)"), a = b.num("(start)"), z = b.num("(end)");
    const body: Stmt[] = [b.declare(len, b.len(b.tref(s))), b.declare(a, b.n(0)), b.declare(z, b.ref(len))];
    if (side !== "end") body.push(b.loop(b.and(b.cmp("<", b.ref(a), b.ref(len)), this.isSpaceCode(b.code(b.tref(s), b.ref(a)), b)), [b.set(a, b.add(b.ref(a), b.n(1)))]));
    if (side !== "start") body.push(b.loop(b.and(b.cmp(">", b.ref(z), b.ref(a)), this.isSpaceCode(b.code(b.tref(s), b.sub(b.ref(z), b.n(1))), b)), [b.set(z, b.sub(b.ref(z), b.n(1)))]));
    body.push(b.ret(b.slice(b.tref(s), b.ref(a), b.ref(z))));
    return this.mark<TextExpr>({ kind: "textCall", call: b.call(`${side === "both" ? "trim" : side === "start" ? "trimStart" : "trimEnd"}`, "text", [[s, of]], body) }, e);
  }

  /** `s.replace(find, by)`: the first match, if any, by the other text; `replaceAll`, every one, left to right, none overlapping. An empty `find` matches before every character (and at the end), as JavaScript's does. */
  private textReplace(of: TextExpr, find: TextExpr, by: TextExpr, all: boolean, e: TS.Node): TextExpr {
    const b = this.irAt(e);
    const s = b.txt("(text)"), f = b.txt("(find)"), r = b.txt("(by)"), out = b.txt("(replaced)");
    const fl = b.num("(length found)"), i = b.num("(found at)"), from = b.num("(from)");
    const body: Stmt[] = [b.declare(fl, b.len(b.tref(f))), b.declare(i, b.find(b.tref(s), b.tref(f)))];
    if (!all) {
      body.push(b.when(b.cmp("<", b.ref(i), b.n(0)), [b.ret(b.tref(s))]));
      body.push(b.ret(b.join(b.slice(b.tref(s), b.n(0), b.ref(i)), b.tref(r), b.slice(b.tref(s), b.add(b.ref(i), b.ref(fl))))));
    } else {
      const n = b.num("(length)"), k = b.num("(place)");
      body.push(b.declare(out, { kind: "text", text: "" }), b.declare(from, b.n(0)));
      // Nothing to find: the other text before every character, and at the end.
      body.push(b.when(b.cmp("==", b.ref(fl), b.n(0)), [
        b.declare(n, b.len(b.tref(s))), b.declare(k, b.n(0)),
        b.loop(b.cmp("<", b.ref(k), b.ref(n)), [b.setText(out, b.join(b.tref(out), b.tref(r), b.slice(b.tref(s), b.ref(k), b.add(b.ref(k), b.n(1))))), b.set(k, b.add(b.ref(k), b.n(1)))]),
        b.ret(b.join(b.tref(out), b.tref(r))),
      ]));
      body.push(b.loop(b.cmp(">=", b.ref(i), b.n(0)), [
        b.setText(out, b.join(b.tref(out), b.slice(b.tref(s), b.ref(from), b.ref(i)), b.tref(r))),
        b.set(from, b.add(b.ref(i), b.ref(fl))),
        b.set(i, b.find(b.tref(s), b.tref(f), b.ref(from))),
      ]));
      body.push(b.ret(b.join(b.tref(out), b.slice(b.tref(s), b.ref(from)))));
    }
    return this.mark<TextExpr>({ kind: "textCall", call: b.call(all ? "replaceAll" : "replace", "text", [[s, of], [f, find], [r, by]], body) }, e);
  }

  /** `toUpperCase()` / `toLowerCase()`: the letters A to Z, a to z changed; every other character as it is. */
  private textCase(of: TextExpr, upper: boolean, e: TS.Node): TextExpr {
    const b = this.irAt(e);
    const s = b.txt("(text)"), out = b.txt("(changed)"), n = b.num("(length)"), k = b.num("(place)"), c = b.num("(character)");
    const [lo, hi] = upper ? [97, 122] : [65, 90];
    const body: Stmt[] = [
      b.declare(out, { kind: "text", text: "" }), b.declare(n, b.len(b.tref(s))), b.declare(k, b.n(0)),
      b.loop(b.cmp("<", b.ref(k), b.ref(n)), [
        b.declare(c, b.code(b.tref(s), b.ref(k))),
        b.when(b.and(b.cmp(">=", b.ref(c), b.n(lo)), b.cmp("<=", b.ref(c), b.n(hi))),
          [b.setText(out, b.join(b.tref(out), b.slice({ kind: "text", text: upper ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ" : "abcdefghijklmnopqrstuvwxyz" }, b.sub(b.ref(c), b.n(lo)), b.sub(b.ref(c), b.n(lo - 1)))))],
          [b.setText(out, b.join(b.tref(out), b.slice(b.tref(s), b.ref(k), b.add(b.ref(k), b.n(1)))))]),
        b.set(k, b.add(b.ref(k), b.n(1))),
      ]),
      b.ret(b.tref(out)),
    ];
    return this.mark<TextExpr>({ kind: "textCall", call: b.call(upper ? "toUpperCase" : "toLowerCase", "text", [[s, of]], body) }, e);
  }

  /** `s.lastIndexOf(find)`: the place of the last match, or −1. */
  private textLastIndexOf(of: TextExpr, find: TextExpr, e: TS.Node): NumExpr {
    const b = this.irAt(e);
    const s = b.txt("(text)"), f = b.txt("(find)"), i = b.num("(found at)"), last = b.num("(last)");
    const body: Stmt[] = [
      b.declare(last, b.n(-1)), b.declare(i, b.find(b.tref(s), b.tref(f))),
      // Nothing to find is found at the end.
      b.when(b.cmp("==", b.len(b.tref(f)), b.n(0)), [b.ret(b.len(b.tref(s)))]),
      b.loop(b.cmp(">=", b.ref(i), b.n(0)), [b.set(last, b.ref(i)), b.set(i, b.find(b.tref(s), b.tref(f), b.add(b.ref(i), b.n(1))))]),
      b.ret(b.ref(last)),
    ];
    return this.mark<NumExpr>({ kind: "call", call: b.call("lastIndexOf", "number", [[s, of], [f, find]], body) }, e);
  }

  /**
   * `parseInt(s)`, `parseInt(s, radix)`, `Number(s)`, `Number.parseInt(s)`: the whole number a text starts with, after
   * any spaces and a sign. `digits`: whether it had any — what `isNaN(parseInt(s))` asks, where JavaScript would give
   * NaN; a number of a program is always one, and a text with no digits gives 0.
   */
  private parsedNumber(of: TextExpr, radix: number, digits: boolean, e: TS.Node): Call {
    const b = this.irAt(e);
    const s = b.txt("(text)"), n = b.num("(length)"), i = b.num("(place)"), neg = b.num("(minus)"), v = b.num("(value)"), c = b.num("(character)"), d = b.num("(digit)"), count = b.num("(digits)");
    const code = () => b.code(b.tref(s), b.ref(i));
    const step = b.set(i, b.add(b.ref(i), b.n(1)));
    const letters: Stmt[] = radix > 10
      ? [b.when(b.and(b.cmp(">=", b.ref(c), b.n(97)), b.cmp("<=", b.ref(c), b.n(122))), [b.set(d, b.sub(b.ref(c), b.n(87)))],
        [b.when(b.and(b.cmp(">=", b.ref(c), b.n(65)), b.cmp("<=", b.ref(c), b.n(90))), [b.set(d, b.sub(b.ref(c), b.n(55)))])])]
      : [];
    const body: Stmt[] = [
      b.declare(n, b.len(b.tref(s))), b.declare(i, b.n(0)), b.declare(neg, b.n(0)), b.declare(v, b.n(0)), b.declare(count, b.n(0)),
      b.loop(b.and(b.cmp("<", b.ref(i), b.ref(n)), this.isSpaceCode(code(), b)), [step]),
      b.when(b.cmp("<", b.ref(i), b.ref(n)), [
        b.declare(c, code()),
        b.when(b.cmp("==", b.ref(c), b.n(45)), [b.set(neg, b.n(1)), step], [b.when(b.cmp("==", b.ref(c), b.n(43)), [step])]),
      ]),
      b.loop(b.cmp("<", b.ref(i), b.ref(n)), [
        b.declare(c, code()),
        b.declare(d, b.n(99)),
        b.when(b.and(b.cmp(">=", b.ref(c), b.n(48)), b.cmp("<=", b.ref(c), b.n(57))), [b.set(d, b.sub(b.ref(c), b.n(48)))], letters.length ? letters : undefined),
        b.when(b.cmp(">=", b.ref(d), b.n(radix)), [b.brk()]),
        b.set(v, b.add(b.mul(b.ref(v), b.n(radix)), b.ref(d))),
        b.set(count, b.add(b.ref(count), b.n(1))),
        step,
      ]),
      digits ? b.ret(b.cmp("==", b.ref(count), b.n(0))) : b.ret({ kind: "ternary", cond: b.cmp("==", b.ref(neg), b.n(1)), whenTrue: { kind: "unary", op: "-", expr: b.ref(v), at: b.at }, whenFalse: b.ref(v), at: b.at, label: b.label }),
    ];
    return b.call(digits ? "isNaN(parseInt)" : "parseInt", digits ? "boolean" : "number", [[s, of]], body);
  }

  /** `parseInt(s)` / `Number(s)` of a text of the program, or `isNaN(…)` of one: undefined when the call is not one. */
  private parseCall(e: TS.CallExpression, digits: boolean): Call | null | undefined {
    const { ts } = this;
    const callee = this.unwrap(e.expression);
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Number" ? `Number.${callee.name.text}` : "";
    if (!["parseInt", "Number", "Number.parseInt"].includes(name) || !this.isGlobal(callee) || !e.arguments[0] || !this.isTextTyped(e.arguments[0]) || this.evaluate(e.arguments[0])) return undefined;
    let radix = 10;
    if (e.arguments[1]) {
      const r = this.evaluate(e.arguments[1]);
      if (!r || typeof r.value !== "number" || !Number.isInteger(r.value) || r.value < 2 || r.value > 36) { this.c.error(e.arguments[1], "parseInt()'s radix is a whole number from 2 to 36 the script knows when it is built."); return null; }
      radix = r.value;
    }
    const of = this.text(e.arguments[0]);
    return of ? this.parsedNumber(of, radix, digits, e) : null;
  }

  /** Whether a name is JavaScript's own (declared in its library), not the script's or TrigScript's. */
  private isGlobal(e: TS.Expression): boolean {
    const decl = this.c.checker.getSymbolAtLocation(this.ts.isPropertyAccessExpression(e) ? e.expression : e)?.declarations?.[0];
    const sf = decl?.getSourceFile();
    return !!sf && (sf.hasNoDefaultLib || /(^|\/)lib(\.[^/]*)?\.d\.ts$/.test(sf.fileName));
  }

  /**
   * A text of the program: one written out, a variable, a template or texts joined with `+`, `c ? a : b`, a method that
   * gives a text, `String(n)`, a function's result, a text looked up in a list the script has. Null, with a diagnostic.
   */
  private text(expr: TS.Expression): TextExpr | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) return this.jsx(e);
    const h = this.evaluate(expr);
    if (h && !isGameValue(h.value)) {
      const v = h.value;
      if (typeof v === "string") return this.literalText(v, e);
      if (typeof v === "number" || typeof v === "boolean") return { kind: "text", text: String(v) };
      this.c.error(e, `Expected a text, got ${describe(v)}.`);
      return null;
    }
    // `NAMES[team]`: the text of the field the team is.
    const picked = this.fieldAtText(e);
    if (picked === null) return null;
    if (picked) {
      const at = this.at(e), label = this.label(e);
      const textOfField = (b: Binding): TextExpr | null => {
        if (b.kind === "value" && typeof b.value === "string") return this.literalText(b.value, e);
        if (b.kind === "var" && b.v.kind === "text") return { kind: "textVar", id: b.v.id };
        if (b.kind === "textAt" || b.kind === "textOf") return this.textAtCells(b, e);
        if (b.kind === "maybe") return this.maybeText(b, e);
        this.c.error(e, `Expected a text in every field ${e.getText(this.body.sf)} may be.`);
        return null;
      };
      return this.pickField<TextExpr>(picked, textOfField, (cond, whenTrue, whenFalse) => ({ kind: "textTernary", cond, whenTrue, whenFalse, at, label }));
    }
    const got = ts.isCallExpression(e) ? this.methodCall(e) : this.getterCall(e);
    if (got !== undefined) {
      if (got && got.result?.kind !== "text") { const parts = this.textOf(e); return parts ? this.textFrom(parts, e) : null; }
      return got ? this.mark<TextExpr>({ kind: "textCall", call: got }, e) : null;
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const of = this.bindingOf(e.expression.expression);
      if (of?.kind === "texts" && e.expression.name.text === "join") return this.textsJoin(e, of);
      if (of?.kind === "texts" && e.expression.name.text === "at") {
        if (e.arguments.length !== 1) { this.c.error(e, "at() takes one index; a negative index counts from the end."); return null; }
        return this.kept(e, () => {
          const i = this.num(e.arguments[0]);
          return i ? this.textAtCells(this.textAtIndex(of, this.temp(this.fromEnd(i, { kind: "length", array: [...of.rows.fields.values()][0].id, at: this.at(e) }, e), e)), e) : null;
        });
      }
      const taking = e.expression.name.text;
      if (of?.kind === "texts" && (taking === "pop" || taking === "shift") && !e.arguments.length) return this.kept(e, () => this.takenText(e, of, taking));
      if (e.expression.name.text === "join" && (of?.kind === "array" || (!of && this.listMadeHere(e.expression.expression)))) {
        const list = of ?? this.listOf(e.expression.expression);
        return list?.kind === "array" ? this.arrayJoin(e, list.a) : null;
      }
    }
    if (ts.isElementAccessExpression(e) && ts.isCallExpression(this.unwrap(e.expression)) && this.isSplit(this.unwrap(e.expression) as TS.CallExpression)) {
      // `s.split(",")[1]`: the piece at that place.
      const split = this.unwrap(e.expression) as TS.CallExpression;
      const place = e.argumentExpression;
      const piece = (pieces: Texts | null, ahead: boolean) => {
        const i = pieces ? this.num(place) : null;
        return pieces && i ? this.textAtCells(this.textAtIndex(pieces, ahead ? this.temp(i, e) : i), e) : null;
      };
      if (!this.splitAhead(split, e)) return this.ownCall("(split)", "text", e, () => piece(this.splitTexts(split, "(split)", e), true));
      // The pieces ahead; the place too where nothing stands before it, else where it is read.
      const pieces = this.splitTexts(split, "(split)", e);
      if (this.leads(e) || !this.staysPut(e)) return piece(pieces, true);
      return this.does(place) ? this.ownCall("(split)", "text", e, () => piece(pieces, true)) : piece(pieces, false);
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const b = this.bindingOf(e);
      if (b?.kind === "textAt" || b?.kind === "textOf") return this.textAtCells(b, e);
      if (b?.kind === "maybe") return this.maybeText(b, e);
      if (b?.kind === "var" && b.v.kind === "text") return { kind: "textVar", id: b.v.id };
      if (b?.kind === "var") { const parts = this.textOf(e); return parts ? this.textFrom(parts, e) : null; }
    }
    if (ts.isTemplateExpression(e) || (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
      const parts = this.textOf(e);
      return parts ? this.textFrom(parts, e) : null;
    }
    if (ts.isConditionalExpression(e)) {
      const known = this.knownCondition(e.condition);
      if (known !== undefined) return this.text(known ? e.whenTrue : e.whenFalse);
      const cond = this.bool(e.condition);
      const whenTrue = this.text(e.whenTrue);
      const whenFalse = this.text(e.whenFalse);
      return whenTrue && whenFalse ? this.mark<TextExpr>({ kind: "textTernary", cond, whenTrue, whenFalse, at: this.at(e), label: this.label(e) }, e) : null;
    }
    if (ts.isElementAccessExpression(e)) {
      // `titles[level]`: a list of texts the script has, the place the program's.
      const list = this.evaluate(e.expression);
      if (list && Array.isArray(list.value)) {
        if (!list.value.every((v) => typeof v === "string")) { this.c.error(e.expression, "A list a program looks a text up in holds texts only."); return null; }
        const table = this.textTable(list.value, e.expression);
        const index = table ? this.num(e.argumentExpression) : null;
        return table && index ? this.mark<TextExpr>({ kind: "textOf", array: table.id, index, at: this.at(e) }, e) : null;
      }
      if (this.isTextTyped(e.expression)) {
        const of = this.text(e.expression);
        return of ? this.characterAt(of, e.expression, e.argumentExpression, false, e) : null;
      }
    }
    if (ts.isCallExpression(e)) {
      if (ts.isIdentifier(e.expression) && e.expression.text === "String" && !this.gameDeclaration(e.expression)) {
        if (e.arguments.length !== 1) { this.c.error(e, "String() takes the value to write out."); return null; }
        const parts = this.textOf(e.arguments[0]);
        return parts ? this.textFrom(parts, e) : null;
      }
      if (ts.isPropertyAccessExpression(e.expression)) {
        const receiver = e.expression.expression;
        if (this.isTextTyped(receiver)) return this.textCall(e, receiver, e.expression.name.text);
        // `n.toString()`: the number's digits.
        if (e.expression.name.text === "toString" && e.arguments.length === 0) { const parts = this.textOf(receiver); return parts ? this.textFrom(parts, e) : null; }
      }
      const user = this.userCall(e);
      if (user === null) return null;
      let call: Call | undefined = user;
      if (!call) {
        const callee = this.evaluate(e.expression)?.value;
        if (isGameFunction(callee)) call = this.gameCall(e, callee);
        else if (!ts.isIdentifier(e.expression) || !this.gameDeclaration(e.expression)) { this.notConstant(e, "A call's arguments"); return null; }
      }
      if (!call) return null;
      if (call.result?.kind !== "text") { this.c.error(e, "This function does not return a text."); return null; }
      return this.mark<TextExpr>({ kind: "textCall", call }, e);
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return this.textOr(e.left, () => this.text(e.right), e);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      // `s || "none"`: the other text when this one is empty.
      const missing = this.maybeOf(e.left);
      const given = missing ? this.valueText(missing.value, e.left) : this.text(e.left);
      return given && this.fromText(given, e.left, [], e, (of) => {
        const other = this.text(e.right);
        return other && this.mark<TextExpr>({ kind: "textTernary", cond: { kind: "textCompare", op: "!=", left: of, right: { kind: "text", text: "" }, at: this.at(e), label: this.label(e) }, whenTrue: of, whenFalse: other, at: this.at(e), label: this.label(e) }, e);
      });
    }
    this.c.error(e, "Expected a text: one written out, a text variable, a template, or a method of one.");
    return null;
  }

  /**
   * `s[i] ?? other`, `s.at(i) ?? other` of a text, and of a list of them: the other text for a place past either end,
   * where JavaScript has undefined (`at` counts one below zero from the end). `names.pop() ?? other`: when the list was
   * empty. Any other text is never undefined. `e`: the place it stands, which says whether it is reached (`leads`): of
   * `a ?? names.pop() ?? other`, and of a side of a `?:`, its own.
   */
  private textOr(given: TS.Expression, other: () => TextExpr | null, e: TS.Expression): TextExpr | null {
    const { ts } = this;
    const left = this.unwrap(given);
    const known = this.evaluate(left);
    if (known && (known.value === undefined || known.value === null)) return other();
    if (ts.isBinaryExpression(left) && left.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return this.textOr(left.left, () => this.textOr(left.right, other, left.right), left);
    const where = { at: this.at(e), label: this.label(e) };
    if (ts.isConditionalExpression(left)) {
      const known = this.knownCondition(left.condition);
      if (known !== undefined) return this.textOr(known ? left.whenTrue : left.whenFalse, other, e);
      const cond = this.bool(left.condition), whenTrue = this.textOr(left.whenTrue, other, left.whenTrue), whenFalse = this.textOr(left.whenFalse, other, left.whenFalse);
      return whenTrue && whenFalse && this.mark<TextExpr>({ kind: "textTernary", cond, whenTrue, whenFalse, ...where }, e);
    }
    const held = ts.isIdentifier(left) || ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left) ? this.bindingOf(left) : undefined;
    if (held?.kind === "maybe") {
      const both = this.bothOf(held, e), cond = this.thereIn(left, both, e), whenTrue = this.valueText(both.value, left), whenFalse = whenTrue && other();
      return whenTrue && whenFalse && this.mark<TextExpr>({ kind: "textTernary", cond, whenTrue, whenFalse, ...where }, e);
    }
    // `t?.name ?? "nobody"` of a row find() gave: the other text when there was none.
    const truth = this.foundBase(left);
    if (truth) {
      const whenTrue = this.text(left), whenFalse = whenTrue && other();
      return whenTrue && whenFalse && this.mark<TextExpr>({ kind: "textTernary", cond: boolRef(truth), whenTrue, whenFalse, ...where }, e);
    }
    const called = ts.isCallExpression(left) && ts.isPropertyAccessExpression(left.expression) ? { on: left.expression.expression, method: left.expression.name.text, args: left.arguments } : undefined;
    const fromEnd = called?.method === "at" && called.args.length === 1;
    const [source, index] = fromEnd ? [called.on, called.args[0]] : ts.isElementAccessExpression(left) ? [left.expression, left.argumentExpression] : [];
    if (source && index) {
      const chosen = (length: NumExpr, one: (place: NumExpr) => TextExpr): TextExpr | null => {
        const i0 = this.num(index);
        if (!i0) return null;
        const [i1, i] = this.twice(i0, e);
        const [first, place] = !fromEnd ? [i1, i] : this.twice(this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: "<", left: i1, right: num(0), ...where }, whenTrue: this.mark<NumExpr>({ kind: "binary", op: "+", left: length, right: i, ...where }, e), whenFalse: i, ...where }, e), e);
        const inside: BoolExpr = { kind: "and", items: [{ kind: "compare", op: ">=", left: first, right: num(0), ...where }, { kind: "compare", op: "<", left: place, right: length, ...where }] };
        const whenFalse = other();
        return whenFalse && this.mark<TextExpr>({ kind: "textTernary", cond: inside, whenTrue: one(place), whenFalse, ...where }, e);
      };
      if (this.isTextTyped(source)) {
        const text = this.text(source);
        return text && this.fromText(text, source, [index], e, (of) => chosen(this.mark<NumExpr>({ kind: "textLength", of, ...where }, e),
          (place) => this.mark<TextExpr>({ kind: "textSlice", of, start: place, end: this.mark<NumExpr>({ kind: "binary", op: "+", left: place, right: num(1), ...where }, e), ...where }, e)));
      }
      const known = this.evaluate(source)?.value;
      if (Array.isArray(known) && known.length && known.every((v) => typeof v === "string") && !this.evaluate(left)) {
        const table = this.textTable(known, source);
        return table && chosen(num(known.length), (place) => this.mark<TextExpr>({ kind: "textOf", array: table.id, index: place, at: where.at }, e));
      }
      const split = this.unwrap(source), listed = this.bindingOf(source);
      const cut = ts.isCallExpression(split) && this.isSplit(split) ? split : undefined;
      if (cut || listed?.kind === "texts") {
        const pick = () => {
          const list = cut ? this.splitTexts(cut, "(split)", e) : listed as Texts;
          return list && chosen({ kind: "length", array: [...list.rows.fields.values()][0].id, at: where.at }, (place) => this.textAtCells(this.textAtIndex(list, place), e));
        };
        return cut || this.does(index) ? this.kept(e, pick) : pick();
      }
    }
    const popped = called && /^(pop|shift)$/.test(called.method) && !called.args.length ? this.bindingOf(called.on) : undefined;
    if (popped?.kind === "texts") return this.kept(e, () => {
      const before = this.temp({ kind: "length", array: [...popped.rows.fields.values()][0].id, at: where.at }, e, true);
      const last = this.takenText(left as TS.CallExpression, popped, called!.method as "pop" | "shift");
      const whenFalse = other();
      return whenFalse && this.mark<TextExpr>({ kind: "textTernary", cond: { kind: "compare", op: ">", left: before, right: num(0), ...where }, whenTrue: last, whenFalse, ...where }, e);
    });
    return this.text(given);
  }

  /** `s = value`, `s += more` for a text variable. */
  private assignText(e: TS.BinaryExpression, target: VarDecl, op: TS.SyntaxKind) {
    const { ts } = this;
    let value: TextExpr | null;
    if (op === ts.SyntaxKind.EqualsToken) value = this.text(e.right);
    else if (op === ts.SyntaxKind.PlusEqualsToken) { const more = this.textOf(e.right); value = more ? this.textFrom([{ kind: "value", text: { kind: "textVar", id: target.id } }, ...more], e) : null; }
    else { this.c.error(e, "A text takes = and += only."); return; }
    if (!value) return;
    if (target.text === "id" && !textHasId(value, this.keptAs)) { this.c.error(e.right, `${target.name} was set up to hold only text written in the script, but this text is built while the map is played. Declare it with text built at play time, such as let ${target.name} = String(…), and it is stored that way instead.`); return; }
    this.emit({ kind: "assignText", target: target.id, value, at: this.at(e), label: this.label(e) }, e);
  }

  /** A method of a text that gives a number: `indexOf`, `codePointAt`. Undefined when the call is not one. */
  private textNumber(e: TS.CallExpression): NumExpr | null | undefined {
    const { ts } = this;
    if (!ts.isPropertyAccessExpression(e.expression) || !this.isTextTyped(e.expression.expression)) return undefined;
    const method = e.expression.name.text;
    if (method === "lastIndexOf") {
      if (e.arguments.length !== 1) { this.c.error(e, "lastIndexOf() of a program takes the text to find."); return null; }
      const of = this.text(e.expression.expression), find = this.text(e.arguments[0]);
      return of && find ? this.textLastIndexOf(of, find, e) : null;
    }
    if (method !== "indexOf" && method !== "codePointAt" && method !== "charCodeAt") return undefined;
    const of = this.text(e.expression.expression);
    if (!of) return null;
    if (method === "indexOf") {
      if (e.arguments.length < 1 || e.arguments.length > 2) { this.c.error(e, "indexOf() takes the text to find and, optionally, where to start."); return null; }
      const find = this.text(e.arguments[0]);
      const from = e.arguments[1] ? this.num(e.arguments[1]) : undefined;
      if (!find || from === null) return null;
      return this.mark<NumExpr>({ kind: "textIndexOf", of, find, ...(from ? { from: this.mark<NumExpr>({ kind: "intrinsic", name: "max", args: [from, num(0)], at: this.at(e), label: this.label(e) }, e) } : {}), at: this.at(e), label: this.label(e) }, e);
    }
    if (e.arguments.length !== 1) { this.c.error(e, `${method}() takes the character's place.`); return null; }
    const index = this.num(e.arguments[0]);
    return index ? this.mark<NumExpr>({ kind: "textCode", of, index, at: this.at(e), label: this.label(e) }, e) : null;
  }

  /** A condition over texts: two compared, `startsWith` / `endsWith` / `includes`, a text tested as one (it is not empty). Undefined when the expression is none of those. */
  private textCondition(e: TS.Expression): BoolExpr | undefined {
    const { ts } = this;
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && this.isTextTyped(e.expression.expression)) {
      const test = e.expression.name.text;
      if (test !== "startsWith" && test !== "endsWith" && test !== "includes") return undefined;
      if (e.arguments.length !== 1) { this.c.error(e, `${test}() takes the text to look for.`); return FALSE; }
      const of = this.text(e.expression.expression);
      const find = this.text(e.arguments[0]);
      return of && find ? this.mark<BoolExpr>({ kind: "textTest", test, of, find, at: this.at(e), label: this.label(e) }, e) : FALSE;
    }
    // (One that may be missing, a field of a table's row, is there and not empty: `boolInner` asks both.)
    if (this.maybeOf(e)) return undefined;
    if (this.isTextTyped(e) && !ts.isBinaryExpression(e) || (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken && this.isTextTyped(e))) {
      // `if (s)`: the text is not empty.
      const of = this.text(e);
      return of ? this.mark<BoolExpr>({ kind: "textCompare", op: "!=", left: of, right: { kind: "text", text: "" }, at: this.at(e), label: this.label(e) }, e) : FALSE;
    }
    return undefined;
  }

  /**
   * A text with the program's values in it, as parts: a template literal, texts joined with +,
   * and in them numbers of the program (their digits), name(p), color(p) and anything known
   * when the script is built. Null, with a diagnostic, when a piece is none of those.
   */
  private textOf(expr: TS.Expression): TextPart[] | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    const h = this.evaluate(expr);
    if (h && !isGameValue(h.value)) {
      const v = h.value;
      if (typeof v === "string") return textParts(v);
      if (typeof v === "number" || typeof v === "boolean") return [{ kind: "text", text: String(v) }];
      this.c.error(e, `Expected text or a number, got ${describe(v)}.`);
      return null;
    }
    if (ts.isTemplateExpression(e)) {
      const out: TextPart[] = e.head.text ? [{ kind: "text", text: e.head.text }] : [];
      for (const span of e.templateSpans) {
        const part = this.textOf(span.expression);
        if (!part) return null;
        out.push(...part);
        if (span.literal.text) out.push({ kind: "text", text: span.literal.text });
      }
      return out;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken && this.isText(e)) {
      const l = this.textOf(e.left);
      const r = this.textOf(e.right);
      return l && r ? [...l, ...r] : null;
    }
    // A variable of the program holds its own kind, whatever TypeScript has narrowed its name to.
    const held = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) ? this.bindingOf(e) : undefined;
    const ownKind = held?.kind === "var" && held.v.kind !== "text";
    if (this.isTextTyped(e) && !ownKind) { const t = this.text(e); return t ? this.partsOf(t) : null; }
    // A text held where the type says more (a component's `children`, typed `Children`): the text it holds.
    const heldText = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? this.bindingOf(e) : undefined;
    if (heldText?.kind === "var" && heldText.v.kind === "text") return [{ kind: "value", text: { kind: "textVar", id: heldText.v.id } }];
    // `${e}`, String(e) of an error a catch took: "RangeError: too far", as JavaScript writes one.
    const bound = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? this.bindingOf(e) : undefined;
    const caught = bound && this.caughtRecords.get(bound);
    if (caught) {
      const name = this.caughtField(caught, "name"), message = this.caughtField(caught, "message");
      if (name?.kind !== "var" || message?.kind !== "var") return null;
      return [{ kind: "value", text: this.errorText({ kind: "textVar", id: name.v.id }, { kind: "textVar", id: message.v.id }, this.at(e), this.label(e)) }];
    }
    // `${flag}`, String(flag): "true" or "false", as JavaScript writes one.
    if (this.kindOf(this.c.checker.getTypeAtLocation(e)) === "boolean") {
      const at = this.at(e), label = this.label(e);
      return [{ kind: "value", text: { kind: "textTernary", cond: this.boolValue(e), whenTrue: { kind: "text", text: "true" }, whenFalse: { kind: "text", text: "false" }, at, label } }];
    }
    const value = this.num(e);
    return value ? [{ kind: "number", expr: value }] : null;
  }

  private isText(e: TS.Expression): boolean {
    return this.isTextTyped(e);
  }

  /** `print(text, { to: P2, position: "center" })` with the program's values in the text. */
  private printStatement(e: TS.CallExpression) {
    if (e.arguments.length < 1 || e.arguments.length > 2) { this.c.error(e, "print() takes the text and, optionally, { to, position }."); return; }
    let to = CURRENT_PLAYER;
    let position: "chat" | "center" = "chat";
    if (e.arguments[1]) {
      const h = this.evaluate(e.arguments[1]);
      if (!h) { this.notConstant(e.arguments[1], "print()'s options"); return; }
      // The library checks the options: print("", options) is the same call without the text.
      const probe = (this.evaluate(e.expression)!.value as (...a: unknown[]) => unknown)("", h.value);
      if (!isPrint(probe)) return;
      to = probe.to;
      position = probe.position;
    }
    const parts = this.textOf(e.arguments[0]);
    if (parts) this.emitPrint(parts, to, position, e);
  }

  /** `centerLocation(locations.Cursor, at.x, at.y)`: the location known when the script is built, the point the program's. */
  private centerLocation(e: TS.CallExpression) {
    if (e.arguments.length !== 3 && e.arguments.length !== 5) { this.c.error(e, "centerLocation() takes the location and the point, and a width and a height to size it too: centerLocation(locations.Cursor, x, y) or centerLocation(locations.Cursor, x, y, 32, 32)."); return; }
    const h = this.evaluate(e.arguments[0]);
    if (!h || isGameValue(h.value)) { this.notConstant(e.arguments[0], "The location"); return; }
    const location = h.value;
    if (typeof location !== "number" || !Number.isInteger(location) || location < 1 || location > 255 || location === 64) { this.c.error(e.arguments[0], "centerLocation() takes one of locations.*, which is moved (not Anywhere)."); return; }
    const x = this.num(e.arguments[1]);
    const y = this.num(e.arguments[2]);
    const width = e.arguments.length === 5 ? this.num(e.arguments[3]) : undefined;
    const height = e.arguments.length === 5 ? this.num(e.arguments[4]) : undefined;
    if (e.arguments.length === 5 && (!width || !height)) return;
    const size = width && height ? { size: { width, height } } : {};
    if (x && y) this.emit({ kind: "centerLocation", location, x, y, ...size, at: this.at(e), label: this.label(e) }, e);
  }

  /** `sleep(…)`, or `nextFrame()` — which is `sleep(frames(1))`, said the way a frame loop reads. */
  private isSleep(e: TS.CallExpression): boolean {
    return this.isLibraryCall(e, "sleep") || this.isLibraryCall(e, "nextFrame");
  }

  /** `sleep(seconds(2))`: the duration is a build-time value; what it makes of it is the target's. */
  private sleepStatement(call: TS.CallExpression) {
    if (this.inCallback > 0) { this.c.error(call, "sleep() inside a function given to an array method: the method is one loop within the frame. A for…of over the same list can sleep between its turns."); return; }
    if (this.isLibraryCall(call, "nextFrame")) {
      if (call.arguments.length) { this.c.error(call, "nextFrame() takes nothing: await nextFrame(); waits for the next frame."); return; }
      this.emit({ kind: "sleep", cycles: 1, at: this.at(call), label: this.label(call) }, call);
      return;
    }
    if (call.arguments.length !== 1) { this.c.error(call, "sleep() takes one duration: sleep(seconds(2)), sleep(minutes(1)) or sleep(frames(5))."); return; }
    const h = this.evaluate(call.arguments[0]);
    if (!h) { this.variableSleep(call, call.arguments[0]); return; }
    if (!isDuration(h.value)) { this.c.error(call.arguments[0], `sleep() takes a duration from seconds(), minutes() or frames(), got ${describe(h.value)}.`); return; }
    const d = h.value;
    this.emit({ kind: "sleep", ...(d.cycles !== undefined ? { cycles: d.cycles } : {}), ...(d.ms !== undefined ? { ms: d.ms } : {}), at: this.at(call), label: this.label(call) }, call);
  }

  /**
   * `sleep(frames(n))`, `sleep(seconds(t))` of a number the game holds: a frame at a time, counted down — the frame after
   * at the least, as a duration known when the script is built waits. Twenty-four frames a second.
   */
  private variableSleep(call: TS.CallExpression, arg: TS.Expression) {
    const { ts } = this;
    const e = this.unwrap(arg);
    const unit = ts.isCallExpression(e) && e.arguments.length === 1 ? ["frames", "cycles", "seconds", "minutes"].find((n) => this.isLibraryCall(e, n)) : undefined;
    if (!unit || !ts.isCallExpression(e)) { this.notConstant(arg, "A duration"); return; }
    if (unit === "seconds" && this.widthOf(this.c.checker.getTypeAtLocation(e.arguments[0])).fixed) { this.c.error(e.arguments[0], "seconds() needs a number known when the script is built. For a value the game holds, use frames: sleep(frames(n)), 24 frames a second."); return; }
    const n = this.num(e.arguments[0]);
    if (!n) return;
    const at = this.at(call), label = this.label(call);
    const frames: NumExpr = unit === "seconds" ? { kind: "binary", op: "*", left: n, right: num(24), at, label } : unit === "minutes" ? { kind: "binary", op: "*", left: n, right: num(1440), at, label } : n;
    const left = this.newVar("(frames left)", "number", at);
    this.emit({ kind: "declare", decl: left, init: frames, at, label }, call);
    this.emit({ kind: "do", body: [
      { kind: "sleep", cycles: 1, at, label },
      { kind: "assign", target: left.id, value: { kind: "binary", op: "-", left: varRef(left), right: num(1), at, label }, at, label },
    ], cond: { kind: "compare", op: ">", left: varRef(left), right: num(0), at, label }, condLabel: label, at, label }, call);
  }

  /** `await until(() => condition)`: the program waits, asking again every frame, until the condition holds — not at all when it holds now. */
  private untilStatement(call: TS.CallExpression) {
    const { ts } = this;
    if (this.inCallback > 0) { this.c.error(call, "until() inside a function given to an array method: the method is one loop within the frame. A for…of over the same list can await between its turns."); return; }
    if (call.arguments.length !== 1) { this.c.error(call, "until() takes a function that answers true or false: await until(() => countUnits(P8, units.ZergZergling) === 0)."); return; }
    const arg = call.arguments[0];
    const fn = this.unwrap(arg);
    let cond: BoolExpr | null;
    if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) cond = this.predicate(arg, "until", [], call);
    else if (isCondition(this.evaluate(arg)?.value)) cond = this.bool(arg);
    else { this.c.error(arg, "until() takes a function, which is asked again every frame: until(() => …). A condition — until(bring(…)) — is asked again on its own."); return; }
    if (!cond) return;
    const at = this.at(call), label = this.label(call);
    this.emit({ kind: "while", cond: { kind: "not", expr: cond }, body: [{ kind: "sleep", cycles: 1, at, label }], at, label }, call);
  }

  /** `await sync(player, value)` (B5): one value, as a number. Several are taken apart where they are awaited (`syncValues`). */
  private syncValue(e: TS.CallExpression): NumExpr | null {
    if (e.arguments.length > 2) { this.c.error(e, "sync() of several values gives one for each: take them apart where it is awaited — const [x, y] = await sync(P1, a, b)."); return null; }
    const out = this.syncValues(e);
    return out ? varRef(out[0]) : null;
  }

  /**
   * `await sync(player, value, …)` (B5): `syncSend` for each value on the same frame — on every computer its slot's
   * arrival cleared, on the player's own the value put to be sent — then, a frame at a time, each value caught on the
   * frame it arrives (MSQC's cell holds it for that frame only) until all have come, or the player is no person or has
   * left (0 for what has not come). The values may be `Local` ones; what comes back is not. A variable for each.
   */
  private syncValues(e: TS.CallExpression): VarDecl[] | null {
    const { ts } = this;
    let up: TS.Node = e.parent;
    while (ts.isParenthesizedExpression(up)) up = up.parent;
    if (!ts.isAwaitExpression(up)) { this.c.error(e, "sync() gives a promise: await it where it is assigned — const x = await sync(P1, local.camera.x)."); return null; }
    let host: TS.Node = up.parent;
    while (ts.isParenthesizedExpression(host)) host = host.parent;
    const assigned = ts.isVariableDeclaration(host) || ts.isExpressionStatement(host) || (ts.isBinaryExpression(host) && host.operatorToken.kind === ts.SyntaxKind.EqualsToken);
    if (!assigned) { this.c.error(e, "sync() waits, and its value is kept where it is awaited: const x = await sync(P1, local.camera.x), or x = await sync(…) on a line of its own."); return null; }
    if (!this.inAsync(e)) { this.c.error(e, "sync() waits, and a program waits in an async function: program(async () => { … await sync(P1, local.camera.x); … })."); return null; }
    if (this.inCallback > 0) { this.c.error(e, "sync() inside a function given to an array method: the method is one loop within the frame. A for…of over the same list can await between its turns."); return null; }
    if (e.arguments.length < 2 || e.arguments.length > 5) { this.c.error(e, "sync() takes the player whose values they are and one to four values: await sync(P1, local.camera.x), const [x, y] = await sync(P1, a, b)."); return null; }
    const who = this.evaluate(e.arguments[0])?.value;
    if (typeof who !== "number" || !Number.isInteger(who) || (who !== CURRENT_PLAYER && (who < 0 || who >= 8))) { this.c.error(e.arguments[0], "sync() sends from one player's computer: P1 … P8, or CurrentPlayer, known when the script is built."); return null; }
    const values: NumExpr[] = [];
    for (const a of e.arguments.slice(1)) { const v = this.num(a); if (!v) return null; values.push(v); }
    const at = this.at(e), label = this.label(e);
    const slots = values.map(() => this.syncSlots++);
    // All sent on this frame: read here, together, and on their way together.
    slots.forEach((slot, i) => this.emit({ kind: "syncSend", slot, player: who, value: values[i], at, label }, e));
    const arrived = (slot: number): NumExpr => ({ kind: "input", input: { source: "sync", slot, player: who }, at, label });
    // Nothing yet is 0 (cleared by syncSend) or 0xFFFFFFFF (MSQC's cell on a frame with nothing, as the chat's): read
    // signed, anything below 1 or past what val carries.
    const came = (slot: number): BoolExpr => ({ kind: "and", items: [
      { kind: "compare", op: ">=", left: arrived(slot), right: num(1), at, label },
      { kind: "compare", op: "<=", left: arrived(slot), right: num(1048575), at, label },
    ] });
    const out = slots.map((_, i) => this.newVar(values.length > 1 ? `(synced ${i + 1})` : "(synced)", "number", at));
    const got = slots.map((_, i) => this.newVar(`(sync ${i + 1} came)`, "boolean", at, { temp: true }));
    out.forEach((v, i) => { this.emit({ kind: "declare", decl: v, init: num(0), at, label }, e); this.emit({ kind: "declare", decl: got[i], init: FALSE, at, label }, e); });
    const latch = (): Stmt[] => slots.map((slot, i) => ({ kind: "if", cond: came(slot), then: [
      { kind: "assign", target: out[i].id, value: { kind: "binary", op: "-", left: arrived(slot), right: num(1), at, label }, at, label },
      { kind: "assignBool", target: got[i].id, value: TRUE, at, label },
    ], at, label }));
    const fact = (f: "slot" | "left"): NumExpr => ({ kind: "read", read: { source: "player", fact: f, player: who }, at, label });
    const waiting: BoolExpr = { kind: "and", items: [
      { kind: "or", items: got.map((g) => ({ kind: "not", expr: { kind: "var", id: g.id } }) as BoolExpr) },
      { kind: "compare", op: "==", left: fact("slot"), right: num(2), at, label },
      { kind: "compare", op: "!=", left: fact("left"), right: num(1), at, label },
    ] };
    for (const st of latch()) this.emit(st, e);
    this.emit({ kind: "while", cond: waiting, body: [{ kind: "sleep", cycles: 1, at, label }, ...latch()], at, label }, e);
    return out;
  }

  /** `local.selectionCount` (B5): this computer's selection slots that hold a unit, counted. */
  private selectionCount(e: TS.Expression): NumExpr {
    const at = this.at(e), label = this.label(e);
    let sum: NumExpr | null = null;
    for (let i = 0; i < 12; i++) {
      const cell: NumExpr = { kind: "tableRead", cell: { name: `local.selection[${i}]`, base: SELECTION_ADDRESS + i * 4, stride: 0, index: 0, width: 4 }, at, label };
      const one: NumExpr = { kind: "ternary", cond: { kind: "compare", op: "!=", left: cell, right: num(0), at, label }, whenTrue: num(1), whenFalse: num(0), at, label };
      sum = sum ? { kind: "binary", op: "+", left: sum, right: one, at, label } : one;
    }
    return this.mark<NumExpr>(sum!, e);
  }

  /**
   * `select(player, units)` (B5): what the player has selected becomes these units, at their computer and in the orders
   * every computer runs for them — a unit, or a list of up to twelve written out.
   */
  private selectStatement(e: TS.CallExpression) {
    const { ts } = this;
    if (e.arguments.length !== 2) { this.c.error(e, "select() takes the player and what they will have selected: select(P1, u) or select(P1, [a, b])."); return; }
    const who = this.evaluate(e.arguments[0])?.value;
    if (typeof who !== "number" || !Number.isInteger(who) || (who !== CURRENT_PLAYER && (who < 0 || who >= 8))) { this.c.error(e.arguments[0], "select() is for one player: P1 … P8, or CurrentPlayer, known when the script is built."); return; }
    const given = this.unwrap(e.arguments[1]);
    const written = ts.isArrayLiteralExpression(given) ? [...given.elements] : [given];
    if (written.length < 1 || written.length > 12) { this.c.error(given, "A player has one to twelve units selected: select(P1, [a, b, c])."); return; }
    const units: UnitExpr[] = [];
    for (const w of written) {
      if (ts.isSpreadElement(w)) { this.c.error(w, "select() takes the units written out: select(P1, [a, b]), up to twelve."); return; }
      const u = this.unitExpr(w);
      if (!u) return;
      units.push(u);
    }
    this.emit({ kind: "select", player: who, units, at: this.at(e), label: this.label(e) }, e);
  }

  /** `Promise.all(…)`, `Promise.race(…)`, `Promise.any(…)`: which one, when the call is one of the language's own Promise. */
  private promiseCall(e: TS.Expression): "all" | "race" | "any" | undefined {
    const { ts } = this;
    if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression) || !ts.isIdentifier(e.expression.expression) || e.expression.expression.text !== "Promise") return undefined;
    if (this.gameDeclaration(e.expression.expression)) return undefined;
    const name = e.expression.name.text;
    return name === "all" || name === "race" || name === "any" ? name : undefined;
  }

  /** Whether an expression's type is a promise: what an async function, sleep(), until() and Promise.all give. */
  private isPromise(e: TS.Expression): boolean {
    const type = this.c.checker.getTypeAtLocation(e);
    return this.awaited(type) !== type;
  }

  /** Whether a node is inside an async function: `program(async () => …)`, an `async function`, an async arrow called where it is written. */
  private inAsync(node: TS.Node): boolean {
    const { ts } = this;
    for (let n = node.parent; n; n = n.parent) if (ts.isFunctionLike(n)) return !!ts.getModifiers(n as TS.FunctionLikeDeclaration)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    // A listener at the top of a file is a program of its own, and an async one.
    return ts.isExpressionStatement(this.body.plan.root);
  }

  /** A promise as a statement on its own: in a program, what is not awaited never runs beside it. */
  private notAwaited(e: TS.CallExpression) {
    const text = e.getText();
    const mode = this.promiseCall(e);
    const what = this.isSleep(e) ? "sleep()" : this.isLibraryCall(e, "until") ? "until()" : mode ? `Promise.${mode}()` : `${this.unwrap(e.expression).getText()}()`;
    if (this.inAsync(e)) this.c.error(e, `${what} gives a promise, and nothing waits for it here: await ${text}${mode || what === "sleep()" || what === "until()" ? "" : ` — or, to leave it running beside the program, start(${text})`}.`);
    else this.c.error(e, `${what} waits, and a program waits in an async function: program(async () => { … await ${text}; … }).`);
  }

  /**
   * What is awaited, as statements of the program — or of a branch, inside Promise.all / race: sleep(), until(), an async
   * call, an async arrow called where it is written, a Promise.all / race inside another, `….then(() => value)`. `into`:
   * the result of a race, which the branch sets as it ends.
   */
  private task(expr: TS.Expression, into?: { decl: VarDecl; kind: "number" | "boolean" }) {
    const { ts } = this;
    const e = this.unwrap(expr);
    const valueless = (what: string) => { if (into) this.c.error(e, `${what} gives no value, and the value of this item is kept: give it one with .then(() => …).`); };
    const keep = (call: Call | undefined, node: TS.Node) => {
      if (!call) return;
      this.emit({ kind: "call", call, at: call.at, label: call.label }, node);
      if (!into) return;
      if (!call.result || call.result.kind !== into.kind) { this.c.error(node, `This item gives ${call.result ? `a ${call.result.kind}` : "no value"}, and what is kept from it is a ${into.kind}.`); return; }
      const value = { kind: "var" as const, id: call.result.decl.id };
      this.emit(into.kind === "number" ? { kind: "assign", target: into.decl.id, value, at: call.at, label: call.label } : { kind: "assignBool", target: into.decl.id, value, at: call.at, label: call.label }, node);
    };
    if (this.isTaskType(this.c.checker.getTypeAtLocation(e))) {
      // `await t`, `await start(…)`: until the task has ended — and, when it ended on an error (B4), that error thrown here.
      const t = this.num(e);
      if (!t) return;
      const at = this.at(e), label = this.label(e);
      const h = this.newVar("(awaited)", "number", at);
      this.emit({ kind: "declare", decl: h, init: t, at, label }, e);
      const site = { h, watch: { kind: "block", body: [], at } as Stmt & { kind: "block" }, check: { kind: "block", body: [], at } as Stmt & { kind: "block" }, at, label };
      this.awaitedTasks.push(site);
      this.emit(site.watch, e);
      this.emit({ kind: "while", cond: { kind: "running", task: varRef(h), at }, body: [{ kind: "sleep", cycles: 1, at, label }], at, label }, e);
      this.emit(site.check, e);
      valueless("A task");
      return;
    }
    if (ts.isCallExpression(e)) {
      if (this.isSleep(e)) { this.sleepStatement(e); valueless("sleep()"); return; }
      if (this.isLibraryCall(e, "until")) { this.untilStatement(e); valueless("until()"); return; }
      if (this.isLibraryCall(e, "sync")) { this.syncValues(e); return; }
      const mode = this.promiseCall(e);
      if (mode) {
        if (mode === "all") valueless("Promise.all()");
        this.parallel(e, mode, mode === "all" ? undefined : into);
        return;
      }
      if (ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "then" && this.isPromise(e.expression.expression)) {
        if (e.arguments.length !== 1) { this.c.error(e, ".then() takes one function: sleep(seconds(90)).then(() => false)."); return; }
        const fn = this.unwrap(e.arguments[0]);
        if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && fn.parameters.length) {
          // `wave(n).then((cleared) => …)`: what the promise gives, in a variable the function's parameter is.
          const before = e.expression.expression;
          const kind = this.kindOf(this.c.checker.getTypeAtLocation(before));
          if (fn.parameters.length > 1 || (kind !== "number" && kind !== "boolean")) { this.c.error(fn, `The function given to .then() takes what the promise gives${kind ? "" : ", and this one gives nothing"}: wave(n).then((cleared) => …), for a promise of a number or a boolean.`); return; }
          const at = this.at(before), label = this.label(before);
          const value = this.newVar(`(${fn.parameters[0].name.getText()})`, kind, at, kind === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(before)) : {});
          this.emit({ kind: "declare", decl: value, init: kind === "number" ? num(0) : FALSE, at, label }, before);
          this.task(before, { decl: value, kind });
          keep(this.callback(e.arguments[0], "then", [{ kind: "var", v: value }], into?.kind ?? "any", e), e);
          return;
        }
        this.task(e.expression.expression);
        keep(this.callback(e.arguments[0], "then", [], into?.kind ?? "any", e), e);
        return;
      }
      const callee = this.unwrap(e.expression);
      if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) {
        if (e.arguments.length || callee.parameters.length) { this.c.error(e, "An async arrow called where it is written takes nothing: (async () => { … })()."); return; }
        keep(this.callback(e.expression, "an async function", [], into?.kind ?? "any", e, true), e);
        return;
      }
    }
    if (into) {
      const value = into.kind === "number" ? this.num(expr) : this.boolValue(expr);
      if (!value) return;
      const at = this.at(e), label = this.label(e);
      this.emit(into.kind === "number" ? { kind: "assign", target: into.decl.id, value: value as NumExpr, at, label } : { kind: "assignBool", target: into.decl.id, value: value as BoolExpr, at, label }, e);
      return;
    }
    this.expressionStatement(expr, true);
  }

  /**
   * `await Promise.all([…])` / `race` / `any`: each item a branch of its own, side by side (`parallel` in the IR). Nothing in
   * a program fails, so the first branch to end is the first to succeed, and `any` is a race.
   */
  private parallel(call: TS.CallExpression, mode: "all" | "race" | "any", into?: { decl: VarDecl; kind: "number" | "boolean" }, intos?: ({ decl: VarDecl; kind: "number" | "boolean" } | undefined)[]) {
    const { ts } = this;
    const name = `Promise.${mode}`;
    if (this.inCallback > 0) { this.c.error(call, `${name}() inside a function given to an array method: the method is one loop within the frame.`); return; }
    const list = call.arguments.length === 1 ? this.unwrap(call.arguments[0]) : undefined;
    if (!list || !ts.isArrayLiteralExpression(list)) { this.c.error(call, `${name}() takes a list written where it is called: ${name}([wave(1), sleep(seconds(90))]).`); return; }
    if (!list.elements.length) { this.c.error(list, mode === "all" ? "Promise.all([]) has nothing to wait for." : `${name}([]) never ends.`); return; }
    if (intos && intos.length > list.elements.length) { this.c.error(call, `Promise.all() here has ${list.elements.length} item${list.elements.length === 1 ? "" : "s"}, so it gives ${list.elements.length} value${list.elements.length === 1 ? "" : "s"}, not ${intos.length}.`); return; }
    const branches: Stmt[][] = [];
    for (const [i, el] of list.elements.entries()) {
      if (ts.isSpreadElement(el) || ts.isOmittedExpression(el)) { this.c.error(el, `Each item of ${name}() is written out: what runs side by side is settled when the script is built.`); return; }
      branches.push(this.collect(() => this.task(el, intos ? intos[i] : into)));
    }
    this.emit({ kind: "parallel", mode: mode === "all" ? "all" : "race", branches, at: this.at(call), label: this.label(call) }, call);
  }

  /** `const [a, b] = await Promise.all([…])`: each name the value of its branch, which the branch sets as it ends. */
  private allValues(pattern: TS.ArrayBindingPattern, call: TS.CallExpression, d: TS.VariableDeclaration) {
    const { ts } = this;
    const intos: ({ decl: VarDecl; kind: "number" | "boolean" } | undefined)[] = [];
    const from: Binding[] = [];
    for (const el of pattern.elements) {
      if (ts.isOmittedExpression(el)) { intos.push(undefined); from.push({ kind: "value", value: undefined }); continue; }
      if (el.dotDotDotToken || el.initializer || !ts.isIdentifier(el.name)) { this.c.error(el, "Each value of Promise.all() goes to a name of its own: const [a, b] = await Promise.all([…]), with a hole — [, b] — for one you do not keep."); return; }
      const type = this.c.checker.getTypeAtLocation(el.name);
      const kind = this.kindOf(type);
      if (kind !== "number" && kind !== "boolean") {
        const none = (type.flags & ts.TypeFlags.Void) !== 0;
        this.c.error(el, none ? `${el.name.text} would be void: its item gives no value. Give it one with .then(() => …), or leave a hole for it — [, b].` : `${el.name.text} would be ${this.c.checker.typeToString(type)}: what Promise.all() gives a name here is a number or a boolean.`);
        return;
      }
      const at = this.at(el), label = this.label(el);
      const v = this.newVar(el.name.text, kind, at, kind === "number" ? this.widthOf(type) : {});
      this.emit({ kind: "declare", decl: v, init: kind === "number" ? num(0) : FALSE, at, label }, el);
      intos.push({ decl: v, kind });
      from.push({ kind: "var", v });
    }
    this.parallel(call, "all", undefined, intos);
    this.bindPattern(pattern, d, from, this.scope);
  }

  /** `const first = await Promise.race([…])`: the value of the branch that ends first, in a variable of its own. */
  private raceValue(e: TS.CallExpression, kind: "number" | "boolean"): NumExpr | BoolExpr | null {
    const { ts } = this;
    const mode = this.promiseCall(e)!;
    if (mode === "all") { this.c.error(e, "Promise.all() gives a value for each item: take them apart where it is awaited — const [a, b] = await Promise.all([…])."); return null; }
    let up: TS.Node = e.parent;
    while (ts.isParenthesizedExpression(up)) up = up.parent;
    if (!ts.isAwaitExpression(up)) { this.c.error(e, `Promise.${mode}() gives a promise: await it — const v = await Promise.${mode}([…]).`); return null; }
    const at = this.at(e), label = this.label(e);
    const t = this.newVar(`(Promise.${mode} result)`, kind, at, { temp: true });
    this.emit({ kind: "declare", decl: t, init: kind === "number" ? num(0) : FALSE, at, label }, e);
    this.parallel(e, mode, { decl: t, kind });
    return kind === "number" ? varRef(t) : { kind: "var", id: t.id };
  }

  /** `start(…)`'s `{ max }`: how many of its tasks can run at once, 16 unless said. */
  private startMax(arg: TS.Expression | undefined): number | null {
    if (!arg) return TASK_MAX;
    const h = this.evaluate(arg);
    const max = h && typeof h.value === "object" && h.value !== null ? (h.value as { max?: unknown }).max : undefined;
    if (!h || (max !== undefined && (typeof max !== "number" || !Number.isInteger(max) || max < 1 || max > 255))) {
      this.c.error(arg, "start()'s options are written out, as { max: 40 }: how many of this start's tasks can run at once, a whole number from 1 to 255.");
      return null;
    }
    return (max as number | undefined) ?? TASK_MAX;
  }

  /** `start(task, options?)` as a statement, or into `handle` — the variable that takes the number the task is known by. */
  private startCall(call: TS.CallExpression, handle?: VarDecl) {
    if (call.arguments.length < 1 || call.arguments.length > 2) { this.c.error(call, "start() takes a task, and options if you like: start(wave(3)), start(async () => { … }, { max: 4 })."); return; }
    const max = this.startMax(call.arguments[1]);
    if (max === null) return;
    this.startTask(call.arguments[0], call, max, handle);
  }

  /** `const t = start(…)`: the task's number, in a variable of its own. */
  private startValue(e: TS.CallExpression): NumExpr {
    const at = this.at(e), label = this.label(e);
    const t = this.newVar("(task)", "number", at, { temp: true });
    this.emit({ kind: "declare", decl: t, init: num(0), at, label }, e);
    this.startCall(e, t);
    return varRef(t);
  }

  /**
   * A task, started here and left running (`start` in the IR): `start(wave(n))` — the async function's body inlined for
   * this start alone, its parameters copies of the arguments as they are now — or `start(async () => { … })`. The body's
   * variables and arrays are the task's: a cell for each of its slots, so tasks of the same start keep theirs apart.
   */
  private startTask(expr: TS.Expression, node: TS.Node, max: number, handle?: VarDecl) {
    // A task started from a function that runs within the frame (a listener's, a forEach's) waits in its own time.
    const within = this.inCallback;
    this.inCallback = 0;
    try { this.startTaskOf(expr, node, max, handle); } finally { this.inCallback = within; }
  }

  private startTaskOf(expr: TS.Expression, node: TS.Node, max: number, handle?: VarDecl) {
    const { ts } = this;
    const e = this.unwrap(expr);
    const task = ++this.taskCount;
    const refuse = () => this.c.error(e, `start() takes a call of an async function — start(wave(3)) — or an async function: start(async () => { … }). For anything else, start an async function that awaits it: start(async () => { await ${e.getText()}; }).`);
    let call: Call | undefined;
    const fn = ts.isCallExpression(e) ? this.unwrap(e.expression) : e;
    const arrow = ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) ? fn : undefined;
    const outer = this.handing, inCallback = this.inCallback;
    const handing: Handed[] = this.handing = [];
    // (Started from a function given to an array method, the task waits on its own: the method's loop does not.)
    this.inCallback = 0;
    try {
      if (arrow) {
        const params: Call["params"] = [];
        const own = this.ownFunction({ decl: arrow, parameters: arrow.parameters, body: arrow.body, closure: this.scope, target: this.body }, node, params);
        if (!own) return;
        this.captured = { closure: own.closure, params };
      }
      if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
        if (e.parameters.length) { this.c.error(e, "The function start() runs takes nothing: start(async () => { … })."); return; }
        if (!ts.isCallExpression(node)) { refuse(); return; }
        call = this.callback(expr, "start", [], "any", node, true);
      } else if (ts.isCallExpression(e) && this.isPromise(e)) {
        // The call's arguments are worked out at the start: the parameters are copies, whatever the function does with them.
        this.copyArgsAt = this.inlineDepth;
        this.startedCall = e;
        let stmts: Stmt[], taken: boolean;
        try { stmts = this.collect(() => this.task(e)); } finally { taken = this.copyArgsAt === -1; this.copyArgsAt = -1; }
        // Only a call of a function of the script is a body to run as a task; sleep(), until(), Promise.all and .then() are not.
        // What comes before it works out what is handed over — an instance made there, a cell's place — and is done at the start.
        const last = stmts[stmts.length - 1];
        call = last?.kind === "call" && !last.call.fn && !this.isThen(e) && (arrow || taken) ? last.call : undefined;
        if (!call) { if (stmts.length) refuse(); return; }
        this.out.push(...stmts.slice(0, -1));
      } else { refuse(); return; }
    } finally {
      this.handing = outer;
      this.inCallback = inCallback;
      this.captured = null;
    }
    if (!call) return;
    this.handedTo.set(task, handing);
    this.claimTask(call, task);
    this.emit({ kind: "start", task, max, call, ...(handle ? { handle: handle.id } : {}), at: this.at(node), label: this.label(node) }, node);
  }

  /** `wave(n).then(…)`: a promise's own method, not a function of the script. */
  private isThen(e: TS.CallExpression): boolean {
    const { ts } = this;
    return ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "then" && this.isPromise(e.expression.expression);
  }

  /** The variables and arrays a binding is kept in, the places of its cells included; `row`: it is a row of an array, `moving` at a place worked out in the game. */
  private keptIn(b: Binding): { ids: Set<string>; row: boolean; moving: boolean } {
    const ids = new Set<string>(), found = { ids, row: false, moving: false };
    const place = (n: NumExpr | null) => {
      if (!n) return;
      found.row = true;
      if (n.kind === "const") return;
      found.moving = true;
      const look = (root: unknown): void => {
        if (!root || typeof root !== "object") return;
        const o = root as Record<string, unknown>;
        if (typeof o.id === "string") ids.add(o.id);
        Object.values(o).forEach(look);
      };
      look(n);
    };
    const seen = new Set<unknown>();
    const visit = (x: unknown): void => {
      if (!x || typeof x !== "object" || seen.has(x)) return;
      seen.add(x);
      if (x instanceof Map) { x.forEach(visit); return; }
      const o = x as Record<string, unknown>;
      // (A value of the script, a function — what one reads of the block it was written in is `ownFunction`'s.)
      if (o.kind === "value" || o.kind === "fn") return;
      // (A declaration, of a variable or of an array.)
      if (typeof o.id === "string" && typeof o.name === "string") { ids.add(o.id); return; }
      if (typeof o.kind === "string" && "pos" in o) return;
      for (const [key, v] of Object.entries(o)) {
        if (key === "cls" || key === "typeArgs" || key === "shape" || key === "ref" || key === "fns") continue;
        if (key === "index" || key === "offset") place(v as NumExpr | null);
        else visit(v);
      }
    };
    visit(b);
    return found;
  }

  /** Whether every field of a record or an instance is one value, so that a copy of each is a copy of the whole. */
  private copies(b: Binding): boolean {
    if (b.kind === "record") return [...b.fields.values()].every((f) => this.copies(f));
    if (b.kind === "maybe") return this.copies(b.value) && this.copies(b.there);
    if (b.kind === "array" && b.a.values) return true;
    if (b.kind === "row") return !!b.a.values;
    return b.kind === "value" || b.kind === "var" || b.kind === "cell" || b.kind === "unitAt" || b.kind === "textAt" || b.kind === "textOf" || b.kind === "fn";
  }

  /** What a task keeps of something handed to it, as it is at the start: each value a parameter of its own, set as the task starts. `read`: a function's parameter it only reads (`settleCopies`). */
  private asParams(b: Binding, name: string, at: TS.Node, params: Call["params"], read = false): Binding {
    const label = this.label(at);
    const param = (kind: VarDecl["kind"], init: NumExpr | BoolExpr | UnitExpr | TextExpr, like?: { bits?: 8 | 16; unsigned?: boolean; fixed?: boolean }): Binding => {
      const decl = this.newVar(name, kind, this.sourceOf(at), { ...(like?.bits ? { bits: like.bits } : {}), ...(like?.unsigned ? { unsigned: true } : {}), ...(like?.fixed ? { fixed: true } : {}), ...(kind === "text" ? { text: "made" as const } : {}) });
      if (read) this.copiedArgs.add(decl.id);
      params.push({ decl, init, label });
      return { kind: "var", v: decl };
    };
    if (b.kind === "maybe") b = this.bothOf(b, at, true);
    switch (b.kind) {
      case "record": {
        const { truth, ...rest } = b;
        return { ...rest, fields: new Map([...b.fields].map(([key, f]) => [key, this.asParams(f, `${name}.${key}`, at, params)])), ...(truth ? { truth: (param("boolean", boolRef(truth)) as { v: VarDecl }).v } : {}) };
      }
      case "maybe": return { kind: "maybe", value: this.asParams(b.value, name, at, params, read), there: this.asParams(b.there, `${name} (there)`, at, params, read) };
      case "var": return param(b.v.kind, refOf(b.v), b.v);
      case "cell": return param(b.a.kind, { kind: "element", array: b.a.id, index: b.index, at: this.at(at) }, b.a);
      case "row": {
        param("number", b.of?.index ?? b.offset);
        const place = varRef(params[params.length - 1].decl);
        return b.of ? { ...b.of.again(place), name: b.name } : { ...b, offset: place };
      }
      case "unitAt": return param("unit", this.unitAtPlaces(b, at));
      case "textAt": case "textOf": return param("text", this.textAtCells(b, at));
      case "fn": { const fn = this.ownFunction(b.fn, at, params); return fn && fn !== b.fn ? { kind: "fn", fn } : b; }
      default: return b;
    }
  }

  /**
   * A record, an instance or a list handed to a task. JavaScript hands over a reference, and what it is a reference to is
   * the task's for as long as it runs; here a record is variables, made again in the same cells at the next turn of the
   * loop around the start(). So: a reference (B9) is copied, a number; what nothing else can see change is copied, field
   * by field, what a field of it shares with the program handed over in its turn; an instance that is neither goes by
   * reference, its class walked again so; and what is made once is itself.
   * Null with a diagnostic when none of these is so.
   */
  private handOver(b: Binding, name: string, from: TS.Expression | undefined, at: TS.Node, params: Call["params"], handing: Handed[]): Binding | null {
    const { ts } = this;
    if (b.kind === "record" && b.ref) {
      const v = this.newVar(name, "number", this.sourceOf(at));
      params.push({ decl: v, init: b.ref.place, label: this.label(at) });
      const row = this.refRow(varRef(v), b.ref.classes, at);
      return row ? { ...row, ...(b.cls ? { cls: b.cls } : {}), ...(b.typeArgs ? { typeArgs: b.typeArgs } : {}) } : null;
    }
    const e = from && this.unwrap(from);
    const decl = e && ts.isIdentifier(e) ? this.gameDeclaration(e) : undefined;
    const kept = this.keptIn(b);
    if (e && (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e))) name = e.getText();
    if (b.kind !== "record") {
      handing.push({ ids: kept.ids, name, what: "array", node: at });
      return b;
    }
    const made = e && this.madeOnlyFor(e, decl);
    if (!made && !kept.row && decl && this.madeOnce(decl)) return b;
    if (this.canBeApart(b, made)) return this.takenApart(b, made, name, at, params, handing);
    if (b.cls && kept.row) {
      this.keepOwn(b.cls, name, at);
      return b;
    }
    if (kept.moving) { this.c.error(at, this.changedUnder(name, "record")); return null; }
    if (!b.cls && decl && this.givenWholeLater(decl, at)) { this.c.error(at, `The task is handed ${name}, a record that is given whole again (${name} = …) while the task may still run, and whose fields change: the task would find the new one's. Make it an instance of a class — class Wave { left = 3; } … ${name} = new Wave() — which each task keeps as its own.`); return null; }
    handing.push({ ids: kept.ids, name, what: b.cls ? "instance" : "record", ...(b.cls ? { cls: b.cls } : {}), node: at });
    return b;
  }

  /** The `new` or the literal something handed to a task is made by, when nothing but the task sees it: written in the start(), or under a name used nowhere else. */
  private madeOnlyFor(e: TS.Expression, decl: TS.Node | undefined): TS.NewExpression | TS.ObjectLiteralExpression | undefined {
    const { ts } = this;
    const made = decl && ts.isIdentifier(e) && this.onlyHere(decl, e) ? this.unwrap((decl as TS.VariableDeclaration).initializer!) : e;
    if (ts.isObjectLiteralExpression(made)) return made;
    // (One whose constructor hands `this` on is seen elsewhere, whatever its name.)
    if (!ts.isNewExpression(made)) return undefined;
    const cls = this.classOf(made.expression);
    return cls && !this.givesThisAway(cls) ? made : undefined;
  }

  /** What a field of something just made was given there: a value of its own (a `new`, a literal), or undefined — a thing made elsewhere, or not to be told. */
  private madeField(made: TS.NewExpression | TS.ObjectLiteralExpression, key: string): TS.NewExpression | TS.ObjectLiteralExpression | undefined {
    const { ts } = this;
    let given: TS.Expression | undefined;
    if (ts.isObjectLiteralExpression(made)) {
      for (const p of made.properties) {
        if (ts.isSpreadAssignment(p)) given = undefined;
        else if (ts.isPropertyAssignment(p) && this.memberKey(p.name) === key) given = p.initializer;
        else if (ts.isShorthandPropertyAssignment(p) && p.name.text === key) given = p.name;
      }
    } else {
      const cls = this.classOf(made.expression), all = cls && this.givenTo(cls, key, made);
      given = all?.length === 1 ? all[0] : undefined;
    }
    return given && this.madeOnlyFor(this.unwrap(given), undefined);
  }

  /**
   * Whether a copy of each field is, for a task, the record or the instance itself: nothing else sees it (`made`), or no
   * field of its is ever written. What a field holds is asked the same — and when that does change, it is handed over in
   * its turn (`takenApart`), but for a plain record that is the instance's own: that one goes with it.
   */
  private canBeApart(b: Instance, made: TS.NewExpression | TS.ObjectLiteralExpression | undefined): boolean {
    if (!made && this.fieldsChange(b)) return false;
    return [...b.fields].every(([key, f]) => {
      if (f.kind === "texts" && b.cls && this.sameTexts(b.cls, key)) return true;
      if (f.kind !== "record") return this.copies(f);
      const own = made && this.madeField(made, key);
      if (own) return this.canBeApart(f, own);
      return !!f.ref || !!f.cls || !b.cls || this.neverChanges(f) || this.sharedField(b.cls, key);
    });
  }

  /** Whether a field is a list of texts known when the script is built, only ever read a text at a time: the same for every instance. */
  private sameTexts(cls: TS.ClassDeclaration, key: string): boolean {
    const { ts } = this;
    const m = this.memberOf(cls, (x) => ts.isPropertyDeclaration(x) && !this.isStatic(x) && this.memberKey(x.name) === key) as TS.PropertyDeclaration | undefined;
    if (!m?.initializer) return false;
    const saved = this.enterBody(this.classBodies.get(cls) ?? this.body), known = this.evaluate(m.initializer);
    this.leaveBody(saved);
    if (!known) return false;
    const reads = (n: TS.Node): boolean => {
      if (ts.isPropertyAccessExpression(n) && n.name.text === key) {
        const p = n.parent;
        const read = (ts.isPropertyAccessExpression(p) && p.name.text === "length") || (ts.isForOfStatement(p) && p.expression === n)
          || (ts.isElementAccessExpression(p) && p.expression === n && !(ts.isBinaryExpression(p.parent) && p.parent.left === p && isAssignment(ts, p.parent)));
        if (!read) return false;
      }
      return !ts.forEachChild(n, (c) => !reads(c) || undefined);
    };
    return [...new Set([this.c.body.sf, this.body.sf, ...(this.c.files ?? []), cls.getSourceFile()])].every(reads);
  }

  private takenApart(b: Instance, made: TS.NewExpression | TS.ObjectLiteralExpression | undefined, name: string, at: TS.Node, params: Call["params"], handing: Handed[]): Binding | null {
    const { truth, fields, ...rest } = b;
    const mine = new Map<string, Binding>();
    for (const [key, f] of fields) {
      const own = f.kind === "record" && made ? this.madeField(made, key) : undefined, full = `${name}.${key}`;
      const got = f.kind !== "record" || (!f.ref && !own && this.neverChanges(f)) ? this.asParams(f, full, at, params) : own ? this.takenApart(f, own, full, at, params, handing) : this.handOver(f, full, undefined, at, params, handing);
      if (!got) return null;
      mine.set(key, got);
    }
    const there = truth && this.asParams({ kind: "var", v: truth }, name, at, params);
    return { ...rest, fields: mine, ...(there?.kind === "var" ? { truth: there.v } : {}) };
  }

  /** An instance each task has to have one of its own of: its class kept by reference, the program walked again. */
  private keepOwn(cls: TS.ClassDeclaration, name: string, node: TS.Node) {
    const lost = this.sharedRecord(cls);
    if (!this.needRef([cls]) && !lost) return;
    if (lost) { if (!this.refsForTasks.some((t) => t.node === node)) this.refsForTasks.push({ node, name, cls: this.className(cls), why: lost, never: true }); return; }
    const why: string[] = [];
    this.withTypeArgs(this.onlyTypeArgs(cls), () => this.shapeOf(this.instanceType(cls), why));
    this.refsForTasks.push({ node, name, cls: this.className(cls), ...(why[0] && why[0] !== "it has no fields" && !/whose classes are kept by reference$|which are kept by reference$/.test(why[0]) ? { why: why[0] } : {}) });
  }

  /** What is said of a record or an array a task cannot be handed. */
  private changedUnder(name: string, what: "record" | "array"): string {
    return what === "record"
      ? `The task is handed ${name}, a record that is made or picked again each time this start() runs, and whose fields change: tasks started before would find another's. Make it an instance of a class — class Wave { left = 3; } … start(run(new Wave())) — which each task keeps as its own.`
      : `The task is handed ${name}, an array that is made or picked again each time this start() runs: tasks started before would find another's. Keep the array in a field of a class and hand over the instance, which each task keeps as its own — or make the array once, outside the loop or the function around the start().`;
  }

  /** Whether a declaration of the program runs once: `const boss = new Boss()` in the program's own statements, in no loop and no function. */
  private madeOnce(decl: TS.Node): boolean {
    const { ts } = this;
    if (!ts.isVariableDeclaration(decl) || !(decl.parent.flags & ts.NodeFlags.Const) || !decl.initializer) return false;
    const init = this.unwrap(decl.initializer);
    if (!ts.isNewExpression(init) && !ts.isObjectLiteralExpression(init)) return false;
    return !this.aroundOf(decl);
  }

  /** Whether a variable may be assigned after `at` has run: further down, in a loop around both, or in another function. */
  private givenWholeLater(decl: TS.Node, at: TS.Node): boolean {
    const { ts } = this;
    const here = this.functionAround(at);
    let found = false;
    const visit = (n: TS.Node, loops: boolean): void => {
      if (found) return;
      const around = loops || (ts.isIterationStatement(n, false) && at.pos >= n.pos && at.end <= n.end && !(decl.pos >= n.pos && decl.end <= n.end));
      if (ts.isBinaryExpression(n) && this.assigns(n, decl) && (around || n.pos >= at.end || this.functionAround(n) !== here)) { found = true; return; }
      ts.forEachChild(n, (x) => visit(x, around));
    };
    visit(this.body.plan.root, false);
    return found;
  }

  /** The nearest loop or function around a node, inside the program. */
  private aroundOf(node: TS.Node): TS.Node | undefined {
    const { ts } = this;
    for (let n: TS.Node | undefined = node.parent; n && n !== this.c.body.plan.body; n = n.parent) if (ts.isIterationStatement(n, false) || ts.isFunctionLike(n)) return n;
    return undefined;
  }

  /** Whether the one place a variable is named is `use`, run as often as the variable is made: what it holds is handed on, and nothing else sees it. */
  private onlyHere(decl: TS.Node, use: TS.Identifier): boolean {
    const { ts } = this;
    if (!ts.isVariableDeclaration(decl) || !decl.initializer || this.aroundOf(decl) !== this.aroundOf(use)) return false;
    const init = this.unwrap(decl.initializer);
    if (!ts.isNewExpression(init) && !ts.isObjectLiteralExpression(init)) return false;
    let uses = 0;
    const visit = (n: TS.Node): void => { if (ts.isIdentifier(n) && n !== decl.name && declarationOf(ts, this.c.checker, n) === decl) uses++; ts.forEachChild(n, visit); };
    visit(this.body.plan.root);
    return uses === 1;
  }

  /** Whether nothing in the script writes a field of a record or an instance once it is made, nor of what its fields hold. */
  private neverChanges(b: Instance): boolean {
    return !this.fieldsChange(b) && [...b.fields.values()].every((f) => (f.kind === "record" ? !f.ref && this.neverChanges(f) : this.copies(f)));
  }

  /**
   * A function a task runs — an async arrow given to start(), a local function it starts or calls, one it is handed — as
   * the task has it. What it reads that is made anew each time the code around the start() runs — a const of the loop's
   * body or of the function it is in, a parameter nothing assigns, a for's own counter, `this` — is handed over as an
   * argument is, so that each task has its own. So is a variable nothing but the task uses once it has started
   * (`settled`). What it reads through another local function is the same: that one, too, is walked seeing the task's own.
   * Any other variable is the program's, and the task sees it change, as in JavaScript — refused when it is made again
   * (`checkTasks`). `fn` itself when it reads none of these; null with a diagnostic.
   */
  private ownFunction(fn: FnValue, at: TS.Node, params: Call["params"]): FnValue | null {
    const { ts } = this;
    const handing = this.handing;
    let mine = this.owned.get(handing);
    if (!mine) this.owned.set(handing, mine = { functions: new Map(), taken: new Map(), any: false, open: 0 });
    const had = mine, { functions, taken } = mine;
    let ok = true;
    const take = (b: Binding, name: string, use: TS.Expression): Binding => {
      const known = taken.get(b);
      if (known) return known;
      const own = b.kind === "var" || b.kind === "cell" || b.kind === "maybe" || b.kind === "unitAt" || b.kind === "textAt" || b.kind === "textOf" ? this.asParams(b, name, use, params) : this.handOver(b, name, use, use.getSourceFile() === at.getSourceFile() ? at : use, params, handing);
      if (!own) ok = false;
      if (own && own !== b) had.any = true;
      taken.set(b, own ?? b);
      return own ?? b;
    };
    const follow = (f: FnValue): FnValue => {
      // (At the top of the program, or of a file, it sees what is made once.)
      if (!f.closure || f.closure === this.topScope) return f;
      const known = functions.get(f);
      if (known) return known;
      const closure = new Scope(f.closure), copy: FnValue = { ...f, closure };
      functions.set(f, copy);
      // The variables kept in environments (closures over locals) are reached through the one there is as the task starts.
      const env = this.boxed.size ? this.nearestEnv(f.closure) : null, reached = env && env !== this.topScope ? this.envRefAt(env, f.closure) : null;
      if (env && reached) {
        const held = this.newVar("(environment)", "number", this.sourceOfIn(f.target as Body, f.decl));
        params.push({ decl: held, init: reached, label: this.label(at) });
        this.envBoundaries.set(closure, { expr: varRef(held), env });
        had.any = true;
      }
      const saved = this.enterBody(f.target as Body), scope = this.scope;
      this.scope = f.closure;
      try {
        const caught = this.loopCapture(f.decl, at, true);
        if (caught && !this.keepShared(caught)) { this.c.error(caught, `This task reads ${caught.text}, which the loop around the start() changes: JavaScript gives each turn its own, and here the task would find it as it is when it reads it. Hand it over as an argument instead — an async function that takes it, start(f(${caught.text})).`); ok = false; return copy; }
        const seen = new Set<TS.Node>();
        const visit = (n: TS.Node, own: boolean): void => {
          if (!ok) return;
          if ((n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) && own && !seen.has(THIS)) {
            seen.add(THIS);
            const b = this.scope.lookup(THIS);
            if (b && b.kind !== "value") { const mine = take(b, "this", n as TS.Expression); if (mine !== b) closure.bind(THIS, mine); }
          }
          if (ts.isIdentifier(n)) {
            const d = declarationOf(ts, this.c.checker, n);
            if (d && !seen.has(d) && !this.boxed.has(d) && !(d.pos >= f.decl.pos && d.end <= f.decl.end) && this.aroundOf(d) && (ts.isParameter(d) || ts.isVariableDeclaration(d) || ts.isBindingElement(d) || ts.isFunctionDeclaration(d))) {
              seen.add(d);
              const b = this.bindingOf(n), called = b?.kind === "fn" ? b.fn : ts.isFunctionDeclaration(d) ? this.fnValueOf(n) : undefined;
              if (called) { const mine = follow(called); if (mine !== called) closure.bind(d, { kind: "fn", fn: mine }); }
              else if (!b || b.kind === "value") { /* The script's own. */ }
              else if ((ts.isParameter(d) ? !this.assigns(d.parent, d) : this.isConst(d) || this.isCounter(d, f.decl)) || this.settled(d, at)) { const mine = take(b, n.text, n); if (mine !== b) closure.bind(d, mine); }
              else handing.push({ ids: this.keptIn(b).ids, name: n.text, what: "variable", node: n, ...(b.kind === "var" && b.v.kind !== "text" && !b.v.shared ? { box: d } : {}) });
            }
          }
          ts.forEachChild(n, (x) => visit(x, own && !(ts.isFunctionLike(x) && !ts.isArrowFunction(x)) && !ts.isClassLike(x)));
        };
        visit(f.body, ts.isArrowFunction(f.decl));
      } finally {
        this.scope = scope;
        this.leaveBody(saved);
      }
      return copy;
    };
    had.open++;
    const copy = follow(fn);
    had.open--;
    return !ok ? null : had.any || had.open ? copy : fn;
  }

  /**
   * Whether nothing but what the start() `at` starts uses a variable once it has started: each use elsewhere comes
   * before, with no loop between it and the start — or is in a local function that is only called, and only there — so
   * that a copy is the variable. Of a function: whether it is so called.
   */
  private settled(decl: TS.Node, at: TS.Node, asked = new Set<TS.Node>()): boolean {
    const { ts } = this;
    const around = ts.isParameter(decl) ? decl.parent : this.aroundOf(decl);
    if (!around || around !== this.aroundOf(at) || (ts.isForStatement(around) && !!around.initializer && decl.pos >= around.initializer.pos && decl.end <= around.initializer.end)) return false;
    asked.add(decl);
    const here = this.functionAround(at), name = (decl as { name?: TS.Node }).name;
    const written = ts.isVariableDeclaration(decl) && decl.initializer ? this.unwrap(decl.initializer) : decl;
    const isFunction = ts.isFunctionLike(written);
    // (One that waits, or is handed on, may run on after the start.)
    if (isFunction && ts.canHaveModifiers(written) && ts.getModifiers(written)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return false;
    const fine = (use: TS.Node): boolean => {
      if (isFunction && !(ts.isCallExpression(use.parent) && use.parent.expression === use)) return false;
      const f = this.functionAround(use);
      if (f === here) return use.pos < at.end;
      const of = !f ? undefined : ts.isFunctionDeclaration(f) ? f : ts.isVariableDeclaration(f.parent) && this.isConst(f.parent) ? f.parent : undefined;
      return !!of && (asked.has(of) || this.settled(of, at, asked));
    };
    let only = true;
    const visit = (n: TS.Node): void => {
      if (!only || n === at) return;
      if (ts.isIdentifier(n) && n !== name && declarationOf(ts, this.c.checker, n) === decl && !fine(n)) { only = false; return; }
      ts.forEachChild(n, visit);
    };
    visit(around);
    return only;
  }

  /**
   * A variable a task and the code around it both use, made again each time that code runs: kept in an environment, one
   * for each run of it (closures over locals), the program walked again. False when it is of no kind that can be — a
   * text among them: a map of our own keeps none there.
   */
  private keepShared(use: TS.Identifier): boolean {
    const d = declarationOf(this.ts, this.c.checker, use), b = this.bindingOf(use);
    if (!d || b?.kind !== "var" || b.v.kind === "text" || b.v.shared || this.boxed.has(d)) return false;
    this.boxesFound.add(d);
    return true;
  }

  /** The counter of a `for` that only its own update writes (`for (let i = 0; i < n; i++)`): for a function written in its body, it does not change. */
  private isCounter(d: TS.Node, fn: TS.Node): boolean {
    const { ts } = this;
    const loop = ts.isVariableDeclaration(d) ? d.parent.parent : undefined;
    return !!loop && ts.isForStatement(loop) && loop.initializer === d.parent && fn.pos >= loop.statement.pos && fn.end <= loop.statement.end && !this.assigns(loop.statement, d) && !(loop.condition && this.assigns(loop.condition, d));
  }

  private functionAround(node: TS.Node): TS.Node | undefined {
    let n: TS.Node | undefined = node.parent;
    while (n && !this.ts.isFunctionLike(n)) n = n.parent;
    return n;
  }

  /** `const c = …`, a name a const pattern gives, the variable of `for (const c of cs)` — or a `let` that nothing assigns after its declaration, which is one too. */
  private isConst(d: TS.Node): boolean {
    const { ts } = this;
    let n: TS.Node = d;
    while (ts.isBindingElement(n) || ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n = n.parent;
    if (!ts.isVariableDeclaration(n) || !ts.isVariableDeclarationList(n.parent)) return false;
    if (n.parent.flags & ts.NodeFlags.Const) return true;
    let known = this.neverAssigned.get(d);
    if (known === undefined) this.neverAssigned.set(d, known = !this.assigns(d.getSourceFile(), d));
    return known;
  }
  private readonly neverAssigned = new Map<TS.Node, boolean>();

  /** The variables and arrays of the program declared where the code runs more than once: in a loop, or in a function that is called. */
  private madeAgain(program: Program): Set<string> {
    const found = new Set<string>();
    const visit = (root: unknown, again: boolean): void => {
      if (!root || typeof root !== "object") return;
      if (Array.isArray(root)) { for (const x of root) visit(x, again); return; }
      const o = root as Record<string, unknown>;
      const inside = again || o.kind === "while" || o.kind === "do" || o.kind === "for" || o.kind === "unitLoop" || o.kind === "textLoop";
      if (inside) {
        for (const key of ["decl", "was"]) { const d = o[key] as VarDecl | undefined; if (d && typeof d === "object" && typeof d.id === "string") found.add(d.id); }
        if (o.kind === "declareArray") found.add(o.array as string);
      }
      for (const v of Object.values(o)) if (v && typeof v === "object") visit(v, inside);
    };
    visit(program.body, false);
    for (const f of this.functions) visit([f.params, f.body], true);
    return found;
  }

  /** What a kept function names through a function that was already one (`FunctionSite.names`), where that is made again: refused as it is when it names it itself. */
  private checkReached(program: Program) {
    if (!this.reached.length) return;
    const again = this.madeAgain(program);
    const windows = new Map(this.arrays.filter((a) => a.slice).map((a) => [a.id, a.slice!.of]));
    for (const { ids, node, message } of this.reached) if ([...ids].some((id) => again.has(id) || again.has(windows.get(id) ?? ""))) this.c.error(node, message);
  }

  /**
   * A task's body may use the program's variables, its own, and those of the tasks it starts — not those of a task it is
   * started from: which slot of that one's is in its cells is settled when that one runs, not when this one does. Nor
   * what it was handed as itself (`handOver`), when that is made again while the task runs: an instance's class goes by
   * reference, the program walked again; a record or an array is refused.
   */
  private checkTasks(program: Program) {
    const owner = new Map<string, { task: number; name: string }>();
    for (const d of programDeclarations(program)) if (d.task !== undefined) owner.set(d.id, { task: d.task, name: d.name });
    for (const a of this.arrays) if (a.task !== undefined) owner.set(a.id, { task: a.task, name: a.name });
    const again = [...this.handedTo.values()].some((h) => h.length) ? this.madeAgain(program) : new Set<string>();
    const windows = new Map(this.arrays.filter((a) => a.slice || a.through).map((a) => [a.id, [a.slice?.of, a.slice?.offset, a.slice?.length, a.through?.ptr, a.through?.index].filter((id) => id !== undefined)]));
    eachStart(program.body, (st) => {
      const mine = new Set([st.task]);
      eachStart(st.call.body, (inner) => mine.add(inner.task));
      let settledOne = false;
      for (const h of this.handedTo.get(st.task) ?? []) {
        for (const id of [...h.ids]) windows.get(id)?.forEach((x) => h.ids.add(x));
        const theirs = [...h.ids].some((id) => owner.has(id) && !mine.has(owner.get(id)!.task));
        // (A variable of the task it is started from is said to be so, below.)
        if (h.what === "variable" ? theirs || ![...h.ids].some((id) => again.has(id)) : !theirs && ![...h.ids].some((id) => again.has(id))) continue;
        if (h.cls) this.keepOwn(h.cls, h.name, h.node);
        else if (h.box) this.boxesFound.add(h.box);
        else if (h.what === "variable") this.c.error(h.node, `This task reads ${h.name}, a variable that is made again each time the code around this start() runs and that is used after it too: tasks started before would find another's. Hand it over as an argument instead — an async function that takes it, start(f(${h.name})) — or keep it in a field of an instance, which each task keeps as its own.`);
        else this.c.error(h.node, this.changedUnder(h.name, h.what === "array" ? "array" : "record"));
        settledOne = true;
      }
      if (settledOne) return;
      let found: string | undefined;
      const visit = (root: unknown): void => {
        if (found || !root || typeof root !== "object") return;
        if (Array.isArray(root)) { root.forEach(visit); return; }
        const o = root as Record<string, unknown>;
        for (const key of ["id", "target", "array", "handle"]) {
          const v = o[key];
          const of = typeof v === "string" ? owner.get(v) : undefined;
          if (of && !mine.has(of.task)) { found = of.name; return; }
        }
        Object.values(o).forEach(visit);
      };
      visit(st.call.body);
      const node = this.nodes.get(st);
      if (found && node) this.c.error(node, `This task uses ${found}, a variable of the task it is started from: which of that task's copies it would find is not settled. Hand it over as an argument instead — start(f(${found})).`);
    });
  }

  /** A variable of the program, declared inside a loop around `at`, that `fn` reads: what a task must not close over. `changing`: a const is not one, nor what only the task uses from there on: handed over as it is (`ownFunction`). */
  private loopCapture(fn: FnValue["decl"], at: TS.Node, changing = false): TS.Identifier | undefined {
    const { ts } = this;
    const loops: TS.Node[] = [];
    for (let n: TS.Node | undefined = at.parent; n; n = n.parent) {
      if (ts.isIterationStatement(n, false)) loops.push(n);
      if (ts.isFunctionLike(n)) break;
    }
    if (!loops.length) return undefined;
    let found: TS.Identifier | undefined;
    const visit = (n: TS.Node): void => {
      if (found) return;
      if (ts.isIdentifier(n)) {
        const d = this.c.checker.getSymbolAtLocation(n)?.valueDeclaration;
        if (d && ts.isVariableDeclaration(d) && !(d.pos >= fn.pos && d.end <= fn.end) && loops.some((l) => d.pos >= l.pos && d.end <= l.end) && !(changing && (this.isConst(d) || this.isCounter(d, fn) || this.settled(d, at))) && this.bindingOf(n)?.kind === "var") found = n;
      }
      ts.forEachChild(n, visit);
    };
    if (fn.body) visit(fn.body);
    return found;
  }

  /**
   * `for (const w of waves(…))`, waves a generator (`function*`, or `async function*` with `for await`): the generator's
   * body inlined, and at each `yield` the loop's body, its variable what was yielded — a value the script knows as it
   * is, anything else in a variable of the turn. `continue` goes on after the yield; `break` leaves the generator.
   */
  /**
   * The generator a for…of walks, when it walks one: a generator function of the program or at the top of a file, a
   * generator method (`squad.alive()`), or what an instance's `*[Symbol.iterator]()` gives (`for (const u of squad)`).
   */
  private generatorOf(expr: TS.Expression): { fn: TS.FunctionDeclaration | TS.MethodDeclaration; target: Body; name: string; self?: Binding; call: TS.Expression } | null | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
      const own = this.gameDeclaration(e.expression);
      if (own && ts.isFunctionDeclaration(own) && own.asteriskToken) return { fn: own, target: this.body, name: own.name?.text ?? "generator", call: e };
      const decl = declarationOf(ts, this.c.checker, e.expression);
      if (decl && isScriptFunction(ts, decl) && decl.asteriskToken && !this.body.plan.game.has(decl)) {
        const target = this.c.functionBody?.(decl);
        if (!target) return undefined;
        return { fn: decl, target, name: decl.name!.text, call: e };
      }
      return undefined;
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(this.unwrap(e.expression))) {
      const callee = this.unwrap(e.expression) as TS.PropertyAccessExpression;
      const found = this.memberAt(callee, (m, name) => ts.isMethodDeclaration(m) && !!m.asteriskToken && this.memberKey(m.name) === name, true);
      if (!found) return found;
      if (found.virtual) { this.c.error(e, `${found.name} is a generator of several classes: which one runs is the game's, and a generator is walked where it is written. Walk it on an instance of one class.`); return null; }
      const m = found.member as TS.MethodDeclaration;
      return { fn: m, target: this.classBodies.get(m.parent as TS.ClassDeclaration) ?? this.body, name: found.name, ...(found.self ? { self: found.self } : {}), call: e };
    }
    // `for (const x of thing)` of an instance whose class has `*[Symbol.iterator]()`.
    const type = this.c.checker.getTypeAtLocation(expr);
    const cls = this.classOfType(this.c.checker.getNonNullableType(type)) ?? this.instanceClasses(type)?.[0];
    if (!cls) return undefined;
    const iterator = this.memberOf(cls, (m) => ts.isMethodDeclaration(m) && !!m.asteriskToken && ts.isComputedPropertyName(m.name) && m.name.expression.getText() === "Symbol.iterator") as TS.MethodDeclaration | undefined;
    if (!iterator) return undefined;
    const self = this.objectOf(expr);
    if (self?.kind !== "record") return undefined;
    if (self.ref && self.ref.classes.length > 1 && new Set(self.ref.classes.map((c) => this.memberOf(c, (m) => m === iterator || (ts.isMethodDeclaration(m) && ts.isComputedPropertyName(m.name) && m.name.expression.getText() === "Symbol.iterator")))).size > 1) {
      this.c.error(expr, "This may be an instance of several classes, each walked its own way: which one is the game's, and a generator is walked where it is written. Walk an instance of one class.");
      return null;
    }
    return { fn: iterator, target: this.classBodies.get(iterator.parent as TS.ClassDeclaration) ?? this.body, name: `${this.className(iterator.parent as TS.ClassDeclaration)}[Symbol.iterator]`, self, call: expr };
  }

  private generatorLoop(s: TS.ForOfStatement, decl: TS.VariableDeclaration, ctx: Ctx): boolean {
    const { ts } = this;
    const source = this.generatorOf(s.expression);
    if (source === null) return true;
    if (!source) return false;
    const fn = source.fn;
    let returns: TS.Node | undefined;
    const look = (n: TS.Node): void => { if (returns || ts.isFunctionLike(n)) return; if (ts.isReturnStatement(n)) { returns = n; return; } ts.forEachChild(n, look); };
    look(s.statement);
    if (returns) { this.c.error(returns, "return inside a for…of over a generator is not supported yet: break out of the loop, and return after it."); return true; }
    const loopBody = this.body, loopScope = this.scope;
    const at = this.at(s), label = this.label(s);
    const stop = this.newVar("(loop left)", "boolean", at);
    this.emit({ kind: "declare", decl: stop, init: FALSE, at, label }, s);
    // A generator with a try in it (B4): an error of the loop's body is not the generator's to catch. It is put aside, the
    // generator leaves through its finally blocks, and the error is thrown on after it, as JavaScript's return() does.
    let tries = false;
    const look2 = (n: TS.Node): void => { if (tries || (n !== fn && ts.isFunctionLike(n))) return; if (ts.isTryStatement(n)) { tries = true; return; } ts.forEachChild(n, look2); };
    look2(fn);
    const pending = tries ? this.newVar("(loop threw)", "boolean", at) : undefined;
    const kept = tries ? (this.flightOf(s), this.keepFlight(at, label)) : undefined;
    if (pending) this.emit({ kind: "declare", decl: pending, init: FALSE, at, label }, s);
    const kind = this.kindOf(this.c.checker.getTypeAtLocation(decl.name));
    const handler = (y: TS.YieldExpression) => {
      // `yield* other()`: the other generator walked here, its yields this loop's too; then, if the loop was left, this one leaves.
      if (y.asteriskToken) {
        const inner = y.expression ? this.generatorOf(y.expression) : undefined;
        if (inner === null) return;
        if (!inner) {
          // `yield* [a, b]`, `yield* xs`: each item yielded in turn.
          const over = y.expression ? this.overOf(y.expression) : undefined;
          if (!over || !y.expression) { this.c.error(y, "yield* walks another generator, or a list: yield* waves(), yield* [1, 2], yield* xs."); return; }
          this.loopOf(over, y, "(item)", (item) => { deliver(item, y); });
          return;
        }
        const call = this.inline(inner.call, inner.fn.parameters, inner.fn.body, inner.target, inner.name, inner.fn, { generator: true, nothing: true, ...(inner.self ? { self: inner.self } : {}), ...(ts.isCallExpression(inner.call) ? {} : { args: [] }) });
        if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, y);
        leaveIfLeft(y);
        return;
      }
      if (!y.expression) { this.c.error(y, "yield gives the loop a value here: yield 3, yield { count: 4 }."); return; }
      // The value, worked out where the yield is.
      const h = this.evaluate(y.expression);
      let item: Binding | null = null;
      if (h && !isGameValue(h.value)) item = { kind: "value", value: h.value };
      else if (kind) {
        const v = this.newVar(ts.isIdentifier(decl.name) ? decl.name.text : "(item)", kind, this.sourceOf(decl.name), kind === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(decl.name)) : {});
        const init = kind === "number" ? this.num(y.expression) : kind === "unit" ? this.unitExpr(y.expression) : this.boolValue(y.expression);
        if (!init) return;
        this.emit({ kind: "declare", decl: v, init, at: this.at(y), label: this.label(y) }, y);
        item = { kind: "var", v };
      } else if (ts.isObjectLiteralExpression(this.unwrap(y.expression))) {
        item = this.declareRecord(ts.isIdentifier(decl.name) ? decl.name.text : "(item)", this.unwrap(y.expression) as TS.ObjectLiteralExpression, this.c.checker.getTypeAtLocation(decl.name), y);
      } else item = this.bindingOf(y.expression) ?? null;
      if (!item) { this.c.error(y.expression, "A generator walked by a program yields numbers, booleans, units, records of them, or values the script knows."); return; }
      deliver(item, y);
    };
    /** The loop's body for one item, where the yield is; then, if the loop was left, the generator leaves. */
    const deliver = (item: Binding, y: TS.Node) => {
      // The loop's body, where the loop is: its scope, its file, and a yield in it is the generator's around the loop, if any.
      const saved = this.enterBody(loopBody);
      const inner = this.scope;
      const mine = this.yields.pop()!;
      const scope = new Scope(loopScope);
      this.scope = scope;
      let body: Stmt[] = [];
      try {
        const bound = ts.isIdentifier(decl.name) ? (scope.bind(decl, item), true) : this.bindPattern(decl.name, decl, item, scope);
        if (bound) body = this.collect(() => this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true, breakFlag: stop }, new Scope(scope)));
      } finally {
        this.yields.push(mine);
        this.scope = inner;
        this.leaveBody(saved);
      }
      const where = this.at(y), what = this.label(y);
      if (pending && kept) body = [{ kind: "try", body, catch: [kept.save, { kind: "assignBool", target: stop.id, value: TRUE, at: where, label: what }, { kind: "assignBool", target: pending.id, value: TRUE, at: where, label: what }], at: where, label: what }];
      this.emit({ kind: "do", body, cond: FALSE, at: where, label: what, condLabel: what }, y);
      leaveIfLeft(y);
    };
    const leaveIfLeft = (y: TS.Node) => {
      const where = this.at(y), what = this.label(y);
      // The loop was left: the generator returns, through the finally blocks around this yield.
      const through = this.ctxNow.fn?.finallies ?? [];
      const outer = this.ctxNow.fn ? { ...this.ctxNow.fn, finallies: [] } : undefined;
      const leave = this.collect(() => { for (let i = through.length - 1; i >= 0; i--) this.finallyBody(through[i], outer); });
      this.emit({ kind: "if", cond: { kind: "var", id: stop.id }, then: [...leave, { kind: "return", at: where, label: what }], at: where, label: what }, y);
    };
    this.yields.push(handler);
    try {
      const call = this.inline(source.call, fn.parameters, fn.body, source.target, source.name, fn, { generator: true, nothing: true, ...(source.self ? { self: source.self } : {}), ...(ts.isCallExpression(source.call) ? {} : { args: [] }) });
      if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, s);
      if (call && pending && kept) this.emit({ kind: "if", cond: { kind: "var", id: pending.id }, then: [kept.restore, { kind: "throw", rethrow: true, at, label }], at, label }, s);
    } finally {
      this.yields.pop();
    }
    return true;
  }

  /** `yield v;` in a generator a for…of walks: the loop's body, there. */
  private yieldStatement(y: TS.YieldExpression) {
    const handler = this.yields[this.yields.length - 1];
    if (!handler) { this.c.error(y, "yield is for a generator that a for…of walks: for (const w of waves()) { … }."); return; }
    handler(y);
  }

  /** `t.cancel()`: the task stops where it is. */
  private cancelTask(e: TS.CallExpression, receiver: TS.Expression) {
    if (e.arguments.length) { this.c.error(e, "cancel() takes nothing."); return; }
    const task = this.num(receiver);
    if (task) this.emit({ kind: "cancel", task, at: this.at(e), label: this.label(e) }, e);
  }

  private expressionStatement(expr: TS.Expression, awaited = false) {
    const { ts } = this;
    let bare = expr;
    while (ts.isParenthesizedExpression(bare)) bare = bare.expression;
    if (this.fieldWrite(bare, () => this.expressionStatement(expr, awaited))) return;
    if (ts.isAwaitExpression(bare)) { this.task(bare.expression); return; }
    if (ts.isYieldExpression(bare)) { this.yieldStatement(bare); return; }
    // `void wave(3)`: started, and nothing waits for it — what JavaScript does with a promise nobody keeps.
    if (ts.isVoidExpression(bare) && this.isPromise(bare.expression)) { this.startTask(bare.expression, bare, TASK_MAX); return; }
    if (ts.isCallExpression(bare) && this.isLibraryCall(bare, "start")) { this.startCall(bare); return; }
    if (ts.isCallExpression(bare) && this.isLibraryCall(bare, "lines")) { this.uiLines(bare); return; }
    if (ts.isCallExpression(bare) && isOnCall(ts, this.c.checker, bare)) { this.onEvent(bare); return; }
    if (ts.isCallExpression(bare) && ts.isPropertyAccessExpression(bare.expression) && bare.expression.name.text === "cancel" && this.isTaskType(this.c.checker.getTypeAtLocation(bare.expression.expression))) { this.cancelTask(bare, bare.expression.expression); return; }
    // A promise nothing waits for. sleep() in a function that is not async is the language before 4: it pauses there.
    // A Task a function gives (`every(30, f)`, which starts one) runs beside the program: nothing is to wait for it.
    if (!awaited && ts.isCallExpression(bare) && this.isPromise(bare) && !(this.isSleep(bare) && !this.inAsync(bare)) && !this.isTaskType(this.c.checker.getTypeAtLocation(bare))) { this.notAwaited(bare); return; }
    const e = this.unwrap(expr);
    const h = this.evaluate(expr);
    if (h) { this.hoistedStatement(e, h); return; }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      // `i++, j--`, as a for's update has it: one after the other.
      if (op === ts.SyntaxKind.CommaToken) { this.expressionStatement(e.left); this.expressionStatement(e.right); return; }
      if (op === ts.SyntaxKind.EqualsToken && (ts.isArrayLiteralExpression(this.unwrap(e.left)) || ts.isObjectLiteralExpression(this.unwrap(e.left)))) {
        // `[a, b] = [b, a]`, `({ x, y } = p)`: every value taken first, then every store.
        const from = this.patternSource(e.right, e);
        if (!from) return;
        const stores: (() => void)[] = [];
        if (this.assignPattern(this.unwrap(e.left), Array.isArray(from) ? from : this.atOnePlace(from, e.right), stores)) stores.forEach((store) => store());
        return;
      }
      if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) {
        const member = this.unitMember(e.left);
        if (member) { this.unitAssign(e, member, op); return; }
        const cell = this.evaluate(e.left)?.value;
        if (isTable(cell)) { this.tableAssign(e, cell, op); return; }
        const left = this.unwrap(e.left);
        if (ts.isPropertyAccessExpression(left) && left.name.text === "length") {
          const b = this.arrayOf(left.expression);
          if (b?.kind === "lists") {
            // The rows that go give their blocks back first.
            if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "An array's length takes = only: xs.length = 0 empties it."); return; }
            for (const a of this.handlesOf(b)) if (!this.grows(a, e.left)) return;
            const given = this.num(e.right);
            if (!given) return;
            const n = this.temp(given, e, true);
            this.releaseRows(b, n, e);
            for (const a of this.handlesOf(b)) this.emit({ kind: "setLength", array: a.id, value: n, at: this.at(e), label: this.label(e) }, e);
            return;
          }
          if (b?.kind === "grid") {
            // Whole rows: the flat array's length is the rows' by the cells of a row.
            if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "An array's length takes = only: xs.length = 0 empties it."); return; }
            if (b.offset) { this.c.error(e, `${b.name} is a part of a larger array of arrays; its length is the whole's to set.`); return; }
            if (!this.grows(b.a, e.left)) return;
            const rows = this.num(e.right);
            if (rows) this.emit({ kind: "setLength", array: b.a.id, value: this.scaled(rows, b.dims.slice(1).reduce((n, d) => n * d, 1), null, e), at: this.at(e), label: this.label(e) }, e);
            return;
          }
          const sized = b?.kind === "texts" ? b.rows : b;
          if (sized?.kind === "records" || sized?.kind === "units") {
            const b = sized;
            if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "An array's length takes = only: xs.length = 0 empties it."); return; }
            const value = this.num(e.right);
            if (!value) return;
            const n = this.temp(value, e, b.kind === "records" && !!b.shape);
            if (b.kind === "records") this.releaseFrom(b, n, e);
            for (const a of b.kind === "units" ? [b.ptr, b.epd, b.uid] : b.fields.values()) { a.dynamic = true; this.emit({ kind: "setLength", array: a.id, value: n, at: this.at(e), label: this.label(e) }, e); }
            return;
          }
          if (b?.kind === "array") {
            if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "An array's length takes = only: xs.length = 0 empties it."); return; }
            if (!this.grows(b.a, e.left)) return;
            const value = this.num(e.right);
            if (value) this.emit({ kind: "setLength", array: b.a.id, value, at: this.at(e), label: this.label(e) }, e);
            return;
          }
        }
        if (ts.isElementAccessExpression(left)) {
          // `grid[y] = [0, 0, 0]`: the row's cells, every one read before any is stored.
          const row = this.bindingOf(left);
          if (row?.kind === "inner") {
            // `buckets[i] = [a, b]`: the row starts over with these — what it held goes back first.
            if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "A row takes = only."); return; }
            const inner = this.innerOf(row.lists, row.index, e);
            this.refill(inner, e.right, e);
            return;
          }
          if (row?.kind === "row") {
            const grid = this.bindingOf(left.expression);
            const cells = op === ts.SyntaxKind.EqualsToken && grid?.kind === "grid" ? this.rowCells(grid, e.right) : null;
            if (op !== ts.SyntaxKind.EqualsToken) this.c.error(e, "A row takes = only.");
            if (!cells) return;
            const start = this.temp(row.offset, e);
            const held = cells.map((v) => (v.kind === "const" ? v : (() => { const t = this.newVar("(cell)", row.a.kind, this.at(e), { temp: true }); this.emit({ kind: "declare", decl: t, init: v, at: this.at(e), label: this.label(e) }, e); return row.a.kind === "number" ? varRef(t) : boolRef(t); })()));
            held.forEach((v, k) => this.emit({ kind: "store", array: row.a.id, index: this.scaled(num(k), 1, start, e), value: v, at: this.at(e), label: this.label(e) }, e));
            return;
          }
          const el = this.elementOf(left);
          if (el === null) return;
          if (el) { this.storeElement(e, el, op); return; }
        }
        if (ts.isElementAccessExpression(left)) {
          const squad = this.arrayOf(left.expression);
          if (squad?.kind === "units") {
            if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "A unit takes = only."); return; }
            const at = this.evaluate(left.argumentExpression);
            const index = at ? (() => { const i = this.asInteger(at, left.argumentExpression); return i === null ? null : num(i); })() : this.num(left.argumentExpression);
            const i = index && this.temp(this.placeIndex(index, e, e.right, true), e);
            const found = this.unitExpr(e.right);
            if (!found || !i) return;
            const unit = this.unitTemp(found, e.right);
            for (const [a, part] of this.unitArrays(squad)) this.emit({ kind: "store", array: a.id, index: i, value: { kind: "unitPart", unit, part, at: this.at(e) }, at: this.at(e), label: this.label(e) }, e);
            return;
          }
        }
        if (this.setterCall(e, op)) return;
        const field = this.placed(this.bindingOf(e.left), e.left, e.right);
        if (field?.kind === "textAt") {
          // `waves[i].name = …`, `+= …`: the text worked out — from what the cells hold, for `+=` — and stored, the cells' old block going back.
          if (op !== ts.SyntaxKind.EqualsToken && op !== ts.SyntaxKind.PlusEqualsToken) { this.c.error(e, "A text takes = and +=."); return; }
          const to = { ...field, index: this.temp(field.index, e) };
          const given = op === ts.SyntaxKind.EqualsToken ? this.text(e.right) : (() => { const more = this.textOf(e.right); return more ? this.textFrom([{ kind: "value", text: this.textAtCells(to, e.left) }, ...more], e) : null; })();
          if (given) this.storeTextAt(to, given, e);
          return;
        }
        if (field?.kind === "textOf") { this.c.error(e.left, `${field.a.name} was computed when the script was built and is only read in a program; declare the table with let inside the program to write to it.`); return; }
        if (field?.kind === "unitAt") {
          if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "A unit takes = only."); return; }
          const value = this.unitExpr(e.right);
          if (value) this.storeUnitAt(field, value, e);
          return;
        }
        if (field && (field.kind === "inner" || field.kind === "innerUnits" || ((field.kind === "array" || field.kind === "units") && ts.isPropertyAccessExpression(left)))) { this.assignList(e, field, op); return; }
        if (field?.kind === "cell") { this.storeElement(e, { a: field.a, index: field.index }, op); return; }
        if (field?.kind === "records" || (ts.isElementAccessExpression(left) && this.bindingOf(left.expression)?.kind === "records")) { this.storeRow(e, op); return; }
        const target = this.varOf(e.left);
        const rowVar = target ? undefined : (() => { const b = this.bindingOf(e.left); return b ? this.rowVars.get(b) : undefined; })();
        if (rowVar) {
          // Another row of the same array: the class of an instance is settled when the script is built, and so is the array a row is of.
          const given = this.unwrap(e.right);
          const from = ts.isElementAccessExpression(given) && (this.bindingOf(given.expression) ?? this.recordTable(given.expression)) === rowVar.of ? this.rowIndex(rowVar.of, given.argumentExpression) : (() => { const other = this.bindingOf(given); const r = other ? this.rowVars.get(other) : undefined; if (r?.of === rowVar.of) return varRef(r.place); const held = other ? this.rowPlaces.get(other) : undefined; return held?.of === rowVar.of ? held.place : this.knownRow(rowVar.of, e.right); })();
          if (op !== ts.SyntaxKind.EqualsToken || from === undefined) { this.c.error(e, `This is a row of ${rowVar.of.name}, and can be given another row of it: = ${rowVar.of.name}[i]. Which array a row is of, and which class an instance is, are settled when the script is built.`); return; }
          if (from) this.emit({ kind: "assign", target: rowVar.place.id, value: from, at: this.at(e), label: this.label(e) }, e);
          return;
        }
        if (!target && field?.kind === "maybe") { this.assignMaybe(e, field, op); return; }
        if (!target) {
          const b = this.bindingOf(e.left);
          if (b?.kind === "array") { this.c.error(e.left, `An array is assigned cell by cell: ${b.a.name}[i] = 3.`); return; }
          // `p = p.add(q)`, `r = { x: 1, y: 2 }`, `r = c ? a : b` (B9): a record, or an instance of a class nothing changes in
          // place, given whole is a copy of its fields.
          const given = b?.kind === "record" && b.cls ? this.instanceClasses(this.c.checker.getTypeAtLocation(e.right)) : null;
          if (b?.kind === "record" && !b.truth && op === ts.SyntaxKind.EqualsToken && (!b.cls || (this.isValueClass(b.cls) && given?.length === 1 && given[0] === b.cls))) { this.assignWhole(b, e.right, e); return; }
          // `boss = other` of an instance: which instance it is is the game's, so its class is kept by reference.
          const wanted = b?.kind === "record" && b.cls ? this.instanceClasses(this.c.checker.getTypeAtLocation(e.left)) : null;
          if (wanted && this.needRef(wanted)) this.c.error(e.left, "This variable is given another instance: its class is kept by reference.");
          else if (b?.kind === "record") this.c.error(e.left, "A record is assigned field by field: p.lives = 3.");
          else if ((ts.isPropertyAccessExpression(this.unwrap(e.left)) || ts.isElementAccessExpression(this.unwrap(e.left))) && this.evaluate(e.left)) this.c.error(e.left, "This object is computed when the script is built. Declare it with let inside the program to make it a record of variables.");
          else this.c.error(e.left, "Only the program's let variables can be assigned.");
          return;
        }
        if (target.kind === "unit") {
          if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "A unit takes = only."); return; }
          const value = this.unitExpr(e.right);
          if (value) this.emit({ kind: "assignUnit", target: target.id, value, at: this.at(e), label: this.label(e) }, e);
          return;
        }
        if (target.kind === "text") { this.assignText(e, target, op); return; }
        if (target.kind !== "number") {
          if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "Booleans take = only."); return; }
          this.emit({ kind: "assignBool", target: target.id, value: this.boolValue(e.right), at: this.at(e), label: this.label(e) }, e);
          return;
        }
        if (op === ts.SyntaxKind.EqualsToken) {
          const value = this.num(e.right);
          if (value) this.emit({ kind: "assign", target: target.id, value, at: this.at(e), label: this.label(e) }, e);
          return;
        }
        const arith = compoundOp(ts, op);
        if (!arith) { this.c.error(e, "Only = += -= *= /= %= &= |= ^= <<= >>= >>>= assign a number."); return; }
        const rhs = this.num(e.right);
        if (!rhs) return;
        this.emit({ kind: "assign", target: target.id, value: this.mark({ kind: "binary", op: arith, left: varRef(target), right: rhs, at: this.at(e), label: this.label(e) }, e), at: this.at(e), label: this.label(e) }, e);
        return;
      }
      this.c.error(e, "Only assignments and calls can stand as statements.");
      return;
    }
    if ((ts.isPostfixUnaryExpression(e) || ts.isPrefixUnaryExpression(e)) && (e.operator === ts.SyntaxKind.PlusPlusToken || e.operator === ts.SyntaxKind.MinusMinusToken)) {
      const op = e.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-";
      const member = this.unitMember(e.operand);
      const cell = member ? undefined : this.evaluate(e.operand)?.value;
      if (member || isTable(cell)) {
        // u.kills++, stats(units.TerranMarine).minerals--: the field read, moved by one, written back.
        if (member && worksOnce(member.unit)) member.unit = this.unitTemp(member.unit, e.operand);
        const now = member ? this.unitField(e.operand, member) : this.num(e.operand);
        if (!now) return;
        const value = this.mark<NumExpr>({ kind: "binary", op, left: now, right: num(1), at: this.at(e), label: this.label(e) }, e);
        if (member) this.unitWrite(e, member, value);
        else this.tableWrite(e, cell as TableValue, value);
        return;
      }
      const operand = this.unwrap(e.operand);
      const fieldCell = this.bindingOf(operand);
      const el = fieldCell?.kind === "cell" ? { a: fieldCell.a, index: fieldCell.index } : ts.isElementAccessExpression(operand) ? this.elementOf(operand) : undefined;
      if (el === null) return;
      if (el) {
        if (el.a.kind !== "number") { this.c.error(e, "++ / -- apply to numbers."); return; }
        if (this.onlyRead(el.a, e)) return;
        if (el.a.values) { this.c.error(e, `${el.a.name} was computed when the script was built and is only read in a program; declare it with let inside the program to write to it.`); return; }
        const index = this.placeIndex(el.index, e.operand);
        const now: NumExpr = { kind: "element", array: el.a.id, index, at: this.at(e) };
        this.emit({ kind: "store", array: el.a.id, index, value: this.mark<NumExpr>({ kind: "binary", op, left: now, right: num(1), at: this.at(e), label: this.label(e) }, e), at: this.at(e), label: this.label(e) }, e);
        return;
      }
      // `count!++` of a number or nothing (B9): the value moves; whether there is one stays.
      const maybe = this.placed(this.bindingOf(e.operand), e.operand);
      if (maybe?.kind === "maybe" && (maybe.value.kind === "var" || maybe.value.kind === "cell")) {
        const now = this.valueOf(maybe.value, "number", e) as NumExpr | null;
        if (!now) return;
        const value = this.mark<NumExpr>({ kind: "binary", op, left: now, right: num(1), at: this.at(e), label: this.label(e) }, e);
        if (maybe.value.kind === "var") this.emit({ kind: "assign", target: maybe.value.v.id, value, at: this.at(e), label: this.label(e) }, e);
        else this.emit({ kind: "store", array: maybe.value.a.id, index: maybe.value.index, value, at: this.at(e), label: this.label(e) }, e);
        return;
      }
      const target = this.varOf(e.operand);
      if (!target || target.kind !== "number") { this.c.error(e, "++ / -- apply to number variables."); return; }
      const value = this.mark<NumExpr>({ kind: "binary", op: e.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-", left: varRef(target), right: num(1), at: this.at(e), label: this.label(e) }, e);
      this.emit({ kind: "assign", target: target.id, value, at: this.at(e), label: this.label(e) }, e);
      return;
    }
    if (ts.isCallExpression(e)) { this.callStatement(e); return; }
    this.c.error(e, "Only assignments and calls can stand as statements.");
  }

  /** A call standing as a statement: a function of the body, a game function, an action with a variable amount, or a game call. */
  private callStatement(e: TS.CallExpression) {
    const { ts } = this;
    if (e.expression.kind === ts.SyntaxKind.SuperKeyword) { this.superCall(e); return; }
    const method = this.methodCall(e);
    if (method !== undefined) { if (method) this.emit({ kind: "call", call: method, at: method.at, label: method.label }, e); return; }
    if (ts.isIdentifier(e.expression)) {
      const decl = this.gameDeclaration(e.expression);
      const call = this.userCall(e);
      if (call !== undefined) { if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e); return; }
      if (decl) { this.c.error(e, `${e.expression.text} is not a function.`); return; }
    } else if (!ts.isPropertyAccessExpression(e.expression)) {
      // `handlers[i](p)`, `make()()` (B3): a function the program keeps, called through its number.
      const call = this.userCall(e);
      if (call !== undefined) { if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e); return; }
    }
    if (ts.isPropertyAccessExpression(e.expression)) {
      const method = e.expression.name.text;
      if (method === "forEach" || SEARCHES.has(method)) {
        const over = this.overOf(e.expression.expression);
        if (over && method === "forEach") { this.forEachCall(e, over); return; }
        if (over) { this.c.error(e, `${this.overName(over)}.${method}(…) is a value: use it in an if or store it.`); return; }
      }
      if (LIST_MAKERS.has(method) && this.makesList(e)) { this.madeList(e, undefined, e); return; }
      const list = this.arrayOf(e.expression.expression) ?? this.listHere(e.expression.expression);
      if (list?.kind === "grid") { this.gridCall(e, list, method); return; }
      if (list?.kind === "lists") { this.listsCall(e, list, method); return; }
      if (list?.kind === "array") { this.arrayCall(e, list.a, e.expression.name.text, "statement"); return; }
      if (list?.kind === "records") { this.recordsCall(e, list, e.expression.name.text); return; }
      if (list?.kind === "units") { this.unitsCall(e, list, e.expression.name.text); return; }
      if (list?.kind === "texts") {
        if (method === "forEach") {
          this.textsLoop(list, e, (item, i) => { const call = this.callback(e.arguments[0], "forEach", [item, { kind: "var", v: i }, list], "void", e); if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e); });
          return;
        }
        this.textsCall(e, list, method);
        return;
      }
      if (list?.kind === "hash") {
        if (method === "forEach") { this.hashForEach(e, list); return; }
        this.hashMethod(e, list, method, "statement");
        return;
      }
      const made = list?.kind === "keyed" ? list : !list && e.arguments.length && !this.evaluate(e.arguments[0]) ? this.collectionOf(e.expression.expression) : undefined;
      if (made) { this.keyedCall(e, made, e.expression.name.text, "statement"); return; }
      const member = this.unitMember(e.expression);
      if (member) { this.unitCall(e, member); return; }
      // (No unit, which was said: nothing more of the line.)
      if (this.isUnitTyped(e.expression.expression)) return;
      // `ops.add(1, 2)`, `this.onDone()` (B3): a function kept in a field.
      const call = this.userCall(e);
      if (call !== undefined) { if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e); return; }
    }
    if (this.isLibraryCall(e, "random")) { this.c.error(e, "random() does nothing on its own; test it in an if, or assign it to a variable."); return; }
    if (this.isSleep(e)) { this.sleepStatement(e); return; }
    if (this.isLibraryCall(e, "rose") || this.isLibraryCall(e, "once")) { this.c.error(e, "rose() / once() are conditions: test them in an if."); return; }
    if (this.isLibraryCall(e, "shared")) { this.c.error(e, "shared() goes on a declaration: let total = shared(0)."); return; }
    if (this.isLibraryCall(e, "print")) { this.printStatement(e); return; }
    if (this.isLibraryCall(e, "select")) { this.selectStatement(e); return; }
    if (this.isLibraryCall(e, "centerLocation")) { this.centerLocation(e); return; }
    if (this.isLibraryCall(e, "keyPressed") || this.isLibraryCall(e, "keyHeld") || this.isLibraryCall(e, "clicked") || this.isLibraryCall(e, "mouse") || this.isLibraryCall(e, "chatted")) { this.c.error(e, "This asks what a player did and does nothing on its own: test it in an if, or keep it in a const."); return; }
    const query = this.unitQueryName(e);
    if (query !== null) {
      this.c.error(e, UNIT_QUERIES[query].pick ? `${query}() finds a unit and does nothing on its own: const u = ${query}(…); if (u) u.kill();` : `${query}() names units and does nothing on its own: for (const u of ${query}(…)) { … }`);
      return;
    }
    const callee = this.evaluate(e.expression)?.value;
    if (isGameFunction(callee)) { const call = this.gameCall(e, callee); if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e); return; }
    if (isReader(callee) || (isBuilder(callee) && callee.kind === "condition" && READ_ARITY.get(callee.ident) === e.arguments.length)) { this.c.error(e, "This reads a value and does nothing on its own: assign it to a variable, or compare it in an if."); return; }
    if (isBuilder(callee)) {
      if (callee.kind === "action" && callee.def.type === ActionType.DisplayText && e.arguments[0] && !this.evaluate(e.arguments[0])) {
        // displayText(`${gold} gold`): the text has the program's values in it, so it is printed, for the current player as displayText is.
        const parts = this.textOf(e.arguments[0]);
        if (parts) this.emitPrint(parts, CURRENT_PLAYER, "chat", e);
        return;
      }
      if (callee.kind === "action") { this.actionWithVars(e, callee.ident, callee.def as Parameters<typeof scriptParams>[0]); return; }
      this.c.error(e, "This is a condition; test it in an if or a while.");
      return;
    }
    // `xs.flatMap((x) => …)`: a method of the program's that takes a function, which this one is not.
    if (ts.isPropertyAccessExpression(e.expression) && e.arguments.some((a) => ts.isArrowFunction(this.unwrap(a)) || ts.isFunctionExpression(this.unwrap(a)))) {
      this.c.error(e, `${e.expression.name.text}() is not one of the methods a program has that take a function: forEach, map, filter, find, findIndex, findLast, findLastIndex, some, every, reduce and sort.`);
      return;
    }
    // `u.pay(P2, 4)` through a namespace import: its actions are the program's to run (`actsInGame`), and a program runs
    // a function of the script's that it calls by its name.
    if (typeof callee === "function" && ts.isPropertyAccessExpression(e.expression) && (this.actsInGame(e) || this.goesOnWithUnit(e))) {
      this.keptInField(e, e.expression);
      return;
    }
    this.notConstant(e, "A call's arguments");
  }

  /* ── Control flow ── */

  /** A condition known when the script is built (a hoisted boolean, number or text): true, false, or undefined when it must be tested in the game. */
  private knownCondition(expr: TS.Expression): boolean | undefined {
    const narrowed = this.knownTypeof(expr) ?? this.knownIn(expr);
    if (narrowed !== undefined) return narrowed;
    // A function known when the script is built is there (B3); an optional one left out is undefined, below.
    if (this.fnValueOf(expr)) return true;
    const h = this.evaluate(expr);
    if (!h) return undefined;
    if (h.value === undefined || h.value === null) return false;
    const v = h.value;
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "string") return v !== "";
    return undefined;
  }

  /**
   * `typeof shape === "number"`: known when the script is built, whatever `shape` is bound to — a value known then
   * (its own typeof), or a variable of the program (its kind). So a function written for two kinds of argument, as
   * TypeScript narrows them, is inlined with only the side its argument takes (`fog.draw(P1, x, y, 5)` and
   * `fog.draw(P1, x, y, heart)` are one function).
   */
  private knownTypeof(expr: TS.Expression): boolean | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (!ts.isBinaryExpression(e)) return undefined;
    const op = e.operatorToken.kind;
    const equal = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
    if (!equal && op !== ts.SyntaxKind.ExclamationEqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsToken) return undefined;
    const left = this.unwrap(e.left), right = this.unwrap(e.right);
    const [of, word] = ts.isTypeOfExpression(left) && ts.isStringLiteralLike(right) ? [left, right.text] : ts.isTypeOfExpression(right) && ts.isStringLiteralLike(left) ? [right, left.text] : [null, ""];
    if (!of) return undefined;
    const kind = this.typeofOf(of.expression);
    return kind === undefined ? undefined : (kind === word) === equal;
  }

  /**
   * `"brushes" in shape`: known when the script is built when `shape` is a value known then — the other way TypeScript
   * narrows a union of objects (a picture or a video). A variable of the program has no fields to ask about.
   */
  private knownIn(expr: TS.Expression): boolean | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.InKeyword) return undefined;
    const key = this.unwrap(e.left);
    if (!ts.isStringLiteralLike(key)) return undefined;
    const b = this.bindingOf(e.right);
    const v = b?.kind === "value" ? b.value : b ? undefined : this.evaluate(e.right)?.value;
    return typeof v === "object" && v !== null && !isGameValue(v) ? key.text in v : undefined;
  }

  /** What `typeof` would say of an expression, when the compiler knows: a value known when the script is built, or a binding of the program. */
  private typeofOf(expr: TS.Expression): string | undefined {
    const b = this.bindingOf(expr);
    if (b?.kind === "value") return typeof b.value;
    if (b?.kind === "var") return b.v.kind === "text" ? "string" : b.v.kind === "unit" ? "object" : b.v.kind;
    if (b) return "object";
    const h = this.evaluate(expr);
    return h && !isGameValue(h.value) ? typeof h.value : undefined;
  }

  private ifStatement(s: TS.IfStatement, ctx: Ctx) {
    const known = this.knownCondition(s.expression);
    if (known !== undefined) {
      // Known when the script is built: only the side that runs is compiled, and the other is never evaluated either.
      const live = known ? s.thenStatement : s.elseStatement;
      if (live) this.statement(live, ctx);
      return;
    }
    const cond = this.bool(s.expression);
    if (cond.kind === "const" && !cond.value) {
      // The condition failed to compile: as before, the then side is not walked and the else side is what remains.
      if (s.elseStatement) this.statement(s.elseStatement, ctx);
      return;
    }
    // Two numbers known once compiled — a parameter of an inlined function bound to a build-time value, compared with
    // one (`if (size == 3)` in a library's function): only the side that runs is compiled, as for a known condition.
    const folded = foldedCompare(cond);
    if (folded !== undefined) {
      const live = folded ? s.thenStatement : s.elseStatement;
      if (live) this.statement(live, ctx);
      return;
    }
    const then = this.sub(s.thenStatement, ctx);
    const otherwise = s.elseStatement ? this.sub(s.elseStatement, ctx) : undefined;
    this.emit({ kind: "if", cond, then, ...(otherwise ? { else: otherwise } : {}), at: this.at(s), label: this.label(s) }, s);
  }

  /** A loop condition known false when the script is built: the loop is not compiled at all. */
  private neverRuns(condition: TS.Expression | undefined): boolean {
    if (!condition) return false;
    const h = this.evaluate(condition);
    return !!h && !h.value && !isCondition(h.value);
  }

  /** A loop's test: absent for `while (true)` and any condition known true when the script is built. */
  private loopCondition(condition: TS.Expression | undefined): BoolExpr | undefined {
    if (!condition) return undefined;
    const known = this.knownCondition(condition);
    if (known === true) return undefined;
    this.inLoopCondition++;
    try { return this.bool(condition); } finally { this.inLoopCondition--; }
  }

  private whileStatement(s: TS.WhileStatement, ctx: Ctx) {
    if (this.neverRuns(s.expression)) return;
    const cond = this.loopCondition(s.expression);
    const body = this.sub(s.statement, { fn: ctx.fn, canBreak: true, canContinue: true });
    this.emit({ kind: "while", ...(cond ? { cond } : {}), body, at: this.at(s), label: this.label(s) }, s);
  }

  private doStatement(s: TS.DoStatement, ctx: Ctx) {
    const body = this.sub(s.statement, { fn: ctx.fn, canBreak: true, canContinue: true });
    this.inLoopCondition++;
    let cond: BoolExpr;
    try { cond = this.bool(s.expression); } finally { this.inLoopCondition--; }
    const condLabel = `L${this.line(s)}: while (${s.expression.getText(this.body.sf).replace(/\s+/g, " ")})`;
    this.emit({ kind: "do", body, cond, at: this.at(s), label: this.label(s), condLabel }, s);
  }

  /**
   * `for (let i = 0; i < 3; i++)` with the start, the bound and the step known when the
   * script is built, and `i` never assigned in the body: unrolled like a `for…of`, `i`
   * bound to each value in turn — the loop runs in the cycle it is reached in, as the
   * source reads, and `i` is no variable of the program. Null when the loop is not of that form.
   */
  private unrollable(s: TS.ForStatement): { decl: TS.VariableDeclaration; values: number[] } | null {
    const { ts } = this;
    if (!s.initializer || !ts.isVariableDeclarationList(s.initializer) || s.initializer.declarations.length !== 1 || !s.condition || !s.incrementor) return null;
    const decl = s.initializer.declarations[0];
    if (!ts.isIdentifier(decl.name) || !decl.initializer) return null;
    const isVar = (e: TS.Expression) => { const u = this.unwrap(e); return ts.isIdentifier(u) && declarationOf(ts, this.c.checker, u) === decl; };
    const integer = (e: TS.Expression): number | null => { const h = this.evaluate(e); return h && typeof h.value === "number" && Number.isInteger(h.value) ? h.value : null; };
    const start = integer(decl.initializer);
    if (start === null) return null;
    const cond = this.unwrap(s.condition);
    if (!ts.isBinaryExpression(cond)) return null;
    let op = compareOp(ts, cond.operatorToken.kind);
    if (!op) return null;
    let bound: number | null;
    if (isVar(cond.left)) bound = integer(cond.right);
    else if (isVar(cond.right)) { bound = integer(cond.left); op = flipOp(op); }
    else return null;
    if (bound === null) return null;
    const inc = this.unwrap(s.incrementor);
    let step: number | null = null;
    if ((ts.isPostfixUnaryExpression(inc) || ts.isPrefixUnaryExpression(inc)) && isVar(inc.operand)) step = inc.operator === ts.SyntaxKind.PlusPlusToken ? 1 : inc.operator === ts.SyntaxKind.MinusMinusToken ? -1 : null;
    else if (ts.isBinaryExpression(inc) && isVar(inc.left) && (inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken || inc.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken)) {
      const k = integer(inc.right);
      if (k !== null) step = inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ? k : -k;
    }
    if (step === null || step === 0) return null;
    if (this.assigns(s.statement, decl)) return null;
    const values: number[] = [];
    for (let i = start; compareNumbers(i, op, bound); i += step) {
      values.push(i);
      if (values.length > MAX_UNROLL) throw new LowerError(`This for loop unrolls to more than ${MAX_UNROLL} iterations. Loop over a variable instead — let i = 0; while (i < ${bound}) { …; i++ } is a loop in the game, not ${MAX_UNROLL} copies of its body — or make the bound smaller.`);
    }
    return { decl, values };
  }

  private forStatement(s: TS.ForStatement, ctx: Ctx) {
    const { ts } = this;
    const unrolled = this.unrollable(s);
    if (unrolled) {
      this.emit({ kind: "remark", text: `Unrolled: ${unrolled.values.length} iteration${unrolled.values.length === 1 ? "" : "s"}, the loop variable a value known when the script is built.`, short: `unrolled ×${unrolled.values.length}`, at: this.at(s) }, s);
      this.unrolledLoop(unrolled.decl, unrolled.values, s.statement, s, ctx);
      return;
    }
    const outer = this.scope;
    this.scope = new Scope(outer);
    if (s.initializer) {
      if (ts.isVariableDeclarationList(s.initializer)) this.declare(s.initializer);
      else this.expressionStatement(s.initializer);
    }
    if (this.neverRuns(s.condition)) { this.scope = outer; return; }
    const cond = this.loopCondition(s.condition);
    const body = this.sub(s.statement, { fn: ctx.fn, canBreak: true, canContinue: true });
    // A `let` of the loop a kept function uses is one for each turn, as JavaScript's is: a copy of the environment before the update.
    const renew = this.scopeEnv.has(this.scope) ? this.renewEnv(this.scope, s) : [];
    const update = [...renew, ...(s.incrementor ? this.collect(() => this.expressionStatement(s.incrementor!)) : [])];
    this.scope = outer;
    this.emit({ kind: "for", ...(cond ? { cond } : {}), update, body, at: this.at(s), label: this.label(s) }, s);
  }

  /** The body compiled once per value, the declaration bound to that value; `break` leaves, `continue` goes on with the next. */
  private unrolledLoop(decl: TS.Node, values: unknown[], body: TS.Statement, s: TS.Node, ctx: Ctx) {
    const iterations: Stmt[][] = [];
    for (const item of values) {
      const scope = new Scope(this.scope);
      scope.bind(decl, { kind: "value", value: item });
      iterations.push(this.collect(() => this.block([body], { fn: ctx.fn, canBreak: true, canContinue: true }, scope)));
    }
    this.emit({ kind: "unrolled", iterations, at: this.at(s), label: this.label(s) }, s);
  }

  /**
   * `for (const w of waves)` over a list known when the script is built: unrolled, the body
   * compiled once per element with `w` bound to that element's value.
   */
  /**
   * `for (const k of seen)`, `for (const [k, v] of lost)`, `for (const k of lost.keys())`: every id there is, in order, the
   * body for those that are present — k and v copies, as they are in TypeScript, so the body may set and delete as it goes.
   * False when the loop is not over a Map or a Set.
   */
  private keyedLoop(s: TS.ForOfStatement, decl: TS.VariableDeclaration, ctx: Ctx): boolean {
    const { ts } = this;
    let source = this.unwrap(s.expression);
    let part: "keys" | "values" | "entries" | undefined;
    if (ts.isCallExpression(source) && ts.isPropertyAccessExpression(source.expression) && source.arguments.length === 0 && ["keys", "values", "entries"].includes(source.expression.name.text)) {
      part = source.expression.name.text as "keys" | "values" | "entries";
      source = this.unwrap(source.expression.expression);
    }
    const bound = this.bindingOf(source);
    if (bound?.kind === "hash") {
      // A Map or a Set over any number: its entries in the order they went in.
      const h = bound;
      const what = part ?? (h.as === "map" ? "entries" : "keys");
      const keysOnly = h.as === "set" || what === "keys";
      const scope = new Scope(this.scope);
      const names: { node: TS.Node; of: "key" | "value" }[] = [];
      if (ts.isIdentifier(decl.name)) {
        if (what === "entries" && h.as === "map") { this.c.error(decl.name, `A Map gives a key and a value a turn: for (const [key, value] of ${h.name}).`); return true; }
        names.push({ node: decl, of: keysOnly ? "key" : "value" });
      } else if (ts.isArrayBindingPattern(decl.name) && what === "entries") {
        const [k, v] = decl.name.elements;
        if (k && ts.isBindingElement(k) && ts.isIdentifier(k.name)) names.push({ node: k, of: "key" });
        if (v && ts.isBindingElement(v) && ts.isIdentifier(v.name)) names.push({ node: v, of: h.as === "map" ? "value" : "key" });
      } else { this.c.error(decl.name, `for…of over ${h.name} takes ${h.as === "map" ? "[key, value]" : "one variable"}.`); return true; }
      this.hashLoop(h, s, (key, value) => {
        for (const n of names) scope.bind(n.node, { kind: "var", v: n.of === "key" || !value ? key : value });
        this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope);
      });
      return true;
    }
    const table = bound?.kind === "keyed" ? bound : undefined;
    if (!table) return false;
    if (table.as === "record" || !table.present) { this.c.error(s.expression, `${table.name} is a Record: it has a value for every key, so there is nothing to go through. A Map or a Set knows which keys it has.`); return true; }
    part ??= table.as === "map" ? "entries" : "keys";
    if ((part !== "keys" && table.as === "set") || (part !== "keys" && !table.values)) part = "keys";
    if (table.literals) { this.literalKeyedLoop(s, decl, table as Keyed & { literals: readonly string[] }, part, ctx); return true; }
    const at = this.at(s);
    const label = this.label(s);
    const i = this.newVar(`(key of ${table.name})`, "number", at, { temp: true });
    const scope = new Scope(this.scope);
    const declared: Stmt[] = [];
    const bindKey = (node: TS.Node, name: string) => { const k = this.newVar(name, "number", this.sourceOf(node)); declared.push({ kind: "declare", decl: k, init: varRef(i), at, label }); scope.bind(node, { kind: "var", v: k }); };
    const bindValue = (node: TS.Node, name: string) => {
      const a = table.values!;
      const v = this.newVar(name, a.kind, this.sourceOf(node), { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) });
      declared.push({ kind: "declare", decl: v, init: { kind: "element", array: a.id, index: varRef(i), at }, at, label });
      scope.bind(node, { kind: "var", v });
    };
    if (ts.isIdentifier(decl.name)) {
      if (part === "entries") { this.c.error(decl.name, `A Map gives a key and a value a turn: for (const [key, value] of ${table.name}).`); return true; }
      if (part === "keys") bindKey(decl, decl.name.text); else bindValue(decl, decl.name.text);
    } else if (ts.isArrayBindingPattern(decl.name) && part === "entries") {
      const [k, v] = decl.name.elements;
      if (k && ts.isBindingElement(k) && ts.isIdentifier(k.name)) bindKey(k, k.name.text);
      if (v && ts.isBindingElement(v) && ts.isIdentifier(v.name)) bindValue(v, v.name.text);
    } else {
      this.c.error(decl.name, `for…of over ${table.name} takes ${table.as === "map" ? "[key, value]" : "one variable"}.`);
      return true;
    }
    const inner = this.collect(() => { for (const d of declared) this.emit(d, s); this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope); });
    this.emit({ kind: "declare", decl: i, init: num(0), at, label }, s);
    this.emit({ kind: "remark", text: `goes through ${table.domain} keys`, short: `${table.domain} keys`, at, label } as Stmt, s);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: num(table.domain), at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }],
      body: [{ kind: "if", cond: { kind: "element", array: table.present.id, index: varRef(i), at }, then: inner, at, label }], at, label }, s);
    return true;
  }

  /** `for (const [k, v] of m)` over a Map keyed by texts of a union: unrolled, a key each, its body for the keys present — the key a text known when built. */
  private literalKeyedLoop(s: TS.ForOfStatement, decl: TS.VariableDeclaration, table: Keyed & { literals: readonly string[] }, part: "keys" | "values" | "entries", ctx: Ctx) {
    const { ts } = this;
    const at = this.at(s), label = this.label(s);
    const names: { node: TS.Node; of: "key" | "value" }[] = [];
    if (ts.isIdentifier(decl.name)) {
      if (part === "entries") { this.c.error(decl.name, `A Map gives a key and a value a turn: for (const [key, value] of ${table.name}).`); return; }
      names.push({ node: decl, of: part === "keys" ? "key" : "value" });
    } else if (ts.isArrayBindingPattern(decl.name) && part === "entries") {
      const [k, v] = decl.name.elements;
      if (k && ts.isBindingElement(k) && ts.isIdentifier(k.name)) names.push({ node: k, of: "key" });
      if (v && ts.isBindingElement(v) && ts.isIdentifier(v.name)) names.push({ node: v, of: "value" });
    } else { this.c.error(decl.name, `for…of over ${table.name} takes ${table.as === "map" ? "[key, value]" : "one variable"}.`); return; }
    const iterations: Stmt[][] = table.literals.map((text, i) => {
      const scope = new Scope(this.scope);
      const declared: Stmt[] = [];
      for (const n of names) {
        if (n.of === "key") { scope.bind(n.node, { kind: "value", value: text }); continue; }
        const a = table.values!;
        const v = this.newVar((n.node as TS.NamedDeclaration).name!.getText(this.body.sf), a.kind, this.sourceOf(n.node), { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) });
        declared.push({ kind: "declare", decl: v, init: { kind: "element", array: a.id, index: num(i), at }, at, label });
        scope.bind(n.node, { kind: "var", v });
      }
      const body = this.collect(() => { for (const d of declared) this.emit(d, s); this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope); });
      return [{ kind: "if", cond: { kind: "element", array: table.present!.id, index: num(i), at }, then: body, at, label } as Stmt];
    });
    this.emit({ kind: "unrolled", iterations, at, label }, s);
  }

  private forOfStatement(s: TS.ForOfStatement, ctx: Ctx) {
    const { ts } = this;
    const decl = ts.isVariableDeclarationList(s.initializer) && s.initializer.declarations.length === 1 ? s.initializer.declarations[0] : undefined;
    if (decl && this.generatorLoop(s, decl, ctx)) return;
    if (s.awaitModifier) { this.c.error(s, "for await walks a generator here: for await (const w of waves()) { … }, waves an async function*."); return; }
    if (decl && this.keyedLoop(s, decl, ctx)) return;
    if (!decl) { this.c.error(s.initializer, "for…of takes one variable: for (const w of waves) { … }."); return; }
    if (!ts.isIdentifier(decl.name)) {
      // `for (const { count, delay } of waves)`: the loop forEach would be, the item taken apart at the top of each turn.
      const pattern = decl.name;
      const list = this.overOf(s.expression);
      if (!list) { this.notConstant(s.expression, "What a for…of loop runs over"); return; }
      const scope = new Scope(this.scope);
      this.loopOf(list, s, "(item)", (item) => {
        const outer = this.scope;
        this.scope = scope;
        try { if (this.bindPattern(pattern, decl, item, scope)) this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, new Scope(scope)); } finally { this.scope = outer; }
      });
      return;
    }
    if (this.isTextTyped(s.expression) && !this.evaluate(s.expression)) {
      // `for (const ch of s)`: the text walked once, a character a turn.
      const of = this.text(s.expression);
      if (!of) return;
      const v = this.newVar(decl.name.text, "text", this.sourceOf(decl.name), { text: "made" });
      const scope = new Scope(this.scope);
      scope.bind(decl, { kind: "var", v });
      const body = this.collect(() => this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope));
      this.emit({ kind: "textLoop", decl: v, of, body, at: this.at(s), label: this.label(s) }, s);
      return;
    }
    const over = this.listOf(s.expression);
    if (over?.kind === "texts") {
      // `for (const t of names)`: the text at each place, as it is when the turn reads it.
      const scope = new Scope(this.scope);
      this.textsLoop(over, s, (item) => { scope.bind(decl, item); this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope); });
      return;
    }
    if (over?.kind === "grid" || over?.kind === "lists") {
      const scope = new Scope(this.scope);
      this.loopOf(over, s, decl.name.text, (row) => { scope.bind(decl, row); this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope); });
      return;
    }
    if (over?.kind === "units") {
      // The unit of the turn is a variable of its own, taken from the three cells: a unit is a reference whichever way it is held.
      const i = this.newVar(`(index of ${over.name})`, "number", this.at(s), { temp: true });
      const v = this.newVar(decl.name.text, "unit", this.sourceOf(decl.name));
      const scope = new Scope(this.scope);
      scope.bind(decl, { kind: "var", v });
      const at = this.at(s);
      const label = this.label(s);
      const body = this.collect(() => {
        this.emit({ kind: "declare", decl: v, init: this.unitAtIndex(over, varRef(i), s), at, label }, s);
        this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope);
      });
      this.emit({ kind: "declare", decl: i, init: num(0), at, label }, s);
      this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: over.ptr.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body, at, label }, s);
      return;
    }
    if (over?.kind === "records") {
      // The record of the turn is the array's own, as an object of a TypeScript array is: what the body writes through it stays.
      const first = [...over.fields.values()][0];
      const i = this.newVar(`(index of ${over.name})`, "number", this.at(s), { temp: true });
      const scope = new Scope(this.scope);
      scope.bind(decl, this.rowOf(over, varRef(i)));
      const at = this.at(s);
      const label = this.label(s);
      const body = this.collect(() => this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope));
      this.emit({ kind: "declare", decl: i, init: num(0), at, label }, s);
      this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: first.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body, at, label }, s);
      return;
    }
    if (over?.kind === "array") {
      // An array of the program: a loop the game runs, the variable a copy of the cell of the turn, as TypeScript's is.
      const a = over.a;
      const i = this.newVar(`(index of ${a.name})`, "number", this.at(s), { temp: true });
      const v = this.newVar(decl.name.text, a.kind, this.sourceOf(decl.name), { ...(a.bits ? { bits: a.bits } : {}), ...(a.unsigned ? { unsigned: true } : {}) });
      const scope = new Scope(this.scope);
      scope.bind(decl, { kind: "var", v });
      const at = this.at(s);
      const label = this.label(s);
      const cell = { kind: "element" as const, array: a.id, index: varRef(i), at };
      const body = this.collect(() => {
        this.emit({ kind: "declare", decl: v, init: cell, at, label }, s);
        this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope);
      });
      this.emit({ kind: "declare", decl: i, init: num(0), at, label }, s);
      this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: a.id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body, at, label }, s);
      return;
    }
    let h = this.evaluate(s.expression);
    let parts: AskParts = {};
    if (!h) {
      const asked = this.unitAsk(s.expression);
      if (asked === null) return;
      if (!asked) { this.notConstant(s.expression, "What a for…of loop runs over"); return; }
      h = { value: asked.value };
      parts = asked.parts;
    }
    if (isUnitQuery(h.value)) {
      const ask = this.askOf(h.value.filter, parts);
      if (!ask) return;
      // The units of the game: a loop the game runs, the variable the unit of the turn.
      const v = this.newVar(decl.name.text, "unit", this.sourceOf(decl.name));
      const scope = new Scope(this.scope);
      scope.bind(decl, { kind: "var", v });
      const body = this.collect(() => this.block([s.statement], { fn: ctx.fn, canBreak: true, canContinue: true }, scope));
      this.emit({ kind: "unitLoop", decl: v, filter: ask.filter, body, at: this.at(s), label: this.label(s) }, s);
      return;
    }
    let items: unknown[];
    try {
      const iterable = typeof h.value === "string" || (typeof h.value === "object" && h.value !== null && Symbol.iterator in h.value);
      if (!iterable) { this.c.error(s.expression, `for…of runs over a list, got ${describe(h.value)}.`); return; }
      items = Array.from(h.value as Iterable<unknown>);
    } catch (err) {
      this.c.error(s.expression, `for…of: ${(err as Error).message}`);
      return;
    }
    this.unrolledLoop(decl, items, s.statement, s, ctx);
  }

  /**
   * `switch (x) { case 1: … break; case 2: … default: … }` over a number: the cases
   * tested in order, then the bodies in source order — a body without `break` falls
   * through to the next, as in TypeScript. Case values are known when the script is built.
   */
  private switchStatement(s: TS.SwitchStatement, ctx: Ctx) {
    const { ts } = this;
    if (this.isTextTyped(s.expression)) { this.textSwitch(s, ctx); return; }
    const value = this.num(s.expression);
    if (!value) return;
    const clauses = s.caseBlock.clauses;
    // A case whose value could not be read keeps its body (it can be fallen into) but no test: NaN stands for that.
    const values: (number | null)[] = clauses.map((c) => {
      if (ts.isDefaultClause(c)) return null;
      const h = this.evaluate(c.expression);
      if (!h) { this.notConstant(c.expression, "A case value"); return Number.NaN; }
      const n = this.asInteger(h, c.expression);
      return n === null ? Number.NaN : n;
    });
    // Over a value known when the script is built (a size a library's function was given): only the case that applies,
    // and those it falls through into, are built, each with the value itself as its test, so the first is the one taken.
    let from = 0;
    if (value.kind === "const") {
      const v = value.value | 0;
      from = values.findIndex((n) => n !== null && (n | 0) === v);
      if (from < 0) from = values.indexOf(null);
      if (from < 0) return;
    }
    // (Those after the one that applies only as far as it falls through: a clause ending in break or return ends it.)
    let to = clauses.length;
    if (value.kind === "const") {
      const ends = (c: TS.CaseOrDefaultClause) => { const l = c.statements[c.statements.length - 1]; return !!l && (ts.isBreakStatement(l) || ts.isReturnStatement(l) || ts.isContinueStatement(l) || ts.isThrowStatement(l)); };
      to = from;
      while (to < clauses.length && !ends(clauses[to])) to++;
      to = Math.min(to + 1, clauses.length);
    }
    const scope = new Scope(this.scope);
    const cases = clauses.slice(from, to).map((c, i) => ({ value: value.kind === "const" ? value.value | 0 : values[from + i], body: this.collect(() => this.block(c.statements, { fn: ctx.fn, canBreak: true, canContinue: ctx.canContinue, exits: { break: [], continue: ctx.exits?.continue ?? [] } }, scope)) }));
    this.emit({ kind: "switch", value, cases, at: this.at(s), label: this.label(s) }, s);
  }

  /** `switch (s)` over a text: which case it is — the first whose text it equals — is worked out as a number, and the switch is over that. */
  private textSwitch(s: TS.SwitchStatement, ctx: Ctx) {
    const { ts } = this;
    const given = this.text(s.expression);
    if (!given) return;
    // (A text known when the script is built — `switch (MODE)` of a const — is matched now: the case it falls into is
    // the one taken, and no text is compared in the game.)
    const known = given.kind === "text" ? given.text : undefined;
    const of = known === undefined ? this.textTemp(given, s.expression) : given;
    const clauses = s.caseBlock.clauses;
    const at = this.at(s), label = this.label(s);
    let which: NumExpr = num(-1);
    const values: (number | null)[] = clauses.map((c, i) => (ts.isDefaultClause(c) ? null : i));
    for (let i = clauses.length - 1; i >= 0; i--) {
      const c = clauses[i];
      if (ts.isDefaultClause(c)) continue;
      const h = this.evaluate(c.expression);
      if (!h || typeof h.value !== "string" || hasTextMark(h.value)) { this.notConstant(c.expression, "A case's text"); values[i] = Number.NaN; continue; }
      if (known !== undefined) { if (h.value === known) which = num(i); continue; }
      which = { kind: "ternary", cond: { kind: "textCompare", op: "==", left: of, right: { kind: "text", text: h.value }, at, label }, whenTrue: num(i), whenFalse: which, at, label };
    }
    const scope = new Scope(this.scope);
    const cases = clauses.map((c, i) => ({ value: values[i], body: this.collect(() => this.block(c.statements, { fn: ctx.fn, canBreak: true, canContinue: ctx.canContinue, exits: { break: [], continue: ctx.exits?.continue ?? [] } }, scope)) }));
    this.emit({ kind: "switch", value: which, cases, at, label }, s);
  }

  /* ── An array of texts ── */

  /**
   * `const names: string[] = []`, `let lines = ["a", `b${n}`]`: an array of texts a program fills. It is an array of
   * records with one field, so a text is what it is in a row — three cells, the row owning its block — and what gives
   * rows their blocks back gives these theirs.
   */
  private declareTexts(name: string, initializer: TS.Expression, at: TS.Node): Texts | null {
    const { ts } = this;
    const init = this.unwrap(initializer);
    if (ts.isCallExpression(init) && this.isSplit(init)) return this.splitTexts(init, name, at);
    const shape: RowShape = new Map([[TEXT_FIELD, { kind: "text" }]]);
    const rows: RowValues[] = [];
    const whole = this.evaluate(init);
    const items: FieldSource[] = [];
    if (whole) {
      if (!Array.isArray(whole.value)) { this.c.error(init, `Expected a list of texts to start ${name} with, got ${describe(whole.value)}.`); return null; }
      items.push(...(whole.value as unknown[]).map((value) => ({ value })));
    } else if (ts.isArrayLiteralExpression(init) && !init.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) items.push(...init.elements.map((expr) => ({ expr })));
    else { this.c.error(init, `${name} is written out text by text (["a", \`b\${n}\`]), or starts empty and is pushed to.`); return null; }
    for (const item of items) {
      const row: RowValues = { cells: new Map(), fill: [] };
      if (!this.rowField(name, TEXT_FIELD, { kind: "text" }, item, row, init)) return null;
      rows.push(row);
    }
    const records = this.recordsFrom(name, shape, rows, init, at, this.body.plan.grows.has(at), undefined);
    if (!records) return null;
    this.emit({ kind: "remark", short: "an array of texts", text: `${name} holds texts a program makes: each is three cells — where it is, the block of the memory the programs share that it owns, its length — and its block goes back when the text is replaced, popped or cut off.`, at: this.at(at) }, at);
    return { kind: "texts", name, rows: records };
  }

  /** Whether a call is `s.split(…)` of a text of the program. */
  private isSplit(e: TS.CallExpression): boolean {
    return this.ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "split" && this.isTextTyped(e.expression.expression) && !this.evaluate(e);
  }

  /**
   * Whether the pieces of a `split` may be made ahead of the statement they are read in (`leads`) — or of the loop they
   * are read in the test of, when what it splits, and where, stay as they are while the loop runs.
   */
  private splitAhead(split: TS.CallExpression, at: TS.Node): boolean {
    const loop = this.testOf(at);
    if (!loop && (this.leads(at) || !this.staysPut(at))) return true;
    return [(split.expression as TS.PropertyAccessExpression).expression, ...split.arguments].every((x) => !this.does(x) && !this.changes([loop ?? this.topOf(at)], x));
  }

  /**
   * `s.split(sep)`, `s.split(sep, limit)`: an array of texts, the pieces between the matches, as JavaScript gives them —
   * an empty separator gives each character, none gives the text whole, and `limit` keeps the first so many.
   */
  private splitTexts(e: TS.CallExpression, name: string, at: TS.Node): Texts | null {
    const receiver = (e.expression as TS.PropertyAccessExpression).expression;
    const [sepArg, limitArg] = e.arguments;
    if (sepArg && this.ts.isRegularExpressionLiteral(this.unwrap(sepArg))) { this.c.error(sepArg, "split() of a program takes a text to split at, not a regular expression."); return null; }
    const of = this.text(receiver);
    const sep = sepArg ? this.text(sepArg) : null;
    const limit = limitArg ? this.num(limitArg) : null;
    if (!of || (sepArg && !sep) || (limitArg && !limit)) return null;
    const rows = this.recordsFrom(name, new Map([[TEXT_FIELD, { kind: "text" }]]), [], e, at, true);
    if (!rows) return null;
    const texts: Texts = { kind: "texts", name, rows };
    const columns = [...rows.fields.values()];
    const b = this.irAt(e);
    const s = b.txt("(split text)"), sp = b.txt("(separator)"), n = b.num("(length)"), sl = b.num("(separator length)"), lim = b.num("(limit)");
    const i = b.num("(found at)"), from = b.num("(from)"), k = b.num("(place)");
    const push = (t: TextExpr): Stmt[] => this.collect(() => {
      const place = b.num(`(row of ${name})`);
      this.out.push(b.when(b.cmp("<", { kind: "length", array: columns[0].id, at: b.at }, b.ref(lim)), this.collect(() => {
        this.emit(b.declare(place, { kind: "length", array: columns[0].id, at: b.at }), e);
        for (const a of columns) this.emit({ kind: "push", array: a.id, value: num(0), at: b.at, label: b.label }, e);
        this.storeTextAt(this.textAtIndex(texts, varRef(place)), t, e);
      })));
    });
    this.emit(b.declare(s, of), e);
    this.emit(b.declare(lim, limit ?? b.n(I32_MAX)), e);
    if (!sep) { this.out.push(...push(b.tref(s))); return texts; }
    this.emit(b.declare(sp, sep), e);
    this.emit(b.declare(n, b.len(b.tref(s))), e);
    this.emit(b.declare(sl, b.len(b.tref(sp))), e);
    this.emit(b.declare(from, b.n(0)), e);
    this.emit(b.declare(i, b.n(0)), e);
    this.emit(b.declare(k, b.n(0)), e);
    this.out.push(b.when(b.cmp("==", b.ref(sl), b.n(0)), [
      b.loop(b.cmp("<", b.ref(k), b.ref(n)), [...push(b.slice(b.tref(s), b.ref(k), b.add(b.ref(k), b.n(1)))), b.set(k, b.add(b.ref(k), b.n(1)))]),
    ], [
      b.set(i, b.find(b.tref(s), b.tref(sp))),
      b.loop(b.cmp(">=", b.ref(i), b.n(0)), [...push(b.slice(b.tref(s), b.ref(from), b.ref(i))), b.set(from, b.add(b.ref(i), b.ref(sl))), b.set(i, b.find(b.tref(s), b.tref(sp), b.ref(from)))]),
      ...push(b.slice(b.tref(s), b.ref(from))),
    ]));
    return texts;
  }

  /** `names[i]` as the text kept there. */
  private textAtIndex(of: Texts, index: NumExpr): Extract<Binding, { kind: "textAt" }> {
    return this.textCells(of.rows, TEXT_FIELD, index);
  }

  /**
   * `names.sort()`: in the order of the texts' characters, as JavaScript sorts texts (by their UTF-16 code units — "B"
   * before "a"); `names.sort((a, b) => …)` by the function. A row is moved whole, the block of the heap it owns with it.
   */
  private sortTexts(e: TS.CallExpression, of: Texts) {
    const at = this.at(e), label = this.label(e);
    const textIn = (b: Binding): Binding => (b.kind === "record" ? b.fields.get(TEXT_FIELD)! : b);
    const textOf = (b: Binding): TextExpr | null => {
      const t = textIn(b);
      if (t.kind === "textAt") return this.textAtCells(t, e);
      if (t.kind === "var" && t.v.kind === "text") return { kind: "textVar", id: t.v.id };
      this.c.error(e, "sort() of texts: a row that is not a text.");
      return null;
    };
    const fn = e.arguments[0];
    this.sortList(e, of.rows, (before, held) => {
      if (!fn) {
        const a = textOf(before), b = textOf(held);
        return a && b ? { kind: "textCompare", op: ">", left: a, right: b, at, label } : null;
      }
      const call = this.callback(fn, "sort", [textIn(before), textIn(held)], "any", e);
      if (!call) return null;
      if (call.result?.kind !== "number") { this.c.error(fn, "sort()'s function gives a number — below 0 when a goes first, above when b does."); return null; }
      return { kind: "compare", op: ">", left: this.mark<NumExpr>({ kind: "call", call }, e), right: num(0), at, label };
    });
  }

  /** `names.push(t)`, `names.pop()` standing on their own. */
  private textsCall(e: TS.CallExpression, of: Texts, method: string) {
    const at = this.at(e);
    const label = this.label(e);
    const columns = [...of.rows.fields.values()];
    if (method === "push" && e.arguments.length > 0) {
      // Worked out before any row is there: `names.push(names[0])` reads the array as it was.
      const texts: [TS.Expression, VarDecl][] = [];
      for (const arg of e.arguments) {
        const value = this.text(arg);
        if (!value) return;
        const held = this.newVar("(pushed)", "text", at, { temp: true, text: "made" });
        this.emit({ kind: "declare", decl: held, init: value, at, label }, arg);
        texts.push([arg, held]);
      }
      for (const [arg, held] of texts) {
        const place = this.newVar(`(row of ${of.name})`, "number", at, { temp: true });
        this.emit({ kind: "declare", decl: place, init: { kind: "length", array: columns[0].id, at }, at, label }, arg);
        for (const a of columns) { a.dynamic = true; this.emit({ kind: "push", array: a.id, value: num(0), at, label }, arg); }
        this.storeTextAt(this.textAtIndex(of, varRef(place)), { kind: "textVar", id: held.id }, arg);
        this.emit({ kind: "assignText", target: held.id, value: { kind: "text", text: "" }, at, label }, arg);
      }
      return;
    }
    if (method === "pop" && e.arguments.length === 0) { this.recordsCall(e, of.rows, "pop"); return; }
    if (method === "reverse") { this.reverseList(e, of.rows); return; }
    if (method === "sort") { this.sortTexts(e, of); return; }
    if (method === "shift" || method === "unshift" || method === "splice") {
      const sp = this.spliceArgs(e, method);
      if (!sp) return;
      const held: VarDecl[] = [];
      for (const x of sp.items) {
        const value = this.text(x);
        if (!value) return;
        const v = this.newVar("(item)", "text", at, { temp: true, text: "made" });
        this.emit({ kind: "declare", decl: v, init: value, at, label }, x);
        held.push(v);
      }
      const s0 = this.spliceRows(columns, of.rows, sp.start, sp.remove, held.length, e);
      held.forEach((v, i) => this.storeTextAt(this.textAtIndex(of, this.temp({ kind: "binary", op: "+", left: varRef(s0), right: num(i), at, label }, e, true)), { kind: "textVar", id: v.id }, e));
      return;
    }
    this.c.error(e, `An array of texts has push(text), pop(), shift(), unshift(text), splice(…), sort(), reverse(), length, [i], at(i), for…of, forEach, includes, indexOf, lastIndexOf and join; ${method}() is not one of them.`);
  }

  /** `names.includes(t)`, `names.indexOf(t)`: a function of the compiler's own, a loop over the texts that compares each. */
  private textsSearch(e: TS.CallExpression, of: Texts, method: "includes" | "indexOf" | "lastIndexOf"): NumExpr | BoolExpr | null {
    const at = this.at(e);
    const label = this.label(e);
    if (e.arguments.length !== 1) { this.c.error(e, `${method}() takes the text to look for.`); return null; }
    const wanted = this.text(e.arguments[0]);
    if (!wanted) return null;
    const w = this.newVar(`(${method} of ${of.name})`, "text", at, { temp: true, text: "made" });
    const i = this.newVar(`(index of ${of.name})`, "number", at, { temp: true });
    const result = this.newVar(`(${of.name}.${method} result)`, method === "includes" ? "boolean" : "number", at, { temp: true });
    const same: BoolExpr = { kind: "textCompare", op: "==", left: this.textAtCells(this.textAtIndex(of, varRef(i)), e), right: { kind: "textVar", id: w.id }, at, label };
    const call: Call = {
      name: `${of.name}.${method}`, at, label, params: [{ decl: w, init: wanted, label }], result: { decl: result, kind: method === "includes" ? "boolean" : "number" },
      body: [
        ...(method === "lastIndexOf" ? [
          { kind: "declare", decl: i, init: { kind: "binary", op: "-", left: { kind: "length", array: [...of.rows.fields.values()][0].id, at }, right: num(1), at, label }, at, label },
          { kind: "while", cond: { kind: "compare", op: ">=", left: varRef(i), right: num(0), at, label }, body: [{ kind: "if", cond: same, then: [{ kind: "return", value: varRef(i), at, label }], at, label }, { kind: "assign", target: i.id, value: { kind: "binary", op: "-", left: varRef(i), right: num(1), at, label }, at, label }], at, label },
        ] as Stmt[] : [
          { kind: "declare", decl: i, init: num(0), at, label },
          { kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: [...of.rows.fields.values()][0].id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "if", cond: same, then: [{ kind: "return", value: method === "includes" ? TRUE : varRef(i), at, label }], at, label }], at, label },
        ] as Stmt[]),
        { kind: "return", value: method === "includes" ? FALSE : num(-1), at, label },
      ],
    };
    return this.mark<NumExpr | BoolExpr>({ kind: "call", call }, e);
  }

  /* ── JSX: a text as elements, put together a piece at a time ── */

  /**
   * `<line>…</line>`, `<>…</>`: the text put together where the expression stands, into a buffer of its own
   * (`buildText`), and read where it is used (`built`) — never copied on the way, however many pieces it has.
   * A line break goes before every `<line>` but the first thing written; `{…}` is the program's value; `cond && …`,
   * `cond ? … : …` and `xs.map((x) => …)` are the program's if and loop. A colour is put back lazily: an element
   * that changed it leaves the next piece of its parent to say the parent's again.
   */
  private jsx(e: JsxNode): TextExpr | null {
    const { ts } = this;
    // The buffer is used up within the frame: nothing in the text may wait.
    const waits = (n: TS.Node): TS.Node | undefined => (ts.isAwaitExpression(n) || ts.isYieldExpression(n) ? n : ts.isFunctionLike(n) ? undefined : ts.forEachChild(n, waits));
    const waiting = waits(e);
    if (waiting) { this.c.error(waiting, "A text is put together within the frame it is shown in: nothing inside it can wait. Await before it, into a variable, and write the variable."); return null; }
    const at = this.at(e), label = this.label(e);
    const buffer = `jsx L${this.line(e)}#${this.nextId++}`;
    const b: JsxBuild = { buffer, pending: [], written: "no", shown: null, at, label };
    if (this.jsxFlowsLines(e)) {
      b.started = this.newVar("(something written)", "number", at, { temp: true });
      this.emit({ kind: "declare", decl: b.started, init: num(0), at, label }, e);
    }
    this.emit({ kind: "buildText", buffer, parts: [], reset: true, at, label }, e);
    this.jsxNode(e, b, { key: `c${DEFAULT_COLOR}`, part: { kind: "text", text: String.fromCharCode(DEFAULT_COLOR) } });
    this.jsxFlush(b, e);
    return this.mark<TextExpr>({ kind: "built", buffer }, e);
  }

  /** Whether a JSX text writes something inside a `{…}` — a condition or a loop — so whether a line break is due is known only in the game. */
  private jsxFlowsLines(e: TS.Node): boolean {
    const { ts } = this;
    // A component counts as braces: what it writes is worked out in its body, which may loop or choose.
    const component = (n: TS.Node): boolean => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && /^[A-Z]/.test(n.tagName.getText(this.body.sf)) && !Object.hasOwn(JSX_ELEMENTS, n.tagName.getText(this.body.sf));
    const inside = (n: TS.Node): boolean => (ts.isJsxExpression(n) && !!n.expression && !ts.isJsxAttribute(n.parent)) || component(n) || !!ts.forEachChild(n, (c) => inside(c) || undefined);
    return inside(e);
  }

  /** The pieces waiting, written as one `buildText`. */
  private jsxFlush(b: JsxBuild, node: TS.Node) {
    if (!b.pending.length) return;
    this.emit({ kind: "buildText", buffer: b.buffer, parts: b.pending, at: b.at, label: b.label }, node);
    b.pending = [];
  }

  /** Something visible is written: a line break first when the element is a line and something was written before it. */
  private jsxWrites(b: JsxBuild, node: TS.Node, line: boolean) {
    const { at, label } = b;
    if (line && b.written === "yes") b.pending.push({ kind: "text", text: "\n" });
    if (line && b.written === "maybe" && b.started) {
      this.jsxFlush(b, node);
      this.emit({ kind: "if", cond: { kind: "test", expr: varRef(b.started), at, label }, then: [{ kind: "buildText", buffer: b.buffer, parts: [{ kind: "text", text: "\n" }], at, label }], at, label }, node);
    }
    if (b.started && b.written !== "yes") this.emit({ kind: "assign", target: b.started.id, value: num(1), at, label }, node);
    b.written = "yes";
  }

  /** The colour of the element a piece is in, said unless it is the one showing. */
  private jsxColor(b: JsxBuild, color: JsxColor) {
    if (b.shown === color.key) return;
    b.pending.push(structuredClone(color.part));
    b.shown = color.key;
  }

  /** A colour attribute: known when the script is built (a name or a code), or the program's number. Null with a diagnostic. */
  private jsxColorOf(value: TS.Expression | TS.StringLiteral, tag: string): JsxColor | { dynamic: NumExpr } | null {
    const h = this.evaluate(value as TS.Expression);
    if (h && !isGameValue(h.value)) {
      const c = colorCode(h.value);
      if (c === null) { this.c.error(value, `<${tag}>'s color is one of ${Object.keys(TEXT_COLORS).join(", ")}, or a colour code from 0 to 255; got ${describe(h.value)}.`); return null; }
      return { key: `c${c}`, part: { kind: "text", text: c ? String.fromCharCode(c) : "" } };
    }
    const n = this.colorNumber(value as TS.Expression, tag);
    return n ? { dynamic: n } : null;
  }

  /** A colour worked out in the game as its code: a number, or `cond ? "cyan" : "white"` of names (`??` and nesting too). */
  private colorNumber(expr: TS.Expression, tag: string): NumExpr | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    const h = this.evaluate(e);
    if (h && !isGameValue(h.value)) {
      const c = colorCode(h.value);
      if (c === null) { this.c.error(e, `<${tag}>'s color is one of ${Object.keys(TEXT_COLORS).join(", ")}, or a colour code from 0 to 255; got ${describe(h.value)}.`); return null; }
      return num(c);
    }
    if (ts.isConditionalExpression(e)) {
      const known = this.knownCondition(e.condition);
      if (known !== undefined) return this.colorNumber(known ? e.whenTrue : e.whenFalse, tag);
      const cond = this.bool(e.condition);
      const a = this.colorNumber(e.whenTrue, tag), b = this.colorNumber(e.whenFalse, tag);
      return a && b ? this.mark<NumExpr>({ kind: "ternary", cond, whenTrue: a, whenFalse: b, at: this.at(e), label: this.label(e) }, e) : null;
    }
    return this.num(e);
  }

  /** A colour of the program's held in a variable of its own, so that saying it again reads the same number. */
  private jsxHeldColor(n: NumExpr, node: TS.Node): JsxColor {
    const at = this.at(node), label = this.label(node);
    const v = this.newVar("(colour)", "number", at, { temp: true });
    this.emit({ kind: "declare", decl: v, init: n, at, label }, node);
    return { key: `v${v.id}`, part: { kind: "char", expr: varRef(v) }, v };
  }

  /** An element's attributes by name: a string's text, or the expression in braces. Null with a diagnostic. */
  private jsxAttributes(e: TS.JsxElement | TS.JsxSelfClosingElement, tag: string): Map<string, TS.Expression | TS.StringLiteral> | null {
    const { ts } = this;
    const attributes = ts.isJsxElement(e) ? e.openingElement.attributes : e.attributes;
    const out = new Map<string, TS.Expression | TS.StringLiteral>();
    for (const a of attributes.properties) {
      if (!ts.isJsxAttribute(a) || !ts.isIdentifier(a.name)) { this.c.error(a, `<${tag}> takes its attributes one by one: ${JSX_ELEMENTS[tag].join(", ")}.`); return null; }
      const name = a.name.text;
      if (!JSX_ELEMENTS[tag].includes(name)) { this.c.error(a, JSX_ELEMENTS[tag].length ? `<${tag}> takes ${JSX_ELEMENTS[tag].join(", ")}; not ${name}.` : `<${tag}> takes no attributes.`); return null; }
      const init = a.initializer;
      if (!init) { this.c.error(a, `${name} needs a value: ${name}={…}.`); return null; }
      if (ts.isStringLiteral(init)) out.set(name, init);
      else if (ts.isJsxExpression(init) && init.expression) out.set(name, init.expression);
      else { this.c.error(a, `${name} needs a value: ${name}={…}.`); return null; }
    }
    return out;
  }

  /** An element, a fragment, or text between them, written in colour `color` (its parent's). */
  private jsxNode(e: TS.JsxChild | JsxNode, b: JsxBuild, color: JsxColor) {
    const { ts } = this;
    if (ts.isJsxText(e)) {
      const text = jsxWhitespace(e.text);
      if (!text) return;
      this.jsxWrites(b, e, false);
      this.jsxColor(b, color);
      b.pending.push({ kind: "text", text });
      return;
    }
    if (ts.isJsxExpression(e)) { if (e.expression) this.jsxChild(e.expression, b, color); return; }
    if (ts.isJsxFragment(e)) { for (const c of e.children) this.jsxNode(c, b, color); return; }
    const opening = ts.isJsxElement(e) ? e.openingElement : e;
    const tag = opening.tagName.getText(this.body.sf);
    if (!Object.hasOwn(JSX_ELEMENTS, tag) && /^[A-Z]/.test(tag)) {
      const done = this.jsxComponent(e as TS.JsxElement | TS.JsxSelfClosingElement, b, color);
      if (done !== undefined) return;
    }
    if (!Object.hasOwn(JSX_ELEMENTS, tag)) {
      this.c.error(opening.tagName, /^[A-Z]/.test(tag)
        ? `<${tag}>: a function of your own is called in braces in a text — {${tag[0].toLowerCase()}${tag.slice(1)}(…)} — and gives back a text. Elements are ${Object.keys(JSX_ELEMENTS).map((t) => `<${t}>`).join(", ")}.`
        : `<${tag}> is not an element of a text: they are ${Object.keys(JSX_ELEMENTS).map((t) => `<${t}>`).join(", ")}.`);
      return;
    }
    const attrs = this.jsxAttributes(e as TS.JsxElement | TS.JsxSelfClosingElement, tag);
    if (!attrs) return;
    const children: readonly TS.JsxChild[] = ts.isJsxElement(e) ? e.children : [];
    const own = (fallback: JsxColor | null): JsxColor | null | undefined => {
      const v = attrs.get("color");
      if (!v) return fallback;
      const c = this.jsxColorOf(v, tag);
      if (!c) return undefined;
      return "dynamic" in c ? this.jsxHeldColor(c.dynamic, e) : c;
    };
    switch (tag) {
      case "line": {
        const c = own({ key: `c${DEFAULT_COLOR}`, part: { kind: "text", text: String.fromCharCode(DEFAULT_COLOR) } });
        if (!c) return;
        this.jsxWrites(b, e, true);
        // A line says its colour at its start, whatever was showing at the end of the one before.
        b.shown = null;
        this.jsxColor(b, c);
        for (const child of children) this.jsxNode(child, b, c);
        return;
      }
      case "span": {
        const c = own(color);
        if (!c) return;
        for (const child of children) this.jsxNode(child, b, c);
        return;
      }
      case "cell": {
        if (children.length) { this.c.error(e, "<cell> is one square and holds nothing: <cell color={c} />."); return; }
        this.jsxWrites(b, e, false);
        const v = attrs.get("color");
        const c = v ? this.jsxColorOf(v, tag) : { key: "c0", part: { kind: "text" as const, text: "" } };
        if (!c) return;
        if (!("dynamic" in c)) {
          // Known when the script is built: filled in its colour, or empty.
          const filled = c.key !== "c0";
          this.jsxColor(b, filled ? c : { key: `c${EMPTY_COLOR}`, part: { kind: "text", text: String.fromCharCode(EMPTY_COLOR) } });
          b.pending.push({ kind: "text", text: filled ? FILLED_CELL : EMPTY_CELL });
          return;
        }
        // The program's colour: 0 is an empty square in the empty colour, anything else a filled one in it.
        const held = this.jsxHeldColor(c.dynamic, e);
        const at = this.at(e), label = this.label(e);
        const empty: BoolExpr = { kind: "compare", op: "==", left: varRef(held.v!), right: num(0), at, label };
        b.pending.push({ kind: "char", expr: { kind: "ternary", cond: empty, whenTrue: num(EMPTY_COLOR), whenFalse: varRef(held.v!), at, label } });
        b.pending.push({ kind: "value", text: { kind: "textTernary", cond: structuredClone(empty), whenTrue: { kind: "text", text: EMPTY_CELL }, whenFalse: { kind: "text", text: FILLED_CELL }, at, label } });
        b.shown = null;
        return;
      }
      case "bar": {
        if (children.length) { this.c.error(e, "<bar> holds nothing: <bar value={hp} max={100} />."); return; }
        const at = this.at(e), label = this.label(e);
        const value = attrs.get("value"), max = attrs.get("max");
        if (!value || !max) { this.c.error(e, "<bar> takes value and max: <bar value={hp} max={100} width={20} />."); return; }
        const w = attrs.get("width");
        const width = w ? this.evaluate(w as TS.Expression)?.value : 10;
        if (typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 60) { this.c.error(w ?? e, "<bar>'s width is known when the script is built: a whole number from 1 to 60."); return; }
        const c = own({ key: `c${TEXT_COLORS.green}`, part: { kind: "text", text: String.fromCharCode(TEXT_COLORS.green) } });
        const v = this.num(value as TS.Expression), m = this.num(max as TS.Expression);
        if (!c || !v || !m) return;
        this.jsxWrites(b, e, false);
        // How many are filled: value × width / max, from 0 to width; none when max is 0 or less.
        const top = this.newVar("(bar's max)", "number", at, { temp: true });
        const n = this.newVar("(filled)", "number", at, { temp: true });
        this.emit({ kind: "declare", decl: top, init: m, at, label }, e);
        const share: NumExpr = { kind: "binary", op: "/", left: { kind: "binary", op: "*", left: v, right: num(width), at, label }, right: varRef(top), at, label };
        this.emit({ kind: "declare", decl: n, init: { kind: "ternary", cond: { kind: "compare", op: "<=", left: varRef(top), right: num(0), at, label }, whenTrue: num(0), whenFalse: share, at, label }, at, label }, e);
        this.emit({ kind: "if", cond: { kind: "compare", op: ">", left: varRef(n), right: num(width), at, label }, then: [{ kind: "assign", target: n.id, value: num(width), at, label }], at, label }, e);
        this.emit({ kind: "if", cond: { kind: "compare", op: "<", left: varRef(n), right: num(0), at, label }, then: [{ kind: "assign", target: n.id, value: num(0), at, label }], at, label }, e);
        b.shown = null;
        this.jsxColor(b, c);
        b.pending.push({ kind: "value", text: { kind: "textRepeat", of: { kind: "text", text: FILLED_CELL }, count: varRef(n), at, label } });
        b.pending.push({ kind: "text", text: String.fromCharCode(EMPTY_COLOR) });
        b.pending.push({ kind: "value", text: { kind: "textRepeat", of: { kind: "text", text: EMPTY_CELL }, count: { kind: "binary", op: "-", left: num(width), right: varRef(n), at, label }, at, label } });
        b.shown = `c${EMPTY_COLOR}`;
        return;
      }
    }
  }

  /** What is inside braces among the children: an element, a condition, a loop, or a value of the program written as text. */
  private jsxChild(expr: TS.Expression, b: JsxBuild, color: JsxColor) {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) { this.jsxNode(e, b, color); return; }
    const at = this.at(e), label = this.label(e);
    const h = this.evaluate(e);
    // React's rule: nothing is written for true, false, null and undefined.
    if (h && (h.value === null || h.value === undefined || typeof h.value === "boolean")) return;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const known = this.knownCondition(e.left);
      if (known !== undefined) { if (known) this.jsxChild(e.right, b, color); return; }
      this.jsxBranches(e, b, this.bool(e.left), [() => this.jsxChild(e.right, b, color)], at, label);
      return;
    }
    if (ts.isConditionalExpression(e)) {
      const known = this.knownCondition(e.condition);
      if (known !== undefined) { this.jsxChild(known ? e.whenTrue : e.whenFalse, b, color); return; }
      this.jsxBranches(e, b, this.bool(e.condition), [() => this.jsxChild(e.whenTrue, b, color), () => this.jsxChild(e.whenFalse, b, color)], at, label);
      return;
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "map" && this.jsxMap(e, b, color)) return;
    // A value: its digits, its text. Anything its working out runs comes before what is waiting is written.
    const mark = this.out.length;
    const parts = this.textOf(e);
    if (!parts) return;
    if (this.out.length > mark && b.pending.length) {
      this.out.splice(mark, 0, this.mark<Stmt>({ kind: "buildText", buffer: b.buffer, parts: b.pending, at: b.at, label: b.label }, e));
      b.pending = [];
    }
    this.jsxWrites(b, e, false);
    this.jsxColor(b, color);
    b.pending.push(...parts);
  }

  /** How many components are being walked inside one another: a component that uses itself stops somewhere. */
  private componentDepth = 0;

  /**
   * `<HealthBar unit={u} />`, `<Panel title="Wave">…</Panel>`: a function of your own that gives a text, used as an
   * element. Its props are a record of what the element says (`children`, the text between its tags, made first), and
   * its text is written into the text it stands in, as React has it — its `<line>`s are lines of that text. A component
   * is a function declared in the program, a const holding an arrow, or a `game()` function of a module; its body is an
   * expression, or statements that end with the one `return <…/>`. Undefined when the tag names none of those.
   */
  private jsxComponent(e: TS.JsxElement | TS.JsxSelfClosingElement, b: JsxBuild, color: JsxColor): true | null | undefined {
    const { ts } = this;
    const opening = ts.isJsxElement(e) ? e.openingElement : e;
    const tagExpr = opening.tagName as TS.Expression;
    const name = tagExpr.getText(this.body.sf);
    let parameters: readonly TS.ParameterDeclaration[] | undefined;
    let body: TS.Block | TS.Expression | undefined;
    let target: Body = this.body;
    let closure: Scope | null = this.body === this.c.body ? this.topScope : null;
    const decl = ts.isIdentifier(tagExpr) ? this.gameDeclaration(tagExpr) : undefined;
    if (decl && ts.isFunctionDeclaration(decl) && decl.body) { parameters = decl.parameters; body = decl.body; }
    else {
      const fn = this.fnValueOf(tagExpr);
      if (fn) { parameters = fn.parameters; body = fn.body; target = fn.target as Body; closure = fn.closure; }
      else {
        const h = this.evaluate(tagExpr);
        if (h && isGameFunction(h.value)) {
          const found = this.c.resolve(h.value);
          const arrow = found?.plan.arrow;
          if (found && arrow) { parameters = arrow.parameters; body = found.plan.expression ?? (arrow.body as TS.Block); target = found; closure = null; }
        }
      }
    }
    if (!parameters || !body) return undefined;
    if (parameters.length > 1) { this.c.error(opening.tagName, `<${name}>: a component takes one parameter, its props.`); return null; }
    if (this.componentDepth >= 16) { this.c.error(opening.tagName, `<${name}> uses itself sixteen deep: a component's text is worked out when the script is built, so it cannot use itself without end.`); return null; }
    // What it ends with: the expression of an arrow, or the one return at the end of its statements.
    let returned: TS.Expression;
    let before: readonly TS.Statement[] = [];
    if (ts.isBlock(body)) {
      const last = body.statements[body.statements.length - 1];
      const others = (n: TS.Node): boolean => (n !== last && ts.isReturnStatement(n)) || (!ts.isFunctionLike(n) && !!ts.forEachChild(n, (c) => others(c) || undefined));
      if (!last || !ts.isReturnStatement(last) || !last.expression || body.statements.slice(0, -1).some(others)) {
        this.c.error(opening.tagName, `<${name}>: a component's statements end with the one return of its text — return <line>…</line>. For a text worked out with returns along the way, call it in braces: {${name[0].toLowerCase()}${name.slice(1)}(…)}.`);
        return null;
      }
      returned = last.expression;
      before = body.statements.slice(0, -1);
    } else returned = body;
    // The props: each attribute, and the children as a text.
    const fields = new Map<string, Binding>();
    for (const attr of opening.attributes.properties) {
      if (ts.isJsxSpreadAttribute(attr)) { const spread = this.spreadFields(attr.expression); if (!spread) return null; for (const [k, v] of spread) fields.set(k, v); continue; }
      const key = attr.name.getText(this.body.sf);
      const init = attr.initializer;
      if (!init) { fields.set(key, { kind: "value", value: true }); continue; }
      if (ts.isStringLiteral(init)) { fields.set(key, { kind: "value", value: init.text }); continue; }
      if (!ts.isJsxExpression(init)) { this.c.error(init, `${key}: a prop is a text in quotes or a value in braces.`); return null; }
      if (!init.expression) continue;
      const prop = this.propBinding(init.expression, key);
      if (!prop) return null;
      fields.set(key, prop);
    }
    if (ts.isJsxElement(e) && e.children.some((c) => !ts.isJsxText(c) || jsxWhitespace(c.text))) {
      const kids = this.jsxChildrenText(e);
      if (!kids) return null;
      const v = this.newVar(`(${name} children)`, "text", this.at(e), { temp: true, text: "made" });
      this.jsxFlush(b, e);
      this.emit({ kind: "declare", decl: v, init: kids, at: this.at(e), label: this.label(e) }, e);
      fields.set("children", { kind: "var", v });
    }
    const p = parameters[0];
    // A prop the element leaves out is undefined, which the component can ask about when the script is built (`note ?? ""`).
    if (p) for (const prop of this.c.checker.getTypeAtLocation(p.name).getProperties()) if (!fields.has(prop.name) && prop.flags & ts.SymbolFlags.Optional) fields.set(prop.name, { kind: "value", value: undefined });
    const props: Binding = { kind: "record", fields };
    const scope = new Scope(closure);
    const saved = this.enterBody(target);
    const outer = this.scope;
    this.componentDepth++;
    try {
      this.scope = scope;
      if (p) {
        if (ts.isIdentifier(p.name)) scope.bind(p, props);
        else if (!this.bindPattern(p.name, p, props, scope)) return null;
      }
      this.flushBoxes();
      // Its statements run before what follows is written: what is waiting goes into the buffer first.
      if (before.length) { this.jsxFlush(b, e); this.block(before, {}, scope); }
      this.jsxChild(returned, b, color);
    } finally {
      this.componentDepth--;
      this.scope = outer;
      this.leaveBody(saved);
    }
    return true;
  }

  /** What a prop of a component is: a value the script has, a function, the program's record or array as itself, else its value now. */
  private propBinding(expr: TS.Expression, key: string): Binding | null {
    const h = this.evaluate(expr);
    if (h && !isGameValue(h.value)) return { kind: "value", value: h.value };
    const fn = this.fnValueOf(expr);
    if (fn) return { kind: "fn", fn };
    const held = this.bindingOf(expr);
    if (held && held.kind !== "var" && held.kind !== "cell" && held.kind !== "value") return held;
    const at = this.at(expr), label = this.label(expr);
    const type = this.c.checker.getTypeAtLocation(expr);
    if (this.isTextType(type)) {
      const t = this.text(expr);
      if (!t) return null;
      const v = this.newVar(`(${key})`, "text", at, { temp: true, text: "made" });
      this.emit({ kind: "declare", decl: v, init: t, at, label }, expr);
      return { kind: "var", v };
    }
    const k = this.kindOf(type);
    if (!k) { this.c.error(expr, `${key}: a prop is a number, a boolean, a text, a unit, a function, or a record or an array of the program — not ${this.c.checker.typeToString(type)}.`); return null; }
    const value = k === "number" ? this.num(expr) : k === "unit" ? this.unitExpr(expr) : this.boolValue(expr);
    if (!value) return null;
    const v = this.newVar(`(${key})`, k, at, { temp: true, ...(k === "number" ? this.widthOf(type) : {}) });
    this.emit({ kind: "declare", decl: v, init: value, at, label }, expr);
    return { kind: "var", v };
  }

  /** The text between a component's tags, put together into a buffer of its own: what its `children` is. */
  private jsxChildrenText(e: TS.JsxElement): TextExpr | null {
    const at = this.at(e), label = this.label(e);
    const buffer = `jsx L${this.line(e)} children#${this.nextId++}`;
    const kids: JsxBuild = { buffer, pending: [], written: "no", shown: null, at, label };
    this.emit({ kind: "buildText", buffer, parts: [], reset: true, at, label }, e);
    for (const c of e.children) this.jsxNode(c, kids, { key: `c${DEFAULT_COLOR}`, part: { kind: "text", text: String.fromCharCode(DEFAULT_COLOR) } });
    this.jsxFlush(kids, e);
    return this.mark<TextExpr>({ kind: "built", buffer }, e);
  }

  /** `cond && <…/>`, `cond ? <…/> : <…/>`: an if, each side written into the same buffer. */
  private jsxBranches(e: TS.Node, b: JsxBuild, cond: BoolExpr, sides: (() => void)[], at: At, label: string) {
    this.jsxFlush(b, e);
    const before = { written: b.written, shown: b.shown };
    const after: JsxBuild["written"][] = [];
    const bodies = sides.map((side) => this.collect(() => {
      b.written = before.written;
      b.shown = before.shown;
      side();
      this.jsxFlush(b, e);
      after.push(b.written);
    }));
    if (sides.length === 1) after.push(before.written);
    b.written = after.every((w) => w === "yes") ? "yes" : after.every((w) => w === "no") ? "no" : "maybe";
    b.shown = null;
    this.emit({ kind: "if", cond, then: bodies[0], ...(bodies[1] ? { else: bodies[1] } : {}), at, label }, e);
  }

  /** `{xs.map((x, i) => <…/>)}`: the program's loop over the list, the function's element written at each turn. False when it is not a list this can loop over. */
  private jsxMap(e: TS.CallExpression, b: JsxBuild, color: JsxColor): boolean {
    const { ts } = this;
    const receiver = (e.expression as TS.PropertyAccessExpression).expression;
    const texts = this.listOf(receiver);
    if (texts?.kind === "texts") {
      // An array of texts of the program: a loop, each text and its place handed to the function.
      const fn = this.functionOf(e.arguments[0], "map", e);
      if (!fn) return true;
      const body = ts.isBlock(fn.body) ? (fn.body.statements.length === 1 && ts.isReturnStatement(fn.body.statements[0]) ? fn.body.statements[0].expression : undefined) : fn.body;
      if (!body) { this.c.error(fn.body, "In a text, the function given to map gives back what is written for each item, and does nothing else: (x) => <line>{x}</line>."); return true; }
      this.jsxFlush(b, e);
      if (b.written === "no") b.written = "maybe";
      b.shown = null;
      this.textsLoop(texts, e, (item, i) => {
        const scope = new Scope(fn.closure);
        if (fn.parameters[0]) scope.bind(fn.parameters[0], item);
        if (fn.parameters[1]) scope.bind(fn.parameters[1], { kind: "var", v: i });
        const outer = this.scope;
        this.scope = scope;
        try { this.jsxChild(body, b, color); this.jsxFlush(b, e); b.shown = null; } finally { this.scope = outer; }
      });
      return true;
    }
    const over = this.overOf(receiver);
    if (!over) return false;
    const fn = this.functionOf(e.arguments[0], "map", e);
    if (!fn) return true;
    let body: TS.Expression | undefined = ts.isBlock(fn.body) ? undefined : fn.body;
    if (ts.isBlock(fn.body) && fn.body.statements.length === 1 && ts.isReturnStatement(fn.body.statements[0])) body = fn.body.statements[0].expression;
    if (!body) { this.c.error(fn.body, "In a text, the function given to map gives back what is written for each item, and does nothing else: (x) => <cell color={x} />."); return true; }
    for (const p of fn.parameters) if (!ts.isIdentifier(p.name)) { this.c.error(p, "In a text, map's function takes the item and its place by name: (x, i) => …."); return true; }
    // A list the script has is unrolled, its turns one after another; the program's list is a loop, run any number of times.
    const unrolled = over.kind === "values";
    if (!unrolled) {
      this.jsxFlush(b, e);
      if (b.written === "no") b.written = "maybe";
      b.shown = null;
    }
    this.loopOver(over, e, (item, index) => {
      const scope = new Scope(fn.closure);
      const handed = this.handed(over, item, index);
      fn.parameters.forEach((p, i) => { if (handed[i]) scope.bind(p, handed[i]); });
      const outer = this.scope;
      this.scope = scope;
      try {
        this.jsxChild(body, b, color);
        if (!unrolled) { this.jsxFlush(b, e); b.shown = null; }
      } finally { this.scope = outer; }
    });
    return true;
  }

  /** `ui.lines(P1, () => <…/>)`: a task that shows the function's text in the player's lines, again every frame. */
  private uiLines(call: TS.CallExpression, handle?: VarDecl) {
    const { ts } = this;
    const at = this.at(call), label = this.label(call);
    if (call.arguments.length !== 2) { this.c.error(call, "ui.lines() takes the player and a function that gives the text: ui.lines(P1, () => <line>…</line>)."); return; }
    if (!this.inAsync(call)) { this.c.error(call, "ui.lines() runs beside the program as a task: inside program(async () => { … })."); return; }
    const h = this.evaluate(call.arguments[0]);
    const to = h && typeof h.value === "number" ? h.value : undefined;
    const groups: number[] = [CURRENT_PLAYER, PlayerGroup.AllPlayers, PlayerGroup.Force1, PlayerGroup.Force2, PlayerGroup.Force3, PlayerGroup.Force4];
    if (to === undefined || !Number.isInteger(to) || ((to < 0 || to > 7) && !groups.includes(to))) { this.c.error(call.arguments[0], "ui.lines()'s player is known when the script is built: P1 … P8, CurrentPlayer, AllPlayers or a force."); return; }
    const fn = this.unwrap(call.arguments[1]);
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) { this.c.error(fn, "ui.lines() takes a function written where it is used: ui.lines(P1, () => <line>…</line>)."); return; }
    if (fn.parameters.length) { this.c.error(fn, "ui.lines()'s function takes nothing: () => <line>…</line>."); return; }
    if (fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) { this.c.error(fn, "ui.lines()'s function gives its text at once, every frame: it is not async."); return; }
    let view: TS.Expression | undefined = ts.isBlock(fn.body) ? undefined : fn.body;
    if (ts.isBlock(fn.body) && fn.body.statements.length === 1 && ts.isReturnStatement(fn.body.statements[0])) view = fn.body.statements[0].expression;
    if (!view) { this.c.error(fn.body, "ui.lines()'s function gives back the text and does nothing else: () => <>…</>."); return; }
    const caught = this.loopCapture(fn, call);
    if (caught) { this.c.error(caught, `This text reads ${caught.text}, which the loop around ui.lines() changes; the task would find it as it is when it reads it. Keep it in a variable the program changes instead.`); return; }
    const task = ++this.taskCount;
    const shown = view;
    // Put together again when something it reads was written (`views.ts` sets the flag after every such write), and shown
    // again once a second whatever happens, before the game's lines fade: the text it last put together, which stays in
    // its buffer (put together again each time, a view of eleven lines was tens of thousands of records a second).
    // Declared at the top of the program (`views.ts`): a write before this line already sets it.
    const dirty = this.newVar("(redraw)", "number", at, { temp: true });
    // The lines after the view, each a space, so that every showing is all the text lines there are: the one before is
    // pushed out of sight (it stayed above, the newest lines being the lowest, until it faded).
    const fill = this.newVar("(lines to fill)", "number", at, { temp: true });
    this.fillVar = fill;
    let text: TextExpr | null = null;
    const build = this.collect(() => { text = this.text(shown); });
    if (!text) return;
    const body = this.collect(() => {
      const age = this.newVar("(frames since shown)", "number", at, { temp: true });
      this.emit({ kind: "declare", decl: age, init: num(REFRESH_FRAMES), at, label }, call);
      const loop = this.collect(() => {
        // Put together, and then shown this frame.
        this.emit({ kind: "if", cond: { kind: "test", expr: varRef(dirty), at, label }, then: [
          { kind: "assign", target: dirty.id, value: num(0), at, label },
          { kind: "block", body: build, at },
          ...this.fillLines(text!, at, label),
          { kind: "assign", target: age.id, value: num(REFRESH_FRAMES - 1), at, label },
        ], at, label }, call);
        this.emit({ kind: "if", cond: { kind: "compare", op: ">=", left: varRef(age), right: num(REFRESH_FRAMES - 1), at, label }, then: [
          { kind: "print", parts: [{ kind: "value", text: text! }, { kind: "value", text: { kind: "textRepeat", of: { kind: "text", text: "\n " }, count: varRef(fill), at, label } }], to, position: "chat", at, label },
          { kind: "assign", target: age.id, value: num(0), at, label },
        ], else: [{ kind: "assign", target: age.id, value: { kind: "binary", op: "+", left: varRef(age), right: num(1), at, label }, at, label }], at, label }, call);
        this.emit({ kind: "sleep", cycles: 1, at, label }, call);
      });
      this.emit({ kind: "while", body: loop, at, label }, call);
    });
    this.views.push({ dirty: dirty.id, declare: this.mark<Stmt>({ kind: "declare", decl: dirty, init: num(1), at, label }, call), build });
    const run: Call = this.mark({ name: "ui.lines", at, label, params: [], body }, call);
    for (const d of declarations(body)) d.task ??= task;
    this.emit({ kind: "start", task, max: 1, call: run, ...(handle ? { handle: handle.id } : {}), at, label }, call);
  }

  private fillVar: VarDecl | null = null;

  /** How many lines a view lacks of the game's eleven text lines: its line breaks counted, into `fillVar`. */
  private fillLines(text: TextExpr, at: At, label: string): Stmt[] {
    const fill = this.fillVar!;
    const i = this.newVar("(line break at)", "number", at, { temp: true });
    const nl: TextExpr = { kind: "text", text: "\n" };
    return [
      { kind: "declare", decl: fill, init: num(TEXT_LINES - 1), at, label },
      { kind: "declare", decl: i, init: { kind: "textIndexOf", of: text, find: nl, at, label }, at, label },
      { kind: "while", cond: { kind: "compare", op: ">=", left: varRef(i), right: num(0), at, label }, body: [
        { kind: "assign", target: fill.id, value: { kind: "binary", op: "-", left: varRef(fill), right: num(1), at, label }, at, label },
        { kind: "assign", target: i.id, value: { kind: "textIndexOf", of: text, find: nl, from: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }, at, label },
      ], at, label },
    ];
  }

  /** `const board = ui.lines(…)`: its task's number, to stop it with. */
  private uiLinesValue(e: TS.CallExpression): NumExpr {
    const at = this.at(e), label = this.label(e);
    const t = this.newVar("(task)", "number", at, { temp: true });
    this.emit({ kind: "declare", decl: t, init: num(0), at, label }, e);
    this.uiLines(e, t);
    return varRef(t);
  }

  /**
   * `on.created(…)`, `on.died(…)`, `on.chat(…)`, `on.key(…)` (TrigScript 4, B2): a task that, from the next frame on, runs
   * the handler for every time it happens — a unit the frame's events pass found, a line typed, a key pressed. A handler
   * that is not async is inlined in the task's loop; an async one is a start of its own each time, its parameters copies.
   */
  private onEvent(call: TS.CallExpression, handle?: VarDecl) {
    const { ts } = this;
    const what = (call.expression as TS.PropertyAccessExpression).name.text as (typeof ON_EVENTS)[number];
    const at = this.at(call), label = this.label(call);
    const named = `on.${what}()`;
    if (!this.inAsync(call)) { this.c.error(call, `${named} listens beside the program as a task: at the top of a script, or inside program(async () => { … }).`); return; }
    const args = [...call.arguments];
    const isFn = (a: TS.Expression) => { const u = this.unwrap(a); return ts.isArrowFunction(u) || ts.isFunctionExpression(u); };
    const ofUnits = what !== "chat" && what !== "key";
    let filter: EventFilter = {};
    let fnArg: TS.Expression | undefined, optArg: TS.Expression | undefined, word = "";
    if (ofUnits) {
      const f = args.findIndex(isFn);
      const example = what === "order" ? "on.order(units.ProtossHighTemplar, orders.CastPsionicStorm, (u) => { … })" : `on.${what}(units.ZergZergling, (u) => { … })`;
      if (f < 0 || f > (what === "order" ? 2 : 1)) { this.c.error(call, `${named} takes what to look for, if you like, and a function written where it is used: ${example}.`); return; }
      if (f >= 1) { const got = this.eventFilter(args[0], named, what); if (!got) return; filter = got; }
      // on.order(filter, order, handler): the order as the second argument.
      if (f === 2) {
        const o = this.evaluate(args[1]);
        if (!o || typeof o.value !== "number" || !Number.isInteger(o.value) || o.value < 0 || o.value >= ORDER_NAMES.length) { this.c.error(args[1], `on.order() takes the order after the filter: orders.CastPsionicStorm.`); return; }
        if (filter.order !== undefined) { this.c.error(args[1], "The filter already names the order."); return; }
        filter.order = o.value;
      }
      fnArg = args[f]; optArg = args[f + 1];
      if (args.length > f + 2) { this.c.error(args[f + 2], `${named} takes the filter, the function and the options.`); return; }
    } else {
      const h = args[0] && this.evaluate(args[0]);
      if (!h || typeof h.value !== "string") { this.c.error(args[0] ?? call, what === "chat" ? `on.chat() takes the pattern first, as chatted() does: on.chat("-give {n}", (p, { n }) => { … }).` : `on.key() takes the key first, as keyPressed() does: on.key("F7", (p) => { … }).`); return; }
      word = h.value;
      fnArg = args[1]; optArg = args[2];
      if (!fnArg || !isFn(fnArg)) { this.c.error(args[1] ?? call, `${named} takes a function written where it is used, after the ${what === "chat" ? "pattern" : "key"}.`); return; }
      if (args.length > 3) { this.c.error(args[3], `${named} takes the ${what === "chat" ? "pattern" : "key"}, the function and the options.`); return; }
    }
    // The options: how many async handlers at once, and whose lines or keys.
    let max = TASK_MAX;
    let from: number | undefined;
    if (optArg) {
      const h = this.evaluate(optArg);
      const o = h?.value as Record<string, unknown> | undefined;
      if (!o || typeof o !== "object" || Array.isArray(o)) { this.c.error(optArg, `${named}'s options are written out, as { max: 4 }.`); return; }
      for (const [k, v] of Object.entries(o)) {
        if (v === undefined) continue;
        if (k === "max") {
          if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 255) { this.c.error(optArg, `${named}'s max is how many of its handlers can be waiting at once: a whole number from 1 to 255.`); return; }
          max = v;
        } else if (k === "from" && !ofUnits) {
          if (typeof v !== "number" || !Number.isInteger(v) || ((v < 0 || v > 7) && v !== CURRENT_PLAYER)) { this.c.error(optArg, `${named}'s from is one player who can type and press keys: P1 … P8, or CurrentPlayer.`); return; }
          from = v;
        } else { this.c.error(optArg, `${named} has no option "${k}"; it has max${ofUnits ? "" : " and from"}.`); return; }
      }
    }
    const fn = this.unwrap(fnArg) as TS.ArrowFunction | TS.FunctionExpression;
    const waits = !!fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    if (!waits && optArg && max !== TASK_MAX) { this.c.error(optArg, `max is for an async handler: how many can be waiting at once. This one runs within the frame.`); return; }
    const caught = this.loopCapture(fn, call);
    if (caught) { this.c.error(caught, `This handler reads ${caught.text}, which the loop around ${named} changes; the task would find it as it is when it reads it. Keep it in a variable the program changes instead.`); return; }
    const task = ++this.taskCount;
    const heard: InputSource[] = [];
    const name = (i: number, or: string) => { const p = fn.parameters[i]; return p && ts.isIdentifier(p.name) ? p.name.text : or; };
    // The handler, handed `bound`: inlined, or started — its parameters copies of what it is handed, in the started task's cells.
    const run = (bound: Binding[]) => {
      if (!waits) {
        const c = this.callback(fnArg, named, bound, "void", call);
        if (!c) return;
        // An error the handler does not catch ends only this turn of it (B4): the listener goes on.
        const g: Stmt = { kind: "try", body: [{ kind: "call", call: c, at, label }], catch: [{ kind: "uncaught", at, label }], at, label };
        this.guards.push(g);
        this.emit(g, call);
        return;
      }
      const params: Call["params"] = [];
      const copy = (b: Binding): Binding => {
        if (b.kind === "var") { const v = this.newVar(b.v.name, b.v.kind, b.v.at, { ...(b.v.bits ? { bits: b.v.bits } : {}), ...(b.v.unsigned ? { unsigned: true } : {}) }); params.push({ decl: v, init: refOf(b.v), label }); return { kind: "var", v }; }
        if (b.kind === "record") return { ...b, fields: new Map([...b.fields].map(([k, f]) => [k, copy(f)])) };
        return b;
      };
      const mine = bound.map(copy);
      const inner = ++this.taskCount;
      const c = this.callback(fnArg, named, mine, "void", call, true);
      if (!c) return;
      c.params.unshift(...params);
      this.claimTask(c, inner);
      this.emit({ kind: "start", task: inner, max, call: c, at, label }, call);
    };
    const source: EventSource | undefined = what === "order" ? "ordered" : ofUnits ? what as EventSource : undefined;
    const body = this.collect(() => {
      const loop = this.collect(() => {
        // What happened since the frame before: the first frame of the task, the frame it was started in, looks at nothing.
        this.emit({ kind: "sleep", cycles: 1, at, label }, call);
        if (source) {
          const { order, by, ...units } = filter;
          const event = { ...(order !== undefined ? { order } : {}), ...(by !== undefined ? { by } : {}) };
          const dead = source === "died" || source === "killed";
          const v = this.newVar(dead ? "(dead unit)" : name(0, "(unit)"), "unit", at, { temp: true });
          // The second value the handler is handed, when the filter does not say it for certain: the killer, or what the
          // unit was doing or was. Only kept when the handler takes it.
          const wasAt = source === "ordered" ? 2 : 1;
          const known = source === "killed" ? by : undefined;
          const was = source !== "created" && source !== "died" && fn.parameters.length > wasAt && known === undefined ? this.newVar(name(wasAt, "(was)"), "number", at, { temp: true }) : undefined;
          const turn = this.collect(() => {
            const bound: Binding[] = [];
            if (dead) {
              // What it was and where, taken as it died; what the filter says for certain is known when the script is built.
              const fields = new Map<string, Binding>();
              const sure: Record<string, number | undefined> = { type: units.type !== undefined && (units.type < 228 || units.type > 232) ? units.type : undefined, owner: units.owner !== undefined && units.owner !== CURRENT_PLAYER ? units.owner : undefined };
              // Only what the handler reads is read from the dead unit: each field is a read of the game.
              const wanted = this.fieldsRead(fn, 0);
              for (const f of ["type", "owner", "x", "y"] as const) {
                const k = sure[f];
                if (k !== undefined) { fields.set(f, { kind: "value", value: k }); continue; }
                if (wanted && !wanted.has(f)) { fields.set(f, { kind: "value", value: 0 }); continue; }
                const fv = this.newVar(`${name(0, "(dead unit)")}.${f}`, "number", at, { temp: true });
                this.emit({ kind: "declare", decl: fv, init: { kind: "unitField", unit: unitRef(v), field: f, at, label }, at, label }, call);
                fields.set(f, { kind: "var", v: fv });
              }
              bound.push({ kind: "record", fields });
            } else bound.push({ kind: "var", v });
            if (source === "ordered" && fn.parameters.length > 1) {
              // The order it took up: known when the filter names it, else read from the unit as it is now.
              if (order !== undefined) bound.push({ kind: "value", value: order });
              else {
                const ov = this.newVar(name(1, "(order)"), "number", at, { temp: true });
                this.emit({ kind: "declare", decl: ov, init: { kind: "unitField", unit: unitRef(v), field: "orderId", at, label }, at, label }, call);
                bound.push({ kind: "var", v: ov });
              }
            }
            if (source === "killed" && known !== undefined) bound.push({ kind: "value", value: known });
            else if (source === "killed" && was) {
              // The killer is one of eight players: a copy of the handler for each, so that it is known when the script
              // is built there and an action can be for them (on.chat's player is the same).
              for (let p = 0; p < 8; p++) {
                const then = this.collect(() => run([...bound, { kind: "value", value: p }]));
                this.emit({ kind: "if", cond: { kind: "compare", op: "==", left: varRef(was), right: num(p), at, label }, then, at, label }, call);
              }
              return;
            } else if (was) bound.push({ kind: "var", v: was });
            run(bound);
          });
          this.emit({ kind: "unitLoop", decl: v, filter: units, source, ...(was ? { was } : {}), ...(Object.keys(event).length ? { event } : {}), body: turn, at, label }, call);
        } else {
          const players = from !== undefined ? [from] : this.c.perPlayer ? [CURRENT_PLAYER] : [0, 1, 2, 3, 4, 5, 6, 7];
          let parsed: ChatPattern | undefined;
          let key = "";
          if (what === "chat") {
            try { parsed = parseChatPattern(word); } catch (err) { this.c.error(args[0], `on.chat(): ${err instanceof Error ? err.message : String(err)}`); return; }
          } else {
            const deaf = DEAF_KEYS[word.trim().toUpperCase()];
            const k = keyName(word);
            if (deaf || !k) { this.c.error(args[0], deaf ? `on.key(): ${deaf}.` : `on.key(): the key is one of ${KEY_NAMES.slice(0, 3).map((x) => JSON.stringify(x)).join(", ")} … "F1" … "Space", "Enter", "Escape", "Left" …; got ${JSON.stringify(word)}.`); return; }
            key = k;
          }
          for (const p of players) {
            const input = (source: InputSource): NumExpr => ({ kind: "input", input: source, at, label });
            const source: InputSource = what === "chat" ? { source: "chat", pattern: word, capture: null, player: p } : { source: "key", key, player: p };
            heard.push(source);
            const happened = input(source);
            const turn = this.collect(() => {
              const bound: Binding[] = [{ kind: "value", value: p }];
              if (parsed) {
                const fields = new Map<string, Binding>();
                parsed.captures.forEach((c, i) => {
                  const fv = this.newVar(`${name(1, "(typed)")}.${c.name}`, "number", at, { temp: true });
                  this.emit({ kind: "declare", decl: fv, init: input({ source: "chat", pattern: word, capture: i, player: p }), at, label }, call);
                  fields.set(c.name, { kind: "var", v: fv });
                });
                bound.push({ kind: "record", fields });
              }
              run(bound);
            });
            this.emit({ kind: "if", cond: { kind: "test", expr: happened, at, label }, then: turn, at, label }, call);
          }
        }
      });
      this.emit({ kind: "while", body: loop, at, label }, call);
    });
    const listener: Call = this.mark({ name: named, at, label, params: [], body }, call);
    this.claimTask(listener, task);
    this.emit({ kind: "start", task, max: 1, call: listener, ...(handle ? { handle: handle.id } : {}), listen: source ? { source } : { inputs: heard }, at, label }, call);
  }

  /**
   * The fields of a function's parameter its body reads — `u.x`, `const { type } = u` — or null when the parameter is used
   * some other way (handed on whole), and then every field is wanted.
   */
  private fieldsRead(fn: TS.ArrowFunction | TS.FunctionExpression, index: number): Set<string> | null {
    const { ts } = this;
    const p = fn.parameters[index];
    if (!p) return new Set();
    const out = new Set<string>();
    if (ts.isObjectBindingPattern(p.name)) {
      for (const el of p.name.elements) {
        if (el.dotDotDotToken) return null;
        const key = el.propertyName ?? el.name;
        if (!ts.isIdentifier(key)) return null;
        out.add(key.text);
      }
      return out;
    }
    if (!ts.isIdentifier(p.name)) return null;
    const symbol = this.c.checker.getSymbolAtLocation(p.name);
    let whole = false;
    const walk = (n: TS.Node): void => {
      if (whole) return;
      if (ts.isIdentifier(n) && n !== p.name && this.c.checker.getSymbolAtLocation(n) === symbol) {
        const parent = n.parent;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === n) out.add(parent.name.text);
        else whole = true;
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(fn.body);
    return whole ? null : out;
  }

  /** `const deaths = on.died(…)`: its task's number, to stop it with. */
  private onEventValue(e: TS.CallExpression): NumExpr {
    const at = this.at(e), label = this.label(e);
    const t = this.newVar("(task)", "number", at, { temp: true });
    this.emit({ kind: "declare", decl: t, init: num(0), at, label }, e);
    this.onEvent(e, t);
    return varRef(t);
  }

  /**
   * What an on.…() of units looks for: a unit type, or a filter as unitsOf() takes one — with the order for on.order() and
   * the killer for on.killed(); known when the script is built.
   */
  private eventFilter(arg: TS.Expression, named: string, what: string): EventFilter | null {
    const h = this.evaluate(arg);
    if (!h) { this.notConstant(arg, `What ${named} looks for`); return null; }
    const v = h.value;
    const out: EventFilter = {};
    const extra = what === "order" ? "order" : what === "killed" ? "by" : null;
    const fail = () => { this.c.error(arg, `${named} looks for a unit type — units.ZergZergling — or a filter such as { type: units.TerranMarine, owner: P1, at: locations.Base${extra === "order" ? ", order: orders.Move" : extra === "by" ? ", by: P2" : ""} }.`); return null; };
    if (typeof v === "number") out.type = v;
    else if (v && typeof v === "object" && !Array.isArray(v) && !isGameValue(v)) {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (x === undefined || x === null) continue;
        if ((k !== "type" && k !== "owner" && k !== "at" && k !== extra) || typeof x !== "number" || !Number.isInteger(x)) return fail();
        out[k as keyof EventFilter] = x;
      }
    } else return fail();
    if (out.type === 229) delete out.type;
    const types = this.c.unitTypes ?? 0x10000;
    if (out.type !== undefined && out.type >= types) { this.c.error(arg, `${named}: there is no unit type ${out.type}: they go from 0 to ${types - 1}.`); return null; }
    if (out.type !== undefined && out.type < 0) return fail();
    if (out.owner !== undefined && (out.owner < 0 || (out.owner > 11 && out.owner !== CURRENT_PLAYER))) { this.c.error(arg, `${named}'s owner is one player: P1 … P12, or CurrentPlayer.`); return null; }
    if (out.at !== undefined && (out.at === 0 || out.at === 64)) delete out.at;
    if (out.at !== undefined && (out.at < 0 || out.at > 255)) return fail();
    if (out.order !== undefined && (out.order < 0 || out.order >= ORDER_NAMES.length)) { this.c.error(arg, `${named}'s order is one of orders.*: orders.Move, orders.CastPsionicStorm …`); return null; }
    // A killer is one of the eight players who can fight (a neutral player's units do not attack), or CurrentPlayer.
    if (out.by !== undefined && (out.by < 0 || (out.by > 7 && out.by !== CURRENT_PLAYER))) { this.c.error(arg, `${named}'s by is the player who killed the unit: P1 … P8, or CurrentPlayer.`); return null; }
    return out;
  }

  /** What a task's body declares is the task's own: a cell of each a slot. A task started inside it marked its own first. */
  private claimTask(c: Call, task: number) {
    for (const d of [...c.params.map((p) => p.decl), ...(c.result ? [c.result.decl] : []), ...declarations(c.body)]) d.task ??= task;
    const arrays = new Set<string>();
    const visit = (root: unknown): void => {
      if (Array.isArray(root)) { root.forEach(visit); return; }
      if (!root || typeof root !== "object") return;
      const o = root as Record<string, unknown>;
      if (o.kind === "declareArray" && typeof o.array === "string") arrays.add(o.array);
      Object.values(o).forEach((x) => { if (x && typeof x === "object") visit(x); });
    };
    visit(c.body);
    for (const a of this.arrays) if (arrays.has(a.id)) a.task ??= task;
  }

  /** `names.join(", ")`: the texts one after another with the separator between, made where the call stands. */
  private textsJoin(e: TS.CallExpression, of: Texts): TextExpr | null {
    const at = this.at(e);
    const label = this.label(e);
    const between = e.arguments[0] ? this.text(e.arguments[0]) : { kind: "text" as const, text: "," };
    if (!between) return null;
    const sep = this.newVar("(separator)", "text", at, { temp: true, text: "made" });
    const out = this.newVar(`(${of.name}.join)`, "text", at, { temp: true, text: "made" });
    const i = this.newVar(`(index of ${of.name})`, "number", at, { temp: true });
    const add = (t: TextExpr): Stmt => ({ kind: "assignText", target: out.id, value: { kind: "template", parts: [{ kind: "value", text: { kind: "textVar", id: out.id } }, { kind: "value", text: t }], at, label }, at, label });
    // A call where the text is used: what the array holds then.
    const result = this.newVar(`(${of.name}.join result)`, "text", at, { temp: true, text: "made" });
    return this.mark<TextExpr>({ kind: "textCall", call: { name: `${of.name}.join`, at, label, params: [{ decl: sep, init: between, label }], result: { decl: result, kind: "text" }, body: [
      { kind: "declare", decl: out, init: { kind: "text", text: "" }, at, label },
      { kind: "declare", decl: i, init: num(0), at, label },
      { kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: [...of.rows.fields.values()][0].id, at }, at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }],
        body: [{ kind: "if", cond: { kind: "compare", op: ">", left: varRef(i), right: num(0), at, label }, then: [add({ kind: "textVar", id: sep.id })], at, label }, add(this.textAtCells(this.textAtIndex(of, varRef(i)), e))], at, label },
      { kind: "return", value: { kind: "textVar", id: out.id }, at, label },
    ] } }, e);
  }

  /** `xs.join(sep)` of an array of numbers or booleans: their texts with `sep` between (a comma when it is left out). */
  private arrayJoin(e: TS.CallExpression, a: ArrayDecl): TextExpr | null {
    const b = this.irAt(e);
    const between = e.arguments[0] ? this.text(e.arguments[0]) : ({ kind: "text", text: "," } as TextExpr);
    if (!between) return null;
    const sep = b.txt("(separator)"), out = b.txt(`(${a.name}.join)`), i = b.num(`(index of ${a.name})`);
    const cell: NumExpr = { kind: "element", array: a.id, index: b.ref(i), at: b.at };
    const item: TextPart[] = a.kind === "number" ? [{ kind: "number", expr: cell, ...(a.unsigned ? { unsigned: true } : {}), ...(a.fixed ? { fixed: true } : {}) }]
      : [{ kind: "value", text: { kind: "textTernary", cond: { kind: "element", array: a.id, index: b.ref(i), at: b.at }, whenTrue: { kind: "text", text: "true" }, whenFalse: { kind: "text", text: "false" }, at: b.at, label: b.label } }];
    // A call where the text is used: what the array holds then, after anything the same statement did to it before.
    return this.mark<TextExpr>({ kind: "textCall", call: b.call(`${a.name}.join`, "text", [[sep, between]], [
      b.declare(out, { kind: "text", text: "" }),
      b.declare(i, b.n(0)),
      b.loop(b.cmp("<", b.ref(i), { kind: "length", array: a.id, at: b.at }), [
        b.when(b.cmp(">", b.ref(i), b.n(0)), [b.setText(out, b.join(b.tref(out), b.tref(sep)))]),
        b.setText(out, { kind: "template", parts: [{ kind: "value", text: b.tref(out) }, ...item], at: b.at, label: b.label }),
        b.set(i, b.add(b.ref(i), b.n(1))),
      ]),
      b.ret(b.tref(out)),
    ]) }, e);
  }

  /** A loop over an array of texts: `turn` is called, where the body goes, with the text at each place and the place. As many as there are when the loop starts. */
  private textsLoop(of: Texts, node: TS.Node, turn: (item: Binding, index: VarDecl) => void) {
    const at = this.at(node);
    const label = this.label(node);
    const i = this.newVar(`(index of ${of.name})`, "number", at, { temp: true });
    const n = this.newVar(`(length of ${of.name})`, "number", at, { temp: true });
    const body = this.collect(() => turn(this.textAtIndex(of, varRef(i)), i));
    this.emit({ kind: "declare", decl: n, init: { kind: "length", array: [...of.rows.fields.values()][0].id, at }, at, label }, node);
    this.emit({ kind: "declare", decl: i, init: num(0), at, label }, node);
    this.emit({ kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: varRef(n), at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body, at, label }, node);
  }

  /* ── A Map and a Set over any number ── */

  /** Where each such table was declared: where its functions say they are from. */
  private readonly hashNodes = new WeakMap<Hash, TS.Node>();

  /**
   * `new Map<number, number>()`, `new Set<number>()`: keys that are any number, where a table keyed by ids of the game has
   * a cell for every id there is. The entries are kept in the order they went in — three arrays that grow, a key, a
   * value and whether it is still there — which is the order JavaScript goes through a Map in: a key set again stays
   * where it was, one deleted and set again goes to the end, one added while a loop goes through is reached by it. A
   * key is found through `slots`, open addressing over a power of two of cells, made again at twice the size when three
   * quarters of it is taken. The work is in functions of the table's own (`hashFunction`), called where it is used.
   */
  private declareHash(name: string, as: "map" | "set", init: TS.Expression, type: TS.Type, at: TS.Node): Hash | null {
    const { ts } = this;
    const args = this.c.checker.getTypeArguments(type as TS.TypeReference);
    const valueType = as === "map" ? args[1] : undefined;
    const kind = valueType ? this.kindOf(valueType) : null;
    if (as === "map" && kind !== "number" && kind !== "boolean" && valueType && this.instanceClasses(valueType) && this.needRef(this.instanceClasses(valueType)!)) { this.c.error(at, `${name} holds instances: they are kept by reference.`); return null; }
    if (as === "map" && kind !== "number" && kind !== "boolean") { this.c.error(at, `${name} holds numbers or booleans; for anything more, keep the place of a row of an array of records in it.`); return null; }
    const where = this.sourceOf(at);
    const atIr = this.at(at);
    const label = this.label(at);
    const grown = (n: string, k: "number" | "boolean", width: { bits?: 8 | 16; unsigned?: boolean } = {}) => { const a = this.newArray(n, k, 0, where, width); a.dynamic = true; return a; };
    const slots = this.newArray(`${name} (slots)`, "number", HASH_START, where);
    slots.dynamic = true;
    const counter = (n: string) => this.newVar(n, "number", where);
    // `Map<Unit, number>`: a unit is found by one number — where it is, with the byte that tells one unit of that place from the next —
    // so a unit that died and one made where it was are two keys. The unit itself is kept beside it, for a loop to hand back.
    const unitKeys = args[0] && this.kindOf(args[0]) === "unit";
    const h: Hash = {
      kind: "hash", as, name, slots, keys: grown(`${name} (keys)`, "number"), ...(as === "map" ? { values: grown(`${name} (values)`, kind as "number" | "boolean", kind === "number" ? this.widthOf(valueType!) : {}) } : {}), live: grown(`${name} (has)`, "boolean"),
      size: counter(`${name}.size`), mask: counter(`${name} (mask)`), used: counter(`${name} (slots taken)`), dead: counter(`${name} (deleted)`), walking: counter(`${name} (loops)`), fns: {},
      ...(unitKeys ? { units: { ptr: grown(`${name} (unit ptr)`, "number", { unsigned: true }), epd: grown(`${name} (unit epd)`, "number", { unsigned: true }), uid: grown(`${name} (unit uid)`, "number", { unsigned: true }) } } : {}),
    };
    this.hashNodes.set(h, at);
    this.emit({ kind: "remark", short: as === "map" ? "a Map over any number" : "a Set over any number", text: `${name}'s keys are any number, so a key is looked for: a few steps to find, set or delete one, where a table keyed by ids of the game (a UnitType, a Player) is one read. It keeps the order its keys went in, as JavaScript does, in arrays that grow out of the memory the programs' arrays share.`, at: atIr }, at);
    this.emit({ kind: "declareArray", array: slots.id, fill: num(0), at: atIr, label }, at);
    for (const a of this.hashColumns(h)) this.emit({ kind: "declareArray", array: a.id, init: [], at: atIr, label }, at);
    for (const [v, first] of [[h.size, 0], [h.mask, HASH_START - 1], [h.used, 0], [h.dead, 0], [h.walking, 0]] as const) this.emit({ kind: "declare", decl: v, init: num(first), at: atIr, label }, at);
    // What it starts with: worked out whole when nothing of the program is in it, else the pairs as they are written.
    const whole = this.evaluate(init)?.value;
    const constant = (v: unknown): NumExpr | BoolExpr | null => (h.values?.kind === "boolean" ? (typeof v === "boolean" ? { kind: "const", value: v } : null) : this.constOf({ value: v }, init));
    if (unitKeys && (whole instanceof Map || whole instanceof Set) && whole.size > 0) { this.c.error(init, `${name}'s keys are units of the game, which the script has none of: it starts empty.`); return null; }
    if (whole instanceof Map || whole instanceof Set) {
      for (const [k, v] of whole instanceof Map ? whole.entries() : [...whole.values()].map((x) => [x, true] as const)) {
        const key = this.asInteger({ value: k }, init);
        const value = h.values ? constant(v) : undefined;
        if (key === null || value === null) { if (value === null) this.c.error(init, `${name} holds ${h.values!.kind}s, got ${describe(v)}.`); return null; }
        this.hashPut(h, num(key), value, at);
      }
      return h;
    }
    const given = ts.isNewExpression(init) ? init.arguments?.[0] : undefined;
    if (!given) return h;
    const list = this.unwrap(given);
    if (!ts.isArrayLiteralExpression(list)) { this.c.error(given, `${name} starts empty, or with what is written out: ${as === "map" ? "new Map([[1, 10], [2, 20]])" : "new Set([1, 2, 3])"}.`); return null; }
    for (const item of list.elements) {
      const pair = this.unwrap(item);
      if (as === "map" && (!ts.isArrayLiteralExpression(pair) || pair.elements.length !== 2)) { this.c.error(item, "A Map starts with [key, value] pairs."); return null; }
      const key = this.hashKey(h, as === "map" ? (pair as TS.ArrayLiteralExpression).elements[0] : item);
      const value = h.values ? (h.values.kind === "number" ? this.num((pair as TS.ArrayLiteralExpression).elements[1]) : this.boolValue((pair as TS.ArrayLiteralExpression).elements[1])) : undefined;
      if (!key || value === null) return null;
      this.hashPut(h, key, value, item);
    }
    return h;
  }

  /** The arrays an entry is kept in, which move together when the deleted ones go. */
  private hashColumns(h: Hash): ArrayDecl[] {
    return [h.keys, ...(h.values ? [h.values] : []), h.live, ...(h.units ? [h.units.ptr, h.units.epd, h.units.uid] : [])];
  }

  /** A key as the number it is found by, and — of a table keyed by units — the unit's three numbers to keep beside it. */
  private hashKey(h: Hash, expr: TS.Expression): { key: NumExpr; unit?: UnitExpr } | null {
    if (!h.units) { const key = this.num(expr); return key ? { key } : null; }
    const found = this.unitExpr(expr);
    if (!found) return null;
    const unit = this.unitTemp(found, expr);
    const at = this.at(expr);
    const label = this.label(expr);
    return { unit, key: { kind: "binary", op: "+", left: { kind: "unitPart", unit, part: "ptr", at }, right: { kind: "binary", op: "<<", left: { kind: "unitPart", unit, part: "uid", at }, right: num(16), at, label }, at, label } };
  }

  /** A call of one of a table's functions, as an expression. */
  private hashCall(h: Hash, which: keyof Hash["fns"], args: (NumExpr | BoolExpr)[], node: TS.Node): Call {
    const fn = this.hashFunction(h, which);
    const at = this.at(node);
    const label = this.label(node);
    const call: Call = { name: fn.name, fn: fn.id, at, label, params: fn.params.map((decl, k) => ({ decl, init: args[k], label })), body: [] };
    if (fn.result) call.result = { decl: this.newVar(`(${fn.name} result)`, fn.result.kind === "boolean" ? "boolean" : "number", at, { temp: true }), kind: fn.result.kind };
    return this.mark(call, node);
  }

  private hashPut(h: Hash, k: NumExpr | { key: NumExpr; unit?: UnitExpr }, value: NumExpr | BoolExpr | undefined, node: TS.Node) {
    const { key, unit } = "key" in k ? k : { key: k, unit: undefined };
    const at = this.at(node);
    const parts = h.units ? UNIT_PARTS.map((part): NumExpr => ({ kind: "unitPart", unit: unit ?? NO_UNIT, part, at })) : [];
    const call = this.hashCall(h, "put", [key, ...(value === undefined ? [] : [value]), ...parts], node);
    this.emit({ kind: "call", call, at: call.at, label: call.label }, node);
  }

  /**
   * One of a table's functions, made the first time something needs it: `find` (the place of a key's entry, −1 when it
   * has none), `place` (an entry into the slots), `grow` (the slots made again: without the deleted entries when no loop
   * is going through them, and twice the size when more than half would be taken), `put` and `drop`.
   */
  private hashFunction(h: Hash, which: keyof Hash["fns"]): FuncDecl {
    const made = h.fns[which];
    if (made) return made;
    const node = this.hashNodes.get(h)!;
    const at = this.at(node);
    const label = this.label(node);
    const name = `${h.name}.${which === "put" ? (h.as === "map" ? "set" : "add") : which === "drop" ? "delete" : `(${which})`}`;
    const local = (n: string, kind: "number" | "boolean" = "number") => this.newVar(`(${n} of ${h.name})`, kind, at, { temp: true });
    const fn: FuncDecl = { id: `${name}#${this.nextId++}`, name, params: [], body: [], at };
    h.fns[which] = fn;
    const bin = (op: ArithOp, left: NumExpr, right: NumExpr): NumExpr => ({ kind: "binary", op, left, right, at, label });
    const cmp = (op: CompareOp, left: NumExpr, right: NumExpr): BoolExpr => ({ kind: "compare", op, left, right, at, label });
    const cell = (a: ArrayDecl, index: NumExpr) => ({ kind: "element" as const, array: a.id, index, at });
    const set = (v: VarDecl, value: NumExpr): Stmt => ({ kind: "assign", target: v.id, value, at, label });
    const let_ = (v: VarDecl, init: NumExpr | BoolExpr): Stmt => ({ kind: "declare", decl: v, init, at, label });
    const store = (a: ArrayDecl, index: NumExpr, value: NumExpr | BoolExpr): Stmt => ({ kind: "store", array: a.id, index, value, at, label });
    const push = (a: ArrayDecl, value: NumExpr | BoolExpr): Stmt => ({ kind: "push", array: a.id, value, at, label });
    const when = (cond: BoolExpr, then: Stmt[], otherwise?: Stmt[]): Stmt => ({ kind: "if", cond, then, ...(otherwise ? { else: otherwise } : {}), at, label });
    const give = (value?: NumExpr | BoolExpr): Stmt => ({ kind: "return", ...(value ? { value } : {}), at, label });
    const loop = (i: VarDecl, until: NumExpr, body: Stmt[]): Stmt => ({ kind: "for", cond: cmp("<", varRef(i), until), update: [set(i, bin("+", varRef(i), num(1)))], body, at, label });
    const run = (f: keyof Hash["fns"], args: (NumExpr | BoolExpr)[]): Call => this.hashCall(h, f, args, node);
    const statement = (call: Call): Stmt => ({ kind: "call", call, at, label });
    // Where a key's search starts: its two halves folded together, so that keys alike in their low bits (a place packed as x + y * 65536) spread out.
    const start = (key: NumExpr): NumExpr => bin("&", bin("^", key, bin(">>>", key, num(16))), varRef(h.mask));
    const next = (s: VarDecl): Stmt => set(s, bin("&", bin("+", varRef(s), num(1)), varRef(h.mask)));
    const length: NumExpr = { kind: "length", array: h.keys.id, at };
    switch (which) {
      case "find": {
        const key = local("key"), s = local("slot"), e = local("entry");
        fn.params = [key];
        fn.result = { decl: local("found"), kind: "number" };
        fn.body = [
          let_(s, start(varRef(key))),
          let_(e, cell(h.slots, varRef(s))),
          { kind: "while", cond: cmp("!=", varRef(e), num(0)), body: [
            // An entry that was deleted still holds its slot, so that what was put in after it is still found.
            when({ kind: "and", items: [cmp("==", cell(h.keys, bin("-", varRef(e), num(1))), varRef(key)), cell(h.live, bin("-", varRef(e), num(1)))] }, [give(bin("-", varRef(e), num(1)))]),
            next(s),
            set(e, cell(h.slots, varRef(s))),
          ], at, label },
          give(num(-1)),
        ];
        break;
      }
      case "place": {
        const i = local("entry"), s = local("slot");
        fn.params = [i];
        fn.body = [
          let_(s, start(cell(h.keys, varRef(i)))),
          { kind: "while", cond: cmp("!=", cell(h.slots, varRef(s)), num(0)), body: [next(s)], at, label },
          store(h.slots, varRef(s), bin("+", varRef(i), num(1))),
          set(h.used, bin("+", varRef(h.used), num(1))),
        ];
        break;
      }
      case "grow": {
        const i = local("entry"), j = local("kept"), room = local("room"), n = local("slot"), again = local("entry");
        const columns = this.hashColumns(h);
        fn.body = [
          // The deleted entries go, the rest closing up in their order — unless a loop is going through them, whose place would move.
          when({ kind: "and", items: [cmp("==", varRef(h.walking), num(0)), cmp(">", varRef(h.dead), num(0))] }, [
            let_(j, num(0)),
            let_(i, num(0)),
            loop(i, length, [when(cell(h.live, varRef(i)), [...columns.map((a) => store(a, varRef(j), cell(a, varRef(i)))), set(j, bin("+", varRef(j), num(1)))])]),
            ...columns.map((a): Stmt => ({ kind: "setLength", array: a.id, value: varRef(j), at, label })),
            set(h.dead, num(0)),
          ]),
          let_(room, bin("+", varRef(h.mask), num(1))),
          { kind: "while", cond: cmp(">", bin("*", bin("+", length, num(1)), num(2)), varRef(room)), body: [set(room, bin("*", varRef(room), num(2)))], at, label },
          set(h.mask, bin("-", varRef(room), num(1))),
          { kind: "setLength", array: h.slots.id, value: varRef(room), at, label },
          let_(n, num(0)),
          loop(n, varRef(room), [store(h.slots, varRef(n), num(0))]),
          set(h.used, num(0)),
          let_(again, num(0)),
          loop(again, length, [when(cell(h.live, varRef(again)), [statement(run("place", [varRef(again)]))])]),
        ];
        break;
      }
      case "put": {
        const key = local("key"), i = local("entry");
        const value = h.values ? local("value", h.values.kind) : undefined;
        if (value && h.values) { if (h.values.bits) value.bits = h.values.bits; if (h.values.unsigned) value.unsigned = true; }
        const unit = h.units ? ([[h.units.ptr, local("unit ptr")], [h.units.epd, local("unit epd")], [h.units.uid, local("unit uid")]] as const) : [];
        for (const [, v] of unit) v.unsigned = true;
        fn.params = [key, ...(value ? [value] : []), ...unit.map(([, v]) => v)];
        const held = value ? (value.kind === "number" ? varRef(value) : boolRef(value)) : undefined;
        fn.body = [
          let_(i, { kind: "call", call: run("find", [varRef(key)]) }),
          // A key it has keeps its place, as it does in JavaScript: only the value changes.
          when(cmp(">=", varRef(i), num(0)), [...(held ? [store(h.values!, varRef(i), held)] : []), give()]),
          when(cmp(">", bin("*", bin("+", varRef(h.used), num(1)), num(4)), bin("*", bin("+", varRef(h.mask), num(1)), num(3))), [statement(run("grow", []))]),
          push(h.keys, varRef(key)),
          ...(held ? [push(h.values!, held)] : []),
          push(h.live, TRUE),
          ...unit.map(([a, v]) => push(a, varRef(v))),
          statement(run("place", [bin("-", length, num(1))])),
          set(h.size, bin("+", varRef(h.size), num(1))),
        ];
        break;
      }
      case "drop": {
        const key = local("key"), i = local("entry");
        fn.params = [key];
        fn.result = { decl: local("deleted", "boolean"), kind: "boolean" };
        fn.body = [
          let_(i, { kind: "call", call: run("find", [varRef(key)]) }),
          when(cmp("<", varRef(i), num(0)), [give(FALSE)]),
          store(h.live, varRef(i), FALSE),
          set(h.size, bin("-", varRef(h.size), num(1))),
          set(h.dead, bin("+", varRef(h.dead), num(1))),
          give(TRUE),
        ];
        break;
      }
    }
    this.mark(fn, node);
    this.functions.push(fn);
    return fn;
  }

  /**
   * A method of such a table: `get`, `set`, `has`, `delete`, `clear` of a Map; `add`, `has`, `delete`, `clear` of a
   * Set. `as` is where the call stands, and what comes back is as `arrayCall`'s. `other` is the right of `get(k) ?? other`.
   */
  private hashMethod(e: TS.CallExpression, h: Hash, method: string, as: "statement" | "number" | "boolean", other?: TS.Expression): NumExpr | BoolExpr | true | null {
    const at = this.at(e);
    const label = this.label(e);
    const wrong = (what: string) => { this.c.error(e, what); return null; };
    let asked: { key: NumExpr; unit?: UnitExpr } | null = null;
    const key = (): NumExpr | null => {
      if (e.arguments.length < 1) { this.c.error(e, `${method}() takes a key.`); return null; }
      asked = this.hashKey(h, e.arguments[0]);
      return asked?.key ?? null;
    };
    switch (method) {
      case "has": {
        if (as !== "boolean") return wrong(`${h.name}.has(…) is true or false.`);
        const k = key();
        return k ? this.mark<BoolExpr>({ kind: "compare", op: ">=", left: { kind: "call", call: this.hashCall(h, "find", [k], e) }, right: num(0), at, label }, e) : null;
      }
      case "get": {
        if (h.as !== "map" || !h.values) return wrong("A Set has has(), add() and delete().");
        if (as === "statement") return wrong(`${h.name}.get(…) is a value: use it or store it.`);
        if ((as === "number") !== (h.values.kind === "number")) return wrong(`${h.name} holds ${h.values.kind}s.`);
        const k = key();
        if (!k) return null;
        // The entry's value, or — for a key it has not got — what `??` names, else 0 or false: there is no undefined when the map is played.
        const i = this.newVar(`(entry of ${h.name})`, "number", at, { temp: true });
        const otherwise = other ? (h.values.kind === "number" ? this.num(other) : this.boolValue(other)) : h.values.kind === "number" ? num(0) : FALSE;
        if (!otherwise) return null;
        const call: Call = {
          name: `${h.name}.get`, at, label, params: [], result: { decl: this.newVar(`(${h.name}.get result)`, h.values.kind, at, { temp: true, ...(h.values.bits ? { bits: h.values.bits } : {}), ...(h.values.unsigned ? { unsigned: true } : {}) }), kind: h.values.kind },
          body: [
            { kind: "declare", decl: i, init: { kind: "call", call: this.hashCall(h, "find", [k], e) }, at, label },
            { kind: "if", cond: { kind: "compare", op: ">=", left: varRef(i), right: num(0), at, label }, then: [{ kind: "return", value: { kind: "element", array: h.values.id, index: varRef(i), at }, at, label }], at, label },
            { kind: "return", value: otherwise, at, label },
          ],
        };
        return this.mark<NumExpr | BoolExpr>({ kind: "call", call }, e);
      }
      case "set": case "add": {
        if ((method === "set") !== (h.as === "map")) return wrong(h.as === "map" ? "A Map takes set(key, value)." : "A Set takes add(key).");
        if (as !== "statement") return wrong(`${h.name}.${method}(…) stands on its own.`);
        if (e.arguments.length !== (h.as === "map" ? 2 : 1)) return wrong(h.as === "map" ? "set() takes a key and a value." : "add() takes a key.");
        const k = key();
        const value = h.values ? (h.values.kind === "number" ? this.num(e.arguments[1]) : this.boolValue(e.arguments[1])) : undefined;
        if (!k || !asked || value === null) return null;
        this.hashPut(h, asked, value, e);
        return true;
      }
      case "delete": {
        const k = key();
        if (!k) return null;
        const call = this.hashCall(h, "drop", [k], e);
        if (as === "statement") { this.emit({ kind: "call", call, at, label }, e); return true; }
        if (as !== "boolean") return wrong(`${h.name}.delete(…) is true when the key was there.`);
        return this.mark<BoolExpr>({ kind: "call", call }, e);
      }
      case "clear": {
        if (as !== "statement" || e.arguments.length) return wrong(`${h.name}.clear() stands on its own and takes nothing.`);
        const i = this.newVar(`(slot of ${h.name})`, "number", at, { temp: true });
        for (const a of this.hashColumns(h)) this.emit({ kind: "setLength", array: a.id, value: num(0), at, label }, e);
        this.emit({ kind: "declare", decl: i, init: num(0), at, label }, e);
        this.emit({ kind: "for", cond: { kind: "compare", op: "<=", left: varRef(i), right: varRef(h.mask), at, label }, update: [{ kind: "assign", target: i.id, value: { kind: "binary", op: "+", left: varRef(i), right: num(1), at, label }, at, label }], body: [{ kind: "store", array: h.slots.id, index: varRef(i), value: num(0), at, label }], at, label }, e);
        for (const v of [h.size, h.used, h.dead]) this.emit({ kind: "assign", target: v.id, value: num(0), at, label }, e);
        return true;
      }
      default:
        return wrong(`${h.as === "map" ? "A Map of a program has get, set, has, delete, clear, size, forEach and for…of (with keys(), values() and entries())" : "A Set of a program has add, has, delete, clear, size, forEach and for…of"}; ${method}() is not one of them.`);
    }
  }

  /** `m.forEach((value, key) => …)`, `s.forEach((key) => …)`: the loop, the function its body. */
  private hashForEach(e: TS.CallExpression, h: Hash) {
    if (e.arguments.length > 1) { this.c.error(e.arguments[1], "forEach() takes the function alone; there is no this in a program."); return; }
    this.hashLoop(h, e, (key, value) => {
      const k: Binding = { kind: "var", v: key };
      const call = this.callback(e.arguments[0], "forEach", [value ? { kind: "var", v: value } : k, k, h], "void", e);
      if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e);
    });
  }

  /**
   * A loop through such a table, in the order its keys went in: `turn` is called, where the loop's body goes, with the
   * key and the value of each entry that is still there. What the body adds is reached, what it deletes is not, as in
   * JavaScript; while the loop runs the deleted entries stay where they are (`walking`), so that its place holds.
   */
  private hashLoop(h: Hash, node: TS.Node, turn: (key: VarDecl, value: VarDecl | undefined) => void) {
    const at = this.at(node);
    const label = this.label(node);
    const i = this.newVar(`(entry of ${h.name})`, "number", at, { temp: true });
    const step = (v: VarDecl, by: "+" | "-"): Stmt => ({ kind: "assign", target: v.id, value: { kind: "binary", op: by, left: varRef(v), right: num(1), at, label }, at, label });
    const body = this.collect(() => {
      const key = this.newVar(`(key of ${h.name})`, h.units ? "unit" : "number", at, { temp: true });
      const cell = (a: ArrayDecl): NumExpr => ({ kind: "element", array: a.id, index: varRef(i), at });
      this.emit({ kind: "declare", decl: key, init: h.units ? { kind: "unitAt", ptr: cell(h.units.ptr), epd: cell(h.units.epd), uid: cell(h.units.uid), at } : cell(h.keys), at, label }, node);
      let value: VarDecl | undefined;
      if (h.values) {
        value = this.newVar(`(value of ${h.name})`, h.values.kind, at, { temp: true, ...(h.values.bits ? { bits: h.values.bits } : {}), ...(h.values.unsigned ? { unsigned: true } : {}) });
        this.emit({ kind: "declare", decl: value, init: { kind: "element", array: h.values.id, index: varRef(i), at }, at, label }, node);
      }
      turn(key, value);
    });
    // A `return` in the body leaves the loop without reaching its end: the loop is counted out before it.
    const leaving = (list: Stmt[]): Stmt[] => list.flatMap((st): Stmt[] => {
      switch (st.kind) {
        case "return": return [step(h.walking, "-"), st];
        case "if": return [{ ...st, then: leaving(st.then), ...(st.else ? { else: leaving(st.else) } : {}) }];
        case "while": case "do": case "block": case "unitLoop": case "textLoop": return [{ ...st, body: leaving(st.body) }];
        case "for": return [{ ...st, body: leaving(st.body), update: leaving(st.update) }];
        case "unrolled": return [{ ...st, iterations: st.iterations.map(leaving) }];
        case "switch": return [{ ...st, cases: st.cases.map((c) => ({ ...c, body: leaving(c.body) })) }];
        default: return [st];
      }
    });
    this.emit(step(h.walking, "+"), node);
    this.emit({ kind: "declare", decl: i, init: num(0), at, label }, node);
    const loop: Stmt = { kind: "for", cond: { kind: "compare", op: "<", left: varRef(i), right: { kind: "length", array: h.keys.id, at }, at, label }, update: [step(i, "+")], body: [{ kind: "if", cond: { kind: "element", array: h.live.id, index: varRef(i), at }, then: leaving(body), at, label }], at, label };
    // An error out of the body leaves the loop too (B4): counted out on its way, once the program is known to throw.
    const held: Stmt & { kind: "block" } = { kind: "block", body: [loop], at };
    this.unwinds.push({ held, cleanup: [step(h.walking, "-")] });
    this.emit(held, node);
    this.emit(step(h.walking, "-"), node);
  }

  /* ── Classes ── */

  /**
   * A class declared in the body is the program's: an instance is a record — a variable a field — whose class is known
   * when the script is built, and a method is a function that takes the instance first. So whether a method is called or
   * inlined is `inline`'s rule and nothing of its own; an overridden method, `super` and `instanceof` are settled here,
   * by the class the binding carries; and nothing of a class is left when the map is played.
   */
  private readonly statics = new Map<TS.Node, Binding>();
  /** The body each class was declared in: where its methods are walked. */
  private readonly classBodies = new Map<TS.ClassDeclaration, Body>();
  /** The constructors being walked, innermost last: whose `super(…)` a call of it is, the instance, and the name its fields are declared under. */
  private readonly constructing: { cls: TS.ClassDeclaration; self: Instance; name: string }[] = [];

  /** The class an expression names, when it is one declared in the body or one of the script's own (`scriptClass`). */
  private classOf(expr: TS.Expression): TS.ClassDeclaration | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    // `new Geo.Point(…)`: a class of a namespace.
    const id = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) && this.isNamespace(this.unwrap(e.expression)) ? e.name : undefined;
    if (!id) return undefined;
    const decl = declarationOf(ts, this.c.checker, id);
    return decl && ts.isClassDeclaration(decl) && (this.body.plan.game.has(decl) || this.scriptClass(decl)) ? decl : undefined;
  }

  /** The class a type is an instance of, when it is one declared in the body or one of the script's own. */
  private classOfType(type: TS.Type): TS.ClassDeclaration | undefined {
    const { ts } = this;
    const decl = type.getSymbol()?.valueDeclaration;
    return decl && ts.isClassDeclaration(decl) && (this.body.plan.game.has(decl) || this.scriptClass(decl)) ? decl : undefined;
  }

  /**
   * A class declared at the top of one of the script's files: the program's wherever a program makes an instance of it,
   * its bodies walked in their own file with what they compute when the script is built (`hoist.ts#planClass`). Known
   * once `run` has declared it — its static fields — before the program's first statement.
   */
  private scriptClass(decl: TS.ClassDeclaration): boolean {
    return this.classBodies.has(decl) && isScriptClass(this.ts, decl);
  }

  /** The script's classes a program uses — the classes it names, and theirs in turn, what they extend first — declared before its first statement. */
  private declareScriptClasses(root: TS.Node) {
    const { ts } = this;
    const seen = new Set<TS.ClassDeclaration>();
    const visit = (n: TS.Node) => {
      if (ts.isIdentifier(n)) {
        const decl = declarationOf(ts, this.c.checker, n);
        if (decl && isScriptClass(ts, decl) && !seen.has(decl)) use(decl);
        // A game() function the program calls, wherever it is written: the classes it names too.
        const init = decl && ts.isVariableDeclaration(decl) ? decl.initializer : undefined;
        if (init && ts.isCallExpression(init) && !followed.has(init) && libraryCallName(ts, this.c.checker, init) === "game") { followed.add(init); init.arguments.forEach(visit); }
        // And a function at the top of a file it calls (a library's `async function scene()`): the classes its body names.
        const top = decl && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl));
        if (top && !followed.has(top)) { followed.add(top); visit(top); }
      }
      ts.forEachChild(n, visit);
    };
    const followed = new Set<TS.Node>();
    const use = (cls: TS.ClassDeclaration) => {
      seen.add(cls);
      const body = this.c.classBody?.(cls);
      if (!body) return;
      // What it extends, and the classes its bodies name, first: a static field's first value may make one.
      visit(cls);
      if (this.classBodies.has(cls)) return;
      const saved = this.enterBody(body);
      try { this.declareClass(cls); } finally { this.leaveBody(saved); }
    };
    visit(root);
  }

  /** What a class extends: a class of the body, null when it extends nothing, undefined — with a diagnostic — when it extends anything else. */
  private baseOf(cls: TS.ClassDeclaration): TS.ClassDeclaration | null | undefined {
    const { ts } = this;
    const clause = cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (!clause) return null;
    // `extends Error`: an error class (B4), whose base is the language's; what super(…) makes of it is `errorFields`.
    if (this.builtinError(clause.expression)) return null;
    const base = this.classOf(clause.expression);
    if (!base) this.c.error(clause, `${this.className(cls)} extends ${clause.expression.getText(this.body.sf)}, which is not a class declared in this program: a class of a program extends another one of it.`);
    return base;
  }

  /** A class and what it extends, itself first. */
  private chainOf(cls: TS.ClassDeclaration): TS.ClassDeclaration[] {
    const chain: TS.ClassDeclaration[] = [];
    for (let c: TS.ClassDeclaration | null | undefined = cls; c && !chain.includes(c); c = this.baseOf(c)) chain.push(c);
    return chain;
  }

  private className(cls: TS.ClassDeclaration): string {
    return cls.name?.text ?? "(class)";
  }

  private isStatic(m: TS.ClassElement): boolean {
    const { ts } = this;
    return ts.canHaveModifiers(m) && !!ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword);
  }

  /** A member's name as the key its field is kept under: `hp`, `#hp`. */
  private memberKey(name: TS.PropertyName | undefined): string | null {
    const { ts } = this;
    return name && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : null;
  }

  /** The first member that `pick` takes, in the class or — the way a lookup goes — in what it extends. */
  private memberOf(cls: TS.ClassDeclaration, pick: (m: TS.ClassElement) => boolean, from = 0): TS.ClassElement | undefined {
    for (const c of this.chainOf(cls).slice(from)) { const m = c.members.find(pick); if (m) return m; }
    return undefined;
  }

  /** The class whose body a node is written in. */
  private enclosingClass(node: TS.Node): TS.ClassDeclaration | undefined {
    const { ts } = this;
    for (let n: TS.Node | undefined = node.parent; n; n = n.parent) if (ts.isClassDeclaration(n)) return n;
    return undefined;
  }

  /** `class Squad { static count = 0; … }` where it stands: its static fields are variables of the program from here on. The rest waits for `new`. */
  private declareClass(cls: TS.ClassDeclaration) {
    const { ts } = this;
    this.classBodies.set(cls, this.body);

    for (const m of cls.members) {
      if (ts.isClassStaticBlockDeclaration(m)) { this.c.error(m, "A static block is not supported in a program; give the static fields their values where they are declared."); continue; }
      if (!ts.isPropertyDeclaration(m) || !this.isStatic(m)) continue;
      const key = this.memberKey(m.name);
      if (!key) { this.c.error(m.name, "A field's name is written out."); continue; }
      const held = this.declareField(`${this.className(cls)}.${key}`, m.initializer, this.c.checker.getTypeAtLocation(m.name), this.c.checker.getSymbolAtLocation(m.name), m, m.name, m);
      if (held) this.statics.set(m, held);
    }
  }

  /** `new Squad(P1, 12)`: the fields declared under `name`, their first values and the constructor run — what it extends first, as JavaScript runs them. */
  private instantiate(e: TS.NewExpression, name: string): Instance | null {
    const cls = this.classOf(e.expression);
    if (!cls) { this.c.error(e.expression, "new makes an instance of a class declared in the program."); return null; }
    if (this.constructing.length >= MAX_INLINE_DEPTH) { this.c.error(e, `${this.className(cls)} makes another instance while it is being made, sixteen deep: an instance is a set of variables of its own, made when the script is built, so this would have no end.`); return null; }
    // `new Signal<number>()`: the instance's type parameters, in force for its fields, its constructor and every method called on it.
    const typeArgs = this.classTypeArgs(cls, e);
    const self: Instance = { kind: "record", fields: new Map(), cls, ...(typeArgs ? { typeArgs } : {}) };
    return this.withTypeArgs(typeArgs, () => this.construct(cls, e.arguments ?? [], self, e, name)) ? self : null;
  }

  private construct(cls: TS.ClassDeclaration, args: readonly TS.Expression[], self: Instance, at: TS.Expression, name: string): boolean {
    const { ts } = this;
    const base = this.baseOf(cls);
    if (base === undefined) return false;
    if (ts.getModifiers(cls)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) && self.cls === cls) { this.c.error(at, `${this.className(cls)} is abstract.`); return false; }
    const target = this.classBodies.get(cls) ?? this.body;
    const ctor = cls.members.find((m): m is TS.ConstructorDeclaration => ts.isConstructorDeclaration(m) && !!m.body);
    if (!ctor) {
      // No constructor of its own: what it extends is made from the same arguments, then its own fields get their values.
      if (base) { if (!this.construct(base, args, self, at, name)) return false; }
      else if (this.extendsBuiltin(cls)) { if (!this.errorFields(self, args[0], name, at)) return false; }
      else if (args.length) { this.c.error(at, `${this.className(cls)} has no constructor, so new ${this.className(cls)}() takes nothing.`); return false; }
      const scope = new Scope(target === this.c.body ? this.topScope : null);
      scope.bind(THIS, self);
      const saved = this.enterBody(target);
      const outer = this.scope;
      this.scope = scope;
      try { this.declareFields(cls, self, name); } finally { this.scope = outer; this.leaveBody(saved); }
      return true;
    }
    this.constructing.push({ cls, self, name });
    try {
      const call = this.inline(at, ctor.parameters, ctor.body, target, `new ${this.className(cls)}`, ctor, {
        self, args, nothing: true,
        first: (scope) => {
          // `constructor(public owner: Player)`: a field that starts as what was handed over.
          for (const p of ctor.parameters) {
            if (!ts.getModifiers(p)?.length || !ts.isIdentifier(p.name)) continue;
            const from = scope.lookup(p);
            if (from && this.onRow.has(self)) { this.rowFieldGiven(self, p.name.text, from.kind === "value" ? { value: from.value } : { binding: from }, p); continue; }
            const field = from && this.parameterField(from, `${name}.${p.name.text}`, p);
            if (field) self.fields.set(p.name.text, field);
          }
          // A class that extends another gets its fields' values when `super(…)` comes back; one that does not, before its constructor's first line.
          if (!base && !this.extendsBuiltin(cls)) this.declareFields(cls, self, name);
        },
      });
      if (!call) return false;
      this.emit({ kind: "call", call, at: call.at, label: call.label }, at);
      const builtin = this.extendsBuiltin(cls);
      if ((base || builtin) && !this.superCalled.delete(ctor)) this.c.error(ctor, `${this.className(cls)} extends ${base ? this.className(base) : builtin}, so its constructor calls super(…) before anything else.`);
      return true;
    } finally {
      this.constructing.pop();
    }
  }

  private readonly superCalled = new Set<TS.Node>();

  /** `super(…)` inside a constructor: what the class extends is made on the same instance, and then the class's own fields get their values. */
  private superCall(e: TS.CallExpression) {
    const top = this.constructing[this.constructing.length - 1];
    const cls = this.enclosingClass(e);
    const base = cls && this.baseOf(cls);
    const builtin = cls && this.extendsBuiltin(cls);
    if (!top || !cls || top.cls !== cls || (!base && !builtin)) { this.c.error(e, "super(…) is the first thing the constructor of a class that extends another does."); return; }
    const ctor = cls.members.find((m) => this.ts.isConstructorDeclaration(m) && !!m.body);
    if (ctor) this.superCalled.add(ctor);
    // `super(message)` of a class that extends Error: the message and the name, then the class's own fields.
    if (!base) { if (this.errorFields(top.self, e.arguments[0], top.name, e)) this.declareFields(cls, top.self, top.name); return; }
    if (this.construct(base, e.arguments, top.self, e, top.name)) this.declareFields(cls, top.self, top.name);
  }

  /** A class's own fields, each with the value it is declared with — or 0, false, no unit, no text. `this` is bound where this runs. */
  private declareFields(cls: TS.ClassDeclaration, self: Instance, name: string) {
    const { ts } = this;
    for (const m of cls.members) {
      if (!ts.isPropertyDeclaration(m) || this.isStatic(m)) continue;
      const key = this.memberKey(m.name);
      if (!key) { this.c.error(m.name, "A field's name is written out."); continue; }
      // `declare hp: number`, or a field what the class extends already made and this one only types again.
      if (!m.initializer && self.fields.has(key)) continue;
      // On a row the cells are there already, and nothing: the field's first value is stored into them.
      if (this.onRow.has(self)) { if (m.initializer) this.rowFieldGiven(self, key, { expr: m.initializer }, m); continue; }
      const held = this.declareField(`${name}.${key}`, m.initializer, this.c.checker.getTypeAtLocation(m.name), this.c.checker.getSymbolAtLocation(m.name), m, m.name, m);
      if (held) self.fields.set(key, held);
    }
  }

  /** A field that a constructor's parameter declares (`public owner: Player`): a variable of its own that starts as the argument — an array, a record or an instance handed over is itself. */
  private parameterField(from: Binding, full: string, p: TS.ParameterDeclaration): Binding | null {
    if (from.kind !== "value") return this.takenCopy(from, full, p);
    const type = this.c.checker.getTypeAtLocation(p.name);
    if (typeof from.value === "string" && this.isTextType(type)) {
      const [, prop] = this.c.checker.getSymbolsOfParameterPropertyDeclaration(p, (p.name as TS.Identifier).text);
      const keptAs = hasTextMark(from.value) || !prop ? "made" : this.textKept(undefined, (left) => this.ts.isPropertyAccessExpression(left) && this.isMember(left.name, prop));
      const v = this.newVar(full, "text", this.sourceOf(p.name), { text: keptAs });
      this.emit({ kind: "declare", decl: v, init: this.literalText(from.value, p), at: this.at(p), label: this.label(p) }, p);
      return { kind: "var", v };
    }
    const kind = this.kindOf(type);
    if (kind === "unit" && (from.value === null || from.value === undefined)) {
      const v = this.newVar(full, "unit", this.sourceOf(p.name));
      this.emit({ kind: "declare", decl: v, init: NO_UNIT, at: this.at(p), label: this.label(p) }, p);
      return { kind: "var", v };
    }
    if ((kind === "number" && typeof from.value === "number") || (kind === "boolean" && typeof from.value === "boolean")) return this.fieldCopy(from, full, p);
    this.c.error(p, `${full} would hold ${describe(from.value)}, which only the script has: a field holds a number, a boolean, a text, a unit, an array or a record.`);
    return null;
  }

  /**
   * A call of a method — `s.add(u)`, `super.hit(n)`, `Squad.make()` — as the call of a function it is, the instance
   * bound to `this`. Undefined when the call is not of a method of a class of the program; null, with a diagnostic, when
   * it is and cannot be made.
   */
  private methodCall(e: TS.CallExpression): Call | null | undefined {
    const { ts } = this;
    const callee = this.unwrap(e.expression);
    if (!ts.isPropertyAccessExpression(callee)) return undefined;
    const ofCaught = this.caughtMember(e, callee, false);
    if (ofCaught !== undefined) return ofCaught;
    const starts = this.copyArgsAt === this.inlineDepth && e === this.startedCall;
    const found = this.memberAt(callee, (m, name) => ts.isMethodDeclaration(m) && this.memberKey(m.name) === name);
    if (!found) return found;
    const run = (member: TS.ClassElement, self: Binding | undefined, name: string): Call | null => {
      const method = member as TS.MethodDeclaration;
      if (!method.body) { this.c.error(e, `${name} has no body here: it is abstract, and what this instance is does not give it one.`); return null; }
      return this.inline(e, method.parameters, method.body, this.classBodies.get(method.parent as TS.ClassDeclaration) ?? this.body, name, method, { ...(self ? { self } : {}), ...(found.before ? { before: found.before } : {}) }) ?? null;
    };
    const call = found.virtual ? this.virtualCall(e, found.name, found.self as Instance, found.virtual, (self, member) => run(member, self, `${this.className(member.parent as TS.ClassDeclaration)}.${callee.name.text}`)) : run(found.member, found.self, found.name);
    // `target?.hit(3)` (B9): nothing called when there is no instance.
    const ref = found.self?.kind === "record" ? found.self.ref : undefined;
    if (call && ref && callee.questionDotToken) return this.whenThere(call, ref.place, e, starts);
    return call;
  }

  /** A call made only when a reference is not none (`target?.hit(3)`): a call of its own around it, which gives 0 when it is. */
  private whenThere(call: Call, place: NumExpr, e: TS.Expression, starts = false): Call {
    const at = this.at(e), label = this.label(e);
    const out: Call = { name: call.name, at, label, params: [], body: [] };
    if (starts) {
      // A task's: what it is handed, and whether there is an instance, are settled at the start.
      const there = this.newVar("(instance)", "number", at);
      out.params.push({ decl: there, init: place, label }, ...call.params.splice(0));
      place = varRef(there);
    }
    if (call.result) out.result = { decl: this.newVar(`(${call.name ?? "call"} result)`, call.result.kind, at, { temp: true }), kind: call.result.kind };
    const run: Stmt = call.result ? { kind: "return", value: call.result.kind === "text" ? { kind: "textCall", call } : { kind: "call", call } as NumExpr, at, label } : { kind: "call", call, at, label };
    out.body = [{ kind: "if", cond: { kind: "compare", op: "!=", left: place, right: num(0), at, label }, then: [run], at, label }];
    return this.mark(out, e);
  }

  /** `s.size` where `size` is a getter: the call it is. Undefined when it is not one. */
  private getterCall(expr: TS.Expression): Call | null | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (!ts.isPropertyAccessExpression(e)) return undefined;
    const ofCaught = this.caughtMember(e, e, true);
    if (ofCaught !== undefined) return ofCaught;
    const found = this.memberAt(e, (m, name) => ts.isGetAccessorDeclaration(m) && this.memberKey(m.name) === name, true);
    if (!found) return found;
    const run = (member: TS.ClassElement, self: Binding | undefined, name: string): Call | null => {
      const getter = member as TS.GetAccessorDeclaration;
      return this.inline(e, [], getter.body, this.classBodies.get(getter.parent as TS.ClassDeclaration) ?? this.body, name, getter, { self, args: [], ...(found.before ? { before: found.before } : {}) }) ?? null;
    };
    if (found.virtual) return this.virtualCall(e, found.name, found.self as Instance, found.virtual, (self, member) => run(member, self, `${this.className(member.parent as TS.ClassDeclaration)}.${e.name.text}`));
    return run(found.member, found.self, found.name);
  }

  /** `s.hp = 5` where `hp` is a setter: the call it is, emitted. False when it is not one. */
  private setterCall(e: TS.BinaryExpression, op: TS.SyntaxKind): boolean {
    const { ts } = this;
    const left = this.unwrap(e.left);
    if (!ts.isPropertyAccessExpression(left)) return false;
    const found = this.memberAt(left, (m, name) => ts.isSetAccessorDeclaration(m) && this.memberKey(m.name) === name, true);
    if (found === undefined) return false;
    if (!found) return true;
    if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, `${found.name} is a setter, which takes = only: read it, work the value out, and assign that.`); return true; }
    const run = (member: TS.ClassElement, self: Binding | undefined, name: string): Call | null => {
      const setter = member as TS.SetAccessorDeclaration;
      return this.inline(e, setter.parameters, setter.body, this.classBodies.get(setter.parent as TS.ClassDeclaration) ?? this.body, name, setter, { self, args: [e.right], nothing: true, ...(found.before ? { before: found.before } : {}) }) ?? null;
    };
    const call = found.virtual ? this.virtualCall(e, found.name, found.self as Instance, found.virtual, (self, member) => run(member, self, `${this.className(member.parent as TS.ClassDeclaration)}.${left.name.text}`), true) : run(found.member, found.self, found.name);
    if (call) this.emit({ kind: "call", call, at: call.at, label: call.label }, e);
    return true;
  }

  /**
   * A call that gives an instance — `make(3)`, `v.add(w)` where `add` returns `this`: the call made, as a statement, and
   * the instance it settled on. Undefined when the call gives no instance of a class of the program; null with a diagnostic.
   */
  private instanceCall(e: TS.CallExpression, name: string, into?: Stmt[]): Binding | null | undefined {
    const { ts } = this;
    const type = this.c.checker.getTypeAtLocation(e);
    // A reference (B9) is a number a call gives, as any number is.
    if (this.refClasses(type)) return undefined;
    const record = !this.classOfType(type) && this.plainRecordType(type);
    // `const xs = evens(n)`: an array a function of the script's makes and gives back, the call's own.
    const list = !this.classOfType(type) && !record && (this.c.checker.isArrayType(type) || this.c.checker.isTupleType(type));
    if (!this.classOfType(type) && !record && !list) return undefined;
    const instance: { name: string; made?: Binding; list?: boolean } = { name, ...(list ? { list } : {}) };
    let call: Call | undefined;
    const callee = this.unwrap(e.expression);
    if (ts.isIdentifier(callee)) {
      const decl = this.gameDeclaration(callee);
      // `function counter() { let c = 0; return { inc: () => c++, get: () => c }; }`: a record the call makes, a call's own.
      const fn = decl && ts.isFunctionDeclaration(decl) ? undefined : this.fnValueOf(callee);
      if (fn) call = this.inline(e, fn.parameters, fn.body, fn.target as Body, this.functionName(fn), fn.decl, { instance, closure: fn.closure });
      else if (!decl || !ts.isFunctionDeclaration(decl)) { if (record || list) return undefined; this.c.error(e, "A function that gives an instance is one declared in the program."); return null; }
      else call = this.inline(e, decl.parameters, decl.body, this.body, decl.name?.text, decl, { instance });
    } else if (record || (list && !(ts.isPropertyAccessExpression(callee) && this.classOfType(this.c.checker.getTypeAtLocation(callee.expression))))) {
      return undefined;
    } else if (ts.isPropertyAccessExpression(callee)) {
      const found = this.memberAt(callee, (m, n) => ts.isMethodDeclaration(m) && this.memberKey(m.name) === n);
      if (!found) return null;
      const method = found.member as TS.MethodDeclaration;
      call = this.inline(e, method.parameters, method.body, this.classBodies.get(method.parent as TS.ClassDeclaration) ?? this.body, found.name, method, { ...(found.self ? { self: found.self } : {}), ...(found.before ? { before: found.before } : {}), instance });
    }
    if (!call) return null;
    // `into`: the call is part of a larger one's chain, and runs inside it; else it runs here.
    if (into) into.push(this.mark({ kind: "call", call, at: call.at, label: call.label }, e)); else this.emit({ kind: "call", call, at: call.at, label: call.label }, e);
    if (!instance.made) { this.c.error(e, `This call gave no ${list ? "array" : record ? "record" : "instance"}: every way through the function has to return one.`); return null; }
    return instance.made;
  }

  /** `xs.find(…)` of an array of records or instances: the row at the place found (row 0 when none is, never read then), with whether one was. */
  private foundRow(e: TS.CallExpression, over: Over & { kind: "records" }, name: string, at: TS.Node): Binding | null {
    const method = (e.expression as TS.PropertyAccessExpression).name.text === "find" ? "findIndex" : "findLastIndex";
    const index = this.searchCall(e, over, method, "number") as NumExpr | null;
    if (!index) return null;
    const where = this.at(at), label = this.label(at);
    const found = this.newVar(`${name} (place found)`, "number", where, { temp: true });
    this.emit({ kind: "declare", decl: found, init: index, at: where, label }, at);
    const truth = this.newVar(`${name} (found)`, "boolean", this.sourceOf(at));
    this.emit({ kind: "declare", decl: truth, init: { kind: "compare", op: ">=", left: varRef(found), right: num(0), at: where, label }, at: where, label }, at);
    const place = this.newVar(`${name} (row of ${over.name})`, "number", where);
    this.emit({ kind: "declare", decl: place, init: { kind: "intrinsic", name: "max", args: [varRef(found), num(0)], at: where, label }, at: where, label }, at);
    const row = this.rowOf(over, varRef(place));
    const given = row.kind === "record" ? { ...row, truth } : row;
    this.rowPlaces.set(given, { of: over, place: varRef(place) });
    return given;
  }

  /** The kinds of binding an array is. */
  private static readonly LIST_KINDS: ReadonlySet<string> = new Set(["array", "records", "units", "texts", "grid", "lists"]);

  /** A type of records a function may give: an object with fields, not an array, a function, a class's instance or one of the library's. */
  private plainRecordType(type: TS.Type): boolean {
    const { ts } = this;
    const { checker } = this.c;
    if (!(type.flags & ts.TypeFlags.Object) || type.getCallSignatures().length || checker.isArrayType(type) || checker.isTupleType(type)) return false;
    if (!type.getProperties().length || this.kindOf(type) || this.isTextType(type)) return false;
    const decl = type.getSymbol()?.declarations?.[0];
    return !!decl && (ts.isObjectLiteralExpression(decl) || ts.isTypeLiteralNode(decl) || (ts.isInterfaceDeclaration(decl) && !decl.getSourceFile().isDeclarationFile));
  }

  /** `return [a, b]`: an array of numbers or booleans made where the return is. */
  private returnedArray(given: TS.ArrayLiteralExpression, name: string): Binding | null {
    const a = this.declareArray(name, given, this.c.checker.getTypeAtLocation(given), given);
    return a ? { kind: "array", a } : null;
  }

  /** What `return …` gives of a function that gives a record or an instance: one it makes, itself, or one it was handed. */
  private madeInstance(given: TS.Expression, name: string): Binding | null | undefined {
    const { ts } = this;
    if (ts.isObjectLiteralExpression(given)) return this.declareRecord(name, given, this.c.checker.getTypeAtLocation(given), given);
    return ts.isNewExpression(given) && this.classOf(given.expression) ? this.instantiate(given, name) : ts.isCallExpression(given) ? this.instanceCall(given, name) : this.bindingOf(given) ?? this.knownRecord(given);
  }

  /** `(n) => ITEMS[n]` called for a row known when the script is built: that row's fields, each its value. */
  private knownRecord(given: TS.Expression): Binding | undefined {
    const h = this.evaluate(given);
    return h && isRow(h.value) && Object.getPrototypeOf(h.value) === Object.prototype ? { kind: "record", fields: new Map(Object.entries(h.value as Record<string, unknown>).map(([k, value]) => [k, { kind: "value", value }])) } : undefined;
  }

  /**
   * The member of a class that `obj.name` reaches: through an instance (by the class it is, so an overridden method is
   * the one found), through `super` (from what the enclosing class extends on), or — a static one — through the class's
   * name. `quiet`: a name that is no such member is simply not one (a field, read as any field is).
   */
  private memberAt(e: TS.PropertyAccessExpression, pick: (m: TS.ClassElement, name: string) => boolean, quiet = false): { member: TS.ClassElement; self?: Binding; name: string; before?: Stmt[]; /** Through a reference that may be one of several classes giving it bodies of their own (B9): each body, and the classes that run it. */ virtual?: Map<TS.ClassElement, TS.ClassDeclaration[]> } | null | undefined {
    const { ts } = this;
    const name = e.name.text;
    const obj = this.unwrap(e.expression);
    if (obj.kind === ts.SyntaxKind.SuperKeyword) {
      const cls = this.enclosingClass(e);
      const self = this.scope.lookup(THIS);
      if (!cls || !self) { this.c.error(e, "super is for a method of a class that extends another."); return null; }
      const member = this.memberOf(cls, (m) => !this.isStatic(m) && pick(m, name), 1);
      if (!member) { if (quiet) return undefined; this.c.error(e, `What ${this.className(cls)} extends has no ${name}().`); return null; }
      return { member, self, name: `${this.className(member.parent as TS.ClassDeclaration)}.${name}` };
    }
    const named = this.classOf(obj);
    if (named) {
      const member = this.memberOf(named, (m) => this.isStatic(m) && pick(m, name));
      if (!member) { if (quiet) return undefined; this.c.error(e, `${this.className(named)} has no static ${name}().`); return null; }
      return { member, name: `${this.className(named)}.${name}` };
    }
    // `v.add(w).scale(2)`: what the call before gives is what this one is called on.
    const before: Stmt[] = [];
    // Through a reference (B9): the row, worked out once.
    const byRef = this.refClasses(this.c.checker.getTypeAtLocation(e.expression));
    // (Only asked whether it is one, and no class it may be has such a member: a field, whose object is worked out where it is read or stored — `cs[i++].hp`.)
    if (byRef && quiet && obj.kind !== ts.SyntaxKind.ThisKeyword && !this.memberGroups(byRef, (m) => pick(m, name)).size) return undefined;
    // (Only asked, `cs[i++].hit(1).hp`: what the call needs done ahead of it goes too when the name is a field.)
    const made = (o: TS.CallExpression): Binding | undefined => {
      if (!quiet) return this.instanceCall(o, "(made)", before) ?? undefined;
      let b: Binding | null | undefined;
      const ahead = this.collect(() => { b = this.instanceCall(o, "(made)", before); });
      before.unshift(...ahead);
      return b ?? undefined;
    };
    const self = byRef ? this.objectOf(e.expression) : ts.isCallExpression(obj) ? made(obj) : this.bindingOf(obj);
    if (self?.kind === "record" && self.ref && self.ref.classes.length > 1) {
      // Which class the row is is the game's: each class's own member, or one for all when they share it.
      const groups = this.memberGroups(self.ref.classes, (m) => pick(m, name));
      if (!groups.size) { if (quiet || self.fields.has(name)) return undefined; this.c.error(e, `No class this may be has a method ${name}().`); return null; }
      const [[member, group]] = groups;
      const owner = (m: TS.ClassElement) => this.className(m.parent as TS.ClassDeclaration);
      if (groups.size === 1) return { member, self: this.narrowed(self, group), name: `${owner(member)}.${name}` };
      return { member, self, name: `${[...groups.keys()].map(owner).join("|")}.${name}`, virtual: groups };
    }
    if (self?.kind !== "record" || !self.cls) return undefined;
    const member = this.memberOf(self.cls, (m) => !this.isStatic(m) && pick(m, name));
    if (!member) { if (quiet || self.fields.has(name)) return undefined; this.c.error(e, `${this.className(self.cls)} has no method ${name}().`); return null; }
    // `cs[p].hit(next())`, `cs[i++].hit(1)`: which instance it is, once, and before the arguments change what says so —
    // ahead of the statement where the call is the first thing it does, else inside the call (`while (cs[n].hit(roll())) n++`).
    const inRows = (x: TS.Expression): boolean => ts.isElementAccessExpression(x) || (ts.isPropertyAccessExpression(x) && inRows(this.unwrap(x.expression)));
    const given = ts.isCallExpression(e.parent) && e.parent.expression === e ? e.parent.arguments : [];
    if (!self.ref && inRows(obj) && (this.does(obj) || given.some((a) => this.does(a)))) {
      let at: Binding = self;
      const settle = () => { at = this.atOnePlace(self, e); };
      if (this.leads(e)) settle(); else before.push(...this.collect(settle));
      return { member, self: at, name: `${this.className(self.cls)}.${name}`, ...(before.length ? { before } : {}) };
    }
    return { member, self, name: `${this.className(self.cls)}.${name}`, ...(before.length ? { before } : {}) };
  }

  /* ── References (TrigScript 4, B9) ── */

  /** Whether a class is kept by reference in this walk: its instances rows of the object table, a reference a row. */
  private isRefClass(cls: TS.ClassDeclaration | undefined): boolean {
    return !!cls && this.refs.has(cls);
  }

  /** The classes a program can make: declared in its body, or at the top of one of the script's files. Not an error's class, nor an abstract one. */
  private knownClasses(): TS.ClassDeclaration[] {
    const { ts } = this;
    return (this.c.classes ?? []).filter((c) => ((isScriptClass(ts, c) && this.classBodies.has(c)) || this.c.body.plan.game.has(c) || this.body.plan.game.has(c))
      && !ts.getModifiers(c)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) && !this.extendsBuiltin(c));
  }

  private readonly instanceCache = new Map<TS.Type, TS.ClassDeclaration[] | null>();

  /**
   * The classes whose instances a type may be: a class and the classes that fit it, an interface's or an abstract
   * class's, every member of a union — null and undefined left out. Null when the type is anything but instances of
   * classes (a record written out, an array, a function, a unit, one of the library's).
   */
  private instanceClasses(type: TS.Type): TS.ClassDeclaration[] | null {
    if (this.instanceCache.has(type)) return this.instanceCache.get(type)!;
    const { ts } = this;
    const { checker } = this.c;
    let out: Set<TS.ClassDeclaration> | null = new Set();
    const bare = this.membersOf(type).filter((t) => (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) === 0);
    if (!bare.length) out = null;
    for (const t of bare) {
      if (!out) break;
      if (!(t.flags & ts.TypeFlags.Object) || t.getCallSignatures().length || checker.isArrayType(t) || checker.isTupleType(t) || t.getProperty("__unit") || t.getProperty("__task") || t.getProperty("__game") || t.getProperty("__kind")) { out = null; break; }
      const decl = t.getSymbol()?.valueDeclaration ?? t.getSymbol()?.declarations?.[0];
      const ofClass = !!decl && ts.isClassDeclaration(decl);
      const ofInterface = !!decl && ts.isInterfaceDeclaration(decl) && !decl.getSourceFile().isDeclarationFile;
      if (!ofClass && !ofInterface) { out = null; break; }
      const fits = this.knownClasses().filter((c) => c === decl || checker.isTypeAssignableTo(this.instanceType(c), t));
      if (!fits.length) { out = null; break; }
      for (const c of fits) out.add(c);
    }
    const result = out ? [...out] : null;
    this.instanceCache.set(type, result);
    return result;
  }

  /** The classes a reference of this type may be a row of, when every class it may be is kept by reference; null otherwise. */
  private refClasses(type: TS.Type): TS.ClassDeclaration[] | null {
    if (!this.refs.size) return null;
    const classes = this.instanceClasses(type);
    return classes && classes.every((c) => this.refs.has(c)) ? classes : null;
  }

  /**
   * What a type of instances needs to be kept by reference, when it does: one that may be none (`Node | null`), or one
   * more than one class fits (a base class, an interface, a union). Null when it is one class, always there.
   */
  private refWanted(type: TS.Type): TS.ClassDeclaration[] | null {
    const { ts } = this;
    const classes = this.instanceClasses(type);
    if (!classes) return null;
    const nullable = this.membersOf(type).some((t) => (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0);
    return nullable || classes.length > 1 || classes[0] !== this.classOfType(this.c.checker.getNonNullableType(type)) ? classes : null;
  }

  /**
   * The program needs these classes kept by reference — and every class that fits one of them, since a variable of
   * the one may hold the other. True when any was not yet: the program is walked again with them (what this walk
   * says about them is not kept).
   */
  private needRef(classes: Iterable<TS.ClassDeclaration>): boolean {
    let more = false;
    const add = (c: TS.ClassDeclaration) => {
      if (this.refs.has(c) || this.refsFound.has(c)) return;
      this.refsFound.add(c);
      more = true;
      for (const other of this.instanceClasses(this.instanceType(c)) ?? []) add(other);
    };
    for (const c of classes) add(c);
    return more;
  }

  /** The object table, made with the first class kept by reference: rows of the closures' pool, a column for each field. */
  private objectTable(at: At): NonNullable<Structured["objectsTable"]> {
    if (!this.objectsTable) {
      this.poolNow(at);
      this.objectsTable = { table: { kind: "records", name: "(objects)", fields: new Map(), shape: new Map() }, tags: new Map(), merged: new Set(), columns: new Set() };
    }
    return this.objectsTable;
  }

  /**
   * A class kept by reference, made ready: its number, and its fields' columns in the object table. A field shares the
   * column of another class's field of the same name and kind, so a field of an interface is one column whatever class
   * the row is. False, with a diagnostic, when two classes give one name different kinds.
   */
  private refClass(cls: TS.ClassDeclaration, node: TS.Node): boolean {
    const o = this.objectTable(this.at(node));
    if (o.merged.has(cls)) return true;
    o.merged.add(cls);
    if (!o.tags.has(cls)) o.tags.set(cls, OBJECT_TAG + o.tags.size + 1);
    const why: string[] = [];
    const shape = this.withTypeArgs(this.onlyTypeArgs(cls), () => this.shapeOf(this.instanceType(cls), why)) ?? (why[0] === "it has no fields" ? new Map() as RowShape : null);
    if (!shape) { this.c.error(node, `${this.className(cls)} is kept by reference, and cannot be: ${why[0] ?? "its fields could not be read"}. An instance kept by reference holds numbers, booleans, texts, units, references, arrays of those, and records or instances of the same.`); return false; }
    const table = o.table;
    const into = table.shape!;
    const pool = this.pool!;
    const describeField = (f: RowField): string => JSON.stringify(f, (k, v) => (k === "cls" ? (v as TS.ClassDeclaration).name?.text : v));
    for (const [name, f] of shape) {
      const had = into.get(name);
      if (had) {
        if (describeField(had) === describeField(f)) continue;
        const other = [...o.merged].find((c) => c !== cls && this.shapeOf(this.instanceType(c))?.has(name));
        this.c.error(node, `${this.className(cls)} and ${other ? this.className(other) : "another class"} are both kept by reference and both have a field ${name}, of two kinds: a field of that name is one column of the object table, so give the two one kind, or give one of them another name.`);
        return false;
      }
      into.set(name, f);
      for (const { key, kind, width } of this.columnsOf(new Map([[name, f]]))) {
        const a = this.newArray(`(objects) ${key.replace(/ /g, ".")}`, kind, CLOSURE_CAP, pool.make.at, width);
        table.fields.set(key, a);
        o.columns.add(a.id);
      }
    }
    // What a row of this class given back lets go of: its texts, its arrays' blocks, and every other cell emptied.
    const texts = this.ownedTexts(table, shape);
    const lists = this.ownedLists(table, shape);
    const skip = new Set([...texts.flatMap((t) => [t.addr.id, t.block.id, t.chars.id]), ...lists.flatMap((l) => [l.ptr.id, l.len.id, l.room.id, l.k.id])]);
    // A field every constructor gives a first value (declared with one, or a constructor's parameter) is written over
    // when the row is made again: it needs letting go of, when it holds a reference, but no emptying.
    const given = new Set<string>();
    for (const c of this.chainOf(cls)) for (const m of c.members) {
      if (this.ts.isPropertyDeclaration(m) && !this.isStatic(m) && m.initializer) { const k = this.memberKey(m.name); if (k) given.add(k); }
      if (this.ts.isConstructorDeclaration(m)) for (const p of m.parameters) if (this.ts.getModifiers(p)?.length && this.ts.isIdentifier(p.name)) given.add(p.name.text);
    }
    const written = new Set(this.columnsOf(new Map([...shape].filter(([k, f]) => given.has(k) && (f.kind === "number" || f.kind === "boolean")))).map(({ key }) => table.fields.get(key)!.id));
    pool.objects.set(o.tags.get(cls)!, {
      columns: this.columnsOf(shape).map(({ key }) => table.fields.get(key)!).filter((a) => !skip.has(a.id)),
      overwritten: written,
      texts: texts.map((t) => ({ addr: t.addr, block: t.block, chars: t.chars })),
      lists: lists.map((l) => ({ ptr: l.ptr, len: l.len, room: l.room, k: l.k, of: l.of, refs: l.of === "number" && this.listHoldsRefs(cls, l.name.split(".").pop() ?? "") })),
    });
    return true;
  }

  /** Whether a field of a class kept by reference is an array of references (what a row given back lets go of, cell by cell). */
  private listHoldsRefs(cls: TS.ClassDeclaration, name: string): boolean {
    const prop = this.instanceType(cls).getProperty(name);
    if (!prop) return false;
    const t = this.c.checker.getTypeOfSymbol(prop);
    const el = this.c.checker.isArrayType(t) ? this.c.checker.getIndexTypeOfType(t, this.ts.IndexKind.Number) : undefined;
    return !!el && !!this.refClasses(el);
  }

  /** What a generic class's type parameters are, when every `new` of the script gives them the same. */
  private onlyTypeArgs(cls: TS.ClassDeclaration): TypeArgs | undefined {
    if (!cls.typeParameters?.length) return undefined;
    const all = this.fieldWrites().news.filter((n) => this.classOf(n.expression) === cls).map((n) => this.classTypeArgs(cls, n));
    const say = (a: TypeArgs | undefined) => a && [...a.values()].map((t) => this.c.checker.typeToString(this.c.checker.getBaseTypeOfLiteralType(t))).join();
    return all.length && all.every((a) => say(a) === say(all[0])) ? all[0] : undefined;
  }

  /** A reference as the row it is: the object table's cells at `place`, and the classes it may be an instance of. */
  private refRow(place: NumExpr, classes: readonly TS.ClassDeclaration[], node: TS.Node): Instance | undefined {
    for (const c of classes) if (!this.refClass(c, node)) return undefined;
    const row = this.rowOf(this.objectsTable!.table, place) as Instance;
    if (classes.length === 1) row.cls = classes[0];
    row.ref = { place, classes };
    return row;
  }

  /** The same row, as one of fewer classes: what a call made in one case of the question of its class has for `this`. */
  private narrowed(self: Instance, classes: readonly TS.ClassDeclaration[]): Instance {
    return { ...self, cls: classes[0], ref: { place: self.ref!.place, classes } };
  }

  /**
   * What an expression is as an object: the record or the instance its name is bound to, or — of a type kept by
   * reference — the row the reference is, worked out once (into a temporary, so that what the row is does not move under
   * a call made on it).
   */
  private objectOf(expr: TS.Expression): Binding | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (e.kind === ts.SyntaxKind.ThisKeyword) return this.scope.lookup(THIS);
    // The type as written (`x as Node | null`), not what the checker narrowed the bare name to.
    const classes = this.refClasses(this.c.checker.getTypeAtLocation(expr));
    if (!classes) return ts.isCallExpression(e) ? undefined : this.bindingOf(e);
    if (ts.isCallExpression(e) && this.madeHere.has(e)) return this.madeHere.get(e) ?? undefined;
    const place = this.num(e);
    const row = place ? this.refRow(this.temp(place, e, place.kind !== "const" && !(place.kind === "var" && this.isTemp(place.id))), classes, e) : undefined;
    const typeArgs = classes.length === 1 && this.typeArgsOf(classes[0], this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(expr)));
    if (row && typeArgs) row.typeArgs = typeArgs;
    if (ts.isCallExpression(e)) this.madeHere.set(e, row ?? null);
    return row;
  }

  private readonly temps = new Set<string>();
  private isTemp(id: string): boolean { return this.temps.has(id); }

  /** `new Bullet(x, y)` of a class kept by reference: a row of the pool, the class's number in it, the constructor run on the row. The value is the row. */
  private newObject(e: TS.NewExpression, cls: TS.ClassDeclaration): NumExpr | null {
    if (!this.refClass(cls, e)) return null;
    const o = this.objectsTable!;
    const at = this.at(e);
    const row = this.newVar(`(new ${this.className(cls)})`, "number", at, { temp: true });
    this.emit({ kind: "declare", decl: row, init: { kind: "call", call: this.makeCall(num(o.tags.get(cls)!), num(0), at) }, at, label: this.label(e) }, e);
    const self = this.refRow(varRef(row), [cls], e)!;
    this.onRow.set(self, { of: o.table, index: varRef(row), shape: o.table.shape! });
    const typeArgs = this.classTypeArgs(cls, e);
    if (typeArgs) self.typeArgs = typeArgs;
    // Made only when the pool had a row to give: one test for the whole constructor, not one a field.
    this.freshRows.add(row.id);
    let made = false;
    const body = this.collect(() => { made = this.withTypeArgs(typeArgs, () => this.construct(cls, e.arguments ?? [], self, e, `(${this.className(cls)})`)); });
    this.emit({ kind: "if", cond: { kind: "compare", op: "!=", left: varRef(row), right: num(0), at, label: this.label(e) }, then: body, at, label: this.label(e) }, e);
    return made ? varRef(row) : null;
  }

  /** The rows of objects being made: a field written at one needs no test that it is there (the constructor runs under one). */
  private readonly freshRows = new Set<string>();
  /** The stores of a field's first value into a row only just made: nothing was there to let go of. */
  private readonly freshStores = new WeakSet<object>();

  /** The number of each class among `classes` that `test` holds of, for a question of a row's class. */
  private tagsOf(classes: readonly TS.ClassDeclaration[]): number[] {
    const o = this.objectsTable!;
    return classes.map((c) => { if (!o.tags.has(c)) o.tags.set(c, OBJECT_TAG + o.tags.size + 1); return o.tags.get(c)!; });
  }

  /** Whether the row at `place` is an instance of one of `classes`: its number, in the pool's function column, one of theirs (none is none of them). */
  private rowIs(place: NumExpr, classes: readonly TS.ClassDeclaration[], node: TS.Node): BoolExpr {
    if (!classes.length) return FALSE;
    this.objectTable(this.at(node));
    const at = this.at(node), label = this.label(node);
    const tag: NumExpr = { kind: "element", array: this.pool!.fnOf.id, index: place, at };
    const items = this.tagsOf(classes).map((t): BoolExpr => ({ kind: "compare", op: "==", left: tag, right: num(t), at, label }));
    return items.length === 1 ? items[0] : { kind: "or", items };
  }

  /**
   * A method, a getter or a setter called on a reference whose class could be any of several that give it bodies of their
   * own: one call, which asks the row's class and runs, for each, that class's member with `this` that class. A row of
   * no class among them (none) runs nothing, and gives 0.
   */
  private virtualCall(e: TS.Expression, name: string, self: Instance, groups: Map<TS.ClassElement, TS.ClassDeclaration[]>, call: (self: Instance, member: TS.ClassElement) => Call | null | undefined, nothing = false): Call | null {
    const at = this.at(e), label = this.label(e);
    const type = this.optionalBase(e) ? this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(e)) : this.c.checker.getTypeAtLocation(e);
    const kind: Kind | "text" | "void" = nothing ? "void" : this.kindOf(type) ?? (this.isTextType(type) ? "text" : "void");
    const out: Call = { name, at, label, params: [], body: [] };
    if (kind !== "void") out.result = { decl: this.newVar(`(${name} result)`, kind, at, { temp: true, ...(kind === "number" ? this.widthOf(type) : {}) }), kind };
    const cases: { value: number | null; body: Stmt[] }[] = [];
    if (this.copyArgsAt === this.inlineDepth && e === this.startedCall && this.ts.isCallExpression(e)) {
      // Started as a task: which instance, and what it is handed, are settled at the start, once for every class's body.
      this.copyArgsAt = -1;
      const row = this.handOver(self, "this", undefined, e, out.params, this.handing);
      if (!row) return null;
      self = row as Instance;
      const taken = e.arguments.map((arg) => this.takenArg(arg, out.params));
      if (taken.includes(null)) return null;
      this.takenArgs.set(e, taken as (Binding | undefined)[]);
    }
    for (const [member, group] of groups) {
      let made: Call | null | undefined;
      const body = this.collect(() => { made = call(this.narrowed(self, group), member); });
      if (!made) return null;
      const result = made;
      if (kind === "void") body.push({ kind: "call", call: result, at, label });
      else body.push({ kind: "return", value: kind === "text" ? { kind: "textCall", call: result } : { kind: "call", call: result }, at, label });
      body.push({ kind: "break", at, label });
      const tags = this.tagsOf(group);
      tags.forEach((t, i) => cases.push({ value: t, body: i === tags.length - 1 ? body : [] }));
    }
    out.body = [{ kind: "switch", value: { kind: "element", array: this.pool!.fnOf.id, index: self.ref!.place, at }, cases, at, label }];
    return this.mark(out, e);
  }

  /** An argument handed to a task, worked out at the start into a parameter of the task's; undefined for one the script knows, or a function; null with a diagnostic. */
  private takenArg(arg: TS.Expression, params: Call["params"]): Binding | null | undefined {
    const h = this.evaluate(arg);
    if (h && !isGameValue(h.value)) return undefined;
    const type = this.c.checker.getTypeAtLocation(arg);
    if (this.isFunctionType(type)) {
      const given = this.fnValueOf(arg), fn = given && this.ownFunction(given, arg, params);
      return !given ? undefined : fn ? { kind: "fn", fn } : null;
    }
    const name = arg.getText(this.body.sf).slice(0, LABEL_LENGTH), label = this.label(arg);
    const kind = this.isTextType(type) ? "text" : this.kindOf(type);
    if (!kind) {
      const b = this.listOf(arg);
      if (b?.kind === "maybe") return this.asParams(b, name, arg, params);
      if (b) return this.handOver(b, name, arg, arg, params, this.handing);
      this.notConstant(arg, "An argument");
      return null;
    }
    const init = kind === "text" ? this.text(arg) : kind === "number" ? this.num(arg) : kind === "unit" ? this.unitExpr(arg) : this.boolValue(arg);
    if (!init) return null;
    const v = this.newVar(name, kind, this.sourceOf(arg), kind === "number" ? this.widthOf(type) : {});
    params.push({ decl: v, init, label });
    return { kind: "var", v };
  }

  /** The classes among a reference's that give a member, grouped by the member each finds (its own, or what it extends). */
  private memberGroups(classes: readonly TS.ClassDeclaration[], pick: (m: TS.ClassElement) => boolean): Map<TS.ClassElement, TS.ClassDeclaration[]> {
    const groups = new Map<TS.ClassElement, TS.ClassDeclaration[]>();
    for (const c of classes) {
      const m = this.memberOf(c, (x) => !this.isStatic(x) && pick(x));
      if (m) groups.set(m, [...(groups.get(m) ?? []), c]);
    }
    return groups;
  }

  /* ── Records and instances as values (TrigScript 4, B9) ── */

  private readonly valueClasses = new Map<TS.ClassDeclaration, boolean>();

  /**
   * Whether a class's fields are only ever written by its constructors — `Vec`, whose methods give new ones. Given whole,
   * a copy of such an instance shows what a JavaScript reference to it would: nothing ever changes it in place.
   */
  private isValueClass(cls: TS.ClassDeclaration): boolean {
    let known = this.valueClasses.get(cls);
    if (known === undefined) this.valueClasses.set(cls, known = !this.typeChanges(this.instanceType(cls), cls));
    return known;
  }

  /** Every place the script writes a field, every `new` and every record written out, in any of its files. */
  private written: { fields: { on: TS.Type; plain?: boolean; key: string; value?: TS.Expression; /** Of `this`, by its own constructor. */ first: boolean }[]; news: TS.NewExpression[]; supers: TS.CallExpression[]; literals: TS.ObjectLiteralExpression[] } | null = null;

  private fieldWrites() {
    if (this.written) return this.written;
    const { ts } = this;
    const { checker } = this.c;
    const found = this.written = { fields: [], news: [], supers: [], literals: [] } as NonNullable<Structured["written"]>;
    const target = (e: TS.Expression, value?: TS.Expression): void => {
      const u = this.unwrap(e);
      // `[p.x, p.y] = …`, `({ a: p.x } = …)`, `[p.x = 1] = …`.
      if (ts.isArrayLiteralExpression(u)) { u.elements.forEach((x) => target(x)); return; }
      if (ts.isObjectLiteralExpression(u)) { for (const p of u.properties) if (ts.isPropertyAssignment(p)) target(p.initializer); else if (ts.isSpreadAssignment(p)) target(p.expression); return; }
      if (ts.isSpreadElement(u)) { target(u.expression); return; }
      if (ts.isBinaryExpression(u)) { target(u.left); return; }
      if (!ts.isPropertyAccessExpression(u) && !ts.isElementAccessExpression(u)) return;
      const on = checker.getTypeAtLocation(u.expression);
      // (`cost[s] = 3` of a record: any of its fields; of an array, none.)
      if (ts.isElementAccessExpression(u) && checker.getIndexTypeOfType(on, ts.IndexKind.Number)) return;
      const key = ts.isPropertyAccessExpression(u) ? u.name.text : ts.isStringLiteralLike(u.argumentExpression) ? u.argumentExpression.text : "*";
      found.fields.push({ on, ...(this.isPlainRecord(u.expression) ? { plain: true } : {}), key, ...(value ? { value } : {}), first: u.expression.kind === ts.SyntaxKind.ThisKeyword && this.inConstructor(u) });
    };
    const walk = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target(n.left, n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? n.right : undefined);
      else if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) target(n.operand);
      else if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) target(n.initializer);
      else if (ts.isNewExpression(n)) found.news.push(n);
      else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.SuperKeyword) found.supers.push(n);
      else if (ts.isObjectLiteralExpression(n)) found.literals.push(n);
      ts.forEachChild(n, walk);
    };
    for (const sf of new Set([this.c.body.sf, this.body.sf, ...(this.c.files ?? []), ...(this.c.classes ?? []).map((c) => c.getSourceFile())])) walk(sf);
    return found;
  }

  /** Whether an expression is a record written out where its name is declared, and nothing else ever: no instance of a class. */
  private isPlainRecord(x: TS.Expression): boolean {
    const { ts } = this;
    const id = this.unwrap(x), d = ts.isIdentifier(id) ? declarationOf(ts, this.c.checker, id) : undefined;
    if (!d || !ts.isVariableDeclaration(d) || !d.initializer || !ts.isIdentifier(d.name)) return false;
    if (!ts.isObjectLiteralExpression(this.unwrap(d.initializer))) return false;
    return !!(d.parent.flags & ts.NodeFlags.Const) || !this.assigns(d.getSourceFile(), d);
  }

  /** Whether a write of `this.x` is the constructor's own, before anything else can have the instance. */
  private inConstructor(node: TS.Node): boolean {
    const { ts } = this;
    const f = this.functionAround(node);
    return !!f && ts.isConstructorDeclaration(f) && ts.isClassDeclaration(f.parent) && !this.givesThisAway(f.parent);
  }

  private readonly givingAway = new Map<TS.ClassDeclaration, boolean>();

  /** Whether making an instance of a class lets something else have it: its constructor, or a field's first value, hands `this` on, keeps it in a function, or starts one of its own async methods. */
  private givesThisAway(cls: TS.ClassDeclaration): boolean {
    const known = this.givingAway.get(cls);
    if (known !== undefined) return known;
    const { ts } = this;
    const line = this.extending(cls), kin = [...line, ...(this.c.classes ?? []).filter((c) => this.extending(c).includes(cls))];
    const seen = new Set<TS.Node>();
    const look = (n: TS.Node, kept: boolean): boolean => {
      if (n.kind === ts.SyntaxKind.ThisKeyword) {
        const p = n.parent;
        if (kept || !((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n)) return true;
        const name = ts.isPropertyAccessExpression(p) ? p.name.text : undefined;
        const called = ts.isCallExpression(p.parent) && p.parent.expression === p;
        // A method of its own (any that a class extending it may give it), a getter, a setter: what that does.
        return kin.some((c) => c.members.some((m) => {
          if (!(ts.isMethodDeclaration(m) || ts.isAccessor(m)) || this.isStatic(m) || (name !== undefined && this.memberKey(m.name) !== name) || seen.has(m) || !m.body) return false;
          if (ts.isMethodDeclaration(m) && (!called || m.asteriskToken || ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.AsyncKeyword))) return true;
          seen.add(m);
          return look(m.body, false);
        }));
      }
      if (ts.isClassLike(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) return false;
      const inside = kept || ts.isArrowFunction(n);
      return ts.forEachChild(n, (x) => look(x, inside) || undefined) ?? false;
    };
    const given = line.some((c) => c.members.some((m) => (ts.isConstructorDeclaration(m) && !!m.body && look(m.body, false)) || (ts.isPropertyDeclaration(m) && !this.isStatic(m) && !!m.initializer && look(m.initializer, false))));
    this.givingAway.set(cls, given);
    return given;
  }

  /** A class and what it extends, itself first, in whichever file: what `chainOf` is of a class the program uses. */
  private extending(cls: TS.ClassDeclaration): TS.ClassDeclaration[] {
    const { ts } = this;
    const chain: TS.ClassDeclaration[] = [];
    for (let c: TS.Node | undefined = cls; c && ts.isClassDeclaration(c) && !chain.includes(c);) {
      chain.push(c);
      const base: TS.Expression | undefined = c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
      const id: TS.Node | undefined = base && (ts.isPropertyAccessExpression(base) ? base.name : base);
      c = id && ts.isIdentifier(id) ? declarationOf(ts, this.c.checker, id) : undefined;
    }
    return chain;
  }

  /**
   * Whether something written through a value of the type `on` may be a record with these fields, or an instance of `cls`:
   * what other names it goes by is not followed. A class with a private member is only itself and what extends it; any
   * other type is whatever has its properties, as TypeScript has it.
   */
  private mayBe(on: TS.Type, has: (name: string) => boolean, cls: TS.ClassDeclaration | undefined): boolean {
    const { ts } = this;
    const { checker } = this.c;
    const t = checker.getBaseConstraintOfType(on) ?? on;
    if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return true;
    if (t.isUnion()) return t.types.some((x) => !(x.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) && this.mayBe(x, has, cls));
    const of = t.getSymbol()?.valueDeclaration;
    if (cls && of && ts.isClassDeclaration(of) && (this.extending(of).includes(cls) || this.extending(cls).includes(of))) return true;
    return checker.getPropertiesOfType(t).every((p) => {
      if (p.flags & ts.SymbolFlags.Optional) return true;
      const d = p.valueDeclaration;
      if (d && (ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected) || ts.isPrivateIdentifier((d as TS.PropertyDeclaration).name ?? d))) return false;
      return has(p.name);
    });
  }

  /** Whether something in the script writes a field of a record or an instance once it is made — not what its fields hold. */
  private fieldsChange(b: Instance): boolean {
    const type = b.cls && this.instanceType(b.cls);
    const has = (name: string) => b.fields.has(name) || !!type?.getProperty(name);
    return this.fieldWrites().fields.some((w) => !w.first && (w.key === "*" || b.fields.has(w.key)) && this.mayBe(w.on, has, b.cls));
  }

  /** The same of anything of a type: of an instance of `cls`, or of a record. `deep`: nor what its fields hold (an array's cells and a table's are taken to change). */
  private typeChanges(type: TS.Type, cls?: TS.ClassDeclaration, deep = false, depth = 0): boolean {
    const { ts } = this;
    const { checker } = this.c;
    if (depth > 4) return true;
    const fields = checker.getPropertiesOfType(type).filter((p) => !(p.valueDeclaration && (ts.isMethodDeclaration(p.valueDeclaration) || ts.isAccessor(p.valueDeclaration))));
    const keys = new Set(fields.map((p) => this.fieldKey(p)));
    if (this.fieldWrites().fields.some((w) => !w.first && !(cls && w.plain) && (w.key === "*" || keys.has(w.key)) && this.mayBe(w.on, (name) => !!type.getProperty(name), cls))) return true;
    return deep && fields.some((p) => {
      const t = this.resolveType(checker.getNonNullableType(checker.getTypeOfSymbol(p)));
      if (this.kindOf(t) || this.isTextType(t)) return !!this.refClasses(t);
      return !(t.flags & ts.TypeFlags.Object) || !(this.classOfType(t) || this.plainRecordType(t)) || this.typeChanges(t, this.classOfType(t), true, depth + 1);
    });
  }

  /** A field's name as it is written: `hp`, `#hp`. */
  private fieldKey(p: TS.Symbol): string {
    const d = p.valueDeclaration;
    return d && (this.ts.isPropertyDeclaration(d) || this.ts.isParameter(d)) ? this.memberKey(d.name as TS.PropertyName) ?? p.name : p.name;
  }

  /**
   * Everything the script puts into a field of a class: its first value, what is assigned to it, and — of a constructor's
   * parameter — the argument of each `new` (of `only`, that one's). Null when one of them is not written out.
   */
  private givenTo(cls: TS.ClassDeclaration, key: string, only?: TS.NewExpression): TS.Expression[] | null {
    const { ts } = this;
    const out: TS.Expression[] = [], seen = new Set<TS.Node>();
    const type = this.instanceType(cls), { fields, news, supers } = this.fieldWrites();
    const constructorOf = (c: TS.ClassDeclaration) => this.extending(c).flatMap((x) => x.members.filter((m) => ts.isConstructorDeclaration(m) && !!m.body))[0];
    const line = this.extending(cls);
    const parameter = (d: TS.ParameterDeclaration): boolean => {
      if (seen.has(d)) return true;
      seen.add(d);
      const i = (d.parent as TS.ConstructorDeclaration).parameters.indexOf(d);
      if (d.dotDotDotToken || !ts.isIdentifier(d.name) || this.assigns(d.parent, d)) return false;
      const calls: (TS.NewExpression | TS.CallExpression)[] = supers.filter((c) => {
        const of = this.functionAround(c)?.parent;
        const base = of && ts.isClassDeclaration(of) ? this.extending(of)[1] : undefined;
        return !!base && constructorOf(base) === d.parent && (!only || line.includes(of as TS.ClassDeclaration));
      });
      for (const n of only ? [only] : news) {
        const id = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression, of = ts.isIdentifier(id) ? declarationOf(ts, this.c.checker, id) : undefined;
        if (!of || !ts.isClassDeclaration(of)) { if (!of) return false; continue; }
        if (constructorOf(of) === d.parent) calls.push(n);
      }
      return calls.every((c) => {
        const args = c.arguments ?? [];
        if (args.slice(0, i + 1).some((a) => ts.isSpreadElement(a))) return false;
        const given = args[i] ?? d.initializer;
        return !given || add(given);
      });
    };
    const add = (e: TS.Expression): boolean => {
      const u = this.unwrap(e);
      const d = ts.isIdentifier(u) ? declarationOf(ts, this.c.checker, u) : undefined;
      if (d && ts.isParameter(d) && ts.isConstructorDeclaration(d.parent)) return parameter(d);
      out.push(u);
      return true;
    };
    for (const c of line) for (const m of c.members) {
      if (ts.isPropertyDeclaration(m) && !this.isStatic(m) && this.memberKey(m.name) === key && m.initializer && !add(m.initializer)) return null;
      if (ts.isConstructorDeclaration(m)) for (const p of m.parameters) if (ts.getModifiers(p)?.length && ts.isIdentifier(p.name) && p.name.text === key && !parameter(p)) return null;
    }
    for (const w of fields) if ((w.key === key || w.key === "*") && this.mayBe(w.on, (name) => !!type.getProperty(name), cls) && !(w.value && add(w.value))) return null;
    return out;
  }

  private readonly sharedFields = new Map<TS.ClassDeclaration, Map<string, boolean>>();

  /** Whether a field of a class may hold a record or an instance that something else holds too: it is given one that is not made there. */
  private sharedField(cls: TS.ClassDeclaration, key: string): boolean {
    const { ts } = this;
    let known = this.sharedFields.get(cls);
    if (!known) this.sharedFields.set(cls, known = new Map());
    let shared = known.get(key);
    if (shared === undefined) {
      const given = this.givenTo(cls, key);
      shared = !given || given.some((e) => !ts.isObjectLiteralExpression(e) && !ts.isNewExpression(e) && e.kind !== ts.SyntaxKind.NullKeyword);
      known.set(key, shared);
    }
    return shared;
  }

  /** The same of a field of a plain record: some record written out, or some assignment, gives a field of that name one made elsewhere. */
  private sharedInRecords(key: string): boolean {
    const { ts } = this;
    const elsewhere = (e: TS.Expression) => { const u = this.unwrap(e); return !ts.isNewExpression(u) && !ts.isObjectLiteralExpression(u); };
    const { literals, fields } = this.fieldWrites();
    return fields.some((w) => w.key === key && (!w.value || elsewhere(w.value))) || literals.some((l) => l.properties.some((p) => (ts.isPropertyAssignment(p) ? this.memberKey(p.name) === key && elsewhere(p.initializer) : ts.isShorthandPropertyAssignment(p) ? p.name.text === key : ts.isSpreadAssignment(p) && !!this.c.checker.getTypeAtLocation(p.expression).getProperty(key))));
  }

  /** What a class kept by reference would lose: a field that holds a plain record made elsewhere, whose fields change — a row has a copy of it. */
  private sharedRecord(cls: TS.ClassDeclaration, depth = 0): string | undefined {
    if (depth > 4) return undefined;
    for (const p of this.c.checker.getPropertiesOfType(this.instanceType(cls))) {
      const t = this.c.checker.getTypeOfSymbol(p), inner = this.classOfType(t);
      if (inner && !this.kindOf(t)) { const lost = this.sharedRecord(inner, depth + 1); if (lost) return lost; }
      else if (this.plainRecordType(t) && this.sharedField(cls, this.fieldKey(p)) && this.typeChanges(t, undefined, true)) return `its ${this.fieldKey(p)} is a record made elsewhere, whose fields change, and it would have a copy: make that record an instance of a class, which is shared`;
    }
    return undefined;
  }

  /** Whether a field of what a declaration holds is written anywhere: `p.x = 1`, `p.hp--`. */
  private fieldsWritten(decl: TS.Node): boolean {
    const { ts } = this;
    let found = false;
    const target = (e: TS.Expression) => {
      let u = this.unwrap(e);
      while (ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u)) {
        const inner = this.unwrap(u.expression);
        if (ts.isIdentifier(inner) && declarationOf(ts, this.c.checker, inner) === decl) { found = true; return; }
        u = inner;
      }
    };
    const walk = (n: TS.Node) => {
      if (found) return;
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target(n.left);
      if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) target(n.operand);
      ts.forEachChild(n, walk);
    };
    walk(this.body.plan.root);
    return found;
  }

  /** A copy of a record or an instance, every field a variable of its own under `name`, its class kept. */
  private recordCopy(src: Instance, name: string, node: TS.Node): Instance {
    const copy = this.fieldCopy(src, name, node) as Instance;
    return { ...copy, ...(src.cls ? { cls: src.cls } : {}), ...(src.typeArgs ? { typeArgs: src.typeArgs } : {}) };
  }

  /**
   * A record or an instance of the type, every field 0, false, no unit or the empty text: what `const r = c ? a : b`
   * declares before one or the other is copied in. Null when a field is anything else (an array).
   */
  private zeroRecord(name: string, type: TS.Type, node: TS.Node, cls?: TS.ClassDeclaration): Instance | null {
    const why: string[] = [];
    const shape = this.shapeOf(type, why);
    if (!shape) { this.c.error(node, `${name} is given one record or another, and so is made first with every field empty: ${why[0] ?? "its fields could not be read"}.`); return null; }
    const build = (shape: RowShape, prefix: string): Map<string, Binding> | null => {
      const fields = new Map<string, Binding>();
      for (const [key, f] of shape) {
        const full = `${prefix}.${key}`;
        if (f.kind === "record") { const inner = build(f.shape, full); if (!inner) return null; fields.set(key, { kind: "record", fields: inner, ...(f.cls ? { cls: f.cls } : {}) }); continue; }
        if (f.kind === "maybe") {
          const value = this.newVar(full, f.of, this.sourceOf(node), f.width), there = this.newVar(`${full} (there)`, "boolean", this.sourceOf(node));
          this.emit({ kind: "declare", decl: value, init: f.of === "number" ? num(0) : FALSE, at: this.at(node), label: this.label(node) }, node);
          this.emit({ kind: "declare", decl: there, init: FALSE, at: this.at(node), label: this.label(node) }, node);
          fields.set(key, { kind: "maybe", value: { kind: "var", v: value }, there: { kind: "var", v: there } });
          continue;
        }
        if (f.kind !== "number" && f.kind !== "boolean" && f.kind !== "unit" && f.kind !== "text") { this.c.error(node, `${name} is given one record or another, and ${full.slice(name.length + 1)} is an array: give the record its fields one by one.`); return null; }
        const v = this.newVar(full, f.kind, this.sourceOf(node), f.kind === "number" ? f.width : f.kind === "text" ? { text: "made" } : {});
        this.emit({ kind: "declare", decl: v, init: f.kind === "number" ? num(0) : f.kind === "boolean" ? FALSE : f.kind === "unit" ? NO_UNIT : { kind: "text", text: "" }, at: this.at(node), label: this.label(node) }, node);
        fields.set(key, { kind: "var", v });
      }
      return fields;
    };
    const fields = build(shape, name);
    return fields ? { kind: "record", fields, ...(cls ? { cls } : {}) } : null;
  }

  /**
   * `p = …` of a record, or of an instance of a class whose instances are values: a copy of what it is given — a record
   * written there, an instance made there, what a call gives, another record's fields — stored into its fields; for
   * `c ? a : b`, one or the other.
   */
  private assignWhole(target: Instance, given: TS.Expression, node: TS.Node) {
    const { ts } = this;
    const e = this.unwrap(given);
    if (ts.isConditionalExpression(e)) {
      const known = this.knownCondition(e.condition);
      if (known !== undefined) { this.assignWhole(target, known ? e.whenTrue : e.whenFalse, node); return; }
      const cond = this.bool(e.condition);
      const then = this.collect(() => this.assignWhole(target, e.whenTrue, node));
      const otherwise = this.collect(() => this.assignWhole(target, e.whenFalse, node));
      this.emit({ kind: "if", cond, then, else: otherwise, at: this.at(e), label: this.label(e) }, e);
      return;
    }
    const src = this.wholeValue(e);
    if (src) this.storeInto(target, src, node);
  }

  /** The shapes that are a union of records' (B9): a row of one kind leaves the others' fields empty. */
  private readonly unionShapes = new WeakSet<RowShape>();

  /** What a field of a union of records that a row's kind has not got is given: nothing of its kind. */
  private emptyField(f: RowField): FieldSource {
    switch (f.kind) {
      case "number": return { value: 0 };
      case "boolean": return { value: false };
      case "text": return { value: "" };
      case "unit": return { value: null };
      case "list": case "squad": return { value: [] };
      case "maybe": return { value: undefined };
      case "record": return { value: Object.fromEntries([...f.shape].map(([k, inner]) => [k, (this.emptyField(inner) as { value: unknown }).value])) };
    }
  }

  /** A record or an instance as a value of its own, fields that nothing else will change: what is copied into another. */
  private wholeValue(e: TS.Expression): Instance | null {
    const { ts } = this;
    if (ts.isObjectLiteralExpression(e)) return this.declareRecord("(value)", e, this.c.checker.getTypeAtLocation(e), e) as Instance | null;
    if (ts.isNewExpression(e) && this.classOf(e.expression) && !this.isRefClass(this.classOf(e.expression))) return this.instantiate(e, "(value)");
    const made = ts.isCallExpression(e) ? this.instanceCall(e, "(value)") : this.bindingOf(e);
    // What a call gives may be its own `this`, or what it was handed — the very fields being given a value: copied first.
    if (made?.kind === "record") return this.recordCopy(made, "(value)", e);
    if (made !== null) this.c.error(e, "A record is given a record: one written out ({ x: 1, y: 2 }), one made (new Vec(…)), what a call gives, or another record.");
    return null;
  }

  /** Every field of `target` given the value of the same field of `src`. False, with a diagnostic, for a field that cannot be. */
  private storeInto(target: Binding, src: Binding, node: TS.Node): boolean {
    const at = this.at(node), label = this.label(node);
    switch (target.kind) {
      case "record": {
        if (src.kind !== "record") { this.c.error(node, "A record is given a record."); return false; }
        for (const [key, t] of target.fields) {
          const s = src.fields.get(key);
          if (!s) { this.c.error(node, `What is given has no ${key}.`); return false; }
          if (!this.storeInto(t, s, node)) return false;
        }
        return true;
      }
      case "var": {
        if (target.v.kind === "text") {
          const value = src.kind === "var" && src.v.kind === "text" ? { kind: "textVar", id: src.v.id } as TextExpr : src.kind === "textAt" || src.kind === "textOf" ? this.textAtCells(src, node) : src.kind === "value" && typeof src.value === "string" ? this.literalText(src.value, node) : null;
          if (!value) { this.c.error(node, "A text field is given a text."); return false; }
          this.emit({ kind: "assignText", target: target.v.id, value, at, label }, node);
          return true;
        }
        const value = this.valueOf(src, target.v.kind as Kind, node);
        if (!value) return false;
        this.emit(target.v.kind === "unit" ? { kind: "assignUnit", target: target.v.id, value: value as UnitExpr, at, label } : target.v.kind === "boolean" ? { kind: "assignBool", target: target.v.id, value: value as BoolExpr, at, label } : { kind: "assign", target: target.v.id, value: value as NumExpr, at, label }, node);
        return true;
      }
      case "cell": {
        const value = this.valueOf(src, target.a.kind, node);
        if (!value) return false;
        this.emit({ kind: "store", array: target.a.id, index: target.index, value: value as NumExpr | BoolExpr, at, label }, node);
        return true;
      }
      case "unitAt": {
        const value = this.valueOf(src, "unit", node);
        if (value) this.storeUnitAt(target, value as UnitExpr, node);
        return !!value;
      }
      case "textAt": {
        const value = src.kind === "var" && src.v.kind === "text" ? { kind: "textVar", id: src.v.id } as TextExpr : src.kind === "textAt" || src.kind === "textOf" ? this.textAtCells(src, node) : src.kind === "value" && typeof src.value === "string" ? this.literalText(src.value, node) : null;
        if (!value) { this.c.error(node, "A text field is given a text."); return false; }
        this.storeTextAt(target, value, node);
        return true;
      }
      case "maybe": {
        if (src.kind === "maybe") return this.storeInto(target.value, src.value, node) && this.storeInto(target.there, src.there, node);
        return this.storeInto(target.value, src, node) && this.storeInto(target.there, { kind: "value", value: true }, node);
      }
      default:
        this.c.error(node, "A record that holds an array is not given whole: give it its fields one by one.");
        return false;
    }
  }

  /* ── A number or nothing (TrigScript 4, B9) ── */

  /** `number | undefined`, `boolean | null`: what it holds when it holds something; null for any other type. */
  private maybeKind(type: TS.Type): "number" | "boolean" | null {
    const { ts } = this;
    const members = this.membersOf(type);
    // `number | void` is what a race of a sleep and a value gives, which is said otherwise: not this.
    if (members.some((t) => (t.flags & ts.TypeFlags.Void) !== 0)) return null;
    const nothing = members.filter((t) => (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0);
    const bare = members.filter((t) => !nothing.includes(t));
    if (!nothing.length || !bare.length) return null;
    if (bare.every((t) => (t.flags & ts.TypeFlags.BooleanLike) !== 0)) return "boolean";
    const isNumber = (t: TS.Type): boolean => (this.resolveType(t).flags & ts.TypeFlags.NumberLike) !== 0 || (t.isIntersection() && t.types.some(isNumber));
    return bare.every(isNumber) ? "number" : null;
  }

  /** A variable of `number | undefined`: the value, and beside it whether there is one. */
  private declareMaybe(name: string, kind: "number" | "boolean", type: TS.Type, init: TS.Expression | undefined, at: TS.Node): Extract<Binding, { kind: "maybe" }> | null {
    const where = this.sourceOf(at);
    const value = this.newVar(name, kind, where, kind === "number" ? this.widthOf(this.c.checker.getNonNullableType(type)) : {});
    const there = this.newVar(`${name} (there)`, "boolean", where);
    const given = init ? this.maybeValue(init, kind) : { value: kind === "number" ? num(0) : FALSE, there: FALSE };
    if (!given) return null;
    this.emit({ kind: "declare", decl: value, init: given.value, at: this.at(at), label: this.label(at) }, at);
    this.emit({ kind: "declare", decl: there, init: given.there, at: this.at(at), label: this.label(at) }, at);
    return { kind: "maybe", value: { kind: "var", v: value }, there: { kind: "var", v: there } };
  }

  /** What a name or a field that may hold nothing is bound to. */
  private maybeOf(x: TS.Expression): Extract<Binding, { kind: "maybe" }> | undefined {
    const e = this.unwrap(x);
    const b = this.ts.isIdentifier(e) || this.ts.isPropertyAccessExpression(e) || this.ts.isElementAccessExpression(e) ? this.bindingOf(e) : undefined;
    return b?.kind === "maybe" ? b : undefined;
  }

  /** A text that may be missing (`ITEMS[i].note`), where it is there: a test before it, a `!`, or the checker's word. */
  private maybeText(b: Extract<Binding, { kind: "maybe" }>, e: TS.Expression): TextExpr | null {
    const text = e.getText(this.body.sf);
    const may = this.membersOf(this.c.checker.getTypeAtLocation(e)).some((t) => t.flags & (this.ts.TypeFlags.Null | this.ts.TypeFlags.Undefined));
    if (may && !this.ts.isNonNullExpression(e.parent)) { this.c.error(e, `${text} may be undefined here: test it first (if (x !== undefined) …), or say what it is then — ${text} ?? "".`); return null; }
    return this.valueText(b.value, e);
  }

  /** What a text's binding holds; one that is nothing in every row, the empty text. */
  private valueText(b: Binding, e: TS.Node): TextExpr | null {
    if (b.kind === "textOf" || b.kind === "textAt") return this.textAtCells(b, e);
    if (b.kind === "var" && b.v.kind === "text") return { kind: "textVar", id: b.v.id };
    return b.kind === "value" ? this.literalText(typeof b.value === "string" ? b.value : "", e) : null;
  }

  /** Whether a binding holds something, as a condition. */
  private thereOf(b: Extract<Binding, { kind: "maybe" }>, at: TS.Node): BoolExpr {
    return this.valueOf(b.there, "boolean", at) as BoolExpr;
  }

  /**
   * A binding whose two cells are both read: a place that does something (`rows[i++].v`) is worked out by the reading that
   * comes first, whether there is one — or the value, `valueFirst` — and the other reads at that place.
   */
  private bothOf(b: Extract<Binding, { kind: "maybe" }>, at: TS.Node, valueFirst = false): Extract<Binding, { kind: "maybe" }> {
    if ((b.value.kind !== "cell" && b.value.kind !== "textOf") || b.there.kind !== "cell" || !isOnce(b.value.index)) return b;
    const [first, again] = this.twice(b.value.index, at);
    return { kind: "maybe", value: { ...b.value, index: valueFirst ? first : again }, there: { ...b.there, index: valueFirst ? again : first } };
  }

  /**
   * What an expression of `number | undefined` is, as a value and whether there is one: nothing (`undefined`), a number,
   * another such variable, `xs.find(…)`, `m.get(k)`, `c ? a : b`. Null, with a diagnostic, for anything else. The value is
   * to be worked out first: what the two share (a place, a key) is worked out there.
   */
  private maybeValue(expr: TS.Expression, kind: "number" | "boolean"): { value: NumExpr | BoolExpr; there: BoolExpr } | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    const at = this.at(e), label = this.label(e);
    const none = { value: kind === "number" ? num(0) : FALSE, there: FALSE };
    const h = this.evaluate(e);
    if (h && (h.value === undefined || h.value === null)) return none;
    const b = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) ? this.bindingOf(e) : undefined;
    if (b?.kind === "maybe") { const both = this.bothOf(b, e, true); return { value: this.valueOf(both.value, kind, e) as NumExpr | BoolExpr, there: this.thereIn(e, both, e) }; }
    if (ts.isConditionalExpression(e)) {
      const known = this.knownCondition(e.condition);
      if (known !== undefined) return this.maybeValue(known ? e.whenTrue : e.whenFalse, kind);
      const cond = this.bool(e.condition);
      const a = this.maybeValue(e.whenTrue, kind), c = this.maybeValue(e.whenFalse, kind);
      if (!a || !c) return null;
      const t = this.newVar("(condition)", "boolean", at, { temp: true });
      this.emit({ kind: "declare", decl: t, init: cond, at, label }, e);
      return { value: { kind: "ternary", cond: boolRef(t), whenTrue: a.value, whenFalse: c.value, at, label } as NumExpr, there: { kind: "ternary", cond: boolRef(t), whenTrue: a.there, whenFalse: c.there, at, label } };
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const method = e.expression.name.text;
      // `xs.find(…)`: where it is found, then the cell there.
      if (method === "find" || method === "findLast") {
        const over = this.overOf(e.expression.expression);
        if (over) {
          const found = this.newVar("(found)", "boolean", at, { temp: true });
          this.emit({ kind: "declare", decl: found, init: FALSE, at, label }, e);
          const value = this.searchCall(e, over, method, kind, undefined, found) as NumExpr | BoolExpr | null;
          if (!value) return null;
          const t = this.newVar("(found value)", kind, at, { temp: true });
          this.emit({ kind: "declare", decl: t, init: value, at, label }, e);
          return { value: kind === "number" ? varRef(t) : boolRef(t), there: boolRef(found) };
        }
      }
      // `m.get(k)` of a Map: whether it has the key, and what it holds there.
      if (method === "get" && e.arguments.length === 1) {
        const table = this.bindingOf(e.expression.expression);
        if (table?.kind === "hash" && table.values?.kind === kind) {
          // (The key looked up once: the call that gives the value leaves the entry it found.)
          const value = this.hashMethod(e, table, "get", kind) as Extract<NumExpr, { kind: "call" }> | null;
          const found = value?.call.body[0];
          return value && found?.kind === "declare" ? { value, there: this.mark<BoolExpr>({ kind: "compare", op: ">=", left: varRef(found.decl), right: num(0), at, label }, e) } : null;
        }
        if (table?.kind === "keyed" && table.values?.kind === kind) {
          const key = this.keyIndex(table, e.arguments[0]);
          if (!key || !table.present) return null;
          const both = this.bothOf({ kind: "maybe", value: { kind: "cell", a: table.values, index: key }, there: { kind: "cell", a: table.present, index: key } }, e, true);
          return { value: this.valueOf(both.value, kind, e) as NumExpr | BoolExpr, there: this.thereOf(both, e) };
        }
      }
    }
    const value = kind === "number" ? this.num(e) : this.boolValue(e);
    const truth = this.foundBase(e);
    return value ? { value, there: truth ? boolRef(truth) : TRUE } : null;
  }

  /** `best = x`, `best = undefined`, `best += 1` of a number or nothing (B9): both cells, worked out before either is written. */
  private assignMaybe(e: TS.BinaryExpression, b: Extract<Binding, { kind: "maybe" }>, op: TS.SyntaxKind) {
    const { ts } = this;
    const at = this.at(e), label = this.label(e);
    const kind: "number" | "boolean" = b.value.kind === "var" ? (b.value.v.kind as "number" | "boolean") : b.value.kind === "cell" ? b.value.a.kind : "number";
    if (b.value.kind === "cell" && b.there.kind === "cell" && (isOnce(b.value.index) || this.does(e.right))) {
      // (The place both go to: once, and before the value is.)
      const index = this.temp(b.value.index, e, true);
      b = { kind: "maybe", value: { ...b.value, index }, there: { ...b.there, index } };
    }
    const put = (into: Binding, value: NumExpr | BoolExpr) => {
      if (into.kind === "var") this.emit(into.v.kind === "boolean" ? { kind: "assignBool", target: into.v.id, value: value as BoolExpr, at, label } : { kind: "assign", target: into.v.id, value: value as NumExpr, at, label }, e);
      else if (into.kind === "cell") this.emit({ kind: "store", array: into.a.id, index: into.index, value, at, label }, e);
    };
    if (op !== ts.SyntaxKind.EqualsToken) {
      const arith = compoundOp(ts, op);
      const now = this.valueOf(b.value, "number", e) as NumExpr | null;
      const rhs = arith && now ? this.num(e.right) : null;
      if (!arith || !now || !rhs) { if (!arith) this.c.error(e, "Only = += -= *= /= %= &= |= ^= <<= >>= >>>= assign a number."); return; }
      put(b.value, this.mark<NumExpr>({ kind: "binary", op: arith, left: now, right: rhs, at, label }, e));
      return;
    }
    const given = this.maybeValue(e.right, kind);
    if (!given) return;
    let { value } = given;
    if (isOnce(value)) {
      const held = this.newVar("(value)", kind, at, { temp: true, ...(kind === "number" ? this.widthOf(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(e.right))) : {}) });
      this.emit({ kind: "declare", decl: held, init: value, at, label }, e);
      value = kind === "number" ? varRef(held) : boolRef(held);
    }
    const there = this.newVar("(there)", "boolean", at, { temp: true });
    this.emit({ kind: "declare", decl: there, init: given.there, at, label }, e);
    put(b.value, value);
    put(b.there, boolRef(there));
  }

  /* ── Functions ── */

  /** A call of a `game()` function: inlined from its own body, wherever that file is. */
  /* ── Functions as values (TrigScript 4, B3) ── */

  /**
   * The function an expression is, when that is known when the script is built: an arrow or a function written there, a
   * function declared in the body, a const holding one, a parameter handed one. Undefined for anything else — a function
   * kept in a variable is a number of the program (`fnHeld`).
   */
  /** Whether an expression names a namespace of the script's: `Geo`, `Geo.Deep`. */
  private isNamespace(e: TS.Expression): boolean {
    const { ts } = this;
    const id = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) ? e.name : undefined;
    if (!id) return false;
    const decl = declarationOf(ts, this.c.checker, id);
    return !!decl && this.ts.isModuleDeclaration(decl);
  }

  private fnValueOf(expr: TS.Expression): FnValue | undefined {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
      return { decl: e, parameters: e.parameters, body: e.body, closure: this.scope, target: this.body, ...(e.name ? { name: e.name.text } : {}) };
    }
    if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return undefined;
    const b = this.bindingOf(e);
    if (b) return b.kind === "fn" ? b.fn : undefined;
    // `Shapes.area(…)`: a function of a namespace at the top of a file.
    const named = ts.isIdentifier(e) ? e : this.isNamespace(this.unwrap(e.expression)) ? e.name : undefined;
    if (!named || !ts.isIdentifier(named)) return undefined;
    const decl = declarationOf(ts, this.c.checker, named);
    if (!decl) return undefined;
    const known = this.fnValues.get(decl);
    // (One written in a function or a loop's body sees the copy of it being walked, which the last one was not.)
    if (known && !(ts.isFunctionDeclaration(decl) && this.declaredIn.has(decl) && this.declaredIn.get(decl) !== known.closure)) return known;
    const closure = this.body === this.c.body ? this.topScope : null;
    let fn: FnValue | undefined;
    if (ts.isFunctionDeclaration(decl) && decl.body && this.body.plan.game.has(decl) && !decl.asteriskToken) {
      fn = { decl, parameters: decl.parameters, body: decl.body, closure: this.declaredIn.get(decl) ?? closure, target: this.body, name: decl.name?.text ?? "function" };
    } else if (isScriptFunction(ts, decl) && !this.body.plan.game.has(decl)) {
      // A function at the top of a file (TrigScript 4): walked in its own file, seeing nothing of the program's.
      const target = this.c.functionBody?.(decl);
      if (target) fn = { decl, parameters: decl.parameters, body: decl.body!, closure: null, target, name: decl.name!.text };
    } else if (scriptArrow(ts, decl) && !this.body.plan.consts.has(decl as TS.VariableDeclaration)) {
      const arrow = scriptArrow(ts, decl)!;
      const target = this.c.functionBody?.(arrow);
      if (target) fn = { decl: arrow, parameters: arrow.parameters, body: arrow.body, closure: null, target, name: ((decl as TS.VariableDeclaration).name as TS.Identifier).text };
    } else if (ts.isVariableDeclaration(decl) && this.body.plan.consts.has(decl) && decl.initializer && ts.isIdentifier(decl.name)) {
      // `const sq = (x: number) => x * x`, which uses nothing of the program: a value of the script, and a function the program may call.
      const written = this.unwrap(decl.initializer);
      if (ts.isArrowFunction(written) || ts.isFunctionExpression(written)) fn = { decl: written, parameters: written.parameters, body: written.body, closure, target: this.body, name: decl.name.text };
    }
    if (fn) this.fnValues.set(decl, fn);
    return fn;
  }

  /**
   * A name for a function kept as a value: its own, or what holds it where it is written. Read from the file the
   * function is written in, which need not be the body's: a handler written in main.ts reaches a library's body.
   */
  private functionName(fn: FnValue): string {
    const { ts } = this;
    const sf = fn.decl.getSourceFile();
    if (fn.name) return fn.name;
    const p = fn.decl.parent;
    if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && ts.isIdentifier(p.name)) return p.name.text;
    if (p && ts.isBinaryExpression(p) && p.right === fn.decl) return p.left.getText(sf);
    // `return (x) => x + k`: the function its maker returns.
    for (let up: TS.Node | undefined = p; up; up = up.parent) {
      if (ts.isReturnStatement(up) || (ts.isArrowFunction(up) && up.body === fn.decl)) continue;
      if ((ts.isFunctionDeclaration(up) || ts.isMethodDeclaration(up)) && up.name) return `the function ${up.name.getText(sf)} returns`;
      if (ts.isArrowFunction(up) && ts.isVariableDeclaration(up.parent) && ts.isIdentifier(up.parent.name)) return `the function ${up.parent.name.text} returns`;
      if (!ts.isParenthesizedExpression(up) && !ts.isBlock(up) && !ts.isReturnStatement(up)) break;
    }
    if (p && ts.isCallExpression(p) && p.arguments.includes(fn.decl as TS.Expression)) return `the function handed to ${p.expression.getText(sf)}`;
    return "the function";
  }

  /** Where functions' numbers start: out of the way of the pool's rows, when there may be a pool (environments, objects by reference), which a call through a number tells them from. */
  private fnBase(): number { return this.boxed.size || this.refs.size ? FN_BASE : 0; }

  /** What a value of this type is to a function kept as a value: a number, a boolean, a unit, a text. */
  private valueKind(type: TS.Type): ValueKind | null {
    return this.kindOf(type) ?? (this.isTextType(type) ? "text" : null);
  }

  /**
   * A function as a value of the program: a number, one for each function, and the function made one that is called —
   * walked once, its parameters variables, what it sees where it was written. A variable it may keep is the program's
   * own (one cell, for good) or a value of the script; a variable of the function or the loop it was written in would be
   * gone, or another, by the time it is called, and is refused with a word on what to write instead.
   */
  private functionId(fn: FnValue, node: TS.Node): NumExpr | null {
    const { ts } = this;
    let t = this.targets.get(fn);
    if (!t) {
      const name = this.functionName(fn);
      const signature = this.c.checker.getSignatureFromDeclaration(fn.decl);
      if (!signature) { this.c.error(node, `${name}: its parameters could not be read.`); return null; }
      if (fn.decl.asteriskToken) { this.c.error(node, `${name} is a generator: a program walks one with for…of, and cannot keep it as a value.`); return null; }
      if (ts.getModifiers(fn.decl)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) { this.c.error(node, `${name} is async, and an async function cannot be kept as a value yet: call it where it is written, or start() it.`); return null; }
      const params: ValueKind[] = [];
      for (const p of fn.parameters) {
        const k = this.valueKind(this.c.checker.getTypeAtLocation(p.name));
        if (p.dotDotDotToken || !ts.isIdentifier(p.name) || !k) {
          this.c.error(p, `${name} is kept as a value, so it is called through its number, and its parameters are numbers, booleans, texts, units or other functions — ${p.name.getText(p.getSourceFile())} is not one of those.`);
          return null;
        }
        params.push(k);
      }
      const returned = this.c.checker.getReturnTypeOfSignature(signature);
      const result: ValueKind | "void" = (returned.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0 ? "void" : this.valueKind(returned) ?? "void";
      if (result === "void" && (returned.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never)) === 0) {
        // (Said at the function itself: where it is kept may be a library's line, far from the code to change.)
        this.c.error(fn.decl, `${name} is kept as a value, so it is called through its number, and it returns a number, a boolean, a text, a unit, another function or nothing — not ${this.c.checker.typeToString(returned)}.`);
        return null;
      }
      const target = fn.target as Body;
      const at = this.sourceOfIn(target, (fn.decl as { name?: TS.Node }).name ?? fn.decl);
      const fd: FuncDecl = { id: `${name}#${this.nextId++}`, name, params: [], body: [], at };
      t = { id: this.targets.size + 1, fd, params, result, name };
      // Made inside a run of a block that keeps variables in an environment: handed that environment (closures over locals).
      const envScope = this.boxed.size ? this.nearestEnv(fn.closure) : null;
      if (envScope) { t.envScope = envScope; t.env = this.newVar("(environment)", "number", at); }
      // Set before the body is walked: a function that keeps itself (`state = tick`) is the same number.
      this.targets.set(fn, t);
      // Inside an attempt to make a function one that is called, now: what the body cannot keep is that attempt's failure.
      if (this.attempts > 0) this.walkTarget({ fn, t, node, returned });
      else this.pendingTargets.push({ fn, t, node, returned, ...(this.typeArgs.length ? { typeArgs: [...this.typeArgs] } : {}) });
    }
    const value = this.mark<NumExpr>({ kind: "const", value: this.fnBase() + t.id, fn: t.fd.id }, node);
    if (!t.envScope) return value;
    // Reached from where the function was written — the same run of its block, wherever it is handed on to (a function
    // known when built never outlives it) — not from here, which may be a game function that sees nothing of the program.
    const env = this.envRefAt(t.envScope, fn.closure ?? this.scope) ?? this.envRefAt(t.envScope, this.scope);
    if (!env) { this.envUnreachable = true; return value; }
    return this.mark<NumExpr>({ kind: "call", call: this.makeCall(value, env, this.at(node)) }, node);
  }

  /**
   * The bodies of the functions given numbers, each walked once the program's body is — `let state = idle` before
   * `function idle() { state = busy; }` has to see `state` — with what it names from outside it watched.
   */
  private walkTargets() {
    for (let next = this.pendingTargets.shift(); next; next = this.pendingTargets.shift()) {
      // Walked later, with what the type parameters stood for where it was made (a handler written in a generic method).
      const saved = this.typeArgs;
      this.typeArgs = next.typeArgs ?? [];
      try { this.walkTarget(next); } finally { this.typeArgs = saved; }
    }
  }

  private walkTarget(next: { fn: FnValue; t: FnTarget; node: TS.Node; returned: TS.Type }) {
    {
      const { fn, t, node, returned } = next;
      const { fd, params, result, name } = t;
      const target = fn.target as Body;
      const at = fd.at;
      const scope = new Scope(fn.closure);
      fn.parameters.forEach((p, i) => {
        const type = this.c.checker.getTypeAtLocation(p.name);
        const v = this.newVar((p.name as TS.Identifier).text, params[i], this.sourceOfIn(target, p.name), params[i] === "number" ? this.widthOf(type) : params[i] === "text" ? { text: "made" } : {});
        fd.params.push(v);
        scope.bind(p, { kind: "var", v });
      });
      if (result !== "void") fd.result = { decl: this.newVar(`(${name} result)`, result, at, { temp: true, ...(result === "number" ? this.widthOf(returned) : {}) }), kind: result };
      // The environment it was made in, handed last: what it reaches the variables it keeps through.
      if (t.env) fd.params.push(t.env);
      if (this.boxed.size) this.envBoundaries.set(scope, t.env && t.envScope ? { expr: varRef(t.env), env: t.envScope } : { expr: num(0), env: null });
      const top = this.targetTop;
      this.targetTop = scope;
      // What the body names from outside it, watched while it is walked.
      const inside = scope.serial;
      const refused = new Set<TS.Node>();
      const watching = Scope.watch;
      Scope.watch = (b, found, decl) => {
        if (found.serial >= inside || refused.has(decl) || this.keepable(b, found)) return;
        refused.add(decl);
        // A variable of a number, a boolean, a unit or a text: kept in an environment, the next walk.
        if (b.kind === "var" && !b.v.shared && !b.v.temp && (this.ts.isVariableDeclaration(decl) || this.ts.isParameter(decl) || this.ts.isBindingElement(decl))) { this.boxesFound.add(decl); return; }
        const what = (decl as { name?: TS.Node }).name?.getText((decl.getSourceFile?.() ?? this.body.sf)) ?? "a variable";
        const message = `${name} is kept as a value, and uses ${what}, a variable of the function or the block it was written in: by the time ${name} is called, ${what} may be gone or hold another call's value. A function kept as a value may use the program's own variables and what the script knows when it is built — hand ${what} over as an argument, or keep it in a variable of the program.`;
        // (Through a function that is called: right when what it names is made once, known when the walk is done.)
        if (this.through) this.reached.push({ ids: this.keptIn(b).ids, node, message });
        else this.c.error(node, message);
      };
      const depth = this.inlineDepth;
      const copyArgsAt = this.copyArgsAt;
      this.inlineDepth = 0;
      this.copyArgsAt = -1;
      try {
        fd.body = this.walkFunction(fn.body, result, target, scope);
      } finally {
        Scope.watch = watching;
        this.inlineDepth = depth;
        this.copyArgsAt = copyArgsAt;
        this.targetTop = top;
      }
      if (mentions(fd.body, "sleep") || mentions(fd.body, "parallel") || mentions(fd.body, "start")) this.c.error(node, `${name} is kept as a value, and it waits or starts a task: a function called through its number runs to its end in the frame it is called. Call it where it is written instead.`);
      if (mentions(fd.body, "edge")) this.c.error(node, `${name} is kept as a value, and rose() / once() remember what they saw at the place they are written: test them where the function is written, and hand it what they found.`);
      this.mark(fd, fn.decl);
      this.functions.push(fd);
    }
  }

  /** Whether a function handed to a task can be kept as a value there: not async, nor a generator, taking and giving what a number can stand for. */
  private keepableInTask(fn: FnValue): boolean {
    const { ts } = this;
    if (fn.decl.asteriskToken || ts.getModifiers(fn.decl)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return false;
    const signature = this.c.checker.getSignatureFromDeclaration(fn.decl);
    if (!signature) return false;
    if (fn.parameters.some((p) => p.dotDotDotToken || !ts.isIdentifier(p.name) || !this.valueKind(this.c.checker.getTypeAtLocation(p.name)))) return false;
    const returned = this.c.checker.getReturnTypeOfSignature(signature);
    if (returned.getProperty("then")) return false;
    return (returned.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0 || !!this.valueKind(returned);
  }

  /** Whether a function kept as a value may name a binding found outside its body: the program's own, or a value of the script. */
  private keepable(b: Binding, found: Scope): boolean {
    if (b.kind === "value" || b.kind === "fn") return true;
    if (this.boxedCells.has(b)) return true;
    if (found === this.topScope) return true;
    // `this` of an instance the program made at its top, or an array of the program's handed over as itself: the same cells.
    for (const own of this.topScope.own()) if (own === b) return true;
    return false;
  }

  /* ── Closures over locals (TrigScript 4) ── */

  private poolMaker(): PoolMaker {
    return {
      newVar: (name, kind, at, extra) => this.newVar(name, kind, at, extra),
      newArray: (name, kind, length, at, extra) => this.newArray(name, kind, length, at, extra),
      fnId: (name) => `${name}#${this.nextId++}`,
    };
  }

  private poolNow(at: At): ClosurePool {
    if (!this.pool) {
      this.pool = makePool(this.poolMaker(), at);
      this.functions.push(this.pool.make, this.pool.drop, this.pool.sweep);
    }
    return this.pool;
  }

  /** `make(fn, parent)`: a new row of the pool — a closure of `fn` made in `parent`, or (fn 0) an environment around `parent`. */
  private makeCall(fn: NumExpr, parent: NumExpr, at: At): Call {
    const pool = this.poolNow(at);
    const label = "(closures)";
    return { name: pool.make.name, fn: pool.make.id, at, label, params: [{ decl: pool.make.params[0], init: fn, label }, { decl: pool.make.params[1], init: parent, label }], result: { decl: this.newVar("(made)", "number", at, { temp: true }), kind: "number" }, body: [] };
  }

  /**
   * A variable bound where a kept function uses it: its cell in the environment of this run of the scope instead, the
   * value it was declared with copied there — now, or where its function's body starts (a parameter).
   */
  private boxBinding(scope: Scope, decl: TS.Node, b: Binding): Binding | undefined {
    if (b.kind !== "var" || !this.boxed.has(decl) || this.boxedCells.has(b)) return undefined;
    const v = b.v;
    const at = v.at;
    const label = `${v.name} (kept by a closure)`;
    const pool = this.poolNow(at);
    let env = this.scopeEnv.get(scope);
    if (!env) {
      env = this.newVar("(environment)", "number", at);
      this.scopeEnv.set(scope, env);
      pool.envVars.add(env.id);
    }
    const index = varRef(env);
    const named = `${v.name} (kept)`;
    let cell: BoxedCell;
    let into: Stmt[];
    if (v.kind === "number" || v.kind === "boolean") {
      const a = this.newArray(named, v.kind, CLOSURE_CAP, at, { ...(v.bits ? { bits: v.bits } : {}), ...(v.unsigned ? { unsigned: true } : {}), ...(v.fixed ? { fixed: true } : {}) });
      if (v.kind === "number") pool.cells.push(a);
      const read = (i: NumExpr) => ({ kind: "element", array: a.id, index: i, at }) as NumExpr & BoolExpr;
      cell = { home: scope, at: (i) => ({ kind: "cell", a, index: i }), copy: (to, from) => [{ kind: "store", array: a.id, index: to, value: read(from), at, label }] };
      into = [{ kind: "store", array: a.id, index, value: refOf(v) as NumExpr | BoolExpr, at, label }];
    } else if (v.kind === "unit") {
      const [ptr, epd, uid] = UNIT_PARTS.map((part) => this.newArray(`${named} ${part}`, "number", CLOSURE_CAP, at));
      const parts = [[ptr, "ptr"], [epd, "epd"], [uid, "uid"]] as const;
      cell = { home: scope, at: (i) => ({ kind: "unitAt", ptr: { a: ptr, index: i }, epd: { a: epd, index: i }, uid: { a: uid, index: i } }),
        copy: (to, from) => parts.map(([a]): Stmt => ({ kind: "store", array: a.id, index: to, value: { kind: "element", array: a.id, index: from, at }, at, label })) };
      into = parts.map(([a, part]): Stmt => ({ kind: "store", array: a.id, index, value: { kind: "unitPart", unit: unitRef(v), part, at }, at, label }));
    } else {
      const [addr, block, chars] = TEXT_PARTS.map((part) => this.newArray(`${named} ${part}`, "number", CLOSURE_CAP, at));
      pool.texts.push({ addr, block, chars });
      const textAt = (i: NumExpr): TextExpr => ({ kind: "textAt", addr: addr.id, block: block.id, chars: chars.id, index: i, at });
      cell = { home: scope, at: (i) => ({ kind: "textAt", addr, block, chars, index: i }), copy: (to, from) => [{ kind: "storeText", addr: addr.id, block: block.id, chars: chars.id, index: to, value: textAt(from), at, label }] };
      into = [{ kind: "storeText", addr: addr.id, block: block.id, chars: chars.id, index, value: { kind: "textVar", id: v.id }, at, label }];
    }
    const placeholder = cell.at(index);
    this.boxedCells.set(placeholder, cell);
    const cells = this.scopeCells.get(scope) ?? [];
    cells.push(cell);
    this.scopeCells.set(scope, cells);
    const box = () => { this.makeEnv(scope, decl); for (const st of into) this.emit(st, decl); };
    if (scope === this.scope) box();
    else this.pendingBoxes.set(scope, [...(this.pendingBoxes.get(scope) ?? []), box]);
    return placeholder;
  }

  /** The copies into environments waiting for the scope being walked, or one around it, to start: outermost first. */
  private flushBoxes() {
    if (!this.pendingBoxes.size) return;
    const chain: Scope[] = [];
    for (let s: Scope | null = this.scope; s; s = s.parent) if (this.pendingBoxes.has(s)) chain.push(s);
    for (const s of chain.reverse()) {
      const boxes = this.pendingBoxes.get(s)!;
      this.pendingBoxes.delete(s);
      for (const box of boxes) box();
    }
  }

  /** The environment of this run of a scope, made where its first kept variable is: its parent the environment around it. */
  private makeEnv(scope: Scope, at: TS.Node) {
    if (this.envMade.has(scope)) return;
    this.envMade.add(scope);
    const env = this.scopeEnv.get(scope)!;
    const where = this.at(at);
    this.emit({ kind: "declare", decl: env, init: { kind: "call", call: this.makeCall(num(0), this.envParentOf(scope), where) }, at: where, label: `${this.label(at)} (environment)` }, at);
  }

  /** What an environment made at the start of a scope has around it. */
  private envParentOf(scope: Scope): NumExpr {
    const b = this.envBoundaries.get(scope);
    if (b) return b.env ? b.expr : num(0);
    const env = this.nearestEnv(scope.parent);
    return (env && this.envRefAt(env, scope.parent!)) || num(0);
  }

  /** At the end of a turn of a `for`: a new environment for the loop's own variables, a copy of this turn's, as JavaScript makes. */
  private renewEnv(scope: Scope, at: TS.Node): Stmt[] {
    const env = this.scopeEnv.get(scope)!;
    const where = this.at(at);
    const label = `${this.label(at)} (a new environment for the next turn)`;
    const next = this.newVar("(next environment)", "number", where, { temp: true });
    const out: Stmt[] = [{ kind: "declare", decl: next, init: { kind: "call", call: this.makeCall(num(0), this.envParentOf(scope), where) }, at: where, label }];
    for (const cell of this.scopeCells.get(scope) ?? []) out.push(...cell.copy(varRef(next), varRef(env)));
    out.push({ kind: "assign", target: env.id, value: varRef(next), at: where, label });
    return out;
  }

  /** The nearest scope at or above `from` that keeps variables in an environment. */
  private nearestEnv(from: Scope | null): Scope | null {
    for (let s = from; s; s = s.parent) if (this.scopeEnv.has(s)) return s;
    return null;
  }

  /**
   * The environment of `env` (a scope that has one) as reached from `from`: its variable, within the same run of the
   * function; past where the code runs elsewhere (a kept function's top), what it was handed, and from there a parent a
   * scope that has an environment. Null when it cannot be reached.
   */
  private envRefAt(env: Scope, from: Scope): NumExpr | null {
    for (let s: Scope | null = from; s; s = s.parent) {
      if (s === env) return varRef(this.scopeEnv.get(env)!);
      const b = this.envBoundaries.get(s);
      if (!b) continue;
      let expr = b.expr;
      for (let u = b.env; u; u = this.nearestEnv(u.parent)) {
        if (u === env) return expr;
        expr = { kind: "element", array: this.poolNow(this.scopeEnv.get(u)!.at).parent.id, index: expr, at: this.scopeEnv.get(u)!.at };
      }
      return null;
    }
    return null;
  }

  /** A kept variable found from somewhere else: its cell at the environment as reached from there. */
  private resolveBoxed(b: Binding, from: Scope): Binding {
    const cell = this.boxedCells.get(b);
    if (!cell) return b;
    const index = this.envRefAt(cell.home, from);
    if (!index) { this.envUnreachable = true; return b; }
    if (index.kind === "var" && index.id === this.scopeEnv.get(cell.home)!.id) return b;
    return cell.at(index);
  }

  /** A scope made inside a kept function's body whose code was written outside it (a function inlined there): it reaches environments through the kept function's. */
  private scopeCreated(scope: Scope) {
    const top = this.targetTop;
    if (!top || !scope.parent) return;
    for (let u: Scope | null = scope.parent; u; u = u.parent) if (u === top) return;
    const env = this.nearestEnv(scope.parent);
    if (!env) return;
    const expr = this.envRefAt(env, this.scope);
    if (expr) this.envBoundaries.set(scope, { expr, env });
  }

  /**
   * A call of a function of the program's: one declared in the body, one known as a value when the script is built
   * (inlined or called as any function), or one kept in a variable, an array or a field — called through its number.
   * Undefined when the callee is none of those, for the caller to try what else it may be; null when it was one and
   * could not be compiled (reported).
   */
  private userCall(e: TS.CallExpression): Call | null | undefined {
    const { ts } = this;
    // `g?.()` of a function known to be left out: nothing happens.
    if (e.questionDotToken) {
      const known = this.evaluate(e.expression);
      if (known && (known.value === undefined || known.value === null)) return { at: this.at(e), label: this.label(e), params: [], body: [] };
    }
    if (ts.isIdentifier(e.expression)) {
      const decl = this.gameDeclaration(e.expression);
      if (decl && ts.isFunctionDeclaration(decl)) {
        const own = this.scope.lookup(decl), where = own?.kind === "fn" ? own.fn.closure : this.declaredIn.get(decl);
        return this.inline(e, decl.parameters, decl.body, this.body, decl.name?.text, decl, where && where !== this.topScope ? { closure: where } : {}) ?? null;
      }
    }
    const fn = this.fnValueOf(e.expression);
    if (fn) {
      if (fn.decl.asteriskToken) return undefined;
      return this.inline(e, fn.parameters, fn.body, fn.target as Body, this.functionName(fn), fn.decl, { closure: fn.closure }) ?? null;
    }
    if (this.fnHeld(e.expression)) return this.dispatch(e) ?? null;
    return undefined;
  }

  /** Whether an expression is a function kept by the program — a variable, a cell of an array, a field, what a call gives — rather than one of the library's. */
  private fnHeld(expr: TS.Expression): boolean {
    const { ts } = this;
    const e = this.unwrap(expr);
    const type = this.c.checker.getTypeAtLocation(e);
    if (this.kindOf(type) !== "number" || !this.isFunctionType(this.c.checker.getNonNullableType(type))) return false;
    if (this.evaluate(e)) return false;
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) { const b = this.bindingOf(e); return b?.kind === "var" || b?.kind === "cell"; }
    if (ts.isElementAccessExpression(e)) return !!this.bindingOf(e.expression) || !!this.arrayOf(e.expression);
    return ts.isCallExpression(e) || ts.isConditionalExpression(e) || ts.isBinaryExpression(e);
  }

  /**
   * A call through a function's number: the arguments worked out, then the dispatcher for calls of this shape, which runs
   * the function whose number it is handed. A number known when the script is built (`makeAdder(3)(4)` inlined to a
   * constant) calls its function straight away.
   */
  private dispatch(e: TS.CallExpression): Call | undefined {
    const { ts } = this;
    const { checker } = this.c;
    const callee = checker.getNonNullableType(checker.getTypeAtLocation(e.expression));
    const signature = callee.getCallSignatures()[0];
    if (!signature) { this.c.error(e, "This is not a function."); return undefined; }
    const params: ValueKind[] = [];
    const widths: string[] = [];
    for (const p of signature.parameters) {
      const type = checker.getTypeOfSymbolAtLocation(p, e);
      const k = this.valueKind(type);
      if (!k) { this.c.error(e, `A function called through its number takes numbers, booleans, texts, units or other functions; ${p.name} is ${checker.typeToString(type)}.`); return undefined; }
      params.push(k);
      widths.push(k === "number" && this.widthOf(type).fixed ? "fixed" : k);
    }
    const returned = checker.getReturnTypeOfSignature(signature);
    if (returned.getProperty("then")) { this.c.error(e, "A function kept as a value is not async yet: await it where it is written."); return undefined; }
    const result: ValueKind | "void" = (returned.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0 ? "void" : this.valueKind(returned) ?? "void";
    const key = `${widths.join(",")}->${result}`;
    let d = this.dispatchers.get(key);
    if (!d) {
      const at = this.at(e);
      const fd: FuncDecl = { id: `(call through a value ${this.dispatchers.size + 1})#${this.nextId++}`, name: "(call through a value)", params: [], body: [], at };
      fd.params.push(this.newVar("(which function)", "number", at));
      params.forEach((k, i) => fd.params.push(this.newVar(signature.parameters[i].name, k, at, widths[i] === "fixed" ? { fixed: true } : k === "text" ? { text: "made" } : {})));
      if (result !== "void") fd.result = { decl: this.newVar("(call through a value result)", result, at, { temp: true }), kind: result };
      d = { fd, params, result, at, label: this.label(e) };
      this.dispatchers.set(key, d);
      this.functions.push(d.fd);
    }
    const which = this.num(e.expression);
    if (!which) return undefined;
    const label = this.label(e);
    const out: Call = { name: e.expression.getText(this.body.sf), fn: d.fd.id, at: this.at(e), label, params: [{ decl: d.fd.params[0], init: which, label }], body: [] };
    for (let i = 0; i < params.length; i++) {
      const arg = e.arguments[i];
      const k = params[i];
      let init: NumExpr | BoolExpr | UnitExpr | TextExpr | null;
      if (!arg) init = k === "number" ? num(0) : k === "boolean" ? FALSE : k === "unit" ? NO_UNIT : this.literalText("", e);
      else if (ts.isSpreadElement(arg)) { this.c.error(arg, "A call through a function's number takes its arguments one by one."); return undefined; }
      else init = k === "number" ? this.num(arg) : k === "boolean" ? this.boolValue(arg) : k === "unit" ? this.unitExpr(arg) : this.text(arg);
      if (!init) return undefined;
      out.params.push({ decl: d.fd.params[i + 1], init, label });
    }
    if (result !== "void") out.result = { decl: this.newVar(`(${out.name} result)`, result, out.at, { temp: true }), kind: result };
    this.mark(out, e);
    return out;
  }

  /**
   * Once the program is walked: what each dispatcher runs. A function kept as a value is among its cases when its number
   * is somewhere the program can reach (a function only an abandoned attempt made a number of is not) and its shape fits
   * the calls — the parameters the dispatcher is handed, in order, and the result the calls want.
   */
  private fillDispatchers(program: Program) {
    if (!this.dispatchers.size) return;
    const byId = new Map(this.functions.map((f) => [f.id, f]));
    const byTarget = new Map([...this.targets.values()].map((t) => [t.fd.id, t]));
    const live = new Set<FnTarget>();
    const seen = new Set<string>();
    const walk = (root: unknown): void => {
      if (Array.isArray(root)) { root.forEach(walk); return; }
      if (!root || typeof root !== "object") return;
      const o = root as Record<string, unknown>;
      if (o.kind === "const" && typeof o.fn === "string") {
        const t = byTarget.get(o.fn);
        if (t && !live.has(t)) { live.add(t); walk(t.fd.body); }
      }
      if ((o.kind === "call" || o.kind === "textCall") && o.call && typeof o.call === "object") {
        const fn = (o.call as Call).fn;
        if (fn && !seen.has(fn)) { seen.add(fn); const f = byId.get(fn); if (f) walk(f.body); }
      }
      for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
    };
    walk(program.body);
    const base = this.fnBase();
    for (const d of this.dispatchers.values()) {
      const cases: { value: number | null; body: Stmt[] }[] = [];
      const { at, label } = d;
      const which = d.fd.params[0];
      // A closure (a row of the pool): the function it runs, and the environment it was made in.
      const env = this.pool ? this.newVar("(environment)", "number", at) : null;
      for (const t of [...live].sort((a, b) => a.id - b.id)) {
        if (t.params.length > d.params.length || t.params.some((k, i) => k !== d.params[i]) || (d.result !== "void" && t.result !== d.result)) continue;
        const call: Call = { name: t.name, fn: t.fd.id, at, label, params: t.fd.params.map((p, i) => ({ decl: p, init: p === t.env && env ? varRef(env) : refOf(d.fd.params[i + 1]), label })), body: [] };
        if (d.result === "void" || t.result === "void") { cases.push({ value: base + t.id, body: [{ kind: "call", call, at, label }, { kind: "break", at, label }] }); continue; }
        call.result = { decl: this.newVar(`(${t.name} result)`, d.result, at, { temp: true }), kind: d.result };
        const value = d.result === "text" ? ({ kind: "textCall", call } as TextExpr) : ({ kind: "call", call } as NumExpr);
        cases.push({ value: base + t.id, body: [{ kind: "return", value, at, label }] });
      }
      const open: Stmt[] = this.pool && env ? [
        { kind: "declare", decl: env, init: num(0), at, label },
        { kind: "if", cond: { kind: "compare", op: "<", left: varRef(which), right: num(FN_BASE), at, label }, then: [
          { kind: "assign", target: env.id, value: { kind: "element", array: this.pool.parent.id, index: varRef(which), at }, at, label },
          { kind: "assign", target: which.id, value: { kind: "element", array: this.pool.fnOf.id, index: varRef(which), at }, at, label },
        ], at, label },
      ] : [];
      d.fd.body = cases.length ? [...open, { kind: "switch", value: varRef(which), cases, at, label }] : [];
    }
  }

  private gameCall(call: TS.CallExpression, fn: GameFunctionValue): Call | undefined {
    const target = this.c.resolve(fn);
    if (!target) { this.c.error(call, "This game function's body could not be found again."); return undefined; }
    const arrow = target.plan.arrow;
    if (!arrow) { this.c.error(call, "This game function's body could not be found again."); return undefined; }
    return this.inline(call, arrow.parameters, target.plan.expression ?? (arrow.body as TS.Block), target, target.name, arrow);
  }

  /**
   * A function at a call. Inlined — parameters bound, the body walked, `return` leaving it — the first time a function
   * is met, and every time when it has to be; from the second time on it is *called* when it can be (`callable`), the
   * first call changed to match. The result — a number, a boolean or a unit the checker says the call has — comes back
   * in a variable of the call's own that dies with the statement.
   */
  private inline(call: TS.Expression, parameters: readonly TS.ParameterDeclaration[], body: TS.Block | TS.Expression | undefined, target: Body, name: string | undefined, decl: TS.Node, as: MethodCall = {}): Call | undefined {
    // Generics: a method of an instance of a generic class, a generic function at this call — their type parameters stand
    // for what they are here, while the call is worked out (its parameters' kinds included).
    const own = this.callTypeArgs(decl, call);
    const fromSelf = as.self?.kind === "record" ? as.self.typeArgs : undefined;
    const args = own?.size && fromSelf?.size ? new Map([...fromSelf, ...own]) : own?.size ? own : fromSelf;
    return this.withTypeArgs(args, () => this.inlineWith(call, parameters, body, target, name, decl, as, args));
  }

  private inlineWith(call: TS.Expression, parameters: readonly TS.ParameterDeclaration[], body: TS.Block | TS.Expression | undefined, target: Body, name: string | undefined, decl: TS.Node, as: MethodCall, typeArgs: TypeArgs | undefined): Call | undefined {
    const { ts } = this;
    // What is handed over: a call's arguments — or, where `call` is not one (`new Squad(P1)`, a getter read, a setter's `=`), what `as` says.
    const written: readonly TS.Expression[] = as.args ?? (ts.isCallExpression(call) ? call.arguments : []);
    // `f(...xs)`: an argument a cell, when the script knows how many there are — a list it has, an array of a fixed length.
    const given: TS.Expression[] = [];
    const spread = new Map<number, Binding>();
    for (const arg of written) {
      if (!ts.isSpreadElement(arg)) { given.push(arg); continue; }
      const known = this.evaluate(arg.expression);
      const list = known ? undefined : this.listOf(arg.expression);
      const items: Binding[] | null = known ? (Array.isArray(known.value) ? (known.value as unknown[]).map((value): Binding => ({ kind: "value", value })) : null)
        : list?.kind === "array" && isFixedSize(list.a) ? Array.from({ length: list.a.length }, (_, k): Binding => ({ kind: "cell", a: list.a, index: num(k) }))
        : list?.kind === "units" && !list.ptr.dynamic ? Array.from({ length: list.ptr.length }, (_, k): Binding => ({ kind: "unitAt", ptr: { a: list.ptr, index: num(k) }, epd: { a: list.epd, index: num(k) }, uid: { a: list.uid, index: num(k) } })) : null;
      if (!items) { this.c.error(arg, "... in a call spreads a list the script has, or an array of a fixed length: how many arguments a call has is settled when the script is built. An array that grows is handed over as itself — f(xs)."); return undefined; }
      for (const item of items) { spread.set(given.length, item); given.push(arg); }
    }
    const what = name ?? "The function";
    // The call start() runs as a task: its arguments are worked out at the start, and the caller's variables may change after.
    const copies = this.copyArgsAt === this.inlineDepth && call === this.startedCall;
    if (copies) this.copyArgsAt = -1;
    const handing = this.handing;
    const taken = this.takenArgs.get(call);
    if (!body) { this.c.error(call, "The function has no body."); return undefined; }
    // A copy of a body inside a copy of a body, sixteen times over: what happens from here is decided once the arguments are known.
    const deep = this.inlineDepth >= MAX_INLINE_DEPTH;
    if ((ts.isFunctionDeclaration(decl) || ts.isArrowFunction(decl) || ts.isFunctionExpression(decl) || ts.isMethodDeclaration(decl)) && decl.asteriskToken && !as.generator) { this.c.error(call, `${what} is a generator: a program walks one with for…of — for (const w of ${name ?? "gen"}(…)) { … }.`); return undefined; }
    // `target?.hit(3)` (B9) is the call's own type or undefined: the call itself gives its own.
    const callType = ts.isCallExpression(call) && this.optionalBase(call) ? this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(call)) : this.c.checker.getTypeAtLocation(call);
    // `wave();` of one that only returns createUnit(…): the action it was, for a group of players too.
    const acts = !as.nothing && this.actsAsStatement(call, decl, body, callType);
    const kind: Kind | "text" | "void" = as.nothing || acts ? "void" : this.kindOf(callType) ?? (this.isTextType(callType) ? "text" : "void");
    const line = this.line(call);
    const out: Call = { ...(name ? { name } : {}), at: this.at(call), label: this.label(call), params: [], body: [] };
    if (kind !== "void") out.result = { decl: this.newVar(`(${name ?? "function"} result)`, kind, this.at(call), { temp: true, ...(kind === "number" ? this.widthOf(callType) : {}) }), kind };
    this.mark(out, call);
    this.callees.set(out, decl);
    // A function of the body closes over the program's variables; a game function sees only its own; a function written as
    // a value (B3) sees the scope it was written in.
    let closure = as.closure !== undefined ? as.closure : target === this.body && target === this.c.body ? this.topScope : null;
    if (copies && closure) {
      const own = this.ownFunction({ decl: decl as FnValue["decl"], parameters, body, closure, target }, call, out.params);
      if (!own) return undefined;
      closure = own.closure;
    }
    const scope = new Scope(closure);
    if (copies && as.before?.length) { this.out.push(...as.before); as = { ...as, before: undefined }; }
    if (copies && as.self?.kind === "record") {
      const callee = ts.isCallExpression(call) ? this.unwrap(call.expression) : undefined;
      const self = this.handOver(as.self, "this", callee && ts.isPropertyAccessExpression(callee) ? callee.expression : undefined, call, out.params, handing);
      if (!self) return undefined;
      as = { ...as, self };
    }
    if (as.self) scope.bind(THIS, as.self);
    let ok = true;
    // The same call as a called function takes it: what each parameter is set to, or the array it stands for. Null once this call can only be inlined.
    let args: CallArgument[] | null = [];
    let why = "";
    const asCalled = (a: CallArgument | string) => {
      if (typeof a !== "string") { args?.push(a); return; }
      if (args) why = a;
      args = null;
    };
    // Which instance comes back is settled where the call is: a copy of the body a call.
    if (as.instance) asCalled("it returns an instance, and which one is settled at each call");
    if (copies) asCalled("it runs as a task, a copy of its body for each start()");
    if (as.generator) asCalled("it is a generator, a copy of its body at each for…of");
    if (as.before?.length) asCalled("it is called on what another call gives, which runs first and inside it");
    // `function len({ x, y }: Point)`: taken apart when the function starts, inside its body — a called function's too.
    const patterns: (() => void)[] = [];
    parameters.forEach((p, i) => {
      if (p.dotDotDotToken) {
        // `function sum(...ns: number[])`: the arguments of this call, in an array made here. How many there are is the call's own, so the function stays a copy a call.
        const element = this.c.checker.getIndexTypeOfType(this.c.checker.getTypeAtLocation(p.name), ts.IndexKind.Number);
        const k = element ? this.kindOf(element) : null;
        if (!ts.isIdentifier(p.name) || (k !== "number" && k !== "boolean")) { this.c.error(p, "The rest of the arguments is an array of numbers or of booleans: ...ns: number[]."); ok = false; return; }
        const values: (NumExpr | BoolExpr)[] = [];
        for (const [j, x] of given.slice(i).entries()) {
          const item = spread.get(i + j);
          const v = item ? (this.valueOf(item, k, x) as NumExpr | BoolExpr | null) : k === "number" ? this.num(x) : this.boolValue(x);
          if (!v) { ok = false; return; }
          values.push(v);
        }
        const rest = this.newArray(p.name.text, k, values.length, this.sourceOfIn(target, p.name), k === "number" && element ? this.widthOf(element) : {});
        if (values.length === 0) rest.dynamic = true;
        // Filled where the call is, as its other arguments are worked out: what stands to its left in the same expression goes first. A task's, as it starts.
        const fill = () => this.emit({ kind: "declareArray", array: rest.id, init: values, at: out.at, label: out.label }, call);
        if (copies) fill(); else patterns.push(fill);
        if (copies) handing.push({ ids: new Set([rest.id]), name: `...${p.name.text}`, what: "array", node: call });
        scope.bind(p, { kind: "array", a: rest });
        asCalled(`${p.name.text} is the rest of a call's arguments, as many as that call has`);
        return;
      }
      if (!ts.isIdentifier(p.name)) {
        const arg = given[i] ?? p.initializer;
        if (!arg) { this.c.error(call, `Missing argument ${p.name.getText(target.sf)}.`); ok = false; return; }
        let from = taken?.[i] ?? this.patternSource(arg, arg);
        if (!from) { ok = false; return; }
        // Taken apart in the task, from what it was handed at the start.
        if (copies) {
          const own = (b: Binding): Binding | null => (b.kind === "value" || b.kind === "fn" ? b : this.copies(b) && b.kind !== "record" ? this.asParams(b, arg.getText(this.body.sf).slice(0, LABEL_LENGTH), arg, out.params) : this.handOver(b, arg.getText(this.body.sf).slice(0, LABEL_LENGTH), arg, arg, out.params, handing));
          const items: (Binding | null)[] = (Array.isArray(from) ? from : [from]).map(own);
          if (items.includes(null)) { ok = false; return; }
          from = Array.isArray(from) ? items as Binding[] : items[0]!;
        }
        const pattern = p.name;
        patterns.push(() => { this.bindPattern(pattern, p, from, scope); });
        if (!Array.isArray(from) && (from.kind === "record" || from.kind === "array" || from.kind === "records" || from.kind === "units")) asCalled({ binding: from });
        else asCalled(`${p.name.getText(target.sf)} is taken from something written at the call`);
        return;
      }
      const arg = given[i];
      const label = `L${line}: ${p.name.text} = ${arg ? arg.getText(this.body.sf) : "its default"}`;
      const item = spread.get(i);
      // Worked out already, for every class whose method this start() may run.
      if (taken?.[i]) { scope.bind(p, taken[i]!); return; }
      if (item && arg) {
        // One of what `...xs` spread: a value of the script as it is, a cell or a unit into a variable of the parameter's own.
        if (item.kind === "value") { scope.bind(p, item); asCalled(this.constantArgument(item.value, label, p) ?? `${p.name.text} is ${describe(item.value)}, which only the script has`); return; }
        const k = this.kindOf(this.c.checker.getTypeAtLocation(p.name));
        const init = k ? this.valueOf(item, k, arg) : null;
        if (!k || !init) { ok = false; return; }
        const copy = this.newVar(p.name.text, k, this.sourceOfIn(target, p.name), k === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(p.name)) : {});
        out.params.push({ decl: copy, init, label });
        scope.bind(p, { kind: "var", v: copy });
        asCalled({ init, label });
        return;
      }
      if (!arg) {
        // An optional parameter left out (\`shaded?: number[]\`) is undefined, which the body can ask about when it is built.
        if (!p.initializer && p.questionToken) {
          scope.bind(p, { kind: "value", value: undefined });
          asCalled(`${p.name.text} is left out of this call`);
          return;
        }
        if (!p.initializer) { this.c.error(call, `Missing argument ${p.name.text}.`); ok = false; return; }
        // The default is the function's own expression: evaluated in its body.
        const saved = this.enterBody(target);
        const h = this.evaluate(p.initializer);
        this.leaveBody(saved);
        if (!h) { this.notConstant(p.initializer, "A default value"); ok = false; return; }
        scope.bind(p, { kind: "value", value: h.value });
        asCalled(this.constantArgument(h.value, label, p) ?? `${p.name.text} is ${describe(h.value)}, which only the script has`);
        return;
      }
      // `twice(() => n++)`, `each(xs, add)` (B3): the function itself, known when the script is built — a call of the
      // parameter is a call of it, and a function that is called is one copy for each function it is handed.
      const fnArg = this.isFunctionType(this.c.checker.getTypeAtLocation(p.name)) ? this.fnValueOf(arg) : undefined;
      // Handed to a task, which runs on after this frame (`every(30, () => …)`): a function kept as a value, so that what
      // it uses of the block it was written in is kept for it, a turn of a loop each its own — as JavaScript has it.
      if (fnArg && copies && this.keepableInTask(fnArg)) {
        const id = this.functionId(fnArg, arg);
        if (!id) { ok = false; return; }
        const copy = this.newVar(p.name.text, "number", this.sourceOfIn(target, p.name));
        out.params.push({ decl: copy, init: id, label });
        scope.bind(p, { kind: "var", v: copy });
        asCalled({ init: id, label });
        return;
      }
      if (fnArg && copies) {
        const caught = ts.isArrowFunction(fnArg.decl) || ts.isFunctionExpression(fnArg.decl) ? this.loopCapture(fnArg.decl, call, true) : undefined;
        if (caught) { this.c.error(caught, `This function is handed to a task and reads ${caught.text}, which the loop around the start() changes: JavaScript gives each turn its own, and here the task would find it as it is when it reads it. Hand ${caught.text} over as an argument of its own.`); ok = false; return; }
      }
      if (fnArg) {
        if (this.assigns(body, p)) { this.c.error(p, `${p.name.text} is the function handed over; keep another in a let of the function's own to change it.`); ok = false; return; }
        const own = copies ? this.ownFunction(fnArg, call, out.params) : fnArg;
        if (!own) { ok = false; return; }
        const b: Binding = { kind: "fn", fn: own };
        scope.bind(p, b);
        asCalled({ binding: b });
        return;
      }
      const h = this.evaluate(arg);
      // A text that may be missing (`f(ITEMS[i].note)`): a copy of it and of whether there is one.
      const missing = this.isTextType(this.c.checker.getTypeAtLocation(p.name)) && this.membersOf(this.c.checker.getTypeAtLocation(p.name)).some((t) => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) ? this.maybeOf(arg) : undefined;
      if (missing) {
        if (this.assigns(body, p)) { this.c.error(p, `${p.name.text} may be a text or nothing, which cannot be assigned: copy it into a let inside the function, with what it is when there is none.`); ok = false; return; }
        scope.bind(p, this.asParams(missing, p.name.text, arg, out.params, true));
        asCalled(`${p.name.text} may be undefined, a value and whether there is one`);
        return;
      }
      if (this.isTextType(this.c.checker.getTypeAtLocation(p.name)) && !(h && !isGameValue(h.value) && !this.assigns(body, p))) {
        // A text of the program: a variable of the parameter's own that starts as a copy — the caller's own again (`settleCopies`) when the function only reads it and nothing changes that one meanwhile.
        // A function that is called has the parameter for a variable either way, set to a copy at each call.
        const given = this.bindingOf(arg);
        if (given?.kind === "var" && given.v.kind === "text" && !this.assigns(body, p) && !copies) {
          const init: TextExpr = { kind: "textVar", id: given.v.id };
          const copy = this.newVar(p.name.text, "text", this.sourceOfIn(target, p.name), { text: given.v.text ?? "made" });
          this.copiedArgs.add(copy.id);
          out.params.push({ decl: copy, init, label });
          scope.bind(p, { kind: "var", v: copy });
          asCalled({ init, label });
          return;
        }
        const value = this.text(arg);
        if (!value) { ok = false; return; }
        asCalled({ init: value, label });
        const copy = this.newVar(p.name.text, "text", this.sourceOfIn(target, p.name), { text: "made" });
        out.params.push({ decl: copy, init: value, label });
        scope.bind(p, { kind: "var", v: copy });
        return;
      }
      // By value: a read passed as an argument is read once, at the call, into a variable of the parameter's own.
      if (h && !isGameValue(h.value)) {
        const constant = this.constantArgument(h.value, label, p);
        const k = this.kindOf(this.c.checker.getTypeAtLocation(p.name));
        if (constant && "init" in constant && k && this.assigns(body, p)) {
          // The function assigns it (`n--`): a variable of the parameter's own that starts from the value, as one passed a variable is.
          const copy = this.newVar(p.name.text, k, this.sourceOfIn(target, p.name), k === "number" ? this.widthOf(this.c.checker.getTypeAtLocation(p.name)) : {});
          out.params.push({ decl: copy, init: constant.init, label });
          scope.bind(p, { kind: "var", v: copy });
          asCalled(constant);
          return;
        }
        scope.bind(p, { kind: "value", value: h.value });
        asCalled(constant ?? `${p.name.text} is ${describe(h.value)}, which only the script has`);
        return;
      }
      // `hurt(new Boss(3))`: the instance made at the call, under the parameter's name.
      const fresh = this.unwrap(arg);
      if (ts.isNewExpression(fresh) && this.classOf(fresh.expression) && !this.isRefClass(this.classOf(fresh.expression))) {
        const made = this.instantiate(fresh, p.name.text);
        const instance = made && copies ? this.handOver(made, p.name.text, fresh, arg, out.params, handing) : made;
        if (!instance) { ok = false; return; }
        scope.bind(p, instance);
        asCalled({ binding: instance });
        return;
      }
      if (ts.isCallExpression(fresh)) {
        const made = this.instanceCall(fresh, p.name.text);
        const given = made && copies ? this.handOver(made, p.name.text, fresh, arg, out.params, handing) : made;
        if (given === null) { ok = false; return; }
        if (given) { scope.bind(p, given); asCalled({ binding: given }); return; }
      }
      // (`bump(p)`, an instance kept by reference handed to a parameter of a plain type, `{ x: number }`: the row it is.)
      const binding = this.refClasses(this.c.checker.getTypeAtLocation(arg)) && !this.kindOf(this.c.checker.getTypeAtLocation(p.name)) ? this.objectOf(arg) : this.listOf(arg);
      // An array reaches a function as itself, as it does in TypeScript: what the function stores, the caller sees.
      if (binding?.kind === "array" || binding?.kind === "records" || binding?.kind === "units" || binding?.kind === "keyed" || binding?.kind === "hash" || binding?.kind === "texts" || binding?.kind === "grid" || binding?.kind === "lists") {
        if (copies) this.handOver(binding, arg.getText(this.body.sf).slice(0, LABEL_LENGTH), arg, arg, out.params, handing);
        scope.bind(p, binding);
        asCalled({ binding });
        return;
      }
      // A number or nothing (B9): a copy of both.
      const maybeArg = ts.isIdentifier(fresh) || ts.isPropertyAccessExpression(fresh) || ts.isElementAccessExpression(fresh) ? this.bindingOf(fresh) : undefined;
      if (maybeArg?.kind === "maybe") {
        const binding = maybeArg;
        if (copies || (binding.value.kind === "cell" && isOnce(binding.value.index))) scope.bind(p, this.asParams(binding, p.name.text, arg, out.params));
        else if (this.assigns(body, p)) {
          const kindM = binding.value.kind === "var" ? binding.value.v.kind as "number" | "boolean" : binding.value.kind === "cell" ? binding.value.a.kind : "number";
          const copy = this.declareMaybe(p.name.text, kindM, this.c.checker.getTypeAtLocation(p.name), arg, p);
          if (!copy) { ok = false; return; }
          scope.bind(p, copy);
        } else scope.bind(p, this.asParams(binding, p.name.text, arg, out.params, true));
        asCalled(`${p.name.text} may be undefined, a value and whether there is one`);
        return;
      }
      if (binding?.kind === "record") {
        if (this.assigns(body, p)) { this.c.error(p, `${p.name.text} is a record; a record parameter can have its fields assigned, not be reassigned itself.`); ok = false; return; }
        const own = copies ? this.handOver(binding, p.name.text, arg, arg, out.params, handing) : this.atOnePlace(binding, arg);
        if (!own) { ok = false; return; }
        scope.bind(p, own);
        asCalled({ binding: copies ? binding : own });
        return;
      }
      const variable = binding?.kind === "var" ? binding.v : undefined;
      if (variable) {
        const init = variable.kind === "number" ? varRef(variable) : variable.kind === "unit" ? unitRef(variable) : boolRef(variable);
        asCalled({ init, label });
        // By value, as in TypeScript: a copy. One the function never assigns is the caller's variable again where nothing changes that one meanwhile (`settleCopies`).
        const copy = this.newVar(p.name.text, variable.kind, this.sourceOfIn(target, p.name), { ...(variable.bits ? { bits: variable.bits } : {}), ...(variable.unsigned ? { unsigned: true } : {}), ...(variable.fixed ? { fixed: true } : {}) });
        if (!this.assigns(body, p) && !copies) this.copiedArgs.add(copy.id);
        out.params.push({ decl: copy, init, label });
        scope.bind(p, { kind: "var", v: copy });
        return;
      }
      if (this.isUnitTyped(arg)) {
        // A unit found at the call (first(…), a function's result): found once, into a variable of the parameter's own.
        const unit = this.unitExpr(arg);
        if (!unit) { ok = false; return; }
        const copy = this.newVar(p.name.text, "unit", this.sourceOfIn(target, p.name));
        out.params.push({ decl: copy, init: unit, label });
        scope.bind(p, { kind: "var", v: copy });
        asCalled({ init: unit, label });
        return;
      }
      // (A variable kept in an environment — a function kept, or a task, uses it too — is a cell: read into the parameter's own, as an expression is.)
      const plain = ts.isIdentifier(this.unwrap(arg)) && binding?.kind !== "cell";
      if (!plain && this.kindOf(this.c.checker.getTypeAtLocation(p.name)) === "boolean" && this.kindOf(this.c.checker.getTypeAtLocation(arg)) === "boolean") {
        // `step(n, turns < 2)`: a comparison, or any condition of the program's, into a boolean of the parameter's own.
        const test = this.bool(arg);
        const copy = this.newVar(p.name.text, "boolean", this.sourceOfIn(target, p.name));
        out.params.push({ decl: copy, init: test, label });
        scope.bind(p, { kind: "var", v: copy });
        asCalled({ init: test, label });
        return;
      }
      const value = plain ? null : this.numQuietly(arg);
      if (value) {
        // An expression over variables: computed into a variable of the parameter's own.
        const copy = this.newVar(p.name.text, "number", this.sourceOfIn(target, p.name), this.widthOf(this.c.checker.getTypeAtLocation(p.name)));
        out.params.push({ decl: copy, init: value, label });
        scope.bind(p, { kind: "var", v: copy });
        asCalled({ init: value, label });
        return;
      }
      this.notConstant(arg, "An argument");
      ok = false;
    });
    // The instance a method is called on goes last: a function that is called is one copy an instance, as it is one an array.
    // By reference (B9) it is a number, its row, and the function one copy for every instance of the classes it may be.
    // A constructor stays a copy at each `new`: what it gives the fields first is the row's own.
    if (as.self?.kind === "record" && as.self.ref && ts.isConstructorDeclaration(decl)) asCalled("it is a constructor, a copy at each new");
    else if (as.self?.kind === "record" && as.self.ref) asCalled({ init: as.self.ref.place, label: `L${line}: this`, self: as.self.ref.classes });
    else if (as.self) asCalled({ binding: as.self });
    if (!ok) return out;
    if (given.length > parameters.length && !parameters.some((p) => p.dotDotDotToken)) { this.c.error(call, `${what} takes ${parameters.length} argument${parameters.length === 1 ? "" : "s"}.`); return out; }

    const at = this.sourceOfIn(target, (decl as { name?: TS.Node }).name ?? decl);
    // A generic function is one copy for each set of what its type parameters are, as it is one for each array.
    const site = args ? this.siteOf(decl, args, as.closure ?? undefined, [...(typeArgs ? [...typeArgs.values()].map((t) => this.c.checker.typeToString(t)) : []), ...(acts ? ["(its action)"] : [])].join(",") || undefined) : undefined;
    if (site && args) {
      if (site.fn) {
        // What its body names from outside it, for a kept function that calls it: the body is not walked again.
        if (Scope.watch) {
          const before = this.through;
          this.through = true;
          for (const [b, found, d] of site.names ?? []) Scope.watch(b, found, d);
          this.through = before;
        }
        return this.calls(out, site.fn, args);
      }
      // Inside the attempt to make it a function that is called: the function calls itself, and this is that call.
      if (site.making) return this.calls(out, site.making, args);
      // Met a second time, or met inside itself: one copy that every call runs, when the function can be one.
      if ((site.first || (site.walking ?? 0) > 0) && !site.never && !site.busy) {
        // At the top of one of the script's files it sees only that file, which is the same at every call.
        const topFunction = isScriptFunction(ts, decl as TS.Node);
        const topClass = isScriptClass(ts, decl.parent as TS.Node);
        if (ts.isFunctionDeclaration(decl) && !topFunction && (closure === null || decl.parent !== this.c.body.plan.body)) site.never = "it is declared inside a block or another function, whose variables it may use";
        else if (ts.isClassDeclaration(decl.parent) && !topClass && (closure === null || decl.parent.parent !== this.c.body.plan.body)) site.never = "its class is declared inside a block or a function, whose variables it may use";
        else {
          site.busy = true;
          const open = this.attempting.get(decl) ?? 0;
          this.attempting.set(decl, open + 1);
          let made: FuncDecl | string;
          try { made = open >= 2 ? "it is called from inside itself, by way of a function that cannot be one that is called" : this.callable(parameters, body, target, name ?? "function", decl, kind, args, closure, at, site); } finally { this.attempting.set(decl, open); site.busy = false; site.making = undefined; }
          if (typeof made === "string") site.never = made;
          else {
            site.fn = made;
            // (A first call from before the function that is being tried now: `made` is called from outside it.)
            if (site.first) { this.calls(site.first.call, made, site.first.args); if (site.first.born < (this.tried.at(-1) ?? 0)) this.calledBefore.add(made); }
            site.first = undefined;
            return this.calls(out, made, args);
          }
        }
      }
    }
    const because = site?.never ?? (args ? "" : why);
    const told = this.toldOf.get(this.c.error) ?? new Set<TS.Node>();
    if (because) this.inlinedBecause.set(decl, { why: because, name: name ?? "function", at });
    if (deep || ((this.walkingBodies.get(decl) ?? 0) > 0 && told.has(decl))) {
      if ((this.walkingBodies.get(decl) ?? 0) > 0) { told.add(decl); this.toldOf.set(this.c.error, told); }
      this.c.error(call, (this.walkingBodies.get(decl) ?? 0) > 0
        ? `${what} calls itself, and here it cannot be a function that is called${because ? ` — ${because}` : ""}. A call that is not one is a copy of the function's body, and these copies would have no end.${because.startsWith("it sleeps") || because.startsWith("it runs as a task") ? " A function that waits cannot call itself yet: write the recursion as a loop — while (n > 0) { …; await sleep(…); n--; }." : ""}`
        : "Functions nest too deeply: a call that is inlined is a copy of the function's body, and these are sixteen inside one another.");
      return undefined;
    }
    if (site) site.walking = (site.walking ?? 0) + 1;
    this.walkingBodies.set(decl, (this.walkingBodies.get(decl) ?? 0) + 1);
    for (const p of out.params) if (p.decl.kind === "number" && this.allKnown(p.init as NumExpr)) this.knownAtCall.add(p.decl.id);
    try {
      out.body = this.walkFunction(body, kind, target, scope, () => { patterns.forEach((take) => take()); as.first?.(scope); }, as.instance);
      const idle = this.neverAwaits(decl);
      if (idle) {
        out.body.unshift({ kind: "remark", short: "never awaits", text: `${what} is async but never awaits: it runs to its end in the frame it is called, as a function that is not async would. Take the async away, or await something in it.`, at: this.sourceOfIn(target, idle) });
      }
      if (as.before?.length) {
        // The chain so far, then this call's own arguments, then its body: the order JavaScript works them out in.
        out.body = [...as.before, ...out.params.map((p): Stmt => ({ kind: "declare", decl: p.decl, init: p.init, at: out.at, label: p.label })), ...out.body];
        out.params = [];
      }
    } finally {
      if (site) site.walking = (site.walking ?? 1) - 1;
      this.walkingBodies.set(decl, (this.walkingBodies.get(decl) ?? 1) - 1);
    }
    // Made a function that is called while this copy of it was being walked — it calls itself: this call is one of that function too.
    if (site?.fn && args) return this.calls(out, site.fn, args);
    if (site && args && !site.first && !site.fn && !site.never) site.first = { call: out, args, born: this.nextId };
    return out;
  }

  /** A function's body walked with its parameters bound in `scope`: the statements, `return` leaving them. */
  private walkFunction(body: TS.Block | TS.Expression, kind: Kind | "text" | "void", target: Body, scope: Scope, first?: () => void, instance?: { name: string; made?: Binding }): Stmt[] {
    const { ts } = this;
    const saved = this.enterBody(target);
    const outerScope = this.scope;
    this.scope = scope;
    this.inlineDepth++;
    const fn: Ctx["fn"] = { kind, ...(instance ? { instance } : {}) };
    try {
      return this.collect(() => {
        // Its parameters a kept function uses, into the environment of this run.
        this.flushBoxes();
        // What the function does before its first statement: its parameters taken apart.
        first?.();
        if (ts.isBlock(body)) this.block(body.statements, { fn });
        else {
          // `game((a: number) => a + 1)`: the expression is what it returns.
          try {
            if (kind === "number") { const value = this.num(body); if (value) this.emit({ kind: "return", value, at: this.at(body), label: this.label(body) }, body); }
            else if (kind === "unit") { const value = this.unitExpr(body); if (value) this.emit({ kind: "return", value, at: this.at(body), label: this.label(body) }, body); }
            else if (kind === "boolean") this.emit({ kind: "return", value: this.boolValue(body), at: this.at(body), label: this.label(body) }, body);
            else if (kind === "text") { const value = this.text(body); if (value) this.emit({ kind: "return", value, at: this.at(body), label: this.label(body) }, body); }
            else if (instance) {
              // `() => ({ inc, get })`: the record it gives.
              const made = this.givenRow(this.madeInstance(this.unwrap(body), instance.name), body);
              if (made?.kind === "record") instance.made = made;
              else if (made !== null) this.c.error(body, "A function gives a record or an instance it made (=> ({ x, y })), or one it was handed.");
            }
            else this.expressionStatement(body);
          } catch (err) {
            if (!(err instanceof LowerError)) throw err;
            if (err instanceof ValueError) this.c.error(err.node, err.message, "script");
            else this.c.error(body, err.message);
          }
        }
      });
    } finally {
      this.inlineDepth--;
      this.scope = outerScope;
      this.leaveBody(saved);
    }
  }

  /** A value the script has, as what a parameter that is a variable is set to: a whole number or a boolean, else nothing. */
  private constantArgument(value: unknown, label: string, parameter: TS.ParameterDeclaration): CallArgument | null {
    // `hurt(null, 1)`: no unit, for a parameter that is one.
    if (value === null || value === undefined) {
      const type = this.c.checker.getTypeAtLocation(parameter.name);
      // No instance (B9), for a parameter that is a reference: 0.
      if (this.refClasses(type)) return { init: num(0), label };
      return this.kindOf(type) === "unit" ? { init: NO_UNIT, label } : null;
    }
    if (typeof value === "boolean") return { init: value ? TRUE : FALSE, label };
    if (typeof value === "number" && Number.isInteger(value) && value >= I32_MIN && value <= U32_MAX) return { init: num(value), label };
    if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value) && value >= FIXED_MIN && value <= FIXED_MAX) return { init: { kind: "const", value: fixedRaw(value), fixed: true }, label };
    if (typeof value === "string" && this.isTextType(this.c.checker.getTypeAtLocation(parameter.name))) return { init: this.literalText(value, parameter), label };
    return null;
  }

  private identity(o: object): number {
    let n = this.identities.get(o);
    if (!n) { n = ++this.lastIdentity; this.identities.set(o, n); }
    return n;
  }

  /** What is known of a function at these arrays: a function that takes an array is one copy an array passed, as a template is. */
  private siteOf(decl: TS.Node, args: CallArgument[], closure?: Scope, types?: string): FunctionSite {
    const part = (b: Binding): string => {
      switch (b.kind) {
        case "array": return `a${this.identity(b.a)}`;
        case "records": return `r${[...b.fields.values()].map((a) => this.identity(a)).join(".")}`;
        case "units": return `u${this.identity(b.ptr)}`;
        case "keyed": return `k${this.identity(b.values ?? b.present ?? b)}`;
        case "hash": return `h${this.identity(b.slots)}`;
        case "texts": return `t${this.identity(b.rows)}`;
        // A function handed over (B3): one copy a function, as one an array — the same function wherever it is named.
        case "fn": return `f${this.identity(b.fn)}`;
        // A record kept in a `let` is one object the scope hands back; a row of an array of records is made anew at every use, and so never met twice.
        default: return `o${this.identity(b)}`;
      }
    };
    // A function written as a value is one in the scope it was written in: the same arrow in another copy of what holds it sees other variables.
    // And one for each way its environment is reached: called where it was written and from a kept function's body, it is handed two.
    const env = closure ? this.nearestEnv(closure) : null, by = env ? this.envRefAt(env, this.scope) : null;
    const reached = by && !(by.kind === "var" && by.id === this.scopeEnv.get(env!)!.id) ? `/${JSON.stringify(by, (k, v) => (k === "at" ? undefined : v))}` : "";
    const key = `${this.identity(decl)}${closure ? `@${this.identity(closure)}${reached}` : ""}${types ? `<${types}>` : ""}:${args.map((a) => ("binding" in a ? part(a.binding) : a.self ? `s${a.self.map((c) => this.identity(c)).join("|")}` : "")).join(",")}`;
    let site = this.sites.get(key);
    if (!site) { site = {}; this.sites.set(key, site); }
    return site;
  }

  /**
   * The parameters, of the functions being tried as called ones, whose argument is known when the script is built at the
   * call that tries it; and whether one of them came to be an action's player or location, or a unit query's. A function
   * like that is a copy a call, the number in place: as a variable it would be written into the action each time.
   */
  private readonly knownAtCall = new Set<string>();
  private placedKnown = false;
  /** Where the ids stood as each function now being tried began, and the functions made meanwhile that a call from before goes to. */
  private readonly tried: number[] = [];
  private readonly calledBefore = new Set<FuncDecl>();
  /** Whether one of some functions is called inside a loop over units somewhere in a piece of IR. */
  private callsInUnitLoop(x: unknown, ids: ReadonlySet<string>): boolean {
    if (Array.isArray(x)) return x.some((y) => this.callsInUnitLoop(y, ids));
    if (!x || typeof x !== "object") return false;
    if ((x as { kind?: string }).kind === "unitLoop") { let found = false; eachCall((x as { body: Stmt[] }).body, (c) => { if (c.fn && ids.has(c.fn)) found = true; }); if (found) return true; }
    return Object.entries(x).some(([key, v]) => key !== "at" && !!v && typeof v === "object" && this.callsInUnitLoop(v, ids));
  }

  /**
   * What a function being tried as a called one keeps that a call of itself cannot — in words, or null: a text of its own
   * or one it is given, and that call in a loop over units, its own or one in a function it goes through.
   */
  private cannotKeep(fn: FuncDecl, decl: TS.Node, through: FuncDecl[]): string | null {
    const { ts } = this;
    const ids = new Set([fn.id, ...through.map((f) => f.id)]);
    if ([fn, ...through].some((f) => this.callsInUnitLoop(f.body, ids))) return "a loop over units holds a call that comes back into it, and the loop's place among the game's units is not something a call can keep: collect what the loop finds into an array first, and call for each of those";
    // (What a `finally` keeps of an error, and what a `catch` reads of one, is a text that is declared once the program is walked.)
    const errors = (n: TS.Node): boolean => (ts.isTryStatement(n) && (!!n.finallyBlock || !!n.catchClause?.variableDeclaration)) || !!ts.forEachChild(n, (c) => errors(c) || undefined);
    if (fn.result?.kind === "text" || fn.params.some((p) => p.kind === "text") || declarations(fn.body).some((d) => d.kind === "text") || errors(decl)) return "it keeps a text, and a call of itself keeps only numbers, booleans and units";
    return null;
  }

  /** The functions made since `from` that call `fn`, themselves or through one another. */
  private callersOf(fn: FuncDecl, from: number): FuncDecl[] {
    const made = this.functions.slice(from), found = new Set<string>([fn.id]);
    for (let more = true; more;) {
      more = false;
      for (const f of made) if (!found.has(f.id)) eachCall(f.body, (c) => { if (c.fn && found.has(c.fn)) { found.add(f.id); more = true; } });
    }
    return made.filter((f) => found.has(f.id));
  }

  /** Functions made while one was tried that goes no further: they call it, so they go with it, and are tried again where they are next called. */
  private forget(made: FuncDecl[]): void {
    for (const f of made) this.functions.splice(this.functions.indexOf(f), 1);
    for (const s of this.sites.values()) if (s.fn && made.includes(s.fn)) { s.fn = undefined; s.first = undefined; }
  }

  /** Whether a value is worked out from nothing but those and what the script has: a table of the script's looked up by one, arithmetic. */
  private allKnown(e: NumExpr): boolean {
    let some = false;
    const look = (x: unknown): boolean => {
      if (Array.isArray(x)) return x.every(look);
      if (!x || typeof x !== "object") return true;
      const o = x as { kind?: string; id?: string; array?: string };
      if (o.kind === "var") { some = true; return this.knownAtCall.has(o.id!); }
      if (o.kind === "element") { if (!this.arrays.some((a) => a.id === o.array && a.shared && a.values)) return false; }
      else if (o.kind !== undefined && !KNOWN_KINDS.has(o.kind)) return false;
      return Object.entries(x).every(([key, v]) => key === "at" || look(v));
    };
    return look(e) && some;
  }

  /** A value that goes where a player or a location does. */
  private placing(e: NumExpr): NumExpr {
    const known = (x: unknown): boolean => !!x && typeof x === "object" && (((x as { kind?: string }).kind === "var" && this.knownAtCall.has((x as { id: string }).id)) || Object.values(x).some(known));
    if (this.attempts && known(e)) this.placedKnown = true;
    return e;
  }

  /** `out` as a call of `fn`: the function's parameters, each with this call's argument. */
  private calls(out: Call, fn: FuncDecl, args: CallArgument[]): Call {
    out.fn = fn.id;
    out.body = [];
    out.params = [];
    let k = 0;
    for (const a of args) if ("init" in a) out.params.push({ decl: fn.params[k++], init: a.init, label: a.label });
    return out;
  }

  /**
   * The function as one that is called: every parameter a variable of its own (an array parameter the array passed),
   * the body walked once. Or, in words for the hint on its line, why it cannot be: it sleeps (the program wakes up
   * inside it, which only the lowering's own jumps can do), it keeps an edge (a latch a call), or it does not compile
   * that way — a parameter reaches a field only a value known when the script is built can fill. Nothing the attempt
   * reported is kept: the same lines compile, or fail for good, where the function is inlined.
   */
  private callable(parameters: readonly TS.ParameterDeclaration[], body: TS.Block | TS.Expression, target: Body, name: string, decl: TS.Node, kind: Kind | "text" | "void", args: CallArgument[], closure: Scope | null, at: At, site: FunctionSite): FuncDecl | string {
    const { ts } = this;
    const scope = new Scope(closure);
    const patterns: (() => void)[] = [];
    const fn: FuncDecl = { id: `${name}#${this.nextId++}`, name, params: [], body: [], at };
    for (let i = 0; i < parameters.length; i++) {
      const p = parameters[i];
      const a = args[i];
      if ("binding" in a) {
        if (ts.isIdentifier(p.name)) scope.bind(p, a.binding);
        else { const pattern = p.name; const from = a.binding; patterns.push(() => { this.bindPattern(pattern, p, from, scope); }); }
        continue;
      }
      const type = this.c.checker.getTypeAtLocation(p.name);
      const k: Kind | "text" | null = this.kindOf(type) ?? (this.isTextType(type) ? "text" : null);
      if (!k) return `${p.name.getText(target.sf)} is not a number, a boolean, a unit or a text`;
      const v = this.newVar(p.name.getText(target.sf), k, this.sourceOfIn(target, p.name), k === "number" ? this.widthOf(type) : k === "text" ? { text: "made" } : {});
      fn.params.push(v);
      if (a.init.kind === "const" || (k === "number" && this.allKnown(a.init as NumExpr))) this.knownAtCall.add(v.id);
      scope.bind(p, { kind: "var", v });
    }
    // A method's instance came last among what the call hands over: by reference (B9), a parameter of its own, its row.
    const self = args[parameters.length];
    if (self && "binding" in self) scope.bind(THIS, self.binding);
    else if (self?.self) {
      const v = this.newVar("this", "number", this.sourceOfIn(target, decl));
      fn.params.push(v);
      const row = this.refRow(varRef(v), self.self, decl);
      if (!row) return "its instance cannot be kept by reference";
      scope.bind(THIS, row);
    }
    if (kind !== "void") {
      const type = this.c.checker.getReturnTypeOfSignature(this.c.checker.getSignatureFromDeclaration(decl as TS.SignatureDeclaration)!);
      fn.result = { decl: this.newVar(`(${name} result)`, kind, at, { temp: true, ...(kind === "number" ? this.widthOf(type) : {}) }), kind };
    }
    const { error } = this.c;
    const caught: string[] = [];
    (this.c as { error: StructuredContext["error"] }).error = (_node, message) => { caught.push(message); };
    // From here a call of this function at these arrays, met in its own body, is a call of `fn`.
    site.making = fn;
    // Its body is a place of its own: how deep the copies around this attempt go says nothing about it.
    const depth = this.inlineDepth;
    this.inlineDepth = 0;
    this.attempts++;
    const placed = this.placedKnown, functions = this.functions.length, began = this.nextId;
    this.tried.push(began);
    this.placedKnown = false;
    let better = false;
    const watching = Scope.watch, names: NonNullable<FunctionSite["names"]> = site.names = [];
    Scope.watch = (b, found, d) => { if (found.serial < scope.serial) names.push([b, found, d]); watching?.(b, found, d); };
    try {
      fn.body = this.walkFunction(body, kind, target, scope, () => patterns.forEach((take) => take()));
    } finally {
      Scope.watch = watching;
      better = this.placedKnown;
      this.placedKnown = placed;
      this.attempts--;
      this.tried.pop();
      this.inlineDepth = depth;
      (this.c as { error: StructuredContext["error"] }).error = error;
    }
    if (caught.length) return `with its parameters as variables of the game it does not compile — ${caught[0].replace(/\.$/, "")}`;
    if (mentions(fn.body, "sleep") || mentions(fn.body, "parallel")) return "it sleeps, and the program wakes up inside it";
    if (mentions(fn.body, "start")) return "it starts a task";
    if (better) {
      // (A call of it in a function made meanwhile, `function A(p) { G(); } function G() { A(P1); }`, is one of it too.)
      const through = this.callersOf(fn, functions), ids = new Set([fn.id, ...through.map((f) => f.id)]);
      let again = false;
      eachCall(fn.body, (c) => { if (c.fn && ids.has(c.fn)) again = true; });
      if (!again && !through.length) return "a player or a location it is given is known when the script is built, and written into its actions as it is costs nothing in the game";
      // One that calls itself is a copy a call where it is given no number but what the script knows, and holds what a call
      // of itself cannot keep. (Not when a call from outside goes to one of those made meanwhile: that one is there to stay.)
      const cannot = fn.params.every((p) => p.kind === "text" || this.knownAtCall.has(p.id)) && !through.some((f) => this.calledBefore.has(f)) && this.cannotKeep(fn, decl, through);
      if (cannot) { this.forget(through); return cannot; }
    }
    if (mentions(fn.body, "edge")) return "rose() / once() remember what they saw, a call each";
    const idle = this.neverAwaits(decl);
    if (idle) {
      fn.body.unshift({ kind: "remark", short: "never awaits", text: `${name} is async but never awaits: it runs to its end in the frame it is called, as a function that is not async would. Take the async away, or await something in it.`, at: this.sourceOfIn(target, idle) });
    }
    this.mark(fn, decl);
    this.functions.push(fn);
    this.declared.set(fn, decl);
    return fn;
  }

  /**
   * Once the whole program is walked: which functions are called after all. A call the walk threw away (an attempt that
   * failed, a first call changed to a called one) no longer counts, so a function left with one call is inlined there
   * again — its parameters copies — and one with none is dropped. Then a word for the line of each function that is
   * called, or inlined more than once, and the arrays nothing reaches any more are let go.
   */
  private settleFunctions(program: Program) {
    const byId = new Map(this.functions.map((f) => [f.id, f]));
    let live: Call[] = [];
    const reached = new Set<string>();
    for (;;) {
      live = [];
      reached.clear();
      const visit = (root: unknown) => eachCall(root, (c) => {
        live.push(c);
        const f = c.fn ? byId.get(c.fn) : undefined;
        if (f && !reached.has(f.id)) { reached.add(f.id); visit(f.body); }
      });
      visit(program.body);
      const once = this.functions.find((f) => reached.has(f.id) && live.filter((c) => c.fn === f.id).length === 1);
      if (!once) break;
      const c = live.find((x) => x.fn === once.id)!;
      delete c.fn;
      c.body = once.body;
      this.functions.splice(this.functions.indexOf(once), 1);
      byId.delete(once.id);
    }
    const functions = this.functions.filter((f) => reached.has(f.id));
    if (functions.length) program.functions = functions;

    const tally = new Map<TS.Node, { inlined: number; called: number; copies: FuncDecl[] }>();
    for (const c of live) {
      const decl = this.callees.get(c);
      if (!decl) continue;
      let t = tally.get(decl);
      if (!t) { t = { inlined: 0, called: 0, copies: [] }; tally.set(decl, t); }
      if (c.fn) t.called++; else t.inlined++;
    }
    for (const f of functions) tally.get(this.declared.get(f)!)?.copies.push(f);
    const times = (n: number) => `${n} place${n === 1 ? "" : "s"}`;
    for (const [decl, t] of tally) {
      if (t.copies.length) {
        const copies = t.copies.length;
        const f = t.copies[0];
        const also = t.inlined ? ` Inlined at ${times(t.inlined)} more, where an argument is a value only the script has.` : "";
        f.body.unshift({ kind: "remark", at: f.at, short: copies > 1 ? `called ×${t.called}, ${copies} copies` : `called ×${t.called}`,
          text: copies > 1
            ? `Called from ${times(t.called)}: ${copies} copies in the built map, one for each array it is passed.${also}`
            : `Called from ${times(t.called)}: one copy in the built map, its parameters variables each call sets.${also}` });
      } else if (t.inlined > 1) {
        const b = this.inlinedBecause.get(decl);
        if (b) program.body.unshift({ kind: "remark", at: b.at, short: `inlined ×${t.inlined}`, text: `Inlined at each of its ${t.inlined} calls, a copy of its body each: ${b.why}.` });
      }
    }

    const used = new Set<string>();
    const arrays = (root: unknown) => {
      if (Array.isArray(root)) { root.forEach(arrays); return; }
      if (!root || typeof root !== "object") return;
      const o = root as Record<string, unknown>;
      if (typeof o.array === "string") used.add(o.array);
      for (const k of ["addr", "block", "chars"]) if (typeof o[k] === "string") used.add(o[k] as string);
      for (const v of Object.values(o)) if (v && typeof v === "object") arrays(v);
    };
    arrays(program.body);
    arrays(functions);
    // An array reached through others — a window's, the handle of one that grows inside a row — uses those too.
    for (let more = true; more;) {
      more = false;
      for (const a of this.arrays) if (used.has(a.id)) for (const id of [a.slice?.of, a.through?.ptr, a.through?.len, a.through?.room, a.through?.k]) if (id !== undefined && !used.has(id)) { used.add(id); more = true; }
    }
    for (let i = this.arrays.length - 1; i >= 0; i--) if (!used.has(this.arrays[i].id)) this.arrays.splice(i, 1);
  }

  /**
   * Walk another body (a game function's) until `leaveBody`: its plan, file and thunks. What its expressions were bound
   * to is the walk's own: the same body may be walked again inside itself (`hp[i] -= dmg()`, `dmg` calling the function
   * this is in), each time with cells and instances of its own.
   */
  private enterBody(target: Body): Walked {
    const saved = { body: this.body, pinned: this.pinned, madeHere: this.madeHere, labels: this.labels };
    this.labels = [];
    this.body = target;
    this.pinned = new Map();
    this.madeHere = new Map();
    return saved;
  }

  /** The functions that were said to call themselves where they cannot, by who was told: one is said once, and not walked again. */
  private readonly toldOf = new WeakMap<object, Set<TS.Node>>();
  /** The values of rows' cells being worked out in a call of their own (`num`). */
  private readonly inRow = new Set<TS.Node>();
  /** How many attempts at making a function one that is called are open, inside one another. */
  private readonly attempting = new Map<TS.Node, number>();

  private leaveBody(saved: Walked) {
    ({ body: this.body, pinned: this.pinned, madeHere: this.madeHere, labels: this.labels } = saved);
  }

  private sourceOfIn(target: Body, node: TS.Node): { file: string; line: number; column: number } {
    const p = target.sf.getLineAndCharacterOfPosition(node.getStart(target.sf));
    return { file: target.sf.fileName, line: p.line + 1, column: p.character + 1 };
  }


  private assigns(body: TS.Node, decl: TS.Node): boolean {
    const { ts } = this;
    let found = false;
    const target = (e: TS.Expression): boolean => {
      const u = this.unwrap(e);
      // `[a, b] = …`, `({ x, y: py } = …)`: every name in the pattern is assigned.
      if (ts.isArrayLiteralExpression(u)) return u.elements.some((x) => !ts.isOmittedExpression(x) && target(ts.isSpreadElement(x) ? x.expression : x));
      if (ts.isObjectLiteralExpression(u)) return u.properties.some((p) => (ts.isShorthandPropertyAssignment(p) ? target(p.name) : ts.isPropertyAssignment(p) ? target(p.initializer) : false));
      return ts.isIdentifier(u) && declarationOf(ts, this.c.checker, u) === decl;
    };
    const walk = (n: TS.Node) => {
      if (found) return;
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && target(n.left)) { found = true; return; }
      if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) && target(n.operand)) { found = true; return; }
      ts.forEachChild(n, walk);
    };
    walk(body);
    return found;
  }

  /* ── Numbers ── */

  private asInteger(h: Hoisted, at: TS.Node): number | null {
    const v = h.value;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v !== "number" || !Number.isFinite(v)) { this.c.error(at, `Expected a number, got ${describe(v)}.`); return null; }
    if (!Number.isInteger(v)) { this.c.error(at, `Only a whole number goes here (got ${v}): Math.floor(x), Math.round(x) or Math.trunc(x) says how to round it.`); return null; }
    if (v < I32_MIN || v > U32_MAX) { this.c.error(at, `A number of the game has 32 bits: −2 147 483 648 to 2 147 483 647, or up to 4 294 967 295 as a u32 (got ${v}).`); return null; }
    return v;
  }

  /**
   * A number known when the script is built, as a constant of the program: a whole number as it is, one with a fraction
   * a fixed number (16.16, `numbers.ts`), which is what makes `0.5`, `Math.PI` and `Math.cos(1)` mean what they say.
   */
  private constOf(h: { value: unknown }, at: TS.Node): NumExpr | null {
    const v = h.value;
    if (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v)) return this.fixedConst(v, at);
    const n = this.asInteger(h, at);
    return n === null ? null : num(n);
  }

  private fixedConst(v: number, at: TS.Node): NumExpr | null {
    if (v < FIXED_MIN || v > FIXED_MAX) { this.c.error(at, `${v} has a fraction, which makes it a fixed number, and a fixed number holds −32 768 … 32 767.99998.`); return null; }
    return { kind: "const", value: fixedRaw(v), fixed: true };
  }

  /** A list's numbers as cells: whole as they are, or every one a fixed number's cell when any has a fraction. */
  private listCells(list: readonly number[]): { values: number[]; fixed?: boolean } {
    if (list.every((v) => Number.isInteger(v))) return { values: [...list] };
    return { values: list.map(fixedRaw), fixed: true };
  }

  /** `num` without diagnostics, for a probe that may fail. */
  private numQuietly(expr: TS.Expression): NumExpr | null {
    const { error } = this.c;
    let failed = false;
    (this.c as { error: StructuredContext["error"] }).error = () => { failed = true; };
    try {
      const out = this.num(expr);
      return failed ? null : out;
    } finally {
      (this.c as { error: StructuredContext["error"] }).error = error;
    }
  }

  /** A number expression: a constant, a variable, arithmetic, an intrinsic, a call — or null, with a diagnostic. */
  /**
   * `++n`, `n--`, `n = v`, `n += v` used for their value (`return ++count`, `ids[next++] = id`): the update runs where
   * the expression is — a call inlined there, so a `&&`, a `?:` or a loop's condition runs it only when JavaScript would —
   * and the value is the variable's after it (before it, for `n++`). Undefined for any other expression.
   */
  private updateValue(e: TS.Expression): NumExpr | null | undefined {
    const { ts } = this;
    const step = (ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e)) && (e.operator === ts.SyntaxKind.PlusPlusToken || e.operator === ts.SyntaxKind.MinusMinusToken);
    const assigns = ts.isBinaryExpression(e) && e.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && e.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
    if (!step && !assigns) return undefined;
    const target = step ? (e as TS.PrefixUnaryExpression | TS.PostfixUnaryExpression).operand : (e as TS.BinaryExpression).left;
    if (this.kindOf(this.c.checker.getTypeAtLocation(target)) !== "number") return undefined;
    const at = this.at(e);
    const label = this.label(e);
    const result = this.newVar("(value)", "number", at, { temp: true, ...this.widthOf(this.c.checker.getTypeAtLocation(target)) });
    let ok = true;
    const right = assigns ? (e as TS.BinaryExpression).right : undefined;
    const place = this.unwrap(target);
    let pinned = false, ofUnit: TS.Node | undefined;
    const readsCell = (x: TS.Node): boolean => !!ts.forEachChild(x, (c) => (ts.isElementAccessExpression(c) || ts.isPropertyAccessExpression(c) || readsCell(c)) || undefined);
    const body = this.collect(() => {
      // (`ids[next++]++`, `hp[i] -= hit()`: the cell it is, once, for what is read, stored and given.)
      if ((this.does(target) || (right && this.does(right)) || readsCell(place)) && !this.pinned.has(place)) {
        const b = this.bindingOf(place);
        const cell = b?.kind === "cell" ? b : !b && ts.isElementAccessExpression(place) ? this.elementOf(place) : undefined;
        if (cell) { this.pinned.set(place, { kind: "cell", a: cell.a, index: cell.index.kind !== "const" && readsCells(cell.index) ? this.temp(cell.index, place, true) : this.placeIndex(cell.index, place, right, true) }); pinned = true; }
      }
      // (`createUnit(…)!.hp -= 30`: the unit once too, and the one it was before the value is worked out.)
      const member = this.unitMember(place);
      if (member) {
        const t = this.newVar("(unit)", "unit", at, { temp: true });
        this.emit({ kind: "declare", decl: t, init: member.unit, at, label }, e);
        this.pinnedUnits.set((ofUnit = this.unwrap((place as TS.PropertyAccessExpression).expression)), unitRef(t));
      }
      let before: VarDecl | null = null;
      if (ts.isPostfixUnaryExpression(e)) {
        const old = this.num(target);
        if (!old) { ok = false; return; }
        before = this.newVar("(before)", "number", at, { temp: true, ...this.widthOf(this.c.checker.getTypeAtLocation(target)) });
        this.emit({ kind: "declare", decl: before, init: old, at, label }, e);
      }
      this.expressionStatement(e);
      const value = before ? varRef(before) : this.num(target);
      if (!value) { ok = false; return; }
      this.emit({ kind: "return", value, at, label }, e);
    });
    if (pinned) this.pinned.delete(place);
    if (ofUnit) this.pinnedUnits.delete(ofUnit);
    if (!ok) return null;
    return this.mark<NumExpr>({ kind: "call", call: { name: "(update)", at, label, params: [], result: { decl: result, kind: "number" }, body } }, e);
  }

  private num(expr: TS.Expression): NumExpr | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    // A function as a value (B3): its number.
    const fn = ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? this.fnValueOf(e) : undefined;
    if (fn) return this.functionId(fn, e);
    // `paths[q].length` in a loop's test, `gr[nx()][0]` beside something that does: the row's place is worked out where
    // the value stands, in a call of its own, and not before the statement.
    if (!this.inRow.has(e)) {
      const list = ts.isElementAccessExpression(e) ? e.expression : ts.isPropertyAccessExpression(e) && e.name.text === "length" ? e.expression : ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) ? e.expression.expression : undefined;
      const l = list && this.unwrap(list);
      if (l && (ts.isElementAccessExpression(l) || ts.isPropertyAccessExpression(l)) && !this.evaluate(e) && !this.leads(e) && this.staysPut(e)) {
        let inner = false;
        // (Only asked: what the walk keeps for later was made in statements that go.)
        const { pinned, madeHere } = this;
        this.pinned = new Map(pinned); this.madeHere = new Map(madeHere);
        try { this.collect(() => { inner = this.bindingOf(l)?.kind === "inner"; }); } finally { this.pinned = pinned; this.madeHere = madeHere; }
        if (inner) { this.inRow.add(e); try { return this.ownCall("(row)", "number", e, () => this.num(expr), this.widthOf(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(e)))); } finally { this.inRow.delete(e); } }
      }
    }
    // `new Bullet(x, y)` of a class kept by reference (B9): the row it is made on.
    if (ts.isNewExpression(e)) { const cls = this.classOf(e.expression); if (cls && this.isRefClass(cls)) return this.newObject(e, cls); }
    // `this` of an instance kept by reference: its row.
    if (e.kind === ts.SyntaxKind.ThisKeyword) { const self = this.scope.lookup(THIS); if (self?.kind === "record" && self.ref) return self.ref.place; }
    // `await sleep(frames(1)).then(() => 7)` as a value: the wait, then what the function gives, in a variable.
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "then" && this.isPromise(e.expression.expression)) {
      const at = this.at(e), label = this.label(e);
      const v = this.newVar("(then)", "number", at, { temp: true, ...this.widthOf(this.c.checker.getTypeAtLocation(expr)) });
      this.emit({ kind: "declare", decl: v, init: num(0), at, label }, e);
      this.task(e, { decl: v, kind: "number" });
      return varRef(v);
    }
    // `a.distanceTo(b)`: how far apart two units are, as the game measures a range.
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "distanceTo" && this.isUnitTyped(e.expression.expression)) {
      const other = e.arguments[0];
      if (!other || e.arguments.length > 1 || !this.isUnitTyped(other)) { this.c.error(e, "distanceTo() takes the other unit: a.distanceTo(b)."); return null; }
      const from = this.unitExpr(e.expression.expression), to = this.unitExpr(other);
      return from && to ? this.mark<NumExpr>({ kind: "unitDistance", from, to, at: this.at(e), label: this.label(e) }, e) : null;
    }
    const h = this.evaluate(expr);
    // No function: `let f: (() => void) | undefined = undefined`; no instance (B9): `let next: Node | null = null`.
    if (h && (h.value === undefined || h.value === null) && this.noFunction(expr)) return num(0);
    if (!h) { const updated = this.updateValue(e); if (updated !== undefined) return updated; }
    // `best ?? 0` of a number or nothing (B9); `xs.find(…) ?? 0` stays the search's own.
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const left = this.unwrap(e.left);
      const b = ts.isIdentifier(left) || ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left) ? this.bindingOf(left) : undefined;
      if (b?.kind === "maybe") {
        const both = this.bothOf(b, e), value = this.valueOf(both.value, "number", e), other = this.num(e.right);
        if (!value || !other) return null;
        return this.mark<NumExpr>({ kind: "ternary", cond: this.thereIn(left, both, e), whenTrue: value as NumExpr, whenFalse: other, at: this.at(e), label: this.label(e) }, e);
      }
    }
    // `t?.hp ?? 0` of a row find() gave, or of what chatted() found: the other value when there was none.
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const truth = this.foundBase(e.left);
      if (truth) {
        const value = this.num(e.left);
        const other = value && this.num(e.right);
        if (!value || !other) return null;
        return this.mark<NumExpr>({ kind: "ternary", cond: boolRef(truth), whenTrue: value, whenFalse: other, at: this.at(e), label: this.label(e) }, e);
      }
    }
    // `target?.hp ?? 0` through a reference (B9): the other value when there is no instance.
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const base = this.optionalBase(e.left);
      if (base) {
        const there = this.num(base);
        const value = there && this.num(e.left);
        const other = value && this.num(e.right);
        if (!there || !value || !other) return null;
        return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: "!=", left: there, right: num(0), at: this.at(e), label: this.label(e) }, whenTrue: value, whenFalse: other, at: this.at(e), label: this.label(e) }, e);
      }
    }
    if (h) {
      if (isRead(h.value)) return this.readValue(h.value, e);
      if (isTable(h.value)) return this.tableRead(h.value, e);
      if (isSelected(h.value)) { this.c.error(e, "local.selected is a unit, not a number: keep it and read one of its fields — const u = local.selected; if (u) … u.hp."); return null; }
      if (isSelectionCount(h.value)) return this.selectionCount(e);
      if (isUnitPick(h.value)) { this.c.error(e, `${h.value.ident}() is a unit, not a number; read one of its fields: ${h.value.ident}(…)?.hp — or keep it: const u = ${h.value.ident}(…).`); return null; }
      if (isInput(h.value)) return this.inputValue(h.value, e);
      if (isMouse(h.value)) { this.c.error(e, "mouse() is a place on the map: read its x or its y."); return null; }
      if (isChat(h.value)) { this.c.error(e, "chatted() is what a player typed: test it in an if, or read one of the values its pattern names."); return null; }
      // A value whose type is \`fixed\` (fixed(2), a parameter declared so) is a fixed number even when it is whole.
      if (typeof h.value === "number" && Number.isInteger(h.value) && this.brandOf(e) === "fixed") return this.fixedConst(h.value, e);
      return this.constOf(h, e);
    }
    if (ts.isPropertyAccessExpression(e)) {
      const member = this.unitMember(e);
      if (member) return this.unitField(e, member);
      const got = this.getterCall(e);
      if (got !== undefined) return this.numberOf(got, e);
    }
    if (ts.isElementAccessExpression(e)) {
      const picked = this.fieldAtText(e);
      if (picked === null) return null;
      if (picked) {
        const at = this.at(e), label = this.label(e);
        return this.pickField<NumExpr>(picked, (b) => this.valueOf(b, "number", e) as NumExpr | null, (cond, whenTrue, whenFalse) => ({ kind: "ternary", cond, whenTrue, whenFalse, at, label }));
      }
    }
    if (ts.isElementAccessExpression(e)) {
      const el = this.elementOf(e);
      if (el === null) return null;
      if (el) {
        if (el.a.kind !== "number") { this.c.error(e, `${el.a.name} holds booleans.`); return null; }
        return this.mark<NumExpr>({ kind: "element", array: el.a.id, index: el.index, at: this.at(e) }, e);
      }
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const found = this.findOr(e, "number");
      if (found !== undefined) return found as NumExpr | null;
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === "length" && this.isTextTyped(e.expression)) {
      const of = this.text(e.expression);
      return of ? this.mark<NumExpr>({ kind: "textLength", of, at: this.at(e), label: this.label(e) }, e) : null;
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === "length") {
      // The length of a row, or of an array of arrays, is known or worked out without making anything.
      const part = this.bindingOf(e.expression);
      if (part?.kind === "row" && !part.uses && isOnce(part.offset)) return this.ownCall("(length)", "number", e, () => { this.temp(part.offset, e, true); return num(part.length); });
      if (part?.kind === "row") return part.uses ? this.mark<NumExpr>(part.uses, e) : num(part.length);
      if (part?.kind === "grid") return this.mark<NumExpr>(this.rowsOf(part, e), e);
      if (part?.kind === "lists") return this.mark<NumExpr>({ kind: "length", array: part.ptr.id, at: this.at(e) }, e);
      const split = this.unwrap(e.expression);
      if (!part && ts.isCallExpression(split) && this.isSplit(split) && !this.splitAhead(split, e)) return this.ownCall("(split)", "number", e, () => {
        const pieces = this.splitTexts(split, "(split)", e);
        return pieces && this.mark<NumExpr>({ kind: "length", array: [...pieces.rows.fields.values()][0].id, at: this.at(e) }, e);
      });
      const b = part && part.kind !== "inner" && part.kind !== "innerUnits" ? part : this.listOf(e.expression);
      if (b?.kind === "array") return this.mark<NumExpr>({ kind: "length", array: b.a.id, at: this.at(e) }, e);
      if (b?.kind === "records") return this.mark<NumExpr>({ kind: "length", array: [...b.fields.values()][0].id, at: this.at(e) }, e);
      if (b?.kind === "texts") return this.mark<NumExpr>({ kind: "length", array: [...b.rows.fields.values()][0].id, at: this.at(e) }, e);
      if (b?.kind === "units") return this.mark<NumExpr>({ kind: "length", array: b.ptr.id, at: this.at(e) }, e);
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === "size") {
      const b = this.bindingOf(e.expression);
      if (b?.kind === "keyed" && b.size) return varRef(b.size);
      if (b?.kind === "hash") return varRef(b.size);
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const b = this.bindingOf(e);
      if (b?.kind === "array") { this.c.error(e, `${b.a.name} is an array; read one of its cells: ${b.a.name}[i].`); return null; }
      if (b?.kind === "records") { this.c.error(e, `${b.name} is an array of records; read a field of one: ${b.name}[i].${[...b.fields.keys()][0] ?? "field"}.`); return null; }
      if (b?.kind === "cell") {
        if (b.a.kind !== "number") { this.c.error(e, "This field is a boolean."); return null; }
        return this.mark<NumExpr>({ kind: "element", array: b.a.id, index: b.index, at: this.at(e) }, e);
      }
      if (b?.kind === "var") {
        if (b.v.kind === "unit") { this.c.error(e, `${b.v.name} is a unit; use one of its fields: ${b.v.name}.hp.`); return null; }
        if (b.v.kind !== "number") { this.c.error(e, `${b.v.name} is a boolean.`); return null; }
        return varRef(b.v);
      }
      if (b?.kind === "record" && b.ref) return b.ref.place;
      if (b?.kind === "maybe") {
        // Read as a number where the checker knows there is one (`if (x !== undefined)`, `x!`); elsewhere it may be nothing.
        if (this.maybeKind(this.c.checker.getTypeAtLocation(expr))) { this.c.error(e, `${e.getText(this.body.sf)} may be undefined here: test it first (if (x !== undefined) …), or say what it is then — ${e.getText(this.body.sf)} ?? 0.`); return null; }
        return this.valueOf(b.value, "number", e) as NumExpr | null;
      }
      if (b?.kind === "record") { this.c.error(e, "This is a record; use one of its fields."); return null; }
      if (ts.isIdentifier(e)) this.c.error(e, `${e.text} is not a variable of the program.`);
      else this.notConstant(e, "A value");
      return null;
    }
    if (ts.isPrefixUnaryExpression(e)) {
      const inner = this.num(e.operand);
      if (!inner) return null;
      if (e.operator === ts.SyntaxKind.PlusToken) return inner;
      if (e.operator === ts.SyntaxKind.MinusToken) return this.mark<NumExpr>({ kind: "unary", op: "-", expr: inner, at: this.at(e) }, e);
      // `~a`: every bit the other way, which is a ^ 0xFFFFFFFF (−a − 1 of a signed number, as in JavaScript).
      if (e.operator === ts.SyntaxKind.TildeToken) return this.mark<NumExpr>({ kind: "binary", op: "^", left: inner, right: num(-1), at: this.at(e), label: this.label(e) }, e);
      this.c.error(e, "Only + - and ~ apply to variables.");
      return null;
    }
    // `queue.pop() ?? 0`: what TypeScript asks for, since a pop of an empty array is undefined there. The other value when it is empty.
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const left = this.unwrap(e.left);
      // `u?.hp ?? 0` of a unit or none: its field while it is there and on the map, the other value when not.
      if (ts.isPropertyAccessExpression(left) && left.questionDotToken && this.isUnitTyped(left.expression)) {
        const found = this.unitMember(left);
        const other = this.num(e.right);
        if (!found || !other) return null;
        const at = this.at(e), label = this.label(e);
        const choice = (unit: UnitExpr): NumExpr | null => {
          const value = this.unitField(left, { ...found, unit });
          return value && this.mark<NumExpr>({ kind: "ternary", cond: { kind: "unitAlive", unit, at, label }, whenTrue: value, whenFalse: other, at, label }, e);
        };
        if (!worksOnce(found.unit)) return choice(found.unit);
        // (`createUnit(…)?.hp ?? 0`: the unit once, for whether there is one and for its field, where the program gets to it.)
        const u = this.newVar("(unit)", "unit", at, { temp: true }), value = choice(unitRef(u));
        const result = this.newVar("(its field)", "number", at, { temp: true, ...this.widthOf(this.c.checker.getTypeAtLocation(e)) });
        return value && this.mark<NumExpr>({ kind: "call", call: { at, label, params: [{ decl: u, init: found.unit, label }], result: { decl: result, kind: "number" }, body: [{ kind: "return", value, at, label } as Stmt] } }, e);
      }
      const taken = ts.isCallExpression(left) && ts.isPropertyAccessExpression(left.expression) ? left.expression.name.text : "";
      // (`rows[i].pop() ?? -1`: the row an array of arrays holds at i is the list, as `listOf` finds it.)
      const list = taken === "pop" || taken === "shift" ? this.listOf((left as TS.CallExpression & { expression: TS.PropertyAccessExpression }).expression.expression) : undefined;
      // `xs.at(i) ?? 0`: the other value for a place past either end.
      const atOf = taken === "at" ? this.bindingOf((left as TS.CallExpression & { expression: TS.PropertyAccessExpression }).expression.expression) : undefined;
      if (atOf?.kind === "array" && atOf.a.kind === "number" && ts.isCallExpression(left) && left.arguments.length === 1) {
        const i = this.num(left.arguments[0]);
        const other = this.num(e.right);
        if (!i || !other) return null;
        const at = this.at(e), label = this.label(e);
        const length: NumExpr = { kind: "length", array: atOf.a.id, at };
        const [first, place] = this.twice(this.fromEnd(i, length, e), e);
        return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "and", items: [{ kind: "compare", op: ">=", left: first, right: num(0), at, label }, { kind: "compare", op: "<", left: place, right: length, at, label }] }, whenTrue: { kind: "element", array: atOf.a.id, index: place, at }, whenFalse: other, at, label }, e);
      }
      const getter = ts.isCallExpression(left) && ts.isPropertyAccessExpression(left.expression) && left.expression.name.text === "get" ? left.expression.expression : undefined;
      const bound = getter ? this.bindingOf(getter) : undefined;
      // `seen.get(k) ?? 100` of a Map over any number: the other value for a key it has not got.
      if (bound?.kind === "hash" && ts.isCallExpression(left)) return this.hashMethod(left, bound, "get", "number", e.right) as NumExpr | null;
      const table = bound?.kind === "keyed" ? bound : getter && !bound ? this.collectionOf(getter) : undefined;
      if (table?.kind === "keyed" && table.present && ts.isCallExpression(left) && left.arguments.length === 1) {
        // `price.get(k) ?? 100`: the other value for a key that was never set.
        const key = this.keyIndex(table, left.arguments[0]);
        if (!key) return null;
        const at = this.at(e), [index, again] = this.twice(key, e);
        const got = table.values?.kind === "number" ? this.mark<NumExpr>({ kind: "element", array: table.values.id, index: again, at }, left) : this.num(left);
        const other = this.num(e.right);
        if (!got || !other) return null;
        return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "element", array: table.present.id, index, at }, whenTrue: got, whenFalse: other, at, label: this.label(e) }, e);
      }
      if (list?.kind === "array") {
        const popped = this.num(left);
        const other = this.num(e.right);
        if (!popped || !other) return null;
        const at = this.at(e);
        return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: ">", left: { kind: "length", array: list.a.id, at }, right: num(0), at, label: this.label(e) }, whenTrue: popped, whenFalse: other, at, label: this.label(e) }, e);
      }
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken) return this.power(e.left, e.right, e);
    if (ts.isBinaryExpression(e)) {
      const op = arithOp(ts, e.operatorToken.kind);
      if (!op) { this.c.error(e, "Expected a number: variables take + - * / % ** and the bitwise & | ^ << >> >>>."); return null; }
      const l = this.num(e.left);
      const r = this.num(e.right);
      if (!l || !r) return null;
      return this.mark<NumExpr>({ kind: "binary", op, left: l, right: r, at: this.at(e), label: this.label(e) }, e);
    }
    if (ts.isConditionalExpression(e)) {
      const known = this.knownCondition(e.condition);
      if (known !== undefined) return this.num(known ? e.whenTrue : e.whenFalse);
      const cond = this.bool(e.condition);
      const whenTrue = this.num(e.whenTrue);
      const whenFalse = this.num(e.whenFalse);
      if (!whenTrue || !whenFalse) return null;
      return this.mark<NumExpr>({ kind: "ternary", cond, whenTrue, whenFalse, at: this.at(e), label: this.label(e) }, e);
    }
    if (ts.isCallExpression(e)) return this.callValue(e);
    this.c.error(e, "Expected a number: a value, a variable, or arithmetic over them.");
    return null;
  }

  /** A read as a number of the program; one that is a boolean of its own (`isHuman`) counts 1 or 0. */
  private readValue(v: ReadValue, at: TS.Node): NumExpr {
    const read = this.mark<NumExpr>({ kind: "read", read: v.read, at: this.at(at), label: this.label(at) }, at);
    if (v.equals === undefined) return read;
    const cond = this.mark<BoolExpr>({ kind: "compare", op: "==", left: read, right: num(v.equals), at: this.at(at), label: this.label(at) }, at);
    return this.mark<NumExpr>({ kind: "ternary", cond, whenTrue: num(1), whenFalse: num(0), at: this.at(at), label: this.label(at) }, at);
  }

  /** A read as a condition: `isHuman(p)` is its byte being 2, a number is tested `!= 0`. */
  private readBool(v: ReadValue, at: TS.Node): BoolExpr {
    const read = this.mark<NumExpr>({ kind: "read", read: v.read, at: this.at(at), label: this.label(at) }, at);
    if (v.equals === undefined) return this.mark<BoolExpr>({ kind: "test", expr: read, at: this.at(at), label: this.label(at) }, at);
    return this.mark<BoolExpr>({ kind: "compare", op: "==", left: read, right: num(v.equals), at: this.at(at), label: this.label(at) }, at);
  }

  /**
   * A call that reads the game — `minerals(P1)`, `deaths(P1, unit)` without its comparison — made
   * now, with its arguments, which are known when the script is built; what it returns says where
   * the value is. Undefined when the call is not one; null, with a diagnostic, when it failed.
   */
  private readCall(e: TS.CallExpression): ReadValue | null | undefined {
    const callee = this.evaluate(e.expression)?.value;
    const reads = isReader(callee) || (isBuilder(callee) && callee.kind === "condition" && READ_ARITY.get(callee.ident) === e.arguments.length);
    if (!reads) return undefined;
    const args: unknown[] = [];
    for (const a of e.arguments) {
      const h = this.evaluate(a);
      if (!h || isRead(h.value)) { this.notConstant(a, "What to read"); return null; }
      args.push(h.value);
    }
    let out: unknown;
    try { out = (callee as (...a: unknown[]) => unknown)(...args); } catch (err) { throw new ValueError(e, err instanceof Error ? err.message : String(err)); }
    if (!isRead(out)) { this.c.error(e, "Expected a read."); return null; }
    return out;
  }

  /** What a method or a getter gave, as a number. */
  private numberOf(call: Call | null, e: TS.Expression): NumExpr | null {
    if (!call) return null;
    if (call.result?.kind !== "number") { this.c.error(e, `${call.name ?? "This"} does not give a number.`); return null; }
    return this.mark<NumExpr>({ kind: "call", call }, e);
  }

  /** A call as a number: a function of the body or a game function (its result), or an intrinsic over variables. */
  private callValue(e: TS.CallExpression): NumExpr | null {
    const { ts } = this;
    const ofText = this.textNumber(e);
    if (ofText !== undefined) return ofText;
    const parsed = this.parseCall(e, false);
    if (parsed !== undefined) return parsed ? this.mark<NumExpr>({ kind: "call", call: parsed }, e) : null;
    if (this.promiseCall(e)) return this.raceValue(e, "number") as NumExpr | null;
    if (this.isLibraryCall(e, "start")) return this.startValue(e);
    if (this.isLibraryCall(e, "lines")) return this.uiLinesValue(e);
    if (this.isLibraryCall(e, "sync")) return this.syncValue(e);
    if (isOnCall(this.ts, this.c.checker, e)) return this.onEventValue(e);
    const method = this.methodCall(e);
    if (method !== undefined) return this.numberOf(method, e);
    if (ts.isIdentifier(e.expression) && (e.expression.text === "parseInt" || e.expression.text === "Number" || e.expression.text === "parseFloat") && !this.gameDeclaration(e.expression)) {
      this.c.error(e, `${e.expression.text}() of a text of the program is not something the game can do yet: keep the number in a variable of its own, and make the text from it.`);
      return null;
    }
    if (ts.isPropertyAccessExpression(e.expression) && SEARCHES.has(e.expression.name.text)) {
      const over = this.overOf(e.expression.expression);
      if (over) return this.searchCall(e, over, e.expression.name.text, "number") as NumExpr | null;
    }
    if (ts.isPropertyAccessExpression(e.expression)) {
      const list = this.arrayOf(e.expression.expression) ?? this.listHere(e.expression.expression);
      if (list?.kind === "array") {
        const out = this.arrayCall(e, list.a, e.expression.name.text, "number");
        return out && out !== true ? (out as NumExpr) : null;
      }
      if (list?.kind === "hash") {
        const out = this.hashMethod(e, list, e.expression.name.text, "number");
        return out && out !== true ? (out as NumExpr) : null;
      }
      if (list?.kind === "texts") {
        if (e.expression.name.text === "indexOf") return this.textsSearch(e, list, "indexOf") as NumExpr | null;
        if (e.expression.name.text === "lastIndexOf") return this.textsSearch(e, list, "lastIndexOf") as NumExpr | null;
        this.c.error(e, `${list.name}.${e.expression.name.text}(…) is not a number: an array of texts has indexOf(text), lastIndexOf(text) and length for those.`);
        return null;
      }
      const made = list?.kind === "keyed" ? list : !list && e.arguments.length && !this.evaluate(e.arguments[0]) ? this.collectionOf(e.expression.expression) : undefined;
      if (made) {
        const out = this.keyedCall(e, made, e.expression.name.text, "number");
        return out && out !== true ? (out as NumExpr) : null;
      }
    }
    {
      const kind = this.kindOf(this.c.checker.getTypeAtLocation(e));
      const decl = ts.isIdentifier(e.expression) ? this.gameDeclaration(e.expression) : undefined;
      if (decl && ts.isFunctionDeclaration(decl) && kind !== "number") { this.c.error(e, `${(e.expression as TS.Identifier).text} does not return a number.`); return null; }
      const call = this.userCall(e);
      if (call === null) return null;
      if (call) return call.result ? this.mark<NumExpr>({ kind: "call", call }, e) : (this.c.error(e, "This function does not return a number."), null);
    }
    const args = (n: number, what: string): NumExpr[] | null => {
      if (e.arguments.length !== n) { this.c.error(e, `${what} takes ${n} argument${n === 1 ? "" : "s"}.`); return null; }
      const out: NumExpr[] = [];
      for (const a of e.arguments) { const l = this.num(a); if (!l) return null; out.push(l); }
      return out;
    };
    const intrinsic = (name: "min" | "max" | "abs", list: NumExpr[]): NumExpr => this.mark<NumExpr>({ kind: "intrinsic", name, args: list, at: this.at(e), label: this.label(e) }, e);
    if (this.isLibraryCall(e, "random")) {
      if (e.arguments.length !== 1) { this.c.error(e, "random() is a coin toss, a boolean; random(n) is a number from 0 to n − 1."); return null; }
      const bound = this.num(e.arguments[0]);
      return bound ? this.mark<NumExpr>({ kind: "randomInt", bound, at: this.at(e), label: this.label(e) }, e) : null;
    }
    const read = this.readCall(e);
    if (read !== undefined) return read ? this.readValue(read, e) : null;
    for (const to of ["u32", "i32"] as const) {
      if (!this.isLibraryCall(e, to)) continue;
      // The same 32 bits, read the other way: nothing is computed.
      const a = args(1, `${to}()`);
      return a ? this.mark<NumExpr>({ kind: "cast", to, expr: a[0], at: this.at(e) }, e) : null;
    }
    if (this.isLibraryCall(e, "clamp")) {
      const a = args(3, "clamp()");
      if (!a) return null;
      return intrinsic("min", [intrinsic("max", [a[0], a[1]]), a[2]]);
    }
    const callee = this.evaluate(e.expression)?.value;
    if (isGameFunction(callee)) {
      const kind = this.kindOf(this.c.checker.getTypeAtLocation(e));
      if (kind !== "number") { this.c.error(e, "This game function does not return a number."); return null; }
      const call = this.gameCall(e, callee);
      return call?.result ? this.mark<NumExpr>({ kind: "call", call }, e) : null;
    }
    if (callee === Math.floor || callee === Math.trunc || callee === Math.round || callee === Math.ceil) {
      // Of a whole number nothing at all; of a fixed one, what numbers.ts makes of it.
      const name = callee === Math.floor ? "floor" : callee === Math.trunc ? "trunc" : callee === Math.round ? "round" : "ceil";
      const a = args(1, `Math.${name}()`);
      return a ? this.mark<NumExpr>({ kind: "intrinsic", name, args: a, at: this.at(e), label: this.label(e) }, e) : null;
    }
    if (this.isLibraryCall(e, "fixed")) {
      // A whole number as a fixed one: 3 is 3.0, so that 3 / fixed(2) is 1.5.
      const a = args(1, "fixed()");
      return a ? this.mark<NumExpr>({ kind: "cast", to: "fixed", expr: a[0], at: this.at(e) }, e) : null;
    }
    if (callee === Math.sqrt || callee === Math.sin || callee === Math.cos) {
      const name = callee === Math.sqrt ? "sqrt" : callee === Math.sin ? "sin" : "cos";
      const a = args(1, `Math.${name}()`);
      return a ? this.mark<NumExpr>({ kind: "intrinsic", name, args: a, at: this.at(e), label: this.label(e) }, e) : null;
    }
    if (callee === Math.tan) {
      // sin over cos, of the angle once.
      const a = args(1, "Math.tan()");
      if (!a) return null;
      const x = this.temp(a[0], e);
      const at = this.at(e), label = this.label(e);
      const sin: NumExpr = { kind: "intrinsic", name: "sin", args: [x], at, label };
      const cos: NumExpr = { kind: "intrinsic", name: "cos", args: [x], at, label };
      return this.mark<NumExpr>({ kind: "binary", op: "/", left: sin, right: cos, at, label }, e);
    }
    if (callee === Math.atan2 || callee === Math.atan) {
      const a = callee === Math.atan2 ? args(2, "Math.atan2()") : args(1, "Math.atan()");
      if (!a) return null;
      return this.mark<NumExpr>({ kind: "intrinsic", name: "atan2", args: callee === Math.atan2 ? a : [a[0], num(1)], at: this.at(e), label: this.label(e) }, e);
    }
    if (callee === Math.hypot) {
      // The square root of the sum of the squares, each side once.
      if (e.arguments.length < 1) { this.c.error(e, "Math.hypot() takes at least one argument."); return null; }
      const at = this.at(e), label = this.label(e);
      let sum: NumExpr | null = null;
      for (const arg of e.arguments) {
        const v = this.num(arg);
        if (!v) return null;
        const x = this.temp(v, arg);
        const sq: NumExpr = { kind: "binary", op: "*", left: x, right: x, at, label };
        sum = sum ? { kind: "binary", op: "+", left: sum, right: sq, at, label } : sq;
      }
      return this.mark<NumExpr>({ kind: "intrinsic", name: "sqrt", args: [sum!], at, label }, e);
    }
    if (callee === Math.abs) {
      const a = args(1, "Math.abs()");
      return a ? intrinsic("abs", [a[0]]) : null;
    }
    if (callee === Math.pow) {
      if (e.arguments.length !== 2) { this.c.error(e, "Math.pow() takes 2 arguments."); return null; }
      return this.power(e.arguments[0], e.arguments[1], e);
    }
    if (callee === Math.sign) {
      // 1, −1 or 0, the number read as signed, as JavaScript's is.
      const a = args(1, "Math.sign()");
      if (!a) return null;
      const at = this.at(e), label = this.label(e);
      const x = this.temp(a[0], e);
      const below: NumExpr = { kind: "ternary", cond: { kind: "compare", op: "<", left: x, right: num(0), at, label }, whenTrue: num(-1), whenFalse: num(0), at, label };
      return this.mark<NumExpr>({ kind: "ternary", cond: { kind: "compare", op: ">", left: x, right: num(0), at, label }, whenTrue: num(1), whenFalse: below, at, label }, e);
    }
    if (callee === Math.log2) {
      // The place of the highest bit set — floor(log2 x) of a whole number — found by halving: five comparisons, each
      // with a power of two. Of 0 it is 0 (JavaScript's −Infinity is no number of the game).
      const a = args(1, "Math.log2()");
      if (!a) return null;
      const at = this.at(e), label = this.label(e);
      const x = this.temp(a[0], e);
      const between = (lo: number, hi: number): NumExpr => {
        if (lo === hi) return num(lo);
        const mid = (lo + hi + 1) >> 1;
        return { kind: "ternary", cond: { kind: "compare", op: ">=", left: x, right: num(2 ** mid), at, label, unsigned: true }, whenTrue: between(mid, hi), whenFalse: between(lo, mid - 1), at, label };
      };
      return this.mark<NumExpr>(between(0, 31), e);
    }
    if (callee === Math.min || callee === Math.max) {
      if (e.arguments.length === 0) { this.c.error(e, "Math.min / Math.max take at least one argument."); return null; }
      let acc: NumExpr | null = null;
      const take = (l: NumExpr) => { acc = acc ? intrinsic(callee === Math.min ? "min" : "max", [acc, l]) : l; };
      for (const a of e.arguments) {
        // `Math.max(...xs)`: each cell of an array of the program, its length known when the script is built.
        if (ts.isSpreadElement(a)) {
          const list = this.listOf(a.expression);
          if (list?.kind !== "array" || list.a.kind !== "number") { this.c.error(a, "Math.min / Math.max spread an array of numbers of the program: Math.max(...xs)."); return null; }
          if (!isFixedSize(list.a)) { this.c.error(a, `${list.a.name} ${list.a.dynamic ? "grows" : "is not as long in every row"}, so it may be empty, where Math.max(...) is -Infinity, which no number of the game is: xs.reduce((m, x) => Math.max(m, x), 0) says what an empty one gives.`.replace("xs.", `${list.a.name}.`)); return null; }
          for (let i = 0; i < list.a.length; i++) take({ kind: "element", array: list.a.id, index: num(i), at: this.at(a) });
          continue;
        }
        const l = this.num(a);
        if (!l) return null;
        take(l);
      }
      return acc;
    }
    if (isBuilder(callee)) { this.c.error(e, callee.kind === "condition" ? "This is a condition; test it in an if or a while." : "This is an action; it stands as a statement."); return null; }
    if (typeof callee === "function" && this.keepsState(e)) {
      this.c.error(e, `${e.expression.getText()}() changes what it keeps between calls, but that was made when the script was built, where the game cannot change it. Make it inside the program, or keep what changes in a let of the program.`);
      return null;
    }
    if (typeof callee === "function") { this.c.error(e, "This helper is computed when the script is built and cannot take a variable of the program. Write it as a game() function to run it in the game."); return null; }
    this.notConstant(e, "A call's arguments");
    return null;
  }

  /**
   * An action with arguments from the program: `setResources(P1, "add", n, "ore")`,
   * `createUnit(P2, m.unit, count, at)`. The record is built with each such place as 0;
   * the backend does the action with the expressions' values in those fields.
   */
  private actionWithVars(e: TS.CallExpression, ident: string, def: Parameters<typeof scriptParams>[0]) {
    const parts = this.actionParts(e, ident, def);
    if (parts) this.emit({ kind: "action", ...parts, at: this.at(e), label: this.label(e) }, e);
  }

  /** An action's record and what the program fills in of it; null with a diagnostic. `known`: a call all of whose arguments are known is taken too. */
  private actionParts(e: TS.CallExpression, ident: string, def: Parameters<typeof scriptParams>[0], known = false): { record: ActionRecord; variables?: ActionVariable[]; text?: TextExpr } | null {
    const params = scriptParams(def);
    const values: unknown[] = [];
    const variables: { index: number; expr: NumExpr }[] = [];
    let text: TextExpr | undefined;
    for (let i = 0; i < e.arguments.length; i++) {
      const a = e.arguments[i];
      const h = this.evaluate(a);
      // A read is the program's value, not the script's: it takes the variable's place.
      if (h && !isGameValue(h.value)) { values.push(h.value); continue; }
      const p = params[i];
      if (!p) { this.c.error(a, `${ident} takes ${params.length} argument${params.length === 1 ? "" : "s"}.`); return null; }
      if (p.arg.kind === "text") {
        // The program's text: one of the map's table goes in as its id; one that was made goes through a string the build keeps for this kind of field.
        const given = this.text(a);
        if (!given) return null;
        if (!textHasId(given, this.keptAs) && !MADE_TEXT_ACTIONS.has(def.type)) { this.c.error(a, `${ident}'s text is one the game looks up by number, and this text is made while the map is played. The objectives, a leaderboard's label and a transmission's text take a made text; print() and displayText() show one in the chat area; here it has to be a text written in the script.`); return null; }
        text = given;
        values.push("");
        continue;
      }
      const eligible = ((p.arg.kind === "amount" || p.arg.kind === "duration") && ACTIONS_WITH_MODIFIER.has(def.type)) || (p.arg.kind === "count" && COUNT_ACTIONS.has(def.type)) || p.arg.kind === "unit" || p.arg.kind === "player" || p.arg.kind === "location";
      if (!eligible) {
        this.c.error(a, `${ident}'s ${p.name} must be known when the script is built. A player, a location, a unit type, a unit count (createUnit, killUnitAt, removeUnitAt, giveUnits) and an amount with a modifier (setResources, setDeaths, setScore, setCountdownTimer) can be a variable of the program.`);
        return null;
      }
      const expr = this.num(a);
      if (!expr) return null;
      variables.push({ index: i, expr });
      // The record is built with a stand-in: a unit type and a player any action takes, 0 elsewhere.
      values.push(0);
    }
    if (!variables.length && !text && !known) { this.notConstant(e, "A call's arguments"); return null; }
    let record: ActionRecord;
    try {
      const built = (this.evaluate(e.expression)!.value as (...a: unknown[]) => unknown)(...values);
      if (!isAction(built)) { this.c.error(e, "Expected an action."); return null; }
      record = built.record;
    } catch (err) {
      throw new ValueError(e, err instanceof Error ? err.message : String(err));
    }
    const list: ActionVariable[] = variables.map((v) => {
      const p = params[v.index];
      if (p.arg.kind === "player" || p.arg.kind === "location") this.placing(v.expr);
      return { field: p.arg.field as keyof ActionRecord, bits: p.arg.kind === "count" ? 8 : p.arg.kind === "unit" ? 16 : 32, name: p.name, expr: v.expr, ...(p.arg.kind === "player" || p.arg.kind === "location" ? { among: FIELD_AMONG[p.arg.kind] } : {}) };
    });
    return { record: { ...record }, ...(list.length ? { variables: list } : {}), ...(text ? { text } : {}) };
  }

  /* ── Units on the map, and the game's tables ── */

  /** `u.hp`, `target?.kills`: the unit and the member's name, when the object is a unit of the game. */
  private unitMember(expr: TS.Expression): { unit: UnitExpr; name: string } | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (!ts.isPropertyAccessExpression(e) || !ts.isIdentifier(e.name) || !this.isUnitTyped(e.expression)) return null;
    const unit = this.pinnedUnits.get(this.unwrap(e.expression)) ?? this.unitExpr(e.expression);
    return unit ? { unit, name: e.name.text } : null;
  }

  /** A unit of the game, or none: a variable, `null`, a pick (`first(…)`), a function's result. Null, with a diagnostic, otherwise. */
  private unitExpr(expr: TS.Expression): UnitExpr | null {
    const { ts } = this;
    const e = this.unwrap(expr);
    const h = this.evaluate(expr);
    if (h) {
      if (h.value === null || h.value === undefined) return NO_UNIT;
      if (isUnitPick(h.value)) return this.pick(h.value, e);
      if (isSelected(h.value)) return this.mark<UnitExpr>({ kind: "selected", index: h.value.index, at: this.at(e) }, e);
      if (!isAction(h.value) || !MAKES_UNIT.has(h.value.record.type)) { this.c.error(e, `Expected a unit of the game, got ${describe(h.value)}.`); return null; }
      // `n > 2 ? createUnit(…) : null`, which of the two known when the script is built.
      const way = ts.isConditionalExpression(e) ? this.evaluate(e.condition) : undefined;
      if (way && ts.isConditionalExpression(e)) return this.unitExpr(way.value ? e.whenTrue : e.whenFalse);
      // The call itself (`return createUnit(…)`); a function's of the script's is walked, below, and makes its unit there.
      if (this.isCreateUnit(e)) return this.makeUnit(e, { record: h.value.record });
      if (!ts.isCallExpression(e)) { this.c.error(e, "This is an action kept when the script was built, not a unit: each use of it would make another. Call createUnit() in the program, where the unit is wanted; for a list of them, say that it holds units: const squad: (Unit | null)[] = [createUnit(…), …]."); return null; }
    }
    if (this.isCreateUnit(e)) {
      const callee = this.evaluate(e.expression)?.value;
      if (!isBuilder(callee)) { this.notConstant(e, "createUnit()"); return null; }
      const parts = this.actionParts(e, callee.ident, callee.def as Parameters<typeof scriptParams>[0], true);
      return parts && this.makeUnit(e, parts);
    }
    const asked = this.unitAsk(e);
    if (asked === null) return null;
    if (asked && isUnitPick(asked.value)) return this.pick(asked.value, e, asked.parts);
    const got = ts.isCallExpression(e) ? this.methodCall(e) : this.getterCall(e);
    if (got !== undefined) {
      if (got && got.result?.kind !== "unit") { this.c.error(e, `${got.name ?? "This"} does not give a unit.`); return null; }
      return got ? this.mark<UnitExpr>({ kind: "call", call: got }, e) : null;
    }
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) && (e.name.text === "orderTarget" || e.name.text === "moveTarget") && this.isUnitTyped(e.expression)) {
      const of = this.unitExpr(e.expression);
      return of ? this.mark<UnitExpr>({ kind: e.name.text === "orderTarget" ? "unitOrderTarget" : "unitMoveTarget", unit: of, at: this.at(e) }, e) : null;
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const kept = this.bindingOf(e);
      if (kept?.kind === "unitAt") return this.unitAtPlaces(kept, e);
    }
    if (ts.isElementAccessExpression(e)) {
      const of = this.arrayOf(e.expression);
      if (of?.kind === "units") {
        const h = this.evaluate(e.argumentExpression);
        const index = h ? (() => { const i = this.asInteger(h, e.argumentExpression); return i === null ? null : num(i); })() : this.num(e.argumentExpression);
        return index ? this.unitAtIndex(of, index, e) : null;
      }
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "pop" && e.arguments.length === 0) {
      const of = this.bindingOf(e.expression.expression);
      if (of?.kind === "units") {
        // The unit that was last, which the array then no longer has: the three numbers popped together.
        const parts = this.unitArrays(of).map(([a]) => { a.dynamic = true; return { kind: "pop" as const, array: a.id, at: this.at(e) }; });
        return this.mark<UnitExpr>({ kind: "unitAt", ptr: parts[0], epd: parts[1], uid: parts[2], at: this.at(e) }, e);
      }
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const b = this.bindingOf(e);
      if (b?.kind === "var" && b.v.kind === "unit") return unitRef(b.v);
      this.c.error(e, "Expected a unit of the game: a variable holding one, first(…), nearest(…) or randomUnit(…).");
      return null;
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && (e.expression.name.text === "find" || e.expression.name.text === "findLast")) {
      // `squad.find((u) => u.hp < 50)`, `unitsOf(P1).find(…)`: the unit, or none.
      const over = this.overOf(e.expression.expression);
      if (over) return this.searchCall(e, over, e.expression.name.text, "unit") as UnitExpr | null;
    }
    if (ts.isCallExpression(e)) {
      const user = this.userCall(e);
      if (user === null) return null;
      let call: Call | undefined = user;
      if (!call) {
        const callee = this.evaluate(e.expression)?.value;
        if (isGameFunction(callee)) call = this.gameCall(e, callee);
        else if (madeUnit(this.c.checker, this.c.checker.getTypeAtLocation(e))) { this.c.error(e, "A program is given the unit createUnit() makes by a function it calls by its own name: write this one as function name(…) { … }, in the program or at the top of the file, or call createUnit() here."); return null; }
        else { this.notConstant(e, "What picks the unit (the type, the owner, the location)"); return null; }
      }
      if (!call?.result || call.result.kind !== "unit") { if (call) this.c.error(e, "This function does not return a unit."); return null; }
      return this.mark<UnitExpr>({ kind: "call", call }, e);
    }
    if (ts.isConditionalExpression(e)) { this.c.error(e, "Choose the unit with an if: let u = a; if (…) u = b;"); return null; }
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) { this.c.error(e, "Choose the unit with an if: let u = a; if (!u) u = b;. (Two units tested together are a condition: if (a && b).)"); return null; }
    this.c.error(e, "Expected a unit of the game.");
    return null;
  }

  /** Whether a call stands as a statement and every return of the function called is a createUnit(…): nobody is given the unit, and the call is the actions. */
  private actsAsStatement(call: TS.Expression, decl: TS.Node, body: TS.Block | TS.Expression, type: TS.Type): boolean {
    const { ts } = this;
    let top: TS.Node = call;
    while (ts.isParenthesizedExpression(top.parent)) top = top.parent;
    if (!ts.isCallExpression(call) || !ts.isExpressionStatement(top.parent) || !madeUnit(this.c.checker, type) || (decl as TS.SignatureDeclaration).type) return false;
    const made = (e: TS.Expression | undefined): boolean => !!e && ts.isCallExpression(this.unwrap(e)) && ["createUnit", "createUnitWithProperties"].includes(libraryCallName(ts, this.c.checker, this.unwrap(e) as TS.CallExpression) ?? "");
    if (!ts.isBlock(body)) return made(body);
    let all = true;
    // (`if (k > 3) return;` before it gives nobody anything either.)
    let some = false;
    const look = (n: TS.Node): void => { if (ts.isFunctionLike(n)) return; if (ts.isReturnStatement(n) && n.expression) { if (made(n.expression)) some = true; else all = false; } ts.forEachChild(n, look); };
    look(body);
    return all && some;
  }

  /** Whether a call is `createUnit(…)` or `createUnitWithProperties(…)`. */
  private isCreateUnit(e: TS.Expression): e is TS.CallExpression {
    return this.isLibraryCall(e, "createUnit") || this.isLibraryCall(e, "createUnitWithProperties");
  }

  /** `const u = createUnit(…)`: the action, then the unit it made, or none. One unit for one player: of several, which would it be? */
  private makeUnit(e: TS.CallExpression, a: { record: ActionRecord; variables?: ActionVariable[] }): UnitExpr | null {
    const at = this.at(e), label = this.label(e), { record } = a;
    const varies = (f: keyof ActionRecord) => a.variables?.some((v) => v.field === f);
    if (varies("modifier") || record.modifier !== 1) { this.c.error(e, "createUnit() gives the unit it made when it makes one: write a count of 1 here, and a loop for more."); return null; }
    if (!varies("player") && record.player > 11 && record.player !== CURRENT_PLAYER) { this.c.error(e, "createUnit() gives the unit it made for one player, and this is a group, each of whose players gets one: name the player, or loop over them."); return null; }
    const decl = this.newVar("(the unit made)", "unit", at, { temp: true }), result = this.newVar("(createUnit result)", "unit", at, { temp: true });
    const body: Stmt[] = [
      { kind: "declare", decl, init: NO_UNIT, at, label },
      { kind: "action", record: { ...record }, ...(a.variables?.length ? { variables: a.variables } : {}), made: decl.id, at, label },
      { kind: "return", value: unitRef(decl), at, label } as Stmt,
    ];
    return this.mark<UnitExpr>({ kind: "call", call: { name: "createUnit", at, label, params: [], result: { decl: result, kind: "unit" }, body } }, e);
  }

  private pick(v: UnitPickValue, at: TS.Node, parts: AskParts = {}): UnitExpr | null {
    const ask = this.askOf(v.filter, parts, v.near);
    return ask && this.mark<UnitExpr>({ kind: "pick", by: v.by, ...ask, ...(v.mouse !== undefined ? { mouse: v.mouse, within: v.within ?? 48 } : {}), at: this.at(at), label: this.label(at) }, at);
  }

  /** `u.hp` as a number. */
  private unitField(e: TS.Node, m: { unit: UnitExpr; name: string }): NumExpr | null {
    if ((UNIT_FLAGS as readonly string[]).includes(m.name)) {
      const flag = this.mark<BoolExpr>({ kind: "unitFlag", unit: m.unit, flag: m.name as UnitFlag, at: this.at(e), label: this.label(e) }, e);
      return this.mark<NumExpr>({ kind: "ternary", cond: flag, whenTrue: num(1), whenFalse: num(0), at: this.at(e), label: this.label(e) }, e);
    }
    if (!(UNIT_NUM_FIELDS as readonly string[]).includes(m.name)) { this.c.error(e, `A unit has no ${m.name} to read.`); return null; }
    return this.mark<NumExpr>({ kind: "unitField", unit: m.unit, field: m.name as UnitNumField, at: this.at(e), label: this.label(e) }, e);
  }

  private unitWrite(e: TS.Node, m: { unit: UnitExpr; name: string }, value: NumExpr | BoolExpr) {
    if (!UNIT_WRITABLE.has(m.name)) {
      const why = m.name === "x" || m.name === "y" ? "the game ends when a unit's position is written; move a unit with order(), or moveUnit()"
        : m.name === "owner" ? "give() changes the owner" : m.name === "cloaked" ? "the game showed nothing when the cloak flags were written" : "the game keeps it for itself";
      this.c.error(e, `A unit's ${m.name} is read only: ${why}.`);
      return;
    }
    this.emit({ kind: "unitWrite", unit: m.unit, field: m.name as UnitNumField | UnitFlag, value, at: this.at(e), label: this.label(e) }, e);
  }

  /** `u.hp = 40`, `u.energy += 50`, `u.invincible = true`. */
  private unitAssign(e: TS.BinaryExpression, m: { unit: UnitExpr; name: string }, op: TS.SyntaxKind) {
    const { ts } = this;
    if ((UNIT_FLAGS as readonly string[]).includes(m.name)) {
      if (op !== ts.SyntaxKind.EqualsToken) { this.c.error(e, "Booleans take = only."); return; }
      this.unitWrite(e, m, this.boolValue(e.right));
      return;
    }
    // (`createUnit(…)!.hp -= 50`: the unit once, for the reading and the writing.)
    if (op !== ts.SyntaxKind.EqualsToken && worksOnce(m.unit)) m = { ...m, unit: this.unitTemp(m.unit, e.left) };
    const rhs = this.num(e.right);
    if (!rhs) return;
    if (op === ts.SyntaxKind.EqualsToken) { this.unitWrite(e, m, rhs); return; }
    const arith = compoundOp(ts, op);
    const now = arith ? this.unitField(e.left, m) : null;
    if (!arith) { this.c.error(e, "Only = += -= *= /= %= &= |= ^= <<= >>= assign a number."); return; }
    if (now) this.unitWrite(e, m, this.mark<NumExpr>({ kind: "binary", op: arith, left: now, right: rhs, at: this.at(e), label: this.label(e) }, e));
  }

  /** `u.kill()`, `u.order("move", locations.Exit)`, `u.damage({ percent: 50 })`: what a unit is told to do. */
  private unitCall(e: TS.CallExpression, m: { unit: UnitExpr; name: string }) {
    const { ts } = this;
    const known = (i: number, what: string): unknown => {
      const a = e.arguments[i];
      if (!a) { this.c.error(e, `${m.name}() takes ${what}.`); return undefined; }
      const h = this.evaluate(a);
      if (!h || isGameValue(h.value)) { this.notConstant(a, what[0].toUpperCase() + what.slice(1)); return undefined; }
      return h.value;
    };
    const emit = (verb: UnitVerb) => { this.emit({ kind: "unitDo", unit: m.unit, verb, at: this.at(e), label: this.label(e) }, e); };
    const location = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 255;
    switch (m.name) {
      case "kill": case "remove":
        if (e.arguments.length) { this.c.error(e, `${m.name}() takes no arguments.`); return; }
        emit({ do: m.name });
        return;
      case "give": {
        const to = known(0, "the player who gets the unit");
        if (to === undefined) return;
        if (typeof to !== "number" || !Number.isInteger(to) || !((to >= 0 && to < 12) || to === CURRENT_PLAYER)) { this.c.error(e.arguments[0], "give() takes one player: P1 … P12 or CurrentPlayer."); return; }
        emit({ do: "give", to });
        return;
      }
      case "order": {
        const order = known(0, "the order: \"move\", \"patrol\" or \"attack\"");
        const target = order === undefined ? undefined : known(1, "the location to go to");
        if (order === undefined || target === undefined) return;
        if (typeof order !== "string" || !ORDERS.includes(order)) { this.c.error(e.arguments[0], `order() takes "move", "patrol" or "attack", got ${describe(order)}.`); return; }
        if (!location(target)) { this.c.error(e.arguments[1], "order() takes one of locations.* to go to."); return; }
        emit({ do: "order", order: order as "move" | "patrol" | "attack", target });
        return;
      }
      case "locate": {
        const at = known(0, "the location to centre on the unit");
        if (at === undefined) return;
        if (!location(at) || at === 64) { this.c.error(e.arguments[0], "locate() takes one of locations.*, which is moved onto the unit (not Anywhere)."); return; }
        emit({ do: "locate", location: at });
        return;
      }
      case "gather": {
        const a = e.arguments[0];
        if (!a || e.arguments.length > 1 || !this.isUnitTyped(a)) { this.c.error(e, "gather() takes the mineral field or gas building to gather from."); return; }
        const target = this.unitExpr(a);
        if (target) emit({ do: "gather", target });
        return;
      }
      case "cast": {
        const tech = known(0, "the technology to cast and the unit to cast it at: medic.cast(techs.Restoration, marine)");
        if (tech === undefined) return;
        if (!CAST_ORDERS.some((c) => c.tech === tech)) {
          const name = typeof tech === "number" ? TECH_NAMES[tech] ?? `technology ${tech}` : describe(tech);
          this.c.error(e.arguments[0], `cast() casts techs.Restoration only: ${name} has no cast yet.`);
          return;
        }
        const a = e.arguments[1];
        if (!a || e.arguments.length > 2 || !this.isUnitTyped(a)) { this.c.error(e, "cast() takes the technology and the unit to cast it at: medic.cast(techs.Restoration, marine)."); return; }
        const target = this.unitExpr(a);
        if (target) emit({ do: "cast", tech: tech as number, target });
        return;
      }
      case "stop":
        if (e.arguments.length) { this.c.error(e, "stop() takes no arguments."); return; }
        emit({ do: "stop" });
        return;
      case "damage": case "heal": {
        const a = e.arguments[0];
        if (!a || e.arguments.length > 1) { this.c.error(e, `${m.name}() takes hit points, or { percent: 50 } of the type's maximum.`); return; }
        const literal = this.unwrap(a);
        let percent = false;
        let of: TS.Expression = a;
        if (ts.isObjectLiteralExpression(literal)) {
          const p = literal.properties.length === 1 ? literal.properties[0] : undefined;
          if (!p || !ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) || p.name.text !== "percent") { this.c.error(a, `${m.name}() takes hit points, or { percent: 50 } of the type's maximum.`); return; }
          percent = true;
          of = p.initializer;
        }
        const amount = this.num(of);
        if (amount) emit({ do: m.name, amount, percent });
        return;
      }
      default:
        this.c.error(e.expression, `A unit has no ${m.name}().`);
    }
  }

  /** A cell of the game's tables as a number: `stats(units.TerranMarine).minerals`. */
  private tableRead(v: TableValue, at: TS.Node): NumExpr | null {
    if (v.field.writeOnly) { this.c.error(at, `${v.ident} can be set but not read: ${v.field.special === "speed" ? "a speed is four records of the game's tables" : v.field.special === "name" ? "a name is text" : "the game keeps two copies"}.`); return null; }
    return this.mark<NumExpr>({ kind: "tableRead", cell: { ...v.cell }, at: this.at(at), label: this.label(at) }, at);
  }

  private tableWrite(e: TS.Node, v: TableValue, value: NumExpr | BoolExpr | TextExpr, scaled = false) {
    if (v.field.readonly) { this.c.error(e, `${v.ident} is read only: the game took no write.`); return; }
    this.emit({ kind: "tableWrite", cell: { ...v.cell }, value, ...(scaled ? { scaled: true } : {}), ...(v.field.boolean && value.kind !== "text" ? { boolean: true } : {}), at: this.at(e), label: this.label(e) }, e);
  }

  /** `stats(units.TerranMarine).minerals = 25`, `stats(P3).color = "teal"`, `stats(weapons.GaussRifle).damage += 2`. */
  private tableAssign(e: TS.BinaryExpression, v: TableValue, op: TS.SyntaxKind) {
    const { ts } = this;
    const { field } = v;
    const plain = op === ts.SyntaxKind.EqualsToken;
    const h = this.evaluate(e.right);
    const known = h && !isGameValue(h.value) ? h.value : undefined;
    if (field.special === "name" || field.special === "color") {
      if (!plain) { this.c.error(e, `${v.ident} takes = only.`); return; }
      if (known === undefined && field.special === "name") {
        // A name made while the map is played: the build keeps a string of the table for this unit type and writes the text over it.
        const made = this.text(e.right);
        if (made) this.tableWrite(e, v, made);
        return;
      }
      if (known === undefined) { this.notConstant(e.right, "A colour"); return; }
      if (field.special === "color") {
        try { this.tableWrite(e, v, num(playerColor(known))); } catch (err) { this.c.error(e.right, err instanceof Error ? err.message : String(err)); }
        return;
      }
      if (typeof known !== "string" || known === "" || hasTextMark(known)) { this.c.error(e.right, "A unit type's name is text known when the script is built."); return; }
      this.tableWrite(e, v, { kind: "text", text: known });
      return;
    }
    if (field.boolean) {
      if (!plain) { this.c.error(e, "Booleans take = only."); return; }
      this.tableWrite(e, v, this.boolValue(e.right));
      return;
    }
    if (plain && typeof known === "number" && Number.isFinite(known)) {
      // Known when the script is built: scaled now, so a fraction the cell can hold (1.5 seconds, a Zergling's half supply) is fine.
      const raw = Math.round(known * (field.scale ?? 1));
      const max = cellMax(field.width);
      if (known < 0 || raw > max) { this.c.error(e.right, `${v.ident} holds 0 … ${max / (field.scale ?? 1)}, not ${known}.`); return; }
      if (!field.scale && !Number.isInteger(known)) { this.c.error(e.right, `${v.ident} is a whole number (got ${known}).`); return; }
      this.tableWrite(e, v, num(raw), true);
      return;
    }
    const rhs = this.num(e.right);
    if (!rhs) return;
    if (plain) { this.tableWrite(e, v, rhs); return; }
    const arith = compoundOp(ts, op);
    if (!arith) { this.c.error(e, "Only = += -= *= /= %= &= |= ^= <<= >>= assign a number."); return; }
    const now = this.tableRead(v, e.left);
    if (now) this.tableWrite(e, v, this.mark<NumExpr>({ kind: "binary", op: arith, left: now, right: rhs, at: this.at(e), label: this.label(e) }, e));
  }

  /* ── Booleans ── */

  /** The value stored into a boolean: a constant, a coin toss, a condition tree. */
  private boolValue(expr: TS.Expression): BoolExpr {
    const { ts } = this;
    const e = this.unwrap(expr);
    const h = this.evaluate(expr);
    if (h && typeof h.value === "boolean") return { kind: "const", value: h.value };
    if (this.isLibraryCall(e, "random") && (e as TS.CallExpression).arguments.length === 0) return this.mark<BoolExpr>({ kind: "random", at: this.at(e) }, e);
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
      const v = this.varOf(e.operand);
      if (v && v.kind === "boolean") return { kind: "not", expr: boolRef(v) };
    }
    return this.bool(e);
  }

  /** `rose(c)`: true on the cycle `c` becomes true; `once(c)`: true the first time it holds. */
  private edge(call: TS.CallExpression, kind: "rose" | "once"): BoolExpr {
    if (call.arguments.length !== 1) { this.c.error(call, `${kind}() takes one condition.`); return FALSE; }
    return this.mark<BoolExpr>({ kind: "edge", edge: kind, cond: this.bool(call.arguments[0]), at: this.at(call), label: this.label(call) }, call);
  }

  /** A hoisted value as a condition. */
  private hoistedBool(h: Hoisted, at: TS.Node): BoolExpr {
    const v = h.value;
    if (typeof v === "boolean") return v ? TRUE : FALSE;
    if (typeof v === "number") return v !== 0 ? TRUE : FALSE;
    if (typeof v === "string") return v !== "" ? TRUE : FALSE;
    if (isCondition(v)) return this.conditionOf(v, at);
    if (isRead(v)) return this.readBool(v, at);
    if (isTable(v)) { const read = this.tableRead(v, at); return read ? this.mark<BoolExpr>({ kind: "test", expr: read, at: this.at(at), label: this.label(at) }, at) : FALSE; }
    if (isInput(v)) return this.inputBool(v, at);
    if (isChat(v)) return this.inputBool(v.matched, at);
    if (isMouse(v)) { this.c.error(at, "mouse() is a place on the map, not a condition: compare its x or its y."); return FALSE; }
    if (Array.isArray(v) && v.length > 0 && v.every(isCondition)) return { kind: "and", items: v.map((c) => this.conditionOf(c, at)) };
    if (isAction(v)) { this.c.error(at, "This is an action, not a condition."); return FALSE; }
    // Anything else known when the script is built is true or false as in JavaScript: a note or a rest (null) of a
    // pattern, a clip, a picture — \`if (note) playWav(note)\` in a loop unrolled over them.
    if (v === null || v === undefined) return FALSE;
    if (typeof v === "object" || typeof v === "function") return TRUE;
    this.c.error(at, `Expected a condition, got ${describe(v)}.`);
    return FALSE;
  }

  /** A condition of the game as the program tests it. `disabled(…)` is a trigger's: there, the game skips the condition; a program would hold it, so it is refused instead. */
  private conditionOf(v: ConditionValue, at: TS.Node): BoolExpr {
    if (v.record.flags & ConditionFlag.Disabled) { this.c.error(at, "disabled() switches a condition of a trigger off, which the game then skips. A program tests its conditions: leave this one out, or take disabled() off it."); return FALSE; }
    return this.mark<BoolExpr>({ kind: "cond", record: { ...v.record } }, at);
  }

  /** A condition as a `BoolExpr` tree. */
  private bool(expr: TS.Expression): BoolExpr {
    return this.boolInner(expr, 0);
  }

  private readonly inFound = new Set<TS.Node>();

  /** `if (t?.hp)`, `t?.hp === 5`, `t?.name !== undefined` of a row that may not have been found: it was, and that. */
  private foundAsk(e: TS.Expression, depth: number): BoolExpr | undefined {
    const { ts } = this;
    if (this.inFound.has(e)) return undefined;
    const inner = <T>(fn: () => T): T => { this.inFound.add(e); try { return fn(); } finally { this.inFound.delete(e); } };
    if (!ts.isBinaryExpression(e)) { const truth = this.foundBase(e); return truth && { kind: "and", items: [boolRef(truth), inner(() => this.boolInner(e, depth))] }; }
    const op = compareOp(ts, e.operatorToken.kind);
    const left = op && this.foundBase(e.left), right = op && this.foundBase(e.right), truth = left ?? right;
    if (!op || !truth) return undefined;
    const there = (x: TS.Expression): BoolExpr | null => { const b = this.maybeOf(x); return b ? this.thereOf(b, x) : null; };
    const not = (x: BoolExpr): BoolExpr => ({ kind: "not", expr: x });
    if (op !== "==" && op !== "!=") return { kind: "and", items: [...(left ? [boolRef(left)] : []), ...(right ? [boolRef(right)] : []), inner(() => this.comparison(e, op, depth))] };
    const other = left ? e.right : e.left, none = this.evaluate(other);
    if (none && (none.value === undefined || none.value === null)) {
      const has = there(left ? e.left : e.right), is: BoolExpr = has ? { kind: "and", items: [boolRef(truth), has] } : boolRef(truth);
      return op === "!=" ? is : not(is);
    }
    let same: BoolExpr = { kind: "and", items: [boolRef(truth), inner(() => this.comparison(e, "==", depth))] };
    if (left && right) {
      if (this.maybeOf(e.left) || this.maybeOf(e.right)) { this.c.error(e, "Two fields that may each be missing, of records that may not have been found: test that both were first (if (a && b) …)."); return FALSE; }
      same = { kind: "or", items: [{ kind: "and", items: [not(boolRef(left)), not(boolRef(right))] }, { kind: "and", items: [boolRef(right), ...(same as { items: BoolExpr[] }).items] }] };
    } else if (this.maybeOf(other)) {
      // (Both nothing is the same too: the row not found, or its field missing, and the other missing.)
      const mine = there(left ? e.left : e.right), is: BoolExpr = mine ? { kind: "and", items: [boolRef(truth), mine] } : boolRef(truth);
      same = { kind: "or", items: [{ kind: "and", items: [not(is), not(there(other)!)] }, { kind: "and", items: [is, (same as { items: BoolExpr[] }).items[1]] }] };
    }
    return op === "==" ? same : not(same);
  }

  /** Whether `x`, bound to `b`, holds something: the row it is a field of was found (`t?.o`), and has it. */
  private thereIn(x: TS.Expression, b: Extract<Binding, { kind: "maybe" }>, at: TS.Node): BoolExpr {
    const truth = this.foundBase(x), there = this.thereOf(b, at);
    return truth ? { kind: "and", items: [boolRef(truth), there] } : there;
  }

  private boolInner(expr: TS.Expression, depth: number): BoolExpr {
    const { ts } = this;
    const e = this.unwrap(expr);
    if (depth > 64) { this.c.error(e, "The condition nests too deeply."); return FALSE; }
    const found = this.foundAsk(e, depth);
    if (found) return found;
    // (`a && b` of two units has a unit's type too, and is a test of each.)
    const both = ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken);
    if (!both && this.isUnitTyped(e)) {
      // `if (target)`: there is a unit, and it is still on the map.
      const unit = this.unitExpr(e);
      return unit ? this.mark<BoolExpr>({ kind: "unitAlive", unit, at: this.at(e), label: this.label(e) }, e) : FALSE;
    }
    const h = this.evaluate(expr);
    if (h) return this.hoistedBool(h, e);
    // `open[door]`: the field the door is.
    const picked = this.fieldAtText(e);
    if (picked === null) return FALSE;
    if (picked) return this.pickField<BoolExpr>(picked, (b) => this.valueOf(b, "boolean", e) as BoolExpr | null, (cond, a, b) => ({ kind: "or", items: [{ kind: "and", items: [cond, a] }, { kind: "and", items: [{ kind: "not", expr: cond }, b] }] })) ?? FALSE;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
      const b = this.bindingOf(e.left);
      const caught = b && this.caughtRecords.get(b);
      if (caught) return this.caughtIs(caught, e.right, e);
      // `e instanceof Boss` of a reference (B9): the row's class, one of those that are a Boss (none is none of them).
      const classes = this.refClasses(this.c.checker.getTypeAtLocation(e.left));
      const cls = this.classOf(e.right);
      if (classes && cls) {
        const place = this.num(e.left);
        return place ? this.mark(this.rowIs(place, classes.filter((c) => this.chainOf(c).includes(cls)), e), e) : FALSE;
      }
    }
    if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return { kind: "not", expr: this.boolInner(e.operand, depth + 1) };
    // `isNaN(parseInt(s))`: whether the text has no number at its start, where JavaScript would give NaN.
    if (ts.isCallExpression(e) && e.arguments.length === 1 && this.isGlobal(e.expression) && /^(Number\.)?isNaN$/.test(e.expression.getText(this.body.sf))) {
      const inner = this.unwrap(e.arguments[0]);
      const tested = ts.isCallExpression(inner) ? this.parseCall(inner, true) : undefined;
      if (tested) return this.mark<BoolExpr>({ kind: "call", call: tested }, e);
      if (tested === undefined) { this.c.error(e, "A number of a program is never NaN: isNaN() of one asks whether a text has a number in it — isNaN(parseInt(s)) or isNaN(Number(s))."); return FALSE; }
      return FALSE;
    }
    if (ts.isPropertyAccessExpression(e) && e.name.text === "running" && this.isTaskType(this.c.checker.getTypeAtLocation(e.expression))) {
      const task = this.num(e.expression);
      return task ? { kind: "running", task, at: this.at(e) } : FALSE;
    }
    if ((ts.isCallExpression(e) || ts.isPropertyAccessExpression(e)) && !this.isTextTyped(e)) {
      // `if (s.alive())`, `if (s.ready)`: a method or a getter, tested as any call is.
      const kind = this.kindOf(this.c.checker.getTypeAtLocation(e));
      const got = ts.isCallExpression(e) ? this.methodCall(e) : this.getterCall(e);
      if (got !== undefined) {
        if (got && !kind) this.c.error(e, `${got.name ?? "This"} gives nothing to test; test a variable it sets instead.`);
        return got?.result ? this.mark<BoolExpr>({ kind: "call", call: got }, e) : FALSE;
      }
    }
    const ofTexts = this.textCondition(e);
    if (ofTexts) return ofTexts;
    // `ITEMS[i].sale ?? true`: the value where there is one.
    const optional = ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ? this.maybeOf(e.left) : undefined;
    if (optional && ts.isBinaryExpression(e)) {
      const both = this.bothOf(optional, e), there = this.thereIn(this.unwrap(e.left), both, e), value = this.valueOf(both.value, "boolean", e) as BoolExpr | null;
      if (!value) return FALSE;
      return this.mark<BoolExpr>({ kind: "or", items: [{ kind: "and", items: [there, value] }, { kind: "and", items: [{ kind: "not", expr: there }, this.boolInner(e.right, depth + 1)] }] }, e);
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      // `flags.get(k) ?? false` of a Map over any number: the other value for a key it has not got.
      const left = this.unwrap(e.left);
      const table = ts.isCallExpression(left) && ts.isPropertyAccessExpression(left.expression) && left.expression.name.text === "get" ? this.bindingOf(left.expression.expression) : undefined;
      if (table?.kind === "hash" && ts.isCallExpression(left)) {
        const numeric = table.values?.kind === "number";
        const out = this.hashMethod(left, table, "get", numeric ? "number" : "boolean", e.right);
        if (!out || out === true) return FALSE;
        return numeric ? this.mark<BoolExpr>({ kind: "test", expr: out as NumExpr, at: this.at(e), label: this.label(e) }, e) : (out as BoolExpr);
      }
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return this.mark<BoolExpr>({ kind: "and", items: [this.boolInner(e.left, depth + 1), this.boolInner(e.right, depth + 1)] }, e);
      if (op === ts.SyntaxKind.BarBarToken) return this.mark<BoolExpr>({ kind: "or", items: [this.boolInner(e.left, depth + 1), this.boolInner(e.right, depth + 1)] }, e);
      const cmp = compareOp(ts, op);
      if (cmp) return this.comparison(e, cmp, depth);
      // `if (i % 2)`: a number worked out, true when it is not 0.
      if (this.kindOf(this.c.checker.getTypeAtLocation(e)) === "number" && op < ts.SyntaxKind.FirstAssignment) {
        const value = this.num(e);
        return value ? this.mark<BoolExpr>({ kind: "test", expr: value, at: this.at(e), label: this.label(e) }, e) : FALSE;
      }
      this.c.error(e, "Expected a condition.");
      return FALSE;
    }
    if (ts.isConditionalExpression(e)) {
      // `c ? p : q` as a truth value.
      const known = this.knownCondition(e.condition);
      if (known !== undefined) return this.boolValue(known ? e.whenTrue : e.whenFalse);
      const cond = this.bool(e.condition);
      const whenTrue = this.boolValue(e.whenTrue);
      const whenFalse = this.boolValue(e.whenFalse);
      return this.mark<BoolExpr>({ kind: "ternary", cond, whenTrue, whenFalse, at: this.at(e), label: this.label(e) }, e);
    }
    if (ts.isPropertyAccessExpression(e)) {
      const member = this.unitMember(e);
      if (member) {
        if ((UNIT_FLAGS as readonly string[]).includes(member.name)) return this.mark<BoolExpr>({ kind: "unitFlag", unit: member.unit, flag: member.name as UnitFlag, at: this.at(e), label: this.label(e) }, e);
        const field = this.unitField(e, member);
        return field ? this.mark<BoolExpr>({ kind: "test", expr: field, at: this.at(e), label: this.label(e) }, e) : FALSE;
      }
    }
    if (ts.isElementAccessExpression(e)) {
      const el = this.elementOf(e);
      if (el === null) return FALSE;
      if (el) {
        const cell = { kind: "element" as const, array: el.a.id, index: el.index, at: this.at(e) };
        return el.a.kind === "boolean" ? this.mark<BoolExpr>(cell, e) : this.mark<BoolExpr>({ kind: "test", expr: cell, at: this.at(e), label: this.label(e) }, e);
      }
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      const b = this.bindingOf(e);
      // A unit variable the checker narrowed to null where it is tested is still a unit: there, and on the map.
      if (b?.kind === "var" && b.v.kind === "unit") return this.mark<BoolExpr>({ kind: "unitAlive", unit: unitRef(b.v), at: this.at(e), label: this.label(e) }, e);
      if (b?.kind === "var") return b.v.kind !== "number" ? boolRef(b.v) : this.mark<BoolExpr>({ kind: "test", expr: varRef(b.v), at: this.at(e), label: this.label(e) }, e);
      if (b?.kind === "cell") {
        const cell = { kind: "element" as const, array: b.a.id, index: b.index, at: this.at(e) };
        return b.a.kind === "boolean" ? this.mark<BoolExpr>(cell, e) : this.mark<BoolExpr>({ kind: "test", expr: cell, at: this.at(e), label: this.label(e) }, e);
      }
      if (b?.kind === "record" && b.truth) return boolRef(b.truth);
      // `if (best)` of a number or nothing (B9): there is one, and it is not 0 (or false).
      if (b?.kind === "maybe") {
        const both = this.bothOf(b, e), there = this.thereOf(both, e);
        if (this.isTextTyped(e)) {
          const text = this.valueText(both.value, e);
          return text ? { kind: "and", items: [there, this.mark<BoolExpr>({ kind: "textCompare", op: "!=", left: text, right: { kind: "text", text: "" }, at: this.at(e), label: this.label(e) }, e)] } : FALSE;
        }
        const v = this.valueOf(both.value, b.value.kind === "var" ? (b.value.v.kind as Kind) : b.value.kind === "cell" ? b.value.a.kind : "number", e);
        if (!v) return FALSE;
        return { kind: "and", items: [there, (b.value.kind === "var" && b.value.v.kind === "boolean") || (b.value.kind === "cell" && b.value.a.kind === "boolean") ? v as BoolExpr : this.mark<BoolExpr>({ kind: "test", expr: v as NumExpr, at: this.at(e), label: this.label(e) }, e)] };
      }
      if (b?.kind === "record" && b.ref) return this.mark<BoolExpr>({ kind: "test", expr: b.ref.place, at: this.at(e), label: this.label(e) }, e);
      if (b?.kind === "record") { this.c.error(e, "This is a record; test one of its fields."); return FALSE; }
      if (ts.isIdentifier(e)) this.c.error(e, `${e.text} is not a variable of the program or a condition.`);
      else this.notConstant(e, "A condition");
      return FALSE;
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && SEARCHES.has(e.expression.name.text)) {
      const over = this.overOf(e.expression.expression);
      if (over) {
        // A number (findIndex, a sum) tested as one is `!= 0`, as any number is.
        const numeric = this.kindOf(this.c.checker.getTypeAtLocation(e)) === "number";
        const out = this.searchCall(e, over, e.expression.name.text, numeric ? "number" : "boolean");
        if (!out) return FALSE;
        return numeric ? this.mark<BoolExpr>({ kind: "test", expr: out as NumExpr, at: this.at(e), label: this.label(e) }, e) : (out as BoolExpr);
      }
    }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const list = this.arrayOf(e.expression.expression) ?? this.listHere(e.expression.expression);
      if (list?.kind === "array") {
        // A number of the array (indexOf, a pop of numbers) tested as one is `!= 0`, as any number is.
        const numeric = e.expression.name.text === "indexOf" || (e.expression.name.text === "pop" && list.a.kind === "number");
        const out = this.arrayCall(e, list.a, e.expression.name.text, numeric ? "number" : "boolean");
        if (!out || out === true) return FALSE;
        return numeric ? this.mark<BoolExpr>({ kind: "test", expr: out as NumExpr, at: this.at(e), label: this.label(e) }, e) : (out as BoolExpr);
      }
      if (list?.kind === "texts" && e.expression.name.text === "includes") return (this.textsSearch(e, list, "includes") as BoolExpr | null) ?? FALSE;
      if (list?.kind === "hash") {
        const numeric = e.expression.name.text === "get" && list.values?.kind === "number";
        const out = this.hashMethod(e, list, e.expression.name.text, numeric ? "number" : "boolean");
        if (!out || out === true) return FALSE;
        return numeric ? this.mark<BoolExpr>({ kind: "test", expr: out as NumExpr, at: this.at(e), label: this.label(e) }, e) : (out as BoolExpr);
      }
      const made = list?.kind === "keyed" ? list : !list && e.arguments.length && !this.evaluate(e.arguments[0]) ? this.collectionOf(e.expression.expression) : undefined;
      if (made) {
        // get() of a Map of numbers tested as one is `!= 0`, as any number is.
        const numeric = e.expression.name.text === "get" && made.values?.kind === "number";
        const out = this.keyedCall(e, made, e.expression.name.text, numeric ? "number" : "boolean");
        if (!out || out === true) return FALSE;
        return numeric ? this.mark<BoolExpr>({ kind: "test", expr: out as NumExpr, at: this.at(e), label: this.label(e) }, e) : (out as BoolExpr);
      }
    }
    if (ts.isCallExpression(e)) {
      {
        const decl = ts.isIdentifier(e.expression) ? this.gameDeclaration(e.expression) : undefined;
        if ((decl && ts.isFunctionDeclaration(decl)) || this.fnValueOf(e.expression) || this.fnHeld(e.expression)) return this.callBool(e, () => this.userCall(e) ?? undefined);
      }
      if (this.isLibraryCall(e, "random")) {
        if (e.arguments.length === 0) return this.mark<BoolExpr>({ kind: "random", at: this.at(e) }, e);
        const n = this.callValue(e);
        return n ? this.mark<BoolExpr>({ kind: "test", expr: n, at: this.at(e), label: this.label(e) }, e) : FALSE;
      }
      if (this.isLibraryCall(e, "rose")) return this.edge(e, "rose");
      if (this.isLibraryCall(e, "once")) return this.edge(e, "once");
      if (this.isSleep(e) || this.isLibraryCall(e, "until")) { this.c.error(e, `${this.isSleep(e) ? "sleep" : "until"}() is a statement, not a condition: await it on a line of its own.`); return FALSE; }
      if (this.promiseCall(e)) return (this.raceValue(e, "boolean") as BoolExpr | null) ?? FALSE;
      const read = this.readCall(e);
      if (read !== undefined) return read ? this.readBool(read, e) : FALSE;
      const callee = this.evaluate(e.expression)?.value;
      if (isGameFunction(callee)) return this.callBool(e, () => this.gameCall(e, callee));
      if (isBuilder(callee) && callee.kind === "condition") { this.c.error(e, `A condition's amount is known when the script is built. To compare with a variable of the program, read the value and compare it yourself: ${callee.ident}(…) >= x, without the comparison and the amount inside the call.`); return FALSE; }
      if (isBuilder(callee)) { this.c.error(e, "This is an action, not a condition."); return FALSE; }
      this.notConstant(e, "A condition's arguments");
      return FALSE;
    }
    this.c.error(e, "Expected a condition: a trigger condition, a comparison, a boolean variable, or a combination with && || !.");
    return FALSE;
  }

  /** A call whose result is tested: a boolean result, or a number's `!= 0`. */
  private callBool(e: TS.CallExpression, run: () => Call | undefined): BoolExpr {
    const kind = this.kindOf(this.c.checker.getTypeAtLocation(e));
    if (!kind) { this.c.error(e, "This function returns nothing to test; test a variable it sets instead."); return FALSE; }
    const call = run();
    return call?.result ? this.mark<BoolExpr>({ kind: "call", call }, e) : FALSE;
  }

  /**
   * Whether two numbers, or two conditions, are the same. Two conditions are read twice each — both hold, or neither —
   * so one that does something (`s[k++] === ","`, a call) is worked out before, the two in the script's order.
   */
  private sameValue(l: NumExpr | BoolExpr, r: NumExpr | BoolExpr, kind: Kind, e: TS.Node): BoolExpr {
    if (kind !== "boolean") return { kind: "compare", op: "==", left: l as NumExpr, right: r as NumExpr, at: this.at(e), label: this.label(e) };
    const same = (a: BoolExpr, b: BoolExpr): BoolExpr => ({ kind: "or", items: [{ kind: "and", items: [a, b] }, { kind: "and", items: [{ kind: "not", expr: a }, { kind: "not", expr: b }] }] });
    return isOnce([l, r]) ? this.eachOnce([[l, "boolean"], [r, "boolean"]], e, ([a, b]) => same(a as BoolExpr, b as BoolExpr)) : same(l as BoolExpr, r as BoolExpr);
  }

  /** A condition over values each worked out once, in the order given, whatever `test` makes of them: a call of its own, the values its arguments. */
  private eachOnce(values: [value: NumExpr | BoolExpr, kind: Kind, width?: ReturnType<Structured["widthOf"]>][], at: TS.Node, test: (held: (NumExpr | BoolExpr)[]) => BoolExpr): BoolExpr {
    const where = { at: this.at(at), label: this.label(at) };
    const params = values.map(([init, kind, width]) => ({ decl: this.newVar("(side)", kind, where.at, { temp: true, ...width }), init, label: where.label }));
    const decl = this.newVar("(same)", "boolean", where.at, { temp: true });
    const body: Stmt[] = [{ kind: "return", value: test(params.map((p) => (p.decl.kind === "boolean" ? boolRef(p.decl) : varRef(p.decl)))), ...where }];
    return this.mark<BoolExpr>({ kind: "call", call: { name: "(same)", ...where, params, result: { decl, kind: "boolean" }, body } }, at);
  }

  private comparison(e: TS.BinaryExpression, op: CompareOp, depth: number): BoolExpr {
    // Units: `target != null`, `u == target`.
    if (this.isUnitTyped(e.left) || this.isUnitTyped(e.right)) {
      if (op !== "==" && op !== "!=") { this.c.error(e, "Units compare with == and != only."); return FALSE; }
      const none = (x: TS.Expression) => { const h = this.evaluate(x); return !!h && (h.value === null || h.value === undefined); };
      const side = none(e.left) ? e.right : none(e.right) ? e.left : null;
      let same: BoolExpr;
      if (side) {
        const unit = this.unitExpr(side);
        if (!unit) return FALSE;
        // Not none is "there is one": `target != null` and `if (target)` ask the same.
        same = { kind: "not", expr: this.mark<BoolExpr>({ kind: "unitAlive", unit, at: this.at(e), label: this.label(e) }, e) };
      } else {
        const left = this.unitExpr(e.left);
        const right = this.unitExpr(e.right);
        if (!left || !right) return FALSE;
        same = this.mark<BoolExpr>({ kind: "unitSame", left, right, at: this.at(e), label: this.label(e) }, e);
      }
      return op === "==" ? same : same.kind === "not" ? same.expr : { kind: "not", expr: same };
    }
    // Texts: the same characters, or the order of them.
    if (this.isTextTyped(e.left) && this.isTextTyped(e.right)) {
      // `it.note === "heavy"` of one that may be missing: it is there, and it is that.
      const lm = this.maybeOf(e.left), rm = this.maybeOf(e.right), one = lm ?? rm;
      if (one && !(lm && rm) && (op === "==" || op === "!=")) {
        const both = this.bothOf(one, e), there = this.thereOf(both, e), held = this.valueText(both.value, e), other = this.text(lm ? e.right : e.left);
        if (!held || !other) return FALSE;
        const same: BoolExpr = { kind: "and", items: [there, this.mark<BoolExpr>({ kind: "textCompare", op: "==", left: held, right: other, at: this.at(e), label: this.label(e) }, e)] };
        return op === "==" ? same : { kind: "not", expr: same };
      }
      const left = this.text(e.left);
      const right = this.text(e.right);
      return left && right ? this.mark<BoolExpr>({ kind: "textCompare", op, left, right, at: this.at(e), label: this.label(e) }, e) : FALSE;
    }
    // A number or nothing (B9): against undefined, whether there is one; against a value, there is one and it is that.
    {
      const { ts } = this;
      const maybeOf = (x: TS.Expression) => { const u = this.unwrap(x); const b = ts.isIdentifier(u) || ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u) ? this.bindingOf(u) : undefined; return b?.kind === "maybe" ? b : undefined; };
      const nullish = (x: TS.Expression) => { const h = this.evaluate(x); return !!h && (h.value === null || h.value === undefined); };
      const lm = maybeOf(e.left), rm = maybeOf(e.right);
      let m = lm ?? rm;
      if (m && (op === "==" || op === "!=")) {
        const other = lm ? e.right : e.left;
        if (nullish(other)) { const there = this.thereOf(m, e); return op === "!=" ? there : { kind: "not", expr: there }; }
        m = this.bothOf(m, e);
        const kindM: Kind = m.value.kind === "var" ? (m.value.v.kind as Kind) : m.value.kind === "cell" ? m.value.a.kind : "number";
        const mv = this.valueOf(m.value, kindM, e);
        const width = (x: TS.Expression) => this.widthOf(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(x)));
        let om = maybeOf(other);
        if (!mv) return FALSE;
        if (om) {
          // Both may be nothing: equal when neither is there, or both are and hold the same.
          om = this.bothOf(om, e);
          const ov = this.valueOf(om.value, kindM, e);
          if (!ov) return FALSE;
          const a = this.thereOf(m, e), b = this.thereOf(om, e), v = mv as NumExpr | BoolExpr, w = ov as NumExpr | BoolExpr;
          const equal = (a: BoolExpr, v: NumExpr | BoolExpr, b: BoolExpr, w: NumExpr | BoolExpr): BoolExpr => ({ kind: "or", items: [{ kind: "and", items: [{ kind: "not", expr: a }, { kind: "not", expr: b }] }, { kind: "and", items: [a, b, this.sameValue(v, w, kindM, e)] }] });
          const same = isOnce([a, b]) ? this.eachOnce([[a, "boolean"], [v, kindM, width(e.left)], [b, "boolean"], [w, kindM, width(other)]], e, ([a, v, b, w]) => equal(a as BoolExpr, v, b as BoolExpr, w)) : equal(a, v, b, w);
          return op === "==" ? same : { kind: "not", expr: same };
        }
        const o = kindM === "boolean" ? this.boolInner(other, depth + 1) : this.num(other);
        if (!o) return FALSE;
        const there = this.thereOf(m, e), v = mv as NumExpr | BoolExpr;
        const equal = (there: BoolExpr, v: NumExpr | BoolExpr, o: NumExpr | BoolExpr): BoolExpr => ({ kind: "and", items: [there, this.sameValue(v, o, kindM, e)] });
        // (A side that does something does it whether or not there is a number, and in its turn.)
        const same = !isOnce(lm ? o : [o, there]) ? equal(there, v, o)
          : lm ? this.eachOnce([[there, "boolean"], [v, kindM, width(e.left)], [o, kindM, width(other)]], e, ([t, a, b]) => equal(t as BoolExpr, a, b))
            : this.eachOnce([[o, kindM, width(other)]], e, ([b]) => equal(there, v, b));
        return op === "==" ? same : { kind: "not", expr: same };
      }
    }
    if (op === "==" || op === "!=") {
      const { ts } = this;
      const isGet = (x: TS.Expression) => { const u = this.unwrap(x); return ts.isCallExpression(u) && ts.isPropertyAccessExpression(u.expression) && u.expression.name.text === "get" && ["hash", "keyed"].includes(this.bindingOf(u.expression.expression)?.kind ?? ""); };
      const other = isGet(e.left) ? e.right : isGet(e.right) ? e.left : undefined;
      const nothing = other && this.evaluate(other);
      const kindG = other && this.kindOf(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(isGet(e.left) ? e.left : e.right)));
      if (other && (kindG === "number" || kindG === "boolean") && !(nothing && (nothing.value === undefined || nothing.value === null))) {
        // (A side the script knows is its value, held as what it is compared with is: `m.get(k) === 4000000000`.)
        const side = (x: TS.Expression) => {
          if (!nothing || x !== other) return this.maybeValue(x, kindG);
          const value = kindG === "number" ? this.num(x) : this.boolValue(x);
          return value && { value, there: TRUE };
        };
        const l = side(e.left), r = side(e.right);
        if (!l || !r) return FALSE;
        const width = (x: TS.Expression) => (kindG === "number" ? this.widthOf(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(nothing && x === other ? (x === e.right ? e.left : e.right) : x))) : undefined);
        const same = this.eachOnce([[l.value, kindG, width(e.left)], [l.there, "boolean"], [r.value, kindG, width(e.right)], [r.there, "boolean"]], e, ([v, a, w, b]) => ({ kind: "or", items: [{ kind: "and", items: [{ kind: "not", expr: a as BoolExpr }, { kind: "not", expr: b as BoolExpr }] }, { kind: "and", items: [a as BoolExpr, b as BoolExpr, this.sameValue(v, w, kindG, e)] }] }));
        return op === "==" ? same : { kind: "not", expr: same };
      }
    }
    // What chatted() found, against null: `m != null` asks what `if (m)` asks.
    const found = (x: TS.Expression) => { const b = this.bindingOf(x); return b?.kind === "record" && b.truth ? b.truth : undefined; };
    const isNull = (x: TS.Expression) => { const h = this.evaluate(x); return !!h && (h.value === null || h.value === undefined); };
    const truth = isNull(e.right) ? found(e.left) : isNull(e.left) ? found(e.right) : undefined;
    if (truth) {
      if (op !== "==" && op !== "!=") { this.c.error(e, "What chatted() found compares with null by == and != only."); return FALSE; }
      return op === "!=" ? boolRef(truth) : { kind: "not", expr: boolRef(truth) };
    }
    // Boolean equality: `flag == true`, `a != b` over switches.
    const isBool = (x: TS.Expression) => {
      const h = this.evaluate(x);
      if (h) return typeof h.value === "boolean" || isCondition(h.value) || (isRead(h.value) && h.value.equals !== undefined) || (isInput(h.value) && h.value.boolean) || isChat(h.value);
      const v = this.varOf(x);
      if (v !== undefined) return v.kind !== "number";
      return this.kindOf(this.c.checker.getTypeAtLocation(x)) === "boolean";
    };
    if (isBool(e.left) || isBool(e.right)) {
      if (op !== "==" && op !== "!=") { this.c.error(e, "Booleans compare with == and != only."); return FALSE; }
      const l = this.boolInner(e.left, depth + 1);
      const r = this.boolInner(e.right, depth + 1);
      const same = this.sameValue(l, r, "boolean", e);
      return op === "==" ? same : { kind: "not", expr: same };
    }
    // A function against undefined (B3): a function's number is never 0, and no function is.
    const fnSide = (x: TS.Expression) => this.isFunctionType(this.c.checker.getNonNullableType(this.c.checker.getTypeAtLocation(x))) || !!this.refClasses(this.c.checker.getTypeAtLocation(x));
    const l = isNull(e.left) && fnSide(e.right) ? num(0) : this.num(e.left);
    const r = isNull(e.right) && fnSide(e.left) ? num(0) : this.num(e.right);
    if (!l || !r) return FALSE;
    return this.mark<BoolExpr>({ kind: "compare", op, left: l, right: r, at: this.at(e), label: `L${this.line(e)}: ${e.getText(this.body.sf).replace(/\s+/g, " ")}` }, e);
  }
}

/** A comparison of two constants, worked out as the lowering would (`unsigned` read as u32), or undefined. */
function foldedCompare(cond: BoolExpr): boolean | undefined {
  if (cond.kind !== "compare" || cond.left.kind !== "const" || cond.right.kind !== "const") return undefined;
  const u = cond.unsigned;
  const a = u === true || u === "left" ? cond.left.value >>> 0 : cond.left.value | 0;
  const b = u === true || u === "right" ? cond.right.value >>> 0 : cond.right.value | 0;
  switch (cond.op) {
    case "<": return a < b;
    case "<=": return a <= b;
    case ">": return a > b;
    case ">=": return a >= b;
    case "==": return a === b;
    case "!=": return a !== b;
  }
}

function compareOp(ts: typeof TS, kind: TS.SyntaxKind): CompareOp | null {
  switch (kind) {
    case ts.SyntaxKind.LessThanToken: return "<";
    case ts.SyntaxKind.LessThanEqualsToken: return "<=";
    case ts.SyntaxKind.GreaterThanToken: return ">";
    case ts.SyntaxKind.GreaterThanEqualsToken: return ">=";
    case ts.SyntaxKind.EqualsEqualsToken: case ts.SyntaxKind.EqualsEqualsEqualsToken: return "==";
    case ts.SyntaxKind.ExclamationEqualsToken: case ts.SyntaxKind.ExclamationEqualsEqualsToken: return "!=";
    default: return null;
  }
}

export function flipOp(op: CompareOp): CompareOp {
  switch (op) {
    case "<": return ">";
    case "<=": return ">=";
    case ">": return "<";
    case ">=": return "<=";
    default: return op;
  }
}

function arithOp(ts: typeof TS, kind: TS.SyntaxKind): ArithOp | null {
  switch (kind) {
    case ts.SyntaxKind.PlusToken: return "+";
    case ts.SyntaxKind.MinusToken: return "-";
    case ts.SyntaxKind.AsteriskToken: return "*";
    case ts.SyntaxKind.SlashToken: return "/";
    case ts.SyntaxKind.PercentToken: return "%";
    case ts.SyntaxKind.AmpersandToken: return "&";
    case ts.SyntaxKind.BarToken: return "|";
    case ts.SyntaxKind.CaretToken: return "^";
    case ts.SyntaxKind.LessThanLessThanToken: return "<<";
    // Numbers are unsigned, so the two right shifts are one.
    case ts.SyntaxKind.GreaterThanGreaterThanToken: return ">>";
    case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return ">>>";
    default: return null;
  }
}

/** `x = v`, `x += v` and their kin. */
const isAssignment = (ts: typeof TS, e: TS.BinaryExpression): boolean => e.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && e.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

function compoundOp(ts: typeof TS, kind: TS.SyntaxKind): ArithOp | null {
  switch (kind) {
    case ts.SyntaxKind.PlusEqualsToken: return "+";
    case ts.SyntaxKind.MinusEqualsToken: return "-";
    case ts.SyntaxKind.AsteriskEqualsToken: return "*";
    case ts.SyntaxKind.SlashEqualsToken: return "/";
    case ts.SyntaxKind.PercentEqualsToken: return "%";
    case ts.SyntaxKind.AmpersandEqualsToken: return "&";
    case ts.SyntaxKind.BarEqualsToken: return "|";
    case ts.SyntaxKind.CaretEqualsToken: return "^";
    case ts.SyntaxKind.LessThanLessThanEqualsToken: return "<<";
    case ts.SyntaxKind.GreaterThanGreaterThanEqualsToken: return ">>";
    case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken: return ">>>";
    default: return null;
  }
}

export function compareNumbers(a: number, op: CompareOp, b: number): boolean {
  switch (op) {
    case "<": return a < b;
    case "<=": return a <= b;
    case ">": return a > b;
    case ">=": return a >= b;
    case "==": return a === b;
    case "!=": return a !== b;
  }
}
