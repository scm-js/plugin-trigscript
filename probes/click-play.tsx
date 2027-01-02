// Why two Marines out of a Bunker took no right click in Remastered (the play of probes/give-play.tsx, stop 3, 2027-01-02): in the
// lifted 1.16.1 game they walk. Eight rounds of the same two clicks, each after one of the things that stop did: whoever does not
// walk says which of them it is. Nothing is asked of a person but the clicks (probes/answers/click-play.txt).
//
//   NO_BASES=1 MAP_NAME="TrigScript click test" npx tsx scripts/build-fixture.mts probes/click-play.tsx fixtures/eud/trigscript-click-play.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/click-play.tsx fixtures/eud/combat-play-base.scx
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, sleep, frames, keyPressed, always, trigger, setAllianceStatus, centerLocation, centerView, reserveLocation, createUnit, unitsOf, first, select, memory, ui, units, orders, P1, P2, P3, test, expect, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view"), SPOT = reserveLocation("where a unit is made"), GOAL = reserveLocation("where the script sends it");
trigger(P1, [always()], [setAllianceStatus(P2, "enemy"), setAllianceStatus(P3, "ally")]);
trigger(P3, [always()], [setAllianceStatus(P1, "ally"), setAllianceStatus(P2, "enemy")]);

const MARINE = units.TerranMarine, BUNKER = units.TerranBunker, TANK = units.TerranSiegeTankTankMode, GHOST = units.TerranGhost;
const FIRST_UNIT = 0x628430, NEXT = 0x04, OWNER = 0x4c, ORDER = 0x4d, STATE = 0x4e, AIMED_AT = 0x5c, TYPE = 0x64;
const ROUNDS = ["nothing done to it", "out of a Bunker of yours", "a Tank beside it given away", "given away and back", "out of a Bunker given away", "nothing done to it, again", "select() chose a Ghost first", "nothing done to it, last"];
const X = 1000, Y = 800;
/** Frames a round waits for the walk: 20 seconds. */
const PATIENCE = 480;

program(async () => {
  await sleep(frames(8));
  let round = -1, isReady = false, isOver = false;
  /** 1 it walked at the click, 2 it took the order and did not walk, 3 it took no order, 0 not known yet; and whether it walked when the script said so. */
  const how = ROUNDS.map(() => 0), byScript = ROUNDS.map(() => 0);
  const word = (n: number) => n == 1 ? "\x07walks" : n == 2 ? "\x06order taken, does not walk" : "\x06takes no order";

  ui.lines(P1, () => (
    <>
      <line color="yellow">{round < 0 ? "TrigScript click test. Start the recording, press N." : isOver ? "Done. Thank you, that is all." : isReady ? "CLICK a Marine, then RIGHT-CLICK the ground far to its left" : "Wait..."}</line>
      {ROUNDS.map((name, i) => round >= i && <line>{i + 1}. {name}: {how[i] > 0 ? word(how[i]) : ""}{how[i] > 1 ? (byScript[i] == 1 ? "\x02, but walks by script" : byScript[i] == 2 ? "\x02, nor by script" : "") : ""}</line>)}
    </>
  ));

  const make = (type: UnitType, x: number, y: number) => { centerLocation(SPOT, x, y, 32, 32); createUnit(P1, type, 1, SPOT); };
  function clear() { for (const u of unitsOf(P1)) u.remove(); for (const u of unitsOf(P3)) u.remove(); }

  async function intoTheBunker() {
    make(BUNKER, X, Y);
    make(MARINE, X - 80, Y + 70);
    make(MARINE, X + 80, Y + 70);
    await sleep(frames(6));
    let into = 0, u = memory.u32[FIRST_UNIT];
    for (let i = 0; i < 1700 && u != 0; i++) { if (memory.u16[u + TYPE] == BUNKER) into = u; u = memory.u32[u + NEXT]; }
    u = memory.u32[FIRST_UNIT];
    for (let i = 0; i < 1700 && u != 0; i++) {
      if (memory.u16[u + TYPE] == MARINE && memory.u8[u + OWNER] == P1) { memory.u32[u + AIMED_AT] = into; memory.u8[u + STATE] = 0; memory.u8[u + ORDER] = orders.EnterTransport; }
      u = memory.u32[u + NEXT];
    }
    for (let i = 0; i < 200; i++) { await sleep(frames(1)); let n = 0; for (const m of unitsOf(P1, { type: MARINE })) if (m.inTransport) n++; if (n == 2) break; }
    await sleep(frames(24));
  }

  centerLocation(VIEW, X - 60, Y + 40, 32, 32);
  while (!keyPressed(P1, "N")) await sleep(frames(1));
  for (round = 0; round < ROUNDS.length; round++) {
    centerView(VIEW);
    clear();
    await sleep(frames(24));
    if (round == 1 || round == 4) {
      await intoTheBunker();
      if (round == 4) { for (const b of unitsOf(P1, { type: BUNKER })) b.give(P3); await sleep(frames(24)); }
      for (const b of unitsOf(P1, { type: BUNKER })) b.kill();
      for (const b of unitsOf(P3, { type: BUNKER })) b.kill();
    } else {
      if (round == 6) {
        make(GHOST, X + 120, Y);
        await sleep(frames(6));
        const ghost = first({ owner: P1, type: GHOST });
        if (ghost) select(P1, ghost);
      }
      if (round == 2) make(TANK, X + 100, Y);
      make(MARINE, X, Y);
      await sleep(frames(12));
      if (round == 2) for (const t of unitsOf(P1, { type: TANK })) t.give(P3);
      if (round == 3) {
        for (const m of unitsOf(P1, { type: MARINE })) m.give(P3);
        await sleep(frames(24));
        for (const m of unitsOf(P3, { type: MARINE })) m.give(P1);
      }
    }
    await sleep(frames(36));
    isReady = true;
    let isTaken = false;
    for (let i = 0; i < PATIENCE && how[round] == 0; i++) {
      await sleep(frames(1));
      for (const m of unitsOf(P1, { type: MARINE })) { if (m.orderId == orders.Move) isTaken = true; if (Math.abs(m.x - X) + Math.abs(m.y - Y) > 100) how[round] = 1; }
    }
    isReady = false;
    if (how[round] == 0) {
      how[round] = isTaken ? 2 : 3;
      centerLocation(GOAL, X - 240, Y + 80, 32, 32);
      for (const m of unitsOf(P1, { type: MARINE })) m.order("move", GOAL);
      await sleep(frames(72));
      byScript[round] = 2;
      for (const m of unitsOf(P1, { type: MARINE })) if (Math.abs(m.x - X) + Math.abs(m.y - Y) > 100) byScript[round] = 1;
    }
    await sleep(frames(24));
  }
  round = ROUNDS.length - 1;
  isOver = true;
}, { name: "clicks" });

const gameOf = (sim: unknown) => (sim as { game?: { m: DataView; u8: Uint8Array; queue?(b: Uint8Array): void } }).game ?? null;

test("nobody clicks: every round says so, and the script's own order makes each walk", (sim) => {
  const g = gameOf(sim);
  sim.frames(20).press("N");
  for (let i = 0; i < 900 && !sim.program("clicks").isOver; i++) sim.frames(8);
  if (g) { expect((sim.program("clicks").how as number[]).join("")).toBe("33333333"); expect((sim.program("clicks").byScript as number[]).join("")).toBe("11111111"); }
});
test("a player's click and right click: every round walks in the lifted game", (sim) => {
  const g = gameOf(sim);
  if (!g?.queue) return;
  sim.frames(20).press("N");
  let was = false;
  for (let i = 0; i < 2400 && !sim.program("clicks").isOver; i++) {
    sim.frames(2);
    const isReady = sim.program("clicks").isReady as boolean;
    if (isReady && !was) {
      const slot = (sim.units({ owner: P1, type: MARINE })[0] as unknown as { slot: number }).slot, a = 0x59cca8 + 336 * slot, tag = (slot + 1) | (g.u8[a + 0xa5] << 11);
      g.queue(new Uint8Array([9, 1, tag & 255, tag >> 8])); sim.frames(6);
      const x = X - 300, y = Y + 60;
      g.queue(new Uint8Array([0x14, x & 255, x >> 8, y & 255, y >> 8, 0, 0, 228, 0, 0]));
    }
    was = isReady;
  }
  expect((sim.program("clicks").how as number[]).join("")).toBe("11111111");
});
