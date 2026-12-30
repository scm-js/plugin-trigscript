/** `const doors = [{ … }]` in a program, changed through a name for one of its records: the program's list, as one changed in place is. */
import { describe, expect, it } from "vitest";
import { agree, messages, three } from "./allThree";

const DOORS = "const doors = [{ id: 1, open: false }, { id: 2, open: false }];";
const SAY = "print(`${doors[0].open} ${doors[1].open}`);";

const prints = async (src: string, want: string[]) => expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });

describe("a const list, or record, changed through another name", () => {
  it("a for…of's, find()'s, a const row's, a callback's", async () => {
    await agree(`${DOORS} for (const d of doors) if (d.id === 2) d.open = true; ${SAY}`, ["false true"]);
    await agree(`${DOORS} const d = doors.find((x) => x.id === 2); if (d) d.open = true; ${SAY}`, ["false true"]);
    await agree(`${DOORS} const d = doors[1]; d.open = true; doors.forEach((x) => { if (x.id === 1) x.open = true; }); ${SAY}`, ["true true"]);
  });
  it("a let that goes from row to row, one handed to a function, a record in a record", async () => {
    await agree("const rows = [{ n: 1 }, { n: 2 }]; let cur = rows[0]; cur.n = 5; cur = rows[1]; cur.n = 6; print(`${rows[0].n} ${rows[1].n}`);", ["5 6"]);
    await agree(`${DOORS} for (const d of doors) if (d.id === 2) open(d); ${SAY}`, ["false true"], "function open(d: { open: boolean }) { d.open = true; }");
    await agree("const doors = [{ id: 1, at: { x: 1 } }, { id: 2, at: { x: 2 } }]; for (const d of doors) { const p = d.at; p.x += 10; } print(`${doors[1].at.x} ${doors[0].at.x}`);", ["12 11"]);
  });
  it("a second name for a record, and rows of rows", async () => {
    await agree("const a = { n: 1 }; const t = a; t.n = 5; print(`${a.n}`);", ["5"]);
    await agree("const g = [[1, 2], [3, 4]]; for (const row of g) row[0] = 9; const r = g[1]; r[1] = 7; print(`${g[0][0]} ${g[1][1]}`);", ["9 7"]);
  });
});

describe("a list or a Map made outside the program", () => {
  const next = "const queue = [1, 2, 3];\nconst next = () => queue.shift() ?? 0;";
  it("changed by a function a loop calls is refused, with where the two belong", () => {
    expect(messages(`${next}\nprogram(async () => { for (let i = 0; i < 3; i++) { print(\`\${next()}\`); await nextFrame(); } });`)).toEqual([
      "queue was made when the script was built, and a program cannot change it while the map is played: what next() does to it is done once, then, and not in the game. Make the list and next() inside the program: const queue = [1, 2, 3];",
    ]);
    expect(messages('const lines: string[] = [];\nfunction log(s: string) { lines.push(s); }\nprogram(() => { let n = 0; while (n < 3) { log("wave"); n++; } print(`${lines.length}`); });')).toEqual([expect.stringMatching(/ what log\(\) does to it is done once, .* const lines: string\[\] = \[\];$/)]);
    expect(messages("class Bag { items: number[] = []; add(n: number) { this.items.push(n); } }\nconst bag = new Bag();\nprogram(() => { let k = 0; k++; if (k === 9) bag.add(3); print(`${bag.items.length}`); });")).toEqual([expect.stringMatching(/ what bag\.add\(\) does to it .* Make bag inside the program: const bag = new Bag\(\);$/)]);
  });
  it("runs in the game when the script does as it is told", async () => {
    await agree(`${next.replace("\n", " ")} for (let i = 0; i < 3; i++) { print(\`\${next()}\`); await nextFrame(); }`, ["1", "2", "3"]);
    await agree('const LOG: string[] = []; LOG.push("a"); print(LOG[0]);', ["a"]);
  });
  it("is named with the type it is declared with", () => {
    expect(messages('const LOG: string[] = [];\nprogram(() => { LOG.push("a"); print(LOG[0]); });')).toEqual([expect.stringMatching(/Make the list inside the program: const LOG: string\[\] = \[\];$/)]);
  });
  it("is let be where it is asked before it is filled, and worked out once", async () => {
    await agree("let k = 0; while (k < 3) { print(`${square(3)}`); k++; }", ["9", "9", "9"], "const known = new Map<number, number>();\nconst square = (n: number): number => { const hit = known.get(n); if (hit !== undefined) return hit; const v = n * n; known.set(n, v); return v; };");
    await agree("print(`${next()} ${next()}`);", ["1 2"], next);
  });
  it("gives one value where the place is reached once at most", async () => {
    await agree('try { const c = DECK.pop()!; print(`${c}`); } catch { print("e"); }', ["2"], "const DECK = [1, 2];");
    await agree('let k = 0; switch (k) { case 0: print(D.pop()!); break; default: print("d"); }', ["y"], 'const D = ["x", "y"];');
    await agree("let k = 0; if (k === 0) for (const x of T.reverse()) print(`${x}`);", ["2", "1", "3"], "const T = [3, 1, 2];");
    expect(messages("const T = [3, 1, 2];\nprogram(() => { let k = 0; if (k === 1) for (const x of T.reverse()) print(`${x}`); print(`${T[0]}`); });")).toEqual([expect.stringMatching(/^T was made when the script was built/)]);
  });
});

describe("a const list of the program's, only put in order", () => {
  it("is the program's own", async () => {
    await agree("const L = [3, 1, 2]; L.sort((a, b) => a - b); print(`${L[0]}`);", ["1"]);
    await agree("const L = [3, 1, 2]; L.reverse(); print(`${L[0]}`);", ["2"]);
  });
});

describe("a function that changes a list worked out when the script is built", () => {
  it("one it made, through an instance it made", () => prints("class Dialog { lines: { who: string; say: string }[] = []; line(who: string, say: string) { this.lines.push({ who, say }); return this; } } const boss = () => { const d = new Dialog(); d.line(\"Boss\", \"You die\"); d.line(\"Boss\", \"Now\"); return d.lines; }; program(async () => { let i = 0; while (i < 2) { for (const l of boss()) print(`${l.who}: ${l.say}`); i++; await nextFrame(); } });", ["Boss: You die", "Boss: Now", "Boss: You die", "Boss: Now"]));
  it("through a function of its own, under an if", () => prints("const wave = (n: number) => { const out: number[] = []; const put = (k: number, c: number) => { while (c-- > 0) out.push(k); }; put(1, n); put(2, n); return out; }; program(() => { let k = 0; k++; if (k > 0) { print(wave(1).join(\" \")); } else { print(wave(2).join(\" \")); } });", ["1 2"]));
  it("through a method in a loop", () => prints("class Line { t: string[] = []; add(s: string) { this.t.push(s); return this; } get() { return this.t.join(\"\"); } } const banner = (s: string) => { const l = new Line(); l.add(\"***\"); l.add(s); l.add(\"***\"); return l.get(); }; program(async () => { let i = 0; while (i < 2) { print(banner(\"hi\")); i++; await nextFrame(); } });", ["***hi***", "***hi***"]));
  it("through one that calls itself", () => prints("const perms = (n: number) => { const out: string[] = []; const go = (s: string) => { if (s.length === n) { out.push(s); return; } for (const c of \"ab\") go(s + c); }; go(\"\"); return out; }; program(() => { let i = 0; while (i < 2) { print(perms(2).join(\" \")); i++; } });", ["aa ab ba bb", "aa ab ba bb"]));
  it("a Map it made", () => prints("const fib = (n: number) => { const memo = new Map<number, number>(); const f = (k: number): number => { if (k < 2) return k; const h = memo.get(k); if (h !== undefined) return h; const v = f(k - 1) + f(k - 2); memo.set(k, v); return v; }; return f(n); }; program(() => { let i = 0; while (i < 2) { print(`${fib(10)}`); i++; } });", ["55", "55"]));
  it("an instance given on", () => prints("class Bag { items: number[] = []; add(n: number) { this.items.push(n); return this; } } const fill = (b: Bag, n: number) => { b.add(n); b.add(n + 1); return b; }; const three = () => fill(new Bag(), 3).items.join(\" \"); program(() => { let i = 0; while (i < 2) { print(three()); i++; } });", ["3 4", "3 4"]));
  it("one it made, in an event", () => expect(messages("const wave = (n: number) => { const out: number[] = []; const put = (k: number, c: number) => { while (c-- > 0) out.push(k); }; put(1, n); put(2, n); return out; }; on.killed(() => { print(wave(1).join(\" \")); });")).toEqual([]));
  it("one outside that it only notes something in", () => prints("const warnings: string[] = []; const cost = (n: number) => { if (n > 100) warnings.push(`too dear ${n}`); return Math.min(n, 100); }; program(async () => { let gold = 500; while (gold > 200) { gold -= cost(140); print(`${gold}`); await nextFrame(); } });", ["400", "300", "200"]));
  it("the same in a task", () => prints("const names: string[] = []; const reg = (s: string) => { names.push(s); return s.toUpperCase(); }; program(async () => { const intro = async () => { print(reg(\"a\")); await nextFrame(); print(reg(\"b\")); }; await intro(); });", ["A", "B"]));
  it("a cache searched with a loop", () => prints("const reg: { n: string; id: number }[] = []; const idOf = (s: string) => { for (const r of reg) if (r.n === s) return r.id; reg.push({ n: s, id: reg.length + 1 }); return reg.length; }; program(() => { let i = 0; while (i < 3) { print(`${idOf(\"a\")} ${idOf(\"b\")}`); i++; } });", ["1 2", "1 2", "1 2"]));
  it("a cache searched by its places", () => prints("const reg: string[] = []; const idOf = (s: string) => { for (let i = 0; i < reg.length; i++) if (reg[i] === s) return i; reg.push(s); return reg.length - 1; }; program(() => { let i = 0; while (i < 3) { print(`${idOf(\"a\")} ${idOf(\"b\")}`); i++; } });", ["0 1", "0 1", "0 1"]));
  it("a cache searched with filter() and some()", () => prints("const reg: { n: string; id: number }[] = []; const idOf = (s: string) => { const h = reg.filter((r) => r.n === s)[0]; if (h) return h.id; reg.push({ n: s, id: reg.length + 1 }); return reg.length; }; const seen: string[] = []; const len = (s: string) => { if (!seen.some((x) => x === s)) seen.push(s); return s.length; }; program(() => { let i = 0; while (i < 3) { print(`${idOf(\"a\")} ${idOf(\"b\")} ${len(\"abc\")}`); i++; } });", ["1 2 3", "1 2 3", "1 2 3"]));
  it("is refused where the second time would give another", () => { for (const src of ["const names: string[] = []; const log = (s: string) => { names.push(s); return names.length; }; program(() => { let i = 0; while (i < 2) { print(`${log(\"a\")}`); i++; } });", "class Bag { items: number[] = []; add(n: number) { this.items.push(n); return this.items.length; } } const bag = new Bag(); program(() => { let i = 0; while (i < 2) { print(`${bag.add(3)}`); i++; } });", "const reg: string[] = []; const add = (s: string) => { reg.push(s); return reg.length - 1; }; program(() => { let i = 0; i++; if (i > 0) { print(`${add(\"a\")}`); } else { print(`${add(\"b\")}`); } });", "const seen: string[] = []; const note = (s: string) => { seen.push(s); return s.length; }; program(() => { let i = 0; while (i < 2) { print(`${note(\"a\")}`); i++; } print(`${seen.length}`); });", "const xs: number[] = []; const total = (n: number) => { xs.push(n); let s = 0; for (const x of xs) s += x; return s; }; program(() => { let i = 0; while (i < 3) { print(`${total(2)}`); i++; } });", "const reg: string[] = []; const add = (s: string) => { reg.push(s); return reg.length - 1; }; program(() => { let i = 0; if (i > 0) { print(`${add(\"a\")}`); } else { print(`${add(\"b\")}`); } });", "const hits = new Map<string, number>(); const count = (s: string) => { hits.set(s, (hits.get(s) ?? 0) + 1); return hits.size; }; const all: number[] = []; const put = (n: number) => { all.push(n); }; const wave = () => { const own: number[] = []; own.push(1); put(own[0]); return own.length + all.length; }; program(() => { let i = 0; while (i < 2) { print(`${wave()}`); i++; } });"]) expect(messages(src)[0]).toMatch(/^\w+ was made when the script was built, and a program cannot change it while the map is played: /); });
});

describe("a list put in order under a second name", () => {
  it("is refused, the first being the script's", () => { expect(messages("const SRC = [3, 1, 2]; program(() => { const ys = SRC; ys.sort((a, b) => a - b); print(ys.join(\" \")); print(SRC.join(\" \")); });")).toEqual(["ys is another name for SRC, which was made when the script was built and stays as it is: a program can only sort a copy. Make one: const ys = [...SRC];"]); expect(messages("const G = { xs: [3, 1, 2] }; program(() => { const xs = G.xs; xs.sort((a, b) => a - b); print(`${xs.join(\" \")} ${G.xs.join(\" \")}`); });")[0]).toMatch(/Make one: const xs = \[\.\.\.G\.xs\];$/); });
  it("sorts the copy it says to make", () => prints("const SRC = [3, 1, 2]; program(() => { const ys = [...SRC]; ys.sort((a, b) => a - b); print(ys.join(\" \")); print(SRC.join(\" \")); });", ["1 2 3", "3 1 2"]));
});
