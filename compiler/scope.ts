import type * as TS from "typescript";
import type { ArrayDecl, FuncDecl, NumExpr, VarDecl } from "./ir";

/** What a declaration of the body is bound to while it is walked: a build-time value, a variable of the program, or a record of bindings. */
export type Binding =
  | { kind: "value"; value: unknown }
  | { kind: "var"; v: VarDecl }
  /** An array of the program: `let hp = [0, 0, 0]`, or a list known when the script was built that a program indexes with a variable. */
  | { kind: "array"; a: ArrayDecl }
  /** One cell of an array, where a variable could stand: a field of `waves[i]`, read and stored through the array. */
  | { kind: "cell"; a: ArrayDecl; index: NumExpr }
  /**
   * An array of records — `let waves = [{ count: 4, delay: 2 }]` — which is an array a field, all of one length and
   * growing together. `waves[i]` is a record of cells, so what is written through it is written into the array, as an
   * object of a TypeScript array is a reference.
   */
  | { kind: "records"; name: string; fields: Map<string, ArrayDecl>; cls?: TS.ClassDeclaration; shape?: RowShape; /** A list the script has: the row at an index, its fields read where the build keeps them. Nothing writes one. */ table?: (index: NumExpr) => Extract<Binding, { kind: "record" }>; rows?: readonly unknown[]; /** What a filter() kept, where a field of one is changed: which rows of the list it was made from, `table` giving the row itself. */ kept?: { of: Extract<Binding, { kind: "records" }>; places: ArrayDecl } }
  /** `const names: string[] = []`: an array of texts a program fills — an array of records with the one field `text`, which is what keeps each text's cells and owns its block. */
  | { kind: "texts"; name: string; rows: Extract<Binding, { kind: "records" }> }
  /** A unit kept as its three numbers, each somewhere a number can be: a field of a row (`squads[i].leader`), or of a row held in temporaries. */
  | { kind: "unitAt"; ptr: Place; epd: Place; uid: Place }
  /** A text kept in cell `index` of three arrays: a row's (`waves[i].name`). */
  | { kind: "textAt"; addr: ArrayDecl; block: ArrayDecl; chars: ArrayDecl; index: NumExpr }
  /** A text of a table the script has (`ITEMS[i].name`): `a` holds which of its `texts` each row has. */
  | { kind: "textOf"; a: ArrayDecl; index: NumExpr }
  /** `squads[i].members` before anything needs it as an array of units: a row of each of the three arrays of arrays that grow. */
  | { kind: "innerUnits"; name: string; ptr: Extract<Binding, { kind: "lists" }>; epd: Extract<Binding, { kind: "lists" }>; uid: Extract<Binding, { kind: "lists" }>; index: NumExpr }
  /** An array of units: three arrays of numbers — where each unit is, the same as an EPD, and its slot's uniqueness byte — moving together. */
  | { kind: "units"; name: string; ptr: ArrayDecl; epd: ArrayDecl; uid: ArrayDecl }
  /**
   * A table keyed by an id of the game — `Record<UnitType, number>`, `Map<Player, number>`, `Set<UnitType>` — which is an
   * array with a cell for every id there is. `values` is absent for a Set; `present` says which keys were set (absent for
   * a Record, whose every key reads its value or 0); `size` counts them. `as` is how the source reaches it.
   */
  | { kind: "keyed"; as: "record" | "map" | "set"; name: string; domain: number; key: string; values?: ArrayDecl; present?: ArrayDecl; size?: VarDecl; /** Keys that are texts of a union known when the script is built (`Map<"red" | "blue", number>`): each the cell at its place here. */ literals?: readonly string[] }
  /**
   * A `Map` or a `Set` over any number: the entries in the order they went in — `keys`, `values` (a Map's), `live` (false
   * once deleted) — and `slots`, the table a key is found through: a power of two of cells, each 0 or an entry's place
   * plus one. `used` counts the slots taken since the table was last made, `dead` the entries deleted and still there,
   * `walking` the loops going through it now. `fns` are its functions, made when first needed.
   */
  | { kind: "hash"; as: "map" | "set"; name: string; slots: ArrayDecl; keys: ArrayDecl; values?: ArrayDecl; live: ArrayDecl; size: VarDecl; mask: VarDecl; used: VarDecl; dead: VarDecl; walking: VarDecl; /** The keys are units of the game: each entry's unit, its three numbers, beside the one number it is found by. */ units?: { ptr: ArrayDecl; epd: ArrayDecl; uid: ArrayDecl }; fns: { find?: FuncDecl; place?: FuncDecl; grow?: FuncDecl; put?: FuncDecl; drop?: FuncDecl } }
  /**
   * An array of arrays whose shape is known when the script is built — `let grid = [[0, 0, 0], [0, 0, 0]]` — which is one
   * flat array: `dims` are its sizes from the outside in (the first is 0 when the outer array grows, by whole rows), and
   * `offset` is where this part of it starts, for the part of a deeper one that `cube[z]` is.
   */
  | { kind: "grid"; name: string; a: ArrayDecl; dims: number[]; offset: NumExpr | null }
  /**
   * `grid[y]` before anything needs it as an array: `length` cells of `a` from `offset`. Reading `grid[y][x]` goes straight
   * to the flat array; what wants an array (a loop, a method, a function it is handed to) makes it a window (`ArrayDecl.slice`).
   */
  | { kind: "row"; name: string; a: ArrayDecl; offset: NumExpr; length: number; /** Rows of different lengths, of a table the script has: how many of the `length` cells this one uses (the rest are 0). */ uses?: NumExpr; /** Of such a table: the place it is at, and the row at another. */ of?: { index: NumExpr; again: (index: NumExpr) => Extract<Binding, { kind: "row" }> } }
  /**
   * An array of arrays that grow — rows of different lengths, a row something pushes to: four arrays, a handle a row
   * (where the row's block is in the heap, the cells in use, its room, its size class). `of` is what the rows hold.
   */
  | { kind: "lists"; name: string; ptr: ArrayDecl; len: ArrayDecl; room: ArrayDecl; k: ArrayDecl; of: "number" | "boolean"; bits?: 8 | 16; unsigned?: boolean }
  /** `buckets[i]` before anything needs it as an array: the row at `index`, which becomes an `ArrayDecl.through` where it is used. */
  | { kind: "inner"; lists: Extract<Binding, { kind: "lists" }>; index: NumExpr }
  /**
   * `truth`: the record stands for something that may not be there (what `chatted()` found): the boolean that says whether it is.
   * `cls`: the record is an instance — `new Squad()` — and this is its class, known when the script is built, which is what a
   * method call, a getter, `instanceof` and an overridden method are settled by.
   */
  | { kind: "record"; fields: Map<string, Binding>; /** Of a row of a table: the fields a program cannot look up, and why. */ not?: ReadonlyMap<string, string>; truth?: VarDecl; cls?: TS.ClassDeclaration; /** An instance of a generic class: what each of its type parameters is (`new Signal<number>()`). */ typeArgs?: TypeArgs; /** A reference (B9): the row of the object table it is, and the classes it may be an instance of — what a method called on it asks among. */ ref?: { place: NumExpr; classes: readonly TS.ClassDeclaration[] } }
  /** A function known when the script is built (TrigScript 4, B3): a call of it is a call of its body, inlined or called as any function is. */
  | { kind: "fn"; fn: FnValue }
  /** `number | undefined`, `boolean | undefined` (B9): the value, a variable or a cell, and beside it whether there is one. */
  | { kind: "maybe"; value: Binding; there: Binding; /** Of a parameter nothing asks about: its value may be read as it is. */ plain?: true };

/**
 * A function as a value: where it is written, and the scope it closes over — what the names in its body are bound to
 * where it was written. `body` is the file's walk the function belongs to (`structured.ts#Body`), typed loosely here.
 */
export interface FnValue {
  decl: TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression;
  parameters: readonly TS.ParameterDeclaration[];
  body: TS.Block | TS.Expression;
  closure: Scope | null;
  target: unknown;
  name?: string;
}

/** What each type parameter of a generic class or function stands for, in one instance or one call. */
export type TypeArgs = Map<TS.Symbol, TS.Type>;

/** What `this` is bound under in the scope of a method's body: no declaration of the source stands for it. */
export const THIS = { kind: -1 } as unknown as TS.Node;

/** Where one number is kept: a cell of an array, or a variable. */
export type Place = { a: ArrayDecl; index: NumExpr } | { v: VarDecl };

/**
 * What a row of an array of records holds, by field, when it is more than numbers and booleans. Every field is one or
 * more plain arrays of the binding's `fields` — *columns*, which is what lets a push, a pop, a sort move a row as a
 * whole without knowing what is in it. A column's key is the path to it, its parts joined by a space, which no field's
 * name can hold: `hp`, `leader ptr`, `seen block`, `name addr`, `pos x`, `members epd length`.
 */
export type RowShape = Map<string, RowField>;
export type RowField =
  | { kind: "number" | "boolean"; width: { bits?: 8 | 16; unsigned?: boolean } }
  /** A unit: `ptr`, `epd`, `uid`. */
  | { kind: "unit" }
  /** An array that grows, its handle the row's: `block`, `length`, `room`, `size`. The row owns the block. */
  | { kind: "list"; of: "number" | "boolean"; width: { bits?: 8 | 16; unsigned?: boolean } }
  /** An array of units that grows: a handle for each of a unit's three numbers. */
  | { kind: "squad" }
  /** A text: `addr`, `block`, `chars` — where it is, the block of the heap it owns (0 for one of the map's table), its length. The row owns the block. */
  | { kind: "text"; /** `note?: string`: a row always has one, a record of its own may have none. */ none?: true }
  /** A record, or an instance, inside the row: its fields' columns under its name. */
  | { kind: "record"; shape: RowShape; cls?: TS.ClassDeclaration; /** An instance of a generic class: what its type parameters are. */ typeArgs?: TypeArgs }
  /** A number or a boolean that may be undefined (B9): its column, and `there`, whether it holds one. */
  | { kind: "maybe"; of: "number" | "boolean"; width: { bits?: 8 | 16; unsigned?: boolean } };

/** The parts of a unit, and of an array's handle, in the order their columns are kept. */
export const UNIT_PARTS = ["ptr", "epd", "uid"] as const;
export const HANDLE_PARTS = ["block", "length", "room", "size"] as const;
export const TEXT_PARTS = ["addr", "block", "chars"] as const;

let scopes = 0;

export class Scope {
  private readonly map = new Map<TS.Node, Binding>();
  readonly parent: Scope | null;
  /** In the order scopes were made: one made after another began is inside what that one's walk made. */
  readonly serial = ++scopes;
  /**
   * Told of every name found outside the scope it was looked up in (B3): a function kept as a value is walked with one
   * watching, which is how a variable it may not keep is found.
   */
  static watch: ((b: Binding, found: Scope, decl: TS.Node) => void) | null = null;
  /**
   * Closures over locals (TrigScript 4): a variable a kept function uses is kept in an environment on the heap, not a
   * variable. `boxer` is told of every binding and may give another in its place (the variable's cell of the
   * environment); `resolver` is told of every one found outside the scope it was looked up in and may give the same
   * cell reached from there (through the environment a kept function was handed); `created` is told of every new scope.
   */
  static boxer: ((scope: Scope, decl: TS.Node, b: Binding) => Binding | undefined) | null = null;
  static resolver: ((b: Binding, found: Scope, from: Scope) => Binding) | null = null;
  static created: ((scope: Scope) => void) | null = null;
  constructor(parent: Scope | null) { this.parent = parent; Scope.created?.(this); }
  bind(decl: TS.Node, b: Binding) { this.map.set(decl, Scope.boxer?.(this, decl, b) ?? b); }
  lookup(decl: TS.Node): Binding | undefined {
    for (let s: Scope | null = this; s; s = s.parent) {
      const b = s.map.get(decl);
      if (b) {
        if (s === this) return b;
        Scope.watch?.(b, s, decl);
        return Scope.resolver ? Scope.resolver(b, s, this) : b;
      }
    }
    return undefined;
  }
  /** How many names it has, and only the first `n` of them again: what a walk that is taken back bound. */
  get size(): number { return this.map.size; }
  cut(n: number) { for (const k of [...this.map.keys()].slice(n)) this.map.delete(k); }
  /** Every binding of this scope itself, not its parents'. */
  own(): IterableIterator<Binding> { return this.map.values(); }
}
