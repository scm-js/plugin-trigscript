// The order things happen in, and what a parameter is, as JavaScript has them (docs/v4-plan.md, "What a task is handed
// is its own", fourth round): which cell a value goes to before the value is worked out, whatever the value does; a
// place worked out once; a parameter the value that was handed over, whatever becomes of the variable meanwhile. Run in
// the lifted game as well as in the simulator; the two have to agree frame for frame.
//   npx tsx scripts/test-game.mts probes/game-by-value.ts <base map>
// (The programs begin one after another: the game shows eleven lines at once, and of a frame that prints more the first are lost.)
import { test, expect, program, print, sleep, start, frames, nextFrame, type Sim } from "trigscript";

/** What the program that begins its lines with `name:` printed. */
const said = (sim: Sim, name: string) => sim.printed().filter((l) => l.startsWith(`${name}:`)).map((l) => l.slice(name.length + 1)).join("|");

// The index of a store before a call that moves it: a list that grows, a row's field, a list in a row, bytes.
program(async () => {
  await sleep(frames(2));
  class R { hp = 1; next: R | null = null; ks = [0, 0, 0]; } let i = 0; let n = 7; const xs: number[] = [];
  const rs: { a: number; b: number }[] = []; const cs: R[] = []; for (let k = 0; k < 3; k++) { xs.push(k); rs.push({ a: k, b: k }); cs.push(new R()); } const bs: u8[] = [1, 2, 3];
  const f = () => { i++; return n; }; xs[i] = f(); xs[i] += f(); rs[i].a = f(); i = 0; rs[i].b += f();
  cs[i].hp = f(); i = 0; cs[i].ks[i] = f(); cs[0].ks[i] += f(); i = 0; bs[i] = f(); xs[i]++;
  print(`1:${xs.join()} ${rs[0].a},${rs[1].a},${rs[2].a} ${rs[0].b},${rs[1].b}`); print(`1:${cs[0].hp},${cs[1].hp},${cs[2].hp} ${cs[0].ks[0]},${cs[0].ks[1]},${cs[0].ks[2]} ${bs.join()}`);
});
// The index of a store before a wait during which it moves.
program(async () => {
  await sleep(frames(14));
  class R { hp = 1; next: R | null = null; } let i = 0; let n = 2; const xs: number[] = [];
  const rs: { a: number }[] = []; const cs: R[] = []; for (let k = 0; k < n; k++) { xs.push(k); rs.push({ a: k }); cs.push(new R()); } async function v(k: number) { await sleep(frames(3)); return k; } async function move() { await nextFrame(); i = 1; } start(move());
  xs[i] = await v(50); i = 0; start(move()); xs[i] += await v(5); i = 0; start(move()); rs[i].a = await v(6);
  i = 0; start(move()); cs[i].hp += await v(7); print(`2:${xs.join()} ${rs[0].a},${rs[1].a} ${cs[0].hp},${cs[1].hp}`);
});
// A place worked out once.
program(async () => {
  await sleep(frames(26));
  class C { v = 1; next: C | null = null; } let i = 0; let n = 1; const names = ["a", "b", "c"];
  const cs: C[] = []; const xs = [1, 2, 3]; for (let k = 0; k < 3; k++) cs.push(new C()); names[i++] = `n${n}`;
  names[i++] += "x"; print(`3:${names.join()} ${i}`); i = 0; cs[i++].v = 5; cs[i++].v += 6;
  cs[i++].v++; print(`3:${cs[0].v},${cs[1].v},${cs[2].v} ${i}`); i = 0; const old = xs[i++]++;
  const now = (xs[i++] += 4); print(`3:${old} ${now} ${xs.join()} ${i}`);
});
// A local function calling another one twice.
program(async () => {
  await sleep(frames(38));
  let n = 2; const fs: (() => void)[] = []; for (let k = 0; k < n; k++) { let v = k * 10; const up = (d: number) => { v += d; return v; }; const both = () => up(1) * 1000 + up(2); fs.push(() => { print(`4:k${both()}`); }); print(`4:t${both()}`); } for (const f of fs) f();
});
// A function that is one return, whose parameter it changes or whose argument.
program(async () => {
  await sleep(frames(50));
  let q = 7; let n = 2; function up(k: number) { return ++k; } function f() { q += 100; return q; } function g(k: number) { return f() + k; } let r = up(q) * 10 + up(n);
  print(`5:${r} ${q}`); r = g(q); print(`5:${r}`); r = g(q); print(`5:${r}`);
});
// A parameter is the value handed over: numbers, booleans, texts.
program(async () => {
  await sleep(frames(62));
  let q = 5; let on = false; let s = "a"; let n = 2; function f(k: number, b: boolean, t: string) { q = 9; on = !on; s = `b${n}`; print(`6:${k} ${b ? 1 : 0} ${t} ${q} ${s}`); } f(q, on, s);
  f(q, on, s); const g = (k: number) => { for (let i = 0; i < k; i++) q--; return k; }; print(`6:${g(q)} ${q}`);
});
// A parameter keeps its value while the function waits.
program(async () => {
  await sleep(frames(74));
  let q = 5; let n = 2; let s = "a"; let m: number | null = null; const xs = [1, 2]; async function late(k: number, t: string, j: number | null, x: number) { await sleep(frames(3)); print(`7:${k} ${t} ${j ?? -1} ${x}`); } async function change() { await nextFrame(); q++; s += "x"; m = m === null ? 4 : null; xs[0] += 10; } start(change());
  await late(q, s, m, xs[0]); start(change()); await late(q, s, m, xs[0]); print(`7:${q} ${s}`);
});
// A parameter of a task's function, the program changing what it was handed.
program(async () => {
  await sleep(frames(86));
  let q = 5; async function show(k: number) { for (let i = 0; i < 2; i++) { await sleep(frames(2)); print(`8:${k}`); } } start(async () => { await show(q); await show(q); });
  await nextFrame(); q = 6; await sleep(frames(12)); print("8:end");
});
// An instance handed over, or whose method runs, given up meanwhile.
program(async () => {
  await sleep(frames(98));
  class C { v = 1; next: C | null = null; constructor(v: number) { this.v = v; } async run() { await sleep(frames(4)); print(`9:${this.v}`); } } async function f(c: C) { await sleep(frames(4)); print(`9:${c.v}`); } let n = 2;
  const cs: C[] = []; const fill = (from: number) => { for (let k = 0; k < n; k++) cs.push(new C(from + k)); };
  async function swap(from: number) { await nextFrame(); cs.length = 0; await nextFrame(); fill(from); } fill(5);
  start(swap(20)); await f(cs[0]); start(swap(30)); await cs[1].run(); print(`9:${cs[0].v}`);
});

test("the index of a store before a call that moves it: a list that grows, a row's field, a list in a row, bytes", (sim) => {
  sim.frames(22);
  expect(said(sim, "1")).toBe("7,9,2 0,1,7 7,1|1,7,1 7,7,0 7,2,3");
});
test("the index of a store before a wait during which it moves", (sim) => {
  sim.frames(34);
  expect(said(sim, "2")).toBe("55,1 6,1 8,1");
});
test("a place worked out once", (sim) => {
  sim.frames(46);
  expect(said(sim, "3")).toBe("n1,bx,c 2|5,7,2 3|1 6 2,6,3 2");
});
test("a local function calling another one twice", (sim) => {
  sim.frames(58);
  expect(said(sim, "4")).toBe("t1003|t11013|k4006|k14016");
});
test("a function that is one return, whose parameter it changes or whose argument", (sim) => {
  sim.frames(70);
  expect(said(sim, "5")).toBe("83 7|114|314");
});
test("a parameter is the value handed over: numbers, booleans, texts", (sim) => {
  sim.frames(82);
  expect(said(sim, "6")).toBe("5 0 a 9 b2|9 1 b2 9 b2|9 0");
});
test("a parameter keeps its value while the function waits", (sim) => {
  sim.frames(94);
  expect(said(sim, "7")).toBe("5 a -1 1|6 ax 4 11|7 axx");
});
test("a parameter of a task's function, the program changing what it was handed", (sim) => {
  sim.frames(106);
  expect(said(sim, "8")).toBe("5|5|6|6|end");
});
test("an instance handed over, or whose method runs, given up meanwhile", (sim) => {
  sim.frames(118);
  expect(said(sim, "9")).toBe("5|21|30");
});
