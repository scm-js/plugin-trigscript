// Texts made while the map is played, away from the chat area. A test reads what the centre of the screen shows; the
// objectives, a leaderboard's label, a unit type's name and a transmission's line are made beside it here, and looked at
// in the walked map (tests/made-texts.test.ts).
//
//   npx tsx scripts/test-game.mts probes/game-made-texts.ts
import { test, expect, program, print, transmission, setMissionObjectives, leaderboardKills, stats, units, locations, name, sleep, frames, players, P1, P2, CurrentPlayer } from "trigscript";

program(async () => {
  let n = 2; n += 1;
  let s = `Wave ${n}`; s += "!";
  setMissionObjectives(`${name(P1)}: ${s}`);
  leaderboardKills(`${s} kills`, units.TerranMarine);
  stats(units.TerranMarine).name = `Marine of ${s}`;
  print(s, { position: "center" });
  transmission(`Said ${s}`, units.TerranMarine, locations.Anywhere, "set", 0, "sound\\glue\\mousedown2.wav", 0);
  s = `moved on ${n}`;
  await sleep(frames(12));
  // As many bytes as the line has room for: 217.
  print("abcdefgh".repeat(27) + n, { position: "center" });
  await sleep(frames(12));
  print(`${s}, ${name(CurrentPlayer)}`, { position: "center" });
  for (let i = 0; i < 3; i++) { transmission(`Line ${i} ${s}`, units.TerranMarine, locations.Anywhere, "set", 0, "sound\\glue\\mousedown2.wav", 0); await sleep(frames(4)); }
}, { owner: players.AllPlayers });

const LINES = ["Wave 3!", "abcdefgh".repeat(27) + "3"];
test("made texts at the centre", (sim) => {
  sim.frames(60);
  const said = sim.printed(P1);
  for (const line of LINES) expect(said.filter((l) => l === line).length).toBe(1);
  expect(said.some((l) => l.startsWith("moved on 3, "))).toBe(true);
});
test("the same for two players, each at their own computer", { players: [P1, P2] }, (sim) => {
  sim.frames(60);
  for (const p of [P1, P2]) for (const line of LINES) expect(sim.printed(p).filter((l) => l === line).length).toBe(1);
});
