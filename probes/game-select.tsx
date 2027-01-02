// A unit select() chose that dies or is taken away leaves the selection, as one the player selected does: the panel and
// local.selected do not go on to the next unit made in its place, and the others of a group stay. And what the player selects
// after a select() is what local.selected reads and what the orders go to, also once a key was pressed.
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-select.tsx fixtures/eud/combat-play-base.scx
// In the lifted 1.16.1 game and the simulator. What the panel shows then, only the game drawn can say: probes/select-play.tsx.
// Units selected by hand before the select(), and what becomes of them: probes/game-select-hand.tsx.
import { program, shared, sleep, frames, select, local, mouse, on, print, units, reserveLocation, centerLocation, createUnit, P1, P2, P3, test, expect, type Key, type Sim, type Unit, type UnitType } from "trigscript";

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
on.key("I", () => { step = 8; }, { from: P1 });
on.key("O", () => { step = 9; }, { from: P1 });
on.key("A", () => { step = 10; }, { from: P1 });
// Nothing but a message to every computer, after which the player's own selection is put back.
on.key("P", () => { step = 99; }, { from: P1 });
// The mouse is a message too, when it moves, and only one: a key sends a second when it goes up.
program(async () => { while (true) { const at = mouse(P1); if (at.x == 1) step = 99; await sleep(frames(1)); } }, { owner: P1 });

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
    } else if (now == 8) {
      const a = make(units.TerranMarine);
      make(units.TerranMedic, 1);
      make(units.TerranFirebat, 2);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(10));
      if (a) a.remove();
    } else if (now == 9) {
      const a = make(units.TerranMarine);
      for (let i = 1; i < 7; i++) make(units.TerranMedic, i);
      await sleep(frames(4));
      if (a) select(P1, a);
    } else if (now == 10) {
      // Time for the player to select what he likes, then Hydralisks beside the Marine, and the others out of their reach.
      const a = make(units.TerranMarine);
      make(units.TerranMedic, 7);
      make(units.TerranGhost, 8);
      await sleep(frames(4));
      if (a) select(P1, a);
      await sleep(frames(40));
      centerLocation(SPOT, 704, 660, 200, 64);
      createUnit(P2, units.ZergHydralisk, 4, SPOT);
    }
    await sleep(frames(1));
  }
}, { owner: P1 });

const said = (sim: Sim, key: Key, count = 100) => { const from = sim.printed(P1).length; sim.press(key).frames(count); return sim.printed(P1).slice(from).join(" | "); };
interface Game { m: DataView; wrote?(address: number, bytes: number): void; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
/** The slots of this computer's selection that are used, in the game. */
const slots = (sim: Sim) => { const g = gameOf(sim); return g ? Array.from({ length: 12 }, (_, i) => g.m.getUint32(0x6284b8 + 4 * i, true)).filter((p) => p).length : 0; };
const SELECTION = 0x6284b8, ORDERS = 0x6284e8, PANEL = 0x59723c, UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336;
const addressOf = (u: unknown) => UNIT_TABLE + UNIT_BYTES * (u as { slot: number }).slot;
/** The units Player 1's orders go to, in the game; what they should be where there is no game. */
const orders = (sim: Sim, units: readonly unknown[]) => {
  const g = gameOf(sim);
  return g ? Array.from({ length: 12 }, (_, i) => g.m.getUint32(ORDERS + 4 * i, true)).filter((p) => p) : units.map(addressOf);
};
/**
 * The player selects units: in the game by its own code for a click or a drag (0x49AEF0), which writes this computer's selection, sends
 * the Select (0x4C0860) and says the panel has to be told. `drawn`: the screen is drawn before the next frame, and the panel told.
 */
function choose(sim: Sim, units: ReturnType<Sim["units"]>, drawn = true): void {
  const g = gameOf(sim);
  if (!g) { sim.selectUnits(units); return; }
  const list = 0x597290, was = units.map((_, i) => g.m.getUint32(list + 4 * i, true));
  units.forEach((u, i) => g.m.setUint32(list + 4 * i, addressOf(u), true));
  g.call(0x49aef0, {}, [units.length, list, 0, 1]);
  was.forEach((v, i) => g.m.setUint32(list + 4 * i, v, true));
  if (g.m.getUint32(SELECTION, true) !== addressOf(units[0]) || g.m.getUint8(PANEL) !== 1) throw new Error("the click did not select");
  if (drawn) g.call(0x4c3930, {}, []);
}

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
const typed = (sim: Sim, type: UnitType) => sim.units({ owner: P1, type });
test("a unit clicked after the chosen one is gone keeps the orders when a key is pressed", (sim) => {
  sim.frames(10);
  sim.press("I").frames(30);
  expect(sim.printed(P1).pop()).toBe("999 of 0");
  const medic = typed(sim, units.TerranMedic), firebat = typed(sim, units.TerranFirebat);
  for (const one of [medic, firebat, medic]) {
    choose(sim, one);
    sim.frames(4);
    expect(orders(sim, one)).toEqual(one.map(addressOf));
    sim.press("P").frames(10);
    expect(orders(sim, one)).toEqual(one.map(addressOf));
    expect(sim.printed(P1).pop()).toBe(`${one[0].type} of 1`);
  }
});
test("a group selected after a select() of one unit is all there, and all of it keeps the orders", (sim) => {
  sim.frames(10);
  sim.press("O").frames(20);
  const six = typed(sim, units.TerranMedic);
  expect(six.length).toBe(6);
  choose(sim, six);
  sim.frames(4).press("P").frames(10);
  expect(orders(sim, six)).toEqual(six.map(addressOf));
  expect(sim.printed(P1).pop()).toBe("34 of 6");
});
test("a group given to sim.selectUnits() after a select() of one unit", (sim) => {
  sim.frames(10);
  sim.press("O").frames(20);
  sim.selectUnits(typed(sim, units.TerranMedic)).frames(4);
  expect(sim.printed(P1).pop()).toBe("34 of 6");
});
test("a click while no message goes out", (sim) => {
  sim.frames(10);
  sim.press("I").frames(30);
  const medic = typed(sim, units.TerranMedic);
  choose(sim, medic);
  for (let i = 0; i < 20; i++) { sim.frames(1); if (i) expect(orders(sim, medic)).toEqual(medic.map(addressOf)); }
  expect(sim.printed(P1).pop()).toBe("34 of 1");
});
test("a message in the very frame of the click, before the screen is drawn", (sim) => {
  sim.frames(10);
  sim.press("O").frames(20);
  const six = typed(sim, units.TerranMedic);
  sim.moveMouse(700, 500);
  choose(sim, six, false);
  sim.frames(10);
  expect(orders(sim, six)).toEqual(six.map(addressOf));
  expect(sim.printed(P1).pop()).toBe("34 of 6");
});
test("a click with the mouse's button, which is a message when it goes down and one when it goes up", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(10);
  sim.press("I").frames(30);
  const button = (down: boolean) => { g.m.setUint32(0x6cddc0, down ? 2 : 0, true); g.wrote?.(0x6cddc0, 4); };
  const medic = typed(sim, units.TerranMedic), firebat = typed(sim, units.TerranFirebat);
  for (const one of [medic, firebat]) {
    button(true);
    sim.frames(3);
    button(false);
    choose(sim, one);
    for (let i = 0; i < 8; i++) { sim.frames(1); if (i) expect(orders(sim, one)).toEqual(one.map(addressOf)); }
  }
});
// (A unit the player selected is the game's to take out when it dies: where a missile kills it, a frame after its end, by its place in the
// selection. It must still be there then, or another goes for it, or the game breaks. Only the game has fights.)
for (const [says, chosen, left] of [["him alone", "a", ""], ["another and him", "ba", "b"], ["him between two", "bac", "bc"], ["him and two more", "abc", "bc"]] as const) {
  test(`one that dies in a fight, after the player selected ${says}`, (sim) => {
    const g = gameOf(sim);
    if (!g) return;
    sim.frames(10);
    sim.press("A").frames(20);
    const his = { a: typed(sim, units.TerranMarine)[0], b: typed(sim, units.TerranMedic)[0], c: typed(sim, units.TerranGhost)[0] }, places = { a: addressOf(his.a), b: addressOf(his.b), c: addressOf(his.c) };
    choose(sim, [...chosen].map((n) => his[n as "a" | "b" | "c"]));
    let i = 0;
    for (; i < 400 && typed(sim, units.TerranMarine).length; i++) sim.frames(1);
    if (i === 400) throw new Error("the Marine lives");
    sim.frames(10);
    const now = Array.from({ length: 12 }, (_, j) => g.m.getUint32(SELECTION + 4 * j, true)).filter((p) => p);
    expect(now).toEqual([...left].map((n) => places[n as "a" | "b" | "c"]));
  });
}
