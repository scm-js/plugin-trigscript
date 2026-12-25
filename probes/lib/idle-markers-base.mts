// The idle-marker probe's base map (probes/idle-markers.ts): a blank flat map from `scmjs map new`, 96 by 96 tiles, with
// the units of the probe's five stops on it. Flat and empty, so that what a unit lights is a plain circle. Made with the
// editor's own code (a scm-js checkout beside this repository, or SCMJS_DIR, with its game data extracted).
//
//   scmjs map new fixtures/eud/idle-markers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/idle-markers-base.mts fixtures/eud/idle-markers-blank.scx fixtures/eud/idle-markers-base.scx
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [blankPath, outPath] = process.argv.slice(2);
if (!blankPath || !outPath) { console.error("usage: idle-markers-base.mts <blank.scx> <out.scx>"); process.exit(2); }
const EDITOR = resolve(process.env.SCMJS_DIR ?? join(import.meta.dirname, "..", "..", "..", "scm-js"));
const from = (p: string) => import(join(EDITOR, "src", p));
const { loadMap, saveMap, readExtras } = await from("formats/mpq/scm.ts");
const { parseScenario, serializeScenario } = await from("formats/chk/scenario.ts");
const { addUnits, removeUnits, applyUnitChanges, makeUnit, nextSerial, linkPlaced } = await from("editor/units.ts");
const { decodeUnitsDat } = await from("formats/dat/dat.ts");
const tables = decodeUnitsDat(new Uint8Array(readFileSync(join(EDITOR, "public", "arr/units.dat"))));

const loaded = await loadMap(new Uint8Array(readFileSync(blankPath)));
const scn = parseScenario(loaded.chk);
applyUnitChanges(scn, removeUnits(scn, scn.units.map((_: unknown, i: number) => i)));

const MARINE = 0, SCV = 7, DROPSHIP = 11, HYDRALISK = 38, DRONE = 41, OVERLORD = 42, MUTALISK = 43, PROBE = 64;
const COMMAND_CENTER = 106, COMSAT = 107, DEPOT = 109, BARRACKS = 111, HATCHERY = 131, GREATER_SPIRE = 137, POOL = 142;
const START = 214, MINERALS = 176, NEUTRAL = 11;
const placed: [type: number, owner: number, x: number, y: number][] = [
  [START, 0, 480, 480], [START, 1, 2880, 2880],
  // Stop 1, the marker: three idle workers, the computer's SCV, a Dropship, and minerals to send a worker to.
  [COMMAND_CENTER, 0, 480, 272], [SCV, 0, 352, 448], [PROBE, 0, 480, 448], [DRONE, 0, 608, 448], [SCV, 1, 736, 448],
  [DROPSHIP, 0, 480, 576], [MINERALS, NEUTRAL, 224, 240], [MINERALS, NEUTRAL, 224, 304], [MINERALS, NEUTRAL, 224, 368],
  // Stop 2, no extra light: an idle SCV and a Marine, who sees as far, 15 tiles apart in the dark.
  [SCV, 0, 1776, 480], [MARINE, 0, 2256, 480],
  // Stop 3, under a flyer. And an SCV at the map's top edge, where the game moves a scanner aside as well.
  [DRONE, 0, 480, 1536], [OVERLORD, 0, 480, 1536], [SCV, 0, 640, 1536], [SCV, 0, 2880, 14],
  // Stop 4, a real scan.
  [COMMAND_CENTER, 0, 1328, 1536], [COMSAT, 0, 1424, 1552], [SCV, 0, 1328, 1648],
  // Stop 5, what a unit is morphing into.
  [HATCHERY, 0, 1536, 2496], [POOL, 0, 1360, 2496], [GREATER_SPIRE, 0, 1360, 2624], [BARRACKS, 0, 1792, 2496], [DEPOT, 0, 1792, 2624],
  [HYDRALISK, 0, 1536, 2656], [HYDRALISK, 0, 1584, 2656], [MUTALISK, 0, 1632, 2640], [MUTALISK, 0, 1680, 2640],
  [OVERLORD, 0, 1472, 2368], [OVERLORD, 0, 1536, 2368], [OVERLORD, 0, 1600, 2368],
];
let serial = nextSerial(scn);
for (const [type, owner, x, y] of placed) {
  applyUnitChanges(scn, addUnits(scn, [makeUnit(tables, type, owner, x, y, serial++)]));
  if (type === COMSAT) applyUnitChanges(scn, linkPlaced(scn, scn.units.length - 1));
}

const extras = loaded.archive ? await readExtras(loaded.archive, loaded.files) : new Map();
writeFileSync(resolve(outPath), await saveMap(serializeScenario(scn), { extras, compress: "pkware", listfile: true }));
console.log(`${outPath}: ${scn.units.length} units`);
