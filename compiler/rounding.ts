/**
 * `Math.ceil(a / b)`, `Math.round(n * 1.1)`: a quotient of whole numbers, or a whole number times (or over) a constant
 * with a few decimals, rounded without losing anything on the way. Whole numbers divide as whole numbers in a program, so
 * `7 / 3` is 2 before anything could round it; and a fixed number holds 1.2 a little too small and nothing above 32 767,
 * so `Math.floor(10 * 1.2)` would be 11 and `Math.floor(50000 * 1.1)` below zero. Here they are 3, 12 and 55 000.
 *
 * `numbers.ts` calls these with sides that can be read twice (a variable or a constant), on its last pass, so every
 * operation says itself how it reads its sides. A divisor of 0 gives 0, as everywhere in a program.
 */
import type { At, BoolExpr, NumExpr } from "./ir";

export type Rounding = "floor" | "ceil" | "round" | "trunc";
/** A constant as a quotient of whole numbers: 1.1 is 11 / 10. */
export interface Ratio { num: number; den: number }

const ONE = 65536;
/** The denominators of numbers with up to four decimals, smallest first. */
const DENOMINATORS = Array.from({ length: 10000 }, (_, i) => i + 1).filter((d) => 10000 % d === 0);
/** What a remainder times the numerator may come to, twice, and still be within a number. */
const MOST = 2 ** 29;

/** The ratio a fixed constant's cell stands for, or one over it. Undefined when it has more than four decimals, or numbers too large to reckon with. */
export function asRatio(raw: number, over = false): Ratio | undefined {
  for (const d of DENOMINATORS) {
    const n = Math.round((raw * d) / ONE);
    if (n === 0 || Math.round((n / d) * ONE) !== raw) continue;
    const [num, den] = !over ? [n, d] : n < 0 ? [-d, -n] : [d, n];
    return Math.abs(num) * den <= MOST ? { num, den } : undefined;
  }
  return undefined;
}

const k = (value: number): NumExpr => ({ kind: "const", value });
const copy = (e: NumExpr): NumExpr => ({ ...e });

/** a / b of whole numbers, rounded up or to the nearest (a half upwards, as JavaScript's does). `above`: `a` is never below zero. */
export function roundedQuotient(how: "ceil" | "round", a: NumExpr, b: NumExpr, is: { unsigned: boolean; above: boolean }, at: At, label: string): NumExpr {
  const bin = (op: "+" | "-" | "/" | "%" | ">>>", left: NumExpr, right: NumExpr, unsigned = false): NumExpr => ({ kind: "binary", op, left: copy(left), right: copy(right), ...(unsigned ? { unsigned: true } : {}), at, label });
  const test = (op: "<" | ">" | ">=", left: NumExpr, right: NumExpr, unsigned = false): BoolExpr => ({ kind: "compare", op, left: copy(left), right: copy(right), ...(unsigned ? { unsigned: true } : {}), at, label });
  const pick = (cond: BoolExpr, whenTrue: NumExpr, whenFalse: NumExpr): NumExpr => ({ kind: "ternary", cond, whenTrue, whenFalse, at, label });
  const minus = (x: NumExpr): NumExpr => (x.kind === "const" ? k(-x.value) : { kind: "unary", op: "-", expr: copy(x), at });
  const known = b.kind === "const" ? b.value : undefined;
  if (is.unsigned) {
    if (how === "ceil") return pick(test(">", a, k(0), true), bin("+", bin("/", bin("-", a, k(1)), b, true), known === 0 ? k(0) : known ? k(1) : pick(test(">", b, k(0), true), k(1), k(0))), k(0));
    // (Up when the remainder is more than half of b less one; of 0, half of its last number, which nothing is above.)
    return bin("+", bin("/", a, b, true), pick(test(">", bin("%", a, b, true), known ? k(Math.floor((known - 1) / 2)) : bin(">>>", bin("-", b, k(1)), k(1)), true), k(1), k(0)));
  }
  if (known === 0) return k(0);
  if (how === "ceil") {
    // Above zero, one less over b and one more; the quotient of a number below zero is rounded up as it is.
    const over: BoolExpr = known === undefined ? { kind: "and", items: [test(">", a, k(0)), test(">", b, k(0))] } : test(">", a, k(0));
    const up = bin("+", bin("/", bin("-", a, k(1)), b), k(1));
    if (known !== undefined && known > 0) return pick(over, up, bin("/", a, b));
    const down = bin("+", bin("/", bin("+", a, k(1)), b), k(1));
    if (known !== undefined) return pick(test("<", a, k(0)), down, bin("/", a, b));
    return pick(over, up, pick({ kind: "and", items: [test("<", a, k(0)), test("<", b, k(0))] }, down, bin("/", a, b)));
  }
  // Half of b more over b, read from 0 up so that it does not wrap; on the other side of zero a half goes up too, so one less.
  const half = (d: NumExpr, less: number): NumExpr => (d.kind === "const" ? k(Math.floor((d.value - less) / 2)) : bin(">>>", less ? bin("-", d, k(1)) : d, k(1)));
  const near = (p: NumExpr, d: NumExpr) => bin("/", bin("+", p, half(d, 0)), d, true);
  const far = (p: NumExpr, d: NumExpr) => minus(bin("/", bin("+", p, half(d, 1)), d, true));
  const plus = (d: NumExpr) => (is.above ? near(a, d) : pick(test(">=", a, k(0)), near(a, d), far(minus(a), d)));
  const less = (d: NumExpr) => (is.above ? far(a, d) : pick(test(">", a, k(0)), far(a, d), near(minus(a), d)));
  if (known !== undefined) return known > 0 ? plus(b) : less(minus(b));
  return pick(test(">=", b, k(0)), plus(b), less(minus(b)));
}

/**
 * n × num / den, rounded: the wholes of n / den times `num`, and what is left of it times `num` over `den` — which stays
 * small, so that nothing wraps while the answer is within a number. `above`: `n` is never below zero.
 */
export function ratioRounded(how: Rounding, n: NumExpr, { num, den }: Ratio, above: boolean, at: At, label: string): NumExpr {
  const bin = (op: "+" | "-" | "*" | "/" | "%", left: NumExpr, right: NumExpr): NumExpr => ({ kind: "binary", op, left: copy(left), right: copy(right), at, label });
  const by = (x: NumExpr) => (num === 1 ? x : bin("*", x, k(num)));
  if (den === 1) return by(n);
  const part = by(bin("%", n, k(den))), wholes = by(bin("/", n, k(den)));
  if (how === "trunc") return num === 1 ? bin("/", n, k(den)) : bin("+", wholes, bin("/", part, k(den)));
  const more = how === "ceil" ? den - 1 : how === "round" ? Math.floor(den / 2) : 0;
  // (What is below zero is lifted above it first, so that dividing rounds down there too, and taken down again after.)
  const lift = above && num > 0 ? 0 : Math.abs(num);
  if (!lift && num === 1 && how === "floor") return bin("/", n, k(den));
  const up = lift * den + more, rest = bin("/", up ? bin("+", part, k(up)) : part, k(den));
  return lift ? bin("-", bin("+", wholes, rest), k(lift)) : bin("+", wholes, rest);
}
