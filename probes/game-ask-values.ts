// TrigScript 4, step 1: players and locations out of variables — in actions, in the units a loop looks at and in a
// pick — in the lifted game and the simulator.
//   npx tsx scripts/test-game.mts probes/game-ask-values.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, createUnit, moveUnit, giveUnits, setResources, setDeaths, unitsOf, unitsAt, allUnits, first, nearest, randomUnit, units, P1, P2, AllPlayers, CurrentPlayer, type Player, type Location } from "trigscript";

const SPOTS = [1 as Location, 2 as Location];
const WRAITH = units.TerranWraith, OVERLORD = units.ZergOverlord;

function made(p: Player): number { let n = 0; for (const u of unitsOf(p, { type: WRAITH })) if (u.hp > 0) n++; return n; }

program(async () => {
  await sleep(frames(3));
  // Actions: two Wraiths of Player 1 at the first place, three of Player 2 at the second.
  let who: Player = P1, i = 0;
  while (i < 2) { createUnit(who, WRAITH, i + 2, SPOTS[i]); setResources(who, "add", 11 * (i + 1), "gas"); who = P2; i++; }
  who = AllPlayers; setResources(who, "add", 1, "ore");
  who = CurrentPlayer; setResources(who, "add", 2, "ore");
  let from: Location = SPOTS[1], to: Location = SPOTS[0];
  who = P2; createUnit(who, OVERLORD, 2, from); moveUnit(who, OVERLORD, 1, from, to);
  giveUnits(who, who === P2 ? P1 : P2, OVERLORD, 1, to);
  await sleep(frames(2));

  // Loops: the player is taken as the loop starts, whatever the body makes of the variable after.
  let p: Player = P1, taken = 0;
  for (const u of unitsOf(p, { type: WRAITH })) { taken++; p = P2; }
  let named = 0; for (const u of allUnits({ type: WRAITH, owner: p })) named += u.owner;
  const calls = made(P1) * 100 + made(p) * 10 + made(CurrentPlayer);
  let inside = 0; for (let k = 0; k < 2; k++) for (const u of unitsAt(SPOTS[k], { type: WRAITH })) inside += k ? 10 : 1;
  let at: Location = 64 as Location; let anywhere = unitsAt(at, { type: WRAITH }).reduce((n, u) => n + 1, 0);
  at = 0 as Location; if (unitsAt(at, { owner: p, type: OVERLORD }).some((u) => u.owner === P2)) anywhere += 100;
  const kept = unitsOf(p, { type: WRAITH }).filter((u) => u.hp > 0).length;

  // Picks.
  at = SPOTS[1]; const near = nearest(WRAITH, at);
  at = SPOTS[0]; const mine = nearest(WRAITH, at, { owner: p });
  const there = first({ owner: p, type: OVERLORD, at: SPOTS[1] }), gone = first({ owner: p, type: OVERLORD, at });
  const drawn = randomUnit(unitsOf(p, { type: WRAITH }));
  const picks = `${near ? near.owner : 9}${mine ? mine.owner : 9}${there ? 1 : 0}${gone ? 1 : 0}${drawn ? drawn.owner : 9}`;
  const same = near ? unitsOf(near.owner, { type: WRAITH }).every((u) => u.owner === near.owner) : false;
  await sleep(frames(100));
}, { name: "good" });

program(async () => {
  await sleep(frames(12));
  // Numbers that are no player and no place: the action is not done, and no unit matches.
  let n = 27, found = 0;
  setDeaths(n as Player, units.TerranMarine, "set", 99); setResources(n as Player, "add", 100, "ore");
  for (const u of unitsOf(n as Player)) found += 1;
  n = -1; setResources(n as Player, "add", 100, "ore"); if (first({ at: n as Location })) found += 10;
  n = 0; createUnit(P1, WRAITH, 5, n as Location); if (nearest(WRAITH, n as Location)) found += 100;
  n = 256; createUnit(P1, WRAITH, 5, n as Location); for (const u of unitsAt(n as Location)) found += 1000;
  // (12 is none too, whose deaths would be Player 1's of the next unit type.)
  n = 12; setDeaths(n as Player, WRAITH, "add", 5); if (randomUnit({ owner: n as Player })) found += 10000;
  await sleep(frames(100));
}, { name: "none" });

program(async () => {
  await sleep(frames(5));
  // What a pick looks for is worked out where the program gets to it, and after what is written before it.
  let i = 0; while (i < 3 && !first({ owner: (i++) as Player, type: OVERLORD, at: SPOTS[1] })) { }
  let n = 2, hit = 0; if (n === 2 && first({ owner: (n++) as Player, type: WRAITH })) hit = 1; if (n === 2 && first({ owner: (n++) as Player })) hit = 2;
  let m = 1; const sum = m * 10 + (first({ owner: (m++) as Player, type: WRAITH }) ? m : 0);
  let q = 0; const field = first({ owner: (q++) as Player, type: WRAITH })?.owner ?? 5; const other = q > 5 ? first({ owner: (q++) as Player })!.hp : 3;
  await sleep(frames(100));
}, { name: "order" });

test("worked out where the program gets to it", (sim) => {
  sim.frames(12);
  const v = sim.program("order");
  expect([v.i, v.n, v.hit, v.sum, v.q, v.field, v.other].join()).toBe("2,3,0,12,1,0,3");
});

test("players and places out of variables", (sim) => {
  sim.frames(10);
  expect([sim.count(P1, WRAITH, SPOTS[0]), sim.count(P2, WRAITH, SPOTS[1]), sim.count(P1, OVERLORD, SPOTS[0]), sim.count(P2, OVERLORD, SPOTS[1])].join()).toBe("2,3,1,1");
  expect([sim.resources(P1).gas, sim.resources(P2).gas, sim.resources(P1).ore, sim.resources(P2).ore].join()).toBe("11,22,3,1");
  const v = sim.program("good");
  expect([v.taken, v.named, v.calls, v.inside, v.anywhere, v.kept].join()).toBe("2,3,232,32,105,3");
  expect(v.picks).toBe("11101");
  expect(v.same).toBe(true);
});

test("a number that is no player or no place does nothing", (sim) => {
  sim.frames(16);
  expect(sim.program("none").found).toBe(0);
  expect(sim.deaths(P1, units.TerranScienceVessel)).toBe(0);
  expect([sim.count(P1, WRAITH), sim.resources(P1).ore, sim.resources(P2).ore].join()).toBe("2,3,1");
  // (The simulator says so; the game has nobody to say it to.)
  if (sim.faults.length) expect(sim).toHaveFaulted("no such player");
});
