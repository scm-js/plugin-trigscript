// What start() hands over that is shared, what a wait inside an expression must not change, and local functions a kept
// function reaches (docs/v4-plan.md, "What a task is handed is its own", third round).
//   npx tsx scripts/test-game.mts probes/game-task-shared.ts <base map>
import { test, expect, program, print, sleep, start, frames, nextFrame } from "trigscript";
class Game { score = 0; }
class Boss { hp = 2; constructor(public game: Game, public name: string) {} async run() { while (this.hp > 0) { this.hp--; await nextFrame(); } this.game.score += 10; print(`${this.name} ${this.game.score}`); } }
program(async () => {
  const game = new Game(); let n = 3;
  for (let i = 0; i < n; i++) { const b = new Boss(game, `boss${i}`); start(b.run(), { max: 4 }); b.hp += i; }
  await sleep(frames(9)); print(`total ${game.score}`);
  // Blocks of texts given back: more instances than the pool has blocks.
  let done = 0; const quick = async (b: Boss) => { await nextFrame(); b.hp--; if (b.name === "same" && b.hp === 2) done++; };
  let m = 150; for (let i = 0; i < m; i++) { const b = new Boss(game, "same"); start(quick(b), { max: 3 }); b.hp++; await sleep(frames(2)); }
  print(`done ${done}`);
  let s = "a"; let q = 1; const names = ["x", "y"]; let at = 0;
  async function name(k: number) { await sleep(frames(3)); return `n${k}`; }
  async function change() { await nextFrame(); s = "z"; q = 40; at = 1; }
  start(change()); print(`${s}${q}${await name(n)}${s}${q}`);
  s = "b"; q = 1; at = 0; start(change()); s += await name(n); print(s);
  at = 0; start(change()); names[at] = await name(n); print(`${names[0]}${names[1]}`);
  async function own(k: number) { s = `s${k}`; print(`${s}${await name(k)}${s}`); }
  for (let i = 0; i < 2; i++) { start(own(i), { max: 4 }); await nextFrame(); }
  await sleep(frames(6));
  // A local function called where it was written and from a kept one, which reaches the turn's own variable through it.
  const fs: (() => void)[] = []; let w = 2;
  for (let i = 0; i < w; i++) { let v = i * 10; const up = (k: number) => { v += k; return v; }; const two = () => up(1) + up(2); fs.push(() => { print(`k${two()} ${two()}`); }); print(`t${two()} ${two()}`); }
  for (const f of fs) f();
});
test("a shared game, names", (sim) => { sim.frames(430); expect(sim.printed().join()).toBe("boss0 10,boss1 20,boss2 30,total 30,done 150,a1n3z40,bn3,n3y,s0n0s1,s1n1s1,t4 10,t24 30,k16 22,k36 42"); });
