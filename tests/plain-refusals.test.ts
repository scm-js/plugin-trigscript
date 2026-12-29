/**
 * What a script is told where a program cannot take something, in a sentence about that and no more: the filter of an
 * event, a Map in a started function, a cell of the game's tables picked in the game. And what those sentences are no
 * longer said of: `for…of` over the `entries()` of a list the script has, a function that gives back one action or another.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames(), FRAMES = 12;
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);
/** What a script prints, in order, the same in the simulator and on the built map. */
function printed(source: string): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
  expect(sim.faults).toEqual([]);
  const lines = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text)).toEqual(lines);
  return lines;
}
/** The one sentence a call of an event is refused with. */
const event = (call: string) => { const said = errors(`program(async () => { ${call} });`); expect(said).toHaveLength(1); return said[0]; };

describe("the filter of an event", () => {
  it("is of one type and one player: a list is said to be one", () => {
    expect(event("on.killed({ type: [units.TerranMarine, units.TerranGhost] }, (u, by) => { print(\"x\"); });")).toBe("on.killed()'s type takes one unit type, not a list. Leave it out and ask in the function which it is, or write one on.killed() for each.");
    expect(event("on.died({ owner: [P1, P2] }, (u) => { print(\"x\"); });")).toBe("on.died()'s owner takes one player, not a list. Leave it out and ask in the function which it is, or write one on.died() for each.");
    expect(event("on.created([units.TerranMarine], (u) => { u.hp = 1; });")).toMatch(/^on\.created\(\) takes one unit type, not a list\. /);
  });

  it("names a part there is none of, with those there are", () => {
    expect(event("on.killed({ type: units.TerranMarine, killer: P1 }, (u, by) => { print(\"x\"); });")).toBe("on.killed() has no filter \"killer\": it takes by, type, owner and at. Anything else is asked in the function it runs.");
    expect(event("on.morphed({ was: units.TerranMarine }, (u) => { print(\"x\"); });")).toMatch(/^on\.morphed\(\) has no filter "was": it takes type, owner and at\./);
    expect(event("on.died({ by: P1 }, (u) => { print(\"x\"); });")).toMatch(/^on\.died\(\) has no filter "by"/);
  });

  it("says what a part is, where it is given something else", () => {
    expect(event("on.killed({ by: units.TerranMarine }, (u) => { print(\"x\"); });")).toBe("on.killed()'s by takes one player (P1), not a unit type.");
    expect(event("on.order({ order: units.TerranMarine }, (u) => { print(\"x\"); });")).toBe("on.order()'s order takes one order (orders.Move), not a unit type.");
    expect(event("on.created(P1, (u) => { u.hp = 1; });")).toBe("on.created() takes one unit type (units.TerranMarine), not a player. The rest of a filter is written out: { owner: P1 }.");
  });

  it("leaves what is wrong elsewhere in the call to TypeScript, and a right one alone", () => {
    expect(event("on.killed({ type: units.TerranMarine }, (u, by) => { print(\"x\"); }, { most: 3 });")).toMatch(/most/);
    expect(errors("program(async () => { on.killed({ type: units.TerranMarine, owner: P1, at: locations.Anywhere, by: P2 }, (u) => { print(\"x\"); }); on.order(units.TerranMarine, orders.Move, (u) => { print(\"y\"); }); });")).toEqual([]);
  });
});

describe("a cell of the game's tables picked in the game", () => {
  it("is said to need its unit type or weapon named", () => {
    const u = (body: string) => errors(`program(() => { const u = first({ type: units.TerranMarine }); if (u) { ${body} } });`);
    expect(u("stats(stats(u.type).groundWeapon).damage += 1;")).toEqual(["stats() is of a weapon the script names, and which one stats(u.type).groundWeapon is, is known only in the game. Name it, stats(weapons.GaussRifle).damage, or have an if for each it may be."]);
    expect(u("stats(u.type).armor += 1;")).toEqual(["stats() is of a unit type the script names, and which one u.type is, is known only in the game. Name it, stats(units.TerranMarine).armor, or have an if for each it may be."]);
    expect(u("stats(u.type).armor++;")[0]).toMatch(/^stats\(\) is of a unit type the script names/);
  });
});

describe("a Map or a Set in a started function", () => {
  const refused = (source: string) => { const r = compile(source); expect(r.diagnostics).toMatchObject([{ line: 2, message: expect.stringMatching(/is made in an event's handler or in an async function that is started, .*: make it once, outside/) }]); const b = buildOwnMap({ chk: scenario(), compiled: r }); return isRefused(b) ? b.refused : "built"; };
  it("is named by what stops the build", () => {
    const task = (body: string) => refused(`program(async () => { async function t() {\n${body}\nawait nextFrame(); print("x"); }\nstart(t()); start(t()); });`);
    expect(task("const seen = new Map<number, number>(); seen.set(500, 1);")).toBe("the Map seen, made in an event's handler or in an async function that is started, line 2");
    expect(task("const seen = new Set<number>(); seen.add(500);")).toBe("the Set seen, made in an event's handler or in an async function that is started, line 2");
    expect(task("const seen: number[] = []; seen.push(5);")).toBe("an array that grows (seen), made in an event's handler or in an async function that is started, line 2");
  });
});

describe("for…of over what a list of the script's gives", () => {
  const top = "const TOWERS = [{ n: 4, at: [1, 2] }, { n: 5, at: [3] }], PRICE = new Map([[4, 40], [6, 60]]);\n";
  it("takes entries() apart, in a loop inside another too, and a Map's", () => {
    expect(printed(`${top}program(() => { for (const [i, t] of TOWERS.entries()) for (const [j, x] of t.at.entries()) print(\`\${i}\${j}\${x}\`); for (let k = 0; k < 2; k++) for (const [i, { n }] of TOWERS.entries()) print(\`\${k}\${i}\${n}\`); for (const [k, v] of PRICE.entries()) print(\`\${k} \${v}\`); });`))
      .toEqual(["001", "012", "103", "004", "015", "104", "115", "4 40", "6 60"]);
  });
  it("gives every turn of a loop around it the whole list again", () => {
    expect(printed(`${top}program(() => { for (const a of [1, 2]) for (const [i] of TOWERS.entries()) print(\`\${a}\${i}\`); for (const a of [1, 2]) for (const i of TOWERS.keys()) print(\`\${a}\${i}\`); });`))
      .toEqual(["10", "11", "20", "21", "10", "11", "20", "21"]);
  });
  it("goes on after a break and a continue of a loop that takes its turns apart", () => {
    expect(printed(`${top}program(() => { let k = 1; for (const { n } of TOWERS) { if (n == 5) break; print(\`\${n}\`); } for (const [i, t] of TOWERS.entries()) { if (i != k) continue; print(\`\${i} \${t.n}\`); } for (const [i] of [[1], [2], [3]]) { for (const x of [1, 2]) { if (x == 2) break; } switch (i) { case 1: break; default: print(\`\${i}\`); } } print("after"); });`))
      .toEqual(["4", "1 5", "2", "3", "after"]);
  });
});

describe("a function that gives back an action", () => {
  it("does the one its condition picks, and one with a value of the program in it", () => {
    expect(printed("function gain(n: number) { return n > 3 ? setDeaths(P1, units.TerranMarine, \"add\", n) : displayText(\"small\"); }\nprogram(() => { let k = 3; gain(k); k = 5; gain(k); print(`${deaths(P1, units.TerranMarine)}`); });")).toEqual(["small", "5"]);
  });
});
