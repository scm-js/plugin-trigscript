/**
 * The world a test is handed when it runs in the lifted game (TrigScript 4, A2): `sim` as the simulator's `TestSim`
 * has it, but every frame is the game's own and every read is the game's memory. It drives a `GameHandle`, which
 * whatever hosts the game supplies (scm-sim's `src/exact/testGame.ts`); nothing here imports the game.
 *
 * What a test does to the world goes through the game's own trigger actions, run between frames as the player's
 * trigger would run them: Create Unit for `place`, and for one unit Kill, Remove, Give or Move with a location
 * centred on it (the last of the map's 255, put back afterwards). A typed line is the game's chat command; a key and
 * the mouse are the local machine's memory, where MSQC reads them.
 *
 * A program's variables (`program()`) are read where the build said they are (`gameVariables.ts`), when it was asked
 * to say. Not in the game yet, and said so when asked: what another player was shown. A program's fault is the red
 * line it prints ("TrigScript: …"), its line not known.
 */
import { ActionType } from "../vendor/triggers";
import { MORPH_ORDERS, NO_UNIT_TYPE, type At } from "./ir";
import { virtualKey } from "./input";
import { programVariables, type VariableMap } from "./gameVariables";
import type { CostLines, GameCostTap, TestCost } from "./gameCost";
import { checkHit, FIRST_TURN, ExpectError, resourceAmount, unitGiven, WORLD, type TestEvent, type TestWorld, type TestWorldLike } from "./testing";
import { TABLE_FIELDS, TABLE_SIZE, UNIT_DIMENSIONS, WEAPON_COLUMNS, type TableField, type TableKind } from "./tables";
import type { SimBounds, SimUnit } from "./world";

/** What a host of the lifted game hands a test (scm-sim's `TestGameHandle`). */
export interface GameHandle {
  readonly m: DataView;
  readonly u8: Uint8Array;
  readonly frame: number;
  readonly localPlayer: number;
  readonly over: boolean;
  step(): void;
  lines(): { frame: number; text: string }[];
  action(record: Uint8Array, player: number): number;
  chat(text: string): void;
  call(address: number, registers: Record<string, number>, args?: number[]): number;
  reset(): void;
  /** What each frame of the map's triggers ran (TrigScript 4, A4), when the host counts it; `reset()` clears it. */
  readonly cost?: GameCostTap;
  /** Where the build's payload ends in the game's memory, when the host knows: with the build's map of triggers, each record's line. */
  readonly payloadEnd?: number;
  /** When the game is one of several copies kept in step, a copy for each of a test's players (scm-sim's `CopyHandle`). */
  readonly copy?: GameCopy;
  /**
   * Told after the test wrote the game's memory itself between frames (a key, the mouse, a scratch location, hit
   * points), when the handle listens: the debugger (A5) keeps every such write, to play the run again to a frame.
   */
  wrote?(address: number, length: number): void;
}

/** One copy of several (TrigScript 4, A3): which, the slot each copy plays, and where they stopped agreeing. */
export interface GameCopy {
  readonly index: number;
  readonly copies: number;
  readonly players: readonly number[];
  readonly desync: Desync | null;
  label: string | null;
  linesOf(slot: number): { frame: number; text: string }[] | null;
}
export interface Desync {
  frame: number;
  /** Each copy's frame, when they were not even at the same one. */
  apart: number[] | null;
  differences: { what: string; values: (number | null)[] }[];
  /** By copy: the lines that wrote what differs in the turn before, and those that read the local machine's own memory. */
  wrote: string[][];
  readLocal: string[][];
  players: number[];
  /** The build's payload, watched: dwords that had come to differ before the split, from which frame, by copy. */
  watched?: { address: number; since: number; values: (number | null)[] }[];
}

/** The script's variables by the address of their cells (`program.name` or `program #k.name`), from the build's map. */
export function variableNames(map: VariableMap | null): Map<number, string> {
  const out = new Map<number, string>();
  for (const p of map?.programs ?? []) {
    const program = p.name ? p.name : `program #${p.index}`;
    for (const v of p.vars) for (const [cell, at] of Object.entries(v.cells)) if (at !== null && at !== undefined) {
      const name = `${v.id.replace(/#\d+$/, "")}${cell === "value" ? "" : ` (${cell})`}`;
      if (v.rowed) for (let k = 0; k < 12; k++) out.set(at + (v.stride ?? 4) * k, `${name} of P${k + 1}, in ${program}`);
      else out.set(at, `${name}, in ${program}`);
    }
    for (const a of p.arrays) if (a.at !== null && a.at !== undefined && !a.dynamic) {
      const cells = a.length * (a.rowed ? 12 : 1);
      const id = a.id.replace(/#\d+$/, "");
      for (let i = 0; i < cells && i < 4096; i++) out.set(a.at + (a.stride ?? 4) * i, `${id}[${a.rowed ? `${Math.floor(i / 12)}] of P${(i % 12) + 1}` : `${i}]`}, in ${program}`);
    }
  }
  return out;
}

/** "12:5" → "line 12"; "lib.ts:3:1" → "lib.ts line 3"; anything else as it is. */
const lineWords = (origin: string) => origin.replace(/(?:^|(?<= ))(?:([^\s:]+):)?(\d+):\d+(?= |$)/g, (_m, file: string | undefined, line: string) => `${file ? `${file} ` : ""}line ${line}`);

/**
 * A desync in words: what differs, where, what each computer's triggers did in the turn before, and which of the
 * script's variables had already come apart (`names`: by the address of their cells).
 */
export function desyncMessage(d: Desync, names: Map<number, string> = new Map()): string {
  const who = (c: number) => `P${d.players[c] + 1}'s computer`;
  if (d.apart) return `the players' games stopped agreeing: they were at different frames (${d.apart.map((f, c) => `${f} at ${who(c)}`).join(", ")})`;
  const first = d.differences[0];
  const what = first ? `${first.what} is ${first.values.map((v, c) => `${v ?? "?"} at ${who(c)}`).join(", ")}` : "their state differs";
  const more = d.differences.length > 1 ? ` (and ${d.differences.length - 1} more)` : "";
  const notes = d.players.map((_, c) => {
    const said = [...d.wrote[c] ?? [], ...d.readLocal[c] ?? []].map(lineWords);
    return said.length ? ` At ${who(c)}: ${said.slice(0, 4).join("; ")}.` : "";
  }).join("");
  const known = (d.watched ?? []).filter((w) => names.has(w.address));
  const theirs = (d.watched ?? []).length - known.length;
  const before = known.length
    ? ` Before that, the script's ${known.slice(0, 3).map((w) => `${names.get(w.address)} from frame ${w.since} (${w.values.map((v, c) => `${v ?? "?"} at ${who(c)}`).join(", ")})`).join("; ")}${known.length > 3 ? ` and ${known.length - 3} more` : ""} had come apart.`
    : "";
  const own = theirs ? ` (${theirs} of the build's own cells differed too; some are each computer's own on purpose.)` : "";
  return `the players' games stopped agreeing at frame ${d.frame}: ${what}${more}.${notes}${before}${own}`;
}

// 1.16.1's addresses, which Remastered's emulation keeps.
/** units.dat's group flags, and the bits of Men, Buildings and Factories in them. */
/** The totals of units lost and of units killed, a dword a player: men, buildings, factories. */
const LOST = [0x581e74, 0x581fc4, 0x5820e4], KILLED = [0x581ea4, 0x581ff4, 0x582114];
/** The players, 36 bytes each (+8 what plays there, +10 the force), and who has whom as an ally, 12 bytes a player. */
const PLAYERS = 0x57eee0, ALLIANCES = 0x58d634;
const GROUPS = 0x6637a0, CLASS_BITS = [0x08, 0x10, 0x20];
const UNITS = 0x59cca8, UNIT_BYTES = 336, UNIT_COUNT = 1700, FIRST_UNIT = 0x628430;
const ORE = 0x57f0f0, GAS = 0x57f120, DEATHS = 0x58a364, KILLS = 0x5878a4, SWITCHES = 0x58dc40, LOCATIONS = 0x58dc60;
/** The fog of war's tiles (a pointer) and the map's size in tiles. */
const TILES = 0x6d1260, MAP_WIDTH = 0x57f1d4;
const MAX_HP = 0x662350, MAX_SHIELDS = 0x660e00, KEYS = 0x596a18, BUTTONS = 0x6cddc0, MOUSE = 0x6cddc4, SCREEN_X = 0x62848c, SCREEN_Y = 0x6284a8, SELECTION = 0x6284b8, PANEL_TOLD = 0x59723c;
const SCRATCH = 255, SCRATCH_TO = 254;
/** The routine a unit that dies in the game goes through to be counted: its owner's death, the killer's kill (0x488AF0). */
const COUNT_DEATH = 0x488af0;
/** Whether a unit type has shields, a byte a type (units.dat). */
const SHIELDED = 0x6647b0;
/** The routine a hit goes through, a weapon that ignores armour (Psionic Storm), and that damage type's row of the table by size. */
const HIT = 0x479930, IGNORES_ARMOUR = 84, DAMAGE_ROW = 0x515b88 + 4 * 20, UNIT_SIZE = 0x662180;
const BUTTON_BITS = { left: 2, right: 8, middle: 32 } as const;
/** The two flags of a unit (+0xDC) the build gives those that carry the players' input: they stack, and never collide. */
const PASSES_ALL = 0xa00000;
const FRAMES_PER_SECOND = 24, UNTIL_FRAMES = 2400;

/** The frame from which the game's own locations are the map's (a build through eudplib kept them scrambled until its start put them right; a map of our own has them right from the start, and the frame is kept). */
export const LOCATIONS_READY = 2;

function readLocation(game: GameHandle, n: number): SimBounds | undefined {
  const m = game.m, at = LOCATIONS + 20 * (n - 1);
  const b = { left: m.getUint32(at, true), top: m.getUint32(at + 4, true), right: m.getUint32(at + 8, true), bottom: m.getUint32(at + 12, true) };
  return b.right > b.left || b.bottom > b.top ? b : undefined;
}

/**
 * The map's locations as the game holds them once the build's start has run: played to `LOCATIONS_READY` and put
 * back to frame 0. For `GameSim`'s `locations`, and for the simulator's world of the same map.
 */
export function readLocations(game: GameHandle): Record<number, SimBounds> {
  game.reset();
  while (game.frame < LOCATIONS_READY && !game.over) game.step();
  const out: Record<number, SimBounds> = {};
  for (let n = 1; n <= 255; n++) { const b = readLocation(game, n); if (b) out[n] = b; }
  game.reset();
  return out;
}

/** Each unit type's hit points, shields and size as the game's tables have them: the simulator's `unitStats` for the same map. */
export function readUnitStats(game: GameHandle): NonNullable<TestWorld["unitStats"]> {
  const out: NonNullable<TestWorld["unitStats"]> = {};
  const size = (type: number, side: number) => game.m.getUint16(UNIT_DIMENSIONS + 8 * type + 2 * side, true);
  for (let t = 0; t < 228; t++) out[t] = { hp: Math.floor(game.m.getInt32(MAX_HP + 4 * t, true) / 256), shields: game.m.getUint16(MAX_SHIELDS + 2 * t, true), shielded: game.u8[SHIELDED + t] !== 0, size: [size(t, 0), size(t, 1), size(t, 2), size(t, 3)] };
  return out;
}

/** The game's tables as the map starts with them, in the script's units: the simulator's `tables` for the same map. */
export function readTables(game: GameHandle): Record<string, number[]> {
  const { m, u8 } = game, out: Record<string, number[]> = {};
  const at = (a: number, width: 1 | 2 | 4 | "bit", bit = 0) => (width === 1 ? u8[a] : width === 2 ? m.getUint16(a, true) : width === 4 ? m.getUint32(a, true) : (m.getUint32(a, true) >>> bit) & 1);
  const list = (n: number, of: (i: number) => number) => Array.from({ length: n }, (_, i) => of(i));
  for (const [kind, fields] of Object.entries(TABLE_FIELDS) as [TableKind, TableField[]][]) for (const f of fields) {
    if (f.keyed || f.writeOnly) continue;
    out[`${kind}.${f.name}`] = list(TABLE_SIZE[kind], (i) => at(f.base + f.stride * i, f.width, f.bit) / (f.scale ?? 1));
  }
  for (const c of WEAPON_COLUMNS) out[`weapon.${c.name}`] = list(TABLE_SIZE.weapon, (i) => at(c.base + c.width * i, c.width));
  return out;
}

/**
 * A line as a player reads it: the game's colour codes and the build's padding (carriage returns) taken out, and its bytes, which
 * the host hands over a character each, read as the UTF-8 a script's texts are in. A line that is not (a map's own in an
 * older encoding) stays as it was; the game cuts a long line at a byte, which may leave a part of a character at its end.
 */
const clean = (line: string) => {
  const text = line.replace(/[\x01-\x1f]/g, "");
  if (!/[\x80-\xff]/.test(text) || /[^\x00-\xff]/.test(text)) return text;
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  for (let cut = 0; cut < 4 && cut < bytes.length; cut++) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytes.length - cut)); } catch { /* a part of a character less */ }
  }
  return text;
};

/** A unit as the game holds it: every property read from its slot while it is the same unit, its last value after. */
class GameUnit implements SimUnit {
  readonly slot: number;
  readonly uid: number;
  private readonly at: number;
  private last: Partial<SimUnit> = {};
  private readonly game: GameHandle;
  private readonly unitOf: (slot: number) => SimUnit;
  constructor(game: GameHandle, slot: number, unitOf: (slot: number) => SimUnit) {
    this.game = game;
    this.unitOf = unitOf;
    this.slot = slot;
    this.at = UNITS + UNIT_BYTES * slot;
    this.uid = game.u8[this.at + 0xa5];
  }
  get alive(): boolean {
    const { m, u8 } = this.game;
    return u8[this.at + 0xa5] === this.uid && m.getUint32(this.at + 0x0c, true) !== 0 && u8[this.at + 0x4d] !== 0;
  }
  /** A hit killed it: what is read of it from now on is a unit with no hit points. */
  struckDown(): void { this.last.hp = 0; if (this.maxShields) this.last.shields = Math.floor(this.game.m.getInt32(this.at + 0x60, true) / 256); }
  private read<K extends keyof SimUnit>(key: K, f: () => SimUnit[K]): SimUnit[K] {
    if (this.alive) (this.last as Record<string, unknown>)[key] = f();
    return (this.last[key] ?? 0) as SimUnit[K];
  }
  private get m() { return this.game.m; }
  private flag(bit: number): boolean { return (this.m.getUint32(this.at + 0xdc, true) & bit) !== 0; }
  get type() { return this.read("type", () => this.m.getUint16(this.at + 0x64, true)); }
  get owner() { return this.read("owner", () => this.game.u8[this.at + 0x4c]); }
  get x() { return this.read("x", () => this.m.getInt16(this.at + 0x28, true)); }
  get y() { return this.read("y", () => this.m.getInt16(this.at + 0x2a, true)); }
  get hp() { return this.read("hp", () => Math.ceil(this.m.getInt32(this.at + 0x08, true) / 256)); }
  set hp(v: number) { if (this.alive) { this.m.setInt32(this.at + 0x08, Math.max(0, v) * 256, true); this.game.wrote?.(this.at + 0x08, 4); } }
  get maxHp() { return Math.floor(this.m.getInt32(MAX_HP + 4 * this.type, true) / 256); }
  /** Whether the type has shields: the cells of one without hold 100 all the same. */
  private get shielded(): boolean { return this.game.u8[SHIELDED + this.type] !== 0; }
  get shields() { return this.read("shields", () => (this.shielded ? Math.floor(this.m.getInt32(this.at + 0x60, true) / 256) : 0)); }
  get maxShields() { return this.shielded ? this.m.getUint16(MAX_SHIELDS + 2 * this.type, true) : 0; }
  get energy() { return this.read("energy", () => Math.floor(this.m.getUint16(this.at + 0xa2, true) / 256)); }
  get kills() { return this.read("kills", () => this.game.u8[this.at + 0x8f]); }
  get orderId() { return this.read("orderId", () => this.game.u8[this.at + 0x4d]); }
  get cooldown() { return this.read("cooldown", () => this.game.u8[this.at + 0x55]); }
  get resources() { return this.read("resources", () => this.m.getUint16(this.at + 0xd0, true)); }
  get invincible() { return this.read("invincible", () => this.flag(0x04000000)); }
  get cloaked() { return this.read("cloaked", () => this.flag(0x00000300)); }
  get burrowed() { return this.read("burrowed", () => this.flag(0x00000010)); }
  get hallucinated() { return this.read("hallucinated", () => this.flag(0x40000000)); }
  get buildTime() { return this.read("buildTime", () => this.m.getUint16(this.at + 0xac, true)); }
  get rank() { return this.read("rank", () => this.game.u8[this.at + 0x8e]); }
  get matrix() { return this.read("matrix", () => this.game.u8[this.at + 0x114]); }
  get speed() { return this.read("speed", () => this.m.getInt32(this.at + 0x38, true)); }
  get speedUpgrade() { return this.read("speedUpgrade", () => this.flag(0x10000000)); }
  get hasTarget() { return this.read("hasTarget", () => this.m.getUint32(this.at + 0x5c, true) !== 0); }
  get inTransport() { return this.read("inTransport", () => this.flag(0x00000040)); }
  /** The unit the order is aimed at: the pointer `hasTarget` reads, to a slot of the unit table. None once this unit is gone. */
  get orderTarget(): SimUnit | undefined {
    if (!this.alive) return undefined;
    return this.pointed(0x5c);
  }
  /** The unit it was last sent toward: the movement's own target unit, which the game keeps when the order ends. */
  get moveTarget(): SimUnit | undefined {
    if (!this.alive) return undefined;
    return this.pointed(0x14);
  }
  /** The unit a pointer of this one's record names, when it is one of the table's and on the map. */
  private pointed(offset: number): SimUnit | undefined {
    const slot = (this.m.getUint32(this.at + offset, true) - UNITS) / UNIT_BYTES;
    if (!Number.isInteger(slot) || slot < 0 || slot >= UNIT_COUNT) return undefined;
    const target = this.unitOf(slot);
    return target.alive ? target : undefined;
  }
  get orderTargetX() { return this.read("orderTargetX", () => this.m.getUint16(this.at + 0x58, true)); }
  get orderTargetY() { return this.read("orderTargetY", () => this.m.getUint16(this.at + 0x5a, true)); }
  get orderState() { return this.read("orderState", () => this.game.u8[this.at + 0x4e]); }
  get queuedOrders() { return this.read("queuedOrders", () => this.game.u8[this.at + 0x84]); }
  get morphingInto() { return this.read("morphingInto", () => (MORPH_ORDERS.includes(this.game.u8[this.at + 0x4d]) ? this.m.getUint16(this.at + 0x98, true) : NO_UNIT_TYPE)); }
  get mines() { return this.type === 2 || this.type === 19 ? this.read("mines", () => this.game.u8[this.at + 0xc0]) : undefined; }
  get opticalFlare() { return this.read("opticalFlare", () => this.game.u8[this.at + 0x123] !== 0); }
  get acidSpores() { return this.read("acidSpores", () => this.game.u8[this.at + 0x126]); }
  // Not read from the game yet: the spell timers and whether the unit is under attack.
  stim = 0; ensnare = 0; plague = 0; lockdown = 0; maelstrom = 0; irradiate = 0; stasis = 0;
  /** The attack-notify timer (+0x87) running: a unit of the player at this computer was hurt near this one a while ago. */
  get underAttack() { return this.read("underAttack", () => this.game.u8[this.at + 0x87] !== 0); }
}

export class GameSim implements TestWorldLike {
  readonly [WORLD] = true as const;
  faultsExpected = false;
  private shown: { frame: number; text: string }[] = [];
  private readonly units_ = new Map<number, GameUnit>();
  private readonly game: GameHandle;
  private readonly known: Record<number, SimBounds>;
  private readonly variables: VariableMap | null;
  private readonly costLines: CostLines | null;

  /**
   * `locations`: the map's locations as the script means them. A build through eudplib kept them scrambled until its
   * first frames put them right (frame 2 on a probe's map), so a test that acts at frame 0 takes them from elsewhere
   * (`readLocations`); from then on the game's own are read. `variables`: where the build put each program's
   * variables, for `program()`.
   */
  constructor(game: GameHandle, options: { locations?: Record<number, SimBounds>; variables?: VariableMap | null; test?: { id: string; players?: number[] }; costLines?: CostLines | null } = {}) {
    this.game = game;
    this.costLines = options.costLines ?? null;
    this.known = options.locations ?? {};
    this.variables = options.variables ?? null;
    if (game.copy) {
      game.copy.label = options.test?.id ?? null;
      for (const p of game.copy.players) if (p !== game.localPlayer) this.shownBy.set(p, []);
    }
    game.reset();
    this.take();
  }

  /** In a test of several players: what each other player's computer showed, by slot. */
  private readonly shownBy = new Map<number, { frame: number; text: string }[]>();
  private take(): void {
    for (const l of this.game.lines()) this.shown.push(l);
    for (const [p, list] of this.shownBy) for (const l of this.game.copy!.linesOf(p) ?? []) list.push(l);
  }
  /** The copies stopped agreeing: the test fails here, at every computer alike. */
  private checkStep(): void {
    const d = this.game.copy?.desync;
    if (d) throw new ExpectError(desyncMessage(d, this.names ??= variableNames(this.variables)));
  }
  private names: Map<number, string> | null = null;
  private record(type: number, fields: { location?: number; player?: number; number?: number; unit?: number; count?: number }): Uint8Array {
    const r = new Uint8Array(32), v = new DataView(r.buffer);
    v.setUint32(0x00, fields.location ?? 0, true);
    v.setUint32(0x10, fields.player ?? 0, true);
    v.setUint32(0x14, fields.number ?? 0, true);
    v.setUint16(0x18, fields.unit ?? 0, true);
    r[0x1a] = type;
    r[0x1b] = fields.count ?? 0;
    r[0x1c] = 0x04; // (always display: the flag every action the editor writes carries)
    return r;
  }
  private act(record: Uint8Array, player: number): void { this.game.action(record, player); this.take(); }

  get frame(): number { return this.game.frame; }
  seed(_n: number): this { return this; }
  /** What the test's frames cost in the game, by line; null when the host does not count it or the build gave no map of triggers. */
  cost(): TestCost | null { return this.costLines && this.game.cost ? this.costLines.read(this.game.cost) : null; }

  /* ── time ── */

  frames(n = 1): this {
    for (let i = 0; i < n && !this.game.over; i++) {
      if (i === n - 1) this.there = new Set([...this.slots()].map((s) => this.unit(s)));
      this.game.step(); this.take(); this.releaseKeys(); this.checkStep();
    }
    return this;
  }
  /** The units that were on the map before the last frame: those the script has seen (`checkHit`). */
  private there: ReadonlySet<SimUnit> = new Set();
  seconds(n: number): this { return this.frames(Math.round(n * FRAMES_PER_SECOND)); }
  until(done: () => unknown, most = UNTIL_FRAMES): this {
    for (let i = 0; ; i++) {
      if (done()) return this;
      if (i >= most) throw new ExpectError(`until: still not true after ${most} frames`);
      this.frames(1);
    }
  }

  /* ── what the test does to the world ── */

  private slots(): Set<number> {
    const out = new Set<number>(), m = this.game.m;
    for (let p = m.getUint32(FIRST_UNIT, true), guard = 0; p && guard < UNIT_COUNT; p = m.getUint32(p + 0x04, true), guard++) out.add((p - UNITS) / UNIT_BYTES);
    return out;
  }
  private unit(slot: number): GameUnit {
    const u8 = this.game.u8, uid = u8[UNITS + UNIT_BYTES * slot + 0xa5];
    const was = this.units_.get(slot);
    if (was && was.uid === uid) return was;
    const u = new GameUnit(this.game, slot, (other) => this.unit(other));
    this.units_.set(slot, u);
    return u;
  }

  /**
   * `run(location)` with a scratch location set to `b` — its four sides, and its elevation flags cleared (a flag
   * left set keeps the units of that elevation out of it, and at frame 0 a build through eudplib left scrambled bits there) — then
   * put back as it was, all twenty bytes.
   */
  private scratch<T>(n: number, b: SimBounds, run: (location: number) => T): T {
    const u8 = this.game.u8, m = this.game.m, at = LOCATIONS + 20 * (n - 1), was = u8.slice(at, at + 20);
    [b.left, b.top, b.right, b.bottom].forEach((v, i) => m.setUint32(at + 4 * i, Math.max(0, v), true));
    m.setUint16(at + 0x12, 0, true);
    this.game.wrote?.(at, 20);
    try { return run(n); } finally { u8.set(was, at); this.game.wrote?.(at, 20); }
  }
  private within255<T>(b: SimBounds, run: (location: number) => T): T { return this.scratch(SCRATCH, b, run); }
  place(player: number, type: number, at: number, n = 1): SimUnit[] {
    const where = this.location(at);
    if (!where) throw new ExpectError(`place: there is no location ${at}`);
    const before = this.slots();
    this.within255(where, (loc) => this.act(this.record(ActionType.CreateUnit, { location: loc, player, unit: type, count: Math.min(255, n) }), player));
    // In the order they were made, as the simulator gives them: the game puts a new unit second in its list, right after the one that is first.
    const made = [...this.slots()].filter((s) => !before.has(s)), first = before.size ? [] : made.splice(0, 1);
    return [...first, ...made.reverse()].map((s) => this.unit(s)).filter((u) => u.type === type && u.owner === player);
  }
  /** One unit, by the scratch location centred on it for one action. */
  private onOne(unit: SimUnit, run: (location: number) => void): this {
    if (unit.alive) this.within255({ left: unit.x - 1, top: unit.y - 1, right: unit.x + 1, bottom: unit.y + 1 }, run);
    return this;
  }
  /**
   * What a fight is in a test, as `TestSim` has it: the unit dies and counts as its owner's death, and as a kill of
   * `by`'s. The game's Kill Unit counts nothing (only a death in a fight does), so the game's own routine that counts
   * one is called first, the unit and the killer handed to it as the game hands them, then the unit is killed.
   */
  kill(unit: SimUnit, by?: number): this {
    unitGiven(unit, "kill");
    if (!unit.alive) return this;
    this.game.call(COUNT_DEATH, { edi: UNITS + UNIT_BYTES * unit.slot, edx: by ?? unit.owner, ecx: 0 });
    // A killer named is a death in a fight, as the game leaves one behind: no hit points, and the killer the last player
    // whose attack hurt the unit (+0x90), which is what on.killed() reads.
    if (by !== undefined) {
      const at = UNITS + UNIT_BYTES * unit.slot;
      // (A unit killed by its own player keeps no attacker: the game records none for friendly fire.)
      this.game.m.setInt32(at + 0x08, 0, true); if (by !== unit.owner) this.game.u8[at + 0x90] = by;
      this.game.wrote?.(at + 0x08, 4); this.game.wrote?.(at + 0x90, 1);
      // (And no shields, of a type that has them: what on.attacked() says it lost is all it had.)
      if (this.game.u8[SHIELDED + unit.type]) { this.game.m.setInt32(at + 0x60, 0, true); this.game.wrote?.(at + 0x60, 4); }
    }
    return this.onOne(unit, (loc) => this.act(this.record(ActionType.KillUnitAt, { location: loc, player: unit.owner, unit: unit.type, count: 1 }), unit.owner));
  }
  /**
   * A hit as the game lands one: its own routine for it (0x479930: the unit in edi, the damage in 256ths in eax; the weapon,
   * what the damage is divided by, a direction, the attacking unit, its player), with a weapon that ignores armour and with
   * that weapon's cell of the damage table at 100 % for the call. No attacking unit, so nobody answers it; the player is
   * written where an attack leaves it (+0x90), but for one of the unit's own, as the game does.
   */
  hit(unit: SimUnit, amount: number, options: { by?: number } = {}): this {
    unitGiven(unit, "hit");
    if (!unit.alive) return this;
    checkHit(amount, options.by, this.game.frame >= FIRST_TURN && this.there.has(unit));
    const { m, u8 } = this.game, at = UNITS + UNIT_BYTES * unit.slot, by = options.by;
    const cell = DAMAGE_ROW + 4 * u8[UNIT_SIZE + unit.type], was = m.getUint32(cell, true);
    if (by !== undefined && by !== unit.owner && !unit.invincible) { u8[at + 0x90] = by; this.game.wrote?.(at + 0x90, 1); }
    m.setUint32(cell, 256, true); this.game.wrote?.(cell, 4);
    this.game.call(HIT, { edi: at, eax: Math.round(amount * 256) }, [IGNORES_ARMOUR, 1, 0, 0, by ?? unit.owner]);
    m.setUint32(cell, was, true); this.game.wrote?.(cell, 4);
    if (m.getInt32(at + 0x08, true) <= 0 && unit instanceof GameUnit) unit.struckDown();
    return this;
  }
  remove(unit: SimUnit): this {
    unitGiven(unit, "remove");
    return this.onOne(unit, (loc) => this.act(this.record(ActionType.RemoveUnitAt, { location: loc, player: unit.owner, unit: unit.type, count: 1 }), unit.owner));
  }
  noRoom(): this { throw new ExpectError("noRoom: the lifted game decides for itself whether a unit fits; fill the place with units, or test it in the simulator."); }
  morph(): this { throw new ExpectError("morph: the lifted game turns a unit into another type only through a player's command, which a test cannot give yet; test on.morphed() in the simulator."); }
  give(unit: SimUnit, to: number): this {
    unitGiven(unit, "give");
    return this.onOne(unit, (loc) => this.act(this.record(ActionType.GiveUnits, { location: loc, player: unit.owner, number: to, unit: unit.type, count: 1 }), unit.owner));
  }
  move(unit: SimUnit, to: number | { x: number; y: number }): this {
    unitGiven(unit, "move");
    // (The destination through a second scratch location, so that a location still scrambled at frame 0 is not used.)
    const b = typeof to === "number" ? this.location(to) : { left: to.x, top: to.y, right: to.x, bottom: to.y };
    if (!b) throw new ExpectError(`move: there is no location ${String(to)}`);
    return this.scratch(SCRATCH_TO, b, (dest) => this.onOne(unit, (loc) => this.act(this.record(ActionType.MoveUnit, { location: loc, player: unit.owner, number: dest, unit: unit.type, count: 1 }), unit.owner)));
  }

  setResources(player: number, amount: number, resource: "ore" | "gas"): this {
    const n = resourceAmount(amount, resource);
    for (const p of this.owners(player)) { const at = (resource === "ore" ? ORE : GAS) + 4 * p; this.game.m.setUint32(at, n, true); this.game.wrote?.(at, 4); }
    return this;
  }

  /* ── what the players do: at their own computer ── */

  private held: number[] = [];
  /**
   * Whether what `player` does is done here. One game: only the player at this computer can act. Copies of a game
   * (a test's `players`): each player acts at their own copy, and no player named is the first of them.
   */
  private local(player: number | undefined, what: string): boolean {
    const copy = this.game.copy;
    if (!copy) {
      if (player !== undefined && player !== this.game.localPlayer) throw new ExpectError(`${what}: in the game only the player at this computer (P${this.game.localPlayer + 1}) can do it; a test of several players says so: test(…, { players: [P1, P${player + 1}] }, …)`);
      return true;
    }
    const who = player ?? copy.players[0];
    if (!copy.players.includes(who)) throw new ExpectError(`${what}: P${who + 1} is not one of this test's players (${copy.players.map((p) => `P${p + 1}`).join(", ")})`);
    return who === this.game.localPlayer;
  }
  /** A key down for one frame, as a press is (MSQC sees it down, then up). */
  press(key: string, player?: number): this { const k = virtualKey(key); if (k === null) throw new ExpectError(`press: "${key}" is not a key the game reports`); if (!this.local(player, "press")) return this; this.game.u8[KEYS + k] = 1; this.game.wrote?.(KEYS + k, 1); this.held.push(k); return this; }
  click(button: "left" | "right" | "middle" = "left", player?: number): this {
    if (!this.local(player, "click")) return this;
    const m = this.game.m;
    m.setUint32(BUTTONS, m.getUint32(BUTTONS, true) | BUTTON_BITS[button], true);
    this.game.wrote?.(BUTTONS, 4);
    this.held.push(-BUTTON_BITS[button]);
    return this;
  }
  private releaseKeys(): void {
    if (!this.held.length) return;
    const m = this.game.m;
    for (const k of this.held.splice(0)) {
      if (k >= 0) { this.game.u8[KEYS + k] = 0; this.game.wrote?.(KEYS + k, 1); }
      else { m.setUint32(BUTTONS, m.getUint32(BUTTONS, true) & ~-k, true); this.game.wrote?.(BUTTONS, 4); }
    }
  }
  type(line: string, player?: number): this { if (this.local(player, "type")) this.game.chat(line); return this; }
  /**
   * The mouse to a place on the map, in pixels: the game keeps it on the screen, x then y in 32 bits each (0x6CDDC4,
   * 0x6CDDC8, where MSQC reads them), from the screen's corner (0x62848C, 0x6284A8).
   */
  moveMouse(x: number, y: number, player?: number): this {
    if (!this.local(player, "moveMouse")) return this;
    const m = this.game.m;
    m.setInt32(MOUSE, x - m.getInt32(SCREEN_X, true), true);
    m.setInt32(MOUSE + 4, y - m.getInt32(SCREEN_Y, true), true);
    this.game.wrote?.(MOUSE, 8);
    return this;
  }
  /**
   * The player selects units, as a drag would at their computer: the twelve slots of the selection the computer keeps
   * (0x6284B8), each a unit's address, the rest 0 — what local.selected reads. The flag that has the panel take
   * its copy of them is set (0x59723C); the orders are not told.
   */
  selectUnits(units: readonly SimUnit[], player?: number): this {
    if (!this.local(player, "selectUnits")) return this;
    const m = this.game.m;
    for (let i = 0; i < 12; i++) {
      const u = units[i] as (SimUnit & { slot?: number }) | undefined;
      m.setUint32(SELECTION + i * 4, u && typeof u.slot === "number" ? UNITS + u.slot * UNIT_BYTES : 0, true);
    }
    this.game.wrote?.(SELECTION, 48);
    this.game.u8[PANEL_TOLD] = 1;
    this.game.wrote?.(PANEL_TOLD, 1);
    return this;
  }
  /** The screen to a place on the map, its top left corner in pixels: what local.camera reads (B5). The mouse stays where it is on the map. */
  moveCamera(x: number, y: number, player?: number): this {
    if (!this.local(player, "moveCamera")) return this;
    const m = this.game.m;
    const mx = m.getInt32(MOUSE, true) + m.getInt32(SCREEN_X, true), my = m.getInt32(MOUSE + 4, true) + m.getInt32(SCREEN_Y, true);
    m.setInt32(SCREEN_X, x, true);
    m.setInt32(SCREEN_Y, y, true);
    m.setInt32(MOUSE, mx - x, true);
    m.setInt32(MOUSE + 4, my - y, true);
    this.game.wrote?.(SCREEN_X, 4);
    this.game.wrote?.(SCREEN_Y, 4);
    this.game.wrote?.(MOUSE, 8);
    return this;
  }

  /* ── the world read back ── */

  private owners(player: number): number[] {
    if (player < 12) return [player];
    if (player === 13) return [this.game.localPlayer];
    if (player === 17) return Array.from({ length: 12 }, (_, i) => i);
    // (The game's own word on who plays (a human or the computer) and in which force, and on who has whom as an ally.)
    const { u8 } = this.game, me = this.game.localPlayer;
    const plays = Array.from({ length: 8 }, (_, p) => p).filter((p) => u8[PLAYERS + 36 * p + 8] === 1 || u8[PLAYERS + 36 * p + 8] === 2);
    if (player >= 18 && player <= 21) return plays.filter((p) => u8[PLAYERS + 36 * p + 10] === player - 17);
    if (player === 14 || player === 15) return plays.filter((p) => p !== me && (u8[ALLIANCES + 12 * me + p] !== 0) === (player === 15));
    throw new ExpectError(`player ${player}: a test in the game reads one player, Current Player, All Players, a force, allies or foes`);
  }
  private within(u: SimUnit, at: number): boolean {
    const b = this.location(at);
    return !!b && u.x >= b.left && u.x <= b.right && u.y >= b.top && u.y <= b.bottom;
  }
  /** Whether a type is the one asked for, or of the class asked for: Any Unit, Men, Buildings, Factories, by the game's own flags. */
  private typed(type: number, asked: number | undefined): boolean {
    return asked === undefined || asked === 229 || (asked >= 230 && asked <= 232 ? (this.game.u8[GROUPS + type] & CLASS_BITS[asked - 230]) !== 0 : type === asked);
  }
  units(filter: { owner?: number; type?: number; at?: number } = {}): SimUnit[] {
    const owners = filter.owner === undefined ? null : this.owners(filter.owner);
    const { carrier } = this.variables ?? {};
    // The oldest first, as the simulator has them and a program's loop goes: place 0, then from the last place down, until a place is used again.
    // (Without the build's own, which carry the players' input: `backend/input.ts`.)
    return [...this.slots()].sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : b - a)).map((s) => this.unit(s))
      .filter((u) => !(u.type === carrier && (this.game.m.getUint32(UNITS + UNIT_BYTES * u.slot + 0xdc, true) & PASSES_ALL) === PASSES_ALL) && (owners === null || owners.includes(u.owner)) && this.typed(u.type, filter.type) && (filter.at === undefined || this.within(u, filter.at)));
  }
  count(player: number, type: number, at?: number): number { return this.units({ owner: player, type, at }).length; }
  resources(player: number): { ore: number; gas: number } {
    const m = this.game.m;
    // (A group's are its players' together, as the simulator has them.)
    const of = (table: number) => this.owners(player).reduce((n, p) => n + m.getUint32(table + 4 * p, true), 0);
    return { ore: of(ORE), gas: of(GAS) };
  }
  deaths(player: number, type: number): number { return this.counted(player, type, DEATHS, LOST); }
  kills(player: number, type: number): number { return this.counted(player, type, KILLS, KILLED); }
  /** A type's cell of a table, or of a class the total the game's own condition reads; a group's are its players' together. */
  private counted(player: number, type: number, table: number, [men, buildings, factories]: readonly number[]): number {
    const from = type === 229 ? [men, buildings] : type === 230 ? [men] : type === 231 ? [buildings] : type === 232 ? [factories] : [table + 48 * type];
    return this.owners(player).reduce((n, p) => from.reduce((sum, at) => sum + this.game.m.getUint32(at + 4 * p, true), n), 0);
  }
  switch(n: number): boolean { return ((this.game.u8[SWITCHES + (n >> 3)] >> (n & 7)) & 1) === 1; }
  /** The fog of war as the game keeps it: a dword a tile from the pointer at 0x6D1260, its low byte a bit a player set while the tile is not seen now, the next one while it was never seen. */
  fog(player: number, area?: { x: number; y: number; width: number; height: number }): string[] | null {
    const m = this.game.m, tiles = m.getUint32(TILES, true), width = m.getUint16(MAP_WIDTH, true), height = m.getUint16(MAP_WIDTH + 2, true);
    if (!tiles || !width || player < 0 || player > 7) return null;
    const { x = 0, y = 0, width: w = width, height: h = height } = area ?? {};
    const rows: string[] = [];
    for (let ty = y; ty < Math.min(height, y + h); ty++) {
      let row = "";
      for (let tx = x; tx < Math.min(width, x + w); tx++) {
        const at = tiles + 4 * (ty * width + tx);
        row += !(this.game.u8[at] & (1 << player)) ? "#" : !(this.game.u8[at + 1] & (1 << player)) ? "+" : ".";
      }
      rows.push(row);
    }
    return rows;
  }
  location(n: number): SimBounds | undefined {
    if (n < 1 || n > 255) return undefined;
    if (this.game.frame < LOCATIONS_READY) return this.known[n] ? { ...this.known[n] } : undefined;
    return readLocation(this.game, n);
  }
  program(name: string | number = 0, player?: number): Record<string, unknown> {
    if (!this.variables) throw new ExpectError("sim.program(…): the build did not say where the programs' variables are, so the game cannot be read for them");
    return programVariables({ m: this.game.m, u8: this.game.u8, unitAt: (ptr, uid) => this.unitAt(ptr, uid) }, this.variables, name, player);
  }
  /** The unit a variable holds: by its pointer, while its slot still has the uniqueness byte the variable kept with it. */
  private unitAt(ptr: number, uid: number): SimUnit | null {
    const slot = (ptr - UNITS) / UNIT_BYTES;
    if (!Number.isInteger(slot) || slot < 0 || slot >= UNIT_COUNT || this.game.u8[ptr + 0xa5] !== ((uid >>> 8) & 0xff)) return null;
    const u = this.unit(slot);
    return u.alive ? u : null;
  }

  /** What was shown, in order, with the game's colour codes taken out. `player`: only the player at this computer is seen. */
  printed(player?: number): string[] {
    if (player === undefined) {
      // (A line every computer showed at once is one line, as the simulator has it. One that a computer showed twice in a
      // frame is two: as many as any of them showed.)
      const most = new Map<string, number>(), by = new Map<string, number>();
      const again = (counts: Map<string, number>, k: string) => { const n = (counts.get(k) ?? 0) + 1; counts.set(k, n); return n; };
      return this.everyone().filter((l) => {
        const k = `${l.frame}\u0000${l.text}`, n = again(by, `${l.player}\u0000${k}`);
        if (n <= (most.get(k) ?? 0)) return false;
        most.set(k, n);
        return true;
      }).map((l) => clean(l.text));
    }
    if (player === this.game.localPlayer) return this.shown.map((l) => clean(l.text));
    const theirs = this.shownBy.get(player);
    if (theirs) return theirs.map((l) => clean(l.text));
    throw new ExpectError(this.game.copy
      ? `printed(P${player + 1}): P${player + 1} is not one of this test's players (${this.game.copy.players.map((p) => `P${p + 1}`).join(", ")})`
      : `printed(P${player + 1}): in the game only what the player at this computer (P${this.game.localPlayer + 1}) was shown is seen; a test of several players sees each one's: test(…, { players: [P1, P${player + 1}] }, …)`);
  }
  /** Every player's lines, by frame (one game: the local player's). */
  private everyone(): { frame: number; text: string; player?: number }[] {
    const all = [...this.shown.map((l) => ({ ...l, player: this.game.localPlayer })), ...[...this.shownBy].flatMap(([player, list]) => list.map((l) => ({ ...l, player })))];
    return all.sort((a, b) => a.frame - b.frame || a.player - b.player);
  }
  log(): TestEvent[] { return this.everyone().map((l) => ({ frame: l.frame, text: `Display Text Message — ${clean(l.text)}`, player: l.player ?? this.game.localPlayer })); }
  get events(): TestEvent[] { return this.log(); }
  /** A program's faults, as it says them in the game: a red line that begins "TrigScript:". */
  get faults(): { at: At; message: string; cycle: number; frame: number; program: number }[] {
    return this.shown.filter((l) => /^\W*TrigScript: /.test(l.text)).map((l) => {
      const message = clean(l.text).replace(/^TrigScript: /, "");
      // "uncaught RangeError: too far, line 12." (B4): the line it says, and the words as the simulator has them.
      const uncaught = /^uncaught (.*), line (\d+)\.$/.exec(message);
      return { at: { file: "", line: uncaught ? Number(uncaught[2]) : 0, column: 0 } as At, message: uncaught ? `Uncaught ${uncaught[1]}` : message, cycle: 0, frame: l.frame, program: 0 };
    });
  }
}
