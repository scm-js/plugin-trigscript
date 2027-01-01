/** A record written out where it is used: as an argument of a function, a method, a constructor, a task; and a field it leaves out. */
import { describe, it } from "vitest";
import { agree } from "./allThree";

describe("a record written out as an argument", () => {
  it("of a function, a constructor, a method", async () => {
    await agree("let q = 6; f({ n: q }); f({ n: q + 1 });", ["6", "7"], "function f(o: { n: number }) { print(`${o.n}`); }");
    await agree("let q = 6; say({ text: \"hi\", n: q }); say({ text: `x${q}`, n: 3 }); const c = new C({ n: q }); print(`${c.o.n}`);", ["hi 6", "x6 3", "6"], "function say(o: { text: string; n: number }) { print(`${o.text} ${o.n}`); } class C { constructor(public o: { n: number }) {} }");
    await agree("let q = 3; const p = new P(); p.move({ dx: q }); print(`${p.x}`); p.to({ x: q * 2 }); print(`${p.x}`);", ["6", "6"], "class P { x = 0; move({ dx, dy = 2 }: { dx: number; dy?: number }) { this.x += dx * dy; } to(o: { x: number }) { this.x = o.x; } }");
  });
  it("a record and a list in it, a spread, one the function changes", async () => {
    await agree("let q = 6; let s = 0; for (let i = 0; i < 20; i++) s += f({ n: q, at: { x: i, y: q } }); print(`${s}`); const o = { n: q, at: { x: 1, y: 1 } }; print(`${f({ ...o, n: 1 })} ${o.n}`); g({ xs: [q, 1], on: q > 2 });", ["2160", "13 6", "2 true"],
      "function f(o: { n: number; at: { x: number; y: number } }): number { o.n++; return o.n + o.at.x * 10 + o.at.y; } function g(o: { xs: number[]; on: boolean }) { print(`${o.xs.length} ${o.on}`); }");
  });
  it("worked out in its turn among the arguments", async () => {
    await agree("let q = 1; const nx = () => ++q; f(nx(), { m: nx(), n: nx() }, nx()); g(nx(), { xs: [nx(), 1] }, nx()); h(nx(), new P(nx()), nx());", ["2 4 3 5", "6 7 8", "9 10 11"],
      "function f(a: number, o: { n: number; m: number }, b: number) { print(`${a} ${o.n} ${o.m} ${b}`); } function g(a: number, o: { xs: number[] }, b: number) { print(`${a} ${o.xs[0]} ${b}`); } class P { constructor(public n: number) {} } function h(a: number, o: P, b: number) { print(`${a} ${o.n} ${b}`); }");
  });
  it("and again at each turn of a loop's condition", async () => {
    await agree("let q = 3; while (!big({ n: q })) q++; print(`${q}`); q = 3; while (!full(new P(q))) q++; print(`${q}`);", ["5", "5"], "function big(o: { n: number }) { return o.n > 4; } class P { m = 0; constructor(public n: number) { this.m = n * 2; } } function full(o: P) { return o.m > 8; }");
  });
  it("of a task", async () => {
    await agree("let q = 1; const go = async (o: { n: number }) => { await nextFrame(); o.n++; print(`${o.n}`); }; start(go({ n: q })); q = 9; await nextFrame(); await nextFrame(); start(go({ n: q }));", ["2", "10"]);
  });
});

describe("an optional field a record leaves out", () => {
  const F = "function f(o: { n: number; w?: number; name?: string; at?: { x: number } }) { print(`${o.n} ${o.w ?? 9} ${o.name ?? \"none\"} ${o.at?.x ?? 3}`); if (o.w !== undefined) print(\"w\"); }";
  it("is undefined, in a record declared so, written as an argument, or handed over", async () => {
    await agree("let q = 6; const a: { n: number; w?: number } = { n: q }; print(`${a.w ?? 9}`); f({ n: q }); f({ n: q, w: 3, name: \"b\" }); const p = { n: q }; f(p);", ["9", "6 9 none 3", "6 3 b 3", "w", "6 9 none 3"], F);
  });
  it("is one that can be given a value", async () => {
    await agree("let q = 6; f({ n: q }); f({ n: q, w: 9 }); const a: { n: number; w?: number } = { n: q }; if (q > 5) a.w = 3; print(`${a.w ?? 1}`);", ["6 5", "6 10", "3"], "function f(o: { n: number; w?: number }) { if (o.w === undefined) o.w = 4; o.w++; print(`${o.n} ${o.w ?? 9}`); }");
  });
});
