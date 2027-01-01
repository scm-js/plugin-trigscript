/**
 * What TypeScript takes and refuses of the names a script starts from: a player, a unit type and a location are not one number each
 * for good, a condition with its comparison is a boolean where a program asks it, and a location is no count. What compiles is run in
 * the simulator and on a map of our own, which must print the same.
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

const IS = "switchIs(switches.Switch1, \"cleared\")", NOT = "switchIs(switches.Switch1, \"set\")";

describe("a condition with its comparison, in a program", () => {
  it("is a boolean: kept, given to a function, given back by one, in a list, a field and shared()", () => {
    expect(run(`let b: boolean = ${IS}; print(\`1 \${b}\`); b = ${NOT}; print(\`1 \${b}\`);
      function inner(): boolean { return ${IS}; } if (inner()) print("2"); if (at(P1)) print("3"); if (!said(1)) print("4 wrong"); const show = (x: boolean) => print(x ? "5 yes" : "5 no"); show(${IS}); show(said(1));
      const list: boolean[] = [${IS}]; list.push(${NOT}); print(\`6 \${list[0]} \${list[1]}\`); const door = new Door(); print(\`7 \${door.open} \${door.shut()}\`); open = ${IS}; print(\`8 \${open}\`);
      print(\`9 \${${IS} === true} \${${NOT} || ${IS}} \${!${IS}}\`); switch (${IS}) { case true: print("10"); }`,
    `const at = (p: Player) => bring(p, units.TerranCivilian, locations.Shop, ">=", 0); function said(n: number): boolean { return ${IS}; } class Door { open: boolean = ${IS}; shut() { return ${NOT}; } } let open = shared(false);`))
      .toEqual(["1 true", "1 false", "2", "3", "5 yes", "5 yes", "6 true false", "7 true false", "8 true", "9 true true false", "10"]);
  });

  it("is what it says at the call where a function takes a boolean, and asked in the function where it takes a condition", () => {
    expect(run(`print(\`\${kept(${IS})} \${kept(${IS})}\`); setSwitch(switches.Switch1, "clear"); print(\`\${asked(${IS})}\`); setSwitch(switches.Switch1, "clear"); const g = (b?: boolean) => { setSwitch(switches.Switch1, "set"); print(b === undefined ? "none" : \`\${b}\`); }; g(${IS}); g(); g(false);`,
      `function kept(b: boolean) { setSwitch(switches.Switch1, "set"); return b; } function asked(c: Condition): boolean { setSwitch(switches.Switch1, "set"); return c; }`)).toEqual(["true false", "false", "true", "none", "false"]);
  });

  it("is waited for in a function, two of them too", () => {
    expect(run(`await until(() => ${NOT} || ${IS}); print("a"); await until(() => { if (${NOT}) return false; return ${IS}; }); print("b"); await until(${IS}); print("c");`)).toEqual(["a", "b", "c"]);
  });

  it("is true or false in a text", () => {
    expect(run(`const open = ${IS}; print(\`open: \${open} \${${NOT}}\`); print("shut: " + ${NOT});`)).toEqual(["open: true false", "shut: false"]);
  });

  it("is what it said where a boolean keeps it, and asked again where a const has the condition itself", () => {
    expect(run(`const was: boolean = ${IS}, is = ${IS}; let had = ${IS}; const both = ${IS} && switchIs(switches.Switch2, "cleared"); setSwitch(switches.Switch1, "set"); await nextFrame(); print(\`\${was} \${had}\`); if (is) print("is"); if (both) print("both");`)).toEqual(["true true"]);
  });

  it("is asked in the game by a list's every(), and by a function at the top of a file that only programs call", () => {
    expect(run(`if ([${NOT}, ${IS}].every((c) => c)) print("every"); if ([${NOT}, ${IS}].some((c) => c)) print("some"); if (two(${NOT}, ${IS})) print("two"); print(\`\${pick(P1)} \${given()} \${given(${NOT})}\`);`,
      `const OPEN = ${IS}; const two = (a: Condition, b: Condition) => a && b; function pick(p: Player) { if (!OPEN) return 1; if (bring(p, units.AnyUnit, locations.Shop, ">=", 0)) return 2; return 3; } const given = (c?: Condition) => c !== undefined ? "one" : "none";`))
      .toEqual(["some", "2 none one"]);
  });

  it("is what a list goes by when the function it is asked with gives one, by its name or written out", () => {
    expect(run("print(`${DOORS.some(open)} ${DOORS.every(shut)} ${DOORS.filter(shut).length} ${DOORS.find(open) === undefined} ${any()}`); print(`${DOORS.some((s) => switchIs(s, \"set\"))} ${DOORS.filter((s) => switchIs(s, \"cleared\")).length} ${DOORS.findIndex((s) => switchIs(s, \"cleared\"))}`); if (DOORS.map(shut).every((c) => c)) print(\"all\");",
      "const DOORS = [switches.Switch1, switches.Switch2], open = (s: Switch) => switchIs(s, \"set\"), shut = (s: Switch) => switchIs(s, \"cleared\"), any = () => DOORS.some(open);"))
      .toEqual(["false true 2 true false", "false 2 0", "all"]);
  });
});

describe("a condition outside the programs", () => {
  const SAID = /is a condition — a value the game tests, not a boolean\./;
  it("is no boolean, by whichever way it comes to be tested", () => {
    for (const s of [`const c = ${IS}; if (c) trigger(P1, [c], [victory()]);`, `const c: boolean = ${IS}; if (c) trigger(P1, [always()], [victory()]);`, `const f = (): boolean => ${IS}; if (f()) trigger(P1, [always()], [victory()]);`,
      `const f = () => ${IS}; if (f()) trigger(P1, [always()], [victory()]);`, `function g(p: Player) { if (bring(p, units.Men, locations.Shop, ">=", 1)) return 1; return 2; } const h = () => g(P1); const N = h();`,
      `const isOn = ${IS} === true;`, `trigger(P1, [${IS} || always()], [victory()]);`]) expect(refused(s)[0], s).toMatch(SAID);
  });
  it("is asked by a function in another file that only programs call, and is none there when the script itself calls it", () => {
    const files = (main: string) => compileScript(ts, { "main.ts": main, "doors.ts": `export function open(): boolean { return ${IS}; } export const both = (p: Player) => open() && bring(p, units.AnyUnit, locations.Shop, ">=", 0); export const some = () => { if (${NOT}) return 1; return 2; };` }, NAMES, { lib: LIB, own: OWN }).diagnostics.map((d) => `${d.file} ${d.message}`);
    const from = "import { open, both, some } from \"./doors\";";
    expect(files(`${from} program(() => { if (open() && both(P1)) print(\`\${some()}\`); }, { owner: P1 });`)).toEqual([]);
    expect(files(`${from} const N = some(); program(() => { print(\`\${N}\`); }, { owner: P1 });`)[0]).toMatch(SAID);
    expect(files("import * as D from \"./doors\"; program(() => { if (D.open()) print(\"open\"); }, { owner: P1 });")).toEqual(["main.ts D.open() asks what only the game can answer (whether a condition holds, or a player is CurrentPlayer), and a program runs such a function when it calls it by its name. Import it by name (import { open } from …) and call open(…)."]);
  });
  it("is one in a trigger's list, behind a constant that says whether it is there too, and a read compared is none", () => {
    expect(refused(`const HARD: boolean = true; const both = (p: Player) => [bring(p, units.Men, locations.Shop, ">=", 1), ${IS}]; trigger(P1, [HARD && ${IS}, both(P1)], [HARD && victory()]);`)).toEqual([]);
    expect(refused("trigger(P1, [countUnits(P1, units.Men) >= 3], [victory()]);")[0]).toMatch(/^1: This is a yes or no worked out in a program, which a trigger cannot do\. Write one of the game's conditions here/);
  });
});
