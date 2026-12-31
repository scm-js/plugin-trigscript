/**
 * A name for a row of a list — `const t = rows[i]`, a `for…of`'s, a parameter — is that row whatever becomes of the
 * list: in the map a row is a place, so the place is followed as the rows move, and a row that left the list is read
 * from the name's own variables.
 */
import { describe, expect, it } from "vitest";
import { agree, messages } from "./allThree";

const FILL = "const r: { id: number; n: number }[] = []; for (let i = 0; i < 5; i++) r.push({ id: i, n: i * 10 });";
const FOE = "class Foe { constructor(public id: number, public hp: number) {} hurt(n: number) { this.hp -= n; } }";
const FOES = "const foes: Foe[] = []; for (let i = 0; i < 4; i++) foes.push(new Foe(i, i + 1));";

describe("a name for a record of a list, after the list moved", () => {
  it("splice() and shift(): the one taken out, and one that moved up", async () => {
    await agree(`${FILL} const t = r[1]; const u = r[3]; r.splice(1, 1); print(\`\${t.id} \${t.n} \${u.id}\`); r.shift(); print(\`\${t.id} \${u.id} \${r.length}\`);`, ["1 10 3", "1 3 3"]);
  });
  it("unshift(), pop(), length", async () => {
    await agree(`${FILL} const t = r[4]; const u = r[3]; r.unshift({ id: 9, n: 9 }); print(\`\${t.id} \${u.id}\`); r.pop(); print(\`\${t.id} \${u.id}\`); r.length = 1; print(\`\${t.id} \${u.id} \${r[0].id}\`);`, ["4 3", "4 3", "4 3 9"]);
  });
  it("sort() and reverse()", async () => {
    await agree(`${FILL} const t = r[0]; const u = r[3]; r.sort((a, b) => b.n - a.n); print(\`\${t.id} \${u.id} \${r[0].id}\`); r.reverse(); print(\`\${t.id} \${u.id} \${r[0].id}\`);`, ["0 3 4", "0 3 0"]);
  });
  it("a write reaches the row while it is in the list, and only the name after", async () => {
    await agree(`${FILL} const t = r[2]; r.shift(); t.n += 5; print(\`\${r[1].n}\`); r.splice(1, 1); t.n++; print(\`\${t.n} \${r.map((x) => x.n).join(",")}\`);`, ["25", "26 10,30,40"]);
  });
  it("a row replaced: the name keeps the one it had", async () => {
    await agree(`${FILL} const t = r[2]; r[2] = { id: 8, n: 80 }; print(\`\${t.id} \${r[2].id}\`); t.n = 1; print(\`\${r[2].n}\`);`, ["2 8", "80"]);
  });
  it("find(), a let that is given another row, forEach(), for…of", async () => {
    await agree(`${FILL} const t = r.find((x) => x.n > 10)!; r.shift(); print(\`\${t.id}\`); let cur = r[0]; r.shift(); print(\`\${cur.id}\`); cur = r[0]; r.shift(); print(\`\${cur.id}\`);`, ["2", "1", "2"]);
    await agree(`${FILL} r.forEach((t, i) => { if (t.n === 40) { r.splice(i, 1); print(\`\${t.id}\`); } }); for (const t of r) { if (t.id === 1) { r.splice(1, 1); print(\`\${t.id} \${t.n}\`); break; } }`, ["4", "1 10"]);
  });
  it("texts, a record in the record, a record's own array", async () => {
    await agree("const r: { name: string; pos: { x: number }; xs: number[] }[] = []; r.push({ name: \"a\", pos: { x: 1 }, xs: [1, 2] }); r.push({ name: \"b\", pos: { x: 3 }, xs: [4] }); const t = r[0], u = r[1], p = r[1].pos; r.splice(0, 1); t.pos.x += 10; t.name += \"z\"; print(`${t.name} ${t.pos.x} ${t.name.length} ${r[0].name}`); u.xs.push(7); p.x++; print(`${u.name} ${u.xs.length} ${r[0].xs.length} ${r[0].pos.x} ${p.x}`); r.shift(); print(`${p.x}`);", ["az 11 2 b", "b 2 2 4 4", "4"]);
  });
  it("a field that may be missing, and one that is read, tested and changed in every way", async () => {
    await agree("const r: { v: number; w?: number }[] = []; r.push({ v: 1, w: 4 }); r.push({ v: 2 }); r.push({ v: 3, w: 9 }); const t = r[0], u = r[1], z = r[2]; r.shift(); r.shift(); print(`${t.w ?? 7} ${u.w ?? 7} ${z.w ?? 7}`); if (t.w !== undefined && t.w > 3) print(`${t.w + 1}`); if (u.w === undefined && t.v === 1) print(\"none\"); const q = t.w, y = u.w; print(`${q ?? 5} ${y ?? 5}`); t.w = undefined; print(`${t.w ?? 8}`); t.w = 3; while ((t.w ?? 0) > 1) t.w = (t.w ?? 1) - 1; print(`${t.w ?? 8}`);", ["4 7 9", "5", "none", "4 5", "8", "1"]);
    await agree("const r: { v: number; name: string; on: boolean }[] = []; r.push({ v: 1, name: \"a\", on: true }); r.push({ v: 2, name: \"b\", on: false }); const t = r[0]; r.shift(); let k = 1; if (t.on && k > 0) print(t.name + r[0].name); if (t.name === \"a\") t.on = false; print(t.on ? \"on\" : \"off\"); const n = t.v++ + ++t.v; print(`${n} ${t.v} ${Math.max(t.v, 2)}`); while (t.v < 6) t.v++; switch (t.v) { case 6: print(\"six\"); }", ["ab", "off", "4 3 3", "six"]);
  });
  it("given to a let, before and after it left", async () => {
    await agree("const r: { v: number }[] = []; r.push({ v: 1 }); r.push({ v: 2 }); r.push({ v: 3 }); let cur = r[0]; const t = r[1]; r.splice(1, 1); cur = t; print(`${cur.v}`); r.shift(); print(`${cur.v} ${t.v}`); cur = r[0]; r.pop(); print(`${cur.v}`);", ["2", "2 2", "3"]);
  });
  it("handed to a function after it left", async () => {
    await agree(`${FILL} const t = r[1]; r.splice(1, 1); hurt(t); hurt(t); print(\`\${t.n} \${r.map((x) => x.n).join(",")}\`); const c = { ...t }; print(\`\${c.id} \${c.n}\`);`, ["8 0,20,30,40", "1 8"], "function hurt(o: { n: number }) { o.n -= 1; }");
  });
  it("a parameter, in a function that takes the row out", async () => {
    await agree(`${FILL} drop(r, r[1]); drop(r, r[2]); print(\`\${r.length}\`);`, ["1 out", "3 out", "3"], "function drop(l: { id: number }[], t: { id: number }) { const i = l.findIndex((x) => x.id === t.id); l.splice(i, 1); print(`${t.id} out`); }");
  });
  it("moved by a task while the program waits, and in a task of its own", async () => {
    await agree(`${FILL} start(async () => { await nextFrame(); r.shift(); }); const t = r[2]; const u = r[0]; await nextFrame(); await nextFrame(); await nextFrame(); print(\`\${t.id} \${u.id} \${r.length}\`);`, ["2 0 4"]);
    await agree(`${FILL} const go = async (k: number) => { for (let i = 0; i < r.length; i++) { const t = r[i]; if (t.id === k) { r.splice(i, 1); print(\`\${t.id} gone\`); await nextFrame(); print(\`\${t.id} still\`); return; } } }; start(go(1)); start(go(3)); await nextFrame(); await nextFrame(); await nextFrame(); print(r.map((x) => x.id).join(","));`, ["1 gone", "3 gone", "1 still", "3 still", "0,2,4"]);
  });
});

describe("a name for an instance of a list, after the list moved", () => {
  it("splice() and shift()", async () => {
    await agree(`${FOES} const f = foes[1]; foes.splice(1, 1); f.hurt(5); print(\`\${f.id} \${f.hp} \${foes.map((x) => x.hp).join(",")}\`); const g = foes[1]; foes.shift(); g.hurt(1); print(\`\${g.id} \${foes[0].hp}\`);`, ["1 -3 1,3,4", "2 2"], FOE);
  });
  it("a method that takes its own instance out", async () => {
    await agree("const foes: Foe[] = []; foes.push(new Foe(1)); foes.push(new Foe(2)); foes[0].die(foes); print(`${foes.length}`);", ["1 died", "1"], "class Foe { constructor(public id: number) {} die(l: Foe[]) { const i = l.findIndex((f) => f.id === this.id); l.splice(i, 1); print(`${this.id} died`); } }");
  });
  it("one that cannot be kept by reference is followed", async () => {
    await agree("const home = { x: 1 }; home.x++; const r: U[] = []; r.push(new U(1, home)); r.push(new U(2, { x: 9 })); const t = r[0]; r.shift(); print(`${t.id} ${t.pos.x}`);", ["1 2"], "class U { constructor(public id: number, public pos: { x: number }) {} }");
  });
});

describe("a name for a row that is an array", () => {
  const said = (body: string) => messages(`program(async () => { ${body} });`);
  it("is refused where its place was given another row, saying to copy it", async () => {
    expect(said("let b = [[3, 1], [9, 1]]; b[0][1] = 7; const t = b[0]; b[0] = b[1]; b[1] = t;")).toEqual([expect.stringMatching(/t is a row of b, and b has another row in its place by now .*const t = \[\.\.\.b\[0\]\]/)]);
    await agree("let b = [[3, 1], [9, 1]]; b[0][1] = 7; const t = [...b[0]]; b[0] = b[1]; b[1] = t; print(`${b[0][0]} ${b[1][0]} ${b[1][1]}`);", ["9 3 7"]);
  });
  it("is not where another place was; at a place that cannot be told, it is", async () => {
    await agree("let b = [[3, 1], [9, 1]]; b[0][1] = 7; const t = b[0]; b[1] = [5, 5]; print(`${t[0]} ${t[1]}`);", ["3 7"]);
    expect(said("let b = [[3, 1], [9, 1]]; let i = 0; b[0][1] = 7; const t = b[i]; i++; b[i] = [4, 4]; print(`${t[0]} ${t[1]}`);")).toEqual([expect.stringMatching(/^t is a row of b, and b has another row in its place by now \(line \d+: b\[i\] = \[4, 4\]\), or may have/)]);
  });
});

describe("what filter() gives is the records themselves", () => {
  const HIT = "class Foe { constructor(public hp: number) {} hit(n: number) { this.hp -= n; } get weak() { return this.hp < 3; } }";
  it("changed in a loop, by a method, by forEach(), in a function", async () => {
    await agree("const foes = [new Foe(30), new Foe(8)]; for (const f of foes.filter((f) => f.hp > 10)) f.hit(5); print(`${foes[0].hp} ${foes[1].hp}`);", ["25 8"], HIT);
    await agree("let foes: { hp: number; id: number }[] = []; for (let i = 0; i < 6; i++) foes.push({ hp: i * 5, id: i }); foes.filter((f) => f.hp > 5).filter((f) => f.id !== 3).forEach((f) => { f.hp -= f.id; }); print(foes.map((f) => f.hp).join(\",\")); hurt(foes, 9); print(foes.map((f) => f.hp).join(\",\"));", ["0,5,8,15,16,20", "0,5,8,6,7,11"], "function hurt(l: { hp: number }[], n: number) { for (const f of l.filter((x) => x.hp > n)) f.hp -= n; }");
  });
  it("kept under a name, changed through either list", async () => {
    await agree("let foes = [{ hp: 30 }, { hp: 8 }]; foes[1].hp++; const alive = foes.filter((f) => f.hp > 10); alive[0].hp = 9; print(`${foes[0].hp} ${alive.length}`); foes[0].hp = 77; const a = alive.find((f) => f.hp > 3)!; a.hp++; print(`${alive[0].hp}`);", ["9 1", "78"]);
  });
  it("texts, arrays and records of the row", async () => {
    await agree("let foes: { name: string; log: number[]; pos: { x: number } }[] = []; for (let i = 0; i < 4; i++) foes.push({ name: \"a\", log: [i], pos: { x: i } }); for (const f of foes.filter((f) => f.pos.x > 1)) { f.name += \"z\"; f.log.push(f.pos.x); f.pos.x *= 2; } print(foes.map((f) => f.pos.x + f.log.length).join(\",\") + foes[2].name + foes[0].name);", ["1,2,6,8aza"]);
  });
  it("an instance's while the list has rows taken out", async () => {
    await agree("let foes: Foe[] = []; for (let i = 0; i < 4; i++) foes.push(new Foe(i)); for (const f of foes.filter((f) => f.hp > 1)) { f.hit(1); if (f.hp === 1) foes.splice(2, 1); } print(foes.map((f) => f.hp).join(\",\"));", ["0,1,2"], HIT);
  });
  it("a record's then is a copy: refused where the list is asked after, and not where it is not", async () => {
    const top = "let foes: { hp: number }[] = []; for (let i = 0; i < 4; i++) foes.push({ hp: i });";
    expect(messages(`program(async () => { ${top} for (const f of foes.filter((f) => f.hp > 1)) { f.hp--; if (f.hp === 1) foes.splice(2, 1); } print(foes.map((f) => f.hp).join(",")); });`)).toEqual([expect.stringMatching(/filter\(\) holds the records of foes themselves in TypeScript, and here copies of them: f\.hp \(line 1\) changes one/)]);
    await agree(`${top} const left = foes.filter((f) => f.hp > 1); foes.length = 0; for (const f of left) f.hp++; print(left.map((f) => f.hp).join(","));`, ["3,4"]);
  });
});

describe("a record given to another name", () => {
  const drifts = (body: string) => expect(messages(`program(async () => { ${body} });`)).toEqual([expect.stringMatching(/a second name for the same record .* would drift apart/)]);
  it("is refused where a change through one is read through the other", () => {
    drifts("let n = random(1) + 4; const a = { n: 1 + n }; let b = { n: 0 }; b = a; b.n = 9; print(`${a.n}`);");
    drifts("let prev = { x: 0 }; let pos = { x: 5 }; for (let i = 0; i < 3; i++) { prev = pos; pos.x++; print(`${prev.x}`); }");
    drifts("const foes = [{ hp: 3 }, { hp: 9 }]; foes[0].hp++; let best = { hp: 0 }; for (const f of foes) if (f.hp > best.hp) best = f; best.hp = 1; print(foes.map((f) => f.hp).join(\",\"));");
    drifts("let k = random(1) + 1; const a = { n: k }, b = { n: k + 1 }; const m = k > 0 ? a : b; m.n = 5; print(`${a.n}`);");
  });
  it("is a copy where none is, or one is given another in between", async () => {
    await agree("let last = { x: 0 }; let cur = { x: 1 }; for (let i = 0; i < 3; i++) { last = cur; cur = { x: cur.x + 1 }; cur.x++; } print(`${last.x} ${cur.x}`);", ["5 7"]);
    await agree("const a = { n: 1, m: 2 }; let b = { n: 0, m: 0 }; a.n++; b = a; b.n = 9; print(`${b.n} ${a.m}`);", ["9 2"]);
    await agree("const a = { n: 1 }; let b = { n: 0 }; a.n++; b = { ...a }; b.n = 9; print(`${b.n} ${a.n}`);", ["9 2"]);
  });
  it("one of two rows of a list is that row", async () => {
    await agree("let n = random(1) + 4; const rows = [{ v: n }, { v: 2 }]; const pick = n > 3 ? rows[0] : rows[1]; pick.v = 7; print(`${rows[0].v} ${rows[1].v}`);", ["7 2"]);
  });
});

describe("a field asked for by its name in brackets", () => {
  const HIT = "class Foe { constructor(public hp: number) {} }";
  const F = "interface F { hp: number; log: number[] } ", Q = "let k = 0; const q: F[] = [{ hp: 9, log: [1] }, { hp: 5, log: [] }]; q[k].hp += 0; ";
  it("is what a change is asked for by, as f.hp is", () => {
    for (const hp of [".hp", "[\"hp\"]"]) expect(messages(`interface F { hp: number } program(() => { let k = 0; const q: F[] = [{ hp: 9 }, { hp: 5 }]; q[k].hp += 0; const cur = q[0]; q.push(q.shift()!); cur${hp}--; print(\`\${cur${hp}} \${q[1]${hp}}\`); });`)[0]).toMatch(/^cur \(line 1\) may be the record q\.shift\(\) takes out, and here each would have its own fields/);
    expect(messages(`class G { rows: number[][] = [[1, 2], [3, 4]]; big() { return this["rows"].filter((r) => r[0] > 1); } } program(() => { const g = new G(); let k = 0; g["rows"][k][0]++; const l = g.big(); l[0][1] = 9; print(\`\${g["rows"][0][1]}\`); });`)[0]).toMatch(/holds the rows of .*rows.* themselves in TypeScript, and here copies of them/);
  });
  it("what filter() gives is the rows themselves", async () => {
    await agree(`${Q}q.filter((f) => f["hp"] > 4).forEach((f) => { f["hp"]++; }); print(\`\${q[0]["hp"]} \${q[1].hp}\`);`, ["10 6"], F);
    await agree(`${Q}for (const f of q.filter((f) => f.hp > 5)) f["log"].push(3); print(\`\${q[0].log.length} \${q[1].log.length}\`);`, ["2 0"], F);
  });
  it("an instance's, and of a row a function took out", async () => {
    await agree("let k = 0; const q: Foe[] = [new Foe(9), new Foe(5)]; q[k].hp += 0; const cur = q[0]; q.shift(); cur[\"hp\"]--; print(`${cur[\"hp\"]} ${q[0].hp}`);", ["8 5"], HIT);
    await agree(`${Q}const take = (i: number): F => { const v = q[i]; q.splice(i, 1); return v; }; const a = take(k); a["hp"] += 3; q[0]["hp"]--; print(\`\${a["hp"]} \${q[0]["hp"]}\`);`, ["12 4"], F);
  });
});
