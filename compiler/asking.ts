/**
 * What a script that names CurrentPlayer is worked out with when it is built: the answers to `p === CurrentPlayer`,
 * `lives[CurrentPlayer]` and the like for the players of the program being compiled. `currentPlayer.ts` says where the build
 * asks for them, and why.
 */

/** The number CurrentPlayer is when the script is built. */
export const CURRENT = 13;

/** Whom what is being worked out is for: none while the script's own statements run. */
export interface Asking {
  players: readonly number[] | null;
  /** Whether an answer was given for `players`: another program's may be another. */
  used: boolean;
  /** The question last left without an answer, by its number: kept apart from the error, which a `catch` of the script's may take. */
  open?: number;
  /** Texts made with a player's own number, by what they are with 13 in it: what the script's own statements made, a key of a Map. */
  readonly texts: Map<string, string>;
  /** The lists the script wrote a cell of with `[CurrentPlayer]`, in which 13 is not just the fourteenth. */
  readonly written: WeakSet<object>;
}
export const newAsking = (): Asking => ({ players: null, used: false, texts: new Map(), written: new WeakSet() });

/** Which player CurrentPlayer is matters here, and differs from player to player of the program. */
export class AsksPlayer extends Error {
  readonly id: number;
  constructor(id: number) { super("Which player CurrentPlayer is differs in each run of a program for several players."); this.id = id; }
}

type Table = Map<unknown, unknown> | Set<unknown> | Record<number | string, unknown>;
const holds = (t: Table, k: unknown): boolean => (t instanceof Map || t instanceof Set ? t.has(k) : (k as string) in Object(t));
const read = (t: Table, k: unknown): unknown => (t instanceof Map ? t.get(k) : t instanceof Set ? t.has(k) : t[k as string]);

/** Whether a table's cell 13 was written for CurrentPlayer. A list with a cell for every place up to there just has fourteen. */
export function hasOwnCell(asking: Asking, t: unknown): boolean {
  if (typeof t !== "object" || t === null || !holds(t as Table, CURRENT)) return false;
  if (!Array.isArray(t) || asking.written.has(t)) return true;
  for (let i = 0; i < CURRENT; i++) if (t[i] === undefined || !(i in t)) return true;
  return false;
}

/**
 * Which place of a table is the one a player of the program looks up by the player's own number: 13 when the script wrote one for
 * CurrentPlayer, unless the player's own was written after it. "unclear" when both are there and which came last is not known.
 */
export function ownPlace(asking: Asking, t: unknown, player: number): number | "unclear" {
  if (!hasOwnCell(asking, t)) return player;
  const table = t as Table;
  if (!holds(table, player)) return CURRENT;
  if (Object.is(read(table, player), read(table, CURRENT))) return player;
  if (t instanceof Map) { const keys = [...t.keys()]; return keys.indexOf(player) > keys.indexOf(CURRENT) ? player : CURRENT; }
  return asking.written.has(t as object) ? CURRENT : "unclear";
}

/**
 * The place of a table that CurrentPlayer (13) stands for, or — `mine`: the key is a player's, or was made of one's — the number of
 * the one player the program is for. Undefined when it differs among the players.
 */
export function placeIn(asking: Asking, t: unknown, k: unknown, mine: boolean): { place: unknown; asked: boolean } | undefined {
  const { players } = asking;
  if (t === null || t === undefined || !players) return { place: k, asked: false };
  if (k === CURRENT) {
    if (!mine || hasOwnCell(asking, t)) return { place: k, asked: false };
    const table = Object(t) as Table, first = players[0];
    if (players.some((p) => holds(table, p) !== holds(table, first) || !Object.is(read(table, p), read(table, first)))) return undefined;
    return { place: holds(table, first) ? first : k, asked: true };
  }
  if (players.length === 1 && k === players[0] && !holds(Object(t) as Table, k) && hasOwnCell(asking, t)) return { place: CURRENT, asked: true };
  return { place: k, asked: false };
}

/** `list.indexOf(k)` and the like for one player: CurrentPlayer in the list, or looked for, is that player. */
export function findFor(list: readonly unknown[], k: unknown, method: string, player: number): unknown {
  const mine = k === CURRENT || k === player;
  const is = (x: unknown) => (mine ? x === CURRENT || x === player : x === k || (method === "includes" && Object.is(x, k)));
  if (method === "includes") return list.some(is);
  if (method === "indexOf") return list.findIndex(is);
  for (let i = list.length - 1; i >= 0; i--) if (i in list && is(list[i])) return i;
  return -1;
}

const TOP = "CurrentPlayer is nobody yet where the script is built: which player it is, a program knows as it runs. Compare it or count with it inside program().";

/** What the build calls in place of an operation on a player (`instrumenter`). */
export function askHelpers(asking: Asking): Record<string, unknown> {
  const differ = (id: number): never => { asking.open = id; throw new AsksPlayer(id); };
  /** One answer for each player, when it is the same. `plain`: with 13 as a number, what it is where no program is being compiled. */
  const each = <T>(id: number, work: (player: number) => T, plain: T, top = false): T => {
    const { players } = asking;
    if (!players) { if (top && [0, 1, 2, 3, 4, 5, 6, 7].some((p) => !Object.is(work(p), plain))) throw new Error(TOP); return plain; }
    asking.used = true;
    const first = work(players[0]);
    return players.every((p) => Object.is(work(p), first)) ? first : differ(id);
  };
  return {
    /** An operand that is a number from here on. */
    me: (id: number, x: unknown, top: boolean): unknown => {
      if (x !== CURRENT) return x;
      if (!asking.players) { if (top) throw new Error(TOP); return x; }
      asking.used = true;
      return asking.players.length === 1 ? asking.players[0] : differ(id);
    },
    /** `==` and the rest. `mine`: 1 the left side is a player, 2 the right; `top`: said to be of no use outside a program. */
    compare: (id: number, op: string, a: unknown, b: unknown, mine: number, top: boolean): boolean => {
      const plain = compared(op, a, b), left = a === CURRENT && (mine & 1) !== 0, right = b === CURRENT && (mine & 2) !== 0;
      // (Two that are CurrentPlayer are the same player, whoever that is. A count that is 13 just now is not one.)
      if ((!left && !right) || (left && right)) return plain;
      return each(id, (p) => compared(op, left ? p : a, right ? p : b), plain, top);
    },
    /** `${…}` and `… + …` of texts: the parts, and which of them are players. */
    text: (id: number, plus: boolean, parts: readonly unknown[], mine: readonly number[]): string => {
      const at = new Set(mine.filter((i) => parts[i] === CURRENT));
      const made = parts.map((v, i) => (at.has(i) ? "" : plus ? "" + (v as string) : `${v as string}`));
      const join = (player: number, known: boolean) => made.map((s, i) => (at.has(i) ? String(player) : known ? asking.texts.get(s) ?? s : s)).join("");
      if (at.size && asking.players) { asking.used = true; if (asking.players.length > 1) return differ(id); }
      const out = join(at.size && asking.players ? asking.players[0] : CURRENT, false), known = join(CURRENT, true);
      if (known !== out) asking.texts.set(out, known);
      return out;
    },
    /** The key to look a table up with. `mine`: it is a player; `write`: the cell is written. */
    key: (id: number, t: unknown, k: unknown, mine: boolean, write = false): unknown => {
      if (write && k === CURRENT && mine && Array.isArray(t) && !asking.players) asking.written.add(t);
      if (typeof k === "string") {
        const known = asking.texts.get(k);
        return known !== undefined && t !== null && t !== undefined && !holds(Object(t) as Table, k) && holds(Object(t) as Table, known) ? known : k;
      }
      const found = placeIn(asking, t, k, mine);
      if (!found) { asking.used = true; return differ(id); }
      if (found.asked) asking.used = true;
      return found.place;
    },
    /** `list.includes(k)`, `indexOf`, `lastIndexOf`. */
    find: (id: number, list: unknown, k: unknown, method: string): unknown => {
      const plain = (list as unknown[])[method as "includes"](k);
      if (!Array.isArray(list) || (k !== CURRENT && !(typeof k === "number" && k < 8 && list.includes(CURRENT)))) return plain;
      return each(id, (p) => findFor(list, k, method, p), plain as unknown);
    },
    /** What a `switch` is on, for its cases to be compared with as JavaScript compares them. */
    pick: (id: number, x: unknown, cases: readonly unknown[], mine: number, of: readonly number[]): unknown => {
      const self = x === CURRENT && mine === 1, at = new Set(of.filter((i) => cases[i] === CURRENT));
      if (!asking.players || (!self && !at.size)) return x;
      const found = (p: number) => cases.findIndex((c, i) => (self ? c === p || c === CURRENT : at.has(i) ? x === p || x === c : x === c));
      const i = each(id, found, -1);
      return i < 0 ? Symbol("none") : cases[i];
    },
  };
}

function compared(op: string, a: unknown, b: unknown): boolean {
  const x = a as number, y = b as number;
  switch (op) {
    case "===": return a === b;
    case "!==": return a !== b;
    // (As JavaScript has them: null is undefined there.)
    case "==": return a == b;
    case "!=": return a != b;
    case "<": return x < y;
    case "<=": return x <= y;
    case ">": return x > y;
    default: return x >= y;
  }
}
