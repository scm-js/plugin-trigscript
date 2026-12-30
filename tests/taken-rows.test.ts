/** A record that may not be there: taken out by pop() and shift(), found by at(), find() and filter()[0], or kept in a `let` that starts as null. */
import { describe, expect, it } from "vitest";
import { agree, messages } from "./allThree";

const TWO = "const q = [{ a: 1 }]; q.push({ a: 2 }); ";

const said = (body: string) => messages(`program(() => { ${body} });`).join("\n");

describe("a record that may not be there", () => {
  it("pop() and shift() into a name: the name's own from then on", async () => {
    await agree("const bag: { item: number; qty: number; name: string }[] = []; bag.push({ item: 4, qty: 1, name: \"a\" }); bag.push({ item: 5, qty: 2, name: \"b\" }); const last = bag.pop(); if (last) print(`${last.item} ${last.name} ${bag.length}`); const l2 = bag.pop()!; print(`${l2.item} ${l2.name}`); const l3 = bag.pop(); if (!l3) print(\"none\"); print(`${l3?.item ?? 9} ${l3 === undefined}`);", ["5 b 1", "4 a", "none", "9 true"]);
    await agree(TWO + "const x = q.pop()!; q.push({ a: 50 }); x.a++; print(`${x.a} ${q[1].a}`); const y = q.shift(), z = q.shift(), w = q.shift(); print(`${y!.a} ${z!.a} ${w ? 1 : 0}`);", ["3 50", "1 50 0"]);
  });
  it("in a loop that empties the list", async () => {
    await agree(TWO + "while (q.length > 0) { const c = q.shift()!; c.a += 10; print(`${c.a}`); if (c.a === 11) q.push({ a: 5 }); } let c = q.pop(); print(c ? \"y\" : \"n\"); q.push({ a: 3 }); c = q.pop(); while (c) { print(`${c.a}`); c = q.pop(); }", ["11", "12", "15", "n", "3"]);
  });
  it("at() is the row itself, from either end, and stays that row when others move", async () => {
    await agree(TWO + "q.push({ a: 3 }); const last = q.at(-1)!; q.push({ a: 4 }); q.shift(); last.a = 30; print(q.map((r) => r.a).join(\",\")); q.splice(1, 1); last.a++; print(`${last.a} ${q.length}`); let k = -9; print(`${q.at(k) ? 1 : 0} ${q.at(0) ? 1 : 0}`); q.length = 0; print(`${q.at(-1) ? 1 : 0}`);", ["2,30,4", "31 2", "0 1", "0"]);
  });
  it("find() given back by a function; filter(…)[0]", async () => {
    await agree("const items = [{ id: 1, n: 5 }]; items.push({ id: 2, n: 7 }); const get = (id: number) => items.find((i) => i.id === id); const it = get(2); if (it) print(`${it.n}`); const no = get(9); print(no ? \"yes\" : \"no\"); if (it) it.n = 20; print(`${items[1].n}`); items.shift(); print(`${it!.n}`); const f = items.filter((r) => r.n > 1)[0]; if (f) f.n = 9; print(`${items[0].n}`);", ["7", "no", "20", "20", "9"]);
  });
  it("read, written and asked about where it stands, in its turn", async () => {
    await agree(TWO + "q.push({ a: 9 }); let n = 0; const nx = () => ++n; print(`${nx()} ${q.shift()!.a} ${q.length} ${nx()}`); while (q.length > 0 && q.pop()!.a > 5) print(\"big\"); print(`${q.shift()?.a ?? nx()} ${n}`); q.push({ a: 2 }); q.find((r) => r.a === 2)!.a = 7; q.at(-1)!.a++; print(`${q[0].a} ${(q.find((r) => r.a === 1)?.a ?? 5) + 1}`); if (!q.find((r) => r.a === 9)) print(\"nf\"); print(q.at(7) === undefined ? \"none\" : \"some\"); while (q.pop()) print(\"p\");", ["1 1 2 2", "big", "3 3", "8 6", "nf", "none", "p"]);
    await agree("let k = 1; k++; print(`${T.find((x) => x.type === k)?.xp ?? 1} ${T.at(-1)!.name}`); k = 9; print(`${T.find((x) => x.type === k)?.xp ?? 1}`); print(T.find((x) => x.type === k)?.name ?? \"nobody\");", ["9 y", "1", "nobody"], "const T = [{ type: 1, xp: 7, name: \"x\" }, { type: 2, xp: 9, name: \"y\" }];");
  });
  it("handed to a function or a task, spread, taken apart", async () => {
    await agree(TWO + "q.push({ a: 3 }); const f = (r: { a: number }) => r.a; print(`${q.length} ${f(q.pop()!)} ${q.length}`); const t = async (n: number, r: { a: number }) => { await nextFrame(); print(`${n} ${r.a}`); }; start(t(q.length, q.shift()!)); await nextFrame(); await nextFrame(); const c = { ...q.at(0)! }; const { a } = q.pop()!; print(`${a} ${c.a} ${q.length}`); print(h(q.pop()));", ["3 3 2", "2 1", "2 2 0", "none"], "function h(r?: { a: number }) { return r ? \"some\" : \"none\"; }");
    expect(said(TWO + "const f = (r: { a: number }, n: number) => print(`${r.a} ${n}`); f(q.pop()!, q.length);")).toMatch(/Give this a name first: const row = q\.pop\(\)!;/);
    expect(said(TWO + "const c = { n: q.length, ...q.pop()! }; print(`${c.a}`);")).toMatch(/Give this a name first/);
  });
  it("a let that starts as null", async () => {
    await agree("let quest: { n: number } | null = null; if (!quest) print(\"none\"); quest = { n: 4 }; if (quest) print(`${quest.n}`); quest.n++; print(`${quest?.n ?? 0}`); quest = null; print(`${quest === null} ${quest ? 1 : 2}`);", ["none", "4", "5", "true 2"]);
    await agree("const foes = [{ hp: 3 }, { hp: 9 }]; foes.push({ hp: 5 }); let best: { hp: number } | null = null; for (const f of foes) if (!best || f.hp > best.hp) best = f; print(`${best!.hp}`); let sel: { hp: number } | undefined; sel = foes.find((f) => f.hp < 4); if (sel) print(`${sel.hp}`); sel = foes.find((f) => f.hp > 40); print(sel ? \"y\" : \"n\"); sel = foes[1]; print(`${sel.hp}`); sel = undefined; print(sel ? \"y\" : \"n\");", ["9", "3", "n", "9", "n"]);
    await agree("let job: { left: number } | null = null; start(async () => { while (true) { await nextFrame(); if (job) { job.left--; if (job.left === 0) { print(\"done\"); job = null; return; } } } }); job = { left: 3 }; print(\"on\"); await nextFrame();", ["on", "done"]);
  });
  it("a second name that would drift apart is refused, and says what to write", () => {
    expect(said("const foes = [{ hp: 3 }, { hp: 9 }]; foes.push({ hp: 5 }); let best: { hp: number } | null = null; for (const f of foes) if (!best || f.hp > best.hp) best = f; best!.hp = 0; print(`${foes[1].hp}`);")).toMatch(/best would be a second name for the same record as f.*Keep which one it is instead/);
    expect(said("const mk = (n: number): { x: number } | null => { if (n > 2) return { x: n }; return null; }; let k = 1; k++; let j: { x: number } | null = mk(k); print(j ? \"y\" : \"n\");")).toMatch(/mk\(\) gives a record or nothing/);
    expect(said("const q: { n: number; xs: number[] }[] = []; q.push({ n: 1, xs: [1, 2] }); const a = q.shift()!; print(`${a.n} ${a.xs.length}`);")).toMatch(/has an array in it \(xs\).*Use the row while it is in the list — const a = q\[0\]/);
  });
  it("an instance goes by reference", async () => {
    await agree("const us: U[] = []; us.push(new U(1)); us.push(new U(2)); const u = us.pop()!; u.hit(); print(`${u.hp} ${us.length} ${us.at(-1)!.n}`); us.push(u); u.hit(); print(`${us[1].hp}`); print(`${us.pop()!.hp}`); const v = us.find((x) => x.n === 1); print(`${v?.hp ?? 0}`);", ["4 1 1", "3", "3", "5"], "class U { hp = 5; constructor(public n: number) {} hit() { this.hp--; return this.hp; } }");
  });
});

describe("a row that has a name already, taken out under another", () => {
  const TWO = "const q = [{ a: 1 }]; q.push({ a: 2 }); ", said = (body: string) => messages(`program(() => { ${TWO}${body} });`).join("\n");
  it("is one record: refused where a field of it is changed from then on", async () => {
    const twice = /may be the record q\.(pop|shift)\(\) takes out, and here each would have its own fields/;
    expect(said("const r = q[1]; const t = q.pop()!; t.a = 9; print(`${r.a}`);")).toMatch(twice);
    expect(said("const r = q[1]; q.unshift(q.pop()!); q[0].a = 9; print(`${r.a}`);")).toMatch(twice);
    expect(said("const r = q[0]; const take = () => { const t = q.shift()!; t.a = 9; }; take(); print(`${r.a}`);")).toMatch(twice);
    expect(said("const f = q.filter((x) => x.a > 1); const t = q.pop()!; t.a = 9; print(`${f[0].a}`);")).toMatch(/filter\(\) holds the records of q themselves in TypeScript/);
    expect(said("const f = q.filter((x) => x.a > 1); [q[0], q[1]] = [q[1], q[0]]; f[0].a = 9; print(`${q[0].a}`);")).toMatch(/filter\(\) holds the records of q themselves in TypeScript/);
  });
  it("is fine where nothing is, or where the first name is done with", async () => {
    await agree(TWO + "const r = q[1]; r.a = 4; const t = q.pop()!; print(`${r.a} ${t.a}`);", ["4 4"]);
    await agree(TWO + "while (q.length > 0) { const n = q[0]; n.a++; print(`${n.a}`); const t = q.shift()!; t.a++; print(`${t.a}`); }", ["2", "3", "3", "4"]);
  });
});
