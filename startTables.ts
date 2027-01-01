/**
 * What the game's tables start with on the map in front, for the editor's simulator: `stats()` of a cell no program has
 * written yet. The numbers are the editor's — the map's settings over the data set's own — with a weapon's range and how far a
 * type looks from the compiler's few (`compiler/weapons.ts`). A column that is in neither is left out, and the simulator says so where a program
 * reads it. A data set of a mod's has numbers of its own, so for one only what the editor hands over is here.
 */
import type { PluginApi } from "@scm-js/plugin-api";
import type { TestWorld } from "./compiler/testing";
import { TABLE_FIELDS } from "./compiler/tables";
import { stockAcquisition, stockRange } from "./compiler/weapons";

/** Game frames in one of the seconds a build or a research time is written in. */
const FRAMES_A_SECOND = 15;

export function startTables(api: PluginApi, stock: boolean): NonNullable<TestWorld["tables"]> {
  const out: Record<string, number[]> = {};
  const put = (name: string, id: number, value: number | undefined) => { if (value !== undefined) (out[name] ??= [])[id] = value; };
  const data = (api as Partial<PluginApi>).data, units = data?.units(), weapons = data?.weapons(), upgrades = data?.upgrades(), techs = data?.techs();
  const seconds = (frames: number) => frames / FRAMES_A_SECOND;

  for (const v of api.settings.unitTypes()) {
    put("unit.maxHp", v.id, v.hitPoints);
    put("unit.maxShields", v.id, v.shields);
    put("unit.armor", v.id, v.armor);
    put("unit.minerals", v.id, v.mineralCost);
    put("unit.gas", v.id, v.gasCost);
    put("unit.buildTime", v.id, seconds(v.buildTime));
    if (stock) put("unit.acquisitionRange", v.id, stockAcquisition(v.id));
  }
  if (units) for (let id = 0; id < units.groundWeapon.length; id++) {
    put("unit.groundWeapon", id, units.groundWeapon[id]);
    put("unit.airWeapon", id, units.airWeapon[id]);
    for (const f of TABLE_FIELDS.unit) if (f.width === "bit") put(`unit.${f.name}`, id, (units.flags[id] >>> f.bit!) & 1);
  }
  if (weapons) for (let id = 0; id < weapons.damage.length; id++) {
    put("weapon.damage", id, weapons.damage[id]);
    put("weapon.bonus", id, weapons.bonus[id]);
    if (stock) put("weapon.range", id, stockRange(id));
  }
  // (A map sets a weapon's damage with the settings of a unit type that has it.)
  for (const v of api.settings.unitTypes()) for (const w of v.weapons ?? []) if (!v.useDefault) { put("weapon.damage", w.id, w.damage); put("weapon.bonus", w.id, w.bonus); }

  // (Without the data the settings' views have only what the map itself sets.)
  if (upgrades) for (const v of api.settings.upgrades()) {
    put("upgrade.minerals", v.id, v.mineralCost);
    put("upgrade.gas", v.id, v.gasCost);
    put("upgrade.time", v.id, seconds(v.timeCost));
    put("upgrade.maxLevel", v.id, upgrades.maxRepeats[v.id]);
  }
  if (techs) for (const v of api.settings.techs()) {
    put("tech.minerals", v.id, v.mineralCost);
    put("tech.gas", v.id, v.gasCost);
    put("tech.time", v.id, seconds(v.researchTime));
    put("tech.energy", v.id, v.energyCost);
  }
  return out;
}

/** What each unit type is made with. `shielded`: whether it has shields at all, which the number does not say (it is 100 for a type without). `size`: how far its box reaches from its centre. */
export function startStats(api: PluginApi): NonNullable<TestWorld["unitStats"]> {
  const units = (api as Partial<PluginApi>).data?.units(), has = units?.shieldEnable;
  return Object.fromEntries(api.settings.unitTypes().map((v) => [v.id, { hp: v.hitPoints, shields: v.shields, ...(has && v.id < has.length ? { shielded: has[v.id] !== 0 } : {}),
    ...(units?.extentLeft && v.id < units.extentLeft.length ? { size: [units.extentLeft[v.id], units.extentUp[v.id], units.extentRight[v.id], units.extentDown[v.id]] as const } : {}) }]));
}
