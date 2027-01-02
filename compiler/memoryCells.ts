/**
 * Which cells of the game's tables a dword of its memory holds, for the simulator: `memory.u32[address]` and the
 * script's other words for the same bytes (`stats()`, `bounds()`, `memory.vision.countdown`) are one place there, as
 * they are in the game.
 */
import type { TableCell } from "./ir";
import { LOCAL_FIELDS, LOCATION_SIDES, localName, locationField, MEMORY_FIELDS } from "./memory";
import { TABLE_FIELDS, TABLE_SIZE, type TableKind } from "./tables";

/** A cell in a dword: how far up its bits start, and which of the dword's bits are its. */
export interface CellBits { cell: TableCell; shift: number; mask: number }

let index: Map<number, CellBits[]> | undefined;

/** The cells in the dword at an address (a multiple of four). */
export function cellsInDword(address: number): readonly CellBits[] {
  if (!index) index = everyCell();
  return index.get(address) ?? [];
}

function everyCell(): Map<number, CellBits[]> {
  const out = new Map<number, CellBits[]>();
  const add = (cell: TableCell) => {
    const at = cell.base + cell.index * cell.stride + (cell.key ?? 0), shift = 8 * (at & 3) + (cell.width === "bit" ? cell.bit ?? 0 : 0);
    const mask = cell.width === 4 ? 0xffffffff : ((cell.width === "bit" ? 1 : 2 ** (8 * cell.width) - 1) * 2 ** shift) >>> 0;
    const had = out.get(at - (at & 3));
    if (had) had.push({ cell, shift, mask }); else out.set(at - (at & 3), [{ cell, shift, mask }]);
  };
  for (const kind of Object.keys(TABLE_FIELDS) as TableKind[]) {
    for (const f of TABLE_FIELDS[kind]) {
      // (A speed, a name, a splash are several cells behind one word, or a text: the bytes are kept as bytes.)
      if (f.special) continue;
      const one = { name: `${kind}.${f.name}`, width: f.width, ...(f.bit !== undefined ? { bit: f.bit } : {}), ...(f.scale ? { scale: f.scale } : {}), ...(kind === "player" ? { player: true } : {}) };
      for (let i = 0; i < TABLE_SIZE[kind]; i++) {
        if (!f.keyed) { add({ ...one, base: f.base, stride: f.stride, index: i }); continue; }
        const more = f.keyed.broodWar;
        for (let k = 0; k < TABLE_SIZE[f.keyed.kind]; k++) add({ ...one, index: i, ...(more && k >= more.from ? { base: more.base, stride: more.stride, key: k - more.from } : { base: f.base, stride: f.stride, key: k }) });
      }
    }
  }
  for (const side of LOCATION_SIDES) { const f = locationField(side); for (let i = 0; i < 255; i++) add({ name: `location.${side}`, base: f.base, stride: f.stride, index: i, width: 4 }); }
  for (const f of MEMORY_FIELDS) add({ name: `memory.${f.path.join(".")}`, base: f.base, stride: 0, index: 0, width: f.width });
  for (const f of LOCAL_FIELDS) add({ name: localName(f), base: f.base, stride: 0, index: 0, width: f.width });
  return out;
}
