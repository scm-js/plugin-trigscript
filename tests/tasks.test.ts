/**
 * TrigScript 4, slice B1's second part: tasks. `start(wave(n))` runs a copy of an async function's body beside the program,
 * its parameters copies of the arguments; each start has slots, a row of the body's cells each (`start` in the IR). The
 * interpreter here; `eud-build.test.ts` builds the same through eudplib, and `probes/game-tasks.ts` runs it in the game.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { simulatePrograms } from "../compiler/simulateIr";
import { ActionType } from "../vendor/triggers";
import { defaultLib } from "../bundle/lib.mjs";

const LIB = defaultLib();
const NAMES = defaultScriptNames();
const raw = (body: string, options = ""): CompileResult => compileScript(ts, { "main.ts": `program(async () => {${body}}${options ? `, ${options}` : ""});` }, NAMES, { lib: LIB });
const compile = (body: string, options = ""): CompileResult => { const r = raw(body, options); expect(r.diagnostics.map((d) => d.message)).toEqual([]); return r; };
const messages = (body: string): string[] => raw(body).diagnostics.map((d) => d.message);
const run = (r: CompileResult, frames: number) => simulatePrograms(r.ir, frames, { strings: r.strings });
/** What the program printed, as "frame:text", over that many frames. */
const printed = (r: CompileResult, frames: number): string[] =>
  run(r, frames).events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => `${e.cycle}:${e.text}`);

describe("tasks", () => {
  it("start() runs a task beside the program, from the frame it starts in, after the program's turn", () => {
    const r = compile(`
      async function tick(name: string, n: number) { for (let i = 0; i < n; i++) { print(\`\${name} \${i}\`); await sleep(frames(2)); } }
      start(tick("a", 3));
      print("program");
      await sleep(frames(1));
      start(tick("b", 2));
      print("started b");`);
    expect(printed(r, 10)).toEqual(["0:program", "0:a 0", "1:started b", "1:b 0", "2:a 1", "3:b 1", "4:a 2"]);
  });

  it("the arguments are worked out at the start: each task keeps its own copy, and its own variables", () => {
    const r = compile(`
      async function count(n: number) { let left = n; while (left > 0) { await sleep(frames(1)); left--; } print(\`done \${n}\`); }
      for (let n = 3; n >= 1; n--) start(count(n));`);
    expect(printed(r, 10)).toEqual(["1:done 1", "2:done 2", "3:done 3"]);
  });

  it("the tasks run on after the program ends", () => {
    const r = compile(`
      start(async () => { await sleep(frames(5)); print("later"); });
      print("end");`);
    const sim = run(r, 10);
    expect(sim.events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => `${e.cycle}:${e.text}`)).toEqual(["0:end", "5:later"]);
    expect(sim.finished()).toBe(true);
  });

  it("void wave() starts a task too, as JavaScript leaves a promise running that nothing keeps", () => {
    const r = compile(`
      async function later() { await sleep(frames(2)); print("later"); }
      void later();
      print("now");`);
    expect(printed(r, 5)).toEqual(["0:now", "2:later"]);
  });

  it("a Task: running, cancel() and await", () => {
    const r = compile(`
      async function forever() { let i = 0; while (true) { i++; await sleep(frames(1)); } }
      async function short() { await sleep(frames(3)); }
      const f = start(forever());
      const s = start(short());
      print(\`\${f.running ? 1 : 0} \${s.running ? 1 : 0}\`);
      await s;
      print(\`short ended \${s.running ? 1 : 0}\`);
      f.cancel();
      print(\`cancelled \${f.running ? 1 : 0}\`);
      await f;
      print("awaited");`);
    expect(printed(r, 10)).toEqual(["0:1 1", "4:short ended 0", "4:cancelled 0", "4:awaited"]);
  });

  it("a start with every slot running starts nothing and says so; a slot is free again once its task ends", () => {
    const r = compile(`
      async function wait() { await sleep(frames(2)); print("ended"); }
      let k = 3;
      for (let i = 0; i < k; i++) { const t = start(wait(), { max: 2 }); print(\`\${t.running ? 1 : 0}\`); }
      await sleep(frames(3));
      start(wait(), { max: 2 });`);
    const sim = run(r, 10);
    expect(sim.events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => `${e.cycle}:${e.text}`)).toEqual(["0:1", "0:1", "0:0", "2:ended", "2:ended", "5:ended"]);
    expect(sim.faults.map((f) => f.message)).toEqual(["wait did not start: all 2 of this start's tasks are running. start(…, { max: … }) lets more run at once."]);
  });

  it("a task awaits Promise.all of its own, and starts tasks of its own", () => {
    const r = compile(`
      async function inner(n: number) { await sleep(frames(n)); print(\`inner \${n}\`); }
      async function outer() {
        await Promise.all([sleep(frames(1)), (async () => { await sleep(frames(2)); print("branch"); })()]);
        start(inner(1));
        print("outer");
      }
      start(outer());
      start(outer());`);
    expect(printed(r, 10)).toEqual(["2:branch", "2:outer", "2:branch", "2:outer", "3:inner 1", "3:inner 1"]);
  });

  it("each player's tasks are their own in a per-player program", () => {
    const r = compile(`
      async function hello(n: number) { await sleep(frames(n)); print(\`hello \${n}\`); }
      let mine = 0;
      start((async () => { for (let i = 0; i < 3; i++) { mine++; await sleep(frames(1)); } })());
      start(hello(2));
      await sleep(frames(4));
      print(\`mine \${mine}\`);`, "{ owner: AllPlayers }");
    const sim = simulatePrograms(r.ir, 10, { strings: r.strings, players: [0, 1] });
    const lines = sim.events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => `${e.cycle}:${e.player}:${e.text}`);
    expect(lines).toEqual(["2:0:hello 2", "2:1:hello 2", "4:0:mine 3", "4:1:mine 3"]);
  });

  it("what the language says", () => {
    expect(messages(`async function w() { await sleep(frames(1)); } w();`)).toEqual(["w() gives a promise, and nothing waits for it here: await w() — or, to leave it running beside the program, start(w())."]);
    expect(messages(`start(sleep(frames(1)));`)[0]).toContain("start() takes a call of an async function");
    expect(messages(`async function w(n: number) { await sleep(frames(n)); start(w(n)); } start(w(1));`)[0]).toContain("calls itself");
    expect(messages(`async function a() { let mine = 1; await sleep(frames(1)); start(async () => { print(\`\${mine}\`); }); mine++; } start(a());`)).toEqual(["This task uses mine, a variable of the task it is started from: which of that task's copies it would find is not settled. Hand it over as an argument instead — start(f(mine))."]);
    expect(messages(`async function show(n: number) { print(\`\${n}\`); } async function a() { let mine = 1; await sleep(frames(1)); start(show(mine)); } start(a());`)).toEqual([]);
    expect(messages(`let n = 3; for (let i = 0; i < n; i++) start(async () => { await sleep(frames(1)); print(\`\${i}\`); });`)).toEqual([]);
    expect(messages(`for (const i of [1, 2]) start(async () => { await sleep(frames(i)); print(\`\${i}\`); });`)).toEqual([]);
    expect(messages(`start(async () => {}, { max: 0 });`)).toEqual(["start()'s options are written out, as { max: 40 }: how many of this start's tasks can run at once, a whole number from 1 to 255."]);
  });
});

describe("what a task is handed is its own", () => {
  const texts = (r: CompileResult, frames = 40): string[] => { const sim = run(r, frames); expect(sim.faults).toEqual([]); return sim.events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => e.text!); };
  const C = "class C { hp = 2; constructor(public id: number) {} async run() { while (this.hp > 0) { this.hp--; await nextFrame(); } print(`m${this.id}`); } async add(k: number) { await nextFrame(); print(`${this.id}+${k}`); } } async function life(c: C) { while (c.hp > 0) { c.hp--; await nextFrame(); } print(`c${c.id}`); } let n = 3;";
  const rows: [string, string, string[]][] = [
    ["an instance from an array", `${C} const cs: C[] = []; for (let i = 0; i < n; i++) { cs.push(new C(i + 1)); start(life(cs[i])); }`, ["c1", "c2", "c3"]],
    ["an instance kept in an array too", `${C} const cs: C[] = []; for (let i = 0; i < n; i++) { const c = new C(i + 1); cs.push(c); start(life(c)); }`, ["c1", "c2", "c3"]],
    ["an instance only the task has, awaited in it", `${C} async function go(c: C) { await c.run(); } for (let i = 0; i < n; i++) { const c = new C(i + 1); start(go(c)); }`, ["m1", "m2", "m3"]],
    ["an instance made in the start", `${C} for (let i = 0; i < n; i++) start(life(new C(i + 1)));`, ["c1", "c2", "c3"]],
    ["for…of over instances", `${C} const cs: C[] = []; for (let i = 0; i < n; i++) cs.push(new C(i + 1)); for (const c of cs) start(life(c)); await sleep(frames(9)); print(\`\${cs[1].hp}\`);`, ["c1", "c2", "c3", "0"]],
    ["forEach over instances", `${C} const cs: C[] = []; for (let i = 0; i < n; i++) cs.push(new C(i + 1)); cs.forEach((c) => { start(c.run()); });`, ["m1", "m2", "m3"]],
    ["an instance made in the start, its method; and one a getter gives", `${C} class H { u: C; constructor(k: number) { this.u = new C(k); } get it() { return this.u; } } for (let i = 0; i < n; i++) { start(new C(i + 1).run()); const h = new H(i + 5); start(h.it.run()); }`, ["m1", "m2", "m3", "m5", "m6", "m7"]],
    ["a method, with arguments", `${C} for (let i = 0; i < n; i++) { const c = new C(i + 1); start(c.add(i * 10)); }`, ["1+0", "2+10", "3+20"]],
    ["two starts, from two loops", `${C} for (let i = 0; i < n; i++) { const c = new C(i + 1); start(life(c)); } for (let i = 0; i < 2; i++) { const c = new C(i + 5); start(life(c)); }`, ["c1", "c2", "c3", "c5", "c6"]],
    ["from a function called in a loop", `${C} function spawn(k: number) { const c = new C(k); start(life(c)); } for (let i = 0; i < n; i++) spawn(i + 1);`, ["c1", "c2", "c3"]],
    ["from a task", `${C} async function go() { for (let k = 1; k < 4; k++) { const c = new C(k); start(life(c)); await nextFrame(); } } start(go());`, ["c1", "c2", "c3"]],
    ["`this`, and a method of its own", "class B { n = 2; constructor(public id: number) {} begin() { start(this.loop()); start(tick(this)); } async loop() { await nextFrame(); print(`b${this.id}`); } } async function tick(b: B) { await sleep(frames(3)); print(`t${b.id}`); } let n = 2; for (let i = 0; i < n; i++) { const b = new B(i + 1); b.begin(); }", ["b1", "b2", "t1", "t2"]],
    ["one of several classes", "abstract class S { constructor(public id: number) {} abstract run(k: number): Promise<void>; } class A extends S { async run(k: number) { await nextFrame(); print(`A${this.id}.${k}`); } } class B extends S { async run(k: number) { await nextFrame(); print(`B${this.id}.${k}`); } } let n = 3; const all: S[] = []; for (let i = 0; i < n; i++) all.push(i % 2 === 0 ? new A(i) : new B(i)); let k = 0; for (const s of all) { start(s.run(k * 10)); k++; }", ["A0.0", "B1.10", "A2.20"]],
    ["an instance let go of while the task runs: its row is not given to another", `${C} for (let i = 0; i < n; i++) { let c: C | null = new C(i + 1); start(life(c)); c = null; } await nextFrame(); const x = new C(90); const y = new C(91); print(\`\${x.id + y.id}\`);`, ["181", "c1", "c2", "c3"]],
    ["an array shifted while the task runs", `${C} const cs: C[] = []; for (let i = 0; i < n; i++) cs.push(new C(i + 1)); start(life(cs[0])); cs.shift(); await sleep(frames(9)); print(\`\${cs[0].id} \${cs[0].hp}\`);`, ["c1", "2 2"]],
    ["an instance with an array of its own", "class S { xs: number[] = []; async go() { await nextFrame(); let t = 0; for (const x of this.xs) t += x; print(`${t}`); } } let n = 3; for (let i = 0; i < n; i++) { const s = new S(); s.xs.push(i); s.xs.push(5); start(s.go()); }", ["5", "6", "7"]],
    ["what an arrow reads of the turn", `${C} for (let i = 0; i < n; i++) { const c = new C(i + 1); const k = i * 2; start(async () => { await life(c); print(\`\${k}\`); }); }`, ["c1", "0", "c2", "2", "c3", "4"]],
    ["what an arrow reads of the function it is in", "function spawn(k: number) { start(async () => { await nextFrame(); print(`k${k}`); }); } let n = 3; for (let i = 0; i < n; i++) spawn(i + 1);", ["k1", "k2", "k3"]],
    ["a variable nothing uses after the start", "function f(a: number) { let k = a; k += 1; start(async () => { k++; await nextFrame(); print(`${k}`); }); } let n = 3; for (let i = 0; i < n; i++) f(i); for (let i = 0; i < n; i++) { let k = i; start(async () => { await sleep(frames(3)); print(`l${k}`); }); }", ["2", "3", "4", "l0", "l1", "l2"]],
    ["an instance in a variable", `${C} for (let i = 0; i < n; i++) { let c = new C(i + 1); if (i === 1) c = new C(7); start(async () => { await life(c); }); }`, ["c1", "c7", "c3"]],
    ["a record", "async function at(v: { x: number; y: number }) { await nextFrame(); print(`${v.x} ${v.y}`); } let n = 3; for (let i = 0; i < n; i++) { const v = { x: i, y: i * 2 }; start(at(v)); }", ["0 0", "1 2", "2 4"]],
    ["a record of an array, and one taken apart", "async function at(v: { x: number }) { await nextFrame(); print(`${v.x}`); } async function part({ x }: { x: number }) { await sleep(frames(2)); print(`p${x}`); } let n = 2; const rs: { x: number }[] = []; for (let i = 0; i < n; i++) rs.push({ x: i + 1 }); for (const r of rs) { start(at(r)); start(part(r)); }", ["1", "2", "p1", "p2"]],
    ["a value given whole again", "class V { constructor(public x: number) {} } async function at(v: V) { await nextFrame(); print(`${v.x}`); } let v = new V(1); start(at(v)); v = new V(3); start(at(v));", ["1", "3"]],
    ["a text, a number that may be none", "async function say(s: string, m: number | undefined) { await nextFrame(); print(`${s} ${m ?? -1}`); } let n = 3; let s = \"\"; for (let i = 0; i < n; i++) { s = `t${i}`; let m: number | undefined = i; if (i === 1) m = undefined; start(say(s, m)); }", ["t0 0", "t1 -1", "t2 2"]],
  ];
  for (const [name, body, want] of rows) it(name, () => { expect(texts(compile(body))).toEqual(want); });

  it("from a function at the top of the file, its class there too", () => {
    const TOP = "class C { constructor(public id: number) {} } async function say(c: C, s: string) { await nextFrame(); print(`${s}${c.id}`); } function f(i: number) { let c = new C(i); if (i === 1) c = new C(7); let k = i * 2; start(say(c, `s${i}.`)); start(async () => { k++; await sleep(frames(2)); print(`${c.id} ${k}`); }); }";
    expect(texts(compileScript(ts, { "main.ts": `${TOP} program(async () => { let n = 3; for (let i = 0; i < n; i++) f(i); });` }, defaultScriptNames(), { lib: LIB }))).toEqual(["s0.0", "s1.7", "s2.2", "0 1", "7 3", "2 5"]);
  });

  it("a unit: each task its own", () => {
    const r = compile(`async function mark(u: Unit, id: number) { await sleep(frames(2)); u.hp = 10 + id; } let id = 0; for (const u of unitsOf(P1, { type: units.TerranMarine })) { start(mark(u, id)); id++; }`);
    const sim = simulatePrograms(r.ir, 6, { strings: r.strings, units: [1, 2, 3].map((x) => ({ type: 0, owner: 0, x: x * 32, y: 32 })) });
    expect(sim.units.map((u) => u.hp).sort()).toEqual([10, 11, 12]);
  });

  it("each player's in a per-player program", () => {
    const r = compile(`${C} for (let i = 0; i < n; i++) { const c = new C(i + 1); start(life(c)); }`, "{ owner: AllPlayers }");
    const sim = simulatePrograms(r.ir, 10, { strings: r.strings, players: [0, 1] });
    expect(sim.events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => `${e.player}:${e.text}`)).toEqual(["0:c1", "0:c2", "0:c3", "1:c1", "1:c2", "1:c3"]);
  });

  it("an instance made once is the program's own, by name", () => {
    const r = compile(`${C} const c = new C(7); start(life(c)); await sleep(frames(5)); print(\`\${c.hp}\`);`);
    expect(texts(r)).toEqual(["c7", "0"]);
    // (Nothing kept by reference for it.)
    expect(r.ir[0].arrays).toEqual([]);
  });

  it("a variable used after the start too: one for each time the code around the start runs, as JavaScript has it", () => {
    const ROUND = "async function round() { let left = 2; start(async () => { await nextFrame(); left--; }); await sleep(frames(3)); print(`${left}`); }";
    expect(texts(compile(`${ROUND} await round();`))).toEqual(["1"]);
    expect(texts(compile(`${ROUND} let n = 3; for (let i = 0; i < n; i++) await round();`))).toEqual(["1", "1", "1"]);
  });

  const FN: [string, string, string[]][] = [
    ["a loop's counter, and one the turn itself changes", "let n = 4; for (let i = 0; i < 2; i++) start(async () => { await nextFrame(); print(`${i}`); }); for (let i = 0; i < n; i++) { start(async () => { await sleep(frames(2)); print(`x${i}`); }); i++; }", ["0", "1", "x1", "x3"]],
    ["a local async function started, an arrow and a declared one", "let n = 3; for (let i = 0; i < n; i++) { const q = i; const inner = async () => { await nextFrame(); print(`${q}`); }; start(inner()); } function go(q: number) { async function inner() { await sleep(frames(2)); print(`g${q}`); } start(inner()); } for (let i = 0; i < n; i++) go(i);", ["0", "1", "2", "g0", "g1", "g2"]],
    ["a local function the task calls, and one that calls it", "class C { hp = 3; constructor(public id: number) {} } function spawn(k: number) { const c = new C(k); const tick = () => { c.hp--; }; const twice = () => { tick(); tick(); }; start(async () => { twice(); await nextFrame(); tick(); print(`${c.id}:${c.hp}`); }); } let n = 3; for (let i = 0; i < n; i++) spawn(i);", ["0:0", "1:0", "2:0"]],
    ["a local async function the task awaits", "class C { hp = 1; constructor(public id: number) {} } let n = 2; for (let i = 0; i < n; i++) { const c = new C(i + 1); const inner = async () => { await nextFrame(); c.hp--; print(`${c.id}`); }; start(async () => { await inner(); }); }", ["1", "2"]],
    ["a function handed on by the function around the start", "function go(f: () => void) { start(async () => { await nextFrame(); f(); }); } let n = 2; for (let i = 0; i < n; i++) { const q = i; go(() => { print(`${q}`); }); }", ["0", "1"]],
    ["two functions handed to it that share a variable", "async function both(f: () => Promise<void>, g: () => Promise<void>) { await f(); await g(); } let n = 2; for (let i = 0; i < n; i++) { let q = i; start(both(async () => { await nextFrame(); q++; }, async () => { await nextFrame(); print(`${q}`); })); }", ["1", "2"]],
    ["the functions two calls of one function gave", "function mk(k: number) { return () => { print(`${k}`); }; } let n = 2; for (let i = 0; i < n; i++) { const a = mk(i), b = mk(i + 10); start(async () => { await nextFrame(); a(); b(); }); }", ["0", "10", "1", "11"]],
    ["a variable another function changes later", "import { every } from \"trigscript/timers\"; let n = 2; for (let i = 0; i < n; i++) { let q = i; const inc = () => { q += 10; }; every(2, inc, 2); start(async () => { await sleep(frames(8)); print(`${q}`); }); }", ["20", "21"]],
    ["an instance written through another type", "class P { constructor(public x: number) {} } function bump(p: { x: number }) { p.x += 5; } async function show(p: P) { await nextFrame(); print(`${p.x}`); } let n = 2; for (let i = 0; i < n; i++) { const p = new P(i); start(show(p)); bump(p); } let p = new P(n); start(show(p)); bump(p); p = new P(20); start(show(p));", ["5", "6", "7", "20"]],
    ["a signal in an instance, and one handed over", "import { Signal } from \"trigscript/signals\"; class C { done = new Signal<number>(); constructor(public id: number) {} async run() { await nextFrame(); this.done.emit(this.id); } } async function f(s: Signal<number>, k: number) { await sleep(frames(2)); s.emit(k); } let n = 2; for (let i = 0; i < n; i++) { const c = new C(i); c.done.on((k) => { print(`${k}`); }); start(c.run()); const s = new Signal<number>(); s.on((k) => { print(`s${k}`); }); start(f(s, i)); }", ["0", "1", "s0", "s1"]],
  ];
  for (const [name, body, want] of FN) it(`through functions: ${name}`, () => {
    const imports = body.match(/^import .*? from "[^"]*"; /)?.[0] ?? "";
    expect(texts(compileScript(ts, { "main.ts": `${imports}program(async () => { ${body.slice(imports.length)} });` }, defaultScriptNames(), { lib: LIB }))).toEqual(want);
  });

  const DONE = "class C { constructor(public id: number, public done: (k: number) => void) {} async run() { await nextFrame(); this.done(this.id); } begin() { start(this.run()); } arrow() { start(async () => { await nextFrame(); this.done(this.id); }); } } async function f(c: C) { await nextFrame(); c.done(c.id); } let n = 1;";
  for (const [name, call] of [["handed over", "start(f(c));"], ["its method", "start(c.run());"], ["from a method", "c.begin();"], ["an arrow in a method", "c.arrow();"]]) it(`an instance with a function in a field: ${name}`, () => {
    expect(texts(compile(`${DONE} const c = new C(n, (k) => { print(\`\${k}\`); }); ${call}`))).toEqual(["1"]);
    expect(texts(compile(`${DONE} for (let i = 0; i < 3; i++) { const c = new C(i, (k) => { print(\`\${k}.\${i}\`); }); ${call} }`))).toEqual(["0.0", "1.1", "2.2"]);
  });
  it("an instance with a function in a field: made in the start()", () => {
    expect(texts(compile(`${DONE} start(f(new C(n, (k) => { print(\`\${k}\`); })));`))).toEqual(["1"]);
  });

  it("an instance that cannot be kept by reference: itself when made once, said at the start() when made again", () => {
    const M = "class C { m = new Map<number, number>(); constructor(public id: number) { this.m.set(1, id + 5); } } async function f(c: C) { await nextFrame(); print(`${c.m.get(1) ?? -1}`); } let n = 2;";
    expect(texts(compile(`${M} const c = new C(n); for (let i = 0; i < n; i++) start(f(c));`))).toEqual(["7", "7"]);
    expect(texts(compile(`${M} function go() { const c = new C(n); start(f(c)); } go();`))).toEqual(["7"]);
    const cannot = (why: string, name = "c") => [`The task is handed ${name}, an instance of C that is made or picked again each time this start() runs: tasks started before would find another's, and a C cannot be kept apart for each task — ${why}. Make the instance once, outside the loop or the function around the start(), or keep what is in that field outside the class.`];
    expect(messages(`${M} for (let i = 0; i < n; i++) { const c = new C(i); start(f(c)); await sleep(frames(3)); }`)).toEqual(cannot("m is a Map"));
    expect(messages("class C { g = [[0, 0], [0, 0]]; constructor(public id: number) { this.g[1][0] = id; } async run() { await nextFrame(); print(`${this.g[1][0]}`); } } let n = 2; for (let i = 0; i < n; i++) { const c = new C(i); start(c.run()); }")).toEqual(cannot("g is an array of something other than numbers, booleans or units"));
  });

  const GAME = "class Game { score = 0; } class Boss { hp = 2; constructor(public game: Game, public id: number) {} async run() { while (this.hp > 0) { this.hp--; await nextFrame(); } this.game.score += 10; } } let n = 2; const game = new Game();";
  const SHARED: [string, string, string[]][] = [
    ["one at a time", `${GAME} for (let i = 0; i < n; i++) { const b = new Boss(game, i); start(b.run()); await sleep(frames(5)); } print(\`${"${game.score}"}\`);`, ["20"]],
    ["all at once, and used after", `${GAME} for (let i = 0; i < n; i++) { const b = new Boss(game, i); start(b.run()); b.hp += i; } await sleep(frames(9)); print(\`${"${game.score}"}\`);`, ["20"]],
    ["pushed", `${GAME} const bs: Boss[] = []; for (let i = 0; i < n; i++) bs.push(new Boss(game, i)); for (const b of bs) start(b.run()); await sleep(frames(5)); print(\`${"${game.score} ${bs[1].game.score}"}\`);`, ["20 20"]],
    ["pushed, with no task", "class In { v = 1; } class C { constructor(public i: In) {} } let n = 2; const sh = new In(); const cs: C[] = []; for (let i = 0; i < n; i++) cs.push(new C(sh)); for (const c of cs) c.i.v++; print(`${sh.v}`);", ["3"]],
    ["in a function called once", "class G { s = 0; } class W { left = 2; constructor(public g: G) {} } let n = 2; const g = new G(); async function run(w: W) { while (w.left > 0) { w.left--; await nextFrame(); } w.g.s++; } function go() { const w = new W(g); start(run(w)); } go(); await sleep(frames(n * 2)); print(`${g.s}`);", ["1"]],
    ["two deep, through super() and an assignment", "class G { s = 0; } class World { game: G; constructor(g: G) { this.game = g; } } class A { constructor(public world: World) {} } class B extends A { hp = 1; constructor(w: World, public id: number) { super(w); } async run() { while (this.hp > 0) { this.hp--; await nextFrame(); } this.world.game.s += this.id; } } let n = 2; const g = new G(); const w = new World(g); for (let i = 0; i < n; i++) { const b = new B(w, i + 1); start(b.run()); b.hp++; } await sleep(frames(5)); print(`${g.s}`);", ["3"]],
    ["made again each turn too", "class Cfg { k = 0; } class B { constructor(public cfg: Cfg, public id: number) {} async run() { await nextFrame(); this.cfg.k++; print(`${this.id} ${this.cfg.k}`); } } let n = 2; for (let i = 0; i < n; i++) { const cfg = new Cfg(); const b = new B(cfg, i); start(b.run()); cfg.k += 10; }", ["0 11", "1 11"]],
    ["a record made once", "class B { hp = 1; constructor(public cfg: { k: number }, public id: number) {} async run() { await nextFrame(); this.hp--; this.cfg.k++; print(`${this.id} ${this.cfg.k}`); } } let n = 2; const cfg = { k: n }; for (let i = 0; i < n; i++) { const b = new B(cfg, i); start(b.run()); } await sleep(frames(3)); print(`${cfg.k}`);", ["0 3", "1 4", "4"]],
  ];
  for (const [name, body, want] of SHARED) it(`an instance that holds a shared one: ${name}`, () => { expect(texts(compile(body))).toEqual(want); });

  it("a record in a field, made elsewhere and changed, that each task's row would copy: said at the start()", () => {
    expect(messages("class B { hp = 1; constructor(public cfg: { k: number }) {} async run() { await nextFrame(); this.hp--; print(`${this.cfg.k}`); } } let n = 2; const cfg = { k: n }; for (let i = 0; i < n; i++) { const b = new B(cfg); start(b.run()); b.hp++; } cfg.k = 7;")).toEqual(["The task is handed b, an instance of B that is made or picked again each time this start() runs: tasks started before would find another's, and a B cannot be kept apart for each task — its cfg is a record made elsewhere, whose fields change, and it would have a copy: make that record an instance of a class, which is shared. Make the instance once, outside the loop or the function around the start(), or keep what is in that field outside the class."]);
  });

  const files = (body: string, util: string) => compileScript(ts, { "main.ts": `import { change } from "./util"; program(async () => { ${body} });`, "util.ts": util }, defaultScriptNames(), { lib: LIB });
  const BOSS = "class Boss { constructor(public id: number, public hp: number) {} } async function guard(b: Boss) { while (b.hp > 0) await nextFrame(); print(`dead ${b.id}`); }";
  it("a field written in another file, through a type of its own", () => {
    const util = "export interface Alive { hp: number } export function change(p: Alive) { p.hp -= 2; }";
    expect(texts(files(`${BOSS} let n = 2; for (let i = 0; i < n; i++) { const b = new Boss(i, 2); start(guard(b)); await sleep(frames(2)); change(b); await sleep(frames(3)); }`, util))).toEqual(["dead 0", "dead 1"]);
    expect(texts(files(`${BOSS} let n = 2; function go(k: number) { const b = new Boss(k, 2); start(guard(b)); change(b); } go(n);`, util))).toEqual(["dead 2"]);
    const record = files("async function at(v: { hp: number }) { await nextFrame(); print(`${v.hp}`); } let n = 2; for (let i = 0; i < n; i++) { const v = { hp: i }; start(at(v)); change(v); }", util);
    expect(record.diagnostics.map((d) => d.message)[0]).toContain("a record that is made or picked again each time this start() runs, and whose fields change");
  });
  const P = "class P { constructor(public x: number, public y: number) {} } async function show(p: P) { await nextFrame(); print(`${p.x} ${p.y}`); } let n = 2;";
  for (const [name, change, want] of [
    ["[p.x, p.y] = [p.y, p.x]", "[p.x, p.y] = [p.y, p.x];", ["10 0", "11 1"]],
    ["({ y: p.x } = …)", "({ y: p.x } = { y: i + 7 });", ["7 10", "8 11"]],
    ["another class's method of writing", "bump(p);", ["5 10", "6 11"]],
  ] as [string, string, string[]][]) it(`an instance written after the start: ${name}`, () => {
    expect(texts(compile(`class Q { constructor(public x: number) {} } function bump(q: Q) { q.x += 5; } ${P} for (let i = 0; i < n; i++) { const p = new P(i, i + 10); start(show(p)); ${change} }`))).toEqual(want);
  });
  it("a field of the same name written on something it cannot be changes nothing", () => {
    expect(texts(compile("class E { hp = 3; hit() { this.hp--; } } async function show(p: { hp: number; id: number }) { await nextFrame(); print(`${p.id} ${p.hp}`); } let n = 2; const e = new E(); for (let i = 0; i < n; i++) { const p = { hp: i + 5, id: i }; start(show(p)); e.hit(); }"))).toEqual(["0 5", "1 6"]);
  });
  it("an instance whose constructor starts a task of its own, or that is written there after", () => {
    expect(texts(compile("class B { hp = 2; constructor(public id: number) { start(this.loop()); this.hp = 5; } async loop() { await nextFrame(); print(`l${this.id} ${this.hp}`); } async other() { await sleep(frames(2)); print(`o${this.id} ${this.hp}`); } } let n = 2; for (let i = 0; i < n; i++) { const b = new B(i); start(b.other()); }"))).toEqual(["l0 5", "l1 5", "o0 5", "o1 5"]);
  });

  it("a variable the task shares with the code around it, handed on by its bare name", () => {
    const go = (use: string, at = "print(`${dbl(v)}`)") => `function dbl(x: number) { return x * 2; } function not(b: boolean) { return !b; } class V { b = 1; constructor(public a: number) {} hit(k: number) { this.b += k; } } async function tell(k: number) { await nextFrame(); print(\`t${"${k}"}\`); } function go(i: number) { let v = i + 1; let on = false; start(async () => { await nextFrame(); v += 7; on = !on; ${use} }); v++; ${at}; } let n = 2; for (let i = 0; i < n; i++) { go(i); await sleep(frames(5)); }`;
    expect(texts(compile(go("print(`${v}`);")))).toEqual(["4", "9", "6", "10"]);
    expect(texts(compile(go("print(`${dbl(v)} ${not(on) ? 1 : 0}`);", "const o = new V(v); o.hit(v); print(`${o.a} ${o.b} ${not(on) ? 1 : 0}`)")))).toEqual(["2 3 1", "18 0", "3 4 1", "20 0"]);
    expect(texts(compile(go("print(`${v}`);", "start(tell(v))")))).toEqual(["9", "t2", "10", "t3"]);
  });
  it("a let nothing assigns is a const", () => {
    expect(texts(compile("class C { hp = 1; constructor(public id: number) {} } let n = 2; for (let i = 0; i < n; i++) { let c = new C(i); let s = `s${i}`; start(async () => { await nextFrame(); c.hp += 5; print(`${s} ${c.id} ${c.hp}`); }); c.hp = 10; await sleep(frames(5)); print(s); }"))).toEqual(["s0 0 15", "s0", "s1 1 15", "s1"]);
  });
  it("a record in a let, given whole again under the task", () => {
    const AT = "async function at(v: { x: number }) { await sleep(frames(2)); print(`${v.x}`); } let n = 5;";
    const message = "The task is handed p, a record that is given whole again (p = …) while the task may still run, and whose fields change: the task would find the new one's. Make it an instance of a class — class Wave { left = 3; } … p = new Wave() — which each task keeps as its own.";
    expect(messages(`${AT} let p = { x: n }; start(at(p)); await nextFrame(); p = { x: 9 }; p.x++;`)).toEqual([message]);
    expect(messages(`${AT} let p = { x: 0 }; for (let i = 0; i < n; i++) { p = { x: i }; start(at(p)); p.x++; }`)).toEqual([message]);
    expect(texts(compile(`${AT} let p = { x: 0 }; p = { x: n }; start(at(p)); p.x++;`))).toEqual(["6"]);
  });
  it("which cell a value goes to is settled before the value is worked out", () => {
    expect(texts(compile("let i = 0; let n = 7; const xs = [1, 2, 3]; const names = [\"a\", \"b\"]; function f() { i = 1; return n; } function g() { i = 1; return `n${n}`; } xs[i] = f(); i = 0; names[i] = g(); print(`${xs[0]} ${xs[1]} ${names[0]} ${names[1]}`);"))).toEqual(["7 2 n7 b"]);
  });

  it("what cannot be: a record that changes, an array, made again under a task that runs", () => {
    expect(messages("async function at(v: { x: number }) { await nextFrame(); print(`${v.x}`); } let n = 2; for (let i = 0; i < n; i++) { const v = { x: i }; start(at(v)); v.x += 5; }")).toEqual(["The task is handed v, a record that is made or picked again each time this start() runs, and whose fields change: tasks started before would find another's. Make it an instance of a class — class Wave { left = 3; } … start(run(new Wave())) — which each task keeps as its own."]);
    const array = (name: string) => [`The task is handed ${name}, an array that is made or picked again each time this start() runs: tasks started before would find another's. Keep the array in a field of a class and hand over the instance, which each task keeps as its own — or make the array once, outside the loop or the function around the start().`];
    const SAY = "async function say(xs: number[]) { await nextFrame(); print(`${xs[0]}`); } let n = 2;";
    expect(messages(`${SAY} for (let i = 0; i < n; i++) { const xs = [i, 2]; start(say(xs)); }`)).toEqual(array("xs"));
    expect(messages(`${SAY} for (let i = 0; i < n; i++) { const xs = [i, 2]; start(async () => { await nextFrame(); print(\`\${xs[0]}\`); }); }`)).toEqual(array("xs"));
    expect(messages(`${SAY} const g = [[n, 1], [5, 6]]; for (let i = 0; i < n; i++) start(say(g[i]));`)).toEqual(array("g[i]"));
    // Made once, it is every task's.
    expect(texts(compile(`${SAY} const xs = [n, 2]; for (let i = 0; i < n; i++) start(say(xs));`))).toEqual(["2", "2"]);
    // What a local function reads is as the arrow's own.
    expect(messages(`${SAY} for (let i = 0; i < n; i++) { const xs = [i, 2]; const show = () => { print(\`\${xs[0]}\`); }; start(async () => { await nextFrame(); show(); }); }`)).toEqual(array("xs"));
  });
});

describe("the rest of B1", () => {
  it("const [a, b] = await Promise.all([…]): each name its branch's value, set as the branch ends", () => {
    const r = compile(`
      async function slow(n: number): Promise<number> { await sleep(frames(n)); return n * 10; }
      const [a, , c] = await Promise.all([slow(3), sleep(frames(1)), until(() => true).then(() => true)]);
      print(\`\${a} \${c ? 1 : 0}\`);`);
    expect(printed(r, 6)).toEqual(["3:30 1"]);
    expect(messages(`const v = await Promise.all([sleep(frames(1))]);`)).toContain("Promise.all() gives a value for each item: take them apart where it is awaited — const [a, b] = await Promise.all([…]).");
    expect(messages(`const [a] = await Promise.all([sleep(frames(1))]);`)).toEqual(["a would be void: its item gives no value. Give it one with .then(() => …), or leave a hole for it — [, b]."]);
  });

  it(".then((value) => …) is handed what the promise gives", () => {
    const r = compile(`
      async function wave(n: number): Promise<number> { await sleep(frames(n)); return n; }
      const v = await Promise.race([wave(2).then((k) => k * 100), sleep(frames(5)).then(() => -1)]);
      print(\`\${v}\`);
      await wave(1).then((k) => { print(\`then \${k}\`); });`);
    expect(printed(r, 6)).toEqual(["2:200", "3:then 1"]);
    expect(messages(`await sleep(frames(1)).then((x) => x);`)[0]).toContain("this one gives nothing");
  });

  it("an async method is awaited, and started, as an async function is", () => {
    const r = compile(`
      class Squad {
        left: number;
        constructor(n: number) { this.left = n; }
        async drain(name: string) { while (this.left > 0) { this.left--; await sleep(frames(1)); } print(\`\${name} empty\`); }
      }
      const a = new Squad(2);
      const b = new Squad(4);
      start(b.drain("b"));
      await a.drain("a");
      print(\`b has \${b.left}\`);`);
    expect(printed(r, 8)).toEqual(["2:a empty", "2:b has 2", "4:b empty"]);
  });

  it("a generator walked by for…of: the loop's body at each yield, values the script knows kept as they are", () => {
    const r = compile(`
      function* waves(n: number) {
        yield { count: 2, unit: units.ZergZergling };
        for (let i = 1; i <= n; i++) yield { count: i * 3, unit: units.ZergHydralisk };
        print("after the last");
      }
      for (const w of waves(2)) {
        createUnit(P8, w.unit, w.count, locations.Anywhere);
        print(\`\${w.count}\`);
        await sleep(frames(1));
      }
      print("done");`);
    expect(printed(r, 6)).toEqual(["0:2", "1:3", "2:6", "3:after the last", "3:done"]);
  });

  it("break leaves the generator, continue goes on after the yield; for await walks an async one", () => {
    const r = compile(`
      function* count() { let i = 0; while (true) { i++; yield i; } }
      for (const k of count()) { if (k % 2 == 0) continue; if (k > 5) break; print(\`\${k}\`); }
      async function* slowly() { for (let i = 0; i < 2; i++) { await sleep(frames(2)); yield i; } }
      for await (const k of slowly()) print(\`slow \${k}\`);
      print("end");`);
    expect(printed(r, 6)).toEqual(["0:1", "0:3", "0:5", "2:slow 0", "4:slow 1", "4:end"]);
    expect(messages(`function* g() { yield 1; } const it = g();`)[0]).toContain("is a generator: a program walks one with for…of");
    expect(messages(`function* g() { yield 1; } for (const k of g()) { if (k) return; }`)).toEqual(["return inside a for…of over a generator is not supported yet: break out of the loop, and return after it."]);
  });

  it("an async function that never awaits is a hint on its name, once", () => {
    const r = compile(`
      async function idle(): Promise<number> { return 3; }
      async function busy() { await sleep(frames(1)); }
      const a = await idle(); const b = await idle(); await busy();
      print(\`\${a + b}\`);`);
    expect(r.hints.filter((h) => h.label === "never awaits").map((h) => h.line)).toEqual([2]);
    expect(printed(r, 3)).toEqual(["1:6"]);
  });
});
