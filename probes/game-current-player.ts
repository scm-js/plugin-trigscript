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
