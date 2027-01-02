// The game-powers probe's base map (probes/game-powers.tsx): a blank flat map from `scmjs map new`, 96 by 96 tiles, with
// the two start locations and three mineral fields for its fifth stop. Everything else the probe makes itself. Made with
// the editor's own code (a scm-js checkout beside this repository, or SCMJS_DIR, with its game data extracted).
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/game-powers-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/game-powers-base.scx
//
// With `comsat` after the two, Player 1 has a Command Center with its Comsat Station too, which no trigger can make
// (probes/game-cast.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [blankPath, outPath, more] = process.argv.slice(2);
if (!blankPath || !outPath) { console.error("usage: game-powers-base.mts <blank.scx> <out.scx> [comsat]"); process.exit(2); }
const EDITOR = resolve(process.env.SCMJS_DIR ?? join(import.meta.dirname, "..", "..", "..", "scm-js"));
const from = (p: string) => import(join(EDITOR, "src", p));
const { loadMap, saveMap, readExtras } = await from("formats/mpq/scm.ts");
const { parseScenario, serializeScenario } = await from("formats/chk/scenario.ts");
const { addUnits, removeUnits, applyUnitChanges, makeUnit, nextSerial } = await from("editor/units.ts");
const { decodeUnitsDat } = await from("formats/dat/dat.ts");
const tables = decodeUnitsDat(new Uint8Array(readFileSync(join(EDITOR, "public", "arr/units.dat"))));

const loaded = await loadMap(new Uint8Array(readFileSync(blankPath)));
const scn = parseScenario(loaded.chk);
applyUnitChanges(scn, removeUnits(scn, scn.units.map((_: unknown, i: number) => i)));

const START = 214, MINERALS = 176, NEUTRAL = 11, COMMAND_CENTER = 106, COMSAT = 107;
const placed: [type: number, owner: number, x: number, y: number][] = [
  [START, 0, 1536, 160], [START, 1, 2976, 2976],
  // Stop 5: what the Marine with a Probe's buttons is sent to gather.
  [MINERALS, NEUTRAL, 560, 2752], [MINERALS, NEUTRAL, 560, 2800], [MINERALS, NEUTRAL, 560, 2848],
  ...(more === "comsat" ? [[COMMAND_CENTER, 0, 512, 496], [COMSAT, 0, 608, 512]] as [number, number, number, number][] : []),
];
let serial = nextSerial(scn);
for (const [type, owner, x, y] of placed) applyUnitChanges(scn, addUnits(scn, [makeUnit(tables, type, owner, x, y, serial++)]));

const extras = loaded.archive ? await readExtras(loaded.archive, loaded.files) : new Map();
writeFileSync(resolve(outPath), await saveMap(serializeScenario(scn), { extras, compress: "pkware", listfile: true }));
console.log(`${outPath}: ${scn.units.length} units`);
