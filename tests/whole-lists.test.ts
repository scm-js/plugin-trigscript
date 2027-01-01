/** A list in a variable given whole (`deck = []`, `foes = foes.filter(…)`), a copy of a list of records, records that change places or go in from a name. */
import { describe, expect, it } from "vitest";
import { agree, messages } from "./allThree";

const said = (body: string) => messages(`program(() => { ${body} });`).join("\n");
const TWO = "let r = [{ v: 1 }, { v: 2 }]; r[0].v += 5; ";

describe("a list given whole", () => {
  it("numbers: empty, written out, filtered, mapped, spread, sorted", async () => {
    await agree("let deck: number[] = []; deck.push(3); deck = []; deck.push(4); print(deck.join(\",\")); let s = [3, 1, 2]; s.push(0); s = s.filter((x) => x > 1); print(s.join(\",\")); s = s.map((x) => x * 2); s = [...s, 5]; print(s.join(\",\")); s = [1, 2]; s.push(3); s = s.slice(1); s = s.concat([7, s.length]); print(s.join(\",\")); s = s.sort((a, b) => b - a); s = [s.length, s[0]]; print(s.join(\",\"));", ["4", "3,2", "6,4,5", "2,3,7,2", "4,7"]);
  });
  it("one of a fixed length takes another length", async () => {
    await agree("let xs = [1, 2, 3]; let n = 0; for (const x of xs) n += x; xs = [0, 0, 5]; for (const x of xs) n += x; print(`${n} ${xs.length}`); xs = [9]; print(`${xs.length} ${xs[0]}`); for (let i = 0; i < 3; i++) { let ys: number[] = []; ys.push(i); ys = [...ys, i * 2]; print(ys.join(\",\")); }", ["11 3", "1 9", "0,0", "1,2", "2,4"]);
  });
  it("records: filter() takes out, names for rows go on, what a row owns goes with it", async () => {
    await agree("let foes: { hp: number; n: string; log: number[] }[] = []; for (let i = 0; i < 6; i++) foes.push({ hp: i, n: `f${i}`, log: [i, i] }); const a = foes[1], b = foes[2], c = foes[5]; foes = foes.filter((f) => f.hp % 2 === 0 || f.hp === foes.length - 1); a.hp = 100; b.hp = 200; c.hp = 500; foes[3].log.push(7); print(foes.map((f) => f.hp).join(\",\")); print(`${a.hp} ${a.n} ${b.n} ${c.n} ${foes[3].n} ${foes[3].log.length}`); foes.push({ hp: 1, n: \"new\", log: [] }); print(`${foes[4].n} ${foes[4].log.length} ${foes.length}`); foes = foes.filter((f, i) => i > 0).filter((f) => f.hp > 1); print(foes.map((f) => f.hp).join(\",\")); foes = []; print(`${foes.length} ${b.hp} ${b.n}`);", ["0,200,4,500", "100 f1 f2 f5 f5 3", "new 0 5", "200,4,500", "0 200 f2"]);
    await agree("let q = [{ a: 1 }]; q.push({ a: 2 }); q = [...q, { a: q.length }]; print(q.map((r) => r.a).join(\",\")); const t = q[0]; q = [{ a: 7 }, { a: 8 }]; t.a = 5; print(`${t.a} ${q.map((r) => r.a).join(\",\")}`);", ["1,2,2", "5 7,8"]);
  });
  it("the list a row owns, asked for by a name for the row, is refused: the row may have gone with it", () => {
    expect(said("let foes: { hp: number; log: number[] }[] = []; for (let i = 0; i < 6; i++) foes.push({ hp: i, log: [i, i] }); const c = foes[5]; foes = foes.filter((f) => f.hp % 2 === 1); c.log.push(7); print(`${foes[2].log.length}`);")).toMatch(/^c is a record that may have been taken out of its list by now \(line 1: foes = foes\.filter/);
  });
  it("the list it had is still used under another name, or in a loop: refused", () => {
    expect(said("let xs = [1, 2]; xs.push(3); for (const x of xs) { xs = xs.filter((y) => y !== x); print(`${xs.length} ${x}`); }")).toMatch(/xs is given another list here, while the one it had goes on: for \(const x of xs\)/);
    expect(said("let xs = [1, 2]; xs.push(3); const o = { xs }; xs = []; print(`${o.xs.length}`);")).toMatch(/xs is given another list here/);
    expect(said("let xs = [1, 2]; let ys = [3]; xs = ys; ys.push(4); print(`${xs.length}`);")).toMatch(/xs and ys would be one list under two names/);
    expect(said("let q = [\"a\"]; q = [\"b\"]; print(q[0]);")).toMatch(/q is a list of texts, which is changed in place here, not given whole/);
    expect(said("let xs = [1, 2]; const f = (a: number[]) => { a = []; a.push(9); return a.length; }; print(`${f(xs)} ${xs.length}`);")).toMatch(/a is another name for a list here/);
  });
});

describe("records of a list", () => {
  it("copied: [...s], slice(), toSorted(), toReversed()", async () => {
    await agree("let s = [{ id: 1, score: 5 }, { id: 2, score: 9 }]; s[0].score += 1; const t = [...s].sort((a, b) => b.score - a.score); for (const x of t) print(`${x.id} ${x.score}`); const u = s.toSorted((a, b) => b.id - a.id); print(`${u[0].id} ${s[0].id}`); const v = s.slice(); s.pop(); print(`${v.length} ${s.length}`);", ["2 9", "1 6", "2 1", "2 1"]);
  });
  it("changed through the copy, they are the list's own", async () => {
    await agree("let s = [{ id: 1, score: 5 }, { id: 2, score: 9 }]; s[0].score += 1; const t = [...s].sort((a, b) => b.score - a.score); t[0].score = 0; print(`${s[1].score}`); for (const x of [...s].sort((a, b) => b.id - a.id)) x.score++; print(`${s[0].score} ${s[1].score}`); const w = s.toReversed(); w[0].score = 4; print(`${s[1].score} ${w[0].id}`);", ["0", "7 1", "4 2"]);
    expect(said("let s = [{ id: 1, score: 5 }, { id: 2, score: 9 }]; const t = s.slice().sort((a, b) => b.score - a.score); s.shift(); t[0].score = 0; print(`${s[0].score}`);")).toMatch(/holds the records of s themselves in TypeScript/);
  });
  it("change places", async () => {
    await agree(TWO + "const t = { ...r[0] }; r[0] = r[1]; r[1] = t; print(`${r[0].v} ${r[1].v}`); const u = r[0]; r[0] = r[1]; r[1] = u; u.v = 9; print(`${r[0].v} ${r[1].v}`); [r[0], r[1]] = [r[1], r[0]]; print(`${r[0].v} ${r[1].v} ${u.v}`);", ["2 6", "6 9", "9 6 9"]);
    await agree("const r = [{ a: 1 }]; for (let k = 2; k < 7; k++) r.push({ a: k }); for (let i = r.length - 1; i > 0; i--) { const j = (i * 7) % (i + 1); const t = r[i]; r[i] = r[j]; r[j] = t; } print(r.map((x) => x.a).join(\",\"));", ["1,5,3,2,4,6"]);
    expect(said(TWO + "r[0] = r[1]; print(`${r[0].v}`);")).toMatch(/For a copy of a record: r\[i\] = \{ \.\.\.t \}\. To exchange two: \[r\[i\], r\[j\]\] = \[r\[j\], r\[i\]\]/);
  });
  it("change places while one has a name, in a loop, a function, a task", async () => {
    const Q = "const q = [{ a: 1 }]; q.push({ a: 2 }); ", all = "print(q.map((x) => x.a).join(\",\"));";
    await agree(`${Q}const r = q[0]; [q[0], q[1]] = [q[1], q[0]]; r.a = 9; ${all}`, ["2,9"]);
    await agree(`${Q}for (const r of q) { [q[0], q[1]] = [q[1], q[0]]; r.a += 5; } ${all}`, ["11,2"]);
    await agree(`${Q}q.push({ a: 3 }); const sw = (i: number, j: number) => { [q[i], q[j]] = [q[j], q[i]]; }; const r = q[0]; sw(0, 2); sw(1, 2); r.a = 9; ${all}`, ["3,9,2"]);
    await agree(`${Q}const r = q[0]; start(async () => { await nextFrame(); [q[0], q[1]] = [q[1], q[0]]; }); await nextFrame(); await nextFrame(); r.a = 9; ${all}`, ["2,9"]);
  });
  it("go in from a name that is not used again", async () => {
    await agree("const q: { a: number; s: string }[] = []; for (let i = 0; i < 3; i++) { const t = { a: i, s: `n${i}` }; t.a += 10; if (t.a > 10) q.push(t); } print(q.map((r) => r.a).join(\",\") + q[1].s); q.push(q.shift()!); print(`${q[0].a} ${q[1].a}`); const w = q.pop()!; w.a++; q.unshift(w); print(`${q[0].a} ${q.length}`); q[0] = q.pop()!; print(q.map((r) => r.a).join(\",\"));", ["11,12n2", "12 11", "12 2", "12"]);
    const spread = /To put a copy of one in, spread it: q\.push\(\{ \.\.\.t \}\)/;
    expect(said("const q: { a: number }[] = []; const t = { a: 1 }; q.push(t); t.a = 5; print(`${q[0].a}`);")).toMatch(spread);
    expect(said("const q: { a: number }[] = []; const t = { a: 1 }; q.push(t); q.push(t); q[0].a = 5; print(`${q[1].a}`);")).toMatch(spread);
    expect(said("const q: { a: number }[] = []; const t = { a: 1 }; for (let i = 0; i < 3; i++) { t.a = i; q.push(t); } print(q.map((r) => r.a).join(\",\"));")).toMatch(spread);
  });
});
