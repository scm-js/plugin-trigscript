/**
 * What the script says of a value and what it holds while the map is played: a table asked with a name TypeScript has narrowed, a helper
 * that reads the game, a value that may be missing in a text or left out of a call, a number as a test, a list looked through for a
 * value. JavaScript says what a script prints; the simulator and the built map are held to it.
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
const refused = (source: string) => compile(source).diagnostics.map((d) => `${d.line}: ${d.message}`);

async function asJavaScript(source: string): Promise<string[]> {
  const out: string[] = [], nextFrame = () => new Promise<void>((done) => setTimeout(done, 0));
  let ran: unknown;
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  new Function("print", "program", "nextFrame", js)((s: string) => out.push(s), (body: () => unknown) => { ran = body(); }, nextFrame);
  await ran;
  return out;
}

/** What the simulator prints. */
function simulated(source: string): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`), source).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  return simulatePrograms(r.ir, 40, { strings: r.strings }).events.filter((e) => e.text !== undefined).map((e) => e.text!);
}

/** The same of the simulator and of the built map. */
function built(source: string, want: string[]) {
  expect(simulated(source), source).toEqual(want);
  const r = compile(source), out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 40).printed.map((p) => p.text), source).toEqual(want);
}
const same = async (source: string) => built(source, await asJavaScript(source));

describe("a table asked with a name of a few texts", () => {
  const D = `type D = "easy" | "hard";\nconst MULT: Record<D, number> = { easy: 1, hard: 3 };\n`;
  it("reads what the name holds, not what TypeScript has narrowed it to", async () => {
    await same(`${D}program(() => { let mode: D = "easy"; function set() { mode = "hard"; } set(); print(\`\${MULT[mode]} \${MULT[mode!]}\`); });`);
    await same(`${D}class U { state: D = "easy"; go() { this.state = "hard"; } v() { this.state = "easy"; this.go(); return MULT[this.state]; } }
program(() => { const u = new U(); print(\`\${u.v()}\`); });`);
    await same(`${D}program(() => { const g: { mode: D } = { mode: "easy" }; function set() { g.mode = "hard"; } g.mode = "easy"; set(); print(\`\${MULT[g.mode]}\`); });`);
  });
  it("writes there too", async () => {
    await same(`${D}program(() => { const c: Record<D, number> = { easy: 1, hard: 3 }; let mode: D = "easy"; function set() { mode = "hard"; } set(); c[mode] += 5; c[mode]++; print(\`\${c.easy} \${c.hard}\`); });`);
  });
});

describe("a helper that reads the game", () => {
  it("is asked when the map is played, whatever way it is written", () => {
    expect(simulated(`const TEAM = [P1, P2];
const some = () => countUnits(P1, units.TerranMarine) > 0 ? 1 : 0;
const all = () => TEAM.filter((p) => some() === 1 && p !== P2).length;
function word() { return some() ? "some" : "none"; }
program(() => { const near = () => bring(P1, units.TerranMarine, locations.Anywhere, ">=", 1) ? 1 : 0; print(\`\${some()} \${all()} \${word()} \${near()}\`); }, { owner: P1 });`)).toEqual(["0 0 none 0"]);
  });
  it("stays a condition where it gives one", () => {
    const has = `const has = (p: Player = P1) => bring(p, units.TerranMarine, locations.Anywhere, ">=", 1);\n`;
    expect(simulated(`${has}program(() => { if (has() || !has()) print("asked"); print(has() ? "some" : "none"); }, { owner: P1 });`)).toEqual(["asked", "none"]);
    expect(refused(`${has}program(() => { let p: Player = P1, k = 0; k++; if (k > 3) p = P2; if (has(p)) print("some"); }, { owner: P1 });`).join()).toContain("Give back a comparison instead");
  });
});

describe("a number or a word in a text", () => {
  it("shows the word when there is no number, however little TypeScript thinks there is", async () => {
    await same(`program(() => { let target: number | undefined = undefined; print(\`Target: \${target ?? "none"}\`); target = 5; print("end"); });`);
    await same(`program(() => { let target: number | undefined = undefined; function set() { target = 7; } set(); print(\`Target: \${target ?? "none"}\`); });`);
    await same(`program(() => { let t: number | null = null; print("x" + (t ?? "none")); let b: boolean | undefined = undefined; print(\`\${b ?? "none"}\`); b = true; print(\`\${b ?? "none"}\`); t = 4; });`);
    await same(`class Q { t?: number; go() { this.t = undefined; this.s(); return \`\${this.t ?? "none"}\`; } s() { this.t = 4; } }
program(() => { const q = new Q(); print(q.go()); });`);
  });
});

describe("a number as a test", () => {
  it("is true when it is not 0", async () => {
    await same(`program(() => { const q: number[] = []; q.push(1); q.push(4); while (q.length) { print(\`\${q.shift()!}\`); } if (!q.length) print("empty"); print(\`\${!!q.length} \${Boolean(q.length)}\`); });`);
    await same(`program(() => { let n = 3; while (n--) print(\`\${n}\`); print(\`end \${n}\`); for (let i = 3; i--;) print(\`\${i}\`); let m = 3; while (--m) print(\`\${m}\`); });`);
    await same(`program(() => { let n = 5, m = 0; while ((m = n & 3)) { n--; print(\`\${n} \${m}\`); } if (n -= 4) print("no"); else print("zero"); });`);
    await same(`program(() => { const m = new Map<number, number>(); let k = 2; k++; m.set(k, 4); if (m.size) print("has"); m.delete(k); if (!m.size) print("none"); let s = "ab"; s += "c"; while (s.length) s = s.slice(1); print(\`\${s.length}\`); });`);
  });
  it("still says when a loop would freeze the game, and not of a loop with a line that is wrong", () => {
    expect(refused(`program(() => { const q: number[] = []; q.push(1); while (q.length) { print("x"); } });`).join()).toContain("the game would freeze");
    const said = refused(`program(() => { let s = "x"; s += "y"; while (nope(s)) { print("x"); } });`);
    expect(said.length).toBeGreaterThan(0);
    expect(said.join()).not.toContain("freeze");
  });
});

describe("a parameter that is left out", () => {
  it("ends the function where it returns, and reads nothing after", async () => {
    await same(`function dmg(base: number, bonus?: number) { if (bonus === undefined) return base; return base + bonus; }
program(() => { let a = 5; a++; print(\`\${dmg(a)} \${dmg(a, 2)} \${dmg(a, a)}\`); });`);
    await same(`function dmg(base: number, bonus?: number) { if (bonus === undefined) bonus = 10; return base + bonus; }
program(() => { let a = 5; a++; print(\`\${dmg(a)} \${dmg(a, 2)}\`); });`);
    await same(`function f(n: number, bonus?: number, who?: string) { if (!bonus) { if (!who) return n; return n + 1; } n += bonus; if (who === undefined) { return n; } else { n += 100; } return n + who.length; }
program(() => { let a = 5; a++; print(\`\${f(a)} \${f(a, 2)} \${f(a, 2, "abc")} \${f(a, undefined, "x")}\`); });`);
  });
  it("does so out of a loop written out, a switch and a try", async () => {
    await same(`program(() => { let t = 0; for (const w of [1, 2, 3]) { if (w === 2) continue; t += w; if (w === 3) break; t += 10; } print(\`\${t}\`); });`);
    await same(`function g(n: number, k?: number) { switch (n) { case 1: if (k === undefined) break; return k * 2; default: return 5; } return 7; }
function h(n: number, k?: number) { try { if (k === undefined) return n; n = k + 1; } finally { n++; print(\`f\${n}\`); } return n; }
program(() => { let a = 1; a += 0; print(\`\${g(a)} \${g(a, 4)} \${g(a + 1)}\`); print(\`\${h(a)} \${h(a, 4)}\`); });`);
  });
  it("is reported at the line that is wrong, inside the function", () => {
    const said = refused(`function calc(n: number) {
  return Math.expm1(n) + 1; }
function twice(n: number) { return n * 2; }
program(() => {
  let k = 1; k++;
  print(\`\${twice(calc(k))}\`);
});`);
    expect(said.length).toBe(1);
    expect(said[0]).toMatch(/^2: /);
  });
});

describe("a list looked through for a value", () => {
  it("finds a number, a text or a true of the program's in a list the script has", async () => {
    await same(`const AT = [10, 20, 30, 20];
program(() => { let h = 30; h -= 10; if (AT.includes(h)) print("yes"); if (!AT.includes(h + 1)) print("no"); print(\`\${AT.indexOf(h)} \${AT.lastIndexOf(h)} \${AT.indexOf(h + 1)} \${AT.includes(h)}\`); if (AT.indexOf(h - 10)) print("bad"); });`);
    await same(`const N = ["red", "blue", "green"], F = [0.5, 1.5, 2], B = [true, true];
program(() => { let s = "bl"; s += "ue"; print(\`\${N.includes(s)} \${N.indexOf(s)} \${N.lastIndexOf(s + "x")}\`); let k = 1; k++; const x = k * 0.75; print(\`\${F.indexOf(x)} \${F.indexOf(k)} \${F.includes(k + 1)}\`); print(\`\${B.includes(k > 5)} \${B.lastIndexOf(k > 1)}\`); });`);
  });
  it("works out what it looks for once, and looks through a long list in a loop", async () => {
    await same(`const LONG = Array.from({ length: 40 }, (_, i) => i * 3);
program(() => { let n = 0; const next = () => { n++; return n; }; print(\`\${[2, 3].includes(next())} \${n} \${[2, 3].includes(next())} \${n} \${[9, 3, 3].lastIndexOf(next())} \${n}\`); print(\`\${LONG.includes(n)} \${LONG.includes(n + 1)} \${LONG.indexOf(n * 30)} \${LONG.lastIndexOf(n * 30)}\`); });`);
    await same(`function has(l: readonly number[], n: number) { return l.includes(n); }
const T = { a: [1, 2], b: [5, 6] };
program(() => { let k = 4; k++; print(\`\${has([1, 5], k)} \${has(T.a, k)} \${has(T.b, k)}\`); const l = [7, 8]; l.push(k); print(\`\${has(l, k)}\`); });`);
  });
  it("finds a player, a type and a unit", () => {
    built(`const BIG: UnitType[] = [units.TerranVulture, units.TerranMarine], TEAM: Player[] = [P2, CurrentPlayer];
program(() => { let t: UnitType = units.TerranMarine, p: Player = P1, k = 0; k++; if (k > 5) { t = units.TerranGhost; p = P3; } print(\`\${BIG.includes(t)} \${BIG.indexOf(t)} \${TEAM.includes(p)} \${TEAM.indexOf(p)}\`); p = P4; print(\`\${TEAM.includes(p)}\`); }, { owner: P1 });`, ["true 1 true 1", "false"]);
    expect(simulated(`program(() => {
  const squad: Unit[] = [], u = createUnit(P1, units.TerranMarine, 1, locations.Anywhere), v = createUnit(P1, units.TerranMarine, 1, locations.Anywhere);
  if (!u || !v) return;
  squad.push(u);
  print(\`\${squad.includes(u)} \${squad.includes(v)} \${squad.indexOf(v)}\`);
  squad.push(v); squad.push(u);
  print(\`\${squad.indexOf(v)} \${squad.indexOf(u)} \${squad.lastIndexOf(u)}\`);
}, { owner: P1 });`)).toEqual(["true false -1", "1 0 2"]);
  });
  it("takes one value", () => {
    expect(refused(`program(() => { let k = 1; k++; const at = [1, 2, 3]; print(\`\${at.includes(k, 2)}\`); });`)).toEqual(["1: includes() takes the value to look for."]);
  });
});

describe("a value that may be missing", () => {
  it("leaves the default where a pattern takes it out of a list written there", async () => {
    await same(`program(() => { let u: number | undefined = undefined; const [c = 4] = [u]; print(\`\${c}\`); u = 3; });`);
    await same(`program(() => { let u: number | undefined = undefined, k = 1; k++; const set = () => { u = 9; }; if (k > 1) set(); const [a = 1, b = 2] = [k, u]; print(\`\${a} \${b}\`); });`);
  });
  it("says to name what find() found before it is read", async () => {
    const T = `const T = [{ id: 1, xp: 5 }, { id: 2, xp: 9 }];\n`;
    expect(refused(`${T}program(() => { let k = 1; k++; print(\`\${T.find((t) => t.id === k)?.xp ?? 1}\`); });`)).toEqual(["2: Give what find(…) finds a name first, and read it from there: const found = T.find(…); then found?.xp ?? 0 where it is used."]);
    await same(`${T}program(() => { let k = 1; for (let i = 0; i < 3; i++) { const found = T.find((t) => t.id === k); print(\`\${found?.xp ?? 1}\`); k++; } });`);
  });
});
