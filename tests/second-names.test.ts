/**
 * A second name for a record or an instance, made from the first (`const t = s`), and one a task, an event or a catch goes on
 * with, after the record left its list: it is the same record still.
 */
import { describe, expect, it } from "vitest";
import { messages, three } from "./allThree";

const prints = async (src: string, want: string[]) => expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });

describe("a name made from a name, after the record left its list", () => {
  it("a const", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const s = q[1]; const t = s; q.pop(); t.hp = 9; print(`${t.hp} ${s.hp}`); });", ["9 9"]));
  it("a let", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const s = q[1]; let t = s; q.pop(); t.hp = 9; print(`${t.hp} ${s.hp}`); });", ["9 9"]));
  it("of a for\u2026of", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }, { id: 4, hp: 8 }]; for (const f of q) { const me = f; if (f.id === 3) { q.splice(2, 1); me.hp = 1; f.hp += 1; print(`${me.hp} ${f.hp}`); break; } } });", ["2 2"]));
  it("of an instance", () => prints("class F { constructor(public id: number, public hp: number) {} hurt(n: number) { this.hp -= n; } } program(() => { const q: F[] = [new F(1, 5), new F(2, 6)]; const s = q[1]; const t = s; q.pop(); t.hp = 9; t.hurt(1); print(`${t.hp} ${s.hp}`); });", ["8 8"]));
  it("of a parameter", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const die = (f: F) => { const target = f; q.splice(q.findIndex((x) => x.id === f.id), 1); target.hp = 20; f.hp++; print(`${target.hp} ${f.hp}`); }; const a = q[0]; die(a); print(`${a.hp} ${q.length}`); die(q[0]); });", ["21 21", "21 1", "21 21"]));
  it("of a record in it", () => prints("interface F { id: number; p: { x: number } } program(() => { const q: F[] = [{ id: 1, p: { x: 5 } }, { id: 2, p: { x: 6 } }]; const s = q[0], t = q[0], p = s.p; q.shift(); t.p.x = 10; print(`${p.x} ${s.p.x}`); });", ["10 10"]));
  it("of a record in that, written through each", () => prints("interface F { id: number; p: { x: number; y: number } } program(() => { const q: F[] = [{ id: 1, p: { x: 5, y: 1 } }, { id: 2, p: { x: 6, y: 2 } }]; const s = q[0], pos = s.p, again = pos; q.shift(); pos.x = 10; again.y = 7; s.p.x++; print(`${pos.x} ${s.p.x} ${again.x} ${pos.y} ${s.p.y} ${again.y}`); });", ["11 11 11 7 7 7"]));
  it("names of names, moved twice", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const a = q[1], b = a, c = b; q.shift(); c.hp++; print(`${a.hp} ${q[0].hp}`); q.shift(); a.hp++; b.hp++; c.hp++; print(`${a.hp} ${b.hp} ${c.hp} ${q[0].hp} ${q.length}`); });", ["7 7", "10 10 10 7 1"]));
  it("taken apart", () => prints("interface F { id: number; hp: number; p: { x: number } } program(() => { const q: F[] = [{ id: 1, hp: 3, p: { x: 5 } }, { id: 2, hp: 4, p: { x: 6 } }]; const s = q[0]; q.shift(); const { hp, p } = s; p.x += 10; s.hp = 20; print(`${hp} ${p.x} ${s.p.x} ${s.hp} ${q[0].p.x}`); const show = ({ id, p: { x } }: F) => { print(`${id} ${x}`); }; show(s); const { p: { x }, ...rest } = s; print(`${x} ${rest.id} ${rest.hp}`); });", ["3 15 15 20 6", "1 15", "15 1 20"]));
  it("taken apart, a record in it", () => prints("interface F { id: number; hp: number; p: { x: number } } program(() => { const q: F[] = [{ id: 1, hp: 3, p: { x: 5 } }, { id: 2, hp: 4, p: { x: 6 } }]; const s = q[0]; const f = ({ p, id }: F) => { q.shift(); p.x = 10; print(`${p.x} ${id}`); }; f(s); print(`${s.p.x} ${q[0].p.x}`); });", ["10 1", "10 6"]));
  it("of one found", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 2 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const v = q.find((x) => x.id === 2); if (v) { q.splice(1, 1); const a = v; print(`${a.id} ${a.hp} ${v.hp}`); } });", ["2 6 6"]));
  it("of one from the end", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 2 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const v = q.at(-1); if (v) { q.pop(); const a = v; print(`${a.id} ${a.hp} ${v.hp}`); } });", ["3 7 7"]));
  it("of one found, written through each", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 2 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const v = q.find((x) => x.id === 2); if (v) { q.splice(1, 1); const a = v; a.hp = 30; v.id = 9; print(`${a.id} ${a.hp} ${v.id} ${v.hp}`); if (a) print(\"is\"); } });", ["9 30 9 30", "is"]));
  it("of one that is not there", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 2 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; let k = 5; k++; const v = q.find((x) => x.id === k); const a = v; q.shift(); print(`${a ? \"is\" : \"none\"} ${a?.hp ?? -1} ${v?.hp ?? -2}`); if (v) print(`${v.hp}`); });", ["none -1 -2"]));
  it("given a whole record in it", () => prints("interface F { id: number; hp: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, hp: 2, pos: { x: 1 } }, { id: 2, hp: 6, pos: { x: 2 } }, { id: 3, hp: 7, pos: { x: 3 } }]; const v = q.find((x) => x.id === 2); if (v) { q.splice(1, 1); v.pos = { x: 9 }; print(`${v.pos.x} ${q[1].pos.x}`); v.pos.x++; print(`${v.pos.x}`); } });", ["9 3", "10"]));
  it("a let of one found", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 2 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const v = q.at(0); if (v) { q.shift(); let a = v; a.hp += 5; print(`${a.id} ${a.hp} ${v.hp}`); } });", ["1 7 7"]));
});

describe("a task that goes on with a record that left its list", () => {
  it("writes it", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const boss = q[1]; q.pop(); start(async () => { await nextFrame(); boss.hp = 50; }); await nextFrame(); await nextFrame(); print(`${boss.hp}`); });", ["50"]));
  it("waits for it, taken out later", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const boss = q[0]; start(async () => { while (boss.hp > 0) await nextFrame(); print(`dead ${boss.id}`); }); await nextFrame(); q.shift(); await nextFrame(); boss.hp = 0; await nextFrame(); await nextFrame(); print(`${boss.hp} ${q[0].hp}`); });", ["dead 1", "0 6"]));
  it("has two names for an instance", () => prints("class F { constructor(public id: number, public hp: number) {} } program(async () => { const q: F[] = [new F(1, 5), new F(2, 6)]; const boss = q[1], b2 = q[1]; q.pop(); start(async () => { await nextFrame(); boss.hp = 50; }); await nextFrame(); await nextFrame(); print(`${boss.hp} ${b2.hp}`); });", ["50 50"]));
  it("has two names for a record", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const boss = q[1], b2 = q[1]; q.pop(); start(async () => { await nextFrame(); boss.hp = 50; }); await nextFrame(); await nextFrame(); print(`${boss.hp} ${b2.hp}`); });", ["50 50"]));
  it("is a function with a name", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const boss = q[0]; const burn = async () => { await nextFrame(); await nextFrame(); boss.hp -= 2; print(`b ${boss.id} ${boss.hp}`); }; start(burn()); await nextFrame(); q.shift(); await nextFrame(); await nextFrame(); await nextFrame(); print(`${boss.hp} ${q[0].hp}`); });", ["b 1 3", "3 6"]));
  it("only reads it", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const boss = q[1]; q.pop(); start(async () => { await nextFrame(); print(`${boss.hp}`); }); await nextFrame(); await nextFrame(); });", ["6"]));
  it("one for each turn of a loop", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; for (let i = 0; i < 2; i++) { const boss = q[0]; q.shift(); start(async () => { await nextFrame(); boss.hp += 50; print(`${boss.id} ${boss.hp}`); }); } await nextFrame(); await nextFrame(); await nextFrame(); });", ["1 55", "2 56"]));
  it("one after another in a loop: awaited, or an instance; not where the rows may move while it runs", async () => {
    const waves = (made: string, rows: string, run: string, type = "") => `${type}interface F { id: number; hp: number } program(async () => { const q${made} = [${rows}]; while (q.length > 0) { const boss = q[0]; ${run} q.shift(); } });`;
    const RECORDS = "{ id: 1, hp: 2 }, { id: 2, hp: 3 }, { id: 3, hp: 1 }", task = "start(async () => { while (boss.hp > 0) { boss.hp -= 1; await nextFrame(); } print(`${boss.id} dead`); });", SOME = " for (let k = 0; k < 6; k++) await nextFrame();";
    await prints(waves(": F[]", RECORDS, `await ${task}`), ["1 dead", "2 dead", "3 dead"]);
    await prints(waves("", "new B(1, 2), new B(2, 3), new B(3, 1)", task + SOME, "class B { constructor(public id: number, public hp: number) {} } "), ["1 dead", "2 dead", "3 dead"]);
    expect(messages(waves(": F[]", RECORDS, task + SOME))).toEqual(["The task is handed boss, a record of q, and q.shift() on line 1 may move the records while the task runs: it would go on with another. Make the records instances of a class, which a task keeps."]);
  });
  it("in a loop written out", () => prints("interface F { id: number; hp: number } program(async () => { const q: F[] = [{ id: 1, hp: 2 }, { id: 2, hp: 3 }, { id: 3, hp: 1 }]; for (const n of [1, 2]) { const boss = q[0]; start(async () => { boss.hp -= n; await nextFrame(); print(`${boss.id} ${boss.hp}`); }); await nextFrame(); await nextFrame(); await nextFrame(); q.shift(); } });", ["1 1", "2 1"]));
});

describe("a record that left its list in a try", () => {
  it("is itself in the catch after a throw", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const a = q[0]; try { q.shift(); a.hp = 9; throw new Error(\"x\"); } catch { print(`${a.hp}`); } });", ["9"]));
  it("under a second name too", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const a = q[0], b = q[0]; try { q.shift(); a.hp = 9; throw new Error(\"x\"); } catch { print(`${b.hp}`); } });", ["9"]));
  it("and in a finally after a break", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; for (let i = 0; i < 2; i++) { const a = q[0]; try { q.shift(); break; } finally { a.hp = 9; print(`${a.hp}`); } } print(`${q[0].hp}`); });", ["9", "6"]));
  it("taken out in a function that throws", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const boom = () => { q.shift(); throw new Error(\"x\"); }; const a = q[0]; try { boom(); } catch { a.hp++; print(`${a.hp} ${q[0].hp}`); } finally { a.hp++; } print(`${a.hp}`); });", ["6 6", "7"]));
  it("and by the finally", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }]; const a = q[0]; let i = 0; while (i < 3) { i++; try { if (i === 2) break; } finally { if (i === 2) q.shift(); } } a.hp++; print(`${a.hp} ${q[0].hp}`); });", ["6 6"]));
});

describe("a record found or taken out, under a second name", () => {
  it("found again by find()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.find((f) => f.id === 2); if (v) { const w = v; hit(w); print(`${v.hp} ${q[1].hp}`); } });", ["7 7"]));
  it("found by a function, and changed after", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.find((f) => f.id === 2); if (v) { const w = v; hit(v); print(`${w.hp}`); } });", ["7"]));
  it("by at()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.at(-1); if (v) { const w = v; hit(v); print(`${w.hp}`); } });", ["8"]));
  it("taken out by shift()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.shift(); if (v) { const w = v; hit(w); print(`${v.hp}`); } });", ["6"]));
  it("taken out by pop() and handed to a function", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.pop()!; const f = (a: F) => { const b = a; hit(b); print(`${a.hp}`); }; f(v); });", ["8"]));
  it("in a loop", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const v = q.find((f) => f.id === 2); if (v) { const w = v; for (const f of q) f.hp++; print(`${w.hp}`); } });", ["7"]));
  it("a record in it", () => prints("interface F { id: number; hp: number; p: { x: number } } program(() => { const q: F[] = [{ id: 1, hp: 5, p: { x: 10 } }, { id: 2, hp: 6, p: { x: 20 } }, { id: 3, hp: 7, p: { x: 30 } }]; const v = q.shift(); if (v) { const p = v.p; const w = v; p.x += 2; print(`${w.p.x}`); } });", ["12"]));
  it("by findLast(), in a let", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.findLast((f) => f.id < 3); if (v) { let w = v; hit(w); q[1].hp += 10; print(`${v.hp} ${w.hp} ${q[1].hp}`); } });", ["17 17 17"]));
  it("taken out, and the list moves on", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.shift(); if (v) { const w = v; q.push({ id: 9, hp: 9 }); hit(w); q.shift(); hit(v); print(`${v.hp} ${w.hp} ${q.length}`); } });", ["7 7 2"]));
  it("that may be missing", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; const hit = (f: F) => { f.hp++; }; const v = q.find((f) => f.id === 7); const w = v; const u = q.find((f) => f.id === 3); const z = u; print(`${w ? 1 : 0} ${z ? z.hp : 0} ${w === undefined}`); if (z) hit(z); if (u) print(`${u.hp} ${w?.hp ?? 4}`); });", ["0 7 true","8 4"]));
  it("found in a list written out", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 6 }, { id: 3, hp: 7 }]; let i = 0; while (i < 3) { const v = q.find((f) => f.id === i + 1); if (!v) break; const w = v; w.hp = i; v.hp += 10; i++; print(`${w.hp} ${q[i - 1].hp}`); } });", ["10 10","11 11","12 12"]));
});

describe("a record in a record, taken apart after its list moved", () => {
  it("of a for…of, taken out before", () => prints("interface F { id: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, pos: { x: 10 } }, { id: 2, pos: { x: 20 } }, { id: 3, pos: { x: 30 } }]; for (const f of q) { if (f.id === 2) q.pop(); const { pos } = f; pos.x += 5; } print(q.map((f) => f.pos.x).join(\" \")); });", ["15 25"]));
  it("of a name, written after", () => prints("interface F { id: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, pos: { x: 10 } }, { id: 2, pos: { x: 20 } }, { id: 3, pos: { x: 30 } }]; const boss = q[0]; q.pop(); const { pos } = boss; pos.x = 99; print(`${boss.pos.x} ${q[0].pos.x}`); });", ["99 99"]));
  it("by a parameter", () => prints("interface F { id: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, pos: { x: 10 } }, { id: 2, pos: { x: 20 } }, { id: 3, pos: { x: 30 } }]; const move = ({ pos }: F) => { pos.x += 5; }; const boss = q[0]; q.pop(); move(boss); print(`${boss.pos.x}`); });", ["15"]));
  it("read after the record was written", () => prints("interface F { id: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, pos: { x: 10 } }, { id: 2, pos: { x: 20 } }, { id: 3, pos: { x: 30 } }]; const boss = q[0]; q.pop(); const { pos } = boss; boss.pos.x = 9; print(`${pos.x}`); });", ["9"]));
  it("of a name that may be nothing", () => prints("interface F { id: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, pos: { x: 10 } }, { id: 2, pos: { x: 20 } }, { id: 3, pos: { x: 30 } }]; const boss = q[0]; if (q.length > 5) q.pop(); const { pos } = boss; pos.x = 99; print(`${boss.pos.x} ${q[0].pos.x}`); });", ["99 99"]));
  it("and the list moved after", () => prints("interface F { id: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, pos: { x: 10 } }, { id: 2, pos: { x: 20 } }, { id: 3, pos: { x: 30 } }]; const boss = q[1]; q.pop(); const { pos, id } = boss; q.shift(); pos.x = 99; print(`${boss.pos.x} ${q[0].pos.x} ${id}`); q.shift(); pos.x++; print(`${boss.pos.x} ${pos.x} ${id}`); });", ["99 99 2","100 100 2"]));
  it("by a list's pattern, a rest and an assignment", () => prints("interface F { id: number; hp: number; pos: { x: number } } program(() => { const q: F[] = [{ id: 1, hp: 4, pos: { x: 10 } }, { id: 2, hp: 5, pos: { x: 20 } }, { id: 3, hp: 6, pos: { x: 30 } }]; const a = q[0], b = q[1]; q.shift(); const [c, d] = [a, b]; c.hp = 1; d.pos.x = 7; print(`${a.hp} ${b.pos.x} ${q[0].pos.x}`); const { id, ...rest } = b; rest.pos.x = 99; print(`${b.pos.x} ${id}`); let n = 0, m = 0; ({ hp: n, pos: { x: m } } = a); print(`${n} ${m}`); [{ hp: n }, { hp: m }] = [b, a]; print(`${n} ${m}`); });", ["1 7 7","99 2","1 10","5 1"]));
});

describe("a field written to what a call gives", () => {
  it("a function that takes it out", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const take = (f: F) => { q.pop(); return f; }; const t = q[2]; take(t).hp = 8; print(`${t.hp}`); });", ["8"]));
  it("one that takes it out when it is dead", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const hit = (a: F, n: number) => { a.hp -= n; if (a.hp <= 0) q.splice(q.findIndex((f) => f.id === a.id), 1); return a; }; const t = q[2]; hit(t, 5).hp = 0; print(`${t.hp} ${q.length}`); });", ["0 2"]));
  it("one that gives a name from outside it", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const t = q[2]; const drop = () => { q.pop(); return t; }; drop().hp = 0; print(`${t.hp} ${q.length}`); });", ["0 2"]));
  it("a field of a record in it", () => prints("interface F { id: number; p: { x: number } } program(() => { const q: F[] = [{ id: 1, p: { x: 5 } }, { id: 2, p: { x: 6 } }, { id: 3, p: { x: 7 } }]; const t = q[2]; const f = () => { q.pop(); return t; }; f().p.x = 8; print(`${t.p.x} ${q.length}`); });", ["8 2"]));
  it("read", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const take = (f: F) => { q.pop(); return f; }; const t = q[2]; print(`${take(t).hp}`); });", ["2"]));
  it("read by a pattern", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const t = q[2]; const f = () => { q.pop(); return t; }; const { hp } = f(); print(`${hp}`); });", ["2"]));
  it("added to, the call made once", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const take = (f: F) => { q.pop(); return f; }; const t = q[2]; take(t).hp += 8; const n = 1 + take(t).hp; print(`${t.hp} ${q.length} ${n}`); if (take(t).hp > 3) print(\"y\"); take(t).hp++; print(`${t.hp} ${q.length}`); });", ["10 1 11","y","11 0"]));
});

describe("a name given a record that left its list", () => {
  it("a name", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; let last: F | null = null; const boss = q[1]; q.splice(1, 1); last = boss; print(`${last.id} ${last.hp}`); });", ["2 3"]));
  it("the last of a loop", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; let last: F | undefined; for (let i = q.length - 1; i >= 0; i--) { const f = q[i]; if (f.hp < 4) { q.splice(i, 1); last = f; } } if (last) print(`${last.id} ${last.hp}`); });", ["2 3"]));
  it("after pop()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; let last: F | null = null; const boss = q[2]; q.pop(); last = boss; if (last) print(`${last.id} ${last.hp}`); });", ["3 2"]));
  it("after shift()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; let last: F | undefined; const boss = q[0]; q.shift(); last = boss; if (last) print(`${last.id} ${last.hp}`); });", ["1 5"]));
  it("where the name is made", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const boss = q[0]; q.shift(); let last: F | undefined = boss; print(`${last?.id} ${last?.hp}`); if (q.length > 7) last = undefined; if (last) print(`${last.id}`); });", ["1 5","1"]));
});

describe("rows taken out by a pattern, which then change places", () => {
  it("by an assignment", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const [a, b] = q; [q[0], q[1]] = [q[1], q[0]]; print(`${a.id} ${b.id}`); });", ["1 2"]));
  it("by sort()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const [a, b] = q; q.sort((x, y) => x.hp - y.hp); print(`${a.id} ${b.id}`); });", ["1 2"]));
  it("by shift() and splice()", () => prints("interface F { id: number; hp: number } program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }, { id: 3, hp: 2 }]; const [a, b, c] = q; q.shift(); q.splice(1, 1); a.hp = 1; b.hp++; print(`${a.id} ${a.hp} ${b.id} ${b.hp} ${c.id} ${c.hp} ${q[0].hp}`); });", ["1 1 2 4 3 2 4"]));
});

describe("a let that names one record and then another", () => {
  it("is the row it is given, changed by a helper", () => prints([
    "interface F { hp: number }",
    "const hurt = (f: F) => { f.hp--; };",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; const x = fs[0], y = fs[1]; let w = x; hurt(w); w = y; hurt(w); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["2 4"]));
  it("and the row where only the list is changed", () => prints([
    "interface F { hp: number }",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; let k = 0; fs[k].hp++; const x = fs[0]; let w = x; fs[0].hp--; print(`${w.hp}`); w = fs[1]; print(`${w.hp}`); });",
  ].join("\n"), ["3", "5"]));
  it("through a function that gives back what it was handed", () => prints([
    "interface F { id: number; hp: number }",
    "const same = (a: F) => a;",
    "program(() => { const q: F[] = [{ id: 1, hp: 8 }, { id: 2, hp: 5 }]; const boss = q[0]; let target = boss; if (boss.hp > 7) target = q[1]; const t = same(target); t.hp += 3; print(`${q[0].hp} ${q[1].hp}`); });",
  ].join("\n"), ["8 8"]));
  it("written to right there", () => prints([
    "interface F { id: number; hp: number }",
    "const same = (a: F) => a;",
    "program(() => { const q: F[] = [{ id: 1, hp: 8 }, { id: 2, hp: 5 }]; const boss = q[0]; let target = boss; if (boss.hp > 7) target = q[1]; same(target).hp += 2; print(`${q[0].hp} ${q[1].hp}`); });",
  ].join("\n"), ["8 7"]));
  it("in a loop over the list", () => prints([
    "interface F { id: number; hp: number }",
    "const same = (a: F) => a;",
    "program(() => { const q: F[] = [{ id: 1, hp: 8 }, { id: 2, hp: 5 }]; for (const f of q) { let t = f; if (f.id === 1) t = q[1]; same(t).hp += 3; } print(`${q[0].hp} ${q[1].hp}`); });",
  ].join("\n"), ["8 11"]));
  it("by its name in brackets, given a row that has a name", () => prints([
    "interface F { id: number; hp: number }",
    "program(() => { const q: F[] = [{ id: 1, hp: 8 }, { id: 2, hp: 5 }]; const boss = q[0], add = q[1]; let target = boss; if (boss.hp > 7) target = add; target.hp += 2; target[\"hp\"]++; print(`${q[0].hp} ${q[1].hp} ${target.id}`); });",
  ].join("\n"), ["8 8 2"]));
  it("given a row that a helper took out of the list", () => prints([
    "interface F { hp: number }",
    "program(() => { const fs: F[] = [{ hp: 9 }, { hp: 5 }, { hp: 4 }]; const take = (i: number) => { const v = fs[i]; fs.splice(i, 1); return v; }; let k = 0; let cur = fs[k]; cur = take(0); cur[\"hp\"]--; print(`${cur.hp} ${fs.length}`); });",
  ].join("\n"), ["8 2"]));
  it("keeps a copy where the first is not read again", () => prints([
    "interface F { hp: number }",
    "const hurt = (f: F) => { f.hp--; };",
    "program(() => { let a: F = { hp: 9 }, b: F = { hp: 17 }; let who = a; hurt(who); print(`${who.hp}`); who = b; print(`${who.hp}`); });",
  ].join("\n"), ["8", "17"]));
  it("and where another is changed", () => prints([
    "interface F { hp: number }",
    "interface S { who: F; n: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; const st: S = { who: a, n: 0 }; let w = st.who; b.hp--; st.n++; print(`${w.hp}`); w = b; print(`${w.hp} ${st.n}`); });",
  ].join("\n"), ["9", "16 1"]));
  it("refused where a pattern changes it", () => expect(messages([
    "interface F { hp: number }",
    "const swap = (a: F, b: F) => { [a.hp, b.hp] = [b.hp, a.hp]; };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }, c: F = { hp: 4 }; let who = a; swap(who, c); who = b; print(`${a.hp} ${c.hp} ${who.hp}`); });",
  ].join("\n"))[0]).toMatch(/^who would be a second name for the same record as a, .*: swap\(who, c\) \(line 3\) changes one of them/));
  it("or a pattern written there", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; let who = a; [who.hp] = [3]; who = b; print(`${a.hp} ${who.hp}`); });",
  ].join("\n"))[0]).toMatch(/^who would be a second name for the same record/));
  it("or what a function gives back is changed", () => expect(messages([
    "interface F { hp: number }",
    "const hurt = (f: F) => { f.hp--; };",
    "const same = (f: F) => { print(\"turn\"); return f; };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; let who = a; hurt(same(who)); who = b; hurt(same(who)); print(`${a.hp} ${b.hp}`); });",
  ].join("\n"))[0]).toMatch(/hurt\(same\(who\)\) \(line 4\) changes one of them/));
  it("or the record a field had", () => expect(messages([
    "interface F { hp: number }",
    "const hurt = (f: F) => { f.hp--; };",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; const st = { who: a, n: 0 }; let w = st.who; hurt(a); print(`${w.hp}`); w = b; print(`${w.hp}`); });",
  ].join("\n"))[0]).toMatch(/^w would be a second name for the same record as st\.who, .*: hurt\(a\) \(line 3\) changes/));
  it("or by that field", () => expect(messages([
    "interface F { hp: number }",
    "interface S { who: F; n: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; const st: S = { who: a, n: 0 }; let w = st.who; st.who.hp--; print(`${w.hp}`); w = b; print(`${w.hp} ${st.n}`); });",
  ].join("\n"))[0]).toMatch(/st\.who\.hp-- \(line 3\) changes one of them/));
  it("or by another name of the first", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const a: F = { hp: 9 }, b: F = { hp: 17 }; const c = a; let w = a; c.hp--; print(`${w.hp}`); w = b; print(`${w.hp}`); });",
  ].join("\n"))[0]).toMatch(/c\.hp-- \(line 2\) changes one of them/));
  it("or a row by a number of the program's", () => expect(messages([
    "interface F { hp: number }",
    "const hurt = (f: F) => { f.hp--; };",
    "program(() => { const a: F = { hp: 7 }; const cs: F[] = [{ hp: 7 }, { hp: 5 }]; let k = 0; let w = a; w = cs[k]; hurt(w); print(`${cs[0].hp}`); });",
  ].join("\n"))[0]).toMatch(/^w would be a second name for the same record as cs\[k\]/));
  it("or a record in no list after a row", () => expect(messages([
    "interface F { id: number; hp: number }",
    "program(() => { const q: F[] = [{ id: 1, hp: 8 }, { id: 2, hp: 5 }], l: F = { id: 3, hp: 1 }; const boss = q[0]; let target = boss; if (boss.hp > 7) target = l; target.hp += 2; print(`${q[0].hp} ${l.hp}`); });",
  ].join("\n"))[0]).toMatch(/^This is a row of q, and can be given another row of it/));
  it("or its list is moved under it", () => expect(messages([
    "interface F { id: number; hp: number }",
    "program(() => { const q: F[] = [{ id: 1, hp: 8 }, { id: 2, hp: 5 }, { id: 3, hp: 6 }]; const boss = q[1]; let target = boss; target.hp++; q.shift(); target.hp += 2; print(`${q[0].hp} ${boss.hp} ${target.id}`); target = q[1]; target.hp--; print(`${q[1].hp}`); });",
  ].join("\n"))[0]).toMatch(/^target would be a second name for the same record/));
});

describe("a name for the record in a field, which is given another,", () => {
  it("refused where it is asked for after", () => expect(messages("program(() => { const t = { cur: { hp: 3 } }; const c = t.cur; t.cur = { hp: 7 }; print(`${c.hp} ${t.cur.hp}`); });")[0]).toMatch(/^c is the record that was in t\.cur, and t\.cur has been given another by now \(line 1: t\.cur = /));
  it("a copy, as the message says", () => prints("program(() => { const t = { cur: { hp: 3 } }; const c = { ...t.cur }; t.cur = { hp: 7 }; print(`${c.hp} ${t.cur.hp}`); });", ["3 7"]));
  it("by a method", () => expect(messages("class Q { cur = { hp: 3 }; next() { this.cur = { hp: 7 }; } } program(() => { const t = new Q(); const c = t.cur; t.next(); print(`${c.hp}`); });")[0]).toMatch(/^c is the record that was in t\.cur, and t\.cur has been given another by now \(line 1: this\.cur = /));
  it("given by a function", () => expect(messages("const cur = (t: { cur: { hp: number } }) => t.cur; program(() => { const t = { cur: { hp: 3 } }; const c = cur(t); t.cur = { hp: 7 }; print(`${c.hp}`); });")[0]).toMatch(/^c is the record cur\(t\) gave, and there is another in its place by now/));
  it("that copied, as the message says", () => prints("const cur = (t: { cur: { hp: number } }) => t.cur; program(() => { const t = { cur: { hp: 3 } }; const c = { ...cur(t) }; t.cur = { hp: 7 }; print(`${c.hp}`); });", ["3"]));
  it("the record around it given whole", () => expect(messages("program(() => { let t = { cur: { hp: 3 } }; const c = t.cur; t = { cur: { hp: 7 } }; print(`${c.hp}`); });")[0]).toMatch(/^c is the record that was in t\.cur, and t\.cur has been given another by now \(line 1: t = /));
  it("handed on beside its owner", () => expect(messages("const show = (c: { hp: number }, t: { cur: { hp: number } }) => { t.cur = { hp: 7 }; print(`${c.hp}`); }; program(() => { const t = { cur: { hp: 3 } }; const c = t.cur; show(c, t); });")[0]).toMatch(/^c is the record that was in t\.cur, and t\.cur has been given another by now \(line 1: t\.cur = /));
  it("while the program waits", () => expect(messages("program(async () => { const t = { cur: { hp: 3 } }; const c = t.cur; start(async () => { await nextFrame(); t.cur = { hp: 7 }; }); await nextFrame(); await nextFrame(); await nextFrame(); print(`${c.hp}`); });")[0]).toMatch(/^c is the record that was in t\.cur, and t\.cur has been given another by now \(line 1: t\.cur = /));
  it("two fields that change places by one name", () => expect(messages("program(() => { const t = { a: { hp: 3 }, b: { hp: 5 } }; const x = t.a; t.a = t.b; t.b = x; print(`${t.a.hp} ${t.b.hp}`); });")[0]).toMatch(/^x is the record that was in t\.a, and t\.a has been given another by now \(line 1: t\.a = /));
  it("and by a copy", () => prints("program(() => { const t = { a: { hp: 3 }, b: { hp: 5 } }; const x = { ...t.a }; t.a = t.b; t.b = x; t.a.hp = 7; print(`${t.a.hp} ${t.b.hp}`); });", ["7 3"]));
  it("right where it is not asked for after", () => prints("program(() => { const t = { p: { x: 1 } }; for (let i = 0; i < 3; i++) { const p = t.p; t.p = { x: p.x + 1 }; } print(`${t.p.x}`); });", ["4"]));
  it("right where the same one is put back", () => prints("program(() => { const t = { cur: { hp: 3 } }; const c = t.cur; t.cur = c; c.hp++; print(`${c.hp} ${t.cur.hp}`); });", ["4 4"]));
  it("right for a field that is carried over", () => prints("program(() => { const m = { pos: { x: 1, y: 2 } }; const p = m.pos; m.pos = { x: p.x + 1, y: p.y }; print(`${m.pos.x} ${p.y}`); });", ["2 2"]));
  it("and not once that is given something itself", () => expect(messages("program(() => { const m = { pos: { x: 1, y: 2 } }; const p = m.pos; m.pos = { x: p.x + 1, y: p.y }; m.pos.y = 9; print(`${m.pos.x} ${p.y}`); });")[0]).toMatch(/^p is the record that was in m\.pos, and m\.pos has been given another by now \(line 1: m\.pos = /));
  it("right where another's field is given one", () => prints("class Q { cur = { hp: 3 }; } program(() => { const t = new Q(), u = new Q(); const c = t.cur; u.cur = { hp: 7 }; print(`${c.hp} ${u.cur.hp}`); });", ["3 7"]));
});

describe("a record given to a field by its name,", () => {
  it("refused where one of the two is changed and the other asked", () => expect(messages("program(() => { const a = { hp: 3 }; const t = { cur: { hp: 5 } }; t.cur = a; a.hp = 9; print(`${t.cur.hp}`); });")[0]).toMatch(/^t\.cur would be a second name for the same record as a, and here it is a copy: a\.hp = 9 \(line 1\) changes one of them, .* Copy the fields where a copy is meant \(\{ \.\.\.a \}\), or keep one name\.$/));
  it("a copy, as the message says", () => prints("program(() => { const a = { hp: 3 }; const t = { cur: { hp: 5 } }; t.cur = { ...a }; a.hp = 9; print(`${t.cur.hp}`); });", ["3"]));
  it("by a method", () => expect(messages("class U { pos = { x: 0 }; set(p: { x: number }) { this.pos = p; } } program(() => { const p = { x: 1 }; const u = new U(); u.set(p); p.x = 5; print(`${u.pos.x}`); });")[0]).toMatch(/^this\.pos would be a second name for the same record as p/));
  it("by a constructor", () => expect(messages("class U { pos = { x: 0 }; constructor(p: { x: number }) { this.pos = p; } } program(() => { const p = { x: 1 }; const u = new U(p); p.x = 5; print(`${u.pos.x}`); });")[0]).toMatch(/^this\.pos would be a second name for the same record as p/));
  it("one made outside", () => expect(messages("const START = { x: 3 }; program(() => { const m = { pos: { x: 1 } }; for (let i = 0; i < 2; i++) { m.pos = START; m.pos.x += 1; print(`${m.pos.x}`); } });")[0]).toMatch(/^m\.pos would be a second name for the same record as START/));
  it("that copied, as the message says", () => prints("const START = { x: 3 }; program(() => { const m = { pos: { x: 1 } }; for (let i = 0; i < 2; i++) { m.pos = { ...START }; m.pos.x += 1; print(`${m.pos.x}`); } });", ["4", "4"]));
  it("a row, changed while the program waits", () => expect(messages("program(async () => { const fs = [{ hp: 1 }, { hp: 2 }]; const t = { cur: { hp: 5 } }; t.cur = fs[1]; start(async () => { await nextFrame(); fs[1].hp = 9; }); await nextFrame(); await nextFrame(); await nextFrame(); print(`${t.cur.hp}`); });")[0]).toMatch(/^t\.cur would be a second name for the same record as fs\[1\]/));
  it("right where nothing is changed after", () => prints("program(() => { const a = { hp: 3 }; const t = { cur: { hp: 5 } }; a.hp = 9; t.cur = a; print(`${t.cur.hp} ${a.hp}`); });", ["9 9"]));
  it("right where another row is", () => prints("program(() => { const fs = [{ hp: 1 }, { hp: 2 }]; const t = { cur: { hp: 5 } }; t.cur = fs[1]; fs[0].hp = 9; print(`${t.cur.hp} ${fs[0].hp}`); });", ["2 9"]));
  it("right where the other is not asked for", () => prints("program(() => { const a = { hp: 3 }; const t = { cur: { hp: 5 } }; t.cur = a; t.cur.hp = 9; print(`${t.cur.hp}`); });", ["9"]));
  it("right where the field has another by then", () => prints("program(() => { const a = { hp: 3 }; const t = { cur: { hp: 5 } }; t.cur = a; t.cur = { hp: 8 }; a.hp = 9; print(`${t.cur.hp} ${a.hp}`); });", ["8 9"]));
  it("right for one made in each turn", () => prints("class U { pos = { x: 0 }; set(p: { x: number }) { this.pos = p; } } program(() => { const u = new U(); for (let i = 0; i < 3; i++) { const q = { x: i }; q.x += 1; u.set(q); u.pos.x += 1; } print(`${u.pos.x}`); });", ["4"]));
  it("right for two instances, each with its own", () => prints("class U { pos = { x: 0 }; set(p: { x: number }) { this.pos = p; } } program(() => { const p = { x: 1 }, q = { x: 2 }; const u = new U(), w = new U(); u.set(p); w.set(q); p.x = 5; print(`${w.pos.x} ${p.x}`); });", ["2 5"]));
});

describe("a row given to a field in a loop", () => {
  const FOES = "interface F { id: number; hp: number; pos: { x: number }; last: { x: number } } program(() => { const fs: F[] = [{ id: 1, hp: 5, pos: { x: 1 }, last: { x: 0 } }, { id: 2, hp: 3, pos: { x: 5 }, last: { x: 0 } }, { id: 3, hp: 9, pos: { x: 7 }, last: { x: 0 } }]; const g = { w: { id: 0, hp: 99 }, n: 0 }; ";
  it.each([["for…of", "for (const f of fs) { f.hp--; if (f.hp < g.w.hp) g.w = f; }"], ["forEach()", "fs.forEach((f) => { f.hp--; if (f.hp < g.w.hp) g.w = f; });"], ["by its place", "for (let i = 0; i < fs.length; i++) { fs[i].hp--; if (fs[i].hp < g.w.hp) g.w = fs[i]; }"],
    ["by a name for that", "for (let i = 0; i < fs.length; i++) { const f = fs[i]; f.hp--; if (f.hp < g.w.hp) g.w = f; }"], ["changed by a helper", "const hit = (x: { hp: number }) => { x.hp--; }; for (const f of fs) { hit(f); if (f.hp < g.w.hp) g.w = f; }"],
    ["in a function", "const one = (i: number) => { fs[i].hp--; if (fs[i].hp < g.w.hp) g.w = fs[i]; }; for (let i = 0; i < 3; i++) one(i);"]])("is another than the row of the next turn: %s", (_, loop) => prints(`${FOES}${loop} print(\`\${g.w.id} \${g.w.hp}\`); });`, ["2 2"]));
  it("and so is what is in it", () => prints(`${FOES}for (const f of fs) { f.pos.x++; f.last = f.pos; print(\`\${f.last.x}\`); } });`, ["2", "6", "8"]));
  const risk = (body: string) => expect(messages(`${FOES}${body} });`)[0]).toMatch(/^(g\.w|f\.last|f\.pos) would be a second name for the same record as /);
  it.each([
    ["a second walk", "for (let t = 0; t < 2; t++) for (const f of fs) { f.hp--; if (f.hp < g.w.hp) g.w = f; } print(`${g.w.hp}`);"],
    ["the next time round", "for (let t = 0; t < 2; t++) for (const f of fs) { f.pos.x++; print(`${f.last.x}`); f.last = f.pos; }"],
    ["the row before", "for (let i = 1; i < 3; i++) { fs[i - 1].hp--; print(`${g.w.hp}`); g.w = fs[i]; }"],
    ["a turn done again", "for (let i = 0; i < 3; i++) { fs[i].hp--; print(`${g.w.hp}`); g.w = fs[i]; if (g.n === 0) { g.n = 1; i--; } }"],
    ["a list that is moved", "for (const f of fs) { f.hp--; print(`${g.w.hp}`); g.w = f; if (g.n < 2) { g.n++; fs.unshift({ id: 9, hp: 9, pos: { x: 0 }, last: { x: 0 } }); } }"],
    ["changed after the loop", "for (const f of fs) if (f.hp < g.w.hp) g.w = f; fs[1].hp = 50; print(`${g.w.hp}`);"],
    ["one given to every row", "const S = { x: 1 }; for (const f of fs) f.pos = S; fs[0].pos.x = 3; print(`${fs[1].pos.x}`);"],
  ])("refused: %s", (_, body) => risk(body));
  it("nor in a list that has one twice", () => expect(messages("program(() => { const a = { hp: 5 }; const fs = [{ hp: 7 }]; fs.push(a); fs.push(a); const g = { w: { hp: 99 } }; for (const f of fs) { f.hp--; print(`${g.w.hp}`); g.w = f; } });").join("\n")).toMatch(/second name for the same record as f/));
});

describe("a row given to a field, and taken out of its list,", () => {
  const Q = "program(() => { const q = [{ n: 1, left: 2 }, { n: 2, left: 5 }, { n: 3, left: 1 }], g = { job: { n: 0, left: 0 } }; ", END = " });";
  it.each([["shift()", "g.job = q[0]; q.shift();", "1 1 5"], ["splice()", "g.job = q[1]; q.splice(1, 1);", "2 4 2"], ["pop()", "g.job = q[q.length - 1]; q.pop();", "3 0 2"], ["by its place", "const i = q.findIndex((x) => x.n === 2); g.job = q[i]; q.splice(i, 1);", "2 4 2"],
    ["in a function", "const take = (i: number) => { g.job = q[i]; q.splice(i, 1); }; take(1);", "2 4 2"]])("is the field's alone: %s", (_, take, want) => prints(`${Q}${take} g.job.left--; print(\`\${g.job.n} \${g.job.left} \${q[0].left}\`);${END}`, [want]));
  it("one after another", () => prints(`${Q}for (let i = 0; i < 4; i++) { if (g.job.left === 0 && q.length) { g.job = q[0]; q.shift(); } if (g.job.left > 0) { g.job.left--; print(\`\${g.job.n} \${g.job.left}\`); } }${END}`, ["1 1", "1 0", "2 4", "2 3"]));
  const drifts = (body: string) => expect(messages(`${Q}${body}${END}`)[0]).toMatch(/^g\.job would be a second name for the same record as /);
  it.each([
    ["another is taken out, and the row goes to its place", "g.job = q[1]; q.shift(); g.job.left--; print(`${q[0].left}`);"],
    ["one is put before it", "g.job = q[0]; q.unshift({ n: 9, left: 9 }); g.job.left--; print(`${q[1].left}`);"],
    ["it is taken out only sometimes", "const c = q[1].left > 3; g.job = q[0]; if (c) q.shift(); g.job.left--; print(`${q[0].left}`);"],
    ["it goes back in", "g.job = q[0]; q.push(q.shift()!); g.job.left--; let k = 2; k += g.job.n - 1; print(`${q[k].left}`);"],
    ["it has a name still", "g.job = q[0]; const r = q.shift()!; r.left--; print(`${g.job.left}`);"],
    ["it had another name before", "const f = q[0], h = q[0]; g.job = f; q.shift(); h.left--; print(`${g.job.left}`);"],
    ["the row was changed first", "g.job = q[0]; q[0].left = 7; q.shift(); print(`${g.job.left}`);"],
    ["it is given by the name it was taken out with", "const r = q.shift()!; g.job = r; g.job.left--; print(`${r.left}`);"],
  ])("refused where %s", (_, body) => drifts(body));
  it("refused where a task may move the rows in between", () => expect(messages("program(async () => { const q = [{ n: 1, left: 2 }, { n: 2, left: 5 }], g = { job: { n: 0, left: 0 } }; start(async () => { await nextFrame(); q.unshift({ n: 9, left: 9 }); }); g.job = q[0]; await nextFrame(); await nextFrame(); await nextFrame(); q.shift(); g.job.left--; print(`${g.job.left} ${q[0].left}`); });")[0]).toMatch(/^g\.job would be a second name/));
});

describe("a name for the instance that was in a field", () => {
  const VEC = "class Vec { constructor(public x: number, public y: number) {} add(v: Vec) { return new Vec(this.x + v.x, this.y + v.y); } } ", ball = (old: string) => `${VEC}class Ball { pos = new Vec(0, 0); vel = new Vec(2, 3); tick() { const old = ${old}; this.pos = this.pos.add(this.vel); if (this.pos.x > 5) this.pos = old; } } program(() => { const b = new Ball(); let k = 0; while (k < 4) { b.tick(); k++; } print(\`\${b.pos.x},\${b.pos.y}\`); });`;
  it("is refused with the new one to make", () => expect(messages(ball("this.pos"))[0]).toMatch(/^old is the record that was in this\.pos, .* Take a new one with the same values first, new Vec\(this\.pos\.x, this\.pos\.y\), and use that here\.$/));
  it("as that says", () => prints(ball("new Vec(this.pos.x, this.pos.y)"), ["4,6"]));
  const own = (before: string, x: string) => `class Vec { constructor(private x: number, public y: number) {} up() { return new Vec(this.x, this.y + 1); } } program(() => { const m = { pos: new Vec(1, 2) }; const was = m.pos; ${before}m.pos = m.pos.up(); print(\`\${${x}} \${m.pos.y}\`); });`;
  it("with a field of its own, by what is asked of it", () => expect(messages(own("", "was.y"))[0]).toMatch(/Take what you need of it before that line, each by a name of its own \(const y = was\.y;\), and use those here\.$/));
  it("as that says, too", () => prints(own("const y = was.y; ", "y"), ["2 3"]));
});

describe("a second name for what a function is handed", () => {
  const HURT = "interface F { id: number; hp: number } const hurt = (c: { hp: number }, n: number) => { c.hp -= n; }; ";
  it("is that one, in a function called many times", () => prints(`${HURT}const swing = (f: F) => { const t = f; hurt(t, 2); if (t.hp <= 0) print(\`dead \${t.id}\`); }; program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }]; for (let k = 0; k < 2; k++) for (const f of q) swing(f); print(\`\${q[0].hp} \${q[1].hp}\`); });`, ["dead 2", "1 -1"]));
  it("found in a list of the program's", () => prints(`${HURT}program(() => { const q: F[] = [{ id: 1, hp: 5 }, { id: 2, hp: 3 }]; const hit = (id: number) => { const found = q.find((x) => x.id === id); if (!found) return; const t = found; hurt(t, 1); print(\`\${t.hp}\`); }; hit(2); hit(1); hit(2); });`, ["2", "4", "1"]));
  const BOSS = "class U { constructor(public hp: number) {} } const BOSS = new U(40); const hurt = (c: { hp: number }, n: number) => { c.hp -= n; }; ";
  it("refused for an instance made outside, changed by it in a loop", () => expect(messages(`${BOSS}program(() => { let k = 0; while (k < 2) { k++; const t = BOSS; const u = t; hurt(u, 1); print(\`\${u.hp}\`); } print(\`\${BOSS.hp}\`); });`)[0]).toMatch(/^BOSS was made when the script was built, .* Make BOSS inside the program\.$/));
  it("right where the program comes to that once", () => prints(`${BOSS}program(() => { const t = BOSS; hurt(t, 1); print(\`\${t.hp} \${BOSS.hp}\`); });`, ["39 39"]));
  it("refused where it was made outside", () => expect(messages(`${HURT}const BOSS: F = { id: 1, hp: 9 }; const swing = (f: F) => { const t = f; hurt(t, 2); }; program(() => { const me: F = { id: 2, hp: 9 }; let k = 0; while (k < 2) { swing(BOSS); swing(me); k++; } print(\`\${BOSS.hp} \${me.hp}\`); });`).join("\n")).toMatch(/made when the script was built/));
  const put = (who: string) => `${HURT}program(() => { const a: F = { id: 1, hp: 4 }; const rows = [{ who: ${who} }, { who: { id: 2, hp: 7 } }]; const hit = (r: { who: F }) => { const t = r.who; hurt(t, 1); print(\`\${t.hp}\`); }; hit(rows[0]); hit(rows[1]); print(\`\${a.hp}\`); });`;
  it("refused where it is put in another as it is, with what to write", () => expect(messages(put("a"))[0]).toMatch(/^t is a second name for r\.who, and a is put in another record or list as it is, .* Put a copy in there: \{ \.\.\.a \}\.$/));
  it("as that says", () => prints(put("{ ...a }"), ["3", "6", "4"]));
});

describe("a row that left its list, by a field's name in brackets", () => {
  it("is what it left with", () => prints([
    "interface F { hp: number; n: string }",
    "program(() => { const fs: F[] = [{ hp: 9, n: \"a\" }, { hp: 5, n: \"b\" }]; let k = 0; const c = fs[k]; fs.splice(0, 1); c[\"hp\"] -= 2; print(`${c[\"hp\"]} ${c.hp} ${c[\"n\"]} ${fs[0].hp}`); });",
  ].join("\n"), ["7 7 a 5"]));
});

describe("a row that a function took out of its list and gives", () => {
  it("is what it was, and so is the next", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; const a = take(0); const b = take(0); print(`${a.hp} ${b.hp} ${q.length}`); });",
  ].join("\n"), ["1 2 1"]));
  it("when the list is made shorter after", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; const a = take(0); q.pop(); print(`${a.hp} ${q.length}`); });",
  ].join("\n"), ["1 1"]));
  it("by its length", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; const a = take(0); q.length = 1; print(`${a.hp} ${q.length}`); });",
  ].join("\n"), ["1 1"]));
  it("one in each turn", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; let s = 0; while (q.length > 0) { const a = take(0); s = s * 10 + a.hp; } print(`${s}`); });",
  ].join("\n"), ["123"]));
  it("or two", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }, { hp: 4 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; let s = 0; while (q.length > 1) { const a = take(0); const b = take(0); s = s * 100 + a.hp * 10 + b.hp; } print(`${s}`); });",
  ].join("\n"), ["1234"]));
  it("and can be changed, and handed on", () => prints([
    "interface F { hp: number; n: string }",
    "const hurt = (f: F) => { f.hp -= 1; };",
    "program(() => { const q: F[] = [{ hp: 1, n: \"a\" }, { hp: 2, n: \"b\" }, { hp: 3, n: \"c\" }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; const a = take(1), b = take(1); a.hp += 10; hurt(b); q.unshift({ hp: 7, n: \"z\" }); hurt(a); print(`${a.hp} ${a.n} ${b.hp} ${b.n} ${q[1].hp} ${q.length}`); });",
  ].join("\n"), ["11 b 2 c 1 2"]));
  it("or is still in the list, where the function left it there", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; let k = 0; const take = (i: number, out: boolean): F => { const v = q[i]; if (out) q.splice(i, 1); return v; }; const a = take(1, k > 0); q.shift(); a.hp += 5; print(`${a.hp} ${q[0].hp}`); const b = take(0, k < 1); q.shift(); print(`${b.hp} ${a.hp} ${q.length}`); });",
  ].join("\n"), ["7 7", "7 7 0"]));
  it("through a function that gives what another took out", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; const best = (): F => { const x = take(1); q.pop(); return x; }; const a = best(); q.length = 0; print(`${a.hp} ${q.length}`); });",
  ].join("\n"), ["2 0"]));
  it("under a name that had another row", () => prints([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; let k = 0; let a = q[k]; print(`${a.hp}`); a = take(1); print(`${a.hp}`); q.pop(); print(`${a.hp} ${q.length}`); });",
  ].join("\n"), ["1", "2", "2 1"]));
  it("refused where the name is given another later", () => expect(messages([
    "interface F { hp: number }",
    "program(() => { const q: F[] = [{ hp: 1 }, { hp: 2 }, { hp: 3 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; let a = take(0); print(`${a.hp}`); a = take(0); q.pop(); print(`${a.hp} ${q.length}`); });",
  ].join("\n"))[0]).toMatch(/^a is given another record later, and take\(\) takes the one it gives out of q: give each a name of its own, const a = take\(0\);$/));
});

describe("a name taken from a let that is given another record", () => {
  const F = "interface F { hp: number } const hurt = (f: F) => { f.hp--; }; program(async () => { let k = 0; ", END = " });";
  const recs = `${F}const a: F = { hp: 12 + random(1) }, b: F = { hp: 3 + random(1) }; let cur = a; `, rows = `${F}const fs: F[] = [{ hp: 12 }, { hp: 3 }]; const a = fs[0], b = fs[1]; let cur = a; `;
  /* What is done after, each wrong as a copy: a change of the record by a name that is not followed to the let. */
  const wrong: [string, string][] = [
    ["a const, changed by a helper", "const prev = cur; k++; hurt(a); cur = b; print(`${prev.hp} ${cur.hp}`);"],
    ["changed once the let has another", "const prev = cur; cur = b; k++; hurt(a); print(`${prev.hp} ${cur.hp}`);"],
    ["a let", "let prev = cur; cur = b; k++; hurt(a); print(`${prev.hp} ${cur.hp}`); prev = b;"],
    ["a let given it later", "let prev = b; prev = cur; cur = b; k++; hurt(a); print(`${prev.hp} ${cur.hp}`);"],
    ["one of two", "const prev = k < 5 ? cur : b; cur = b; k++; hurt(a); print(`${prev.hp} ${cur.hp}`);"],
    ["a name of the name", "const mid = cur; const prev = mid; cur = b; k++; hurt(a); print(`${prev.hp} ${cur.hp}`);"],
    ["taken apart after", "const prev = cur; cur = b; k++; hurt(a); const { hp } = prev; print(`${hp} ${cur.hp}`);"],
    ["while a task goes on", "const prev = cur; cur = b; start(async () => { await nextFrame(); hurt(a); }); await nextFrame(); await nextFrame(); k++; print(`${prev.hp} ${cur.hp}`);"],
    ["by a pattern", "const [prev] = [cur]; cur = b; k++; hurt(a); print(`${prev.hp} ${cur.hp}`);"],
  ];
  for (const [name, does] of wrong) for (const [of, start] of [["records", recs], ["rows", rows]]) it(`${name}: ${of}`, () => expect(messages(`${start}${does}${END}`).join("\n")).toMatch(/would be a second name for the same record as .* and here it is a copy|is taken here out of a variable that is given another record later/));
  it("a loop over the list", () => expect(messages(`${rows}const prev = cur; k++; for (const f of fs) f.hp--; cur = b; print(\`\${prev.hp} \${cur.hp}\`);${END}`)[0]).toMatch(/^prev would be a second name for the same record as cur/));
  it("a let that has one of several", () => expect(messages(`${F}const fs: F[] = [{ hp: 12 }, { hp: 3 }]; let cur = fs[1]; if (k < 5) cur = fs[0]; const a = fs[0]; const prev = cur; k++; a.hp--; cur = fs[1]; print(\`\${prev.hp} \${cur.hp}\`);${END}`)[0]).toMatch(/^prev would be a second name for the same record as cur/));
  it("is a copy where nothing of such a record is changed after, and where the let has a new one", async () => {
    await prints(`${F}const a: F = { hp: 12 + random(1) }, b: F = { hp: 3 + random(1) }; let cur = a; hurt(b); const prev = cur; cur = b; print(\`\${prev.hp} \${cur.hp}\`);${END}`, ["12 2"]);
    await prints(`${F}let last = { hp: 0 }, cur = { hp: 1 }; for (; k < 3; k++) { last = cur; cur = { hp: cur.hp + 1 }; cur.hp++; } print(\`\${last.hp} \${cur.hp}\`);${END}`, ["5 7"]);
    await prints(`${rows}const [prev] = [cur]; k++; hurt(a); print(\`\${prev.hp} \${cur.hp}\`); cur = b; print(\`\${cur.hp}\`);${END}`, ["11 11", "3"]);
  });
});

describe("a row that left its list, given to a let that is a place in one", () => {
  const start = "interface F { hp: number } program(() => { let k = 0; const q: F[] = [{ hp: 13 }, { hp: 4 }, { hp: 7 }]; const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; q[k].hp += 0; ";
  const no = /^[a-z]+ may have been taken out of q by now.*, and c is a place in q, which has no row for it any more\. Use [a-z]+ itself here, or give c what it is to be before that line\.$/;
  for (const [name, does] of [
    ["by a function", "const a = take(1); let c = q[0]; print(`${c.hp}`); c = a; print(`${c.hp} ${a.hp}`);"],
    ["in place", "const a = q[1]; q.splice(1, 1); let c = q[0]; c = a; print(`${c.hp} ${a.hp}`);"],
    ["by shift()", "const a = q[0]; q.shift(); let c = q[0]; c = a; print(`${c.hp} ${a.hp}`);"],
    ["by pop(), perhaps", "const a = q[2]; if (k < 1) q.pop(); let c = q[0]; if (k < 1) c = a; print(`${c.hp} ${a.hp}`);"],
    ["by its length", "const a = q[2]; q.length = 1; let c = q[0]; c = a; print(`${c.hp} ${a.hp}`);"],
    ["found", "const a = q.find((f) => f.hp === 4)!; q.splice(1, 1); let c = q[0]; c = a; print(`${c.hp} ${a.hp}`);"],
    ["under a second name", "const a = take(1), b = a; let c = q[0]; c = b; print(`${c.hp} ${a.hp}`);"],
    ["handed to a function", "const a = take(1); const show = (f: F) => { let c = q[0]; c = f; print(`${c.hp}`); }; show(a); show(q[1]);"],
  ]) it(`is refused: ${name}`, () => expect(messages(`${start}${does} });`)[0]).toMatch(no));
  it("is given while it is there, or where the let goes on after the rows move too", async () => {
    await prints(`${start}const a = q[1]; let c = q[0]; print(\`\${c.hp}\`); c = a; q.splice(1, 1); print(\`\${c.hp} \${a.hp}\`); });`, ["13", "4 4"]);
    await prints(`${start}const a = q[1]; let c = q[0]; q.splice(1, 1); print(\`\${c.hp}\`); c = a; print(\`\${c.hp} \${a.hp}\`); });`, ["13", "4 4"]);
    await prints(`${start}const a = take(1); const c = k < 1 ? a : q[0]; print(\`\${c.hp} \${a.hp}\`); });`, ["4 4"]);
  });
});

describe("a name for a row that a call gave, or for what is in a row, in a function that moves the rows", () => {
  it("is that row, under a second name", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }]; const hurt = (c: { hp: number }) => { c.hp -= 1; }; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: { id: number; hp: number }) => { const t = f; hurt(t); q.reverse(); print(`${f.id} ${f.hp}`); }; act(weak()); act(weak()); });", ["1 5", "1 4"]));
  it("and without one", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }]; const hurt = (c: { hp: number }) => { c.hp -= 1; }; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: { id: number; hp: number }) => { hurt(f); q.reverse(); print(`${f.id} ${f.hp}`); }; act(weak()); act(weak()); });", ["1 5", "1 4"]));
  it("or moved first, and changed in a loop", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }]; const hurt = (c: { hp: number }) => { c.hp -= 1; }; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: { id: number; hp: number }) => { q.reverse(); for (const e of q) { const s = e; hurt(s); } print(`${f.id} ${f.hp}`); }; act(weak()); act(weak()); });", ["1 5", "1 4"]));
  it("beside another record", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }], me = { id: 3, hp: 9 }; const hurt = (c: { hp: number }) => { c.hp -= 1; }; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const duel = (a: { id: number; hp: number }, b: { id: number; hp: number }) => { const t = b; q.reverse(); hurt(t); print(`${a.id} ${a.hp} ${b.hp}`); }; duel(weak(), me); duel(weak(), me); });", ["1 6 8", "1 6 7"]));
  it("an instance", () => prints("class F { constructor(public id: number, public hp: number) {} } program(() => { const q = [new F(1, 6), new F(2, 7)]; const hurt = (c: { hp: number }) => { c.hp -= 1; }; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: F) => { const t = f; hurt(t); q.reverse(); print(`${f.id} ${f.hp}`); }; act(weak()); act(weak()); });", ["1 5", "1 4"]));
  it("asked for with fewer fields than it has", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }, { id: 3, hp: 9 }]; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const hurt = (f: { hp: number }) => { f.hp--; }; const act = (f: { hp: number }) => { const t = f; hurt(t); q.reverse(); print(`${f.hp}`); }; act(weak()); act(weak()); });", ["5", "4"]));
  it("taken out by a list with more fields than is asked of it", () => prints("function drop(l: { id: number; n: number }[], t: { id: number }) { const i = l.findIndex((x) => x.id === t.id); l.splice(i, 1); print(`${t.id} out`); } program(() => { const r: { id: number; n: number }[] = []; for (let i = 0; i < 5; i++) r.push({ id: i, n: i * 10 }); drop(r, r[1]); drop(r, r[2]); print(`${r.length}`); });", ["1 out", "3 out", "3"]));
  it("or with fewer", () => prints("function drop(l: { id: number }[], t: { id: number; n: number }) { const i = l.findIndex((x) => x.id === t.id); l.splice(i, 1); print(`${t.id} ${t.n} out`); } program(() => { const r: { id: number; n: number }[] = []; for (let i = 0; i < 5; i++) r.push({ id: i, n: i * 10 }); drop(r, r[1]); drop(r, r[2]); print(`${r.length}`); });", ["1 10 out", "3 30 out", "3"]));
  it("for rows of two lists", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }, { id: 3, hp: 9 }], p = [{ n: 2, hp: 3 }]; const act = (f: { hp: number }) => { f.hp--; q.shift(); print(`${f.hp}`); }; act(p[0]); act(q[0]); act(p[0]); });", ["2", "6", "1"]));
  it("what is in a row with a name", () => prints("program(() => { const q = [{ id: 1, p: { hp: 6 } }, { id: 2, p: { hp: 7 } }, { id: 3, p: { hp: 9 } }]; const hurt = (c: { hp: number }) => { c.hp--; }; const weak = () => { let w = q[0]; for (const f of q) if (f.p.hp < w.p.hp) w = f; return w; }; const act = (f: { hp: number }) => { const t = f; hurt(t); q.reverse(); print(`${f.hp}`); }; const row = weak(); act(row.p); const r2 = weak(); act(r2.p); });", ["5", "4"]));
  it("what is in a row by its number", () => prints("program(() => { const q = [{ id: 1, p: { hp: 6, x: 1 } }, { id: 2, p: { hp: 7, x: 2 } }, { id: 3, p: { hp: 9, x: 3 } }]; const act = (f: { hp: number }) => { f.hp--; q.reverse(); print(`${f.hp}`); }; act(q[0].p); });", ["5"]));
  it("refused for what is in a row that a call gives, with what to write", () => expect(messages("program(() => { const q = [{ id: 1, p: { hp: 6 } }, { id: 2, p: { hp: 7 } }, { id: 3, p: { hp: 9 } }]; const hurt = (c: { hp: number }) => { c.hp--; }; const weak = () => { let w = q[0]; for (const f of q) if (f.p.hp < w.p.hp) w = f; return w; }; const act = (f: { hp: number }) => { const t = f; hurt(t); q.reverse(); print(`${f.hp}`); }; act(weak().p); act(weak().p); });")[0]).toMatch(/^f is used after the rows of a list move, and weak\(\)\.p is in a row that has no name here to follow it by\. Give the row one first: const row = weak\(\); and hand over row\.p\.$/));
  it("refused in a function that calls itself, with what to write", () => expect(messages("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }, { id: 3, hp: 9 }]; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: { id: number; hp: number }, n: number) => { if (n === 0) return; q.reverse(); f.hp--; print(`${f.id} ${f.hp}`); act(f, n - 1); }; let k = 2; act(weak(), k); });")[0]).toMatch(/in a function that calls itself\. Give what it is handed a name first: const row = /));
  it("as that says", () => prints("program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }, { id: 3, hp: 9 }]; const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: { id: number; hp: number }, n: number) => { if (n === 0) return; q.reverse(); f.hp--; print(`${f.id} ${f.hp}`); act(f, n - 1); }; let k = 2; const a = weak(); act(a, k); const b = weak(); act(b, k + 1); });", ["1 5", "1 4", "1 3", "1 2", "1 1"]));
});

describe("a record made outside the program, changed by a function that is run as the map is built,", () => {
  it("is refused where that would be done twice", () => expect(messages("class U { pos: { x: number }; constructor(public id: number, public hp: number) { this.pos = { x: id }; } far() { return this.pos.x + this.hp; } } const mv = (p: { x: number }) => { p.x += 5; }; const dead = (c: U) => { c.hp--; return c.hp < 3; }; const PAIR: U[] = [new U(6, 9), new U(7, 8)]; program(() => { let k = 1; const q: U[] = [new U(1, 6), new U(2, 7)]; const me: U = new U(3, 9); const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const act = (f: U, n: number) => { const t1 = me; if (dead(f)) print(\"dead\"); mv(t1.pos); print(`act. ${f.hp} ${me.pos.x}`); }; const duel = (a: U, b: U, n: number) => { const t4 = q.filter((x) => x.id > 0)[n - 1]; q.reverse(); print(`duel ${t4.hp} ${t4.pos.x}`); }; act(me, 2); act(PAIR[0], 1); while (k < 3) { k++; duel(q[1], weak(), 1); } });")[0]).toMatch(/^dead\(\) changes what it is handed here, which was made before the program runs: .* Make what dead\(\) is handed inside the program, by a name of its own/));
  it("whether under an if or not", () => expect(messages("class U { constructor(public id: number, public hp: number) {} far() { return this.hp; } } const hurt = (c: U) => { c.hp--; }; const PAIR: U[] = [new U(6, 9), new U(7, 8)]; program(() => { const q: U[] = [new U(1, 6), new U(2, 7)]; const me: U = new U(3, 9); const act = (f: U) => { hurt(f); print(`act. ${f.hp}`); }; const duel = (b: U) => { q.reverse(); print(`${b.hp}`); }; act(me); act(PAIR[0]); duel(q[1]); });")[0]).toMatch(/^hurt\(\) changes what it is handed here/));
  it("or made by a call where it is handed over", () => expect(messages("interface U { id: number; hp: number; pos: { x: number } } const mv = (p: { x: number }) => { p.x += 5; }; program(() => { const q: U[] = [{ id: 1, hp: 6, pos: { x: 1 } }, { id: 2, hp: 7, pos: { x: 2 } }]; const mk = (i: number): U => ({ id: i, hp: 6, pos: { x: i } }); const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const duel = (a: U, b: U) => { const t3 = weak(); q.reverse(); mv(b.pos); print(`${t3.hp} ${b.pos.x} ${a.pos.x}`); }; duel(mk(5), mk(5)); });")[0]).toMatch(/^mv\(\) changes what it is handed here/));
  it("or read before the program was gone through again", () => expect(messages("class U { pos: { x: number }; constructor(public id: number, public hp: number) { this.pos = { x: id }; } } const mv = (p: { x: number }) => { p.x += 5; }; const PAIR: U[] = [new U(6, 9), new U(7, 8)]; program(() => { const q: U[] = [new U(1, 6), new U(2, 7)]; const mk = (i: number): U => (new U(i, 6)); const duel = (a: U, n: number) => { const t4 = PAIR[n - 1]; const { pos: o5 } = t4; mv(o5); print(`${o5.x}`); }; const st = { who: mk(4), n: 2 }; duel(st.who, 2); print(`${PAIR[1].pos.x}`); });")[0]).toMatch(/^mv\(\) changes what it is handed here/));
  it("or handed on by a parameter", () => expect(messages("class U { pos: { x: number }; constructor(public id: number, public hp: number) { this.pos = { x: id }; } } const mv = (p: { x: number }) => { p.x += 5; }; const PAIR: U[] = [new U(6, 9), new U(7, 8)]; program(() => { const q: U[] = [new U(1, 6), new U(2, 7)]; const mk = (i: number): U => (new U(i, 6)); const duel = (a: U, b: U) => { mv(b.pos); print(`${a.hp} ${b.pos.x}`); }; const st = { who: mk(4), n: 2 }; duel(st.who, PAIR[1]); print(`${PAIR[1].pos.x}`); });")[0]).toMatch(/^mv\(\) changes what it is handed here/));
  it("right as that says", () => prints("class U { constructor(public id: number, public hp: number) {} far() { return this.hp; } } const dead = (c: U) => { c.hp--; return c.hp < 3; }; program(() => { const PAIR: U[] = [new U(6, 9), new U(7, 8)]; const q: U[] = [new U(1, 6), new U(2, 7)]; const me: U = new U(3, 9); const act = (f: U) => { if (dead(f)) print(\"dead\"); print(`act. ${f.hp}`); }; const duel = (b: U) => { q.reverse(); print(`${b.hp}`); }; act(me); act(PAIR[0]); duel(q[1]); });", ["act. 8", "act. 8", "7"]));
  it("and by a name for what the call makes", () => prints("interface U { id: number; hp: number; pos: { x: number } } const mv = (p: { x: number }) => { p.x += 5; }; program(() => { const q: U[] = [{ id: 1, hp: 6, pos: { x: 1 } }, { id: 2, hp: 7, pos: { x: 2 } }]; const mk = (i: number): U => ({ id: i, hp: 6, pos: { x: i } }); const weak = () => { let w = q[0]; for (const f of q) if (f.hp < w.hp) w = f; return w; }; const duel = (a: U, b: U) => { const t3 = weak(); q.reverse(); mv(b.pos); print(`${t3.hp} ${b.pos.x} ${a.pos.x}`); }; const m = mk(5); duel(mk(5), m); });", ["6 10 5"]));
  it("right where it is done once", () => prints("class U { constructor(public id: number, public hp: number) {} far() { return this.hp; } } const dead = (c: U) => { c.hp--; return c.hp < 3; }; const PAIR: U[] = [new U(6, 9), new U(7, 8)]; program(() => { const q: U[] = [new U(1, 6), new U(2, 7)]; let k = 1; const act = (f: U) => { if (dead(f)) print(\"dead\"); print(`act. ${f.hp}`); }; act(PAIR[0]); print(`${q[0].hp}`); });", ["act. 8", "6"]));
  it("right where it is only looked up", () => prints("const T = [{ id: 6, hp: 9 }, { id: 7, hp: 8 }]; const find = (t: { id: number; hp: number }[], id: number) => t.find((x) => x.id === id)!.hp; program(() => { const q = [{ id: 1, hp: 6 }, { id: 2, hp: 7 }]; const duel = (b: { hp: number }) => { q.reverse(); print(`${b.hp}`); }; const show = (n: number) => print(`${find(T, n)}`); show(6); show(7); duel(q[1]); });", ["9", "8", "7"]));
});

describe("a row given to a field, where two records in it are one,", () => {
  it("is refused where one of them is changed", () => expect(messages("program(() => { const fs = [{ id: 1, hp: 3, pos: { x: 1 }, last: { x: 0 } }, { id: 2, hp: 5, pos: { x: 2 }, last: { x: 0 } }]; const g = { weak: { id: 0, hp: 99, pos: { x: 0 }, last: { x: 0 } } }; for (const f of fs) { f.last = f.pos; if (f.hp < g.weak.hp) g.weak = f; } g.weak.pos.x += 5; print(`${g.weak.last.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("or the row another has it from, after it left the list", () => expect(messages("program(() => { const q = [{ n: 1, pos: { x: 1 } }, { n: 2, pos: { x: 2 } }]; const g = { job: { n: 8, pos: { x: 8 } } }; q[0].pos = q[1].pos; g.job = q[0]; q.shift(); g.job.pos.x += 5; print(`${q[0].pos.x} ${g.job.pos.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("or through two fields", () => expect(messages("program(() => { const q = [{ n: 1, pos: { x: 1 } }, { n: 2, pos: { x: 2 } }]; const g = { job: { n: 8, pos: { x: 8 } } }, h = { job: { n: 8, pos: { x: 8 } } }; q[0].pos = q[1].pos; g.job = q[0]; h.job = g.job; q.shift(); h.job.pos.x += 5; print(`${q[0].pos.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("or a record in no list", () => expect(messages("program(() => { const q = [{ n: 1, pos: { x: 1 } }, { n: 2, pos: { x: 2 } }]; const s = { pos: { x: 3 } }; const g = { job: { n: 8, pos: { x: 8 } } }; q[0].pos = s.pos; g.job = q[0]; q.shift(); g.job.pos.x += 5; print(`${s.pos.x} ${g.job.pos.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("or deeper in it", () => expect(messages("program(() => { const q = [{ n: 1, b: { pos: { x: 1 }, last: { x: 0 } } }, { n: 2, b: { pos: { x: 1 }, last: { x: 0 } } }]; const g = { job: { n: 8, b: { pos: { x: 8 }, last: { x: 0 } } } }; q[0].b.last = q[0].b.pos; g.job = q[0]; q.shift(); g.job.b.pos.x += 5; print(`${g.job.b.last.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("or taken out with shift()", () => expect(messages("program(() => { const q = [{ n: 1, pos: { x: 1 }, last: { x: 0 } }, { n: 2, pos: { x: 2 }, last: { x: 0 } }]; const g = { job: { n: 8, pos: { x: 8 }, last: { x: 0 } } }; q[0].last = q[0].pos; const r = q.shift()!; g.job = r; g.job.pos.x += 5; print(`${g.job.last.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("right where it is changed before", () => prints("program(() => { const fs = [{ id: 1, hp: 3, pos: { x: 1 }, last: { x: 0 } }, { id: 2, hp: 5, pos: { x: 2 }, last: { x: 0 } }]; const g = { weak: { id: 0, hp: 99, pos: { x: 0 }, last: { x: 0 } } }; for (const f of fs) { f.pos.x++; f.last = f.pos; if (f.hp < g.weak.hp) g.weak = f; } print(`${g.weak.last.x} ${g.weak.pos.x}`); });", ["2 2"]));
});

describe("a row given to a field in one task, and changed in another,", () => {
  it("is refused", () => expect(messages("class Scan { weak = { id: 0, hp: 99 }; look(f: { id: number; hp: number }) { f.hp--; if (f.hp < this.weak.hp) this.weak = f; } } program(async () => { const fs = [{ id: 1, hp: 5 }, { id: 2, hp: 4 }]; const g = { boss: { id: 0, hp: 0 } }; const s = new Scan(); g.boss = fs[1]; start(async () => { for (const f of fs) s.look(f); }); await nextFrame(); await nextFrame(); print(`${s.weak.id} ${g.boss.hp}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("where the list moves too", () => expect(messages("program(async () => { const q = [{ n: 1, left: 5 }, { n: 2, left: 4 }, { n: 3, left: 6 }]; const g = { job: { n: 0, left: 0 }, next: { n: 0, left: 0 } }; const work = (x: { left: number }) => { x.left--; }; g.job = q[0]; q.shift(); g.next = q[0]; start(async () => { await nextFrame(); work(g.job); work(q[0]); }); await nextFrame(); await nextFrame(); await nextFrame(); print(`${g.job.left} ${g.next.left}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("where the task gives the field", () => expect(messages("program(async () => { const q = [{ n: 1, left: 5 }, { n: 2, left: 4 }, { n: 3, left: 6 }]; const g = { job: { n: 0, left: 0 } }; g.job = q[0]; q.shift(); start(async () => { await nextFrame(); g.job = q[0]; g.job.left--; }); g.job.left--; await nextFrame(); await nextFrame(); await nextFrame(); print(`${q[0].left}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("where the task does it all", () => expect(messages("program(async () => { const fs = [{ id: 1, pos: { x: 1 }, last: { x: 0 } }, { id: 2, pos: { x: 2 }, last: { x: 0 } }]; start(async () => { await nextFrame(); for (const f of fs) { f.last = f.pos; f.last.x = 9; } }); await nextFrame(); await nextFrame(); await nextFrame(); print(`${fs[0].pos.x}`); });")[0]).toMatch(/ would be a second name for the same record as /));
  it("right where the task is about something else", () => prints("program(async () => { const fs = [{ id: 1, hp: 5 }, { id: 2, hp: 4 }]; const g = { weak: { id: 0, hp: 99 } }; let n = 0; start(async () => { while (n < 3) { n++; await nextFrame(); } }); for (const f of fs) { f.hp--; if (f.hp < g.weak.hp) g.weak = f; } await nextFrame(); await nextFrame(); await nextFrame(); await nextFrame(); await nextFrame(); print(`${g.weak.id} ${n}`); });", ["2 3"]));
  it("and where the row has left its list", () => prints("program(async () => { const q = [{ n: 1, left: 2 }, { n: 2, left: 4 }]; const g = { job: { n: 0, left: 0 } }; const clock = { t: 0 }; start(async () => { await nextFrame(); clock.t++; }); g.job = q[0]; q.shift(); g.job.left--; await nextFrame(); await nextFrame(); await nextFrame(); print(`${g.job.left} ${clock.t}`); });", ["1 1"]));
});

describe("a row given to a field and taken out of its list, beside a change to", () => {
  it("a row of another list, with other fields", () => prints("program(() => { const queue = [{ id: 1, hp: 40, tier: 1 }, { id: 2, hp: 50, tier: 2 }], towers = [{ id: 11, hp: 90 }, { id: 12, hp: 80 }]; const g = { cur: { id: 0, hp: 0, tier: 0 } }; for (const t of towers) { g.cur = queue[0]; queue.shift(); t.hp -= 5; print(`${g.cur.id} ${g.cur.hp} ${t.hp}`); } });", ["1 40 85", "2 50 75"]));
  it("one with the same fields", () => prints("program(() => { const queue = [{ id: 4, hp: 40 }, { id: 5, hp: 50 }], towers = [{ id: 11, hp: 8 }, { id: 12, hp: 8 }]; const g = { cur: { id: 0, hp: 0 } }; for (const t of towers) { g.cur = queue[0]; queue.shift(); t.hp--; print(`${g.cur.id} ${t.hp}`); } });", ["4 7", "5 7"]));
  it("one with a name", () => prints("program(() => { const queue = [{ id: 4, hp: 40 }, { id: 5, hp: 50 }], foes = [{ id: 11, hp: 8 }, { id: 12, hp: 9 }]; const g = { cur: { id: 0, hp: 0 } }; const target = foes[1]; g.cur = queue[0]; queue.shift(); target.hp--; print(`${g.cur.id} ${g.cur.hp} ${target.hp}`); });", ["4 40 8"]));
  it("another row of that list", () => prints("program(() => { const queue = [{ id: 4, hp: 4 }, { id: 5, hp: 5 }]; const g = { cur: { id: 0, hp: 0 } }; const next = queue[1]; g.cur = queue[0]; queue.shift(); next.hp--; print(`${g.cur.id} ${g.cur.hp}`); });", ["4 4"]));
  it("what a function is handed", () => prints("program(() => { const queue = [{ id: 4, hp: 4 }, { id: 5, hp: 5 }], foes = [{ id: 11, hp: 8 }, { id: 12, hp: 9 }]; const g = { cur: { id: 0, hp: 0 } }; const call = () => { g.cur = queue[0]; queue.shift(); }; const fight = (f: { hp: number }) => { call(); f.hp--; print(`${g.cur.id} ${g.cur.hp} ${f.hp}`); }; fight(foes[0]); fight(foes[1]); });", ["4 4 7", "5 5 8"]));
});

describe("a name for the instance that was in a field, of a class whose constructor does more than keep what it is given,", () => {
  it("is refused, and not told to make a new one", () => expect(messages("class Spot { x: number; constructor(x: number) { this.x = x; this.x += 10; } far() { return this.x; } } program(() => { const g = { at: new Spot(1) }; const was = g.at; g.at = new Spot(3); print(`${was.x} ${g.at.far()}`); });")[0]).toMatch(/^was is the record that was in g\.at, .* here was would be that one\. Take what you need of it before that line, each by a name of its own/));
  it("right as that says", () => prints("class Spot { x: number; constructor(x: number) { this.x = x; this.x += 10; } far() { return this.x; } } program(() => { const g = { at: new Spot(1) }; const x = g.at.x; g.at = new Spot(3); print(`${x} ${g.at.far()}`); });", ["11 13"]));
});
