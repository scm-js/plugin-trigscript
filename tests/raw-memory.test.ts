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
