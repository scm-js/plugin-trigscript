/**
 * Why TrigScript cannot build a script's programs into a map, said to its author: the build's own words
 * (`backend/own.ts`, `emitOwn`: a reason and where) as a sentence that says what to write.
 */

/** Where a refusal of the build points: ", line N" and ", line N of <file>" at its end (`refusedAt` in `backend/emit.ts`). */
export function refusalAt(refusal: string): { reason: string; line: number | null; file: string | null } {
  const m = /, line (\d+)(?: of (\S+))?$/.exec(refusal);
  return m ? { reason: refusal.slice(0, m.index), line: Number(m[1]), file: m[2] ?? null } : { reason: refusal, line: null, file: null };
}

/**
 * A refusal that is about the map and not the script: nobody plays for the program, no person is there to press its
 * keys, or the map is too small to carry them. Another map, or the same one with its players set, takes the script as it is.
 */
export const isOfTheMap = (reason: string): boolean =>
  reason.startsWith("no human or computer player of this map") || reason.includes("this map has no human player") || reason.startsWith("the map is too small") || reason.includes("on a map this size");

const sentence = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}`;

/** The reason as a sentence for the author, with what to write where that is known. */
export function sayRefusal(reason: string): string {
  let m: RegExpExecArray | null;
  if (reason.startsWith("no human or computer player of this map")) return "No player of this map runs this program: none of its owners is a human or a computer here. Set one of them so in the map's player settings, or give the program another owner.";
  if (isOfTheMap(reason)) return sentence(reason);
  const cannot = (what: string) => `${what} The map cannot be built with it.`;
  if (reason.startsWith("the action Wait")) return cannot("wait() is for trigger(): a program waits with sleep(), as in sleep(seconds(1)).");
  if ((m = /^a program owned by (.+): a program runs for/.exec(reason))) return cannot(`A program runs for players 1 to 8, All Players or a force, and this one is owned by ${m[1]}: give it another owner, as in { owner: P1 }.`);
  if (reason.startsWith("a text shown to a group of players")) return cannot("print() shows a text to one of P1 to P8, to All Players or to a force, and its { to: … } names somebody else.");
  if (/^a text at the centre longer/.test(reason)) return cannot("This text is longer than the line at the centre of the screen, which holds 217 bytes (a letter is 1, a Korean character 3): make it shorter, or print it in the chat area.");
  if (/^a text with a call after it/.test(reason)) return cannot("A text here is followed by a call that may change it: put the text, or what the call gives, in a const of its own on the line before, and use that.");
  if (/^a \?: of texts with a call/.test(reason)) return cannot("A ?: between texts has a call in one side: write it as an if and an else.");
  if ((m = /^a text \(kept \(error message\)\) made in (.+?), which calls itself/.exec(reason))) return cannot(`${m[1]}() calls itself, and has a try in it: put the try where ${m[1]}() is called.`);
  if ((m = /^a text \((.+)\) made in (.+?), which calls itself/.exec(reason))) return cannot(`${m[2]}() calls itself, and holds a text${m[1] === "kept" ? "" : ` (${m[1]})`} while it does: what it keeps then can only be numbers and booleans. Write it as a loop, or keep what is needed of the text in a number first (its length, a character's charCodeAt).`);
  if ((m = /^the parameter (.+), a text$/.exec(reason))) return cannot(`A function that calls itself takes a text here (${m[1]}), and what it keeps while it does can only be numbers and booleans: write it as a loop, or keep the text in a variable outside the function.`);
  if ((m = /^a function that gives back a text \((.+)\)$/.exec(reason))) return cannot(`${m[1]}() calls itself and gives back a text: write it as a loop that adds to a text.`);
  if ((m = /^(.+), made in an event's handler or in an async function that is started$/.exec(reason))) return cannot(`${m[1][0].toUpperCase()}${m[1].slice(1)} is made in an event's handler or in an async function that is started, where each run would need one of its own: make it once, outside, and have the runs use that one.`);
  if ((m = /^a growing array declared in (.+), which calls itself$/.exec(reason))) return cannot(`${m[1]}() calls itself, and makes an array that grows: make the array once, outside ${m[1]}().`);
  if (reason === "a text of the program's" || reason === "a printed text of the program's" || reason === "a text kept in a variable") return cannot("A text made while the map is played is used here in a way that cannot be built, as a function that calls itself and takes or gives back a text is. Write it as a loop that adds to a text.");
  if (/^(a program of more than|stacks of|a script reads)/.test(reason)) return sentence(reason);
  if (/ it does not lower$/.test(reason)) return cannot("TrigScript cannot build this line as it is written yet: put its parts in variables of their own first, or write it another way.");
  if (reason.startsWith("the build failed")) return `TrigScript cannot build this script (${reason}): the map would be saved without its programs. This is a fault of TrigScript's.`;
  return `TrigScript cannot build this yet (${reason}): the map would be saved without its programs. Write it another way.`;
}
