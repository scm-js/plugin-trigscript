// sim.hit(): one hit of so many points, by the game's own rules, in the lifted game and the simulator alike.
//   npx tsx scripts/test-game.mts probes/game-hits.ts
import { test, describe, expect, program, on, print, stats, damageTable, reserveLocation, centerLocation, unitsOf, setResources, units, weapons, P1, P2, type Sim, type SimUnit, type UnitType } from "trigscript";

const SPOT = reserveLocation("spot");

program(() => {
  centerLocation(SPOT, 1500, 1500, 64, 64);
  // What a hit lands is what gets through armor and the table, so neither may count again.
  stats(units.ProtossZealot).armor = 5; stats(units.ProtossZealot).groundWeapon = weapons.None;
  damageTable.normal.small = 300; damageTable.ignoreArmor.small = 50;
  print(`table ${damageTable.ignoreArmor.small}`);
}, { owner: P1 });

// A matrix for the Zergling, and a Hydralisk that is not real, a frame after each is made.
on.created({ owner: P2, type: units.ZergZergling }, (u) => { if (stats(units.ZergDrone).armor == 9) u.matrix = 200; });
on.created({ owner: P2, type: units.ZergHydralisk }, (u) => { u.hallucinated = true; });
program(() => { stats(units.ZergDrone).armor = 9; }, { owner: P1 });

on.died({ owner: P2 }, (u) => print(`died ${u.type}`));
on.killed({ owner: P2 }, (u, by) => { print(`killed ${u.type} for ${by == P1 ? "P1" : "another"}`); setResources(by, "add", 10, "ore"); });

const say = (u: SimUnit) => `${u.hp}/${u.shields}`;
const one = (sim: Sim, type: UnitType) => { sim.frames(3); const [u] = sim.place(P2, type, SPOT); sim.frames(3); return u; };
const each = (sim: Sim, u: SimUnit, hits: number[]) => hits.map((h) => { sim.hit(u, h, { by: P1 }); return say(u); });

describe("hit points and shields", () => {
  test("a Zealot: shields first, armor and the table not at all", (sim) => {
    const u = one(sim, units.ProtossZealot);
    expect(each(sim, u, [20, 30, 20, 0.5, 0.5, 0.5, 40])).toEqual(["100/40", "100/10", "90/0", "90/0", "89/0", "89/0", "49/0"]);
  });
  test("an Archon, up to its death", (sim) => {
    const u = one(sim, units.ProtossArchon);
    expect(each(sim, u, [300, 55, 4])).toEqual(["10/50", "5/0", "1/0"]);
    sim.hit(u, 1000, { by: P1 }).frames(4);
    expect([u.alive, sim.kills(P1, units.ProtossArchon), sim.deaths(P2, units.ProtossArchon)]).toEqual([false, 1, 1]);
  });
  test("a Marine has no shields, whatever its type's number says", (sim) => {
    const u = one(sim, units.TerranMarine);
    expect([u.shields, u.maxShields, ...each(sim, u, [15, 15])]).toEqual([0, 0, "25/0", "10/0"]);
  });
  test("a building", (sim) => expect(each(sim, one(sim, units.TerranSupplyDepot), [499, 0.5])).toEqual(["1/0", "1/0"]));
});

describe("a matrix, and a hallucination", () => {
  test("the matrix's 250 points go first", (sim) => {
    const u = one(sim, units.ZergZergling);
    expect(u.matrix).toBeGreaterThan(150);
    // (A hit it takes whole still costs half a point.)
    expect(each(sim, u, [100, 100, 60, 5])).toEqual(["35/0", "34/0", "24/0", "19/0"]);
  });
  test("twice on a hallucination", (sim) => {
    const u = one(sim, units.ZergHydralisk);
    expect([u.hallucinated, ...each(sim, u, [10, 5.5])]).toEqual([true, "60/0", "49/0"]);
  });
});

describe("whose hit", () => {
  test("a kill for the player named", (sim) => {
    const u = one(sim, units.TerranMedic);
    sim.hit(u, 60, { by: P1 }).frames(4);
    expect([u.alive, sim.kills(P1, units.TerranMedic), sim.resources(P1).ore]).toEqual([false, 1, 10]);
    expect(sim.printed().slice(1)).toEqual(["died 34", "killed 34 for P1"]);
  });
  test("nobody's: dead without a kill", (sim) => {
    const u = one(sim, units.TerranMedic);
    sim.hit(u, 60).frames(4);
    expect([u.alive, sim.kills(P1, units.TerranMedic), sim.deaths(P2, units.TerranMedic), ...sim.printed().slice(1)]).toEqual([false, 0, 1, "died 34"]);
  });
  test("its own player's: the same", (sim) => {
    const u = one(sim, units.TerranMedic);
    sim.hit(u, 60, { by: P2 }).frames(4);
    expect([u.alive, sim.kills(P2, units.TerranMedic), ...sim.printed().slice(1)]).toEqual([false, 0, "died 34"]);
  });
  test("a unit the script has not seen is refused", (sim) => {
    sim.frames(3);
    const [u] = sim.place(P2, units.TerranMedic, SPOT);
    expect(() => sim.hit(u, 5, { by: P1 })).toThrow("run sim.frames(2)");
    sim.frames(2).hit(u, 5, { by: P1 });
    expect(u.hp).toBe(55);
  });
  test("a dead unit is not hit", (sim) => { const u = one(sim, units.TerranMedic); sim.kill(u).frames(2).hit(u, 5); expect(u.alive).toBe(false); });
  test("the table is as the script set it after a hit", (sim) => { const u = one(sim, units.TerranMedic); sim.hit(u, 10); expect(sim.printed()).toEqual(["table 50"]); });
});
