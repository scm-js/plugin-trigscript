/**
 * The simulated game's units and players (`compiler/world.ts`): what `createUnit` and the
 * rest do in the simulator, what the unit conditions answer, and a world of several players.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { Simulation } from "../compiler/simulate";
import { ProgramSimulation, type ProgramSimulationOptions } from "../compiler/simulateIr";
import { UNIT_SLOTS, World } from "../compiler/world";
import { defaultLib } from "../bundle/lib.mjs";

const LIB = defaultLib();
const NAMES = defaultScriptNames();
const MARINE = 0, ZERGLING = 37;
const HOME = "(1 as Location)", FIELD = "(2 as Location)";
const LOCATIONS = { 1: { left: 0, top: 0, right: 200, bottom: 200 }, 2: { left: 1000, top: 1000, right: 1200, bottom: 1100 } };
const TABLE: ProgramSimulationOptions["table"] = (c) => (c.name === "unit.maxHp" ? (c.index === MARINE ? 40 : 35) : c.name === "unit.maxShields" ? 0 : undefined);

const compileFile = (src: string): CompileResult => {
  const r = compileScript(ts, { "main.ts": src }, NAMES, { lib: LIB });
  expect(r.diagnostics.map((d) => `${d.line}:${d.message}`)).toEqual([]);
  return r;
};
const run = (body: string, frames = 1, options: Partial<ProgramSimulationOptions> = {}, programOptions = "") => {
  const r = compileFile(`program(() => {${body}}${programOptions});`);
  return new ProgramSimulation(r.ir, { strings: r.strings, locations: LOCATIONS, table: TABLE, ...options }).run(frames);
};
const shown = (sim: ProgramSimulation) => sim.events.filter((e) => e.text !== undefined && !/^unit \d/.test(e.text)).map((e) => e.text);

describe("units are made", () => {
  it("at the location's centre, with the type's hit points, and a loop finds them", () => {
    const sim = run(`createUnit(P1, units.TerranMarine, 3, ${HOME}); let n = 0; let hp = 0; for (const u of unitsAt(${HOME}, { owner: P1 })) { n++; hp += u.hp; } print(\`\${n} \${hp} \${countUnits(P1, units.TerranMarine, ${HOME})} \${countUnits(P1, units.TerranMarine, ${FIELD})}\`);`);
    expect(shown(sim)).toEqual(["3 120 3 0"]);
    // (Slot 0, then 1699 downwards: the places in the order the game hands them out.)
    expect(sim.units.map((u) => [u.x, u.y, u.slot])).toEqual([[100, 100, 0], [100, 100, 1699], [100, 100, 1698]]);
  });

  it("a count that comes to 0 makes, takes and gives nobody; a 0 known when the script is built is the game's own, one made and every one taken", () => {
    // Played in the 1.16.1 game: the same numbers.
    const at = `countUnits(P1, units.TerranMarine, ${HOME})`;
    const sim = run(`let none = 0; let less = -3; createUnit(P1, units.TerranMarine, none, ${HOME}); createUnit(P1, units.TerranMarine, less, ${HOME}); const a = ${at}; createUnit(P1, units.TerranMarine, 4, ${HOME});
killUnitAt(P1, units.TerranMarine, none, ${HOME}); removeUnitAt(P1, units.TerranMarine, none, ${HOME}); giveUnits(P1, P2, units.TerranMarine, none, ${HOME}); const b = ${at}; const m = first({ owner: P1 }); print(\`\${a} \${b} \${m ? m.hp : 0}\`);
createUnit(P1, units.TerranMarine, 0, ${HOME}); const c = ${at}; killUnitAt(P1, units.TerranMarine, 0, ${HOME}); print(\`\${c} \${${at}}\`);`);
    expect(shown(sim)).toEqual(["0 4 40", "5 0"]);
  });

  it("createUnit() with a count of 0 known when the script is built has a word on its line; not where the script asked first", () => {
    const hints = (body: string) => compileFile(`const WAVES = [{ n: 0 }, { n: 2 }];\nprogram(() => {\n${body}\n});`).hints.filter((h) => /makes one/.test(h.label)).map((h) => h.line);
    expect(hints(`createUnit(P1, units.TerranMarine, 0, ${HOME});`)).toEqual([3]);
    expect(hints(`for (const w of WAVES) createUnit(P1, units.TerranMarine, w.n, ${HOME});`)).toEqual([3]);
    expect(hints(`for (const w of WAVES) if (w.n > 0) createUnit(P1, units.TerranMarine, w.n, ${HOME});`)).toEqual([]);
    expect(hints(`WAVES.forEach((w) => { if (!w.n) return; createUnit(P1, units.TerranMarine, w.n, ${HOME}); });`)).toEqual([]);
    expect(hints(`let n = 0; createUnit(P1, units.TerranMarine, n, ${HOME}); killUnitAt(P1, units.TerranMarine, 0, ${HOME});`)).toEqual([]);
  });

  it("a unit is at a location for the game's conditions and actions when its box touches it, for a program's loop when its centre is in it", () => {
    // Played in the 1.16.1 game with a Marine (8 left, 9 up, 8 right, 10 down): the same distances, for every action.
    const unitStats = () => ({ hp: 40, size: [8, 9, 8, 10] as const });
    const at = (x: number, y: number) => [{ type: MARINE, owner: 0, x, y, hp: 40, maxHp: 40 }];
    const seen = (x: number, y: number) => shown(run(`let n = 0; for (const u of unitsAt(${FIELD})) n++; const f = first({ at: ${FIELD} }); print(\`\${countUnits(P1, units.TerranMarine, ${FIELD})} \${n} \${f ? 1 : 0}\`);`, 1, { units: at(x, y), unitStats }))[0];
    // The location is 1000 … 1200 by 1000 … 1100.
    expect([seen(991, 1050), seen(992, 1050), seen(999, 1050), seen(1000, 1050)]).toEqual(["0 0 0", "1 0 0", "1 0 0", "1 1 1"]);
    expect([seen(1200, 1050), seen(1208, 1050), seen(1209, 1050)]).toEqual(["1 1 1", "1 0 0", "0 0 0"]);
    expect([seen(1100, 989), seen(1100, 990), seen(1100, 1109), seen(1100, 1110)]).toEqual(["0 0 0", "1 0 0", "1 0 0", "0 0 0"]);
    const left = (body: string, x: number) => run(body, 1, { units: at(x, 1050), unitStats }).units[0];
    for (const x of [991, 992]) {
      expect(left(`killUnitAt(P1, units.TerranMarine, "All", ${FIELD});`, x).alive).toBe(x === 991);
      expect(left(`giveUnits(P1, P2, units.TerranMarine, "All", ${FIELD});`, x).owner).toBe(x === 991 ? 0 : 1);
      expect(left(`moveUnit(P1, units.TerranMarine, "All", ${FIELD}, ${HOME});`, x).x).toBe(x === 991 ? 991 : 100);
      expect(left(`modifyHitPoints(P1, units.TerranMarine, 50, "All", ${FIELD});`, x).hp).toBe(x === 991 ? 40 : 20);
    }
    // And how far apart two units are is between their boxes.
    expect(shown(run(`const a = first({ owner: P1 }); const b = first({ owner: P2 }); if (a && b) print(\`\${a.distanceTo(b)}\`);`, 1, { units: [...at(100, 100), { type: MARINE, owner: 1, x: 200, y: 100, hp: 40, maxHp: 40 }], unitStats }))).toEqual(["83"]);
  });

  it("a unit that died keeps its numbers for some frames, as the game's record of it does; one removed for the frame alone", () => {
    // Played in the 1.16.1 game: 13 frames for a Zealot, 14 for a Zergling, 16 for a Marine, 8 for a Defiler, none for a Broodling; the simulator has 8.
    const until = (end: string, type = ZERGLING) => shown(run(`const u = first({ owner: P2 }); if (!u) return; ${end}
let last = -1; for (let f = 0; f < 20; f++) { if (u.type === ${type} && u.x > 0) last = f; if (f < 2) print(\`\${u ? 1 : 0} \${u.hp} \${u.orderId}\`); sleep(frames(1)); } print(\`\${last}\`);`, 24, { units: [{ type, owner: 1, x: 100, y: 100, hp: 35, maxHp: 35 }] }));
    expect(until(`u.kill();`)).toEqual(["0 35 0", "0 35 0", "8"]);
    expect(until(`u.hp = 0;`)).toEqual(["0 35 0", "0 35 0", "8"]);
    expect(until(`killUnitAt(P2, units.AnyUnit, "All", ${HOME});`)).toEqual(["0 35 0", "0 35 0", "8"]);
    expect(until(`u.kill({ by: P1 });`)).toEqual(["0 0 0", "0 0 0", "8"]);
    expect(until(`u.remove();`)).toEqual(["0 35 0", "0 0 0", "0"]);
    expect(until(`u.kill();`, 40)).toEqual(["0 35 0", "0 0 0", "0"]);
  });

  it("deaths() of a class are the units lost in fights, as the game's totals have them, whatever setDeaths() wrote", () => {
    // Played in the 1.16.1 game: Kill Unit and Set Deaths leave the totals as they are.
    const start = [ZERGLING, ZERGLING, ZERGLING, 109].map((type) => ({ type, owner: 1, x: 100, y: 100, hp: 35, maxHp: 35 }));
    const sim = run(`const u = first({ owner: P2, type: units.ZergZergling }); if (u) u.kill({ by: P1 }); const d = first({ type: units.TerranSupplyDepot }); if (d) d.damage(999, { by: P1 });
killUnitAt(P2, units.ZergZergling, 1, ${HOME}); setDeaths(P2, units.ZergZergling, "add", 5); setDeaths(P2, units.AnyUnit, "add", 3);
print(\`\${deaths(P2, units.ZergZergling)} \${deaths(P2, units.AnyUnit)} \${deaths(P2, units.Men)} \${deaths(P2, units.Buildings)} \${deaths(P2, units.Factories)}\`);`, 1, { units: start });
    expect(shown(sim)).toEqual(["6 2 1 1 0"]);
  });

  it("a type's hit points a program wrote are what the next one is made with", () => {
    const sim = run(`stats(units.TerranMarine).maxHp = 500; createUnit(P1, units.TerranMarine, 1, ${HOME}); const m = first({ type: units.TerranMarine }); print(\`\${m ? m.hp : 0}\`);`);
    expect(shown(sim)).toEqual(["500"]);
  });

  it("with properties: the slot's percentages and flags", () => {
    const sim = run(`createUnitWithProperties(P1, units.TerranMarine, 1, ${HOME}, 2);`, 1, { properties: (slot) => (slot === 2 ? { hpPercent: 50, invincible: true } : undefined) });
    expect(sim.units[0]).toMatchObject({ hp: 20, maxHp: 40, invincible: true });
  });

  it("killUnitAt() and the like with a count take the units from left to right, and moveLocation() goes to the first of them, as the game does", () => {
    const at = [140, 60, 180, 100, 20], start = at.map((x) => ({ type: MARINE, owner: 0, x, y: 100, hp: 40, maxHp: 40 }));
    const left = (body: string) => { const sim = run(body, 1, { units: start, locations: { ...LOCATIONS, 1: { left: 0, top: 0, right: 200, bottom: 200 } } }); return sim; };
    expect(left(`killUnitAt(P1, units.TerranMarine, 2, ${HOME});`).units.filter((u) => u.alive).map((u) => u.x)).toEqual([140, 180, 100]);
    expect(left(`giveUnits(P1, P2, units.TerranMarine, 3, ${HOME});`).units.filter((u) => u.owner === 1).map((u) => u.x)).toEqual([60, 100, 20]);
    expect(left(`moveLocation(P1, units.TerranMarine, ${HOME}, (2 as Location));`).locations.get(2)).toMatchObject({ left: 20 - (LOCATIONS[2].right - LOCATIONS[2].left) / 2 });
  });

  it("of units one under the other those take the newest first", () => {
    const start = [120, 150, 130, 170].map((y) => ({ type: MARINE, owner: 0, x: 100, y, hp: 40, maxHp: 40 })), places = { ...LOCATIONS, 1: { left: 0, top: 0, right: 200, bottom: 200 } };
    const after = (body: string) => run(body, 1, { units: start, locations: places });
    expect(after(`killUnitAt(P1, units.TerranMarine, 2, ${HOME});`).units.filter((u) => u.alive).map((u) => u.y)).toEqual([120, 150]);
    expect(after(`moveLocation(P1, units.TerranMarine, ${HOME}, (2 as Location));`).locations.get(2)).toMatchObject({ top: 170 - (LOCATIONS[2].bottom - LOCATIONS[2].top) / 2 });
  });

  it("of units of different sizes those take the one whose left edge comes first, and by its right edge one that sticks out of the location on the left", () => {
    const sizes: Record<number, readonly [number, number, number, number]> = { 0: [8, 9, 8, 10], 12: [37, 29, 37, 29] };
    const start = [[0, 100, 60], [12, 110, 100], [0, 90, 140], [12, 20, 160]].map(([type, x, y]) => ({ type, owner: 0, x, y, hp: 40, maxHp: 40 }));
    const after = (count: number) => run(`killUnitAt(P1, units.AnyUnit, ${count}, ${HOME});`, 1, { units: start, unitStats: (type: number) => ({ hp: 40, size: sizes[type] }), locations: { ...LOCATIONS, 1: { left: 0, top: 0, right: 200, bottom: 200 } } }).units.filter((u) => !u.alive).map((u) => u.x);
    // (Left edges 92, 73, 82 and −17, whose right edge is 57.)
    expect([1, 2, 3].map(after)).toEqual([[20], [110, 20], [110, 90, 20]]);
  });

  it("a percentage of hit points keeps its part of a point, and one of shields is whole points", () => {
    const body = `const u = first({ owner: P1 }); if (u) { modifyHitPoints(P1, units.AnyUnit, 50, "All", ${HOME}); print(\`\${u.hp}\`); u.damage({ percent: 7 }); print(\`\${u.hp}\`); modifyShields(P1, units.AnyUnit, 33, "All", ${HOME}); print(\`\${u.shields}\`); }`;
    // 17.5 of 35, less 2.45, is 15.05; and 33 % of 50 is 16.5.
    expect(shown(run(body, 1, { units: [{ type: MARINE, owner: 0, x: 100, y: 100, hp: 35, maxHp: 35, shields: 50, maxShields: 50 }] }))).toEqual(["18", "16", "16"]);
    expect(shown(run(body.replace("percent: 7", "percent: 8"), 1, { units: [{ type: MARINE, owner: 0, x: 100, y: 100, hp: 35, maxHp: 35, shields: 50, maxShields: 50 }] }))).toEqual(["18", "15", "16"]);
  });

  it("the conditions that count units answer from the table", () => {
    const sim = run(`let seen = 0; while (true) { if (bring(P1, units.TerranMarine, ${HOME}, ">=", 2) && command(P1, units.Men, "==", 2) && !bring(P2, units.AnyUnit, ${HOME}, ">=", 1)) seen++; createUnit(P1, units.TerranMarine, 1, ${HOME}); sleep(frames(1)); }`, 4);
    // True on the frame that starts with two Marines, and on no other.
    expect(sim.value("seen")).toBe(1);
  });

  it("no unit is made when the table is full, as in the game", () => {
    const world = new World({}, 0);
    for (let i = 0; i < UNIT_SLOTS; i++) expect(world.make({ type: MARINE, owner: 0 })).not.toBeNull();
    expect(world.make({ type: MARINE, owner: 0 })).toBeNull();
  });
});

describe("what is done to units", () => {
  // (Neither a trigger's kill nor a removal is a death: only a unit that dies in the game counts. The lifted game says
  // so — TrigScript 4, A2 — and the editor's trigger reference, checked in the game, says so of Kill Unit.)
  it("gives, moves, kills some and removes the rest; neither the kills nor the removals are deaths", () => {
    const sim = run(`
      createUnit(P1, units.TerranMarine, 5, ${HOME});
      giveUnits(P1, P2, units.TerranMarine, 2, ${HOME});
      moveUnit(P2, units.TerranMarine, "All", ${HOME}, ${FIELD});
      const a = countUnits(P1, units.TerranMarine, ${HOME}); const b = countUnits(P2, units.TerranMarine, ${FIELD});
      killUnitAt(P1, units.TerranMarine, 2, ${HOME});
      removeUnit(P2, units.TerranMarine);
      print(\`\${a} \${b} \${countUnits(P1, units.AnyUnit)} \${countUnits(P2, units.AnyUnit)} \${deaths(P1, units.TerranMarine)} \${deaths(P2, units.TerranMarine)}\`);`);
    expect(shown(sim)).toContain("3 2 1 0 0 0");
    expect(sim.units.filter((u) => u.owner === 1).map((u) => [u.x, u.y])).toEqual([[1100, 1050], [1100, 1050]]);
  });

  it("sets hit points by percent, makes invincible, and centres a location on a unit", () => {
    const sim = run(`
      createUnit(P1, units.TerranMarine, 1, ${FIELD});
      modifyHitPoints(P1, units.TerranMarine, 25, "All", ${FIELD});
      setInvincibility(P1, units.TerranMarine, ${FIELD}, "enable");
      moveLocation(P1, units.TerranMarine, ${FIELD}, ${HOME});
      createUnit(P1, units.ZergZergling, 1, ${HOME});`);
    expect(sim.units[0]).toMatchObject({ hp: 10, invincible: true });
    // Home went to where the Marine is, so the Zergling is made there.
    expect([sim.units[1].x, sim.units[1].y]).toEqual([1100, 1050]);
  });

  it("a place used again is another unit: what kept the dead one does not find the new one", () => {
    const sim = run(`
      createUnit(P1, units.TerranMarine, 2, ${HOME});
      const hits = new Map<Unit, number>();
      for (const u of unitsAt(${HOME})) hits.set(u, 7);
      const victim = first({ type: units.TerranMarine });
      if (victim) victim.kill();
      createUnit(P1, units.TerranMarine, 2, ${HOME});
      let found = 0; let live = 0;
      for (const u of unitsAt(${HOME})) { live++; if (hits.has(u)) found++; }
      print(\`\${live} \${found} \${victim ? victim.hp : -1}\`);`);
    // Three alive, one of them known; the variable that held the dead one finds no unit, though its place has one in it
    // again: the game hands out the next free place first and the freed one after it (slot 0 here, its byte moved on).
    expect(shown(sim)).toEqual(["3 1 -1"]);
    expect(sim.units.map((u) => [u.slot, u.uid, u.alive])).toEqual([[0, 0, false], [1699, 0, true], [1698, 0, true], [0, 1, true]]);
  });

  it("a trigger()'s units are the programs' units: one world", () => {
    const r = compileFile(`trigger(P1, [always()], [createUnit(P1, units.ZergZergling, 4, ${HOME})]);
      trigger(P1, [bring(P1, units.ZergZergling, ${HOME}, "==", 3)], [displayText("three left")]);
      program(() => { sleep(frames(1)); const z = first({ type: units.ZergZergling }); if (z) z.kill(); });`);
    const world = new Simulation(r.triggers, { strings: r.strings, locations: LOCATIONS });
    const programs = new ProgramSimulation(r.ir, { world, strings: r.strings, table: TABLE });
    for (let i = 0; i < 4; i++) { world.step(); programs.step(); }
    expect(world.events.map((e) => e.text).filter(Boolean)).toEqual(["three left"]);
    // (Killed by the program: gone, and not a death.)
    expect(world.death(0, ZERGLING)).toBe(0);
  });
});

describe("several players", () => {
  // P1 and P2 are Force 1, P3 is Force 2; P4 is not in the game.
  const PLAYERS = { players: [0, 1, 2], forces: { 0: 0, 1: 0, 2: 1, 3: 1 } };

  it("a program of a force runs for each of its players, each with their own variables and one shared", () => {
    const sim = run(`let mine = 0; let all = shared(0); while (true) { mine += 1; all += 1; setResources(CurrentPlayer, "add", 10, "ore"); sleep(frames(1)); }`, 3, PLAYERS, `, { owner: players.Force1 }`);
    expect(sim.runs.map((r) => r.player)).toEqual([0, 1]);
    // (The shared one starts once, as the game does: the second player's run does not put it back.)
    expect([sim.value("mine", 0, 0), sim.value("mine", 0, 1), sim.value("all")]).toEqual([3, 3, 6]);
    const ore = run(`print(\`\${minerals(P1)} \${minerals(P2)} \${minerals(P3)} \${minerals(players.Force1)}\`);`, 1, PLAYERS);
    expect(shown(ore)).toEqual(["0 0 0 0"]);
  });

  it("All Players are those in the game; a player who is not has no run", () => {
    const sim = run(`createUnit(CurrentPlayer, units.TerranMarine, 1, ${HOME});`, 1, PLAYERS, `, { owner: AllPlayers }`);
    expect(sim.units.map((u) => u.owner)).toEqual([0, 1, 2]);
    const none = run(`createUnit(CurrentPlayer, units.TerranMarine, 1, ${HOME});`, 1, PLAYERS, `, { owner: P4 }`);
    expect(none.units).toEqual([]);
  });

  it("a group in an action is each of its players, in a condition all of them together", () => {
    const sim = run(`
      createUnit(players.Force1, units.TerranMarine, 2, ${HOME});
      setDeaths(players.Force1, units.TerranMarine, "add", 5);
      setResources(AllPlayers, "set", 50, "gas");
      print(\`\${countUnits(P1, units.TerranMarine)} \${countUnits(players.Force1, units.TerranMarine)} \${countUnits(players.Foes, units.AnyUnit)} \${deaths(P2, units.TerranMarine)} \${deaths(players.Force1, units.TerranMarine)} \${gas(AllPlayers)}\`);`, 1, PLAYERS);
    expect(shown(sim)).toEqual(["2 4 0 5 10 150"]);
  });

  it("a trigger of a force runs once for each of its players", () => {
    const r = compileFile(`trigger(players.Force1, [always()], [createUnit(CurrentPlayer, units.TerranMarine, 1, ${HOME})]);
      trigger(P3, [commandTheLeast(units.TerranMarine)], [displayText("fewest")]);`);
    const world = new Simulation(r.triggers, { strings: r.strings, locations: LOCATIONS, ...PLAYERS }).run(2);
    expect(world.game.units.map((u) => u.owner)).toEqual([0, 1]);
    expect(world.events.filter((e) => e.text === "fewest").map((e) => e.player)).toEqual([2]);
  });

  it("without the map's player settings there is the one player, whom a force means", () => {
    const sim = run(`let mine = 0; mine += 1; createUnit(CurrentPlayer, units.TerranMarine, 1, ${HOME});`, 1, { player: 1 }, `, { owner: players.Force2 }`);
    expect(sim.runs.map((r) => r.player)).toEqual([1]);
    expect(sim.units.map((u) => u.owner)).toEqual([1]);
  });
});
