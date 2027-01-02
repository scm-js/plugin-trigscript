/**
 * on.attacked(), and whose kill damage() and kill() make: in the simulator, where a test's sim.kill() is an attack, and in
 * the built map walked from its bytes (`ownWalk.ts`) over units kept as the game keeps them, each frame's hits, burning
 * and healing written ahead of the triggers as the game does them.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { ProgramSimulation, type SimUnitInit } from "../compiler/simulateIr";
import { ActionType } from "../vendor/triggers";
import { eachStart } from "../compiler/ir";
import { defaultLib } from "../bundle/lib.mjs";
import { scenario } from "./ownScenario";
import { walkBuiltMap, type GameAction, type GameDwords } from "./ownWalk";

const LIB = defaultLib(), NAMES = defaultScriptNames(), CHK = scenario();
const IMPORT = `import { program, on, trigger, memory, kills, setMemory, sleep, frames, nextFrame, print, units, unitsOf, first, killUnit, once, rose, start, minerals, P1, P2, P3, P8, P9, AllPlayers, CurrentPlayer, weapons, defineWeapon, modifyHitPoints, modifyShields, locations, shared, type Unit, type Player } from "trigscript";\n`;
const raw = (source: string): CompileResult => compileScript(ts, { "main.ts": IMPORT + source }, NAMES, { lib: LIB });
const compile = (source: string): CompileResult => {
  const r = raw(source);
  expect(r.diagnostics.map((d) => `${d.line}: ${d.message}`)).toEqual([]);
  return r;
};
const messages = (source: string): string[] => raw(source).diagnostics.map((d) => d.message);

// ── the game's units, as its table keeps them ──
const TABLE = 0x59cca8, STRIDE = 336, DEATHS = 0x58a364, KILLS = 0x5878a4, SHIELDED = 0x6647b0, COUNTS = 0x581de4;
const MARINE = 0, GHOST = 1, GOLIATH = 3, TURRET = 4, MEDIC = 34, ZERGLING = 37, ZEALOT = 65, DEPOT = 109;
const NOBODY = 8;
/** The n-th unit made is in place 0, then 1699, 1698 and down. */
const place = (n: number) => TABLE + STRIDE * (n === 0 ? 0 : 1700 - n);

class Units {
  readonly memory = new Map<number, number>([[SHIELDED + (ZEALOT & ~3), 2 ** (8 * (ZEALOT & 3))]]);
  game: GameDwords = { read: (a) => this.memory.get(a) ?? 0, write: (a, v) => { this.memory.set(a, v >>> 0); } };
  private readonly at: number[] = [];
  /** What the units lost to hits in the frame, each unit's rounded up to whole points. */
  lost = 0;
  field(n: number, offset: number, bits: 8 | 16 | 32, value?: number): number {
    const a = place(n) + offset, shift = 8 * (a & 3), mask = bits === 32 ? 0xffffffff : (2 ** bits - 1), was = this.game.read(a & ~3);
    if (value !== undefined) this.game.write(a & ~3, ((was & ~(mask << shift)) | ((value & mask) << shift)) >>> 0);
    return ((value ?? (was >>> shift)) & mask) >>> 0;
  }
  make(type: number, owner: number, hp: number, shields = 0): number {
    const n = this.at.push(type) - 1;
    this.field(n, 0x0c, 32, 1); this.field(n, 0x08, 32, hp * 256); this.field(n, 0x60, 32, shields * 256); this.field(n, 0x4c, 8, owner); this.field(n, 0x4d, 8, 3);
    this.field(n, 0x64, 16, type); this.field(n, 0x90, 8, NOBODY); this.field(n, 0xa5, 8, 1);
    this.count(owner, 1);
    return n;
  }
  /** A player's units, which the game counts: what tells a map without on.attacked() to look at them. */
  private count(owner: number, by: number): void { this.game.write(COUNTS + 4 * owner, this.game.read(COUNTS + 4 * owner) + by); }
  die(n: number): void { this.field(n, 0x4d, 8, 0); this.count(this.field(n, 0x4c, 8), -1); }
  /** An attack of so many 256ths: the mark, the shields first, then the hit points; at none the unit dies. */
  hit(n: number, by: number, amount: number): void {
    if (this.field(n, 0x4d, 8) === 0) return;
    this.field(n, 0x90, 8, by);
    let left = amount;
    if (this.field(n, 0x64, 16) === ZEALOT) { const s = this.field(n, 0x60, 32), took = Math.min(s, left); this.field(n, 0x60, 32, s - took); left -= took; }
    const hp = this.field(n, 0x08, 32), took = Math.min(hp, left);
    this.field(n, 0x08, 32, hp - took);
    this.lost += Math.ceil((amount - left + took) / 256);
    if (hp === took) this.die(n);
  }
}

/** A script's lines in the built map, "frame:text", the game's part of each frame done by `turn`; and the units left. */
function played(source: string, count: number, put: (g: Units) => void, turn: (frame: number, g: Units) => void, act?: (a: GameAction, g: Units) => void): { lines: string[]; units: Units; compiled: CompileResult } {
  const r = compile(source), built = buildOwnMap({ chk: CHK, compiled: r });
  if (isRefused(built)) throw new Error(built.refused);
  const g = new Units();
  put(g);
  const w = walkBuiltMap(built.chk, built.stats.players, built.stats.entries, count, g.memory, (frame, game) => { g.game = game; g.lost = 0; turn(frame, g); }, act && ((a, game) => { g.game = game; act(a, g); }));
  g.game = { read: w.read, write: () => {} };
  return { lines: w.printed.map((p) => `${p.frame}:${p.text}`), units: g, compiled: r };
}

describe("on.attacked() in the built map", () => {
  it("hears what each hit took, shields too, with the player, and the last hit before the death it is", () => {
    const { lines } = played(`program(async () => {
      on.killed((u, by) => print(\`killed \${u.type} by \${by}\`));
      on.attacked((u, amount, by) => print(\`\${u.type} \${amount} by \${by} left \${u.hp}\`));
      on.attacked({ owner: P8, type: units.ZergZergling, by: P2 }, (u, amount) => print(\`filter \${amount}\`));
    });`, 9, (g) => { g.make(ZERGLING, 7, 35); g.make(ZEALOT, 1, 100, 5); g.make(MARINE, 0, 40, 100); }, (f, g) => {
      if (f === 3) g.hit(0, 0, 6 * 256);
      if (f === 4) { g.hit(1, 2, 20 * 256); g.hit(0, 0, 128); g.hit(0, 1, 128); }
      if (f === 5) g.hit(0, 1, 3000 * 256);
      // (A Marine's shields are a number the game never uses.)
      if (f === 6) { g.field(2, 0x60, 32, 0); g.hit(2, 1, 256); }
    });
    expect(lines).toEqual(["3:37 6 by 0 left 29", "4:65 20 by 2 left 85", "4:37 1 by 1 left 28", "4:filter 1", "5:37 28 by 1 left 0", "5:filter 28", "5:killed 37 by 1", "6:0 1 by 1 left 39"]);
  });

  it("a fight's hits add up to what the units lost, frame by frame, and every death is a kill", () => {
    let seed = 7;
    const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const lost: string[] = [];
    let deaths = 0;
    const { lines } = played(`program(async () => {
      let lost = 0, blows = 0, kills = 0, died = 0;
      on.attacked((u, amount) => { lost += amount; if (u.hp == 0) blows += 1; });
      on.killed(() => { kills += 1; }); on.died(() => { died += 1; });
      while (true) { await nextFrame(); if (lost > 0) print(\`\${lost}\`); if (kills != died || blows != died) print("missed"); lost = 0; }
    });`, 60, (g) => { for (let i = 0; i < 24; i++) g.make([MARINE, ZEALOT, ZERGLING][i % 3], i % 2, 40 + i, 30); }, (f, g) => {
      if (f < 3) return;
      const alive = Array.from({ length: 24 }, (_, i) => i).filter((i) => g.field(i, 0x4d, 8) !== 0);
      const hurt = new Set(Array.from({ length: 6 }, () => alive[random(alive.length || 1)]));
      for (const i of alive) {
        if (hurt.has(i)) g.hit(i, 1 - (i % 2), 128 * (1 + random(40)));
        // (A Zerg unit regenerates 4 of the 256 in a frame, beside its hits.)
        else if (i % 3 === 2 && f % 2 === 0) g.field(i, 0x08, 32, g.field(i, 0x08, 32) + 4);
        if (g.field(i, 0x4d, 8) === 0) { deaths++; if (i % 4 === 0) g.field(i, 0x08, 32, 200); }
      }
      if (g.lost) lost.push(`${f}:${g.lost}`);
    });
    expect(deaths).toBeGreaterThan(10);
    expect(lines.filter((l) => l.endsWith("missed"))).toEqual([]);
    // (A regenerated part of a point may round a hit down by one.)
    const sum = (ls: string[]) => ls.reduce((n, l) => n + Number(l.split(":")[1]), 0);
    // (Said by the program in the frame after: its own turn is before its tasks'.)
    expect(lines.map((l) => Number(l.split(":")[0]) - 1)).toEqual(lost.map((l) => Number(l.split(":")[0])));
    expect(Math.abs(sum(lines) - sum(lost))).toBeLessThanOrEqual(3);
  });

  it("programs that write hit points before the listener and after it take no hit away and make none", () => {
    const writer = (type: string) => `program(async () => { while (true) { for (const u of unitsOf(P2, { type: ${type} })) { u.heal(1); u.shields = 9; u.damage(2); } await nextFrame(); } });\n`;
    // (defineWeapon()'s own program is laid out before all of them; a kept number of a place is found by how far it is from the first's.)
    for (const ahead of ["", "const ours = defineWeapon({ from: weapons.GaussRifle, damage: 9 });\n"]) {
      const { lines } = played(`${ahead}${writer("units.TerranMedic")}program(async () => { on.attacked((u, amount, by) => print(\`\${u.type} \${amount} by \${by}\`)); });\n${writer("units.ProtossZealot")}`, 10,
        (g) => { g.memory.set(0x662350 + 4 * MEDIC, 60 * 256); g.memory.set(0x662350 + 4 * ZEALOT, 100 * 256); g.make(MEDIC, 1, 50); g.make(ZEALOT, 1, 90, 9); }, (f, g) => { if (f === 4 || f === 7) { g.hit(0, 0, 5 * 256); g.hit(1, 0, 12 * 256); } });
      expect(lines).toEqual(["4:65 12 by 0", "4:34 5 by 0", "7:65 12 by 0", "7:34 5 by 0"]);
    }
  });

  it("every listener hears every hit of the frame, in each program, also after one of them killed the unit", () => {
    const a = `on.attacked((u, n) => print(\`a \${n}\`));`, k = `on.attacked((u, n, by) => { u.damage(1000, { by }); });`, b = `on.attacked((u, n) => print(\`b \${n}\`));`;
    for (const [one, two] of [[`${a} ${k} ${b}`, `on.attacked((u, n) => print(\`c \${n}\`));`], [`${k} ${b} ${a}`, `on.attacked((u, n) => print(\`c \${n}\`));`]]) {
      const { lines, units } = played(`program(async () => { ${one} on.killed((u, by) => print(\`killed by \${by}\`)); });\nprogram(async () => { ${two} });`, 6, (g) => { g.make(MARINE, 0, 40); g.make(ZERGLING, 1, 35); }, (f, g) => { if (f === 3) { g.hit(1, 0, 6 * 256); g.hit(0, 1, 5 * 256); } });
      expect(lines.filter((l) => l.startsWith("3:")).sort()).toEqual(["3:a 5", "3:a 6", "3:b 5", "3:b 6", "3:c 5", "3:c 6"]);
      expect(lines.filter((l) => !l.startsWith("3:"))).toEqual(["4:killed by 0", "4:killed by 1"]);
      expect([units.game.read(KILLS + 4 * (12 * ZERGLING)), units.game.read(DEATHS + 4 * (12 * ZERGLING + 1)), units.game.read(KILLS + 4 * (12 * MARINE + 1)), units.game.read(DEATHS + 4 * (12 * MARINE))]).toEqual([1, 1, 1, 1]);
    }
  });

  it("a unit the script itself finishes with less than a point left is nobody's kill, with on.attacked() in the map as without", () => {
    for (const end of ["u.kill()", "u.remove()", "u.hp = 0", "u.damage({ percent: 50 })", "u.damage(1)"]) for (const [by, killer] of [["", []], [end.startsWith("u.damage") ? ", { by: P3 }" : "{ by: P3 }", ["5:killed by 2"]]] as const) {
      if (by && !/damage|kill/.test(end)) continue;
      const { lines } = played(`program(async () => { on.attacked((u, amount) => print(\`hit \${amount}\`)); on.killed((u, by) => print(\`killed by \${by}\`)); let t = 0; while (t < 9) { t++; if (t == 5) for (const u of unitsOf(P2)) ${end.replace(")", `${by})`)}; await nextFrame(); } });`, 9,
        (g) => { g.memory.set(0x662350 + 4 * MARINE, 40 * 256); g.make(MARINE, 1, 40); }, (f, g) => { if (f === 3) g.hit(0, 0, 40 * 256 - 128); });
      expect(lines.filter((l) => l.includes("killed")).map((l) => l.slice(l.indexOf(":"))), end + by).toEqual(killer.map((l) => l.slice(l.indexOf(":"))));
      expect(lines.filter((l) => l.includes("hit")).length).toBe(1);
    }
  });

  it("more hits than a frame's list holds are heard in the next frame, none lost", () => {
    const { lines } = played(`program(async () => { let n = 0, lost = 0; on.attacked((u, amount) => { n += 1; lost += amount; }); while (true) { await nextFrame(); if (n > 0) print(\`\${n} \${lost}\`); n = 0; lost = 0; } });`, 6,
      (g) => { for (let i = 0; i < 600; i++) g.make(MARINE, i % 8, 40); }, (f, g) => { if (f === 3) for (let i = 0; i < 600; i++) g.hit(i, (i + 1) % 8, 3 * 256); });
    expect(lines).toEqual(["4:512 1536", "5:88 264"]);
  });

  it("hit points beyond 65,535 count whole", () => {
    const { lines } = played(`program(async () => { on.attacked((u, amount) => print(\`\${amount}\`)); });`, 6, (g) => { g.make(MARINE, 1, 200_000); }, (f, g) => { if (f === 3) g.hit(0, 0, 70_000 * 256); if (f === 4) g.hit(0, 0, 5 * 256); });
    expect(lines).toEqual(["3:70000", "4:5"]);
  });

  it("a burnt-down building is no hit and stays the last attacker's in the game's record; one nobody attacked is nobody's", () => {
    const marks: number[] = [];
    const { lines } = played(`program(async () => { on.attacked((u, amount, by) => print(\`hit \${amount}\`)); on.killed((u, by) => print(\`killed by \${by}\`)); on.died(() => print("died")); });`, 80,
      (g) => { g.make(DEPOT, 1, 5); g.make(DEPOT, 1, 5); }, (f, g) => {
        if (f === 3) g.hit(0, 0, 2 * 256);
        for (const n of [0, 1]) if (f > 3 && g.field(n, 0x4d, 8)) { const hp = g.field(n, 0x08, 32) - 20; if (hp <= 0) marks[n] = g.field(n, 0x90, 8); g.field(n, 0x08, 32, Math.max(0, hp)); if (hp <= 0) g.die(n); }
      });
    expect(marks).toEqual([0, NOBODY]);
    expect(lines.map((l) => l.split(":")[1])).toEqual(["hit 2", "killed by 0", "died", "died"]);
  });

  it("a turret that goes with its unit is no death", () => {
    const { lines } = played(`program(async () => { on.attacked((u, amount) => print(\`hit \${u.type}\`)); on.died((u) => print(\`died \${u.type}\`)); });`, 8, (g) => { g.make(GOLIATH, 1, 20); g.make(TURRET, 1, 1); }, (f, g) => {
      if (f === 3) g.hit(0, 0, 50 * 256);
      if (f === 4) { g.field(1, 0x0c, 32, 0); g.field(1, 0x90, 8, 0); g.field(1, 0x08, 32, 1); }
    });
    expect(lines).toEqual(["3:hit 3", "3:died 3"]);
  });

  it("a unit whose killer was gone by the hit is the kill of who hit it before; one nobody had hit, of nobody", () => {
    // (A Scourge, a missile in the air or a storm whose owner has died leaves no attacker in the unit's record.)
    const { lines, units } = played(`program(async () => { on.attacked((u, n, by) => print(\`hit \${n} by \${by}\`)); on.killed((u, by) => print(\`killed by \${by}\`)); on.died(() => print("died")); });`, 9,
      (g) => { g.make(MARINE, 1, 40); g.make(MARINE, 1, 40); }, (f, g) => { if (f === 3) g.hit(0, 0, 5 * 256); if (f === 6) { g.hit(0, NOBODY, 99 * 256); g.hit(1, NOBODY, 99 * 256); } });
    expect(lines).toEqual(["3:hit 5 by 0", "6:killed by 0", "6:died", "6:died"]);
    expect(units.field(0, 0x90, 8)).toBe(0);
  });

  it("modifyHitPoints() and modifyShields() of the program's own hide no hit and are none", () => {
    // What the game does of the two actions, 49 and 50 of its list: to a unit type's units of a player, a percentage of what the type has.
    const whole: Record<number, [number, number]> = { [MEDIC]: [60, 0], [ZEALOT]: [100, 60] };
    const act = (a: GameAction, g: Units) => { for (const n of [0, 1]) if (g.field(n, 0x64, 16) === a.unit && g.field(n, 0x4c, 8) === a.player && g.field(n, 0x4d, 8)) g.field(n, a.type === ActionType.ModifyHitPoints ? 0x08 : 0x60, 32, Math.floor(whole[a.unit][a.type === ActionType.ModifyHitPoints ? 0 : 1] * a.amount / 100) * 256); };
    const heard = (percent: number, hits: (f: number) => boolean) => played(`program(async () => { on.attacked((u, amount, by) => print(\`\${u.type} \${amount} by \${by}\`)); while (true) { modifyHitPoints(P2, units.TerranMedic, ${percent}, "All", locations.Anywhere); modifyShields(P2, units.ProtossZealot, ${percent}, "All", locations.Anywhere); await nextFrame(); } });`, 9,
      (g) => { g.make(MEDIC, 1, 60); g.make(ZEALOT, 1, 100, 60); }, (f, g) => { if (hits(f)) { g.hit(0, 0, 6 * 256); g.hit(1, 0, 7 * 256); } }, act).lines;
    expect(heard(100, (f) => f === 4 || f === 5)).toEqual(["4:65 7 by 0", "4:34 6 by 0", "5:65 7 by 0", "5:34 6 by 0"]);
    expect(heard(50, (f) => f === 5)).toEqual(["5:65 7 by 0", "5:34 6 by 0"]);
  });

  it("a hit of half a point on a unit that regenerated some is one, and burning is none", () => {
    const { lines } = played(`program(async () => { on.attacked((u, amount) => print(\`\${u.type} \${amount}\`)); });`, 9, (g) => { g.make(ZERGLING, 1, 30); g.make(DEPOT, 1, 90); }, (f, g) => {
      if (f === 3) g.hit(1, 0, 256);
      if (f === 4) { g.hit(0, 0, 128); g.field(0, 0x08, 32, g.field(0, 0x08, 32) + 112); }
      if (f > 4) g.field(1, 0x08, 32, g.field(1, 0x08, 32) - 20);
    });
    expect(lines).toEqual(["3:109 1", "4:37 1"]);
  });

  it("a unit the program killed or removed is hit no more as it dies", () => {
    for (const verb of ["kill", "remove"]) {
      const { lines } = played(`program(async () => { on.attacked((u, amount) => print(\`hit \${amount}\`)); let n = 0; while (true) { n++; if (n == 5) for (const u of unitsOf(P2)) u.${verb}(); await nextFrame(); } });`, 10,
        (g) => { g.make(MARINE, 1, 40); }, (f, g) => { if (f === 3) g.hit(0, 0, 256);
          // (A shot that was in the air as it was killed: the unit is still there, dying, with the hit points it had.)
          if (f === 6) { expect(g.field(0, 0x4d, 8)).toBe(0); g.field(0, 0x90, 8, 0); g.field(0, 0x08, 32, 37 * 256); } });
      expect(lines).toEqual(["3:hit 1"]);
    }
  });

  it("a unit hit and then killed or removed by a trigger() in the same frame was hit; one an action of the program's killed is hit no more", () => {
    // (Kill Unit as the game does it: the order Die, the hit points it had.)
    const act = (a: GameAction, g: Units) => { if (a.type === ActionType.KillUnit && g.field(0, 0x4d, 8)) g.die(0); };
    const { lines } = played(`program(async () => { on.attacked((u, amount, by) => print(\`hit \${amount} by \${by} left \${u.hp}\`)); on.killed(() => print("killed")); on.died(() => print("died")); });`, 6, (g) => { g.make(MARINE, 1, 40); },
      // (The map's own triggers run ahead of the pass: what one did is there when it looks.)
      (f, g) => { if (f === 3) { g.hit(0, 0, 6 * 256); g.die(0); } });
    expect(lines).toEqual(["3:hit 6 by 0 left 34", "3:died"]);
    const late = played(`program(async () => { on.attacked((u, amount) => print(\`hit \${amount}\`)); on.died(() => print("died")); let n = 0; while (true) { n++; if (n == 5) killUnit(P2, units.TerranMarine); await nextFrame(); } });`, 10, (g) => { g.make(MARINE, 1, 40); },
      (f, g) => { if (f === 6) { expect(g.field(0, 0x4d, 8)).toBe(0); g.field(0, 0x90, 8, 0); g.field(0, 0x08, 32, 37 * 256); } }, act).lines;
    expect(late).toEqual(["6:died"]);
  });

  it("on.created, on.order and on.morphed beside it hear what they hear without it", () => {
    const script = (attacked: string) => `program(async () => { on.created((u) => print(\`made \${u.type}\`)); on.order((u, o, was) => print(\`order \${o} was \${was}\`)); on.morphed((u, was) => print(\`now \${u.type} was \${was}\`)); on.died((u) => print(\`died \${u.type}\`)); ${attacked} });`;
    const lines = (attacked: string) => played(script(attacked), 12, (g) => { g.make(MARINE, 0, 40); }, (f, g) => {
      if (f === 3) g.make(ZERGLING, 1, 35);
      if (f === 5) g.field(1, 0x4d, 8, 6);
      if (f === 6) g.field(1, 0x64, 16, 38);
      if (f === 7) { g.field(1, 0x64, 16, 39); g.field(1, 0x4d, 8, 7); }
      if (f === 8) g.die(0);
      if (f === 9) { g.field(0, 0x4d, 8, 3); g.field(0, 0xa5, 8, 2); }
    }).lines;
    expect(lines("").length).toBeGreaterThan(6);
    expect(lines("on.attacked(() => {});")).toEqual(lines(""));
  });

  it("the watch is in the first program's run whichever program listens, and adds less than 1.3 MB", () => {
    for (const source of [`program(async () => { on.attacked(() => {}); });\nprogram(async () => { for (const u of unitsOf(P2)) u.hp = 9; });`, `program(async () => { for (const u of unitsOf(P2)) u.hp = 9; });\nprogram(async () => { on.attacked(() => {}); });`]) {
      const built = buildOwnMap({ chk: CHK, compiled: compile(source) });
      if (isRefused(built)) throw new Error(built.refused);
      expect(built.chk.length - CHK.length).toBeLessThan(1_300_000);
    }
  });
});

describe("events with a program for each player", () => {
  it("the first program with on.killed() may be one", () => {
    const { lines } = played(`program(async () => { on.killed({ by: CurrentPlayer }, (u) => print(\`mine \${u.type}\`)); }, { owner: [P1, P2] });`, 6, (g) => { g.make(MARINE, 0, 40); g.make(ZERGLING, 7, 35); }, (f, g) => { if (f === 3) g.hit(1, 1, 99 * 256); });
    expect(lines).toEqual(["3:mine 37"]);
  });
  it("and so with on.attacked()", () => {
    const { lines } = played(`program(async () => { on.attacked({ owner: CurrentPlayer }, (u, n, by) => print(\`\${n} by \${by}\`)); }, { owner: [P1, P2] });`, 6, (g) => { g.make(MARINE, 0, 40); g.make(ZERGLING, 1, 35); }, (f, g) => { if (f === 3) { g.hit(1, 0, 6 * 256); g.hit(0, 1, 5 * 256); } });
    expect(lines).toEqual(["3:5 by 1", "3:6 by 0"]);
  });
  it("whose run asks whether the hit is its own player's, in the frame and in a handler that waits, and kills in his name", () => {
    const { lines, units } = played(`let dealt = shared([0, 0]), late = shared([0, 0]);
      program(async () => {
        on.attacked((u, n, by) => { if (by == CurrentPlayer) { dealt[CurrentPlayer] += n; if (n == 7) u.kill({ by: CurrentPlayer }); } });
        on.attacked(async (u, n, by) => { await nextFrame(); if (by == CurrentPlayer) late[CurrentPlayer] += n; });
        on.killed((u, by) => { if (by == CurrentPlayer) print(\`mine \${u.type}\`); });
      }, { owner: [P1, P2] });
      program(async () => { await sleep(frames(7)); print(\`\${dealt[0]} \${dealt[1]} \${late[0]} \${late[1]}\`); });`, 10, (g) => { g.make(MARINE, 2, 40); g.make(ZERGLING, 2, 35); }, (f, g) => { if (f === 3) { g.hit(1, 0, 6 * 256); g.hit(0, 1, 5 * 256); } if (f === 4) g.hit(1, 1, 7 * 256); });
    expect(lines.map((l) => l.split(":")[1])).toEqual(["mine 37", "6 12 6 12"]);
    expect([units.game.read(KILLS + 4 * (12 * ZERGLING)), units.game.read(KILLS + 4 * (12 * ZERGLING + 1))]).toEqual([0, 1]);
  });
});

describe("damage() in a loop over the units", () => {
  it("does nothing to the guns of a Goliath, a unit of the game's with 1/256 of a point whose end is the Goliath's", () => {
    const { units } = played(`program(() => { sleep(frames(2)); for (const u of unitsOf(P2)) { u.damage(1); u.damage({ percent: 20 }, { by: P1 }); } });`, 6,
      (g) => { g.memory.set(0x662350 + 4 * GOLIATH, 125 * 256); g.memory.set(0x662350 + 4 * TURRET, 1); g.make(GOLIATH, 1, 125); g.field(g.make(TURRET, 1, 0), 0x08, 32, 1); }, () => {});
    expect([units.field(0, 0x08, 32), units.field(0, 0x4d, 8), units.field(1, 0x08, 32), units.field(1, 0x4d, 8)]).toEqual([99 * 256, 3, 1, 3]);
  });
  it("nor does a point off its hp, or hp at 0, which is the Goliath's end alone", () => {
    const after = (body: string) => { const { units } = played(`program(() => { sleep(frames(2)); for (const u of unitsOf(P2)) { ${body} } });`, 6,
      (g) => { g.make(GOLIATH, 1, 125); g.field(g.make(TURRET, 1, 0), 0x08, 32, 1); }, () => {}); return [units.field(0, 0x08, 32), units.field(0, 0x4d, 8), units.field(1, 0x08, 32), units.field(1, 0x4d, 8)]; };
    expect(after("u.hp -= 1;")).toEqual([124 * 256, 3, 1, 3]);
    expect(after("u.hp = 0;")).toEqual([125 * 256, 0, 1, 3]);
  });
});

describe("on.killed() goes by the player whose count of kills went up", () => {
  /** A unit struck dead, `mark` left in its record, and counted as `counted`'s kill as the game counts it. */
  const struck = (g: Units, n: number, mark: number, counted?: number) => {
    if (mark !== NOBODY) g.field(n, 0x90, 8, mark);
    g.field(n, 0x08, 32, 0); g.die(n);
    if (counted !== undefined) { const cell = KILLS + 4 * (12 * g.field(n, 0x64, 16) + counted); g.game.write(cell, g.game.read(cell) + 1); }
  };
  const heard = (more: string, put: (g: Units) => void, turn: (f: number, g: Units) => void) => played(`program(async () => { ${more} on.killed((u, by) => print(\`\${u.type} by \${by}\`)); });`, 14, put, turn).lines;
  for (const [name, more] of [["", ""], [", with on.attacked() in the map", "let hits = 0; on.attacked(() => { hits++; });"]]) {
    it(`a shot that lands after its shooter is gone is its owner's, whoever hit the unit before, or nobody${name}`, () => {
      expect(heard(more, (g) => { for (let i = 0; i < 4; i++) g.make(MARINE, 1, 40); }, (f, g) => {
        if (f === 3) { g.hit(0, 2, 256); g.hit(2, 2, 256); }
        if (f === 5) struck(g, 0, NOBODY, 0);
        if (f === 6) struck(g, 1, NOBODY, 0);
        // (A unit with the last attacker's own kill, and one of a player with a kill already.)
        if (f === 7) struck(g, 2, NOBODY, 2);
        if (f === 9) struck(g, 3, NOBODY, 7);
      })).toEqual(["5:0 by 0", "6:0 by 0", "7:0 by 2", "9:0 by 7"]);
    });
    it(`several dead of one type in a frame are shared out as the game counted them${name}`, () => {
      const lines = heard(more, (g) => { for (let i = 0; i < 6; i++) g.make(MARINE, 1, 40); g.make(ZERGLING, 1, 35); }, (f, g) => {
        if (f === 3) for (const n of [0, 1, 2, 6]) g.hit(n, 2, 256);
        // (Two that Player 3 hit before: one is his, one Player 1's shot out of nowhere. Another nobody hit, Player 6's. And a Zergling of Player 3's.)
        if (f === 5) { struck(g, 0, NOBODY, 0); struck(g, 1, 2, 2); struck(g, 3, NOBODY, 5); struck(g, 6, 2, 2); }
      });
      expect(lines.map((l) => l.split(":")[1]).sort()).toEqual(["0 by 0", "0 by 2", "0 by 5", "37 by 2"]);
    });
    it(`the last attacker stays where nobody's count went up: a hallucination, a kill of a player who has left; and a script's own kill of a unit is still nobody's${name}`, () => {
      expect(heard(more, (g) => { for (let i = 0; i < 4; i++) g.make(MARINE, 1, 40); }, (f, g) => {
        if (f === 3) for (const n of [0, 1, 2]) g.hit(n, 2, 256);
        if (f === 4) { g.field(0, 0xdc, 32, 0x40000000); struck(g, 0, NOBODY); }
        if (f === 6) { struck(g, 1, NOBODY); g.field(2, 0x90, 8, NOBODY); g.die(2); }
        if (f === 8) struck(g, 3, NOBODY);
      })).toEqual(["4:0 by 2", "6:0 by 2"]);
    });
  }
  it("the filter { by } and the { by } of kill() and damage() go by it too, and a count a script put back to 0 is no kill", () => {
    const { lines } = played(`program(async () => { on.killed({ by: P1 }, (u) => print(\`P1 \${u.owner}\`)); on.killed({ by: P3 }, (u) => print(\`P3 \${u.owner}\`)); let n = 0; while (true) { n++; if (n == 7) first({ owner: P8 })?.kill({ by: P3 }); await nextFrame(); } });`, 14,
      (g) => { g.make(MARINE, 1, 40); g.make(MARINE, 7, 40); g.make(MARINE, 1, 40); g.make(MARINE, 1, 40); }, (f, g) => {
        if (f === 3) { g.hit(0, 2, 256); g.hit(2, 2, 256); }
        if (f === 5) struck(g, 0, NOBODY, 0);
        if (f === 8) g.die(1);
        if (f === 9) g.game.write(KILLS, 0);
        if (f === 10) struck(g, 2, NOBODY);
        if (f === 12) struck(g, 3, NOBODY, 0);
      });
    expect(lines).toEqual(["5:P1 1", "8:P3 7", "10:P3 1", "12:P1 1"]);
  });
  it("kills pooled on one player, paid out and set back to 0 by the script leave the last attacker the killer, and the types beside them go by the counts", () => {
    const cell = (type: number, player: number) => `0x5878a4 + 4 * (${12 * type} + ${player})`;
    const pool = `const k = kills(P2, units.ZergZergling); if (k > 0) { setMemory(${cell(ZERGLING, 0)}, "add", 1); setMemory(${cell(ZERGLING, 1)}, "set", 0); }`;
    const put = (g: Units) => { for (let i = 0; i < 4; i++) g.make(ZERGLING, 7, 35); g.make(MARINE, 7, 40); };
    const turn = (f: number, g: Units) => {
      if (f === 3) g.hit(4, 1, 256);
      if (f >= 4 && f <= 10 && f % 2 === 0) struck(g, f / 2 - 2, 1, 1);
      if (f === 12) struck(g, 4, NOBODY, 2);
    };
    const want = ["4:37 by 1", "6:37 by 1", "8:37 by 1", "10:37 by 1", "12:0 by 2"];
    expect(heard("", put, turn)).toEqual(want);
    expect(played(`program(async () => { on.killed((u, by) => print(\`\${u.type} by \${by}\`)); while (true) { ${pool} await nextFrame(); } });`, 14, put, turn).lines).toEqual(want);
    // By an address worked out in the game, whatever its constant is: of the table, of a player counted from 1, of the table's end, of a pointer.
    for (const at of ["0x5878a4 + 4 * (444 + n)", "0x5878a0 + 4 * (445 + n)", "0x58a364 - 4 * (2292 - n)", "0x58a364 + 4 * (444 + n) - 0x2ac0", "base + 4 * n + -4", "0x5878a4 + 48 * (type + 1) + 4 * n - 96"]) {
      const byAddress = `const k = kills(P2, units.ZergZergling); if (k > 0) { n = 0; memory.u32[${at}] += 1; n = 1; memory.u32[${at}] = 0; }`;
      expect(played(`program(async () => { let n = 0, type = 38, base = 0x5878a4 + 4 * 445; on.killed((u, by) => print(\`\${u.type} by \${by}\`)); while (true) { ${byAddress} await nextFrame(); } });`, 14, put, turn).lines).toEqual([...want.slice(0, 4), "12:0 by 1"]);
    }
    // And one of the deaths table beside it, by a player counted from 1, is none of the kills'.
    expect(played(`program(async () => { let n = 0; on.killed((u, by) => print(\`\${u.type} by \${by}\`)); while (true) { n = 1 - n; memory.u32[0x58a364 + 4 * (n + 1) - 4] = 0; await nextFrame(); } });`, 14, put, turn).lines).toEqual(want);
    // A trigger's write likewise, and one of a trigger that moves the current player's pointer, whose target nobody knows: then no type's counts say anything.
    expect(played(`trigger(P1, [memory(${cell(ZERGLING, 1)}, ">=", 1)], [setMemory(${cell(ZERGLING, 0)}, "add", 1), setMemory(${cell(ZERGLING, 1)}, "set", 0)], { preserve: true });
      program(async () => { on.killed((u, by) => print(\`\${u.type} by \${by}\`)); });`, 14, put, turn).lines).toEqual(want);
    expect(played(`trigger(P1, [memory(${cell(ZERGLING, 1)}, ">=", 99)], [setMemory(0x6509b0, "set", 7), setMemory(0x6509b0, "set", 0)], { preserve: true });
      program(async () => { on.killed((u, by) => print(\`\${u.type} by \${by}\`)); });`, 14, put, turn).lines).toEqual([...want.slice(0, 4), "12:0 by 1"]);
  });
});

describe("on.killed() beside Medics", () => {
  it("hears a unit a Medic healed in the frame it died, and none a script killed", () => {
    const { lines } = played(`program(async () => { on.killed((u, by) => print(\`\${u.type} by \${by}\`)); on.died((u) => print("died")); let n = 0; while (true) { n++; if (n == 5) for (const u of unitsOf(P3)) u.kill(); await nextFrame(); } });`, 9,
      (g) => { g.make(MARINE, 1, 40); g.make(ZERGLING, 2, 35); }, (f, g) => { if (f === 3) { g.hit(1, 0, 256 * 34 + 200); g.hit(0, 0, 99 * 256); g.field(0, 0x08, 32, 200); } if (f === 6) g.die(1); });
    expect(lines).toEqual(["3:0 by 0", "3:died", "6:died"]);
  });
});

describe("a handler that waits", () => {
  it("may put a unit's variable back to null under a condition, in each of its hundred tasks", () => {
    // (The `if` is one trigger where it fits; where the variable's places are too many, a branch. The build found them one at a time,
    // sixteen at the most, and refused the script: "a branch with too many actions".)
    const { units } = played(`program(async () => { let total = 0; let last = null as Unit | null;
      on.killed(async (u, by) => { total += 1; if (total > 1) last = null; if (last) last.damage(4); });
      while (true) { await nextFrame(); if (total == 0) last = first({ owner: P3 }); } });`, 14,
      (g) => { g.make(MARINE, 1, 40); g.make(ZERGLING, 2, 35); g.make(ZERGLING, 1, 35); }, (f, g) => { if (f === 4) g.hit(0, 0, 99 * 256); if (f === 8) g.hit(2, 0, 99 * 256); });
    expect(units.field(1, 0x08, 32)).toBe(31 * 256);
  });
});

describe("damage() and kill() with { by }", () => {
  it("the kill is that player's, a player known or in a variable: on.killed() and the game's tables", () => {
    const { lines, units } = played(`program(async () => {
      on.attacked(() => print("no attack")); on.killed((u, by) => print(\`\${u.type} by \${by}\`));
      await sleep(frames(2));
      const who = new Map<Unit, Player>(); let p: Player = P2;
      for (const u of unitsOf(P8, { type: units.ZergZergling })) { who.set(u, p); p = P3; }
      for (const u of unitsOf(P8, { type: units.ZergZergling })) u.damage(100, { by: who.get(u) });
      for (const u of unitsOf(P8, { type: units.TerranMarine })) u.kill({ by: P1 });
      for (const u of unitsOf(P2)) u.damage(45, { by: P1 });
      for (const u of unitsOf(P1)) u.damage(100, { by: P1 });
    });`, 7, (g) => { g.make(ZERGLING, 7, 35); g.make(ZERGLING, 7, 35); g.make(MARINE, 7, 40); g.make(MEDIC, 0, 60); g.make(GHOST, 1, 45); }, () => {});
    expect(lines).toHaveLength(4);
    expect(new Set(lines.map((l) => l.split(":")[1]))).toEqual(new Set(["37 by 1", "37 by 2", "0 by 0", "1 by 0"]));
    const cell = (table: number, type: number, player: number) => units.game.read(table + 4 * (12 * type + player));
    expect([cell(KILLS, ZERGLING, 1), cell(KILLS, ZERGLING, 2), cell(DEATHS, ZERGLING, 7), cell(KILLS, MARINE, 0), cell(DEATHS, MARINE, 7), cell(KILLS, MEDIC, 0), cell(DEATHS, MEDIC, 0)]).toEqual([1, 1, 2, 1, 1, 0, 0]);
    // (A Ghost of Player 2's: its cell is the thirteenth of the table, a number that in an action is the current player.)
    expect([cell(KILLS, GHOST, 0), cell(DEATHS, GHOST, 1)]).toEqual([1, 1]);
  });

  it("and it is in the totals the game answers Men, Buildings, Factories and Any Unit from", () => {
    // units.dat's group flags, as the 1.16.1 game has them: men 0x08, buildings 0x10, factories 0x20; a larva is neither.
    const BARRACKS = 111, LARVA = 35, GROUPS = 0x6637a0, FLAGS: Record<number, number> = { [ZERGLING]: 0x09, [MARINE]: 0x0a, [DEPOT]: 0x12, [BARRACKS]: 0x32, [LARVA]: 0x01, [ZEALOT]: 0x0c };
    const script = `program(async () => {
      await sleep(frames(2));
      let by = P2; for (const u of unitsOf(P8, { type: units.TerranBarracks })) u.kill({ by });
      for (const u of unitsOf(P8)) u.damage(9999, { by: P1 });
      for (const u of unitsOf(P1)) u.kill({ by: P1 });
      for (const u of unitsOf(P2)) u.kill();
    });`;
    const made: [number, number][] = [[ZERGLING, 7], [ZERGLING, 7], [MARINE, 7], [DEPOT, 7], [BARRACKS, 7], [LARVA, 7], [ZEALOT, 0], [ZEALOT, 1]];
    const { units } = played(script, 6, (g) => {
      for (const [type, flags] of Object.entries(FLAGS)) { const a = GROUPS + Number(type), w = a & ~3; g.memory.set(w, ((g.memory.get(w) ?? 0) | (flags << (8 * (a & 3)))) >>> 0); }
      for (const [type, owner] of made) g.make(type, owner, 50);
    }, () => {});
    const of = (at: number, player: number) => units.game.read(at + 4 * player);
    // Killed by Player 1, by Player 2, and lost by Player 8, then by Player 1 and 2: men, buildings, factories.
    const KILLED = [0x581ea4, 0x581ff4, 0x582114], LOST = [0x581e74, 0x581fc4, 0x5820e4];
    expect([KILLED.map((a) => of(a, 0)), KILLED.map((a) => of(a, 1)), LOST.map((a) => of(a, 7)), LOST.map((a) => of(a, 0)), LOST.map((a) => of(a, 1))]).toEqual([[3, 1, 0], [0, 1, 1], [3, 2, 1], [0, 0, 0], [0, 0, 0]]);
    // The simulator, asked by class.
    const r = compile(script), sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [0, 1, 7], units: made.map(([type, owner]) => ({ type, owner, x: 100, y: 100, hp: 50, maxHp: 50 })) }).run(6);
    const CLASSES = [230, 231, 232, 229];
    expect([CLASSES.map((c) => sim.game.kills([0], c)), CLASSES.map((c) => sim.game.kills([1], c)), CLASSES.map((c) => sim.world.death(7, c)), CLASSES.map((c) => sim.world.death(0, c))]).toEqual([[3, 1, 0, 4], [0, 1, 1, 1], [3, 2, 1, 5], [0, 0, 0, 0]]);
  });
});

describe("an async handler", () => {
  const SCRIPT = `program(async () => { on.attacked({ owner: P2 }, async (u, amount, by) => { print(\`\${amount} by \${by}\`); await sleep(frames(4)); print("after"); }, { max: 2 }); });`;
  it("is a task for each hit, and one that finds them all waiting is let go without a word", () => {
    const { lines, compiled } = played(SCRIPT, 12, (g) => { for (let i = 0; i < 4; i++) g.make(MARINE, 1, 40); }, (f, g) => { if (f === 3) for (let i = 0; i < 4; i++) g.hit(i, 0, 256); if (f === 9) g.hit(0, 2, 512); });
    expect(lines).toEqual(["3:1 by 0", "3:1 by 0", "7:after", "7:after", "9:2 by 2"]);
    const quiet: boolean[] = [];
    eachStart(compiled.ir[0].body, (s) => { if (!s.listen) quiet.push(!!s.quiet); });
    expect(quiet).toEqual([true]);
  });
  it("is written out once when `by` may be a value of the game, for each player when it has to be known", () => {
    const starts = (body: string) => { let n = 0; eachStart(compile(`program(async () => { on.attacked(async (u, amount, by) => { await sleep(frames(4)); ${body} }); });`).ir[0].body, (s) => { if (!s.listen) n++; }); return n; };
    expect(starts("print(`${by}`);")).toBe(1);
    expect(starts(`print("hit", { to: by });`)).toBe(8);
  });
});

describe("once() in a handler that names the player", () => {
  it("is once whoever he is, and once for each where it asks about him; two calls of a function, and two turns, are two places", () => {
    const top = "const phase = (u: Unit, hp: number) => once(u.hp < hp);\n";
    const body = `hits[by] += 1; if (once(u.hp < 60)) print("half"); if (phase(u, 50)) print("50"); if (phase(u, 40)) print("40"); for (const h of [35, 25] as const) if (once(u.hp < h)) print(\`\${h}\`); if (rose(u.hp < 30)) print("rose");
      const mine = by; if (once(hits[mine] >= 2)) print(\`two of \${by}\`); if (by === P2 && once(u.hp < 60)) print("P2");`;
    const { lines } = played(`${top}program(async () => { let hits = [0, 0, 0, 0, 0, 0, 0, 0]; on.attacked({ owner: P8 }, (u, amount, by) => { ${body} }); });`, 16, (g) => { g.make(MARINE, 7, 100); }, (f, g) => { if (f > 2 && f < 12) g.hit(0, f % 3, 10 * 256); });
    // (P1 is first at 90 and 60, P2 at 80 and 50, P3 at 70 and 40: the points left after each hit.)
    expect(lines).toEqual(["6:two of 0", "7:half", "7:two of 1", "7:P2", "8:50", "8:two of 2", "9:40", "9:35", "10:25", "10:rose"]);
  });
  it("is so of on.killed() too", () => {
    const { lines } = played(`program(async () => { on.killed({ owner: P8 }, (u, by) => { if (once(u.type == units.ZergZergling)) print("first blood"); print(\`\${by}\`); }); });`, 8, (g) => { for (let i = 0; i < 3; i++) g.make(ZERGLING, 7, 5); }, (f, g) => { if (f > 2 && f < 6) g.hit(f - 3, f - 3, 9 * 256); });
    expect(lines).toEqual(["3:first blood", "3:0", "4:1", "5:2"]);
  });

  // A unit of Player 8 dies in every frame from the third on, each the kill of one of these.
  const kills = (body: string, by: number[], top = "", apart = 1) => played(`${top}program(async () => { let s = [0, 0, 0, 0, 0, 0, 0, 0], total = 0, g = 0, a = 0; ${body} while (true) { await nextFrame(); g++; } });`, 4 + by.length * apart + 14,
    (g) => { for (let i = 0; i < by.length; i++) g.make([MARINE, ZERGLING][i % 2], 7, 5); }, (f, g) => { if (f > 2 && (f - 3) % apart === 0 && (f - 3) / apart < by.length) g.hit((f - 3) / apart, by[(f - 3) / apart], 9 * 256); });
  const said = (r: { lines: string[] }) => r.lines.map((l) => l.slice(l.indexOf(":") + 1));
  const asked = (r: { compiled: CompileResult }) => r.compiled.hints.filter((h) => h.label === "for each player").length;

  it("is each task's own where the handler waits, or starts one that does", () => {
    const watch = "let t = 0; while (t < 9) { t++; await nextFrame(); if (rose(t % 4 === 3)) print(`${id}:${t}`); if (once(t > 4)) print(`${id} late`); }";
    for (const [body, players] of [[`on.killed(async (u, by) => { const id = u.type; ${watch} });`, [0, 2, 0]], [`on.killed((u, by) => { const id = u.type; start(async () => { ${watch} }); });`, [0, 2, 0]], [`on.killed(async (u) => { const id = u.type; ${watch} });`, [0, 2, 0]],
      [`on.attacked({ owner: P8 }, async (u, n, by) => { const id = u.type; ${watch} if (n > 99) print("much", { to: by }); });`, [0, 2, 0]], [`on.attacked({ owner: P8 }, (u, n, by) => { const id = u.type; if (n > 99) print("much", { to: by }); start(async () => { ${watch} }); });`, [0, 2, 0]]] as const) {
      const r = kills(body, [...players], "", 2), lines = said(r);
      expect([lines.filter((l) => l === "0:3").length, lines.filter((l) => l === "0:7").length, lines.filter((l) => l === "37:3").length, lines.filter((l) => l === "37:7").length, lines.filter((l) => l === "0 late").length, lines.filter((l) => l === "37 late").length], body).toEqual([2, 2, 1, 1, 2, 1]);
      expect(asked(r)).toBe(0);
    }
  });

  it("is each player's where what it asks may be another question for each of them, and the line says so when it cannot be told", () => {
    const by = [0, 0, 2, 0, 7, 2, 7];
    // (Two each, of P1, P3 and P8.)
    for (const [body, hints, top] of [["const { n } = rec[by]; if (once(n >= 2))", 1, ""], ["let mine = 0; mine = s[by]; if (once(mine >= 2))", 1, ""], ["const r = rec[by]; if (once(r.n >= 2))", 0, ""], ["if (once(two(by)))", 0, ""], ["if (s[by] >= 2 && once(g >= 0))", 1, ""], ["if (s[by] < 2) return; if (once(g >= 0))", 1, ""], ["if (reached(s[by]))", 0, "const reached = (n: number) => once(n >= 2);\n"]] as const) {
      const r = kills(`const rec = [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({ n: 0 })); const two = (p: Player) => s[p] >= 2; on.killed((u, by) => { s[by] += 1; rec[by].n += 1; ${body} print(\`\${by}\`); });`, by, top);
      expect([said(r), asked(r)], body).toEqual([["0", "2", "7"], hints]);
    }
    // (4.8.0's: whoever else has two, at each player's own kills.)
    const others = kills("on.killed((u, by) => { s[by] += 1; for (const p of [P1, P2, P3]) if (p !== by && once(s[p] >= 2)) print(`${p}`); });", [0, 0, 2, 1, 1, 0, 0]);
    expect([said(others), asked(others)]).toEqual([["0", "0", "1"], 1]);
  });

  it("is each player's where a function that is called for some of them alone sets what it asks about, and the line says so", () => {
    for (const body of ["const low = () => { hot = 1; }; on.killed((u, by) => { s[by] += 1; hot = 0; if (s[by] >= 2) low(); if (once(hot > 0))", "on.killed((u, by) => { s[by] += 1; hot = 0; when(s[by] >= 2, () => { hot = 1; }); if (once(hot > 0))", "on.killed((u, by) => { s[by] += 1; hot = 0; let men = 0; const add = () => { men++; }; for (let i = 0; i < s[by]; i++) add(); if (once(men >= 2))",
      "on.killed((u, by) => { s[by] += 1; hot = 0; [0, 1, 2, 3, 4, 5, 6, 7].forEach((p) => { if (p === by) hot = s[p]; }); if (once(hot >= 2))", "const c = new Mark(); on.killed((u, by) => { s[by] += 1; hot = 0; if (s[by] >= 2) c.low(); else c.high(); if (once(low))"]) {
      const r = kills(`let hot = 0; ${body} print(\`\${by}\`); });`, [0, 0, 2, 0, 7, 2, 7], "let low = shared(false);\nclass Mark { n = 0; low() { low = true; } high() { low = false; } }\nconst when = (c: boolean, f: () => void) => { if (c) f(); };\n");
      expect([said(r), asked(r)], body).toEqual([["0", "2", "7"], 1]);
    }
    const first = kills("let hot = 0; on.killed({ by: P2 }, () => { hot = 1; }); on.killed((u, by) => { if (once(hot > 0)) print(`${by}`); });", [0, 1, 2, 3]);
    expect([said(first), asked(first)]).toEqual([["1", "2", "3"], 1]);
    // (The handler itself, or the program, may set it and it is one for all.)
    const all = kills("let hot = 0; on.killed((u, by) => { hot = u.type; if (once(hot > 0 && g >= 0)) print(`${by}`); });", [0, 1, 2, 3]);
    expect([said(all), asked(all)]).toEqual([["1"], 0]);
    const left = kills("let hot = 5; on.created({ owner: P8 }, () => { hot++; }); on.killed((u, by) => { hot--; if (once(hot === 2)) print(`${by}`); if (rose(hot === 1)) print(`!${by}`); });", [0, 1, 2, 3, 4]);
    expect([said(left), asked(left)]).toEqual([["2", "!3"], 0]);
  });

  it("is each player's where it asks the game itself, which the handler may have written for him, and the line says so; a unit's hit points stay one for all", () => {
    const by = [0, 0, 2, 0, 7, 2, 7], set = 'setDeaths(P1, units.TerranMarine, "set", s[by]);', men = "deaths(P1, units.TerranMarine)";
    for (const body of [`${set} if (once(${men} >= 2))`, `${set} if (${men} < 2) return; if (once(total >= 0))`, `mark(s[by]); if (once(${men} >= 2))`, `${set} const n = ${men}; if (once(n >= 2))`, `${set} if (once(two))`,
      "stats(units.TerranMarine).armor = s[by]; if (once(stats(units.TerranMarine).armor >= 2))"]) {
      const r = kills(`const two = deaths(P1, units.TerranMarine, ">=", 2); on.killed((u, by) => { s[by] += 1; ${body} print(\`\${by}\`); });`, by, 'const mark = (n: number) => { setDeaths(P1, units.TerranMarine, "set", n); };\n');
      expect([said(r), asked(r)], body).toEqual([["0", "2", "7"], 1]);
    }
    const boss = (body: string) => { const r = played(`program(async () => { let s = [0, 0, 0, 0, 0, 0, 0, 0]; on.attacked({ owner: P8 }, (u, amount, by) => { s[by] += 1; ${body} print(\`\${by}\`); }); });`, 16, (g) => { g.make(MARINE, 7, 100); }, (f, g) => { if (f > 2 && f - 3 < by.length) g.hit(0, by[f - 3], 10 * 256); }); return [said(r), asked(r)]; };
    for (const body of ["u.kills = s[by]; if (once(u.kills >= 2))", "u.energy = s[by]; if (once(u.energy >= 2))"]) expect(boss(body), body).toEqual([["0", "2", "7"], 1]);
    // (What wears the boss down is one phase, and what the program itself has read is one number.)
    expect(boss("if (once(u.hp <= u.maxHp - 60 || u.hp <= 60 && u.type === units.TerranMarine && u.owner === P8))")[1]).toBe(0);
    const seen = kills("let ore = 0; ore = minerals(P8); on.killed((u, by) => { if (once(ore >= 0 && clamp(total, 0, 5) >= 0)) print(`${by}`); });", [0, 1]);
    expect([said(seen), asked(seen)]).toEqual([["0"], 0]);
    expect(asked({ compiled: compile("program(async () => { on.killed((u, by) => { if (once(elapsed() >= 60)) print(`${by}`); }); });") })).toBe(0);
  });

  it("is each player's where a loop counts in its own condition up to a number of his, and the line says so", () => {
    for (const body of ["let n = 0; while (n++ < s[by]) {} if (once(n > 2))", "a = 0; do {} while (a++ < s[by]); if (once(a > 2))", "a = 3; while (--a >= s[by]) {} if (once(a < 2))", "let n = 0; while ((n = n + 1) <= s[by]) {} if (once(n > 2))", "a = 0; while (a++ < s[by]) {} if (a > 2) if (once(total >= 0))"]) {
      const r = kills(`on.killed((u, by) => { s[by] += 1; ${body} print(\`\${by}\`); });`, [0, 0, 2, 0, 7, 2, 7]);
      expect([said(r), asked(r)], body).toEqual([["0", "2", "7"], 1]);
    }
    const all = kills("on.killed((u, by) => { total += 1; let n = 0; while (n < total) n++; if (once(n > 1)) print(`${by}`); });", [0, 1, 2, 3]);
    expect([said(all), asked(all)]).toEqual([["1"], 0]);
  });

  it("is one for all of them also under another that is, and after a way out by one", () => {
    const phases = (body: string) => { const r = played(`program(async () => { on.attacked({ owner: P8 }, (u, amount, by) => { ${body} }); });`, 16, (g) => { g.make(MARINE, 7, 100); }, (f, g) => { if (f > 2 && f < 12) g.hit(0, f % 3, 10 * 256); }); return [r.lines, asked(r)]; };
    // (Hit for 10 a frame by Players 1, 2 and 3 in turn.)
    for (const [body, lines] of [["if (once(u.hp < 80)) print(`two ${by}`); else if (once(u.hp < 60)) print(`three ${by}`); else if (once(u.hp < 40)) print(`four ${by}`);", ["5:two 2", "7:three 1", "9:four 0"]],
      ["if (once(u.hp < 80)) { print(`two ${by}`); return; } if (once(u.hp < 60)) print(`three ${by}`);", ["5:two 2", "7:three 1"]],
      ["if (once(u.hp < 80) || once(u.hp < 95)) print(`${by}`);", ["3:0", "5:2"]],
      ["let phase = 1; if (once(u.hp < 80)) phase = 2; if (once(phase === 2)) print(`${by}`); if (rose(u.hp < 60)) print(`three ${by}`); else if (rose(u.hp < 30)) print(`five ${by}`);", ["5:2", "7:three 1", "10:five 1"]]] as const) expect(phases(body), body).toEqual([lines, 0]);
    // (Not where the other is each player's own, or goes by a function that is called.)
    expect(asked(kills("on.killed((u, by) => { s[by] += 1; let mine = 0; mine = s[by]; if (once(mine >= 2)) print(`a${by}`);\nelse if (once(g >= 0)) print(`b${by}`); });", [0, 0, 2]))).toBe(2);
    expect(said(kills("on.killed((u, by) => { s[by] += 1; if (once(s[by] >= 2)) print(`a${by}`); else if (once(g >= 0)) print(`b${by}`); });", [0, 0, 2, 2]))).toEqual(["b0", "a0", "b2", "a2"]);
  });

  it("says nothing of a handler that goes on for the program's own player alone, and counts a function in it once", () => {
    for (const body of ["if (by !== CurrentPlayer) return; total += 1; if (once(total >= 2)) print(`${total}`);", "if (by === CurrentPlayer) { total += 1; if (once(total >= 2)) print(`${total}`); }", "total += 1; if (total > 0 && by === CurrentPlayer && once(total >= 3)) print(`${total}`);", "if (by !== CurrentPlayer || a > 5) { a += 1; return; } if (once(total >= 0)) print(\"own\");"]) {
      const r = kills(`on.killed((u, by) => { ${body} });`, [0, 1, 0, 2, 0]);
      expect([said(r).length, asked(r)], body).toEqual([1, 0]);
    }
    for (const body of ["if (by === CurrentPlayer) a += 1; if (by !== P2 && once(a > 0)) print(`${by}`);", "if (by !== CurrentPlayer) { a += 1; } if (s[by] >= 0 && once(a >= 0)) print(`${by}`);"]) expect(asked(kills(`on.killed((u, by) => { ${body} });`, [0, 1])), body).toBe(1);
    const inlined = (calls: string) => kills(`on.killed((u, by) => { ${calls} });`, [0, 1], "const ten = (n: number) => once(n >= 10);\n").compiled.hints.filter((h) => h.label.startsWith("inlined")).map((h) => h.label);
    expect([inlined("total++; if (ten(total)) print(\"x\");"), inlined("total++; if (ten(total)) print(\"x\"); if (ten(g)) print(\"y\");")]).toEqual([[], ["inlined ×2"]]);
  });

  it("takes no longer to compile for variables that go by each other", () => {
    const v = [0, 1, 2, 3], rest = Array.from({ length: 150 }, (_, i) => `if (g % ${i + 2} === 1) a += ${i % 5};`).join("\n");
    const time = (once: string) => {
      const source = `program(async () => { let g = 0, a = 0, ${v.map((i) => `v${i} = 0`).join(", ")}; on.killed((u, by) => { ${v.map((i) => `if (v${(i + 1) % 4} > ${i} && v${(i + 2) % 4} < 9) v${i} += 1; else if (v${i} > 5) v${i} = v${(i + 1) % 4} - v${(i + 2) % 4};`).join("\n")} ${v.map((i) => `if (${once}(v${i} > ${i + 1})) print("${i}");`).join("\n")} }); while (true) { await nextFrame(); g++;\n${rest} } });`;
      const from = performance.now();
      raw(source);
      return performance.now() - from;
    };
    time("");
    // (It was six times as long as without once().)
    expect(time("once") / time("")).toBeLessThan(3);
  }, 60000);

  it("takes no longer to compile for a handler of many stages, each with its way out", () => {
    const time = (once: string) => {
      const stages = Array.from({ length: 60 }, (_, i) => `case ${i}: if (${once}(total >= ${i * 3})) { print("Stage ${i}"); stage = ${i + 1}; } break;`).join("\n");
      const from = performance.now(), r = raw(`program(async () => { let stage = 0, total = 0; on.killed((u, by) => { total++; switch (stage) {\n${stages}\n} }); });`);
      expect(r.hints.filter((h) => h.label === "for each player")).toEqual([]);
      return performance.now() - from;
    };
    time("");
    // (It was fifteen times as long as without once(), and steeper with every stage; then three times, each question asked again for each player.)
    expect(time("once") / time("")).toBeLessThan(2.5);
  }, 60000);

  it("is one for all where the limit is a constant of the script, however deep it stands or it is worked out, and each player's where he picks it", () => {
    const top = `const BOSS = { hp: 100, phases: { two: 60 } }, PHASES = [{ at: 60, name: "two" }, { at: 30, name: "three" }], ROWS = [60, 60, 60, 60, 60, 60, 60, 60].map((at) => ({ deep: { at } }));
      const made = (n: number) => ({ list: [n, n / 2] }), MADE = made(60), HALF = Math.round(BOSS.hp * 0.6); enum Phase { Two = 60 }\n`;
    const boss = (body: string) => { const r = played(`${top}program(async () => { const own = { deep: { at: 60 } }; on.attacked({ owner: P8 }, (u, amount, by) => { ${body} }); });`, 16, (g) => { g.make(MARINE, 7, 100); }, (f, g) => { if (f > 2 && f < 9) g.hit(0, f % 3, 10 * 256); }); return [said(r), asked(r)]; };
    for (const limit of ["BOSS.phases.two", "PHASES[0].at", "MADE.list[0]", "HALF", "Math.max(BOSS.phases.two, PHASES[1].at)", "PHASES.length * 30", "Phase.Two", "own.deep.at"]) expect(boss(`if (once(u.hp < ${limit})) print(\`${"${by}"}\`);`), limit).toEqual([["1"], 0]);
    expect(boss("for (const p of PHASES) if (once(u.hp < p.at + 5)) print(`${p.name} ${by}`);")).toEqual([["two 0"], 0]);
    for (const limit of ["ROWS[by].deep.at", "PHASES[by === P1 ? 0 : 1].at + 30"]) expect(boss(`if (once(u.hp < ${limit})) print(\`${"${by}"}\`);`)[1], limit).toBe(0);
    expect(boss("if (once(u.hp < ROWS[by].deep.at)) print(`${by}`);")[0]).toEqual(["1", "2"]);
    expect(boss("const mine = { deep: { at: by === P2 ? 60 : 55 } }; if (once(u.hp < mine.deep.at)) print(`${by}`);")[0]).toEqual(["1", "2"]);
  });

  // What may stop a handler with an error, each its own way.
  const STOPS = `const chk = (n: number) => { if (n < 2) throw new Error("few"); };
      const deep = (n: number) => { chk(n); }; const each = (n: number, f: (n: number) => void) => { f(n); };
      function late(n: number) { try { chk(n); } finally { zero(); } } const zero = () => {};
      function own(n: number) { try { chk(n); } catch (e) { throw e; } }
      function sum(n: number): number { if (n < 2) throw new RangeError("few"); return n + 1; }
      class Purse { n = 0; check() { if (this.n < 2) throw new Error("few"); } get rich(): boolean { if (this.n < 2) throw new Error("few"); return true; } set coins(v: number) { if (v < 2) throw new Error("few"); this.n = v; } }
      class Few { constructor(n: number) { if (n < 2) throw new Error("few"); } }
      const last = (n: number) => { if (once(n >= 0)) return true; return false; };
      function* turns(n: number) { yield 1; if (n < 2) throw new Error("few"); yield 2; }\n`;
  const FIRST = "if (once(total > 0)) print(`${by}`);";
  /** Of a handler that may stop at `body` for some players, the once() after it is each player's; the line says it is for `of`. */
  const apart = (body: string, of: string) => {
    const r = kills(`const purse = new Purse(); on.killed((u, by) => { s[by] += 1; total++; ${body} ${FIRST} });`, [0, 0, 1, 1, 2, 2, 0], STOPS);
    expect([said(r).filter((l) => /^\d$/.test(l)), asked(r)], body).toEqual([["0", "1", "2"], 1]);
    const hint = r.compiled.hints.find((h) => h.label === "for each player")!.note;
    if (of) expect(hint, body).toContain(`: ${of} before it may stop the handler with an error`);
  };
  it("is each player's after a call that may stop the handler with an error for some of them, and the line says which call", () => {
    for (const [body, of] of [["chk(s[by]);", "chk()"], ["deep(s[by]);", "deep()"], ["each(s[by], chk);", "each()"], ["each(s[by], (n) => { if (n < 2) throw new Error(\"few\"); });", "each()"], ["late(s[by]);", "late()"], ["own(s[by]);", "own()"],
      ["let k = 0; k = sum(s[by]);", "sum()"], ["if (sum(s[by]) > 99) a = 0;", "sum()"], ["print(`t${sum(s[by])}`);", "sum()"], ["purse.n = s[by]; purse.check();", "Purse.check()"], ["purse.n = s[by]; if (purse.rich) a++;", "Purse.rich"], ["purse.coins = s[by];", "Purse.coins"]] as const) apart(body, of);
  });

  it("is so of a constructor's, a callback's, a generator's and a loop's error, and of one a finally lets through", () => {
    for (const [body, of] of [["const few = new Few(s[by]);", "new Few()"], ["[1, 2].forEach((x) => { if (s[by] < x) throw new Error(\"few\"); });", ""], ["for (const x of turns(s[by])) a += x;", ""], ["for (const x of [1, 2] as const) chk(s[by] * x);", "chk()"], ["let i = 0; while (i < 1) { i++; chk(s[by]); }", "chk()"],
      ["try { chk(s[by]); } finally { a++; }", "chk()"], ["try { a++; } catch { a--; } chk(s[by]);", "chk()"], ["chk(s[by]); chk(s[by] + 1);", "chk()"], ["let f = chk; if (a > 0) f = deep; f(s[by]);", ""]] as const) apart(body, of);
  });

  it("is so in a loop and in a function that is called, and one for all where the error is caught or comes after", () => {
    // (In a loop also of one that comes after it, and in a function that is called.)
    for (const body of ["for (let i = 0; i < total - total + 2; i++) { if (i > 0 && once(total > 0)) print(`${by}`); chk(s[by]); }", "const go = () => { chk(s[by]); if (once(total > 0)) print(`${by}`); }; go();"]) {
      const r = kills(`on.killed((u, by) => { s[by] += 1; total++; ${body} });`, [0, 0, 1, 1, 2, 2, 0], STOPS);
      expect([said(r).filter((l) => /^\d$/.test(l)), asked(r)], body).toEqual([["0", "1", "2"], 1]);
    }
    // (One for all as before where the error is caught, comes after it, is a task's own, or is of a function that is only written there.)
    for (const body of [`try { chk(s[by]); } catch { a++; } ${FIRST}`, `${FIRST} chk(s[by]);`, `const soft = () => { try { chk(s[by]); } catch { a++; } }; soft(); ${FIRST}`, `const no = () => { throw new Error("no"); }; if (total > 99) a++; ${FIRST}`, `start(async () => { chk(s[by]); }); ${FIRST}`, `zero(); if (last(total)) print(\`\${by}\`);`]) {
      const r = kills(`on.killed((u, by) => { s[by] += 1; total++; ${body} });`, [0, 0, 1, 1, 2, 2, 0], STOPS);
      expect([said(r).filter((l) => /^\d$/.test(l)), asked(r)], body).toEqual([["0"], 0]);
    }
  });

  it("in a finally comes once however the try is left, for each player and for each task", () => {
    // (Each of P1 and P3 is once in his copies, P1 leaving by the return first and P3 by the throw.)
    const r = kills("on.killed((u, by) => { s[by] += 1; try { try { if (by === P1 && s[by] === 1) return; if (s[by] === 1) throw new Error(\"x\"); a++; } finally { if (once(s[by] >= 1)) print(`f${by}`); } } catch { print(\"c\"); } });", [0, 2, 0, 2, 2, 0]);
    expect(said(r)).toEqual(["f0", "f2", "c"]);
    const waits = "on.killed({ owner: P8 }, async (u, by) => { let t = 0; while (t < 4) { t++; try { await nextFrame(); if (t === 2) continue; if (t === 3) break; } finally { if (once(t > 0)) print(`o${t}`); if (rose(t % 2 === 1)) print(`r${t}`); } } }, { max: 2 });";
    for (const body of [waits, waits.replace("async (u, by)", "async (u)")]) expect(said(kills(body, [0, 0])), body).toEqual(["o1", "r1", "o1", "r1", "r3", "r3"]);
  });

  it("is one for all of them also in a function that is handed the player, and of what anybody's kills count up", () => {
    const boss = "function onBossHit(u: Unit, amount: number, by: Player) { if (once(u.hp < 60)) print(\"Phase 2!\"); if (u.hp == 0) print(`Victory ${by}`); }\nconst PHASE = { three: 30 };\n";
    const { lines, compiled } = played(`${boss}program(async () => { on.attacked({ owner: P8 }, (u, amount, by) => onBossHit(u, amount, by)); on.attacked({ owner: P8 }, (u, amount, by) => { if (once(u.hp < PHASE.three)) print("Phase 3!"); }); });`, 16, (g) => { g.make(MARINE, 7, 100); }, (f, g) => { if (f > 2 && f < 13) g.hit(0, f % 3, 10 * 256); });
    expect(lines).toEqual(["7:Phase 2!", "10:Phase 3!", "12:Victory 0"]);
    expect(asked({ compiled })).toBe(0);
    const three = kills("on.killed((u, by) => { total += 1; a++; const all = total; if (once(all >= 3 && a > 0)) print(\"three\"); if (rose(total % 2 === 0)) print(\"even\"); });", [0, 1, 2, 3, 0]);
    expect([said(three), asked(three)]).toEqual([["even", "three", "even"], 0]);
  });
});

describe("a loop that waits in an async handler", () => {
  const poison = (body: string) => `program(async () => { on.attacked({ owner: P2 }, async (u, amount, by) => { ${body} print("done"); }, { max: 3 }); });`;
  it("is one loop in the map where its variable only counts, each task's its own, and its turns written out where it is read", () => {
    const once = "for (let i = 0; i < 4; i++) { await sleep(frames(2)); if (!u) break; if (u.hp < 20) continue; u.damage(2); }";
    const heard = (body: string) => played(poison(body), 24, (g) => { g.make(MARINE, 1, 40); g.make(ZERGLING, 1, 21); }, (f, g) => { if (f === 3) g.hit(0, 0, 256); if (f === 5) g.hit(1, 0, 256); });
    const a = heard(once), b = heard(once.replaceAll("i++)", "i++, i += 0)"));
    expect([JSON.stringify(a.compiled.ir).includes('"unrolled"'), a.units.field(0, 0x08, 32) >> 8, a.units.field(1, 0x08, 32) >> 8]).toEqual([false, 31, 18]);
    expect(a.lines).toEqual(b.lines);
    // (Each turn of one written out has a once() and a rose() of its own, also in a function it calls.)
    const early = `function say() { if (early()) print("o"); }\nconst early = () => once(minerals(P1) >= 0);\nclass A { n = 0; go() { say(); } }\n`;
    for (const body of ["if (once(u.hp > 0)) print(\"o\");", "if (rose(u.hp > 0)) print(\"o\");", "say();", "new A().go();"]) expect(JSON.stringify(compile(early + poison(`for (let i = 0; i < 4; i++) { await sleep(frames(2)); ${body} }`)).ir), body).toContain('"unrolled"');
    expect(JSON.stringify(compile(poison("for (let i = 0; i < 4; i++) { await sleep(frames(2)); print(`${i}`); }")).ir)).toContain('"unrolled"');
    expect(JSON.stringify(compile(`program(async () => { for (let i = 0; i < 4; i++) { await sleep(frames(2)); print("x"); } });`).ir)).toContain('"unrolled"');
  });
});

describe("on.attacked() in the simulator", () => {
  const WORLD: SimUnitInit[] = [{ type: MARINE, owner: 0, x: 100, y: 100, hp: 40 }, { type: ZERGLING, owner: 7, x: 120, y: 110, hp: 35 }, { type: ZEALOT, owner: 7, x: 120, y: 110, hp: 100, shields: 60, maxShields: 60 }];
  const sim = (source: string) => { const r = compile(source); return new ProgramSimulation(r.ir, { strings: r.strings, units: WORLD, locations: {}, players: [0, 1], unitStats: () => ({ hp: 40 }) }); };
  const printed = (s: ProgramSimulation): string[] => s.events.filter((e) => e.action.type === ActionType.DisplayText).map((e) => `${e.cycle}:${e.text}`);
  const SCRIPT = `program(async () => {
    on.killed((u, by) => print(\`killed \${u.type} by \${by}\`));
    on.attacked((u, amount, by) => { print(\`\${u.type} \${amount} by \${by} left \${u.hp}\`); u.kill(); });
    on.attacked({ by: P3 }, (u, amount) => print(\`P3 \${amount}\`));
    on.died((u) => print(\`died \${u.type}\`));
  });`;
  it("a kill by a player is an attack of all the unit had, heard before the death; one by nobody or its own player is none", () => {
    const s = sim(SCRIPT); s.run(2);
    const [marine, zergling, zealot] = s.game.units;
    s.game.slain(zergling, 0); s.game.slain(zealot, 2); s.run(1);
    expect(printed(s)).toEqual(["2:65 160 by 2 left 0", "2:37 35 by 0 left 0", "2:P3 160", "2:killed 65 by 2", "2:killed 37 by 0", "2:died 65", "2:died 37"]);
    s.game.slain(marine, 0); s.run(2);
    expect(printed(s).slice(7)).toEqual(["3:died 0"]);
  });
  it("a hit without an attacker, or its own player's, that kills it is the kill of whoever hit it last, as in the game; no count has it", () => {
    for (const by of [undefined, 7]) {
      const s = sim(`program(async () => { on.killed((u, by) => print(\`killed \${u.type} by \${by}\`)); on.died(() => print("died")); });`); s.run(2);
      const [marine, zergling, zealot] = s.game.units;
      s.game.hit(zergling, 6, 0); s.game.hit(zealot, 6, 0); s.run(2);
      s.game.hit(zergling, 500, by); s.game.hit(marine, 500); s.game.gone(zealot, true, undefined, false); s.run(1);
      expect(printed(s).map((l) => l.slice(l.indexOf(":") + 1))).toEqual(["killed 37 by 0", "died", "died", "died"]);
      expect((s.game as unknown as { killed: Map<number, number> }).killed.size).toBe(0);
    }
  });
  it("a hit on a unit gone the same frame is heard of one that died of it, or that a trigger() took away, but not once an action of a program's has killed", () => {
    for (const [body, want] of [["", ["2:hit 6", "2:died"]], ["killUnit(P3, units.TerranGhost);", ["2:died"]]] as const) {
      const s = sim(`program(async () => { on.attacked((u, amount) => print(\`hit \${amount}\`)); on.died(() => print("died")); while (true) { ${body} await nextFrame(); } });`); s.run(2);
      const u = s.game.units[1];
      s.game.hit(u, 6, 0); s.game.gone(u, false, undefined, false); s.run(2);
      expect(printed(s)).toEqual(want);
      s.game.hit(s.game.units[0], 40, 7); s.run(1);
      expect(printed(s).slice(want.length)).toEqual(["4:hit 40", "4:died"]);
    }
  });
  it("a hit that leaves some: every listener hears it, and damage() by a player is his kill", () => {
    const s = sim(`program(async () => { on.killed((u, by) => print(\`by \${by}\`)); on.attacked((u, n, by) => { u.heal(1); u.damage(99, { by }); }); on.attacked((u, n) => print(\`\${n}\`)); });`); s.run(2);
    const u = s.game.units[1]; u.hp = 30; s.game.attacked(u, 0); s.run(2);
    expect(printed(s)).toEqual(["2:5", "3:by 0"]);
    expect(s.game.kills([0], ZERGLING)).toBe(1);
  });
});

describe("what is said", () => {
  it("of a name misspelt in a filter: that alone", () => {
    expect(messages(`on.attacked({ type: units.Marine }, (u, n, by) => { u.heal(n); });`)).toEqual([expect.stringMatching(/^There is no units\.Marine\. Write units\.TerranMarine/)]);
    expect(messages(`on.killed({ owner: Player1 }, (u, by) => { print("x"); });`)).toEqual([expect.stringMatching(/^There is no Player1\. Write P1\.$/)]);
    expect(messages(`on.attacked({ type: units.Rhynadon }, (u, n, by) => { u.damge(n); });`)).toEqual([expect.stringMatching(/^There is no units\.Rhynadon\. Write units\./), expect.stringMatching(/^Property 'damge' does not exist/)]);
    expect(messages(`on.attacked({ type: units.Rhynadon }, (u, n, by, attacker) => { attacker.damage(n); });`)).toEqual([expect.stringMatching(/^There is no units\.Rhynadon\. Write units\./), expect.stringMatching(/^on.attacked\(\) hands on/)]);
    expect(messages(`on.attacked({ at: locations.Bse }, (u) => { u.heal(1); });`)).toEqual([expect.stringMatching(/^There is no locations\.Bse in the map\./)]);
  });
  it("of a wait in a handler that is not async: how one that waits is written", () => {
    const says = (source: string) => messages(`program(async () => { ${source} });`);
    expect(says(`on.attacked({ by: P1 }, (u, amount) => { sleep(frames(2)); });`)).toEqual(["A handler that waits is async and awaits: on.attacked(…, async (u, amount) => { await sleep(…); … })."]);
    expect(says(`on.died(() => { nextFrame(); });`)).toEqual(["A handler that waits is async and awaits: on.died(…, async () => { await nextFrame(); … })."]);
    expect(says(`on.died(() => { [1, 2].forEach((n) => { nextFrame(); }); });`)).toEqual([expect.stringMatching(/^sleep\(\) inside a function given to an array method/)]);
  });
  it("of a handler that asks for more than there is: one sentence", () => {
    expect(messages(`on.attacked((u, amount, by, attacker) => { attacker.kill(); });`)).toEqual(["on.attacked() hands on the unit, the amount and the player who hit it. The game does not keep which unit it was."]);
    expect(messages(`on.killed({ owner: P2 }, (u, by, x, y) => { u.heal(1); });`)).toEqual(["on.killed() hands on the unit and the player who killed it. The game does not keep which unit it was."]);
  });
  it("of a list with a cell for some players only: one sentence, for each place that reads it", () => {
    const by3 = (rest: string) => messages(`program(async () => { let d = [0, 0, 0]; ${rest} });`);
    expect(by3("on.attacked({ owner: P8 }, (u, n, by) => { d[by] += n; });")).toEqual(["by can be any player from P1 to P8, and d has 3 cells: give it 8."]);
    expect(by3("on.killed({ owner: P8 }, (u, by) => { d[by]++; });")).toEqual(["by can be any player from P1 to P8, and d has 3 cells: give it 8."]);
    // (Through a constant and a sum too; and a place he does not come into is the place's own fault.)
    expect(by3("on.killed((u, by) => { const k = by; d[k] += 1; });")).toEqual(["by can be any player from P1 to P8, and d has 3 cells: give it 8."]);
    expect(by3("on.killed((u, by) => { d[by + 1] += 1; });")).toEqual(["by can be any player from P1 to P8, and d has 3 cells, 0 … 2: for P3 this is d[3]. Give it a cell for each of them."]);
    expect(by3("on.killed((u, by) => { d[4] += 1; });")).toEqual(["d has 3 cells, 0 … 2; there is no d[4]."]);
    expect(by3("on.attacked({ owner: P8, by: P2 }, (u, n, by) => { d[by] += n; });")).toEqual([]);
  });
  it("of a value the handler gives back", () => {
    expect(messages(`on.attacked((u, amount) => { return amount / 2; });`)).toEqual(["What this function returns is not used. The hit is done: give hit points back with u.heal(…)."]);
    expect(messages(`on.attacked((u, amount) => { if (amount < 3) return; u.heal(1); });`)).toEqual([]);
  });
  it("of a filter by weapon or by the attacking unit", () => {
    expect(messages(`on.attacked({ weapon: weapons.GaussRifle }, (u) => {});`)).toEqual([expect.stringContaining("cannot look for a weapon")]);
    expect(messages(`on.attacked({ by: units.TerranMarine }, (u) => {});`)).toEqual([expect.stringContaining("cannot look for the type of the attacking unit")]);
    expect(messages(`on.attacked({ attacker: units.TerranMarine }, (u) => {});`)).toEqual([expect.stringContaining("cannot look for the type of the attacking unit")]);
    expect(messages(`on.attacked({ by: P9 }, (u) => {});`)[0]).toContain("by is the player who hit the unit");
  });
  it("of an amount the handler changes and does not read again", () => {
    const hints = (body: string) => compile(`on.attacked((u, amount) => { ${body} });`).hints.map((h) => h.label);
    expect(hints("amount = amount / 2;")).toContain("changes nothing in the game");
    expect(hints("amount = Math.min(amount, 9); u.heal(amount);")).not.toContain("changes nothing in the game");
  });
  it("of a player that is none", () => {
    expect(messages(`on.attacked((u) => { u.damage(3, { by: P9 }); });`)[0]).toContain("damage()'s option is { by: P1 }");
    expect(messages(`on.attacked((u) => { u.kill({ by: P9 }); });`)[0]).toContain("kill()'s option is { by: P1 }");
  });
});

describe("a Goliath, a Siege Tank and their guns", () => {
  const TANK = 5, TANK_GUNS = 6, SIEGED = 30, SIEGED_GUNS = 31, AT = 0x70;
  /** The game's two records: each points at the other. */
  const armed = (g: Units, hull: number, guns: number, owner: number): number => {
    const h = g.make(hull, owner, 100), t = g.make(guns, owner, 0);
    g.field(t, 0x08, 32, 1); g.field(h, AT, 32, place(t)); g.field(t, AT, 32, place(h));
    // units.dat's flags: Men, both.
    for (const type of [hull, guns, MARINE]) g.memory.set(0x6637a0 + (type & ~3), (g.memory.get(0x6637a0 + (type & ~3)) ?? 0) | (0x0a << (8 * (type & 3))));
    return h;
  };
  const both = (g: Units) => { armed(g, GOLIATH, TURRET, 1); armed(g, TANK, TANK_GUNS, 1); g.make(MARINE, 1, 40); };

  it("are one unit to a loop, a pick and a class, and the guns are found by their own type", () => {
    const { lines } = played(`const each = (p: Player, seen: (u: Unit) => void) => { for (const u of unitsOf(p)) seen(u); };
    program(async () => { await sleep(frames(2));
      let n = 0, men = 0, guns = 0; each(P2, (u) => { n += 1; }); for (const u of unitsOf(P2, { type: units.Men })) men += 1;
      for (const u of unitsOf(P2, { type: units.GoliathTurret })) { guns += 1; print(\`\${u.type}\`); }
      for (const u of unitsOf(P2)) print(\`\${u.type}\`);
      const f = first({ owner: P2 }); if (f) print(\`first \${f.type}\`);
      print(\`\${n} \${men} \${guns}\`);
    });`, 5, both, () => {});
    expect(lines.map((l) => l.split(":")[1])).toEqual(["4", "3", "5", "0", "first 3", "3 3 1"]);
  });

  it("a unit of the guns' type with no hull is a unit, as a mod may have it", () => {
    const { lines } = played(`program(async () => { await sleep(frames(2)); let n = 0; for (const u of unitsOf(P2)) n += 1; print(\`\${n}\`); });`, 5, (g) => { both(g); g.make(TURRET, 1, 80); }, () => {});
    expect(lines).toEqual(["3:4"]);
  });

  it("what is written to the hull reaches the guns, whether it was looped over, picked or handed on, and the hull's own does not", () => {
    const writes = `u.lockdown = 9; u.stasis = 8; u.maelstrom = 7; u.stim = 6; u.ensnare = 5; u.cooldown = 4; u.hallucinated = true; u.plague = 3; u.kills = 2; u.give(P3);`;
    for (const [name, body] of [["a loop", `for (const u of unitsOf(P2)) { ${writes} }`], ["its type", `for (const u of unitsOf(P2, { type: units.TerranGoliath })) { ${writes} }`], ["a pick", `const u = first({ type: units.TerranGoliath }); if (u) { ${writes} }`],
      ["a function", `const all = (u: Unit) => { ${writes} }; const g = first({ type: units.TerranGoliath }); if (g) { await nextFrame(); if (g) all(g); }`]]) {
      const { units } = played(`program(async () => { await sleep(frames(2)); ${body} });`, 8, both, () => {}, () => {});
      const read = (n: number) => [units.field(n, 0x117, 8), units.field(n, 0x119, 8), units.field(n, 0x124, 8), units.field(n, 0x115, 8), units.field(n, 0x116, 8), units.field(n, 0x55, 8), units.field(n, 0x56, 8), (units.field(n, 0xdc, 32) >>> 30) & 1, units.field(n, 0x4c, 8)];
      expect([name, read(0), read(1)]).toEqual([name, [9, 8, 7, 6, 5, 4, 4, 1, 2], [9, 8, 7, 6, 5, 4, 4, 1, 2]]);
      expect([name, units.field(1, 0x8f, 8)]).toEqual([name, 0]);
    }
  });

  it("given away, the game's counts of it go with it, of its type, its class and its supply: the finished ones' too when it is, and nothing for the guns or a hallucination", () => {
    const OVERLORD = 42, MEN = 0x08, set = (g: Units, at: number, type: number, v: number) => g.memory.set(at + (type & ~3), (g.memory.get(at + (type & ~3)) ?? 0) | (v << (8 * (type & 3))));
    const of = (g: Units, p: number) => ({ all: [MARINE, GOLIATH, TURRET, OVERLORD, ZEALOT].map((t) => g.game.read(0x582324 + 48 * t + 4 * p)), done: [MARINE, GOLIATH, OVERLORD].map((t) => g.game.read(0x584de4 + 48 * t + 4 * p)), men: [g.game.read(0x581de4 + 4 * p), g.game.read(0x581e14 + 4 * p)], terran: g.game.read(0x582204 + 4 * p), overlords: g.game.read(0x582144 + 4 * p) });
    const setUp = (g: Units) => {
      armed(g, GOLIATH, TURRET, 1); const m = g.make(MARINE, 1, 40), egg = g.make(OVERLORD, 1, 200), z = g.make(ZEALOT, 1, 100);
      for (const [type, group, uses, gives] of [[MARINE, 0x02 | MEN, 2, 0], [GOLIATH, 0x02 | MEN, 4, 0], [OVERLORD, 0x01 | MEN, 0, 16], [ZEALOT, 0x04 | MEN, 4, 0]]) { set(g, 0x6637a0, type, group); set(g, 0x663ce8, type, uses); set(g, 0x6646c8, type, gives); }
      g.memory.set(0x664080 + 4 * TURRET, 0x10); g.field(0, 0xdc, 32, 1); g.field(m, 0xdc, 32, 1); g.field(egg, 0xdc, 32, 0); g.field(z, 0xdc, 32, 0x40000001);
      for (const [type, n] of [[MARINE, 1], [GOLIATH, 1], [OVERLORD, 1]]) g.memory.set(0x582324 + 48 * type + 4, n);
      for (const type of [MARINE, GOLIATH]) g.memory.set(0x584de4 + 48 * type + 4, 1);
      g.memory.set(0x581de4 + 4, 3); g.memory.set(0x581e14 + 4, 2); g.memory.set(0x582204 + 4, 6);
    };
    const none = { all: [0, 0, 0, 0, 0], done: [0, 0, 0], men: [0, 0], terran: 0, overlords: 0 }, full = { all: [1, 1, 0, 1, 0], done: [1, 1, 0], men: [3, 2], terran: 6, overlords: 0 };
    for (const [body, to] of [["for (const u of unitsOf(P2)) u.give(P3);", 2], ["for (const u of unitsOf(P2)) { u.give(P1); u.give(P3); u.give(P3); }", 2], ["for (const u of unitsOf(P2)) u.give(P2);", 1], ["for (const u of unitsOf(P2)) u.give(P12);", 11], ["for (const u of unitsOf(P2)) { u.give(P3); u.give(P2); }", 1]] as const) {
      const { units } = played(`program(async () => { await sleep(frames(2)); ${body} });`, 6, setUp, () => {}, () => {});
      expect([body, ...[0, 1, 2, 11].map((p) => of(units, p))]).toEqual([body, ...[0, 1, 2, 11].map((p) => (p === to ? full : none))]);
    }
    // (Finished, the Overlord is counted as one, with the supply it gives.)
    const { units } = played("program(async () => { await sleep(frames(2)); for (const u of unitsOf(P2)) u.give(P3); });", 6, (g) => { setUp(g); g.field(3, 0xdc, 32, 1); g.memory.set(0x584de4 + 48 * OVERLORD + 4, 1); g.memory.set(0x581e14 + 4, 3); g.memory.set(0x582144 + 4, 16); }, () => {}, () => {});
    expect([of(units, 1), of(units, 2)]).toEqual([none, { ...full, done: [1, 1, 1], men: [3, 3], overlords: 16 }]);
  });

  it("a unit whose guns are written to by hand keeps its hull as it was, and a cooldown read is the guns'", () => {
    const { lines, units } = played(`program(async () => { await sleep(frames(2)); const g = first({ type: units.GoliathTurret }); if (g) { g.lockdown = 9; g.give(P3); }
      const u = first({ type: units.TerranGoliath }); if (u) print(\`\${u.cooldown}\`); for (const m of unitsOf(P2)) print(\`\${m.cooldown}\`); });`, 5, (g) => { both(g); g.field(1, 0x55, 8, 17); g.field(3, 0x55, 8, 3); }, () => {}, () => {});
    expect(lines.map((l) => l.split(":")[1])).toEqual(["17", "17", "3", "0"]);
    expect([units.field(0, 0x117, 8), units.field(0, 0x4c, 8), units.field(1, 0x117, 8), units.field(1, 0x4c, 8)]).toEqual([0, 1, 9, 2]);
  });

  it("what one fires at as it drives, its hull's order aimed at no unit, is what it aims at; and a hull's own target goes first", () => {
    // (0x5c: the unit an order is aimed at.) The Goliath drives, the tank attacks the Zergling, and a Marine beside them has no guns.
    const said = `const t = u.orderTarget; print(\`\${u.type} \${u.hasTarget} \${t ? t.type : -1}\`);`;
    for (const body of [`for (const u of unitsOf(P2)) { ${said} }`, `for (const type of [units.TerranGoliath, units.TerranSiegeTankTankMode, units.TerranMarine]) { const u = first({ type }); if (u) { ${said} } }`, `for (const u of unitsOf(P2, { type: units.TerranGoliath })) { ${said} } for (const u of unitsOf(P2, { type: units.TerranSiegeTankTankMode })) { ${said} } for (const u of unitsOf(P2, { type: units.TerranMarine })) { ${said} }`]) {
      const { lines } = played(`program(async () => { await sleep(frames(2)); ${body} await nextFrame(); ${body} });`, 6, (g) => { both(g); g.make(ZERGLING, 2, 35); g.make(GHOST, 2, 45); }, (f, g) => {
        if (f === 2) { g.field(1, 0x5c, 32, place(5)); g.field(2, 0x5c, 32, place(5)); g.field(3, 0x5c, 32, place(6)); }
        if (f === 4) for (const n of [1, 2, 3]) g.field(n, 0x5c, 32, 0);
      }, () => {});
      expect(lines.map((l) => l.split(":")[1])).toEqual(["3 true 37", "5 true 37", "0 false -1", "3 false -1", "5 false -1", "0 false -1"]);
    }
  });

  it("a give() and a stop() at many places of a script take little more than one of each, and each does what it says", () => {
    const bytes = (body: string) => { const out = buildOwnMap({ chk: CHK, compiled: compile(`program(async () => { let n = 0; while (true) { const u = first({ owner: P2 }); if (u) { n++; ${body} } await nextFrame(); } });`) }); if (isRefused(out)) throw new Error(out.refused); return out.stats.payloadBytes; };
    const many = (what: (i: number) => string) => Array.from({ length: 20 }, (_, i) => `if (n == ${i}) ${what(i)};`).join(" ");
    const none = bytes("");
    // (Written out at each place they came to 2,500,000 and 270,000 more. In 4.8.0, which left the guns behind, a give was 56,000. The game's counts that go with the unit are 80,000, once.)
    expect(bytes(many((i) => `u.give(P${1 + (i % 4)})`)) - none).toBeLessThan(450_000);
    expect(bytes(many(() => "u.stop()")) - none).toBeLessThan(200_000);
    const { units } = played(`program(async () => { await sleep(frames(2)); const tank = first({ type: units.TerranSiegeTankTankMode }), m = first({ type: units.TerranMarine }); if (tank) tank.give(P3); if (m) m.give(P1); await nextFrame(); if (tank) { tank.give(P1); tank.stop(); } first({ owner: P2 })?.give(P8); });`, 8, both, () => {}, () => {});
    expect([0, 1, 2, 3, 4].map((n) => units.field(n, 0x4c, 8))).toEqual([7, 7, 0, 0, 0]);
    expect([0, 1, 2, 3, 4].map((n) => units.field(n, 0x4d, 8))).toEqual([3, 3, 1, 1, 3]);
  });

  it("one order and one morph are heard, and the guns' by a listener that names them", () => {
    const { lines } = played(`program(async () => {
      on.order((u) => print(\`order \${u.type}\`)); on.order({ type: units.Men, owner: P2 }, async (u) => { await nextFrame(); print(\`men \${u.type}\`); }); on.order(units.SiegeTankTurretTankMode, (u) => print(\`guns \${u.type}\`));
      on.morphed((u, was) => print(\`\${was} to \${u.type}\`)); on.morphed(units.SiegeTankTurretSiegeMode, (u, was) => print(\`guns \${was} to \${u.type}\`)); on.morphed(units.TerranSiegeTankSiegeMode, () => print("sieged"));
    });`, 10, both, (f, g) => {
      if (f === 4) { g.field(2, 0x4d, 8, 10); g.field(3, 0x4d, 8, 19); }
      if (f === 7) { g.field(2, 0x64, 16, SIEGED); g.field(3, 0x64, 16, SIEGED_GUNS); }
    });
    expect(lines).toEqual(["4:order 5", "4:guns 6", "5:men 5", "7:5 to 30", "7:guns 6 to 31", "7:sieged"]);
  });
});

describe("a field read with ?. of a unit that is not there", () => {
  // (Every field of no unit reads 0, which is Player 1, a Marine and no hit points; the map's one Marine is Player 1's.)
  const SAID = `const who = (u: Unit | null) => (u?.owner == P1 ? "y" : "n");
    program(async () => { await sleep(frames(2));
      const one = first({ type: units.TerranMarine }), none = first({ type: units.TerranGoliath });
      for (let i = 0; i < 2; i++) {
        let u = one; if (i === 1) u = none;
        const owner = u?.owner, hp = u?.hp, burrowed = u?.burrowed;
        print(\`\${who(u)}\${u?.owner === P1 ? "y" : "n"}\${P1 != u?.owner ? "n" : "y"}\${u?.type == units.TerranMarine ? "y" : "n"}\${u?.burrowed === false ? "y" : "n"}\${u?.hp === undefined ? "n" : "y"}\${owner == P1 ? "y" : "n"}\${owner === undefined ? "n" : "y"}\${hp !== undefined ? "y" : "n"}\${burrowed === false ? "y" : "n"}\`);
      }
      print(\`\${first({ type: units.TerranGoliath })?.owner == P1 ? "y" : "n"}\${first({ type: units.TerranMarine })?.owner == P1 ? "y" : "n"}\`);
      let asked = 0; const mine = () => { asked += 1; return P1 as Player; };
      print(\`\${none?.owner == mine() ? "y" : "n"}\${one?.owner == mine() ? "y" : "n"} \${asked}\`);
      const before = one?.owner; one?.remove(); print(\`\${one?.owner == P1 ? "y" : "n"}\${before == P1 ? "y" : "n"}\`);
    });`;
  const WANT = ["yyyyyyyyyy", "nnnnnnnnnn", "ny", "ny 2", "ny"];
  it("is no player, no type and not false, in place and kept in a name", () => {
    const { lines, compiled } = played(SAID, 6, (g) => { g.make(MARINE, 0, 40); }, () => {});
    expect(lines.map((l) => l.split(":").slice(1).join(":"))).toEqual(WANT);
    const sim = new ProgramSimulation(compiled.ir, { strings: compiled.strings, units: [{ type: MARINE, owner: 0, hp: 40 }] }).run(6);
    expect(sim.events.filter((e) => e.text !== undefined && /^[yn]/.test(e.text)).map((e) => e.text)).toEqual(WANT);
  });
});
