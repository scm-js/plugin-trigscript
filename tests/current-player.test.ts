/**
 * CurrentPlayer in a program: 13, the game's own number for the player a trigger runs for, but for two things. Compared with a
 * player of the program it is that player, and a place in a list of the program's that has no cell 13 is that player's. Every
 * case is run in the simulator and on a map of our own, which must print the same.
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

const LIB = defaultLib(), NAMES = defaultScriptNames(), FRAMES = 12;
const compile = (source: string | Record<string, string>) => compileScript(ts, typeof source === "string" ? { "main.ts": source } : source, NAMES, { lib: LIB, own: OWN });
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);
/** What a script prints, in order, the same in the simulator and on the built map. */
function printed(source: string | Record<string, string>): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
  expect(sim.faults).toEqual([]);
  const lines = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text)).toEqual(lines);
  return lines;
}
/** A program's body run for P1 and P2 at once, for P2 alone, and for P1 alone (the owner a program has when it names none). */
const forBoth = (body: string, top = "") => printed(`${top}\nprogram(() => { ${body} }, { owner: [P1, P2] });`);
const forTwo = (body: string, top = "") => printed(`${top}\nprogram(() => { ${body} }, { owner: P2 });`);
const forOne = (body: string, top = "") => printed(`${top}\nprogram(() => { ${body} });`);
/** The same body for both players and for each alone: a run for several players is each player's own. */
function each(body: string, first: string[], second: string[], top = "") {
  expect(forOne(body, top)).toEqual(first);
  expect(forTwo(body, top)).toEqual(second);
  expect(forBoth(body, top)).toEqual([...first, ...second]);
}

describe("a player of the program against CurrentPlayer", () => {
  it("is equal for the one the program runs for, either side, however it is written", () => {
    each("let p: Player = P2; print(`${p == CurrentPlayer} ${CurrentPlayer === p} ${p != CurrentPlayer} ${CurrentPlayer !== p}`); p = P1; print(`${p == CurrentPlayer}`);",
      ["false false true true", "true"], ["true true false false", "false"]);
  });

  it("is so through a const, a name of the script's, players.Current, and one that was given CurrentPlayer", () => {
    each("const mine: Player = CurrentPlayer; let p: Player = P2, q: Player = P1; q = CurrentPlayer; print(`${p == me} ${mine === p} ${players.Current == p} ${p === players.Current} ${q === CurrentPlayer}`);",
      ["false false false false true"], ["true true true true true"], "const me = CurrentPlayer;");
  });

  it("is so of a class's field, a list's cell, a loop's turn and a callback's", () => {
    each("let ps: Player[] = [P3, P1]; ps.push(P2); const t = new Tower(P2); t.n++; print(`${t.mine()} ${t.is(CurrentPlayer)} ${ps[t.n] === CurrentPlayer} ${ps.filter((x) => x === CurrentPlayer).length}`); for (const p of ps) print(`${p === CurrentPlayer}`);",
      ["false false true 1", "false", "true", "false"], ["true true false 1", "false", "false", "true"],
      "class Tower { n = 0; constructor(public owner: Player) {} mine() { return this.owner == CurrentPlayer; } is(p: Player) { return this.owner === p; } }");
  });

  it("is so of a parameter given CurrentPlayer, whichever call comes first, and in a function that calls itself", () => {
    for (const calls of [["same(p, CurrentPlayer)", "same(p, P2)", "same(CurrentPlayer, p)"], ["same(p, P2)", "same(CurrentPlayer, p)", "same(p, CurrentPlayer)"]])
      each(`let p: Player = P2; print(\`${calls.map((c) => `\${${c}}`).join(" ")}\`);`, [calls.map((c) => `${c.includes("P2")}`).join(" ")], ["true true true"], "function same(a: Player, b: Player) { return a === b; }");
    each("let p: Player = P2; function down(n: number, q: Player): number { if (n <= 0) return 0; const r = down(n - 1, q); return r + (q === p ? 1 : 10); } print(`${down(3, CurrentPlayer)} ${down(2, P1)} ${down(2, P2)}`);", ["30 20 2"], ["3 20 2"]);
  });

  it("is not so of nobody: a unit there is none of, an empty list, a key a Map has not", () => {
    each("const u = first({ type: units.TerranMarine }); let xs: Player[] = [], ys: Player[] = [P2, P1]; const m = new Map<number, Player>(); m.set(3, P1); let no: Player | null = null; print(`${u?.owner == CurrentPlayer} ${CurrentPlayer === u?.owner} ${u?.owner !== CurrentPlayer} ${xs.pop() == CurrentPlayer} ${ys.at(0) == CurrentPlayer} ${ys.pop() === CurrentPlayer} ${m.get(3) === CurrentPlayer} ${m.get(4) === CurrentPlayer} ${no === CurrentPlayer}`); no = P1; print(`${no === CurrentPlayer}`);",
      ["false false true false false true true false false", "true"], ["false false true false true false false false false", "false"]);
  });

  it("is so where TypeScript takes a variable for null still, a function having set it", () => {
    each("let boss: Player | null = null; let xs = [1, 2, 3]; const crown = (p: Player) => { boss = p; }; crown(P2); if (boss === CurrentPlayer) { xs[CurrentPlayer] += 5; print(\"me\"); } else print(\"not\"); print(`${xs[0]} ${xs[1]} ${boss !== CurrentPlayer}`);",
      ["not", "1 2 true"], ["me", "1 7 false"]);
  });

  it("is so of an event's killer and of the unit that died, in a handler written out for each player and in an async one", () => {
    for (const a of ["", "async "]) expect(errors(`program(async () => { let n = 0; on.killed(${a}(u, by) => { if (by == CurrentPlayer) n++; if (u.owner === CurrentPlayer) print("lost one"); }); }, { owner: [P1, P2] });`)).toEqual([]);
    // The copy for P1 keeps what it does in P1's run alone: the read of whose run it is.
    expect(JSON.stringify(compile("program(async () => { on.killed((u, by) => { if (by == CurrentPlayer) print(\"mine\"); }); }, { owner: [P1, P2] });").ir)).toContain("\"self\"");
  });

  it("leaves a plain number a number", () => {
    each("let n = 13, k = 0; print(`${n == CurrentPlayer} ${k == CurrentPlayer}`); let hits = 0; for (let i = 0; i < 20; i++) if (i === CurrentPlayer) hits += i; print(`${hits}`);", ["true false", "13"], ["true false", "13"]);
  });
});

describe("a place by CurrentPlayer", () => {
  it("is the player's own cell of a list of the program, read and written every way", () => {
    each("let lives = [3, 4, 5]; lives[CurrentPlayer]--; lives[CurrentPlayer] += 10; print(`${lives[CurrentPlayer]} ${lives[0]} ${lives[1]}`); lives[CurrentPlayer] = 1; const was = lives[CurrentPlayer]++; print(`${was} ${lives[CurrentPlayer]} ${lives[2]}`);",
      ["12 12 4", "1 2 5"], ["13 3 13", "1 2 5"]);
  });

  it("is the player's own cell of a shared() list, which every program sees", () => {
    expect(printed("let lives = shared([3, 3, 3, 3, 3, 3, 3, 3]);\nprogram(() => { lives[CurrentPlayer]--; lives[CurrentPlayer] -= 1; if (lives[CurrentPlayer] == 1) lives[CurrentPlayer] = 20; }, { owner: [P1, P2] });\nprogram(() => { print(`${lives[0]} ${lives[1]} ${lives[2]}`); });")).toEqual(["20 20 3"]);
  });

  it("is the player's own of a Record over players, of a grid, of rows of records and of lists, and of texts", () => {
    each("const gold: Record<Player, number> = { [P1]: 5, [P2]: 7 }; gold[CurrentPlayer] += 1; gold[CurrentPlayer]++; print(`${gold[CurrentPlayer]} ${gold[P1]} ${gold[P2]}`);", ["7 7 7"], ["9 5 9"]);
    each("let g = [[1, 2], [3, 4]], t = [\"a\", \"b\"], r = [{ a: 1 }, { a: 2 }], l: number[][] = [[], []]; g[CurrentPlayer][1]++; g[1][CurrentPlayer] += 5; t[CurrentPlayer] += \"x\"; r[CurrentPlayer].a = 9; l[CurrentPlayer].push(4); print(`${g[0][1]} ${g[1][0]} ${g[1][1]} ${t[0]}${t[1]} ${r[0].a}${r[1].a} ${l[0].length}${l[1].length}`);",
      ["3 8 4 axb 92 10"], ["2 3 10 abx 19 01"]);
  });

  it("is so of a parameter given CurrentPlayer, whichever call comes first", () => {
    const top = "class Bank { gold = [10, 20, 30]; take(p: Player, n: number) { this.gold[p] -= n; return this.gold[p]; } }";
    each("const b = new Bank(); print(`${b.take(CurrentPlayer, 1)} ${b.take(P3, 1)} ${b.take(CurrentPlayer, 1)} ${b.gold[0]} ${b.gold[1]}`);", ["9 29 8 8 20"], ["19 29 18 10 18"], top);
    each("const b = new Bank(); print(`${b.take(P3, 1)} ${b.take(P3, 1)} ${b.take(CurrentPlayer, 1)} ${b.take(CurrentPlayer, 1)}`);", ["29 28 9 8"], ["29 28 19 18"], top);
  });

  it("is cell 13 of a list that has one, and a number of 13 is a number", () => {
    each("let xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; xs[CurrentPlayer] += 50; print(`${xs[13]} ${xs[CurrentPlayer]} ${xs[0]}`);", ["63 63 0"], ["63 63 0"]);
    expect(errors("program(() => { let xs = [1, 2]; const i: number = 13; print(`${xs[i]}`); xs[0]++; });")).toEqual(["xs has 2 cells, 0 … 1; there is no xs[13]."]);
  });

  it("is refused in a sentence when the list has no cell for a player the program is for", () => {
    expect(errors("let lives = shared([3]);\nprogram(() => { lives[CurrentPlayer]--; }, { owner: [P1, P2] });")).toEqual(["lives has 1 cell, and this program runs for P2: give it one for every player the program is for, P2's is lives[1]."]);
    expect(errors("let lives = shared([3, 3]);\nprogram(() => { lives[CurrentPlayer]--; }, { owner: AllPlayers });")).toEqual(["lives has 2 cells, and this program may run for any player from P1 to P8: give it 8."]);
  });
});

describe("CurrentPlayer as a number", () => {
  it("is 13, in sums, texts and what the script's own functions work out, and in what the game is given", () => {
    each("const n = CurrentPlayer + 1; print(`${CurrentPlayer} ${n} ${Math.max(CurrentPlayer, 1)} ${CurrentPlayer < P2} ${f(CurrentPlayer)} ${T[CurrentPlayer]} ${isMe(P1)}`);", ["13 14 13 false 1301 7 false"], ["13 14 13 false 1301 7 false"],
      "const f = (n: number) => n * 100 + 1, T: Record<number, number> = { [CurrentPlayer]: 7, 1: 5 }, isMe = (p: Player) => p === CurrentPlayer;");
    const text = JSON.stringify(compile("program(() => { let n = 1; setDeaths(CurrentPlayer, units.TerranMarine, \"add\", n); }, { owner: [P1, P2] });").ir);
    expect(text).not.toContain("\"self\"");
    expect(text).toContain("\"player\":13");
  });

  it("is said on the line where it is counted with or shown, and nowhere else", () => {
    const said = (body: string) => compile(`const KEY: Record<string, number> = { p13: 4 };\nprogram(() => { let n = 1; ${body} }, { owner: [P1, P2] });`).hints.filter((h) => h.label === "CurrentPlayer is 13").map((h) => h.note);
    for (const body of ["n = CurrentPlayer + 1;", "n += CurrentPlayer;", "n = -CurrentPlayer;"]) expect(said(body)).toEqual([expect.stringMatching(/^CurrentPlayer is 13 as a number, not the player's own.* slot\[CurrentPlayer\]/)]);
    for (const body of ["print(`player ${CurrentPlayer}`);", "print(\"player \" + CurrentPlayer);"]) expect(said(body)).toEqual([expect.stringMatching(/^CurrentPlayer is 13 as a number, not the player's own.* \$\{name\(CurrentPlayer\)\}/)]);
    for (const body of ["print(`${name(CurrentPlayer)} ${minerals(CurrentPlayer) + 1}`);", "n = KEY[`p${CurrentPlayer}`];", "let p: Player = P1; if (p === CurrentPlayer) n = 2;", "let xs = [1, 2]; xs[CurrentPlayer] += 1;"]) expect(said(body)).toEqual([]);
  });
});
