// TrigScript 4, step 1: a shared() variable of a program that runs for two players, in the lifted game and the simulator.
// Each run reads what the other wrote: 4.7.1 kept a copy of the variable a run, refreshed at that run's own writes only.
//   npx tsx scripts/test-game.mts probes/game-shared.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, shared, setResources, setDeaths, units, P1, P2, CurrentPlayer } from "trigscript";

program(async () => {
  let total = shared(0), on = shared(false), turns = shared(0), seen = 0;
  await sleep(frames(2));
  total += 1; if (total > 1) on = true;                     // 1, then 2: the second run sees the first's
  await sleep(frames(2));
  for (let i = 0; i < 3; i++) { total = total * 2 + 1; if (on && total >= 4) seen += total; turns++; await sleep(frames(1)); }
  total -= 5; const kept = total; if (kept === total) seen += 1000; on = !on;
  await sleep(frames(2));
  setResources(CurrentPlayer, "set", total, "ore"); setResources(CurrentPlayer, "set", seen, "gas");
  setDeaths(CurrentPlayer, units.TerranMarine, "set", turns * 10 + (on ? 1 : 0));
  await sleep(frames(50));
}, { owner: [P1, P2], name: "a" });

test("each player's run reads what the other wrote", (sim) => {
  sim.frames(20);
  // 2 → 5, 11 → 23, 47 → 95, 191; then −5 twice. Player 1 saw 5 + 23 + 95, Player 2 11 + 47 + 191.
  expect([P1, P2].map((p) => `${sim.resources(p).ore}/${sim.resources(p).gas}/${sim.deaths(p, units.TerranMarine)}`).join(" ")).toBe("181/1123/61 181/1249/61");
});
