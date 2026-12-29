/**
 * Compiling off the main thread. TypeScript is nine megabytes of JavaScript, a program
 * check takes tens of milliseconds, and the script then *runs* — none of which belongs
 * on the main thread while the user types — so the compiler runs in a worker: a classic
 * worker built from a blob that `importScripts` TypeScript from the CDN, fetches the
 * standard library's declarations once from the plugin's `dist/`, and `import()`s this
 * plugin's own compiler module — by the `blob:` URL the editor's loader gave it
 * (`compiler/entry.ts`), or, for a copy compiled into the editor, the release's own
 * `dist/compiler.js` from the CDN (`workerModuleUrl`). Requests are numbered; a result for anything but the newest
 * request is dropped, so a burst of keystrokes settles on the last one.
 *
 * A script that never finishes (an endless loop outside `program()`) would hang the
 * worker, so a request that is not answered in `COMPILE_TIMEOUT_MS` terminates it and
 * rejects; the next request starts a fresh worker. A worker that cannot import the blob
 * module (a browser that keeps a window's blob URLs from its workers), or finds no compiler
 * in it (the plugin fetched as its one built bundle), is replaced by one that imports the
 * release's `dist/compiler.js`. If that fails too, or no worker can be
 * made at all, the request rejects with `CompilerUnavailable` and a later request tries
 * again: the script is never run on the main thread, where nothing could stop an endless
 * loop in it.
 */
import type { CompileResult, OwnCheck, ScriptFiles } from "./compiler/compiler";
import type { OwnBuildInput, OwnBuildOutcome } from "./compiler/backend/build";
import type { ScriptLibraries } from "./compiler/libraries";
import { ENTRY_URL } from "./compiler/entry";
import type { ScriptNames } from "./compiler/names";
import type { TestRunOptions } from "./compiler/testing";
import { DEFAULT_DIST } from "./monaco";
import { VERSION } from "./version";

/** The same TypeScript the compiler is written against; `lib/typescript.js` defines a global `ts`. */
export const TS_URL = "https://cdn.jsdelivr.net/npm/typescript@6.0.3/lib/typescript.js";

/** The standard library, concatenated by `bundle/build.mjs`, next to the Monaco build. */
export const libUrl = (dist: string = DEFAULT_DIST) => `${dist.replace(/\/+$/, "")}/lib.d.ts`;

/**
 * The compiler as one module, for the worker, when the plugin was not loaded through
 * `blob:` URLs: `dist/compiler.js` (`npm run build` bundles `compiler/entry.ts` into it)
 * at this release's own tag, so the worker runs the same compiler as the plugin. A
 * `monacoDist` override (development) serves it from the same directory as Monaco.
 */
export const compilerUrl = (dist: string = DEFAULT_DIST) =>
  dist === DEFAULT_DIST ? `https://cdn.jsdelivr.net/gh/scm-js/plugin-trigscript@v${VERSION}/dist/compiler.js` : `${dist.replace(/\/+$/, "")}/compiler.js`;

/**
 * What runs a script's tests beside the lifted game (`dist/gametest.js`, from `compiler/gameTestEntry.ts`), at this
 * release's own tag like the compiler: its text is handed to the engine's page (TrigScript 4, A2).
 */
export const gametestUrl = (dist: string = DEFAULT_DIST) =>
  dist === DEFAULT_DIST ? `https://cdn.jsdelivr.net/gh/scm-js/plugin-trigscript@v${VERSION}/dist/gametest.js` : `${dist.replace(/\/+$/, "")}/gametest.js`;

/** What Remastered is known to allow (`data/allowlist.json`, copied into `dist/` by the build), for Find EUD Error: fetched only then. */
export const allowlistUrl = (dist: string = DEFAULT_DIST) =>
  dist === DEFAULT_DIST ? `https://cdn.jsdelivr.net/gh/scm-js/plugin-trigscript@v${VERSION}/dist/allowlist.json` : `${dist.replace(/\/+$/, "")}/allowlist.json`;

/** The Ogg Vorbis encoder (`compiler/vorbis.ts`, `dist/vorbis.wasm`), at this release's own tag: fetched only by a build that has a long clip to put in the map. */
export const vorbisUrl = (dist: string = DEFAULT_DIST) =>
  dist === DEFAULT_DIST ? `https://cdn.jsdelivr.net/gh/scm-js/plugin-trigscript@v${VERSION}/dist/vorbis.wasm` : `${dist.replace(/\/+$/, "")}/vorbis.wasm`;

/**
 * What the worker is told to import. The editor's loader turns a fetched plugin into
 * `blob:` modules, and the compiler's own blob URL is the compiler the main thread would
 * run. A plugin compiled into the editor (a default) has no such URL — its module is a
 * chunk of the editor's bundle, which imports the editor's own chunks and cannot load
 * outside a page — so the worker fetches this release's compiler bundle instead.
 */
export const workerModuleUrl = (dist: string = DEFAULT_DIST) => (ENTRY_URL.startsWith("blob:") && !blobRefused ? ENTRY_URL : compilerUrl(dist));

export const COMPILE_TIMEOUT_MS = 15_000;
/** How long a check that said its errors first waits before it asks whether the map takes the programs: typing on, it is never asked. */
export const REFUSAL_PAUSE_MS = 400;
/** A build's compile makes the script's sounds too — a long song mixed and encoded — and gets longer. */
export const BUILD_TIMEOUT_MS = 60_000;

export interface CompileInput {
  files: ScriptFiles;
  names: ScriptNames;
  /** Run the script's tests after the compile: the world they start from, and which of them. */
  tests?: TestRunOptions;
  /** Encode the sounds the map is to get (a build): a check leaves an Ogg Vorbis one as its name (`compiler/vorbis.ts`). */
  sounds?: boolean;
  /** Ask whether TrigScript's own build takes the programs for this map (`CompileResult.ownRefusal`). */
  own?: OwnCheck;
  /**
   * Given the result as soon as the script is compiled and its tests have run, before it is asked whether the map takes the
   * programs: that takes as long again, and waits for a pause in the typing. What the compile resolves with is whole.
   */
  first?: (result: CompileResult) => void;
  /** Files that run as entries after `main.ts`, in order: what another plugin contributes to the build (`CompileOptions.entries`). */
  entries?: readonly string[];
  /** Other plugins' libraries the script may import, by id (`CompileOptions.libraries`). */
  libraries?: ScriptLibraries;
}

interface CompileRequest extends Omit<CompileInput, "first"> {
  id: number;
  /** Say the result first, then what of it changes once the map has been asked. */
  pause?: number;
  moduleUrl: string;
  libUrl: string;
  vorbisUrl?: string;
}

/** A map of our own built in the worker (`compiler/backend/build.ts`), off the main thread like a compile. */
interface BuildRequest {
  id: number;
  moduleUrl: string;
  libUrl: string;
  build: OwnBuildInput;
}

interface CompileResponse {
  id: number;
  result?: CompileResult | OwnBuildOutcome;
  /** The result is not whole yet: whether the map takes the programs comes after it, as `rest`. */
  more?: boolean;
  /** What of the result sent before is otherwise, now that the map has been asked. */
  rest?: Partial<CompileResult>;
  error?: string;
  /** The worker could not load its compiler at all: every later request would fail the same way. */
  fatal?: boolean;
}

export const WORKER_SOURCE = `
importScripts(${JSON.stringify(TS_URL)});
let loading = null;
let lib = null;
let newest = 0;
self.onmessage = async (e) => {
  const { id, moduleUrl, libUrl, vorbisUrl, files, names, tests, own, entries, libraries, build, pause } = e.data;
  if (!build) newest = id;
  try {
    if (!loading) loading = import(moduleUrl);
    let mod;
    try { mod = await loading; } catch (err) { loading = null; postMessage({ id, error: String((err && err.message) || err), fatal: true }); return; }
    // The plugin fetched as one bundle is a blob too, but one that exports the plugin and not the compiler.
    if (typeof mod.compileScript !== "function") { loading = null; postMessage({ id, error: "the module has no compiler in it", fatal: true }); return; }
    // A build of a map of our own: the compile's programs into the scenario's bytes, no TypeScript needed.
    if (build) {
      if (typeof mod.buildOwnMap !== "function") throw new Error("This compiler bundle cannot build a map of its own: update the plugin.");
      postMessage({ id, result: mod.buildOwnMap(build) });
      return;
    }
    if (lib === null) {
      const r = await fetch(libUrl);
      if (!r.ok) throw new Error("Could not load the standard library from " + libUrl + " (" + r.status + ").");
      lib = await r.text();
    }
    // A check names the script's clips and makes none of them; a build makes them, the long ones encoded below.
    const result = mod.compileScript(self.ts, files, names, { lib, tests, sounds: Boolean(vorbisUrl), own: pause === undefined ? own : false, entries, libraries });
    // A build's long clips encoded as Ogg Vorbis; a check's left as names, their samples not sent.
    if (typeof mod.finishSounds === "function") {
      const encoder = vorbisUrl && result.sounds.some((s) => s.vorbis) ? await mod.loadVorbis(vorbisUrl) : null;
      mod.finishSounds(result.sounds, encoder);
    }
    if (pause === undefined || !result.ok || !result.ir.length) { postMessage({ id, result }); return; }
    postMessage({ id, result, more: true });
    await new Promise((done) => setTimeout(done, pause));
    // (Typed on meanwhile: the newer check answers.)
    if (newest !== id) return;
    const whole = mod.withRefusal(result, files, own);
    postMessage({ id, rest: whole === result ? {} : { ownRefusal: whole.ownRefusal, diagnostics: whole.diagnostics, ok: whole.ok } });
  } catch (err) {
    postMessage({ id, error: String((err && err.message) || err) });
  }
};
`;

/** No worker could compile: not made, its scripts not loaded, or the compiler not imported by either address. */
export class CompilerUnavailable extends Error {
  constructor(reason: string) {
    super(`The compiler could not start (${reason}). It is tried again on the next check.`);
    this.name = "CompilerUnavailable";
  }
}

/** How long a failed start is remembered, so that typing does not start a worker per keystroke. */
export const UNAVAILABLE_RETRY_MS = 5_000;

let worker: Worker | null = null;
/** A worker could not import the blob module: workers import the release's bundle from here on. */
let blobRefused = false;
let unavailable: { reason: string; at: number } | null = null;
let seq = 0;
/** What is in flight: a compile, which a newer compile supersedes, or a build, which nothing does. */
const pending = new Map<number, { resolve: (r: CompileResult | OwnBuildOutcome) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>; build: boolean; first?: (r: CompileResult) => void; said?: CompileResult }>();

/** Whether a compile or a build is under way: a check asked for now would end the compile. */
export const compiling = (): boolean => pending.size > 0;

/**
 * The worker is a whole TypeScript instance (tens of MB of heap) and it is only busy while
 * the editor is checking as you type. It goes away this long after its last answer —
 * unless a `retainCompileWorker` lease is held, which the open editor does — and is
 * started again on the next request.
 */
export const WORKER_IDLE_MS = 30_000;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let leases = 0;

function busy() {
  if (idleTimer === null) return;
  clearTimeout(idleTimer);
  idleTimer = null;
}

function settle() {
  if (!worker || leases > 0 || pending.size > 0) return;
  busy();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!worker || leases > 0 || pending.size > 0) return;
    worker.terminate();
    worker = null;
  }, WORKER_IDLE_MS);
}

/** Keep the worker alive until the returned function is called (idempotent). */
export function retainCompileWorker(): () => void {
  leases++;
  busy();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    leases--;
    settle();
  };
}

/** Whether a compile worker exists right now. */
export function compileWorkerAlive(): boolean {
  return worker !== null;
}

function rejectAll(reason: string) {
  for (const [id, p] of pending) {
    pending.delete(id);
    clearTimeout(p.timer);
    p.reject(new Error(reason));
  }
}

/** Rejected with, inside this module only: the worker is gone, and the request is sent again by the other address. */
const RETRY = "retry by the bundle";

function breakWorker(reason: string) {
  worker?.terminate();
  worker = null;
  if (ENTRY_URL.startsWith("blob:") && !blobRefused) {
    blobRefused = true;
    rejectAll(RETRY);
    return;
  }
  unavailable = { reason, at: Date.now() };
  for (const [id, p] of pending) {
    pending.delete(id);
    clearTimeout(p.timer);
    p.reject(new CompilerUnavailable(reason));
  }
}

/** The script ran too long: drop this worker (the next request starts another) and say so. */
function timeOut(id: number, ms: number) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  worker?.terminate();
  worker = null;
  rejectAll("The compile was stopped.");
  p.reject(new Error(p.said ? `Whether the map takes the programs was not found out in ${ms / 1000} seconds.` : p.build ? `The build did not finish in ${ms / 1000} seconds.` : `The script did not finish in ${ms / 1000} seconds. Is there an endless loop outside program()?`));
}

/** The worker, started if there is none. Throws `CompilerUnavailable` when one cannot be made, or could not a moment ago. */
function getWorker(): Worker {
  if (unavailable) {
    if (Date.now() - unavailable.at < UNAVAILABLE_RETRY_MS) throw new CompilerUnavailable(unavailable.reason);
    unavailable = null;
  }
  busy();
  if (worker) return worker;
  try {
    if (typeof Worker === "undefined") throw new Error("this browser has no workers");
    worker = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" })));
  } catch (err) {
    unavailable = { reason: (err as Error).message, at: Date.now() };
    throw new CompilerUnavailable(unavailable.reason);
  }
  worker.onmessage = (e: MessageEvent<CompileResponse>) => {
    const data = e.data;
    if (data.fatal) { breakWorker(`${data.error ?? "the compiler module did not load"}`); return; }
    const p = pending.get(data.id);
    if (!p) return;
    clearTimeout(p.timer);
    if (data.more && data.result) {
      p.said = data.result as CompileResult;
      p.timer = setTimeout(() => timeOut(data.id, COMPILE_TIMEOUT_MS), COMPILE_TIMEOUT_MS);
      p.first?.(p.said);
      return;
    }
    pending.delete(data.id);
    if (data.rest && p.said) p.resolve({ ...p.said, ...data.rest });
    else if (data.result) p.resolve(data.result);
    else p.reject(new Error(data.error ?? "Compile failed."));
    settle();
  };
  worker.onerror = (e) => breakWorker(e.message || "the worker's scripts did not load");
  return worker;
}

export class CompileSuperseded extends Error {
  constructor() {
    super("A newer compile replaced this one.");
    this.name = "CompileSuperseded";
  }
}

/** Compile in the background. Rejects with `CompileSuperseded` when a newer request arrived first. */
export function compileInBackground(input: CompileInput, dist: string = DEFAULT_DIST): Promise<CompileResult> {
  let w: Worker;
  try { w = getWorker(); } catch (err) { return Promise.reject(err as Error); }
  const id = ++seq;
  // Any compile still in flight is stale now (a build is not: it answers whatever is typed meanwhile).
  for (const [old, p] of pending) {
    if (p.build) continue;
    pending.delete(old);
    clearTimeout(p.timer);
    p.reject(new CompileSuperseded());
  }
  return new Promise<CompileResult>((resolve, reject) => {
    const ms = input.sounds ? BUILD_TIMEOUT_MS : COMPILE_TIMEOUT_MS;
    pending.set(id, { resolve: (r) => resolve(r as CompileResult), reject, timer: setTimeout(() => timeOut(id, ms), ms), build: false, ...(input.first ? { first: input.first } : {}) });
    const req: CompileRequest = { id, moduleUrl: workerModuleUrl(dist), libUrl: libUrl(dist), files: input.files, names: input.names, ...(input.tests ? { tests: input.tests } : {}), ...(input.sounds ? { vorbisUrl: vorbisUrl(dist) } : {}), ...(input.own ? { own: input.own } : {}), ...(input.first ? { pause: REFUSAL_PAUSE_MS } : {}), ...(input.entries ? { entries: input.entries } : {}), ...(input.libraries ? { libraries: input.libraries } : {}) };
    w.postMessage(req);
  }).catch((err: Error) => {
    if (err.message === RETRY) return compileInBackground(input, dist);
    throw err;
  });
}

/**
 * Build a map of our own in the background (`compiler/backend/build.ts`): the compile's programs laid out into the
 * scenario's bytes, which the plugin's build step hands the editor. Not superseded by a compile, and supersedes none.
 */
export function buildInBackground(input: OwnBuildInput, dist: string = DEFAULT_DIST): Promise<OwnBuildOutcome> {
  let w: Worker;
  try { w = getWorker(); } catch (err) { return Promise.reject(err as Error); }
  const id = ++seq;
  return new Promise<OwnBuildOutcome>((resolve, reject) => {
    const ms = BUILD_TIMEOUT_MS;
    pending.set(id, { resolve: (r) => resolve(r as OwnBuildOutcome), reject, timer: setTimeout(() => timeOut(id, ms), ms), build: true });
    const req: BuildRequest = { id, moduleUrl: workerModuleUrl(dist), libUrl: libUrl(dist), build: input };
    w.postMessage(req);
  }).catch((err: Error) => {
    if (err.message === RETRY) return buildInBackground(input, dist);
    throw err;
  });
}
