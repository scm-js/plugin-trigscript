// TrigScript 4, step 1, to play in Remastered: units made at places and for players the program works out, createUnit()
// giving the unit or null, tables looked up by a value of the program, and variables every program shares. It runs by
// itself, half a minute long; each line says OK or WRONG with its numbers, and the last one how many were right.
//   NO_BASES=1 MAP_NAME="TrigScript step 1" npx tsx scripts/build-fixture.mts probes/step1-play.ts fixtures/eud/trigscript-step1.scx fixtures/eud/game-powers-base.scx
// Its test, in the lifted game beside the simulator:
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/step1-play.ts fixtures/eud/game-powers-base.scx
import { test, expect, program, sleep, seconds, frames, shared, reserveLocation, centerLocation, centerView, createUnit, unitsOf, print, setResources, minerals, units, P1, P2, type Player, type Unit } from "trigscript";

const VIEW = reserveLocation("the view");
const A = reserveLocation("left"), B = reserveLocation("middle"), C = reserveLocation("right"), D = reserveLocation("the crowd");
const SPOTS = [A, B, C];
const WAVES = [
  { name: "Marines", unit: units.TerranMarine, owner: P1, spots: [0, 1], hp: 11, boss: false },
  { name: "Zerglings", unit: units.ZergZergling, owner: P2, spots: [1, 2], hp: 22 },
  { name: "Zealots", unit: units.ProtossZealot, owner: P1, spots: [2, 0], hp: 33, boss: true },
];

// Every program's.
let right = shared(0), lines = shared(0);
let ticks = shared(0);
let turns = shared([0, 0]);
let go = shared(false);

function say(ok: boolean, what: string) { lines++; if (ok) right++; print(`${ok ? "OK    " : "WRONG "}${what}`); }

program(async () => {
  centerLocation(VIEW, 1536, 1536);
  centerLocation(A, 1376, 1500); centerLocation(B, 1536, 1500); centerLocation(C, 1696, 1500);
  centerLocation(D, 1536, 2200);
  centerView(VIEW);
  print("TrigScript step 1: runs by itself for half a minute.");
  await sleep(seconds(3));

  // 1. A table's rows, a unit of each at two places of its own, the unit given and written to.
  print("1. Units out of a table: two of each, for the player and at the places it says");
  let bosses = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    let made = 0, hp = 0;
    for (const s of w.spots) {
      const u = createUnit(w.owner, w.unit, 1, SPOTS[s]);
      if (u) { u.hp = w.hp; u.invincible = true; hp += u.hp; if (u.owner === w.owner && u.type === w.unit) made++; }
    }
    if (w.boss ?? false) bosses++;
    say(made === 2 && hp === w.hp * 2, `${w.name}: ${made} made, hit points ${hp}`);
    await sleep(seconds(2));
  }
  let mine = 0, theirs = 0;
  for (let i = 0; i < WAVES.length; i++) for (const _u of unitsOf(WAVES[i].owner, { type: WAVES[i].unit })) { if (WAVES[i].owner === P1) mine++; else theirs++; }
  say(mine === 4 && theirs === 2 && bosses === 1, `yours ${mine} (4), the computer's ${theirs} (2), bosses ${bosses} (1)`);
  await sleep(seconds(3));

  // 2. A place fills up.
  print("2. 90 Reavers at one place: a unit each time there is room, null when there is none");
  centerLocation(VIEW, 1536, 2200); centerView(VIEW);
  await sleep(seconds(1));
  let made = 0, none = 0, counted = 0;
  for (let i = 0; i < 90; i++) { const u = createUnit(P2, units.ProtossReaver, 1, D); if (u) { made++; u.energy = made; } else none++; }
  for (const u of unitsOf(P2, { type: units.ProtossReaver })) counted++;
  say(made === counted && none > 0 && made + none === 90, `${made} made, ${none} null, ${counted} there`);
  await sleep(seconds(5));
  for (const u of unitsOf(P2, { type: units.ProtossReaver })) u.remove();

  // 3. A loop whose test asks the game.
  setResources(P1, "set", 350, "ore");
  let bought = 0;
  while (minerals(P1) >= 100 && bought < 50) { setResources(P1, "subtract", 100, "ore"); bought++; }
  say(bought === 3 && minerals(P1) === 50, `3. bought ${bought} (3) for 100 ore each, ${minerals(P1)} (50) left`);
  await sleep(seconds(3));

  // 4. Shared: the program below runs for both players, 20 turns each, and adds to what this one reads.
  print("4. A number both players' runs of another program add to");
  go = true;
  let seen = 0;
  while (turns[0] < 20 || turns[1] < 20) { seen = ticks; await sleep(frames(1)); }
  say(ticks === 40, `${ticks} (40): ${turns[0]} by Player 1, ${turns[1]} by Player 2`);
  say(seen === 38, `one frame before ${seen} (38)`);
  await sleep(seconds(2));
  print(`Done: ${right} of ${lines} right (8 of 8)`);
  await sleep(seconds(60));
}, { name: "tour" });

program(async () => {
  let me = 0, again = 0;
  { let runs = shared(0); me = runs; runs++; }
  while (!go) await sleep(frames(1));
  for (let i = 0; i < 20; i++) { ticks++; turns[me] += 1; await sleep(frames(1)); }
  await sleep(seconds(60));
}, { owner: [P1, P2], name: "both" });

test("every line is right", (sim) => {
  sim.frames(1300);
  // (The simulator has room for all 90 Reavers: that line is right in the game alone.)
  expect([sim.program("tour").right, sim.program("tour").lines].join()).toBe(sim.program("tour").none ? "8,8" : "7,8");
});
