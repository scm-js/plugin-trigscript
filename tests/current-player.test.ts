/**
 * CurrentPlayer as a player the program compares, counts with and finds a place by: in a program for several players it is
 * whoever that run is for, in a program for one it is that one. Every case is run in the simulator and on a map of our own,
 * which must print the same. (An action or a condition given CurrentPlayer holds 13, the game's own number for it: `actions.test.ts`.)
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

  it("is so through a const, a field, an import's name and players.Current", () => {
    each("const mine: Player = CurrentPlayer, own = { who: CurrentPlayer }; let p: Player = P2; print(`${p == me} ${mine === p} ${mine == P1} ${me == mine} ${own.who == p} ${CONFIG.me == p} ${players.Current == p} ${p === players.Current}`);",
      ["false false true true false false false false"], ["true true false true true true true true"], "const me = CurrentPlayer, CONFIG = { me: CurrentPlayer, n: 2 };");
  });

  it("is so in a variable, a record and a list that were given CurrentPlayer", () => {
    each("let p: Player = P2, q: Player = P1; q = CurrentPlayer; let r = { who: CurrentPlayer as Player, n: 1 }; r.n++; let ws: Player[] = [P3, CurrentPlayer]; ws[0] = P1; print(`${q == p} ${r.who == p} ${ws[r.n - 1] == p} ${ws[0] == CurrentPlayer} ${ws.indexOf(p)}`);",
      ["false false false true -1"], ["true true true false 1"]);
  });

  it("is so of a parameter given CurrentPlayer, in a function run by the program and in one run as it is built", () => {
    each("let p: Player = P2; const here = (q: Player) => q === CurrentPlayer; print(`${same(p, CurrentPlayer)} ${same(CurrentPlayer, p)} ${same(CurrentPlayer, P1)} ${same(CurrentPlayer, CurrentPlayer)} ${mine(P2)} ${mine()} ${here(p)} ${team(CurrentPlayer)}`); if (mine(P2)) print(\"two\");",
      ["false false true true false true false red"], ["true true false true true true true blue", "two"],
      "function same(a: Player, b: Player) { return a === b; }\nfunction mine(p: Player = CurrentPlayer) { return p == CurrentPlayer; }\nconst team = (p: Player) => (p < P2 ? \"red\" : \"blue\");");
  });

  it("is so of a class's field, set where it is declared, by its constructor and compared in a method", () => {
    each("let p: Player = P2; const t = new Tower(CurrentPlayer), q = new Tower(P2); t.n++; print(`${t.owner == p} ${t.mine()} ${q.mine()} ${q.owner == t.owner} ${t.by == p}`);",
      ["false true false false false"], ["true true true true true"],
      "class Tower { by: Player = CurrentPlayer; n = 0; constructor(public owner: Player) {} mine() { return this.owner == CurrentPlayer; } }");
  });

  it("is so against a player's own name, in a callback and in a list built into the script", () => {
    each("print(CurrentPlayer == P1 ? \"one\" : \"two\"); for (const p of [P1, P2, P3].filter((q) => q != CurrentPlayer)) print(`${p}`); [P1, P2].forEach((q) => { if (q !== CurrentPlayer) print(`not ${q}`); }); let i = 1; print(`${W[i] == P2} ${W[i] == CurrentPlayer} ${W[i - 1] == CurrentPlayer} ${TEAM.includes(CurrentPlayer)} ${TEAM.indexOf(CurrentPlayer)}`);",
      ["one", "1", "2", "not 1", "false true false true 1"], ["two", "0", "2", "not 0", "true true false false -1"], "const W: Player[] = [P3, CurrentPlayer], TEAM: Player[] = [P3, P1];");
  });

  it("is so of a unit's owner, in a filter too, and no player owns a unit there is none of", () => {
    each("const u = first({ type: units.TerranMarine }); let xs: Player[] = [], ys: Player[] = [P2]; print(`${u?.owner == CurrentPlayer} ${CurrentPlayer === u?.owner} ${u?.owner !== CurrentPlayer} ${xs.pop() == CurrentPlayer} ${ys.at(4) == CurrentPlayer} ${ys.at(0) == CurrentPlayer} ${unitsAt(locations.Anywhere).filter((u) => u.owner === CurrentPlayer).length}`);",
      ["false false true false false false 0"], ["false false true false false true 0"]);
  });

  it("is so in functions of other files, one that names CurrentPlayer through another", () => {
    expect(printed({
      "who.ts": "import { CurrentPlayer } from \"trigscript\";\nexport const ME = CurrentPlayer;",
      "side.ts": "import { type Player } from \"trigscript\";\nimport { ME } from \"./who\";\nexport const mine = (p: Player) => p === ME;\nexport function side(p: Player) { return mine(p) ? \"mine\" : \"theirs\"; }",
      "main.ts": "import { print, program, P1, P2 } from \"trigscript\";\nimport { side } from \"./side\";\nprogram(() => { let p = 1; print(`${side(P1)} ${side(P2)}`); if (p > 0) print(side(P2)); }, { owner: [P1, P2] });",
    })).toEqual(["mine theirs", "theirs", "theirs mine", "mine"]);
  });

  it("is so of what a table was written with, the script's or the program's", () => {
    each("let p: Player = P2, i = 1; let ws = [...W], rs = [{ who: P3 as Player, n: 1 }, { who: CurrentPlayer as Player, n: 2 }], g: Player[][] = [[P1, CurrentPlayer], [CurrentPlayer, P3]]; rs[0].n++; rs.push({ who: CurrentPlayer, n: 3 }); g[1][1] = P2; const m = new Map<UnitType, Player>([[units.TerranGhost, CurrentPlayer]]); m.set(units.TerranMarine, P3); print(`${ws[i] == p} ${rs[i].who == p} ${rs[2].who == p} ${R[i].who == p} ${g[0][i] == p} ${m.get(units.TerranGhost) == p} ${R[i].who}`);",
      ["false false false false false false 0"], ["true true true true true true 1"], "const W: Player[] = [P3, CurrentPlayer], R = [{ who: P3 as Player, n: 1 }, { who: CurrentPlayer as Player, n: 2 }];");
  });

  it("is so of who a Map of the program holds, and of a task's own player", () => {
    expect(printed("program(async () => { const by = new Map<number, Player>(); by.set(3, P2); let p: Player = P2; await nextFrame(); print(`${by.get(3) == CurrentPlayer} ${by.get(4) == CurrentPlayer}`); async function task(q: Player) { await nextFrame(); if (q == CurrentPlayer) print(\"mine\"); } start(task(p)); start(task(CurrentPlayer)); }, { owner: [P1, P2] });"))
      .toEqual(["false false", "true false", "mine", "mine", "mine"]);
  });

  it("is so of an event's killer and of the unit that died", () => {
    expect(errors("program(async () => { let n = 0; on.killed((u, by) => { if (by == CurrentPlayer) n++; if (u.owner === CurrentPlayer) print(\"lost one\"); }); }, { owner: [P1, P2] });")).toEqual([]);
  });

  it("is so in a function that gives back an action or a record, or prints, for either player", () => {
    each("tell(CurrentPlayer); show(CurrentPlayer); print(label(CurrentPlayer)); const c = config(CurrentPlayer); print(`${c.lives} ${guard(CurrentPlayer)}`);",
      ["you are 1", "first", "one", "5 one of us"], ["you are 2", "second", "other", "6 one of us"],
      "function tell(p: Player) { return displayText(`you are ${p + 1}`); }\nfunction show(p: Player) { return p === P1 ? displayText(\"first\") : displayText(\"second\"); }\nfunction label(p: Player) { switch (p) { case P1: return \"one\"; default: return \"other\"; } }\nfunction config(p: Player) { return { lives: p === P1 ? 5 : 6 }; }\nfunction guard(p: Player) { return p === AllPlayers ? \"all\" : \"one of us\"; }");
  });

  it("is still 13 where a number of the script's is compared with it", () => {
    expect(forOne("let p: Player = 13; print(`${p == CurrentPlayer} ${CurrentPlayer == 13}`);")).toEqual(["true true"]);
  });
});

describe("switch and CurrentPlayer", () => {
  it("switches on it", () => {
    each("switch (me) { case P1: print(\"one\"); break; case P2: print(\"two\"); break; default: print(\"other\"); }", ["one"], ["two"], "const me: Player = CurrentPlayer;");
  });
  it("takes it as a case in a program for one player, and says what to write in one for several", () => {
    const body = "let p: Player = P2; switch (p) { case CurrentPlayer: print(\"mine\"); break; case P1: print(\"one\"); break; default: print(\"other\"); }";
    expect(forTwo(body)).toEqual(["mine"]);
    expect(errors(`program(() => { ${body} }, { owner: [P1, P2] });`)).toEqual(["Which player CurrentPlayer is differs in each run of a program for several players, and a case is one number: test it with an if (p === CurrentPlayer) before the switch."]);
  });
});

describe("a place by CurrentPlayer", () => {
  it("is the player's own cell of a list of the program, read and written every way", () => {
    each("let lives = [3, 4, 5]; lives[CurrentPlayer]--; lives[CurrentPlayer] += 10; print(`${lives[CurrentPlayer]} ${lives[0]} ${lives[1]}`); lives[CurrentPlayer] = 1; const was = lives[CurrentPlayer]++; print(`${was} ${lives[CurrentPlayer]} ${lives[2]}`);",
      ["12 12 4", "1 2 5"], ["13 3 13", "1 2 5"]);
  });

  it("is the player's own cell of a shared() list, which every program sees", () => {
    expect(printed("let lives = shared([3, 3, 3, 3, 3, 3, 3, 3]);\nprogram(() => { lives[CurrentPlayer]--; lives[CurrentPlayer] -= 1; if (lives[CurrentPlayer] == 1) lives[CurrentPlayer] = 20 + CurrentPlayer; }, { owner: [P1, P2] });\nprogram(() => { print(`${lives[0]} ${lives[1]} ${lives[2]}`); });")).toEqual(["20 21 3"]);
  });

  it("is the player's own of a Record, a Map and a Set over players", () => {
    each("const gold: Record<Player, number> = { [P1]: 5, [P2]: 7 }; gold[CurrentPlayer] += 1; gold[CurrentPlayer]++; const m = new Map<Player, number>(), s = new Set<Player>([P2]); m.set(CurrentPlayer, 4); print(`${gold[CurrentPlayer]} ${gold[P1]} ${gold[P2]} ${m.get(P1) ?? 0} ${m.has(CurrentPlayer)} ${s.has(CurrentPlayer)}`);",
      ["7 7 7 4 true false"], ["9 5 9 0 true true"]);
  });

  it("is the player's own of what the script has: numbers, texts, records and a Map", () => {
    each("print(`${START[CurrentPlayer]} ${NAMES[CurrentPlayer]} ${ROWS[CurrentPlayer].n} ${PRICE.get(CurrentPlayer)}`);", ["10 a 1 5"], ["20 b 2 6"],
      "const START = [10, 20], NAMES = [\"a\", \"b\"], ROWS = [{ n: 1 }, { n: 2 }], PRICE = new Map<Player, number>([[P1, 5], [P2, 6]]);");
  });

  it("is the player's own row of a grid, of records and of texts, and a method's parameter's", () => {
    each("let g = [[1, 2], [3, 4]], t = [\"a\", \"b\"], r = [{ a: 1 }, { a: 2 }]; g[CurrentPlayer][1]++; g[1][CurrentPlayer] += 5; t[CurrentPlayer] += \"x\"; r[CurrentPlayer].a = 9; const b = new Bank(); print(`${g[0][1]} ${g[1][0]} ${g[1][1]} ${t[0]}${t[1]} ${r[0].a}${r[1].a} ${b.take(CurrentPlayer, 1)} ${b.gold[0]}`);",
      ["3 8 4 axb 92 9 9"], ["2 3 10 abx 19 19 10"], "class Bank { gold = [10, 20]; take(p: Player, n: number) { this.gold[p] -= n; return this.gold[p]; } }");
  });

  it("says so when the list has no cell for a player the program is for", () => {
    expect(errors("let lives = shared([3]);\nprogram(() => { lives[CurrentPlayer]--; }, { owner: [P1, P2] });")).toEqual(["lives has 1 cell, 0 … 0, and this program runs for P2, whose own would be lives[1]: give the list a cell for every player the program is for."]);
  });

  it("keeps what a script wrote for 13 itself", () => {
    expect(forTwo("print(`${BY[CurrentPlayer]}`);", "const BY: Record<number, number> = { [CurrentPlayer]: 7, 1: 5 };")).toEqual(["7"]);
  });
});

describe("CurrentPlayer as a number", () => {
  it("is the number of the player the program runs for: P1 is 0", () => {
    each("const n = CurrentPlayer + 1; let k = 10 * CurrentPlayer; k += CurrentPlayer; print(`${CurrentPlayer} ${n} ${k} ${-CurrentPlayer} ${~CurrentPlayer} ${CurrentPlayer < 1} ${CurrentPlayer >= P2} ${Math.max(CurrentPlayer, 1)} ${String(CurrentPlayer)} ${f(CurrentPlayer)} ${players.Current + 1}`);",
      ["0 1 0 0 -1 true false 1 0 1 1"], ["1 2 11 -1 -2 false true 1 1 101 2"], "function f(n: number) { return n * 100 + 1; }");
  });

  it("ends a loop, in a function that calls itself and in one kept as a value", () => {
    each("let n = 0, k = 3; for (let i = 0; i <= CurrentPlayer; i++) n += 5; const fs: ((n: number) => number)[] = []; fs.push((n) => n + CurrentPlayer); fs.push((n) => (n === CurrentPlayer ? 50 : 60)); k = 1; print(`${n} ${down(3)} ${fs[k - 1](5)} ${fs[k](1)}`);",
      ["5 3 5 60"], ["10 112 6 50"], "function down(n: number): number { if (n <= 0) return CurrentPlayer * 100; return down(n - 1) + (n === CurrentPlayer ? 10 : 1); }");
  });

  it("asks the game nothing in a program for one player, and stays 13 in what the game is given", () => {
    const one = compile("program(() => { let n = CurrentPlayer + 1; setDeaths(CurrentPlayer, units.TerranMarine, \"add\", n); }, { owner: P2 });");
    expect(JSON.stringify(one.ir)).not.toContain("\"self\"");
    const text = JSON.stringify(compile("program(() => { let n = 1; setDeaths(CurrentPlayer, units.TerranMarine, \"add\", n); }, { owner: [P1, P2] });").ir);
    expect(text).not.toContain("\"self\"");
    expect(text).toContain("\"player\":13");
  });
});

describe("a function of the script's that asks which player it was given", () => {
  // Every line here: what 4.8.0 gave for a program of one player, whose own number is 13 when the script is built.
  it("runs once a call and keeps what it keeps", () => {
    const top = `const rows: string[] = []; const nextRow = () => rows.push(""); const row = (p: Player) => nextRow() * 10 + (p === CurrentPlayer ? 1 : 0);
const QUEUE = [4, 5, 6]; const take = (p: Player) => QUEUE.shift()! + (p === CurrentPlayer ? 100 : 0);`;
    expect(forOne("print(`${row(CurrentPlayer)} ${row(P3)} ${row(P4)} | ${take(CurrentPlayer)} ${take(P3)} ${take(P4)}`);", top)).toEqual(["11 20 30 | 104 5 6"]);
    // For several players the answer is the game's, and what the function keeps is not: said, and not a wrong turn.
    expect(errors(`${top}\nprogram(() => { print(\`\${row(CurrentPlayer)} \${row(P2)}\`); }, { owner: [P1, P2] });`).join()).toMatch(/also changes what the script keeps \(rows\.push\(""\)\)/);
  });

  it("gives an action, a condition's argument, a comment and a text of the trigger level their own, in either program", () => {
    const top = `const title = (p: Player) => (p === CurrentPlayer ? "You" : "They"); const kind = (p: Player) => (p === CurrentPlayer ? units.TerranMarine : units.TerranGhost);
const cost = (p: Player) => (p === CurrentPlayer ? 3 : 5); const memo = new Map<Player, string>(); const label = (p: Player) => { if (!memo.has(p)) memo.set(p, p === CurrentPlayer ? "me" : "you"); return memo.get(p)!; };`;
    for (const owner of ["P1", "[P1, P2]"]) expect(errors(`${top}\nprogram(() => { setMissionObjectives(title(CurrentPlayer)); setDeaths(P1, kind(CurrentPlayer), "add", cost(CurrentPlayer)); comment(\`pay \${CurrentPlayer}\`); if (deaths(P1, units.TerranMarine) >= cost(CurrentPlayer)) print(label(CurrentPlayer)); }, { owner: ${owner} });`)).toEqual([]);
    each("print(`${title(CurrentPlayer)} ${title(P4)} ${cost(CurrentPlayer)} ${label(CurrentPlayer)} ${label(P4)} ${label(CurrentPlayer)}`);",
      ["You They 3 me you me"], ["You They 3 me you me"], top);
  });

  it("says true and false for P1 to P8 by name, also through a record, a rest and a function's answer", () => {
    each("const { me } = CFG; const r = { ...D }; r.n++; print(`${me === P1} ${who() === P1} ${ALL.filter(isMe).length} ${ALL.findIndex(isMe)} ${r.who === P2} ${SLOT[CurrentPlayer]}`);",
      ["true true 1 0 false 1"], ["false false 1 1 true 2"],
      "const CFG = { me: CurrentPlayer, foe: P3 }; const who = () => CurrentPlayer; const isMe = (p: Player) => p === CurrentPlayer; const ALL: Player[] = [P1, P2, P3]; const SLOT = Array.from({ length: 16 }, (_, i) => i + 1); const D = { who: CurrentPlayer as Player, n: 1 };");
  });

  it("takes a plain number for a number, and a number that was given a player for the player", () => {
    each("let n = 0; for (let i = 0; i < 20; i++) if (i === CurrentPlayer) n++; print(`${n}`);", ["1"], ["1"]);
    each("print(`${L[1] === CurrentPlayer} ${get() === CurrentPlayer} ${CFG.me === CurrentPlayer} ${get() === P3}`);", ["true true true false"], ["true true true false"],
      "const L: number[] = [5, CurrentPlayer]; const get = (): number => CurrentPlayer; const CFG: any = { me: CurrentPlayer };");
  });

  it("is written out as a number with a type said over it", () => {
    each("print(\"P\" + (CurrentPlayer as number)); print(String(CurrentPlayer!) + \"!\"); print(`${CurrentPlayer as number}`);", ["P0", "0!", "0"], ["P1", "1!", "1"]);
  });
});

describe("a table with a place for CurrentPlayer", () => {
  it("is found by a player in a variable, a field, a list and a function's parameter", () => {
    each("const a = new Tower(CurrentPlayer), b = new Tower(P3); a.shots++; let p: Player = CurrentPlayer; let who: Player[] = [P3, CurrentPlayer], i = 1; print(`${a.hp()} ${b.hp()} ${PAY.get(p) ?? 0} ${PAY.get(CurrentPlayer) ?? 0} ${HP[p]} ${HP[who[i]]} ${hp(CurrentPlayer)} ${hp(P3)}`); i = 0;",
      ["70 30 5 5 70 70 70 30"], ["70 30 5 5 70 70 70 30"],
      "const HP: Record<number, number> = { [CurrentPlayer]: 70, [P3]: 30 }; const PAY = new Map<Player, number>([[CurrentPlayer, 5], [P3, 6]]); class Tower { shots = 0; constructor(public owner: Player) {} hp() { return HP[this.owner]; } } const hp = (p: Player) => HP[p];");
  });

  it("is found by a text made with it, and refused with a place for that player too", () => {
    each("print(`${KEY.get(`p${CurrentPlayer}`) ?? 0} ${key(CurrentPlayer)}`);", ["4 4"], ["4 4"], "const KEY = new Map<string, number>([[`p${CurrentPlayer}`, 4]]); const key = (p: Player) => KEY.get(`p${p}`) ?? 0;");
    expect(errors("const T: Record<number, number> = { [CurrentPlayer]: 7, [P2]: 5 };\nprogram(() => { let p: Player = CurrentPlayer; print(`${T[p]}`); p = P3; }, { owner: P2 });")).toEqual([expect.stringMatching(/^This table has a place for P2 and one for CurrentPlayer/)]);
  });

  it("`in` and has() ask for it", () => {
    each("print(`${CurrentPlayer in T} ${has(CurrentPlayer)} ${has(P3)} ${has(P4)} ${S.has(CurrentPlayer)} ${S.has(P4)} ${CurrentPlayer in AB}`);", ["true true true false true false true"], ["true true true false true false true"],
      "const T: Record<number, number> = { [CurrentPlayer]: 7, 2: 5 }; const has = (p: Player) => p in T; const S = new Set<Player>([CurrentPlayer]); const AB = [\"a\", \"b\"];");
  });
});
