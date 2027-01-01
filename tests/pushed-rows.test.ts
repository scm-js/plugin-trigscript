/** Rows of numbers pushed to a list (`path.push([x, y])`): read by a for…of, taken apart, handed on, written through. */
import { describe, it } from "vitest";
import { agree } from "./allThree";

describe("a list of rows that grows", () => {
  it("read by for…of and by a pattern", async () => {
    await agree("const path: number[][] = []; path.push([3, 4]); path.push([5, 6]); for (const step of path) print(`${step[0]}, ${step[1]}`); let i = 0; i++; const [a, b] = path[i]; print(`${a} ${b}`);", ["3, 4", "5, 6", "5 6"]);
    await agree("const p: [number, number][] = []; p.push([3, 4]); p.push([5, 6]); let s = 0; for (const [x, y] of p) s += x * y; p.forEach(([x, y], i) => { s += x - y + i; }); const q = p.filter(([x]) => x > 3); print(`${s} ${q.length} ${q[0][1]}`);", ["41 1 6"]);
  });
  it("written through a row, at a place known only in the game; of booleans", async () => {
    await agree("const p: [number, number][] = []; p.push([3, 4]); p.push([5, 6]); let k = 0; for (const s of p) { s[k] = s[1 - k] + 1; k = 1 - k; } print(p.map((s) => s[0] * 100 + s[1]).join(\",\")); const f: boolean[][] = []; f.push([true, false]); f.push([k > 0, true]); let n = 0; for (const r of f) for (const x of r) if (x) n++; print(`${n}`);", ["504,506", "2"]);
  });
  it("handed to a function, read by tasks", async () => {
    await agree("const p: [number, number, number][] = []; for (let i = 0; i < 9; i++) p.push([i, i * 2, 1]); let t = 0; for (const s of p) t += sum(s); print(`${t}`); const go = async (k: number) => { for (const s of p) { if (s[0] === k) { await nextFrame(); print(`${k} ${s[1]}`); return; } } }; start(go(3)); start(go(5)); await nextFrame(); await nextFrame(); const last = p[p.length - 1]; print(`${last[0]} ${last.length} ${last.indexOf(1)}`);", ["117", "3 6", "5 10", "8 3 2"], "function sum(r: number[]) { let s = 0; for (const x of r) s += x; return s; }");
  });
});
