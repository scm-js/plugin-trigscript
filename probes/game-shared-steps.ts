// What an async handler does between its waits, laid out once for all the runs of it that can wait at a time, in the
// lifted game and the simulator alike: each run has its own unit, killer and numbers.
//   npx tsx scripts/test-game.mts probes/game-shared-steps.ts
import { test, expect, program, on, sleep, frames, nextFrame, print, first, shared, units, reserveLocation, centerLocation, createUnit, P1, P2, P3, P4, P8, type Unit } from "trigscript";

const SPOT = reserveLocation("spot"), HERE = reserveLocation("here");
const SPOTS = [[1300, 1500], [1650, 1400], [1500, 1700]];
const points = shared([0, 0, 0, 0, 0, 0, 0, 0]);

program(async () => {
  centerLocation(SPOT, 1500, 1500, 300, 300);
  let kills = 0, last = -1;
  let boss = null as Unit | null, other = null as Unit | null;
  const rows: { u: Unit | null; hp: number; by: number }[] = [];
  on.killed(async (u, by) => {
    kills++;
    const mine = kills * 100 + u.type, x = u.x;
    let sum = 0;
    for (let i = 0; i < 4; i++) { if (i === 2) continue; sum += mine * i - by; if (sum % 13 === 5) break; }
    print((other ? other.owner === P8 : false) ? `${mine} known` : `${mine} not known`);
    if (kills > 1) boss = first({ owner: P8 });
    if (rows.length < 6) rows.push({ u: first({ owner: P8 }), hp: mine, by });
    points[by] += sum;
    await sleep(frames(2 + by));
    other = boss;
    rows[0].hp += sum;
    switch (kills % 3) { case 0: sum += 7; break; case 1: sum -= last; default: sum += rows.length; }
    centerLocation(HERE, SPOTS[mine % 3][0] + kills, SPOTS[mine % 3][1]);
    if (kills % 2 === 1) createUnit(P4, units.TerranCivilian, 1, HERE);
    print(`${mine} by ${by}: ${sum} ${x === u.x} ${rows[0].hp} ${rows.length}`);
    await sleep(frames(3));
    if (rows.length > 2) rows.shift();
    centerLocation(HERE, SPOTS[(mine + 1) % 3][0], SPOTS[(mine + 1) % 3][1] + by * 8);
    last = sum;
    let all = 0;
    for (const r of rows) all = all * 3 + r.hp + r.by;
    print(`${mine} over: ${last} ${all} ${points[by]}`);
  });
  while (true) await nextFrame();
}, { owner: P1, name: "kills" });

test("several kills in the frames of one another's waits", (sim) => {
  sim.frames(3);
  sim.place(P8, units.TerranSupplyDepot, SPOT);
  const [a] = sim.place(P3, units.ZergZergling, SPOT), [b] = sim.place(P3, units.ZergHydralisk, SPOT), [c] = sim.place(P3, units.TerranMarine, SPOT), [d] = sim.place(P3, units.ZergZergling, SPOT);
  sim.frames(3);
  sim.kill(a, P1).frames(1);
  sim.kill(b, P2).kill(c, P1).frames(4);
  sim.kill(d, P2).frames(20);
  expect(sim.printed().length).toBe(12);
  expect(sim.printed().filter((l) => / known$/.test(l) && !/not/.test(l)).length > 0).toBe(true);
  expect(sim.units({ owner: P4 }).length > 0).toBe(true);
});
