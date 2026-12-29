/**
 * TrigScript 4, B4: `try` / `catch` / `finally` and `throw`. An error is put in flight — its class's code, its message,
 * its class's fields — and goes to the nearest `try` around it, out through inlined and called functions and recursion;
 * a finally runs on every way out. The bodies are run in JavaScript too, and compared.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { ProgramSimulation, simulatePrograms } from "../compiler/simulateIr";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { defaultLib } from "../bundle/lib.mjs";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib();
const NAMES = defaultScriptNames();
const raw = (body: string): CompileResult => compileScript(ts, { "main.ts": `program(() => {${body}});` }, NAMES, { lib: LIB });
const compile = (body: string): CompileResult => { const r = raw(body); expect(r.diagnostics.map((d) => d.message)).toEqual([]); return r; };
const run = (body: string, frames = 1) => { const r = compile(body); return simulatePrograms(r.ir, frames, { strings: r.strings }); };
const messages = (body: string) => raw(body).diagnostics.map((d) => d.message);
const shown = (sim: ReturnType<typeof run>) => sim.events.map((e) => e.text);
/** What JavaScript itself says of the same lines: the body is run as it is, `print` collecting. */
const js = (body: string): string[] => { const out: string[] = []; new Function("print", ts.transpile(body, { target: ts.ScriptTarget.ES2023 }))((t: string) => out.push(t)); return out; };
const same = (body: string) => { const sim = run(body); expect(sim.faults).toEqual([]); expect(shown(sim)).toEqual(js(body)); };

describe("throw and catch", () => {
  it("an Error thrown in the try goes to the catch, and what is after the throw does not run", () => {
    same("let n = 1; try { n = 2; throw new Error('boom'); n = 3; } catch (e) { print(`caught ${n}`); } print(`after ${n}`);");
  });
  it("the message, and the name", () => {
    same("let k = 7; try { throw new RangeError(`too far: ${k}`); } catch (e) { if (e instanceof Error) print(`${e.name}: ${e.message}`); }");
  });
  it("an error written out as a text: its name and its message", () => {
    same("let k = 3; try { throw new TypeError(`bad ${k}`); } catch (e) { print(`${e}`); print(String(e)); } try { throw new Error(); } catch (e) { print(`[${e}]`); }");
  });
  it("nothing thrown: the catch does not run", () => {
    same("let n = 0; try { n++; } catch { n = 100; } print(`${n}`);");
  });
});

describe("out through functions", () => {
  it("an inlined function's throw leaves it and the caller", () => {
    same("function check(n: number) { if (n > 3) throw new Error(`${n} is too many`); return n * 2; } let k = 5; let r = 0; try { r = check(2); r += check(k); r = 99; } catch (e) { if (e instanceof Error) print(e.message); } print(`${r}`);");
  });
  it("a called function (two calls) comes back with the error, and the call goes on to the catch", () => {
    const body = "let log = ''; function step(n: number) { log += `${n}`; if (n == 3) throw new Error('three'); log += '.'; } let k = 1; try { step(k); step(k + 1); step(k + 2); step(k + 3); } catch (e) { if (e instanceof Error) log += `!${e.message}`; } print(log);";
    expect((compile(body).ir[0].functions ?? []).some((f) => f.name === "step")).toBe(true);
    same(body);
  });
  it("a value worked out from a call that throws is never stored", () => {
    same("function half(n: number) { if (n % 2 == 1) throw new RangeError('odd'); return n / 2; } let a = 10; let k = 3; try { a = half(k) + 1; } catch { a = -a; } print(`${a}`);");
  });
  it("recursion: the error comes up through every frame, which each comes back", () => {
    same("function down(n: number, at: number): number { if (n == at) throw new Error(`hit ${n}`); if (n <= 0) return 0; return down(n - 1, at) + 1; } let k = 9; let got = 0; try { got = down(k, 4); } catch (e) { if (e instanceof Error) print(e.message); } got = down(k, -100) ; print(`${got}`);");
  });
  it("a stack that runs out is a RangeError, which a catch takes", () => {
    const body = "function deep(n: number): number { if (n > 1000000) return 0; return deep(n + 1) + 1; } let k = 0; try { k = deep(0); } catch (e) { if (e instanceof RangeError) print(`${e.name}: ${e.message}`); } print('still here');";
    same(body);
  });
});

describe("classes of error", () => {
  it("a class that extends Error, with a field, told apart with instanceof", () => {
    same(`class OutOfGold extends Error { constructor(public need: number) { super(\`need \${need} more\`); } }
      class Busy extends Error {}
      let gold = 30;
      function buy(cost: number) { if (cost > gold) throw new OutOfGold(cost - gold); if (cost == 0) throw new Busy('busy'); gold -= cost; }
      const costs = [10, 50, 0];
      for (const c of costs) {
        try { buy(c); print(\`bought \${c}\`); }
        catch (e) {
          if (e instanceof OutOfGold) print(\`\${e.message} (\${e.need})\`);
          else if (e instanceof Busy) print(\`busy: \${e.message}\`);
        }
      }`);
  });
  it("e.name is what the class gives itself, or Error", () => {
    same(`class A extends Error { name = 'A'; } class B extends A {} class C extends Error { constructor(m: string) { super(m); this.name = 'Cee'; } } class D extends Error {}
      let i = 0;
      while (i < 4) { try { if (i == 0) throw new A('a'); if (i == 1) throw new B('b'); if (i == 2) throw new C('c'); throw new D('d'); } catch (e) { if (e instanceof Error) print(\`\${e.name} \${e.message} \${e instanceof A ? 'A' : '-'}\`); } i++; }`);
  });
  it("an instance made first, and thrown later", () => {
    same("class Bad extends Error { constructor(public code: number) { super('bad'); } } let k = 4; try { const b = new Bad(k * 2); k = 0; throw b; } catch (e) { if (e instanceof Bad) print(`${e.code} ${k}`); }");
  });
});

describe("throwing on, and nesting", () => {
  it("throw e goes on to the outer catch, the same error", () => {
    same("class Mine extends Error { constructor(public n: number) { super('mine'); } } let k = 3; try { try { throw new Mine(k); } catch (e) { print('inner'); throw e; } } catch (e) { if (e instanceof Mine) print(`outer ${e.n} ${e.message}`); }");
  });
  it("an error thrown and caught inside a catch does not change the one it holds", () => {
    same("let k = 1; try { throw new Error('first'); } catch (e) { try { throw new Error('second'); } catch (f) { if (f instanceof Error) print(f.message); } if (e instanceof Error) print(e.message); }");
  });
  it("a new error thrown from a catch", () => {
    same("let k = 1; try { try { throw new Error('a'); } catch { throw new TypeError(`b${k}`); } } catch (e) { if (e instanceof TypeError) print(e.message); }");
  });
});

describe("finally", () => {
  it("runs before a return that ends the program, the innermost first, out of loops, a catch and a switch too", () => {
    const ended = (body: string, frames = 1) => { const sim = run(body, frames); expect(sim.faults).toEqual([]); expect(shown(sim)).toEqual(js(`(() => {${body}})()`)); };
    ended("let k = 0; k++; try { print('a'); try { if (k) return; print('no'); } finally { print('in'); } } finally { print('out'); } print('never');");
    ended("let k = 0; for (const x of [1, 2, 3]) { try { k++; if (k === 2) return; print(`${x}`); } finally { print('f'); } } print('never');");
    ended("let k = 1; k++; try { if (k === 2) throw new Error('x'); } catch (e) { print('c'); if (k) return; } finally { print('bye'); } print('never');");
    ended("let k = 2; k++; const f = () => { try { if (k) return 5; return 1; } finally { print('fin'); } }; try { switch (k) { case 3: print(`${f()}`); return; default: print('d'); } } finally { print('bye'); }");
  });
  it("runs after the try, after the catch, and on an error's way out", () => {
    same("let log = ''; let k = 0; try { log += 'a'; } finally { log += 'f'; } try { throw new Error('x'); } catch { log += 'c'; } finally { log += 'g'; } try { try { k = 1; throw new Error('y'); } finally { log += 'h'; } } catch (e) { if (e instanceof Error) log += e.message; } print(log);");
  });
  it("runs before a return, and the value is worked out before it", () => {
    same("let log = ''; let n = 5; function f(): number { try { return n * 2; } finally { n = 100; log += 'f'; } } const r = f(); print(`${r} ${n} ${log}`);");
  });
  it("runs before break and continue out of it", () => {
    same("let log = ''; let i = 0; while (i < 5) { i++; try { if (i == 2) continue; if (i == 4) break; log += `${i}`; } finally { log += '.'; } } print(log);");
  });
  it("a finally that throws its own error replaces the one in flight", () => {
    same("let k = 0; try { try { throw new Error('first'); } finally { k = 1; throw new Error('second'); } } catch (e) { if (e instanceof Error) print(`${e.message} ${k}`); }");
  });
  it("an error caught inside the finally leaves the one in flight to go on", () => {
    same("try { try { throw new RangeError('kept'); } finally { try { throw new Error('inside'); } catch { print('inner caught'); } } } catch (e) { if (e instanceof RangeError) print(e.message); }");
  });
});

describe("what a finally does once, on every way out", () => {
  const chk = scenario();
  /** In JavaScript — each once() and rose() with what it has seen, by its place in the script — and in the simulator and the built map. */
  const all = (body: string): string[] => {
    const seen = new Map<number, boolean>(), asked = (once: boolean) => (at: number, c: boolean) => { const was = seen.get(at) ?? false; seen.set(at, c || (once && was)); return c && !was; };
    const out: string[] = [], r = compile(body), built = buildOwnMap({ chk, compiled: r });
    new Function("print", "once", "rose", ts.transpile(body, { target: ts.ScriptTarget.ES2023 }).replace(/\b(once|rose)\(/g, (_, name: string, at: number) => `${name}(${at}, `))((t: string) => out.push(t), asked(true), asked(false));
    if (isRefused(built)) throw new Error(built.refused);
    expect([shown(simulatePrograms(r.ir, 1, { strings: r.strings })), walkBuiltMap(built.chk, built.stats.players, built.stats.entries, 3).printed.map((p) => p.text)], body).toEqual([out, out]);
    return out;
  };
  it("once() and rose() in it are one place, whichever way the try is left", () => {
    expect(all("let phase = 0; const step = (n: number) => { try { if (n === 1) return; phase = n; } finally { if (once(phase >= 0)) print(`once ${n}`); } }; let i = 0; while (i < 4) { i++; step(i); }")).toEqual(["once 1"]);
    all("let i = 0; while (i < 9) { i++; try { if (i === 2) continue; if (i % 4 === 1) throw new Error('x'); if (i === 8) break; } catch { print(`c${i}`); if (i === 5) continue; } finally { if (once(i > 1)) print(`o${i}`); if (rose(i % 3 === 0)) print(`r${i}`); } }");
    all("let i = 0; const f = (n: number): number => { try { try { if (n === 2) return 5; if (n === 4) return 6; } finally { if (once(n >= 2)) print(`in ${n}`); } if (n === 3) return 7; } finally { if (once(n >= 2)) print(`out ${n}`); if (rose(n % 2 === 0)) print(`even ${n}`); } return 0; }; while (i < 5) { i++; print(`${f(i)}`); }");
    all("let i = 0; const low = (n: number) => { try { if (n === 1) return; print('b'); } finally { try { if (n === 2) throw new Error('x'); } catch { print('c'); } finally { if (once(n > 0)) print(`deep ${n}`); } } }; while (i < 3) { i++; low(i); }");
  });
  it("two calls of the function it is in are two places, and so are two calls in it, and the turns of a loop written out", () => {
    const top = "const two = (n: number) => once(n > 0); let i = 0; ";
    const both = (body: string) => { const r = compile(top + body); return shown(simulatePrograms(r.ir, 1, { strings: r.strings })); };
    expect(both("const f = (n: number) => { try { if (n === 1) return; print('b'); } finally { if (once(n > 0)) print(`o${n}`); } }; while (i < 3) { i++; f(i); f(i + 10); }")).toEqual(["o1", "b", "o11", "b", "b", "b", "b"]);
    expect(both("while (i < 3) { i++; try { if (i === 1) continue; } finally { if (two(i)) print(`a${i}`); if (two(i)) print(`b${i}`); for (const k of [1, 2] as const) if (once(i + k > 2)) print(`k${k} ${i}`); } }")).toEqual(["a1", "b1", "k2 1", "k1 2"]);
  });
  it("an error it throws on a way out goes past the try it is of, which neither catches it nor runs it again", () => {
    expect(all("let n = 0; const f = (m: number) => { try { if (m === 1) return; n = m; } catch { print('own'); } finally { print(`fin ${m}`); if (m < 3) throw new Error('late'); } }; let i = 0; while (i < 4) { i++; try { f(i); } catch { print(`out ${i}`); } }")).toEqual(["fin 1", "out 1", "fin 2", "out 2", "fin 3", "fin 4"]);
    all("const bad = (n: number) => { if (n % 2 === 0) throw new RangeError(`${n}`); }; let i = 0; while (i < 6) { i++; try { try { try { if (i < 3) continue; if (i === 5) throw new Error('five'); } catch { print('inner'); } finally { print(`a${i}`); } } catch { print('mid'); } finally { print(`b${i}`); bad(i); } } catch (e) { if (e instanceof Error) print(`${e.name} ${e.message}`); } }");
  });
});

describe("what nothing catches", () => {
  it("is said where it was thrown, and the program stops", () => {
    const sim = run("let k = 2; print('before'); if (k > 1) throw new RangeError(`k is ${k}`); print('after');", 3);
    expect(shown(sim)).toEqual(["before", "\x06TrigScript: uncaught RangeError: k is 2, line 1."]);
    expect(sim.faults.map((f) => [f.message, f.at.line])).toEqual([["Uncaught RangeError: k is 2", 1]]);
  });
});

const rawAsync = (body: string): CompileResult => compileScript(ts, { "main.ts": `program(async () => {${body}});` }, NAMES, { lib: LIB });
const printedAsync = (body: string, frames: number) => {
  const r = rawAsync(body);
  expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  const sim = simulatePrograms(r.ir, frames, { strings: r.strings });
  return { printed: sim.events.map((e) => `${e.cycle}:${e.text}`), faults: sim.faults.map((f) => f.message) };
};

describe("errors and waiting", () => {
  it("a try that waits: the error thrown frames later is caught", () => {
    expect(printedAsync("let n = 0; try { while (true) { n++; await sleep(frames(1)); if (n == 3) throw new Error(`at ${n}`); } } catch (e) { if (e instanceof Error) print(e.message); } print('after');", 6))
      .toEqual({ printed: ["3:at 3", "3:after"], faults: [] });
  });
  it("an error in a branch of Promise.all stops the others and goes to the catch around it", () => {
    expect(printedAsync("let a = 0; let b = 0; try { await Promise.all([(async () => { while (true) { a++; await sleep(frames(1)); } })(), (async () => { await sleep(frames(2)); throw new Error('b failed'); })()]); } catch (e) { if (e instanceof Error) print(`${e.message} ${a}`); } await sleep(frames(2)); print(`${a}`);", 8))
      .toEqual({ printed: ["2:b failed 3", "4:3"], faults: [] });
  });
  it("in a task: the task ends and says so; the program goes on", () => {
    expect(printedAsync("async function worker() { await sleep(frames(1)); throw new Error('worker failed'); } start(worker()); let n = 0; while (n < 3) { n++; await sleep(frames(1)); } print(`done ${n}`);", 6))
      .toEqual({ printed: ["1:\x06TrigScript: uncaught Error: worker failed, line 1.", "3:done 3"], faults: ["Uncaught Error: worker failed"] });
  });
  it("in a handler of an event: that turn gives up, and the next is heard", () => {
    const r = rawAsync("let n = 0; on.key('F7', (p) => { n++; if (n == 1) throw new Error('first press'); print(`press ${n}`); });");
    expect(r.diagnostics.map((d) => d.message)).toEqual([]);
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [0] });
    sim.run(2).press("F7", 0).run(3).press("F7", 0).run(3);
    expect(sim.events.map((e) => e.text)).toEqual(["\x06TrigScript: uncaught Error: first press, line 1.", "press 2"]);
    expect(sim.faults.map((f) => f.message)).toEqual(["Uncaught Error: first press"]);
  });
});

describe("refused", () => {
  it("a throw of something that is not an error", () => {
    expect(messages("let k = 1; throw k;")).toEqual([expect.stringContaining("throw takes an error")]);
  });
  it("a return or a break out of a finally", () => {
    expect(messages("function f() { try { return 1; } finally { return 2; } } let k = f();")).toEqual([expect.stringContaining("cannot return")]);
    expect(messages("let i = 0; while (i < 3) { i++; try { } finally { for (const x of [1, 2]) { if (x == i) break; } } }")).toEqual([]);
    expect(messages("let i = 0; while (i < 3) { i++; try { } finally { break; } }")).toEqual([expect.stringContaining("cannot break")]);
  });
});

describe("what an error leaves behind", () => {
  it("out of a loop over a text and a loop over a Map, again and again: nothing is kept", () => {
    const body = "const seen = new Map<number, number>(); let k = 0; while (k < 3) { seen.set(k, k * 10); k++; } let s = `ab${k}`; let n = 0; let i = 0; while (i < 400) { try { for (const ch of s) { if (ch == 'b') throw new Error('b'); } } catch { n++; } try { for (const [key, v] of seen) { if (v == 10) throw new Error('ten'); } } catch { n++; } seen.delete(i % 3); seen.set(i % 3, (i % 3) * 10); i++; } print(`${n} ${seen.size}`);";
    same(body);
    // Every turn's copy of the text went back: the heap's top is where a few blocks put it, not 400 turns' worth.
    expect(run(body).heap.top).toBeLessThan(100);
  });
});

describe("generators", () => {
  it("a break out of the loop runs the generator's finally", () => {
    same("let log = ''; function* g(n: number) { try { for (let i = 0; i < n; i++) yield i; } finally { log += 'f'; } } let k = 5; for (const x of g(k)) { if (x == 2) break; log += `${x}`; } print(log);");
  });
  it("an error of the loop's body is not the generator's to catch: its finally runs, and the error goes on", () => {
    same("let log = ''; function* g(n: number) { try { for (let i = 0; i < n; i++) yield i; } catch { log += 'gen caught'; } finally { log += 'f'; } } let k = 5; try { for (const x of g(k)) { if (x == 1) throw new Error('body'); log += `${x}`; } } catch (e) { if (e instanceof Error) log += ` ${e.message}`; } print(log);");
  });
  it("an error of the generator's own is its to catch", () => {
    same("let log = ''; function* g(n: number) { try { yield 1; if (n > 0) throw new Error('gen'); yield 2; } catch (e) { if (e instanceof Error) log += e.message; yield 3; } } let k = 1; for (const x of g(k)) log += `${x}`; print(log);");
  });
});

describe("a caught error's methods", () => {
  it("a method and a getter of its class, this the error, after instanceof", () => {
    same(`class Short extends Error { constructor(public need: number, public what: string) { super(\`short of \${what}\`); } get big() { return this.need > 50; } advice(): string { return this.big ? \`save up \${this.need}\` : \`wait for \${this.need} \${this.what}\`; } }
      let k = 20;
      while (k < 100) { try { throw new Short(k, 'ore'); } catch (e) { if (e instanceof Short) print(\`\${e.advice()} \${e.big ? 'big' : 'small'}\`); } k += 40; }`);
  });
  it("an overridden method: the class the error is, worked out while the map is played", () => {
    same(`class Bad extends Error { describe() { return \`bad: \${this.message}\`; } }
      class Worse extends Bad { describe() { return \`worse: \${this.message}!\`; } }
      class Worst extends Worse {}
      let i = 0;
      while (i < 3) { try { if (i == 0) throw new Bad('a'); if (i == 1) throw new Worse('b'); throw new Worst('c'); } catch (e) { if (e instanceof Bad) print(e.describe()); } i++; }`);
  });
});

describe("stack and cause", () => {
  it("e.stack: the name, the message and where it was thrown", () => {
    const sim = run("class Late extends Error {} let k = 2; try { if (k > 1) throw new Late(`k ${k}`); } catch (e) { if (e instanceof Error) print(e.stack ?? ''); } try { throw new RangeError(); } catch (e) { if (e instanceof Error) print(e.stack ?? ''); }");
    expect(sim.faults).toEqual([]);
    expect(shown(sim)).toEqual(["Error: k 2\n    at main.ts:1:72", "RangeError\n    at main.ts:1:166"]);
  });
  it("a cause is refused, saying what to do instead", () => {
    expect(messages("let k = 1; try { throw new Error('a', { cause: k }); } catch {}")).toEqual([expect.stringContaining("a cause is not kept")]);
  });
});

describe("await of a task", () => {
  it("a task that ends on an error while it is awaited: the await throws it, and nothing is said in red", () => {
    expect(printedAsync("class Lost extends Error { constructor(public wave: number) { super(`wave ${wave} lost`); } } async function wave(n: number) { await sleep(frames(2)); if (n == 2) throw new Lost(n); } const a = start(wave(2)); try { await a; print('a done'); } catch (e) { if (e instanceof Lost) print(`${e.message} ${e.wave}`); }", 8))
      .toEqual({ printed: ["3:wave 2 lost 2"], faults: [] });
  });
  it("one that fails while another is awaited is said, as an unhandled rejection is, and still thrown at its await", () => {
    expect(printedAsync("async function wave(n: number) { await sleep(frames(n)); if (n == 2) throw new Error(`wave ${n}`); } const a = start(wave(3)); const b = start(wave(2)); try { await a; print('a done'); await b; print('b done'); } catch (e) { if (e instanceof Error) print(e.message); }", 8))
      .toEqual({ printed: ["2:\x06TrigScript: uncaught Error: wave 2, line 1.", "4:a done", "4:wave 2"], faults: ["Uncaught Error: wave 2"] });
  });
  it("Promise.all of tasks: the first error is thrown, and nothing said in red", () => {
    expect(printedAsync("async function wave(n: number) { await sleep(frames(n)); if (n == 2) throw new Error(`wave ${n}`); } const a = start(wave(4)); const b = start(wave(2)); try { await Promise.all([a, b]); print('both'); } catch (e) { if (e instanceof Error) print(e.message); }", 8))
      .toEqual({ printed: ["3:wave 2"], faults: [] });
  });
  it("awaited after it failed: said when it failed, and thrown at the await still", () => {
    expect(printedAsync("async function boom() { throw new RangeError('early'); } const t = start(boom()); await sleep(frames(3)); try { await t; } catch (e) { if (e instanceof RangeError) print(`late ${e.message}`); }", 6))
      .toEqual({ printed: ["0:\x06TrigScript: uncaught RangeError: early, line 1.", "3:late early"], faults: ["Uncaught RangeError: early"] });
  });
  it("a task that ended well, and a task that never started: await goes on", () => {
    expect(printedAsync("async function ok() { await sleep(frames(1)); } const t = start(ok()); await t; let none = 0 as unknown as Task; try { throw new Error('x'); } catch { } await none; print('fine');", 5))
      .toEqual({ printed: ["2:fine"], faults: [] });
  });
});
