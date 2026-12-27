// TrigScript 4, step 1: a table the script has, looked up by a value of the program — texts, fields some rows have not,
// records and lists inside a row, unit types, players and places — in the lifted game and the simulator.
//   npx tsx scripts/test-game.mts probes/game-tables.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, createUnit, unitsOf, units, P1, P2, type Player, type Location, type UnitType } from "trigscript";

interface Wave { name: string; unit: UnitType; owner: Player; at: Location; count: number; hp?: number; note?: string; kind: "air" | "ground"; beats: number[]; pay: { ore: number; label: string } }
const HERE = 1 as Location, THERE = 2 as Location;
const WAVES: Wave[] = [
  { name: "Wraiths", unit: units.TerranWraith, owner: P1, at: HERE, count: 2, hp: 41, kind: "air", beats: [1, 2, 3], pay: { ore: 50, label: "small" } },
  { name: "Overlord", unit: units.ZergOverlord, owner: P2, at: THERE, count: 1, note: "slow", kind: "air", beats: [], pay: { ore: 75, label: "slow" } },
  { name: "Tank", unit: units.TerranSiegeTankTankMode, owner: P2, at: HERE, count: 1, hp: 7, note: "", kind: "ground", beats: [40000, 5], pay: { ore: 100000, label: "big" } },
];
const GRID = [[1, 2, 3], [40, 50, 60]], JAGGED = [[5], [], [6, 7, 8]], RATES = [[0.5, 1.5], [2.25]];

const describeWave = (w: Wave) => `${w.name} ${w.kind} ${w.note ?? "-"} ${w.hp ?? 0} ${w.pay.label} ${w.pay.ore} ${w.beats.length}`;

program(async () => {
  await sleep(frames(3));
  let made = 0, sum = 0, weak = 0;
  for (let i = 0; i < WAVES.length; i++) {
    const w = WAVES[i];
    for (let k = 0; k < w.count; k++) { const u = createUnit(w.owner, w.unit, 1, w.at); if (u) { made++; if (w.hp !== undefined) u.hp = w.hp; } }
    for (const b of w.beats) sum += b;
    for (let k = 0; k < w.beats.length; k++) sum += w.beats[k] * k;
  }
  await sleep(frames(2));
  for (const u of unitsOf(P1, { type: units.TerranWraith })) if (u.hp === 41) weak++;
  let i = 1; const one = describeWave(WAVES[i]); i = 2; const two = describeWave(WAVES[i]); i = 0;
  let best = WAVES[0]; for (let k = 0; k < WAVES.length; k++) { const w = WAVES[k]; if (w.pay.ore > best.pay.ore) best = w; }
  const top = `${best.name} ${best.beats.length}`;
  const { name, note = "none", hp = 9, pay } = WAVES[i + 1]; i = 2;
  const taken = `${name} ${note} ${hp} ${pay.ore}`;
  const missed = WAVES.find((w) => w.count === 5 + i); const lost = missed?.name ?? "nobody";
  let cells = 0; for (let r = 0; r < 2; r++) { const row = GRID[r]; for (const x of row) cells += x; cells += GRID[r][r] * 1000; }
  let tall = 0; for (let r = 0; r < 3; r++) tall = tall * 10 + JAGGED[r].length + (JAGGED[r].at(-1) ?? 0);
  let rate = 0.25; for (let r = 0; r < 2; r++) for (const x of RATES[r]) rate += x; const quarters = Math.trunc(rate * 4);
  const said = `${taken} ${lost} ${cells} ${tall} ${quarters}`;
  await sleep(frames(100));
}, { name: "tables" });

// Rows there are none of: nothing is read, and the map goes on.
program(async () => {
  await sleep(frames(30));
  let i = 40;
  const far = WAVES[i], row = GRID[i]; let past = `${far.name}|${far.beats.length}|${far.beats[0]}|${far.hp ?? 3}|${row[1]}`;
  i = -5; past += `|${WAVES[i].name}|${JAGGED[i].length}|${GRID[1][i]}`;
  await sleep(frames(100));
}, { name: "past" });

test("rows of a table", (sim) => {
  sim.frames(15);
  const v = sim.program("tables");
  expect(v.made).toBe(4); expect(v.weak).toBe(2); expect(v.sum).toBe(40024);
  expect(v.one).toBe("Overlord air slow 0 slow 75 0"); expect(v.two).toBe("Tank ground  7 big 100000 2"); expect(v.top).toBe("Tank 2");
  expect(v.said).toBe("Overlord slow 9 75 nobody 51156 611 18");
});

test("rows there are none of", (sim) => {
  sim.frames(40);
  expect(sim.program("past").past).toBe("|0|0|3|0||0|0");
  if (sim.faults.length) expect(sim).toHaveFaulted("past the end");
});
