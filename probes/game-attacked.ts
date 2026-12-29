// on.attacked() beside a program that writes hit points of its own, a loop over units with guns, and a unit a program
// has killed, in the lifted game and the simulator alike.
//   npx tsx scripts/test-game.mts probes/game-attacked.ts
import { test, expect, program, on, once, nextFrame, print, first, unitsOf, modifyHitPoints, modifyShields, reserveLocation, centerLocation, locations, units, P1, P2, P3, P4, P8 } from "trigscript";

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
