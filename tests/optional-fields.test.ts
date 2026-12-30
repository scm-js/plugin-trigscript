/** `note?: string; armor?: number; on?: boolean`: a field that may be left out, of a record, of a row of a list and of an instance, given whole and one by one. */
import { describe, expect, it } from "vitest";
import { agree, messages } from "./allThree";

const R = "type R = { a: number; note?: string; w?: number; on?: boolean };\n";
const ALL = "`${r.a} ${r.note ?? \"none\"} ${r.w ?? 7} ${r.on ?? \"unset\"}`";

describe("a field that may be left out", () => {
  it("of a record: left out, given by itself, given with the whole record", async () => {
    await agree(`let k = 0; k++; let r: R = { a: k }; print(${ALL}); if (k > 0) r = { a: 2, note: "n", w: 3, on: false }; print(${ALL}); r.note = undefined; r.on = undefined; r.w = 0; print(${ALL}); r = { a: 4 }; print(${ALL});`,
      ["1 none 7 unset", "2 n 3 false", "2 none 0 unset", "4 none 7 unset"], R);
    await agree(`let k = 0; k++; let r: R = { a: k, note: "s" }; print(${ALL}); if (k > 0) r = { a: 2 }; print(${ALL}); const q: R = { ...r, w: 5 }; print(\`\${q.a} \${q.w ?? 7} \${q.note ?? "none"}\`);`, ["1 s 7 unset", "2 none 7 unset", "2 5 none"], R);
  });
  it("of a record in a record, and of one that may not be there", async () => {
    await agree("let k = 0; k++; const r: P = { pos: { x: k } }; print(`${r.pos.h ?? 5} ${r.pos.s ?? \"none\"} ${r.pos.h === undefined}`);", ["5 none true"], "type P = { pos: { x: number; h?: number; s?: string } };");
    await agree("let k = 0; k++; let r: P = { pos: { x: k } }; print(`${r.pos.h ?? 5}`); if (k) r = { pos: { x: 3, h: 4, s: \"s\" } }; print(`${r.pos.x} ${r.pos.h ?? 5} ${r.pos.s ?? \"none\"}`);", ["5", "3 4 s"], "type P = { pos: { x: number; h?: number; s?: string } };");
    await agree(`let k = 0; k++; let r: R | null = null; if (k > 0) r = { a: k }; if (r) print(${ALL}); r = { a: 3, note: "x", w: 4 }; print(${ALL}); r = null; print(r ? "yes" : "no");`, ["1 none 7 unset", "3 x 4 unset", "no"], R);
  });
  it("of a list's rows, wherever a row comes from and goes", async () => {
    await agree(`let k = 0; k++; const rs: R[] = [{ a: 1 }, { a: 2, note: "two", on: true }]; const t: string | undefined = k > 1 ? "T" : undefined; rs.push({ a: 3, note: t }); rs.push({ a: k, note: \`m\${k}\`, w: k }); for (const r of rs) print(${ALL});
      rs[1].note = undefined; rs[0].note = "zero"; print(\`\${rs.filter((r) => r.note !== undefined).length} \${rs.findIndex((r) => r.note === "zero")}\`); rs.sort((x, y) => y.a - x.a); print(rs[0].note ?? "none"); rs[0] = { a: 9 }; print(\`\${rs[0].a} \${rs[0].note ?? "none"}\`);
      const last = rs.pop()!; print(\`\${last.note ?? "none"} \${last.w ?? 0}\`);`,
      ["1 none 7 unset", "2 two 7 true", "3 none 7 unset", "1 m1 1 unset", "2 0", "none", "9 none", "m1 1"], R);
    await agree(`let k = 0; k++; const rs: R[] = []; const r: R = { a: k }; if (k > 1) r.note = "x"; rs.push({ ...r }); print(${ALL.replaceAll("r.", "rs[0].")});`, ["1 none 7 unset"], R);
  });
  it("of an instance, and of a constructor's parameter", async () => {
    await agree("let k = 1; k++; const b = new Boss(5); print(`${b.armor ?? 7} ${b.on ?? true} ${b.title ?? \"x\"}`); b.armor = undefined; if (k > 1) b.title = \"set\"; print(`${b.armor ?? 7} ${b.title ?? \"x\"}`); const c = new Boss(k, false, `k${k}`); print(`${c.armor ?? 7} ${c.on ?? true} ${c.title ?? \"x\"}`);",
      ["5 true x", "7 set", "2 false k2"], "class Boss { constructor(public armor?: number, public on?: boolean, public title?: string) {} }");
    await agree("const bs: Boss[] = []; bs.push(new Boss(1)); bs.push(new Boss(2, 5)); for (const b of bs) print(`${b.a} ${b.note ?? \"none\"}`); const x = bs.shift()!; x.note = \"late\"; print(`${x.note} ${bs[0].note}`);", ["1 none", "2 n5", "late n5"], "class Boss { note?: string; constructor(public a: number, n?: number) { if (n) this.note = `n${n}`; } }");
  });
  it("of what a function gives, and of one of two records", async () => {
    await agree(`let k = 1; k++; let r = make(1); print(${ALL}); r = make(k); print(${ALL});`, ["1 none 7 unset", "2 none 7 unset"], R + "function make(k: number): R { return { a: k }; }");
    await agree(`let k = 1; k++; const a: R = { a: 1 }, b: R = { a: 2, note: "b" }; let r = k > 2 ? a : b; print(${ALL}); r = k > 1 ? a : b; print(${ALL});`, ["2 b 7 unset", "1 none 7 unset"], R);
  });
  it("is compared, tested, switched over and asked for a part of it", async () => {
    await agree("const rs: R[] = [{ a: 1 }]; rs.push({ a: 2, note: \"\" }); rs.push({ a: 3, note: \"xyz\" }); for (const r of rs) print(`${r.note === undefined} ${r.note === \"\"} ${r.note === \"xyz\"} ${r.note ? 1 : 0} ${r.note !== \"xyz\"} ${r.note?.length ?? -1} ${r.note?.toUpperCase() ?? \"-\"}`); print(`${rs[0].note === rs[1].note} ${rs[0].note !== rs[2].note} ${rs[2].note === rs[2].note}`); if (rs[2].note?.includes(\"y\")) print(\"y\"); if (!rs[0].note?.includes(\"y\")) print(\"no y\");",
      ["true false false 0 true -1 -", "false true false 0 true 0 ", "false false true 1 false 3 XYZ", "false true true", "y", "no y"], R);
    await agree("const rs: K[] = [{ k: \"a\" }]; rs.push({ k: \"b\" }); rs.push({}); for (const r of rs) switch (r.k) { case \"a\": print(\"A\"); break; case \"b\": print(\"B\"); break; default: print(\"other\"); }", ["A", "B", "other"], "type K = { k?: \"a\" | \"b\" };");
  });
  it("a text shown without a word for none is JavaScript's word", async () => {
    await agree("let k = 0; k++; const r: R = { a: k }; if (k > 1) r.note = \"x\"; const n: { t: string | null } = { t: null }; if (k > 1) n.t = \"y\"; print(`${r.note} ${n.t}`); print(\"note: \" + r.note);", ["undefined null", "note: undefined"], R);
  });
  it("a text of a record taken out, looked up or found is missing where it was left out, and where there is no record", async () => {
    const rows = "const rs: R[] = [{ a: 0 }]; rs.push({ a: 1, note: \"\" }); rs.push({ a: 2, note: \"xy\" });", R = "type R = { a: number; note?: string };";
    const say = "print(`${r?.note === undefined} ${r?.note === \"\"} ${r?.note ?? \"-\"} ${r?.note?.length ?? 9} ${r?.note === rs[0]?.note}`);";
    const all = ["true false - 9 true", "false true  0 false", "false false xy 2 false", "true false - 9 true"];
    for (const r of ["rs[k]", "rs.at(k)", "rs.find((x) => x.a === k)", "rs.filter((x) => x.a >= 0).at(k)"]) await agree(`${rows} for (let k = 0; k < 4; k++) { const r: R | undefined = ${r}; ${say} }`, all, R);
    await agree(`${rows} let r: R | null = null; for (let k = 0; k < 4; k++) { r = rs.find((x) => x.a === k) ?? null; ${say} }`, all, R);
    await agree(`${rows} for (let k = 0; k < 4; k++) { const r = rs.pop(); print(\`\${r?.note === undefined} \${r?.note ?? "-"}\`); }`, ["false xy", "false ", "true -", "true -"], R);
    await agree(`${rows} for (let k = 0; k < 4; k++) print(\`\${rs.shift()?.note ?? "-"} \${rs.length}\`);`, ["- 2", " 1", "xy 0", "- 0"], R);
  });
  it("a record that needs what it starts with is still said to", () => {
    expect(messages(`${R}program(() => { let r: R; let k = 0; k++; r = { a: k }; print(\`\${r.a}\`); });`).join()).toMatch(/r needs what it starts with/);
  });
});
