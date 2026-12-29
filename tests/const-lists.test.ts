/** `const doors = [{ … }]` in a program, changed through a name for one of its records: the program's list, as one changed in place is. */
import { describe, it } from "vitest";
import { agree } from "./allThree";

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
