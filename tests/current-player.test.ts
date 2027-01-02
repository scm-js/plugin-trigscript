/**
 * CurrentPlayer in a program: 13, the game's own number for the player a trigger runs for, but for two things. Compared with a
 * player of the program it is that player, and a place in a list of the program's that has no cell 13 is that player's. Every
 * case is run in the simulator and on a map of our own, which must print the same.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames, scriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames(), FRAMES = 12;
const compile = (source: string | Record<string, string>) => compileScript(ts, typeof source === "string" ? { "main.ts": source } : source, NAMES, { lib: LIB, own: OWN });
const units = (name: string) => NAMES.units.entries.find((e) => e.keys.includes(name))!.value;
const errors = (source: string) => compile(source).diagnostics.map((d) => d.message);
/** What a script prints, in order, the same in the simulator and on the built map. */
function printed(source: string | Record<string, string>, pastTheEnd = false): string[] {
  const r = compile(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
  expect(sim.faults.filter((f) => !pastTheEnd || !f.message.includes("past the end"))).toEqual([]);
  const lines = sim.events.filter((e) => e.text !== undefined).map((e) => e.text!);
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  expect(walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, FRAMES).printed.map((p) => p.text)).toEqual(lines);
  return lines;
}
/** A program's body run for P1 and P2 at once, for P2 alone, and for P1 alone (the owner a program has when it names none). */
const forBoth = (body: string, top = "", pastTheEnd = false) => printed(`${top}\nprogram(() => { ${body} }, { owner: [P1, P2] });`, pastTheEnd);
const forTwo = (body: string, top = "", pastTheEnd = false) => printed(`${top}\nprogram(() => { ${body} }, { owner: P2 });`, pastTheEnd);
const forOne = (body: string, top = "", pastTheEnd = false) => printed(`${top}\nprogram(() => { ${body} });`, pastTheEnd);
/** The same body for both players and for each alone: a run for several players is each player's own. */
function each(body: string, first: string[], second: string[], top = "", pastTheEnd = false) {
  expect(forOne(body, top, pastTheEnd)).toEqual(first);
  expect(forTwo(body, top, pastTheEnd)).toEqual(second);
  expect(forBoth(body, top, pastTheEnd)).toEqual([...first, ...second]);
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

  it("is not so of the hole a lookup finds, asked at once or kept under a name: a constant Map and record, a record of the program's, past a list's end", () => {
    const top = "const HERO = new Map<UnitType, Player>([[units.TerranMarine, P1], [units.TerranFirebat, P2]]), REC: Record<number, Player> = { 3: P1, 5: P2 };\n";
    for (const [look, one, two] of [
      ["HERO.get(k as UnitType)", units("TerranMarine"), units("TerranFirebat")], ["REC[k]", 3, 5], ["own[k as Player]", 3, 5], ["xs[k]", 1, 0],
    ] as [string, number, number][])
      each(`let own: Record<Player, Player> = { [P4]: P1 }, xs: Player[] = [P2, P1], ks = [${one}, ${two}, 7]; own[P6] = P2; for (const k of ks) { const who = ${look}; print(\`\${${look} === CurrentPlayer} \${CurrentPlayer !== ${look}} \${who === CurrentPlayer}\`); }`,
        ["true false true", "false true false", "false true false"], ["false true false", "true false true", "false true false"], top, true);
  });

  it("is not so of what an empty queue gives, in a const and in a function it is handed to", () => {
    each("let q: Player[] = [P2, P1]; q.length = 0; const next = q[0], last = q.pop(); print(`${q[0] === CurrentPlayer} ${next === CurrentPlayer} ${last === CurrentPlayer} ${mine(q[0])}`); q.push(P2); const now = q[0]; print(`${now === CurrentPlayer} ${mine(q[0])}`);",
      ["false false false false", "false false"], ["false false false false", "true true"], "const mine = (p: Player) => p === CurrentPlayer;", true);
  });

  it("is not so of nobody in a let that is given another player each turn, nor in a function that hands him on", () => {
    each("let q: Player[] = [P2], k = 0; while (k < 3) k++; q.push(P1); let who: Player = q[k]; const line = () => `${who === CurrentPlayer} ${mine(who)} ${far(who)}`; print(line()); for (let i = -1; i < 3; i++) { who = q[i]; print(line()); }",
      ["false false false", "false false false", "false false false", "true true true", "false false false"], ["false false false", "false false false", "true true true", "false false false", "false false false"],
      "const mine = (p: Player) => p === CurrentPlayer;\nfunction far(p: Player) { return mine(p); }", true);
  });

  it("is not so of nobody in a name or a field that may hold nothing, by whichever way he gets there, and is so of Player 1 the same way", () => {
    const next = "let cur: Player | undefined = q[0];", say = "let s = \"\"; const ask = (b: boolean) => { s += b ? \"y\" : \"n\"; };";
    const both = (body: string, first: string, second: string, top = "") => each(`${say} const q: Player[] = [P2]; q.length = 0; q.push(P1); ${body} print(s);`, [first], [second], top, true);
    both(`${next} ask(cur === CurrentPlayer); q.shift(); cur = q[0]; ask(cur === CurrentPlayer); q.push(P2); cur = q[0]; ask(cur === CurrentPlayer); cur = undefined; ask(cur === CurrentPlayer); cur = P1; ask(cur === CurrentPlayer);`, "ynnny", "nnynn");
    both("const [a] = q; ask(a === CurrentPlayer); q.shift(); const [b] = q; ask(b === CurrentPlayer);", "yn", "nn");
    both("const st: { turn: Player | undefined } = { turn: undefined }; for (let i = 0; i < 3; i++) { ask(st.turn === CurrentPlayer); st.turn = q.shift(); }", "nyn", "nnn");
    both("const g = new Game(); g.next(q); ask(g.mine()); g.next(q); ask(g.mine());", "yn", "nn", "class Game { turn: Player | undefined; next(q: Player[]) { this.turn = q.shift(); } mine() { return this.turn === CurrentPlayer; } }");
    both("let k = 0; for (; k < 5; k++) { const h = k > 1 ? HERO[k] : q[0]; ask(h === CurrentPlayer); }", "yynyn", "nnynn", "const HERO: Record<number, Player> = { 2: P2, 3: P1 };");
    both("let k = 0; for (; k < 6; k++) ask(HERO[k] === CurrentPlayer);", "nnnynn", "nnynnn", "const HERO: Record<number, Player> = { 2: P2, 3: P1 };");
  });

  it("stays false for nobody and for Player 1 alike, and says so on the line, where a place does not say whether there is one", () => {
    const top = "const at = (q: Player[], i: number): Player => q[i];", body = "const q: Player[] = [P2]; q.push(P1); let i = 0; for (; i < 4; i++) print(`${at(q, i) === CurrentPlayer}`); const r = { who: at(q, i) }; r.who = q[i]; print(`${r.who === CurrentPlayer}`);";
    for (const owner of ["P1", "P2", "[P1, P2]"]) {
      const r = compile(`${top}\nprogram(() => { ${body} }, { owner: ${owner} });`);
      expect(r.hints.filter((h) => h.label === "false for Player 1").length).toBe(owner === "P2" ? 0 : 1);
    }
    // (What the function gives says itself whether there is one: Player 1 is found in the list.)
    expect([forOne(body, top, true), forTwo(body, top, true)]).toEqual([["false", "true", "false", "false", "false"], ["true", "false", "false", "false", "false"]]);
  });

  it("asks a table with gaps nothing past its last key", () => {
    // (No fault in the simulator either: `printed` allows none here.)
    each("let k = 0; for (; k < 8; k += 2) { print(`${BOSS[k + 1] === CurrentPlayer}`); }", ["false", "true", "false", "false"], ["false", "false", "true", "false"], "const BOSS: Record<number, Player> = { 3: P1, 5: P2 };");
  });

  it("is known on each side of three hundred lines that need it, one after the other", () => {
    const r = compile(`const ROWS: { p: Player; n: number }[] = []; for (let i = 0; i < 300; i++) ROWS.push({ p: (i % 2) as Player, n: 1 });\nprogram(() => { for (const r of ROWS) setDeaths(r.p, units.ZergDrone, r.p === CurrentPlayer ? "add" : "subtract", r.n); }, { owner: [P1, P2] });`);
    expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  });

  it("asks for a place once", () => {
    each("let q: Player[] = [P2], n = 0; q.push(P1); const at = () => { n++; return n - 2; }; for (let i = 0; i < 4; i++) print(`${q[at()] === CurrentPlayer} ${n}`);",
      ["false 1", "false 2", "true 3", "false 4"], ["false 1", "true 2", "false 3", "false 4"], "", true);
  });

  it("is the player a function is given by a look-up, each call its own: a list's, a queue's, one of two", () => {
    const top = "const S: Player[] = [P3, P2], f = (p: Player) => (p === P3 ? 1 : 0) + (p === CurrentPlayer ? 2 : 0);\nfunction pay(gold: number[], p: Player, n: number) { gold[p] += n; if (p === CurrentPlayer) print(\"you\"); }";
    each("let n = 0; print(`${f(S[n])}`); n++; print(`${f(S[n])}`);", ["1", "0"], ["1", "2"], top);
    each("let gold = [0, 0, 0], n = 1; const q: Player[] = [P3]; q.push(P2); q.push(P1); pay(gold, q.shift()!, n + 1); pay(gold, q.shift()!, n + 2); pay(gold, n > 0 ? q[0] : q[1], 7); print(gold.join(\" \"));", ["you", "7 3 2"], ["you", "7 3 2"], top);
  });

  it("is asked in the place of a compound assignment, and inside another such question", () => {
    each("let z: Zone[] = [{ worth: 1 }, { owner: P1, worth: 2 }]; z.push({ owner: P2, worth: 4 }); let mine = [0, 0], again = 0, i = 0; while (i < 3) { mine[z[i].owner === CurrentPlayer ? 0 : 1] += z[i].worth; if (z[i].owner === CurrentPlayer) again += z[i].worth; i++; } print(`${mine[0]} ${mine[1]} ${again}`);",
      ["2 5 2"], ["4 3 4"], "type Zone = { owner?: Player; worth: number };");
    each("const st = { holder: P2 as Player, n: 0 }; let score = [0, 0], i = 0; while (i < 2) { st.holder = i == 0 ? P2 : P1; score[st.holder === CurrentPlayer ? 0 : 1]++; st.n += st.holder === CurrentPlayer ? 5 : 1; i++; } print(`${score[0]} ${score[1]} ${st.n}`);", ["1 1 6"], ["1 1 6"]);
    each("let p: Player = P3, n = 0, own: Player[] = [P3, P1, P2], q: Player[] = [P2]; if ((q[0] === CurrentPlayer ? p : p) !== CurrentPlayer) q.push(own[Math.abs(n) % 3]); print(`${q.length} ${(p == CurrentPlayer ? own[1] : own[2]) === CurrentPlayer}`);", ["2 false"], ["2 true"]);
  });

  it("is so of one of two that may be nobody, and takes from a queue only when that is the one", () => {
    each("const q: Player[] = [P3]; q.push(P1); q.push(P2); let t = 0, s = \"\"; let last: Player | undefined = undefined; while (t < 6) { const next = t % 2 == 1 ? q.shift()! : null; s += next === null ? \"-\" : next === CurrentPlayer ? \"me\" : \"no\"; s += `${q.length}`; last = t == 3 ? q[0] : undefined; if (last === CurrentPlayer) s += \"!\"; t++; } print(s);",
      ["-3no2-2me1-1no0"], ["-3no2-2no1!-1me0"]);
    // (A Map's entry is found by its look-up, and that says whether there is one.)
    const seats = "const seat = new Map<number, Player>(); seat.set(1, P2); seat.set(2, P1); let q: Player[] = [P2]; q.push(P1); let t = 0; while (t < 5) { t++;", say = "print(`${next === CurrentPlayer ? \"me\" : \"no\"} ${next ?? 9}`); }";
    for (const next of ["const next = t > 3 ? q[1] : seat.get(t);", "let next = t <= 3 ? seat.get(t) : q[1];", "const next = t > 3 ? q[1] : t > 0 ? seat.get(t) : undefined;"]) each(`${seats} ${next} ${say}`, ["no 1", "me 0", "no 9", "me 0", "me 0"], ["me 1", "no 0", "no 9", "no 0", "no 0"], "", true);
    each(`${seats} const next = t % 2 ? seat.get(t) : q[0]; print(\`\${next ?? 9}\`); } if (t > 90 && q[0] === CurrentPlayer) print("me");`, ["1", "1", "9", "1", "9"], ["1", "1", "9", "1", "9"]);
  });

  it("is not so of what is worked out from nobody, and the line says that it is false for Player 1", () => {
    // (Past the end of a table of the script's he is -1, which plus 1 is not Player 1 either.)
    for (const p of ["((slots[t] + 1) as Player)", "((slots[t] * 2 + 2) as Player)", "((rows[t % 3]?.p + 1) as Player)", "next(slots[t])", "((w + 1) as Player)"])
      expect([p, forOne(`const slots: Player[] = [P2, P1], rows = [{ p: P2 }, { p: P1 }], next = (x: Player) => (x + 1) as Player; let t = 0, s = ""; while (t < 4) { const w = slots[t]; s += ${p} === CurrentPlayer ? "y" : "n"; t++; } print(s);`, "", true)]).toEqual([p, ["nnnn"]]);
    const body = (p: string) => `const slots: Player[] = [P2, P1]; let q: Player[] = [P2]; q.push(P1); let t = 0, s = ""; while (t < 4) { s += ${p} === CurrentPlayer ? "y" : "n"; t++; } print(s);`;
    for (const p of ["(Math.min(q[t], 7) as Player)", "(Math.min(slots[t], 7) as Player)", "((slots[t] % 4) as Player)", "((q[t] + 0) as Player)", "(Math.abs(-q[t]) as Player)"]) {
      expect([p, forOne(body(p), "", true)]).toEqual([p, ["nnnn"]]);
      expect([p, forTwo(body(p), "", true)]).toEqual([p, ["ynnn"]]);
      expect(compile(`program(() => { ${body(p)} });`).hints.filter((h) => h.label === "false for Player 1").length, p).toBe(1);
    }
    // (A count is somebody: a turn that goes round the players.)
    each("let turn = 0, s = \"\"; while (s.length < 6) { s += turn as Player === CurrentPlayer ? \"y\" : \"n\"; turn = (turn + 1) % 3; } print(s);", ["ynnynn"], ["nynnyn"]);
    expect(compile("program(() => { let turn = 0; while (turn < 9) { if ((turn % 3) as Player === CurrentPlayer) print(\"me\"); turn += 1; } });").hints.filter((h) => h.label === "false for Player 1")).toEqual([]);
  });

  it("is not so of a field a constant row has not got, taken out of it by a pattern, and is so of one it has", () => {
    const top = "const ROWS: { who?: Player; a: { who?: Player }; n: number }[] = [{ a: {}, n: 1 }, { who: P2, a: { who: P2 }, n: 2 }, { who: P1, a: { who: P1 }, n: 3 }];\nconst mine = ({ who, n }: { who?: Player; n: number }) => (who === CurrentPlayer ? `f${n}` : \"\");";
    for (const [take, is] of [["const { who, n } = ROWS[k];", "who === CurrentPlayer"], ["const c = ROWS[k]; const { who, n } = c;", "who === CurrentPlayer"], ["const { a: { who }, n } = ROWS[k];", "who === CurrentPlayer"], ["const { who, n } = rows[k];", "who === CurrentPlayer"], ["const n = k + 1, t = mine(ROWS[k]);", "t !== \"\""]])
      each(`let rows: { who?: Player; n: number }[] = [{ n: 1 }]; rows.push({ who: P2, n: 2 }); rows.push({ who: P1, n: 3 }); let k = 0; while (k < 3) { ${take} if (${is}) print(\`\${n} is mine\`); k++; }`, ["3 is mine"], ["2 is mine"], top);
  });

  it("is not so of a name nobody was put in yet that a function sets, where TypeScript takes it for undefined still", () => {
    const tail = "if (t === 1) got(P1); t++; }";
    for (const none of ["undefined", "null"]) for (const [ask, is] of [["", "(m.get(t) ?? last) === CurrentPlayer"], ["const w = m.get(t) ?? last;", "w === CurrentPlayer"]])
      for (const lines of [forOne, forBoth].map((run) => run(`const m = new Map<number, Player>(); m.set(7, P2); let last: Player | ${none} = ${none}, t = 0; const got = (x: Player) => { last = x; }; while (t < 2) { ${ask} print(\`\${${is}}\`); ${tail}`))) expect(new Set(lines), `${none} ${ask}${is}`).toEqual(new Set(["false"]));
    expect(printed("program(async () => { const show = async (x: Player | undefined) => { print(`${x === CurrentPlayer}`); await nextFrame(); }; let last: Player | undefined = undefined, t = 0; const got = (x: Player) => { last = x; }; start(show(t > 8 ? last : last)); await nextFrame(); if (t) got(P1); });")).toEqual(["false"]);
  });

  it("is not so of nobody written as somebody (x!) and handed on: to a function, a field, a closure, a list, a Map", () => {
    const top = "const ROWS: { who?: Player }[] = [{}, { who: P2 }];\nconst isMe = (x: Player) => x === CurrentPlayer; const same = (x: Player): Player => x; function* give(x: Player): Generator<Player> { yield x; }\nclass Seat { by?: Player; constructor(public p: Player) {} put(x: Player) { this.p = x; } }";
    const before = "let k = 0; const o = { w: undefined as Player | undefined }, seat = new Seat(P2), m = new Map<number, Player>(); if (k) { o.w = P2; seat.by = P2; } let lu = undefined as Player | undefined; if (k) lu = P2; let rs: { who?: Player }[] = [{}]; rs.push({ who: P2 });";
    // (Each in a block of its own, for each way nobody comes.)
    const ways = (no: string) => [["", `isMe(${no})`], ["", `same(${no}) === CurrentPlayer`], [`const s = new Seat(P2); s.put(${no});`, "s.p === CurrentPlayer"], [`let v: Player = P2; const set = (x: Player) => { v = x; }; set(${no});`, "v === CurrentPlayer"],
      [`let xs: Player[] = [P2]; xs.push(${no});`, "xs[k + 1] === CurrentPlayer"], [`const b = new Map<number, Player>(); b.set(300, ${no});`, "b.get(300) === CurrentPlayer"], [`let v: Player = P2; for (const x of give(${no})) v = x;`, "v === CurrentPlayer"], [`const y: Player | undefined = ${no};`, "isMe(y!)"], ["", `(k ? P2 : ${no}) === CurrentPlayer`]];
    for (const no of ["o.w!", "seat.by!", "lu!", "ROWS[k].who!", "rs[k].who!", "m.get(k)!"]) expect([no, ...forOne(`${before} let out = ""; ${ways(no).map(([take, is]) => `{ ${take} out += ${is} ? "y" : "n"; }`).join(" ")} print(out); if (k) k++;`, top, true)]).toEqual([no, "nnnnnnnnn"]);
    // (Tested first, he is somebody.)
    each("const m = new Map<number, Player>(); m.set(1, P1); m.set(2, P2); let t = 0, s = \"\"; while (t < 3) { const w = m.get(t); if (w !== undefined) s += isMe(w) ? \"y\" : \"n\"; t++; } print(s);", ["yn"], ["ny"], top);
  });

  it("is not so of a field of a row that is not there, read with ?. and handed on, and is so of one that is", () => {
    const top = "type Row = { who: Player; at: { who: Player } };\nconst ROWS: Row[] = [{ who: P2, at: { who: P2 } }];\nclass Round { who?: Player; begin(p?: Player) { this.who = p; } }";
    const before = "const rows: Row[] = [{ who: P2, at: { who: P2 } }], round = new Round(), order: Player[] = [], o: { w: Player } = { w: P2 }, m = new Map<number, Player>(); let t = 0, n = 0, w: Player | undefined = P2, a: Player = P2, b: Player = P2;\nconst tell = async (p?: Player) => { if (p === CurrentPlayer) n++; await nextFrame(); }, look = (i: number) => rows[i]?.who;";
    const ways = (no: string) => [[`order.push(${no}!);`, "order[order.length - 1] === CurrentPlayer"], [`round.begin(${no});`, "round.who === CurrentPlayer"], [`o.w = ${no}!;`, "o.w === CurrentPlayer"], [`m.set(1, ${no}!);`, "m.get(1) === CurrentPlayer"], [`[a, b] = [${no}!, a];`, "a === CurrentPlayer"], [`w = ${no};`, "w === CurrentPlayer"], [`const c = ${no};`, "c === CurrentPlayer"], [`start(tell(${no}), { max: 4 });`, "n > 0"]];
    for (const no of ["rows[t]?.who", "ROWS[t]?.who", "rows[t]?.at.who", "rows[t]?.at?.who", "rows[t]?.at!.who", "look(t)"]) {
      const source = `${top}\nprogram(async () => { ${before} while (t < 3) { let s = "";\n${ways(no).map(([take, is]) => `{ ${take} s += ${is} ? "y" : "n"; }`).join("\n")}\nprint(s); t++; await nextFrame(); } });`;
      expect([no, ...printed(source, true)]).toEqual([no, "nnnnnnnn", "nnnnnnnn", "nnnnnnnn"]);
      // (With a row of Player 1 after it, he is told from the rows that are not there. The task that is started runs after the line that asks.)
      const his = source.replaceAll("[{ who: P2, at: { who: P2 } }]", "[{ who: P2, at: { who: P2 } }, { who: P1, at: { who: P1 } }]");
      expect([no, ...printed(his, true)]).toEqual([no, "nnnnnnnn", "yyyyyyyn", "nnnnnnny"]);
      expect(compile(his).hints.filter((h) => h.label === "false for Player 1"), no).toEqual([]);
    }
    // (With no `?.` JavaScript stops where there is no row: what is read is somebody.)
    expect(forOne("const rows: { who: Player }[] = [{ who: P2 }]; rows.push({ who: P1 }); const order: Player[] = []; let t = 0; while (t < 2) { order.push(rows[t].who); print(`${order[t] === CurrentPlayer}`); t++; }")).toEqual(["false", "true"]);
  });

  it("is not so of nobody put in as a key, when the keys are gone through", () => {
    const tables = (no: string) => [`const s = new Set<Player>(); s.add(${no}); for (const p of s)`, `const s = new Set<number>(); s.add(${no}); for (const n of s)`, `const s = new Map<Player, number>(); s.set(${no}, 5); for (const [p] of s)`, `const s = new Map<number, number>(); s.set(${no}, 5); for (const [n] of s)`];
    for (const no of ["q.shift()!", "q[0]", "o.w!"]) expect([no, ...forOne(`let k = 0, t = "", q: Player[] = [P2]; q.shift(); const o = { w: undefined as Player | undefined }; if (k) o.w = P2; ${tables(no).map((loop) => `{ ${loop} t += ${/\bp\b/.test(loop) ? "p" : "(n as Player)"} === CurrentPlayer ? "y" : "n"; }`).join(" ")} print(t); if (k) k++;`, "", true)]).toEqual([no, "nnnn"]);
  });

  it("is not so of a unit's number that nobody was kept in, nor of what a message says when there is none, and the line says so", () => {
    const u = "const seat = new Map<number, Player>(); seat.set(1, P2); let q: Player[] = [P2]; q.shift(); const u = first({ type: units.TerranMarine }); if (!u) return;";
    const got = (body: string, past: boolean) => {
      const r = compile(`program(() => { ${body} });`), sim = simulatePrograms(r.ir, FRAMES, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 }, units: [{ type: units("TerranMarine"), owner: 0, x: 100, y: 100 }] });
      expect(sim.faults.filter((f) => !past || !f.message.includes("past the end"))).toEqual([]);
      return [...sim.events.filter((e) => e.text !== undefined).map((e) => e.text!), r.hints.filter((h) => h.label === "false for Player 1").length];
    };
    for (const field of ["kills", "energy"]) for (const [no, past] of [["seat.get(4)!", false], ["q[0]", true]] as const) {
      expect([field, no, ...got(`${u} u.${field} = ${no}; print(\`\${(u.${field} as Player) === CurrentPlayer}\`);`, past)]).toEqual([field, no, "false", 1]);
    }
    expect(printed("program(async () => { let n = 0; while (n < 2) { n++; const m = chatted(P1, \"kick {p}\"); print(`${m!.p as Player === CurrentPlayer}`); await nextFrame(); } });")).toEqual(["false", "false"]);
  });

  it("is so of Player 1, and not of nobody, out of a row that may not be there and out of a function that may give nothing", () => {
    const rows = "const R: { o: Player }[] = [{ o: P1 }]; R.push({ o: P2 }); const c = new Kept();", every = "for (let k = 0; k < 4; k++) {";
    each(`${rows} ${every} let w: Player | undefined = R[k]?.o; if (k > 9) w = P3; const o: { w?: Player } = { w: R[k]?.o }; c.w = R[k]?.o; const t = k < 5 ? R[k]?.o : undefined; print(\`\${w === CurrentPlayer} \${o.w === CurrentPlayer} \${c.w === CurrentPlayer} \${is(R[k]?.o)} \${t === CurrentPlayer} \${(R[k]?.o ?? P3) === CurrentPlayer}\`); }`,
      ["true true true true true true", ...Array(3).fill("false false false false false false")], ["false false false false false false", "true true true true true true", ...Array(2).fill("false false false false false false")],
      "class Kept { w: Player | undefined = undefined; } function is(p: Player | undefined) { return p === CurrentPlayer; }");
    each(`const l: Player[] = [P1]; l.push(P2); const m = new Map<number, Player>(); m.set(0, P1); m.set(1, P2); ${every} const w = pass(l[k]), g = m.get(k), f = () => g; print(\`\${w === CurrentPlayer} \${pass(m.get(k)) === CurrentPlayer} \${at(l, k) !== CurrentPlayer} \${f() === CurrentPlayer} \${(pass(l[k]) ?? P3) === CurrentPlayer}\`); }`,
      ["true true false true true", ...Array(3).fill("false false true false false")], ["false false true false false", "true true false true true", ...Array(2).fill("false false true false false")],
      "function pass(p: Player | undefined) { return p; } function at(l: Player[], k: number): Player | undefined { return l[k]; }");
  });

  it("is so of the owner of a unit that is there, kept in a name, a field or handed on, and not of the owner of none", () => {
    const r = compile(`class Kept { w: Player | undefined = undefined; } function is(p: Player | undefined) { return p === CurrentPlayer; }
program(() => { const c = new Kept(); for (let k = 0; k < 2; k++) { const u = first({ type: units.TerranFirebat }), w = u?.owner; let l = u?.owner; if (k > 9) l = P2; const r = { o: u?.owner }; c.w = u?.owner;
  print(\`\${w === CurrentPlayer} \${CurrentPlayer !== w} \${l === CurrentPlayer} \${r.o === CurrentPlayer} \${c.w === CurrentPlayer} \${is(u?.owner)} \${is(w)} \${w! === CurrentPlayer} \${(w ?? P3) === CurrentPlayer}\`); createUnit(P1, units.TerranFirebat, 1, locations.Anywhere); } });`);
    expect(r.diagnostics.map((d) => d.message)).toEqual([]);
    expect(simulatePrograms(r.ir, 4, { strings: r.strings, players: [0, 1] }).events.filter((e) => e.text !== undefined).map((e) => e.text)).toEqual(["false true false false false false false false false", "true false true true true true true true true"]);
  });

  it("asked by a loop that is gone through once, because the answer is known to be no, needs no wait", () => {
    // (4.8.0 took these; what it asks is two questions now, both answered.)
    for (const [body, lines] of [["let turn: Player = P1, n = 0; turn = ((turn + 1) % 3) as Player; do { n++; turn = n > 3 ? P3 : turn; } while (turn === CurrentPlayer); print(`${turn} ${n}`);", ["1 1"]], ["let p: Player = P1, n = 0; if (n > 0) p = P2; do { n--; p = p === CurrentPlayer ? P3 : p; } while (p === CurrentPlayer); print(`${n}`);", ["-1"]]] as const)
      expect(printed(`program(() => { ${body} });`), body).toEqual(lines);
    // (One that may be true and never changes would freeze the game.)
    expect(errors("program(() => { let t: Player = P1, n = 0; t = ((t + 1) % 2) as Player; do { n++; } while (t === CurrentPlayer); });")).toEqual([expect.stringContaining("never changes inside it")]);
  });

  it("is not so of a count of deaths that nobody was kept in", () => {
    expect(forOne("let q: Player[] = [P2]; q.shift(); setDeaths(P2, units.TerranGhost, \"set\", q[0]); print(`${deaths(P2, units.TerranGhost) as Player === CurrentPlayer}`);", "", true)).toEqual(["false"]);
  });

  it("is so of a value written as a player, and of one awaited; a player written as a number is one", () => {
    each("for (let i = 0; i < 2; i++) { const p = i as Player; print(`${i as Player === CurrentPlayer} ${<Player>i === CurrentPlayer} ${p === CurrentPlayer} ${(p as number) === CurrentPlayer}`); }",
      ["true true true false", "false false false false"], ["false false false false", "true true true false"]);
    expect(printed("async function vote(): Promise<Player> { await nextFrame(); let p: Player = P2; return p; }\nprogram(async () => { print(`${(await vote()) === CurrentPlayer}`); }, { owner: [P1, P2] });")).toEqual(["false", "true"]);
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

  it("leaves a helper that asks before it reads as it is, where the list has no cell for a player the program is for", () => {
    const top = "let lives = shared([3]), on = shared(true);\nfunction alive(p: Player) { return on && p < 1 && lives[p] > 0; }\nfunction left(p: Player) { return lives[p]; }\n";
    expect(printed(`${top}program(() => { let q: Player = P1; print(\`\${alive(q)}\`); }, { owner: P1, name: "one" });\nprogram(() => { let q: Player = P1; print(\`\${alive(q)} \${alive(P1)} \${alive(CurrentPlayer)}\`); }, { owner: P2, name: "two" });`)).toEqual(["true", "true true false"]);
    expect(errors(`${top}program(() => { print(\`\${left(CurrentPlayer)}\`); }, { owner: P2 });`)).toEqual([expect.stringMatching(/^lives has 1 cell, /)]);
  });

  it("is the player's own of a list that has a cell 13 too, and a number of 13 is a number", () => {
    each("let xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; xs[CurrentPlayer] += 50; print(`${xs[13]} ${xs[CurrentPlayer]} ${xs[0]}`);", ["13 50 50"], ["13 51 0"]);
    each("print(`${LONG[CurrentPlayer]} ${LONG.at(CurrentPlayer)} ${LONG[13]}`);", ["5 5 9"], ["6 6 9"], "const LONG = [5, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 9];");
    expect(errors("program(() => { let xs = [1, 2]; const i: number = 13; print(`${xs[i]}`); xs[0]++; });")).toEqual(["xs has 2 cells, 0 … 1; there is no xs[13]."]);
  });

  it("is the player's own cell of a list that nothing changes, by [] and by at(), of numbers, texts, flags, rows and lists", () => {
    const top = "const START = [5, 9, 7], WHO = [\"a\", \"b\"], ON = [true, false], ROWS = [{ n: 3 }, { n: 4 }], G = [[1, 2], [3, 4]], gold = (p: Player) => START[p];";
    each("const k = START[CurrentPlayer]; print(`${START[CurrentPlayer]} ${START.at(CurrentPlayer)} ${k + 1} ${WHO[CurrentPlayer]} ${WHO.at(CurrentPlayer)} ${ON[CurrentPlayer]} ${ROWS[CurrentPlayer].n} ${G[CurrentPlayer][1]} ${gold(CurrentPlayer)} ${START[CurrentPlayer] ?? 1}`);",
      ["5 5 6 a a true 3 2 5 5"], ["9 9 10 b b false 4 4 9 9"], top);
  });

  it("is the player's own cell of a list whose length changes, read and written", () => {
    each("let xs: number[] = []; xs.push(5); xs.push(6); xs.push(7); xs[CurrentPlayer] += 10; xs[CurrentPlayer]++; print(`${xs[CurrentPlayer]} ${xs.at(CurrentPlayer)} ${xs[0]} ${xs[1]} ${xs.length}`);", ["16 16 16 6 3"], ["17 17 5 17 3"]);
    each("let ws: string[] = []; ws.push(\"a\"); ws.push(\"b\"); const rs = [{ n: 1 }]; rs.push({ n: 2 }); print(`${ws[CurrentPlayer]} ${rs[CurrentPlayer].n}`);", ["a 1"], ["b 2"]);
  });

  it("is refused for such a list in a trigger(), where no player is known, and a method and a place beside it are not", () => {
    const said = (line: string) => errors(`const START = [5, 9], HOST: Player = P1;\ntrigger(AllPlayers, [always()], [${line}]);`);
    for (const line of ["setDeaths(CurrentPlayer, units.TerranMarine, \"set\", START[CurrentPlayer])", "setDeaths(CurrentPlayer, units.TerranMarine, \"set\", START.at(CurrentPlayer)!)", "setDeaths(CurrentPlayer, units.TerranMarine, \"set\", CurrentPlayer === HOST ? 1 : 2)"])
      expect([line, said(line)]).toEqual([line, [expect.stringMatching(/^Which player it runs for is known only in the game/)]]);
    for (const line of ["setDeaths(CurrentPlayer, units.TerranMarine, \"set\", START[1])", "setDeaths(CurrentPlayer, units.TerranMarine, \"add\", 1)"]) expect([line, said(line)]).toEqual([line, []]);
    // (What it says to write.)
    expect(compile("const START = [5, 9];\nfor (const p of [P1, P2]) trigger(p, [always()], [setDeaths(p, units.TerranMarine, \"set\", START[p])]);").triggers.map((t) => t.actions[0].target)).toEqual([5, 9]);
  });

  it("is refused in a sentence when the list has no cell for a player the program is for", () => {
    expect(errors("let lives = shared([3]);\nprogram(() => { lives[CurrentPlayer]--; }, { owner: [P1, P2] });")).toEqual(["lives has 1 cell, and this program runs for P2: give it one for every player the program is for, P2's is lives[1]."]);
    expect(errors("let lives = shared([3, 3]);\nprogram(() => { lives[CurrentPlayer]--; }, { owner: AllPlayers });")).toEqual(["lives has 2 cells, and this program may run for any player from P1 to P8: give it 8."]);
  });
});

describe("a player known when the script is built against CurrentPlayer", () => {
  const top = "const HOST: Player = P1, ME = CurrentPlayer, CFG = { host: P2, all: [P1, P3] };\n";
  it("is asked of the player the program runs for, by whatever name either has", () => {
    each("print(`${CurrentPlayer === HOST} ${HOST !== CurrentPlayer} ${ME == CFG.host} ${players.CurrentPlayer === HOST} ${CFG.all[1] === ME} ${CurrentPlayer === AllPlayers} ${CurrentPlayer === ME}`); if (CurrentPlayer === HOST) print(\"host\"); const me = CurrentPlayer, is = me === HOST, n = is ? 5 : 7; print(`${n}`); const seat = { host: CurrentPlayer === HOST }; if (!seat.host) print(\"guest\"); for (const p of [P1, P2]) if (p === CurrentPlayer) print(p === P1 ? \"one\" : \"two\");",
      ["true false false true false false true", "host", "5", "one"], ["false true true false false false true", "7", "guest", "two"], top);
  });

  it("is so in a function of the script's, in a method and in what a list is asked with", () => {
    each("const inner = (p: Player) => p === CurrentPlayer; const t = new Seat(P2); print(`${isMe(HOST)} ${mine(P2)} ${isHost()} ${inner(P2)} ${t.mine()} ${Seat.host()} ${[P1, P2].some((p) => p === CurrentPlayer)} ${[P1, P2].findIndex((p) => p === CurrentPlayer)} ${[P1, P2, P3].filter((p) => p !== CurrentPlayer).length}`);",
      ["true false true false false true true 0 2"], ["false true false true true false true 1 2"],
      `${top}const isMe = (p: Player) => p === CurrentPlayer, isHost = () => CurrentPlayer === HOST; function mine(p: Player) { return CurrentPlayer === p; } class Seat { constructor(public p: Player) {} mine() { return this.p === CurrentPlayer; } static host() { return HOST === CurrentPlayer; } }`);
  });

  it("is so of a parameter's default, in a function that is one expression too", () => {
    each("print(`${host()} ${host(P1)} ${self()} ${add(k)}`);", ["false true true 6"], ["true false true 6"], "const host = (p: Player = P2) => p === CurrentPlayer, self = (p = CurrentPlayer) => p === CurrentPlayer, COST = 4, add = (n: number, more = COST) => n + more; let k = shared(2);");
  });

  it("is so of a place in a constant list of players, written with or without their type", () => {
    for (const type of ["", ": Player[]", ": readonly Player[]"])
      each("let turn = 0; for (let k = 0; k < 3; k++) { if (ORDER[turn] === CurrentPlayer) print(`turn ${k}`); if (ROWS[turn].who !== CurrentPlayer) print(`not ${k}`); turn = (turn + 1) % 3; }", ["turn 1", "not 1", "not 2"], ["not 0", "turn 2", "not 2"],
        `const ORDER${type} = [P3, P1, P2], ROWS = [{ who: P1, n: 1 }, { who: P2, n: 2 }, { who: P3, n: 3 }];`);
  });

  it("is what the script says it is where the script runs, and in a trigger's lists", () => {
    expect(compile("const same = (p: Player) => p === CurrentPlayer; trigger(P1, [always()], [setDeaths(P1, units.TerranMarine, \"set\", same(P1) ? 1 : same(CurrentPlayer) ? 2 : 3)]);").triggers[0].actions[0]).toMatchObject({ target: 2 });
  });
});

describe("CurrentPlayer looked for", () => {
  it("in a list, a Map or a Set the script has, is the player the program runs for", () => {
    each("print(`${TEAM.includes(CurrentPlayer)} ${TEAM.indexOf(CurrentPlayer)} ${TEAM.lastIndexOf(CurrentPlayer)} ${[P1, P3].includes(CurrentPlayer)} ${IN.has(CurrentPlayer)} ${BONUS.get(CurrentPlayer) ?? 0} ${BONUS.has(CurrentPlayer)}`); if (!IN.has(CurrentPlayer)) print(\"out\"); print(`${HAS} ${BONUS.get(P2)}`);",
      ["false -1 -1 true true 5 true", "true 6"], ["true 1 1 false false 6 true", "out", "true 6"],
      "const TEAM = [P3, P2], IN = new Set([P1, P4]), BONUS = new Map([[P1, 5], [P2, 6]]), HAS = TEAM.includes(P2);");
    each("print(`${WHO.includes(CurrentPlayer)} ${M.get(CurrentPlayer) ?? 0}`);", ["true 7"], ["true 7"], "const WHO = [P5, CurrentPlayer], M = new Map([[CurrentPlayer, 7], [P2, 1]]);");
  });
  it("is known where a text or a modifier has to be, and a function that hides the question is said", () => {
    each("print(NAMES.get(CurrentPlayer) ?? \"nobody\"); print(`hi ${NAMES.get(CurrentPlayer) ?? \"-\"}`); setDeaths(P1, units.TerranMarine, TEAM.includes(CurrentPlayer) ? \"add\" : \"set\", 1);",
      ["nobody", "hi -"], ["two", "hi two"], "const NAMES = new Map([[P2, \"two\"], [P3, \"three\"]]), TEAM = [P2, P4];");
    each("setDeaths(P3, units.TerranMarine, \"set\", 7); setDeaths(P3, units.TerranMarine, how(CurrentPlayer), 5); print(`${deaths(P3, units.TerranMarine)}`);",
      ["12"], ["5"], "const how = (p: Player) => p === P1 ? \"add\" : \"set\";");
  });
  it("in a switch, as what it goes over and as a case", () => {
    each("switch (CurrentPlayer) { case P1: print(\"one\"); break; case P2: print(\"two\"); } let p: Player = P1; p = CurrentPlayer; switch (p) { case P2: print(\"2\"); break; default: print(\"-\"); } let k = 0; k++; if (k > 0) p = P1; switch (p) { case P3: print(\"3\"); break; case CurrentPlayer: print(\"me\"); break; default: print(\"other\"); } print(`${nm(CurrentPlayer)} ${nm(P2)}`);",
      ["one", "-", "me", "first second"], ["two", "2", "other", "second second"], "const nm = (p: Player) => { switch (p) { case P1: return \"first\"; case P2: return \"second\"; default: return \"?\"; } };");
    each("for (const q of [P1, P2, P3] as Player[]) switch (q) { case P3: print(\"c\"); break; case CurrentPlayer: print(\"m\"); break; default: print(\"o\"); }", ["m", "o", "c"], ["o", "m", "c"]);
    each("let u = first({ owner: P1 }); switch (u?.owner) { case CurrentPlayer: print(\"me\"); break; case undefined: print(\"none\"); break; default: print(\"?\"); }", ["none"], ["none"]);
  });
  it("in a list of the program's, and by a function he is given to", () => {
    each("const own: Player[] = [P3]; own.push(P2); print(`${own.includes(CurrentPlayer)} ${own.indexOf(CurrentPlayer)} ${own.lastIndexOf(CurrentPlayer)}`); own.push(CurrentPlayer); print(`${own.includes(CurrentPlayer)}`);",
      ["false -1 -1", "true"], ["true 1 1", "true"]);
    each("print(`${isIn(CurrentPlayer)} ${isIn(P2)} ${isIn(P3)} ${first(CurrentPlayer)} ${first(P1)}`); let p: Player = P3; let k = 0; k++; if (k > 0) p = P2; print(`${isIn(p)} ${TEAM.indexOf(p)}`);",
      ["false true false true true", "true 1"], ["true true false false true", "true 1"], "const TEAM = [P4, P2], S = new Set(TEAM), isIn = (p: Player) => TEAM.includes(p) && S.has(p), first = (p: Player) => p === P1;");
  });
});

describe("CurrentPlayer as a number", () => {
  it("is 13, in sums, texts and what the script's own functions work out, and in what the game is given", () => {
    each("const n = CurrentPlayer + 1; print(`${CurrentPlayer} ${n} ${Math.max(CurrentPlayer, 1)} ${CurrentPlayer < P2} ${f(CurrentPlayer)} ${T[CurrentPlayer]}`);", ["13 14 13 false 1301 7"], ["13 14 13 false 1301 7"],
      "const f = (n: number) => n * 100 + 1, T: Record<number, number> = { [CurrentPlayer]: 7, 1: 5 };");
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

describe("CurrentPlayer as a number, said on the line", () => {
  const said = (body: string) => compile(`program(() => { let n = 1; ${body} }, { owner: [P1, P2] });`).hints.filter((h) => h.label === "CurrentPlayer is 13").map((h) => h.note);

  it("beside a count, and the line it says to write is right", () => {
    expect(said("if (n === CurrentPlayer) n = 2;")).toEqual(["CurrentPlayer is 13 beside a number, not the player's own. Compare it with a player: (n as Player) === CurrentPlayer."]);
    expect(said("if (CurrentPlayer != n) n = 2;")).toEqual([expect.stringContaining("(n as Player) != CurrentPlayer")]);
    expect(said("if ((CurrentPlayer as number) === 1) n = 2;")).toEqual([expect.stringContaining("P2 === CurrentPlayer")]);
    expect(said("const p: Player = P1; if ((p as number) === CurrentPlayer) n = 2;")).toEqual([expect.stringContaining(": p === CurrentPlayer")]);
    each("let n = 1; print(`${(n as Player) === CurrentPlayer} ${P2 === CurrentPlayer}`);", ["false false"], ["true true"]);
    for (const body of ["const p: Player = P1; if (p === CurrentPlayer) n = 2;", "if (CurrentPlayer === P1) n = 2;", "if ((n as Player) === CurrentPlayer) n = 2;", "if (n === 13) n = 2;", "if ((CurrentPlayer as number) === 13) n = 2;"]) expect([body, said(body)]).toEqual([body, []]);
  });

  it("beside one of some numbers, and one that may not be there", () => {
    expect(said("let turn: 0 | 1 = 0; if (random(1) === 0) turn = 1; if (turn === CurrentPlayer) n = 2;")).toEqual([expect.stringContaining("(turn as Player) === CurrentPlayer")]);
    expect(said("const m = new Map<number, number>(); m.set(3, 1); if (m.get(3) === CurrentPlayer) n = 2;")).toEqual([expect.stringContaining("(m.get(3) as Player) === CurrentPlayer")]);
    each("let turn: 0 | 1 = 0; if (random(1) === 0) turn = 1; const m = new Map<number, number>(); m.set(3, 1); print(`${(turn as Player) === CurrentPlayer} ${(m.get(3) as Player) === CurrentPlayer} ${(m.get(9) as Player) === CurrentPlayer}`);", ["false false false"], ["true true false"]);
    for (const body of ["let turn: 1 | 13 = 1; if (random(1) === 0) turn = 13; if (turn === CurrentPlayer) n = 2;", "let turn: Player | null = null; if (random(1) === 0) turn = P2; if (turn === CurrentPlayer) n = 2;"]) expect([body, said(body)]).toEqual([body, []]);
  });

  it("compared by size, and in a switch as a number", () => {
    for (const op of ["<", "<=", ">", ">="]) expect(said(`if (CurrentPlayer ${op} 4) n = 2;`)).toEqual([expect.stringContaining("the same for every player. Name the players it is for")]);
    expect(said("switch (CurrentPlayer as number) { case 0: n = 2; }")).toEqual([expect.stringContaining("Write switch (CurrentPlayer), with case P1, case P2")]);
    for (const body of ["if (CurrentPlayer === P1 || CurrentPlayer === P2) n = 2;", "switch (CurrentPlayer) { case P1: n = 2; }", "if (n < 4) n = 2;", "if (minerals(CurrentPlayer) < 4) n = 2;"]) expect([body, said(body)]).toEqual([body, []]);
  });

  it("as the key of a Map over numbers, and not of a list or a Map over players", () => {
    expect(said("const m = new Map<number, number>(); m.set(n, 5); m.set(CurrentPlayer, 7); print(`${m.get(1)}`);")).toEqual([expect.stringContaining("that is the key m is given here")]);
    for (const body of ["const gold = [0, 0, 0, 0, 0, 0, 0, 0]; gold[CurrentPlayer] = 7;", "const m = new Map<number, number>(); m.set(n, 5);"]) expect([body, said(body)]).toEqual([body, []]);
  });
});

describe("shared() started with a player", () => {
  it("holds a player", () => {
    expect(forBoth("if (turn === CurrentPlayer) { print(\"mine\"); turn = P2; } const t: Player = turn; if (order[1] === CurrentPlayer) print(`second ${t}`);", "let turn = shared(P1), order = shared([P2, P1]);")).toEqual(["mine", "second 1", "mine"]);
    expect(errors("let n = shared(3), speed: fixed = shared(1.5), on = shared(false), xs = shared([1, 2]);\nprogram(() => { n += 4; speed += 0.5; on = !on; xs[0] = 9; });")).toEqual([]);
  });
});

describe("a known player against CurrentPlayer, in a program for several", () => {
  it("is asked before the line where the answer has to be known: a modifier, an alliance, who a text is for, a list's length", () => {
    const top = "const SEATS: Player[] = [P1, P2, P8];\nfunction pay(p: Player, n: number) { return [setResources(p, \"add\", n, \"ore\")]; }\n";
    const said = (body: string) => {
      const r = compile(`${top}program(() => { ${body} }, { owner: [P1, P2] });`);
      expect(r.diagnostics.map((d) => d.message)).toEqual([]);
      const { events } = simulatePrograms(r.ir, 2, { strings: r.strings, players: [0, 1], forces: { 0: 0, 1: 1 } });
      return events.map((e) => [e.action.player, e.action.modifier, e.action.unitId, e.action.target, e.text]);
    };
    const both = (body: string) => said(body).length;
    expect(said("for (const p of SEATS) setAllianceStatus(p, p === CurrentPlayer ? \"ally\" : \"enemy\");").map((x) => `${x[0]}${x[2]}`)).toEqual(["01", "10", "70", "00", "11", "70"]);
    expect(said("for (const p of SEATS) setResources(p, p === CurrentPlayer ? \"add\" : \"set\", 50, \"ore\");").map((x) => `${x[0]}:${x[1]}`)).toEqual(["0:8", "1:7", "7:7", "0:7", "1:8", "7:7"]);
    expect(said("for (const p of SEATS) { const how = p === CurrentPlayer ? \"add\" : \"set\"; setResources(p, how, 5, \"ore\"); if (how === \"add\") break; }").map((x) => `${x[0]}:${x[1]}`)).toEqual(["0:8", "0:7", "1:8"]);
    expect(both("for (const p of SEATS) { const row = p === CurrentPlayer ? [1, 2, 3] : [4]; for (const n of row) print(`${n}`); }")).toBe(10);
  });

  it("is refused for what is wrong with the line itself, not for that", () => {
    expect(errors("const SEATS: Player[] = [P1, P2];\nprogram(() => { for (const p of SEATS) { const how = p === CurrentPlayer ? \"add\" : \"set\"; setResources(p, how, 5, \"gold\"); } }, { owner: [P1, P2] });")).toEqual([expect.stringContaining("gold")]);
  });
});

describe("a player of a record that is taken out, looked up or found", () => {
  const R = "type R = { id: number; who: Player; opt?: Player };";
  const rows = "const rs: R[] = [{ id: 0, who: P1, opt: P1 }]; rs.push({ id: 1, who: P2 }); rs.push({ id: 2, who: P1, opt: P2 });";
  /** Of the first player's rows (0 and 2) the first is his too in `opt`; of the second's the last is. */
  const read = (r: string) => `print(\`\${${r}?.who === CurrentPlayer} \${${r}?.opt === CurrentPlayer}\`);`;
  const mine = ["true true", "false false", "true false", "false false"], his = ["false false", "true false", "false true", "false false"];
  const back = (x: string[]) => [...x.slice(0, 3).reverse(), x[3]];

  it("by its place, at(), find() and a filtered list, one past the end being nobody's", () => {
    for (const r of ["rs[k]", "rs.at(k)", "rs.find((x) => x.id === k)", "rs.findLast((x) => x.id === k)", "rs.filter((x) => x.id >= 0).at(k)"]) each(`${rows} for (let k = 0; k < 4; k++) { const r = ${r}; ${read("r")} }`, mine, his, R, true);
  });
  it("by shift() and pop(), worked out where it stands", () => {
    each(`${rows} for (let k = 0; k < 4; k++) { const r = rs.shift(); ${read("r")} }`, mine, his, R);
    each(`${rows} for (let k = 0; k < 4; k++) { const r = rs.pop(); ${read("r")} }`, back(mine), back(his), R);
    each(`${rows} for (let k = 0; k < 4; k++) print(\`\${k < 3 && rs.shift()?.who === CurrentPlayer} \${rs.length}\`);`, ["true 2", "false 1", "true 0", "false 0"], ["false 2", "true 1", "false 0", "false 0"], R);
  });
  it("in a name that may hold no record, and in one taken off it", () => {
    each(`${rows} let q: R | null = null; for (let k = 0; k < 4; k++) { q = rs.find((x) => x.id === k) ?? null; ${read("q")} }`, mine, his, R);
    each(`${rows} let q: R | null = null; for (let k = 0; k < 4; k++) { q = rs.shift() ?? null; const w = q?.who, o = q?.opt; print(\`\${w === CurrentPlayer} \${o === CurrentPlayer} \${w === undefined} \${is(o)}\`); }`,
      ["true true false true", "false false false false", "true false false false", "false false true false"], ["false false false false", "true false false false", "false true false true", "false false true false"], `${R} const is = (p: Player | undefined) => p === CurrentPlayer;`);
  });
  it("of a name of a row that has moved since", () => {
    each(`${rows} const r = rs[0]; rs.shift(); print(\`\${r.who === CurrentPlayer} \${rs[0].who === CurrentPlayer} \${r.opt === CurrentPlayer}\`);`, ["true false true"], ["false true false"], R);
  });
  it("of an instance, kept by reference or not", () => {
    for (const next of ["", "next: B | null = null; "]) {
      const top = `class B { ${next}constructor(public id: number, public who: Player, public opt?: Player) {} }`, made = "const rs: B[] = []; rs.push(new B(0, P1, P1)); rs.push(new B(1, P2)); rs.push(new B(2, P1, P2));";
      for (const r of ["rs.at(k)", "rs.find((x) => x.id === k)"]) each(`${made} for (let k = 0; k < 4; k++) { const r = ${r}; ${read("r")} const w = r?.who; print(\`\${w === CurrentPlayer} \${w === undefined}\`); }`,
        ["true true", "true false", "false false", "false false", "true false", "true false", "false false", "false true"], ["false false", "false false", "true false", "true false", "false true", "false false", "false false", "false true"], top, true);
    }
  });
});

describe("CurrentPlayer handed on", () => {
  it("from one function of the script's to another", () => { expect(printed("const TEAM = [P1, P3]; const inTeam = (p: Player) => TEAM.includes(p); const enemy = (p: Player) => !inTeam(p); const cost = (p: Player) => inTeam(p) ? 5 : 9; program(() => { print(`${inTeam(CurrentPlayer)} ${enemy(CurrentPlayer)} ${cost(CurrentPlayer)}`); }, { owner: [P1, P2] });")).toEqual(["true false 5", "false true 9"]); });
  it("to one that hands him on, and to one that names him itself", () => { expect(printed("const isHost = (p: Player) => p === P1; const pay = (p: Player) => isHost(p) ? 10 : 1; const me = () => isHost(CurrentPlayer) ? \"H\" : \"G\"; const LIST = [1, 7, 9]; program(() => { print(`${isHost(CurrentPlayer)} ${pay(CurrentPlayer)} ${me()} ${LIST.filter((q) => isHost(CurrentPlayer) || q > 5).length}`); }, { owner: [P1, P2] });")).toEqual(["true 10 H 3", "false 1 G 2"]); });
  it("to a task", () => { expect(printed("const isHost = (p: Player) => p === P1; async function role(p: Player) { await nextFrame(); print(isHost(p) ? \"host\" : \"guest\"); } program(async () => { await role(CurrentPlayer); }, { owner: [P1, P2] });")).toEqual(["host", "guest"]); });
  it("to a function that looks him up: a text", () => { expect(printed("const NAMES = new Map<Player, string>([[P1, \"one\"], [P3, \"three\"]]); const nm = (p: Player) => NAMES.get(p) ?? \"nobody\"; program(() => { let p: Player = P3, k = 0; k++; if (k > 2) p = P1; print(nm(p)); print(nm(CurrentPlayer)); }, { owner: [P1, P2] });")).toEqual(["three", "one", "three", "nobody"]); });
  it("a number, after a player of the program", () => { expect(printed("const COST = new Map<Player, number>([[P1, 5], [P3, 7]]); const c = (p: Player) => COST.get(p) ?? 1; program(() => { let p: Player = P3, k = 0; k++; if (k > 2) p = P1; print(`${c(p)} ${c(CurrentPlayer)}`); }, { owner: [P1, P2] });")).toEqual(["7 5", "7 1"]); });
  it("a number, and the other first", () => { expect(printed("const COST = new Map<Player, number>([[P1, 5], [P3, 7]]); const c = (p: Player) => COST.get(p) ?? 1; program(() => { let p: Player = P3; print(`${c(CurrentPlayer)}`); print(`${c(p)}`); }, { owner: [P1, P2] });")).toEqual(["5", "7", "1", "7"]); });
  it("in an instance, and through two functions", () => { expect(printed("const BONUS = new Map<Player, number>([[P1, 5], [P2, 6]]); const bonus = (p: Player) => BONUS.get(p) ?? 0; const twice = (p: Player) => bonus(p) * 2; class Seat { constructor(public who: Player) {} worth() { return twice(this.who); } } program(() => { const s = new Seat(CurrentPlayer); print(`${twice(CurrentPlayer)} ${s.worth()} ${twice(P2)}`); }, { owner: [P1, P2] });")).toEqual(["10 10 12", "12 12 12"]); });
  it("in a table that has CurrentPlayer", () => { expect(printed("const M = new Map<Player, string>([[CurrentPlayer, \"me\"], [P1, \"one\"]]); const N = new Map<Player, number>([[CurrentPlayer, 3], [P1, 4]]); const t = (p: Player) => M.get(p) ?? \"-\"; program(() => { print(`${t(CurrentPlayer)} ${M.get(CurrentPlayer) ?? \"-\"} ${N.get(CurrentPlayer) ?? 0}`); }, { owner: [P1, P2] });")).toEqual(["me me 3", "me me 3"]); });
  it("and a plain 13 is one", () => { expect(printed("const M = new Map<number, number>([[13, 5], [2, 7]]); const c = (p: number) => M.get(p) ?? 1; program(() => { let k = 12; k++; print(`${c(k)} ${c(13)} ${c(2)}`); }, { owner: [P1, P2] });")).toEqual(["5 5 7", "5 5 7"]); });
});

describe("CurrentPlayer kept", () => {
  it("in a let, a const, a field, a record, a list, one side of a ?:", () => { expect(printed("class T { constructor(public p: Player) {} host() { return this.p === P1; } } program(() => { let p: Player = CurrentPlayer; let k = 0; k++; print(`${p === P1}`); const q: Player = CurrentPlayer; print(`${q === P1}`); const t = new T(CurrentPlayer); print(`${t.host()}`); const o = { p: CurrentPlayer }; print(`${o.p === P1}`); const l = [CurrentPlayer]; print(`${l[0] === P1}`); print(`${(k > 0 ? CurrentPlayer : P3) === P1}`); }, { owner: P1 });")).toEqual(["true", "true", "true", "true", "true", "true"]); });
  it("in lists that grow, given on, and in a loop", () => { expect(printed("interface Seat { who: Player; n: number } class T { constructor(public p: Player) {} } const f = (p: Player) => p === P1; program(() => { let k = 0; k++; const seats: Seat[] = []; seats.push({ who: CurrentPlayer, n: 1 }); seats.push({ who: P3, n: 2 }); for (const s of seats) print(`${s.who === P1} ${s.who !== P1} ${s.who === P3}`); const l: Player[] = [P3]; l.push(CurrentPlayer); print(`${l[k] === P1} ${l[k] === l[0]} ${l.filter((p) => p === P2).length}`); let q: Player = P3; if (k > 0) q = CurrentPlayer; print(`${f(q)} ${q === P2} ${f(CurrentPlayer)}`); let z: Player = CurrentPlayer; while (z === P1) z = P4; print(`${z === P4}`); const ts = [new T(CurrentPlayer), new T(P1)]; print(`${ts[k - 1].p === P1} ${ts[k].p === ts[k - 1].p}`); }, { owner: [P1, P2] });")).toEqual(["true false false", "false true true", "true false 0", "true false true", "true", "true true", "false true false", "false true true", "false false 1", "false true false", "false", "false false"]); });
  it("is a key of a Map as the player himself", () => { expect(printed("program(() => { const m = new Map<Player, number>(); m.set(P1, 4); m.set(P2, 5); let p: Player = CurrentPlayer; print(`${m.get(p) ?? 0} ${m.has(p)}`); m.set(p, 9); print(`${m.get(P1)} ${m.get(P2)} ${m.size}`); m.delete(p); print(`${m.size}`); }, { owner: [P1, P2] });")).toEqual(["4 true", "9 5 2", "1", "5 true", "4 9 2", "1"]); });
  it("is a key of a Record of texts", () => { expect(printed("const PRICE: Partial<Record<Player, string>> = { [P1]: \"a\", [P2]: \"b\" }; const t = (p: Player) => PRICE[p] ?? \"-\"; program(() => { let p: Player = CurrentPlayer; print(`${t(p)} ${t(CurrentPlayer)} ${t(P3)} ${PRICE[p] ?? \"=\"} ${PRICE[CurrentPlayer] ?? \"=\"}`); }, { owner: [P1, P2] });")).toEqual(["a a - a a", "b b - b b"]); });
  it("is a key of a Record of numbers", () => { expect(printed("const COST: Partial<Record<Player, number>> = { [P1]: 4, [P2]: 5 }; const FULL: Record<number, number> = { 0: 1, 1: 2 }; const L = [7, 8, 9]; const t = (p: Player) => COST[p] ?? 0; program(() => { let p: Player = CurrentPlayer; print(`${t(p)} ${t(CurrentPlayer)} ${t(P3)} ${COST[p] ?? 1} ${COST[CurrentPlayer] ?? 1}`); }, { owner: [P1, P2] });")).toEqual(["4 4 0 4 4", "5 5 0 5 5"]); });
  it("is a place in a list", () => { expect(printed("program(() => { const lives = [3, 4, 5]; let p: Player = CurrentPlayer; lives[p] -= 1; lives[p]--; print(`${lives[p]} ${lives[0]} ${lives[1]}`); const rows = [{ g: 1 }, { g: 2 }]; rows[p].g += 5; print(`${rows[0].g} ${rows[1].g}`); }, { owner: [P1, P2] });")).toEqual(["1 1 4", "6 2", "2 3 2", "1 7"]); });
});

describe("a switch over a player who may be nobody", () => {
  it("takes P1 for himself, and nothing for nothing", () => { expect(printed("function word(p?: Player) { switch (p) { case undefined: print(\"nobody\"); break; case P1: print(\"one\"); break; default: print(\"other\"); } } const PRICE: Record<string, number> = { a: 0, b: 4 }; function nul(n: number | null) { switch (n) { case null: print(\"null\"); break; case 0: print(\"zero\"); break; default: print(\"some\"); } } program(() => { word(P1); word(CurrentPlayer); word(P2); word(); const v = PRICE.a; switch (v) { case undefined: print(\"undef\"); break; case 0: print(\"zero\"); break; } nul(0); nul(null); nul(3); let k = 0; k++; nul(k - 1); nul(k); }, { owner: [P1, P2] });")).toEqual(["one", "one", "other", "nobody", "zero", "zero", "null", "some", "zero", "some", "one", "other", "other", "nobody", "zero", "zero", "null", "some", "zero", "some"]); });
  it("and one of two values, whichever was asked", () => { expect(printed("const PRICE = new Map<number, Player>([[1, P1], [2, P3]]); class T { foe?: Player; pick() { return this.foe; } } program(() => { let k = 1; k++; const t = new T(); const g = (n: number) => PRICE.get(n); let last: Player | undefined = CurrentPlayer; print(`${(k > 5 ? last : g(k)) ?? P4} ${(k > 5 ? last : g(k + 5)) ?? P4} ${(k > 1 ? g(1) : last) ?? P4}`); t.foe = P1; print(`${(k > 5 ? last : t.pick()) ?? P4} ${(k < 5 ? t.pick() : g(1)) ?? P4}`); }, { owner: [P1, P2] });")).toEqual(["2 3 0", "0 0", "2 3 0", "0 0"]); });
});

describe("a player asked about where the script runs", () => {
  const SAID = expect.stringMatching(/^Which player it runs for is known only in the game, so CurrentPlayer cannot be asked about here/);
  it("is refused, in what is worked out at the top", () => {
    for (const line of ["const HOST = CurrentPlayer === P1;", "const N = CurrentPlayer === P1 ? 10 : 1;", "const FOES = [P1, P2].filter((p) => p !== CurrentPlayer);", "const T = [P1, P2]; const IN = T.includes(CurrentPlayer);", "const isHost = (p: Player) => p === P1; const H = isHost(CurrentPlayer);"])
      expect(errors(`${line} program(() => { print("a"); }, { owner: [P1, P2] });`)).toEqual([SAID]);
  });
  it("is asked in the game in a function or a class a program uses", () => { expect(printed("const isMe = (p: Player) => p === CurrentPlayer; const H = { me: (p: Player) => p === CurrentPlayer, isMe }; class T { constructor(public p: Player) {} mine() { return this.p === CurrentPlayer; } } on.died({ owner: P1 }, (u) => { if (CurrentPlayer === P1) print(\"x\"); }); program(() => { print(`${isMe(P1)} ${new T(P1).mine()} ${[P1, P2].filter((p) => p !== CurrentPlayer).length}`); }, { owner: [P1, P2] });")).toEqual(["true true 1", "false false 1"]); });
});

describe("a condition of the game a function gives", () => {
  it("says under a name what it said there", () => { expect(printed("const five = (p: Player) => deaths(p, units.ZergDrone, \">=\", 3); program(() => { const had = five(P1); setDeaths(P1, units.ZergDrone, \"set\", 5); if (!had && five(P1)) print(\"changed\"); else print(\"same\"); }, { owner: P1 });")).toEqual(["changed"]); });
  it("and in a record", () => { expect(printed("const five = (p: Player) => deaths(p, units.ZergDrone, \">=\", 3); program(() => { const had = { a: five(P1) }; setDeaths(P1, units.ZergDrone, \"set\", 5); if (!had.a && five(P1)) print(\"changed\"); else print(\"same\"); }, { owner: P1 });")).toEqual(["changed"]); });
  it("is refused in a list, which keeps the condition itself", () => {
    expect(errors("const five = (p: Player) => deaths(p, units.ZergDrone, \">=\", 3); program(() => { const was = [five(P1), five(P2)]; if (was[0]) print(\"a\"); });")[0]).toMatch(/^five\(P1\) is a condition of the game, which a list keeps as one: .* have five\(\) give a boolean/);
  });
  it("and is a boolean there of a function that says boolean", () => { expect(printed("const five = (p: Player): boolean => deaths(p, units.ZergDrone, \">=\", 3); program(() => { const had = [five(P1), five(P2)]; const r = { a: five(P1) }; setDeaths(P1, units.ZergDrone, \"set\", 5); if (!had[0] && five(P1)) print(\"changed\"); else print(\"same\"); if (!r.a && five(P1)) print(\"changed\"); else print(\"same\"); }, { owner: P1 });")).toEqual(["changed", "changed"]); });
});

describe("CurrentPlayer, wherever his 13 comes from", () => {
  it("looked for in a list", () => { expect(printed("const TEAM = [P1, P3]; program(() => { let p: Player = CurrentPlayer; print(`${TEAM.includes(p)} ${TEAM.indexOf(p)} ${TEAM.lastIndexOf(p)}`); }, { owner: P1 });")).toEqual(["true 0 0"]); });
  it("what a function gives", () => { expect(printed("const me = () => CurrentPlayer; program(() => { print(`${me() === P1}`); }, { owner: P1 });")).toEqual(["true"]); });
  it("a default", () => { expect(printed("const f = (p = CurrentPlayer) => p === P1; program(() => { print(`${f()}`); }, { owner: P1 });")).toEqual(["true"]); });
  it("a pattern", () => { expect(printed("program(() => { const { who } = { who: CurrentPlayer }; print(`${who === P1}`); }, { owner: P1 });")).toEqual(["true"]); });
  it("in an instance", () => { expect(printed("const TEAM = [P1, P3]; class Seat { constructor(public who: Player) {} red() { return TEAM.includes(this.who); } } program(() => { print(`${new Seat(CurrentPlayer).red()}`); }, { owner: P1 });")).toEqual(["true"]); });
  it("with the types written", () => { expect(printed("const TEAM: Player[] = [P1, P3]; const me = (): Player => CurrentPlayer; program(() => { let p: Player = CurrentPlayer; print(`${TEAM.includes(p)} ${me() === P1} ${TEAM.includes(me())}`); }, { owner: P1 });")).toEqual(["true true true"]); });
  it("in a list written out", () => { expect(printed("interface Seat { who: Player } program(() => { const seats: Seat[] = [{ who: CurrentPlayer }, { who: P2 }]; print(`${seats[0].who === P1} ${seats[1].who === P1}`); for (const s of seats) print(`${s.who === P1}`); }, { owner: P1 });")).toEqual(["true false", "true", "false"]); });
  it("handed on", () => { expect(printed("const TEAM: Player[] = [P1, P3]; const inTeam = (p: Player) => TEAM.includes(p); program(() => { print(`${inTeam(CurrentPlayer)}`); const ps: Player[] = [CurrentPlayer, P2]; print(`${ps.map((p) => inTeam(p)).length} ${ps.filter((p) => p === P1).length} ${ps.includes(P1)}`); }, { owner: P1 });")).toEqual(["true", "2 1 true"]); });
  it("for several players", () => { expect(printed("const TEAM = [P1, P3]; const me = () => CurrentPlayer; const f = (p = CurrentPlayer) => p === P1; class Seat { constructor(public who: Player) {} red() { return TEAM.includes(this.who); } } program(() => { let p: Player = CurrentPlayer; print(`${TEAM.includes(p)} ${TEAM.indexOf(p)} ${me() === P1} ${f()} ${new Seat(CurrentPlayer).red()} ${TEAM.includes(me())} ${me() !== P3}`); const { who } = { who: CurrentPlayer }; print(`${who === P1} ${who === P2}`); }, { owner: [P1, P2] });")).toEqual(["true 0 true true true true true", "true false", "false -1 false false false false true", "false true"]); });
  it("in a list of the program's", () => { expect(printed("program(() => { const l: Player[] = [P3]; let p: Player = CurrentPlayer, k = 0; k++; l.push(P1); print(`${l.includes(p)} ${l.indexOf(p)} ${l.lastIndexOf(p)}`); l[k] = p; print(`${l.includes(P1)} ${l.includes(P2)} ${l.indexOf(CurrentPlayer)}`); }, { owner: [P1, P2] });")).toEqual(["true 1 1", "true false 1", "false -1 -1", "false true 1"]); });
  it("a switch, a Record, a Map", () => { expect(printed("const me = () => CurrentPlayer; const PRICE: Record<number, number> = { [P1]: 5, [P2]: 7 }; const M = new Map<Player, string>([[P1, \"one\"], [P2, \"two\"]]); program(() => { switch (me()) { case P1: print(\"one\"); break; case P2: print(\"two\"); break; default: print(\"none\"); } print(`${PRICE[me()]} ${M.get(me()) ?? \"-\"} ${M.has(me())} ${me() === CurrentPlayer}`); }, { owner: [P1, P2] });")).toEqual(["one", "5 one true true", "two", "7 two true true"]); });
  it("as one of a list, for himself", () => { expect(printed("const me = (): Player => CurrentPlayer; const S = new Set<Player>([P1, CurrentPlayer]); program(() => { print(`${me() === P1} ${me() === P2} ${S.has(P2)} ${S.has(P3)} ${S.has(CurrentPlayer)}`); }, { owner: P2 });")).toEqual(["false true true false true"]); });
  it("in a function two programs use", () => { expect(printed("const T: Player[] = [P1]; const me = (): Player => CurrentPlayer; function mine() { const x = me() === P1; return x ? \"P1\" : \"other\"; } const plain = () => T.filter((p) => p === me()).length; program(() => { print(mine()); print(`${plain()}`); }, { owner: P1 }); program(() => { print(mine()); print(`${plain()}`); }, { owner: P2 });")).toEqual(["P1", "1", "other", "0"]); });
  it("through a function asked in a program", () => { expect(printed("function startGold() { return CurrentPlayer === P1 ? 100 : 50; } program(() => { let gold = startGold(); gold++; print(`${gold}`); }, { owner: P1 });")).toEqual(["101"]); });
});

describe("CurrentPlayer given to a function that builds triggers", () => {
  const amounts = (source: string) => { const r = compile(source); expect(r.diagnostics.map((d) => d.message)).toEqual([]); return r.triggers.flatMap((t) => t.actions.filter((a) => a.type === 26).map((a) => [t.players.indexOf(1), a.player, a.target])); };
  it("asks nothing of him where it compares another player", () => {
    expect(amounts("function reward(owner: Player, to: Player) { trigger(owner, [always()], [setResources(to, \"add\", owner === P1 ? 50 : 100, \"ore\")]); } reward(P1, CurrentPlayer); reward(P2, CurrentPlayer);")).toEqual([[0, 13, 50], [1, 13, 100]]);
    expect(amounts("const tax = (to: Player, from: Player) => { for (const p of [P1, P2]) { if (p === from) continue; trigger(p, [always()], [setResources(to, \"add\", 5, \"ore\")]); } }; tax(CurrentPlayer, P2);")).toEqual([[0, 13, 5]]);
    expect(amounts("const all = (owners: Player[], to: Player) => { for (const p of owners.filter((p) => p !== P3)) trigger(p, [always()], [setResources(to, \"add\", 5, \"ore\")]); }; all([P1, P3, P2], CurrentPlayer);")).toEqual([[0, 13, 5], [1, 13, 5]]);
  });
  it("nor where his name is looked up, or the word itself is asked about", () => {
    expect(amounts("const label: Partial<Record<Player, number>> = { [P1]: 1, [P2]: 2 }; const give = (to: Player) => trigger(P1, [always()], [setResources(to, \"add\", label[to] ?? 9, \"ore\")]); give(CurrentPlayer); give(P2);")).toEqual([[0, 13, 9], [0, 1, 2]]);
    expect(amounts("const S = new Set<Player>([P1, CurrentPlayer]); trigger(P1, [always()], [setResources(P1, \"add\", S.has(CurrentPlayer) ? 3 : 4, \"ore\")]);")).toEqual([[0, 0, 3]]);
    expect(amounts("const give = (to: Player) => trigger(P1, [always()], [setResources(to, \"add\", to === CurrentPlayer ? 3 : 4, \"ore\")]); give(CurrentPlayer); give(P2);")).toEqual([[0, 13, 3], [0, 1, 4]]);
  });
  it("is refused where it is him that is compared", () => {
    for (const source of ["const isRed = (p: Player) => p === P1; const RED = isRed(CurrentPlayer); trigger(P1, [always()], [displayText(RED ? \"red\" : \"not\")]);", "const T: Player[] = [P1, P2]; const isRed = (n: number, p: Player) => { const q = p; return T.includes(q); }; const two = (a: Player) => isRed(1, a); trigger(P1, [always()], [displayText(two(CurrentPlayer) ? \"red\" : \"not\")]);", "function startGold() { return CurrentPlayer === P1 ? 100 : 50; } const GOLD = startGold(); program(() => { let gold = GOLD; gold++; print(`${gold}`); }, { owner: P1 });", "const isHost = () => CurrentPlayer === P1; const HOST = isHost(); program(() => { print(HOST ? \"host\" : \"guest\"); }, { owner: P1 });", "const C = { start: () => (CurrentPlayer === P1 ? 5 : 6) }; const G = C.start(); program(() => { let g = G; g++; print(`${g}`); }, { owner: P1 });", "const N = (() => { const t: Player[] = [P1]; return t.includes(CurrentPlayer) ? 1 : 2; })(); program(() => { let g = N; g++; print(`${g}`); }, { owner: P1 });"]) expect(errors(source)).toEqual([expect.stringMatching(/^Which player it runs for is known only in the game, so CurrentPlayer cannot be asked about here, .* name the player himself, P1, in place of CurrentPlayer\. For a trigger\(\) of several players, make one for each: for \(const p of \[P1, P2\]\) trigger\(p, …\)\.$/)]);
  });
});

describe("a condition that may be left out", () => {
  const Q = "interface Q { name: string; when?: Condition } const QS: Q[] = [{ name: \"a\", when: deaths(P1, units.TerranMarine, \">=\", 5) }, { name: \"b\" }];";
  it("is asked for by === undefined", () => { expect(forOne("for (const q of QS) print(`${q.name} ${open(q) ? \"open\" : \"shut\"}`);", `${Q} const open = (q: Q) => q.when === undefined || q.when;`)).toEqual(["a shut", "b open"]); });
  it("is not told by a !, which says two things", () => {
    for (const source of ["interface Q { name: string; when?: Condition } const QS: Q[] = [{ name: \"a\", when: deaths(P1, units.TerranMarine, \">=\", 5) }, { name: \"b\" }]; const open = (q: Q) => !q.when || q.when; program(() => { for (const q of QS) print(`${q.name} ${open(q) ? \"open\" : \"shut\"}`); });", "const ok = (when?: Condition) => !when || when; program(() => { print(`${ok(deaths(P1, units.TerranMarine, \">=\", 5)) ? \"open\" : \"shut\"} ${ok() ? \"open\" : \"shut\"}`); });", "const gate = (when?: Condition) => { if (!when) return true; if (when) return true; return false; }; program(() => { print(`${gate(deaths(P1, units.TerranMarine, \">=\", 5)) ? \"open\" : \"shut\"} ${gate() ? \"open\" : \"shut\"}`); });", "const dead = (c?: Condition) => !!c; const D = dead(deaths(P1, units.TerranMarine, \">=\", 5)); program(() => { print(D ? \"t\" : \"f\"); });"]) expect(errors(source)[0]).toMatch(/^!(q\.when|when|c) says two things of a condition that may be left out: that there is none, or that it does not hold\. For none, write (q\.when|when|c) === undefined; /);
  });
  it("is tested at the top only for what is then done with it", () => {
    for (const source of ["const CONF = { hard: Math.max(1, 2) > 1 }; const rich = CONF.hard && deaths(P1, units.TerranMarine, \">=\", 5); const greet = rich ? \"Welcome back\" : \"Hello\"; program(() => { print(greet); });", "const mk = (p: Player | null) => p !== null && deaths(p, units.TerranMarine, \">=\", 5); const c = mk(P1); trigger(P1, [c ? always() : never()], [displayText(\"x\")]);"]) expect(errors(source)[0]).toMatch(/^(rich|c) is a condition . a value the game tests, not a boolean\./);
    for (const source of ["const add = (text: string, when?: Condition) => trigger(P1, when ? [when] : [always()], [displayText(text)]); add(\"a\"); add(\"b\", deaths(P1, units.TerranMarine, \">=\", 5));", "const cs = [deaths(P1, units.TerranMarine, \">=\", 5), undefined, always()].filter((c) => !!c) as Condition[]; trigger(P1, cs, [displayText(\"x\")]);"]) expect(errors(source)).toEqual([]);
  });
});

describe("rows a program changes by which player CurrentPlayer is", () => {
  it("between changes of all of them", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healAll = (l: M[], n: number) => { for (const m of l) m.hp += n; }; const total = (l: M[]) => { let t = 0; for (const m of l) t += m.hp; return t; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }, { name: \"c\", hp: 4 }]; ms.forEach((m) => { m.hp += 1; }); if (CurrentPlayer === P1) heal(ms[0], 5); ms.forEach((m) => { m.hp += 1; }); print(`${ms[0].hp} ${ms[1].hp} ${ms[2].hp}`); }, { owner: [P1, P2] });")).toEqual(["8 4 6","3 4 6"]); });
  it("and rows added up before, on one side and the other", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healAll = (l: M[], n: number) => { for (const m of l) m.hp += n; }; const total = (l: M[]) => { let t = 0; for (const m of l) t += m.hp; return t; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }, { name: \"c\", hp: 4 }]; heal(ms[1], total(ms)); if (CurrentPlayer === P1) print(`x${total(ms)}`); else heal(ms[2], total(ms)); ms.forEach((m, i) => { m.hp += i; }); for (const m of ms) { heal(m, CurrentPlayer === P2 ? 3 : 4); print(`${m.hp}`); } print(`${ms[0].hp} ${ms[1].hp} ${ms[2].hp}`); }, { owner: [P1, P2] });")).toEqual(["x14","5","14","10","5 14 10","4","13","23","4 13 23"]); });
  it("under an if that asks", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; if (CurrentPlayer === P1) heal(ms[0], 5); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 2","1 2"]); });
  it("by a number that does", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; heal(ms[0], CurrentPlayer === P1 ? 5 : 1); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 2","2 2"]); });
  it("under a not", () => { expect(printed("interface M { name: string; hp: number } program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; if (CurrentPlayer !== P1) ms.forEach((m) => { m.hp += 5; }); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["1 2","6 7"]); });
  it("on both sides", () => { expect(printed("interface M { name: string; hp: number } program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; if (CurrentPlayer === P1) ms.forEach((m) => { m.hp += 5; }); else ms.forEach((m) => { m.hp += 1; }); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 7","2 3"]); });
  it("asked by another name", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; const me = CurrentPlayer; if (me === P1) heal(ms[0], 5); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 2","1 2"]); });
  it("each row by a number that asks", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; for (const m of ms) heal(m, CurrentPlayer === P1 ? 5 : 1); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 7","2 3"]); });
  it("by a function that changes them all", () => { expect(printed("interface M { name: string; hp: number } const healAll = (l: M[], n: number) => { for (const m of l) m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; healAll(ms, CurrentPlayer === P2 ? 5 : 1); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["2 3","6 7"]); });
  it("by a function that asks it itself", () => { expect(printed("interface M { name: string; hp: number } const heal2 = (m: M, p: Player) => { m.hp += p === P1 ? 5 : 1; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; heal2(ms[0], CurrentPlayer); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 2","2 2"]); });
  it("by what a function says of it", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const isOne = (p: Player) => p === P1; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; heal(ms[0], isOne(CurrentPlayer) ? 5 : 1); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 2","2 2"]); });
  it("by a table's number", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const T: Record<number, number> = { 0: 4, 1: 7 }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; heal(ms[0], T[CurrentPlayer]); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["5 2","8 2"]); });
  it("as one of a list", () => { expect(printed("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; for (const p of [P1, P2]) if (p === CurrentPlayer) heal(ms[p], 5); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });")).toEqual(["6 2","1 7"]); });
});

describe("a helper that asks who CurrentPlayer is, inside a condition of the game", () => {
  it("how many, one owner", () => { expect(printed("const goal = (p: Player) => (p === P8 ? 5 : 3); program(() => { if (deaths(CurrentPlayer, units.TerranMarine, \">=\", goal(CurrentPlayer))) print(\"d\"); else print(\"a\"); });")).toEqual(["a"]); });
  it("the unit's kind", () => { expect(printed("const hero = (p: Player) => (p === P8 ? units.ZergZergling : units.TerranMarine); program(() => { if (deaths(CurrentPlayer, hero(CurrentPlayer), \">=\", 1)) print(\"d\"); else print(\"a\"); }, { owner: [P1, P2] });")).toEqual(["a","a"]); });
  it("of another player", () => { expect(printed("const box = (p: Player) => (p === CurrentPlayer ? units.TerranMarine : units.TerranGhost); program(() => { print(deaths(P3, box(P3), \">=\", 1) ? \"in\" : \"out\"); });")).toEqual(["out"]); });
  it("in an until(), and a player in a let", () => { expect(printed("const goal = (p: Player) => (p === P1 ? 0 : 3); const same = (a?: Player | null, b?: Player | null) => a == b; program(async () => { await until(deaths(CurrentPlayer, units.TerranMarine, \">=\", goal(P1))); print(\"x\"); let p: Player = CurrentPlayer; print(`${goal(p)} ${goal(CurrentPlayer)} ${same(null, undefined)} ${same(p, P1)} ${same(p, null)}`); if (deaths(CurrentPlayer, units.TerranMarine, \">=\", goal(CurrentPlayer))) print(\"d\"); }, { owner: [P1, P2] });")).toEqual(["x","0 0 true false false","d","x","3 3 true false false"]); });
  it("is each player's own number", () => {
    each("setDeaths(CurrentPlayer, units.TerranMarine, \"set\", 4); print(deaths(CurrentPlayer, units.TerranMarine, \">=\", goal(CurrentPlayer)) ? \"enough\" : \"short\"); if (deaths(CurrentPlayer, units.TerranMarine, \"==\", goal(CurrentPlayer) - 1)) print(\"one short\");", ["short", "one short"], ["enough"], "const goal = (p: Player) => (p === P1 ? 5 : 3);");
  });
  it("a count, a filter and the numbers of a kind", () => {
    const TYPE = "const T = new Map<Player, UnitType>([[P1, units.ZergZergling]]); const type = (p: Player) => T.get(p) ?? units.TerranMarine;";
    expect(errors(`${TYPE} program(() => { print(\`\${countUnits(CurrentPlayer, type(CurrentPlayer))} \${stats(type(CurrentPlayer)).maxHp} \${kills(CurrentPlayer, type(CurrentPlayer))}\`); for (const w of unitsOf(CurrentPlayer, { type: type(CurrentPlayer) })) w.kill(); }, { owner: [P1, P2] });`)).toEqual([]);
  });
});

describe("a register of players the script keeps", () => {
  it("is not asked with CurrentPlayer, whose place in it only the game knows", () => {
    for (const source of [
      "const seen: Player[] = []; const idx = (p: Player) => { const i = seen.indexOf(p); if (i >= 0) return i; seen.push(p); return seen.length - 1; }; program(() => { print(`${idx(CurrentPlayer)}`); print(`${idx(P2)}`); print(`${idx(P3)}`); }, { owner: [P1, P2] });",
      "const seen: Player[] = []; const idx = (p: Player) => { const i = seen.indexOf(p); if (i >= 0) return i; seen.push(p); return seen.length - 1; }; program(() => { print(`${idx(CurrentPlayer)}`); print(`${idx(P2)}`); print(`${idx(P3)}`); }, { owner: P1 });",
      "const seen: Player[] = []; const idx = (p: Player) => { const i = seen.indexOf(p); if (i >= 0) return i; seen.push(p); return seen.length - 1; }; program(() => { print(`${idx(CurrentPlayer)} ${idx(P2)} ${idx(P3)}`); }, { owner: P1 });",
      "const slots: { who: Player; n: number }[] = []; const slot = (p: Player) => { const s = slots.find((x) => x.who === p); if (s) return s.n; slots.push({ who: p, n: slots.length + 1 }); return slots.length; }; program(() => { print(`${slot(CurrentPlayer)}`); print(`${slot(P3)}`); }, { owner: [P1, P2] });",
    ]) expect(errors(source)[0]).toMatch(/^(idx|slot)\(\) changes (seen|slots), which was made when the script was built, and asks which player CurrentPlayer is, which is known only in the game\. Make (seen and idx|slots and slot)\(\) inside the program, or name the player himself: (idx|slot)\(P1\)\.$/);
  });
  it("is asked with a player named, and one that only notes, or is the function's own, with any", () => {
    expect(printed("const seen: Player[] = []; const idx = (p: Player) => { const i = seen.indexOf(p); if (i >= 0) return i; seen.push(p); return seen.length - 1; }; program(() => { let k = 0; while (k < 2) { print(`${idx(P2)} ${idx(P3)}`); k++; } print(`${CurrentPlayer === P1}`); }, { owner: [P1, P2] });")).toEqual(["0 1","0 1","true","0 1","0 1","false"]);
    expect(printed("const pick = (p: Player) => { const l: Player[] = []; l.push(P1); return l.includes(p); }; program(() => { print(`${pick(CurrentPlayer)}`); }, { owner: [P1, P2] });")).toEqual(["true","false"]);
    expect(printed("const log: string[] = []; const isOne = (p: Player) => { log.push(\"asked\"); return p === P1; }; program(() => { print(`${isOne(CurrentPlayer)}`); }, { owner: [P1, P2] });")).toEqual(["true","false"]);
  });
});

describe("CurrentPlayer in a script's own triggers, asked about by its helpers", () => {
  /** Each trigger as its owners, then what it asks and does: the kind, the player, the number or the one it is given to, the text. */
  const lines = (source: string) => {
    const r = compileScript(ts, { "main.ts": source }, scriptNames({ locations: ["Base", "Hill"].map((name, index) => ({ index, name })), switchNames: [] }), { lib: LIB, own: OWN });
    expect(r.diagnostics.map((d) => d.message)).toEqual([]);
    const texts = r.strings as { text: string }[];
    return r.triggers.map((t) => `${t.players.flatMap((on, i) => (on ? [i] : [])).join()}: ${t.conditions.map((c) => `${c.type} ${c.player} ${c.amount}`).join(", ")} -> ${t.actions.map((a) => `${a.type} ${a.player} ${a.target}${a.text ? ` ${texts[a.text - 1].text}` : ""}`).join(", ")}`);
  };
  it.each<[string, string, string[]]>([
    ["a row found by a player, in a table that has him", "const ROWS = [{ who: P7, n: 1 }, { who: CurrentPlayer, n: 2 }, { who: P8, n: 3 }]; const row = ROWS.find((r) => r.who === P8)!; trigger(P1, [deaths(row.who, units.Men, \">=\", row.n)], [victory()]);", ["0: 15 7 3 -> 1 0 0"]],
    ["a register, one trigger for each", "const done = new Set<Player>(); function clean(p: Player) { if (done.has(p)) return; done.add(p); trigger([P1, P2], [always()], [removeUnit(p, units.ZergLarva)]); } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8);", ["0,1: 22 0 0 -> 24 7 0", "0,1: 22 0 0 -> 24 13 0"]],
    ["a text picked by a player", "const f = (p: Player) => (p === P12 ? \"rescue\" : \"gift\"); trigger([P1, P2], [always()], [displayText(f(CurrentPlayer))]);", ["0,1: 22 0 0 -> 9 0 0 gift"]],
    ["a loop over players, told apart", "for (const p of [CurrentPlayer, P1, P2]) trigger(P1, [deaths(p, units.Men, \">=\", 1)], [displayText(`${p === CurrentPlayer ? \"You\" : \"He\"} lost a man`)]);", ["0: 15 13 1 -> 9 0 0 You lost a man", "0: 15 0 1 -> 9 0 0 He lost a man", "0: 15 1 1 -> 9 0 0 He lost a man"]],
    ["some() of a list that has him", "trigger(P1, [[CurrentPlayer, P1].some((p) => p === P1) ? always() : never()], [victory()]); trigger(P1, [[P1, CurrentPlayer].some((p) => p === P1) ? always() : never()], [victory()]);", ["0: 22 0 0 -> 1 0 0", "0: 22 0 0 -> 1 0 0"]],
    ["a list that is filled, him once", "const u: Player[] = []; function one(p: Player) { if (!u.includes(p)) { u.push(p); trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } one(CurrentPlayer); one(P1); one(CurrentPlayer); for (const p of [CurrentPlayer, P2, CurrentPlayer]) if (!u.includes(p)) u.push(p); trigger(P1, [always()], u.map((p) => removeUnit(p, units.ZergLarva)));", ["0: 22 0 0 -> 24 13 0", "0: 22 0 0 -> 24 0 0", "0: 22 0 0 -> 24 13 0, 24 0 0, 24 1 0"]],
    ["a table that may not have him", "const T: Partial<Record<Player, string>> = { [P1]: \"one\", [P2]: \"two\" }; for (const p of [CurrentPlayer, P1, P2]) trigger(P1, [deaths(p, units.Men, \">=\", 1)], [displayText(T[p] ?? \"You\")]);", ["0: 15 13 1 -> 9 0 0 You", "0: 15 0 1 -> 9 0 0 one", "0: 15 1 1 -> 9 0 0 two"]],
    ["rows put together by player", "const L = [{ p: P1, n: 1 }, { p: CurrentPlayer, n: 2 }, { p: P1, n: 3 }]; const by = new Map<Player, number[]>(); for (const { p, n } of L) { const g = by.get(p); if (g) g.push(n); else by.set(p, [n]); } for (const [p, ns] of by) trigger(P1, [always()], ns.map((n) => setResources(p, \"add\", n, \"ore\")));", ["0: 22 0 0 -> 26 0 1, 26 0 3", "0: 22 0 0 -> 26 13 2"]],
    ["a list kept by player", "const seen: boolean[] = []; function clean(p: Player) { if (seen[p]) return; seen[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["the same, him first, asked by !", "const seen: boolean[] = []; function clean(p: Player) { if (!seen[p]) { seen[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(CurrentPlayer); clean(P8); clean(CurrentPlayer);", ["0: 22 0 0 -> 24 13 0", "0: 22 0 0 -> 24 7 0"]],
    ["the same in a class", "class Seen { private s: boolean[] = []; once(p: Player) { if (this.s[p]) return false; this.s[p] = true; return true; } } const seen = new Seen(); for (const p of [P8, CurrentPlayer, P8, CurrentPlayer]) if (seen.once(p)) trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a count kept by player, in a long list", "const count: number[] = new Array(28).fill(0); function one(p: Player) { count[p]++; trigger(P1, [always()], [setResources(p, \"add\", count[p], \"ore\")]); } one(P2); one(CurrentPlayer); one(P2); one(CurrentPlayer);", ["0: 22 0 0 -> 26 1 1", "0: 22 0 0 -> 26 13 1", "0: 22 0 0 -> 26 1 2", "0: 22 0 0 -> 26 13 2"]],
    ["a list that may not have him", "const NAMES = [\"Red\", \"Blue\"]; for (const p of [CurrentPlayer, P1, P2]) trigger(P1, [deaths(p, units.Men, \">=\", 1)], [displayText(NAMES[p] ?? \"You\")]);", ["0: 15 13 1 -> 9 0 0 You", "0: 15 0 1 -> 9 0 0 Red", "0: 15 1 1 -> 9 0 0 Blue"]],
    ["a list handed to a helper, and a helper of its own for the name", "const NAMES = [\"Red\", \"Blue\"], called = (p: Player) => NAMES.at(p) ?? \"You\"; function rule(p: Player, gifts: number[]) { trigger(P1, [always()], [setResources(p, \"add\", gifts[p] ?? 10, \"ore\"), displayText(called(p))]); } rule(CurrentPlayer, [1, 2]); rule(P2, [1, 2]);", ["0: 22 0 0 -> 26 13 10, 9 0 0 You", "0: 22 0 0 -> 26 1 2, 9 0 0 Blue"]],
    ["a register in an object", "const state = { done: [] as boolean[] }; function clean(p: Player) { if (!state.done[p]) { state.done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a register handed to the helper", "function clean(done: boolean[], p: Player) { if (!done[p]) { done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } const done: boolean[] = []; clean(done, P8); clean(done, CurrentPlayer); clean(done, CurrentPlayer); clean(done, P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a register with a no for each player", "const done = [false, false, false, false, false, false, false, false]; function clean(p: Player) { if (!done[p]) { done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a register made by Array.from", "const done: boolean[] = Array.from({ length: 8 }, () => false); function clean(p: Player) { if (done[p]) return; done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a register begun again", "let done: boolean[] = []; function clean(p: Player) { if (!done[p]) { done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); done = []; clean(CurrentPlayer); clean(P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0", "0: 22 0 0 -> 24 13 0", "0: 22 0 0 -> 24 7 0"]],
    ["a register another helper reads, called by nobody", "const done: boolean[] = []; export function isDone(p: Player) { return done[p]; } function clean(p: Player) { if (!done[p]) { done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8);", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a register beside a program", "const done: boolean[] = []; const clear = (p: Player) => removeUnit(p, units.ZergLarva); function clean(p: Player) { if (!done[p]) { done[p] = true; trigger(P1, [always()], [clear(p)]); } } clean(P8); clean(CurrentPlayer); clean(CurrentPlayer); clean(P8); program(() => { print(\"x\"); });", ["0: 22 0 0 -> 24 7 0", "0: 22 0 0 -> 24 13 0"]],
    ["a list that may not have him beside a program", "const COST = [5, 9]; program(() => { print(\"x\"); }); function one(p: Player) { const c = COST[p] ?? 1; if (c > 3) trigger(P1, [always()], [setResources(p, \"add\", c, \"ore\")]); } one(CurrentPlayer); one(P2); for (const p of [CurrentPlayer, P1]) trigger(P1, [always()], [setResources(p, \"add\", COST[p] ?? 1, \"gas\")]);", ["0: 22 0 0 -> 26 1 9", "0: 22 0 0 -> 26 13 1", "0: 22 0 0 -> 26 0 5"]],
    ["every pair", "const all: Player[] = [CurrentPlayer, P7, P8]; for (const a of all) for (const b of all) if (a !== b) trigger(P1, [always()], [setResources(a, \"add\", 1, \"ore\"), removeUnit(b, units.ZergLarva)]);", ["0: 22 0 0 -> 26 13 1, 24 6 0", "0: 22 0 0 -> 26 13 1, 24 7 0", "0: 22 0 0 -> 26 6 1, 24 13 0", "0: 22 0 0 -> 26 6 1, 24 7 0", "0: 22 0 0 -> 26 7 1, 24 13 0", "0: 22 0 0 -> 26 7 1, 24 6 0"]],
    ["an error where both are one", "function pay(from: Player, to: Player) { if (from === to) throw new Error(\"same\"); trigger(P1, [always()], [setResources(from, \"subtract\", 5, \"ore\"), setResources(to, \"add\", 5, \"ore\")]); } pay(CurrentPlayer, P2); pay(P1, CurrentPlayer);", ["0: 22 0 0 -> 26 13 5, 26 1 5", "0: 22 0 0 -> 26 0 5, 26 13 5"]],
    ["an instance", "class Camp { constructor(public owner: Player) {} build() { const boss = this.owner === P8; trigger(P1, [always()], [setResources(this.owner, \"add\", boss ? 50 : 5, \"ore\")]); } } new Camp(CurrentPlayer).build(); new Camp(P8).build();", ["0: 22 0 0 -> 26 13 5", "0: 22 0 0 -> 26 7 50"]],
    ["one of the neutral players", "const neutral = (p: Player) => [P9, P10, P11, P12].includes(p); trigger(P1, [always()], [setResources(CurrentPlayer, \"add\", neutral(CurrentPlayer) ? 1 : 2, \"ore\")]);", ["0: 22 0 0 -> 26 13 2"]],
    ["a switch", "for (const p of [CurrentPlayer, P1]) { let n = 0; switch (p) { case P1: n = 1; break; case CurrentPlayer: n = 2; break; default: n = 3; } trigger(P1, [always()], [setResources(p, \"add\", n, \"ore\")]); } for (const p of [CurrentPlayer, P1]) { let n = 0; switch (p) { case P1: n = 1; break; default: n = 3; } trigger(P1, [always()], [setResources(p, \"add\", n, \"ore\")]); }", ["0: 22 0 0 -> 26 13 2", "0: 22 0 0 -> 26 0 1", "0: 22 0 0 -> 26 13 3", "0: 22 0 0 -> 26 0 1"]],
    ["a callback", "trigger(P1, [always()], [CurrentPlayer, P1].map((p) => setResources(p, \"add\", p === CurrentPlayer ? 9 : 8, \"ore\")));", ["0: 22 0 0 -> 26 13 9, 26 0 8"]],
    ["a record's field, or him where it has none", "function pay2(o: { from: Player; to?: Player }) { trigger(P1, [always()], [setResources(o.to ?? CurrentPlayer, \"add\", o.from === P1 ? 5 : 6, \"ore\")]); } pay2({ from: CurrentPlayer }); pay2({ from: P1 });", ["0: 22 0 0 -> 26 13 6", "0: 22 0 0 -> 26 13 5"]],
    ["a Map of its own, asked for a player named", "class Homes extends Map<Player, Location> { at(p: Player) { return super.get(p) ?? locations.Base; } } const s = new Homes([[P1, locations.Hill]]); trigger([P1, P2], [bring(CurrentPlayer, units.Men, s.at(P1), \">=\", 1)], [victory()]);", ["0,1: 3 13 1 -> 1 0 0"]],
    ["a Set of its own", "class Seen extends Set<Player> { once(p: Player) { if (super.has(p)) return false; super.add(p); return true; } } const seen = new Seen(); for (const p of [CurrentPlayer, P1, CurrentPlayer]) if (seen.once(p)) trigger(P1, [always()], [setResources(p, \"add\", 1, \"ore\")]);", ["0: 22 0 0 -> 26 13 1", "0: 22 0 0 -> 26 0 1"]],
    ["a check that there is nobody", "const same = (a?: Player | null, b?: Player | null) => a == b; const me: Player = CurrentPlayer; trigger(P1, [always()], [setResources(me, \"add\", same(null, undefined) ? 1 : 2, \"ore\")]);", ["0: 22 0 0 -> 26 13 1"]],
    ["fields that may be nobody", "function pay(o: { from?: Player; to?: Player | null }) { if (o.from != o.to) trigger(o.from ?? P1, [always()], [setResources(o.to ?? CurrentPlayer, \"add\", 5, \"ore\")]); } pay({ to: null }); pay({ from: P1, to: P2 });", ["0: 22 0 0 -> 26 1 5"]],
  ])("%s", (_, source, want) => { expect(lines(source)).toEqual(want); });
  it("is refused in a list where he would be taken for somebody who is not in it", () => {
    for (const source of [
      // (What a program is then given is one number for all its players.)
      "const COST = [5, 9], cost = (p: Player) => COST[p] ?? 1; const C = cost(CurrentPlayer); program(() => { let g = C; g++; print(`${g}`); }, { owner: [P1, P2] });",
      "const count: number[] = []; function one(p: Player) { count[p] = (count[p] ?? 0) + 1; trigger(P1, [always()], [setResources(p, \"add\", count[p], \"ore\")]); } one(P1); one(CurrentPlayer); const of = (p: Player) => count[p] ?? 0; const C = of(CurrentPlayer); program(() => { let g = C; g++; print(`${g}`); }, { owner: [P1, P2] });",
      "const START = [5, 9]; function t() { trigger(P1, [always()], [setResources(CurrentPlayer, \"add\", START[CurrentPlayer] ?? 1, \"ore\")]); } t();",
      "const START = [5, 9]; function t(p: Player) { trigger(P1, [always()], [setResources(p, \"add\", START[p], \"ore\")]); } t(CurrentPlayer);",
      "const START = [5, 9]; function t(p: Player) { if (START[p] === undefined) return; trigger(P1, [always()], [setResources(p, \"add\", 1, \"ore\")]); } t(CurrentPlayer);",
      "const ON = [true, false]; function t(p: Player) { if (ON[p]) trigger(P1, [always()], [setResources(p, \"add\", 5, \"ore\")]); } t(CurrentPlayer);",
      "const ON = [true, false]; function t(p: Player) { if (!ON[p]) trigger(P1, [always()], [setResources(p, \"add\", 5, \"ore\")]); } t(CurrentPlayer);",
      "const NAMES = [\"Red\", \"Blue\"]; function t(p: Player) { trigger(P1, [always()], [displayText(`Hi ${NAMES[p]}`)]); } t(CurrentPlayer);",
      "const COST = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]; function t(p: Player) { trigger(P1, [always()], [setResources(p, \"add\", COST[p] ?? 3, \"ore\")]); } t(CurrentPlayer);",
      // (The helper makes a trigger and keeps the value all the same.)
      "let last = 0; const COST = [5, 9]; function one(p: Player) { last = COST[p] ?? 1; trigger([P1, P2], [always()], [displayText(`costs ${last}`)]); } one(CurrentPlayer); const C = last; program(() => { print(`${C + 1}`); }, { owner: [P1, P2] });",
      "const COST = [5, 9]; function one(p: Player) { trigger(P1, [always()], [setResources(p, \"add\", 5, \"ore\")]); return COST[p] ?? 1; } const C = one(CurrentPlayer); program(() => { print(`${C + 1}`); }, { owner: [P1, P2] });",
      "const COST = [5, 9]; function setup(p: Player) { const c = COST[p] ?? 1; trigger([P1, P2], [always()], [displayText(`costs ${c}`)]); program(() => { print(`${c}`); }, { owner: [P1, P2] }); } setup(CurrentPlayer);",
      "const COST = [5, 9]; let last = 0; function one(p: Player) { for (last of [COST[p] ?? 1]) trigger(P1, [always()], [setResources(p, \"add\", 2, \"ore\")]); } one(CurrentPlayer); const C = last; program(() => { print(`${C}`); }, { owner: [P1, P2] });",
      "const COST = [5, 9], out: number[] = []; const keep = (n: number) => { out.push(n); }; function one(p: Player) { const c = COST[p] ?? 1; keep(c); trigger(P1, [always()], [setResources(p, \"add\", c, \"ore\")]); } one(CurrentPlayer); program(() => { print(`${out[0]}`); }, { owner: [P1, P2] });",
      // (A program reads the list, by a helper, or what was kept of it.)
      "const count: number[] = []; function add(p: Player) { count[p] = (count[p] ?? 0) + 1; trigger(P1, [always()], [displayText(`${count[p]}`)]); } add(P1); add(P1); add(CurrentPlayer); function say(p: Player) { print(`${count[p]}`); } program(() => { say(CurrentPlayer); }, { owner: [P1, P2] });",
      "const count: number[] = []; let last = 0; function one(p: Player) { count[p] = (count[p] ?? 0) + 1; last = count[p]; trigger(P1, [always()], [setResources(p, \"add\", 5, \"ore\")]); } one(P1); one(P1); one(CurrentPlayer); const C = last; program(() => { let g = C; g++; print(`${g}`); }, { owner: [P1, P2] });",
      "class K { s: number[] = []; add(p: Player) { this.s[p] = (this.s[p] ?? 0) + 1; trigger(P1, [always()], [setResources(p, \"add\", this.s[p], \"ore\")]); } cur(p: Player) { const { s } = this; return s[p]; } } const k = new K(); k.add(P1); k.add(P1); k.add(CurrentPlayer); program(() => { print(`${k.cur(CurrentPlayer)}`); }, { owner: [P1, P2] });",
      "const done: boolean[] = []; function clean(p: Player) { if (!done[p]) { done[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(P8); clean(CurrentPlayer); program(() => { print(done[CurrentPlayer] ? \"yes\" : \"no\"); }, { owner: [P1, P2] });",
      // (Filled by named players, in another helper: he may be one of them.)
      "const on: boolean[] = []; function enable(p: Player) { on[p] = true; } enable(P1); enable(P2); function rule(p: Player) { if (on[p]) trigger([P1, P2], [always()], [setResources(p, \"add\", 5, \"ore\")]); } rule(CurrentPlayer);",
      "const on: boolean[] = []; function enable(p: Player) { on[p] = true; } enable(P1); enable(P2); function rule(p: Player) { if (on[p] ?? false) trigger([P1, P2], [always()], [setResources(p, \"add\", 5, \"ore\")]); } rule(CurrentPlayer);",
      "const pay: number[] = []; function put(p: Player, n: number) { pay[p] = n; } put(P1, 5); put(P2, 7); function t(p: Player) { if (!pay[p]) pay[p] = 1; trigger(P1, [always()], [setResources(p, \"add\", pay[p], \"ore\")]); } t(CurrentPlayer);",
      // (A default that says no more than none does, and one that another line does not have.)
      "const ON = [true, true]; function t(p: Player) { if (ON[p] ?? false) trigger(P1, [always()], [setResources(p, \"add\", 5, \"ore\")]); } t(CurrentPlayer);",
      "const N = [\"Red\", \"Blue\"]; function t(p: Player) { const g = N[p]; if ((g ?? \"\") !== \"\") trigger(P1, [always()], [displayText(\"x\")]); trigger(P1, [always()], [displayText(`Hi ${g}`)]); } t(CurrentPlayer);",
      // (The same of a table asked at the top, where he may be P1 as well.)
      "const has: Partial<Record<Player, boolean>> = { [P1]: true }; const me: Player = CurrentPlayer; if (!has[me]) trigger(P1, [always()], [setResources(me, \"add\", 5, \"ore\")]);",
      "const pay: number[] = []; for (let i = 0; i < 2; i++) pay[i] = i * 5; function t(p: Player) { if (!pay[p]) pay[p] = 1; trigger(P1, [always()], [setResources(p, \"add\", pay[p], \"ore\")]); } t(CurrentPlayer);",
    ]) expect([source, errors(source)]).toEqual([source, [expect.stringContaining("Which player it runs for is known only in the game")]]);
  });
  it("says what a helper beside a program must be", () => {
    const script = (list: string, done: string, end = "") => `${list} function clean(p: Player) { if (!${done}[p]) { ${done}[p] = true; trigger(P1, [always()], [removeUnit(p, units.ZergLarva)]); } } clean(P8); clean(CurrentPlayer); ${end}`;
    const program = "program(() => { print(\"x\"); });";
    expect(errors(script("const state = { done: [] as boolean[] };", "state.done", program))).toEqual([expect.stringContaining("Beside a program() he is one more player only to a helper that does nothing with the answer but make triggers, and a list with a name of its own that nothing else uses.")]);
    expect(errors(script("const done: boolean[] = [];", "done", "program(() => { print(`${done.length}`); });"))).toEqual([expect.stringContaining("Beside a program()")]);
    for (const source of [script("const state = { done: [] as boolean[] };", "state.done"), script("const done: boolean[] = [];", "done", program)]) expect([source, errors(source)]).toEqual([source, []]);
  });
  it("is refused for what would be kept of the answer", () => {
    for (const source of ["const HOST = CurrentPlayer === P1; trigger(P1, [HOST ? always() : never()], [victory()]);", "const C = { me: CurrentPlayer }; const X = C.me === P1; trigger(P1, [X ? always() : never()], [victory()]);"]) expect(errors(source)).toHaveLength(1);
  });
});

describe("a condition, or a yes or no", () => {
  const count = (source: string) => { const r = compile(source); expect(r.diagnostics.map((d) => d.message)).toEqual([]); return r.triggers.map((t) => `${t.conditions.map((c) => c.type).join()} -> ${t.actions.map((a) => a.type).join()}`); };
  it("is told apart by === false, === true and typeof", () => {
    expect(count("function rule(a: Action, when: Condition | false) { if (when === false) return; trigger(P1, [when], [a]); } rule(victory(), false); rule(draw(), always());")).toEqual(["22 -> 56"]);
    expect(count("const cs: (Condition | false)[] = [always(), false]; for (const c of cs) if (c !== false) trigger(P1, [c], [victory()]);")).toEqual(["22 -> 1"]);
    expect(count("function rule(a: Action, when: Condition | true) { trigger(P1, when === true ? [always()] : [when], [a]); } rule(victory(), true); rule(draw(), never());")).toEqual(["22 -> 1", "23 -> 56"]);
    expect(count("function rule(a: Action, when: Condition | boolean = true) { trigger(P1, [typeof when === \"boolean\" ? (when ? always() : never()) : when], [a]); } rule(victory()); rule(draw(), false); rule(victory(), deaths(P1, units.Men, \">=\", 1));")).toEqual(["22 -> 1", "23 -> 56", "15 -> 1"]);
    expect(count("const mk = (p: Player | null) => p !== null && deaths(p, units.TerranMarine, \">=\", 5); const c = mk(P1); trigger(P1, [c === false ? always() : c], [displayText(\"x\")]);")).toEqual(["15 -> 9"]);
  });
  it("is not one where it can only be a condition", () => {
    expect(errors("const c = deaths(P1, units.Men, \">=\", 1); trigger(P1, [c === true ? always() : never()], [victory()]);")).toHaveLength(1);
    expect(errors("const mk = (p: Player | null) => p !== null && deaths(p, units.TerranMarine, \">=\", 5); const c = mk(P1); trigger(P1, [c ? always() : never()], [displayText(\"x\")]);")[0]).toMatch(/is a condition — a value the game tests, not a boolean\./);
  });
  it("is the same condition when it is copied", () => { expect(count("const c = deaths(CurrentPlayer, units.Men, \">=\", 1); const c2 = { ...c }; trigger(P1, [c2], [victory()]);")).toEqual(["15 -> 1"]); });
});

describe("CurrentPlayer beside a player the script has in a list or a record, where he is not among them", () => {
  it.each<[string, string]>([
    ["a field of a record", "const CFG = { host: P1, n: 5 }; trigger([P1, P2], [always()], [displayText(CFG.host === CurrentPlayer ? \"You are the host\" : \"You are a guest\")]);"],
    ["a place of a list", "const SEATS = [P1, P2]; trigger([P1, P2], [always()], [displayText(SEATS[0] === CurrentPlayer ? \"You are the host\" : \"You are a guest\")]);"],
    ["each player of a loop", "for (const p of [P1, P2]) trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", p === CurrentPlayer ? 100 : 1, \"ore\")]);"],
    ["each with his place", "for (const [i, p] of [P1, P2].entries()) trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", p === CurrentPlayer ? 100 : i, \"ore\")]);"],
    ["a row found by who it is of", "const ROWS = [{ who: P7, n: 1 }, { who: P2, n: 2 }]; const n = (p: Player) => ROWS.find((r) => r.who === p)?.n ?? 5; trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", n(CurrentPlayer), \"ore\")]);"],
    ["some() of a list", "const TEAM = [P7, P2]; const n = (p: Player) => TEAM.some((x) => x === p) ? 1 : 5; trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", n(CurrentPlayer), \"ore\")]);"],
    ["a Set that players were put in", "const TEAM = new Set<Player>(); TEAM.add(P1); TEAM.add(P2); const n = (p: Player) => TEAM.has(p) ? 1 : 5; trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", n(CurrentPlayer), \"ore\")]);"],
    ["a field, in a function he is given to", "const CFG = { host: P1, n: 5 }; const n = (p: Player) => CFG.host === p ? 1 : 5; trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", n(CurrentPlayer), \"ore\")]);"],
    ["a loop in one", "const n = (p: Player) => { for (const x of [P1, P2]) if (x === p) return 1; return 5; }; trigger([P1, P2], [always()], [setResources(CurrentPlayer, \"add\", n(CurrentPlayer), \"ore\")]);"],
  ])("%s: refused, for nobody can say who he is", (_, source) => { expect(errors(source)).toEqual([expect.stringContaining("Which player it runs for is known only in the game")]); });
});

describe("a list of the script's own whose rows are changed for one player, or have a unit type in them", () => {
  it.each<[string, string, string[]]>([
    ["with a unit type in them", "interface M { hp: number; type: UnitType } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ hp: 1, type: units.TerranMarine }, { hp: 2, type: units.TerranGhost }]; if (CurrentPlayer === P1) heal(ms[0], 5); print(`${ms[0].hp}`); }, { owner: [P1, P2] });", ["6", "1"]],
    ["through entries()", "interface M { hp: number; type: UnitType } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ hp: 1, type: units.TerranMarine }, { hp: 2, type: units.TerranGhost }]; if (CurrentPlayer === P2) for (const [i, m] of ms.entries()) heal(m, i + 1); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });", ["1 2", "2 4"]],
    ["of numbers alone, through entries()", "interface M { hp: number; type: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ hp: 1, type: 1 }, { hp: 2, type: 2 }]; if (CurrentPlayer === P2) for (const [i, m] of ms.entries()) heal(m, i + 1); print(`${ms[0].hp} ${ms[1].hp}`); }, { owner: [P1, P2] });", ["1 2", "2 4"]],
    ["in every turn of a loop", "interface M { hp: number; type: UnitType } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ hp: 1, type: units.TerranMarine }, { hp: 2, type: units.TerranGhost }]; for (let i = 0; i < 3; i++) heal(ms[0], 1); print(`${ms[0].hp}`); });", ["4"]],
    ["where the program does not come by", "interface M { hp: number; type: UnitType } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ hp: 1, type: units.TerranMarine }, { hp: 2, type: units.TerranGhost }]; let k = 0; if (k > 3) heal(ms[0], 5); print(`${ms[0].hp}`); });", ["1"]],
    ["where it does", "interface M { hp: number; type: UnitType } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ hp: 1, type: units.TerranMarine }, { hp: 2, type: units.TerranGhost }]; heal(ms[0], 5); print(`${ms[0].hp} ${ms[0].type === units.TerranMarine}`); });", ["6 true"]],
  ])("%s", (_, source, want) => { expect(printed(source)).toEqual(want); });
});
