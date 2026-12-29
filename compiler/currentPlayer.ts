/**
 * `CurrentPlayer` in what is worked out when the script is built. It is the number 13 there, which stands for whoever a
 * program runs for, and it goes into an action or a condition as it is. Compared, counted with, put in a text or used as a
 * place in a list, 13 is nobody's number: what is meant is the number of the player the program runs for, P1 being 0.
 *
 * So wherever the script's own code does one of those with a player, the build puts a call of `__ask` in its place
 * (`instrumenter`), which knows whom the program being compiled is for (`asking.ts`). For one player it answers with that
 * player's number. For several it answers when the answer is the same for each of them, and otherwise throws `AsksPlayer`:
 * the compiler then plans the expression as the program's own and runs the script again (`compiler.ts`), or, where the
 * function that asked also keeps something from one call to the next (`keeps`), refuses it. Everything else in the function
 * runs once, when the script is built, as it always did.
 *
 * A table the script wrote for CurrentPlayer (`{ [CurrentPlayer]: 70 }`) has its cell at 13, and that cell is the one a
 * player's own number finds too (`asking.ts#placeIn`).
 */
import type * as TS from "typescript";
import { DECLARATIONS_FILE } from "./declarations";
import { CURRENT } from "./asking";
import { declarationOf, declaredByLanguage, isPlayerType, libraryCallName, libraryName, namesCurrentPlayer, scriptSources, sharedNamed } from "./hoist";

/* ── What the build puts them in place of ── */

const COMPARES = new Set(["===", "!==", "==", "!=", "<", "<=", ">", ">="]);
const FINDS = new Set(["includes", "indexOf", "lastIndexOf"]);
const KEYED = new Set(["get", "has", "set", "add", "delete"]);
/** The library's functions of a number, not of a player. */
const OF_NUMBERS = new Set(["clamp", "u32", "i32", "fixed"]);

const strip = (ts: typeof TS, e: TS.Node): TS.Node => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
  return e;
};
const parts = (t: TS.Type): readonly TS.Type[] => (t.isUnion() ? t.types : [t]);

/** Everything about a script's use of CurrentPlayer that is read off its text. */
export class PlayerUse {
  private readonly ts: typeof TS;
  private readonly checker: TS.TypeChecker;
  constructor(ts: typeof TS, checker: TS.TypeChecker) { this.ts = ts; this.checker = checker; }

  /** Whether any file of the script names CurrentPlayer: without, nothing of this is of use, and nothing is touched. */
  static named(checker: TS.TypeChecker): boolean {
    return (scriptSources.get(checker) ?? []).some((f) => /\bCurrentPlayer\b|\.\s*Current\b/.test(f.text));
  }

  /** Whether an expression may be CurrentPlayer: a player, by its type or by what it was given, and not one written by name (P1, AllPlayers). */
  mine(e: TS.Node): boolean {
    const { ts, checker } = this;
    if (!ts.isExpression(e)) return false;
    const t = checker.getTypeAtLocation(e);
    if (!isPlayerType(checker, t)) return namesCurrentPlayer(ts, checker, e);
    return !parts(t).every((p) => this.fixed(p) || (p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0);
  }

  /** `Player<0>`: one player, by its type, which is not CurrentPlayer's. */
  private fixed(t: TS.Type): boolean { return (t.isIntersection() ? t.types : [t]).some((x) => x.isNumberLiteral() && x.value !== CURRENT); }
  /** The number 13, written: `p === 13` asks whether it is CurrentPlayer that was handed over. */
  is13(e: TS.Node): boolean { const t = this.checker.getTypeAtLocation(e); return t.isNumberLiteral() && t.value === CURRENT; }
  /** P1 … P8 by its type. */
  private one(e: TS.Node): boolean {
    const of = parts(this.checker.getTypeAtLocation(e));
    return of.length > 0 && of.every((t) => (t.isIntersection() ? t.types : [t]).some((x) => x.isNumberLiteral() && x.value < 8));
  }

  private number(t: TS.Type): boolean {
    const { ts, checker } = this;
    const of = parts(t).filter((p) => !(p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
    return of.length > 0 && of.every((p) => !!((p.isIntersection() ? p.types : [p]).some((x) => x.flags & ts.TypeFlags.NumberLike))) && !isPlayerType(checker, t);
  }

  /** The function of the script's own a call or a `new` runs, when that can be told. */
  callee(n: TS.CallExpression | TS.NewExpression): TS.FunctionLikeDeclaration | undefined {
    const { ts, checker } = this;
    let d: TS.Node | undefined = checker.getResolvedSignature(n)?.declaration;
    if (d && ts.isFunctionLike(d) && !(d as TS.FunctionLikeDeclaration).body && !d.getSourceFile().isDeclarationFile) {
      // (Overloads: the one with the body is the one that runs.)
      const name = strip(ts, n.expression), id = ts.isIdentifier(name) ? name : undefined, of = id && declarationOf(ts, checker, id);
      if (of && ts.isFunctionDeclaration(of) && of.body) d = of;
    }
    return d && ts.isFunctionLike(d) && (d as TS.FunctionLikeDeclaration).body && !d.getSourceFile().isDeclarationFile ? d as TS.FunctionLikeDeclaration : undefined;
  }

  /** The function a name stands for (`xs.filter(isMine)`): declared, or a variable's first value. */
  private named(id: TS.Identifier): TS.FunctionLikeDeclaration | undefined {
    const { ts, checker } = this;
    let d: TS.Node | undefined = declarationOf(ts, checker, id);
    if (!d || d.getSourceFile().isDeclarationFile) return undefined;
    if ((ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) && d.initializer) d = strip(ts, d.initializer);
    if (ts.isShorthandPropertyAssignment(d)) return this.named(d.name);
    return ts.isFunctionLike(d) && (d as TS.FunctionLikeDeclaration).body ? d as TS.FunctionLikeDeclaration : undefined;
  }

  /** The parameter an argument is handed to, when it is one that is a plain number: `isFirst(CurrentPlayer)` of `(n: number) => n === 0`. */
  private readonly counts = new Map<TS.ParameterDeclaration, boolean>();
  countedAs(call: TS.CallExpression | TS.NewExpression, i: number): boolean {
    const { ts, checker } = this;
    const p = this.callee(call)?.parameters[i];
    return !!p && !p.dotDotDotToken && ts.isIdentifier(p.name) && !ts.isParameterPropertyDeclaration(p, p.parent) && this.number(checker.getTypeAtLocation(p)) && this.countsWith(p);
  }

  /** Whether a function counts with, compares or writes out a parameter of its own that is a plain number. Handed on, or a key, it is as good as 13. */
  private countsWith(p: TS.ParameterDeclaration): boolean {
    const known = this.counts.get(p);
    if (known !== undefined) return known;
    this.counts.set(p, false);
    const { ts, checker } = this;
    let found = false;
    const look = (n: TS.Node): void => {
      if (found) return;
      if (ts.isIdentifier(n) && declarationOf(ts, checker, n) === p) {
        let at: TS.Node = n;
        while (at.parent && (ts.isParenthesizedExpression(at.parent) || ts.isAsExpression(at.parent) || ts.isNonNullExpression(at.parent) || ts.isSatisfiesExpression(at.parent))) at = at.parent;
        const over = at.parent;
        // (Against CurrentPlayer itself there is no question: `n === CurrentPlayer`.)
        if (ts.isBinaryExpression(over) && COMPARES.has(ts.tokenToString(over.operatorToken.kind) ?? "") && this.mine(over.left === at ? over.right : over.left)) return;
        found = this.operand(at) !== undefined || (ts.isTemplateSpan(over) && !this.written(over.parent)) || (ts.isBinaryExpression(over) && COMPARES.has(ts.tokenToString(over.operatorToken.kind) ?? "")) || (ts.isSwitchStatement(over) && over.expression === at);
        return;
      }
      ts.forEachChild(n, look);
    };
    look((p.parent as TS.FunctionLikeDeclaration).body!);
    this.counts.set(p, found);
    return found;
  }

  /**
   * The operation a player is an operand of that wants its number: arithmetic, a sign, a function of numbers, a parameter that
   * is one. Of the operand alone, whatever it is; undefined when there is none.
   */
  operand(e: TS.Node): TS.Node | undefined {
    const { ts, checker } = this;
    const p = e.parent;
    if (ts.isBinaryExpression(p)) {
      const op = ts.tokenToString(p.operatorToken.kind) ?? "";
      if (/^(\+|-|\*|\/|%|\*\*|<<|>>|>>>|&|\||\^)$/.test(op)) return op === "+" && this.isText(p) ? undefined : p;
      return p.right === e && /^(\+|-|\*|\/|%|\*\*|<<|>>|>>>|&|\||\^)=$/.test(op) ? p : undefined;
    }
    if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.MinusToken || p.operator === ts.SyntaxKind.PlusToken || p.operator === ts.SyntaxKind.TildeToken ? p : undefined;
    // (`<line>{p}</line>`: what is shown of it.)
    if (ts.isJsxExpression(p)) return ts.isJsxElement(p.parent) || ts.isJsxFragment(p.parent) ? p : undefined;
    if (ts.isPropertyAccessExpression(p) && p.expression === e) return /^to(String|Fixed)$/.test(p.name.text) && ts.isCallExpression(p.parent) && p.parent.expression === p ? p.parent : undefined;
    if (!ts.isCallExpression(p) && !ts.isNewExpression(p)) return undefined;
    const i = (p.arguments as readonly TS.Node[] | undefined ?? []).indexOf(e);
    if (i < 0) return undefined;
    if (this.countedAs(p, i)) return p;
    if (!ts.isCallExpression(p)) return undefined;
    const lib = libraryCallName(ts, checker, p);
    if (lib) return OF_NUMBERS.has(lib) ? p : undefined;
    if (ts.isIdentifier(p.expression) && /^(Number|parseInt|parseFloat)$/.test(p.expression.text)) return declaredByLanguage(checker, p.expression) ? p : undefined;
    // `Math.max(p, 1)`, `s.charAt(p)`: a parameter of JavaScript's own that is a number.
    const sig = checker.getResolvedSignature(p), d = sig?.declaration;
    if (!sig || !d || !d.getSourceFile().isDeclarationFile || d.getSourceFile().fileName === DECLARATIONS_FILE) return undefined;
    const last = d.parameters[d.parameters.length - 1] as TS.ParameterDeclaration | undefined;
    const to = i >= d.parameters.length - 1 && last?.dotDotDotToken ? last : d.parameters[i] as TS.ParameterDeclaration | undefined;
    if (!to?.type) return undefined;
    const written = to.dotDotDotToken && ts.isArrayTypeNode(to.type) ? to.type.elementType : to.type;
    return written.kind === ts.SyntaxKind.NumberKeyword ? p : undefined;
  }

  isText(e: TS.Node): boolean { return (this.checker.getTypeAtLocation(e).flags & this.ts.TypeFlags.StringLike) !== 0; }

  /** Whether a text is one 13 may stay in: a comment(), what goes to the console, and a key, which finds what the script wrote under it. */
  written(e: TS.Node): boolean {
    const { ts, checker } = this;
    let at = e;
    for (let p = at.parent; p; at = p, p = p.parent) {
      if (ts.isParenthesizedExpression(p) || ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken)) continue;
      if (ts.isComputedPropertyName(p)) return true;
      if (ts.isElementAccessExpression(p)) return p.argumentExpression === at;
      if (!ts.isCallExpression(p) || at === p.expression) return false;
      if (libraryCallName(ts, checker, p) === "comment") return true;
      if (!ts.isPropertyAccessExpression(p.expression)) return false;
      if (ts.isIdentifier(p.expression.expression) && p.expression.expression.text === "console") return true;
      return p.arguments[0] === at && KEYED.has(p.expression.name.text) && this.isTable(p.expression.expression);
    }
    return false;
  }

  /** Whether an expression is a Map or a Set of JavaScript's. */
  isTable(e: TS.Expression): boolean {
    return parts(this.checker.getNonNullableType(this.checker.getTypeAtLocation(e))).every((t) => /^(Readonly)?(Map|Set)$/.test(t.symbol?.name ?? "") && !!t.symbol.declarations?.[0]?.getSourceFile().isDeclarationFile);
  }
  isList(e: TS.Expression): boolean {
    const t = this.checker.getNonNullableType(this.checker.getTypeAtLocation(e));
    return parts(t).every((x) => this.checker.isArrayType(x) || this.checker.isTupleType(x));
  }

  /** A key that finds CurrentPlayer's cell too: a player, a parameter that was given one as a number, or a text that may have been made with one. */
  key(k: TS.Expression): boolean {
    const { ts, checker } = this;
    if (this.mine(k)) return true;
    const e = strip(ts, k), d = ts.isIdentifier(e) ? declarationOf(ts, checker, e) : undefined;
    if (d && ts.isParameter(d)) return this.givenPlayers().has(d);
    return !ts.isStringLiteralLike(e) && this.isText(k) && !parts(checker.getTypeAtLocation(k)).every((t) => t.isStringLiteral()) && this.makesTexts();
  }
  private given?: Set<TS.Node>;
  /** The parameters that are plain numbers and are given a player somewhere, as the player's own number (`countedAs`). */
  private givenPlayers(): Set<TS.Node> {
    if (this.given) return this.given;
    const { ts, checker } = this, given = this.given = new Set<TS.Node>();
    const look = (n: TS.Node): void => {
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) n.arguments?.forEach((a, i) => { if (this.mine(a) && this.countedAs(n, i)) given.add(this.callee(n)!.parameters[i]); });
      ts.forEachChild(n, look);
    };
    (scriptSources.get(checker) ?? []).forEach(look);
    return given;
  }
  private texts?: boolean;
  /** Whether the script makes a text with a player in it that is not itself a key. */
  private makesTexts(): boolean {
    if (this.texts !== undefined) return this.texts;
    const { ts, checker } = this;
    const look = (n: TS.Node): boolean => {
      if ((ts.isTemplateExpression(n) && n.templateSpans.some((s) => this.mine(s.expression))) || (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && (this.mine(n.left) || this.mine(n.right)) && this.isText(n))) return !this.written(n) || !!ts.forEachChild(n, (c) => look(c) || undefined);
      return !!ts.forEachChild(n, (c) => look(c) || undefined);
    };
    return this.texts = (scriptSources.get(checker) ?? []).some(look);
  }

  private asNumbers?: boolean;
  /**
   * Whether a plain number that is 13 may be CurrentPlayer (`const L: number[] = [5, CurrentPlayer]`): the script puts a player
   * where its own code says number. In any other script a number that comes to 13 is 13 (`for (let i = 0; i < 20; i++)`).
   */
  maybe(e: TS.Expression): boolean {
    const { ts, checker } = this;
    const type = checker.getTypeAtLocation(e);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return true;
    if (!this.number(type)) return false;
    if (this.asNumbers !== undefined) return this.asNumbers;
    const look = (n: TS.Node): boolean => {
      if (ts.isExpression(n) && !ts.isBinaryExpression(n.parent) && this.mine(n)) {
        const to = checker.getContextualType(n), call = ts.isCallExpression(n.parent) || ts.isNewExpression(n.parent) ? n.parent : undefined;
        if (to && this.number(to) && (!call || (this.callee(call) && !this.countedAs(call, call.arguments!.indexOf(n))))) return true;
      }
      return !!ts.forEachChild(n, (c) => look(c) || undefined);
    };
    return this.asNumbers = (scriptSources.get(checker) ?? []).some(look);
  }

  /* What a function keeps, and what it reaches. */

  /** The functions of the script's own that running a node itself (not what is inside it) runs or hands on. */
  private runs(n: TS.Node): TS.Node[] {
    const { ts, checker } = this;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const fn = this.callee(n);
      if (fn && !ts.isConstructorDeclaration(fn)) return [fn];
      if (!ts.isNewExpression(n)) return [];
      // (A class: its fields' first values, its constructor, and those of what it extends.)
      const out: TS.Node[] = [];
      let cls: TS.Node | undefined = ts.isIdentifier(n.expression) ? declarationOf(ts, checker, n.expression) : undefined;
      for (let i = 0; cls && ts.isClassLike(cls) && !cls.getSourceFile().isDeclarationFile && i < 16; i++) {
        for (const m of cls.members) if ((ts.isPropertyDeclaration(m) && m.initializer) || (ts.isConstructorDeclaration(m) && m.body)) out.push(m);
        const base: TS.Expression | undefined = cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
        cls = base && ts.isIdentifier(base) ? declarationOf(ts, checker, base) : undefined;
      }
      return out;
    }
    if (ts.isTaggedTemplateExpression(n)) { const d = checker.getResolvedSignature(n)?.declaration; return d && ts.isFunctionLike(d) && (d as TS.FunctionLikeDeclaration).body ? [d] : []; }
    if (ts.isPropertyAccessExpression(n)) { const d = checker.getSymbolAtLocation(n.name)?.declarations?.find((x) => ts.isGetAccessor(x) && !!x.body); return d ? [d] : []; }
    if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n && !(ts.isCallExpression(n.parent.parent) || ts.isPropertyAccessExpression(n.parent)))) { const fn = this.named(n); return fn && !inside(n, fn) ? [fn] : []; }
    return [];
  }

  /** Whether running `from` may run `to`. */
  reaches(from: TS.Node, to: TS.Node, seen = new Set<TS.Node>()): boolean {
    const look = (n: TS.Node): boolean => {
      for (const fn of this.runs(n)) if (fn === to || inside(to, fn) || (!seen.has(fn) && (seen.add(fn), look(fn)))) return true;
      return !!this.ts.forEachChild(n, (c) => look(c) || undefined);
    };
    return look(from);
  }

  /**
   * What working an expression out leaves changed, or may: as written (`QUEUE.shift()`), undefined when it is sure to be
   * nothing. An expression that keeps something is worked out once, where 4.8 and JavaScript work it out, or not at all.
   */
  keeps(root: TS.Node): string | undefined {
    const { ts, checker } = this;
    const seen = new Set<TS.Node>();
    const said = (n: TS.Node) => { const s = n.getText().replace(/\s+/g, " "); return s.length > 40 ? `${s.slice(0, 39)}…` : s; };
    const walk = (within: TS.Node): string | undefined => {
      /** Whether what is written to was made in here: a variable of its own, or a list, a Map or a record it made. */
      const own = (target: TS.Node): boolean => {
        const t = strip(ts, target);
        if (ts.isArrayLiteralExpression(t)) return t.elements.every((x) => own(ts.isSpreadElement(x) ? x.expression : x));
        if (ts.isObjectLiteralExpression(t)) return t.properties.every((p) => (ts.isPropertyAssignment(p) ? own(p.initializer) : ts.isShorthandPropertyAssignment(p) && own(p.name)));
        if (ts.isBinaryExpression(t)) return own(t.left);
        if (ts.isIdentifier(t)) { const d = declarationOf(ts, checker, t); return !!d && inside(d, within); }
        return (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) && fresh(t.expression);
      };
      const fresh = (e: TS.Node): boolean => {
        const t = strip(ts, e);
        if (ts.isArrayLiteralExpression(t) || ts.isObjectLiteralExpression(t)) return true;
        if (ts.isNewExpression(t)) return ts.isIdentifier(t.expression) && declaredByLanguage(checker, t.expression);
        if (ts.isCallExpression(t)) { const c = t.expression; return ts.isPropertyAccessExpression(c) && /^(map|filter|slice|concat|flat|flatMap|from|toSorted|toReversed|keys|values|entries|split)$/.test(c.name.text) && declaredByLanguage(checker, c.name); }
        if (t.kind === ts.SyntaxKind.ThisKeyword) return ts.isConstructorDeclaration(within);
        if (!ts.isIdentifier(t)) return false;
        const d = declarationOf(ts, checker, t);
        return !!d && ts.isVariableDeclaration(d) && inside(d, within) && !!d.initializer && !!(d.parent.flags & ts.NodeFlags.Const) && fresh(d.initializer);
      };
      const look = (n: TS.Node): string | undefined => {
        if (ts.isTypeNode(n)) return undefined;
        if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && !own(n.left)) return said(n);
        if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) && !own(n.operand)) return said(n);
        if (ts.isDeleteExpression(n) && !own(n.expression)) return said(n);
        if (ts.isYieldExpression(n) || ts.isAwaitExpression(n)) return said(n);
        // (What a loop or a spread goes through that is not a list, a Map, a Set or a text may be used up by it.)
        const through = ts.isForOfStatement(n) || ts.isSpreadElement(n) ? n.expression : ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) ? n.initializer : undefined;
        if (through && !this.isList(through) && !this.isTable(through) && !this.isText(through)) return said(through);
        if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n)) { const why = call(n); if (why) return why; }
        // (An object in a text is asked what it is as one.)
        const shown = ts.isTemplateSpan(n) ? [n.expression] : ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken ? [n.left, n.right] : [];
        for (const x of shown) if (parts(checker.getTypeAtLocation(x)).some((t) => (t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Any)) !== 0)) return said(x);
        for (const fn of this.runs(n)) if (!seen.has(fn)) { seen.add(fn); const why = walk(fn); if (why) return why; }
        return ts.forEachChild(n, look);
      };
      const call = (n: TS.CallExpression | TS.NewExpression | TS.TaggedTemplateExpression): string | undefined => {
        const d = checker.getResolvedSignature(n)?.declaration;
        if (ts.isNewExpression(n) && ts.isIdentifier(n.expression)) {
          const c = declarationOf(ts, checker, n.expression);
          if (c && ts.isClassLike(c)) return undefined;
          return n.expression.text !== "Date" && declaredByLanguage(checker, n.expression) ? undefined : said(n);
        }
        if (ts.isTaggedTemplateExpression(n) || !d) return d && (d as TS.FunctionLikeDeclaration).body ? undefined : said(n);
        if (!d.getSourceFile().isDeclarationFile) return ts.isFunctionLike(d) && this.callee(n) ? undefined : said(n);
        const lib = ts.isCallExpression(n) ? libraryCallName(ts, checker, n) : null;
        if (lib) return /^(trigger|program|hyperTriggers|game|defineWeapon|shared|reserveLocation)$/.test(lib) ? said(n) : undefined;
        if (d.getSourceFile().fileName === DECLARATIONS_FILE) return undefined;
        const c = n.expression;
        if (!ts.isPropertyAccessExpression(c)) return ts.isIdentifier(c) && c.text === "Date" ? said(n) : undefined;
        const { name: { text: name }, expression: of } = c;
        if (/^(push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear)$/.test(name)) return fresh(of) ? undefined : said(n);
        if (/^(next|return|throw|exec|test|random|now|apply|call|bind)$/.test(name)) return said(n);
        if (/^(match|matchAll|replace|replaceAll|split|search)$/.test(name) && n.arguments?.[0] && !this.isText(n.arguments[0])) return said(n);
        if (ts.isIdentifier(of) && /^(Object|Reflect)$/.test(of.text) && /^(assign|define|set|delete|freeze|seal|prevent)/.test(name)) return n.arguments?.[0] && fresh(n.arguments[0]) ? undefined : said(n);
        return undefined;
      };
      return look(within);
    };
    return walk(root);
  }

  /** The function a node is written in, and what it is called in a sentence. */
  around(n: TS.Node): TS.FunctionLikeDeclaration | undefined { let p = n.parent; while (p && !(this.ts.isFunctionLike(p) && (p as TS.FunctionLikeDeclaration).body)) p = p.parent; return p as TS.FunctionLikeDeclaration | undefined; }
  nameOf(fn: TS.Node): string {
    const { ts } = this;
    const named = (fn as TS.FunctionDeclaration).name ?? (ts.isVariableDeclaration(fn.parent) || ts.isPropertyAssignment(fn.parent) ? fn.parent.name : undefined);
    return ts.isConstructorDeclaration(fn) ? `new ${fn.parent.name?.text ?? "…"}()` : named ? `${named.getText()}()` : "This function";
  }

  /**
   * What to plan as the program's own when a question (`ask`, one of the operations) had no one answer as `at` was worked out:
   * the operation where it is written in `at`, or the calls in it that come to it. Or why that cannot be, in a sentence.
   */
  settle(ask: TS.Node, at: TS.Node): TS.Node[] | string {
    const { ts } = this;
    const up = (n: TS.Node): TS.Node[] => { const out: TS.Node[] = []; for (let p: TS.Node = n; ; p = p.parent) { out.push(p); if (p === at || !p.parent) return out; } };
    let found: TS.Node[] = [];
    if (inside(ask, at)) found = [ask];
    else {
      const fn = this.around(ask) ?? ask;
      const look = (n: TS.Node): boolean => {
        const deeper = found.length;
        ts.forEachChild(n, (c) => { look(c); });
        if (found.length > deeper) return true;
        if ((ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n) || ts.isPropertyAccessExpression(n)) && this.reachesItself(n, fn)) { found.push(n); return true; }
        return false;
      };
      look(at);
    }
    const name = inside(ask, at) ? "" : this.nameOf(this.around(ask) ?? ask);
    const line = ask.getSourceFile().getLineAndCharacterOfPosition(ask.getStart()).line + 1;
    const asks = `Which player CurrentPlayer is differs in each run of a program for several players${name ? `, and ${name} asks it (line ${line}: ${short(ask)})` : ""}`;
    if (!found.length) return `${asks}, where the script is built. Ask it in the program itself, or write a program for each player.`;
    for (const n of found) for (const p of up(n)) {
      if (!(ts.isCallExpression(p) || ts.isNewExpression(p) || ts.isTaggedTemplateExpression(p) || (p === n && ts.isPropertyAccessExpression(p)))) continue;
      const kept = this.keeps(p);
      if (kept) return `${asks}. It cannot be asked in the game here, because what is worked out with it also changes what the script keeps (${kept}), once for each call. Ask it in the program itself and hand on what comes of it, or write a program for each player.`;
    }
    return found;
  }
  /** The sentence for a question nothing can be done about. */
  unasked(ask: TS.Node): string { return `Which player CurrentPlayer is differs in each run of a program for several players, and this asks it where that is not known (${short(ask)}). Ask it in the program itself, or write a program for each player.`; }
  private reachesItself(n: TS.Node, fn: TS.Node): boolean {
    const { ts } = this;
    if (this.runs(n).some((f) => f === fn || inside(fn, f) || this.reaches(f, fn))) return true;
    // `ALL.filter(isMine)`: a function handed over by its name.
    return ts.isCallExpression(n) && n.arguments.some((a) => { const e = strip(ts, a), f = ts.isIdentifier(e) ? this.named(e) : undefined; return !!f && (f === fn || inside(fn, f) || this.reaches(f, fn)); });
  }
}

/** Whether a node is another, or in it. */
export function inside(n: TS.Node, of: TS.Node): boolean { for (let p: TS.Node | undefined = n; p; p = p.parent) if (p === of) return true; return false; }
export const short = (n: TS.Node): string => { const s = n.getText().replace(/\s+/g, " "); return s.length > 48 ? `${s.slice(0, 47)}…` : s; };

/**
 * What stands in a node's place when it asks which player CurrentPlayer is; undefined when it does not, and it goes the way it
 * went. `root`: the whole of what is worked out. What is done with that is the program's own, so CurrentPlayer it is.
 */
export type Instrument = (node: TS.Node, visit: (n: TS.Node) => TS.Node, root?: TS.Node) => TS.Node | undefined;

/**
 * The calls of `__ask` for a script that names CurrentPlayer, in its functions and in what a program has worked out when it is
 * built alike. `asks` gets the operations, whose places in it are their numbers.
 */
export function instrumenter(ts: typeof TS, checker: TS.TypeChecker, asks: TS.Node[]): Instrument | undefined {
  if (!PlayerUse.named(checker)) return undefined;
  const use = new PlayerUse(ts, checker), f = ts.factory;
  const id = (n: TS.Node) => { let i = asks.indexOf(n); if (i < 0) i = asks.push(n) - 1; return f.createNumericLiteral(i); };
  const ask = (name: string, args: TS.Expression[]) => f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier("__ask"), name), undefined, args);
  const list = (ns: readonly number[]) => f.createArrayLiteralExpression(ns.map((n) => f.createNumericLiteral(n)));
  const flag = (b: boolean) => (b ? f.createTrue() : f.createFalse());
  const busy = new Set<TS.Node>();
  /** CurrentPlayer by a name that says so: what a comparison with P1 was refused for by its type. */
  const said = (e: TS.Node) => !!checker.getPropertyOfType(checker.getTypeAtLocation(e), "__current");
  const simple = (e: TS.Expression): boolean => { const t = strip(ts, e); return ts.isIdentifier(t) || t.kind === ts.SyntaxKind.ThisKeyword || (ts.isPropertyAccessExpression(t) && simple(t.expression)); };
  const waits = (n: TS.Node): boolean => ts.isAwaitExpression(n) || ts.isYieldExpression(n) || !!ts.forEachChild(n, (c) => (!ts.isFunctionLike(c) && waits(c)) || undefined);
  /** `((t) => …)(of)`: a table named once. */
  const once = (of: TS.Expression, body: (t: TS.Identifier) => TS.Expression) => {
    const t = f.createIdentifier("__t");
    return f.createCallExpression(f.createParenthesizedExpression(f.createArrowFunction(undefined, undefined, [f.createParameterDeclaration(undefined, undefined, "__t")], undefined, f.createToken(ts.SyntaxKind.EqualsGreaterThanToken), f.createParenthesizedExpression(body(t)))), undefined, [of]);
  };
  const targeted = (n: TS.Node): boolean => {
    let at = n;
    while (ts.isParenthesizedExpression(at.parent) || ts.isNonNullExpression(at.parent)) at = at.parent;
    const p = at.parent;
    return (ts.isBinaryExpression(p) && p.left === at && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) || ts.isDeleteExpression(p) || ts.isPostfixUnaryExpression(p)
      || (ts.isPrefixUnaryExpression(p) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) || (ts.isCallExpression(p) && p.expression === at) || ts.isArrayLiteralExpression(p) || ts.isPropertyAssignment(p);
  };
  const place = (node: TS.Node, visit: (n: TS.Node) => TS.Node, root?: TS.Node): TS.Node | undefined => {
    if (busy.has(node) || ts.isTypeNode(node)) return undefined;
    const at = <T extends TS.Expression>(e: T) => visit(e) as TS.Expression;
    // An operand that is a number from here on.
    if (node !== root && node.parent && ts.isExpression(node) && use.mine(node)) {
      const op = use.operand(node);
      if (op) {
        busy.add(node);
        try { return ask("me", [id(op), at(node), flag(!ts.isCallExpression(op) && said(node))]); } finally { busy.delete(node); }
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = ts.tokenToString(node.operatorToken.kind) ?? "", left = use.mine(node.left), right = use.mine(node.right);
      if (COMPARES.has(op) && (left || right)) return ask("compare", [id(node), f.createStringLiteral(op), at(node.left), at(node.right), f.createNumericLiteral((left || use.is13(node.left) || use.maybe(node.left) ? 1 : 0) + (right || use.is13(node.right) || use.maybe(node.right) ? 2 : 0)), flag((said(node.left) && use["one"](node.right)) || (said(node.right) && use["one"](node.left)))]);
      if (op === "+" && (left || right) && use.isText(node) && !use.written(node)) return ask("text", [id(node), flag(true), f.createArrayLiteralExpression([at(node.left), at(node.right)]), list([...(left ? [0] : []), ...(right ? [1] : [])])]);
      if (op === "in" && use.key(node.left) && !waits(node)) return once(at(node.right), (t) => f.createBinaryExpression(f.createParenthesizedExpression(ask("key", [id(node), t, at(node.left), flag(use.mine(node.left))])), ts.SyntaxKind.InKeyword, t));
      return undefined;
    }
    if (ts.isTemplateExpression(node) && !ts.isTaggedTemplateExpression(node.parent) && !use.written(node)) {
      const mine = node.templateSpans.flatMap((s, i) => (use.mine(s.expression) ? [2 * i + 1] : []));
      if (!mine.length) return undefined;
      return ask("text", [id(node), flag(false), f.createArrayLiteralExpression([f.createStringLiteral(node.head.text), ...node.templateSpans.flatMap((s) => [at(s.expression), f.createStringLiteral(s.literal.text)])]), list(mine)]);
    }
    if (ts.isElementAccessExpression(node) && use.key(node.argumentExpression) && !sharedNamed(ts, checker, node) && !(ts.isIdentifier(node.expression) && libraryName(ts, checker, node.expression))) {
      if (simple(node.expression)) return ts.isElementAccessChain(node)
        ? f.updateElementAccessChain(node, at(node.expression), node.questionDotToken, ask("key", [id(node), at(node.expression), at(node.argumentExpression), flag(use.mine(node.argumentExpression)), ...(targeted(node) ? [f.createTrue()] : [])]))
        : f.updateElementAccessExpression(node, at(node.expression), ask("key", [id(node), at(node.expression), at(node.argumentExpression), flag(use.mine(node.argumentExpression)), ...(targeted(node) ? [f.createTrue()] : [])]));
      if (targeted(node) || waits(node)) return undefined;
      return once(at(node.expression), (t) => { const k = ask("key", [id(node), t, at(node.argumentExpression), flag(use.mine(node.argumentExpression))]); return node.questionDotToken ? f.createElementAccessChain(t, node.questionDotToken, k) : f.createElementAccessExpression(t, k); });
    }
    if (ts.isCallExpression(node) && node.arguments.length) {
      const [k, ...rest] = node.arguments, c = node.expression;
      if (ts.isIdentifier(c) && c.text === "String" && declaredByLanguage(checker, c) && use.mine(k) && !use.written(node)) return ask("text", [id(node), flag(false), f.createArrayLiteralExpression([at(k)]), list([0])]);
      if (!ts.isPropertyAccessExpression(c) || node.questionDotToken || c.questionDotToken || ts.isSpreadElement(k)) return undefined;
      const { name, expression: of } = c;
      if (FINDS.has(name.text) && !rest.length && use.isList(of) && (use.mine(k) || holdsPlayers(of, k))) return ask("find", [id(node), at(of), at(k), f.createStringLiteral(name.text)]);
      if (KEYED.has(name.text) && use.isTable(of) && use.key(k) && !waits(node)) {
        const on = (t: TS.Expression) => f.createCallExpression(f.createPropertyAccessExpression(t, name.text), undefined, [ask("key", [id(node), t, at(k), flag(use.mine(k))]), ...rest.map(at)]);
        return simple(of) ? on(at(of)) : once(at(of), on);
      }
      return undefined;
    }
    if (ts.isSwitchStatement(node)) {
      const cases = node.caseBlock.clauses.flatMap((x) => (ts.isCaseClause(x) ? [x.expression] : [])), mine = use.mine(node.expression), of = cases.flatMap((x, i) => (use.mine(x) ? [i] : []));
      if ((!mine && !of.length) || !cases.every((x) => ts.isLiteralExpression(strip(ts, x)) || ts.isPrefixUnaryExpression(x) || simple(x))) return undefined;
      return f.updateSwitchStatement(node, ask("pick", [id(node), at(node.expression), f.createArrayLiteralExpression(cases.map(at)), f.createNumericLiteral(mine ? 1 : 0), list(of)]), visit(node.caseBlock) as TS.CaseBlock);
    }
    return undefined;
  };

  // (Where an error in it is, the source map says: in the node it stands for.)
  return (node, visit, root) => { const made = place(node, visit, root); return made && ts.setSourceMapRange(made, ts.getSourceMapRange(node)); };

  /** `TEAM.includes(P1)` of a list of players that may have CurrentPlayer among them. */
  function holdsPlayers(of: TS.Expression, k: TS.Expression): boolean {
    const item = checker.getIndexTypeOfType(checker.getNonNullableType(checker.getTypeAtLocation(of)), ts.IndexKind.Number);
    return !!item && isPlayerType(checker, item) && !parts(item).every((t) => (t.isIntersection() ? t.types : [t]).some((x) => x.isNumberLiteral() && x.value !== CURRENT)) && isPlayerType(checker, checker.getTypeAtLocation(k));
  }
}
