/**
 * The standard library (TrigScript 4): modules of TrigScript shipped with the compiler and imported as
 * "trigscript/<name>" — fog first. What joins a script's files and when, the location a library reserves, and what the
 * fog's functions compile to: a picture's brushes, read back out of the IR, light the picture's tiles. Workers'
 * autoMining(), spells' autoRestore(), and card's right-click on a button.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript, type CompileResult } from "../compiler/compiler";
import { defaultScriptNames, type ScriptNames } from "../compiler/names";
import { defaultLib } from "../bundle/lib.mjs";
import { STDLIB_SOURCES } from "../compiler/generated/stdlib";
import { stdlibImports } from "../compiler/stdlib";
import { bodiesOf, type Program, type Stmt } from "../compiler/ir";
import { ProgramSimulation } from "../compiler/simulateIr";
import { ORDER_NAMES } from "../compiler/orders";

const LIB = defaultLib();
const NAMES = defaultScriptNames();
const compile = (main: string, names: ScriptNames = NAMES): CompileResult => compileScript(ts, { "main.ts": main }, names, { lib: LIB });
const ok = (main: string, names?: ScriptNames): CompileResult => {
  const r = compile(main, names);
  expect(r.diagnostics.map((d) => `${d.file}:${d.line}: ${d.message}`)).toEqual([]);
  return r;
};

/** Every statement of a program, depth first. */
function walk(stmts: Stmt[], out: Stmt[] = []): Stmt[] {
  for (const s of stmts) {
    out.push(s);
    for (const key of ["body", "then", "else"] as const) {
      const inner = (s as unknown as Record<string, unknown>)[key];
      if (Array.isArray(inner)) walk(inner as Stmt[], out);
    }
    const call = (s as unknown as { call?: { body?: Stmt[] } }).call;
    if (call?.body) walk(call.body, out);
    // A loop unrolled when the script is built: a copy of its body for each turn.
    const turns = (s as unknown as { iterations?: Stmt[][] }).iterations;
    if (turns) for (const t of turns) walk(t, out);
    const cases = (s as unknown as { cases?: { body: Stmt[] }[] }).cases;
    if (cases) for (const c of cases) walk(c.body, out);
  }
  return out;
}

/** The brushes' unit types, size 1 first, as stdlib/fog.ts has them. */
const BRUSH_UNITS = [55, 56, 57, 22, 82, 28, 29, 21, 86, 80, 88];
const SHAPES = (() => {
  const src = STDLIB_SOURCES.fog;
  const block = src.slice(src.indexOf("export const SHAPES"), src.indexOf("];", src.indexOf("export const SHAPES")));
  return [...block.matchAll(/\[("[^\]]*")\]/g)].map((m) => JSON.parse(`[${m[1]}]`) as string[]);
})();

/** The tiles a program's brushes light, worked out from its IR: each Create Unit at the location centred just before. */
function litBy(p: Program): Set<string> {
  const lit = new Set<string>();
  let at: [number, number] | null = null;
  for (const s of walk(p.body)) {
    if (s.kind === "centerLocation" && s.x.kind === "const" && s.y.kind === "const") at = [(s.x.value - 16) / 32, (s.y.value - 16) / 32];
    if (s.kind === "action" && s.record.type === 44 && at) {
      const size = BRUSH_UNITS.indexOf(s.record.unitId) + 1;
      const shape = SHAPES[size - 1];
      const cy = shape.findIndex((r) => r.includes("@")), cx = shape[cy].indexOf("@");
      shape.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] !== ".") lit.add(`${at![0] + x - cx},${at![1] + y - cy}`); });
    }
  }
  return lit;
}

describe("the standard library", () => {
  it("is embedded as it is in stdlib/", () => {
    const dir = join(import.meta.dirname, "..", "stdlib");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    expect(Object.keys(STDLIB_SOURCES).sort()).toEqual(files.map((f) => f.replace(/\.tsx?$/, "")).sort());
    for (const f of files) expect(STDLIB_SOURCES[f.replace(/\.tsx?$/, "")]).toBe(readFileSync(join(dir, f), "utf8"));
  });

  it("joins a script only when imported: fog's canvas is a program of its own", () => {
    expect(stdlibImports([`import { fog } from "trigscript/fog";`])).toEqual(["fog"]);
    expect(stdlibImports([`import { units } from "trigscript";`])).toEqual([]);
    expect(ok(`program(() => {});`).ir.length).toBe(1);
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { fog.light(P1, 10, 10, 3); await nextFrame(); });`);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/fog.ts", "main.ts"]);
  });

  it("an unknown module is TypeScript's error", () => {
    expect(compile(`import { x } from "trigscript/nope";`).diagnostics.map((d) => d.message).join()).toMatch(/Cannot find module 'trigscript\/nope'/);
  });

  it("fog's canvas sets every brush's sight and asks for a wiped board, every frame", () => {
    // (An import nothing uses is dropped by TypeScript, and with it the canvas: this one is used.)
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { fog.light(P1, 1, 1, 1); });`);
    const writes = walk(r.ir[0].body).filter((s): s is Extract<Stmt, { kind: "tableWrite" }> => s.kind === "tableWrite");
    expect(writes.filter((w) => w.cell.name === "unit.sight").map((w) => [w.cell.index, w.value])).toEqual(BRUSH_UNITS.map((u, i) => [u, { kind: "const", value: i + 1 }]));
    expect(writes.some((w) => w.cell.name === "memory.vision.countdown")).toBe(true);
  });
});

describe("reserveLocation", () => {
  it("takes the highest location of the first 63 the map does not use, and keeps it for the same reason", () => {
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { fog.light(P1, 10, 10, 2); await nextFrame(); });`);
    const centred = walk(r.ir[1].body).filter((s) => s.kind === "centerLocation");
    expect(centred.map((s) => (s as Extract<Stmt, { kind: "centerLocation" }>).location)).toEqual([63]);
  });

  it("steps past a location the map uses", () => {
    const names = defaultScriptNames();
    names.locations.entries.push({ value: 63, keys: ["Mine"] });
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { while (true) { if (keyPressed(P1, "F7")) fog.light(P1, 10, 10, 2); await nextFrame(); } });`, names);
    const centred = walk(r.ir[1].body).find((s) => s.kind === "centerLocation") as Extract<Stmt, { kind: "centerLocation" }>;
    expect(centred.location).toBe(62);
  });

  it("says what it needs", () => {
    expect(compile(`const at = reserveLocation("");`).diagnostics.map((d) => d.message).join()).toMatch(/reserveLocation\(\) takes the reason/);
  });
});

describe("fog", () => {
  it("light() with a known size is one location move, one Create Unit and one Remove Unit", () => {
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { fog.light(P1, 30, 20, 5); await nextFrame(); });`);
    const s = walk(r.ir[1].body);
    expect(s.filter((x) => x.kind === "centerLocation")).toMatchObject([{ x: { value: 30 * 32 + 16 }, y: { value: 20 * 32 + 16 }, size: { width: { value: 32 }, height: { value: 32 } } }]);
    const actions = s.filter((x): x is Extract<Stmt, { kind: "action" }> => x.kind === "action").map((a) => [a.record.type, a.record.unitId]);
    expect(actions).toEqual([[44, BRUSH_UNITS[4]], [24, BRUSH_UNITS[4]]]);
    expect(s.some((x) => x.kind === "if")).toBe(false);
    // The size known when the script is built: of disc()'s switch, only its case is built.
    expect(s.filter((x) => x.kind === "switch").map((x) => (x as Extract<Stmt, { kind: "switch" }>).cases.length)).toEqual([1]);
  });

  it("light() with a size the program works out keeps the choice for the game", () => {
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { let n = 3; while (true) { fog.light(P1, 30, 20, n); n = n % 11 + 1; await nextFrame(); } });`);
    expect(walk(r.ir[1].body).filter((x) => x.kind === "action" && x.record.type === 44)).toHaveLength(11);
  });

  it("a picture's brushes light exactly its lit tiles, when every part of it is three wide and four tall", () => {
    const rows = ["######......", "######......", "######......", "######......", "############", "############", "############", "############"];
    const r = ok(`import { fog } from "trigscript/fog";\nconst pic = fog.picture(${JSON.stringify(rows)});\nprogram(async () => { fog.light(P1, 40, 30, pic); await nextFrame(); });`);
    const want = new Set<string>();
    rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === "#") want.add(`${40 + x},${30 + y}`); });
    expect([...litBy(r.ir[1])].sort()).toEqual([...want].sort());
  });

  it("a thin line is drawn a tile thick rather than lost", () => {
    const rows = ["##########"];
    const r = ok(`import { fog } from "trigscript/fog";\nconst pic = fog.picture(${JSON.stringify(rows)});\nprogram(async () => { fog.light(P1, 10, 10, pic); await nextFrame(); });`);
    const lit = litBy(r.ir[1]);
    for (let x = 0; x < 10; x++) expect(lit.has(`${10 + x},10`)).toBe(true);
  });

  it("dark ink: the # tiles stay dark — a line one tile wide exactly — and the rest of the rectangle is lit", () => {
    const rows = Array.from({ length: 10 }, () => "......#......");
    const r = ok(`import { fog } from "trigscript/fog";\nconst pic = fog.picture(${JSON.stringify(rows)}, { ink: "dark" });\nprogram(async () => { fog.light(P1, 20, 20, pic); await nextFrame(); });`);
    const want = new Set<string>();
    rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] !== "#") want.add(`${20 + x},${20 + y}`); });
    expect([...litBy(r.ir[1])].sort()).toEqual([...want].sort());
  });

  it("light() is one function for a size and a picture: only the side its argument takes is compiled", () => {
    const r = ok(`import { fog } from "trigscript/fog";\nconst pic = fog.picture(["####", "####", "####", "####"]);\nprogram(async () => { let n = 2; fog.light(P1, 5, 5, n); fog.light(P1, 20, 20, pic); await nextFrame(); });`);
    const creates = walk(r.ir[1].body).filter((s) => s.kind === "action" && s.record.type === 44);
    expect(creates.length).toBe(11 + 2); // the size the program holds: one Create Unit per size, in the if-chain; the 4 × 4 picture: two size-1 brushes (3 wide each)
    expect(compile(`import { fog } from "trigscript/fog";\nprogram(() => {\n  // @ts-expect-error\n  fog.light(P1, 5, 5, "big");\n});`).diagnostics.length).toBeGreaterThan(0);
  });

  it("reveal() walks the map's own size, read in the game", () => {
    const r = ok(`import { fog } from "trigscript/fog";\nprogram(async () => { fog.reveal(P1); await nextFrame(); });`);
    expect(JSON.stringify(r.ir[1].body)).toContain(`"name":"memory.map.width"`);
  });
});

describe("typeof in an inlined function", () => {
  it("is known when the script is built, for a value and for a program's variable, and only the live side is compiled", () => {
    const lib = `export const pay = game((player: Player, amount: number | string) => {
  if (typeof amount === "number") setResources(player, "add", amount, "ore");
  else displayText(amount);
});`;
    const run = (body: string) => compileScript(ts, { "main.ts": `import { pay } from "./lib";\nprogram(() => { ${body} });`, "lib.ts": lib }, NAMES, { lib: LIB });
    for (const [body, type] of [[`pay(P1, 5);`, 26], [`let n = 3; pay(P1, n);`, 26], [`pay(P1, "hello");`, 9]] as const) {
      const r = run(body);
      expect(r.diagnostics).toEqual([]);
      const actions = walk(r.ir[0].body).filter((s): s is Extract<Stmt, { kind: "action" }> => s.kind === "action");
      expect(actions.map((a) => a.record.type)).toEqual([type]);
      expect(walk(r.ir[0].body).some((s) => s.kind === "if")).toBe(false);
    }
  });
});

describe("nextFrame() and a sized centerLocation", () => {
  it("nextFrame() is a sleep of one frame", () => {
    const r = ok(`program(async () => { await nextFrame(); });`);
    expect(r.ir[0].body).toMatchObject([{ kind: "sleep", cycles: 1 }]);
    expect(compile(`program(async () => {\n  // @ts-expect-error\n  await nextFrame(2);\n});`).diagnostics.map((d) => d.message).join()).toMatch(/nextFrame\(\) takes nothing/);
  });

  it("centerLocation with a width and a height carries the size; four arguments is an error", () => {
    const r = ok(`program(() => { let x = 5; centerLocation(3 as Location, x, 64, 32, 48); });`);
    expect(walk(r.ir[0].body).find((s) => s.kind === "centerLocation")).toMatchObject({ size: { width: { value: 32 }, height: { value: 48 } } });
    expect(compile(`program(() => {\n  // @ts-expect-error\n  centerLocation(3 as Location, 1, 2, 3);\n});`).diagnostics.map((d) => d.message).join()).toMatch(/a width and a height to size it too/);
  });
});

describe("fog, as the simulator draws it", () => {
  /** A script's fog after `frames` frames of the simulator: player 1's, the top-left `w` × `h` tiles. */
  const fogAfter = (main: string, frames: number, w = 128, h = 96): string[] => {
    const r = ok(main);
    const sim = new ProgramSimulation(r.ir, { strings: r.strings });
    sim.run(frames);
    return sim.fog(0, { x: 0, y: 0, width: w, height: h });
  };

  it("draws a brush's tiles where it is made, and the countdown wipes them the next frame", () => {
    const lit = (rows: string[]) => rows.join("").split("").filter((c) => c === "#").length;
    const once = `import { fog } from "trigscript/fog";\nprogram(async () => { await nextFrame(); fog.light(P1, 30, 20, 3); await nextFrame(); await nextFrame(); });`;
    expect(lit(fogAfter(once, 2))).toBe(52); // size 3: 52 tiles
    expect(lit(fogAfter(once, 4))).toBe(0);
  });

  it("fog.show(n) keeps a picture on the board n frames, then the board is wiped", () => {
    const lit = (rows: string[]) => rows.join("").split("").filter((c) => c === "#").length;
    const shown = `import { fog } from "trigscript/fog";\nprogram(async () => { await nextFrame(); fog.light(P1, 30, 20, 3); await fog.show(3); await nextFrame(); await nextFrame(); });`;
    expect([2, 3, 4, 5].map((f) => lit(fogAfter(shown, f)))).toEqual([52, 52, 52, 0]);
  });

  it("fog.rect is exact from 3 × 4 up", () => {
    const rows = fogAfter(`import { fog } from "trigscript/fog";\nprogram(async () => { let w = 7, h = 9; while (true) { fog.rect(P1, 10, 12, w, h); await nextFrame(); } });`, 3, 40, 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) expect(rows[y][x] === "#", `${x},${y}`).toBe(x >= 10 && x < 17 && y >= 12 && y < 21);
  });

  // Columns of random heights, with and without shading, in both inks: every tile as the layout says.
  for (const ink of ["light", "dark"] as const) {
    it(`fog.columns, ${ink} ink: each column lit from the middle out (light) or from the edges in (dark), exactly`, () => {
      let seed = ink === "light" ? 7 : 11;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 97);
      const heights = Array.from({ length: 24 }, () => rnd());
      const rows = fogAfter(`import { fog } from "trigscript/fog";
const H = ${JSON.stringify(heights)};
const VIEW = { count: 24, height: 96, ink: "${ink}" } as const;
program(async () => { const hs: number[] = new Array(24).fill(0); let i = 0; while (i < 24) { hs[i] = H[i]; i++; } while (true) { fog.columns(P1, 1, 0, VIEW, hs); await nextFrame(); } });`, 3);
      for (let c = 0; c < 24; c++) {
        const a = Math.min(heights[c] >> 1, 48);
        for (let x = 1 + 3 * c; x < 4 + 3 * c; x++) for (let y = 0; y < 96; y++) {
          const wall = y >= 48 - a && y < 48 + a;
          // (A wall less than 4 tall is drawn a brush tall: the one place the picture may be off, and only by a tile or two.)
          if (ink === "light" && a < 2) continue;
          if (ink === "dark" && a > 46) continue;
          expect(rows[y][x] === "#", `column ${c} (${heights[c]} tall), tile ${x},${y}`).toBe(ink === "light" ? wall : !wall);
        }
      }
    });
  }

  it("fog.columns, outline (the default): every column its top and bottom edges, and whole where one face meets another, on the nearer", () => {
    const rows = fogAfter(`import { fog } from "trigscript/fog";
const VIEW = { count: 4, height: 96 } as const;
program(async () => { const hs: number[] = [60, 60, 80, 80]; const faces: number[] = [3, 3, 8, 8]; while (true) { fog.columns(P1, 1, 0, VIEW, hs, faces); await nextFrame(); } });`, 3);
    const column = (c: number) => rows.map((r) => r[2 + 3 * c]).join("");
    const hollow = (a: number) => ".".repeat(48 - a) + "#".repeat(4) + ".".repeat(2 * a - 8) + "#".repeat(4) + ".".repeat(48 - a);
    expect(column(0)).toBe(hollow(30));
    expect(column(1)).toBe(hollow(30));
    // Faces 3 and 8 meet between columns 1 and 2: the taller, 2, is the edge.
    expect(column(2)).toBe(".".repeat(8) + "#".repeat(80) + ".".repeat(8));
    expect(column(3)).toBe(hollow(40));
  });

  it("fog.columns with shading: a shaded column is hollow, lit a brush deep along its top and bottom edges", () => {
    const rows = fogAfter(`import { fog } from "trigscript/fog";
const VIEW = { count: 2, height: 96, ink: "light", shading: "hollow" } as const;
program(async () => { const hs: number[] = [80, 80]; const sh: number[] = [0, 1]; while (true) { fog.columns(P1, 1, 0, VIEW, hs, sh); await nextFrame(); } });`, 3);
    const column = (x: number) => rows.map((r) => r[x]).join("");
    expect(column(2)).toBe(".".repeat(8) + "#".repeat(80) + ".".repeat(8));
    const want = ".".repeat(8) + "#".repeat(4) + ".".repeat(72) + "#".repeat(4) + ".".repeat(8);
    expect(column(5)).toBe(want);
  });

  it("fog.columns, panelled: hollow, and lit a brush deep across each half's quarters", () => {
    const rows = fogAfter(`import { fog } from "trigscript/fog";
const VIEW = { count: 1, height: 96, ink: "light", shading: "panelled" } as const;
program(async () => { const hs: number[] = [80]; const sh: number[] = [1]; while (true) { fog.columns(P1, 1, 0, VIEW, hs, sh); await nextFrame(); } });`, 3);
    const column = rows.map((r) => r[2]).join("");
    // Half its height is 40: the edges (rows 8–11, 84–87) and bands centred 10, 20 and 30 rows from the middle.
    const lit = new Set<number>();
    for (const r of [8, 9, 10, 11, 84, 85, 86, 87]) lit.add(r);
    for (const at of [10, 20, 30]) for (let d = -2; d < 2; d++) { lit.add(48 - at + d); lit.add(48 + at + d); }
    expect(column).toBe(Array.from({ length: 96 }, (_, y) => (lit.has(y) ? "#" : ".")).join(""));
  });
});

describe("trigscript/workers", () => {
  const IMPORTED = `import { autoMining } from "trigscript/workers";\n`;

  it("autoMining() at the top of a script is the library's program: a listener for new orders that gives the gather order", () => {
    const r = ok(`${IMPORTED}autoMining();`);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/workers.ts"]);
    const statements = bodiesOf(r.ir[0]).flatMap((body) => walk(body));
    expect(statements.some((s) => s.kind === "unitLoop" && s.source === "ordered")).toBe(true);
    expect(statements.some((s) => s.kind === "unitDo" && s.verb.do === "gather")).toBe(true);
  });

  it("imported and not called, it adds nothing", () => {
    expect(ok(`${IMPORTED}program(() => {});`).ir.map((p) => p.at?.file)).toEqual(["main.ts"]);
  });

  it("stands beside the script's own on.order() listeners", () => {
    const r = ok(`${IMPORTED}autoMining();\non.order((u, order) => { if (order == orders.Move) print("moved"); });\nprogram(async () => { on.order((u) => { print("ordered"); }); });`);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/workers.ts", "main.ts", "main.ts"]);
  });

  it("called again, in the same file or another, it adds nothing", () => {
    expect(ok(`${IMPORTED}autoMining();\nautoMining();`).ir.map((p) => p.at?.file)).toEqual(["__trigscript__/workers.ts"]);
    const r = compileScript(ts, { "main.ts": `${IMPORTED}import "./more";\nautoMining();`, "more.ts": `${IMPORTED}autoMining();` }, NAMES, { lib: LIB });
    expect(r.diagnostics).toEqual([]);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/workers.ts"]);
  });

  it("inside a program it is an error at the call, as a program made in a program is", () => {
    const r = compile(`${IMPORTED}program(async () => {\n  await sleep(seconds(5));\n  autoMining();\n});`);
    expect(r.diagnostics.map((d) => `${d.file}:${d.line}: ${d.message}`)).toEqual(["main.ts:4: autoMining() calls program(), which defines triggers of its own and cannot be used inside program(); call autoMining() at the top of the file instead."]);
  });

  it("works for whichever players are in the game, Player 1 or not, each player's worker sent to its patch once", () => {
    const r = ok(`${IMPORTED}autoMining();`);
    const order = (name: string) => ORDER_NAMES.indexOf(name);
    // Player 4 and Player 6 in the game, Player 1's slot empty: an SCV each, just trained, and a patch each to mine.
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [3, 5], units: [
      { type: 176, owner: 11, x: 400, y: 400 },
      { type: 176, owner: 11, x: 800, y: 800 },
      { type: 7, owner: 3, x: 300, y: 300, orderId: order("Nothing") },
      { type: 7, owner: 5, x: 700, y: 700, orderId: order("Nothing") },
    ] });
    sim.run(2);
    const [firstPatch, secondPatch, firstScv, secondScv] = sim.game.listed(undefined);
    // The rally applied: Move to the patch's centre, with no target.
    Object.assign(firstScv, { orderId: order("Move"), orderTargetX: 400, orderTargetY: 400 });
    Object.assign(secondScv, { orderId: order("Move"), orderTargetX: 800, orderTargetY: 800 });
    const gathered: string[] = [];
    sim.run(4);
    for (const scv of [firstScv, secondScv]) {
      gathered.push(`${ORDER_NAMES[scv.orderId]} ${scv.orderTarget === firstPatch ? "first" : scv.orderTarget === secondPatch ? "second" : "none"}`);
    }
    expect(gathered).toEqual(["MoveToMinerals first", "MoveToMinerals second"]);
  });

  describe("a worker sent to its player's gas building still being built", () => {
    const order = (name: string) => ORDER_NAMES.indexOf(name);
    // Player 4 in the game with Player 6, Player 1's slot empty: a gas building going up, and an SCV standing by.
    const world = (gasType: number) => {
      const r = ok(`${IMPORTED}autoMining();`);
      const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [3, 5], units: [
        { type: gasType, owner: 3, x: 400, y: 400, buildTime: 100, orderId: order("IncompleteBuilding") },
        { type: 7, owner: 3, x: 300, y: 300, orderId: order("PlayerGuard") },
      ] });
      sim.run(2);
      const [gas, scv] = sim.game.listed(undefined);
      // A rally or a right-click: Follow, the building the target of the order and of the movement.
      const follow = () => { Object.assign(scv, { orderId: order("Follow"), orderTarget: gas, moveTarget: gas }); sim.run(2); };
      // Within 96 pixels the game ends the order, and the worker stands: the order's target is cleared, the
      // movement's is kept. (The test world has no unit sizes: the distance is between the two centres.)
      const arrive = (x = 340, y = 350) => {
        Object.assign(scv, { orderId: order("Guard"), orderTarget: undefined, x, y }); sim.run(1);
        Object.assign(scv, { orderId: order("PlayerGuard") }); sim.run(2);
      };
      const finish = () => { Object.assign(gas, { buildTime: 0, orderId: order("Nothing") }); sim.run(2); };
      const doing = () => `${ORDER_NAMES[scv.orderId]}${scv.orderTarget === gas ? " at the building" : ""}`;
      // The library's list of waiting workers: a kept unit is three numbers, and this is the first of each.
      const listed = () => sim.list("waitingWorkers (ptr)")!.length;
      return { sim, gas, scv, follow, arrive, finish, doing, listed };
    };

    it("waits beside it, and gathers when it finishes", () => {
      for (const gasType of [110, 149, 157]) {
        const w = world(gasType);
        w.follow();
        w.arrive();
        expect(w.doing()).toBe("PlayerGuard");
        w.finish();
        expect(w.doing()).toBe("MoveToGas at the building");
      }
    });

    it("right-clicked from beside it, its Follow over before the program looks: it waits, and gathers when it finishes", () => {
      for (const gasType of [110, 149, 157]) {
        const w = world(gasType);
        // PlayerGuard, Guard, PlayerGuard and no Follow: all that is left of the right-click is the movement's target.
        Object.assign(w.scv, { x: 340, y: 350, moveTarget: w.gas });
        w.arrive();
        expect([w.doing(), w.listed()]).toEqual(["PlayerGuard", 1]);
        w.finish();
        expect([w.doing(), w.listed()]).toEqual(["MoveToGas at the building", 0]);
      }
    });

    it("right-clicked on the frame it comes to a stand, it reads Guard twice and is listed as it becomes PlayerGuard", () => {
      const w = world(110);
      // A walk to the building's side ends: Guard, the movement aimed at no unit.
      Object.assign(w.scv, { orderId: order("Move"), orderTargetX: 340, orderTargetY: 350 });
      w.sim.run(2);
      Object.assign(w.scv, { orderId: order("Guard"), x: 340, y: 350 });
      w.sim.run(1);
      expect(w.listed()).toBe(0);
      // The right-click's Follow has come and gone by the next look: Guard still, the movement now aimed at the building.
      w.scv.moveTarget = w.gas;
      w.sim.run(1);
      expect(w.listed()).toBe(0);
      Object.assign(w.scv, { orderId: order("PlayerGuard") });
      w.sim.run(2);
      expect(w.listed()).toBe(1);
      w.finish();
      expect([w.doing(), w.listed()]).toEqual(["MoveToGas at the building", 0]);
    });

    it("heard in Follow and again as it comes to a stand, it is listed once", () => {
      const w = world(110);
      w.follow();
      expect(w.listed()).toBe(1);
      w.arrive();
      expect(w.scv.moveTarget).toBe(w.gas);
      expect(w.listed()).toBe(1);
      w.finish();
      expect([w.doing(), w.listed()]).toEqual(["MoveToGas at the building", 0]);
    });

    it("standing beside it and never sent at it, it is left alone: the worker that placed it, and one sent to the ground there", () => {
      // The worker that placed the building comes to a stand beside it, its movement aimed at no unit.
      const placed = world(157);
      Object.assign(placed.scv, { orderId: order("PlaceBuilding"), x: 340, y: 350 });
      placed.sim.run(2);
      placed.arrive();
      expect(placed.listed()).toBe(0);
      placed.finish();
      expect(placed.doing()).toBe("PlayerGuard");

      // Sent at the building and then to the ground beside it: the move clears what the right-click left.
      const ground = world(157);
      Object.assign(ground.scv, { x: 340, y: 350, moveTarget: ground.gas });
      ground.arrive();
      expect(ground.listed()).toBe(1);
      Object.assign(ground.scv, { orderId: order("Move"), moveTarget: undefined, orderTargetX: 330, orderTargetY: 360 });
      ground.sim.run(2);
      expect(ground.listed()).toBe(0);
      ground.arrive(330, 360);
      expect(ground.listed()).toBe(0);
      ground.finish();
      expect(ground.doing()).toBe("PlayerGuard");
    });

    it("still on its way when the building finishes, it gathers", () => {
      const w = world(110);
      w.follow();
      w.finish();
      expect(w.doing()).toBe("MoveToGas at the building");
    });

    it("given another order since, it is left alone", () => {
      const w = world(110);
      w.follow();
      Object.assign(w.scv, { orderId: order("Move"), orderTarget: undefined, moveTarget: undefined, orderTargetX: 2000, orderTargetY: 2000 });
      w.sim.run(2);
      Object.assign(w.scv, { orderId: order("PlayerGuard"), x: 2000, y: 2000 });
      w.sim.run(2);
      w.finish();
      expect(w.doing()).toBe("PlayerGuard");
    });

    it("stopped on the way, it stands as one that arrived does, but far off: left alone", () => {
      const w = world(110);
      w.follow();
      // No frame shows the Stop order: the worker is standing by the time the program looks. (Stop clears the
      // movement's target.)
      w.scv.moveTarget = undefined;
      w.arrive(1000, 1000);
      w.finish();
      expect(w.doing()).toBe("PlayerGuard");
    });

    it("an Assimilator's build time is 0 while it is still warping in: the worker waits until it is done", () => {
      const w = world(157);
      w.follow();
      w.arrive();
      Object.assign(w.gas, { buildTime: 0, orderId: order("IncompleteWarping") });
      w.sim.run(4);
      expect(w.doing()).toBe("PlayerGuard");
      w.finish();
      expect(w.doing()).toBe("MoveToGas at the building");
    });

    it("the building destroyed, or the worker killed and its place taken: nothing is sent", () => {
      const destroyed = world(110);
      destroyed.follow();
      destroyed.arrive();
      destroyed.sim.game.gone(destroyed.gas, true);
      destroyed.sim.run(2);
      // Another gas building in the place the first one had, finished: not the one the worker waited for.
      const taken = (w: ReturnType<typeof world>, slot: number, type: number, x: number, y: number) => {
        for (let k = 0; k < 4; k++) { const u = w.sim.game.create(type, 3, x, y)!; if (u.slot === slot) return u; }
        throw new Error("the place was not handed out again");
      };
      taken(destroyed, destroyed.gas.slot, 110, 400, 400);
      destroyed.sim.run(2);
      expect(ORDER_NAMES[destroyed.scv.orderId]).toBe("PlayerGuard");

      const killed = world(110);
      killed.follow();
      killed.arrive();
      killed.sim.game.gone(killed.scv, true);
      // Another SCV takes the worker's place and stands where it stood: not the one that was sent.
      const other = taken(killed, killed.scv.slot, 7, killed.scv.x, killed.scv.y);
      Object.assign(other, { orderId: order("PlayerGuard") });
      killed.finish();
      expect(ORDER_NAMES[other.orderId]).toBe("PlayerGuard");
    });

    it("another player's gas building, or a building that is not one: the worker is not kept waiting", () => {
      const r = ok(`${IMPORTED}autoMining();`);
      const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [3, 5], units: [
        { type: 110, owner: 5, x: 400, y: 400, buildTime: 100, orderId: order("IncompleteBuilding") },
        { type: 111, owner: 3, x: 400, y: 200, buildTime: 100, orderId: order("IncompleteBuilding") },
        { type: 7, owner: 3, x: 300, y: 300, orderId: order("PlayerGuard") },
        { type: 7, owner: 3, x: 300, y: 250, orderId: order("PlayerGuard") },
      ] });
      sim.run(2);
      const [theirs, barracks, first, second] = sim.game.listed(undefined);
      Object.assign(first, { orderId: order("Follow"), orderTarget: theirs });
      Object.assign(second, { orderId: order("Follow"), orderTarget: barracks });
      sim.run(2);
      for (const scv of [first, second]) Object.assign(scv, { orderId: order("PlayerGuard"), orderTarget: undefined });
      for (const building of [theirs, barracks]) Object.assign(building, { buildTime: 0, orderId: order("Nothing") });
      sim.run(4);
      expect([first, second].map((scv) => ORDER_NAMES[scv.orderId])).toEqual(["PlayerGuard", "PlayerGuard"]);
    });

    it("come to a stand with its movement aimed at another player's gas building, or at a building that is not one: not kept waiting", () => {
      const r = ok(`${IMPORTED}autoMining();`);
      const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [3, 5], units: [
        { type: 110, owner: 5, x: 400, y: 400, buildTime: 100, orderId: order("IncompleteBuilding") },
        { type: 111, owner: 3, x: 400, y: 200, buildTime: 100, orderId: order("IncompleteBuilding") },
        { type: 110, owner: 3, x: 400, y: 600, buildTime: 100, orderId: order("IncompleteBuilding") },
        { type: 7, owner: 3, x: 340, y: 350, orderId: order("PlayerGuard") },
        { type: 7, owner: 3, x: 340, y: 250, orderId: order("PlayerGuard") },
        { type: 0, owner: 3, x: 340, y: 550, orderId: order("PlayerGuard") },
      ] });
      sim.run(2);
      const [theirs, barracks, own, first, second, marine] = sim.game.listed(undefined);
      // Each right-clicked from beside a building, no Follow read. The Marine's is the player's own Refinery: not a worker.
      Object.assign(first, { orderId: order("Guard"), moveTarget: theirs });
      Object.assign(second, { orderId: order("Guard"), moveTarget: barracks });
      Object.assign(marine, { orderId: order("Guard"), moveTarget: own });
      sim.run(1);
      expect(sim.list("waitingWorkers (ptr)")).toEqual([]);
      for (const unit of [first, second, marine]) Object.assign(unit, { orderId: order("PlayerGuard") });
      for (const building of [theirs, barracks, own]) Object.assign(building, { buildTime: 0, orderId: order("Nothing") });
      sim.run(4);
      expect([first, second, marine].map((unit) => ORDER_NAMES[unit.orderId])).toEqual(["PlayerGuard", "PlayerGuard", "PlayerGuard"]);
    });
  });

  it("is on again in the next build", () => {
    ok(`${IMPORTED}autoMining();`);
    expect(ok(`${IMPORTED}autoMining();`).ir.map((p) => p.at?.file)).toEqual(["__trigscript__/workers.ts"]);
  });
});

describe("trigscript/spells", () => {
  const IMPORTED = `import { autoRestore } from "trigscript/spells";\n`;
  const statementsOf = (r: CompileResult) => bodiesOf(r.ir[0]).flatMap((body) => walk(body));

  it("autoRestore() at the top of a script is the library's program: a loop that casts Restoration and stops a Medic", () => {
    const r = ok(`${IMPORTED}autoRestore();`);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/spells.ts"]);
    const statements = statementsOf(r);
    expect(statements.some((s) => s.kind === "unitDo" && s.verb.do === "cast" && s.verb.tech === 24)).toBe(true);
    expect(statements.some((s) => s.kind === "unitDo" && s.verb.do === "stop")).toBe(true);
  });

  it("a Medic in stasis, under Maelstrom or loaded is passed over: the next nearest that can cast goes", () => {
    const r = ok(`${IMPORTED}autoRestore();`);
    const table = (c: { name: string }) => (c.name === "player.researched" ? 1 : c.name === "weapon.range" ? 400 : undefined);
    // An ensnared Marine; three Medics that cannot cast, the first of them the nearest to it; and a fourth that can.
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [0], table, units: [
      { type: 0, owner: 0, x: 100, y: 100, hp: 40, ensnare: 50 },
      { type: 34, owner: 0, x: 110, y: 100, hp: 60, energy: 200, orderId: 176, stasis: 50 },
      { type: 34, owner: 0, x: 160, y: 100, hp: 60, energy: 200, orderId: 176, maelstrom: 50 },
      { type: 34, owner: 0, x: 120, y: 100, hp: 60, energy: 200, orderId: 176, inTransport: true },
      { type: 34, owner: 0, x: 60, y: 100, hp: 60, energy: 200, orderId: 176 },
    ] });
    sim.run(4);
    const [marine, ...medics] = sim.game.listed(undefined);
    expect(medics.map((m) => m.orderId)).toEqual([176, 176, 176, 180]);
    expect(medics[3].orderTarget).toBe(marine);
  });

  it("casts for players in any slot, Player 1's empty: each player's Medic goes", () => {
    const r = ok(`${IMPORTED}autoRestore();`);
    const table = (c: { name: string }) => (c.name === "player.researched" ? 1 : c.name === "weapon.range" ? 400 : undefined);
    // Players 4 and 6 in the game: an ensnared Marine of each, a Medic of each beside its own Marine.
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [3, 5], table, units: [
      { type: 0, owner: 3, x: 100, y: 100, hp: 40, ensnare: 50 },
      { type: 0, owner: 5, x: 300, y: 100, hp: 40, ensnare: 50 },
      { type: 34, owner: 3, x: 120, y: 100, hp: 60, energy: 200, orderId: 176 },
      { type: 34, owner: 5, x: 320, y: 100, hp: 60, energy: 200, orderId: 176 },
    ] });
    sim.run(4);
    const [marineOfPlayer4, marineOfPlayer6, medicOfPlayer4, medicOfPlayer6] = sim.game.listed(undefined);
    expect([medicOfPlayer4.orderId, medicOfPlayer6.orderId]).toEqual([180, 180]);
    expect(medicOfPlayer4.orderTarget).toBe(marineOfPlayer4);
    expect(medicOfPlayer6.orderTarget).toBe(marineOfPlayer6);
  });

  it("two allies' Medics in reach of one afflicted unit: only one of them goes", () => {
    const r = ok(`${IMPORTED}autoRestore();`);
    const table = (c: { name: string }) => (c.name === "player.researched" || c.name === "player.allied" ? 1 : c.name === "weapon.range" ? 400 : undefined);
    // Players 4 and 6, allied: Player 6's ensnared Marine, with a Medic of each player beside it.
    const sim = new ProgramSimulation(r.ir, { strings: r.strings, players: [3, 5], table, units: [
      { type: 0, owner: 5, x: 100, y: 100, hp: 40, ensnare: 50 },
      { type: 34, owner: 3, x: 120, y: 100, hp: 60, energy: 200, orderId: 176 },
      { type: 34, owner: 5, x: 130, y: 100, hp: 60, energy: 200, orderId: 176 },
    ] });
    sim.run(4);
    const [, ...medics] = sim.game.listed(undefined);
    expect(medics.filter((m) => m.orderId == 180)).toHaveLength(1);
  });

  it("takes a switch of the map by its name, and the energy to keep", () => {
    const r = ok(`${IMPORTED}autoRestore({ switch: "Switch3", keepEnergy: 25 });`);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/spells.ts"]);
    // (The condition Switch, "set": Switch3 is switch 2, counted from 0.)
    expect(JSON.stringify(r.ir[0])).toContain('"comparison":2,"type":11,"resource":2,');
  });

  it("refuses a switch the map does not have", () => {
    expect(compile(`${IMPORTED}autoRestore({ switch: "Medics trained" });`).diagnostics.map((d) => d.message).join("\n")).toContain('"Medics trained"');
  });

  it("imported and not called, it adds nothing", () => {
    expect(ok(`${IMPORTED}program(() => {});`).ir.map((p) => p.at?.file)).toEqual(["main.ts"]);
  });

  it("inside a program it is an error at the call, as a program made in a program is", () => {
    const r = compile(`${IMPORTED}program(async () => {\n  await sleep(seconds(5));\n  autoRestore({ keepEnergy: 25 });\n});`);
    expect(r.diagnostics.map((d) => `${d.file}:${d.line}: ${d.message}`)).toEqual(["main.ts:4: autoRestore() calls program(), which defines triggers of its own and cannot be used inside program(); call autoRestore() at the top of the file instead."]);
  });

  it("called again, in the same file or another, it adds nothing", () => {
    expect(ok(`${IMPORTED}autoRestore();\nautoRestore({ keepEnergy: 10 });`).ir.map((p) => p.at?.file)).toEqual(["__trigscript__/spells.ts"]);
    const r = compileScript(ts, { "main.ts": `${IMPORTED}import "./more";\nautoRestore();`, "more.ts": `${IMPORTED}autoRestore();` }, NAMES, { lib: LIB });
    expect(r.diagnostics).toEqual([]);
    expect(r.ir.map((p) => p.at?.file)).toEqual(["__trigscript__/spells.ts"]);
  });
});

/** A script's own tests, run in the simulator: the outcome of each by its name. */
const tested = (main: string): Record<string, string> => {
  const r = compileScript(ts, { "main.ts": main }, NAMES, { lib: LIB, tests: { world: { locations: { 1: { left: 100, top: 100, right: 200, bottom: 200 } }, unitStats: {} } } });
  expect(r.diagnostics.map((d) => `${d.file}:${d.line}: ${d.message}`)).toEqual([]);
  return Object.fromEntries((r.tests?.results ?? []).map((t) => [t.id.replace(/^.*?::/, ""), t.status === "failed" ? `failed: ${t.message}` : t.status]));
};
/** Restore's button in Classic graphics, on the map with the camera at its corner: the middle of the bottom row. */
const RESTORE = "sim.moveMouse(569, 455)";

describe("trigscript/card", () => {
  const PROGRAM = `program(async () => {
  const button = new CardButton(techs.Restoration, cardSlots.Restoration);
  await button.begin();
  let clicks = 0;
  while (true) {
    if (await button.rightClicked()) { clicks += 1; print(\`click \${clicks}\`, { to: CurrentPlayer }); }
    await nextFrame();
  }
}, { owner: AllPlayers });`;

  it("says yes to a right-click on the slot while the card shows the ability's units, and to nothing else", () => {
    expect(tested(`import { test, expect, program, print, nextFrame, AllPlayers, CurrentPlayer, P1, units, techs, type Location } from "trigscript";
import { CardButton, cardSlots } from "trigscript/card";
${PROGRAM}
test("clicks", (sim) => {
  const medics = sim.place(P1, units.TerranMedic, 1 as Location);
  const marines = sim.place(P1, units.TerranMarine, 1 as Location);
  sim.frames(5).selectUnits(medics);
  ${RESTORE}.click("right").frames(10);
  sim.moveMouse(615, 455).click("right").frames(10);
  sim.selectUnits(marines);
  ${RESTORE}.click("right").frames(10);
  sim.selectUnits(medics);
  ${RESTORE}.click("left").frames(10);
  ${RESTORE}.click("right").frames(10);
  expect(sim.printed(P1).join("|")).toBe("click 1|click 2");
});`)).toEqual({ clicks: "passed" });
  });

  it("cardSetup: afterCalibration runs once the start's measurement is done, and showMeasurements numbers its lines", () => {
    expect(tested(`import { test, expect, program, print, nextFrame, AllPlayers, CurrentPlayer, P1, techs } from "trigscript";
import { CardButton, cardSlots, cardSetup } from "trigscript/card";
cardSetup({ afterCalibration: () => print("measured"), showMeasurements: true });
${PROGRAM}
test("after", (sim) => {
  sim.frames(60);
  expect(sim.printed(P1).join("|")).toContain("#1 card: the view starts at 0,0");
  expect(sim.printed(P1).join("|")).toContain("measured");
});`)).toEqual({ after: "passed" });
  });
});

describe("trigscript/spells: allowPlayersToTurnOffAutoCast", () => {
  const SCRIPT = (options: string, body: string) => `import { test, expect, P1, units, switches, type Location } from "trigscript";
import { autoRestore } from "trigscript/spells";
autoRestore(${options});
test("toggle", (sim) => {
  const medics = sim.place(P1, units.TerranMedic, 1 as Location);
  sim.frames(5).selectUnits(medics);
${body}
});`;

  it("a right-click on Restore turns auto-restore off, and another on again, told to the player", () => {
    expect(tested(SCRIPT("{ allowPlayersToTurnOffAutoCast: true }", `  ${RESTORE}.click("right").frames(10);
  ${RESTORE}.click("right").frames(10);
  expect(sim.printed(P1).join("|")).toBe("Auto-restore off|Auto-restore on");`))).toEqual({ toggle: "passed" });
  });

  it("while the map's switch is cleared, the right-click is ignored and says nothing", () => {
    expect(tested(SCRIPT(`{ switch: "Switch3", allowPlayersToTurnOffAutoCast: true }`, `  ${RESTORE}.click("right").frames(10);
  expect(sim.printed(P1)).toEqual([]);`))).toEqual({ toggle: "passed" });
  });

  it("without the option, a right-click on Restore does nothing, and the program is Player 1's as before", () => {
    expect(tested(SCRIPT("{}", `  ${RESTORE}.click("right").frames(10);
  expect(sim.printed(P1)).toEqual([]);`))).toEqual({ toggle: "passed" });
    const plain = JSON.stringify(ok(`import { autoRestore } from "trigscript/spells";\nautoRestore();`).ir[0]);
    expect(plain).not.toContain(String(0x68c14c));
  });
});
