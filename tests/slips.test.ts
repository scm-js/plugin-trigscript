/**
 * What a first script gets wrong and used to be told nothing about, or something else: an action outside every program,
 * a name taken for a yes or no, a thing no text can show, a list of the script's changed by a program, wait() in a
 * program, a word that is nearly right, a file nothing imports. Each with the sentence that says what to write, and
 * beside it the scripts that are right and are told nothing.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { scriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { setCompilerMarkers } from "../monaco";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = scriptNames({ locations: ["Base", "Shop", "Spawn", "Beacon", "Exit"].map((name, index) => ({ index, name })), switchNames: ["Door"] });
const compile = (source: string | Record<string, string>) => compileScript(ts, typeof source === "string" ? { "main.ts": source } : source, NAMES, { lib: LIB, own: OWN });
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);
const program = (body: string) => `program(async () => { ${body} });`;
/** Each script is told what stands beside it, and no more. */
const told = (rows: [source: string, ...said: (string | RegExp)[]][]) => {
  for (const [source, ...said] of rows) expect(errors(source), source).toEqual(said.map((s) => (typeof s === "string" ? s : expect.stringMatching(s))));
};
/** What a script prints, in order, the same in the simulator and on the built map. */
function printed(source: string, frames = 12): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`), source).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, frames, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
  expect(sim.faults).toEqual([]);
  const lines = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, frames).printed.map((p) => p.text), source).toEqual(lines);
  return lines;
}

describe("an action or a condition outside every program", () => {
  it("is said to be run by nothing", () => {
    told([
      ['print("Welcome");', "print() shows its text while the map is played, and out here nothing runs it. Write it inside program(() => { … })."],
      ['createUnit(P1, units.TerranMarine, 1, locations.Spawn);', "createUnit(…) is an action, and out here nothing runs it: it is in no trigger. Put it in a trigger's actions, or write it inside program(() => { … })."],
      ['bring(P1, units.TerranMarine, locations.Beacon, ">=", 1);', "bring(…) is a condition, and out here nothing asks it. Put it in a trigger's conditions, or in an if inside program(() => { … })."],
      ['const DEBUG = true;\nif (DEBUG) print("x");', /^print\(\) shows its text while the map is played/],
      ["for (const p of [P1, P2]) createUnit(p, units.TerranMarine, 1, locations.Spawn);", /^createUnit\(…\) is an action/],
      ['function welcome() { print("hi"); }\nwelcome();', /^welcome\(\) makes something for the game to do, and called out here/],
    ]);
  });

  it("is let be where a trigger, a list or a function has it", () => {
    expect(errors(`
      const acts: Action[] = [];
      function add(a: Action) { acts.push(a); return a; }
      add(displayText("x"));
      acts.push(displayText("y"));
      let last: Action = null; last = displayText("z");
      const table = [1, 2].map((n) => displayText(\`\${n}\`));
      [1, 2].forEach((n) => acts.push(displayText(\`\${n}\`)));
      function setup() { trigger(P1, [always()], [displayText("a")]); program(() => { print("b"); }); }
      setup();
      trigger(P1, [always()], [...acts, ...table, last]);
      on.died((u) => print("d"));
    `)).toEqual([]);
  });
});

describe("a name where a yes or no is asked", () => {
  it("is a number, always the same: what to ask instead", () => {
    told([
      [program('if (switches.Door) print("a");'), 'switches.Door is the switch\'s number, not whether it is set: write switchIs(switches.Door, "set").'],
      [program("await until(() => switches.Door);"), 'switches.Door is the switch\'s number, not whether it is set: write () => switchIs(switches.Door, "set").'],
      [program('if (locations.Beacon) print("a");'), 'locations.Beacon is the location\'s number, not whether something is there: write bring(P1, units.AnyUnit, locations.Beacon, ">=", 1).'],
      [program('let p = P3 as Player; if (p === P1 || P2) print("a");'), "P2 on its own is not compared with anything: it is a number, always the same. Write p === P2."],
      ['on.died((u) => { if (u.type === units.TerranMarine || units.TerranGhost) print("a"); });', "units.TerranGhost on its own is not compared with anything: it is a number, always the same. Write u.type === units.TerranGhost."],
      [program('let n = 3; n++; if (n === 1 || 2) print("x");'), "2 on its own is not compared with anything: write n === 2."],
    ]);
  });

  it("is let be where it is a value, or may be missing", () => {
    expect(errors(`
      const WHO: Player | undefined = P1;
      function f(p?: Player) { return p || P1; }
      program(() => {
        const q = f(); let on = false; on = q === P1 || q === P2;
        if (WHO) print("a");
        if (on || q === P3) print("c");
        if (switchIs(switches.Door, "set") || true) print("d");
      });
    `)).toEqual([]);
  });
});

describe("a text", () => {
  it("does not take what it cannot show", () => {
    told([
      [program("print(`${seconds(3)}`);"), "This is a length of time, which a text cannot show: show the number it was made with."],
      [program("print(`${minerals}`);"), "This is a function, and a text would show its code. Call it: minerals(…)."],
      [program('print(`${displayText("x")}`);'), "This is an action, not a text: write it as a statement of its own."],
      [`const HERO = { hp: 5 };\n${program("print(`${HERO}`);")}`, "This is a record; use one of its fields."],
      [`const A = [{ a: 1 }];\n${program("print(`${A}`);")}`, "This is a list of records: show a field of each."],
    ]);
  });

  it("shows a condition as true or false, as it is then", () => {
    expect(printed(program('let n = 1; n++; print(`${n} ${deaths(P1, units.TerranMarine, "==", 0)}`); const c = deaths(P1, units.TerranMarine, ">=", 1); print(`${c}`); const t = `${c}!`; print(t); print("a" + c);'))).toEqual(["2 true", "false", "false!", "afalse"]);
  });

  it("is told that players count from 0, where a player is shown as his number", () => {
    const hints = (source: string) => { const r = compile(source); expect(r.diagnostics).toEqual([]); return r.hints.map((h) => h.label); };
    expect(hints("on.died((u) => { print(`lost by ${u.owner}`); });")).toEqual(["players count from 0"]);
    expect(hints("on.died((u) => { print(`lost by ${u.owner + 1}`); });")).toEqual([]);
    expect(hints(program("for (const p of [P1, P2]) print(`${name(p)}`); let n = 1; n++; print(`${n}`);"))).toEqual([]);
  });
});

describe("what was made when the script was built", () => {
  it("is not changed by a program: said, with where to make it", () => {
    told([
      ["const queue = [1, 2, 3];\nprogram(() => { let i = 0; while (i < 5) { print(`${queue.shift()}`); i++; } });", "queue was made when the script was built, and a program cannot change it while the map is played: shift() here is not done in the game. Make the list inside the program: const queue = [1, 2, 3];"],
      ["const log = [1, 2, 3];\nprogram(() => { log.push(1); });", /^log was made when the script was built, .* push\(\) here/],
      ["const gold = new Map([[1, 5]]);\nprogram(() => { gold.set(1, 6); });", /Make the Map inside the program: const gold = new Map\(\[\[1, 5\]\]\);$/],
      ["const xs = [3, 1, 2];\non.died((u) => { xs.sort(); });", /^xs was made when the script was built/],
      ["class H { hp = 5; hit() { this.hp--; } }\nconst hero = new H();\nprogram(() => { hero.hit(); });", "hero was made when the script was built, and hit() changes it, which a program cannot. Make it inside the program: const hero = new H();"],
    ]);
  });

  it("may be read, copied, and changed before the programs", () => {
    expect(printed('const xs = [3, 1]; xs.push(2);\nprogram(() => { const ys = [...xs].reverse(), zs = xs.slice().sort(); const own: number[] = []; own.push(4); print(`${ys[0]} ${zs[0]} ${xs[0]} ${own[0]}`); });')).toEqual(["2 1 3 4"]);
  });
});

describe("wait() and the owner", () => {
  it("wait() in a program is refused at its line, with the sleep() to write", () => {
    told([
      [program('displayText("one"); wait(500); displayText("two");'), "wait() is for a trigger: it holds the player's triggers, and a program would run on past it. In a program write sleep(seconds(0.5))."],
      [program("let n = 3; n++; wait(n);"), /In a program write sleep\(seconds\(1\)\)\.$/],
    ]);
    expect(errors('trigger(P1, [always()], [displayText("a"), wait(500)]);')).toEqual([]);
  });

  it("Player 9 runs no program", () => {
    told([['program(() => { print("a"); }, { owner: P9 });', /^program: Player 9 runs no program: the owner is one of P1 … P8, AllPlayers or a force\./]]);
  });
});

describe("a word that is nearly right", () => {
  it("is told the one the library has", () => {
    told([
      [program('setResources(P1, "add", 50, "minerals");'), 'setResources() takes "ore", "gas" or "oreAndGas" here, not "minerals". Write "ore".'],
      [program("await sleep(5);"), "sleep() takes a length of time: write seconds(5) or frames(5)."],
      [program("let n = 3; n++; print(n);"), "print() takes a text: write `${n}`."],
      [program("createUnit(P1, units.Marine, 1, locations.Bace);"), "There is no units.Marine. Write units.TerranMarine or units.JimRaynorMarine.", "There is no locations.Bace. Write locations.Base."],
      [program('createUnit(P1, "Terran Marine", 1, "Spawn");'), "createUnit() takes a unit type here, not a text: write units.TerranMarine."],
      [program("const u = first({ owner: P1 }); u.kill();"), "u may be no unit at all: ask first, if (u) { … }."],
      [program("const u = first({ owner: P1 }); if (u) { u.health = 5; }"), "A unit has no health. Write u.hp."],
      [program('every(10, () => { print("a"); });'), 'every is in the standard library: write import { every } from "trigscript/timers"; at the top of the file.'],
      [program('print("a", P1);'), "print() takes who sees the text as an option: write print(…, { to: P1 })."],
    ]);
  });
});

describe("a file nothing imports", () => {
  const files = { "main.ts": 'program(() => { print("main"); });', "waves.ts": 'trigger(P1, [always()], [displayText("x")]);\nprogram(() => { print("wave"); });' };
  it("is said not to be in the map", () => {
    const r = compile(files);
    expect(r.diagnostics).toEqual([]);
    expect(r.hints).toEqual([{ file: "waves.ts", line: 1, label: "not in the map", note: 'Nothing imports waves.ts, so its trigger() and program() are not in the map. Write import "./waves"; at the top of main.ts.' }]);
  });

  it("is said not to run where another file has only its types, or does not run itself", () => {
    const waves = 'export interface Wave { n: number }\nprogram(() => { print("wave"); });', notes = (source: Record<string, string>) => { const r = compile(source); expect(r.diagnostics).toEqual([]); return r.hints.map((h) => h.note); };
    expect(notes({ "main.ts": 'import type { Wave } from "./waves";\nconst w: Wave = { n: 1 };\nprogram(() => { print(`${w.n}`); });', "waves.ts": waves }))
      .toEqual(['main.ts uses only types from waves.ts, which does not run it, so its program() is not in the map: write import "./waves"; at the top of main.ts too.']);
    expect(notes({ "main.ts": files["main.ts"], "waves.ts": waves, "boss.ts": 'import "./waves";' })).toEqual(['Nothing that runs imports waves.ts, so its program() is not in the map. Write import "./waves"; at the top of main.ts.']);
  });

  it("is let be when it is imported, holds nothing for the map, or is a test", () => {
    expect(compile({ ...files, "main.ts": `import "./waves";\n${files["main.ts"]}` }).hints).toEqual([]);
    expect(compile({ "main.ts": files["main.ts"], "util.ts": "export const add = (a: number, b: number) => a + b;", "main.test.ts": 'import { test } from "trigscript";\ntest("x", (sim) => { sim.frames(1); });' }).hints).toEqual([]);
  });
});

describe("a variable with no first value", () => {
  it("is there once it is given one", () => {
    expect(printed(program('let n: number, t: string, ok: boolean; if (random(1) === 0) { n = 5; t = "a"; ok = true; } else { n = 6; t = "b"; ok = false; } n++; print(`${n}${t}${ok}`);'))).toEqual(["6atrue"]);
    expect(printed(program("for (let i = 0; i < 3; i++) { let k: number; k = i * 2; k++; print(`${k}`); } let f: number; f = 0.5; print(`${f * 3}`);"))).toEqual(["1", "3", "5", "1.5"]);
    expect(printed(program("const fs: (() => void)[] = []; for (let i = 0; i < 3; i++) { let n: number; n = i * 2; fs.push(() => { n++; print(`${n}`); }); } fs[0](); fs[0](); fs[2]();"))).toEqual(["1", "2", "5"]);
  });

  it("holds a player as one that starts as somebody does", () => {
    const body = (start: string) => `program(() => { let who: Player${start}; who = P1; if (who === CurrentPlayer) print("one"); const q: Player[] = []; q.push(P1); let n: Player${start}; n = q[0]; if (n === CurrentPlayer) print("q"); n = q[4]; if (n === CurrentPlayer) print("nobody"); }, { owner: [P1, P2] });`;
    expect(printed(body(""))).toEqual(printed(body(" = P2")));
  });

  it("needs it where that is what makes it, and nothing more is said where it is used", () => {
    told([
      [program("let xs: number[]; xs = [1]; xs.push(2); print(`${xs.length}`);"), "xs needs what it starts with: let xs: number[] = [];"],
      [`class E { hp = 5; }\n${program("let e: E; e = new E(); e.hp--; print(`${e.hp}`);")}`, "e needs what it starts with: let e = new E(…);"],
      [program("let r: { a: number; b: number }; r = { a: 1, b: 2 }; print(`${r.a}`); r.a++;"), "r needs what it starts with: let r = { a: …, b: … };"],
      // (A fault of its own beside it is said.)
      [program("let m: Map<number, number>; m = new Map(); const u = createUnit(P1, units.TerranMarine, 1, locations.Base); print(`${u}`);"), "m needs what it starts with: let m = new Map<number, number>();", /^u is a unit; use one of its fields/],
    ]);
  });
});

describe("a variable where the game needs a value the script has", () => {
  it("is told what to write for a player, a location, a unit type", () => {
    told([
      [`const PATH = [locations.Base, locations.Exit];\n${program('const u = first({ owner: P1 }); let i = 0; while (i < 2) { u?.order("move", PATH[i]); i++; await sleep(seconds(1)); }')}`, "The location to go to must be known when the script is built, but i is a variable of the program. Go through the list with a counter, with at in the place of PATH[i]: let n = 0; for (const at of PATH) { if (n === i) …; n++; }"],
      ["on.created((u) => { print(`${name(u.owner)} made a unit`); });", "A call's arguments must be known when the script is built, but u is a variable of the program. Write the line for each player it may be, with p in the place of u.owner: for (const p of [P1, P2]) if (p === u.owner) …"],
      ['on.died((u) => { print("you lost one", { to: u.owner }); });', /^print\(\)'s options must be known .* for \(const p of \[P1, P2\]\) if \(p === u\.owner\) …$/],
      [`const CP = [locations.Base, locations.Exit];\n${program('let next = 0; next++; if (bring(P1, units.TerranVulture, CP[next], ">=", 1)) print("x");')}`, /^bring\(\)'s location must be known when the script is built, but next is a variable .* first\(\{ owner: P1, at: CP\[next\] \}\) takes any location\.$/],
      [program('let n = 2; n++; if (bring(P1, units.TerranVulture, locations.Base, ">=", n)) print("x");'), /^A condition's amount is known when the script is built\. /],
      [program("let t: UnitType = units.TerranMarine; if (random()) t = units.TerranGhost; for (const u of unitsOf(P1, { type: t })) u.kill();"), /^A unit filter's type must be known .* if \(t === units\.…\) …$/],
      ["on.created((u) => { if (deaths(u.owner, units.TerranMarine, \">=\", 3)) print(\"y\"); });", /^deaths\(\)'s player must be known/],
    ]);
  });

  it("and for a technology", () => {
    const cast = (line: string) => program(`const c = first({ owner: P1 }), t = first({ owner: P2 }); let n = 0; n++; if (c && t) { ${line} }`);
    told([
      [cast("let q: Tech = techs.Plague; if (n > 1) q = techs.Ensnare; c.cast(q, t);"), "The technology to cast must be known when the script is built, but q is a variable of the program. Write the line once for each technology it may be, each in an if: if (q === techs.…) …"],
      [cast("c.cast(n > 1 ? techs.Plague : techs.Ensnare, t);"), "The technology to cast must be known when the script is built, but n is a variable of the program. Write an if with the line in both of its branches: if (n > 1) … (with techs.Plague) else … (with techs.Ensnare)"],
      [cast("const both = [techs.Plague, techs.Ensnare]; c.cast(both[n], t);"), "The technology to cast must be known when the script is built, but n is a variable of the program. Go through the list with a counter, with tech in the place of both[n]: let count = 0; for (const tech of both) { if (count === n) …; count++; }"],
      [cast("c.cast(techs.Plague, n > 1 ? locations.Base : locations.Exit);"), /^The location to cast it at must be known .* if \(n > 1\) … \(with locations\.Base\) else … \(with locations\.Exit\)$/],
      // (And what is advised.)
      [cast("const both = [techs.Plague, techs.Ensnare]; let count = 0; for (const tech of both) { if (count === n) c.cast(tech, t); count++; } let q: Tech = techs.Plague; if (n > 1) q = techs.Ensnare; if (q === techs.Ensnare) c.cast(techs.Ensnare, t);")],
    ]);
  });

  it("and what is advised compiles", () => {
    expect(errors(`
      const PATH = [locations.Base, locations.Exit];
      program(async () => {
        const u = first({ owner: P1 }); let i = 0;
        while (i < 2) { let n = 0; for (const at of PATH) { if (n === i) u?.order("move", at); n++; } if (first({ owner: P1, at: PATH[i] })) print("there"); i++; await sleep(seconds(1)); }
      });
      on.created((u) => { for (const p of [P1, P2]) if (p === u.owner) print(\`\${name(p)} made a unit\`, { to: p }); });
    `)).toEqual([]);
  });

  it("names the function of JavaScript's that a program has not got", () => {
    told([
      [program("let n = 1.5; n += 1; print(n.toFixed(2));"), "n.toFixed() cannot be used on a variable of the program. A text shows a number with its decimals: `${n}`."],
      [program("let h = { a: 1 }; h.a++; print(JSON.stringify(h));"), /^JSON\.stringify\(\) cannot be used on a variable of the program\. /],
      [program('let s = "a"; s += "b"; if (s.localeCompare("b") < 0) print("x");'), /^s\.localeCompare\(\) .*: s === "b"\.$/],
    ]);
    expect(printed(program('const n = 1.5; print(n.toFixed(2)); print(JSON.stringify({ a: 1 }));'))).toEqual(["1.50", '{"a":1}']);
  });

  it("is said at the line it is at, and not at the call of the function that line is in", () => {
    const calc = "function calc(u: Unit) { return minerals(u.owner) + 1; }\nfunction twice(n: number) { return n * 2; }\n";
    const r = compile(`${calc}${program("const u = first({ owner: P1 }); if (!u) return; const x = twice(calc(u)); print(`${x}`);")}`);
    expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([expect.stringMatching(/^1: What to read must be known when the script is built, but u is a variable of the program\. .*u\.owner/)]);
  });
});

describe("a library's function", () => {
  const timers = (body: string) => `import { every, after, Cooldown, Countdown, now } from "trigscript/timers";\n${program(body)}`;
  it("hands its function more than it takes, as JavaScript does", () => {
    expect(printed(timers('let k = 0; every(3, () => k++, 3); every(4, async () => { print("a"); await nextFrame(); }, 2); await sleep(frames(10)); print(`${k}`);'))).toEqual(["a", "a", "3"]);
    // What is handed over is worked out all the same, in its order.
    expect(printed(`function side(n: number) { print(\`s\${n}\`); return n; }\nfunction run(f: (a: number, b: number) => number) { return f(side(1), side(2)); }\n${program("let k = 7; k++; print(`${run(() => k)}`); print(`${run((a) => a)}`);")}`)).toEqual(["s1", "s2", "8", "s1", "s2", "1"]);
  });

  it("does what a function kept as a value works out, though nobody takes what that gives", () => {
    expect(printed(program("let k = 0; const fs: (() => void)[] = [() => k++, () => { k += 10; }, () => k += 100]; for (const f of fs) f(); print(`${k}`);"))).toEqual(["111"]);
    expect(printed(program("let k = 0; function nm() { k++; return `a${k}`; } function un() { k += 50; return first(); } const fs: (() => void)[] = [() => nm(), () => un(), () => k > 90 || (k = 7) > 1, () => k--]; for (const f of fs) f(); print(`${k}`);"))).toEqual(["6"]);
    expect(printed(timers("let k = 0; after(2, () => k++); every(3, (n) => k += n * 10, 2); await sleep(frames(9)); print(`${k}`);"))).toEqual(["31"]);
  });

  it("takes a time as seconds() or as frames", () => {
    const both = (second: string, two: string, k: string) => printed(timers(`const t0 = now(); let k = 1; k++; every(${second}, (n) => { print(\`e\${n} \${now() - t0}\`); }); after(${k}, () => { print(\`k \${now() - t0}\`); }); const c = new Cooldown(${second}); if (c.use()) print(\`\${c.left()}\`); const d = new Countdown(${two}); d.add(${second}); print(\`\${d.left()}\`); d.restart(${second}); print(\`\${d.left()}\`);`), 60);
    expect(both("seconds(1)", "seconds(2)", "frames(k * 5)")).toEqual(["24", "72", "24", "k 10", "e1 24", "e2 48"]);
    expect(both("24", "48", "k * 5")).toEqual(both("seconds(1)", "seconds(2)", "frames(k * 5)"));
    expect(printed(timers("const t0 = now(); let k = 1; k++; after(seconds(k), () => { print(`${now() - t0}`); });"), 60)).toEqual(["48"]);
  });

  it("has what is wrong in it said at the script's own call", () => {
    const r = compile(`import { after } from "trigscript/timers";\nprogram(async () => {\n  on.created({ owner: P1 }, (u) => { after(10, () => { u.hp = 1; }); });\n});`);
    expect(r.diagnostics.map((d) => [d.file, d.line, d.message])).toEqual([["main.ts", 3, expect.stringMatching(/u may be gone .* \(Said of a line in trigscript\/timers\.\)$/)]]);
  });
});

describe("the marks in the editor", () => {
  it("are the compiler's words for what TypeScript finds too, but for what cannot be read", () => {
    const marks = (source: string) => {
      let set: { message: string; code?: string }[] = [];
      const model = { getLineCount: () => 1 };
      const monaco = { Uri: { parse: (s: string) => s }, MarkerSeverity: { Error: 8, Warning: 4 }, editor: { getModel: () => model, setModelMarkers: (_m: unknown, _o: string, all: typeof set) => { set = all; } } };
      setCompilerMarkers(monaco as never, { "main.ts": source }, compile(source).diagnostics);
      return set.map((m) => [m.message, m.code]);
    };
    expect(marks(program("let n = 3; n++; print(n);"))).toEqual([["print() takes a text: write `${n}`.", "2345"]]);
    expect(marks("program(() => { print(; });")).toEqual([]);
  });
});

describe("= where === is meant", () => {
  it("is told in a condition, of a value written out", () => {
    told([
      [program('let level = 1; if (level = 2) print("x");'), "= gives level the value 2; to compare, write level === 2."],
      [program('let open = false; while (open = true) { print("x"); await nextFrame(); }'), "= gives open the value true; to compare, write open === true."],
      [program('let s = "a"; if (s = "b") print("x");'), '= gives s the value "b"; to compare, write s === "b".'],
    ]);
  });
  it("is let be in parentheses of its own", () => {
    expect(printed(program('let level = 1; if ((level = 2)) print(`${level}`); if ((level = 3) > 2) print("y");'))).toEqual(["2", "y"]);
  });
});

describe("a condition that may be none", () => {
  const built = (source: string) => { const r = compile(source); expect(r.diagnostics.map((d) => d.message), source).toEqual([]); return r.triggers.map((t) => t.conditions.filter((c) => c.type !== 0).length); };
  it("is asked whether there is one", () => {
    expect(built('const rule = (when?: Condition) => trigger(P1, when ? [when] : [], [displayText("a")]);\nrule(); rule(switchIs(switches.Door, "set"));')).toEqual([0, 1]);
    expect(built('const all = (conds: (Condition | false)[]) => trigger(P1, conds.filter((c) => !!c), [displayText("a")]);\nall([switchIs(switches.Door, "set"), false]);')).toEqual([1]);
    expect(built('const when = undefined as Condition | undefined;\ntrigger(P1, [when || switchIs(switches.Door, "set")], [displayText("a")]);')).toEqual([1]);
  });
  it("is still no boolean where it is one", () => {
    const not = /is a condition — a value the game tests, not a boolean\./;
    told([
      ['if (switchIs(switches.Door, "set")) trigger(P1, [always()], [displayText("a")]);', not],
      ['const HARD: boolean = true;\nif (HARD && switchIs(switches.Door, "set")) trigger(P1, [always()], [displayText("a")]);', not],
    ]);
  });
});

describe("what waits, and which switch", () => {
  it("each told in its own words", () => {
    told([
      ['await sleep(seconds(1));\nprogram(() => { print("x"); });', "Nothing waits at the top of a file, which runs when the map is built. Write it inside program(async () => { … })."],
      [program('let d: Switch = switches.Door; if (random(1) === 0) d = switches.Switch2; if (switchIs(d, "set")) print("x");'),
        'switchIs()\'s switch must be known when the script is built, but d is a variable of the program. Write an if for each switch it may be: if (d === switches.… && switchIs(switches.…, "set")) …'],
    ]);
  });
});

describe("what cast() is not given", () => {
  const FORMS = "c.cast(techs.PsionicStorm, target), c.cast(techs.PsionicStorm, x, y) or c.cast(techs.PsionicStorm, locations.Here).";
  const cast = (line: string) => program(`const c = first({ owner: P1 }), t = first({ owner: P2 }); if (c && t) { ${line} }`);
  it("is told in one sentence, with what to write", () => {
    told([
      [cast("c.cast(techs.PsionicStorm);"), `cast() takes the technology and what to cast it at: ${FORMS}`],
      [cast("c.cast();"), `cast() takes the technology and what to cast it at: ${FORMS}`],
      [cast("c.cast(techs.Lockdown);"), "cast() takes the technology and what to cast it at: c.cast(techs.Lockdown, target)."],
      [cast("c.cast(techs.StimPacks);"), "Stim Packs are no spell cast at something: write u.stim = 37, and u.damage(10) for the hit points they take."],
      [cast("c.cast(techs.Burrowing);"), "Burrowing is no spell cast at something: cast() does not do it."],
      [cast("c.cast(techs.PsionicStorm, 1, 2, 3);"), `cast() takes the technology and what to cast it at: ${FORMS}`],
      [cast("c.cast(techs.PsionicStorm, first({ owner: P2 }));"), "first(…) may give no unit at all: keep it and ask first, const t = first(…); if (t) c.cast(techs.PsionicStorm, t);"],
      [cast("const k = first({ owner: P2 }); c.cast(techs.PsionicStorm, k);"), "k may be no unit at all: ask first, if (k) c.cast(techs.PsionicStorm, k);"],
      [cast("c.cast(techs.Lockdown, c.orderTarget);"), "c.orderTarget may give no unit at all: keep it and ask first, const t = c.orderTarget; if (t) c.cast(techs.Lockdown, t);"],
      [cast("c.cast(techs.PsionicStorm, null);"), `cast() takes a unit, a point or a location: ${FORMS}`],
      [cast("c.cast(techs.PsionicStorm, unitsOf(P2));"), "cast() takes one unit, and unitsOf(P2) gives several: for (const t of unitsOf(P2)) c.cast(techs.PsionicStorm, t);"],
      [cast('c.cast(techs.PsionicStorm, "base");'), "cast() takes a unit, a point or a location, not a text: write locations.Base."],
      [cast('c.cast(techs.Lockdown, "Base");'), "cast() takes a unit, not a text: write c.cast(techs.Lockdown, target)."],
      [cast("c.cast(techs.PsionicStorm, units.TerranMarine);"), "cast() takes a unit, a point or a location, and units.TerranMarine is a unit type: find a unit first, const t = first({ type: units.TerranMarine }); if (t) c.cast(techs.PsionicStorm, t);"],
      [cast("c.cast(techs.PsionicStorm, P2);"), "cast() takes a unit, a point or a location, and P2 is a player: find a unit first, const t = first({ owner: P2 }); if (t) c.cast(techs.PsionicStorm, t);"],
      [cast("const p = { x: 1, y: 2 }; c.cast(techs.PsionicStorm, p);"), "cast() takes the x and the y of a point, each by itself: write c.cast(techs.PsionicStorm, p.x, p.y)."],
      [cast("c.cast(techs.PsionicStorm, [1, 2]);"), "cast() takes the x and the y of a point, each by itself: write c.cast(techs.PsionicStorm, 1, 2)."],
      [cast("c.cast(techs.PsionicStorm, t, 1);"), `cast() takes a unit alone, or a point, its x and its y: ${FORMS}`],
      [cast("c.cast(orders.CastPsionicStorm, t);"), "cast() takes a technology, and orders.CastPsionicStorm is an order: write techs.PsionicStorm."],
      [cast("c.cast(units.ProtossHighTemplar, t);"), "cast() takes a technology first, and units.ProtossHighTemplar is a unit type: c.cast(techs.PsionicStorm, target)."],
      [cast("c.cast(t, techs.PsionicStorm);"), "cast() takes a technology first, and t is a unit: c.cast(techs.PsionicStorm, target)."],
      [cast('c.cast("Psionic Storm", t);'), "c.cast() takes a technology here, not a text: write techs.PsionicStorm."],
    ]);
  });
});
