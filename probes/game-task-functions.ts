// What a task reads through the functions written around its start() is its own too (TrigScript 4), and what an
// expression of its keeps while a part of it waits: two tasks of one start() inside it at once, each at another place.
// Run in the lifted game as well as in the simulator; the two have to agree frame for frame.
//   npx tsx scripts/test-game.mts probes/game-task-functions.ts
import { test, expect, program, print, sleep, start, frames, nextFrame, type Sim } from "trigscript";

/** What the program that begins its lines with `name:` printed. */
const said = (sim: Sim, name: string) => sim.printed().filter((l) => l.startsWith(`${name}:`)).map((l) => l.slice(name.length + 1)).join();

// A number, and texts, awaited inside a template, the tasks started a frame apart.
async function num(k: number) { await sleep(frames(3)); return k + 5; }
async function named(s: string, k: number) { await sleep(frames(2)); return `${s}${k}`; }
async function parts(s: string, k: number) {
  print(`parts:${s} ${await num(k)} ${k}`);
  print(`parts:${s} ${await named("x", k)} ${await named("y", k)} ${await num(k)}`);
}
program(async () => {
  let n = 2;
  for (let i = 0; i < n; i++) { start(parts(`k${i}`, i), { max: 3 }); await nextFrame(); }
});

// A local function the arrow calls, one it awaits, one that is started; an instance, a const and a variable of the turn.
class Crew { hp = 3; constructor(public id: number) {} }
program(async () => {
  await sleep(frames(20));
  let n = 3;
  for (let i = 0; i < n; i++) {
    const c = new Crew(i + 1);
    let left = 3;
    const hit = () => { left--; c.hp--; };
    const rest = async () => { await nextFrame(); hit(); };
    start(async () => { hit(); await rest(); hit(); print(`local:${c.id}.${c.hp}.${left}`); }, { max: 3 });
  }
});
function spawn(k: number) { async function inner() { await nextFrame(); print(`inner:${k}`); } start(inner(), { max: 3 }); }
program(async () => { await sleep(frames(30)); let n = 3; for (let i = 0; i < n; i++) spawn(i); });

// A variable two tasks of the turn share, and one the code after the start() goes on with.
program(async () => {
  await sleep(frames(36));
  let n = 2;
  for (let i = 0; i < n; i++) {
    let q = i * 10;
    const add = async () => { await nextFrame(); q++; print(`shared:${q}`); };
    start(add(), { max: 2 });
    start(add(), { max: 2 });
    q += 5;
  }
});

// Functions kept in the instance a task is handed.
class Watcher { heard: ((k: number) => void)[] = []; constructor(public id: number, public done: (k: number) => void) {} async run() { await nextFrame(); for (const h of this.heard) h(this.id); this.done(this.id); } }
program(async () => {
  await sleep(frames(44));
  let n = 2;
  for (let i = 0; i < n; i++) { const q = i + 10; const w = new Watcher(i, (k) => { print(`fields:${k}.${q}`); }); w.heard.push((k) => { print(`fields:h${k}`); }); start(w.run(), { max: 2 }); }
});

// An instance written through another type of its fields.
class Spot { constructor(public x: number) {} }
function bump(p: { x: number }) { p.x += 5; }
async function show(p: Spot) { await nextFrame(); print(`spot:${p.x}`); }
program(async () => { await sleep(frames(50)); let n = 2; for (let i = 0; i < n; i++) { const p = new Spot(i); start(show(p), { max: 2 }); bump(p); } });

test("numbers and texts awaited inside a template", (sim) => {
  sim.frames(16);
  expect(said(sim, "parts")).toBe("k0 5 0,k1 6 1,k0 x0 y0 5,k1 x1 y1 6");
});

test("local functions, called, awaited and started", (sim) => {
  sim.frames(34);
  expect(said(sim, "local")).toBe("1.0.0,2.0.0,3.0.0");
  expect(said(sim, "inner")).toBe("0,1,2");
});

test("a variable two tasks and the turn share", (sim) => {
  sim.frames(42);
  expect(said(sim, "shared")).toBe("6,16,7,17");
});

test("functions in the fields of an instance", (sim) => {
  sim.frames(48);
  expect(said(sim, "fields")).toBe("h0,0.10,h1,1.11");
});

test("an instance written through another type", (sim) => {
  sim.frames(56);
  expect(said(sim, "spot")).toBe("5,6");
});
