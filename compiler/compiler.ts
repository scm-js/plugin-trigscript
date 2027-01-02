/**
 * The TrigScript compiler: the script's files are a real TypeScript program, checked
 * against the generated declarations and the standard library, emitted as CommonJS and
 * *run*. Running is what defines the raw level — every `trigger()` the script calls,
 * through whatever helpers and loops it likes, records one trigger — and `program()`
 * bodies are the structured level: the run records where each body is and the values
 * of its build-time parts (`hoist.ts`), and `structured.ts` turns the body into IR
 * (`ir.ts`). The IR is the output for a program: the backend (`backend/`) lays it out into
 * the map when the map is saved, so a program needs StarCraft: Remastered and costs the
 * map no triggers, death counters or switches of its own.
 *
 * Strings are not interned here (the compiler runs in a worker, away from the map):
 * text/wav fields hold local ids into `strings`, resolved by the build step. The
 * `typescript` namespace is passed in so tests (Node) and the worker share one
 * implementation, and the standard library's text comes in as an option because the
 * worker fetches it and the tests read it from node_modules.
 */
import type * as TS from "typescript";
import type { TriggerRecord } from "../vendor/triggers";
import { weaponProgram, weaponWarnings } from "./weapons";
import { MODULE_NAME } from "./api";
import { isTestFile, listTests, runTests, TestRegistry, TESTING_NAMES, type TestReport, type TestRunOptions, type TestWorld } from "./testing";
import { DECLARATIONS_FILE, generateDeclarations } from "./declarations";
import { declarationOf, isConditionAsBoolean, isConditionType, isOnCall, isPlayerType, isScriptClass, isScriptFunction, scriptArrow, scriptSources, sharedField, brandOfType, isTopListener, libraryCallName, libraryName, planClass, planFunction, planListener, planProgram, transformer, type ProgramPlan } from "./hoist";
import { leftOut, namesAsBooleans, NAME_NOT_FOUND, nobodyRuns, nodeAt, plainFault, valuesInTexts } from "./slips";
import { locate, resolveModule, runModules, STDLIB_DIR, type LinkedFile } from "./link";
import { isMediaFile, mediaValue } from "./media";
import { STDLIB, stdlibImports, stdlibPath } from "./stdlib";
import { LIBRARY_DIR, LIBRARY_ID, libraryImports, type ScriptLibraries } from "./libraries";
import { checkProgram } from "./check";
import { checkLocal } from "./local";
import { typeNumbers } from "./numbers";
import { rangeNumbers } from "./ranges";
import type { MapPlayers } from "./backend/emit";
import { emitOwn } from "./backend/own";
import { isOfTheMap, refusalAt, sayRefusal } from "./refusals";
import { markRecursion, settleRecursion } from "./recursion";
import { inputPlan, numberSyncSlots, type InputPlan } from "./input";
import { declarations, programDeclarations, type Program, type VarDecl } from "./ir";
import { LowerError, PLAYER_SLOTS } from "./lower";
import { allTables, type ScriptNames } from "./names";
import { Collector, createRuntime, type GameFunctionValue, type ProgramDescriptor, type ScriptString } from "./runtime";
import { settleNobody, type Followed } from "./nobody";
import { newBody, Structured, type Body, type StructuredContext, type TaskRef } from "./structured";
import { english, type Translate } from "../i18n";
import type { ClipFile } from "./sound";

export type { ScriptString } from "./runtime";
export { DEATHS_TABLE_ADDRESS } from "./runtime";

/** The file a script starts from: main.ts, or main.tsx for a script that writes JSX in it. */
export const ENTRY_FILE = "main.ts";
export const ENTRY_TSX = "main.tsx";
/** The entry of a script's files: main.tsx when there is one, else main.ts. */
export const entryOf = (files: Iterable<string>): string => ([...files].includes(ENTRY_TSX) ? ENTRY_TSX : ENTRY_FILE);
/** Where the standard library's declarations (`CompileOptions.lib`) sit among a script's files. */
export const LIB_FILE = "lib.d.ts";

/** The script's files by path (`main.ts`, `bases.ts`, `ai/waves.ts`). */
export type ScriptFiles = Record<string, string>;

export interface ScriptDiagnostic {
  file: string;
  /** 1-based. */
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  message: string;
  /** TypeScript's checker, the program compiler, or the script itself throwing when it ran. */
  source: "typescript" | "compiler" | "script";
  /** TypeScript's number of the fault, for the editor's quick fixes; and whether the file could not be read at all there. */
  code?: number;
  syntax?: true;
}

export interface TriggerSource {
  file: string;
  /** 1-based: the `trigger(` call, or the statement of a program the trigger came from. */
  line: number;
}

/** A span of a file, 1-based, the end exclusive. */
export interface SourceRange {
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface VariableInfo {
  name: string;
  /** `unit`: a unit of the game, or none. `text`: a string. */
  kind: "number" | "boolean" | "unit" | "text";
  /** Index into `programs` of the program it belongs to. */
  program: number;
  /** One value for every player of a per-player program (`shared(…)`); otherwise a per-player program has one per player. */
  shared: boolean;
  /** Declared with `shared(…)` at the top of a file: one value for every program that uses it, each of which lists it. */
  across?: boolean;
  /** Where the variable is declared. */
  at: { file: string; line: number; column: number };
  /** A `u8` (8) or `u16` (16) variable; unset for the full 32 bits. */
  bits?: number;
  /** A `u32`; unset, a number is signed. */
  unsigned?: boolean;
  /** A `fixed`: a number with a fraction (16.16). */
  fixed?: boolean;
}

/** What a program's variable holds, as the editor's hover says it: the kind, and for a number its range and what happens at the ends. */
export function describeVariable(v: Pick<VariableInfo, "kind" | "bits" | "unsigned" | "fixed">, t: Translate = english): string {
  if (v.kind === "unit") return t("a unit of the game, or none — checked before every use: once the unit is gone it reads 0 and takes no write");
  if (v.kind === "boolean") return t("a boolean");
  if (v.kind === "text") return t("a text — `length`, `s[i]` and `slice` count characters (code points), and a made text holds 1 023 bytes");
  if (v.bits) return t("a u{bits} number (0 … {max}, stopping at either end)", { bits: v.bits, max: 2 ** v.bits - 1 });
  if (v.unsigned) return t("a u32 number (0 … 4 294 967 295, wrapping at either end as `x >>> 0` does)");
  if (v.fixed) return t("a fixed number (−32 768 … 32 767.99998, in steps of 1/65 536): a number with a fraction");
  return t("a number (−2 147 483 648 … 2 147 483 647, whole, wrapping at either end as `x | 0` does)");
}

/**
 * What a hover says of a program's variable, under TypeScript's own `let n: number`: Monaco's hover (`monaco.ts`) and
 * the language service's (`language.ts`) both say this.
 */
export function variableNote(v: Pick<VariableInfo, "name" | "kind" | "bits" | "unsigned" | "fixed" | "shared" | "across">, tr: Translate = english): string {
  if (v.across) return tr("**{name}** is a variable of the game: {what}, one value shared by every program. It starts once, as the game starts, and lives in the game while the map is played.", { name: v.name, what: describeVariable(v, tr) });
  return v.shared
    ? tr("**{name}** is a variable of the program: {what}, one value shared by every player the program runs for. It lives in the game while the map is played.", { name: v.name, what: describeVariable(v, tr) })
    : tr("**{name}** is a variable of the program: {what}. It lives in the game while the map is played.", { name: v.name, what: describeVariable(v, tr) });
}

/** Something the compiler has to say about a line that is not a fault: a loop unrolled when the script was built. */
export interface LineHint {
  file: string;
  line: number;
  /** The short form the editor shows at the end of the line ("unrolled ×6"). */
  label: string;
  note: string;
  /** Something that may go wrong in the game: the line is marked as a warning too, which stops no build. */
  warning?: true;
}

const IS_13 = " is 13";
/**
 * `CurrentPlayer + 1`, `player ${CurrentPlayer}`, `CurrentPlayer < 4` written in a program's body: 13 and not the player's own number, said on the line.
 * In a program of several players (`several`) so is what on.key() and on.chat() hand their function: the player it runs for.
 */
function currentPlayerHints(ts: typeof TS, checker: TS.TypeChecker, body: TS.Node, several: boolean): LineHint[] {
  const out: LineHint[] = [], sf = body.getSourceFile(), K = ts.SyntaxKind;
  const MATHS = new Set([K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken, K.AmpersandToken, K.BarToken, K.CaretToken, K.LessThanLessThanToken, K.GreaterThanGreaterThanToken, K.GreaterThanGreaterThanGreaterThanToken,
    K.PlusEqualsToken, K.MinusEqualsToken, K.AsteriskEqualsToken, K.SlashEqualsToken, K.PercentEqualsToken, K.AmpersandEqualsToken, K.BarEqualsToken, K.CaretEqualsToken]);
  /** `on.key("Q", (p) => …)` with nobody named (`from`). */
  const handed = (e: TS.Identifier): boolean => {
    const p = several ? declarationOf(ts, checker, e) : undefined, fn = p && ts.isParameter(p) ? p.parent : undefined, call = fn?.parent;
    return !!call && ts.isCallExpression(call) && call.arguments[1] === fn && fn.parameters[0] === p && ts.isPropertyAccessExpression(call.expression) && /^(?:key|chat)$/.test(call.expression.name.text) && isOnCall(ts, checker, call)
      && (!call.arguments[2] || !checker.getPropertyOfType(checker.getTypeAtLocation(call.arguments[2]), "from"));
  };
  const is = (x: TS.Expression): boolean => {
    let e = x;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isIdentifier(e)) return libraryName(ts, checker, e) === "CurrentPlayer" || handed(e);
    return ts.isPropertyAccessExpression(e) && e.name.text === "Current" && ts.isIdentifier(e.expression) && libraryName(ts, checker, e.expression) === "players";
  };
  const isText = (x: TS.Expression) => !!(checker.getTypeAtLocation(x).flags & ts.TypeFlags.StringLike);
  /** A text that is looked up or compared by, and not shown: `gold.get(`p${CurrentPlayer}`)`, `KEY[`…`]`. */
  const isKey = (n: TS.Node): boolean => {
    const p = n.parent;
    if (ts.isElementAccessExpression(p)) return p.argumentExpression === n;
    if (ts.isComputedPropertyName(p) || ts.isCaseClause(p)) return true;
    if (ts.isBinaryExpression(p)) return ![K.PlusToken, K.PlusEqualsToken, K.EqualsToken].includes(p.operatorToken.kind);
    if (ts.isCallExpression(p)) return ts.isPropertyAccessExpression(p.expression) && !!checker.getPropertyOfType(checker.getTypeAtLocation(p.expression.expression), "has") || ts.isPropertyAccessExpression(p.expression) && /^(?:includes|indexOf|lastIndexOf|startsWith|endsWith)$/.test(p.expression.name.text);
    return ts.isParenthesizedExpression(p) && isKey(p);
  };
  const say = (n: TS.Node, of: TS.Expression, note: string) => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    let e = of;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    const named = ts.isIdentifier(e) && e.text !== "CurrentPlayer" && libraryName(ts, checker, e) !== "CurrentPlayer" ? e.text : "CurrentPlayer";
    if (!out.some((h) => h.line === line)) out.push({ file: sf.fileName, line, label: `${named}${IS_13}`, note: named === "CurrentPlayer" ? note : `${named} is CurrentPlayer here, since the program runs for each of its players. ${note.replace("${name(CurrentPlayer)}", `\${name(${named})}`)}` });
  };
  const isPlayer = (x: TS.Expression) => isPlayerType(ts, checker, checker.getTypeAtLocation(x));
  /** A number, one of some (`let turn: 0 | 1`) or none (`m.get(3)`), none of them a 13 the script writes. */
  const isCount = (t: TS.Type): boolean => {
    const parts = (t.isUnion() ? t.types : [t]).filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
    return parts.length > 0 && parts.every((x) => x.flags & ts.TypeFlags.NumberLike && !(t.isUnion() && x.isNumberLiteral() && x.value === 13));
  };
  /** `n === CurrentPlayer` of a count, `CurrentPlayer < 4`, `switch (CurrentPlayer as number)`: what compares it as the 13. */
  const compared = (n: TS.Node): void => {
    if (ts.isSwitchStatement(n) && is(n.expression) && !isPlayer(n.expression)) say(n, n.expression, "CurrentPlayer is 13 as a number, not the player's own, and that is what this switch goes by. Write switch (CurrentPlayer), with case P1, case P2.");
    if (!ts.isBinaryExpression(n) || is(n.left) === is(n.right)) return;
    const k = n.operatorToken.kind, [of, other] = is(n.left) ? [n.left, n.right] : [n.right, n.left], type = checker.getTypeAtLocation(other);
    if ([K.LessThanToken, K.GreaterThanToken, K.LessThanEqualsToken, K.GreaterThanEqualsToken].includes(k)) say(n, of, "CurrentPlayer is 13 as a number, not the player's own, so this is the same for every player. Name the players it is for: CurrentPlayer === P1 || CurrentPlayer === P2.");
    if (![K.EqualsEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.ExclamationEqualsToken].includes(k) || (isPlayer(n.left) && isPlayer(n.right)) || !(isPlayer(other) || isCount(type))) return;
    const value = type.isNumberLiteral() ? type.value : undefined, bare = (x: TS.Expression): TS.Expression => (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) ? bare(x.expression) : x), plain = isPlayer(bare(other)) ? bare(other) : other, text = plain.getText();
    if (value !== 13) say(n, of, `CurrentPlayer is 13 beside a number, not the player's own. Compare it with a player: ${isPlayer(plain) ? text : value !== undefined && value >= 0 && value < 12 && Number.isInteger(value) ? `P${value + 1}` : `(${text.length < 30 ? text : "n"} as Player)`} ${n.operatorToken.getText()} CurrentPlayer.`);
  };
  const visit = (n: TS.Node): void => {
    compared(n);
    const shown = ts.isTemplateSpan(n) && is(n.expression) && !ts.isTaggedTemplateExpression(n.parent.parent) && !isKey(n.parent) ? n.expression
      : ts.isBinaryExpression(n) && n.operatorToken.kind === K.PlusToken && !isKey(n) ? (is(n.left) && isText(n.right) ? n.left : is(n.right) && isText(n.left) ? n.right : undefined) : undefined;
    if (shown) say(shown, shown, "CurrentPlayer is 13 as a number, not the player's own, and that is what this text shows. Write ${name(CurrentPlayer)} for the player's name.");
    else if ((ts.isBinaryExpression(n) && MATHS.has(n.operatorToken.kind) && (is(n.right) || is(n.left)) && !isText(n)) || (ts.isPrefixUnaryExpression(n) && [K.MinusToken, K.PlusToken, K.TildeToken].includes(n.operator) && is(n.operand)))
      say(n, ts.isPrefixUnaryExpression(n) ? n.operand : is((n as TS.BinaryExpression).left) ? (n as TS.BinaryExpression).left : (n as TS.BinaryExpression).right, "CurrentPlayer is 13 as a number, not the player's own, and that is what this counts with. Keep a number for each player in a list of the program's, let slot = [1, 2, 3, 4, 5, 6, 7, 8]: slot[CurrentPlayer] is the cell of the player the program runs for.");
    ts.forEachChild(n, visit);
  };
  visit(body);
  return out;
}

export interface ProgramInfo {
  /** `const award = game(…)`: the name, when the program has one. */
  name?: string;
  /** A player slot the program runs as (0-based; the first, when it runs for several) — what a simulation runs it as. */
  owner: number;
  /** The player groups it runs for: slots, or All Players / a force. */
  owners: number[];
  /** Runs for several players at once, every variable per player. */
  perPlayer: boolean;
  /** Given no owner: it runs as Player 1 whether or not Player 1 is in the game. */
  always?: boolean;
  /** Not one of the script's: the start-up defineWeapon() needs. Built and run like one, and left out where programs are listed. */
  unlisted?: boolean;
  /** Where the `program(` call is. */
  source: TriggerSource;
}

/** Where the script names one of the map's things: `locations.Beacon`, `switches["Door"]`, resolved by the checker — through aliases and namespace imports, never in a comment, a string or a shadowing variable. */
export interface MapReference extends SourceRange {
  /** The table (`locations`, `switches`, `units`, `players`, `aiScripts`). */
  object: string;
  key: string;
  /** `locations["Beacon"]`: the range covers the string literal, quotes included. */
  quoted: boolean;
}

export interface CompileResult {
  /** The `trigger()` calls' records, in order — ordinary triggers, written into the map. Programs are not in here: see `ir`. */
  triggers: TriggerRecord[];
  /** Per trigger, where it came from; null for a hyper trigger. */
  sources: (TriggerSource | null)[];
  /** Local string table: a record's `text` / `wav` field `k > 0` means `strings[k - 1]`. */
  strings: ScriptString[];
  /**
   * The clips the script plays (`sound.ts`), as the files the map's archive gets, by their names there: once each. An
   * Ogg Vorbis one has its samples instead of bytes until `finishSounds` (`vorbis.ts`) encodes it; after a compile with
   * `sounds: false` (a check) each is its name alone: the map is to get them from a build.
   */
  sounds: ClipFile[];
  diagnostics: ScriptDiagnostic[];
  /** The programs' variables, in declaration order; a function's copies and results are left out. */
  variables: VariableInfo[];
  programs: ProgramInfo[];
  /** Inside the programs, the expressions computed when the script is built rather than in the game — what the editor underlines. */
  buildTime: SourceRange[];
  /** What the compiler did to a line that is worth a word at its end. */
  hints: LineHint[];
  /** Every `locations.X` / `switches.X` / … the files mention, whatever else went wrong (a rename is what makes them not type-check). */
  refs: MapReference[];
  /** The programs as IR (`ir.ts`), one per `program()` in order — what the build lays out into the map on save. A map with any needs StarCraft: Remastered. */
  ir: Program[];
  /** What the programs read of the players — keys, clicks, the mouse, typed lines — and what carrying it takes from the map (`input.ts`); null when they read none. */
  input: InputPlan | null;
  /** The script's `test()`s, and what running them found; null when it has none, or did not compile that far. */
  tests: TestReport | null;
  /**
   * The script as JavaScript, file by file, when it has tests and compiled: what runs them somewhere else — in the
   * lifted game, beside the engine (`gameTests.ts`) — without TypeScript there.
   */
  modules?: [string, LinkedFile][];
  /**
   * Why a map of our own does not take the programs (`backend/own.ts`, `emitOwn`): the first part it never takes, with
   * its line. It is among the `diagnostics` too, as an error said to the author (`refusals.ts`), unless it is about the
   * map and not the script (nobody plays for the program). Absent when the programs are taken, when there are none, when
   * the script did not compile, or when it was not asked (`CompileOptions.own`).
   */
  ownRefusal?: string;
  /** No errors: `triggers` and `ir` are the complete output. */
  ok: boolean;
}

/** The map a compile is checked against for a map of our own (`CompileOptions.own`): who plays, the map's size in pixels, and the script's settings the build is given. */
export interface OwnCheck {
  players: MapPlayers;
  humans: number[];
  width: number;
  height: number;
  heapCells?: number;
  stackDepth?: number;
}

export interface CompileOptions {
  /** The standard library's declarations (`lib.es2023.d.ts` and what it references, concatenated). */
  lib: string;
  /** Run the script's tests after a compile that went through: the world they start from, and which of them. Absent: they are listed and not run. */
  tests?: TestRunOptions;
  /** false: no value ranges (`ranges.ts`) — what a test compares a program with them against. */
  ranges?: boolean;
  /**
   * false: the clips the script plays are named, not made — a check as the user types, whose sounds the map does not
   * get (`sound.ts`'s clips work their samples out only when asked). A build's compile leaves it out.
   */
  sounds?: boolean;
  /**
   * The map the programs are to be built into, for asking whether it takes them (`ownRefusal`). A script it never takes is
   * an error of the script's, whether or not its tests would pass: it is asked without this too, as for a map of any
   * players. false: not asked here (`withRefusal` asks afterwards).
   */
  own?: OwnCheck | false;
  /**
   * Files among `files` that run as entries of their own after the entry, in order — what another plugin contributes
   * to the build (`service.ts`, `contribute`): their `program()`s come after the script's. One that is not among the
   * files is an error.
   */
  entries?: readonly string[];
  /**
   * Other plugins' libraries the script may import, by id (`libraries.ts`): "stamps/patrol" is the module `patrol.ts`
   * of the library "stamps". Only the modules something imports join the files.
   */
  libraries?: ScriptLibraries;
}

export { LowerError };

/** `main.ts`, `./x/y.ts`, `x\y.ts` → `x/y.ts`. */
/** Until 3.3 a unit type was a `Unit`: a script still saying so is told what the name is now, where TypeScript only says the two differ. */
/** A message with the library's own names for what createUnit() gives and for an action as a script writes them. */
const plainTypes = (message: string): string => message.replace(/\(OneAction & Unit\) \| null/g, "Unit | null").replace(/OneAction & Unit/g, "Unit").replace(/\bOneAction\b/g, "Action").replace(/\b([A-Z]\w+)<number>/g, (all, name: string) => (NAMED.has(name) ? name : all));
/** The types of the named tables, which TypeScript writes as `Location<number>`. */
const NAMED: ReadonlySet<string> = new Set(["Player", "UnitType", "Weapon", "Upgrade", "Tech", "Order", "PlayerColor", "Location", "Switch", "Sound", "AiScript", "Race", "Slot"]);

/** What a script's functions were handed, with all that is in it, as it was before the first of them ran. */
class Handed {
  private readonly were = new Map<object, { by: TS.CallExpression; has: [string, unknown][] }>();

  /** The walk each was first handed over in: one from before this walk was not made by it. */
  private readonly seen: WeakMap<object, number>;
  private readonly walk: number;

  constructor(seen: WeakMap<object, number>, walk: number) { this.seen = seen; this.walk = walk; }

  take(v: object, by: TS.CallExpression, there: boolean): void {
    const first = this.seen.get(v) ?? this.walk;
    this.seen.set(v, first);
    if (this.walk && (there || first < this.walk)) this.keep(v, by, 0);
  }

  private keep(v: unknown, by: TS.CallExpression, depth: number): void {
    if (typeof v !== "object" || v === null || this.were.has(v) || depth > 8) return;
    const has = heldBy(v);
    this.were.set(v, { by, has });
    for (const [, x] of has) this.keep(x, by, depth + 1);
  }

  /** The call that was handed one that holds something else now. */
  changed(): TS.CallExpression | undefined {
    for (const [v, { by, has }] of this.were) { const now = heldBy(v); if (now.length !== has.length || now.some(([k, x], i) => k !== has[i][0] || !Object.is(x, has[i][1]))) return by; }
    return undefined;
  }
}

const heldBy = (v: object): [string, unknown][] => (v instanceof Map ? [...v].flatMap(([k, x], i): [string, unknown][] => [[`${i}`, k], [`${i}=`, x]]) : v instanceof Set ? [...v].map((x, i): [string, unknown] => [String(i), x]) : Object.entries(v));

function renamedUnit(message: string): string {
  if (/^Property '\w+' does not exist on type 'OneAction'/.test(message)) return `${message.replace("'OneAction'", "'Action'")}\ncreateUnit() gives the unit it made when it makes one: write a count of 1 there, and a loop for more.`;
  message = plainTypes(message);
  // `let open = switchIs(…); open = false;`
  if (/^Type '(boolean|true|false)' is not assignable to type 'Condition'\.$/.test(message.split("\n")[0])) return "This was given a condition of the game first, and is one by its type. Say that it is true or false where it is declared: let open: boolean = …";
  // `createUnit(P1, units.TerranMarine, locations.Base, 5)`: a place, a type or a player where how many goes.
  const count = /Argument of type '(Location|UnitType|Player)' is not assignable to parameter of type 'Count'/.exec(message)?.[1];
  if (count) return `This is a ${{ Location: "location", UnitType: "unit type", Player: "player" }[count]}, and what goes here is how many units: a number, or "All". Are the arguments in another order?`;
  if (/^Type 'Number & Brand<"unit">' is missing the following properties from type 'Unit'/.test(message)) return "This is a unit type (units.*), a UnitType; Unit is a unit on the map, which first(), nearest() or createUnit() gives inside program().";
  return /type 'Unit' is not assignable to (parameter of )?type 'UnitType/.test(message) || /type 'UnitType' is not assignable to (parameter of )?type 'Unit'/.test(message)
    ? `${message}\nA unit type (units.*) is a UnitType; Unit is a unit on the map, inside program().`
    : message;
}

/** TypeScript's "No overload matches this call". */
const NO_OVERLOAD = 2769, NOT_THE_PARAMETER = 2345;
/** TypeScript's: a parameter has no type, as every one of a function no signature takes. */
const IMPLICIT_ANY = 7006;
/** TypeScript's: a type has no such member. */
const NO_SUCH_MEMBER: ReadonlySet<number> = new Set([2339, 2551]);
/** The call whose function a name is, or is the last part of: `on.death(…)` of `death`. */
function callOf(ts: typeof TS, sf: TS.SourceFile, start: number, length: number): TS.CallExpression | undefined {
  let found: TS.CallExpression | undefined;
  const look = (n: TS.Node): void => {
    if (n.getStart(sf) > start || n.getEnd() < start + length) return;
    if (ts.isCallExpression(n) && n.expression.getEnd() === start + length) found = n;
    ts.forEachChild(n, look);
  };
  look(sf);
  return found;
}
/** What the events that hand on more than the unit hand on, and what the game cannot say. */
const HANDS_ON: Record<string, string> = {
  created: "on.created() hands on the unit.", died: "on.died() hands on the unit.",
  killed: "on.killed() hands on the unit and the player who killed it. The game does not keep which unit it was.",
  attacked: "on.attacked() hands on the unit, the amount and the player who hit it. The game does not keep which unit it was.",
  order: "on.order() hands on the unit, the order it took up and the one it had.", morphed: "on.morphed() hands on the unit and the type it was.",
};
/** `on.attacked((u, amount, by, attacker) => …)`: the first parameter there is nothing for, and why. */
function tooManyHanded(ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): { node: TS.Node; handler: number; why: string } | undefined {
  if (!isOnCall(ts, checker, call)) return undefined;
  const why = HANDS_ON[(call.expression as TS.PropertyAccessExpression).name.text];
  const fn = call.arguments.find((a): a is TS.ArrowFunction | TS.FunctionExpression => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
  if (!why || !fn) return undefined;
  let most = 0;
  for (const sig of checker.getTypeAtLocation(call.expression).getCallSignatures()) for (const p of sig.parameters)
    for (const f of checker.getTypeOfSymbol(p).getCallSignatures()) most = Math.max(most, f.parameters.length);
  const node = fn.parameters[most];
  return node && !node.initializer && !node.dotDotDotToken ? { node, handler: fn.getStart(), why } : undefined;
}
/** What a part of an event's filter is, by the kind its type says (`Brand`). */
const FILTER_PARTS: Record<string, { a: string; named: string }> = {
  unit: { a: "one unit type", named: "units.TerranMarine" }, player: { a: "one player", named: "P1" },
  location: { a: "one location", named: "locations.Anywhere" }, order: { a: "one order", named: "orders.Move" }, weapon: { a: "one weapon", named: "weapons.GaussRifle" },
};

/**
 * What is wrong with the filter of `on.killed(…)` and the other events of units, in a sentence, where TypeScript goes through
 * every way the call can be written: a list, a part there is none of, a value of another kind. Undefined for anything else.
 */
function eventFilterFault(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile, at: number): string | undefined {
  let call: TS.CallExpression | undefined;
  const find = (n: TS.Node): void => {
    if (at < n.getStart(sf) || at >= n.getEnd()) return;
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.arguments.length && ts.isIdentifier(n.expression.expression) && libraryName(ts, checker, n.expression.expression) === "on" && at < (n.arguments[1] ?? n).getEnd()) call = n;
    ts.forEachChild(n, find);
  };
  find(sf);
  if (!call) return undefined;
  const named = `on.${(call.expression as TS.PropertyAccessExpression).name.text}()`;
  const parts = new Map<string, string>();
  for (const sig of checker.getTypeAtLocation(call.expression).getCallSignatures()) {
    const first = sig.parameters[0] && checker.getTypeOfSymbol(sig.parameters[0]);
    for (const t of first ? (first.isUnion() ? first.types : [first]) : []) {
      if (!/Filter$/.test(t.symbol?.name ?? "")) continue;
      for (const p of checker.getPropertiesOfType(t)) { const kind = brandOfType(ts, checker, checker.getNonNullableType(checker.getTypeOfSymbol(p))); if (kind) parts.set(p.name, kind); }
    }
  }
  if (!parts.size) return undefined;
  const given = call.arguments[0], names = [...parts.keys()], known = `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  // (Of a part given a value: a list, or a value of another kind. A part of the right kind has nothing wrong with it.)
  const fault = (name: string, value: TS.Expression, whole: boolean): string | undefined => {
    const kind = parts.get(name)!, type = checker.getTypeAtLocation(value), what = whole ? named : `${named}'s ${name}`;
    const is = FILTER_PARTS[kind] ?? { a: `one ${kind}`, named: "" };
    // (A name there is none of has an error of its own.)
    if (type.flags & ts.TypeFlags.Any) return undefined;
    if (checker.isArrayLikeType(type)) return `${what} takes ${is.a}, not a list. Leave it out and ask in the function which it is, or write one ${named} for each.`;
    const got = brandOfType(ts, checker, checker.getNonNullableType(type));
    if (got === kind) return undefined;
    return `${what} takes ${is.a}${is.named ? ` (${is.named})` : ""}${got && FILTER_PARTS[got] ? `, not ${FILTER_PARTS[got].a.replace("one ", got === "order" ? "an " : "a ")}` : ""}.`;
  };
  if (!ts.isObjectLiteralExpression(given)) {
    if (checker.getTypeAtLocation(given).getCallSignatures().length) return undefined;
    const why = parts.has("type") ? fault("type", given, true) : undefined;
    return why && `${why} The rest of a filter is written out: { ${names.filter((n) => n !== "type").slice(0, 1).map((n) => `${n}: ${FILTER_PARTS[parts.get(n)!]?.named ?? "…"}`).join(", ")} }.`;
  }
  for (const p of given.properties) {
    if (!p.name || ts.isComputedPropertyName(p.name)) continue;
    const name = p.name.getText(sf).replace(/["']/g, "");
    if (!parts.has(name)) return `${named} has no filter "${name}": it takes ${known}. Anything else is asked in the function it runs.`;
    const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
    const why = value && fault(name, value, false);
    if (why) return why;
  }
  return undefined;
}

/** An import of a library nobody has here: TypeScript says it cannot find the module; this says where one comes from. */
function missingLibrary(message: string, libraries: ScriptLibraries): string {
  const m = /^Cannot find module '([^'./][^']*)'/.exec(message);
  if (!m || m[1] === MODULE_NAME || m[1].startsWith(`${MODULE_NAME}/`)) return message;
  const id = m[1].split("/")[0];
  return id in libraries
    ? `${message}\nThe library "${id}" has no such module: it has ${Object.keys(libraries[id]).map((p) => `"${id}/${p.replace(/\.tsx?$/, "")}"`).join(", ")}.`
    : `${message}\nA name without ./ in front imports a library another plugin provides ("${id}/…"): no plugin provides "${id}" here, and the map keeps no copy of it.`;
}

/**
 * The options a script is checked with: what `compileScript` gives TypeScript, and what the language service
 * (`language.ts`) gives it too, so a hover and an error agree. "trigscript/fog" is the standard library's module and
 * "stamps/patrol" a library's (`libraries`, by id), among the files by the bundler's rules.
 */
export function scriptCompilerOptions(ts: typeof TS, libraries: ScriptLibraries = {}, scripts: Iterable<string> = []): TS.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, types: [], sourceMap: true, noLib: false,
    // A file is a scope of its own with or without an import line, as it is run: its `let score` is not the library's.
    ...(filesAreModules(scripts) ? { moduleDetection: ts.ModuleDetectionKind.Force } : {}),
    paths: { [`${MODULE_NAME}/*`]: [`./${STDLIB_DIR}/*`], ...Object.fromEntries(Object.keys(libraries).flatMap((id) => [[`${id}/*`, [`./${LIBRARY_DIR}/${id}/*`]], [id, [`./${LIBRARY_DIR}/${id}/index`]]])) },
    // JSX (in a .tsx file) is a text the game shows: elements are calls of __jsx, which the structured compiler lowers in a program.
    jsx: ts.JsxEmit.React, jsxFactory: "__jsx", jsxFragmentFactory: "__fragment",
  };
}

/**
 * Whether every file of a script is a module of its own, by the files' texts. Not when a file with no import or export
 * line declares types: the other files have them from it, as they always had, and `interface Array<T> { sum(): number }`
 * adds to the library's. Yes even so when one has a `let score = shared(0)` at its top, which is a name of that file's and no other's.
 */
export function filesAreModules(scripts: Iterable<string>): boolean {
  let types = false;
  for (const text of scripts) {
    if (/^(?:export +)?let\b[^;\n]*=\s*[(\s]*(?:\w+\.)?shared\s*\(/m.test(text)) return true;
    if (/^(?:declare +)?(?:interface|type|const +enum) +\w/m.test(text) && !/^(?:import|export)\b/m.test(text)) types = true;
  }
  return !types;
}

/** The names that came with 4.9: a script from before it may have its own at the top of a file. */
const NEW_NAMES = ["damageTable", "defineWeapon"] as const;
/**
 * The declarations (`generateDeclarations`) for a script's files. In a file that is no module (`filesAreModules`) a
 * `const damageTable` of the script's own would be a second one of the library's name, as `const units` always was: the library's
 * global of that name is left out then. `import { damageTable } from "trigscript"` has it still.
 */
export function declarationsFor(declarations: string, scripts: Iterable<string>): string {
  const texts = [...scripts];
  if (filesAreModules(texts)) return declarations;
  const plain = texts.filter((t) => !/^(?:import|export)\b/m.test(t));
  for (const name of NEW_NAMES) {
    const own = new RegExp(`^(?:declare +)?(?:(?:(?:const +)?enum|async +function\\*?|function\\*?|class|namespace|const|let|var) +${name}\\b|(?:const|let|var)\\b.*, *${name} *(?::[^,=]+)?=(?![=>]))`, "m");
    if (!plain.some((t) => own.test(t))) continue;
    // (With what is said of it: a comment left behind would be the next name's.)
    declarations = declarations.replace(new RegExp(`^/\\*\\*(?:(?!\\*/)[^])*\\*/\ndeclare (?:const ${name}: \\{[^]*?^\\} \\};|function ${name}\\(.*;)\n`, "m"), "");
  }
  return declarations;
}

/** The other plugins' libraries a script may import: by a valid id, never the standard library's own name. */
export const usableLibraries = (libraries: ScriptLibraries = {}): ScriptLibraries =>
  Object.fromEntries(Object.entries(libraries).filter(([id]) => id !== MODULE_NAME && LIBRARY_ID.test(id)));

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+/g, "/");
}

/**
 * A boolean TypeScript believes can have no value: after `ready = false; while (!ready) await sleep(frames(1));` it has
 * `ready` false for ever, and `never` from there on. Another program or a task sets it, so what it holds is what it is
 * declared to hold. The same goes for `const r = ready` there. Anything else that is `never` stays that.
 */
function keepNarrowed(ts: typeof TS, checker: TS.TypeChecker): void {
  const typeAt = checker.getTypeAtLocation.bind(checker);
  const declared = (node: TS.Node, depth = 0): TS.Type | undefined => {
    if (depth > 8) return undefined;
    if (ts.isParenthesizedExpression(node)) return declared(node.expression, depth + 1);
    if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return declared(node.left, depth + 1) ?? declared(node.right, depth + 1);
    if (!ts.isIdentifier(node)) return undefined;
    const symbol = checker.getSymbolAtLocation(node), type = symbol && checker.getTypeOfSymbol(symbol);
    if (!type) return undefined;
    if (!(type.flags & ts.TypeFlags.Never)) return type.flags & ts.TypeFlags.BooleanLike ? type : undefined;
    const d = symbol.valueDeclaration;
    return d && ts.isVariableDeclaration(d) && !d.type && d.initializer ? declared(d.initializer, depth + 1) : undefined;
  };
  checker.getTypeAtLocation = (node) => {
    const type = typeAt(node);
    return type.flags & ts.TypeFlags.Never ? declared(node) ?? type : type;
  };
}

/** Compile a script against a map's names. Never throws for script errors — read `diagnostics`. */
export function compileScript(ts: typeof TS, files: ScriptFiles, names: ScriptNames, options: CompileOptions): CompileResult {
  const diagnostics: ScriptDiagnostic[] = [];
  const result = (extra: Partial<CompileResult> = {}): CompileResult => {
    diagnostics.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
    // A function of the script's is compiled where each call is: its error once, not once a call.
    const said = new Set<string>();
    for (let i = diagnostics.length - 1; i >= 0; i--) {
      const d = diagnostics[i], key = `${d.file}:${d.line}:${d.column}:${d.message}`;
      if (said.has(key)) diagnostics.splice(i, 1); else said.add(key);
    }
    // (A warning in a function several programs use, once: each of them has a copy of it.)
    const warned = new Set<string>(), hints = (extra.hints ?? []).filter((h) => {
      const key = `${h.file}:${h.line}:${h.label}`;
      return !h.warning || (!warned.has(key) && !!warned.add(key));
    });
    return { triggers: [], sources: [], strings: [], sounds: [], variables: [], programs: [], buildTime: [], refs, ir: [], input: null, tests: null, ...extra, hints, diagnostics, ok: diagnostics.length === 0 };
  };

  const refs: MapReference[] = [];
  const scripts = new Map<string, string>();
  // A video, an image or a sound among the files (`media.ts`) is no TypeScript: an import of it gives a value the linker makes.
  const media = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) (isMediaFile(path) ? media : scripts).set(normalizePath(path), text);
  // The standard library's modules the script imports ("trigscript/fog"), as files of its own: only those, since one
  // may hold a program of its own.
  // Other plugins' libraries the script imports, the same way — before the standard library, which a library may import.
  const libraries = usableLibraries(options.libraries);
  for (const [path, text] of Object.entries(libraryImports([...scripts.values()], libraries).files)) scripts.set(path, text);
  for (const name of stdlibImports([...scripts.values()])) scripts.set(stdlibPath(name), STDLIB[name]);
  const entry = entryOf(scripts.keys());
  if (!scripts.has(entry)) {
    diagnostics.push({ file: ENTRY_FILE, line: 1, column: 1, endLine: 1, endColumn: 1, message: `The script has no ${ENTRY_FILE}; that is the file a build starts from.`, source: "compiler" });
    return result();
  }
  const fileNames = [...scripts.keys()];
  const texts = new Map<string, string>([...scripts, [DECLARATIONS_FILE, declarationsFor(generateDeclarations(names), scripts.values())], [LIB_FILE, options.lib]]);

  /* ── Check ── */
  const compilerOptions = scriptCompilerOptions(ts, libraries, scripts.values());
  const outputs = new Map<string, string>();
  const host: TS.CompilerHost = {
    // (`options`: what makes a file with no import line a module, `moduleDetection`.)
    getSourceFile: (name, options) => {
      const text = texts.get(name);
      return text === undefined ? undefined : ts.createSourceFile(name, text, options, true, name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    },
    getDefaultLibFileName: () => LIB_FILE,
    writeFile: (name, text) => { outputs.set(name, text); },
    getCurrentDirectory: () => "",
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (f) => texts.has(f),
    readFile: (f) => texts.get(f),
  };
  const program = ts.createProgram([...fileNames, DECLARATIONS_FILE], compilerOptions, host);
  const checker = program.getTypeChecker();
  keepNarrowed(ts, checker);
  scriptSources.set(checker, program.getSourceFiles().filter((f) => !f.isDeclarationFile));
  const position = (sf: TS.SourceFile, start: number, end: number) => {
    const a = sf.getLineAndCharacterOfPosition(start);
    const b = sf.getLineAndCharacterOfPosition(end);
    return { line: a.line + 1, column: a.character + 1, endLine: b.line + 1, endColumn: b.character + 1 };
  };
  const nodeError = (node: TS.Node, message: string, source: ScriptDiagnostic["source"] = "compiler") => {
    const sf = node.getSourceFile();
    const pos = position(sf, node.getStart(sf), node.getEnd());
    // A line the plan already faulted needs no second message from the lowering.
    if (planned.has(`${sf.fileName}:${pos.line}`) && source === "compiler") return;
    diagnostics.push({ file: sf.fileName, ...pos, message, source });
  };
  // Filled in after the programs are planned; empty until then.
  const planned = new Set<string>();
  const tables = new Set(allTables(names).map((t) => t.object));
  for (const name of fileNames) {
    const sf = program.getSourceFile(name)!;
    // `locations` itself, or the `locations` of `ts.locations` through a namespace import: the library's symbol either way.
    const tableOf = (e: TS.Expression): string | null => {
      const id = ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) ? e.name : null;
      const lib = id ? libraryName(ts, checker, id) : null;
      return lib && tables.has(lib) ? lib : null;
    };
    const visit = (node: TS.Node) => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
        const object = tableOf(node.expression);
        if (object) refs.push({ file: name, ...position(sf, node.name.getStart(sf), node.name.getEnd()), object, key: node.name.text, quoted: false });
      } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        const object = tableOf(node.expression);
        if (object) refs.push({ file: name, ...position(sf, node.argumentExpression.getStart(sf), node.argumentExpression.getEnd()), object, key: node.argumentExpression.text, quoted: true });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  /** Where a name TypeScript cannot find is declared, when that is another file of the script, which does not export it. */
  const declaredElsewhere = (message: string, from: string): string => {
    const name = /'(\w+)'/.exec(message)?.[1];
    for (const path of name ? fileNames : []) {
      const sf = program.getSourceFile(path);
      if (path === from || !scripts.has(path) || !sf?.statements.some((s) => (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s) ? [s.name] : ts.isVariableStatement(s) ? s.declarationList.declarations.map((x) => x.name) : []).some((n) => !!n && ts.isIdentifier(n) && n.text === name))) continue;
      return ` ${name} is declared in ${path}: write export before it there, and import it here.`;
    }
    return "";
  };
  // `const { score } = state;` of a namespace import: a copy of what the variable is when the script is built, which is nothing.
  for (const path of fileNames) {
    const look = (n: TS.Node): void => {
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent) && !n.dotDotDotToken) {
        const key = n.propertyName ?? n.name, name = ts.isIdentifier(key) || ts.isStringLiteralLike(key) ? key.text : undefined;
        if (name && sharedField(ts, checker, n.parent, name)) nodeError(n, `${name} is shared by every program, and taking it out of its file like this has no value to take: read it as state.${name}, state being the name the file is imported as, or import it by name (import { ${name} } from …).`);
      }
      ts.forEachChild(n, look);
    };
    if (scripts.has(path)) look(program.getSourceFile(path)!);
  }
  // `on.attacked({ weapon: … })`, `{ by: units.ZergZergling }`: what TypeScript says of them is that there is no such
  // field, or which numbers are players. The reason is the game's.
  const unheard: { sf: TS.SourceFile; from: number; to: number; only?: readonly number[] }[] = [];
  for (const path of fileNames) {
    const sf = program.getSourceFile(path)!;
    const look = (n: TS.Node): void => {
      const extra = ts.isCallExpression(n) ? tooManyHanded(ts, checker, n) : undefined;
      if (extra) { nodeError(extra.node, extra.why); unheard.push({ sf, from: n.getStart(sf), to: n.getEnd(), only: [NO_OVERLOAD, IMPLICIT_ANY] }, { sf, from: extra.handler, to: extra.handler + 1, only: [NOT_THE_PARAMETER] }); }
      const filter = ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "attacked" && isOnCall(ts, checker, n) ? n.arguments[0] : undefined;
      if (filter && ts.isObjectLiteralExpression(filter)) for (const p of filter.properties) {
        const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : "";
        const of = ts.isPropertyAssignment(p) && (ts.isPropertyAccessExpression(p.initializer) || ts.isElementAccessExpression(p.initializer)) && ts.isIdentifier(p.initializer.expression) ? libraryName(ts, checker, p.initializer.expression) : null;
        const why = key === "weapon" || of === "weapons" ? "on.attacked() cannot look for a weapon: the game keeps which player hit a unit last, and not with what."
          : key === "attacker" || (key === "by" && of === "units") ? "on.attacked() cannot look for the type of the attacking unit: the game keeps which player hit a unit last, and not which unit did. by is that player, P1 … P8, and type the type of the unit that was hit." : null;
        if (!why) continue;
        nodeError(p, why);
        unheard.push({ sf, from: n.getStart(sf), to: n.getEnd() });
      }
      ts.forEachChild(n, look);
    };
    if (scripts.has(path)) look(sf);
  }
  /** A fault in the script's words: a name another file declares, or what `plainFault` says to write. */
  const faultSaid = (d: TS.Diagnostic, said: string, file: string): string | undefined => {
    const elsewhere = NAME_NOT_FOUND.has(d.code) ? declaredElsewhere(said, file) : "";
    // (TypeScript's advice for such a name is a package or a compiler option, which a script has none of.)
    const first = NAME_NOT_FOUND.has(d.code) && d.code !== 2552 ? said.replace(/^(Cannot find name '[^']*'\.)[^]*$/, "$1") : said;
    return elsewhere ? first + elsewhere : plainFault(d, { ts, checker, names, lost: lost.get(d.file!) ?? new Set() }) ?? (first !== said ? first : undefined);
  };
  // The whole program, not just the scripts: a broken declaration file is a bug worth seeing.
  const faults = ts.getPreEmitDiagnostics(program).filter((d) => d.category === ts.DiagnosticCategory.Error);
  const unread = new Set<TS.Diagnostic>(program.getSyntacticDiagnostics());
  // The names not found in each file; and the calls of one, whose functions' parameters have no type either.
  const lost = new Map<TS.SourceFile, Set<string>>();
  for (const d of faults) if (d.file && d.start !== undefined && (NAME_NOT_FOUND.has(d.code) || NO_SUCH_MEMBER.has(d.code))) {
    const names = lost.get(d.file) ?? new Set<string>();
    lost.set(d.file, names.add(d.file.text.slice(d.start, d.start + (d.length ?? 0))));
    const call = callOf(ts, d.file, d.start, d.length ?? 0);
    if (call) unheard.push({ sf: d.file, from: call.getStart(d.file), to: call.getEnd(), only: [IMPLICIT_ANY] });
  }
  for (const d of faults) {
    // `const out = [createUnit(…)]; out.push(displayText(…));`: a list of actions TypeScript takes for one of units, by what is first in it.
    const said = ts.flattenDiagnosticMessageText(d.messageText, "\n");
    if (isListOfUnitsGivenAnAction(said)) continue;
    const sf = d.file;
    if (sf && d.code === NOT_SPREAD && spreadsCondition(ts, checker, nodeAt(ts, sf, d.start ?? 0, d.length ?? 0))) continue;
    if (unheard.some((x) => x.sf === sf && d.start !== undefined && d.start >= x.from && d.start < x.to && (!x.only || x.only.includes(d.code)))) continue;
    const pos = sf && d.start !== undefined ? position(sf, d.start, d.start + (d.length ?? 0)) : { line: 1, column: 1, endLine: 1, endColumn: 1 };
    const file = sf ? sf.fileName : ENTRY_FILE;
    const where = sf && !scripts.has(sf.fileName) ? `${sf.fileName}: ` : "";
    diagnostics.push({ file: scripts.has(file) ? file : ENTRY_FILE, ...pos, message: where + (sf && d.code === NO_OVERLOAD && eventFilterFault(ts, checker, sf, d.start ?? 0) || (sf && scripts.has(file) && faultSaid(d, said, file)) || missingLibrary(renamedUnit(said), libraries)), source: "typescript", code: d.code, ...(unread.has(d) ? { syntax: true as const } : {}) });
  }
  if (diagnostics.length) return result();

  /* ── Plan the programs and the game functions ── */
  const plans = new Map<TS.Node, ProgramPlan>();
  /** The classes at the top of the script's files, each planned as a game function is (`planClass`). */
  const classPlans = new Map<TS.ClassDeclaration, ProgramPlan>();
  /** The functions at the top of the script's files, each planned as a game function is (`planFunction`). */
  const functionPlans = new Map<TS.Node, ProgramPlan>();
  const byPosition = new Map<string, { plan: ProgramPlan; sf: TS.SourceFile; name?: string }>();
  const fileIndex = (sf: TS.SourceFile) => fileNames.indexOf(sf.fileName);
  const buildTime: SourceRange[] = [];
  const ranWhenBuilt = functionsRun(ts, checker, () => fileNames.map((n) => program.getSourceFile(n)!), plans);
  /** The files somebody wrote for this script: not the standard library's and not another plugin's. */
  const written = (name: string): boolean => !name.startsWith(`${STDLIB_DIR}/`) && !name.startsWith(`${LIBRARY_DIR}/`);
  const inTexts: LineHint[] = [];
  const idle: (() => void)[] = [];
  for (const name of fileNames) {
    const sf = program.getSourceFile(name)!;
    const visit = (node: TS.Node) => {
      // Its errors wait for a program that makes an instance of it (`classBody` below); a class only ever used when the
      // script is built has none.
      if (isScriptClass(ts, node) && !isTestFile(name)) {
        const plan = planClass(ts, checker, node);
        classPlans.set(node, plan);
        byPosition.set(`${fileIndex(sf)}:${node.getStart(sf)}`, { plan, sf, name: node.name!.text });
      }
      // A function at the top of a file: its errors, too, wait for a program that calls it with its own values.
      if (isScriptFunction(ts, node) && !isTestFile(name)) {
        const plan = planFunction(ts, checker, node);
        functionPlans.set(node, plan);
        byPosition.set(`${fileIndex(sf)}:${node.getStart(sf)}`, { plan, sf, name: node.name!.text });
      }
      const arrowFn = !isTestFile(name) ? scriptArrow(ts, node) : undefined;
      if (arrowFn) {
        const plan = planFunction(ts, checker, arrowFn);
        functionPlans.set(arrowFn, plan);
        byPosition.set(`${fileIndex(sf)}:${arrowFn.getStart(sf)}`, { plan, sf, name: ((node as TS.VariableDeclaration).name as TS.Identifier).text });
      }
      // `on.died(…)` at the top of a file: a program of its own, its body the statement.
      if (isTopListener(ts, checker, node) && !isTestFile(name)) {
        const plan = planListener(ts, checker, node);
        plans.set(node, plan);
        byPosition.set(`${fileIndex(sf)}:${node.getStart(sf)}`, { plan, sf });
        for (const e of plan.errors) nodeError(e.node, e.message);
        for (const e of plan.hoisted) buildTime.push({ file: name, ...position(sf, e.getStart(sf), e.getEnd()) });
        return;
      }
      if (ts.isCallExpression(node)) {
        const lib = libraryCallName(ts, checker, node);
        const arrow = node.arguments[0];
        if ((lib === "program" || lib === "game") && arrow && (ts.isArrowFunction(arrow) || ts.isFunctionExpression(arrow))) {
          const plan = planProgram(ts, checker, arrow, { parameters: lib === "game" });
          plans.set(arrow, plan);
          // `const award = game(…)`: the name, for the triggers' labels.
          const fnName = lib === "game" && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : undefined;
          byPosition.set(`${fileIndex(sf)}:${arrow.getStart(sf)}`, { plan, sf, ...(fnName ? { name: fnName } : {}) });
          for (const e of plan.errors) nodeError(e.node, e.message);
          for (const e of plan.hoisted) buildTime.push({ file: name, ...position(sf, e.getStart(sf), e.getEnd()) });
          return; // A program inside a program is the plan's error; nothing to find below.
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    // A test file is never part of the build: nothing that is may lean on one.
    if (!isTestFile(name)) {
      for (const st of sf.statements) {
        const spec = (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier) ? st.moduleSpecifier : null;
        const target = spec ? resolveModule(new Set(fileNames), name, spec.text) : null;
        if (spec && target && isTestFile(target)) nodeError(spec, `${target} is a test file, and a test file is never part of the build: only another test file imports one. What both need belongs in a file of its own.`);
      }
    }
    // Outside the programs, a condition or an action is a value: testing one as a boolean is a mistake TypeScript lets pass.
    checkValuesAsBooleans(ts, checker, sf, plans, ranWhenBuilt, (node, message) => nodeError(node, message));
    if (written(name)) {
      // (What the check above has said something of has been told.)
      const at = (n: TS.Node) => position(sf, n.getStart(sf), n.getEnd());
      const say = (n: TS.Node, message: string) => { const p = at(n); if (!diagnostics.some((d) => d.file === name && d.line === p.line && d.column === p.column)) nodeError(n, message); };
      namesAsBooleans(ts, checker, sf, say);
      // (Said after the run: what `if (score) print("x");` is wrong about first is `score`.)
      nobodyRuns(ts, checker, sf, (n, message) => { idle.push(() => { if (!planned.has(`${name}:${at(n).line}`)) say(n, message); }); });
      const inProgram = (n: TS.Node): boolean => { for (let p: TS.Node | undefined = n; p; p = p.parent) if (ts.isFunctionLike(p) || (ts.isExpressionStatement(p) && isTopListener(ts, checker, p))) return true; return false; };
      if (!isTestFile(name)) inTexts.push(...valuesInTexts(ts, checker, sf, names, inProgram, say));
    }
  }
  if (diagnostics.length) return result();
  // The plan's errors do not stop the run: a body with a fault still lowers, so every problem shows at once.
  for (const d of diagnostics) planned.add(`${d.file}:${d.line}`);

  /* ── Emit ── */
  const emitted = program.emit(undefined, undefined, undefined, false, { before: [transformer(ts, checker, { fileIndex, planFor: (arrow) => plans.get(arrow), planForClass: (cls) => classPlans.get(cls), planForListener: (stmt) => plans.get(stmt), planForFunction: (fn) => functionPlans.get(fn) })] });
  for (const d of emitted.diagnostics) {
    if (d.category === ts.DiagnosticCategory.Error) diagnostics.push({ file: ENTRY_FILE, line: 1, column: 1, endLine: 1, endColumn: 1, message: ts.flattenDiagnosticMessageText(d.messageText, "\n"), source: "typescript" });
  }
  if (diagnostics.length > planned.size) return result();
  const linked = new Map<string, LinkedFile>();
  for (const name of fileNames) {
    const base = name.replace(/\.tsx?$/, "");
    const js = outputs.get(`${base}.js`);
    if (js === undefined) { diagnostics.push({ file: name, line: 1, column: 1, endLine: 1, endColumn: 1, message: "The file produced no JavaScript.", source: "compiler" }); continue; }
    linked.set(name, { js, map: outputs.get(`${base}.js.map`) });
  }
  if (diagnostics.length > planned.size) return result();

  /* ── Run ── */
  const collector = new Collector();
  collector.where = () => where(new Error());
  collector.soundContents = options.sounds !== false;
  const registry = new TestRegistry();
  const where = (err: unknown) => { const at = locate(err, linked); return at.file ? { file: at.file, line: at.line ?? 1, ...(at.column ? { column: at.column } : {}) } : null; };
  registry.where = () => where(new Error()) ?? { file: ENTRY_FILE, line: 1 };
  const runtime = { ...createRuntime(names, collector), ...registry.library() };
  collector.running = true;
  // The entry first, so the programs are there; then the contributed entries, in their order; then the test files,
  // which nothing imports.
  const entries = options.entries ?? [];
  for (const e of entries) if (!scripts.has(normalizePath(e))) diagnostics.push({ file: ENTRY_FILE, line: 1, column: 1, endLine: 1, endColumn: 1, message: `The build names ${e} as an entry, and the script has no such file.`, source: "compiler" });
  if (diagnostics.length) return result();
  const ran = new Set<string>();
  const failure = runModules(linked, entry, runtime, MODULE_NAME, { ran, imported: TESTING_NAMES, then: [...entries.map(normalizePath), ...fileNames.filter(isTestFile).sort()], media: (path) => { const text = media.get(path); return text === undefined ? undefined : mediaValue(path, text); } });
  collector.running = false;
  if (failure) {
    const line = failure.line ?? 1;
    diagnostics.push({ file: failure.file ?? ENTRY_FILE, line, column: failure.column ?? 1, endLine: line, endColumn: (failure.column ?? 1) + 1, message: failure.message, source: "script" });
    return result();
  }

  for (const say of idle) say();

  /* ── The triggers, and the programs as IR ── */
  const sourceOf = (at: [number, number] | null): TriggerSource | null => (at ? { file: fileNames[at[0]] ?? ENTRY_FILE, line: at[1] } : null);
  const bodies = new Map<ProgramDescriptor, Body | null>();
  const bodyOf = (d: ProgramDescriptor): Body | null => {
    let b = bodies.get(d);
    if (b !== undefined) return b;
    const found = byPosition.get(`${d.at[0]}:${d.pos}`);
    if (!found) b = null;
    else {
      try { b = newBody(found.plan, found.sf, d.hoisted(), found.name); } catch { b = null; }
    }
    bodies.set(d, b);
    return b;
  };
  const resolve = (fn: GameFunctionValue): Body | undefined => bodyOf(fn.descriptor) ?? undefined;
  // A class of the script's own, when a program makes an instance of it: its plan, with what the run made of its bodies'
  // build-time parts. Its plan's errors are reported now, once.
  const classBodies = new Map<TS.ClassDeclaration, Body | null>();
  const classBody = (cls: TS.ClassDeclaration): Body | undefined => {
    let b = classBodies.get(cls);
    if (b === undefined) {
      const sf = cls.getSourceFile();
      const key = `${fileIndex(sf)}:${cls.getStart(sf)}`;
      const found = byPosition.get(key);
      const ran = collector.classes.get(key);
      b = null;
      if (found && ran) {
        try { b = newBody(found.plan, found.sf, ran.hoisted(), found.name); } catch { b = null; }
        for (const e of found.plan.errors) nodeError(e.node, e.message);
      }
      classBodies.set(cls, b);
    }
    return b ?? undefined;
  };

  // A function of the script's own, when a program calls it with its own values: the same, from what `__fn` was handed.
  const functionBodies = new Map<TS.Node, Body | null>();
  const functionBody = (fn: TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression): Body | undefined => {
    let b = functionBodies.get(fn);
    if (b === undefined) {
      const sf = fn.getSourceFile();
      const key = `${fileIndex(sf)}:${fn.getStart(sf)}`;
      const found = byPosition.get(key);
      const ran = collector.functions.get(key);
      b = null;
      if (found && ran) {
        try { b = newBody(found.plan, found.sf, ran.hoisted(), found.name); } catch { b = null; }
        for (const e of found.plan.errors) nodeError(e.node, e.message);
      }
      functionBodies.set(fn, b);
    }
    return b ?? undefined;
  };

  // Every class written in the script's files, for what a type of a program may be an instance of (B9).
  let classList: TS.ClassDeclaration[] | null = null;
  const scriptClasses = (): TS.ClassDeclaration[] => {
    if (classList) return classList;
    classList = [];
    const found = classList;
    const visit = (n: TS.Node) => { if (ts.isClassDeclaration(n) && n.name) found.push(n); ts.forEachChild(n, visit); };
    for (const name of fileNames) { const sf = program.getSourceFile(name); if (sf) visit(sf); }
    return classList;
  };

  // The variables at the top of a file that the programs share: made by the first program that names one.
  const shared: NonNullable<StructuredContext["shared"]> = { made: new Map(), start: (d) => collector.shared.get(`${fileIndex(d.getSourceFile())}:${d.getStart(d.getSourceFile())}`) };

  const scriptFiles = () => fileNames.filter((name) => !isTestFile(name)).map((name) => program.getSourceFile(name)).filter((sf) => !!sf);

  const triggers: TriggerRecord[] = [];
  const sources: (TriggerSource | null)[] = [];
  const programs: ProgramInfo[] = [];
  const variables: VariableInfo[] = [];
  const hints: LineHint[] = [];
  const ir: Program[] = [];
  // Every program is walked first, and then worked out: who may be nobody is known when all of them are there.
  const followed: Followed[] = [], workedOut: (() => void)[] = [];
  let syncSlots = 0;
  for (const entry of collector.entries) {
    const from = sourceOf(entry.kind === "trigger" ? entry.at : entry.descriptor.at);
    if (from && isTestFile(from.file)) {
      diagnostics.push({ file: from.file, line: from.line, column: 1, endLine: from.line, endColumn: 2, message: `${entry.kind}() in a test file: a test file is never part of the build, so what it declares would not be in the map. Declare it in a file main.ts imports, and test it from here.`, source: "compiler" });
      continue;
    }
    if (entry.kind === "trigger") { triggers.push(entry.record); sources.push(sourceOf(entry.at)); continue; }
    const file = fileNames[entry.descriptor.at[0]];
    const at = sourceOf(entry.descriptor.at) ?? { file, line: 1 };
    const body = bodyOf(entry.descriptor);
    if (!body) { diagnostics.push({ file, line: at.line, column: 1, endLine: at.line, endColumn: 2, message: "program(): the body could not be found again.", source: "compiler" }); continue; }
    const owners = entry.options.owners;
    const owner = owners.find((o) => o < PLAYER_SLOTS) ?? 0;
    // Walked again when kept functions turned out to use variables of the blocks they were written in: those are kept in
    // environments the next walk (closures over locals), and only the last walk's errors are said.
    // Walked again, too, when classes turned out to be kept by reference (B9): their instances are rows of the object
    // table the next walk. (Each walk gives back only what the ones before did not know, so this ends.)
    const boxed = new Set<TS.Node>();
    const refs = new Set<TS.ClassDeclaration>();
    let emitted: ReturnType<Structured["run"]>;
    // What was said before a start() made a class one kept by reference, and which: when the class cannot be, that is
    // said at the start(), and not what the walk with it so stumbles on.
    let before: [TS.Node, string][] = [];
    const forTasks: TaskRef[] = [];
    const faulty = new Set<string>();
    // The names for a row of a list that is followed as the rows move, and whether a class went by reference for one's sake.
    let follow = new Set<TS.Node>(), forRows = false, plainRows = false;
    // Where something was said with the class by reference.
    const byReference = new Set<TS.Node>();
    // A function of the script's that changed what it was handed as the program was walked again: it may have done so before, or what was read then be kept.
    let again: TS.CallExpression | undefined;
    const seen = new WeakMap<object, number>(), outer = new WeakSet<object>();
    for (let walks = 0; ; walks++) {
      const handed = new Handed(seen, walks);
      const said: [TS.Node, string, "compiler" | "script" | undefined][] = [];
      emitted = new Structured({ ts, checker, body, owner, owners, perPlayer: entry.options.perPlayer, strings: collector.strings, error: (node, message, source) => { said.push([node, plainTypes(message), source]); }, resolve, classBody, functionBody, shared, boxed, refs, follow, plainRows, handing: (value, call, there) => handed.take(value, call, there), outer, classes: scriptClasses(), files: scriptFiles(), unitTypes: names.unitTypes }).run();
      again ??= handed.changed();
      if (emitted.refsForRows) forRows = true;
      if (emitted.boxes?.length || emitted.refs?.length || emitted.follow?.length) { for (const d of emitted.follow ?? []) follow.add(d); for (const d of emitted.boxes ?? []) boxed.add(d); for (const c of emitted.refs ?? []) refs.add(c); if (emitted.refsForTasks) { if (!forTasks.length) before = said.map(([node, message]) => [node, message]); forTasks.push(...emitted.refsForTasks); } continue; }
      // (By reference something was refused: once more as it was, the rows followed instead.)
      if (forRows && said.length) { for (const [node] of said) byReference.add(node); boxed.clear(); refs.clear(); follow = new Set(); forTasks.length = 0; before = []; forRows = false; plainRows = true; continue; }
      // (What was wrong by reference too is what stands in the way: the rest comes of its class not being so.)
      const both = said.filter(([node]) => byReference.has(node));
      if (both.length) said.splice(0, said.length, ...both);
      const found = said.filter(([node, message]) => !before.some((b) => b[0] === node && b[1] === message));
      if (forTasks.length && (found.length || forTasks.some((t) => t.never))) {
        const lost = forTasks.filter((t) => t.never), cannot = lost.length ? lost : forTasks.filter((t) => t.why);
        const own = cannot.map((t): (typeof said)[number] => [t.node, `The task is handed ${t.name}, an instance of ${t.cls} that is made or picked again each time this start() runs: tasks started before would find another's, and a ${t.cls} cannot be kept apart for each task — ${(t.why ?? found[0][1]).replace(/\.$/, "")}. Make the instance once, outside the loop or the function around the start(), or keep what is in that field outside the class.`, undefined]);
        if (cannot.length) said.splice(0, said.length, ...said.filter((x) => !found.includes(x)), ...own);
        else for (const x of found) x[1] = `${x[1].replace(/\.$/, "")}. (Its class is kept by reference, because an instance is handed to a start().)`;
      }
      if (again && !said.length) {
        const call = again, fn = call.expression.getText();
        said.push([call, `${fn}() changes what it is handed here, which was made before the program runs: that is done as the map is built, not in the game, and here it may be done more than once. Make what ${fn}() is handed inside the program, by a name of its own (const it = …;), and hand over that.`, undefined]);
      }
      for (const [node, message, source] of said) {
        if (!followsFrom(ts, checker, node, message, emitted.undeclared, said)) nodeError(node, message, source);
        for (let n = node; n; n = n.parent) if (ts.isIterationStatement(n, false)) faulty.add(`${n.getSourceFile().fileName}:${n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
      break;
    }
    if (entry.options.name) emitted.program.name = entry.options.name;
    // A program given no owner is the map's own: it does not stop when Player 1 is not in the game.
    const always = !entry.options.owned;
    if (always) emitted.program.always = true;
    followed.push(emitted);
    workedOut.push(() => {
    // What every number is read as, written into the operations that care, before anything looks at the program.
    const mixes = typeNumbers(emitted.program, hints);
    // The values each number can take, for the lowering to take only the bits a value has.
    if (options.ranges !== false) rangeNumbers(emitted.program);
    syncSlots += numberSyncSlots(emitted.program, syncSlots);
    markRecursion(emitted.program);
    // A function that calls itself keeps its variables on the stack, and an environment's references would not be counted there.
    if (emitted.envVars) for (const f of emitted.program.functions ?? []) {
      if (f.recursive && declarations(f.body).some((d) => emitted.envVars!.has(d.id))) diagnostics.push({ file: f.at.file, line: f.at.line, column: f.at.column, endLine: f.at.line, endColumn: f.at.column + 1, message: `${f.name} calls itself, and a function kept as a value uses one of its variables: that is not supported yet. Keep the variable in the program, or hand it to the kept function as an argument.`, source: "compiler" });
    }
    const index = programs.length;
    ir.push(emitted.program);
    programs.push({ ...(emitted.program.name ? { name: emitted.program.name } : {}), owner, owners, perPlayer: entry.options.perPlayer, ...(always ? { always } : {}), source: at });
    for (const d of inSource(emitted.program)) if (!d.temp) variables.push({ name: d.name, kind: d.kind, program: index, shared: d.shared, ...(d.across ? { across: true } : {}), at: d.at, ...(d.bits ? { bits: d.bits } : {}), ...(d.unsigned ? { unsigned: true } : {}), ...(d.fixed ? { fixed: true } : {}) });
    // What would freeze the game or cannot be built is a fault of the script, said where it is.
    const check = checkProgram(emitted.program);
    // What only one computer knows, kept from what changes the game (B5).
    const local = checkLocal(emitted.program);
    // Checked as the script wrote it; only then is a function that calls itself taken apart into what a backend can re-enter.
    const recursion = settleRecursion(emitted.program);
    for (const d of [...mixes, ...check.errors, ...local.errors, ...recursion]) {
      if (planned.has(`${d.at.file}:${d.at.line}`)) continue;
      // Of a loop with a line that did not compile, nobody knows yet whether it ends.
      if ("endless" in d && faulty.has(`${d.at.file}:${d.at.line}`)) continue;
      diagnostics.push({ file: d.at.file, line: d.at.line, column: d.at.column, endLine: d.at.line, endColumn: d.at.column + 1, message: d.message, source: "compiler" });
    }
    hints.push(...check.hints, ...local.warnings, ...currentPlayerHints(ts, checker, body.plan.body, entry.options.perPlayer));
    });
  }
  const told = new Set<string>();
  for (const at of settleNobody(followed)) {
    if (told.has(`${at.file}:${at.line}`)) continue;
    told.add(`${at.file}:${at.line}`);
    hints.push({ file: at.file, line: at.line, label: "false for Player 1", note: "In a run for Player 1 this comparison with CurrentPlayer is false even where it should be true: the player may come from a place with nobody in it, which reads 0 as Player 1's number does. Compare the list's or the table's own cell (owners[i] === CurrentPlayer), or keep it in a const and compare that." });
  }
  for (const work of workedOut) work();
  // The weapons defined at the top of a file: a program of the build's own, last in the list (a program keeps its place) and first to run.
  const weaponsAt = (at: { file: string; line: number }, message: string) => { diagnostics.push({ file: at.file, line: at.line, column: 1, endLine: at.line, endColumn: 2, message, source: "compiler" }); };
  const defining = weaponProgram(collector.weapons, ir, names, weaponsAt);
  // A spare weapon taken by name as well would be the same weapon twice.
  for (const r of refs) if (r.object === "weapons") {
    const id = names.weapons.entries.find((e) => e.keys.includes(r.key))?.value;
    if (collector.weapons.some((w) => w.id === id)) diagnostics.push({ file: r.file, line: r.line, column: r.column, endLine: r.endLine, endColumn: r.endColumn, message: `weapons.${r.key} is one of the spare weapons defineWeapon() hands out, and it has given this one away: use defineWeapon() for this one too.`, source: "compiler" });
  }
  hints.push(...weaponWarnings(ir, collector.weapons, names));
  if (defining) {
    typeNumbers(defining);
    if (options.ranges !== false) rangeNumbers(defining);
    ir.push(defining);
    programs.push({ name: defining.name, owner: 0, owners: [0], perPlayer: false, always: true, unlisted: true, source: collector.weapons[0].at ?? { file: ENTRY_FILE, line: 1 } });
  }
  for (const h of inTexts) if (!hints.some((x) => x.file === h.file && x.line === h.line && x.label.endsWith(IS_13))) hints.push(h);
  const importsIt = (from: string, name: string): boolean => program.getSourceFile(from)!.statements.some((st) => (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && !!st.moduleSpecifier && ts.isStringLiteralLike(st.moduleSpecifier) && resolveModule(new Set(fileNames), from, st.moduleSpecifier.text) === name);
  for (const name of fileNames) if (!ran.has(name) && written(name) && !isTestFile(name)) {
    const by = fileNames.filter((f) => importsIt(f, name)), h = leftOut(ts, checker, program.getSourceFile(name)!, entry, { ran: by.find((f) => ran.has(f)), idle: by.length > 0 });
    if (h) hints.push(h);
  }
  const input: InputPlan | null = inputPlan(ir, names.units);
  // Whether a map of our own takes the programs: before the tests, which say nothing of a script that cannot be built.
  const ownRefusal = options.own !== false && diagnostics.length === 0 ? refusalOf({ ir, triggers, strings: collector.strings, input }, options.own) : undefined;
  if (ownRefusal !== undefined) diagnostics.push(...refusalError(ownRefusal, files, programs));
  // The tests: listed whatever else, run when the caller gave them a world and the script is whole.
  let tests: TestReport | null = null;
  if (!registry.empty) {
    // (A unit's name typed in chat: the names the map goes by, unless the caller's world has its own.)
    const world: TestWorld = { ...(input?.unitNames ? { unitNames: Object.fromEntries(input.unitNames) } : {}), ...options.tests?.world };
    tests = options.tests && diagnostics.length === 0
      ? runTests(registry, { triggers, sources, ir, strings: collector.strings, locate: where }, { ...options.tests, world })
      : { list: listTests(registry).list, results: [], only: [], ms: 0 };
  }
  return result({ ir, input, triggers, sources, strings: collector.strings, sounds: [...collector.sounds.values()], variables, programs, buildTime, hints, tests, ...(registry.empty ? {} : { modules: [...linked] }), ...(ownRefusal !== undefined ? { ownRefusal } : {}) });
}

/** The map a script is asked about when no map is known: every player in the game and a person, a player or two in each force, as large as maps come. */
const ANY_MAP: OwnCheck = { players: { slots: [0, 1, 2, 3, 4, 5, 6, 7], forces: [0, 1, 2, 3, 0, 1, 2, 3] }, humans: [0, 1, 2, 3, 4, 5, 6, 7], width: 256 * 32, height: 256 * 32 };

/** Why a map of our own does not take the programs, asked of `map`, or of any map when none is given. On a copy: the build's passes rewrite what they read. */
function refusalOf(r: Pick<CompileResult, "ir" | "triggers" | "strings" | "input">, map: OwnCheck | undefined): string | undefined {
  if (!r.ir.length) return undefined;
  const ask = (m: OwnCheck, oneRunEach: boolean): string | undefined => {
    try {
      const own = emitOwn({ ...r, ir: structuredClone(r.ir) }, m.players, 1, { humans: m.humans, width: m.width, height: m.height, cuwp: 64 }, { ...(m.heapCells !== undefined ? { heapCells: m.heapCells } : {}), ...(m.stackDepth !== undefined ? { stackDepth: m.stackDepth } : {}), ...(oneRunEach ? { oneRunEach } : {}) });
      return typeof own === "string" ? own : undefined;
    } catch (err) {
      return `the build failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  };
  if (!map) return ask(ANY_MAP, true);
  const refusal = ask(map, false);
  // (Something about the map is said first, whatever else is wrong: the script's own fault goes before it.)
  return refusal !== undefined && isOfTheMap(refusalAt(refusal).reason) ? ask({ ...ANY_MAP, ...(map.heapCells !== undefined ? { heapCells: map.heapCells } : {}), ...(map.stackDepth !== undefined ? { stackDepth: map.stackDepth } : {}) }, true) ?? refusal : refusal;
}

/** A refusal as the script's error, on its line: none for one that is about the map. */
function refusalError(refusal: string, files: ScriptFiles, programs: ProgramInfo[]): ScriptDiagnostic[] {
  const at = refusalAt(refusal);
  if (isOfTheMap(at.reason)) return [];
  // (A refusal of an owner names no line: the first program with such an owner.)
  const owned = at.line === null ? programs.find((p) => p.owners.some((o) => o > 7 && o < 12))?.source ?? programs[0]?.source : undefined;
  const line = at.line ?? owned?.line ?? 1, file = at.file ?? owned?.file ?? entryOf(Object.keys(files));
  const text = (files[file] ?? "").split(/\r?\n/)[line - 1] ?? "", column = text.length - text.trimStart().length + 1;
  return [{ file, line, column, endLine: line, endColumn: Math.max(column + 1, text.trimEnd().length + 1), message: sayRefusal(at.reason), source: "compiler" }];
}

/** A compile that was not asked whether a map takes its programs (`own: false`), asked now: the same result when it does. */
export function withRefusal(r: CompileResult, files: ScriptFiles, own?: OwnCheck): CompileResult {
  if (!r.ok) return r;
  const ownRefusal = refusalOf(r, own);
  if (ownRefusal === undefined) return r;
  const diagnostics = refusalError(ownRefusal, files, r.programs);
  return { ...r, ownRefusal, diagnostics, ok: diagnostics.length === 0 };
}

const NO_VARIABLE = / is not a variable of the program(?: or a condition)?\.$/;
/** Whether a fault is at a use of a variable that could not be declared, of which an error is said where it is declared. */
function followsFrom(ts: typeof TS, checker: TS.TypeChecker, node: TS.Node, message: string, undeclared: ReadonlyMap<TS.Node, boolean> | undefined, said: readonly (readonly [TS.Node, ...unknown[]])[]): boolean {
  if (!undeclared?.size) return false;
  const within = (n: TS.Node, d: TS.Node): boolean => n.getSourceFile() === d.getSourceFile() && n.pos >= d.pos && n.end <= d.end;
  const names = (n: TS.Node): boolean => {
    const d = ts.isIdentifier(n) ? declarationOf(ts, checker, n) : undefined;
    if (d && (undeclared.get(d) || (undeclared.has(d) && NO_VARIABLE.test(message))) && !within(node, d) && said.some(([x]) => within(x, d))) return true;
    // (Not into a function written there, whose own faults are its own.)
    return !(ts.isFunctionLike(n) && n !== node) && !!ts.forEachChild(n, (c) => names(c) || undefined);
  };
  return names(node);
}

/** A program's declarations with the shared ones where they are written; those at the top of a file come first. */
function inSource(program: Program): VarDecl[] {
  const shared = (program.sharedVars ?? []).map((s) => s.decl), all = programDeclarations(program).slice(shared.length);
  for (const d of shared) {
    const after = d.across ? 0 : all.findIndex((x) => x.at.file === d.at.file && (x.at.line - d.at.line || x.at.column - d.at.column) > 0);
    all.splice(after < 0 ? all.length : after + (d.across ? shared.indexOf(d) : 0), 0, d);
  }
  return all;
}

/**
 * Outside `program()`, `bring(…)` is a value the game will test and `displayText(…)` a
 * value the game will run; `if (bring(…))` tests whether the object exists, and
 * `bring(…) && deaths(…)` is just `deaths(…)`. TypeScript allows both. Reported as
 * errors on every boolean position — `if`, `while`, `for`, `?:`, `!`, `&&`, `||`.
 */
const isListOfUnitsGivenAnAction = (message: string): boolean => /is not assignable to (parameter of )?type '[^']*OneAction & Unit/.test(message) && /Type 'OneAction' is (missing the following properties from|not assignable to) type '(OneAction & )?Unit'/.test(message);
/** `{ ...c }` of a condition, which is a boolean to TypeScript and a record when the script is built. */
const NOT_SPREAD = 2698;
const spreadsCondition = (ts: typeof TS, checker: TS.TypeChecker, n: TS.Node | undefined): boolean => {
  const e = n && (ts.isSpreadAssignment(n) ? n.expression : ts.isExpression(n) && ts.isSpreadAssignment(n.parent) ? n : undefined);
  return !!e && isConditionType(ts, checker, checker.getTypeAtLocation(e));
};

/** The function or class at the top of a file, called by its name, that a place is in. */
function namedAround(ts: typeof TS, e: TS.Node): TS.Node | undefined {
  let found: TS.Node | undefined;
  for (let p = e.parent; p; p = p.parent) if (isScriptFunction(ts, p) || isScriptClass(ts, p)) found = p; else found = scriptArrow(ts, p) ?? found;
  return found;
}

/** Whether a function or class at the top of a file is used outside the programs, by the script itself or by another function it runs: asked first when it matters. */
function functionsRun(ts: typeof TS, checker: TS.TypeChecker, files: () => TS.SourceFile[], programs: Map<TS.Node, ProgramPlan>): (fn: TS.Node) => boolean {
  let run: Set<TS.Node> | undefined;
  return (fn) => {
    if (!run) {
      const reached = run = new Set<TS.Node>();
      const visit = (n: TS.Node, own?: TS.Node): void => {
        // (A name brought in from another file is no use of it yet.)
        if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
        if (programs.has(n) || (n !== own && (isScriptFunction(ts, n) || isScriptClass(ts, n) || scriptArrow(ts, n)))) return;
        if (ts.isIdentifier(n)) {
          const d = declarationOf(ts, checker, n), of = d && (isScriptFunction(ts, d) || isScriptClass(ts, d) ? d : scriptArrow(ts, d));
          if (of && !reached.has(of)) { reached.add(of); visit(of, of); }
          return;
        }
        ts.forEachChild(n, (c) => visit(c));
      };
      for (const sf of files()) visit(sf);
    }
    return run.has(fn);
  };
}

function checkValuesAsBooleans(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile, programs: Map<TS.Node, ProgramPlan>, ranWhenBuilt: (fn: TS.Node) => boolean, error: (node: TS.Node, message: string) => void) {
  const isLibraryType = (t: TS.Type, name: string): boolean => {
    if (t.isUnion() || t.isIntersection()) return t.types.some((x) => isLibraryType(x, name));
    const decl = t.symbol?.declarations?.[0];
    return t.symbol?.name === name && !!decl && decl.getSourceFile().fileName === DECLARATIONS_FILE;
  };
  /** `when` where `typeof when === "boolean"` was asked of it: the script's own true or false, not the condition it may be. */
  const isPlain = (e: TS.Expression): boolean => {
    const text = e.getText(sf);
    const says = (c: TS.Expression): boolean => ts.isParenthesizedExpression(c) ? says(c.expression) : ts.isBinaryExpression(c) && (c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? says(c.left) || says(c.right)
      : (c.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || c.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken) && ts.isTypeOfExpression(c.left) && c.left.expression.getText(sf) === text && ts.isStringLiteralLike(c.right) && c.right.text === "boolean");
    for (let n: TS.Node = e, up = n.parent; up && !ts.isFunctionLike(up); n = up, up = up.parent) {
      if ((ts.isConditionalExpression(up) && up.whenTrue === n && says(up.condition)) || (ts.isIfStatement(up) && up.thenStatement === n && says(up.expression)) || (ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && up.right === n && says(up.left))) return true;
    }
    return false;
  };
  /** Whether what a name may be is a condition, or a true or false the script itself says (`when: Condition | false`): compared with that word, it is asked which. */
  const orWord = (e: TS.Expression): boolean => {
    const own = (t: TS.Type | undefined): boolean => !!t?.isUnion() && t.types.some((x) => (x.flags & ts.TypeFlags.BooleanLiteral) !== 0);
    const of = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(e) ? e.name : e);
    return own(checker.getTypeAtLocation(e)) || (!!of && own(checker.getTypeOfSymbol(of)));
  };
  const isWord = (e: TS.Expression): boolean => ts.isParenthesizedExpression(e) ? isWord(e.expression) : e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
  const kindOf = (e: TS.Expression): "condition" | "action" | null => {
    const t = checker.getTypeAtLocation(e);
    // (createUnit()'s is a unit too, or null: a function a program calls asks whether it was made.)
    return isConditionType(ts, checker, t) && !checker.isArrayLikeType(t) ? (isPlain(e) ? null : "condition") : isLibraryType(t, "OneAction") && !(isLibraryType(t, "Unit") && inFunction(e)) ? "action" : null;
  };
  const inFunction = (e: TS.Node): boolean => { for (let p = e.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return true; return false; };
  /** Whether a name is of a condition that may be left out (`when?: Condition`), or, in `filter((c) => !!c)`, of an item that may be none. */
  const mayBeNone = (e: TS.Expression): boolean => {
    const t = checker.getTypeAtLocation(e), literal = (x: TS.Type) => (x.flags & ts.TypeFlags.BooleanLiteral ? checker.typeToString(x) : "");
    return (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) && t.isUnion() && !t.types.some((x) => literal(x) === "true" || (literal(x) === "false" && !filtered(e)))
      && t.types.some((x) => (x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0 || literal(x) === "false");
  };
  /** Whether something is what the function given to a filter() goes by. */
  const filtered = (e: TS.Node): boolean => {
    let fn = e.parent;
    while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
    return !!fn && ts.isCallExpression(fn.parent) && ts.isPropertyAccessExpression(fn.parent.expression) && fn.parent.expression.name.text === "filter";
  };
  const names = (n: TS.Node | undefined, what: string): boolean => !!n && ((ts.isExpression(n) && n.getText(sf) === what) || !!ts.forEachChild(n, (c) => names(c, what) || undefined));
  const short = (e: TS.Expression) => {
    const text = e.getText(sf).replace(/\s+/g, " ");
    const paren = text.indexOf("(");
    return paren > 0 ? `${text.slice(0, paren)}(…)` : text.length > 32 ? `${text.slice(0, 31)}…` : text;
  };
  /** `then`: what is done, or given, where it is so. */
  const test = (e: TS.Expression | undefined, kind = e && kindOf(e), then?: TS.Node) => {
    if (!e) return;
    if (kind === "condition") {
      // (`!when`: none, or one that does not hold? JavaScript has the first, a program the second.)
      if (ts.isPrefixUnaryExpression(e.parent) && !filtered(e) && inFunction(e) && mayBeNone(e)) {
        const none = checker.getTypeAtLocation(e).isUnion() && (checker.getTypeAtLocation(e) as TS.UnionType).types.some((x) => x.flags & ts.TypeFlags.Undefined) ? "undefined" : "null", what = short(e);
        error(e.parent, `!${what} says two things of a condition that may be left out: that there is none, or that it does not hold. For none, write ${what} === ${none}; for one that holds or is left out, ${what} === ${none} || ${what}.`);
        return;
      }
      // (A function only programs call is the game's: `if (bring(p, …))` is asked there.)
      const fn = namedAround(ts, e);
      if (fn && !ranWhenBuilt(fn)) return;
      // (`(when?: Condition) => when ? [when] : []`, `conds.filter((c) => !!c)`: whether there is one, which is then used.)
      if (mayBeNone(e) && (filtered(e) || names(then, e.getText(sf)))) return;
    }
    if (kind === "condition") error(e, `${short(e)} is a condition — a value the game tests, not a boolean. Put it in a trigger's conditions list (several conditions there must all hold), or test it in an if inside program().`);
    else if (kind === "action") error(e, `${short(e)} is an action, not a boolean: nothing happens until a trigger runs it. Put it in a trigger's actions list, or write it as a statement inside program().`);
  };
  const visit = (node: TS.Node) => {
    if (programs.has(node)) return;
    if (ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) test(node.expression, undefined, ts.isIfStatement(node) ? node.thenStatement : undefined);
    else if (ts.isForStatement(node)) test(node.condition);
    else if (ts.isConditionalExpression(node)) test(node.condition, undefined, node.whenTrue);
    else if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) test(node.operand);
    else if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      test(node.left, undefined, node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? node.right : node.left);
      // (`[HARD && bring(…)]`: the condition itself when HARD is, which a list of conditions takes. What tests the whole is told where it does.)
      if (ts.isExpressionStatement(node.parent)) test(node.right);
    } else if (ts.isBinaryExpression(node) && [node.left, node.right].some((x) => (checker.getTypeAtLocation(x).flags & ts.TypeFlags.BooleanLike) !== 0) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(node.operatorToken.kind)) {
      // (`switchIs(…) === true`.)
      for (const [x, to] of [[node.left, node.right], [node.right, node.left]]) if (kindOf(x) === "condition" && !(isWord(to) && orWord(x))) test(x);
    }
    else if ((ts.isCallExpression(node) || ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) && isConditionAsBoolean(ts, checker, node)) test(node, "condition");
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
