// on.attacked(), weapons of a map's own and the damage table in one script, in the lifted game: what a shot takes is what
// the event says it took, whoever wrote hit points before it, and each player of a program for two hears his own.
//   npx tsx scripts/test-game.mts probes/game-combat.ts "fixtures/maps/(4)Crescent Moon.scx"
// The editor's simulator has no fights: there only the tests under "hits" and "two players" pass, whose hits are sim.hit()'s.
import { test, describe, expect, program, on, shared, print, stats, damageTable, defineWeapon, reserveLocation, centerLocation, unitsOf, nextFrame, setResources, units, weapons, P1, P2, P8, CurrentPlayer, type Player, type Sim, type SimUnit, type UnitType } from "trigscript";

const GUN = [reserveLocation("gun 1"), reserveLocation("gun 2"), reserveLocation("gun 3")] as const;
const TARGET = [reserveLocation("target 1"), reserveLocation("target 2"), reserveLocation("target 3")] as const;
const BESIDE = reserveLocation("beside"), OWN = reserveLocation("own");

const from = weapons.GaussRifle;
const shell = defineWeapon({ from, damage: 40, damageType: "explosive" });
const burst = defineWeapon({ from: shell, damage: 160, damageType: "normal", splash: [40, 60, 80] });

const SMALL = units.TerranCivilian, MEDIUM = units.TerranMedic, LARGE = units.TerranFirebat, TARGETS = [SMALL, MEDIUM, LARGE];
// (Its hit points are written every frame, by a program ahead of all that listen.)
const HEALED = units.ProtossHighTemplar;

program(async () => {
  centerLocation(GUN[0], 1500, 1500, 32, 32); centerLocation(TARGET[0], 1596, 1500, 32, 32);
  centerLocation(GUN[1], 1000, 1500, 32, 32); centerLocation(TARGET[1], 1096, 1500, 32, 32);
  centerLocation(GUN[2], 2500, 1200, 32, 32); centerLocation(TARGET[2], 2596, 1200, 32, 32);
  centerLocation(BESIDE, 1596, 1526, 8, 8); centerLocation(OWN, 1596, 1474, 8, 8);
  for (const t of TARGETS) { stats(t).maxHp = 4000; stats(t).speed = 0; stats(t).armor = 5; stats(t).groundWeapon = weapons.None; }
  stats(SMALL).size = "small"; stats(MEDIUM).size = "medium"; stats(LARGE).size = "large";
  stats(HEALED).maxHp = 4000; stats(HEALED).maxShields = 1; stats(HEALED).size = "large"; stats(HEALED).speed = 0;
  stats(units.TerranMarine).groundWeapon = shell;
  stats(units.TerranGhost).groundWeapon = burst;
  damageTable.explosive.large = 150;
  while (true) {
    for (const u of unitsOf(P8, { type: HEALED })) u.hp = 3000;
    await nextFrame();
  }
}, { owner: P1, name: "writer" });

// What was heard of each kind of target: how often, all of it, and the last one's.
program(async () => {
  const times = [0, 0, 0], sum = [0, 0, 0], last = [0, 0, 0];
  let healed = 0, most = 0, least = 9999, others = 0;
  on.attacked({ owner: P8 }, (u, amount, by) => {
    if (by != P1) others += 1;
    for (let i = 0; i < 3; i++) if (u.type == TARGETS[i]) { times[i] += 1; sum[i] += amount; last[i] = amount; }
    if (u.type == HEALED) { healed += 1; if (amount > most) most = amount; if (amount < least) least = amount; }
  });
}, { owner: P1, name: "ear" });

// The order one program hears a blow, a kill and a death in; a hit of five or less is doubled by Player 1.
program(async () => {
  on.killed({ owner: P2 }, (u, by) => { print(`killed ${u.type} for ${by}`); setResources(by, "add", 10, "ore"); });
  on.died({ owner: P2 }, (u) => print(`died ${u.type}`));
  on.attacked({ owner: P2 }, (u, amount, by) => { print(`${u.type}: ${amount} by ${by}, ${u.hp} left`); if (amount <= 5) u.damage(amount, { by }); });
}, { owner: P1, name: "teller" });

// Two players, a run each: what each dealt himself, at once and a frame later, and whom he finished.
let dealt = shared([0, 0]), late = shared([0, 0]), slain = shared([0, 0]);
program(async () => {
  on.attacked({ owner: P8, by: CurrentPlayer }, (u, amount) => { dealt[CurrentPlayer] += amount; if (u.hp > 0 && u.hp < 30) u.kill({ by: CurrentPlayer }); });
  on.attacked({ owner: P8 }, async (u, amount, by) => { await nextFrame(); if (by == CurrentPlayer) late[CurrentPlayer] += amount; });
  on.killed({ owner: P8 }, (u, by) => { if (by == CurrentPlayer) slain[CurrentPlayer] += 1; });
}, { owner: [P1, P2], name: "each" });

const heard = (sim: Sim) => sim.program("ear") as { times: number[]; sum: number[]; last: number[]; healed: number; most: number; least: number; others: number };
const one = (sim: Sim, owner: Player, type: UnitType): SimUnit => { sim.frames(3); const [u] = sim.place(owner, type, TARGET[0]); sim.frames(3); return u; };

describe("shots", () => {
  test("small, medium and large: what the weapon and the table make of it", (sim) => {
    sim.frames(3);
    const targets = TARGETS.map((type, i) => sim.place(P8, type, TARGET[i])[0]);
    GUN.forEach((at) => sim.place(P1, units.TerranMarine, at));
    for (let i = 0; i < 400 && Math.min(...heard(sim).times) < 5; i++) sim.frames(1);
    // (40, less 5 of armor, at 50, 75 and 150 percent; a unit's hit points are read rounded up, the event's amounts too.)
    const { times, sum, last, others } = heard(sim);
    expect([last, others]).toEqual([[18, 27, 53], 0]);
    expect(targets.map((u, i) => Math.abs(sum[i] - (4000 - u.hp) - times[i] / 2) <= times[i] / 2 + 1)).toEqual([true, true, true]);
  });
  test("each one, though a program ahead writes the hit points every frame", (sim) => {
    sim.frames(3);
    // (One whose hit points are left alone, beside it, says how many shots there are.)
    const [u] = sim.place(P8, HEALED, TARGET[0]), [other] = sim.place(P8, LARGE, TARGET[1]);
    sim.place(P1, units.TerranMarine, GUN[0]); sim.place(P1, units.TerranMarine, GUN[1]);
    sim.frames(300);
    const { healed, least, most, times, sum } = heard(sim);
    expect([times[2] > 10, Math.abs(times[2] - healed) <= 1, least, most, u.hp > 2900]).toEqual([true, true, 60, 60, true]);
    const lost = 4000 - other.hp;
    expect([sum[2] >= lost, sum[2] <= lost + times[2]]).toEqual([true, true]);
  });
  test("splash: the enemies it reaches, and not the gun's own unit", (sim) => {
    sim.frames(3);
    const all = [sim.place(P8, SMALL, BESIDE)[0], sim.place(P8, MEDIUM, TARGET[0])[0]], [own] = sim.place(P1, LARGE, OWN);
    sim.place(P1, units.TerranGhost, GUN[0]);
    for (let i = 0; i < 200 && !heard(sim).times[1]; i++) sim.frames(1);
    expect([heard(sim).times, heard(sim).last, all.map((u) => u.hp), own.hp]).toEqual([[1, 1, 0], [155, 155, 0], [3845, 3845], 4000]);
  });
});

describe("hits", () => {
  test("shields and hit points, half points up, two in a frame the last one's", (sim) => {
    const u = one(sim, P2, units.ProtossZealot);
    // (Shields come back a little every frame in the game: the halves keep what is left the same in both worlds.)
    for (const h of [20, 30, 19.5]) sim.hit(u, h, { by: P1 }).frames(1);
    sim.hit(u, 6.5, { by: P8 }).hit(u, 4.25, { by: P1 }).frames(1);
    expect(sim.printed()).toEqual(["65: 20 by 0, 100 left", "65: 30 by 0, 100 left", "65: 20 by 0, 91 left", "65: 11 by 0, 80 left"]);
  });
  test("nobody's and its own player's are none", (sim) => {
    const u = one(sim, P2, units.TerranGoliath);
    sim.hit(u, 10).frames(1).hit(u, 10, { by: P2 }).frames(1);
    expect([u.hp, sim.printed()]).toEqual([105, []]);
  });
  test("the script's own blow after it: Player 1's kill, and no attack", (sim) => {
    const u = one(sim, P2, units.TerranGhost);
    sim.hit(u, 37, { by: P1 }).frames(1).hit(u, 4, { by: P1 }).frames(4);
    expect(sim.printed()).toEqual(["1: 37 by 0, 8 left", "1: 4 by 0, 4 left", "killed 1 for 0", "died 1"]);
    expect([u.alive, sim.kills(P1, units.TerranGhost), sim.resources(P1).ore]).toEqual([false, 1, 10]);
  });
  test("a killing blow before the death", (sim) => {
    const u = one(sim, P2, units.TerranGhost);
    sim.hit(u, 500, { by: P1 }).frames(4);
    expect([u.alive, sim.printed()]).toEqual([false, ["1: 45 by 0, 0 left", "killed 1 for 0", "died 1"]]);
  });
});

test("two players: each run hears its own player's", { players: [P1, P2] }, (sim) => {
  const said = () => { const v = sim.program("each") as Record<string, number[]>; return [v.dealt, v.late, v.slain].map((l) => l.join("/")).join(" "); };
  const u = one(sim, P8, SMALL);
  sim.hit(u, 7, { by: P1 }).frames(1).hit(u, 9, { by: P2 }).frames(3);
  expect(said()).toBe("7/9 7/9 0/0");
  sim.hit(u, 3960, { by: P2 }).frames(4);
  expect([said(), u.alive, sim.kills(P1, SMALL), sim.kills(P2, SMALL)]).toEqual(["7/3969 7/3969 0/1", false, 0, 1]);
});
