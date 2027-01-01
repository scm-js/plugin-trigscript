/**
 * What a call is handed: a row by a variable, one that is looked up, a record or a list written in the argument, a function by its name,
 * a player out of a table. Each is worked out where the call is and in its turn, in the three that must agree.
 */
import { describe, expect, it } from "vitest";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { compiled, messages, three } from "./allThree";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

/** A whole script prints `want` in all three. */
async function prints(src: string, want: string[]): Promise<void> {
  expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });
}
/** The same of one that names what only TrigScript has, a player or a unit type: in the simulator and on the map. */
function shows(src: string, first: string[], onMap = first): void {
  const r = compiled(src);
  expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(simulatePrograms(r.ir, 12, { strings: r.strings }).events.flatMap((e) => (e.text === undefined ? [] : [e.text]))).toEqual(first);
  expect(walkBuiltMap(built.chk, built.stats.players, built.stats.entries, 12).printed.map((p) => p.text)).toEqual(onMap);
}

describe("a function handed over by its name, which changes the records of a copy,", () => {
  it("each of a filtered list", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); const l = ms.filter((x) => x.hp > 7); l.forEach(use); print(`${ms[1].hp}`); });", ["6", "8"]));
  it("a list written in the line", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); ms.filter((x) => x.hp > 7).forEach(use); print(`${ms[1].hp}`); });", ["6", "8"]));
  it("by one of the script's that hands them on", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; const each = (l: M[], f: (m: M) => void) => { for (const m of l) f(m); }; program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); each(ms.filter((x) => x.hp > 7), use); print(`${ms[1].hp}`); });", ["6", "8"]));
  it("the same with a spread", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; const each = (l: M[], f: (m: M) => void) => { for (const m of l) f(m); }; program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); each([...ms], use); print(`${ms[1].hp}`); });", ["6", "8"]));
  it("in a loop over those alive", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; const alive = (l: M[]) => l.filter((m) => m.hp > 0); program(() => { const ms: M[] = [{ hp: 1 }, { hp: 9 }]; let i = 0; while (i < 3) { alive(ms).forEach(use); i++; } print(`${ms[0].hp} ${ms[1].hp}`); });", ["0 6"]));
  it("handed on twice", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; const each = (l: M[], f: (m: M) => void) => { l.forEach(f); }; const all = (l: M[], f: (m: M) => void) => each(l.filter((x) => x.hp > 7), f); program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); all(ms, use); print(`${ms[1].hp}`); });", ["6", "8"]));
  it("one of two functions", () => prints("interface M { hp: number } const a = (x: M) => { x.hp--; }; const b = (x: M) => { x.hp++; }; const each = (l: M[], f: (m: M) => void) => { for (const m of l) f(m); }; program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); each(ms.filter((x) => x.hp > 7), a); each(ms.filter((x) => x.hp > 7), b); each(ms.slice(1), a); print(`${ms[1].hp}`); });", ["6", "8"]));
  it("one that takes rows out", () => prints("interface M { hp: number } program(() => { const ms: M[] = [{ hp: 6 }, { hp: 9 }, { hp: 3 }]; const drop = (n: number) => { ms.shift(); }; const m = ms[1]; [1].forEach(drop); m.hp--; print(`${ms.map((x) => x.hp).join()} ${m.hp}`); });", ["8,3 8"]));
  it("of a slice", () => prints("interface M { hp: number } const use = (x: M) => { x.hp--; }; program(() => { let k = 0; const ms: M[] = [{ hp: 6 }, { hp: 9 }]; print(`${ms[k].hp}`); ms.slice(1).forEach(use); const w = ms.slice(0, 1); w.forEach(use); print(`${ms[0].hp} ${ms[1].hp}`); });", ["6", "5 8"]));
});

describe("what a call is given is worked out in its turn:", () => {
  it("a row found before the call that finds another", () => prints("interface M { hp: number } const low = (l: M[]) => { let w = 0; for (let i = 1; i < l.length; i++) if (l[i].hp < l[w].hp) w = i; return w; }; const swap = (a: M, b: M) => { const t = a.hp; a.hp = b.hp; b.hp = t; }; program(() => { const ms: M[] = [{ hp: 6 }, { hp: 4 }, { hp: 5 }]; const go = () => { swap(ms.at(-1)!, ms[low(ms)]); print(ms.map((m) => m.hp).join()); }; go(); });", ["6,5,4"]));
  it("a row found by find()", () => prints("interface M { hp: number } const low = (l: M[]) => { let w = 0; for (let i = 1; i < l.length; i++) if (l[i].hp < l[w].hp) w = i; return w; }; const swap = (a: M, b: M) => { const t = a.hp; a.hp = b.hp; b.hp = t; }; program(() => { const ms: M[] = [{ hp: 6 }, { hp: 4 }, { hp: 5 }]; const go = () => { swap(ms.find((m) => m.hp > 4)!, ms[low(ms)]); print(ms.map((m) => m.hp).join()); }; go(); });", ["4,6,5"]));
  it("one taken out first", () => prints("interface M { hp: number } const f = (m: M, n: number) => m.hp * 10 + n; program(() => { const q: M[] = [{ hp: 5 }, { hp: 9 }, { hp: 2 }]; print(`${f(q.shift()!, q.length)} ${f(q[0], q.length)} ${q.length}`); });", ["52 92 2"]));
  it("one taken out last", () => prints("interface M { hp: number } const f = (n: number, m: M) => m.hp * 10 + n; program(() => { const q: M[] = [{ hp: 5 }, { hp: 9 }, { hp: 2 }]; print(`${f(q.length, q.shift()!)} ${q.length}`); });", ["53 2"]));
  it("two taken out", () => prints("interface M { hp: number } const f = (a: M, b: M) => a.hp * 10 + b.hp; program(() => { const q: M[] = [{ hp: 5 }, { hp: 9 }, { hp: 2 }]; print(`${f(q.shift()!, q.shift()!)} ${q.length}`); });", ["59 1"]));
  it("one taken out in a loop's test", () => prints("interface M { hp: number } const f = (a: M) => a.hp > 3; program(() => { const q: M[] = [{ hp: 5 }, { hp: 9 }, { hp: 2 }, { hp: 7 }]; let n = 0; while (f(q.shift()!)) n++; print(`${n} ${q.length}`); });", ["2 1"]));
  it("numbers beside a find()", () => prints("interface M { hp: number } const f = (a: number, m: M, b: number) => a * 100 + m.hp * 10 + b; program(() => { const q: M[] = [{ hp: 5 }, { hp: 9 }, { hp: 2 }]; let n = 1; print(`${f(n++, q.find((x) => x.hp > n)!, n++)} ${n}`); });", ["152 3"]));
  it("a record made between them", () => prints("interface M { hp: number } const f = (a: number, m: M, b: number) => a * 100 + m.hp * 10 + b; program(() => { let n = 1; print(`${f(n++, { hp: n++ }, n++)} ${n}`); });", ["123 4"]));
  it("a pattern", () => prints("interface M { hp: number } const f = ({ hp }: M, m: M, b: number) => hp * 100 + m.hp * 10 + b; program(() => { const q: M[] = [{ hp: 5 }, { hp: 9 }, { hp: 2 }]; let i = 0; const up = () => { i++; return i; }; print(`${f(q[i], q.find((x) => x.hp === 9)!, up())} ${f(q[i], q.at(-1)!, up())}`); });", ["591 922"]));
  it("a text beside", () => prints("interface M { hp: number; name: string } const f = (s: string, m: M, t: string) => `${s}${m.name}${t}`; program(() => { const q: M[] = [{ hp: 5, name: \"a\" }, { hp: 9, name: \"b\" }]; let i = 0; print(f(`${++i}`, q.find((x) => x.hp > 5)!, `${++i}`)); print(f(q[0].name, q.pop()!, `${q.length}`)); });", ["1b2", "ab1"]));
  it("a function that calls itself with the row", () => prints("interface M { hp: number } const down = (m: M, n: number): number => { if (n === 0) return m.hp; m.hp--; return down(m, n - 1); }; program(() => { let k = 2; const q = [{ hp: 9 }, { hp: 4 }]; print(`${down(q[k - 1], k)}`); print(`${q[1].hp}`); });", ["2", "2"]));
  it("with a row found", () => prints("interface M { hp: number } const down = (n: number, m: M): number => { if (n === 0) return m.hp; m.hp--; return down(n - 1, m); }; program(() => { let k = 2; const q = [{ hp: 9 }, { hp: 4 }]; print(`${down(k, q.find((x) => x.hp < 5)!)}`); print(`${q[1].hp}`); });", ["2", "2"]));
  it("with a record made for it", () => prints("interface M { hp: number } const down = (m: M, n: number): number => { if (n === 0) return m.hp; m.hp--; return down(m, n - 1); }; program(() => { let k = 2; print(`${down({ hp: k + 5 }, k)}`); });", ["5"]));
  it("without a value, and in a test", () => prints("interface M { hp: number } const down = (m: M, n: number): void => { if (n === 0) return; m.hp--; down(m, n - 1); }; const any = (m: M, n: number): boolean => { if (n === 0) return m.hp > 3; m.hp--; return any(m, n - 1); }; program(() => { let k = 0; const q = [{ hp: 9 }, { hp: 9 }]; const nx = () => { k++; return k; }; down(q[nx() - 1], nx()); down({ hp: 3 }, k); print(`${q[0].hp} ${q[1].hp} ${k}`); while (any(q[k % 2], 1)) k++; print(`${q[0].hp} ${q[1].hp} ${k}`); });", ["7 9 2", "3 6 8"]));
  it("more than one call of itself", () => prints("interface M { hp: number } const f = (m: M, n: number): number => (n <= 0 ? m.hp : f(m, n - 1) + f(m, n - 2)); program(() => { let k = 4; const q = [{ hp: 2 }, { hp: 1 }]; print(`${f(q[k - 4], k)} ${f(q[1], 2)} ${f(q[k - 3], 3)}`); });", ["16 3 5"]));
});

describe("a row handed to a function in a loop's test", () => {
  it("by a variable", () => prints("const pay = (p: { gold: number }) => { if (p.gold < 3) return false; p.gold -= 3; return true; }; program(() => { const ps = [{ gold: 9 }, { gold: 5 }]; let turn = 0, sold = 0; while (pay(ps[turn])) { sold++; turn = 1 - turn; } print(`${sold} ${ps[0].gold} ${ps[1].gold}`); });", ["3 3 2"]));
  it("with a second question", () => prints("const hit = (f: { hp: number }) => { f.hp -= 3; return f.hp > 0; }; program(() => { const l = [{ hp: 5 }, { hp: 9 }]; let i = 0; while (hit(l[i])) i = 1 - i; print(`${l[0].hp} ${l[1].hp}`); });", ["-1 6"]));
  it("of a do", () => prints("const pay = (p: { gold: number }) => { if (p.gold < 3) return false; p.gold -= 3; return true; }; program(() => { const l = [{ gold: 9 }, { gold: 5 }]; let who = 0; let n = 0; do { n++; who = 1 - who; } while (pay(l[who])); print(`${n} ${l[0].gold} ${l[1].gold}`); });", ["3 6 2"]));
  it("of a for", () => prints("const live = (f: { hp: number }) => { f.hp--; return f.hp > 0; }; program(() => { const l = [{ hp: 5 }, { hp: 9 }, { hp: 1 }, { hp: 4 }]; let n = 0; for (let i = 0; i < l.length && live(l[i]); i++) n++; print(`${n} ${l.map((f) => f.hp).join()}`); });", ["2 4,8,0,4"]));
  it("in a record", () => prints("const step = (f: { hp: number }) => { f.hp--; return f.hp > 0; }; program(() => { const l = [{ hp: 5 }, { hp: 9 }, { hp: 1 }]; const s = { cur: 0 }; while (step(l[s.cur])) s.cur++; print(`${s.cur} ${l.map((f) => f.hp).join()}`); });", ["2 4,8,0"]));
  it("two rows", () => prints("const hit = (a: { hp: number }, b: { hp: number }) => { b.hp -= a.hp; return b.hp <= 0; }; program(() => { const fs = [{ hp: 5 }, { hp: 9 }]; let a = 0; while (!hit(fs[a], fs[1 - a])) a = 1 - a; print(`${a} ${fs.map((f) => f.hp).join()}`); });", ["1 -2,3"]));
  it("of a grid", () => prints("const take = (r: number[]) => { if (r[0] <= 0) return false; r[0]--; return true; }; program(() => { const g = [[3, 2], [2, 4]]; let i = 0; while (take(g[i])) i = 1 - i; print(`${g[0][0]} ${g[1][0]}`); });", ["0 0"]));
  it("a part of a row", () => prints("const step = (p: { x: number }, n: number) => { p.x -= n; return p.x > 0; }; program(() => { const us = [{ pos: { x: 5 } }, { pos: { x: 9 } }]; let i = 0; while (step(us[i].pos, 2)) i = 1 - i; print(`${us[0].pos.x} ${us[1].pos.x}`); });", ["-1 5"]));
  it("after a push", () => prints("const hit = (f: { hp: number }) => { f.hp -= 3; return f.hp > 0; }; program(() => { const l: { hp: number }[] = []; l.push({ hp: 5 }); l.push({ hp: 9 }); let i = 0; while (hit(l[i])) i = 1 - i; print(`${l[0].hp} ${l[1].hp}`); });", ["-1 6"]));
  it("of a grid, by its own number", () => prints("const take = (r: number[]) => { if (r[0] <= 0) return false; r[0]--; return true; }; program(() => { const g = [[3, 2], [2, 4]]; let i = 0; while (take(g[i])) i = 1 - i; print(`${g[0][0]} ${g[1][0]}`); });", ["0 0"]));
});

describe("and after what stands to its left in the line:", () => {
  it("a place counted up in a text", () => prints("const hit = (f: { hp: number }, k: number) => { f.hp -= k; return f.hp; }; program(() => { const l = [{ hp: 5 }, { hp: 9 }]; let i = 0; print(`${++i}: ${hit(l[i], 2)}`); });", ["1: 7"]));
  it("behind &&", () => prints("const hit = (f: { hp: number }) => { f.hp -= 2; return f.hp; }; program(() => { const l = [{ hp: 5 }, { hp: 9 }]; let i = 0; const next = () => { i++; return i < 2; }; if (next() && hit(l[i]) > 0) print(l.map((f) => f.hp).join()); });", ["5,7"]));
  it("in a choice", () => prints("const hit = (f: { hp: number }) => { f.hp -= 2; return f.hp; }; program(() => { const l = [{ hp: 5 }, { hp: 7 }, { hp: 9 }]; let i = 0; const nx = () => { i = (i + 1) % 3; return i; }; const s = nx() > 0 ? hit(l[i]) : 0; print(`${s} ${l.map((f) => f.hp).join()}`); });", ["5 5,5,9"]));
  it("beside another argument", () => prints("const move = (a: { hp: number }, n: number, b: { hp: number }) => { a.hp -= n; b.hp += 0; b.hp--; a.hp++; }; program(() => { const l = [{ hp: 5 }, { hp: 7 }, { hp: 9 }]; let i = 0; const nx = () => { i = (i + 1) % 3; return i; }; move(l[i], nx(), l[i]); print(l.map((f) => f.hp).join()); });", ["5,6,9"]));
  it("after a push", () => prints("const hit = (f: { hp: number }) => { f.hp -= 2; return f.hp; }; program(() => { const l: { hp: number }[] = []; l.push({ hp: 5 }); l.push({ hp: 9 }); let i = 0; const next = () => { i++; return i < 2; }; if (next() && hit(l[i]) > 0) print(l.map((f) => f.hp).join()); });", ["5,7"]));
  it("a row of a grid", () => prints("const take = (r: number[]) => { r[0]--; return r[0]; }; program(() => { const g = [[3, 2], [2, 4]]; let i = 0; print(`${++i}: ${take(g[i])}`); print(`${g[0][0]} ${g[1][0]}`); });", ["1: 1", "3 1"]));
});

describe("a list or a record written in the argument, which the function changes,", () => {
  it("under an if that does not hold", () => prints("interface M { hp: number } function buff(m: M) { m.hp += 2; return m; } const run = (ms: M[]) => { let k = 1; if (k > 5) buff(ms[0]); print(`${ms[0].hp}`); }; program(() => { run([{ hp: 1 }]); });", ["1"]));
  it("in a loop", () => prints("interface M { hp: number } function buff(m: M) { m.hp += 2; return m; } const run = (ms: M[]) => { let i = 0; while (i < 2) { buff(ms[0]); i++; } print(`${ms[0].hp}`); }; program(() => { run([{ hp: 1 }]); });", ["5"]));
  it("a record", () => prints("interface M { hp: number } function buff(m: M) { m.hp += 2; return m; } const run = (m: M) => { let k = 1; if (k > 5) buff(m); print(`${m.hp}`); }; program(() => { run({ hp: 1 }); });", ["1"]));
  it("by a helper that gives nothing", () => prints("interface M { hp: number } function heal(m: M) { m.hp += 2; } const run = (ms: M[]) => { let k = 1; if (k > 5) heal(ms[0]); print(`${ms[0].hp}`); }; program(() => { run([{ hp: 1 }]); });", ["1"]));
  it("a record by such a one", () => prints("interface M { hp: number } function heal(m: M) { m.hp += 2; } const run = (m: M) => { let k = 1; if (k > 5) heal(m); print(`${m.hp}`); }; program(() => { run({ hp: 1 }); });", ["1"]));
  it("a field by the program", () => prints("interface M { hp: number } function buff(m: M) { m.hp += 2; return m; } const run = (ms: M[]) => { let k = 1; if (k > 5) buff(ms[0]); print(`${ms[0].hp}`); }; program(() => { let a = 4; run([{ hp: a }, { hp: 2 }]); });", ["4"]));
  it("is another at each call", () => prints("interface M { hp: number; name: string } const hurt = (m: M, n: number) => { m.hp -= n; print(`${m.name} ${m.hp}`); }; program(() => { hurt({ hp: 4, name: \"a\" }, 1); hurt({ hp: 4, name: \"b\" }, 1); let k = 0; while (k < 2) { hurt({ hp: 4, name: \"c\" }, k); k++; } });", ["a 3", "b 3", "c 4", "c 3"]));
  it("with lists and texts in the rows", () => prints("interface M { hp: number; at: number[]; name: string } const run = (ms: M[]) => { let k = 1; for (const m of ms) if (k > 0) { m.hp--; print(`${m.name} ${m.hp} ${m.at[k]}`); } }; program(() => { run([{ hp: 4, at: [1, 2], name: \"a\" }, { hp: 5, at: [3, 4], name: \"b\" }]); });", ["a 3 2", "b 4 4"]));
  it("a list that grows", () => prints("interface M { hp: number } const run = (ms: M[]) => { let k = 0; while (k < 2) { ms.push({ hp: k }); k++; } ms[0].hp++; print(ms.map((m) => m.hp).join()); }; program(() => { run([{ hp: 4 }]); run([{ hp: 6 }]); });", ["5,0,1", "7,0,1"]));
  it("made by a function", () => prints("interface M { hp: number } const mk = (n: number): M => ({ hp: n }); function buff(m: M) { m.hp += 2; return m; } const run = (m: M) => { let k = 1; if (k > 5) buff(m); print(`${m.hp}`); }; program(() => { run(mk(1)); });", ["1"]));
  it("made by map() and filter()", () => prints("interface M { hp: number } function buff(m: M) { m.hp += 2; return m; } const run = (ms: M[]) => { let k = 1; if (k > 5) buff(ms[0]); print(`${ms[0].hp}`); }; program(() => { run([1, 2].map((n) => ({ hp: n }))); run([{ hp: 1 }, { hp: 3 }].filter((m) => m.hp > 2)); });", ["1", "3"]));
  it("in turn, and then under an if", () => prints("interface M { hp: number } const heal = (m: M) => { m.hp += 2; }; const run = (l: M[]) => { let k = 0; heal(l[0]); if (k > 0) heal(l[0]); print(`${l[0].hp}`); }; program(() => { run([{ hp: 1 }]); });", ["3"]));
  it("by one that is called in a loop", () => prints("interface M { hp: number } const heal = (m: M) => { m.hp += 2; }; const run = (l: M[], n: number) => { heal(l[0]); print(`${l[0].hp} ${n}`); }; const go = (l: M[]) => { let k = 0; while (k < 2) { run(l, k); k++; } }; program(() => { go([{ hp: 1 }]); });", ["3 0", "5 1"]));
  it("still worked out whole where it can be", () => prints("interface M { hp: number } const total = (ms: M[]) => { ms[0].hp += 2; return ms.reduce((s, m) => s + m.hp, 0); }; program(() => { let k = 1; print(`${total([{ hp: 1 }, { hp: 2 }])}`); print(`${total([{ hp: 1 }, { hp: 2 }]) + k}`); });", ["5", "6"]));
  it("still with texts in a list where it is changed in turn", () => prints("interface M { hp: number; tags: string[] } const heal = (m: M) => { m.hp += 2; }; const show = (m: M) => { heal(m); print(`${m.hp} ${m.tags[0]}`); }; const run = (l: M[]) => { print(\"go\"); show(l[0]); show(l[0]); print(`${l[0].hp}`); }; program(() => { run([{ hp: 1, tags: [\"a\"] }]); });", ["go", "3 a", "5 a", "5"]));
  it("a function in the record", () => prints("interface S { hp: number; f: () => void } const bump = (s: S) => { s.hp++; s.f(); }; const far = (s: S) => { let k = 0; if (k < 3) bump(s); print(`${s.hp}`); }; program(() => { far({ hp: 1, f: () => print(\"f\") }); });", ["f", "2"]));
});

describe("a field of what a call gives, known when the script is built, beside what is not,", () => {
  it("in a comparison", () => prints("interface Row { who: number; gold: number } const T = 2; const rowOf = (l: Row[], p: number) => l.find((r) => r.who === p); program(() => { let k = 5; const rows: Row[] = [{ who: 1, gold: 8 }, { who: 2, gold: 9 }]; if (rowOf(rows, T)!.gold > k) print(\"rich\"); });", ["rich"]));
  it("of one that says there is a row", () => prints("interface Row { who: number; gold: number } const T = 2; const rowOf = (l: Row[], p: number) => l.find((r) => r.who === p)!; program(() => { let k = 5; const rows: Row[] = [{ who: 1, gold: 8 }, { who: 2, gold: 9 }]; if (rowOf(rows, T).gold > k) print(\"rich\"); });", ["rich"]));
  it("a text", () => prints("interface R { id: number; name: string; pos: { x: number } } const T = 2; const rowOf = (l: R[], i: number) => l.find((r) => r.id === i); program(() => { let k = 0; const rows: R[] = [{ id: 1, name: \"a\", pos: { x: 4 } }, { id: 2, name: \"b\", pos: { x: 5 } }]; print(`${rowOf(rows, T)!.name}${k} ${rowOf(rows, T)!.pos.x + k} ${rowOf(rows, T)?.name ?? \"none\"} ${rowOf(rows, T)!.name.length + k}`); });", ["b0 5 b 1"]));
  it("behind ?.", () => prints("interface R { id: number; gold: number } const T = 2, N = 7; const rowOf = (l: R[], i: number) => l.find((r) => r.id === i); program(() => { let k = 3; const rows: R[] = [{ id: 1, gold: 8 }, { id: 2, gold: 9 }]; print(`${(rowOf(rows, T)?.gold ?? 0) + k} ${(rowOf(rows, N)?.gold ?? 1) + k}`); if ((rowOf(rows, T)?.gold ?? 0) > k) print(\"y\"); });", ["12 4", "y"]));
  it("a yes or no", () => prints("interface R { id: number; on: boolean } const T = 2; const rowOf = (l: R[], i: number) => l.find((r) => r.id === i)!; program(() => { let k = 3; const rows: R[] = [{ id: 1, on: false }, { id: 2, on: true }]; if (rowOf(rows, T).on && k > 2) print(\"on\"); if (rowOf(rows, T).on === (k > 2)) print(\"same\"); print(rowOf(rows, T).on ? `${k}` : \"no\"); });", ["on", "same", "3"]));
  it("one that may be missing", () => prints("interface R { id: number; bonus?: number } const T = 2, O = 1; const rowOf = (l: R[], i: number) => l.find((r) => r.id === i)!; program(() => { let k = 3; const rows: R[] = [{ id: 1 }, { id: 2, bonus: 4 }]; print(`${(rowOf(rows, T).bonus ?? 0) + k} ${(rowOf(rows, O).bonus ?? 1) + k}`); const f = (b?: number) => (b === undefined ? -1 : b + k); print(`${f(rowOf(rows, T).bonus)} ${f(rowOf(rows, O).bonus)}`); });", ["7 4", "7 -1"]));
  it("a list in it", () => prints("interface R { id: number; at: number[] } const T = 2; const rowOf = (l: R[], i: number) => l.find((r) => r.id === i)!; program(() => { let k = 1; const rows: R[] = [{ id: 1, at: [1] }, { id: 2, at: [5, 6] }]; print(`${rowOf(rows, T).at[k]} ${rowOf(rows, T).at.length + k}`); for (const a of rowOf(rows, T).at) k += a; print(`${k}`); });", ["6 3", "12"]));
});

describe("a function that does something else as well changes a row, called once,", () => {
  it("of a list in a record", () => prints("interface M { hp: number } const hit = (m: M) => { m.hp--; }; program(() => { const st = { gold: 0, foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { hit(st.foes[0]); print(`${st.foes[0].hp} left`); }; attack(); });", ["2 left"]));
  it("of two records that have names", () => prints("interface M { hp: number } const hit = (m: M) => { m.hp--; }; program(() => { const a = { hp: 3 }, b = { hp: 5 }; const l = [a, b]; const attack = () => { hit(l[0]); print(`${l[0].hp} left`); }; attack(); });", ["2 left"]));
  it("with texts in a list", () => prints("interface M { hp: number; tags: string[] } const hit = (m: M) => { m.hp--; }; program(() => { const l: M[] = [{ hp: 3, tags: [\"a\"] }, { hp: 5, tags: [\"b\"] }]; const attack = () => { hit(l[0]); print(`${l[0].hp} left ${l[0].tags[0]}`); }; attack(); });", ["2 left a"]));
  it("with lists of other lengths", () => prints("interface M { hp: number; at: number[] } const hit = (m: M) => { m.hp--; }; program(() => { const l: M[] = [{ hp: 3, at: [1] }, { hp: 5, at: [2, 3] }]; const attack = () => { hit(l[0]); print(`${l[0].hp} left ${l[1].at.join()}`); }; attack(); });", ["2 left 2,3"]));
  it("by the number it is given", () => prints("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { const st = { gold: 0, foes: [{ hp: 3 }, { hp: 5 }] }; const attack = (i: number) => { hit(st.foes[i], 1); print(`${st.foes[i].hp} left`); }; attack(0); });", ["2 left"]));
  it("and a loop of the game after it", () => prints("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { let k = 0; const st = { gold: 0, foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { hit(st.foes[0], 1); print(\"hit\"); while (k < 2) { print(`${st.foes[k].hp} left`); k++; } }; attack(); for (const f of st.foes) print(`${f.hp + k}`); });", ["hit", "2 left", "5 left", "4", "7"]));
  it("given what the row was", () => prints("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { const st = { foes: [{ hp: 3 }, { hp: 5 }] }; const attack = (was: number) => { hit(st.foes[0], 1); print(`${was} ${st.foes[0].hp}`); }; attack(st.foes[0].hp); print(`${st.foes[0].hp}`); });", ["3 2", "2"]));
  it("and a wait", () => prints("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(async () => { const st = { foes: [{ hp: 3 }, { hp: 5 }] }; const attack = async () => { await nextFrame(); hit(st.foes[0], 1); print(`${st.foes[0].hp} left`); }; await attack(); print(`${st.foes[0].hp}`); });", ["2 left", "2"]));
  it("in a function that is called twice", () => prints("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { let k = 0; const round = () => { const st = { foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { hit(st.foes[0], 1); print(`${st.foes[0].hp} left ${k}`); }; attack(); k++; print(`${st.foes[0].hp}`); }; round(); round(); while (k < 4) round(); });", ["2 left 0", "2", "2 left 1", "2", "2 left 2", "2", "2 left 3", "2"]));
});

describe("an instance that a function gives goes by reference,", () => {
  it("two of them, both changed", () => prints("class N { next: N | null = null; constructor(public v: number) {} plus(o: N) { return new N(this.v + o.v); } } const chain = (n: number): N => { const a = new N(n); a.next = new N(n + 1); return a; }; const link = (a: N, b: N): N => { b.v++; const c = a.plus(b); c.next = a; return c; }; program(() => { let k = 0; while (k < 3) { const d = link(chain(k), chain(k + 1)); print(`${d.v} ${d.next!.v} ${d.next!.next!.v}`); k++; } });", ["2 0 1", "4 1 2", "6 2 3"]));
  it("of a class with a type", () => prints("class B<T> { constructor(public v: T, public n = 0) {} } const mk = (v: number) => new B(v); const up = (b: B<number>) => { b.v++; b.n++; return b.v + b.n; }; program(() => { let k = 0; while (k < 3) { print(`${up(mk(k))}`); k++; } });", ["2", "3", "4"]));
  it("a filtered list of them", () => prints("class M { constructor(public hp: number) {} } const run = (l: M[]) => { l[0].hp--; print(`${l[0].hp}`); }; program(() => { let k = 3; const ms = [new M(4), new M(7)]; while (k < 6) { run(ms.filter((m) => m.hp > k)); k++; } print(ms.map((m) => m.hp).join()); });", ["3", "6", "5", "3,5"]));
});

describe("and where the list is made in each turn of a loop, or is changed by a function inside,", () => {
  it("in a loop that is written out", () => prints("interface M { hp: number; x: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { for (const k of [0, 1]) { const ms: M[] = [{ hp: 7, x: 5 }, { hp: 3, x: 2 }]; heal(ms[k], 1); const go = () => { print(`${ms[1].hp} ${ms[0].x}`); }; go(); print(ms.map((m) => m.hp).join(\" \")); } });", ["3 5", "8 3", "4 5", "7 4"]));
  it("the same, with a change of its own", () => prints("interface M { hp: number; x: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { for (const k of [0, 1]) { const ms: M[] = [{ hp: 7, x: 5 }, { hp: 3, x: 2 }]; heal(ms[k], 1); const go = () => { print(`${Math.max(...ms.map((m) => m.hp))}`); heal(ms[0], 4); }; go(); print(ms.map((m) => m.hp).join(\" \")); } });", ["8", "12 3", "7", "11 4"]));
  it("a helper written in the function that is given the list", () => prints("interface W { hp: number; tags: string[] } const e = (l: W[]) => { const d = (m: W) => { m.hp--; }; d(l[0]); print(`${l[0].hp} ${l[1].hp} ${l[1].tags[0]}`); }; program(() => { e([{ hp: 3, tags: [\"a\"] }, { hp: 5, tags: [\"b\"] }]); });", ["2 5 b"]));
  it("one that names the list", () => prints("interface W { hp: number } const d = (m: W) => { m.hp--; }; const e = (l: W[]) => { let k = 0; const f = () => { d(l[0]); }; if (k > 0) f(); print(`${l[0].hp} ${l[1].hp}`); }; program(() => { e([{ hp: 3 }, { hp: 5 }]); });", ["3 5"]));
  it("a row found after a sort", () => prints("program(() => { let k = 1; const q = [{ id: 11, hp: 4 }, { id: 12, hp: 5 }]; q.push({ id: 13, hp: 1 }); q.sort((a, b) => a.hp - b.hp); const v = q.find((r) => r.id === 12)!; for (const r of q) v.hp = r.id - 8 + k; print(`${v.id} ${v.hp}`); if (k > 0) q.pop(); print(`${v.id} ${v.hp} ${q.length}`); });", ["12 5", "12 5 2"]));
});

describe("a list from outside, by another name that is all that is used,", () => {
  it("a copy, by find() and at()", () => prints("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = [...ITEMS]; l.find((x) => x.n > 6)!.n = 3; l.at(0)!.n++; print(l.map((x) => x.n).join()); });", ["7,3"]));
  it("the same in a function", () => prints("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = [...ITEMS]; const f = () => { l.find((x) => x.n > 6)!.n = 3; l[0].n++; }; f(); print(l.map((x) => x.n).join()); });", ["7,3"]));
  it("the list itself", () => prints("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = ITEMS; for (const e of l) e.n--; print(l.map((x) => x.n).join()); });", ["5,8"]));
  it("rows of its own", () => prints("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = ITEMS.map((x) => ({ ...x })); const f = () => { for (const t of l) t.n--; l.find((x) => x.n > 5)!.n = 1; }; f(); print(`${ITEMS[1].n} ${l[1].n}`); });", ["9 1"]));
});

describe("Player 1 out of a table, by a place the game works out,", () => {
  it("the next of a table, put into a list", () => shows("interface Row { who: Player; gold: number } const ORDER: Player[] = [P2, P1]; const next = (p: Player) => ORDER[(ORDER.indexOf(p) + 1) % 2]; program(() => { const rows: Row[] = [{ who: P1, gold: 6 }, { who: P2, gold: 8 }]; rows.push({ who: next(CurrentPlayer), gold: 6 }); print(`${rows.findIndex((r) => r.who === CurrentPlayer)}`); }, { owner: [P1, P2] });", ["0"], ["0", "1"]));
  it("whose turn it is", () => shows("const ORDER: Player[] = [P1, P2]; const next = (p: Player) => ORDER[(ORDER.indexOf(p) + 1) % 2]; program(() => { let turn: Player = P1; print(turn === CurrentPlayer ? \"me\" : \"no\"); turn = next(turn); print(turn === CurrentPlayer ? \"me\" : \"no\"); turn = next(turn); print(turn === CurrentPlayer ? \"me\" : \"no\"); });", ["me", "no", "me"]));
  it("in a record", () => shows("const ORDER: Player[] = [P1, P2]; const next = (p: Player) => ORDER[(ORDER.indexOf(p) + 1) % 2]; program(() => { const s = { turn: P1 as Player }; print(s.turn === CurrentPlayer ? \"me\" : \"no\"); s.turn = next(CurrentPlayer); print(s.turn === CurrentPlayer ? \"me\" : \"no\"); s.turn = next(s.turn); print(s.turn === CurrentPlayer ? \"me\" : \"no\"); });", ["me", "no", "me"]));
  it("found again by what he is", () => shows("interface Row { who: Player; gold: number } const ORDER: Player[] = [P2, P1]; const next = (p: Player) => ORDER[(ORDER.indexOf(p) + 1) % 2]; program(() => { const rows: Row[] = [{ who: P1, gold: 6 }, { who: P2, gold: 8 }]; rows.push({ who: next(CurrentPlayer), gold: 7 }); const r = rows.find((r) => r.who === CurrentPlayer); print(r ? `${r.gold}` : \"none\"); }, { owner: [P1, P2] });", ["6"], ["6", "8"]));
  it("in an instance", () => shows("const ORDER: Player[] = [P1, P2]; const next = (p: Player) => ORDER[(ORDER.indexOf(p) + 1) % 2]; class T { turn: Player = P1; go() { this.turn = next(this.turn); } } program(() => { const t = new T(); print(t.turn === CurrentPlayer ? \"me\" : \"no\"); t.go(); print(t.turn === CurrentPlayer ? \"me\" : \"no\"); t.go(); print(t.turn === CurrentPlayer ? \"me\" : \"no\"); });", ["me", "no", "me"]));
  it("in a list that grows", () => shows("const ORDER: Player[] = [P1, P2]; const next = (p: Player) => ORDER[(ORDER.indexOf(p) + 1) % 2]; program(() => { const q: Player[] = [P1]; q.push(next(q[0])); q.push(next(q[1])); for (const p of q) print(p === CurrentPlayer ? \"me\" : \"no\"); });", ["me", "no", "me"]));
  it("in the state of a game", () => shows("const SEATS: Player[] = [P1, P2]; const s = { n: 0 }; program(() => { const g = { turn: 0, who: P1 as Player, log: [] as Player[] }; const next = () => { g.turn = (g.turn + 1) % SEATS.length; g.who = SEATS[g.turn]; g.log.push(g.who); }; for (let k = 0; k < 3; k++) { print(g.who === CurrentPlayer ? \"me\" : \"no\"); next(); } print(`${g.log.filter((p) => p === CurrentPlayer).length}`); }, { owner: [P1, P2] });", ["me", "no", "me", "1"], ["me", "no", "me", "1", "no", "me", "no", "2"]));
  it("and nobody from past its end", () => {
    const r = compiled("const ORDER: Player[] = [P1, P2]; program(() => { let i = 1; i += 3; let turn: Player = ORDER[i]; print(turn === CurrentPlayer ? \"me\" : \"no\"); i = 0; turn = ORDER[i]; print(turn === CurrentPlayer ? \"me\" : \"no\"); });");
    expect(simulatePrograms(r.ir, 12, { strings: r.strings }).events.flatMap((e) => (e.text === undefined ? [] : [e.text]))).toEqual(["no", "me"]);
  });
});

describe("a field of the row of a player or a unit type,", () => {
  it("in a comparison", () => shows("interface Row { who: Player; gold: number } const rowOf = (l: Row[], p: Player) => l.find((r) => r.who === p); program(() => { let cost = 5; const rows: Row[] = [{ who: P1, gold: 8 }, { who: P2, gold: 9 }]; if (rowOf(rows, P2)!.gold >= cost) print(\"rich\"); });", ["rich"]));
  it("in a sum", () => shows("interface Row { who: Player; gold: number } const rowOf = (l: Row[], p: Player) => l.find((r) => r.who === p); program(() => { let cost = 5; const rows: Row[] = [{ who: P1, gold: 8 }, { who: P2, gold: 9 }]; print(`${rowOf(rows, P2)!.gold * cost}`); });", ["45"]));
  it("added on", () => shows("interface Row { who: Player; gold: number } const rowOf = (l: Row[], p: Player) => l.find((r) => r.who === p); program(() => { let sum = 5; const rows: Row[] = [{ who: P1, gold: 8 }, { who: P2, gold: 9 }]; sum += rowOf(rows, P2)!.gold; print(`${sum}`); });", ["14"]));
  it("by the unit type", () => shows("interface Row { kind: UnitType; cost: number } const COSTS: Row[] = [{ kind: units.TerranMarine, cost: 5 }, { kind: units.TerranGhost, cost: 8 }]; const row = (l: Row[], u: UnitType) => l.find((r) => r.kind === u); program(() => { let k = 6; if (row(COSTS, units.TerranGhost)!.cost > k) print(\"dear\"); });", ["dear"]));
  it("of one that says there is a row", () => shows("interface Row { who: Player; gold: number } const rowOf = (l: Row[], p: Player) => l.find((r) => r.who === p)!; program(() => { let cost = 5; const rows: Row[] = [{ who: P1, gold: 8 }, { who: P2, gold: 9 }]; if (rowOf(rows, P2).gold >= cost) print(\"rich\"); });", ["rich"]));
});

describe("a record of a list from outside, changed through a copy of it while the list is used elsewhere, is refused", () => {
  const OUTSIDE = /ITEMS was made when the script was built, and a program cannot change its records while the map is played/;
  it("in a function, by find()", () => expect(messages("interface I { n: number; on: boolean } const ITEMS: I[] = [{ n: 6, on: false }, { n: 9, on: true }]; const use = (x: I) => { x.n--; }; program(() => { const l1 = [...ITEMS]; const f = () => { l1.find((x) => x.n > 5)!.on = true; }; f(); use(ITEMS[1]); print(l1.map((x) => x.n).join()); });").join()).toMatch(OUTSIDE));
  it("by find()", () => expect(messages("interface I { n: number; on: boolean } const ITEMS: I[] = [{ n: 6, on: false }, { n: 9, on: true }]; program(() => { const l1 = ITEMS.filter((x) => x.n > 3); l1.find((x) => x.n > 6)!.n = 3; print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("by at()", () => expect(messages("interface I { n: number; on: boolean } const ITEMS: I[] = [{ n: 6, on: false }, { n: 9, on: true }]; program(() => { const l1 = ITEMS.filter((x) => x.n > 3); l1.at(-1)!.n = 3; print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("by a helper that gives the row", () => expect(messages("interface I { n: number; on: boolean } const ITEMS: I[] = [{ n: 6, on: false }, { n: 9, on: true }]; const best = (l: I[]) => l.reduce((a, b) => (b.n > a.n ? b : a)); program(() => { const l1 = ITEMS.filter((x) => x.n > 3); best(l1).n = 1; print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("by a second name for the list", () => expect(messages("interface I { n: number; on: boolean } const ITEMS: I[] = [{ n: 6, on: false }, { n: 9, on: true }]; program(() => { const l = ITEMS; for (const e of l) e.n--; print(`${ITEMS[0].n}`); });").join()).toMatch(OUTSIDE));
  it("in a loop over the copy", () => expect(messages("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = ITEMS.filter((x) => x.n > 6); for (const e of l) e.n--; print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("in a function, by a name for the row", () => expect(messages("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = [...ITEMS]; const f = () => { const t = l[1]; t.n = 3; }; f(); print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("in a function, by its place", () => expect(messages("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = [...ITEMS]; const f = () => { l[1].n = 3; }; f(); print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("by a let that takes the row", () => expect(messages("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { const l = [...ITEMS]; let b = l[0]; for (const t of l) if (t.n > b.n) b = t; b.n = 1; print(`${ITEMS[1].n}`); });").join()).toMatch(OUTSIDE));
  it("by a let that takes the copy", () => expect(messages("interface I { n: number } const ITEMS: I[] = [{ n: 6 }, { n: 9 }]; program(() => { let l = [...ITEMS]; l[1].n--; print(`${ITEMS[1].n}`); l = l.filter((x) => x.n > 6); print(`${l.length}`); });").join()).toMatch(OUTSIDE));
  it("and when the copy is made in the argument", () => expect(messages("interface M { hp: number } const FOES: M[] = [{ hp: 1 }, { hp: 4 }]; const heal = (m: M) => { m.hp += 2; }; const run = (l: M[]) => { let k = 0; while (k < 2) { heal(l[0]); k++; } print(`${l[0].hp}`); }; program(() => { run([...FOES]); print(`${FOES[0].hp}`); });").join()).toMatch(/FOES was made when the script was built/));
});

describe("a list of records inside a record, which the program changes", () => {
  const NAME = /st\.foes is a list of records inside a record, and the program changes it\. Give the list a name of its own, const foes = \[\{ … \}, \{ … \}\];, and write foes for st\.foes\./;
  it("in a function that is called twice", () => expect(messages("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { const st = { gold: 0, foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { hit(st.foes[0], 1); print(`${st.foes[0].hp} left`); }; attack(); attack(); });").join()).toMatch(NAME));
  it("under an if of the game", () => expect(messages("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { let k = 0; const st = { gold: 0, foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { hit(st.foes[0], 1); print(`${st.foes[0].hp} left`); }; if (k > 2) attack(); print(`${st.foes[0].hp}`); });").join()).toMatch(NAME));
  it("after a way out", () => expect(messages("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { let k = 1; const st = { gold: 0, foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { if (k > 0) { print(\"no\"); return; } hit(st.foes[0], 1); print(`${st.foes[0].hp} left`); }; attack(); print(`${st.foes[0].hp}`); });").join()).toMatch(NAME));
  it("before something is thrown", () => expect(messages("interface M { hp: number } const hit = (m: M, n: number) => { m.hp -= n; }; program(() => { let k = 0; const st = { foes: [{ hp: 3 }, { hp: 5 }] }; const attack = () => { if (k < 1) throw new Error(\"no\"); hit(st.foes[0], 1); print(\"x\"); }; try { attack(); } catch { print(\"c\"); } print(`${st.foes[0].hp}`); });").join()).toMatch(NAME));
});

describe("a list of pairs worked out in the argument", () => {
  const P = "const P: [number, number][] = [[1, 5], [2, 7], [3, 9]]; ";
  it("is handed to a function as the script is built", () => prints(`${P}const place = (ps: readonly (readonly [number, number])[], at: number) => ps.map(([x, v]) => [at + x, v] as [number, number]); const Q = place(P.filter(([x]) => x > 1), 10); program(() => { for (const [x, v] of Q) print(\`\${x} \${v}\`); });`, ["12 7", "13 9"]));
  it("is handed to one that changes it, under an if that does not hold", () => prints("const up = (ps: [number, number][]) => { for (const p of ps) p[1] += 3; return ps.length; }; program(() => { const P: [number, number][] = [[1, 5], [2, 7]]; let k = 0; if (k > 3) up(P.filter((p) => p[0] > 1)); print(`${P.length} ${k}`); });", ["2 0"]));
  it("and refused where the list is asked for what that one changes: it has copies", () => expect(messages("const up = (ps: [number, number][]) => { for (const p of ps) p[1] += 3; return ps.length; }; program(() => { const P: [number, number][] = [[1, 5], [2, 7]]; let k = 0; if (k > 3) up(P.filter((p) => p[0] > 1)); print(`${P[1][1]}`); });").join()).toMatch(/^filter\(\) holds the rows of P themselves in TypeScript, and here copies of them: p\[1\] \(line 1\) changes one/));
});

describe("a row of a grid handed to a function that is one value", () => {
  it("the last of it", () => prints([
    "const last = (r: number[]) => r[r.length - 1];",
    "program(() => { const g = [[1, 0, 2], [0, 3, 1]]; let i = 0; while (i < 2) { print(`${last(g[i])}`); i++; } });",
  ].join("\n"), ["2", "1"]));
  it("in an if, a sum and twice in a line", () => prints([
    "const sum = (r: number[]) => r.reduce((a, b) => a + b, 0);",
    "program(() => { const g = [[1, 0, 2], [0, 3, 1]]; let i = 0; while (i < 2) { if (sum(g[i]) > 3) print(\"big\"); let x = sum(g[i]) + sum(g[1 - i]); print(`${x}`); i++; } });",
  ].join("\n"), ["7", "big", "7"]));
  it("in a loop's test, and one that is written to after", () => prints([
    "const top = (r: number[]) => Math.max(...r);",
    "const has = (r: number[], v: number) => { return r.includes(v); };",
    "program(() => { const g = [[1, 0, 2], [0, 3, 1]]; let i = 0; while (i < 2 && has(g[i], 0)) { print(`${top(g[i])} ${has(g[i], 3)}`); g[i][0]++; i++; } });",
  ].join("\n"), ["2 false", "3 true"]));
  it("read before what the next argument does", () => prints([
    "const last = (r: number[], n: number) => r[r.length - 1] + n;",
    "program(() => { const g = [[1, 0, 2], [0, 3, 1]]; let i = 0; const nx = () => { print(\"nx\"); i++; return i; }; print(`${last(g[i], nx())} ${i}`); });",
  ].join("\n"), ["nx", "3 1"]));
  it("of a grid made outside", () => prints([
    "const ix = (r: number[], v: number) => r.indexOf(v);",
    "const G = [[1, 0, 2], [0, 3, 1]];",
    "program(() => { let i = 0; while (i < 2) { const a = ix(G[i], 1); print(`${a} ${G[i].some((x) => x > 2)}`); i++; } });",
  ].join("\n"), ["0 false", "2 true"]));
  it("of rows that grow", () => prints([
    "const last = (r: number[]) => r[r.length - 1];",
    "program(() => { const g: number[][] = [[1, 0, 2], [0, 3]]; let i = 0; while (i < 2) { g[i].push(i + 5); print(`${last(g[i])} ${last(g[1 - i])}`); i++; } });",
  ].join("\n"), ["5 3", "6 5"]));
});

describe("a helper that is handed a function and also acts in the game", () => {
  it("does each to its row", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const each = (l: F[], g: (f: F) => void) => { for (const f of l) g(f); print(\"done\"); };",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; each(fs, (f) => up(f)); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["done", "5 7"]));
  it("in the order the lines are in", () => prints([
    "class U { hp = 3; }",
    "const each = (l: U[], g: (f: U) => void) => { for (const f of l) g(f); print(\"done\"); };",
    "program(() => { const fs: U[] = [new U(), new U()]; each(fs, (f) => { f.hp += 2; }); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["done", "5 5"]));
  it("as a function written in the call", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const each = (l: F[], g: (f: F) => void) => { for (const f of l) g(f); print(\"done\"); };",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; each(fs, up); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["done", "5 7"]));
  it("through another that is handed it", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const each = (l: F[], g: (f: F) => void) => { for (const f of l) g(f); };",
    "const all = (l: F[], g: (f: F) => void) => { each(l, g); print(\"done\"); };",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; all(fs, up); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["done", "5 7"]));
  it("asking it whether", () => prints([
    "interface F { hp: number }",
    "const each = (l: F[], g: (f: F) => boolean) => { for (const f of l) if (g(f)) f.hp += 10; print(\"done\"); };",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; each(fs, (f) => f.hp > 4); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["done", "3 15"]));
});

describe("rows that are lists or pairs, picked by filter(),", () => {
  it("are what they were when only the list changes after", () => prints([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const l = P.filter((p) => p[0] >= k); let s = 0; for (const r of l) s += r[1]; P[k][1] += 3; print(`${s} ${P[1][1]}`); });",
  ].join("\n"), ["13 10"]));
  it("are picked anew in each turn", () => prints([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 0; while (k < 2) { const l = P.filter((q) => q[1] > 6); print(`${l.length} ${l[0][1]}`); P[k][1] += 2; k++; } });",
  ].join("\n"), ["1 7", "2 7"]));
  it("can be changed when nobody asks the list for them", () => prints([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const l = P.filter((p) => p[0] >= k); l[0][1] += 3; for (const r of l) r[0]++; print(`${l[0][0]} ${l[0][1]} ${l[1][0]} ${P.length}`); });",
  ].join("\n"), ["2 9 3 2"]));
  it("and other lists of numbers can be", () => prints([
    "const bump = (t: number[]) => { t[0]++; };",
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const score = [0, 0], G = [[1, 1], [2, 2]]; const l = P.filter((p) => p[0] >= k); score[k] += 2; bump(score); G[k][0]++; for (const g of G) g[1]++; print(`${l.length} ${l[0][1]} ${P[0][1]} ${score[0]} ${score[1]} ${G[1][0]} ${G[1][1]}`); });",
  ].join("\n"), ["2 6 6 1 2 3 3"]));
  it("in a class", () => prints([
    "class G { rows: number[][] = [[1, 5], [2, 7]]; add(k: number) { this.rows[k][1]++; } sum() { let s = 0; for (const r of this.rows.filter((p) => p[1] > 5)) s += r[1]; return s; } }",
    "program(() => { const g = new G(); let k = 1; g.add(k); print(`${g.sum()}`); g.add(0); print(`${g.sum()}`); });",
  ].join("\n"), ["8", "14"]));
  it("out of a function", () => prints([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const big = () => { return P.filter((p) => p[0] >= k); }; const l = big(); print(`${l[0][1]} ${l.length}`); P[0][1]++; const m = big(); print(`${m[0][1]}`); });",
  ].join("\n"), ["6 2", "7"]));
  it("and as places they are the rows themselves", () => prints([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 0; P[k][1]++; const l = P.map((_, i) => i).filter((i) => P[i][1] > 6); for (const i of l) P[i][1] += 3; print(`${P[0][1]} ${P[1][1]}`); });",
  ].join("\n"), ["6 10"]));
  it("refused where one is changed and the list asked", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; const l = P.filter((p) => p[0] > k); l[0][1] += 3; print(`${P[1][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves in TypeScript, and here copies of them: l\[0\]\[1\] \(line 1\) changes one, and the other keeps what it had\. Go over P itself, with an if for what filter\(\) asks, or keep the places: P\.map\(\(_, i\) => i\)\.filter\(\(i\) => …\)\.$/));
  it("or the other way round", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; const l = P.filter((p) => p[0] > k); P[k][1] += 3; print(`${P[1][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves in TypeScript, and here copies of them: P\[k\]\[1\]/));
  it("of pairs", () => expect(messages([
    "program(() => { const P: [number, number][] = [[1, 5], [2, 7]]; let k = 1; const l = P.filter((p) => p[0] > k); l[0][1] += 3; print(`${P[1][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("by a function they are handed to", () => expect(messages([
    "const place = (ps: number[][], at: number) => { for (const p of ps) p[1] += at; return ps.length; }; program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 0; while (k < 2) { print(`${place(P.filter((p) => p[0] > 1), 3)} ${P[1][1]}`); k++; } });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves in TypeScript, and here copies of them: p\[1\]/));
  it("or that the list's row is", () => expect(messages([
    "const up = (g: number[][], i: number) => { g[i][1] += 3; };",
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const l = P.filter((p) => p[0] > k); up(P, k); print(`${P[1][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves in TypeScript, and here copies of them: g\[i\]\[1\]/));
  it("in a loop over them", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 0; P[k][1]++; for (const p of P.filter((q) => q[1] > 6)) p[1] += 3; print(`${P[0][1]} ${P[1][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("under a name", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const l = P.filter((p) => p[0] > k); const r = l[0]; r[1] = 9; print(`${P[1][1]} ${r[1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves in TypeScript, and here copies of them: r\[1\]/));
  it("out of a function, too", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const big = () => { return P.filter((p) => p[0] > k); }; const l = big(); l[0][1] += 3; print(`${P[1][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("and picked twice", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const l = P.filter((p) => p[0] > 0).filter((p) => p[0] > k); l[0][1] += 3; print(`${P[1][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
});

describe("and again where the filter() is come to again:", () => {
  it("of a list made anew in each turn too", () => prints([
    "program(() => { let k = 0; while (k < 2) { const P: number[][] = [[1, 5], [2, 7]]; P[k][1]++; const l = P.filter((q) => q[1] > 6); l[0][1]++; print(`${l[0][1]}`); k++; } });",
  ].join("\n"), ["8", "9"]));
  it("two lists with one each", () => prints([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]], Q: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; Q[0][1] += k; const l = P.filter((p) => p[0] >= k), m = Q.filter((p) => p[0] >= k); l[0][1]++; m[1][1]++; print(`${l[0][1]} ${m[1][1]}`); });",
  ].join("\n"), ["7 8"]));
  it("a list of the function's own", () => prints([
    "const go = (k: number) => { const P: number[][] = [[1, 5], [2, 7]]; P[0][1] += k; const l = P.filter((p) => p[0] > 1); l[0][1]++; print(`${l[0][1]}`); };",
    "program(() => { let k = 1; go(k); k++; go(k); });",
  ].join("\n"), ["8", "8"]));
  it("refused in a loop around it", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 0; P[k][1]++; while (k < 2) { const l = P.filter((q) => q[1] > 6); l[0][1]++; print(`${l[0][1]}`); k++; } });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("in a function called twice", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const big = () => P.filter((p) => p[0] > 1); const l = big(); l[0][1]++; const m = big(); print(`${m[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("and where a row of the list has a name from before", () => expect(messages([
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const r = P[k]; const l = P.filter((p) => p[0] > k); l[0][1]++; print(`${l[0][1]} ${r[1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
});

describe("and with other lists beside it:", () => {
  it("records, and a list in a record", () => prints([
    "interface M { hp: number }",
    "program(() => { const ms: M[] = [{ hp: 1 }, { hp: 2 }]; const st = { rows: 3, at: [4, 5] }; const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; ms[k].hp++; st.at[k]++; const l = P.filter((p) => p[0] >= k); l[0][1] += 3; for (const m of ms) m.hp++; st.at[0]++; print(`${l[0][1]} ${ms[1].hp} ${st.at[1]} ${st.at[0]}`); });",
  ].join("\n"), ["9 4 6 5"]));
  it("a class with a list of its own", () => prints([
    "class G { rows: number[][] = [[1, 5], [2, 7]]; add(k: number) { this.rows[k][1]++; } sum() { let s = 0; for (const r of this.rows.filter((p) => p[1] > 5)) s += r[1]; return s; } }",
    "program(() => { const g = new G(); let k = 1; g.add(k); const P: number[][] = [[1, 5], [2, 7]]; P[0][1] += k; const l = P.filter((p) => p[0] >= k); l[0][1] += 3; g.add(0); print(`${g.sum()} ${l[0][1]} ${l[1][1]}`); });",
  ].join("\n"), ["14 9 7"]));
  it("a class whose list changes at another time", () => prints([
    "class G { rows: number[][] = [[1, 5], [2, 7]]; add(k: number) { this.rows[k][1]++; } best(k: number) { const l = this.rows.filter((p) => p[0] >= k); let s = l[0][1]; for (const r of l) s += r[1]; return s; } }",
    "program(() => { const g = new G(); let k = 1; print(`${g.best(k)}`); g.add(k); print(`${g.best(k)}`); });",
  ].join("\n"), ["17", "18"]));
  it("refused where an instance has the list too", () => expect(messages([
    "class G { constructor(public rows: number[][]) {} sum() { let s = 0; for (const r of this.rows) s += r[1]; return s; } }",
    "program(() => { const P: number[][] = [[1, 5], [2, 7]]; let k = 1; P[0][1] += k; const g = new G(P); const l = P.filter((p) => p[0] >= k); l[0][1] += 3; print(`${g.sum()} ${l[0][1]}`); });",
  ].join("\n")).at(-1)).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("and where the list is a field", () => expect(messages([
    "class G { rows: number[][] = [[1, 5], [2, 7]]; up(k: number) { const l = this.rows.filter((p) => p[0] >= k); l[0][1] += 3; return this.rows[0][1]; } }",
    "program(() => { const g = new G(); let k = 1; print(`${g.up(k)}`); print(`${g.up(k)}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of this\.rows themselves/));
  it("or a function made it", () => expect(messages([
    "const grid = (n: number): number[][] => { const g = [[1, 5], [2, 7]]; g[0][1] += n; return g; };",
    "program(() => { let k = 1; const P = grid(k); const l = P.filter((p) => p[0] >= k); l[0][1] += 3; print(`${P[0][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of P themselves/));
  it("or a record has it", () => expect(messages([
    "program(() => { const st = { rows: [[1, 5], [2, 7]], n: 0 }; let k = 1; st.rows[0][1] += k; const l = st.rows.filter((p) => p[0] >= k); l[0][1] += 3; print(`${st.rows[0][1]} ${l[0][1]}`); });",
  ].join("\n"))[0]).toMatch(/^filter\(\) holds the rows of st\.rows themselves/));
});

describe("a helper that goes over [a, b], hands each on and does something in the game too", () => {
  const top = (does: string) => `interface F { hp: number; id: number } const heal = (f: F, n: number) => { f.hp += n; }; const each = (l: F[], g: (f: F) => void) => { ${does} };\n`;
  const start = "const a: F = { hp: 6, id: 5 }, b: F = { hp: 4, id: 6 };", end = "print(`${a.hp} ${b.hp}`);";
  for (const [name, does, call, want] of [
    ["prints after", "for (const f of l) g(f); print(\"e\");", "each([a, b], (f) => { heal(f, 3); });", ["e", "9 7"]],
    ["prints before", "print(\"e\"); for (const f of l) g(f);", "each([a, b], (f) => heal(f, 3));", ["e", "9 7"]],
    ["asks each", "for (const f of l) { g(f); print(`${f.hp}`); }", "each([a, b], (f) => { heal(f, 3); });", ["9", "7", "9 7"]],
    ["by forEach()", "l.forEach((f) => g(f)); print(`${l.length}`);", "each([a, b], (f) => { heal(f, 3); });", ["2", "9 7"]],
    ["by a count", "for (let i = 0; i < l.length; i++) g(l[i]); print(\"e\");", "each([a, b], (f) => { heal(f, 3); });", ["e", "9 7"]],
    ["called twice", "for (const f of l) g(f); print(\"e\");", "each([a, b], (f) => { heal(f, 3); }); print(`${a.hp}`); each([b, a], (f) => { heal(f, 1); });", ["e", "9", "e", "10 8"]],
    ["what it is handed prints", "for (const f of l) g(f);", "each([a, b], (f) => { heal(f, 3); print(`${f.hp}`); });", ["9", "7", "9 7"]],
  ] as const) it(`is right: ${name}`, async () => {
    expect(await three(`${top(does)}program(() => { ${start} ${call} ${end} });`)).toEqual({ js: [...want], sim: [...want], map: [...want], faults: [] });
  });
  it("pairs, out of filter()", async () => {
    const src = "type P2 = [number, number]; const bump = (r: P2, n: number) => { r[1] += n; }; const each = (l: P2[], g: (r: P2) => void) => { for (const r of l) g(r); print(\"e\"); };\n"
      + "program(() => { const P: P2[] = [[7, 0], [1, 8], [6, 7]]; const c = P.filter((r) => r[0] > 2); each(c, (r) => bump(r, 5)); print(`${P.map((r) => r[1]).join()}`); });";
    expect(await three(src)).toEqual({ js: ["e", "5,8,12"], sim: ["e", "5,8,12"], map: ["e", "5,8,12"], faults: [] });
  });
  it("is refused where it perhaps does not come to it", () => {
    expect(messages(`${top("for (const f of l) g(f); print(\"e\");")}program(() => { let k = 0; ${start} k++; if (k > 3) each([a, b], (f) => { heal(f, 3); }); ${end} });`)).not.toEqual([]);
    expect(messages(`${top("if (l.length > 1) return; for (const f of l) g(f); print(\"e\");")}program(() => { ${start} each([a, b], (f) => { heal(f, 3); }); ${end} });`)).not.toEqual([]);
  });
  it("goes on as it did where the function writes the field itself, of rows in a list", async () => {
    expect(await three(`${top("for (const f of l) g(f); print(\"e\");")}program(() => { const fs: F[] = [{ hp: 6, id: 5 }, { hp: 4, id: 6 }]; const a = fs[0], b = fs[1]; each([a, b], (f) => { f.hp += 3; }); ${end} });`)).toEqual({ js: ["e", "9 7"], sim: ["e", "9 7"], map: ["e", "9 7"], faults: [] });
  });
});
