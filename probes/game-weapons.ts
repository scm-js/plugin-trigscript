// Weapons of a map's own, their effects and damage types, and the damage table, fired in the lifted game.
//   npx tsx scripts/test-game.mts probes/game-weapons.ts
// The guns are units of Player 1's that attack what is near by themselves; every test sets up its own. The editor's
// simulator has no fights, so there only the tests under "numbers" pass.
import { test, describe, expect, program, print, stats, damageTable, defineWeapon, reserveLocation, centerLocation, allUnits, nextFrame, units, weapons, upgrades, P1, P2, type Sim, type SimUnit, type UnitType } from "trigscript";

// Three places far apart, each with room for a gun, a target 96 pixels to its right, and one more just behind that.
const GUN = [reserveLocation("gun 1"), reserveLocation("gun 2"), reserveLocation("gun 3")] as const;
const TARGET = [reserveLocation("target 1"), reserveLocation("target 2"), reserveLocation("target 3")] as const;
const BESIDE = reserveLocation("beside"), OWN = reserveLocation("own"), FAR = reserveLocation("far"), PYLON = reserveLocation("pylon"), CANNON = reserveLocation("cannon"), PREY = reserveLocation("prey");

const from = weapons.GaussRifle, damage = 160;
const plain = defineWeapon({ from, damage, effect: "normal", splash: [40, 60, 80] });
const splash = defineWeapon({ from, damage, splash: [40, 60, 80] });
const splashAll = defineWeapon({ from, damage, effect: "splashAll", splash: [40, 60, 80] });
const ensnare = defineWeapon({ from, damage, effect: "ensnare" });
const lockdown = defineWeapon({ from, damage, effect: "lockdown" });
const plague = defineWeapon({ from, damage, effect: "plague" });
const normal = defineWeapon({ from, damage: 40, damageType: "normal" });
const explosive = defineWeapon({ from, damage: 40, damageType: "explosive" });
const concussive = defineWeapon({ from, damage: 40, damageType: "concussive" });
const ignoreArmor = defineWeapon({ from, damage: 40, damageType: "ignoreArmor" });
// A tower's, from the unit type: the Photon Cannon's own shot, with a shell's picture and flight.
const tower = defineWeapon({ from: units.ProtossPhotonCannon, damage: 31, range: 320, projectile: weapons.ArcliteShockCannon });
const twice = defineWeapon({ from, damage: 20, factor: 2 });
const child = defineWeapon({ from: twice, damage: 25, bonus: 3, upgrade: upgrades.TerranInfantryWeapons, range: 256 });

const SMALL = units.TerranCivilian, MEDIUM = units.TerranMedic, LARGE = units.TerranFirebat;

program(() => {
  // (Pairs a loop steps through, so each is a line of its own.)
  centerLocation(GUN[0], 1500, 1500, 32, 32); centerLocation(TARGET[0], 1596, 1500, 32, 32);
  centerLocation(GUN[1], 1000, 1500, 32, 32); centerLocation(TARGET[1], 1096, 1500, 32, 32);
  centerLocation(GUN[2], 2500, 1200, 32, 32); centerLocation(TARGET[2], 2596, 1200, 32, 32);
  centerLocation(BESIDE, 1596, 1526, 8, 8); centerLocation(OWN, 1596, 1474, 8, 8); centerLocation(FAR, 1740, 1500, 32, 32); centerLocation(PYLON, 1600, 320, 32, 32); centerLocation(CANNON, 1696, 320, 32, 32); centerLocation(PREY, 1936, 320, 32, 32);
  for (const t of [SMALL, MEDIUM, LARGE]) { stats(t).maxHp = 4000; stats(t).speed = 0; stats(t).armor = 5; stats(t).groundWeapon = weapons.None; }
  stats(SMALL).size = "small"; stats(MEDIUM).size = "medium"; stats(LARGE).size = "large";

  stats(units.TerranMarine).groundWeapon = plain;
  stats(units.TerranGhost).groundWeapon = splash;
  stats(units.TerranVulture).groundWeapon = splashAll;
  stats(units.ZergHydralisk).groundWeapon = ensnare;
  stats(units.ProtossDragoon).groundWeapon = lockdown;
  stats(units.TerranGoliath).groundWeapon = plague; // its turret's, which is what fires
  stats(units.JimRaynorMarine).groundWeapon = normal;
  stats(units.JimRaynorVulture).groundWeapon = explosive;
  stats(units.HunterKillerHydralisk).groundWeapon = concussive;
  stats(units.FenixDragoon).groundWeapon = ignoreArmor;
  stats(units.ProtossPhotonCannon).groundWeapon = tower; stats(units.ProtossPhotonCannon).acquisitionRange = 10;
  stats(units.SarahKerriganGhost).groundWeapon = child; stats(units.SarahKerriganGhost).acquisitionRange = 8;
  damageTable.explosive.large = 150; damageTable.concussive.large = 0;

  print(`${stats(twice).damage}x${stats(twice).factor} ${stats(child).damage}+${stats(child).bonus} range ${stats(child).range} cooldown ${stats(child).cooldown}`);
  print(`Goliath ${stats(units.TerranGoliath).groundWeapon == plague ? "ours" : "another"} table ${damageTable.explosive.small} ${damageTable.explosive.large} ${damageTable.concussive.large}`);
}, { owner: P1 });

// Who is slowed, stopped or ill: said when it changes.
program(async () => {
  let was = 0;
  while (true) {
    let slowed = 0, stopped = 0, ill = 0;
    for (const u of allUnits()) { if (u.ensnare) slowed++; if (u.lockdown) stopped++; if (u.plague) ill++; }
    const now = slowed * 100 + stopped * 10 + ill;
    if (now != was) { was = now; print(`slowed ${slowed} stopped ${stopped} ill ${ill}`); }
    await nextFrame();
  }
}, { owner: P1 });

/** What a target lost to the first shot at it, or 0 when none came. */
function firstShot(sim: Sim, u: SimUnit): number {
  const was = u.hp;
  // (The game looks anew at what a player sees every 100 frames.)
  for (let i = 0; i < 200 && u.hp === was; i++) sim.frames(1);
  return was - u.hp;
}

describe("effects", () => {
  // The target, an enemy beside it and one of the gun's own beside it: what each lost to the first shot, and what the program said of them.
  const shot = (gun: UnitType) => (sim: Sim) => {
    sim.frames(3);
    const [near] = sim.place(P2, SMALL, BESIDE), [own] = sim.place(P1, SMALL, OWN);
    const [target] = sim.place(P2, SMALL, TARGET[0]);
    sim.place(P1, gun, GUN[0]);
    const all = [target, near, own], said = sim.printed().length;
    for (let i = 0; i < 90 && all.every((u) => u.hp === 4000) && sim.printed().length === said; i++) sim.frames(1);
    return { lost: all.map((u) => 4000 - u.hp), said: sim.printed().slice(said) };
  };
  test("normal: one alone, whatever the radii", (sim) => expect(shot(units.TerranMarine)(sim).lost.sort()).toEqual([0, 0, 155]));
  test("splash: enemies too", (sim) => expect(shot(units.TerranGhost)(sim).lost).toEqual([155, 155, 0]));
  test("splashAll: everybody", (sim) => expect(shot(units.TerranVulture)(sim).lost).toEqual([155, 155, 155]));
  test("ensnare: all three slowed, no damage", (sim) => expect(shot(units.ZergHydralisk)(sim)).toEqual({ lost: [0, 0, 0], said: ["slowed 3 stopped 0 ill 0"] }));
  test("lockdown: one stopped, no damage", (sim) => expect(shot(units.ProtossDragoon)(sim)).toEqual({ lost: [0, 0, 0], said: ["slowed 0 stopped 1 ill 0"] }));
  test("plague: all three", (sim) => expect(shot(units.TerranGoliath)(sim).said).toEqual(["slowed 0 stopped 0 ill 3"]));
});

describe("damage types, 40 damage against 5 armor on small, medium and large", () => {
  const three = (gun: UnitType) => (sim: Sim) => {
    sim.frames(3);
    const targets = [SMALL, MEDIUM, LARGE].map((type, i) => sim.place(P2, type, TARGET[i])[0]);
    GUN.forEach((at) => sim.place(P1, gun, at));
    const lost = [0, 0, 0];
    for (let i = 0; i < 90 && lost.includes(0); i++) { sim.frames(1); targets.forEach((u, k) => { lost[k] ||= 4000 - u.hp; }); }
    return lost;
  };
  test("normal", (sim) => expect(three(units.JimRaynorMarine)(sim)).toEqual([35, 35, 35]));
  test("explosive, 150 percent on large", (sim) => expect(three(units.JimRaynorVulture)(sim)).toEqual([17, 26, 52]));
  test("concussive, none on large", (sim) => expect(three(units.HunterKillerHydralisk)(sim)).toEqual([35, 17, 1]));
  test("ignoreArmor", (sim) => expect(three(units.FenixDragoon)(sim)).toEqual([40, 40, 40]));
});

describe("weapons of a map's own", () => {
  test("a tower's fires, with another weapon's shot", (sim) => {
    sim.frames(3);
    const [u] = sim.place(P2, SMALL, PREY); // 240 pixels away
    sim.place(P1, units.ProtossPylon, PYLON); sim.place(P1, units.ProtossPhotonCannon, CANNON);
    expect(firstShot(sim, u)).toBe(26);
  });
  test("one made from another: two hits, and a longer reach", (sim) => {
    sim.frames(3);
    const [u] = sim.place(P2, SMALL, FAR);
    sim.place(P1, units.SarahKerriganGhost, GUN[0]);
    expect(firstShot(sim, u)).toBe(40);
  });
});

describe("numbers", () => {
  test("reads", (sim) => { sim.frames(4); expect(sim.printed()).toEqual(["20x2 25+3 range 256 cooldown 15", "Goliath ours table 50 150 0"]); });
});
