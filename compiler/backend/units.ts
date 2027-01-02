/**
 * Units on a map of our own (TrigScript 4, step 10 of the way off eudplib). A unit of the game is a record of the game's
 * unit table — 1 700 places of 336 bytes — and `unitValues` rewrites a program's IR before the emitter sees it, so that
 * every unit is two numbers of the program's: the EPD of its record (0: none), which a condition's player field and a
 * Set Deaths' destination take as they are, and the uniqueness byte its place had when the unit was taken. The game
 * gives a dead unit's place to the next unit made, so a unit kept in a variable is checked before each use — the place
 * has a sprite, its order is not Die, its uniqueness byte is the one kept — in one trigger of four conditions; a field is
 * then read through the current player pointed at it, a bit at a time from the highest group of eight it reaches, or
 * written with a masked Set Deaths. The Python side's `UnitRef` and `when_alive`, with the pointer left out: it is the
 * EPD times four plus the deaths table.
 *
 * A loop over units and a pick walk the table in the order the game hands its places out — place 0, then 1 699 down —
 * the units oldest first (the Python side's `scan`), down to the lowest place the game has ever handed out (`scan`
 * says why that is enough). The walk is a loop of the program's, two places a turn where it can be, its filter one
 * trigger whose conditions read the place a variable is at.
 *
 * What it does not take — a unit an event gives (step 11), a pick near the mouse and the selection read (step 12) —
 * it leaves as it was, for the emitter to refuse in a script's words.
 */
import { ATTACK_AMOUNT, ATTACK_BY, isNumExpr, isTextExpr, mapAsk, type UnitAsk, MORPH_ORDERS, NO_UNIT_TYPE } from "../ir";
import type { ArrayDecl, At, BoolExpr, Call, CompareOp, EventSource, FuncDecl, NumExpr, Program, Stmt, TextExpr, UnitExpr, UnitFilter, UnitFlag, UnitNumField, VarDecl } from "../ir";
import { ActionType, type ActionRecord, type ConditionRecord } from "../../vendor/triggers";
import { ANIMATED_CASTS, CAST_ANIMATION, CASTS, GATHER_ORDERS, GATHER_WORKERS, HELD_ORDERS, MINE_EDGE, RECALL_ORDER, STOP_ORDER, TECH_ENERGY, type CastSpell } from "../orders";
import { UNIT_DIMENSIONS } from "../tables";
import { TURRET } from "../weapons";
import { STATEMENT_KINDS } from "./emit";
import { MOUSE_CELLS, SELECT_AGAIN } from "./input";

/** The deaths table: what a condition's or an action's player field 0 is, an EPD a dword after it. */
const DEATHS = 0x58a364;
const epd = (address: number): number => (address - DEATHS) / 4;
/** The game's unit table: where its first place is (as an EPD), how far apart the places are (in dwords), how many. */
const UNIT_TABLE = epd(0x59cca8), STRIDE = 336 / 4, PLACES = 1700;
/** The first place of the unit table that is free: a pointer, 0 when there is none. */
const FIRST_FREE_UNIT = epd(0x628438);
/** Where the current player is kept. */
const CURRENT = epd(0x6509b0);
/** The game's locations: 20 bytes each, from 1. */
const MRGN = epd(0x58dc60);
/** units.dat: hit points (a dword a type, 256 to a point), shields (a word a type) and whether the type has any (a byte a type), the group flags (a byte a type). */
const MAX_HP = epd(0x662350), MAX_SHIELDS = epd(0x660e00), SHIELDED = epd(0x6647b0), GROUPS = epd(0x6637a0), DIMENSIONS = epd(UNIT_DIMENSIONS);
/**
 * A filter's type that is one type, asked of a unit's type word (16 bits): the game's 0–227, and a data set's past the
 * classes (a mod's units from 233 on). 228 is the game's None and 229–232 the trigger's classes.
 */
const exactType = (type: number) => type < 228 || type > 232;

/**
 * The group bits Men, Buildings and Factories go by (a trigger's unit classes 230, 231, 232). They are read from
 * units.dat's group flags where 1.16.1 keeps them (`GROUPS`), a table of the game's 228 types: a unit of a type past it
 * (a mod's) is looked up past the table's end, so a class says nothing sure of it.
 */
const GROUP_BITS: Record<number, number> = { 230: 0x08, 231: 0x10, 232: 0x20 };
/**
 * The totals of units lost and of units killed, a dword a player, that the game answers Deaths and Kill of a class from: by the
 * group bit, men, buildings and factories. Any Unit is the first two together.
 */
const TOTALS = [[0x08, epd(0x581e74), epd(0x581ea4)], [0x10, epd(0x581fc4), epd(0x581ff4)], [0x20, epd(0x5820e4), epd(0x582114)]] as const;
/**
 * The counts of units a player has, which the game keeps itself and answers Command from: of a type, twelve players a type, and
 * of a class (by the group bit), each of all there are and of the finished ones; and the supply used and provided, Zerg's,
 * Terran's and Protoss's 36 dwords apart. What a type uses and provides is in units.dat, a byte a type.
 */
const COUNTED = epd(0x582324), FINISHED = epd(0x584de4), CLASS_COUNTS = { men: epd(0x581de4), buildings: epd(0x581f34), factories: epd(0x582084) }, FINISHED_CLASS = 12;
const SUPPLY_USED = epd(0x582174), SUPPLY_PROVIDED = epd(0x582144), TERRAN = 36, PROTOSS = 72;
const TYPE_FLAGS = epd(0x664080), TYPE_USES = epd(0x663ce8), TYPE_PROVIDES = epd(0x6646c8);
/** What hatches in an egg, a cocoon or a lurker egg, whose supply is that of what comes out of it; and the morphs of a building, which is as finished as it was while it morphs. */
const EGGS = [0x24, 0x3b, 0x61], BUILDING_MORPHS = [0x84, 0x85, 0x89, 0x90, 0x92];
/** The most statements a loop's body over units may have to be written twice, for two places a turn. */
const UNROLL_MOST = 16;
/** Whether a `continue` at the top of statements (not inside a loop of their own; a switch's is the loop's) reaches the loop around them. */
function continues(list: Stmt[]): boolean {
  return list.some((t) => t.kind === "continue" || (t.kind === "if" && (continues(t.then) || continues(t.else ?? []))) || (t.kind === "block" && continues(t.body)) || (t.kind === "switch" && t.cases.some((c) => continues(c.body))));
}
/** How many statements a list has, those inside them counted. */
function size(x: unknown): number {
  if (Array.isArray(x)) return x.reduce((n: number, y) => n + size(y), 0);
  if (!x || typeof x !== "object") return 0;
  const o = x as { kind?: string };
  const own = typeof o.kind === "string" && STATEMENT_KINDS.has(o.kind) ? 1 : 0;
  return own + Object.values(o).reduce((n: number, v) => n + (v && typeof v === "object" ? size(v) : 0), 0);
}
/** The location an order goes through, made a box around the unit for its one action and put back after. */
const SCRATCH_LOCATION = 255;

/** A unit's record, by the dword: where each thing is (`dword`), its bits (`mask`) and how far up they are (`shift`). */
interface Bits { dword: number; mask: number; shift: number }
const word = (byte: number, bytes: 1 | 2 | 4): Bits => {
  const dword = byte >> 2, shift = 8 * (byte & 3);
  return { dword, mask: bytes === 4 ? 0xffffffff : ((2 ** (8 * bytes) - 1) * 2 ** shift) >>> 0, shift };
};
const SPRITE = 0x0c >> 2, POSITION = 0x28 >> 2, UID = word(0xa5, 1);
/** The owner and the order share a dword: the owner its low byte, the order the next. */
const OWNER = word(0x4c, 1), ORDER = word(0x4d, 1), TYPE = word(0x64, 2);
/** The most the EPD of a unit's record comes to. */
const UNIT_MOST = UNIT_TABLE + STRIDE * PLACES;
/** What a building has in its queue, five types, and which of them is under way. */
const QUEUED_TYPES = 0x98 >> 2, QUEUE_AT = word(0xa4, 1);
/** The order's state, beside the order in its dword: what `gather()` and `cast()` put back to the start. */
const ORDER_STATE = word(0x4e, 1);
const X = word(0x28, 2), Y = word(0x2a, 2);
const FIELDS: Partial<Record<UnitNumField, Bits>> = {
  owner: OWNER, type: TYPE, x: X, y: Y, kills: word(0x8f, 1), orderId: ORDER, cooldown: word(0x55, 1), resources: word(0xd0, 2),
  stim: word(0x115, 1), ensnare: word(0x116, 1), lockdown: word(0x117, 1), irradiate: word(0x118, 1), stasis: word(0x119, 1), plague: word(0x11a, 1), maelstrom: word(0x124, 1),
  buildTime: word(0xac, 2), rank: word(0x8e, 1), matrix: word(0x114, 1), speed: word(0x38, 4),
  orderTargetX: word(0x58, 2), orderTargetY: word(0x5a, 2),
  acidSpores: word(0x126, 1), orderState: ORDER_STATE, queuedOrders: word(0x84, 1),
  morphingInto: word(0x98, 2),
};
const HP = 0x08 >> 2, SHIELDS = 0x60 >> 2, ENERGY = word(0xa2, 2), STATUS = 0xdc >> 2, USER_ACTION = word(0x93, 1);
/**
 * "Under attack": the attack-notify timer (+0x87), which the game starts when it raises its "under attack" alert for the
 * unit — a hit out of the player's view — and runs for about a second. A unit hit on screen in a game played alone does
 * not show it (Remastered, Magenta probe 6, 2026-10-25). The last-event bytes BWAPI reads instead (+0x8A timer, +0x8B
 * 174 = was hit) are in a dword Remastered's EUD emulator ends the game on (data/allowlist.json, +0x88), so this is the
 * one "recently hit" signal a map may read.
 */
const ATTACKED = word(0x87, 1);
/** Optical Flare: a bit for each player whose Medic flared the unit, all cleared by Restoration. */
const FLARED = word(0x123, 1);
/** The status bits a flag is (cloaked: both of two). */
const FLAG_BITS: Partial<Record<UnitFlag, number>> = { invincible: 0x04000000, hallucinated: 0x40000000, burrowed: 0x10, cloaked: 0x300, speedUpgrade: 0x10000000, inTransport: 0x40 };
/**
 * Burrowed, or loaded in a transport or a Bunker: a unit the player has no command for. `gather()`, `cast()` and
 * `stop()` write an order into the unit past everything a command checks, so they leave such a unit as it is.
 */
const TAKES_NO_ORDER = 0x10 | 0x40;
/**
 * The unit an order is aimed at and the unit the movement is aimed at (pointers, 0 for none), and the defensive
 * matrix's hit points (a word, 256 a point) beside its timer.
 */
const ORDER_TARGET = 0x5c >> 2, MOVE_TARGET = 0x14 >> 2, MATRIX_HP = word(0x112, 2), MATRIX_POINTS = 250 * 256;
/**
 * What `cast()` goes by besides (docs/v4-plan.md, "Every spell from a script"): where an order is aimed in the map; where
 * the unit is walking, now and next (+0x10, +0x18), and how (+0x20: 1 sets out, 4 comes to a stop, 8 an attack or a cast
 * under way); the byte the animation answers in (+0x4F, 2: it has fired), beside the order's state; the mines a Vulture
 * has; and the status of an order nothing may interrupt.
 */
const ORDER_PLACE = 0x58 >> 2, WALKS_TO = [0x10 >> 2, 0x18 >> 2], MOVING = 0x20 >> 2, SETS_OUT = 1, COMES_TO_A_STOP = 4, ACTING = 8, FIRED = 0x02000000, MINES = word(0xc0, 1), KEPT_ORDER = 0x1000;
/** What a caster held fast is held by, a timer each: Lockdown, a Stasis Field, a Maelstrom. */
const HELD_BY = [FIELDS.lockdown!, FIELDS.stasis!, FIELDS.maelstrom!];
/** The energy each technology takes, a word each (techdata.dat's column, which `stats(tech).energy` writes). */
const CAST_COSTS = epd(TECH_ENERGY);
/** The map's width and height in tiles, a word each, 256 at the most. */
const MAP_TILES = epd(0x57f1d4);
/** Nearer than this either way the game walks a caster to a target its player does not see (it goes by 448 pixels, as the crow flies). */
const WALKS_BY_ITSELF = 300;
/** Numbers as runs of consecutive ones: [1, 2, 3, 7] is 1 to 3 and 7. */
const runs = (ns: readonly number[]): [number, number][] => [...ns].sort((a, b) => a - b).reduce<[number, number][]>((out, n) => { const last = out[out.length - 1]; if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); return out; }, []);
/** The most a field written holds, as the simulator stops it: points for hit points and shields, a byte, a word. */
const TOPS: Partial<Record<UnitNumField, number>> = { hp: 0xffffff, shields: 0xffffff, energy: 255, kills: 255, cooldown: 255, resources: 0xffff, stim: 255, ensnare: 255, plague: 255, lockdown: 255, maelstrom: 255, irradiate: 255, stasis: 255, buildTime: 0xffff, rank: 255, matrix: 255 };
/** The Order action's orders. */
const ORDERS = { move: 0, patrol: 1, attack: 2 } as const;
const SET_DEATHS = 45, ORDER_ACTION = 46, SET_TO = 7, MASKED = 0x4353;
/** A record's player field that names the current player: a condition's Deaths of it reads the dword the pointer is the EPD of. */
const CURRENT_PLAYER = 13;
/** The program's own player, read as it starts, when it is not one known when built: what the pointer goes back to. */
const ME_ID = "@u.me";
/**
 * The lowest place of the unit table the game has handed out so far, as an EPD (0: none walked yet) — a cell for the
 * whole map, as the heap's are, read and moved down by every walk (`scan`).
 */
export const UNIT_END = "@unit.end";

/**
 * The frame's events pass (TrigScript 4, step 11, part 3), the map's one, before the programs' turns: a watch of every
 * unit place (`emit.ts`'s `watch`), whose handler lists this frame's units, each an EPD — what came on, what died, what
 * took up an order or turned into another type (with what it was) — and how many of each.
 */
const MADE = "@ev.made", GONE = "@ev.gone", TURNED = "@ev.turned", TURNED_WAS = "@ev.turnedWas", CHANGED = "@ev.changed", CHANGED_WAS = "@ev.changedWas";
const MADE_N = "@ev.madeN", GONE_N = "@ev.goneN", TURNED_N = "@ev.turnedN", CHANGED_N = "@ev.changedN";
/**
 * What the watch hands its handler: the record's EPD; the EPD of the first number the watch's trigger keeps of the place (the
 * next ones five dwords on), and that of place 0's (`emit.ts`'s `walk`). And the distance from place 0 of the place the game
 * hands out next.
 */
const EV_RECORD = "@ev.e", EV_KEPT = "@ev.wk", EV_KEPT_FIRST = "@ev.w0", EV_BOUNDARY = "@ev.be";
/**
 * For the watch's gate (`emit.ts`): whether the handler found a unit come on or gone this frame, and a bit for each
 * player (0 to 11) that had one — whose counts the gate reads again.
 */
const EV_TOUCHED = "@ev.touch", EV_OWNERS = "@ev.own";
/** on.attacked()'s: the units hit, what each lost with who hit it (`ATTACK_AMOUNT`, `ATTACK_BY`), and how many. */
const HIT = "@ev.hit", HIT_WAS = "@ev.hitWas", HIT_N = "@ev.hitN";
/** Whether a program killed or removed units with an action since the pass before: what reaches those as they die is no hit. */
const EV_SLEW = "@ev.slew";
/**
 * The conditions of the watch of a map with on.attacked(), in order, each one's number five dwords past the one before's.
 * The shields last, for a unit whose type has none to have one condition fewer.
 */
const ATTACKED_FIELDS = ["uid", "order", "type", "hp", "mark", "shields"] as const;
const keptAt = (name: (typeof ATTACKED_FIELDS)[number]) => 5 * ATTACKED_FIELDS.indexOf(name);
/** A condition's byte the game reads nothing of (its resource, for a Deaths), two dwords on from its number: what a masked number leaves out is kept there. */
const SPARE = 2;
/** A condition's kind, the top byte of the dword after its number: a Deaths, or 0, where the conditions end. */
const KIND = 1, KIND_BITS = 0xff000000, IS_DEATHS = 0x0f000000;
const AT0 = { file: "", line: 0, column: 0 };
/** The pass's variables, one each for the map, which no program declares; and its lists, the map's (a program's events read them). */
export const EVENT_GLOBALS: readonly VarDecl[] = [MADE_N, GONE_N, TURNED_N, CHANGED_N, EV_RECORD, EV_BOUNDARY, EV_TOUCHED, EV_OWNERS, HIT_N, EV_KEPT, EV_KEPT_FIRST, EV_SLEW].map((id) => ({ id, name: "(events)", kind: "number", shared: true, routed: true, global: true, at: AT0 }));
export const isEventGlobal = (id: string): boolean => id.startsWith("@ev.");
/** The last player whose attack reached a unit: 8 when none has. */
const LAST_ATTACKER = word(0x90, 1), NOBODY = 8;
/**
 * A unit that died in a fight has no hit points, or less than a point: a Medic that was healing it gives it the frame's
 * 200 256ths all the same (in the lifted game 2 to 17 of 30 deaths beside Medics), and a Zerg unit regenerates 4 more.
 * One a program kills keeps its own and is made to have no last attacker (`die`).
 */
const LESS_THAN_A_POINT = 256;
/**
 * The types that are a hull's guns: a Goliath's, a Siege Tank's in either mode, and the heroes'; and the hulls. The game's table has the
 * guns as a unit of their own, and each of the two records points at the other (+0x70), where every other unit has 0. A script
 * has the hull for the unit: its loops, picks and events leave the guns out unless they name the guns' type, and what is written to the
 * hull reaches the guns where it is they who go by it (`withGuns`).
 */
const GUNS = Object.values(TURRET), HULLS = Object.keys(TURRET).map(Number), SUBUNIT = 0x70 >> 2;
/** The fields the guns go by too: what stops a unit, and what its rate of fire comes from. Their cooldown is the unit's, the hull's being always 0. */
const GUNS_TOO: ReadonlySet<UnitNumField> = new Set(["cooldown", "stim", "ensnare", "lockdown", "stasis", "maelstrom"]);
/** Whether a filter that asks for this type may let guns through: they are among Men, and in any type. */
const mayBeGuns = (type: number | undefined) => type === undefined || GROUP_BITS[type] === 0x08;
/**
 * What a burning building loses in a frame, in 256ths; an attack takes 128 at the least. The game gives the kill of one
 * that burns down to the last attacker its record names.
 */
const BURNT_A_FRAME = 20, FIRST_BUILDING = 106;
/** The most units of each kind a pass hands on in a frame, as the Python side's. */
const EVENT_CAP = 512;
/** on.killed()'s: the game's counts of kills as the pass last found them, a block of dwords in the order the game has its own (`KILL_COUNTS`). */
const KILLS_SEEN = "@ev.kills";
const KILLS_AT = 0x5878a4;
/** A type and a player of the kills: how far beside the table a sum starts that counts either from 1. */
const ONE_ON = 52;
/** Below this an address's constant says nothing of which table it is in: a field's place from a pointer the program read. */
const LOWEST_TABLE = 0x400000;
/** What a Deaths of unit 0 names the dword by whose address is four times this. */
const epdOf = (quarter: number): number => ((quarter & 0x3fffffff) - DEATHS / 4) >>> 0;
/** An address's constant, multiplied out (`TABLE + 4 * (i + 3) - 12` is TABLE), and whether something worked out in the game is taken away from it: it then reaches down. */
function baseOf(e: NumExpr, by = 1): { from: number; down: boolean } {
  if (e.kind === "const") return { from: (e.value | 0) * by, down: false };
  if (e.kind === "cast") return baseOf(e.expr, by);
  if (e.kind === "binary" && (e.op === "+" || e.op === "-")) {
    const a = baseOf(e.left, by), b = baseOf(e.right, e.op === "+" ? by : -by);
    return { from: a.from + b.from, down: a.down || b.down };
  }
  if (e.kind === "binary" && e.op === "*" && e.right.kind === "const") return baseOf(e.left, by * (e.right.value | 0));
  if (e.kind === "binary" && e.op === "*" && e.left.kind === "const") return baseOf(e.right, by * (e.left.value | 0));
  if (e.kind === "binary" && e.op === "<<" && e.right.kind === "const") return baseOf(e.left, by * 2 ** (e.right.value & 31));
  return { from: 0, down: by < 0 };
}
/** Whether a sum names a place of the kills table as it is written, whatever is taken away after: `0x5878a4 + 48 * (type - 10)`. */
function namesKills(e: NumExpr): boolean {
  if (e.kind === "const") return e.value >= KILLS_AT && e.value < KILLS_AT + 48 * COUNTED_TYPES;
  if (e.kind === "cast") return namesKills(e.expr);
  return e.kind === "binary" && (e.op === "+" || e.op === "-") && (namesKills(e.left) || (e.op === "+" && namesKills(e.right)));
}
/**
 * An address as four times a value and a byte of it (0 to 3), when that byte is known when the map is built: a constant,
 * a multiple of four, and sums of those (`TABLE + 4 * i + 2`, `p + 8` of no pointer `p`, whose own low bits nobody knows).
 * A dword's place as the game's Deaths counts it is a sum modulo 2^30, so what wraps on the way comes out right.
 */
function quartered(e: NumExpr): { e: NumExpr; low: number } | null {
  // (Of a constant its sign is kept, `p + -4`: the game's own sum is then of a place it has, not one that far round.)
  const four = (left: NumExpr, n: number): { e: NumExpr; low: number } => ({ e: n === 1 ? left : ({ ...(e as object), kind: "binary", op: "*", left, right: { kind: "const", value: n }, range: undefined } as unknown as NumExpr), low: 0 });
  if (e.kind === "const") { const v = e.value | 0; return { e: { kind: "const", value: (v >> 2) >>> 0 }, low: v & 3 }; }
  if (e.kind === "cast") return quartered(e.expr);
  if (e.kind !== "binary") return null;
  if (e.op === "*") {
    const [x, by] = e.right.kind === "const" ? [e.left, e.right.value] : e.left.kind === "const" ? [e.right, e.left.value] : [e.left, 1];
    return by > 0 && by % 4 === 0 ? four(x, by / 4) : null;
  }
  if (e.op === "<<") return e.right.kind === "const" && e.right.value >= 2 && e.right.value < 31 ? four(e.left, 2 ** (e.right.value - 2)) : null;
  if (e.op !== "+" && e.op !== "-") return null;
  const a = quartered(e.left), b = quartered(e.right);
  if (!a || !b) return null;
  const low = e.op === "+" ? a.low + b.low : a.low - b.low, over = Math.floor(low / 4);
  const plus = (x: NumExpr, n: number): NumExpr => (n === 0 ? x : x.kind === "const" ? { kind: "const", value: (x.value + n) >>> 0 } : ({ kind: "binary", op: "+", left: x, right: { kind: "const", value: n >>> 0 }, at: e.at, label: e.label } as NumExpr));
  const sum: NumExpr = a.e.kind === "const" && b.e.kind === "const" ? { kind: "const", value: (e.op === "+" ? a.e.value + b.e.value : a.e.value - b.e.value) >>> 0 } : ({ kind: "binary", op: e.op, left: a.e, right: b.e, at: e.at, label: e.label } as NumExpr);
  return { e: plus(sum, over), low: low - 4 * over };
}
/** The game's counts of kills, a dword a player, twelve a type. It counts none of players 9 to 12, a hallucination, or a player's own unit. */
const KILL_COUNTS = epd(0x5878a4), COUNTED_TYPES = 228;
/**
 * The types whose counts of kills the map writes itself, with a setMemory() of a program's or a trigger's (kills pooled on one player, paid
 * out, set back to 0): those counts say nothing of who killed a unit, and on.killed() goes by its last attacker alone. All of them
 * where a trigger moves the current player's pointer, and what it writes through it is anybody's guess.
 */
export function killCountsWritten(...parts: unknown[]): Set<number> {
  const out = new Set<number>();
  const look = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(look); return; }
    if (!x || typeof x !== "object") return;
    const a = x as Partial<ActionRecord>;
    if (a.type === SET_DEATHS && a.player !== undefined && a.modifier !== undefined) {
      const to = (a.player + 12 * (a.unitId ?? 0)) >>> 0, cell = (to - KILL_COUNTS) >>> 0;
      if (cell < 12 * COUNTED_TYPES) out.add(Math.floor(cell / 12));
      else if (to === CURRENT) for (let t = 0; t < COUNTED_TYPES; t++) out.add(t);
    }
    // (`memory.u32[…] = …`: the counts its address is among, all of them where that is worked out in the game and may come to any.)
    const w = x as { kind?: string; address?: NumExpr };
    if (w.kind === "memoryWrite") {
      const p = quartered(w.address!), at = p && p.e.kind === "const" ? epdOf(p.e.value) : undefined;
      const cell = at === undefined ? undefined : (at - KILL_COUNTS) >>> 0, { from, down } = baseOf(w.address!);
      if (cell !== undefined ? cell < 12 * COUNTED_TYPES : from < LOWEST_TABLE || namesKills(w.address!) || (from >= KILLS_AT - ONE_ON && from < KILLS_AT + 48 * COUNTED_TYPES + (down ? ONE_ON : 0))) {
        if (cell !== undefined) out.add(Math.floor(cell / 12)); else for (let t = 0; t < COUNTED_TYPES; t++) out.add(t);
      }
    }
    for (const v of Object.values(x)) if (v && typeof v === "object") look(v);
  };
  look(parts);
  return out;
}
/** The sources a piece of the IR loops over the events pass's units of. */
export function eventSources(x: unknown, out = new Set<EventSource>()): Set<EventSource> {
  if (Array.isArray(x)) { x.forEach((y) => eventSources(y, out)); return out; }
  if (!x || typeof x !== "object") return out;
  const o = x as { kind?: string; source?: EventSource };
  if (o.kind === "unitLoop" && o.source) out.add(o.source);
  for (const v of Object.values(o)) if (v && typeof v === "object") eventSources(v, out);
  return out;
}
/**
 * The units `select()` put in this computer's selection, one pair of cells for each it can take: the EPD of its record (0
 * for none) and its uniqueness byte. The same in every program, and different on every computer.
 */
const CHOSEN = Array.from({ length: 12 }, (_, i) => ({ e: `@unit.sel.e${i}`, k: `@unit.sel.k${i}` }));
/** The most units a `select()` of these programs takes, 0 where there is none. */
export function selectMost(x: unknown): number {
  if (!x || typeof x !== "object") return 0;
  const o = x as { kind?: string; units?: unknown };
  let most = o.kind === "select" && Array.isArray(o.units) ? Math.min(o.units.length, 12) : 0;
  for (const v of Object.values(o)) if (v && typeof v === "object") most = Math.max(most, selectMost(v));
  return most;
}
export const UNIT_GLOBALS: readonly VarDecl[] = [{ id: UNIT_END, name: "(units)", kind: "number", shared: true, routed: true, global: true, at: { file: "", line: 0, column: 0 } }, ...CHOSEN.flatMap(({ e, k }) => [[e, UNIT_MOST], [k, 255]] as const).map(([id, top]): VarDecl => ({ id, name: "(selected)", kind: "number", shared: true, routed: true, global: true, top, at: { file: "", line: 0, column: 0 } }))];
/**
 * Each player's list of units: its first unit (a pointer a player, 0 for none), and a unit's place in its owner's list —
 * the unit before it and the one after it (pointers). A pointer read with its two low bits left out is its EPD plus the
 * deaths table's (`DEATHS / 4`); a unit's is at least the unit table's.
 */
const FIRST_UNIT = epd(0x6283f8), PREV_UNIT = 0x68 >> 2, NEXT_UNIT = 0x6c >> 2, POINTER = 0xfffffffc, IN_TABLE = 0x59cca8 / 4;
/**
 * `select()` (the Python side's): this computer's player (0x512684); its selection, twelve unit pointers (0x6284B8); the
 * flag Remastered's panel refresh tests (0x59723C); the panel's own copy of the selection, which that refresh makes
 * (0x597208); the game's queue of commands to send (0x654880), how much of it is
 * used (0x654AA0) and how much it holds (0x57F0D8).
 */
const LOCAL = epd(0x512684), SELECTION = epd(0x6284b8), PANEL = epd(0x59723c), SHOWN = epd(0x597208), QUEUE = epd(0x654880), QUEUED = epd(0x654aa0), QUEUE_MOST = epd(0x57f0d8);
const SELECT_COMMAND = 0x09, SELECTION_MOST = 12;
/** A sprite's flags, three dwords into it, and the one the game sets on a unit the player selects (bit 3 of the byte at 0x0E). */
const SPRITE_FLAGS = 0x0c >> 2, SELECTED_MARK = 0x80000;
/** Kill Unit of Player 12's units of type 228, which no unit is: after it the game counts again (`emit.ts`'s `FORGET_COUNTS`). */
const FORGET_COUNTS: ActionRecord = { location: 0, text: 0, wav: 0, time: 0, player: 11, target: 0, unitId: 228, type: 22, modifier: 0, flags: 0x10, padding: 0, mask: 0 };

/**
 * A unit as the rewriting holds it: the EPD of its record (a variable, or the constant 0 for none) and its uniqueness
 * byte as kept (null: the unit is there by construction — a loop's turn, a pick in the statement that made it — and
 * nothing need be checked but `none` and `killed`). `none`: the EPD may be 0. `killed`: something since it was found may
 * have killed it (its order checked). `type`: the one type its loop goes through.
 */
interface Unit { e: NumExpr; k: NumExpr | null; none: boolean; killed: boolean; type?: number }
const NONE: Unit = { e: { kind: "const", value: 0 }, k: null, none: true, killed: false };

/** A unit construct this pass leaves as it was: the statement that holds it is kept whole, for the emitter to refuse. */
class Leave extends Error {}

const k = (value: number): NumExpr => ({ kind: "const", value });
const V = (id: string): NumExpr => ({ kind: "var", id });
const isNone = (u: Unit) => u.e.kind === "const" && u.e.value === 0;

/** Whether a program has anything of units in it this pass rewrites. */
function hasUnits(x: unknown): boolean {
  if (Array.isArray(x)) return x.some(hasUnits);
  if (!x || typeof x !== "object") return false;
  const o = x as { kind?: string; decl?: { kind?: string } };
  if (typeof o.kind === "string" && (o.kind.startsWith("unit") || o.kind === "assignUnit" || o.kind === "select" || o.kind === "selected")) return true;
  if (o.kind === "action" && ((o as { made?: string }).made !== undefined || (o as { reread?: boolean }).reread)) return true;
  // (The game's memory at an address: read and written through the current player as a unit's record is, so it is this pass's too.)
  if (o.kind === "memoryRead" || o.kind === "memoryWrite") return true;
  // (A pick: a unit's, not a printed text's, whose `by` is a value.)
  if (o.kind === "pick" && typeof (o as { by?: unknown }).by === "string") return true;
  if (o.decl && o.decl.kind === "unit") return true;
  return Object.values(o).some((v) => v && typeof v === "object" && hasUnits(v));
}

/** The actions after which on.attacked()'s watch has something to be told: units given other hit points or shields, units killed or removed. */
const KILLS: ReadonlySet<number> = new Set([ActionType.KillUnit, ActionType.KillUnitAt, ActionType.RemoveUnit, ActionType.RemoveUnitAt]);
const TOLD: ReadonlySet<number> = new Set([ActionType.ModifyHitPoints, ActionType.ModifyShields, ...KILLS]);
/** The program with its own actions of those kinds marked. */
function rereading<T>(x: T): T {
  if (Array.isArray(x)) return x.map(rereading) as T;
  if (!x || typeof x !== "object") return x;
  const o = x as { kind?: string; record?: { type: number } };
  const out = Object.fromEntries(Object.entries(o).map(([key, v]) => [key, v && typeof v === "object" ? rereading(v) : v]));
  return (o.kind === "action" && o.record && TOLD.has(o.record.type) ? { ...out, reread: true } : out) as T;
}

/** Whether a statement list may kill or remove a unit of the game: a verb, a write, an action, a call. */
function mayKill(x: unknown): boolean {
  if (Array.isArray(x)) return x.some(mayKill);
  if (!x || typeof x !== "object") return false;
  const o = x as { kind?: string };
  if (o.kind === "unitDo" || o.kind === "unitWrite" || o.kind === "memoryWrite" || o.kind === "action" || o.kind === "call" || o.kind === "select") return true;
  return Object.values(o).some((v) => v && typeof v === "object" && mayKill(v));
}

/** What may change what was read before it: a call. `WORK`: that, or a walk through the units, which is done only where the program gets to it. */
const CALLS: ReadonlySet<string> = new Set(["call", "textCall", "pop"]);
const WORK: ReadonlySet<string> = new Set([...CALLS, "while"]);
/** Whether an expression is a condition. */
const isTest = (e: BoolExpr | NumExpr): boolean => TESTS.has(e.kind) || (e.kind === "ternary" && (isTest(e.whenTrue as BoolExpr) || isTest(e.whenFalse as BoolExpr))) || (e.kind === "const" && typeof (e as { value: unknown }).value === "boolean")
  || (e.kind === "call" && (e as { call?: Call }).call?.result?.kind === "boolean");
const TESTS: ReadonlySet<string> = new Set(["compare", "and", "or", "not", "test", "cond", "random", "running", "unitAlive", "unitSame", "unitFlag", "edge", "textCompare", "textTest"]);

/** Whether a value is a list of statements (every member one). */
function isStmtList(x: unknown): x is Stmt[] {
  // (A block has no label; a call and a pop are statements when they have one. The last two are what the texts' pass writes.)
  return Array.isArray(x) && x.length > 0 && x.every((s) => s && typeof s === "object" && typeof (s as { kind?: unknown }).kind === "string"
    && (STATEMENT_KINDS.has((s as { kind: string }).kind) || (["call", "pop"].includes((s as { kind: string }).kind) && "label" in s) || ["showText", "textBlock"].includes((s as { kind: string }).kind)));
}

/**
 * The program with its units as numbers: `unitValues` (see the file's comment). `owner`: the player the program runs
 * as, when it is one player known when built (the current player of a filter); otherwise read where the game keeps it.
 */
/**
 * `events`: the sources the map's programs' events loop over, and whether this program lays out the map's one events
 * pass (`Program.pass`) — the first program that has any, or the first of all in a map with on.attacked(). `written`: `killCountsWritten`.
 * `chosen`: `selectMost` of the map's programs; `lets`: whether this program lays out what keeps the selection right after a `select()`.
 */
/**
 * `carrier`: the type of the input's carrier units (`input.ts`), which a walk of the table passes over — a hidden
 * unit of Player 12's with a human's owner byte, which no script means.
 */
export function unitValues(program: Program, events?: { sources: Set<EventSource>; pass: boolean; written?: ReadonlySet<number>; chosen?: number; lets?: boolean }, carrier?: number): Program {
  if (events?.sources.has("attacked")) program = rereading(program);
  if (!hasUnits(program) && !events?.pass && !events?.lets) return program;
  let here: At = program.at;
  let made = 0;
  const fresh = (what: string) => `@u.${what}${made++}`;
  const chosen = events?.chosen ?? 0;
  const owner = !program.perPlayer && program.owners.length <= 1 && program.owner >= 0 && program.owner < 8 ? program.owner : undefined;

  // ── the IR's own pieces ──
  const at = () => ({ at: here, label: "" });
  const bin = (op: "+" | "-" | "*" | "&" | "|" | ">>>", a: NumExpr, b: NumExpr): NumExpr => {
    // (Of two constants, the constant: a field takes it as it is.)
    if (a.kind === "const" && b.kind === "const") {
      const [x, y] = [a.value >>> 0, b.value >>> 0];
      return k((op === "+" ? x + y : op === "-" ? x - y : op === "*" ? Number((BigInt(x) * BigInt(y)) & 0xffffffffn) : op === "&" ? x & y : op === "|" ? x | y : x >>> y) >>> 0);
    }
    return { kind: "binary", op, left: a, right: b, ...at() } as NumExpr;
  };
  const cmp = (op: CompareOp, a: NumExpr, b: NumExpr): BoolExpr => ({ kind: "compare", op, left: a, right: b, unsigned: true, ...at() });
  const all = (items: BoolExpr[]): BoolExpr => (items.length === 0 ? { kind: "const", value: true } : items.length === 1 ? items[0] : { kind: "and", items });
  const any = (items: BoolExpr[]): BoolExpr => (items.length === 0 ? { kind: "const", value: false } : items.length === 1 ? items[0] : { kind: "or", items });
  const ranged = (e: NumExpr, lo: number, hi: number): NumExpr => ({ ...e, range: [lo, hi] }) as unknown as NumExpr;
  /** `keep`: "routed" — kept in one cell, read where it is used; "everywhere" — written seldom, read often, never copied. */
  const num = (id: string, top?: number, keep?: "routed" | "everywhere"): VarDecl => ({ id, name: "(unit)", kind: "number", shared: false, at: here, temp: true, ...(top !== undefined ? { top } : {}), ...(keep ? { [keep]: true } : {}) } as VarDecl);
  const dec = (id: string, init: NumExpr, top?: number, keep?: "routed" | "everywhere"): Stmt => ({ kind: "declare", decl: num(id, top, keep), init, ...at() });
  const set = (target: string, value: NumExpr): Stmt => ({ kind: "assign", target, value, ...at() });
  const when = (cond: BoolExpr | boolean, then: Stmt[], otherwise: Stmt[] = []): Stmt[] => {
    if (cond === true || (typeof cond === "object" && cond.kind === "const" && cond.value === true)) return then;
    if (cond === false || (typeof cond === "object" && cond.kind === "const" && cond.value === false)) return otherwise;
    return [{ kind: "if", cond, then, ...(otherwise.length ? { else: otherwise } : {}), ...at() }];
  };
  const brk = (): Stmt => ({ kind: "break", ...at() });
  /** The dword at an EPD, or its bits of the mask, moved down `shift`. */
  const peek = (at_: NumExpr, mask = 0xffffffff, shift = 0): NumExpr => {
    const whole = mask >>> 0 === 0xffffffff;
    const record: ConditionRecord = { location: whole ? 0 : mask >>> 0, player: 0, amount: 0, unitId: 0, comparison: 0, type: 15, resource: 0, flags: 0, mask: whole ? 0 : MASKED };
    const r: NumExpr = { kind: "read", read: { source: "condition", record, epd: at_ }, ...at() } as NumExpr;
    return shift ? bin(">>>", r, k(shift)) : r;
  };
  /** A Set Deaths of the dword at an EPD: the value written, or its bits of the mask. */
  const poke = (at_: NumExpr, value: NumExpr, mask = 0xffffffff): Stmt => {
    const whole = mask >>> 0 === 0xffffffff;
    const record: ActionRecord = { location: whole ? 0 : mask >>> 0, text: 0, wav: 0, time: 0, player: 0, target: value.kind === "const" ? value.value >>> 0 : 0, unitId: 0, type: SET_DEATHS, modifier: SET_TO, flags: 0, padding: 0, mask: whole ? 0 : MASKED };
    const variables = [{ field: "player" as const, bits: 32 as const, name: "at", expr: at_ }, ...(value.kind === "const" ? [] : [{ field: "target" as const, bits: 32 as const, name: "n", expr: value }])];
    return { kind: "action", record, variables, ...at() } as Stmt;
  };
  /** A unit's dword `off` dwords into its record. */
  const of = (u: NumExpr, off: number): NumExpr => (off ? bin("+", u, k(off)) : u);
  const read = (u: NumExpr, b: Bits): NumExpr => peek(of(u, b.dword), b.mask, b.shift);
  /** The same bits where they are, for a condition: a masked Deaths, no shift. */
  const bits = (u: NumExpr, b: Bits): NumExpr => peek(of(u, b.dword), b.mask);
  /**
   * Bits of a dword read through the current player, as eudplib reads: the pointer written once where the game keeps
   * it — one place of the unit, where a read in place would make every condition of the read one — the conditions'
   * player field 13, then the pointer given back to the program's own player (`ME`).
   */
  let usesMe = false;
  const ME: NumExpr = owner !== undefined ? k(owner) : V(ME_ID);
  const through = (at_: NumExpr, inner: (here_: (mask?: number, shift?: number) => NumExpr) => Stmt[]): Stmt[] => {
    if (owner === undefined) usesMe = true;
    return [poke(k(CURRENT), at_), ...inner((mask = 0xffffffff, shift = 0) => peek(k(CURRENT_PLAYER), mask, shift)), poke(k(CURRENT), ME)];
  };
  /** A unit's bits into a variable, read through the current player. */
  const readInto = (target: string, u: NumExpr, b: Bits): Stmt[] => through(of(u, b.dword), (h) => [set(target, h(b.mask, b.shift))]);
  /** The dword the current player's pointer is at moved on. */
  const moved = (by: number): Stmt => ({ kind: "action", record: { location: 0, text: 0, wav: 0, time: 0, player: 0, target: by >>> 0, unitId: 0, type: SET_DEATHS, modifier: 8, flags: 0, padding: 0, mask: 0 }, variables: [{ field: "player", bits: 32, name: "at", expr: k(CURRENT) }], ...at() } as Stmt);
  /** `inner` for a unit that is no hull's guns: the pointer at +0x70, which is 0 for all but a hull and its guns, and then the type. */
  const noGuns = (u: NumExpr, inner: Stmt[]): Stmt[] => {
    const guns = fresh("guns");
    return [dec(guns, k(0), 1), ...through(of(u, SUBUNIT), (h) => when(cmp(">=", h(), k(1)), [moved(TYPE.dword - SUBUNIT), ...GUNS.flatMap((t) => when(cmp("==", h(TYPE.mask), k(t)), [set(guns, k(1))]))])), ...when(cmp("==", V(guns), k(0)), inner)];
  };
  /** Functions of this pass's own, by name: what is much code is laid out once in a program, and called from every place. */
  const routines = new Map<string, FuncDecl>();
  /** A call of one, made at the first: its parameters each with the most it holds, and a variable for what it gives back, if any. */
  const routine = (name: string, given: [NumExpr, number | undefined][], body: (params: NumExpr[]) => Stmt[], into?: string): Stmt[] => {
    const id = `@u.fn.${name}`;
    let f = routines.get(id);
    if (!f) {
      const params = given.map(([, top], i) => num(`${id}.${i}`, top, "routed"));
      routines.set(id, (f = { id, name: id, params, at: here, body: body(params.map((p, i) => { const top = given[i][1]; return top === undefined ? V(p.id) : ranged(V(p.id), 0, top); })), ...(into ? { result: { decl: num(`${id}.r`), kind: "number" } } : {}) }));
    }
    return [{ kind: "call", call: { fn: id, name: id, params: given.map(([init], i) => ({ decl: f.params[i], init, label: "" })), ...(into ? { result: { decl: num(into), kind: "number" } } : {}), body: [], ...at() }, ...at() } as Stmt];
  };

  // ── the game's memory at an address ──
  /** The bits of a dword a cell of `width` bytes is, `low` bytes up in it. */
  const cellMask = (width: 1 | 2 | 4, low: number): number => (width === 4 ? 0xffffffff : ((2 ** (8 * width) - 1) * 2 ** (8 * low)) >>> 0);
  /** A dword by the place a Deaths of unit 0 names it by, which is known: 12 to 26 are groups of players to the game, and the same dwords of another unit's row are not. */
  const fixed = (epd_: number): { player: number; unitId: number } => (epd_ >= 12 && epd_ <= 26 ? { player: epd_ % 12, unitId: Math.floor(epd_ / 12) } : { player: epd_, unitId: 0 });
  const PLACE = k(-(DEATHS / 4) >>> 0);
  /** Of a cell whose address's two low bits are not known: `inner` for each place in its dword it may be at. */
  const byLow = (r: NumExpr, width: 1 | 2, inner: (low: number) => Stmt[]): Stmt[] =>
    width === 2 ? when(cmp(">=", r, k(2)), inner(2), inner(0)) : when(cmp(">=", r, k(2)), when(cmp("==", r, k(3)), inner(3), inner(2)), when(cmp("==", r, k(1)), inner(1), inner(0)));
  /** `memory.u32[address]` and the narrower ones, `address` rewritten already: where it is known, the read in place; else a routine, which reads through the current player. */
  const memoryAt = (address: NumExpr, width: 1 | 2 | 4, pre: Stmt[]): NumExpr => {
    const p = quartered(address), low = p ? p.low & (4 - width) : 0, mask = cellMask(width, low);
    const fits = (e: NumExpr): NumExpr => (width === 4 ? e : ranged(e, 0, 2 ** (8 * width) - 1));
    if (p?.e.kind === "const") {
      const record: ConditionRecord = { location: width === 4 ? 0 : mask, ...fixed(epdOf(p.e.value)), amount: 0, comparison: 0, type: 15, resource: 0, flags: 0, mask: width === 4 ? 0 : MASKED };
      const r: NumExpr = { kind: "read", read: { source: "condition", record }, ...at() } as NumExpr;
      return fits(low ? bin(">>>", r, k(8 * low)) : r);
    }
    const out = fresh("mem"), o = () => fresh("m");
    if (p) pre.push(...routine(`mem.${width}.${low}`, [[bin("+", p.e, PLACE), undefined]], ([e]) => {
      const v = o();
      return [dec(v, k(0)), ...through(e, (h) => [set(v, h(mask, 8 * low))]), { kind: "return", value: V(v), ...at() } as Stmt];
    }, out));
    else pre.push(...routine(`mem.${width}`, [[address, undefined]], ([a]) => {
      const v = o(), q = o(), r = o();
      return [
        dec(v, k(0)), dec(q, bin(">>>", a, k(2)), 0x3fffffff), ...(width === 4 ? [] : [dec(r, bin("&", a, k(3)), 3)]),
        ...through(bin("+", V(q), PLACE), (h) => (width === 4 ? [set(v, h())] : byLow(ranged(V(r), 0, 3), width, (at_) => [set(v, h(cellMask(width, at_), 8 * at_))]))),
        { kind: "return", value: V(v), ...at() } as Stmt,
      ];
    }, out));
    return fits(V(out));
  };
  /** `memory.u32[address] = value`: the bits of the value the cell holds, the rest of its dword left as it is. */
  const memoryWrite = (address: NumExpr, value: NumExpr, width: 1 | 2 | 4, pre: Stmt[]): void => {
    const p = quartered(address), up = (v: NumExpr, low: number) => (low ? bin("*", v, k(2 ** (8 * low))) : v);
    if (p) {
      const low = p.low & (4 - width), mask = cellMask(width, low), v = up(plain(value, pre), low);
      if (p.e.kind === "const") {
        const to = fixed(epdOf(p.e.value)), s = poke(k(to.player), v, mask) as Extract<Stmt, { kind: "action" }>;
        pre.push({ ...s, record: { ...s.record, unitId: to.unitId } });
      } else pre.push(...through(bin("+", p.e, PLACE), () => [poke(k(CURRENT_PLAYER), v, mask)]));
      return;
    }
    pre.push(...routine(`mem.set.${width}`, [[address, undefined], [value, undefined]], ([a, v]) => {
      const q = fresh("m"), r = fresh("m");
      return [
        dec(q, bin(">>>", a, k(2)), 0x3fffffff), ...(width === 4 ? [] : [dec(r, bin("&", a, k(3)), 3)]),
        ...through(bin("+", V(q), PLACE), () => (width === 4 ? [poke(k(CURRENT_PLAYER), v)] : byLow(ranged(V(r), 0, 3), width, (at_) => [poke(k(CURRENT_PLAYER), up(v, at_), cellMask(width, at_))]))),
      ];
    }));
  };
  /** `then` with the EPD of a hull's guns, for a unit that has them. */
  const withGuns = (u: Unit, then: (guns: NumExpr) => Stmt[]): Stmt[] => {
    if (u.type !== undefined && !HULLS.includes(u.type)) return [];
    const g = fresh("guns");
    return when(cmp(">=", peek(of(u.e, SUBUNIT)), k(IN_TABLE * 4)), [
      ...routine("guns", [[u.e, UNIT_MOST]], ([e]) => {
        const p = fresh("gp"), ty = fresh("ty");
        // (The guns point at their hull: only what is of the guns' types is the guns.)
        return [
          dec(p, k(0), 0x3fffffff), dec(ty, k(0), 0xffff), ...through(of(e, SUBUNIT), (h) => [set(p, h(POINTER, 2))]), set(p, bin("-", V(p), k(DEATHS / 4))), ...readInto(ty, ranged(V(p), 0, UNIT_MOST), TYPE),
          ...when(all(GUNS.map((t) => cmp("!=", ranged(V(ty), 0, 0xffff), k(t)))), [set(p, k(0))]),
          { kind: "return", value: V(p), ...at() } as Stmt,
        ];
      }, g),
      ...when(cmp(">=", V(g), k(1)), then(ranged(V(g), 0, UNIT_MOST))),
    ]);
  };
  /** The value stopped at a top, read from 0 up, as the simulator's `amount` and the Python side's `saturate` have it. */
  const atMost = (e: NumExpr, top: number): NumExpr => {
    const r = (e as NumExpr & { range?: readonly [number, number] }).range;
    if (e.kind === "const") return k(Math.min(e.value >>> 0, top));
    if (r && r[0] >= 0 && r[1] <= top) return e;
    return { kind: "intrinsic", name: "min", args: [e, k(top)], unsigned: true, range: [0, top], ...at() } as NumExpr;
  };
  /** A value into a variable of this pass's first, unless it is a variable or a constant: a field takes one of those. */
  const plain = (e: NumExpr, pre: Stmt[], top?: number): NumExpr => {
    if (e.kind === "const" || e.kind === "var") return e;
    const t = fresh("v");
    pre.push(dec(t, e, top));
    const r = (e as NumExpr & { range?: readonly [number, number] }).range;
    return r ? ranged(V(t), r[0], r[1]) : V(t);
  };

  // ── a unit checked ──
  /** The unit's place holds it still: a sprite, an order other than Die, the uniqueness byte kept. */
  const alive = (u: Unit): BoolExpr => {
    if (isNone(u)) return { kind: "const", value: false };
    if (u.k === null) {
      const items: BoolExpr[] = [];
      if (u.none) items.push(cmp(">=", u.e, k(1)));
      if (u.killed) items.push(cmp(">=", bits(u.e, ORDER), k(0x100)));
      return all(items);
    }
    return all([
      cmp(">=", u.e, k(1)),
      cmp(">=", peek(of(u.e, SPRITE)), k(1)),
      cmp(">=", bits(u.e, ORDER), k(0x100)),
      cmp("==", bits(u.e, UID), ranged(bin("*", u.k, k(256)), 0, 0xff00)),
    ]);
  };
  /** The unit's place holds its record still, dying or not: what a read of its fields asks. A unit handed to a died
   * handler is on its way out — its order Die, its sprite still there — and its type and place are read as they are,
   * as the simulator reads them (the first play of the events probe found "died 0 at 0, 0" for every unit, 2026-10-24). */
  const present = (u: Unit): BoolExpr => {
    if (isNone(u)) return { kind: "const", value: false };
    if (u.k === null) return u.none ? cmp(">=", u.e, k(1)) : { kind: "const", value: true };
    return all([cmp(">=", u.e, k(1)), cmp(">=", peek(of(u.e, SPRITE)), k(1)), cmp("==", bits(u.e, UID), ranged(bin("*", u.k, k(256)), 0, 0xff00))]);
  };
  /** The unit's uniqueness byte as it is now, for keeping (0 for none). */
  const uidOf = (u: Unit, pre: Stmt[]): NumExpr => {
    if (u.k) return u.k;
    if (isNone(u)) return k(0);
    const t = fresh("k");
    pre.push(dec(t, k(0), 255));
    pre.push(...when(u.none ? cmp(">=", u.e, k(1)) : true, readInto(t, u.e, UID)));
    return ranged(V(t), 0, 255);
  };
  /** The unit, its EPD in a variable: what a field from a value and a condition's player take. */
  const held = (u: Unit, pre: Stmt[]): Unit => (u.e.kind === "var" || u.e.kind === "const" ? u : { ...u, e: plain(u.e, pre) });

  // ── the unit table walked ──
  const rangeOf = (e: NumExpr) => (e as NumExpr & { range?: readonly [number, number] }).range;
  /**
   * What a loop or a pick asks by, each value of the program in it kept in a variable of its own as the walk starts: the
   * body may write the one it came from, and a pick at random walks twice.
   */
  const settled = <T extends UnitAsk>(a: T, pre: Stmt[]): T => mapAsk(a, (e) => {
    if (e.kind === "const") return e;
    const t = fresh("ask"), r = rangeOf(e);
    pre.push(dec(t, fix(e, pre) as NumExpr));
    return r ? ranged(V(t), r[0], r[1]) : V(t);
  });
  /** A location's four sides, read where the game keeps them, as a filter and a pick compare positions with them. */
  const sides = (location: number | NumExpr, pre: Stmt[], everywhere = true): NumExpr[] => {
    // (One from a value — `everywhere`: a filter's, where 0 and 64 are the whole map; a pick near one takes 64 as the
    // location it is, and 0 as none. A number that is no location: a box no unit is inside.)
    if (typeof location === "object" && location.kind === "const") {
      const n = location.value >>> 0;
      if (everywhere && (n === 0 || n === 64)) return [k(0), k(0), k(0xffff), k(0xffff)];
      if (n < 1 || n > 255) return [k(0xffff), k(0xffff), k(0), k(0)];
      location = n;
    }
    const from = typeof location === "object" ? location : null;
    return [0, 1, 2, 3].map((i) => {
      const t = fresh("side");
      if (from) {
        pre.push(dec(t, k(i < 2 ? 0xffff : 0)));
        const at = fresh("la");
        const there: Stmt[] = [dec(at, bin("+", bin("*", ranged(from, 0, 255), k(5)), k(MRGN - 5 + i))), set(t, peek(V(at)))];
        const whole: Stmt[] = [set(t, k(i < 2 ? 0 : 0xffff))];
        pre.push(...when(cmp("<=", from, k(255)), everywhere ? when(any([cmp("==", from, k(0)), cmp("==", from, k(64))]), whole, there) : when(cmp(">=", from, k(1)), there)));
      } else pre.push(dec(t, peek(k(MRGN + 5 * ((location as number) - 1) + i))));
      // (A side reaching past the map's edge is below zero, where no unit is: it is 0. Past 65 535, no unit is either.)
      if (i < 2) pre.push(...when(cmp(">=", V(t), k(0x80000000)), [set(t, k(0))]));
      pre.push(...when(cmp(">", V(t), k(0xffff)), [set(t, k(0xffff))]));
      return ranged(V(t), 0, 0xffff);
    });
  };
  /** The player a filter's owner is: a slot, or the current player (the program's owner, or read where the game keeps it). */
  const playerOf = (p: number | NumExpr, pre: Stmt[]): NumExpr => {
    if (typeof p === "object") {
      // (A value: 13 the current player, and one that is no player nobody's — 255, which no unit's owner is.)
      if (p.kind === "const") return p.value === 13 ? playerOf(13, pre) : k(p.value >= 0 && p.value <= 11 ? p.value : 255);
      const of = p, r = rangeOf(of);
      if (r && r[0] >= 0 && r[1] <= 11) return of;
      const t = fresh("ow");
      pre.push(dec(t, k(255), 255), ...when(cmp("<=", of, k(11)), [set(t, of)]), ...when(cmp("==", of, k(13)), [set(t, playerOf(13, pre))]));
      return ranged(V(t), 0, 255);
    }
    if (p !== 13) return k(p);
    if (owner !== undefined) return k(owner);
    const t = fresh("cp");
    pre.push(dec(t, peek(k(CURRENT), 0xff)));
    return ranged(V(t), 0, 255);
  };
  /**
   * The statements of place 0's turn, which is a turn of its own ahead of the walk's loop: a `break` at their top (not
   * inside a loop or a switch of their own) ends the walk — `skip` set first, which the loop after reads — and a
   * `continue` goes on to the loop, as the turn is a `do … while (false)` of its own.
   */
  const ending = (list: Stmt[], skip: string): { list: Stmt[]; jumps: boolean } => {
    let jumps = false;
    // (Inside a switch a `break` is the switch's, a `continue` still the loop's.)
    const walk = (x: Stmt[], inSwitch = false): Stmt[] => x.map((t): Stmt => {
      if (t.kind === "break" && !inSwitch) { jumps = true; return { kind: "block", body: [set(skip, k(1)), t], at: t.at } as Stmt; }
      if (t.kind === "continue") { jumps = true; return t; }
      if (t.kind === "if") return { ...t, then: walk(t.then, inSwitch), ...(t.else ? { else: walk(t.else, inSwitch) } : {}) };
      if (t.kind === "block") return { ...t, body: walk(t.body, inSwitch) };
      if (t.kind === "switch") return { ...t, cases: t.cases.map((c) => ({ ...c, body: walk(c.body, true) })) };
      return t;
    });
    return { list: walk(list), jumps };
  };
  /**
   * The units a filter matches, each once, oldest first: `body` with the EPD of the unit's record — a variable it must
   * not write — run for each, where `stop()` ends the walk, and a `break` and a `continue` of the walk's loop do what
   * they say. The walk is place 0's turn, then a loop from place 1 699 down to the lowest place the game has ever
   * handed out (`UNIT_END`): a turn is the loop's test, the filter asked of the place in one trigger, and the step down,
   * which goes back to the test as it is laid out. The places below that one have never held a unit — the game hands
   * them out last, in order — so nothing is counted on the way.
   */
  const scan = (filter: UnitFilter, pre: Stmt[], body: (q: NumExpr, stop: () => Stmt[]) => Stmt[], guns = false): Stmt[] => {
    const type = filter.type;
    if (type !== undefined && !exactType(type) && GROUP_BITS[type] === undefined) throw new Leave();
    const n = made++;
    const Q = `@u.q${n}`, LIM = `@u.lo${n}`, SKIP = `@u.skip${n}`;
    const q = ranged(V(Q), UNIT_TABLE - STRIDE, UNIT_TABLE + STRIDE * (PLACES - 1));
    const who = filter.owner !== undefined ? playerOf(filter.owner, pre) : undefined;
    const place = filter.place ?? filter.at;
    const box = place ? sides(place, pre) : undefined;
    // What the filter asks of a unit, read where it is: a sprite, an order other than Die, the owner, the type, inside
    // the location — one trigger.
    const living = (q: NumExpr) => cmp(">=", bits(q, ORDER), k(0x100));
    const asks = (q: NumExpr): BoolExpr[] => {
      const out: BoolExpr[] = [cmp(">=", peek(of(q, SPRITE)), k(1))];
      if (who) out.push(cmp("==", read(q, OWNER), who));
      if (type !== undefined && exactType(type)) out.push(cmp("==", read(q, TYPE), k(type)));
      if (box) {
        const [l, t, r, b] = box;
        const xy = (u: NumExpr, mask: number) => peek(of(u, POSITION), mask);
        out.push(cmp(">=", xy(q, 0xffff), l), cmp("<=", xy(q, 0xffff), r), cmp(">=", xy(q, 0xffff0000), ranged(bin("*", t, k(0x10000)), 0, 0xffff0000)), cmp("<=", xy(q, 0xffff0000), ranged(bin("*", b, k(0x10000)), 0, 0xffff0000)));
      }
      return out;
    };
    const turn = (q: NumExpr, inner: Stmt[], also: BoolExpr[] = []): Stmt[] => {
      if (type !== undefined && GROUP_BITS[type] !== undefined) {
        // A trigger's class (Men, Buildings, Factories): the type's group byte, read where units.dat keeps it.
        const ty = fresh("ty"), qt = fresh("tq"), bit = GROUP_BITS[type];
        const tyv = ranged(V(ty), 0, 0xffff);
        inner = [dec(ty, k(0), 0xffff), ...readInto(ty, q, TYPE), dec(qt, bin(">>>", tyv, k(2)), 0x3fff),
          ...when(any([0, 1, 2, 3].map((r) => all([cmp("==", bin("&", tyv, k(3)), k(r)), cmp(">=", peek(bin("+", k(GROUPS), V(qt)), (bit * 2 ** (8 * r)) >>> 0), k(1))]))), inner)];
      }
      if (!guns && mayBeGuns(type)) inner = noGuns(q, inner);
      // (The input's carriers, hidden units with a human's owner byte, are no script's: a unit the filter lets through
      // is asked its type once more, unless the filter asks for one type already.)
      if (carrier !== undefined && (type === undefined || !exactType(type))) inner = when(cmp("!=", read(q, TYPE), k(carrier)), inner);
      // (With a filter the order is asked only of the units it lets through: a place the walk passes costs a condition
      // less, and every condition is a dword the walk's step moves on.)
      const ask = [...also, ...asks(q)];
      return ask.length > also.length + 1 ? when(all(ask), when(living(q), inner)) : when(all([...ask, living(q)]), inner);
    };
    // Place 0's turn, read at place 0 itself: its `break` ends the walk, its `continue` goes on to the loop.
    const q0 = k(UNIT_TABLE);
    const first = ending(body(q0, () => [set(SKIP, k(1))]), SKIP);
    let zero = turn(q0, first.list);
    if (first.jumps) zero = [{ kind: "do", body: zero, cond: { kind: "const", value: false }, ...at(), condLabel: "" } as Stmt];
    // The lowest place ever handed out, kept as the upper of the two places the loop's last turn walks (places 1 699
    // and 1 698 are a turn, 1 697 and 1 696 the next …): moved down a turn past each turn's places below it while the
    // first of them has held a unit (a sprite, a position or a uniqueness byte: a place never handed out is all 0, as
    // the game set the table up, and the game hands those out last, in order).
    const top = UNIT_TABLE + STRIDE * (PLACES - 1);
    const below = bin("-", V(LIM), k(2 * STRIDE));
    const used = any([cmp(">=", peek(of(below, SPRITE)), k(1)), cmp(">=", peek(of(below, POSITION)), k(1)), cmp(">=", bits(below, UID), k(0x100))]);
    const lim = ranged(V(LIM), UNIT_TABLE + STRIDE, top + 2 * STRIDE);
    // Two places a turn, when the body is small and no `continue` of its own reaches the walk's loop (the second
    // place's turn is then not the update's; a `break` ends the walk from either); else one. Neither walks place 0
    // again, the lower of the last turn's two when every place has been handed out.
    const loopBody = body(q, () => [brk()]);
    const pairs = !continues(loopBody) && size(loopBody) <= UNROLL_MOST;
    const second = bin("-", q, k(STRIDE));
    const turns = pairs ? [...turn(q, loopBody), ...turn(second, body(second, () => [brk()]), [cmp(">=", q, k(UNIT_TABLE + 2 * STRIDE))])] : turn(q, loopBody);
    // (One place a turn: down to the lower of the last turn's two, or place 1.)
    const LOW = `@u.low${n}`;
    const low: Stmt[] = pairs ? [] : [dec(LOW, bin("-", V(LIM), k(STRIDE))), ...when(cmp("<", V(LOW), k(UNIT_TABLE + STRIDE)), [set(LOW, k(UNIT_TABLE + STRIDE))])];
    return [
      dec(LIM, V(UNIT_END)),
      ...when(cmp("==", V(LIM), k(0)), [set(LIM, k(top + 2 * STRIDE))]),
      { kind: "while", cond: all([cmp(">=", V(LIM), k(UNIT_TABLE + 3 * STRIDE)), used]), body: [set(LIM, below)], ...at() } as Stmt,
      set(UNIT_END, V(LIM)),
      ...low,
      dec(Q, k(UNIT_TABLE)), dec(SKIP, k(0), 1),
      ...zero,
      ...when(cmp("==", V(SKIP), k(0)), [
        set(Q, k(top)),
        { kind: "for", cond: pairs ? cmp(">=", q, lim) : cmp(">=", q, ranged(V(LOW), UNIT_TABLE + STRIDE, top + STRIDE)), update: [set(Q, bin("-", V(Q), k(pairs ? 2 * STRIDE : STRIDE)))], body: turns, ...at() } as Stmt,
      ]),
    ];
  };

  // ── the events pass's units ──
  // (The pass gives the pointer back to the program's player when it is known. A run of the program sets it as it starts,
  // so for a program of several players, whose pass is one for all of them, any player will do.)
  const back = (): Stmt => poke(k(CURRENT), owner !== undefined ? ME : k(0));
  const store = (array: string, index: NumExpr, value: NumExpr): Stmt => ({ kind: "store", array, index, value, ...at() });
  const element = (array: string, index: NumExpr): NumExpr => ({ kind: "element", array, index, ...at() } as NumExpr);
  /**
   * A loop over the units this frame's events pass found (`on.*`'s), in the order it found them, the filter asked of
   * each: one that came on, took up an order or turned into another type and is gone since is passed over; one that died
   * is its record as it died (the game gives its place to no other unit before the next frame's dying pass).
   */
  const eventLoop = (s: Extract<Stmt, { kind: "unitLoop" }>): Stmt[] => {
    const source = s.source as EventSource;
    const list = { created: MADE, died: GONE, killed: GONE, ordered: TURNED, morphed: CHANGED, attacked: HIT }[source];
    const count = { created: MADE_N, died: GONE_N, killed: GONE_N, ordered: TURNED_N, morphed: CHANGED_N, attacked: HIT_N }[source];
    const was = source === "ordered" ? TURNED_WAS : source === "morphed" ? CHANGED_WAS : source === "attacked" ? HIT_WAS : undefined;
    const type = s.filter.type;
    if (type !== undefined && !exactType(type) && GROUP_BITS[type] === undefined) throw new Leave();
    const pre: Stmt[] = [];
    const I = fresh("ei"), E = fresh("ee");
    const e = V(E);
    const who = s.filter.owner !== undefined ? playerOf(s.filter.owner, pre) : undefined;
    const place = s.filter.place ?? s.filter.at;
    const box = place ? sides(place, pre) : undefined;
    const by = s.event?.by !== undefined ? playerOf(s.event.by, pre) : undefined;
    const asks: BoolExpr[] = [];
    // (One attacked is handed to every listener, also when the hit or a listener before killed it.)
    if (source !== "died" && source !== "killed" && source !== "attacked") asks.push(cmp(">=", peek(of(e, SPRITE)), k(1)), cmp(">=", bits(e, ORDER), k(0x100)));
    // (Died in a fight: no hit points left, the last attack one of the eight players'.)
    if (source === "killed") asks.push(cmp("<", peek(of(e, HP)), k(LESS_THAN_A_POINT)), cmp("<=", read(e, LAST_ATTACKER), k(7)));
    if (by && source === "attacked") asks.push(cmp("==", bin("&", element(HIT_WAS, V(I)), k(7 * ATTACK_BY)), ranged(bin("*", by, k(ATTACK_BY)), 0, 7 * ATTACK_BY)));
    else if (by) asks.push(cmp("==", read(e, LAST_ATTACKER), by));
    if (s.event?.order !== undefined) asks.push(cmp("==", bits(e, ORDER), k(s.event.order * 256)));
    if (who) asks.push(cmp("==", read(e, OWNER), who));
    if (type !== undefined && exactType(type)) asks.push(cmp("==", read(e, TYPE), k(type)));
    if (box) {
      const [l, t, r, b] = box;
      const xy = (mask: number) => peek(of(e, POSITION), mask);
      asks.push(cmp(">=", xy(0xffff), l), cmp("<=", xy(0xffff), r), cmp(">=", xy(0xffff0000), ranged(bin("*", t, k(0x10000)), 0, 0xffff0000)), cmp("<=", xy(0xffff0000), ranged(bin("*", b, k(0x10000)), 0, 0xffff0000)));
    }
    let inner: Stmt[];
    turns.set(s.decl.id, { q: e, killed: source === "attacked" || mayKill(s.body), ...(type !== undefined && exactType(type) ? { type } : {}) });
    try {
      inner = stmts(s.body);
    } finally {
      turns.delete(s.decl.id);
    }
    if (s.was) inner = [{ kind: "declare", decl: s.was, init: source === "killed" ? k(0) : element(was!, V(I)), ...at() }, ...(source === "killed" ? readInto(s.was.id, e, LAST_ATTACKER) : []), ...inner];
    if ((source === "ordered" || source === "morphed") && mayBeGuns(type)) inner = noGuns(e, inner);
    // (A Goliath's and a Siege Tank's guns are a unit of their own in the game's table: the tank was made once.)
    if (source === "created" && (type === undefined || !exactType(type))) { const ty = fresh("ty"); inner = [dec(ty, k(0), 0xffff), ...readInto(ty, e, TYPE), ...when(all(GUNS.map((t) => cmp("!=", V(ty), k(t)))), inner)]; }
    if (type !== undefined && GROUP_BITS[type] !== undefined) {
      // (A trigger's class: the type's group byte, read where units.dat keeps it.)
      const ty = fresh("ty"), qt = fresh("tq"), bit = GROUP_BITS[type], tyv = ranged(V(ty), 0, 0xffff);
      inner = [dec(ty, k(0), 0xffff), ...readInto(ty, e, TYPE), dec(qt, bin(">>>", tyv, k(2)), 0x3fff),
        ...when(any([0, 1, 2, 3].map((r) => all([cmp("==", bin("&", tyv, k(3)), k(r)), cmp(">=", peek(bin("+", k(GROUPS), V(qt)), (bit * 2 ** (8 * r)) >>> 0), k(1))]))), inner)];
    }
    return [...pre, dec(I, k(0)), { kind: "for", cond: cmp("<", V(I), V(count)), update: [set(I, bin("+", V(I), k(1)))], body: [dec(E, element(list, V(I))), ...when(all(asks), inner)], ...at() } as Stmt];
  };

  /**
   * The frame's events pass: the counts back to 0, and the watch of every unit place (`emit.ts`), whose conditions read
   * the place's record where it is against what it saw there last — its uniqueness byte, and as the program's events
   * need them its order (whether it is alive, or which) and its type. The handler, for a place
   * that changed: what the watch saw, read from its conditions' numbers through the current player pointed at the
   * first, and the record as it is now; a unit of another uniqueness byte that is alive came on, the one seen
   * alive and alive no more died, one that took up another order or turned into another type did; and what it sees now
   * written back into the conditions' numbers. As the simulator, newest first: the places walked so.
   */
  const pass = (sources: Set<EventSource>): Stmt[] => {
    here = AT0;
    if (sources.has("attacked")) return attackedPass(sources);
    const died = sources.has("died") || sources.has("killed"), ordered = sources.has("ordered"), morphed = sources.has("morphed");
    // The gate (`emit.ts`): the watch passed by on a frame when no unit can have come on or gone — only when neither
    // orders nor types are watched, which change with nothing else of the game's to show for it.
    const gate = !ordered && !morphed;
    type Field = { name: string; dword: number; mask?: number; compare: "atLeast" | "exactly"; read: number };
    // (The uniqueness byte first: the watch of a place whose unit is not alive ends there. The game hands a place's
    // first unit a byte above 0, and every unit dies through the order Die, its sprite still there.)
    const fields: Field[] = [{ name: "uid", dword: UID.dword, mask: 0xff00, compare: "exactly", read: 0xff00 }];
    if (ordered) fields.push({ name: "order", dword: ORDER.dword, mask: 0xff00, compare: "exactly", read: 0xff00 });
    // (Whether it is alive is watched for the gate too: a unit gone marks its owner, listed or not.)
    else if (died || gate) fields.push({ name: "alive", dword: ORDER.dword, mask: 0xff00, compare: "atLeast", read: 0x100 });
    if (morphed) fields.push({ name: "type", dword: TYPE.dword, mask: 0xffff, compare: "exactly", read: 0xffff });
    const old = (name: string) => `@ev.was.${name}`, now = (name: string) => `@ev.now.${name}`;
    const e = V(EV_RECORD);
    const step = (by: number): Stmt => ({ kind: "action", record: { location: 0, text: 0, wav: 0, time: 0, player: 0, target: by, unitId: 0, type: 45, modifier: 8, flags: 0, padding: 0, mask: 0 }, variables: [{ field: "player", bits: 32, name: "at", expr: k(CURRENT) }], ...at() } as Stmt);
    const out: Stmt[] = [set(MADE_N, k(0))];
    if (gate) out.push(set(EV_TOUCHED, k(0)), set(EV_OWNERS, k(0)));
    if (died) out.push(set(GONE_N, k(0)));
    if (ordered) out.push(set(TURNED_N, k(0)));
    if (morphed) out.push(set(CHANGED_N, k(0)));
    const h: Stmt[] = [];
    // What the watch saw, its conditions' numbers five dwords apart.
    h.push(poke(k(CURRENT), V(EV_KEPT)));
    fields.forEach((f, i) => { if (i) h.push(step(5)); h.push(dec(old(f.name), peek(k(CURRENT_PLAYER), f.read))); });
    h.push(back());
    // What the place holds now.
    // (Read into a variable only what is compared or written back; whether it is alive asked of the record.)
    h.push(dec(now("uid"), peek(of(e, UID.dword), 0xff00)));
    if (ordered) h.push(dec(now("order"), peek(of(e, ORDER.dword), 0xff00)));
    if (morphed) h.push(dec(now("type"), peek(of(e, TYPE.dword), 0xffff)));
    const ALIVE = "@ev.alive", OWNERV = "@ev.owner";
    if (gate) h.push(dec(OWNERV, k(0), 255));
    h.push(dec(ALIVE, k(0), 1), ...when(all([cmp(">=", peek(of(e, SPRITE)), k(1)), cmp(">=", ordered ? V(now("order")) : peek(of(e, ORDER.dword), 0xff00), k(0x100))]), [set(ALIVE, k(1))]));
    const listed = (list: string, n: string, extra: Stmt[] = []): Stmt[] => when(cmp("<", V(n), k(EVENT_CAP)), [store(list, V(n), e), ...extra, set(n, bin("+", V(n), k(1)))]);
    // (Gated: a unit come on or gone marks the frame and its owner's bit, for the gate to read that player's counts again.)
    const marked: Stmt[] = gate ? [set(EV_TOUCHED, k(1)), set(OWNERV, peek(of(e, OWNER.dword), OWNER.mask)), ...Array.from({ length: 12 }, (_, p) => when(cmp("==", V(OWNERV), k(p)), [set(EV_OWNERS, bin("|", V(EV_OWNERS), k(2 ** p)))])).flat()] : [];
    const same: Stmt[] = [];
    if (died) same.push(...when(all([cmp(">=", V(old(ordered ? "order" : "alive")), k(0x100)), cmp("==", V(ALIVE), k(0))]), [...listed(GONE, GONE_N), ...marked]));
    else if (gate) same.push(...when(all([cmp(">=", V(old("alive")), k(0x100)), cmp("==", V(ALIVE), k(0))]), marked));
    if (ordered) same.push(...when(all([cmp("==", V(ALIVE), k(1)), cmp("!=", V(now("order")), V(old("order")))]), listed(TURNED, TURNED_N, [store(TURNED_WAS, V(TURNED_N), bin(">>>", V(old("order")), k(8)))])));
    if (morphed) same.push(...when(all([cmp("==", V(ALIVE), k(1)), cmp("!=", V(now("type")), V(old("type")))]), listed(CHANGED, CHANGED_N, [store(CHANGED_WAS, V(CHANGED_N), V(old("type")))])));
    h.push(...when(cmp("!=", V(now("uid")), V(old("uid"))), when(cmp("==", V(ALIVE), k(1)), [...listed(MADE, MADE_N), ...marked]), same));
    // What it sees now, into the watch's numbers: whether it is alive, or its order. For a unit not alive, only another
    // in its place is news: the second condition's kind (the top byte of its dword after the number) is 0 then, and
    // the game reads no further.
    const seen: Record<string, NumExpr> = { uid: V(now("uid")), order: ordered ? V(now("order")) : k(0), alive: bin("*", V(ALIVE), k(0x100)), type: morphed ? V(now("type")) : k(0) };
    h.push(poke(k(CURRENT), V(EV_KEPT)));
    fields.forEach((f, i) => {
      if (i) h.push(step(i === 2 ? 4 : 5));
      h.push(poke(k(CURRENT_PLAYER), seen[f.name]));
      if (i === 1) h.push(step(1), poke(k(CURRENT_PLAYER), bin("*", V(ALIVE), k(0x0f000000)), 0xff000000));
    });
    h.push(back());
    out.push({ kind: "watch", fields: fields.map(({ dword, mask, compare }) => ({ dword, ...(mask !== undefined ? { mask } : {}), compare })), handler: h, ...(gate ? { gate } : {}), ...at() } as Stmt);
    if (sources.has("killed")) out.push(...credited());
    return out;
  };

  /**
   * Whose kills the frame's dead are, for on.killed(), which goes by the last attacker in the unit's record. An attack whose unit is gone when
   * it lands (a grenade in the air, a storm) leaves no attacker there, but the game counts the kill as its owner's. So a unit
   * whose attacker's count of kills of that type did not go up is the kill of a player whose count did, and that player is written
   * into its record. Where nobody's went up (a hallucination, a killer who has left or lost, a hit of nobody's) the last attacker stays.
   *
   * Each kill found is taken off what a count went up by, so that several dead of one type in a frame are shared out as the
   * game counted them: first those whose attacker has one to show, then the others, marked in the record until then (`OWED`). (Of
   * two such units it may be the wrong way round which is whose.) What is left after that is no unit's of this frame, a
   * transport's passengers for one, and is let go.
   *
   * A unit of a type whose counts the map writes itself (`killCountsWritten`) is passed over: its last attacker stays.
   */
  const credited = (): Stmt[] => {
    const written = [...(events?.written ?? [])].sort((a, b) => a - b);
    if (written.length === COUNTED_TYPES) return [];
    // (Types one after another asked as one.)
    const runs = written.flatMap((t, i) => (written[i - 1] === t - 1 ? [] : [[t, written.find((u, j) => j >= i && written[j + 1] !== u + 1)!]]));
    const OWED = 16, left = fresh("owed"), seen = fresh("seen");
    const mark = (e: NumExpr, value: NumExpr): Stmt => poke(of(e, LAST_ATTACKER.dword), value, LAST_ATTACKER.mask);
    const over = (body: (e: NumExpr, last: NumExpr) => Stmt[]): Stmt[] => {
      const I = fresh("ci"), E = fresh("ce"), last = fresh("last");
      return [dec(I, k(0)), { kind: "for", cond: cmp("<", V(I), V(GONE_N)), update: [set(I, bin("+", V(I), k(1)))],
        body: [dec(E, element(GONE, V(I))), dec(last, k(0), 255), ...readInto(last, V(E), LAST_ATTACKER), ...body(V(E), ranged(V(last), 0, 255))], ...at() } as Stmt];
    };
    const owed = (last: NumExpr, then: Stmt[]) => when(cmp(">=", last, k(OWED)), then);
    /** The unit's type, when it is one the game counts. */
    const counted = (e: NumExpr, then: (type: NumExpr) => Stmt[]): Stmt[] => {
      const ty = fresh("ty"), type = ranged(V(ty), 0, COUNTED_TYPES - 1);
      return [dec(ty, k(0), 0xffff), ...readInto(ty, e, TYPE), ...when(all([cmp("<", ranged(V(ty), 0, 0xffff), k(COUNTED_TYPES)), ...runs.map(([a, b]) => (a === b ? cmp("!=", type, k(a)) : any([cmp("<", type, k(a)), cmp(">", type, k(b))])))]), then(type))];
    };
    /**
     * A player's count of kills of the type, its low 16 bits (it is seen every frame somebody dies), and then with the current player pointed at
     * what it was when last seen. That one is compared where it is, never read: a condition does it.
     */
    const count = (type: NumExpr, player: NumExpr, then: (now: NumExpr) => Stmt[]): Stmt[] => {
      const now = fresh("now"), cell = fresh("cell");
      return [dec(now, k(0), 0xffff), dec(cell, bin("+", bin("*", type, k(12)), player), 12 * COUNTED_TYPES - 1),
        ...through(bin("+", V(cell), k(KILL_COUNTS)), (h) => [set(now, h(0xffff)), poke(k(CURRENT), bin("+", V(cell), V(seen))), ...then(ranged(V(now), 0, 0xffff))])];
    };
    const here_ = peek(k(CURRENT_PLAYER)), one: Stmt = { kind: "action", record: { location: 0, text: 0, wav: 0, time: 0, player: CURRENT_PLAYER, target: 1, unitId: 0, type: SET_DEATHS, modifier: 8, flags: 0, padding: 0, mask: 0 }, ...at() } as Stmt;
    /** `more`: it went up. One that went down (a script wrote it) is taken as it is. */
    const asked = (type: NumExpr, player: NumExpr, more: Stmt[], none: Stmt[] = []): Stmt[] => {
      const up = fresh("up");
      return [dec(up, k(0), 1), ...count(type, player, (now) => when(cmp("<", here_, now), [one, set(up, k(1))], when(cmp(">", here_, now), [poke(k(CURRENT_PLAYER), now)]))),
        ...when(cmp(">=", V(up), k(1)), more, none)];
    };
    const eachPlayer = (body: (p: NumExpr) => Stmt[]): Stmt[] => {
      const P = fresh("cp");
      return [dec(P, k(0), 8), { kind: "for", cond: cmp("<", V(P), k(8)), update: [set(P, bin("+", V(P), k(1)))], body: body(ranged(V(P), 0, 7)), ...at() } as Stmt];
    };
    const fought = (e: NumExpr) => cmp("<", peek(of(e, HP)), k(LESS_THAN_A_POINT));
    const owe = (e: NumExpr, last: NumExpr): Stmt[] => [set(left, k(1)), mark(e, bin("+", last, k(OWED)))];
    return when(cmp(">=", V(GONE_N), k(1)), [
      { kind: "textBlock", decl: num(seen, undefined, "routed"), block: KILLS_SEEN, bytes: 4 * 12 * COUNTED_TYPES, data: true, at: here } as Stmt,
      dec(left, k(0), 1),
      ...over((e, last) => when(fought(e), counted(e, (type) => when(cmp("<=", last, k(7)), asked(type, ranged(last, 0, 7), [], owe(e, last)), owe(e, last))),
        when(cmp("==", peek(of(e, STATUS), FLAG_BITS.inTransport), k(FLAG_BITS.inTransport!)), counted(e, () => owe(e, last))))),
      ...when(cmp(">=", V(left), k(1)), [
        ...over((e, last) => owed(last, when(all([fought(e), cmp("==", peek(of(e, STATUS), FLAG_BITS.hallucinated), k(0))]), counted(e, (type) => {
          const owner_ = fresh("ow");
          return [dec(owner_, k(0), 255), ...readInto(owner_, e, OWNER), ...eachPlayer((p) => when(cmp("!=", ranged(V(owner_), 0, 255), p), asked(type, p, [mark(e, bin("+", p, k(OWED))), brk()])))];
        })))),
        ...over((e, last) => owed(last, [mark(e, bin("-", last, k(OWED))), ...counted(e, (type) => eachPlayer((p) => count(type, p, (now) => [poke(k(CURRENT_PLAYER), now)])))])),
      ]),
    ]);
  };

  /**
   * The events pass of a map with on.attacked(): what `pass` watches, and each unit's type, whole hit points, whole shields
   * and last attacker. The game writes that one at every attack of another player's that
   * reaches the unit, and never takes it back: the handler does, to nobody, once it has read it, so the player it finds
   * there attacked since the pass before. A unit found so with less than it had was hit; what it lost, rounded up to
   * whole points, and the player are listed. (Whole points, for a unit that regenerates not to come here every frame:
   * the parts of a point are kept beside the numbers, `SPARE`.)
   *
   * The game reads its last attacker again when a building burns down, whose kill that is: a building with less than a
   * point left is given its last attacker back, and comes here every frame while it has it. It was hit when it lost more than
   * burning takes.
   *
   * With the list full a unit attacked is left whole for the next frame's pass, its attacker with it.
   */
  const attackedPass = (sources: Set<EventSource>): Stmt[] => {
    const died = sources.has("died") || sources.has("killed"), ordered = sources.has("ordered"), morphed = sources.has("morphed");
    const e = V(EV_RECORD), F = V(EV_KEPT), WHOLE = 0xffffff00;
    const here_ = (mask = 0xffffffff, shift = 0) => peek(k(CURRENT_PLAYER), mask, shift), write_ = (v: NumExpr, mask?: number) => poke(k(CURRENT_PLAYER), v, mask);
    const move = (by: number): Stmt => ({ kind: "action", record: { location: 0, text: 0, wav: 0, time: 0, player: 0, target: by, unitId: 0, type: SET_DEATHS, modifier: 8, flags: 0, padding: 0, mask: 0 }, variables: [{ field: "player", bits: 32, name: "at", expr: k(CURRENT) }], ...at() } as Stmt);
    /** Dwords from a base on read and written through the current player, moved from each to the next. */
    const walk = (base: NumExpr, turns_: [number, ...Stmt[]][]): Stmt[] => {
      const order = [...turns_].sort((a, b) => a[0] - b[0]);
      let from = order[0][0];
      return [poke(k(CURRENT), of(base, from)), ...order.flatMap(([off, ...body]) => { const by = off - from; from = off; return by ? [move(by), ...body] : body; }), back()];
    };
    const v = (name: string) => `@ev.a.${name}`;
    // (`ALIVE`: 1, or this while it dies; 0 when the place has no unit any more.)
    const DYING = 2;
    const [ALIVE, MARK, LAST, UID_NOW, UID_WAS, TYPE_NOW, TYPE_WAS, ORDER_NOW, ORDER_WAS, HP_NOW, HP_WAS, SH_NOW, SH_WAS, LOST, HAS_SH] = ["alive", "mark", "last", "un", "uw", "tn", "tw", "on", "ow", "hn", "hw", "sn", "sw", "lost", "sh"].map(v);
    const listed = (list: string, n: string, extra: Stmt[] = []): Stmt[] => when(cmp("<", V(n), k(EVENT_CAP)), [store(list, V(n), e), ...extra, set(n, bin("+", V(n), k(1)))]);
    /** A number kept whole: its whole points the condition's number, the rest beside it. */
    const keep = (name: "hp" | "shields", value: NumExpr): [number, ...Stmt[]][] => [[keptAt(name), write_(value, WHOLE)], [keptAt(name) + SPARE, write_(value, 0xff)]];
    const kept_ = (name: "hp" | "shields", into: string): [number, ...Stmt[]][] => [[keptAt(name), set(into, here_(WHOLE))], [keptAt(name) + SPARE, set(into, bin("+", V(into), here_(0xff)))]];
    const markTo = (value: NumExpr): Stmt => poke(of(e, LAST_ATTACKER.dword), value, LAST_ATTACKER.mask);
    // Whether its type has shields, looked up when a place has another type of unit: the shields' condition is there then.
    const shielded: Stmt[] = [set(HAS_SH, k(0)), ...through(bin("+", k(SHIELDED), bin(">>>", ranged(V(TYPE_NOW), 0, 0xffff), k(2))), (h) =>
      [0, 1, 2, 3].flatMap((r) => when(all([cmp("==", bin("&", V(TYPE_NOW), k(3)), k(r)), cmp(">=", h((0xff * 2 ** (8 * r)) >>> 0), k(1))]), [set(HAS_SH, k(1))])))];
    const typeKept: [number, ...Stmt[]][] = [[keptAt("type"), write_(V(TYPE_NOW))], [keptAt("shields") + KIND, write_(bin("*", V(HAS_SH), k(IS_DEATHS)), KIND_BITS)]];
    const readNow: [number, ...Stmt[]][] = [[HP, set(HP_NOW, here_())], [TYPE.dword, set(TYPE_NOW, here_(TYPE.mask))], [SHIELDS, set(SH_NOW, here_())], ...(ordered ? [[ORDER.dword, set(ORDER_NOW, here_(ORDER.mask))] as [number, ...Stmt[]]] : [])];
    const orderKept = ordered ? V(ORDER_NOW) : k(0x100);
    // Another unit in the place, or none any more: what it has now is where it starts.
    const another: Stmt[] = when(cmp("==", V(ALIVE), k(1)), [
      ...listed(MADE, MADE_N), ...walk(e, readNow), ...shielded, ...when(cmp("!=", V(MARK), k(NOBODY)), [markTo(k(NOBODY))]),
      ...walk(F, [[0, write_(V(UID_NOW))], [keptAt("order"), write_(orderKept)], [keptAt("order") + KIND, write_(k(IS_DEATHS), KIND_BITS)], ...typeKept, ...keep("hp", V(HP_NOW)), ...keep("shields", V(SH_NOW)), [keptAt("mark"), write_(k(NOBODY))], [keptAt("mark") + SPARE, write_(V(MARK), 0xff)]]),
    ], walk(F, [[0, write_(V(UID_NOW))], [keptAt("order"), write_(k(0))], [keptAt("order") + KIND, write_(k(0), KIND_BITS)]]));
    const hit: Stmt[] = [
      ...walk(F, [...kept_("hp", HP_WAS), ...kept_("shields", SH_WAS)]),
      // (One that died of it is at 0, also with what a Medic gave it since.)
      ...when(all([cmp("==", V(ALIVE), k(DYING)), cmp("<", V(HP_NOW), k(LESS_THAN_A_POINT))]), [set(HP_NOW, k(0)), poke(of(e, HP), k(0))]),
      ...when(cmp(">", V(HP_WAS), V(HP_NOW)), [set(LOST, bin("-", V(HP_WAS), V(HP_NOW)))]),
      ...when(cmp(">", V(SH_WAS), V(SH_NOW)), [...shielded, ...when(cmp("==", V(HAS_SH), k(1)), [set(LOST, bin("+", V(LOST), bin("-", V(SH_WAS), V(SH_NOW))))])]),
      // (Burning takes no more than this, and only a burning building's mark may be the one it was given back: any loss of another is a hit.)
      ...when(any([cmp(">", V(LOST), k(BURNT_A_FRAME)), all([cmp(">=", V(LOST), k(1)), cmp("<=", V(LAST), k(15))])]),
        listed(HIT, HIT_N, [store(HIT_WAS, V(HIT_N), bin("+", ranged(bin(">>>", bin("+", V(LOST), k(255)), k(8)), 0, ATTACK_AMOUNT >> 1), ranged(bin("*", ranged(V(MARK), 0, 7), k(ATTACK_BY)), 0, 7 * ATTACK_BY)))])),
    ];
    // (`LAST`: the last attacker, and 16 more while its record has it.)
    const lives: Stmt[] = [
      ...when(cmp("!=", V(MARK), k(NOBODY)), [set(LAST, bin("&", V(MARK), k(15)))], [set(LAST, bin("&", V(LAST), k(15)))]),
      ...when(all([cmp("<", V(HP_NOW), k(LESS_THAN_A_POINT)), cmp(">=", ranged(V(TYPE_NOW), 0, 0xffff), k(FIRST_BUILDING)), cmp("!=", V(LAST), k(NOBODY))]),
        [...when(cmp("!=", V(MARK), V(LAST)), [markTo(V(LAST))]), set(LAST, bin("+", V(LAST), k(16)))],
        when(cmp("!=", V(MARK), k(NOBODY)), [markTo(k(NOBODY))])),
      ...(ordered ? when(cmp("!=", V(ORDER_NOW), V(ORDER_WAS)), listed(TURNED, TURNED_N, [store(TURNED_WAS, V(TURNED_N), bin(">>>", V(ORDER_WAS), k(8)))])) : []),
      ...when(cmp("!=", V(TYPE_NOW), V(TYPE_WAS)), [...(morphed ? listed(CHANGED, CHANGED_N, [store(CHANGED_WAS, V(CHANGED_N), V(TYPE_WAS))]) : []), ...shielded, ...walk(F, typeKept)]),
      ...walk(F, [...(ordered ? [[keptAt("order"), write_(V(ORDER_NOW))] as [number, ...Stmt[]]] : []), ...keep("hp", V(HP_NOW)), ...keep("shields", V(SH_NOW)), [keptAt("mark") + SPARE, write_(V(LAST), 0xff)]]),
    ];
    const byte = 255;
    const h: Stmt[] = [
      dec(ALIVE, k(0), DYING), dec(MARK, k(0), byte), dec(LAST, k(0), byte), dec(UID_NOW, k(0), 0xff00), dec(UID_WAS, k(0), 0xff00), dec(TYPE_NOW, k(0), 0xffff), dec(TYPE_WAS, k(0), 0xffff),
      dec(HP_NOW, k(0)), dec(HP_WAS, k(0)), dec(SH_NOW, k(0)), dec(SH_WAS, k(0)), dec(LOST, k(0)), dec(HAS_SH, k(0), 1), ...(ordered ? [dec(ORDER_NOW, k(0), 0xff00), dec(ORDER_WAS, k(0), 0xff00)] : []),
      ...walk(e, [[LAST_ATTACKER.dword, set(MARK, here_(LAST_ATTACKER.mask, LAST_ATTACKER.shift))], [UID.dword, set(UID_NOW, here_(UID.mask))]]),
      ...when(any([cmp("<", V(HIT_N), k(EVENT_CAP)), cmp(">=", V(MARK), k(8))]), [
        ...walk(F, [[0, set(UID_WAS, here_(0xff00))]]),
        // (A turret that goes with its tank has no order Die, only no sprite any more: no death, as in the other pass.)
        ...when(cmp(">=", bits(e, ORDER), k(0x100)), when(cmp(">=", peek(of(e, SPRITE)), k(1)), [set(ALIVE, k(1))]), [set(ALIVE, k(DYING))]),
        ...when(cmp("!=", V(UID_NOW), V(UID_WAS)), another, [
          ...walk(e, readNow),
          ...walk(F, [...(ordered ? [[keptAt("order"), set(ORDER_WAS, here_(0xff00))] as [number, ...Stmt[]]] : []), [keptAt("type"), set(TYPE_WAS, here_(0xffff))], [keptAt("mark") + SPARE, set(LAST, here_(0xff))]]),
          // (One a program killed or removed keeps its hit points as it dies, and what reaches it then is no hit: `die` leaves it nothing to
          // lose, and after an action that kills none is heard of a unit that dies with some. One that a trigger() of the script, which runs ahead
          // of this pass, kills in the frame it was hit was hit all the same.)
          ...when(all([cmp(">=", V(ALIVE), k(1)), cmp("<=", V(MARK), k(7)), cmp("==", V(TYPE_NOW), V(TYPE_WAS)), any([cmp("==", V(ALIVE), k(1)), cmp("<", V(HP_NOW), k(LESS_THAN_A_POINT)), cmp("==", V(EV_SLEW), k(0))])]), hit),
          ...when(cmp("==", V(ALIVE), k(1)), lives, [
            // (Dead in a fight with no attacker's mark — of a Scourge, a missile or a storm whose owner was gone by then: the
            // attacker it had before is the one it goes by, as without this pass. on.killed() reads it next.)
            ...(died ? when(cmp("==", V(ALIVE), k(DYING)), [...when(all([cmp("==", V(MARK), k(NOBODY)), cmp("<", V(HP_NOW), k(LESS_THAN_A_POINT)), cmp("!=", bin("&", V(LAST), k(15)), k(NOBODY))]), [markTo(bin("&", V(LAST), k(15)))]), ...listed(GONE, GONE_N)]) : []),
            ...walk(F, [[keptAt("order"), write_(k(0))], [keptAt("order") + KIND, write_(k(0), KIND_BITS)]]),
          ]),
        ]),
      ]),
    ];
    const watched: Record<(typeof ATTACKED_FIELDS)[number], { dword: number; mask: number; compare: "atLeast" | "exactly" }> = {
      uid: { dword: UID.dword, mask: UID.mask, compare: "exactly" },
      order: { dword: ORDER.dword, mask: ORDER.mask, compare: ordered ? "exactly" : "atLeast" },
      type: { dword: TYPE.dword, mask: TYPE.mask, compare: "exactly" },
      hp: { dword: HP, mask: WHOLE, compare: "exactly" },
      mark: { dword: LAST_ATTACKER.dword, mask: LAST_ATTACKER.mask, compare: "exactly" },
      shields: { dword: SHIELDS, mask: WHOLE, compare: "exactly" },
    };
    return [
      ...[MADE_N, HIT_N, ...(died ? [GONE_N] : []), ...(ordered ? [TURNED_N] : []), ...(morphed ? [CHANGED_N] : [])].map((n) => set(n, k(0))),
      { kind: "watch", fields: ATTACKED_FIELDS.map((f) => watched[f]), handler: h, kept: true, ...at() } as Stmt,
      set(EV_SLEW, k(0)),
      ...(sources.has("killed") ? credited() : []),
    ];
  };

  /** A pick: the first unit the filter matches, the nearest to a location's centre, or one drawn at random. */
  const pick = (asked: Extract<UnitExpr, { kind: "pick" }>, pre: Stmt[]): Unit => {
    const p = settled(asked, pre);
    // (Kept in its cell alone: written at each unit found, the walk's address would otherwise be read into every place.)
    const R = fresh("pick");
    pre.push(dec(R, k(0), undefined, "routed"));
    const found = (q: NumExpr): Stmt => set(R, q);
    if (p.by === "first") pre.push(...scan(p.filter, pre, (q, stop) => [found(q), ...stop()]));
    else if (p.by === "nearest") {
      if (p.near === undefined && p.mouse === undefined) throw new Leave();
      const cx = fresh("cx"), cy = fresh("cy"), least = fresh("least");
      const X0 = fresh("bx"), X1 = fresh("bx"), Y0 = fresh("by"), Y1 = fresh("by");
      const c = (id: string) => ranged(V(id), 0, 0xffff);
      // (Written seldom and read at every unit: kept in each place it is read, never copied there.)
      if (p.mouse !== undefined) {
        // `underMouse()` (step 12): the player's mouse on the map as the receive pass keeps it (`input.ts`); `within` so
        // many pixels, as |dx| + |dy|, or anywhere.
        const who = playerOf(p.mouse, pre);
        pre.push(dec(cx, { kind: "element", array: MOUSE_CELLS.x, index: who, at: here } as NumExpr, 0xffff, "everywhere"), dec(cy, { kind: "element", array: MOUSE_CELLS.y, index: who, at: here } as NumExpr, 0xffff, "everywhere"));
      } else {
        const [l, t, r, b] = sides(p.near!, pre, false);
        pre.push(dec(cx, bin(">>>", bin("+", l, r), k(1)), 0xffff, "everywhere"), dec(cy, bin(">>>", bin("+", t, b), k(1)), 0xffff, "everywhere"));
      }
      pre.push(dec(least, k(p.within !== undefined ? Math.min(0x20000, p.within + 1) : 0x20000), 0x20000, "everywhere"));
      // (Near a location from a value that is none: no unit is near enough.)
      if (typeof p.near === "object") pre.push(...when(any([cmp("<", p.near, k(1)), cmp(">", p.near, k(255))]), [set(least, k(0))]));
      // A unit nearer than the nearest so far (by |dx| + |dy|) is inside the box |dx|, |dy| < that: four conditions on
      // its position, read through the current player, ask it of each unit; only one inside is measured. The box is
      // the whole map until the first.
      pre.push(dec(X0, k(0), 0xffff, "everywhere"), dec(X1, k(0xffff), 0xffff, "everywhere"), dec(Y0, k(0), 0xffff, "everywhere"), dec(Y1, k(0xffff), 0xffff, "everywhere"));
      const edges = (lo: string, hi: string, centre: string): Stmt[] => [
        set(lo, k(0)), ...when(cmp(">=", c(centre), V(least)), [set(lo, bin("+", bin("-", V(centre), V(least)), k(1)))]),
        set(hi, bin("-", bin("+", V(centre), V(least)), k(1))), ...when(cmp(">", V(hi), k(0xffff)), [set(hi, k(0xffff))]),
      ];
      pre.push(...scan(p.filter, pre, (q, stop) => {
        const x = fresh("x"), y = fresh("y"), dx = fresh("dx"), dy = fresh("dy"), d = fresh("d");
        const away = (v: string, centre: string, into: string): Stmt[] => when(cmp(">=", c(v), c(centre)), [set(into, bin("-", V(v), V(centre)))], [set(into, bin("-", V(centre), V(v)))]);
        return through(of(q, POSITION), (h) => when(
          all([cmp(">=", h(0xffff), c(X0)), cmp("<=", h(0xffff), c(X1)), cmp(">=", h(0xffff0000), ranged(bin("*", V(Y0), k(0x10000)), 0, 0xffff0000)), cmp("<=", h(0xffff0000), ranged(bin("*", V(Y1), k(0x10000)), 0, 0xffff0000))]),
          [
            // (Each of these is written at each unit measured and read once there: kept in its cell, read where it is
            // used — written into every place it reaches, the nearest so far and the box, it would be copied there a
            // bit at a time at each unit.)
            dec(x, h(X.mask, X.shift), 0xffff, "routed"), dec(y, h(Y.mask, Y.shift), 0xffff, "routed"), dec(dx, k(0), 0xffff, "routed"), dec(dy, k(0), 0xffff, "routed"),
            ...away(x, cx, dx), ...away(y, cy, dy), dec(d, bin("+", V(dx), V(dy)), 0x1fffe, "routed"),
            ...when(cmp("<", ranged(V(d), 0, 0x1fffe), V(least)), [set(least, V(d)), found(q), ...edges(X0, X1, cx), ...edges(Y0, Y1, cy),
              // (Nothing is nearer than the unit at the centre itself.)
              ...when(cmp("==", V(least), k(0)), stop())]),
          ],
        ));
      }));
    } else {
      // Counted, one drawn, taken on a second walk.
      const C = fresh("count"), D = fresh("drawn"), I = fresh("i");
      pre.push(dec(C, k(0), 0xffff));
      pre.push(...scan(p.filter, pre, () => [set(C, bin("+", V(C), k(1)))]));
      pre.push(dec(D, { kind: "randomInt", bound: ranged(V(C), 0, PLACES), ...at() } as NumExpr, 0xffff), dec(I, k(0), 0xffff));
      pre.push(...when(cmp(">=", V(C), k(1)), scan(p.filter, pre, (q, stop) => [...when(cmp("==", V(I), V(D)), [found(q), ...stop()]), set(I, bin("+", V(I), k(1)))])));
    }
    return { e: ranged(V(R), 0, UNIT_TABLE + STRIDE * PLACES), k: null, none: true, killed: false };
  };

  // ── the program's units ──
  /** The units of the loops being rewritten, by their variable: the EPD the walk is at, and whether the body may kill. */
  const turns = new Map<string, { q: NumExpr; killed: boolean; type?: number }>();
  /** Each unit variable's two numbers. */
  const pair = (id: string) => ({ e: `${id}@e`, k: `${id}@k` });
  const asNumber = (d: VarDecl, part: "e" | "k"): VarDecl => {
    const { text: _t, ...rest } = d;
    void _t;
    return { ...rest, id: pair(d.id)[part], kind: "number", ...(part === "k" ? { top: 255 } : {}) };
  };
  /** What a `return` of the function or inlined call being rewritten writes its unit's uniqueness byte into. */
  const results: (string | null)[] = [];
  const functions = new Map((program.functions ?? []).map((f) => [f.id, f]));

  const unit = (e: UnitExpr, pre: Stmt[]): Unit => {
    switch (e.kind) {
      case "unitNull": return NONE;
      case "unitVar": {
        const turn = turns.get(e.id);
        if (turn) return { e: turn.q, k: null, none: false, killed: turn.killed, type: turn.type };
        const p = pair(e.id);
        return { e: ranged(V(p.e), 0, UNIT_TABLE + STRIDE * PLACES), k: ranged(V(p.k), 0, 255), none: true, killed: true };
      }
      case "pick": return pick(e, pre);
      case "selected": return fix(e, pre) as Unit;
      case "unitOrderTarget": case "unitMoveTarget": {
        // The order's target is a pointer, 0 for none: read as a unit whose uniqueness byte is taken when read, as `selected` is.
        // The movement's target unit is the same kind of pointer, read the same way.
        const holder = held(unit(e.unit, pre), pre);
        if (isNone(holder)) return NONE;
        const p = fresh("aim");
        pre.push(dec(p, k(0), 0x3fffffff), ...when(alive(holder), [
          ...through(of(holder.e, e.kind === "unitOrderTarget" ? ORDER_TARGET : MOVE_TARGET), (h) => [set(p, h(POINTER, 2))]),
          // (A tank or a Goliath on its way somewhere fires as it goes: what it aims at then its guns alone know.)
          ...(e.kind === "unitOrderTarget" ? withGuns(holder, (g) => when(cmp("==", V(p), k(0)), through(of(g, ORDER_TARGET), (h) => [set(p, h(POINTER, 2))]))) : []),
          ...when(cmp(">=", V(p), k(IN_TABLE)), [set(p, bin("-", V(p), k(DEATHS / 4)))], [set(p, k(0))]),
        ]));
        return { e: ranged(V(p), 0, UNIT_TABLE + STRIDE * PLACES), k: null, none: true, killed: true };
      }
      case "unitAt": {
        const ptr = plain(fix(e.ptr, pre) as NumExpr, pre);
        fix(e.epd, pre);
        const uid = plain(fix(e.uid, pre) as NumExpr, pre, 255);
        return { e: ranged(ptr, 0, UNIT_TABLE + STRIDE * PLACES), k: ranged(uid, 0, 255), none: true, killed: true };
      }
      case "call": {
        const out = callOf(e.call, pre);
        if (!out) throw new Leave();
        return out;
      }
      default: throw new Leave();
    }
  };

  /** A unit's number, 0 when it is none or gone. */
  const field = (u: Unit, f: UnitNumField, pre: Stmt[], none = 0): NumExpr => {
    if (isNone(u)) return k(none);
    u = held(u, pre);
    const t = fresh("f");
    const body: Stmt[] = [];
    const e = u.e;
    const type = (): NumExpr => {
      const ty = fresh("ty");
      body.push(dec(ty, k(0), 0xffff), ...readInto(ty, e, TYPE));
      return ranged(V(ty), 0, 0xffff);
    };
    // What a unit's shields are asked for: nothing of a type that has none, whose cells the game fills all the same (100 of them).
    const shielded = (ty: NumExpr, then: Stmt[]): Stmt[] => {
      const g = fresh("sh"), tq = fresh("tq");
      return [
        dec(g, k(0), 1), dec(tq, bin(">>>", ty, k(2)), 0x3fff),
        ...through(bin("+", k(SHIELDED), V(tq)), (h) => when(any([0, 1, 2, 3].map((j) => all([cmp("==", bin("&", ty, k(3)), k(j)), cmp(">=", h(0xff * 2 ** (8 * j)), k(1))]))), [set(g, k(1))])),
        ...when(cmp(">=", V(g), k(1)), then),
      ];
    };
    switch (f) {
      // Hit points as the game shows them: a started point counts.
      case "hp": body.push(...through(of(e, HP), (h) => [set(t, h(0xffffff00, 8)), ...when(cmp(">=", h(0xff), k(1)), [set(t, bin("+", V(t), k(1)))])])); break;
      case "shields": body.push(...shielded(type(), through(of(e, SHIELDS), (h) => [set(t, h(0xffffff00, 8))]))); break;
      case "energy": body.push(...through(of(e, ENERGY.dword), (h) => [set(t, h(0xff000000, 24))])); break;
      case "maxHp": { const ty = type(); body.push(...through(bin("+", k(MAX_HP), ty), (h) => [set(t, h(0xffffff00, 8))])); break; }
      case "maxShields": {
        // A word a type: the type's half of the dword the pair of types share.
        const ty = type(), th = fresh("th");
        body.push(...shielded(ty, [
          dec(th, bin(">>>", ty, k(1)), 0x7fff),
          ...through(bin("+", k(MAX_SHIELDS), V(th)), (h) => when(cmp("==", bin("&", ty, k(1)), k(0)), [set(t, h(0xffff))], [set(t, h(0xffff0000, 16))])),
        ]));
        break;
      }
      // The first entry of the build queue, which a building training a unit and a worker on its way to build use too: read
      // under a morph's orders alone.
      case "morphingInto": body.push(set(t, k(NO_UNIT_TYPE)), ...when(any(MORPH_ORDERS.map((o) => cmp("==", bits(e, ORDER), k(o * 2 ** ORDER.shift)))), readInto(t, e, FIELDS.morphingInto!))); break;
      default: {
        const b = FIELDS[f];
        if (!b) throw new Leave();
        body.push(...readInto(t, e, b));
        if (f === "cooldown") body.push(...withGuns(u, (g) => readInto(t, g, b)));
      }
    }
    pre.push(dec(t, k(none)), ...when(present(u), body));
    return V(t);
  };

  /** A unit's true / false, false when it is none or gone. */
  const flag = (u: Unit, f: UnitFlag, pre: Stmt[]): BoolExpr => {
    if (isNone(u)) return { kind: "const", value: false };
    u = held(u, pre);
    if (f === "underAttack") return all([alive(u), cmp(">=", bits(u.e, ATTACKED), k(1))]);
    if (f === "hasTarget") {
      const aims = (e: NumExpr) => cmp(">=", peek(of(e, ORDER_TARGET)), k(1));
      if (u.type !== undefined && !HULLS.includes(u.type)) return all([alive(u), aims(u.e)]);
      // (Its guns' too, as `orderTarget` has it.)
      const t = fresh("b");
      pre.push(dec(t, k(0), 1), ...when(alive(u), when(aims(u.e), [set(t, k(1))], withGuns(u, (g) => when(aims(g), [set(t, k(1))])))));
      return cmp(">=", ranged(V(t), 0, 1), k(1));
    }
    if (f === "opticalFlare") return all([alive(u), cmp(">=", bits(u.e, FLARED), k(1))]);
    const mask = FLAG_BITS[f];
    if (mask === undefined) throw new Leave();
    return all([alive(u), cmp("==", peek(of(u.e, STATUS), mask), k(mask))]);
  };

  /**
   * How far apart two units are as the game measures a range (`units_distance`): the gap between their boxes, each its
   * type's dimensions around its centre, along x and along y, made one length by the game's `xy_length`. 0 when either
   * is none or gone.
   */
  const distance = (a0: Unit, b0: Unit, pre: Stmt[]): NumExpr => {
    if (isNone(a0) || isNone(b0)) return k(0);
    const a = held(a0, pre), b = held(b0, pre);
    const t = fresh("d"), body: Stmt[] = [];
    // (Every side 256 to the right of where it is, so that none of them is below zero.)
    const box = (u: Unit) => {
      const [x, y, ty, left, up, right, down] = ["x", "y", "ty", "l", "u", "r", "b"].map((what) => fresh(what));
      body.push(...[x, y, ty, left, up, right, down].map((id) => dec(id, k(0), 0xffff)));
      body.push(...through(of(u.e, POSITION), (h) => [set(x, h(X.mask, X.shift)), set(y, h(Y.mask, Y.shift))]), ...readInto(ty, u.e, TYPE));
      const at_ = bin("+", k(DIMENSIONS), bin("*", ranged(V(ty), 0, 0xffff), k(2)));
      body.push(...through(at_, (h) => [set(left, h(0xffff)), set(up, h(0xffff0000, 16))]), ...through(bin("+", at_, k(1)), (h) => [set(right, h(0xffff)), set(down, h(0xffff0000, 16))]));
      const w = (id: string) => ranged(V(id), 0, 0xffff);
      return { left: bin("-", bin("+", w(x), k(256)), w(left)), top: bin("-", bin("+", w(y), k(256)), w(up)), right: bin("+", bin("+", w(x), w(right)), k(257)), bottom: bin("+", bin("+", w(y), w(down)), k(257)) };
    };
    const p = box(a), q = box(b);
    const gap = (id: string, from1: NumExpr, to1: NumExpr, from2: NumExpr, to2: NumExpr): Stmt[] => {
      const s = [fresh("s1"), fresh("e1"), fresh("s2"), fresh("e2")];
      const [f1, t1, f2, t2] = s.map((v) => ranged(V(v), 0, 0x20000));
      return [dec(s[0], from1, 0x20000), dec(s[1], to1, 0x20000), dec(s[2], from2, 0x20000), dec(s[3], to2, 0x20000), dec(id, k(0), 0x20000),
        ...when(cmp(">", f1, t2), [set(id, bin("-", f1, t2))], when(cmp(">", f2, t1), [set(id, bin("-", f2, t1))]))];
    };
    const longer = fresh("dl"), shorter = fresh("ds"), swap = fresh("dt");
    body.push(...gap(longer, p.left, p.right, q.left, q.right), ...gap(shorter, p.top, p.bottom, q.top, q.bottom));
    const x = ranged(V(longer), 0, 0x20000), y = ranged(V(shorter), 0, 0x20000);
    // The longer side first, then the game's xy_length: a share of the shorter added once the two are far enough from a line.
    body.push(...when(cmp("<", x, y), [dec(swap, x, 0x20000), set(longer, y), set(shorter, ranged(V(swap), 0, 0x20000))]));
    const y3 = bin("*", y, k(3));
    body.push(set(t, x), ...when(cmp("<", bin(">>>", x, k(2)), y), [
      set(t, bin("+", bin("-", bin("+", bin("-", x, bin(">>>", x, k(4))), bin(">>>", y3, k(3))), bin(">>>", x, k(6))), bin(">>>", y3, k(8)))),
    ]));
    pre.push(dec(t, k(0), 0x20000), ...when(all([present(a), present(b)]), body));
    return ranged(V(t), 0, 0x20000);
  };

  /**
   * The order Die: what kills a unit, as eudplib's `CUnit.die()`. With on.killed() in the map its last attacker is taken
   * back too, or a unit hit before and down to less than a point would be that player's kill. With on.attacked() it has nothing
   * to lose any more, for what was in the air as it was killed to be no hit, and the attacker the pass keeps of it is taken back as well.
   */
  const die = (e: NumExpr): Stmt[] => [poke(of(e, ORDER.dword), k(0), ORDER.mask), ...keptAs(e, ["hp", "shields"], k(0), !!events?.sources.has("killed")), ...(events?.sources.has("killed") ? [poke(of(e, LAST_ATTACKER.dword), k(NOBODY), LAST_ATTACKER.mask)] : [])];
  /**
   * The unit killed as `by` would have in a fight: no hit points, `by` its last attacker, so that on.killed() hears of it
   * — and counted, as the game counts nothing a program kills: a death of its owner's, a kill of `by`'s (its tables have
   * the types up to 227), and one more in the totals the game answers the classes from (`TOTALS`: kills(P1, units.Men)),
   * which it keeps apart. A player's own unit is nobody's kill, as in the game. The kill score is left as it is.
   */
  const killedBy = (e: NumExpr, by: number | NumExpr | undefined, type?: string): Stmt[] => {
    if (by === undefined) return die(e);
    const pre: Stmt[] = [], who = playerOf(by, pre), ow = fresh("ow"), ty = type ?? fresh("ty"), row = fresh("row");
    // (Through the current player: a type's row and its player can come to 13, which in an action is the current player
    // itself, and up to 26 a group of them.)
    const one = (): Stmt => {
      const s = poke(k(CURRENT_PLAYER), k(1)) as Extract<Stmt, { kind: "action" }>;
      return { ...s, record: { ...s.record, modifier: 8 } };
    };
    const count = (table: number, player: NumExpr): Stmt[] => [poke(k(CURRENT), bin("+", bin("+", V(row), player), k(table))), one()];
    /** One more in the totals of the class of its type, of the player who lost it and of the one who killed it. */
    const totals = (): Stmt[] => {
      const group = fresh("tg"), tyv = ranged(V(ty), 0, 227);
      return [
        dec(group, k(0), 0x38),
        ...through(bin("+", k(GROUPS), bin(">>>", tyv, k(2))), (h) => [0, 1, 2, 3].flatMap((r) => when(cmp("==", bin("&", tyv, k(3)), k(r)), [set(group, h((0x38 * 2 ** (8 * r)) >>> 0, 8 * r))]))),
        // (The pointer goes to the first table, then on from table to table: 0, 84 and 156 dwords.)
        ...[[TOTALS[0][1], V(ow)] as const, [TOTALS[0][2], who] as const].flatMap(([table, player]) => [
          poke(k(CURRENT), bin("+", player, k(table))),
          ...TOTALS.flatMap(([bit, lost], i) => [...(i ? [moved(lost - TOTALS[i - 1][1])] : []), ...when(cmp(">=", bin("&", ranged(V(group), 0, 0x38), k(bit)), k(1)), [one()])]),
        ]),
      ];
    };
    const credited = [...(who.kind === "const" ? [] : [cmp("<=", who, k(7))]), cmp("!=", ranged(V(ow), 0, 255), who)];
    return [
      ...pre, dec(ow, k(0), 255), ...readInto(ow, e, OWNER), ...(type ? [] : [dec(ty, k(0), 0xffff), ...readInto(ty, e, TYPE)]),
      ...when(all(credited), [
        poke(of(e, HP), k(0)), ...keptAs(e, ["hp", "shields"], k(0)), poke(of(e, LAST_ATTACKER.dword), who, LAST_ATTACKER.mask), poke(of(e, ORDER.dword), k(0), ORDER.mask),
        ...when(all([cmp("<=", ranged(V(ty), 0, 0xffff), k(227)), cmp("<=", ranged(V(ow), 0, 255), k(11))]), [dec(row, bin("*", ranged(V(ty), 0, 227), k(12)), 2724), ...count(0, V(ow)), ...count(epd(0x5878a4), who), ...totals(), back()]),
      ], die(e)),
    ];
  };
  /**
   * The game's counts of a unit that goes from one player to another, as its own Give Units leaves them (0x49EFA0, by its
   * 0x488BF0 and 0x488D50), the score left as it is: a hallucination and a hull's guns are counted nowhere, and a type past the
   * game's 228 has no place in the tables. A count stops at 0, as the game's do.
   */
  const recounted = (e: NumExpr, from: NumExpr, to: NumExpr): Stmt[] => {
    const [ty, done, flags, none, group, uses, gives, race, slot, inside, ours] = ["ty", "dn", "fl", "no", "gr", "us", "pr", "rc", "sl", "in", "eg"].map((what) => fresh(what));
    const type = ranged(V(ty), 0, 227), is = (id: string, types: readonly number[]) => any(types.map((t) => cmp("==", V(id), k(t)))), yes = (id: string) => cmp(">=", V(id), k(1));
    const has = (bit: number) => cmp(">=", bin("&", ranged(V(group), 0, 255), k(bit)), k(1)), twins = (h: (mask?: number) => NumExpr, then: Stmt[]) => when(cmp(">=", h(0x400), k(1)), then), twice = set(uses, bin("*", ranged(V(uses), 0, 255), k(2)));
    /** A byte of a table with one a type. */
    const byte = (target: string, table: number, of_: NumExpr): Stmt[] => routine("byte", [[bin("+", k(table), bin(">>>", of_, k(2))), 0xffffffff], [bin("&", of_, k(3)), 3]], ([at_, r]) => {
      const v = fresh("v");
      return [dec(v, k(0), 255), ...through(at_, (h) => [0, 1, 2, 3].flatMap((n) => when(cmp("==", r, k(n)), [set(v, h((0xff * 2 ** (8 * n)) >>> 0, 8 * n))]))), { kind: "return", value: V(v), ...at() } as Stmt];
    }, target);
    /** The counts of one of the two, by the current player's pointer, which goes from table to table. */
    const counts = (player: NumExpr, more: boolean): Stmt[] => {
      const here_ = (by: NumExpr): Stmt => { const s = poke(k(CURRENT_PLAYER), by) as Extract<Stmt, { kind: "action" }>; return { ...s, record: { ...s.record, modifier: more ? 8 : 9 } }; };
      const both_ = (apart: number, by: NumExpr, finished: NumExpr = by): Stmt[] => [here_(by), ...when(yes(done), [moved(apart), here_(finished), moved(-apart)])];
      return [
        ...through(bin("+", bin("+", bin("*", type, k(12)), player), k(COUNTED)), () => both_(FINISHED - COUNTED, k(1))),
        ...through(bin("+", player, k(CLASS_COUNTS.men)), () => [
          ...when(has(0x08), both_(FINISHED_CLASS, k(1)), when(yes(ours), [here_(k(1))])), moved(CLASS_COUNTS.buildings - CLASS_COUNTS.men),
          ...when(all([has(0x10), cmp("==", bin("&", ranged(V(group), 0, 255), k(0x08)), k(0))]), both_(FINISHED_CLASS, k(1))), moved(CLASS_COUNTS.factories - CLASS_COUNTS.buildings),
          ...when(has(0x20), both_(FINISHED_CLASS, k(1))),
        ]),
        ...through(bin("+", bin("+", ranged(V(race), 0, 72), player), k(SUPPLY_USED)), () => both_(SUPPLY_PROVIDED - SUPPLY_USED, ranged(V(uses), 0, 510), ranged(V(gives), 0, 255))),
      ];
    };
    return [
      dec(ty, k(0), 0xffff), dec(done, k(0), 1), dec(flags, k(0), 1), dec(none, k(0), 1), dec(group, k(0), 255), dec(uses, k(0), 510), dec(gives, k(0), 255), dec(race, k(0), 72), dec(slot, k(0), 255), dec(inside, k(0), 0xffff), dec(ours, k(0), 1),
      ...readInto(ty, e, TYPE), ...through(of(e, STATUS), (h) => [set(done, h(1)), ...when(cmp(">=", h(0x40000000), k(1)), [set(none, k(1))])]),
      ...when(any([cmp(">=", ranged(V(ty), 0, 0xffff), k(228)), cmp(">=", from, k(12)), cmp(">=", to, k(12))]), [set(none, k(1))]),
      ...when(cmp("==", V(none), k(0)), through(bin("+", k(TYPE_FLAGS), type), (h) => [...when(cmp(">=", h(0x10), k(1)), [set(none, k(1))]), ...twins(h, [set(flags, k(1))])])),
      ...when(cmp("==", V(none), k(0)), [
        ...byte(group, GROUPS, type), ...byte(uses, TYPE_USES, type), ...byte(gives, TYPE_PROVIDES, type), ...when(is(ty, EGGS), [set(ours, k(1))]),
        // (What it is turning into, or what is in the egg: the place of its queue that is under way.)
        ...when(any([cmp("==", V(done), k(0)), yes(ours)]), [
          ...readInto(slot, e, QUEUE_AT),
          ...through(bin("+", of(e, QUEUED_TYPES), bin(">>>", ranged(V(slot), 0, 255), k(1))), (h) => when(cmp("==", bin("&", ranged(V(slot), 0, 255), k(1)), k(0)), [set(inside, h(0xffff))], [set(inside, h(0xffff0000, 16))])),
        ]),
        ...when(has(0x01), when(yes(ours), when(cmp("<=", ranged(V(inside), 0, 0xffff), k(227)), [
          ...byte(uses, TYPE_USES, ranged(V(inside), 0, 227)), ...through(bin("+", k(TYPE_FLAGS), ranged(V(inside), 0, 227)), (h) => twins(h, [twice])),
        ]), when(all([yes(flags), cmp("==", V(done), k(0))]), [twice])),
          when(has(0x02), [set(race, k(TERRAN))], when(has(0x04), [set(race, k(PROTOSS))], [set(uses, k(0)), set(gives, k(0))]))),
        ...when(cmp("==", V(done), k(0)), when(is(inside, BUILDING_MORPHS), [set(done, k(1))])),
        ...counts(from, false), ...counts(to, true),
      ]),
    ];
  };
  /**
   * The script's own write of hit points or shields told to on.attacked()'s watch, for it to be no hit: the frame's pass
   * is over, ahead of every program, so what the place holds and what the watch keeps of it are the value just written.
   * Its trigger is five quarters of the record's distance on (`EVEN_BYTES`).
   */
  const keptAs = (e: NumExpr, name: "hp" | "shields" | ("hp" | "shields")[], value: NumExpr, nobodys = false): Stmt[] => {
    if (!events?.sources.has("attacked")) return [];
    const quarter = fresh("kq"), place = fresh("kp");
    return [dec(quarter, bin(">>>", ranged(bin("-", e, k(UNIT_TABLE)), 0, STRIDE * PLACES), k(2)), (STRIDE / 4) * PLACES), dec(place, bin("+", V(EV_KEPT_FIRST), bin("*", ranged(V(quarter), 0, (STRIDE / 4) * PLACES), k(5)))),
      ...[name].flat().flatMap((n) => [poke(bin("+", V(place), k(keptAt(n))), value, 0xffffff00), poke(bin("+", V(place), k(keptAt(n) + SPARE)), value, 0xff)]),
      ...(nobodys ? [poke(bin("+", V(place), k(keptAt("mark") + SPARE)), k(NOBODY), 0xff)] : [])];
  };

  /** `u.hp = v` and the rest: nothing happens when the unit is none or gone. */
  const write = (s: Extract<Stmt, { kind: "unitWrite" }>, pre: Stmt[]): void => {
    const u0 = unit(s.unit, pre);
    if (s.field === "invincible" || s.field === "hallucinated" || s.field === "speedUpgrade") {
      const mask = FLAG_BITS[s.field]!;
      const [was, on] = inOrder([() => u0, () => fixBool(s.value as BoolExpr, pre)], pre, true) as [Unit, BoolExpr];
      const t = fresh("b");
      pre.push(dec(t, k(0), 1), ...when(on, [set(t, k(1))]));
      if (isNone(was)) return;
      const u = held(was, pre);
      const write_ = (e: NumExpr) => poke(of(e, STATUS), bin("*", ranged(V(t), 0, 1), k(mask)), mask);
      // (A shot is a hallucination's by its guns.)
      pre.push(...when(alive(u), [write_(u.e), ...(s.field === "hallucinated" ? withGuns(u, (g) => [write_(g)]) : [])]));
      return;
    }
    const f = s.field as UnitNumField;
    const top = TOPS[f];
    if (top === undefined) throw new Leave();
    // (The unit first, as it is before the value is worked out: `u.hp = f()`, f giving u another unit.)
    const [was, value] = inOrder([() => u0, () => fix(s.value, pre)], pre, true) as [Unit, NumExpr];
    const v = plain(atMost(value, top), pre, top);
    if (isNone(was)) return;
    const u = held(was, pre);
    const e = u.e;
    let body: Stmt[];
    switch (f) {
      // (Hit points at 0 are a dead unit, so that is what the write makes of it.)
      // (But the guns of a Goliath or a tank, 1/256 of a point: `u.hp -= 1` of each of a player's units leaves them as they are, as damage() does.)
      case "hp": body = when(cmp("==", v, k(0)), v.kind === "const" && v.value ? die(e) : (() => { const ty = fresh("ty"); return [dec(ty, k(0), 0xffff), ...readInto(ty, e, TYPE), ...when(all(GUNS.map((t) => cmp("!=", V(ty), k(t)))), die(e))]; })(), [poke(of(e, HP), bin("*", v, k(256))), ...keptAs(e, "hp", bin("*", v, k(256)))]); break;
      case "shields": body = [poke(of(e, SHIELDS), bin("*", v, k(256))), ...keptAs(e, "shields", bin("*", v, k(256)))]; break;
      case "energy": body = [poke(of(e, ENERGY.dword), bin("*", v, k(2 ** 24)), ENERGY.mask)]; break;
      // (Each of the three cooldowns: the ground weapon's, the air weapon's, the spells'.)
      case "cooldown": { const all_ = (at_: NumExpr) => poke(of(at_, 0x54 >> 2), bin("*", v, k(0x01010100)), 0xffffff00); body = [all_(e), ...withGuns(u, (g) => [all_(g)])]; break; }
      // (The matrix's frames, with 250 points for them to take off — as the Science Vessel's cast gives — or 0 points when the frames are 0.)
      case "matrix": {
        const b = FIELDS.matrix!;
        body = [poke(of(e, b.dword), v, b.mask), ...when(cmp(">=", v, k(1)), [poke(of(e, MATRIX_HP.dword), k(MATRIX_POINTS * 2 ** MATRIX_HP.shift), MATRIX_HP.mask)], [poke(of(e, MATRIX_HP.dword), k(0), MATRIX_HP.mask)])];
        break;
      }
      default: {
        const b = FIELDS[f]!;
        const write_ = (at_: NumExpr) => poke(of(at_, b.dword), b.shift ? bin("*", v, k(2 ** b.shift)) : v, b.mask);
        body = [write_(e), ...(GUNS_TOO.has(f) ? withGuns(u, (g) => [write_(g)]) : [])];
      }
    }
    pre.push(...when(alive(u), body));
  };

  /**
   * `u.cast(…)`, as a routine the casts of a kind share: the spell's order written into the caster with where it is aimed,
   * its state at the start, as a player's command leaves them — where a command would be taken at all, and where the game
   * would not come to harm by it. Left alone are a caster of a type that does not cast (`CAST_ANIMATION` says why), one
   * that is burrowed, loaded or dying, one whose order nothing may interrupt, one whose last spell is paid and on its way
   * (written over, the energy is gone for nothing), one that is at this very cast already (begun again every frame,
   * laying a mine or infesting never gets past its beginning), one without the energy (the game drops the cast, and with it
   * whatever the caster was doing: asked every frame, it would stand there), and a target that is dying or loaded.
   * Everything else is the game's: range, whether the spell takes the target, a caster that is locked down.
   */
  const castAt = (spell: CastSpell, caster: NumExpr, x: NumExpr | null, y: NumExpr | null, target?: NumExpr): Stmt[] => {
    const aimed = target && spell.at !== "spot" ? target : undefined, casters = spell.casters ?? CAST_ANIMATION, edge = spell.at === "ground" ? MINE_EDGE : 0;
    const ordered: [NumExpr, number] = [k(spell.order * 2 ** ORDER.shift), ORDER.mask];
    // (Where the technology's energy is kept: a dword, and which half of it.)
    const costs: [NumExpr, number][] = [[k(CAST_COSTS + (spell.tech >> 1)), 0x3fffffff], [k(spell.tech & 1), 1]];
    const name = `cast.${spell.casters ? spell.casters.join(".") : "any"}.${aimed ? (spell.walks ? "walks" : "unit") : "place"}`;
    const laid = (e: NumExpr, order: NumExpr, cost: NumExpr, half: NumExpr, to: { t: NumExpr } | { x: NumExpr; y: NumExpr }): Stmt[] => {
      const tx = fresh("tx"), ty = fresh("ty"), yes = fresh("yes"), no = fresh("no"), acts = fresh("acts"), held = fresh("held"), same = fresh("same"), ptr = fresh("ptr"), need = fresh("need"), has = fresh("has");
      const X_ = ranged(V(tx), 0, 0xffff), Y_ = ranged(V(ty), 0, 0xffff), up = (n: NumExpr) => ranged(bin("*", n, k(0x10000)), 0, 0xffff0000);
      const is1 = (id: string) => cmp(">=", V(id), k(1)), flag = (id: string) => dec(id, k(0), 1);
      const from = (n: NumExpr, lo: number, hi: number) => (lo === hi ? cmp("==", n, k(lo)) : all([cmp(">=", n, k(lo)), cmp("<=", n, k(hi))]));
      const out: Stmt[] = [];
      if ("t" in to) out.push(dec(tx, k(0), 0xffff), dec(ty, k(0), 0xffff), ...through(of(to.t, POSITION), (h) => [set(tx, h(X.mask, X.shift)), set(ty, h(Y.mask, Y.shift))]), dec(ptr, bin("+", bin("*", to.t, k(4)), k(DEATHS))));
      else {
        // (A point brought inside the map, as the game takes no command outside it: a caster sent there stands at the edge for good.)
        const w = fresh("w"), h_ = fresh("h");
        out.push(dec(tx, to.x), dec(ty, to.y), dec(w, k(0), 0x1ff), dec(h_, k(0), 0x1ff), ...through(k(MAP_TILES), (h) => [set(w, h(0x1ff)), set(h_, h(0x1ff0000, 16))]));
        for (const [at_, tiles] of [[tx, w], [ty, h_]]) {
          const most = fresh("most");
          out.push(dec(most, bin("-", bin("*", V(tiles), k(32)), k(edge || 1))), ...when(cmp(">", V(at_), V(most)), [set(at_, V(most))]), ...(edge ? when(cmp("<", V(at_), k(edge)), [set(at_, k(edge))]) : []));
        }
      }
      const TARGET: NumExpr = "t" in to ? V(ptr) : k(0);
      out.push(dec(has, k(0), 255), dec(need, k(0), 0xffff), ...through(cost, (h) => when(cmp("==", half, k(0)), [set(need, h(0xffff))], [set(need, h(0xffff0000, 16))])));
      out.push(flag(yes), flag(no), flag(acts), flag(held), dec(same, k(0), 2), ...through(of(e, MOVING), (h) => [
        ...when(cmp(">=", h(ACTING), k(1)), [set(acts, k(1))]), moved(ORDER.dword - MOVING),
        ...when(cmp(">=", h(FIRED), k(1)), [set(acts, k(1))]),
        // (Paid and on its way: in state 2 with the animation at it or done. In that state without either, the animation was cut short by a
        // Stasis Field, a Maelstrom or a Lockdown: the caster would stand there for good, and this cast frees it.)
        ...when(any([all([is1(acts), any(ANIMATED_CASTS.map(([a, b]) => from(h(ORDER.mask | ORDER_STATE.mask), 0x20000 + 256 * a, 0x20000 + 256 * b)))]), all([cmp("==", h(ORDER.mask), k(256 * RECALL_ORDER)), cmp(">=", h(ORDER_STATE.mask), k(0x10000))]), cmp("<", h(ORDER.mask), k(0x100))]), [set(no, k(1))]),
        ...when(any(HELD_ORDERS.map((n) => cmp("==", h(ORDER.mask), k(256 * n)))), [set(held, k(1))]),
        ...when(all([cmp("==", h(ORDER.mask), order), cmp("!=", h(ORDER_STATE.mask), k(0x20000))]), [set(same, k("t" in to ? 2 : 1))]), moved(ORDER_PLACE - ORDER.dword),
        ...("t" in to ? [] : when(all([cmp("==", V(same), k(1)), cmp("==", h(0xffff), X_), cmp("==", h(0xffff0000), up(Y_))]), [set(same, k(2))])), moved(ORDER_TARGET - ORDER_PLACE),
        ...when(all([cmp("==", V(same), k(2)), cmp("==", h(), TARGET)]), [set(no, k(1))]), moved(TYPE.dword - ORDER_TARGET),
        ...when(any(runs(casters).map(([a, b]) => from(h(TYPE.mask), a, b))), [set(yes, k(1))]), moved(ENERGY.dword - TYPE.dword),
        // (Whole points: the word is in 256ths, and the price is not.)
        set(has, h(0xff000000, 24)), moved(STATUS - ENERGY.dword),
        ...when(any([cmp(">=", h(TAKES_NO_ORDER), k(1)), all([cmp(">=", h(KEPT_ORDER), k(1)), cmp("==", V(held), k(0))])]), [set(no, k(1))]),
      ]));
      const give: Stmt[] = [poke(of(e, ORDER_PLACE), X_, 0xffff), poke(of(e, ORDER_PLACE), up(Y_), 0xffff0000), poke(of(e, ORDER_TARGET), TARGET), poke(of(e, ORDER.dword), order, (ORDER.mask | ORDER_STATE.mask) >>> 0)];
      // (`HELD_ORDERS`: what would hold on to this order too, for good.)
      give.push(...when(is1(held), [poke(of(e, STATUS), k(0), KEPT_ORDER)]));
      if (spell.walks && "t" in to) {
        // (A target far off that the caster's player does not see: the order ends at once where the caster stands still, and is carried out where it is walking there.
        // Not where it is held fast: it would set out in its Stasis Field. It casts when it is free, or the next cast sends it.)
        const cx = fresh("cx"), cy = fresh("cy"), far = (a: NumExpr, b: string) => [cmp(">", a, bin("+", V(b), k(WALKS_BY_ITSELF))), cmp(">", V(b), bin("+", a, k(WALKS_BY_ITSELF)))];
        give.push(dec(cx, k(0), 0xffff), dec(cy, k(0), 0xffff), ...through(of(e, POSITION), (h) => [set(cx, h(X.mask, X.shift)), set(cy, h(Y.mask, Y.shift))]),
          ...when(all([any([...far(X_, cx), ...far(Y_, cy)]), ...HELD_BY.map((b) => cmp("==", bits(e, b), k(0)))]), [...WALKS_TO.flatMap((at_) => [poke(of(e, at_), X_, 0xffff), poke(of(e, at_), up(Y_), 0xffff0000)]), poke(of(e, MOVING), k(SETS_OUT), SETS_OUT | COMES_TO_A_STOP)]));
      }
      out.push(...when(all([is1(yes), cmp("==", V(no), k(0)), cmp(">=", V(has), V(need)), ...(spell.at === "ground" ? [cmp(">=", bits(e, MINES), k(1))] : [])]), give));
      return out;
    };
    const there = (t: NumExpr) => all([cmp("==", peek(of(t, STATUS), TAKES_NO_ORDER & ~0x10), k(0)), cmp(">=", bits(t, ORDER), k(0x100))]);
    if (aimed) return routine(name, [[caster, UNIT_MOST], ordered, ...costs, [aimed, UNIT_MOST]], ([e, order, cost, half, t]) => when(there(t), laid(e, order, cost, half, { t })));
    const at_ = routine(name, [[caster, UNIT_MOST], ordered, ...costs, [x!, undefined], [y!, undefined]], ([e, order, cost, half, x_, y_]) => laid(e, order, cost, half, { x: x_, y: y_ }));
    return target ? when(there(target), at_) : at_;
  };
  /** The middle of a location where it is then, as `cast()` takes it: half of what its two sides come to, from 0 up. One routine for each way, `side` the left one's place or the top one's. */
  const middleOf = (location: number, side: 0 | 1, pre: Stmt[]): NumExpr => {
    const out = fresh("mid");
    pre.push(...routine("middle", [[k(MRGN + 5 * (location - 1) + side), 0x3fffffff]], ([at_]) => {
      const a = fresh("side"), b = fresh("side");
      const half: NumExpr = { kind: "binary", op: ">>", left: bin("+", V(a), V(b)), right: k(1), ...at() } as NumExpr;
      return [dec(a, k(0)), dec(b, k(0)), ...through(at_, (h) => [set(a, h()), moved(2), set(b, h())]),
        { kind: "return", value: { kind: "intrinsic", name: "max", args: [half, k(0)], ...at() } as NumExpr, ...at() } as Stmt];
    }, out));
    return V(out);
  };

  /** `u.kill()` and the rest: nothing happens when the unit is none or gone. */
  const verb = (s: Extract<Stmt, { kind: "unitDo" }>, pre: Stmt[]): void => {
    const u0 = unit(s.unit, pre);
    const v = s.verb;
    // (The amount is worked out whether or not there is a unit.)
    // (And after the unit it is done to, which it may change: `u.damage(f())`.)
    const aimed = v.do === "gather" || (v.do === "cast" && "target" in v) ? v.target : null, point = v.do === "cast" && "x" in v ? v : null;
    const [was, more, whose] = inOrder([() => u0, () => (v.do === "damage" || v.do === "heal" ? fix(v.amount, pre) : aimed ? unit(aimed, pre) : point ? fix(point.x, pre) : null), () => (point ? fix(point.y, pre) : (v.do === "damage" || v.do === "kill") && typeof v.by === "object" ? fix(v.by, pre) : null)], pre, true) as [Unit, NumExpr | Unit | null, NumExpr | null];
    const amount = v.do === "damage" || v.do === "heal" || point ? plain(more as NumExpr, pre) : null;
    const target = aimed ? held(more as Unit, pre) : null;
    const by = whose ? plain(whose, pre) : v.do === "damage" || v.do === "kill" ? (v.by as number | undefined) : undefined;
    if (isNone(was)) return;
    const u = held(was, pre);
    const e = u.e;
    const body: Stmt[] = [];
    const is = (id: string, types: readonly number[]) => any(types.map((type) => cmp("==", ranged(V(id), 0, 0xffff), k(type))));
    /** Neither burrowed nor loaded: the unit may be handed an order (`TAKES_NO_ORDER`). */
    const free = (): BoolExpr => cmp("==", peek(of(e, STATUS), TAKES_NO_ORDER), k(0));
    switch (v.do) {
      case "kill": body.push(...killedBy(e, by)); break;
      // (The order and its state share a dword: both written at once, the state back to the start.)
      case "stop": {
        const stopped = (at_: NumExpr) => poke(of(at_, ORDER.dword), k(STOP_ORDER * 2 ** ORDER.shift), (ORDER.mask | ORDER_STATE.mask) >>> 0);
        body.push(...when(free(), [stopped(e), ...withGuns(u, (g) => [stopped(g)])]));
        break;
      }
      // (eudplib's `CUnit.remove()`: the unit leaves without dying.)
      case "remove": body.push(poke(of(e, USER_ACTION.dword), k(4 * 2 ** USER_ACTION.shift), USER_ACTION.mask), ...die(e)); break;
      case "locate": {
        const x = fresh("x"), y = fresh("y");
        body.push(dec(x, k(0), 0xffff), dec(y, k(0), 0xffff), ...through(of(e, POSITION), (h) => [set(x, h(X.mask, X.shift)), set(y, h(Y.mask, Y.shift))]), { kind: "centerLocation", location: v.location, x: V(x), y: V(y), ...at() } as Stmt);
        break;
      }
      case "order": {
        // The game's own Order, reaching this unit alone: a scratch location made a box of 4 by 4 around it for the one
        // action, then put back as it was (the Python side's `order`).
        const base = MRGN + 5 * (SCRATCH_LOCATION - 1);
        const kept = [0, 1, 2, 3, 4].map((i) => {
          const t = fresh("loc");
          body.push(dec(t, peek(k(base + i))));
          return t;
        });
        const x = fresh("x"), y = fresh("y"), ty = fresh("ty"), ow = fresh("ow");
        body.push(dec(x, k(0), 0xffff), dec(y, k(0), 0xffff), dec(ty, k(0), 0xffff), dec(ow, k(0), 255));
        body.push(...through(of(e, POSITION), (h) => [set(x, h(X.mask, X.shift)), set(y, h(Y.mask, Y.shift))]), ...readInto(ty, e, TYPE), ...readInto(ow, e, OWNER));
        const box = [bin("-", V(x), k(2)), bin("-", V(y), k(2)), bin("+", V(x), k(2)), bin("+", V(y), k(2)), k(0)];
        box.forEach((value, i) => body.push(poke(k(base + i), value)));
        const record: ActionRecord = { location: SCRATCH_LOCATION, text: 0, wav: 0, time: 0, player: 0, target: v.target, unitId: 0, type: ORDER_ACTION, modifier: ORDERS[v.order], flags: 16, padding: 0, mask: 0 };
        body.push({ kind: "action", record, variables: [{ field: "player", bits: 32, name: "owner", expr: ranged(V(ow), 0, 255) }, { field: "unitId", bits: 16, name: "type", expr: ranged(V(ty), 0, 0xffff) }], ...at() } as Stmt);
        kept.forEach((t, i) => body.push(poke(k(base + i), V(t))));
        break;
      }
      case "give": {
        // eudplib's `CUnit.cgive`: the owner's byte, and the unit taken out of its owner's list and put in the new
        // owner's after its first unit — or as its first, when it has none. (The Python side's `unit_do`.)
        // A hull's guns go with it, after it: left to the old owner they never fire again.
        const who = playerOf(v.to, body);
        const D = DEATHS / 4;
        const ptrOf = (e_: NumExpr): NumExpr => bin("+", bin("*", e_, k(4)), k(DEATHS));
        const given = (e: NumExpr, to: NumExpr): Stmt[] => {
          const was = fresh("ow"), pp = fresh("pp"), np = fresh("np"), hp = fresh("hp"), nn = fresh("nn"), ptr = fresh("ptr"), here_ = k(CURRENT_PLAYER);
          const P = (id: string) => ranged(V(id), 0, 0x3fffffff);
          const isUnit = (id: string) => cmp(">=", P(id), k(IN_TABLE));
          const at_ = (id: string, off: number) => bin("+", P(id), k(off - D));
          return [
            dec(was, k(0), 15), dec(pp, k(0), 0x3fffffff), dec(np, k(0), 0x3fffffff), dec(nn, k(0), 0x3fffffff), dec(ptr, ptrOf(e)),
            ...through(of(e, OWNER.dword), (h) => [set(was, h(0xf)), poke(here_, to, OWNER.mask), moved(PREV_UNIT - OWNER.dword), set(pp, h(POINTER, 2)), moved(NEXT_UNIT - PREV_UNIT), set(np, h(POINTER, 2))]),
            ...when(isUnit(pp), [poke(at_(pp, NEXT_UNIT), bin("*", P(np), k(4)))], [poke(bin("+", k(FIRST_UNIT), ranged(V(was), 0, 15)), bin("*", P(np), k(4)))]),
            ...when(isUnit(np), [poke(at_(np, PREV_UNIT), bin("*", P(pp), k(4)))]),
            dec(hp, peek(bin("+", k(FIRST_UNIT), to), POINTER, 2), 0x3fffffff),
            ...when(isUnit(hp), [
              ...through(at_(hp, NEXT_UNIT), (h) => [set(nn, h(POINTER, 2)), poke(here_, V(ptr))]),
              ...when(isUnit(nn), [poke(at_(nn, PREV_UNIT), V(ptr))]),
            ], [set(hp, k(0)), poke(bin("+", k(FIRST_UNIT), to), V(ptr))]),
            ...through(of(e, PREV_UNIT), () => [poke(here_, bin("*", P(hp), k(4))), moved(NEXT_UNIT - PREV_UNIT), poke(here_, bin("*", P(nn), k(4)))]),
            ...when(cmp("!=", V(was), to), routine("recount", [[e, UNIT_MOST], [V(was), 15], [to, 255]], ([e_, from, next]) => recounted(e_, from, next))),
          ];
        };
        // (One for each player it gives to, where he is known: the player is then written into it.)
        const once = (one: NumExpr) => (who.kind === "const" ? routine(`give${who.value}`, [[one, UNIT_MOST]], ([e]) => given(e, who)) : routine("give", [[one, UNIT_MOST], [who, 255]], ([e, to]) => given(e, to)));
        body.push(
          ...once(e), ...withGuns(u, once),
          { kind: "action", record: FORGET_COUNTS, ...at() } as Stmt,
        );
        break;
      }
      case "gather": {
        // The order's target, its state back to the start and the order itself, as the game's right-click leaves them.
        if (!target || isNone(target)) break;
        const worker = fresh("ty"), aimed = fresh("ty"), order = fresh("order");
        body.push(dec(worker, k(0), 0xffff), dec(aimed, k(0), 0xffff), dec(order, k(0), 255), ...readInto(worker, e, TYPE));
        body.push(...when(all([is(worker, GATHER_WORKERS), free(), alive(target)]), [
          ...readInto(aimed, target.e, TYPE),
          ...GATHER_ORDERS.flatMap((g) => when(is(aimed, g.targets), [set(order, k(g.order))])),
        ]));
        body.push(...when(cmp(">=", ranged(V(order), 0, 255), k(1)), [
          poke(of(e, ORDER_TARGET), bin("+", bin("*", target.e, k(4)), k(DEATHS))),
          poke(of(e, ORDER_STATE.dword), k(0), ORDER_STATE.mask),
          poke(of(e, ORDER.dword), bin("*", ranged(V(order), 0, 255), k(256)), ORDER.mask),
        ]));
        break;
      }
      case "cast": {
        const spell = CASTS.find((c) => c.tech === v.tech);
        if (!spell) break;
        if (point) { body.push(...castAt(spell, e, amount!, by as NumExpr)); break; }
        if ("location" in v) { const x = middleOf(v.location, 0, body), y = middleOf(v.location, 1, body); body.push(...castAt(spell, e, x, y)); break; }
        if (!target || isNone(target)) break;
        const there: Stmt[] = [];
        if (spell.at === "spot") {
          const x = fresh("x"), y = fresh("y");
          there.push(dec(x, k(0), 0xffff), dec(y, k(0), 0xffff), ...through(of(target.e, POSITION), (h) => [set(x, h(X.mask, X.shift)), set(y, h(Y.mask, Y.shift))]), ...castAt(spell, e, V(x), V(y), target.e));
        } else there.push(...castAt(spell, e, null, null, target.e));
        body.push(...when(all([alive(target), ...(spell.notSelf ? [cmp("!=", e, target.e)] : [])]), there));
        break;
      }
      case "damage": case "heal": {
        // Hit points down — at 0 the unit dies — or up to the type's most, in the game's own units (256 to a point).
        const now = fresh("hp"), ty = fresh("ty"), top = fresh("top"), step = fresh("step");
        body.push(dec(now, k(0)), dec(ty, k(0), 0xffff), dec(top, k(0)));
        body.push(...through(of(e, HP), (h) => [set(now, h())]), ...readInto(ty, e, TYPE), ...through(bin("+", k(MAX_HP), ranged(V(ty), 0, 0xffff)), (h) => [set(top, h())]));
        body.push(dec(step, v.percent ? ({ kind: "binary", op: "/", left: bin("*", V(top), amount!), right: k(100), unsigned: true, ...at() } as NumExpr) : bin("*", atMost(amount!, 0xffffff), k(256))));
        // (The guns of a Goliath or a Siege Tank are a unit of their own in the game's table, with 1/256 of a point, and a loop over a
        // player's units has them too: give() has to reach them, or the tank stops firing. Damage does nothing to them: their end is the tank's.)
        if (v.do === "damage") body.push(...when(cmp("<=", V(now), V(step)), when(all(GUNS.map((t) => cmp("!=", V(ty), k(t)))), killedBy(e, by, ty)), [poke(of(e, HP), bin("-", V(now), V(step))), ...keptAs(e, "hp", bin("-", V(now), V(step)))]));
        else {
          const nw = fresh("hp");
          body.push(dec(nw, bin("+", V(now), V(step))), ...when(cmp(">=", V(nw), V(top)), [set(nw, V(top))]), poke(of(e, HP), V(nw)), ...keptAs(e, "hp", V(nw)));
        }
        break;
      }
    }
    pre.push(...when(alive(u), body));
  };

  /**
   * `select(player, units)`: on that player's own computer, the selection becomes the units still there — up to twelve,
   * the rest of its slots emptied (see `reselected`), the panel told — and a Select command of their tags (place + 1, uniqueness byte
   * shifted up 11) is queued to every computer, so the player's orders go to them everywhere; nothing on any other.
   */
  const select = (s: Extract<Stmt, { kind: "select" }>, pre: Stmt[]): void => {
    if (s.player !== CURRENT_PLAYER && (s.player < 0 || s.player > 11)) throw new Leave();
    const who = playerOf(s.player, pre);
    const us = (inOrder(s.units.slice(0, SELECTION_MOST).map((x) => () => unit(x, pre)), pre) as Unit[]).map((u) => held(u, pre)).filter((u) => !isNone(u));
    const ks = us.map((u) => uidOf(u, pre));
    const N = fresh("n"), M = fresh("m"), L = fresh("len"), body: Stmt[] = [dec(N, k(0), SELECTION_MOST), dec(M, k(0), SELECTION_MOST)];
    const n = ranged(V(N), 0, SELECTION_MOST), m = ranged(V(M), 0, SELECTION_MOST);
    const ptrOf = (e: NumExpr): NumExpr => bin("+", bin("*", e, k(4)), k(DEATHS));
    for (const u of us) body.push(...when(alive(u), [poke(bin("+", k(SELECTION), n), ptrOf(u.e)), set(N, bin("+", V(N), k(1)))]));
    /** A byte into the queue, `at` bytes into it. */
    const putByte = (at: NumExpr, value: NumExpr): Stmt[] => {
      const w = fresh("qw"), b = fresh("qb");
      const into = bin("+", k(QUEUE), V(w));
      const byte = (j: number): Stmt[] => [poke(into, j ? bin("*", value, k(2 ** (8 * j))) : value, (0xff * 2 ** (8 * j)) >>> 0)];
      return [dec(w, bin(">>>", at, k(2)), 0x3fffffff), dec(b, bin("&", at, k(3)), 3),
        ...when(cmp("==", V(b), k(0)), byte(0), when(cmp("==", V(b), k(1)), byte(1), when(cmp("==", V(b), k(2)), byte(2), byte(3))))];
    };
    const tags: Stmt[] = [];
    us.forEach((u, j) => {
      const tag = fresh("tag"), slot = fresh("slot");
      tags.push(...when(alive(u), [
        dec(slot, { kind: "binary", op: "/", left: bin("-", u.e, k(UNIT_TABLE)), right: k(STRIDE), unsigned: true, ...at() } as NumExpr, PLACES - 1),
        dec(tag, bin("+", bin("+", V(slot), k(1)), bin("*", ks[j], k(2048))), 0xffff),
        ...putByte(bin("+", bin("+", V(L), k(2)), bin("*", m, k(2))), bin("&", V(tag), k(0xff))),
        ...putByte(bin("+", bin("+", V(L), k(3)), bin("*", m, k(2))), bin(">>>", V(tag), k(8))),
        set(M, bin("+", V(M), k(1))),
      ]));
    });
    body.push(...when(cmp(">=", n, k(1)), [
      ...Array.from({ length: SELECTION_MOST }, (_, i) => when(cmp("<=", n, k(i)), [poke(k(SELECTION + i), k(0))])).flat(),
      poke(k(PANEL), k(1), 0xff),
      ...CHOSEN.slice(0, chosen).flatMap((c, j) => (j < us.length ? when(alive(us[j]), [set(c.e, us[j].e), set(c.k, ks[j])], [set(c.e, k(0))]) : [set(c.e, k(0))])),
      dec(L, peek(k(QUEUED))),
      // (Only when the queue has room for it, as eudplib's QueueGameCommand.)
      ...when(cmp(">=", peek(k(QUEUE_MOST)), ranged(bin("+", bin("+", V(L), k(4)), bin("*", n, k(2))), 0, 0x7fffffff)), [
        ...putByte(V(L), k(SELECT_COMMAND)), ...putByte(bin("+", V(L), k(1)), n),
        ...tags,
        poke(k(QUEUED), bin("+", bin("+", V(L), k(2)), bin("*", n, k(2)))),
      ]),
    ]));
    pre.push(...when(cmp("==", peek(k(LOCAL)), who), body));
  };

  /**
   * Each frame, on every computer, before `unselected` and whatever else reads the selection: a slot that reads 0 and has a unit
   * in the game gets that unit's address. Remastered keeps a 0 written to a slot beside the game and reads it back from then
   * on, whatever the player selects, until a unit's address is written there: after a `select()` of one unit the other eleven
   * slots would read 0 for ever, and the input's send pass would put back a selection without them (played 2027-01-02: a
   * Marine clicked after the chosen Barracks was gone took no order). What the game has in a slot is read in the panel's
   * copy, which the game makes itself; not while the flag says that a new one is to come. The units of a selection stand
   * first in it, so the first slot of the copy without one ends the look.
   */
  const reselected = (): Stmt[] => {
    const shown = (i: number) => cmp(">=", peek(k(SHOWN + i)), k(IN_TABLE * 4));
    const from = (i: number): Stmt[] => [
      ...when(cmp("==", peek(k(SELECTION + i)), k(0)), routine("reselect", [[k(i), SELECTION_MOST - 1]], ([slot]) => {
        const p = fresh("sel"), e = ranged(V(p), 0, UNIT_MOST);
        return [
          dec(p, peek(bin("+", k(SHOWN), slot), POINTER, 2), 0x3fffffff),
          ...when(cmp("<=", V(p), k(IN_TABLE + STRIDE * (PLACES - 1))), [
            set(p, bin("-", V(p), k(DEATHS / 4))),
            ...when(all([cmp(">=", peek(of(e, SPRITE)), k(1)), cmp(">=", bits(e, ORDER), k(0x100))]), [
              poke(bin("+", k(SELECTION), slot), bin("+", bin("*", e, k(4)), k(DEATHS))),
              ...(carrier === undefined ? [] : [set(SELECT_AGAIN, k(1))]),
            ]),
          ]),
        ];
      })),
      ...(i + 1 < SELECTION_MOST ? when(shown(i + 1), from(i + 1)) : []),
    ];
    return when(all([cmp("==", peek(k(PANEL), 0xff), k(0)), shown(0)]), from(0));
  };

  /**
   * Each frame, on every computer: a unit `select()` chose that has died or was taken away leaves this computer's selection,
   * the ones after it move up, and the panel is told. The game does this itself for units the player selected (their sprites
   * are marked), and for what the orders go to; of a written selection it keeps the address, which the next unit made in that
   * place then has. What the player has selected since is only looked through for the one that is gone.
   *
   * A chosen unit that the player has selected by hand since has the game's mark, and is the game's to take out. One that dies in a
   * fight is still there for a frame, its order Die, and the game takes it out in the next one, by its place in the selection. Were it
   * out already, another unit would go in its stead, or the game would break (a place past the end). So it is waited for.
   */
  const unselected = (): Stmt[] => CHOSEN.slice(0, chosen).flatMap((c) => {
    const e = ranged(V(c.e), 0, UNIT_MOST), uid = ranged(V(c.k), 0, 255), marked = fresh("mark");
    return when(cmp(">=", e, k(1)), when({ kind: "not", expr: alive({ e, k: uid, none: true, killed: true }) }, [
      ...routine("marked", [[e, UNIT_MOST], [uid, 255]], ([u, kept]) => {
        const sprite = fresh("spr"), m = fresh("m");
        return [
          dec(m, k(0)), dec(sprite, peek(of(u, SPRITE), POINTER, 2), 0x3fffffff),
          ...when(all([cmp(">=", V(sprite), k(1)), cmp("==", bits(u, UID), ranged(bin("*", kept, k(256)), 0, 0xff00))]), [set(m, peek(bin("-", V(sprite), k(DEATHS / 4 - SPRITE_FLAGS)), SELECTED_MARK))]),
          { kind: "return", value: V(m), ...at() } as Stmt,
        ];
      }, marked),
      ...when(cmp("==", V(marked), k(0)), [...routine("unselect", [[e, UNIT_MOST]], ([gone]) => {
        const P = fresh("gone"), I = fresh("i"), N = fresh("n"), W = fresh("was");
        const i = ranged(V(I), 0, SELECTION_MOST), n = ranged(V(N), 0, SELECTION_MOST);
        const on = (id: string): Stmt => set(id, bin("+", V(id), k(1)));
        return [
          dec(P, bin("+", bin("*", gone, k(4)), k(DEATHS))), dec(I, k(0), SELECTION_MOST), dec(N, k(0), SELECTION_MOST), dec(W, k(0)),
          { kind: "while", cond: cmp("<", i, k(SELECTION_MOST)), body: [
            set(W, peek(bin("+", k(SELECTION), i))),
            ...when(cmp("!=", V(W), V(P)), [...when(cmp("<", n, i), [poke(bin("+", k(SELECTION), n), V(W))]), on(N)]),
            on(I),
          ], ...at() } as Stmt,
          ...when(cmp("<", n, k(SELECTION_MOST)), [
            poke(k(PANEL), k(1), 0xff),
            { kind: "while", cond: cmp("<", n, k(SELECTION_MOST)), body: [poke(bin("+", k(SELECTION), n), k(0)), on(N)], ...at() } as Stmt,
          ]),
        ];
      }), set(c.e, k(0))]),
    ]));
  });

  /** Two units the same unit of the game (and there is one). */
  const same = (a: Unit, b: Unit, pre: Stmt[]): BoolExpr => {
    if (isNone(a) || isNone(b)) return { kind: "const", value: false };
    a = held(a, pre);
    b = held(b, pre);
    const items: BoolExpr[] = [cmp(">=", a.e, k(1)), cmp("==", a.e, b.e)];
    // (The uniqueness bytes: one kept against the other, or against the place's as it is now.)
    if (a.k && b.k) items.push(cmp("==", a.k, b.k));
    else if (a.k || b.k) {
      const [kept, now] = a.k ? [a, b] : [b, a];
      items.push(cmp("==", bits(now.e, UID), ranged(bin("*", kept.k!, k(256)), 0, 0xff00)));
    }
    return all(items);
  };

  // ── calls ──
  /**
   * A call, its parameters and result of units as two numbers each: the call a statement in `pre`, and the unit it gives
   * back when it gives back one.
   */
  const callOf = (c: Call, pre: Stmt[]): Unit | null => {
    const given = inOrder(c.params.map((p) => () => {
      if (p.decl.kind !== "unit") return [fix(p.init, pre)];
      const u = unit(p.init as UnitExpr, pre);
      return [u.e, uidOf(u, pre)];
    }), pre) as NumExpr[][];
    const params: Call["params"] = c.params.flatMap((p, i) => (p.decl.kind !== "unit" ? [{ ...p, init: given[i][0] }]
      : [{ decl: asNumber(p.decl, "e"), init: given[i][0], label: p.label }, { decl: asNumber(p.decl, "k"), init: given[i][1], label: p.label }]));
    const unitResult = c.result?.kind === "unit";
    const res = c.result && unitResult ? { decl: asNumber(c.result.decl, "e"), kind: "number" as const } : c.result;
    // (Inlined, the call's own result is what its `return`s write; called, the function's, copied after.)
    if (c.fn === undefined) results.push(unitResult ? pair(c.result!.decl.id).k : null);
    const body = c.fn === undefined ? stmts(c.body) : c.body;
    if (c.fn === undefined) results.pop();
    const saves = c.saves ? { ...c.saves, vars: c.saves.vars.filter((id) => !loopIds.has(id)).flatMap((id) => (unitIds.has(id) ? [pair(id).e, pair(id).k] : [id])) } : undefined;
    if (unitResult) pre.push(dec(pair(c.result!.decl.id).k, k(0), 255));
    pre.push({ kind: "call", call: { ...c, params, body, ...(res ? { result: res } : {}), ...(saves ? { saves } : {}) }, at: c.at, label: c.label } as Stmt);
    if (!unitResult) return null;
    const r = pair(c.result!.decl.id);
    if (c.fn !== undefined) {
      const f = functions.get(c.fn);
      if (!f?.result) throw new Leave();
      pre.push(set(r.k, V(pair(f.result.decl.id).k)));
    }
    return { e: ranged(V(r.e), 0, UNIT_TABLE + STRIDE * PLACES), k: ranged(V(r.k), 0, 255), none: true, killed: false };
  };

  /** The ids of the program's unit variables, wherever declared. */
  const unitIds = new Set<string>();
  /** Those of them a loop over units goes through: such a loop holds no call that may come back, so a call keeps nothing of it. */
  const loopIds = new Set<string>();
  const collect = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(collect); return; }
    if (!x || typeof x !== "object") return;
    const o = x as { decl?: VarDecl; params?: VarDecl[] };
    if (o.decl && typeof o.decl === "object" && o.decl.kind === "unit") unitIds.add(o.decl.id);
    if ((x as { kind?: string }).kind === "unitLoop") loopIds.add(o.decl!.id);
    for (const v of Object.values(o)) if (v && typeof v === "object") collect(v);
  };
  collect(program);

  /** Whether a call in it keeps a unit of the function it is in around itself (`Call.saves`): two numbers here. */
  const savesUnits = (x: unknown): boolean => {
    if (Array.isArray(x)) return x.some(savesUnits);
    if (!x || typeof x !== "object") return false;
    const o = x as { saves?: { vars: string[] } };
    return !!o.saves?.vars.some((id) => unitIds.has(id)) || Object.values(o).some((v) => v && typeof v === "object" && savesUnits(v));
  };

  // ── expressions ──
  const holds = (x: unknown, kinds: ReadonlySet<string>): boolean => {
    if (Array.isArray(x)) return x.some((y) => holds(y, kinds));
    if (!x || typeof x !== "object") return false;
    return kinds.has((x as { kind?: string }).kind ?? "") || Object.entries(x).some(([key, v]) => key !== "at" && !!v && typeof v === "object" && holds(v, kinds));
  };
  /** What was worked out, in a variable of this pass's: what comes after it may change what it reads. */
  const kept = (x: unknown, pre: Stmt[]): unknown => {
    if (Array.isArray(x)) return x.map((y) => kept(y, pre));
    if (!x || typeof x !== "object") return x;
    const o = x as { kind?: string; id?: string };
    if (o.kind === "const" || (o.kind === "var" && o.id!.startsWith("@u."))) return x;
    if (o.kind !== undefined && isTest(x as BoolExpr)) {
      const t = fresh("was");
      pre.push(dec(t, asOne(x as BoolExpr), 1));
      return cmp(">=", ranged(V(t), 0, 1), k(1));
    }
    // (A variable and a cell of an array, a number's or a boolean's: 0 and 1 are a boolean's own.)
    if (o.kind === "var" || o.kind === "element" || o.kind === "ternary" || (o.kind !== undefined && !isTextExpr(x as TextExpr) && isNumExpr(x as NumExpr))) {
      const t = fresh("was"), r = rangeOf(x as NumExpr);
      pre.push(dec(t, x as NumExpr));
      return r ? ranged(V(t), r[0], r[1]) : V(t);
    }
    return Object.fromEntries(Object.entries(x).map(([key, v]) => [key, key === "at" ? v : kept(v, pre)]));
  };
  /**
   * Several parts worked out as JavaScript does, each before the next: one that a call for a later part could change is kept first.
   * `apart`: the parts are put into statements of their own after this, and a call left standing in a later one counts too. (Where they
   * stay in one expression the emitter keeps them in order itself.) `who.damage(await f())`: another task may give `who` another unit meanwhile.
   */
  const inOrder = (parts: (() => unknown)[], pre: Stmt[], apart = false): unknown[] => {
    const marks: number[] = [];
    const out = parts.map((part) => { const x = part(); marks.push(pre.length); return x; });
    for (let i = out.length - 2; i >= 0; i--) {
      const later = pre.slice(marks[i]), standing = apart && holds(out.slice(i + 1), CALLS);
      if (!standing && (!later.length || !(holds(later, CALLS) || holds(out[i], CALLS)))) continue;
      const first: Stmt[] = [];
      out[i] = kept(out[i], first);
      pre.splice(marks[i], 0, ...first);
    }
    return out;
  };
  /** 1 for a condition that holds, 0 for one that does not. */
  const asOne = (cond: BoolExpr): NumExpr => ({ kind: "ternary", cond, whenTrue: k(1), whenFalse: k(0), range: [0, 1], ...at() }) as unknown as NumExpr;
  /**
   * `a && b`, `a || b`, `a ? b : c` with a unit in what is worked out only sometimes: where that takes a call (which may
   * make a unit) or a walk through the units, it is worked out behind the test, not ahead of the statement.
   */
  const choice = (o: Record<string, unknown> & { kind?: string }, pre: Stmt[]): unknown => {
    if (o.kind === "and" || o.kind === "or") {
      const and = o.kind === "and";
      const parts = (o.items as BoolExpr[]).map((x) => { const own: Stmt[] = []; return { e: fixBool(x, own), own }; });
      // (Or anything at all, after a part that calls: `++i < 3 && us[i].hp > 0` reads the unit once i is counted up.)
      const from = parts.findIndex((x, i) => i > 0 && (holds(x.own, WORK) || (x.own.length > 0 && parts.slice(0, i).some((y) => holds(y.e, CALLS)))));
      const flat = from < 0 ? parts : parts.slice(0, from);
      flat.forEach((x) => pre.push(...x.own));
      if (from < 0) return { ...o, items: parts.map((x) => x.e) };
      const t = fresh("so"), yes = set(t, k(1));
      const rest = (i: number): Stmt[] => {
        const then = i + 1 < parts.length ? rest(i + 1) : and ? [yes] : [];
        return [...parts[i].own, ...(and ? when(parts[i].e, then) : when(parts[i].e, [yes], then))];
      };
      const before = and ? all(flat.map((x) => x.e)) : any(flat.map((x) => x.e));
      pre.push(dec(t, k(0), 1), ...(and ? when(before, rest(from)) : when(before, [yes], rest(from))));
      return cmp(">=", ranged(V(t), 0, 1), k(1));
    }
    const cond = fixBool(o.cond as BoolExpr, pre), a: Stmt[] = [], b: Stmt[] = [];
    const whenTrue = fix(o.whenTrue, a), whenFalse = fix(o.whenFalse, b);
    if (!holds(a, WORK) && !holds(b, WORK) && !(holds(cond, CALLS) && (a.length || b.length))) {
      pre.push(...a, ...b);
      return { ...o, cond, whenTrue, whenFalse };
    }
    if (o.kind === "textTernary") {
      const t = fresh("so"), so = cmp(">=", ranged(V(t), 0, 1), k(1));
      pre.push(dec(t, asOne(cond), 1), ...when(so, a, b));
      return { ...o, cond: so, whenTrue, whenFalse };
    }
    const t = fresh("so"), test = isTest(o.whenTrue as BoolExpr) || isTest(o.whenFalse as BoolExpr);
    const value = (x: unknown) => (isTest(x as BoolExpr) ? asOne(x as BoolExpr) : (x as NumExpr));
    pre.push(dec(t, k(0), test ? 1 : undefined), ...when(cond, [...a, set(t, value(whenTrue))], [...b, set(t, value(whenFalse))]));
    if (test) return cmp(">=", ranged(V(t), 0, 1), k(1));
    const r = rangeOf(o as unknown as NumExpr);
    return r ? ranged(V(t), r[0], r[1]) : V(t);
  };
  /**
   * An expression with what it reads of units as numbers, worked out in `pre` first: a field, a flag, whether a unit is
   * there, two compared, a part kept in an array. A call with units among its parameters or as its result, likewise.
   */
  const fix = (x: unknown, pre: Stmt[]): unknown => {
    if (Array.isArray(x)) return inOrder(x.map((y) => () => fix(y, pre)), pre);
    if (!x || typeof x !== "object") return x;
    const o = x as Record<string, unknown> & { kind?: string };
    switch (o.kind) {
      case "and": case "or": case "ternary": case "textTernary": return choice(o, pre);
      case "unitField": {
        const e = o as unknown as Extract<NumExpr, { kind: "unitField" }>;
        const v = field(unit(e.unit, pre), e.field, pre, e.none ? 255 : 0);
        const r = (e as NumExpr & { range?: readonly [number, number] }).range;
        return r && v.kind === "var" ? ranged(v, r[0], r[1]) : v;
      }
      case "unitPart": {
        const e = o as unknown as Extract<NumExpr, { kind: "unitPart" }>;
        const u = unit(e.unit, pre);
        // (A map of our own keeps a unit as its EPD and its uniqueness byte: the pointer is the EPD, 0 for none.)
        return e.part === "uid" ? ranged(uidOf(u, pre), 0, 255) : u.e;
      }
      case "memoryRead": {
        const e = o as unknown as Extract<NumExpr, { kind: "memoryRead" }>;
        return memoryAt(fix(e.address, pre) as NumExpr, e.width, pre);
      }
      // (A byte or a word at an address that is known beside a number that is: its bits asked where they are, nothing read.)
      case "compare": {
        const e = o as unknown as Extract<BoolExpr, { kind: "compare" }>, r = e.left;
        if (r.kind !== "memoryRead" || r.width === 4 || e.right.kind !== "const" || e.right.value < 0 || e.right.value >= 2 ** (8 * r.width)) break;
        const v = memoryAt(fix(r.address, pre) as NumExpr, r.width, pre);
        const shift = v.kind === "binary" && v.right.kind === "const" ? v.right.value : 0, bare = v.kind === "binary" ? v.left : v;
        return bare.kind === "read" ? cmp(e.op, bare, k((e.right.value * 2 ** shift) >>> 0)) : { ...e, left: v };
      }
      case "unitAlive": return alive(held(unit((o as { unit: UnitExpr }).unit, pre), pre));
      case "unitFlag": { const e = o as unknown as Extract<BoolExpr, { kind: "unitFlag" }>; return flag(unit(e.unit, pre), e.flag, pre); }
      case "unitSame": { const e = o as unknown as Extract<BoolExpr, { kind: "unitSame" }>; const [a, b] = inOrder([() => unit(e.left, pre), () => unit(e.right, pre)], pre) as Unit[]; return same(a, b, pre); }
      case "unitDistance": { const e = o as unknown as Extract<NumExpr, { kind: "unitDistance" }>; const [a, b] = inOrder([() => unit(e.from, pre), () => unit(e.to, pre)], pre) as Unit[]; return distance(a, b, pre); }
      case "selected": {
        // `local.selected` (step 12): the unit in a slot of this computer's selection, re-checked before use as a kept
        // unit is (its uniqueness byte taken when read). The slot holds a pointer, or 0 for none.
        const e = o as unknown as Extract<UnitExpr, { kind: "selected" }>;
        const p = fresh("sel");
        pre.push(dec(p, peek(k(SELECTION + e.index), POINTER, 2), 0x3fffffff), ...when(cmp(">=", V(p), k(IN_TABLE)), [set(p, bin("-", V(p), k(DEATHS / 4)))], [set(p, k(0))]));
        return { e: ranged(V(p), 0, UNIT_TABLE + STRIDE * PLACES), k: null, none: true, killed: true };
      }
    }
    // (A call inside an expression: a statement of its own first when it takes or gives back units.)
    if (o.kind === "call" && o.call && typeof o.call === "object") {
      const c = o.call as Call;
      if (c.params.some((p) => p.decl.kind === "unit" || hasUnits(p.init)) || hasUnits(c.body) || savesUnits(c)) {
        callOf(c, pre);
        if (!c.result) throw new Leave();
        return { kind: "var", id: c.result.decl.id };
      }
    }
    const keys = Object.keys(o), done = inOrder(keys.map((key) => () => (key === "at" || !o[key] || typeof o[key] !== "object" ? o[key] : fix(o[key], pre))), pre);
    return Object.fromEntries(keys.map((key, i) => [key, done[i]]));
  };
  const fixBool = (e: BoolExpr, pre: Stmt[]): BoolExpr => fix(e, pre) as BoolExpr;

  /**
   * A Create Unit of one unit, and the unit it made kept in `made`. The game takes the place at the head of its free list
   * for it: read before the action, once what the action takes is worked out (which may make a unit too), and looked at
   * after. A unit there that lives is the one made. (That the head moved says nothing: of 90 Reavers on one spot 38 took
   * a place and gave it back, there being no room for them.)
   */
  const create = (s: Extract<Stmt, { kind: "action" }>, pre: Stmt[]): void => {
    const variables = s.variables?.map((v) => {
      if (v.expr.kind === "const") return v;
      const t = fresh("arg"), r = rangeOf(v.expr);
      pre.push(dec(t, fix(v.expr, pre) as NumExpr));
      return { ...v, expr: r ? ranged(V(t), r[0], r[1]) : V(t) };
    });
    const p = fresh("new"), e = ranged(V(p), 0, UNIT_TABLE + STRIDE * PLACES), into = pair(s.made!);
    pre.push(dec(p, peek(k(FIRST_FREE_UNIT), POINTER, 2), 0x3fffffff));
    const { made: _, ...action } = s;
    pre.push({ ...action, ...(variables ? { variables } : {}) }, set(into.e, k(0)), set(into.k, k(0)));
    pre.push(...when(cmp(">=", V(p), k(IN_TABLE)), [set(p, bin("-", V(p), k(DEATHS / 4))),
      ...when(all([cmp(">=", peek(of(e, SPRITE)), k(1)), cmp(">=", bits(e, ORDER), k(0x100))]), [set(into.e, e), ...readInto(into.k, e, UID)])]));
  };

  // ── statements ──
  const stmts = (list: Stmt[]): Stmt[] => list.flatMap(stmt);
  const stmt = (s: Stmt): Stmt[] => {
    if (!hasUnits(s) && !savesUnits(s)) return [s];
    const was = here;
    here = s.at ?? here;
    try {
      return rewrite(s);
    } catch (err) {
      if (err instanceof Leave) return [s];
      throw err;
    } finally {
      here = was;
    }
  };
  const rewrite = (s: Stmt): Stmt[] => {
    const pre: Stmt[] = [];
    switch (s.kind) {
      case "declare": case "assignUnit": {
        if (s.kind === "declare" && s.decl.kind !== "unit") break;
        const id = s.kind === "declare" ? s.decl.id : s.target;
        const u = unit((s.kind === "declare" ? s.init : s.value) as UnitExpr, pre);
        const p = pair(id);
        const kv = uidOf(u, pre);
        if (s.kind === "declare") return [...pre, { kind: "declare", decl: asNumber(s.decl, "e"), init: u.e, at: s.at, label: s.label }, { kind: "declare", decl: asNumber(s.decl, "k"), init: kv, at: s.at, label: s.label }];
        return [...pre, { kind: "assign", target: p.e, value: u.e, at: s.at, label: s.label }, { kind: "assign", target: p.k, value: kv, at: s.at, label: s.label }];
      }
      case "unitLoop": {
        if (s.source) return [...pre, ...eventLoop(s)];
        const killed = mayKill(s.body);
        const out = scan(settled(s, pre).filter, pre, (q) => {
          turns.set(s.decl.id, { q, killed, ...(s.filter.type !== undefined && exactType(s.filter.type) ? { type: s.filter.type } : {}) });
          try {
            return stmts(s.body);
          } finally {
            turns.delete(s.decl.id);
          }
        });
        return [...pre, ...out];
      }
      // (A task's call as an inlined call's: a unit among its parameters two numbers, its body rewritten.)
      case "start": {
        callOf(s.call, pre);
        const made = pre.pop() as Extract<Stmt, { kind: "call" }>;
        return [...pre, { ...s, call: made.call }];
      }
      // (The tasks of a Promise.all or a race: each a list of statements of its own.)
      case "parallel": return [{ ...s, branches: s.branches.map(stmts) }];
      case "action": {
        if (s.made !== undefined) { create(s, pre); return pre; }
        const { reread, ...action } = s as typeof s & { reread?: boolean };
        if (!reread) break;
        if (KILLS.has(s.record.type)) return [action, set(EV_SLEW, k(1))];
        // (Of every unit of that type, whoever's and wherever: the frame's pass has been, so what a unit has now is what it starts from.)
        const name = s.record.type === ActionType.ModifyHitPoints ? "hp" : "shields";
        const known = (field: string) => !s.variables?.some((v) => v.field === field), { unitId, player } = s.record;
        const told = scan({ ...(known("unitId") && (exactType(unitId) || GROUP_BITS[unitId] !== undefined) ? { type: unitId } : {}), ...(known("player") && player < 12 ? { owner: player } : {}) }, pre, (q) => keptAs(q, name, peek(of(q, name === "hp" ? HP : SHIELDS))), true);
        return [action, ...pre, ...told];
      }
      case "unitWrite": write(s, pre); return pre;
      case "memoryWrite": {
        const [address, value] = inOrder([() => fix(s.address, pre), () => fix(s.value, pre)], pre) as NumExpr[];
        memoryWrite(address, value, s.width, pre);
        return pre;
      }
      case "unitDo": verb(s, pre); return pre;
      case "select": select(s, pre); return pre;
      case "call": { callOf(s.call, pre); return pre; }
      case "return": {
        const into = results[results.length - 1];
        if (into === undefined || into === null || !s.value) break;
        const u = unit(s.value as UnitExpr, pre);
        const kv = uidOf(u, pre);
        return [...pre, set(into, kv), { ...s, value: u.e }];
      }
      case "while": case "for": {
        const cond = s.cond ? fixBool(s.cond, pre) : undefined;
        const body = stmts(s.body);
        const update = s.kind === "for" ? stmts(s.update) : [];
        if (!pre.length) return [s.kind === "for" ? { ...s, cond, body, update } : { ...s, cond, body }];
        // The test needs statements first: at the top of each turn, before it.
        const leave = when({ kind: "not", expr: cond! }, [brk()]);
        return [s.kind === "for" ? { ...s, cond: undefined, body: [...pre, ...leave, ...body], update } : { ...s, cond: undefined, body: [...pre, ...leave, ...body] }];
      }
      case "do": {
        // (What the texts' pass has the test need is there already.)
        pre.push(...stmts(s.before ?? []));
        const had = pre.length, cond = fixBool(s.cond, pre);
        if (pre.length === had) return [{ ...s, ...(had ? { before: pre } : {}), body: stmts(s.body), cond }];
        // The test needs statements first: at the top of each turn but the first, where a `continue` goes too.
        const again = fresh("again"), { cond: _, before: __, ...rest } = s;
        const test = when(cmp(">=", ranged(V(again), 0, 1), k(1)), [...pre, ...when({ kind: "not", expr: cond }, [brk()])]);
        return [dec(again, k(0), 1), { ...rest, kind: "while", body: [...test, set(again, k(1)), ...stmts(s.body)] } as Stmt];
      }
    }
    // Anything else: its expressions, then its statements.
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(s)) {
      if (key === "at" || !v || typeof v !== "object") out[key] = v;
      else if (isStmtList(v)) out[key] = stmts(v);
      else if (key === "iterations") out[key] = (v as Stmt[][]).map(stmts);
      else if (key === "cases") out[key] = (v as { value: unknown; body: Stmt[] }[]).map((c) => ({ ...c, body: stmts(c.body) }));
      else if (key === "catch" || key === "finally") out[key] = v;
      else out[key] = fix(v, pre);
    }
    return [...pre, out as unknown as Stmt];
  };

  // The functions that are called: units among their parameters and result as two numbers each.
  const rewritten: FuncDecl[] = (program.functions ?? []).map((f) => {
    if (!hasUnits(f)) return f;
    here = f.at;
    const params = f.params.flatMap((p) => (p.kind === "unit" ? [asNumber(p, "e"), asNumber(p, "k")] : [p]));
    const unitResult = f.result?.kind === "unit";
    results.push(unitResult ? pair(f.result!.decl.id).k : null);
    const body = stmts(f.body);
    results.pop();
    return {
      ...f, params,
      ...(f.result ? { result: unitResult ? { decl: asNumber(f.result.decl, "e"), kind: "number" as const } : f.result } : {}),
      body: unitResult ? [dec(pair(f.result!.decl.id).k, k(0), 255), ...body] : body,
    };
  });
  here = program.at;
  const body = stmts(program.body);
  // The map's events pass, and its lists, in the program that lays it out; the lists in every program that reads them.
  const sources = events?.sources ?? new Set<EventSource>();
  here = AT0;
  const passes = [...(events?.lets ? [...reselected(), ...unselected()] : []), ...(events?.pass && sources.size ? pass(sources) : [])];
  const passed = passes.length ? { pass: passes } : {};
  const lists = sources.size ? [MADE, ...(sources.has("attacked") ? [HIT, HIT_WAS] : []), ...(sources.has("died") || sources.has("killed") ? [GONE] : []), ...(sources.has("ordered") ? [TURNED, TURNED_WAS] : []), ...(sources.has("morphed") ? [CHANGED, CHANGED_WAS] : [])] : [];
  const arrays = [...(program.arrays ?? []), ...lists.map((id): ArrayDecl => ({ id, name: "(events)", kind: "number", length: EVENT_CAP, shared: true, at: AT0 }))];
  if (usesMe) body.unshift(dec(ME_ID, peek(k(CURRENT))));
  return { ...program, body, ...(program.functions || routines.size ? { functions: [...rewritten, ...routines.values()] } : {}), ...passed, ...(lists.length ? { arrays } : {}) };
}
