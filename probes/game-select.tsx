// A unit select() chose that dies or is taken away leaves the selection, as one the player selected does: the panel and
// local.selected do not go on to the next unit made in its place, and the others of a group stay.
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-select.tsx fixtures/eud/combat-play-base.scx
// In the lifted 1.16.1 game and the simulator. What the panel shows then, only the game drawn can say: probes/select-play.tsx.
import { program, shared, sleep, frames, select, local, on, print, units, reserveLocation, centerLocation, createUnit, P1, P3, test, expect, type Key, type Sim, type Unit, type UnitType } from "trigscript";

const SPOT = reserveLocation("spot");
function make(type: UnitType, i = 0): Unit | null {
  centerLocation(SPOT, 704 + 64 * i, 608, 64, 64);
  return createUnit(P1, type, 1, SPOT);
}

// What is selected, said whenever it changes.
program(async () => {
  let was = -1, wasOf = -1;
  while (true) {
    const u = local.selected;
    let now = 999;
    if (u) now = u.type;
    const n = local.selectionCount;
    if (now != was || n != wasOf) { was = now; wasOf = n; print(`${was} of ${wasOf}`); }
    await sleep(frames(1));
  }
}, { owner: P1 });

let step = shared(0);
on.key("Q", () => { step = 1; }, { from: P1 });
on.key("W", () => { step = 2; }, { from: P1 });
on.key("E", () => { step = 3; }, { from: P1 });
on.key("R", () => { step = 4; }, { from: P1 });
on.key("T", () => { step = 5; }, { from: P1 });
on.key("Y", () => { step = 6; }, { from: P1 });
on.key("U", () => { step = 7; }, { from: P1 });

program(async () => {
  while (true) {
    const now = step;
    step = 0;
    if (now == 1) {
      const a = make(units.TerranMarine);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(10));
      if (a) a.remove();
      await sleep(frames(4));
      make(units.TerranFirebat);
    } else if (now == 2) {
      const a = make(units.TerranMarine);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(10));
      if (a) a.kill();
      await sleep(frames(40));
      make(units.TerranFirebat);
    } else if (now == 3) {
      const a = make(units.TerranMarine), b = make(units.TerranGhost, 1), c = make(units.TerranMedic, 2);
      await sleep(frames(4));
      if (a) if (b) if (c) select(P1, [a, b, c]);
      await sleep(frames(10));
      if (a) a.remove();
      await sleep(frames(10));
      if (c) c.kill();
      await sleep(frames(40));
      if (b) b.remove();
    } else if (now == 4) {
      const a = make(units.TerranSiegeTankTankMode);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(10));
      if (a) a.give(P3);
      await sleep(frames(10));
      if (a) a.remove();
      await sleep(frames(4));
      make(units.TerranGoliath);
    } else if (now == 5) {
      // Another chosen after it: the first one's end is nothing to the selection.
      const a = make(units.TerranMarine), b = make(units.TerranGhost, 1);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(4));
      if (b) select(P1, b);
      await sleep(frames(4));
      if (a) a.remove();
      await sleep(frames(10));
      if (b) b.remove();
    } else if (now == 6) {
      const a = make(units.TerranMarine);
      make(units.TerranMedic, 1);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(20));
      if (a) a.remove();
    } else if (now == 7) {
      // In the very frame, and the one after.
      const a = make(units.TerranMarine), b = make(units.TerranGhost, 1);
      await sleep(frames(4));
      if (a) if (b) select(P1, [a, b]);
      await sleep(frames(4));
      if (a) a.remove();
      const then = local.selected;
      print(`then ${then ? "one" : "none"} of ${local.selectionCount}`);
      await sleep(frames(1));
      const after = local.selected;
      print(`after ${after ? "one" : "none"} of ${local.selectionCount}`);
    }
    await sleep(frames(1));
  }
}, { owner: P1 });

const said = (sim: Sim, key: Key, count = 100) => { const from = sim.printed(P1).length; sim.press(key).frames(count); return sim.printed(P1).slice(from).join(" | "); };
interface Game { m: DataView }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
/** The slots of this computer's selection that are used, in the game. */
const slots = (sim: Sim) => { const g = gameOf(sim); return g ? Array.from({ length: 12 }, (_, i) => g.m.getUint32(0x6284b8 + 4 * i, true)).filter((p) => p).length : 0; };

test("one that is removed: nothing is selected, and not the next unit in its place", (sim) => {
  sim.frames(10);
  expect(said(sim, "Q")).toBe("0 of 1 | 999 of 0");
  expect(slots(sim)).toBe(0);
});
test("one that is killed", (sim) => {
  sim.frames(10);
  expect(said(sim, "W")).toBe("0 of 1 | 999 of 0");
  expect(slots(sim)).toBe(0);
});
test("of a group, the others stay, in their order", (sim) => {
  sim.frames(10);
  expect(said(sim, "E", 120)).toBe("0 of 3 | 1 of 2 | 1 of 1 | 999 of 0");
});
test("one that was given away and then removed", (sim) => {
  sim.frames(10);
  expect(said(sim, "R")).toBe("5 of 1 | 999 of 0");
});
test("another one chosen since stays when the first is gone", (sim) => {
  sim.frames(10);
  expect(said(sim, "T")).toBe("0 of 1 | 1 of 1 | 999 of 0");
});
test("in the frame it goes, its slot is still taken", (sim) => {
  sim.frames(10);
  expect(said(sim, "U", 30).split(" | ").filter((l) => /then|after/.test(l)).join()).toBe("then none of 2,after one of 1");
});
test("what the player has selected since stays", (sim) => {
  sim.frames(10);
  sim.press("Y").frames(14);
  const medic = sim.units({ owner: P1, type: units.TerranMedic });
  sim.selectUnits(medic).frames(60);
  expect(sim.printed(P1).pop()).toBe("34 of 1");
});
