/**
 * What is known of a fixed address a script reads or writes by itself (`memory.u32[0x…]`), for a warning on its line:
 * that StarCraft: Remastered ends the game there, takes no write, or has not been seen to do it, and that each computer
 * keeps its own value there. Nothing is refused: the script's author may know better, or mean it.
 */
import { VERDICTS } from "./generated/verdicts";
import { placeOfAddress } from "./eudError";
import { localMemoryAt } from "./memory";

/** As `scripts/embed-verdicts.mts` numbers them. */
const KINDS = ["allowed", "ends", "ignored", "unknown"] as const;
export type AddressVerdict = (typeof KINDS)[number];
/** Where Remastered keeps the map's own strings and the programs, a little different from one version to the next: nothing is said of an address from here on. */
const MAPS_OWN = 0x19000000;

function inRuns(runs: readonly number[], from: number, byte: number): number | undefined {
  let at = from;
  for (let i = 0; i < runs.length; i += 3) {
    at += runs[i];
    if (byte < at) return undefined;
    at += runs[i + 1];
    if (byte < at) return runs[i + 2];
  }
  return undefined;
}

/** What Remastered does with a read or a write of one byte of 1.16.1's memory. */
export function addressVerdict(byte: number, write: boolean): AddressVerdict {
  const pool = VERDICTS.pools.find((p) => byte >= p.base && byte < p.base + p.stride * p.count);
  const between = pool ? undefined : VERDICTS.between.filter((b) => byte >= b.from).at(-1);
  const v = pool ? inRuns(pool.runs, pool.base, pool.base + ((byte - pool.base) % pool.stride)) : between && inRuns(between.runs, between.from, byte);
  return v === undefined ? "ends" : KINDS[write ? v & 3 : v >> 2];
}

const GRAVE: readonly AddressVerdict[] = ["allowed", "unknown", "ignored", "ends"];

export function memoryWarning(address: number, width: 1 | 2 | 4, write: boolean): { short: string; text: string } | undefined {
  if (address >= MAPS_OWN) return undefined;
  const at = `0x${address.toString(16).toUpperCase()}`, place = placeOfAddress(address), there = place === "no table TrigScript knows" ? at : `${at} (${place})`;
  let worst: AddressVerdict = "allowed";
  for (let i = 0; i < width; i++) { const v = addressVerdict(address + i, write); if (GRAVE.indexOf(v) > GRAVE.indexOf(worst)) worst = v; }
  const does = write ? "writes" : "reads";
  if (worst === "ends") return { short: "ends the game", text: `This ${does} ${there}, which StarCraft: Remastered does not emulate: the game ends there with an EUD error.` };
  if (worst === "ignored") return { short: "no effect", text: `This writes ${there}, where StarCraft: Remastered takes no write: nothing happens.` };
  const local = localMemoryAt(address);
  if (local && !write) return { short: "this computer's own", text: `This reads ${there}: ${local}, which each player's computer has its own of. Show it as you like; if the game itself goes by it, the game splits, unless it is sent to every computer first: const v = await sync(P1, …).` };
  if (worst === "unknown") return { short: "not seen in Remastered", text: `This ${does} ${there}, and nobody has checked what StarCraft: Remastered does with that: try it in the game.` };
  return undefined;
}
