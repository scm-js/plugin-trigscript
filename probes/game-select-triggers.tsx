// Triggers of the map's own beside a select(): they run ahead of every program, so in the frame after a select() before anything else of
// the script's. One of them kills, removes or gives away a unit the player selected by hand in that very frame.
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-select-triggers.tsx fixtures/eud/combat-play-base.scx
// In the lifted 1.16.1 game and the simulator. The rest of what becomes of such units: probes/game-select-hand.tsx.
import { program, trigger, sleep, frames, select, local, on, print, units, locations, deaths, setDeaths, killUnitAt, removeUnitAt, giveUnits, preserve, reserveLocation, centerLocation, createUnit, shared, CurrentPlayer, P1, P3, P8, test, expect, type Key, type Sim, type Unit, type UnitType } from "trigscript";

const SPOT = reserveLocation("spot"), FLAG = units.ProtossZealot;
function make(type: UnitType, x: number, y = 608): Unit | null {
  centerLocation(SPOT, x, y, 64, 64);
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

const HAND: readonly UnitType[] = [units.TerranMarine, units.TerranFirebat, units.TerranMedic];
HAND.forEach((type, i) => {
  trigger(P1, [deaths(P8, FLAG, "==", 1 + i)], [killUnitAt(P1, type, 1, locations.Anywhere), setDeaths(P8, FLAG, "set", 0), preserve()]);
  trigger(P1, [deaths(P8, FLAG, "==", 11 + i)], [removeUnitAt(P1, type, 1, locations.Anywhere), setDeaths(P8, FLAG, "set", 0), preserve()]);
  trigger(P1, [deaths(P8, FLAG, "==", 21 + i)], [giveUnits(P1, P3, type, 1, locations.Anywhere), setDeaths(P8, FLAG, "set", 0), preserve()]);
});
// (What a trigger of the current player's does: he is still the one whose trigger it is, after what a select() has done ahead of it.)
trigger(P3, [deaths(P8, FLAG, "==", 0)], [setDeaths(CurrentPlayer, units.ProtossDragoon, "add", 1), preserve()]);

let which = shared(0), step = shared(0), late = shared(0);
on.key("2", () => { which = 1; }, { from: P1 });
on.key("3", () => { which = 2; }, { from: P1 });
on.key("Q", () => { step = 1; }, { from: P1 });
on.key("W", () => { step = 11; }, { from: P1 });
on.key("E", () => { step = 21; }, { from: P1 });
on.key("L", () => { late = 1; }, { from: P1 });
on.key("P", () => { step = 99; }, { from: P1 });

program(async () => {
  await sleep(frames(2));
  make(units.TerranMarine, 400); make(units.TerranFirebat, 800); make(units.TerranMedic, 1200);
  const d = make(units.TerranGhost, 800, 1000);
  while (true) {
    const now = step;
    step = 0;
    if (d) if (now > 0 && now < 99) {
      select(P1, d);
      if (late == 1) await sleep(frames(8));
      setDeaths(P8, FLAG, "set", now + which);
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

for (const [says, key] of [["killed", "Q"], ["removed", "W"], ["given away", "E"]] as const) {
  for (const i of [0, 1, 2]) for (const late of [false, true]) {
    test(`of three selected by hand, number ${i + 1} ${says} by a trigger ${late ? "a while" : "the frame"} after a select() of another`, (sim) => {
      sim.frames(12);
      const three = hand(sim), type = three[i].type;
      choose(sim, three);
      sim.press(KEYS[i]).frames(6);
      if (late) sim.press("L").frames(6);
      sim.press(key).frames(20);
      expect(typed(sim, type).length).toBe(0);
      seen(sim, "1");
      const g = gameOf(sim);
      if (g) expect(marks(g)).toBe(DEAD[i]);
      clickAgain(sim);
    });
  }
}
test("the current player of a trigger is its own, whatever a select() had to do before it", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  const dragoons = (p: number) => g.m.getUint32(0x58a364 + 48 * units.ProtossDragoon + 4 * p, true);
  sim.frames(12);
  choose(sim, hand(sim));
  const was = [0, 1, 2, 3, 4, 5, 6, 7].map(dragoons);
  sim.press("Q").frames(20);
  expect([0, 1, 2, 3, 4, 5, 6, 7].map((p) => dragoons(p) - was[p]).filter((n, p) => p !== 2 && n !== 0).length).toBe(0);
  expect(dragoons(2) - was[2] >= 18).toBe(true);
});
