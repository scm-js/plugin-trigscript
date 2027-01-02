/**
 * Texts made while the map is played, away from the chat area: the objectives, a leaderboard's label, a transmission, a
 * unit type's name and the centre of the screen. Each script is run three ways that have to agree: what is written
 * here, the simulator, and the built map walked from its bytes (`tests/ownWalk.ts`). The game reads the objectives, the
 * labels and the names again whenever it draws them, so those are looked up again at the end of the walk too.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { compileScript } from "../compiler/compiler";
import { defaultScriptNames } from "../compiler/names";
import { simulatePrograms } from "../compiler/simulateIr";
import { buildOwnMap, isRefused } from "../compiler/backend/build";
import { CENTRE_LINE } from "../compiler/backend/emit";
import { defaultLib } from "../bundle/lib.mjs";
import { scenario } from "./ownScenario";
import { walkBuiltMap } from "./ownWalk";
import { OWN } from "./randomRun";

const LIB = defaultLib(), NAMES = defaultScriptNames();
/** The game's own table of which string names a unit type: a word each. */
const UNIT_NAMES = 0x660260;
const OBJECTIVES = 12, TRANSMISSION = 7, KILLS_BOARD = 20;

function played(body: string, frames = 3, before = "") {
  const source = `${before}\nprogram(${body.includes("await") ? "async " : ""}() => {\n${body}\n});`;
  const r = compileScript(ts, { "main.ts": source }, NAMES, { lib: LIB, own: OWN });
  expect(r.diagnostics.map((d) => d.message)).toEqual([]);
  expect(r.ownRefusal).toBeUndefined();
  const sim = simulatePrograms(r.ir, frames, { strings: r.strings });
  const b = buildOwnMap({ chk: scenario(), compiled: r });
  if (isRefused(b)) throw new Error(b.refused);
  const texts: { type: number; text: string; index: number }[] = [], centre: string[] = [];
  let raised = false;
  const line = (read: (a: number) => number) => {
    const out: number[] = [];
    for (let a = CENTRE_LINE; ; a++) { const c = (read(a - (a & 3)) >>> (8 * (a & 3))) & 0xff; if (!c || out.length > 300) break; out.push(c); }
    return new TextDecoder().decode(new Uint8Array(out)).replace(/\r/g, "");
  };
  const memory = new Map<number, number>();
  const w = walkBuiltMap(b.chk, b.stats.players, b.stats.entries, frames, memory, (_f, game) => { if (raised) { centre.push(line(game.read)); raised = false; } }, (a, _game, string) => {
    if (a.type === 44) { raised = true; return; }
    texts.push({ type: a.type, text: string(a.text), index: a.text });
  });
  return {
    sim: sim.events.filter((e) => e.text !== undefined).map((e) => e.text!),
    faults: sim.faults.map((f) => f.message),
    printed: w.printed.map((p) => p.text),
    actions: texts.map((t) => t.text),
    of: (type: number) => texts.filter((t) => t.type === type).map((t) => t.text),
    /** What the game would draw at the end for the last action of a kind. */
    still: (type: number) => w.string(texts.filter((t) => t.type === type).at(-1)!.index),
    /** What the game's line at the centre held at the start of the frame after each frame that wrote there. */
    centre,
    line: () => line(w.read),
    name: (type: number) => w.string((w.read(UNIT_NAMES + 2 * (type - (type % 2))) >>> (16 * (type % 2))) & 0xffff),
    /** The bytes past the line at the centre, which are the game's next one. */
    past: Array.from({ length: 8 }, (_, i) => w.byte(CENTRE_LINE + 218 + i)),
  };
}
const MADE = "let n = 2; n += 1; let s = `Wave ${n}`; s += \"!\";";

describe("a made text in an action", () => {
  it("shows in the objectives, a leaderboard and a transmission", () => {
    const p = played(`${MADE} setMissionObjectives(s); leaderboardKills(s, units.TerranMarine); transmission(s, units.TerranMarine, locations.Anywhere, "add", 0, "a.wav", 500);`);
    expect(p.sim).toEqual(["Wave 3!", "Wave 3!", "Wave 3!"]);
    expect(p.of(OBJECTIVES)).toEqual(["Wave 3!"]);
    expect(p.of(KILLS_BOARD)).toEqual(["Wave 3!"]);
    expect(p.of(TRANSMISSION)).toEqual(["Wave 3!"]);
  });
  it("is a copy: the game reads it again when it draws, and the variable has moved on", () => {
    const p = played(`${MADE} setMissionObjectives(s); leaderboardKills(\`\${s} kills\`, units.TerranMarine); s = "other" + n; print(s);`);
    expect(p.printed).toEqual(["other3"]);
    expect(p.still(OBJECTIVES)).toBe("Wave 3!");
    expect(p.still(KILLS_BOARD)).toBe("Wave 3! kills");
  });
  it("holds a player's name, a text a function gives back, one of a choice, one of a list", () => {
    const p = played(`${MADE}
      const say = (k: number) => k > 2 ? \`many \${k}\` : "few";
      const list = ["a", "b"]; list.push(s);
      setMissionObjectives(\`\${name(P1)}: \${s}\`); setMissionObjectives(say(n)); setMissionObjectives(say(1)); setMissionObjectives(n > 5 ? s : "short"); setMissionObjectives(list[2]);
      setMissionObjectives(s.slice(0, 4).toUpperCase());`);
    expect(p.actions.slice(1)).toEqual(p.sim.slice(1));
    expect(p.sim.slice(1)).toEqual(["many 3", "few", "short", "Wave 3!", "WAVE"]);
    // (The walk's game has no names.)
    expect(p.actions[0]).toMatch(/: Wave 3!$/);
  });
  it("is cut to 255 bytes, never inside a character, in the simulator as in the map", () => {
    const p = played(`let n = 1; n++; let a = "가".repeat(100) + n; setMissionObjectives(a); let b = "x".repeat(254 + n); setMissionObjectives(b); setMissionObjectives(\`\${n}\${"é".repeat(150)}\${b}\`);`);
    expect(p.sim).toEqual(["가".repeat(85), "x".repeat(255), "2" + "é".repeat(127)]);
    expect(p.actions).toEqual(p.sim);
    expect(p.faults.length).toBeGreaterThan(0);
  });
  it("takes one text that is the same whichever way it was chosen", () => {
    const p = played(`let n = 1; n++; setMissionObjectives(n > 1 ? "same" : "same");`);
    expect(p.actions).toEqual(["same"]);
    expect(p.sim).toEqual(["same"]);
  });
  it("empty, and made again shorter", () => {
    const p = played(`let n = 1; n++; let s = \`long text \${n}\`; setMissionObjectives(s); s = s.slice(0, 0); setMissionObjectives(s); s += "ab"; setMissionObjectives(s);`);
    expect(p.sim).toEqual(["long text 2", "", "ab"]);
    expect(p.actions).toEqual(p.sim);
    expect(p.still(OBJECTIVES)).toBe("ab");
  });
  it("a number with a fraction", () => {
    const p = played(`let x = 1.5; x += 0.25; let s = \`v \${x}\`; s += "!"; print(s); setMissionObjectives(s); let y = 0 - x; print(\`\${s} \${y} \${y / 8} \${x * 4} \${x / 100000}\`); let z = 2.99999; z += 0.0; print(\`\${s}\${z}\`);`);
    expect(p.printed).toEqual(p.sim.filter((_, i) => i !== 1));
    expect(p.printed[0]).toBe("v 1.75!");
    expect(p.actions).toEqual(["v 1.75!"]);
  });
  it("in a task of its own, over many frames, each program with its own", () => {
    const p = played(`let n = 0; while (n < 4) { n++; let s = \`now \${n}\`; s += "."; setMissionObjectives(s); leaderboardKills(s + "k", units.TerranMarine); await nextFrame(); }`, 6).of;
    expect(p(OBJECTIVES)).toEqual(["now 1.", "now 2.", "now 3.", "now 4."]);
    expect(p(KILLS_BOARD)).toEqual(["now 1.k", "now 2.k", "now 3.k", "now 4.k"]);
  });
});

describe("a unit type's name", () => {
  it("is a made text, one of a choice, one for each type of a loop", () => {
    const p = played(`${MADE} stats(units.TerranMarine).name = s; stats(units.TerranGhost).name = n > 1 ? "Big" : "Small"; for (const t of [units.TerranVulture, units.TerranGoliath]) stats(t).name = \`Mk \${n} \${s}\`; s = "gone"; stats(units.TerranFirebat).name = n > 1 ? "one" : "one"; print(s);`);
    expect([0, 1, 2, 3, 32].map(p.name)).toEqual(["Wave 3!", "Big", "Mk 3 Wave 3!", "Mk 3 Wave 3!", "one"]);
    expect(p.printed).toEqual(["gone"]);
  });
  it("made again takes the last one's place, and is cut to 255 bytes", () => {
    const p = played(`let n = 0; while (n < 3) { n++; stats(units.TerranMarine).name = \`Marine \${n} \` + "x".repeat(100 * n); }`);
    expect(p.name(0)).toBe(("Marine 3 " + "x".repeat(300)).slice(0, 255));
  });
});

describe("a made text at the centre of the screen", () => {
  it("is written into the game's line", () => {
    const p = played(`${MADE} print(s, { position: "center" }); s = "x" + n;`);
    expect(p.sim).toEqual(["Wave 3!"]);
    expect(p.line()).toBe("Wave 3!");
  });
  it("with other pieces around it, and one shorter after it", () => {
    const p = played(`${MADE} print(\`<\${s}|\${n}|\${s}>\`, { position: "center" }); await nextFrame(); s = s.slice(5); print(s, { position: "center" });`);
    expect(p.sim).toEqual(["<Wave 3!|3|Wave 3!>", "3!"]);
    expect(p.centre[0]).toBe("<Wave 3!|3|Wave 3!>");
    expect(p.line()).toBe("3!");
  });
  it("is cut to the 217 bytes of the line, never inside a character, and leaves the line after it alone", () => {
    for (const [body, whole] of [
      [`let n = 1; n++; let s = "x".repeat(300 + n); print(s, { position: "center" });`, "x".repeat(217)],
      [`let n = 1; n++; let s = "가".repeat(100 + n); print(s, { position: "center" });`, "가".repeat(72)],
      [`let n = 1; n++; print("x".repeat(210) + n, { position: "center" });`, "x".repeat(210) + "2"],
    ]) {
      const p = played(body);
      expect(p.sim).toEqual([whole]);
      expect(p.line()).toBe(whole);
      expect(p.past).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
      expect(p.faults.length > 0).toBe(whole.length !== 211);
    }
  });
  it("one of a few long texts, or of many", () => {
    const p = played(`let n = 1; n++; const T = Array.from({ length: 30 }, (_, i) => "line " + i + "-".repeat(3 * i)); print(\`\${T[n]}\${T[n + 27]}\${T[n + 20]}\`, { position: "center" });`);
    expect(p.sim[0].startsWith("line 2------line 29")).toBe(true);
    expect(p.line()).toBe(p.sim[0]);
  });
});

describe("an empty text", () => {
  const marked = (body: string) => compileScript(ts, { "main.ts": `program(() => { const H: boolean = false; let n = 2, t = ""; ${body} });` }, NAMES, { lib: LIB, own: OWN }).hints.filter((h) => h.label === "shows nothing").length;
  it("shows no line, written out or made, as in the game; at the centre it clears the line", () => {
    const r = played("let n = 2, t = \"ab\"; n += 1; print(\"a\"); print(\"\"); print(``); t = t.slice(n); print(t); print(n > 5 ? \"x\" : \"\"); print(`${t}${n > 5 ? \"x\" : \"\"}`); print(\" \"); print(\"b\"); print(t, { position: \"center\" });");
    expect(r.printed).toEqual(["a", " ", "b"]);
    expect(r.sim).toEqual(["a", " ", "b", ""]);
  });
  it("is said on the line where it is written out, and only there", () => {
    for (const body of ["print(\"\");", "print(``);", "print(\"\", { to: P2 });", "if (n > 1) print(\"\");"]) expect([body, marked(body)]).toEqual([body, 1]);
    for (const body of ["print(\" \");", "print(H ? \"x\" : \"\");", "print(n > 5 ? \"x\" : \"\");", "print(t);", "print(`${t}`);", "print(\"\", { position: \"center\" });"]) expect([body, marked(body)]).toEqual([body, 0]);
  });
});

describe("a record with a text in it", () => {
  it("is copied and chosen whole, its text known when built", () => {
    const p = played(`let k = 3; k++; let q = { a: 0, s: "q" }; let r = { a: 1, s: "b" };
      for (let i = 0; i < 3; i++) { const t = q; q = { ...r }; r = { ...t }; print(\`\${q.a} \${q.s} \${r.s} \${q.s == "b"} \${q.s.length}\`); }
      q = k > 5 ? { ...r } : { a: 9, s: "nine" }; r.s = "z"; print(\`\${q.a} \${q.s}\`); setMissionObjectives(q.s);`);
    expect(p.printed).toEqual(["1 b q true 1", "0 q b false 1", "1 b q true 1", "9 nine"]);
    expect(p.sim).toEqual([...p.printed, "nine"]);
    expect(p.actions).toEqual(["nine"]);
  });
});
