/**
 * What a map of our own takes for instances kept by reference and handed to tasks: a cell's index is spread into the
 * fields that address it only as far as the array goes, a slot's temporaries are its own, and the rows given back share
 * the queue's column. Each script is walked from the built map's bytes too: a smaller map prints the same.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { simulatePrograms } from "../compiler/simulateIr";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib();
const NAMES = defaultScriptNames();
const compiled = (source: string) => {
  const r = compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
  expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  return r;
};
const simulated = (source: string, frames: number) => { const r = compiled(source); return simulatePrograms(r.ir, frames, { strings: r.strings }).events.flatMap((e) => (e.text !== undefined ? [e.text] : [])); };
/** The lines both the simulator and the built map print, and the bytes of the map's programs. */
function built(source: string, frames: number): { lines: string[]; bytes: number } {
  const out = buildOwnMap({ chk: scenario(), compiled: compiled(source) });
  if (isRefused(out)) throw new Error(out.refused);
  const lines = walkBuiltMap(out.chk, out.stats.players, out.stats.entries, frames).printed.map((p) => p.text);
  expect(lines).toEqual(simulated(source, frames));
  return { lines, bytes: out.stats.payloadBytes };
}

describe("the size of a map of our own", () => {
  it("an index stepped from outside an array into it, past its end and back, reads and writes the right cells", () => {
    const { lines } = built(`program(() => { const a = [3, 1, 4, 1, 5]; let i = -3; let s = 0;
      while (i < 9) { if (i >= 0 && i < 5) { s += a[i] * 10; a[i] += i; a[i] = a[i] * 2; } i++; }
      while (i > -9) { i -= 1; if (i < 5 && i >= 0) { s += a[i]; a[i] = s; } }
      let k = i + 1033; k -= 1022; let j = k; if (j >= 0 && j < 5) a[j] = 77; j = s; if (j >= 0 && j < 5) a[j] = 78;
      print(\`\${s} \${k} \${a.join(",")}\`); });`, 2);
    expect(lines).toEqual(["188 2 188,182,77,166,158"]);
    // An index read from a cell, outside the array, and stepped into it where it is: every bit of it counts.
    expect(built(`program(() => { const a = [3, 1, 4, 1, 5], q = [-1, -7, 1030, 9]; let r = 0; let n = 0; while (n < 4) n++;
      while (r < n) { let i = q[r]; let s = 0; let t = 0; while (t < 12) { i += r === 2 ? -250 : r === 3 ? -2 : 1; if (i >= 0 && i < 5) { s += a[i]; a[i] += r; } t++; } print(\`\${s} \${i}\`); r++; } print(a.join(",")); });`, 2).lines).toEqual(["14 11", "14 5", "0 -1970", "4 -15", "4,5,5,5,6"]);
  });

  it("an instance handed to a start() in a loop: each task's own, in a map of a sensible size", () => {
    const { lines, bytes } = built(`class Boss { hp = 5; phase = 1; rage = 0; constructor(public id: number) {}
      async think() { while (this.hp > 0) { this.rage++; if (this.rage > 2) { this.phase = 2; this.rage = 0; } await nextFrame(); } print(\`boss \${this.id} down in phase \${this.phase}\`); } }
      program(async () => { let round = 0; while (round < 3) { round++; const boss = new Boss(round); const t = start(boss.think()); while (t.running) { boss.hp--; await nextFrame(); } print(\`round \${round} over\`); } });`, 40);
    expect(lines).toEqual([1, 2, 3].flatMap((n) => [`boss ${n} down in phase 2`, `round ${n} over`]));
    expect(bytes).toBeLessThan(1_200_000);
  });

  it("several tasks at once, each with what it works out in a step of its own", () => {
    const { lines, bytes } = built(`class Game { score = 0; }
      class Mob { hp = 2; pos = { x: 0, y: 0 }; constructor(public g: Game, public id: number) {} async run() { while (this.hp > 0) { this.hp--; this.pos.x += this.id; this.pos.y -= 1; await nextFrame(); } this.g.score += this.pos.x * 10 + this.id; } }
      async function go(u: Mob) { await u.run(); print(\`\${u.id}: \${u.pos.x} \${u.pos.y} \${u.g.score > 0}\`); }
      program(async () => { const g = new Game(); let n = 0; while (n < 5) { n++; const u = new Mob(g, n); start(go(u)); u.hp++; } await sleep(frames(9)); print(\`\${g.score}\`); });`, 14);
    expect(lines).toEqual([1, 2, 3, 4, 5].map((n) => `${n}: ${3 * n} -3 true`).concat(["465"]));
    expect(bytes).toBeLessThan(2_700_000);
  });

  it("rows given back are made again, a thousand let go of at one wait", () => {
    expect(simulated(`class N { v = 0; next: N | null = null; constructor(v: number) { this.v = v; } }
      program(async () => { let r = 0; while (r < 4) { let t: N | null = null; let i = 0; while (i < 1000) { const x = new N(i + r); x.next = t; t = x; i++; } let s = 0; for (let y = t; y; y = y.next) s += y.v; print(\`\${s}\`); t = null; await nextFrame(); await nextFrame(); r++; } });`, 20)).toEqual([0, 1, 2, 3].map((r) => `${499500 + 1000 * r}`));
  });

  it("a one-line number function called twice in a line stays in it", () => {
    const { lines, bytes } = built(`const scale = (v: number, from: number, to: number) => Math.floor(v * to / from);
      program(() => { let hp = 30, mana = 12; while (hp > 25) { hp--; mana++; } print(\`HP \${scale(hp, 40, 10)} MP \${scale(mana, 50, 10)}\`); });`, 2);
    expect(lines).toEqual(["HP 6 MP 3"]);
    expect(bytes).toBeLessThan(70_000);
  });

  it("the watch of the units, its triggers at an even distance: a listener for one event, and for every one", () => {
    const bytes = (listeners: string) => { const out = buildOwnMap({ chk: scenario(), compiled: compiled(`program(async () => { ${listeners} });`) }); if (isRefused(out)) throw new Error(out.refused); return out.stats.payloadBytes; };
    const killed = "on.killed((u, by) => print(`${u.type} by ${by}`));", order = "on.order((u, o) => print(`${o}`));", attacked = "on.attacked((u, n) => print(`${n}`));";
    expect(bytes(killed)).toBeLessThan(1_200_000);
    expect(bytes(order)).toBeLessThan(1_000_000);
    // (A map that hears less is no larger: on.killed() alone was half a megabyte more than with on.attacked() beside it.)
    expect(bytes(killed)).toBeLessThan(1.01 * bytes(killed + attacked));
  });
});
