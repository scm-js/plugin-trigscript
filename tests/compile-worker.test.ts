/**
 * The compile worker's starts. A worker that cannot import the blob module is replaced by
 * one that imports the release's bundle; when that fails too the request rejects with
 * `CompilerUnavailable`, a later request starts over — and nothing is ever compiled on
 * the calling thread, where an endless loop in a script could not be stopped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Request { id: number; moduleUrl: string }

/** Stands in for `Worker`: every instance is kept, and answers a request as `answer` says. */
class FakeWorker {
  static made: FakeWorker[] = [];
  static answer: (req: Request) => object = () => ({});
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  seen: Request[] = [];
  terminated = false;
  constructor() { FakeWorker.made.push(this); }
  postMessage(req: Request) {
    this.seen.push(req);
    queueMicrotask(() => { if (!this.terminated) this.onmessage?.({ data: { id: req.id, ...FakeWorker.answer(req) } }); });
  }
  terminate() { this.terminated = true; }
}

const INPUT = { files: { "main.ts": "" }, names: {} as never };
const RESULT = { diagnostics: [] };

async function load(entryUrl: string) {
  vi.resetModules();
  vi.doMock("../compiler/entry", () => ({ ENTRY_URL: entryUrl }));
  return import("../compile");
}

beforeEach(() => {
  FakeWorker.made = [];
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("../compiler/entry");
  vi.useRealTimers();
});

describe("the compile worker", () => {
  it("imports the blob module the loader made", async () => {
    const { compileInBackground } = await load("blob:editor/compiler");
    FakeWorker.answer = () => ({ result: RESULT });
    await expect(compileInBackground(INPUT)).resolves.toBe(RESULT);
    expect(FakeWorker.made.map((w) => w.seen.map((r) => r.moduleUrl))).toEqual([["blob:editor/compiler"]]);
  });

  it("starts another worker on the release's bundle when the blob is refused", async () => {
    const { compileInBackground, compilerUrl } = await load("blob:editor/compiler");
    FakeWorker.answer = (req) => (req.moduleUrl.startsWith("blob:") ? { error: "Failed to fetch dynamically imported module", fatal: true } : { result: RESULT });
    await expect(compileInBackground(INPUT)).resolves.toBe(RESULT);
    expect(FakeWorker.made.length).toBe(2);
    expect(FakeWorker.made[0].terminated).toBe(true);
    expect(FakeWorker.made[1].seen[0].moduleUrl).toBe(compilerUrl());
    // …and stays on it.
    await compileInBackground(INPUT);
    expect(FakeWorker.made.length).toBe(2);
    expect(FakeWorker.made[1].seen[1].moduleUrl).toBe(compilerUrl());
  });

  it("rejects when neither address loads, and tries again later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { compileInBackground, CompilerUnavailable, UNAVAILABLE_RETRY_MS } = await load("blob:editor/compiler");
    FakeWorker.answer = () => ({ error: "no network", fatal: true });
    await expect(compileInBackground(INPUT)).rejects.toBeInstanceOf(CompilerUnavailable);
    expect(FakeWorker.made.length).toBe(2);
    // A keystroke straight after starts nothing.
    await expect(compileInBackground(INPUT)).rejects.toThrow(/no network/);
    expect(FakeWorker.made.length).toBe(2);
    vi.setSystemTime(Date.now() + UNAVAILABLE_RETRY_MS + 1);
    FakeWorker.answer = () => ({ result: RESULT });
    await expect(compileInBackground(INPUT)).resolves.toBe(RESULT);
    expect(FakeWorker.made.length).toBe(3);
  });

  it("rejects where there are no workers, instead of compiling here", async () => {
    vi.stubGlobal("Worker", undefined);
    const { compileInBackground, CompilerUnavailable } = await load("https://editor/assets/chunk.js");
    await expect(compileInBackground(INPUT)).rejects.toBeInstanceOf(CompilerUnavailable);
  });

  it("rejects when a worker's own scripts do not load", async () => {
    const { compileInBackground, CompilerUnavailable } = await load("https://editor/assets/chunk.js");
    FakeWorker.answer = () => ({ result: RESULT });
    const asked = compileInBackground(INPUT);
    FakeWorker.made[0].onerror?.({ message: "importScripts failed" });
    await expect(asked).rejects.toBeInstanceOf(CompilerUnavailable);
  });

  it("says so from inside the worker when the module it imported has no compiler in it (the plugin's one built bundle)", async () => {
    const { WORKER_SOURCE } = await load("blob:editor/plugin");
    const posted: { fatal?: boolean; error?: string; result?: unknown }[] = [];
    const self: { ts: object; onmessage: ((e: { data: object }) => Promise<void>) | null } = { ts: {}, onmessage: null };
    // A function made here cannot `import()`, so the worker's import goes through this module's.
    const source = WORKER_SOURCE.replace(/^importScripts\(.*\);$/m, "").replace("import(moduleUrl)", "load(moduleUrl)");
    expect(source).toContain("load(moduleUrl)");
    new Function("self", "postMessage", "fetch", "load", source)(self, (m: object) => posted.push(m), async () => ({ ok: true, text: async () => "" }), (url: string) => import(/* @vite-ignore */ url));
    const ask = (moduleUrl: string) => self.onmessage!({ data: { id: 1, moduleUrl, libUrl: "lib", files: {}, names: {} } });
    await ask("data:text/javascript,export default function activate() {}");
    expect(posted.at(-1)).toMatchObject({ fatal: true, error: "the module has no compiler in it" });
    // …and the next address is imported afresh, not the one remembered.
    await ask("data:text/javascript,export const compileScript = () => 'compiled'");
    expect(posted.at(-1)).toEqual({ id: 1, result: "compiled" });
  });
});

describe("the worker's own source", () => {
  it("hands the compiler what a request carries, the libraries among it", async () => {
    vi.resetModules();
    const { WORKER_SOURCE } = await import("../compile");
    const seen: unknown[] = [];
    const posted: unknown[] = [];
    // The compiler the worker imports (a dynamic import, which a Function here cannot make): it keeps the options it was called with.
    const mod = { compileScript: (_ts: unknown, _files: unknown, _names: unknown, options: unknown) => { seen.push(options); return { sounds: [] }; } };
    expect(WORKER_SOURCE).toContain("import(moduleUrl)");
    const self: { ts: unknown; onmessage?: (e: { data: unknown }) => Promise<void> } = { ts: {} };
    const run = new Function("self", "importScripts", "postMessage", "fetch", "__import", WORKER_SOURCE.replace("import(moduleUrl)", "__import(moduleUrl)"));
    run(self, () => {}, (m: unknown) => posted.push(m), async () => ({ ok: true, text: async () => "lib" }), async () => mod);
    const libraries = { stamps: { "say.ts": "export const a = 1;" } };
    await self.onmessage!({ data: { id: 1, moduleUrl: "compiler.js", libUrl: "lib.d.ts", files: { "main.ts": "" }, names: {}, entries: ["x.ts"], libraries } });
    expect(posted).toEqual([{ id: 1, result: { sounds: [] } }]);
    expect(seen).toEqual([{ lib: "lib", tests: undefined, sounds: false, own: undefined, entries: ["x.ts"], libraries }]);
  });
});

describe("a check that says its errors first", () => {
  const worker = async (result: object, whole: (r: object) => object = (r) => r) => {
    vi.resetModules();
    const { WORKER_SOURCE } = await import("../compile");
    const posted: { id: number; result?: unknown; more?: boolean; rest?: unknown }[] = [], asked: unknown[] = [];
    const mod = { compileScript: (_ts: unknown, _f: unknown, _n: unknown, o: { own: unknown }) => { asked.push(o.own); return result; }, withRefusal: (r: object, _f: unknown, own: unknown) => { asked.push(own); return whole(r); } };
    const self: { ts: unknown; onmessage?: (e: { data: unknown }) => Promise<void> } = { ts: {} };
    new Function("self", "importScripts", "postMessage", "fetch", "__import", WORKER_SOURCE.replace("import(moduleUrl)", "__import(moduleUrl)"))(self, () => {}, (m: never) => posted.push(m), async () => ({ ok: true, text: async () => "lib" }), async () => mod);
    const send = (id: number, more: object = {}) => self.onmessage!({ data: { id, moduleUrl: "c.js", libUrl: "l", files: {}, names: {}, own: "map", pause: 5, ...more } });
    return { posted, asked, send };
  };
  const RIGHT = { ok: true, ir: [{}], sounds: [] };

  it("asks the map after a pause, and sends what is otherwise then", async () => {
    const w = await worker(RIGHT, (r) => ({ ...r, ok: false, diagnostics: ["no"], ownRefusal: "why" }));
    await w.send(1);
    expect(w.posted).toEqual([{ id: 1, result: RIGHT, more: true }, { id: 1, rest: { ok: false, diagnostics: ["no"], ownRefusal: "why" } }]);
    expect(w.asked).toEqual([false, "map"]);
    const fine = await worker(RIGHT);
    await fine.send(1);
    expect(fine.posted.at(-1)).toEqual({ id: 1, rest: {} });
  });

  it("with the compiler itself: the tests' answers first, then the line no map can be built with", async () => {
    vi.resetModules();
    vi.doUnmock("../compiler/entry");
    const [{ WORKER_SOURCE }, real, { defaultScriptNames }, { defaultLib }, ts] = [await import("../compile"), await import("../compiler/compiler"), await import("../compiler/names"), await import("../bundle/lib.mjs"), (await import("typescript")).default];
    const posted: { result?: import("../compiler/compiler").CompileResult; rest?: Partial<import("../compiler/compiler").CompileResult> }[] = [];
    const self: { ts: unknown; onmessage?: (e: { data: unknown }) => Promise<void> } = { ts };
    new Function("self", "importScripts", "postMessage", "fetch", "__import", WORKER_SOURCE.replace("import(moduleUrl)", "__import(moduleUrl)"))(self, () => {}, (m: never) => posted.push(m), async () => ({ ok: true, text: async () => defaultLib() }), async () => real);
    const files = { "main.ts": `import { test, expect, program, displayText, print, P9 } from "trigscript";\nprogram(() => { displayText("a"); print("x", { to: P9 }); });\ntest("a", (sim) => { sim.frames(3); expect(sim).toHavePrinted("a"); });` };
    await self.onmessage!({ data: { id: 1, moduleUrl: "c", libUrl: "l", files, names: defaultScriptNames(), tests: {}, pause: 1 } });
    expect([posted.length, posted[0].result?.ok, posted[0].result?.tests?.results.map((t) => t.status)]).toEqual([2, true, ["passed"]]);
    expect(posted[1].rest).toMatchObject({ ok: false, diagnostics: [{ file: "main.ts", line: 2, message: expect.stringMatching(/^print\(\) shows a text to one of P1 to P8/) }] });
  });

  it("does not ask when a newer check came in the pause, when there are errors or no programs, or when nobody waits for the first answer", async () => {
    const w = await worker(RIGHT);
    await Promise.all([w.send(1), w.send(2)]);
    expect(w.posted.filter((p) => p.rest)).toEqual([{ id: 2, rest: {} }]);
    expect(w.asked).toEqual([false, false, "map"]);
    // (A build in between is no newer check.)
    const b = await worker(RIGHT);
    await Promise.all([b.send(1), b.send(2, { build: {} })]);
    expect(b.posted.at(-1)).toEqual({ id: 1, rest: {} });
    for (const r of [{ ...RIGHT, ok: false }, { ...RIGHT, ir: [] }]) {
      const e = await worker(r);
      await e.send(1);
      expect(e.posted).toEqual([{ id: 1, result: r }]);
    }
    const whole = await worker(RIGHT);
    await whole.send(1, { pause: undefined });
    expect([whole.posted, whole.asked]).toEqual([[{ id: 1, result: RIGHT }], ["map"]]);
  });

  it("hands the first answer on at once, and resolves with the whole one; superseded in between, it rejects", async () => {
    const { compileInBackground, CompileSuperseded, compiling } = await load("blob:editor/compiler");
    FakeWorker.answer = () => ({ result: { ok: true, ir: [1] }, more: true });
    const first: unknown[] = [];
    const asked = compileInBackground({ ...INPUT, first: (r) => first.push(r) });
    await Promise.resolve(); await Promise.resolve();
    expect(first).toEqual([{ ok: true, ir: [1] }]);
    expect(compiling()).toBe(true);
    const w = FakeWorker.made[0];
    expect((w.seen[0] as { pause?: number; first?: unknown }).pause).toBeGreaterThan(0);
    expect("first" in w.seen[0]).toBe(false);
    w.onmessage!({ data: { id: w.seen[0].id, rest: { ok: false, ownRefusal: "why" } } });
    await expect(asked).resolves.toEqual({ ok: false, ir: [1], ownRefusal: "why" });
    expect(compiling()).toBe(false);
    const old = compileInBackground({ ...INPUT, first: () => {} });
    await Promise.resolve(); await Promise.resolve();
    FakeWorker.answer = () => ({ result: RESULT });
    const next = compileInBackground(INPUT);
    await expect(old).rejects.toBeInstanceOf(CompileSuperseded);
    await expect(next).resolves.toBe(RESULT);
  });

  it("takes too long over the map: said as that, not as an endless loop of the script's", async () => {
    vi.useFakeTimers();
    const { compileInBackground, COMPILE_TIMEOUT_MS } = await load("blob:editor/compiler");
    FakeWorker.answer = () => ({ result: { ok: true, ir: [1] }, more: true });
    const asked = compileInBackground({ ...INPUT, first: () => {} });
    const said = expect(asked).rejects.toThrow(/^Whether the map takes the programs was not found out in 15 seconds/);
    await vi.advanceTimersByTimeAsync(COMPILE_TIMEOUT_MS + 1);
    await said;
    expect(FakeWorker.made[0].terminated).toBe(true);
  });
});
