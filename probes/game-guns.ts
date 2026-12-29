// A Siege Tank or a Goliath and its guns, which the game keeps as a unit of their own: one unit to a loop, a pick and an event,
// and what a program does to it reaches the guns.
//   npx tsx scripts/test-game.mts probes/game-guns.ts
import { program, test, expect, on, print, first, unitsAt, unitsOf, centerLocation, reserveLocation, nextFrame, frames, units, P1, P2, P3, P8, type Sim, type SimUnit, type Unit } from "trigscript";

const TANK = reserveLocation("tank"), TARGET = reserveLocation("target"), AREA = reserveLocation("area"), AWAY = reserveLocation("away");

/** What each test asks for: a Zergling of Player 8's for one, two for the next. */
program(async () => {
  centerLocation(TANK, 1500, 1680, 64, 64); centerLocation(TARGET, 1500, 1500, 64, 64); centerLocation(AREA, 1500, 1590, 400, 400); centerLocation(AWAY, 2600, 1640, 200, 200);
  let all = 0, men = 0, guns = 0, orders = 0, morphs = 0, gunsMorphed = 0, cooldown = 0;
  on.order({ owner: P1, at: AREA }, () => { orders += 1; });
  on.morphed((u, was) => { morphs += 1; print(`${was} to ${u.type}`); });
  on.morphed(units.SiegeTankTurretSiegeMode, () => { gunsMorphed += 1; });
  let asked = 0;
  while (true) {
    let wanted = 0; all = 0; men = 0; guns = 0;
    for (const u of unitsAt(AREA, { owner: P1 })) all += 1;
    for (const u of unitsAt(AREA, { owner: P1, type: units.Men })) men += 1;
    for (const u of unitsAt(AREA, { owner: P1, type: units.SiegeTankTurretTankMode })) guns += 1;
    const tank = first({ type: units.TerranSiegeTankTankMode, at: AREA });
    if (tank) cooldown = Math.max(cooldown, tank.cooldown);
    for (const u of unitsOf(P8, { type: units.ZergZergling })) wanted += 1;
    if (wanted != asked && tank) {
      asked = wanted;
      if (wanted == 1) tank.give(P3);
      if (wanted == 2) for (const u of unitsOf(P1, { type: units.TerranSiegeTankTankMode })) u.lockdown = 100;
    }
    await nextFrame();
  }
}, { owner: P1, name: "guns" });

const setUp = (sim: Sim) => {
  sim.frames(3);
  const [depot] = sim.place(P2, units.TerranSupplyDepot, TARGET), [tank] = sim.place(P1, units.TerranSiegeTankTankMode, TANK);
  sim.frames(3);
  return { depot, tank };
};
/** The Depot's hit points after the next so many frames of the tank's fire. (Nothing fights in the simulator.) */
const lost = (sim: Sim, depot: SimUnit, n: number) => { const was = depot.hp; sim.frames(n); return was - depot.hp; };
const saw = (sim: Sim) => sim.program("guns") as Record<string, number>;
const inTheGame = (sim: Sim) => (sim as unknown as { game?: { u8: Uint8Array; wrote?(at: number, bytes: number): void } }).game;

test("a tank is one unit, and its guns are found by their own type", (sim) => {
  setUp(sim);
  const { all, men } = saw(sim);
  expect([all, men]).toEqual([1, 1]);
  expect([sim.units({ at: AREA }).length, sim.count(P1, units.AnyUnit, AREA), sim.count(P1, units.Men, AREA), sim.count(P1, units.Buildings, AREA), sim.count(P2, units.Buildings, AREA)]).toEqual([2, 1, 1, 0, 1]);
  if (!inTheGame(sim)) return;
  expect(saw(sim).guns).toBe(1);
  sim.frames(100);
  // (Its attack is one order, and its guns' cooldown is its own.)
  expect(saw(sim).orders).toBe(1);
  expect(saw(sim).cooldown).toBeGreaterThan(20);
});

test("a tank picked and given away goes on firing, for its new owner", (sim) => {
  const { depot, tank } = setUp(sim);
  sim.place(P8, units.ZergZergling, AWAY);
  sim.frames(60);
  expect(tank.owner).toBe(P3);
  if (!inTheGame(sim)) return;
  expect(lost(sim, depot, 100)).toBeGreaterThan(20);
  expect(sim.count(P1, units.SiegeTankTurretTankMode)).toBe(0);
});

test("a tank locked down in a loop over its type holds its fire", (sim) => {
  const { depot } = setUp(sim);
  sim.place(P8, units.ZergZergling, AWAY, 2);
  sim.frames(40);
  if (inTheGame(sim)) expect(lost(sim, depot, 100)).toBe(0);
});

test("a tank that sieges is one morph, and its guns' for a listener that names them", (sim) => {
  const { tank } = setUp(sim), game = inTheGame(sim);
  if (!game) return;
  const order = 0x59cca8 + 336 * (tank as unknown as { slot: number }).slot + 0x4d;
  sim.frames(60);
  game.u8[order] = 98; game.u8[order + 1] = 0; game.wrote?.(order - 1, 4);
  sim.frames(200);
  expect(sim.printed()).toEqual(["5 to 30"]);
  expect([saw(sim).morphs, saw(sim).gunsMorphed]).toEqual([1, 1]);
});
