/**
 * Tasks started from ordinary scripts: instances, texts and variables handed to a start(), each task with its own. What
 * each prints is what JavaScript prints.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();
const compile = (source: string) => compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });

/** What a script prints in forty frames: the simulator's lines, which the built map's are held to. */
function lines(source: string): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, 40, { strings: r.strings });
  expect(sim.faults).toEqual([]);
  const said = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 40).printed.map((p) => p.text)).toEqual(said);
  return said;
}

describe("a task's local functions", () => {
  it("call a function that is not the task's, push to a list of the program's and read one, in every slot", () => {
    expect(lines(`program(async () => { let n = 0; while (n < 3) n++; const log: number[] = [];
  const life = async (by: number) => { const say = (k: number) => { log.push(by * 10 + k); }; say(1); await nextFrame(); say(2); await nextFrame(); say(3); };
  for (let i = 0; i < n; i++) start(life(n));
  for (let k = 0; k < 4; k++) await nextFrame(); print(log.join(",")); });`)).toEqual(["31,31,31,32,32,32,33,33,33"]);
    expect(lines(`program(async () => { let n = 0; while (n < 3) n++; const hp: number[] = [90]; hp.push(5);
  const life = async (by: number) => { const hit = () => { hp[0] -= by; }; hit(); await nextFrame(); hit(); };
  for (let i = 0; i < n; i++) start(life(n)); for (let k = 0; k < 4; k++) await nextFrame(); print(\`\${hp[0]}\`); });`)).toEqual(["72"]);
    expect(lines(`program(async () => { let n = 0; while (n < 3) n++; const log: number[] = [];
  const life = async (id: number) => { const say = (k: number) => { log.push(id * 10 + k); }; say(1); await nextFrame(); say(2); };
  for (let i = 0; i < n; i++) start(life(i)); for (let k = 0; k < 4; k++) await nextFrame(); print(log.join(",")); });`)).toEqual(["1,11,21,2,12,22"]);
  });
});

describe("instances handed to a task", () => {
  it("hold the instance that made them: new Boss(this)", () => {
    expect(lines(`class Boss {
  constructor(public game: Game, public hp: number) {}
  async fight() { while (this.hp > 0) await nextFrame(); this.game.score += 100; }
}
class Game {
  score = 0;
  async round(no: number) {
    const boss = new Boss(this, no + 2);
    start(boss.fight());
    while (boss.hp > 0) { boss.hp--; await nextFrame(); }
    await nextFrame();
    print(\`round \${no}: \${this.score}\`);
  }
}
program(async () => { const g = new Game(); let no = 0; while (no < 3) { no++; await g.round(no); } });`)).toEqual(["round 1: 100", "round 2: 200", "round 3: 300"]);
    expect(lines(`class Mob { constructor(public game: Game, public hp: number) {} async live() { while (this.hp > 0) { this.hp--; await nextFrame(); } this.game.dead++; } }
class Game { dead = 0; mobs: Mob[] = []; add(hp: number) { const m = new Mob(this, hp); this.mobs.push(m); start(m.live()); } }
program(async () => { const g = new Game(); let n = 0; while (n < 3) { n++; g.add(n); } for (let i = 0; i < 8; i++) await nextFrame(); print(\`dead \${g.dead} of \${g.mobs.length}\`); });`)).toEqual(["dead 3 of 3"]);
    expect(lines(`class Mob { constructor(public g: Game, public hp: number) {} hurt() { this.hp--; if (this.hp === 0) this.g.kills++; } }
class Game { kills = 0; mobs: Mob[] = []; add(hp: number) { this.mobs.push(new Mob(this, hp)); } }
program(() => { let n = 0; while (n < 3) n++; const g = new Game(); g.add(1); g.add(n - 2); for (const m of g.mobs) m.hurt(); print(\`\${g.kills}\`); });`)).toEqual(["2"]);
  });
  it("are searched, taken apart and walked as any are", () => {
    expect(lines(`class Mob {
  hp = 3;
  constructor(public id: number) {}
  async live() { while (this.hp > 0) { this.hp--; await nextFrame(); } print(\`\${this.id} dead\`); }
}
program(async () => {
  const mobs: Mob[] = [];
  let n = 0;
  while (n < 3) { mobs.push(new Mob(n)); n++; }
  start(mobs[0].live());
  const last = mobs.find((m) => m.id === 2);
  if (last) print(\`\${last.hp}\`);
});`)).toEqual(["3", "0 dead"]);
    expect(lines(`class Mob { hp = 2; constructor(public id: number) {} async live() { while (this.hp > 0) { this.hp--; await nextFrame(); } } }
program(async () => { const mobs: Mob[] = []; let n = 0; while (n < 3) { mobs.push(new Mob(n)); n++; } start(mobs[0].live()); const m = mobs.find((x) => x.id === 1)!; print(\`\${m.id}\`); });`)).toEqual(["1"]);
    expect(lines(`class Mob { hp = 2; constructor(public id: number) {} async live() { while (this.hp > 0) { this.hp--; await nextFrame(); } } }
const show = ({ id, hp }: Mob) => { print(\`\${id} \${hp}\`); };
program(async () => { const mobs: Mob[] = []; let n = 0; while (n < 3) { mobs.push(new Mob(n)); n++; } start(mobs[0].live()); mobs.forEach(({ id }) => { print(\`\${id}\`); }); });`)).toEqual(["0", "1", "2"]);
    expect(lines(`class Mine { fuse = 3; async tick() { while (this.fuse > 0) { this.fuse--; await nextFrame(); } } }
class Hero { hp = 3; constructor(public id: number) {} async regen() { for (let i = 0; i < 3; i++) { this.hp++; await nextFrame(); } } }
program(async () => {
  let n = 0;
  while (n < 2) { n++; const m = new Mine(); start(m.tick()); m.fuse++; await nextFrame(); }
  const hs: Hero[] = []; hs.push(new Hero(n)); hs.push(new Hero(n + 1));
  start(hs[0].regen());
  const h = hs.find((x) => x.id === 3); if (h) print(\`\${h.hp}\`);
});`)).toEqual(["3"]);
  });
  it("are of the classes the program makes, whatever others have their shape", () => {
    expect(lines(`class Mob {
  hp = 9;
  hit(k: number) { this.hp -= k; }
  async live() { while (this.hp > 0) await nextFrame(); print("dead"); }
}
class Armored extends Mob { hit(k: number) { this.hp -= k - 1; } }
program(async () => {
  let n = 0;
  while (n < 2) {
    n++;
    const m = new Mob();
    start(m.live());
    for (let i = 0; i < 5; i++) { m.hit(3); await nextFrame(); }
  }
});`)).toEqual(["dead", "dead"]);
    expect(lines(`class A { hp = 2; hit(k: number) { this.hp -= k; } async live() { while (this.hp > 0) await nextFrame(); print("dead"); } }
class B extends A { hit(k: number) { this.hp -= k + 1; } }
program(async () => { let n = 0; while (n < 2) { n++; const m = new A(); start(m.live()); await nextFrame(); m.hit(3); await nextFrame(); } });`)).toEqual(["dead", "dead"]);
    expect(lines(`class A { hp = 2; hit(k: number) { this.hp -= k; } async live() { while (this.hp > 0) await nextFrame(); print("dead"); } }
class Door { hp = 4; hit(k: number) { this.hp -= k * 2; } async live() { while (this.hp > 0) await nextFrame(); print("open"); } }
program(async () => { let n = 0; while (n < 2) { n++; const m = new A(); start(m.live()); await nextFrame(); m.hit(3); await nextFrame(); } });`)).toEqual(["dead", "dead"]);
  });
  it("may hold a list of texts, or be of a generic class", () => {
    expect(lines(`class Dialog {
  shown = 0;
  lines = ["Halt!", "Who goes there?", "Pass."];
  async run() { while (this.shown < 3) { print(this.lines[this.shown]); this.shown++; await nextFrame(); } }
}
async function talk() { const d = new Dialog(); await start(d.run()); print("done"); }
program(async () => { let n = 0; while (n < 2) { n++; await talk(); } });`)).toEqual(["Halt!", "Who goes there?", "Pass.", "done", "Halt!", "Who goes there?", "Pass.", "done"]);
    expect(lines(`class Cell<T> { constructor(public v: T) {} async show() { await nextFrame(); print(\`\${this.v}\`); } }
program(async () => {
  let n = 0;
  while (n < 2) { n++; const c = new Cell<number>(n); start(c.show()); c.v += 5; await nextFrame(); await nextFrame(); }
});`)).toEqual(["6", "7"]);
    expect(lines(`class Queue<T> { xs: T[] = []; add(x: T) { this.xs.push(x); } async drain() { for (const x of this.xs) { print(\`\${x}\`); await nextFrame(); } } }
async function go(k: number) { const q = new Queue<number>(); q.add(k); q.add(k + 1); await start(q.drain()); }
program(async () => { let n = 0; while (n < 2) { n++; await go(n); } });`)).toEqual(["1", "2", "2", "3"]);
    expect(lines(`const NAMES = ["x", "y", "z"];
class Wave { names = NAMES; left = 2; constructor(public id: number) {} async run() { while (this.left > 0) { print(\`\${this.id} \${this.names[this.left]}\`); this.left--; await nextFrame(); } } }
program(async () => { let n = 0; while (n < 2) { n++; const w = new Wave(n); await start(w.run()); } });`)).toEqual(["1 z", "1 y", "2 z", "2 y"]);
    expect(lines(`class Talk { lines = ["Halt!", "Pass."]; constructor(public id: number) {} async run() { for (let i = 0; i < 2; i++) { print(\`\${this.id} \${this.lines[i]}\`); await nextFrame(); } } }
program(async () => { let n = 0; while (n < 2) { n++; const d = new Talk(n); start(d.run()); } });`)).toEqual(["1 Halt!", "2 Halt!", "1 Pass.", "2 Pass."]);
  });
  it("may hold others, more than five deep", () => {
    expect(lines(`class A { v = 1; } class B { constructor(public a: A) {} b = 0; } class C { constructor(public q: B) {} c = 0; } class D { constructor(public q: C) {} d = 0; } class E { constructor(public q: D) {} e = 0; } class H { constructor(public q: E) {} h = 0; async go() { await nextFrame(); this.h++; } }
program(async () => { let n = 0;
  while (n < 2) { n++; const x = new H(new E(new D(new C(new B(new A()))))); start(x.go()); await nextFrame(); await nextFrame(); print(\`\${x.h}\`); } });`)).toEqual(["1", "1"]);
  });
  it("are kept by value when nothing writes their fields, though a record has the same", () => {
    expect(lines(`class V { constructor(readonly x: number, readonly y: number) {} add(o: V) { return new V(this.x + o.x, this.y + o.y); } }
program(() => {
  let n = 0; while (n < 3) n++;
  const path: V[] = []; let i = 0; while (i < 1100) { path.push(new V(i, 1)); i++; }
  let c = new V(0, 0); for (const p of path) c = c.add(p);
  const cam = { x: 5, y: 6 }; cam.x += n;
  print(\`\${c.x} \${c.y} \${cam.x}\`);
});`)).toEqual(["604450 1100 8"]);
    expect(lines(`class V { constructor(readonly x: number, readonly y: number) {} add(o: V) { return new V(this.x + o.x, this.y + o.y); } }
class Tag { constructor(readonly x: string, readonly k: number) {} }
program(() => {
  let n = 0; while (n < 3) n++;
  let c = new V(0, 0); c = c.add(new V(n, 2));
  let t = new Tag("a", 1); if (n > 2) t = new Tag("b", n);
  const cam = { x: 5, y: 6 }; cam.x += n;
  const row = { x: "q", k: 1 }; row.k++;
  print(\`\${c.x} \${c.y} \${t.x} \${t.k} \${cam.x} \${row.k}\`);
});`)).toEqual(["3 2 b 3 8 2"]);
  });
});

describe("what a start() is handed", () => {
  it("is each turn's own, however many variables the task shares with the loop", () => {
    expect(lines(`program(async () => {
  let n = 0;
  while (n < 2) {
    n++;
    let a = n, b = n, c = n, d = n, e = n, f = n, g = n;
    start(async () => { await nextFrame(); await nextFrame(); print(\`\${a} \${b} \${c} \${d} \${e} \${f} \${g}\`); });
    a += 10; b += 10; c += 10; d += 10; e += 10; f += 10; g += 10;
    await nextFrame();
  }
});`)).toEqual(["11 11 11 11 11 11 11", "12 12 12 12 12 12 12"]);
    expect(lines(`program(async () => { let round = 0;
  while (round < 2) { round++;
    let kills = 0, gold = round * 10, wave = round, left = 3, x = 10, y = 20, bonus = 5;
    start(async () => { for (let i = 0; i < 3; i++) await nextFrame(); print(\`\${kills} \${gold} \${wave} \${left} \${x} \${y} \${bonus}\`); });
    kills += round; gold += 5; wave += 1; left -= round; x += round; y += round; bonus += round;
    await nextFrame(); await nextFrame(); } });`)).toEqual(["1 15 2 2 11 21 6", "2 25 3 1 12 22 7"]);
    expect(lines(`class Hero { hp = 5; } class Boss { rage = 0; } class Cam { x = 0; } class Hud { line = 0; } class Clock { t = 0; } class Bag { gold = 0; } class Gate { open = 0; }
program(async () => { let n = 0;
  while (n < 2) { n++;
    const hero = new Hero(), boss = new Boss(), cam = new Cam(), hud = new Hud(), clock = new Clock(), bag = new Bag(), gate = new Gate();
    start(async () => { await nextFrame(); await nextFrame(); print(\`\${hero.hp} \${boss.rage} \${cam.x} \${hud.line} \${clock.t} \${bag.gold} \${gate.open}\`); });
    hero.hp += n; boss.rage += n; cam.x += n; hud.line += n; clock.t += n; bag.gold += n; gate.open += n;
    await nextFrame(); } });`)).toEqual(["6 1 1 1 1 1 1", "7 2 2 2 2 2 2"]);
  });
  it("is worked out left to right", () => {
    expect(lines(`program(async () => { let n = 0; while (n < 3) n++; let left = 5; let who = "a" + n;
function take(): number { left -= 1; who += "!"; return left; }
async function wave(k: number, name: string) { await nextFrame(); print(\`\${k} \${name}\`); }
start(wave(take(), \`wave \${left}\`));
start(wave(left--, \`wave \${left}\`));
start(wave(take(), who));
await wave(take(), \`wave \${left}\`);
});`)).toEqual(["1 wave 1", "4 wave 4", "4 wave 3", "2 a3!!"]);
    expect(lines(`program(async () => { let n = 0; while (n < 3) n++; let id = 0;
  async function wave(k: number, name: string) { await nextFrame(); print(\`\${k} \${name}\`); }
  start(wave(++id, \`wave \${id}\`)); await nextFrame(); await nextFrame();
  start(wave(++id, \`wave \${id}\`)); await nextFrame(); await nextFrame();
});`)).toEqual(["1 wave 1", "2 wave 2"]);
  });
  it("may be a text that is one of the script's, which the function goes on to change", () => {
    expect(lines(`program(() => {
  let n = 0; while (n < 3) n++;
  let mode = "idle"; if (n > 5) mode = "off";
  const go = (from: string) => { print(from); mode = "run"; };
  go(mode); print(mode);
});`)).toEqual(["idle", "run"]);
    expect(lines(`program(() => {
  let n = 0; while (n < 3) n++;
  let mode = "idle"; if (n > 5) mode = "off";
  const go = (from: string) => { const r = from + "!"; mode = "run"; return r; };
  print(go(mode)); print(mode);
});`)).toEqual(["idle!", "run"]);
    expect(lines(`program(async () => { let n = 0; while (n < 3) n++; let w = "ab"; if (n > 2) w = "cab"; async function slow(x: string) { await nextFrame(); print(x); } async function f() { await slow(w); } start(f()); });`)).toEqual(["cab"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++; let w = "ab"; if (n > 2) w = "cab"; function f(x: string) { w = "zz"; print(x); } f(w); print(w); });`)).toEqual(["cab", "zz"]);
    expect(lines(`program(() => { let n = 0; while (n < 3) n++;
  let mode = "idle"; if (n > 5) mode = "off";
  function go(from: string) { mode = "run"; print(from); print(from + n); }
  go(mode); print(mode); });`)).toEqual(["idle", "idle3", "run"]);
  });
});

describe("once() and rose() in a task that can be started again", () => {
  const WAVE = "async function wave(n: number) {\n let t = 0;\n while (t < 3) {\n  if (once(t >= 1)) print(`wave ${n}`);\n  t++; await nextFrame(); } }\n";
  const marks = (body: string, top = WAVE, owner = "") => { const r = compile(`${top}program(async () => { ${body} }${owner});`); expect(r.diagnostics.map((d) => d.message)).toEqual([]); return r.hints.filter((h) => / kept between /.test(h.label)); };
  const LOOP = "let n = 0; while (n < 3) { n++; await start(wave(n)); }";
  it("are marked, one mark a line, with what to write instead, which is right", () => {
    expect(marks(LOOP).map((h) => `${h.line}: ${h.label}: ${h.note}`)).toEqual(["4: once() kept between tasks: This task can be started again, and once() does not begin anew with it: one that is started after another has ended finds what that one saw, and those that run at the same time have one each. For once in each task, use a variable made in the task: let said = false; … if (!said && …) { said = true; … }. Made outside the task, it is one for all of them."]);
    expect(lines(`${WAVE}program(async () => { ${LOOP} });`)).toEqual(["wave 1"]);
    const own = WAVE.replace("let t = 0;", "let t = 0; let said = false;").replace("if (once(t >= 1)) print(`wave ${n}`);", "if (!said && t >= 1) { said = true; print(`wave ${n}`); }");
    expect(lines(`${own}program(async () => { ${LOOP} });`)).toEqual(["wave 1", "wave 2", "wave 3"]);
    expect(lines(`let said = shared(false);\n${own.replace(" let said = false;", "")}program(async () => { ${LOOP} });`)).toEqual(["wave 1"]);
    expect(marks(LOOP, own)).toEqual([]);
    const rose = WAVE.replace("once(t >= 1)", "rose(t === 1)"), was = WAVE.replace("let t = 0;", "let t = 0; let was = false;").replace("if (once(t >= 1)) print(`wave ${n}`);", "const now = t === 1; if (now && !was) { print(`wave ${n}`); } was = now;");
    expect(marks(LOOP, rose)[0].note).toContain("let was = false; … const now = …; if (now && !was) { … } was = now;");
    expect(lines(`${was}program(async () => { ${LOOP} });`)).toEqual(["wave 1", "wave 2", "wave 3"]);
  });
  it("are marked wherever the start() runs again, and not where it runs once", () => {
    const wait = "await nextFrame();";
    for (const body of ["let n = 0; while (n < 3) { n++; start(wave(n), { max: 1 }); await sleep(frames(4)); }", `let n = 0; while (n < 3) { n++; void wave(n); ${wait} }`, `let n = 0; while (n < 4) { n++; if (rose(n === 2)) start(wave(n)); ${wait} }`,
      `let n = 0; while (n < 3) { n++; switch (n) { case 2: start(wave(n)); break; default: print("d"); } ${wait} }`]) expect(marks(body).map((h) => h.line), body).toEqual([4]);
    for (const body of ["start(wave(1)); start(wave(2));", "for (let n = 1; n <= 3; n++) await start(wave(n));", "let n = 0; while (n < 3) { n++; await wave(n); }", `let n = 0; while (true) { n++; if (n === 2) { start(wave(n)); break; } ${wait} }`,
      `let n = 0; while (n < 4) { n++; if (n > 0 && once(n >= 2)) start(wave(n)); ${wait} }`, `let n = 0; while (n < 3) { n++; if (once(n > 1)) print("x"); ${wait} } start(wave(4));`, `start(async () => { let n = 0; while (n < 3) { n++; if (once(n > 1)) print("x"); ${wait} } });`]) expect(marks(body), body).toEqual([]);
  });
  it("are not where an if starts it once in all: its test is made false with the start(), and nothing makes it true again", () => {
    const at = (body: string) => marks(`let k = 0, out = false, phase = 1, n = 0; ${body}`, `${WAVE}class B { out = false; }\n`), every = (body: string) => at(`while (true) { k++; ${body} await nextFrame(); }`);
    for (const body of ["if (!out && k >= 5) { out = true; start(wave(k)); }", "if (!out && k >= 5) { start(wave(k)); out = true; }", "if (k > 2) { if (out === false) { print(\"go\"); out = true; await nextFrame(); start(wave(k)); } }",
      "if (phase === 1 && k >= 5) { phase = 2; start(wave(1)); } if (phase === 2 && k >= 15) { phase = 3; start(wave(2)); }", "n++; if (n === 5) start(wave(n));"]) expect(every(body), body).toEqual([]);
    expect(at("const b = new B(); while (true) { if (!b.out) { b.out = true; start(wave(1)); } await nextFrame(); }")).toEqual([]);
    expect(at("const go = () => { if (!out) { out = true; start(wave(1)); } }; while (true) { k++; if (k % 9 === 0) go(); await nextFrame(); }")).toEqual([]);
    const GUARD = "if (!out && k % 9 === 5) { out = true; start(wave(k)); }";
    for (const body of [`${GUARD} if (k === 20) out = false;`, `${GUARD} if (k === 20) out = !out;`, `const again = () => { out = false; }; ${GUARD} if (k === 20) again();`, "let seen = false; if (!seen && k % 9 === 5) { seen = true; start(wave(k)); }", "if (!out && k % 9 === 5) { if (k > 20) out = true; start(wave(k)); }",
      "if (!out || k === 20) { out = true; start(wave(k)); }", "if (!out && k % 9 === 5) { start(wave(k)); if (k < 20) { await nextFrame(); continue; } out = true; }", "if (phase === 1 && k % 9 === 5) { phase = 2; start(wave(k)); } if (phase === 2 && k % 9 === 7) phase = 1;", "if (phase === 1 && k % 9 === 5) { phase = 2; start(wave(k)); } if (k % 9 === 7) phase--;",
      // (Set back where the if that asked it is still being done.)
      "if (!out) { if (k % 9 === 5) { out = true; start(wave(k)); } if (k % 9 > 3) out = false; }", "if (!out && k % 9 === 5) { out = true; start(wave(k)); if (k > 3) out = false; }", "const go = () => { if (phase === 1) { phase = 2; start(wave(k)); } }; if (phase === 1 && k % 9 === 5) { go(); phase = 1; }",
      "n++; if (n === 5) start(wave(n)); if (n === 9) n = 0;", "if (k % 9 === 5) n++; if (n === 1) start(wave(n));", "n++; if (n >= 5) start(wave(n));", "const b = new B(); if (!b.out) { b.out = true; start(wave(k)); }"]) expect(every(body).map((h) => h.line), body).toEqual([4]);
    expect(at("const a = new B(), b = new B(); while (true) { if (!b.out) { a.out = true; start(wave(1)); } await nextFrame(); }").length).toBe(1);
    expect(at("const a = new B(), b = a; while (true) { k++; if (!b.out) { b.out = true; start(wave(1)); } if (k === 20) a.out = false; await nextFrame(); }").length).toBe(1);
    expect(at("start(async () => { await sleep(frames(20)); out = false; }); while (true) { k++; if (!out) { out = true; start(wave(k)); } await nextFrame(); }").length).toBe(1);
  });
  it("are marked in an event's handler that waits, in words of its own, and not in one that does not", () => {
    const on = (handler: string) => marks(`let kills = 0; on.killed({ owner: P8 }, ${handler}); while (true) await nextFrame();`, "", ", { owner: P1 }");
    const WAITS = "async () => { kills++; if (once(kills >= 2)) { print(\"two\"); await nextFrame(); } }";
    expect(on(WAITS).map((h) => `${h.label}: ${h.note}`)).toEqual(["once() kept between events: This handler waits, and once() does not begin anew with each event: one that comes after another has ended finds what that one saw, and those that run at the same time have one each. For once in all, use a variable made outside the handler: let said = false; … if (!said && …) { said = true; … }. Made in the handler, it begins anew with each event."]);
    expect(on(`${WAITS}, { max: 1 }`)[0].note).toContain("finds what that one saw. For once in each event, use a variable made in the handler");
    expect(on("async () => { kills++; if (rose(kills % 2 === 0) || once(kills >= 2)) { print(\"two\"); await nextFrame(); } }").map((h) => h.label).sort()).toEqual(["once() kept between events", "rose() kept between events"]);
    const idle = "async () => { kills++; if (once(kills >= 2)) print(\"two\"); }";
    expect(on(idle).map((h) => `${h.label}: ${h.note}`)).toEqual(["once() kept between events: This handler is async and never waits. Each event is a task of its own all the same, and those that come in the same frame have a once() each. Take the async away, and it is one for all of them."]);
    expect(on(`${idle}, { max: 1 }`)).toEqual([]);
    expect(on("() => { kills++; if (once(kills >= 2)) print(\"two\"); }")).toEqual([]);
    expect(on("async () => { kills++; if (kills >= 2) { print(\"two\"); await nextFrame(); } }")).toEqual([]);
  });
});

describe("a class-typed field a task replaces", () => {
  it("is that task's instance's, however many are started", () => {
    expect(lines(`class Vec { constructor(public x: number) {} add(o: Vec) { return new Vec(this.x + o.x); } }
class Ball { pos = new Vec(0); vel = new Vec(1); async roll() { this.pos = this.pos.add(this.vel); await nextFrame(); print(\`ball \${this.pos.x}\`); } }
program(async () => { const a = new Ball(), b = new Ball(); b.vel.x = 10; start(a.roll()); start(b.roll()); for (let i = 0; i < 6; i++) await nextFrame(); });`)).toEqual(["ball 1", "ball 10"]);
    expect(lines(`class Item { constructor(public name: string, public price: number) {} }
class Shop { item = new Item("sword", 10); sold = 0;
  async restock(name: string, price: number) { await nextFrame(); this.item = new Item(name, price); this.sold++; await nextFrame(); await nextFrame(); print(\`\${this.item.name} \${this.item.price} \${this.sold}\`); } }
program(async () => {
  const west = new Shop(), east = new Shop();
  start(west.restock("axe", 20)); start(east.restock("bow", 30));
  for (let i = 0; i < 8; i++) await nextFrame();
});`)).toEqual(["axe 20 1", "bow 30 1"]);
    expect(lines(`class V2 { constructor(public x: number) {} plus(o: V2) { return new V2(this.x + o.x); } }
class Ball { pos = new V2(0); vel: V2; hits = 0; constructor(v: number) { this.vel = new V2(v); } async fly(n: number) { for (let i = 0; i < n; i++) { this.pos = this.pos.plus(this.vel); await nextFrame(); if (this.pos.x > 5) { this.vel = new V2(-this.vel.x); this.hits++; } } print(\`\${this.pos.x} \${this.hits}\`); } }
program(async () => { for (let i = 1; i <= 2; i++) start(new Ball(i).fly(8)); const b = new Ball(3); await b.fly(4); print(\`main \${b.pos.x}\`); });`)).toEqual(["0 1", "main 0", "4 1", "-4 1"]);
  });
  it("is, when the constructor makes it, or the task replaces what it was handed", () => {
    expect(lines(`class V2 { constructor(public x: number) {} plus(o: V2) { return new V2(this.x + o.x); } }
class Shot { pos: V2; constructor(x: number) { this.pos = new V2(x); } async fly() { for (let i = 0; i < 3; i++) { this.pos = this.pos.plus(new V2(1)); await nextFrame(); } print(\`\${this.pos.x}\`); } }
program(async () => { start(new Shot(10).fly()); start(new Shot(20).fly()); });`)).toEqual(["13", "23"]);
    expect(lines(`class Node2 { constructor(public v: number, public depth: number) {} next() { return new Node2(this.v * 2, this.depth + 1); } }
program(async () => { async function go(at: Node2, name: string) { while (at.depth < 3) { at = at.next(); await nextFrame(); } print(\`\${name} \${at.v}\`); }
 start(go(new Node2(1, 0), "a")); start(go(new Node2(10, 1), "b")); for (let i = 0; i < 6; i++) await nextFrame(); start(go(new Node2(100, 0), "c")); for (let i = 0; i < 6; i++) await nextFrame(); print("end"); });`)).toEqual(["b 40", "a 8", "c 800", "end"]);
  });
  it("is, across a wait, of an instance whose class has a constructor or a base", () => {
    expect(lines(`class V2 { constructor(public x: number) {} plus(o: V2) { return new V2(this.x + o.x); } }
class Body { pos: V2; constructor(x: number) { this.pos = new V2(x); } }
class Ball extends Body { constructor(x: number, public v: number) { super(x); } step() { this.pos = this.pos.plus(new V2(this.v)); } }
program(async () => { const a = new Ball(0, 1), b = new Ball(0, 10); for (let i = 0; i < 3; i++) { a.step(); await nextFrame(); b.step(); await nextFrame(); } print(\`\${a.pos.x} \${b.pos.x}\`); });`)).toEqual(["3 30"]);
    expect(lines(`class Node { next: Node | null = null; constructor(public v: number) {} }
class Q { head: Node | null = null; size: number; constructor(n: number) { this.size = 0; for (let i = 0; i < n; i++) { const x = new Node(i); x.next = this.head; this.head = x; this.size++; } } pop() { const h = this.head; if (!h) return -1; this.head = h.next; this.size--; return h.v; } }
program(async () => { const q = new Q(4); await nextFrame(); const r = new Q(2); await nextFrame(); print(\`\${q.pop()} \${q.pop()} \${r.pop()}\`); await nextFrame(); const z = new Node(99); await nextFrame(); print(\`\${q.pop()} \${q.pop()} \${q.pop()} \${r.pop()} \${z.v}\`); });`)).toEqual(["3 2 1", "1 0 -1 0 99"]);
  });
});

describe("a loop that cancels a task", () => {
  const top = `const t = start(async () => { await sleep(frames(20)); print("never"); }); let k = 0;`;
  it("is left once the task runs no longer, however it asks", () => {
    for (const [loop, k] of [["while (true) { if (!t.running) break; t.cancel(); k++; }", 1], ["while (t.running) { t.cancel(); k++; }", 1], ["while (k < 12 && t.running) { t.cancel(); k++; }", 1], ["for (; t.running; k++) t.cancel();", 1],
      ["while (true) { if (!t.running) break; k++; if (k === 3) t.cancel(); }", 3], ["const stop = () => { t.cancel(); }; while (true) { if (!t.running) break; stop(); k++; }", 1]] as const)
      expect([loop, lines(`program(async () => { ${top} ${loop} print(\`\${k}\`); });`)]).toEqual([loop, [`${k}`]]);
  });
  it("is refused where the round starts it again", () => {
    const w = `const w = async () => { await sleep(frames(20)); print("never"); };`;
    for (const source of ["let t = start(w()); while (true) { await sleep(frames(2)); while (t.running) { t.cancel(); t = start(w()); } }", "let t = start(w()); do { t.cancel(); t = start(w()); } while (t.running);", "let n = 0; for (let t = start(w()); t.running; n++) { t.cancel(); t = start(w()); }",
      "let t = start(w()); const step = () => { t.cancel(); t = start(w()); }; while (t.running) step();", "let t = start(w()); const u = start(w()); while (t.running) { t.cancel(); t = u; }"])
      expect([source, compile(`${w} program(async () => { ${source} });`).diagnostics.map((d) => d.message)]).toEqual([source, [expect.stringMatching(/^This loop's condition never changes inside it/)]]);
    expect(compile(`${w} class A { job = start(w()); again() { while (this.job.running) { this.job.cancel(); this.job = start(w()); } } } program(async () => { const a = new A(); a.again(); });`).diagnostics).toHaveLength(1);
    expect(lines(`${w} program(async () => { const t = start(w()); while (t.running) { t.cancel(); start(async () => { print("other"); }); } print("end"); });`)).toEqual(["end", "other"]);
  });
  it("is refused where it cancels another, or may not come to it", () => {
    for (const loop of ["while (true) { if (!t.running) break; }", "const q = start(async () => { await sleep(frames(9)); }); while (true) { if (!t.running) break; q.cancel(); }", "while (true) { if (t.running) break; t.cancel(); }",
      "if (random(1) === 1) k = 3; while (true) { if (!t.running) break; if (k === 3) t.cancel(); }", "while (true) { if (minerals(P1) > 50) continue; if (!t.running) break; t.cancel(); }"])
      expect([loop, compile(`program(async () => { ${top} ${loop} });`).diagnostics.map((d) => d.message)]).toEqual([loop, [expect.stringMatching(/^Nothing in this loop changes what it asks before it breaks/)]]);
  });
});

describe("an instance made in an unrolled loop", () => {
  it("is each turn's own, handed to a start() or not", () => {
    expect(lines(`class Creep { hp: number; constructor(public lane: number, hp: number) { this.hp = hp; } async march() { for (let i = 0; i < 2; i++) { await nextFrame(); this.hp -= this.lane; } print(\`lane \${this.lane} hp \${this.hp}\`); } }
program(async () => { for (const lane of [1, 2, 3]) start(new Creep(lane, 10 * lane).march()); await nextFrame(); print("all out"); });`)).toEqual(["all out", "lane 1 hp 8", "lane 2 hp 16", "lane 3 hp 24"]);
    expect(lines(`class Row { constructor(public id: number) {} show() { print(\`row \${this.id}\`); } }
program(() => { for (const n of [1, 2, 3]) new Row(n).show(); });`)).toEqual(["row 1", "row 2", "row 3"]);
  });
});
