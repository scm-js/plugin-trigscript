// Powers of the game a map might use, a probe to play in Remastered (docs/v4-plan.md, "What the game lets a map do").
// Nine stops, after a page that waits: N goes to the next, B back, R runs the stop again. A stop touches nothing in its
// first two seconds, and leaving one puts back what it wrote, and only that, and removes its units: a stop that ends the
// game can be passed. A stop says "works" or "NO EFFECT" only where its number shows the power itself, and "not clear"
// where the number shows neither; what only a person can see is asked in probes/answers/game-powers.txt.
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/game-powers-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/game-powers-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript game powers" npx tsx scripts/build-fixture.mts probes/game-powers.tsx fixtures/eud/trigscript-game-powers.scx fixtures/eud/game-powers-base.scx
//
// Its tests (every stop run through, in the lifted game beside the simulator, which has none of these powers):
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-powers.tsx fixtures/eud/game-powers-base.scx
import { program, on, sleep, nextFrame, frames, centerLocation, centerView, reserveLocation, createUnit, countUnits, unitsOf, allUnits, first, select, local, deaths, setDeaths, keyHeld, ui, units, orders, P1, P2, test, expect, type Player, type Unit, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made or sent");
const STOPS = 9;

// A dword of the game's memory is a player's deaths of unit 0, counted from the deaths table on.
const NO_TYPE = 0 as UnitType;
const cell = (address: number) => ((address - 0x58a364) / 4) as Player;

// weapons.dat, the Gauss Rifle (weapon 0): what a hit does, a byte a weapon, and how far its splash reaches (whole,
// half and a quarter of the damage), 16 bits a weapon.
const EFFECT = 0x6566f8, SPLASH = [0x656888, 0x6570c8, 0x657780];
// The damage table: 0x515B84 on, 20 bytes a damage type: its number, then what 256 parts of the damage a unit of each
// size takes (independent, small, medium, large). The game reads 0x515B88 + 4 × (5 × type + size). Type 3 is normal.
const NORMAL_ON_LARGE = 0x515b88 + 4 * (5 * 3 + 3);
// The button sets, 12 bytes each: how many buttons, where they are, and a set to go with it. A button is 20 bytes: its
// place and icon, the routine that says whether it shows, the one a click runs, a value for each, and its two texts.
const BUTTON_SETS = 0x5187e8;
const STOP_BUTTON = 0x5177ec;
const FIREBAT_SET = BUTTON_SETS + 12 * units.TerranFirebat, VESSEL_SET = BUTTON_SETS + 12 * units.TerranScienceVessel;
// Milliseconds a frame by game speed, Slowest to Fastest; and minus the computer's clock in milliseconds.
const FRAME_TIMES = [0, 1, 2, 3, 4, 5, 6].map((speed) => 0x5124d8 + 4 * speed);
const MS_A_FRAME = [167, 111, 83, 67, 56, 48, 42];
const CLOCK = 0x51ce8c;
// The keys down on this computer, a byte a key: the four from D (0x44) on, D's the lowest.
const KEYS_FROM_D = 0x596a18 + 0x44;
/** Frames without the key after which it was let go: fewer is a gap inside a hold. */
const LET_GO = 16;
/** How long a stop waits before it reads or writes anything: the time to press N again, past a stop that ends the game. */
const BEFORE_A_STOP = 48;
/** The dwords of the game's own tables a stop writes. */
const TABLES = [
  { stop: 1, addresses: [EFFECT, ...SPLASH] },
  { stop: 2, addresses: [NORMAL_ON_LARGE] },
  { stop: 6, addresses: [FIREBAT_SET, FIREBAT_SET + 4] },
  { stop: 7, addresses: [STOP_BUTTON, STOP_BUTTON + 16] },
  { stop: 8, addresses: FRAME_TIMES },
];
/** How many frames each part of stop 8 lasts: ten seconds each. */
const PART_FRAMES = [240, 120, 480, 240];

// The unit table, 336 bytes a unit. A program's unit is not a number a script can have, but the first of the selected
// units is one in memory. A write at a place worked out in the game is a Set Deaths of a type: 48 bytes a type, so
// seven types are a unit, and 32 units lie within the game's 228. The few units a stop makes are among the last 64.
const UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336, SELECTED = 0x6284b8;
const RUNS = [1668, 1636];
const field = (place: number, offset: number) => cell(UNIT_TABLE + UNIT_BYTES * place + offset);

/** Selects a unit, and gives its address. (The one select() of the script: the build writes out each.) */
function pick(u: Unit): number {
  select(P1, u);
  return deaths(cell(SELECTED), NO_TYPE);
}

/** Which place of the unit table an address is. The writes below go nowhere for one outside RUNS. */
const placeOf = (unit: number) => Math.floor((unit - UNIT_TABLE) / UNIT_BYTES);

/** An order of Player 1's unit, as its own command would leave it: the point, the unit it is aimed at (0: none), the order. */
function giveOrder(place: number, order: number, at: number, target: number) {
  RUNS.forEach((from) => {
    if (place >= from && place < from + 32) {
      setDeaths(field(from, 0x58), (7 * (place - from)) as UnitType, "set", at);
      setDeaths(field(from, 0x5c), (7 * (place - from)) as UnitType, "set", target);
      // (The dword holds the owner, 0 for Player 1, the order and the order's state, back to its start.)
      setDeaths(field(from, 0x4c), (7 * (place - from)) as UnitType, "set", order * 256);
    }
  });
}

/** Added to a dword of a unit's: for the 16 bits of a field that are 0 there, so that the other 16 keep what they hold. */
function addTo(place: number, offset: 0x94 | 0xa0 | 0x110, value: number) {
  RUNS.forEach((from) => {
    if (place >= from && place < from + 32) {
      if (offset == 0x94) setDeaths(field(from, 0x94), (7 * (place - from)) as UnitType, "add", value);
      else if (offset == 0xa0) setDeaths(field(from, 0xa0), (7 * (place - from)) as UnitType, "add", value);
      else setDeaths(field(from, 0x110), (7 * (place - from)) as UnitType, "add", value);
    }
  });
}

/**
 * Whether that place is this unit's, and a write there reaches it: a point of energy written, and read from the unit.
 * An address read back wrong is nobody's, or another unit's, and what is written there says nothing of the power.
 */
function reaches(place: number, u: Unit): boolean {
  const had = u.energy;
  // (The energy is the upper 16 bits of the dword at +0xA0, in 256ths.)
  addTo(place, 0xa0, 256 * 65536);
  return u.energy == had + 1;
}

const TITLES = [
  "a rifle with other effects", "the damage table", "a unit that lives 240 frames", "16 spells, nothing researched",
  "one Marine with a Probe's buttons", "every Firebat with a Science Vessel's buttons", "the Stop button changed",
  "how long a frame lasts", "a key held down",
];
/** What a hit of the rifle does, stop 1: weapons.dat's numbers for it. */
const EFFECTS = [1, 2, 3, 10, 4, 11];

/** What a spell is measured by. */
const HP = 0, SHIELDS = 1, SWARM = 2, WEB = 3, PLAGUE = 4, ENSNARE = 5, STASIS = 6, LOCKDOWN = 7, IRRADIATE = 8, MAELSTROM = 9, MATRIX = 10, TAKEN = 11, MOVED = 12, BROODLINGS = 13, COPIES = 14;
const FOE = 1, OWN = 0;
const SPELL_NAMES = [
  "Psionic Storm", "Dark Swarm", "Plague", "Ensnare", "EMP Shockwave", "Stasis Field", "Maelstrom", "Disruption Web",
  "Recall", "Lockdown", "Irradiate", "Defensive Matrix", "Mind Control", "Feedback", "Spawn Broodlings",
  "Hallucination",
];
const MEASURED = [
  "hit points lost", "swarm on the map", "left of it", "left of it", "shields lost", "left of it", "left of it",
  "web on the map", "pixels moved", "left of it", "left of it", "left of it", "unit taken", "hit points lost",
  "Broodlings", "copies",
];
const SPELLS: { caster: UnitType; order: number; whose: number; target: UnitType; atUnit: boolean; by: number }[] = [
  { caster: units.ProtossHighTemplar, order: orders.CastPsionicStorm, whose: FOE, target: units.TerranScienceVessel, atUnit: false, by: HP },
  { caster: units.ZergDefiler, order: orders.CastDarkSwarm, whose: FOE, target: units.ZergOverlord, atUnit: false, by: SWARM },
  { caster: units.ZergDefiler, order: orders.CastPlague, whose: FOE, target: units.TerranScienceVessel, atUnit: false, by: PLAGUE },
  { caster: units.ZergQueen, order: orders.CastEnsnare, whose: FOE, target: units.ZergOverlord, atUnit: false, by: ENSNARE },
  { caster: units.TerranScienceVessel, order: orders.CastEMPShockwave, whose: FOE, target: units.ProtossShuttle, atUnit: false, by: SHIELDS },
  { caster: units.ProtossArbiter, order: orders.CastStasisField, whose: FOE, target: units.ZergOverlord, atUnit: false, by: STASIS },
  { caster: units.ProtossDarkArchon, order: orders.CastMaelstrom, whose: FOE, target: units.ZergOverlord, atUnit: false, by: MAELSTROM },
  { caster: units.ProtossCorsair, order: orders.CastDisruptionWeb, whose: FOE, target: units.ZergOverlord, atUnit: false, by: WEB },
  { caster: units.ProtossArbiter, order: orders.CastRecall, whose: OWN, target: units.TerranMarine, atUnit: false, by: MOVED },
  { caster: units.TerranGhost, order: orders.CastLockdown, whose: FOE, target: units.TerranDropship, atUnit: true, by: LOCKDOWN },
  { caster: units.TerranScienceVessel, order: orders.CastIrradiate, whose: FOE, target: units.ZergOverlord, atUnit: true, by: IRRADIATE },
  { caster: units.TerranScienceVessel, order: orders.CastDefensiveMatrix, whose: OWN, target: units.TerranDropship, atUnit: true, by: MATRIX },
  { caster: units.ProtossDarkArchon, order: orders.CastMindControl, whose: FOE, target: units.TerranDropship, atUnit: true, by: TAKEN },
  { caster: units.ProtossDarkArchon, order: orders.CastFeedback, whose: FOE, target: units.TerranScienceVessel, atUnit: true, by: HP },
  { caster: units.ZergQueen, order: orders.CastSpawnBroodlings, whose: FOE, target: units.TerranMedic, atUnit: true, by: BROODLINGS },
  { caster: units.ProtossHighTemplar, order: orders.CastHallucination, whose: OWN, target: units.TerranDropship, atUnit: true, by: COPIES },
];
const ENERGY = 200;

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));

  /** The stop the tour is at, 0 for the page it opens with. */
  let at = 0;
  /** The stop whose numbers are in the game's tables now, 0 for none; and what was there before. */
  let written = 0;
  const before = [0, 0, 0, 0, 0, 0, 0];

  /** Called right before a stop writes a table: at its first write, keeps what the game has there. */
  function aboutToWrite() {
    if (written == 0) {
      TABLES.forEach(({ stop, addresses }) => {
        if (at == stop) addresses.forEach((address, i) => { before[i] = deaths(cell(address), NO_TYPE); });
      });
      written = at;
    }
  }

  /** What the stop wrote, as it was. Nothing is written when it had written nothing, nor any other stop's table. */
  function putBack() {
    TABLES.forEach(({ stop, addresses }) => {
      if (written == stop) addresses.forEach((address, i) => { setDeaths(cell(address), NO_TYPE, "set", before[i]); });
    });
    written = 0;
  }

  /** Whether the stop has made any unit. */
  let made = false;
  function clearUnits() {
    for (const u of unitsOf(P1)) u.remove();
    for (const u of unitsOf(P2)) u.remove();
    for (const u of allUnits({ type: units.DarkSwarm })) u.remove();
    for (const u of allUnits({ type: units.DisruptionWeb })) u.remove();
    made = false;
  }

  // What each stop found, as numbers: the lines are made from them, below.
  /** The place in the unit table of the last unit written to, on the screen beside the keys. */
  let lastPlace = 0;
  /** How far the stop has got: a line shows once its number is in. */
  let done = 0;
  /** Whether the stop has begun: its first two seconds are over. */
  let begun = false;
  /** What its numbers show, line by line: 1 the power, 2 that nothing came of it, 0 neither. */
  const shown = SPELLS.map(() => 0);
  const lost = [0, 0, 0, 0, 0, 0], lostBeside = [0, 0, 0, 0, 0, 0], lostOwn = [0, 0, 0, 0, 0, 0], timer = [0, 0, 0, 0, 0, 0];
  const hits = [0, 0, 0, 0, 0];
  let lived = 0, isGone = false, deathsCounted = 0, ghosts = 0;
  /** The unit's address was read back wrong, so nothing was tried (stops 3 and 5). */
  let isMissed = false;
  const got = SPELLS.map(() => 0), spent = SPELLS.map(() => 0), failed = SPELLS.map(() => 0);
  let works = 0, failures = 0;
  /** The set of buttons the card shows; how many frames after the change that was looked at, and first was the Probe's (-1: not yet). */
  let card = 0, cardFrames = 0, cardTaken = -1;
  let buttons = 0, order = 0, orderBefore = 0, stopped = 0;
  const partFrames = [0, 0, 0, 0], partMs = [0, 0, 0, 0];
  /** Stop 9, of each hold: the frames keyHeld() stayed true after the key was up, and those it was false on while the key was down. */
  const after = [0, 0, 0, 0, 0], late = [0, 0, 0, 0, 0];
  /** Gaps in the game's own table inside a hold, and the longest, in frames. */
  let gaps = 0, longest = 0;

  const verdict = (shows: number) => shows == 1 ? "\x07works" : shows == 2 ? "\x06NO EFFECT" : "\x03not clear";
  const asBefore = (now: number, first: number, not: string) => now == 0 || first == 0 ? "\x03not clear" : now == first ? "\x07as it was" : not;

  // Nine lines at the most: the stop's title, seven of its own, and the keys.
  ui.lines(P1, () => (
    <>
      <line color="yellow">{at == 0 ? "TrigScript game powers: 9 stops" : `STOP ${at} of 9: ${TITLES[at - 1]}`}</line>
      {at == 0 && <>
        <line>Start the recording, then press N. Each stop runs by itself.</line>
        <line>The sheet says what to look at. Leave the mouse alone</line>
        <line>until stop 5 asks for a click.</line>
        <line>B from here goes to stop 9.</line>
      </>}
      {at > 0 && !begun && <line>Begins in two seconds. N now goes past it, with nothing changed.</line>}
      {begun && at == 1 && <>
        <line>Hit points lost by the target / the enemy beside it / your SCVs</line>
        {done > 0 && <line>1 normal: {lost[0]} / {lostBeside[0]} / {lostOwn[0]}  (the rifle as it is)</line>}
        {done > 1 && <line>2 splash: {lost[1]} / {lostBeside[1]} / {lostOwn[1]}  {verdict(shown[1])}</line>}
        {done > 2 && <line>3 splash: {lost[2]} / {lostBeside[2]} / {lostOwn[2]}  {verdict(shown[2])}</line>}
        {done > 3 && <line>10 Ensnare: {lost[3]} / {lostBeside[3]} / {lostOwn[3]}, timer {timer[3]}  {verdict(shown[3])}</line>}
        {done > 4 && <line>4 Lockdown: {lost[4]} / {lostBeside[4]} / {lostOwn[4]}, timer {timer[4]}  {verdict(shown[4])}</line>}
        {done > 5 && <line>11 Plague: {lost[5]} / {lostBeside[5]} / {lostOwn[5]}, timer {timer[5]}  {verdict(shown[5])}</line>}
      </>}
      {begun && at == 2 && <>
        <line>What one hit of a Marine takes. The number for normal damage on a</line>
        <line>large unit is made 1024, four times its 256. A Medic is small.</line>
        {done > 0 && <line>Dropship, the table as it is: {hits[0]}</line>}
        {done > 1 && <line>Medic, the table as it is: {hits[1]}</line>}
        {done > 2 && <line>Dropship, four times: {hits[2]}  {verdict(shown[2])}</line>}
        {done > 3 && <line>Medic, not changed: {hits[3]}  {asBefore(hits[3], hits[1], "\x06CHANGED TOO")}</line>}
        {done > 4 && <line>Dropship, put back: {hits[4]}  {asBefore(hits[4], hits[0], "\x06NOT PUT BACK")}</line>}
      </>}
      {begun && at == 3 && <>
        <line>The Firebat is given 240 frames (10 seconds). The Ghost is not.</line>
        {isMissed ? <line color="red">Not tried: the script did not find the Firebat in memory.</line>
          : <line>{isGone ? "Gone after " : "Still there after "}{lived} frames{done > 0 ? `  ${verdict(shown[0])}` : ""}</line>}
        {isGone && <line>Counted as deaths of Player 1: {deathsCounted}</line>}
        {isGone && <line>The Ghost is {ghosts > 0 ? "\x07still there" : "\x06GONE TOO"}</line>}
      </>}
      {begun && at == 4 && <>
        {done < 16 && <line color="yellow">Now {done + 1} of 16: {SPELL_NAMES[done]}</line>}
        {done > 2 && <line>{SPELL_NAMES[done - 3]}: {got[done - 3]} {MEASURED[done - 3]}, energy {spent[done - 3]}  {verdict(shown[done - 3])}</line>}
        {done > 1 && <line>{SPELL_NAMES[done - 2]}: {got[done - 2]} {MEASURED[done - 2]}, energy {spent[done - 2]}  {verdict(shown[done - 2])}</line>}
        {done > 0 && <line>{SPELL_NAMES[done - 1]}: {got[done - 1]} {MEASURED[done - 1]}, energy {spent[done - 1]}  {verdict(shown[done - 1])}</line>}
        <line>So far {works} of {done} work</line>
        {failures > 0 && <line color="red">Not seen to work: {SPELL_NAMES[failed[0]]}{failures > 1 ? ", " : ""}{failures > 1 ? SPELL_NAMES[failed[1]] : ""}{failures > 2 ? ", " : ""}{failures > 2 ? SPELL_NAMES[failed[2]] : ""}</line>}
        {failures > 3 && <line color="red">and {SPELL_NAMES[failed[3]]}{failures > 4 ? ", " : ""}{failures > 4 ? SPELL_NAMES[failed[4]] : ""}{failures > 5 ? ", " : ""}{failures > 5 ? SPELL_NAMES[failed[5]] : ""}{failures > 6 ? " and more" : ""}</line>}
      </>}
      {begun && at == 5 && <>
        <line>The first 3 seconds: a Marine's own buttons.</line>
        {done > 0 && <line>{isMissed ? "\x06Not tried: the script did not find the Marine in memory."
          : cardTaken >= 0 ? `The card took the Probe's set, ${cardTaken} frames after the change  \x07works`
          : card == units.None ? "No unit's card is shown: click the Marine. If this stays, your eyes have to say."
          : `Not yet, the card shows set ${card}: click the Marine again.`}</line>}
        {done > 0 && <line>Is there a Gather button (G)? Click it, then a mineral field.</line>}
        {done > 0 && <line>What does the game answer?</line>}
        {done > 0 && <line>Then select the other Marine: are its buttons a Marine's?</line>}
        {done > 0 && <line>The Marine's order: {order}{orderBefore > 0 ? `, the one before: ${orderBefore}` : ""}</line>}
      </>}
      {begun && at == 6 && <>
        <line>The first 3 seconds: a Firebat's own buttons.</line>
        {done > 0 && <line>Written: {buttons} buttons for every Firebat. Your eyes decide.</line>}
        {done > 0 && <line>Which buttons are there now, and are they lit or grey?</line>}
        {done > 0 && <line>No change? Click the other Firebat, then this one again.</line>}
        {done > 0 && <line>Click Attack, then the ground.</line>}
        {done > 0 && <line>The Firebat's order: {order}{orderBefore > 0 ? `, the one before: ${orderBefore}` : ""}</line>}
      </>}
      {begun && at == 7 && <>
        <line>The first 3 seconds: a Marine's own buttons.</line>
        {done > 0 && <line>Has the second button Psionic Storm's picture now? Point at it:</line>}
        {done > 0 && <line>does the text say Gather? Which key does it name?</line>}
        {done > 0 && <line>No change? Click the other Marine, then this one again.</line>}
        {done > 0 && <line>The Marine walks to and fro. Does a click on the button stop it?</line>}
        {stopped > 0 && <line>Stopped {stopped} {stopped == 1 ? "time" : "times"}, by the button or its key. It walks on by itself.</line>}
      </>}
      {begun && at == 8 && <>
        <line>A Dropship flies to and fro. Watch its pace.</line>
        <line>As it is: {partFrames[0]} frames{done > 0 && partMs[0] > 0 ? `, ${partMs[0]} ms each` : ""}</line>
        {done > 0 && <line>Half speed: {partFrames[1]} frames{done > 1 && partMs[0] > 0 ? `, ${partMs[1]} ms each  ${verdict(shown[1])}` : ""}</line>}
        {done > 1 && <line>Double speed: {partFrames[2]} frames{done > 2 && partMs[0] > 0 ? `, ${partMs[2]} ms each  ${verdict(shown[2])}` : ""}</line>}
        {done > 2 && <line>Put back: {partFrames[3]} frames{done > 3 && partMs[0] > 0 ? `, ${partMs[3]} ms each` : ""}</line>}
        {done > 0 && partMs[0] <= 0 && <line>The clock cannot be read here: the recording has to say.</line>}
      </>}
      {begun && at == 9 && <>
        <line>Hold D for about two seconds, let go, wait a second. Five times.</line>
        {done > 0 && <line>Holds so far: {done}{done > 4 ? "  \x07enough, N goes on" : ""}</line>}
        {done > 0 && <line>Still held after letting go, frames: {after[0]}{done > 1 ? `, ${after[1]}` : ""}{done > 2 ? `, ${after[2]}` : ""}{done > 3 ? `, ${after[3]}` : ""}{done > 4 ? `, ${after[4]}` : ""}</line>}
        {done > 0 && <line>Not held while it was down, frames: {late[0]}{done > 1 ? `, ${late[1]}` : ""}{done > 2 ? `, ${late[2]}` : ""}{done > 3 ? `, ${late[3]}` : ""}{done > 4 ? `, ${late[4]}` : ""}</line>}
        {done > 0 && <line>Gaps in the game's own table: {gaps}, the longest {longest} frames</line>}
      </>}
      <line color="yellow">N next stop   B back   R again{lastPlace > 0 ? `   (unit ${lastPlace})` : ""}</line>
    </>
  ));

  function show(x: number, y: number) {
    centerLocation(VIEW, x, y, 64, 64);
    centerView(VIEW);
  }

  function make(owner: number, type: UnitType, x: number, y: number) {
    made = true;
    centerLocation(SPOT, x, y, 64, 64);
    if (owner == OWN) createUnit(P1, type, 1, SPOT); else createUnit(P2, type, 1, SPOT);
  }

  function walkToAndFro(u: Unit, x: number, y: number) {
    centerLocation(SPOT, x, y, 64, 64);
    u.order("patrol", SPOT);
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

  /* ── 1: what a rifle's hit does ── */

  async function weaponEffects() {
    const x = 512, y = 512;
    show(x, y);
    while (done < EFFECTS.length) {
      clearUnits();
      await wait(4);
      aboutToWrite();
      setDeaths(cell(EFFECT), NO_TYPE, "set", (before[0] & -0x100) + EFFECTS[done]);
      SPLASH.forEach((address, k) => { setDeaths(cell(address), NO_TYPE, "set", (before[k + 1] & -0x10000) + 48 + 24 * k); });
      // The target is an enemy Dropship, an Overlord beside it, two of the shooter's own SCVs under them; the Marine
      // stands out of the splash. None but the Marine can shoot.
      make(FOE, units.TerranDropship, x, y);
      make(FOE, units.ZergOverlord, x + 40, y);
      make(OWN, units.TerranSCV, x, y - 24);
      make(OWN, units.TerranSCV, x, y + 24);
      make(OWN, units.TerranMarine, x - 120, y);
      await wait(72);
      let target = 0, beside = 0, own = 0;
      timer[done] = 0;
      for (const u of allUnits()) {
        const type = u.type, hp = u.hp;
        if (type == units.TerranDropship) {
          target = 150 - hp;
          timer[done] = EFFECTS[done] == 10 ? u.ensnare : EFFECTS[done] == 4 ? u.lockdown : u.plague;
        } else if (type == units.ZergOverlord) beside = 200 - hp;
        else if (type == units.TerranSCV) own += 60 - hp;
      }
      lost[done] = target;
      lostBeside[done] = beside;
      lostOwn[done] = own;
      // The rifle as it is hurts the target alone: a hit that still does says that the number written did nothing.
      const isWhole = lostBeside[0] == 0 && lostOwn[0] == 0;
      const took = EFFECTS[done] == 2 ? isWhole && target > 0 && beside > 0 && own > 0
        : EFFECTS[done] == 3 ? isWhole && target > 0 && beside > 0 && own == 0
        : timer[done] > 0;
      shown[done] = took ? 1 : target > 0 && beside == 0 && own == 0 ? 2 : 0;
      done++;
      await wait(24);
    }
    putBack();
  }

  /* ── 2: the damage table ── */

  /** One hit of a Marine on an enemy Dropship or Medic: the hit points it took, in the next place of `hits`. */
  async function oneHit(isLarge: boolean) {
    const x = 1400, y = 512;
    clearUnits();
    await wait(4);
    make(FOE, isLarge ? units.TerranDropship : units.TerranMedic, x + 60, y);
    make(OWN, units.TerranMarine, x - 60, y);
    await wait(2);
    let hit = 0, waited = 0;
    const full = isLarge ? 150 : 60;
    while (waited < 96 && hit == 0) {
      for (const u of unitsOf(P2)) hit = full - u.hp;
      await wait(1);
      waited++;
    }
    hits[done] = hit;
    if (done == 2) shown[2] = hits[0] == 0 || hit < hits[0] ? 0 : hit > hits[0] ? 1 : 2;
    done++;
    await wait(24);
  }

  async function damageTable() {
    show(1400, 512);
    while (done < 5) {
      if (done == 2) {
        aboutToWrite();
        setDeaths(cell(NORMAL_ON_LARGE), NO_TYPE, "set", 1024);
      }
      if (done == 4) putBack();
      await oneHit(done % 2 == 0);
    }
  }

  /* ── 3: a unit with its time counted down ── */

  async function timedLife() {
    const x = 2300, y = 512;
    show(x, y);
    make(OWN, units.TerranFirebat, x - 48, y);
    make(OWN, units.TerranGhost, x + 48, y);
    await wait(24);
    const died = deaths(P1, units.TerranFirebat);
    const firebat = first({ owner: P1, type: units.TerranFirebat });
    // (How long a unit has to live: 16 bits at +0x110, 0 for one that lives on.)
    isMissed = true;
    if (firebat) {
      lastPlace = placeOf(pick(firebat));
      isMissed = !reaches(lastPlace, firebat);
    }
    if (!isMissed) {
      addTo(lastPlace, 0x110, 240);
      while (countUnits(P1, units.TerranFirebat) > 0 && lived < 400) {
        await wait(1);
        lived++;
      }
      isGone = countUnits(P1, units.TerranFirebat) == 0;
      shown[0] = !isGone ? 2 : lived >= 232 && lived <= 248 ? 1 : 0;
    }
    deathsCounted = deaths(P1, units.TerranFirebat) - died;
    ghosts = countUnits(P1, units.TerranGhost);
    done = 1;
  }

  /* ── 4: spells by an order written into the caster ── */

  async function spells() {
    while (done < SPELLS.length) {
      const i = done;
      const x = 480 + i % 4 * 704, y = 1000 + Math.floor(i / 4) * 440, by = SPELLS[i].by;
      clearUnits();
      show(x, y);
      await wait(6);
      make(OWN, SPELLS[i].caster, x - 96, y);
      make(SPELLS[i].whose, SPELLS[i].target, x + 96, y);
      // (A Dark Archon takes no order until its birth is over, about 15 frames.)
      await wait(40);
      let caster: Unit | null = null, target: Unit | null = null;
      for (const u of allUnits()) {
        const type = u.type;
        if (type == SPELLS[i].caster) caster = u;
        else if (type == SPELLS[i].target) target = u;
      }
      let found = 0, most = 0, isGiven = false;
      if (caster) if (target) {
        const hp = target.hp, shields = target.shields, wasX = target.x, wasY = target.y;
        const aimedAt = pick(target);
        isGiven = reaches(placeOf(aimedAt), target);
        lastPlace = placeOf(pick(caster));
        if (!reaches(lastPlace, caster)) isGiven = false;
        caster.energy = ENERGY;
        target.energy = 100;
        if (isGiven) giveOrder(lastPlace, SPELLS[i].order, wasX + wasY * 65536, SPELLS[i].atUnit ? aimedAt : 0);
        // (The most of its energy that was gone, since it grows back.)
        let waited = 0;
        while (waited < 80) {
          await wait(1);
          if (ENERGY - caster.energy > most) most = ENERGY - caster.energy;
          waited++;
        }
        found = by == HP ? hp - target.hp
          : by == SHIELDS ? shields - target.shields
          : by == PLAGUE ? target.plague
          : by == ENSNARE ? target.ensnare
          : by == STASIS ? target.stasis
          : by == LOCKDOWN ? target.lockdown
          : by == IRRADIATE ? target.irradiate
          : by == MAELSTROM ? target.maelstrom
          : by == MATRIX ? target.matrix
          : by == TAKEN ? (target.owner == P1 ? 1 : 0)
          : by == MOVED ? Math.abs(target.x - wasX) + Math.abs(target.y - wasY)
          : by == BROODLINGS ? countUnits(P1, units.ZergBroodling)
          : 0;
        if (by == COPIES) for (const u of unitsOf(P1, { type: units.TerranDropship })) if (u.hallucinated) found++;
        if (by == SWARM) for (const u of allUnits({ type: units.DarkSwarm })) found++;
        if (by == WEB) for (const u of allUnits({ type: units.DisruptionWeb })) found++;
      }
      // (Recalled is far: a Marine may step aside by itself.)
      if (by == MOVED && found < 64) found = 0;
      got[i] = found;
      spent[i] = most;
      // (Energy gone and nothing to show for it: something came of the order, and the picture has to say what.)
      shown[i] = !isGiven ? 0 : found > 0 ? 1 : most == 0 ? 2 : 0;
      if (shown[i] == 1) works++;
      else { failed[failures] = i; failures++; }
      done++;
    }
  }

  /* ── 5: one unit with another type's buttons ── */

  async function oneUnitsButtons() {
    const x = 400, y = 2800;
    show(x, y);
    make(OWN, units.TerranMarine, x - 32, y);
    await wait(12);
    const marine = first({ owner: P1, type: units.TerranMarine });
    make(OWN, units.TerranMarine, x - 32, y + 80);
    if (marine) {
      const address = pick(marine);
      await wait(72);
      // (A unit's set of buttons: 16 bits at +0x94, 0 for a Marine.)
      lastPlace = placeOf(address);
      isMissed = !reaches(lastPlace, marine);
      if (!isMissed) addTo(lastPlace, 0x94, units.ProtossProbe);
      pick(marine);
      await wait(1);
      cardFrames = 1;
      card = local.card.buttonSet;
      done = 1;
      await watchOrders(marine);
    }
  }

  /** The unit's order and the one before it, and at stop 5 the card's set, for as long as the stop runs. */
  async function watchOrders(unit: Unit) {
    order = unit.orderId;
    while (true) {
      const now = unit.orderId;
      if (now != order) { orderBefore = order; order = now; }
      if (at == 5) {
        // (The card may be drawn again only when a person clicks: it is looked at for as long as the stop lasts.)
        card = local.card.buttonSet;
        if (cardTaken < 0 && !isMissed && card == units.ProtossProbe) cardTaken = cardFrames;
        cardFrames++;
      }
      await wait(1);
    }
  }

  /* ── 6: a whole type with another's buttons ── */

  async function aTypesButtons() {
    const x = 1200, y = 2800;
    show(x, y);
    make(OWN, units.TerranFirebat, x - 32, y);
    await wait(12);
    const firebat = first({ owner: P1, type: units.TerranFirebat });
    make(OWN, units.TerranFirebat, x - 32, y + 80);
    if (firebat) {
      pick(firebat);
      await wait(72);
      aboutToWrite();
      setDeaths(cell(FIREBAT_SET), NO_TYPE, "set", deaths(cell(VESSEL_SET), NO_TYPE));
      setDeaths(cell(FIREBAT_SET + 4), NO_TYPE, "set", deaths(cell(VESSEL_SET + 4), NO_TYPE));
      pick(firebat);
      await wait(24);
      buttons = deaths(cell(FIREBAT_SET), NO_TYPE);
      done = 1;
      await watchOrders(firebat);
    }
  }

  /* ── 7: one button changed where it is ── */

  async function oneButton() {
    const x = 1904, y = 2800;
    show(x, y);
    make(OWN, units.TerranMarine, x - 96, y);
    await wait(12);
    const marine = first({ owner: P1, type: units.TerranMarine });
    make(OWN, units.TerranMarine, x - 96, y + 80);
    if (marine) {
      pick(marine);
      await wait(72);
      // Its picture Psionic Storm's (275), its text Gather's (675, with G for its key); its place and what it does as they were.
      aboutToWrite();
      setDeaths(cell(STOP_BUTTON), NO_TYPE, "set", (before[0] & 0xffff) + 275 * 65536);
      setDeaths(cell(STOP_BUTTON + 16), NO_TYPE, "set", (before[1] & -0x10000) + 675);
      pick(marine);
      done = 1;
      while (true) {
        walkToAndFro(marine, marine.x > x ? x - 96 : x + 96, y);
        let waited = 0;
        while (marine.orderId != orders.Patrol && waited < 12) { await wait(1); waited++; }
        if (marine.orderId == orders.Patrol) {
          while (marine.orderId == orders.Patrol) await wait(1);
          // (Another order, a click on the ground or on Move, says nothing of the button.)
          const now = marine.orderId;
          if (now == orders.Stop || now == orders.Guard || now == orders.PlayerGuard) stopped++;
        }
        await wait(72);
      }
    }
  }

  /* ── 8: how long a frame lasts ── */

  /** Every speed's milliseconds a frame doubled, or halved. */
  function setFrameTimes(half: boolean) {
    FRAME_TIMES.forEach((address, i) => {
      if (half) setDeaths(cell(address), NO_TYPE, "set", MS_A_FRAME[i] * 2);
      else setDeaths(cell(address), NO_TYPE, "set", Math.floor(MS_A_FRAME[i] / 2));
    });
  }

  async function frameTimeTable() {
    const x = 2560, y = 2800;
    show(x, y);
    make(OWN, units.TerranDropship, x - 192, y);
    await wait(4);
    const dropship = first({ owner: P1, type: units.TerranDropship });
    if (dropship) walkToAndFro(dropship, x + 192, y);
    while (done < PART_FRAMES.length) {
      if (done == 1) { aboutToWrite(); setFrameTimes(true); }
      if (done == 2) setFrameTimes(false);
      if (done == 3) putBack();
      // (The computer's clock is kept as minus the milliseconds.)
      const from = deaths(cell(CLOCK), NO_TYPE);
      let frame = 0;
      while (frame < PART_FRAMES[done]) {
        await wait(1);
        frame++;
        if (frame % 8 == 0) partFrames[done] = frame;
      }
      partMs[done] = Math.floor((from - deaths(cell(CLOCK), NO_TYPE)) / PART_FRAMES[done]);
      // (As long as before, give or take a seventh, is no effect; a computer that cannot keep up with double speed may land between.)
      if (done == 1) shown[1] = partMs[1] * 2 > partMs[0] * 3 ? 1 : Math.abs(partMs[1] - partMs[0]) * 7 <= partMs[0] ? 2 : 0;
      if (done == 2) shown[2] = partMs[2] * 4 < partMs[0] * 3 ? 1 : Math.abs(partMs[2] - partMs[0]) * 7 <= partMs[0] ? 2 : 0;
      done++;
    }
  }

  /* ── 9: a key held down ── */

  /** The game's own table of keys beside keyHeld(), frame by frame. */
  async function heldKey() {
    let up = 0, isHold = false, tail = 0, missed = 0;
    while (done < 5) {
      const isDown = (deaths(cell(KEYS_FROM_D), NO_TYPE) & 0xff) != 0, isHeld = keyHeld(P1, "D");
      if (isDown) {
        if (isHold && up > 0) {
          gaps++;
          if (up > longest) longest = up;
        }
        isHold = true;
        up = 0;
        tail = 0;
        if (!isHeld) missed++;
      } else if (isHold) {
        up++;
        if (isHeld) tail = up;
        if (up == LET_GO) {
          after[done] = tail;
          late[done] = missed;
          done++;
          isHold = false;
          missed = 0;
        }
      }
      await wait(1);
    }
  }

  async function runStop() {
    if (at > 0) {
      await wait(BEFORE_A_STOP);
      begun = true;
    }
    if (at == 1) await weaponEffects();
    else if (at == 2) await damageTable();
    else if (at == 3) await timedLife();
    else if (at == 4) await spells();
    else if (at == 5) await oneUnitsButtons();
    else if (at == 6) await aTypesButtons();
    else if (at == 7) await oneButton();
    else if (at == 8) await frameTimeTable();
    else if (at == 9) await heldKey();
    // What it found stays on the screen until a key is pressed.
    while (true) await wait(1);
  }

  while (true) {
    try {
      await runStop();
    } catch {
      const by = step;
      step = -1;
      putBack();
      if (made) clearUnits();
      begun = false;
      done = 0;
      lived = 0;
      isGone = false;
      isMissed = false;
      cardTaken = -1;
      stopped = 0;
      works = 0;
      failures = 0;
      orderBefore = 0;
      gaps = 0;
      longest = 0;
      for (let i = 0; i < 4; i++) { partFrames[i] = 0; partMs[i] = 0; }
      lastPlace = 0;
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour" });

/** The lifted game's memory, null in the simulator, which has units and keys and none of the powers. */
interface Memory { getUint32(at: number, little: true): number; setUint32(at: number, value: number, little: true): void; getUint8(at: number): number; setUint8(at: number, value: number): void; setUint16(at: number, value: number, little: true): void }
const memoryOf = (sim: unknown) => (sim as { game?: { m?: Memory } }).game?.m ?? null;
/** A stop's frames, from its key to the last line it prints by itself. */
const STOP_FRAMES = [760, 700, 330, 16 * 130, 160, 160, 160, 1160];
/** The places in the unit table of the units with this order. */
const withOrder = (m: Memory, order: number) => Array.from({ length: 64 }, (_, i) => UNIT_TABLE + UNIT_BYTES * (1636 + i)).filter((unit) => m.getUint8(unit + 0x4d) == order);

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 9`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(9);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
});
test("every stop that can say so says that it works", (sim) => {
  if (!memoryOf(sim)) return;
  sim.frames(20);
  for (const count of STOP_FRAMES) sim.press("N").frames(count);
  const lines = sim.printed();
  expect(lines.filter((line) => /NO EFFECT|not clear|NOT PUT BACK|CHANGED TOO|GONE TOO|Not tried/.test(line)).join()).toBe("");
  for (const line of ["2 splash: 15 / 17 / 36  works", "3 splash: 15 / 17 / 0  works", "Dropship, four times: 20  works", "Gone after 240 frames  works", "So far 16 of 16 work"]) expect(lines.some((l) => l.includes(line))).toBe(true);
});
test("no stop says works where there are no powers", (sim) => {
  if (memoryOf(sim)) return;
  sim.frames(20);
  for (const count of STOP_FRAMES) sim.press("N").frames(count + 100);
  expect(sim.printed().filter((line) => line.includes("works")).join()).toBe("");
});
test("leaving the first page, or a stop in its first second, writes no table", (sim) => {
  const m = memoryOf(sim);
  if (!m) return;
  sim.frames(20);
  // (A bit of each dword turned: one that is put back, though its stop never wrote it, loses the bit.)
  const all = TABLES.flatMap((t) => t.addresses);
  const turned = all.map((address) => (m.getUint32(address, true) ^ 4) >>> 0);
  all.forEach((address, i) => m.setUint32(address, turned[i], true));
  const isTurned = () => expect(all.map((address) => m.getUint32(address, true)).join()).toBe(turned.join());
  for (const key of ["N", "N", "R", "N", "N", "N", "N", "N", "N", "N", "B"] as const) { sim.press(key).frames(24); isTurned(); }
});
test("leaving a stop puts back what it wrote, and nothing else", (sim) => {
  const m = memoryOf(sim);
  if (!m) return;
  sim.frames(20);
  const all = TABLES.flatMap((t) => t.addresses.map((address) => ({ stop: t.stop, address })));
  const own = all.map(({ address }) => m.getUint32(address, true));
  // Frames until the stop has written its table (stop 1: its second effect, the first being the rifle's own); the stops between, passed in their first second.
  const wrote = [200, 180, 0, 0, 0, 160, 160, 320];
  for (let stop = 1; stop <= STOPS; stop++) {
    sim.press("N").frames(wrote[stop - 1] || 20);
    const now = all.map(({ address }) => m.getUint32(address, true));
    expect(`${stop}: ${all.filter((_, i) => now[i] != own[i]).map((d) => d.stop).join()}`).toBe(`${stop}: ${all.filter((d) => d.stop == stop).map((d) => d.stop).join()}`);
    all.forEach((d, i) => { if (d.stop != stop) m.setUint32(d.address, (own[i] ^ 4) >>> 0, true); });
    sim.press("R").frames(10);
    expect(`${stop}: ${all.map((d) => m.getUint32(d.address, true)).join()}`).toBe(`${stop}: ${all.map((d, i) => d.stop == stop ? own[i] : (own[i] ^ 4) >>> 0).join()}`);
    all.forEach((d, i) => m.setUint32(d.address, own[i], true));
  }
});
test("the unit's time taken away again: the Firebat is still there", (sim) => {
  const m = memoryOf(sim);
  if (!m) return;
  sim.frames(20);
  for (let i = 0; i < 3; i++) sim.press("N").frames(12);
  sim.frames(70);
  for (let k = 0; k < 420; k++) {
    for (let place = 1636; place < 1700; place++) m.setUint16(UNIT_TABLE + UNIT_BYTES * place + 0x110, 0, true);
    sim.frames(1);
  }
  expect(sim.printed().filter((line) => /Gone after|NO EFFECT/.test(line)).join()).toBe("Still there after 400 frames  NO EFFECT");
});
test("the card drawn again only after a click still works", (sim) => {
  const m = memoryOf(sim);
  if (!m) return;
  const CARD = 0x68c14c;
  sim.frames(20);
  for (let i = 0; i < 5; i++) sim.press("N").frames(12);
  for (let k = 0; k < 250; k++) { m.setUint16(CARD, k < 200 ? 0 : 64, true); sim.frames(1); }
  const said = sim.printed().filter((line) => /Not yet|The card/.test(line));
  expect(said[0]).toBe("Not yet, the card shows set 0: click the Marine again.");
  expect(/^The card took the Probe's set, \d+ frames after the change  works$/.test(said[said.length - 1])).toBe(true);
});
test("stops 6 and 7 leave it to the eyes, and only a stop counts at 7", (sim) => {
  const m = memoryOf(sim);
  if (!m) return;
  const order = (from: number, to: number) => withOrder(m, from).forEach((unit) => { m.setUint8(unit + 0x4d, to); m.setUint8(unit + 0x4e, 0); });
  sim.frames(20);
  for (let i = 0; i < 6; i++) sim.press("N").frames(12);
  sim.frames(150).press("N").frames(170);
  expect(withOrder(m, orders.Patrol).length).toBe(1);
  order(orders.Patrol, orders.Move);
  sim.frames(100);
  // (It walks again by itself, and nothing was counted.)
  expect(withOrder(m, orders.Patrol).length).toBe(1);
  expect(sim.printed().some((line) => line.includes("Stopped"))).toBe(false);
  order(orders.Patrol, orders.Stop);
  sim.frames(100);
  expect(withOrder(m, orders.Patrol).length).toBe(1);
  const lines = sim.printed();
  expect(lines.some((line) => line.includes("Stopped 1 time, by the button or its key."))).toBe(true);
  expect(lines.filter((line) => /works|NO EFFECT/.test(line)).join()).toBe("");
});
test("a key held five times: what keyHeld() adds after it", (sim) => {
  if (!memoryOf(sim)) return;
  sim.frames(20);
  sim.press("B").frames(80);
  for (let hold = 0; hold < 5; hold++) {
    for (let i = 0; i < 20; i++) sim.press("D").frames(1);
    sim.frames(30);
  }
  // (keyHeld() is two frames behind the table, so what it adds to a hold is the first number less the second: one frame
  // here, two in the simulator. What Remastered says is what the stop is for.)
  const lines = sim.printed();
  for (const line of ["Holds so far: 5  enough", "Still held after letting go, frames: 3, 3, 3, 3, 3", "Not held while it was down, frames: 2, 2, 2, 2, 2", "Gaps in the game's own table: 0"]) expect(lines.some((l) => l.includes(line))).toBe(true);
});
