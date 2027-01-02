/**
 * The simulated game's units and players: what `createUnit`, `giveUnits`, `bring` and the
 * rest act on and ask, for the trigger interpreter (`simulate.ts`) and the programs'
 * (`simulateIr.ts`) alike — one world, so a unit a hand trigger makes is one a program's
 * loop finds.
 *
 * What it does is what can be known without the game. A unit is made at the centre of its
 * location with the hit points and shields its type has, in the lowest free place of the
 * unit table; a place used again has its uniqueness byte moved on, so what kept the unit
 * that was there does not find the new one. Units are given, moved to a location's centre,
 * killed and removed, their hit points, shields, energy and resources set; the conditions
 * that count units answer from the table; deaths and kills are counted. Each player's ore and gas are here too: what
 * Set Resources leaves, and Accumulate asks.
 *
 * What it leaves out: nothing walks, nothing fights, nothing is built over time, nothing
 * is in the way of anything (a unit made always finds room) and no unit dies but by a
 * trigger, a program or the caller.
 *
 * Players: with the map's player settings (`players`, `forces`) a group is the players it
 * is in the game — All Players those in it, a force its members, Foes and Allies by force.
 * Without them the world has the one player, and a force or the current player is that one.
 */
import { ActionType, Comparison, ConditionType, PlayerGroup, ResourceType, SetModifier, UnitState, type ActionRecord, type ConditionRecord } from "../vendor/triggers";

/** The game's unit table. */
export const UNIT_SLOTS = 1700;
const U32 = 0x1_0000_0000;

/** A unit of the simulated game. Hit points, shields and energy in whole points. */
export interface SimUnit {
  type: number; owner: number; x: number; y: number;
  hp: number; maxHp: number; shields: number; maxShields: number; energy: number;
  kills: number; orderId: number; cooldown: number; resources: number;
  stim: number; ensnare: number; plague: number; lockdown: number; maelstrom: number; irradiate: number; stasis: number;
  buildTime: number; rank: number; matrix: number; speed: number; orderTargetX: number; orderTargetY: number;
  acidSpores: number; orderState: number; queuedOrders: number; morphingInto: number;
  /** The unit its order is aimed at, if any. */
  orderTarget?: SimUnit;
  /** The unit it was last sent toward by an order at a unit, if any: kept when that order ends. The test world moves nothing, so a test gives it. */
  moveTarget?: SimUnit;
  /** Whether anybody said what energy it has: it is made with some in the game, which the simulator does not know and reads as 0. */
  energyKnown?: boolean;
  /** How many Spider Mines a Vulture still carries, where the test says so: the simulator does not know. */
  mines?: number;
  hallucinated: boolean; cloaked: boolean; burrowed: boolean; invincible: boolean; underAttack: boolean; speedUpgrade: boolean; hasTarget: boolean; inTransport: boolean;
  opticalFlare: boolean;
  /** Still on the map. */
  alive: boolean;
  /** Its place in the unit table, from 0; another unit's once this one is gone. */
  slot: number;
  /** The place's uniqueness byte while this unit is in it. */
  uid: number;
  /** Once it has died in a fight: the player whose attack killed it (on.killed()). */
  killedBy?: number;
  /** The last player whose attack reached it, however long ago: whose kill it is when it dies of a hit without an attacker (on.killed()). */
  lastBy?: number;
  /** The player whose attack reached it since the programs' events pass before (`World.attacked`; on.attacked()). */
  hurtBy?: number;
  /** The hit points it had as a unit's own damage() killed it: what the turn that has it in hand still reads. */
  hadHp?: number;
  /** The frame it was killed or removed in, and whether it died: how long its record still has its numbers (`World.recorded`). */
  left?: { frame: number; died: boolean };
  /** What `hit` leaves behind the whole points, in 256ths: how far under `hp` the hit points are, how far over `shields` the shields, while those still read as the hit left them. */
  part?: { hp: number; under: number; shields: number; over: number };
  /** What the defensive matrix still takes, in 256ths. */
  matrixLeft?: number;
}
export type SimUnitInit = Partial<Omit<SimUnit, "alive" | "slot" | "uid">> & { type: number; owner: number };
export interface SimBounds { left: number; top: number; right: number; bottom: number }

/** What a Create Unit with Properties slot sets, the percentages of the type's own. */
export interface SimUnitProperties {
  hpPercent?: number; shieldPercent?: number; energyPercent?: number; resources?: number;
  cloaked?: boolean; burrowed?: boolean; hallucinated?: boolean; invincible?: boolean;
}

/** A percentage of a type's hit points in the game's 256ths, a whole number of them and never none. */
const share = (maxHp: number, percent: number): number => Math.max(1, Math.floor((maxHp * 256 * Math.min(100, Math.max(0, percent))) / 100));

/** The production buildings a trigger's "Factories" class counts. */
const FACTORIES: ReadonlySet<number> = new Set([106, 111, 113, 114, 130, 131, 132, 133, 154, 155, 160, 167]);
/** The types that are neither men nor buildings, as units.dat's group flags have it in the 1.16.1 game: what a caster leaves on the map, larvae and eggs, scarabs, beacons and doors. */
const NEITHER: ReadonlySet<number> = new Set([33, 35, 36, 59, 85, 97, 101, 105, 128, 129, 176, 177, 178, 188, 191, 192, 193, 194, 195, 196, 197, 198, 199, 202]);
const inClass = (type: number, cls: number): boolean => (cls === 229 ? true : cls === 230 ? type < 106 && !NEITHER.has(type) : cls === 231 ? type >= 106 && type <= 202 && !NEITHER.has(type) : FACTORIES.has(type));

/** What a type is made with, and how far its box reaches left, up, right and down of its centre (units.dat's dimensions). */
export interface UnitStats { hp?: number; shields?: number; energy?: number; shielded?: boolean; size?: readonly [left: number, up: number, right: number, down: number] }

/** For how many frames a unit that died still has its numbers, but for a Broodling (`World.recorded`). */
const DYING_FRAMES = 8, BROODLING = 40;

export interface PlayersOptions {
  /** The slots in the game — the map's human and computer players. Absent: the one simulated player, and every force is that one. */
  players?: readonly number[];
  /** The force of each slot, 0 … 3. A slot without one is in no force. */
  forces?: Readonly<Record<number, number>>;
}

/** Who a player number of a trigger means. */
export class Players {
  /** The slots in the game, in order. */
  readonly slots: readonly number[];
  /** No player settings were given: one player, whom every force and the current player mean. */
  readonly loose: boolean;
  private readonly forces: Readonly<Record<number, number>>;

  constructor(options: PlayersOptions, only: number) {
    this.loose = !options.players;
    this.slots = options.players ? [...new Set(options.players)].filter((p) => p >= 0 && p < 12).sort((a, b) => a - b) : [only];
    this.forces = options.forces ?? {};
  }

  /** The slots a player or a group names, as `current` sees it. A group nobody is in is empty. */
  of(group: number, current: number): number[] {
    if (group < 12) return [group];
    if (group === PlayerGroup.CurrentPlayer) return [current];
    // The one player is whom any group means, as the simulation has always taken it.
    if (this.loose) return group <= PlayerGroup.Force4 ? [current] : [group];
    const force = this.forces[current];
    switch (group) {
      case PlayerGroup.AllPlayers: return [...this.slots];
      case PlayerGroup.Force1: case PlayerGroup.Force2: case PlayerGroup.Force3: case PlayerGroup.Force4:
        return this.slots.filter((p) => this.forces[p] === group - PlayerGroup.Force1);
      case PlayerGroup.Allies: return this.slots.filter((p) => p !== current && force !== undefined && this.forces[p] === force);
      case PlayerGroup.Foes: case PlayerGroup.NonAlliedVictoryPlayers: return this.slots.filter((p) => p !== current && (force === undefined || this.forces[p] !== force));
      case PlayerGroup.NeutralPlayers: return [11];
      default: return [];
    }
  }

  /** Whether a trigger with these owners (the record's 27 flags) runs for a slot. */
  owns(owners: ArrayLike<number | boolean>, slot: number): boolean {
    if (owners[slot] || owners[PlayerGroup.AllPlayers]) return true;
    for (let f = 0; f < 4; f++) if (owners[PlayerGroup.Force1 + f] && (this.loose || this.forces[slot] === f)) return true;
    return false;
  }
}

export interface WorldOptions extends PlayersOptions {
  /** The units on the map, in the order of the game's unit table. */
  units?: readonly SimUnitInit[];
  /** The map's locations as boxes, by their 1-based number. A location the world does not know holds every unit, and its centre is 0, 0. */
  locations?: Readonly<Record<number, SimBounds>>;
  /** Whether a unit type is of a trigger class (229 any, 230 men, 231 buildings, 232 factories); default by id range. */
  unitClass?: (type: number, cls: number) => boolean;
  /** The hit points and shields a type is made with; default 1 and 0. */
  unitStats?: (type: number) => UnitStats | undefined;
  /** What a Create Unit with Properties slot sets, by the slot's number in the action. */
  properties?: (slot: number) => SimUnitProperties | undefined;
}

const compare = (value: number, comparison: number, amount: number): boolean => {
  const n = amount >>> 0;
  return comparison === Comparison.AtLeast ? value >= n : comparison === Comparison.AtMost ? value <= n : comparison === Comparison.Exactly ? value === n : false;
};

export class World {
  /** Every unit there has been, in the order they were made; one that is gone stays in the list, `alive` false. */
  readonly units: SimUnit[] = [];
  readonly locations = new Map<number, SimBounds>();
  readonly players: Players;
  /** What a type is made with. Replaceable: the programs' simulation answers from the tables a program may have written. */
  stats: (type: number) => UnitStats | undefined;
  /** A unit died by `kill`: the death is the caller's to count, in the table its script's counters are in. */
  onDeath: (unit: SimUnit) => void = () => {};
  private readonly table: (SimUnit | null)[] = [];
  /**
   * The free places in the order the game hands them out (scm-sim docs/specs/unit-lists.md, section 3): at the start
   * slot 0, then 1699, 1698 … 1; a place freed goes in right behind the first, so it is the one after the next.
   */
  private readonly free: number[] = [0, ...Array.from({ length: UNIT_SLOTS - 1 }, (_, i) => UNIT_SLOTS - 1 - i)];
  private readonly uids: number[] = [];
  private readonly classOf: (type: number, cls: number) => boolean;
  private readonly properties: (slot: number) => SimUnitProperties | undefined;
  /** Kills by player and type of what was killed. */
  private readonly killed = new Map<number, number>();
  /** Units lost in fights, by player and type: the same deaths the caller counts, which a script can set, kept as the game keeps them. */
  private readonly lost = new Map<number, number>();
  /** Ore and gas by player slot, 0 at the start, as Set Resources leaves them. */
  private readonly stocks = new Map<number, [ore: number, gas: number]>();

  constructor(options: WorldOptions, only: number) {
    this.players = new Players(options, only);
    this.classOf = options.unitClass ?? inClass;
    this.stats = options.unitStats ?? (() => undefined);
    this.properties = options.properties ?? (() => undefined);
    for (const [n, b] of Object.entries(options.locations ?? {})) this.locations.set(Number(n), { ...b });
    for (const u of options.units ?? []) this.make(u);
  }

  /* ── the unit table ── */

  /** A unit on the map, in the place the game hands out next. Null when the table is full, as the game makes no unit then. */
  make(init: SimUnitInit): SimUnit | null {
    const slot = this.free.shift();
    if (slot === undefined) return null;
    // A place used again is not the place it was: what kept the unit that was here compares this byte.
    const uid = this.uids[slot] === undefined ? 0 : (this.uids[slot] + 1) & 0xff;
    this.uids[slot] = uid;
    const hp = init.hp ?? init.maxHp ?? 1;
    const shields = init.shields ?? init.maxShields ?? 0;
    const unit: SimUnit = {
      x: 0, y: 0, energy: 0, kills: 0, orderId: 3, cooldown: 0, resources: 0,
      stim: 0, ensnare: 0, plague: 0, lockdown: 0, maelstrom: 0, irradiate: 0, stasis: 0, buildTime: 0, rank: 0, matrix: 0, speed: 0, orderTargetX: 0, orderTargetY: 0,
      acidSpores: 0, orderState: 0, queuedOrders: 0, morphingInto: 228,
      hallucinated: false, cloaked: false, burrowed: false, invincible: false, underAttack: false, speedUpgrade: false, hasTarget: false, inTransport: false, opticalFlare: false,
      ...(init.energy !== undefined ? { energyKnown: true } : {}), ...init, hp, maxHp: init.maxHp ?? hp, shields, maxShields: init.maxShields ?? shields, alive: true, slot, uid,
    };
    this.table[slot] = unit;
    this.units.push(unit);
    return unit;
  }

  /** A unit given to a player. */
  setOwner(unit: SimUnit, to: number): void {
    if (unit.alive) unit.owner = to;
  }

  /** Locations with no room, where a Create Unit makes nothing (a test's `noRoom`). */
  readonly full = new Set<number>();

  /** The shields a type is made with: none for one without shields, whose cell of the game's table holds a number all the same. */
  shieldsOf(type: number): number {
    const s = this.stats(type);
    return s?.shielded === false ? 0 : Math.max(0, s?.shields ?? 0);
  }

  /** A unit of a type as the game makes one: the type's hit points and shields, at a point. */
  create(type: number, owner: number, x: number, y: number, properties?: SimUnitProperties): SimUnit | null {
    const s = this.stats(type) ?? {};
    const maxHp = Math.max(1, s.hp ?? 1);
    const maxShields = this.shieldsOf(type);
    const { hpPercent, shieldPercent, energyPercent } = properties ?? {};
    const energy = energyPercent === undefined ? s.energy : Math.floor((200 * Math.min(100, Math.max(0, energyPercent))) / 100);
    const unit = this.make({
      type, owner, x, y, maxHp, maxShields,
      shields: shieldPercent === undefined ? maxShields : Math.floor((maxShields * Math.min(100, Math.max(0, shieldPercent))) / 100),
      ...(energy !== undefined ? { energy } : {}),
      resources: properties?.resources ?? 0,
      cloaked: properties?.cloaked ?? false, burrowed: properties?.burrowed ?? false,
      hallucinated: properties?.hallucinated ?? false, invincible: properties?.invincible ?? false,
    });
    if (unit && hpPercent !== undefined) this.setPoints(unit, share(maxHp, hpPercent));
    return unit;
  }

  /**
   * Off the map, its place free for the next unit made. `killed`: it died. `fought`: it died in the game — shot, or
   * killed by a spell — and so counts as a death, and as a kill of `by` when someone is named. A unit a trigger or a
   * program kills (Kill Unit, a unit's kill(), hit points written down to 0) dies without counting: the lifted game
   * says so for all three (TrigScript 4, A2, 2026-10-16), as the editor's trigger reference does for Kill Unit.
   */
  gone(unit: SimUnit, killed: boolean, by?: number, fought = true): void {
    if (!unit.alive) return;
    unit.alive = false;
    unit.left = { frame: this.now(), died: killed };
    // (The order Die, whichever it was.)
    unit.orderId = 0;
    if (this.table[unit.slot] === unit) { this.table[unit.slot] = null; this.free.splice(Math.min(1, this.free.length), 0, unit.slot); }
    if (!killed || !fought) return;
    // (Players 9 to 12 have no kills in the game: a unit one of theirs kills is a death and no more.)
    if (by !== undefined && by >= 8) by = undefined;
    // (The game keeps no attacker for a unit its own player killed — a storm on your own units — so there is no killer then.)
    if (by === unit.owner) by = undefined;
    if (by !== undefined) unit.killedBy = by;
    this.onDeath(unit);
    this.lost.set(unit.type * 4096 + unit.owner, (this.lost.get(unit.type * 4096 + unit.owner) ?? 0) + 1);
    if (by !== undefined) this.killed.set(unit.type * 4096 + by, (this.killed.get(unit.type * 4096 + by) ?? 0) + 1);
  }

  /** The game's frame, for what goes by how long ago something was. The caller's to give. */
  now: () => number = () => 0;
  /**
   * Whether a unit's record still has its numbers: while it is on the map, in the frame it is killed or removed (it goes in the
   * units' next turn), and for some frames more while it is dying. The 1.16.1 game keeps those for as long as the type's death is
   * shown: 13 to 27 frames for most types, 8 for a Defiler, none for a Broodling (measured). Here it is the 8 for all but that one.
   */
  recorded(unit: SimUnit): boolean {
    if (unit.alive || !unit.left) return unit.alive;
    const since = this.now() - unit.left.frame;
    return since <= 0 || (unit.left.died && unit.type !== BROODLING && since <= DYING_FRAMES);
  }

  /**
   * An attack of `by`'s reached a unit: the mark the game leaves (+0x90), none for a unit of the player's own. The pass of
   * the programs' events (`ProgramSimulation`) hands a unit so marked to on.attacked() when it has less `life` than the pass
   * before found. Whatever lands a hit in the simulator says so here and writes the unit's hit points and shields.
   */
  attacked(unit: SimUnit, by: number | undefined): void {
    if (by === undefined || by === unit.owner) return;
    unit.lastBy = by < 8 ? by : undefined;
    if (by < 8) unit.hurtBy = by;
  }
  /**
   * A unit that died of a hit, `by`'s when someone is named. Without him, or with the unit's own player, the game's record still
   * has the last attacker there was, and on.killed() goes by that, while no count of kills goes up. So it is in the game for a
   * sim.hit() without `by`; a shot that lands after its unit is gone still counts there as a kill of the shot's owner.
   */
  private struck(unit: SimUnit, by: number | undefined): void {
    this.gone(unit, true, by);
    if (unit.killedBy === undefined) unit.killedBy = unit.lastBy;
  }
  /** What a unit has to lose to an attack, in the game's 256ths: its hit points, and the shields of a type that has them. */
  life(unit: SimUnit): number {
    const { under, over } = this.partsOf(unit);
    return 256 * unit.hp - under + (unit.maxShields > 0 ? 256 * unit.shields + over : 0);
  }
  /** Its hit points in the game's 256ths, of which `hp` shows the points begun. */
  points(unit: SimUnit): number { return unit.hp * 256 - this.partsOf(unit).under; }
  /** The same written, by a program that takes some or gives some back. */
  setPoints(unit: SimUnit, raw: number): void {
    const { over } = this.partsOf(unit);
    unit.hp = Math.ceil(raw / 256);
    unit.part = { hp: unit.hp, under: unit.hp * 256 - raw, shields: unit.shields, over };
  }
  /** The parts of a point the last `hit` left, none where the hit points or the shields have been written since. */
  private partsOf(unit: SimUnit): { under: number; over: number } {
    const p = unit.part;
    return { under: p?.hp === unit.hp ? p.under : 0, over: p?.shields === unit.shields ? p.over : 0 };
  }
  /** A unit killed in a fight, by `by` when someone is named: an attack that took all it had. */
  slain(unit: SimUnit, by?: number): void {
    if (!unit.alive) return;
    if (by !== undefined) {
      unit.hp = 0;
      if (unit.maxShields > 0) unit.shields = 0;
      this.attacked(unit, by);
      this.struck(unit, by);
    } else this.gone(unit, true);
  }

  /**
   * A hit of `amount` points as the game's own routine lands one of a weapon that ignores armour (0x479930), the damage
   * table at 100: twice on a hallucination, at least half a point, the matrix's points first, then the shields when there is a
   * whole one, then hit points — half a point of them when no shield took any of it — then the attacker's mark and the death in a fight.
   */
  hit(unit: SimUnit, amount: number, by?: number): void {
    if (!unit.alive || unit.invincible) return;
    const part = this.partsOf(unit);
    let left = Math.max(128, Math.round(amount * 256) * (unit.hallucinated ? 2 : 1) + (unit.acidSpores << 8));
    if (unit.matrix > 0) {
      const points = unit.matrixLeft ?? 250 * 256, took = Math.min(points, left);
      left -= took;
      unit.matrixLeft = points - took;
      if (!unit.matrixLeft) unit.matrix = 0;
    }
    let shields = unit.shields * 256 + part.over, took = 0;
    if (unit.maxShields > 0 && shields >= 256) { took = Math.min(shields, left); left -= took; shields -= took; }
    if (!took) left = Math.max(128, left);
    const hp = unit.hp * 256 - part.under - left;
    unit.shields = Math.floor(shields / 256);
    unit.hp = Math.max(0, Math.ceil(hp / 256));
    unit.part = { hp: unit.hp, under: hp > 0 ? unit.hp * 256 - hp : 0, shields: unit.shields, over: shields % 256 };
    this.attacked(unit, by);
    if (hp <= 0) this.struck(unit, by);
  }

  /** The unit that was in a place when its uniqueness byte was `uid`: the one there now, or one long gone. */
  at(slot: number, uid: number): SimUnit | null {
    const now = this.table[slot];
    if (now && now.uid === uid) return now;
    return this.units.find((u) => u.slot === slot && u.uid === uid) ?? null;
  }

  /**
   * The units on the map, oldest first: the order of the game's table walked as it hands its places out (slot 0, then
   * 1699 downwards), as long as no place freed has been handed out again — when the game frees a record, some frames after
   * its unit is gone, is not something the simulator knows.
   */
  living(): SimUnit[] {
    return this.units.filter((u) => u.alive && this.table[u.slot] === u);
  }

  private typed(u: SimUnit, type: number | undefined): boolean {
    return type === undefined || (type >= 229 && type <= 232 ? this.classOf(u.type, type) : u.type === type);
  }

  private inside(u: SimUnit, location: number | undefined): boolean {
    const box = location === undefined || location === 0 ? undefined : this.locations.get(location);
    return !box || (u.x >= box.left && u.x <= box.right && u.y >= box.top && u.y <= box.bottom);
  }

  /** The living units of these owners (any, when undefined), of a type or a class, inside a location — in table order. */
  matching(owners: readonly number[] | undefined, type?: number, location?: number): SimUnit[] {
    return this.living().filter((u) => this.fits(u, owners, type, location));
  }

  /**
   * The same as the game's conditions and actions at a location take them: a unit whose box touches the location is in it,
   * edges included, where a program's loop goes by the unit's centre. (Measured in the 1.16.1 game: Bring, Kill, Remove, Give, Move,
   * Modify and Move Location.) Without the type's size, its centre is all there is to go by.
   */
  private touching(owners: readonly number[] | undefined, type?: number, location?: number): SimUnit[] {
    const box = location === undefined || location === 0 ? undefined : this.locations.get(location);
    if (!box) return this.matching(owners, type, location);
    return this.matching(owners, type).filter((u) => {
      const [left, up, right, down] = this.stats(u.type)?.size ?? [0, 0, 0, 0];
      return u.x + right >= box.left && u.x - left <= box.right && u.y + down >= box.top && u.y - up <= box.bottom;
    });
  }

  /** The living units a program's loop comes to (TrigScript 4): oldest first, as `living` says. */
  listed(owners: readonly number[] | undefined, type?: number, location?: number): SimUnit[] {
    return this.matching(owners, type, location);
  }

  /** Whether a unit, living or as it died, is of these owners (any, when undefined), of a type or a class, inside a location. */
  fits(u: SimUnit, owners: readonly number[] | undefined, type?: number, location?: number): boolean {
    return (!owners || owners.includes(u.owner)) && this.typed(u, type) && this.inside(u, location);
  }

  centreOf(location: number): { x: number; y: number } {
    const b = this.locations.get(location);
    return b ? { x: Math.floor((b.left + b.right) / 2), y: Math.floor((b.top + b.bottom) / 2) } : { x: 0, y: 0 };
  }

  /** A location centred on a point, its size kept — or the size given. */
  centre(location: number, x: number, y: number, size?: { width: number; height: number }): void {
    const b = this.locations.get(location) ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const w = size ? size.width : b.right - b.left;
    const h = size ? size.height : b.bottom - b.top;
    const left = x - Math.floor(w / 2);
    const top = y - Math.floor(h / 2);
    this.locations.set(location, { left, top, right: left + w, bottom: top + h });
  }

  /** The kills these players have of a type or a class. */
  kills(owners: readonly number[], type: number): number { return this.tally(this.killed, owners, type); }
  /** The units of a class these players lost in fights: what the game answers Deaths of Men and the like from, whatever Set Deaths wrote. */
  losses(owners: readonly number[], cls: number): number { return this.tally(this.lost, owners, cls); }
  /** Of a class, the game has a total of men, one of buildings and one of factories; Any Unit is the first two together. */
  private tally(counts: ReadonlyMap<number, number>, owners: readonly number[], asked: number): number {
    const counted = (type: number) => (asked === 229 ? this.classOf(type, 230) || this.classOf(type, 231) : asked >= 230 && asked <= 232 ? this.classOf(type, asked) : type === asked);
    let n = 0;
    for (const [key, count] of counts) if (owners.includes(key % 4096) && counted(Math.floor(key / 4096))) n += count;
    return n;
  }

  /** A slot's ore and gas, to read or to write. */
  stockOf(slot: number): [ore: number, gas: number] {
    let r = this.stocks.get(slot);
    if (!r) { r = [0, 0]; this.stocks.set(slot, r); }
    return r;
  }

  /** The ore and gas of these players together. */
  resources(owners: readonly number[]): [ore: number, gas: number] {
    let ore = 0, gas = 0;
    for (const p of owners) if (p < 12) { const s = this.stockOf(p); ore += s[0]; gas += s[1]; }
    return [ore % U32, gas % U32];
  }

  /* ── conditions ── */

  /** The number a condition about units or resources compares, as `current` asks it; undefined for one about anything else. */
  quantity(c: ConditionRecord, current: number): number | undefined {
    const owners = this.players.of(c.player, current);
    switch (c.type) {
      case ConditionType.Bring: return this.touching(owners, c.unitId, c.location).length;
      case ConditionType.Command: return this.matching(owners, c.unitId).length;
      case ConditionType.Kill: return this.kills(owners, c.unitId);
      case ConditionType.Accumulate: {
        const [ore, gas] = this.resources(owners);
        return c.resource === ResourceType.Ore ? ore : c.resource === ResourceType.Gas ? gas : (ore + gas) % U32;
      }
      default: return undefined;
    }
  }

  /** Whether a condition about units or resources holds; undefined for one about anything else. */
  holds(c: ConditionRecord, current: number): boolean | undefined {
    const n = this.quantity(c, current);
    if (n !== undefined) return compare(n, c.comparison, c.amount);
    const most = c.type === ConditionType.CommandTheMost || c.type === ConditionType.CommandTheMostAt;
    const least = c.type === ConditionType.CommandTheLeast || c.type === ConditionType.CommandTheLeastAt;
    if (!most && !least) return undefined;
    const at = c.type === ConditionType.CommandTheMostAt || c.type === ConditionType.CommandTheLeastAt ? c.location : undefined;
    const mine = this.touching([current], c.unitId, at).length;
    // Against everyone else in the game; equal to the best of them is still the most.
    return this.players.slots.filter((p) => p !== current).every((p) => { const theirs = this.touching([p], c.unitId, at).length; return most ? mine >= theirs : mine <= theirs; });
  }

  /* ── actions ── */

  /**
   * The units of these owners an action at a location takes, `count` of them (0: all). The game goes through the edges of the units' boxes from the
   * left of the location to its right, so whose left edge comes first is first (one that sticks out on the left goes by its right edge), whatever
   * their age, and of several at the same place the newest.
   */
  private taken(owners: readonly number[] | undefined, a: ActionRecord, count = a.modifier): SimUnit[] {
    const list = this.touching(owners, a.unitId, a.location);
    if (!(count > 0)) return list;
    const from = this.locations.get(a.location)?.left ?? 0;
    const edge = (u: SimUnit) => { const [left, , right] = this.stats(u.type)?.size ?? [0, 0, 0]; return u.x - left >= from ? u.x - left : u.x + right; };
    return list.reverse().sort((a, b) => edge(a) - edge(b)).slice(0, count);
  }

  /**
   * An action on units or resources, done as `current`. True when it was one of the world's — the caller
   * logs it either way. `made`, when given, receives the units a Create Unit made.
   */
  act(a: ActionRecord, current: number, made?: SimUnit[]): boolean {
    const owners = this.players.of(a.player, current);
    switch (a.type) {
      case ActionType.CreateUnit: case ActionType.CreateUnitWithProperties: {
        const { x, y } = this.centreOf(a.location);
        const properties = a.type === ActionType.CreateUnitWithProperties ? this.properties(a.target) : undefined;
        // For a group, each of its players gets the units.
        // (No location, 0: the game takes the place before its table for one, and makes nothing there.)
        if (this.full.has(a.location) || a.location === 0) return true;
        for (const owner of owners) if (owner < 12) for (let i = 0; i < Math.max(1, a.modifier); i++) { const u = this.create(a.unitId, owner, x, y, properties); if (u) made?.push(u); }
        return true;
      }
      case ActionType.KillUnit: for (const u of this.matching(owners, a.unitId)) this.gone(u, true, undefined, false); return true;
      case ActionType.RemoveUnit: for (const u of this.matching(owners, a.unitId)) this.gone(u, false); return true;
      case ActionType.KillUnitAt: for (const u of this.taken(owners, a)) this.gone(u, true, undefined, false); return true;
      case ActionType.RemoveUnitAt: for (const u of this.taken(owners, a)) this.gone(u, false); return true;
      case ActionType.GiveUnits: {
        const to = this.players.of(a.target, current)[0];
        if (to !== undefined && to < 12) for (const u of this.taken(owners, a)) this.setOwner(u, to);
        return true;
      }
      case ActionType.MoveUnit: {
        const { x, y } = this.centreOf(a.target);
        for (const u of this.taken(owners, a)) { u.x = x; u.y = y; }
        return true;
      }
      case ActionType.MoveLocation: {
        // Onto the first such unit where it is looked for, the first from the left; with none there, onto the middle of where it was looked for.
        const u = this.taken(owners, a, 1)[0];
        const p = u ?? this.centreOf(a.location);
        this.centre(a.target, p.x, p.y);
        return true;
      }
      case ActionType.ModifyHitPoints: for (const u of this.taken(owners, a)) this.setPoints(u, share(u.maxHp, a.target)); return true;
      case ActionType.ModifyShields: for (const u of this.taken(owners, a)) u.shields = Math.floor((u.maxShields * Math.min(100, a.target)) / 100); return true;
      case ActionType.ModifyEnergy: for (const u of this.taken(owners, a)) { u.energy = Math.floor((200 * Math.min(100, a.target)) / 100); u.energyKnown = true; } return true;
      case ActionType.ModifyResourceAmount: for (const u of this.taken(owners, a)) u.resources = Math.min(0xffff, a.target >>> 0); return true;
      case ActionType.SetResources: {
        const n = a.target >>> 0;
        const set = (cur: number) => (a.modifier === SetModifier.SetTo ? n : a.modifier === SetModifier.Add ? (cur + n) % U32 : Math.max(0, cur - n));
        for (const slot of owners) if (slot < 12) {
          const stock = this.stockOf(slot);
          if (a.unitId === ResourceType.Ore || a.unitId === ResourceType.OreAndGas) stock[0] = set(stock[0]);
          if (a.unitId === ResourceType.Gas || a.unitId === ResourceType.OreAndGas) stock[1] = set(stock[1]);
        }
        return true;
      }
      case ActionType.SetInvincibility: for (const u of this.touching(owners, a.unitId, a.location)) u.invincible = a.modifier === UnitState.Enable ? true : a.modifier === UnitState.Disable ? false : !u.invincible; return true;
      default: return false;
    }
  }
}
