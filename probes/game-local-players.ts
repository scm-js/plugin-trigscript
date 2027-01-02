// B5 in two computers at once: each shows its own camera, and what P2's computer sends with sync() reaches both, while
// the two games stay in step (TrigScript 4, A3's copies, hashed every frame).
//   npx tsx scripts/test-game.mts probes/game-local-players.ts
import { test, expect, program, print, setResources, keyPressed, sleep, frames, local, sync, select, first, units, P1, P2, AllPlayers, type Sim } from "trigscript";

// Each player's own line, on their own computer: different on each, and only shown, so the two games do not split.
program(async () => {
  let mine = 0;
  while (true) {
    mine = local.camera.x;
    if (local.mouse.x > 200) print(`camera at ${mine}, mouse right`);
    else print(`camera at ${mine}, mouse left`);
    const u = local.selected;
    if (u) print(`selected ${u.type}, P${u.owner + 1}'s`);
    await sleep(frames(1));
  }
}, { owner: AllPlayers });

program(async () => {
  while (true) {
    // P2's first unit made P2's selection: a Select command from P2's computer, run on both.
    if (keyPressed(P2, "S")) { const m = first({ owner: P2 }); if (m) select(P2, m); }
    if (keyPressed(P2, "Q")) {
      const x = await sync(P2, local.camera.x + local.mouse.x);
      setResources(P2, "set", x, "ore");
      print(`P2's mouse is at ${x}`);
    }
    if (keyPressed(P2, "W")) { const n = await sync(P2, local.selectionCount); print(`P2 has ${n}`); }
    await sleep(frames(1));
  }
}, { owner: P1 });

test("each computer shows its own camera, and P2's synced mouse reaches both without a split", { players: [P1, P2] }, (sim) => {
  sim.moveCamera(320, 0, P1).moveMouse(400, 100, P1);
  sim.moveCamera(1280, 640, P2).moveMouse(1500, 700, P2);
  sim.frames(6);
  expect(sim.printed(P1)).toContain("camera at 320, mouse left");
  expect(sim.printed(P2)).toContain("camera at 1280, mouse right");
  sim.press("Q", P2).frames(30);
  expect(sim.resources(P2).ore).toBe(1500);
  expect(sim.printed(P1)).toContain("P2's mouse is at 1500");
});

test("select() at P2's computer selects there, and the two games stay in step", { players: [P1, P2] }, (sim) => {
  sim.frames(6);
  sim.press("S", P2).frames(30);
  expect(sim.printed(P2).some((t) => t.startsWith("selected") && t.endsWith("P2's"))).toBe(true);
  expect(sim.printed(P1).some((t) => t.startsWith("selected"))).toBe(false);
});

// What P2 selects by hand after a select() of one, at P2's computer only. The copies have neither a screen nor Remastered's slots
// (`keptSelection` in scripts/test-game.mts has those, in a game of one): so the test lets the game tell the panel, and empties the slots
// that Remastered would go on reading 0.
interface Game { m: DataView; call(address: number, registers: Record<string, number>, args?: number[]): number }
test("what P2 selects after a select() of one takes P2's orders at both, and the two games stay in step", { players: [P1, P2] }, (sim) => {
  const g = (sim as unknown as { game?: Game }).game;
  if (!g) return;
  const SELECTION = 0x6284b8, ORDERS = 0x6284e8 + 48 * P2, LIST = 0x597290, SHOWN = 0x597208;
  const used = (at: number) => Array.from({ length: 12 }, (_, i) => g.m.getUint32(at + 4 * i, true)).filter((p) => p);
  const draw = () => g.call(0x4c3930, {}, []);
  sim.frames(6);
  const zerglings = sim.units({ owner: P2, type: units.ZergZergling }).slice(0, 4).map((u) => 0x59cca8 + 336 * (u as unknown as { slot: number }).slot);
  expect(zerglings.length).toBe(4);
  sim.press("S", P2).frames(20);
  draw();
  sim.frames(4);
  const isP2 = g.m.getUint32(0x512684, true) === P2;
  for (const key of ["", "W", "W"] as const) {
    if (isP2) {
      const was = zerglings.map((_, i) => g.m.getUint32(LIST + 4 * i, true));
      zerglings.forEach((p, i) => g.m.setUint32(LIST + 4 * i, p, true));
      g.call(0x49aef0, {}, [zerglings.length, LIST, 0, 1]);
      was.forEach((v, i) => g.m.setUint32(LIST + 4 * i, v, true));
      draw();
      for (let i = 1; i < 12; i++) g.m.setUint32(SELECTION + 4 * i, 0, true);
    }
    if (key) sim.press(key, P2);
    sim.frames(24);
    draw();
    // (What he has selected, as the script reads it: the panel's copy. The slots stay as the test left them.)
    expect(used(SHOWN)).toEqual(isP2 ? zerglings : []);
    expect(used(ORDERS)).toEqual(zerglings);
  }
  expect(sim.printed(P1)).toContain(`P2 has ${zerglings.length}`);
});
