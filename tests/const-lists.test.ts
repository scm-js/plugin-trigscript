/** `const doors = [{ … }]` in a program, changed through a name for one of its records: the program's list, as one changed in place is. */
import { describe, expect, it } from "vitest";
import { agree, messages } from "./allThree";

const DOORS = "const doors = [{ id: 1, open: false }, { id: 2, open: false }];";
const SAY = "print(`${doors[0].open} ${doors[1].open}`);";

describe("a const list, or record, changed through another name", () => {
  it("a for…of's, find()'s, a const row's, a callback's", async () => {
    await agree(`${DOORS} for (const d of doors) if (d.id === 2) d.open = true; ${SAY}`, ["false true"]);
    await agree(`${DOORS} const d = doors.find((x) => x.id === 2); if (d) d.open = true; ${SAY}`, ["false true"]);
    await agree(`${DOORS} const d = doors[1]; d.open = true; doors.forEach((x) => { if (x.id === 1) x.open = true; }); ${SAY}`, ["true true"]);
  });
  it("a let that goes from row to row, one handed to a function, a record in a record", async () => {
    await agree("const rows = [{ n: 1 }, { n: 2 }]; let cur = rows[0]; cur.n = 5; cur = rows[1]; cur.n = 6; print(`${rows[0].n} ${rows[1].n}`);", ["5 6"]);
    await agree(`${DOORS} for (const d of doors) if (d.id === 2) open(d); ${SAY}`, ["false true"], "function open(d: { open: boolean }) { d.open = true; }");
    await agree("const doors = [{ id: 1, at: { x: 1 } }, { id: 2, at: { x: 2 } }]; for (const d of doors) { const p = d.at; p.x += 10; } print(`${doors[1].at.x} ${doors[0].at.x}`);", ["12 11"]);
  });
  it("a second name for a record, and rows of rows", async () => {
    await agree("const a = { n: 1 }; const t = a; t.n = 5; print(`${a.n}`);", ["5"]);
    await agree("const g = [[1, 2], [3, 4]]; for (const row of g) row[0] = 9; const r = g[1]; r[1] = 7; print(`${g[0][0]} ${g[1][1]}`);", ["9 7"]);
  });
});

describe("a list or a Map made outside the program", () => {
  const next = "const queue = [1, 2, 3];\nconst next = () => queue.shift() ?? 0;";
  it("changed by a function a loop calls is refused, with where the two belong", () => {
    expect(messages(`${next}\nprogram(async () => { for (let i = 0; i < 3; i++) { print(\`\${next()}\`); await nextFrame(); } });`)).toEqual([
      "queue was made when the script was built, and a program cannot change it while the map is played: what next() does to it is done once, then, and not in the game. Make the list and next() inside the program: const queue = [1, 2, 3];",
    ]);
    expect(messages('const lines: string[] = [];\nfunction log(s: string) { lines.push(s); }\nprogram(() => { let n = 0; while (n < 3) { log("wave"); n++; } print(`${lines.length}`); });')).toEqual([expect.stringMatching(/ what log\(\) does to it is done once, .* const lines: string\[\] = \[\];$/)]);
    expect(messages("class Bag { items: number[] = []; add(n: number) { this.items.push(n); } }\nconst bag = new Bag();\nprogram(() => { let k = 0; k++; if (k === 9) bag.add(3); print(`${bag.items.length}`); });")).toEqual([expect.stringMatching(/ what bag\.add\(\) does to it .* Make bag inside the program: const bag = new Bag\(\);$/)]);
  });
  it("runs in the game when the script does as it is told", async () => {
    await agree(`${next.replace("\n", " ")} for (let i = 0; i < 3; i++) { print(\`\${next()}\`); await nextFrame(); }`, ["1", "2", "3"]);
    await agree('const LOG: string[] = []; LOG.push("a"); print(LOG[0]);', ["a"]);
  });
  it("is named with the type it is declared with", () => {
    expect(messages('const LOG: string[] = [];\nprogram(() => { LOG.push("a"); print(LOG[0]); });')).toEqual([expect.stringMatching(/Make the list inside the program: const LOG: string\[\] = \[\];$/)]);
  });
  it("is let be where it is asked before it is filled, and worked out once", async () => {
    await agree("let k = 0; while (k < 3) { print(`${square(3)}`); k++; }", ["9", "9", "9"], "const known = new Map<number, number>();\nconst square = (n: number): number => { const hit = known.get(n); if (hit !== undefined) return hit; const v = n * n; known.set(n, v); return v; };");
    await agree("print(`${next()} ${next()}`);", ["1 2"], next);
  });
  it("gives one value where the place is reached once at most", async () => {
    await agree('try { const c = DECK.pop()!; print(`${c}`); } catch { print("e"); }', ["2"], "const DECK = [1, 2];");
    await agree('let k = 0; switch (k) { case 0: print(D.pop()!); break; default: print("d"); }', ["y"], 'const D = ["x", "y"];');
    await agree("let k = 0; if (k === 0) for (const x of T.reverse()) print(`${x}`);", ["2", "1", "3"], "const T = [3, 1, 2];");
    expect(messages("const T = [3, 1, 2];\nprogram(() => { let k = 0; if (k === 1) for (const x of T.reverse()) print(`${x}`); print(`${T[0]}`); });")).toEqual([expect.stringMatching(/^T was made when the script was built/)]);
  });
});

describe("a const list of the program's, only put in order", () => {
  it("is the program's own", async () => {
    await agree("const L = [3, 1, 2]; L.sort((a, b) => a - b); print(`${L[0]}`);", ["1"]);
    await agree("const L = [3, 1, 2]; L.reverse(); print(`${L[0]}`);", ["2"]);
  });
});
