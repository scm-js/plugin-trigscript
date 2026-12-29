// TrigScript 4: nobody kept in a number of a unit's, and in a message nobody sent, is not Player 1, in the lifted game and the
// simulator. Beside game-nobody.ts, whose map is as large as a copy of the game takes.
//   npx tsx scripts/test-game.mts probes/game-nobody-kept.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, first, chatted, locations, nextFrame, units, P1, P2, P3, CurrentPlayer, type Player } from "trigscript";

program(async () => {
  const seats = new Map<number, Player>(), kept = { sum: 0 };
  seats.set(1, P2);
  let t = 0;
  while (t < 30) {
    t++;
    const u = first({ type: units.TerranGhost }), said = chatted(P1, "kick {p}");
    if (u) {
      u.kills = seats.get(4)!;
      u.energy = seats.get(4)!;
      if ((u.kills as Player) === CurrentPlayer) kept.sum += 1;
      if ((u.energy as Player) === CurrentPlayer) kept.sum += 100;
      if ((said!.p as Player) === CurrentPlayer) kept.sum += 10000;
    }
    await nextFrame();
  }
  let turn: Player = P1, n = 0;
  turn = ((turn + 1) % 3) as Player;
  do { n++; turn = n > 3 ? P3 : turn; } while (turn === CurrentPlayer);
  kept.sum += n * 1000000;
  while (true) await nextFrame();
}, { owner: P1, name: "kept" });

test("nobody kept in a unit's kills and energy, a message nobody sent, and a loop that asks once", (sim) => {
  sim.frames(2);
  sim.place(P1, units.TerranGhost, locations.Anywhere);
  sim.frames(34);
  expect((sim.program("kept").kept as { sum: number }).sum).toBe(1000000);
});
