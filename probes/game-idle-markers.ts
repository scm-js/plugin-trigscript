// trigscript/workers markIdleWorkers() in the lifted game: what the simulator cannot show, since it has no fog, no
// tables behind stats() that the game reads, and puts a unit where it is asked for. A marker lights nothing, also on the
// frame in 100 in which the game works out sight; the scanners it is drawn with are gone in the pass that made them,
// also when a flyer stands on the spot; and the tables are as they were whenever a pass is over.
//   npx tsx scripts/test-game.mts probes/game-idle-markers.ts
// Location 1 is beside P1's base (build-fixture).
import { test, expect, program, allUnits, nextFrame, stats, units, P1, type Location } from "trigscript";
import { markIdleWorkers } from "trigscript/workers";

markIdleWorkers();

const HOME = 1 as Location;

program(async () => {
  let scanners = 0;
  let sight = 0;
  let maxHp = 0;
  while (true) {
    for (const scanner of allUnits({ type: units.ScannerSweep })) scanners++;
    sight = stats(units.ScannerSweep).sight;
    maxHp = stats(units.ScannerSweep).maxHp;
    await nextFrame();
  }
}, { name: "watch" });

test("a marker lights nothing", (sim) => {
  for (const u of sim.units({ owner: P1 })) sim.remove(u);
  const [worker] = sim.place(P1, units.TerranSCV, HOME);
  // (Past two of the frames in which sight is worked out: what the removed units saw is dark again.)
  sim.frames(230);
  let farthest = 0;
  (sim.fog(P1) ?? []).forEach((row, y) => [...row].forEach((tile, x) => {
    if (tile === "#") farthest = Math.max(farthest, Math.hypot(x - worker.x / 32, y - worker.y / 32));
  }));
  // An SCV sees 7 tiles, a scanner 10.
  expect(farthest).toBeLessThan(9);
  expect(worker.alive).toBe(true);
});

test("a flyer over the worker leaves no scanner behind", (sim) => {
  sim.place(P1, units.ZergDrone, HOME);
  sim.place(P1, units.ZergOverlord, HOME, 3);
  sim.frames(120);
  expect(sim.program("watch").scanners).toBe(0);
});

test("the Scanner Sweep's own values are back after each pass", (sim) => {
  sim.frames(3);
  const { sight, maxHp } = sim.program("watch");
  sim.place(P1, units.TerranSCV, HOME, 4);
  for (let i = 0; i < 20; i++) {
    sim.frames(1);
    expect(sim.program("watch").sight).toBe(sight);
    expect(sim.program("watch").maxHp).toBe(maxHp);
  }
});
