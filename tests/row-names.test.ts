/**
 * A list or a pair under a second name: in a list written out, out of filter(), in a pattern, handed to a call the compiler has no rule for, or changed as
 * the script is built. Refused at its line where the map would hold a copy, and right in all three where it is accepted.
 */
import { describe, expect, it } from "vitest";
import { messages, three } from "./allThree";

const TWICE = /is one list in both places in TypeScript|holds rows that are in two places in TypeScript|holds the rows of .+ themselves in TypeScript/, MOVED = /has another row in its place by now/;
const BUMP = "const bump = (r: number[]) => { r[0] += 5; };\nconst run = (r: number[], g: (r: number[]) => void) => { g(r); };\nconst twice = (r: number[]) => { bump(r); };\n";
async function prints(src: string, want: string[]): Promise<void> {
  expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });
}
const refused = (src: string, why: RegExp): void => expect(messages(src).some((m) => why.test(m)), messages(src).join("\n")).toBe(true);
type Bodies = readonly string[];
type Right = readonly (readonly [string, string])[];

describe.each([["lists", "number[]"], ["pairs", "[number, number]"]])("rows that are %s", (_, row) => {
  const of = (body: string, top = "", k = ""): string => `${BUMP.replaceAll("number[]", row)}${top.replaceAll("ROW", row)}\nprogram(() => { ${k}const P: ${row}[] = [[1, 2], [3, 4]]; ${body.replaceAll("ROW", row)} });`;

  it.each([
    "const a: ROW = [1, 2]; const o = { l: [a] }; o.l[0][0] += 5; print(`${a[0]}`);",
    "const o = { l: [P[0]] }; o.l[0][0] += 5; print(`${P[0][0]}`);",
    "const o = { l: [...P] }; o.l[0][0] += 5; print(`${P[0][0]}`);",
    "const o = { l: P.filter((r) => r[0] < 3) }; o.l[0][0] += 5; print(`${P[0][0]}`);",
    "const o = { l: P.slice() }; o.l[0][0] += 5; print(`${P[0][0]}`);",
    "const a: ROW = [1, 2]; const o = { l: [a, a] }; o.l[0][0] += 5; print(`${o.l[1][0]}`);",
  ] as Bodies)("in a list written out in a record, refused: %s", (body) => refused(of(body), TWICE));
  it.each([
    ["const o = { l: [[1, 2] as ROW] }; o.l[0][0] += 5; print(`${o.l[0][0]}`);", "6"],
    ["const o = { l: [[...P[0]] as ROW] }; o.l[0][0] += 5; print(`${P[0][0]} ${o.l[0][0]}`);", "1 6"],
  ] as Right)("in a list written out in a record, right: %s", (body, want) => prints(of(body), [want]));

  it.each([
    "const [a, b] = [P[0], P[1]]; P.reverse(); print(`${a[0]} ${b[0]}`);",
    "let [a, b] = [P[0], P[1]]; P.sort((x, y) => y[0] - x[0]); print(`${a[0]} ${b[0]}`);",
    "const [a, b] = [P[0], P[1]]; P[0] = [...b]; print(`${a[0]} ${b[0]}`);",
  ] as Bodies)("taken out of a list written out, refused: %s", (body) => refused(of(body), MOVED));

  it.each([
    "const x: { l: ROW[] } = { l: [] }, y: { l: ROW[] } = { l: [] }; const r: ROW = [1, 2]; x.l.push(r); y.l.push(r); x.l[0][0] += 5; print(`${y.l[0][0]}`);",
    "const x = { l: P }, y = { l: P }; x.l[0][0] += 5; print(`${y.l[0][0]}`);",
  ] as Bodies)("in the lists of two objects, refused: %s", (body) => refused(of(body), TWICE));

  it.each([
    "const q = Q[0]; q[0] += 5; print(`${Q[0][0]}`);",
    "let q = Q[0]; q[0] += 5; print(`${Q[0][0]}`);",
    "const q = st.at; q[0] += 5; print(`${st.at[0]}`);",
    "const q = Q[0]; bump(q); print(`${Q[0][0]}`);",
    "for (const r of Q) { const q = r; q[0] += 5; } print(`${Q[0][0]}`);",
    "const ys = SRC; ys[0] = 4; print(`${SRC[0]}`);",
  ] as Bodies)("of a list made outside, refused: %s", (body) => refused(of(body, "const Q: ROW[] = [[1, 2], [3, 4]]; const st = { at: [1, 2] as ROW }; const SRC = [1, 2, 3];"), /is one list in both places in TypeScript|^Q was made when the script was built, and a program cannot change its records/));

  it.each([
    "const c: ROW[] = []; c.push(Q[0]); bump(Q[0]); print(`${c[0][0]}`);",
    "let q = Q[0]; bump(Q[0]); print(`${q[0]} ${Q[0][0]}`);",
    "const c: { q: ROW }[] = []; c.push({ q: Q[0] }); bump(Q[0]); print(`${c[0].q[0]}`);",
    "const c: ROW[] = []; c.push(Q[0]); twice(Q[0]); print(`${c[0][0]}`);",
    "const c = new Bag(); c.add(Q[0]); bump(Q[0]); print(`${c.rows[0][0]}`);",
  ] as Bodies)("changed as the script is built and held by the program, refused: %s", (body) => refused(of(body, "const Q: ROW[] = [[1, 2], [3, 4]]; class Bag { rows: ROW[] = []; add(r: ROW) { this.rows.push(r); } }"), TWICE));
  it("changed as the script is built, and put as it is built too, right", () => prints(of("const c = [Q[0]]; bump(Q[0]); print(`${c[0][0]}`);", "const Q: ROW[] = [[1, 2], [3, 4]];"), ["6"]));

  it.each([
    "const st = { hp: 3, at: [1, 2] as ROW }; const { at } = st; const q = at; q[0] += 5; print(`${st.at[0]}`);",
    "const [a, b] = P; const q = a; q[0] += 5; print(`${P[0][0]} ${b[0]}`);",
  ] as Bodies)("a name of a name out of a pattern, refused: %s", (body) => refused(of(body), TWICE));

  it.each([
    "const c = [...new Set(P)]; c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = [P, [[5, 6] as ROW]].flat(); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = rowsOf(P)(); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = Object.values(P); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = Object.entries(P).map((e) => e[1]); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = Array.from(P.entries(), (e) => e[1]); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = Object.assign([] as ROW[], P); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = [...P].splice(0, 2); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = [...P].copyWithin(0, 1, 2); c[0][0] += 5; print(`${P[1][0]}`);",
    "const c = given.call(null, P); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = P.map((...a) => a[0]); c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = [...new Map([[1, P[0]], [2, P[1]]] as [number, ROW][]).values()]; c[0][0] += 5; print(`${P[0][0]}`);",
    "const c = Object.values(Object.fromEntries([[\"a\", P[0]], [\"b\", P[1]]])); c[0][0] += 5; print(`${P[0][0]}`);",
  ] as Bodies)("through a call there is no rule for, refused: %s", (body) => refused(of(body, "const rowsOf = (l: ROW[]) => () => l; const given = (l: ROW[]) => l;"), TWICE));
  it("counted in a list made by such a call, right", () => prints(of("const count = new Array(6).fill(0); for (const [, n] of P) count[n]++; print(`${count[2]} ${count[4]} ${count[5]}`);"), ["1 1 0"]));

  describe("in the records filter(), slice() and [...] give, changed under a test of the game:", () => {
    const us = "const us: { n: number; at: ROW }[] = [{ n: 1, at: [1, 2] }, { n: 9, at: [3, 4] }]; ";
    it.each([
      ["const near = us.filter((u) => u.n < 5); if (k < 1) bump(us[0].at); print(`${near[0].at[0]}`);", "6"],
      ["const near = us.filter((u) => u.n < 5); if (k < 1) run(us[0].at, (r) => { r[0] += 5; }); print(`${near[0].at[0]}`);", "6"],
      ["const near = us.filter((u) => u.n < 5); if (k < 1) twice(near[0].at); print(`${us[0].at[0]}`);", "6"],
      ["const near = [...us]; if (k < 1) bump(us[0].at); print(`${near[0].at[0]}`);", "6"],
      ["const near = us.slice(); if (k < 1) bump(us[0].at); print(`${near[0].at[0]}`);", "6"],
      ["const near = us.filter((u) => u.n < 5); const at = near[0].at; at[0] += 5; print(`${us[0].at[0]}`);", "6"],
      ["for (const u of us.filter((u) => u.n < 5)) { const at = u.at; at[0] += 5; } print(`${us[0].at[0]} ${us[1].at[0]}`);", "6 3"],
      ["const near = us.filter((u) => u.n < 5); if (k < 1) near[0].at[0] += 5; print(`${us[0].at[0]}`);", "6"],
    ] as Right)("%s", (body, want) => prints(of(us + body, "", "let k = 0; "), [want]));
  });

  describe("in a record under another name,", () => {
    const s = "const s = { at: [1, 2] as ROW }; const o = { who: s }; ";
    it.each([
      "if (k > 0) bump(o.who.at);", "k > 0 && bump(o.who.at);", "while (k < 2) { bump(o.who.at); k++; }", "const f = () => { bump(o.who.at); }; if (k > 0) f();", "const f = () => { if (k < 1) return; bump(o.who.at); }; f();",
    ])("refused under a test of the game: %s", (body) => refused(of(`${s}${body} print(\`\${s.at[0]}\`);`, "", "let k = 0; "), /^o\.who\.at is of s, which was made when the script was built: what bump\(\) does to it is done once, then, and not in the game\./));
    it.each([
      ["bump(o.who.at); print(`${s.at[0]}`);", "6"],
      ["for (let i = 0; i < 3; i++) bump(o.who.at); print(`${s.at[0]}`);", "16"],
      ["const f = () => { k++; bump(o.who.at); }; f(); f(); print(`${s.at[0]} ${k}`);", "11 2"],
      ["if (k > 0) bump(s.at); print(`${s.at[0]} ${o.who.at[1]}`);", "1 2"],
    ] as Right)("right: %s", (body, want) => prints(of(s + body, "", "let k = 0; "), [want]));
  });
});

describe("records taken out of a list written out, when their list changes", () => {
  it.each([
    "program(() => { const fs = [{ hp: 1 }, { hp: 2 }]; const [a, b] = [fs[0], fs[1]]; fs.shift(); print(`${a.hp} ${b.hp}`); });",
    "program(() => { const fs = [{ hp: 1 }, { hp: 2 }]; let [a, b] = [fs[0], fs[1]]; fs.reverse(); print(`${a.hp} ${b.hp}`); });",
    "const f = ([a, b]: { hp: number }[], fs: { hp: number }[]) => { fs.reverse(); print(`${a.hp} ${b.hp}`); };\nprogram(() => { const fs = [{ hp: 1 }, { hp: 2 }]; f([fs[0], fs[1]], fs); });",
  ])("refused: %s", (src) => refused(src, /^a is taken out of a list here, and the list its record is in has others in its places later: a would be one of those\. Give it a (declaration of its own: const a = fs\[0\];|parameter of its own\.)$/));
  it("right with a declaration of their own", () => prints("program(() => { const fs = [{ hp: 1 }, { hp: 2 }]; const a = fs[0]; const b = fs[1]; fs.reverse(); print(`${a.hp} ${b.hp}`); });", ["1 2"]));
});

describe("what a function does to an object made outside, on one side of && or ||", () => {
  const top = "class Hut { hp = 3; }\nconst heal = (h: { hp: number }, n: number) => { h.hp += n; };\nconst hut = new Hut(), V = [new Hut()], EASY = true, LEVEL: number = 2;\n";
  it.each(["k > 0 && heal(hut, 1);", "k < 1 || heal(hut, 1);", "k > 0 && heal(V[0], 1);", "(k > 0 && k < 5) && heal(hut, 1);"])("is refused: %s", (line) => refused(`${top}program(() => { let k = 0; ${line} print(\`\${hut.hp} \${V[0].hp}\`); });`, /was made when the script was built, and a program cannot change it while the map is played: what heal\(\) does to it is done once/));
  it.each([["EASY && heal(hut, 1);", "4 3"], ["EASY && LEVEL === 2 && heal(hut, 1);", "4 3"], ["EASY ? heal(hut, 1) : heal(V[0], 1);", "4 3"], ["const mine = new Hut(); k > 0 && heal(mine, 1); print(`${mine.hp}`);", "3 3", "3"]])("is right where the script knows the other side, or the object is the program's: %s", (line, want, ...first) => prints(`${top}program(() => { let k = 0; ${line} print(\`\${hut.hp} \${V[0].hp}\`); });`, [...first, want]));
  it("a list's own change where the script knows the other side is right", () => prints("const xs: number[] = [1, 2, 3];\nprogram(() => { xs.length > 2 && xs.push(4); print(`${xs.length}`); });", ["4"]));
});

describe("a field with another name, or of another record, is another list", () => {
  it.each([
    ["const UNITS = [{ cost: [50, 0], hp: 40 }, { cost: [50, 25], hp: 60 }];\nprogram(() => { const shop = UNITS.map((u) => ({ cost: u.cost, sold: 0 })); const me = { bank: [200, 100] }; const buy = (k: number) => { const s = shop[k]; me.bank[0] -= s.cost[0]; me.bank[1] -= s.cost[1]; s.sold++; }; buy(0); buy(1); print(`${shop[1].sold} ${me.bank[0]} ${me.bank[1]}`); });", "1 100 75"],
    ["program(() => { const hero = { hp: 30, pos: [1, 1] }, creep = { hp: 4, at: [9, 9] }; const before = { ...hero }; creep.at[0]--; hero.hp -= 4; print(`${before.hp - hero.hp} ${creep.at[0]} ${before.pos[0]}`); });", "4 8 1"],
    ["const SHOP = [{ stats: [5, 0] }, { stats: [0, 6] }];\nprogram(() => { const me = { stats: [1, 1], weapon: SHOP[0].stats }; me.stats[0] += me.weapon[0]; print(`${me.stats[0]} ${me.weapon[1]}`); });", "6 0"],
    ["const CLASSES = { mage: { hp: 60, stats: [2, 12] } };\nprogram(() => { const me = { hp: CLASSES.mage.hp, stats: CLASSES.mage.stats }; me.stats[1] += 3; print(`${me.stats[1]}`); });", "15"],
    ["program(() => { const h = { hp: 5, at: [1, 2] }; const before = { ...h }; h.at[0] += 5; h.hp--; print(`${before.hp - h.hp} ${h.at[0]}`); });", "1 6"],
  ] as Right)("right: %s", (src, want) => prints(src, [want]));
  it.each([
    "program(() => { const me = { stats: [1, 2] }; const b = [me.stats]; me.stats[0] += 5; print(`${b[0][0]}`); });",
    "program(() => { const me = { inner: { at: [1, 2] } }; const o = { at: me.inner.at }; o.at[0] += 5; print(`${me.inner.at[0]}`); });",
    "program(() => { const P: number[][] = []; for (let i = 0; i < 2; i++) { const me = { stats: [i, 2] }; P.push(me.stats); me.stats[1]++; } print(`${P[0][1]}`); });",
  ])("refused where it is the same one: %s", (src) => refused(src, TWICE));
  it.each(["const { at } = before; print(`${at[0]}`);", "const all = [before]; print(`${all[0].at[0]}`);", "print(`${before.at[0]}`);"])("refused where the snapshot's list is asked for: %s", (line) => refused(`program(() => { const h = { hp: 5, at: [1, 2] }; const before = { ...h }; h.at[0] += 5; ${line} });`, /^at is the same one in both records in TypeScript/));
});

describe("a name whose row may have left its place", () => {
  const of = (line: string): string => `program(() => { const rows = [[3, 1], [1, 5]]; const mine = rows[0]; rows.push([9, 9]); rows.pop(); ${line} print(\`\${rows[0][1]}\`); });`;
  it.each([["mine[1] += 4;", "rows[0][1]"], ["mine[0]--;", "rows[0][0]"]])("is told by its place where it is changed: %s", (line, place) => expect(messages(of(line))).toEqual([expect.stringMatching(new RegExp(`^mine is a row of rows, .+ mine would change that one\\. To change the row, name the place it is in by then: ${place.replace(/[[\]]/g, "\\$&")}\\.$`))]));
  it("is told by its place where it came out of a list written out", () => expect(messages("program(() => { const P = [[1, 2], [3, 4]]; const [, b] = [P[0], P[1]]; P.reverse(); b[0]++; print(`${P[0][0]}`); });")[0]).toMatch(/^b is a row of P, .+ name the place it is in by then: P\[1\]\[0\]\.$/));
  it("and that is right", () => prints(of("rows[0][1] += 4;"), ["5"]));
  it("told to take a copy where it is read", () => expect(messages(of("print(`${mine[1]}`);"))[0]).toMatch(/mine would read that one\. Take a copy of the row first: const mine = \[\.\.\.rows\[0\]\]\.$/));
});
