/**
 * What inside `program(() => { … })` runs when the script is built, and what runs in
 * the game. The body is real TypeScript, but its `let` variables live in the game's
 * memory and its `if`s are trigger conditions, so it cannot simply run. Instead:
 *
 * - A *game binding* is a `let` / `var` of the body, a parameter, a function declared in
 *   it, or a `const` whose value needs one of those. Everything else an expression can
 *   name — the script's other files, the library, a `const` of the body computed from
 *   build-time values alone — is known at build time.
 * - A *hoisted expression* is a maximal subexpression that mentions no game binding (and
 *   is not `random()`, which the game answers). The transformer emits, in the arrow's
 *   place, a function returning one thunk per hoisted expression; the structured
 *   compiler calls a thunk when its walk reaches the expression, so an expression in a
 *   branch the compiler prunes (`if (false) …`) never runs, and one that throws is
 *   reported at its own position. The value — a number, a condition, an action — then
 *   stands where the expression stood. `&&`, `||`, `!`, assignments and `++` are never
 *   hoisted whole, so `bring(…) && !alarm` decomposes into a hoisted condition and a
 *   game switch.
 * - A `const` of the body whose initialiser is hoistable is a build-time constant. It is
 *   emitted as a memoised thunk too (`__c[i]`), and every reference to it in a hoisted
 *   expression or another constant's initialiser becomes a call, so a constant is
 *   computed the first time something needs it — or when the walk reaches its
 *   declaration — and one inside a pruned branch never is.
 *
 * `planProgram` works out the sets and numbers the hoisted expressions in one
 * traversal, for a `program()` body and for the arrow of a `game()` function alike
 * (whose parameters are game bindings); `hoistedFunction` turns the plan into the arrow
 * the transformer emits, and the structured compiler walks the same body against the
 * same plan.
 */
import type * as TS from "typescript";
import { DECLARATIONS_FILE } from "./declarations";
import { MODULE_NAME } from "./api";
import { INPUT_CALL_NAMES, READ_ARITY, READER_NAMES, UNIT_CALL_NAMES } from "./runtime";
import { Reads } from "./reads";

export interface PlanError { node: TS.Node; message: string }

/** What the hoisted function does, in order; blocks keep `const` scoping as written. */
export type PlanItem =
  | { kind: "const"; decl: TS.VariableDeclaration }
  | { kind: "hoist"; index: number; expr: TS.Expression }
  | { kind: "block"; items: PlanItem[] }
  /** A declaration the build-time parts after it name, made where it stands: an `enum` of the body. */
  | { kind: "statement"; node: TS.Statement };

export interface ProgramPlan {
  /** The program's or the game function's arrow; unset for a class's plan (`planClass`). */
  arrow?: TS.ArrowFunction | TS.FunctionExpression;
  /** What the plan covers: the arrow's body, or the class. */
  root: TS.Node;
  body: TS.Block;
  /** A `game()` function with an expression body (`game((a: number) => a + 1)`): what it returns. */
  expression?: TS.Expression;
  /** Hoisted expressions by index. */
  hoisted: TS.Expression[];
  index: Map<TS.Node, number>;
  /** Declarations that live in the game: let / var of the body, parameters and functions declared in it. */
  game: Set<TS.Node>;
  /** `const` declarations of the body evaluated at build time, by their index among the plan's constants. */
  consts: Map<TS.VariableDeclaration, number>;
  /** The same constants, by index. */
  constList: TS.VariableDeclaration[];
  tree: PlanItem[];
  errors: PlanError[];
  /** The array declarations something pushes to, pops from or sets the length of: arrays that grow. */
  grows: Set<TS.Node>;
  /** The lists of the script's own whose rows a function changes as the map is built. */
  builtLists: Set<TS.Node>;
  /** The hoisted expressions and the constants that go by such a list: worked out each time the walk comes to them, and not once for good. */
  anew: Set<TS.Node>;
  /** The records and lists of them made in an argument (`run([{ hp: 1 }])`) whose fields the function changes: the program's, made at each call. */
  madeAtCall: Set<TS.Node>;
  /** Whether a record named in a list, `[a, b]`, is reached by another way than that list too, or the list is made of it more than once. `long`: or its length asked. */
  apart?: (record: TS.Expression, list: TS.Node, long?: boolean) => boolean;
  /** `const { hero } = setup();` of records the program changes: made in the game, though the script could say what they are. */
  madeInGame?: Set<TS.Node>;
}

export interface PlanOptions {
  /** The arrow is a `game()` function: its parameters are game bindings, and an expression body is allowed. */
  parameters?: boolean;
}

/** Whether a call is of a `game()` function — its callee's type carries the brand — so it is never a build-time value. */
export function isGameCall(checker: TS.TypeChecker, call: TS.CallExpression): boolean {
  return !!checker.getPropertyOfType(checker.getTypeAtLocation(call.expression), "__game");
}

/** What each identifier was found to be, once: the same names are asked about over and over, and the checker looks each up anew. */
const namesFound = new WeakMap<TS.TypeChecker, { declarations: WeakMap<TS.Identifier, TS.Declaration | null>; library: WeakMap<TS.Identifier, { name: string | null }> }>();
function foundBy(checker: TS.TypeChecker) {
  let found = namesFound.get(checker);
  if (!found) namesFound.set(checker, found = { declarations: new WeakMap(), library: new WeakMap() });
  return found;
}

/** The declaration an identifier refers to, through import aliases; undefined for globals TypeScript cannot place. */
export function declarationOf(ts: typeof TS, checker: TS.TypeChecker, id: TS.Identifier): TS.Declaration | undefined {
  const { declarations } = foundBy(checker);
  let d = declarations.get(id);
  if (d === undefined) declarations.set(id, d = lookUpDeclaration(ts, checker, id) ?? null);
  return d ?? undefined;
}

function lookUpDeclaration(ts: typeof TS, checker: TS.TypeChecker, id: TS.Identifier): TS.Declaration | undefined {
  let sym = ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  // A function with overloads: the declaration with the body is the one that runs.
  if (sym && sym.flags & ts.SymbolFlags.Function && (sym.declarations?.length ?? 0) > 1) {
    const body = sym.declarations!.find((d) => ts.isFunctionDeclaration(d) && !!d.body);
    if (body) return body;
  }
  return sym?.valueDeclaration ?? sym?.declarations?.[0];
}

/** The library name an identifier is (`trigger`, `random`, …), or null when it is not one of the library's. */
export function libraryName(ts: typeof TS, checker: TS.TypeChecker, id: TS.Identifier): string | null {
  const { library } = foundBy(checker);
  let it = library.get(id);
  if (!it) library.set(id, it = { name: lookUpLibraryName(ts, checker, id) });
  return it.name;
}

function lookUpLibraryName(ts: typeof TS, checker: TS.TypeChecker, id: TS.Identifier): string | null {
  let sym = checker.getSymbolAtLocation(id);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
  if (!decl || decl.getSourceFile().fileName !== DECLARATIONS_FILE) return null;
  // (A member of one of the library's interfaces — a unit's `order()` method, a field of a record it declares — is that
  // type's, not the library's `order()`: `first(…)?.order("move", …)` is the unit's. A member of one of its objects —
  // `on.died`, `local.selected`, `memory.game` — is the library's.)
  if ((ts.isMethodSignature(decl) || ts.isPropertySignature(decl)) && ts.isInterfaceDeclaration(decl.parent)) return null;
  return sym!.name;
}

/**
 * The library function a call is of (`trigger(…)`, or `ts.trigger(…)` through
 * `import * as ts from "trigscript"`), or null: the callee is an identifier or a property
 * whose symbol the checker places in the declarations.
 */
export function libraryCallName(ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): string | null {
  const callee = call.expression;
  const id = ts.isIdentifier(callee) ? callee : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name) ? callee.name : null;
  return id ? libraryName(ts, checker, id) : null;
}

/**
 * The field of a record an expression names: `f.hp`, and `f["hp"]`, or `f[KEY]` where KEY is a const text, which are the same. Undefined for a
 * cell of a list, and for a field that is known in the game only. Every check that follows a record to its fields asks here.
 */
export function fieldAt(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): { on: TS.Expression; key: string; symbol?: TS.Symbol } | undefined {
  if (ts.isPropertyAccessExpression(n)) return { on: n.expression, key: n.name.text, symbol: checker.getSymbolAtLocation(n.name) };
  if (!ts.isElementAccessExpression(n)) return undefined;
  const by = checker.getTypeAtLocation(n.argumentExpression), key = by.isStringLiteral() ? by.value : ts.isStringLiteralLike(n.argumentExpression) ? n.argumentExpression.text : undefined;
  if (key === undefined) return undefined;
  const on = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
  return { on: n.expression, key, symbol: checker.getPropertyOfType(on, key) };
}

/** Whether a call is one of `on`'s — `on.died(…)` — with `on` the library's own object. */
export function isOnCall(ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): boolean {
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && libraryName(ts, checker, callee.expression) === "on";
}

/** Climb from a binding element to the declaration that owns it. */
function owningDeclaration(ts: typeof TS, decl: TS.Declaration): TS.Node {
  let d: TS.Node = decl;
  while (ts.isBindingElement(d) || ts.isArrayBindingPattern(d) || ts.isObjectBindingPattern(d)) d = d.parent;
  return d;
}

/** What `on.…` listens for (TrigScript 4, B2): `on.created(filter, handler)` and the rest. */
export const ON_EVENTS = ["created", "died", "killed", "order", "morphed", "attacked", "chat", "key"] as const;

/** The library calls that must not appear inside a program body: they would run at build time, silently. */
const FORBIDDEN_INSIDE = new Set(["trigger", "program", "hyperTriggers", "game"]);
/**
 * JavaScript's clock and dice: `Date.now()`, `new Date()`, `Math.random()`, `performance.now()`. Worked out when the script
 * is built they would be the computer's time and one number, the same in every game; inside a program they are refused,
 * with the game's own in their place. At the top of a file they are the build's, as everything there is.
 */
export function clockCall(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): string | null {
  const isLib = (id: TS.Expression) => {
    const sf = checker.getSymbolAtLocation(id)?.declarations?.[0]?.getSourceFile();
    return !!sf && (sf.hasNoDefaultLib || /(^|\/)lib(\.[^/]*)?\.d\.ts$/.test(sf.fileName));
  };
  if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "Date" && !n.arguments?.length && isLib(n.expression)) return "new Date()";
  if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || !ts.isIdentifier(n.expression.expression)) return null;
  const name = `${n.expression.expression.text}.${n.expression.name.text}`;
  return ["Date.now", "Math.random", "performance.now"].includes(name) && isLib(n.expression.expression) ? `${name}()` : null;
}

/** What a program has in place of one of JavaScript's clock and dice. */
export function clockMessage(call: string): string {
  return call === "Math.random()"
    ? "Math.random() would be drawn once, when the map is built, and be the same number in every game. In a program use random(n), a whole number from 0 to n − 1 the game picks, or random() for a coin toss."
    : `${call} is the time on the computer that builds the map, not the game's. In a program use elapsed(), game seconds since the start, or memory.game.frame, frames.`;
}

/** The library calls the game answers: never hoisted, the structured compiler lowers them. */
const GAME_CALLS = new Set(["random", "sleep", "nextFrame", "until", "sync", "select", "start", "rose", "once", "shared", "lines", "centerLocation", ...ON_EVENTS]);
const EVENT_NAMES: ReadonlySet<string> = new Set(ON_EVENTS);
/**
 * Whether a library name is one of `GAME_CALLS`. An event's name is the game's as `on.order(…)` or a unit's
 * `u.order(…)`, not as the action of the same name, `order(…)`, a function of the library's own whose arguments the
 * script works out as any action's.
 */
function answeredByGame(ts: typeof TS, checker: TS.TypeChecker, id: TS.Identifier, lib: string): boolean {
  if (!GAME_CALLS.has(lib)) return false;
  if (!EVENT_NAMES.has(lib)) return true;
  let sym = checker.getSymbolAtLocation(id);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
  return !(decl && ts.isFunctionDeclaration(decl));
}
/**
 * Calls that read the game — `minerals(P1)`, and a comparing condition without its comparison
 * (`deaths(P1, unit)`) — or show text a program fills in (`print`). The call is never a
 * build-time value, though its callee and its arguments are: `minerals(P1) * 2` is the program's
 * arithmetic, not the script's. The same goes for the units of the game (`unitsAt(…)`, `first(…)`)
 * and the game's tables (`stats(…)`): `const u = nearest(…)` is a variable of the program. And
 * for what the players do (`keyPressed(…)`, `chatted(…)`): `const m = chatted(…)` is the program's.
 */
const READ_CALLS = new Set<string>([...READER_NAMES, ...UNIT_CALL_NAMES, ...INPUT_CALL_NAMES, "print"]);
const isReadCall = (lib: string | null, args: number) => !!lib && (READ_CALLS.has(lib) || READ_ARITY.get(lib) === args);
/** The library objects whose fields are cells of the game (`memory.vision.countdown`): a field is a value, but nothing around it is the script's. */
const GAME_CELL_ROOTS = new Set(["memory", "local", "damageTable"]);
/** `memory.u32` and the narrower ones, by the library's own type: a script may have a `MemoryCells` of its own. */
const isMemoryType = (t: TS.Type): boolean => t.symbol?.name === "MemoryCells" && !!t.symbol.declarations?.some((d) => d.getSourceFile().fileName === DECLARATIONS_FILE);
/** `memory.u32[address]`, by its type, so that `const m = memory.u32` is known as well: a cell of the game's memory. */
export const isMemoryElement = (ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): boolean => ts.isElementAccessExpression(n) && isMemoryType(checker.getTypeAtLocation(n.expression));
/**
 * The methods that take a function — `xs.map((x) => x * 2)`, `unitsOf(P1).forEach((u) => u.kill())`. Where such a call
 * is the program's, the function written in it is part of the program as a function declared in the body is: its
 * parameters are game bindings and its body is walked, since it is inlined into the loop the method becomes.
 */
export const CALLBACK_METHODS = new Set(["forEach", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "reduce", "map", "filter", "sort"]);

/** The function written as an argument of one of those methods, when `node` is one. */
export function isCallbackArgument(ts: typeof TS, node: TS.Node): node is TS.ArrowFunction | TS.FunctionExpression {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false;
  let at: TS.Node = node;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const call = at.parent;
  return ts.isCallExpression(call) && call.arguments.includes(at as TS.Expression) && ts.isPropertyAccessExpression(call.expression) && CALLBACK_METHODS.has(call.expression.name.text);
}

/**
 * A function that is part of what a program waits for: the one `until(…)` asks every frame, the one given to `.then(…)`,
 * an async arrow called where it is written — `(async () => { … })()` in a `Promise.all` — and the one start(…) runs as a task. Like a callback, its body
 * is the program's and is walked, not run when the script is built.
 */
export function isTaskFunction(ts: typeof TS, checker: TS.TypeChecker, node: TS.Node): node is TS.ArrowFunction | TS.FunctionExpression {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false;
  let at: TS.Node = node;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const call = at.parent;
  if (!ts.isCallExpression(call)) return false;
  if (call.expression === at) return !!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
  if (!call.arguments.includes(at as TS.Expression)) return false;
  if (ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "then") return true;
  const lib = libraryCallName(ts, checker, call);
  if (lib && (ON_EVENTS as readonly string[]).includes(lib) && isOnCall(ts, checker, call)) return call.arguments.includes(at as TS.Expression);
  return lib === "until" || (lib === "start" && call.arguments[0] === at) || (lib === "lines" && call.arguments[1] === at);
}

/** Whether a node is JSX or has JSX inside it: a text the program puts together, never one worked out when the script is built. */
export function hasJsx(ts: typeof TS, node: TS.Node): boolean {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true;
  return !!ts.forEachChild(node, (c) => hasJsx(ts, c) || undefined);
}

export function planProgram(ts: typeof TS, checker: TS.TypeChecker, arrow: TS.ArrowFunction | TS.FunctionExpression, options: PlanOptions = {}): ProgramPlan {
  // A list a callback writes to (`xs.forEach((x) => out.push(x))`) is the program's, and that is found out after its
  // `const` was planned as a value of the script: the plan is made again knowing it. The set only grows, so this ends.
  const forced = new Set<TS.Node>();
  for (;;) {
    const before = forced.size;
    const plan = planOnce(ts, checker, arrow, options, forced);
    if (forced.size === before) return plan;
  }
}

/**
 * A class declared at the top of a script's file, planned as a game function is: it is ordinary JavaScript when the script
 * is built, and the program's own wherever a program makes an instance of it — its parameters and its variables the
 * game's, what its fields' first values and its bodies compute when the script is built hoisted. Its errors are reported
 * only where a program uses it.
 */
export function planClass(ts: typeof TS, checker: TS.TypeChecker, cls: TS.ClassDeclaration): ProgramPlan {
  const forced = new Set<TS.Node>();
  for (;;) {
    const before = forced.size;
    const plan = planOnce(ts, checker, cls, { parameters: true }, forced);
    if (forced.size === before) return plan;
  }
}

/**
 * `on.died(…)` written as a statement at the top of a script's file (TrigScript 4, B2): it listens from the start of the
 * game, as a program of its own whose body is that one statement.
 */
export function isTopListener(ts: typeof TS, checker: TS.TypeChecker, node: TS.Node): node is TS.ExpressionStatement {
  return ts.isExpressionStatement(node) && ts.isSourceFile(node.parent) && !node.parent.isDeclarationFile && ts.isCallExpression(node.expression) && isOnCall(ts, checker, node.expression);
}

/** The plan for a listener at the top of a file (`isTopListener`), made as a program's is. */
export function planListener(ts: typeof TS, checker: TS.TypeChecker, stmt: TS.ExpressionStatement): ProgramPlan {
  const forced = new Set<TS.Node>();
  for (;;) {
    const before = forced.size;
    const plan = planOnce(ts, checker, stmt, {}, forced);
    if (forced.size === before) return plan;
  }
}

/**
 * Whether a function is one of the script's own, declared at the top of one of its files (TrigScript 4): a program may
 * call it with its own values, as it calls a `game()` function, and use it as a JSX component. Called with values the
 * script knows, it still runs when the script is built.
 */
/**
 * Whether a statement is at the top of one of the script's files: in the file itself, or in a `namespace` there (as deep
 * as namespaces go), which is the file's too, under a name.
 */
export function atTop(ts: typeof TS, node: TS.Node): boolean {
  let p = node.parent;
  while (p && ts.isModuleBlock(p)) {
    let ns: TS.Node = p.parent;
    if ((ns as TS.ModuleDeclaration).modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return false;
    // `namespace A.B { … }` is B inside A.
    while (ns.parent && ts.isModuleDeclaration(ns.parent)) ns = ns.parent;
    p = ns.parent;
  }
  return !!p && ts.isSourceFile(p) && !p.isDeclarationFile;
}

export function isScriptFunction(ts: typeof TS, decl: TS.Node): decl is TS.FunctionDeclaration {
  // A generator and an async function too (TrigScript 4): a library's `walkTo(u, at)` waits, `waves()` yields.
  return ts.isFunctionDeclaration(decl) && !!decl.name && !!decl.body && atTop(ts, decl) && !decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
}

/** `const Title = (props: …) => <line>…</line>` at the top of a file: the arrow, a function of the script's own as a declared one is. */
export function scriptArrow(ts: typeof TS, decl: TS.Node): TS.ArrowFunction | TS.FunctionExpression | undefined {
  if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || !decl.initializer) return undefined;
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const)) return undefined;
  const stmt = list.parent;
  if (!ts.isVariableStatement(stmt) || !atTop(ts, stmt)) return undefined;
  let init = decl.initializer;
  while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
  if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) return undefined;
  if (init.asteriskToken) return undefined;
  return init;
}

/** The plan of a function at the top of a file (`isScriptFunction`, `scriptArrow`), made as a `game()` function's is. */
export function planFunction(ts: typeof TS, checker: TS.TypeChecker, fn: TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression): ProgramPlan {
  return planProgram(ts, checker, fn as unknown as TS.FunctionExpression, { parameters: true });
}

/** Whether an expression is CurrentPlayer: by his name, as `players.CurrentPlayer`, or a const that is him. */
export function isCurrent(ts: typeof TS, checker: TS.TypeChecker, x: TS.Expression, depth = 0): boolean {
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
  if (ts.isPropertyAccessExpression(x)) {
    if ((x.name.text === "CurrentPlayer" || x.name.text === "Current") && ts.isIdentifier(x.expression) && libraryName(ts, checker, x.expression) === "players") return true;
    // (`o.p` of `const o = { p: CurrentPlayer }`)
    const field = depth < 8 ? checker.getSymbolAtLocation(x.name)?.valueDeclaration : undefined;
    if (field && ts.isPropertyAssignment(field)) return isCurrent(ts, checker, field.initializer, depth + 1);
    // (`who.ME`, of a file brought in whole.)
    if (!ts.isIdentifier(x.expression) || !ts.isIdentifier(x.name) || !checker.getSymbolAtLocation(x.expression)?.declarations?.some(ts.isNamespaceImport)) return false;
    x = x.name;
  }
  // (`l[0]` of `const l = [CurrentPlayer]`)
  if (ts.isElementAccessExpression(x)) {
    const list = ts.isIdentifier(x.expression) ? declarationOf(ts, checker, x.expression) : undefined, made = list && ts.isVariableDeclaration(list) ? list.initializer : undefined;
    const item = made && ts.isArrayLiteralExpression(made) && ts.isNumericLiteral(x.argumentExpression) ? made.elements[Number(x.argumentExpression.text)] : undefined;
    return !!item && depth < 8 && isCurrent(ts, checker, item, depth + 1);
  }
  if (!ts.isIdentifier(x)) return false;
  if (libraryName(ts, checker, x) === "CurrentPlayer") return true;
  const decl = depth < 8 ? declarationOf(ts, checker, x) : undefined;
  return !!decl && ts.isVariableDeclaration(decl) && !!decl.initializer && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0 && isCurrent(ts, checker, decl.initializer, depth + 1);
}

/** The methods that look for a value in a list. */
export const LOOKS_FOR: ReadonlySet<string> = new Set(["includes", "indexOf", "lastIndexOf"]);

/** `TEAM.includes(p)`, `BONUS.get(p)`: a list, a Map or a Set asked for a value by JavaScript's own method. */
export function looksInTable(ts: typeof TS, checker: TS.TypeChecker, n: TS.CallExpression): boolean {
  return ts.isPropertyAccessExpression(n.expression) && (LOOKS_FOR.has(n.expression.name.text) || n.expression.name.text === "has" || n.expression.name.text === "get")
    && n.arguments.length > 0 && !!checker.getResolvedSignature(n)?.declaration?.getSourceFile().isDeclarationFile;
}

/** `PRICE[p]`: a Record or a list asked for what it has for a player. */
function inRecord(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): n is TS.ElementAccessExpression {
  return ts.isElementAccessExpression(n) && isPlayerType(ts, checker, checker.getTypeAtLocation(n.argumentExpression));
}

/** `n++`, `--n`. */
const changesOne = (ts: typeof TS, n: TS.Node): boolean => ts.isPostfixUnaryExpression(n) || (ts.isPrefixUnaryExpression(n) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken));

/** Whether what is asked is a list: no cell of it is CurrentPlayer's until somebody can say which player that is. */
const ofList = (checker: TS.TypeChecker, x: TS.Expression): boolean => checker.isArrayLikeType(checker.getNonNullableType(checker.getTypeAtLocation(x)));

/** `START.at(p)`, `line.charAt(p)`: a list or a text asked the same by its method. */
export function atPlayer(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): n is TS.CallExpression & { expression: TS.PropertyAccessExpression } {
  return ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && (n.expression.name.text === "at" || n.expression.name.text === "charAt") && n.arguments.length === 1
    && isPlayerType(ts, checker, checker.getTypeAtLocation(n.arguments[0])) && (ofList(checker, n.expression.expression) || (checker.getTypeAtLocation(n.expression.expression).flags & ts.TypeFlags.StringLike) !== 0);
}

/** `CurrentPlayer === HOST`: whether a player is the one the program runs for, which only its run knows, though both have a number when the script is built. */
export function asksCurrent(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): boolean {
  // (`TEAM.includes(CurrentPlayer)`, `BONUS.get(CurrentPlayer)`)
  if (ts.isCallExpression(n) && looksInTable(ts, checker, n)) return isCurrent(ts, checker, n.arguments[0]) && isPlayerType(ts, checker, checker.getTypeAtLocation(n.arguments[0]));
  // (`PRICE[CurrentPlayer]` of a Record or a list)
  if (inRecord(ts, checker, n)) return isCurrent(ts, checker, n.argumentExpression);
  if (atPlayer(ts, checker, n)) return isCurrent(ts, checker, n.arguments[0]);
  // (`switch (CurrentPlayer) { case P1: … }`, and `case CurrentPlayer:`)
  if (ts.isSwitchStatement(n)) return isPlayerType(ts, checker, checker.getTypeAtLocation(n.expression)) && [n.expression, ...n.caseBlock.clauses.flatMap((c) => (ts.isCaseClause(c) ? [c.expression] : []))].some((x) => isCurrent(ts, checker, x));
  if (!ts.isBinaryExpression(n)) return false;
  const k = n.operatorToken.kind;
  return (k === ts.SyntaxKind.EqualsEqualsEqualsToken || k === ts.SyntaxKind.EqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsToken)
    && isCurrent(ts, checker, n.left) !== isCurrent(ts, checker, n.right) && [n.left, n.right].every((x) => isPlayerType(ts, checker, checker.getTypeAtLocation(x)));
}

/** The function of the script's own a call runs. */
export function ownFunction(ts: typeof TS, checker: TS.TypeChecker, n: TS.CallExpression): (TS.FunctionLikeDeclaration & { body: TS.Node }) | undefined {
  const d = checker.getResolvedSignature(n)?.declaration;
  return d && ts.isFunctionLike(d) && !!(d as TS.FunctionLikeDeclaration).body && !d.getSourceFile().isDeclarationFile ? d as TS.FunctionLikeDeclaration & { body: TS.Node } : undefined;
}

/** `isIn(CurrentPlayer)`, where isIn asks `p === P1` or `TEAM.includes(p)`, or hands p on to one that does. */
export function asksOfCurrent(ts: typeof TS, checker: TS.TypeChecker, n: TS.CallExpression): boolean {
  const fn = n.arguments.some((a) => isCurrent(ts, checker, a)) ? ownFunction(ts, checker, n) : undefined;
  return !!fn && asksWhichPlayer(ts, checker, fn.body);
}

/** Whether the script's text names CurrentPlayer. */
export const namesCurrent = (text: string): boolean => /CurrentPlayer|players\s*\.\s*Current\b/.test(text);

/** Whether something is in a function, but for one handed to a list's method, which runs it there (`TEAM.filter((p) => p !== CurrentPlayer)`). */
function inFunction(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): boolean {
  for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p) && !(ts.isArrowFunction(p) && ts.isCallExpression(p.parent) && ts.isPropertyAccessExpression(p.parent.expression) && checker.isArrayLikeType(checker.getTypeAtLocation(p.parent.expression.expression)))) return true;
  return false;
}

/** The list's method a parameter's function is handed to, and the list: `ps` of `ps.some((p) => …)`. */
function listAsked(ts: typeof TS, checker: TS.TypeChecker, p: TS.ParameterDeclaration): TS.Expression | undefined {
  const call = p.parent.parent, on = ts.isArrowFunction(p.parent) && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined;
  return on && checker.isArrayLikeType(checker.getTypeAtLocation(on)) ? on : undefined;
}

/**
 * Whether a player is one the script has in a list, a record or an instance of its own (`r.who`, `p` of `for (const p of ps)`) that
 * may have CurrentPlayer: asking of such a one goes through what the script has, and he is only another entry in it.
 */
function isEntry(ts: typeof TS, checker: TS.TypeChecker, x: TS.Expression, depth = 0): boolean {
  while (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x)) x = x.expression;
  if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
    if (isCurrent(ts, checker, x)) return false;
    // (`players.P1`, `who.ME` of a file brought in whole.)
    const of = x.expression;
    if (ts.isIdentifier(of) && (libraryName(ts, checker, of) !== null || checker.getSymbolAtLocation(of)?.declarations?.some(ts.isNamespaceImport) || (ts.isElementAccessExpression(x) && isCurrent(ts, checker, x.argumentExpression)))) return false;
    return mayHaveCurrent(ts, checker, of);
  }
  const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined, of = d && owningDeclaration(ts, d);
  if (!of || of.getSourceFile().isDeclarationFile) return false;
  if (ts.isParameter(of)) { const list = listAsked(ts, checker, of); return !!list && mayHaveCurrent(ts, checker, list); }
  if (!ts.isVariableDeclaration(of) || !ts.isVariableDeclarationList(of.parent)) return false;
  if (ts.isForOfStatement(of.parent.parent)) return mayHaveCurrent(ts, checker, of.parent.parent.expression);
  return of === d && !!of.initializer && (of.parent.flags & ts.NodeFlags.Const) !== 0 && depth < 8 && isEntry(ts, checker, of.initializer, depth + 1);
}

/** Whether a name in a function goes over players the script names: `x` of `TEAM.some((x) => x === p)`, of `for (const x of [P1, P2])`. */
function goesOverNamed(ts: typeof TS, checker: TS.TypeChecker, d: TS.Node): boolean {
  const of = owningDeclaration(ts, d as TS.Declaration), list = ts.isParameter(of) ? listAsked(ts, checker, of) : ts.isVariableDeclaration(of) && ts.isVariableDeclarationList(of.parent) && ts.isForOfStatement(of.parent.parent) ? of.parent.parent.expression : undefined;
  return !!list && !mayHaveCurrent(ts, checker, list);
}

const mayHaveMemo = new WeakMap<TS.Node, boolean>();
/** Whether CurrentPlayer may be in a value of the script's, as it is written or by what is put in it later: not where every player in it is named (`[P1, P2]`). What a function is given may be anything. */
function mayHaveCurrent(ts: typeof TS, checker: TS.TypeChecker, x: TS.Node, depth = 0): boolean {
  const may = (n: TS.Node): boolean => mayHaveCurrent(ts, checker, n, depth + 1);
  if (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isSpreadElement(x) || ts.isSpreadAssignment(x) || ts.isPropertyAssignment(x)) return may(ts.isPropertyAssignment(x) ? x.initializer : x.expression);
  if (depth > 40) return true;
  if (ts.isExpression(x) && isCurrent(ts, checker, x)) return true;
  if (ts.isLiteralExpression(x) || ts.isTemplateExpression(x) || ts.isFunctionLike(x) || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(x.kind)) return false;
  if (ts.isArrayLiteralExpression(x)) return x.elements.some(may);
  if (ts.isObjectLiteralExpression(x)) return x.properties.some((p) => may(ts.isShorthandPropertyAssignment(p) ? p.name : p) || (!!p.name && ts.isComputedPropertyName(p.name) && may(p.name.expression)));
  if (ts.isNewExpression(x)) {
    // (`new Cfg(P1)` of a class of the script's that builds on no other and does not name CurrentPlayer: it has what it is given.)
    const cls = ts.isIdentifier(x.expression) ? declarationOf(ts, checker, x.expression) : undefined;
    const closed = !!cls && ts.isClassDeclaration(cls) && !cls.getSourceFile().isDeclarationFile && !cls.heritageClauses?.length && !namesCurrent(cls.getText());
    return !(closed || (ts.isIdentifier(x.expression) && ["Map", "Set"].includes(x.expression.text))) || !!x.arguments?.some(may);
  }
  if (ts.isConditionalExpression(x)) return may(x.whenTrue) || may(x.whenFalse);
  if (ts.isPropertyAccessExpression(x)) return !(ts.isIdentifier(x.expression) && libraryName(ts, checker, x.expression)) && may(x.expression);
  if (ts.isElementAccessExpression(x)) return may(x.expression);
  // (`TEAM.filter(…)`, `BONUS.keys()`: of what they are asked of, and what they are given.)
  if (ts.isCallExpression(x)) return !ts.isPropertyAccessExpression(x.expression) || !checker.getResolvedSignature(x)?.declaration?.getSourceFile().isDeclarationFile || may(x.expression.expression) || x.arguments.some(may);
  if (!ts.isIdentifier(x)) return true;
  if (libraryName(ts, checker, x)) return false;
  const type = checker.getTypeAtLocation(x), raw = ts.isShorthandPropertyAssignment(x.parent) ? checker.getShorthandAssignmentValueSymbol(x.parent)?.valueDeclaration : declarationOf(ts, checker, x), d = raw && owningDeclaration(ts, raw);
  if (!isPlayerType(ts, checker, type) && type.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Undefined)) return false;
  if (!d) return true;
  if (ts.isParameter(d)) { const list = listAsked(ts, checker, d); return !list || may(list); }
  if (!ts.isVariableDeclaration(d) || !ts.isVariableDeclarationList(d.parent) || d.getSourceFile().isDeclarationFile) return true;
  if (ts.isForOfStatement(d.parent.parent)) return may(d.parent.parent.expression);
  const hit = mayHaveMemo.get(d);
  if (hit !== undefined) return hit;
  mayHaveMemo.set(d, false);
  const named = (e: TS.Expression): TS.Node | undefined => (ts.isIdentifier(e) ? declarationOf(ts, checker, e) : ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) ? named(e.expression) : undefined);
  // (`done.add(p)`, `BONUS[p] = 5`, `who = p`)
  const put = (n: TS.Node): boolean => (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ["add", "push", "unshift", "set", "splice", "fill"].includes(n.expression.name.text) && named(n.expression.expression) === d && n.arguments.some(may))
    || (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && named(n.left) === d && (may(n.right) || (ts.isElementAccessExpression(n.left) && may(n.left.argumentExpression)))) || !!ts.forEachChild(n, (c) => put(c) || undefined);
  const is = !d.initializer || may(d.initializer) || (scriptSources.get(checker) ?? [d.getSourceFile()]).some(put);
  mayHaveMemo.set(d, is);
  return is;
}

const filledMemo = new WeakMap<TS.Node, boolean>();
/** Whether a list, a Set or a Map is one the script puts players in as it goes, CurrentPlayer it may be (`done.add(p)`): what it is asked is whether he was put there. */
function isFilled(ts: typeof TS, checker: TS.TypeChecker, list: TS.Expression): boolean {
  const named = (x: TS.Expression) => (ts.isIdentifier(x) ? declarationOf(ts, checker, x) : ts.isPropertyAccessExpression(x) ? checker.getSymbolAtLocation(x.name)?.valueDeclaration : undefined);
  const d = named(list);
  if (!d || d.getSourceFile().isDeclarationFile) return false;
  let is = filledMemo.get(d);
  if (is === undefined) {
    const look = (n: TS.Node): boolean => (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ["add", "push", "unshift", "set"].includes(n.expression.name.text) && named(n.expression.expression) === d && n.arguments.some((a) => mayHaveCurrent(ts, checker, a))) || !!ts.forEachChild(n, (c) => look(c) || undefined);
    filledMemo.set(d, is = (scriptSources.get(checker) ?? [d.getSourceFile()]).some(look));
  }
  return is;
}

/** The function, the loop or the class that was given a player (`p`, `this.owner`), where he is not CurrentPlayer by name. */
const givenPlace = (ts: typeof TS, checker: TS.TypeChecker, x: TS.Expression, depth = 0): TS.Node | undefined => {
  while (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
  if (x.kind === ts.SyntaxKind.ThisKeyword) { let of = x.parent; while (of && !ts.isClassLike(of)) of = of.parent; return of; }
  if (isCurrent(ts, checker, x)) return undefined;
  if (ts.isPropertyAccessExpression(x)) return givenPlace(ts, checker, x.expression, depth);
  const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined, of = d && owningDeclaration(ts, d);
  if (!of || of.getSourceFile().isDeclarationFile) return undefined;
  if (ts.isParameter(of)) return of.parent;
  if (!ts.isVariableDeclaration(of) || !ts.isVariableDeclarationList(of.parent)) return undefined;
  if (ts.isForOfStatement(of.parent.parent)) return of.parent.parent;
  return depth < 8 && (of.parent.flags & ts.NodeFlags.Const) !== 0 && of.initializer ? givenPlace(ts, checker, of.initializer, depth + 1) : undefined;
};

/** What a line does with a place that has nothing: it says what to take then (`?? 10`, `=== undefined ? 10 :`), or goes on without (`if (seen[p])`). */
function whereNothing(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): "said" | "no" | undefined {
  const S = ts.SyntaxKind, p = n.parent;
  if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p)) return whereNothing(ts, checker, p);
  if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) || ts.isCallExpression(p)) && p.expression === n && (p.questionDotToken || p.flags & ts.NodeFlags.OptionalChain)) return whereNothing(ts, checker, p);
  if (ts.isBinaryExpression(p)) {
    const k = p.operatorToken.kind, none = (x: TS.Expression) => ts.isIdentifier(x) && x.text === "undefined";
    // (`ON[p] ?? false` says no more than `ON[p]` does.)
    if (p.left === n && (k === S.QuestionQuestionToken || (k === S.BarBarToken && !(checker.getTypeAtLocation(n).flags & ts.TypeFlags.BooleanLike)))) return checker.getTypeAtLocation(p.right).flags & (ts.TypeFlags.BooleanLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null) ? "no" : "said";
    if ((k === S.EqualsEqualsEqualsToken || k === S.EqualsEqualsToken || k === S.ExclamationEqualsEqualsToken || k === S.ExclamationEqualsToken) && none(p.left === n ? p.right : p.left)) return ts.isConditionalExpression(p.parent) && p.parent.condition === p ? "said" : "no";
    return k === S.BarBarToken || k === S.AmpersandAmpersandToken ? "no" : undefined;
  }
  if (ts.isPrefixUnaryExpression(p)) return p.operator === S.ExclamationToken ? "no" : undefined;
  if (ts.isIfStatement(p) || ts.isWhileStatement(p)) return p.expression === n ? "no" : undefined;
  if (ts.isConditionalExpression(p)) return p.condition === n ? "no" : undefined;
  if (!ts.isVariableDeclaration(p) || !ts.isIdentifier(p.name) || !ts.isVariableDeclarationList(p.parent) || !(p.parent.flags & ts.NodeFlags.Const)) return undefined;
  // (`const g = by[p]; if (g) …`; and said only where every line with it says it.)
  const all = new Set<"said" | "no" | undefined>();
  const asked = (x: TS.Node): void => { if (ts.isIdentifier(x) && x !== p.name && declarationOf(ts, checker, x) === p) all.add(whereNothing(ts, checker, x)); ts.forEachChild(x, asked); };
  asked(p.parent.parent.parent);
  return all.has("no") || (all.has("said") && all.size > 1) ? "no" : all.has("said") ? "said" : undefined;
}

/** The methods that change what they are asked of, or what they are given. */
const CHANGES_IT: ReadonlySet<string> = new Set(["push", "unshift", "pop", "shift", "splice", "fill", "sort", "reverse", "copyWithin", "set", "add", "delete", "clear", "assign", "defineProperty", "defineProperties", "setPrototypeOf", "apply", "call", "bind"]);

/**
 * Whether what a function or a loop works out stays in it, but for the triggers it makes and the cells of `list`: it gives nothing back, sets
 * nothing of what is outside, and calls only what does neither.
 */
function keepsToItself(ts: typeof TS, checker: TS.TypeChecker, root: TS.Node, list?: TS.Node, gives = false, seen = new Set<TS.Node>()): boolean {
  if (seen.has(root)) return true;
  seen.add(root);
  const isVoid = (x: TS.Expression) => (checker.getTypeAtLocation(x).flags & ts.TypeFlags.Void) !== 0;
  const mine = (x: TS.Expression): TS.VariableDeclaration | undefined => {
    const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined;
    return d && ts.isVariableDeclaration(d) && d.getSourceFile() === root.getSourceFile() && d.pos >= root.pos && d.end <= root.end ? d : undefined;
  };
  const target = (x: TS.Expression): boolean => !!mine(x) || (ts.isElementAccessExpression(x) && !!list && ts.isIdentifier(x.expression) && declarationOf(ts, checker, x.expression) === list);
  const isPart = (t: TS.Type): boolean => (t.isUnion() ? t.types : [t]).some((x) => !!checker.getPropertyOfType(x, "__action") || !!checker.getPropertyOfType(x, "__condition"));
  const call = (x: TS.CallExpression): boolean => {
    const lib = libraryCallName(ts, checker, x);
    if (lib) return lib === "trigger" || lib === "name" || lib === "color" || isPart(checker.getTypeAtLocation(x));
    const own = ownFunction(ts, checker, x);
    if (own) return keepsToItself(ts, checker, own, list, true, seen);
    if (!checker.getResolvedSignature(x)?.declaration?.getSourceFile().isDeclarationFile || !ts.isPropertyAccessExpression(x.expression)) return false;
    // (`lines.push(…)` of a list made here.)
    const made = mine(x.expression.expression)?.initializer;
    return !CHANGES_IT.has(x.expression.name.text) || (!!made && ts.isArrayLiteralExpression(made) && x.expression.name.text === "push");
  };
  const fits = (x: TS.Node): boolean => {
    if (ts.isNewExpression(x) || ts.isDeleteExpression(x) || ts.isTaggedTemplateExpression(x) || ts.isAwaitExpression(x) || ts.isYieldExpression(x) || ts.isClassLike(x) || ts.isThrowStatement(x)) return false;
    if ((ts.isForOfStatement(x) || ts.isForInStatement(x)) && !ts.isVariableDeclarationList(x.initializer)) return false;
    if (ts.isBinaryExpression(x) && x.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && x.operatorToken.kind <= ts.SyntaxKind.LastAssignment && !target(x.left)) return false;
    if (changesOne(ts, x) && !target((x as TS.PrefixUnaryExpression | TS.PostfixUnaryExpression).operand)) return false;
    if (ts.isReturnStatement(x) && x.expression && !gives && !inner(x) && !isVoid(x.expression)) return false;
    if (ts.isCallExpression(x) && !call(x)) return false;
    // (`costs.map((c) => …)`: run where it stands.)
    if (x !== root && ts.isFunctionLike(x) && !(ts.isArrowFunction(x) && ts.isCallExpression(x.parent))) return false;
    return ts.forEachChild(x, (c) => !fits(c) || undefined) !== true;
  };
  const inner = (x: TS.Node): boolean => { for (let p = x.parent; p && p !== root; p = p.parent) if (ts.isFunctionLike(p)) return true; return false; };
  if (ts.isForOfStatement(root)) return fits(root);
  if (!ts.isFunctionDeclaration(root) && !ts.isArrowFunction(root) && !ts.isFunctionExpression(root)) return false;
  return !root.asteriskToken && !!root.body && (ts.isBlock(root.body) || gives || isVoid(root.body)) && fits(root);
}

/** Whether what is worked out here stands in a `trigger()` itself, and goes nowhere but there. */
function inTrigger(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): boolean {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isCallExpression(p)) { const lib = libraryCallName(ts, checker, p); if (lib === "trigger") return true; if (!lib) return false; }
    else if (ts.isStatement(p) || ts.isFunctionLike(p) || (ts.isBinaryExpression(p) && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment)) return false;
  }
  return false;
}

const byPlayerMemo = new WeakMap<TS.Node, { written: boolean; names: TS.Node[] }>();
/** Every mention of a list's name but the one that makes it, and whether the script writes a cell of it by a player (`seen[p] = true`). */
function mentions(ts: typeof TS, checker: TS.TypeChecker, d: TS.Declaration): { written: boolean; names: TS.Node[] } {
  let all = byPlayerMemo.get(d);
  if (all) return all;
  const names: TS.Node[] = [];
  let written = false;
  const look = (n: TS.Node): void => {
    if (ts.isIdentifier(n) && n !== (d as TS.NamedDeclaration).name && (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? checker.getSymbolAtLocation(n)?.valueDeclaration : declarationOf(ts, checker, n)) === d) {
      names.push(n);
      const list = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? n.parent : n, cell = list.parent, to = cell.parent;
      if (ts.isElementAccessExpression(cell) && cell.expression === list && isPlayerType(ts, checker, checker.getTypeAtLocation(cell.argumentExpression))
        && (changesOne(ts, to) || (ts.isBinaryExpression(to) && to.left === cell && to.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && to.operatorToken.kind <= ts.SyntaxKind.LastAssignment))) written = true;
    }
    ts.forEachChild(n, look);
  };
  (scriptSources.get(checker) ?? [d.getSourceFile()]).forEach(look);
  byPlayerMemo.set(d, all = { written, names });
  return all;
}

/**
 * How a list is asked for the place of a player a helper was given (`seen[p]`), for `__player`: who was given him, what the line does where there is
 * nothing ("said", "no"), and "in" where the answer certainly goes into triggers alone. CurrentPlayer has no cell of a list, and is refused,
 * but where the one helper that asks is the one that filled it, or where a list nobody fills is said to be short of somebody (`?? 10`).
 * What a program would be given of the answer is one number for all its players: without "in" the script may have no program.
 */
function listPlace(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node, list: TS.Expression, place: TS.Expression): string | undefined {
  const of = givenPlace(ts, checker, place);
  if (!of) return undefined;
  const d = ts.isIdentifier(list) ? declarationOf(ts, checker, list) : ts.isPropertyAccessExpression(list) ? checker.getSymbolAtLocation(list.name)?.valueDeclaration : undefined;
  const all = d && !d.getSourceFile().isDeclarationFile ? mentions(ts, checker, d) : undefined, nothing = whereNothing(ts, checker, n);
  const alone = !!d && !!all && ts.isVariableDeclaration(d) && ts.isIdentifier(list) && all.names.every((x) => x.getSourceFile() === of.getSourceFile() && x.pos >= of.pos && x.end <= of.end);
  const stays = all?.written ? alone && keepsToItself(ts, checker, of, d) : nothing === "said" && (inTrigger(ts, checker, n) || keepsToItself(ts, checker, of));
  return [`${of.getSourceFile().fileName}:${of.pos}`, nothing === "said" && all?.written ? "no" : nothing ?? "", stays ? "in" : ""].join("|");
}

/**
 * What a comparison of two players, a switch over one, or a table asked for one, becomes where it runs when the script is built: `__player`
 * (runtime.ts), which knows the 13 of CurrentPlayer for what it is. Only in a script that names him. `strict`: said to be wrong where nobody
 * can say who he is; not where a function asks whether what it was given is CurrentPlayer, which at the top of a script is asked of the word.
 */
function asksPlayer(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node, visit: (n: TS.Node) => TS.Node): TS.Expression | undefined {
  const f = ts.factory, S = ts.SyntaxKind;
  const is = (x: TS.Expression) => isPlayerType(ts, checker, checker.getTypeAtLocation(x));
  const ask = (how: string, strict: boolean, x: TS.Expression, of: TS.Expression, given?: string): TS.Expression => f.createCallExpression(f.createIdentifier("__player"), undefined, [f.createStringLiteral(how), strict ? f.createTrue() : f.createFalse(), visit(x) as TS.Expression, of, ...(given ? [f.createStringLiteral(given)] : [])]);
  if (ts.isBinaryExpression(n)) {
    const k = n.operatorToken.kind, not = k === S.ExclamationEqualsEqualsToken || k === S.ExclamationEqualsToken;
    if (!(not || k === S.EqualsEqualsEqualsToken || k === S.EqualsEqualsToken) || !is(n.left) || !is(n.right)) return undefined;
    const other = isCurrent(ts, checker, n.left) ? n.right : isCurrent(ts, checker, n.right) ? n.left : undefined;
    const given = (x: TS.Expression): boolean => { while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) || ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x)) x = x.expression; const d = ts.isIdentifier(x) ? declarationOf(ts, checker, x) : undefined; return x.kind === S.ThisKeyword || (!!d && !d.getSourceFile().isDeclarationFile && inFunction(ts, checker, d) && !goesOverNamed(ts, checker, d)); };
    // (`p === CurrentPlayer`: the word is asked about. `from === to`, `r.who === P8`: two players the script was given, or has in a list or a record.)
    const strict = other ? !(given(other) && inFunction(ts, checker, n)) && !isEntry(ts, checker, other) : !(given(n.left) && given(n.right)) && !isEntry(ts, checker, n.left) && !isEntry(ts, checker, n.right);
    const same = ask(k === S.EqualsEqualsToken || k === S.ExclamationEqualsToken ? "==" : "is", strict, n.left, visit(n.right) as TS.Expression);
    return not ? f.createLogicalNot(same) : same;
  }
  // (`super.get(p)`: super stands nowhere but there.)
  if (ts.isCallExpression(n) && looksInTable(ts, checker, n) && n.arguments.length === 1 && is(n.arguments[0]) && !n.questionDotToken && !(n.expression as TS.PropertyAccessExpression).questionDotToken && (n.expression as TS.PropertyAccessExpression).expression.kind !== S.SuperKeyword) {
    const { name, expression } = n.expression as TS.PropertyAccessExpression, map = checker.getTypeAtLocation(expression).symbol?.name === "Map";
    return ask(name.text, (!map || !inFunction(ts, checker, n)) && !isEntry(ts, checker, n.arguments[0]) && !isFilled(ts, checker, expression), n.arguments[0], visit(expression) as TS.Expression);
  }
  if (inRecord(ts, checker, n) && !n.questionDotToken) {
    const p = n.parent;
    const written = (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= S.FirstAssignment && p.operatorToken.kind <= S.LastAssignment) || ts.isDeleteExpression(p) || changesOne(ts, p) || (ts.isCallExpression(p) && p.expression === n) || ts.isArrayLiteralExpression(p);
    const list = ofList(checker, n.expression), given = list ? listPlace(ts, checker, n, n.expression, n.argumentExpression) : undefined;
    const plain = (x: TS.Expression): boolean => ts.isIdentifier(x) || x.kind === S.ThisKeyword || (ts.isPropertyAccessExpression(x) && !x.questionDotToken && plain(x.expression));
    // (`L[CurrentPlayer] = 5` of a long list: its fourteenth cell is no player's.)
    if (written) return (ts.isBinaryExpression(p) || changesOne(ts, p)) && list && (given ? plain(n.expression) : ts.isIdentifier(n.expression)) ? f.updateElementAccessExpression(n, visit(n.expression) as TS.Expression, ask("[]=", true, n.argumentExpression, visit(n.expression) as TS.Expression, given)) : undefined;
    return ask("[]", list || (!inFunction(ts, checker, n) && !isEntry(ts, checker, n.argumentExpression)), n.argumentExpression, visit(n.expression) as TS.Expression, given);
  }
  if (atPlayer(ts, checker, n) && !n.questionDotToken && !n.expression.questionDotToken) return ask(n.expression.name.text, true, n.arguments[0], visit(n.expression.expression) as TS.Expression, ofList(checker, n.expression.expression) ? listPlace(ts, checker, n, n.expression.expression, n.arguments[0]) : undefined);
  if (ts.isSwitchStatement(n.parent) && n === n.parent.expression && is(n as TS.Expression)) {
    const cases = n.parent.caseBlock.clauses.flatMap((c) => (ts.isCaseClause(c) ? [c.expression] : []));
    return ask("case", !inFunction(ts, checker, n) && !isEntry(ts, checker, n as TS.Expression), n as TS.Expression, f.createArrayLiteralExpression(cases.map((c) => visit(c) as TS.Expression)));
  }
  return undefined;
}

/** Whether something in `n` compares two players, or looks one up, itself or through a function it hands a player to. */
export function asksWhichPlayer(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node, seen = new Set<TS.Node>()): boolean {
  const player = (x: TS.Expression) => isPlayerType(ts, checker, checker.getTypeAtLocation(x));
  if (ts.isCallExpression(n) && looksInTable(ts, checker, n) && player(n.arguments[0])) return true;
  if (inRecord(ts, checker, n) || atPlayer(ts, checker, n)) return true;
  if (ts.isBinaryExpression(n) && n.operatorToken.getText().match(/^[=!]==?$/) && player(n.left) && player(n.right)) return true;
  if (ts.isSwitchStatement(n) && player(n.expression)) return true;
  const to = ts.isCallExpression(n) && n.arguments.some(player) ? ownFunction(ts, checker, n) : undefined;
  if (to && !seen.has(to)) { seen.add(to); if (asksWhichPlayer(ts, checker, to.body, seen)) return true; }
  return !!ts.forEachChild(n, (c) => asksWhichPlayer(ts, checker, c, seen) || undefined);
}

/** Whether a value is a condition of the game (`bring(P1, units.AnyUnit, locations.Shop, ">=", 1)`), or a list of them. */
export function isConditionType(ts: typeof TS, checker: TS.TypeChecker, type: TS.Type): boolean {
  if ((type.isUnion() ? type.types : [type]).some((t) => !!t.getProperty("__condition"))) return true;
  const item = checker.isArrayLikeType(type) ? checker.getIndexTypeOfType(type, ts.IndexKind.Number) : undefined;
  return !!item && isConditionType(ts, checker, item);
}

const isConditionMemo = new WeakMap<TS.Node, boolean>();
/** Whether an expression is a condition of the game, or a list of them. (Asked of the same places again and again.) */
function isConditionHere(ts: typeof TS, checker: TS.TypeChecker, e: TS.Expression): boolean {
  let is = isConditionMemo.get(e);
  if (is === undefined) isConditionMemo.set(e, is = isConditionType(ts, checker, checker.getTypeAtLocation(e)));
  return is;
}

/** What a list or JavaScript itself is asked with, which goes by whether each is true. */
const ASKS_EACH: ReadonlySet<string> = new Set(["every", "some", "filter", "find", "findIndex", "findLast", "findLastIndex"]);
const ASKS_ONE: ReadonlySet<string> = new Set(["String", "Number", "Boolean"]);

/**
 * Whether an expression goes by what a condition of the game says: in a text, compared, given to String(), or a list asked by them
 * (`open.every((c) => c)`). When the script is built a condition is a record, true to JavaScript whatever the game says.
 */
export function asksCondition(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): boolean {
  const is = (x: TS.Expression) => isConditionHere(ts, checker, x);
  if (ts.isTemplateSpan(n)) return is(n.expression);
  if (ts.isBinaryExpression(n)) {
    const k = n.operatorToken.kind;
    // (`c ?? always()`, `c !== undefined`: whether there is one, which JavaScript knows.)
    if (k === ts.SyntaxKind.QuestionQuestionToken || (k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment) || k === ts.SyntaxKind.CommaToken) return false;
    if (!is(n.left) && !is(n.right)) return false;
    const nothing = [n.left, n.right].some((x) => { const { flags } = checker.getTypeAtLocation(x); return (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0; });
    return !nothing;
  }
  if (!ts.isCallExpression(n)) return false;
  if (ts.isIdentifier(n.expression)) return ASKS_ONE.has(n.expression.text) && n.arguments.some(is);
  // (`TEAM.some((p) => bring(p, …))`, `TEAM.filter(held)`: the condition its function gives is what each is asked by.)
  return ts.isPropertyAccessExpression(n.expression) && ASKS_EACH.has(n.expression.name.text)
    && (is(n.expression.expression) || n.arguments.some((a) => checker.getTypeAtLocation(a).getCallSignatures().some((f) => isConditionType(ts, checker, f.getReturnType()))));
}

/** Whether a condition of the game stands where a boolean goes (`const open: boolean = switchIs(…)`, a field or an item typed boolean): what it says there and then is the value. */
export function isConditionAsBoolean(ts: typeof TS, checker: TS.TypeChecker, e: TS.Expression): boolean {
  // (Nor what is called, or whose field is read.)
  const at = e.parent;
  if (((ts.isPropertyAccessExpression(at) || ts.isCallExpression(at)) && at.expression === e) || (ts.isPropertyAccessExpression(at) && at.name === e) || !isConditionHere(ts, checker, e)) return false;
  const wanted = checker.getContextualType(e);
  return !!wanted && !isConditionType(ts, checker, wanted) && (wanted.isUnion() ? wanted.types : [wanted]).some((t) => (t.flags & ts.TypeFlags.BooleanLike) !== 0);
}

const asksInGameMemo = new WeakMap<TS.Node, boolean>();

/** Whether a condition of the game is tested here: in an if, a loop, a `!`, `&&`, `||` or `?:`, or as `asksCondition` and `isConditionAsBoolean` have it. */
function testsCondition(ts: typeof TS, checker: TS.TypeChecker, n: TS.Node): boolean {
  const is = (x: TS.Expression | undefined) => !!x && isConditionHere(ts, checker, x);
  if (ts.isIfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) return is(n.expression);
  if (ts.isForStatement(n) || ts.isConditionalExpression(n)) return is(n.condition);
  if (ts.isPrefixUnaryExpression(n)) return n.operator === ts.SyntaxKind.ExclamationToken && is(n.operand);
  if (asksCondition(ts, checker, n)) return true;
  return (ts.isCallExpression(n) || ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) && isConditionAsBoolean(ts, checker, n);
}

/**
 * Whether a function of the script's own asks what only the game can answer though all it names is known when the script is
 * built, itself or through another of them: whether a player is CurrentPlayer, or whether a condition holds. Called in a program, it is asked there.
 */
export function asksInGame(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): boolean {
  const hit = asksInGameMemo.get(fn);
  if (hit !== undefined) return hit;
  if (seen.has(fn)) return false;
  seen.add(fn);
  const look = (n: TS.Node): boolean => {
    if (asksCurrent(ts, checker, n) || testsCondition(ts, checker, n)) return true;
    if (ts.isCallExpression(n)) {
      if (asksOfCurrent(ts, checker, n)) return true;
      const to = checker.getResolvedSignature(n)?.declaration;
      if (to && ts.isFunctionLike(to) && !to.getSourceFile().isDeclarationFile && asksInGame(ts, checker, to, seen)) return true;
    }
    // (`ps.some(isMe)`: handed on by its name.)
    if (ts.isIdentifier(n)) {
      const decl = declarationOf(ts, checker, n), of = decl && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl));
      return !!of && of !== fn && asksInGame(ts, checker, of, seen);
    }
    return !!ts.forEachChild(n, (c) => look(c) || undefined);
  };
  const { body, parameters } = fn as TS.FunctionLikeDeclaration, found = !!body && (look(body) || (parameters ?? []).some((p) => !!p.initializer && look(p.initializer)));
  if (seen.values().next().value === fn || found) asksInGameMemo.set(fn, found);
  return found;
}

/**
 * Whether all a function of the script's own asks of the game is who CurrentPlayer is (`(p: Player) => (p === P8 ? 5 : 3)`): for one
 * player its answer is known when the script is built.
 */
export function asksOnlyWho(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): boolean {
  if (seen.has(fn)) return true;
  seen.add(fn);
  if (usesGame(ts, checker, fn) || keepsState(ts, checker, fn) || actsInGame(ts, checker, fn)) return false;
  const look = (n: TS.Node): boolean => {
    if (testsCondition(ts, checker, n)) return false;
    const to = ts.isCallExpression(n) ? ownFunction(ts, checker, n) : undefined;
    if (to && !asksOnlyWho(ts, checker, to, seen)) return false;
    return !ts.forEachChild(n, (c) => !look(c) || undefined);
  };
  return look(fn);
}

/** `const alive = () => …`, `function alive() { … }` inside another function: the function, which a second one beside it may call. */
function localFunction(ts: typeof TS, decl: TS.Node): TS.Node | undefined {
  if (ts.isFunctionDeclaration(decl)) return decl.body && !decl.getSourceFile().isDeclarationFile ? decl : undefined;
  if (!ts.isVariableDeclaration(decl) || !decl.initializer || !ts.isVariableDeclarationList(decl.parent) || !(decl.parent.flags & ts.NodeFlags.Const)) return undefined;
  let init = decl.initializer;
  while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
  return ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? init : undefined;
}

/**
 * Whether a function of the script's own only makes a condition of the game, and asks the game nothing itself (`const held = () =>
 * bring(P1, units.AnyUnit, at, ">=", 1)`): it is run when the script is built, and the condition is tested where the call stands.
 */
function makesCondition(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node): boolean {
  const given = checker.getTypeAtLocation(fn).getCallSignatures()[0]?.getReturnType();
  return !!given?.getProperty("__condition") && !asksInGame(ts, checker, fn) && !usesGame(ts, checker, fn, new Set(), true);
}

/**
 * Whether what a function of the script's own does or gives back is known only when the map is played, whatever it is called
 * with: it asks who the program runs for or whether a condition holds (`asksInGame`), or it reads the game or does something
 * there (`usesGame`) and is not one that only makes a condition.
 */
export function answersInGame(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node): boolean {
  return asksInGame(ts, checker, fn) || (usesGame(ts, checker, fn) && !makesCondition(ts, checker, fn));
}

/**
 * Whether a call's answer is such a one (`answersInGame`). A function called by anything but its name, `c.ask()` of a list or a
 * record outside the program, is only run when the script is built: of that one only what it asks counts, which is then refused.
 * Nor is one asked anything that gives nothing back (`run: () => print("one")`) or an action.
 */
export function answeredInGame(ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): boolean {
  const fn = checker.getResolvedSignature(call)?.declaration;
  if (!fn || !ts.isFunctionLike(fn) || !(fn as TS.FunctionLikeDeclaration).body || fn.getSourceFile().isDeclarationFile) return false;
  if (asksInGame(ts, checker, fn)) return true;
  // (As if it named him itself.)
  if (asksOfCurrent(ts, checker, call)) return true;
  const type = checker.getTypeAtLocation(call), none = ts.TypeFlags.VoidLike | ts.TypeFlags.Never;
  if (!ts.isIdentifier(call.expression) || (type.isUnion() ? type.types : [type]).every((t) => t.flags & none) || type.getProperty("then") || givesAction(ts, checker, type)) return false;
  return answersInGame(ts, checker, fn);
}

const usesGameMemo = new WeakMap<TS.Node, boolean>(), besideMemo = new WeakMap<TS.Node, boolean>();

/**
 * Whether a function of the script's own does what only the game can — draws a random number, reads the game, waits,
 * prints — itself or through another of the script's functions: called with values the script knows, it still runs in
 * the game, never when the script is built.
 * `beside`: whatever conditions of the game it makes.
 */
export function usesGame(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>(), beside = false): boolean {
  const memo = beside ? besideMemo : usesGameMemo, hit = memo.get(fn);
  if (hit !== undefined) return hit;
  if (seen.has(fn)) return false;
  seen.add(fn);
  let found = false;
  const look = (n: TS.Node): void => {
    if (found) return;
    if (clockCall(ts, checker, n)) { found = true; return; }
    if (beside && ts.isCallExpression(n) && libraryCallName(ts, checker, n) && checker.getTypeAtLocation(n).getProperty("__condition")) { n.arguments.forEach(look); return; }
    if (ts.isCallExpression(n) && givesUnit(ts, checker, n)) { found = true; return; }
    if (isMemoryElement(ts, checker, n)) { found = true; return; }
    // (`squad.forEach((u) => { if (u) u.hp = 41; })`: a field of a unit made, which an action worked out here has not.)
    if (ts.isPropertyAccessExpression(n) && madeUnit(checker, checker.getTypeAtLocation(n.expression))) { found = true; return; }
    if (ts.isIdentifier(n)) {
      const lib = libraryName(ts, checker, n);
      if (lib && (answeredByGame(ts, checker, n, lib) || READ_CALLS.has(lib) || READ_ARITY.has(lib) || GAME_CELL_ROOTS.has(lib))) { found = true; return; }
      const decl = declarationOf(ts, checker, n);
      if (isTopShared(ts, checker, decl)) { found = true; return; }
      const other = decl && decl !== fn && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl) ?? (classMember(ts, decl) ? decl : undefined) ?? localFunction(ts, decl));
      if (other && usesGame(ts, checker, other, seen, beside)) { found = true; return; }
      return;
    }
    // `new E()`: its fields' first values and its constructor run where the instance is made, its base class's before them.
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression)) {
      const cls = declarationOf(ts, checker, n.expression);
      if (cls && isScriptClass(ts, cls) && usesGame(ts, checker, cls, seen, beside)) { found = true; return; }
    }
    ts.forEachChild(n, look);
  };
  if (ts.isClassDeclaration(fn)) {
    for (const m of fn.members) {
      if ((ts.isPropertyDeclaration(m) && m.initializer && !m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)) || ts.isConstructorDeclaration(m)) look(m);
    }
    const base = fn.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
    const baseDecl = base && ts.isIdentifier(base) ? declarationOf(ts, checker, base) : undefined;
    if (!found && baseDecl && isScriptClass(ts, baseDecl)) found = usesGame(ts, checker, baseDecl, seen, beside);
  } else {
    const { body, parameters } = fn as TS.FunctionLikeDeclaration;
    if (body) look(body);
    // (`(u = createUnit(…)) => …`: a default, worked out at the call.)
    if (body) for (const p of parameters ?? []) if (p.initializer) look(p.initializer);
  }
  memo.set(fn, found);
  return found;
}

const keepsUnitMemo = new WeakMap<TS.Node, boolean>();

/** Whether a function of the script's own goes on with a unit createUnit() makes, itself or in one it calls: worked out when the script is built, there would be none. */
export function keepsUnit(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): boolean {
  const hit = keepsUnitMemo.get(fn);
  if (hit !== undefined) return hit;
  if (seen.has(fn)) return false;
  seen.add(fn);
  let found = false;
  const look = (n: TS.Node): void => {
    if (found) return;
    if (ts.isPropertyAccessExpression(n) && madeUnit(checker, checker.getTypeAtLocation(n.expression))) { found = true; return; }
    if (ts.isCallExpression(n)) {
      if (givesUnit(ts, checker, n)) { found = true; return; }
      const callee = checker.getResolvedSignature(n)?.declaration;
      if (callee && ts.isFunctionLike(callee) && !callee.getSourceFile().isDeclarationFile && keepsUnit(ts, checker, callee, seen)) { found = true; return; }
    }
    ts.forEachChild(n, look);
  };
  const { body, parameters } = fn as TS.FunctionLikeDeclaration;
  if (body) { look(body); for (const p of parameters ?? []) if (p.initializer) look(p.initializer); }
  keepsUnitMemo.set(fn, found);
  return found;
}

/** Whether a type is a player's (`P1`, `u.owner`, `Player | null`), and not a plain number's. */
export function isPlayerType(ts: typeof TS, checker: TS.TypeChecker, type: TS.Type): boolean {
  const NOTHING = ts.TypeFlags.Undefined | ts.TypeFlags.Null;
  const parts = (type.isUnion() ? type.types : [type]).filter((t) => !(t.flags & NOTHING));
  return parts.length > 0 && parts.every((t) => {
    const p = (checker.getBaseConstraintOfType(t) ?? t).getProperty("__kind"), of = p && checker.getTypeOfSymbol(p);
    return !!of && (of.isUnion() ? of.types : [of]).some((x) => x.isStringLiteral() && x.value === "player");
  });
}

/** Whether a value of a type is an action, or a list of them. */
export function givesAction(ts: typeof TS, checker: TS.TypeChecker, t: TS.Type, depth = 0): boolean {
  if (depth > 4) return false;
  if (t.isUnion()) return t.types.some((m) => givesAction(ts, checker, m, depth + 1));
  if (checker.getPropertyOfType(t, "__action")) return true;
  const item = checker.isArrayLikeType(t) ? checker.getIndexTypeOfType(t, ts.IndexKind.Number) : undefined;
  return !!item && givesAction(ts, checker, item, depth + 1);
}

/** Whether a type is what `createUnit()` gives: an action, and the unit it makes or null. */
export function madeUnit(checker: TS.TypeChecker, t: TS.Type): boolean {
  if (t.isUnion()) return t.types.some((m) => madeUnit(checker, m));
  return t.isIntersection() && !!checker.getPropertyOfType(t, "__unit") && !!checker.getPropertyOfType(t, "__action");
}

/** Whether a type is a unit's, or a unit's or null. */
function unitType(checker: TS.TypeChecker, t: TS.Type): boolean {
  return t.isUnion() ? t.types.some((m) => unitType(checker, m)) : !!checker.getPropertyOfType(t, "__unit");
}

/**
 * Whether a call gives a unit the program goes on with: `const u = createUnit(…)`, `if (createUnit(…))`,
 * `guard(createUnit(…))`, and the same of a function of the script's that returns one. The game answers it, so it is never
 * worked out when the script is built. As a statement, in a list of actions, handed to what takes an action or returned
 * as it is, the call is the action it always was.
 */
export function givesUnit(ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): boolean {
  return madeUnit(checker, checker.getTypeAtLocation(call)) && unitPlace(ts, checker, call);
}

/**
 * Whether a declaration is a variable every program of the script shares: `let total = shared(0)` at the top of a file.
 * It holds its value while the map is played, so a program's reading and writing it are the game's, wherever the file is.
 */
export function isTopShared(ts: typeof TS, checker: TS.TypeChecker, decl: TS.Node | undefined): decl is TS.VariableDeclaration & { name: TS.Identifier; initializer: TS.Expression } {
  if (!decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || !decl.initializer) return false;
  if (!ts.isVariableStatement(decl.parent.parent) || !ts.isSourceFile(decl.parent.parent.parent)) return false;
  const call = callIn(ts, decl.initializer);
  return !!call && libraryCallName(ts, checker, call) === "shared";
}

/**
 * The variable every program shares that an expression names: `score`, `state.score` and `state["score"]` through a
 * namespace import, however far in (`game.state.score`). Undefined for anything else.
 */
export function sharedNamed(ts: typeof TS, checker: TS.TypeChecker, e: TS.Node): ReturnType<typeof sharedDecl> {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  if (ts.isIdentifier(e)) return sharedDecl(ts, checker, declarationOf(ts, checker, e));
  if (ts.isPropertyAccessExpression(e)) return ts.isIdentifier(e.name) ? sharedDecl(ts, checker, declarationOf(ts, checker, e.name)) : undefined;
  return ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression) ? sharedField(ts, checker, e.expression, e.argumentExpression.text) : undefined;
}

const sharedDecl = (ts: typeof TS, checker: TS.TypeChecker, d: TS.Node | undefined) => (isTopShared(ts, checker, d) ? d : undefined);

/** The shared variable a file exports as `name`, `of` being what stands for the file (a namespace import, or a pattern that takes one apart). */
export function sharedField(ts: typeof TS, checker: TS.TypeChecker, of: TS.Node, name: string): ReturnType<typeof sharedDecl> {
  let sym = checker.getTypeAtLocation(of).getProperty(name);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  return sharedDecl(ts, checker, sym?.valueDeclaration);
}

const usesSharedMemo = new WeakMap<TS.Node, boolean>();
/** Whether a function of the script's own reads or writes a variable every program shares, itself or through another. */
export function usesShared(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): boolean {
  const known = usesSharedMemo.get(fn);
  if (known !== undefined) return known;
  if (seen.has(fn)) return false;
  seen.add(fn);
  let found = false;
  const look = (n: TS.Node): void => {
    if (found || ts.isTypeNode(n)) return;
    if (ts.isIdentifier(n)) {
      const d = declarationOf(ts, checker, n);
      if (isTopShared(ts, checker, d)) { found = true; return; }
      const other = d && d !== fn && (isScriptFunction(ts, d) ? d : scriptArrow(ts, d));
      if (other && usesShared(ts, checker, other, seen)) found = true;
      return;
    }
    if (ts.isElementAccessExpression(n) && sharedNamed(ts, checker, n)) { found = true; return; }
    ts.forEachChild(n, look);
  };
  ts.forEachChild(fn, look);
  if (found || seen.size === 1) usesSharedMemo.set(fn, found);
  return found;
}

/** The call an initializer is, whatever is written around it: `(shared(0))`, `shared(0) as u8`. */
export function callIn(ts: typeof TS, e: TS.Expression): TS.CallExpression | undefined {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return ts.isCallExpression(e) ? e : undefined;
}

/** Whether a node has a name of its own (`{ score: 1 }`, a parameter, a method): what stands there is no use of a variable. */
const isNamed = (n: TS.Node): n is TS.Node & { name: TS.Node } => "name" in n && !!n.name;

/** The function a node stands in; the file, in none. */
function functionAround(ts: typeof TS, node: TS.Node): TS.Node {
  let n = node.parent;
  while (n.parent && !ts.isFunctionLike(n)) n = n.parent;
  return n;
}

/** A method whose function's answer is a test: `filter((p) => createUnit(p, …))` asks each time whether there was room. */
const ASKING: ReadonlySet<string> = new Set(["filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex"]);

/** Whether a place asks for a unit by its own type (`u: Unit | null`), rather than by one TypeScript worked out from a createUnit() put there first. */
const wantsUnit = (checker: TS.TypeChecker, t: TS.Type | undefined): boolean => !!t && unitType(checker, t) && !madeUnit(checker, t);

function unitPlace(ts: typeof TS, checker: TS.TypeChecker, e: TS.Expression, depth = 0): boolean {
  const p = e.parent, on = (x: TS.Expression) => unitPlace(ts, checker, x, depth + 1);
  if (depth > 32) return true;
  if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertionExpression(p) || ts.isNonNullExpression(p)) return on(p);
  if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return false;
  if (ts.isForStatement(p) && p.condition !== e) return false;
  if (ts.isBinaryExpression(p)) {
    const k = p.operatorToken.kind;
    if (k === ts.SyntaxKind.CommaToken) return p.right === e && on(p);
    // `let a: Action = …; a = createUnit(…)`: as the variable, the cell or the field says.
    if (k === ts.SyntaxKind.EqualsToken && p.right === e) return wantsUnit(checker, checker.getTypeAtLocation(p.left));
    if (p.right === e && (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken)) return on(p);
  }
  if (ts.isConditionalExpression(p) && p.condition !== e) return on(p);
  // Returned as it is, an action until the caller wants the unit; a unit where the function says it gives one, or its answer is a test.
  if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === e)) {
    const fn = functionAround(ts, e);
    const type = (fn as TS.SignatureDeclaration).type;
    if (type) return wantsUnit(checker, checker.getTypeFromTypeNode(type));
    if (!isCallbackArgument(ts, fn)) return false;
    let at: TS.Node = fn;
    while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
    const call = at.parent as TS.CallExpression;
    return ts.isPropertyAccessExpression(call.expression) && ASKING.has(call.expression.name.text);
  }
  if (ts.isParameter(p) && p.type) return wantsUnit(checker, checker.getTypeFromTypeNode(p.type));
  // A step of a generator, which is run when the script is built.
  if (ts.isYieldExpression(p)) return false;
  if (ts.isVariableDeclaration(p) && p.initializer === e) {
    if (p.type) return wantsUnit(checker, checker.getTypeFromTypeNode(p.type));
    if (!ts.isIdentifier(p.name)) return true;
    // `const a = createUnit(…); return [a, setResources(…)];`: a list of actions put together from variables.
    const uses = usesOf(ts, checker, p);
    // (`const u = createUnit(…); …; return u;` makes its unit there, whoever is given it — but what a callback returns goes into a list.)
    // (Not where the function says it gives an action.)
    const returned = (x: TS.Node): boolean => {
      if (ts.isParenthesizedExpression(x.parent)) return returned(x.parent);
      if (!ts.isReturnStatement(x.parent)) return false;
      const fn = functionAround(ts, x), type = (fn as TS.SignatureDeclaration).type;
      return type ? wantsUnit(checker, checker.getTypeFromTypeNode(type)) : !isCallbackArgument(ts, fn) && callerWantsUnit(ts, checker, fn, depth);
    };
    return !uses.length || uses.some((x) => returned(x) || on(x));
  }
  // `{ boss: createUnit(…) }`: as the field is used, where the record's type does not say.
  if ((ts.isPropertyAssignment(p) && p.initializer === e) || ts.isShorthandPropertyAssignment(p)) {
    const wants = checker.getContextualType(e);
    if (wants) return wantsUnit(checker, wants);
    return fieldUses(ts, checker, p).some(on);
  }
  if (ts.isArrayLiteralExpression(p) || ts.isCallExpression(p)) {
    if (ts.isCallExpression(p) && (p.expression === e || libraryCallName(ts, checker, p) === "disabled")) return false;
    return wantsUnit(checker, checker.getContextualType(e));
  }
  return true;
}

/** The script's files, for what is asked of every place a function is called from. */
export const scriptSources = new WeakMap<TS.TypeChecker, readonly TS.SourceFile[]>();
/** Where a name is used in them, by what declares it: found once for all of the script. */
const usesFound = new WeakMap<TS.TypeChecker, Map<TS.Node, readonly TS.Identifier[]>>();
const callersMemo = new WeakMap<TS.Node, boolean>();

/**
 * Whether anything that calls a function goes on with the unit it gives. A helper that keeps its createUnit() in a const
 * and returns it is an action to a script that calls it for one — as a statement, in a trigger's list.
 */
function callerWantsUnit(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, depth: number): boolean {
  const hit = callersMemo.get(fn);
  if (hit !== undefined) return hit;
  const name = (fn as TS.FunctionLikeDeclaration).name ?? (ts.isVariableDeclaration(fn.parent) ? fn.parent.name : undefined);
  if (!name || !ts.isIdentifier(name)) return true;
  // (One that calls itself is asked about its own call: not by that alone.)
  callersMemo.set(fn, false);
  const mine = (n: TS.Identifier): boolean => { const d = declarationOf(ts, checker, n); return d === fn || (!!d && d === fn.parent); };
  const wants = (n: TS.Identifier): boolean => {
    let at: TS.Expression = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? n.parent : n;
    while (ts.isParenthesizedExpression(at.parent) || ts.isNonNullExpression(at.parent)) at = at.parent;
    if (ts.isCallExpression(at.parent) && at.parent.expression === at) return unitPlace(ts, checker, at.parent, depth + 1);
    // Handed on: `players.filter(spawn)` asks, `players.map(spawn)` is a list of actions.
    return ts.isCallExpression(at.parent) && ts.isPropertyAccessExpression(at.parent.expression) && ASKING.has(at.parent.expression.name.text);
  };
  const look = (n: TS.Node): boolean => (ts.isIdentifier(n) && n !== name && n.text === name.text && mine(n) && wants(n)) || !!ts.forEachChild(n, (c) => look(c) || undefined);
  const out = (scriptSources.get(checker) ?? [fn.getSourceFile()]).some(look);
  callersMemo.set(fn, out);
  return out;
}

/** Where a field written in a record is read, in the file it is written in. */
function fieldUses(ts: typeof TS, checker: TS.TypeChecker, field: TS.PropertyAssignment | TS.ShorthandPropertyAssignment): TS.Expression[] {
  const out: TS.Expression[] = [], name = ts.isIdentifier(field.name) || ts.isStringLiteralLike(field.name) ? field.name.text : null;
  const look = (n: TS.Node): void => {
    // (A list's element has the fields of the first record in it, whichever one this is.)
    if (ts.isPropertyAccessExpression(n) && n.name.text === name && (checker.getSymbolAtLocation(n.name)?.declarations?.includes(field) || madeUnit(checker, checker.getTypeAtLocation(n)))) out.push(n);
    ts.forEachChild(n, look);
  };
  if (name !== null) look(field.getSourceFile());
  return out;
}

/** Where a variable is read or written, its declaration aside, in the function or the file it is declared in. */
function usesOf(ts: typeof TS, checker: TS.TypeChecker, decl: TS.VariableDeclaration): TS.Identifier[] {
  const name = (decl.name as TS.Identifier).text, out: TS.Identifier[] = [];
  let scope: TS.Node = decl;
  while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent;
  const look = (n: TS.Node): void => {
    if (ts.isIdentifier(n) && n !== decl.name && n.text === name && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && declarationOf(ts, checker, n) === decl) out.push(n);
    ts.forEachChild(n, look);
  };
  look(scope);
  return out;
}

const actsMemo = new WeakMap<TS.Node, boolean>();

/**
 * Whether a function of the script's own makes an action and lets it go — `setResources(p, "add", n, "ore");` as a
 * statement — itself, in a function it hands to `forEach`, or through another of the script's functions called as a
 * statement. Worked out when the script is built, such a call gives back what the function returns, `undefined` for
 * `function pay(p, n) { setResources(…); }`, and the action it made went nowhere: `pay(P2, 4)` in a program did
 * nothing, and said nothing. So the call is the program's, and its body is walked there as a function declared in the
 * program is. A function that returns its actions (`return setResources(…)`, `return [a, b]`) is still run when the
 * script is built: what it gives stands where the call is.
 */
export function actsInGame(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): boolean {
  const hit = actsMemo.get(fn);
  if (hit !== undefined) return hit;
  if (seen.has(fn)) return false;
  seen.add(fn);
  const isAction = (t: TS.Type): boolean => givesAction(ts, checker, t);
  const strip = (e: TS.Expression): TS.Expression => {
    while (ts.isParenthesizedExpression(e) || ts.isVoidExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    return e;
  };
  /** The function a call reaches when it is one of the script's own: by its name, or through a method or a namespace import. */
  const own = (call: TS.CallExpression): TS.Node | undefined => {
    const callee = strip(call.expression);
    if (ts.isIdentifier(callee)) {
      const decl = declarationOf(ts, checker, callee);
      if (decl && isScriptFunction(ts, decl)) return decl;
      const arrow = decl && scriptArrow(ts, decl);
      if (arrow) return arrow;
    }
    const to = checker.getResolvedSignature(call)?.declaration;
    return to && ts.isFunctionLike(to) && (to as TS.FunctionLikeDeclaration).body && !to.getSourceFile().isDeclarationFile ? to : undefined;
  };
  /** `print(…)`, `select(…)`: a call of the library's that gives nothing back does something in the game all the same. */
  const shows = (call: TS.CallExpression): boolean => showsItself(ts, checker, call);
  /** Whether what nobody keeps — a statement's value, a forEach callback's — is an action, or a call of a function that lets one go. */
  const dropped = (e: TS.Expression): boolean => {
    e = strip(e);
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.CommaToken) return dropped(e.left) || dropped(e.right);
      if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) return dropped(e.right);
      return false;
    }
    if (ts.isConditionalExpression(e)) return dropped(e.whenTrue) || dropped(e.whenFalse);
    // (`x;` of an action a function is handed.)
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) return isAction(checker.getTypeAtLocation(e));
    if (!ts.isCallExpression(e)) return false;
    if (isAction(checker.getTypeAtLocation(e)) || shows(e)) return true;
    const to = own(e);
    return !!to && (actsInGame(ts, checker, to, seen) || showsBack(ts, checker, to));
  };
  /** `xs.forEach((x) => setResources(…))`: forEach throws away what its function gives. */
  const forEachArrow = (n: TS.Node): n is TS.ArrowFunction => {
    if (!ts.isArrowFunction(n) || ts.isBlock(n.body) || !isCallbackArgument(ts, n)) return false;
    let at: TS.Node = n;
    while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
    const call = at.parent as TS.CallExpression;
    return ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "forEach";
  };
  let found = false;
  const look = (n: TS.Node): void => {
    if (found) return;
    // A function written inside is its own business, unless it is handed to forEach and the like, which run it here.
    if (n !== fn && ts.isFunctionLike(n) && !isCallbackArgument(ts, n)) return;
    // (`(m = memory.u32) => { m[0x657000] = 4; }`: the list is known, and what is done with its cells is the game's.)
    if (isMemoryElement(ts, checker, n)) { found = true; return; }
    if (ts.isExpressionStatement(n) && dropped(n.expression)) { found = true; return; }
    if (n !== fn && forEachArrow(n) && dropped(n.body as TS.Expression)) { found = true; return; }
    ts.forEachChild(n, look);
  };
  if ((fn as TS.FunctionLikeDeclaration).body) look(fn);
  // A call whose value is used, `show(x) + 1`: what it shows is lost all the same.
  const whole = (fn as TS.FunctionLikeDeclaration).body;
  const used = (n: TS.Node): void => {
    if (found || (n !== fn && ts.isFunctionLike(n) && !isCallbackArgument(ts, n))) return;
    const to = ts.isCallExpression(n) ? own(n) : undefined;
    if (to && actsInGame(ts, checker, to, seen)) { found = true; return; }
    ts.forEachChild(n, used);
  };
  if (whole) used(fn);
  actsMemo.set(fn, found);
  return found;
}

/** `print(…)`, `select(…)`: a call of the library's that gives nothing back does something in the game all the same. */
const showsItself = (ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): boolean =>
  !!libraryCallName(ts, checker, call) && (checker.getTypeAtLocation(call).flags & ts.TypeFlags.Void) !== 0;

/**
 * Whether a function is an arrow that is one such call, `() => print("t")`, or one that is a call of another: it gives back
 * what it shows, so a call of it as a statement does it (`command.run()`), and only one that throws its value away loses it.
 */
function showsBack(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, depth = 0): boolean {
  let e = (fn as TS.FunctionLikeDeclaration).body as TS.Node | undefined;
  while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e))) e = e.expression;
  if (!e || depth > 8 || !ts.isCallExpression(e)) return false;
  if (showsItself(ts, checker, e)) return true;
  const to = checker.getResolvedSignature(e)?.declaration;
  return !!to && ts.isFunctionLike(to) && !to.getSourceFile().isDeclarationFile && showsBack(ts, checker, to, depth + 1);
}

/**
 * Whether running a call may run a function nobody can say of what it is: one its type alone names, `begin` of a table of
 * `{ begin: () => void }`. What such a one does in the game is found when it has run (`made`), not by reading it.
 */
export function runsUnseen(ts: typeof TS, checker: TS.TypeChecker, call: TS.Node): boolean {
  const seen = new Set<TS.Node>();
  const into = (d: TS.Node | undefined): boolean => {
    if (!d || !ts.isFunctionLike(d) || d.getSourceFile().isDeclarationFile || seen.has(d)) return false;
    seen.add(d);
    const body = (d as TS.FunctionLikeDeclaration).body;
    return !body || look(body);
  };
  const look = (n: TS.Node): boolean => {
    if (ts.isCallExpression(n)) {
      if (into(checker.getResolvedSignature(n)?.declaration)) return true;
      // (`xs.forEach(add)`, `xs.forEach(stage.begin)`: what is handed over is run too.)
      for (const a of n.arguments) if ((ts.isIdentifier(a) || ts.isPropertyAccessExpression(a)) && into(checker.getTypeAtLocation(a).getCallSignatures()[0]?.declaration)) return true;
    }
    return !!ts.forEachChild(n, (c) => look(c) || undefined);
  };
  return look(call);
}

/** Whether an argument is a function of the script's — written there, or named — that acts in the game when it is run (`NAMES.forEach(show)`). */
export function functionActs(ts: typeof TS, checker: TS.TypeChecker, a: TS.Expression): boolean {
  const strip = (e: TS.Expression): TS.Expression => { while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression; return e; };
  const x = strip(a);
  let fn: TS.Node | undefined = ts.isArrowFunction(x) || ts.isFunctionExpression(x) ? x : undefined;
  if (ts.isIdentifier(x)) {
    const d = declarationOf(ts, checker, x);
    if (d && ts.isFunctionDeclaration(d)) fn = d;
    else if (d && ts.isVariableDeclaration(d) && d.initializer) { const i = strip(d.initializer); if (ts.isArrowFunction(i) || ts.isFunctionExpression(i)) fn = i; }
  }
  // One kept in a field (`xs.forEach(util.say)`), or made by a function (`const hi = greet("bob")`): the one its type says it is.
  if (!fn && !ts.isCallExpression(x)) {
    const d = checker.getTypeAtLocation(x).getCallSignatures()[0]?.declaration;
    if (d && ts.isFunctionLike(d) && (d as TS.FunctionLikeDeclaration).body && !d.getSourceFile().isDeclarationFile) fn = d;
  }
  // (`[P1, P2].forEach(pay)`: an action the function gives back, forEach throws away.)
  const run = ts.isCallExpression(a.parent) ? a.parent.expression : undefined;
  const thrown = !!run && ts.isPropertyAccessExpression(run) && run.name.text === "forEach";
  const gives = thrown && fn ? checker.getSignatureFromDeclaration(fn as TS.SignatureDeclaration) : undefined;
  return !!fn && (actsInGame(ts, checker, fn) || showsBack(ts, checker, fn) || (!!gives && givesAction(ts, checker, checker.getReturnTypeOfSignature(gives))));
}

const keepsStateMemo = new WeakMap<TS.Node, boolean>();

/**
 * Whether a function of the script's own changes what outlives a call of it: a variable declared outside the function
 * that writes it (`count += 1` of a `let` at the top of a file; `n += 1` in the function `counter()` gives back, whose
 * `n` is counter's), or a field of `this` outside a constructor — itself, in a function written inside it, or through
 * another of the script's functions. Worked out when the script is built, a call of it in a program would change that
 * once, where the call is written: a loop printing `next()` showed 1, 1, 1 for 1, 2, 3. So such a call is the program's,
 * and the program's own checks say what the game cannot change. A function handed to `forEach` or `map` writing the
 * variables of the function it is written in is that function's own business; a cache filled by a method
 * (`films.set(…)`) is not an assignment, and gives the same answer each time.
 */
export function keepsState(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): boolean {
  const hit = keepsStateMemo.get(fn);
  if (hit !== undefined) return hit;
  if (seen.has(fn)) return false;
  seen.add(fn);
  let found = false;
  const isFunction = (n: TS.Node): n is TS.FunctionLikeDeclaration => ts.isFunctionLike(n) && !!(n as TS.FunctionLikeDeclaration).body;
  /** The function whose variables a write at `at` may change without outliving the call: through the callbacks it is written in. */
  const owner = (at: TS.Node): TS.FunctionLikeDeclaration | undefined => {
    let f: TS.Node | undefined = at.parent;
    while (f && !isFunction(f)) f = f.parent;
    while (f && isCallbackArgument(ts, f)) { f = f.parent; while (f && !isFunction(f)) f = f.parent; }
    return f as TS.FunctionLikeDeclaration | undefined;
  };
  const strip = (e: TS.Expression): TS.Expression => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    return e;
  };
  const outside = (target: TS.Expression, at: TS.Node): boolean => {
    let t = strip(target);
    if (ts.isArrayLiteralExpression(t)) return t.elements.some((x) => outside(ts.isSpreadElement(x) ? x.expression : x, at));
    if (ts.isObjectLiteralExpression(t)) {
      return t.properties.some((p) => ts.isPropertyAssignment(p) ? outside(p.initializer, at) : ts.isShorthandPropertyAssignment(p) ? outside(p.name, at) : ts.isSpreadAssignment(p) && outside(p.expression, at));
    }
    if (ts.isBinaryExpression(t) && t.operatorToken.kind === ts.SyntaxKind.EqualsToken) return outside(t.left, at);
    while (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) t = strip(t.expression);
    const f = owner(at);
    if (t.kind === ts.SyntaxKind.ThisKeyword) {
      // An arrow's `this` is the function's it is written in.
      let g: TS.Node | undefined = f;
      while (g && ts.isArrowFunction(g)) { g = g.parent; while (g && !isFunction(g)) g = g.parent; }
      return !g || !ts.isConstructorDeclaration(g);
    }
    if (!ts.isIdentifier(t)) return false;
    const decl = declarationOf(ts, checker, t);
    if (!decl || decl.getSourceFile() !== at.getSourceFile()) return !!decl;
    return !f || decl.pos < f.pos || decl.end > f.end;
  };
  const other = (decl: TS.Node | undefined): boolean =>
    !!decl && decl !== fn && isFunction(decl) && !decl.getSourceFile().isDeclarationFile && keepsState(ts, checker, decl, seen);
  const look = (n: TS.Node): void => {
    if (found) return;
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && outside(n.left, n)) { found = true; return; }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) && outside(n.operand, n)) { found = true; return; }
    if (ts.isDeleteExpression(n) && outside(n.expression, n)) { found = true; return; }
    if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && other(checker.getResolvedSignature(n)?.declaration)) { found = true; return; }
    if (ts.isIdentifier(n)) {
      const decl = declarationOf(ts, checker, n);
      if (decl && (isScriptFunction(ts, decl) || scriptArrow(ts, decl)) && other(isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl))) { found = true; return; }
      return;
    }
    ts.forEachChild(n, look);
  };
  const body = (fn as TS.FunctionLikeDeclaration).body;
  if (body) look(body);
  keepsStateMemo.set(fn, found);
  return found;
}

const reachesForbiddenMemo = new WeakMap<TS.Node, readonly string[] | null>();

/**
 * The way from a function of the script's own to a library call that must not appear inside a program
 * (`FORBIDDEN_INSIDE`): `["program"]` when its body calls `program()`, `["build", "program"]` when it calls the script's
 * `build()` which does, null when there is none. A call of such a function inside a program names nothing of the game's,
 * so it would be worked out when the script is built — the trigger made once, from the start of the game, whether or not
 * the program ever reaches the call. So it is never hoisted, and the plan refuses it where it is written.
 * A forbidden call anywhere in the body counts, as it does written in a program's own body.
 */
export function reachesForbidden(ts: typeof TS, checker: TS.TypeChecker, fn: TS.Node, seen = new Set<TS.Node>()): readonly string[] | null {
  const hit = reachesForbiddenMemo.get(fn);
  if (hit !== undefined) return hit;
  if (seen.has(fn)) return null;
  const root = seen.size === 0;
  seen.add(fn);
  let found: readonly string[] | null = null;
  const through = (decl: TS.Node | undefined, name: string): void => {
    if (!decl || decl === fn || !ts.isFunctionLike(decl) || !(decl as TS.FunctionLikeDeclaration).body || decl.getSourceFile().isDeclarationFile) return;
    const rest = reachesForbidden(ts, checker, decl, seen);
    if (rest) found = [name, ...rest];
  };
  const look = (n: TS.Node): void => {
    if (found) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const lib = ts.isCallExpression(n) ? libraryCallName(ts, checker, n) : null;
      if (lib && FORBIDDEN_INSIDE.has(lib)) { found = [lib]; return; }
      // A method, a function reached through a namespace import (`more.setup()`), a constructor.
      through(checker.getResolvedSignature(n)?.declaration, calledName(ts, n));
    } else if (ts.isIdentifier(n)) {
      const decl = declarationOf(ts, checker, n);
      through(decl && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl)), n.text);
      return;
    }
    ts.forEachChild(n, look);
  };
  const body = (fn as TS.FunctionLikeDeclaration).body;
  if (body) look(body);
  // (A null found inside another function's search may only be the loop back to that function: a whole search's is kept.)
  if (found || root) reachesForbiddenMemo.set(fn, found);
  return found;
}

/** What a call is written as, for a message: `setup` of `setup()` and of `more.setup()`, `Wave` of `new Wave()`. */
function calledName(ts: typeof TS, call: TS.CallExpression | TS.NewExpression): string {
  let callee: TS.Expression = call.expression;
  while (ts.isParenthesizedExpression(callee) || ts.isNonNullExpression(callee)) callee = callee.expression;
  return ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
}

/** "setup() calls build(), which calls program(), which defines triggers of its own …": what a call that reaches a forbidden one is told. */
export function reachesForbiddenMessage(name: string, chain: readonly string[]): string {
  return `${name}() calls ${chain.map((f) => `${f}()`).join(", which calls ")}, which defines triggers of its own and cannot be used inside program(); call ${name}() at the top of the file instead.`;
}

/** A method, an accessor or a constructor of one of the script's classes: what a call through an instance runs. */
function classMember(ts: typeof TS, decl: TS.Node): boolean {
  return (ts.isMethodDeclaration(decl) || ts.isGetAccessorDeclaration(decl) || ts.isSetAccessorDeclaration(decl) || ts.isConstructorDeclaration(decl)) && !!decl.body && isScriptClass(ts, decl.parent);
}

/** Whether a class is one of the script's own, declared at the top of one of its files: a program may make instances of it. */
export function isScriptClass(ts: typeof TS, decl: TS.Node): decl is TS.ClassDeclaration {
  return ts.isClassDeclaration(decl) && !!decl.name && atTop(ts, decl) && !decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
}

function planOnce(ts: typeof TS, checker: TS.TypeChecker, of: TS.ArrowFunction | TS.FunctionExpression | TS.ClassDeclaration | TS.ExpressionStatement, options: PlanOptions, forced: Set<TS.Node>): ProgramPlan {
  if (ts.isClassDeclaration(of)) return planClassOnce(ts, checker, of, forced);
  if (ts.isExpressionStatement(of)) {
    // A block that holds the statement where it stands: its range the statement's, so that it has a place in the file.
    const body = ts.setTextRange(ts.factory.createBlock([of]), of);
    (body as { parent: TS.Node }).parent = of.parent;
    const plan: ProgramPlan = { root: of, body, hoisted: [], index: new Map(), game: new Set(), consts: new Map(), constList: [], tree: [], errors: [], grows: new Set(), builtLists: new Set(), anew: new Set(), madeAtCall: new Set() };
    return planWithin(ts, checker, plan, undefined, options, forced);
  }
  const arrow = of;
  const plan: ProgramPlan = { arrow, root: arrow.body, body: ts.isBlock(arrow.body) ? arrow.body : undefined as unknown as TS.Block, hoisted: [], index: new Map(), game: new Set(), consts: new Map(), constList: [], tree: [], errors: [], grows: new Set(), builtLists: new Set(), anew: new Set(), madeAtCall: new Set() };
  return planWithin(ts, checker, plan, arrow, options, forced);
}

function planClassOnce(ts: typeof TS, checker: TS.TypeChecker, cls: TS.ClassDeclaration, forced: Set<TS.Node>): ProgramPlan {
  const plan: ProgramPlan = { root: cls, body: ts.factory.createBlock([]), hoisted: [], index: new Map(), game: new Set(), consts: new Map(), constList: [], tree: [], errors: [], grows: new Set(), builtLists: new Set(), anew: new Set(), madeAtCall: new Set() };
  return planWithin(ts, checker, plan, undefined, { parameters: true }, forced);
}

/** Whether what a function gives may be, or hold, the record or the list its parameter `i` is, or one of its rows: not `{ hp: f.hp }`, nor `{ ...f }` of one that has no record in it. */
export function handsBackOf(ts: typeof TS, checker: TS.TypeChecker, functionOf: (call: TS.CallExpression) => TS.FunctionLikeDeclaration | undefined): (fn: TS.FunctionLikeDeclaration, i: number) => boolean {
  const givenBack = new Map<TS.Node, ReadonlySet<TS.Node> | "all">();
  const handsBack = (fn: TS.FunctionLikeDeclaration, i: number): boolean => {
    const p = fn.parameters[Math.min(i, fn.parameters.length - 1)];
    if (!p || !ts.isIdentifier(p.name) || p.dotDotDotToken) return true;
    let back = givenBack.get(fn);
    if (!back) {
      // (While it is asked about itself, anything.)
      givenBack.set(fn, "all");
      const names = new Map<TS.Node, Set<TS.Node>>(fn.parameters.map((q) => [q, new Set([q])])), holds = (t: TS.Type): boolean => { const x = checker.getNonNullableType(t); return !!(x.flags & (ts.TypeFlags.Object | ts.TypeFlags.TypeParameter | ts.TypeFlags.Any)) || (x.isUnion() && x.types.some((y) => !!(y.flags & ts.TypeFlags.Object))); };
      const from = (e: TS.Expression, out: Set<TS.Node>): void => {
        const on = (x: TS.Expression): void => from(x, out), held = (x: TS.Expression): void => { if (holds(checker.getTypeAtLocation(x))) on(x); };
        if (ts.isIdentifier(e)) { const d = ts.isShorthandPropertyAssignment(e.parent) ? checker.getShorthandAssignmentValueSymbol(e.parent)?.valueDeclaration : declarationOf(ts, checker, e); if (d) names.get(owningDeclaration(ts, d))?.forEach((q) => out.add(q)); }
        else if (ts.isElementAccessExpression(e) || ts.isPropertyAccessExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isSpreadElement(e) || ts.isAwaitExpression(e)) on(e.expression);
        else if (ts.isArrayLiteralExpression(e)) e.elements.forEach(on);
        else if (ts.isConditionalExpression(e)) { on(e.whenTrue); on(e.whenFalse); }
        else if (ts.isBinaryExpression(e)) { on(e.left); on(e.right); }
        else if (ts.isObjectLiteralExpression(e)) {
          for (const q of e.properties) {
            if (ts.isPropertyAssignment(q)) held(q.initializer); else if (ts.isShorthandPropertyAssignment(q)) held(q.name);
            else if (ts.isSpreadAssignment(q) && checker.getTypeAtLocation(q.expression).getProperties().some((x) => holds(checker.getTypeOfSymbol(x)))) on(q.expression);
          }
        } else if (ts.isCallExpression(e) || ts.isNewExpression(e)) {
          const own = ts.isCallExpression(e) ? functionOf(e) : undefined;
          if (ts.isPropertyAccessExpression(e.expression)) on(e.expression.expression);
          e.arguments?.forEach((a, k) => { if (!own || handsBack(own, k)) on(a); });
        }
      };
      const given = new Set<TS.Node>();
      const look = (n: TS.Node): void => {
        const name = ts.isVariableDeclaration(n) ? n : undefined, by = name && (ts.isForOfStatement(n.parent.parent) ? n.parent.parent.expression : name.initializer);
        const to = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) ? declarationOf(ts, checker, n.left) : undefined;
        for (const [d, x] of [[name, by], [to, ts.isBinaryExpression(n) ? n.right : undefined]] as const) if (d && x) { const had = names.get(d) ?? new Set<TS.Node>(); from(x, had); names.set(d, had); }
        if (ts.isReturnStatement(n) && n.expression) from(n.expression, given);
        if (!ts.isFunctionLike(n)) ts.forEachChild(n, look);
      };
      if (ts.isBlock(fn.body!)) { ts.forEachChild(fn.body, look); given.clear(); ts.forEachChild(fn.body, look); } else from(fn.body as TS.Expression, given);
      givenBack.set(fn, back = given);
    }
    return back === "all" || back.has(p);
  };
  return handsBack;
}

function planWithin(ts: typeof TS, checker: TS.TypeChecker, plan: ProgramPlan, arrow: TS.ArrowFunction | TS.FunctionExpression | undefined, options: PlanOptions, forced: Set<TS.Node>): ProgramPlan {
  const error = (node: TS.Node, message: string) => plan.errors.push({ node, message });
  const what = options.parameters ? "game()" : "program()";
  if (arrow && !ts.isBlock(arrow.body)) {
    if (!options.parameters) {
      error(arrow.body, "program() takes an arrow with a block body: program(() => { … }).");
      plan.body = ts.factory.createBlock([]);
      return plan;
    }
    plan.expression = arrow.body;
    plan.body = ts.factory.createBlock([]);
  }
  if (arrow && arrow.parameters.length && !options.parameters) error(arrow.parameters[0], "The program's arrow takes no parameters.");
  // A function at the top of a file may be a generator (TrigScript 4): a for…of in a program walks it there.
  if (arrow?.asteriskToken && !(ts.isFunctionDeclaration(arrow as TS.Node) && atTop(ts, arrow as TS.Node))) error(arrow, `A ${what} body cannot be a generator.`);

  /* ── Bindings ── */
  const declare = (node: TS.Node) => plan.game.add(node);
  for (const p of arrow?.parameters ?? []) {
    if (!options.parameters) break;
    // `...xs`: the rest of a call's arguments, an array the call makes (structured.ts, inlineWith).
    if (p.dotDotDotToken && !ts.isIdentifier(p.name)) error(p, "A rest parameter needs a name, for example ...xs: number[].");
    else if (!ts.isIdentifier(p.name)) {
      // `({ label, value }: Props)`: each name taken out is the game's, as a parameter is (a component's props).
      const names = (n: TS.BindingName): void => { if (ts.isIdentifier(n)) return; for (const el of n.elements) if (!ts.isOmittedExpression(el)) { declare(el); names(el.name); } };
      declare(p);
      names(p.name);
    } else declare(p);
  }
  // A class *declared* in the body is the program's, as a function declared there is (see `classItems`); one written as a value is not.
  const isFunctionValue = (n: TS.Node) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isClassExpression(n);
  const collect = (node: TS.Node) => {
    if (isFunctionValue(node)) return;
    // `class Squad { … }`: `new Squad()` is an instance of the program's, so the name is never a value of the script; what its
    // constructor, methods and accessors take are the game's, as a declared function's parameters are.
    if (ts.isClassDeclaration(node)) {
      declare(node);
      for (const m of node.members) if (ts.isConstructorDeclaration(m) || ts.isMethodDeclaration(m) || ts.isAccessor(m)) for (const p of m.parameters) declare(p);
    }
    if (ts.isVariableDeclarationList(node) && !(node.flags & ts.NodeFlags.Const)) for (const d of node.declarations) declare(d);
    // What `catch (e)` takes is an error thrown while the map is played: the game's.
    if (ts.isCatchClause(node) && node.variableDeclaration) declare(node.variableDeclaration);
    // The variable of a for…of is bound per iteration when the loop is unrolled, like a parameter bound to a value.
    if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && ts.isVariableDeclarationList(node.initializer)) for (const d of node.initializer.declarations) declare(d);
    if (ts.isFunctionDeclaration(node)) { declare(node); for (const p of node.parameters) declare(p); }
    // A Map, a Set or a Record keyed by ids of the game, made inside the body, is the program's: it is there to be written
    // while the map is played. One made outside the body is the script's, and a program only looks things up in it.
    if (ts.isVariableDeclaration(node) && node.initializer) {
      let init: TS.Expression = node.initializer;
      while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      if (ts.isNewExpression(init) && ts.isIdentifier(init.expression) && (init.expression.text === "Map" || init.expression.text === "Set")) declare(node);
      else if (ts.isObjectLiteralExpression(init) && checker.getIndexInfosOfType(checker.getTypeAtLocation(node.name)).length > 0) declare(node);
    }
    ts.forEachChild(node, collect);
  };
  collect(plan.root);
  // A `const` list the body stores into — `const hp = [0, 0, 0]; hp[i] = 5`, which TypeScript allows — is an array of the
  // program like a `let` one; a list that is only read stays a value of the script, which a program may still look up in.
  // (`xs.sort();` and `xs.reverse();` on a line of their own too: as a value, `for (const x of xs.sort())`, one the script has is sorted as it is built.)
  const ARRAY_WRITERS = new Set(["push", "pop", "fill", "shift", "unshift", "splice"]);
  // And the methods that give a list's own records.
  const ROW_GIVERS = new Set(["find", "findLast", "at", "filter", "slice"]);
  const SORTERS = new Set(["toSorted", "toReversed", "sort", "reverse"]);
  // And those that hand them to a function, which may write to them.
  const ENTRIES = new Set(["entries", "values"]);
  const ROW_HANDERS = new Set(["forEach", "map", "filter", "some", "every", "find", "findLast", "findIndex", "findLastIndex"]);
  /** `hit(mobs[1])`, `hitAll(mobs)` that goes over them, `mobs.forEach((m) => { m.hp -= 1; })`: a row's field is written in there. */
  const handsRows = (call: TS.CallExpression): void => handedRows(call, (e) => rowsBehind(e, call));
  /** What a call hands to a function that writes to its rows: an argument, the list of a forEach(), and what stands beside a function that does (`each(mobs, (m) => hurt(m, 1))`). */
  const handedRows = (call: TS.CallExpression, each: (e: TS.Expression) => void): void => {
    const fn = functionOf(call), of = call.expression;
    call.arguments.forEach((arg, i) => {
      if (fn && writesRow(fn, i)) each(arg);
      const does = functionNamed(arg), written = does?.parameters.filter((_, k) => writesRow(does, k)) ?? [];
      if (!written.length) return;
      if (fn) for (const beside of call.arguments) { if (beside !== arg && written.some((p) => isRowOf(checker.getTypeAtLocation(p), checker.getTypeAtLocation(beside)))) each(beside); }
      else if (i === 0 && ts.isPropertyAccessExpression(of) && ROW_HANDERS.has(of.name.text) && written.includes(does!.parameters[0])) each(of.expression);
    });
  };
  /** The names whose rows, or a list of them, an expression gives: `mobs` of `mobs.find(…)!`, of `[...mobs]`, and of `best(mobs)`, that gives one of those it was handed. */
  const rowsGiven = (e: TS.Expression, each: (name: TS.Identifier) => void, seen = new Set<TS.Node>(), field?: string): void => {
    const on = (x: TS.Expression): void => rowsGiven(x, each, seen, field);
    const f = fieldAt(ts, checker, e);
    if (f) { rowsGiven(f.on, each, seen, f.key); return; }
    if (ts.isIdentifier(e)) each(e);
    else if (ts.isElementAccessExpression(e) || ts.isPropertyAccessExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isSpreadElement(e)) on(e.expression);
    else if (ts.isArrayLiteralExpression(e)) e.elements.forEach(on);
    else if (ts.isConditionalExpression(e)) { on(e.whenTrue); on(e.whenFalse); }
    else if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) { on(e.left); on(e.right); }
    else if (ts.isObjectLiteralExpression(e)) { // (`{ list: mobs }`; what is spread is copied.)
      if (field !== undefined) for (const p of e.properties) { if (p.name?.getText() !== field) continue; if (ts.isPropertyAssignment(p)) rowsGiven(p.initializer, each, seen); else if (ts.isShorthandPropertyAssignment(p)) each(p.name); }
      else if (ts.isCallExpression(e.parent)) for (const p of e.properties) { if (ts.isPropertyAssignment(p)) on(p.initializer); else if (ts.isShorthandPropertyAssignment(p)) each(p.name); }
    } else if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && (ROW_GIVERS.has(e.expression.name.text) || SORTERS.has(e.expression.name.text) || ENTRIES.has(e.expression.name.text) || e.expression.name.text === "reduce")) on(e.expression.expression);
    else if (ts.isCallExpression(e)) {
      const fn = functionOf(e), type = checker.getTypeAtLocation(e);
      if (!fn || !(type.flags & ts.TypeFlags.Object || type.isUnion())) return;
      // (Not of one that gives a record of its own, `(f) => ({ hp: f.hp })`.)
      e.arguments.forEach((a, i) => { if (isRowOf(type, checker.getTypeAtLocation(a)) && handsBack(fn, i)) on(a); });
      if (seen.has(fn)) return;
      seen.add(fn);
      const given = (n: TS.Node): void => { if (ts.isReturnStatement(n) && n.expression) on(n.expression); else if (!ts.isFunctionLike(n)) ts.forEachChild(n, given); };
      if (ts.isBlock(fn.body!)) given(fn.body); else on(fn.body as TS.Expression);
    }
  };
  const handsBack = handsBackOf(ts, checker, (call) => functionOf(call));
  const written = (node: TS.Node) => {
    if (isFunctionValue(node)) return;
    let target: TS.Expression | undefined;
    // `[xs[0], xs[1]] = [xs[1], xs[0]]`: each place in the pattern is a store of its own.
    const left = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? node.left : undefined;
    if (left && (ts.isArrayLiteralExpression(left) || ts.isObjectLiteralExpression(left))) {
      const places = (e: TS.Node): void => {
        if (ts.isArrayLiteralExpression(e)) e.elements.forEach(places);
        else if (ts.isObjectLiteralExpression(e)) e.properties.forEach((p) => { if (ts.isPropertyAssignment(p)) places(p.initializer); });
        else if (ts.isElementAccessExpression(e) || ts.isPropertyAccessExpression(e)) store(e);
      };
      places(left);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) target = node.left;
    else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) target = node.operand;
    else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && (ARRAY_WRITERS.has(node.expression.name.text) || (/^(sort|reverse)$/.test(node.expression.name.text) && ts.isExpressionStatement(node.parent)))) target = node.expression;
    while (target && (ts.isParenthesizedExpression(target) || ts.isNonNullExpression(target))) target = target.expression;
    // `const ys = SRC; ys.sort();`: a second name for a list that lives on outside, of which the program would sort a copy.
    if (target && ts.isCallExpression(node) && ts.isPropertyAccessExpression(target) && /^(sort|reverse)$/.test(target.name.text) && ts.isIdentifier(target.expression)) {
      const decl = declarationOf(ts, checker, target.expression), of = decl && ts.isVariableDeclaration(decl) && inside(decl) && decl.parent.flags & ts.NodeFlags.Const ? decl.initializer : undefined;
      let root = of;
      while (root && (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root) || ts.isAsExpression(root))) root = root.expression;
      const from = root && ts.isIdentifier(root) ? declarationOf(ts, checker, root) : undefined;
      // (A row by a number of the program's, `T[i]`, is told so where it is sorted.)
      const byGame = (n: TS.Node): boolean => { const d = ts.isIdentifier(n) ? declarationOf(ts, checker, n) : undefined; return (!!d && plan.game.has(d)) || !!ts.forEachChild(n, (c) => byGame(c) || undefined); };
      if (from && !inside(from) && !byGame(of!) && checker.isArrayType(checker.getTypeAtLocation(of!)) && !isTopShared(ts, checker, from)) error(node, `${target.expression.text} is another name for ${of!.getText()}, which was made when the script was built and stays as it is: a program can only ${target.name.text} a copy. Make one: const ${target.expression.text} = [...${of!.getText()}];`);
    }
    store(target);
    // `deck = []`, `foes = foes.filter(…)`: a list given whole may be of another length.
    if (target && ts.isIdentifier(target) && ts.isBinaryExpression(node) && checker.isArrayType(checker.getTypeAtLocation(target))) writeTo(target, true, "length", false);
    // `add(names, t)` where add pushes to its parameter: the array handed over is written, as if the push were here.
    if (ts.isCallExpression(node)) node.arguments.forEach((arg, i) => {
      const how = ts.isIdentifier(arg) ? parameterWrite(node, i) : undefined;
      if (how) writeTo(arg as TS.Identifier, true, how === "grows" ? "push" : undefined, false);
      if (how) writeBehind(arg as TS.Identifier, true, how === "grows" ? "push" : undefined, false, node);
    });
    if (ts.isCallExpression(node)) handsRows(node);
    ts.forEachChild(node, written);
  };
  /** How a function a call names writes its parameter `i`: pushes or pops it ("grows"), stores into it, or not at all. */
  const parameterWrite = (call: TS.CallExpression, i: number): "grows" | "stores" | undefined => {
    let callee: TS.Expression = call.expression;
    while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
    // `rng.shuffle(xs)`: a method, found by what the checker says it is.
    let fn: TS.Node | undefined = ts.isPropertyAccessExpression(callee) ? checker.getSymbolAtLocation(callee.name)?.declarations?.[0] : ts.isIdentifier(callee) ? declarationOf(ts, checker, callee) : undefined;
    if (fn && ts.isVariableDeclaration(fn) && fn.initializer) {
      let init: TS.Expression = fn.initializer;
      // `const add = game((xs, t) => …)` as well as `const add = (xs, t) => …`.
      if (ts.isCallExpression(init) && init.arguments.length === 1) init = init.arguments[0];
      fn = init;
    }
    if (!fn || !(ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isMethodDeclaration(fn)) || !fn.body) return undefined;
    const p = fn.parameters[i];
    if (!p || !ts.isIdentifier(p.name)) return undefined;
    const name = p.name.text;
    let how: "grows" | "stores" | undefined;
    const look = (n: TS.Node): void => {
      if (how === "grows") return;
      let t: TS.Expression | undefined;
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) t = n.left;
      else if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) t = n.operand;
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ARRAY_WRITERS.has(n.expression.name.text)) t = n.expression;
      if (t && (ts.isElementAccessExpression(t) || ts.isPropertyAccessExpression(t))) {
        let root: TS.Expression = t.expression;
        while (ts.isElementAccessExpression(root) || ts.isPropertyAccessExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root)) root = root.expression;
        if (ts.isIdentifier(root) && root.text === name) {
          const member = ts.isPropertyAccessExpression(t) && ts.isIdentifier(t.expression) ? t.name.text : undefined;
          how = member && member !== "fill" && ARRAY_WRITERS.has(member) || member === "length" ? "grows" : (how ?? "stores");
        }
      }
      ts.forEachChild(n, look);
    };
    look(fn.body);
    return how;
  };
  /** The function of the script a call runs, where its name says which. */
  const functionOf = (call: TS.CallExpression): TS.FunctionLikeDeclaration | undefined => {
    const d = checker.getResolvedSignature(call)?.declaration;
    return d && (ts.isFunctionDeclaration(d) || ts.isArrowFunction(d) || ts.isFunctionExpression(d) || ts.isMethodDeclaration(d)) && d.body && !d.getSourceFile().isDeclarationFile ? d : undefined;
  };
  /** The function an argument is, written there or by its name: `hit` of `mobs.forEach(hit)`. */
  const functionNamed = (e: TS.Expression): (TS.FunctionLikeDeclaration & { body: TS.Node }) | undefined => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
    const d = ts.isIdentifier(e) ? declarationOf(ts, checker, e) : undefined, is = d && ts.isVariableDeclaration(d) && d.initializer && (d.parent.flags & ts.NodeFlags.Const) ? d.initializer : d ?? e;
    return (ts.isArrowFunction(is) || ts.isFunctionExpression(is) || ts.isFunctionDeclaration(is)) && is.body && !is.getSourceFile().isDeclarationFile ? is as TS.FunctionLikeDeclaration & { body: TS.Node } : undefined;
  };
  const rowWriters = new Map<TS.Node, boolean>();
  /** Whether a function writes a field of the record its parameter `i` is, or of one in the list it is: itself, through a name of its own or a function it calls. */
  const writesRow = (fn: TS.FunctionLikeDeclaration, i: number): boolean => {
    const p = fn.parameters[i];
    if (!p || !fn.body) return false;
    const known = rowWriters.get(p);
    if (known !== undefined) return known;
    rowWriters.set(p, false);
    const found = !rowWritesIn(fn, p, () => false, () => false);
    rowWriters.set(p, found);
    return found;
  };
  /** Whether a list holds numbers, texts, yes and no: no lists or records. */
  const plainCells = (list: TS.Expression): boolean => { const cell = checker.getIndexTypeOfType(checker.getNonNullableType(checker.getTypeAtLocation(list)), ts.IndexKind.Number); return !!cell && !(checker.getNonNullableType(cell).flags & ts.TypeFlags.Object); };
  const KEYED_WRITERS = new Set(["set", "add", "delete", "clear"]);
  /** Whether an expression is a Map or a Set. */
  const isKeyed = (e: TS.Expression): boolean => { const { symbol } = checker.getNonNullableType(checker.getTypeAtLocation(e)); return !!symbol && (symbol.name === "Map" || symbol.name === "Set") && !!symbol.declarations?.every((d) => d.getSourceFile().isDeclarationFile); };
  /** Goes over the places where a function writes such a field: of its own, and in a function it calls. False where one of the two says no. */
  const rowWritesIn = (fn: TS.FunctionLikeDeclaration, p: TS.ParameterDeclaration, own: () => boolean, called: (by: TS.CallExpression) => boolean): boolean => {
    let found = false;
    const names = new Set<TS.Node>([p]);
    const of = (e: TS.Expression): boolean => { let is = false; rowsGiven(e, (id) => { const d = declarationOf(ts, checker, id); is ||= !!d && names.has(owningDeclaration(ts, d)); }); return is; };
    const look = (n: TS.Node): void => {
      if (found) return;
      if (ts.isVariableDeclaration(n) && n.initializer && of(n.initializer)) names.add(n);
      if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer) && of(n.expression)) names.add(n.initializer.declarations[0]);
      const t = ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? n.left
        : (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) ? n.operand : undefined;
      // (`[a.hp, b.hp] = [b.hp, a.hp]` writes to each place in the pattern.)
      const places = (x: TS.Expression): boolean => (ts.isArrayLiteralExpression(x) ? x.elements.some(places) : (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) && of(x));
      if (t && places(t)) found ||= !own();
      // (`let top = l[0]; for (const m of l) if (…) top = m;`)
      if (t && ts.isIdentifier(t) && ts.isBinaryExpression(n) && of(n.right)) { const d = declarationOf(ts, checker, t); if (d) names.add(owningDeclaration(ts, d)); }
      if (ts.isCallExpression(n)) {
        let hands = false;
        handedRows(n, (e) => { hands ||= of(e); });
        if (hands) found ||= !called(n);
        // (`l.sort(…)` puts the list itself in order; and `Object.assign(l[0], { … })`.)
        if (ts.isPropertyAccessExpression(n.expression)) {
          const on = n.expression.expression, { text } = n.expression.name;
          if ((text === "sort" || text === "reverse") && !ts.isCallExpression(on) && !ts.isArrayLiteralExpression(on) && of(on)) found ||= !own();
          // (`m.tags.push(4)`: a list in the record.)
          // (And `(r) => { r.push(4); }`, the row of a list of lists.)
          if ((ARRAY_WRITERS.has(text) || text === "sort" || text === "reverse") && (fieldAt(ts, checker, on) || (ts.isIdentifier(on) && plainCells(on))) && of(on)) found ||= !own();
          if (text === "assign" && ts.isIdentifier(on) && on.text === "Object" && n.arguments.length && of(n.arguments[0])) found ||= !own();
          // (`m.set(1, 7)`, of a Map or a Set.)
          if (KEYED_WRITERS.has(text) && isKeyed(on) && of(on)) found ||= !own();
        }
      }
      ts.forEachChild(n, look);
    };
    look(fn.body!);
    return !found;
  };
  const COMPARES = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken]);
  /** The lists whose rows a function a call hands them to writes, and those calls. */
  let rowWrites: Map<TS.VariableDeclaration, { name: TS.Identifier; by: TS.CallExpression }[]> | undefined = new Map();
  const asBuilt = new Set<TS.Node>();
  const rowWritten = (list: TS.VariableDeclaration, name: TS.Identifier, by?: TS.CallExpression): void => {
    if (by && rowWrites) rowWrites.set(list, [...rowWrites.get(list) ?? [], { name, by }]);
    else if (!by || !asBuilt.has(list)) writeTo(name, false, undefined, false);
  };
  // What gives the records of a list in a list of its own.
  const COPIERS = new Set(["filter", "slice", "toSorted", "toReversed", "map"]);
  /** By which name of the program's each list `outsideRows` found was copied, and from what. */
  const copiedBy = new Map<TS.Identifier, { by: TS.VariableDeclaration; from: TS.Expression }>();
  /** The list outside the program whose records an expression gives, by whatever names of the program's: `FOES` of `[...FOES].sort(…)`. */
  const outsideRows = (e: TS.Expression, depth = 0): TS.Identifier | undefined => {
    if (depth > 12) return undefined;
    if (ts.isElementAccessExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isSpreadElement(e)) return outsideRows(e.expression, depth + 1);
    if (ts.isArrayLiteralExpression(e)) { for (const x of e.elements) { const of = outsideRows(x, depth + 1); if (of) return of; } return undefined; }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const { text } = e.expression.name, [to] = e.arguments;
      // (`FOES.map((f) => f)`; a map() that gives anything else gives records of its own.)
      const same = text === "map" && !!to && ts.isArrowFunction(to) && !!to.parameters[0] && ts.isIdentifier(to.body) && declarationOf(ts, checker, to.body) === to.parameters[0];
      return same || ROW_GIVERS.has(text) || SORTERS.has(text) ? outsideRows(e.expression.expression, depth + 1) : undefined;
    }
    const d = ts.isIdentifier(e) ? declarationOf(ts, checker, e) : undefined;
    if (!d || !ts.isVariableDeclaration(d) || d.getSourceFile().isDeclarationFile || isTopShared(ts, checker, d)) return undefined;
    if (inside(d)) {
      const loop = ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : undefined, from = loop ?? (ts.isVariableStatement(d.parent.parent) ? d.initializer : undefined), of = from && outsideRows(from, depth + 1);
      if (of && !(loop && from === of) && !copiedBy.has(of)) copiedBy.set(of, { by: d, from: from! });
      return of;
    }
    const row = checker.getIndexTypeOfType(checker.getTypeAtLocation(d.name), ts.IndexKind.Number);
    return row && row.flags & ts.TypeFlags.Object ? e as TS.Identifier : undefined;
  };
  const copied = (of: TS.Identifier, e: TS.Expression): string => `${of.text} was made when the script was built, and a program cannot change its records while the map is played: ${e.getText().length <= 40 ? e.getText() : "this list"} holds them themselves in TypeScript, and here copies of them. Make ${of.text} inside the program, and they are the program's.`;
  /** Where a name is used anywhere in the script. */
  const usedAt = (d: TS.Node): readonly TS.Identifier[] => {
    let all = usesFound.get(checker);
    if (!all) usesFound.set(checker, all = new Map());
    const known = all.get(d);
    if (known) return known;
    const out: TS.Identifier[] = [];
    const look = (n: TS.Node): void => { if (ts.isTypeNode(n) || ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return; if (ts.isIdentifier(n) && n !== (d as TS.NamedDeclaration).name && n.text === ((d as TS.NamedDeclaration).name as TS.Identifier | undefined)?.text && declarationOf(ts, checker, n) === d) out.push(n); ts.forEachChild(n, look); };
    for (const sf of scriptSources.get(checker) ?? [d.getSourceFile()]) look(sf);
    all.set(d, out);
    return out;
  };
  /** Whether the program comes to a place more than once, or more than one does: in a loop, in a function that is not called at one place alone. */
  const comesAgain = (n: TS.Node): boolean => {
    for (let p = n.parent; p && !ts.isSourceFile(p); n = p, p = p.parent) {
      if (ts.isIterationStatement(p, false) && !(ts.isForOfStatement(p) && n === p.expression)) return true;
      if (!ts.isFunctionLike(p)) continue;
      let up: TS.Node = p.parent;
      while (ts.isParenthesizedExpression(up) || ts.isAsExpression(up)) up = up.parent;
      if (ts.isCallExpression(up) && libraryCallName(ts, checker, up) === "program") return false;
      const d = ts.isFunctionDeclaration(p) ? p : ts.isVariableDeclaration(up) ? up : undefined, at = d?.name && ts.isIdentifier(d.name) ? usedAt(d) : [], call = at.length === 1 && ts.isCallExpression(at[0].parent) && at[0].parent.expression === at[0] ? at[0].parent : undefined;
      return !call || (call.pos >= p.pos && call.end <= p.end) || comesAgain(call);
    }
    return false;
  };
  /** Whether the records of a list outside are read, or handed on, anywhere but where `list` copies them, or before that in the same program. `long`: its length as well. */
  const readElsewhere = (of: TS.Identifier, list: TS.Node, long = false): boolean => usedAt(declarationOf(ts, checker, of)!).some((u) => {
    if (u === of || (!long && ts.isPropertyAccessExpression(u.parent) && u.parent.expression === u && u.parent.name.text === "length")) return false;
    for (let p = u.parent; p; p = p.parent) { if (p === plan.root) return u.pos > list.pos; if (ts.isFunctionLike(p)) return true; }
    return true;
  });
  /** Where a value ends up that a name is the start of: `(a.pos)!` is worked out from the `a` in it. */
  const heldBy = (x: TS.Expression): TS.Expression => {
    for (let p = x.parent; ; p = p.parent) {
      if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) || ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) && p.expression === x) x = p;
      else if (ts.isConditionalExpression(p) && x !== p.condition) x = p;
      else return x;
    }
  };
  /** Whether the record a name stands for is read once it is in the list `list` makes: by the name, by another it has, by a list or a record it is in, or by who handed it over. */
  const goesOn = (name: TS.Identifier, list: TS.Node, long = false, seen = new Set<TS.Node>()): boolean => {
    const d = declarationOf(ts, checker, name);
    if (!d || seen.has(d) || !(ts.isVariableDeclaration(d) || ts.isParameter(d))) return false;
    seen.add(d);
    if (ts.isParameter(d) || readElsewhere(name, list, long)) return true;
    const by = ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : d.initializer;
    let on = false;
    if (by) rowsGiven(by, (x) => { on ||= goesOn(x, list, long, seen); });
    return on || usedAt(d).some((u) => {
      if (u.pos >= list.pos) return false;
      const x = heldBy(u), p = x.parent;
      if (!(checker.getNonNullableType(checker.getTypeAtLocation(x)).flags & ts.TypeFlags.Object)) return false;
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.initializer === x && goesOn(p.name, list, long, seen);
      return ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isArrayLiteralExpression(p) || (ts.isBinaryExpression(p) && p.right === x && p.operatorToken.kind === ts.SyntaxKind.EqualsToken)
        || (ts.isCallExpression(p) && x !== p.expression && ts.isPropertyAccessExpression(p.expression) && ["push", "unshift", "splice", "set", "add"].includes(p.expression.name.text));
    });
  };
  plan.apart = (record, list, long = false) => {
    let root = record;
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root) || ts.isAsExpression(root) || ts.isSatisfiesExpression(root)) root = root.expression;
    const d = ts.isIdentifier(root) ? declarationOf(ts, checker, root) : undefined;
    if (!d) return false;
    if (goesOn(root as TS.Identifier, list, long)) return true;
    // (Made anew each time as well, `while (…) { const a = make(); const l = [a]; }`, it is one list of it each time.)
    for (let p = list.parent; p && !(p.pos <= d.pos && d.end <= p.end); p = p.parent) if (ts.isIterationStatement(p, false) || ts.isFunctionLike(p)) return comesAgain(list);
    return false;
  };
  /** Whether something of the one type may be a record in a list of the other, or that record or list itself. */
  const isRowOf = (t: TS.Type, list: TS.Type): boolean => {
    const row = (x: TS.Type): TS.Type => { const y = checker.getNonNullableType(x); return checker.isArrayType(y) ? checker.getIndexTypeOfType(y, ts.IndexKind.Number) ?? y : y; }, a = row(t), b = row(list), whole = checker.getNonNullableType(t);
    const is = (x: TS.Type, of: TS.Type): boolean => !!(of.flags & ts.TypeFlags.Object) && checker.isTypeAssignableTo(x, of);
    // (`number[]` of a `number[][]`, and the list itself handed on.)
    return is(b, a) || (checker.isArrayType(whole) && (is(b, whole) || is(checker.getNonNullableType(list), whole)));
  };
  const rowsBehind = (from: TS.Expression, by?: TS.CallExpression, seen = new Set<TS.Node>()): void => rowsGiven(from, (e) => {
    const raw = declarationOf(ts, checker, e), decl = raw && owningDeclaration(ts, raw);
    if (!decl || !ts.isVariableDeclaration(decl) || !inside(decl) || seen.has(decl)) return;
    seen.add(decl);
    // (A list of records, or a record that has one: `game.mobs`.)
    const type = checker.getTypeAtLocation(decl.name), row = checker.isArrayType(type) ? checker.getIndexTypeOfType(type, ts.IndexKind.Number) : type;
    if (row && row.flags & ts.TypeFlags.Object && row.getProperties().length && ts.isIdentifier(decl.name) && decl.initializer && ts.isVariableStatement(decl.parent.parent) && (row !== type || ts.isObjectLiteralExpression(decl.initializer))) rowWritten(decl, e, by);
    if (ts.isVariableDeclarationList(decl.parent) && ts.isForOfStatement(decl.parent.parent)) rowsBehind(decl.parent.parent.expression, by, seen);
    else if (decl.initializer) rowsBehind(decl.initializer, by, seen);
  }, seen);
  const store = (target: TS.Expression | undefined) => {
    // `grid[y][x] = v`, `waves[i].count++`: a store however deep is a store into the list at the root of it.
    let root: TS.Expression | undefined = target && (ts.isElementAccessExpression(target) || ts.isPropertyAccessExpression(target)) ? target.expression : undefined;
    const direct = !!root && ts.isIdentifier(root);
    while (root && (ts.isElementAccessExpression(root) || ts.isPropertyAccessExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root))) root = root.expression;
    if (target && root && ts.isIdentifier(root) && (ts.isElementAccessExpression(target) || ts.isPropertyAccessExpression(target))) {
      const member = ts.isPropertyAccessExpression(target) ? target.name.text : undefined;
      const atLength = ts.isElementAccessExpression(target) && ts.isPropertyAccessExpression(target.argumentExpression) && target.argumentExpression.name.text === "length"
        && ts.isIdentifier(target.argumentExpression.expression) && target.argumentExpression.expression.text === root.text;
      writeTo(root, direct, member, atLength);
      writeBehind(root, direct, member, atLength);
    } else if (root && ts.isCallExpression(root)) rowsBehind(root); // (`mobs.at(-1)!.hp = 4`, `best(mobs).hp -= 2`)
    // (Whichever way it is reached, a record of a copy of a list outside is the list's own. A cell of the copy, `l[0] = …`, is not.)
    if (target && root && !(direct && checker.isArrayType(checker.getTypeAtLocation(root)))) rowsGiven(root, (name) => {
      const d = declarationOf(ts, checker, name);
      if (!d || !inside(d)) return;
      const of = outsideRows(name), copy = of && copiedBy.get(of);
      if (of && copy && (comesAgain(copy.by) || readElsewhere(of, copy.by))) error(target, copied(of, copy.from));
    });
  };
  /**
   * `for (const d of doors) d.open = true`, `const d = doors.find(…)`, `const d = doors[0]`, `const t = shop`: what is
   * written through such a name is written into the list, or the record, it is of. A name for the whole of one is written
   * as that one is; of a part, a store into the list.
   */
  const writeBehind = (name: TS.Identifier, direct: boolean, member: string | undefined, atLength: boolean, by?: TS.CallExpression, seen = new Set<TS.Node>()) => {
    const decl = declarationOf(ts, checker, name);
    if (!decl || seen.has(decl) || !ts.isVariableDeclaration(decl) || !inside(decl)) return;
    seen.add(decl);
    const loop = ts.isVariableDeclarationList(decl.parent) && ts.isForOfStatement(decl.parent.parent) ? decl.parent.parent.expression : undefined;
    const copies = (e: TS.Expression): boolean => ts.isArrayLiteralExpression(e) || (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && COPIERS.has(e.expression.name.text));
    const behind = (e: TS.Expression | undefined, whole: boolean): void => {
      if (!e) return;
      // (`const o = ms.slice(); o.push(…);`: a list of its own, whose rows alone are the other's.)
      if (whole && direct && copies(e) && checker.isArrayType(checker.getTypeAtLocation(decl.name))) return;
      if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) { behind(e.expression, whole); return; }
      if (ts.isConditionalExpression(e)) { behind(e.whenTrue, whole); behind(e.whenFalse, whole); return; }
      if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) { behind(e.left, whole); behind(e.right, whole); return; }
      if (ts.isElementAccessExpression(e) || ts.isPropertyAccessExpression(e)) { behind(e.expression, false); return; }
      if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && (ROW_GIVERS.has(e.expression.name.text) || SORTERS.has(e.expression.name.text))) { behind(e.expression.expression, false); return; }
      if (ts.isArrayLiteralExpression(e)) { for (const x of e.elements) behind(ts.isSpreadElement(x) ? x.expression : x, false); return; }
      if (ts.isCallExpression(e)) { rowsBehind(e, by); return; }
      if (!ts.isIdentifier(e)) return;
      const list = !whole && by && declarationOf(ts, checker, e);
      if (whole) writeTo(e, direct, member, atLength);
      else if (list && ts.isVariableDeclaration(list) && inside(list) && ts.isVariableStatement(list.parent.parent)) rowWritten(list, e, by || undefined);
      else writeTo(e, false, undefined, false);
      writeBehind(e, whole && direct, whole ? member : undefined, whole && atLength, by, seen);
    };
    behind(loop ?? decl.initializer, !loop);
  };
  /** The array a store reaches, if it is one of the body's: the program's from now on, and one that grows when the store is a push, a pop, a shift, … */
  const writeTo = (root: TS.Identifier, direct: boolean, member: string | undefined, atLength: boolean) => {
    {
      const decl = declarationOf(ts, checker, root);
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer && inside(decl)) {
        const type = checker.getTypeAtLocation(decl.name);
        if (checker.isArrayType(type) || checker.isTupleType(type)) {
          if (plan.consts.has(decl) || asBuilt.has(decl)) forced.add(decl);
          declare(decl);
          // xs.push(v), xs.pop(), shift, unshift, splice, xs.length = n and xs[xs.length] = v are what make an array one that grows.
          if (!direct) return;
          if (member === "push" || member === "pop" || member === "shift" || member === "unshift" || member === "splice" || member === "length" || atLength) plan.grows.add(decl);
        } else {
          // `const shop = { selected: 0 }; shop.selected++` — or a function it is handed writes a field: a record of the
          // program's, as a `let` one is. One only read stays a value of the script.
          let init: TS.Expression = decl.initializer;
          while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
          if (ts.isObjectLiteralExpression(init) && checker.getIndexInfosOfType(type).length === 0) {
            if (plan.consts.has(decl) || asBuilt.has(decl)) forced.add(decl);
            declare(decl);
          }
        }
      }
    }
  };
  const inside = (decl: TS.Node) => { for (let n: TS.Node | undefined = decl; n; n = n.parent) if (n === plan.root) return true; return false; };
  written(plan.root);
  // (And in the functions of the body, which are planned where they stand.)
  const inFunctions = (n: TS.Node, within: boolean): void => {
    if (within && ts.isCallExpression(n)) {
      // (`const h = party[0]; const setup = () => { give(h, "bow"); };`, where give() pushes to a list of its record.)
      n.arguments.forEach((arg, i) => { if (ts.isIdentifier(arg) && !checker.isArrayType(checker.getTypeAtLocation(arg)) && parameterWrite(n, i)) writeBehind(arg, true, undefined, false, n); });
      handsRows(n);
    }
    ts.forEachChild(n, (c) => inFunctions(c, within || isFunctionValue(c)));
  };
  inFunctions(plan.root, false);

  /* ── Hoistability ── */
  const gameCall = new Map<TS.Node, boolean>();
  const isGame = (call: TS.CallExpression) => {
    let hit = gameCall.get(call);
    if (hit === undefined) { hit = isGameCall(checker, call); gameCall.set(call, hit); }
    return hit;
  };
  /** Whether the function given to `forEach` calls the library: an action, a print, anything that is the game's to do. */
  const doesSomething = (fn: TS.ArrowFunction | TS.FunctionExpression): boolean => {
    let at: TS.Node = fn;
    while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
    const call = at.parent as TS.CallExpression;
    if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "forEach") return false;
    let found = false;
    const look = (n: TS.Node) => { if (found) return; if (ts.isCallExpression(n) && libraryCallName(ts, checker, n)) { found = true; return; } ts.forEachChild(n, look); };
    look(fn.body);
    return found;
  };
  const memo = new Map<TS.Node, boolean>();
  const isGameDecl = (decl: TS.Declaration) => plan.game.has(owningDeclaration(ts, decl)) || isTopShared(ts, checker, decl);
  /**
   * Whether a text carries name() or color() — written in (`${name(P2)}`), or a constant made with one: when the script
   * is built it holds a mark in their place (`runtime.ts#textMark`), not the name or the colour code the game fills in.
   */
  const marks = new Map<TS.Node, boolean>();
  const carriesMark = (x: TS.Node): boolean => {
    if (ts.isFunctionLike(x)) return false;
    const hit = marks.get(x);
    if (hit !== undefined) return hit;
    marks.set(x, false);
    let out = false;
    if (ts.isCallExpression(x) && (libraryCallName(ts, checker, x) === "name" || libraryCallName(ts, checker, x) === "color")) out = true;
    else if (ts.isIdentifier(x)) {
      const decl = declarationOf(ts, checker, x);
      out = !!decl && ts.isVariableDeclaration(decl) && !!decl.initializer && (checker.getTypeAtLocation(x).flags & ts.TypeFlags.StringLike) !== 0 && carriesMark(decl.initializer);
    } else out = !!ts.forEachChild(x, (c) => (carriesMark(c) ? true : undefined));
    marks.set(x, out);
    return out;
  };
  /** Whether an expression looks into a text that carries a mark — its length, a character, a search, a comparison — which only the game can answer. */
  const isText = (x: TS.Expression) => (checker.getTypeAtLocation(x).flags & ts.TypeFlags.StringLike) !== 0;
  const readsMark = (n: TS.Node): boolean => {
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && isText(n.expression) && carriesMark(n.expression)) return true;
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && isText(n.expression.expression) && (carriesMark(n.expression.expression) || n.arguments.some((a) => isText(a) && carriesMark(a)))) return true;
    return ts.isBinaryExpression(n) && COMPARES.has(n.operatorToken.kind) && ((isText(n.left) && carriesMark(n.left)) || (isText(n.right) && carriesMark(n.right)));
  };
  /** `bounds(locations.Pen)`: a record of four cells of the game's location table, which a const may hold (`const b = bounds(…)`). */
  const isBoundsCall = (x: TS.Expression): boolean => {
    while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x)) x = x.expression;
    return ts.isCallExpression(x) && libraryCallName(ts, checker, x) === "bounds";
  };
  const holdsBounds = (id: TS.Identifier): boolean => {
    const decl = declarationOf(ts, checker, id);
    return !!decl && ts.isVariableDeclaration(decl) && !!decl.initializer && isBoundsCall(decl.initializer);
  };
  /** `const { left, top } = bounds(…)`: each name one of the cells. */
  const isBoundsEdge = (id: TS.Identifier): boolean => {
    const decl = declarationOf(ts, checker, id);
    if (!decl || !ts.isBindingElement(decl) || !ts.isObjectBindingPattern(decl.parent)) return false;
    const v = decl.parent.parent;
    return ts.isVariableDeclaration(v) && !!v.initializer && isBoundsCall(v.initializer);
  };
  /**
   * `memory.vision.countdown`, `local.camera.x` — a field of one of GAME_CELL_ROOTS, two names down; or `local.player`, one;
   * or an edge of a location, `bounds(…).left` and `b.left` with `const b = bounds(…)`.
   */
  const isGameCell = (n: TS.Node): boolean => {
    if (isMemoryElement(ts, checker, n)) return true;
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && libraryName(ts, checker, n.expression) === "local") return true;
    if (ts.isPropertyAccessExpression(n) && (isBoundsCall(n.expression) || (ts.isIdentifier(n.expression) && holdsBounds(n.expression)))) return true;
    if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && isBoundsEdge(n)) return true;
    if (!ts.isPropertyAccessExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return false;
    const root = n.expression.expression;
    if (!ts.isIdentifier(root)) return false;
    const lib = libraryName(ts, checker, root);
    // `local.selected.hp` is a field of a unit, not a cell: the cell is `local.selected`.
    if (lib === "local" && n.expression.name.text === "selected") return false;
    return !!lib && GAME_CELL_ROOTS.has(lib);
  };
  const makesUnits = (fn: TS.Node): boolean => keepsUnit(ts, checker, fn);
  /** The calls like `xs.forEach((m, i) => { xs[i] = m + 1; })` whose turns are the game's, and not done once as the script is built. */
  const inGame = new Set<TS.Node>();
  const hoistable = (e: TS.Node): boolean => {
    const hit = memo.get(e);
    if (hit !== undefined) return hit;
    let ok = true;
    // JSX is the program's own text, put together in the game (`structured.ts#jsx`), whatever is in it.
    if (hasJsx(ts, e)) { memo.set(e, false); return false; }
    // Inside a function value the syntax is the function's own business; only what it refers to matters.
    const scan = (n: TS.Node): void => {
      if (!ok) return;
      if (ts.isIdentifier(n)) { identifier(n, n.parent); return; }
      // `this` inside an arrow written in a method is the instance the method runs on, which the program has.
      if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) { ok = false; return; }
      if (ts.isElementAccessExpression(n) && sharedNamed(ts, checker, n)) { ok = false; return; }
      ts.forEachChild(n, scan);
    };
    const identifier = (n: TS.Identifier, p: TS.Node) => {
      // A property name is not a value reference — unless it is the library's, reached through a namespace import (`ts.random()`).
      const property = ts.isPropertyAccessExpression(p) && p.name === n;
      if ((ts.isPropertyAssignment(p) && p.name === n) || (ts.isMethodDeclaration(p) && p.name === n) || ts.isQualifiedName(p)) return;
      const lib = libraryName(ts, checker, n);
      if (lib && answeredByGame(ts, checker, n, lib)) { ok = false; return; }
      if (lib && FORBIDDEN_INSIDE.has(lib) && ts.isCallExpression(p.parent) && p.parent.expression === p && property) { ok = false; return; }
      if (lib && FORBIDDEN_INSIDE.has(lib) && ts.isCallExpression(p) && p.expression === n) { ok = false; return; }
      // (`state.total` through a namespace import too, and `state.up()` when up() uses one.)
      if (property) {
        const d = declarationOf(ts, checker, n), fn = d && (isScriptFunction(ts, d) ? d : scriptArrow(ts, d));
        if (isTopShared(ts, checker, d) || (fn && usesShared(ts, checker, fn))) ok = false;
        return;
      }
      const decl = declarationOf(ts, checker, n);
      if (decl && isGameDecl(decl)) { ok = false; return; }
      // A class of the script's own: inside a program, `new C()` is an instance of the program's, whatever its arguments.
      if (decl && isScriptClass(ts, decl)) { ok = false; return; }
      // A function of the script's own that does what only the game can (`range(2, 4)` draws the game's random numbers):
      // run in the game, whatever its arguments.
      const own = decl && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl));
      // (Called, and asking nothing but which player CurrentPlayer is, it answers where the program runs for one: `asksHim`.)
      if (own && ((answersInGame(ts, checker, own) && !(ts.isCallExpression(p) && p.expression === n && asksOnlyWho(ts, checker, own))) || keepsState(ts, checker, own))) { ok = false; return; }
      // One that reaches program() or trigger() (`reachesForbidden`): never run when the script is built from inside a program.
      if (own && reachesForbidden(ts, checker, own)) { ok = false; return; }
      // A function of the script's own kept in an array or a record (`const fs = [a, b]`): the program's functions as
      // values, which it calls with its own values. Handed to a function (`xs.map(sq)`) or called, it is the script's.
      if (decl && (isScriptFunction(ts, decl) || scriptArrow(ts, decl)) && (ts.isArrayLiteralExpression(p) || (ts.isPropertyAssignment(p) && p.initializer === n) || ts.isShorthandPropertyAssignment(p))) { ok = false; return; }
      // A generator is walked by the program's for…of, a copy of its body at each loop: never run when the script is built.
      if (decl && (ts.isFunctionDeclaration(decl) || ts.isFunctionExpression(decl)) && decl.asteriskToken) { ok = false; return; }
    };
    const check = (n: TS.Node): void => {
      if (!ok) return;
      // The cell itself is a value (its handle); an expression around it — `memory.game.frame * 2` — is the program's.
      if (n !== e && isGameCell(n)) { ok = false; return; }
      if (ts.isElementAccessExpression(n) && sharedNamed(ts, checker, n)) { ok = false; return; }
      if (ts.isCallExpression(n) && givesUnit(ts, checker, n)) { ok = false; return; }
      if (ts.isPropertyAccessExpression(n) && madeUnit(checker, checker.getTypeAtLocation(n.expression))) { ok = false; return; }
      // `waves.forEach((w) => createUnit(P2, w.unit, w.count, at))`: nothing of the program is named, but forEach is there for
      // what its function does, and what this one does is the game's. Run when the script is built it would make actions
      // nobody receives, and the line would silently do nothing; it is the program's loop, unrolled.
      // One that asks or reads the game (`TEAM.some((p) => countUnits(p, units.Men) > 0)`) has its answer there as well.
      if (isCallbackArgument(ts, n) && (doesSomething(n) || answersInGame(ts, checker, n))) { ok = false; return; }
      if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) { ok = false; return; }
      if (inGame.has(n)) { ok = false; return; }
      if (isFunctionValue(n)) { if (makesUnits(n) || asksInGame(ts, checker, n)) ok = false; else scan(n); return; }
      if (ts.isIdentifier(n)) {
        // A property name (`obj.name`, `{ name: v }`) is not a value reference.
        identifier(n, n.parent);
        return;
      }
      if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword || ts.isAwaitExpression(n) || ts.isYieldExpression(n)) { ok = false; return; }
      if (clockCall(ts, checker, n)) { ok = false; return; }
      if (readsMark(n)) { ok = false; return; }
      if (asksCondition(ts, checker, n) || (n !== e && ts.isExpression(n) && (ts.isCallExpression(n) || ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) && isConditionAsBoolean(ts, checker, n))) { ok = false; return; }
      // A call of a game() function runs in the game, whatever its arguments are.
      if (ts.isCallExpression(n) && isGame(n)) { ok = false; return; }
      // So does one of a function that changes what outlives the call, a closure's variable or a field (`keepsState`), one
      // that reaches program() or trigger() (`reachesForbidden`), and one that makes an action and lets it go
      // (`actsInGame`: `function pay(p, n) { setResources(…); }`, whose action would go nowhere when the script is built).
      // One handed such a function (`NAMES.forEach(show)`) runs it. And one that reads the game, wherever it is kept
      // (`const alive = () => countUnits(P1, units.Men) > 0` inside the program).
      if (ts.isCallExpression(n) && n.arguments.some((x) => functionActs(ts, checker, x))) { ok = false; return; }
      if (ts.isCallExpression(n)) {
        const callee = checker.getResolvedSignature(n)?.declaration;
        // One that goes on with a unit it makes, wherever it is kept (`Spawner.one(P1)`, an arrow of the program's), runs in the game.
        if (callee && ts.isFunctionLike(callee) && !callee.getSourceFile().isDeclarationFile && makesUnits(callee)) { ok = false; return; }
        if (callee && ts.isFunctionLike(callee) && (callee as TS.FunctionLikeDeclaration).body && !callee.getSourceFile().isDeclarationFile && (answeredInGame(ts, checker, n) || keepsState(ts, checker, callee) || reachesForbidden(ts, checker, callee) || actsInGame(ts, checker, callee))) { ok = false; return; }
      }
      if (ts.isCallExpression(n) && isReadCall(libraryCallName(ts, checker, n), n.arguments.length)) { ok = false; return; }
      // (`CurrentPlayer === HOST`: whether he is the one the program runs for, which only its run knows.)
      if (asksCurrent(ts, checker, n)) { ok = false; return; }
      if (ts.isBinaryExpression(n)) {
        const k = n.operatorToken.kind;
        if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.CommaToken || (k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment)) { ok = false; return; }
      }
      if (ts.isPrefixUnaryExpression(n) && (n.operator === ts.SyntaxKind.ExclamationToken || n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) { ok = false; return; }
      if (ts.isPostfixUnaryExpression(n)) { ok = false; return; }
      // (A `?:` picks its side by what its test is in the game — a condition of the game is a record here, true to
      // JavaScript: the sides are hoisted on their own, and the compiler tests the condition where it stands.)
      if (ts.isConditionalExpression(n)) { ok = false; return; }
      ts.forEachChild(n, check);
    };
    check(e);
    memo.set(e, ok);
    return ok;
  };

  /* ── Lists of the script's own whose rows a function changes as the map is built ── */
  const nameOf = (id: TS.Node): TS.Node | undefined => {
    let d: TS.Node | undefined = ts.isIdentifier(id) ? declarationOf(ts, checker, id) : undefined;
    while (d && ts.isBindingElement(d)) d = d.parent.parent;
    return d;
  };
  const methodOf = (e: TS.Node): string | undefined => (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) ? e.expression.name.text : undefined);
  const isHeld = (n: TS.Node): boolean => ((t) => (t.isUnion() ? t.types : [t]).some((x) => (x.flags & (ts.TypeFlags.Object | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) !== 0))(checker.getTypeAtLocation(n));
  /** Whether a function is written where a list's method is given it, which runs it there and then: `ms.forEach((m) => …)`. */
  const isCallback = (fn: TS.Node): fn is TS.ArrowFunction | TS.FunctionExpression => (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isCallExpression(fn.parent) && fn.parent.arguments[0] === fn && (ROW_HANDERS.has(methodOf(fn.parent) ?? "") || methodOf(fn.parent) === "reduce");
  /** The arrow or function expression `e` is, through parentheses and type assertions. */
  const functionWritten = (e: TS.Node): TS.ArrowFunction | TS.FunctionExpression | undefined => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    return ts.isArrowFunction(e) || ts.isFunctionExpression(e) ? e : undefined;
  };
  const within = (n: TS.Node, of: TS.Node): boolean => n.pos >= of.pos && n.end <= of.end;
  /** The name a function of the body's is declared by. */
  const named = (fn: TS.Node): TS.Node | undefined => {
    if (ts.isFunctionDeclaration(fn)) return fn;
    let p = fn.parent;
    while (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) p = p.parent;
    return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.parent.flags & ts.NodeFlags.Const ? p : undefined;
  };
  /** Whether what a call of a function does is worked out as the script is built, all of it. */
  function runsWhole(fn: TS.Node): boolean { const d = named(fn); return !usesGame(ts, checker, fn) && !actsInGame(ts, checker, fn) && (!within(fn, plan.root) || (!!d && ts.isVariableDeclaration(d) && !plan.game.has(d) && hoistable(d.initializer!))); }
  /** Where a name is used in the body, but for where it is declared. */
  const usesOf = new Map<TS.Node, TS.Identifier[]>();
  const uses = (d: TS.Node): TS.Identifier[] => {
    let out = usesOf.get(d);
    if (!out) {
      const found: TS.Identifier[] = [], look = (n: TS.Node): void => { if (ts.isTypeNode(n)) return; if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && !(ts.isBindingElement(n.parent) && n.parent.initializer !== n) && n !== (d as TS.NamedDeclaration).name && nameOf(n) === d) found.push(n); ts.forEachChild(n, look); };
      // (Of a name of a function outside: in that one.)
      let of: TS.Node = plan.root;
      if (!within(d, plan.root) && (ts.isParameter(d) || ts.isVariableDeclaration(d))) for (let p: TS.Node = d.parent; p; p = p.parent) if (ts.isFunctionLike(p)) { of = p; break; }
      look(of);
      usesOf.set(d, out = found);
    }
    return out;
  };
  const called = (u: TS.Node): TS.CallExpression | undefined => (ts.isCallExpression(u.parent) && u.parent.expression === u ? u.parent : undefined);
  const holds = (n: TS.Node, what: (n: TS.Node) => boolean, stop: (n: TS.Node) => boolean = ts.isFunctionLike): boolean => !!ts.forEachChild(n, (c) => what(c) || (!stop(c) && holds(c, what, stop)) || undefined);
  /**
   * Whether the rows of a list may be written as the script is built, and it stays the script's own (`mobs.forEach((m) => { m.hp -= 1; })`,
   * then `mobs.map((m) => `${m.name}: ${m.hp}`).join()`). The body is walked once, line by line, a turn after the other of a loop that is
   * written out, and what is asked of the list is worked out as the walk gets there (`plan.anew`). So it may where that is what the game
   * does: each write stands where the program comes to every time and as often as it is walked, with what it is given known; and what reads
   * the list before the last of them can be worked out there and then. After it the list is one like any other. Any other list is the program's.
   */
  const writtenAsBuilt = (list: TS.VariableDeclaration, writes: readonly TS.CallExpression[], once_ = false): boolean => {
    // (The records of a list outside, which would be changed once for every walk of the program.)
    if (!once_ && outsideRows(list.initializer!)) return false;
    const names = new Set<TS.Node>([list]), home = inside(list) ? list.parent.parent.parent : plan.root, asking = new Set<TS.Node>();
    // (One that is made and read in a function that runs whole when the script is built is JavaScript's own.)
    for (let p: TS.Node = home; p !== plan.root && p.parent; p = p.parent) if (functionWritten(p) && named(p) && runsWhole(p) && uses(named(p)!).every((u) => !!called(u)?.arguments.every(sure))) return true;
    /** Whether a function of the body's is run whole when the script is built, where it is called: it names nothing of the program's. */
    /**
     * The one call of a function that also does something in the game, a line of its own (`attack();`) that the program comes to once:
     * its body is walked there, as if it stood in place of the call. (In a loop that is written out the turns may share one body.)
     */
    function once(fn: TS.Node): TS.CallExpression | undefined {
      const d = named(fn), all = d ? uses(d) : [], call = all.length === 1 ? called(all[0]) : undefined;
      if (!call || within(call, fn) || runsWhole(fn) || (fn as TS.FunctionLikeDeclaration).asteriskToken) return undefined;
      const waits = !!(fn as TS.FunctionLikeDeclaration).modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword), line = waits ? call.parent : call;
      if ((waits && !ts.isAwaitExpression(line)) || !ts.isExpressionStatement(line.parent)) return undefined;
      for (let p: TS.Node = home; p !== plan.root && p.parent; p = p.parent) if (ts.isIterationStatement(p, false) || isCallback(p)) return undefined;
      for (let p: TS.Node = line.parent.parent; p !== home; p = p.parent) { if (p === plan.root) return undefined; if (ts.isFunctionLike(p) ? !once(p) : !ts.isBlock(p)) return undefined; if (ts.isFunctionLike(p)) break; }
      return call;
    }
    /** Whether a name is of a function outside that is walked at its one call. */
    function inOnceCalled(d: TS.Node): boolean { for (let p: TS.Node = d.parent; p; p = p.parent) if (ts.isFunctionLike(p) && !isCallback(p)) return ts.isFunctionDeclaration(p) || named(p) ? !!once(p) : false; return false; }
    /** Whether a list is one made on the spot, which may be put in order without a word to any other: `[...ms]`, `ms.filter(…)`. */
    function fresh(e: TS.Expression): boolean { while (ts.isParenthesizedExpression(e)) e = e.expression; return ts.isArrayLiteralExpression(e) || ((ts.isNewExpression(e) || ts.isCallExpression(e)) && ts.isIdentifier(e.expression) && e.expression.text === "Array") || (ts.isCallExpression(e) && ["filter", "map", "slice", "concat", "toSorted", "toReversed", "toSpliced", "from"].includes(methodOf(e) ?? "")) || (ts.isCallExpression(e) && (SORTERS.has(methodOf(e) ?? "") || methodOf(e) === "fill") && fresh((e.expression as TS.PropertyAccessExpression).expression)); }
    /** Whether something is worked out when the script is built, where the walk comes to it, and is the same for every player. */
    function sure(n: TS.Node): boolean {
      while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isSpreadElement(n)) n = n.expression;
      if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) || n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword || n.kind === ts.SyntaxKind.NullKeyword) return true;
      if (!ts.isExpression(n) || isGameCell(n)) return false;
      const type = checker.getTypeAtLocation(n);
      if (isConditionType(ts, checker, type)) return false;
      // (Who a player is may be asked, and which of them is CurrentPlayer is the game's to say.)
      if (isPlayerType(ts, checker, type) && namesCurrent(n.getSourceFile().text) && !(ts.isIdentifier(n) && /^P\d+$/.test(libraryName(ts, checker, n) ?? ""))) return false;
      if (ts.isIdentifier(n)) {
        const d = nameOf(n);
        if (d === list) return true;
        if (!d || (!within(d, plan.root) && !inOnceCalled(d))) return n.text === "undefined" || (hoistable(n) && !(d && ts.isVariableDeclaration(d) && d.initializer && ts.isNewExpression(d.initializer)));
        if (asking.has(d)) return false;
        asking.add(d);
        try { return known(d); } finally { asking.delete(d); }
      }
      if (ts.isPropertyAccessExpression(n)) return sure(n.expression);
      if (ts.isElementAccessExpression(n)) return sure(n.expression) && sure(n.argumentExpression);
      if (ts.isTemplateExpression(n)) return n.templateSpans.every((x) => sure(x.expression));
      if (ts.isPrefixUnaryExpression(n)) return n.operator !== ts.SyntaxKind.PlusPlusToken && n.operator !== ts.SyntaxKind.MinusMinusToken && sure(n.operand);
      if (ts.isConditionalExpression(n)) return sure(n.condition) && sure(n.whenTrue) && sure(n.whenFalse);
      if (ts.isArrayLiteralExpression(n)) return n.elements.every(sure);
      if (ts.isObjectLiteralExpression(n)) return n.properties.every((x) => (ts.isPropertyAssignment(x) ? (ts.isIdentifier(x.name) || ts.isStringLiteralLike(x.name)) && sure(x.initializer) : ts.isShorthandPropertyAssignment(x) ? sure(x.name) : ts.isSpreadAssignment(x) && sure(x.expression)));
      if (ts.isBinaryExpression(n)) { const k = n.operatorToken.kind; return !(k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment) && k !== ts.SyntaxKind.CommaToken && k !== ts.SyntaxKind.InstanceOfKeyword && k !== ts.SyntaxKind.InKeyword && sure(n.left) && sure(n.right); }
      // (`new Array(3)`, `Array(3)`)
      if ((ts.isNewExpression(n) || ts.isCallExpression(n)) && ts.isIdentifier(n.expression) && n.expression.text === "Array" && declarationOf(ts, checker, n.expression)?.getSourceFile().isDeclarationFile) return (n.arguments ?? []).every(sure);
      if (!ts.isCallExpression(n) || n.expression.kind === ts.SyntaxKind.SuperKeyword) return false;
      const own = functionOf(n), method = methodOf(n);
      if (own ? !plainly(own) || !runsWhole(own) : ts.isIdentifier(n.expression) ? !hoistable(n.expression) || !!libraryName(ts, checker, n.expression) : !method || (CHANGERS.has(method) && !((SORTERS.has(method) || method === "fill") && fresh((n.expression as TS.PropertyAccessExpression).expression)))) return false;
      if (ts.isPropertyAccessExpression(n.expression) && !(own ? calledOn(n) : sure(n.expression.expression))) return false;
      return n.arguments.every((a) => { const fn = functionNamed(a); return fn ? plainly(fn) && (!within(a, plan.root) || hoistable(a)) : sure(a); });
    }
    /** Whether what a method of the script's is called on is known: also an instance made outside, `const lab = new Upgrades(3)`. */
    function calledOn(call: TS.CallExpression): boolean {
      const of = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined, d = of && ts.isIdentifier(of) ? nameOf(of) : undefined;
      return !of || of.kind === ts.SyntaxKind.ThisKeyword || sure(of) || (!!d && !within(d, plan.root) && ts.isVariableDeclaration(d) && !!(d.parent.flags & ts.NodeFlags.Const) && hoistable(of));
    }
    /** The same of a name of the body's: a constant, what a loop that is written out goes over, what a function called at one place is given. */
    function known(d: TS.Node): boolean {
      if (plan.root === d.parent) return false;
      if (ts.isParameter(d)) {
        const fn = d.parent, i = fn.parameters.indexOf(d);
        if (isCallback(fn)) return methodOf(fn.parent) !== "reduce" && sure(((fn.parent as TS.CallExpression).expression as TS.PropertyAccessExpression).expression);
        const given = (at: TS.CallExpression): boolean => !!at.arguments[i] && !at.arguments.some(ts.isSpreadElement) && sure(at.arguments[i]);
        if (d.initializer || d.dotDotDotToken || setIn(fn, d) || !named(fn)) return false;
        // (One that is run whole at each call may call itself.)
        if (runsWhole(fn)) return uses(named(fn)!).every((u) => within(u, fn) || (!!called(u) && given(called(u)!)));
        return !!once(fn) && given(once(fn)!);
      }
      if (!ts.isVariableDeclaration(d) || !ts.isVariableDeclarationList(d.parent)) return false;
      if (ts.isForOfStatement(d.parent.parent)) return !setIn(d.parent.parent.statement, d) && sure(d.parent.parent.expression);
      if (ts.isForStatement(d.parent.parent)) return counted(d.parent.parent);
      if (plan.game.has(d) || forced.has(d)) return false;
      return !!d.initializer && !!(d.parent.flags & ts.NodeFlags.Const) && ts.isVariableStatement(d.parent.parent) && sure(d.initializer);
    }
    /** Whether a name is given another value in `where`. */
    function setIn(where: TS.Node, d: TS.Node): boolean {
      const itself = (e: TS.Node): boolean => ts.isIdentifier(e) && nameOf(e) === d;
      return holds(where, (n) => (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && (itself(n.left) || holds(n.left, itself))) || ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) && itself(n.operand)), () => false);
    }
    /** Whether a `for` counts between bounds that are known, and its bound is no number a row has: it is written out. */
    function counted(loop: TS.ForStatement): boolean {
      const { initializer, condition, incrementor, statement } = loop;
      if (!initializer || !ts.isVariableDeclarationList(initializer) || initializer.declarations.length !== 1 || !condition || !ts.isBinaryExpression(condition) || !COMPARES.has(condition.operatorToken.kind) || !incrementor) return false;
      const [d] = initializer.declarations, itself = (e: TS.Node): boolean => ts.isIdentifier(e) && nameOf(e) === d, long = condition.right;
      const steady = (ts.isPropertyAccessExpression(long) && long.name.text === "length") || !holds(long, (n) => ts.isIdentifier(n) && names.has(nameOf(n)!), () => false);
      // (One that waits and whose number nothing reads may be a loop of the game in a handler.)
      return !!d.initializer && sure(d.initializer) && itself(condition.left) && steady && sure(long) && (ts.isPostfixUnaryExpression(incrementor) || ts.isPrefixUnaryExpression(incrementor) ? itself(incrementor.operand) : ts.isBinaryExpression(incrementor) && [ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken].includes(incrementor.operatorToken.kind) && itself(incrementor.left) && ts.isNumericLiteral(incrementor.right)) && !setIn(statement, d)
        && (!holds(statement, ts.isAwaitExpression) || holds(statement, itself, () => false));
    }
    /** Whether a function is the script's alone: it reads nothing of the game or the program, and keeps nothing. */
    function plainly(fn: TS.Node, seen = new Set<TS.Node>()): boolean {
      if (seen.has(fn)) return true;
      seen.add(fn);
      const { body, parameters } = fn as TS.FunctionLikeDeclaration;
      if (!body || (fn as TS.FunctionLikeDeclaration).asteriskToken || usesGame(ts, checker, fn) || answersInGame(ts, checker, fn) || actsInGame(ts, checker, fn) || keepsState(ts, checker, fn)) return false;
      const look = (n: TS.Node): boolean => {
        // (`this` of a method is what it is called on, which the call is asked for.)
        if ((n.kind === ts.SyntaxKind.ThisKeyword && !ts.isMethodDeclaration(fn)) || ts.isAwaitExpression(n) || (ts.isIdentifier(n) && libraryName(ts, checker, n) === "CurrentPlayer")) return false;
        const d = ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) ? nameOf(n) : undefined, to = ts.isCallExpression(n) ? functionOf(n) : undefined;
        if (d && !within(d, fn) && within(d, plan.root) && !ts.isFunctionLike(d) && !(ts.isVariableDeclaration(d) && d.initializer && functionWritten(d.initializer)) && !sure(n)) return false;
        return (!to || plainly(to, seen)) && !ts.forEachChild(n, (c) => !look(c) || undefined);
      };
      return look(body) && parameters.every((p) => look(p));
    }
    /** Whether a test is put together of ones that are worked out whole: `!EASY`, `HARD && mobs[1].hp === 2`. */
    const plainTest = (e: TS.Expression): boolean => {
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      if (ts.isPrefixUnaryExpression(e)) return plainTest(e.operand);
      if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return plainTest(e.left) && plainTest(e.right);
      const mixes = (n: TS.Node): boolean => ts.isConditionalExpression(n) || (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) || (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind));
      return !mixes(e) && !holds(e, mixes) && sure(e);
    };
    /** Whether a turn of a loop, or a function, is walked to its end: nothing leaves it but what is known to where it stands, ahead of all that is not run then. */
    const toItsEnd = (body: TS.Node, loop: boolean): boolean => !holds(body, (n) => {
      if (loop ? !ts.isContinueStatement(n) && !ts.isBreakStatement(n) && !ts.isReturnStatement(n) && !ts.isThrowStatement(n) && !ts.isYieldExpression(n) : !ts.isReturnStatement(n)) return false;
      if ((n as TS.BreakOrContinueStatement).label) return true;
      let inner = false;
      for (let p = n.parent; p !== body.parent; p = p.parent) {
        if (ts.isIterationStatement(p, false) || (ts.isSwitchStatement(p) && ts.isBreakStatement(n))) { if (ts.isReturnStatement(n) || ts.isThrowStatement(n)) return true; inner = true; break; }
        if (ts.isIfStatement(p) ? !plainTest(p.expression) : !ts.isBlock(p)) return true;
      }
      return loop && !inner && !ts.isContinueStatement(n);
    });
    /** Whether the program comes to something every time and as often as the walk does, from the list's block on. */
    const straight = (w: TS.Node): boolean => {
      for (let n = w, p = w.parent; p !== home; n = p, p = p.parent) {
        if (!p || p === plan.root.parent) return false;
        if (ts.isForOfStatement(p) || ts.isForStatement(p)) {
          if (p.statement !== n) { if (!ts.isForOfStatement(p)) return false; continue; }
          if (!(ts.isForStatement(p) ? counted(p) : ts.isVariableDeclarationList(p.initializer) && sure(p.expression)) || !toItsEnd(p.statement, true)) return false;
        } else if (ts.isIfStatement(p)) { if (n !== p.expression && !plainTest(p.expression)) return false; }
        else if (ts.isFunctionLike(p)) {
          if (isCallback(p)) { if ((methodOf(p.parent) !== "forEach" && !(methodOf(p.parent) === "map" && sure(p.parent))) || !sure(((p.parent as TS.CallExpression).expression as TS.PropertyAccessExpression).expression) || (ts.isBlock(p.body) && !endsLast(p.body))) return false; continue; }
          const d = named(p), one = once(p);
          if (one) { const { body } = p as TS.FunctionLikeDeclaration; return (!body || !ts.isBlock(body) || (endsLast(body) && !holds(body, ts.isThrowStatement))) && straight(one); }
          return !!d && runsWhole(p) && uses(d).every((u) => { const call = called(u); return !!call && !within(call, p) && call.arguments.every(sure) && straight(call); });
        } else if (ts.isBinaryExpression(p)) { if (n === p.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)) return false; }
        else if (ts.isConditionalExpression(p)) { if ((n !== p.condition && !ts.isExpressionStatement(p.parent)) || !plainTest(p.condition)) return false; }
        // (A switch on something known: the one case is walked, where nothing but the end of a case leaves it.)
        else if (ts.isSwitchStatement(p)) { if (n !== p.expression && !(sure(p.expression) && p.caseBlock.clauses.every((c) => ts.isDefaultClause(c) || sure(c.expression)) && !breaksOff(p.caseBlock))) return false; }
        else if (ts.isTryStatement(p)) { if (n !== p.tryBlock || !calm(p.tryBlock)) return false; }
        else if (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) || ts.isCallExpression(p)) { if (p.flags & ts.NodeFlags.OptionalChain) return false; }
        else if (!ts.isBlock(p) && !ts.isCaseBlock(p) && !ts.isCaseOrDefaultClause(p) && !ts.isExpressionStatement(p) && !ts.isReturnStatement(p) && !ts.isTemplateSpan(p) && !ts.isTemplateExpression(p) && !ts.isVariableDeclaration(p) && !ts.isVariableDeclarationList(p) && !ts.isVariableStatement(p)
          && !ts.isParenthesizedExpression(p) && !ts.isNonNullExpression(p) && !ts.isAsExpression(p) && !ts.isPrefixUnaryExpression(p) && !ts.isArrayLiteralExpression(p) && !ts.isObjectLiteralExpression(p) && !ts.isPropertyAssignment(p) && !ts.isAwaitExpression(p) && !ts.isSpreadElement(p)) return false;
      }
      return true;
    };
    /** Whether a break leaves a case on the way, `if (…) break;`. */
    const breaksOff = (block: TS.Node): boolean => holds(block, (n) => ts.isBreakStatement(n) && !(ts.isCaseOrDefaultClause(n.parent) || (ts.isBlock(n.parent) && ts.isCaseOrDefaultClause(n.parent.parent))), (n) => ts.isFunctionLike(n) || ts.isIterationStatement(n, false) || ts.isSwitchStatement(n));
    /** Whether nothing in it throws, nor in what it calls. */
    const calm = (n: TS.Node, seen = new Set<TS.Node>()): boolean => !holds(n, (x) => {
      if (ts.isThrowStatement(x)) return true;
      const fn = ts.isCallExpression(x) ? functionOf(x) : undefined;
      return !!fn && !seen.has(fn) && !calm(fn.body!, seen.add(fn));
    }, () => false);
    const endsLast = (body: TS.Block): boolean => { const last = body.statements[body.statements.length - 1]; return !holds(body, (n) => ts.isReturnStatement(n) && n !== last) || toItsEnd(body, false); };
    /** When a place is run: where it stands in the list's block, or where the one call it is in does and then where in that body. */
    const when = (n: TS.Node, at: number): number[] | undefined => {
      for (let p = n.parent; p && p !== home; p = p.parent) if (ts.isFunctionLike(p) && !isCallback(p)) { const one = once(p), up = one && when(one, one.end); return up && [...up, at]; }
      return [at];
    };
    const after = (a: readonly number[], b: readonly number[]): boolean => { const i = a.findIndex((x, k) => x !== b[k]); return i >= 0 && i < b.length && a[i] > b[i]; };
    const latest = (of: readonly number[][]): number[] => of.reduce((a, b) => (after(b, a) ? b : a), [0]);
    /** When something is run, at the latest: a function's body where it is called, a loop's at its end. */
    const lastOf = (n: TS.Node): number[] => {
      let end = n.end;
      for (let p = n.parent; p && p !== home; p = p.parent) {
        if (ts.isIterationStatement(p, false)) end = p.end;
        else if (isCallback(p)) end = p.parent.end;
        if (!ts.isFunctionLike(p) || isCallback(p)) continue;
        const one = once(p), d = named(p);
        if (one) return [...when(one, one.end)!, end];
        if (d) return latest(uses(d).filter((u) => !within(u, p)).map(lastOf));
      }
      return [end];
    };
    // `prep(ts)`, called once as a line of its own, that changes the rows by helpers and does something in the game too: its lines are walked where it is called.
    const inOnce = (w: TS.CallExpression): boolean => {
      const fn = functionOf(w);
      // (`each(fs, (f) => up(f))`: what it is handed to do is not a line of its own.)
      if (!fn || runsWhole(fn) || once(fn) !== w || fn.parameters.some((p) => checker.getSignaturesOfType(checker.getNonNullableType(checker.getTypeAtLocation(p)), ts.SignatureKind.Call).length)) { lines.push(w); return true; }
      return fn.parameters.every((p, i) => !writesRow(fn, i) || (ts.isIdentifier(p.name) && !p.initializer && !p.dotDotDotToken && rowWritesIn(fn, p, () => false, inOnce)));
    };
    const lines: TS.CallExpression[] = [];
    if (once_ || !writes.every((w) => { const had = lines.length; return inOnce(w) && lines.length > had; })) lines.splice(0, lines.length, ...writes);
    writes = lines;
    if (!writes.every((w) => straight(w))) return false;
    if (once_) return true;
    const last = latest(writes.map(lastOf));
    // (A list that is made again, in each turn of a loop or at each call, is another one for the functions around that read it.)
    let anew = false;
    for (let p: TS.Node = home; p !== plan.root && p.parent; p = p.parent) if (ts.isIterationStatement(p, false) || (ts.isFunctionLike(p) && p !== plan.root)) anew = true;
    /** Whether something is only ever run after the last write. */
    const late = (n: TS.Node, seen = new Set<TS.Node>()): boolean => {
      const at = when(n, n.pos);
      if (at) return after(at, last);
      for (let p = n.parent; p && p !== home; p = p.parent) if (ts.isFunctionLike(p) && !isCallback(p)) {
        const d = named(p), one = once(p);
        if (one) return late(one, seen);
        if (anew && !runsWhole(p)) return false;
        if (!d) return late(p, seen);
        if (seen.has(d)) return true;
        seen.add(d);
        return uses(d).every((u) => late(u, seen));
      }
      return false;
    };
    /** Whether something is walked in its turn, where it is run. */
    const here = (n: TS.Node): boolean => {
      for (let p = n.parent; p && p !== home; p = p.parent) if (ts.isFunctionLike(p) && !isCallback(p)) {
        const d = named(p), one = once(p);
        if (one) return here(one);
        return !!d && runsWhole(p) && uses(d).map(called).every((call) => !!call && !within(call, p) && here(call));
      }
      return true;
    };
    const readAll = (d: TS.Node): boolean => names.has(d) || (names.add(d), uses(d).every(reads));
    /** Whether a use of the list, or of a name for it or a row of it, is one that may be: after the last write, or worked out where it stands. */
    const reads = (u: TS.Node): boolean => {
      if (late(u)) return true;
      if (!here(u)) return false;
      // (In a function that is run whole: what it gives alone is seen.)
      for (let p = u.parent; p && p !== home; p = p.parent) if (ts.isFunctionLike(p) && !isCallback(p) && runsWhole(p)) return uses(named(p)!).every((x) => { const call = called(x); return !!call && (within(call, p) || (call.arguments.every(sure) && (!isHeld(call) || reads(call)))); });
      let e = u;
      for (let p = e.parent; ; e = p, p = e.parent) {
        if (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isSpreadElement(p) || ts.isArrayLiteralExpression(p) || ts.isSpreadAssignment(p) || ts.isPropertyAssignment(p) || ts.isObjectLiteralExpression(p) || (ts.isElementAccessExpression(p) && p.expression === e)) continue;
        if (!isHeld(e)) return sure(e);
        if (ts.isPropertyAccessExpression(p)) {
          if (!ts.isCallExpression(p.parent) || p.parent.expression !== p) continue;
          p = p.parent;
          const [to] = (p as TS.CallExpression).arguments, fn = to && isCallback(to) ? to : undefined;
          if (CHANGERS.has(methodOf(p)!) && !(SORTERS.has(methodOf(p)!) && fresh(e as TS.Expression))) return false;
          if (methodOf(p) === "forEach") return sure(e) && (writes.includes(p as TS.CallExpression) || !fn || !fn.parameters[0] || readAll(fn.parameters[0]));
          continue;
        }
        if (ts.isCallExpression(p) && p.expression !== e) {
          const fn = functionOf(p), at = p.arguments.indexOf(e as TS.Expression);
          if (writes.includes(p) && handsOn(p)) return sure(e);
          if (fn && !runsWhole(fn) && once(fn) === p && at >= 0 && ts.isIdentifier(fn.parameters[at]?.name)) return sure(e) && readAll(fn.parameters[at]);
          if (!(fn ? plainly(fn) && runsWhole(fn) : sure(p))) return false;
          if (ts.isExpressionStatement(p.parent)) return sure(p);
          continue;
        }
        if (ts.isConditionalExpression(p) && p.condition !== e) continue;
        if (ts.isBinaryExpression(p)) { const k = p.operatorToken.kind; if (k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.AmpersandAmpersandToken) continue; return COMPARES.has(k) && sure(p); }
        if (ts.isArrowFunction(p) && isCallback(p)) { p = p.parent; continue; }
        if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === e)) {
          // (Of a method's function: what the method gives. One that is run whole was seen to above.)
          let f: TS.Node = p;
          while (!ts.isFunctionLike(f)) f = f.parent;
          if (!isCallback(f)) return false;
          e = p = f.parent;
          continue;
        }
        if (ts.isVariableDeclaration(p)) return !!(p.parent.flags & ts.NodeFlags.Const) && sure(e) && readAll(p);
        if (ts.isForOfStatement(p)) return ts.isVariableDeclarationList(p.initializer) && sure(e) && readAll(p.initializer.declarations[0]);
        return (ts.isIfStatement(p) || ts.isPrefixUnaryExpression(p) || ts.isExpressionStatement(p) || ts.isConditionalExpression(p) || ts.isTemplateSpan(p)) && sure(e);
      }
    };
    /**
     * `each([a, b], (f) => heal(f, 3))`, of an each() that goes over what it is given, hands every one on and does something in the game too: it is
     * walked at each call, and what it hands on is worked out there. Only of one that goes the same way every time, and asks no more of the rows
     * than that and a field where it stands.
     */
    function handsOn(w: TS.CallExpression): boolean {
      const fn = functionOf(w), body = fn?.body;
      if (!fn || !body || !ts.isBlock(body) || fn.asteriskToken || (runsWhole(fn) && w.arguments.every((a) => { const f = functionNamed(a); return !f || plainly(f); })) || ts.isMethodDeclaration(fn) || fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return false;
      if (w.arguments.length !== fn.parameters.length || holds(body, (n) => ts.isReturnStatement(n) && n !== body.statements[body.statements.length - 1])) return false;
      const does = new Set<TS.Node>(), rows = new Set<TS.Node>(), turns = new Set<TS.Node>(), counts = new Set<TS.Node>();
      for (const [i, p] of fn.parameters.entries()) {
        if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken || setIn(fn, p)) return false;
        const f = functionNamed(w.arguments[i]);
        if (f) { if (!carries(f)) return false; does.add(p); }
        else if (checker.getTypeAtLocation(p.name).flags & ts.TypeFlags.Object) { if (!rowWritesIn(fn, p, () => false, () => false)) return false; rows.add(p); }
      }
      if (!does.size || !rows.size) return false;
      const of = (e: TS.Node, all: ReadonlySet<TS.Node>): boolean => ts.isIdentifier(e) && all.has(nameOf(e)!);
      /** Whether a loop is over all of the list, each in its turn; and what it goes by. */
      const goesOver = (p: TS.Node): boolean => {
        if (ts.isForOfStatement(p)) { const d = ts.isVariableDeclarationList(p.initializer) ? p.initializer.declarations[0] : undefined; if (!d || !of(p.expression, rows) || !toItsEnd(p.statement, true)) return false; turns.add(d); return true; }
        if (ts.isForStatement(p)) {
          const d = p.initializer && ts.isVariableDeclarationList(p.initializer) && p.initializer.declarations.length === 1 ? p.initializer.declarations[0] : undefined, c = p.condition;
          if (!d?.initializer || !ts.isNumericLiteral(d.initializer) || !c || !ts.isBinaryExpression(c) || c.operatorToken.kind !== ts.SyntaxKind.LessThanToken || !of(c.left, new Set([d])) || !ts.isPropertyAccessExpression(c.right) || c.right.name.text !== "length" || !of(c.right.expression, rows)) return false;
          if (!p.incrementor || !ts.isPostfixUnaryExpression(p.incrementor) || p.incrementor.operator !== ts.SyntaxKind.PlusPlusToken || setIn(p.statement, d) || !toItsEnd(p.statement, true)) return false;
          counts.add(d);
          return true;
        }
        const call = isCallback(p) ? p.parent as TS.CallExpression : undefined, on = call && ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : undefined, d = call && (p as TS.ArrowFunction).parameters[0];
        if (!call || !on || !d || methodOf(call) !== "forEach" || !of(on, rows) || holds((p as TS.ArrowFunction).body, ts.isReturnStatement)) return false;
        turns.add(d);
        return true;
      };
      /** Whether the function comes to a line every time. */
      const always = (n: TS.Node): boolean => { for (let p = n.parent; p !== body; p = p.parent) if (!ts.isBlock(p) && !ts.isExpressionStatement(p) && !goesOver(p) && !(ts.isIfStatement(p) && !holds(p.expression, asksElse, () => false) && !asksElse(p.expression)) && !(ts.isForStatement(p) && counted(p) && toItsEnd(p.statement, true)) && !(ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && methodOf(p) === "forEach")) return false; return true; };
      const asksElse = (x: TS.Node): boolean => { const d = ts.isIdentifier(x) && !(ts.isPropertyAccessExpression(x.parent) && x.parent.name === x) ? nameOf(x) : undefined; return !!d && !rows.has(d) && !turns.has(d) && !sure(x); };
      const row = (e: TS.Node): boolean => of(e, turns) || (ts.isElementAccessExpression(e) && of(e.expression, rows) && (ts.isNumericLiteral(e.argumentExpression) || of(e.argumentExpression, counts)));
      const fine = (n: TS.Node): boolean => {
        const d = ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) ? nameOf(n) : undefined, p = n.parent;
        if (d && does.has(d)) {
          if (ts.isCallExpression(p) && p.expression !== n) return methodOf(p) === "forEach" && of((p.expression as TS.PropertyAccessExpression).expression, rows) && ts.isExpressionStatement(p.parent) && always(p);
          return ts.isCallExpression(p) && (ts.isExpressionStatement(p.parent) || (ts.isArrowFunction(p.parent) && p.parent.body === p)) && always(p) && p.arguments.every(row);
        }
        if (d && (rows.has(d) || turns.has(d)) && !((ts.isVariableDeclaration(p) || ts.isParameter(p)) && p.name === n)) {
          const e = ts.isElementAccessExpression(p) && p.expression === n ? p : n, up = e.parent;
          if (rows.has(d) && e === n) return (ts.isPropertyAccessExpression(p) && (p.name.text === "length" || (p.name.text === "forEach" && ts.isCallExpression(p.parent)))) || (ts.isForOfStatement(p) && p.expression === n && goesOver(p));
          if (!row(e)) return turns.has(d) && ts.isElementAccessExpression(e) && ts.isNumericLiteral(e.argumentExpression);
          return ts.isPropertyAccessExpression(up) || (ts.isElementAccessExpression(up) && up.expression === e && ts.isNumericLiteral(up.argumentExpression)) || (ts.isCallExpression(up) && of(up.expression, does));
        }
        return !ts.forEachChild(n, (c) => !fine(c) || undefined);
      };
      // (Its loops first, which say what goes by.)
      const loops = (n: TS.Node): void => { goesOver(n); ts.forEachChild(n, loops); };
      loops(body);
      return fine(body);
    }
    /** Whether what such a function is handed changes the rows it gets by lines of its own that call helpers, `(f) => { heal(f, 3); print("x"); }`, each come to every time. */
    function carries(f: TS.FunctionLikeDeclaration & { body: TS.Node }): boolean {
      if (f.asteriskToken || f.modifiers?.length || !f.parameters.length || !f.parameters.every((p) => ts.isIdentifier(p.name) && !p.initializer && !p.dotDotDotToken && !setIn(f, p) && rowWritesIn(f, p, () => false, () => true))) return false;
      const handed = (e: TS.Node): boolean => ts.isIdentifier(e) && f.parameters.some((p) => p === nameOf(e));
      const asksElse = (x: TS.Node): boolean => { const d = ts.isIdentifier(x) && !(ts.isPropertyAccessExpression(x.parent) && x.parent.name === x) ? nameOf(x) : undefined; return !!d && !handed(x) && !sure(x); };
      const change = (n: TS.CallExpression): boolean => {
        const fn = functionOf(n);
        if (!fn || !plainly(fn) || !runsWhole(fn) || !n.arguments.every((a) => handed(a) || (ts.isPropertyAccessExpression(a) && handed(a.expression)) || sure(a)) || (n.parent !== f && !ts.isExpressionStatement(n.parent))) return false;
        for (let p: TS.Node = n.parent; p !== f; p = p.parent) if (!ts.isBlock(p) && !ts.isExpressionStatement(p) && !(ts.isIfStatement(p) && !asksElse(p.expression) && !holds(p.expression, asksElse, () => false))) return false;
        return true;
      };
      const fine = (n: TS.Node): boolean => {
        if (ts.isReturnStatement(n) || ts.isAwaitExpression(n) || ts.isFunctionLike(n) || ts.isThrowStatement(n)) return false;
        if (ts.isCallExpression(n)) { let hands = false; handedRows(n, () => { hands = true; }); if (hands || n.arguments.some(handed)) return change(n); }
        if (handed(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n) && !(ts.isElementAccessExpression(n.parent) && n.parent.expression === n && ts.isNumericLiteral(n.parent.argumentExpression))) return false;
        return !ts.forEachChild(n, (c) => !fine(c) || undefined);
      };
      return fine(f.body);
    }
    if (!sure(list.initializer!) || !uses(list).every(reads)) return false;
    /** Whether a call that changes rows can be made, whole, as the script is built. */
    return writes.every((w) => {
      const [given] = w.arguments, fn = functionOf(w), hands = !fn && given ? functionNamed(given) : undefined, does = hands ?? fn;
      if (!hands && handsOn(w)) return w.arguments.every((a) => !!functionNamed(a) || sure(a));
      if (!does || !plainly(does) || !w.arguments.every((a) => (functionNamed(a) ? plainly(functionNamed(a)!) : sure(a)))) return false;
      return hands ? (!within(given, plan.root) || hoistable(given)) && sure((w.expression as TS.PropertyAccessExpression).expression) : runsWhole(does) && calledOn(w);
    });
  };
  const CHANGERS = new Set([...ARRAY_WRITERS, "sort", "reverse", "copyWithin", "set", "add", "delete", "clear"]);
  const waiting = new Map(rowWrites);
  for (let again = true; again;) {
    again = false;
    for (const [list, writes] of waiting) {
      if (!plan.game.has(list) && !forced.has(list) && writtenAsBuilt(list, writes.map((w) => w.by))) continue;
      // (What is the program's from here on may be asked by another of them.)
      waiting.delete(list);
      again = true;
      const of = outsideRows(list.initializer!);
      if (of && (comesAgain(list) || readElsewhere(of, list))) error(writes[0].by, copied(of, list.initializer!));
      else for (const { name } of writes) writeTo(name, false, undefined, false);
      memo.clear();
    }
  }
  /** The calls that change what the script knows, seen to be made as often as the program comes to them. */
  const seenTo = new Set<TS.Node>([...waiting.values()].flatMap((all) => all.map((w) => w.by)));
  for (const list of waiting.keys()) { asBuilt.add(list); plan.builtLists.add(list); }
  rowWrites = undefined;
  const isTop = (d: TS.Node): boolean => { for (let p = d.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return false; return true; };
  // Any other record or list the script knows, that a helper changes: `const h = make(); heal(h);`, `heal(HERO)`. That is done once, as the script is
  // built, so only where the program comes to the call every time, and once. Else it is the program's, where a function of the script's made it.
  const knownRows = (n: TS.Node): void => {
    if (ts.isCallExpression(n)) {
      const given = new Set<TS.Expression>();
      handedRows(n, (e) => given.add(e));
      // (`add(bag.items, "bow")`: a list in one, which is pushed to.)
      n.arguments.forEach((a, i) => { if (fieldAt(ts, checker, a) && parameterWrite(n, i)) given.add(a); });
      for (const e of given) knownBehind(e, n);
    }
    ts.forEachChild(n, knownRows);
  };
  /** Whether a place stands in a loop, by itself or by a call of the function it is in. */
  const turns = (n: TS.Node, seen = new Set<TS.Node>()): boolean => {
    for (let p = n.parent; p && n !== plan.root; n = p, p = p.parent) {
      if (ts.isIterationStatement(p, false) && !(ts.isForOfStatement(p) && n === p.expression)) return true;
      const d = ts.isFunctionLike(p) ? named(p) : undefined;
      if (!ts.isFunctionLike(p) || seen.has(p)) continue;
      seen.add(p);
      return !d ? p !== plan.root.parent : uses(d).some((u) => !within(u, p) && turns(u, seen));
    }
    return false;
  };
  /** `for (const m of MS) heal(m, MS[0].hp)`: whether what a call is given besides goes by what it changes, and is asked anew in each turn, where the script says it once. */
  const asksAgain = (by: TS.CallExpression, d: TS.Node): boolean => {
    if (!turnsAt(by)) return false;
    const seen = new Set<TS.Node>(), changed = new Set<TS.Node>();
    handedRows(by, (e) => changed.add(e));
    const goes = (n: TS.Node): boolean => {
      const to = ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) ? nameOf(n) : undefined;
      if (to === d) return !(ts.isPropertyAccessExpression(n.parent) && n.parent.name.text === "length");
      if (to && !seen.has(to) && !to.getSourceFile().isDeclarationFile) {
        seen.add(to);
        const of = ts.isVariableDeclaration(to) && !ts.isForOfStatement(to.parent.parent) ? to.initializer : ts.isFunctionDeclaration(to) ? to.body : undefined;
        if (of && goes(of)) return true;
      }
      return !!ts.forEachChild(n, (c) => goes(c) || undefined);
    };
    return by.arguments.some((a) => !changed.has(a) && !functionNamed(a) && goes(a));
  };
  /** Whether a loop is around a place in the program's own body. */
  const turnsAt = (n: TS.Node): boolean => { for (let p = n.parent; p && n !== plan.root; n = p, p = p.parent) { if (ts.isIterationStatement(p, false) && !(ts.isForOfStatement(p) && n === p.expression)) return true; if (ts.isFunctionLike(p)) return false; } return false; };
  /** Whether a test is known at every call of the function it is in. */
  const knownThere = (e: TS.Node, seen = new Set<TS.Node>()): boolean => e.kind !== ts.SyntaxKind.ThisKeyword && !holds(e, (n) => n.kind === ts.SyntaxKind.ThisKeyword || (ts.isCallExpression(n) && !hoistable(n) && !functionOf(n)), () => false) && idsIn(e).every((x) => {
    if (ts.isPropertyAccessExpression(x.parent) && x.parent.name === x) return true;
    const d = nameOf(x), fn = d && ts.isParameter(d) ? d.parent : undefined, by = fn && named(fn), loop = d && ts.isVariableDeclaration(d) ? d.parent.parent : undefined;
    // (`const on = k > 0; if (on) …`)
    if (d && ts.isVariableDeclaration(d) && ts.isVariableStatement(loop!) && !isTop(d) && d.initializer && !seen.has(d)) return !!(d.parent.flags & ts.NodeFlags.Const) && hoistable(x) && knownThere(d.initializer, new Set(seen).add(d));
    if (loop && ts.isIterationStatement(loop, false) && !seen.has(d!)) return loopKnown(loop, new Set(seen).add(d!));
    if (!fn && hoistable(x)) return true;
    if (!d || !fn || !by || seen.has(d)) return false;
    const i = fn.parameters.indexOf(d as TS.ParameterDeclaration), around = new Set(seen).add(d);
    return usedAt(by).every((u) => ts.isCallExpression(u.parent) && u.parent.expression === u && !!u.parent.arguments[i] && knownThere(u.parent.arguments[i], around));
  });
  /** Whether the turns of a loop are known at every call of the function it is in, and are written out one after the other: `for (const z of P)`, `for (let i = 0; i < 3; i++)`. */
  function loopKnown(loop: TS.IterationStatement, seen = new Set<TS.Node>()): boolean {
    if (ts.isForOfStatement(loop)) return knownThere(loop.expression, seen);
    if (!ts.isForStatement(loop) || !loop.condition || !loop.incrementor || !loop.initializer || !ts.isVariableDeclarationList(loop.initializer) || loop.initializer.declarations.length !== 1) return false;
    const { condition, incrementor, initializer: { declarations: [d] } } = loop, itself = (e: TS.Node): boolean => ts.isIdentifier(e) && nameOf(e) === d;
    if (!d.initializer || !knownThere(d.initializer, seen) || !ts.isBinaryExpression(condition) || !COMPARES.has(condition.operatorToken.kind) || !(itself(condition.left) ? knownThere(condition.right, seen) : itself(condition.right) && knownThere(condition.left, seen))) return false;
    const steps = ts.isPostfixUnaryExpression(incrementor) || ts.isPrefixUnaryExpression(incrementor) ? itself(incrementor.operand) : ts.isBinaryExpression(incrementor) && [ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken].includes(incrementor.operatorToken.kind) && itself(incrementor.left) && knownThere(incrementor.right, seen);
    return steps && !holds(loop.statement, (n) => (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && (itself(n.left) || holds(n.left, itself))) || ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && itself(n.operand) && n.operator !== ts.SyntaxKind.MinusToken && n.operator !== ts.SyntaxKind.PlusToken), () => false);
  }
  /** Whether the function around a place may leave it out, or come to it more than once: a test, a loop or a way out ahead of it that only the game settles. */
  const perhapsAt = (n: TS.Node): boolean => {
    const leaves = (x: TS.Node): boolean => ts.isReturnStatement(x) || ts.isThrowStatement(x) || ts.isBreakOrContinueStatement(x) || (!ts.isFunctionLike(x) && !!ts.forEachChild(x, (c) => leaves(c) || undefined));
    const mayLeave = (x: TS.Node): boolean => (ts.isIfStatement(x) && knownThere(x.expression) ? mayLeave(x.thenStatement) || (!!x.elseStatement && mayLeave(x.elseStatement)) : ts.isBlock(x) ? x.statements.some(mayLeave) : !ts.isReturnStatement(x) && leaves(x));
    for (let p = n.parent; p && !ts.isFunctionLike(p); n = p, p = p.parent) {
      // (Left by what stands after the place as well, a loop has fewer turns.)
      if (ts.isIterationStatement(p, false) && !(ts.isForOfStatement(p) && n === p.expression)) { if (!loopKnown(p) || mayLeave(p.statement)) return true; continue; }
      if ((ts.isBlock(p) || ts.isCaseOrDefaultClause(p)) && p.statements.slice(0, p.statements.indexOf(n as TS.Statement)).some(mayLeave)) return true;
      if (ts.isIfStatement(p) && n !== p.expression && !knownThere(p.expression)) return true;
      if (ts.isConditionalExpression(p) && n !== p.condition && !knownThere(p.condition)) return true;
      if (ts.isBinaryExpression(p) && n === p.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind) && !knownThere(p.left)) return true;
      if (ts.isCatchClause(p)) return true;
      if (ts.isSwitchStatement(p) && n !== p.expression && !knownThere(p.expression)) return true;
    }
    return false;
  };
  /** Whether a function the program runs line by line may not come to what it changes of what it is handed. */
  const perhapsIn = (by: TS.CallExpression, seen = new Set<TS.Node>()): boolean => {
    const fn = functionOf(by);
    if (!fn || seen.has(fn) || (runsWhole(fn) && by.arguments.every((a) => functionNamed(a) || hoistable(a)) && !(ts.isMethodDeclaration(fn) && ts.isPropertyAccessExpression(by.expression) && (!hoistable(by.expression.expression) || idsIn(by.expression.expression).some((x) => { const d = nameOf(x); return !!d && inside(d); }))))) return false;
    seen.add(fn);
    return fn.parameters.some((p, i) => writesRow(fn, i) && !rowWritesIn(fn, p, () => true, (w) => !perhapsAt(w) && !perhapsIn(w, seen)));
  };
  /** The fields from a name on that are written out, as long as they are of `e`: `a` of `T.a`. */
  const pathIn = (name: TS.Node, e: TS.Node): string[] => {
    const path: string[] = [];
    for (let x = name, p = x.parent; within(p, e); x = p, p = p.parent) {
      const f = fieldAt(ts, checker, p);
      if (f?.on === x) path.push(f.key);
      else if (ts.isElementAccessExpression(p) && p.expression === x) path.push(ts.isNumericLiteral(p.argumentExpression) ? p.argumentExpression.text : "[]");
      else if (!ts.isParenthesizedExpression(p) && !ts.isNonNullExpression(p) && !ts.isAsExpression(p) && !ts.isSatisfiesExpression(p)) break;
    }
    return path;
  };
  /** The names of the fields that are given something else in what a call runs (`[]` for a cell of a list); undefined where that cannot be told. */
  const fieldsGiven = (by: TS.CallExpression): ReadonlySet<string> | undefined => {
    const out = new Set<string>(), been = new Set<TS.Node>();
    const all = (n: TS.Node): boolean => {
      const t = ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? n.left : (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) ? n.operand : undefined;
      if (t && (ts.isArrayLiteralExpression(t) || ts.isObjectLiteralExpression(t))) return false;
      for (let x = t; x && !ts.isIdentifier(x);) { const f = fieldAt(ts, checker, x); if (f) out.add(f.key); else if (ts.isElementAccessExpression(x)) out.add("[]"); x = f ? f.on : ts.isElementAccessExpression(x) || ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) ? x.expression : undefined; }
      if (ts.isCallExpression(n)) {
        const to = functionOf(n), on = methodOf(n);
        if (to ? !to.body : !on || CHANGERS.has(on) || !checker.isArrayLikeType(checker.getTypeAtLocation((n.expression as TS.PropertyAccessExpression).expression))) return !to && !!on && (libraryCallName(ts, checker, n) !== null || ts.isIdentifier((n.expression as TS.PropertyAccessExpression).expression) && (n.expression as TS.PropertyAccessExpression).expression.getText() === "Math") && !ts.forEachChild(n, (c) => !all(c) || undefined);
        if (to && !been.has(to)) { been.add(to); if (!all(to.body!)) return false; }
      }
      return !ts.forEachChild(n, (c) => !all(c) || undefined);
    };
    return all(by) ? out : undefined;
  };
  const reader = new Reads(ts, checker, { files: scriptSources.get(checker) ?? [plan.root.getSourceFile()], program: options.parameters ? undefined : plan.root, usedAt, functionOf, worked: (fn, calls) => runsWhole(fn) && calls.every((u) => hoistable(u)) });
  /**
   * `let cur = fs[0]; hurt(fs[0]); cur.hp`, with `cur` given another later: a variable of the program's that has the record a call changes, from before
   * the call, and is asked for after it. It has the fields of its own it was given then.
   */
  const keptBy = (d: TS.VariableDeclaration, path: readonly string[], by: TS.CallExpression): boolean => usedAt(d).some((u) => {
    let x: TS.Expression = u;
    while ((ts.isPropertyAccessExpression(x.parent) || ts.isElementAccessExpression(x.parent) || ts.isParenthesizedExpression(x.parent) || ts.isNonNullExpression(x.parent) || ts.isAsExpression(x.parent)) && x.parent.expression === x) x = x.parent;
    const p = x.parent, to = ts.isVariableDeclaration(p) && p.initializer === x ? p : ts.isBinaryExpression(p) && p.right === x && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(p.left) ? nameOf(p.left) : undefined;
    const type = checker.getNonNullableType(checker.getTypeAtLocation(x));
    // (A row that is a list or a pair: `held.ts`.)
    if (!to || !ts.isVariableDeclaration(to) || !plan.game.has(to) || !(type.flags & ts.TypeFlags.Object) || checker.isArrayType(type) || checker.isTupleType(type)) return false;
    const own = pathIn(u, x);
    if (own.length !== path.length || own.some((k, i) => k !== path[i] && k !== "[]" && path[i] !== "[]")) return false;
    const around = (n: TS.Node): TS.Node | undefined => { while (n.parent && !ts.isFunctionLike(n)) n = n.parent; return ts.isFunctionLike(n) ? n : undefined; }, home = around(p), here = home === around(by);
    // (`hurt(fs[1]); cur = fs[1];` of a `cur` from before: a place in the rows as they were when it was declared.)
    if (here && u.pos > by.pos && !comesAgain(by)) return to.pos < by.pos && p !== to && own.some((k) => /^(\d+|\[\])$/.test(k));
    return usedAt(to).some((r) => {
      const given = ts.isBinaryExpression(r.parent) && r.parent.left === r && r.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      if (given || r === to.name) return false;
      // (Given another by a line of its own in between.)
      const again = usedAt(to).some((g) => ts.isBinaryExpression(g.parent) && g.parent.left === g && g.parent !== p && ts.isExpressionStatement(g.parent.parent) && g.pos > u.pos && g.pos < r.pos && g.parent.parent.parent === (ts.isBinaryExpression(p) ? p.parent.parent : p.parent.parent.parent));
      return !here || comesAgain(by) || (r.pos > by.end && !again);
    });
  });
  const knownBehind = (e: TS.Expression, by: TS.CallExpression, seen = new Set<TS.Node>()): boolean => {
    let said = false;
    rowsGiven(e, (name) => {
      const d = declarationOf(ts, checker, name);
      if (said || !d || !ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name) || seen.has(d) || d.getSourceFile().isDeclarationFile || isTopShared(ts, checker, d) || (!inside(d) && !isTop(d))) return;
      seen.add(d);
      const from = ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : d.initializer;
      // (`let pos = START`: the program's own from there on.)
      if (!from || (from === d.initializer && plan.game.has(d))) return;
      if (knownBehind(from, by, seen)) { said = true; return; }
      const changes = { of: d, path: pathIn(name, e), fields: fieldsGiven(by) };
      const done = `was made when the script was built, and a program cannot change it while the map is played: what ${by.expression.getText()}() does to it is done once, then, and not in the game.`;
      // (`const b = new B();`, outside: an instance is asked for its fields where it stands.)
      if (!inside(d) && from === d.initializer && !asBuilt.has(d) && !hoistable(from) && hoistable(name) && (perhapsIn(by) || reader.acrossChange(by, [changes]))) { said = true; error(by, `${d.name.text} ${done} Make ${d.name.text} inside the program.`); return; }
      if (from !== d.initializer || asBuilt.has(d) || !hoistable(name) || !hoistable(from)) return;
      // (One made outside is changed for good, so the call is worked out once however often it is walked.)
      let init: TS.Expression = from;
      while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isNonNullExpression(init)) init = init.expression;
      const mine = inside(d) && ts.isCallExpression(init) && !!functionOf(init);
      if (!(mine && by.arguments.some((a) => !functionNamed(a) && !hoistable(a))) && writtenAsBuilt(d, [by], true) && !perhapsIn(by) && !reader.acrossChange(by, [changes]) && !keptBy(d, changes.path, by) && (inside(d) || ((!hoistable(by) || !turns(by)) && !asksAgain(by, d)))) {
        if (inside(d)) plan.builtLists.add(d);
        // (An instance made outside is judged at the call yet, by how often the program comes to it: `changedAtBuild`.)
        if (!inside(d) || !instanceOutside(from)) seenTo.add(by);
        return;
      }
      // (`const t = f;` of a parameter: by what its calls hand it.)
      const own = inside(d) && ownRecord(from), twice = own ? heldByName(checker.getTypeAtLocation(d.name), changes.fields) : undefined;
      if (own && !twice) return;
      if (mine) declare(d); else writeTo(name, false, undefined, false);
      memo.clear();
      // (A name for another of the program's, `const g = foes[1]`, is judged by that one.)
      if (plan.game.has(d) || (inside(d) && holds(from, (n) => { const to = ts.isIdentifier(n) ? nameOf(n) : undefined; return !!to && inside(to) && ts.isVariableDeclaration(to) && !within(to, from); }, () => false))) return;
      said = true;
      let root = init;
      while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root)) root = root.expression;
      const handed = inside(d) && ts.isIdentifier(root) ? nameOf(root) : undefined, as = init.getText();
      error(by, twice ? `${d.name.text} is a second name for ${as}, and ${twice.what} is put in another record or list as it is, which has a copy of it here: what ${by.expression.getText()}() does to ${d.name.text} might not be seen in both. ${twice.write ? `Put a copy in there: ${twice.write}.` : `Use ${as} itself, without a second name.`}` : handed && ts.isParameter(handed)
        ? `${d.name.text} is a second name for ${as}, and a record ${root.getText()} is handed was made when the script was built: what ${by.expression.getText()}() does to ${d.name.text} is done once, then, and not in the game. Use ${as} itself, without a second name.`
        : `${inside(d) ? `What ${d.name.text} is` : d.name.text} ${done} Make ${inside(d) ? "it" : d.name.text} inside the program.`);
    });
    return said;
  };
  /** `BOSS`, `BOSS.pos`, or a name in the program for it, of an instance made outside. */
  const instanceOutside = (e: TS.Expression, seen = new Set<TS.Node>()): boolean => {
    while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) e = e.expression;
    const d = ts.isIdentifier(e) ? nameOf(e) : undefined;
    if (!d || seen.has(d) || !ts.isVariableDeclaration(d) || !d.initializer) return false;
    seen.add(d);
    return inside(d) ? instanceOutside(d.initializer, seen) : isTop(d) && !hoistable(d.initializer);
  };
  /** What a function of the program's is handed for its parameter `i`, wherever it is run; undefined where that cannot be told. */
  const handedTo = (fn: TS.Node, i: number): { e: TS.Expression; by: TS.CallExpression }[] | undefined => {
    const d = named(fn), out: { e: TS.Expression; by: TS.CallExpression }[] = [];
    for (const u of d ? usedAt(d) : [fn as TS.Expression]) {
      const call = u.parent, k = ts.isCallExpression(call) ? call.arguments.indexOf(u) : -1;
      if (!ts.isCallExpression(call) || call.arguments.some(ts.isSpreadElement)) return undefined;
      if (k < 0) { const e = call.arguments[i] ?? (fn as TS.FunctionLikeDeclaration).parameters[i].initializer; if (!e) return undefined; out.push({ e, by: call }); continue; }
      if (k === 0 && i === 0 && !functionOf(call) && ROW_HANDERS.has(methodOf(call) ?? "")) { out.push({ e: (call.expression as TS.PropertyAccessExpression).expression, by: call }); continue; }
      // (`each(mobs, (m) => …)`: by the calls of the parameter it is there.)
      const to = functionOf(call)?.parameters[k], at = to && ts.isIdentifier(to.name) ? usedAt(to) : [];
      for (const x of at) { const by = x.parent, e = ts.isCallExpression(by) && by.expression === x ? by.arguments[i] : undefined; if (!e || ts.isSpreadElement(e)) return undefined; out.push({ e, by: by as TS.CallExpression }); }
      if (!at.length) return undefined;
    }
    return out;
  };
  /** The records and lists with a name that are put in another as they are, which would have a copy: `{ who: a }`, `rows.push(a)`, `g.cur = a`. */
  let put: { e: TS.Expression; fields?: ReadonlySet<string> }[] | undefined;
  const putByName = (): readonly { e: TS.Expression; /** Its fields alone, `{ ...a }`, but for these, which are given another after it. */ fields?: ReadonlySet<string> }[] => {
    if (put) return put;
    const out: { e: TS.Expression; fields?: ReadonlySet<string> }[] = put = [], asked = new Set<TS.Node>();
    const add = (e: TS.Expression, fields?: ReadonlySet<string>): void => {
      while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isSpreadElement(e)) e = e.expression;
      if (ts.isConditionalExpression(e)) { add(e.whenTrue, fields); add(e.whenFalse, fields); return; }
      if (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) || ts.isNewExpression(e) || functionWritten(e)) return;
      const fn = ts.isCallExpression(e) ? functionOf(e) : undefined, given = (n: TS.Node): void => { if (ts.isReturnStatement(n) && n.expression) add(n.expression, fields); else if (!ts.isFunctionLike(n)) ts.forEachChild(n, given); };
      // (What a function of the script's gives; and what left its list.)
      if (fn?.body) { if (!asked.has(fn)) { asked.add(fn); if (ts.isBlock(fn.body)) given(fn.body); else add(fn.body as TS.Expression, fields); } return; }
      if (["pop", "shift", "splice"].includes(methodOf(e) ?? "")) return;
      out.push({ e, ...(fields ? { fields } : {}) });
    };
    // (`[...q].map((x) => x.hp).join()`, `[...q].sort(…)[0]`: the list is gone again at the end of its line.)
    const stays = (e: TS.Expression, of: TS.Node): boolean => {
      while ((ts.isPropertyAccessExpression(e.parent) || ts.isElementAccessExpression(e.parent) || ts.isCallExpression(e.parent) || ts.isParenthesizedExpression(e.parent)) && e.parent.expression === e) e = e.parent;
      const type = checker.getTypeAtLocation(e);
      return objectsOf(type).length > 0 && (!ts.isSpreadElement(of) || checker.isArrayLikeType(type));
    };
    const look = (n: TS.Node): void => {
      if (ts.isPropertyAssignment(n) || (ts.isPropertyDeclaration(n) && n.initializer)) add(n.initializer!);
      else if (ts.isShorthandPropertyAssignment(n)) add(n.name);
      else if (ts.isSpreadAssignment(n)) add(n.expression, new Set((n.parent as TS.ObjectLiteralExpression).properties.slice((n.parent as TS.ObjectLiteralExpression).properties.indexOf(n) + 1).map((x) => x.name?.getText() ?? "")));
      else if (ts.isArrayLiteralExpression(n)) n.elements.forEach((x) => { if (stays(n, x)) add(x); });
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && !ts.isIdentifier(n.left)) add(n.right);
      else if (ts.isNewExpression(n)) n.arguments?.forEach((x) => add(x));
      else if (ts.isCallExpression(n) && !functionOf(n) && ["push", "unshift", "splice", "set", "add", "fill"].includes(methodOf(n) ?? "")) n.arguments.forEach((x) => add(x));
      ts.forEachChild(n, look);
    };
    (scriptSources.get(checker) ?? [plan.root.getSourceFile()]).forEach((sf) => { if (!sf.isDeclarationFile) look(sf); });
    return out;
  };
  const objectsOf = (t: TS.Type): TS.Type[] => ((x) => (x.isUnion() ? x.types : [x]).filter((y) => y.flags & ts.TypeFlags.Object && !y.getCallSignatures().length))(checker.getNonNullableType(t));
  const partsOf = (t: TS.Type): TS.Type[] => (checker.isArrayLikeType(t) ? [checker.getIndexTypeOfType(t, ts.IndexKind.Number)!] : t.getProperties().map((x) => checker.getTypeOfSymbol(x))).flatMap(objectsOf);
  /** What of a record's type, or of one in it where `fields` of it are changed there, is put in another by its name anywhere, and what to write there. */
  const heldByName = (type: TS.Type, fields: ReadonlySet<string> | undefined): { what: string; write?: string } | undefined => {
    const all = (from: TS.Type[]): Set<TS.Type> => { const out = new Set(from); for (const t of out) if (out.size < 60) partsOf(t).forEach((x) => out.add(x)); return out; };
    const mine = objectsOf(type), deep = !fields || mine.some((t) => t.getProperties().some((x) => fields.has(x.name) && objectsOf(checker.getTypeOfSymbol(x)).length)), changed = deep ? [...all(mine)] : mine;
    const such = (t: readonly TS.Type[]): boolean => [...all([...t])].some((x) => changed.some((c) => checker.isTypeAssignableTo(x, c) || checker.isTypeAssignableTo(c, x)));
    for (const { e, fields: only } of putByName()) {
      const types = objectsOf(checker.getTypeAtLocation(e)), key = only ? types.flatMap((t) => t.getProperties()).find((x) => !only.has(x.name) && such(objectsOf(checker.getTypeOfSymbol(x))))?.name : undefined;
      if (only ? key === undefined : !such(types)) continue;
      const what = key === undefined ? e.getText() : `${e.getText()}.${key}`, held = key === undefined ? types : types.flatMap((t) => t.getProperties()).filter((x) => x.name === key).flatMap((x) => objectsOf(checker.getTypeOfSymbol(x)));
      return { what, ...(held.some((t) => checker.isArrayLikeType(t) || t.isClass()) ? {} : { write: `${key === undefined ? "" : `${key}: `}{ ...${what} }` }) };
    }
    return undefined;
  };
  /** Whether the records an expression gives were all made in the program and are the game's, by whatever names and parameters it has them. */
  const ownRecord = (e: TS.Expression, seen = new Set<TS.Node>(), written = false): boolean => {
    let any = false, all = true;
    rowsGiven(e, (name) => {
      any = true;
      const raw = declarationOf(ts, checker, name), d = raw && owningDeclaration(ts, raw);
      if (!all || !d || seen.has(d)) return;
      seen.add(d);
      if (!inside(d)) { all = false; return; }
      if (ts.isParameter(d)) {
        const given = handedTo(d.parent, (d.parent as TS.FunctionLikeDeclaration).parameters.indexOf(d));
        all = !!given?.length && given.every((x) => !knownBehind(x.e, x.by) && ownRecord(x.e, seen));
        return;
      }
      if (!ts.isVariableDeclaration(d)) { all = false; return; }
      const loop = ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : undefined;
      // (One of the game's may be another name all the same, for an instance made outside: `const t = BOSS;`.)
      if (loop ? !ownRecord(loop, seen) : d.initializer ? !ownRecord(d.initializer, seen, plan.game.has(d)) : !plan.game.has(d)) all = false;
    });
    return any ? all : written || !hoistable(e);
  };
  /**
   * Whether the program comes to a call every time, and once: a line of its own, or of a loop over what the script knows, that nothing leaves
   * the way to it before. A test the script knows says itself whether. A function is come to where it is called, each time its own.
   */
  const idsIn = (e: TS.Node): TS.Node[] => { const out: TS.Node[] = [], look = (n: TS.Node): void => { if (ts.isIdentifier(n)) out.push(n); ts.forEachChild(n, look); }; look(e); return out; };
  /** The variables a piece of the script reads that hold a record, a list or the like, by whatever names and functions. */
  const objectsIn = (n: TS.Node, seen = new Set<TS.Node>()): Set<TS.Node> => {
    const out = new Set<TS.Node>();
    for (const x of idsIn(n)) {
      const d = nameOf(x), of = d && owningDeclaration(ts, d as TS.Declaration), next = of && (ts.isVariableDeclaration(of) ? of.initializer : ts.isFunctionDeclaration(of) ? of.body : undefined);
      if (!of || !next || seen.has(of) || of.getSourceFile().isDeclarationFile) continue;
      seen.add(of);
      if (ts.isVariableDeclaration(of) && !functionWritten(next) && checker.getTypeAtLocation(x).flags & ts.TypeFlags.Object) out.add(of);
      for (const y of objectsIn(next, seen)) out.add(y);
    }
    return out;
  };
  /** Whether an expression is the variable of a loop over what the script knows, `for (const w of ["a", "b"])`. */
  const turnOf = (e: TS.Node): boolean => { const d = ts.isIdentifier(e) ? nameOf(e) : undefined; return !!d && ts.isVariableDeclaration(d) && ts.isForOfStatement(d.parent.parent) && hoistable(d.parent.parent.expression); };
  /** Whether what an expression is made of is known as the script is built, what a function is handed at each of its calls too. */
  const handedKnown = (e: TS.Node, seen = new Set<TS.Node>()): boolean => (!ts.isExpression(e) || hoistable(e) || turnOf(e) || (ts.isCallExpression(e) && e.arguments.every((a) => hoistable(a) || turnOf(a)))) && idsIn(e).every((x) => {
    const d = nameOf(x), of = d && owningDeclaration(ts, d as TS.Declaration), fn = of && ts.isParameter(of) ? of.parent : undefined;
    if (!of || within(of, e) || seen.has(of)) return true;
    seen.add(of);
    if (ts.isVariableDeclaration(of)) return isTop(of) || !of.initializer || ts.isForOfStatement(of.parent.parent) || !!functionWritten(of.initializer) || (!!(of.parent.flags & ts.NodeFlags.Const) && handedKnown(of.initializer, seen));
    const by = fn && named(fn), i = fn ? fn.parameters.indexOf(of as TS.ParameterDeclaration) : -1;
    return !by || usedAt(by).every((u) => !ts.isCallExpression(u.parent) || !u.parent.arguments[i] || handedKnown(u.parent.arguments[i], seen));
  });
  /** Whether a function, or a loop, reads one of those in the same way at every call or turn: that is asked for once, whichever it is. */
  const readsSame = (fn: TS.FunctionLikeDeclaration | TS.ForOfStatement, held: ReadonlySet<TS.Node>): boolean => {
    const look = (x: TS.Node): boolean => (ts.isIdentifier(x) && functionNamed(x) ? false : ts.isExpression(x) && hoistable(x) && (ts.isIdentifier(x) || handedKnown(x)) ? [...objectsIn(x)].some((d) => held.has(d)) && !idsIn(x).some((id) => { const d = nameOf(id); return !!d && within(d, fn) && !within(d, x); }) : !!ts.forEachChild(x, (c) => look(c) || undefined));
    const body = ts.isForOfStatement(fn) ? fn.statement : fn.body;
    return !!body && look(body);
  };
  /** Whether a function that is called several times would read what one of these calls changes as it was at the first. (Not one called after all of them.) */
  const readBetween = (calls: readonly TS.Node[], held: ReadonlySet<TS.Node>): boolean => {
    const around = (x: TS.Node): TS.Node | undefined => { let p = x.parent; while (p && !ts.isFunctionLike(p)) p = p.parent; return p; };
    const turns = (x: TS.Node): boolean => { for (let p = x.parent; p && !ts.isFunctionLike(p); p = p.parent) if (ts.isIterationStatement(p, false)) return true; return false; };
    const calledAgain = (fn: TS.Node, seen = new Set<TS.Node>()): boolean => {
      const by = named(fn), at = by && !seen.has(fn) ? usedAt(by) : [];
      seen.add(fn);
      return at.length > 1 || at.some((v) => { const home = around(v); return !!home && home !== plan.root.parent && calledAgain(home, seen); });
    };
    const look = (x: TS.Node): boolean => {
      const fn = ts.isFunctionDeclaration(x) || functionWritten(x) === x ? x as TS.FunctionLikeDeclaration : undefined, by = fn && named(fn), at = by ? usedAt(by) : [];
      if (fn && calledAgain(fn) && !(runsWhole(fn) && at.every((v) => ts.isCallExpression(v.parent) && handedKnown(v.parent))) && at.some((v) => turns(v) || calls.some((u) => u.end > v.pos || around(u) !== around(v))) && readsSame(fn, held)) return true;
      if (ts.isForOfStatement(x) && calls.some((u) => within(u, x) && around(u) === around(x)) && readsSame(x, held)) return true;
      return !!ts.forEachChild(x, (c) => look(c) || undefined);
    };
    return (scriptSources.get(checker) ?? [plan.root.getSourceFile()]).some(look);
  };
  // (Of functions that call one another several times each there are more ways than can be gone: past so many the answer is no.)
  let ways = 0;
  const comesOnce = (n: TS.Node, seen = new Set<TS.Node>(), needs: readonly (TS.Node | undefined)[] = [n], held: ReadonlySet<TS.Node> = objectsIn(n), line = true): boolean => {
    if (!seen.size) ways = 0;
    if (++ways > 1000) return false;
    const call = n, inWhole = (x: TS.Node): boolean => { for (let q = x.parent; q && q !== plan.root; q = q.parent) if (ts.isFunctionLike(q)) return runsWhole(q); return false; };
    let straight = line, own = false;
    const leaves = (x: TS.Node): boolean => ts.isReturnStatement(x) || ts.isThrowStatement(x) || ts.isBreakOrContinueStatement(x) || (!ts.isFunctionLike(x) && !!ts.forEachChild(x, (c) => leaves(c) || undefined));
    // (In a function outside, what it is given and makes is not the script's to say.)
    const known = (e: TS.Expression): boolean => (ts.isParenthesizedExpression(e) ? known(e.expression) : ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken ? known(e.operand) : hoistable(e)) && (within(e, plan.root) || !idsIn(e).some((x) => { const d = nameOf(x); return !!d && !isTop(d) && !within(d, e); }));
    // (`if (EASY) return;`, of a test the script knows: it leaves there always, or never.)
    const perhaps = (x: TS.Node): boolean => (ts.isIfStatement(x) && known(x.expression) ? perhaps(x.thenStatement) || (!!x.elseStatement && perhaps(x.elseStatement)) : ts.isBlock(x) ? x.statements.some(perhaps) : !ts.isReturnStatement(x) && goes(x, false));
    // (A break of a loop or a switch before it goes no further than that.)
    const goes = (x: TS.Node, inner: boolean): boolean => (ts.isBreakOrContinueStatement(x) ? !inner || !!x.label : ts.isReturnStatement(x) || ts.isThrowStatement(x) || (!ts.isFunctionLike(x) && !!ts.forEachChild(x, (c) => goes(c, inner || ts.isIterationStatement(x, false) || ts.isSwitchStatement(x)) || undefined)));
    for (let p = n.parent; p && n !== plan.root; n = p, p = p.parent) {
      if ((ts.isBlock(p) || ts.isCaseOrDefaultClause(p)) && p.statements.slice(0, p.statements.indexOf(n as TS.Statement)).some((x) => { if (leaves(x)) straight = false; return perhaps(x); })) return false;
      // (Of a number: a text is asked for in the game.)
      if (ts.isCaseOrDefaultClause(p) || ts.isCaseBlock(p)) { straight = false; continue; }
      if (ts.isSwitchStatement(p) && (n === p.expression || (known(p.expression) && !!(checker.getTypeAtLocation(p.expression).flags & ts.TypeFlags.NumberLike) && !p.caseBlock.clauses.some((c) => c.statements.some((x, i) => perhaps(x) && !(ts.isBreakStatement(x) && !x.label && i === c.statements.length - 1)))))) continue;
      if (ts.isConditionalExpression(p) && (n === p.condition || known(p.condition))) { straight = false; continue; }
      if (ts.isBlock(p) || ts.isExpressionStatement(p) || ts.isVariableStatement(p) || ts.isVariableDeclarationList(p) || ts.isVariableDeclaration(p)) continue;
      // (A turn is a line of its own where it needs what the turn is of, or what the function around it is handed; else it is done once for all of them.)
      if (ts.isForOfStatement(p)) {
        if (n === p.expression) continue;
        own ||= inWhole(p) || needs.some((x) => x && idsIn(x).some((id) => { const d = nameOf(id); return !!d && (within(d, p.initializer) || (!within(p, plan.root) && !isTop(d) && !within(d, x))); }));
        if (!own || !known(p.expression) || leaves(p.statement)) return false;
        continue;
      }
      if (ts.isIfStatement(p) && (n === p.expression || known(p.expression))) continue;
      if (ts.isFunctionLike(p)) {
        const fn = functionWritten(p) && ts.isCallExpression(p.parent) ? undefined : named(p), at = fn ? usedAt(fn) : [];
        if (!fn) { let up = p.parent; while (ts.isParenthesizedExpression(up)) up = up.parent; return (ts.isCallExpression(up) || !functionWritten(p)) && hoistable(p.parent) && comesOnce(p.parent, seen); }
        // (What the game runs too is one place for all its calls, but where the change needs what this one is handed.)
        const whole = runsWhole(p), handed = (p as TS.FunctionLikeDeclaration).parameters.flatMap((y, i) => (needs.some((x) => x && idsIn(x).some((id) => { const d = nameOf(id); return !!d && within(d, y); })) ? [i] : []));
        const objects = new Set([...held, ...at.flatMap((u) => [...objectsIn(u.parent)])]);
        if (at.length > 1 && ((!whole && !handed.length) || readBetween(at, objects))) return false;
        const around = new Set(seen).add(p);
        return !seen.has(p) && at.every((u) => ts.isCallExpression(u.parent) && u.parent.expression === u && comesOnce(u.parent, around, whole ? [u.parent] : handed.map((i) => (u.parent as TS.CallExpression).arguments[i]), objects, straight && at.length === 1));
      }
      if (ts.isBinaryExpression(p) && n === p.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind) && known(p.left)) { straight = false; continue; }
      if (ts.isExpression(p) && !ts.isConditionalExpression(p) && !(ts.isBinaryExpression(p) && n === p.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind))) continue;
      if (ts.isReturnStatement(p) || ts.isTemplateSpan(p) || ts.isPropertyAssignment(p) || ts.isAwaitExpression(p)) continue;
      return false;
    }
    // (What was looked at more closely than that is held to more, too.)
    return straight || !readBetween([call], held);
  };
  /** Whether what an expression gives is made there, by a function of the script's or written out: no other sees it changed. */
  const madeThere = (e: TS.Expression): boolean => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) e = e.expression;
    if (ts.isCallExpression(e)) return !!functionOf(e) || (ts.isPropertyAccessExpression(e.expression) && !ts.isIdentifier(e.expression.expression) && madeThere(e.expression.expression));
    return ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) || ts.isNewExpression(e);
  };
  /** What of a record that a call changes was made as the script was built, and is not followed to a name of the program's: `M.get("a")!`, `boss` of `const { boss } = setup();`. */
  const notFollowed = (e: TS.Expression, seen = new Set<TS.Node>()): TS.Expression | undefined => {
    const names: TS.Identifier[] = [];
    let on = e;
    while (ts.isPropertyAccessExpression(on) || ts.isElementAccessExpression(on) || ts.isParenthesizedExpression(on) || ts.isNonNullExpression(on)) on = on.expression;
    // (`Object.values(T)`)
    if (ts.isCallExpression(on) && ts.isPropertyAccessExpression(on.expression) && ts.isIdentifier(on.expression.expression) && on.expression.expression.text === "Object") return on.arguments[0] && madeThere(on.arguments[0]) ? undefined : e;
    rowsGiven(e, (x) => names.push(x));
    // (`pick(0)`, of a function that gives what is there already: `(i) => M.get(KEYS[i])!`.)
    const by = !names.length && ts.isCallExpression(on) ? functionOf(on) : undefined;
    if (by?.body && !seen.has(by)) {
      seen.add(by);
      const gives: TS.Expression[] = [], all = (x: TS.Expression): void => { while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression; if (ts.isConditionalExpression(x)) { all(x.whenTrue); all(x.whenFalse); } else if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(x.operatorToken.kind)) { all(x.left); all(x.right); } else gives.push(x); };
      const look = (x: TS.Node): void => { if (ts.isReturnStatement(x) && x.expression) all(x.expression); if (!ts.isFunctionLike(x)) ts.forEachChild(x, look); };
      if (ts.isBlock(by.body)) look(by.body); else all(by.body as TS.Expression);
      for (const x of gives) {
        let root: TS.Expression = x;
        while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isNonNullExpression(root) || ts.isParenthesizedExpression(root) || (ts.isCallExpression(root) && !functionOf(root))) root = root.expression;
        const d = ts.isIdentifier(root) ? nameOf(root) : undefined, there = ts.isCallExpression(root) || (!!d && ts.isVariableDeclaration(d) && isTop(d)) ? notFollowed(x, seen) : undefined;
        if (there) return there;
      }
    }
    // (Of the game, or the library's: `unitsOf(P2)`.)
    if (!names.length) return madeThere(e) || (within(e, plan.root) && !hoistable(e)) || (ts.isCallExpression(on) && libraryCallName(ts, checker, on)) ? undefined : e;
    for (const name of names) {
      const d = declarationOf(ts, checker, name), of = d && owningDeclaration(ts, d);
      if (!d || !of || seen.has(of) || !ts.isVariableDeclaration(of) || of.getSourceFile().isDeclarationFile || isTopShared(ts, checker, of)) continue;
      seen.add(of);
      const over = ts.isForOfStatement(of.parent.parent) ? of.parent.parent.expression : undefined, from = over ?? of.initializer;
      if (!over && (plan.game.has(d) || plan.game.has(of) || asBuilt.has(of))) continue;
      // (A name of a function outside: by what it was made from there.)
      if (!inside(of) && !isTop(of)) { const x = from && !madeThere(from) ? notFollowed(from, seen) : undefined; if (x) return x; continue; }
      if (over || (from && d === of && holds(from, (n) => { const to = ts.isIdentifier(n) ? nameOf(n) : undefined; return !!to && inside(to) && ts.isVariableDeclaration(to) && !within(to, from); }, () => false))) { const x = notFollowed(from!, seen); if (x) return x; continue; }
      return (from && (d !== of ? !madeThere(from) : inside(of) && instanceOutside(from)) && notFollowed(from, seen)) || name;
    }
    return undefined;
  };
  // (`const { hero } = setup(); … heal(hero)`: the program's, where that is done more than once, or perhaps not at all.)
  const takenApart = (n: TS.Node): void => {
    // (Asked where a name wants it, and not of every call: it goes over all of the script.)
    let comes: boolean | undefined;
    if (ts.isCallExpression(n)) handedRows(n, (e) => rowsGiven(e, (name) => {
      const d = declarationOf(ts, checker, name), of = d && owningDeclaration(ts, d);
      let made = of && ts.isVariableDeclaration(of) ? of.initializer : undefined;
      while (made && (ts.isParenthesizedExpression(made) || ts.isAsExpression(made) || ts.isSatisfiesExpression(made))) made = made.expression;
      if (!d || !of || d === of || !inside(of) || !made || !ts.isCallExpression(made) || !functionOf(made) || plan.game.has(of) || [made, name].some((x) => { const t = checker.getTypeAtLocation(x); return checker.isArrayType(t) || checker.isTupleType(t); }) || (comes ??= comesOnce(n))) return;
      declare(of);
      (plan.madeInGame ??= new Set()).add(of);
      memo.clear();
    }));
    ts.forEachChild(n, takenApart);
  };
  takenApart(plan.root);
  knownRows(plan.root);
  for (const decl of forced) declare(decl);
  memo.clear();
  /** `o.who.at` of `const o = { who: s }`: `s`, which the record holds under a name of its own, where the script knows it. */
  const namedIn = (e: TS.Expression): TS.Expression | undefined => {
    const strip = (x: TS.Expression): TS.Expression => { while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression; return x; };
    const path: string[] = [];
    let x = strip(e);
    for (let f = fieldAt(ts, checker, x); f; f = fieldAt(ts, checker, x)) { path.unshift(f.key); x = strip(f.on); }
    const d = ts.isIdentifier(x) ? nameOf(x) : undefined;
    let made = path.length && d && ts.isVariableDeclaration(d) && inside(d) && d.initializer ? strip(d.initializer) : undefined;
    for (const key of path) {
      if (!made || !ts.isObjectLiteralExpression(made)) break;
      const p: TS.ObjectLiteralElementLike | undefined = made.properties.find((y) => y.name?.getText() === key);
      made = p && ts.isPropertyAssignment(p) ? strip(p.initializer) : p && ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
      if (!made || ts.isObjectLiteralExpression(made)) continue;
      let root = made;
      while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) root = strip(root.expression);
      const of = ts.isIdentifier(root) ? nameOf(root) : undefined;
      return of && !plan.game.has(of) && checker.getTypeAtLocation(made).flags & ts.TypeFlags.Object ? made : undefined;
    }
    return undefined;
  };
  /** Whether the script knows a test, or each part of it. */
  const settled = (e: TS.Expression): boolean => {
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    return hoistable(e) || (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind) && settled(e.left) && settled(e.right));
  };
  /** Whether a place stands under a test of the game, or after one that may leave, in the functions it is in as well. (A counted loop is written out turn by turn.) */
  const underTest = (n: TS.Node, seen = new Set<TS.Node>()): boolean => {
    const leaves = (x: TS.Node): boolean => ts.isReturnStatement(x) || ts.isThrowStatement(x) || ts.isBreakOrContinueStatement(x) || (!ts.isFunctionLike(x) && !!ts.forEachChild(x, (c) => leaves(c) || undefined));
    for (let p = n.parent; p && n !== plan.root; n = p, p = p.parent) {
      if ((ts.isBlock(p) || ts.isCaseOrDefaultClause(p)) && p.statements.slice(0, p.statements.indexOf(n as TS.Statement)).some(leaves)) return true;
      if (ts.isIfStatement(p) && n !== p.expression && !settled(p.expression)) return true;
      if (ts.isConditionalExpression(p) && n !== p.condition && !settled(p.condition)) return true;
      if (ts.isBinaryExpression(p) && n === p.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind) && !settled(p.left)) return true;
      if (ts.isWhileStatement(p) || ts.isDoStatement(p) || ts.isCaseBlock(p) || ts.isCatchClause(p)) return true;
      if (!ts.isFunctionLike(p) || p === plan.root.parent) continue;
      const fn = named(p);
      if (seen.has(p)) return true;
      seen.add(p);
      if (fn) return usedAt(fn).some((u) => !ts.isCallExpression(u.parent) || u.parent.expression !== u || underTest(u.parent, seen));
    }
    return false;
  };
  /** The variables, made before a call, that a function written in it gives something else or puts something in. */
  const givenIn = (fn: TS.ArrowFunction | TS.FunctionExpression, call: TS.CallExpression): Set<TS.Node> => {
    const out = new Set<TS.Node>();
    const to = (t: TS.Expression): void => {
      for (;;) { if (ts.isParenthesizedExpression(t) || ts.isNonNullExpression(t) || ts.isAsExpression(t) || ts.isSatisfiesExpression(t) || ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) t = t.expression; else break; }
      if (ts.isArrayLiteralExpression(t)) { t.elements.forEach((x) => to(ts.isSpreadElement(x) ? x.expression : x)); return; }
      const of = nameOf(t);
      // (`(m, i, all) => { all[i] = m + 1; }`: the list itself.)
      if (of && ts.isParameter(of) && of.parent === fn && fn.parameters.indexOf(of) === 2) to((call.expression as TS.PropertyAccessExpression).expression);
      else if (of && ts.isVariableDeclaration(of) && !(of.getSourceFile() === call.getSourceFile() && within(of, call))) out.add(of);
    };
    const look = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) to(n.left);
      if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) to(n.operand);
      if (ts.isCallExpression(n) && CHANGES_AGAIN.has(methodOf(n) ?? "") && !functionOf(n)) to((n.expression as TS.PropertyAccessExpression).expression);
      ts.forEachChild(n, look);
    };
    look(fn.body);
    return out;
  };
  /** Whether the function a plan is of is called under a test, or in a loop, anywhere. */
  const perhapsCalled = (): boolean => {
    const fn = plan.root.parent, d = options.parameters && fn && ts.isFunctionLike(fn) ? named(fn) : undefined;
    return !!d && usedAt(d).some((u) => turns(u) || underTest(u));
  };
  // (Worked out whole as the script is built, it would be done once: right only where the program comes by once, and nothing it gives is read both before it and after.)
  const byTurns = (n: TS.Node): void => {
    const fn = ts.isCallExpression(n) ? n.arguments.find((a): a is TS.ArrowFunction | TS.FunctionExpression => isCallbackArgument(ts, a)) : undefined, given = fn && givenIn(fn, n as TS.CallExpression);
    if (given?.size && hoistable(n) && (comesAgain(n) || underTest(n) || perhapsCalled() || reader.acrossChange(n, [...given].map((of) => ({ of, path: [], fields: fieldsGiven(n as TS.CallExpression) }))))) { inGame.add(n); memo.clear(); }
    ts.forEachChild(n, byTurns);
  };
  byTurns(plan.root);
  /** What a call that is made as the script is built changes, that the program may come to more than once or not at all; and what the change is made by. */
  const changedAtBuild = (call: TS.CallExpression): string | undefined => {
    if (seenTo.has(call) || plan.errors.some((x) => x.node === call)) return undefined;
    const given: TS.Expression[] = [], declared = checker.getResolvedSignature(call);
    handedRows(call, (e) => given.push(e));
    const held = given.map((e) => ({ e, as: namedIn(e) })).find((x) => x.as);
    if (held?.as && underTest(call)) return `${held.e.getText()} is of ${held.as.getText()}, which was made when the script was built: what ${call.expression.getText()}() does to it is done once, then, and not in the game. Name it by itself: ${call.expression.getText()}() of ${held.as.getText()}, and not of ${held.e.getText()}.`;
    // (`SKILLS.get("heal")!(h)`, `ACTS[0](h)`: which function that is is not followed, and one that gives nothing is there for what it changes.)
    if (!functionOf(call) && within(call, plan.root) && hoistable(call) && ts.isExpressionStatement(call.parent) && declared?.declaration && !declared.declaration.getSourceFile().isDeclarationFile && checker.getReturnTypeOfSignature(declared).flags & ts.TypeFlags.Void) given.push(...call.arguments.filter((a) => !functionNamed(a) && !!(checker.getTypeAtLocation(a).flags & ts.TypeFlags.Object)));
    const what = given.map((e) => notFollowed(e)).find((x) => x);
    if (!what || comesOnce(call)) return undefined;
    let root = what;
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root) || ts.isAsExpression(root) || ts.isSatisfiesExpression(root) || ts.isCallExpression(root)) root = ts.isCallExpression(root) && root.arguments.length && ts.isPropertyAccessExpression(root.expression) && ts.isIdentifier(root.expression.expression) && root.expression.expression.text === "Object" ? root.arguments[0] : root.expression;
    const name = root.getText(), d = ts.isIdentifier(root) ? declarationOf(ts, checker, root) : undefined, mine = !!d && inside(d), does = call.expression.getText();
    const instead = !mine ? `Make ${name} inside the program.` : functionOf(call) ? `Make it in the program by itself: const ${name} = { … };` : `Give the function a name of its own, const act = (…) => { … };, and call that.`;
    return `${mine ? `What ${name} is` : name} was made when the script was built, and a program cannot change it while the map is played: what ${does}() does to it is done once, then, and not in the game. ${instead}`;
  };

  /* ── Numbering, and the tree the hoisted function follows ── */
  const hoist = (e: TS.Expression, items: PlanItem[]) => {
    const index = plan.hoisted.length;
    plan.hoisted.push(e);
    plan.index.set(e, index);
    items.push({ kind: "hoist", index, expr: e });
  };
  const value = (e: TS.Expression | undefined, items: PlanItem[]) => {
    if (!e) return;
    // `...base` is not an expression on its own: what it spreads is.
    if (ts.isSpreadElement(e)) { value(e.expression, items); return; }
    // A function written where a value goes — `let f = (x) => …`, `[a, () => …]`, `twice(() => …)` — is the program's (B3).
    const fn = functionWritten(e);
    if (fn) { callback(fn, items); return; }
    if (holdsFunction(e)) { descend(e, items); return; }
    if (hoistable(e) && !ofRecord(e)) {
      hoist(e, items);
      // `let best = ITEMS[0]`: the list it is a row of too, since the variable may be given another.
      if (ts.isVariableDeclaration(e.parent) && !(e.parent.parent.flags & ts.NodeFlags.Const) && ts.isElementAccessExpression(e) && (checker.getTypeAtLocation(e).flags & ts.TypeFlags.Object)) hoist(e.expression, items);
      return;
    }
    descend(e, items);
  };
  /** Whether an expression is the literal a record of the program's is made with, or one inside it: each field is a variable, given its own value (`const r = { hp: HP }; r.hp--`). */
  const ofRecord = (e: TS.Node): boolean => {
    let at = e;
    while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at)) at = at.expression;
    if (!ts.isObjectLiteralExpression(at)) return false;
    let p = e.parent;
    while (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p)) p = p.parent;
    if (ts.isVariableDeclaration(p)) return plan.game.has(p) && ts.isIdentifier(p.name) && checker.getIndexInfosOfType(checker.getTypeAtLocation(p.name)).length === 0;
    if (ts.isPropertyDeclaration(p)) return true;
    if (ts.isPropertyAssignment(p)) return ofRecord(p.parent);
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      // (`t.pos = { ...START }`, `this.pos = { x: X }`: the record in a field, as one that is a variable.)
      let on: TS.Expression = p.left;
      const field = ts.isPropertyAccessExpression(on) && checker.getIndexInfosOfType(checker.getTypeAtLocation(on)).length === 0;
      while (ts.isPropertyAccessExpression(on) || ts.isElementAccessExpression(on) || ts.isNonNullExpression(on)) on = on.expression;
      const d = ts.isIdentifier(on) ? declarationOf(ts, checker, on) : undefined;
      return d ? (on === p.left || field) && (plan.game.has(d) || (field && ts.isParameter(d))) : field && on.kind === ts.SyntaxKind.ThisKeyword;
    }
    return false;
  };
  /** Whether a function is one of what an expression gives — an item of a list written out, a field, either side of a choice — rather than handed to a call. */
  const holdsFunction = (e: TS.Node): boolean => {
    if (functionWritten(e)) return true;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    if (ts.isArrayLiteralExpression(e)) return e.elements.some(holdsFunction);
    if (ts.isObjectLiteralExpression(e)) return e.properties.some((p) => (ts.isPropertyAssignment(p) && holdsFunction(p.initializer)) || ts.isMethodDeclaration(p));
    if (ts.isConditionalExpression(e)) return holdsFunction(e.whenTrue) || holdsFunction(e.whenFalse);
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) return holdsFunction(e.left) || holdsFunction(e.right);
    return false;
  };
  /** Whether all a function changes in records is changed by lines of its own, `heal(m);`, which it always comes to and which can be worked out whole. */
  const changesInTurn = (fn: TS.FunctionLikeDeclaration, seen = new Set<TS.Node>()): boolean => {
    if (!fn.body || !ts.isBlock(fn.body) || seen.has(fn)) return false;
    const around = new Set(seen).add(fn);
    const changes = (n: TS.Node): boolean => {
      // (A function that names nothing of this one's changes what it is given, where it is called.)
      if (functionWritten(n) === n || ts.isFunctionDeclaration(n)) return holds(n, (x) => { const d = ts.isIdentifier(x) ? nameOf(x) : undefined; return !!d && within(d, fn) && !within(d, n); }, () => false);
      const target = ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment ? n.left : (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) ? n.operand : undefined;
      if (target && !ts.isIdentifier(target)) return true;
      let found = false;
      if (ts.isCallExpression(n)) handedRows(n, () => { found = true; });
      return found || holds(n, changes, () => true);
    };
    const { statements } = fn.body, leaves = (n: TS.Node): boolean => ts.isReturnStatement(n) || ts.isThrowStatement(n);
    return statements.every((s, i) => {
      if (i < statements.length - 1 && (leaves(s) || holds(s, leaves))) return false;
      if (!changes(s)) return true;
      if (!ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression) || s.expression.arguments.some(changes)) return false;
      const to = functionOf(s.expression);
      return !!to && ((!usesGame(ts, checker, to) && !actsInGame(ts, checker, to) && !answersInGame(ts, checker, to) && !keepsState(ts, checker, to)) || changesInTurn(to, around));
    });
  };
  /** Whether an argument makes a record, or a list of them, that the function changes: `run([{ hp: 1 }])`, `run(FOES.filter(…))`, `run(mk(1))`; not one that has a name. */
  const madeFor = (call: TS.CallExpression, a: TS.Expression): TS.Expression | undefined => {
    while (ts.isParenthesizedExpression(a) || ts.isAsExpression(a) || ts.isSatisfiesExpression(a) || ts.isNonNullExpression(a)) a = a.expression;
    if (ts.isIdentifier(a) || ts.isPropertyAccessExpression(a) || ts.isElementAccessExpression(a) || ts.isNewExpression(a)) return undefined;
    const fn = functionOf(call), type = checker.getTypeAtLocation(a), row = checker.isArrayType(type) ? checker.getIndexTypeOfType(type, ts.IndexKind.Number) : type;
    // (An instance goes by reference.)
    const rows = row && (row.isUnion() ? row.types : [row]);
    // (Written with a flag that differs, or a field one of them lacks, the rows are of several types.)
    if (!fn || !rows?.every((r) => r.flags & ts.TypeFlags.Object && !checker.isArrayType(r) && !checker.isTupleType(r) && !((r.symbol?.flags ?? 0) & ts.SymbolFlags.Class)) || !writesRow(fn, call.arguments.findIndex((x) => within(a, x)))) return undefined;
    // (What is changed once, and where the walk comes to it, is worked out as the map is built, as ever.)
    if (!comesAgain(call) && changesInTurn(fn)) return undefined;
    if (ts.isObjectLiteralExpression(a)) return a;
    let named = false, outside = false;
    rowsGiven(a, (name) => { const d = declarationOf(ts, checker, name); named ||= !d || inside(d);  outside ||= !!d && ts.isVariableDeclaration(d) && isTop(d); });
    if (named) return undefined;
    // (The records of a list outside, as for a copy of it that has a name.)
    const of = outsideRows(a);
    if (of && (comesAgain(call) || readElsewhere(of, call))) { error(a, copied(of, a)); return undefined; }
    return outside && !of ? undefined : a;
  };
  const descend = (e: TS.Node, items: PlanItem[]) => {
    const fn = functionWritten(e);
    if (fn) { callback(fn, items); return; }
    if (isFunctionValue(e)) { error(e, "A class written as a value is not supported inside program(); declare it with class."); return; }
    if (ts.isIdentifier(e)) {
      // A function of the script's own that reaches program() or trigger(): refused where the program names it.
      const decl = declarationOf(ts, checker, e);
      const own = decl && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl));
      const chain = own && reachesForbidden(ts, checker, own);
      if (chain) error(e, reachesForbiddenMessage(e.text, chain));
      return;
    }
    if (ts.isPropertyAccessExpression(e)) { value(e.expression, items); return; }
    if (ts.isElementAccessExpression(e)) { value(e.expression, items); value(e.argumentExpression, items); return; }
    if (ts.isCallExpression(e) || ts.isNewExpression(e)) {
      const lib = ts.isCallExpression(e) ? libraryCallName(ts, checker, e) : null;
      const clock = clockCall(ts, checker, e);
      if (clock) { error(e, clockMessage(clock)); return; }
      if (lib && FORBIDDEN_INSIDE.has(lib)) error(e, `${lib}() defines triggers of its own and cannot be used inside program(); inside, write conditions in an if and actions as statements.`);
      // The same through a method or a namespace import (`more.setup()`); a function called by its name is refused at the name, below.
      let called: TS.Expression = e.expression;
      while (ts.isParenthesizedExpression(called) || ts.isNonNullExpression(called)) called = called.expression;
      if (!lib && !ts.isIdentifier(called)) {
        const to = checker.getResolvedSignature(e)?.declaration;
        const chain = to && ts.isFunctionLike(to) && (to as TS.FunctionLikeDeclaration).body && !to.getSourceFile().isDeclarationFile ? reachesForbidden(ts, checker, to) : null;
        if (chain) error(e, reachesForbiddenMessage(calledName(ts, e), chain));
      }
      // `random()`, `sleep()`, … are the game's: their callee is never a value, however it is spelt (`ts.random()` through a namespace import).
      // Of a method call the object is the value, not the method: `cost.get(u.type)` has to leave `cost` — the Map — in reach, and a
      // method read off its object on its own has lost it.
      let callee: TS.Expression = e.expression;
      while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
      if (isTaskFunction(ts, checker, callee)) callback(callee, items);
      else if (!lib || !answeredByGame(ts, checker, ts.isPropertyAccessExpression(callee) ? callee.name as TS.Identifier : callee as TS.Identifier, lib)) value(ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) ? e.expression.expression : e.expression, items);
      for (const a of e.arguments ?? []) {
        let fn: TS.Expression = a;
        while (ts.isParenthesizedExpression(fn)) fn = fn.expression;
        if (isCallbackArgument(ts, fn) || isTaskFunction(ts, checker, fn)) callback(fn, items);
        else {
          const made = ts.isCallExpression(e) ? madeFor(e, a) : undefined;
          if (!made) { value(a, items); continue; }
          plan.madeAtCall.add(made);
          if (parameterWrite(e as TS.CallExpression, e.arguments!.indexOf(a)) === "grows") plan.grows.add(made);
          if (hoistable(made) && checker.isArrayType(checker.getTypeAtLocation(made))) hoist(made, items); else descend(made, items);
        }
      }
      return;
    }
    if (ts.isBinaryExpression(e)) { value(e.left, items); value(e.right, items); return; }
    if (ts.isPrefixUnaryExpression(e) || ts.isPostfixUnaryExpression(e)) { value(e.operand, items); return; }
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSpreadElement(e) || ts.isAwaitExpression(e) || ts.isTypeOfExpression(e) || ts.isVoidExpression(e) || ts.isDeleteExpression(e)) { value(e.expression, items); return; }
    if (ts.isConditionalExpression(e)) { value(e.condition, items); value(e.whenTrue, items); value(e.whenFalse, items); return; }
    if (ts.isTemplateExpression(e)) { for (const s of e.templateSpans) value(s.expression, items); return; }
    // JSX: what is inside its braces, in attributes and among the children, is a value like any other.
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) {
      const attributes = ts.isJsxElement(e) ? e.openingElement.attributes : ts.isJsxSelfClosingElement(e) ? e.attributes : undefined;
      for (const a of attributes?.properties ?? []) {
        if (ts.isJsxAttribute(a) && a.initializer && ts.isJsxExpression(a.initializer)) value(a.initializer.expression, items);
        else if (ts.isJsxSpreadAttribute(a)) value(a.expression, items);
      }
      for (const c of ts.isJsxSelfClosingElement(e) ? [] : e.children) {
        if (ts.isJsxExpression(c)) value(c.expression, items);
        else if (!ts.isJsxText(c)) descend(c, items);
      }
      return;
    }
    if (ts.isArrayLiteralExpression(e)) { for (const el of e.elements) value(el, items); return; }
    if (ts.isObjectLiteralExpression(e)) {
      for (const p of e.properties) {
        if (ts.isPropertyAssignment(p)) value(p.initializer, items);
        else if (ts.isShorthandPropertyAssignment(p)) value(p.name, items);
        else if (ts.isSpreadAssignment(p)) value(p.expression, items);
      }
      return;
    }
    ts.forEachChild(e, (c) => { if (ts.isExpression(c)) value(c, items); });
  };
  /** The defaults a pattern has (`{ size = SIZE }`), and what a parameter takes when the call leaves it out. */
  const inPattern = (name: TS.BindingName, items: PlanItem[]): void => {
    if (!ts.isIdentifier(name)) for (const el of name.elements) if (ts.isBindingElement(el)) { if (el.initializer) value(el.initializer, items); inPattern(el.name, items); }
  };
  const defaultsOf = (p: TS.ParameterDeclaration, items: PlanItem[]): void => { if (p.initializer) value(p.initializer, items); inPattern(p.name, items); };
  // The function given to an array method of the program: its parameters and its `let`s are the game's from here on (nothing
  // outside it can name them, so nothing planned so far is wrong), and its body is planned as a declared function's is.
  const callback = (fn: TS.ArrowFunction | TS.FunctionExpression, items: PlanItem[]) => {
    for (const p of fn.parameters) declare(p);
    collect(fn.body);
    written(fn.body);
    memo.clear();
    for (const p of fn.parameters) defaultsOf(p, items);
    if (ts.isBlock(fn.body)) { items.push({ kind: "block", items: block(fn.body.statements) }); return; }
    const inner: PlanItem[] = [];
    value(fn.body, inner);
    items.push({ kind: "block", items: inner });
  };
  const statement = (s: TS.Statement, items: PlanItem[], deferred: PlanItem[]) => {
    if (ts.isVariableStatement(s)) { declarations(s.declarationList, items); return; }
    if (ts.isExpressionStatement(s)) { value(s.expression, items); return; }
    if (ts.isBlock(s)) { items.push({ kind: "block", items: block(s.statements) }); return; }
    if (ts.isIfStatement(s)) {
      value(s.expression, items);
      items.push({ kind: "block", items: block([s.thenStatement]) });
      if (s.elseStatement) items.push({ kind: "block", items: block([s.elseStatement]) });
      return;
    }
    if (ts.isWhileStatement(s)) { value(s.expression, items); items.push({ kind: "block", items: block([s.statement]) }); return; }
    if (ts.isDoStatement(s)) { items.push({ kind: "block", items: block([s.statement]) }); value(s.expression, items); return; }
    if (ts.isForStatement(s)) {
      const inner: PlanItem[] = [];
      if (s.initializer) { if (ts.isVariableDeclarationList(s.initializer)) declarations(s.initializer, inner); else value(s.initializer, inner); }
      value(s.condition, inner);
      inner.push({ kind: "block", items: block([s.statement]) });
      value(s.incrementor, inner);
      items.push({ kind: "block", items: inner });
      return;
    }
    if (ts.isFunctionDeclaration(s)) {
      // Declared functions hoist in JavaScript: their build-time parts run after the block's constants exist.
      if (!s.body) return;
      const defaults: PlanItem[] = [];
      for (const p of s.parameters) defaultsOf(p, defaults);
      deferred.push({ kind: "block", items: [...defaults, ...block(s.body.statements)] });
      return;
    }
    if (ts.isClassDeclaration(s)) { deferred.push({ kind: "block", items: classItems(s) }); return; }
    // `enum Phase { Wait, Fight }` in the body: its members are known when the script is built, as at the top of a file.
    if (ts.isEnumDeclaration(s)) { items.push({ kind: "statement", node: s }); return; }
    if (ts.isReturnStatement(s)) { value(s.expression, items); return; }
    if (ts.isSwitchStatement(s)) { value(s.expression, items); for (const c of s.caseBlock.clauses) { if (ts.isCaseClause(c)) value(c.expression, items); items.push({ kind: "block", items: block(c.statements) }); } return; }
    if (ts.isForOfStatement(s) || ts.isForInStatement(s)) { value(s.expression, items); if (ts.isVariableDeclarationList(s.initializer)) for (const d of s.initializer.declarations) inPattern(d.name, items); items.push({ kind: "block", items: block([s.statement]) }); return; }
    if (ts.isLabeledStatement(s)) { statement(s.statement, items, deferred); return; }
    if (ts.isThrowStatement(s)) { value(s.expression, items); return; }
    if (ts.isTryStatement(s)) {
      items.push({ kind: "block", items: block(s.tryBlock.statements) });
      if (s.catchClause) items.push({ kind: "block", items: block(s.catchClause.block.statements) });
      if (s.finallyBlock) items.push({ kind: "block", items: block(s.finallyBlock.statements) });
      return;
    }
    // break / continue / empty / types: nothing runs at build time.
  };
  // What a class of the body computes when the script is built: inside a field's first value, and inside each body, as a declared function's.
  const classItems = (c: TS.ClassDeclaration): PlanItem[] => {
    const items: PlanItem[] = [];
    for (const m of c.members) {
      if (ts.isPropertyDeclaration(m)) value(m.initializer, items);
      else if ((ts.isConstructorDeclaration(m) || ts.isMethodDeclaration(m) || ts.isAccessor(m)) && m.body) {
        // A parameter's default (`size = 8`, `limit = 30 * SECOND`) is worked out where the call leaves it out.
        for (const p of m.parameters) defaultsOf(p, items);
        items.push({ kind: "block", items: block(m.body.statements) });
      }
    }
    return items;
  };
  /** `const had = five(P1)`, `[five(P1), five(P2)]`, `{ a: five(P1) }` of a function of the script's own that gives a condition: what it says here is what is kept. */
  const conditionsKept = (x: TS.Expression): TS.CallExpression[] => {
    while (ts.isParenthesizedExpression(x)) x = x.expression;
    if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap(conditionsKept);
    if (ts.isObjectLiteralExpression(x)) return x.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? conditionsKept(p.initializer) : []));
    return ts.isCallExpression(x) && ownFunction(ts, checker, x) && isConditionType(ts, checker, checker.getTypeAtLocation(x)) ? [x] : [];
  };
  /** `const c = mk(P).get();`: what the lists named there are, to tell whether the new one is one of them. */
  const namesOutside = (init: TS.Expression, items: PlanItem[]): void => {
    if (!plan.index.has(init) || ts.isIdentifier(init) || !checker.isArrayType(checker.getNonNullableType(checker.getTypeAtLocation(init)))) return;
    const look = (n: TS.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if (ts.isIdentifier(n) && !plan.index.has(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) { const d = nameOf(n); if (d && ts.isVariableDeclaration(d) && !d.getSourceFile().isDeclarationFile && !inside(d) && checker.getTypeAtLocation(n).flags & ts.TypeFlags.Object && !checker.getTypeAtLocation(n).getCallSignatures().length && hoistable(n)) hoist(n, items); return; }
      ts.forEachChild(n, look);
    };
    look(init);
  };
  const declarations = (list: TS.VariableDeclarationList, items: PlanItem[]) => {
    const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
    for (const d of list.declarations) {
      if (isConst && plan.game.has(d)) {
        value(d.initializer, items);
        if (d.initializer) namesOutside(d.initializer, items);
        // (`const w = clone(BASE)`, a record the program changes: made in the game, by what is handed over.)
        let made = d.initializer;
        while (made && (ts.isParenthesizedExpression(made) || ts.isAsExpression(made) || ts.isNonNullExpression(made) || ts.isSatisfiesExpression(made))) made = made.expression;
        if (made && ts.isCallExpression(made) && plan.index.has(d.initializer!) && functionOf(made)) for (const a of made.arguments) if (!functionWritten(a)) value(a, items);
        inPattern(d.name, items);
        continue;
      }
      if (isConst) {
        if (!d.initializer) { error(d, "A constant needs a value."); continue; }
        // (`const w = memory.map.width` reads the game: a const of the program's, like one computed from its variables.)
        let init: TS.Expression = d.initializer;
        while (ts.isParenthesizedExpression(init)) init = init.expression;
        // `const f = (x) => …` (B3): a function the program calls with its own values, so its body is planned as a declared
        // function's. One that uses nothing of the program stays a value of the script too, which build-time code may call.
        const fn = functionWritten(init);
        if (fn) {
          if (hoistable(d.initializer)) { plan.consts.set(d, plan.constList.length); plan.constList.push(d); items.push({ kind: "const", decl: d }); }
          else plan.game.add(d);
          callback(fn, items);
          continue;
        }
        if (holdsFunction(init)) { plan.game.add(d); memo.clear(); descend(d.initializer, items); continue; }
        const asked = conditionsKept(init);
        if (asked.length && ts.isArrayLiteralExpression(init)) error(asked[0], `${asked[0].getText()} is a condition of the game, which a list keeps as one: it would be asked where the list is read, not here. To keep what it says now, have ${asked[0].expression.getText()}() give a boolean: (…): boolean => ….`);
        if (hoistable(d.initializer) && !isGameCell(init) && !asked.length && !isConditionAsBoolean(ts, checker, d.initializer)) { plan.consts.set(d, plan.constList.length); plan.constList.push(d); items.push({ kind: "const", decl: d }); continue; }
        // A const computed from the program's variables lives in the game like a let; the checker keeps it from being reassigned.
        plan.game.add(d);
        memo.clear();
        descend(d.initializer, items);
        inPattern(d.name, items);
        continue;
      }
      value(d.initializer, items);
      if (d.initializer) namesOutside(d.initializer, items);
      inPattern(d.name, items);
    }
  };
  const block = (statements: readonly TS.Statement[]): PlanItem[] => {
    const items: PlanItem[] = [];
    const deferred: PlanItem[] = [];
    for (const s of statements) statement(s, items, deferred);
    items.push(...deferred);
    return items;
  };
  /** What of the build-time parts goes by a list whose rows change on the way: names it, or a name or a function that does. */
  function goesByRows(): void {
    const lists = plan.builtLists, never = new Set<TS.Node>();
    const names = (n: TS.Node, seen: Set<TS.Node>): boolean => (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n && !checker.getSymbolAtLocation(n.parent.expression)?.declarations?.some(ts.isNamespaceImport)) && goes(nameOf(n), seen)) || !!ts.forEachChild(n, (c) => names(c, seen) || undefined);
    const goes = (d: TS.Node | undefined, seen: Set<TS.Node>): boolean => {
      if (!d || never.has(d) || seen.has(d) || d.getSourceFile().isDeclarationFile) return false;
      if (lists.has(d)) return true;
      seen.add(d);
      const of = ts.isVariableDeclaration(d) ? d.initializer : ts.isFunctionDeclaration(d) ? d.body : undefined;
      return !!of && names(of, seen);
    };
    const asks = (n: TS.Node): boolean => { const seen = new Set<TS.Node>(), is = lists.has(n) || names(n, seen); if (!is) for (const d of seen) never.add(d); return is; };
    for (const e of plan.hoisted) if (asks(e)) plan.anew.add(e);
    for (const d of plan.constList) if (lists.has(d) || asks(d.initializer!)) plan.anew.add(d);
  }
  // A parameter's default, worked out where a call leaves it out: what it names of the file is the script's.
  const defaults: PlanItem[] = [];
  if (options.parameters) for (const p of arrow?.parameters ?? []) defaultsOf(p, defaults);
  if (plan.expression) { const items: PlanItem[] = []; value(plan.expression, items); plan.tree = [...defaults, ...items]; return plan; }
  if (ts.isClassDeclaration(plan.root)) { plan.tree = classItems(plan.root); return plan; }
  plan.tree = block(plan.body.statements);
  if (plan.builtLists.size) goesByRows();
  if (defaults.length) plan.tree = [...defaults, ...plan.tree];
  // (A function at the top of a file may be run while the script is built, where its lists are its own business.)
  if (!options.parameters) for (const e of changedOutside(ts, checker, plan, changedAtBuild, settled)) error(e.node, e.message);
  return plan;
}

/** What an array, a Map or a Set is changed by; and those that, done again, would find another state than the first time. */
const CHANGES: ReadonlySet<string> = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete", "clear"]);
const CHANGES_AGAIN: ReadonlySet<string> = new Set(["push", "pop", "shift", "unshift", "splice", "reverse", "set", "add", "delete", "clear"]);

/**
 * `queue.shift()`, `gold.set(1, 6)` written in a program's body, of a list, a Map or a Set made outside it: it was made
 * when the script was built, and is changed then, once, however often the program comes by: the loop had the first of
 * the queue for ever. As a statement nothing would be left of it. Not one inside something else worked out whole when
 * the script is built (`ITEMS.map((x) => { seen.push(x); … })`), and not one whose value is used where the program
 * comes by once, which is right as it stands. The same through a function of the script's that does it (`next()`,
 * `log("a")`, `bag.add(3)`), whose call is worked out when the script is built.
 */
function changedOutside(ts: typeof TS, checker: TS.TypeChecker, plan: ProgramPlan, fields: (call: TS.CallExpression) => string | undefined, known: (e: TS.Expression) => boolean): { node: TS.Node; message: string }[] {
  const strip = (e: TS.Expression): TS.Expression => { while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression; return e; };
  const found: { node: TS.Node; message: string }[] = [], hoisted = new Set<TS.Node>([...plan.hoisted, ...plan.constList.flatMap((d) => (d.initializer ? [d.initializer] : []))]);
  const within = (d: TS.Node, of: TS.Node): boolean => { for (let n: TS.Node | undefined = d; n; n = n.parent) if (n === of) return true; return false; };
  const listener = ts.isExpressionStatement(plan.root), heard = ts.isExpressionStatement(plan.root) && ts.isCallExpression(plan.root.expression) ? plan.root.expression.expression : undefined, on = heard && ts.isPropertyAccessExpression(heard) ? `on.${heard.name.text}` : "on";
  /** What a place is of: `bag` of `bag.items[0]`, or `this`. */
  const rootOf = (e: TS.Expression): TS.Expression => { e = strip(e); while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) e = strip(e.expression); return e; };
  /** The list, Map or Set a call changes by a method of its own, and the variable outside the program it is of (or is). */
  type Change = { list: TS.Expression; of: TS.Expression; how: string; decl?: TS.VariableDeclaration };
  const changed = (n: TS.Node): Change | undefined => {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || !CHANGES.has(n.expression.name.text)) return undefined;
    if (!checker.getResolvedSignature(n)?.declaration?.getSourceFile().isDeclarationFile || libraryCallName(ts, checker, n)) return undefined;
    const list = strip(n.expression.expression), of = rootOf(list), decl = made(of);
    return { list, of, how: n.expression.name.text, ...(decl ? { decl } : {}) };
  };
  const made = (of: TS.Expression): TS.VariableDeclaration | undefined => {
    const decl = ts.isIdentifier(of) ? declarationOf(ts, checker, of) : undefined;
    return decl && ts.isVariableDeclaration(decl) && !decl.getSourceFile().isDeclarationFile && !within(decl, plan.root) && !isTopShared(ts, checker, decl) ? decl : undefined;
  };
  /** The function of the script a call runs. */
  const ran = (n: TS.CallExpression): TS.FunctionLikeDeclaration | undefined => {
    const fn = checker.getResolvedSignature(n)?.declaration;
    return fn && ts.isFunctionLike(fn) && (fn as TS.FunctionLikeDeclaration).body && !fn.getSourceFile().isDeclarationFile ? fn as TS.FunctionLikeDeclaration : undefined;
  };
  /**
   * A cache: a function that looks in the list before it puts something there, and gives back what is kept, is as good
   * the second time. Not one that says whether it was there, nor one that puts back what it read (`gold.set(p, gold.get(p) + 5)`).
   */
  const LOOKS = /^(has|get|indexOf|includes|find|findIndex|some)$/;
  const isCache = (fn: TS.FunctionLikeDeclaration, call: TS.CallExpression, list: TS.Expression): boolean => {
    const looks = (x: TS.Node): boolean => (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && LOOKS.test(x.expression.name.text) && strip(x.expression.expression).getText() === list.getText()) || !!ts.forEachChild(x, (c) => looks(c) || undefined);
    const same = (x: TS.Expression) => strip(x).getText() === list.getText();
    const leaves = (x: TS.Node): boolean => ts.isReturnStatement(x) || (!ts.isFunctionLike(x) && !!ts.forEachChild(x, (c) => leaves(c) || undefined));
    // (`for (const r of reg) if (r.n === s) return r.id;`, the same by its places, and `reg.filter(…)[0]`.)
    const searches = (x: TS.Node): boolean => {
      if (x.pos > call.pos) return false;
      if (ts.isForOfStatement(x) && same(x.expression) && leaves(x.statement)) return true;
      if (ts.isForStatement(x) && x.condition && x.condition.getText().includes(`${list.getText()}.length`) && leaves(x.statement)) return true;
      if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === "filter" && same(x.expression.expression)) return ts.isElementAccessExpression(x.parent) || (ts.isPropertyAccessExpression(x.parent) && x.parent.name.text === "length");
      return !!ts.forEachChild(x, (c) => searches(c) || undefined);
    };
    // (`if (!rows.length) for (…) rows.push(…);`, `while (rows.length <= n) rows.push(…);`: filled once, or as far as is asked, and there the second time.)
    const long = (x: TS.Expression): boolean => { x = strip(x); return ts.isPropertyAccessExpression(x) && x.name.text === "length" && same(x.expression); };
    // (Not with what the first who asks has given: `if (!q.length) q.push(n)`.)
    // (Or with what is made of that, by whatever names of the function's: `const m = n * 2; if (!q.length) q.push(m);`.)
    const followed = new Set<TS.Node>();
    const byCaller = (x: TS.Node): boolean => (ts.isIdentifier(x) && ((d) => !!d && within(d, fn) && (fn.parameters.some((p) => within(d, p)) || (ts.isVariableDeclaration(d) && !followed.has(d) && !!followed.add(d) && (madeOf(d) || setTo(fn.body!, d)))))(declarationOf(ts, checker, x))) || !!ts.forEachChild(x, (c) => byCaller(c) || undefined);
    const madeOf = (d: TS.VariableDeclaration): boolean => (d.initializer ? byCaller(d.initializer) : ts.isForOfStatement(d.parent.parent) && byCaller(d.parent.parent.expression));
    const setTo = (x: TS.Node, d: TS.Node): boolean => (ts.isBinaryExpression(x) && x.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && x.operatorToken.kind <= ts.SyntaxKind.LastAssignment && ts.isIdentifier(x.left) && declarationOf(ts, checker, x.left) === d && byCaller(x.right)) || !!ts.forEachChild(x, (c) => setTo(c, d) || undefined);
    const fills = (): boolean => {
      for (let n: TS.Node = call, p = n.parent; p && n !== fn; n = p, p = p.parent) {
        if (ts.isWhileStatement(p) && n === p.statement && ts.isBinaryExpression(p.expression) && [ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken].includes(p.expression.operatorToken.kind) && long(p.expression.left)) return !byCaller(p.statement);
        if (!ts.isIfStatement(p) || n !== p.thenStatement) continue;
        const test = strip(p.expression);
        if (ts.isPrefixUnaryExpression(test) ? test.operator === ts.SyntaxKind.ExclamationToken && long(test.operand) : ts.isBinaryExpression(test) && /^===?$/.test(test.operatorToken.getText()) && long(test.left) && test.right.getText() === "0") return !byCaller(p.thenStatement);
      }
      return false;
    };
    // (`if (seen.has(n)) return 0;`: says whether it was there, which is so only the second time.)
    const says = (x: TS.Node): boolean => (ts.isIfStatement(x) && looks(x.expression) && ((then) => ts.isReturnStatement(then) && !!then.expression && (ts.isLiteralExpression(strip(then.expression)) || ts.isPrefixUnaryExpression(strip(then.expression))))(ts.isBlock(x.thenStatement) && x.thenStatement.statements.length === 1 ? x.thenStatement.statements[0] : x.thenStatement)) || (!ts.isFunctionLike(x) && !!ts.forEachChild(x, (c) => says(c) || undefined));
    const signature = checker.getSignatureFromDeclaration(fn as TS.SignatureDeclaration), gives = signature && checker.getReturnTypeOfSignature(signature);
    return !!gives && !(gives.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.BooleanLike)) && !says(fn.body!) && (looks(fn.body!) || searches(fn.body!) || (/^(push|set|add)$/.test((call.expression as TS.PropertyAccessExpression).name.text) && fills())) && !call.arguments.some(looks);
  };
  /** `path.push(s); …; path.pop();`: what is put in is taken out again, in the same block, and nothing leaves in between. */
  const takenBack = (call: TS.CallExpression, list: TS.Expression): boolean => {
    const line = call.parent, block = line.parent, how = (n: TS.Node): string | undefined => {
      const c = ts.isExpressionStatement(n) ? strip(n.expression) : undefined;
      return c && ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && strip(c.expression.expression).getText() === list.getText() && c.arguments.length === (c.expression.name.text === "push" ? 1 : 0) ? c.expression.name.text : undefined;
    };
    if (!/^(push|pop)$/.test(how(line) ?? "") || !ts.isBlock(block)) return false;
    let open = 0;
    const leaves = (n: TS.Node): boolean => ts.isReturnStatement(n) || ts.isBreakStatement(n) || ts.isContinueStatement(n) || ts.isThrowStatement(n) || (!ts.isFunctionLike(n) && !!ts.forEachChild(n, (c) => leaves(c) || undefined));
    for (const s of block.statements) { const h = how(s); if (h === "push") open++; else if (h === "pop") { if (--open < 0) return false; } else if (open && leaves(s)) return false; }
    return open === 0;
  };
  /** Whether a list, of a name or in a field (`G.log`, `this.lines`), is only ever put into, a line each (`warnings.push(…);`): nothing goes by what is in it. */
  const onlyNoted = (decl: TS.VariableDeclaration, list: TS.Expression): boolean => {
    const id = ts.isPropertyAccessExpression(list) ? list.name : ts.isIdentifier(list) ? list : undefined;
    const named = (n: TS.Identifier | TS.PrivateIdentifier): TS.Node | undefined => (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? checker.getSymbolAtLocation(n)?.valueDeclaration : ts.isIdentifier(n) ? declarationOf(ts, checker, n) : undefined);
    const of = id && named(id);
    if (!id || !of || of.getSourceFile().isDeclarationFile) return false;
    /** Whether what a field of that name is read from may be the very object that has the list, under another type: `size(l: Logger)` given a Log. */
    const holder = checker.getTypeAtLocation(of.parent), mayHold = (x: TS.Expression): boolean => checker.isTypeAssignableTo(holder, checker.getNonNullableType(checker.getTypeAtLocation(x)));
    /** The line that puts something in the list named here: `rows.push(…);`. */
    const noted = (n: TS.Node): TS.Node | undefined => {
      const at = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? n.parent : n, call = ts.isPropertyAccessExpression(at.parent) && at.parent.expression === at ? at.parent.parent : undefined;
      return call && changed(call)?.list === at && ts.isExpressionStatement(call.parent) ? call.parent : undefined;
    };
    const look = (n: TS.Node): boolean => {
      if (ts.isTypeNode(n)) return true;
      if (!(ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) || n.text !== id.text || n === (of as TS.NamedDeclaration).name) return !ts.forEachChild(n, (c) => !look(c) || undefined);
      if (named(n) !== of) return !(of !== decl && (ts.isBindingElement(n.parent) || ts.isShorthandPropertyAssignment(n.parent) || (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n && mayHold(n.parent.expression))));
      if (noted(n)) return true;
      // (`if (notes.length < 50) notes.push(s);`, `calls.set(k, (calls.get(k) ?? 0) + 1);`: asked for what is put in alone.)
      for (let x: TS.Node = n, p = n.parent; p && !ts.isFunctionLike(p); x = p, p = p.parent) {
        const only = ts.isIfStatement(p) && x === p.expression && !p.elseStatement ? p.thenStatement : undefined, line = only && ts.isBlock(only) && only.statements.length === 1 ? only.statements[0] : only;
        if (line ?? ts.isExpressionStatement(p)) return names(line ?? p);
      }
      return false;
    };
    /** Whether a line is one that puts something in the list. */
    const names = (line: TS.Node): boolean => { const c = ts.isExpressionStatement(line) ? changed(strip(line.expression)) : undefined, x = c && (ts.isPropertyAccessExpression(c.list) ? c.list.name : c.list); return !!x && (ts.isIdentifier(x) || ts.isPrivateIdentifier(x)) && named(x) === of; };
    return (scriptSources.get(checker) ?? [decl.getSourceFile()]).every(look);
  };
  /**
   * What a call of a function of the script's changes outside the program, itself or through another it calls: `self`, what `this` is there; `who`:
   * where it asks which player CurrentPlayer is, for whom a cache has another answer in each player's run.
   */
  const through = (call: TS.CallExpression, self?: TS.VariableDeclaration, seen = new Set<TS.Node>(), who = asksOfCurrent(ts, checker, call)): Change & { decl: TS.VariableDeclaration } | undefined => {
    const fn = ran(call);
    if (!fn || seen.has(fn)) return undefined;
    seen.add(fn);
    const on = ts.isPropertyAccessExpression(call.expression) ? rootOf(call.expression.expression) : undefined, own = on && (on.kind === ts.SyntaxKind.ThisKeyword ? self : made(on));
    const look = (n: TS.Node): Change & { decl: TS.VariableDeclaration } | undefined => {
      const c = changed(n), decl = c && (c.of.kind === ts.SyntaxKind.ThisKeyword ? own : c.decl);
      // (A list one of the functions on the way here made is a new one at every call.)
      if (c && decl && ![...seen].some((f) => within(decl, f)) && !(isCache(fn, n as TS.CallExpression, c.list) && !who) && !takenBack(n as TS.CallExpression, c.list) && !onlyNoted(decl, c.list)) return { ...c, decl };
      return (ts.isCallExpression(n) ? through(n, own, seen, who) : undefined) ?? ts.forEachChild(n, look);
    };
    return look(fn.body!);
  };
  /** Whether the program, or a function, uses one of these anywhere but in `here`. */
  const usedElsewhere = (decls: readonly TS.Node[], here: readonly TS.Node[]): boolean => {
    const look = (n: TS.Node, runs: boolean): boolean => {
      if (here.includes(n) || ts.isTypeNode(n)) return false;
      if (runs && ts.isIdentifier(n) && !decls.includes(n.parent)) { const d = declarationOf(ts, checker, n); return !!d && decls.includes(d); }
      const inner = runs || ts.isFunctionLike(n);
      return !!ts.forEachChild(n, (c) => look(c, inner) || undefined);
    };
    return [...new Set([plan.root.getSourceFile(), ...decls.map((d) => d.getSourceFile())])].some((f) => look(f, false));
  };
  const say = (node: TS.CallExpression, c: Change & { decl: TS.VariableDeclaration }, by?: TS.FunctionLikeDeclaration): void => {
    const name = c.of.kind === ts.SyntaxKind.ThisKeyword ? c.decl.name.getText() : c.list.getText(), whole = c.of.kind === ts.SyntaxKind.ThisKeyword || c.list === c.of;
    const kind = checker.getTypeAtLocation(whole ? c.decl.name : c.list).symbol?.name, it = c.of.kind === ts.SyntaxKind.ThisKeyword ? name : kind === "Map" || kind === "Set" ? `the ${kind}` : "the list";
    const start = c.decl.initializer && whole ? `const ${name}${c.decl.type ? `: ${c.decl.type.getText()}` : ""} = ${c.decl.initializer.getText()};`.replace(/\s+/g, " ") : "";
    // (A function of the file's sees nothing of a program's: it goes in with the list. A method is told by its object.)
    const mover = by && !ts.isMethodDeclaration(by) && !ts.isMethodDeclaration(ran(node) ?? by) ? node.expression.getText() : undefined;
    found.push({ node, message: `${name} was made when the script was built, and a program cannot change it while the map is played: ${by ? `what ${node.expression.getText()}() does to it is done once, then, and not in the game.` : `${c.how}() here is not done in the game.`} ${listener ? `Write a program with ${it} in it, and this ${on}() inside it.` : `Make ${it}${mover ? ` and ${mover}()` : ""} inside the program${start && start.length <= 60 ? `: ${start}` : "."}`}` });
  };
  /** Whether a call stands as a line, or as the last of one: `k > 0 && heal(hut, 1);`. */
  const isLine = (n: TS.Node): boolean => { let p = n.parent; while (ts.isParenthesizedExpression(p) || (ts.isBinaryExpression(p) && p.right === n && shorts(p)) || (ts.isConditionalExpression(p) && p.condition !== n && !known(p.condition))) { n = p; p = p.parent; } return ts.isExpressionStatement(p); };
  const shorts = (n: TS.BinaryExpression): boolean => [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind);
  const givenField = (call: TS.CallExpression): void => { const message = fields(call); if (message && !found.some((x) => x.node === call)) found.push({ node: call, message }); };
  const walked = new Set<TS.Node>();
  /** What a function that a call runs changes of a record made outside, by the calls in it. */
  const runs = (call: TS.CallExpression): void => {
    const fn = ran(call);
    if (!fn || walked.has(fn)) return;
    walked.add(fn);
    const inner = (n: TS.Node): void => { if (ts.isCallExpression(n)) { givenField(n); runs(n); } if (!ts.isFunctionLike(n)) ts.forEachChild(n, inner); };
    inner(fn.body!);
  };
  /** `again`: the program may come by here more than once; `maybe`: or not at all. */
  const look = (n: TS.Node, built: boolean, again: boolean, maybe: boolean): void => {
    if (hoisted.has(n)) built = true;
    if (ts.isFunctionLike(n)) { if (built) return; again = true; }
    const c = changed(n);
    if (c?.decl) {
      const call = n as TS.CallExpression, statement = ts.isExpressionStatement(n.parent) || ts.isVoidExpression(n.parent);
      // (clear() gives nothing back, so that one on its own line stood, and is right where the program comes by once.)
      if ((statement && c.how !== "clear") || (CHANGES_AGAIN.has(c.how) && (again || (maybe && usedElsewhere([c.decl], [n]))))) say(call, { ...c, decl: c.decl });
    } else if (ts.isCallExpression(n) && asksOfCurrent(ts, checker, n) && through(n)) {
      const t = through(n)!, name = t.decl.name.getText();
      found.push({ node: n, message: `${n.expression.getText()}() changes ${name}, which was made when the script was built, and asks which player CurrentPlayer is, which is known only in the game. Make ${name} and ${n.expression.getText()}() inside the program, or name the player himself: ${n.expression.getText()}(P1).` });
    } else if (built && (again || maybe) && ts.isCallExpression(n)) {
      const fn = ran(n), t = fn && through(n);
      if (t && CHANGES_AGAIN.has(t.how) && (again || usedElsewhere([t.decl, ts.isVariableDeclaration(fn.parent) ? fn.parent : fn], [n, fn]))) say(n, t, fn);
    }
    if (ts.isCallExpression(n)) { if ((built || isLine(n)) && (again || maybe)) givenField(n); runs(n); }
    // (`k > 0 && heal(hut, 1)`; where the script knows the left side, the other is come to or it is not there.)
    if (ts.isBinaryExpression(n) && !built && shorts(n) && !known(n.left)) { look(n.left, built, again, maybe); look(n.right, built, again, true); return; }
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n)) {
      ts.forEachChild(n, (x) => look(x, built, again, maybe || x !== (ts.isIfStatement(n) ? n.expression : n.condition)));
      return;
    }
    if (ts.isSwitchStatement(n)) { look(n.expression, built, again, maybe); look(n.caseBlock, built, again, true); return; }
    if (ts.isCatchClause(n)) maybe = true;
    const loop = ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n);
    ts.forEachChild(n, (x) => look(x, built, again || (loop && !((ts.isForOfStatement(n) || ts.isForInStatement(n)) && x === n.expression)), maybe));
  };
  look(listener ? plan.root : plan.body, false, listener, false);
  return found;
}

/** The `__kind` brand of a type (`"fixed"`, `"unit"`, …), when it has one. */
export function brandOfType(ts: typeof TS, checker: TS.TypeChecker, type: TS.Type): string | undefined {
  void ts;
  for (const t of type.isIntersection() ? type.types : [type]) {
    const p = t.getProperty("__kind");
    if (!p) continue;
    const pt = checker.getTypeOfSymbol(p);
    const name = (pt.isUnion() ? pt.types : [pt]).find((x): x is TS.StringLiteralType => x.isStringLiteral());
    if (name) return name.value;
  }
  return undefined;
}

/** Whether a quotient written in a program divides whole numbers: neither side is typed `fixed` (`7 / 2` is 3; `7 / fixed(2)` is 3.5). */
export function wholeQuotient(ts: typeof TS, checker: TS.TypeChecker, e: TS.BinaryExpression): boolean {
  return wholeArithmetic(ts, checker, e) !== "fraction";
}

/**
 * How a sum, difference, product or quotient written in a program computes when its sides are known as the script is
 * built: as the game would — in 32 bits, signed ("i32") or from 0 up ("u32"), by what the sides are typed — or as a
 * fraction when either side is typed `fixed`. (A side whose value is a fraction computes as one whatever this says.)
 */
export function wholeArithmetic(ts: typeof TS, checker: TS.TypeChecker, e: TS.BinaryExpression): "i32" | "u32" | "fraction" {
  const brands = [brandOfType(ts, checker, checker.getTypeAtLocation(e.left)), brandOfType(ts, checker, checker.getTypeAtLocation(e.right))];
  return brands.includes("fixed") ? "fraction" : brands.includes("u32") ? "u32" : "i32";
}

/** The arithmetic of whole numbers at build time, as JavaScript source: `(a, b) => …` taking the operator's sides. */
function wholeHelper(ts: typeof TS, f: TS.NodeFactory, op: "+" | "-" | "*" | "/", bits: "i32" | "u32"): TS.ArrowFunction {
  const a = f.createIdentifier("a"), b = f.createIdentifier("b");
  const isWhole = (x: TS.Identifier) => f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Number"), "isInteger"), undefined, [x]);
  let test: TS.Expression = f.createLogicalAnd(isWhole(a), isWhole(b));
  if (op === "/") test = f.createLogicalAnd(test, f.createStrictInequality(b, f.createNumericLiteral(0)));
  const raw: TS.Expression = op === "+" ? f.createAdd(a, b) : op === "-" ? f.createSubtract(a, b) : op === "*" ? f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Math"), "imul"), undefined, [a, b]) : f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Math"), "trunc"), undefined, [f.createDivide(a, b)]);
  const wrapped = op === "/" ? raw : bits === "u32" ? f.createUnsignedRightShift(f.createParenthesizedExpression(raw), f.createNumericLiteral(0)) : f.createBitwiseOr(f.createParenthesizedExpression(raw), f.createNumericLiteral(0));
  const plain: TS.Expression = op === "+" ? f.createAdd(a, b) : op === "-" ? f.createSubtract(a, b) : op === "*" ? f.createMultiply(a, b) : f.createDivide(a, b);
  return f.createArrowFunction(undefined, undefined, [f.createParameterDeclaration(undefined, undefined, "a"), f.createParameterDeclaration(undefined, undefined, "b")], undefined, f.createToken(ts.SyntaxKind.EqualsGreaterThanToken), f.createConditionalExpression(test, undefined, wrapped, undefined, plain));
}


/** What a descriptor's `hoisted()` returns: a thunk per hoisted expression, and a memoised thunk per build-time constant. */
export interface HoistedThunks { h: (() => unknown)[]; /** `anew`: what it gave is forgotten, and worked out again when it is next asked. */ c: ((() => unknown) & { anew?: () => void })[] }

/**
 * The arrow the transformer emits in the program's place: hoisted expressions as thunks
 * into `__h`, build-time constants as memoised thunks into `__c` (a reference to a
 * constant becomes `__c[i]()`, so nothing runs before something needs it), returned
 * together. A constant that throws marks the error with its index, so the compiler can
 * report it at the declaration.
 */
export function hoistedFunction(ts: typeof TS, checker: TS.TypeChecker, plan: ProgramPlan, context: TS.TransformationContext): TS.ArrowFunction {
  const f = ts.factory;
  const h = f.createIdentifier("__h");
  const c = f.createIdentifier("__c");
  const m = f.createIdentifier("__m");
  const arrow = (params: string[], body: TS.ConciseBody) => f.createArrowFunction(undefined, undefined, params.map((p) => f.createParameterDeclaration(undefined, undefined, p)), undefined, f.createToken(ts.SyntaxKind.EqualsGreaterThanToken), body);
  // Every reference to a build-time constant of the body becomes a call of its thunk.
  // A constant's value: its thunk called — and, for a name taken out of a pattern (`const { n, d } = waves[0]`), that name of
  // what the thunk gives, which for a pattern is an object of every name it binds.
  // (Not a constant of a function that is written out here whole, which stays a name of it: `() => { const l = [1, 2]; for (const m of l) … }`.)
  let written: TS.Node | undefined;
  const constant = (id: TS.Identifier): TS.Expression | undefined => {
    const decl = declarationOf(ts, checker, id);
    if (!decl || (written && decl.pos >= written.pos && decl.end <= written.end && decl.getSourceFile() === written.getSourceFile())) return undefined;
    const owner = owningDeclaration(ts, decl);
    const i = ts.isVariableDeclaration(owner) ? plan.consts.get(owner) : undefined;
    if (i === undefined) return undefined;
    const call = f.createCallExpression(f.createElementAccessExpression(c, f.createNumericLiteral(i)), undefined, []);
    return ts.isBindingElement(decl) && ts.isIdentifier(decl.name) ? f.createPropertyAccessExpression(call, decl.name.text) : call;
  };
  const SHIFT_OPS: Partial<Record<TS.SyntaxKind, "<<" | ">>" | ">>>">> = { [ts.SyntaxKind.LessThanLessThanToken]: "<<", [ts.SyntaxKind.GreaterThanGreaterThanToken]: ">>", [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: ">>>" };
  const WHOLE_OPS: Partial<Record<TS.SyntaxKind, "+" | "-" | "*" | "/">> = { [ts.SyntaxKind.PlusToken]: "+", [ts.SyntaxKind.MinusToken]: "-", [ts.SyntaxKind.AsteriskToken]: "*", [ts.SyntaxKind.SlashToken]: "/" };
  const players = playersAsked(ts, checker);
  const rewrite = (node: TS.Node): TS.Node => {
    if (ts.isTypeNode(node)) return node;
    const asked = players(node, rewrite);
    if (asked) return asked;
    // Whole numbers compute in a program as they do in the game: `7 / 2` is 3 and `i + 2147483647` wraps (`7 / fixed(2)`
    // is 3.5, a u32 wraps from 0 up). A sum, difference, product or quotient whose sides are not typed `fixed` goes
    // through a helper that computes it so when both sides are whole, and as JavaScript does otherwise.
    // (Math.abs of a whole number wraps as the game's does: abs(−2 147 483 648) is −2 147 483 648.)
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Math" && node.expression.name.text === "abs" && node.arguments.length === 1 && brandOfType(ts, checker, checker.getTypeAtLocation(node.arguments[0])) !== "fixed") {
      const v = f.createIdentifier("v");
      const abs = f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Math"), "abs"), undefined, [v]);
      const helper = f.createArrowFunction(undefined, undefined, [f.createParameterDeclaration(undefined, undefined, "v")], undefined, f.createToken(ts.SyntaxKind.EqualsGreaterThanToken), f.createConditionalExpression(f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Number"), "isInteger"), undefined, [v]), undefined, f.createBitwiseOr(abs, f.createNumericLiteral(0)), undefined, abs));
      return f.createCallExpression(f.createParenthesizedExpression(helper), undefined, [ts.visitNode(node.arguments[0], rewrite) as TS.Expression]);
    }
    // (`Math.ceil(7 / 2)` is 4, as the game works it out, though `7 / 2` alone is 3.)
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Math" && ["ceil", "round"].includes(node.expression.name.text) && node.arguments.length === 1) {
      let of: TS.Expression = node.arguments[0];
      while (ts.isParenthesizedExpression(of)) of = of.expression;
      if (ts.isBinaryExpression(of) && of.operatorToken.kind === ts.SyntaxKind.SlashToken && wholeQuotient(ts, checker, of)) return f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Math"), node.expression.name.text), undefined, [f.createDivide(f.createParenthesizedExpression(ts.visitNode(of.left, rewrite) as TS.Expression), f.createParenthesizedExpression(ts.visitNode(of.right, rewrite) as TS.Expression))]);
    }
    // (A shift by 32 or more, or by a number below zero, leaves nothing but the sign, as the game's does.)
    // (The negative of a whole number wraps as the game's does; a literal's negative is the literal's own.)
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && !ts.isNumericLiteral(node.operand) && brandOfType(ts, checker, checker.getTypeAtLocation(node.operand)) !== "fixed") {
      const v = f.createIdentifier("v");
      const helper = f.createArrowFunction(undefined, undefined, [f.createParameterDeclaration(undefined, undefined, "v")], undefined, f.createToken(ts.SyntaxKind.EqualsGreaterThanToken), f.createConditionalExpression(f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("Number"), "isInteger"), undefined, [v]), undefined, f.createBitwiseOr(f.createParenthesizedExpression(f.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, v)), f.createNumericLiteral(0)), undefined, f.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, v)));
      return f.createCallExpression(f.createParenthesizedExpression(helper), undefined, [ts.visitNode(node.operand, rewrite) as TS.Expression]);
    }
    if (ts.isBinaryExpression(node) && SHIFT_OPS[node.operatorToken.kind]) {
      const op = SHIFT_OPS[node.operatorToken.kind]!;
      const a = f.createIdentifier("a"), b = f.createIdentifier("b");
      const far = f.createGreaterThanEquals(f.createUnsignedRightShift(b, f.createNumericLiteral(0)), f.createNumericLiteral(32));
      const none: TS.Expression = op === ">>" ? f.createConditionalExpression(f.createLessThan(a, f.createNumericLiteral(0)), undefined, f.createPrefixUnaryExpression(ts.SyntaxKind.MinusToken, f.createNumericLiteral(1)), undefined, f.createNumericLiteral(0)) : f.createNumericLiteral(0);
      const shifted = op === "<<" ? f.createLeftShift(a, b) : op === ">>" ? f.createRightShift(a, b) : f.createUnsignedRightShift(a, b);
      const helper = f.createArrowFunction(undefined, undefined, [f.createParameterDeclaration(undefined, undefined, "a"), f.createParameterDeclaration(undefined, undefined, "b")], undefined, f.createToken(ts.SyntaxKind.EqualsGreaterThanToken), f.createConditionalExpression(far, undefined, none, undefined, shifted));
      return f.createCallExpression(f.createParenthesizedExpression(helper), undefined, [ts.visitNode(node.left, rewrite) as TS.Expression, ts.visitNode(node.right, rewrite) as TS.Expression]);
    }
    if (ts.isBinaryExpression(node) && WHOLE_OPS[node.operatorToken.kind]) {
      const bits = wholeArithmetic(ts, checker, node);
      if (bits !== "fraction") {
        const helper = wholeHelper(ts, f, WHOLE_OPS[node.operatorToken.kind]!, bits);
        return f.createCallExpression(f.createParenthesizedExpression(helper), undefined, [ts.visitNode(node.left, rewrite) as TS.Expression, ts.visitNode(node.right, rewrite) as TS.Expression]);
      }
    }
    if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) return constant(node) ?? node;
    if (ts.isShorthandPropertyAssignment(node)) {
      const value = constant(node.name);
      return value ? f.createPropertyAssignment(node.name, value) : node;
    }
    return ts.visitEachChild(node, rewrite, context);
  };
  const expr = (e: TS.Expression) => { written = e; try { return f.createParenthesizedExpression(ts.visitNode(e, rewrite) as TS.Expression); } finally { written = undefined; } };
  const thunk = (e: TS.Expression) => arrow([], expr(e));
  // `const { n, d: delay = 1, ...more } = waves[0]`: the pattern runs as JavaScript runs it, and what it bound comes back by name.
  const names = (pattern: TS.BindingName, into: string[] = []): string[] => {
    if (ts.isIdentifier(pattern)) into.push(pattern.text);
    else for (const el of pattern.elements) if (ts.isBindingElement(el)) names(el.name, into);
    return into;
  };
  // The names a pattern binds stay names; what it computes — a default, a computed key — may name other constants.
  const patternOf = (pattern: TS.BindingName): TS.BindingName => {
    if (ts.isIdentifier(pattern)) return pattern;
    const element = (el: TS.ArrayBindingElement): TS.ArrayBindingElement => ts.isBindingElement(el)
      ? f.updateBindingElement(el, el.dotDotDotToken, el.propertyName && ts.isComputedPropertyName(el.propertyName) ? (ts.visitNode(el.propertyName, rewrite) as TS.PropertyName) : el.propertyName, patternOf(el.name), el.initializer ? (ts.visitNode(el.initializer, rewrite) as TS.Expression) : undefined)
      : el;
    return ts.isObjectBindingPattern(pattern) ? f.updateObjectBindingPattern(pattern, pattern.elements.map((el) => element(el) as TS.BindingElement)) : f.updateArrayBindingPattern(pattern, pattern.elements.map(element));
  };
  const patternThunk = (decl: TS.VariableDeclaration) => arrow([], f.createBlock([
    f.createVariableStatement(undefined, f.createVariableDeclarationList([f.createVariableDeclaration(patternOf(decl.name), undefined, undefined, expr(decl.initializer!))], ts.NodeFlags.Const)),
    f.createReturnStatement(f.createObjectLiteralExpression(names(decl.name).map((n) => f.createShorthandPropertyAssignment(n)))),
  ], true));
  const emit = (items: PlanItem[]): TS.Statement[] => items.map((item): TS.Statement => {
    switch (item.kind) {
      case "const": {
        const i = plan.consts.get(item.decl)!;
        return f.createExpressionStatement(f.createAssignment(f.createElementAccessExpression(c, f.createNumericLiteral(i)), f.createCallExpression(m, undefined, [f.createNumericLiteral(i), ts.isIdentifier(item.decl.name) ? thunk(item.decl.initializer!) : patternThunk(item.decl)])));
      }
      case "hoist": return f.createExpressionStatement(f.createAssignment(f.createElementAccessExpression(h, f.createNumericLiteral(item.index)), thunk(item.expr)));
      case "block": return f.createBlock(emit(item.items), true);
      case "statement": return ts.visitNode(item.node, rewrite) as TS.Statement;
    }
  });
  // const __m = (i, g) => { let d = false, v; const r = () => { if (d) return v; try { v = g(); } catch (e) { if (e instanceof Object && e.__trigscriptConst === undefined) e.__trigscriptConst = i; throw e; } d = true; return v; }; r.anew = () => { d = false; }; return r; };
  const d = f.createIdentifier("d");
  const v = f.createIdentifier("v");
  const e = f.createIdentifier("e");
  const g = f.createIdentifier("g");
  const i = f.createIdentifier("i");
  const mark = f.createPropertyAccessExpression(e, "__trigscriptConst");
  const rethrow = f.createCatchClause(f.createVariableDeclaration(e), f.createBlock([
    f.createIfStatement(
      f.createLogicalAnd(f.createBinaryExpression(e, ts.SyntaxKind.InstanceOfKeyword, f.createIdentifier("Object")), f.createStrictEquality(mark, f.createIdentifier("undefined"))),
      f.createExpressionStatement(f.createAssignment(mark, i)),
    ),
    f.createThrowStatement(e),
  ]));
  // (What was asked of the player a program runs for is not kept: another program may be another's.)
  const named = (scriptSources.get(checker) ?? []).some((x) => namesCurrent(x.text)), n = f.createIdentifier("n");
  const asked = f.createCallExpression(f.createIdentifier("__player"), undefined, [f.createStringLiteral("asked"), f.createFalse()]);
  const getter = arrow([], f.createBlock([
    f.createIfStatement(d, f.createReturnStatement(v)),
    ...(named ? [f.createVariableStatement(undefined, f.createVariableDeclarationList([f.createVariableDeclaration(n, undefined, undefined, asked)], ts.NodeFlags.Const))] : []),
    f.createTryStatement(f.createBlock([f.createExpressionStatement(f.createAssignment(v, f.createCallExpression(g, undefined, [])))]), rethrow, undefined),
    f.createExpressionStatement(f.createAssignment(d, named ? f.createStrictEquality(n, asked) : f.createTrue())),
    f.createReturnStatement(v),
  ], true));
  const r = f.createIdentifier("r");
  const memo = arrow(["i", "g"], f.createBlock([
    f.createVariableStatement(undefined, f.createVariableDeclarationList([f.createVariableDeclaration(d, undefined, undefined, f.createFalse()), f.createVariableDeclaration(v)], ts.NodeFlags.Let)),
    f.createVariableStatement(undefined, f.createVariableDeclarationList([f.createVariableDeclaration(r, undefined, undefined, getter)], ts.NodeFlags.Const)),
    f.createExpressionStatement(f.createAssignment(f.createPropertyAccessExpression(r, "anew"), arrow([], f.createBlock([f.createExpressionStatement(f.createAssignment(d, f.createFalse()))])))),
    f.createReturnStatement(r),
  ], true));
  const body = f.createBlock([
    f.createVariableStatement(undefined, f.createVariableDeclarationList([
      f.createVariableDeclaration(h, undefined, undefined, f.createArrayLiteralExpression([])),
      f.createVariableDeclaration(c, undefined, undefined, f.createArrayLiteralExpression([])),
      f.createVariableDeclaration(m, undefined, undefined, memo),
    ], ts.NodeFlags.Const)),
    ...emit(plan.tree),
    f.createReturnStatement(f.createObjectLiteralExpression([f.createPropertyAssignment("h", h), f.createPropertyAssignment("c", c)])),
  ], true);
  return arrow([], body);
}

/** `asksPlayer`, in a script that names CurrentPlayer; what it is handed on for its parts is not asked twice. */
function playersAsked(ts: typeof TS, checker: TS.TypeChecker): (n: TS.Node, visit: (n: TS.Node) => TS.Node) => TS.Expression | undefined {
  if (!(scriptSources.get(checker) ?? []).some((sf) => namesCurrent(sf.text))) return () => undefined;
  const within = new Set<TS.Node>();
  return (n, visit) => {
    if (within.has(n) || !n.parent || !ts.isExpression(n)) return undefined;
    within.add(n);
    try { return asksPlayer(ts, checker, n, visit); } finally { within.delete(n); }
  };
}

export interface TransformContext {
  /** Index of a source file among the script's files. */
  fileIndex: (sf: TS.SourceFile) => number;
  /** The plan for a program's arrow, made before the transform. */
  planFor: (arrow: TS.ArrowFunction | TS.FunctionExpression) => ProgramPlan | undefined;
  /** The plan for a class of the script's own (`planClass`), made before the transform. */
  planForClass?: (cls: TS.ClassDeclaration) => ProgramPlan | undefined;
  /** The plan for a listener at the top of a file (`planListener`), made before the transform. */
  planForListener?: (stmt: TS.ExpressionStatement) => ProgramPlan | undefined;
  /** The plan for a function at the top of a file (`planFunction`), made before the transform. */
  planForFunction?: (fn: TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression) => ProgramPlan | undefined;
}

/**
 * The emit transformer: `trigger(…)` calls get their position appended, and
 * `program(() => { … })` calls have the arrow replaced by a descriptor — where the body
 * is and the function that computes its hoisted values — so the run can hand both to
 * the structured compiler.
 */
export function transformer(ts: typeof TS, checker: TS.TypeChecker, ctx: TransformContext): TS.TransformerFactory<TS.SourceFile> {
  return (context) => (sf) => {
    const f = ts.factory;
    const at = (node: TS.Node) => f.createArrayLiteralExpression([f.createNumericLiteral(ctx.fileIndex(sf)), f.createNumericLiteral(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1)]);
    const pad = (args: readonly TS.Expression[], upTo: number) => {
      const out = [...args];
      while (out.length < upTo) out.push(f.createIdentifier("undefined"));
      return out;
    };
    const players = playersAsked(ts, checker);
    const visit = (node: TS.Node): TS.VisitResult<TS.Node> => {
      const asked = players(node, (n) => ts.visitNode(n, visit) as TS.Node);
      if (asked) return asked;
      if (ts.isCallExpression(node)) {
        const lib = libraryCallName(ts, checker, node);
        if (lib === "trigger" && node.arguments.length >= 3 && node.arguments.length <= 4) {
          const args = pad(node.arguments.map((a) => ts.visitNode(a, visit) as TS.Expression), 4);
          return f.updateCallExpression(node, node.expression, node.typeArguments, [...args, at(node)]);
        }
        if ((lib === "program" && node.arguments.length >= 1 && node.arguments.length <= 2) || (lib === "game" && node.arguments.length === 1)) {
          const arrow = node.arguments[0];
          const plan = ts.isArrowFunction(arrow) || ts.isFunctionExpression(arrow) ? ctx.planFor(arrow) : undefined;
          if (plan) {
            const descriptor = f.createObjectLiteralExpression([
              f.createPropertyAssignment("__trigscript", f.createStringLiteral("program")),
              f.createPropertyAssignment("at", at(node)),
              f.createPropertyAssignment("pos", f.createNumericLiteral(arrow.getStart(sf))),
              f.createPropertyAssignment("hoisted", hoistedFunction(ts, checker, plan, context)),
            ], true);
            const rest = lib === "program" ? pad(node.arguments.slice(1).map((a) => ts.visitNode(a, visit) as TS.Expression), 1) : [];
            return f.updateCallExpression(node, node.expression, node.typeArguments, [descriptor, ...rest, at(node)]);
          }
        }
      }
      // `defineWeapon({ from: … })`: what kind of thing `from` is, a weapon or a unit type, which a plain number cannot say.
      if (ts.isCallExpression(node) && node.arguments.length === 1 && libraryCallName(ts, checker, node) === "defineWeapon") {
        const from = checker.getTypeAtLocation(node.arguments[0]).getProperty("from"), type = from && checker.getTypeOfSymbolAtLocation(from, node);
        const kinds = new Set((type?.isUnion() ? type.types : type ? [type] : []).map((t) => brandOfType(ts, checker, t)));
        return f.updateCallExpression(node, node.expression, node.typeArguments, [ts.visitNode(node.arguments[0], visit) as TS.Expression, f.createStringLiteral(kinds.size > 1 ? "either" : [...kinds][0] ?? "unknown")]);
      }
      // `on.died(…)` at the top of a file: handed to the run as a program of its own (`__listen`), which listens from the
      // start of the game.
      if (isTopListener(ts, checker, node)) {
        const plan = ctx.planForListener?.(node);
        if (plan) {
          const descriptor = f.createObjectLiteralExpression([
            f.createPropertyAssignment("__trigscript", f.createStringLiteral("program")),
            f.createPropertyAssignment("at", at(node)),
            f.createPropertyAssignment("pos", f.createNumericLiteral(node.getStart(sf))),
            f.createPropertyAssignment("hoisted", hoistedFunction(ts, checker, plan, context)),
          ], true);
          return f.createExpressionStatement(f.createCallExpression(f.createIdentifier("__listen"), undefined, [descriptor, at(node)]));
        }
      }
      // `class Squad { … }` at the top of a file: the class as it is, and after it what its bodies compute when the script is
      // built, handed to the run (`__class`), for a program that makes an instance of it.
      if (ts.isClassDeclaration(node) && node.name && atTop(ts, node)) {
        const plan = ctx.planForClass?.(node);
        const visited = ts.visitEachChild(node, visit, context);
        if (!plan) return visited;
        const descriptor = f.createObjectLiteralExpression([
          f.createPropertyAssignment("__trigscript", f.createStringLiteral("class")),
          f.createPropertyAssignment("at", at(node)),
          f.createPropertyAssignment("pos", f.createNumericLiteral(node.getStart(sf))),
          f.createPropertyAssignment("hoisted", hoistedFunction(ts, checker, plan, context)),
        ], true);
        return [visited, f.createExpressionStatement(f.createCallExpression(f.createIdentifier("__class"), undefined, [f.createIdentifier(node.name.text), descriptor]))];
      }
      // `function bar() { … }` at the top of a file: the function as it is, and after it what its body computes when the
      // script is built, handed to the run (`__fn`), for a program that calls it with its own values.
      if (isScriptFunction(ts, node)) {
        const plan = ctx.planForFunction?.(node);
        const visited = ts.visitEachChild(node, visit, context);
        if (!plan) return visited;
        const descriptor = f.createObjectLiteralExpression([
          f.createPropertyAssignment("__trigscript", f.createStringLiteral("function")),
          f.createPropertyAssignment("at", at(node)),
          f.createPropertyAssignment("pos", f.createNumericLiteral(node.getStart(sf))),
          f.createPropertyAssignment("hoisted", hoistedFunction(ts, checker, plan, context)),
        ], true);
        return [visited, f.createExpressionStatement(f.createCallExpression(f.createIdentifier("__fn"), undefined, [f.createIdentifier(node.name!.text), descriptor]))];
      }
      // `let total = shared(0)` at the top of a file: what it starts as, handed to the run with where it stands.
      if (isTopShared(ts, checker, node)) {
        const call = callIn(ts, node.initializer)!;
        return f.updateVariableDeclaration(node, node.name, undefined, undefined, f.updateCallExpression(call, call.expression, undefined, [...pad(call.arguments.slice(0, 1).map((a) => ts.visitNode(a, visit) as TS.Expression), 1), at(node), f.createNumericLiteral(node.getStart(sf)), f.createStringLiteral(node.name.text)]));
      }
      // Used where the script is built, a test's body included: it has no value there, and `score.value` says so (`rt.shared`).
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return node;
      if (ts.isShorthandPropertyAssignment(node) && isTopShared(ts, checker, declarationOf(ts, checker, node.name))) return f.createPropertyAssignment(node.name, f.createPropertyAccessExpression(node.name, "value"));
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) && isTopShared(ts, checker, declarationOf(ts, checker, node.name))) return f.createPropertyAccessExpression(node, "value");
      if (ts.isElementAccessExpression(node) && sharedNamed(ts, checker, node)) return f.createPropertyAccessExpression(node, "value");
      if (ts.isIdentifier(node) && !ts.isImportSpecifier(node.parent) && !ts.isExportSpecifier(node.parent) && !ts.isImportClause(node.parent)
        && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) && !(isNamed(node.parent) && node.parent.name === node) && !(ts.isBindingElement(node.parent) && node.parent.propertyName === node)
        && isTopShared(ts, checker, declarationOf(ts, checker, node))) return f.createPropertyAccessExpression(node, "value");
      if (ts.isVariableStatement(node) && atTop(ts, node)) {
        const arrows = node.declarationList.declarations.map((d) => [d, scriptArrow(ts, d)] as const).filter(([, a]) => a && ctx.planForFunction?.(a));
        if (arrows.length) {
          const visited = ts.visitEachChild(node, visit, context);
          // An exported const of a namespace has no name of its own once compiled (`Geo.mk = …`): it is the namespace's.
          const ns = ts.isModuleBlock(node.parent) && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ? (node.parent.parent as TS.ModuleDeclaration).name : undefined;
          const named = (d: TS.VariableDeclaration) => ns && ts.isIdentifier(ns) ? f.createPropertyAccessExpression(f.createIdentifier(ns.text), (d.name as TS.Identifier).text) : f.createIdentifier((d.name as TS.Identifier).text);
          return [visited, ...arrows.map(([d, a]) => f.createExpressionStatement(f.createCallExpression(f.createIdentifier("__fn"), undefined, [named(d), f.createObjectLiteralExpression([
            f.createPropertyAssignment("__trigscript", f.createStringLiteral("function")),
            f.createPropertyAssignment("at", at(a!)),
            f.createPropertyAssignment("pos", f.createNumericLiteral(a!.getStart(sf))),
            f.createPropertyAssignment("hoisted", hoistedFunction(ts, checker, ctx.planForFunction!(a!)!, context)),
          ], true)])))];
        }
      }
      return ts.visitEachChild(node, visit, context);
    };
    return ts.visitNode(sf, visit) as TS.SourceFile;
  };
}

export { MODULE_NAME };
