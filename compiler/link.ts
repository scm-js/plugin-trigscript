/**
 * Running the compiled script: every file was emitted as a CommonJS module, and this
 * links them with a `require` of its own — relative paths resolve against the files in
 * the map, `"trigscript"` resolves to the library the run was given, anything else is
 * an error. The library's names are also in scope as globals, so a script can use
 * `trigger` and `units` without importing them.
 *
 * An error the script throws is reported at the line that threw: the emitted JavaScript
 * carries a source map, and the stack frame of the module's `//# sourceURL` maps back
 * through it. Nothing here depends on TypeScript or the DOM.
 */

export interface RunError {
  message: string;
  /** The script file and 1-based position, when the stack could be read. */
  file?: string;
  line?: number;
  column?: number;
}

export interface LinkedFile {
  /** The emitted JavaScript. */
  js: string;
  /** Its source map (JSON), when emitted. */
  map?: string;
}

/** `./bases` from `ai/main.ts` → `ai/bases`; `../x` climbs; a bare name is left alone. */
export function resolvePath(from: string, spec: string): string {
  const base = from.split("/").slice(0, -1);
  for (const part of spec.split("/")) {
    if (part === "." || part === "") continue;
    if (part === "..") base.pop();
    else base.push(part);
  }
  return base.join("/");
}

/** The file a specifier names among `files`: exact, `.ts`, `.js` → `.ts`, `/index.ts`. Null when none. */
export function resolveModule(files: ReadonlySet<string>, from: string, spec: string): string | null {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return null;
  const path = resolvePath(from, spec);
  for (const candidate of [path, `${path}.ts`, `${path}.tsx`, path.replace(/\.js$/, ".ts"), path.replace(/\.js$/, ".tsx"), `${path}/index.ts`, `${path}/index.tsx`]) if (files.has(candidate)) return candidate;
  return null;
}

const SOURCE_URL_PREFIX = "trigscript://";
/** Lines above a file's first where it runs: V8 wraps a Function body as `function anonymous(…\n) {\n<body>`, and the body opens a function. */
const LINES_ABOVE = 3;

/** Where the standard library's modules sit among a script's files: "trigscript/fog" is `__trigscript__/fog.ts` (`stdlib.ts`). */
export const STDLIB_DIR = "__trigscript__";
/** A module of the standard library among the script's files: its extension is `.tsx` when it has JSX in it (`stdlib.ts#STDLIB_EXT`). */
export const stdlibFile = (name: string, ext: ".ts" | ".tsx" = ".ts") => `${STDLIB_DIR}/${name}${ext}`;

/** Where another plugin's libraries sit among a script's files: "stamps/patrol" is `__libraries__/stamps/patrol.ts` (`libraries.ts`). */
export const LIBRARY_DIR = "__libraries__";
/** The module a library's file is imported as (`trigscript/timers`); undefined for a file of the script's. */
export const moduleOfFile = (path: string): string | undefined => {
  const dir = path.startsWith(`${STDLIB_DIR}/`) ? STDLIB_DIR : path.startsWith(`${LIBRARY_DIR}/`) ? LIBRARY_DIR : undefined;
  return dir && `${dir === STDLIB_DIR ? "trigscript/" : ""}${path.slice(dir.length + 1).replace(/(?:\/index)?\.tsx?$/, "")}`;
};

/** The file a bare specifier ("stamps/patrol", "stamps") names among a library's files: `.ts`, `.tsx`, `/index.ts(x)`. Null when none. */
export function libraryModule(files: ReadonlySet<string>, spec: string): string | null {
  if (spec.startsWith(".") || spec.startsWith("/")) return null;
  const path = `${LIBRARY_DIR}/${spec}`;
  for (const candidate of [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`]) if (files.has(candidate)) return candidate;
  return null;
}

/**
 * Run the entry module with the library in scope. Resolves to null when the script ran
 * to the end, else to the error it threw, located when possible.
 */
export function runModules(files: ReadonlyMap<string, LinkedFile>, entry: string, library: Record<string, unknown>, moduleName: string, options: { ran?: Set<string>; imported?: readonly string[]; then?: readonly string[]; media?: (path: string) => unknown } = {}): RunError | null {
  const names = new Set(files.keys());
  const cache = new Map<string, { exports: Record<string, unknown> }>();
  // `imported`: names the module has and the globals do not — a script may well have a `test` of its own.
  const globals = Object.keys(library).filter((k) => !options.imported?.includes(k));
  const load = (file: string): Record<string, unknown> => {
    const hit = cache.get(file);
    if (hit) return hit.exports;
    const linked = files.get(file)!;
    const module = { exports: {} as Record<string, unknown> };
    cache.set(file, module);
    options.ran?.add(file);
    const require = (spec: string): unknown => {
      if (spec === moduleName) return library;
      // The standard library: a module of TrigScript that ships with the compiler, among the files when imported.
      if (spec.startsWith(`${moduleName}/`)) {
        const name = spec.slice(moduleName.length + 1);
        for (const ext of [".ts", ".tsx"] as const) if (names.has(stdlibFile(name, ext))) return load(stdlibFile(name, ext));
      }
      // A video, an image or a sound (`media.ts`): the value its file gives, by the path the import names.
      const asMedia = spec.startsWith(".") && options.media ? options.media(resolvePath(file, spec)) : undefined;
      if (asMedia !== undefined) return { __esModule: true, default: asMedia };
      // Another plugin's library ("stamps/patrol"): among the files when imported, as the standard library is.
      const ofLibrary = libraryModule(names, spec);
      if (ofLibrary) return load(ofLibrary);
      const target = resolveModule(names, file, spec);
      if (!target) {
        throw new Error(spec.startsWith(".")
          ? `Cannot find "${spec}" from ${file}: the script's files are ${[...names].join(", ")}.`
          : `Cannot import "${spec}": a script imports its own files (./name), "${moduleName}", the standard library ("${moduleName}/fog") and the libraries other plugins provide ("name/module").`);
      }
      return load(target);
    };
    // In a function of its own: a name the file declares (`let score = …`) may be one the library has. The sourceURL names the frame for the stack.
    const body = `${/^\s*["']use strict["']/.test(linked.js) ? '"use strict";' : ""}(() => {\n${linked.js}\n})();\n//# sourceURL=${SOURCE_URL_PREFIX}${file}`;
    const fn = new Function("exports", "require", "module", "__filename", ...globals, body) as (...args: unknown[]) => void;
    fn(module.exports, require, module, file, ...globals.map((g) => library[g]));
    return module.exports;
  };
  try {
    load(entry);
    // `then`: files nothing imports and that run all the same, after the entry — the test files.
    for (const file of options.then ?? []) load(file);
    return null;
  } catch (err) {
    return locate(err, files);
  }
}

/**
 * Where in the script the code calling this is now: the innermost line of a file of the script on the stack. Called
 * every frame of a debugged test (A5), so on V8 it reads the stack as call sites rather than text: Node with source
 * maps on formats every frame's path, which cost a debugged run more than the game did.
 */
const placed = new WeakMap<LinkedFile, Map<number, { file: string; line: number; column: number }>>();

export function here(files: ReadonlyMap<string, LinkedFile>): { file: string; line: number; column: number } | null {
  type Site = { getFileName(): string | null; getScriptNameOrSourceURL?(): string | null; getLineNumber(): number | null; getColumnNumber(): number | null };
  const E = Error as unknown as { prepareStackTrace?: unknown; captureStackTrace?: (o: object) => void };
  if (typeof E.captureStackTrace === "function") {
    const was = E.prepareStackTrace;
    const holder: { stack?: unknown } = {};
    try {
      E.prepareStackTrace = (_e: unknown, sites: Site[]) => sites;
      E.captureStackTrace(holder);
      const sites = holder.stack;
      if (Array.isArray(sites)) {
        for (const site of sites as Site[]) {
          // (A Function's body is named by its sourceURL, which only this says.)
          const name = site.getScriptNameOrSourceURL?.() ?? site.getFileName();
          if (!name || !name.startsWith(SOURCE_URL_PREFIX)) continue;
          const file = name.slice(SOURCE_URL_PREFIX.length), linked = files.get(file);
          if (!linked) continue;
          const line = (site.getLineNumber() ?? 1) - LINES_ABOVE, column = site.getColumnNumber() ?? 1;
          let seen = placed.get(linked);
          if (!seen) { seen = new Map(); placed.set(linked, seen); }
          const key = line * 65536 + column;
          let out = seen.get(key);
          if (!out) {
            const original = linked.map ? mapPosition(linked.map, line, column) : null;
            out = original ? { file, line: original.line, column: original.column } : { file, line: Math.max(1, line), column };
            seen.set(key, out);
          }
          return out;
        }
        return null;
      }
    } catch { /* the text below */ } finally { E.prepareStackTrace = was; }
  }
  const at = locate(new Error(), files);
  return at.file ? { file: at.file, line: at.line ?? 1, column: at.column ?? 1 } : null;
}

/** The error's message and, from its stack, where in the script it happened. */
export function locate(err: unknown, files: ReadonlyMap<string, LinkedFile>): RunError {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack ?? "" : "";
  for (const m of stack.matchAll(/trigscript:\/\/([^\s:)]+):(\d+):(\d+)/g)) {
    const file = m[1];
    const linked = files.get(file);
    if (!linked) continue;
    const line = Number(m[2]) - LINES_ABOVE;
    const column = Number(m[3]);
    const original = linked.map ? mapPosition(linked.map, line, column) : null;
    return original ? { message, file, line: original.line, column: original.column } : { message, file, line: Math.max(1, line), column };
  }
  return { message };
}

/* ── Source maps ── */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeVlq(s: string, at: { i: number }): number {
  let result = 0;
  let shift = 0;
  for (;;) {
    const digit = B64.indexOf(s[at.i++]);
    if (digit < 0) throw new Error("bad VLQ");
    result += (digit & 31) << shift;
    shift += 5;
    if ((digit & 32) === 0) break;
  }
  const negative = result & 1;
  result >>= 1;
  return negative ? -result : result;
}

/** The original 1-based position for a generated one (the nearest segment on that line at or before the column). */
export function mapPosition(mapJson: string, line: number, column: number): { line: number; column: number } | null {
  let mappings: string;
  try { mappings = (JSON.parse(mapJson) as { mappings: string }).mappings; } catch { return null; }
  const lines = mappings.split(";");
  if (line < 1 || line > lines.length) return null;
  // Original line/column are relative across the whole file; replay the lines before ours.
  let origLine = 0;
  let origCol = 0;
  let best: { line: number; column: number } | null = null;
  try {
    for (let l = 0; l < line; l++) {
      let genCol = 0;
      for (const seg of lines[l].split(",")) {
        if (!seg) continue;
        const at = { i: 0 };
        genCol += decodeVlq(seg, at);
        if (at.i >= seg.length) continue;
        decodeVlq(seg, at); // source index
        origLine += decodeVlq(seg, at);
        origCol += decodeVlq(seg, at);
        if (l === line - 1 && genCol + 1 <= column) best = { line: origLine + 1, column: origCol + 1 };
        if (l === line - 1 && best === null) best = { line: origLine + 1, column: origCol + 1 };
      }
    }
  } catch {
    return null;
  }
  return best;
}
