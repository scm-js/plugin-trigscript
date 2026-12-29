// TrigScript 4: CurrentPlayer compared with a player of the program and as a place in its lists, in a program for two players, in the
// lifted game and the simulator. Up to 4.8.0 the comparison was with 13, so nobody was ever the killer and no unit was ever one's own.
//   npx tsx scripts/test-game.mts probes/game-current-player.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, on, shared, nextFrame, setDeaths, first, unitsAt, locations, units, P1, P2, CurrentPlayer, type Player, type UnitType } from "trigscript";

let heard = shared(0);
let lives = shared([5, 5, 5]);
let kills = shared([0, 0]);
let hurt = shared([0, 0]);
let owned = shared([0, 0]);
const flag = (b: boolean, n: number) => (b ? n : 0);
class Side { constructor(public who: Player) {} owns(p: Player) { return this.who === p; } }

// (A first program that listens, whatever it hears.)
program(async () => { on.killed(() => { heard += 1; }); }, { name: "ear" });

program(async () => {
  const side = new Side(P2);
  let turn: Player = P1;
  on.killed((u, by) => {
    if (by === CurrentPlayer) kills[CurrentPlayer] += 1;
    if (u.owner == CurrentPlayer) lives[CurrentPlayer]--;
  });
  on.attacked(async (u, _amount, by) => { if (by === CurrentPlayer && u.owner !== CurrentPlayer) hurt[CurrentPlayer] += 1; });
  while (true) {
    const g = first({ type: units.TerranGoliath });
    owned[CurrentPlayer] = unitsAt(locations.Anywhere).filter((u) => u.type === units.TerranFirebat && u.owner === CurrentPlayer).length;
    setDeaths(CurrentPlayer, units.TerranGhost, "set", owned[CurrentPlayer] * 100 + kills[CurrentPlayer] * 10 + lives[CurrentPlayer]);
    // The first goliath: whose, whose not, and through a call; then whose turn it is and whose side.
    setDeaths(CurrentPlayer, units.TerranMedic, "set", flag(g?.owner === CurrentPlayer, 1) + flag(g?.owner !== CurrentPlayer, 2) + flag(first({ type: units.TerranGoliath })?.owner === CurrentPlayer, 4) + flag(turn === CurrentPlayer, 8) + flag(side.owns(CurrentPlayer), 16));
    setDeaths(CurrentPlayer, units.TerranVulture, "set", hurt[CurrentPlayer]);
    await nextFrame();
  }
}, { owner: [P1, P2], name: "each" });

// Whom a table or a queue has nobody for, asked at once and by a name kept; and a line that needs to know the answer as the script is built.
const HERO = new Map<UnitType, Player>([[units.TerranMarine, P1], [units.TerranFirebat, P2]]);
const SEATS: Player[] = [P1, P2];
const mine = (p: Player) => p === CurrentPlayer;
program(async () => {
  let queue: Player[] = [P2], types: UnitType[] = [units.TerranMarine, units.TerranFirebat, units.TerranGhost], sum = 0, place = 1;
  queue.push(P1);
  for (const t of types) {
    const hero = HERO.get(t)!, next = queue[place - 1];
    sum = sum * 10 + flag(HERO.get(t)! === CurrentPlayer, 1) + flag(hero === CurrentPlayer, 2) + flag(next === CurrentPlayer, 4) + flag(mine(queue[place]), 1);
    place += 1;
  }
  setDeaths(CurrentPlayer, units.TerranDropship, "set", sum);
  await nextFrame();
  for (const p of SEATS) setDeaths(p, units.TerranWraith, p === CurrentPlayer ? "add" : "subtract", p === CurrentPlayer ? 7 : 2);
  if (sum > 0) return;
  setDeaths(CurrentPlayer, units.TerranDropship, "set", 9999);
}, { owner: [P1, P2], name: "ask" });

const both = (sim: { deaths(p: Player, u: UnitType): number }, u: UnitType) => [P1, P2].map((p) => sim.deaths(p, u)).join(" ");

test("each player's run knows its own kills, losses and units", { players: [P1, P2] }, (sim) => {
  sim.frames(5);
  const mine = sim.place(P1, units.TerranFirebat, locations.Anywhere, 3), theirs = sim.place(P2, units.TerranFirebat, locations.Anywhere, 2);
  expect([mine.length, theirs.length].join(" ")).toBe("3 2");
  sim.frames(5);
  expect(both(sim, units.TerranGhost)).toBe("305 205");
  sim.kill(theirs[0], P1);          // P1 kills one of P2's
  sim.frames(4);
  expect(both(sim, units.TerranGhost)).toBe("315 104");
  sim.kill(mine[0], P2); sim.kill(mine[1], P2);
  sim.frames(4);
  expect(both(sim, units.TerranGhost)).toBe("113 124");
});

test("no unit is nobody's, not Player 1's; a hit is its attacker's", { players: [P1, P2] }, (sim) => {
  sim.frames(5);
  expect(both(sim, units.TerranMedic)).toBe("10 18");
  const [g] = sim.place(P1, units.TerranGoliath, locations.Anywhere);
  sim.frames(4);
  expect(both(sim, units.TerranMedic)).toBe("13 18");
  sim.hit(g, 6, { by: P2 });
  sim.frames(6);
  expect(both(sim, units.TerranVulture)).toBe("0 1");
  sim.kill(g, P2);
  sim.frames(20);
  expect(both(sim, units.TerranMedic)).toBe("10 18");
  sim.place(P2, units.TerranGoliath, locations.Anywhere);
  sim.frames(4);
  expect(both(sim, units.TerranMedic)).toBe("10 21");
});

test("nobody is not Player 1, and a line is told who it runs for", { players: [P1, P2] }, (sim) => {
  sim.frames(6);
  expect(both(sim, units.TerranDropship)).toBe("440 430");
  expect(both(sim, units.TerranWraith)).toBe("5 7");
});

const tax = (p: Player) => { setDeaths(p, units.TerranBattlecruiser, "add", 1); if (p !== CurrentPlayer) setDeaths(CurrentPlayer, units.TerranValkyrie, "add", 1); };
program(async () => {
  let was = -1;
  while (true) {
    const f = first({ type: units.TerranVulture }), owner = f ? f.owner : null, now = owner === null ? 0 : owner === CurrentPlayer ? 1 : 2;
    if (now != was) { setDeaths(CurrentPlayer, units.TerranScienceVessel, "add", 10 + now); if (f) tax(f.owner); }
    was = now;
    await nextFrame();
  }
}, { owner: [P1, P2], name: "owner" });

test("the owner of a unit there may be, in a name and handed to a function", { players: [P1, P2] }, (sim) => {
  sim.frames(5);
  expect(both(sim, units.TerranScienceVessel)).toBe("10 10");
  const [v] = sim.place(P1, units.TerranVulture, locations.Anywhere);
  sim.frames(4);
  // (P1's: himself 11, the other 12; each pays into the owner's, and P2 has one for a unit that is not his.)
  expect([units.TerranScienceVessel, units.TerranBattlecruiser, units.TerranValkyrie].map((u) => both(sim, u)).join(", ")).toBe("21 22, 2 0, 0 1");
  sim.kill(v, P2);
  sim.frames(20);
  sim.place(P2, units.TerranVulture, locations.Anywhere);
  sim.frames(4);
  expect([units.TerranScienceVessel, units.TerranBattlecruiser, units.TerranValkyrie].map((u) => both(sim, u)).join(", ")).toBe("43 43, 2 2, 1 1");
});
