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

describe("what a function does to an object made outside, on one side of && or ||", () => {
  const top = "class Hut { hp = 3; }\nconst heal = (h: { hp: number }, n: number) => { h.hp += n; };\nconst hut = new Hut(), V = [new Hut()], EASY = true, LEVEL: number = 2;\n";
  it.each(["k > 0 && heal(hut, 1);", "k < 1 || heal(hut, 1);", "k > 0 && heal(V[0], 1);", "(k > 0 && k < 5) && heal(hut, 1);"])("is refused: %s", (line) => refused(`${top}program(() => { let k = 0; ${line} print(\`\${hut.hp} \${V[0].hp}\`); });`, /was made when the script was built, and a program cannot change it while the map is played: what heal\(\) does to it is done once/));
  it.each([["EASY && heal(hut, 1);", "4 3"], ["EASY && LEVEL === 2 && heal(hut, 1);", "4 3"], ["const mine = new Hut(); k > 0 && heal(mine, 1); print(`${mine.hp}`);", "3 3", "3"]])("is right where the script knows the other side, or the object is the program's: %s", (line, want, ...first) => prints(`${top}program(() => { let k = 0; ${line} print(\`\${hut.hp} \${V[0].hp}\`); });`, [...first, want]));
  it("a list's own change where the script knows the other side is right", () => prints("const xs: number[] = [1, 2, 3];\nprogram(() => { xs.length > 2 && xs.push(4); print(`${xs.length}`); });", ["4"]));
});
