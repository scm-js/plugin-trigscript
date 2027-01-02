/**
 * A list of the script's own whose rows a function changes as the map is built (`heal(mobs[0], 2)`), a copy of a list outside the
 * program, a cache and a log the script keeps, and CurrentPlayer beside a player the script has in a list. Each script was refused
 * though it was right, or built and said another thing in the game than in JavaScript.
 */
import { describe, expect, it } from "vitest";
import { messages, three } from "./allThree";

/** A whole script prints `want` in all three. */
async function prints(src: string, want: string[]): Promise<void> {
  expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });
}

describe("a list whose rows a function changed", () => {
  it("goes through map() with a function by its name", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const text = (m: M) => `${m.name} ${m.hp}`; program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; heal(ms[0], 2); print(ms.map(text).join()); });", ["a 5,b 7"]));
  it("the same after a loop over it", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const text = (m: M) => `${m.name} ${m.hp}`; program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; for (const m of ms) heal(m, 1); print(ms.map(text).join(\", \")); });", ["a 4, b 8"]));
  it("some of its rows, given by a helper, in a function called once", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; function wave() { for (const m of weak(ms)) heal(m, 1); } wave(); print(ms.map((m) => `${m.hp}`).join(\" \")); });", ["4 7"]));
  it("and in one called twice", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; function wave() { for (const m of weak(ms)) heal(m, 1); } wave(); wave(); print(ms.map((m) => `${m.hp}`).join(\" \")); });", ["5 7"]));
  it("the best of them", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; const go = () => heal(best(ms), 1); go(); print(ms.map((m) => `${m.hp}`).join(\" \")); });", ["3 8"]));
  it("and again", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; const go = () => heal(best(ms), 1); go(); go(); print(ms.map((m) => `${m.hp}`).join(\" \")); });", ["3 9"]));
  it("in a loop round a loop", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; for (const n of [1, 2]) for (const m of weak(ms)) heal(m, n); print(ms.map((m) => `${m.hp}`).join(\" \")); });", ["6 7"]));
  it("by a helper that gives the row back", () => prints("interface M { name: string; hp: number } const text = (m: M) => `${m.name} ${m.hp}`; const healed = (m: M, n: number) => { m.hp += n; return m; }; const show = (l: M[]) => l.map(text).join(\", \"); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; const h = healed(ms[0], 2); print(`${h.hp}`); print(show(ms)); });", ["5", "a 5, b 7"]));
  it("is what it is at each line, by a number of the program's too", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { let k = 1; const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; print(`${ms.find((m) => m.hp > k)!.hp}`); heal(ms[0], 5); print(`${ms.find((m) => m.hp > k)!.hp}`); });", ["2", "6"]));
  it("is made again in each turn", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const text = (m: M) => `${m.name} ${m.hp}`; const show = (l: M[]) => l.map(text).join(\", \"); program(() => { let k = 0; for (const z of [1, 2]) { const ms: M[] = [{ name: \"a\", hp: 1 }, { name: \"b\", hp: 2 }]; heal(ms[0], z); print(`${ms[k].hp} ${ms[0].hp}`); print(show(ms)); } });", ["2 2", "a 2, b 2", "3 3", "a 3, b 2"]));
  it("in a function that a loop of the program is in", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; function go(l: M[]) { let i = 0; while (i < 2) { heal(l[0], 1); i++; } } go(ms); print(`${ms[0].hp}`); });", ["5"]));
  it("past a continue", () => prints("interface M { name: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const text = (m: M) => `${m.name} ${m.hp}`; const show = (l: M[]) => l.map(text).join(\", \"); program(() => { const ms: M[] = [{ name: \"a\", hp: 3 }, { name: \"b\", hp: 7 }]; for (const m of ms) { if (m.hp > 5) continue; heal(m, 1); } print(show(ms)); });", ["a 4, b 7"]));
  it("in a function called in turns and once more", () => prints("const heal = (m: { hp: number }, n: number) => { m.hp += n; }; program(() => { const ms = [{ hp: 4 }, { hp: 5 }]; const at = (n: number) => { heal(ms[0], n); print(`${ms[0].hp}`); }; for (const i of [1, 2]) at(i); at(5); for (const m of ms) print(`${m.hp}`); });", ["5", "7", "12", "12", "5"]));
  it("in one that is waited for", () => prints("const heal = (m: { hp: number }, n: number) => { m.hp += n; }; program(async () => { const ms = [{ hp: 4 }, { hp: 5 }]; const at = async (n: number) => { await nextFrame(); heal(ms[0], n); print(`${ms[0].hp}`); }; await at(1); await at(2); print(`${ms[0].hp}`); });", ["5", "7", "7"]));
  it("by map() with what each comes to", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healed = (m: M, n: number) => { m.hp += n; return m.hp; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; print([1, 2, 3].map((n) => healed(ms[0], n)).join()); print(show(ms)); });", ["4,6,9", "a9,b7"]));
  it("in a loop by twos", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healed = (m: M, n: number) => { m.hp += n; return m.hp; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; for (let i = 0; i < 4; i += 2) heal(ms[0], i); print(show(ms)); });", ["a5,b7"]));
  it("in what a choice is made by", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healed = (m: M, n: number) => { m.hp += n; return m.hp; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; let k = 2; print(`${healed(ms[0], 1) > 3 ? k : 0}`); print(show(ms)); });", ["2", "a4,b7"]));
  it("in a field of a record", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healed = (m: M, n: number) => { m.hp += n; return m.hp; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; const r = { v: healed(ms[0], 1) }; print(`${r.v} ${r.v}`); print(show(ms)); });", ["4 4", "a4,b7"]));
  it("by the places of its rows", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const rename = (m: M, s: string) => { m.n = s; }; program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; for (const i of [...ms.keys()]) heal(ms[i], i + 1); print(show(ms)); });", ["a4,b9"]));
  it("twice in one line", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healed = (m: M, n: number) => { m.hp += n; return m.hp; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; print(`${healed(ms[0], 1)} ${healed(ms[0], 1)}`); print(show(ms)); });", ["4 5", "a5,b7"]));
  it("past a jump to a label", () => prints("interface M { n: string; hp: number } const heal = (m: M, n: number) => { m.hp += n; }; const healed = (m: M, n: number) => { m.hp += n; return m.hp; }; const show = (l: M[]) => l.map((m) => m.n + m.hp).join(); const best = (l: M[]) => l.reduce((a, b) => (b.hp > a.hp ? b : a)); const weak = (l: M[]) => l.filter((m) => m.hp < 5); program(() => { const ms: M[] = [{ n: \"a\", hp: 3 }, { n: \"b\", hp: 7 }]; lab: for (const a of [1, 2]) { for (const b of [1, 2]) { if (b === 2) continue lab; heal(ms[0], a); } } print(`${ms[0].hp}`); });", ["6"]));
  it("read by a function of the turn", () => prints("const heal = (m: { hp: number }, n: number) => { m.hp += n; }; program(() => { for (const k of [0, 1]) { const ms = [{ hp: 4, n: \"a\" }, { hp: 5, n: \"b\" }]; heal(ms[k], 1); const at = () => { print(ms.map((m) => `${m.n}${m.hp}`).join(\" \")); }; at(); at(); } });", ["a5 b5", "a5 b5", "a4 b6", "a4 b6"]));
  it("or of the call", () => prints("const heal = (m: { hp: number }, n: number) => { m.hp += n; }; program(() => { const go = (k: number) => { const ms = [{ hp: 4, n: \"a\" }, { hp: 5, n: \"b\" }]; heal(ms[k], 1); const at = () => { print(ms.map((m) => `${m.n}${m.hp}`).join(\" \")); }; at(); at(); }; go(0); go(1); go(1); });", ["a5 b5", "a5 b5", "a4 b6", "a4 b6", "a4 b6", "a4 b6"]));
});

describe("a list whose rows have more in them than numbers and texts, or that is in a record", () => {
  it("a record and a list", () => prints("interface M { hp: number; pos: { x: number }; xs: number[] } const move = (m: M) => { m.pos.x += 5; };program(() => { let k = 0; const ms: M[] = [{ hp: 1, pos: { x: 2 }, xs: [1] }]; if (k > 3) move(ms[0]); print(`${ms[0].pos.x} ${ms[0].xs[0]}`); });", ["2 1"]));
  it("in a record of the script's", () => prints("const heal = (m: { hp: number }, n: number) => { m.hp += n; };program(() => { const g = { ms: [{ hp: 1 }, { hp: 2 }] }; heal(g.ms[0], 5); print(`${g.ms[0].hp} ${g.ms[1].hp}`); });", ["6 2"]));
});

describe("a copy of a list outside the program", () => {
  it("may be changed where the list is used nowhere else", () => prints("const FOES = [{ id: 1, hp: 3 }, { id: 2, hp: 5 }]; program(() => { const live = [...FOES]; live[0].hp -= 1; print(`${live[0].hp} ${live[1].hp}`); });", ["2 5"]));
  it("put in order, by a number of the program's", () => prints("const FOES = [{ id: 1, hp: 3 }, { id: 2, hp: 5 }]; program(() => { const live = FOES.toSorted((a, b) => b.hp - a.hp); let k = 1; live[k].hp = 9; print(`${live[0].hp} ${live[1].hp}`); });", ["5 9"]));
  it("filtered, in a loop", () => prints("const FOES = [{ id: 1, hp: 3 }, { id: 2, hp: 5 }]; program(() => { const live = FOES.filter((f) => f.hp > 0); let i = 0; while (i < 2) { live[i].hp--; i++; } print(`${live[0].hp} ${live[1].hp}`); });", ["2 4"]));
  it("by functions the program keeps", () => prints("const heal = (m: { hp: number }, n: number) => { m.hp += n; }; const FOES = [{ hp: 4 }, { hp: 5 }]; program(() => { const l = [...FOES]; heal(l[0], 1); print(`${l[0].hp}`); const fs: (() => void)[] = []; for (let i = 0; i < 2; i++) { const j = i; fs.push(() => { print(`${j} ${l[j].hp}`); }); } for (const f of fs) f(); });", ["5", "0 5", "1 5"]));
  it("not where the list is read after", () => expect(messages("const FOES = [{ id: 1, hp: 3 }, { id: 2, hp: 5 }]; program(() => { const live = [...FOES]; live[0].hp -= 1; print(`${live[0].hp} ${FOES[0].hp}`); });")[0]).toContain("FOES was made when the script was built"));
  it("nor where the copy is made again", () => expect(messages("const FOES = [{ id: 1, hp: 3 }, { id: 2, hp: 5 }]; program(() => { let k = 0; while (k < 2) { const live = [...FOES]; live[0].hp -= 1; print(`${live[0].hp}`); k++; } });")[0]).toContain("FOES was made when the script was built"));
  it("a second list of the program's rows, in a function with a name, is refused as in any other place", () => expect(messages("const heal = (m: { hp: number }, n: number) => { m.hp += n; }; program(() => { const run = (k: number) => { const ms = [{ hp: 4 }, { hp: 5 }]; const os = ms.slice(); heal(os[0], 3); os.push({ hp: 1 }); print(`${os.length} ${ms.length}`); print(`${ms[0].hp}`); }; run(0); });")[0]).toContain("holds the records of ms themselves"));
});

describe("what the script keeps outside the program", () => {
  it("the best row, by a let, of which another field is changed: right, and refused where that one is read", async () => {
    const best = (gives: string) => `const ROWS = [{ n: "x", hp: 4, lv: 0 }, { n: "y", hp: 7, lv: 1 }]; const raise = (c: { lv: number }) => { c.lv++; }; const best = () => { let b = ROWS[0]; for (const c of ROWS) if (c.hp > b.hp) b = c; return ${gives}; }; program(() => { const show = () => { print(\`\${best()}\`); }; show(); raise(ROWS[1]); show(); print(\`\${ROWS[1].lv}\`); });`;
    await prints(best("b.n"), ["y", "y", "2"]);
    expect(messages(best("b.lv"))[0]).toMatch(/^ROWS was made when the script was built/);
  });
  it("a cache filled with what is made of what it was given", () => expect(messages("const q: number[] = []; const f = (n: number) => { const m = n * 2; if (!q.length) q.push(m); return q[0]; };program(() => { let k = 0; if (k > 5) print(`${f(3)}`); print(`${f(4)}`); });")[0]).toContain("q was made when the script was built, and a program cannot change it while the map is played"));
  it("as long as it is short", () => expect(messages("const q: number[] = []; const f = (n: number) => { const s = n; while (q.length < 3) q.push(s); return q[0]; };program(() => { let k = 0; if (k > 5) print(`${f(3)}`); print(`${f(4)}`); });")[0]).toContain("q was made when the script was built, and a program cannot change it while the map is played"));
  it("a Set that says whether a number was there", () => expect(messages("const W = new Set<number>(); const f = (n: number) => { if (W.has(n)) return 0; W.add(n); return 1; }; program(() => { let w = 0; while (w < 2) { print(`${f(2)}`); w++; } });")[0]).toContain("W was made when the script was built, and a program cannot change it while the map is played"));
  it("which may be asked line by line", () => prints("const W = new Set<number>(); const f = (n: number) => { if (W.has(n)) return 0; W.add(n); return 1; }; program(() => { print(`${f(1)} ${f(2)} ${f(1)}`); });", ["1 1 0"]));
  it("a log read through another type", () => expect(messages("interface Logger { lines: string[] } class Log implements Logger { lines: string[] = []; add(s: string) { this.lines.push(s); } } const log = new Log(); const size = (l: Logger) => l.lines.length;program(() => { for (let i = 0; i < 3; i++) { log.add(\"x\"); print(`${size(log)}`); } });")[0]).toContain("log was made when the script was built, and a program cannot change it while the map is played"));
  it("and through the type of a parameter", () => expect(messages("const G = { log: [] as string[] }; const count = (g: { log: string[] }) => g.log.length; const note = (s: string) => { G.log.push(s); return s; };program(() => { for (let i = 0; i < 3; i++) { print(note(\"x\")); print(`${count(G)}`); } });")[0]).toContain("G.log was made when the script was built, and a program cannot change it while the map is played"));
});

describe("a function that is worked out as the map is built", () => {
  it("goes over a list of its own", () => prints("program(() => { const go = () => { const l = [1, 2]; let t = 0; for (const m of l) t += m; return t; }; print(`${go()}`); });", ["3"]));
  it("prints it", () => prints("program(() => { const go = () => { const l = [1, 2]; for (const m of l) print(`${m}`); }; go(); });", ["1", "2"]));
  it("has a record of it", () => prints("program(() => { let k = 2; const go = (n: number) => { const l = [1, 2], q = { a: l[0], b: l }; let t = n; for (const m of q.b) t += m; return t; }; print(`${go(3)} ${go(k)}`); });", ["6 5"]));
});

describe("a switch on a text the script knows", () => {
  it("changes the row of the case that applies alone", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const MODE: string = \"b\";",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; switch (MODE) { case \"a\": up(fs[0]); break; case \"b\": up(fs[1]); break; } print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["3 7"]));
  it("and of those it falls through into", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const CFG: { mode: \"a\" | \"b\" | \"c\" } = { mode: \"b\" };",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; switch (CFG.mode) { case \"a\": up(fs[0]); break; case \"b\": up(fs[1]); case \"c\": up(fs[0]); up(fs[1]); break; default: up(fs[0]); } print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["5 9"]));
  it("takes a default that is not the last, in a function that prints", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const MODE: string = \"z\";",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; const setup = () => { switch (MODE) { case \"a\": up(fs[0]); break; default: up(fs[1]); break; case \"b\": up(fs[0]); } print(\"set\"); }; setup(); print(`${fs[0].hp} ${fs[1].hp}`); });",
  ].join("\n"), ["set", "3 7"]));
  it("does nothing where no case applies", () => prints([
    "interface F { hp: number }",
    "const up = (f: F) => { f.hp += 2; };",
    "const MODE: string = \"z\";",
    "program(() => { const fs: F[] = [{ hp: 3 }, { hp: 5 }]; let n = 0; switch (MODE) { case \"a\": up(fs[0]); n = 1; break; case \"b\": up(fs[1]); n++; } print(`${fs[0].hp} ${fs[1].hp} ${n}`); });",
  ].join("\n"), ["3 5 0"]));
  it("leaves a case halfway, and goes on with the loop around it", () => prints([
    "const MODE: string = \"b\";",
    "program(() => { let k = 0, n = 0; while (k < 5) { k++; switch (MODE) { case \"a\": n += 100; break; case \"b\": if (k === 2) break; if (k === 3) continue; n += k; case \"c\": n += 10; } n++; } print(`${n}`); });",
  ].join("\n"), ["44"]));
});

describe("rows written in the call that differ in a field", () => {
  it("by a boolean", () => prints([
    "interface M { hp: number; kind: \"a\" | \"b\" }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const run = (ms: M[]) => { let k = 1; while (k < 3) { heal(ms[1], 2); k++; } print(`${ms[1].hp}`); };",
    "program(() => { run([{ hp: 9, kind: \"a\" }, { hp: 2, kind: \"b\" }]); });",
  ].join("\n"), ["6"]));
  it("by a text of a union", () => prints([
    "interface M { hp: number; xp?: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const run = (ms: M[]) => { let k = 1; while (k < 3) { for (const m of ms) heal(m, 2); k++; } print(`${ms[0].hp} ${ms[1].hp}`); };",
    "program(() => { run([{ hp: 9, xp: 3 }, { hp: 2 }]); });",
  ].join("\n"), ["13 6"]));
  it("by one that is left out, one row alone", () => prints([
    "interface M { hp: number; on?: boolean }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const run = (m: M) => { let k = 1; while (k < 3) { heal(m, 2); k++; } print(`${m.hp} ${m.on ? 1 : 0}`); };",
    "program(() => { let j = 0; run({ hp: 9, on: true }); run({ hp: 2 }); j++; });",
  ].join("\n"), ["13 1", "6 0"]));
  it("walked and changed in an if", () => prints([
    "interface M { hp: number; kind: \"a\" | \"b\"; on: boolean }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const run = (ms: M[]) => { let k = 1; for (const m of ms) if (k > 0 && m.on) heal(m, 2); for (const m of ms) print(`${m.kind} ${m.hp}`); };",
    "program(() => { run([{ hp: 9, kind: \"a\", on: true }, { hp: 2, kind: \"b\", on: false }]); });",
  ].join("\n"), ["a 11", "b 2"]));
});

describe("records taken out of what a function made", () => {
  it("are the program's where it changes them in a loop", () => prints([
    "interface H { name: string; hp: number }",
    "const setup = () => ({ hero: { name: \"Kim\", hp: 10 }, gold: 5 });",
    "const heal = (h: H, n: number): H => { h.hp += n; return h; };",
    "program(() => { const { hero } = setup(); let k = 0; while (k < 3) { heal(hero, 5); k++; } print(`${hero.hp}`); });",
  ].join("\n"), ["25"]));
  it("under another name, with a number beside", () => prints([
    "interface H { name: string; hp: number }",
    "const setup = () => ({ hero: { name: \"Kim\", hp: 10 }, gold: 5 });",
    "const heal = (h: H, n: number) => { h.hp += n; };",
    "program(() => { const { hero: h, gold } = setup(); let k = 0; heal(h, gold); while (k < 3) { heal(h, 1); k++; } print(`${h.hp} ${gold}`); });",
  ].join("\n"), ["18 5"]));
  it("by a helper that gives the record back", () => prints([
    "const heal = (h: { hp: number }) => { h.hp += 5; return h; };",
    "const setup = () => ({ boss: { hp: 10 } });",
    "program(() => { const { boss } = setup(); let k = 0; while (k < 3) { heal(boss); k++; } print(`${boss.hp}`); });",
  ].join("\n"), ["25"]));
  it("or once", () => prints([
    "interface H { name: string; hp: number }",
    "const setup = () => ({ hero: { name: \"Kim\", hp: 10 }, gold: 5 });",
    "const heal = (h: H, n: number) => { h.hp += n; };",
    "program(() => { const { hero, gold } = setup(); heal(hero, 5); print(`${hero.hp} ${gold}`); });",
  ].join("\n"), ["15 5"]));
  it("in a function called twice", () => prints([
    "interface H { name: string; hp: number }",
    "const setup = () => ({ hero: { name: \"Kim\", hp: 10 }, gold: 5 });",
    "const heal = (h: H, n: number) => { h.hp += n; };",
    "const run = () => { const { hero } = setup(); let k = 0; while (k < 3) { heal(hero, 5); k++; } print(`${hero.hp}`); };",
    "program(() => { run(); run(); });",
  ].join("\n"), ["25", "25"]));
  it("refused out of a list written there", () => expect(messages([
    "interface H { name: string; hp: number }",
    "const make = (name: string): H => ({ name, hp: 10 });",
    "const heal = (h: H, n: number) => { h.hp += n; };",
    "program(() => { const [h, g] = [make(\"Kim\"), make(\"Lee\")]; let k = 0; while (k < 3) { heal(h, 5); k++; } print(`${h.hp} ${g.hp}`); });",
  ].join("\n"))[0]).toMatch(/^What h is was made when the script was built, .* Make it in the program by itself: const h = \{ … \};$/));
  it("and out of a record made outside", () => expect(messages([
    "interface H { name: string; hp: number }",
    "const S = { hero: { name: \"Kim\", hp: 10 }, gold: 5 };",
    "const heal = (h: H, n: number) => { h.hp += n; };",
    "program(() => { const { hero } = S; let k = 0; while (k < 3) { heal(hero, 5); k++; } print(`${hero.hp}`); });",
  ].join("\n"))[0]).toMatch(/^S was made when the script was built, .* Make S inside the program\.$/));
});

describe("what was made outside and has no name of its own, changed by a helper,", () => {
  it("is changed where the program comes by once", () => prints([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; };",
    "const T: Record<string, U> = { a: { hp: 1 }, b: { hp: 2 } };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "class Hero { hp = 10; } const H = new Hero();",
    "program(() => { let k = 0; k++; for (const u of Object.values(T)) heal(u); heal(M.get(\"a\")!); heal(H); print(`${T.a.hp} ${T.b.hp} ${M.get(\"a\")!.hp} ${H.hp}`); });",
  ].join("\n"), ["6 7 15 15"]));
  it("in a function called once too", () => prints([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "const begin = () => { heal(M.get(\"a\")!); print(\"go\"); };",
    "program(() => { begin(); print(`${M.get(\"a\")!.hp}`); });",
  ].join("\n"), ["go", "15"]));
  it("refused in a loop: in a Map", () => expect(messages([
    "const heal = (h: { hp: number }) => { h.hp += 5; return h; };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "program(() => { let k = 0; while (k < 3) { heal(M.get(\"a\")!); k++; } print(`${M.get(\"a\")!.hp}`); });",
  ].join("\n"))[0]).toMatch(/^M was made when the script was built, and a program cannot change it while the map is played: what heal\(\) does to it is done once, then, and not in the game\. Make M inside the program\.$/));
  it("an instance, in an if", () => expect(messages([
    "const heal = (h: { hp: number }) => { h.hp += 5; return h; };",
    "class Hero { hp = 10; } const H = new Hero();",
    "program(() => { let k = 0; if (k > 3) heal(H); print(`${H.hp}`); });",
  ].join("\n"))[0]).toMatch(/^H was made when the script was built/));
  it("the values of a table", () => expect(messages([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; return h; };",
    "const T: Record<string, U> = { a: { hp: 1 }, b: { hp: 2 } };",
    "program(() => { let k = 0; while (k < 2) { for (const u of Object.values(T)) heal(u); k++; } print(`${T.a.hp} ${T.b.hp}`); });",
  ].join("\n"))[0]).toMatch(/^T was made when the script was built/));
  it("what a function gives", () => expect(messages([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; };",
    "const H: U = { hp: 10 }; const get = () => H;",
    "program(() => { let k = 0; while (k < 2) { heal(get()); k++; } print(`${H.hp}`); });",
  ].join("\n"))[0]).toMatch(/^H was made when the script was built/));
  it("by a function a loop calls", () => expect(messages([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "const beat = () => { heal(M.get(\"a\")!); print(\"go\"); };",
    "program(() => { let k = 0; while (k < 2) { beat(); k++; } print(`${M.get(\"a\")!.hp}`); });",
  ].join("\n"))[0]).toMatch(/^M was made when the script was built/));
  it("by one that may not do it", () => expect(messages([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "const beat = (k: number) => { if (k > 3) heal(M.get(\"a\")!); print(\"go\"); };",
    "program(() => { let k = 0; beat(k); print(`${M.get(\"a\")!.hp}`); });",
  ].join("\n"))[0]).toMatch(/^M was made when the script was built/));
  // (A test the script knows leaves it out always or never: the change is made once, as in JavaScript.)
  it("not where a test the script knows says which", async () => expect(await three([
    "interface U { hp: number }",
    "const HARD = true;",
    "const heal = (h: U) => { h.hp += 5; };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "program(() => { let k = 0; k++; if (HARD) heal(M.get(\"a\")!); if (!HARD) heal(M.get(\"a\")!); print(`${M.get(\"a\")!.hp}`); });",
  ].join("\n"))).toEqual({ js: ["15"], sim: ["15"], map: ["15"], faults: [] }));
  it("where a test of the game may leave it out", () => expect(messages([
    "interface U { hp: number }",
    "const heal = (h: U) => { h.hp += 5; };",
    "const M = new Map([[\"a\", { hp: 10 }]]);",
    "program(() => { let k = 0; k++; if (k > 0) heal(M.get(\"a\")!); if (k > 5) heal(M.get(\"a\")!); print(`${M.get(\"a\")!.hp}`); });",
  ].join("\n"))[0]).toMatch(/^M was made when the script was built/));
  it("in time, where functions call one another twice each, twenty deep", () => {
    const chain = Array.from({ length: 20 }, (_, i) => `const f${i + 1} = (n: number) => { f${i}(n); f${i}(n); };`).join("\n");
    expect(messages(`interface U { hp: number }\nconst heal = (h: U, n: number) => { h.hp += n; };\nconst M = new Map([["a", { hp: 10 }]]);\nconst f0 = (n: number) => { heal(M.get("a")!, n); };\n${chain}\nprogram(() => { f20(1); print(\`\${M.get("a")!.hp}\`); });`)[0]).toMatch(/^M was made when the script was built/);
  }, 15000);
});

describe("what was made outside, asked for by one function before a helper changes it and after,", () => {
  it("refused", () => expect(messages("type F = { hp: number }; const T = { a: { hp: 9 } }; const heal = (f: F, n: number) => { f.hp += n; }; program(() => { const show = () => { print(`${T.a.hp}`); }; show(); heal(T.a, 2); show(); });")[0]).toMatch(/^T was made when the script was built, .* is done once, then, and not in the game\. Make T inside the program\.$/));
  it("a list of numbers, the function outside", () => expect(messages("const bump = (y: number[]) => { y[0] += 2; }; const xs = [1, 2]; const show = () => { print(`${xs[0]}`); }; program(() => { show(); bump(xs); show(); });")[0]).toMatch(/^xs was made when the script was built, .* is done once, then, and not in the game\. Make xs inside the program\.$/));
  it("by a method of its own", () => expect(messages("class B { hp = 9; get() { return this.hp; } heal(n: number) { this.hp += n; } } const b = new B(); program(() => { const show = () => { print(`${b.get()}`); }; show(); b.heal(2); show(); });")[0]).toMatch(/^b was made when the script was built, .* Make it inside the program: const b = new B\(\);$/));
  it("made inside, as the message says", () => prints("type F = { hp: number }; const heal = (f: F, n: number) => { f.hp += n; }; program(() => { const T = { a: { hp: 9 } }; const show = () => { print(`${T.a.hp}`); }; show(); heal(T.a, 2); show(); });", ["9", "11"]));
  it("right where each line is its own", () => prints("type F = { hp: number }; const T = { a: { hp: 9 } }; const heal = (f: F, n: number) => { f.hp += n; }; program(() => { print(`${T.a.hp}`); heal(T.a, 2); print(`${T.a.hp}`); });", ["9", "11"]));
  it("right where every call comes after", () => prints("type F = { hp: number }; const T = { a: { hp: 9 } }; const heal = (f: F, n: number) => { f.hp += n; }; program(() => { const show = () => { print(`${T.a.hp}`); }; heal(T.a, 2); show(); show(); });", ["11", "11"]));
  it("right where every call comes before", () => prints("type F = { hp: number }; const T = [{ hp: 9 }, { hp: 8 }]; const heal = (f: F, n: number) => { f.hp += n; }; const show = () => { for (const f of T) print(`${f.hp}`); }; program(() => { show(); show(); heal(T[0], 2); });", ["9", "8", "9", "8"]));
  it("right where the function reads another field", () => prints("type F = { hp: number }; const T = { a: { hp: 9 }, b: { hp: 4 } }; const heal = (f: F, n: number) => { f.hp += n; }; const show = () => { print(`${T.b.hp}`); }; program(() => { show(); heal(T.a, 2); show(); });", ["4", "4"]));
});

describe("what was made outside, changed by way of a parameter under a test or in a loop,", () => {
  it("refused under a test", () => expect(messages("const bump = (y: number[]) => { y[0] += 2; }; const a = [1, 2]; program(() => { let k = 0; const f = (y: number[]) => { if (k > 0) bump(y); }; f(a); print(`${a[0]}`); k++; });")[0]).toMatch(/^a was made when the script was built, .* is done once, then, and not in the game\. Make a inside the program\.$/));
  it("refused in a loop of the game", () => expect(messages("const bump = (y: number[]) => { y[0] += 2; }; const a = [1, 2]; program(() => { let k = 0; const f = (y: number[]) => { while (k < 2) { k++; bump(y); } }; f(a); print(`${a[0]}`); });")[0]).toMatch(/^a was made when the script was built, .* is done once, then, and not in the game\. Make a inside the program\.$/));
  it("refused by a field of what a call gives", () => expect(messages("type F = { hp: number }; const T = { a: { hp: 9 } }; const heal = (f: F, n: number) => { f.hp += n; }; const p = () => ({ z: T.a }); program(() => { let k = 0; if (k > 0) heal(p().z, 1); print(`${T.a.hp}`); k++; });")[0]).toMatch(/^T was made when the script was built/));
  it("refused for a Map, too", () => expect(messages("const m = new Map<string, number>([[\"a\", 1]]); const put = (q: Map<string, number>, n: number) => { q.set(\"a\", n); }; program(() => { let k = 0; const f = (q: Map<string, number>) => { if (k > 0) put(q, 5); }; f(m); print(`${m.get(\"a\")}`); k++; });")[0]).toMatch(/^m was made when the script was built, .* is done once, then, and not in the game\. Make m inside the program\.$/));
  it("right in a loop whose turns are known", () => prints("const bump = (y: number[]) => { y[0] += 2; }; const a = [1, 2]; const P = [1, 2, 3]; program(() => { const f = (y: number[]) => { for (const z of P) bump(y); }; f(a); print(`${a[0]}`); });", ["7"]));
  it("right in a loop that counts to a number", () => prints("const bump = (y: number[]) => { y[0] += 2; }; const a = [1, 2]; program(() => { const f = (y: number[]) => { for (let i = 0; i < 3; i++) bump(y); }; f(a); print(`${a[0]}`); });", ["7"]));
  it("right for a list made inside", () => prints("const bump = (y: number[]) => { y[0] += 2; }; program(() => { const a = [1, 2]; let k = 0; const f = (y: number[]) => { if (k > 0) bump(y); }; f(a); print(`${a[0]}`); k++; });", ["1"]));
});

describe("a forEach whose function writes a list,", () => {
  it("refused where it comes again, of a list made outside", () => expect(messages("const xs = [1, 2, 3]; program(() => { let k = 0; while (k < 2) { k++; xs.forEach((m, i) => { xs[i] = m + 1; }); } print(`${xs[0]} ${xs[2]}`); });")[0]).toMatch(/made|built/));
  it("comes again for a list made inside", () => prints("program(() => { const xs = [1, 2, 3]; for (let r = 0; r < 2; r++) xs.forEach((m, i) => { xs[i] = m + 1; }); print(`${xs[0]} ${xs[2]}`); });", ["3 5"]));
  it("is right once", () => prints("const xs = [1, 2, 3]; program(() => { xs.forEach((m, i) => { xs[i] = m + 1; }); print(`${xs[0]} ${xs[2]}`); });", ["2 4"]));
  it("between two calls of one function", () => prints("program(() => { const xs = [1, 2, 3]; const show = () => { print(`${xs[0]}`); }; show(); xs.forEach((m, i) => { xs[i] = m + 1; }); show(); });", ["1", "2"]));
});

describe("a let started from a record made outside that a helper changes,", () => {
  it("refused where the let is asked for after it", () => expect(messages("type F = { hp: number }; const fs: F[] = [{ hp: 5 }, { hp: 6 }]; const hurt = (f: F) => { f.hp -= 1; }; program(() => { let cur = fs[0]; hurt(fs[0]); print(`${cur.hp}`); cur = fs[1]; print(`${cur.hp}`); });")[0]).toMatch(/^fs was made when the script was built, .* is done once, then, and not in the game\. Make fs inside the program\.$/));
  it("refused where it is given the changed row later", () => expect(messages("type F = { hp: number }; const fs: F[] = [{ hp: 5 }, { hp: 6 }]; const hurt = (f: F) => { f.hp -= 1; }; program(() => { let cur = fs[0]; hurt(fs[1]); print(`${cur.hp}`); cur = fs[1]; print(`${cur.hp}`); });")[0]).toMatch(/^fs was made when the script was built, .* is done once, then, and not in the game\. Make fs inside the program\.$/));
  it("made inside, as the message says", () => prints("type F = { hp: number }; const hurt = (f: F) => { f.hp -= 1; }; program(() => { const fs: F[] = [{ hp: 5 }, { hp: 6 }]; let cur = fs[0]; hurt(fs[0]); print(`${cur.hp}`); cur = fs[1]; print(`${cur.hp}`); });", ["4", "6"]));
  it("right where it is changed first", () => prints("type F = { hp: number }; const fs: F[] = [{ hp: 5 }, { hp: 6 }]; const hurt = (f: F) => { f.hp -= 1; }; program(() => { hurt(fs[0]); let cur = fs[0]; print(`${cur.hp}`); cur = fs[1]; print(`${cur.hp}`); });", ["4", "6"]));
  it("right where it has another by then", () => prints("type F = { hp: number }; const fs: F[] = [{ hp: 5 }, { hp: 6 }]; const hurt = (f: F) => { f.hp -= 1; }; program(() => { let cur = fs[0]; print(`${cur.hp}`); cur = fs[1]; hurt(fs[0]); print(`${cur.hp} ${fs[0].hp}`); });", ["5", "6 4"]));
  it("right for a const", () => prints("type F = { hp: number }; const fs: F[] = [{ hp: 5 }, { hp: 6 }]; const hurt = (f: F) => { f.hp -= 1; }; program(() => { const cur = fs[0]; hurt(fs[0]); print(`${cur.hp}`); });", ["4"]));
});

describe("a function kept in a table or a Map, that changes what it is given,", () => {
  it("does so where the program comes by once", () => prints([
    "interface H { hp: number }",
    "const ACT = { heal: (h: H) => { h.hp += 5; } };",
    "program(() => { const m: H = { hp: 1 }; ACT.heal(m); print(`${m.hp}`); });",
  ].join("\n"), ["6"]));
  it("and may be asked as often as wanted", () => prints([
    "interface H { hp: number }",
    "const SAY = new Map<string, (h: H) => string>([[\"heal\", (h) => `${h.hp}`]]);",
    "program(() => { const m: H = { hp: 1 }; let k = 0; while (k < 2) { print(SAY.get(\"heal\")!(m)); k++; } });",
  ].join("\n"), ["1", "1"]));
  it("refused in an if, out of a Map", () => expect(messages([
    "interface H { hp: number }",
    "const SK = new Map<string, (h: H) => void>([[\"heal\", (h) => { h.hp += 5; }]]);",
    "program(() => { const m: H = { hp: 1 }; let k = 0; if (k > 3) SK.get(\"heal\")!(m); print(`${m.hp}`); });",
  ].join("\n"))[0]).toMatch(/^What m is was made when the script was built, .* Give the function a name of its own, const act = \(…\) => \{ … \};, and call that\.$/));
  it("and in a loop, out of a list", () => expect(messages([
    "interface H { hp: number }",
    "const ACT: ((h: H) => void)[] = [(h) => { h.hp += 5; }, (h) => { h.hp *= 2; }];",
    "program(() => { const m: H = { hp: 1 }; let k = 0; while (k < 2) { ACT[0](m); k++; } print(`${m.hp}`); });",
  ].join("\n"))[0]).toMatch(/^What m is was made when the script was built, .* what ACT\[0\]\(\) does to it/));
});

describe("a list made outside, its rows changed in a loop by a helper", () => {
  it("by a number", () => prints([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const ms: M[] = [{ hp: 3 }, { hp: 8 }];",
    "program(() => { for (const m of ms) heal(m, 2); print(ms.map((m) => m.hp).join()); });",
  ].join("\n"), ["5,10"]));
  it("by what the row itself has", () => prints([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const ms: M[] = [{ hp: 3 }, { hp: 8 }];",
    "program(() => { for (const m of ms) heal(m, m.hp); print(ms.map((m) => m.hp).join()); });",
  ].join("\n"), ["6,16"]));
  it("in a forEach", () => prints([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const ms: M[] = [{ hp: 3 }, { hp: 8 }];",
    "program(() => { ms.forEach((m) => heal(m, ms[0].hp)); print(ms.map((m) => m.hp).join()); });",
  ].join("\n"), ["6,14"]));
  it("or in lines, by what the others have by then", () => prints([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const ms: M[] = [{ hp: 3 }, { hp: 8 }];",
    "program(() => { print(`${ms[0].hp}`); heal(ms[0], ms[1].hp); print(`${ms[0].hp}`); heal(ms[1], ms[0].hp); print(`${ms[0].hp} ${ms[1].hp}`); });",
  ].join("\n"), ["3", "11", "11 19"]));
  it("by what another has by then, the list made in the program", () => prints([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "program(() => { const ms: M[] = [{ hp: 3 }, { hp: 8 }]; for (const m of ms) heal(m, ms[0].hp); print(ms.map((m) => m.hp).join()); });",
  ].join("\n"), ["6,14"]));
  it("refused where the list is made outside", () => expect(messages([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const ms: M[] = [{ hp: 3 }, { hp: 8 }];",
    "program(() => { for (const m of ms) heal(m, ms[0].hp); print(ms.map((m) => m.hp).join()); });",
  ].join("\n"))[0]).toMatch(/^ms was made when the script was built, .* Make ms inside the program\.$/));
  it("under another name", () => expect(messages([
    "interface M { hp: number }",
    "const heal = (m: M, n: number) => { m.hp += n; };",
    "const ms: M[] = [{ hp: 3 }, { hp: 8 }];",
    "const top = () => Math.max(...ms.map((m) => m.hp));",
    "program(() => { const l = ms; for (const m of l) heal(m, top()); for (let i = 0; i < 2; i++) heal(l[i], top()); print(ms.map((m) => m.hp).join()); });",
  ].join("\n"))[0]).toMatch(/^ms was made when the script was built/));
  it("or a record by what it has itself", () => expect(messages([
    "interface M { hp: number; best: number }",
    "const note = (m: M, n: number) => { m.best = n; m.hp += n; };",
    "const H: M = { hp: 3, best: 0 };",
    "program(() => { for (const n of [1, 2, 3]) note(H, H.hp + n); print(`${H.hp} ${H.best}`); });",
  ].join("\n"))[0]).toMatch(/^H was made when the script was built/));
});
