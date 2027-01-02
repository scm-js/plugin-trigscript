/**
 * A script's tests run in the lifted game (TrigScript 4, A2), each beside its run in the simulator: the script built
 * as Save builds it (scripts/build-fixture.mts), started in a scm-sim checkout's lifted game with EUD let through
 * and nothing drawn, and every `test()` handed a `GameSim` over it (compiler/gameSim.ts) — the game put back to
 * frame 0 before each. The same tests then run in the simulator over the map's own world, and each is said twice.
 *
 *   npx tsx scripts/test-game.mts <script.ts> [map.scx] [--error=CODE [--frames=N]]
 *
 * `--error=0xFFA632E3` (what Remastered said when it ended a game: "EUD ERROR: 0x…") runs the map as the editor's
 * Find EUD Error does — N frames with nobody at it (3000), then the tests, every EUD access traced by line — and says
 * which lines touched the address the code names, and what lies there.
 *
 * This computer's selection (0x6284B8) is read and written by the triggers as Remastered does it, which is not as 1.16.1
 * does: `keptSelection` below. SHADOW=0 leaves 1.16.1's. (A test of several players runs in copies, which do not have it.)
 *
 * Needs a scm-sim checkout beside this repository (or SCM_SIM_DIR) with its lifted game generated.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { compileScript } from "../compiler/compiler";
import { readLocations, readTables, readUnitStats, type GameHandle } from "../compiler/gameSim";
import { mergeCopies } from "../compiler/gameCopies";
import { defaultScriptNames } from "../compiler/names";
import { addressOfEudError, findEudError } from "../compiler/eudError";
import type { Allowlist } from "../compiler/allowlist";
import type { GameTestReport } from "../compiler/gameTests";
import type { TestReport, TestWorld } from "../compiler/testing";
import { defaultLib } from "../bundle/lib.mjs";
import { scriptFiles } from "./script-files.mts";
import { isMediaFile } from "../compiler/media";
import { shortMs } from "../compiler/gameCost";
import { MOST_MS, SMOOTH_MS } from "../compiler/remasteredCost";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (n: string) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const [script, baseMap] = args.filter((a) => !a.startsWith("--"));
if (!script || !existsSync(script)) { console.error("usage: test-game.mts <script.ts> [map.scx] [--error=CODE [--frames=N]]"); process.exit(2); }
const errorAddress = flag("error") === undefined ? null : addressOfEudError(flag("error")!);
if (flag("error") !== undefined && errorAddress === null) { console.error(`--error=${flag("error")}: not a code (EUD ERROR: 0x… as Remastered shows it)`); process.exit(2); }
const sim = resolve(process.env.SCM_SIM_DIR ?? join(root, "..", "scm-sim"));
if (!existsSync(join(sim, "src", "exact", "testGame.ts"))) { console.error(`no scm-sim checkout with src/exact/testGame.ts at ${sim} (set SCM_SIM_DIR)`); process.exit(2); }
const from = (p: string) => import(pathToFileURL(join(sim, p)).href);

const dir = mkdtempSync(join(tmpdir(), "trigscript-tests-"));
try {
  // The map, built as Save builds it.
  const built = join(dir, basename(script).replace(/\.tsx?$/, "") + ".scx");
  const b = spawnSync("npx", ["tsx", join(root, "scripts", "build-fixture.mts"), resolve(script), built, ...(baseMap ? [resolve(baseMap)] : [])], { cwd: root, encoding: "utf8", maxBuffer: 256 << 20, env: { ...process.env, VARIABLE_MAP: "1", TRIGGER_MAP: "1" } });
  if (b.status !== 0) { console.error(b.stdout.split("\n").slice(-20).join("\n"), b.stderr); process.exit(1); }

  // The game, at frame 0, EUD let through.
  const { Archive } = await import(pathToFileURL(join(sim, "node_modules", "mopaq", "dist", "index.mjs")).href);
  const { exactMissing, startExactGame } = await from("src/exact/node.ts");
  const { classicScenario, installEud, placeStrings } = await from("src/exact/eud.ts");
  const { testGame } = await from("src/exact/testGame.ts");
  const { installCost } = await from("src/exact/cost.ts");
  const missing = exactMissing() as string[];
  if (missing.length) { console.error("the lifted game cannot run here; missing:\n  " + missing.join("\n  ")); process.exit(1); }
  const chk = Archive.open(new Uint8Array(readFileSync(built))).readFile("staredit\\scenario.chk") as Uint8Array;
  const classic = classicScenario(chk);
  const chkPath = join(dir, "scenario.chk");
  writeFileSync(chkPath, classic);
  const run = await startExactGame(chkPath, { game: "ums" });
  const strings = placeStrings(run.lifted, chk);
  const eud = installEud(run.lifted, strings);
  const kept = process.env.SHADOW === "0" ? null : keptSelection(run.lifted);
  // (The build's payload lies outside what the game's snapshot covers: the handle keeps it itself. What each frame of
  // the triggers ran is counted, A4.)
  const payloadEnd = 0x191943c8 + strings.bytes;
  const handle = testGame(run.engine, run.lifted, [{ from: strings.gameTable, to: payloadEnd }], { cost: installCost(run.lifted), payloadEnd, ...(errorAddress !== null ? { eud } : {}) }) as GameHandle;
  // (After each frame the screen's part in it: a change of the selection goes to the panel's copy, by the game's own code, which
  // then clears the flag at 0x59723C.)
  const step = handle.step, reset = handle.reset;
  handle.step = () => { const bare = kept ? emptyPlaces(run.lifted.m) : []; step(); typesKept(run.lifted.m, bare); handle.call(0x4c3930, {}, []); };
  handle.reset = () => { kept?.clear(); reset(); };

  // The tests in the simulator over the map's own world, as the editor runs them; then in the game, the way a host
  // of the game runs them: the compile's JavaScript handed to dist/gametest.js, loaded from its text.
  const source = scriptFiles(script);
  // (The script's media, for its modules run again beside the game: an import of a .sound or .samples gives its value.)
  const media = Object.entries(source).filter(([path]) => isMediaFile(path)) as [string, string][];
  const names = defaultScriptNames();
  // (The locations from the game once the start-up has run: a build through eudplib kept them scrambled in the file.)
  const locations = readLocations(handle);
  const world = await mapWorld(classic, locations, readUnitStats(handle), readTables(handle));
  const compiled = compileScript(ts, source, names, { lib: defaultLib(), tests: { world } });
  const simulated = compiled.tests;
  if (!compiled.modules && !(errorAddress !== null && compiled.ok)) { console.error(compiled.ok ? "the script has no tests" : compiled.diagnostics.map((d) => `${d.file}:${d.line}: ${d.message}`).join("\n")); process.exit(1); }
  const bundle = join(dir, "gametest.js");
  spawnSync("npx", ["esbuild", join(root, "compiler", "gameTestEntry.ts"), "--bundle", "--format=esm", "--target=es2022", "--platform=neutral", `--outfile=${bundle}`], { cwd: root });
  const host = await import(`data:text/javascript;base64,${Buffer.from(readFileSync(bundle)).toString("base64")}`) as typeof import("../compiler/gameTestEntry");
  // (Where the build put the programs' variables, for sim.program().)
  const variables = JSON.parse(readFileSync(built.replace(/\.scx$/, ".variables.json"), "utf8"));
  const triggerMap = JSON.parse(readFileSync(built.replace(/\.scx$/, ".triggers.json"), "utf8"));
  if (errorAddress !== null) {
    const frames = Number(flag("frames") ?? 3000);
    const traced = host.runGameTests(handle, { modules: compiled.modules ?? [], names, locations, variables, triggers: triggerMap, trace: true, play: frames, media }) as GameTestReport;
    if (traced.error || traced.traceError || !traced.trace) { console.error(`not traced: ${traced.error ?? traced.traceError ?? "no trace came back"}`); process.exit(1); }
    const list = JSON.parse(readFileSync(join(root, "data", "allowlist.json"), "utf8")) as Allowlist;
    const a = findEudError(errorAddress, traced.trace.rows, list);
    console.log(`EUD ERROR ${a.code}: ${a.place}, at 0x${a.address.toString(16)}. Allowlist: read ${a.read}, write ${a.write}${a.evidence.length ? ` (${a.evidence.join("; ")})` : ""}`);
    console.log(`traced: ${traced.trace.rows.length} distinct accesses over ${traced.trace.frames} frames (${frames} played, then ${traced.results.length} tests)`);
    for (const l of a.lines) console.log(`  ${l.file}:${l.line}  ${l.read && l.write ? "reads and writes" : l.write ? "writes" : "reads"} ${l.match === "exact" ? "this address" : "the same field of another unit"}, ${l.times} times`);
    if (a.unlined.exact + a.unlined.field) console.log(`  the build's own work, under no line: ${a.unlined.exact} times this address, ${a.unlined.field} the same field of another unit`);
    if (!a.lines.length && !(a.unlined.exact + a.unlined.field)) console.log("  nothing in the run touched it");
    process.exit(0);
  }
  const inGame = host.runGameTests(handle, { modules: compiled.modules, names, locations, variables, triggers: triggerMap, media }) as TestReport & { error?: string };
  if (inGame.error) { console.error(`the script did not run beside the game: ${inGame.error}`); process.exit(1); }
  const bySim = new Map((simulated?.results ?? []).map((r) => [r.id, r]));
  let failed = 0;
  for (const r of inGame.results) {
    if (r.status === "skipped" && r.message?.startsWith("a test of ")) continue;
    const s = bySim.get(r.id);
    const mark = (st: string | undefined) => (st === "passed" ? "✓" : st === "failed" ? "✗" : st === "skipped" ? "–" : "?");
    if (r.status === "failed") failed++;
    console.log(`${mark(r.status)} game  ${mark(s?.status)} simulator  ${r.id.replace(/^.*?::/, "")}  (${r.frames} frames, ${r.ms} ms)`);
    if (r.status === "failed") console.log(`    in the game: ${r.message}${r.at ? ` — line ${r.at.line}` : ""}${r.actual !== undefined ? `\n      got ${r.actual}` : ""}`);
    if (s?.status === "failed") console.log(`    in the simulator: ${s.message}${s.at ? ` — line ${s.at.line}` : ""}${s.actual !== undefined ? `\n      got ${s.actual}` : ""}`);
    if (s && s.status !== r.status) console.log("    the two disagree: one of them is wrong");
    // (A4: what the test's frames cost in the game, and its costliest lines.)
    if (r.cost && process.env.COST !== "0") {
      const ran = r.cost.perFrame.filter((n) => n > 0), avg = ran.length ? Math.round(ran.reduce((a, b) => a + b, 0) / ran.length) : 0;
      console.log(`    cost: ${avg} conditions and actions a frame on average, ${r.cost.peak} at the most (frame ${r.cost.peakFrame})`);
      const ms = r.cost.ms;
      if (ms) {
        const ranMs = ms.perFrame.filter((x) => x > 0);
        console.log(`    in Remastered's time: ${shortMs(ranMs.reduce((a, b) => a + b, 0) / Math.max(1, ranMs.length))} ms a frame on average, ${shortMs(ms.peak)} ms at the most (frame ${ms.peakFrame}) of the ~${SMOOTH_MS} ms smooth / ${Math.round(MOST_MS)} ms before it slows on a fast computer`);
      }
      for (const l of r.cost.lines.slice(0, Number(process.env.COST_LINES ?? 3))) console.log(`      ${l.file}:${l.line}: ${l.ms ? `${shortMs(l.ms.peak)} ms, ` : ""}${l.peak} records at the most (frame ${l.ms?.peakFrame ?? l.peakFrame}), ran in ${l.frames} frames`);
      if (process.env.COST_FRAMES) console.log(`      frames from ${r.cost.from}: ${r.cost.perFrame.join(" ")}\n      other: ${r.cost.other.join(" ")}`);
    }
  }
  // A test of several players: the map built again with their slots open to people, then a copy of the game for
  // each player, kept in step (scm-sim's runCopies), all running the same tests.
  const groups = new Map<string, { players: number[]; ids: string[] }>();
  for (const t of simulated?.list ?? []) if (t.kind === "test" && t.players) { const k = t.players.join(","); const g = groups.get(k) ?? { players: t.players, ids: [] }; g.ids.push(t.id); groups.set(k, g); }
  if (groups.size) {
    const people = [...new Set([...groups.values()].flatMap((g) => g.players))].sort((a, b) => a - b);
    const several = join(dir, basename(script, ".ts") + "-people.scx");
    const b2 = spawnSync("npx", ["tsx", join(root, "scripts", "build-fixture.mts"), resolve(script), several, ...(baseMap ? [resolve(baseMap)] : [])], { cwd: root, encoding: "utf8", maxBuffer: 256 << 20, env: { ...process.env, VARIABLE_MAP: "1", TRIGGER_MAP: "1", PEOPLE: people.join(",") } });
    if (b2.status !== 0) { console.error(b2.stdout.split("\n").slice(-20).join("\n"), b2.stderr); process.exit(1); }
    const { runCopies } = await from("src/exact/copiesNode.ts");
    const triggers = JSON.parse(readFileSync(several.replace(/\.scx$/, ".triggers.json"), "utf8"));
    const severalVariables = JSON.parse(readFileSync(several.replace(/\.scx$/, ".variables.json"), "utf8"));
    // TRIGSCRIPT_DUMP=<dir>: what the copies are handed, kept for a run in a browser (scm-sim's web/smoke-copies.mjs).
    if (process.env.TRIGSCRIPT_DUMP) {
      const to = resolve(process.env.TRIGSCRIPT_DUMP);
      mkdirSync(to, { recursive: true });
      writeFileSync(join(to, "map.scx"), readFileSync(several));
      writeFileSync(join(to, "gametest.js"), readFileSync(bundle));
      writeFileSync(join(to, "request.json"), JSON.stringify({ groups: [...groups.values()], triggers, payload: { modules: compiled.modules, names, locations, variables: severalVariables } }));
    }
    for (const g of groups.values()) {
      const out = await runCopies({ map: new Uint8Array(readFileSync(several)), seats: g.players.map((slot) => ({ slot, race: 1, name: `P${slot + 1}` })), driver: readFileSync(bundle, "utf8"), payload: { modules: compiled.modules, names, locations, variables: severalVariables, triggers, ids: g.ids }, triggers }) as { result: (TestReport & { error?: string }) | null; error: string | null; player: number }[];
      for (const c of out) if (c.error || c.result?.error) { console.error(`P${c.player + 1}'s copy: ${c.error ?? c.result?.error}`); process.exit(1); }
      // A test passes when it passes at every computer; the first that failed says why.
      for (const r of mergeCopies(g.ids, out)) {
        const s = bySim.get(r.id);
        const mark = (st: string | undefined) => (st === "passed" ? "✓" : st === "failed" ? "✗" : st === "skipped" ? "–" : "?");
        if (r.status === "failed") failed++;
        console.log(`${mark(r.status)} game ×${g.players.length}  ${mark(s?.status)} simulator  ${r.id.replace(/^.*?::/, "")}  (${r.frames} frames, ${r.ms} ms)`);
        if (r.cost && process.env.COST !== "0") console.log(`    cost: ${r.cost.peak} conditions and actions at the most in a frame (frame ${r.cost.peakFrame})${r.cost.ms ? `, ${shortMs(r.cost.ms.peak)} ms` : ""}`);
        if (r.status === "failed") console.log(`    in the game: ${r.message}${r.at ? ` — line ${r.at.line}` : ""}`);
        if (s?.status === "failed") console.log(`    in the simulator: ${s.message}${s.at ? ` — line ${s.at.line}` : ""}`);
        if (s && s.status !== r.status) console.log("    the two disagree: one of them is wrong");
      }
    }
  }
  const counted = inGame.results.filter((r) => r.status !== "skipped" || !r.message?.startsWith("a test of ")).length + [...groups.values()].reduce((n, g) => n + g.ids.length, 0);
  console.log(`\n${counted} tests in the game: ${counted - failed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * The twelve slots of this computer's selection as Remastered's triggers have them (1.23.10's own memory code, run from a
 * dump: scm-sim-reader's remastered/selection-shadow.py). The address of a unit written to a slot goes into the game and
 * ends what was kept there. Anything else, 0 too, is kept beside the game and read back from then on, whatever the player
 * selects; a 0 also empties the slot itself. Over the game's Deaths condition and its Set Deaths; gives what is kept, by address.
 */
function keptSelection(lifted: { L: unknown; m: DataView }): Map<number, number> {
  const L = lifted.L as { reg: Record<string, number>; entryAt(at: number): () => void; setEntry(at: number, run: () => void): void; callAt(at: number, args: number[], registers?: Record<string, number>): number; getRegs(into: Int32Array): void; setRegs(from: Int32Array): void; getFlags(): number; setFlags(flags: number): void };
  const { m } = lifted, kept = new Map<number, number>();
  const SLOTS = 0x6284b8, CURRENT = 0x6509b0, DEATHS = 0x58a364, UNITS = 0x59cca8, UNIT_BYTES = 336, TOLD = 0x59723c, COPY = 0x4c38b0;
  // The panel's copy: Remastered makes it in the game's own change of the selection, not as the screen is drawn. `left`: the slots and
  // the flag as the map's last write left them.
  const now = () => { let all = `${m.getUint8(TOLD)}`; for (let i = 0; i < 12; i++) all += ` ${m.getUint32(SLOTS + 4 * i, true)}`; return all; };
  let left = "";
  const regs = new Int32Array(8);
  const copied = () => {
    if (!m.getUint8(TOLD) || now() === left) return;
    L.getRegs(regs);
    const was = regs.slice(), flags = L.getFlags();
    L.callAt(COPY, [], {});
    m.setUint8(TOLD, 0);
    L.setRegs(was); L.setFlags(flags);
  };
  const isUnit = (v: number) => v >= UNITS && v < UNITS + UNIT_BYTES * 1700 && (v - UNITS) % UNIT_BYTES === 0;
  /** `player` and `unit`: where in the record those fields are. */
  const wrap = (entry: number, player: number, unit: number, writes: boolean) => {
    const was = L.entryAt(entry);
    L.setEntry(entry, () => {
      copied();
      const record = L.reg.ecx >>> 0, p = m.getUint32(record + player, true);
      const at = (DEATHS + 4 * ((p === 13 ? m.getUint32(CURRENT, true) : p) + 12 * m.getUint16(record + unit, true))) >>> 0;
      if (at < SLOTS || at >= SLOTS + 48) { was(); if (writes && at === TOLD) left = now(); return; }
      const real = m.getUint32(at, true);
      m.setUint32(at, kept.get(at) ?? real, true);
      was();
      const wrote = m.getUint32(at, true);
      if (!writes) { m.setUint32(at, real, true); return; }
      if (isUnit(wrote)) kept.delete(at);
      else { kept.set(at, wrote); m.setUint32(at, wrote === 0 ? 0 : real, true); }
      left = now();
    });
  };
  wrap(0x42cb60, 0x04, 0x0c, false);
  wrap(0x4c6cc0, 0x10, 0x18, true);
  return kept;
}

/**
 * The units the game has marked as selected at a place whose slot is empty, each with its type. A unit that changes its type gets its
 * mark anew, and with it its bar, for which Remastered reads the unit in that slot and breaks where there is none (1.23.10's own code,
 * img+0x1bea60, run from a dump). 1.16.1 reads a few bytes at the start of its memory and goes on, so `typesKept` says it.
 */
function emptyPlaces(m: DataView): [number, number][] {
  const out: [number, number][] = [];
  for (let u = 0x59cca8; u < 0x59cca8 + 336 * 1700; u += 336) {
    const sprite = m.getUint32(u + 0x0c, true);
    if (sprite && m.getUint8(sprite + 0x0e) & 8 && !m.getUint32(0x6284b8 + 4 * m.getUint8(sprite + 0x0b), true)) out.push([u, m.getUint16(u + 0x64, true)]);
  }
  return out;
}
function typesKept(m: DataView, units: [number, number][]): void {
  for (const [u, type] of units) if (m.getUint32(u + 0x0c, true) && m.getUint8(u + 0x4d) && m.getUint16(u + 0x64, true) !== type) throw new Error(`a unit the player selected went from type ${type} to ${m.getUint16(u + 0x64, true)} while the slot at its place was empty: Remastered breaks there`);
}

/** The world the editor would hand the simulator for this map: its units, the locations and stats read from the game, P1 a person, P2 a computer. */
async function mapWorld(chk: Uint8Array, locations: TestWorld["locations"], unitStats: TestWorld["unitStats"], tables: TestWorld["tables"]): Promise<TestWorld> {
  const EDITOR = resolve(process.env.SCMJS_DIR ?? join(root, "..", "scm-js"));
  const { parseScenario } = await import(join(EDITOR, "src", "formats", "chk", "scenario.ts"));
  const scn = parseScenario(chk);
  const units = (scn.units ?? []).filter((u: { unitId: number }) => u.unitId !== 214).map((u: { unitId: number; owner: number; x: number; y: number }) => ({ type: u.unitId, owner: u.owner, x: u.x, y: u.y }));
  return { units, locations, unitStats, tables, players: [0, 1], forces: { 0: 0, 1: 1 }, computers: [1] };
}
