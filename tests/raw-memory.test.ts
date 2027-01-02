/**
 * `memory.u32[address]`, `memory.u16` and `memory.u8`: the game's memory by an address the program may work out — what
 * the front end makes of it, the same numbers in the simulator and in the built map, and what is said of an address
 * that is known, which stops nothing.
 */
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { verdictOf, type Allowlist } from "../compiler/allowlist";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { addressVerdict, memoryWarning } from "../compiler/memoryWarning";
import { defaultScriptNames } from "../compiler/names";
import { Simulation } from "../compiler/simulate";
import { ProgramSimulation } from "../compiler/simulateIr";
import { SetModifier } from "../vendor/triggers";
import { defaultLib } from "../bundle/lib.mjs";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames();
const compileFile = (src: string): CompileResult => compileScript(ts, { "main.ts": src }, NAMES, { lib: LIB });
const compile = (body: string): CompileResult => {
  const r = compileFile(`program(async () => {\n${body}\n});`);
  expect(r.diagnostics.map((d) => `${d.line}:${d.message}`)).toEqual([]);
  return r;
};
const errors = (body: string): string[] => compileFile(`program(async () => {\n${body}\n});`).diagnostics.map((d) => d.message);
const warnings = (body: string): string[] => compile(body).hints.filter((h) => h.warning).map((h) => `${h.line - 1}: ${h.label}`);

/** What a program prints, the same in the simulator and in the map it is built into. */
function printed(body: string, frames = 3): string[] {
  const r = compile(body);
  const simulated = new ProgramSimulation(r.ir, { strings: r.strings }).run(frames).events.filter((e) => e.text).map((e) => e.text!);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(JSON.stringify(built.refused));
  expect(walkBuiltMap(built.chk, built.stats.players, built.stats.entries, frames).printed.map((p) => p.text)).toEqual(simulated);
  return simulated;
}

describe("the game's memory by address, in the simulator and in the built map", () => {
  it.each<[string, string, string[]]>([
    ["a fixed address", "memory.u32[0x657000] = 5; memory.u32[0x657000] += 7; print(`${memory.u32[0x657000]}`);", ["12"]],
    ["a byte and a word leave the rest of their dword", "memory.u32[0x657000] = 0x11223344; memory.u8[0x657001] = 0x1ff; print(`${memory.u8[0x657001]} ${memory.u16[0x657002]} ${memory.u32[0x657000]}`);", ["255 4386 287506244"]],
    ["dwords by an address worked out", "let i = 0; while (i < 4) { memory.u32[0x657000 + 4 * i] = 100 + i; i++; } let s = 0; i = 0; while (i < 4) { s += memory.u32[0x657000 + 4 * i]; i++; } print(`${s}`);", ["406"]],
    ["words", "let i = 0; while (i < 4) { memory.u16[0x657000 + 2 * i] = 1000 + i; i++; } i = 3; print(`${memory.u16[0x657000 + 2 * i]} ${memory.u32[0x657004]}`);", ["1003 65733610"]],
    ["bytes, which keep the low eight bits", "let i = 0; while (i < 6) { memory.u8[0x657000 + i] = 250 + i * 2; i++; } i = 3; print(`${memory.u8[0x657000 + i]} ${memory.u32[0x657004]}`);", ["0 1026"]],
    ["what a pointer points at", "memory.u32[0x657000] = 0x657010; memory.u32[0x657018] = 77; print(`${memory.u32[memory.u32[0x657000] + 8]}`); memory.u16[memory.u32[0x657000] + 2] = 9; print(`${memory.u32[0x657010]}`);", ["77", "589824"]],
    ["a place before a pointer", "let p = 0x657010; memory.u32[p + -4] = 8; memory.u32[p - 8] = 9; let i = -1; memory.u8[0x657010 + i] = 1; print(`${memory.u32[0x65700c]} ${memory.u32[0x657008]}`);", ["16777224 9"]],
    ["in conditions", "memory.u8[0x657002] = 20; let i = 2; if (memory.u8[0x657002] >= 20 && memory.u8[0x657000 + i] < 21 && memory.u8[0x657002] != 19) print('yes'); if (memory.u8[0x657002] > 20) print('no'); while (memory.u8[0x657000 + i] > 17) memory.u8[0x657000 + i]--; print(`${memory.u8[0x657002]}`);", ["yes", "17"]],
    ["the dwords a trigger's player would name a group by (12 to 26)", "let i = 10; while (i < 30) { memory.u32[0x58a364 + 4 * i] = i; i++; } let s = 0; i = 10; while (i < 30) { s = s * 3 + memory.u32[0x58a364 + 4 * i]; i++; } memory.u32[0x58a364 + 4 * 17] = 5; print(`${s} ${memory.u32[0x58a364 + 4 * 13]} ${deaths(P6, units.TerranGhost)}`);", ["1125748906 13 5"]],
    ["the cells stats() names", "stats(units.TerranMarine).minerals = 50; const was = memory.u16[0x663888]; memory.u16[0x663888] = 75; const now = stats(units.TerranMarine).minerals; let k = 0; memory.u16[0x663888 + 2 * k] += 5; print(`${was} ${now} ${stats(units.TerranMarine).minerals}`);", ["50 75 80"]],
    ["the cells setMemory() and memory() name", "setMemory(0x657000, 'set', 9); print(`${memory.u32[0x657000]}`); memory.u32[0x657000] = 4; if (memory(0x657000, '==', 4)) print('ok');", ["9", "ok"]],
    ["the top byte and the top word in conditions", "memory.u8[0x657003] = 200; memory.u16[0x657006] = 0x9000; let t = ''; if (memory.u8[0x657003] >= 199) t += 'a'; if (memory.u8[0x657003] > 200) t += 'b'; if (memory.u8[0x657003] < 201) t += 'c'; if (memory.u8[0x657003] <= 199) t += 'd'; if (memory.u8[0x657003] == 200) t += 'e'; if (memory.u8[0x657003] != 200) t += 'f'; if (memory.u16[0x657006] > 0x8fff) t += 'g'; if (memory.u16[0x657006] < 0x9000) t += 'h'; if (memory.u8[0x657003] < 0) t += 'i'; if (memory.u8[0x657003] >= 0) t += 'j'; if (memory.u8[0x657003] > 255) t += 'k'; if (memory.u8[0x657003] < 300) t += 'l'; if (memory.u8[0x657003] > -1) t += 'm'; print(t);", ["acegjlm"]],
    ["numbers below zero", "memory.u32[0x657000] = -1; let a = 0x657000; if (memory.u32[a] > 5) print('big'); memory.u32[a] += 3; let v = -2; memory.u8[a + 4] = v; print(`${memory.u32[a]} ${memory.u32[a + 4]}`);", ["big", "2 254"]],
    ["a signed number, asked for with i32()", "let a = 0x657000; memory.u32[a] = -61184; let w = -61184; if (i32(memory.u32[a]) == w) print('a'); if (i32(memory.u32[a]) < 0) print('b'); if (i32(memory.u32[0x657000]) < 0 && i32(memory.u32[0x657000]) > -61185) print('c'); const k = i32(memory.u32[a]); if (k == w && k < 5) print('d'); print(`${u32(memory.u32[a])}`);", ["a", "b", "c", "d", "4294906112"]],
    ["a signed number of deaths()", "let w = -7; setDeaths(P1, units.TerranGhost, 'set', -7); if (i32(deaths(P1, units.TerranGhost)) == w) print('a'); if (i32(deaths(P1, units.TerranGhost)) < 0) print('b'); if (deaths(P1, units.TerranGhost) > 5) print('c');", ["a", "b", "c"]],
    ["an assignment used for its value: the address once", "const A = 0x657000; let n = 0; const next = () => { n++; return n; }; const x = memory.u32[A + 4 * next()]++; print(`${x} ${n} ${memory.u32[A + 4]} ${memory.u32[A + 8]}`); let i = 0; memory.u32[A + 4 * i++] = memory.u32[A + 4 * i++] = 5; print(`${i} ${memory.u32[A]} ${memory.u32[A + 4]} ${memory.u32[A + 8]}`); memory.u32[A] = A; const y = (memory.u32[memory.u32[A]] = A + 8); print(`${y - A}`); memory.u32[A] = 0; n = 0; print(`${(memory.u8[A + next()] += 5) + memory.u8[A + 1]}`);", ["0 1 1 0", "2 5 5 0", "8", "10"]],
    ["a fixed cell where a list or an index is", "const A = 0x657000; memory.u32[A] = 1; const ys = [10, 20, 30]; let xs = [1, 2, 3]; xs[memory.u32[A]] = 9; const zs = [memory.u32[A], 3]; let p = 0, q = 0; [p, q] = [memory.u32[A], 2]; print(`${xs[1]} ${xs[memory.u32[A]]} ${ys[memory.u32[A]]} ${zs[0] + zs[1]} ${p + q}`); const rows = [[1, 2], [3, 4]]; let r = 1; rows[r][0] = 7; print(`${rows[r][memory.u32[A]]}`);", ["9 9 20 4 3", "4"]],
    ["a fixed cell picked when the script is built", "const A = 0x657000; memory.u32[A] = 6; const YES = A > 1; const f = (n: number) => n == 1 ? memory.u32[A] : 2; if ((YES ? memory.u32[A] : 0) > 3) print(`${YES ? memory.u32[A] : 0} ${f(1)} ${f(2)}`);", ["6 6 2"]],
    ["a list's reads are of when it is written", "const A = 0x657000; memory.u32[A] = 5; const [x, y] = [memory.u32[A], memory.u32[A + 4]]; memory.u32[A] = 0; print(`${x} ${y}`); memory.u32[A] = 5; for (const v of [memory.u32[A], memory.u32[A + 4]]) { memory.u32[A] = 1; memory.u32[A + 4] = 2; print(`${v}`); } memory.u32[A] = 5; const f = ([v, w]: number[]) => { memory.u32[A] = 1; return v + w; }; print(`${f([memory.u32[A], 1])}`);", ["5 0", "5", "0", "6"]],
    ["memory.u32 handed to a function", "const A = 0x657000; const rd = (m: typeof memory.u32, at: number) => m[at]; const wr = (at: number, m = memory.u32) => { m[at] = 258; }; wr(A); print(`${rd(memory.u32, A)} ${rd(memory.u8, A)}`);", ["258 2"]],
    ["the side of a ?: that is not picked is not run", "let c = 1, i = 2, a = 0, b = 5; const bump = (x: number) => { c++; return x + c; }; let r = (a == 0 ? i : bump(i)) + memory.u8[0x657000 + b]; print(`${r} ${c} ${Math.min((a == 0 ? i : bump(i)), memory.u8[0x657000 + b])} ${c}`);", ["2 1 0 1"]],
    ["i32() through variables, lists, functions and arithmetic", "const A = 0x657000; let a = A, yes = 1; memory.u32[a] = -5; const k = memory.u32[a]; const g = () => memory.u32[A]; const q = [memory.u32[a], 3]; let t = ''; if (i32(k) < 0) t += 'a'; if (i32(yes ? memory.u32[a] : 0) < 0) t += 'b'; if (i32(memory.u32[a] >> 1) < 0) t += 'c'; if (i32(k) % 3 < 0) t += 'd'; if (Math.min(i32(k), 3) < 0) t += 'e'; if (i32(q[0]) < 0) t += 'f'; if (i32(g()) < 0) t += 'g'; if (g() > 5) t += 'h'; if (g() < 0) t += 'X'; for (let i = 0; i < i32(k); i++) { t += 'X'; if (i > 3) break; } print(t); print(`${Math.round(i32(k) / 4)} ${Math.floor(i32(k) * 1.5)}`);", ["abcdefgh", "-1 -8"]],
    ["cells the simulator has of its own", "memory.u32[0x57f23c] = 700000; memory.u32[0x512684] = 3; memory.u16[0x68c14e] = 7; setMemory(0x6cddc4, 'set', 70000); print(`${memory.u32[0x57f23c]} ${memory.u32[0x512684]} ${memory.u16[0x68c14e]}`); if (memory(0x6cddc4, '==', 70000)) print('mouse');", ["700000 3 7", "mouse"]],
    ["an update inside itself: a function that calls itself, and one handed to another", "const A = 0x657000; const fact = (n: number): number => { if (n <= 1) return 1; return (memory.u32[A + 4 * n] = n * fact(n - 1)); }; print(`${fact(4)}`); print(`${memory.u32[A + 16]} ${memory.u32[A + 12]} ${memory.u32[A + 8]}`); const put = (i: number, g: () => number): number => (memory.u32[A + 4 * i] += g()); memory.u32[A + 8] = 0; const x = put(1, () => put(2, () => 5)); print(`${x} ${memory.u32[A + 4]} ${memory.u32[A + 8]}`);", ["24", "24 6 2", "5 5 5"]],
    ["an address is worked out once", "let n = 0; const next = () => { n++; return n; }; memory.u32[0x657000 + 4 * next()] += 5; print(`${n} ${memory.u32[0x657004]}`);", ["1 5"]],
    ["the list kept by a name, and functions", "const m = memory.u8; const read = (at: number) => m[at]; const put = (at: number, v: number) => { m[at] = v; }; let q = 0x657003; put(q, 7); put(0x657002, read(q) + 1); print(`${memory.u32[0x657000]}`);", ["117964800"]],
    ["an address between two dwords is the one below", "let a = 0x657002; memory.u32[a] = 6; print(`${memory.u32[0x657000]}`);", ["6"]],
  ])("%s", (_name, body, says) => { expect(printed(body)).toEqual(says); });
});

describe("the simulator", () => {
  it("says an address is no multiple of its width, and that it does not know what is there", () => {
    const sim = new ProgramSimulation(compile("let a = 0x657002; let v = memory.u32[a];").ir, {}).run(2);
    expect(sim.faults.map((f) => f.message)).toEqual([expect.stringContaining("0x657002 is no multiple of 4")]);
    expect(sim.notes.map((n) => n.message)).toEqual([expect.stringContaining("does not know what the game keeps at 0x657000")]);
  });
  it("says so of the bytes nobody wrote, beside one that was written, and once a line", () => {
    const notes = (body: string) => new ProgramSimulation(compile(body).ir, {}).run(2).notes.length;
    expect(notes("memory.u8[0x657000] = 1; let v = memory.u8[0x657001];")).toBe(1);
    expect(notes("memory.u8[0x657000] = 1; let v = memory.u8[0x657000];")).toBe(0);
    expect(notes("let n = 0, i = 0; while (i < 50) { if (memory.u32[0x657000 + 4 * i] != 0) n++; i++; }")).toBe(1);
  });
  it("keeps what a computer writes of its own to that computer, until the game writes it again", () => {
    const r = compile("if (local.player == 0) memory.u32[0x6cddc4] = 5; const x = await sync(P2, local.mouse.x); print(`${x}`);");
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [0, 1] }).moveMouse(300, 9, 0).moveMouse(400, 9, 1).run(5);
    expect(new Set(sim.events.filter((e) => e.text).map((e) => e.text))).toEqual(new Set(["400"]));
  });
  it("a time the map starts with is the frames the map has", () => {
    const r = compile("print(`${memory.u16[0x660428]}`);");
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, table: (c) => (c.name === "unit.buildTime" ? 980 / 15 : undefined) }).run(2);
    expect(sim.events.filter((e) => e.text).map((e) => e.text)).toEqual(["980"]);
  });
  it("a setMemory() of a trigger beside the program is the program's to read, and the other way", () => {
    const r = compile("await sleep(frames(40)); print(`${memory.u32[0x657000]}`); memory.u32[0x657000] = 11;");
    const world = new Simulation([], { player: 0 }), sim = new ProgramSimulation(r.ir, { world, strings: r.strings });
    const epd = (0x657000 - 0x58a364) / 4;
    world.changeDeath(epd, 0, SetModifier.SetTo, 9);
    for (let n = 0; n < 60; n++) { world.step(); sim.step(); }
    expect(sim.events.find((e) => e.text)!.text).toBe("9");
    expect(world.death(epd, 0)).toBe(11);
  });
});

describe("scripts without raw memory", () => {
  it.each<[string, string, string[]]>([
    ["a function that gives deaths() gives a signed number", "setDeaths(P1, units.TerranGhost, 'set', -30); function bank(n: number): number { if (n > 5) return 0; return deaths(P1, units.TerranGhost); } let who = 0; print(bank(who) < 0 ? `owes ${-bank(who)}` : `has ${bank(who)}`);", ["owes 30"]],
    ["rows of players with a read each", "for (const [p, v] of [[P1, minerals(P1)], [P2, gas(P2)]] as const) print(`${v}`);", ["0", "0"]],
    ["a list of reads as a default, and its rest", "const G = units.TerranGhost; setDeaths(P1, G, 'set', 5); const f = (xs: number[] = [deaths(P1, G), 3]) => xs[0] + xs[1]; const [a, ...r] = [deaths(P1, G), deaths(P2, G)]; print(`${f()} ${f([1, 2])} ${a} ${r.length}`);", ["8 3 5 1"]],
  ])("%s", (_name, body, says) => { expect(printed(body)).toEqual(says); });
  it("lists of what the players do compile", () => {
    compile("for (const m of [mouse(P1), mouse(P2)]) print(`${m.x}`); for (const c of [chatted(P1, '-a'), chatted(P1, '-b')]) if (c) print('c'); for (const u of [first({ owner: P1 }), first({ owner: P2 })]) if (u) print('u');");
  });
});

describe("what is refused, and what is only said", () => {
  it("what has no meaning is an error", () => {
    expect(errors("memory.u32[0x657001] = 1;")).toEqual([expect.stringContaining("multiples of 4")]);
    expect(errors("memory.u16[0x657001] = 1;")).toEqual([expect.stringContaining("multiples of 2")]);
    expect(errors("memory.u8[1.5] = 1;")).toEqual([expect.stringContaining("a whole number")]);
    expect(errors("memory.u32;")).toEqual([expect.stringContaining("by its address")]);
    expect(errors("memory.u32[0x657000];")).toEqual([expect.stringContaining("does nothing on its own")]);
  });
  it("outside a program it says where it goes", () => {
    expect(compileFile("const x = memory.u32[0x657000] + 1;").diagnostics[0].message).toContain("Inside program()");
  });
  it("an address that ends the game, does nothing or is one computer's own is a warning, and the script builds", () => {
    expect(warnings("memory.u32[0x59cd1c] = 1;")).toEqual(["1: ends the game"]);
    expect(warnings("memory.u32[0x700000] = 1;")).toEqual(["1: no effect"]);
    expect(warnings("let x = memory.u32[0x62848c];")).toEqual(["1: this computer's own"]);
    expect(warnings("memory.u32[0x657000] = local.camera.x;")).toEqual(["1: may split the game"]);
    expect(warnings("memory.u8[0x657000] = 1; let i = 1; memory.u8[0x657000 + i] = 2;")).toEqual([]);
  });
  it("a warning in a function of several programs is said once", () => {
    const r = compileFile("const show = () => { print(`${memory.u32[0x62848c]}`); };\nprogram(() => { show(); });\nprogram(() => { show(); });");
    expect(r.diagnostics).toEqual([]);
    expect(r.hints.filter((h) => h.warning).map((h) => h.line)).toEqual([1]);
  });
  it("a MemoryCells of the script's own is the script's", () => {
    const r = compileFile("export {};\ninterface MemoryCells { [k: number]: number }\nconst T: MemoryCells = { 1: 5, 2: 6 };\nprogram(() => { print(`${T[1]}`); });");
    expect(r.diagnostics).toEqual([]);
  });
  it("what the compiler carries of the allowlist is what the allowlist says", () => {
    const list = JSON.parse(readFileSync(new URL("../data/allowlist.json", import.meta.url), "utf8")) as Allowlist;
    const wrong: string[] = [];
    const ask = (b: number) => { for (const w of [false, true]) if (b >= 0x400000 && b < 0x19000000 && verdictOf(list, b, w).verdict !== addressVerdict(b, w)) wrong.push(`0x${b.toString(16)} ${w ? "write" : "read"}`); };
    // The edges of every entry, in its first rows, one in the middle and its last, where a run would be out by one.
    for (const e of list.entries) for (const i of new Set([0, 1, (e.count ?? 1) >> 1, (e.count ?? 1) - 1])) { const at = e.base + (e.stride ?? 0) * i; for (const b of [at - 1, at, at + e.width - 1, at + e.width]) ask(b); }
    expect(wrong).toEqual([]);
    expect(memoryWarning(0x657000, 4, true)).toBeUndefined();
  });
});
