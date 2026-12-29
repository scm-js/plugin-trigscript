/**
 * What TypeScript takes and refuses of the names a script starts from: a player, a unit type and a location are not one number each
 * for good, and a location is no count. What compiles is run in the simulator and on a map of our own, which must print the same.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { scriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), CHK = scenario(), FRAMES = 24;
const NAMES = scriptNames({ locations: ["Base", "Shop"].map((name, index) => ({ index, name })), switchNames: [], sounds: [] });
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
const refused = (source: string) => compile(source).diagnostics.map((d) => `${d.line}: ${d.message}`);

/** What a script prints, the same in the simulator and on the built map. */
function printed(source: string): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`), source).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
  expect(sim.faults).toEqual([]);
  const lines = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const built = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text), source).toEqual(lines);
  return lines;
}
/** The same of a program's body. */
const run = (body: string, top = "", owner = "P1") => printed(`${top}\nprogram(async () => { ${body} }, { owner: ${owner} });`);

describe("a name of the map's tables", () => {
  it("starts a variable that may be given another", () => {
    expect(run(`let leader = P1; leader = P2; let kind = units.TerranMarine; kind = units.TerranFirebat; let spot = locations.Base; spot = locations.Shop;
      let r = races.Zerg; r = races.Terran; let s = switches.Switch1; s = switches.Switch4; let o = orders.Die; o = orders.Move;
      print(\`\${leader === P2} \${kind === units.TerranFirebat} \${spot === locations.Shop} \${r === races.Terran} \${s === switches.Switch4} \${o === orders.Move}\`);`))
      .toEqual(["true true true true true true"]);
  });

  it("starts a list, a Set and a Map that take others", () => {
    expect(run(`const queue = [units.TerranMarine]; queue.push(units.TerranFirebat); let last = P1; const turn = [P1, P2, P3]; let i = 1; i++; last = turn[i];
      print(\`\${queue.length} \${queue[1] === units.TerranFirebat} \${last === P3} \${TEAM.has(P3)} \${PAY.get(units.TerranVulture) ?? 0} \${PAY.get(queue[0]) ?? 0}\`);`,
    "const TEAM = new Set([P1, P2]), PAY = new Map([[units.TerranVulture, 5], [units.TerranMarine, 7]]);")).toEqual(["2 true true false 5 7"]);
  });

  it("is a parameter's default that a call may leave to another, in an arrow and a function of the program's", () => {
    const body = "print(p === P2 ? \"two\" : \"one\"); print(`${n}`);";
    for (const fn of [`const pay = (p = P1, n = COST) => { ${body} };`, `function pay(p = P1, n = COST) { ${body} }`])
      expect(run(`${fn} pay(P2, 3); pay();`, "const COST = 4 + 5;")).toEqual(["two", "3", "one", "9"]);
  });

  it("is still of its own kind", () => {
    expect(refused("let leader = P1; leader = units.TerranMarine;")).toEqual(["1: Type 'UnitType' is not assignable to type 'Player'.\n  Type 'UnitType' is not assignable to type 'Brand<\"player\">'.\n    Types of property '__kind' are incompatible.\n      Type '\"unit\" | undefined' is not assignable to type '\"player\" | undefined'.\n        Type '\"unit\"' is not assignable to type '\"player\"'."]);
    expect(refused("program(() => { const u = first({ owner: P1 }); if (u) { let was = u; was = units.TerranMarine; } });")[0]).toContain("Unit is a unit on the map");
  });

  it("is one of the action's three orders or none of them", () => {
    const order = (o: string) => refused(`trigger(P1, [always()], [order(P1, units.TerranMarine, locations.Base, locations.Shop, ${o})]);`);
    for (const o of ["orders.Move", "orders.Patrol", "orders.AttackMove", "\"move\"", "0"]) expect(order(o)).toEqual([]);
    expect(order("orders.Die").join()).toContain("not assignable to parameter of type 'OrderKind | OrderOfAction'");
    expect(refused("program(() => { for (const u of unitsOf(P1)) order(P1, units.TerranMarine, locations.Base, locations.Shop, u.orderId); });").join()).toContain("not assignable");
  });
});

describe("a count", () => {
  it("is no location, unit type or player", () => {
    const say = (what: string) => `1: This is a ${what}, and what goes here is how many units: a number, or "All". Are the arguments in another order?`;
    expect(refused("program(() => { createUnit(P1, units.TerranMarine, locations.Base, 5); });")).toEqual([say("location")]);
    expect(refused("program(() => { killUnitAt(P1, units.TerranMarine, locations.Base, 3); });")).toEqual([say("location")]);
    expect(refused("trigger(P1, [always()], [createUnit(P1, 5, units.ZergZergling, locations.Base)]);")).toEqual([say("unit type")]);
    expect(refused("trigger(P1, [always()], [giveUnits(P1, units.TerranMarine, locations.Base, 1, P2)]);")[0]).toContain("not assignable");
  });

  it("is any number a script or a program has", () => {
    expect(refused(`const cfg: Record<string, number> = { a: 3 }; const each = (n: number, all: Count) => { createUnit(P1, units.ZergZergling, n, locations.Base); killUnitAt(P1, units.ZergZergling, all, locations.Base); };
program(() => { let n = 3, b: u8 = 2, c: u16 = 3, d: u32 = u32(4); for (const k of [n, b, c, d]) createUnit(P1, units.ZergZergling, k, locations.Base); createUnit(P1, units.ZergZergling, b, locations.Base); createUnit(P1, units.ZergZergling, c, locations.Base);
  createUnit(P1, units.ZergZergling, d, locations.Base); createUnit(P1, units.ZergZergling, cfg.a, locations.Base); each(4, 5); each(4, "All"); createUnit(P1, units.ZergZergling, minerals(P1), locations.Base); createUnit(P1, units.ZergZergling, P2 + 1, locations.Base); const one = createUnit(P1, units.ZergZergling, 1, locations.Base); if (one) one.hp = 5; });`)).toEqual([]);
  });
});
