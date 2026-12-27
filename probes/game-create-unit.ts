// TrigScript 4, step 1: createUnit() gives the unit it made, or null when the game had no room — in the lifted game and
// the simulator.
//   npx tsx scripts/test-game.mts probes/game-create-unit.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, createUnit, unitsOf, first, units, P1, P2, type Player, type Location, type Unit } from "trigscript";

const HERE = 1 as Location, THERE = 2 as Location, PLACES = [HERE, THERE];
const WRAITH = units.TerranWraith, OVERLORD = units.ZergOverlord, TANK = units.TerranSiegeTankTankMode, REAVER = units.ProtossReaver, SCOUT = units.ProtossScout;

/** A unit of the caller's, weakened; the function's own null goes back when none was made. */
function weak(p: Player, hp: number): Unit | null { const u = createUnit(p, OVERLORD, 1, HERE); if (!u) return null; u.hp = hp; return u; }
const wraith = (p: Player) => createUnit(p, WRAITH, 1, THERE);
function mark(u: Unit | null, hp: number) { if (u) u.hp = hp; }

program(async () => {
  await sleep(frames(3));
  // The unit is the one made, among others of its type at the same place.
  createUnit(P1, WRAITH, 3, HERE);
  const a = createUnit(P1, WRAITH, 1, HERE);
  if (a) a.hp = 41;
  let marked = 0, whole = 0; for (const u of unitsOf(P1, { type: WRAITH })) if (u.hp === 41) marked++; else if (u.hp === u.maxHp) whole++;
  const own = a ? a.hp * 100 + a.owner * 10 + (a.type === WRAITH ? 1 : 0) : -1;

  // Out of variables, out of functions, handed on, kept in a list, asked at once.
  let sum = 0;
  for (let k = 0; k < 2; k++) { const u = createUnit(k as Player, k ? OVERLORD : WRAITH, 1, PLACES[k]); if (u) { u.hp = 50 + k; sum = sum * 100 + u.hp; } }
  const w = weak(P2, 33), x = wraith(P2);
  mark(createUnit(P2, WRAITH, 1, THERE), 77);
  const last = first({ owner: P2, type: WRAITH, at: THERE });
  const squad: (Unit | null)[] = [wraith(P1), createUnit(P1, WRAITH, 1, HERE)];
  if (squad[1]) squad[1].hp = 60; const half = squad[1] ? squad[1].hp : 0;
  const more = `${w ? w.hp : 0} ${x ? x.owner : 9} ${half}`;
  let asked = 0; if (createUnit(P2, WRAITH, 1, HERE)) asked++;
  createUnit(P2, OVERLORD, 1, HERE)?.kill();
  // A tank is the tank, not its turret.
  const t = createUnit(P1, TANK, 1, THERE); const tank = t ? (t.type === TANK ? t.hp : -2) : -1;
  await sleep(frames(3));
  const still = (a ? a.hp : 0) * 100 + (w ? 1 : 0);
  if (a) a.kill();
  await sleep(frames(40));
  const after = a ? 1 : 0;
  await sleep(frames(100));
}, { name: "made" });

// A spot fills up: every unit that was made is given, and null says there was no room. In the game only.
program(async () => {
  await sleep(frames(80));
  let made = 0, none = 0, wrong = 0;
  for (let k = 0; k < 90; k++) { const u = createUnit(P2, REAVER, 1, THERE); if (u) { made++; if (u.type !== REAVER || u.owner !== P2) wrong++; u.energy = made; } else none++; }
  let there = 0; for (const u of unitsOf(P2, { type: REAVER })) there++;
  // No such place, no such player: nothing is made, and nothing is given.
  let l = 0 as Location, p = 27 as Player, odd = 0;
  if (createUnit(P1, WRAITH, 1, l)) odd++;
  if (createUnit(p, WRAITH, 1, HERE)) odd++;
  await sleep(frames(100));
}, { name: "crowd" });

// Made only where the program gets to it, each time it does, and in its order.
function scouts(): number { let n = 0; for (const u of unitsOf(P2, { type: SCOUT })) n++; return n; }
function chain(n: number): number { if (n <= 0) return 0; if (createUnit(P2, SCOUT, 1, THERE)) return 1 + chain(n - 1); return 0; }
program(async () => {
  await sleep(frames(3));
  let ready = 0, out = "", k = 0;
  if (ready === 1 && createUnit(P2, SCOUT, 1, HERE)) k = 100;
  out += `${scouts()} `;
  if (createUnit(P2, SCOUT, 1, HERE) || createUnit(P2, SCOUT, 1, HERE)) k++;
  out += `${scouts()} `;
  while (k < 3 && createUnit(P2, SCOUT, 1, HERE)) k++;
  out += `${scouts()} `;
  const hp = ready ? createUnit(P2, SCOUT, 1, HERE)!.hp : 7; const field = createUnit(P2, SCOUT, 1, HERE)?.kills ?? 9;
  createUnit(P2, SCOUT, 1, HERE)!.hp -= 50;
  out += `${scouts()} ${hp}${field} `;
  do { k++; if (k === 5) continue; } while (k < 6 && createUnit(P2, SCOUT, 1, HERE));
  out += `${scouts()} ${k} `;
  const one = (p: Player) => { const u = createUnit(p, SCOUT, 1, THERE); if (u) u.hp = 12; return u ? 1 : 0; };
  const both = k * 10 + (one(P2) ? k : 0) + [P2, P2].filter((p) => createUnit(p, SCOUT, 1, THERE) !== null).length;
  out += `${scouts()} ${both} ${chain(3)} ${scouts()} ${ready ? `${createUnit(P2, SCOUT, 1, HERE)!.hp}` : "none"} ${scouts()}`;
  await sleep(frames(100));
}, { name: "reached" });

test("made where the program gets to it", (sim) => {
  sim.frames(10);
  expect(sim.program("reached").out).toBe("0 1 3 5 70 7 6 10 68 3 13 none 13");
});

test("the unit that was made", (sim) => {
  sim.frames(12);
  const v = sim.program("made");
  expect(v.marked).toBe(1); expect(v.whole).toBe(3); expect(v.own).toBe(4101);
  expect(v.sum).toBe(5051); expect(v.more).toBe("33 1 60"); expect(v.asked).toBe(1);
  expect(v.tank).toBe(150); expect(v.still).toBe(4101);
  sim.frames(50);
  expect(sim.program("made").after).toBe(0);
});

test("none when there is no room", (sim) => {
  sim.frames(90);
  const v = sim.program("crowd");
  expect(v.wrong).toBe(0); expect(v.odd).toBe(0);
  expect((v.made as number) + (v.none as number)).toBe(90);
  expect(v.there).toBe(v.made as number);
  // (The simulator says that no such place and no such player are none; the game has nobody to say it to.)
  if (sim.faults.length) expect(sim).toHaveFaulted("no such player");

});
