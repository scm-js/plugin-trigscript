/**
 * One script put through the three runs that must agree: JavaScript, the simulator, and the built map walked as the
 * game walks it. `three` says what each printed; `agree` that all printed the same.
 */
import ts from "typescript";
import { expect } from "vitest";
import { defaultLib } from "../bundle/lib.mjs";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { simulatePrograms } from "../compiler/simulateIr";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";
import { OWN } from "./randomRun";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario(), FRAMES = 24;

export const compiled = (src: string): CompileResult => compileScript(ts, { "main.ts": src }, NAMES, { lib: LIB, own: OWN });
export const messages = (src: string): string[] => compiled(src).diagnostics.map((d) => d.message);

/** What JavaScript prints of the same script; random() gives 0, and an empty text no line, as the game shows none. */
async function js(src: string): Promise<string[]> {
  const out: string[] = [], frame = () => new Promise<void>((r) => { setTimeout(r, 0); });
  let done: unknown;
  const text = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  new Function("print", "program", "nextFrame", "start", "random", text)(
    (s: string) => { if (s) out.push(s); if (out.length > 200) throw new Error("It never ends."); },
    (body: () => unknown) => { done = body(); }, frame, (p: unknown) => (typeof p === "function" ? p() : p), () => 0);
  await done;
  for (let i = 0; i < FRAMES; i++) await frame();
  return out;
}

export async function three(src: string): Promise<{ js: string[]; sim: string[]; map: string[]; faults: string[] }> {
  const r = compiled(src);
  expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings }), built = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  return {
    js: await js(src), sim: sim.events.flatMap((e) => (e.text === undefined ? [] : [e.text])), faults: sim.faults.map((f) => f.message),
    map: walkBuiltMap(built.chk, built.stats.players, built.stats.entries, FRAMES).printed.map((p) => p.text),
  };
}

/** The script prints `want` in all three; of a script's own lines, inside `program(async () => { … })`. */
export async function agree(body: string, want: string[], top = ""): Promise<void> {
  const got = await three(`${top}\nprogram(async () => { ${body} });`);
  expect(got).toEqual({ js: want, sim: want, map: want, faults: [] });
}
