// The gas-wait probe's base map (probes/gas-wait.ts): (4)Crescent Moon with the human in slot 4, a computer in slot
// 6 and nobody in slot 1, three bases for the human (a Command Center, a Nexus, a Hatchery, four workers each), and
// three more geysers by each base so that a gas building can be placed again and again. Made with the editor's own
// code (a scm-js checkout beside this repository, or SCMJS_DIR, with its game data extracted): every geyser goes where
// the editor's placement check takes one, with two tiles free all round. The players and the units are those of the
// earlier test map, trigscript-4-6-mining.scx, whose script was not kept.
//
//   npx tsx probes/lib/gas-wait-base.mts "fixtures/maps/(4)Crescent Moon.scx" fixtures/eud/gas-wait-base.scx
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [pristinePath, outPath] = process.argv.slice(2);
if (!pristinePath || !outPath) { console.error("usage: gas-wait-base.mts <(4)Crescent Moon.scx> <out.scx>"); process.exit(2); }
const EDITOR = resolve(process.env.SCMJS_DIR ?? join(import.meta.dirname, "..", "..", "..", "scm-js"));
const from = (p: string) => import(join(EDITOR, "src", p));
const { loadMap, saveMap, readExtras } = await from("formats/mpq/scm.ts");
const { parseScenario, serializeScenario } = await from("formats/chk/scenario.ts");
const { patchPlayer } = await from("editor/settings.ts");
const { addUnits, removeUnits, applyUnitChanges, makeUnit, nextSerial } = await from("editor/units.ts");
const { checkPlacement, DEFAULT_PLACEMENT } = await from("editor/placement.ts");
const { loadTileset } = await from("formats/tileset/decode.ts");
const { decodeUnitsDat } = await from("formats/dat/dat.ts");

const file = (p: string) => new Uint8Array(readFileSync(join(EDITOR, "public", p)));
const tileset = loadTileset({ cv5: file("tileset/twilight.cv5"), vf4: file("tileset/twilight.vf4"), vr4: file("tileset/twilight.vr4"), vx4: file("tileset/twilight.vx4"), wpe: file("tileset/twilight.wpe") });
const tables = decodeUnitsDat(file("arr/units.dat"));

const loaded = await loadMap(new Uint8Array(readFileSync(pristinePath)));
const scn = parseScenario(loaded.chk);
type Unit = { unitId: number; owner: number; x: number; y: number };

// Players, by slot from 0: 3 a human (type 6) playing Terran (race 1), 5 a computer (type 5) playing Zerg (race 0) in
// the second force, the other slots nobody's (type 0).
const INACTIVE = 0, COMPUTER = 5, HUMAN = 6, ZERG = 0, TERRAN = 1;
for (const slot of [0, 1, 2]) patchPlayer(scn, slot, { type: INACTIVE });
patchPlayer(scn, 3, { type: HUMAN, race: TERRAN, force: 0 });
patchPlayer(scn, 5, { type: COMPUTER, race: ZERG, force: 1 });

// The melee start locations go; the two players get one each and their bases.
const START = 214, CC = 106, SCV = 7, NEXUS = 154, PROBE = 64, HATCHERY = 131, DRONE = 41, OVERLORD = 42, ZERGLING = 37;
applyUnitChanges(scn, removeUnits(scn, (scn.units as Unit[]).flatMap((u, i) => (u.unitId === START ? [i] : []))));
const row = (type: number, owner: number, x: number, y: number): [number, number, number, number][] => [0, 1, 2, 3].map((i) => [type, owner, x + 32 * i, y]);
const placed: [number, number, number, number][] = [
  [START, 5, 320, 240], [START, 3, 3776, 3856],
  [CC, 3, 3776, 3856], ...row(SCV, 3, 3728, 3952),
  [NEXUS, 3, 3808, 2128], ...row(PROBE, 3, 3760, 2224),
  [HATCHERY, 3, 320, 2128], ...row(DRONE, 3, 272, 2224), [OVERLORD, 3, 320, 2032], [OVERLORD, 3, 384, 2032],
  [HATCHERY, 5, 320, 240], ...row(DRONE, 5, 272, 336), ...row(ZERGLING, 5, 272, 384), [OVERLORD, 5, 320, 144],
];
let serial = nextSerial(scn);
// (Made as scripts/build-fixture.mts makes a base's units, with no table of the game's: the units of the earlier map.)
applyUnitChanges(scn, addUnits(scn, placed.map(([type, owner, x, y]) => makeUnit(null, type, owner, x, y, serial++))));

// Three more geysers by each of the human's bases: the nearest free places to the base's workers, from four tiles
// off, no two geysers nearer than six tiles across or four down (a lane of two tiles between them), and every corner
// in sight of one of the player's units from the start, a tile short of how far the unit sees: the game refuses a
// building on ground not yet seen ("You must explore there first.").
const GEYSER = 188, NEUTRAL = 11, TILE = 32;
const geysers = () => (scn.units as Unit[]).filter((u) => u.unitId === GEYSER);
const free = (x: number, y: number) => {
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (checkPlacement(scn, tileset, tables, DEFAULT_PLACEMENT, GEYSER, x + dx * TILE, y + dy * TILE).problem) return false;
  return true;
};
// (How many tiles each sees, from the game's units.dat.)
const SIGHT: Record<number, number> = { [CC]: 10, [NEXUS]: 11, [HATCHERY]: 9, [SCV]: 7, [PROBE]: 8, [DRONE]: 7, [OVERLORD]: 9 };
const seers = placed.filter(([type, owner]) => owner === 3 && SIGHT[type] !== undefined);
const inSight = (x: number, y: number) => [-64, 64].every((dx) => [-32, 32].every((dy) => seers.some(([type, , sx, sy]) => Math.hypot(x + dx - sx, y + dy - sy) <= (SIGHT[type] - 1) * TILE)));
for (const base of [{ name: "Command Center", x: 3776, y: 3952 }, { name: "Nexus", x: 3808, y: 2224 }, { name: "Hatchery", x: 320, y: 2224 }]) {
  const spots: { x: number; y: number; d: number }[] = [];
  for (let ty = 0; ty < scn.height; ty++) for (let tx = 0; tx < scn.width; tx++) {
    const x = tx * TILE + 64, y = ty * TILE + 32, d = Math.hypot(x - base.x, y - base.y);
    if (d >= 4 * TILE && d <= 14 * TILE && inSight(x, y)) spots.push({ x, y, d });
  }
  spots.sort((a, b) => a.d - b.d);
  let added = 0;
  for (const s of spots) {
    if (added >= 3) break;
    if (geysers().some((g) => Math.abs(g.x - s.x) < 6 * TILE && Math.abs(g.y - s.y) < 4 * TILE) || !free(s.x, s.y)) continue;
    applyUnitChanges(scn, addUnits(scn, [makeUnit(null, GEYSER, NEUTRAL, s.x, s.y, serial++)]));
    added++;
  }
  const near = geysers().filter((g) => Math.hypot(g.x - base.x, g.y - base.y) <= 16 * TILE);
  console.log(`${base.name}: ${near.length} geysers within 16 tiles of its workers, at ${near.map((g) => `${g.x},${g.y}`).join("  ")}`);
}

const extras = loaded.archive ? await readExtras(loaded.archive, loaded.files) : new Map();
writeFileSync(resolve(outPath), await saveMap(serializeScenario(scn), { extras, compress: "pkware", listfile: true }));
console.log(`${outPath}: ${scn.units.length} units`);
