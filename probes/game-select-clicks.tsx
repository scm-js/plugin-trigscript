// The player's own clicks around a select() while he has units selected by hand: on the very units it chose, in the frame after it, as one
// of his own goes; and what else the game does to his selection by itself. The first part is probes/game-select-hand.tsx.
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-select-clicks.tsx fixtures/eud/combat-play-base.scx
// In the lifted 1.16.1 game and the simulator. Clicks, marks and fights are the game's own; the simulator has what the script reads.
import { program, shared, sleep, frames, select, local, on, print, units, reserveLocation, centerLocation, createUnit, P1, P2, test, expect, type Sim, type Unit, type UnitType } from "trigscript";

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

let step = shared(0);
on.key("Q", () => { step = 1; }, { from: P1 });
on.key("J", () => { step = 2; }, { from: P1 });
on.key("L", () => { step = 3; }, { from: P1 });
on.key("Z", () => { step = 4; }, { from: P1 });
on.key("X", () => { step = 5; }, { from: P1 });
on.key("V", () => { step = 6; }, { from: P1 });
on.key("W", () => { step = 7; }, { from: P1 });
on.key("S", () => { step = 8; }, { from: P1 });
on.key("H", () => { step = 9; }, { from: P1 });
on.key("K", () => { step = 10; }, { from: P1 });
on.key("D", () => { step = 11; }, { from: P1 });
on.key("N", () => { step = 12; }, { from: P1 });
on.key("G", () => { step = 13; }, { from: P1 });
// Nothing but a message to every computer, after which the player's own selection is put back.
on.key("P", () => { step = 99; }, { from: P1 });

// Three the player selects by hand (a Marine, a Firebat, a Medic), and two for select() (a Ghost, a Goliath).
program(async () => {
  await sleep(frames(2));
  const a = make(units.TerranMarine, 400), b = make(units.TerranFirebat, 800), c = make(units.TerranMedic, 1200);
  const d = make(units.TerranGhost, 800, 1000), e = make(units.TerranGoliath, 900, 1000);
  while (true) {
    const now = step;
    step = 0;
    if (a) if (b) if (d) if (e) {
      if (now == 1) select(P1, d);
      else if (now == 2) select(P1, e);
      else if (now == 3) select(P1, [d, e]);
      else if (now == 4) select(P1, a);
      else if (now == 5) select(P1, [a, b]);
      else if (now == 6) { for (let i = 0; i < 60; i++) { select(P1, d); await sleep(frames(1)); select(P1, e); await sleep(frames(1)); } }
      else if (now == 7) { if (c) c.remove(); }
      else if (now == 8) d.remove();
      else if (now == 13) { a.remove(); b.remove(); if (c) c.remove(); }
      else if (now == 9) d.kill();
      else if (now == 10) {
        centerLocation(SPOT, d.x, d.y + 40, 64, 64);
        createUnit(P2, units.ZergHydralisk, 4, SPOT);
      } else if (now == 11) { for (let i = 0; i < 12; i++) make(units.ProtossZealot, 400 + 64 * i, 1200); }
      else if (now == 12) { for (let i = 0; i < 3; i++) make(units.TerranSiegeTankTankMode, 400 + 300 * i, 1300); }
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
  // (Their order there is the game's: it sends what a click adds to the last one and what it takes away.)
  expect(typesAt(g, ORDERS).split(",").sort().join()).toBe(types.split(",").sort().join());
}
/** The player's next click, on those of the three that are left: all of it is his again, and a unit that goes then goes alone. */
function clickAgain(sim: Sim): void {
  const left = [typed(sim, units.TerranMarine)[0], typed(sim, units.TerranFirebat)[0], typed(sim, units.TerranMedic)[0]].filter((u) => u);
  choose(sim, left);
  sim.press("P").frames(12);
  seen(sim, left.map((u) => u.type).join());
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe(left.map((u, i) => `${u.type}:${i}`).join(" "));
}

/** Until the select() of the Ghost has run: in the game, to the end of the very frame, before the screen is drawn. */
function untilChosen(sim: Sim, ghost: number): void {
  const g = gameOf(sim);
  for (let n = 0; n < 20; n++) { sim.frames(1); if (g ? g.m.getUint32(SELECTION, true) === ghost : sim.printed(P1).pop() === "1 of 1") return; }
  throw new Error("no select()");
}
// The player clicks what select() chose: nothing changes that he sees, and all of it is his own selection from then on.
for (const many of [1, 3, 12]) for (const [says, key] of [["is removed", "S"], ["is killed by a trigger", "H"], ["dies in a fight", "K"]] as const) for (const again of [false, true]) {
  test(`${many} selected by hand, the chosen unit clicked${again ? ", a select() of another," : ""} and then it ${says}`, (sim) => {
    if (key === "K" && !gameOf(sim)) return;
    sim.frames(12);
    if (many === 12) sim.press("D").frames(8);
    choose(sim, many === 12 ? typed(sim, units.ProtossZealot) : hand(sim).slice(0, many));
    sim.press("Q").frames(10);
    choose(sim, typed(sim, units.TerranGhost));
    sim.frames(10);
    seen(sim, "1");
    if (again) { sim.press("J").frames(10); seen(sim, "3"); }
    sim.press(key);
    for (let n = 0; n < 600 && typed(sim, units.TerranGhost).length; n++) sim.frames(1);
    sim.frames(12);
    expect(typed(sim, units.TerranGhost).length).toBe(0);
    seen(sim, again ? "3" : "");
    const g = gameOf(sim);
    // (The other may have a mark by then, at its own place.)
    if (g) expect(marks(g)).not.toContain("!");
    clickAgain(sim);
  });
}
for (const many of [1, 3]) for (const i of [0, 1]) for (const again of [false, true]) {
  test(`${many} selected by hand, the two chosen ones dragged${again ? ", a select() of another," : ""} and then number ${i + 1} of them goes`, (sim) => {
    sim.frames(12);
    choose(sim, hand(sim).slice(0, many));
    sim.press("L").frames(10);
    seen(sim, "1,3");
    const two = [typed(sim, units.TerranGhost)[0], typed(sim, units.TerranGoliath)[0]];
    choose(sim, two);
    sim.frames(10);
    if (again) { sim.press("Z").frames(10); seen(sim, "0"); }
    sim.kill(two[i]);
    sim.frames(10);
    seen(sim, again ? "0" : i ? "1" : "3");
    clickAgain(sim);
  });
}
// (The one of the player's own is the first of the two: the drag is then the slots' own unit and one more.)
for (const again of [false, true]) test(`one selected by hand, and dragged with the other chosen one${again ? ", a select() of another" : ""}, and that one goes`, (sim) => {
  sim.frames(12);
  const three = hand(sim);
  choose(sim, [three[0]]);
  sim.press("X").frames(10);
  seen(sim, "0,32");
  choose(sim, [three[0], three[1]]);
  sim.frames(10);
  if (again) { sim.press("Q").frames(10); seen(sim, "1"); }
  sim.kill(three[1]);
  sim.frames(10);
  seen(sim, again ? "1" : "0");
  clickAgain(sim);
});
// A click that is under way as select() runs: the panel waits for the button to go up, and the click finds the player's own units in the slots.
// (With one of his own, a click on that one is what he had: nothing says he clicked, and the select() goes on.)
for (const many of [1, 3]) for (const what of many === 1 ? ["the chosen unit", "Shift and another"] : ["the chosen unit", "one of his own", "Shift and another"]) test(`${many} selected by hand, the button down as select() runs, and ${what} clicked`, (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  const BUTTONS = 0x6cddc0;
  sim.frames(12);
  const mine = hand(sim).slice(0, many), ghost = typed(sim, units.TerranGhost)[0], types = mine.map((u) => `${u.type}`).join();
  choose(sim, mine);
  sim.press("Q");
  for (let n = 0; n < 12; n++) { g.m.setUint32(BUTTONS, 2, true); sim.frames(1); expect(list(g, SELECTION).length).toBe(many); }
  expect(typesAt(g, SELECTION)).toBe(types);
  expect(typesAt(g, SHOWN)).toBe(types);
  expect(typesAt(g, ORDERS)).toBe("1");
  expect(sim.printed(P1).pop()).toBe("1 of 1");
  g.m.setUint32(BUTTONS, 0, true);
  const clicked = what === "the chosen unit" ? [ghost] : what === "one of his own" ? [mine[many - 1]] : [...mine, typed(sim, units.TerranGoliath)[0]];
  choose(sim, clicked);
  sim.frames(10);
  seen(sim, clicked.map((u) => u.type).join());
  expect(marks(g)).toBe(clicked.map((u, i) => `${u.type}:${i}`).join(" "));
  // (And where he lets go of it without one, the panel has the chosen unit then.)
  sim.press("J");
  for (let n = 0; n < 12; n++) { g.m.setUint32(BUTTONS, 2, true); sim.frames(1); }
  g.m.setUint32(BUTTONS, 0, true);
  sim.frames(4);
  seen(sim, "3");
  clickAgain(sim);
});
// select() of some of the player's own, and the others go: the panel's copy is the same before and after.
for (const key of ["Z", "X"] as const) for (const ends of ["removed", "killed"]) test(`select() of ${key === "Z" ? "one" : "two"} of the player's own, the last of his is ${ends}, and select() of another`, (sim) => {
  sim.frames(12);
  const three = hand(sim), mine = key === "Z" ? [three[0], three[2]] : three, chosen = key === "Z" ? "0" : "0,32";
  choose(sim, mine);
  sim.press(key).frames(10);
  seen(sim, chosen);
  if (ends === "removed") sim.press("W").frames(10); else { sim.kill(three[2]); sim.frames(12); }
  seen(sim, chosen);
  const g = gameOf(sim);
  if (g) expect(marks(g)).toBe(key === "Z" ? "0:0" : "0:0 32:1");
  sim.press("Q").frames(10);
  seen(sim, "1");
  choose(sim, [three[0]]);
  sim.frames(10);
  seen(sim, "0");
  clickAgain(sim);
});
// A click close to the end of one of the player's own. (On all that are left, in the one frame between, nothing tells the two apart.)
for (const pick of [[1], [2], [2, 1]]) for (const wait of [0, 1, 2, 3]) test(`number 1 of three is killed, and ${wait} frames later ${pick.map((i) => i + 1).join(" and ")} clicked`, (sim) => {
  sim.frames(12);
  const three = hand(sim);
  choose(sim, three);
  sim.press("Q").frames(10);
  sim.kill(three[0]);
  sim.frames(wait);
  choose(sim, pick.map((i) => three[i]));
  sim.frames(12);
  seen(sim, pick.map((i) => three[i].type).join());
  clickAgain(sim);
});
test("select() of two of the three, the third goes, and a click on one of the two", (sim) => {
  sim.frames(12);
  const three = hand(sim);
  choose(sim, three);
  sim.press("X").frames(10);
  sim.press("W").frames(12);
  choose(sim, [three[1]]);
  sim.frames(12);
  seen(sim, "32");
  clickAgain(sim);
});
// More than twelve units with a mark: twelve of the player's own and, in the one frame after the select(), a click on others.
for (const wait of [0, 1]) for (const then of ["click", "select", "both"]) for (const drawn of [true, false]) test(`twelve by hand, a click on three others ${wait} frames after the select()${drawn ? "" : " (not drawn)"}, a ${then}, and every one of the twelve goes`, (sim) => {
  sim.frames(12);
  sim.press("D").frames(8);
  const twelve = typed(sim, units.ProtossZealot), three = hand(sim);
  choose(sim, twelve);
  sim.press("Q");
  untilChosen(sim, addressOf(typed(sim, units.TerranGhost)[0]));
  sim.frames(wait);
  choose(sim, three, drawn);
  sim.frames(10);
  seen(sim, "0,32,34");
  let now = "0,32,34";
  if (then !== "select") { choose(sim, [three[1], three[0]]); sim.frames(10); now = "32,0"; seen(sim, now); }
  if (then !== "click") { sim.press("J").frames(10); now = "3"; seen(sim, now); }
  for (const i of [11, 0, 8, 9, 1, 7, 3, 4, 10, 2, 5, 6]) { sim.kill(twelve[i]); sim.frames(6); seen(sim, now); }
  clickAgain(sim);
});
test("the game itself lets go of a unit of the player's that is locked down: the chosen ones stay", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  for (const [timer, full] of [[0x117, 0x83], [0x119, 0x83], [0x124, 0x16]]) {
    sim.frames(12);
    const three = hand(sim);
    choose(sim, three);
    sim.press("L").frames(10);
    seen(sim, "1,3");
    g.u8[addressOf(three[0]) + timer] = full;
    g.call(0x492cc0, { eax: addressOf(three[0]) }, []);
    sim.frames(10);
    seen(sim, "1,3");
    expect(marks(g)).toBe("32:0 34:1");
    // (A click on the others is a click all the same.)
    choose(sim, [three[1], three[2]]);
    sim.frames(10);
    seen(sim, "32,34");
    g.u8[addressOf(three[0]) + timer] = 0;
  }
});
// (test-game.mts fails where a unit gets its mark at the place of an empty slot, as it does when it changes its type: Remastered breaks there.)
test("three tanks siege and unsiege while select() runs every frame", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(12);
  sim.press("N").frames(6);
  const tanks = typed(sim, units.TerranSiegeTankTankMode).map(addressOf);
  choose(sim, typed(sim, units.TerranSiegeTankTankMode));
  for (const [order, type] of [[0x62, 30], [0x63, 5]]) {
    sim.press("V").frames(3);
    for (const u of tanks) { g.u8[u + 0x4d] = order; g.u8[u + 0x4e] = 0; }
    sim.frames(130);
    for (const u of tanks) expect(g.m.getUint16(u + 0x64, true)).toBe(type);
    seen(sim, "3");
  }
  expect(marks(g)).toBe("5:0 5:1 5:2");
});

/** What the game puts in the queue for an input of the player's, as its first byte: 14 a right click's order, 15 a button's with its target. */
function sent(g: Game, input: () => void): string {
  const used = g.m.getUint32(0x654aa0, true);
  input();
  return g.m.getUint32(0x654aa0, true) === used ? "nothing" : g.u8[0x654880 + used].toString(16);
}
/** The game's own code for a right click on the ground. */
function rightClick(g: Game): void {
  const event = 0x597290, was = [0, 4, 8, 12, 16].map((o) => g.m.getUint32(event + o, true));
  g.m.setInt16(event + 0x0e, 100, true); g.m.setInt16(event + 0x10, 100, true);
  g.call(0x4564e0, { ecx: event }, []);
  was.forEach((v, i) => g.m.setUint32(event + 4 * i, v, true));
}
/** The game's own code for a click on the ground after the Move button. */
function moveButton(g: Game): void {
  for (const at of [0x641691, 0x641692, 0x641693]) g.u8[at] = 6;
  g.u8[0x641694] = 1;
  g.call(0x46f5b0, {}, [700, 840, 0, 0xe4]);
}
// (A limit of the game's, not of what select() should do: a right click goes by the units the player's own clicks last sent.)
for (const [says, many, dies, order] of [["nothing by hand", 0, false, "nothing"], ["three by hand", 3, false, "14"], ["three by hand that are removed then", 3, true, "nothing"]] as const) test(`a right click after a select(), with ${says}`, (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20);
  const mine = hand(sim);
  if (many) choose(sim, mine);
  sim.press("Q").frames(20);
  if (dies) sim.press("G").frames(20);
  expect(typesAt(g, SHOWN)).toBe("1");
  expect(sent(g, () => rightClick(g))).toBe(order);
  expect(sent(g, () => moveButton(g))).toBe("15");
});
