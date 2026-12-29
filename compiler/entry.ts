/**
 * The module the compile worker imports. The editor's plugin loader turns every file of
 * this plugin into a `blob:` module on the main thread; a worker of the same origin can
 * import that URL too, and this module's `import.meta.url` *is* its blob URL — so the
 * main thread hands it over and the worker `import()`s the same compiler the main thread
 * would run, with the TypeScript namespace it loaded from the CDN passed in. When the
 * editor has compiled the plugin in instead (a default), this URL is a chunk of the
 * editor's bundle, no use to a worker, and `compile.ts` sends the worker to the same
 * module bundled on its own as `dist/compiler.js`.
 */
export { compileScript } from "./compiler";
/** The worker asks with this, a while after a check's errors have gone out, whether the map takes the programs. */
export { withRefusal } from "./compiler";
/** The worker encodes a build's Ogg Vorbis sounds with these (`vorbis.ts`). */
export { finishSounds, loadVorbis } from "./vorbis";
/** The worker builds a map of our own with this (`backend/build.ts`): the programs into the scenario, no eudplib. */
export { buildOwnMap } from "./backend/build";

/** Where this module was loaded from — what the worker is told to import. */
export const ENTRY_URL: string = import.meta.url;
