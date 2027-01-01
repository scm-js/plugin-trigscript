// The panel at the bottom after a unit select() chose is gone, which only the game drawn can show (docs/v4-plan.md): it has to go
// empty, and stay empty when another unit is made in that place. To play in Remastered, half a minute, by itself but for one click.
//
//   NO_BASES=1 MAP_NAME="TrigScript select play" npx tsx scripts/build-fixture.mts probes/select-play.tsx fixtures/eud/trigscript-select-play.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/select-play.tsx fixtures/eud/combat-play-base.scx
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, start, sleep, frames, nextFrame, centerLocation, centerView, reserveLocation, createUnit, select, local, ui, units, unitsOf, P1, P3, test, expect, type Unit, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view"), SPOT = reserveLocation("where a unit is made");
const X = 704, Y = 608;
const SECOND = 24;

program(async () => {
  await sleep(frames(8));
  centerLocation(VIEW, X, Y, 64, 64);
  centerView(VIEW);

  let part = 0, panel = 0, done = false;
  start(async () => {
    ui.lines(P1, () => (
      <>
        <line color="yellow">{done ? "Done. Leave the game (F10)." : `Part ${part} of 4. Watch the panel at the bottom.`}</line>
        <line>It has to show: {panel == 0 ? "nothing" : panel == 1 ? "a Marine" : panel == 2 ? "three units" : panel == 3 ? "two units" : panel == 4 ? "a Ghost" : panel == 5 ? "a Siege Tank" : "a Medic"}</line>
        {part == 4 && !done && <line color="yellow">CLICK THE MEDIC, the one on the right, now</line>}
        <line>The script reads {local.selectionCount} selected.</line>
      </>
    ));
  });

  function make(type: UnitType, i: number): Unit | null {
    centerLocation(SPOT, X + 80 * i, Y, 64, 64);
    return createUnit(P1, type, 1, SPOT);
  }
  function clear() {
    for (const u of unitsOf(P1)) u.remove();
    for (const u of unitsOf(P3)) u.remove();
  }
  /** What is to be seen from now on, for so long. */
  async function shows(what: number, long: number) {
    panel = what;
    await sleep(frames(long));
  }

  // 1: one that is removed, and a Firebat made in its place.
  part = 1;
  const a = make(units.TerranMarine, 0);
  await sleep(frames(12));
  if (a) select(P1, a);
  await shows(1, 2 * SECOND);
  if (a) a.remove();
  await shows(0, 2 * SECOND);
  make(units.TerranFirebat, 0);
  await shows(0, 2 * SECOND);
  clear();

  // 2: as in the play of 2027-01-01: a tank given away and then removed, and a Goliath made.
  part = 2;
  await sleep(frames(12));
  const tank = make(units.TerranSiegeTankTankMode, 0);
  await sleep(frames(12));
  if (tank) select(P1, tank);
  await shows(5, 2 * SECOND);
  if (tank) tank.give(P3);
  await sleep(frames(12));
  if (tank) tank.remove();
  await sleep(frames(4));
  make(units.TerranGoliath, 0);
  await shows(0, 3 * SECOND);
  clear();

  // 3: three, of which one is killed, one removed and the last killed.
  part = 3;
  await sleep(frames(12));
  const m = make(units.TerranMarine, -1), g = make(units.TerranGhost, 0), d = make(units.TerranMedic, 1);
  await sleep(frames(12));
  if (m) if (g) if (d) select(P1, [m, g, d]);
  await shows(2, 2 * SECOND);
  if (m) m.kill();
  await shows(3, 2 * SECOND);
  if (d) d.remove();
  await shows(4, 2 * SECOND);
  if (g) g.kill();
  await shows(0, 2 * SECOND);
  clear();

  // 4: what the player has clicked since stays.
  await sleep(frames(12));
  const last = make(units.TerranMarine, -1), medic = make(units.TerranMedic, 1);
  await sleep(frames(12));
  if (last) select(P1, last);
  part = 4;
  await shows(6, 6 * SECOND);
  if (last) last.remove();
  await shows(6, 3 * SECOND);
  if (medic) medic.remove();
  await shows(0, 2 * SECOND);
  done = true;

  while (true) await nextFrame();
}, { owner: P1, name: "tour" });

test("runs to its end, and the game's own list of what is selected holds as many as the line says", (sim) => {
  const game = (sim as unknown as { game?: { m: DataView } }).game;
  const COUNT = [0, 1, 3, 2, 1, 1];
  let was = -1, since = 0;
  const wrong: string[] = [];
  for (let i = 0; i < 1080; i++) {
    sim.frames(1);
    const { part, panel } = sim.program("tour") as { part: number; panel: number };
    since = panel == was ? since + 1 : 0;
    was = panel;
    // (Part 4 asks for a click.)
    if (!game || since != 30 || part == 4) continue;
    const n = Array.from({ length: 12 }, (_, s) => game.m.getUint32(0x6284b8 + 4 * s, true)).filter((x) => x).length;
    if (n != COUNT[panel]) wrong.push(`part ${part}: ${n} for ${COUNT[panel]}`);
  }
  expect(wrong.join()).toBe("");
  expect(sim.program("tour").done).toBe(true);
});
