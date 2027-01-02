// select() while the player has other units selected by hand, and what becomes of those after it. The game keeps each unit the player
// selects marked, with its place in the selection, and takes it out by that place when it dies, is removed, is given away or goes
// into a transport. So its place has to be right then, whatever select() chose in between.
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-select-hand.tsx fixtures/eud/combat-play-base.scx
// In the lifted 1.16.1 game and the simulator. Clicks, marks, fights and transports are the game's own; the simulator has what the
// script reads.
import { program, shared, sleep, frames, select, local, mouse, on, print, units, reserveLocation, centerLocation, createUnit, P1, P2, P3, test, expect, type Key, type Sim, type Unit, type UnitType } from "trigscript";

const SPOT = reserveLocation("spot");
function make(type: UnitType, x: number, y = 608, player = P1): Unit | null {
  centerLocation(SPOT, x, y, 64, 64);
  return createUnit(player, type, 1, SPOT);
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

let step = shared(0), which = shared(0);
on.key("2", () => { which = 1; }, { from: P1 });
on.key("3", () => { which = 2; }, { from: P1 });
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
on.key("S", () => { step = 11; }, { from: P1 });
on.key("D", () => { step = 12; }, { from: P1 });
on.key("F", () => { step = 13; }, { from: P1 });
on.key("G", () => { step = 14; }, { from: P1 });
// Nothing but a message to every computer, after which the player's own selection is put back.
on.key("P", () => { step = 99; }, { from: P1 });
program(async () => { while (true) { const at = mouse(P1); if (at.x == 1) step = 99; await sleep(frames(1)); } }, { owner: P1 });

// Three the player selects by hand (a Marine, a Firebat, a Medic), and two for select() (a Ghost, a Goliath).
program(async () => {
  await sleep(frames(2));
  const a = make(units.TerranMarine, 400), b = make(units.TerranFirebat, 800), c = make(units.TerranMedic, 1200);
  const d = make(units.TerranGhost, 800, 1000), e = make(units.TerranGoliath, 900, 1000);
  while (true) {
    const now = step;
    step = 0;
    if (a) if (b) if (c) if (d) if (e) {
      let one = a;
      if (which == 1) one = b;
      if (which == 2) one = c;
      if (now == 1) select(P1, d);
      else if (now == 2) one.remove();
      else if (now == 3) one.kill();
      else if (now == 4) one.give(P3);
      else if (now == 5) {
        centerLocation(SPOT, one.x, one.y + 40, 64, 64);
        createUnit(P2, units.ZergHydralisk, 4, SPOT);
      } else if (now == 6) { select(P1, d); select(P1, e); }
      else if (now == 7) { select(P1, d); await sleep(frames(1)); select(P1, e); }
      else if (now == 8) select(P1, [c, a]);
      else if (now == 9) { select(P1, d); one.remove(); }
      else if (now == 10) { select(P1, d); await sleep(frames(1)); one.remove(); }
      else if (now == 11) d.remove();
      else if (now == 12) { for (let i = 0; i < 12; i++) make(units.ProtossZealot, 400 + 64 * i, 1200); }
      else if (now == 13) { for (let i = 0; i < 48; i++) { select(P1, d); await sleep(frames(1)); } }
      else if (now == 14) make(units.TerranDropship, one.x + 50, one.y);
    }
    await sleep(frames(1));
  }
}, { owner: P1 });

interface Game { m: DataView; u8: Uint8Array; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
const SELECTION = 0x6284b8, SHOWN = 0x597208, ORDERS = 0x6284e8, PANEL = 0x59723c, COUNT = 0x59723d, LEAD = 0x597248, UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336;
const addressOf = (u: unknown) => UNIT_TABLE + UNIT_BYTES * (u as { slot: number }).slot;
const list = (g: Game, at: number) => { const out: number[] = []; for (let i = 0; i < 12; i++) { const p = g.m.getUint32(at + 4 * i, true); if (p) out.push(p); } return out; };
const typed = (sim: Sim, type: UnitType) => sim.units({ owner: P1, type });
type Units = ReturnType<Sim["units"]>;
const hand = (sim: Sim): Units => [typed(sim, units.TerranMarine)[0], typed(sim, units.TerranFirebat)[0], typed(sim, units.TerranMedic)[0]];
/** The player selects units, by the game's own code for a click or a drag (0x49AEF0). */
function choose(sim: Sim, units: Units, drawn = true): void {
  const g = gameOf(sim);
  if (!g) { sim.selectUnits(units); return; }
  const at = 0x597290, was = units.map((_, i) => g.m.getUint32(at + 4 * i, true));
  units.forEach((u, i) => g.m.setUint32(at + 4 * i, addressOf(u), true));
  g.call(0x49aef0, {}, [units.length, at, 0, 1]);
  was.forEach((v, i) => g.m.setUint32(at + 4 * i, v, true));
  if (drawn) g.call(0x4c3930, {}, []);
}
/** Every unit the game has marked, as its type at its place, and what its slot holds: "0:0 32:1", with ! where the slot is another's. */
function marks(g: Game): string {
  const out: [number, string][] = [];
  for (let i = 0; i < 1700; i++) {
    const u = UNIT_TABLE + UNIT_BYTES * i, sprite = g.m.getUint32(u + 0x0c, true);
    if (!sprite || !g.u8[u + 0x4d] || !(g.u8[sprite + 0x0e] & 8)) continue;
    const place = g.u8[sprite + 0x0b];
    out.push([place, `${g.m.getUint16(u + 0x64, true)}:${place}${g.m.getUint32(SELECTION + 4 * place, true) === u ? "" : "!"}`]);
  }
  return out.sort((x, y) => x[0] - y[0]).map((x) => x[1]).join(" ");
}
const typesAt = (g: Game, at: number) => list(g, at).map((p) => g.m.getUint16(p + 0x64, true)).join();
/** What the player sees and gives orders to: the panel's units and its count and lead, and his orders' units. */
function seen(sim: Sim, types: string): void {
  const last = sim.printed(P1).pop(), all = types ? types.split(",") : [];
  expect(last).toBe(all.length ? `${all[0]} of ${all.length}` : "999 of 0");
  const g = gameOf(sim);
  if (!g) return;
  expect(typesAt(g, SHOWN)).toBe(types);
  expect(g.u8[COUNT]).toBe(all.length);
  const lead = g.m.getUint32(LEAD, true);
  expect(all.length ? all.includes(`${g.m.getUint16(lead + 0x64, true)}`) : lead === 0).toBe(true);
  expect(typesAt(g, ORDERS)).toBe(types);
}
const DEAD = ["32:0 34:1", "0:0 34:1", "0:0 32:1"];
/** Which of the three the other keys are for: the first, where none is said. */
const KEYS: readonly Key[] = ["P", "2", "3"];
/** The player's next click, on those of the three that are left: all of it is his again, and a unit that goes then goes alone. */
function clickAgain(sim: Sim): void {
  const left = [typed(sim, units.TerranMarine)[0], typed(sim, units.TerranFirebat)[0], typed(sim, units.TerranMedic)[0]].filter((u) => u);
  choose(sim, left);
  sim.press("P").frames(12);
  seen(sim, left.map((u) => u.type).join());
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe(left.map((u, i) => `${u.type}:${i}`).join(" "));
}

/** Loads a unit into a Dropship beside it, as its own order to enter (only the game has it). */
function load(sim: Sim, g: Game, u: number): void {
  const ship = addressOf(sim.units({ owner: P1, type: units.TerranDropship })[0]);
  g.m.setUint32(u + 0x5c, ship, true);
  g.u8[u + 0x4d] = 0x5c; g.u8[u + 0x4e] = 0;
}

for (const [says, key, wait] of [["is removed", "W", 12], ["is killed by a trigger", "E", 60], ["is given away", "R", 12], ["dies in a fight", "T", 0]] as const) {
  for (const i of [0, 1, 2]) {
    test(`of three selected by hand, number ${i + 1} ${says} after a select() of another`, (sim) => {
      if (key === "T" && !gameOf(sim)) return;
      sim.frames(12);
      const three = hand(sim), type = three[i].type;
      choose(sim, three);
      sim.press(KEYS[i]).frames(6);
      sim.press("Q").frames(8);
      seen(sim, "1");
      sim.press("P").frames(8);
      seen(sim, "1");
      sim.press(key).frames(wait);
      for (let n = 0; key === "T" && n < 600 && typed(sim, type).length; n++) sim.frames(1);
      if (key === "T") sim.frames(8);
      expect(typed(sim, type).length).toBe(0);
      seen(sim, "1");
      const g = gameOf(sim);
      // (One given away stays selected, and marked, in the game.)
      if (g) expect(marks(g)).toBe(key === "R" ? "0:0 32:1 34:2" : DEAD[i]);
      sim.press("P").frames(8);
      seen(sim, "1");
      if (key !== "T") clickAgain(sim);
    });
  }
}
for (const i of [0, 1, 2]) {
  test(`of three selected by hand, number ${i + 1} goes into a transport after a select() of another`, (sim) => {
    const g = gameOf(sim);
    if (!g) return;
    sim.frames(12);
    const three = hand(sim), u = addressOf(three[i]);
    sim.press(KEYS[i]).frames(6);
    sim.press("G").frames(6);
    choose(sim, three);
    sim.press("Q").frames(8);
    seen(sim, "1");
    load(sim, g, u);
    for (let n = 0; n < 200 && !(g.m.getUint32(u + 0xdc, true) & 0x40); n++) sim.frames(1);
    expect(g.m.getUint32(u + 0xdc, true) & 0x40).toBe(0x40);
    sim.frames(8);
    seen(sim, "1");
    expect(marks(g)).toBe(DEAD[i]);
  });
  // (Every frame between the two, so that the select() falls in each one of the unit's last frames.)
  test(`number ${i + 1} of them on its way into a transport while select() runs every few frames`, (sim) => {
    const g = gameOf(sim);
    if (!g) return;
    for (let late = 0; late < 12; late++) {
      sim.frames(12);
      const three = hand(sim);
      if (!three[i]) break;
      const u = addressOf(three[i]);
      if (!late) { sim.press(KEYS[i]).frames(6); sim.press("G").frames(6); choose(sim, three); }
      if (late === 1) load(sim, g, u);
      sim.press(late & 1 ? "Q" : "U").frames(1 + late % 3);
    }
    sim.frames(20);
    expect(g.m.getUint32(addressOf(sim.units({ owner: P1, type: units.TerranDropship })[0]) + 0xb0, true) & 0xffff).not.toBe(0);
    expect(marks(g)).toBe(DEAD[i]);
  });
  test(`number ${i + 1} dies in a fight while select() runs every frame, of one and of another`, (sim) => {
    const g = gameOf(sim);
    if (!g) return;
    sim.frames(12);
    const three = hand(sim), type = three[i].type;
    choose(sim, three);
    sim.press(KEYS[i]).frames(6);
    sim.press("T").frames(6);
    for (let n = 0; n < 600 && typed(sim, type).length; n++) { if (n % 3 === 0) sim.press(n % 6 ? "Q" : "Y"); sim.frames(1); }
    expect(typed(sim, type).length).toBe(0);
    sim.frames(4);
    expect(marks(g)).toBe(DEAD[i]);
  });
  test(`number ${i + 1} is removed in the very frame of the select()`, (sim) => {
    sim.frames(12);
    choose(sim, hand(sim));
    sim.press(KEYS[i]).frames(6);
    sim.press("O").frames(10);
    seen(sim, "1");
    clickAgain(sim);
  });
  test(`number ${i + 1} is removed in the frame after the select()`, (sim) => {
    sim.frames(12);
    choose(sim, hand(sim));
    sim.press(KEYS[i]).frames(6);
    sim.press("A").frames(10);
    seen(sim, "1");
    const g = gameOf(sim);
    if (g) expect(marks(g)).toBe(DEAD[i]);
    clickAgain(sim);
  });
}
test("one of the three clicked after the select() is the player's selection, and then another of them", (sim) => {
  sim.frames(12);
  const three = hand(sim);
  choose(sim, three);
  sim.press("Q").frames(8);
  for (const i of [1, 2, 0]) {
    choose(sim, [three[i]]);
    sim.press("P").frames(8);
    seen(sim, `${three[i].type}`);
    const g = gameOf(sim);
    if (g) expect(marks(g)).toBe(`${three[i].type}:0`);
  }
  sim.press("Q").frames(8);
  seen(sim, "1");
});
test("the three clicked again after the select() are the player's selection", (sim) => {
  sim.frames(12);
  const three = hand(sim);
  choose(sim, three);
  sim.press("Q").frames(8);
  choose(sim, three);
  sim.press("P").frames(8);
  seen(sim, "0,32,34");
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe("0:0 32:1 34:2");
});
/** Until the select() of the Ghost has run: in the game, to the end of the very frame, before the screen is drawn. */
function untilChosen(sim: Sim, ghost: number): void {
  const g = gameOf(sim);
  for (let n = 0; n < 20; n++) { sim.frames(1); if (g ? g.m.getUint32(SELECTION, true) === ghost : sim.printed(P1).pop() === "1 of 1") return; }
  throw new Error("no select()");
}
for (const wait of [0, 1, 2]) test(`a click ${wait} frames after the select(), then one of the three removed, and another click`, (sim) => {
  for (const pick of [[1], [2, 1], [0, 1, 2]]) {
    sim.frames(12);
    const three = hand(sim), ghost = addressOf(typed(sim, units.TerranGhost)[0]);
    choose(sim, three);
    sim.press("3").frames(6);
    sim.press("Q");
    untilChosen(sim, ghost);
    sim.frames(wait);
    choose(sim, pick.map((i) => three[i]));
    sim.frames(8);
    seen(sim, pick.map((i) => three[i].type).join());
    sim.press("P").frames(8);
    seen(sim, pick.map((i) => three[i].type).join());
  }
  sim.press("W").frames(10);
  clickAgain(sim);
});
for (const i of [0, 1, 2]) test(`a click in the frame of the select(), and then number ${i + 1} goes, and the next`, (sim) => {
  for (const pick of [[1], [2, 1]]) {
    sim.frames(12);
    const three = hand(sim), ghost = addressOf(typed(sim, units.TerranGhost)[0]);
    if (pick.length > 1 && !three.every((u) => u)) break;
    choose(sim, three);
    sim.press(KEYS[i]).frames(6);
    sim.press("Q");
    untilChosen(sim, ghost);
    choose(sim, pick.map((j) => three[j]));
    sim.frames(8);
    sim.kill(three[i]);
    sim.frames(8);
    seen(sim, pick.filter((j) => j !== i).map((j) => three[j].type).join());
    sim.kill(three[(i + 1) % 3]);
    sim.frames(8);
    seen(sim, pick.filter((j) => j !== i && j !== (i + 1) % 3).map((j) => three[j].type).join());
    break;
  }
  clickAgain(sim);
});
test("twelve selected by hand, and every one of them goes after the select()", (sim) => {
  sim.frames(12);
  sim.press("D").frames(8);
  const twelve = typed(sim, units.ProtossZealot);
  expect(twelve.length).toBe(12);
  choose(sim, twelve);
  sim.press("Q").frames(8);
  seen(sim, "1");
  for (const i of [11, 0, 5, 9, 1, 2, 3, 4, 6, 7, 8, 10]) {
    sim.kill(twelve[i]);
    sim.frames(6);
    seen(sim, "1");
  }
  clickAgain(sim);
});
test("select() twice, in one frame and in two", (sim) => {
  for (const key of ["Y", "U"] as const) {
    sim.frames(12);
    const three = hand(sim);
    choose(sim, three);
    sim.press("3").frames(4);
    sim.press(key).frames(10);
    seen(sim, "3");
    const g = gameOf(sim);
    if (g) expect(marks(g)).toBe("0:0 32:1 34:2");
  }
  sim.press("W").frames(10);
  seen(sim, "3");
  clickAgain(sim);
});
test("select() of two of the three, and then one of those two goes", (sim) => {
  sim.frames(12);
  choose(sim, hand(sim));
  sim.press("3").frames(4);
  sim.press("I").frames(10);
  seen(sim, "34,0");
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe("0:0 32:1 34:2");
  sim.press("W").frames(10);
  seen(sim, "0");
  if (g) expect(marks(g)).toBe("0:0 32:1");
  clickAgain(sim);
});
test("the chosen one goes: nothing is selected, and the three are still right", (sim) => {
  sim.frames(12);
  choose(sim, hand(sim));
  sim.press("3").frames(4);
  sim.press("Q").frames(8);
  sim.press("S").frames(10);
  seen(sim, "");
  sim.press("P").frames(8);
  seen(sim, "");
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe("0:0 32:1 34:2");
  sim.press("W").frames(10);
  seen(sim, "");
  clickAgain(sim);
});
test("select() of the same unit every frame, and one of the three removed meanwhile", (sim) => {
  sim.frames(12);
  const three = hand(sim);
  choose(sim, three);
  sim.press("F").frames(20);
  seen(sim, "1");
  sim.kill(three[2]);
  sim.frames(6);
  seen(sim, "1");
  sim.frames(40);
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe("0:0 32:1");
  clickAgain(sim);
});
test("nothing selected by hand: the chosen one, its end, and a click", (sim) => {
  sim.frames(12);
  sim.press("Q").frames(8);
  seen(sim, "1");
  sim.press("S").frames(8);
  seen(sim, "");
  clickAgain(sim);
});
