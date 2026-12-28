// The combat play's base map (probes/combat-play.tsx): a blank flat map from `scmjs map new`, 96 by 96 tiles, with a start
// location for each of its three players and nothing else. Player 3 is a computer in Player 1's force, and the force is
// allied. Made with the editor's own code (a scm-js checkout beside this repository, or SCMJS_DIR, with its game data).
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/combat-play-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/combat-play-base.scx
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [blankPath, outPath] = process.argv.slice(2);
if (!blankPath || !outPath) { console.error("usage: combat-play-base.mts <blank.scx> <out.scx>"); process.exit(2); }
const EDITOR = resolve(process.env.SCMJS_DIR ?? join(import.meta.dirname, "..", "..", "..", "scm-js"));
const from = (p: string) => import(join(EDITOR, "src", p));
const { loadMap, saveMap, readExtras } = await from("formats/mpq/scm.ts");
const { parseScenario, serializeScenario } = await from("formats/chk/scenario.ts");
const { patchPlayer, patchForce } = await from("editor/settings.ts");
const { addUnits, removeUnits, applyUnitChanges, makeUnit, nextSerial } = await from("editor/units.ts");
const { decodeUnitsDat } = await from("formats/dat/dat.ts");
const tables = decodeUnitsDat(new Uint8Array(readFileSync(join(EDITOR, "public", "arr/units.dat"))));

const loaded = await loadMap(new Uint8Array(readFileSync(blankPath)));
const scn = parseScenario(loaded.chk);
applyUnitChanges(scn, removeUnits(scn, scn.units.map((_: unknown, i: number) => i)));
// Player 1 a person, the others computers; 1 and 3 together.
[[6, 1, 0], [5, 0, 1], [5, 1, 0]].forEach(([type, race, force], slot) => patchPlayer(scn, slot, { type, race, force }));
patchForce(scn, 0, { allied: true, sharedVision: true });

const START = 214;
let serial = nextSerial(scn);
for (const [owner, x, y] of [[0, 1536, 160], [1, 2976, 2976], [2, 160, 2976]]) applyUnitChanges(scn, addUnits(scn, [makeUnit(tables, START, owner, x, y, serial++)]));

const extras = loaded.archive ? await readExtras(loaded.archive, loaded.files) : new Map();
writeFileSync(resolve(outPath), await saveMap(serializeScenario(scn), { extras, compress: "pkware", listfile: true }));
console.log(`${outPath}: ${scn.units.length} units`);
