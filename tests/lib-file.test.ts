/**
 * `dist/lib.d.ts` is what the compile worker checks a script against; every other test builds the text from
 * `node_modules` (`bundle/lib.mjs`). When only the committed file is old, the editor refuses methods the tests pass.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { defaultLib } from "../bundle/lib.mjs";

it("dist/lib.d.ts is what bundle/lib.mjs writes (else: npm run bundle, commit dist/, and a new Monaco tag)", () => {
  // Compared as one boolean: a diff of half a megabyte helps nobody.
  expect(readFileSync(new URL("../dist/lib.d.ts", import.meta.url), "utf8") === defaultLib()).toBe(true);
});
