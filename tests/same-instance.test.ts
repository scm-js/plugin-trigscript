/** Which instance one is (`a === b`, `list.indexOf(b)`), what an awaited function gives back, and `{ ...DEFAULTS }` with a text in it. */
import { describe, expect, it } from "vitest";
import { agree, messages } from "./allThree";

const FOE = "class Foe { constructor(public hp: number) {} }";
const said = (body: string, top = "") => messages(`${top}\nprogram(async () => { ${body} });`).join("\n");

describe("which instance one is", () => {
  it("compared, looked up, listed by name", async () => {
    await agree("const a = new Foe(3), b = new Foe(4); const list = [a, b]; print(`${a === b} ${list.indexOf(b)}`);", ["false 1"], FOE);
    await agree("const xs = [new Foe(3), new Foe(4)]; const a = xs[1]; print(`${a === xs[1]} ${a !== xs[0]} ${xs.includes(a)} ${xs.indexOf(a)}`); const ns = [a, xs[0]]; ns[0].hp = 9; print(`${xs[1].hp} ${xs.indexOf(ns[0])}`);", ["true true true 1", "9 1"], FOE);
  });
  it("records are not: a field tells them apart", () => {
    expect(said("const a = { hp: 1 }, b = { hp: 1 }; a.hp++; print(`${a === b}`);")).toMatch(/Two records are not compared as objects here\. Compare a field/);
    expect(said("const q = [{ x: 1 }]; q.push({ x: 2 }); const r = q[1]; print(`${q.indexOf(r)} ${q.includes(r)}`);")).toMatch(/q\.findIndex\(\(r\) => r\.x === …\)/);
  });
});

describe("what an awaited function gives", () => {
  it("a record, a tuple, an instance, under a name or taken apart", async () => {
    await agree("const r = await duel(2); print(`${r.rounds} ${r.won}`); const { rounds, won } = await duel(1); print(`${rounds} ${won}`); let k = 3; k++; const q = await duel(k); q.rounds++; print(`${q.rounds} ${r.rounds}`);", ["2 true", "1 false", "5 2"], "async function duel(n: number) { await nextFrame(); return { rounds: n, won: n > 1 }; }");
    await agree("let k = 3; const [a, b] = await two(k); print(`${a} ${b}`); const t = await two(k + 1); print(`${t[0]} ${t[1]}`);", ["3 6", "4 8"], "async function two(n: number): Promise<[number, number]> { await nextFrame(); return [n, n * 2]; }");
    await agree("let k = 2; const m = async () => { await nextFrame(); return new Foe(k); }; const v = await m(); v.hp++; print(`${v.hp}`); for (let i = 1; i < 4; i++) { const r = await go(i); print(`${r.s} ${r.c}`); }", ["3", "n1 0", "n2 1", "n3 3"], `${FOE} async function go(n: number) { let c = 0; for (let i = 0; i < n; i++) { await nextFrame(); c += i; } return { c, s: \`n\${n}\` }; }`);
  });
});

describe("{ ...DEFAULTS }", () => {
  const DEF = "const DEF = { hp: 5, name: \"a\", on: true };";
  it("with a text in it", async () => {
    await agree("const h = { ...DEF }; h.hp += 5; h.name += \"z\"; print(`${h.hp} ${h.name} ${h.on} ${DEF.name}`); const g = { ...DEF, name: \"b\" }; print(`${g.name}`);", ["10 az true a", "b"], DEF);
  });
  it("with a record in it, which TypeScript would share", async () => {
    const NEST = "const DEF = { hp: 5, pos: { x: 1, n: \"p\" } };";
    expect(said("const h = { ...DEF }; h.pos.x = 3; print(`${h.pos.x}`);", NEST)).toMatch(/pos is a record of its own, which \{ \.\.\. \} does not copy/);
    await agree("const h = { ...DEF, pos: { ...DEF.pos } }; h.pos.n = \"q\"; print(`${h.pos.n} ${h.pos.x} ${DEF.pos.n}`);", ["q 1 p"], NEST);
  });
});
