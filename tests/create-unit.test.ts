/**
 * createUnit() as a value (step 1): the unit it made, or null when there was no room. The lifted game's side, where a
 * crowded spot has no room for most of what is made there, is `probes/game-create-unit.ts`.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { ProgramSimulation } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();
const LOCATIONS = { 1: { left: 0, top: 0, right: 256, bottom: 256 }, 2: { left: 480, top: 80, right: 520, bottom: 120 } };
const TOP = "const A = 1 as Location, B = 2 as Location, M = units.TerranMarine, Z = units.ZergZergling;\n";
const compile = (source: string) => compileScript(ts, { "main.ts": TOP + source }, NAMES, { lib: LIB, own: OWN });
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);
/** What a script prints, and the units there are after a frame; built into a map of our own too. */
function run(source: string, full: number[] = []) {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  const sim = new ProgramSimulation(r.ir, { strings: r.strings, units: [], locations: LOCATIONS });
  for (const l of full) sim.game.full.add(l);
  const result = sim.run(1);
  expect(result.faults).toEqual([]);
  return {
    said: result.events.flatMap((e) => (e.action.type === 9 && e.text !== undefined ? [e.text] : [])),
    units: sim.game.units.filter((u) => u.alive).map((u) => `${u.owner}:${u.type}:${u.hp}`),
  };
}

describe("createUnit() as a value", () => {
  it("is the unit it made", () => {
    const { said, units } = run(`program(() => {
      createUnit(P1, M, 1, A);
      const u = createUnit(P2, M, 1, B); if (u) u.hp = 11;
      print(\`\${u ? u.hp : -1} \${u ? u.owner : -1} \${u ? u.x : -1}\`);
    });`);
    expect(said).toEqual(["11 1 500"]);
    expect(units).toEqual(["0:0:1", "1:0:11"]);
  });
  it("is null when there was no room", () => {
    const src = `program(() => {
      const u = createUnit(P1, M, 1, A), v = createUnit(P1, M, 1, B);
      if (u) print("u"); else print("no u"); if (!v) print("no v"); v?.kill();
      if (createUnit(P1, Z, 1, B)) print("zergling");
    });`;
    expect(run(src).said).toEqual(["u", "zergling"]);
    expect(run(src, [2]).said).toEqual(["u", "no v"]);
  });
  it("takes its player, type and place from variables, each worked out once and in order", () => {
    const { said, units } = run(`program(() => {
      let log = 0; const step = (n: number, v: number) => { log = log * 10 + n; return v; };
      for (let i = 0; i < 2; i++) { const u = createUnit(step(1, i) as Player, i ? M : Z, 1, step(2, i + 1) as Location); if (u) u.hp = 5 + i; }
      print(\`\${log}\`);
    });`);
    expect(said).toEqual(["1212"]);
    expect(units).toEqual(["0:37:5", "1:0:6"]);
  });
  it("comes back from the script's own functions, however they are called", () => {
    const { units } = run(`
      const plain = (p: Player) => createUnit(p, M, 1, A);
      function weak(p: Player) { const u = createUnit(p, M, 1, A); if (u) u.hp = 3; return u; }
      function kept() { const u = createUnit(P3, M, 1, A); return u; }
      function hurt(u: Unit | null, hp: number) { if (u) u.hp = hp; }
      program(() => {
        const a = plain(P1); if (a) a.hp = 1;
        weak(P2); const b = weak(P2); if (b) b.hp = 4;
        kept(); const c = kept(); if (c) c.hp = 5;
        hurt(createUnit(P4, M, 1, A), 6); hurt(plain(P4), 7);
        plain(P5);
      });`);
    expect(units).toEqual(["0:0:1", "1:0:3", "1:0:4", "2:0:1", "2:0:5", "3:0:6", "3:0:7", "4:0:1"]);
  });
  it("goes into a list, a variable set again, a record and a choice", () => {
    const { units } = run(`program(() => {
      const squad: (Unit | null)[] = [createUnit(P1, M, 1, A)]; squad.push(createUnit(P1, M, 1, A));
      let n = 1; for (const u of squad) if (u) u.hp = n++;
      let last: Unit | null = null; for (let i = 0; i < 2; i++) last = createUnit(P2, M, 1, A); if (last) last.hp = 9;
      const duo = { boss: createUnit(P3, M, 1, A), n: 2 }; if (duo.boss) duo.boss.hp = 8;
    });`);
    expect(units).toEqual(["0:0:1", "0:0:2", "1:0:1", "1:0:9", "2:0:8"]);
  });
  it("makes nothing where the program does not get to it", () => {
    expect(run(`program(() => { let n = 0; if (n > 0 && createUnit(P1, M, 1, A)) print("x"); n = 1; if (n > 0 || createUnit(P1, M, 1, A)) print("y"); });`)).toEqual({ said: ["y"], units: [] });
  });
});

describe("createUnit() as an action", () => {
  it("is what it was: a statement, a list's, a trigger's, what an Action is", () => {
    const r = compile(`
      const spare: Action = createUnit(P1, M, 1, A);
      const wave = () => [createUnit(P1, M, 1, A), createUnit(P2, M, 2, A)];
      const one = (): Action => createUnit(P1, M, 1, A);
      function both() { const a = createUnit(P1, M, 1, A); return [a, setResources(P1, "add", 1, "ore")]; }
      trigger(P1, [always()], [spare, wave(), one(), both(), disabled(createUnit(P1, M, 1, A))]);
      program(() => { wave(); one(); both(); spare; [P3, P4].forEach((p) => createUnit(p, M, 1, A)); });`);
    expect(r.diagnostics).toEqual([]);
    expect(r.triggers[0].actions.filter((a) => a.type === 44)).toHaveLength(6);
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, units: [], locations: LOCATIONS });
    sim.run(1);
    expect(sim.game.units.map((u) => u.owner).sort()).toEqual([0, 0, 0, 0, 1, 1, 2, 3]);
  });
  it("gives a unit only where it makes one, for one player", () => {
    expect(errors("program(() => { const u = createUnit(P1, M, 2, A); if (u) u.kill(); });")).toEqual([expect.stringContaining("write a count of 1 here")]);
    expect(errors("program(() => { let n = 2; const u = createUnit(P1, M, n, A); if (u) u.kill(); });")).toEqual([expect.stringContaining("write a count of 1 here")]);
    expect(errors("program(() => { const u = createUnit(AllPlayers, M, 1, A); if (u) u.kill(); });")).toEqual([expect.stringContaining("this is a group")]);
    expect(errors("const kept = createUnit(P1, M, 1, A);\nprogram(() => { kept?.kill(); });")).toEqual([expect.stringContaining("each use of it would make another")]);
    expect(errors("program(() => { const u = createUnit(P1, M, 1, A); u.kill(); });")).toEqual([expect.stringContaining("possibly 'null'")]);
  });
});
