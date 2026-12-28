// TrigScript 4, step 1: functions that call themselves and hold something a call cannot keep — a text, try…finally, a
// loop over units — directly or through another, and what is live across a call.
//   npx tsx scripts/test-game.mts probes/game-recursive.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, setDeaths, createUnit, unitsOf, units, setResources, resources, P1, P2, P3, type Player, type Location } from "trigscript";
const H = 1 as Location, O = units.ZergOverlord, W = units.TerranWraith;
const MARINE = units.TerranMarine, GHOST = units.TerranGhost, SCV = units.TerranSCV, TANK = units.TerranSiegeTankTankMode, GOLIATH = units.TerranGoliath, MEDIC = units.TerranMedic, VALKYRIE = units.TerranValkyrie;

function tidy(p: Player, n: number) { try { setDeaths(p, MARINE, "add", 1); } finally { setDeaths(p, GHOST, "add", 1); } if (n > 0) tidy(p, n - 1); }
function caught(p: Player, n: number): number { let r = 0; try { if (n === 1) throw new Error("abc"); } catch (e) { r = (e as Error).message.length; } setDeaths(p, SCV, "add", 1); return n > 0 ? r + caught(p, n - 1) : r; }
function texts(p: Player, s: string, n: number): number { setDeaths(p, TANK, "add", s.length); return n > 0 ? s.length + texts(p, "abc", n - 1) : 0; }
function each(p: Player, n: number) { for (const u of unitsOf(p, { type: W })) { if (u.hp > 0) setDeaths(p, GOLIATH, "add", 1); through(p, n); } }
function through(q: Player, n: number) { if (n > 0) back(q, n); }
function back(q: Player, n: number) { each(q, n - 1); }
function both(p: Player, n: number) { if (n) both(P2, 0); setDeaths(p, MEDIC, "add", 1); }

program(async () => {
  await sleep(frames(3));
  createUnit(P1, W, 2, H); await sleep(frames(1));
  tidy(P1, 1); const threw = caught(P1, 2), said = texts(P1, "ab", 2); each(P1, 1); both(P1, 1);
  await sleep(frames(300));
}, { name: "kinds" });
test("a function that calls itself, whatever it holds", (sim) => {
  sim.frames(14);
  expect([sim.deaths(P1, MARINE), sim.deaths(P1, GHOST), sim.program("kinds").threw, sim.deaths(P1, SCV), sim.program("kinds").said, sim.deaths(P1, TANK), sim.deaths(P1, GOLIATH), sim.deaths(P1, MEDIC), sim.deaths(P2, MEDIC)].join()).toBe("2,2,3,3,5,8,6,1,1");
});

program(async () => {
  await sleep(frames(3));
  // (Places of units used once already, as in any game a while in.)
  for (let i = 0; i < 3; i++) createUnit(P2, O, 1, H)?.remove();
  setResources(P2, "set", 250, "ore");
  await sleep(frames(3));
  function made(n: number): number { if (n <= 0) return 0; const v = createUnit(P3, VALKYRIE, 1, H); const w = made(n - 1); return (v ? 1 : 0) + w * 10; }
  function needs(n: number): number { if (n <= 1) return 1; const need = (n & 7) * 100; const w = needs(n - 1); return (resources(P2, "ore") >= need ? 1 : 0) + w * 10; }
  const units = made(3), ore = needs(4);
  await sleep(frames(300));
}, { name: "live" });
test("keeps a unit and an amount while it calls itself", (sim) => { sim.frames(20); expect([sim.program("live").units, sim.program("live").ore].join()).toBe("111,1100"); });
