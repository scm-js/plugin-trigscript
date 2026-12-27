/**
 * What programs share (step 1, part 4): `let score = shared(0)` at the top of a file, for every program, and in a program,
 * for each of its players' runs. Every case is run in the simulator and on a map of our own, which must print the same; the
 * lifted game's side is `probes/game-shared.ts`, and random programs that share variables are in `random-scripts.test.ts`.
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

const LIB = defaultLib(), NAMES = defaultScriptNames(), FRAMES = 24;
const compile = (source: string | Record<string, string>) => compileScript(ts, typeof source === "string" ? { "main.ts": source } : source, NAMES, { lib: LIB, own: OWN });
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);
/** What a script prints, in order, the same in the simulator and on the built map. */
function printed(source: string | Record<string, string>): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.file}:${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
  expect(sim.faults).toEqual([]);
  const lines = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text)).toEqual(lines);
  return lines;
}
const BOTH = "{ owner: [P1, P2] }";

describe("shared() at the top of a file", () => {
  it("is one variable for every program: a write is seen at once by what runs later, and by earlier programs a frame on", () => {
    expect(printed(`let score = shared(10);
program(async () => { print(\`a\${score}\`); score += 1; await sleep(frames(1)); print(\`a\${score}\`); });
program(async () => { print(\`b\${score}\`); score *= 2; });`)).toEqual(["a10", "b11", "a22"]);
  });

  it("is a boolean, a list and a number of any width too, in functions, methods and loops", () => {
    expect(printed(`let open = shared(false), lives = shared([3, 3, 3]), small: u8 = shared(254), big: u32 = shared(4000000000), half: fixed = shared(1.5);
let from = 0;
function lose(i: number) { lives[i] -= 1; if (lives[i] === 1) open = true; return lives[i]; }
class Pot { constructor(public n: number) {} take() { small += this.n; return small; } }
program(async () => { const p = new Pot(1); for (let i = from; i < 2; i++) lose(1); p.take(); p.take(); big += 5; half += 0.25; });
program(() => { let sum = 0; for (const l of lives) sum += l; print(\`\${open} \${sum} \${lives.indexOf(1)} \${small} \${big} \${half * 4}\`); });`)).toEqual(["true 7 1 255 4000000005 7"]);
  });

  it("wakes a program that waits for it, and goes with the runs of several players", () => {
    expect(printed(`let turn = shared(0);
program(async () => { while (turn < 4) await sleep(frames(1)); print(\`woke \${turn}\`); });
program(async () => { for (let i = 0; i < 3; i++) { turn++; await sleep(frames(1)); } }, ${BOTH});`)).toEqual(["woke 4"]);
  });

  it("is imported from another file, by a name of its own or through the file's", () => {
    expect(printed({
      "state.ts": `import { shared } from "trigscript";\nexport let score = shared(1);\nexport let lives = shared([3, 3]);\nexport function lose(i: number) { lives[i]--; score += 10; return lives[i]; }`,
      "main.ts": `import { program, print } from "trigscript";\nimport { score as points, lose } from "./state";\nimport * as state from "./state";
program(() => { let l = lose(1); state.lives[0] = 7; print(\`\${l} \${points}\`); lose(0); });\nprogram(() => { print(\`\${state.score} \${state.lives[0]}\`); });`,
    })).toEqual(["2 11", "21 6"]);
  });

  it("may have a name the library has", () => {
    expect(printed(`import { program, print, shared } from "trigscript";\nlet score = shared(4);\nprogram(() => { score++; print(\`\${score}\`); });`)).toEqual(["5"]);
    // (And an error still stands on its line.)
    expect(compile(`import { print } from "trigscript";\nlet score = 4;\nthrow new Error("x" + score);`).diagnostics.map((d) => [d.line, d.message])).toEqual([[3, "x4"]]);
  });

  it("has no value when the script is built, and says so wherever it is used there", () => {
    const none = /^score is shared\(\): it has its value while the map is played, and none when the script is built\./;
    for (const use of ["const twice = score * 2;", "if (score) print(\"x\");", "score = 4;", "const o = { score };", "const k = [1].map((x) => x + score);", `trigger(P1, [always()], [setResources(P1, "set", score, "ore")]);`]) {
      expect(errors(`let score = shared(0); ${use}`), use).toEqual([expect.stringMatching(none)]);
    }
    expect(errors(`let score = shared(0); const o = { score: 1 }; function f(score: number) { return score; } const n = f(o.score); program(() => { score += n; });`)).toEqual([]);
  });

  it("holds a fraction only where it is declared to, and nothing only one computer knows", () => {
    expect(errors(`let n = shared(0); program(() => { n = 1.5; });`)).toEqual([expect.stringMatching(/^n is shared by the programs and starts as a whole number.*let n: fixed = shared/)]);
    expect(errors(`let n = shared(0); program(() => { n = local.mouse.x; });`)).toEqual([expect.stringMatching(/^Writing n, which every program shares, would depend on local\.mouse\.x/)]);
    expect(errors(`let on = shared(false); program(() => { if (local.mouse.x > 3) on = true; });`)).toEqual([expect.stringMatching(/^Writing on, which every program shares, under a test of local\.mouse\.x/)]);
  });

  it("is what a let of the file that a program writes is told to be", () => {
    expect(errors(`let score = 0; program(() => { score = 3; score++; });`)).toEqual(Array(2).fill("score is worked out when the script is built, and a program cannot change it. To have every program share it while the map is played, write let score = shared(0)."));
  });
});

describe("shared() in a program", () => {
  it("is one for its players' runs, each reading what the other wrote, whatever is worked out of it", () => {
    expect(printed(`program(async () => {
  let s = shared(0), own = [10, 20, 30, 40];
  await sleep(frames(2)); s++; await sleep(frames(2));
  print(\`\${s} \${s * s} \${s + 1} \${own[s % 4]} \${Math.trunc(s / 2)} \${1000 >> s} \${s & 3}\`);
}, ${BOTH});`)).toEqual(Array(2).fill("2 4 3 30 1 250 2"));
  });

  it("starts once, as the game starts: no run, no turn of a loop and no other copy of its function puts it back", () => {
    expect(printed(`let from = 0;
function count() { let n = shared(5); n++; return n; }
program(async () => { for (let i = from; i < 2; i++) { let s = shared(10); s++; print(\`\${s}\`); } print(\`n\${count()}\`); print(\`n\${count()}\`); }, ${BOTH});`)).toEqual(["11", "12", "n6", "n7", "13", "14", "n8", "n9"]);
  });

  it("must start at what is known when the script is built, and a list has its places from the start", () => {
    expect(errors(`program(() => { let n = 3; n++; let s = shared(n); s++; });`)).toEqual([expect.stringMatching(/^s is shared: it starts once, as the game starts/)]);
    expect(errors(`program(() => { let l: number[] = shared([]); print(\`\${l[0]}\`); });`)).toEqual([expect.stringMatching(/^l is shared, and a shared list has a fixed number of places: write them all/)]);
    expect(errors(`program(() => { let l = shared([1]); l.push(2); });`)).toEqual([expect.stringMatching(/^l is shared, and a shared list has a fixed number of places: give it all of them/)]);
    expect(errors(`let l = shared([1]); program(() => { l.pop(); });`)).toHaveLength(1);
  });
});
