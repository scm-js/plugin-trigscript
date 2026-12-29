// TrigScript 4: nobody is not Player 1 where he is read out of a constant row, handed on, kept or gone through as a key, in a
// program for two players, in the lifted game and the simulator. A map of its own: with game-current-player.ts it is past what a copy of the game takes.
//   npx tsx scripts/test-game.mts probes/game-nobody.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, nextFrame, setDeaths, units, P1, P2, CurrentPlayer, type Player, type UnitType } from "trigscript";

const both = (sim: { deaths(p: Player, u: UnitType): number }, u: UnitType) => [P1, P2].map((p) => sim.deaths(p, u)).join(" ");

const ROWS: { who?: Player; n: number }[] = [{ n: 1 }, { who: P2, n: 2 }, { who: P1, n: 3 }], isMe = (p: Player) => p === CurrentPlayer;
program(async () => {
  let k = 0, sum = 0, last: Player | undefined = undefined;
  const o = { w: undefined as Player | undefined }, seats = new Map<number, Player>(), back = new Map<number, Player>(), met = new Set<Player>(), set = (p: Player) => { last = p; };
  while (k < 3) {
    const { who, n } = ROWS[k];
    if (who === CurrentPlayer) sum += n;
    if ((seats.get(k) ?? last) === CurrentPlayer) sum += 10;
    if (isMe(o.w!)) sum += 100;
    back.set(k, seats.get(k)!);
    if (back.get(k) === CurrentPlayer) sum += 1000;
    k++;
    await nextFrame();
  }
  met.add(o.w!);
  for (const p of met) if (p === CurrentPlayer) sum += 10000;
  setDeaths(CurrentPlayer, units.TerranFirebat, "set", sum);
  if (k > 3) { set(P2); o.w = P2; seats.set(1, P1); }
}, { owner: [P1, P2], name: "nobody handed on" });

test("a constant row with nobody in it, a name nobody was put in, and nobody handed on, kept and gone through as a key", { players: [P1, P2] }, (sim) => {
  sim.frames(10);
  expect(both(sim, units.TerranFirebat)).toBe("3 2");
});
