/**
 * Weapons of a map's own (`defineWeapon`) and the fields of weapons.dat that are more than one cell: what a write of
 * `effect`, `splash`, `damageType` or `projectile` becomes, the program that fills the spare weapons in before any
 * other runs, and what is worth a warning when the script is built (a splash with no radii, a range nobody looks as far as).
 */
import type { ScriptNames } from "./names";
import type { LineHint } from "./compiler";
import type { At, NumExpr, Program, Stmt, TableCell } from "./ir";
import { cellMax, PROJECTILE_COLUMNS, TABLE_FIELDS, weaponCell, WEAPON_COLUMNS, type TableField } from "./tables";

// ── what the game's own data says, for the warnings (none is given when another data set is in use) ──

/** The armed types: the ground weapon, the air weapon (130: none), and how many tiles an idle one looks for something to attack as the map starts. A type with a turret has the turret's. */
const ARMS: Readonly<Record<number, readonly [ground: number, air: number, acquisition: number]>> = {
  0: [0, 0, 4], 1: [2, 2, 7], 2: [4, 130, 5], 3: [7, 8, 6], 4: [7, 8, 6], 5: [11, 130, 8], 6: [11, 130, 8], 7: [13, 130, 1], 8: [16, 15, 5], 10: [26, 130, 3], 12: [19, 20, 6],
  13: [6, 130, 3], 16: [3, 3, 6], 17: [9, 10, 5], 18: [9, 10, 5], 19: [5, 130, 5], 20: [1, 1, 5], 21: [18, 17, 5], 23: [12, 130, 8], 24: [12, 130, 7], 25: [28, 130, 12], 26: [28, 130, 12],
  27: [21, 22, 6], 28: [23, 24, 6], 29: [21, 22, 6], 30: [27, 130, 12], 31: [27, 130, 12], 32: [25, 130, 3], 37: [35, 130, 3], 38: [38, 38, 4], 39: [40, 130, 3], 40: [42, 130, 3],
  41: [43, 130, 1], 43: [48, 48, 3], 44: [46, 130, 8], 47: [130, 55, 3], 48: [41, 130, 3], 50: [54, 130, 3], 51: [37, 130, 3], 53: [39, 39, 5], 54: [36, 130, 3], 55: [49, 49, 3],
  56: [47, 130, 8], 58: [130, 103, 6], 60: [130, 100, 9], 61: [111, 130, 3], 62: [130, 104, 7], 64: [62, 130, 1], 65: [64, 130, 3], 66: [66, 66, 4], 68: [70, 70, 3], 70: [73, 74, 4],
  71: [77, 77, 5], 73: [79, 79, 4], 74: [86, 130, 3], 75: [85, 130, 3], 76: [71, 71, 3], 77: [65, 130, 3], 78: [67, 67, 4], 79: [69, 130, 3], 80: [75, 76, 4], 85: [82, 130, 4],
  86: [78, 78, 5], 87: [69, 130, 3], 88: [114, 115, 4], 98: [130, 100, 9], 99: [112, 112, 6], 100: [116, 116, 6], 102: [21, 22, 6], 103: [109, 130, 6], 104: [113, 113, 6],
  124: [130, 29, 7], 144: [130, 52, 7], 146: [53, 130, 7], 162: [80, 81, 7], 182: [92, 130, 7], 184: [93, 130, 4], 203: [99, 130, 5], 209: [96, 130, 5], 210: [97, 130, 5],
  211: [98, 130, 2], 212: [97, 130, 5], 213: [98, 130, 2],
};
/** How many tiles each of them sees: a turret's type has its hull's. An idle unit attacks nothing its player does not see. */
const SIGHT: Readonly<Record<number, number>> = {
  0: 7, 1: 9, 2: 8, 3: 8, 4: 8, 5: 10, 6: 10, 7: 7, 8: 7, 10: 7, 12: 11, 13: 3, 16: 11, 17: 8, 18: 8, 19: 8, 20: 7, 21: 7, 23: 10, 24: 10, 25: 10, 26: 10, 27: 8, 28: 11, 29: 11, 30: 10, 31: 10, 32: 7,
  37: 5, 38: 6, 39: 7, 40: 5, 41: 7, 43: 7, 44: 11, 47: 5, 48: 7, 50: 5, 51: 9, 53: 8, 54: 5, 55: 7, 56: 11, 58: 8, 60: 9, 61: 7, 62: 10, 64: 8, 65: 7, 66: 8, 68: 8, 70: 8, 71: 9, 73: 6, 74: 7, 75: 7,
  76: 8, 77: 7, 78: 8, 79: 7, 80: 10, 85: 5, 86: 9, 87: 7, 88: 10, 98: 9, 99: 10, 100: 11, 102: 11, 103: 8, 104: 11, 124: 11, 144: 10, 146: 10, 162: 11, 182: 9, 184: 9, 203: 6, 209: 6, 210: 6, 211: 3, 212: 6, 213: 3,
};
/**
 * The two heroes the game counts a range upgrade for from the start: how many tiles further than their number they look, and how many further
 * any weapon of theirs reaches a ground unit. (Of 57 other armed types with a long gun none looked further than its number, in the lifted 1.16.1 game.)
 */
const HERO_RANGE: Readonly<Record<number, readonly [looks: number, reaches: number]>> = { 17: [3, 0], 18: [3, 0], 78: [2, 2] };
/** The most the game's sight goes to. */
const SIGHT_MOST = 11;
/** Each weapon's range in pixels. */
const RANGES: readonly number[] = [
  128, 160, 224, 192, 160, 160, 10, 192, 160, 160, 160, 224, 224, 10, 10, 160, 160, 160, 160, 192, 192, 192, 192, 192, 192, 32, 32, 384, 384, 224, 320, 3, 256, 256, 288, 15, 15, 15, 128, 160, 25, 25, 2, 32,
  128, 64, 256, 256, 96, 96, 128, 128, 224, 224, 3, 3, 384, 288, 288, 288, 288, 16, 32, 10, 15, 15, 128, 128, 96, 96, 64, 64, 32, 128, 128, 128, 128, 160, 160, 128, 224, 224, 128, 288, 288, 15, 15, 128,
  128, 32, 128, 224, 224, 128, 160, 192, 160, 160, 64, 160, 160, 288, 192, 192, 192, 256, 320, 288, 320, 192, 128, 15, 192, 192, 128, 128, 192, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128,
];
/** The weapons no upgrade makes stronger. */
const NO_UPGRADE: ReadonlySet<number> = new Set([6, 13, 14, 29, 30, 31, 32, 33, 34, 43, 44, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 80, 81, 83, 84, 87, 88, 89, 90, 91, 92, 93, 94, 95, 101, 102, 105, 106, 107, 108]);
/** Behaviours and shots no other gun can use: ones that stay at the shooter or on the ground, blow it up, or are no shot at all. */
const NO_SHOT: ReadonlySet<number> = new Set([6, 14, 25, 26, 31, 35, 36, 37, 40, 41, 42, 54, 55, 59, 63, 64, 65, 82, 83, 84, 85, 86, 98, 101, 106, 108, 109, 111]);
/** The weapons whose hit is a splash, and those that have radii, as the game starts. */
const SPLASH: ReadonlySet<number> = new Set([6, 25, 26, 27, 28, 50, 51, 54, 70, 71, 82, 84, 98, 100, 103, 109]);
const RADII: ReadonlySet<number> = new Set([...SPLASH, 31, 33]);
/** The weapons whose hit is an effect of their own with no radii: the spells, and Yamato Gun. */
const SPELLS: ReadonlySet<number> = new Set([30, 32, 34, 56, 57, 58, 59, 60, 61, 83, 101, 102, 104, 105, 106, 107, 108]);
/** The types that strike without a shot, so a weapon's effect, radii and projectile do nothing for them. */
const MELEE: ReadonlySet<number> = new Set([37, 54, 39, 48, 40, 65, 77, 61, 51, 74, 75]);
/** The weapons only such types have. */
const MELEE_WEAPONS: ReadonlySet<number> = new Set([35, 36, 37, 40, 41, 42, 64, 65, 85, 86, 111]);
/** The spells no unit's own weapon can be, Mind Control and Feedback, effects 19 and 20: the hit of the first ends the game, and one with the second hits nothing. */
const MIND_CONTROL = 105, ENDS_THE_GAME: ReadonlySet<number> = new Set([MIND_CONTROL, 106]);
/** The effects that take the place of the damage, by the field of a unit that does the same beside it. */
const INSTEAD: Readonly<Record<string, { value: number; example: string }>> = { ensnare: { value: 10, example: "u.ensnare = 6" }, lockdown: { value: 4, example: "u.lockdown = 6" }, plague: { value: 11, example: "u.plague = 6" } };
/** The types whose one attack fires the ground weapon whatever the target is; and the one that fires its air weapon. Seen in the 1.16.1 game. */
const FIRES_GROUND: ReadonlySet<number> = new Set([0, 20, 43, 55, 44, 56, 66, 78, 71, 86]);
const FIRES_AIR: ReadonlySet<number> = new Set([62]);
/** The types that never look at a ground unit, whatever weapon they are given: the Scourge and the Spore Colony. (A Missile Turret, a Valkyrie and a Corsair do, given one.) */
const AIR_ONLY: ReadonlySet<number> = new Set([47, 144]);
/**
 * The types with no attack of their own that never fire a weapon they are given, each seen in the 1.16.1 game beside enemies it could reach. The High
 * Templar, the Defiler and the Unclean One have none either and do fire one, at ground units only. The rest could not be tried.
 */
const NEVER_FIRES: ReadonlySet<number> = new Set([
  9, 11, 22, 34, 42, 45, 49, 57, 63, 69, 72, 81, 82, 83, 84, 106, 109, 110, 111, 112, 113, 114, 116, 122, 123, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135,
  136, 137, 138, 139, 140, 141, 142, 143, 147, 148, 149, 150, 151, 152, 154, 155, 156, 157, 159, 160, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 189, 190, 194,
  195, 196, 197, 198, 199, 200, 201,
]);
const GROUND_ONLY: ReadonlySet<number> = new Set([46, 52, 67]);
/** The towers that never turn: they fire only a weapon that needs no aiming (attack angle 128), and the weapons that need none. */
const FIXED: ReadonlySet<number> = new Set([162, 146, 144]);
const UNAIMED: ReadonlySet<number> = new Set([6, 52, 53, 54, 55, 66, 67, 80, 81, 92, 93]);
/**
 * How far off its target a unit may face as it fires, 128 any way: a number of the weapon's in the game's table, and a habit of
 * the unit that has the weapon. A Photon Cannon with a rifle's 16 never fires; a Marine with a Cannon's 128 shoots backwards.
 */
const ANGLE: Readonly<Record<number, number>> = { 162: 128, 146: 128, 144: 128, 66: 128, 78: 128, 2: 64, 19: 64 };

/** The types whose guns are a turret's, a type of its own: `stats()` of the hull's weapons reaches the turret's, the hull's own being none. */
export const TURRET: Readonly<Record<number, number>> = { 3: 4, 5: 6, 17: 18, 23: 24, 25: 26, 30: 31 };
/** The weapon a type of the game's own data attacks with: its ground weapon, or the air weapon of one that has no other. */
export const weaponOfType = (type: number): number | undefined => { const a = ARMS[type]; return a && (a[0] < NONE ? a[0] : a[1]); };
const NONE = 130;
/** A weapon's range in pixels, and how many tiles an armed type looks for something to attack, as the game starts. */
export const stockRange = (weapon: number): number | undefined => RANGES[weapon];
export const stockAcquisition = (type: number): number | undefined => ARMS[type]?.[2];

// ── a weapon's fields, written ──

/** The cells a write of one of a weapon's many-celled or worded fields is, for a value known when the script is built. Throws what is wrong with it. */
export function weaponWrites(id: number, field: TableField, value: unknown, ident: string, at: At, label: string): { cell: TableCell; value: NumExpr }[] {
  const k = (n: number): NumExpr => ({ kind: "const", value: n });
  if (field.words) {
    const n = typeof value === "string" && Object.hasOwn(field.words, value) ? field.words[value] : undefined;
    if (n === undefined) throw new Error(`${ident} is one of ${Object.keys(field.words).map((w) => `"${w}"`).join(", ")}.`);
    return [{ cell: weaponCell(field.name, id), value: k(n) }];
  }
  if (field.special === "splash") {
    if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff)) throw new Error(`${ident} is three whole numbers of pixels known when the script is built: [inner, middle, outer].`);
    const [a, b, c] = value as number[];
    if (a > b || b > c) throw new Error(`${ident} goes outwards, inner ≤ middle ≤ outer: not [${a}, ${b}, ${c}].`);
    return [["splashInner", a], ["splashMiddle", b], ["splashOuter", c]].map(([n, v]) => ({ cell: weaponCell(n as string, id), value: k(v as number) }));
  }
  if (field.special === "projectile") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= NONE) throw new Error(`${ident} is a weapon known when the script is built, whose shot this one takes: weapons.PhaseDisruptor.`);
    if (NO_SHOT.has(value)) throw new Error(`${ident}: that weapon has no shot another gun could fire (a melee attack, a flame, a mine or a spell).`);
    return PROJECTILE_COLUMNS.map((n) => ({ cell: weaponCell(n, id), value: { kind: "tableRead", cell: weaponCell(n, value), at, label } }));
  }
  const most = cellMax(field.width);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > most) throw new Error(`${ident} is a whole number from 0 to ${most}, known when the script is built.`);
  return [{ cell: weaponCell(field.name, id), value: k(value) }];
}

// ── defineWeapon ──

export interface DefinedWeapon { id: number; from: number; fields: [string, unknown][]; at: { file: string; line: number } | null }

const isSplash = (effect: unknown) => typeof effect === "string" && effect.startsWith("splash");

/** The weapons with what `splash` alone means said: the effect "splash", unless what it is a copy of splashes already. */
function withEffects(weapons: readonly DefinedWeapon[], names: ScriptNames): DefinedWeapon[] {
  const out = new Map<number, DefinedWeapon>();
  const splashes = (id: number): boolean => {
    const w = out.get(id);
    if (!w) return !names.dataSet && SPLASH.has(id);
    const effect = w.fields.find(([n]) => n === "effect");
    return effect ? isSplash(effect[1]) : splashes(w.from);
  };
  for (const w of weapons) {
    const says = (name: string) => w.fields.some(([n]) => n === name);
    out.set(w.id, says("splash") && !says("effect") && !splashes(w.from) ? { ...w, fields: [...w.fields, ["effect", "splash"]] } : w);
  }
  return [...out.values()];
}

/** The attack angle of a weapon of the map's own: that of the types the script gives it to, the widest of them. */
const angleOf = (id: number, writes: readonly Write[]): number | undefined => {
  const users = writes.filter((w) => givesWeapon(w) && (w.value === undefined || w.value === id));
  return users.length ? Math.max(...users.map((w) => ANGLE[w.cell.index] ?? 16)) : undefined;
};
const givesWeapon = (w: Write) => w.cell.name === "unit.groundWeapon" || w.cell.name === "unit.airWeapon";

/**
 * The program that fills the spare weapons in, before any other program's first turn: each what its `from` is as the
 * map starts, the map's own settings and all, then what was written. A weapon made from another of the map's own has that one's
 * columns worked out here, so every copy is of the game's own cells, in one `copyCells`.
 */
export function weaponProgram(defined: readonly DefinedWeapon[], ir: readonly Program[], names: ScriptNames, error: (at: At, message: string) => void): Program | null {
  if (!defined.length) return null;
  const writes = writesOf(ir), label = "defineWeapon()";
  const cells: Extract<Stmt, { kind: "copyCells" }>["cells"] = [], constants: Stmt[] = [], guards: number[] = [];
  // What each column of each weapon starts as: a number, or a weapon of the game's own whose cell it is.
  type Column = { value: number } | { from: number };
  const columns = new Map<number, Map<string, Column>>();
  const columnOf = (id: number, name: string): Column => columns.get(id)?.get(name) ?? { from: id };
  for (const w of withEffects(defined, names)) {
    const at = whereOf(w), mine = new Map<string, Column>(WEAPON_COLUMNS.map((c) => [c.name, columnOf(w.from, c.name)]));
    for (const [name, value] of w.fields) {
      const field = TABLE_FIELDS.weapon.find((f) => f.name === name)!;
      try {
        for (const x of weaponWrites(w.id, field, value, `defineWeapon(): ${name}`, at, label)) {
          const column = x.cell.name.slice("weapon.".length);
          if (x.value.kind === "const") mine.set(column, { value: x.value.value });
          else if (x.value.kind === "tableRead") mine.set(column, columnOf(x.value.cell.index, column));
        }
      } catch (err) { error(at, err instanceof Error ? err.message : String(err)); }
    }
    // (Its splash reaches ground and air alike, whoever it was copied from: a Longbolt's own would do nothing at all to a ground unit.)
    mine.set("targets", { value: 3 });
    const effect = mine.get("effect")!;
    if (!names.dataSet && "from" in effect && ENDS_THE_GAME.has(effect.from)) {
      const spell = names.weapons.entries.find((x) => x.value === effect.from)?.keys[0];
      error(at, `defineWeapon(): the hit of ${spell ? `weapons.${spell}` : effect.from} is a spell's, and one that a unit's own weapon lands ends the game: write effect: "normal" too, or start from another weapon.`);
    } else if (names.dataSet && "from" in effect) guards.push(w.id);
    const angle = angleOf(w.id, writes);
    if (angle !== undefined) mine.set("angle", { value: angle });
    columns.set(w.id, mine);
    for (const c of WEAPON_COLUMNS) {
      const v = mine.get(c.name)!, to = weaponCell(c.name, w.id);
      if ("value" in v) constants.push({ kind: "tableWrite", cell: to, value: { kind: "const", value: v.value }, scaled: true, at, label });
      // (The three columns that are dwords hold a flingy's number and two ranges: none reaches 65,536.)
      else cells.push({ from: weaponCell(c.name, v.from), to, ...(c.width === 4 ? { low: 2 } : {}) });
    }
  }
  const at = whereOf(defined[0]);
  return { name: "defineWeapon", owner: 0, owners: [0], perPlayer: false, always: true, first: true, arrays: [], body: [{ kind: "copyCells", cells, at, label }, ...constants, ...guards.flatMap((id) => calmed(id, at, label))], at };
}

/** With a data set's weapons, whose effects are read as the map starts: one of the two that end the game becomes "normal". */
const calmed = (id: number, at: At, label: string): Stmt[] => {
  const cell = weaponCell("effect", id), effect: NumExpr = { kind: "tableRead", cell, at, label };
  const past = (op: ">=" | "<=", value: number) => ({ kind: "compare" as const, op, left: effect, right: { kind: "const" as const, value }, at, label });
  return [{ kind: "if", cond: { kind: "and", items: [past(">=", 19), past("<=", 20)] }, then: [{ kind: "tableWrite", cell, value: { kind: "const", value: 1 }, scaled: true, at, label }], at, label } as Stmt];
};

const whereOf = (w: DefinedWeapon): At => ({ file: w.at?.file ?? "main.ts", line: w.at?.line ?? 1, column: 1 });

// ── what will not do what it looks like ──

interface Write { cell: TableCell; value: number | undefined; at: At }
function writesOf(ir: readonly Program[]): Write[] {
  const out: Write[] = [];
  const visit = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(visit); return; }
    if (!x || typeof x !== "object") return;
    const s = x as Stmt;
    if (s.kind === "tableWrite") { const v = s.value as NumExpr; out.push({ cell: s.cell, value: v.kind === "const" && typeof v.value === "number" ? v.value : undefined, at: s.at }); }
    for (const v of Object.values(x)) if (v && typeof v === "object") visit(v);
  };
  for (const p of ir) visit(p);
  return out;
}

/** What the script writes to weapons and will not do what it looks like: a sentence each, with the line to write. */
export function weaponWarnings(ir: readonly Program[], defined: readonly DefinedWeapon[], names: ScriptNames): LineHint[] {
  const out: LineHint[] = [];
  const warn = (at: At, note: string) => { if (!out.some((h) => h.file === at.file && h.line === at.line && h.note === note)) out.push({ file: at.file, line: at.line, label: "check this weapon", note }); };
  const writes = writesOf(ir), weapons = new Map(withEffects(defined, names).map((w) => [w.id, w]));
  const nameOf = (table: "units" | "weapons", id: number) => { const own = table === "weapons" ? weapons.get(id) : undefined; if (own) return `the weapon defined on line ${whereOf(own).line}`; const e = names[table].entries.find((x) => x.value === id); return e ? `${table}.${e.keys[0]}` : String(id); };
  /** The weapon and those it was made from, as far as they are the map's own; the game's weapon it all started as. */
  const chain = (id: number): DefinedWeapon[] => { const l: DefinedWeapon[] = []; for (let w = weapons.get(id); w && l.length < 20; w = weapons.get(w.from)) l.push(w); return l; };
  const rootOf = (id: number): number => chain(id).at(-1)?.from ?? id;
  const said = (id: number, field: string): { at: At; value: unknown } | undefined => {
    for (const w of chain(id)) { const f = w.fields.find(([n]) => n === field); if (f) return { at: whereOf(w), value: f[1] }; }
    return undefined;
  };
  /** How a field of a weapon is written: in its definition, or as a program writes it. */
  const line = (id: number, field: string, value: string) => (weapons.has(id) ? `${field}: ${value}` : `stats(${nameOf("weapons", id)}).${field} = ${value}`);
  // (With another data set in use nothing is known of its weapons and units: only what the script itself says is looked at.)
  const stock = !names.dataSet;

  /** One of the two spells as it is, with no effect of the script's. */
  const isSpell = (id: number) => stock && ENDS_THE_GAME.has(id) && !writes.some((w) => w.cell.name === "weapon.effect" && w.cell.index === id);

  // Who fires each weapon, as far as the script says so with a number known when it is built.
  const users = new Map<number, Set<number>>();
  for (const w of writes) if (givesWeapon(w) && w.value !== undefined && w.value < NONE) (users.get(w.value) ?? users.set(w.value, new Set()).get(w.value)!).add(w.cell.index);
  if (stock) for (const w of writes) if (givesWeapon(w)) {
    const type = w.cell.index, unit = nameOf("units", hullOf(type)), air = w.cell.name === "unit.airWeapon";
    const also = (name: string) => writes.some((x) => x.cell.name === name && x.cell.index === type && (x.value === undefined || x.value === w.value));
    // (A type given its own air weapon back, which a map's upgrade took from it, fires the ground weapon it has all along.)
    const holds = (name: string, own: number) => ARMS[type]?.[own] === w.value && !writes.some((x) => x.cell.name === name && x.cell.index === type);
    if (w.value === undefined || w.value >= NONE) continue;
    // (A type that never attacks has no attack to do with a weapon; nor has a groundWeapon to do with one that never looks at the ground.)
    // (One seen not to fire: what became of the others with no attack of their own is not known.)
    if (NEVER_FIRES.has(type)) { warn(w.at, `${unit} has no attack of its own, so it never fires: use a type that attacks, such as units.TerranMissileTurret.`); continue; }
    if (!air && AIR_ONLY.has(type)) { warn(w.at, `${unit} attacks air units only, whatever groundWeapon says: use a type that attacks ground units, or write stats(${unit}).airWeapon.`); continue; }
    if (air && GROUND_ONLY.has(type)) { warn(w.at, `${unit} attacks ground units only, whatever airWeapon says: write stats(${unit}).groundWeapon.`); continue; }
    if (isSpell(w.value)) {
      const spell = nameOf("weapons", w.value);
      warn(w.at, `${spell} is a spell, and ${w.value === MIND_CONTROL ? "a unit that attacks with it ends the game at its first hit" : `${unit} never hits with it`}: give it a weapon of your own, defineWeapon({ from: ${spell}, effect: "normal", damage: 10 }).`);
      continue;
    }
    if (air && FIRES_GROUND.has(type) && !also("unit.groundWeapon") && !holds("unit.groundWeapon", 0)) warn(w.at, `${unit} fires its groundWeapon at air units too, and airWeapon only says that it may: write stats(${unit}).groundWeapon as well.`);
    if (!air && FIRES_AIR.has(type) && !also("unit.airWeapon") && !holds("unit.airWeapon", 1)) warn(w.at, `${unit} fires its airWeapon at ground units too, and groundWeapon only says that it may: write stats(${unit}).airWeapon as well.`);
    if (FIXED.has(type) && !weapons.has(w.value) && !UNAIMED.has(w.value)) warn(w.at, `${unit} cannot turn and ${nameOf("weapons", w.value)} has to be aimed, so it would never fire: give it a weapon of your own, defineWeapon({ from: ${nameOf("weapons", w.value)} }).`);
    const turning = [...users.get(w.value)!].find((t) => ARMS[t] && !FIXED.has(t) && ANGLE[t] !== 128);
    if (FIXED.has(type) && weapons.has(w.value) && turning !== undefined) warn(w.at, `${unit} cannot turn, and with its weapon ${nameOf("units", hullOf(turning))} may fire facing away from its target: define the weapon a second time and give each its own.`);
  }

  for (const id of new Set([...weapons.keys(), ...writes.filter((w) => w.cell.name.startsWith("weapon.")).map((w) => w.cell.index), ...users.keys()])) {
    const own = writes.filter((w) => w.cell.index === id && w.cell.name.startsWith("weapon."));
    const written = (column: string) => own.filter((w) => w.cell.name === `weapon.${column}`);
    const root = rootOf(id), given = [...(users.get(id) ?? [])];

    // A splash and its radii. (An effect worked out in the game may be a splash.)
    const effects = written("effect"), radii = written("splashOuter"), effect = said(id, "effect"), splash = said(id, "splash");
    const splashAt = effects.find((w) => w.value === 2 || w.value === 3)?.at ?? (isSplash(effect?.value) ? effect!.at : undefined);
    if (splashAt && !radii.length && !splash && stock && !RADII.has(root)) warn(splashAt, `A splash with no radii hurts only its target: say how far it reaches, ${line(id, "splash", "[20, 40, 60]")}.`);
    const everSplash = (effect ? isSplash(effect.value) : !stock || SPLASH.has(root)) || effects.some((w) => w.value === undefined || w.value === 2 || w.value === 3);
    // (One the script writes, with a reach of its own, or, Lockdown, one target.)
    const instead = Object.keys(INSTEAD).find((e) => effect?.value === e || (effects.length > 0 && effects.every((w) => w.value === INSTEAD[e].value)));
    const radiiAt = radii[0]?.at ?? splash?.at;
    if (radiiAt && !everSplash && instead) warn(radiiAt, `The effect "${instead}" ${instead === "lockdown" ? "stops the one unit it hits" : "has a reach of its own"}, and splash does nothing beside it: leave splash out.`);
    // (As the game has them: the radii of the nuclear strike and of EMP Shockwave are theirs to change, and a spell with none has no use for any.)
    else if (radiiAt && stock && !effect && !effects.length && (RADII.has(root) || SPELLS.has(root))) { if (SPELLS.has(root)) warn(radiiAt, `${nameOf("weapons", root)} has an effect of its own, and splash does nothing beside it: leave splash out.`); }
    else if (radiiAt && !everSplash) warn(radiiAt, `The radii do nothing without a splash: write ${line(id, "effect", "\"splash\"")} too.`);

    // Hits an attack other than one or two.
    const factor = said(id, "factor");
    for (const f of [...written("factor"), ...(factor && typeof factor.value === "number" ? [{ at: factor.at, value: factor.value }] : [])]) if (f.value !== undefined && f.value !== 1 && f.value !== 2) warn(f.at, `An attack hits once or twice, and a factor of ${f.value} hits once: write ${line(id, "factor", "2")}, or more damage.`);
    if (!stock) continue;

    // A damage that never happens.
    const mine = weapons.get(id)?.fields.find(([n, v]) => (n === "damage" || n === "bonus") && v !== 0);
    const hurts = written("damage").find((w) => w.value !== 0) ?? written("bonus").find((w) => w.value !== 0) ?? (mine && { at: whereOf(weapons.get(id)!) });
    if (instead && hurts) warn(hurts.at, `The effect "${instead}" takes the place of the damage, so a hit of this weapon costs nothing: for one that does both, leave the effect out and write ${INSTEAD[instead].example} in on.attacked().`);

    // A bonus nothing adds.
    const bonus = said(id, "bonus"), bonusAt = written("bonus").find((w) => w.value !== 0)?.at ?? (bonus && bonus.value !== 0 ? bonus.at : undefined);
    if (bonusAt && NO_UPGRADE.has(root) && !written("upgrade").length && !said(id, "upgrade")) warn(bonusAt, `The bonus is added for each level of the weapon's upgrade, and this weapon has none: write ${line(id, "upgrade", "upgrades.TerranInfantryWeapons")} too.`);

    // On a melee attack there is no shot, so no effect, radii or look; and a copy of a weapon with no shot, in the hands of a type that needs one.
    // (A type whose own weapon is one of those attacks as that weapon does, a Lurker or a Firebat, and takes a copy of it back.)
    const shoots = given.find((t) => !MELEE.has(t) && ARMS[t] && !ARMS[t].slice(0, 2).some((w) => NO_SHOT.has(w)));
    if (weapons.has(id) && NO_SHOT.has(root) && !said(id, "projectile") && shoots !== undefined) warn(whereOf(weapons.get(id)!), `${nameOf("weapons", root)} has no shot and ${nameOf("units", hullOf(shoots))} fires one: say whose it is, projectile: weapons.GaussRifle.`);
    const melee = given.length ? given.every((t) => MELEE.has(t)) && (weapons.has(id) || MELEE_WEAPONS.has(id)) : MELEE_WEAPONS.has(id);
    const shotAt = (effects[0] ?? radii[0] ?? written("flingy")[0] ?? said(id, "effect") ?? splash ?? said(id, "projectile"))?.at;
    if (melee && shotAt) warn(shotAt, `Only units that strike by hand use this weapon, and a melee attack has no shot, so its effect, splash and projectile do nothing: do it in on.attacked() instead.`);

    // A range past what an idle unit looks.
    const looks = (type: number): number | undefined => {
      const said = writes.filter((w) => w.cell.name === "unit.acquisitionRange" && (w.cell.index === type || TURRET[w.cell.index] === type || TURRET[type] === w.cell.index));
      return said.some((w) => w.value === undefined) ? undefined : Math.max(ARMS[type]?.[2] ?? Infinity, ...said.map((w) => w.value!)) + (HERO_RANGE[type]?.[0] ?? 0);
    };
    /** How far it sees, as the script leaves it: not less than a range of its own that is longer, which another unit sees for it (a sieged tank). */
    const sees = (type: number): number | undefined => {
      const said = writes.filter((w) => w.cell.name === "unit.sight" && w.cell.index === hullOf(type));
      return said.some((w) => w.value === undefined) ? undefined : Math.max(SIGHT[type] ?? SIGHT_MOST, ...said.map((w) => w.value!), ...ARMS[type].slice(0, 2).map((w) => Math.ceil((RANGES[w] ?? 0) / 32)));
    };
    const short = (at: At, pixels: number, types: readonly number[]) => {
      for (const t of types) {
        if (!ARMS[t]) continue;
        const [more, reaches] = HERO_RANGE[t] ?? [0, 0], range = pixels + 32 * reaches;
        const tiles = looks(t), sight = sees(t), unit = nameOf("units", hullOf(t)), far = Math.ceil(range / 32), ofTiles = (n: number) => `${n} tile${n === 1 ? "" : "s"}`;
        // (What it sees reaches most of a tile past its sight: a Marine's 7 shoot 260 pixels far and not 290.)
        const idle = tiles !== undefined && range > 32 * tiles, blind = sight !== undefined && sight < SIGHT_MOST && range > 32 * (sight + 1);
        if (!idle && !blind) continue;
        const write = [...(idle ? [`stats(${unit}).acquisitionRange = ${far - more}`] : []), ...(blind ? [`stats(${unit}).sight = ${Math.min(far, SIGHT_MOST)}`] : [])].join(" and ");
        warn(at, `An idle ${unit} ${idle ? `looks only ${ofTiles(tiles!)} for something to attack` : ""}${idle && blind ? " and " : ""}${blind ? `sees only ${ofTiles(sight!)}` : ""}, and this weapon reaches ${far}: write ${write} too.`);
        return;
      }
    };
    const replaced = (type: number, name: string) => writes.some((w) => w.cell.name === name && w.cell.index === (TURRET[type] ?? type));
    const holders = [...given, ...Object.entries(ARMS).filter(([t, [g, a]]) => TURRET[+t] === undefined && ((g === id && !replaced(+t, "unit.groundWeapon")) || (a === id && !replaced(+t, "unit.airWeapon")))).map(([t]) => +t)];
    for (const w of written("range")) if (w.value !== undefined) short(w.at, w.value, holders);
    const range = said(id, "range");
    // A range in tiles, which it is not: the unit walks up to its target.
    for (const f of [...written("range"), ...(typeof range?.value === "number" ? [{ at: range.at, value: range.value }] : [])])
      if (f.value !== undefined && f.value >= 1 && f.value <= 12 && RANGES[root] >= 64) warn(f.at, `A weapon's range is in pixels, 32 a tile, so this one reaches ${f.value} pixel${f.value === 1 ? "" : "s"}: write ${line(id, "range", String(32 * f.value))} for ${f.value} tile${f.value === 1 ? "" : "s"}.`);
    // (Of a spell there is another weapon to write first.)
    if (!written("range").length && !isSpell(id)) for (const w of writes) if (givesWeapon(w) && w.value === id) short(w.at, typeof range?.value === "number" ? range.value : RANGES[root], [w.cell.index]);
  }
  return out;
}

/** The type a script names for a turret: its hull. */
const hullOf = (type: number): number => { const h = Object.entries(TURRET).find(([, t]) => t === type); return h ? Number(h[0]) : type; };
