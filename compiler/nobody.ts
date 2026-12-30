/**
 * Nobody is not Player 1. A number of the game holds no "there is none": a queue that is empty, a key a table has not got and the owner of
 * no unit all read 0, which is Player 1. In a program that may run for him `who === CurrentPlayer` would then hold of nobody.
 *
 * So the lowering says of each such comparison that it is one (`mine`), and where a number comes from as far as it knows (`note`), and this
 * pass follows the numbers through the IR of all the programs: a player that may have come from a place nobody was read from is compared as
 * TrigScript 4.8.0 compared him, with 13 alone, in a run for Player 1. What is not noted counts as nobody, so a way a number can go that is
 * forgotten here gives 4.8.0's answer and never a wrong new one. The names that keep nobody apart (`who` in structured.ts) are what
 * makes the answer right where it can be: they hold 255 or -1, which is no player.
 */
import type { At, Program } from "./ir";

const CURRENT_PLAYER = 13;

/** What the lowering says of a number. */
export type Note =
  /** It is what the script says, 0 too: Player 1 himself. */
  | "given"
  /** The number beside a `there` that is false: whoever asks that first is not misled. */
  | "none"
  /** Read from a place that is there. */
  | "in"
  /** The same, and somebody was put there: a test went before it. */
  | "set"
  /** Read without asking whether there is one (`who!`), or where only TypeScript says there is: the `there` beside it is left behind. */
  | "bare";

/** (Kept on the number itself, so that a copy of it has it too, and taken off again below: nothing after this pass sees one.) */
interface Noted { noted?: Note; like?: object }
export function note<T extends object>(ir: T, what: Note): T { (ir as Noted).noted = what; return ir; }
export const noted = (ir: object): Note | undefined => (ir as Noted).noted;
/** A variable read where it was given `value` just before: whatever else it holds elsewhere, here it is that. (No part of the program: what walks it does not come by.) */
export function like<T extends object>(ir: T, value: object): T { return Object.defineProperty(ir, "like", { value, enumerable: false, configurable: true, writable: true }); }

/** Why a number may be nobody's: it stands beside a `there` that is false; a nobody was kept as 0; a place that is not there was read; it is -1,
 *  which is no player until something is worked out from it. */
const BESIDE = 1, KEPT = 2, PAST = 4, AWAY = 8;

/** The numbers worked out from others. */
const WORKED: ReadonlySet<string> = new Set(["binary", "unary", "intrinsic"]);
/**
 * The numbers that are nobody else's: counts, chance. (Not what is read from the game: a count of deaths, a unit's kills or its energy hold what the script put
 * there. Nor what a message says, which is 0 when there is none, or a letter past the end of a text.) Any kind not named here or below may be nobody.
 */
const OF_ITS_OWN: ReadonlySet<string> = new Set(["randomInt", "length", "unitDistance", "textLength", "textIndexOf", "taskHandle"]);

type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => !!x && typeof x === "object";
/** The counters of the loops the lowering writes over a list, by what it calls them: they stay inside it. (No keys: those are what the script put in.) */
export const counts = (index: { kind?: unknown; id?: unknown }): boolean => index.kind === "var" && /^\((?:index|entry) of /.test(index.id as string);

export interface Followed { program: Program; /** The variables that keep nobody apart and may have missed him. */ unsure: ReadonlySet<string> }

/** The places of one program by a name of their own among all the programs': its variables, and its lists. */
interface Names { of(id: string): string; list(id: string): string; within(list: string, index: Node): boolean }
function namesOf(program: Program, n: number): Names {
  const lists = new Map(program.arrays.map((a) => [a.id, a])), of = (id: string) => (id.includes("#shared") ? id : `${n}:${id}`);
  return {
    of,
    // (Lists that are seen through others are one place together with them.)
    list(id) {
      let a = lists.get(id);
      for (let i = 0; a?.slice && i < 8; i++) a = lists.get(a.slice.of) ?? a;
      return a?.through ? "(rows)" : of(a?.id ?? id);
    },
    within(id, index) {
      const a = lists.get(id);
      return counts(index) || (!!a && !a.dynamic && !a.through && !a.slice && index.kind === "const" && (index.value as number) >= 0 && (index.value as number) < a.length && !(a.values && !a.values[index.value as number]));
    },
  };
}

/** Settles every comparison, and gives where one had to stay 4.8.0's: false for Player 1 himself. */
export function settleNobody(programs: readonly Followed[]): At[] {
  const stayed: At[] = [];
  // (Each once: the statements of `cells[who === CurrentPlayer ? 0 : 1] += n` hold it twice, where the cell is read and where it is written.)
  const asked = new Map<Node, Names>();
  /** What is stored in each place, and why a place may hold nobody. One nothing is seen to store into may hold anything. */
  const stored = new Map<string, { value: Node; names: Names; list: boolean }[]>(), bits = new Map<string, number>();
  const known = (where: string) => { let to = stored.get(where); if (!to) stored.set(where, to = []); return to; };
  const may = (where: string, why: number) => { known(where); bits.set(where, (bits.get(where) ?? 0) | why); };

  for (const [n, { program, unsure }] of programs.entries()) {
    const names = namesOf(program, n), lists = new Map(program.arrays.map((a) => [a.id, a]));
    const put = (where: string, value: unknown, list = false) => { const to = known(where); if (isNode(value)) to.push({ value, names, list }); };
    for (const id of unsure) may(names.of(id), KEPT);
    const sides = new Set((program.sharedVars ?? []).map(({ decl }) => decl.name));
    for (const { decl } of program.sharedVars ?? []) { known(names.of(decl.id)); if (sides.has(`${decl.name} (there)`)) may(names.of(decl.id), BESIDE); }
    const columns = new Set(program.arrays.map((a) => a.name));
    // (A table of the script's with nothing in some of its rows holds 0 there, and beside it which.)
    for (const a of program.arrays) if (a.values || a.start) { known(names.list(a.id)); if (columns.has(`${a.name} (there)`)) may(names.list(a.id), BESIDE); }
    const results = new Map((program.functions ?? []).map((f) => [f.id, f.result?.decl.id]));
    const walk = (x: unknown, result?: string): void => {
      if (Array.isArray(x)) { for (const y of x) walk(y, result); return; }
      if (!isNode(x)) return;
      if (x.mine) asked.set(x, names);
      if (x.kind === "declare") put(names.of((x.decl as Node).id as string), x.init);
      else if (x.kind === "assign") put(names.of(x.target as string), x.value);
      else if (x.kind === "store" || x.kind === "push") put(names.list(x.array as string), x.value, true);
      else if (x.kind === "return" && result) put(names.of(result), x.value);
      else if (x.kind === "declareArray") {
        const a = lists.get(x.array as string), init = (x.init ?? []) as unknown[], where = names.list(x.array as string);
        known(where);
        for (const v of x.fill ? [...init, x.fill] : init) put(where, v, true);
        if (!x.fill && a && !a.dynamic && !a.through && a.length > init.length) may(where, KEPT);
      } else if (x.kind === "unitLoop" && x.was) known(names.of((x.was as Node).id as string));
      else if (x.kind === undefined && Array.isArray(x.params) && Array.isArray(x.body)) {
        // (A call: of a function kept, or its body written out here.)
        for (const p of x.params as { decl?: { id: string }; init?: unknown }[]) if (p?.decl) { put(names.of(p.decl.id), p.init); walk(p.init, result); }
        const own = (x.result as { decl?: { id: string } } | undefined)?.decl?.id, of = typeof x.fn === "string" ? results.get(x.fn) : undefined;
        if (own && typeof x.fn === "string") { if (of) put(names.of(own), { kind: "var", id: of }); else may(names.of(own), KEPT); }
        walk(x.body, own);
        return;
      }
      for (const v of Object.values(x)) if (isNode(v)) walk(v, result);
    };
    for (const f of program.functions ?? []) walk(f.body, f.result?.decl.id);
    walk(program.body);
  }
  try { if (asked.size) settle(); } finally { for (const { program } of programs) forget([program.body, program.functions]); }
  return stayed;

  function settle() {
    const at = (where: string) => (stored.has(where) ? bits.get(where) ?? 0 : KEPT);
    const isThere = (x: Node, names: Names): boolean => x.kind === "element" && names.within(x.array as string, x.index as Node);
    const why = (x: Node, names: Names): number => {
      if (counts(x)) return 0;
      const said = noted(x), said0 = said === "given" ? 0 : said === "none" ? BESIDE : KEPT;
      const found = x.like ? why(x.like as Node, names)
        : x.kind === "const" ? (x.value === 0 ? said0 : x.value === -1 && said === "none" ? AWAY : 0)
        : x.kind === "var" ? at(names.of(x.id as string))
        : x.kind === "element" ? at(names.list(x.array as string)) | (isThere(x, names) ? 0 : PAST)
        : x.kind === "pop" ? at(names.list(x.array as string)) | PAST
        : x.kind === "ternary" ? why(x.whenTrue as Node, names) | (isThere(x.whenTrue as Node, names) && noted(x.whenFalse as Node) === "none" ? 0 : why(x.whenFalse as Node, names))
        : x.kind === "cast" ? why(x.expr as Node, names)
        : x.kind === "unitField" ? (x.field === "owner" && x.none ? 0 : said0)
        : x.kind === "call" ? at(names.of(((x.call as Node).result as { decl: { id: string } }).decl.id))
        // (Worked out from a number that may be nobody's, it may be his too, and what says so is not beside it any more.)
        : WORKED.has(x.kind as string) ? ((x.kind === "intrinsic" ? x.args as Node[] : x.kind === "unary" ? [x.expr as Node] : [x.left as Node, x.right as Node]).some((y) => why(y, names)) ? KEPT : 0)
        : OF_ITS_OWN.has(x.kind as string) ? 0 : KEPT;
      // (What was asked is this place, or the `there` beside this name: what a name was given from a place that is not there it has all the same.)
      const place = x.kind === "var" ? 0 : PAST;
      return said === "in" ? found & ~place : said === "set" ? found & ~(place | BESIDE) : said === "bare" && found & BESIDE ? (found & ~BESIDE) | KEPT : found;
    };
    for (let more = true; more;) {
      more = false;
      for (const [where, values] of stored) {
        const was = bits.get(where) ?? 0;
        let now = was;
        // (What a place that is not there gave is, once it is in a list, a cell that is there.)
        for (const { value, names, list } of values) { const w = why(value, names); now |= list && w & PAST ? (w & ~PAST) | KEPT : w; }
        if (now !== was) { bits.set(where, now); more = true; }
      }
    }
    for (const [c, names] of asked) {
      const found = why(c.left as Node, names) & (c.mine === "beside" ? KEPT | PAST : BESIDE | KEPT | PAST), self = c.right as Node;
      delete c.mine;
      if (!found) continue;
      stayed.push(c.at as At);
      if (self.kind === "const") { if (self.value === 0) c.right = { kind: "const", value: CURRENT_PLAYER }; continue; }
      // (For several players: the one the run is for, but for Player 1.)
      const same = { ...c };
      for (const k of Object.keys(c)) delete c[k];
      Object.assign(c, { kind: "and", items: [same, { kind: "compare", op: "!=", left: { ...self }, right: { kind: "const", value: 0 }, at: same.at, label: same.label }] });
    }
  }
}

function forget(x: unknown): void {
  if (!isNode(x)) return;
  if (!Array.isArray(x)) { delete x.noted; delete x.like; }
  for (const v of Array.isArray(x) ? x : Object.values(x)) forget(v);
}
