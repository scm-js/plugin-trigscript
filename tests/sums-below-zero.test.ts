/**
 * A constant plus a product, a quotient or a remainder, of every sign, on a map of our own: written in a loop and read
 * after it, the result is worked out in the one field that reads it, from the constant up (`fromConst` in
 * `backend/emit.ts`). One below zero is counted down from −1, which left the constant out: `s = 7 + a * b` was `a * b`.
 */
import ts from "typescript";
import { expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames();
const SIDES = [[3, -1], [-3, 2], [-5, -2], [5, 2], [0, -3], [2147483647, -1]];
const OF: Record<string, (a: number, b: number) => number> = { "a * b": Math.imul, "Math.trunc(a / b)": (a, b) => Math.trunc(a / b), "a % b": (a, b) => a % b };

for (const [op, js] of Object.entries(OF)) for (const c of [7, -7, 2147483647]) it(`${c} + ${op}`, () => {
  const source = SIDES.map(([a, b]) => `program(() => { let a = ${a}, b = ${b}, s = 5, x = 0; a += deaths(P1, units.ProtossArchon); b += deaths(P1, units.ProtossArchon);
  for (let k = 0; k < 3; k++) { s = ${c} + ${op}; x += k; } print(\`\${s} \${x} \${s} \${x}\`); print(\`\${-s}\`); });`).join("\n");
  const r = compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
  expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  const want = SIDES.flatMap(([a, b]) => { const s = (c + js(a, b)) | 0; return [`${s} 3 ${s} 3`, `${-s | 0}`]; });
  expect(simulatePrograms(r.ir, 4, { strings: r.strings, players: [0], forces: {} }).events.filter((e) => e.text !== undefined).map((e) => e.text)).toEqual(want);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, 4).printed.map((p) => p.text)).toEqual(want);
});
