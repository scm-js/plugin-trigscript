// The player's own units when a select() goes over them, to play in Remastered (docs/v4-plan.md, "The player's own units keep their
// places"): three Marines dragged by hand, a Ghost chosen by the script, and then one of the three dies. In TrigScript 4.9.0 that ends the
// game. Six rounds; the map says itself who walks. What is asked of a person is in probes/answers/select-places-play.txt.
//
//   NO_BASES=1 MAP_NAME="TrigScript select places" npx tsx scripts/build-fixture.mts probes/select-places-play.tsx fixtures/eud/trigscript-select-places-play.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/select-places-play.tsx fixtures/eud/combat-play-base.scx
//
// The rounds in which one of the three goes are the last four, for one that ends the game ends the recording too. No round removes what the
// one before left, since that alone could end it: those units go to a corner of the map. Built before the mend for the player's own units
// (26cb38b) the same script breaks the lifted 1.16.1 game in round 3, as the third Marine dies, and begun at round 4, 5 or 6 it breaks there.
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, on, sleep, frames, always, trigger, setAllianceStatus, centerLocation, centerView, reserveLocation, createUnit, moveUnit, unitsOf, select, memory, ui, units, P1, P2, P3, test, expect, type Sim, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view"), SPOT = reserveLocation("where a unit is made"), ALL = reserveLocation("where the rounds are"), CORNER = reserveLocation("where a round's units go");
trigger(P1, [always()], [setAllianceStatus(P2, "enemy"), setAllianceStatus(P3, "ally")]);

const MARINE = units.TerranMarine, GHOST = units.TerranGhost;
const ROUNDS = ["one of your twelve chosen", "Ghost clicked and killed", "third Marine killed", "first Marine removed", "middle Marine removed", "third, first, middle go"];
const TWELVE = 0, CLICKED = 1, THIRD = 2, FIRST = 3, MIDDLE = 4, EACH = 5;
const X = 1000, Y = 800, CORNER_X = 1000, CORNER_Y = 2200;
/** Units below this are an older round's. */
const BELOW = 1500;
/** Frames the map waits for a person: 20 seconds. */
const PATIENCE = 480;
/** The panel's units, what the player's orders go to, the slots of the selection, twelve units each; the mouse's buttons. */
const PANEL = 0x597208, ORDERS = 0x6284e8, SLOTS = 0x6284b8, BUTTONS = 0x6cddc0;
/** In a unit: where it is, its type. */
const UNIT_X = 0x28, UNIT_TYPE = 0x64;
/** What a person has to do now. */
const WAIT = 0, DRAG_3 = 1, DRAG_12 = 2, LOOK = 3, ORDER = 4, CLICK = 5, CLICK_GHOST = 6;

program(async () => {
  await sleep(frames(8));
  let round = -1, doing = WAIT, isOver = false, hasBegun = false;
  /** The rounds a key asks to go: 9 none, 0 this one again, -1 the one before. */
  let go = 9;
  /** What the panel has to show: 0 not said, 1 a Ghost, 2 one Marine, 3 nothing. */
  let must = 0;
  /** What a round came to: 0 not yet; the chosen unit 1 walks, 2 does not, 3 walks and others too, 4 nothing was dragged, 5 the panel went empty, 6 it did not; the Marine clicked after it 1 walks, 2 does not, 3 not those in the panel. */
  const chosen = ROUNDS.map(() => 0), clicked = ROUNDS.map(() => 0);

  on.key("N", () => { hasBegun = true; }, { from: P1 });
  on.key("B", () => { if (round >= 0) go = -1; }, { from: P1 });
  on.key("R", () => { if (round >= 0) go = 0; }, { from: P1 });

  let panel = 0, type = 0, orders = 0, slots = 0, mouse = 0, gone = 0, changes = 0;
  ui.lines(P1, () => (
    <>
      <line color="yellow">{round < 0 ? "TrigScript select places. Start the recording, press N." : isOver ? "Done. Thank you, that is all." : doing == DRAG_3 ? "DRAG a box round the three Marines" : doing == DRAG_12 ? "DRAG a box round the twelve Marines" : doing == LOOK ? "Hands off, LOOK at the panel at the bottom" : doing == ORDER ? "RIGHT-CLICK the ground far left" : doing == CLICK ? "CLICK a Marine that stands here, RIGHT-CLICK the ground far left" : doing == CLICK_GHOST ? "CLICK the Ghost, on the right" : "Wait..."}</line>
      <line>{must == 0 ? "" : `The panel has to show: ${must == 1 ? "the Ghost" : must == 2 ? "one Marine" : "nothing"}`}</line>
      {ROUNDS.map((name, i) => round >= i && <line>{i + 1}. {name}: {chosen[i] == 0 ? "" : chosen[i] == 1 ? "\x07it walks" : chosen[i] == 2 ? "\x06it does not walk" : chosen[i] == 3 ? "\x06others walk too" : chosen[i] == 4 ? "\x06no drag" : chosen[i] == 5 ? "\x07panel empty" : "\x06panel not empty"}{clicked[i] == 0 ? "" : clicked[i] == 1 ? "\x02, \x07clicked walks" : clicked[i] == 2 ? "\x02, \x06clicked does not" : "\x02, \x06not those in the panel"}</line>)}
      <line color="grey">panel {panel} type {type} orders {orders} slots {slots} mouse {mouse} gone {gone} changes {changes}</line>
    </>
  ));

  /** The last line brought up to date. */
  function look() {
    let now = 0;
    for (let i = 0; i < 12; i++) if (memory.u32[PANEL + 4 * i] != 0) now++;
    if (now != panel) { panel = now; changes++; }
    const lead = memory.u32[PANEL];
    now = 0;
    if (lead != 0) now = memory.u16[lead + UNIT_TYPE];
    if (now != type) { type = now; changes++; }
    now = 0;
    for (let i = 0; i < 12; i++) if (memory.u32[ORDERS + 4 * i] != 0) now++;
    if (now != orders) { orders = now; changes++; }
    now = 0;
    for (let i = 0; i < 12; i++) if (memory.u32[SLOTS + 4 * i] != 0) now++;
    if (now != slots) { slots = now; changes++; }
    now = memory.u8[BUTTONS]; if (now != mouse) { mouse = now; changes++; }
  }
  /** So many frames, unless B or R is pressed: the round is left then. */
  async function wait(n: number) {
    for (let i = 0; i < n; i++) { await sleep(frames(1)); look(); if (go != 9) throw new Error("another round"); }
  }
  const make = (type: UnitType, x: number, y: number) => { centerLocation(SPOT, x, y, 32, 32); return createUnit(P1, type, 1, SPOT); };
  /** How many of this round's Marines have walked. */
  function walkers(): number {
    let n = 0;
    for (const u of unitsOf(P1, { type: MARINE })) if (u.y < BELOW) if (X - u.x > 200) n++;
    return n;
  }
  /** The Marine in a place of the panel, by where it stands. (Only of a place that has one: Remastered ends the game on a read at 0x28.) */
  const standsAt = (place: number): number => memory.u16[memory.u32[PANEL + 4 * place] + UNIT_X];
  function goes(x: number, isKilled: boolean) {
    for (const u of unitsOf(P1, { type: MARINE })) if (u.y < BELOW) if (u.x == x) { if (isKilled) u.kill(); else u.remove(); }
    gone++;
  }

  async function playRound() {
    doing = WAIT; must = 0; chosen[round] = 0; clicked[round] = 0;
    for (const u of unitsOf(P1)) if (u.y < BELOW) u.stop();
    moveUnit(P1, units.AnyUnit, "All", ALL, CORNER);
    centerView(VIEW);
    await wait(24);
    gone = 0; changes = 0;
    const many = round == TWELVE ? 12 : 3;
    if (round == TWELVE) for (let i = 0; i < 12; i++) make(MARINE, X + 40 * (i % 4) - 60, Y + 40 * ((i - i % 4) / 4) - 40);
    else {
      for (let i = 0; i < 3; i++) make(MARINE, X + 48 * i - 48, Y);
      make(GHOST, X + 240, Y);
    }
    await wait(24);

    // The player's own selection: all of them, and nothing else, for half a second with the button up.
    doing = round == TWELVE ? DRAG_12 : DRAG_3;
    let isDragged = false;
    for (let i = 0, held = 0; i < PATIENCE && !isDragged; i++) {
      await wait(1);
      if (panel == many && type == MARINE && mouse == 0) held++; else held = 0;
      if (held > 12) isDragged = true;
    }
    if (!isDragged) { chosen[round] = 4; doing = WAIT; await wait(48); return; }
    const first = standsAt(0), middle = standsAt(1), third = standsAt(2);

    // The script's: one of the twelve, or the Ghost.
    doing = LOOK;
    if (round == TWELVE) {
      const last = memory.u32[PANEL + 4 * 11], x = memory.u16[last + UNIT_X], y = memory.u16[last + UNIT_X + 2];
      for (const u of unitsOf(P1, { type: MARINE })) if (u.y < BELOW) if (u.x == x) if (u.y == y) select(P1, u);
    } else for (const u of unitsOf(P1, { type: GHOST })) if (u.y < BELOW) select(P1, u);
    must = round == TWELVE ? 2 : 1;
    await wait(48);

    if (round == CLICKED) {
      doing = CLICK_GHOST;
      let isDown = false, isClicked = false;
      for (let i = 0; i < PATIENCE && !isClicked; i++) {
        await wait(1);
        if (mouse == 2) isDown = true;
        const first = memory.u32[SLOTS];
        if (isDown) if (mouse == 0) if (first != 0) if (memory.u16[first + UNIT_TYPE] == GHOST) isClicked = true;
      }
      doing = LOOK;
      await wait(24);
      for (const u of unitsOf(P1, { type: GHOST })) if (u.y < BELOW) u.kill();
      must = 3;
      await wait(48);
      chosen[round] = !isClicked ? 2 : panel == 0 ? 5 : 6;
    } else {
      // One of the player's own goes, or all three, one after the other.
      if (round == THIRD || round == EACH) { goes(third, true); await wait(48); }
      if (round == FIRST || round == EACH) { goes(first, false); await wait(48); }
      if (round == MIDDLE) { goes(middle, false); await wait(48); }
      if (round == EACH) { goes(middle, true); await wait(48); }

      doing = ORDER;
      let hasWalked = false;
      for (let i = 0; i < PATIENCE && !hasWalked; i++) {
        await wait(1);
        if (round == TWELVE) hasWalked = walkers() > 0;
        else for (const u of unitsOf(P1, { type: GHOST })) if (X + 90 - u.x > 0) if (u.y < BELOW) hasWalked = true;
      }
      // (Time for the others to come as far, if they walk too.)
      doing = WAIT;
      await wait(hasWalked ? 48 : 1);
      const also = walkers();
      chosen[round] = !hasWalked ? 2 : also > (round == TWELVE ? 1 : 0) ? 3 : 1;
    }

    if (round != EACH) {
      must = 0;
      doing = CLICK;
      const before = walkers();
      let more = 0;
      for (let i = 0; i < PATIENCE && more == 0; i++) { await wait(1); more = walkers() - before; }
      doing = WAIT;
      await wait(more > 0 ? 48 : 1);
      more = walkers() - before;
      clicked[round] = more == 0 ? 2 : more == panel ? 1 : 3;
    }
    must = 0;
    await wait(48);
  }

  centerLocation(VIEW, X - 60, Y + 40, 32, 32);
  centerLocation(ALL, 1536, BELOW / 2, 3072, BELOW);
  centerLocation(CORNER, CORNER_X, CORNER_Y, 320, 320);
  while (!hasBegun) { await sleep(frames(1)); look(); }
  round = 0;
  while (round < ROUNDS.length) {
    try {
      await playRound();
      round++;
    } catch {
      if (round > 0) round += go;
      go = 9;
    }
  }
  round = ROUNDS.length - 1;
  doing = WAIT;
  isOver = true;
  while (true) { await sleep(frames(1)); look(); }
}, { name: "places" });

interface Game { m: DataView; wrote?(address: number, bytes: number): void; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
/** The player selects these units: the game's own code for a click or a drag, which sends the Select too. */
function choose(g: Game, slots: number[]) {
  const list = 0x597290, was = slots.map((_, i) => g.m.getUint32(list + 4 * i, true));
  slots.forEach((s, i) => g.m.setUint32(list + 4 * i, 0x59cca8 + 336 * s, true));
  g.call(0x49aef0, {}, [slots.length, list, 0, 1]);
  was.forEach((v, i) => g.m.setUint32(list + 4 * i, v, true));
}
/** A right click on the ground, in the queue of what this computer sends, as the game puts it there. */
function rightClick(g: Game, x: number, y: number) {
  const used = g.m.getUint32(0x654aa0, true);
  [0x14, x & 255, x >> 8, y & 255, y >> 8, 0, 0, 228, 0, 0].forEach((v, i) => g.m.setUint8(0x654880 + used + i, v));
  g.m.setUint32(0x654aa0, used + 10, true);
}
interface State { round: number; doing: number; must: number; isOver: boolean; chosen: number[]; clicked: number[] }
const at = (sim: Sim) => sim.program("places") as unknown as State;
/** What the panel shows: how many units and the type of the first. */
function shown(g: Game): string {
  const all = Array.from({ length: 12 }, (_, i) => g.m.getUint32(PANEL + 4 * i, true)).filter((p) => p);
  return all.length ? `${all.length} of ${g.m.getUint16(all[0] + UNIT_TYPE, true)}` : "nothing";
}
/** The map played through as the sheet says: what each round came to. `button`: the mouse's button goes down and up, as it does in a person's hand; `turn`: the order a drag has the units in; `keys`: R and B once each, in the middle of a round. */
function play(sim: Sim, g: Game, button: boolean, turn = 0, keys = false): string {
  const hold = (bit: number) => { if (!button) return; g.m.setUint32(BUTTONS, bit, true); g.wrote?.(BUTTONS, 4); };
  sim.frames(20).press("N").frames(4);
  let was = "", looked = 0, mustWas = 0, hasR = !keys, hasB = !keys;
  const wrong: string[] = [];
  for (let i = 0; i < 12000 && !at(sim).isOver; i++) {
    sim.frames(1);
    const { round, doing, must } = at(sim), now = `${round} ${doing}`;
    // (What the white line says has to be what the panel has, but for the few frames after something changed.)
    if (must !== mustWas) { mustWas = must; looked = 0; }
    if (must) { looked++; const has = shown(g), is = must === 1 ? "1 of 1" : must === 2 ? "1 of 0" : "nothing"; if (looked > 6 && has !== is) { looked = 0; const s = `round ${round + 1}: ${has} for ${is}`; if (!wrong.includes(s)) wrong.push(s); } } else looked = 0;
    if (now === was) continue;
    was = now;
    if (!hasR && round === CLICKED && doing === CLICK) { hasR = true; was = ""; sim.frames(4).press("R").frames(10); continue; }
    if (!hasB && round === MIDDLE && doing === CLICK) { hasB = true; was = ""; sim.frames(4).press("B").frames(10); expect(at(sim).round).toBe(FIRST); continue; }
    if (doing === WAIT || doing === LOOK) continue;
    sim.frames(10);
    const here = (sim.units({ owner: P1, type: doing === CLICK_GHOST ? GHOST : MARINE }) as unknown as { slot: number; x: number; y: number }[]).filter((u) => u.y < BELOW && X - u.x < 100).map((u) => u.slot);
    if (doing !== ORDER) {
      hold(2); sim.frames(3); hold(0);
      choose(g, doing === CLICK ? here.slice(-1) : [...here.slice(turn), ...here.slice(0, turn)]);
      if (doing === CLICK_GHOST && !button) { g.m.setUint32(BUTTONS, 2, true); sim.frames(1); g.m.setUint32(BUTTONS, 0, true); }
    }
    if (doing === ORDER || doing === CLICK) { sim.frames(8); hold(8); rightClick(g, 700, 840); sim.frames(3); hold(0); }
  }
  return `${at(sim).chosen.join(" ")}, ${at(sim).clicked.join(" ")}${wrong.length ? `; ${wrong.join("; ")}` : ""}`;
}
const RIGHT = "1 5 1 1 1 1, 1 1 1 1 1 0";
for (const turn of [0, 1, 2]) test(`a person's clicks, the drag's units from number ${turn + 1} on: every round is right`, (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  expect(play(sim, g, true, turn)).toBe(RIGHT);
  const lines = sim.printed(P1);
  for (const said of ["1. one of your twelve chosen: it walks, clicked walks", "2. Ghost clicked and killed: panel empty, clicked walks", "6. third, first, middle go: it walks"]) expect(lines.some((l) => l.trim() === said) ? said : "").toBe(said);
  // (Longer than this and Remastered goes on in a second line.)
  expect(lines.filter((l) => l.length > 76)).toEqual([]);
});
test("the same with no mouse button pressed", (sim) => {
  const g = gameOf(sim);
  if (g) expect(play(sim, g, false)).toBe(RIGHT);
});
test("the same, with R and B in the middle of a round", (sim) => {
  const g = gameOf(sim);
  if (g) expect(play(sim, g, true, 0, true)).toBe(RIGHT);
});
test("nobody clicks: every round says so; R has a round again, B the one before", (sim) => {
  sim.frames(20).press("N");
  for (let i = 0; i < 900 && at(sim).round < 2; i++) sim.frames(4);
  sim.press("R").frames(20);
  expect(at(sim).round).toBe(2);
  sim.press("B").frames(20);
  expect(at(sim).round).toBe(1);
  for (let i = 0; i < 900 && !at(sim).isOver; i++) sim.frames(8);
  expect(at(sim).isOver).toBe(true);
  expect(at(sim).chosen.join("")).toBe("444444");
});
