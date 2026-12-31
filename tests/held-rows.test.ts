/**
 * A row that is a list or a pair, held in two places: the same one in TypeScript, and in the map a copy in each. A change made through one of them that
 * the other is asked for after is refused, whichever way the row got there; what is right, or is a copy on purpose, is accepted and right in all three.
 */
import { describe, expect, it } from "vitest";
import { compiled, messages, three } from "./allThree";

async function prints(src: string, want: string[]): Promise<void> {
  expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });
}
/** A program with a list `P` of rows, lists of numbers or pairs, that is the program's own. */
const TOP = `
const same = (r: ROW) => r;
const pick = (l: ROW[], n: number) => l.filter((r) => r[0] > n);
const pick2 = (l: ROW[], n: number) => pick(l, n);
const pickb = (l: ROW[], n: number) => { const c = l.filter((r) => r[0] > n); return c; };
const both = (a: ROW, b: ROW) => [a, b];
const add = (l: ROW[], r: ROW) => { l.push(r); };
const bump = (r: number[]) => { r[1] += 5; };
const all = (l: ROW[]) => { for (const r of l) r[1] += 5; };
const each = (l: ROW[], g: (r: ROW) => void) => { for (const r of l) g(r); };
class Box { l: ROW[] = []; add(r: ROW) { this.l.push(r); } pick(l: ROW[], n: number) { return l.filter((r) => r[0] > n); } }
class Held { constructor(public at: ROW) {} up() { this.at[1] += 5; } }`;
const script = (row: string, body: string): string => `${TOP.replaceAll("ROW", row)}\nprogram(() => { let k = 0; const P: ${row}[] = [[7, 2], [1, 7], [4, 4]]; P[k][1]++; ${body.replaceAll("ROW", row)} });`;
const KINDS = [["lists", "number[]"], ["pairs", "[number, number]"]] as const;

/** Each way a row gets a second holder, `l[0]`. */
const HOLDERS: readonly (readonly [string, string])[] = [
  ["another list", "const l: ROW[] = [P[0], [7, 0]];"],
  ["another list, by a number of the program's", "const l: ROW[] = [P[k], [7, 0]];"],
  ["another list, by a name", "const q = P[0]; const l: ROW[] = [q, [7, 0]];"],
  ["push()", "const l: ROW[] = []; l.push(P[0]);"],
  ["push() in a loop", "const l: ROW[] = []; for (const r of P) l.push(r);"],
  ["push() in a function", "const l: ROW[] = []; add(l, P[0]);"],
  ["a place in another list", "const l: ROW[] = [[1, 1]]; l[0] = P[0];"],
  ["filter()", "const l = P.filter((r) => r[0] > 0);"],
  ["filter() in a function of one line", "const l = pick(P, 0);"],
  ["filter() in a function in a function", "const l = pick2(P, 0);"],
  ["filter() in a function with a name for it", "const l = pickb(P, 0);"],
  ["filter() in a method", "const l = new Box().pick(P, 0);"],
];
const CHANGES: readonly (readonly [string, (l: string) => string])[] = [
  ["a cell of it", (l) => `${l}[0][1] = 9;`],
  ["a function it is handed to", (l) => `bump(${l}[0]);`],
  ["one that goes over the list", (l) => `all(${l});`],
  ["a loop", (l) => `for (const r of ${l}) r[1]++;`],
  ["one that calls what it is handed", (l) => `each(${l}, (r) => { r[1] += 3; });`],
];

describe.each(KINDS)("rows that are %s, held twice,", (_, row) => {
  describe.each(HOLDERS)("by %s:", (_name, make) => {
    it.each(CHANGES)("refused when changed by %s and the other asked", (_how, change) => {
      expect(messages(script(row, `${make} ${change("l")} print(\`\${P[0][1]} \${l[0][1]}\`);`))[0]).toMatch(/themselves in TypeScript, and here copies of them|is one list in both places in TypeScript, and here each place has a copy/);
      expect(messages(script(row, `${make} ${change("P")} print(\`\${P[0][1]} \${l[0][1]}\`);`))[0]).toMatch(/themselves in TypeScript, and here copies of them|is one list in both places in TypeScript, and here each place has a copy/);
    });
  });
  it.each([
    ["two places of one list", "P[1] = P[0]; P[0][1]++; print(`${P[1][1]}`);"],
    ["the list it is in", "P.push(P[0]); P[0][1]++; print(`${P[3][1]}`);"],
    ["a field", "const o = { n: 1, at: P[0] }; o.at[1]++; print(`${P[0][1]}`);"],
    ["a field given it", "const o: { n: number; at: ROW } = { n: 1, at: [0, 0] }; o.at = P[0]; P[0][1]++; print(`${o.at[1]}`);"],
    ["a record in a list", "const l: { n: number; at: ROW }[] = []; l.push({ n: 1, at: P[0] }); P[0][1]++; print(`${l[0].at[1]}`);"],
    ["what an instance is made with", "const h = new Held(P[0]); h.up(); print(`${P[0][1]}`);"],
    ["the list of an instance", "const b = new Box(); b.add(P[0]); P[0][1]++; print(`${b.l[0][1]}`);"],
    ["one row put twice", "const s: ROW = [1, 2]; const l: ROW[] = []; l.push(s); l.push(s); l[0][1]++; print(`${l[1][1]}`);"],
  ])("refused in %s", (_name, body) => { expect(messages(script(row, body)).some((m) => m.includes("is one list in both places in TypeScript, and here each place has a copy"))).toBe(true); });
});

describe("what the message says to write instead is right:", () => {
  for (const [kind, row] of KINDS) it.each([
    ["a copy in a list", "const l = [[...P[0]], [7, 0]]; l[0][1] += 5; P[0][0]--; print(`${l[0][0]},${l[0][1]} ${P[0][0]},${P[0][1]}`);", ["7,8 6,3"]],
    ["a copy pushed", "const l: ROW[] = []; l.push([...P[k]]); l[0][1] += 5; print(`${l[0][0]},${l[0][1]} ${P[0][0]},${P[0][1]}`);", ["7,8 7,3"]],
    ["a copy in its own list", "P[1] = [...P[0]]; P[0][0]++; print(P.map((r) => r.join()).join(\";\"));", ["8,3;7,3;4,4"]],
    ["a copy in a field", "const o = { n: 1, at: [...P[0]] }; o.at[0]++; P[0][1]++; print(`${o.at[0]} ${o.at[1]} ${P[0][0]},${P[0][1]}`);", ["8 3 7,4"]],
    ["a list of copies", "const copy: ROW[] = []; for (const row of P) copy.push([...row]); copy[0][1] += 5; print(`${copy[0][1]} ${P[0][1]} ${copy.length}`);", ["8 3 3"]],
    ["the list with an if", "for (const r of P) if (r[0] > 2) r[1] += 5; print(P.map((r) => r.join()).join(\";\"));", ["7,8;1,7;4,9"]],
    ["the places of the rows", "const l = P.map((_, i) => i).filter((i) => P[i][0] > 2); for (const i of l) P[i][1] += 5; print(P.map((r) => r.join()).join(\";\"));", ["7,8;1,7;4,9"]],
    ["a copy of a row that moves on", "const r = [...P[0]]; P.sort((a, b) => a[0] - b[0]); print(`${r[0]},${r[1]} ${P[0][0]},${P[0][1]}`);", ["7,3 1,7"]],
  ] as [string, string, string[]][])(`${kind}, %s`, (_name, body, want) => prints(script(row, body), want));
});

describe("and accepted, and right,", () => {
  for (const [kind, row] of KINDS) it.each([
    ["a copy that is only read", "const l = [P[0], P[2]]; let s = 0; for (const r of l) s += r[1]; print(`${s} ${P[0][1]}`);", ["7 3"]],
    ["a filter() that is only read", "const l = pick(P, 2); print(`${l.length} ${l[1][1]} ${P[0][1]}`);", ["2 4 3"]],
    ["one that is changed when nobody asks the other", "const l = [P[0], [7, 0]]; l[0][1] += 5; l[1][0]++; print(`${l[0][1]} ${l[1][0]}`);", ["8 8"]],
    ["rows written there", "const l: ROW[] = []; for (let i = 0; i < 3; i++) l.push([i, 2]); l[1][1]++; print(l.map((r) => r.join()).join(\";\"));", ["0,2;1,3;2,2"]],
    ["changes of the row itself", "P[1][k] = 1; P[1][k]++; for (const r of P) r[1]++; bump(P[k]); const r = P[2]; r[0]--; print(P.map((x) => x.join()).join(\";\"));", ["7,9;2,8;3,5"]],
    ["rows in another order", "P.sort((a, b) => a[0] - b[0]); P[0][1]++; for (const r of P) r[0]++; print(P.map((x) => x.join()).join(\";\"));", ["2,8;5,4;8,3"]],
  ] as [string, string, string[]][])(`${kind}: %s`, (_name, body, want) => prints(script(row, body), want));
});

describe("a name for a row that may have another row in its place by now", () => {
  const says = /^\w+ is a row of [^,]+, and .+ has another row in its place by now \(line \d+: .+\), or may have: \w+ would read that one\. Take a copy of the row first: const \w+ = \[\.\.\..+\]\.$/;
  for (const [kind, row] of KINDS) it.each([
    ["given by a function, sorted", "const r = same(P[0]); P.sort((a, b) => a[0] - b[0]); print(`${r[0]}`);"],
    ["taken apart, reversed", "const [r] = P; P.reverse(); print(`${r[0]}`);"],
    ["by a number, given anew", "const r = P[k]; P[0] = [9, 9]; print(`${r[0]}`);"],
    ["the last, popped", "const r = P[P.length - 1]; P.pop(); print(`${r[0]}`);"],
    ["cut short", "const r = P[2]; P.length = 1; print(`${r[0]}`);"],
    ["perhaps", "const r = P[k]; if (k > 0) P.pop(); print(`${r[0]}`);"],
    ["a field given anew", "const o: { n: number; at: ROW } = { n: 1, at: [1, 2] }; const fs = [o, { n: 2, at: [3, 4] as ROW }]; const p = fs[0].at; fs[0].at = [5, 6]; print(`${p[0]}`);"],
  ])(`is refused, ${kind}: %s`, (_name, body) => expect(messages(script(row, body)).some((m) => says.test(m))).toBe(true));
  it.each([
    ["used before that", "const r = P[0]; r[1]++; P.sort((a, b) => a[0] - b[0]); print(P.map((x) => x.join()).join(\";\"));", ["1,7;4,4;7,4"]],
    ["where another is given", "const r = P[0]; P[1] = [9, 9]; r[1]++; print(P.map((x) => x.join()).join(\";\"));", ["7,4;9,9;4,4"]],
    ["where one is added", "const r = P[0]; P.push([9, 9]); r[1]++; print(P.map((x) => x.join()).join(\";\"));", ["7,4;1,7;4,4;9,9"]],
    ["made anew in each turn", "for (let i = 0; i < 2; i++) { const r = P[P.length - 1]; print(r.join()); P.pop(); }", ["4,4", "1,7"]],
  ] as [string, string, string[]][])("is right %s", (_name, body, want) => prints(script("number[]", body), want));
});

describe("the list or the pair in a record that may have left its list", () => {
  const of = (at: string, body: string): string => `interface F { hp: number; at: ${at} } program(() => { let k = 0; let fs: F[] = [{ hp: 7, at: [9, 9] }, { hp: 15, at: [9, 4] }, { hp: 2, at: [1, 3] }]; fs[k].hp++; ${body} });`;
  for (const [kind, row] of KINDS) it.each([
    ["shift()", "const c = fs[k]; fs.shift(); print(`${c.at[1]}`);"],
    ["splice()", "const c = fs[0]; fs.splice(k, 1); print(`${c.at[1]}`);"],
    ["pop()", "const c = fs[2]; fs.pop(); print(`${c.at[1]}`);"],
    ["its place given another", "const c = fs[0]; fs[0] = { hp: 1, at: [2, 2] }; print(`${c.at[1]}`);"],
    ["length", "const c = fs[0]; fs.length = 0; print(`${c.at[1]}`);"],
    ["the list given anew", "const c = fs[0]; fs = fs.filter((f) => f.hp > 9); print(`${c.at[1]}`);"],
    ["found", "const c = fs.find((f) => f.hp === 8)!; fs.shift(); print(`${c.at[1]}`);"],
  ])(`is refused, ${kind}: %s`, (_name, body) => expect(messages(of(row, body))[0]).toMatch(/^c is a record that (was|may have been) taken out of its list by now \(line 1: .+\), and the array in it, at, (went|goes) with the row\. Use c\.at before that line, and take the row out after\.$/));
  it.each([
    ["its other fields", "const c = fs[k]; fs.shift(); print(`${c.hp} ${fs[0].hp}`);", ["8 15"]],
    ["one that is only put elsewhere", "const c = fs[k]; fs.sort((a, b) => a.hp - b.hp); c.at[1]++; print(`${c.at[1]} ${fs[1].at[1]}`);", ["10 10"]],
    ["one that stays", "const c = fs[2]; fs.shift(); c.at[1]++; print(`${c.at[1]} ${fs[1].at[1]}`);", ["4 4"]],
    ["used before that", "const c = fs[k]; c.at[1]++; print(`${c.at[1]}`); fs.shift(); print(`${c.hp}`);", ["10", "8"]],
  ] as [string, string, string[]][])("is right: %s", (_name, body, want) => prints(of("[number, number]", body), want));
});

it("says it once for a place, and at its line", () => {
  const { diagnostics } = compiled(script("number[]", "\nconst l = [P[0], [7, 0]];\nl[0][1] += 5; l[0][0]++;\nprint(`${P[0][1]} ${P[0][0]}`);"));
  expect(diagnostics.map((d) => d.message)).toEqual(["P[0] is one list in both places in TypeScript, and here each place has a copy: l[0][1] (line 15) changes one, and the other is asked for after that (line 16). If a copy is what you mean, write it: [...P[0]]. If not, keep one list, and its place in it as a number wherever else it is needed."]);
});
