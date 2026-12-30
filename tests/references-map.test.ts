/**
 * Instances kept by reference, in all three: JavaScript says what each script prints, and the simulator and the built map are
 * held to it. Made by the hundred in one frame, and made or chosen in the middle of a statement.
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

/** What a script of one program prints when it is run as JavaScript. */
async function asJavaScript(source: string): Promise<string[]> {
  const out: string[] = [], nextFrame = () => new Promise<void>((done) => setTimeout(done, 0));
  const start = (task: unknown) => task;
  let ran: unknown;
  const program = (body: () => unknown) => { ran = body(); };
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  new Function("print", "program", "nextFrame", "start", "fixed", js)((s: string) => out.push(s), program, nextFrame, start, (n: number) => n);
  await ran;
  return out;
}

/** The same of the simulator and of the built map, which read no place that is not there. */
async function same(source: string): Promise<string[]> {
  const want = await asJavaScript(source), r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`), source).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, 40, { strings: r.strings });
  expect(sim.events.filter((e) => e.text !== undefined).map((e) => e.text!), source).toEqual(want);
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 40).printed.map((p) => p.text), source).toEqual(want);
  return want;
}

describe("instances made in a loop that never waits", () => {
  it("go back turn by turn, their texts with them", async () => {
    await same("class Line { text: string; constructor(public n: number) { this.text = `line ${n}`; } }\nprogram(() => { let turn = 0, last = \"\"; while (turn < 60) { const lines: Line[] = []; for (let i = 0; i < 4; i++) lines.push(new Line(turn * 10 + 3 - i)); lines.sort((a, b) => a.n - b.n); const even = lines.filter((l) => l.n % 2 == 0); even[0].text += \"+\"; last = `${lines[0].text} ${even[0].text} ${lines[1].text}`; turn++; } print(last); });");
    await same("class Line { text: string; next: Line | null = null; constructor(public n: number) { this.text = `line ${n}`; } }\nprogram(() => { let turn = 0, last = \"\"; while (turn < 100) { const a = new Line(turn), b = new Line(turn + 1); a.next = b; b.text += \"+\"; last = `${a.text} ${a.next!.text}`; turn++; } print(last); });");
    await same("class Line { constructor(public n: number) { } }\nprogram(() => { let turn = 0, last = 0; while (turn < 280) { const lines: Line[] = []; for (let i = 0; i < 4; i++) lines.push(new Line(turn * 10 + 3 - i)); lines.sort((a, b) => a.n - b.n); const even = lines.filter((l) => l.n % 2 == 0); even[0].n += 1; last = even[0].n; turn++; } print(`${last}`); });");
  });
  it("stay as long as something holds them: a variable, another instance, a list, a closure, another task", async () => {
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nclass T { s: string; constructor(public n: number) { this.s = `t${n}`; } }\nprogram(() => { let head: N | null = null, best: N | null = null, seen = 0; const keep: N[] = []; let i = 0; while (i < 150) { const a = new N(i), b = new N(i + 1), c = new N(i + 2); a.next = b; b.next = c; if (!best || a.v % 97 === 96) best = b; if (i % 100 === 0) keep.push(a); head = c; seen += a.next!.next!.v; let j = 0; while (j < 12) { const d = new N(j); d.next = head; if (j === 11 && i === 50) keep.push(d); j++; } i++; } print(`${head!.v} ${best!.v} ${best!.next!.v} ${seen} ${keep.length} ${keep[0].v} ${keep[0].next!.next!.v} ${keep[1].v} ${keep[1].next!.v} ${keep[2].next!.v}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} plus(o: N) { return new N(this.v + o.v); } }\nconst chain = (n: number): N => { const a = new N(n); a.next = new N(n + 1); return a; };\nfunction link(a: N, b: N): N { const c = a.plus(b); c.next = a; return c; }\nprogram(() => { let sum = new N(0), i = 0; do { sum = sum.plus(chain(i).next!); i++; } while (i < 60); print(`${sum.v}`); let c = link(sum, sum); let k = 0; while (k < 60) { const d = link(chain(k), chain(k + 1)); if (k % 30 === 7) c = link(d, sum); k++; } print(`${c.v} ${c.next!.v} ${c.next!.next!.v} ${c.next!.next!.next!.v}`); const fs: (() => number)[] = []; let q = 0; while (q < 60) { const n = chain(q); if (q % 20 === 5) fs.push(() => n.v + n.next!.v); q++; } print(`${fs.length} ${fs.map((f) => f()).join(\",\")}`); });");
    await same("class T { s: string; next: T | null = null; constructor(public n: number) { this.s = `t${n}`; } }\nprogram(async () => { const shared: T[] = []; const other = async () => { const mine = new T(7); for (let k = 0; k < 4; k++) { await nextFrame(); mine.s += \".\"; shared.push(mine); } print(`${mine.s} ${shared.length} ${shared[0].s}`); }; const t = start(other()); for (let f = 0; f < 3; f++) { let i = 0, last = new T(1000); while (i < 60) { const xs = [new T(i), new T(i + 1), new T(i + 2)]; xs.sort((a, b) => b.n - a.n); const y = xs.shift()!; y.s += \"!\"; if (i === 40) last = y; i++; } print(`${last.s} ${last.n}`); await nextFrame(); } await t; await nextFrame(); await nextFrame(); await nextFrame(); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { const stack: N[] = [new N(500)]; let steps = 0, top: N | undefined; let low = 9999; while ((top = stack.pop()) !== undefined) { steps++; low = Math.min(low, top.v); switch (top.v % 3) { case 0: { const x = new N(top.v - 1); x.next = top; if (x.v > 0) stack.push(x); break; } case 1: { stack.push(new N(top.v - 1)); break; } default: { const y = new N(top.v - 1); y.next = new N(3); if (y.v > 0) stack.push(y); } } } print(`${steps} ${low} ${stack.length}`); });");
  });
});

describe("one of two instances", () => {
  it("the other one where there is none, whatever was asked", async () => {
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { const l: N[] = [new N(1), new N(2)]; let k = 2; let a = new N(50); a = l.find((q) => q.v === k) ?? new N(9); print(`${a.v}`); k = 5; a = l.find((q) => q.v === k) ?? new N(9); print(`${a.v}`); const b = l.find((q) => q.v === k) ?? a; print(`${b.v} ${(l.find((q) => q.v === k) ?? a).v}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { const l: N[] = [new N(1), new N(2)]; const z = new N(7); let a = z; for (let i = 0; i < 4; i++) { a = l.pop() ?? z; print(`${a.v} ${l.length}`); } l.push(new N(3)); a = l.shift() ?? z; const c = l.shift() ?? z; print(`${a.v} ${c.v}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { const l: N[] = [new N(1), new N(2)]; const z = new N(7); let k = 5; const m = new Map<number, N>(); m.set(1, l[1]); let a = l[0].next ?? z; print(`${a.v}`); a = l.at(k) ?? z; print(`${a.v}`); a = l[k] ?? z; print(`${a.v}`); a = m.get(k) ?? z; const b = m.get(1) ?? z; print(`${a.v} ${b.v}`); a.next = l.pop() ?? null; a = a.next ?? z; print(`${a.v}`); l.unshift(l.pop() ?? z); l.push(m.get(k) ?? new N(12)); print(`${l.length} ${l[1].v}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nconst f = (l: N[], z: N): N => l.pop() ?? z;\nconst g = (l: N[]): N | undefined => l.pop();\nprogram(() => { const l: N[] = [new N(1)]; const z = new N(7); print(`${f(l, z).v} ${f(l, z).v}`); l.push(new N(4)); let a = g(l) || z; print(`${a.v}`); a = g(l) || z; print(`${a.v}`); const c = l.pop(); a = c ?? z; print(`${a.v}`); a = c ? c : z; print(`${a.v}`); });");
  });
  it("is made only where it is the one, and once", async () => {
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { let id = 0, sum = 0; sum = sum + new N(++id).v; print(`${sum} ${id}`); const x = new N(++id).v; print(`${x} ${id}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { let id = 0; const a = new N(++id); a.next = id % 3 === 2 ? new N(++id) : new N(++id); print(`${a.next!.v} ${id}`); let b = id % 2 === 0 ? new N(++id) : a; print(`${b.v} ${id}`); b = id % 2 === 0 ? new N(++id) : a; print(`${b.v} ${id}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nprogram(() => { let id = 0; const l: N[] = [new N(++id)]; const a = l.find((q) => q.v === 1) ?? new N(++id); print(`${a.v} ${id}`); const b = l.find((q) => q.v === 5) ?? new N(++id); print(`${b.v} ${id}`); l.push(l.find((q) => q.v === 1) ?? new N(++id)); print(`${l.length} ${id}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} with(n: number): N { const r = new N(this.v + n); r.next = this; return r; } }\nprogram(() => { let id = 0; const a = new N(++id); print(`${a.with(++id).v} ${id}`); a.next = a.with(++id); print(`${a.next!.v} ${a.next!.next!.v} ${id}`); print(`${(a.next ?? new N(++id)).v} ${id}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nfunction link(p: N, q: N): N { if (p !== q) p.next = q; return p; }\nprogram(() => { let id = 0; const l: N[] = []; l.unshift(link(new N(++id), new N(++id))); print(`${l[0].v} ${l[0].next!.v} ${id}`); l.push(link(l.find((q) => q.v === 8) ?? new N(++id), new N(++id))); print(`${l[1].v} ${l[1].next!.v} ${id} ${l.length}`); });");
  });
  it("a call handed straight to a function is made once", async () => {
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nfunction link(p: N, q: N): N { p.next = q; return p; }\nprogram(() => { const l: N[] = [new N(1), new N(2), new N(3)]; const z = new N(7); const a = link(l.shift()!, z); print(`${a.v} ${l.length}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nfunction same(p: N): N { return p; }\nprogram(() => { const l: N[] = [new N(1), new N(2), new N(3)]; const a = same(l.shift()!); print(`${a.v} ${l.length}`); });");
    await same("class N { constructor(public v: number) {} }\nfunction up(p: N): N { p.v += 10; return p; }\nprogram(() => { const l: N[] = [new N(1), new N(2), new N(3)]; const a = up(l.shift()!); print(`${a.v} ${l.length}`); });");
    await same("class N { next: N | null = null; constructor(public v: number) {} }\nfunction link(p: N, q: N): N { if (p !== q) p.next = q; return p; }\nprogram(() => { const l: N[] = [new N(1), new N(2)]; const z = new N(7); const a = link(l.shift()!, l.shift() ?? z); print(`${a.v} ${a.next!.v}`); const b = link(link(z, a), l.shift() ?? a); print(`${b.v} ${b.next!.v} ${b.next!.next!.v}`); const c = link(l.shift() ?? z, l.shift() ?? new N(5)); print(`${c.v} ${c.next!.v}`); });");
  });
});
