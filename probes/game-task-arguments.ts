// What start() hands a task is the task's own (TrigScript 4): an instance, a record, a unit, a text, each as it was when
// the task started, whatever the loop around the start() makes next. Run in the lifted game as well as in the
// simulator; the two have to agree frame for frame.
//   npx tsx scripts/test-game.mts probes/game-task-arguments.ts
// (The programs begin one after another: the game shows eleven lines at once, and of a frame that prints more the first are lost.)
import { test, expect, program, print, sleep, start, frames, nextFrame, createUnit, unitsOf, units, P1, P2, type Location, type Sim, type Unit } from "trigscript";

const HOME = 1 as Location;
/** What the program that begins its lines with `name:` printed. */
const said = (sim: Sim, name: string) => sim.printed().filter((l) => l.startsWith(`${name}:`)).map((l) => l.slice(name.length + 1)).join();

// An instance pushed into an array and handed over from it.
class Row { hp = 3; constructor(public id: number) {} }
async function row(c: Row) { while (c.hp > 0) { c.hp--; await nextFrame(); } print(`row:${c.id}`); }
program(async () => {
  const cs: Row[] = [];
  let n = 3;
  for (let i = 0; i < n; i++) { cs.push(new Row(i + 1)); start(row(cs[i])); }
  // The array lets go of them, and others are made in their place: the tasks still hold theirs.
  cs.length = 0;
  await nextFrame();
  for (let i = 0; i < n; i++) cs.push(new Row(i + 50));
  print(`row:${cs[0].id}`);
});

// Kept and handed over; its own method, which waits; a for…of; more from another loop.
class Kept { hp = 3; constructor(public id: number) {} async run() { while (this.hp > 0) { this.hp--; await nextFrame(); } print(`kept:m${this.id}`); } }
async function kept(c: Kept) { while (c.hp > 0) { c.hp--; await nextFrame(); } print(`kept:c${c.id}`); }
program(async () => {
  await sleep(frames(10));
  const cs: Kept[] = [];
  let n = 3;
  for (let i = 0; i < n; i++) { const c = new Kept(i + 1); cs.push(c); start(kept(c)); }
  await sleep(frames(6));
  for (const c of cs) { c.hp = 2; start(c.run()); }
  await sleep(frames(6));
  print(`kept:${cs[0].hp}${cs[1].hp}${cs[2].hp}`);
});

// Made for the task alone, awaited inside it; and an arrow that reads what the turn made.
class Alone { hp = 3; constructor(public id: number) {} async run() { while (this.hp > 0) { this.hp--; await nextFrame(); } print(`alone:${this.id}`); } }
async function go(c: Alone) { await c.run(); }
program(async () => {
  await sleep(frames(30));
  let n = 3;
  for (let i = 0; i < n; i++) { const c = new Alone(i + 1); start(go(c)); }
  for (let i = 0; i < n; i++) { const c = new Alone(i + 11); const twice = c.id * 2; start(async () => { await go(c); print(`alone:x${twice}`); }); }
});

// Several classes, each its own way; which one, and what it is handed, settled at the start.
abstract class Shape { constructor(public id: number) {} abstract act(k: number): Promise<void>; }
class Square extends Shape { async act(k: number) { await nextFrame(); print(`shape:s${this.id}.${k}`); } }
class Disc extends Shape { async act(k: number) { await nextFrame(); print(`shape:d${this.id}.${k}`); } }
program(async () => {
  await sleep(frames(40));
  const all: Shape[] = [];
  let n = 4;
  for (let i = 0; i < n; i++) all.push(i % 2 === 0 ? new Square(i) : new Disc(i));
  let k = 0;
  for (const s of all) { start(s.act(k * 10)); k++; }
});

// Records and texts.
async function at(p: { x: number; name: string }) { await sleep(frames(2)); print(`text:${p.x}${p.name}`); }
async function say(a: string, wait: number, b: string) { const both = `${a}-${b}`; await sleep(frames(wait)); print(`text:${both}`); }
program(async () => {
  await sleep(frames(50));
  let n = 3;
  for (let i = 0; i < n; i++) { const p = { x: i, name: `r${i}` }; start(at(p), { max: 4 }); }
  await sleep(frames(4));
  for (let i = 0; i < n; i++) start(say(`a${i}`, 4 - i, `b${i}`), { max: 4 });
});

// Units.
async function mark(u: Unit, id: number) { await sleep(frames(3)); u.hp = 10 + id; print(`unit:${id}`); }
program(async () => {
  await sleep(frames(70));
  createUnit(P2, units.TerranGhost, 3, HOME);
  await sleep(frames(2));
  let id = 0;
  for (const u of unitsOf(P2, { type: units.TerranGhost })) { start(mark(u, id)); id++; }
}, { owner: P1 });

test("an instance from an array, the array emptied while the tasks run", (sim) => {
  sim.frames(12);
  expect(said(sim, "row")).toBe("50,1,2,3");
});

test("an instance kept elsewhere too, and its method started", (sim) => {
  sim.frames(30);
  expect(said(sim, "kept")).toBe("c1,c2,c3,m1,m2,m3,000");
});

test("an instance only the task has, awaited in it; an arrow that reads the turn's own", (sim) => {
  sim.frames(40);
  expect(said(sim, "alone")).toBe("1,2,3,11,x22,12,x24,13,x26");
});

test("a method of one of several classes", (sim) => {
  sim.frames(46);
  expect(said(sim, "shape")).toBe("s0.0,d1.10,s2.20,d3.30");
});

test("records and texts, each task's own", (sim) => {
  sim.frames(66);
  expect(said(sim, "text")).toBe("0r0,1r1,2r2,a2-b2,a1-b1,a0-b0");
});

test("a unit", (sim) => {
  sim.frames(82);
  expect(said(sim, "unit")).toBe("0,1,2");
  expect(sim.units({ owner: P2, type: units.TerranGhost }).map((u) => u.hp).sort().join()).toBe("10,11,12");
});
