/**
 * The `.d.ts` a script is checked against: the library (`trigscript`) as types, plus
 * tables generated from the map — its locations, switches, forces and custom unit
 * names — so Monaco completes `locations.` with what the map actually has and a
 * misspelt name is a type error, not a bare number.
 *
 * Everything is declared twice: as globals, so a file works without an import line, and
 * as the ambient module `"trigscript"`, so `import { trigger } from "trigscript"` works
 * too. The runtime (`runtime.ts`) provides the same names as values; `runtimeNames`
 * is the list both are checked against.
 *
 * `compact` is the variant a language model reads: globals only, each unit once, the
 * first sixteen switches and every named one, AI scripts as an index signature.
 */
import { ACTION_FIELDS, CONDITION_FIELDS } from "./record";
import { READ_ARITY } from "./runtime";
import { ORDER_OF_VERB } from "./orders";
import { ACTION_IDENTS, argType, CHOICE_TYPES, choiceWords, CONDITION_IDENTS, MODULE_NAME, propertyKey, scriptParams, TRIGGER_OPTION_NAMES } from "./api";
import type { ActionDef, ArgKind, ConditionDef } from "../vendor/triggerDefs";
import { ActionType } from "../vendor/triggers";
import { allTables, defaultScriptNames, type NameTable, type ScriptNames } from "./names";
import { PLAYER_COLORS, TABLE_FIELDS, type TableKind } from "./tables";
import { LOCAL_FIELDS, MEMORY_FIELDS, MEMORY_GROUPS, type MemoryField } from "./memory";
import { PLAYER_SLOTS } from "./lower";
import { KEY_NAMES } from "./input";
import { TEXT_COLORS } from "./jsx";

export const DECLARATIONS_FILE = "trigscript.d.ts";

export interface DeclarationOptions {
  compact?: boolean;
}

const HEADER = `// ── TrigScript ────────────────────────────────────────────────────────────
// Generated for the open map; rebuilt whenever the map's names change. Do not edit.
//
// A script is ordinary TypeScript that runs when you build: every trigger() it calls
// becomes one trigger of the map, in order. Code inside program(() => { … }) runs in
// the game instead (StarCraft: Remastered), built into the map when it is saved.
`;

function types(kw: string): string {
  return `
${kw}type Brand<K extends string> = { readonly __kind?: K };
/** A number that is none of the named tables' (units.*, orders.* …): what an argument takes where a table's would be wrong. */
${kw}type RawNumber = number & { readonly __kind?: never };
/** A player or player group (P1 … P12, CurrentPlayer, AllPlayers, players.*, or a raw group number). */
${kw}type Player<N extends number = number> = N & Brand<"player">;
/** A unit type (units.*, or a raw units.dat id): what a condition or an action names. A unit on the map is a Unit. */
${kw}type UnitType<N extends number = number> = N & Brand<"unit">;
/** A weapon (weapons.*, or a raw weapons.dat id), for stats(). */
${kw}type Weapon<N extends number = number> = N & Brand<"weapon">;
/** An upgrade (upgrades.*, or a raw upgrades.dat id), for stats(). */
${kw}type Upgrade<N extends number = number> = N & Brand<"upgrade">;
/** A technology (techs.*, or a raw techdata.dat id), for stats(). */
${kw}type Tech<N extends number = number> = N & Brand<"tech">;
/** An order (orders.*, or a raw orders.dat id): what a unit is doing. */
${kw}type Order<N extends number = number> = N & Brand<"order"> & { readonly __given?: boolean };
/** The orders the Order action gives: orders.Move, orders.Patrol and orders.AttackMove ("move", "patrol", "attack"). */
${kw}type OrderOfAction = Order & { readonly __given?: true };
/** A player colour (colors.*), for stats(player).color. */
${kw}type PlayerColor<N extends number = number> = N & Brand<"color">;
${kw}type ColorName = __COLOR_NAMES__;
/** A location (locations.*, or a raw 1-based location number; 0 = none). */
${kw}type Location<N extends number = number> = N & Brand<"location">;
/** A switch (switches.*, or a raw 0-based switch number). */
${kw}type Switch<N extends number = number> = N & Brand<"switch">;
/** A sound of the map (sounds.*, the Sound Editor's list): the string of its path, what playWav() takes. A path in the map's archive as text also works. */
${kw}type Sound<N extends number = number> = N & Brand<"sound">;
/** An AI script (aiScripts.*; a four-character code or StarEdit name as a string also works). */
${kw}type AiScript<N extends number = number> = N & Brand<"aiScript">;
/** A race (races.*), as race() returns it. */
${kw}type Race<N extends number = number> = N & Brand<"race">;
/** What holds a player's slot (slots.*), as slot() returns it. */
${kw}type Slot<N extends number = number> = N & Brand<"slot">;
/** A unit count: a number, or "All". A location, a unit type or a player is none. */
${kw}type Count = RawNumber | u8 | u16 | u32 | fixed | "All";
/** A number of a program that stays within 0 … 255: stored below zero it is 0, above 255 it is 255. A plain \`number\` is signed and wraps. */
${kw}type u8 = number & Brand<"u8">;
/** A number of a program that stays within 0 … 65 535: stored below zero it is 0, above 65 535 it is 65 535. */
${kw}type u16 = number & Brand<"u16">;
/**
 * A number of a program read as 0 … 4 294 967 295, wrapping as \`x >>> 0\` does: for bit masks, hashes and a count past
 * 2 147 483 647. A plain \`number\` is signed. The two do not mix in arithmetic without saying which is meant — u32(x), i32(x) —
 * but compare exactly: a number below zero is smaller than any u32.
 */
${kw}type u32 = number & Brand<"u32">;
/**
 * A number with a fraction: 16.16 fixed point, −32 768 … 32 767.99998 in steps of 1/65 536. A number is one as soon as a
 * fraction is stored into it (\`let x = 0.5\`, \`x += speed * 0.1\`, \`Math.cos(a)\`), so the annotation is only needed
 * to say so before anything does. + − × ÷ and the comparisons work as on any number, and a whole number beside one is
 * turned into one; Math.floor / round / trunc / ceil make a whole number of it, which is what an index, a count or a
 * place on the map takes. Math.sqrt, sin, cos, tan, atan, atan2 and hypot give one (angles in radians, as in JavaScript).
 */
${kw}type fixed = number & Brand<"fixed">;
/** A function that runs in the game, as returned by game(): call it inside program() or another game function. */
${kw}type GameFunction<F extends (...args: never[]) => unknown> = F & { readonly __game: true };

/** A condition, as returned by bring(...), deaths(...), …: give it to trigger(), or test it in an if inside program(). */
${kw}type Condition = boolean & { readonly __condition: true };
/** An action, as returned by displayText(...), setDeaths(...), …: give it to trigger(), or call it as a statement inside program(). null is no action. */
${kw}type Action = OneAction | null;
${kw}interface OneAction { readonly __action: true; }
/** A trigger, as returned by trigger(). */
${kw}interface Trigger { readonly __trigger: true; }
/** A length of time, from seconds(), minutes() or frames(): what sleep() takes. */
${kw}interface Duration { readonly __duration: true; }
/** Conditions, nested arrays allowed (they are flattened); false / null / undefined entries are skipped. */
${kw}type Conditions = readonly (Condition | Conditions | false | null | undefined)[];
/** Actions, nested arrays allowed (they are flattened); false / null / undefined entries are skipped. */
${kw}type Actions = readonly (Action | Actions | false | null | undefined)[];

${kw}interface TriggerOptions {
${TRIGGER_OPTION_NAMES.map(([, name]) => `  ${name}?: boolean;`).join("\n")}
  /** Raw execution flags, ORed in. */
  flags?: number;
}

/**
 * A unit on the map, inside program() only: one of the game's units as it is right now. Get one from a
 * loop — \`for (const u of unitsAt(locations.Pen, { owner: P2 })) u.hp = u.maxHp / 2;\` — or a pick,
 * which may find none: \`const t = nearest(units.TerranMarine, locations.Beacon); if (t) t.order("move", locations.Exit);\`
 * A variable may keep a unit across a sleep(). The game reuses a dead unit's place for a new one, so
 * every use checks that the unit is still the one that was kept: once it is gone, its numbers read 0,
 * its booleans false, and writing to it or telling it something does nothing. \`if (u)\` asks whether it is still there.
 * A dying unit's numbers still read what they were, right after \`u.kill()\` too: ask \`if (u)\` whether it lives, not \`u.hp > 0\`.
 */
${kw}interface Unit {
  readonly __unit: true;
  /** Hit points, in whole points as the game shows them. Writing 0 kills the unit. */
  hp: number;
  /** The type's hit points. */
  readonly maxHp: number;
  /** Shield points; 0 for a unit whose type has no shields. */
  shields: number;
  /** The type's shield points; 0 for a type without shields. */
  readonly maxShields: number;
  /** Energy, 0 … 255. */
  energy: number;
  /** Who owns the unit; give() changes it. */
  readonly owner: Player;
  /** What the unit is: \`if (u.type == units.TerranMarine)\`. */
  readonly type: UnitType;
  /** Where the unit is, in pixels (32 a tile). Read only: writing a position moves nothing. order() and moveUnit() move a unit. */
  readonly x: number;
  readonly y: number;
  /** How many units it has killed, 0 … 255. */
  kills: number;
  /** What the unit is doing: \`if (u.orderId == orders.Move)\`. orders.PlayerGuard is standing guard, orders.AttackUnit attacking. */
  readonly orderId: Order;
  /**
   * The unit the order is aimed at (the one followed, attacked, mined …), or null when it is aimed at a place or at nothing. Of a tank or a Goliath
   * that fires while it drives, the unit its guns aim at.
   */
  readonly orderTarget: Unit | null;
  /**
   * The unit this one was last sent toward by an order at a unit, or null. Kept after that order ends, when
   * orderTarget is null again, and cleared by the unit's next command (a Stop or a move to the ground).
   */
  readonly moveTarget: Unit | null;
  /** Where the order is aimed, in pixels: where a Move goes, or the target unit's centre. */
  readonly orderTargetX: number;
  readonly orderTargetY: number;
  /** How far the unit has got with its order, 0 … 255: 0 as an order starts. What each number means is the order's own. */
  readonly orderState: number;
  /**
   * How many orders wait behind the one it is doing: what a shift-click adds, and what the game queues for itself (an
   * attack-moving or patrolling Medic that stops to heal has its attack-move or patrol waiting). Orders the game shows no
   * button for are not counted.
   */
  readonly queuedOrders: number;
  /**
   * What the unit is turning into: the type an Egg, a Lurker Egg or a Cocoon will hatch, already set on the frame it
   * becomes one, or the building a Zerg building is becoming (a Hatchery its Lair). units.None when it isn't morphing.
   */
  readonly morphingInto: UnitType;
  /** Frames until the unit can attack or cast again, 0 … 255; writing it holds the unit's fire that long (the ground weapon's, the air weapon's and the spells' alike). */
  cooldown: number;
  /**
   * Frames left of a unit's or building's making, 0 … 65535; 0 once complete. Writing it lengthens or shortens the making.
   * A building finished early keeps the hit points it had reached, and a Terran one under a third of its full hit points
   * burns down (Remastered, played): heal it after.
   */
  buildTime: number;
  /** The unit's rank, added to the type's (the one shown on its panel: Private, Corporal …), 0 … 255. */
  rank: number;
  /** Time left of a defensive matrix, 0 … 255, in steps of 8 frames: writing one gives the unit a matrix of 250 points for that long; 0 takes it away. */
  matrix: number;
  /** How fast the unit is moving now, in 256ths of a pixel a frame: 0 standing still, 1024 a Marine's walk. Read only. */
  readonly speed: number;
  /** What a mineral field or a geyser still holds. */
  resources: number;
  /** Frames left of each effect, 0 … 255: write one to start, lengthen or end it. Stim, ensnare and the rest tick down about every eighth frame. */
  stim: number;
  ensnare: number;
  plague: number;
  lockdown: number;
  maelstrom: number;
  irradiate: number;
  stasis: number;
  /** Acid spores on the unit, 0 … 9: each Devourer hit adds one, and they wear off one by one. Read only. */
  readonly acidSpores: number;
  /** Whether the unit is blinded by Optical Flare, which only a Medic's Restoration cures. Read only. */
  readonly opticalFlare: boolean;
  /** Whether the unit cannot be hurt. */
  invincible: boolean;
  /** Whether the unit is a hallucination: made so, it takes double damage and dies after a while, as a Templar's do. */
  hallucinated: boolean;
  /** Whether the unit moves at its upgraded speed (a Zergling's metabolic boost, a Vulture's ion thrusters) regardless of the upgrade. */
  speedUpgrade: boolean;
  readonly cloaked: boolean;
  readonly burrowed: boolean;
  /**
   * True for a while after a unit of the player at this computer was hurt within 11 tiles of this one: the game's "under attack"
   * alert, which each computer keeps for its own player. So it is not the same on every computer: fit for showing something, never
   * for changing the game. on.attacked() is what tells a program of a hit.
   */
  readonly underAttack: boolean;
  /** True while the unit's order is aimed at another unit (attacking, following, repairing …), or the guns of a driving tank or Goliath are. */
  readonly hasTarget: boolean;
  /** True while the unit rides in a transport or a bunker. */
  readonly inTransport: boolean;
  /** Send the unit somewhere, as the Order action does, this unit alone. */
  order(order: "move" | "patrol" | "attack", target: Location): void;
  /**
   * Hand the unit to another player. The game's own counts go with it, as with giveUnits(): what countUnits() and command()
   * say with no location, and the supply. The score stays as it is. What a transport, a Bunker or a Carrier has inside stays
   * with its old player: give those units too.
   */
  give(player: Player): void;
  /**
   * Kill the unit. With \`by\` it is that player's kill: on.killed() hears of it, and the game's tables of kills and deaths
   * count it, though not the score. Without, it is nobody's, and no table counts it. The player may be in a variable; a
   * player's own unit is nobody's kill.
   */
  kill(options?: { by?: Player }): void;
  /** Take the unit off the map without a death. */
  remove(): void;
  /**
   * Take hit points away — so many, or a percentage of the type's maximum; at 0 the unit dies. Shields, armor and the
   * damage table do not count, and it is no attack: on.attacked() does not hear of it. \`by\` is the player whose kill it is
   * when the unit dies of it, as kill()'s: \`u.damage(3, { by: P1 })\`.
   */
  damage(amount: number | { percent: number }, options?: { by?: Player }): void;
  /** Give hit points back, up to the type's maximum. */
  heal(amount: number | { percent: number }): void;
  /** Centre a location on the unit, its size kept: then createUnit(), moveUnit() and the rest can happen where the unit is. */
  locate(location: Location): void;
  /**
   * Send an SCV, Probe or Drone to mine a mineral field or harvest a Refinery, Extractor or Assimilator: the order a
   * right-click on it gives. The order is written into the worker, with no command sent, so nothing a command checks is
   * checked. A worker that is burrowed or loaded in a transport is left as it is, and so is anything else, either way round.
   */
  gather(target: Unit): void;
  /**
   * Cast a spell at a unit, as a player's command does: \`medic.cast(techs.Restoration, marine)\`. Nothing need be
   * researched. The energy is the game's price (\`stats(tech).energy\`), and the caster walks into range by itself;
   * without the energy nothing happens, and the unit goes on with what it was doing. At a target the spell does not take
   * the game drops the cast unpaid, and the unit has lost the order it had: ask first what it is. Lockdown, Defensive
   * Matrix, Irradiate, Yamato Gun, Spawn Broodlings, Consume, Parasite, Hallucination, Restoration, Mind Control,
   * Feedback, Optical Flare, Infestation and Healing take a unit only. EMP Shockwave, Dark Swarm, Plague, Ensnare, Psionic
   * Storm, Recall, Stasis Field, Disruption Web and Maelstrom follow the unit they are cast at; Scanner Sweep looks where
   * it stands. Any unit that casts a spell of its own in the game casts all of these, its heroes too, and so does a Dark
   * Templar; but Infestation is a Queen's and Healing a Medic's, and a Comsat Station casts Scanner Sweep alone. Nothing
   * happens with any other unit, with a caster that is burrowed or loaded in a transport, or at a target that is loaded or
   * gone. A caster whose last spell is paid and not yet fired is left to fire it, so a loop may cast every frame and each
   * spell is paid once. The next one follows as soon as the caster has the energy: \`u.cooldown\` holds it back, but not
   * Defensive Matrix, Hallucination, Mind Control, Feedback, Recall, Scanner Sweep, Infestation, Healing and Spider Mines,
   * which do not ask it. Cast those on a condition of your own: \`if (t.matrix === 0) vessel.cast(techs.DefensiveMatrix,
   * t)\`. In Simulate the order is given and nothing is cast.
   */
  cast(tech: Tech, target: Unit): void;
  /**
   * Cast a spell at a place, in pixels (32 to a tile) as centerLocation() has them: \`templar.cast(techs.PsionicStorm, u.x, u.y)\`.
   * EMP Shockwave, Dark Swarm, Plague, Ensnare, Psionic Storm, Recall, Stasis Field, Disruption Web, Maelstrom and Scanner
   * Sweep; and Spider Mines, which a Vulture lays and a place alone takes. A point outside the map is brought to its edge. A
   * storm hurts your own units too. A mine needs free ground: where a unit, a building or another mine is, the Vulture waits
   * beside it until \`u.stop()\`.
   */
  cast(tech: Tech, x: number, y: number): void;
  /** Cast a spell at the middle of a location (not Anywhere), where the location is then: \`vulture.cast(techs.SpiderMines, locations.Gate)\`. */
  cast(tech: Tech, at: Location): void;
  /**
   * Stop: the order the Stop button gives. The unit gives up its order where it stands and takes up the next one it has
   * queued, or stands idle. A unit that is burrowed or loaded in a transport is left as it is.
   */
  stop(): void;
  /**
   * How far apart two units are, in pixels, as the game measures a weapon's or a spell's range: from the edge of one's
   * box to the edge of the other's (0 when they touch). 0 when either is gone.
   */
  distanceTo(other: Unit): number;
}
/**
 * Which units a loop or a pick looks at; a part left out matches all. units.Men, units.Buildings and units.Factories
 * work as a type. A Siege Tank or a Goliath is one unit, though the game keeps its guns as a second one: only a filter that
 * names the guns' type (units.GoliathTurret) finds them.
 */
${kw}interface UnitFilter {
  type?: UnitType;
  owner?: Player;
  /** Its centre is inside this location. */
  at?: Location;
}
/** A key keyPressed() knows. F2 to F6 are not among them: StarCraft: Remastered reports no press of them. */
${kw}type Key = __KEY_NAMES__;
/** What a chatted() pattern's captures are read as: {n} a number, {unit:unit} a unit type, {kind:ore|gas} the place of the word in its list. */
${kw}type ChatCapture<C extends string> = C extends \`\${infer N}:unit\` ? { readonly [K in N]: UnitType } : C extends \`\${infer N}:\${string}\` ? { readonly [K in N]: number } : { readonly [K in C]: number };
${kw}type ChatValues<P extends string> = P extends \`\${string}{\${infer C}}\${infer Rest}\` ? ChatCapture<C> & ChatValues<Rest> : {};
__STATS_TYPES__
${kw}interface ProgramOptions {
  /**
   * Who the program runs for. One player: one thread, as that player, while that player is in the
   * game. With no owner the program is the map's own: it runs as P1 for as long as anyone is in
   * the game, P1 or not. AllPlayers, a force (players.Force1) or a list of players: the program
   * runs once for each of them at the same time, CurrentPlayer is that player, and every variable
   * is per player — each player has
   * their own copy (a variable declared with shared() is one they all share).
   */
  owner?: Player | readonly Player[];
  /** What the program is called: in the Explorer's list, and by a test — sim.program("waves"). */
  name?: string;
}
`;
}

const COLOR_NAMES = Object.keys(PLAYER_COLORS).map((w) => JSON.stringify(w)).join(" | ");
const TEXT_COLOR_TABLE = Object.entries(TEXT_COLORS).map(([w, n]) => `readonly ${w}: ${n}`).join("; ");
const COLOR_TABLE = Object.keys(PLAYER_COLORS).map((w) => `readonly ${w}: PlayerColor`).join("; ");

function choiceTypes(kw: string): string {
  const out: string[] = [];
  for (const [kind, name] of Object.entries(CHOICE_TYPES) as [ArgKind, string][]) {
    out.push(`${kw}type ${name} = ${choiceWords(kind).map((w) => JSON.stringify(w)).join(" | ")};`);
  }
  return out.join("\n");
}

function functions(kw: string): string {
  return `
/**
 * Define one trigger. The script's triggers become a contiguous, generated block of the
 * map's trigger list in the order they are defined; hand-made triggers around it are left alone.
 * @param players The player or players the trigger runs for.
 * @param conditions Up to 16 conditions; a trigger with none never fires.
 * @param actions Up to 64 actions.
 * @param options Execution flags: { preserve: true } is the same as a preserveTrigger() action.
 */
${kw}function trigger(players: Player | readonly Player[], conditions: Conditions, actions: Actions, options?: TriggerOptions): Trigger;
/**
 * Code that runs in the game, every frame, from where it left off. Inside the arrow,
 * variables hold whole numbers (32-bit and signed, wrapping at the ends; u8, u16 and u32 are
 * the other widths), booleans, text, units and arrays (a const computed from them is
 * one too, and cannot be reassigned; \`let p = { lives: 3 }\` is a record of them); if / else,
 * while, do, for, switch, break, continue, ?: and functions (arguments passed by value,
 * return values allowed) all work; conditions go in an if or while and
 * actions stand as statements. The body runs until it sleeps or ends, all within one frame:
 * a loop runs to completion at once, so a loop that goes on for ever needs a sleep() inside
 * it — \`while (true) { …; sleep(frames(1)); }\` is a game loop. Arithmetic: + − × / %,
 * Math.min / max / abs, clamp(). Everything the body reads from outside (constants, helpers,
 * conditions, actions) is computed when you build, so
 * it cannot depend on the variables, except the amount of setResources / setDeaths /
 * setScore / setCountdownTimer, the unit count of createUnit / killUnitAt / removeUnitAt /
 * giveUnits and an action's player, location and unit type, which can be variables, and the text
 * of displayText() / print(), which can hold the program's numbers. The game's own values are reads:
 * minerals(P1), deaths(P1, unit), … and what the players do: keyPressed(), clicked(), mouse(), chatted().
 *
 * A map with a program in it needs StarCraft: Remastered. trigger() makes ordinary triggers that play anywhere.
 */
${kw}function program(body: () => void, options?: ProgramOptions): void;
/**
 * A function that runs in the game, for programs to call — from any file, imported like any
 * other: \`export const award = game((p: Player, n: number) => { setResources(p, "add", n, "ore"); })\`.
 * Its body follows program()'s rules; arguments pass by value and it may return a value. Calling it when the script is built is an error.
 */
${kw}function game<F extends (...args: any[]) => unknown>(body: F): GameFunction<F>;
/** Three preserved triggers of sixty-two Wait(0) each: the game goes through the trigger list every 2 frames instead of every 31. Owned by one player whose triggers never wait: a player has one wait slot. */
${kw}function hyperTriggers(owner?: Player): void;
/** A coin toss, inside program() only: \`flag = random()\`, \`if (random() && …)\`. */
${kw}function random(): boolean;
/** A whole number from 0 to n − 1, picked by the game; inside program() only: \`let lane = random(3)\`. n may be a variable; 0 gives 0. */
${kw}function random(n: number): number;
/** A length of time in seconds, for sleep(): twenty-four frames a second at Fastest. */
${kw}function seconds(n: number): Duration;
/** A length of time in minutes, for sleep(). */
${kw}function minutes(n: number): Duration;
/** A length of time in frames of the game, for sleep(): sleep(frames(1)) ends this frame's turn and goes on in the next. */
${kw}function frames(n: number): Duration;
/** @deprecated The same as frames(): a program's clock is the frame. */
${kw}function cycles(n: number): Duration;
/**
 * Pause the program, inside program() only: the statements after it run that much later, and nothing
 * else of this program runs meanwhile (other programs and triggers go on). \`while (true) { spawn(); await sleep(seconds(15)); }\`
 * is a wave every fifteen seconds. Unlike wait(), it takes nothing from the triggers: a Wait uses the player's one wait slot.
 * In an async function it is awaited; in a program that is not async, \`sleep(…)\` on its own pauses as before.
 */
${kw}function sleep(duration: Duration): Promise<void>;
/**
 * Wait for the next frame — the same as sleep(frames(1)), as a frame loop reads:
 * \`while (true) { …draw…; await nextFrame(); }\`. Inside program() only.
 */
${kw}function nextFrame(): Promise<void>;
/**
 * Wait until a condition holds, inside an async program only: \`await until(() => countUnits(P8, units.ZergZergling) === 0)\`.
 * The function is asked once now and then once every frame; the program goes on in the frame it answers true.
 * A condition on its own is asked again the same way: \`await until(bring(P1, units.AnyUnit, locations.Exit, ">=", 1))\`.
 */
${kw}function until(test: (() => boolean) | Condition): Promise<void>;
/**
 * A task that start() started: \`t.cancel()\` stops it where it is, \`t.running\` is true until it ends or is cancelled,
 * and \`await t\` waits for it to end. Kept in a variable, it is a number of the program, 0 for none.
 */
${kw}interface Task extends Promise<void> {
  readonly __task: true;
  /** Stop the task where it is. Nothing happens when it has ended already. */
  cancel(): void;
  /** True until the task ends or is cancelled. */
  readonly running: boolean;
}
/**
 * Start a task and go on without waiting for it, inside an async program only: \`start(wave(3))\`, or
 * \`start(async () => { … })\`. The arguments are worked out now; the task runs beside the program, from this frame on,
 * and keeps running after the program ends. \`void wave(3)\` starts one too, without a Task to keep.
 *
 * Each start() is a body of its own, and \`max\` of its tasks (16 unless said) can run at once: a start with all of
 * them running starts nothing, and the game says so. \`for (…) start(wave(n), { max: 40 })\`. A loop unrolled when the
 * script is built has a start() for each of its turns.
 */
${kw}function start(task: Promise<unknown> | (() => Promise<unknown>), options?: { max?: number }): Task;
/**
 * True on the frame its condition becomes true, false until it becomes false and true again. Inside program(), in an if:
 * \`if (rose(bring(…)))\`. In a task that is started again, or an async handler, it does not begin anew: use a variable.
 */
${kw}function rose(condition: Condition | boolean): boolean;
/**
 * True the first time its condition holds, never again. Inside program(), in an if. In an event's handler: once whoever
 * \`by\` is, or once a player if it asks about \`by\` (\`once(score[by] >= 10)\`) or the game (but a unit's hp).
 * In a task that is started again, or an async handler, it is neither once for each run nor once in all: use a variable,
 * made in the task or outside it.
 */
${kw}function once(condition: Condition | boolean): boolean;
/**
 * A shared variable: a number, true or false, or a list of them. At the top of a file it is every program's:
 * \`let score = shared(0)\`, and any program reads and writes it. In a program for several players it is
 * one for all of them, not one each.
 *
 * It starts as the game starts, at a value known when the script is built; a loop around the declaration does not
 * put it back. Programs run in the order they are written, each one's players in slot order: a write is seen at once by
 * what runs later in the frame, and by what ran before it on the next frame. A shared list has a fixed number of places:
 * \`shared([0, 0, 0])\`, and no push(). For a fraction say so:
 * \`let speed: fixed = shared(1.5)\`. Started with a player it holds a player: \`let turn = shared(P1)\`.
 * In a test: \`sim.program("waves").score\`, of any program that uses it.
 */
${kw}function shared<T extends number>(initial: T): SharedAs<T>;
${kw}function shared(initial: boolean): boolean;
${kw}function shared<T extends number>(initial: T[]): SharedAs<T>[];
${kw}function shared(initial: boolean[]): boolean[];
/** What a shared() value is from its start on: a player stays one, and any other number is a number. */
${kw}type SharedAs<T> = "__kind" extends keyof T ? (T extends { readonly __kind?: infer K } ? ("player" extends K ? Player : number) : number) : number;
/** The value kept within low … high: Math.min(Math.max(value, low), high). Works on variables inside program() and on numbers outside. */
${kw}function clamp(value: number, low: number, high: number): number;
/** The same 32 bits read as a u32: u32(-1) is 4 294 967 295. Costs nothing in a program; \`x >>> 0\` says the same. */
${kw}function u32(value: number): u32;
/** The same 32 bits read as a signed number: i32(4294967295) is -1. Costs nothing in a program; \`x | 0\` of a u32 says the same. */
${kw}function i32(value: number): number;
/** A whole number as a fixed one, so that what is computed with it keeps the fraction: 3 / 2 is 1, 3 / fixed(2) is 1.5. Costs a shift in a program. */
${kw}function fixed(value: number): fixed;
/**
 * Reads, inside program() only: a value the game holds, read when the line runs. Use it wherever a
 * number goes — \`let ore = minerals(P1)\`, \`if (minerals(CurrentPlayer) > price * 2)\`,
 * \`setResources(P2, "set", minerals(P1), "ore")\`. Every condition that compares a quantity is
 * also a read when called without its comparison and amount: \`deaths(P1, units.TerranMarine)\`,
 * \`bring(P1, units.AnyUnit, locations.Base)\`, \`score(P1, "kills")\`, \`countdownTimer()\`.
 * What to read — the player, the unit, the location — is known when you build.
 */
/** A player's minerals. */
${kw}function minerals(player: Player): number;
/** A player's gas. */
${kw}function gas(player: Player): number;
/** A player's minerals, gas, or both added up: what accumulate() compares. */
${kw}function resources(player: Player, resource: ResourceKind | number): number;
/**
 * How many units of a type a player has — at a location (what bring() compares) or anywhere (what command() compares). At a
 * location counts every unit that touches it, one at its edge too; unitsAt() and first({ at }) take the units whose centre is inside.
 */
${kw}function countUnits(player: Player, unit: UnitType, location?: Location): number;
/** How many units of a type a player has killed: what kill() compares. */
${kw}function kills(player: Player, unit: UnitType): number;
/** The countdown timer, in game seconds: what countdownTimer() compares. A game second is sixteen frames, so at Fastest the timer runs about one and a half times as fast as sleep(seconds()). */
${kw}function countdown(): number;
/** Game seconds since the start: what elapsedTime() compares. A game second is sixteen frames: after sleep(seconds(14)) at Fastest it reads about 21. */
${kw}function elapsed(): number;
/** The race a player is playing, as one of races.*: \`if (race(CurrentPlayer) == races.Zerg)\`. */
${kw}function race(player: Player): Race;
/** What holds a player's slot, as one of slots.*: \`if (slot(P3) == slots.Computer)\` — a melee computer and a Use Map Settings one alike. */
${kw}function slot(player: Player): Slot;
/** Whether a person plays this slot. */
${kw}function isHuman(player: Player): boolean;
/** Whether the player has left the game (P1 … P8). A computer never does. */
${kw}function hasLeft(player: Player): boolean;
/**
 * A player's supply as the top bar shows it: "used", "max" (the cap, 200 unless the map changed it)
 * or "provided" (by depots, overlords, pylons). Of the race the player plays unless one is given.
 */
${kw}function supply(player: Player, of?: "used" | "max" | "provided", race?: Race): number;
/** The races, as race() returns them and supply() takes them. */
${kw}const races: { readonly Zerg: Race; readonly Terran: Race; readonly Protoss: Race };
/** What a slot can hold, as slot() returns it. */
${kw}const slots: { readonly Empty: Slot; readonly Computer: Slot; readonly Human: Slot; readonly Rescuable: Slot; readonly Neutral: Slot };
/**
 * Units on the map, inside program() only. Each of these looks through the game's 1700 unit slots when the
 * line runs — once or a few times a second is nothing, every frame for every player adds up (the editor
 * notes it there). The player and the location can be variables, the unit type is known when you build. A loop
 * over units runs within the frame: no sleep() inside it.
 */
/**
 * What unitsAt(), unitsOf() and allUnits() give: the units of the game the filter matches, as they are when the line
 * runs. They come in no order, so there is no place and no sort; filter() keeps them in an array of the program.
 */
${kw}interface UnitSet extends Iterable<Unit> {
  /** \`unitsOf(P1).forEach((u) => u.heal(10));\` */
  forEach(fn: (unit: Unit) => void): void;
  some(fn: (unit: Unit) => boolean): boolean;
  every(fn: (unit: Unit) => boolean): boolean;
  /** One that matches, or null. */
  find(fn: (unit: Unit) => boolean): Unit | null;
  /** The ones that match, kept in an array: \`const weak = unitsOf(P1).filter((u) => u.hp < 20);\` */
  filter(fn: (unit: Unit) => boolean): Unit[];
  /** A number from each, in an array. */
  map(fn: (unit: Unit) => number): number[];
  map(fn: (unit: Unit) => boolean): boolean[];
  /** \`const hp = unitsOf(P1).reduce((sum, u) => sum + u.hp, 0);\` */
  reduce(fn: (so: number, unit: Unit) => number, start: number): number;
  reduce(fn: (so: boolean, unit: Unit) => boolean, start: boolean): boolean;
}
/**
 * The units inside a location: \`for (const u of unitsAt(locations.Pen, { owner: P2 })) u.kill();\` A unit is inside when its
 * centre is, so one just stepping in is counted by bring() and countUnits() a little before it is here.
 */
${kw}function unitsAt(location: Location, filter?: Omit<UnitFilter, "at">): UnitSet;
/** A player's units: \`for (const u of unitsOf(CurrentPlayer, { type: units.TerranMarine })) u.heal(10);\` */
${kw}function unitsOf(player: Player, filter?: Omit<UnitFilter, "owner">): UnitSet;
/** Every unit on the map the filter matches. */
${kw}function allUnits(filter?: UnitFilter): UnitSet;
/** The first unit the filter matches, or null; a set of units — \`first(unitsAt(locations.Base, { owner: P1 }))\` — is its filter. \`at\` goes by the unit's centre, as unitsAt() does. */
${kw}function first(filter?: UnitFilter | UnitSet): Unit | null;
/** The unit of a type nearest to the centre of a location, or null; units.AnyUnit for any type. */
${kw}function nearest(unit: UnitType, location: Location, filter?: Omit<UnitFilter, "type">): Unit | null;
/** One of the units the filter matches, picked by the game, or null. */
${kw}function randomUnit(filter?: UnitFilter | UnitSet): Unit | null;
/**
 * The game's own tables, inside program() only: what a unit type costs, what a weapon does, a player's
 * upgrades. Read a field as a number, assign to it, += it: \`stats(units.TerranMarine).minerals = 25;\`
 * \`stats(weapons.GaussRifle).damage += 2;\` \`stats(P1).upgrades[upgrades.TerranInfantryWeapons] = 3;\`
 * A write lasts for the game. Only fields seen working in StarCraft: Remastered are here.
 */
${kw}function stats(unit: UnitType): UnitTypeStats;
${kw}function stats(weapon: Weapon): WeaponStats;
${kw}function stats(upgrade: Upgrade): UpgradeStats;
${kw}function stats(tech: Tech): TechStats;
${kw}function stats(player: Player): PlayerStats;
/**
 * How much of each damage type reaches the hit points of each size of unit, in percent, one table for the whole game:
 * \`damageTable.explosive.small = 150;\` is half as much again. Armor comes off first, shields take everything whatever is
 * here, and a hit always costs half a point, so 0 is not immunity. Changing ignoreArmor changes Psionic Storm and Irradiate too.
 */
${kw}const damageTable: { readonly [type in "normal" | "explosive" | "concussive" | "ignoreArmor" | "independent"]: {
${TABLE_FIELDS.damage.map((f) => `  /** ${f.doc} */\n  ${f.name}: number;`).join("\n")}
} };
/**
 * A weapon of the map's own, at the top of a file: \`const heavy = defineWeapon({ from: units.ProtossPhotonCannon, damage: 40 });\`
 * It starts as a copy of \`from\`, a weapon or the unit type that has it, and the fields written here change the copy. Give it
 * to a unit type inside a program: \`stats(units.ProtossPhotonCannon).groundWeapon = heavy;\` A map has room for fourteen. By
 * name, the towers' weapons are weapons.STSPhotonCannon, SubterraneanTentacle (Sunken Colony), SeekerSpores (Spore Colony) and LongboltMissile (Missile Turret).
 */
${kw}function defineWeapon(weapon: { from: Weapon | UnitType } & Partial<WeaponStats>): Weapon;
/**
 * For a library: a location of the map's first 63 that the map does not use, taken when the script is
 * built, so the library's users never have to give it one. The same reason gives the same location; the
 * reason is what the map's requirements show. \`const spot = reserveLocation("fog: where each brush is made");\`
 */
${kw}function reserveLocation(why: string): Location;
/**
 * A video the script imports, when the script is built: \`import badApple from "./bad-apple.video"\`.
 * A .video file is made by Import Video… in the Explorer — the frames the editor decoded, a tile a pixel,
 * ink or not, a frame for every frame of the game — and kept in the map with the script.
 */
${kw}interface Video {
  /** Tiles across. */
  readonly width: number;
  /** Tiles down. */
  readonly height: number;
  /** How many frames. */
  readonly length: number;
  /** How long a frame shows, in milliseconds: 42 is a frame of the game on Fastest. */
  readonly frameMs: number;
  /** How long the whole video plays, in seconds. */
  readonly seconds: number;
  /** Frame i as rows of text, # ink and . not: what fog.picture takes. When the script is built. */
  frame(i: number): readonly string[];
}
/**
 * An image the script imports, when the script is built: \`import logo from "./logo.image"\`.
 * An .image file is made by Import Video… in the Explorer from a picture — its pixels at the size
 * chosen, in grey or in colour, with its transparency — and kept in the map with the script.
 * Everything here is worked out when the script is built; what reaches the game is what the
 * script makes of it: \`fog.picture(logo.scale(64).threshold(140))\`.
 */
${kw}interface Image {
  /** Pixels across. */
  readonly width: number;
  /** Pixels down. */
  readonly height: number;
  /** Whether it was kept in colour; when not, a pixel's red, green and blue are its grey. */
  readonly color: boolean;
  /** Whether any pixel is less than opaque. */
  readonly transparent: boolean;
  /** Pixel (x, y)'s grey, 0 black to 255 white. (0, 0) is the top left. */
  grey(x: number, y: number): number;
  /** Pixel (x, y)'s colour, each 0 to 255. */
  rgb(x: number, y: number): { readonly r: number; readonly g: number; readonly b: number };
  /** How opaque pixel (x, y) is: 0 transparent to 255. A pixel under 128 is never ink. */
  alpha(x: number, y: number): number;
  /** The part of the image width × height pixels in size whose top left is (x, y). */
  crop(x: number, y: number, width: number, height: number): Image;
  /** The image at another size (up to 1024 each way), each pixel the average of what it covers; height kept in shape when left out. */
  scale(width: number, height?: number): Image;
  /** The image mirrored: "horizontal" swaps left and right, "vertical" top and bottom. */
  flip(axis: "horizontal" | "vertical"): Image;
  /** The image turned clockwise. */
  rotate(turn: 90 | 180 | 270): Image;
  /** Light for dark: each colour 255 minus itself. */
  invert(): Image;
  /**
   * Rows of text for fog.picture, # the ink: with light ink (the default) a pixel whose grey is
   * level or more, with dark ink one under it. \`logo.threshold(100, { ink: "dark" })\`
   */
  threshold(level?: number, options?: { readonly ink?: "light" | "dark" }): readonly string[];
  /** Rows of digits, a pixel each from 0 (darkest) to count − 1 (lightest), . where it is transparent: 2 to 10 tones. */
  tones(count: number): readonly string[];
  /**
   * Rows of text for fog.picture that show grey: the image cut into cells (cellHeight one more than the width
   * when left out, as the fog's brushes are), each lit by one brush or none — larger for lighter, the largest
   * running into its neighbours — what one cell misses handed on to the next so an area's share of light is
   * its grey. fog.picture draws it a brush a cell at most: 6 × 7 cells over 128 × 96 tiles are about 300.
   * { diffuse: false }: each cell by its own grey alone, an even grid whose greys come in steps.
   * \`fog.picture(photo.halftone(6))\`
   */
  halftone(cellWidth: number, cellHeight?: number, options?: { readonly diffuse?: boolean }): readonly string[];
}
/**
 * Notes when the script is built, imported from a MIDI file (\`import tune from "./tune.notes"\`, made by
 * Import Video… from a .mid): each track's notes, in beats from the start. \`music.midi(tune, { Piano: keys })\`
 * makes a song of the tracks it names, each played by an instrument.
 */
${kw}interface Notes {
  /** The tempo the file starts at, beats a minute. */
  readonly bpm: number;
  /** Quarter notes a bar, by the file's time signature (4 for 4/4, 3 for 6/8). */
  readonly beats: number;
  /** How often the tempo changes later in the file: a song plays at one tempo, the first. */
  readonly tempoChanges: number;
  readonly tracks: readonly NotesTrack[];
  /** The MIDI file it came from. */
  readonly source?: string;
}

/** A track of imported notes: one channel of one track of the MIDI file. */
${kw}interface NotesTrack {
  /** Its name in the file (unique among the tracks), or "Track 2", "Track 1 channel 3". */
  readonly name: string;
  /** 1 … 16. */
  readonly channel: number;
  /** The General MIDI instrument the file asks for, 1 (piano) … 128. */
  readonly program: number;
  /** Whether it is on channel 10, the drums. */
  readonly drums: boolean;
  /** Its notes in the order they start: \`at\` and \`beats\` in beats (quarter notes), \`pitch\` the MIDI number (60 is C4), \`note\` its name, \`velocity\` 1 … 127. */
  readonly notes: readonly { readonly at: number; readonly beats: number; readonly pitch: number; readonly note: string; readonly velocity: number }[];
}

/**
 * A sound when the script is built: imported (\`import boom from "./boom.sound"\`, made by Import Video… in
 * the Explorer from any sound file) or made by tone(), noise() and silence(). Every method makes a new clip.
 * A program plays one with playWav(boom); the build puts each clip it plays in the map once.
 * In the game a sound starts within 21 ms of its frame; playing it again adds a second copy beside the
 * first, and nothing stops one, so a clip's length and loudness are what is heard. 32 play at once, and
 * copies add with no limiter: keep peak under 1 where they overlap. A clip of 2 seconds or more that a
 * program plays goes in the map as Ogg Vorbis (Remastered plays it). A shorter one, or one a trigger()
 * plays (which 1.16.1 plays too, and it plays no Ogg), is a WAV: IMA ADPCM, a quarter of 16-bit, unless
 * that would distort it (the jumps of a square or saw wave) or it has two channels: then 16-bit.
 */
${kw}interface Clip {
  /** How long it plays. */
  readonly seconds: number;
  /** Samples a second. */
  readonly rate: number;
  /** 1, or 2 for a clip with a left and a right (pan(), or a mix with one). */
  readonly channels: 1 | 2;
  /** The loudest sample, 0 to 1; above 1 is cut off when the map's file is written. */
  readonly peak: number;
  /**
   * How loud it is as a whole, in LUFS (ITU-R BS.1770, the figure EBU R 128 and the streaming services use): −14 to
   * −16 for music heard on its own, −23 for broadcast. One channel is measured as the game plays it, from both
   * sides. Reading it works the samples out.
   */
  readonly lufs: number;
  /** The part from \`from\` to \`to\` seconds (the end when left out). */
  trim(from: number, to?: number): Clip;
  /** Louder or quieter: 0.5 is half as loud, 2 twice. The game plays it as loud as written. */
  gain(factor: number): Clip;
  /** Rising from silence over the first \`inSeconds\`, falling to it over the last \`outSeconds\`. */
  fade(inSeconds: number, outSeconds?: number): Clip;
  /** Played backwards. */
  reverse(): Clip;
  /** Higher or lower by semitones, as a sampler plays a note: 12 is an octave up and half as long. */
  pitch(semitones: number): Clip;
  /** This clip, then each of these after it. */
  then(...clips: Clip[]): Clip;
  /** \`other\` played over this one, starting \`at\` seconds in (0 when left out). */
  mix(other: Clip, at?: number): Clip;
  /** Played \`times\` times, one after another. */
  repeat(times: number): Clip;
  /**
   * Its loudness through time, a straight line between [seconds, level] points — an instrument's attack,
   * decay, sustain and release: \`tone("C4", 0.5).envelope([0, 0], [0.01, 1], [0.1, 0.6], [0.4, 0.6], [0.5, 0])\`
   */
  envelope(...points: readonly (readonly [number, number])[]): Clip;
  /**
   * Where it is heard, −1 left to 1 right: a balance, the far side turned down, so 0 is the clip as it
   * was. The clip then has two channels.
   */
  pan(position: number): Clip;
  /** Its two channels as one. */
  mono(): Clip;
  /**
   * Never louder than \`ceiling\` (0.84, −1.5 dB, when left out), between the samples too: turned down smoothly over the 5 ms before
   * each peak that would go over, and back up over \`release\` seconds (0.1). What a mix goes through last,
   * so that the parts can add up without cutting off: \`mixdown(parts).limit()\`.
   */
  limit(options?: { readonly ceiling?: number; readonly release?: number }): Clip;
  /**
   * The same clip, put in the map as Ogg Vorbis at \`quality\`, −1 … 10 (5, about 160 kbit/s for two channels, when
   * left out): 4 is about 130, 3 about 110 — smaller files, for clips many of which play at once. However short it is
   * (a clip shorter than two seconds is otherwise a WAV).
   */
  ogg(quality?: number): Clip;
  /** Louder or quieter, so its loudest sample is \`peak\` (0.84, −1.5 dB, when left out). */
  normalize(peak?: number): Clip;
  /** In the map as a WAV however long it is, for StarCraft 1.16.1, which plays no Ogg. */
  wav(): Clip;
  /**
   * A filter. "lowpass" keeps what is below \`cutoff\` hertz, "highpass" what is above, "bandpass" what is
   * near it, "notch" all but it — \`cutoff\` a number, or [seconds, hertz] points to sweep it (a synth's
   * filter opening: \`saw.filter("lowpass", [[0, 300], [0.1, 4000], [0.6, 800]], { resonance: 0.6 })\`);
   * \`resonance\` 0 to 1 rings at the cutoff. "lowshelf" and "highshelf" turn everything below or above
   * \`cutoff\` up or down by \`gain\` dB, "peak" what is around it, \`q\` wide (0.707).
   */
  filter(type: "lowpass" | "highpass" | "bandpass" | "notch" | "lowshelf" | "highshelf" | "peak", cutoff: number | readonly (readonly [number, number])[], options?: { readonly resonance?: number; readonly gain?: number; readonly q?: number }): Clip;
  /**
   * Saturation, \`dB\` of push (6 warm, 18 gritty, 30 fuzz): quiet parts as they were, loud ones rounded
   * off toward a square — the harmonics a guitar amp or a tape adds.
   */
  drive(dB: number): Clip;
  /**
   * An echo \`seconds\` later (a beat's worth: 60 / bpm), each repeat \`feedback\` as loud (0.35) and a little
   * duller (\`tone\`, the hertz kept, 5 000), \`mix\` its level (0.35). \`pingPong\`: left, right, left (two
   * channels). The clip gets longer by the repeats.
   */
  delay(seconds: number, options?: { readonly feedback?: number; readonly mix?: number; readonly tone?: number; readonly pingPong?: boolean }): Clip;
  /**
   * A plate reverb: the room around the sound, different left and right (two channels), the clip longer
   * by its tail. \`decay\` 0 to 1 (0.6; 0.3 a small room, 0.9 a hall), \`damping\` 0 to 1 (0.4: how fast the
   * top dies), \`predelay\` seconds before it starts (0.015), \`mix\` the reverb's level (0.3), \`dry\` the
   * clip's (1), \`width\` 0 to 1 (1).
   */
  reverb(options?: { readonly decay?: number; readonly damping?: number; readonly predelay?: number; readonly mix?: number; readonly dry?: number; readonly width?: number }): Clip;
  /** A chorus: copies a few ms late and wobbling, left and right apart (two channels). \`speed\` Hz (0.8), \`depth\` seconds (0.003), \`mix\` (0.5). */
  chorus(options?: { readonly speed?: number; readonly depth?: number; readonly mix?: number }): Clip;
  /**
   * A compressor: above \`threshold\` dB (−18), every \`ratio\` dB louder (4) comes out one, turned down
   * over \`attack\` seconds (0.005) and back over \`release\` (0.12), eased over a \`knee\` dB wide (6);
   * \`makeup\` dB after (0). Evens a part out, or glues a mix.
   */
  compress(options?: { readonly threshold?: number; readonly ratio?: number; readonly attack?: number; readonly release?: number; readonly knee?: number; readonly makeup?: number }): Clip;
  /** Louder or quieter as a whole, so its loudness (\`lufs\`) is \`lufs\`: \`mix.loudness(-15).limit()\`. */
  loudness(lufs: number): Clip;
  /**
   * Turned down while \`key\` sounds — up to \`depth\` dB (6) when the key is at \`threshold\` dB (−30) or over, less in
   * proportion when it is quieter, following it over \`attack\` (0.01) and \`release\` (0.15) seconds: room made for a
   * melody in what plays under it. \`pads.duck(lead, { depth: 5 })\`
   */
  duck(key: Clip, options?: { readonly depth?: number; readonly threshold?: number; readonly attack?: number; readonly release?: number }): Clip;
  /**
   * What a piano's strings add while its sustain pedal is down: each string, A0 to E6, answers the partials of the
   * notes that fall on its own and rings on, until the pedal comes up and the dampers stop it. \`pedal\`: [down, up]
   * in seconds; \`amount\` how loud a string answers (0.25), \`decay\` seconds it rings (3). Two channels, the
   * low strings to the left. \`music.sampled\` does this itself with its \`resonance\` option.
   */
  resonance(options: { readonly pedal: readonly (readonly [number, number])[]; readonly amount?: number; readonly decay?: number }): Clip;
}
/**
 * When the script is built: a tone of \`pitch\` — hertz, or a note's name: "A4" (440), "C#5", "Eb3" — for
 * \`seconds\`, or [seconds, pitch] points to glide (a kick's drop: [[0, 150], [0.08, 45]]). wave: "sine"
 * (the default), "square", "triangle" or "saw"; volume 0 to 1 (0.5). \`voices\` copies (1 to 16) spread
 * \`detune\` cents apart from lowest to highest (20), and \`width\` 0 to 1 across left and right: a
 * supersaw is \`tone("A3", 1, { wave: "saw", voices: 7, detune: 30, width: 0.8 })\`.
 *   const beep = tone("A5", 0.1, { wave: "square", volume: 0.3 }).fade(0, 0.05);
 */
${kw}function tone(pitch: number | string | readonly (readonly [number, number | string])[], seconds: number, options?: { readonly wave?: "sine" | "square" | "triangle" | "saw"; readonly volume?: number; readonly rate?: number; readonly voices?: number; readonly detune?: number; readonly width?: number }): Clip;
/**
 * When the script is built: two-operator FM — a sine whose phase another, \`ratio\` times its pitch,
 * pushes by \`index\` (2; or [seconds, index] points, bright at the start and mellow after). ratio 1 a
 * reed or an electric piano, 3.5 or 7 a bell, 0.5 a bass; \`feedback\` 0 to 2 gives the push an edge.
 *   const bell = fm("E5", 2, { ratio: 3.5, index: [[0, 6], [2, 0.3]], volume: 0.3 }).fade(0, 1.5);
 */
${kw}function fm(pitch: number | string | readonly (readonly [number, number | string])[], seconds: number, options?: { readonly ratio?: number; readonly index?: number | readonly (readonly [number, number])[]; readonly feedback?: number; readonly volume?: number; readonly rate?: number }): Clip;
/**
 * When the script is built: a plucked string (Karplus–Strong) — a guitar, a harp, a koto. \`brightness\`
 * 0 to 1 (0.5), \`decay\` seconds to fade away (2).
 */
${kw}function pluck(pitch: number | string, seconds: number, options?: { readonly brightness?: number; readonly decay?: number; readonly volume?: number; readonly rate?: number }): Clip;
/** When the script is built: noise for \`seconds\` (the same every build) — with fade(), a hit or a burst. */
${kw}function noise(seconds: number, options?: { readonly volume?: number; readonly rate?: number }): Clip;
/** When the script is built: nothing for \`seconds\`, to put a gap between clips: \`a.then(silence(0.2), b)\`. */
${kw}function silence(seconds: number, options?: { readonly rate?: number }): Clip;
/**
 * When the script is built: clips laid over one another, each from its own time in seconds, as one clip —
 * a song mixed before the game, every note exactly in time. \`mixdown([{ clip: kick, at: 0 }, { clip: hat, at: 0.25 }])\`
 * At the first part's rate, or \`rate\`; two channels when a part has two. \`seconds\`: that long at least.
 */
${kw}function mixdown(parts: readonly { readonly clip: Clip; readonly at: number }[], seconds?: number, rate?: number): Clip;
/**
 * Clips the game will play together, each from its time — the bars of a song played one after another and the layers
 * over them — each turned down by one gain, so what they add up to never goes over \`peak\` (0.84, −1.5 dB), between
 * the samples too: what a limiter does for a mix, for sounds the game adds up itself. Never turned up. The same clip
 * given twice comes back as one. \`over\`: clips that may play on top, each at any of its times (a stinger on any bar
 * line), room left for them too; they come back after the parts, turned down with them. \`lufs\`: instead the one gain,
 * up or down, that brings them together to that loudness — sections of a piece rendered apart, kept as loud against
 * one another as they were played. When the script is built: \`const [a, b] = together([{ clip: x, at: 0 }, { clip: y, at: 1 }])\`
 */
${kw}function together(parts: readonly { readonly clip: Clip; readonly at: number }[], options?: { readonly peak?: number; readonly lufs?: number; readonly over?: readonly { readonly clip: Clip; readonly at: readonly number[] }[] }): Clip[];
/** A brush of cover(): which of the shapes (0 the first), centred on tile (x, y) of the picture. */
${kw}interface Brush { readonly x: number; readonly y: number; readonly shape: number }
/**
 * When the script is built: the brushes whose union is a picture's ink — rows of text, # the ink — each one
 * of \`shapes\` (rows of text, # its tiles and @ its centre, a row one run of tiles) lying on ink only. Ink
 * thinner than the first shape gets the first shape on it anyway. Greedy, the largest gain first. For a
 * renderer of a library's own: fog.picture is this with the game's sight ranges.
 *   cover([".##.", "####"], [["#@#"]])   // brushes of a 3-wide bar
 * Of a video, each frame's brushes (worked out once while the file and the shapes stay the same).
 */
${kw}function cover(picture: readonly string[], shapes: readonly (readonly string[])[]): readonly Brush[];
${kw}function cover(video: Video, shapes: readonly (readonly string[])[]): readonly (readonly Brush[])[];
/** The player colours stats(player).color takes. */
${kw}const colors: { __COLOR_TABLE__ };
/**
 * A player's name, for a text a program shows: displayText(\`\${name(CurrentPlayer)} wins\`). The game
 * fills it in when the text is shown, so it works inside program() only.
 */
${kw}function name(player: Player): string;
/** The colour code of a player's colour, for a text a program shows: \`\${color(P2)}\${name(P2)}\`. Inside program() only. */
${kw}function color(player: Player): string;
/**
 * Show text, inside program() only. Like displayText(), whose text may hold the program's numbers too —
 * displayText(\`\${gold} gold left\`) — but for someone else, or in the middle of the screen where the
 * game's own messages ("Not enough minerals") appear: print(\`Wave \${wave}\`, { to: AllPlayers, position: "center" }).
 */
${kw}function print(text: string, options?: { to?: Player; position?: "chat" | "center" }): void;
/**
 * The colours a text in the game takes, as their colour codes: for an array that holds a colour a cell,
 * \`board[i] = textColors.orange\`, and \`<cell color={board[i]} />\` shows it (0 is an empty cell).
 * grey ends what colour a line can change: everything after it on its line stays grey.
 */
${kw}const textColors: { __TEXT_COLORS__ };
/** A colour of a text: one of textColors' names, or a colour code (0 for none). */
${kw}type TextColor = keyof typeof textColors | number;
/** What a program shows on the screen, redrawn by the game as the program's variables change. */
${kw}const ui: {
  /**
   * Show a text in the player's text lines, top left, and keep it there: the function is worked out again every
   * frame from the program's variables, and shown when it changed. Inside an async program only, as a task: it keeps
   * going after the program moves on, and the Task it gives back stops it (\`board.cancel()\`). Eleven lines: one
   * player's text lines are this text's only, so give a player one ui.lines at a time.
   *
   *   ui.lines(P1, () => (
   *     <>
   *       <line color="yellow">Score {score}</line>
   *       {rows.map((r) => <line>{r.map((c) => <cell color={c} />)}</line>)}
   *     </>
   *   ));
   */
  lines(player: Player, view: () => string): Task;
};
/** A unit as it was when it died, which is what on.died() hands its function: the unit itself is gone. */
${kw}interface DeadUnit {
  readonly type: UnitType;
  readonly owner: Player;
  /** Where it died, in pixels (32 a tile). */
  readonly x: number;
  readonly y: number;
}
/** How many async handlers wait at once (16, up to 255), each a copy of the code; per player if on.killed() has \`by\` or on.attacked() prints to that player. */
${kw}interface EventOptions { max?: number }
/** What on.order() looks for: a unit filter and, if you like, the order the unit takes up. */
${kw}interface OrderFilter extends UnitFilter { order?: Order }
/** What on.killed() and on.attacked() look for: a unit filter and, if you like, the player who did it. */
${kw}interface KillFilter extends UnitFilter { by?: Player }
/**
 * What happens in the game, as it happens: on.created(…), on.died(…), on.chat(…) and the rest each runs its function for
 * every time it happens from the next frame on. Each is a task (it keeps listening after the program moves on, and the
 * Task it gives back stops it), inside an async program — or at the top of a script, where it listens from the start
 * of the game as a program of its own. A function that is not async runs within the frame, once for each time; an
 * async one is started as a task each time, so it can wait: \`max\` of them at once.
 */
${kw}const on: {
  /**
   * A unit comes onto the map — made by an action or a program, trained, hatched, landed, placed by a test — and the
   * function is handed it in the next frame. A unit in a transport or a hangar comes on when it first comes out.
   * \`on.created(units.ZergZergling, (u) => { u.energy = 50; })\`
   */
  created(handler: (unit: Unit) => void, options?: EventOptions): Task;
  created(filter: UnitType | UnitFilter, handler: (unit: Unit) => void, options?: EventOptions): Task;
  /**
   * A unit dies or is removed, and the function is handed what it was and where, in the next frame — once for every
   * unit on.created() would have been handed. The filter is of the unit as it died.
   * \`on.died({ owner: P8 }, async (u) => { await sleep(seconds(2)); createUnit(P8, u.type, 1, locations.Spawn); })\`
   */
  died(handler: (unit: DeadUnit) => void, options?: EventOptions): Task;
  died(filter: UnitType | UnitFilter, handler: (unit: DeadUnit) => void, options?: EventOptions): Task;
  /**
   * A unit is killed in a fight — shot, burned, caught in a storm — and the function is handed what it was, where, and
   * the player whose attack killed it, also when that attack lands after the unit that fired it is gone. A unit a trigger
   * or a program kills or removes, one that goes down with its transport, or one Spawn Broodlings takes is not
   * handed on (on.died() hears every one); nor is one its own player killed (a storm on your own units), for which the
   * game keeps no attacker, as it counts no kill. Whose a shot is that outlives its unit is read from the counts of kills(): of a type whose
   * counts the map writes itself, with setMemory(), \`by\` is who hurt the unit before that shot.
   * \`on.killed({ owner: P8, by: P1 }, (u, by) => setResources(by, "add", 25, "ore"))\`
   */
  killed(handler: (unit: DeadUnit, by: Player) => void, options?: EventOptions): Task;
  killed(filter: UnitType | KillFilter, handler: (unit: DeadUnit, by: Player) => void, options?: EventOptions): Task;
  /**
   * A unit takes up a new order — told to move, starting to cast, sieging, going back to guard — and the function is
   * handed it in the next frame, with the order it took up and the one it had. An order held for less than a frame is
   * not seen. This looks at every unit on the map each frame: the hint says what it costs.
   * \`on.order(units.ProtossHighTemplar, orders.CastPsionicStorm, (u) => print("Storm!"))\`
   */
  order(handler: (unit: Unit, order: Order, was: Order) => void, options?: EventOptions): Task;
  order(filter: UnitType | OrderFilter, handler: (unit: Unit, order: Order, was: Order) => void, options?: EventOptions): Task;
  order(filter: UnitType | UnitFilter, order: Order, handler: (unit: Unit, order: Order, was: Order) => void, options?: EventOptions): Task;
  /**
   * A unit turns into another type and stays the same unit: a Siege Tank sieging, a Larva becoming an egg and the egg
   * its unit, a Drone becoming a building, a High Templar becoming an Archon (its partner leaves, as on.died() hears).
   * The function is handed the unit, now of its new type, and the type it was. The filter is of the new type.
   * \`on.morphed(units.TerranSiegeTankSiegeMode, (u) => print("Sieged"))\`
   */
  morphed(handler: (unit: Unit, was: UnitType) => void, options?: EventOptions): Task;
  morphed(filter: UnitType | UnitFilter, handler: (unit: Unit, was: UnitType) => void, options?: EventOptions): Task;
  /**
   * A unit lost hit points or shields to another player's attack, an ally's too: once a unit a frame. \`amount\` is all it lost
   * in the frame, in whole points rounded up; \`by\` is the last player to hit it. Which unit or weapon, the game does not say.
   *
   * The hit is done: changing \`amount\` changes nothing, and a unit it killed is at 0 hit points and cannot be saved. That
   * last hit is handed on too, before on.killed() and on.died() in the same program. Storm and Irradiate are hits at each
   * tick. Shields always take the full damage. When several players hit it in the same frame, the last gets the whole
   * amount and the others nothing. Units hit in the same frame come in no particular order.
   *
   * It does not run for: healing, Stim, burning, Plague's ticks, EMP, the owner's own fire, what a script does to a unit
   * (damage(), \`u.hp = …\`), a hit in the frame the unit comes onto the map, and one whose attacker is gone: a Scourge,
   * a storm that outlives its owner. (on.killed() has the kill and whose it is.) A trigger() that gives hit
   * points back every frame hides every hit; a program hides none.
   *
   * A list looked up with \`by\` has 8 cells, P1 to P8. An async handler is a task for each hit; if 16 are still waiting,
   * the next is skipped: raise \`max\` for more.
   * \`on.attacked({ owner: P8 }, (u, amount, by) => setResources(by, "add", amount, "ore"))\`
   */
  attacked(handler: (unit: Unit, amount: number, by: Player) => void, options?: EventOptions): Task;
  attacked(filter: UnitType | KillFilter, handler: (unit: Unit, amount: number, by: Player) => void, options?: EventOptions): Task;
  /**
   * A player types a line that fits the pattern, which is chatted()'s: \`on.chat("-give {n}", (p, { n }) => setResources(p, "add", n, "ore"))\`.
   * Every player P1 … P8 unless \`from\` names one (CurrentPlayer in a program for several players); \`p\` is known
   * when the script is built, so an action can be for them.
   */
  chat<const P extends string>(pattern: P, handler: (player: Player, values: ChatValues<P>) => void, options?: EventOptions & { from?: Player }): Task;
  /** A player presses a key, as keyPressed() sees it: \`on.key("F7", (p) => print("Help", { to: p }))\`. Every player P1 … P8 unless \`from\` names one. */
  key(key: Key, handler: (player: Player) => void, options?: EventOptions & { from?: Player }): Task;
};
/**
 * What the players do, inside program() only. A key, a click and a typed line are true on the one
 * frame they arrive, so look for them in a loop that runs every frame:
 * \`while (true) { if (keyPressed(CurrentPlayer, "F7")) …; sleep(frames(1)); }\`. They reach every
 * player's computer in step, a few frames after they happen. The player is one of P1 … P8 or
 * CurrentPlayer — in a program with \`{ owner: AllPlayers }\`, each player's own keys.
 * The map gives up a little for it: one unit-properties slot, one unit type the map does not use (the
 * Valkyrie, unless the map uses it), and Player 12 to hold the hidden units that carry the input.
 */
/** True on the frame a player's press of a key arrives. Not while the player is typing a message. */
${kw}function keyPressed(player: Player, key: Key): boolean;
/**
 * True on every frame a key is down — for moving while it is held. It reaches every player's computer
 * in step, a few frames after it happens, as a press does. Not while the player is typing a message.
 */
${kw}function keyHeld(player: Player, key: Key): boolean;
/** True on the frame a player's press of a mouse button arrives ("left" when none is named). */
${kw}function clicked(player: Player, button?: "left" | "right" | "middle"): boolean;
/** Where a player's mouse is on the map, in pixels (32 to a tile): \`const at = mouse(CurrentPlayer);\` keeps the place as it is now. */
${kw}function mouse(player: Player): { readonly x: number; readonly y: number };
/** The unit nearest a player's mouse and no farther from it than \`within\` pixels (48 when not given), or null. */
${kw}function underMouse(player: Player, filter?: UnitFilter & { within?: number }): Unit | null;
/**
 * What a player typed, on the frame the line arrives: null, or the values the pattern names.
 * \`const m = chatted(CurrentPlayer, "-give {n}"); if (m) setResources(CurrentPlayer, "add", m.n, "ore");\`
 * The pattern's own text is matched exactly and the whole line has to fit it. {n} reads a whole number
 * (up to 1 048 575), {unit:unit} a unit type by its name — the rest of the line, so it comes last —
 * and {kind:ore|gas} one of the listed words, giving its place in the list (0, 1, …); names and words
 * match whatever the capitals. Up to three values. A game played alone has no chat: test these in a
 * multiplayer game, which one person can host.
 */
${kw}function chatted<const P extends string>(player: Player, pattern: P): ChatValues<P> | null;
/** Centre a location on a point of the map, in pixels, its size kept; inside program() only. With mouse(): \`centerLocation(locations.Cursor, at.x, at.y)\`, then createUnit() there. */
${kw}function centerLocation(location: Location, x: number, y: number): void;
/**
 * Centre a location on a point of the map and give it a size, all in pixels; inside program() only. Nothing of its
 * old size is read, so it costs less than keeping the size: \`centerLocation(spot, x, y, 32, 32)\`.
 */
${kw}function centerLocation(location: Location, x: number, y: number, width: number, height: number): void;
/**
 * A location's edges as the game holds them now, in pixels (32 to a tile), inside program() only: \`const b =
 * bounds(locations.Pen);\` then \`b.left\`, \`b.top\`, \`b.right\`, \`b.bottom\` read them, and \`b.left += 32\`
 * moves one. A location centerLocation() or Move Location moved is read where it is now.
 */
${kw}function bounds(location: Location): { left: number; top: number; right: number; bottom: number };
/** Keep a condition or action in the trigger but switched off (StarEdit's disabled state). */
${kw}function disabled<T extends Condition | Action>(item: T): T;
/**
 * The opposite of a condition, for a trigger's conditions list: a comparison flips ("at least 3" becomes
 * "at most 2"), a switch test flips, always becomes never. Throws for "exactly n" and for conditions the
 * game cannot negate in one condition; inside program(), if (!…) handles every condition.
 */
${kw}function not(condition: Condition): Condition;
/** A condition by raw type number and record fields, for types the editor does not know. */
${kw}function condition(${CONDITION_FIELDS.map((f) => `${f}?: number`).join(", ")}): Condition;
/** An action by raw type number and record fields, for types the editor does not know. */
${kw}function action(${ACTION_FIELDS.map((f) => `${f}?: number`).join(", ")}): Action;
/** EUD: compare the 32-bit value at a memory address (1.16.1 layout; Remastered emulates part of it). The address and the value are known when the script is built; in a program, \`memory.u32[address]\` takes an address and gives a number worked out in the game. */
${kw}function memory(address: number, comparison: Comparison | number, value: number): Condition;
/** EUD: set / add to / subtract from the 32-bit value at a memory address (1.16.1 layout; Remastered emulates part of it). The address and the value are known when the script is built; in a program, \`memory.u32[address] = value\` takes any. */
${kw}function setMemory(address: number, modifier: Modifier | number, value: number): Action;
/** Preserve Trigger: the trigger runs again next cycle instead of once. */
${kw}function preserve(): Action;
`;
}

function signature(kw: string, ident: string, def: ConditionDef | ActionDef, kind: "Condition" | "Action"): string {
  const all = scriptParams(def);
  const unit = kind === "Action" && (def.type === ActionType.CreateUnit || def.type === ActionType.CreateUnitWithProperties);
  const returns = kind;
  const params = all.map((p) => `${p.name}${p.optional ? "?" : ""}: ${argType(p.arg.kind)}`);
  const doc = def.args.length ? `${def.name} — ${def.args.map((a) => a.label).join(", ")}${def.type === ActionType.Wait ? ". In a program: sleep()" : ""}` : def.name;
  let out = `/** ${doc}${unit ? ". Any other count: an action." : ""} */\n${kw}function ${ident}(${params.join(", ")}): ${returns};`;
  // One unit is a value: the unit made. Of any other count which one would it be?
  if (unit) out = `/** ${doc}. ${def.type === ActionType.CreateUnit ? "In a program, a count of 1 gives the unit, or null when there is no room: const u = createUnit(…); if (u) u.hp = 20;" : "A count of 1 gives the unit, as createUnit() does."} */\n${kw}function ${ident}(${all.map((p) => `${p.name}${p.optional ? "?" : ""}: ${p.arg.kind === "count" ? "1" : argType(p.arg.kind)}`).join(", ")}): (OneAction & Unit) | null;\n${out}`;
  const order = all.findIndex((p) => p.arg.kind === "order");
  if (order >= 0) {
    const raw = all.map((p, i) => `${p.name}${p.optional ? "?" : ""}: ${i === order ? "RawNumber" : argType(p.arg.kind)}`);
    out += `\n/** ${doc}: the action's own number for the order, 0 move, 1 patrol, 2 attack. */\n${kw}function ${ident}(${raw.join(", ")}): ${returns};`;
  }
  if (kind !== "Condition" || !READ_ARITY.has(ident)) return out;
  // Without the comparison and the amount, the quantity itself: a read, inside program().
  const read = all.filter((p) => p.arg.kind !== "comparison" && p.arg.kind !== "amount").map((p) => `${p.name}: ${argType(p.arg.kind)}`);
  return `${out}\n/** ${def.name}, as a number: what the condition compares, read inside program(). */\n${kw}function ${ident}(${read.join(", ")}): number;`;
}

/**
 * The names of a table are typed by what they are and not by their number: `let leader = P1; leader = P2` and
 * `[units.TerranMarine].includes(u.type)` are a player and a unit type, where `Player<0>` would be one player for good.
 * (The number is the hover's to say, `mapNameNote` in language.ts.) An order the Order action gives has a type of its own.
 */
const GIVEN: ReadonlySet<number> = new Set(Object.values(ORDER_OF_VERB));
const typeOf = (t: NameTable, value: number): string => (t.type === "Order" && GIVEN.has(value) ? "OrderOfAction" : t.type);

function tableDecl(kw: string, t: NameTable, keep: (key: string, index: number) => boolean = () => true, note?: string): string {
  const lines = [`/** ${t.doc} */`, `${kw}const ${t.object}: {`];
  if (note) lines.push(`  // ${note}`);
  for (const e of t.entries) e.keys.forEach((k, i) => { if (keep(k, i)) lines.push(`  readonly ${propertyKey(k)}: ${typeOf(t, e.value)};`); });
  lines.push("};");
  return lines.join("\n");
}

const identifierKey = (k: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k);

const STATS_INTERFACES: Record<Exclude<TableKind, "damage">, [name: string, doc: string]> = {
  unit: ["UnitTypeStats", "units.dat, for one unit type. Most fields reach the units made after the write; the ones already on the map keep what they were made with."],
  weapon: ["WeaponStats", "weapons.dat, for one weapon: every unit using it follows at once."],
  upgrade: ["UpgradeStats", "upgrades.dat, for one upgrade."],
  tech: ["TechStats", "techdata.dat, for one technology."],
  player: ["PlayerStats", "The player tables, for one player."],
};

/** The interfaces `stats()` returns, from the one list of fields (`tables.ts`). */
function statsTypes(kw: string): string {
  // (The damage table's rows are written where it is: a name for them would be taken from every script.)
  return (Object.keys(STATS_INTERFACES) as (keyof typeof STATS_INTERFACES)[]).map((kind) => {
    const [name, doc] = STATS_INTERFACES[kind];
    const lines = [`/** ${doc} */`, `${kw}interface ${name} {`];
    for (const f of TABLE_FIELDS[kind]) {
      const type = f.type ?? (f.boolean ? "boolean" : "number");
      lines.push(`  /** ${f.doc}${f.writeOnly ? " Set only." : ""} */`);
      // (Written as a word or as the number, read as the number.)
      if (f.words && !f.writeOnly) { lines.push(`  get ${f.name}(): number;`, `  set ${f.name}(value: number | ${Object.keys(f.words).map((w) => `"${w}"`).join(" | ")});`); continue; }
      lines.push(f.keyed ? `  readonly ${f.name}: { [${f.keyed.kind}: number]: ${type} };` : `  ${f.readonly ? "readonly " : ""}${f.name}: ${type};`);
    }
    lines.push("}");
    return lines.join("\n");
  }).join("\n");
}

/** The interfaces of `memory`, from its one list of fields (`memory.ts`): each field's doc and Remastered's verdict on it. */
function memoryTypes(kw: string): string {
  const groups = Object.entries(MEMORY_GROUPS).map(([group, [name, doc]]) => {
    const lines = [`/** ${doc} */`, `${kw}interface ${name} {`];
    for (const f of MEMORY_FIELDS.filter((x) => x.path[0] === group)) {
      lines.push(`  /**\n   * ${f.doc}\n   *\n   * ${f.remastered}\n   * @address 0x${f.base.toString(16).toUpperCase()}, ${f.width * 8} bits\n   */`);
      lines.push(`  ${f.readonly ? "readonly " : ""}${f.path[1]}: number;`);
    }
    lines.push("}");
    return lines.join("\n");
  });
  return [...groups, `/** The game's memory by address: \`memory.u32[0x58A364]\`. */\n${kw}interface MemoryCells { [address: number]: number }`].join("\n");
}

/**
 * `memory.vision.countdown`: the groups as a namespace merged with the trigger level's \`memory(address, …)\`
 * condition, which keeps its name.
 */
function memoryNamespace(kw: string): string {
  const lines = [
    `/**`,
    ` * Cells of the game's memory that have no other word in the language, inside program() only:`,
    ` * \\\`memory.vision.countdown = 1;\\\` \\\`if (memory.game.frame % 24 == 0) …\\\`. Each field's hover says what`,
    ` * StarCraft: Remastered does with it; one the game keeps for itself is readonly.`,
    ` */`,
    `${kw}namespace memory {`,
  ];
  for (const [group, [name, doc]] of Object.entries(MEMORY_GROUPS)) lines.push(`  /** ${doc} */`, `  export const ${group}: ${name};`);
  for (const [name, what, holds] of [["u32", "The four bytes", "0 … 4 294 967 295"], ["u16", "The two bytes", "0 … 65 535"], ["u8", "The byte", "0 … 255"]] as const) {
    lines.push(
      `  /**`,
      `   * ${what} of the game's memory at any address, which the program may work out while the map is played:`,
      `   * \`memory.${name}[TABLE + ${name === "u32" ? "4 * " : name === "u16" ? "2 * " : ""}i] += 1;\` It holds ${holds}; of a larger number, or one below zero, the low bits are kept.`,
      ...(name === "u32" ? [
        `   * Compared as it is, it is never below zero. For a cell that holds a signed number, \`i32(memory.u32[address]) < 0\`; to print`,
        `   * one from 2 147 483 648 up as it is, \`u32(memory.u32[address])\`, which else prints as the number below zero with the same bits.`,
      ] : []),
      ...(name === "u8" ? [] : [`   * The address is a multiple of ${name === "u32" ? 4 : 2}: of any other, the multiple below it.`]),
      `   *`,
      `   * **Nothing here is checked for you.** Addresses are StarCraft 1.16.1's, which StarCraft: Remastered emulates in part:`,
      `   * outside that part the game ends with "EUD ERROR", and a wrong value in the right place can end it too. Some of it differs`,
      `   * from computer to computer (the camera, the mouse, the selection, the local player): what changes the game by that`,
      `   * splits it, unless it goes through sync() first. Where the address is known when the script is built, the`,
      `   * editor warns of both. stats(), a unit's fields and the rest of \`memory\` are the same memory with the checks.`,
      `   */`,
      `  export const ${name}: MemoryCells;`,
    );
  }
  lines.push("}");
  return lines.join("\n");
}

/**
 * `local` and `sync()` (B5): what only this computer knows, typed `Local`, and the way one player's value reaches
 * every computer. The check that keeps a `Local` value away from the game is the compiler's (`local.ts`), not the type's:
 * a sum of a `Local` number is as local, and TypeScript would lose the mark.
 */
function localNamespace(kw: string, typeKw: string): string {
  const field = (f: MemoryField, indent: string) => `${indent}/**\n${indent} * ${f.doc}\n${indent} *\n${indent} * ${f.remastered}\n${indent} * @address 0x${f.base.toString(16).toUpperCase()}, ${f.width * 8} bits\n${indent} */`;
  const lines = [
    `/**`,
    ` * A value only this computer knows: it may be different on every player's computer. It can be shown — in text, in`,
    ` * ui.lines(), a sound, the camera — but nothing that changes the game may depend on it, or the game would go`,
    ` * differently on each computer and split. The compiler says so where it happens. To act on one, send it to every`,
    ` * computer first: \\\`const x = await sync(P1, local.camera.x);\\\``,
    ` */`,
    `${typeKw}type Local<T> = T;`,
    `/**`,
    ` * What only this computer knows, inside program() only: who sits at it, where its screen is, where its mouse is on the`,
    ` * screen. Each is a Local value: show it as you like; to act on it, sync() it first.`,
    ` */`,
    `${kw}namespace local {`,
  ];
  const groups = [...new Set(LOCAL_FIELDS.map((f) => f.path[0]))];
  for (const g of groups) {
    const fs = LOCAL_FIELDS.filter((f) => f.path[0] === g);
    if (fs.length === 1 && !fs[0].path[1]) { lines.push(field(fs[0], "  "), `  export const ${g}: Local<number>;`); continue; }
    lines.push(`  export const ${g}: {`);
    for (const f of fs) lines.push(field(f, "    "), `    readonly ${f.path[1]}: Local<number>;`);
    lines.push(`  };`);
  }
  lines.push(
    `  /**`,
    `   * The unit this computer has selected — the first of a group, the one the panel at the bottom shows — or null. A`,
    `   * Local value: show it (its hit points, its order, …) as you like; to act on it, select() or sync() first.`,
    `   *`,
    `   * Remastered: the selection, read live (its own EUD emulator: each slot a unit's 1.16.1 address). Played.`,
    `   * @address 0x6284B8, 32 bits a unit, twelve`,
    `   */`,
    `  export const selected: Local<Unit | null>;`,
    `  /** How many units this computer has selected, 0 to 12. */`,
    `  export const selectionCount: Local<number>;`,
  );
  lines.push(`}`);
  lines.push(
    `/**`,
    ` * What a player has selected becomes these units — at their computer (the panel shows them) and in the orders every`,
    ` * computer runs for them, as if they had dragged a box round them: a Select command, sent from their computer as`,
    ` * MSQC sends one. The units may be any, Local ones too: select(P1, local.selected) is safe. Up to twelve, written out;`,
    ` * no selection circles are drawn. One that dies or is removed leaves the selection, and the others stay.`,
    ` *`,
    ` * The player's next click selects as ever. What they had selected by hand keeps its circles until then, and a click with`,
    ` * Shift adds to that (and to those of these units that are more than they had). The panel waits while they hold the left`,
    ` * mouse button down, and while one of their own units is dying, going into a transport or changing its type, as a tank`,
    ` * does that sieges. The orders do not wait. A click in the very frame one of their own units dies, on all that are left`,
    ` * of them, can be lost.`,
    ` *`,
    ` * A right click does nothing until the player has selected a unit of their own by hand, and again once all they last`,
    ` * selected are dead, or when that was another player's unit: the game does not send it then, whatever this selects. The`,
    ` * buttons and their keys work (Move, then a click on the ground), and so does a right click once they have clicked a unit.`,
    ` *`,
    ` * Not safe in one frame, the one after a select(): when a unit the player had selected by hand is lost in just that frame`,
    ` * to Irradiate, to burning down or to Mind Control, merges into an Archon, or begins to morph (a Larva, a Hydralisk, a`,
    ` * Mutalisk), the game can take another unit out of the selection for it, or crash. The same goes for a click that begins`,
    ` * and ends within that frame, with Shift or on the very units that were chosen.`,
    ` */`,
    `${kw}function select(player: Player, units: Unit | readonly Unit[]): void;`,
  );
  lines.push(
    `/**`,
    ` * One player's value, sent from their computer to every computer: what \\\`value\\\` is on \\\`player\\\`'s computer, the same`,
    ` * on all of them, a few frames later (5 or 6 in a game played alone; a game between computers adds its turns).`,
    ` * \\\`const x = await sync(CurrentPlayer, local.camera.x + 400);\\\` Every computer runs the program and reaches the same`,
    ` * sync(): only the named player's sends. A whole number from 0 to 1 048 574. A player who is not a person, or has`,
    ` * left, gives 0 at once. Inside an async program, awaited where it is assigned.`,
    ` */`,
    `${kw}function sync(player: Player, value: Local<number>): Promise<number>;`,
    `/**`,
    ` * Several of one player's values, read on the same frame and sent together: a point stays one point while the mouse`,
    ` * moves, and it takes one trip, not one a value. \\\`const [x, y] = await sync(P1, local.camera.x + local.mouse.x, local.camera.y + local.mouse.y);\\\``,
    ` */`,
    `${kw}function sync(player: Player, a: Local<number>, b: Local<number>): Promise<[number, number]>;`,
    `${kw}function sync(player: Player, a: Local<number>, b: Local<number>, c: Local<number>): Promise<[number, number, number]>;`,
    `${kw}function sync(player: Player, a: Local<number>, b: Local<number>, c: Local<number>, d: Local<number>): Promise<[number, number, number, number]>;`,
  );
  return lines.join("\n");
}

function playerAliases(kw: string, names: ScriptNames, compact: boolean): string {
  const lines: string[] = [];
  for (const e of names.players.entries) {
    if (e.value < PLAYER_SLOTS) lines.push(`/** ${e.keys[1]} */\n${kw}const ${e.keys[0]}: Player;`);
  }
  lines.push(`/** The player the trigger or program is running for.${compact ? "" : " `if (by === CurrentPlayer) lives[CurrentPlayer] -= 1;` in a program is about that player; as a number it is 13, whichever player that is."} */\n${kw}const CurrentPlayer: Player;`);
  lines.push(`/** Every player. */\n${kw}const AllPlayers: Player;`);
  return lines.join("\n");
}

/** The compact declarations' word on the names left out: the game's (`units["Terran Marine"]`), or a data set's first. */
function unitNameNote(names: ScriptNames): string {
  const named = names.units.entries.find((e) => e.keys.length > 1 && !identifierKey(e.keys[1]))?.keys[1];
  return named === "Terran Marine" || !named
    ? `Every unit is also indexable by its StarEdit name: ${names.units.object}["Terran Marine"].`
    : `Every unit is also indexable by its name: ${names.units.object}[${JSON.stringify(named)}].`;
}

function tables(kw: string, names: ScriptNames, compact: boolean): string {
  if (!compact) {
    return allTables(names).map((t) => tableDecl(kw, t)).join("\n");
  }
  const isDefaultSwitch = (k: string) => /^Switch ?(\d+)$/.test(k);
  return [
    tableDecl(kw, names.players),
    tableDecl(kw, names.units, (k) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k), unitNameNote(names)),
    tableDecl(kw, names.locations),
    tableDecl(kw, names.switches, (k) => { const m = /^Switch(\d+)$/.exec(k); return m ? Number(m[1]) <= 16 : !isDefaultSwitch(k); }, "Switch1 … Switch256 exist; the first sixteen are listed. A switch given a name in the map is listed by that name."),
    `/** AI scripts, by StarEdit name ("Terran Custom Level") or four-character code. */\n${kw}const ${names.aiScripts.object}: { readonly [name: string]: AiScript };`,
    ...[names.weapons, names.upgrades, names.techs, names.orders].map((t) => tableDecl(kw, t, identifierKey)),
  ].join("\n");
}

function body(kw: string, typeKw: string, names: ScriptNames, compact: boolean): string {
  return [
    types(typeKw).replace("__COLOR_NAMES__", COLOR_NAMES).replace("__KEY_NAMES__", KEY_NAMES.map((k) => JSON.stringify(k)).join(" | ")).replace("__STATS_TYPES__", `${statsTypes(typeKw)}\n${memoryTypes(typeKw)}`),
    choiceTypes(typeKw),
    functions(kw).replace("__COLOR_TABLE__", COLOR_TABLE).replace("__TEXT_COLORS__", TEXT_COLOR_TABLE),
    memoryNamespace(kw),
    localNamespace(kw, typeKw),
    "// ── Conditions ──",
    ...[...CONDITION_IDENTS].map(([ident, def]) => signature(kw, ident, def, "Condition")),
    "",
    "// ── Actions ──",
    ...[...ACTION_IDENTS].map(([ident, def]) => signature(kw, ident, def, "Action")),
    "",
    "// ── The map ──",
    playerAliases(kw, names, compact),
    tables(kw, names, compact),
  ].join("\n");
}

/**
 * What the standard library gets wrong for a program: `new Array(12)` is an `any[]` there, and everything made from it —
 * a cell, what `map` or `reduce` gives — is `any` after it, which says nothing of what a variable holds. Here it is an
 * array of numbers unless it says otherwise (`new Array<boolean>(12).fill(false)`), as a number is what everything is.
 */
const ARRAYS = `
/** JSX is a text the game shows: \`<line color="yellow">Score {score}</line>\` is a string. */
declare namespace JSX {
  type Element = string;
  interface ElementChildrenAttribute { children: {} }
  interface IntrinsicElements {
    /** A line of its own, in its colour (white unless it says). The lines of a text are put one under another. */
    line: { color?: TextColor; children?: unknown };
    /** What is inside it in its colour; the colour around it comes back after it. */
    span: { color?: TextColor; children?: unknown };
    /** One square: filled in its colour, or empty (lavender) when it has none or 0. A board's cell. */
    cell: { color?: TextColor };
    /** \`width\` squares (10 unless it says), as many of them filled as value is of max. */
    bar: { value: number; max: number; width?: number; color?: TextColor };
  }
}
/** What a component's \`children\` is: the text between its tags (\`function Box(props: { title: string; children?: Children })\`). */
type Children = string | number | boolean | null | undefined | Children[];
declare function __jsx(tag: string, props: object | null, ...children: unknown[]): string;
/** What the build adds after each class at the top of a file, for a program that makes an instance of it. Not for scripts. */
declare function __class(cls: unknown, descriptor: unknown): void;
declare function __listen(descriptor: unknown, at?: unknown): void;
/** What the build adds after each function at the top of a file, for a program that calls it with its own values. Not for scripts. */
declare function __fn(fn: unknown, descriptor: unknown): void;
/** What the build puts in place of a comparison of two players that runs when the script is built. Not for scripts. */
declare function __player(how: string, strict: boolean, x?: unknown, of?: unknown): unknown;
declare const __fragment: string;
interface ArrayConstructor {
  new <T = number>(arrayLength: number): T[];
  <T = number>(arrayLength: number): T[];
}
`;

/**
 * The tests' names: in the module only, never globals — a script may well have a `test` or an `expect` of its own.
 * They are Vitest's, so there is nothing to learn but `sim`.
 */
const TESTING = `
// ── Tests: they run in the editor's simulator, never in the game, and cost the map nothing ──

/** A unit of the simulated game, as a test sees it. */
export interface SimUnit {
  readonly type: UnitType; readonly owner: Player; readonly x: number; readonly y: number;
  readonly hp: number; readonly maxHp: number; readonly shields: number; readonly maxShields: number; readonly energy: number;
  readonly kills: number; readonly orderId: Order; readonly resources: number; readonly invincible: boolean; readonly burrowed: boolean; readonly cloaked: boolean; readonly hallucinated: boolean;
  readonly buildTime: number; readonly rank: number; readonly matrix: number; readonly speed: number; readonly speedUpgrade: boolean; readonly hasTarget: boolean; readonly inTransport: boolean;
  /** Still on the map. */
  readonly alive: boolean;
}

/**
 * The world a test is handed, new for every test: the map's placed units and locations, the script's
 * programs at frame 0 and its trigger()s beside them, random() the same every run. Units are made, given,
 * moved, killed and counted; nothing walks, fights or is built, and nothing dies but by the script or the test.
 */
export interface Sim {
  /** Units for a player at a location's centre, as createUnit() makes them. They are given back. */
  place(player: Player, type: UnitType, at: Location, count?: number): SimUnit[];
  /** No room at a location: createUnit() there makes nothing and gives null, until noRoom(at, false). In the simulator only. */
  noRoom(at: Location, full?: boolean): this;
  /** A unit dies: what a fight is in a test. \`by\`: the player whose kill it is, who took all it had left: on.attacked() and on.killed() hear of it. */
  kill(unit: SimUnit, by?: Player): this;
  /**
   * A hit of so many points, as an attack lands one: the defensive matrix takes it first, then the shields, then the hit points,
   * and a unit left with none dies. Armor and damageTable do not count: \`amount\` is what gets through them. \`by\`: the player
   * whose attack it is, who gets the kill; on.attacked() hears it unless the unit is that player's own. The script has to have
   * seen the unit: run sim.frames(2) after making it.
   */
  hit(unit: SimUnit, amount: number, options?: { by?: Player }): this;
  /** A unit goes without dying. */
  remove(unit: SimUnit): this;
  give(unit: SimUnit, to: Player): this;
  /** A unit turns into another type and stays the same unit, as a Siege Tank sieges: what on.morphed() hears. In the simulator only. */
  morph(unit: SimUnit, type: UnitType): this;
  /** A unit to a location's centre, or to a point in pixels. */
  move(unit: SimUnit, to: Location | { x: number; y: number }): this;
  /** A player has so much ore or gas from now on: \`sim.setResources(P1, 500, "ore")\`. Everybody starts with 0, unless the game gives the map's players their minerals. */
  setResources(player: Player, amount: number, resource: "ore" | "gas"): this;

  /** Run the game for so many frames (24 a second at Fastest). */
  frames(n?: number): this;
  seconds(n: number): this;
  /** Run until \`done()\` is true. The test fails when \`most\` frames pass first (2400 unless said), so no test hangs. */
  until(done: () => unknown, most?: number): this;
  /** The frames run so far. */
  readonly frame: number;
  /** random() from this number on. Before anything that draws one. */
  seed(n: number): this;

  /** A key goes down for the next frame: what keyPressed() finds. */
  press(key: Key, player?: Player): this;
  click(button?: "left" | "right" | "middle", player?: Player): this;
  /** A line of chat, for the next frame: what chatted() finds. */
  type(line: string, player?: Player): this;
  moveMouse(x: number, y: number, player?: Player): this;
  /** The player's screen to a place on the map, its top left corner in pixels: what local.camera reads. The mouse stays where it is on the map. centerView() moves it too. */
  moveCamera(x: number, y: number, player?: Player): this;
  /** The player selects these units (up to twelve), as a drag would at their computer: what local.selected reads. */
  selectUnits(units: readonly SimUnit[], player?: Player): this;

  count(player: Player, type: UnitType, at?: Location): number;
  /** The units on the map, the oldest first until the game uses a dead unit's place again. */
  units(filter?: { owner?: Player; type?: UnitType; at?: Location }): SimUnit[];
  resources(player: Player): { ore: number; gas: number };
  deaths(player: Player, type: UnitType): number;
  kills(player: Player, type: UnitType): number;
  switch(n: Switch): boolean;
  /**
   * What \`player\` sees of the map's fog of war this frame, a text a row of tiles: "#" lit now, "+" seen before (fog),
   * "." never seen. \`area\` takes a part of the map (tiles), the whole of it by default. Null where the world has no
   * fog to read: the simulator does not draw it, the game does — run the tests in the game to check a picture.
   */
  fog(player: Player, area?: { x: number; y: number; width: number; height: number }): string[] | null;
  /** Where a location is now: a program may have moved it. */
  location(n: Location): { left: number; top: number; right: number; bottom: number } | undefined;

  /**
   * A program's variables, by their names in the source: numbers, booleans, texts, arrays, a record as an
   * object, a unit (null for none). The program by the name its options give it — program(() => { … },
   * { name: "waves" }) — or by its place in the script, from 0. Of a per-player program, \`player\`'s.
   */
  program(name?: string | number, player?: Player): Readonly<Record<string, any>>;

  /** What was shown, in order: to anybody, or what one player saw. */
  printed(player?: Player): string[];
  /** Everything that happened, by frame. */
  readonly events: readonly { frame: number; text: string; player: number; file?: string; line?: number }[];
  /** What a program did that is always a mistake: an index past an array's end, the stack's depth, the heap full. One the test did not ask for (expect(sim).toHaveFaulted) fails it. */
  readonly faults: readonly { message: string; cycle: number }[];
}

export interface Expectation<T> {
  toBe(expected: T): void;
  toEqual(expected: unknown): void;
  toBeTruthy(): void;
  toBeFalsy(): void;
  toBeNull(): void;
  toBeDefined(): void;
  toBeUndefined(): void;
  toBeGreaterThan(n: number): void;
  toBeGreaterThanOrEqual(n: number): void;
  toBeLessThan(n: number): void;
  toBeLessThanOrEqual(n: number): void;
  toContain(item: unknown): void;
  toHaveLength(n: number): void;
  toMatch(pattern: RegExp | string): void;
  toThrow(message?: RegExp | string): void;
  /** expect(sim): a text was shown — all of it, a part of it, or a pattern. \`to\`: to that player. */
  toHavePrinted(text: RegExp | string, options?: { to?: Player }): void;
  /** expect(sim): the simulator said a program did what is always a mistake. Asking is what lets the test go on past it. */
  toHaveFaulted(message?: RegExp | string): void;
}
export function expect<T>(actual: T): Expectation<T> & { readonly not: Expectation<T> };

export interface TestOptions {
  /** Without the map's player settings the world has one player: this one. */
  as?: Player;
  /**
   * In the game: these players, each at a computer of their own — a copy of the game for each, kept in step as a
   * game between people is. What a player does (press, click, type, moveMouse) is done at their computer, and the
   * test fails at the frame the copies stop agreeing, the lines that made them differ named. The simulator runs the
   * test once, as without it.
   */
  players?: readonly Player[];
}
type TestBody<A extends readonly unknown[] = []> = (sim: Sim, ...args: A) => void;
interface TestEach<F> { <T>(cases: readonly T[]): (name: string, fn: F extends "suite" ? (...args: T extends readonly unknown[] ? T : [T]) => void : TestBody<T extends readonly unknown[] ? T : [T]>) => void }
interface TestCall { (name: string, fn: TestBody): void; (name: string, options: TestOptions, fn: TestBody): void; each: TestEach<"test"> }
interface SuiteCall { (name: string, body: () => void): void; each: TestEach<"suite"> }
/** A test: ordinary TypeScript, run in the simulator after every compile that goes through. Not async: nothing in sim waits. */
export const test: TestCall & { only: TestCall; skip: TestCall };
export const it: typeof test;
/** Tests under one name. */
export const describe: SuiteCall & { only: SuiteCall; skip: SuiteCall };
/** Before each test of this describe (or of the file) and of those inside it. */
export function beforeEach(fn: (sim: Sim) => void): void;
export function afterEach(fn: (sim: Sim) => void): void;
`;

/**
 * Sampled instruments: in the full declarations, not the compact variant a language model reads (they come from a
 * \`.samples\` file the editor does not make yet, or from \`samples()\`).
 */
const SAMPLED = (kw: string): string => `/**
 * A sampled instrument when the script is built (\`import piano from "./piano.samples"\`, made from an SFZ
 * instrument by scripts/make-samples.mts): its recordings, and the keys and strengths each plays (its zones).
 * \`music.sampled(piano)\` plays it.
 */
${kw}interface Samples {
  readonly name: string;
  /** Who made the recordings and under what licence: what a map that plays them should say. */
  readonly credit: string;
  readonly rate: number;
  readonly zones: readonly SampleZone[];
  /** Seconds of recordings in it. */
  readonly seconds: number;
}
/** One zone of a sampled instrument: a recording, the keys and strengths it plays, and how it is played. */
${kw}interface SampleZone {
  readonly clip: Clip;
  /** The key it was recorded at (60 is C4), and the keys it plays, lo … hi. */
  readonly key: number;
  readonly lo: number;
  readonly hi: number;
  /** The strengths it plays (velocity, 1 … 127). */
  readonly vlo: number;
  readonly vhi: number;
  /** What starts it: a key struck (when left out), let go, the pedal pressed or lifted. */
  readonly trigger?: "attack" | "release" | "pedal-down" | "pedal-up";
  /** dB, 0 as recorded. */
  readonly volume?: number;
  /** How much the strength changes its loudness, 0 … 1 (1). */
  readonly veltrack?: number;
  /** Seconds a note takes to die away after it is let go. */
  readonly release?: number;
  /** A release zone: dB quieter each second the key was held. */
  readonly decay?: number;
  /** Cents it is tuned up or down. */
  readonly tune?: number;
  /** false: played at its own pitch whatever the key. */
  readonly pitched?: boolean;
  /** Zones of the same keys and strengths played in turn: this one's turn of \`turns\`. */
  readonly turn?: number;
  readonly turns?: number;
  /** Zones of the same keys chosen by chance: this one when a number 0 … 1 falls in [from, to). */
  readonly chance?: readonly [number, number];
}
/**
 * When the script is built: a sampled instrument from clips the script has — recordings it imports (.sound), or ones
 * it makes — for \`music.sampled\`. Each zone a clip, the key it plays at (60 or "C4"), and, when left out, every key
 * and strength: a note is played from the zone whose key is nearest it.
 *   const piano = music.sampled(samples([{ clip: c3, key: "C3" }, { clip: c4, key: "C4" }, { clip: c5, key: "C5" }]));
 */
${kw}function samples(zones: readonly ({ readonly clip: Clip; readonly key: number | string; readonly lo?: number | string; readonly hi?: number | string } & Partial<Omit<SampleZone, "clip" | "key" | "lo" | "hi">>)[], options?: { readonly name?: string; readonly credit?: string }): Samples;
`;

/** The whole declaration file for a set of names. */
/** What importing one of the script's media files gives (`media.ts`). */
const MEDIA_MODULES = `// ── A video the script imports: import badApple from "./bad-apple.video"; ──
declare module "*.video" {
  const video: Video;
  export default video;
}
// ── An image the script imports: import logo from "./logo.image"; ──
declare module "*.image" {
  const image: Image;
  export default image;
}
// ── A sound the script imports: import boom from "./boom.sound"; ──
declare module "*.sound" {
  const sound: Clip;
  export default sound;
}
// ── A sampled instrument the script imports: import piano from "./piano.samples"; ──
declare module "*.samples" {
  const samples: Samples;
  export default samples;
}
// ── Notes the script imports, from a MIDI file: import tune from "./tune.notes"; ──
declare module "*.notes" {
  const notes: Notes;
  export default notes;
}
`;

export function generateDeclarations(names: ScriptNames = defaultScriptNames(), options: DeclarationOptions = {}): string {
  const compact = options.compact === true;
  const globals = body("declare ", "", names, compact);
  if (compact) return `${HEADER}${globals}\n${ARRAYS}`;
  const module = `${body("export ", "export ", names, false)}\n${SAMPLED("export ")}\n${TESTING}`.split("\n").map((l) => (l ? `  ${l}` : l)).join("\n");
  return `${HEADER}${globals}\n${SAMPLED("declare ")}\n${ARRAYS}\n// ── The same names, as a module: import { trigger, units } from "${MODULE_NAME}"; ──\ndeclare module "${MODULE_NAME}" {\n${module}\n}\n${MEDIA_MODULES}`;
}

