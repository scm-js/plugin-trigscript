// TrigScript 4, step 1: a shared() variable of a program that runs for two players, in the lifted game and the simulator.
// Each run reads what the other wrote: 4.7.1 kept a copy of the variable a run, refreshed at that run's own writes only.
//   npx tsx scripts/test-game.mts probes/game-shared.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, shared, setResources, setDeaths, units, P1, P2, CurrentPlayer, type u8, type fixed } from "trigscript";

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

// `let score = shared(0)` at the top of the file: every program's, and every player's run of one. The programs run in the
// order they are written, each one's players in the order of their slots; each sees what those before it wrote this frame,
// and what those after it wrote the frame before.
let score = shared(0);
let ready = shared(false);
let lives = shared([3, 3, 3]);
let small: u8 = shared(250);
let half: fixed = shared(1.5);
let from = 0;
function lose(i: number) { lives[i] -= 1; if (lives[i] <= 0) ready = true; return lives[i]; }

program(async () => {
  let before = 0;
  while (true) { before = score; await sleep(frames(1)); }
}, { owner: P1, name: "first" });
program(async () => {
  let after = 0, left = 0;
  for (let i = from; i < 4; i++) { score += 1; after = score; small += 2; half += 0.25; left = lose(i % 2); await sleep(frames(1)); }
  await sleep(frames(50));
}, { owner: [P1, P2], name: "both" });
program(async () => {
  let now = 0, sum = 0, woke = 0, twice = 0;
  while (!ready) { now = score; await sleep(frames(1)); }
  woke = score;
  for (const l of lives) sum += l;
  twice = score * score;
  await sleep(frames(50));
}, { owner: P1, name: "last" });

// Started once: no run and no turn of a loop puts it back.
program(async () => {
  let got = 0;
  for (let i = from; i < 3; i++) { let s = shared(10); s += 1; got = s; }
  await sleep(frames(50));
}, { owner: [P1, P2], name: "once" });

test("programs share what is at the top of the file, in the order they are written", (sim) => {
  sim.frames(3);
  // Two frames of the programs: 1 and 2, then 3 and 4.
  expect([sim.program("first").before, sim.program("both", P1).after, sim.program("both", P2).after].join()).toBe("2,3,4");
  sim.frames(20);
  expect([sim.program("last").now, sim.program("last").woke, sim.program("last").sum, sim.program("last").twice].join()).toBe("4,6,3,36");
  expect([sim.program("last").score, sim.program("first").before, sim.program("both", P2).small].join()).toBe("8,8,255");
  expect(sim.program("both", P1).half).toBe(3.5 * 65536); // (A fixed number, as a test reads it.)
});

test("a shared variable starts once", (sim) => {
  sim.frames(5);
  expect([sim.program("once", P1).got, sim.program("once", P2).got].join()).toBe("13,16");
});
