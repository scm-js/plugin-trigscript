/**
 * Players and locations out of variables (step 1): in an action's fields, in what a loop over units and a pick look
 * for, what is refused, and the numbers that are neither. The lifted game's side is `probes/game-ask-values.ts`.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { ProgramSimulation, type SimUnitInit } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import type { Stmt } from "../compiler/ir";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();
const MARINE = 0, ZERGLING = 37;
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
const PRE = "let p: Player = P1; let l: Location = 1 as Location; let n = 0;";
const errors = (body: string) => compile(`program(() => {\n${PRE}\n${body}\n});`).diagnostics.map((d) => d.message);
const WORLD: SimUnitInit[] = [
  { type: MARINE, owner: 0, x: 100, y: 100, hp: 40 },
  { type: MARINE, owner: 0, x: 500, y: 100, hp: 25 },
  { type: ZERGLING, owner: 1, x: 120, y: 110, hp: 35 },
  { type: ZERGLING, owner: 1, x: 900, y: 900, hp: 30 },
];
const LOCATIONS = { 1: { left: 0, top: 0, right: 256, bottom: 256 }, 2: { left: 480, top: 80, right: 520, bottom: 120 } };
/** The script in the simulator, once it has built into a map of our own too. */
function run(body: string, top = "", frames = 1) {
  const r = compile(`${top}\nprogram(() => {\n${PRE}\n${body}\n});`);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  return new ProgramSimulation(r.ir, { strings: r.strings, units: WORLD, locations: LOCATIONS }).run(frames);
}

describe("an action's player and location", () => {
  it("are fields of the action, with the numbers they may be", () => {
    const r = compile(`program(() => { ${PRE} createUnit(p, units.TerranMarine, 1, l); });`);
    expect(r.diagnostics).toEqual([]);
    const action = (r.ir[0].body as Stmt[]).at(-1) as Extract<Stmt, { kind: "action" }>;
    expect(action.variables!.map((v) => [v.field, v.among])).toEqual([["player", [0, 26]], ["location", [1, 255]]]);
  });
  it("are worked out in the order they are written, and once", () => {
    const sim = run("const next = (k: number) => { n = n * 10 + k; return k; }; giveUnits(next(0) as Player, next(1) as Player, units.TerranMarine, next(1), next(1) as Location);");
    expect(sim.value("n")).toBe(111);
    expect(sim.units.filter((u) => u.type === MARINE).map((u) => u.owner)).toEqual([1, 0]);
  });
  it("that are none of the game's: the action is not done, and what it works out still is", () => {
    const sim = run("n = -1; setResources(n as Player, 'add', 50, 'ore'); setResources(27 + n * 0 as Player, 'add', 50, 'ore'); createUnit(p, units.TerranMarine, 1, (n = 300) as Location);");
    expect(sim.value("n")).toBe(300);
    expect(sim.units.length).toBe(4);
    expect(sim.faults.map((f) => f.message.split(",")[0])).toEqual(["The player here is -1", "The player here is 27", "The location here is 300"]);
  });
  it("nor is player 12, whose deaths would be the first player's of the next unit type", () => {
    const sim = run("for (n = 12; n > 0; n -= 6) setResources(n as Player, 'add', 50, 'ore');");
    expect(sim.faults.map((f) => f.message.split(",")[0])).toEqual(["The player here is 12"]);
  });
  it("known at the call are written in place, by way of a const of the function's too", () => {
    const calls = (top: string, body: string) => compile(`${top}\nprogram(() => { ${PRE} ${body} });`).ir[0].functions?.length ?? 0;
    const spots = "const SPOTS = [1 as Location, 2 as Location];";
    expect(calls(`${spots} function wave(i: number, k: number) { const at = SPOTS[i]; const who = (i % 2) as Player; createUnit(who, units.TerranMarine, k, at); }`, "wave(0, n); wave(1, n); wave(0, n);")).toBe(0);
    expect(calls(`${spots} function wave(i: number, k: number) { const at = SPOTS[i]; createUnit(P1, units.TerranMarine, k, at); }`, "wave(n, n); wave(n, 1); wave(n, n);")).toBe(1);
  });
  it("of a function that calls itself: written in place where a call of itself cannot keep what it holds", () => {
    const top = `function pairs(q: Player, k: number): number { let c = 0; for (const u of unitsOf(q)) { c++; if (k > 0) c += pairs(P2, k - 1); } return c; }
      function count(q: Player, k: number): number { let c = 0; for (const u of unitsOf(q)) c++; if (k > 0) c += count(P2, k - 1); return c; }`;
    expect(run("n = pairs(P1, 1) * 10 + count(P1, 2);", top).value("n")).toBe(66);
  });
  it("of two functions that call each other", () => {
    const top = "function A(q: Player, k: number): void { setResources(q, 'add', 1, 'ore'); if (k > 0) { B(k - 1); B(k - 2); } } function B(k: number): void { if (k < 0) return; A(P1, k); }";
    expect(run("n = 4; A(P1, n); A(P2, n - 1); n = minerals(P1) * 100 + minerals(P2);", top).value("n")).toBe(1801);
  });
  it("a fraction is said to be one", () => {
    expect(errors("let f: fixed = 1.5; createUnit(f as unknown as Player, units.TerranMarine, 1, l);")[0]).toContain("fraction");
  });
});

describe("what a loop and a pick look for", () => {
  it("is taken as the loop starts", () => {
    expect(run("for (const u of unitsOf(p)) { n += u.hp; p = P2; l = 2 as Location; }").value("n")).toBe(65);
    expect(run("for (const u of unitsAt(l, { type: units.TerranMarine })) { n += u.hp; l = 2 as Location; }").value("n")).toBe(40);
  });
  it("in every form a query takes", () => {
    const owner = "p = P2;";
    expect(run(`${owner} n = unitsOf(p).reduce((s, u) => s + u.hp, 0);`).value("n")).toBe(65);
    expect(run(`${owner} unitsOf(p).forEach((u) => { n += u.hp; });`).value("n")).toBe(65);
    expect(run(`${owner} const some = unitsOf(p).filter((u) => u.hp > 32); n = some.length;`).value("n")).toBe(1);
    expect(run(`${owner} const owner = p; for (const u of allUnits({ owner, at: l })) n += u.hp;`).value("n")).toBe(35);
    expect(run(`${owner} const u = first(unitsAt(l, { owner: p })); if (u) n = u.hp;`).value("n")).toBe(35);
    expect(run(`${owner} n = first({ owner: p, at: l })!.hp; if (randomUnit({ owner: p, at: l })) n += 100;`).value("n")).toBe(135);
    expect(run("l = 2 as Location; const u = nearest(units.TerranMarine, l); if (u) n = u.hp;").value("n")).toBe(25);
    expect(run("for (const u of unitsOf(p)) for (const v of unitsAt(l, { type: units.ZergZergling })) n += v.hp;").value("n")).toBe(70);
    expect(run("const u = unitsAt(l).find((x) => x.owner !== p); if (u) for (const v of unitsOf(u.owner)) n += v.hp;").value("n")).toBe(65);
  });
  it("0 and Anywhere are everywhere, and CurrentPlayer is who the program runs for", () => {
    expect(run("l = 0 as Location; for (const u of unitsAt(l)) n++; l = locations.Anywhere; for (const u of unitsAt(l)) n += 10;").value("n")).toBe(44);
    expect(run("p = CurrentPlayer; for (const u of unitsOf(p)) n += u.hp;").value("n")).toBe(65);
  });
  it("a number that is neither matches no unit, and the simulator says so", () => {
    const sim = run("p = 12 as Player; for (const u of unitsOf(p)) n++; l = 256 as Location; if (first({ at: l })) n++; l = 0 as Location; if (nearest(units.TerranMarine, l)) n++;");
    expect(sim.value("n")).toBe(0);
    expect(sim.faults.map((f) => f.message.split(",")[0])).toEqual(["The player here is 12", "The location here is 256", "The location here is 0"]);
  });
  it("a call that comes back into its function, among what is looked for", () => {
    const top = "function who(k: number): number { if (k <= 0) return 0; return first({ owner: who(k - 1) as Player })!.owner + 1; }";
    expect(run("n = who(2);", top).value("n")).toBe(2);
  });
  it("a function called among it has its own fractions and unsigned numbers", () => {
    const top = "function half(k: number): Player { let x = k * 0.5; x = x * 0.7; return Math.floor(x) as Player; } function rich(k: number): Player { let gold: u32 = 4000000000; if (gold > 5) k = 1; return k as Player; }";
    expect(run("n = 3; let m = 0; for (const u of unitsOf(half(n))) m += u.hp; for (const u of unitsOf(rich(n))) m += 100; n = m;", top).value("n")).toBe(265);
  });
  it("is worked out once for a field and what stands in when there is no unit", () => {
    expect(run("const hp = first({ owner: (n++) as Player })?.hp ?? 7; const none = first({ owner: (n++) as Player, at: l, type: units.TerranMarine })?.hp ?? 7; n = n * 1000 + hp * 10 + none;").value("n")).toBe(2407);
  });
  it("a value only this computer knows is refused", () => {
    expect(errors("for (const u of unitsAt((local.mouse.x > 3 ? 1 : 2) as Location)) u.kill();").join()).toContain("Local");
    expect(errors("const u = first({ owner: (local.mouse.x > 3 ? 0 : 1) as Player }); if (u) u.kill();").join()).toContain("Local");
  });
  it("what must be known still is, and is said once", () => {
    expect(errors("let t: UnitType = units.TerranMarine; for (const u of unitsOf(p, { type: t })) u.kill();")).toEqual([expect.stringContaining("A unit filter's type must be known")]);
    expect(errors("let t: UnitType = units.TerranMarine; unitsOf(p, { type: t }).forEach((u) => u.kill());")).toEqual([expect.stringContaining("A unit filter's type must be known")]);
    expect(errors("unitsOf(p);")).toEqual([expect.stringContaining("does nothing on its own")]);
    expect(errors("first({ owner: p });")).toEqual([expect.stringContaining("does nothing on its own")]);
    expect(errors("for (const u of unitsOf(p, { type: 70000 as UnitType })) u.kill();")).toEqual([expect.stringContaining("there is no unit type 70000")]);
  });
});
