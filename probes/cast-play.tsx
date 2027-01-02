// What only the lifted 1.16.1 game had said of u.cast() (docs/v4-plan.md, "Every spell from a script"), to play in Remastered. Six
// stops after a page that waits: N goes on, B back, R runs the stop again. A stop does nothing in its first two seconds. It says
// "works" or "FAILED" by the map's own numbers: what the spell leaves on its target, and the energy it took, once. With every cast
// taken out of this file stops 1 to 5 say FAILED on every line; with the orders written and nothing asked (no check of the caster, none
// of what it is doing) stops 5 and 6 do. What only a person can see is asked in probes/answers/cast-play.txt.
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/game-powers-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/game-cast-base.scx comsat
//   NO_BASES=1 MAP_NAME="TrigScript cast" npx tsx scripts/build-fixture.mts probes/cast-play.tsx fixtures/eud/trigscript-cast-play.scx fixtures/eud/game-cast-base.scx
//
// Its tests (every stop run through in the lifted 1.16.1 game; the simulator casts nothing, and runs the tour):
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/cast-play.tsx fixtures/eud/game-cast-base.scx
import { program, trigger, always, on, sleep, nextFrame, frames, setAllianceStatus, centerLocation, centerView, reserveLocation, createUnit, countUnits, unitsOf, allUnits, first, memory, ui, units, techs, orders, P1, P2, test, expect, type Player, type Sim, type Unit, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made");
const AIM = reserveLocation("where a spell is cast");
const WAY = reserveLocation("where a unit is sent");
const STOPS = 6;
/** How long a stop waits before it does anything: the time to press N again, past a stop that ends the game. */
const BEFORE_A_STOP = 48;
/** The map goes through its stops by itself: for scripts/game-check.mts, never in the map that is played. */
const BY_ITSELF = false;

/** What shows that a spell was cast. */
const HP = 0, SHIELDS = 1, SWARM = 2, WEB = 3, PLAGUE = 4, ENSNARE = 5, STASIS = 6, LOCKDOWN = 7, IRRADIATE = 8, MAELSTROM = 9, MATRIX = 10, TAKEN = 11, MOVED = 12,
  BROODLINGS = 13, COPIES = 14, MARK = 15, EATEN = 16, BLIND = 17, SWEEP = 18, MINE = 19, INFESTED = 20, HEALED = 21;
/** How it is cast: at the unit, at the point the unit stands at, at a location there. */
const UNIT = 0, POINT = 1, PLACE = 2;

/** Four at a time, side by side: each caster above its target. `least`: how much there has to be of what shows it. */
const CASES = [
  // Stop 1: the sixteen played on 2026-12-28 by an order written out.
  { name: "Lockdown", tech: techs.Lockdown, caster: units.TerranGhost, target: units.TerranDropship, of: P2, how: UNIT, price: 100, by: LOCKDOWN, least: 1 },
  { name: "Matrix", tech: techs.DefensiveMatrix, caster: units.TerranScienceVessel, target: units.TerranMarine, of: P1, how: UNIT, price: 100, by: MATRIX, least: 1 },
  { name: "Irradiate", tech: techs.Irradiate, caster: units.TerranScienceVessel, target: units.ZergOverlord, of: P2, how: UNIT, price: 75, by: IRRADIATE, least: 1 },
  { name: "Broodlings", tech: techs.SpawnBroodlings, caster: units.ZergQueen, target: units.TerranMedic, of: P2, how: UNIT, price: 150, by: BROODLINGS, least: 2 },
  { name: "EMP", tech: techs.EMPShockwave, caster: units.TerranScienceVessel, target: units.ProtossShuttle, of: P2, how: POINT, price: 100, by: SHIELDS, least: 50 },
  { name: "Dark Swarm", tech: techs.DarkSwarm, caster: units.ZergDefiler, target: units.TerranMedic, of: P2, how: PLACE, price: 100, by: SWARM, least: 1 },
  { name: "Plague", tech: techs.Plague, caster: units.ZergDefiler, target: units.ZergOverlord, of: P2, how: UNIT, price: 150, by: PLAGUE, least: 1 },
  { name: "Ensnare", tech: techs.Ensnare, caster: units.ZergQueen, target: units.ZergOverlord, of: P2, how: POINT, price: 75, by: ENSNARE, least: 1 },
  { name: "Storm", tech: techs.PsionicStorm, caster: units.ProtossHighTemplar, target: units.ZergOverlord, of: P2, how: PLACE, price: 75, by: HP, least: 40 },
  { name: "Recall", tech: techs.Recall, caster: units.ProtossArbiter, target: units.TerranMarine, of: P1, how: POINT, price: 150, by: MOVED, least: 64 },
  { name: "Stasis", tech: techs.StasisField, caster: units.ProtossArbiter, target: units.TerranMedic, of: P2, how: UNIT, price: 100, by: STASIS, least: 1 },
  { name: "Web", tech: techs.DisruptionWeb, caster: units.ProtossCorsair, target: units.TerranMedic, of: P2, how: PLACE, price: 125, by: WEB, least: 1 },
  { name: "Maelstrom", tech: techs.Maelstrom, caster: units.ProtossDarkArchon, target: units.TerranMedic, of: P2, how: POINT, price: 100, by: MAELSTROM, least: 1 },
  { name: "Hallucination", tech: techs.Hallucination, caster: units.ProtossHighTemplar, target: units.TerranMarine, of: P1, how: UNIT, price: 100, by: COPIES, least: 2 },
  { name: "Mind Control", tech: techs.MindControl, caster: units.ProtossDarkArchon, target: units.TerranDropship, of: P2, how: UNIT, price: 150, by: TAKEN, least: 1 },
  { name: "Feedback", tech: techs.Feedback, caster: units.ProtossDarkArchon, target: units.TerranScienceVessel, of: P2, how: UNIT, price: 50, by: HP, least: 40 },
  // Stop 2: the eight that were never cast by a script in Remastered.
  { name: "Parasite, a Queen", tech: techs.Parasite, caster: units.ZergQueen, target: units.TerranDropship, of: P2, how: UNIT, price: 75, by: MARK, least: 1, shows: "your mark on it" },
  { name: "Yamato Gun, a Battlecruiser", tech: techs.YamatoGun, caster: units.TerranBattlecruiser, target: units.TerranCommandCenter, of: P2, how: UNIT, price: 150, by: HP, least: 200, shows: "hit points lost" },
  { name: "Consume, a Defiler", tech: techs.Consume, caster: units.ZergDefiler, target: units.ZergZergling, of: P1, how: UNIT, price: 0, by: EATEN, least: 40, shows: "energy gained" },
  { name: "Optical Flare, a Medic", tech: techs.OpticalFlare, caster: units.TerranMedic, target: units.TerranDropship, of: P2, how: UNIT, price: 75, by: BLIND, least: 1, shows: "blind" },
  { name: "Scanner Sweep, your Comsat Station", tech: techs.ScannerSweep, caster: units.TerranComsatStation, target: units.TerranMedic, of: P2, how: PLACE, price: 50, by: SWEEP, least: 1, shows: "sweep" },
  { name: "Spider Mines, a Vulture", tech: techs.SpiderMines, caster: units.TerranVulture, target: units.None, of: P1, how: POINT, price: 0, by: MINE, least: 1, shows: "mine laid" },
  { name: "Infestation, a Queen", tech: techs.Infestation, caster: units.ZergQueen, target: units.TerranCommandCenter, of: P2, how: UNIT, price: 0, by: INFESTED, least: 1, shows: "building yours" },
  { name: "Healing, a Medic, the far Marine first", tech: techs.Healing, caster: units.TerranMedic, target: units.TerranMarine, of: P1, how: UNIT, price: 0, by: HEALED, least: 15, shows: "points" },
  // Stop 3: spells of another unit's.
  { name: "Medic, Psionic Storm at a point", tech: techs.PsionicStorm, caster: units.TerranMedic, target: units.ZergOverlord, of: P2, how: POINT, price: 75, by: HP, least: 40, shows: "hit points lost" },
  { name: "Ghost, Dark Swarm at a location", tech: techs.DarkSwarm, caster: units.TerranGhost, target: units.TerranMedic, of: P2, how: PLACE, price: 100, by: SWARM, least: 1, shows: "swarm" },
  { name: "Dark Templar, Yamato Gun at a unit", tech: techs.YamatoGun, caster: units.ProtossDarkTemplar, target: units.TerranCommandCenter, of: P2, how: UNIT, price: 150, by: HP, least: 200, shows: "hit points lost" },
  { name: "Battlecruiser, Recall at a location", tech: techs.Recall, caster: units.TerranBattlecruiser, target: units.TerranMarine, of: P1, how: PLACE, price: 150, by: MOVED, least: 64, shows: "pixels moved" },
] as const;
/** The same, a list a column: what the watching reads by number. */
const CASTERS: readonly UnitType[] = CASES.map((k) => k.caster), TARGETS: readonly UnitType[] = CASES.map((k) => k.target), OWNERS: readonly Player[] = CASES.map((k) => k.of);
const BY: readonly number[] = CASES.map((k) => k.by), LEAST: readonly number[] = CASES.map((k) => k.least), PRICE: readonly number[] = CASES.map((k) => k.price);
const SECOND = 16, THIRD = 24, COLUMNS = [-200, -65, 65, 200];
const TITLES = ["the 16 spells you have seen", "8 spells Remastered has not seen", "spells of another unit's", "far off, and out of sight", "asked every frame", "units that cast nothing"];

// A unit's record: the next one, its player, its type, and whose Parasite is on it, a bit a player.
const FIRST_UNIT = 0x628430, NEXT = 0x04, OWNER = 0x4c, TYPE = 0x64, PARASITES = 0x121;

// Player 2's units let yours be (and none of them has anything to shoot with).
trigger(P2, [always()], [setAllianceStatus(P1, "ally")]);

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));

  /** The stop the tour is at, 0 for the page it opens with. */
  let at = 0;
  let begun = false, isDone = false;
  /** What the lines show, a cell a spell of CASES, then four for the stops after: 1 as it should be, 2 not, 3 unclear (a unit could not be made, or a Medic's heal did not end), 0 not known yet. */
  const shown = Array.from({ length: 32 }, () => 0), got = Array.from({ length: 32 }, () => 0), paid = Array.from({ length: 32 }, () => 0);
  const A = 28, B = 29, C = 30, D = 31;
  let works = 0, asked = 0;
  const walked = [0, 0, 0, 0];

  const verdict = (shows: number) => shows == 1 ? "\x07works" : shows == 2 ? "\x06FAILED" : shows == 3 ? "\x03unclear" : "";
  const word = (shows: number) => shows == 1 ? "\x07works\x02" : shows == 2 ? "\x06FAILED\x02" : shows == 3 ? "\x03unclear\x02" : "...";

  // Eleven lines at the most.
  ui.lines(P1, () => (
    <>
      <line color="yellow">{at == 0 ? "TrigScript cast: 6 stops" : `STOP ${at} of 6: ${TITLES[at - 1]}`}</line>
      {at == 0 && <>
        <line>Start the recording, sound on, then press N.</line>
        <line>Spells are cast by the map. Watch, and leave the mouse alone.</line>
        <line>Wait for "Done, N goes on" before the next N.</line>
      </>}
      {at > 0 && !begun && <line>Begins in two seconds. N now goes past it.</line>}
      {begun && at == 1 && <>
        {[0, 4, 8, 12].map((w) => <line>{CASES[w].name} {word(shown[w])}  {CASES[w + 1].name} {word(shown[w + 1])}  {CASES[w + 2].name} {word(shown[w + 2])}  {CASES[w + 3].name} {word(shown[w + 3])}</line>)}
        {isDone && <line>{works} of 16 work</line>}
      </>}
      {begun && at == 2 && [16, 17, 18, 19, 20, 21, 22, 23].map((i) => shown[i] > 0 && <line>{CASES[i].name}: {got[i]} {(CASES[i] as { shows?: string }).shows!}{CASES[i].price > 0 ? `, energy ${paid[i]}` : ""}  {verdict(shown[i])}</line>)}
      {begun && at == 3 && [24, 25, 26, 27].map((i) => <line>{CASES[i].name}{shown[i] > 0 ? `: ${got[i]} ${(CASES[i] as { shows?: string }).shows!}, energy ${paid[i]}  ${verdict(shown[i])}` : ""}</line>)}
      {begun && at == 4 && <>
        <line>1000 pixels to go. Nothing of yours sees the targets yet.</line>
        <line>Vessel, Defensive Matrix: went {walked[0]} pixels{shown[A] > 0 ? `, ${got[A]} on it, energy ${paid[A]}  ${verdict(shown[A])}` : ""}</line>
        <line>Archon, Mind Control: went {walked[1]} pixels{shown[B] > 0 ? `, ${got[B]} Dropship yours, energy ${paid[B]}  ${verdict(shown[B])}` : ""}</line>
      </>}
      {begun && at == 5 && <>
        <line>Each is told to cast {asked} times, once a frame.</line>
        <line>Templar, energy for 2 storms: {got[A]} paid, {walked[0]} and {walked[1]} hit points lost  {verdict(shown[A])}</line>
        <line>Vulture, 3 mines: {got[B]} laid  {verdict(shown[B])}</line>
        <line>Arbiter, told as it is made: Stasis {got[C]}, then flies {walked[2]} pixels  {verdict(shown[C])}</line>
        <line>Medic, told as her heal ends: energy {paid[D]}, then walks {walked[3]} pixels  {verdict(shown[D])}</line>
      </>}
      {begun && at == 6 && <>
        <line>Each is told to cast {asked} times. None can. Look at their pictures.</line>
        <line>Marine, a storm: {got[A]} shots, then walks {walked[0]} pixels  {verdict(shown[A])}</line>
        <line>Goliath, a Yamato Gun: {got[B]} shots, then walks {walked[1]} pixels  {verdict(shown[B])}</line>
        <line>Overlord, a Dark Swarm: flies on, {walked[2]} pixels  {verdict(shown[C])}</line>
        <line>Templar without energy, a storm: walks on, {walked[3]} pixels  {verdict(shown[D])}</line>
      </>}
      <line color="yellow">{at == 0 ? "N begins" : "N next stop   B back   R again"}{isDone ? "   \x07Done, N goes on" : ""}</line>
    </>
  ));

  /* ── Making things ── */

  /** The view, with the place in its right half (of a wide screen, 854 pixels across): the text fills the left one. */
  function show(x: number, y: number) {
    centerLocation(VIEW, x - 185, y + 20, 64, 64);
    centerView(VIEW);
  }
  function make(owner: Player, type: UnitType, x: number, y: number): Unit | null {
    centerLocation(SPOT, x, y, 128, 128);
    return createUnit(owner, type, 1, SPOT);
  }
  /** Everything but the base map's Command Center and its Comsat Station. */
  function clearUnits() {
    for (const u of unitsOf(P1)) if (u.type != units.TerranCommandCenter && u.type != units.TerranComsatStation) u.remove();
    for (const u of unitsOf(P2)) u.remove();
    for (const u of allUnits({ type: units.DarkSwarm })) u.remove();
    for (const u of allUnits({ type: units.DisruptionWeb })) u.remove();
  }

  /** How far a key moves the tour: 1 on, STOPS - 1 back, 0 the same stop again; -1 while none was pressed. */
  let step = -1;
  on.key("N", () => { step = 1; }, { from: P1 });
  on.key("B", () => { step = STOPS - 1; }, { from: P1 });
  on.key("R", () => { step = 0; }, { from: P1 });

  /** Waits so many frames; a key ends the stop from wherever it is. */
  async function wait(count: number) {
    let waited = 0;
    while (waited < count) {
      await nextFrame();
      if (step >= 0) throw new Error("a key");
      waited++;
    }
  }

  /* ── 1 to 3: four casters, each with its target below it ── */

  const casters: (Unit | null)[] = [null, null, null, null], targets: (Unit | null)[] = [null, null, null, null];
  /** Hurt as badly as the one the Medic is told to heal, and nearer: by herself she would begin with him. */
  let nearer: Unit | null = null;
  const hadHp = [0, 0, 0, 0], hadX = [0, 0, 0, 0], hadY = [0, 0, 0, 0], energy = [0, 0, 0, 0];

  /** The Parasites on Player 2's Dropships, a bit a player. */
  function marks(): number {
    let u = memory.u32[FIRST_UNIT], all = 0;
    for (let i = 0; i < 1700 && u != 0; i++) {
      if (memory.u16[u + TYPE] == units.TerranDropship && memory.u8[u + OWNER] == P2) all = all | memory.u8[u + PARASITES];
      u = memory.u32[u + NEXT];
    }
    return all;
  }

  /** How much there is now of what shows the spell, for the pair in a column. */
  function found(by: number, column: number): number {
    const c = casters[column], t = targets[column];
    if (by == SWARM) { let n = 0; for (const u of allUnits({ type: units.DarkSwarm })) n++; return n; }
    if (by == WEB) { let n = 0; for (const u of allUnits({ type: units.DisruptionWeb })) n++; return n; }
    if (by == SWEEP) { let n = 0; for (const u of allUnits({ type: units.ScannerSweep })) n++; return n; }
    if (by == MINE) return countUnits(P1, units.SpiderMine);
    if (by == BROODLINGS) { if (t) return 0; return countUnits(P1, units.ZergBroodling); }
    if (by == EATEN) { if (t) return 0; if (c) return c.energy - energy[column]; return 0; }
    if (by == COPIES) { let n = 0; for (const u of unitsOf(P1, { type: units.TerranMarine })) if (u.hallucinated) n++; return n; }
    if (by == MARK) return marks() % 2;
    if (!t) return 0;
    if (by == HP) return hadHp[column] - t.hp;
    if (by == HEALED) { if (nearer) if (nearer.hp <= hadHp[column]) return t.hp - hadHp[column]; return 0; }
    if (by == SHIELDS) return hadHp[column] - t.shields;
    if (by == PLAGUE) return t.plague;
    if (by == ENSNARE) return t.ensnare;
    if (by == STASIS) return t.stasis;
    if (by == LOCKDOWN) return t.lockdown;
    if (by == IRRADIATE) return t.irradiate;
    if (by == MAELSTROM) return t.maelstrom;
    if (by == MATRIX) return t.matrix;
    if (by == TAKEN) return t.owner == P1 ? 1 : 0;
    if (by == MOVED) return Math.abs(t.x - hadX[column]) + Math.abs(t.y - hadY[column]);
    if (by == INFESTED) return t.owner == P1 && t.type == units.ZergInfestedCommandCenter ? 1 : 0;
    if (by == BLIND) return t.opticalFlare ? 1 : 0;
    return 0;
  }

  /** Keeps the most there was of what shows a spell, and of energy gone. 1 while there is too little of either. */
  function look(i: number, column: number): number {
    if (shown[i] == 3) return 0;
    const c = casters[column], now = found(BY[i], column);
    if (now > got[i]) got[i] = now;
    if (c) if (energy[column] - c.energy > paid[i]) paid[i] = energy[column] - c.energy;
    return got[i] < LEAST[i] || paid[i] < PRICE[i] - 1 ? 1 : 0;
  }

  /** Four of CASES from `from` on, cast in one frame and watched until each has shown itself, or for so many frames. */
  async function four(from: number, x: number, y: number, most: number) {
    clearUnits();
    show(x, y);
    await wait(6);
    for (let column = 0; column < 4; column++) {
      const i = from + column, cx = x + COLUMNS[column];
      if (CASTERS[i] == units.TerranComsatStation) casters[column] = first({ owner: P1, type: units.TerranComsatStation });
      else casters[column] = make(P1, CASTERS[i], cx, y - 10);
      targets[column] = null;
      if (BY[i] == HEALED) nearer = make(P1, units.TerranMarine, cx - 40, y + 25);
      if (BY[i] != MINE) targets[column] = make(OWNERS[i], TARGETS[i], cx, y + 100);
    }
    // (A Dark Archon takes no cast in its first 20 frames.)
    await wait(40);
    CASES.forEach((k, i) => {
      if (i < from || i >= from + 4) return;
      const column = i - from, c = casters[column], t = targets[column];
      let tx = x + COLUMNS[i % 4], ty = y + 100;
      if (!c) { shown[i] = 3; return; }
      if (k.by != MINE && !t) { shown[i] = 3; return; }
      if (t) {
        if (k.by == INFESTED) t.hp = 600;
        if (k.by == HEALED) { t.hp = 10; if (nearer) nearer.hp = 10; }
        if (k.tech == techs.Feedback) t.energy = 100;
        tx = t.x; ty = t.y;
        hadHp[column] = k.by == SHIELDS ? t.shields : t.hp; hadX[column] = tx; hadY[column] = ty;
      }
      c.energy = k.by == EATEN ? 100 : 200;
      energy[column] = c.energy;
      if (k.how == PLACE) { centerLocation(AIM, tx, ty, 64, 64); c.cast(k.tech, AIM); }
      else if (k.how == POINT) c.cast(k.tech, tx, ty);
      else if (t) c.cast(k.tech, t);
    });
    let left = 4, waited = 0;
    while (left > 0 && waited < most) {
      await wait(1);
      waited++;
      left = 0;
      for (let column = 0; column < 4; column++) left += look(from + column, column);
    }
    // (What is left of a storm, and a price paid twice, would show now.)
    await wait(24);
    for (let column = 0; column < 4; column++) {
      const i = from + column;
      if (shown[i] == 3) continue;
      look(i, column);
      // (Healing takes a little energy for each point it gives.)
      shown[i] = got[i] >= LEAST[i] && paid[i] >= PRICE[i] - 1 && (BY[i] == HEALED || paid[i] <= PRICE[i] + 1) ? 1 : 2;
      if (shown[i] == 1) works++;
    }
  }

  /* ── 4: targets far off ── */

  async function farOff() {
    const x = 900, y = 2100, away = 1000;
    show(x + 100, y);
    const vessel = make(P1, units.TerranScienceVessel, x, y - 20), archon = make(P1, units.ProtossDarkArchon, x, y + 90);
    const medic = make(P2, units.TerranMedic, x + away, y - 20), ship = make(P2, units.TerranDropship, x + away, y + 90);
    await wait(40);
    if (!vessel || !archon || !medic || !ship) { shown[A] = 3; shown[B] = 3; return; }
    vessel.energy = 200; archon.energy = 200;
    vessel.cast(techs.DefensiveMatrix, medic);
    archon.cast(techs.MindControl, ship);
    let waited = 0, isThere = false;
    while (waited < 420 && (got[A] == 0 || got[B] == 0)) {
      await wait(1);
      waited++;
      walked[0] = vessel.x - x; walked[1] = archon.x - x;
      if (medic.matrix > got[A]) got[A] = medic.matrix;
      if (ship.owner == P1) got[B] = 1;
      if (200 - vessel.energy > paid[A]) paid[A] = 200 - vessel.energy;
      if (200 - archon.energy > paid[B]) paid[B] = 200 - archon.energy;
      if (got[A] > 0 && shown[A] == 0) shown[A] = walked[0] > 400 && paid[A] >= 99 && paid[A] <= 101 ? 1 : 2;
      if (got[B] > 0 && shown[B] == 0) shown[B] = walked[1] > 400 && paid[B] >= 149 && paid[B] <= 151 ? 1 : 2;
      // (Halfway, or after six seconds if they do not go: the view goes on to the targets.)
      if (!isThere && (walked[0] > 250 || walked[1] > 250 || waited > 144)) { show(x + away - 165, y); isThere = true; }
    }
    if (shown[A] == 0) shown[A] = 2;
    if (shown[B] == 0) shown[B] = 2;
    await wait(36);
  }

  /* ── 5: asked every frame ── */

  async function everyFrame() {
    const x = 2100, y = 1400;
    show(x, y);
    const templar = make(P1, units.ProtossHighTemplar, x - 190, y - 10), left = make(P2, units.ZergOverlord, x - 215, y + 90), right = make(P2, units.ZergOverlord, x - 100, y + 90);
    const vulture = make(P1, units.TerranVulture, x + 10, y - 20), held = make(P2, units.TerranMedic, x + 122, y + 90);
    const medic = make(P1, units.TerranMedic, x + 215, y - 10), marine = make(P1, units.TerranMarine, x + 215, y + 40);
    await wait(40);
    if (!templar || !left || !right) shown[A] = 3;
    if (!vulture) shown[B] = 3;
    if (!held) shown[C] = 3;
    if (!medic || !marine) shown[D] = 3;
    if (templar) templar.energy = 200;
    if (medic) medic.energy = 200;
    if (marine) marine.hp = 20;
    const arbiter = make(P1, units.ProtossArbiter, x + 122, y - 20);
    if (arbiter) { arbiter.energy = 200; if (held) arbiter.cast(techs.StasisField, held); } else shown[C] = 3;
    let had = 200, rightHp = 200, medicY = 0, healer = 0, wasTold = false, isSent = false, fromX = 0, fromY = 0, over = 0;
    while (asked < 480 && over < 60) {
      // (The second storm at the second of them: one that was paid and never came would leave it whole.)
      if (templar && left && right) { if (got[A] == 0) templar.cast(techs.PsionicStorm, left); else templar.cast(techs.PsionicStorm, right); }
      // (Each mine beside the last: none is laid on another.)
      if (vulture) vulture.cast(techs.SpiderMines, x - 30 + 50 * got[B], y + 80);
      if (medic && marine) {
        // (In the one frame after her heal, which the game lets no order interrupt.)
        if (!wasTold && medic.orderId == orders.MedicHealToIdle) { wasTold = true; healer = medic.energy; marine.plague = 100; medic.cast(techs.Restoration, marine); }
        if (wasTold) {
          // (Healing takes a little beside it: what goes at once is the price.)
          if (healer - medic.energy > 20) { paid[D] += healer - medic.energy; }
          healer = medic.energy;
          // (Restoration takes the Plague away. A while after it she is sent off: with the cast written and no more, she would stay.)
          if (got[D] == 0 && marine.plague == 0) got[D] = asked;
          if (got[D] > 0 && asked == got[D] + 24) { medicY = medic.y; centerLocation(WAY, x + 215, y - 90, 32, 32); medic.order("move", WAY); }
          if (got[D] > 0 && asked > got[D] + 24) walked[3] = Math.abs(medic.y - medicY);
        }
      }
      asked++;
      await wait(1);
      if (templar && left && right) {
        // (More than a few points at once is a price, not a trickle.)
        if (had - templar.energy > 20) got[A]++;
        had = templar.energy;
        // (What the second takes counts from when it is paid, in case the first reached it too.)
        if (got[A] < 2) { rightHp = right.hp; if (200 - left.hp > walked[0]) walked[0] = 200 - left.hp; }
        else if (rightHp - right.hp > walked[1]) walked[1] = rightHp - right.hp;
      }
      got[B] = countUnits(P1, units.SpiderMine);
      if (held && arbiter) {
        if (held.stasis > got[C]) got[C] = held.stasis;
        // (Half a second later he is sent off: an Arbiter that took no order any more would stay.)
        if (got[C] > 0 && !isSent && asked > 48) { isSent = true; fromX = arbiter.x; fromY = arbiter.y; centerLocation(WAY, x + 190, y - 100, 32, 32); arbiter.order("move", WAY); }
        if (isSent) walked[2] = Math.abs(arbiter.x - fromX) + Math.abs(arbiter.y - fromY);
      }
      if (got[A] >= 2 && walked[0] >= 40 && walked[1] >= 40 && got[B] >= 3 && walked[2] > 60 && walked[3] > 40) over++;
    }
    if (shown[A] == 0) shown[A] = got[A] == 2 && walked[0] >= 40 && walked[1] >= 40 ? 1 : 2;
    if (shown[B] == 0) shown[B] = got[B] == 3 ? 1 : 2;
    if (shown[C] == 0) shown[C] = got[C] > 0 && walked[2] > 60 ? 1 : 2;
    if (shown[D] == 0) shown[D] = !wasTold ? 3 : got[D] > 0 && walked[3] > 40 && paid[D] >= 49 && paid[D] <= 52 ? 1 : 2;
  }

  /* ── 6: units that cannot cast ── */

  async function nothingCast() {
    const x = 900, y = 1400;
    show(x, y);
    setAllianceStatus(P2, "enemy");
    const marine = make(P1, units.TerranMarine, x - 205, y - 20), aim = make(P2, units.ZergOverlord, x - 205, y + 75);
    const goliath = make(P1, units.TerranGoliath, x - 15, y - 20), other = make(P2, units.ZergOverlord, x - 15, y + 75);
    const overlord = make(P1, units.ZergOverlord, x + 80, y - 10), templar = make(P1, units.ProtossHighTemplar, x - 215, y + 112);
    await wait(40);
    if (!marine || !aim || !goliath || !other || !overlord || !templar) { shown[A] = 3; shown[B] = 3; shown[C] = 3; shown[D] = 3; return; }
    templar.energy = 20;
    centerLocation(WAY, x + 210, y - 10, 32, 32); overlord.order("move", WAY);
    centerLocation(WAY, x + 210, y + 112, 32, 32); templar.order("move", WAY);
    const flewFrom = overlord.x, wentFrom = templar.x;
    let hpA = aim.hp, hpB = other.hp;
    while (asked < 144) {
      marine.cast(techs.PsionicStorm, aim);
      goliath.cast(techs.YamatoGun, other);
      overlord.cast(techs.DarkSwarm, x + 210, y + 50);
      templar.cast(techs.PsionicStorm, x + 210, y + 50);
      asked++;
      await wait(1);
      if (aim.hp < hpA) got[A]++;
      if (other.hp < hpB) got[B]++;
      hpA = aim.hp; hpB = other.hp;
      walked[2] = overlord.x - flewFrom; walked[3] = templar.x - wentFrom;
    }
    shown[C] = walked[2] > 60 ? 1 : 2;
    shown[D] = walked[3] > 250 && templar.energy >= 20 ? 1 : 2;
    const ax = marine.x, bx = goliath.x;
    centerLocation(WAY, marine.x + 120, y - 20, 32, 32); marine.order("move", WAY);
    centerLocation(WAY, goliath.x + 120, y - 20, 32, 32); goliath.order("move", WAY);
    for (let i = 0; i < 40; i++) { await wait(1); walked[0] = marine.x - ax; walked[1] = goliath.x - bx; }
    shown[A] = got[A] >= 6 && walked[0] > 60 ? 1 : 2;
    shown[B] = got[B] >= 4 && walked[1] > 60 ? 1 : 2;
  }

  async function runStop() {
    if (at > 0) {
      await wait(BEFORE_A_STOP);
      begun = true;
      // Nobody shoots: what a target loses is the spell's.
      setAllianceStatus(P2, "ally");
    }
    if (at == 1) for (let w = 0; w < 4; w++) await four(4 * w, 1100, 900, 90);
    else if (at == 2) { await four(SECOND, 2000, 900, 120); await wait(48); await four(SECOND + 4, 2000, 900, 240); }
    else if (at == 3) await four(THIRD, 2000, 2000, 120);
    else if (at == 4) await farOff();
    else if (at == 5) await everyFrame();
    else if (at == 6) await nothingCast();
    isDone = at > 0;
    if (BY_ITSELF) { await wait(48); step = 1; }
    // What it found stays on the screen until a key is pressed.
    while (true) await wait(1);
  }

  while (true) {
    try {
      await runStop();
    } catch {
      const by = step;
      step = -1;
      if (begun) clearUnits();
      begun = false; isDone = false;
      works = 0; asked = 0;
      for (let i = 0; i < 32; i++) { shown[i] = 0; got[i] = 0; paid[i] = 0; }
      for (let i = 0; i < 4; i++) walked[i] = 0;
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour", owner: P1 });

/** The lifted game, null in the simulator, which casts nothing. */
const gameOf = (sim: Sim) => (sim as unknown as { game?: { m: DataView; over: boolean } }).game ?? null;

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 6`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(6);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
});

/** What a stop's verdicts have to be, a digit a cell of `shown`: 1 works, 0 none. */
const ALL_WORK = ["", "1".repeat(16).padEnd(32, "0"), "1".repeat(8).padStart(24, "0").padEnd(32, "0"), "1111".padStart(28, "0").padEnd(32, "0"), "1100".padStart(32, "0"), "1111".padStart(32, "0"), "1111".padStart(32, "0")];
interface Tour { at: number; isDone: boolean; shown: number[]; got: number[]; paid: number[]; walked: number[] }
/** Runs the stop a key was pressed for to its end: what it found, for a message. */
function toTheEnd(sim: Sim): { at: number; took: number; shown: string; said: string } {
  let took = 0;
  sim.frames(8);
  while (!sim.program("tour").isDone && took < 2400) { sim.frames(1); took++; }
  const { at, shown, got, paid, walked } = sim.program("tour") as unknown as Tour;
  return { at, took, shown: shown.join(""), said: `stop ${at}, ${took} frames: ${shown.join("")} got ${got} paid ${paid} walked ${walked}` };
}
/** A random start of the game's own: a test begins with the same one each time. */
function startFrom(sim: Sim, seed: number) { gameOf(sim)!.m.setUint32(0x51ca14, seed * 2654435761 % 4294967296, true); sim.frames(12 + seed % 9); }

test("stop 4: Player 1 sees neither target, and neither is near, when the casts are given", (sim) => {
  if (!gameOf(sim)) return;
  sim.frames(20).press("B").frames(10).press("B").frames(10).press("B").frames(48 + 44);
  const [medic] = sim.units({ owner: P2, type: units.TerranMedic }), [ship] = sim.units({ owner: P2, type: units.TerranDropship });
  expect([medic, ship].map((u) => sim.fog(P1, { x: Math.floor(u.x / 32), y: Math.floor(u.y / 32), width: 1, height: 1 })![0])).toEqual([".", "."]);
});

test("all six stops, one after another: every verdict is works, and no line is too long", (sim) => {
  if (!gameOf(sim)) return;
  sim.frames(20);
  for (let stop = 1; stop <= STOPS; stop++) {
    const from = sim.printed().length, { at, shown, said } = toTheEnd(sim.press("N"));
    expect([at, shown, said]).toEqual([stop, ALL_WORK[stop], said]);
    // (Longer than this and Remastered goes on in a second line, past the eleven it shows.)
    expect(sim.printed().slice(from).map((l) => l.trim()).filter((l) => l.length > 76).join()).toBe("");
    sim.frames(40);
  }
});

// Each start another: forward, back and again, left half way now and then, with the casts landing at other moments. (Fifteen were run,
// 10 to 24. Two are kept: each takes a minute and a half.)
for (let seed = 1; seed <= 2; seed++) test(`start ${seed}: forward, back, and each stop again`, (sim) => {
  if (!gameOf(sim)) return;
  startFrom(sim, seed);
  const wrong: string[] = [];
  const key = (k: "N" | "B" | "R", stop: number) => { const r = toTheEnd(sim.press(k)); if (r.at !== stop || r.shown !== ALL_WORK[stop]) wrong.push(`${k} ${r.said}`); sim.frames(5 + (7 * seed + stop) % 11); };
  for (let stop = 1; stop <= STOPS; stop++) key("N", stop);
  for (let stop = STOPS; stop >= 1; stop--) {
    // (Left in the middle of it, and begun again.)
    sim.press("R").frames(70 + (37 * seed + 61 * stop) % 270);
    key("R", stop);
    if (stop > 1) key("B", stop - 1);
  }
  expect(wrong.join("\n")).toBe("");
});
