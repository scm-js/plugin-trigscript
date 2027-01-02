// What a player selects by hand after a select(), to play in Remastered (docs/v4-plan.md, "What the player selects after a select()"):
// in the play of 2027-01-02 a Marine clicked after the chosen Barracks was gone took no right click. Five rounds of a click or a drag and a
// right click, each after a select() of another kind; the map says itself who walks. What is asked of a person is in
// probes/answers/select-click-play.txt.
//
//   NO_BASES=1 MAP_NAME="TrigScript select clicks" npx tsx scripts/build-fixture.mts probes/select-click-play.tsx fixtures/eud/trigscript-select-click-play.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/select-click-play.tsx fixtures/eud/combat-play-base.scx
//
// That the map tells: built without `reselected` in compiler/backend/units.ts (`...unselected()` alone in `passes`) the same tests have every
// round wrong, and rounds 2, 3 and 4 where the clicks press no mouse button. With SHADOW=0, the slots as 1.16.1 has them, all are right.
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, on, sleep, frames, always, trigger, setAllianceStatus, setResources, centerLocation, centerView, reserveLocation, createUnit, unitsOf, select, memory, ui, units, P1, P2, P3, test, expect, type Sim, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view"), SPOT = reserveLocation("where a unit is made");
trigger(P1, [always()], [setAllianceStatus(P2, "enemy"), setAllianceStatus(P3, "ally")]);

const MARINE = units.TerranMarine, GHOST = units.TerranGhost, BARRACKS = units.TerranBarracks;
const ROUNDS = ["Barracks chosen, then gone", "the same, and K", "a Ghost chosen and there, six, K", "three Ghosts chosen, then gone, six, K", "nothing chosen"];
const X = 1000, Y = 800;
/** Frames a round waits: 20 seconds. */
const PATIENCE = 480;
/** What the player's orders go to and what the slots of the selection read, twelve units each; the key table; whether a line is being typed; the mouse's buttons. */
const ORDERS = 0x6284e8, SLOTS = 0x6284b8, KEY_TABLE = 0x596a18, TYPING = 0x68c144, BUTTONS = 0x6cddc0;

program(async () => {
  await sleep(frames(8));
  let round = -1, isReady = false, isOver = false, isForM = false, isDrag = false;
  /** The rounds a key asks to go: 9 none, 0 this one again, -1 the one before. */
  let go = 9, hasBegun = false, hasM = false;
  /** Who walked, of how many, and how often K was pressed before that; `isSaid`: the round is over. */
  const walked = ROUNDS.map(() => 0), many = ROUNDS.map(() => 0), pressed = ROUNDS.map(() => 0), isSaid = ROUNDS.map(() => false);

  on.key("N", () => { hasBegun = true; }, { from: P1 });
  on.key("M", () => { hasM = true; }, { from: P1 });
  on.key("B", () => { if (round >= 0) go = -1; }, { from: P1 });
  on.key("R", () => { if (round >= 0) go = 0; }, { from: P1 });
  on.key("K", () => { if (isReady) if (walked[round] == 0) pressed[round]++; }, { from: P1 });

  let orders = 0, slots = 0, m = 0, b = 0, r = 0, k = 0, n = 0, typing = 0, mouse = 0, changes = 0;
  ui.lines(P1, () => (
    <>
      <line color="yellow">{round < 0 ? "TrigScript select clicks. Start the recording, press N." : isOver ? "Done. Thank you, that is all." : isForM ? "Press M" : !isReady ? "Wait..." : isDrag ? "DRAG a box round the six Marines, press K, RIGHT-CLICK far left" : round == 1 ? "CLICK a Marine, press K, RIGHT-CLICK the ground far left" : "CLICK a Marine, RIGHT-CLICK the ground far left"}</line>
      {ROUNDS.map((name, i) => round >= i && <line>{i + 1}. {name}: {!isSaid[i] ? "" : many[i] == 6 ? `${walked[i] == 6 ? "\x07" : "\x06"}${walked[i]} of 6 walk` : walked[i] > 0 ? "\x07walks" : "\x06does not walk"}{isSaid[i] && i > 0 && i < 4 && pressed[i] == 0 ? "\x02 (no K)" : ""}</line>)}
      <line color="grey">orders {orders} slots {slots} keys M{m} B{b} R{r} K{k} N{n} typing {typing} mouse {mouse} changes {changes}</line>
    </>
  ));

  /** The last line brought up to date. */
  function look() {
    let now = 0;
    for (let i = 0; i < 12; i++) if (memory.u32[ORDERS + 4 * i] != 0) now++;
    if (now != orders) { orders = now; changes++; }
    now = 0;
    for (let i = 0; i < 12; i++) if (memory.u32[SLOTS + 4 * i] != 0) now++;
    if (now != slots) { slots = now; changes++; }
    now = memory.u8[KEY_TABLE + 77]; if (now != m) { m = now; changes++; }
    now = memory.u8[KEY_TABLE + 66]; if (now != b) { b = now; changes++; }
    now = memory.u8[KEY_TABLE + 82]; if (now != r) { r = now; changes++; }
    now = memory.u8[KEY_TABLE + 75]; if (now != k) { k = now; changes++; }
    now = memory.u8[KEY_TABLE + 78]; if (now != n) { n = now; changes++; }
    now = memory.u8[TYPING]; if (now != typing) { typing = now; changes++; }
    now = memory.u8[BUTTONS]; if (now != mouse) { mouse = now; changes++; }
  }
  /** So many frames, unless B or R is pressed: the round is left then. */
  async function wait(n: number) {
    for (let i = 0; i < n; i++) { await sleep(frames(1)); look(); if (go != 9) throw new Error("another round"); }
  }
  const make = (type: UnitType, x: number, y: number) => { centerLocation(SPOT, x, y, 32, 32); return createUnit(P1, type, 1, SPOT); };
  function clear() { for (const u of unitsOf(P1)) u.remove(); }

  async function playRound() {
    isReady = false; isForM = false; isDrag = false; hasM = false;
    walked[round] = 0; many[round] = 0; pressed[round] = 0; isSaid[round] = false;
    centerView(VIEW);
    clear();
    await wait(24);
    changes = 0;
    if (round < 2) {
      centerLocation(SPOT, X, Y, 128, 96);
      createUnit(P1, BARRACKS, 1, SPOT);
      // (Room for the Marine that M trains.)
      centerLocation(SPOT, X + 300, Y - 120, 128, 96);
      createUnit(P1, units.TerranSupplyDepot, 1, SPOT);
      await wait(12);
      for (const u of unitsOf(P1, { type: BARRACKS })) select(P1, u);
      isForM = true;
      for (let i = 0; i < PATIENCE && !hasM; i++) await wait(1);
      isForM = false;
      await wait(24);
      for (const u of unitsOf(P1, { type: BARRACKS })) u.remove();
    } else if (round == 2) {
      make(GHOST, X + 240, Y);
      await wait(12);
      for (const u of unitsOf(P1, { type: GHOST })) select(P1, u);
    } else if (round == 3) {
      const one = make(GHOST, X - 48, Y), two = make(GHOST, X, Y), three = make(GHOST, X + 48, Y);
      await wait(12);
      if (one) if (two) if (three) select(P1, [one, two, three]);
      await wait(36);
      for (const u of unitsOf(P1, { type: GHOST })) u.remove();
    }
    await wait(24);
    const of = round == 2 || round == 3 ? 6 : round == 4 ? 1 : 2;
    for (let i = 0; i < of; i++) make(MARINE, X + (of == 6 ? 48 * (i % 3) - 48 : of == 2 ? 96 * i - 48 : 0), of == 6 && i > 2 ? Y + 48 : Y);
    many[round] = of;
    await wait(24);
    isDrag = of == 6;
    isReady = true;
    // (Once one walks the others have three seconds.)
    let left = PATIENCE;
    for (; left > 0 && walked[round] < (of == 6 ? 6 : 1); left--) {
      await wait(1);
      let far = 0;
      for (const u of unitsOf(P1, { type: MARINE })) if (X - u.x > 150) far++;
      if (far > walked[round]) { if (walked[round] == 0 && left > 72) left = 72; walked[round] = far; }
    }
    isReady = false;
    isSaid[round] = true;
    await wait(48);
  }

  setResources(P1, "set", 1000, "ore");
  centerLocation(VIEW, X - 60, Y + 40, 32, 32);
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
  isOver = true;
  while (true) { await sleep(frames(1)); look(); }
}, { name: "clicks" });

interface Game { m: DataView; wrote?(address: number, bytes: number): void; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
/** The player selects these Marines: the game's own code for a click or a drag, which sends the Select too. */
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
/** The map played through as the sheet says: what each round came to. `button`: the mouse's button goes down and up, as it does in a person's hand. */
function play(sim: Sim, g: Game, button: boolean): string {
  const hold = (bit: number) => { if (!button) return; g.m.setUint32(0x6cddc0, bit, true); g.wrote?.(0x6cddc0, 4); };
  const at = () => sim.program("clicks") as { round: number; isReady: boolean; isForM: boolean; isOver: boolean; walked: number[]; pressed: number[] };
  sim.frames(20).press("N").frames(4);
  let was = -1, hasM = -1;
  for (let i = 0; i < 3000 && !at().isOver; i++) {
    sim.frames(2);
    const { round, isReady, isForM } = at();
    if (isForM && hasM != round) { hasM = round; sim.frames(10).press("M").frames(4); }
    if (!isReady || was == round) continue;
    was = round;
    const slots = sim.units({ owner: P1, type: units.TerranMarine }).map((u) => (u as unknown as { slot: number }).slot);
    hold(2); sim.frames(3); hold(0);
    choose(g, round == 2 || round == 3 ? slots : slots.slice(0, 1));
    sim.frames(8);
    if (round > 0 && round < 4) sim.press("K").frames(8);
    hold(8); rightClick(g, 700, 840); sim.frames(3); hold(0);
  }
  return `${at().walked.join(" ")}, K ${at().pressed.join(" ")}`;
}
test("a person's clicks: every round walks", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  expect(play(sim, g, true)).toBe("1 1 6 6 1, K 0 1 1 1 0");
  const lines = sim.printed(P1);
  for (const said of ["1. Barracks chosen, then gone: walks", "2. the same, and K: walks", "3. a Ghost chosen and there, six, K: 6 of 6 walk", "4. three Ghosts chosen, then gone, six, K: 6 of 6 walk", "5. nothing chosen: walks"]) expect(lines.some((l) => l.trim() === said) ? said : "").toBe(said);
  // (Longer than this and Remastered goes on in a second line.)
  expect(lines.filter((l) => l.length > 76)).toEqual([]);
});
test("the same with no mouse button pressed, so that only K is a message", (sim) => {
  const g = gameOf(sim);
  if (g) expect(play(sim, g, false)).toBe("1 1 6 6 1, K 0 1 1 1 0");
});
test("nobody clicks: every round says so; R has a round again, B the one before", (sim) => {
  sim.frames(20).press("N");
  const at = () => sim.program("clicks") as { round: number; isOver: boolean; walked: number[]; isSaid: boolean[] };
  for (let i = 0; i < 900 && at().round < 2; i++) sim.frames(4);
  sim.press("R").frames(20);
  expect(at().round).toBe(2);
  sim.press("B").frames(20);
  expect(at().round).toBe(1);
  for (let i = 0; i < 900 && !at().isOver; i++) sim.frames(8);
  expect(at().isOver).toBe(true);
  expect(at().walked.join("")).toBe("00000");
  expect(at().isSaid.every((x) => x)).toBe(true);
});
