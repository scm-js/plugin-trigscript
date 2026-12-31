/**
 * What a function handed to another changes of a list's rows that are lists of numbers: made each time the program comes to it, and not once as the script is built.
 */
import { describe, expect, it } from "vitest";
import { three } from "./allThree";

async function prints(src: string, want: string[]): Promise<void> {
  expect(await three(src)).toEqual({ js: want, sim: want, map: want, faults: [] });
}

describe("a change made by a function that is handed to another", () => {
  const top = "const each = (l: number[][], g: (r: number[]) => void) => { for (const r of l) g(r); }; const by = (l: number[][], g: (r: number[]) => void) => { l.forEach((r) => { g(r); }); }; const on = (r: number[], g: (r: number[]) => void) => { g(r); };";
  const of = (body: string): string => `${top} program(() => { let k = 0; const P: number[][] = [[7, 2], [1, 7]]; ${body} print(P.map((r) => r.join()).join(";")); });`;
  it.each([
    ["is not made under an if that is false", "if (k > 0) each(P, (r) => { r[1] += 3; });", "7,2;1,7"],
    ["is made in each turn of a loop", "for (let i = 0; i < 2; i++) each(P, (r) => { r[1] += 3; });", "7,8;1,13"],
    ["the same by forEach()", "for (let i = 0; i < 2; i++) by(P, (r) => { r[1] += 3; });", "7,8;1,13"],
    ["and of one row", "if (k > 0) on(P[0], (r) => { r[1] += 3; }); for (let i = 0; i < 2; i++) on(P[1], (r) => { r[1] += 3; });", "7,2;1,13"],
    ["and where the row grows", "for (let i = 0; i < 2; i++) each(P, (r) => { r.push(4); });", "7,2,4,4;1,7,4,4"],
  ])("%s", (_name, body, want) => prints(of(body), [want]));
  it("and of a list of its own", () => prints(`${top} program(() => { let k = 0; const l = [7, 2]; if (k > 0) on(l, (r) => { r[1] += 3; }); for (let i = 0; i < 2; i++) on(l, (r) => { r.push(4); }); print(l.join()); });`, ["7,2,4,4"]));
});
