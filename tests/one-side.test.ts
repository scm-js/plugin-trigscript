/**
 * What JavaScript does only sometimes, done only then: of `c ? a : b` the side taken, of `a && b` and `a || b` the
 * second when it is asked — whatever a side needs made first, a function it calls too. And a function written in a
 * program that shows or does something, called with values known when the script is built, does it in the game. Each
 * script goes three ways: JavaScript, the simulator, and the map of our own walked as the game walks it.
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

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
const messages = (source: string) => compile(source).diagnostics.map((d) => d.message);

/** `n` is 1 and `two` 2, known only in the game. */
const PRE = "let n = 0; while (n < 1) n += 1; let two = 0; while (two < 2) two += 1;";
function same(body: string, top = ""): string[] {
  const r = compile(`${top}\nprogram(() => {\n${PRE}\n${body}\n});\n`);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const js: string[] = [];
  new Function("print", ts.transpileModule(`${top}\n${PRE}\n${body}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)((s: string) => js.push(s));
  const sim = simulatePrograms(r.ir, 1, { strings: r.strings });
  expect(sim.faults).toEqual([]);
  expect(sim.events.filter((e) => e.text !== undefined).map((e) => e.text)).toEqual(js);
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 1).printed.map((p) => p.text)).toEqual(js);
  return js;
}

const MK = "function mk(k: number) { print(`ran ${k}`); return `${k}!`; }\nfunction known(k: number) { print(`known ${k}`); return k > 1 ? 'x' : 'y'; }\nfunction size(s: string) { print(`size ${s}`); return s.length; }";

describe("only the side taken is worked out", () => {
  it("of a choice between texts", () => {
    expect(same("print(n === 0 ? mk(1) : `z${n}`); print(n === 1 ? mk(two) : `z${n}`);", MK)).toEqual(["z1", "ran 2", "2!"]);
    expect(same("const s = n === 0 ? mk(n) : 'z'; print(s); let t = 'q'; t = n === 0 ? `z${n}` : mk(n); print(t);", MK)).toEqual(["z", "ran 1", "1!"]);
    expect(same("print(n === 0 ? known(n) : 'z'); print(n === 1 ? known(two) : 'z');", MK)).toEqual(["z", "known 2", "x"]);
  });
  it("of one inside another, and in a template", () => {
    expect(same("print(n === 0 ? mk(n) : n === 2 ? mk(5) : `c${n}`); print(`[${n === 1 ? mk(n) : 'q'}${n === 0 ? mk(7) : `z${n}`}]`);", MK)).toEqual(["c1", "ran 1", "[1!z1]"]);
  });
  it("of a choice between numbers whose side looks into a text", () => {
    expect(same("const v = 2 + (n === 0 ? size(`q${n}`) : 5); print(`${v}`); const w = 2 + (n === 1 ? size(`q${n}`) : 5); print(`${w}`);", MK)).toEqual(["7", "size q1", "4"]);
  });
  it("of && and ||, the second only when it is asked", () => {
    expect(same("if (n === 0 && mk(n) === '0!') print('a'); else print('b'); if (n === 1 || mk(n) === '0!') print('c');", MK)).toEqual(["b", "c"]);
    expect(same("if (n === 1 && mk(n) === '1!') print('a'); if (n === 0 || mk(two) === '2!') print('b');", MK)).toEqual(["ran 1", "a", "ran 2", "b"]);
    expect(same("if ((n === 1 && mk(3) === '2!') || mk(4) === '3!' || n > 4) print('a'); else print('b');", MK)).toEqual(["ran 3", "ran 4", "b"]);
    expect(same("let i = 0; while (i < 2 && mk(i) !== '7!') i++; print(`${i}`);", MK)).toEqual(["ran 0", "ran 1", "2"]);
  });
});

describe("a list of texts read past its end", () => {
  it("is an empty text, not its first", () => {
    const top = "const NAMES = ['ab', 'cd', 'ef'];";
    const r = compile(`${top}\nprogram(() => { ${PRE} print(\`[\${NAMES[two + 1]}][\${NAMES[n]}][\${NAMES[n - 3]}]\`); print(NAMES[two + 3] === 'ab' ? 'first' : 'none'); });`);
    expect(r.diagnostics).toEqual([]);
    const out = buildOwnMap({ chk: CHK, compiled: r });
    if (isRefused(out)) throw new Error(out.refused);
    expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 1).printed.map((p) => p.text)).toEqual(["[][cd][]", "none"]);
  });
});

describe("a function written in a program, called with values known when built", () => {
  it("shows what it prints", () => {
    expect(same("const say = (s: string) => { print(s); }; say('xyz'); const num = (k: number) => { if (k > 3) print('big'); else print('small'); }; num(4); num(1);")).toEqual(["xyz", "big", "small"]);
    expect(same("const a = (s: string) => { print(s); }; const b = (s: string) => { a(s); }; b('in'); for (const x of ['p', 'q']) a(x); const f = function (s: string) { print(s); }; f('expr');")).toEqual(["in", "p", "q", "expr"]);
  });
});

describe("units", () => {
  it("two tested together", () => {
    expect(messages("program(() => { const a = first({ owner: P1 }), b = first({ owner: P2 }); if (a && b) print('x'); if (a || b) print('y'); if (!(a && b)) print('z'); print(a && b ? 'p' : 'q'); });")).toEqual([]);
  });
  it("kept in a task of a race or of Promise.all, on the own build", () => {
    for (const how of ["race", "all"]) {
      const r = compile(`program(async () => { const w = async () => { let u = first({ owner: P1 }); while (u) { await nextFrame(); if (!u) break; } }; await Promise.${how}([w(), sleep(frames(5))]); print("over"); });`);
      expect(r.diagnostics).toEqual([]);
      expect(r.ownRefusal).toBeUndefined();
    }
  });
  it("a task started from a listener may wait", () => {
    expect(messages("async function burn(u: Unit) { u.damage(1); await nextFrame(); }\nprogram(async () => { on.created(units.TerranMarine, (u) => { start(burn(u)); }); while (true) await nextFrame(); });")).toEqual([]);
  });
});

describe("texts kept", () => {
  it("in a class's field that starts known and is given a made one by the program", () => {
    const top = "class T { name = ''; n = 0; }\nclass P { constructor(public name: string) {} }";
    expect(same("const t = new T(); t.name = `n${n}`; print(t.name); const p = new P('a'); print(p.name); p.name = `p${two}`; print(p.name);", top)).toEqual(["n1", "a", "p2"]);
    expect(same("for (const x of ['p', 'q']) { const t = new T(); t.name = x; if (two > 1) t.name = `k${n}${x}`; print(t.name); }", top)).toEqual(["k1p", "k1q"]);
  });
  it("by a closure, in a program that sleeps in a loop", () => {
    const r = compile("program(() => { function flipper(label: string) { let t = label; return () => { t = t + '+'; return t; }; } const flip = flipper('a'); print(flip()); let k = 0; while (k < 30) { k++; if (k % 10 == 0) sleep(frames(1)); } print(flip()); });");
    expect(r.diagnostics).toEqual([]);
    expect(r.ownRefusal).toBeUndefined();
  });
});

describe("a number worked out, as a condition", () => {
  it("is true when it is not 0", () => {
    expect(same("if (n % 2) print('odd'); print(two & 1 ? 'a' : 'b'); if (!(two - 2)) print('zero'); let i = 4; while (i - n) i--; print(`${i}`);")).toEqual(["odd", "b", "zero", "1"]);
  });
});

describe("the simulator's most hit points", () => {
  it("follow the type's table while units of it are on the map", () => {
    const r = compile("program(() => { const u = first({ owner: P1 }); stats(units.TerranMarine).maxHp = 400; if (u) { u.hp = 300; u.heal(5); print(`${u.hp} ${u.maxHp}`); } });");
    expect(r.diagnostics).toEqual([]);
    const sim = simulatePrograms(r.ir, 1, { strings: r.strings, units: [{ type: 0, owner: 0, x: 100, y: 100, hp: 40, maxHp: 40 }] } as Parameters<typeof simulatePrograms>[2]);
    expect(sim.events.map((e) => e.text).filter(Boolean)).toEqual(["305 400"]);
  });
});
