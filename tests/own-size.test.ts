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
import { emitBody, tooLarge } from "../compiler/backend/emit";
import type { VarDecl } from "../compiler/ir";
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
/** The lines both the simulator and the built map print, the bytes of the map's programs, and what its frames cost. */
function built(source: string, frames: number): { lines: string[]; bytes: number; work: number[] } {
  const out = buildOwnMap({ chk: scenario(), compiled: compiled(source) });
  if (isRefused(out)) throw new Error(out.refused);
  const { printed, work } = walkBuiltMap(out.chk, out.stats.players, out.stats.entries, frames), lines = printed.map((p) => p.text);
  expect(lines).toEqual(simulated(source, frames));
  return { lines, bytes: out.stats.payloadBytes, work };
}

describe("the size of a map of our own", () => {
  it("what is pushed after a grid's pop(), or after a length worked out from the length, goes to the end of the list", () => {
    const { lines } = built(`program(() => { const P: number[][] = [[6, 0], [1, 8], [2, 2]]; P.pop(); P.push([3, 3]); print(P.map((r) => r.join()).join(" ")); P.pop(); P.pop(); P.push([4, 5]); P.push([7, 9]); print(P.map((r) => r.join()).join(" "));
      const xs = [1, 2, 3, 4]; xs.length = xs.length - 2; xs.push(9); print(xs.join()); const q: [number, number][] = [[1, 2], [3, 4]]; q.pop(); q.push([5, 6]); print(\`\${q[0][0]} \${q[1][0]} \${q[1][1]} \${q.length}\`); });`, 6);
    expect(lines).toEqual(["6,0 1,8 3,3", "6,0 4,5 7,9", "1,2,9", "1 5 6 2"]);
  });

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

  // ── scripts that came to maps of tens and hundreds of megabytes, or to no map at all ──

  const size = (source: string): number => { const out = buildOwnMap({ chk: scenario(), compiled: compiled(source) }); if (isRefused(out)) throw new Error(out.refused); return out.stats.payloadBytes; };

  it("a number in a text that takes a loop or a call to work out is a number in its place, and brings nothing that keeps texts", () => {
    // (202 KB: made as a text, for 150 KB of what every made text needs.)
    const maxed = built("program(() => { let n = 0; while (n < 12) n += 5; const xs = [n, 40]; print(`${Math.max(...[n, 4])} ${Math.min(3, ...[n, 4], 9)} ${Math.max(...xs)} ${Math.min(...xs.map((x) => x - 1))}`); });", 4);
    expect(maxed.lines).toEqual(["15 3 40 14"]);
    expect(maxed.bytes).toBeLessThan(80_000);
    // (What stands before it in the text is read first.)
    const T = "class T { hp = 5; hurt(n: number) { this.hp -= n; return this; } }\n";
    expect(built(`${T}program(() => { const t = new T(); let k = 1; print(\`\${t.hp} \${t.hurt(k + 1).hp} \${t.hp}\`); print(\`\${k++} \${[k, 4].map((x) => x * 2)[0]} \${k}\`); });`, 4).lines).toEqual(["5 3 3", "1 4 2"]);
    expect(built(`const hit = (h: { hp: number; n: number }, by: number) => { h.hp -= by; h.n++; return h; };
      program(() => { const hs = [{ hp: 9, n: 0 }, { hp: 7, n: 0 }]; let i = 0; while (i < 2) { print(\`\${hs[i].hp} \${hit(hs[i], i + 1).hp} \${hs[i].hp} \${hit(hs[i], 2).n} \${hs[i].n}\`); i++; } });`, 4).lines).toEqual(["9 8 8 2 2", "7 5 5 2 2"]);
  });

  it("a unit kept from one kill to the next, in a handler that waits, whose fields the next one reads", () => {
    // (25 MB, and 13 s to compile: a write of `other` in each of 128 copies filled each of 769 places that read it.)
    expect(size(`program(async () => { let boss = null as Unit | null; let other = null as Unit | null; let n = 0;
      on.killed(async (u, by) => { print((other ? other.owner === P1 : false) ? "yes" : "no"); if (n > 3) boss = first({ owner: P3 }); await sleep(frames(2)); other = boss; });
      while (true) { await nextFrame(); n += 1; } }, { owner: P1 });`)).toBeLessThan(6_000_000);
  });

  it("a product of what one handler works out from what another keeps", () => {
    // (268 MB: `u.type` had 209,305 places.)
    expect(size(`program(async () => { let x = 0, y = 0, z = 0;
      on.killed((u, by) => { for (let i = 0; i < 3; i++) { z = u.type; } });
      on.killed((u, by) => { y = x - z; x = z % 2; for (let i = 0; i < 4; i++) { if (y * y !== 0) x++; } }); }, { owner: P1 });`)).toBeLessThan(3_000_000);
  });

  it("a product worked out in each turn of a loop that is written out", () => {
    // (17 MB: each of 300 products went into each of 301 places.)
    const { bytes } = built(`program(async () => { let n = 0, k = 1;
      for (const c of [1, 2, 3]) for (const a of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) for (const b of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) { k *= n + b; if (a === 10 && b === 10) print(\`\${c} \${k}\`); }
      while (true) { n += k; print(\`\${n}\`); await sleep(frames(1)); } }, { owner: P1 });`, 4);
    expect(bytes).toBeLessThan(2_000_000);
  });

  it("centerLocation() and a list of rows in a handler that waits", () => {
    // (31 MB and 90 MB: written out in each of the 128 copies.)
    const handler = (body: string) => `const HERE = 3 as Location; const pot = shared([0, 0, 0, 0, 0, 0, 0, 0]); program(async () => { let n = 0; const rows: { u: Unit | null; hp: number }[] = [];
      on.killed(async (u, by) => { ${body} }); }, { owner: P1 });`;
    expect(size(handler("for (const d of [0, 1, 2]) { centerLocation(HERE, u.x + d, u.y); pot[by] += 1; await sleep(frames(2)); }"))).toBeLessThan(8_000_000);
    expect(size(handler("for (const d of [0, 1, 2]) { if (rows.length < 20) rows.push({ u: null, hp: d }); rows[n % 4].hp += d; } await sleep(frames(2)); rows.shift(); n += 1;"))).toBeLessThan(16_000_000);
  });

  it("what tasks do between their waits, laid out once for all their slots: each has its own numbers", () => {
    const steps = (n: number) => Array.from({ length: n }, (_, i) => `
        { const was = mine; mine += marks[(id + ${i}) % 5] * ${i + 1}; if (mine > ${40 * i + 20}) { late = !late; mine -= id; } else if (late) { total += mine; marks[id % 5] += 1; }
          for (let k = 0; k < 3; k++) { if (k === 1) continue; mine += k * id; if (mine % 7 === 3) break; }
          switch (mine % 3) { case 0: total += 1; break; case 1: mine += 2; default: total += id; }
          const next = mine - was; if (next > 0) most = Math.max(most, next); print(\`\${id}: \${mine} \${late} \${next}\`); }
        await sleep(frames(1 + (id % 3)));
        if (late) mine += total % 11;`).join("");
    const source = (n: number) => `program(async () => { let total = 0, most = -5; const marks = [3, 1, 4, 1, 5];
      const work = async (id: number) => { let mine = id * 10; let late = id % 2 === 0; ${steps(n)} print(\`\${id} ends \${mine} \${total}\`); };
      let i = 0; while (i < 6) { i++; start(work(i), { max: 100 }); if (i % 2) await nextFrame(); }
      await sleep(frames(40)); print(\`\${total} \${most} \${marks.join(",")}\`); }, { owner: P1 });`;
    const { lines, bytes } = built(source(6), 48);
    expect(lines).toHaveLength(6 * 6 + 6 + 1);
    expect(bytes).toBeLessThan(6_000_000);
  });

  it("an error out of a function called between a task's waits: what was written before it is kept", () => {
    const { lines, bytes } = built(`const check = (v: number) => { if (v > 40) throw new Error(\`big \${v}\`); return v + 1; };
      program(async () => { let n = 0; while (n < 3) n++; let total = 0;
        const go = async (id: number, k: number) => {
          for (let w = 0; w < 3; w++) {
            ${[1, 2, 3, 4, 5, 6].map((i) => `try { k += ${i}; total += check(k * ${i % 3 + 1} - id * 2); k += w; } catch (e) { print(\`\${id} \${k} \${(e as Error).message}\`); k -= ${i}; }`).join("\n            ")}
            await nextFrame();
          }
          print(\`end \${id} \${k}\`);
        };
        for (let i = 0; i < n; i++) { start(go(i, i * 7)); await nextFrame(); } for (let i = 0; i < 6; i++) await nextFrame(); print(\`\${total}\`); });`, 14);
    expect(lines.filter((l) => l.includes("big")).length).toBeGreaterThan(10);
    expect(bytes).toBeLessThan(9_000_000);
  });

  it("numbers below zero in a text, the lowest of them too", () => {
    const { lines } = built(`program(() => { let n = 5, k = -2147483640; while (n > -4) n -= 3; while (k > -2147483648) { k -= 4; print(\`\${n} \${k}\`); } print(\`\${n * -1}\${k + 1}\`); });`, 2);
    expect(lines).toEqual(["-4 -2147483644", "-4 -2147483648", "4-2147483647"]);
  });

  it("a total printed in many places and written in many", () => {
    // (Read from its cell where it is printed: with a place in each print, a write filled every one of them, a trigger a bit.)
    const each = (n: number, line: (k: number) => string) => Array.from({ length: n }, (_, k) => line(k)).join("\n");
    const days = built(`program(async () => { let gold = 0, day = 0; while (true) { day++;
      ${each(60, (k) => `if (day === ${k}) print(\`\${gold} on day ${k}\`);`)}
      ${each(30, (k) => `if (day > ${k}) gold += ${k + 3} * day;`)}
      await nextFrame(); } });`, 40);
    expect(days.lines).toHaveLength(40);
    expect(days.bytes).toBeLessThan(400_000);
    expect(Math.max(...days.work.slice(2))).toBeLessThan(600);
    // (28 MB: in each of sixty copies of a task.)
    const tasks = built(`program(async () => { let n = 0; while (n < 3) n++; let gold = 0, gas = 0;
      const life = async (id: number) => { await nextFrame(); gold += 100 * id; gas += 25 * id; print(\`\${id} end \${gold} \${gas}\`); await nextFrame(); gold += 7 * id; gas += 5 * id; await nextFrame(); gold -= 3 * id; gas -= 2 * id; };
      for (let i = 0; i < n; i++) start(life(i), { max: 60 }); });`, 8);
    expect(tasks.lines).toHaveLength(3);
    expect(tasks.bytes).toBeLessThan(1_300_000);
  });

  it("a number handed to a start() in a loop: written into every slot's own at a cost of its own", () => {
    const { lines, work } = built(`program(async () => { let n = 0; while (n < 3) n++; let total = 0; const rows: { a: number; b: number }[] = []; rows.push({ a: n, b: 1 });
      const add = async (id: number, k: number) => { let acc = id; rows[((acc + k) & 255) % rows.length].a += n; print(\`\${id} \${acc} \${k}\`); };
      for (let i = 0; i < n + 2; i++) start(add(i, i * 2)); await nextFrame(); await nextFrame(); print(\`\${total} \${rows[0].a}\`); });`, 30);
    expect(lines).toEqual([0, 1, 2, 3, 4].map((i) => `${i} ${i} ${i * 2}`).concat(["0 18"]));
    // (12,000 with what the argument is written from left out of what the writes cost: every start() then wrote it into all its places.)
    expect(work.reduce((a, b) => a + b, 0)).toBeLessThan(10_000);
  });

  it("loops in loops that are written out into too many statements are refused where they stand", () => {
    const ten = "[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]";
    const r = compileScript(ts, { "main.ts": `program(async () => {\n  let n = 0;\n  ${"abcde".split("").map((v) => `for (const ${v} of ${ten}) `).join("")}\n    n += a * e;\n  print(\`\${n}\`);\n});` }, NAMES, { lib: LIB, own: OWN });
    expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([expect.stringMatching(/^4: The program is more than 100,000 statements once its loops and calls are written out\. .*Loop over a variable instead/)]);
  });

  it("and so where they stand in what is tried one way before it is built another", () => {
    // (A handler with `by` is tried with him as a value of the game first, and a function called twice as one that is called:
    // what is wrong there is kept quiet, and the handler and all after it were left out of the map without a word.)
    const L = "const L = Array.from({ length: 330 }, (_, i) => i);", loops = "for (const a of L) for (const b of L)";
    for (const [line, source] of [
      [3, `${L}\nprogram(async () => { let n = 0; on.attacked(async (u, amount, by) => {\n  ${loops} n += b; await nextFrame(); print(\`\${n}\`); }, { max: 1 });\n  print("after"); });`],
      [3, `${L}\nprogram(() => { let n = 0; const add = (k: number) => {\n  ${loops} n += b + k; }; add(1); add(n); print(\`\${n}\`); });`],
    ] as const) {
      const r = compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
      expect(r.diagnostics.map((d) => `${d.line}: ${d.message.split(" once")[0]}`)).toEqual([`${line}: The program is more than 100,000 statements`]);
    }
  });

  it("a program of too many triggers says which task they are, and what makes fewer", () => {
    const refused = (source: string, room: number) => {
      const [program] = compiled(source).ir, decls = new Map<string, VarDecl>();
      const find = (x: unknown): void => { if (!x || typeof x !== "object") return; const d = (x as { decl?: VarDecl }).decl; if (d?.id) decls.set(d.id, d); Object.values(x).forEach(find); };
      find(program);
      return emitBody(program.body, decls, "own", undefined, undefined, undefined, 0, undefined, undefined, undefined, undefined, room);
    };
    const tasks = `program(async () => { let n = 0;\n  const work = async (id: number) => { n += id; await sleep(frames(2)); n -= id; await sleep(frames(id)); n += 3; };\n  while (true) { n += 1;\n    start(work(n), { max: 40 }); await nextFrame(); } });`;
    expect(refused(tasks, 200)).toBe("a program of more than 400,000 triggers, most of them this task's: it is laid out 40 times, once for each run of it that can wait at the same time. Give it a smaller { max: … }, or fewer waits, line 4");
    // (The task that listens stands on the handler's line, and is not one of its runs: eight players, five at a time.)
    expect(tooLarge(compiled("program(async () => { let n = 0; on.killed(async (u, by) => { n += u.type; await nextFrame(); n -= by; print(`${n}`); await nextFrame(); n += 2; print(`b ${n}`); await nextFrame(); }, { max: 5 }); });").ir[0].body)).toContain("it is laid out 40 times,");
    expect(refused("program(() => { let n = 0; while (n < 4) { n++; if (n === 2) n += 1; } });", 3)).toBe("a program of more than 400,000 triggers: make it shorter, or loop over a variable where a loop over a list is written out, line 1");
  });
});
