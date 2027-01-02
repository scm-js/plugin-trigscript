/**
 * A name for a row of a list — `const t = rows[i]`, a `for…of`'s, a parameter — is that row whatever becomes of the
 * list: in the map a row is a place, so the place is followed as the rows move, and a row that left the list is read
 * from the name's own variables.
 */
import { describe, expect, it } from "vitest";
import { agree, messages, three } from "./allThree";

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

describe("a record of a list in a task that waits, and the list moved meanwhile", () => {
  const ROWS = "const foes: Foe[] = [{ id: 1, hp: 10 }, { id: 2, hp: 20 }, { id: 3, hp: 30 }]; const burn = async (f: Foe) => { await nextFrame(); await nextFrame(); f.hp -= 1; print(`b ${f.id} ${f.hp}`); };";
  const MOBS = ROWS.replace("const foes: Foe[] = [{ id: 1, hp: 10 }, { id: 2, hp: 20 }, { id: 3, hp: 30 }]", "const foes = [new Foe(1, 10), new Foe(2, 20), new Foe(3, 30)]");
  const END = "for (let i = 0; i < 6; i++) await nextFrame(); print(foes.map((f) => `${f.id}:${f.hp}`).join(\" \"));", FOE_TYPE = "interface Foe { id: number; hp: number }";
  const agrees = (body: string, want: string[]) => agree(`${ROWS} ${body} ${END}`, want, FOE_TYPE);
  const mobs = (body: string, want: string[]) => agree(`${MOBS} ${body} ${END}`, want, FOE);
  const refused = (body: string) => messages(`${FOE_TYPE}\nprogram(async () => { ${ROWS}\n${body}\n${END} });`);
  const handed = (what: string, move: string, cure: string) => [`The task is handed ${what}, a record of foes, and ${move} on line 3 may move the records while the task runs: it would go on with another. ${cure}`];
  const lost = (move: string, cure: string) => [`f is a record of foes, and ${move} on line 3 may move the records before the task uses it on line 3: it would go on with another. ${cure}`];
  const CLASS = "Make the records instances of a class, which a task keeps.", NAME = "Give the record a name first, which goes with it: const one = foes[1]; start(run(one)).", LOOK = "Keep its id and look for the record again there, or make the records instances of a class.";

  it("a named one that is handed over goes with its name, read again by the program or not", async () => {
    await agrees("const boss = foes[1]; start(burn(boss)); foes.shift();", ["b 2 19", "2:19 3:30"]);
    await agrees("const boss = foes[2]; start(burn(boss)); foes.pop();", ["b 3 29", "1:10 2:20"]);
    await agrees("const boss = foes[0]; void burn(boss); foes.sort((a, b) => b.hp - a.hp);", ["b 1 9", "3:30 2:20 1:9"]);
    await agrees("const boss = foes[1]; start(burn(boss)); foes[1] = { id: 9, hp: 90 };", ["b 2 19", "1:10 9:90 3:30"]);
    await agrees("const boss = foes[1]; const b = boss; start(burn(b)); await nextFrame(); foes.shift();", ["b 2 19", "2:19 3:30"]);
    await agrees("const boss = foes.find((f) => f.hp > 10)!; start(burn(boss)); foes.shift();", ["b 2 19", "2:19 3:30"]);
    await agrees("const boss = foes[1]; start((async () => { await nextFrame(); await burn(boss); })()); foes.shift();", ["b 2 19", "2:19 3:30"]);
    await agree("const rs: { pos: { x: number } }[] = [{ pos: { x: 1 } }, { pos: { x: 2 } }]; const go = async (p: { x: number }) => { await nextFrame(); p.x += 5; print(`${p.x}`); }; const r = rs[1]; start(go(r.pos)); rs.shift(); await nextFrame(); await nextFrame(); print(`${rs[0].pos.x}`);", ["7", "7"]);
  });
  it("one handed over by its place is refused where the rows may move, and a name for it first is right", async () => {
    expect(refused("start(burn(foes[1])); foes.shift();")).toEqual(handed("foes[1]", "foes.shift()", NAME));
    expect(refused("void burn(foes[1]); await nextFrame(); foes.pop();")).toEqual(handed("foes[1]", "foes.pop()", NAME));
    expect(refused("start(async () => { await nextFrame(); foes.shift(); }); start(burn(foes[1]));")).toEqual(handed("foes[1]", "foes.shift()", NAME));
    await agrees("const one = foes[1]; start(burn(one)); foes.shift();", ["b 2 19", "2:19 3:30"]);
    expect(refused("let k = 0; k++; start(burn(foes[k]));")).toEqual(["The task is handed foes[k], a record at a place that is worked out while the game runs. Give it a name first, which goes with it: const one = foes[k]; start(run(one))."]);
    await agrees("let k = 0; k++; const one = foes[k]; start(burn(one)); k = 0; foes.shift();", ["b 2 19", "2:19 3:30"]);
  });
  it("one named in a loop or a function is refused too, and an instance is right", async () => {
    const loop = "let n = 0; while (n < 2) { n++; const f = foes[0]; start(burn(f)); foes.shift(); }", fn = "const go = () => { const f = foes[1]; start(burn(f)); }; go(); foes.shift();";
    expect(refused(loop)).toEqual(handed("f", "foes.shift()", CLASS));
    expect(refused(fn)).toEqual(handed("f", "foes.shift()", CLASS));
    expect(refused("const go = (f: Foe) => { start(burn(f)); }; go(foes[1]); foes.shift();")).toEqual(handed("f", "foes.shift()", CLASS));
    await mobs(loop, ["b 1 9", "b 2 19", "3:30"]);
    // (A loop written out has a name of its own in each turn.)
    await agrees("for (const n of [1, 2]) { const f = foes[0]; start(burn(f)); foes.shift(); }", ["b 1 9", "b 2 19", "3:30"]);
    expect(refused("for (const n of [1, 2]) { start(burn(foes[0])); foes.shift(); }")).toEqual(handed("foes[0]", "foes.shift()", NAME.replace("foes[1]", "foes[0]")));
    await mobs(fn, ["b 2 19", "2:19 3:30"]);
  });
  it("one a task names itself is refused when it is used after a wait, and what the message says to write is right", async () => {
    const begun = "start(async () => { const f = foes[1]; await nextFrame(); await nextFrame(); f.hp -= 1; print(`b ${f.id} ${f.hp}`); }); await nextFrame(); foes.shift();";
    expect(refused(begun)).toEqual(lost("foes.shift()", "Name it before the start() and hand it over: const f = foes[1]; start(run(f))."));
    await agrees("const f = foes[1]; start(burn(f)); await nextFrame(); foes.shift();", ["b 2 19", "2:19 3:30"]);
    const again = (body: string) => `start(async () => { await nextFrame(); ${body} }); await nextFrame(); await nextFrame(); foes.shift();`;
    expect(refused(again("const f = foes[1]; await nextFrame(); await nextFrame(); f.hp -= 1;"))).toEqual(lost("foes.shift()", LOOK));
    expect(refused(again("await burn(foes[1]);").replace("foes.shift()", "foes.pop()"))[0]).toContain("foes.pop() on line 3 may move the records before the task uses it on line 2");
    await agrees(again("const id = foes[1].id; await nextFrame(); await nextFrame(); const f = foes.find((x) => x.id === id); if (f) { f.hp -= 1; print(`b ${f.id} ${f.hp}`); }"), ["b 2 19", "2:19 3:30"]);
    await mobs(again("const f = foes[1]; await nextFrame(); await nextFrame(); f.hp -= 1; print(`b ${f.id} ${f.hp}`);"), ["b 2 19", "2:19 3:30"]);
    await mobs(again("await burn(foes[1]);"), ["b 2 19", "2:19 3:30"]);
    const loop = "let n = 0; while (n < 2) { n++; start(async () => { const f = foes[0]; await nextFrame(); await nextFrame(); f.hp -= 1; }); await nextFrame(); foes.shift(); }";
    expect(refused(loop)).toEqual(lost("foes.shift()", "Make the records instances of a class and hand the record to the task, start(run(foes[0])), which keeps it."));
    await mobs("let n = 0; while (n < 2) { n++; start(burn(foes[0])); await nextFrame(); foes.shift(); }", ["b 1 9", "b 2 19", "3:30"]);
  });
  it("nothing is refused where nothing moves the rows while the task has one", async () => {
    await agrees("foes.shift(); start(burn(foes[1]));", ["b 3 29", "2:20 3:29"]);
    await agrees("await start(burn(foes[1])); foes.shift();", ["b 2 19", "2:19 3:30"]);
    await agrees("const t = start(burn(foes[1])); print(\"on\"); await t; foes.shift();", ["on", "b 2 19", "2:19 3:30"]);
    await agrees("await burn(foes[1]); foes.shift();", ["b 2 19", "2:19 3:30"]);
    await agrees("start(burn(foes[1])); foes.push({ id: 4, hp: 40 });", ["b 2 19", "1:10 2:19 3:30 4:40"]);
    await agrees("const other = [5, 6]; start(burn(foes[1])); other.shift(); print(`${other.length}`);", ["1", "b 2 19", "1:10 2:19 3:30"]);
    await agrees("let n = 0; while (n < 2) { n++; const f = foes[1]; await start(burn(f)); } foes.shift();", ["b 2 19", "b 2 18", "2:18 3:30"]);
    await agrees("start(async () => { await nextFrame(); const f = foes[1]; f.hp -= 1; await nextFrame(); await nextFrame(); print(\"on\"); }); await nextFrame(); await nextFrame(); foes.shift();", ["on", "2:19 3:30"]);
    await agrees("start(async () => { await nextFrame(); const f = foes.shift()!; await nextFrame(); await nextFrame(); f.hp -= 1; print(`b ${f.id} ${f.hp}`); }); await nextFrame(); await nextFrame(); foes.shift();", ["b 1 9", "3:30"]);
  });
  const LAST = "const tick = async (f: Foe) => { while (true) { f.hp -= 1; await nextFrame(); } }; let n = 2; n++;";
  it("one of a task that is over by then is not refused, however the script says so", async () => {
    const turns = (end: string) => `let k = 0; while (k < 2) { k++; const t = start(burn(foes[0])); ${end} foes.shift(); }`;
    for (const end of ["await t;", "while (t.running) await nextFrame();", "do { await nextFrame(); } while (t.running);", "await until(() => !t.running);", "if (k > 5) t.cancel(); else await t;"]) await agrees(turns(end), ["b 1 9", "b 2 19", "3:30"]);
    await agrees(`${LAST} const t = start(tick(foes[1])); while (foes[1].hp > 17) await nextFrame(); t.cancel(); print(\`\${foes[1].hp}\`); foes.shift();`, ["17", "2:17 3:30"]);
    await agrees(`${LAST} let k = 0; while (k < 2) { k++; const f = foes[0], t = start(tick(f)); while (f.hp > 7 * k) await nextFrame(); if (t.running) t.cancel(); foes.shift(); }`, ["3:30"]);
    await agrees(`${LAST} let k = 0; while (true) { k++; const t = start(tick(foes[0])); await nextFrame(); if (k === 2) { t.cancel(); break; } t.cancel(); foes.shift(); } foes.shift();`, ["3:30"]);
    await agrees("let n = 2, k = 0; n++; while (k < 2) { k++; const t = start(burn(foes[0])); await nextFrame(); if (n > 5) break; await t; foes.shift(); }", ["b 1 9", "b 2 19", "3:30"]);
    // (It stops what it waits for itself, not what it started.)
    await agrees("const t = start(async () => { await burn(foes[0]); print(\"no\"); }); await nextFrame(); t.cancel(); foes.shift();", ["2:20 3:30"]);
    expect(refused("const t = start(async () => { await start(burn(foes[0])); }); await nextFrame(); t.cancel(); foes.shift();")).toEqual(handed("foes[0]", "foes.shift()", CLASS));
  });
  it("one of a task that may go on is, where a way through the script leaves it running", () => {
    const first = NAME.replace("foes[1]", "foes[0]"), go = `${LAST} const t = start(tick(foes[0])); await nextFrame();`;
    for (const body of [`${go} if (n > 5) t.cancel(); foes.shift();`, `${go} foes.shift(); t.cancel();`, `${go} while (t.running) { if (n > 2) break; await nextFrame(); } foes.shift();`, `${go} while (t.running && n > 5) await nextFrame(); foes.shift();`,
      `${go} const u = start(burn(foes[2])); u.cancel(); foes.shift();`.replace("foes[2]", "foes[0]"), `${LAST} const ts = [start(tick(foes[0]))]; await nextFrame(); const t = ts.length; if (t) foes.shift();`]) expect(refused(body)[0], body).toEqual(handed("foes[0]", "foes.shift()", first)[0]);
    // (Left by a break, a continue, a return or an error while the task runs.)
    for (const jump of ["if (k > 1) break;", "if (k === 1) continue;"]) for (const end of ["await t;", "t.cancel();"]) expect(refused(`let k = 0; while (k < 3) { k++; if (k === 2) foes.shift(); const t = start(burn(foes[0])); await nextFrame(); ${jump} ${end} } foes.shift();`), jump).toEqual(handed("foes[0]", "foes.shift()", CLASS));
    expect(refused("let n = 2; n++; const go = async () => { const t = start(burn(foes[0])); await nextFrame(); if (n > 1) return; await t; }; await go(); foes.shift();")).toEqual(handed("foes[0]", "foes.shift()", CLASS));
    expect(refused("let n = 2; n++; try { const t = start(burn(foes[0])); await nextFrame(); if (n === 3) throw new Error(\"x\"); await t; } catch { print(\"c\"); } foes.shift();")).toEqual(handed("foes[0]", "foes.shift()", first));
    expect(refused("let t = start(burn(foes[0])); await nextFrame(); t = start(burn(foes[0])); await t; foes.shift();")).toEqual([handed("foes[0]", "foes.shift()", first)[0], handed("foes[0]", "foes.shift()", first)[0]]);
    expect(refused("const t = start(async () => { await start(burn(foes[0])); }); start(async () => { await nextFrame(); t.cancel(); }); await t; foes.shift();")).toEqual(handed("foes[0]", "foes.shift()", CLASS));
  });
  it("one a task uses only before its first wait is not refused where the rows move after one", async () => {
    const HIT = "const hit = async (f: Foe) => { f.hp -= 5; print(`h ${f.id} ${f.hp}`); await nextFrame(); await nextFrame(); print(\"on\"); }; let n = 2; n++;", first = NAME.replace("foes[1]", "foes[0]");
    await agrees(`${HIT} start(hit(foes[0])); await nextFrame(); foes.shift();`, ["h 1 5", "on", "2:20 3:30"]);
    await agrees(`${HIT} let k = 0; while (k < 2) { k++; start(hit(foes[0])); await nextFrame(); await nextFrame(); await nextFrame(); foes.shift(); }`, ["h 1 5", "on", "h 2 15", "on", "3:30"]);
    await agrees(`const go = async ({ id, hp }: Foe) => { await nextFrame(); await nextFrame(); print(\`\${id} \${hp}\`); }; foes[0].hp++; start(go(foes[0])); await nextFrame(); foes.shift();`, ["1 11", "2:20 3:30"]);
    for (const body of ["start(hit(foes[0])); foes.shift();", "start(hit(foes[0])); await until(() => n > 1); foes.shift();", "start(hit(foes[0])); await sleep(frames(n - 3)); foes.shift();", "start(async () => { await nextFrame(); foes.shift(); }); await nextFrame(); start(hit(foes[0])); await nextFrame();"]) expect(refused(`${HIT} ${body}`), body).toEqual(handed("foes[0]", "foes.shift()", first));
    expect(refused(`${HIT} let k = 0; while (k < 3) { k++; if (k === 2) foes.shift(); start(hit(foes[0])); if (k === 1) continue; await nextFrame(); }`)).toEqual(handed("foes[0]", "foes.shift()", CLASS));
    expect(refused(`${HIT.replace("print(\"on\")", "print(`${f.hp}`)")} start(hit(foes[0])); await nextFrame(); foes.shift();`)).toEqual(handed("foes[0]", "foes.shift()", first));
  });
  it("one a task keeps under something else before its first wait is refused, and one it only asks is not", async () => {
    const first = NAME.replace("foes[1]", "foes[0]"), run = (task: string, top = "") => `${top} const hit = async (f: Foe) => { ${task} }; start(hit(foes[0])); await nextFrame(); foes.shift();`, W = "await nextFrame(); await nextFrame();";
    for (const body of [run(`const b = new Burn(f); b.tick(); ${W} b.tick();`, "class Burn { constructor(public on: Foe) {} tick() { this.on.hp -= 2; } }"), run(`const shot = { at: f, power: 3 }; ${W} shot.at.hp -= shot.power;`), run(`for (const q of [f]) { q.hp--; ${W} q.hp -= 5; }`),
      run("for (const id of steps(f)) { print(`${id}`); await nextFrame(); }", "function* steps(f: Foe) { for (let i = 0; i < 3; i++) { f.hp--; yield f.id; } }"), run(`const t = new Later(() => { f.hp--; }); ${W} t.fire();`, "class Later { constructor(public go: () => void) {} fire() { this.go(); } }"),
      run(`const go = () => { f.hp--; }; go(); ${W} go();`)]) expect(refused(body), body).toEqual(handed("foes[0]", "foes.shift()", first));
    expect(refused("const go = async (f: Foe) => { const shot = { at: f }; foes.shift(); shot.at.hp--; }; start(go(foes[0]));")).toEqual(handed("foes[0]", "foes.shift()", first));
    await agrees(run(`hurt(f, 3); [1, 2].forEach((i) => { f.hp -= i; }); const go = () => { f.hp--; }; go(); const { id, hp } = f, was = { ...f }; ${W} print(\`\${id} \${hp} \${was.hp}\`);`, "const hurt = (q: Foe, by: number) => { q.hp -= by; if (q.hp < 0) print(`${q.id} fell`); };"), ["1 3 3", "2:20 3:30"]);
    // (A record in the record, whose own fields nothing changes.)
    const parts = (one: string) => `const rs: { pos: { x: number } }[] = [{ pos: { x: 1 } }, { pos: { x: 2 } }]; const go = async (r: { pos: { x: number } }) => { ${W} r.pos.x += 5; print(\`\${r.pos.x}\`); }; ${one} await nextFrame(); rs.shift();`;
    expect(refused(parts("start(go(rs[0]));"))[0]).toContain("The task is handed rs[0], a record, and rs.shift() on line 3 may move the records while the task runs");
    await agrees(parts("const one = rs[0]; start(go(one));"), ["6", "1:10 2:20 3:30"]);
  });
  it("one is where an earlier turn of the same start(), or what it left running, moves the rows before the task begins", async () => {
    const EAT = "const eat = async (f: Foe) => { f.hp--; print(`e ${f.id}`); await nextFrame(); foes.shift(); };", MOVE = "const move = async () => { await nextFrame(); foes.shift(); };";
    for (const body of [`${EAT} let k = 0; while (k < 2) { k++; start(eat(foes[0])); await nextFrame(); foes.shift(); }`, `${EAT} const turn = async () => { start(eat(foes[0])); await nextFrame(); foes.shift(); }; await turn(); await turn();`,
      `${MOVE} const turn = async () => { const t = start(burn(foes[0])); await t; start(move()); }; await turn(); await turn();`]) expect(refused(body), body).toEqual(handed("foes[0]", "foes.shift()", CLASS));
    await agrees(`${EAT} start(eat(foes[0])); await nextFrame(); foes.shift();`, ["e 1", "3:30"]);
    await agrees(`${MOVE} const turn = async () => { const t = start(burn(foes[0])); await t; const u = start(move()); await u; }; await turn(); await turn();`, ["b 1 9", "b 2 19", "3:30"]);
    // (A race may be over before what it stops has waited.)
    const HIT = "const hit = async (f: Foe) => { f.hp -= 5; print(`h ${f.id}`); await nextFrame(); print(\"on\"); }; const strike = async () => { start(hit(foes[0])); await nextFrame(); };";
    expect(refused(`${HIT} await Promise.race([strike(), until(() => foes.length > 2)]); foes.shift();`)).toEqual(handed("foes[0]", "foes.shift()", CLASS));
    await agrees(`${HIT} await strike(); foes.shift();`, ["h 1", "on", "2:20 3:30"]);
  });
  it("one is not for an error nothing catches, nor for a break past all that moves the rows", async () => {
    const MUST = "const must = (ok: boolean) => { if (!ok) throw new Error(\"no\"); };", turns = (between: string, label = "", after = "") => `let k = 0; ${label} while (k < 2) { k++; const t = start(burn(foes[0])); ${between} await t; foes.shift(); } ${after}`;
    await agrees(`${MUST} ${turns("must(k > 0);")}`, ["b 1 9", "b 2 19", "3:30"]);
    await agrees(turns("if (foes.length < 2) throw new Error(\"none left\");"), ["b 1 9", "b 2 19", "3:30"]);
    await agrees(`${MUST} try { must(foes.length > 5); } catch { print("c"); } ${turns("must(k > 0);")}`, ["c", "b 1 9", "b 2 19", "3:30"]);
    await agrees(turns("for (const f of foes) { if (f.hp > 300) break game; }", "game:"), ["b 1 9", "b 2 19", "3:30"]);
    const out = "for (const f of foes) { if (f.hp > 3) break game; }";
    for (const body of [turns(out, "game:", "foes.shift();"), turns(out.replace("break", "continue"), "game:"), turns(`if (k === 1) break; ${out}`, "game:", "foes.shift();"), `let n = 0; while (n < 2) { n++; ${turns(out, "game:")} }`]) expect(refused(body), body).toEqual(handed("foes[0]", "foes.shift()", CLASS));
    const go = `${MUST} const go = async () => { const t = start(burn(foes[0])); await nextFrame(); must(foes.length > 5); await t; };`;
    for (const end of ["try { await go(); } catch { print(\"c\"); } foes.shift();", "const u = start(go()); try { await u; } catch { print(\"c\"); } foes.shift();", "const u = start(go()); while (u.running) await nextFrame(); foes.shift();"]) expect(refused(`${go} ${end}`), end).toEqual(handed("foes[0]", "foes.shift()", CLASS));
  });
  it("a part of one that is handed on is not refused for a list it is not from", async () => {
    const two = (move: string, calls = "go(foes[0].pos); go(foes[1].pos);") => `interface Pos { x: number }\nprogram(async () => { const foes: { id: number; pos: Pos }[] = [{ id: 1, pos: { x: 1 } }, { id: 2, pos: { x: 2 } }], shots: { pos: Pos }[] = [{ pos: { x: 5 } }, { pos: { x: 6 } }];\nconst walk = async (p: Pos) => { for (let k = 0; k < 3; k++) { p.x += 10; await nextFrame(); } print(\`\${p.x}\`); };\nconst go = (p: Pos) => { start(walk(p)); }; ${calls} await nextFrame(); ${move} for (let i = 0; i < 4; i++) await nextFrame(); });`;
    const got = await three(two("shots.shift();"));
    expect(got).toEqual({ js: ["31", "32"], sim: ["31", "32"], map: ["31", "32"], faults: [] });
    const said = (move: string) => [`The task is handed p, a record, and ${move} on line 4 may move the records while the task runs: it would go on with another. Make what is handed over an instance of a class of its own, which a task keeps.`];
    expect(messages(two("foes.shift();"))).toEqual(said("foes.shift()"));
    expect(messages(two("shots.shift();", "go(foes[0].pos); go(shots[1].pos);"))).toEqual(said("shots.shift()"));
  });
  it("what is said to write is what was written, or the place or the field meant, and it is right", async () => {
    expect(refused("const weakest = () => foes[1]; start(burn(weakest())); await nextFrame(); foes.shift();")).toEqual(handed("weakest()", "foes.shift()", NAME.replace("foes[1]", "weakest()")));
    await agrees("const weakest = () => foes[1]; const one = weakest(); start(burn(one)); await nextFrame(); foes.shift();", ["b 2 19", "2:19 3:30"]);
    const place = "Name it by its place, not by a pattern, and the name goes with it: const b = foes[1];";
    expect(refused("const [a, b] = foes; start(burn(b)); await nextFrame(); foes.shift();")).toEqual(handed("b", "foes.shift()", place));
    expect(refused("const [a, b] = foes; const one = b; start(burn(one)); await nextFrame(); foes.shift();")).toEqual(handed("one", "foes.shift()", place));
    await agrees("const b = foes[1]; const one = b; start(burn(one)); await nextFrame(); foes.shift();", ["b 2 19", "2:19 3:30"]);
    const part = (pos: string, body: string) => `class Pos { x = 0; }\nclass F { pos = ${pos}; constructor(public id: number) {} }\nprogram(async () => { const foes = [new F(1), new F(2), new F(3)]; const walk = async (p: { x: number }) => { for (let k = 0; k < 3; k++) { p.x += 10; await nextFrame(); } print(\`\${p.x}\`); };\n${body} for (let i = 0; i < 6; i++) await nextFrame(); });`;
    const loop = "let k = 0; while (k < 2) { k++; const b = foes[0]; start(walk(b.pos)); await nextFrame(); foes.shift(); }", both = (src: string) => three(src).then((r) => { expect(r.map).toEqual(r.js); expect(r.sim).toEqual(r.js); return r.js; });
    expect(messages(part("{ x: 0 }", loop))).toEqual(["The task is handed b.pos, a record of foes, and foes.shift() on line 4 may move the records while the task runs: it would go on with another. Make pos an instance of a class of its own, pos = new Pos(), which a task keeps."]);
    expect(await both(part("new Pos()", loop))).toEqual(["30", "30"]);
    // (By way of a function, which was built and went on with another's.)
    expect(messages(part("{ x: 0 }", "const go = (q: { x: number }) => { start(walk(q)); }; go(foes[0].pos); await nextFrame(); foes.shift();"))).toEqual(["The task is handed q, a record, and foes.shift() on line 4 may move the records while the task runs: it would go on with another. Make what is handed over an instance of a class of its own, which a task keeps."]);
    // (Of an instance that needs nothing, nothing is said beside what is wrong.)
    const two = "start(async () => { const f = foes[1]; await nextFrame(); f.id += 5; print(`${f.id}`); }); start(walk(foes[0].pos)); await nextFrame(); foes.reverse();";
    expect(messages(part("{ x: 0 }", two))).toEqual(["The task is handed foes[0].pos, a record, and foes.reverse() on line 4 may move the records while the task runs: it would go on with another. Give the record a name first, which goes with it: const one = foes[0].pos; start(run(one))."]);
    expect(await both(part("{ x: 0 }", two.replace("start(walk(foes[0].pos))", "const one = foes[0].pos; start(walk(one))")))).toEqual(["7", "30"]);
  });
  it("an event's handler that waits is a task, and one that does not is not", () => {
    const on = (handler: string, rest = "") => messages(`${FOE_TYPE}\nprogram(async () => { ${ROWS}\non.killed({ owner: P8 }, ${handler}); ${rest}\nwhile (true) await nextFrame(); }, { owner: P1 });`);
    const USE = "async () => { const f = foes[1]; await nextFrame(); await nextFrame(); f.hp -= 1; }", MOVE = "await nextFrame(); foes.shift();";
    expect(on(USE, MOVE)).toEqual(lost("foes.shift()", LOOK));
    expect(on(`${USE}, { max: 1 }`, MOVE)).toEqual(lost("foes.shift()", LOOK));
    expect(on(USE.replace(" }", " foes.shift(); }"))).toEqual(lost("foes.shift()", LOOK));
    expect(on("async () => { await burn(foes[1]); }", MOVE)[0]).toContain("f is a record of foes, and foes.shift() on line 3");
    expect(on("() => { start(burn(foes[1])); foes.shift(); }")).toEqual(handed("foes[1]", "foes.shift()", CLASS));
    for (const [handler, rest = ""] of [[USE], [`${USE.replace(" }", " foes.shift(); }")}, { max: 1 }`], ["() => { const f = foes[1]; f.hp -= 1; }", MOVE], ["() => { start(burn(foes[1])); }"], ["() => { foes.shift(); }", "const one = foes[1]; start(burn(one));"],
      ["async () => { const f = foes.shift(); if (!f) return; await nextFrame(); f.hp -= 1; }"], ["async () => { const id = foes[1].id; await nextFrame(); const f = foes.find((x) => x.id === id); if (f) f.hp -= 1; }", MOVE]]) expect(on(handler, rest), handler).toEqual([]);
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
