/**
 * One script put through the three runs that must agree: JavaScript, the simulator, and the built map walked as the
 * game walks it. `three` says what each printed; `agree` that all printed the same.
 */
import { AsyncLocalStorage } from "node:async_hooks";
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

/** `start(burn(f))` as `start(() => burn(f))`, so that what runs in it is known to be the task's. */
const begun: ts.TransformerFactory<ts.SourceFile> = (ctx) => (sf) => {
  const visit = (n: ts.Node): ts.Node => {
    const x = ts.visitEachChild(n, visit, ctx), f = ctx.factory;
    return ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === "start" && ts.isCallExpression(x.arguments[0])
      ? f.updateCallExpression(x, x.expression, undefined, [f.createArrowFunction(undefined, undefined, [], undefined, undefined, x.arguments[0]), ...x.arguments.slice(1)]) : x;
  };
  return ts.visitNode(sf, visit) as ts.SourceFile;
};

/** What JavaScript prints of the same script; random() gives 0, and an empty text no line, as the game shows none. */
async function js(src: string): Promise<string[]> {
  const out: string[] = [], tasks = new AsyncLocalStorage<{ over: boolean }>();
  // (One that is cancelled goes no further than where it waits.)
  const frame = () => { const task = tasks.getStore(); return new Promise<void>((r) => { setTimeout(() => { if (!task?.over) r(); }, 0); }); };
  const until = async (test: () => boolean) => { while (!test()) await frame(); };
  const start = (run: () => Promise<unknown>) => {
    const task = { over: false }, end = Promise.resolve(tasks.run(task, run)).finally(() => { task.over = true; });
    return Object.defineProperties(end, { running: { get: () => !task.over }, cancel: { value: () => { task.over = true; } } });
  };
  let done: unknown;
  const text = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }, transformers: { before: [begun] } }).outputText;
  new Function("print", "program", "nextFrame", "start", "until", "random", text)(
    (s: string) => { if (s) out.push(s); if (out.length > 200) throw new Error("It never ends."); },
    (body: () => unknown) => { done = body(); }, frame, start, until, () => 0);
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
