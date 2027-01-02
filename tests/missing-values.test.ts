/**
 * A value that may be missing: a key a table has not got, a place past the end of a list, what an empty list gives, a row that was not
 * found. JavaScript says what each script prints; the simulator and the built map are held to it.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { agree, three } from "./allThree";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
const refused = (source: string) => compile(source).diagnostics.map((d) => `${d.line}: ${d.message}`);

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

/** The same of the simulator and of the built map, which read no place that is not there, and as the game show no line for an empty text. */
async function same(source: string): Promise<string[]> {
  const want = (await asJavaScript(source)).filter((line) => line !== ""), r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`), source).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, 40, { strings: r.strings });
  expect(sim.events.filter((e) => e.text !== undefined).map((e) => e.text!), source).toEqual(want);
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 40).printed.map((p) => p.text), source).toEqual(want);
  return want;
}

const prints = async (src: string, want: string[]) => expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });

describe("a table's look-up kept in a name", () => {
  it("is asked about under the name as where it stands", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 50, 7: 60 };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = PRICE[i]; print(\`\${x ?? 9} \${PRICE[i] ?? 9}\`); i = 7; }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 50, 7: 60 };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = PRICE[i]; print(\`\${x === undefined}\`); i = 7; }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 50, 7: 60 };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { if (PRICE[i] === undefined) print("none"); else print("some"); if (PRICE[i] != null) print("some"); else print("none"); i = 7; }
});`);
    await same(`const PRICE: Record<number, number | undefined> = { 0: 50, 7: 60 };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = PRICE[i]; print(\`\${x ?? 9} \${x === undefined}\`); i = 7; }
});`);
    await same(`const PRICE: Partial<Record<number, number>> = { 0: 50, 7: 60 };
program(() => {
  let i = 5, y: number | undefined;
  for (let k = 0; k < 2; k++) { y = PRICE[i]; print(\`\${y ?? 9} \${y === undefined} \${PRICE[i] === undefined}\`); i = 7; }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 50, 7: 60 };
program(() => {
  let i = 5; let x = PRICE[0];
  for (let k = 0; k < 2; k++) { x = PRICE[i]; print(\`\${x ?? 9}\`); i = 7; }
});`);
    await same(`const PRICE = new Map<number, number>([[0, 50], [7, 60]]);
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = PRICE.get(i); print(\`\${x ?? 9} \${PRICE.get(i) ?? 9} \${x === undefined}\`); i = 7; }
});`);
    await same(`const L: number[] = [10, 20, 30];
program(() => {
  let own = [1, 2, 3]; let i = 5;
  for (let k = 0; k < 2; k++) { const x = own[i]; print(\`\${x ?? 9} \${own[i] ?? 9}\`); i = 1; }
});`);
    await same(`const L = [[1,2],[3,4]];
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = L[1][i]; print(\`\${x ?? 9}\`); i = 1; }
});`);
  });
  it("is a text, a boolean, a fraction, a list of texts of the program's", async () => {
    await same(`const NAMES: Record<number, string> = { 0: "a", 7: "b" };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = NAMES[i]; print(\`\${x ?? "?"} \${NAMES[i] ?? "?"}\`); i = 7; }
});`);
    await same(`const T: Record<number, string | undefined> = { 0: "a", 7: "b" };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = T[i]; print(\`\${x ?? "?"} \${T[i] ?? "?"}\`); if (x === undefined) print("none"); i = 7; }
});`);
    await same(`const T = new Map<number, string>([[0, "a"], [7, "b"]]);
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = T.get(i); print(\`\${x ?? "?"} \${T.get(i) ?? "?"}\`); i = 7; }
});`);
    await same(`const T: Record<number, boolean | undefined> = { 0: false, 7: true };
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = T[i]; print(\`\${x ?? true} \${T[i] ?? true}\`); if (x === undefined) print("none"); i = 7; }
});`);
    await same(`const NAMES: Record<number, string> = { 0: "", 2: "two" }, L = ["a", "", "c"];
const nm = (i: number) => NAMES[i];
const ln = (i: number): string | undefined => { if (i === 1) return undefined; return L[i]; };
const say = (s: string) => s ?? "nil";
program(() => {
  let own = ["x", "y"];
  for (let i = 0; i < 4; i++) {
    const a = NAMES[i]; const b = L[i]; const c = own.pop(); const w = own[i];
    print(\`\${a ?? "-"} \${b ?? "-"} \${c ?? "-"} \${w ?? "-"} \${nm(i) ?? "-"} \${ln(i) ?? "-"} \${say(NAMES[i])} \${a === undefined} \${NAMES[i] === undefined} \${ln(i) !== undefined} \${L[i] === undefined}\`);
  }
});`);
    await same(`const NAMES: Record<number, string> = { 0: "", 2: "two" };
program(() => {
  let q = ["a", "", "c"]; let s = q.shift(); let out = "";
  while (s !== undefined) { out += \`[\${s}]\`; s = q.shift(); }
  print(out); let t = NAMES[1]; print(\`\${t ?? "none"}\`); let i = 2; t = NAMES[i]; print(\`\${t ?? "none"}\`); i = 3; t = NAMES[i]; print(\`\${t ?? "none"}\`); t = "z"; t += "y"; print(\`\${t ?? "none"}\`);
  let u: string | undefined = "a"; if (i > 2) u = undefined; print(\`\${u ?? "undef"}\`);
});`);
    await same(`const NAMES: Record<number, string> = { 0: "", 2: "two" };
const nm = (i: number) => NAMES[i]; const up = (s: string) => s.toUpperCase();
program(() => { let i = 0; while (i < 3) { let a = nm(2), b = nm(i); print(\`\${a ?? "-"} \${b ?? "-"} \${nm(2) ?? "x"} \${nm(1) ?? "x"} \${nm(i)?.toUpperCase() ?? "y"} \${b?.toUpperCase() ?? "z"}\`); a = b; i++; if (nm(i) === "two") print("2"); if (b === "") print("e"); if (NAMES[i] === "") print("bad"); } });`);
    await same(`const HALF: Record<number, number> = { 0: 1.5, 3: 0.25 };
program(() => { let i = 0; while (i < 4) { const v = HALF[i]; print(\`\${v === undefined} \${(v ?? fixed(9)) > fixed(1)} \${(HALF[i] ?? fixed(0.5)) < fixed(1)}\`); i++; } });`);
  });
  it("goes through a function, a parameter, a default, a field, a class, a pattern", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 50, 7: 60 };
const f = (i: number) => PRICE[i];
const g = (x: number) => x ?? 9;
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { const x = f(i); print(\`\${x ?? 9} \${f(i) ?? 9} \${g(PRICE[i])}\`); i = 7; }
});`);
    await same(`const T: Record<number, number | undefined> = { 0: 50, 7: 60 };
const f = (i: number) => T[i];
function g(i: number): number | undefined { if (i === 3) return undefined; return T[i]; }
program(() => {
  let i = 5;
  for (let k = 0; k < 4; k++) { const x = f(i), y = g(i); print(\`\${x ?? 9} \${f(i) ?? 9} \${x === undefined} \${y ?? 9} \${g(i) ?? 9} \${g(i) === undefined}\`); i = k == 0 ? 7 : k == 1 ? 3 : 0; }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
class Item { cost: number; n = 1; constructor(id: number) { this.cost = PRICE[id]; } price() { return this.cost ?? 77; } }
program(() => {
  for (let i = 0; i < 4; i++) { const it = new Item(i); print(\`\${it.price()} \${it.cost ?? 1}\`); const r = { c: PRICE[i], d: 4 }; print(\`\${r.c ?? 3} \${r.d}\`); const { c } = r; print(\`\${c ?? 8}\`); const { c: e = 6 } = r; print(\`\${e}\`); }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
function f(i: number) { if (i === 1) { return 5; } try { if (i === 2) return PRICE[i]; i++; return PRICE[i]; } finally { i = 7; } }
const g = (i: number, d = 40) => d + i;
const h = (i: number, d?: number) => (d ?? 50) + i;
const k = (x: number | undefined) => { if (x === undefined) return "no"; return \`y\${x}\`; };
program(() => {
  for (let i = 0; i < 5; i++) { print(\`\${f(i) ?? 9} \${g(i, PRICE[i])} \${h(i, PRICE[i])} \${k(PRICE[i])} \${k(f(i))}\`); }
  let j = 0; while (f(j) !== undefined) j++; print(\`\${j}\`);
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
const outer = (i: number) => mid(PRICE[i]);
const mid = (x: number) => { const y = x; return y ?? 44; };
class Shop { stock = 3; last: number | undefined = undefined; price(i: number) { return PRICE[i]; } buy(i: number) { const p = this.price(i); this.last = p; if (p === undefined) return false; this.stock -= 1; return true; } best(a: number, b: number) { return this.price(a) ?? this.price(b); } }
program(() => {
  const s = new Shop();
  for (let i = 0; i < 4; i++) { print(\`\${outer(i)} \${s.price(i) ?? 1} \${s.buy(i)} \${s.stock} \${s.last ?? "-"} \${s.best(i, i + 1) ?? 5}\`); const f = (n: number) => (n > 2 ? undefined : n); const v = f(i); print(\`\${v ?? 70}\`); }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => {
  let x = 5; let i = 0; while (i < 4) { print(\`\${x ?? "none"}\`); x = PRICE[i]; if (i === 2) x += 2; i++; } print(\`\${x ?? "none"}\`);
  let a = PRICE[1], b = PRICE[2]; print(\`\${a ?? "na"} \${b ?? "nb"}\`); const [c, d] = [PRICE[1], PRICE[0]]; print(\`\${c ?? "nc"} \${d ?? "nd"}\`);
  const o = { p: PRICE[1], q: { r: PRICE[3] } }; print(\`\${o.p ?? "np"} \${o.q.r ?? "nr"}\`); const o2 = { ...o }; print(\`\${o2.p ?? "np2"}\`); o.p = PRICE[0]; print(\`\${o.p ?? "np"} \${o2.p ?? "np2"}\`);
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
const PR = (i: number) => PRICE[i];
program(() => {
  let a = PR(1), b = PR(2); [a, b] = [b, a]; print(\`\${a ?? "na"} \${b ?? "nb"}\`);
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
function f(x?: number) { if (x === undefined) x = 4; return x; }
function g(x: number | undefined) { x ??= 4; return x + 1; }
function h(x: number) { x ??= 4; return x + 1; }
program(() => { for (let i = 0; i < 3; i++) print(\`\${f(PRICE[i])} \${g(PRICE[i])} \${h(PRICE[i])}\`); print(\`\${f()} \${f(undefined)} \${g(undefined)}\`); });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
function f(x?: number) { if (x === undefined) x = 4; return x; }
program(() => { let y: number | undefined = undefined; for (let i = 0; i < 3; i++) { print(\`\${f(y)}\`); y = i; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
const g = (n: number, d = 40) => { d += n; return d; };
const k = (n: number, d = 40) => n + d;
program(() => { let i = 0; while (i < 3) { print(\`\${g(i)} \${g(i, PRICE[1])} \${g(i, 2)} \${k(i, PRICE[1])} \${k(i, undefined)} \${k(i, PRICE[2])}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
function rec(i: number): number | undefined { if (i > 6) return PRICE[i]; if (PRICE[i] === undefined) return rec(i + 1); return PRICE[i]; }
program(() => { for (let i = 0; i < 9; i++) print(\`\${rec(i) ?? -1}\`); });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
class A { price(i: number) { return i; } } class B extends A { price(i: number) { return PRICE[i]; } }
abstract class C { abstract cost(i: number): number; twice(i: number) { return this.cost(i) ?? 5; } } class D extends C { cost(i: number) { return PRICE[i]; } }
program(() => { let i = 0; const a: A = new A(), b: A = new B(), d = new D(); while (i < 4) { print(\`\${a.price(i) ?? 9} \${b.price(i) ?? 9} \${d.cost(i) ?? 8} \${d.twice(i)}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => { const ids = [0, 1, 2, 3]; ids.push(7); let s = 0; ids.forEach((k) => { const x = PRICE[k]; if (x === undefined) return; s += x; }); print(\`\${s} \${ids.filter((k) => PRICE[k] !== undefined).length} \${ids.some((k) => PRICE[k] === undefined)} \${ids.reduce((a, k) => a + (PRICE[k] ?? 1000), 0)}\`); });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
type R = { c: number; d: number };
const say = (n = 5) => n + 1; const opt = (n?: number) => n ?? 7; const top = (r: R): number | undefined => { if (r.d > 1) return undefined; return r.c; };
program(() => { let i = 0; let best: number | undefined; let names = ["a"]; names.push("b"); while (i < 3) { const r: R = { c: PRICE[2], d: i }; const cost = r.c; if (i === 1) best = cost; print(\`\${say(r.c)} \${opt(r.c)} \${top(r) ?? 9} \${best ?? "-"} \${say(cost)}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
interface Priced { cost(i: number): number; }
class A implements Priced { cost(i: number) { return PRICE[i]; } } class B implements Priced { cost(i: number) { return i; } }
const ask = (p: Priced, i: number) => { const c = p.cost(i); return c ?? 9; };
program(() => { const a = new A(), b = new B(); let i = 0; while (i < 3) { print(\`\${ask(a, i)} \${ask(b, i)}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => { let i = 0; const ys = [3, 4]; ys.push(5); let xs = [0, 0, 0]; while (i < 3) { xs[i] = ys[i]; i++; } i = 0; while (i < 3) { print(\`\${xs[i] ?? 9} \${ys[i + 1] ?? 9}\`); i++; } });`);
  });
  it("is given where there is none, or tested, or compared", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => {
  let i = 0;
  while (i < 4) { let x = PRICE[i]; x ??= 100; print(\`\${x}\`); let y: number | undefined = PRICE[i]; y ??= 5 + i; print(\`\${y}\`); let z = PRICE[i]; if (z == null) z = 1; else z += 1; print(\`\${z ?? 9}\`); i++; }
  let own = [1, 2, 3]; own.push(4); own[i] ??= 7; own[0] ??= 7; print(\`\${own[4]} \${own[0]} \${own.length}\`);
});`);
    await same(`const PRICE: Partial<Record<number, number>> = { 0: 0, 2: 60 };
const F: Record<number, number> = { 0: 1.5, 3: 0.25 };
const B: Record<string, number> = { a: 1, b: 0 };
program(() => {
  const ks = ["a", "b", "c"] as const; let j = 0;
  for (let i = 0; i < 4; i++) { const x = PRICE[i]; if (x) print("t"); if (!x) print("f"); if (x != null && x > 5) print("big"); print(\`\${(x ?? 1) + 1}\`); const y = (PRICE[i] ?? 0) + (PRICE[i + 1] ?? 100); print(\`\${y}\`); if (!(PRICE[i] === undefined || PRICE[i] === 0)) print("p"); }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 }; const ON: Partial<Record<number, boolean>> = { 1: true, 2: false };
program(() => {
  for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) { let x = PRICE[i]; const o = ON[i]; try { if (x === undefined) throw new Error("no"); print(\`\${x}\`); } catch (e) { x = 1; print(\`c\${x ?? 0}\`); } finally { print(\`f\${x ?? 9} \${o ?? "?"} \${o === false} \${o ?? true} \${ON[i] === undefined}\`); } do { x = undefined as unknown as number; } while (x !== undefined); print(\`\${x === undefined}\`); }
});`);
    await same(`program(() => {
  let q = [5, 0, 7]; let i = 0;
  const next = () => { i++; return i - 1; };
  const a = q[next()]; print(\`\${a ?? 9} \${i}\`); print(\`\${q[next()] ?? 9} \${i}\`); if (q[next() + 5] === undefined) print(\`u \${i}\`);
  const b = q.at(-1); const c = q.at(-4); print(\`\${b ?? 9} \${c ?? 9} \${q.at(-next()) ?? 1} \${i}\`);
  let bs = [true, false]; const d = bs[1]; const e = bs[i]; const f = bs.pop(); const g = bs.pop(), h = bs.pop(); print(\`\${d ?? true} \${e ?? true} \${f ?? true} \${g ?? false} \${h ?? true}\`);
  q[0] ??= 3; print(\`\${q.length}\`); const z = q.shift() ?? q.shift(); print(\`\${z ?? 0} \${q.length}\`);
});`);
  });
  it("is kept through waits, by functions kept as values and by tasks", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(async () => {
  let i = 0; let last = PRICE[1];
  const show = (x: number) => { print(\`\${x ?? "none"} \${last ?? "none"}\`); };
  while (i < 4) { const x = PRICE[i]; await nextFrame(); show(x); last = x; i++; await nextFrame(); if (x === undefined) print(\`\${i} missing\`); }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 }, L = ["a", "", "c"];
async function late(i: number) { await nextFrame(); return PRICE[i]; }
async function lt(i: number): Promise<string | undefined> { await nextFrame(); if (i > 2) return undefined; return L[i]; }
program(async () => {
  for (let i = 0; i < 4; i++) { const x = await late(i); const s = await lt(i); await nextFrame(); print(\`\${x ?? 9} \${s ?? "-"} \${(await late(i)) ?? 8} \${(await lt(i)) ?? "+"}\`); if ((await late(i)) === undefined) print("miss"); }
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
let log = 0;
async function job(id: number, x?: number) { for (let i = 0; i < 3; i++) { await nextFrame(); if (x !== undefined) print(\`\${id}:\${x}\`); else print(\`\${id}:none\`); x = i === 1 ? undefined : PRICE[id + i]; } }
program(async () => { start(job(1, PRICE[1])); start(job(2, PRICE[2])); let i = 3; start(job(i, PRICE[i])); start(job(0)); let w = 0; while (w < 6) { w++; await nextFrame(); } print("end"); });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => {
  let fs: (() => number)[] = [];
  for (let i = 0; i < 4; i++) { const x = PRICE[i]; const f = () => x ?? 99; fs.push(f); }
  for (const f of fs) print(\`\${f()}\`);
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 }, L = ["a", "", "c"];
program(() => {
  let gets: (() => number)[] = []; let sets: ((v: number) => void)[] = [];
  let says: (() => string)[] = [];
  for (let i = 0; i < 4; i++) { let x = PRICE[i]; const c = L[i]; gets.push(() => x ?? 99); sets.push((v) => { if (x === undefined) x = PRICE[v]; else x += v; }); says.push(() => c ?? "none"); }
  for (const f of gets) print(\`\${f()}\`);
  for (const f of sets) f(2);
  for (const f of gets) print(\`\${f()}\`);
  for (const f of says) print(\`[\${f()}]\`);
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
function* walk() { for (let i = 0; i < 4; i++) yield PRICE[i]; }
program(() => {
  for (const x of walk()) print(\`\${x ?? "none"}\`);
  for (const i of [0, 1, 2]) { const x = PRICE[i]; print(\`\${x ?? "none"}\`); }
  const xs = [0, 1, 2].map((i) => PRICE[i]); for (const x of xs) print(\`\${x ?? "none"}\`);
});`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
// each kind of loop, closures over a kept look-up, and arrays of functions
program(async () => { const fs: (() => string)[] = []; for (let i = 0; i < 4; i++) { let x = PRICE[i]; fs.push(() => { const s = \`\${x ?? "-"}\`; x = PRICE[i + 1]; return s; }); } for (const f of fs) print(\`\${f()} \${f()}\`); let k = 0, x = PRICE[k]; const set = (i: number) => { x = PRICE[i]; }; while (k < 4) { set(k); await nextFrame(); print(\`\${x === undefined ? "u" : x}\`); k++; } });`);
  });
  it("is asked about in every way at once", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => { let i = 0; outer: while (i < 5) { i++; let x = PRICE[i - 1]; try { if (x === undefined) continue outer; x += 1; } finally { print(\`f\${x ?? "u"}\`); } for (let x = 0; x < 2; x++) { if (x === 1) continue outer; print(\`\${x}\`); } } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => { let i = 0; while (i < 4) { const a = PRICE[i], b = PRICE[i + 1]; const c = a ?? b ?? 3; const d = (i > 1 ? a : b) ?? 4; const e = a !== undefined && b === undefined ? 1 : a === undefined ? 2 : 3; let f = a; f ??= b; f ??= 6; print(\`\${c} \${d} \${e} \${f} \${a === b} \${a == null || a < 1}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
const TABLE: Partial<Record<string, number>> = { a: 0, c: 3 }; const M = new Map<number, string>([[1, ""], [3, "three"]]); const F: Record<number, boolean> = { 1: false, 2: true };
program(() => { let i = 0; const ks = ["a", "b", "c"]; while (i < 4) { const m = M.get(i), f = F[i]; print(\`\${m ?? "none"} \${f ?? "none"} \${f === undefined ? 1 : f ? 2 : 3} \${m === undefined} \${m === ""}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
class Shop { last = 0; best?: number; constructor(public n: number) {} look(i: number) { const p = PRICE[i]; if (p !== undefined) this.last = p; this.best = p; return p; } }
program(() => { const a = new Shop(0), b = new Shop(1); let i = 0; while (i < 4) { const p = a.look(i), q = b.look(i + 1); print(\`\${p ?? "-"} \${q ?? "-"} \${a.last} \${b.last} \${a.best ?? "x"} \${b.best ?? "x"}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => { let i = 0; let total = 0; for (const k of [0, 1, 2, 3]) { const p = PRICE[k + i]; if (p == null) { total += 1000; continue; } total += p; } print(\`\${total}\`); const g = (k: number) => { const p = PRICE[k]; if (p === undefined) return "no"; return \`\${p}\`; }; while (i < 3) { print(g(i)); i++; } });`);
  });
  it("is printed as a text or a number, whichever it comes to", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 };
program(() => { let i = 0; const q = [1, 2]; q.push(3); while (i < 4) { const x = PRICE[i]; print(\`\${x === undefined ? "u" : x} \${x !== undefined ? x + 1 : "none"} \${i > 1 ? q.shift()! : "keep"} \${q.length} \${i < 1 ? "a" : i < 2 ? i : i === 3}\`); i++; } });`);
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 }; const N: Record<number, string> = { 1: "one" };
program(async () => { let i = 0; const name = (k: number) => N[k]; while (i < 4) { const x = PRICE[i], n = N[i]; const s = \`\${n === undefined ? i : n}|\${n ? n : x ? x : false}\`; await nextFrame(); print(s); print(\`\${name(i) === undefined ? i * 2 : name(i)} \${(i % 2 ? "odd" : i)}\`); i++; } });`);
    await same(`program(() => { let i = 0; while (i < 2) { print(\`\${i ? i : false}\`); print(\`\${i ? true : 7}\`); i++; } });`);
  });
  it("is nothing where every row, and each ?? in turn, has none", async () => {
    await same(`const PRICE: Record<number, number> = { 0: 0, 2: 60, 7: 5 }, ALT: Record<number, number> = { 1: 11, 2: 12 };
program(() => {
  let n = 0; const next = () => { n++; return n; };
  for (let i = 0; i < 4; i++) { const x = PRICE[i] ?? ALT[i]; print(\`\${x ?? 9} \${PRICE[i] ?? ALT[i] ?? next()}\`); const c = i % 2 === 0 ? PRICE[i + 1] : ALT[i]; print(\`\${c ?? next()} \${(i > 1 ? PRICE[i] : ALT[i]) ?? next()}\`); }
  print(\`\${n}\`);
});`);
    await same(`const T = [[1, 2, 3], [4], [5, 6]];
program(() => {
  let n = 0; let g = [[1, 2], [3, 4]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) { const x = T[i][j]; if (j < 3) print(\`\${i} \${j} \${x ?? -1} \${T[i][j] ?? -1} \${T[i][j] === undefined}\`); let a = i % 2, b = j; b += n; const y = g[a][b]; print(\`\${y ?? -1} \${g[a][b] ?? -1}\`); }
});`);
    await same(`const U = [[1], [0, 2]];
program(() => {
  let y = 0;
  while (y < 3) { let x = 0; while (x < 3) { print(\`\${U[y][x] ?? -2}\`); const b = U[y][x]; if (b === undefined) print("q"); print(\`\${b ?? 8}\`); x++; } y++; if (y === 2) break; }
});`);
    await same(`const G = [[1, 0, 3], [4, 5, 6]], U = [[1], [0, 2]], R: Record<number, number[]> = { 1: [1, 2], 3: [4, 0] };
program(() => {
  let y = 0;
  while (y < 4) { let x = 0; while (x < 4) { print(\`\${G[y]?.[x] ?? -1} \${U[y]?.[x] ?? -2}\`); const a = G[y]?.[x], b = U[y]?.[x]; print(\`\${a ?? 7} \${b ?? 8}\`); x++; } y++; }
});`);
  });
});

describe("what a list, a Map or a search gives", () => {
  it("is nothing where there is none: at, pop, shift, get, find", async () => {
    await same(`program(() => {
  let q = [5, 6]; const m = new Map<number, number>(); m.set(1, 0); 
  for (let k = 0; k < 4; k++) { const n = q.pop(); print(\`\${n ?? 9} \${n === undefined}\`); if (n) print("t"); const g = m.get(k); print(\`\${g ?? 9} \${g === undefined} \${m.get(k) === undefined}\`); }
});`);
    await same(`program(() => {
  let q = [5, 6]; 
  for (let k = 0; k < 4; k++) { const n = q.at(k); const h = q.shift(); print(\`\${n ?? 9} \${n === undefined} \${h ?? 9} \${h === undefined}\`);  }
});`);
    await same(`const P = new Map<number, number>([[0, 50], [7, 60]]);
program(() => {
  let i = 5;
  for (let k = 0; k < 2; k++) { if (P.get(i) === undefined) print("none"); if (P.get(i) != null) print("some"); if (P.get(i) === 0) print("zero"); if (P.get(i)) print("yes"); if (!P.get(i)) print("no"); i = 7; }
});`);
    await same(`program(() => {
  let q = [5, 0, 7]; let n: number | undefined; let s = "";
  while ((n = q.pop()) !== undefined) { s += \`\${n} \`; }
  print(s); print(\`\${n ?? -1}\`);
  let r = [1, 2]; for (let m = r.shift(); m !== undefined; m = r.shift()) print(\`m\${m}\`);
});`);
    await same(`program(() => {
  let q = ["a", "", "c"]; let n: string | undefined; let out = "";
  while ((n = q.shift()) !== undefined) out += \`[\${n}]\`;
  print(out); let r = [3, 0, 4]; let m: number | undefined = undefined; let c = 0;
  while ((m = r.shift()) != null) { c += m; if (m === 0) continue; print(\`\${m}\`); }
  print(\`\${c} \${m === undefined}\`);
});`);
    await same(`const T = [{ id: 1, n: 5, name: "a" }, { id: 2, n: 0, name: "" }];
program(() => {
  for (let k = 1; k < 4; k++) { const t = T.find((r) => r.id === k); const n = t?.n, s = t?.name; print(\`\${n ?? 9} \${n === undefined} \${t?.n ?? 9} \${t?.name ?? "?"} \${s ?? "?"}\`); }
});`);
    await same(`const f = (n: number): string | undefined => n === 1 ? "one" : undefined;
program(() => {
  let s = "ab";
  for (let i = 0; i < 3; i++) { print(\`\${f(i) ?? "none"} \${s[i]?.toUpperCase() ?? "?"} \${s[i] ?? "?"}\`); const c = s[i]; print(\`\${c ?? "x"}\`); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }]; rows.push({ cost: 7, name: "y", on: true });
  for (let i = 0; i < 4; i++) { const t = rows.find((r) => r.cost === i * 5); const c = t?.cost, n = t?.name, o = t?.on; print(\`\${c ?? 9} \${n ?? "n"} \${o ?? true} \${c === undefined} \${t === undefined}\`); switch (t?.cost) { case 0: print("zero"); break; case undefined: print("u"); break; default: print("d"); } }
});`);
    await same(`program(() => { let i = 0; let own = ["a", "b"]; own.push("c"); while (i < 5) { const c = own[i]; print(\`\${own[i]?.toUpperCase() ?? "-"} \${c?.toUpperCase() ?? "-"} \${c?.length ?? 9} \${own[i]?.length ?? 8}\`); if (own.at(i) === undefined) print("un"); i++; } });`);
    await same(`program(() => { let i = 0; let own = ["a", "b"]; own.push("c"); const L = ["x", ""]; while (i < 5) { const c = own[i]; print(\`\${own[i]?.toUpperCase().length ?? 7} \${L[i]?.length ?? 6}\`); if ((c?.length ?? 0) > 0) print("long"); if (c?.startsWith("b") ?? false) print("sb"); if (own[i]?.startsWith("a")) print("sa"); i++; } });`);
    await same(`program(() => {
  const g: number[][] = [[1, 0, 3], [4]]; g.push([7, 8]); g[0].push(9); let n = 0;
  for (let i = 0; i < 5; i++) { const y = i + n; print(\`\${g[y]?.[i] ?? -1} \${g[y]?.length ?? 0}\`); }
});`);
  });
  it("is worked out only on the side of a ?: that is taken", async () => {
    await same(`program(() => {
  let xs = [1, 2, 3], calls = 0; let c = false;
  const see = (n: number) => { calls++; return n > 1; };
  const x = c ? xs.find((n) => see(n)) : 7;
  print(\`\${x ?? 9} \${calls}\`);
});`);
    await same(`program(async () => {
  let xs = [1, 2, 3]; let calls = 0; const c = () => { calls++; return calls % 2 === 0; }; let i = 0;
  while (i < 4) { const x = c() ? xs.find((v) => { calls += 10; return v > i; }) : 7; print(\`\${x ?? -1} \${calls}\`); const y = c() ? xs.pop() : undefined; print(\`\${y ?? -1} \${xs.length}\`); const z: number | undefined = i > 1 ? undefined : c() ? xs[i] : xs[9]; print(\`\${z ?? -2}\`); await nextFrame(); i++; }
});`);
  });
  it("goes to the default of a switch, or to case undefined", async () => {
    await same(`program(() => {
  let m = new Map<number, number>(); let i = 3;
  switch (m.get(i)) { case 0: print("zero"); break; case 1: print("one"); break; default: print("def"); }
  m.set(3, 0);
  switch (m.get(i)) { case 0: print("zero"); break; case undefined: print("undef"); break; default: print("def"); }
});`);
    await same(`const N: Record<number, string> = { 1: "", 3: "x" };
program(() => {
  const m = new Map<number, number>(); m.set(1, 0); m.set(2, 5); let i = 0;
  while (i < 4) {
    switch (m.get(i)) { case 0: print("zero"); break; case 5: print("five"); break; default: print("def"); }
    const x = m.get(i); switch (x) { case 0: print("a"); break; default: print("b"); }
    switch (N[i]) { case "": print("empty"); break; case "x": print("X"); break; default: print("D"); }
    switch (N[i]) { case "x": print("X"); break; case undefined: print("U"); break; default: print("D"); }
    const t = N[i]; switch (t) { case "": print("E"); break; case undefined: print("U"); }
    i++;
  }
});`);
  });
  it("goes into a row as nothing", async () => {
    await same(`program(() => {
  let rows = [{ a: 1, b: 2 }]; const m = new Map<number, number>(); m.set(1, 5);
  rows.unshift({ a: m.get(1) ?? 0, b: 3 }); rows.unshift({ a: m.get(1)!, b: 3 });
  print(\`\${rows[0].a} \${rows[1].a}\`);
});`);
    await same(`program(() => {
  const m = new Map<number, number>(); m.set(1, 7); let rows: { a: number; b?: number }[] = [{ a: 1, b: 2 }]; let k = 0;
  while (k < 3) { rows.unshift({ a: k, b: m.get(k) }); rows.splice(1, 1, { a: 5, b: m.get(k + 1) }); rows.push({ a: 6, b: m.get(k) }); k++; }
  let s = ""; for (const r of rows) s += \`\${r.a},\${r.b ?? "-"} \`; print(s);
});`);
  });
});

describe("a row that may not be there", () => {
  it("is told from one that is, by ?., by a test and against undefined", async () => {
    await same(`const T = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }];
program(() => {
  for (let i = 0; i < 3; i++) { print(\`\${T[i]?.cost ?? 9} \${T[i]?.name ?? "none"} \${T[i]?.on ?? true}\`); const c = T[i]?.cost; const n = T[i]?.name; print(\`\${c ?? 9} \${n ?? "none"}\`); if (T[i] === undefined) print("no"); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }]; rows.push({ cost: 7, name: "y", on: true });
  for (let i = 0; i < 4; i++) { const c = rows[i]?.cost; print(\`\${c ?? 9} \${rows[i]?.name ?? "none"} \${rows[i]?.cost ?? 8}\`); if (rows[i] === undefined) print("no"); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }]; rows.push({ cost: 7, name: "y", on: true });
  for (let i = 0; i < 4; i++) { const t = rows[i]; print(\`\${t?.cost ?? 9} \${t?.name ?? "n"}\`); const c = t?.cost; print(\`\${c ?? 3}\`); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "" }, { cost: 5, name: "x" }]; rows.push({ cost: 7, name: "y" });
  for (let i = 2; i < 5; i++) { if (rows[i] === undefined) print(\`no \${i}\`); const t = rows[i]; if (t === undefined) print(\`n \${i}\`); if (rows[i] != null) print("y"); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "" }, { cost: 5, name: "x" }]; rows.push({ cost: 7, name: "y" });
  for (let i = 2; i < 5; i++) { if (rows[i]) print("y"); if (!rows[i]) print("n"); }
});`);
    await same(`const T = [{ cost: 0, name: "" }, { cost: 5, name: "x" }];
program(() => {
  for (let i = 1; i < 4; i++) { if (T[i] === undefined) print(\`no \${i}\`); if (T[i] != null) print("y"); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "", pos: { x: 1 }, n: 3 }, { cost: 5, name: "x", pos: { x: 2 }, n: 4 }]; rows.push({ cost: 7, name: "y", pos: { x: 3 }, n: 4 });
  let cur = rows[0]; let k = 0; const next = () => { k++; return k; };
  for (let i = 0; i < 5; i++) { print(\`\${cur?.cost ?? 9} \${cur ? cur.name : "?"}\`); cur = rows[i + 1]; if (!cur) print("gone"); if (rows[i]?.pos.x === 2) print("two"); if ((rows[i]?.cost ?? 0) > 4) print("dear"); print(\`\${rows[next()]?.name ?? "-"} \${k}\`); print(\`\${rows[i]?.pos.x ?? 0}\`); if (rows[i]?.cost === undefined) print("un"); }

});`);
    await same(`const T = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }];
program(() => {
  for (let i = 0; i < 3; i++) { const t = T[i]; print(\`\${t?.cost ?? 9} \${t?.name ?? "none"} \${t?.on ?? true}\`); const c = t?.cost; const n = t?.name; const o = t?.on; print(\`\${c ?? 9} \${n ?? "none"} \${o ?? true} \${c === undefined} \${n === undefined} \${o === undefined}\`); }
});`);
    await same(`const T = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }];
program(() => {
  for (let i = 0; i < 3; i++) { const t = T[i]; if (t === undefined) print("no"); else print(\`yes \${t.cost}\`); if (!t) print("no2"); if (T[i]) print("yes2"); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, name: "", on: false }, { cost: 5, name: "x", on: true }]; rows.push({ cost: 7, name: "y", on: true });
  for (let i = 0; i < 4; i++) { const t = rows[i]; if (t === undefined) print("no"); else print(\`yes \${t.cost}\`); if (!t) print("no2"); const c = rows[i]?.cost; print(\`\${c ?? 9} \${rows[i]?.name ?? "none"}\`); }
});`);
    await same(`program(() => {
  const rows = [{ cost: 0, on: false, u: 1 }, { cost: 5, on: true, u: 2 }]; rows.push({ cost: 0, on: false, u: 3 });
  let y = 0;
  while (y < 5) { if (rows[y]?.cost === 0) print("zero"); if (rows[y]?.on === false) print("off"); if (rows[y]?.on) print("on"); if (!rows[y]?.on) print("noton"); const t = rows[y]; if (t?.cost === 0) print("z2"); if (t && t.cost > 1) print("b"); if (rows[y]?.cost !== 5) print("not5"); if ((rows[y]?.cost ?? -1) >= 0) print("is"); y++; }
});`);
  });
});

describe("a list written out or gone through", () => {
  it("with as const, and with its places", async () => {
    await same(`const A = 3, B = 4;
program(() => { for (const t of [A, B] as const) print(\`\${t}\`); for (const t of [A, B]) print(\`\${t}\`); });`);
    await same(`const A = 3, B = 4;
program(() => { let k = 1; for (const t of [A, B] as const) { if (t === 3) continue; print(\`\${t}\`); } for (const t of [k, B] as const) print(\`\${t}\`); for (const t of [A, B, k]) print(\`\${t}\`); const xs = [A, k] as const; print(\`\${xs[k]}\`); });`);
    await same(`program(() => { let list = [3, 4]; for (const [i, v] of list.entries()) print(\`\${i} \${v}\`); });`);
    await same(`const S = { a: 1 };
program(async () => {
  let list = [3, 4]; const rows = [{ a: 1 }, { a: 2 }]; rows.push({ a: 3 }); const g = [[1, 2], [3, 4]]; const names = ["x", "y"]; let fs: (() => string)[] = [];
  for (const [i, v] of list.entries()) { if (i === 0) list.push(9); print(\`\${i} \${v}\`); fs.push(() => \`f\${i}\${v}\`); await nextFrame(); if (v === 9) break; }
  for (const [i, { a }] of rows.entries()) { if (i === 1) continue; print(\`\${i} \${a}\`); }
  for (const [i, r] of rows.entries()) r.a += i; for (const [, r] of rows.entries()) print(\`\${r.a}\`);
  for (const [i, r] of g.entries()) for (const [j, c] of r.entries()) print(\`\${i}\${j} \${c}\`);
  for (const [i] of list.filter((x) => x > 3).entries()) print(\`i\${i}\`);
  for (const f of fs) print(f());
});`);
    await same(`program(() => { const names = ["x", "y"]; names.push("z"); for (const [i, n] of names.entries()) { if (i === 1) names.push("w"); print(\`\${i} \${n}\`); } });`);
  });
});

/** The same, and the simulator has no place past the end to tell of, since the script asks. */
async function sameAsked(source: string): Promise<void> {
  await same(source);
  expect(simulatePrograms(compile(source).ir, 40, {}).faults.map((f) => f.message), source).toEqual([]);
}

describe("a text that may be missing", () => {
  it("is asked of a field, whether or not its type says that it may be", async () => {
    await sameAsked(`program(() => { const xs = ["a"]; xs.push("b"); for (let i = 0; i < 3; i++) { const p: { cur?: string } = { cur: xs[i] }; print(p.cur === undefined ? "end" : "some"); } });`);
    await sameAsked(`program(() => { const xs = ["a"]; xs.push("b"); for (let i = 0; i < 4; i++) { const p = { cur: xs[i] }; print(p.cur === undefined ? "end" : p.cur); } });`);
    await sameAsked(`program(() => { const rs: { n?: string; k: number }[] = []; rs.push({ k: 1 }); rs.push({ k: 2, n: "" }); rs.push({ k: 3, n: "c" }); for (const r of rs) print(r.n === undefined ? "u" : \`[\${r.n}]\`); for (const r of rs) print(r.n ?? "dd"); rs[2].n = undefined; print(rs[2].n === undefined ? "u" : "s"); });`);
  });
  it("is told from the empty text", async () => {
    await sameAsked(`program(() => { const xs = ["a", ""]; xs.push("b"); for (let i = 0; i < 4; i++) { const s = xs[i]; print(s === undefined ? "end" : \`[\${s}]\`); } });`);
    await sameAsked(`program(() => { let s: string | undefined; const xs = ["", "b"]; for (let i = 0; i < 4; i++) { print(s === undefined ? "none" : \`[\${s}]\`); s = i < 2 ? xs[i] : i === 2 ? undefined : "z"; } });`);
    await sameAsked(`program(() => { let s: string | null = null; for (let i = 0; i < 4; i++) { print(s === null ? "none" : \`[\${s}]\`); if (s) print("t"); else print("f"); s = i === 1 ? null : i === 0 ? "" : \`n\${i}\`; } });`);
    await sameAsked(`program(() => { const xs = ["", "a"]; xs.push("z"); let a: string | undefined, b: string | undefined; for (let i = 0; i < 4; i++) { b = xs[i]; print(a === b ? "same" : "diff"); print(a === xs[i + 1] ? "same" : "diff"); a = xs[i + 1]; } });`);
    await sameAsked(`program(() => { const xs = ["", "a"]; xs.push("z"); for (let i = 0; i < 4; i++) { const s: string | undefined = xs[i]; print(s ? "t" : "f"); print(!s ? "t" : "f"); print(s === "" ? "t" : "f"); print(s !== "" ? "t" : "f"); print(s === "z" ? "t" : "f"); } });`);
    await sameAsked(`program(() => { const xs = ["", "a"]; xs.push("z"); for (let i = 0; i < 4; i++) { switch (xs[i] as string | undefined) { case "": print("empty"); break; case undefined: print("undef"); break; case "a": print("A"); break; default: print("dd"); } } });`);
  });
  it("is a parameter like any other where nothing is missing", async () => {
    await sameAsked(`function log(msg: string | undefined) { print(\`> \${msg}\`); }
program(() => { const xs = ["a"]; xs.push("b"); for (let i = 0; i < 2; i++) log(xs[i]); });`);
    await sameAsked(`class Hero { name: string | undefined; constructor(name?: string) { this.name = name; } }
program(() => { const xs = ["a"]; xs.push("b"); for (let i = 0; i < 2; i++) { const h = new Hero(xs[i]); print(\`\${h.name}\`); } });`);
    await sameAsked(`function log(m: string | undefined) { let u = m; const o = { m }; const { m: q } = o; const g = () => m; print(\`\${u}\`); print(\`\${o.m}\`); print(\`\${q}\`); print(\`\${g()}\`); switch (m) { case "a": print("is a"); break; default: print("not"); } }
program(() => { const xs = ["a"]; xs.push("b"); for (let i = 0; i < 2; i++) log(xs[i]); });`);
  });
  it("goes through functions, lists and generators", async () => {
    await same(`function f(s = "dflt", t?: string) { print(s); print(t ?? "no t"); }
program(() => { const xs = ["a", ""]; for (let i = 0; i < 3; i++) { f(xs[i], xs[i]); f(undefined); f(); f("q", "r"); } });`);
    await same(`function id(s: string | undefined): string | undefined { return s; }
function up(s?: string): string | undefined { return s?.toUpperCase(); }
program(() => { const xs = ["", "a"]; xs.push("z"); for (let i = 0; i < 4; i++) { const s = id(id(xs[i])); print(s === undefined ? "none" : \`[\${s}]\`); print(up(xs[i]) ?? "none"); print(up(up(xs[i])) === undefined ? "none" : "some"); } });`);
    await same(`program(() => { const xs = ["a"]; xs.push("b"); const ys: string[] = []; for (let i = 0; i < 4; i++) ys.push(xs[i]); for (const y of ys) print(y === undefined ? "none" : y); });`);
    await same(`program(() => { const xs = ["a"]; xs.push("b"); const ys: string[] = []; for (let i = 0; i < 4; i++) ys.push(xs[i]); for (let i = 0; i < 4; i++) print(ys[i] === undefined ? "none" : ys[i]); });`);
    await same(`function* g(xs: string[]) { for (let i = 0; i < 3; i++) yield xs[i]; }
program(() => { const xs = ["a"]; xs.push("b"); for (const t of g(xs)) print(t === undefined ? "none" : t); });`);
    await same(`program(() => { const xs = ["a"]; xs.push("b"); const fs: ((i: number) => string)[] = [(i) => xs[i], (i) => xs[0]]; for (let i = 0; i < 4; i++) { const t = fs[i % 2](i); print(t === undefined ? "none" : t); } });`);
    await same(`program(() => { const xs = ["a"]; xs.push("b"); const fs = [(i: number) => xs[i], (i: number) => xs[0]]; for (let i = 0; i < 4; i++) { const t = fs[i % 2](i); print(t === undefined ? "none" : t); print(fs[i % 2](i) ?? "dd"); } });`);
    await same(`program(() => { const xs = ["a"]; xs.push("b"); for (let i = 0; i < 3; i++) { const s: string | undefined = xs[i]; const t = \`\${s ?? ""}\`; print(t === "" ? "e" : "n"); if (s === "") print("empty"); } });`);
  });
  it("is asked of what a method gives of it, and of a character", async () => {
    await sameAsked(`program(() => { const xs = ["a"]; xs.push(""); for (let i = 0; i < 3; i++) { const s: string | undefined = xs[i]; const u = s?.toUpperCase(); print(u === undefined ? "none" : \`[\${u}]\`); print(\`\${s?.length ?? -1}\`); print(s?.slice(0, 1) ?? "nn"); } });`);
    await sameAsked(`program(() => { let s = "ab"; s += "c"; for (let i = 0; i < 5; i++) { const c = s[i]; print(c === undefined ? "end" : c); print(s.at(i - 4) ?? "neg"); print(s.charAt(i) === "" ? "E" : "C"); } });`);
    await sameAsked(`program(() => { const xs = ["  ", "a "]; for (let i = 0; i < 3; i++) { print(xs[i]?.trim() === undefined ? "u" : "s"); print(xs[i]?.trim() === "" ? "u" : "s"); print(xs[i]?.trim() || "or"); } });`);
  });
  it("is asked at no more than the comparison costs", () => {
    const steps = (asked: string) => {
      const r = compile(`program(async () => { const xs = ["hello there"]; xs.push("second line"); let n = 0; for (let t = 0; t < 9; t++) { for (let i = 0; i < 4; i++) { const s = xs[i % 2]; if (${asked}) n += s.length; } await nextFrame(); } print(\`\${n}\`); });`);
      const out = buildOwnMap({ chk: CHK, compiled: r });
      if (isRefused(out)) throw new Error(out.refused);
      return out.chk.length;
    };
    expect(steps("s !== undefined")).toBeLessThan(steps('s !== ""') * 1.03);
  });
});

describe("whether there is one, kept beside a number or a boolean", () => {
  it("is told by a getter", async () => {
    await sameAsked(`class U { hp = 0; get left(): number | undefined { return this.hp > 0 ? this.hp : undefined; } get up(): boolean | undefined { return this.hp > 3 ? this.hp > 4 : undefined; } }
program(() => { const u = new U(); for (let k = 0; k < 3; k++) { print(\`\${u.left ?? -1}\`); if (u.left === undefined) print("dead"); else print("alive"); print(\`\${u.up ?? true} \${u.up === undefined}\`); u.hp = k ? 5 : 4; } });`);
    await sameAsked(`const PRICE: Record<number, number> = { 0: 50, 2: 60 };
class U { k = 0; get cost() { return PRICE[this.k]; } }
program(() => { const u = new U(); for (let k = 0; k < 3; k++) { u.k = k; print(\`\${u.cost ?? -1} \${u.cost === undefined}\`); const c = u.cost; print(\`\${c ?? 7}\`); } });`);
  });
  it("goes with an optional boolean, through rows, a pattern and a generator", async () => {
    await sameAsked(`program(() => { const xs = [true, false]; xs.push(true); const l: { cost?: boolean }[] = []; for (let k = 0; k < 4; k++) { l.push({ cost: xs.shift() }); print(\`\${l[k].cost ?? true} \${l[k].cost === undefined}\`); } });`);
    await sameAsked(`program(() => { const l: { cost?: boolean; k: number }[] = []; l.push({ k: 1 }); l.push({ k: 2, cost: false }); l.push({ k: 3, cost: true }); for (const r of l) { print(\`\${r.cost ?? true} \${r.cost === undefined}\`); if (r.cost) print("t"); if (!r.cost) print("f"); } for (const { cost, k } of l) print(\`\${cost ?? "n"} \${k}\`); for (const { cost = true } of l) print(\`\${cost}\`); });`);
    await sameAsked(`const B: Record<number, boolean> = { 1: false };
program(() => { for (let k = 0; k < 3; k++) { let v = B[k]; if (k > 1) v ??= true; const o: { val?: boolean } = { val: v }; const { val } = o; print(\`\${val ?? true} \${val === undefined}\`); } });`);
    await sameAsked(`const B: Record<number, boolean> = { 1: false, 2: true };
function* one(x: boolean | undefined) { yield x; }
program(() => { for (let k = 0; k < 4; k++) for (const v of one(B[k])) print(\`\${v ?? true} \${v === undefined}\`); });`);
  });
  it("gives a pattern its default", async () => {
    await sameAsked(`const B: Record<number, boolean> = { 1: false };
program(() => { for (let k = 0; k < 3; k++) { const o: { id: number; hp?: boolean } = { id: k, hp: B[k] }; const { hp = true } = o; print(\`\${hp}\`); } });`);
    await sameAsked(`const B: Record<number, number> = { 1: 0 };
program(() => { for (let k = 0; k < 3; k++) { const o: { id: number; hp?: number } = { id: k, hp: B[k] }; const { hp = 8 } = o; print(\`\${hp}\`); const { hp: q, id: z = 4 } = o; print(\`\${q ?? 3} \${z}\`); } });`);
    await sameAsked(`program(() => { const xs = ["a"]; xs.push(""); for (let k = 0; k < 4; k++) { const o: { id: number; hp?: string } = { id: k, hp: xs[k] }; const { hp = "z" } = o; print(\`[\${hp}]\`); } });`);
    await sameAsked(`program(() => { const xs = ["a"]; xs.push(""); for (let k = 0; k < 4; k++) { const o = { id: k, hp: xs[k] }; const { hp = "z" } = o; print(\`[\${hp}]\`); } });`);
    await sameAsked(`const B: Record<number, boolean> = { 1: false };
program(() => { for (let k = 0; k < 3; k++) { const o = { id: k, hp: B[k] }; const { hp = true } = o; print(\`\${hp}\`); } });`);
    await sameAsked(`function f({ v = true, n = 5, s = "none" }: { v?: boolean; n?: number; s?: string }) { print(\`\${v} \${n} \${s}\`); }
program(() => { const xs = ["a"], ns = [1], bs = [false]; xs.push(""); ns.push(0); bs.push(true); for (let k = 0; k < 3; k++) f({ v: bs[k], n: ns[k], s: xs[k] }); f({}); });`);
  });
  it("leaves a parameter that is not asked about as it was", async () => {
    await sameAsked(`function f(x: number | undefined) { print(\`\${x! + 1}\`); print(\`\${x}!\`); }
program(() => { const xs = [1]; xs.push(0); for (let i = 0; i < 2; i++) f(xs[i]); });`);
    await sameAsked(`function f(x: number | undefined) { x!++; print(\`\${x}\`); }
program(() => { const xs = [1]; xs.push(0); for (let i = 0; i < 2; i++) f(xs[i]); });`);
    await sameAsked(`function f(x: number | undefined) { if (x === undefined) { print("u"); return; } print(\`\${x! + 1}\`); x!++; print(\`\${x}!\`); }
program(() => { const xs = [1]; xs.push(0); for (let i = 0; i < 3; i++) f(xs[i]); });`);
  });
  it("is not asked of a field for what another type's field of the name was given", async () => {
    await same(`const N: Record<number, number> = { 1: 3 };
type A = { cost: number }; type B = { cost: number };
program(() => { for (let k = 1; k < 2; k++) { const a: A = { cost: N[k] }, b: B = { cost: k * 2 }; if (b.cost === undefined) print("none"); print(\`\${b.cost ?? 9}\`); print(\`\${a.cost}\`); } });`);
    await same(`const N: Record<number, number> = { 1: 3 };
type A = { cost: number }; type B = { cost: number };
program(() => { const as: A[] = [], bs: B[] = []; for (let k = 1; k < 2; k++) { as.push({ cost: N[k] }); bs.push({ cost: k * 2 }); } for (const b of bs) { if (b.cost === undefined) print("none"); print(\`\${b.cost ?? 9}\`); } print(\`\${as[0].cost}\`); });`);
  });
  it("asks `?.` of a row handed to a function", async () => {
    await sameAsked(`program(() => { const rows: { hp?: number }[] = [{ hp: 4 }, {}]; rows.push({ hp: 5 }); const f = (x?: number) => x ?? 9; for (let k = 0; k < 5; k++) print(\`\${k} \${f(rows[k]?.hp)}\`); });`);
  });
});

describe("what cannot be told is said", () => {
  it("at its line, with what to write", () => {
    const PRICE = "const PRICE: Record<number, number> = { 0: 0, 2: 60 };\n";
    expect(refused(`${PRICE}const cost = (i: number) => PRICE[i];\nprogram(() => { let f = cost, i = 1; f = (n) => n; print(\`\${f(i) ?? 7}\`); });`)).toEqual(["3: Whether this gives anything is not told of a function kept in a variable: have it return a number that means none, such as -1, and compare with that."]);
    expect(refused("const T: Record<number, { hp: number }> = { 1: { hp: 5 }, 7: { hp: 6 } };\nprogram(() => { let i = 1; i++; print(`${T[i].hp}`); });")).toEqual(["2: T holds a record for each number, which a program looks up by a variable only in an array: write [ … ], with a record for every number from 0 up, or choose with a switch."]);
    expect(refused("program(() => { let xs = [1, 2], ys = [3, 4]; ys[0] = 5; xs = ys; print(`${xs[0]}`); });")).toEqual(["1: xs and ys would be one list under two names, and here each keeps its own. For a copy of it: xs = ys.slice()."]);
  });
});

describe("a unit that is not there", () => {
  it("is not of type 0, nor Player 1's", () => {
    const r = compile(`program(() => { const u = first({ owner: P8 }), o = u?.owner; print(\`\${u?.owner === P1} \${first({ owner: P8 })?.owner == P1} \${o === P1} \${u?.owner !== P1} \${u?.type === units.TerranMarine} \${u?.hp === 0} \${u?.hp ?? -1}\`); });`);
    expect(r.diagnostics).toEqual([]);
    const said = ["false false false true false false -1"];
    expect(simulatePrograms(r.ir, 5, { strings: r.strings }).events.map((e) => e.text)).toEqual(said);
    const out = buildOwnMap({ chk: CHK, compiled: r });
    if (isRefused(out)) throw new Error(out.refused);
    expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 5).printed.map((p) => p.text)).toEqual(said);
  });
});

describe("a field of a unit that is not there, in a text", () => {
  it("is undefined, as in JavaScript, wherever the text is made, and the unit is worked out once", () => {
    const r = compile(`program(async () => { let asked = 0; const who = (): Player => { asked++; return P8; }; const u = first({ owner: P8 }), say = (v: Unit | null) => print("say " + v?.hp);
      print(\`\${u?.hp} \${u?.hp === undefined} \${u?.cloaked} \${u?.owner} \${u?.kills ?? 0} \${u?.hp ?? "none"}\`); say(u); say(null);
      print(\`\${first({ owner: who() })?.type} \${asked}\`); print(\`\${u?.orderTarget?.hp}\`); });`);
    expect(r.diagnostics).toEqual([]);
    const said = ["undefined true undefined undefined 0 none", "say undefined", "say undefined", "undefined 1", "undefined"];
    expect(simulatePrograms(r.ir, 5, { strings: r.strings }).events.map((e) => e.text)).toEqual(said);
    const out = buildOwnMap({ chk: CHK, compiled: r });
    if (isRefused(out)) throw new Error(out.refused);
    expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 5).printed.map((p) => p.text)).toEqual(said);
    const there = compile(`program(async () => { const u = first({ owner: P1 }); print(\`\${u?.hp} \${u?.cloaked} \${u?.owner}\`); });`);
    expect(simulatePrograms(there.ir, 5, { strings: there.strings, units: [{ type: 0, owner: 0, hp: 40, maxHp: 40 }] }).events.map((e) => e.text)).toEqual(["40 false 0"]);
  });
});

describe("a name that only holds 0 for what was missing", () => {
  const PRICE = "const PRICE: Record<number, number> = { 0: 0, 2: 60 };\n", ROWS = `${PRICE}type R = { c: number };\n`;
  const LIST = "is 0 where what the list was given was missing. Give the list a number that means none: list.push(PRICE[i] ?? -1).";
  const TYPE = (name: string, type: string) => `${name} is a number by its type, and is 0 when what it was given was missing. Say in its type that it may be: ${type}.`;
  it("is refused where it is asked about, by itself or by a name it went to", () => {
    const filled = "let i = 0; const ys: number[] = []; while (i < 4) { ys.push(PRICE[i]); i++; } i = 1;";
    expect(refused(`${PRICE}program(() => { ${filled} print(\`\${ys[i] ?? 9}\`); });`)).toEqual([`2: ys[i] ${LIST}`]);
    expect(refused(`${PRICE}program(() => { ${filled} const z = ys[i]; print(\`\${z ?? 9}\`); });`)).toEqual([`2: ys[i] ${LIST}`]);
    expect(refused(`${PRICE}program(() => { ${filled} for (const y of ys) print(\`\${y ?? 9}\`); });`)).toEqual([`2: y ${LIST}`]);
    const rows = "let i = 0; const ys: R[] = []; while (i < 4) { ys.push({ c: PRICE[i] }); i++; }";
    expect(refused(`${ROWS}program(() => { ${rows} for (const y of ys) { const z = y.c; print(\`\${z ?? 9}\`); } });`)).toEqual([`3: ${TYPE("y.c", "c?: number")}`]);
    expect(refused(`${ROWS}const of = (r: R) => r.c;\nprogram(() => { ${rows} for (const y of ys) print(\`\${of(y) ?? 9}\`); });`)).toEqual([`3: ${TYPE("r.c", "c?: number")}`]);
  });
});

describe("a name that says itself whether there is one", () => {
  it("is right: a field taken out by a pattern, a getter", async () => {
    await same("const PRICE: Record<number, number> = { 0: 0, 2: 60 };\ntype R = { c: number };\nconst of = ({ c }: R) => c ?? 9;\nprogram(() => { for (let i = 0; i < 3; i++) { const r: R = { c: PRICE[i] }; print(`${of(r)}`); } });");
    await same("const PRICE: Record<number, number> = { 0: 0, 2: 60 };\nclass Item { constructor(public id: number) {} get price() { return PRICE[this.id]; } }\nprogram(() => { for (let i = 0; i < 3; i++) { print(`${new Item(i).price ?? 9}`); const it = new Item(i); print(`${it.price ?? 9}`); } });");
  });
});

describe("a look-up the script never asks about", () => {
  it("is the cell alone: 0 where there is none, and nothing beside it", () => {
    const vars = (body: string) => JSON.stringify(compile(`const PRICE: Record<number, number> = { 0: 5, 2: 60 };\nprogram(() => { let i = 1, n = 0; i++; ${body} print(\`\${n}\`); });`).ir);
    expect(vars("const x = PRICE[i]; if (x > 3) n = x;")).not.toMatch(/there|\(has\)/);
    expect(vars("const x = PRICE[i]; if (x !== undefined) n = x;")).toMatch(/x \(there\)/);
  });
});

describe("a name given what another says of itself", () => {
  it("is not 0 or false where that is missing", async () => {
    await same("const T: Record<number, number> = { 0: 0, 2: 60, 4: 0 };\nprogram(() => { for (let k = 0; k < 5; k++) { let a = T[k]; if (k !== 3) a ??= 0; const b = a; print(`${b === 0} ${0 !== b}`); const c = b; switch (c) { case 0: print(\"none\"); break; default: print(\"some\"); } } });");
    await same("const T: Record<number, boolean> = { 0: false, 2: true, 4: false };\nprogram(() => { for (let k = 0; k < 5; k++) { let a = T[k]; if (k !== 3) a ??= true; const b = a; print(`${b === false}`); } });");
    await same("program(() => { const xs = [7, 0]; xs.push(7); const m = new Map<number, number>([[1, 0], [3, 7]]); for (let k = 0; k < 5; k++) { const a = xs[k] ?? m.get(k); switch (a) { case 0: print(\"none\"); break; default: print(\"some\"); } } });");
  });
});

describe("two values that may both be missing", () => {
  it("are the same when neither is there, whichever of them has a name", async () => {
    const maps = "const m = new Map<number, number>([[1, 0], [2, 5]]), xs = [0, 0], rows = [{ n: 0 }, { n: 0 }]; xs.push(5); rows.push({ n: 5 });";
    await same(`program(() => { ${maps} for (let i = 0; i < 5; i++) { const v = m.get(i), w: number | undefined = xs[i]; print(\`\${v === w} \${v === m.get(i + 3)} \${m.get(i) !== w} \${v === rows[i]?.n} \${rows[i]?.n === rows[i + 1]?.n} \${rows[i]?.n !== m.get(i)}\`); } });`);
    await same("program(() => { const m = new Map<number, boolean>([[1, false], [2, true]]), xs = [false, false]; xs.push(true); for (let i = 0; i < 5; i++) { const v = m.get(i), w: boolean | undefined = xs[i]; print(`${v === w} ${v === m.get(i + 3)} ${m.get(i) !== w}`); } });");
  });
  it("are, of the fields of units that are not there", () => {
    const r = compile("program(() => { const u = first({ owner: P1 }), v = first({ owner: P6 }), w = first({ owner: P7 }), m = new Map<number, Player>(), p = v?.owner, q = u?.owner; print(`${u?.owner === v?.owner} ${v?.type === u?.type} ${v?.owner === w?.owner} ${m.get(3) === u?.owner} ${m.get(3) === v?.owner} ${p === w?.owner} ${p === m.get(3)} ${p === q} ${q !== m.get(3)}`); });");
    expect(r.diagnostics).toEqual([]);
    const sim = simulatePrograms(r.ir, 5, { strings: r.strings, units: [{ type: 0, owner: 0, x: 100, y: 100 }] });
    expect(sim.events.map((e) => e.text)).toEqual(["false false true false true true true false true"]);
  });
});

describe("a value that may be missing, looked for in a list", () => {
  it("is in none, and at no place", async () => {
    const top = "class C { n: number | undefined = undefined; b: boolean | undefined = undefined; }", each = (use: string) => `show(); c.n = 0; c.b = false; show(); c.n = 9; show(); c.n = 4; show();`.replaceAll("show();", use);
    const use = "print(`${[0, 4].includes(c.n!)} ${[4, 0].indexOf(c.n!)} ${[0, 4, 0].lastIndexOf(c.n!)} ${[false, true].includes(c.b!)} ${ns.includes(c.n!)} ${ns.indexOf(c.n!)} ${bs.includes(c.b!)}`); if (!ns.includes(c.n!)) print(\"out\");";
    await same(`${top} program(() => { const c = new C(), ns = [4], bs = [true]; ns.push(0); bs.push(false); ${each(use)} });`);
  });
});

describe("a text that is missing, shown in parentheses", () => {
  it("is the word for it, as without them", async () => {
    await same("program(() => { const xs = [\"a\"]; xs.push(\"b\"); for (let i = 1; i < 3; i++) { const s: string | undefined = xs[i]; print(`${(s?.trim())}|${((xs[i]?.toUpperCase()))}|${s?.trim()}`); print(\"m \" + (s?.trim())); } });");
  });
});

describe("a number asked for a yes or no", () => {
  it("of a function, a getter or a method through a ?:", async () => {
    await agree('const h = new Hero(); let kills = 2; if (bonus(kills)) print("bonus"); else print("none"); if (h.rage) print("rage"); if (h.left(1)) print("left"); if (!bonus(kills) && bonus(12)) print("12");', ["none", "12"],
      "class Hero { stacks = 1; get rage() { return this.stacks > 3 ? this.stacks : 0; } left(n: number) { return this.stacks > n ? 5 : 0; } }\nfunction bonus(kills: number) { return kills >= 10 ? 50 : 0; }");
  });
  it("of Math's", async () => {
    await agree('let k = 1; k++; if (Math.max(0, k - 9)) print("a"); else print("b"); while (Math.floor(k / 2)) { k--; print("w"); } if (!Math.min(k, 0)) print("z");', ["b", "w", "z"]);
  });
  it("of a table or a list that has nothing there, which is no mistake", async () => {
    await agree('const a = [5]; a.push(6); let k = 1; k++; if (a[k]) print("y"); if (V[k]) print("v"); if (M.get(k)) print("m"); print(`${M.get(k) ?? 0}`); if (V[k - 1]) print("one");', ["0", "one"],
      "const V: Partial<Record<number, number>> = { 0: 5, 1: 4 };\nconst M = new Map<number, number>([[0, 5]]);");
  });
});

describe("another number for none", () => {
  it("n || 3", async () => {
    await agree("let n = 0; print(`${n || 3}`); n = 5; print(`${n || 3}`);", ["3", "5"]);
    await agree("let n = 1, c = 0; const f = () => { c++; return c; }; const xs = [4, 0]; xs.push(7); const a = n || f(); print(`${a} ${c}`); n = 0; print(`${n || (f() - 1 || xs.pop() || 3)} ${xs.length}`);", ["1 0", "7 2"]);
  });
  it("for a key a Map of the script's has not got, written out", async () => {
    await agree("let k = 1; k++; for (const p of [0, 1, 2]) print(`${of(p)} ${B.get(p) ?? k}`); print(`${of(7)}`);", ["5 5", "0 0", "9 2", "9"], "const B = new Map<number, number>([[0, 5], [1, 0]]);\nconst of = (p: number) => B.get(p) ?? 9;");
  });
  it("where the script has asked already", async () => {
    await agree("let k = 1; k++; const f = (n: number, a?: number) => a === undefined ? n : n + (a ?? 4); print(`${f(k, k)} ${f(k)}`);", ["4 2"]);
  });
});

describe("a text of a row given to an instance's field", () => {
  it("whose place is a variable", async () => {
    await agree("let k = 0; k++; const s = new S(); s.w = ROWS[k].w; print(s.w); s.set(k - 1); print(s.w);", ["hard", "easy"], 'const ROWS = [{ w: "easy" }, { w: "hard" }];\nclass S { w = ""; set(k: number) { this.w = ROWS[k].w; } }');
  });
});

describe("a row of a list that never changes, kept", () => {
  it("under a name that may be none", async () => {
    await agree("const xs = [{ id: 1, hp: 4 }, { id: 2, hp: 8 }]; let best: { id: number; hp: number } | null = null; for (const x of xs) if (best === null || x.hp > best.hp) best = x; print(`${best!.id}`);", ["2"]);
    await agree("const xs = [{ id: 1, hp: 4 }, { id: 2, hp: 8 }]; let best: { id: number; hp: number } | null = null; for (const x of xs) if (best === null || x.hp > best.hp) best = { ...x }; print(`${best!.id}`);", ["2"]);
  });
});

describe("a list nothing is put in", () => {
  it("is taken from, records with a text and texts", async () => {
    await agree("const rows: { k: number; t: string }[] = []; let n = 0; n++; if (rows.length > 1) rows.shift(); print(`${rows.length} ${n}`);", ["0 1"]);
    await agree("const names: string[] = []; let n = 0; n++; names.shift(); names.pop(); names.length = 0; print(`${names.length} ${n}`);", ["0 1"]);
  });
});

describe("a number or another, where the row may not be there", () => {
  it("of a search", () => prints("const ITEMS = [{ id: 1, cost: 100 }, { id: 2, cost: 200 }]; program(() => { let k = 6; k++; print(`${ITEMS.find((x) => x.id === k)?.cost || 50}`); });", ["50"]));
  it("of a search with a name", () => prints("const ITEMS = [{ id: 1, cost: 100 }, { id: 2, cost: 200 }]; program(() => { let k = 6; k++; const r = ITEMS.find((x) => x.id === k); print(`${r?.cost || 50}`); });", ["50"]));
  it("of instances", () => prints("class I { constructor(public id: number, public cost: number) {} } program(() => { let k = 1; const l = [new I(1, 100), new I(2, 0)]; l.push(new I(3, 30)); while (k < 5) { const r = l.find((x) => x.id === k); print(`${r?.cost || 50} ${l.find((x) => x.id === k)?.cost || 51} ${l.findLast((x) => x.id === k)?.cost || 52}`); k++; } });", ["100 100 100", "50 51 52", "30 30 30", "50 51 52"]));
  it("of a place", () => prints("program(() => { let k = 0; const l = [{ v: 1 }, { v: 0 }]; l.push({ v: 3 }); while (k < 5) { print(`${l.at(k)?.v || 9} ${l[k]?.v || 8} ${l.at(k)?.v || 0}`); k++; } });", ["1 1 1", "9 8 0", "3 3 3", "9 8 0", "9 8 0"]));
  it("of a field that may be missing", () => prints("interface R { id: number; cost?: number } program(() => { let k = 0; const l: R[] = [{ id: 1, cost: 4 }, { id: 2 }]; l.push({ id: 3, cost: 0 }); while (k < 5) { print(`${l.find((x) => x.id === k)?.cost || 9} ${l[k]?.cost || 8} ${l.find((x) => x.id === k)?.cost === l[k - 1]?.cost}`); k++; } });", ["9 4 true", "4 8 true", "9 8 true", "9 8 true", "9 8 true"]));
  it("what is after the || is worked out only then", () => prints("program(() => { let k = 0, c = 0; const l = [{ id: 1, v: 0 }, { id: 2, v: 5 }]; l.push({ id: 3, v: 6 }); const f = () => { c++; return c; }; while (k < 5) { const z = l.find((x) => x.id === k)?.v || f(); print(`${z} ${c}`); k++; } });", ["1 1", "2 2", "5 2", "6 2", "3 3"]));
  it("texts", () => prints("const N = [\"a\", \"\", \"c\"]; program(() => { let k = 0; const l = [\"x\", \"\"]; l.push(\"z\"); while (k < 5) { print(`${N[k] || \"no\"} ${l[k] || \"none\"} ${l.at(k)?.toUpperCase() || \"NONE\"}`); k++; } });", ["a x X", "no none NONE", "c z Z", "no none NONE", "no none NONE"]));
  it("against another that is not there", () => prints("const ITEMS = [{ id: 1, cost: 100 }, { id: 2, cost: 200 }]; program(() => { let k = 6; k++; print(`${ITEMS.find((x) => x.id === k)?.cost === ITEMS[k]?.cost}`); });", ["true"]));
  it("against another, each way", () => prints("program(() => { let k = 0; const l = [{ id: 1, v: 1 }, { id: 2, v: 0 }]; l.push({ id: 3, v: 3 }); while (k < 5) { print(`${l.find((x) => x.id === k)?.v === l[k]?.v} ${l[k]?.v === l.find((x) => x.id === k)?.v} ${l.find((x) => x.id === k)?.v !== l[k - 1]?.v}`); k++; } });", ["false false false", "false false false", "false false false", "false false false", "true true false"]));
  it("against another, numbers, booleans and texts", () => prints("program(() => { let k = 0; const l = [{ id: 1, v: 0, on: true, t: \"a\" }, { id: 2, v: 5, on: false, t: \"b\" }]; l.push({ id: 0, v: 6, on: true, t: \"c\" }); while (k < 5) { const r = l.find((x) => x.id === k), q = l[k]; print(`${r?.v === q?.v} ${r?.on === l[k]?.on} ${r?.t === l[k]?.t} ${r?.v !== l[k - 1]?.v} ${r?.v === k}`); k++; } });", ["false true false true false", "false false false false false", "false false false false false", "true true true true false", "true true true false false"]));
  it("against another, of fields that may be missing", () => prints("interface R { id: number; cost?: number } program(() => { let k = 0; const l: R[] = [{ id: 1, cost: 4 }, { id: 2 }]; l.push({ id: 3, cost: 0 }); while (k < 5) { const r = l.find((x) => x.id === k); print(`${r?.cost === l[k - 1]?.cost}`); print(`${r?.cost ?? 7}`); print(`${r?.cost === undefined}`);  k++; } });", ["true", "7", "true", "true", "4", "false", "true", "7", "true", "true", "0", "false", "true", "7", "true"]));
  it("of a table, a list, a Map: no mistake", () => prints("const PRICE = new Map<number, number>([[1, 5], [2, 0], [4, 9]]); const ROWS = [{ w: 1, t: \"a\", on: true }, { w: 0, t: \"\", on: false }]; program(() => { let i = 0; const xs = [0, 4]; xs.push(i); while (i < 6) { print(`${PRICE.get(i) || 3} ${xs[i] || 7} ${xs.at(i) || i || 9} ${ROWS[i]?.w || 8} ${ROWS[i]?.t || \"none\"} ${ROWS.find((r) => r.w === i)?.t || \"nope\"}`); if (ROWS[i]?.on || xs[i]) print(\"on\"); i++; } });", ["3 7 9 1 a nope", "on", "5 4 4 8 none a", "on", "3 7 2 8 none nope", "3 7 3 8 none nope", "9 7 4 8 none nope", "3 7 5 8 none nope"]));
  it("of a Map of the program's", () => prints("const M = new Map<number, number>([[1, 5]]); program(() => { const m = new Map<number, number>(); let k = 0; k++; m.set(k, 0); m.set(2, 6); while (k < 4) { const a = m.get(k) || 40; let b = M.get(k) || a; b += m.get(k) || 1; print(`${a} ${b} ${m.get(k) === M.get(k)}`); k++; } });", ["40 6 false", "6 12 false", "40 41 true"]));
  it("of a flag: no mistake", () => prints("const ROWS = [{ w: 1, on: true }, { w: 0, on: false }]; program(() => { let i = 0; const l = [{ on: true }]; l.push({ on: false }); while (i < 4) { if (ROWS[i]?.on) print(\"on\"); if (l[i]?.on) print(\"l\"); if (!l[i]?.on) print(\"not\"); i++; } });", ["on", "l", "not", "not", "not"]));
  it("of an instance of an instance: no mistake", () => prints("class R { mate: R | null = null; constructor(public text: string) {} } program(async () => { let i = 0; const rs = [new R(\"a\"), new R(\"b\")]; rs[0].mate = rs[1]; while (i < 4) { print(`${rs[i]?.mate?.text ?? \"x\"}`); i++; await nextFrame(); } });", ["b", "x", "x", "x"]));
  it("a place that is read without asking is one", async () => { const r = compile("program(() => { let i = 1; const l = [1, 2]; l.push(3); i += 4; print(`${l[i]}`); });"); expect(simulatePrograms(r.ir, 4, { strings: r.strings }).faults).toHaveLength(1); });
});

describe("a switch over a value that is never anything but missing", () => {
  it("of a variable, with and without a start", () => prints("program(() => { let z: number | null = null; switch (z) { case null: print(\"none\"); break; default: print(\"some\"); } let y: number | undefined; switch (y) { case 0: print(\"0\"); break; case undefined: print(\"none\"); break; default: print(\"some\"); } y = 4; });", ["none", "none"]));
  it("of one that is set later, a field's and a default before it", () => prints("class T { v: number | null = null; say() { switch (this.v) { default: return \"some\"; case null: return \"none\"; } } } program(() => { const t = new T(); print(t.say()); t.v = 0; print(t.say()); let z: number | null = null; for (let i = 0; i < 2; i++) { switch (z) { case null: print(\"none\"); break; case 0: print(\"0\"); } z = 0; } });", ["none", "some", "none", "0"]));
  it("a number 0 is not the undefined of a case", () => prints("program(() => { let n = 0; if (random(1) === 5) n = 1; switch (n) { case undefined: print(\"none\"); break; case null: print(\"null\"); break; default: print(\"some\"); } switch (n) { case undefined: print(\"none\"); } n = 3; switch (n) { case undefined: case 3: print(\"three\"); } });", ["some", "three"]));
});

describe("a default in a pattern that names a constant", () => {
  it("of a parameter", () => prints("const D = 7; const pat = ({ a, b = D }: { a: number; b?: number }) => a + b; program(() => { let k = 0; const l = [1, 2]; print(`${pat({ a: 1, b: l[k] })}`); k++; print(`${pat({ a: 1, b: l[k] })}`); print(`${pat({ a: 1 })}`); });", ["2","3","8"]));
  it("of a const", () => prints("const D = 7; program(() => { let k = 0; const l = [1, 2]; k++; const { b = D } = { b: l[k] } as { b?: number }; print(`${b}`); });", ["2"]));
  it("a boolean", () => prints("const HOLD = true; const f = ({ b = HOLD }: { b?: boolean }) => (b ? \"y\" : \"n\"); program(() => { let k = 0; const l = [false, true]; print(f({ b: l[k] })); k++; print(f({ b: l[k] })); print(f({})); });", ["n","y","y"]));
  it("of a constructor and a method", () => prints("const D = 7; class A { n: number; constructor({ b = D }: { b?: number }) { this.n = b; } add({ c = D + 1 }: { c?: number }) { this.n += c; return this.n; } } program(() => { let k = 0; const l = [1, 2]; k++; const a = new A({ b: l[k] }); const d = new A({}); print(`${a.n} ${d.n} ${a.add({ c: l[k] })} ${d.add({})}`); });", ["2 7 4 15"]));
  it("for a table's optional field", () => prints("interface R { hp: number; w?: number } const DEF = 9; const T: R[] = [{ hp: 1, w: 3 }, { hp: 2 }]; program(() => { let k = 0; while (k < 2) { const { hp, w = DEF } = T[k]; print(`${hp} ${w}`); k++; } });", ["1 3","2 9"]));
  it("in a for…of, a callback, a record and a list", () => prints("const DEF = 9; const X = { y: 4 }; const xs: { n: number; w?: number }[] = [{ n: 1, w: 3 }, { n: 2 }]; program(() => { const ms = [{ n: 1, w: 3 }, { n: 2, w: 5 }]; let k = 1; for (const { n, w = DEF } of xs) print(`${n} ${w}`); xs.forEach(({ n, w = X.y }) => print(`${n} ${w}`)); ms.push({ n: k, w: 8 }); for (const { n, w = DEF } of ms) print(`${n} ${w}`); const [a = DEF, b = DEF] = [k]; print(`${a} ${b}`); const { p: { q = DEF } } = { p: { q: k } as { q?: number } }; print(`${q}`); });", ["1 3","2 9","1 3","2 4","1 3","2 5","1 8","1 9","1"]));
});
