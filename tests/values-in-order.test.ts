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
