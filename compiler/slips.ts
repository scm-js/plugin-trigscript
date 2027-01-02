/**
 * What a script is told of the slips a first one makes, which TypeScript lets pass or says in words of its own:
 * an action written where nothing runs it, a name used as a yes or no, a player or a length of time shown in a text,
 * a file nothing imports. And, for what TypeScript does refuse, what to write instead (`plainFault`).
 */
import type * as TS from "typescript";
import { ACTION_IDENTS, CANONICAL, IDENTIFIER, memberAccess } from "./api";
import { DECLARATIONS_FILE } from "./declarations";
import { DEAF_KEYS } from "./input";
import { castForms, CASTS, noSpell, ORDER_OF_VERB } from "./orders";
import { TECH_NAMES } from "../vendor/gameNames";
import type { LineHint } from "./compiler";
import { brandOfType, declarationOf, isCurrent, isPlayerType, isScriptFunction, libraryCallName, libraryName, madeUnit, scriptArrow } from "./hoist";
import { allTables, type ScriptNames } from "./names";
import { STDLIB } from "./stdlib";
import { TESTING_NAMES } from "./testing";

type Say = (node: TS.Node, message: string) => void;

/** An expression without the parentheses and type assertions around it. */
function bare(ts: typeof TS, e: TS.Expression): TS.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
  return e;
}

/** An expression as a message names it: a call without its arguments, anything else cut short. */
function short(e: TS.Node): string {
  const text = e.getText().replace(/\s+/g, " "), paren = text.indexOf("(");
  return paren > 0 && text.endsWith(")") && !text.endsWith("()") ? `${text.slice(0, paren)}(…)` : text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/** The members of a type that hold something: not null, not undefined. */
const parts = (ts: typeof TS, t: TS.Type): TS.Type[] => (t.isUnion() ? t.types : [t]).filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));

/* ── What nothing runs ── */

/**
 * `print("Welcome")`, `createUnit(…)`, `bring(…)` written outside every program and trigger: each only makes a record of
 * what the game is to do, and here nobody takes it. So does a call of a function of the script's that makes one and lets it go.
 */
export function nobodyRuns(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile, error: Say): void {
  const lost = (e: TS.Expression, seen: Set<TS.Node>): TS.CallExpression | undefined => {
    e = bare(ts, e);
    if (ts.isVoidExpression(e)) return lost(e.expression, seen);
    if (ts.isConditionalExpression(e)) return lost(e.whenTrue, seen) ?? lost(e.whenFalse, seen);
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.CommaToken) return lost(e.left, seen) ?? lost(e.right, seen);
      return k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken ? lost(e.right, seen) : undefined;
    }
    if (ts.isArrayLiteralExpression(e)) { for (const x of e.elements) { const found = lost(ts.isSpreadElement(x) ? x.expression : x, seen); if (found) return found; } return undefined; }
    if (!ts.isCallExpression(e)) return undefined;
    const lib = libraryCallName(ts, checker, e);
    if (lib) {
      const t = checker.getTypeAtLocation(e);
      return lib === "print" || parts(ts, t).some((x) => !!checker.getPropertyOfType(x, "__action") || !!checker.getPropertyOfType(x, "__condition")) ? e : undefined;
    }
    // `[P1, P2].forEach((p) => createUnit(p, …))`: forEach throws away what its function gives.
    if (ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "forEach" && e.arguments.length) {
      const fn = bare(ts, e.arguments[0]);
      if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) return ts.isBlock(fn.body) ? within(fn.body, seen) : lost(fn.body, seen);
    }
    const callee = bare(ts, e.expression), decl = ts.isIdentifier(callee) ? declarationOf(ts, checker, callee) : undefined;
    const fn = decl && (isScriptFunction(ts, decl) ? decl : scriptArrow(ts, decl));
    if (!fn?.body || seen.has(fn)) return undefined;
    // (A function that waits, or that is a generator, is a program's: called out here it says so itself.)
    if (fn.asteriskToken || fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return undefined;
    seen.add(fn);
    if (!ts.isBlock(fn.body)) return lost(fn.body, seen) && e;
    const only = fn.body.statements.length === 1 ? fn.body.statements[0] : undefined;
    return (within(fn.body, seen) ?? (only && ts.isReturnStatement(only) && only.expression ? lost(only.expression, seen) : undefined)) && e;
  };
  /** The first one lost in the statements of a block, not those of a function written in it. */
  const within = (n: TS.Node, seen: Set<TS.Node>): TS.CallExpression | undefined =>
    ts.isFunctionLike(n) || ts.isClassLike(n) ? undefined : ts.isExpressionStatement(n) ? lost(n.expression, seen) : ts.forEachChild(n, (c) => within(c, seen));
  const look = (n: TS.Node): void => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (!ts.isExpressionStatement(n)) { ts.forEachChild(n, look); return; }
    const e = lost(n.expression, new Set());
    if (!e) return;
    const lib = libraryCallName(ts, checker, e), what = short(e);
    if (lib === "print") error(e, "print() shows its text while the map is played, and out here nothing runs it. Write it inside program(() => { … }).");
    else if (!lib) error(e, `${what} makes something for the game to do, and called out here, outside program(), nothing runs it. Call it inside program(() => { … }), or have it give back its actions and put them in a trigger.`);
    else if (parts(ts, checker.getTypeAtLocation(e)).some((x) => !!checker.getPropertyOfType(x, "__condition"))) error(e, `${what} is a condition, and out here nothing asks it. Put it in a trigger's conditions, or in an if inside program(() => { … }).`);
    else error(e, `${what} is an action, and out here nothing runs it: it is in no trigger. Put it in a trigger's actions, or write it inside program(() => { … }).`);
  };
  look(sf);
}

/* ── A name as a yes or no ── */

/** The identifier a library's name starts with: `units` of `units["Terran Marine"]`, `P1` itself. */
function rootOf(ts: typeof TS, x: TS.Expression): TS.Identifier | undefined {
  const e = bare(ts, x);
  return ts.isIdentifier(e) ? e : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) ? e.expression
    : ts.isElementAccessExpression(e) && ts.isIdentifier(e.expression) && ts.isStringLiteralLike(e.argumentExpression) ? e.expression : undefined;
}

/** The number a library's name stands for: 13 for `CurrentPlayer`, 6 for `orders.Move`. */
function numberOf(ts: typeof TS, checker: TS.TypeChecker, x: TS.Expression, names: ScriptNames): number | undefined {
  const e = bare(ts, x), id = rootOf(ts, e), lib = id && libraryName(ts, checker, id);
  if (!lib) return undefined;
  const key = ts.isPropertyAccessExpression(e) ? e.name.text : ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression) ? e.argumentExpression.text : lib;
  return (id === e ? names.players : allTables(names).find((t) => t.object === lib))?.entries.find((n) => n.keys.includes(key))?.value;
}

/** The library's name an expression is — `switches.Door`, `units["Terran Marine"]`, `P1` — with its kind. Not a variable, whatever it holds. */
function namedNumber(ts: typeof TS, checker: TS.TypeChecker, x: TS.Expression): string | undefined {
  const e = bare(ts, x), id = rootOf(ts, e), lib = id && libraryName(ts, checker, id);
  // (One number and no other: `P1` is 0. `local.player` is whoever sits there.)
  if (!lib || lib === "local") return undefined;
  const t = checker.getTypeAtLocation(e);
  return t.isUnion() ? undefined : brandOfType(ts, checker, t);
}

/** `if (switches.Door)`, `u.type === units.TerranMarine || units.TerranGhost`: a name is a number, and so always true, or for the first of its kind always false. */
export function namesAsBooleans(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile, error: Say): void {
  const K = ts.SyntaxKind, said = new Set<TS.Node>();
  const EQUALS = new Set([K.EqualsEqualsToken, K.EqualsEqualsEqualsToken, K.ExclamationEqualsToken, K.ExclamationEqualsEqualsToken]);
  const either = (e: TS.Node): e is TS.BinaryExpression => ts.isBinaryExpression(e) && (e.operatorToken.kind === K.BarBarToken || e.operatorToken.kind === K.AmpersandAmpersandToken);
  /** `u.type ===` of the comparison nearest to the left of one side of a || or an &&: what the next one was meant to go on with. */
  const asked = (left: TS.Expression): { of: string; kind?: string } | undefined => {
    const e = bare(ts, left);
    if (either(e)) return asked(e.right) ?? asked(e.left);
    if (!ts.isBinaryExpression(e) || !EQUALS.has(e.operatorToken.kind)) return undefined;
    const kind = namedNumber(ts, checker, e.right);
    return { of: `${e.left.getText()} ${e.operatorToken.getText()}`, ...(kind ? { kind } : {}) };
  };
  const say = (e: TS.Expression, before?: TS.Expression): void => {
    const x = bare(ts, e);
    if (said.has(x)) return;
    // `if (level = 2)`: always so, and level is 2 from then on.
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === K.EqualsToken && (ts.isNumericLiteral(e.right) || ts.isStringLiteral(e.right) || e.right.kind === K.TrueKeyword || e.right.kind === K.FalseKeyword)) {
      said.add(x);
      error(e, `= gives ${short(e.left)} the value ${e.right.getText()}; to compare, write ${short(e.left)} === ${e.right.getText()}.`);
      return;
    }
    const kind = namedNumber(ts, checker, x), was = before && asked(before), name = x.getText();
    // `level === 1 || 2`: the same slip with a number or a word.
    if (!kind) {
      if (!was || was.kind || !(ts.isNumericLiteral(x) || ts.isStringLiteral(x))) return;
      said.add(x);
      error(x, `${name} on its own is not compared with anything: write ${was.of} ${name}.`);
      return;
    }
    said.add(x);
    if (was && (!was.kind || was.kind === kind)) error(x, `${name} on its own is not compared with anything: it is a number, always the same. Write ${was.of} ${name}.`);
    else if (kind === "switch") error(x, `${name} is the switch's number, not whether it is set: write switchIs(${name}, "set").`);
    else if (kind === "location") error(x, `${name} is the location's number, not whether something is there: write bring(P1, units.AnyUnit, ${name}, ">=", 1).`);
    else error(x, `${name} is a number, always the same, not a yes or no: compare something with it (${kind === "player" ? "p" : kind === "unit" ? "u.type" : "x"} === ${name}).`);
  };
  /** An expression that is asked for a yes or no. */
  const test = (x: TS.Expression, before?: TS.Expression): void => {
    const e = bare(ts, x);
    if (either(e)) { test(e.left, before); test(e.right, e.left); } else say(x, before);
  };
  const visit = (n: TS.Node): void => {
    if (ts.isIfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) test(n.expression);
    else if (ts.isForStatement(n)) { if (n.condition) test(n.condition); }
    else if (ts.isConditionalExpression(n)) test(n.condition);
    else if (ts.isPrefixUnaryExpression(n) && n.operator === K.ExclamationToken) test(n.operand);
    else if (either(n)) {
      // Kept or handed over rather than asked: `createUnit(P1 || P2, …)`, `const ours = p === P1 || P2`. (`owner || P1` is a name to fall back on.)
      const left = bare(ts, n.left), kind = namedNumber(ts, checker, left);
      if (kind && !said.has(left)) {
        let top: TS.Node = n;
        while (ts.isParenthesizedExpression(top.parent) || either(top.parent)) top = top.parent;
        if (!asksYesNo(ts, top)) {
          said.add(left);
          const op = n.operatorToken.getText();
          error(n, `${short(n.left)} ${op} ${short(n.right)} is one of the two and always the same one, not either of them. Compare with each (x === ${short(n.left)} || x === ${short(n.right)}), or write a line for each.`);
        }
      } else if (n.operatorToken.kind === K.BarBarToken && parts(ts, checker.getTypeAtLocation(left)).every((t) => t.flags & ts.TypeFlags.BooleanLike) && asked(left)) say(n.right, n.left);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

/** Whether what stands at a node is only asked for a yes or no: the condition of an if, a loop or a ?:, or under a !. */
function asksYesNo(ts: typeof TS, n: TS.Node): boolean {
  const p = n.parent;
  return ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === n) || ((ts.isForStatement(p) || ts.isConditionalExpression(p)) && p.condition === n)
    || (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken);
}

/* ── What a text cannot show ── */

/** Why a value of a type shows as nonsense in a text, or undefined when it does not. */
function unshowable(ts: typeof TS, checker: TS.TypeChecker, e: TS.Expression, t: TS.Type, depth = 0): string | undefined {
  const members = parts(ts, t);
  if (!members.length || t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return undefined;
  const all = (is: (m: TS.Type) => boolean): boolean => members.every(is);
  const has = (name: string) => (m: TS.Type) => !!checker.getPropertyOfType(m, name);
  if (all((m) => m.getCallSignatures().length > 0)) {
    const x = bare(ts, e), takes = members[0].getCallSignatures()[0].parameters.length > 0;
    return `${depth ? "This holds functions" : "This is a function"}, and a text would show its code. Call it${ts.isIdentifier(x) && !depth ? `: ${x.text}(${takes ? "…" : ""})` : ""}.`;
  }
  if (all(has("__duration"))) return "This is a length of time, which a text cannot show: show the number it was made with.";
  if (all((m) => !madeUnit(checker, m) && has("__action")(m))) return "This is an action, not a text: write it as a statement of its own.";
  if (all(has("__trigger"))) return "This is a trigger, not a text.";
  if (all(has("__condition"))) return "condition";
  if (all(has("__unit"))) return undefined;
  if (depth < 2 && all((m) => checker.isArrayLikeType(m))) {
    const item = checker.getIndexTypeOfType(members[0], ts.IndexKind.Number), why = item && unshowable(ts, checker, e, item, depth + 1);
    return why && (why === "condition" ? why : why.startsWith("This is a record") ? "This is a list of records: show a field of each." : why);
  }
  // `{ hp: 5 }`: JavaScript writes "[object Object]". A class with a toString() of its own, and an Error, have a text.
  const plain = (m: TS.Type): boolean => {
    if (!(m.flags & ts.TypeFlags.Object) || !m.symbol || checker.isArrayLikeType(m)) return false;
    if (has("message")(m) && has("name")(m)) return false;
    const to = checker.getPropertyOfType(checker.getApparentType(m), "toString")?.declarations?.[0];
    const written = m.symbol.declarations?.every((d) => ts.isObjectLiteralExpression(d) || ts.isInterfaceDeclaration(d) || ts.isTypeLiteralNode(d) || ts.isClassDeclaration(d)) ?? false;
    return written && m.symbol.declarations!.every((d) => !d.getSourceFile().isDeclarationFile) && (!to || (ts.isInterfaceDeclaration(to.parent) && to.parent.name.text === "Object"));
  };
  return all(plain) ? "This is a record; use one of its fields." : undefined;
}

/** The library's calls whose text the players see. A trigger's comment is seen in the editor only. */
const SHOWS = new Set([...[...ACTION_IDENTS].filter(([id, d]) => id !== "comment" && d.args.some((a) => a.kind === "text")).map(([id]) => id), "print"]);

/**
 * What a text shows of a value that is no number and no text: an error for one that comes out as `[object Object]` or as
 * the compiler's own source, and a word at the line for a player, whose number counts from 0.
 */
export function valuesInTexts(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile, names: ScriptNames, inProgram: (n: TS.Node) => boolean, error: Say): LineHint[] {
  const hints: LineHint[] = [], K = ts.SyntaxKind;
  const isText = (e: TS.Expression) => (checker.getTypeAtLocation(e).flags & ts.TypeFlags.StringLike) !== 0;
  /** Whether a text is shown to the players where it stands: handed to print(), displayText() and the like. */
  const shown = (n: TS.Node): boolean => {
    const p = n.parent;
    if (ts.isCallExpression(p)) return p.arguments[0] !== undefined && p.arguments.includes(n as TS.Expression) && SHOWS.has(libraryCallName(ts, checker, p) ?? "");
    if (ts.isTemplateSpan(p)) return shown(p.parent);
    return (ts.isParenthesizedExpression(p) || (ts.isConditionalExpression(p) && p.condition !== n) || (ts.isBinaryExpression(p) && p.operatorToken.kind === K.PlusToken)) && shown(p);
  };
  const look = (e: TS.Expression, text: TS.Node): void => {
    const x = bare(ts, e), t = checker.getTypeAtLocation(x);
    const why = unshowable(ts, checker, x, t);
    if (why === "condition") {
      if (!inProgram(x)) error(e, `${short(x)} is a condition, and whether it holds is known only in the game: a text made here cannot show it.`);
    } else if (why) error(e, why);
    else if (isPlayerType(ts, checker, t) && shown(text) && !isGroup(x)) {
      const line = sf.getLineAndCharacterOfPosition(e.getStart(sf)).line + 1, named = x.getText(sf).replace(/\s+/g, " "), it = named.length > 24 ? "p" : named;
      if (hints.some((h) => h.line === line)) return;
      hints.push({ file: sf.fileName, line, label: "players count from 0", note: `A player in a text is that player's number, and Player 1's is 0. Write \${${it} + 1} for 1 to 8${inProgram(x) ? `, or \${name(p)} for the player's name, where p is a player the script names (P1, or each of a for…of over some)` : ""}.` });
    }
  };
  /** Whether an expression is CurrentPlayer, which something else is said of, or a force: no player's number. */
  const isGroup = (x: TS.Expression): boolean => isCurrent(ts, checker, x) || (numberOf(ts, checker, x, names) ?? 0) > 11;
  const visit = (n: TS.Node): void => {
    if (ts.isTemplateExpression(n) && !ts.isTaggedTemplateExpression(n.parent)) for (const s of n.templateSpans) look(s.expression, n);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === K.PlusToken && isText(n)) { if (!isText(n.left)) look(n.left, n); if (!isText(n.right)) look(n.right, n); }
    else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "String" && n.arguments.length === 1 && declarationOf(ts, checker, n.expression)?.getSourceFile().isDeclarationFile) look(n.arguments[0], n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hints;
}

/* ── What nothing imports ── */

/** A file of the script's that was never run, having something for the map at its top: where, and what it holds. `by`: a file that ran and imports it, for its types alone, and whether any does. */
export function leftOut(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile, entry: string, by: { ran?: string; idle: boolean }): LineHint | undefined {
  const found = new Map<string, number>();
  let first: TS.Node | undefined;
  const look = (n: TS.Node): void => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (ts.isCallExpression(n)) {
      const lib = libraryCallName(ts, checker, n);
      const on = ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) && libraryName(ts, checker, n.expression.expression) === "on";
      const what = on ? `on.${(n.expression as TS.PropertyAccessExpression).name.text}()` : lib === "program" || lib === "trigger" || lib === "hyperTriggers" || lib === "defineWeapon" ? `${lib}()` : undefined;
      if (what) { first ??= n; found.set(what, (found.get(what) ?? 0) + 1); return; }
    }
    ts.forEachChild(n, look);
  };
  look(sf);
  if (!first) return undefined;
  const all = [...found.keys()], what = all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all[0], many = all.length > 1 || [...found.values()][0] > 1;
  const path = `./${sf.fileName.replace(/\.tsx?$/, "")}`;
  return {
    file: sf.fileName, line: sf.getLineAndCharacterOfPosition(first.getStart(sf)).line + 1, label: "not in the map",
    note: by.ran ? `${by.ran} uses only types from ${sf.fileName}, which does not run it, so its ${what} ${many ? "are" : "is"} not in the map: write import "${path}"; at the top of ${entry} too.`
      : `Nothing ${by.idle ? "that runs " : ""}imports ${sf.fileName}, so its ${what} ${many ? "are" : "is"} not in the map. Write import "${path}"; at the top of ${entry}.`,
  };
}

/* ── What TypeScript refuses, in words of the library's ── */

/** The codes TypeScript gives a name it cannot find: the plain one, and those with advice of its own ("Try `npm i --save-dev @types/jest`"). */
export const NAME_NOT_FOUND: ReadonlySet<number> = new Set([2304, 2552, 2580, 2581, 2582, 2583, 2584, 2585, 2591, 2592, 2593]);
/** A member there is none of. */
const NO_MEMBER: ReadonlySet<number> = new Set([2339, 2551]);

/** What a browser or another library has, and what a script writes for it. */
const ELSEWHERE: Record<string, string> = {
  console: "There is no console in a script. print(`…`) shows a line in the game.",
  alert: "There is no alert() in a script. print(`…`) shows a line in the game.",
  setTimeout: "There is no setTimeout() in a script. In a program await sleep(seconds(1)) waits, and after(24, () => { … }) of \"trigscript/timers\" runs a function later.",
  setInterval: "There is no setInterval() in a script. In a program every(24, () => { … }) of \"trigscript/timers\" runs a function again and again.",
  requestAnimationFrame: "There is no requestAnimationFrame() in a script. In a program await nextFrame() waits for the next frame.",
  require: "A script has no require(): write import { … } from \"./file\" at the top of the file.",
};

/** What a unit's field or method goes by, for the words other games and maps use. */
const UNIT_WORDS: Record<string, string> = {
  health: "u.hp", hitPoints: "u.hp", hitpoints: "u.hp", life: "u.hp", HP: "u.hp", maxHealth: "u.maxHp", maxHP: "u.maxHp", shield: "u.shields", mana: "u.energy",
  position: "u.x and u.y", pos: "u.x and u.y", location: "u.x and u.y", player: "u.owner", team: "u.owner", unitType: "u.type", typeId: "u.type", target: "u.orderTarget",
  move: "u.order(\"move\", locations.Exit)", moveTo: "u.order(\"move\", locations.Exit)", attack: "u.order(\"attack\", locations.Exit)", patrol: "u.order(\"patrol\", locations.Exit)",
  destroy: "u.kill(), or u.remove() for no death", die: "u.kill()", delete: "u.remove()", setHp: "u.hp = 5", isAlive: "if (u)", alive: "if (u)", isDead: "if (!u)", dead: "if (!u)",
};
/** What on.… goes by, for the words that mean the same. */
const EVENT_WORDS: Record<string, string> = {
  death: "died", die: "died", dead: "died", kill: "killed", destroyed: "died", create: "created", spawn: "created", spawned: "created", made: "created", built: "created",
  attack: "attacked", hit: "attacked", damage: "attacked", damaged: "attacked", morph: "morphed", ordered: "order", keyPressed: "key", press: "key", message: "chat", chatted: "chat",
};
/** What a value of a kind is called, and the table its names are in. */
const KINDS: Record<string, { a: string; table: string; no: string }> = {
  player: { a: "a player", table: "players", no: "" }, unit: { a: "a unit type", table: "units", no: "unit type" }, location: { a: "a location", table: "locations", no: "location" },
  switch: { a: "a switch", table: "switches", no: "switch" }, weapon: { a: "a weapon", table: "weapons", no: "weapon" }, upgrade: { a: "an upgrade", table: "upgrades", no: "upgrade" },
  tech: { a: "a technology", table: "techs", no: "technology" }, order: { a: "an order", table: "orders", no: "order" },
};
/** For a word of another kind, the library's: `setResources(…, "minerals")`. */
const OTHER_WORDS: Record<string, string[]> = {
  minerals: ["ore"], mineral: ["ore"], vespene: ["gas"], both: ["oreAndGas"], "=": ["set", "=="], "===": ["=="], "+": ["add"], "+=": ["add"], "-": ["subtract"], "-=": ["subtract"], remove: ["subtract"],
  on: ["set", "enable"], off: ["clear", "cleared", "disable"], cleared: ["clear"], clear: ["cleared"], exactly: ["=="], atLeast: [">="], atMost: ["<="], allied: ["ally"], attackmove: ["attack"], "attack-move": ["attack"], go: ["move"],
};

const plainWord = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Up to four of a table's names that contain a word, or that it contains: "Marine" → TerranMarine. */
function likeIt(keys: readonly string[], word: string): string[] {
  const w = plainWord(word), named = keys.filter((k) => IDENTIFIER.test(k)), from = named.length ? named : keys;
  if (!w) return [];
  const same = from.filter((k) => plainWord(k) === w);
  if (same.length) return same.slice(0, 1);
  const near = (k: string): boolean => {
    // One letter more, one less or another: "TerranMarin", "Bace".
    const a = plainWord(k);
    if (Math.abs(a.length - w.length) > 1 || w.length < 3) return false;
    let i = 0;
    while (i < a.length && a[i] === w[i]) i++;
    return a.slice(i + 1) === w.slice(i + 1) || a.slice(i + 1) === w.slice(i) || a.slice(i) === w.slice(i + 1);
  };
  const close = from.filter(near);
  return (close.length ? close : from.filter((k) => plainWord(k).includes(w) || (plainWord(k).length > 3 && w.includes(plainWord(k))))).slice(0, 4);
}

const oneOf = (list: readonly string[]): string => (list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}` : list[0]);

/** The standard library's modules by what they export. */
let exported: Map<string, string> | undefined;
function moduleOf(name: string): string | undefined {
  if (!exported) {
    exported = new Map();
    for (const [module, source] of Object.entries(STDLIB)) for (const m of source.matchAll(/^export (?:async )?(?:const|let|function|class|type|interface)\*? (\w+)/gm)) if (!exported.has(m[1])) exported.set(m[1], module);
  }
  return exported.get(name);
}

/** The node a fault of TypeScript's is at: the largest that covers what it underlines and no more. */
export function nodeAt(ts: typeof TS, sf: TS.SourceFile, start: number, length: number): TS.Node | undefined {
  let found: TS.Node | undefined;
  const look = (n: TS.Node): void => {
    const at = n.getStart(sf);
    if (at > start || n.getEnd() < start + length) return;
    if (at === start && n.getEnd() === start + length) { found ??= n; return; }
    ts.forEachChild(n, look);
  };
  look(sf);
  return found;
}

export interface FaultContext { ts: typeof TS; checker: TS.TypeChecker; names: ScriptNames; /** The names TypeScript did not find in the file. */ lost: ReadonlySet<string> }

/** What a fault TypeScript found comes to in a script, and what to write instead; undefined where its own words do. */
export function plainFault(d: TS.Diagnostic, c: FaultContext): string | undefined {
  const { ts, checker } = c, sf = d.file;
  if (!sf || d.start === undefined) return undefined;
  // `await sleep(24);` at the top of a file.
  if (d.code === 1378 || d.code === 1375) return "Nothing waits at the top of a file, which runs when the map is built. Write it inside program(async () => { … }).";
  const node = nodeAt(ts, sf, d.start, d.length ?? 0);
  if (!node) return undefined;
  if (NAME_NOT_FOUND.has(d.code)) return nameNotFound(node, c);
  if (NO_MEMBER.has(d.code)) return noMember(node, c);
  // `switches.Door === true`, `=== "set"`.
  if (d.code === 2367 && ts.isBinaryExpression(node)) {
    const [a, b] = [node.left, node.right], of = namedNumber(ts, checker, a) === "switch" ? [a, b] : namedNumber(ts, checker, b) === "switch" ? [b, a] : undefined;
    if (!of) return undefined;
    const to = bare(ts, of[1]), clear = to.kind === ts.SyntaxKind.FalseKeyword || (ts.isStringLiteral(to) && /^clear/i.test(to.text));
    return `${of[0].getText(sf)} is the switch's number, not whether it is set: write switchIs(${of[0].getText(sf)}, "${clear ? "cleared" : "set"}").`;
  }
  // `minerals > 5`: the function, not what it gives.
  if (d.code === 2365 && ts.isBinaryExpression(node)) for (const side of [node.left, node.right]) {
    const x = bare(ts, side), lib = ts.isIdentifier(x) ? libraryName(ts, checker, x) : null, sig = lib ? checker.getTypeAtLocation(x).getCallSignatures()[0] : undefined;
    if (sig) return `${lib} is a function: write ${lib}(${sig.parameters.length ? (/^player/.test(sig.parameters[0].name) ? "P1" : "…") : ""}).`;
  }
  // `first(…).kill()`, `u.hp` of what may be no unit.
  if (d.code === 18047 || d.code === 18048 || d.code === 2531 || d.code === 2532) {
    if (!ts.isExpression(node) || !checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(node)), "__unit")) return undefined;
    return ts.isIdentifier(node) ? `${node.text} may be no unit at all: ask first, if (${node.text}) { … }.` : `${short(node)} may give no unit at all: keep it and ask first, const u = ${short(node)}; if (u) { … }.`;
  }
  // `c.cast(techs.StimPacks)`: a technology without what to cast it at.
  if (d.code === 2554 || d.code === 2575) {
    let call: TS.Node = node;
    while (!ts.isCallExpression(call) && call.parent && !ts.isStatement(call)) call = call.parent;
    return ts.isCallExpression(call) && isCast(ts, checker, call) ? castTakes(call, c) : undefined;
  }
  if (d.code === 2322 || d.code === 2345 || d.code === 2769 || d.code === 2740 || d.code === 2739) return notTaken(node, c);
  return undefined;
}

function nameNotFound(node: TS.Node, c: FaultContext): string | undefined {
  const { ts } = c;
  if (!ts.isIdentifier(node)) return undefined;
  const name = node.text;
  if ((TESTING_NAMES as readonly string[]).includes(name)) {
    return `${name} comes with the library's tests: write import { ${TESTING_NAMES.filter((n) => c.lost.has(n)).join(", ") || name} } from "trigscript"; at the top of the file.`;
  }
  if (Object.hasOwn(ELSEWHERE, name)) return ELSEWHERE[name];
  const player = /^(?:player|p)[ _]?([1-9]|1[0-2])$/i.exec(name);
  if (player) return `There is no ${name}. Write P${player[1]}.`;
  const module = moduleOf(name);
  if (module) return `${name} is in the standard library: write import { ${name} } from "trigscript/${module}"; at the top of the file.`;
  return undefined;
}

function noMember(node: TS.Node, c: FaultContext): string | undefined {
  const { ts, checker, names } = c;
  const access = node.parent && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : undefined;
  if (!access || !ts.isIdentifier(node)) return undefined;
  const name = node.text, of = access.expression, lib = ts.isIdentifier(of) ? libraryName(ts, checker, of) : null;
  if (lib === "on") {
    const events = checker.getTypeAtLocation(of).getProperties().map((p) => p.name), like = EVENT_WORDS[name] ?? events.find((e) => plainWord(e) === plainWord(name));
    return `There is no on.${name}(). ${like ? `Write on.${like}().` : `on has ${events.join(", ")}.`}`;
  }
  const table = lib ? allTables(names).find((t) => t.object === lib) : undefined;
  if (table) {
    const keys = table.entries.flatMap((e) => e.keys), like = likeIt(keys, name).map((k) => memberAccess(lib!, k));
    if (like.length) return `There is no ${lib}.${name}. Write ${oneOf(like)}.`;
    const map = lib === "locations" || lib === "switches" || lib === "sounds", own = table.entries.map((e) => e.keys[0]).filter((k) => k !== "NoLocation" && !/^Switch ?\d+$/.test(k));
    return `There is no ${lib}.${name}${map ? " in the map" : ""}.${map && own.length ? ` It has ${own.slice(0, 6).map((k) => memberAccess(lib!, k)).join(", ")}${own.length > 6 ? " …" : ""}.` : ""}`;
  }
  // A unit's: `u.health`, `u.move(…)`.
  const t = checker.getNonNullableType(checker.getTypeAtLocation(of));
  if (Object.hasOwn(UNIT_WORDS, name) && !!checker.getPropertyOfType(t, "__unit")) return `A unit has no ${name}. Write ${UNIT_WORDS[name].replace(/\bu\b/g, ts.isIdentifier(of) ? of.text : "u")}.`;
  return undefined;
}

/** `u.order` of a call of one of a unit's own. */
function unitMethod(ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): string | null {
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) && checker.getSymbolAtLocation(callee.name)?.declarations?.[0]?.getSourceFile().fileName === DECLARATIONS_FILE ? short(callee) : null;
}

/** Whether a call is a unit's cast(). */
const isCast = (ts: typeof TS, checker: TS.TypeChecker, call: TS.CallExpression): boolean => unitMethod(ts, checker, call) !== null && (call.expression as TS.PropertyAccessExpression).name.text === "cast";
/** The technology a cast() is given, where it is written there: how it is written, and which. */
function castTech(call: TS.CallExpression, c: FaultContext): { tech: string; at?: "unit" | "place" | "spot" | "ground"; none?: string } {
  const e = call.arguments[0], n = e && brandOfType(c.ts, c.checker, c.checker.getTypeAtLocation(e)) === "tech" ? numberOf(c.ts, c.checker, e, c.names) : undefined;
  if (n === undefined) return { tech: "techs.PsionicStorm" };
  const spell = CASTS.find((x) => x.tech === n);
  return { tech: short(e), ...(spell ? { at: spell.at } : { none: noSpell(n, TECH_NAMES[n] ?? short(e)) }) };
}
/** What cast() takes, with the forms of the technology it is given; of one that is no spell cast at something, that. */
function castTakes(call: TS.CallExpression, c: FaultContext): string {
  const { tech, at, none } = castTech(call, c), u = (call.expression as TS.PropertyAccessExpression).expression;
  return none ?? `cast() takes the technology and what to cast it at: ${castForms(at, tech, c.ts.isIdentifier(u) ? u.text : "u")}.`;
}
/** A value cast() is not given: TypeScript goes through each of its forms and says what none of them takes. */
function castNotTaken(node: TS.Expression, call: TS.CallExpression, place: number, c: FaultContext): string | undefined {
  const { ts, checker, names } = c, e = bare(ts, node), got = checker.getTypeAtLocation(e), is = parts(ts, got), all = got.isUnion() ? got.types : [got];
  const text = node.getText().replace(/\s+/g, " "), it = text.length > 40 ? "this" : text, callee = (call.expression as TS.PropertyAccessExpression).expression, u = ts.isIdentifier(callee) ? callee.text : "u";
  const brand = brandOfType(ts, checker, got), unit = (t: TS.Type) => !!checker.getPropertyOfType(t, "__unit");
  if (place === 0) {
    if (ts.isStringLiteralLike(e)) return undefined;
    if (brand === "order") {
      const n = numberOf(ts, checker, e, names), spell = CASTS.find((x) => x.order === n), key = spell && allTables(names).find((t) => t.object === "techs")?.entries.find((x) => x.value === spell.tech)?.keys[0];
      return `cast() takes a technology, and ${it} is an order: write ${key ? memberAccess("techs", key) : "techs.…"}.`;
    }
    const a = is.length && is.every(unit) ? "a unit" : brand && Object.hasOwn(KINDS, brand) ? KINDS[brand].a : undefined;
    return a && `cast() takes a technology first, and ${it} is ${a}: ${u}.cast(techs.PsionicStorm, target).`;
  }
  const { tech, at, none } = castTech(call, c);
  if (none) return none;
  const said = (args: string) => `${u}.cast(${tech}, ${args})`, free = u === "t" ? "target" : "t";
  if (is.length && is.every(unit)) {
    if (is.length === all.length) return `cast() takes ${at === "unit" ? "the unit alone" : at === "ground" ? "a point, its x and its y, or a location" : "a unit alone, or a point, its x and its y"}: ${castForms(at, tech, u)}.`;
    return ts.isIdentifier(e) ? `${it} may be no unit at all: ask first, if (${it}) ${said(it)};` : `${short(node)} may give no unit at all: keep it and ask first, const ${free} = ${short(node)}; if (${free}) ${said(free)};`;
  }
  // (A number of a point: TypeScript's own words say that.)
  if (place !== 1 || call.arguments.length > 2) return undefined;
  const takes = at === "unit" ? "a unit" : at === "ground" ? "a point or a location" : "a unit, a point or a location";
  if (ts.isStringLiteralLike(e)) {
    const keys = allTables(names).find((t) => t.object === "locations")?.entries.flatMap((x) => x.keys) ?? [], like = at === "unit" ? [] : likeIt(keys, e.text);
    return `cast() takes ${takes}, not a text: ${like.length ? `write ${oneOf(like.map((k) => memberAccess("locations", k)))}` : at === "unit" ? `write ${said("target")}` : `there is no location ${it}, and one is written locations.Here`}.`;
  }
  if (brand === "unit" || brand === "player") return `cast() takes ${takes}, and ${it} is ${KINDS[brand].a}: find a unit first, const ${free} = first({ ${brand === "unit" ? "type" : "owner"}: ${it} }); if (${free}) ${said(free)};`;
  const has = (key: string) => is.length > 0 && is.every((t) => !!checker.getPropertyOfType(t, key)), name = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? it : "p";
  if (at !== "unit" && has("x") && has("y")) return `cast() takes the x and the y of a point, each by itself: write ${said(`${name}.x, ${name}.y`)}.`;
  if (at !== "unit" && is.length && is.every((t) => checker.isArrayLikeType(t) && parts(ts, checker.getIndexTypeOfType(t, ts.IndexKind.Number) ?? t).every((x) => x.flags & ts.TypeFlags.NumberLike))) return `cast() takes the x and the y of a point, each by itself: write ${said(ts.isArrayLiteralExpression(e) && e.elements.length === 2 ? e.elements.map((x) => x.getText()).join(", ") : `${name}[0], ${name}[1]`)}.`;
  const several = is.length > 0 && is.every((t) => t.symbol?.name === "UnitSet" || (checker.isArrayLikeType(t) && parts(ts, checker.getIndexTypeOfType(t, ts.IndexKind.Number) ?? t).some(unit)));
  if (several) return `cast() takes one unit, and ${it} ${it === "this" ? "is" : "gives"} several: for (const ${free} of ${it === "this" ? "…" : it}) ${said(free)};`;
  return `cast() takes ${takes}: ${castForms(at, tech, u)}.`;
}

/** A value given where another kind is taken: an argument, an item of a trigger's lists. */
function notTaken(node: TS.Node, c: FaultContext): string | undefined {
  const { ts, checker, names } = c;
  if (!ts.isExpression(node)) return undefined;
  const call = ts.isCallExpression(node.parent) && node.parent.arguments.includes(node) ? node.parent : undefined;
  const lib = call ? libraryCallName(ts, checker, call) ?? unitMethod(ts, checker, call) : null, place = call ? call.arguments.indexOf(node) : -1;
  if (call && isCast(ts, checker, call)) { const said = castNotTaken(node, call, place, c); if (said) return said; }
  const wants: TS.Type[] = [];
  if (call) for (const sig of checker.getTypeAtLocation(call.expression).getCallSignatures()) {
    const p = sig.parameters[Math.min(place, sig.parameters.length - 1)];
    if (p && place < sig.parameters.length) wants.push(checker.getTypeOfSymbolAtLocation(p, call));
  } else { const t = checker.getContextualType(node); if (t) wants.push(t); }
  if (!wants.length) return undefined;
  const e = bare(ts, node), got = checker.getTypeAtLocation(e), text = node.getText().replace(/\s+/g, " "), it = text.length > 40 ? "…" : text;
  const takes = wants.flatMap((t) => parts(ts, t)), has = (t: TS.Type, name: string) => !!checker.getPropertyOfType(t, name);
  const isLib = (t: TS.Type, flag: TS.TypeFlags) => parts(ts, t).length > 0 && parts(ts, t).every((x) => (x.flags & flag) !== 0);
  const number = isLib(got, ts.TypeFlags.NumberLike) || !!brandOfType(ts, checker, got), called = lib ? `${lib}()` : "This";
  const kind = namedNumber(ts, checker, e);

  // The conditions of a trigger, and what a program waits for.
  const conditions = takes.some((t) => has(t, "__condition") || (checker.isArrayLikeType(t) && parts(ts, checker.getIndexTypeOfType(t, ts.IndexKind.Number) ?? t).some((x) => has(x, "__condition"))));
  if (conditions || takes.some((t) => has(t, "__action") || checker.isArrayLikeType(t) && parts(ts, checker.getIndexTypeOfType(t, ts.IndexKind.Number) ?? t).some((x) => has(x, "__action")))) {
    const what = conditions ? "condition" : "action", listed = lib === "trigger" && place > 0;
    if (listed && !checker.isArrayLikeType(got) && parts(ts, got).some((t) => has(t, `__${what}`))) return `trigger() takes its ${what}s in a list: write [${it}].`;
    if (kind === "switch" && conditions) return `${it} is the switch's number, not whether it is set: write switchIs(${it}, "set").`;
    if (ts.isIdentifier(e) && parts(ts, got).every((t) => t.getCallSignatures().length > 0) && libraryName(ts, checker, e)) return `${it} is a function: write ${it}(${got.getCallSignatures()[0]?.parameters.length ? "…" : ""}).`;
    if (conditions && !call && isLib(got, ts.TypeFlags.BooleanLike)) return "This is a yes or no worked out in a program, which a trigger cannot do. Write one of the game's conditions here, such as bring(P1, units.TerranMarine, locations.Anywhere, \">=\", 3), or use program(() => { if (…) … }) instead of trigger().";
    // `await until(() => switches.Door)`.
    if (lib === "until" && ts.isArrowFunction(e) && !ts.isBlock(e.body) && namedNumber(ts, checker, e.body) === "switch") return `${e.body.getText()} is the switch's number, not whether it is set: write () => switchIs(${e.body.getText()}, "set").`;
    return undefined;
  }
  if (!lib) return undefined;
  // `sleep(5)`.
  if (takes.some((t) => has(t, "__duration"))) return number ? `${called} takes a length of time: write seconds(${it})${ts.isNumericLiteral(e) && !Number.isInteger(Number(e.text)) ? "" : ` or frames(${it})`}.` : undefined;
  // `print(n)`.
  if (takes.every((t) => (t.flags & ts.TypeFlags.String) !== 0)) {
    if (brandOfType(ts, checker, got) === "player") return `${called} takes a text: write ${lib === "print" ? `\`\${name(${it})}\` for the player's name` : "a text"}.`;
    if (!number && !isLib(got, ts.TypeFlags.BooleanLike)) return undefined;
    return `${called} takes a text: write ${ts.isNumericLiteral(e) || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword ? JSON.stringify(it) : `\`\${${it}}\``}.`;
  }
  // `displayText("a", P1)`, `print("a", P1)`.
  if (lib === "displayText" && place === 1 && brandOfType(ts, checker, got) === "player") return `displayText() shows its text to the player it runs for: write print(…, { to: ${it} }) inside program().`;
  if (lib === "print" && place === 1 && brandOfType(ts, checker, got) === "player") return `print() takes who sees the text as an option: write print(…, { to: ${it} }).`;
  // One of some words: `"minerals"`, `">"`, `true` for "set".
  const words = [...new Set(takes.flatMap((t) => (t.isStringLiteral() ? [t.value] : [])))];
  const verb = kind === "order" ? words.find((w) => ORDER_OF_VERB[w as keyof typeof ORDER_OF_VERB] === numberOf(ts, checker, e, names)) : undefined;
  if (words.length > 1 && verb) return `${called} takes ${oneOf(words.map((w) => JSON.stringify(w)))} here, not ${it}. Write "${verb}".`;
  if (words.length > 1 && (ts.isStringLiteralLike(e) || isLib(got, ts.TypeFlags.BooleanLike))) {
    const given = ts.isStringLiteralLike(e) ? e.text : "", quoted = words.map((w) => JSON.stringify(w));
    if (Object.hasOwn(DEAF_KEYS, given.toUpperCase()) && words.includes("Space")) return `${called} cannot hear ${given.toUpperCase()}: ${DEAF_KEYS[given.toUpperCase()]}.`;
    if (words.length > 12) { const like = likeIt(words, given); return `${called} does not know ${it}.${like.length ? ` Write ${oneOf(like.map((w) => JSON.stringify(w)))}.` : ` It takes ${quoted.slice(0, 8).join(", ")} …`}`; }
    const comparison = CANONICAL.comparison!.every(([, w]) => words.includes(w));
    if (comparison && (given === ">" || given === "<")) return `${called} compares with ">=", "<=" or "==" only: for ${given} 3 write ${given === ">" ? "\">=\", 4" : "\"<=\", 2"}.`;
    const meant = (Object.hasOwn(OTHER_WORDS, given) ? OTHER_WORDS[given].find((w) => words.includes(w)) : undefined) ?? (e.kind === ts.SyntaxKind.TrueKeyword && words.includes("set") ? "set"
      : e.kind === ts.SyntaxKind.FalseKeyword ? words.find((w) => /^clear/.test(w)) : words.find((w) => plainWord(w) === plainWord(given) && !!plainWord(w)));
    return `${called} takes ${oneOf(quoted)} here, not ${it}.${meant ? ` Write "${meant}".` : ""}`;
  }
  // A name in quotes where the library's is meant: `"Spawn"` for locations.Spawn.
  const wanted = [...new Set(takes.map((t) => brandOfType(ts, checker, t)))], is = wanted.length === 1 && wanted[0] ? KINDS[wanted[0]] : undefined;
  if (is && isLib(got, ts.TypeFlags.StringLike) && !takes.some((t) => t.flags & ts.TypeFlags.StringLike)) {
    if (!ts.isStringLiteralLike(e)) return `${called} takes ${is.a} here, not a text: write ${is.table}[…] of a name written out.`;
    if (wanted[0] === "player") { const m = /^\s*(?:p|player)\s*(\d+)\s*$/i.exec(e.text); return `${called} takes ${is.a} here, not a text: write ${m ? `P${m[1]}` : "P1"}, without quotes.`; }
    const table = allTables(names).find((t) => t.object === is.table), keys = table?.entries.flatMap((x) => x.keys) ?? [], like = likeIt(keys, e.text);
    return `${called} takes ${is.a} here, not a text: ${like.length ? `write ${oneOf(like.map((k) => memberAccess(is.table, k)))}` : `there is no ${is.no} ${it}, and one is written ${is.table}.…`}.`;
  }
  return undefined;
}
