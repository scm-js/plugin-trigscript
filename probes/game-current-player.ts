// TrigScript 4: CurrentPlayer as a player a program for two players compares, counts with and finds a cell by, in the lifted game
// and the simulator. It was 13 in all of these up to 4.8.0, so nobody was ever the killer and no unit was ever one's own.
//   npx tsx scripts/test-game.mts probes/game-current-player.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, on, shared, nextFrame, setDeaths, unitsAt, locations, units, P1, P2, CurrentPlayer, type Player } from "trigscript";

let heard = shared(0);
let lives = shared([5, 5, 5]);
let kills = shared([0, 0]);
let owned = shared([0, 0]);
const isFirst = (p: Player) => p === P1;
class Side { constructor(public who: Player) {} owns(p: Player) { return this.who === p; } }

// (A first program that listens, whatever it hears.)
program(async () => { on.killed(() => { heard += 1; }); }, { name: "ear" });

program(async () => {
  const side = new Side(CurrentPlayer);
  on.killed((u, by) => {
    if (by === CurrentPlayer) kills[CurrentPlayer] += 1;
    if (u.owner == CurrentPlayer) lives[CurrentPlayer]--;
  });
  setDeaths(CurrentPlayer, units.TerranMedic, "set", (CurrentPlayer + 1) * 10 + (isFirst(CurrentPlayer) ? 1 : 2));
  while (true) {
    owned[CurrentPlayer] = unitsAt(locations.Anywhere).filter((u) => u.type === units.TerranFirebat && side.owns(u.owner) && u.owner === CurrentPlayer).length;
    setDeaths(CurrentPlayer, units.TerranGhost, "set", owned[CurrentPlayer] * 100 + kills[CurrentPlayer] * 10 + lives[CurrentPlayer]);
    await nextFrame();
  }
}, { owner: [P1, P2], name: "each" });

test("each player's run is its own player's", { players: [P1, P2] }, (sim) => {
  const seen = () => [P1, P2].map((p) => sim.deaths(p, units.TerranGhost)).join(" ");
  sim.frames(5);
  expect([P1, P2].map((p) => sim.deaths(p, units.TerranMedic)).join(" ")).toBe("11 22");
  const mine = sim.place(P1, units.TerranFirebat, locations.Anywhere, 3), theirs = sim.place(P2, units.TerranFirebat, locations.Anywhere, 2);
  expect([mine.length, theirs.length].join(" ")).toBe("3 2");
  sim.frames(5);
  expect(seen()).toBe("305 205");
  sim.kill(theirs[0], P1);          // P1 kills one of P2's
  sim.frames(4);
  expect(seen()).toBe("315 104");
  sim.kill(mine[0], P2); sim.kill(mine[1], P2);
  sim.frames(4);
  expect(seen()).toBe("113 124");
});
