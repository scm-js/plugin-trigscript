/**
 * Values worked out when JavaScript works them out: before what is stored, pushed or emptied, and again in a loop's test.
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

/** What a script prints in forty frames: the simulator's lines, which the built map's are held to. */
function lines(source: string): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, 40, { strings: r.strings });
  expect(sim.faults).toEqual([]);
  const said = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 40).printed.map((p) => p.text)).toEqual(said);
  return said;
}

describe("a row given from its own fields", () => {
  it("reads each before any is stored", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const rs = [{ x: n, y: n + 1 }, { x: 5, y: 6 }]; const i = n - 2;
 rs[i] = { x: rs[i].x + 1, y: rs[i].x * 2 }; print(\`\${rs[1].x} \${rs[1].y}\`);
 const gs: { x: number; y: number }[] = []; for (let j = 0; j < n; j++) gs.push({ x: j, y: j + 10 });
 gs[i] = { x: gs[i].y, y: gs[i].x }; print(\`\${gs[1].x} \${gs[1].y}\`);
 let p = { x: n, y: 9 }; p = { x: p.y, y: p.x }; print(\`\${p.x} \${p.y}\`);
 gs[0] = { ...gs[0], x: gs[0].y, y: gs[0].x }; print(\`\${gs[0].x} \${gs[0].y}\`); });`)).toEqual(["6 10", "11 1", "9 3", "10 0"]);
    expect(lines(`type R = { name: string; id: number };
program(() => { let n = 0; while (n < 3) n++; const rs: R[] = []; for (let i = 0; i < n; i++) rs.push({ name: \`n\${rs.length}\`, id: rs.length }); for (const r of rs) print(\`\${r.name} \${r.id}\`); rs[1] = { name: \`\${rs[1].name}!\${rs[1].id}\`, id: rs[1].id + 5 }; print(\`\${rs[1].name} \${rs[1].id}\`); });`)).toEqual(["n0 0", "n1 1", "n2 2", "n1!1 6"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const gr: number[][] = [[n, 2, 3], [4]]; gr[1].push(n); const i = n - 3; gr[i] = [gr[i][1], gr[i][2], n]; print(\`\${gr[0][0]} \${gr[0][1]} \${gr[0][2]} \${gr[0].length}\`); gr[i] = [...gr[i], 9]; print(\`\${gr[0].length}\`); });`)).toEqual(["2 3 3 3", "4"]);
  });
  it("keeps its texts and lists, and takes another's", () => {
    expect(lines(`type R = { name: string; id: number; ks: number[] };
program(() => { let n = 0; while (n < 3) n++; const rs: R[] = [{ name: \`a\${n}\`, id: 1, ks: [n, 5] }, { name: \`b\${n}\`, id: 2, ks: [7] }]; const i = n - 3;
 const show = () => { for (const r of rs) print(\`\${r.name} \${r.id} \${r.ks.length} \${r.ks[0]}\`); };
 rs[i] = { ...rs[i], id: 9 }; show();
 rs[i] = { name: rs[i].name, id: rs[i].id + 1, ks: rs[i].ks }; show();
 rs[i + 1] = { ...rs[i], id: 4 }; show(); });`)).toEqual(["a3 9 2 3", "b3 2 1 7", "a3 10 2 3", "b3 2 1 7", "a3 10 2 3", "a3 4 2 3"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
 const gr: number[][] = [[n, 2, 3], [4]]; gr[1].push(n); let i = n - 3, j = n - 3;
 const show = () => { let s = ""; for (const x of gr[0]) s += \`\${x},\`; print(s); };
 gr[i] = [...gr[i], 9]; show(); gr[i] = gr[j]; show(); j = 1; gr[i] = gr[j]; show(); gr[i] = [gr[i][1], gr[i][0]]; show();
 gr[i] = gr[i].map((x) => x + 1); show(); gr[i] = gr[i].filter((x) => x > 4); show(); gr[i] = []; print(\`\${gr[0].length}\`); });`)).toEqual(["3,2,3,9,", "3,2,3,9,", "4,3,", "3,4,", "4,5,", "5,", "0"]);
    expect(lines(`type R = { name: string; id: number; ks: number[] };
class Bag { xs: number[] = []; names: string[] = []; constructor(public id: number) {} drop() { this.xs = this.xs.filter((x) => x % 2 === 1); } add(k: number) { this.xs = [...this.xs, k]; } swap() { this.xs = [this.xs[1], this.xs[0]]; } }
program(() => { let n = 0; while (n < 3) n++; const rs: R[] = []; let i = 0;
 while (i < n) rs.push({ name: \`n\${i}\`, id: i++, ks: [i, rs.length] });
 for (const r of rs) print(\`\${r.name} \${r.id} \${r.ks[0]} \${r.ks.length}\`);
 rs.push({ name: \`a\${rs.length}\`, id: rs.length, ks: [rs.length] }, { name: \`b\${rs.length}\`, id: rs.length, ks: [rs.length] });
 for (const r of rs) print(\`\${r.name} \${r.id} \${r.ks[0]} \${r.ks.length}\`);
 const [a, b] = [1, 2]; rs[a] = { name: rs[b].name + rs[a].name, id: rs[b].id, ks: [rs[a].ks[0], ...rs[b].ks] }; print(\`\${rs[1].name} \${rs[1].id} \${rs[1].ks[0]} \${rs[1].ks[1]} \${rs[1].ks.length}\`);
 const g = new Bag(n); g.add(n); g.add(4); g.add(5); g.swap(); print(g.xs.join()); g.add(7); g.drop(); print(g.xs.join());
 g.names.push(\`x\${g.names.length}\`, \`y\${g.names.length}\`); print(g.names.join()); });`)).toEqual(["n0 0 1 2", "n1 1 2 2", "n2 2 3 2", "n0 0 1 2", "n1 1 2 2", "n2 2 3 2", "a3 3 3 1", "b3 3 3 1", "n2n1 2 2 3 3", "4,3", "3,7", "x0,y0"]);
  });
  it("is one of several put in", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const xs: number[] = [n]; xs.push(xs.length, xs.length); print(xs.join());
const q: number[] = [n, 7]; q.push(q.pop() ?? 0, q.pop() ?? 0); print(q.join());
let k = n; const g = () => ++k; const z: number[] = []; z.push(k, g(), k, g()); print(z.join());
const m: number[] = [n]; m.push(m[m.length - 1] + 1, m[m.length - 1] + 1); print(m.join()); 
const u: number[] = [n]; u.unshift(u.length, u[0]); print(u.join()); });`)).toEqual(["3,1,1", "7,3", "3,4,4,5", "3,4,4", "1,3,3"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const ts: string[] = [\`\${n}\`]; ts.push(\`\${ts.length}\`, \`\${ts.length}\`); print(ts.join());
const rs: { v: number }[] = [{ v: n }]; rs.push({ v: rs.length }, { v: rs.length }); print(\`\${rs[1].v} \${rs[2].v}\`);
const bs: boolean[] = [n > 2]; bs.push(bs.length > 1, bs.length > 1); print(\`\${bs[1]} \${bs[2]}\`);
const ids: number[] = []; ids.push(ids.length + 1, ids.length + 2, ids.length + 3); print(ids.join());
const stack = [n, 5]; stack.push(stack[0], stack[stack.length - 1]); print(stack.join());
});`)).toEqual(["3,1,1", "1 1", "false false", "1,2,3", "3,5,3,5"]);
    expect(lines(`type R = { name: string; id: number; ks: number[]; on: boolean };
program(() => { let n = 0; while (n < 3) n++; const rs: R[] = []; for (let k = 0; k < 3; k++) rs.push({ name: \`a\${k}\`, id: k, ks: [k, n], on: k > 1 }); let i = 1, j = 2;
 const show = () => { let s = ""; for (const r of rs) s += \`\${r.name} \${r.id} \${r.ks.length} \${r.ks[0]} \${r.on}|\`; print(s); }; rs.unshift({ ...rs[1], id: 9 }); show(); });`)).toEqual(["a1 9 2 1 false|a0 0 2 0 false|a1 1 2 1 false|a2 2 2 2 true|"]);
    expect(lines(`type R = { name: string; id: number; ks: number[]; on: boolean };
program(() => { let n = 0; while (n < 3) n++; const rs: R[] = []; for (let k = 0; k < 3; k++) rs.push({ name: \`a\${k}\`, id: k, ks: [k, n], on: k > 1 }); let i = 1, j = 2;
 const show = () => { let s = ""; for (const r of rs) s += \`\${r.name} \${r.id} \${r.ks.length} \${r.ks[0]} \${r.on}|\`; print(s); }; rs.splice(1, 1, { ...rs[2], on: true }); show(); });`)).toEqual(["a0 0 2 0 false|a2 2 2 2 true|a2 2 2 2 true|"]);
  });
});

describe("a place in a list", () => {
  it("is worked out where it stands, in a loop's test and beside what does something", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const paths: number[][] = [[n], [n, 1], [n, 1, 2]]; paths[2].push(9);
 for (let q = 0; q < 3 && paths[q].length < 3; q++) print(\`q\${q}\`); });`)).toEqual(["q0", "q1"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const gr: number[][] = []; gr.push([1, 5]); gr.push([2]); gr.push([0]); let i = 0;
 while (gr[i][0] !== 0) { i++; if (i > 7) break; } print(\`\${i}\`); });`)).toEqual(["2"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const gr: number[][] = []; for (let j = 0; j < 4; j++) { gr.push([j]); for (let k = 0; k < j; k++) gr[j].push(n); }
 let i = 0; while (i < 4 && gr[i].length < n) i++; print(\`\${i}\`); });`)).toEqual(["2"]);
  });
  it("is one, for what an update reads, stores and gives", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const a: number[] = [1, n]; const v = (a[a[1] % 2] += 5); print(\`\${v} \${a[0]} \${a[1]}\`);
const b: number[] = [1, n]; const w = (b[b[1] % 2] = 8); print(\`\${w} \${b[0]} \${b[1]}\`);
const d: number[] = [1, n]; const x = d[d[1] % 2]++; print(\`\${x} \${d[0]} \${d[1]}\`);
const f: number[] = [1, n]; const y = ++f[f[1] % 2]; print(\`\${y} \${f[0]} \${f[1]}\`);
const p: number[] = [1, 0]; p[0] = n - 2; if ((p[p[0]] = 5) === 5) print("five"); print(p.join());
});`)).toEqual(["8 1 8", "8 1 8", "3 1 4", "4 1 4", "five", "1,5"]);
    expect(lines(`class Q { head = 0; ids = [1, 2, 3, 4]; take() { return (this.head = this.ids[this.head]); } }
program(() => { let n = 0; while (n < 3) n++;
const parent = [1, 2, 3, 3, 0]; let x = n - 3;
x = parent[x] = parent[parent[x]]; print(\`\${x} \${parent.join()}\`);
let y = 0; y = parent[parent[y]] = n + 1; print(\`\${y} \${parent.join()}\`);
const rs = [{ x: 1 }, { x: n }]; const v = (rs[rs[1].x % 2].x += 5); print(\`\${v} \${rs[0].x} \${rs[1].x}\`);
const next = [1, 2, 0]; let at = 0; at = next[next[at]] = 0; print(\`\${at} \${next.join()}\`);
let i = 0; const zs = [n, 9]; const u = (zs[i] = i = 1); print(\`\${u} \${i} \${zs.join()}\`);
});`)).toEqual(["2 2,2,3,3,0", "4 2,2,4,3,0", "8 1 8", "0 1,0,0", "1 1 1,9"]);
  });
  it("is the instance's before the arguments change it", () => {
    expect(lines(`class C { constructor(public hp: number) {} hit(by: number): number { this.hp -= by; return this.hp; } }
program(() => { let n = 0; while (n < 3) n++; const cs: C[] = []; for (let i = 0; i < 4; i++) cs.push(new C(10 * i + n)); let p = 0; const next = () => ++p;
cs[p].hit(next()); print(\`\${cs[0].hp} \${cs[1].hp}\`); p = 0; cs[p].hit(++p); print(\`\${cs[0].hp} \${cs[1].hp}\`); p = 1; const r = cs[p].hit(p++); print(\`\${r} \${cs[1].hp} \${cs[2].hp}\`); });`)).toEqual(["2 13", "1 13", "12 12 23"]);
  });
});

describe("loops and recursion", () => {
  it("test what the loop's body changes, a text's pop() too", () => {
    expect(lines(`program(() => {
  let n = 0; while (n < 3) n++;
  const q = ["a", "b"]; q.push(\`c\${n}\`);
  let w = "";
  while (q.length > 0) w += q.pop()!;
  print(w);
});`)).toEqual(["c3ba"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
  const q = ["a", "b"]; q.push(\`c\${n}\`); let w = "";
  while (q.length > 0) { w = w + q.shift()!; } print(w); });`)).toEqual(["abc3"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
  const q = ["a", "b"]; q.push(\`c\${n}\`); while (q.length > 0) { print("x" + q.shift()); } });`)).toEqual(["xa", "xb", "xc3"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let c = 0;
  const q = ["a", "b"]; q.push(\`c\${n}\`); while (q.length > 0) { if (c < 9 && q.shift() === "b") c++; else c += 2; } print(\`\${c}\`); });`)).toEqual(["5"]);
  });
  it("keep what only a do \u2026 while's test reads", () => {
    expect(lines(`program(() => { let n = 0; while (n < 2) n++;
  function f(d: number): number { if (d <= 0) return 1; let i = 0, sum = 0; do { sum += f(d - 1); } while (++i < 2); return sum; }
  print(\`\${f(n)}\`);
});`)).toEqual(["4"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
function walk(d: number): number { if (d <= 0) return 1;
let left = 2, sum = 0; do { sum += walk(d - 1); } while (--left > 0);
return sum; }
print(\`\${walk(n)}\`);
});`)).toEqual(["8"]);
  });
  it("leave a labelled loop inside a function that calls itself", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
function f(d: number): number { let t = 0; outer: for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { if (j === 2) continue outer; t++; if (d > 0) t += f(d - 1); } return t; }
print(\`\${f(n - 1)}\`); });`)).toEqual(["258"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let c = 0;
function g(k: number) { c++; if (k > 0) { row: for (let i = 0; i < 2; i++) { for (let j = 0; j < 2; j++) { if (j === 1) break row; g(k - 1); } } } }
g(n); print(\`\${c}\`); });`)).toEqual(["4"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let left = 0; const grid = [1, 2, 3, 4, 5, 6, 7, 8, 9]; grid[0] = n - 2;
function solve(d: number): boolean { if (d === 0) return true; let ok = false; search: for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { if (grid[y * 3 + x] > d + 4) { left++; if (solve(d - 1)) { ok = true; break search; } } } return ok; }
print(\`\${solve(n)} \${left}\`); });`)).toEqual(["true 3"]);
  });
  it("walk a text as it was when the loop began", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let word = \`ab\${n}\`; let out = "";
  for (const ch of word) { word = word + ch; out = ch + out; if (word.length > 12) break; } print(word); print(out);
  let s = \`x\${n}y\`; for (const ch of s) { s = s.replace(ch, "-"); print(s); } });`)).toEqual(["ab3ab3", "3ba", "-3y", "--y", "---"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const none = String(n).slice(1); let t = "abc" + none; let c2 = "x";
for (const ch of t) { print(ch); t = "q" + ch; } const ns = ["abc" + none]; for (const ch of ns[0]) { print(ch); ns[0] = "zz" + ch; } });`)).toEqual(["a", "b", "c", "a", "b", "c"]);
  });
  it("begin at the first line that does something, whatever empty loops stand before it", () => {
    const top = "const STEPS = [1, 2, 3], TESTING: boolean = false, PLAYERS: Player[] = [P1, P2];\n";
    expect(lines(`${top}program(() => { for (const s of STEPS) if (s === 9) print("nine"); for (const s of STEPS) { if (s < 3) break; print(\`step \${s}\`); } });`)).toEqual([]);
    expect(lines(`${top}program(() => { for (const s of STEPS) { if (TESTING) print(\`t \${s}\`); } for (const s of STEPS) { if (s !== 1) print(\`s \${s}\`); } });`)).toEqual(["s 2", "s 3"]);
    expect(lines(`${top}program(() => { for (const p of PLAYERS) { if (TESTING) print("t"); } for (const p of PLAYERS) { if (p !== CurrentPlayer) print(\`foe \${p}\`); } }, { owner: P2 });`)).toEqual(["foe 0"]);
  });
  it("end the program at a return of its own, before any wait and after one", () => {
    expect(lines(`program(() => { print("a"); if (deaths(P1, units.TerranGhost) === 0) return; print("b"); });`)).toEqual(["a"]);
    expect(lines(`program(() => { for (const t of [1, 2, 3]) { if (t !== 2) continue; print(\`tier \${t}\`); return; } print("none"); });`)).toEqual(["tier 2"]);
    expect(lines(`program(async () => { print("a"); await sleep(frames(2)); if (deaths(P1, units.TerranGhost) === 0) return; print("b"); });`)).toEqual(["a"]);
  });
  it("go on with a kept generator where it was, and through a list's own iterator from where it stands", () => {
    expect(lines(`function* waves() { yield 3; yield 5; yield 8; }
const LEFT = waves(), VALUES = [1, 2, 3].values();
program(() => { let first = 0, rest = 0; for (const n of LEFT) first += n; for (const n of LEFT) rest += n; print(\`\${first} \${rest}\`); let a = 0, b = 0; for (const n of VALUES) a += n; for (const n of VALUES) b += n; print(\`\${a} \${b}\`); });`)).toEqual(["16 0", "6 0"]);
    expect(lines(`const M = new Map([["a", 1], ["b", 2]]); program(() => { let n = 0; for (let i = 0; i < 2; i++) for (const [, v] of M.entries()) n += v; print(\`\${n}\`); });`)).toEqual(["6"]);
  });
});

describe("texts and maps", () => {
  it("cut one of the script's texts by its own length", () => {
    expect(lines(`program(() => {
  let n = 0; while (n < 3) n++;
  let s = "hello"; if (n > 2) s = "abcd";
  print(s.slice(1, -1)); print(\`\${s.slice(1, -1)}|\`); print(\`\${s.charCodeAt(s.length - 1)}\`);
});`)).toEqual(["bc", "bc|", "100"]);
    expect(lines(`const NAMES = ["marine", "ghost", "medic"];
program(() => { let n = 0; while (n < 2) n++;
  const t = NAMES[n - 1]; print(t.slice(1, -1)); });`)).toEqual(["hos"]);
  });
  it("read past the end of a long list, and a long text past a kilobyte", () => {
    expect(lines(`const LONG = "a".repeat(1200) + "XYZ";
program(() => { let n = 0; while (n < 3) n++;
  print(\`[\${LONG.slice(1197 + n)}]\`); print(\`[\${LONG.slice(1197 + n, 1199 + n)}]\`); print(\`[\${LONG.charAt(1198 + n)}]\`); print(\`\${LONG.slice(1197 + n).length}\`); });`)).toEqual(["[XYZ]", "[XY]", "[Y]", "3"]);
  });
  it("tell a key that was never set from one that holds 0", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const m = new Map<number, number>(); m.set(1, 7); m.set(2, 0);
if (m.get(n) === 0) print("wrong"); print(\`\${m.get(n) === 0} \${m.get(n) !== 0} \${m.get(2) === 0} \${m.get(1) === 7}\`);
const v = m.get(n); print(\`\${v === 0}\`); print(\`\${m.get(n) === m.get(2)} \${(m.get(n) ?? 0) === 0}\`);
const b = new Map<number, boolean>(); b.set(1, false); print(\`\${b.get(n) === false} \${b.get(1) === false}\`);
const c = new Map<number, number>(); if (c.get(n) !== 0) print("first"); let z = n - 3; print(\`\${m.get(n) === z} \${z === m.get(n)}\`);
});`)).toEqual(["false true true true", "false", "false true", "false true", "first", "false false"]);
  });
  it("show what a function handed over shows", () => {
    expect(lines(`program(() => {
  const show = (x: string) => { print(x); };
  const NAMES = ["a", "b"];
  NAMES.forEach(show);
  for (const x of NAMES) show(x);
  print("end");
});`)).toEqual(["a", "b", "a", "b", "end"]);
  });
});

describe("a row literal", () => {
  it("is worked out in the order it is written, its lists, texts and records too", () => {
    expect(lines(`type E = { p: { x: number; y: number }; k: number };
program(() => { let n = 0; while (n < 3) n++; let seed = 1; const roll = () => { seed = seed * 3 + 1; return seed; };
  const es: E[] = []; for (let i = 0; i < n; i++) es.push({ p: { x: i, y: roll() }, k: i });
  es[1] = { p: { x: seed, y: roll() }, k: seed };
  for (const e of es) print(\`\${e.p.x} \${e.p.y} \${e.k}\`); });`)).toEqual(["0 4 0", "40 121 121", "2 40 2"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
  let total = 0; const buy = (cost: number) => { total += cost; return cost; };
  const log: { cost: number; after: string; marks: number[] }[] = [];
  log.push({ cost: buy(5), after: \`total \${total}\`, marks: [total, n] });
  log.push({ after: \`total \${total}\`, marks: [total, n], cost: buy(7) });
  for (const l of log) print(\`\${l.cost} \${l.after} \${l.marks[0]}\`);
});`)).toEqual(["5 total 5 5", "7 total 5 5"]);
  });
  it("reads the row it replaces, and copies the last one", () => {
    expect(lines(`program(() => { let i = 0; while (i < 1) i++; const qs = [{ total: 0, q: [1] }, { total: 0, q: [4, 5, 6] }]; qs[i] = { total: qs[i].q[0] + qs[i].q[2], q: [qs[i].q[1]] }; print(\`\${qs[i].total} \${qs[i].q.length} \${qs[i].q[0]}\`); });`)).toEqual(["10 1 5"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const f = (d: number): number => { const xs: { v: number; l: number[] }[] = [{ v: d, l: [d, 1] }]; if (d <= 0) return xs[0].l.length; const t = f(d - 1); xs[0] = { v: xs[0].l[0] + t, l: [...xs[0].l, t] }; return xs[0].v + xs[0].l.length + xs[0].l[2]; }; print(\`\${f(n)}\`); print(\`\${f(2) + f(1)}\`);
});`)).toEqual(["48", "29"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const rs: { id: number; list: number[] }[] = [{ id: 1, list: [7, 8] }]; rs.push({ ...rs[rs.length - 1], id: n }); print(\`\${rs[1].id} \${rs[1].list.length}\`);
const gr: number[][] = [[1], [4, 5]]; gr.push(gr[gr.length - 1]); print(\`\${gr[2].length}\`); gr.push([gr.length, 1], [gr.length, 2]); print(\`\${gr[3][0]} \${gr[4][0]}\`);
});`)).toEqual(["3 2", "2", "3 3"]);
  });
  it("keeps a text of its own in an array of a fixed size", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const top: { name: string; score: number }[] = [{ name: "none", score: 0 }, { name: "none", score: 0 }];
top[0] = { name: \`p\${n}\`, score: 5 }; top[1] = { name: \`q\${n}\`, score: 4 }; for (const r of top) print(\`\${r.name} \${r.score}\`);
});`)).toEqual(["p3 5", "q3 4"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
  const t: { who: string; pts: number }[] = [{ who: "-", pts: 0 }, { who: "-", pts: 0 }, { who: "-", pts: 0 }];
  const add = (who: string, pts: number) => { for (let i = 0; i < 3; i++) if (pts > t[i].pts) { for (let k = 2; k > i; k--) t[k] = { who: t[k - 1].who, pts: t[k - 1].pts }; t[i] = { who, pts }; return; } };
  add(\`ann\${n}\`, 5); add(\`bob\${n}\`, 9); add(\`cat\${n}\`, 7); add(\`dan\${n}\`, 1);
  for (const r of t) print(\`\${r.who}=\${r.pts}\`);
});`)).toEqual(["bob3=9", "cat3=7", "ann3=5"]);
  });
});

describe("a list in a row", () => {
  it("is read as wide as its cells are, and from its end, after other parts of a line", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
const rs: { l: u32[] }[] = []; rs.push({ l: [4000000000 as u32, 5 as u32] }); print(\`\${n} \${rs[0].l[0]}\`); let i = 0; while (rs[0].l[i] > 5) i++; print(\`\${i}\`);
});`)).toEqual(["3 4000000000", "1"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let seed = 1; const roll = () => { seed = seed * 3 + 1; return seed; };
  const es: { id: number; bag: number[] }[] = []; for (let i = 0; i < n; i++) es.push({ id: i, bag: [seed, 4, i] });
  for (const e of es) print(\`\${e.id} \${e.bag[e.bag.length - 1]}\`); });`)).toEqual(["0 0", "1 1", "2 2"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; const hist: { id: number; path: number[]; flags: boolean[] }[] = []; for (let i = 0; i < 2; i++) hist.push({ id: i, path: [i, n + i, n], flags: [i > 0, n > 2] });
 for (const h of hist) print(\`\${h.id}: \${h.path[h.path.length - 2]} \${h.flags[h.flags.length - 1] ? "yes" : "no"} \${h.path[h.path[0]]}\`); });`)).toEqual(["0: 3 yes 0", "1: 4 yes 4"]);
  });
  it("is read through a function that gives an instance, once", () => {
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
class A { l: number[] = []; constructor(k: number) { this.l.push(k); } } const as = [new A(1), new A(2)]; const pick = (k: number) => as[k];
print(\`\${n + pick(n - 2).l[0]}\`);
});`)).toEqual(["5"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
class T { items: number[] = []; add(k: number) { this.items.push(k); return this; } }
const t = new T(); print(\`\${n + t.add(4).add(n).items.length}\`); print(\`\${n + t.add(1).items[2]}\`); print(\`\${t.items.length}\`);
});`)).toEqual(["5", "4", "3"]);
    expect(lines(`class U { hist: number[] = []; hit(d: number) { this.hist.push(d); return this; } }
program(() => { let t = 0; while (t < 1) t++; const us = [new U(), new U()]; const cur = () => us[t]; let sum = 0; for (let i = 0; i < 3; i++) sum += t + cur().hit(i).hist[i] * 2; print(\`\${sum} \${us[1].hist.length}\`); if (t === 1 && cur().hit(5).hist.length === 4) print("four"); let best = Math.max(t, new U().hit(8).hist[0]); print(\`\${best}\`); });`)).toEqual(["9 3", "four", "8"]);
    expect(lines(`class Inv { slots: number[] = [3, 1, 2]; sorted() { const o = new Inv(); o.slots.sort((a, b) => a - b); return o; } }
program(() => { let t = 0; while (t < 1) t++; const inv = new Inv(); print(\`\${t + inv.sorted().slots[0]} \${t * inv.sorted().slots[2]} \${inv.slots[0]}\`); const q = t > 0 ? inv.sorted().slots[1] : 0; print(\`\${q}\`); });`)).toEqual(["2 3 3", "2"]);
  });
});

describe("which one an expression names", () => {
  it("is worked out once: const { x, y } = path[i++], gs[i++].hurt()", () => {
    expect(lines(`program(() => { let at = 0; const waves = [{ kind: 1, count: 4, delay: 2 }, { kind: 2, count: 6, delay: 3 }, { kind: 3, count: 8, delay: 5 }]; while (at < waves.length) { const { kind, count, delay } = waves[at++]; print(\`\${kind} \${count} \${delay}\`); } });`)).toEqual(["1 4 2", "2 6 3", "3 8 5"]);
    expect(lines(`class G { hp = 9; id: number; constructor(id: number) { this.id = id; } hurt() { this.hp -= this.id; print(\`\${this.id}:\${this.hp}\`); } }
program(() => { const gs = [new G(1), new G(2), new G(3)]; let i = 0; while (i < 3) gs[i++].hurt(); print(\`\${i} \${gs[2].hp}\`); });`)).toEqual(["1:8", "2:7", "3:6", "3 6"]);
  });
  it("is, in a loop's test and right of &&, where it stands", () => {
    expect(lines(`class C { hp: number; constructor(x: number) { this.hp = x; } take(by: number) { this.hp -= by; return this.hp > 0; } }
program(() => { const cs = [new C(3), new C(4), new C(1), new C(9)]; let n = 0, k = 0; const roll = () => { k++; return k; }; while (cs[n].take(roll())) n++; print(\`\${n} \${k} \${cs[0].hp} \${cs[1].hp} \${cs[2].hp}\`); });`)).toEqual(["2 3 2 2 -2"]);
    expect(lines(`class C { hp: number; constructor(x: number) { this.hp = x; } take(by: number) { this.hp -= by; return this.hp > 0; } }
program(() => { const cs = [new C(3), new C(4), new C(1), new C(9)]; let k = 0, n = 0; const roll = () => { k++; return k; }; for (; n < 4 && cs[n].take(roll()); n++) {} print(\`\${n} \${k}\`); n = 9; if (n < 4 && cs[n].take(roll())) print("no"); print(\`\${k}\`); do { n--; } while (n > 3 || cs[n].take(k++)); print(\`\${n} \${k}\`); });`)).toEqual(["2 3", "3", "2 5"]);
  });
});

describe("a table of commands", () => {
  it("shows what its functions show, one-line arrows or not", () => {
    expect(lines(`const CMDS = [{ name: "heal", run: () => print("healed") }, { name: "pay", run: () => print("paid") }];
program(() => {
for (const c of CMDS) c.run();
});`)).toEqual(["healed", "paid"]);
    expect(lines(`const EVENTS = [{ at: 1, go: () => print("wave one") }, { at: 3, go: () => print("wave three") }];
const hud = { say: (who: string, line: string) => print(\`\${who}: \${line}\`) };
program(async () => {
  for (let t = 0; t < 4; t++) { for (const e of EVENTS) if (e.at === t) e.go(); await nextFrame(); }
  hud.say("Bob", "done");
});`)).toEqual(["wave one", "wave three", "Bob: done"]);
    expect(lines(`interface Stage { name: string; begin: () => void }
const STAGES: Stage[] = [{ name: "intro", begin: () => print("welcome") }, { name: "fight", begin: () => print("go") }];
program(() => { for (const s of STAGES) { print(s.name); s.begin(); } });`)).toEqual(["intro", "welcome", "fight", "go"]);
    expect(lines(`const CMDS = [{ at: 1, run: () => print("one") }, { at: 2, run: () => print("two") }];
program(() => {
CMDS.forEach((c) => c.run());
});`)).toEqual(["one", "two"]);
  });
});

describe("what the script knows", () => {
  it("is compared with a key's value as it is", () => {
    expect(lines(`const LEVELS = [10, 20, 30];
program(() => { let k = 0; while (k < 2) k++; const best = new Map<number, number>(); best.set(2, 30); if (best.get(k) === LEVELS.reduce((a, b) => Math.max(a, b), 0)) print("top"); print(\`\${best.get(k) !== LEVELS.filter((x) => x > 15).length} \${best.get(9) === LEVELS.find((x) => x > 15)} \${LEVELS.findIndex((x) => x > 15) === best.get(k)}\`); });`)).toEqual(["top", "true false false"]);
    expect(lines(`program(() => { let k = 0; while (k < 2) k++; const m = new Map<number, number>(); m.set(2, -1); print(\`\${m.get(k) === -1} \${m.get(3) === 0} \${m.get(k) === [4, 5].indexOf(6)}\`); });`)).toEqual(["true false true"]);
  });
  it("starts a record that changes", () => {
    expect(lines(`const START = { gold: 50 }; const NAMES = ["ann", "bob"];
program(() => { const p = { gold: START.gold, lives: 3, name: NAMES[0] }; p.gold += 5; p.lives--; p.name = NAMES[1]; print(\`\${p.gold} \${p.lives} \${p.name}\`); });`)).toEqual(["55 2 bob"]);
    expect(lines(`const W = 4;
program(() => { const box = { at: { x: W, y: W * 2 }, open: false }; box.at.x++; box.open = true; print(\`\${box.at.x} \${box.at.y} \${box.open}\`); let r = { a: W }; r = { a: W + 1 }; r.a++; print(\`\${r.a}\`); });`)).toEqual(["5 8 true", "6"]);
    expect(lines(`const HP = 7;
program(() => { const r = { hp: HP, max: HP }; print(\`\${r.hp} \${r.max}\`); const xs = [HP, 2]; xs[0]++; print(\`\${xs[0]}\`); const cfg = { k: HP }; let t = 0; while (t < cfg.k) t++; print(\`\${t}\`); });`)).toEqual(["7 7", "8", "7"]);
  });
  it("is a text of any length, one of several too", () => {
    expect(lines(`const A = "abcdefghij".repeat(120), B = "0123456789".repeat(120);
program(() => { let level = 0; while (level < 2) { const map = level === 0 ? A : B; let c = 0; for (const ch of map) if (ch === "b" || ch === "7" || ch === "8") c++; print(\`\${c} \${map[1101]}\`); level++; } });`)).toEqual(["120 b", "240 1"]);
  });
});

describe("a loop whose test calls a function used elsewhere", () => {
  it("ends", () => {
    expect(lines(`class Stack { private xs: number[] = []; get size() { return this.xs.length; } push(v: number) { this.xs.push(v); } pop() { return this.xs.pop()!; } get empty() { return this.xs.length === 0; } }
program(() => { let n = 0; while (n < 3) n++; const s = new Stack(); while (s.size < 4) { s.push(s.size * n); } while (!s.empty) { print(\`\${s.pop()} \${s.size} \${s.empty}\`); } });`)).toEqual(["9 3 false", "6 2 false", "3 1 false", "0 0 true"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let hp = 9; const alive = () => { if (hp > 2) return true; return false; }; const hit = () => { hp -= n; return hp; }; while (alive()) { print(\`\${hit()} \${alive()}\`); } });`)).toEqual(["6 true", "3 true", "0 false"]);
    expect(lines(`class Queue { items: number[] = []; get full() { return this.items.length >= 3; } add(v: number) { this.items.push(v); } }
program(() => { let n = 0; while (n < 2) n++;
  const q = new Queue(); let v = 1; const room = () => { if (q.full) return false; return v < 100; };
  while (room()) { q.add(v * n); v++; }
  while (!q.full) q.add(0);
  print(\`\${q.items.length} \${q.items[2]} \${room() ? "room" : "full"}\`);
});`)).toEqual(["3 6 full"]);
  });
});

describe("what would be lost, or never end", () => {
  const refused = (source: string) => compile(source).diagnostics.map((d) => d.message).join(" ");
  it("is refused: lines a table's functions show while the script is built", () => {
    expect(refused(`type Cmd = { at: number; run: () => void };
const CMDS: Cmd[] = [{ at: 1, run: () => { print("one"); } }];
program(() => { for (const c of CMDS) c.run(); print("end"); });`)).toContain("what it does would be lost");
    expect(refused(`const util = { say: (s: string) => { print(s); } };
program(() => { ["a", "b"].forEach(util.say); print("end"); });`)).not.toBe("");
  });
  it("is done, where forEach would throw away the action its function gives", () => {
    const r = compile(`function pay(n: number) { return setResources(P1, "add", n, "ore"); }
program(() => { [6, 7].forEach((n) => pay(n)); for (const n of [1, 2]) pay(n); });`);
    expect(r.diagnostics).toEqual([]);
    expect(simulatePrograms(r.ir, 2, { strings: r.strings }).events.map((e) => e.action?.target)).toEqual([6, 7, 1, 2]);
    const named = compile(`function pay(n: number) { return setResources(P1, "add", n, "ore"); }
program(() => { [6, 7].forEach(pay); });`);
    expect(named.diagnostics).toEqual([]);
    expect(simulatePrograms(named.ir, 2, { strings: named.strings }).events.map((e) => e.action?.target)).toEqual([6, 7]);
  });
  it("is not, where a function puts the actions it makes in a list", () => {
    expect(refused(`const kept: Action[] = []; const setup = (n: number) => { for (let i = 0; i < n; i++) kept.push(setResources(P1, "add", i, "ore")); };
const add = (n: number) => { kept.push(setResources(P1, "add", n, "gas")); };
program(() => { setup(3); [1, 2].forEach(add); print(\`\${kept.length}\`); for (const a of kept) a; });`)).toBe("");
  });
  it("is refused: a loop only a task it starts could end", () => {
    expect(refused(`program(async () => { let left = 3; const guard = async () => { left--; await nextFrame(); print("gone"); };
  while (left > 0) { start(guard()); } print("all out"); });`)).toContain("condition never changes inside it");
  });
});

describe("once() and rose() where they may not be asked at all", () => {
  // (JavaScript's own answers, a latch each.)
  const wait = "t++; await nextFrame(); } print(s);";
  it("take their latch only when they are asked: the later part of && and ||, one of two, a helper", () => {
    expect(lines(`program(async () => { let t = 0, s = ""; while (t < 24) { const w = Math.trunc(t / 6);
 if (w == 1 && once(t > 3)) s += \`a\${t} \`; if (w == 1 && rose(t % 3 == 0)) s += \`b\${t} \`; if (w == 2 || once(t > 1)) s += \`c\${t} \`; const k = w >= 1 && once(t > 1) && w < 9; if (k) s += \`d\${t} \`; if (f(w == 3, t > 2)) s += \`e\${t} \`;
 if ((w == 2 ? once(t > 4) : false)) s += \`g\${t} \`; ${wait} });
const f = (a: boolean, c: boolean) => a && once(c);`)).toEqual(["c2 a6 b6 d6 b9 c12 g12 c13 c14 c15 c16 c17 e18 "]);
  });
  it("and random() in the place of a compound assignment are asked once for it", () => {
    expect(lines(`program(async () => { let xs = [100, 0], ys = [0, 0, 0], t = 0, s = ""; while (t < 30) { xs[once(t > 3) ? 0 : 1] += 1; ys[random(3)]++; ${wait.replace("print(s)", "print(`${xs[0]} ${xs[1]} ${ys[0] + ys[1] + ys[2]}`)")} });`)).toEqual(["101 29 30"]);
  });
});

describe("what a record or a list of the script's has no entry for", () => {
  it("is what stands after ??, asked only then", () => {
    expect(lines(`const PRICE: Record<number, number> = { 0: 0, 1: 25, 4: 5 }, L = [10, 20], HALF: Record<number, number> = { 2: 1.5 };
const worth = (t: number) => PRICE[t] ?? 1;
program(() => { let i = -1, calls = 0, s = ""; const other = () => { calls++; return 9; }; while (i < 6) { s += \`\${worth(i)} \${L[i] ?? (PRICE[i] ?? -1)} \${PRICE[i] ?? other()} \${(HALF[i] ?? 0.5) > 1}, \`; i++; } print(\`\${s}\${calls}\`); });`))
      .toEqual(["1 -1 9 false, 0 10 0 false, 25 20 25 false, 1 -1 9 true, 1 -1 9 false, 5 5 5 false, 1 -1 9 false, 4"]);
  });
});
