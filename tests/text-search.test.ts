/**
 * Texts looked into — searched, compared, taken apart — in every pairing of what each of the two can be: known when
 * the map is built, one of a few known ones, or made while the game runs. Each script goes three ways: JavaScript, the
 * simulator, and the map of our own walked as the game walks it (`ownWalk.ts`), which must all print the same.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { emitOwn } from "../compiler/backend/own";
import { simulatePrograms } from "../compiler/simulateIr";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();

/** What the scripts below read that is known only in the game: 15, 1, 2, 99 and an empty text. */
const PRE = `let n = 0; while (n < 12) n += 5; let one = 0; while (one < 1) one += 1; let two = 0; while (two < 2) two += 1; let far = 90; while (far < 99) far += 1;
const none = String(n).slice(0, 0);
function same(s: string): string { return none + s; }`;

const compile = (body: string) => {
  const r = compileScript(ts, { "main.ts": `program(() => {\n${PRE}\n${body}\n});\n` }, NAMES, { lib: LIB, own: OWN });
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  return r;
};

/** A body's lines, the same from JavaScript, the simulator and the map walked. */
function same(body: string): string[] {
  const r = compile(body);
  const js: string[] = [];
  new Function("print", ts.transpileModule(`${PRE}\n${body}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)((s: string) => js.push(s));
  const sim = simulatePrograms(r.ir, 1, { strings: r.strings });
  expect(sim.faults).toEqual([]);
  expect(sim.events.filter((e) => e.text !== undefined).map((e) => e.text)).toEqual(js);
  const out = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(out)) throw new Error(out.refused);
  expect(walkBuiltMap(out.chk, out.stats.players, out.stats.entries, 1).printed.map((p) => p.text)).toEqual(js);
  return js;
}

const q = (s: string) => JSON.stringify(s);
/** A text in each way a program has one: what to write before it is used, and how it is read. */
const FORMS: Record<string, (text: string, other: string, v: string) => [string, string]> = {
  "known": (t) => ["", `(${q(t)} as string)`],
  "one of two by a test": (t, o) => ["", `((n > 10 ? ${q(t)} : ${q(o)}) as string)`],
  "a variable of known texts": (t, o, v) => [`let ${v}: string = ${q(o)}; if (n > 10) ${v} = ${q(t)};`, v],
  "read from a list of many": (t, o, v) => [`const ${v} = [${[...Array.from({ length: 15 }, (_, i) => o + "z".repeat(i)), t, ...Array.from({ length: 6 }, (_, i) => `${i}`)].map(q).join(", ")}];`, `${v}[n]`],
  "a made variable": (t, _, v) => [`let ${v} = ${q(t)}; ${v} += none;`, v],
  "made where it is read": (t, _, v) => [`const ${v} = ${q(`<${t}>`)} + none;`, `${v}.slice(1, ${v}.length - 1)`],
  "a function's": (t) => ["", `same(${q(t)})`],
};

/** Texts and what is looked for in them: there twice, Korean, nothing, longer than the text, nothing in nothing, not there. */
const PAIRS: [string, string][] = [["abcabc", "c"], ["가나다가나", "가나"], ["x한y", ""], ["ab", "abcd"], ["", ""], ["banana", "ana"], ["0123", "가"]];

/** What is asked of the two, printed on a line. */
const looks = (a: string, b: string) => "print(`" + [
  `${a}.indexOf(${b})`, `${a}.indexOf(${b}, 1)`, `${a}.indexOf(${b}, two)`, `${a}.indexOf(${b}, far)`, `${a}.indexOf(${b}, one - two)`,
  `${a}.includes(${b})`, `${a}.startsWith(${b})`, `${a}.endsWith(${b})`, `${a} === ${b}`, `${a} !== ${b}`, `${a} < ${b}`, `${a} >= ${b}`, `${a}.length`,
].map((e) => `\${${e}}`).join(" ") + "`);";
/** What takes a text apart at the other: the compiler's own functions, over copies of the two. */
const apart = (a: string, b: string, v: string) => `print(\`\${${a}.lastIndexOf(${b})} [\${${a}.replace(${b}, "-")}] [\${${a}.replaceAll(${b}, "+")}]\`);
const parts${v} = ${a}.split(${b}); print(\`\${parts${v}.length} \${parts${v}.join("|")}\`);`;

describe("a text looked for in another, each of them known, chosen or made", () => {
  // (A script for each way the text searched is kept and each pair, what is looked for in every way.)
  const script = (f: string, finds: string[], [text, find]: [string, string], ask: (a: string, b: string, v: string) => string) => {
    const [before, a] = FORMS[f](text, "xyz", "a");
    return [before, ...finds.flatMap((g, j) => { const [first, b] = FORMS[g](find, "yz", `b${j}`); return [first, ask(a, b, `${j}`)]; })].join("\n");
  };
  for (const f of ["known", "one of two by a test", "read from a list of many", "a made variable", "made where it is read"]) {
    for (const pair of PAIRS) it(`${f}: searched and compared, ${q(pair[1])} in ${q(pair[0])}`, () => { same(script(f, Object.keys(FORMS), pair, looks)); });
  }
  for (const f of ["known", "read from a list of many", "a made variable"]) {
    for (const pair of PAIRS.slice(0, 5)) it(`${f}: replaced in and split, ${q(pair[1])} in ${q(pair[0])}`, () => { same(script(f, ["known", "one of two by a test", "made where it is read"], pair, apart)); });
  }
});

describe("a character of a text", () => {
  for (const f of Object.keys(FORMS)) {
    it(`${f}: at a place known, a value's, two values' and one found in another text`, () => {
      same(["abcabc", "한글ab", "z"].flatMap((text, i) => {
        const [before, a] = FORMS[f](text, "xyz", `a${i}`);
        return [before, ...["1", "one", "one * two", "far", `"xab".indexOf(same("b"))`].map((p) => `print(\`[\${${a}.charAt(${p})}] \${${p} < ${a}.length ? ${a}.charCodeAt(${p}) : -1} \${${p} < ${a}.length ? ${a}[${p}] : "none"}\`);`)];
      }).join("\n"));
    });
  }
});

describe("a search in a text", () => {
  it("a character's place in a known text, from a loop's test, a function, a call's argument and inside another search", () => {
    expect(same(`
      const abc = "ABCDEFGH"; let s = "xCAB한"; s += "!"; let sum = 0;
      for (const ch of s) sum = sum * 10 + abc.indexOf(ch) + 1;
      print(\`\${sum}\`);
      function hex(c: string) { return "0123456789abcdef".indexOf(c); }
      function add(t: string, k: number) { return t.length + k; }
      const colour = "f" + String(n - 8);
      print(\`\${hex(colour[0]) * 16 + hex(colour[1])} \${add(s, "가나C".indexOf(s[1]))}\`);
      let i = 1; while (abc.includes(s[i])) i++;
      let j = 0; do j++; while ("CAB".includes(s[j]));
      print(\`\${i} \${j} \${s.indexOf("!", s.indexOf("B") + 1)} \${"abcabc".indexOf("b", "abcabc".indexOf("b", one) + 1)}\`);`)).toEqual(["31200", "247 8", "4 4 5 4"]);
  });

  it("asks a test that calls a function once, however many texts it chooses between", () => {
    expect(same('let q = 0; function f() { q += one; return q; } print(`${(f() > 1 ? "a" : n > 30 ? "b" : "xc").indexOf("c")} ${q}`);')).toEqual(["1 1"]);
  });

  it("of texts known when built is a table still, with none of the run time's functions", () => {
    const own = emitOwn(compile('print(`${"abcabc".indexOf("c", two)} ${(n > 10 ? "Medic" : "Marine").indexOf("i", one)}`); if ((n > 10 ? "Medic" : "Marine").includes("ed")) print("y");'));
    if (typeof own === "string") throw new Error(own);
    // (`none` and `same` make texts, which the program would do without: only what searches is looked for.)
    expect((own.programs[0].functions ?? []).map((f) => f.id).filter((id) => /find|prefix|order|code/.test(id))).toEqual([]);
  });
});

describe("the order things are done in, about a text looked into", () => {
  /** Calls that count (`p`), look into a text themselves, make one, or change the text looked into. */
  const CALLS = `const D = "0123456789"; let s = "4271x"; s += none; let t = "ab"; t += none; let p = 0;
    const L = ["a", "ab", "b한", "cab"]; const E = ["ab", "ab", "ab"];
    function next(): number { p += 1; return p; }
    function look(k: number): number { let u = "qab"; u += none; p += 1; return u.indexOf("b") - 2 + k; }
    function tag(x: string): string { p += 1; return x + none; }
    function has(x: string): boolean { p += 1; return x.length > 1; }
    function grow(): number { t += "c"; return t.length; }
    function add(a: number, b: number): number { return a * 100 + b; }`;
  const says = (...values: string[]) => "print(`" + values.map((v) => `\${${v}}`).join(" ") + "`);";
  const ordered = (name: string, body: string, lines: string[]) => it(name, () => { expect(same(`${CALLS}\n${body}`)).toEqual(lines); });

  ordered("a place, and where a search starts, from a call that looks into a text itself",
    says("s.charCodeAt(look(1))", "s.indexOf('1', look(2))", "D.indexOf('7', look(0))", "L[look(1)].indexOf('b', look(0))", "tag('xaba').indexOf(tag('a'), look(2))", "s.slice(look(1), look(3))", "s[look(2)]", "p"),
    ["50 3 7 1 3 27 7 11"]);
  ordered("what stands before a search is done before it",
    says("next() * 100 + D.indexOf(s[p])", "add(next(), D.indexOf(s[p]))", "next() * 100 + D.indexOf(s[next()])", "p") + says("next()", "s.slice(next() - 4)", "s.charAt(next() - 5)", "p", "p + D.indexOf(tag('7')) + p"),
    ["102 207 299 4", "5 71x 7 7 22"]);
  ordered("a text a call changes, read before the call and after it",
    says("t.indexOf('c')", "grow()", "t.indexOf('c')", "t.length * 10 + grow() + t.length") + says("t", "grow()", "t"),
    ["-1 3 2 38", "abcc 5 abccc"]);
  ordered("a search, or a call that gives a text, on a side that is not taken",
    `if (n > 30 && D.indexOf(tag("4")) > 0) print("no"); if (n > 10 || has(tag("a"))) print(\`\${p}\`);`
    + says("n > 30 ? D.indexOf(s[next()]) : 7", "p", "n > 10 ? D.indexOf(s[next()]) : D.indexOf(tag('1'))", "p", "n > 30 && has(s.slice(next()))", "n > 10 && has(s.slice(next()))", "p")
    + says("(n > 30 ? tag('a') : 'none')", "(n > 30 ? s.slice(next()) : s.slice(1, 3))", "(n > 30 ? L[next()] : L[1]).indexOf('b')", "n > 30 ? s.replace('4', tag('9')) : 'no'", "p"),
    ["0", "7 0 2 1 false true 3", "none 27 1 no 3"]);
  ordered("a choice of more than two texts by a call, asked once and only where it is taken",
    says("L[next()].indexOf('b')", "L[next()].length", "n > 30 ? L[next()].length : 0", "p", "next() * 10 + L[p].length"),
    ["1 2 0 2 33"]);
  ordered("a list whose texts are all the same still works out its place",
    says("E[next()].indexOf('b')", "p", "E[next() - 1].length", "p", "E[next() - 2].includes('a')", "p"),
    ["1 1 2 2 true 3"]);
  ordered("in a loop's test, worked out again every turn",
    `let i = 0; while (i < 9 && s[i + 1] !== "x") i++; let j = 0; while (D.includes(s[j + 1])) { j++; if (j > 9) break; }
    while (D.indexOf(s[next()]) >= 0) { if (p > 9) break; } let k = 0; do k++; while (k < 9 && s.slice(k + 1, k + 2) !== "x"); print(\`\${i} \${j} \${p} \${k}\`);`,
    ["3 3 4 3"]);

  ordered("a list's text taken off, to the right of a reading of it and on a side that is not taken",
    `const ns = ["a" + none, "bb" + none, "c" + none, "d" + none]; if (n > 30 && ns.pop() === "d") print("no");`
    + says("ns.length", "ns.at(-1)", "ns.pop()", "ns.length * 10 + (ns.shift() ?? '').length", "ns.length", "n > 30 ? ns.pop() : 'x'", "ns.at(next() - 2)") + says("ns.pop() ?? 'z'", "ns.shift() ?? 'z'", "ns.shift() ?? 'z'", "ns.length"),
    ["4 d d 31 2 x c", "c bb z 0"]);

  it("a known text sliced from a call's place is not taken for one sliced from the start", () => {
    expect(same(`${CALLS} print(\`\${"abcdef".slice(look(2), 4)}|\${"abcdef".slice(next()).length} \${E[next() - 3 + one].slice(look(1), 2).length}\`);`)).toEqual(["cd|4 1"]);
  });
});

describe("a text in a loop's test, worked out again every turn", () => {
  const loops = (name: string, body: string, lines: string[]) => it(name, () => { expect(same(`let k = 0; let s = "a,b,c,d"; s += none; const ns = ["a" + none, "b" + none, "c" + none, "c" + none];\n${body}`)).toEqual(lines); });
  loops("s.at(-1), the number written out", `while (s.at(-1) !== "b") s = s.slice(0, -1); print(\`\${s} \${s.at(-1)} \${s.at(-3)} [\${s.at(-9) ?? "none"}]\`);`, ["a,b b a [none]"]);
  loops("the pieces of a text its body cuts", `while (s.split(",").length > 2) { s = s.slice(2); k++; } print(\`\${s} \${k}\`); do { s += ",e"; k++; } while (s.split(",")[k - 1] !== "e"); print(\`\${s} \${k}\`);`, ["c,d 2", "c,d,e 3"]);
  loops("the pieces of a text a function cuts, and of one nothing changes", `function cut() { s = s.slice(2); } while (s.split(",")[0] !== "c") cut(); print(s); while (s.split(",")[k + 1] !== "d") k++; for (let i = 0; i < s.split(",").length; i++) k += 10; print(\`\${k}\`);`, ["c,d", "20"]);
  loops("a text taken off a list, and its last one", `while (ns.at(-1) === "c") { ns.pop(); k++; } print(\`\${k} \${ns.length}\`); while (ns.pop() !== "a") k++; print(\`\${k} \${ns.length}\`); ns.push("x"); ns.push("y"); for (; (ns.shift() ?? "z") !== "z";) k++; print(\`\${k}\`);`, ["2 2", "3 0", "5"]);
  it("a method of the pieces is refused where the text changes, and says what to write", () => {
    const r = compileScript(ts, { "main.ts": `program(() => {\n${PRE}\nlet s = "a,b"; s += none; while (s.split(",").some((x) => x === "b")) s = s.slice(0, -1);\n});\n` }, NAMES, { lib: LIB, own: OWN });
    expect(r.diagnostics.map((d) => d.message).join("\n")).toContain("make it in the loop's body (or before the loop) into a variable");
  });
});

describe("a text read in a function that calls itself", () => {
  const SCRIPT = `let s = "((7)3)"; s += none; let k = 0; let g = 0; function next(): number { g += 1; return g; }`;
  const recursive = (name: string, body: string, lines: string[]) => it(name, () => { expect(same(`${SCRIPT}\n${body}`)).toEqual(lines); });
  recursive("a parser that reads a character and goes on", `function sum(): number { if (s[k++] !== "(") return s.charCodeAt(k - 1) - 48; let t = 0; while (s[k] !== ")") t += sum(); k++; return t; } print(\`\${sum()}\`);`, ["10"]);
  recursive("the depth of the parentheses", `function depth(): number { let d = 0; while (k < s.length) { if (s[k++] === "(") { const e = depth() + 1; if (e > d) d = e; } else if (s[k - 1] === ")") return d; } return d; } print(\`\${depth()}\`);`, ["2"]);
  recursive("a character, a slice and one from the end at a place that counts", `function walk(d: number): void { if (d <= 0) return; print(\`\${s[next()]} \${s.slice(next())} \${s.at(-next()) ?? "x"} \${s.substring(next(), d)}\`); walk(d - 1); } walk(2);`, ["( 7)3) ) 7)", ")  x (7)3)"]);
  recursive("beside the call: what stands to its left is read as it was", `function f(d: number): number { if (d <= 0) return 0; print(\`\${s[k++]}\${k} \${f(d - 1)} \${s[k++] + s.slice(k, k + f(d - 1))}\`); return k; } f(2);`, ["(2 0 7", "35 0 )", "(1 3 )3)"]);
  recursive("the call on one side of a choice of texts", `function f(d: number): number { g += 1; if (d <= 0) return 0; print(d > 1 ? \`x\${f(d - 1)}\` : "end"); return d; } f(3); print(\`\${g}\`);`, ["end", "x1", "x2", "3"]);
  recursive("a known text the call changes", `let w = "ab"; if (n > 10) w = "cd"; function f(d: number): number { if (d <= 0) return 0; if (d > 1) w = "ef"; else w = "gh"; print(\`\${w}\${f(d - 1)}\${w}\`); return d; } f(2);`, ["gh0gh", "ef1gh"]);

  it("a made text the call may change is kept in the simulator, and refused in words by the build", () => {
    const r = compile(`${SCRIPT} function f(d: number): number { if (d <= 0) return 0; s += "c"; print(\`\${s} \${f(d - 1)}\`); return d; } f(2);`);
    expect(simulatePrograms(r.ir, 1, { strings: r.strings }).events.flatMap((e) => e.text ?? [])).toEqual(["((7)3)cc 0", "((7)3)c 1"]);
    const out = buildOwnMap({ chk: CHK, compiled: r });
    expect(isRefused(out) && out.refused).toMatch(/a text \(kept\) made in f, which calls itself and keeps only numbers around the call: put what is needed of the text in a number first/);
  });
});
