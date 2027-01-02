/**
 * Records that have more than one name, or are changed by a helper: in a field, by map(), out of a sorted copy, made outside or by a function.
 * Right in the three that must agree, or refused with what to write.
 */
import { describe, expect, it } from "vitest";
import { messages, three } from "./allThree";

/** A whole script prints the same in all three, and this. */
async function prints(src: string, want: string[]): Promise<void> {
  expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });
}

describe("an argument that is looked up, for a method each class has its own of,", () => {
  it("a place", () => prints([
    "class U { constructor(public hp: number) {} hurt(n: number) { this.hp -= n; } }",
    "class Boss extends U { rage = 0; hurt(n: number) { super.hurt(n); this.rage += 1; } }",
    "program(() => { const us: U[] = [new Boss(3), new U(4)]; us[0].hurt((us.find((u) => u.hp > 0) ?? us[0]).hp); print(`${us[0].hp} ${us[1].hp}`); });",
  ].join("\n"), ["0 4"]));
  it("a row found", () => prints([
    "class U { constructor(public id: number, public hp: number) {} hurt(n: number) { this.hp -= n; } }",
    "class Boss extends U { hurt(n: number) { this.hp -= Math.max(0, n - 1); } }",
    "program(() => { const us: U[] = [new Boss(1, 9), new U(2, 4)];",
    "const hit = (id: number) => { const who = us.find((u) => u.id === id) ?? us[0]; who.hurt((us.find((u) => u.id !== id) ?? who).hp); print(`${who.hp}`); }; hit(1); hit(2); });",
  ].join("\n"), ["6", "-2"]));
  it("one taken out", () => prints([
    "class U { constructor(public hp: number) {} hurt(n: number) { this.hp -= n; } }",
    "class Boss extends U { rage = 0; hurt(n: number) { super.hurt(n); this.rage += 1; } }",
    "program(() => { const us: U[] = [new Boss(3), new U(4)]; us[0].hurt(us.find((u) => u.hp > 0)!.hp); us[1].hurt(us.find((u) => u.hp > 0)!.hp); print(`${us[0].hp} ${us[1].hp}`); });",
  ].join("\n"), ["0 0"]));
  it("of three classes", () => prints([
    "class U { constructor(public hp: number) {} get(n: number) { return this.hp + n; } }",
    "class Boss extends U { get(n: number) { return this.hp * n; } }",
    "program(() => { const us: U[] = [new Boss(3), new U(4)]; let i = 0; const next = () => { i++; return i; }; print(`${us[i].get(next())} ${us[i].get(next())}`); print(`${us[0].get([5, 6][i - 1])}`); print(`${i}`); });",
  ].join("\n"), ["3 6", "18", "2"]));
});

describe("a name for a row that a helper takes out, or that goes last after a sort,", () => {
  it("a helper that shifts", () => expect(messages([
    "interface C { id: number; n: number }",
    "const rot = (q: C[]) => { q.push(q.shift()!); };",
    "program(() => { const q: C[] = [{ id: 1, n: 5 }, { id: 2, n: 5 }]; for (let t = 1; t < 5; t++) { const cur = q[0]; rot(q); cur.n -= t; } for (const x of q) print(`${x.id} ${x.n}`); });",
  ].join("\n"))[0]).toMatch(/may be the record q\.shift\(\) takes out/));
  it("a helper that pops", () => expect(messages([
    "interface C { id: number; n: number }",
    "const deal = (from: C[], to: C[]) => { to.push(from.pop()!); };",
    "program(() => { const deck: C[] = [{ id: 1, n: 5 }, { id: 2, n: 4 }, { id: 3, n: 8 }]; const hand: C[] = []; const top = deck[2]; deal(deck, hand); top.n = 9; print(`${hand[0].n}`); });",
  ].join("\n"))[0]).toMatch(/may be the record from\.pop\(\) takes out/));
  it("after a sort", () => expect(messages([
    "interface C { id: number; n: number }",
    "program(() => { const l: C[] = [{ id: 1, n: 5 }, { id: 2, n: 4 }, { id: 3, n: 2 }]; const keep = l[2]; l.sort((a, b) => a.n - b.n); const t = l.shift()!; t.n = 9; print(`${keep.id} ${keep.n}`); });",
  ].join("\n"))[0]).toMatch(/takes out/));
  it("after a swap", () => expect(messages([
    "interface C { id: number; n: number }",
    "program(() => { const l: C[] = [{ id: 1, n: 5 }, { id: 2, n: 4 }, { id: 3, n: 2 }]; const keep = l[2]; l.reverse(); const t = l.shift()!; keep.n = 9; print(`${t.id} ${t.n}`); });",
  ].join("\n"))[0]).toMatch(/takes out/));
  it("only read, it is right", () => prints([
    "interface C { id: number; n: number }",
    "const rot = (q: C[]) => { q.push(q.shift()!); };",
    "program(() => { const q: C[] = [{ id: 1, n: 5 }, { id: 2, n: 6 }]; for (let t = 1; t < 5; t++) { const cur = q[0]; rot(q); print(`${cur.id} ${cur.n}`); } });",
  ].join("\n"), ["1 5", "2 6", "1 5", "2 6"]));
  it("changed before, it is right", () => prints([
    "interface C { id: number; n: number }",
    "const rot = (q: C[]) => { q.push(q.shift()!); };",
    "program(() => { const q: C[] = [{ id: 1, n: 5 }, { id: 2, n: 6 }]; const cur = q[0]; cur.n -= 2; rot(q); print(`${cur.id} ${cur.n} ${q[1].n}`); });",
  ].join("\n"), ["1 3 3"]));
});

describe("two names for one record, which a function changes,", () => {
  it("the let", () => expect(messages([
    "type F = { hp: number };",
    "const strike = (d: F) => { d.hp -= 1; };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; let who = a; strike(who); who = b; strike(who); print(`${a.hp} ${b.hp}`); });",
  ].join("\n"))[0]).toMatch(/a second name for the same record as a/));
  it("the other", () => expect(messages([
    "type F = { hp: number };",
    "const strike = (d: F) => { d.hp -= 1; };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; let n = 0; let cur = a; while (n < 3) { n++; strike(a); print(`${cur.hp}`); if (n > 1) cur = b; } });",
  ].join("\n"))[0]).toMatch(/a second name for the same record as a/));
  it("in a loop", () => expect(messages([
    "type F = { hp: number };",
    "const buff = (d: F) => ({ hp: d.hp + 1 });",
    "const strike = (x: F, d: F) => { d.hp -= x.hp > 3 ? 2 : 1; };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; const c = buff(a); let who = a, other = b; let n = 0; while (n < 5) { n++; strike(who, other); const t = who; who = other; other = t; } print(`${a.hp} ${b.hp} ${c.hp}`); });",
  ].join("\n"))[0]).toMatch(/hold numbers/));
  it("copies that are never seen apart", () => prints([
    "interface P { x: number; y: number }",
    "const move = (p: P, n: number) => { p.x += n; };",
    "program(() => { let k = 1; k++; let a = { x: 0, y: k }; let b = { x: k, y: 2 }; const t = { ...a }; a = { ...b }; b = t; move(a, 3); print(`${a.x} ${b.x}`); });",
  ].join("\n"), ["5 0"]));
  it("a parameter", () => prints([
    "type F = { hp: number };",
    "const duel = (x: F, y: F, n: number) => { let who = x; if (n > 0) who = y; print(`${who.hp}`); };",
    "program(() => { let k = 0; k++; const a: F = { hp: 9 + k }, b: F = { hp: 17 }; duel(a, b, 0); a.hp--; duel(a, b, k); print(`${a.hp} ${b.hp}`); });",
  ].join("\n"), ["10", "17", "9 17"]));
});

describe("a record spread out of what a function gives", () => {
  it("in push()", () => prints([
    "interface F { hp: number; id: number }",
    "const by = (l: F[], id: number) => l.find((f) => f.id === id)!;",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const boss = { ...by(fs, 2), id: 9 }; hurt(boss, 1); const go = (n: number) => { hurt(by(fs, n), 1); print(`${by(fs, n).hp}`); }; go(1); go(2); print(`${boss.id} ${boss.hp}`); });",
  ].join("\n"), ["2", "4", "9 4"]));
  it("in a name", () => prints([
    "interface F { hp: number; id: number }",
    "const best = (l: F[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a));",
    "const at = (l: F[], i: number) => l[i];",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const go = (n: number) => { hurt(at(fs, n), 1); print(`${at(fs, n).hp}`); }; go(1); go(0); const b = { ...best(fs) }; const c = { ...at(fs, 1), hp: 7 }; hurt(b, 1); go(1); print(`${b.id} ${b.hp} ${c.id} ${c.hp}`); });",
  ].join("\n"), ["4", "2", "3", "2 3 2 7"]));
  it("one that may be nothing", () => expect(messages([
    "interface F { hp: number; id: number }",
    "const by = (l: F[], id: number) => l.find((f) => f.id === id);",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const go = (n: number) => { hurt(by(fs, n)!, 1); }; go(1); go(2); let k = 3; k++; const b2 = { id: 9, hp: 8, ...by(fs, k) }; print(`${b2.id} ${b2.hp}`); });",
  ].join("\n"))[0]).toMatch(/may be nothing, which JavaScript leaves out/));
});

describe("map() that makes a record of each", () => {
  it("with a record in it", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => ({ hp: f.hp, pos: { x: f.pos.x } })); cp[1].pos.x += 5; cp[0].hp = 8; print(`${cp[0].hp} ${cp[1].pos.x} ${fs[0].hp} ${fs[1].pos.x}`); });",
  ].join("\n"), ["r", "r", "8 7 1 2"]));
  it("by a function of its name", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => ({ ...f, pos: { ...f.pos } })); cp[1].pos.x += 5; print(`${cp[0].hp} ${cp[1].pos.x} ${fs[1].pos.x}`); });",
  ].join("\n"), ["r", "r", "1 7 2"]));
  it("with a list in it", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "const clone = (f: F): F => ({ hp: f.hp, pos: { ...f.pos } });",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map(clone); const cq = fs.map((f) => clone(f)); cp[1].pos.x += 5; cq[0].hp += 3; print(`${cp[0].hp} ${cp[1].pos.x} ${fs[1].pos.x} ${cq[0].hp} ${fs[0].hp}`); });",
  ].join("\n"), ["r", "r", "1 7 2 4 1"]));
  it("by a function that is called", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "const clone = (f: F): F => ({ hp: f.hp, id: f.id });",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => clone(f)); cp[0].hp += 9; print(`${cp[0].hp} ${cp[1].id} ${fs[0].hp}`); });",
  ].join("\n"), ["r", "r", "10 2 1"]));
  it("with a record written out", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => ({ f: f.id, bar: { from: 0, to: f.hp * 2 } })); print(`${cp[0].bar.to} ${cp[1].bar.to} ${cp[1].f}`); });",
  ].join("\n"), ["r", "r", "2 6 2"]));
  it("which are copies", () => prints([
    "interface F { hp: number; pos: { x: number }; l: number[] }",
    "const clone = (f: F): F => ({ ...f, pos: { ...f.pos }, l: [...f.l] });",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { let k = 1; const fs: F[] = [{ hp: 3, pos: { x: 1 }, l: [1] }, { hp: 5, pos: { x: 2 }, l: [] }]; hurt(fs[k], 1); const cp = fs.map((m) => clone(m)); cp[1].pos.x = 7; cp[0].l.push(4); hurt(cp[1], 1); print(`${cp[1].hp} ${cp[1].pos.x} ${cp[0].l.length} ${fs[1].hp} ${fs[1].pos.x} ${fs[0].l.length}`); });",
  ].join("\n"), ["3 7 2 4 2 1"]));
  it("of a function with several returns, a list in a row asked without a name", () => expect(messages([
    "interface F { hp: number; items: number[] }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, items: [1, 2] }, { hp: 5, items: [4] }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f, i) => { const n = f.hp * 2; if (i === 1) return { n, i, l: [n, i] }; const l = f.items.filter((x) => x > 1); l.push(8); return { n: 0, i, l }; }); cp[1].l.push(7); print(`${cp[0].n} ${cp[0].l.join(\"+\")} ${cp[1].n} ${cp[1].l.join(\"+\")} ${fs[1].items.join(\"+\")}`); });",
  ].join("\n"))[0]).toMatch(/Give the list a name first/));
  it("of a copy that has a name", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => { const c = { ...f }; c.hp += 10; return c; }); print(`${cp[0].hp} ${cp[1].hp} ${fs[0].hp}`); });",
  ].join("\n"), ["r", "r", "11 13 1"]));
  it("from texts", () => prints([
    "interface F { name: string; hp: number }",
    "const mk = (n: string, hp: number): F => ({ name: `${n}!`, hp });",
    "program(() => { const ns = [\"Kim\", \"Lee\"]; ns.push(\"Ann\"); const fs = ns.map((n, i) => mk(n, i * 2)); fs[2].hp++; print(fs.map((f) => `${f.name}${f.hp}`).join(\" \")); });",
  ].join("\n"), ["Kim!0 Lee!2 Ann!5"]));
  it("that share a record nobody changes after", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { let k = 1; const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; fs[k].pos.x += 4; hurt(fs[k], 1); const cp = fs.map((f) => ({ ...f, hp: 9 })); cp[1].hp += 5; print(`${cp[1].hp} ${cp[1].pos.x} ${fs[1].hp}`); });",
  ].join("\n"), ["14 6 4"]));
  it("that share one which is changed", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => ({ ...f, hp: 9 })); cp[1].pos.x += 5; print(`${cp[0].hp} ${cp[1].pos.x} ${fs[1].pos.x}`); });",
  ].join("\n"))[0]).toMatch(/pos is the same one in both records in TypeScript.*Write a copy: pos: \{ \.\.\.f\.pos \}/));
  it("that share a list which is changed", () => expect(messages([
    "interface F { hp: number; items: number[] }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const log: number[] = []; const fs: F[] = [{ hp: 3, items: [1, 2] }, { hp: 5, items: [4] }]; const round = () => { for (const f of fs) hurt(f, 1); log.push(1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => ({ ...f, hp: 1 })); const l = cp[1].items; l.push(3); print(`${fs[1].items.length} ${l.length}`); });",
  ].join("\n"))[0]).toMatch(/items is the same one in both records.*Write a copy: items: \[\.\.\.f\.items\]/));
  it("that gives the rows themselves", () => expect(messages([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const cp = fs.map((f) => f); hurt(cp[0], 1); print(`${cp[0].hp} ${fs[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/use filter\(\), slice\(\) or \[\.\.\.fs\]/));
});

describe("const [a, b] of a sorted copy", () => {
  it("gives the records themselves", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const [a, b] = [...fs].sort((x, y) => y.hp - x.hp); print(`${a.id} ${b.id}`); });",
  ].join("\n"), ["r", "r", "2 1"]));
  it("of one that has a name", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const s = [...fs].sort((x, y) => y.hp - x.hp); const [a, b] = s; print(`${a.id} ${b.id}`); });",
  ].join("\n"), ["r", "r", "2 1"]));
  it("which are changed", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const [a, b] = [...fs].sort((x, y) => y.hp - x.hp); hurt(a, 2); round(); print(`${a.id} ${a.hp} ${b.id} ${b.hp} ${fs[1].hp}`); });",
  ].join("\n"), ["r", "r", "r", "2 0 1 0 0"]));
  it("put in another order after", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const s = [...fs].sort((x, y) => y.hp - x.hp); const [a, b] = s; s.reverse(); hurt(a, 3); print(`${a.id} ${b.id} ${s[0].id} ${fs[1].hp}`); });",
  ].join("\n"), ["r", "r", "2 1 1 0"]));
  it("in a loop, and in a function", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "const top2 = (l: F[]) => { const [a, b] = [...l].sort((x, y) => y.hp - x.hp); return a.hp * 10 + b.hp; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 9, id: 2 }, { hp: 6, id: 3 }]; for (let k = 0; k < 3; k++) { const [a, b] = fs.toSorted((x, y) => y.hp - x.hp); hurt(a, 4); hurt(b, 1); print(`${a.id} ${a.hp} ${b.id} ${b.hp} ${top2(fs)}`); } });",
  ].join("\n"), ["2 5 3 5 55", "2 1 3 4 43", "3 0 1 2 21"]));
  it("whose rows move", () => expect(messages([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const [a, b] = [...fs].sort((x, y) => y.hp - x.hp); fs.shift(); hurt(a, 3); print(`${a.id} ${b.id} ${b.hp} ${fs[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/holds the records of fs themselves/));
});

describe("a record in a field of another", () => {
  it("is the row", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const st = { boss: fs[1], turn: 0 }; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); print(`${st.boss.hp} ${st.turn}`); });",
  ].join("\n"), ["r", "r", "3 0"]));
  it("by a name for it", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const f = fs[1]; const st = { boss: f, turn: 0 }; const round = () => { for (const f of fs) hurt(f, 1); st.turn++; print(\"r\"); }; round(); round(); hurt(st.boss, 1); print(`${st.boss.hp} ${st.turn} ${fs[1].hp}`); });",
  ].join("\n"), ["r", "r", "2 2 2"]));
  it("one a function gives", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "const best = (l: F[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a));",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); const st = { best: best(fs), low: 2 }; round(); print(`${st.best.hp} ${st.low}`); });",
  ].join("\n"), ["r", "r", "r", "2 2"]));
  it("by a variable that goes on", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }, { hp: 9, id: 3 }]; let i = 1; const st = { boss: fs[i], turn: 0 }; i++; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); round(); hurt(st.boss, 1); print(`${st.boss.id} ${st.boss.hp} ${fs[1].hp}`); });",
  ].join("\n"), ["r", "r", "2 2 2"]));
  it("a record that is in no list", () => prints([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const a: F = { hp: 5, id: 1 }; const st = { who: a, n: 0 }; let k = 0; while (k < 2) { hurt(a, 1); k++; } hurt(st.who, 1); print(`${a.hp} ${st.who.hp}`); });",
  ].join("\n"), ["2 2"]));
  it("given another", () => expect(messages([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const st = { boss: fs[1], turn: 0 }; const round = () => { for (const f of fs) hurt(f, 1); st.turn++; if (st.turn === 1) st.boss = fs[0]; print(\"r\"); }; round(); round(); print(`${st.boss.hp} ${st.turn}`); });",
  ].join("\n"))[0]).toMatch(/it is given another later\. Keep its place in the list instead: boss: 1, and write fs\[st\.boss\]/));
  it("in a list whose rows move", () => expect(messages([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const st = { boss: fs[1], turn: 0 }; const round = () => { for (const f of fs) hurt(f, 1); print(\"r\"); }; round(); fs.shift(); round(); print(`${st.boss.hp} ${st.turn}`); });",
  ].join("\n"))[0]).toMatch(/a list of such records has its rows moved/));
  it("handed on", () => expect(messages([
    "interface F { hp: number; id: number }",
    "interface S { boss: F; turn: number }",
    "const tick = (s: S) => { s.boss.hp--; s.turn++; };",
    "program(() => { const fs: F[] = [{ hp: 3, id: 1 }, { hp: 5, id: 2 }]; const st: S = { boss: fs[1], turn: 0 }; for (let k = 0; k < 2; k++) tick(st); print(`${fs[1].hp} ${st.turn}`); });",
  ].join("\n"))[0]).toMatch(/st is handed on, or copied, whole/));
  it("of a let", () => expect(messages([
    "interface F { hp: number; id: number }",
    "const hurt = (f: F, n: number) => { f.hp -= n; };",
    "program(() => { let a: F = { hp: 5, id: 1 }; const st = { who: a, n: 0 }; let k = 0; while (k < 2) { hurt(a, 1); k++; } a = { hp: 1, id: 7 }; print(`${a.hp} ${st.who.hp}`); });",
  ].join("\n"))[0]).toMatch(/a may be another later/));
});

describe("a record made when the script is built, which a helper changes,", () => {
  it("in a loop, by one that gives it", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }) => { h.hp += 5; return h; };",
    "program(() => { const h = make(); let k = 0; while (k < 3) { heal(h); k++; } print(`${h.hp}`); });",
  ].join("\n"), ["25"]));
  it("under an if", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }) => { h.hp += 5; return h; };",
    "program(() => { const h = make(); let k = 0; if (k > 3) heal(h); print(`${h.hp}`); });",
  ].join("\n"), ["10"]));
  it("with a text", () => prints([
    "const make = (n: string) => { const x = { name: n, hp: 1 }; x.name += \"!\"; return x; };",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { const h = make(\"Kim\"); let k = 0; while (k < 3) { heal(h); k++; } print(`${h.name} ${h.hp}`); });",
  ].join("\n"), ["Kim! 16"]));
  it("by one that gives nothing", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { const h = make(); let k = 0; while (k < 3) { heal(h); k++; } print(`${h.hp}`); });",
  ].join("\n"), ["25"]));
  it("an instance", () => prints([
    "class H { hp = 10; }",
    "const make = () => new H();",
    "const heal = (h: H) => { h.hp += 5; };",
    "program(() => { const h = make(); let k = 0; if (k > 3) heal(h); while (k < 3) { heal(h); k++; } print(`${h.hp}`); });",
  ].join("\n"), ["25"]));
  it("in a function called twice", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { const h = make(); const round = () => { heal(h); print(\"r\"); }; round(); round(); print(`${h.hp}`); });",
  ].join("\n"), ["r", "r", "20"]));
  it("two, and a record in one", () => prints([
    "const make = (n: number) => ({ hp: n, pos: { x: n } });",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "const move = (p: { x: number }) => { p.x++; };",
    "program(() => { const a = make(1), b = make(2); let k = 0; while (k < 3) { heal(a); if (k) heal(b); move(a.pos); k++; } print(`${a.hp} ${b.hp} ${a.pos.x} ${b.pos.x}`); });",
  ].join("\n"), ["16 12 4 2"]));
  it("by a second name", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { const h = make(); const g = h; let k = 0; while (k < 3) { heal(g); k++; } print(`${h.hp} ${g.hp}`); });",
  ].join("\n"), ["25 25"]));
  it("n a loop that is written out", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }, n: number) => { h.hp += n; };",
    "program(() => { const l = make(); for (let i = 1; i < 3; i++) heal(l, i); print(`${l.hp}`); });",
  ].join("\n"), ["13"]));
  it("a list of texts in a record", () => prints([
    "const add = (l: string[], s: string) => { l.push(s); return l; };",
    "program(() => { const bag = { items: [\"axe\"] }; let k = 0; if (k > 3) add(bag.items, \"bow\"); print(bag.items.join()); });",
  ].join("\n"), ["axe"]));
  it("by a number of the program's", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }, n: number) => { h.hp += n; };",
    "program(() => { const h = make(); let k = 2; heal(h, k); heal(h, 1); print(`${h.hp}`); });",
  ].join("\n"), ["13"]));
  it("a list in a record of a list", () => prints([
    "interface M { hp: number; tags: number[] }",
    "const tag = (m: M, n: number) => { m.tags.push(n); };",
    "program(() => { let k = 0; const ms: M[] = [{ hp: 1, tags: [3] }, { hp: 2, tags: [] }]; if (k > 2) tag(ms[0], 5); while (k < 2) { tag(ms[1], 4); k++; } print(`${ms[0].tags.length} ${ms[1].tags.length}`); });",
  ].join("\n"), ["1 2"]));
});

describe("a record made outside, which a helper changes,", () => {
  it("each time, at build", () => prints([
    "const make = () => ({ hp: 10 });",
    "const heal = (h: { hp: number }) => { h.hp += 5; return h; };",
    "program(() => { const h = make(); heal(h); heal(h); print(`${h.hp}`); });",
  ].join("\n"), ["20"]));
  it("a list, at build", () => prints([
    "const FOES = [{ hp: 3 }, { hp: 5 }];",
    "const weaken = (l: { hp: number }[]) => { for (const f of l) f.hp--; };",
    "program(() => { let k = 0; weaken(FOES); while (k < 2) { print(`${FOES[0].hp}`); k++; } });",
  ].join("\n"), ["2", "2"]));
  it("handed on to another", () => prints([
    "const hero = { hp: 10 };",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { const setup = (h: { hp: number }) => { heal(h); print(\"s\"); }; setup(hero); setup(hero); print(`${hero.hp}`); });",
  ].join("\n"), ["s", "s", "20"]));
  it("once, however often it is walked", () => prints([
    "class N { constructor(public v: number, public next: N | null) {} }",
    "const hero = { hp: 10 };",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { heal(hero); let n: N | null = null; let k = 0; while (k < 3) { n = new N(k, n); k++; } heal(hero); print(`${hero.hp} ${n!.next!.v}`); });",
  ].join("\n"), ["20 1"]));
  it("in a loop", () => expect(messages([
    "const h = { hp: 10 };",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { let k = 0; while (k < 3) { heal(h); k++; } print(`${h.hp}`); });",
  ].join("\n"))[0]).toMatch(/h was made when the script was built, and a program cannot change it while the map is played: what heal\(\) does to it is done once/));
  it("out of a Map", () => expect(messages([
    "const m = new Map([[\"a\", { hp: 10 }]]);",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { const h = m.get(\"a\")!; let k = 0; while (k < 3) { heal(h); k++; } print(`${h.hp}`); });",
  ].join("\n"))[0]).toMatch(/What h is was made when the script was built/));
  it("a list of texts in one", () => expect(messages([
    "const bag = { items: [\"axe\"] }; const add = (l: string[], s: string) => { l.push(s); return l; };",
    "program(() => { let k = 0; if (k > 3) add(bag.items, \"bow\"); print(bag.items.join()); });",
  ].join("\n"))[0]).toMatch(/bag was made when the script was built/));
  it("a list, under an if", () => expect(messages([
    "const FOES = [{ hp: 3 }, { hp: 5 }];",
    "const weaken = (l: { hp: number }[]) => { for (const f of l) f.hp--; };",
    "program(() => { let k = 0; if (k > 5) weaken(FOES); print(`${FOES[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/FOES was made when the script was built/));
  it("in a loop that is written out", () => expect(messages([
    "const hero = { hp: 10 };",
    "const heal = (h: { hp: number }) => { h.hp += 5; };",
    "program(() => { heal(hero); heal(hero); print(`${hero.hp}`); for (let i = 0; i < 2; i++) heal(hero); print(`${hero.hp}`); });",
  ].join("\n"))[0]).toMatch(/hero was made when the script was built/));
});

describe("a method of an object made outside, which changes the program's list,", () => {
  it("of an object", () => prints([
    "interface T { name: string; dmg: number }",
    "const lab = { step: 3, all(l: T[]) { for (const t of l) t.dmg += this.step; } };",
    "program(() => { const ts: T[] = [{ name: \"Gun\", dmg: 4 }, { name: \"Ice\", dmg: 1 }]; lab.all(ts); let hp = 50, n = 0; while (hp > 0) { for (const t of ts) hp -= t.dmg; n++; } print(`${n} ${ts[1].dmg}`); });",
  ].join("\n"), ["5 4"]));
  it("of an instance", () => prints([
    "interface T { name: string; dmg: number }",
    "class Upgrades { constructor(private step: number) {} apply(t: T, n: number) { t.dmg += this.step * n; } }",
    "const lab = new Upgrades(3);",
    "program(() => { const ts: T[] = [{ name: \"Gun\", dmg: 4 }, { name: \"Ice\", dmg: 1 }]; lab.apply(ts[0], 2); let hp = 50, n = 0; while (hp > 0) { for (const t of ts) hp -= t.dmg; n++; } print(`${n} ${ts[0].dmg}`); });",
  ].join("\n"), ["5 10"]));
  it("of one without fields", () => prints([
    "interface T { name: string; dmg: number }",
    "class Medic { heal(t: T) { t.dmg += 2; } }",
    "const doc = new Medic();",
    "program(() => { const ts: T[] = [{ name: \"Gun\", dmg: 4 }, { name: \"Ice\", dmg: 1 }]; doc.heal(ts[0]); let hp = 50, n = 0; while (hp > 0) { for (const t of ts) hp -= t.dmg; n++; } print(`${n} ${ts[0].dmg}`); });",
  ].join("\n"), ["8 6"]));
  it("in a loop", () => expect(messages([
    "interface T { name: string; dmg: number }",
    "const lab = { step: 3, up(t: T) { t.dmg += this.step; } };",
    "program(() => { const ts: T[] = [{ name: \"Gun\", dmg: 4 }, { name: \"Ice\", dmg: 1 }]; let k = 0; while (k < 3) { lab.up(ts[0]); k++; } if (k > 5) lab.up(ts[1]); print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"))[0]).toMatch(/lab was made when the script was built, and what lab\.up\(\) is given has to be known then too.*Make lab inside the program, or make up\(\) a function of its own/));
});

describe("a list written out in the program that stays known when the script is built", () => {
  it("made by new Array(3)", () => prints([
    "interface M { hp: number; name: string }",
    "const BONUS: Record<string, number> = { a: 3, c: 5 };",
    "const reg = (l: M[]) => { for (const m of l) m.hp += BONUS[m.name] ?? 0; };",
    "program(() => { const ms: M[] = new Array(3).fill(0).map((_, i) => ({ hp: 4 + i, name: \"abc\"[i] })); reg(ms); for (const m of ms) print(`${m.name}${m.hp}`); });",
  ].join("\n"), ["a7", "b5", "c11"]));
  it("made by Array(3)", () => prints([
    "interface M { hp: number; name: string }",
    "const BONUS: Record<string, number> = { a: 3, c: 5 };",
    "const reg = (l: M[]) => { for (const m of l) m.hp += BONUS[m.name] ?? 0; };",
    "program(() => { const ms: M[] = Array(3).fill(0).map((_, i) => ({ hp: 4 + i, name: \"abc\"[i] })); reg(ms); for (const m of ms) print(`${m.name}${m.hp}`); });",
  ].join("\n"), ["a7", "b5", "c11"]));
  it("changed in a function that also prints", () => prints([
    "interface T { name: string; dmg: number }",
    "const ADD: Record<string, number> = { gun: 3, ice: 5 };",
    "const up = (t: T) => { t.dmg += ADD[t.name]; };",
    "const prep = (l: T[]) => { for (const t of l) up(t); print(\"ready\"); };",
    "program(() => { const ts: T[] = [{ name: \"gun\", dmg: 4 }, { name: \"ice\", dmg: 1 }]; prep(ts); print(`${ts[1].dmg}`); });",
  ].join("\n"), ["ready", "6"]));
  it("in a switch on something known", () => prints([
    "interface T { name: string; dmg: number }",
    "const LEVEL: number = 2;",
    "const ADD: Record<string, number> = { gun: 3, ice: 5 };",
    "const up = (t: T) => { t.dmg += ADD[t.name]; };",
    "program(() => { const ts: T[] = [{ name: \"gun\", dmg: 4 }, { name: \"ice\", dmg: 1 }]; switch (LEVEL) { case 1: up(ts[0]); break; case 2: up(ts[1]); break; } print(`${ts[1].dmg}`); });",
  ].join("\n"), ["6"]));
  it("in a try", () => prints([
    "interface T { name: string; dmg: number }",
    "const ADD: Record<string, number> = { gun: 3, ice: 5 };",
    "const up = (t: T) => { t.dmg += ADD[t.name]; };",
    "const upAll = (l: T[]) => { for (const t of l) up(t); };",
    "program(() => { const ts: T[] = [{ name: \"gun\", dmg: 4 }, { name: \"ice\", dmg: 1 }]; try { upAll(ts); } finally { print(\"ok\"); } print(`${ts[1].dmg}`); });",
  ].join("\n"), ["ok", "6"]));
  it("by a name for a row, in a function of the body", () => prints([
    "interface H { name: string; items: string[] }",
    "const give = (h: H, i: string) => { h.items.push(i); };",
    "program(() => { const party: H[] = [{ name: \"Kim\", items: [\"axe\"] }]; const h = party[0]; const setup = () => { give(h, \"bow\"); }; setup(); print(h.items.join(\"+\")); });",
  ].join("\n"), ["axe+bow"]));
  it("the function changes it in a loop of the game", () => prints([
    "interface T { name: string; dmg: number }",
    "const up = (t: T) => { t.dmg += 2; };",
    "const prep = (l: T[]) => { let k = 0; while (k < 2) { up(l[0]); k++; } if (k > 5) up(l[1]); print(\"ready\"); };",
    "program(() => { const ts: T[] = [{ name: \"gun\", dmg: 4 }, { name: \"ice\", dmg: 1 }]; prep(ts); print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["ready", "8 1"]));
  it("the function is called in a loop", () => prints([
    "interface T { name: string; dmg: number }",
    "const up = (t: T) => { t.dmg += 2; };",
    "const prep = (l: T[]) => { for (const t of l) up(t); print(\"ready\"); };",
    "program(() => { const ts: T[] = [{ name: \"gun\", dmg: 4 }, { name: \"ice\", dmg: 1 }]; let k = 0; while (k < 2) { prep(ts); k++; } print(`${ts[1].dmg}`); });",
  ].join("\n"), ["ready", "ready", "5"]));
  it("a case is left on the way", () => prints([
    "interface T { dmg: number }",
    "const LEVEL: number = 2;",
    "const up = (t: T) => { t.dmg += 2; };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; let k = 0; switch (LEVEL) { case 1: up(ts[0]); case 2: if (k < 1) break; up(ts[1]); break; default: up(ts[0]); } print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["4 1"]));
  it("the try throws", () => prints([
    "interface T { dmg: number }",
    "const up = (t: T) => { t.dmg += 2; };",
    "const chk = (n: number) => { if (n > 0) throw new Error(\"x\"); };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; let k = 1; try { chk(k); up(ts[0]); } catch (e) { up(ts[1]); } print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["4 3"]));
  it("in a finally", () => prints([
    "interface T { dmg: number }",
    "const up = (t: T) => { t.dmg += 2; };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; try { up(ts[0]); } catch (e) { up(ts[1]); } finally { up(ts[1]); } print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["6 3"]));
  it("the function returns ahead of it", () => prints([
    "interface T { name: string; dmg: number }",
    "const up = (t: T, n: number) => { t.dmg += n; };",
    "const prep = (l: T[], n: number) => { if (n > 3) return; up(l[0], 1); print(\"ready\"); };",
    "program(() => { const ts: T[] = [{ name: \"gun\", dmg: 4 }, { name: \"ice\", dmg: 1 }]; let k = 0; k += 4; prep(ts, k); print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["4 1"]));
});

describe("&&, || and ?: as a line", () => {
  it("with a constant", () => prints([
    "interface T { dmg: number }",
    "const HARD = true;",
    "const up = (t: T, n: number) => { t.dmg += n; };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; HARD && up(ts[0], 5); print(`${ts[0].dmg}`); });",
  ].join("\n"), ["9"]));
  it("one or the other", () => prints([
    "interface T { dmg: number }",
    "const HARD: boolean = false;",
    "const up = (t: T, n: number) => { t.dmg += n; };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; HARD ? up(ts[0], 5) : up(ts[1], 6); print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["4 7"]));
  it("by the program's variables", () => prints([
    "interface T { dmg: number }",
    "const up = (t: T, n: number) => { t.dmg += n; };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; let k = 0; while (k < 3) { k > 0 && up(ts[0], 5); k < 1 || up(ts[1], 1); k ? up(ts[1], 1) : up(ts[0], 2); k++; } print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["16 5"]));
  it("of each kind", () => prints([
    "interface T { dmg: number }",
    "const HARD: boolean = false;",
    "const up = (t: T) => { t.dmg += 2; return t.dmg > 3; };",
    "program(() => { const ts: T[] = [{ dmg: 4 }, { dmg: 1 }]; let k = 0; HARD || up(ts[0]); HARD && up(ts[1]); k > 0 || up(ts[1]); HARD || k > 5 || up(ts[1]); up(ts[0]) && up(ts[1]); print(`${ts[0].dmg} ${ts[1].dmg}`); });",
  ].join("\n"), ["8 7"]));
  it("that prints", () => prints([
    "program(() => { let k = 0; while (k < 3) { k === 1 && print(\"one\"); k === 2 ? print(\"two\") : k === 0 ? print(\"zero\") : (k += 0); k++; } });",
  ].join("\n"), ["zero", "one", "two"]));
});

describe("a list written out by the names of its records", () => {
  it("changed by a function that is handed a place of it, refused where the record is asked elsewhere", () => expect(messages([
    "interface F { id: number; hp: number }",
    "const make = (n: number): F => ({ id: n, hp: n });",
    "const heal = (f: F, n: number) => { f.hp += n; };",
    "program(() => { let k = 0; const a = make(1), b = make(2); const l = [a, b]; while (k < 2) { heal(l[k], 1); k++; } print(`${a.hp} ${b.hp}`); });",
  ].join("\n"))[0]).toMatch(/is in l itself in TypeScript, and here l holds a copy of it: .* changes a field of such a record\. Write the records out in the list/));
  it("changed in a for…of, refused where the record is asked elsewhere", () => expect(messages([
    "interface F { id: number; hp: number }",
    "const make = (n: number): F => ({ id: n, hp: n });",
    "const heal = (f: F, n: number) => { f.hp += n; };",
    "program(() => { let k = 0; const a = make(1), b = make(2); const l = [a, b]; while (k < 2) { for (const f of l) heal(f, 1); k++; } print(`${a.hp} ${b.hp} ${l[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/is in l itself in TypeScript, and here l holds a copy of it: .* changes a field of such a record\. Write the records out in the list/));
  it("changed where it stands, refused where the record is asked elsewhere", () => expect(messages([
    "interface F { id: number; hp: number }",
    "const make = (n: number): F => ({ id: n, hp: n });",
    "program(() => { let k = 0; const a = make(1), b = make(2); const l = [a, b]; while (k < 2) { l[k].hp += 1; k++; } print(`${a.hp} ${b.hp}`); });",
  ].join("\n"))[0]).toMatch(/is in l itself in TypeScript, and here l holds a copy of it: .* changes a field of such a record\. Write the records out in the list/));
  it("the same one twice, refused where the record is asked elsewhere", () => expect(messages([
    "interface F { id: number; hp: number }",
    "const ZERG: F = { id: 1, hp: 4 };",
    "program(() => { let k = 0; const l = [ZERG, ZERG]; while (k < 1) { l[k].hp -= 1; k++; } print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/is in l itself in TypeScript, and here l holds a copy of it: .* changes a field of such a record\. Write the records out in the list/));
  it("made again in a loop, refused where the record is asked elsewhere", () => expect(messages([
    "interface F { id: number; hp: number }",
    "const make = (n: number): F => ({ id: n, hp: n });",
    "program(() => { let k = 0; const a = make(1); while (k < 2) { const l = [a, make(2)]; l[0].hp += 1; k++; print(`${l[0].hp}`); } });",
  ].join("\n"))[0]).toMatch(/is in l itself in TypeScript, and here l holds a copy of it: .* changes a field of such a record\. Write the records out in the list/));
  it("that is pushed to", () => prints([
    "interface F { id: number; hp: number }",
    "const make = (n: number): F => ({ id: n, hp: n });",
    "program(() => { let k = 0; const a = make(1), b = make(2); const l = [a, b]; while (k < 2) { l.push({ id: 5, hp: k }); k++; } print(`${a.hp} ${l[1].hp} ${l.length}`); });",
  ].join("\n"), ["1 2 4"]));
  it("asked through the list alone", () => prints([
    "interface F { id: number; hp: number }",
    "const ZERG: F = { id: 1, hp: 4 }, HYDRA: F = { id: 2, hp: 8 };",
    "program(() => { let k = 0; const l = [ZERG, HYDRA]; while (k < 2) { l[k].hp -= 1; k++; } print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["3 7"]));
  it("which are copies", () => prints([
    "interface F { id: number; hp: number }",
    "const ZERG: F = { id: 1, hp: 4 };",
    "program(() => { let k = 0; const l = [{ ...ZERG }, { ...ZERG }]; while (k < 1) { l[k].hp -= 1; k++; } print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["3 4"]));
  it("made in the same turn of a loop", () => prints([
    "interface F { id: number; hp: number }",
    "const make = (n: number): F => ({ id: n, hp: n });",
    "program(() => { let k = 0; while (k < 2) { const a = make(1); const l = [a, make(2)]; l[k].hp += 1; k++; print(`${l[0].hp} ${l[1].hp}`); } });",
  ].join("\n"), ["2 2", "1 3"]));
});

describe("a record inside a row, kept in a field,", () => {
  it("is that record while the rows stay", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[1].pos, n: 0 }; fs[1].pos.x = 9; print(`${goal.pos.x}`); });",
  ].join("\n"), ["9"]));
  it("also where other lists have their rows moved", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "interface G { id: number }",
    "program(() => { const gs: G[] = [{ id: 1 }, { id: 2 }]; const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }, { hp: 9, pos: { x: 7 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[1].pos, n: 0 }; gs.shift(); fs[1].pos.x += 3; goal.pos.x++; print(`${goal.pos.x} ${fs[1].pos.x} ${gs[0].id}`); });",
  ].join("\n"), ["6 6 2"]));
  it("refused where the rows move", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }, { hp: 9, pos: { x: 7 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[1].pos, n: 0 }; fs.shift(); print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/^goal\.pos is a second name for a record, and the rows of fs are moved, .* pos: 1, and write fs\[goal\.pos\]\.pos\.$/));
  it("where they are turned round", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[0].pos, n: 0 }; fs.reverse(); print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/the rows of fs are moved/));
  it("where a helper takes one out", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "const drop = (l: F[]) => { l.splice(0, 1); };",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }, { hp: 9, pos: { x: 7 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[1].pos, n: 0 }; drop(fs); print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/the rows of fs are moved/));
  it("taken through names of its own", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }, { hp: 9, pos: { x: 7 } }]; let k = 0; fs[k].hp--; const f = fs[1], p = f.pos; const goal = { pos: p, n: 0 }; fs.shift(); print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/the rows of fs are moved/));
  it("where it is given another record itself", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }, { hp: 9, pos: { x: 7 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[2].pos, n: 0 }; fs[2].pos = { x: 50 }; print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/and fs\[2\]\.pos is given another \(line 2\)/));
  it("in a pattern", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; let k = 0; fs[k].hp--; const goal = { pos: fs[0].pos, n: 0 }; [fs[0].pos, fs[1].pos] = [fs[1].pos, fs[0].pos]; print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/and fs\[0\]\.pos is given another/));
  it("in a record that is in no list", () => expect(messages([
    "interface G { pos: { x: number } }",
    "program(() => { const g: G = { pos: { x: 1 } }; let k = 0; g.pos.x += k; const goal = { pos: g.pos, n: 0 }; g.pos = { x: 6 }; print(`${goal.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/and g\.pos is given another/));
});

describe("a record that map((f) => ({ ...f })) leaves in both lists", () => {
  it("is one while it is only read", () => prints([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); cp[1].hp = 50; print(`${cp[1].hp} ${fs[1].hp} ${cp[1].pos.x}`); });",
  ].join("\n"), ["50 5 2"]));
  it("whatever else is changed", () => prints([
    "interface F { hp: number; b: { x: number } }",
    "program(() => { let k = 0; const score = [0, 0], w: { n: number } = { n: 0 }; const fs: F[] = [{ hp: 3, b: { x: 1 } }, { hp: 5, b: { x: 2 } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); score[k] += 2; w.n++; cp[k].hp++; print(`${cp[0].hp} ${fs[0].hp} ${cp[1].b.x} ${score[0]} ${w.n}`); });",
  ].join("\n"), ["3 2 2 2 1"]));
  it("and each has its own where it is copied", () => prints([
    "interface F { hp: number; pos: { at: { x: number } } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { at: { x: 1 } } }, { hp: 5, pos: { at: { x: 2 } } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f, pos: { at: { ...f.pos.at } } })); fs[1].pos.at.x++; print(`${cp[1].pos.at.x} ${fs[1].pos.at.x}`); });",
  ].join("\n"), ["2 3"]));
  it("refused where a record in it is changed", () => expect(messages([
    "interface F { hp: number; pos: { at: { x: number } } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { at: { x: 1 } } }, { hp: 5, pos: { at: { x: 2 } } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); fs[1].pos.at.x++; print(`${cp[1].pos.at.x} ${fs[1].pos.at.x}`); });",
  ].join("\n"))[0]).toMatch(/^pos is the same one in both records in TypeScript, and here each has its own: fs\[1\]\.pos\.at\.x \(line 2\) changes one of them/));
  it("by a pattern", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); ({ x: cp[0].pos.x } = { x: 9 }); print(`${cp[0].pos.x} ${fs[0].pos.x}`); });",
  ].join("\n"))[0]).toMatch(/cp\[0\]\.pos\.x \(line 2\) changes one of them/));
  it("by its name in brackets", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { x: 1 } }, { hp: 5, pos: { x: 2 } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); fs[0].pos[\"x\"]++; print(`${cp[0].pos.x} ${fs[0].pos.x}`); });",
  ].join("\n"))[0]).toMatch(/fs\[0\]\.pos\["x"\] \(line 2\) changes/));
  it("by a helper", () => expect(messages([
    "interface P { at: { x: number } }",
    "interface F { hp: number; pos: P }",
    "const mv = (p: P) => { p.at.x += 4; };",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { at: { x: 1 } } }, { hp: 5, pos: { at: { x: 2 } } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); mv(cp[1].pos); print(`${cp[1].pos.at.x} ${fs[1].pos.at.x}`); });",
  ].join("\n"))[0]).toMatch(/p\.at\.x \(line 3\) changes/));
  it("in a list of it", () => expect(messages([
    "interface F { hp: number; b: { t: number[] } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, b: { t: [1, 2] } }, { hp: 5, b: { t: [3, 4] } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); fs[1].b.t[0]++; print(`${cp[1].b.t[0]} ${fs[1].b.t[0]}`); });",
  ].join("\n"))[0]).toMatch(/fs\[1\]\.b\.t\[0\] \(line 2\) changes/));
  it("in a list of it a helper is handed", () => expect(messages([
    "interface F { hp: number; b: { t: number[] } }",
    "const bump = (t: number[]) => { t[0]++; };",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, b: { t: [1, 2] } }, { hp: 5, b: { t: [3, 4] } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f })); bump(fs[1].b.t); print(`${cp[1].b.t[0]} ${fs[1].b.t[0]}`); });",
  ].join("\n"))[0]).toMatch(/t\[0\] \(line 2\) changes/));
  it("in one that is copied by half", () => expect(messages([
    "interface F { hp: number; pos: { at: { x: number } } }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 3, pos: { at: { x: 1 } } }, { hp: 5, pos: { at: { x: 2 } } }]; fs[k].hp--; const cp = fs.map((f) => ({ ...f, pos: { ...f.pos } })); fs[1].pos.at.x++; print(`${cp[1].pos.at.x} ${fs[1].pos.at.x}`); });",
  ].join("\n"))[0]).toMatch(/^at is the same one in both records .* Write a copy: at: \{ \.\.\.f\.pos\.at \}/));
});

describe("a copy a helper makes of a record that was made outside", () => {
  it("is the program's own", () => prints([
    "interface F { hp: number }",
    "const clone = (f: F): F => ({ hp: f.hp });",
    "const hurt = (f: F) => { f.hp--; };",
    "const BASE: F = { hp: 20 };",
    "program(() => { const w = clone(BASE); let k = 0; if (k < 1) hurt(w); print(`${w.hp}`); });",
  ].join("\n"), ["19"]));
  it("in a loop", () => prints([
    "interface F { hp: number }",
    "const clone = (f: F): F => ({ hp: f.hp });",
    "const hurt = (f: F) => { f.hp--; };",
    "const BASE: F = { hp: 20 };",
    "program(() => { const w = clone(BASE); let k = 0; while (k < 2) { hurt(w); k++; } print(`${w.hp}`); });",
  ].join("\n"), ["18"]));
  it("by a spread", () => prints([
    "interface F { hp: number }",
    "const clone = (f: F): F => ({ ...f });",
    "const hurt = (f: F) => { f.hp--; };",
    "const BASE: F = { hp: 20 };",
    "program(() => { const w = clone(BASE); let k = 0; while (k < 2) { hurt(w); k++; } print(`${w.hp} ${BASE.hp}`); });",
  ].join("\n"), ["18 20"]));
  it("under a name first", () => prints([
    "interface F { hp: number }",
    "const clone = (f: F): F => { const c = { ...f }; c.hp += 1; return c; };",
    "const hurt = (f: F) => { f.hp--; };",
    "const BASE: F = { hp: 20 };",
    "program(() => { const w = clone(BASE); let k = 0; if (k < 1) hurt(w); print(`${w.hp}`); });",
  ].join("\n"), ["20"]));
  it("of a row of a list", () => prints([
    "interface F { hp: number }",
    "const clone = (f: F): F => ({ hp: f.hp });",
    "const hurt = (f: F) => { f.hp--; };",
    "const FOES: F[] = [{ hp: 20 }, { hp: 9 }];",
    "program(() => { const w = clone(FOES[1]); let k = 0; while (k < 2) { hurt(w); k++; } print(`${w.hp} ${FOES[1].hp}`); });",
  ].join("\n"), ["7 9"]));
  it("handed on as it is", () => prints([
    "interface F { hp: number }",
    "const clone = (f: F): F => ({ hp: f.hp });",
    "const hurt = (f: F) => { f.hp--; };",
    "const BASE: F = { hp: 20 };",
    "program(() => { let k = 0; if (k < 1) hurt(clone(BASE)); print(`${BASE.hp}`); });",
  ].join("\n"), ["20"]));
  it("refused where the helper gives the record itself back", () => expect(messages([
    "interface F { hp: number }",
    "const same = (f: F): F => f;",
    "const hurt = (f: F) => { f.hp--; };",
    "const BASE: F = { hp: 20 };",
    "program(() => { const w = same(BASE); let k = 0; while (k < 2) { hurt(w); k++; } print(`${w.hp} ${BASE.hp}`); });",
  ].join("\n"))[0]).toMatch(/^BASE was made when the script was built, and a program cannot change it/));
  it("or a record within it", () => expect(messages([
    "interface F { hp: number; pos: { x: number } }",
    "const clone = (f: F): F => ({ ...f });",
    "const mv = (f: F) => { f.pos.x++; };",
    "const BASE: F = { hp: 20, pos: { x: 3 } };",
    "program(() => { const w = clone(BASE); let k = 0; while (k < 2) { mv(w); k++; } print(`${w.pos.x} ${BASE.pos.x}`); });",
  ].join("\n"))[0]).toMatch(/^BASE was made when the script was built/));
  it("or the best of a list", () => expect(messages([
    "interface F { hp: number }",
    "const best = (l: F[]): F => { let b = l[0]; for (const f of l) if (f.hp > b.hp) b = f; return b; };",
    "const hurt = (f: F) => { f.hp--; };",
    "const FOES: F[] = [{ hp: 20 }, { hp: 9 }];",
    "program(() => { const w = best(FOES); let k = 0; while (k < 2) { hurt(w); k++; } print(`${w.hp} ${FOES[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/^FOES was made when the script was built/));
});

describe("records with names, put into a list as it is made,", () => {
  it("are the list's, where the names are not used after", () => prints([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; const l = [a, b]; l[0].hp--; print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["8 7"]));
  it("changed in a loop", () => prints([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; const l = [a, b]; let k = 0; while (k < 2) { l[k].hp--; k++; } print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["8 6"]));
  it("one a copy, one itself", () => prints([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; const l = [{ ...a }, b]; let k = 0; l[k].hp--; print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["8 7"]));
  it("that the program had changed, in a list that grows", () => prints([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; let k = 0; a.hp += k + 2; const l = [a, b]; while (k < 2) { l[k].hp--; k++; } l.push({ hp: 4 }); print(`${l[0].hp} ${l[1].hp} ${l[2].hp}`); });",
  ].join("\n"), ["10 6 4"]));
  it("rows of another list", () => prints([
    "interface F { hp: number }",
    "program(() => { const fs: F[] = [{ hp: 9 }, { hp: 7 }]; let k = 0; fs[k].hp++; const l = [fs[1], fs[0]]; l[k].hp--; print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["6 10"]));
  it("read under two names before", () => prints([
    "interface F { hp: number }",
    "const say = (f: F) => print(`${f.hp}`);",
    "program(() => { let k = 0; const a: F = { hp: 9 }; const c = a; say(c); say(a); const n = a.hp; const l = [a, { hp: n }]; l[k].hp--; print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"), ["9", "9", "8 9"]));
  it("are read by both where nothing changes after", () => prints([
    "interface F { hp: number }",
    "program(() => { let k = 0; const a: F = { hp: 9 }; a.hp -= k + 1; const l = [a, { hp: 1 }]; print(`${l[k].hp} ${a.hp}`); });",
  ].join("\n"), ["8 8"]));
  it("refused where one is read after", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; const l = [a, b]; let k = 0; l[k].hp--; print(`${a.hp} ${l[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript, and here l holds a copy of it: l\[k\]\.hp \(line 2\) changes .* or put a copy in: \{ \.\.\.a \}\.$/));
  it("by another name of it", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; const c = a; const l = [a, b]; let k = 0; l[k].hp--; print(`${c.hp} ${l[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript/));
  it("where one is in it twice", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }; const l = [a, a]; let k = 0; l[k].hp--; print(`${l[0].hp} ${l[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript/));
  it("where the list is made again", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; let k = 0; while (k < 2) { const l = [a, b]; l[k].hp--; print(`${l[0].hp} ${l[1].hp}`); k++; } });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript/));
  it("where they were handed over", () => expect(messages([
    "interface F { hp: number }",
    "const run = (a: F, b: F) => { const l = [a, b]; let k = 0; l[k].hp--; print(`${l[0].hp} ${l[1].hp}`); };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 7 }; run(a, b); print(`${a.hp}`); });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript/));
  it("where one is the name of a row that is read after", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const fs: F[] = [{ hp: 9 }, { hp: 7 }]; let k = 0; fs[k].hp++; const a = fs[1]; const l = [a, { hp: 3 }]; l[k].hp--; print(`${l[0].hp} ${fs[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript/));
  it("where a function made them", () => expect(messages([
    "interface F { hp: number }",
    "const mk = (hp: number): F => ({ hp });",
    "program(() => { const a = mk(9), b = mk(7); const c = a; const l = [a, b]; let k = 0; l[k].hp--; print(`${c.hp} ${l[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/^a is in l itself in TypeScript/));
  it("where one is a row of the list walked", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { let k = 0; const fs: F[] = [{ hp: 9 }, { hp: 7 }]; for (const f of fs) { const l = [f, { hp: 1 }]; l[k].hp--; } print(`${fs[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/^f is in l itself in TypeScript/));
});

describe("records with names, sorted, filtered or copied into a list,", () => {
  it("sorted", () => expect(messages("const mk = (hp: number) => ({ hp }); program(() => { const a = mk(9), b = mk(3); const l = [a, b].sort((x, y) => x.hp - y.hp); l[1].hp = 1; print(`${a.hp}`); });")[0]).toMatch(/^l has a, or a record of it, itself in TypeScript, and here a copy: l\[1\]\.hp \(line 1\) changes one, .* Make the list first, const all = \[\{ … \}, \{ … \}\], take a from it \(const a = all\[0\]\), and sort or filter that\.$/));
  it("filtered, the other place in the message", () => expect(messages("const mk = (hp: number) => ({ hp }); program(() => { const a = mk(9), b = mk(3); const l = [a, b].filter((x) => x.hp < 5); l[0].hp = 1; print(`${b.hp}`); });")[0]).toMatch(/take b from it \(const b = all\[1\]\)/));
  it("as the message says, sorted", () => prints("const mk = (hp: number) => ({ hp }); program(() => { const all = [mk(9), mk(3)]; const a = all[0]; const l = all.sort((x, y) => x.hp - y.hp); l[1].hp = 1; print(`${a.hp} ${l[1].hp}`); });", ["1 1"]));
  it("as the message says, filtered", () => prints("program(() => { const all = [{ hp: 9 }, { hp: 3 }]; const a = all[0]; const l = all.filter((x) => x.hp > 4); l[0].hp = 1; print(`${a.hp} ${l[0].hp}`); });", ["1 1"]));
  it("right where only the list is asked", () => prints("const mk = (hp: number) => ({ hp }); program(() => { const a = mk(9), b = mk(3); const l = [a, b].sort((x, y) => x.hp - y.hp); l[1].hp = 1; print(`${l[0].hp} ${l[1].hp}`); });", ["3 1"]));
  it("right where nothing is changed", () => prints("const mk = (hp: number) => ({ hp }); program(() => { const a = mk(9), b = mk(3); const l = [a, b].sort((x, y) => x.hp - y.hp); print(`${l[0].hp} ${a.hp}`); });", ["3 9"]));
});

describe("a list made from one outside the program, whose rows share something with it,", () => {
  const UPG = "const UPG = [{ name: \"a\", at: { x: 1 } }, { name: \"b\", at: { x: 2 } }]; ";
  it("right where a field of its own is changed", () => prints(`${UPG}program(() => { const s = UPG.map((u) => ({ cfg: u, level: 0 })); s[0].level++; s[1].level += 2; print(\`\${s[0].cfg.name} \${s[0].level} \${s[1].level} \${UPG[1].name}\`); });`, ["a 1 2 b"]));
  it("right where such a field is changed in a function, and the other list read", () => prints(`${UPG}const nameOf = (i: number) => UPG[i].name; program(() => { const s = UPG.map((u) => ({ at: u.at, left: 2 })); let k = 0; while (k < 2) { s[k].left--; print(\`\${nameOf(k)} \${s[k].left} \${UPG[k].at.x}\`); k++; } });`, ["a 1 1", "b 1 2"]));
  it("right where another record of that type is changed", () => prints(`${UPG}program(() => { const hero = { pos: { x: 3 } }; const s = UPG.map((u) => ({ at: u.at, level: 0 })); hero.pos.x++; s[0].level++; print(\`\${s[0].at.x} \${UPG[0].at.x} \${hero.pos.x}\`); });`, ["1 1 4"]));
  it("right where the field is given another", () => prints("const SPAWN = [{ x: 1 }, { x: 5 }]; program(() => { const h = SPAWN.map((s) => ({ lives: 3, spot: s })); h[0].lives--; h[0].spot = SPAWN[1]; print(`${h[0].lives} ${h[0].spot.x} ${SPAWN[0].x}`); });", ["2 5 1"]));
  it("refused where what they share is changed, and said once", () => { const said = messages(`${UPG}program(() => { const s = UPG.map((u) => ({ ...u, level: 0 })); s[0].level++; s[0].at.x = 9; print(\`\${s[0].at.x} \${UPG[0].at.x}\`); });`); expect(said).toHaveLength(1); expect(said[0]).toMatch(/^at is the same one in both records in TypeScript, .* Write a copy: at: \{ \.\.\.u\.at \}\.$/); });
  const W = "const W = [{ n: 2, at: { x: 1 } }, { n: 1, at: { x: 5 } }]; ", flat = (copy: string) => `${W}program(() => { const s = W.flatMap((w) => Array.from({ length: w.n }, () => ({ at: w.at, done: false })))${copy}; s[0].at.x = 9; print(\`\${s[0].at.x} \${W[0].at.x}\`); });`;
  it("with what to write for a record in a row", () => expect(messages(flat(""))[0]).toMatch(/^s shares at with W in TypeScript, and here has a copy of it: s\[0\]\.at\.x \(line 1\) changes one, .* \.map\(\(x\) => \(\{ \.\.\.x, at: \{ \.\.\.x\.at \} \}\)\)\.$/));
  it("as that says", () => prints(flat(".map((x) => ({ ...x, at: { ...x.at } }))"), ["9 1"]));
});

describe("a list that a function of a function gives back,", () => {
  it("refused where a cell of one is changed", () => expect(messages("const mk = (l: number[]) => ({ get: () => l }); program(() => { const P = [1, 2]; const c = mk(P).get(); c[0] += 5; print(`${P[0]} ${c[0]}`); });")[0]).toMatch(/^c has P, or a record of it, itself in TypeScript, and here a copy: c\[0\] \(line 1\) changes one, .* Use P itself, or write a copy: \[\.\.\.P\]\.$/));
  it("refused where a cell of a row of one is changed", () => { for (const [P, c, type] of [["[[1, 2], [3, 4]]", "c[0][0]", "number[][]"], ["[[[1], [2]], [[3], [4]]]", "c[0][0][0]", "number[][][]"]]) expect(messages(`const mk = (l: ${type}) => ({ get: () => l }); program(() => { const P = ${P}; const c = mk(P).get(); ${c} += 5; print(\`\${${c.replace("c", "P")}}\`); });`)).toEqual([expect.stringContaining(`and here a copy: ${c} (line 1) changes one, and the other keeps what it had. Use P itself.`)]); });
  it("refused where one is made longer, and the other's length asked", () => expect(messages("const mk = (l: number[]) => ({ get: () => l }); program(() => { const P = [1, 2]; const c = mk(P).get(); c.push(5); print(`${P.length} ${c.length}`); });")[0]).toMatch(/^c has P, .* here a copy: c\.push\(5\) \(line 1\)/));
  it("a copy, as the message says", () => prints("program(() => { const P = [1, 2]; const c = [...P]; c.push(5); print(`${P.length} ${c.length}`); });", ["2 3"]));
  it("right where a cell is changed and the other's length asked", () => prints("const mk = (l: number[]) => ({ get: () => l }); program(() => { const P = [1, 2]; const c = mk(P).get(); c[0] = 5; print(`${P.length} ${c[0]}`); });", ["2 5"]));
  it("right where both are only read", () => prints("const mk = (l: number[]) => ({ get: () => l }); program(() => { const P = [1, 2]; const c = mk(P).get(); print(`${P[0]} ${c[1]}`); });", ["1 2"]));
});

describe("a spread of a record that holds a record, a list or a pair", () => {
  const start = (pos: string, at: (n: number) => string, live = "fs[k].hp++; ") => `interface F { hp: number; pos: ${pos} } const clone = (f: F): F => ({ ...f }); const move = (f: F) => { f.hp--; };\nprogram(() => { let k = 0; const fs: F[] = [{ hp: 1, pos: ${at(2)} }, { hp: 5, pos: ${at(4)} }]; ${live}`;
  const kinds = { record: ["{ x: number }", (n: number) => `{ x: ${n} }`, ".pos.x"], pair: ["[number, number]", (n: number) => `[${n}, 1]`, ".pos[0]"], list: ["number[]", (n: number) => `[${n}, 1]`, ".pos[0]"] } as const;
  const no = /^pos is the same one in both records in TypeScript, and here each has its own: .* changes one of them\. Write a copy: pos: [[{] ?\.\.\..*\.pos ?[\]}]\.$/;
  for (const [kind, [type, at, x]] of Object.entries(kinds)) {
    for (const [name, made, of] of [
      ["map()", "const c = fs.map((f) => ({ ...f }));", "c[0]"], ["a function that copies", "const c = clone(fs[0]);", "c"], ["map() of that function", "const c = fs.map(clone);", "c[0]"],
      ["a name", "const c = { ...fs[0] };", "c"], ["a list written out", "const c: F[] = [{ ...fs[0] }];", "c[0]"], ["push()", "const c: F[] = []; c.push({ ...fs[0] });", "c[0]"],
    ] as const) it(`is refused where the ${kind} is changed after, in the first or in the copy: ${name}`, () => {
      for (const live of ["", "fs[k].hp++; "]) for (const who of ["fs[k]", of]) expect(messages(`${start(type, at, live)}${made} ${who}${x} += 3; print(\`\${fs[0]${x}} \${${of}${x}}\`); });`).some((m) => no.test(m) || (!live && /which \{ \.\.\. \} does not copy/.test(m))), `${live}${who}`).toBe(true);
    });
    it(`is a copy where the ${kind} is given whole, or its row goes elsewhere`, async () => {
      await prints(`${start(type, at)}const c = { ...fs[0] }; fs[0].pos = ${at(8)}; print(\`\${fs[0]${x}} \${c${x}}\`); });`, ["8 2"]);
      await prints(`${start(type, at)}const c = clone(fs[0]); fs.shift(); print(\`\${fs[0]${x}} \${c${x}}\`); });`, ["4 2"]);
      await prints(`${start(type, at)}const c = { ...fs[0] }; fs.sort((a, b) => b.hp - a.hp); print(\`\${fs[0]${x}} \${c${x}}\`); });`, ["4 2"]);
    });
  }
  it("is refused where what it is handed to, or the function it is made in, changes it", () => {
    const { record: [type, at] } = kinds;
    expect(messages(`${start(type, at)}const show = (f: F) => { f.pos.x++; print(\`\${f.pos.x}\`); }; show({ ...fs[0] }); print(\`\${fs[0].pos.x}\`); });`)[0]).toMatch(no);
    expect(messages(`${start(type, at)}const g = (f: F) => { const c = { ...f }; f.pos.x++; print(\`\${c.pos.x}\`); }; g(fs[0]); g(fs[1]); });`)[0]).toMatch(no);
  });
  it("goes on where it has a copy of its own, or is not changed", async () => {
    const { record: [type, at] } = kinds;
    await prints(`${start(type, at)}const c = { ...fs[0], pos: { ...fs[0].pos } }; c.pos.x += 3; fs[0].hp = 9; print(\`\${fs[0].pos.x} \${c.pos.x} \${c.hp}\`); });`, ["2 5 2"]);
    await prints(`${start(type, at)}const c = fs.map((f) => ({ ...f })); for (const f of c) move(f); print(\`\${fs[0].hp} \${c[0].hp} \${c[1].pos.x}\`); });`, ["2 1 4"]);
  });
});

describe("a helper called several times on what was made outside", () => {
  const top = "const heal = (h: { hp: number }, n: number) => { h.hp += n; }; const T = { a: { hp: 10 }, b: { hp: 1 } }; const M = new Map([[\"a\", { hp: 10 }], [\"b\", { hp: 1 }]]); const L = [{ hp: 10 }, { hp: 1 }]; const EASY: boolean = false, HARD: boolean = true, LV: number = 2; class U { constructor(public hp: number) {} } const u = new U(5); const raise = (x: U) => { x.hp += 3; };\n";
  const no = /was made when the script was built, and a program cannot change it while the map is played: what heal\(\) does to it is done once/;
  const both = "print(`${T.a.hp} ${T.b.hp}`);";
  for (const [name, helpers, does, want] of [
    ["by a key", "const give = (who: string, n: number) => { heal(M.get(who)!, n); };", "give(\"a\", 2); give(\"b\", 3); print(`${M.get(\"a\")!.hp} ${M.get(\"b\")!.hp}`);", ["12 4"]],
    ["the same one, asked in between", "const give = (who: string, n: number) => { heal(M.get(who)!, n); };", "give(\"a\", 2); print(`${M.get(\"a\")!.hp}`); give(\"a\", 2); print(`${M.get(\"a\")!.hp}`);", ["12", "14"]],
    ["with nothing handed over", "const go = () => heal(T.a, 2);", `go(); go(); ${both}`, ["14 1"]],
    ["a row of a list", "const go = (i: number) => heal(L[i], 2);", "go(0); go(1); go(0); print(`${L[0].hp} ${L[1].hp}`);", ["14 3"]],
    ["an instance", "const go = () => { raise(u); };", "go(); go(); print(`${u.hp}`);", ["11"]],
    ["all of a record's", "const go = (n: number) => { for (const t of Object.values(T)) heal(t, n); };", `go(1); go(2); ${both}`, ["13 4"]],
    ["two helpers deep", "const go = (n: number) => { heal(T.a, n); }; const all = (n: number) => { go(n); heal(T.b, n); };", `all(2); all(3); go(5); ${both}`, ["20 6"]],
    ["in a loop over what the script knows", "const go = (n: number) => { heal(T.a, n); };", `for (const n of [1, 2]) go(n); go(4); ${both}`, ["17 1"]],
    ["one that prints too", "const go = (n: number) => { heal(T.a, n); print(\"x\"); };", `go(1); go(2); ${both}`, ["x", "x", "13 1"]],
    ["after a return the script knows", "const go = (n: number) => { if (EASY) return; heal(T.a, n); };", `go(1); go(2); ${both}`, ["13 1"]],
    ["after one that is always come to", "const go = (n: number) => { if (!EASY) return; heal(T.a, n); };", `go(1); go(2); ${both}`, ["10 1"]],
    ["in a switch the script knows", "const go = () => { switch (LV) { case 1: heal(T.a, 1); break; case 2: heal(T.a, 20); break; default: heal(T.b, 5); } };", `go(); go(); ${both}`, ["50 1"]],
    ["on a side of a ?: the script knows", "const go = () => { HARD ? heal(T.a, 5) : heal(T.b, 7); };", `go(); go(); ${both}`, ["20 1"]],
  ] as const) it(`is right: ${name}`, () => prints(`${top}${helpers}\nprogram(() => { ${does} });`, [...want]));
  for (const [name, helpers, does] of [
    ["perhaps not", "const go = (n: number) => { heal(T.a, n); };", "let k = 0; go(1); if (k > 0) go(2);"],
    ["in a loop of the game", "const go = (n: number) => { heal(T.a, n); };", "go(1); for (let i = 0; i < 2; i++) go(2);"],
    ["after a return the game knows", "", "let k = 0; const go = (n: number) => { if (k > 0) return; k++; heal(T.a, n); }; go(1); go(2);"],
    ["one place for both calls", "const go = () => { heal(T.a, 2); print(\"x\"); };", "go(); go();"],
    ["one that needs nothing of what is handed over", "const go = (n: number) => { heal(T.a, 2); print(`${n}`); };", "go(1); go(2);"],
    ["asked for by a helper in between", "const go = (n: number) => { heal(T.a, n); }; const show = () => { print(`${T.a.hp}`); };", "go(1); show(); go(1); show();"],
    ["a turn that needs nothing of the loop", "const go = (n: number) => { heal(T.a, n); };", "go(1); for (const _ of [1, 2]) go(3);"],
  ] as const) it(`is refused: ${name}`, () => expect(messages(`${top}${helpers}\nprogram(() => { ${does} ${both} });`)[0]).toMatch(no));
});

describe("what a function gives that was made outside, `heal(pick(0), 3)`,", () => {
  const top = (pick: string) => `interface H { hp: number }\nconst heal = (h: H, n: number) => { h.hp += n; };\nconst M = new Map([["a", { hp: 10 }], ["b", { hp: 1 }]]);\n${pick}\n`;
  const end = "print(`${M.get(\"a\")!.hp} ${M.get(\"b\")!.hp}`);";
  const picks = { "by a test": "const pick = (i: number) => (i > 0 ? M.get(\"b\")! : M.get(\"a\")!);", "by return": "function pick(i: number): H { if (i > 0) return M.get(\"b\")!; return M.get(\"a\")!; }", "through another": "const get = (k: string) => M.get(k)!; const pick = (i: number) => get(i > 0 ? \"b\" : \"a\");" };
  for (const [name, pick] of Object.entries(picks)) {
    it(`is refused where the change is made again: ${name}`, () => expect(messages(`${top(pick)}program(() => { let k = 0; while (k < 2) { heal(pick(0), 3); k++; } ${end} });`)[0]).toMatch(/^M was made when the script was built/));
    it(`and right where it is made once: ${name}`, async () => expect(await three(`${top(pick)}program(() => { heal(pick(0), 3); heal(pick(1), 2); ${end} });`)).toEqual({ js: ["13 3"], sim: ["13 3"], map: ["13 3"], faults: [] }));
  }
});

describe("a record with a pair in it, in a list beside one written out", () => {
  it("is the same record, though the pair goes by the type of a list there", () => expect(messages("interface U { n: number; at: [number, number] } program(() => { const P: U[] = [{ n: 2, at: [7, 7] }, { n: 4, at: [3, 6] }]; const l = [P[0], { n: 6, at: [4, 2] }]; for (const u of l) u.at[0]++; print(`${P[0].at[0]} ${l[0].at[0]}`); });")[0]).toMatch(/^P\[0\] is in l itself in TypeScript, and here l holds a copy of it: u\.at\[0\] \(line 1\) changes a field of such a record\./));
});

describe("records that have not all the same fields, in a list whose type is not written,", () => {
  const H = "const heal = (m: { hp: number }, n: number) => { m.hp += n; };";
  const L = "const one = { hp: 9, armor: 1 }; const ms = [one, { hp: 2 }]; let k = 0;";
  const show = "print(`${ms[0].hp} ${ms[1].hp}`);";
  it("filter(), changed by a helper under an if", () => prints(`${H} program(() => { ${L} if (k < 3) for (const m of ms.filter((q) => q.hp > 4)) heal(m, 1); ${show} });`, ["10 2"]));
  it("filter(), in a loop", () => prints(`${H} program(() => { ${L} while (k < 2) { for (const m of ms.filter((q) => q.hp > 4)) heal(m, 1); k++; } ${show} });`, ["11 2"]));
  it("filter(), changed where it stands", () => prints(`program(() => { ${L} if (k < 3) for (const m of ms.filter((q) => q.hp > 4)) m.hp++; ${show} });`, ["10 2"]));
  it("slice(), and a filtered list with a name", () => prints(`${H} program(() => { ${L} if (k < 3) { const big = ms.filter((q) => q.hp > 4); for (const m of big) heal(m, 1); for (const m of ms.slice(0, 1)) heal(m, 2); } ${show} });`, ["12 2"]));
  it("and the record's own name asked after that is refused", async () => expect((await messages(`${H} program(() => { ${L} if (k < 3) for (const m of ms.filter((q) => q.hp > 4)) heal(m, 1); print(\`\${one.hp}\`); });`))[0]).toMatch(/one is in ms itself/));
  it("the helper under an if that does not hold", () => prints(`${H} program(() => { ${L} if (k > 3) for (const m of ms.filter((q) => q.hp > 4)) heal(m, 1); ${show} });`, ["9 2"]));
});

describe("a list made by map() with a table's records under another field name", () => {
  it("is refused where a helper changes the table's", () => expect(messages("interface Hero { name: string; hp: number } const HEROES: Hero[] = [{ name: \"Jim\", hp: 40 }, { name: \"Sarah\", hp: 30 }]; const hurt = (h: Hero, n: number) => { h.hp -= n; }; program(() => { const slots = HEROES.map((hero) => ({ hero, kills: 0 })); hurt(HEROES[0], 5); slots[0].kills++; print(`${slots[0].hero.name} ${slots[0].hero.hp} ${slots[0].kills}`); });")[0]).toMatch(/^slots shares hero with HEROES in TypeScript, and here has a copy of it: /));
  it("or its record in a record", () => expect(messages("const UPG = [{ n: 5, at: { x: 1 } }, { n: 7, at: { x: 2 } }]; const go = (h: { x: number }) => { h.x++; }; program(() => { const s = UPG.map((u) => ({ p: u.at, level: 0 })); go(UPG[0].at); s[0].level++; print(`${s[0].p.x} ${s[0].level}`); });")[0]).toMatch(/ in TypeScript, and here has a copy of it: /));
  it("or by a name", () => expect(messages("const foes = [{ n: 5, hp: 7 }, { n: 7, hp: 7 }]; const hurt = (h: { hp: number }, n: number) => { h.hp -= n; }; program(() => { const s = foes.map((u) => ({ f: u, k: 4 })); const f = foes[1]; hurt(f, 2); s[1].k++; print(`${s[1].f.hp} ${s[1].k}`); });")[0]).toMatch(/ in TypeScript, and here has a copy of it: /));
  it("or where it is made longer after", () => expect(messages("const foes = [{ n: 5, hp: 7 }, { n: 7, hp: 7 }]; const hurt = (h: { hp: number }, n: number) => { h.hp -= n; }; program(() => { const s = foes.map((u) => ({ f: u, k: 4 })); hurt(foes[0], 2); s.push({ f: { n: 1, hp: 1 }, k: 0 }); print(`${s[0].f.hp} ${s.length}`); });")[0]).toMatch(/ in TypeScript, and here has a copy of it: /));
  it("or sorted", () => expect(messages("const foes = [{ n: 5, hp: 7 }, { n: 7, hp: 7 }]; const hurt = (h: { hp: number }, n: number) => { h.hp -= n; }; program(() => { const s = foes.map((u) => ({ f: u, k: 4 })).sort((a, b) => a.f.n - b.f.n); hurt(foes[0], 2); s[0].k++; print(`${s[0].f.hp} ${s[0].k}`); });")[0]).toMatch(/ in TypeScript, and here has a copy of it: /));
  it("right as the message says", () => prints("interface Hero { name: string; hp: number } const HEROES: Hero[] = [{ name: \"Jim\", hp: 40 }, { name: \"Sarah\", hp: 30 }]; const hurt = (h: Hero, n: number) => { h.hp -= n; }; program(() => { const slots = HEROES.map((hero) => ({ hero, kills: 0 })).map((x) => ({ ...x, hero: { ...x.hero } })); hurt(HEROES[0], 5); slots[0].kills++; print(`${slots[0].hero.name} ${slots[0].hero.hp} ${slots[0].kills}`); });", ["Jim 40 1"]));
  it("right where another record of that type is changed", () => prints("const T = [{ n: 1, a: { x: 1 } }, { n: 2, a: { x: 2 } }]; program(() => { const me = { at: { x: 5 } }; const s = T.map((u) => ({ q: u.a, level: 0 })); me.at.x++; s[0].level++; print(`${s[0].q.x} ${me.at.x}`); });", ["1 6"]));
  it("right where only the list's own fields are", () => prints("const HEROES = [{ name: \"Jim\", hp: 40 }, { name: \"Sarah\", hp: 30 }]; program(() => { const slots = HEROES.map((hero) => ({ hero, kills: 0 })); slots[0].kills++; for (const h of HEROES) print(h.name); print(`${slots[0].hero.hp} ${slots[0].kills}`); });", ["Jim", "Sarah", "40 1"]));
  it("refused with instances, the table told to be made inside", () => expect(messages("class P { constructor(public x: number, public y: number) {} go() { this.x++; } } const A = [{ n: 1, p: new P(1, 2) }, { n: 2, p: new P(3, 4) }]; const go = (p: { x: number }) => { p.x++; }; program(() => { const s = A.map((a) => ({ p: a.p, k: 0 })); go(A[0].p); s[0].k++; print(`${s[0].p.x}`); });")[0]).toMatch(/Make A inside the program, and put copies in the list, with this after it: \.map\(/));
  it("right as that says", () => prints("class P { constructor(public x: number, public y: number) {} go() { this.x++; } } const go = (p: { x: number }) => { p.x++; }; program(() => { const A = [{ n: 1, p: new P(1, 2) }, { n: 2, p: new P(3, 4) }]; const s = A.map((a) => ({ p: a.p, k: 0 })).map((x) => ({ ...x, p: new P(x.p.x, x.p.y) })); go(A[0].p); s[0].k++; print(`${s[0].p.x} ${A[0].p.x}`); });", ["1 2"]));
});
