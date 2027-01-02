/**
 * Tables the script has, looked up by a value of the program (step 1, part 3): every case is run as JavaScript, in the
 * simulator, and on a map of our own, and all three print the same. The lifted game's side is `probes/game-tables.ts`.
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

const LIB = defaultLib(), NAMES = defaultScriptNames(), FRAMES = 24;
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);

/** What a script prints as JavaScript, but an empty text, for which the game shows no line. */
async function asJavaScript(source: string): Promise<string[]> {
  const out: string[] = [], nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  let done: unknown;
  new Function("print", "program", "nextFrame", "start", js)((s: string) => { if (s) out.push(String(s)); }, (p: () => unknown) => { done = p(); }, nextFrame, (p: () => unknown) => p());
  await done;
  for (let i = 0; i < 12; i++) await nextFrame();
  return out;
}

async function same(source: string) {
  const wanted = await asJavaScript(source), r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings });
  expect(sim.faults).toEqual([]);
  expect(sim.events.filter((e) => e.text !== undefined).map((e) => e.text)).toEqual(wanted);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text)).toEqual(wanted);
  expect(wanted.length).toBeGreaterThan(0);
}

const THREE = `type Item = { name: string; cost: number; kind: "weapon" | "armor" | "potion"; bonus?: number; note?: string; spots: number[]; fast: boolean; step: number; pos: { x: number; tag: string } };
const ITEMS: Item[] = [
  { name: "Sword", cost: 5, kind: "weapon", bonus: 3, spots: [1, 2, 3], fast: true, step: 0.5, pos: { x: 1, tag: "a" } },
  { name: "Shield", cost: 7, kind: "armor", note: "heavy", spots: [4], fast: false, step: 1.25, pos: { x: 2, tag: "b" } },
  { name: "Potion", cost: -2, kind: "potion", bonus: 0, note: "", spots: [], fast: true, step: 2, pos: { x: 3, tag: "c" } },
];
const J = [[1, 2, 3], [4], []]; const G = [[1, 2], [3, 4], [5, 6]]; const F = [[0.5, 1.5], [2.5], []]; const N: (number | undefined)[] = [1, undefined, 0]; const S: (string | null)[] = ["a", null, ""]; const B = [[true, false], [false], []];`;
const TWO = `type Item = { name: string; cost: number; kind: "weapon" | "armor"; bonus?: number; note?: string; spots: number[]; fast: boolean; pos: { x: number; tag: string } };
const ITEMS: Item[] = [
  { name: "Sword", cost: 5, kind: "weapon", bonus: 3, spots: [1, 2, 3], fast: true, pos: { x: 1, tag: "a" } },
  { name: "Shield", cost: 7, kind: "armor", note: "heavy", spots: [4], fast: false, pos: { x: 2, tag: "b" } },
];`;
const ROWS = `type R = { n: string; hp: number; o?: number; pos: { x: number } };`, OWN_ROWS = `let T: R[] = [{ n: "a", hp: 5, pos: { x: 1 } }, { n: "b", hp: 0, o: 3, pos: { x: 2 } }];`;

describe("a table of the script, a row at each place", () => {
  it("texts, booleans and records inside a row", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    const it = ITEMS[i]; print(\`\${it.name} \${it.cost} \${it.kind} \${it.fast} \${it.pos.x}\${it.pos.tag}\`); print(it.name + "!"); let s = it.name; s += "?"; print(s); print(\`\${it.name.length}\`); if (it.name.startsWith("S")) print("S.."); print(it.name.toUpperCase());
  } });`));
  it("fields some rows have not", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    const it = ITEMS[i]; print(\`\${it.bonus ?? 9} \${it.note ?? "none"} \${it.note || "empty"}\`); if (it.bonus) print("bonus"); if (it.bonus !== undefined) print(\`has \${it.bonus}\`); if (it.note) print(it.note); if (!it.note) print("no note"); if (it.note === undefined) print("undef"); if (it.note === "heavy") print("H"); if (it.note !== "heavy") print("not H"); if (it.bonus === 3) print("three"); if (it.note === "") print("blank");
  } });`));
  it("lists inside a row, each as long as it is", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    const it = ITEMS[i]; print(\`\${it.spots.length}\`); for (const x of it.spots) print(\`o\${x}\`); for (let k = 0; k < it.spots.length; k++) print(\`k\${it.spots[k]}\`); let t = 0; it.spots.forEach((x, n) => { t += x * n; }); print(\`\${t} \${it.spots.includes(2)} \${it.spots.indexOf(3)} \${it.spots.reduce((a, b) => a + b, 10)}\`); const c = [...it.spots]; c.push(7); print(\`\${c.length} \${c[c.length - 1]}\`); print(\`\${it.spots.map((x) => x * 2).length}\`); print(\`\${it.spots.filter((x) => x > 1).length}\`); if (it.spots.some((x) => x > 3)) print("big"); if (it.spots.every((x) => x > 0)) print("pos");
  } });`));
  it("a row given to a variable, and handed to a function", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    let cur = ITEMS[i]; print(cur.name); cur = ITEMS[0]; print(cur.name); cur = ITEMS[2 - i]; print(\`\${cur.name} \${cur.cost} \${cur.spots.length}\`); if (cur.name === "Sword") print("yes"); const f = (it: Item, n: number) => { print(\`\${it.name} \${it.cost * n} \${it.note ?? "-"} \${it.spots.length}\`); }; f(ITEMS[i], 2); f(cur, 3); f(ITEMS[1], 4);
  } });`));
  it("the row find() gives", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    const it = ITEMS.find((x) => x.cost === 5 + i * 2); if (it) print(it.name); print(it?.name ?? "nobody"); print(\`\${it?.cost ?? 0}\`); const k = ITEMS.findIndex((x) => x.name === ITEMS[i].name); print(\`\${k}\`);
  } });`));
  it("a switch on a union, a row taken apart and spread", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    switch (ITEMS[i].kind) { case "weapon": print("W"); break; case "armor": print("A"); break; default: print("?"); } if (ITEMS[i].kind === "armor") print("arm"); const { name, cost, pos: { tag }, spots, note = "dflt", bonus = 4 } = ITEMS[i]; print(\`\${name} \${cost} \${tag} \${spots.length} \${note} \${bonus}\`); const mine = { ...ITEMS[i] , cost: 1 }; print(\`\${mine.name} \${mine.cost}\`); mine.cost += 2; print(\`\${mine.cost}\`);
  } });`));
  it("a place that does something, once", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    let k = i; const it = ITEMS[k]; const sp = it.spots; k = 0; print(\`\${it.name} \${sp.length} \${it.spots.length}\`); let j = 0; print(\`\${ITEMS[j++].name} \${j}\`); print(\`\${ITEMS[(j++) % 3].note ?? "x"} \${j}\`); print(\`\${ITEMS[(j++) % 3].spots.length} \${j}\`); if (ITEMS[(j++) % 3].note) print("nn"); print(\`\${j}\`); if (ITEMS[(j++) % 3].note === "heavy") print("hh"); print(\`\${j}\`);
  } });`));
  it("lists of lists", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    const r = J[i]; print(\`\${r.length} \${J[i].length}\`); for (const x of J[i]) print(\`\${x}\`); for (let k = 0; k < G[i].length; k++) print(\`g\${G[i][k]}\`); print(\`\${r.at(-1) ?? -9}\`); print(\`\${r.join("-")}\`); if (r.length > 0) print(\`\${Math.max(r[0], 2)}\`); const fl = B[i]; print(\`\${fl.length}\`); if (fl.includes(true)) print("t"); print(\`\${r.slice(1).length} \${r.lastIndexOf(4)} \${r.find((x) => x > 1) ?? 0} \${r.findIndex((x) => x > 1)}\`);
  } });`));
  it("fractions", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    print(\`\${ITEMS[i].step * 2}\`); for (const x of F[i]) print(\`\${x}\`); print(\`\${F[i].length}\`); if (ITEMS[i].step > 1) print("big"); const f = F[i]; let sum = 0.5; for (let k = 0; k < f.length; k++) sum += f[k]; print(\`\${sum}\`);
  } });`));
  it("lists with nothing in some places", () => same(`${THREE}
program(() => { let zero = 0; for (let i = zero; i < 3; i++) {
    print(\`\${N[i] ?? 5} \${S[i] ?? "z"} \${S[i] || "e"}\`); if (N[i]) print("n"); if (N[i] === undefined) print("u"); if (S[i] === null) print("null"); if (S[i]) print("s"); const v = N[i]; print(\`\${v ?? 6}\`); if (S[i] !== null) print("there");
  } });`));
});

describe("a table of the script, a row given on", () => {
  it("a function called with one row and another", () => same(`${TWO}
program(async () => { let z = 0;
    const say = (it: Item) => { print(\`\${it.name} \${it.cost} \${it.pos.tag} \${it.spots.length} \${it.note ?? "-"} \${it.bonus ?? 0}\`); for (const s of it.spots) print(\`\${s}\`); }; for (let i = z; i < 2; i++) { say(ITEMS[i]); say(ITEMS[1 - i]); }
  });`));
  it("a function given a row's list", () => same(`${TWO}
program(async () => { let z = 0;
    function total(xs: number[]) { let t = 0; for (const x of xs) t += x; return t; } for (let i = z; i < 2; i++) { print(\`\${total(ITEMS[i].spots)}\`); print(\`\${total(ITEMS[1 - i].spots)}\`); }
  });`));
  it("what is taken from a row stays that row's", () => same(`${TWO}
program(async () => { let z = 0;
    let i = z + 1; const p = ITEMS[i].pos; const nm = ITEMS[i].name; const b = ITEMS[i].bonus; const nt = ITEMS[i].note; i = 0; print(\`\${p.x} \${p.tag} \${nm} \${b ?? 9} \${nt ?? "q"}\`);
  });`));
  it("a function that gives a row", () => same(`${TWO}
program(async () => { let z = 0;
    const pick = (n: number) => ITEMS[n]; let i = z + 1; const it = pick(i); i = 0; print(it.name); print(pick(i).name); print(\`\${pick(1 - i).cost}\`);
  });`));
  it("tasks", () => same(`${TWO}
program(async () => { let z = 0;
    start(async () => { for (let i = z; i < 2; i++) { const it = ITEMS[i]; await nextFrame(); print(\`\${it.name} \${it.spots.length} \${it.note ?? "-"}\`); } }); let j = z + 1; const k = ITEMS[j]; start(async () => { await nextFrame(); await nextFrame(); await nextFrame(); print(\`\${k.name}\`); }); j = 0;
  });`));
  it("a variable that starts at a known row", () => same(`${TWO}
program(async () => { let z = 0;
    let cur = ITEMS[0]; print(cur.name); let i = z + 1; cur = ITEMS[i]; print(cur.name); print(\`\${cur.cost}\`);
  });`));
  it("a variable given rows of a walk", () => same(`${TWO}
program(async () => { let z = 0;
    let cur = ITEMS[0]; for (const it of ITEMS) if (it.cost > cur.cost) cur = it; print(cur.name);
  });`));
  it("a variable given the best row", () => same(`${TWO}
program(async () => { let z = 0;
    let best = ITEMS[0]; for (let i = z; i < ITEMS.length; i++) { const it = ITEMS[i]; if (it.cost > best.cost) best = it; } print(\`\${best.name} \${best.spots.length} \${best.note ?? "-"}\`); best = ITEMS.find((x) => x.name === "Sword")!; print(best.name);
  });`));
  it("a copy of a row in a list", () => same(`${TWO}
program(async () => { let z = 0;
    let bag: { name: string; cost: number }[] = []; let i = z + 1; bag.push({ ...ITEMS[i] }); bag.push({ name: ITEMS[i - 1].name, cost: 4 }); print(\`\${bag[0].name} \${bag[1].cost} \${bag[1].name}\`);
  });`));
  it("places kept in a list", () => same(`${TWO}
program(async () => { let z = 0;
    let own: { item: number; n: number }[] = [{ item: 1, n: 2 }, { item: 0, n: 5 }]; for (const o of own) print(\`\${ITEMS[o.item].name} x\${o.n}\`); own.sort((a, b) => ITEMS[a.item].cost - ITEMS[b.item].cost); print(ITEMS[own[0].item].name);
  });`));
  it("the end of the table", () => same(`${TWO}
program(async () => { let z = 0;
    let i = z; while (i < ITEMS.length && ITEMS[i].kind !== "armor") i++; print(\`\${i}\`); do { print(ITEMS[i].name); i--; } while (i >= 0 && ITEMS[i].bonus !== undefined);
  });`));
  it("?? of one field and another", () => same(`${TWO}
program(async () => { let z = 0;
    let i = z + 1; const n: string = ITEMS[i].note ?? ITEMS[i].name; print(n); const m = (ITEMS[0].note ?? ITEMS[i].note) ?? "z"; print(m); const q = ITEMS[i].fast ? "f" : ITEMS[i].name; print(q); print(\`\${ITEMS[i].cost > 5 ? ITEMS[i].bonus ?? 1 : 2}\`);
  });`));
  it("a row handed to a function that moves the place", () => same(`${TWO}
program(async () => { let z = 0;
    let i = z + 1; const f = (it: Item) => { i = 0; print(it.name); }; f(ITEMS[i]); i = 1; const g = (it: Item, s: number[]) => { i = 0; print(\`\${it.pos.tag} \${s.length} \${it.note ?? "-"}\`); }; g(ITEMS[i], ITEMS[i].spots);
  });`));
  it("a field of a row that was not found", () => same(`${TWO}
program(async () => { let z = 0;
    const t = ITEMS.find((r) => r.cost === 99 + z); const nt = t?.note; print(nt ?? "none"); const c = t?.cost; print(\`\${c ?? 4}\`); const u = ITEMS.find((r) => r.cost === 7 + z); const un = u?.note; print(un ?? "none"); if (un) print(un);
  });`));
  it("fields handed over one by one", () => same(`${TWO}
program(async () => { let z = 0;
    let i = z + 1; const f = (n: string, c: number, b?: number, t?: string) => { i = 0; print(\`\${n} \${c} \${b ?? 9} \${t ?? "-"}\`); }; f(ITEMS[i].name, ITEMS[i].cost, ITEMS[i].bonus, ITEMS[i].note); f(ITEMS[i].name, ITEMS[i].cost, ITEMS[i].bonus, ITEMS[i].note);
  });`));
});

describe("the program's own records, read the same way", () => {
  it("?? of a row not found", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    const t = T.find((r) => r.hp === 99 + z); print(t?.n ?? "nobody"); print(\`\${t?.hp ?? 7}\`); print(\`\${t?.o ?? 8}\`);
  });`));
  it("tests of a row not found", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    const t = T.find((r) => r.hp === 99 + z); if (t?.hp === 5) print("wrong 1"); if (t?.hp) print("wrong 2"); if (t?.n === "a") print("wrong 3"); if (t?.hp !== 5) print("right"); if (t?.n !== "a") print("right 2");
  });`));
  it("undefined of a row not found", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    const t = T.find((r) => r.hp === 99 + z); if (t?.o === undefined) print("undef"); if (t?.hp === undefined) print("undef 2"); if (t?.n === undefined) print("undef 3");
  });`));
  it("a row found", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    const t = T.find((r) => r.hp === z)!; print(t.n); print(\`\${t.o ?? 9}\`); const u = T.find((r) => r.hp === 5 + z); print(\`\${u?.o ?? 9}\`);
  });`));
  it("a record in a row, and a default", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    let i = z + 1; const { pos, o = 4, n } = T[i]; i = 0; print(\`\${pos.x} \${o} \${n}\`);
  });`));
  it("defaults of two rows", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    let i = z; const { pos, o = 4 } = T[i]; const { o: q } = T[i + 1]; i = 1; print(\`\${pos.x} \${o} \${q ?? 6}\`);
  });`));
  it("a field that may be missing", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    let i = z + 1; const { o } = T[i]; i = 0; print(\`\${o ?? 6}\`);
  });`));
  it("a function that gives a row", () => same(`${ROWS}
program(() => { let z = 0; ${OWN_ROWS}
    const pick = (n: number) => T[n]; let i = z + 1; const it = pick(i); i = 0; print(it.n);
  });`));
});

describe("a row, once whatever its place does", () => {
  const T = `const T: { cost: number; tax: number; tag?: string; sale?: boolean; spots: number[] }[] = [{ cost: 5, tax: 50, sale: true, spots: [1, 2, 3] }, { cost: 7, tax: 70, spots: [4] }, { cost: 9, tax: 90, sale: false, spots: [5, 6] }];
const J = [[1, 2, 3], [4], [5, 6]]; const E = [[1, 2], [3, 4]];`;
  it("handed over, spread, taken apart and walked", () => same(`${T}
const bill = (it: { cost: number; tax: number }) => it.cost + it.tax; class Hero { constructor(public it: { cost: number }) {} }
program(() => { let j = 0, a = 0, b = 0;
  print(\`\${bill(T[j++])} \${j}\`); const copy = { ...T[j++] }; print(\`\${copy.cost + copy.tax} \${j}\`); j = 0; ({ cost: a, tax: b } = T[j++]); print(\`\${a + b} \${j}\`);
  j = 0; for (const s of J[j++]) print(\`s\${s}\`); const row = J[j++]; print(\`\${row.length} \${j}\`); j = 0; print(\`\${E[j++].length} \${j}\`); print(\`\${T[j++].spots.length} \${j}\`);
  j = 0; const h = new Hero(T[j]); j = 1; print(\`\${h.it.cost}\`); });`));
  it("found, where its first field is a list", () => same(`const W = [{ beats: [1, 2, 3], hp: 10 }, { beats: [4], hp: 20 }];
program(() => { let low = 5; const a = W.find((x) => x.hp < low); if (a) print("found"); else print("none"); low = 15; const b = W.findLast((x) => x.hp > low); if (b) print(\`\${b.beats[0]} \${W.length}\`); });`));
  it("a field no row has, and one that is false where another has none", () => same(`${T}
program(() => { let z = 0; for (let i = z; i < 3; i++) { print(\`\${T[i].tag ?? "plain"}\`); if (T[i].tag) print("tag"); if (T[i].sale ?? true) print("sale"); const sale = T[i].sale; if (sale === undefined) print("unset"); if (sale === false) print("off"); } });`));
  it("of a function that gives it, and of a row that has no text", () => same(`const Q = [{ c: 1, d: "x" }, { c: 3, d: "y" }]; const N: { note?: string }[] = [{ note: "a" }, {}];
program(() => { let z = 0; const pick = (n: number) => Q[n]; print(\`\${pick(1).c + z}\${pick(z).d}\`); for (const w of N) { const s = w.note; if (s) print(\`\${s}\${z}\`); else print("-"); } });`));
  it("given to a task started in a loop", () => same(`${T}
program(async () => { let z = 0; for (let i = z; i < 3; i++) { const it = T[i]; start(async () => { for (let k = 0; k <= i; k++) await nextFrame(); for (const s of it.spots) print(\`t\${s}\`); }); } await nextFrame(); });`));
  it("asked again every turn of a loop, what only the game changes", () => {
    const r = compile(`program(() => { let t = 0; setDeaths(P2, units.TerranGhost, "set", 5); while (deaths(P2, units.TerranGhost) > 0 && t < 50) { setDeaths(P2, units.TerranGhost, "subtract", 1); t++; } print(\`\${t}\`); });`);
    expect(r.diagnostics).toEqual([]);
    const built = buildOwnMap({ chk: scenario(), compiled: r });
    if (isRefused(built)) throw new Error(built.refused);
    expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text)).toEqual(["5"]);
  });
  it("is Local where its place is, kept in a const too", () => {
    for (const row of ["const r = P[l]; const v = r[1];", "const r = S[l]; const v = r.p[0];", "const { p } = S[l]; const v = p[1];"])
      expect(errors(`const P = [[1, 2], [3, 4]], S = [{ p: [1, 2] }, { p: [3, 4] }];\nprogram(() => { const l = local.camera.x > 1000 ? 1 : 0; ${row} setResources(P1, "set", v, "ore"); });`)[0]).toContain("local.camera.x");
  });
});

describe("what a program cannot look up", () => {
  const say = (table: string, use: string) => errors(`const T = ${table};\nprogram(() => { let i = random(2);\n${use}\n});`);
  it("is said, field by field", () => {
    expect(say("[{ n: 1, f: () => 1 }, { n: 2, f: () => 2 }]", "print(`${T[i].f()}`);")[0]).toContain("T.f is a function, and which one a call runs is settled when the script is built");
    expect(say("[{ n: 1, f: () => 1 }, { n: 2, f: () => 2 }]", "print(`${T[i].n}`);")).toEqual([]);
    expect(say('[{ v: 1 }, { v: "a" }]', "print(`${T[i].v}`);")[0]).toContain("T.v is not the same kind of thing in every record");
    expect(say('[{ v: ["a"] }, { v: ["b"] }]', "print(`${T[i].v.length}`);")[0]).toContain("T.v is a list of something other than numbers or booleans");
    expect(say("[{ v: 0.5 }, { v: 40000 }]", "print(`${T[i].v}`);")[0]).toContain("40000 is past what one of those holds");
  });
  it("cannot be written", () => {
    expect(say('[{ n: 1, t: "a" }, { n: 2, t: "b" }]', "T[i].n = 4;")[0]).toContain("only read in a program");
    expect(say('[{ n: 1, t: "a" }, { n: 2, t: "b" }]', 'T[i].t = "c";')[0]).toContain("only read in a program");
    expect(say("[{ l: [1, 2] }, { l: [3] }]", "T[i].l.push(4);").length).toBeGreaterThan(0);
    for (const way of ["r[0] = 9", "r[0]++", "r.sort((a, b) => a - b)", "r.reverse()", "r.fill(0)", "r.push(1)", "f(r)"])
      expect(say("[[1, 2, 3], [4], [5]]", `const f = (xs: number[]) => { xs[0] = 3; }; const r = T[i]; ${way};`)[0], way).toContain("only read in a program");
  });
  it("is asked about where it may be missing", () => {
    expect(say('[{ n: 1, t: "a" }, { n: 2 }] as { n: number; t?: string }[]', "print(T[i].t!);")).toEqual([]);
    expect(say('[{ n: 1, t: "a" }, { n: 2 }] as { n: number; t?: string }[]', "print(`${T[i].t}`);")[0]).toContain("may be undefined here");
  });
  it("reads nothing past the end, and says so", () => {
    const r = compile('const T = [{ n: 1, t: "a", l: [1, 2] }, { n: 2, t: "b", l: [3] }];\nprogram(() => { let i = 9; const it = T[i]; print(`${it.n}|${it.t}|${it.l.length}|${it.l[0]}`); });');
    const sim = simulatePrograms(r.ir, 2, { strings: r.strings });
    expect(sim.events.flatMap((e) => e.text ?? [])).toEqual(["0||0|0"]);
    expect(sim.faults[0].message).toContain("past the end");
  });
});
