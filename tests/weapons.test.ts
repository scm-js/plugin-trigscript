/**
 * Weapons of a map's own (`compiler/weapons.ts`), the fields of `stats()` they are made of, the damage table, the warnings
 * about what the game does without a word, and `sim.hit()`. The lifted game's side: `probes/game-weapons.ts`, which fires
 * them, and `probes/game-hits.ts`.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { ProgramSimulation, simulatePrograms } from "../compiler/simulateIr";
import { SPARE_WEAPONS, TABLE_FIELDS } from "../compiler/tables";
import { tableStart, type TestWorld } from "../compiler/testing";
import { TURRET, weaponOfType } from "../compiler/weapons";
import { startStats, startTables } from "../startTables";
import { defaultLib } from "../bundle/lib.mjs";
import { OWN } from "./randomRun";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames();
const compile = (source: string, names = NAMES) => compileScript(ts, { "main.ts": source }, names, { lib: LIB, own: OWN });
const errors = (source: string, names = NAMES) => compile(source, names).diagnostics.map((d) => d.message);
const warnings = (source: string, names = NAMES) => { const r = compile(source, names); expect(r.diagnostics.map((d) => d.message)).toEqual([]); return r.hints.filter((h) => h.label === "check this weapon" || h.label === "in percent").map((h) => `${h.line}: ${h.note}`); };
const ok = (r: CompileResult) => { expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]); expect(r.ownRefusal).toBeUndefined(); return r; };

/** What a script prints in the simulator and on a built map, over a game's memory of the test's own: [address, bytes a cell, index, value]. */
function printed(source: string, cells: [number, 1 | 2 | 4, number, number][], frames = 4) {
  const r = ok(compile(source)), memory = new Map<number, number>();
  for (const [base, size, index, value] of cells) for (let k = 0; k < size; k++) {
    const a = base + size * index + k, at = a & ~3, shift = 8 * (a & 3);
    memory.set(at, (((memory.get(at) ?? 0) & ~(0xff << shift)) | (((value >>> (8 * k)) & 0xff) << shift)) >>> 0);
  }
  const built = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  const walked = walkBuiltMap(built.chk, built.stats.players!, built.stats.entries!, frames, memory);
  return { map: walked.printed.map((p) => p.text), byte: walked.byte, word: (a: number) => walked.byte(a) | (walked.byte(a + 1) << 8), r };
}

const RIFLE = 0, CANNON = 80, MINE = SPARE_WEAPONS[0];
const DAMAGE = 0x656eb0, BONUS = 0x657678, RANGE = 0x657470, COOLDOWN = 0x656fb8, EFFECT = 0x6566f8, TYPE = 0x657258, ANGLE = 0x656990, FLAGS = 0x657998, INNER = 0x656888, MIDDLE = 0x6570c8, OUTER = 0x657780;

describe("defineWeapon", () => {
  it("copies the game's own numbers before any program runs, and puts the script's over them", () => {
    const { map, byte, word } = printed(`
const mine = defineWeapon({ from: weapons.GaussRifle, damage: 60, damageType: "explosive" });
program(() => {
  stats(weapons.GaussRifle).damage = 77;
  print(\`\${stats(mine).damage} \${stats(mine).bonus} \${stats(mine).range} \${stats(mine).cooldown}\`);
});`, [[DAMAGE, 2, RIFLE, 6], [BONUS, 2, RIFLE, 513], [RANGE, 4, RIFLE, 0x1234], [COOLDOWN, 1, RIFLE, 15], [EFFECT, 1, RIFLE, 1], [TYPE, 1, RIFLE, 3], [ANGLE, 1, RIFLE, 16], [RANGE, 4, MINE, 0xffffffff], [DAMAGE, 2, MINE, 0xffff], [DAMAGE, 2, MINE - 1, 0xabcd], [COOLDOWN, 1, MINE - 1, 0x5a]]);
    expect(map).toEqual([`60 513 ${0x1234} 15`]);
    expect([byte(EFFECT + MINE), byte(TYPE + MINE), byte(ANGLE + MINE), word(FLAGS + 2 * MINE), word(DAMAGE)]).toEqual([1, 1, 16, 3, 77]);
    // (What lies beside its cells is as it was.)
    expect([word(DAMAGE + 2 * (MINE - 1)), byte(COOLDOWN + MINE - 1)]).toEqual([0xabcd, 0x5a]);
  });

  it("one made from another has what that one was given", () => {
    const { map } = printed(`
const first = defineWeapon({ from: weapons.GaussRifle, damage: 60 });
const second = defineWeapon({ from: first, bonus: 9, upgrade: upgrades.TerranInfantryWeapons });
program(() => { print(\`\${stats(second).damage} \${stats(second).bonus} \${stats(second).range}\`); });`, [[DAMAGE, 2, RIFLE, 6], [BONUS, 2, RIFLE, 1], [RANGE, 4, RIFLE, 128]]);
    expect(map).toEqual(["60 9 128"]);
  });

  it("aims a fixed tower's all round, and gives radii their effect", () => {
    const { byte, word } = printed(`
const tower = defineWeapon({ from: weapons.GaussRifle, splash: [20, 40, 60] });
program(() => { stats(units.ProtossPhotonCannon).groundWeapon = tower; });`, [[ANGLE, 1, RIFLE, 16], [EFFECT, 1, RIFLE, 1]]);
    expect([byte(ANGLE + MINE), byte(EFFECT + MINE), word(INNER + 2 * MINE), word(MIDDLE + 2 * MINE), word(OUTER + 2 * MINE)]).toEqual([128, 3, 20, 40, 60]);
  });

  it("is small: a trigger a byte copied, whatever the number of weapons", () => {
    const size = (n: number) => { const r = ok(compile(`${Array.from({ length: n }, (_, i) => `const w${i} = defineWeapon({ from: weapons.GaussRifle, damage: ${i} });`).join("\n")}\nprogram(() => { ${Array.from({ length: n }, (_, i) => `stats(units.TerranMarine).groundWeapon = w${i};`).join(" ")} });`)); const b = buildOwnMap({ chk: scenario(), compiled: r }); if (isRefused(b)) throw new Error(b.refused); return b.chk.length; };
    const none = size(0), one = size(1), all = size(14);
    expect(one - none).toBeLessThan(20_000);
    expect(all - none).toBeLessThan(150_000);
  });

  it("takes a unit type for what it attacks with", () => {
    const writes = (from: string) => ok(compile(`const w = defineWeapon({ from: ${from} }); program(() => { stats(units.TerranGhost).groundWeapon = w; });`)).ir.at(-1)!.body;
    const plain = (body: unknown) => JSON.stringify(body, (k, v) => (k === "at" || k === "label" ? undefined : v));
    expect(plain(writes("units.ProtossPhotonCannon"))).toBe(plain(writes("weapons.STSPhotonCannon")));
    expect(plain(writes("units.TerranGoliath"))).toBe(plain(writes("weapons.TwinAutocannons")));
    expect(plain(writes("units.ZergSporeColony"))).toBe(plain(writes("weapons.SeekerSpores")));
  });

  it("asks what `from` is where its type is not known, and takes no other weapon for it", () => {
    for (const source of ["const [g] = [{ from: units.ZergMutalisk }].map(defineWeapon);", "const mk = defineWeapon; const g = mk({ from: units.ZergMutalisk });", "const g = defineWeapon({ from: units.ZergMutalisk } as any);"]) expect(errors(source)).toEqual([expect.stringContaining("whether from is a weapon or a unit type")]);
    expect(errors("const [g] = [{ from: units.ZergMutalisk }].map((r) => defineWeapon(r));")).toEqual([]);
  });

  it("refuses the two spells whose hit ends the game when a unit's own weapon lands it, unless it is given another effect", () => {
    for (const spell of ["MindControl", "Feedback"]) {
      expect(errors(`const g = defineWeapon({ from: weapons.${spell}, projectile: weapons.GaussRifle });`)).toEqual([expect.stringContaining(`the hit of weapons.${spell} is a spell's`)]);
      expect(errors(`const g = defineWeapon({ from: weapons.${spell}, projectile: weapons.GaussRifle, effect: "normal" });`)).toEqual([]);
    }
  });

  it("leaves a script's own names alone: each new one, as a type, as a value and beside a type", () => {
    const names = ["AttackFilter", "DamageStats"];
    for (const name of names) {
      expect(errors(`type ${name} = { min: number };\nconst a: ${name} = { min: 2 };\nprogram(() => { print(\`\${a.min}\`); });`), name).toEqual([]);
      expect(errors(`interface ${name} { min: number }\nconst a: ${name} = { min: 2 };\nprogram(() => { print(\`\${a.min}\`); });`), name).toEqual([]);
    }
    // (A file of its own with an interface of the library's name adds to it, as it always did.)
    expect(errors("interface WeaponStats { mine?: number }\nprogram(() => { stats(weapons.GaussRifle).damage = 2; });")).toEqual([]);
    expect(errors("interface Mine { n: number }\nconst damageTable: Mine = { n: 3 };\nfunction defineWeapon(m: Mine) { return m.n; }\nprogram(() => { print(`${damageTable.n} ${defineWeapon(damageTable)}`); });")).toEqual([]);
  });

  it("of a data table or a function of the script's own, also beside a second file, and where a file that imports the library's still has it", () => {
    const files = (f: Record<string, string>) => compileScript(ts, f, NAMES, { lib: LIB, own: OWN }).diagnostics.map((d) => `${d.file}:${d.line} ${d.message}`);
    const test = `import { test } from "trigscript";\ntest("t", (sim) => { sim.frames(2); });`;
    expect(files({ "main.ts": "type Row = { a: number };\nconst damageTable: Row = { a: 5 };\nprogram(() => { print(`${damageTable.a}`); });", "main.test.ts": test })).toEqual([]);
    expect(files({ "main.ts": "type Row = { a: number };\nfunction defineWeapon(n: Row) { return n.a + 1; }\nprogram(() => { print(`${defineWeapon({ a: 2 })}`); });", "main.test.ts": test })).toEqual([]);
    expect(files({ "main.ts": "type Row = { a: number };\nconst n = 1, damageTable: Row[] = [{ a: 5 }];\nprogram(() => { print(`${damageTable[0].a + n}`); });", "main.test.ts": test })).toEqual([]);
    expect(files({ "main.ts": "type Row = { a: number };\nconst damageTable: Row = { a: 5 };\nprogram(() => { print(`${damageTable.a}`); });\nprogram(() => { stats(defineWeapon2).damage = 3; });\nconst defineWeapon2 = weapons.GaussRifle;", "b.ts": `import { damageTable, defineWeapon, program, weapons } from "trigscript";\nconst w = defineWeapon({ from: weapons.GaussRifle });\nprogram(() => { damageTable.normal.small = 50; });` })).toEqual([]);
    // (One that only uses the library's has it.)
    expect(files({ "main.ts": "type Row = { a: number };\nconst gun = defineWeapon({ from: weapons.GaussRifle });\nconst r: Row = { a: 5 };\nprogram(() => { damageTable.normal.small = r.a; stats(units.TerranMarine).groundWeapon = gun; });", "main.test.ts": test })).toEqual([]);
  });

  it("a borrowed shot: what the hover says of a Mutalisk's", () => {
    const doc = TABLE_FIELDS.weapon.find((f) => f.name === "projectile")!.doc;
    expect(doc).toContain("weapons.GlaveWurm's bounces to two more units.");
  });

  it("is called by where it was defined", () => {
    expect(errors(`const g = defineWeapon({ from: weapons.GaussRifle });\nprogram(() => { stats(g).damage = 100000; });`)).toEqual([expect.stringContaining("stats(the weapon defined on line 1).damage holds")]);
  });

  it("is not one of the script's programs", () => {
    const r = ok(compile(`const w = defineWeapon({ from: weapons.GaussRifle }); program(() => { stats(units.TerranGhost).groundWeapon = w; });`));
    expect(r.programs.map((p) => p.unlisted ?? false)).toEqual([false, true]);
    expect(r.ir).toHaveLength(2);
  });

  it("refuses what cannot be, in a sentence", () => {
    expect(errors("const w = defineWeapon({ from: weapons.GaussRifle, damage: 1.5 });")).toEqual(["defineWeapon(): damage is a whole number from 0 to 65535, known when the script is built."]);
    expect(errors("const w = defineWeapon({ from: weapons.GaussRifle, splash: [3, 2, 1] });")).toEqual(["defineWeapon(): splash goes outwards, inner ≤ middle ≤ outer: not [3, 2, 1]."]);
    expect(errors("const w = defineWeapon({ from: weapons.None });")).toEqual(["defineWeapon(): from is a weapon, and weapons.None is none."]);
    expect(errors("const w = defineWeapon({ from: units.TerranCivilian });")[0]).toContain("units.TerranCivilian has no weapon to start from");
    expect(errors("const many = Array.from({ length: 15 }, () => defineWeapon({ from: weapons.GaussRifle }));")).toEqual(["defineWeapon(): the game has room for 14 weapons of a map's own, and this is one more."]);
    expect(errors("program(() => { const w = defineWeapon({ from: weapons.GaussRifle }); stats(w).damage = 5; });")[0]).toContain("defineWeapon() goes at the top of a file, outside the programs");
    expect(errors("const w = defineWeapon({ from: weapons.GaussRifle }); program(() => { stats(weapons.Unknown118).damage = 5; stats(w).damage = 5; });")).toEqual([expect.stringContaining("weapons.Unknown118 is one of the spare weapons defineWeapon() hands out")]);
  });

  it("copies the running game's numbers under a data set, and leaves its weapons alone", () => {
    const names = { ...NAMES, dataSet: { name: "Test Mod", spareWeapons: [120, 121] } };
    const r = ok(compile("const w = defineWeapon({ from: weapons.GaussRifle, damage: 5 }); program(() => { stats(units.TerranGhost).groundWeapon = w; });", names));
    expect(JSON.stringify(r.ir[1].body)).toContain(`"index":120`);
    expect(errors("const many = [1, 2, 3].map((n) => defineWeapon({ from: weapons.GaussRifle, damage: n }));", names)).toEqual([expect.stringContaining("Test Mod")]);
    // Which weapon a type has is the set's to say.
    expect(errors("const w = defineWeapon({ from: units.TerranMarine });", names)).toEqual([expect.stringContaining("not known with Test Mod in use")]);
  });
});

describe("the fields", () => {
  it("are written as words, choices of words, radii and weapons", () => {
    const { byte, word } = printed(`program(() => {
  const w = stats(weapons.STSPhotonCannon);
  w.effect = stats(weapons.GaussRifle).damage > 5 ? "splashAll" : "plague"; w.damageType = "ignoreArmor"; w.splash = [1, 2, 300];
  stats(units.TerranMarine).size = "large"; stats(units.TerranGhost).size = 2; stats(units.TerranVulture).size = stats(weapons.GaussRifle).damage > 5 ? "small" : "medium";
  stats(units.TerranMarine).acquisitionRange = 9;
});`.replace("const w = stats(weapons.STSPhotonCannon);", "").replaceAll("w.", "stats(weapons.STSPhotonCannon)."), []);
    expect([byte(EFFECT + CANNON), byte(TYPE + CANNON), word(OUTER + 2 * CANNON)]).toEqual([11, 4, 300]);
    expect([0, 1, 2].map((t) => byte(0x662180 + t))).toEqual([3, 2, 2]);
    expect(byte(0x662db8)).toBe(9);
  });

  it("hold a size worked out in the game to the four there are", () => {
    const { byte } = printed("program(() => { let n = 9; stats(units.TerranMarine).size = n; n = 2; stats(units.TerranGhost).size = n; });", []);
    expect([byte(0x662180), byte(0x662181)]).toEqual([3, 2]);
  });

  it("say what they take", () => {
    expect(errors(`program(() => { stats(units.TerranMarine).size = 4; });`)).toEqual(["stats(units.TerranMarine).size holds 0 … 3, not 4."]);
    // (One tile more ends the game as such a unit comes onto the map; a sight meant in pixels does too.)
    expect(errors(`program(() => { stats(units.TerranMarine).sight = 11; stats(units.TerranMarine).sight = 12; });`)).toEqual(["stats(units.TerranMarine).sight holds 0 … 11 tiles, not 12."]);
    expect(errors(`program(() => { const e = stats(weapons.GaussRifle).effect; if (e == "splash") print("a"); });`)[0]).toContain("stats(weapons.GaussRifle).effect can be set but not read");
    expect(errors(`program(() => { stats(weapons.GaussRifle).splash = [30, 20, 10]; });`)[0]).toContain("inner ≤ middle ≤ outer");
    expect(errors(`program(() => { stats(weapons.GaussRifle).splash = [1, 2, minerals(P1)]; });`)[0]).toContain("three whole numbers of pixels known when the script is built");
    expect(errors(`program(() => { stats(weapons.GaussRifle).projectile = weapons.PsiBlades; });`)[0]).toContain("no shot another gun could fire");
    expect(errors(`program(() => { stats(weapons.GaussRifle).effect = "irradiate"; });`)).toHaveLength(1);
  });

  it("of a Goliath or a Siege Tank are its turret's", () => {
    const { byte, map } = printed(`program(() => {
  stats(units.TerranGoliath).groundWeapon = weapons.GaussRifle; stats(units.TerranSiegeTankTankMode).groundWeapon = weapons.C10CanisterRifle;
  print(\`\${stats(units.TerranGoliath).groundWeapon} \${stats(units.GoliathTurret).groundWeapon}\`);
});`, [[0x6636b8, 1, 3, 130], [0x6636b8, 1, 4, 11], [0x6636b8, 1, 5, 130], [0x6636b8, 1, 6, 27]]);
    expect([3, 4, 5, 6].map((t) => byte(0x6636b8 + t))).toEqual([130, 0, 130, 2]);
    expect(map).toEqual(["0 0"]);
  });
});

describe("damageTable", () => {
  it("is in percent, in the simulator and on the map", () => {
    const source = `program(() => {
  print(\`\${damageTable.explosive.small} \${damageTable.concussive.large} \${damageTable.normal.medium}\`);
  damageTable.explosive.small = 150; damageTable.concussive.large += 75; damageTable.ignoreArmor.large = 37.5;
  print(\`\${damageTable.explosive.small} \${damageTable.concussive.large} \${damageTable.explosive.medium}\`);
});`;
    const said = ["50 25 100", "150 100 75"], cell = (t: number, s: number) => 0x515b88 + 4 * (5 * t + s);
    const sim = simulatePrograms(ok(compile(source)).ir, 3, { strings: compile(source).strings });
    expect(sim.events.filter((e) => e.text !== undefined).map((e) => e.text)).toEqual(said);
    const { map, word } = printed(source, [[cell(1, 1), 4, 0, 128], [cell(1, 2), 4, 0, 192], [cell(2, 3), 4, 0, 64], [cell(3, 2), 4, 0, 256]]);
    expect(map).toEqual(said);
    expect([word(cell(1, 1)), word(cell(2, 3)), word(cell(4, 3))]).toEqual([384, 256, 96]);
  });

  it("refuses what is not a percentage, and a write outside a program", () => {
    expect(errors("program(() => { damageTable.normal.small = -5; damageTable.normal.small = 20000; });")).toEqual(["damageTable.normal.small is a percentage from 0 to 10000, not -5.", "damageTable.normal.small is a percentage from 0 to 10000, not 20000."]);
    expect(errors("damageTable.normal.small = 150;")).toEqual(["damageTable.normal.small is written while the game runs: inside program(), program(() => { damageTable.normal.small = 150; })."]);
  });

  it("goes at the top of a file, a value of the program in it or not", () => {
    for (const body of ["let d = 5; d += random(5); const w = defineWeapon({ from: weapons.GaussRifle, damage: d }); stats(units.TerranMarine).groundWeapon = w;", "stats(units.TerranMarine).groundWeapon = defineWeapon({ from: weapons.GaussRifle, damage: 30 });"])
      expect(errors(`program(() => { ${body} });`)[0]).toMatch(/^defineWeapon\(\) goes at the top of a file, outside the programs/);
    expect(errors("program(() => { let d = 5; d++; const w = defineWeapon({ from: weapons.GaussRifle, damage: d }); });")[0]).toContain("stats(w).damage = d;");
  });
});

describe("warnings", () => {
  const program = (body: string) => `program(() => { ${body} });`;
  it("name the line to write", () => {
    const says = (source: string, ...parts: string[]) => { const w = warnings(source); expect(w, source).toHaveLength(parts.length); parts.forEach((p, i) => expect(w[i]).toContain(p)); };
    says(program(`stats(weapons.GaussRifle).effect = "splash";`), "stats(weapons.GaussRifle).splash = [20, 40, 60]");
    says(program(`stats(weapons.GaussRifle).splash = [10, 20, 30];`), `stats(weapons.GaussRifle).effect = "splash"`);
    says(program(`stats(weapons.GaussRifle).factor = 3;`), "stats(weapons.GaussRifle).factor = 2");
    says(program(`stats(weapons.LongboltMissile).bonus = 5;`), "stats(weapons.LongboltMissile).upgrade = upgrades.");
    says(program(`stats(weapons.GaussRifle).range = 300;`), "stats(units.TerranMarine).acquisitionRange = 10");
    says(program(`stats(weapons.PsiBlades).effect = "ensnare";`), "on.attacked()");
    // (The game counts a range upgrade for these two: Schezar looks 8 tiles, Fenix 6, and any gun of his reaches 2 further.)
    says(`const w = defineWeapon({ from: weapons.TwinAutocannons, damage: 40 });\n${program("stats(units.AlanSchezarGoliath).groundWeapon = w;")}`);
    says(`const w = defineWeapon({ from: weapons.TwinAutocannons, range: 320 });\n${program("stats(units.AlanSchezarGoliath).groundWeapon = w;")}`, "looks only 8 tiles for something to attack and sees only 8 tiles, and this weapon reaches 10: write stats(units.AlanSchezarGoliath).acquisitionRange = 7 and stats(units.AlanSchezarGoliath).sight = 10");
    says(`const w = defineWeapon({ from: weapons.PhaseDisruptor, range: 192 });\n${program("stats(units.FenixDragoon).groundWeapon = w;")}`, "looks only 6 tiles for something to attack, and this weapon reaches 8: write stats(units.FenixDragoon).acquisitionRange = 6");
    says(`const w = defineWeapon({ from: weapons.PhaseDisruptor, range: 192 });\n${program("stats(units.FenixDragoon).groundWeapon = w; stats(units.FenixDragoon).acquisitionRange = 6;")}`);
    says(program(`stats(units.TerranMarine).airWeapon = weapons.C10CanisterRifle; stats(units.TerranMarine).acquisitionRange = 9;`), "stats(units.TerranMarine).groundWeapon");
    says(program(`stats(units.ProtossPhotonCannon).groundWeapon = weapons.LongboltMissile;`), "defineWeapon({ from: weapons.LongboltMissile })");
    says(`const w = defineWeapon({ from: weapons.GaussRifle, damage: 9 });\n${program(`stats(units.ProtossPhotonCannon).groundWeapon = w; stats(units.TerranMarine).groundWeapon = w;`)}`, "define the weapon a second time");
    says(`const w = defineWeapon({ from: weapons.STSPhotonCannon, bonus: 2 });\n${program("stats(units.ProtossPhotonCannon).groundWeapon = w;")}`, "write upgrade: upgrades.");
    says(program("damageTable.explosive.small = 1.5;"), "write 150 for 1.5 times the damage");
  });

  it("are not said of a script that is right", () => {
    expect(warnings(`const mortar = defineWeapon({ from: weapons.LongboltMissile, damage: 30, cooldown: 40, effect: "splash", splash: [20, 40, 60], damageType: "explosive", projectile: weapons.ArcliteShockCannon });
const frost = defineWeapon({ from: weapons.STSPhotonCannon, damage: 5, splash: [20, 40, 60] });
program(() => {
  stats(units.TerranMissileTurret).groundWeapon = mortar;
  stats(units.ProtossPhotonCannon).groundWeapon = frost;
  stats(weapons.ArcliteShockCannon).splash = [30, 60, 90];
  stats(weapons.GaussRifle).damageType = "explosive"; stats(weapons.GaussRifle).factor = 2; stats(weapons.GaussRifle).bonus = 3;
  stats(weapons.GaussRifle).range = 256; stats(units.TerranMarine).acquisitionRange = 8;
  stats(units.TerranWraith).airWeapon = weapons.GeminiMissiles; stats(units.TerranGoliath).airWeapon = weapons.HellfireMissilePack;
  damageTable.normal.small = 0; damageTable.normal.large = 37.5; damageTable.explosive.small = 200;
});`)).toEqual([]);
  });

  it("are not said of any type that is given a copy of its own weapon back", () => {
    const AIR = new Set([47, 58, 60, 62, 98, 124, 144]), turrets = new Set(Object.values(TURRET));
    const armed = Array.from({ length: 228 }, (_, t) => t).filter((t) => weaponOfType(t) !== undefined && !turrets.has(t));
    expect(armed.length).toBeGreaterThan(70);
    const key = (t: number) => `units[${JSON.stringify(NAMES.units.entries.find((e) => e.value === t)!.keys[0])}]`;
    for (let i = 0; i < armed.length; i += 14) {
      const some = armed.slice(i, i + 14).filter((t) => ![204, 205].includes(t));
      expect(warnings(some.map((t) => `const w${t} = defineWeapon({ from: ${key(t)} });`).join("\n") + program(some.map((t) => `stats(${key(t)}).${AIR.has(t) ? "airWeapon" : "groundWeapon"} = w${t};`).join("\n")))).toEqual([]);
    }
  });

  it("say what a type never does, how far it sees, and what an effect takes the place of", () => {
    const one = (source: string) => { const w = warnings(source); expect(w, source).toHaveLength(1); return w[0]; };
    const gun = `const gun = defineWeapon({ from: weapons.GaussRifle, damage: 9 });\n`;
    expect(one(gun + program("stats(units.TerranSupplyDepot).groundWeapon = gun;"))).toContain("units.TerranSupplyDepot has no attack of its own, so it never fires");
    // (The three with no attack of their own that fire a groundWeapon all the same, seen in the 1.16.1 game; and one nobody could try.)
    for (const type of ["ProtossHighTemplar", "ZergDefiler", "UncleanOneDefiler"]) expect(warnings(gun + program(`stats(units.${type}).groundWeapon = gun;`)), type).toEqual([]);
    expect(one(gun + program("stats(units.ProtossHighTemplar).airWeapon = gun;"))).toContain("attacks ground units only");
    expect(warnings(gun + program("stats(units.ZergEgg).groundWeapon = gun;"))).toEqual([]);
    expect(one(program("stats(units.TerranMarine).groundWeapon = weapons.MindControl;"))).toMatch(/^\d+: weapons\.MindControl is a spell, and a unit that attacks with it ends the game at its first hit: give it a weapon of your own, defineWeapon\(\{ from: weapons\.MindControl, effect: "normal", damage: 10 \}\)\.$/);
    expect(one(program("stats(units.TerranMarine).airWeapon = weapons.Feedback; stats(units.TerranMarine).groundWeapon = weapons.GaussRifle;"))).toContain("weapons.Feedback is a spell, and units.TerranMarine never hits with it");
    expect(warnings(program(`stats(weapons.MindControl).effect = "normal"; stats(units.TerranMarine).groundWeapon = weapons.MindControl; stats(units.TerranMarine).acquisitionRange = 8;`)).filter((w) => w.includes("spell"))).toEqual([]);
    expect(one(gun + program("stats(units.ZergSporeColony).groundWeapon = gun;"))).toContain("units.ZergSporeColony attacks air units only");
    expect(one(`const far = defineWeapon({ from: weapons.GaussRifle, range: 320 });\n${program("stats(units.TerranMarine).groundWeapon = far; stats(units.TerranMarine).acquisitionRange = 10;")}`)).toContain("sees only 7 tiles, and this weapon reaches 10: write stats(units.TerranMarine).sight = 10 too");
    expect(warnings(`const far = defineWeapon({ from: weapons.GaussRifle, range: 320 });\n${program("stats(units.TerranMarine).groundWeapon = far; stats(units.TerranMarine).acquisitionRange = 10; stats(units.TerranMarine).sight = 10;")}`)).toEqual([]);
    expect(one(`const web = defineWeapon({ from: weapons.GaussRifle, damage: 5, effect: "ensnare" });\n${program("stats(units.TerranMarine).groundWeapon = web;")}`)).toContain(`The effect "ensnare" takes the place of the damage`);
    expect(one(program("damageTable.explosive.small = 2;"))).toContain("write 200 for 2 times the damage");
  });

  it("say of each of the game's weapons what new radii do there: what they are for, a line more to write, or nothing", () => {
    const splash = new Set([6, 25, 26, 27, 28, 50, 51, 54, 70, 71, 82, 84, 98, 100, 103, 109]), spells = new Set([30, 32, 34, 56, 57, 58, 59, 60, 61, 83, 101, 102, 104, 105, 106, 107, 108]);
    // (Nuclear Strike and EMP Shockwave have radii of their own, which work in the 1.16.1 game as they are written.)
    const quiet = new Set([...splash, 31, 33]), hand = new Set([35, 36, 37, 40, 41, 42, 64, 65, 85, 86, 111]);
    const all = NAMES.weapons.entries.filter((e) => e.value < 130), key = (e: { keys: string[] }) => `weapons[${JSON.stringify(e.keys[0])}]`;
    expect(all.length).toBeGreaterThan(90);
    const said = warnings(`program(() => {\n${all.map((e) => `stats(${key(e)}).splash = [20, 40, 60];`).join("\n")}\n});`);
    for (const [i, e] of all.entries()) {
      const mine = said.filter((w) => w.startsWith(`${i + 2}: `)).map((w) => w.slice(w.indexOf(" ") + 1)), what = `${e.value} ${e.keys[0]}`;
      if (quiet.has(e.value) && !hand.has(e.value)) expect(mine, what).toEqual([]);
      else if (spells.has(e.value)) expect(mine, what).toEqual([expect.stringMatching(/ has an effect of its own, and splash does nothing beside it: leave splash out\.$/)]);
      else expect(mine[0], what).toMatch(/^The radii do nothing without a splash: write .*\.effect = "splash" too\.$/);
      if (!quiet.has(e.value) && !spells.has(e.value)) expect(mine.length, what).toBe(hand.has(e.value) ? 2 : 1);
    }
  });

  it("do not say of a type with no attack of its own that it strikes by hand", () => {
    for (const type of ["ProtossHighTemplar", "ZergDefiler", "UncleanOneDefiler"]) expect(warnings(`const bolt = defineWeapon({ from: weapons.GaussRifle, damage: 9, effect: "splash", splash: [20, 40, 60] });\n${program(`stats(units.${type}).groundWeapon = bolt;`)}`), type).toEqual([]);
  });

  it("say what splash does beside an effect of its own, and that a range is in pixels", () => {
    expect(warnings(program(`stats(weapons.GaussRifle).effect = "plague"; stats(weapons.GaussRifle).splash = [10, 20, 30];`))).toEqual([expect.stringContaining(`The effect "plague" has a reach of its own, and splash does nothing beside it: leave splash out.`)]);
    expect(warnings(`const w = defineWeapon({ from: weapons.GaussRifle, damage: 0, effect: "lockdown", splash: [10, 20, 30] });\n${program("stats(units.TerranGhost).groundWeapon = w;")}`)).toEqual([expect.stringContaining(`The effect "lockdown" stops the one unit it hits`)]);
    expect(warnings(program("stats(weapons.GaussRifle).range = 6;"))).toEqual([expect.stringContaining("write stats(weapons.GaussRifle).range = 192 for 6 tiles.")]);
    expect(warnings(`const w = defineWeapon({ from: weapons.C10CanisterRifle, range: 5 });\n${program("stats(units.TerranGhost).groundWeapon = w;")}`)).toEqual([expect.stringContaining("write range: 160 for 5 tiles.")]);
    expect(warnings(program("stats(weapons.Claws).range = 10; stats(weapons.GaussRifle).range = 0;"))).toEqual([]);
  });

  it("are not said of a type given its own air weapon back", () => {
    expect(warnings(program("stats(units.TerranMarine).airWeapon = weapons.None; if (minerals(P1) > 5) stats(units.TerranMarine).airWeapon = weapons.GaussRifle; stats(units.ProtossDragoon).airWeapon = weapons.PhaseDisruptor;"))).toEqual([]);
  });

  it("know nothing of a data set's types", () => {
    const names = { ...NAMES, dataSet: { name: "Test Mod", spareWeapons: [120] } };
    expect(warnings(program(`stats(weapons.GaussRifle).range = 300; stats(units.TerranMarine).airWeapon = weapons.C10CanisterRifle; stats(weapons.LongboltMissile).bonus = 5;`), names)).toEqual([]);
  });
});

describe("what the simulator knows of the tables", () => {
  const world = (tables?: TestWorld["tables"]) => { const r = ok(compile(`program(() => {
  print(\`\${stats(units.TerranMarine).armor} \${stats(weapons.GaussRifle).cooldown}\`);
  stats(weapons.GaussRifle).cooldown = 9; print(\`\${stats(weapons.GaussRifle).cooldown}\`);
});`)); const sim = new ProgramSimulation(r.ir, { strings: r.strings, table: (c) => tableStart(tables, c) }); sim.run(3); return sim; };
  const said = (sim: ProgramSimulation) => sim.events.flatMap((e) => (e.text === undefined ? [] : [e.text]));

  it("reads a number it was given, and says which it was not", () => {
    const sim = world({ "unit.armor": [4] });
    expect(said(sim)).toEqual(["4 0", "9"]);
    expect(sim.notes.map((n) => `${n.at.line}: ${n.message}`)).toEqual(["2: The simulator does not know a weapon's cooldown before a program writes it: this reads 0, and the game has a number of its own."]);
  });

  it("says nothing where it was given none at all", () => expect(world().notes).toEqual([]));

  it("a copy of a number it does not know is one it does not know", () => {
    const r = ok(compile(`const w = defineWeapon({ from: weapons.GaussRifle, damage: 5 }); program(() => { print(\`\${stats(w).damage} \${stats(w).cooldown} \${stats(w).bonus}\`); });`));
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, table: (c) => tableStart({ "weapon.bonus": [1] }, c) });
    sim.run(3);
    expect(said(sim)).toEqual(["5 0 1"]);
    expect(sim.notes.map((n) => n.message)).toEqual([expect.stringContaining("a weapon's cooldown")]);
  });
});

describe("what the editor hands the simulator", () => {
  // The parts of the editor's API the numbers come from: a Marine the map changed, a Zealot it did not, a Goliath's turret.
  const units = { shieldEnable: [0, 0, 0, 0], groundWeapon: [0, 2, 4, 130], airWeapon: [0, 2, 130, 130], flags: [0, 0, 0, 4] };
  const view = (id: number, more: object) => ({ id, hitPoints: 40, shields: 100, armor: 1, buildTime: 360, mineralCost: 50, gasCost: 0, useDefault: true, weapons: [], ...more });
  const api = (data: boolean) => ({
    settings: {
      unitTypes: () => [view(0, { useDefault: false, hitPoints: 55, weapons: [{ id: 0, name: "Gauss Rifle", damage: 8, bonus: 2 }] }), view(1, { weapons: [{ id: 2, name: "C-10", damage: 99, bonus: 9 }] })],
      upgrades: () => [{ id: 0, mineralCost: 100, gasCost: 100, timeCost: 3990 }], techs: () => [{ id: 1, mineralCost: 200, gasCost: 200, researchTime: 1500, energyCost: 100 }],
    },
    data: { units: () => (data ? units : null), weapons: () => (data ? { damage: [6, 30, 10], bonus: [1, 1, 1] } : null), upgrades: () => (data ? { maxRepeats: [3] } : null), techs: () => (data ? {} : null) },
  }) as unknown as Parameters<typeof startTables>[0];
  const at = (t: NonNullable<TestWorld["tables"]>, name: string, id: number) => tableStart(t, { name, base: 0, stride: 1, index: id, width: 1 });

  it("the map's settings over the data's numbers, in the script's units", () => {
    const t = startTables(api(true), true);
    expect([at(t, "unit.maxHp", 0), at(t, "unit.armor", 0), at(t, "unit.buildTime", 0), at(t, "unit.groundWeapon", 1)]).toEqual([55, 1, 24, 2]);
    expect([at(t, "weapon.damage", 0), at(t, "weapon.bonus", 0), at(t, "weapon.damage", 2), at(t, "weapon.range", 0), at(t, "unit.acquisitionRange", 0)]).toEqual([8, 2, 10, 128, 4]);
    expect([at(t, "upgrade.time", 0), at(t, "upgrade.maxLevel", 0), at(t, "tech.energy", 1), at(t, "tech.time", 1)]).toEqual([266, 3, 100, 100]);
    // What neither says is said to be unknown; a cell that is no number of the tables is left to the simulator.
    expect([at(t, "weapon.cooldown", 0), at(t, "damage.small", 0), at(t, "memory.map.width", 0)]).toEqual([null, undefined, undefined]);
  });

  it("nothing of the game's own under a data set, and the settings alone without the data", () => {
    expect([at(startTables(api(true), false), "weapon.range", 0), at(startTables(api(true), false), "unit.acquisitionRange", 0)]).toEqual([null, null]);
    const t = startTables(api(false), true);
    expect([at(t, "unit.maxHp", 0), at(t, "weapon.damage", 0), at(t, "upgrade.minerals", 0)]).toEqual([55, 8, null]);
  });

  it("whether a type has shields", () => {
    expect(startStats(api(true))[0]).toEqual({ hp: 55, shields: 100, shielded: false });
    expect(startStats(api(false))[0]).toEqual({ hp: 55, shields: 100 });
  });

  it("and how large its box is, where the editor's data says", () => {
    const with_ = api(true), side = (n: number) => new Uint16Array([n, n + 10]);
    const sized = { ...with_, data: { ...with_.data, units: () => ({ ...units, extentLeft: side(8), extentUp: side(9), extentRight: side(8), extentDown: side(10) }) } } as unknown as typeof with_;
    expect([startStats(sized)[0].size, startStats(sized)[1].size]).toEqual([[8, 9, 8, 10], [18, 19, 18, 20]]);
  });
});

describe("sim.hit", () => {
  const run = (tests: string, world: TestWorld = {}) => {
    const r = compileScript(ts, { "main.ts": `import { test, expect, on, program, print, stats, damageTable, units, P1, P2, type Location, type Sim, type UnitType } from "trigscript";
const AT = 1 as Location;
program(() => { stats(units.ProtossZealot).armor = 5; damageTable.ignoreArmor.small = 50; });
on.created({ owner: P2, type: units.ZergZergling }, (u) => { u.matrix = 200; });
on.created({ owner: P2, type: units.ZergHydralisk }, (u) => { u.hallucinated = true; });
on.killed({ owner: P2 }, (u, by) => print(\`killed \${u.type} for \${by == P1 ? "P1" : "another"}\`));
on.died({ owner: P2 }, (u) => print(\`died \${u.type}\`));
const one = (sim: Sim, type: UnitType) => { sim.frames(3); const [u] = sim.place(P2, type, AT); sim.frames(3); return u; };
${tests}` }, NAMES, { lib: LIB, own: OWN, tests: { world: { locations: { 1: { left: 0, top: 0, right: 200, bottom: 200 } }, unitStats: { 0: { hp: 40, shields: 100, shielded: false }, 37: { hp: 35 }, 38: { hp: 80 }, 65: { hp: 100, shields: 60 } }, ...world } } });
    expect(r.diagnostics.map((d) => d.message)).toEqual([]);
    return r.tests!.results.map((t) => t.message ?? t.status);
  };
  // The numbers are the lifted game's (`probes/game-hits.ts`).
  it("lands as the game's does: shields, half points, the matrix, a hallucination", () => expect(run(`
const each = (sim: Sim, type: UnitType, hits: number[]) => { const u = one(sim, type); return hits.map((h) => { sim.hit(u, h, { by: P1 }); return \`\${u.hp}/\${u.shields}\`; }); };
test("Zealot", (sim) => expect(each(sim, units.ProtossZealot, [20, 30, 20, 0.5, 0.5, 0.5, 40])).toEqual(["100/40", "100/10", "90/0", "90/0", "89/0", "89/0", "49/0"]));
test("Marine", (sim) => expect(each(sim, units.TerranMarine, [15, 15])).toEqual(["25/0", "10/0"]));
test("matrix", (sim) => expect(each(sim, units.ZergZergling, [100, 100, 60, 5])).toEqual(["35/0", "34/0", "24/0", "19/0"]));
test("hallucination", (sim) => expect(each(sim, units.ZergHydralisk, [10, 5.5])).toEqual(["60/0", "49/0"]));`)).toEqual(["passed", "passed", "passed", "passed"]));

  it("gives the kill to the player named, and to nobody without one or for his own", () => expect(run(`
test("P1", (sim) => { const u = one(sim, units.TerranMarine); sim.hit(u, 40, { by: P1 }).frames(3); expect([u.alive, sim.kills(P1, units.TerranMarine), ...sim.printed().sort()]).toEqual([false, 1, "died 0", "killed 0 for P1"]); });
test("nobody", (sim) => { const u = one(sim, units.TerranMarine); sim.hit(u, 40).frames(3); expect([u.alive, sim.kills(P1, units.TerranMarine), ...sim.printed()]).toEqual([false, 0, "died 0"]); });
test("own", (sim) => { const u = one(sim, units.TerranMarine); sim.hit(u, 40, { by: P2 }).frames(3); expect([sim.kills(P2, units.TerranMarine), ...sim.printed()]).toEqual([0, "died 0"]); });`)).toEqual(["passed", "passed", "passed"]));

  // The numbers are the lifted game's (`probes/game-combat.ts`).
  it("is an attack on.attacked() hears: what was lost, rounded up, and by whom", () => expect(run(`
import { P3, P9 } from "trigscript";
on.attacked((u, amount, by) => print(\`\${u.type}: \${amount} by \${by}, \${u.hp} left\`));
const heard = (sim: Sim) => sim.printed().filter((l) => l.includes(" by "));
test("each frame's", (sim) => { const u = one(sim, units.ProtossZealot);
  for (const h of [20, 30, 20, 0.5, 0.5]) sim.hit(u, h, { by: P1 }).frames(1);
  expect(heard(sim)).toEqual(["65: 20 by 0, 100 left", "65: 30 by 0, 100 left", "65: 20 by 0, 90 left", "65: 1 by 0, 90 left", "65: 1 by 0, 89 left"]); });
test("two in a frame are the last one's", (sim) => { const u = one(sim, units.TerranMarine);
  sim.hit(u, 3.5, { by: P3 }).hit(u, 4, { by: P1 }).frames(3);
  expect(heard(sim)).toEqual(["0: 8 by 0, 33 left"]); });
test("the one that kills: all that was left", (sim) => { const u = one(sim, units.TerranMarine);
  sim.hit(u, 10, { by: P1 }).frames(1).hit(u, 500, { by: P3 }).frames(4);
  expect([heard(sim), sim.printed().includes("killed 0 for another")]).toEqual([["0: 10 by 0, 30 left", "0: 30 by 2, 0 left"], true]); });
test("not nobody's, nor its own player's", (sim) => { const u = one(sim, units.TerranMarine);
  sim.hit(u, 5).frames(1).hit(u, 5, { by: P2 }).frames(1).hit(u, 5, { by: P1 }).frames(1);
  expect(heard(sim)).toEqual(["0: 5 by 0, 25 left"]); });
test("through a matrix, half a point", (sim) => { const u = one(sim, units.ZergZergling); sim.hit(u, 100, { by: P1 }).frames(1); expect(heard(sim)).toEqual(["37: 1 by 0, 35 left"]); });
test("twice on a hallucination", (sim) => { const u = one(sim, units.ZergHydralisk); sim.hit(u, 5.5, { by: P1 }).frames(1); expect(heard(sim)).toEqual(["38: 11 by 0, 69 left"]); });
test("Player 9's is neither an attack nor a kill the events tell of", (sim) => { const u = one(sim, units.TerranMarine); sim.hit(u, 500, { by: P9 }).frames(3); expect([sim.printed(), sim.kills(P9, units.TerranMarine), sim.deaths(P2, units.TerranMarine)]).toEqual([["died 0"], 0, 1]); });
test("a kill of sim.kill()'s is one too", (sim) => { const u = one(sim, units.ProtossZealot); sim.kill(u, P1).frames(1); expect(heard(sim)).toEqual(["65: 160 by 0, 0 left"]); });`)).toEqual(Array(8).fill("passed")));

  it("refuses a unit the script has not seen, an amount that is none and a player that is none", () => expect(run(`
test("unseen", (sim) => { sim.frames(3); const [u] = sim.place(P2, units.TerranMarine, AT); sim.hit(u, 5, { by: P1 }); });
test("amount", (sim) => { sim.hit(one(sim, units.TerranMarine), -1); });
test("player", (sim) => { sim.hit(one(sim, units.TerranMarine), 5, { by: 14 as any }); });
test("dead", (sim) => { const u = one(sim, units.TerranMarine); sim.kill(u).frames(2).hit(u, 5); });`)).toEqual([
    expect.stringContaining("run sim.frames(2) after the unit is made, then hit it"), expect.stringMatching(/^hit/), expect.stringMatching(/^hit/), "passed"]));
});
