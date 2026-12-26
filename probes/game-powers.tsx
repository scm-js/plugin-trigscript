// Powers of the game a map might use, a probe to play in Remastered (docs/v4-plan.md, "What the game lets a map do").
// Eight stops, after a page that waits: N goes to the next, B back, R runs the stop again. Leaving a stop puts back every value it wrote and
// removes its units. Each stop measures what it did in memory and says "works" or "NO EFFECT"; what only a person can
// see is asked in probes/answers/game-powers.txt. What might end the game comes last.
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/game-powers-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/game-powers-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript game powers" npx tsx scripts/build-fixture.mts probes/game-powers.tsx fixtures/eud/trigscript-game-powers.scx fixtures/eud/game-powers-base.scx
//
// Its tests (every stop run through, in the lifted game beside the simulator, which has none of these powers):
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-powers.tsx fixtures/eud/game-powers-base.scx
import { program, on, sleep, nextFrame, frames, centerLocation, centerView, reserveLocation, createUnit, countUnits, unitsOf, allUnits, first, select, local, deaths, setDeaths, ui, units, orders, P1, P2, test, expect, type Player, type Unit, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made or sent");
const STOPS = 8;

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

/**
 * An order of Player 1's unit, as its own command would leave it: the point, the unit it is aimed at (0: none), the
 * order. Gives the unit's place: the write went nowhere if that is outside RUNS.
 */
function giveOrder(unit: number, order: number, at: number, target: number): number {
  const place = Math.floor((unit - UNIT_TABLE) / UNIT_BYTES);
  RUNS.forEach((from) => {
    if (place >= from && place < from + 32) {
      setDeaths(field(from, 0x58), (7 * (place - from)) as UnitType, "set", at);
      setDeaths(field(from, 0x5c), (7 * (place - from)) as UnitType, "set", target);
      // (The dword holds the owner, 0 for Player 1, the order and the order's state, back to its start.)
      setDeaths(field(from, 0x4c), (7 * (place - from)) as UnitType, "set", order * 256);
    }
  });
  return place;
}

/** Added to the low 16 bits of a dword of a unit's that are 0 there: the other 16 keep what they hold. Its place too. */
function addTo(unit: number, offset: 0x94 | 0x110, value: number): number {
  const place = Math.floor((unit - UNIT_TABLE) / UNIT_BYTES);
  RUNS.forEach((from) => {
    if (place >= from && place < from + 32) {
      if (offset == 0x94) setDeaths(field(from, 0x94), (7 * (place - from)) as UnitType, "add", value);
      else setDeaths(field(from, 0x110), (7 * (place - from)) as UnitType, "add", value);
    }
  });
  return place;
}

const TITLES = [
  "a rifle with other effects", "the damage table", "a unit that lives 240 frames", "16 spells, nothing researched",
  "one Marine with a Probe's buttons", "every Firebat with a Science Vessel's buttons", "the Stop button changed",
  "how long a frame lasts",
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

  // The game's own values, before any stop has written one.
  const effect = deaths(cell(EFFECT), NO_TYPE);
  const splash = [0, 0, 0];
  SPLASH.forEach((address, i) => { splash[i] = deaths(cell(address), NO_TYPE); });
  const normalOnLarge = deaths(cell(NORMAL_ON_LARGE), NO_TYPE);
  const firebatButtons = deaths(cell(FIREBAT_SET), NO_TYPE), firebatFirst = deaths(cell(FIREBAT_SET + 4), NO_TYPE);
  const stopLooks = deaths(cell(STOP_BUTTON), NO_TYPE), stopText = deaths(cell(STOP_BUTTON + 16), NO_TYPE);
  const frameTimes = [0, 0, 0, 0, 0, 0, 0];
  FRAME_TIMES.forEach((address, i) => { frameTimes[i] = deaths(cell(address), NO_TYPE); });

  function putEverythingBack() {
    setDeaths(cell(EFFECT), NO_TYPE, "set", effect);
    SPLASH.forEach((address, i) => { setDeaths(cell(address), NO_TYPE, "set", splash[i]); });
    setDeaths(cell(NORMAL_ON_LARGE), NO_TYPE, "set", normalOnLarge);
    setDeaths(cell(FIREBAT_SET), NO_TYPE, "set", firebatButtons);
    setDeaths(cell(FIREBAT_SET + 4), NO_TYPE, "set", firebatFirst);
    setDeaths(cell(STOP_BUTTON), NO_TYPE, "set", stopLooks);
    setDeaths(cell(STOP_BUTTON + 16), NO_TYPE, "set", stopText);
    FRAME_TIMES.forEach((address, i) => { setDeaths(cell(address), NO_TYPE, "set", frameTimes[i]); });
  }

  function clearUnits() {
    for (const u of unitsOf(P1)) u.remove();
    for (const u of unitsOf(P2)) u.remove();
    for (const u of allUnits({ type: units.DarkSwarm })) u.remove();
    for (const u of allUnits({ type: units.DisruptionWeb })) u.remove();
  }

  // What each stop found, as numbers: the lines are made from them, below.
  let at = 0;
  /** The place in the unit table of the last unit written to, on the screen beside the keys. */
  let lastPlace = 0;
  /** How far the stop has got: a line shows once its number is in. */
  let done = 0;
  const lost = [0, 0, 0, 0, 0, 0], lostBeside = [0, 0, 0, 0, 0, 0], lostOwn = [0, 0, 0, 0, 0, 0], timer = [0, 0, 0, 0, 0, 0];
  const hits = [0, 0, 0, 0, 0];
  let lived = 0, deathsCounted = 0, ghosts = 0;
  const got = SPELLS.map(() => 0), spent = SPELLS.map(() => 0), failed = SPELLS.map(() => 0);
  let works = 0, failures = 0;
  let cardBefore = 0, cardAfter = 0, buttons = 0, order = 0, orderBefore = 0;
  const partFrames = [0, 0, 0, 0], partMs = [0, 0, 0, 0];

  const verdict = (works: boolean) => works ? "\x07works" : "\x06NO EFFECT";

  // Nine lines at the most: the stop's title, seven of its own, and the keys.
  ui.lines(P1, () => (
    <>
      <line color="yellow">{at == 0 ? "TrigScript game powers: 8 stops" : `STOP ${at} of 8: ${TITLES[at - 1]}`}</line>
      {at == 0 && <>
        <line>Start the recording, then press N. Each stop runs by itself.</line>
        <line>The sheet says what to look at. Leave the mouse alone</line>
        <line>until stop 5 asks for a click.</line>
        <line>B from here goes to stop 8.</line>
      </>}
      {at == 1 && <>
        <line>Hit points lost by the target / the enemy beside it / your SCVs</line>
        {done > 0 && <line>1 normal: {lost[0]} / {lostBeside[0]} / {lostOwn[0]}  {verdict(lost[0] > 0)}</line>}
        {done > 1 && <line>2 splash: {lost[1]} / {lostBeside[1]} / {lostOwn[1]}  {verdict(lostBeside[1] > 0)}</line>}
        {done > 2 && <line>3 splash: {lost[2]} / {lostBeside[2]} / {lostOwn[2]}  {verdict(lostBeside[2] > 0)}</line>}
        {done > 3 && <line>10 Ensnare: {lost[3]} / {lostBeside[3]} / {lostOwn[3]}, timer {timer[3]}  {verdict(timer[3] > 0)}</line>}
        {done > 4 && <line>4 Lockdown: {lost[4]} / {lostBeside[4]} / {lostOwn[4]}, timer {timer[4]}  {verdict(timer[4] > 0)}</line>}
        {done > 5 && <line>11 Plague: {lost[5]} / {lostBeside[5]} / {lostOwn[5]}, timer {timer[5]}  {verdict(timer[5] > 0)}</line>}
      </>}
      {at == 2 && <>
        <line>What one hit of a Marine takes. The number for normal damage on a</line>
        <line>large unit is made 1024, four times its 256. A Medic is small.</line>
        {done > 0 && <line>Dropship, the table as it is: {hits[0]}</line>}
        {done > 1 && <line>Medic, the table as it is: {hits[1]}</line>}
        {done > 2 && <line>Dropship, four times: {hits[2]}  {verdict(hits[2] > hits[0])}</line>}
        {done > 3 && <line>Medic, not changed: {hits[3]}  {hits[3] == hits[1] ? "\x07as it was" : "\x06CHANGED TOO"}</line>}
        {done > 4 && <line>Dropship, put back: {hits[4]}  {hits[4] == hits[0] ? "\x07as it was" : "\x06NOT PUT BACK"}</line>}
      </>}
      {at == 3 && <>
        <line>The Firebat is given 240 frames (10 seconds). The Ghost is not.</line>
        <line>{done > 0 ? "Gone after " : "Still there after "}{lived} frames  {done > 0 ? verdict(lived >= 232 && lived <= 248) : ""}</line>
        {done > 0 && <line>Counted as deaths of Player 1: {deathsCounted}</line>}
        {done > 0 && <line>The Ghost is {ghosts > 0 ? "\x07still there" : "\x06GONE TOO"}</line>}
      </>}
      {at == 4 && <>
        {done < 16 && <line color="yellow">Now {done + 1} of 16: {SPELL_NAMES[done]}</line>}
        {done > 2 && <line>{SPELL_NAMES[done - 3]}: {got[done - 3]} {MEASURED[done - 3]}, energy {spent[done - 3]}  {verdict(got[done - 3] > 0)}</line>}
        {done > 1 && <line>{SPELL_NAMES[done - 2]}: {got[done - 2]} {MEASURED[done - 2]}, energy {spent[done - 2]}  {verdict(got[done - 2] > 0)}</line>}
        {done > 0 && <line>{SPELL_NAMES[done - 1]}: {got[done - 1]} {MEASURED[done - 1]}, energy {spent[done - 1]}  {verdict(got[done - 1] > 0)}</line>}
        <line>So far {works} of {done} work</line>
        {failures > 0 && <line color="red">NO EFFECT: {SPELL_NAMES[failed[0]]}{failures > 1 ? ", " : ""}{failures > 1 ? SPELL_NAMES[failed[1]] : ""}{failures > 2 ? ", " : ""}{failures > 2 ? SPELL_NAMES[failed[2]] : ""}</line>}
        {failures > 3 && <line color="red">and {SPELL_NAMES[failed[3]]}{failures > 4 ? ", " : ""}{failures > 4 ? SPELL_NAMES[failed[4]] : ""}{failures > 5 ? ", " : ""}{failures > 5 ? SPELL_NAMES[failed[5]] : ""}{failures > 6 ? " and more" : ""}</line>}
      </>}
      {at == 5 && <>
        <line>The first 3 seconds: a Marine's own buttons.</line>
        {done > 0 && <line>{cardBefore == units.None ? "The card's set cannot be read here: your eyes have to say." : `The card showed set ${cardBefore}, now ${cardAfter}  ${verdict(cardAfter == units.ProtossProbe)}`}</line>}
        {done > 0 && <line>Is there a Gather button (G)? Click it, then a mineral field.</line>}
        {done > 0 && <line>What does the game answer?</line>}
        {done > 0 && <line>Then select the other Marine: are its buttons a Marine's?</line>}
        {done > 0 && <line>The Marine's order: {order}{orderBefore > 0 ? `, the one before: ${orderBefore}` : ""}</line>}
      </>}
      {at == 6 && <>
        <line>The first 3 seconds: a Firebat's own buttons.</line>
        {done > 0 && <line>The table now gives a Firebat {buttons} buttons  {verdict(buttons == 8)}</line>}
        {done > 0 && <line>Which buttons are there now, and are they lit or grey?</line>}
        {done > 0 && <line>No change? Click the other Firebat, then this one again.</line>}
        {done > 0 && <line>Click Attack, then the ground.</line>}
        {done > 0 && <line>The Firebat's order: {order}{orderBefore > 0 ? `, the one before: ${orderBefore}` : ""}</line>}
      </>}
      {at == 7 && <>
        <line>The first 3 seconds: a Marine's own buttons.</line>
        {done > 0 && <line>Now the second button has Psionic Storm's picture. Point at it:</line>}
        {done > 0 && <line>does the text say Gather? Which key does it name?</line>}
        {done > 0 && <line>No change? Click the other Marine, then this one again.</line>}
        {done > 0 && <line>The Marine walks to and fro. Click the button: it still stops it.</line>}
        {done > 1 && <line>The Marine's order is now {order}  {verdict(order == orders.Stop || order == orders.Guard || order == orders.PlayerGuard)}</line>}
      </>}
      {at == 8 && <>
        <line>A Dropship flies to and fro. Watch its pace.</line>
        <line>As it is: {partFrames[0]} frames{done > 0 && partMs[0] > 0 ? `, ${partMs[0]} ms each` : ""}</line>
        {done > 0 && <line>Half speed: {partFrames[1]} frames{done > 1 && partMs[0] > 0 ? `, ${partMs[1]} ms each  ${verdict(partMs[1] * 2 > partMs[0] * 3)}` : ""}</line>}
        {done > 1 && <line>Double speed: {partFrames[2]} frames{done > 2 && partMs[0] > 0 ? `, ${partMs[2]} ms each  ${verdict(partMs[2] * 4 < partMs[0] * 3)}` : ""}</line>}
        {done > 2 && <line>Put back: {partFrames[3]} frames{done > 3 && partMs[0] > 0 ? `, ${partMs[3]} ms each` : ""}</line>}
        {done > 0 && partMs[0] <= 0 && <line>The clock cannot be read here: the recording has to say.</line>}
      </>}
      <line color="yellow">N next stop   B back   R again{lastPlace > 0 ? `   (unit ${lastPlace})` : ""}</line>
    </>
  ));

  function show(x: number, y: number) {
    centerLocation(VIEW, x, y, 64, 64);
    centerView(VIEW);
  }

  function make(owner: number, type: UnitType, x: number, y: number) {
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
    // (Time to press N again, should this stop be one that ends the game.)
    await wait(48);
    while (done < EFFECTS.length) {
      clearUnits();
      await wait(4);
      setDeaths(cell(EFFECT), NO_TYPE, "set", (effect & -0x100) + EFFECTS[done]);
      SPLASH.forEach((address, k) => { setDeaths(cell(address), NO_TYPE, "set", (splash[k] & -0x10000) + 48 + 24 * k); });
      // The target is an enemy Dropship, an Overlord beside it, two of the shooter's own SCVs under them; the Marine
      // stands out of the splash. None but the Marine can shoot.
      make(FOE, units.TerranDropship, x, y);
      make(FOE, units.ZergOverlord, x + 40, y);
      make(OWN, units.TerranSCV, x, y - 24);
      make(OWN, units.TerranSCV, x, y + 24);
      make(OWN, units.TerranMarine, x - 120, y);
      await wait(72);
      let target = 0, beside = 0, own = 0;
      for (const u of allUnits()) {
        const type = u.type, hp = u.hp;
        if (type == units.TerranDropship) {
          target = hp;
          timer[done] = EFFECTS[done] == 10 ? u.ensnare : EFFECTS[done] == 4 ? u.lockdown : u.plague;
        } else if (type == units.ZergOverlord) beside = hp;
        else if (type == units.TerranSCV) own += hp;
      }
      lost[done] = 150 - target;
      lostBeside[done] = 200 - beside;
      lostOwn[done] = 120 - own;
      done++;
      await wait(24);
    }
    putEverythingBack();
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
    done++;
    await wait(24);
  }

  async function damageTable() {
    show(1400, 512);
    while (done < 5) {
      if (done == 2) setDeaths(cell(NORMAL_ON_LARGE), NO_TYPE, "set", 1024);
      if (done == 4) putEverythingBack();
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
    if (firebat) lastPlace = addTo(pick(firebat), 0x110, 240);
    while (countUnits(P1, units.TerranFirebat) > 0 && lived < 400) {
      await wait(1);
      lived++;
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
      let found = 0, most = 0;
      if (caster) if (target) {
        caster.energy = ENERGY;
        target.energy = 100;
        const hp = target.hp, shields = target.shields, wasX = target.x, wasY = target.y;
        const aimedAt = pick(target);
        lastPlace = giveOrder(pick(caster), SPELLS[i].order, wasX + wasY * 65536, SPELLS[i].atUnit ? aimedAt : 0);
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
      got[i] = found;
      spent[i] = most;
      if (found > 0) works++;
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
      cardBefore = local.card.buttonSet;
      // (A unit's set of buttons: 16 bits at +0x94, 0 for a Marine.)
      lastPlace = addTo(address, 0x94, units.ProtossProbe);
      pick(marine);
      await wait(24);
      cardAfter = local.card.buttonSet;
      done = 1;
      await watchOrders(marine);
    }
  }

  /** The unit's order and the one before it, for as long as the stop runs. */
  async function watchOrders(unit: Unit) {
    order = unit.orderId;
    while (true) {
      const now = unit.orderId;
      if (now != order) { orderBefore = order; order = now; }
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
      setDeaths(cell(STOP_BUTTON), NO_TYPE, "set", (stopLooks & 0xffff) + 275 * 65536);
      setDeaths(cell(STOP_BUTTON + 16), NO_TYPE, "set", (stopText & -0x10000) + 675);
      pick(marine);
      walkToAndFro(marine, x + 96, y);
      done = 1;
      await wait(12);
      while (marine.orderId == orders.Patrol) await wait(1);
      order = marine.orderId;
      done = 2;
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
      if (done == 1) setFrameTimes(true);
      if (done == 2) setFrameTimes(false);
      if (done == 3) putEverythingBack();
      // (The computer's clock is kept as minus the milliseconds.)
      const from = deaths(cell(CLOCK), NO_TYPE);
      let frame = 0;
      while (frame < PART_FRAMES[done]) {
        await wait(1);
        frame++;
        if (frame % 8 == 0) partFrames[done] = frame;
      }
      partMs[done] = Math.floor((from - deaths(cell(CLOCK), NO_TYPE)) / PART_FRAMES[done]);
      done++;
    }
  }

  async function runStop() {
    if (at == 1) await weaponEffects();
    else if (at == 2) await damageTable();
    else if (at == 3) await timedLife();
    else if (at == 4) await spells();
    else if (at == 5) await oneUnitsButtons();
    else if (at == 6) await aTypesButtons();
    else if (at == 7) await oneButton();
    else if (at == 8) await frameTimeTable();
    // What it found stays on the screen until a key is pressed.
    while (true) await wait(1);
  }

  while (true) {
    try {
      await runStop();
    } catch {
      const by = step;
      step = -1;
      putEverythingBack();
      clearUnits();
      done = 0;
      lived = 0;
      works = 0;
      failures = 0;
      orderBefore = 0;
      for (let i = 0; i < 4; i++) { partFrames[i] = 0; partMs[i] = 0; }
      lastPlace = 0;
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour" });

/** Whether the test runs in the lifted game: the simulator has units and keys, and none of the powers. */
const isGame = (sim: unknown) => (sim as { game?: { u8?: unknown } }).game?.u8 !== undefined;

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 8`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(8);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
});
test("every stop that can say so says that it works", (sim) => {
  if (!isGame(sim)) return;
  const frames = [750, 700, 400, 16 * 130, 140, 140, 140, 1200];
  sim.frames(20).press("N");
  for (const count of frames) {
    sim.frames(count);
    expect(sim.printed().filter((line) => line.includes("NO EFFECT") || line.includes("NOT PUT BACK") || line.includes("TOO")).join()).toBe("");
    sim.press("N").frames(20);
  }
  expect(sim.printed().some((line) => line.includes("So far 16 of 16 work"))).toBe(true);
});
