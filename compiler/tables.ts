/**
 * What `stats()` reaches: the fields of the game's own tables — units.dat, weapons.dat,
 * upgrades.dat, techdata.dat, the player tables — that a program may read and write while
 * the game runs. Every field here was played in StarCraft: Remastered by Magenta's probe
 * maps (its `docs/candidates.md` has the verdict for each); a field the game showed no
 * effect for — game speed, the colour mapping, a unit's position — is left out on purpose.
 *
 * One list drives the runtime (`runtime.ts` makes the objects `stats()` returns from it),
 * the declarations (`declarations.ts` writes the interfaces) and, through the cell each
 * access becomes, the lowering and the simulator. Addresses are 1.16.1's, which
 * Remastered emulates.
 */

export type TableKind = "unit" | "weapon" | "upgrade" | "tech" | "player" | "damage";

/** How many entries a table has: what an index is checked against. */
export const TABLE_SIZE: Record<TableKind, number> = { unit: 228, weapon: 130, upgrade: 61, tech: 44, player: 12, damage: 5 };

export interface TableField {
  /** The property a script writes: `stats(units.TerranMarine).minerals`. */
  name: string;
  doc: string;
  base: number;
  /** Bytes from one entry to the next. */
  stride: number;
  /** Bytes; `"bit"` for one bit of a dword, at `bit`. */
  width: 1 | 2 | 4 | "bit";
  bit?: number;
  /** Stored = written × scale (256 for hit points, 15 for a game second of build time, 2 for supply). */
  scale?: number;
  /** Written and read in percent, kept in 256ths (the damage table), up to `PERCENT_MOST`. */
  percent?: boolean;
  /** Written as one of these words, each a number of the game's. A field that is not `writeOnly` takes the number too, and reads as it. */
  words?: Readonly<Record<string, number>>;
  /** The most it is written with, when that is less than the cell holds. */
  most?: number;
  /** A true / false field. */
  boolean?: boolean;
  /** The game takes no write (upgrades.dat's level cap). */
  readonly?: boolean;
  /** No one number to read back: a speed is four records, a name a string. */
  writeOnly?: boolean;
  /** Not a plain cell: the lowering has a routine of its own. */
  special?: "speed" | "color" | "name" | "splash" | "projectile";
  /** The TypeScript type of the property, when it is not `number` / `boolean`. */
  type?: string;
  /** A second index: `stats(P1).upgrades[upgrades.U238Shells]`. The cell is `base + index × stride + key`, from `broodWar`'s base and stride for its keys. */
  keyed?: { kind: TableKind; type: string; broodWar?: BroodWarRows };
}

/** Brood War's techs and upgrades are rows of their own table: a key from `from` up is `key - from` in it. */
interface BroodWarRows { from: number; base: number; stride: number }

const UNIT_FLAGS = 0x664080;
const flag = (name: string, bit: number, doc: string): TableField => ({ name, doc, base: UNIT_FLAGS, stride: 4, width: "bit", bit, boolean: true });

/** A weapon's effect by the words a script writes. A wrong number ends StarCraft (19, 20, 23, 25 and up), so only words are taken. */
const WEAPON_EFFECTS = { normal: 1, splash: 3, splashAll: 2, ensnare: 10, lockdown: 4, plague: 11 } as const;
/** A unit type's size, by the words a script may write. */
const UNIT_SIZES = { independent: 0, small: 1, medium: 2, large: 3 } as const;
const DAMAGE_WORDS = { normal: 3, explosive: 1, concussive: 2, ignoreArmor: 4 } as const;
const WORDS = (w: Readonly<Record<string, number>>) => Object.keys(w).map((k) => `"${k}"`).join(" | ");

/** The rows of the damage table, by the names `damageTable` has them under, in the game's order. */
export const DAMAGE_TYPES = ["independent", "explosive", "concussive", "normal", "ignoreArmor"] as const;
/** What the game starts with, in percent: a row a damage type, a column a size (independent, small, medium, large). */
export const DAMAGE_DEFAULTS: readonly (readonly number[])[] = [[0, 0, 0, 0], [0, 50, 75, 100], [0, 100, 50, 25], [0, 100, 100, 100], [0, 100, 100, 100]];
/** The most a cell of it is written with: past this the game's product could run over 32 bits. */
export const PERCENT_MOST = 10_000;

/** Every column of weapons.dat, for a weapon copied whole (`defineWeapon`). */
export const WEAPON_COLUMNS: readonly { name: string; base: number; width: 1 | 2 | 4 }[] = [
  { name: "label", base: 0x6572e0, width: 2 }, { name: "flingy", base: 0x656ca8, width: 4 }, { name: "technology", base: 0x6573e8, width: 1 },
  { name: "targets", base: 0x657998, width: 2 }, { name: "minRange", base: 0x656a18, width: 4 }, { name: "range", base: 0x657470, width: 4 },
  { name: "upgrade", base: 0x6571d0, width: 1 }, { name: "damageType", base: 0x657258, width: 1 }, { name: "behavior", base: 0x656670, width: 1 },
  { name: "life", base: 0x657040, width: 1 }, { name: "effect", base: 0x6566f8, width: 1 },
  { name: "splashInner", base: 0x656888, width: 2 }, { name: "splashMiddle", base: 0x6570c8, width: 2 }, { name: "splashOuter", base: 0x657780, width: 2 },
  { name: "damage", base: 0x656eb0, width: 2 }, { name: "bonus", base: 0x657678, width: 2 }, { name: "cooldown", base: 0x656fb8, width: 1 },
  { name: "factor", base: 0x6564e0, width: 1 }, { name: "angle", base: 0x656990, width: 1 }, { name: "spin", base: 0x657888, width: 1 },
  { name: "forward", base: 0x656c20, width: 1 }, { name: "up", base: 0x657910, width: 1 }, { name: "error", base: 0x656568, width: 2 }, { name: "icon", base: 0x656780, width: 2 },
];
export const weaponCell = (name: string, index: number) => { const c = WEAPON_COLUMNS.find((x) => x.name === name)!; return { name: `weapon.${name}`, base: c.base, stride: c.width, index, width: c.width }; };
/** The columns that are a shot's look and flight: what `projectile` takes from another weapon. */
export const PROJECTILE_COLUMNS = ["flingy", "behavior", "life", "spin", "forward", "up"] as const;
/** The ids nothing in the game uses, all copies of the Gauss Rifle: what `defineWeapon` hands out, in this order. */
export const SPARE_WEAPONS = [118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 110, 117] as const;

export const TABLE_FIELDS: Record<TableKind, TableField[]> = {
  unit: [
    { name: "maxHp", doc: "Hit points of units made after the write.", base: 0x662350, stride: 4, width: 4, scale: 256 },
    { name: "maxShields", doc: "Shield points of units made after the write. Only a type that has shields uses them; the number of any other says nothing.", base: 0x660e00, stride: 2, width: 2 },
    { name: "armor", doc: "Armour, before upgrades.", base: 0x65fec8, stride: 1, width: 1 },
    { name: "minerals", doc: "What the unit costs in minerals.", base: 0x663888, stride: 2, width: 2 },
    { name: "gas", doc: "What the unit costs in gas.", base: 0x65fd00, stride: 2, width: 2 },
    { name: "buildTime", doc: "Seconds to build, on the game's clock; a fraction is fine when the number is known when you build (1.5).", base: 0x660428, stride: 2, width: 2, scale: 15 },
    { name: "supplyUsed", doc: "Supply the unit takes; a Zergling is 0.5.", base: 0x663ce8, stride: 1, width: 1, scale: 2 },
    { name: "supplyProvided", doc: "Supply the unit provides, for the ones made after the write.", base: 0x6646c8, stride: 1, width: 1, scale: 2 },
    { name: "sight", doc: "Sight range in tiles, up to 11.", base: 0x663238, stride: 1, width: 1 },
    { name: "groundWeapon", doc: "The weapon used against ground units (weapons.*, or one of defineWeapon()); units already on the map switch too. Only a type that attacks fires it: a Supply Depot, a Civilian or a Medic never does, and a Spore Colony and a Scourge look at air units only. For a type with a turret, a Goliath or a Siege Tank, this is the turret's.", base: 0x6636b8, stride: 1, width: 1, type: "Weapon" },
    { name: "airWeapon", doc: "The weapon used against air units (weapons.*, or one of defineWeapon()); weapons.None for none. A Marine, a Mutalisk, a Guardian, a Dragoon and an Arbiter fire their groundWeapon at air units too: for those this only says that they may. A type with no attack at air units, as a Vulture, a Firebat or a Siege Tank, gets none by it.", base: 0x6616e0, stride: 1, width: 1, type: "Weapon" },
    { name: "acquisitionRange", doc: "How far an idle unit looks for something to attack, in tiles (a Marine 4, a Siege Tank 8); other editors call it the seek range. A weapon with a longer range does not make it look further: write both, and sight too when it sees less far, for it attacks nothing you do not see.", base: 0x662db8, stride: 1, width: 1 },
    { name: "size", doc: "Which size the unit counts as for damageTable: \"small\", \"medium\", \"large\" or \"independent\"; it reads as the number, 1, 2, 3 or 0. No unit of the game is \"independent\", and one takes half a point a hit until the map sets that column of damageTable: a class of your own.", base: 0x662180, stride: 1, width: 1, words: UNIT_SIZES, most: 3 },
    { name: "speed", doc: "Top speed in pixels a frame (a Marine walks at 4, a Vulture at 6.67), for units made after the write: the type's flingy is switched to table control and given this speed, with acceleration and stopping distance to match. A fraction is fine when the number is known when you build.", base: 0x6c9ef8, stride: 4, width: 4, scale: 256, writeOnly: true, special: "speed" },
    { name: "name", doc: "The name shown for the type: text known when you build.", base: 0x660260, stride: 2, width: 2, writeOnly: true, special: "name", type: "string" },
    flag("detector", 15, "Sees cloaked and burrowed units in its sight range."),
    flag("permanentCloak", 22, "Always cloaked, for units made after the write."),
    flag("cloakable", 9, "Has the ability to cloak (the flag alone gives no button)."),
    flag("burrowable", 20, "Has the ability to burrow (the flag alone gives no button)."),
    flag("regenerates", 7, "Hit points climb back over time, as a Zerg unit's do; units already on the map follow at once."),
    flag("invincible", 29, "Cannot be hurt, for units made after the write."),
    flag("hero", 6, "A hero unit."),
    flag("organic", 16, "A Medic can heal it; units already on the map follow."),
    flag("mechanical", 30, "An SCV can repair it; units already on the map follow."),
    flag("robotic", 14, "Immune to the spells robotic units are immune to."),
  ],
  weapon: [
    { name: "damage", doc: "Damage of one hit, before upgrades.", base: 0x656eb0, stride: 2, width: 2 },
    { name: "bonus", doc: "Extra damage for each level of the weapon's upgrade.", base: 0x657678, stride: 2, width: 2 },
    { name: "cooldown", doc: "Frames between attacks.", base: 0x656fb8, stride: 1, width: 1 },
    { name: "factor", doc: "Hits per attack: 1, or 2 as a Goliath's missiles and a Scout's anti-air missiles have. Any other number hits once, and it does nothing on a melee attack.", base: 0x6564e0, stride: 1, width: 1 },
    { name: "range", doc: "Range in pixels, 32 a tile. An idle unit attacks only what is within its type's acquisitionRange, which is in tiles, and what you see: write that and sight too for a longer range.", base: 0x657470, stride: 4, width: 4 },
    { name: "minRange", doc: "The least range in pixels: nothing closer can be shot.", base: 0x656a18, stride: 4, width: 4 },
    { name: "effect", doc: "What a hit does. \"normal\" hurts the target; \"splash\" hurts what is around it too, as far as splash says, but not the owner's own units (an ally's are hurt); \"splashAll\" hurts those too. \"ensnare\" (25 seconds), \"lockdown\" (44 seconds) and \"plague\" (which never kills) do that INSTEAD of the damage; \"ensnare\" and \"plague\" also catch the owner's own units near the target. A gun that hurts and slows writes u.ensnare in on.attacked(). Does nothing on a melee attack.", base: 0x6566f8, stride: 1, width: 1, writeOnly: true, words: WEAPON_EFFECTS, type: WORDS(WEAPON_EFFECTS) },
    { name: "splash", doc: "[inner, middle, outer] in pixels: full damage up to the first, half to the second, a quarter to the third. Counts only with the effect \"splash\" or \"splashAll\"; in defineWeapon(), splash alone means \"splash\".", base: 0x656888, stride: 2, width: 2, writeOnly: true, special: "splash", type: "readonly [inner: number, middle: number, outer: number]" },
    { name: "damageType", doc: "Which row of damageTable scales the damage to hit points; shields take all of it. \"ignoreArmor\" also skips the armor, and is the row of Psionic Storm and Irradiate.", base: 0x657258, stride: 1, width: 1, writeOnly: true, words: DAMAGE_WORDS, type: WORDS(DAMAGE_WORDS) },
    { name: "upgrade", doc: "The upgrade each level of which adds bonus to the damage, for the player who has it.", base: 0x6571d0, stride: 1, width: 1, type: "Upgrade" },
    { name: "projectile", doc: "The shot of another weapon: how it looks and flies. The damage, the range and the rest stay. A melee attack, a flame, a mine or a spell has no shot to take.", base: 0x656ca8, stride: 4, width: 4, writeOnly: true, special: "projectile", type: "Weapon" },
  ],
  upgrade: [
    { name: "minerals", doc: "The first level's mineral cost.", base: 0x655740, stride: 2, width: 2 },
    { name: "gas", doc: "The first level's gas cost.", base: 0x655840, stride: 2, width: 2 },
    { name: "time", doc: "Seconds the first level takes, on the game's clock.", base: 0x655b80, stride: 2, width: 2, scale: 15 },
    { name: "maxLevel", doc: "How many times it can be researched. Read only: the game took no write.", base: 0x655700, stride: 1, width: 1, readonly: true },
  ],
  tech: [
    { name: "minerals", doc: "Mineral cost of the research.", base: 0x656248, stride: 2, width: 2 },
    { name: "gas", doc: "Gas cost of the research.", base: 0x6561f0, stride: 2, width: 2 },
    { name: "time", doc: "Seconds the research takes, on the game's clock.", base: 0x6563d8, stride: 2, width: 2, scale: 15 },
    { name: "energy", doc: "Energy a cast takes.", base: 0x656380, stride: 2, width: 2 },
  ],
  // The game's table of what each damage type does to each size of unit: five rows, each its number and four factors in 256ths.
  damage: ["independent", "small", "medium", "large"].map((name, i): TableField => ({ name, doc: `Percent of this damage type that reaches the hit points of a unit of size "${name}", after its armor.`, base: 0x515b88 + 4 * i, stride: 20, width: 4, percent: true })),
  player: [
    { name: "color", doc: "The colour the player's units and minimap dots are drawn in: one of colors.*, or \"teal\". Takes effect at once.", base: 0x581d76, stride: 1, width: 1, writeOnly: true, special: "color", type: "PlayerColor | ColorName" },
    { name: "upgrades", doc: "The player's level of each upgrade: stats(P1).upgrades[upgrades.TerranInfantryWeapons] = 3.", base: 0x58d2b0, stride: 46, width: 1, keyed: { kind: "upgrade", type: "Upgrade", broodWar: { from: 46, base: 0x58f32c, stride: 15 } } },
    { name: "allied", doc: "Whether the player has set another player as an ally, as Set Alliance Status does: stats(P1).allied[P2]. It goes one way: P2 may not have P1. Read only.", base: 0x58d634, stride: 12, width: 1, boolean: true, readonly: true, keyed: { kind: "player", type: "Player" } },
    { name: "researched", doc: "Whether the player has each technology: stats(P1).researched[techs.Lockdown] = true.", base: 0x58cf44, stride: 24, width: 1, boolean: true, keyed: { kind: "tech", type: "Tech", broodWar: { from: 24, base: 0x58f140, stride: 20 } } },
  ],
};

/** units.dat's dimensions: four words a type, how far its box reaches left, up, right and down of its centre. What the game measures a range between. */
export const UNIT_DIMENSIONS = 0x6617c8;

/** The palette entries the game's player colours are, by the word a script may write. */
export const PLAYER_COLORS: Record<string, number> = { red: 111, blue: 165, teal: 159, purple: 164, orange: 179, brown: 19, white: 255, yellow: 135, green: 117 };
/** The minimap's entry for a colour is this far from the units' in the player tables. */
export const MINIMAP_COLOR_OFFSET = 0x581dd6 - 0x581d76;

/** The brand a table's index carries in the declarations (`Brand<"unit">`): how the compiler tells `stats(units.X)` from `stats(P3)`. */
export const TABLE_BRAND: Record<TableKind, string> = { unit: "unit", weapon: "weapon", upgrade: "upgrade", tech: "tech", player: "player", damage: "damageType" };
export const tableOfBrand = (brand: string): TableKind | undefined => (Object.keys(TABLE_BRAND) as TableKind[]).find((k) => TABLE_BRAND[k] === brand);

/** The most a cell holds. */
export const cellMax = (width: 1 | 2 | 4 | "bit"): number => (width === "bit" ? 1 : width === 4 ? 0xffff_ffff : 2 ** (width * 8) - 1);
