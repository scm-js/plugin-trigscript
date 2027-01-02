/**
 * `select()` in a map of our own, and what this computer has selected after it.
 *
 * The game keeps what the player has selected in twelve slots (0x6284B8), and marks each unit in them with its place. When one of those
 * units dies, is removed or given away or goes into a transport, the game takes out the slot at its place and moves up the rest: with
 * slots a map has written over, the wrong unit, or past the end, where the game breaks. Marks come off only when the game itself writes
 * a new selection over the slots a marked unit is in, and no map can read or write them in Remastered. So a `select()` must leave the
 * units the player selected in their slots, each at its place, while the panel and the orders go to the chosen ones:
 *
 * 1. At the end of the frame (`after`) the slots get the chosen units and the panel's flag (0x59723C) is set. When the screen is drawn
 *    the game makes the panel's copy of the slots (0x597208), its count and the unit whose commands it shows. It has to do this itself:
 *    Remastered takes the copy from a map, and not the other two.
 * 2. At the start of the next frame (`before`) the player's own units are written back. The panel is left as it was drawn.
 *
 * From then on the slots are not the selection. `local.selected`, `local.selectionCount` and the Select commands the map sends go by the
 * list kept here (`VIEW`), until the player selects again: the panel's copy is then another than the one last seen (`SEEN`).
 *
 * All of it is this computer's alone, a cell or a list each; the only thing that reaches the others is the Select command.
 */
import type { ArrayDecl, At, BoolExpr, NumExpr, Stmt } from "../ir";

/**
 * The cells below are a list's, each read where it is used: several programs' runs write them, and a run keeps what it last gave a
 * variable of its own (`shared.ts`).
 */
export const SELECTION_CELLS = "@unit.sel.cells";
/** Where the selection's part of a map is: 0 the player's own selection, slots and panel; 1 a `select()`'s, the slots the player's (`OWN`); 2 the chosen ones in the slots, for the panel to take. */
const STATE = 0;
/** 1 when the panel has to be shown `VIEW`; 2 from a `select()` to the end of its frame, while the first slots have the chosen units. */
const WANT = 1;
/** 1 when a Select of what is selected has to go out; 2 when it has to again, once the panel has its copy. */
export const SELECT_DUE = 2;
/**
 * How far the slots can be trusted: 0, every unit in them has a mark with its place; 1, one may have another place, or no mark: after a
 * click or a loss at an odd moment, until the player's next click; 2, they are the chosen units, none of them marked, or all of them
 * and rightly: a click on the very same units is not to be seen.
 */
const ODD = 3;
/** How many units are in `VIEW`, and in `OWN`. */
const N = 4, M = 5;
/** The chosen units (EPDs, 0 after the last) and their uniqueness bytes; what the slots must hold; the panel's copy as last seen (addresses, 0 after the last); a list in the making. */
const VIEW = "@unit.sel.view", KEPT = "@unit.sel.kept", OWN = "@unit.sel.own", SEEN = "@unit.sel.seen", NEXT = "@unit.sel.next";
const SLOTS = 12;
const AT0: At = { file: "", line: 0, column: 0 };
/** An id of the selection's: the map's, one of each however many programs and runs use it. */
export const isSelectionGlobal = (id: string): boolean => id.startsWith("@unit.sel.");

const epd = (address: number): number => (address - 0x58a364) / 4;
const DEATHS = 0x58a364, POINTER = 0xfffffffc, UNIT_TABLE = epd(0x59cca8), UNIT_DWORDS = 336 / 4, UNIT_MOST = UNIT_TABLE + UNIT_DWORDS * 1700, UNITS_OVER_4 = 0x59cca8 / 4;
const SELECTION = epd(0x6284b8), SHOWN = epd(0x597208), PANEL = epd(0x59723c);
const QUEUE = epd(0x654880), QUEUED = epd(0x654aa0), QUEUE_MOST = epd(0x57f0d8), SELECT_COMMAND = 0x09, KEEP_ALIVE = 0x05;
const SPRITE = 0x0c >> 2, POSITION = 0x28 >> 2, ORDER = 0x4c >> 2, TARGET = 0x5c >> 2, UID = 0xa4 >> 2, STATUS = 0xdc >> 2, TIMER = 0x110 >> 2;
/** In a transport or a bunker. */
const INSIDE = 0x60;
const DIE = 0x00, ENTER_TRANSPORT = 0x5c;
/** Orders at whose end the game takes the unit, or its partner, out of the selection: the Archons' merges, and a Queen in a Command Center. */
const MERGES = [0x69, 0xb7, 0x1d];
/** How near a transport a unit may be that enters it in the next frame, from centre to centre, in pixels: both sizes and a step, with room to spare. */
const NEAR = 128;

/** What `unitValues` writes statements with. */
export interface Pieces {
  k(value: number): NumExpr;
  V(id: string): NumExpr;
  bin(op: "+" | "-" | "*" | "&" | "|" | ">>>", a: NumExpr, b: NumExpr): NumExpr;
  cmp(op: "==" | "!=" | "<" | "<=" | ">" | ">=", a: NumExpr, b: NumExpr): BoolExpr;
  all(items: BoolExpr[]): BoolExpr;
  any(items: BoolExpr[]): BoolExpr;
  ranged(e: NumExpr, lo: number, hi: number): NumExpr;
  dec(id: string, init: NumExpr, top?: number): Stmt;
  set(id: string, value: NumExpr): Stmt;
  when(cond: BoolExpr, then: Stmt[], otherwise?: Stmt[]): Stmt[];
  brk(): Stmt;
  peek(at: NumExpr, mask?: number, shift?: number): NumExpr;
  poke(at: NumExpr, value: NumExpr, mask?: number): Stmt;
  through(at: NumExpr, inner: (here: (mask?: number, shift?: number) => NumExpr) => Stmt[]): Stmt[];
  store(array: string, index: NumExpr, value: NumExpr): Stmt;
  element(array: string, index: NumExpr): NumExpr;
  routine(name: string, given: [NumExpr, number | undefined][], body: (params: NumExpr[]) => Stmt[], into?: string): Stmt[];
  fresh(what: string): string;
  alive(e: NumExpr, kept: NumExpr): BoolExpr;
  at(): { at: At; label: string };
}

export interface Selection {
  /** `select()`, for the player whose computer this is: the units (EPD, uniqueness byte), each with the test of whether it is there. */
  choose(units: { e: NumExpr; kept: NumExpr; there: BoolExpr }[]): Stmt[];
  /** The unit in a place of the selection (0: none) into a variable of its own, which it names. */
  selected(place: number, pre: Stmt[]): string;
  /** How many units are selected, likewise. */
  count(pre: Stmt[]): string;
  /** `clicks`: whether the player may have clicked since the end of the frame before was looked at. */
  before(clicks: boolean): Stmt[];
  after(): Stmt[];
  arrays(): ArrayDecl[];
}

export function selection(p: Pieces): Selection {
  const { k, V, bin, cmp, all, any, ranged, dec, set, when, brk, peek, poke, through, store, element, routine, fresh, at } = p;
  const cell = (which: number, top: number): NumExpr => ranged(element(SELECTION_CELLS, k(which)), 0, top);
  const keep = (which: number, value: NumExpr): Stmt => store(SELECTION_CELLS, k(which), value);
  const state = cell(STATE, 2), want = cell(WANT, 2), due = cell(SELECT_DUE, 2), odd = cell(ODD, 2), n = cell(N, SLOTS), m = cell(M, SLOTS);
  const give = (value: NumExpr): Stmt => ({ kind: "return", value, ...at() } as Stmt);
  const unit = (e: NumExpr): NumExpr => ranged(e, 0, UNIT_MOST);
  const item = (list: string, i: NumExpr): NumExpr => unit(element(list, i));
  const told = (): BoolExpr => cmp("==", peek(k(PANEL), 0xff), k(0));
  /** A loop over the places from `from` on, until one breaks out of it. */
  const places = (body: (i: NumExpr) => Stmt[], most: NumExpr = k(SLOTS), from: NumExpr = k(0)): Stmt[] => {
    const i = fresh("i"), v = ranged(V(i), 0, SLOTS);
    return [dec(i, from, SLOTS), { kind: "for", cond: cmp("<", v, most), update: [set(i, bin("+", V(i), k(1)))], body: body(v), ...at() } as Stmt];
  };
  /** The unit a place of the slots or of the panel's copy has (`from`: which), as an EPD; 0 for none. */
  const unitAt = (from: NumExpr, i: NumExpr, into: string): Stmt[] => routine("sel.at", [[bin("+", from, i), undefined]], ([place]) => {
    const e = fresh("e");
    return [
      dec(e, k(0), 0x3fffffff), ...through(place, (h) => [set(e, h(POINTER, 2))]),
      ...when(cmp(">=", V(e), k(UNITS_OVER_4)), [set(e, bin("-", V(e), k(DEATHS / 4)))], [set(e, k(0))]), give(V(e)),
    ];
  }, into);
  /** The address of the unit in a place of a list of ours, 0 for none. */
  const addressIn = (list: string, i: NumExpr, into: string): Stmt[] => [dec(into, item(list, i)), ...when(cmp(">=", V(into), k(1)), [set(into, bin("+", bin("*", unit(V(into)), k(4)), k(DEATHS)))])];
  /** Where the game has the player's own selection now: the panel's copy, or the slots while the copy is still to be made. (In Remastered a slot written 0 goes on reading 0, whatever the player selects, and the copy is made in the click itself.) */
  const source = (id: string): Stmt[] => [dec(id, k(SHOWN), 0x3fffffff), ...when(told(), [], [set(id, k(SELECTION))])];
  const fill = (list: string): Stmt[] => places((i) => { const a = fresh("a"); return [...addressIn(list, i, a), poke(bin("+", k(SELECTION), i), V(a))]; });
  /** The slots as they must be: the player's own units each at its place. Where there are none the chosen ones: with empty slots the game would take a spell or a building to place off his mouse. */
  const put = (): Stmt[] => routine("sel.put", [], () => [
    ...when(cmp("==", m, k(0)), [keep(M, n), keep(ODD, k(2)), ...places((i) => [store(OWN, i, item(VIEW, i))])]),
    ...fill(OWN),
  ]);
  /** The panel has nothing to be told, and its copy is as it was seen now. */
  const seen = (): Stmt[] => routine("sel.seen", [], () => [
    poke(k(PANEL), k(0), 0xff),
    ...places((i) => { const a = fresh("a"); return [dec(a, k(0)), ...through(bin("+", k(SHOWN), i), (h) => [set(a, h())]), store(SEEN, i, V(a)), ...when(cmp("==", V(a), k(0)), [brk()])]; }),
  ]);
  /** 1 for a unit in a transport, or one that is dead and taken out by the game; else 0. (One that is to die in the next frame is still the game's to take out, by its place.) */
  const lost = (e: NumExpr, into: string): Stmt[] => routine("sel.lost", [[e, UNIT_MOST]], ([u]) => {
    const r = fresh("r"), at_ = (off: number, mask?: number) => peek(bin("+", u, k(off)), mask);
    return [
      dec(r, k(0), 1),
      ...when(any([cmp("==", at_(SPRITE), k(0)), cmp(">=", at_(STATUS, INSIDE), k(1)), all([cmp("==", at_(ORDER, 0xff00), k(0)), cmp(">=", at_(ORDER, 0xff0000), k(0x10000))])]), [set(r, k(1))]),
      give(V(r)),
    ];
  }, into);

  /**
   * The slots or the panel's copy are not what they were left as: the player selected something, or the game took a unit of his out.
   * `clicks`: 0 at the end of a frame, when only the map's own triggers have run.
   *
   * After a click the game has cleared every mark that was in the slots, and the selection is the player's again. Where it came while the
   * chosen units were in the slots, his older units still have theirs: what he clicked is then held as a `select()` is, with the older
   * ones after it in the slots, until the next click. After a unit was taken out the chosen ones go back to the panel.
   *
   * The slots are never fewer than the highest place a mark may have: so a unit taken out by an old place is at worst another one, and
   * the one that is gone is left out here.
   */
  const changed = (from: NumExpr, clicks: NumExpr): Stmt[] => routine("sel.changed", [[from, 0x3fffffff], [clicks, 1]], ([src, may]) => {
    const first = fresh("first"), gone = fresh("gone"), known = fresh("known"), L = fresh("len"), l = ranged(V(L), 0, SLOTS);
    const add = (e: NumExpr): Stmt[] => [store(NEXT, l, e), set(L, bin("+", V(L), k(1)))];
    return [
      ...unitAt(src, k(0), first), dec(gone, k(0), 1), dec(known, k(0), 1),
      ...when(any([cmp("==", want, k(2)), cmp("==", state, k(2))]), [keep(ODD, k(1))]),
      ...places((i) => { const s = fresh("s"), o = fresh("o"); return [dec(o, item(OWN, i), UNIT_MOST), ...when(cmp("==", V(o), V(first)), [set(known, k(1))], [...lost(unit(V(o)), s), ...when(cmp("==", V(s), k(1)), [set(gone, k(1))])])]; }, m),
      ...places((i) => when(cmp("==", item(VIEW, i), V(first)), [set(known, k(1))]), n),
      // (Nobody clicks a dead unit: it is there for another that was taken out.)
      ...(() => { const s = fresh("s"); return when(cmp(">=", V(first), k(1)), [...lost(unit(V(first)), s), ...when(cmp("==", V(s), k(1)), [set(gone, k(1)), set(known, k(1))])]); })(),
      keep(SELECT_DUE, k(1)),
      ...when(all([cmp(">=", may, k(1)), cmp(">=", V(first), k(1)), any([cmp("==", V(gone), k(0)), cmp("==", V(known), k(0))])]), [
        keep(WANT, k(0)),
        ...when(any([cmp("==", state, k(1)), cmp("==", m, k(0))]), [keep(STATE, k(0)), keep(ODD, k(0)), { kind: "return", ...at() } as Stmt]),
        keep(N, k(0)),
        ...places((i) => {
          const e = fresh("e"), u = fresh("u");
          return [...unitAt(src, i, e), store(VIEW, i, V(e)), ...when(cmp(">=", V(e), k(1)), [dec(u, k(0), 255), ...through(bin("+", V(e), k(UID)), (h) => [set(u, h(0xff00, 8))]), store(KEPT, i, V(u)), keep(N, bin("+", n, k(1)))])];
        }),
      ], [keep(WANT, k(1))]),
      dec(L, k(0), SLOTS),
      ...places((i) => {
        const e = fresh("e"), s = fresh("s");
        return [...unitAt(src, i, e), ...when(cmp("==", V(e), k(0)), [brk()]), ...lost(unit(V(e)), s), ...when(cmp("==", V(s), k(1)), when(cmp("==", odd, k(0)), [keep(ODD, k(1))]), add(V(e)))];
      }),
      // (Where the slots were right, and none that is gone is still in them, whoever is missing was taken out as he should be.)
      ...when(cmp("==", odd, k(1)), [
        ...places((i) => {
          const o = fresh("o"), has = fresh("has");
          return [
            dec(o, item(OWN, i), UNIT_MOST), ...lost(unit(V(o)), has),
            ...places((j) => when(cmp("==", item(NEXT, j), V(o)), [set(has, k(1))]), l),
            ...when(all([cmp("==", V(has), k(0)), cmp("<", l, k(SLOTS))]), add(V(o))),
          ];
        }, m),
        ...when(cmp(">=", l, k(1)), [{ kind: "while", cond: cmp("<", l, m), body: add(element(NEXT, k(0))), ...at() } as Stmt]),
      ]),
      keep(M, V(L)),
      ...places((i) => [store(OWN, i, k(0)), ...when(cmp("<", i, l), [store(OWN, i, element(NEXT, i))])]),
      ...put(), ...seen(), keep(STATE, k(1)),
    ];
  });
  /** Whether the addresses at `from` are the ones in `SEEN`. */
  const same = (from: NumExpr, into: string): Stmt[] => routine("sel.same", [[from, 0x3fffffff]], ([src]) => {
    const r = fresh("r");
    return [
      dec(r, k(1), 1),
      ...places((i) => { const a = fresh("a"); return [dec(a, element(SEEN, i)), ...through(bin("+", src, i), (h) => when(cmp("!=", h(), V(a)), [set(r, k(0))])), ...when(any([cmp("==", V(r), k(0)), cmp("==", V(a), k(0))]), [brk()])]; }),
      give(V(r)),
    ];
  }, into);
  /** The chosen units that are gone leave the list, and the ones after them move up. */
  const drop = (): Stmt[] => routine("sel.drop", [], () => {
    const J = fresh("j"), j = ranged(V(J), 0, SLOTS);
    return [
      dec(J, k(0), SLOTS),
      ...places((i) => {
        const e = fresh("e"), u = fresh("u");
        return [dec(e, item(VIEW, i), UNIT_MOST), dec(u, element(KEPT, i), 255), ...when(p.alive(unit(V(e)), ranged(V(u), 0, 255)), [...when(cmp("<", j, i), [store(VIEW, j, V(e)), store(KEPT, j, V(u))]), set(J, bin("+", V(J), k(1)))],
          // (Another unit has its place already: the slots, where they are the chosen units', are made anew from those left.)
          when(all([cmp("==", odd, k(2)), cmp("!=", peek(bin("+", unit(V(e)), k(UID)), 0xff00, 8), ranged(V(u), 0, 255))]), [keep(M, k(0))]))];
      }, n),
      ...when(cmp("<", j, n), [keep(WANT, k(1)), ...places((i) => [store(VIEW, i, k(0))], n, j), keep(N, V(J))]),
    ];
  });

  const before = (clicks: boolean): Stmt[] => when(cmp(">=", state, k(1)), routine("sel.before", [[k(clicks ? 1 : 0), 1]], ([may]) => {
    const src = fresh("src"), is = fresh("same");
    return [
      ...source(src), ...same(V(src), is),
      ...when(cmp("==", V(is), k(0)), changed(V(src), may), when(cmp("==", state, k(2)), [
        // (Not drawn yet: shown once more at the end of this frame.)
        ...when(told(), [], [keep(WANT, k(1))]),
        ...put(), ...seen(), keep(STATE, k(1)),
      ])),
      ...drop(),
    ];
  }));

  /** Whether one of the player's own units is about to be taken out: then the slots stay his for now. */
  const leaving = (into: string): Stmt[] => routine("sel.leaving", [], () => {
    const r = fresh("r");
    return [dec(r, k(0), 1), ...places((i) => {
      const o = fresh("o"), order = fresh("order"), to = fresh("to"), u = unit(V(o));
      const apart = (mask: number, shift: number): Stmt[] => {
        const a = fresh("a"), b = fresh("b");
        return [dec(a, k(0)), dec(b, k(0)), ...through(bin("+", u, k(POSITION)), (h) => [set(a, h(mask, shift))]), ...through(bin("+", unit(V(to)), k(POSITION)), (h) => [set(b, h(mask, shift))]),
          ...when(cmp(">", bin("-", bin("+", V(a), k(NEAR)), V(b)), k(2 * NEAR)), [set(to, k(0))])];
      };
      return [
        dec(o, item(OWN, i), UNIT_MOST), dec(order, k(0), 255), ...through(bin("+", u, k(ORDER)), (h) => [set(order, h(0xff00, 8))]),
        ...when(any([...[DIE, ...MERGES].map((x) => cmp("==", V(order), k(x))), all([cmp(">=", peek(bin("+", u, k(TIMER)), 0xffff), k(1)), cmp("<=", peek(bin("+", u, k(TIMER)), 0xffff), k(2))])]), [set(r, k(1))]),
        ...when(cmp("==", V(order), k(ENTER_TRANSPORT)), [
          ...unitAt(bin("+", u, k(TARGET)), k(0), to),
          ...when(cmp(">=", V(to), k(1)), [...apart(0xffff, 0), ...when(cmp(">=", V(to), k(1)), apart(0xffff0000, 16)), ...when(cmp(">=", V(to), k(1)), [set(r, k(1))])]),
        ]),
      ];
    }, m), give(V(r))];
  }, into);

  const show = (): Stmt[] => routine("sel.show", [], () => {
    const is = fresh("same"), wait = fresh("wait");
    return [
      dec(is, k(1), 1), ...places((i) => { const a = fresh("a"); return [...addressIn(VIEW, i, a), ...when(cmp("!=", V(a), element(SEEN, i)), [set(is, k(0)), brk()]), ...when(cmp("==", V(a), k(0)), [brk()])]; }),
      ...when(cmp("==", V(is), k(1)), [keep(WANT, k(0)), ...put()], [
        ...leaving(wait),
        ...when(cmp("==", V(wait), k(1)), [...put(), keep(WANT, k(1))], [
          ...fill(VIEW), ...places((i) => { const a = fresh("a"); return [...addressIn(VIEW, i, a), store(SEEN, i, V(a))]; }), poke(k(PANEL), k(1), 0xff), keep(WANT, k(0)), keep(STATE, k(2)),
          ...when(all([cmp("==", n, k(0)), cmp("==", m, k(0))]), [keep(STATE, k(0))]),
        ]),
      ]),
    ];
  });
  /** A Select of what is selected: the command, the count, and each unit's tag (its place in the table + 1, its uniqueness byte 11 bits up), brought to whole dwords with KeepAlives. */
  const send = (): Stmt[] => routine("sel.send", [], () => {
    const L = fresh("len"), W = fresh("w"), Q = fresh("q"), high = fresh("high"), C = fresh("c"), src = fresh("src"), r = fresh("r"), again = fresh("again");
    const pads = (from: number) => poke(V(Q), k((0x01010101 * KEEP_ALIVE * 2 ** (8 * from)) >>> 0), (0xffffffff * 2 ** (8 * from)) >>> 0);
    return [
      dec(L, peek(k(QUEUED)), 0x7fffffff),
      ...when(cmp("<", peek(k(QUEUE_MOST)), ranged(bin("+", V(L), k(32)), 0, 0x7fffffff)), [{ kind: "return", ...at() } as Stmt]),
      dec(Q, bin("+", k(QUEUE), bin(">>>", V(L), k(2))), 0x3fffffff), dec(r, bin("&", V(L), k(3)), 3),
      ...[1, 2, 3].flatMap((from) => when(cmp("==", V(r), k(from)), [pads(from)])), ...when(cmp(">=", V(r), k(1)), [set(Q, bin("+", V(Q), k(1)))]),
      dec(W, V(Q), 0x3fffffff), dec(high, k(1), 1), dec(C, k(0), SLOTS), ...source(src),
      ...places((i) => {
        const e = fresh("e"), tag = fresh("tag"), u = fresh("u"), place = fresh("place");
        return [
          dec(e, k(0), UNIT_MOST), ...when(cmp(">=", state, k(1)), [set(e, item(VIEW, i))], (() => { const t = fresh("t"); return [...unitAt(V(src), i, t), set(e, V(t))]; })()),
          ...when(cmp("==", V(e), k(0)), [brk()]),
          dec(u, k(0), 0xffff), ...through(bin("+", V(e), k(UID)), (h) => [set(u, h(0xff00))]),
          dec(place, { kind: "binary", op: "/", left: bin("-", unit(V(e)), k(UNIT_TABLE)), right: k(UNIT_DWORDS), unsigned: true, ...at() } as NumExpr, 1699),
          dec(tag, bin("+", bin("+", V(place), k(1)), bin("*", V(u), k(8))), 0xffff),
          ...when(cmp("==", V(high), k(1)), [poke(V(Q), bin("*", V(tag), k(0x10000)), 0xffff0000), set(Q, bin("+", V(Q), k(1))), set(high, k(0))], [poke(V(Q), V(tag), 0xffff), set(high, k(1))]),
          set(C, bin("+", V(C), k(1))),
        ];
      }),
      ...when(cmp("==", V(high), k(1)), [pads(2), set(Q, bin("+", V(Q), k(1)))]),
      poke(V(W), bin("+", bin("*", ranged(V(C), 0, SLOTS), k(0x100)), k(SELECT_COMMAND)), 0xffff),
      poke(k(QUEUED), bin("*", bin("-", V(Q), k(QUEUE)), k(4))),
      // (What a click before the screen was drawn has selected is not all to be read yet in a slot this map wrote 0 to: once more then.)
      dec(again, k(0), 2), ...when(all([cmp("==", due, k(1)), cmp("==", state, k(0))]), when(told(), [], [set(again, k(2))])), keep(SELECT_DUE, V(again)),
    ];
  });
  const after = (): Stmt[] => [
    ...when(cmp(">=", state, k(1)), routine("sel.after", [], () => {
      const src = fresh("src"), is = fresh("same"), dead = fresh("dead");
      return [
        // (A trigger of this frame's may have taken one of the player's units out, or a chosen one.)
        ...when(cmp("==", state, k(1)), [...source(src), ...same(V(src), is), ...when(cmp("==", V(is), k(0)), changed(V(src), k(0)))]),
        // (One without a mark is not taken out by the game.)
        ...when(all([cmp(">=", odd, k(1)), cmp("==", state, k(1))]), [
          dec(dead, k(0), 1), ...places((i) => { const l = fresh("l"); return [...lost(item(OWN, i), l), ...when(cmp("==", V(l), k(1)), [set(dead, k(1))])]; }, m),
          ...when(cmp("==", V(dead), k(1)), changed(k(SELECTION), k(0))),
        ]),
        ...when(cmp(">=", state, k(1)), drop()), ...when(all([cmp(">=", want, k(1)), cmp("==", state, k(1))]), show()),
      ];
    })),
    ...when(any([cmp("==", due, k(1)), all([cmp("==", due, k(2)), told()])]), send()),
  ];

  const choose: Selection["choose"] = (units) => {
    const any_ = fresh("any");
    const begin = () => routine("sel.begin", [], () => [
      ...when(cmp("!=", state, k(1)), [
        ...when(cmp("==", state, k(0)), (() => {
          const src = fresh("src");
          return [...source(src), keep(M, k(0)), keep(ODD, k(0)), ...places((i) => { const e = fresh("e"); return [...unitAt(V(src), i, e), store(OWN, i, V(e)), ...when(cmp(">=", V(e), k(1)), [keep(M, bin("+", m, k(1)))])]; })];
        })()),
        ...seen(), keep(STATE, k(1)),
      ]),
      keep(N, k(0)),
    ]);
    // (The slots from the first on get the chosen units at once, for a script that reads their addresses there. The player's own after
    // them stay, so that there are never fewer than he has; the end of the frame puts all of it right.)
    const add = (e: NumExpr, kept: NumExpr) => routine("sel.add", [[e, UNIT_MOST], [kept, 255]], ([u, uid]) => [
      store(VIEW, n, u), store(KEPT, n, uid), poke(bin("+", k(SELECTION), n), bin("+", bin("*", u, k(4)), k(DEATHS))), keep(N, bin("+", n, k(1))),
    ]);
    return [
      dec(any_, k(0), 1),
      ...units.flatMap((u) => when(u.there, [...when(cmp("==", V(any_), k(0)), [set(any_, k(1)), ...begin()]), ...add(u.e, u.kept)])),
      ...when(cmp("==", V(any_), k(1)), [...places((i) => [store(VIEW, i, k(0))], k(SLOTS), n), keep(WANT, k(2)), keep(SELECT_DUE, k(1))]),
    ];
  };
  const selected: Selection["selected"] = (place, pre) => {
    const e = fresh("sel");
    pre.push(...routine("sel.selected", [[k(place), SLOTS - 1]], ([i]) => {
      const src = fresh("src"), r = fresh("r");
      return [...when(cmp(">=", state, k(1)), [give(item(VIEW, i))]), ...source(src), ...unitAt(V(src), i, r), give(V(r))];
    }, e));
    return e;
  };
  const count: Selection["count"] = (pre) => {
    const c = fresh("count");
    pre.push(...routine("sel.count", [], () => {
      const src = fresh("src"), C = fresh("c");
      return [...when(cmp(">=", state, k(1)), [give(n)]), dec(C, k(0), SLOTS), ...source(src), ...places((i) => { const e = fresh("e"); return [...unitAt(V(src), i, e), ...when(cmp("==", V(e), k(0)), [brk()]), set(C, bin("+", V(C), k(1)))]; }), give(V(C))];
    }, c));
    return c;
  };
  const arrays = (): ArrayDecl[] => [SELECTION_CELLS, VIEW, KEPT, OWN, SEEN, NEXT].map((id) => ({ id, name: "(selected)", kind: "number", length: SLOTS, shared: true, at: AT0 }));
  return { choose, selected, count, before, after, arrays };
}
