// on.attacked() beside a program that writes hit points of its own, a loop over units with guns, and a unit a program
// has killed, in the lifted game and the simulator alike.
//   npx tsx scripts/test-game.mts probes/game-attacked.ts
import { test, expect, program, on, once, rose, start, nextFrame, print, first, unitsOf, countUnits, minerals, setResources, modifyHitPoints, modifyShields, reserveLocation, centerLocation, locations, units, P1, P2, P3, P4, P8, type Player, type Unit } from "trigscript";

const SPOT = reserveLocation("spot");

program(async () => {
  centerLocation(SPOT, 1500, 1500, 200, 200);
  on.attacked((u, amount, by) => print(`${u.type} lost ${amount} to ${by}`));
  while (true) {
    modifyHitPoints(P2, units.TerranScienceVessel, 100, "All", locations.Anywhere);
    modifyShields(P2, units.ProtossZealot, 100, "All", locations.Anywhere);
    await nextFrame();
  }
}, { owner: P1 });

program(async () => {
  let step = 0;
  while (true) {
    step++;
    if (step == 8) for (const u of unitsOf(P3)) u.damage(1);
    if (step == 12) for (const u of unitsOf(P3)) u.give(P4);
    if (step == 40) { const u = first({ owner: P4 }); if (u) { u.hp = 3; u.damage(3); print(`dead ${u.hp}`); if (u) print("alive"); } }
    await nextFrame();
  }
}, { owner: P1 });

test("units given their points back every frame", (sim) => {
  sim.frames(3);
  const [vessel] = sim.place(P2, units.TerranScienceVessel, SPOT), [zealot] = sim.place(P2, units.ProtossZealot, SPOT);
  sim.frames(3);
  for (let i = 0; i < 5; i++) sim.hit(vessel, 6, { by: P1 }).hit(zealot, 7, { by: P1 }).frames(1);
  sim.frames(2);
  expect([sim.printed().filter((l) => l == "9 lost 6 to 0").length, sim.printed().filter((l) => l == "65 lost 7 to 0").length, sim.printed().length]).toEqual([5, 5, 10]);
});

test("a Siege Tank and its guns in a loop: damage(1) costs it a point, give() hands over both", (sim) => {
  sim.frames(3);
  const [tank] = sim.place(P3, units.TerranSiegeTankTankMode, SPOT);
  sim.frames(8);
  expect([tank.alive, tank.hp]).toEqual([true, 149]);
  sim.frames(6);
  expect(sim.units({ owner: P3 }).length).toBe(0);
  sim.frames(29);
  expect([tank.alive, ...sim.printed()]).toEqual([false, "dead 3"]);
});

program(async () => {
  const log: number[] = [];
  on.attacked({ owner: P8 }, (u, amount, by) => { if (once(u.hp < 700)) log.push(700); if (u.type == units.TorrasqueUltralisk && once(u.hp < 650)) log.push(650 + by); if (once(u.hp < 640 && by == P1)) log.push(by); });
  on.created({ owner: P8 }, (u) => { log.push(1000 + u.type); });
  while (true) await nextFrame();
}, { owner: P1, name: "phase" });

test("a boss's phase is one for all who hit him, and a lesser unit hit before does not take it", (sim) => {
  sim.frames(3);
  const [boss] = sim.place(P8, units.TorrasqueUltralisk, SPOT); sim.place(P8, units.TerranGoliath, SPOT); sim.place(P8, units.TerranSiegeTankTankMode, SPOT); const [ling] = sim.place(P8, units.ZergZergling, SPOT);
  sim.frames(3);
  sim.hit(ling, 1, { by: P2 }).frames(2);
  sim.hit(boss, 190, { by: P2 }).frames(2);
  for (const by of [P3, P1, P2, P3, P1]) sim.hit(boss, 6, { by }).frames(2);
  const log = sim.program("phase").log as number[];
  // (The guns of a Goliath and a Siege Tank are no units made of their own.)
  expect(log.slice(0, 4).sort((a, b) => a - b).join(" ")).toBe("1003 1005 1037 1048");
  expect(log.slice(4).join(" ")).toBe("700 651 0");
});

function onBossHit(u: Unit, by: Player, log: number[]) { if (once(u.hp < 600)) log.push(600); if (u.hp == 0) log.push(by); }
program(async () => {
  const log: number[] = [];
  on.attacked({ owner: P8, type: units.TorrasqueUltralisk }, (u, amount, by) => onBossHit(u, by, log));
  while (true) await nextFrame();
}, { owner: P1, name: "helper" });
program(async () => {
  let waits = 0, starts = 0, late = 0;
  on.killed({ owner: P2 }, async (u, by) => { let t = 0; while (t < 9) { t++; await nextFrame(); if (rose(t % 4 == 3)) waits += t; if (once(t > 4)) late++; } });
  on.killed({ owner: P2 }, (u, by) => { start(async () => { let t = 0; while (t < 9) { t++; await nextFrame(); if (rose(t % 4 == 3)) starts += t; } }); });
  while (true) await nextFrame();
}, { owner: P1, name: "waits" });

test("a phase in a function that is handed the player is one for all, and a task has a once() and a rose() of its own", (sim) => {
  sim.frames(3);
  const [boss] = sim.place(P8, units.TorrasqueUltralisk, SPOT), lings = sim.place(P2, units.ZergZergling, SPOT, 4);
  sim.frames(3);
  sim.hit(boss, 230, { by: P2 }).frames(2);
  for (const by of [P1, P3, P2]) sim.hit(boss, 6, { by }).frames(2);
  expect((sim.program("helper").log as number[]).join(" ")).toBe("600");
  [P1, P3, P1, P1].forEach((by, i) => sim.kill(lings[i], by).frames(2));
  sim.frames(12);
  const p = sim.program("waits");
  // (3 and 7 of each of the four.)
  expect([p.waits, p.starts, p.late].join(" ")).toBe("40 40 4");
});

program(async () => {
  let t = 0, xs = [1]; xs.push(2);
  while (t < 60) {
    t++;
    const boss = first({ owner: P3, type: units.TerranMedic });
    let s = "x", n = 1;
    if (boss) { s += "!"; n += 2; xs.push(9); }
    xs.pop();
    if (boss) { const h = boss ? boss.hp + xs.length : -1; print(s); print(`${n} ${h}`); }
    xs.push(2);
    await nextFrame();
  }
}, { owner: P1 });

test("a text made longer under if (unit), and a list popped, before a field of the unit is read", (sim) => {
  sim.frames(3);
  sim.place(P3, units.TerranMedic, SPOT);
  sim.frames(6);
  const lines = sim.printed();
  expect([lines.filter((l) => l == "x!").length > 3, lines.filter((l) => l == "x!").length == lines.filter((l) => l.startsWith("3 6")).length, lines.length == 2 * lines.filter((l) => l == "x!").length].join(" ")).toBe("true true true");
});

program(async () => {
  let rich = false, men = 0;
  const gold = [0, 0, 0, 0, 0, 0, 0, 0], log: number[] = [], check = () => { rich = true; };
  on.killed({ owner: P4 }, (u, by) => {
    gold[by] += 5;
    rich = false;
    if (gold[by] >= 10) check();
    if (once(rich)) log.push(100 + by);
    men = 0;
    unitsOf(by).forEach(() => { men += 1; });
    if (once(men >= 3)) log.push(200 + by);
  });
  while (true) await nextFrame();
}, { owner: P1, name: "rich" });

test("a once() of what a function or a callback sets for the killer is each killer's own", (sim) => {
  sim.frames(3);
  for (const p of [P1, P2, P3]) sim.place(p, units.TerranMedic, SPOT, 3);
  const us = sim.place(P4, units.TerranCivilian, SPOT, 6);
  sim.frames(3);
  us.forEach((u, i) => sim.kill(u, [P1, P2, P3][i % 3]).frames(2));
  expect((sim.program("rich").log as number[]).join(" ")).toBe("200 201 202 100 101 102");
});

program(async () => {
  const log: number[] = [];
  on.attacked({ owner: P8, type: units.TerranScienceVessel }, (u, amount, by) => {
    if (once(u.hp < 150)) log.push(200 + by);
    else if (once(u.hp < 100)) log.push(300 + by);
    if (once(u.hp < 170) || once(u.hp < 190)) log.push(by);
  });
  while (true) await nextFrame();
}, { owner: P1, name: "phases" });

test("the phases of a boss in one else if come once each, whoever hits him", (sim) => {
  sim.frames(3);
  const [boss] = sim.place(P8, units.TerranScienceVessel, SPOT);
  sim.frames(3);
  for (let i = 0; i < 9; i++) sim.hit(boss, 19, { by: [P1, P2, P3][i % 3] }).frames(2);
  expect((sim.program("phases").log as number[]).join(" ")).toBe("0 1 202 302");
});

const CAMP = reserveLocation("camp"), CAMPS = [reserveLocation("camp 1"), reserveLocation("camp 2"), reserveLocation("camp 3")];
const CAMP_X = [600, 1400, 2200, 0, 0, 0, 0, 0];

program(async () => {
  const camps: number[] = [], rich: number[] = [], loops: number[] = [], score = [0, 0, 0, 0, 0, 0, 0, 0];
  CAMPS.forEach((camp, i) => centerLocation(camp, 600 + 800 * i, 1500, 300, 300));
  on.killed({ owner: P8, type: units.ZergDrone }, (u, by) => {
    centerLocation(CAMP, CAMP_X[by], 1500, 400, 400);
    if (once(countUnits(P8, units.ZergDrone, CAMP) === 0)) camps.push(by);
    score[by] += 1;
    setResources(P4, "set", score[by], "ore");
    if (once(minerals(P4) >= 2)) rich.push(by);
    let n = 0;
    while (n++ < score[by]) {}
    if (once(n > 2)) loops.push(by);
  });
  while (true) await nextFrame();
}, { owner: P1, name: "camps" });

test("a once() of what the handler has written into the game for the killer, or counted up to a number of his, is each killer's own", (sim) => {
  sim.frames(3);
  const drones = CAMPS.map((camp) => sim.place(P8, units.ZergDrone, camp, 2));
  sim.frames(3);
  drones.forEach((two, i) => two.forEach((u) => sim.kill(u, [P1, P2, P3][i]).frames(2)));
  const { camps, rich, loops } = sim.program("camps") as unknown as Record<string, number[]>;
  expect([camps.join(" "), rich.join(" "), loops.join(" ")].join(", ")).toBe("0 1 2, 0 1 2, 0 1 2");
});

const NORTH = reserveLocation("north"), EAST = reserveLocation("east");
program(async () => {
  centerLocation(NORTH, 1500, 1640, 64, 64); centerLocation(EAST, 1640, 1560, 64, 64);
  const vultures = [0, 0, 0, 0, 0, 0, 0, 0], all = [0, 0, 0, 0, 0, 0, 0, 0];
  on.killed((u, by) => { all[by] += 1; if (u.type == units.TerranVulture) vultures[by] += 1; });
  while (true) await nextFrame();
}, { owner: P1, name: "kills" });

test("in a fight whose shooters are taken away with their shots in the air, on.killed() has every kill the game counts, and whose it is", (sim) => {
  sim.frames(3);
  const add = () => { for (const [p, at] of [[P1, SPOT], [P2, NORTH], [P3, EAST]] as const) { sim.place(p, units.TerranVulture, at, 16); sim.place(p, p == P2 ? units.ZergHydralisk : units.ProtossDragoon, at, 12); } };
  const was = new Map<unknown, number>();
  let fired = 0;
  for (let i = 0; i < 600; i++) {
    if (i % 250 == 0) add();
    sim.frames(1);
    for (const u of sim.units({ type: units.TerranVulture }).concat(sim.units({ type: units.ProtossDragoon }))) {
      const now = (u as unknown as { cooldown: number }).cooldown;
      if (now > (was.get(u) ?? 0) && ++fired % 2 == 0) sim.remove(u);
      was.set(u, now);
    }
  }
  sim.frames(2);
  const { vultures, all } = sim.program("kills") as { vultures: number[]; all: number[] }, players = [P1, P2, P3], types = Array.from({ length: 228 }, (_, t) => t as never);
  expect(vultures.slice(0, 3)).toEqual(players.map((p) => sim.kills(p, units.TerranVulture)));
  expect(all.slice(0, 3)).toEqual(players.map((p) => types.reduce((n: number, t) => n + sim.kills(p, t), 0)));
});
