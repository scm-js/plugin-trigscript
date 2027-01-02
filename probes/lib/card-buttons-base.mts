// The card-buttons probe's base map (probes/card-buttons.tsx): a blank flat map from `scmjs map new`, 96 by 96 tiles, with
// the two start locations, and room in the map's own memory for the buttons the script writes. Made with the editor's own
// code (a scm-js checkout beside this repository, or SCMJS_DIR).
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/card-buttons-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/card-buttons-base.scx
//
// A script cannot ask where its own memory is. So the map has a string of 12,000 tildes, before any the script adds.
// Remastered keeps the map's strings at 0x191943C8, a count and an offset a string first, then the texts in order: whatever
// the build adds, up to some 2,000 strings, the bytes from 0x19196400 to 0x19196BFF are tildes. Nothing shows the string:
// no location, no unit and no trigger names it.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [blankPath, outPath] = process.argv.slice(2);
if (!blankPath || !outPath) { console.error("usage: card-buttons-base.mts <blank.scx> <out.scx>"); process.exit(2); }
const EDITOR = resolve(process.env.SCMJS_DIR ?? join(import.meta.dirname, "..", "..", "..", "scm-js"));
const from = (p: string) => import(join(EDITOR, "src", p));
const { loadMap, saveMap, readExtras } = await from("formats/mpq/scm.ts");
const { parseScenario, serializeScenario, markDirty } = await from("formats/chk/scenario.ts");
const { addUnits, removeUnits, applyUnitChanges, makeUnit, nextSerial } = await from("editor/units.ts");
const { decodeUnitsDat } = await from("formats/dat/dat.ts");
const tables = decodeUnitsDat(new Uint8Array(readFileSync(join(EDITOR, "public", "arr/units.dat"))));

const loaded = await loadMap(new Uint8Array(readFileSync(blankPath)));
const scn = parseScenario(loaded.chk);
applyUnitChanges(scn, removeUnits(scn, scn.units.map((_: unknown, i: number) => i)));
const START = 214;
let serial = nextSerial(scn);
for (const [owner, x, y] of [[0, 1536, 160], [1, 2976, 2976]]) applyUnitChanges(scn, addUnits(scn, [makeUnit(tables, START, owner, x, y, serial++)]));

const room = "~".repeat(12000);
scn.strings.strings.push(room);
markDirty(scn, scn.strings.extended ? "STRx" : "STR ");
const extras = loaded.archive ? await readExtras(loaded.archive, loaded.files) : new Map();
writeFileSync(resolve(outPath), await saveMap(serializeScenario(scn), { extras, compress: "pkware", listfile: true }));
console.log(`${outPath}: ${scn.units.length} units, ${scn.strings.strings.length - 1} strings`);
