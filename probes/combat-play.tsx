// Combat (docs/v4-plan.md, "Step 2 of the powers round: combat"), to play in Remastered before the release: on.attacked(),
// { by } of damage() and kill(), weapons of the map's own, projectiles and the damage table. Eight stops after a page
// that waits, and a last one that leaves the damage table changed for the game after. N goes on, B back, R runs the stop
// again. A stop writes nothing in its first two seconds, and leaving one puts back what it wrote of the game's tables.
// (The event's watch and defineWeapon()'s start-up run from the start of the game, whichever stop it is at.)
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/combat-play-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript combat play" npx tsx scripts/build-fixture.mts probes/combat-play.tsx fixtures/eud/trigscript-combat-play.scx fixtures/eud/combat-play-base.scx
//
// Its tests (every stop run through in the lifted 1.16.1 game, its verdicts read; the simulator has no fights):
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/combat-play.tsx fixtures/eud/combat-play-base.scx
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, on, sleep, nextFrame, frames, always, trigger, setAllianceStatus, centerLocation, centerView, reserveLocation, createUnit, countUnits, unitsOf, allUnits, select, deaths, setDeaths, kills, score, stats, damageTable, defineWeapon, ui, units, orders, weapons, upgrades, techs, P1, P2, P3, test, expect, type Player, type Unit, type UnitType, type Sim } from "trigscript";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made");
const STOPS = 9;
/** How long a stop waits before it does anything: the time to press N again, past a stop that ends the game. */
const BEFORE_A_STOP = 48;

// Player 3 is your ally: the map's forces say so, and so does each of the two. (The game starts its computers as allies of
// each other: 2 and 3 are told that they are not.)
trigger(P1, [always()], [setAllianceStatus(P2, "enemy"), setAllianceStatus(P3, "ally")]);
trigger(P2, [always()], [setAllianceStatus(P1, "enemy"), setAllianceStatus(P3, "enemy")]);
trigger(P3, [always()], [setAllianceStatus(P1, "ally"), setAllianceStatus(P2, "enemy")]);

// The fourteen weapons a map has room for. Each tower's from its own.
const from = weapons.GaussRifle;
const cannonShot = defineWeapon({ from: units.ProtossPhotonCannon, damage: 21, range: 128, damageType: "normal" });
const sunkenShot = defineWeapon({ from: units.ZergSunkenColony, damage: 22, range: 128, damageType: "normal" });
const sporeShot = defineWeapon({ from: units.ZergSporeColony, damage: 23, range: 128, damageType: "normal" });
const turretShot = defineWeapon({ from: units.TerranMissileTurret, damage: 24, range: 128, damageType: "normal" });
const shell = defineWeapon({ from, damage: 40, splash: [50, 60, 70] });
const upgraded = defineWeapon({ from, damage: 10, bonus: 3, upgrade: upgrades.TerranShipWeapons });
const grenade = defineWeapon({ from, damage: 10, cooldown: 24, effect: "splashAll", splash: [60, 70, 80] });
const piercing = defineWeapon({ from, damage: 10, damageType: "ignoreArmor" });
const look = { from, damage: 10, cooldown: 40, range: 160 };
const LOOKS = [defineWeapon(look), defineWeapon(look), defineWeapon(look), defineWeapon(look), defineWeapon(look), defineWeapon(look)];

// Targets: they stand still and carry nothing.
const SMALL = units.TerranCivilian, MEDIUM = units.SarahKerriganGhost, LARGE = units.GuiMontagFirebat, BOSS = units.HyperionBattlecruiser;
/** A flyer: a Spore Colony has no shot at anything on the ground. */
const AIR = units.YggdrasillOverlord;
const TOUGH = 4000, BOSS_HP = 1500;
/** The units that show the six projectiles of a page, left to right. */
const SHOOTERS = [units.TerranGhost, units.JimRaynorMarine, units.SamirDuranGhost, units.InfestedDuran, units.AlexeiStukovGhost, units.HunterKillerHydralisk];
const PAGES = [
  [weapons.LongboltMissile, weapons.HellfireMissilePack, weapons.GeminiMissiles, weapons.FragmentationGrenade, weapons.ArcliteShockCannon, weapons.YamatoGun],
  [weapons.BurstLasers, weapons.ATSLaserBattery, weapons.SeekerSpores, weapons.GlaveWurm, weapons.AcidSpore, weapons.CorrosiveAcid],
  [weapons.PhaseDisruptor, weapons.STSPhotonCannon, weapons.DualPhotonBlasters, weapons.AntiMatterMissiles, weapons.PhaseDisruptorCannon, weapons.HaloRockets],
];
const PAGE_NAMES = [
  "Longbolt, Hellfire, Gemini, Vulture grenade, Siege Tank, Yamato",
  "Wraith laser, Battlecruiser laser, Spore, Glave Wurm, Guardian, Devourer",
  "Dragoon, Photon Cannon, Scout laser, Scout missile, Arbiter, Valkyrie",
];

// The damage table: the four guns of stop 7, what each deals, and what a small, a medium and a large unit takes, in the
// percents of the game and in the map's.
const GUNS = [units.TerranMarine, units.ZergHydralisk, units.TerranVulture, units.AlexeiStukovGhost];
const EXPECT_BEFORE = [6, 6, 6, 5, 8, 10, 20, 10, 5, 10, 10, 10];
const EXPECT_AFTER = [12, 6, 3, 5, 20, 10, 20, 10, 40, 30, 20, 40];

// A dword of the game's memory is a player's deaths of unit 0, counted from the deaths table on.
const NO_TYPE = 0 as UnitType;
const DEATHS = 0x58a364;
const cell = (address: number) => ((address - DEATHS) / 4) as Player;
/** Minus the computer's clock in milliseconds. */
const CLOCK = 0x51ce8c;
const SELECTED = 0x6284b8;
// The unit table, 336 bytes a unit. A program's unit is not a number a script can have, but the first of the selected
// units is one in memory. A write at a place worked out in the game is a Set Deaths of a type: 48 bytes a type, so
// seven types are a unit, and 32 units lie within the game's 228.
const UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336;
const RUNS = Array.from({ length: 53 }, (_, i) => 1668 - 32 * i);
const field = (place: number, offset: number) => cell(UNIT_TABLE + UNIT_BYTES * place + offset);

/** Selects a unit, and gives its address. (The one select() of the script: the build writes out each.) */
function pick(u: Unit): number {
  select(P1, u);
  return deaths(cell(SELECTED), NO_TYPE);
}

const TITLES = [
  "30 against 30", "what is an attack, and what is not", "two players on one boss", "who gets the kill",
  "weapons of the map's own", "projectiles", "the damage table", "how long a frame lasts", "the table left changed",
];
const LANES = 16;

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));

  /** The stop the tour is at, 0 for the page it opens with. */
  let at = 0;
  /** The stop whose numbers are in the game's tables now, 0 for none. */
  let written = 0;
  let made = false;
  /** Whether the stop has begun, and how far it has got: a line shows once its number is in. */
  let begun = false, done = 0;
  /** What the lines show: 1 the feature, 2 that nothing came of it, 0 neither. */
  const shown = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  /* ── What the event says, and what the script measures itself ── */

  // The targets of a stop stand in a row, each in a lane of its own.
  let laneX = 0, laneY = 0, laneWidth = 0;
  const hits = Array.from({ length: LANES }, () => 0), points = Array.from({ length: LANES }, () => 0), firstHit = Array.from({ length: LANES }, () => 0), hitBy = Array.from({ length: LANES }, () => 0);
  const killedHere = Array.from({ length: LANES }, () => 0), killedBy = Array.from({ length: LANES }, () => 0);
  const was = Array.from({ length: LANES }, () => 0), now = Array.from({ length: LANES }, () => 0);
  // The whole map's: of the two armies.
  let allHits = 0, allPoints = 0, blows = 0, byOne = 0, byThree = 0, killsHeard = 0, diedHeard = 0;

  /** The lane a place is in, -1 for none. */
  function laneOf(x: number, y: number): number {
    if (laneWidth == 0 || y < laneY - 16 || y > laneY + 16 || x < laneX) return -1;
    const i = Math.floor((x - laneX) / laneWidth);
    return i < LANES ? i : -1;
  }

  on.attacked((u, amount, by) => {
    allHits++;
    allPoints += amount;
    if (u.hp == 0) blows++;
    if (by == P1) byOne += amount;
    if (by == P3) byThree += amount;
    const i = laneOf(u.x, u.y);
    if (i >= 0) {
      if (hits[i] == 0) firstHit[i] = amount;
      hits[i] += 1;
      points[i] += amount;
      hitBy[i] = by + 1;
    }
  });
  on.killed((u, by) => {
    killsHeard++;
    const i = laneOf(u.x, u.y);
    if (i >= 0) { killedHere[i] += 1; killedBy[i] = by + 1; }
  });
  on.died(() => { diedHeard++; });

  function forget() {
    for (let i = 0; i < LANES; i++) { hits[i] = 0; points[i] = 0; firstHit[i] = 0; hitBy[i] = 0; killedHere[i] = 0; killedBy[i] = 0; was[i] = 0; now[i] = 0; }
    allHits = 0; allPoints = 0; blows = 0; byOne = 0; byThree = 0; killsHeard = 0; diedHeard = 0;
  }
  function setLanes(x: number, y: number, width: number) { laneX = x; laneY = y; laneWidth = width; }
  /** The hit points and shields in each lane now. */
  function measure() {
    for (let i = 0; i < LANES; i++) now[i] = 0;
    for (const u of allUnits()) {
      const i = laneOf(u.x, u.y);
      if (i >= 0) now[i] += u.hp + u.shields;
    }
  }
  function measureFirst() { measure(); for (let i = 0; i < LANES; i++) was[i] = now[i]; }
  /** Two sums of whole points, one of them of rounded parts: as good as the same. */
  const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;

  /* ── What the stops found ── */

  let lost = 0, marineKills = 0, gameKills = 0, gameDeaths = 0, killScore = 0, medicDeaths = 0, left = 0;
  const heardAt = [0, 0, 0, 0, 0, 0, 0, 0], lostAt = [0, 0, 0, 0, 0, 0, 0, 0], byAt = [0, 0, 0, 0, 0, 0, 0, 0];
  /** Every caster of stop 2 was found in memory, so its order was written; and Player 3 is the ally he should be. */
  let isPicked = true, allied = false;
  const tableKills = [0, 0, 0, 0], heardKills = [0, 0, 0, 0], killers = [0, 0, 0, 0];
  const before = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], after = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const shots = [0, 0, 0, 0, 0, 0];
  let quietMs = 0, quietMost = 0, fightMs = 0, fightMost = 0, fightFrames = 0, hasClock = true, heardSoFar = 0;

  const verdict = (shows: number) => shows == 1 ? "\x07works" : shows == 2 ? "\x06NO EFFECT" : "\x03not clear";
  /** The same for what must raise nothing. */
  const silent = (shows: number) => shows == 1 ? "\x07works" : shows == 2 ? "\x06HEARD, WRONG" : "\x03not clear";

  // Eleven lines at the most: the stop's title, nine of its own, and the keys.
  ui.lines(P1, () => (
    <>
      <line color="yellow">{at == 0 ? "TrigScript combat play: 9 stops" : `STOP ${at} of 9: ${TITLES[at - 1]}`}</line>
      {at == 0 && <>
        <line>Start the recording, then press N. Each stop runs by itself.</line>
        <line>Wait for "Done, N goes on" before the next N.</line>
        <line>Only stop 2 asks for a key (T), and stop 6 for your eyes.</line>
      </>}
      {at > 0 && !begun && <line>Begins in two seconds. N now goes past it.</line>}
      {begun && at == 1 && <>
        <line>Yours on the left, the computer's on the right, 40 hit points each</line>
        <line>Attacks heard: {allHits}   points heard: {allPoints}</line>
        <line>Hit points gone, counted by the script: {lost}</line>
        {done > 0 && <line>Points, expect the two the same: {allPoints} and {lost}  {verdict(shown[0])}</line>}
        {done > 0 && <line>Last hits heard {blows}, on.killed {killsHeard}, on.died {diedHeard}</line>}
        {done > 0 && <line>The game's own count of kills, expect {blows}: {gameKills}  {verdict(shown[1])}</line>}
        {done > 0 && <line>Your kill score, expect {marineKills} x 100: {killScore}  {verdict(shown[2])}</line>}
      </>}
      {begun && at == 2 && <>
        {done > 0 && <line>Not attacks. Points lost, then attacks heard (expect 0)</line>}
        {done > 0 && <line>Burning (expect 8 to 11 lost): {lostAt[0]}, {heardAt[0]}  {silent(shown[0])}</line>}
        {done > 0 && <line>Regeneration (2 gained): {lostAt[1]}, {heardAt[1]}  {silent(shown[1])}</line>}
        {done > 0 && <line>Your own fire (expect 50 or 60): {lostAt[2]}, {heardAt[2]}  {silent(shown[2])}</line>}
        {done > 0 && <line>Plague (expect 40 to 60): {lostAt[3]}, {heardAt[3]}  {silent(shown[3])}</line>}
        {done > 1 && <line>Attacks. Storm (expect 112 in 8): {lostAt[5]} in {heardAt[5]}  {verdict(shown[5])}</line>}
        {done > 1 && <line>Irradiate (expect about 56 in 16): {lostAt[6]} in {heardAt[6]}  {verdict(shown[6])}</line>}
        {done > 1 && <line>An ally's splash (10 a hit): {lostAt[7]} in {heardAt[7]}, by Player {byAt[7]}  {verdict(shown[7])}</line>}
        {done > 1 && <line>{done > 2 ? `Stim Pack (10 each): ${lostAt[4]} lost, ${heardAt[4]} heard  ${silent(shown[4])}` : "\x04Your Marine is selected (see the panel). Press T, Stim Pack, 3 times."}</line>}
      </>}
      {begun && at == 3 && <>
        <line>8 Marines of yours on the left, 8 of Player 3's, your ally{allied ? "" : "  \x06NOT ALLIED"}</line>
        <line>Credited to you: {byOne}</line>
        <line>Credited to Player 3: {byThree}</line>
        <line>Together: {byOne + byThree}   the boss lost: {lost}</line>
        {done > 0 && <line>Together, expect 1500: {byOne + byThree}  {verdict(shown[0])}</line>}
        {done > 0 && <line>Real shares are about half each, and no script can know them:</line>}
        {done > 0 && <line>of a frame in which both hit, one player gets all.</line>}
      </>}
      {begun && at == 4 && <>
        <line>A kill: on.killed, for whom, the game's count (expect 1, Player, 1)</line>
        <line>Depot shot, then burnt down: {done > 0 ? `${heardKills[0]}, Player ${killers[0]}, ${tableKills[0]}  ${verdict(shown[0])}` : `${now[0]} hit points left`}</line>
        {done > 0 && <line>damage with by Player 1: {heardKills[1]}, Player {killers[1]}, {tableKills[1]}  {verdict(shown[1])}</line>}
        {done > 0 && <line>kill with by Player 3: {heardKills[2]}, Player {killers[2]}, {tableKills[2]}  {verdict(shown[2])}</line>}
        {done > 0 && <line>Those two as attacks, expect 0: {heardAt[1] + heardAt[2]}  {silent(shown[3])}</line>}
        {done > 0 && <line>Vulture gone before its shot lands: {heardKills[3]}, Player {killers[3]}, {tableKills[3]}  {verdict(shown[5])}</line>}
        {done > 0 && <line>damage(1), your tank and Goliath, expect 149, 124: {after[0]}, {after[1]}  {verdict(shown[6])}</line>}
        {done == 2 && <line>12 Marines and 4 Medics on each side</line>}
        {done > 2 && <line>Deaths, the game's count: {gameDeaths}, of them Medics {medicDeaths}</line>}
        {done > 2 && <line>on.killed, expect {gameDeaths}: {killsHeard}   on.died: {diedHeard}  {verdict(shown[4])}</line>}
      </>}
      {begun && at == 5 && <>
        <line>First hit of each: the event, and the hit points gone</line>
        {done > 0 && <line>Photon Cannon, expect 21: {firstHit[0]}, {before[0]}  {verdict(shown[0])}</line>}
        {done > 0 && <line>Sunken Colony, expect 22: {firstHit[1]}, {before[1]}  {verdict(shown[1])}</line>}
        {done > 0 && <line>Spore Colony, expect 23: {firstHit[2]}, {before[2]}  {verdict(shown[2])}</line>}
        {done > 0 && <line>Missile Turret, expect 24: {firstHit[3]}, {before[3]}  {verdict(shown[3])}</line>}
        {done > 1 && <line>Splash, expect 40, 40, 0: target {after[0]}, beside it {after[1]}, yours {after[2]}  {verdict(shown[4])}</line>}
        {done > 1 && <line>Upgrade at 2, expect 16: yours {after[3]}  {verdict(shown[5])}</line>}
        {done > 1 && <line>No upgrade, expect 10: Player 3's {after[4]}  {verdict(shown[6])}</line>}
      </>}
      {begun && at == 6 && <>
        <line>The same gun with six other shots. Page {done + 1 > 3 ? 3 : done + 1} of 3, left to right:</line>
        <line>{PAGE_NAMES[done > 2 ? 2 : done]}</line>
        <line>Hits, 10 each: {shots[0]}  {shots[1]}  {shots[2]}  {shots[3]}  {shots[4]}  {shots[5]}</line>
        <line>Does each look and sound like its name?{done == 1 ? " (The Glave Wurm bounces.)" : ""}</line>
      </>}
      {begun && at == 7 && <>
        <line>One shot at a small, a medium, a large unit: found (expected)</line>
        {done > 0 && <line>Marine, normal: {before[0]} {before[1]} {before[2]} (6 6 6){done > 4 ? `, then ${after[0]} ${after[1]} ${after[2]} (12 6 3)  ${verdict(shown[0])}` : ""}</line>}
        {done > 1 && <line>Hydralisk, explosive: {before[3]} {before[4]} {before[5]} (5 8 10){done > 5 ? `, then ${after[3]} ${after[4]} ${after[5]} (5 20 10)  ${verdict(shown[1])}` : ""}</line>}
        {done > 2 && <line>Vulture, concussive: {before[6]} {before[7]} {before[8]} (20 10 5){done > 6 ? `, then ${after[6]} ${after[7]} ${after[8]} (20 10 40)  ${verdict(shown[2])}` : ""}</line>}
        {done > 3 && <line>Stukov, no armor: {before[9]} {before[10]} {before[11]} (10 10 10){done > 7 ? `, then ${after[9]} ${after[10]} ${after[11]} (30 20 40)  ${verdict(shown[3])}` : ""}</line>}
      </>}
      {begun && at == 8 && <>
        <line>152 Marines against 152. Does the game stutter?</line>
        {done > 0 && hasClock && <line>No fight: {quietMs} ms a frame, the longest {quietMost} (42 at Fastest)</line>}
        {done > 1 && hasClock && <line>The fight: {fightMs} ms a frame, the longest {fightMost}</line>}
        {!hasClock && <line>The clock cannot be read here: the recording has to say.</line>}
        <line>Attacks heard: {heardSoFar}   units left: {left}</line>
        {done > 2 && <line>Points, expect the two the same: {allPoints} and {lost}  {verdict(shown[0])}</line>}
        {done > 2 && <line>The game's count of kills, expect {blows}: {gameKills}  {verdict(shown[1])}</line>}
      </>}
      {begun && at == 9 && <>
        <line>Normal damage on small units is three times as much now.</line>
        {done > 0 && <line>A Marine at a small unit, expect 18: {firstHit[0]}  {verdict(shown[0])}</line>}
        {done > 0 && <line color="yellow">Leave the game NOW, from here (F10, End Mission), and do not press N.</line>}
        {done > 0 && <line>Then start an ordinary melee game, as the sheet says.</line>}
      </>}
      <line color="yellow">{at == 0 ? "N begins" : "N next stop   B back   R again"}{isPicked ? "" : "   (a caster was not found)"}{begun && isDone() ? "   \x07Done, N goes on" : ""}</line>
    </>
  ));

  /** Whether the stop has shown all it has. */
  function isDone(): boolean {
    if (at == 1 || at == 3) return done > 0;
    if (at == 2 || at == 4 || at == 6 || at == 8) return done > 2;
    if (at == 5) return done > 1;
    if (at == 7) return done > 7;
    return false;
  }

  /* ── Making things ── */

  /** The view, with the place in its lower half: the text is above. */
  function show(x: number, y: number) {
    centerLocation(VIEW, x, y - 64, 64, 64);
    centerView(VIEW);
  }
  function make(owner: Player, type: UnitType, x: number, y: number): Unit | null {
    made = true;
    centerLocation(SPOT, x, y, 128, 128);
    return createUnit(owner, type, 1, SPOT);
  }
  function clearUnits() {
    for (const u of unitsOf(P1)) u.remove();
    for (const u of unitsOf(P2)) u.remove();
    for (const u of unitsOf(P3)) u.remove();
    made = false;
  }

  /** The targets: they stand still, hold much and have nothing to shoot with. */
  function setTargets() {
    for (const t of [SMALL, MEDIUM, LARGE]) { stats(t).maxHp = TOUGH; stats(t).armor = 0; stats(t).speed = 0; stats(t).groundWeapon = weapons.None; stats(t).airWeapon = weapons.None; }
    stats(SMALL).size = "small"; stats(MEDIUM).size = "medium"; stats(LARGE).size = "large";
  }

  /** What a stop wrote of the game's own tables, as it was. */
  function putBack() {
    if (written == 7 || written == 9) {
      damageTable.normal.small = 100; damageTable.normal.medium = 100; damageTable.normal.large = 100;
      damageTable.explosive.small = 50; damageTable.explosive.medium = 75; damageTable.explosive.large = 100;
      damageTable.concussive.small = 100; damageTable.concussive.medium = 50; damageTable.concussive.large = 25;
      damageTable.ignoreArmor.small = 100; damageTable.ignoreArmor.medium = 100; damageTable.ignoreArmor.large = 100;
    }
    if (written == 5) stats(P1).upgrades[upgrades.TerranShipWeapons] = 0;
    if (written == 2) stats(P1).researched[techs.StimPacks] = false;
    written = 0;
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

  /* ── 1 and 8: a fight ── */

  /** The hit points of both armies, and how many units they are. */
  function armies(): number {
    let sum = 0;
    left = 0;
    for (const u of unitsOf(P1)) { sum += u.hp; left++; }
    for (const u of unitsOf(P2)) { sum += u.hp; left++; }
    return sum;
  }

  /** Two blocks of Marines, face to face, made in one frame. Gives the hit points they have together. */
  function makeArmies(x: number, y: number, columns: number, rows: number): number {
    for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) {
      make(P1, units.TerranMarine, x - 64 - 24 * c, y - 12 * rows + 24 * r);
      make(P2, units.TerranMarine, x + 64 + 24 * c, y - 12 * rows + 24 * r);
    }
    return armies();
  }

  /** The end of a fight, for the count: whoever is left cannot be hurt, and the shots in the air and the last deaths come in. */
  async function cease() {
    for (const u of unitsOf(P1)) u.invincible = true;
    for (const u of unitsOf(P2)) u.invincible = true;
    await wait(24);
  }

  function countKills(): number {
    let sum = kills(P1, units.TerranMarine);
    sum += kills(P2, units.TerranMarine);
    return sum;
  }

  /** Until one side is gone, or the time is up. */
  async function fight(start: number, most: number, every: number) {
    let waited = 0;
    while (waited < most && countUnits(P1, units.TerranMarine) > 0 && countUnits(P2, units.TerranMarine) > 0) {
      await wait(1);
      waited++;
      if (waited % every == 0) lost = start - armies();
    }
    await cease();
    lost = start - armies();
  }

  async function largeFight() {
    const x = 704, y = 608;
    show(x, y);
    let killsWere = countKills(), mineWere = kills(P1, units.TerranMarine), scoreWas = score(P1, "kills");
    const start = makeArmies(x, y, 5, 6);
    forget();
    await fight(start, 960, 4);
    gameKills = countKills() - killsWere;
    marineKills = kills(P1, units.TerranMarine) - mineWere;
    killScore = score(P1, "kills") - scoreWas;
    shown[0] = lost == 0 ? 0 : allPoints == 0 ? 2 : allPoints == lost ? 1 : 0;
    shown[1] = gameKills == 0 ? 0 : blows == 0 ? 2 : blows == gameKills && killsHeard == gameKills ? 1 : 0;
    shown[2] = marineKills == 0 ? 0 : killScore == marineKills * 100 ? 1 : 0;
    done = 1;
  }

  /* ── 2: what is an attack ── */

  /** An order of a unit's, as its own command would leave it: the point, the unit it is aimed at (0: none), the order. */
  function giveOrder(place: number, order: number, point: number, target: number) {
    RUNS.forEach((from) => {
      if (place >= from && place < from + 32) {
        setDeaths(field(from, 0x58), (7 * (place - from)) as UnitType, "set", point);
        setDeaths(field(from, 0x5c), (7 * (place - from)) as UnitType, "set", target);
        // (The dword holds the owner, 0 for Player 1, the order and the order's state, back to its start.)
        setDeaths(field(from, 0x4c), (7 * (place - from)) as UnitType, "set", order * 256);
      }
    });
  }
  /** Whether that place is this unit's, and a write there reaches it: a point of energy written, and read from the unit. */
  function reaches(place: number, u: Unit): boolean {
    const had = u.energy;
    // (The energy is the upper 16 bits of the dword at +0xA0, in 256ths.)
    RUNS.forEach((from) => { if (place >= from && place < from + 32) setDeaths(field(from, 0xa0), (7 * (place - from)) as UnitType, "add", 256 * 65536); });
    return u.energy == had + 1;
  }
  /** Player 1's caster casts at a target, by an order written into it. */
  function castAt(caster: Unit | null, order: number, target: Unit | null, atUnit: boolean) {
    if (caster) if (target) {
      const aimedAt = pick(target), casts = Math.floor((pick(caster) - UNIT_TABLE) / UNIT_BYTES);
      const ok = reaches(casts, caster);
      caster.energy = 200;
      if (ok) giveOrder(casts, order, target.x + target.y * 65536, atUnit ? aimedAt : 0);
      else isPicked = false;
    }
  }

  /** What came of one lane of stop 2, into a line of its own. */
  function take(line: number, lane: number, isAttack: boolean) {
    const gone = was[lane] - now[lane];
    lostAt[line] = gone;
    heardAt[line] = hits[lane];
    byAt[line] = hitBy[lane];
    if (isAttack) shown[line] = gone <= 0 ? 0 : hits[lane] == 0 ? 2 : near(points[lane], gone, hits[lane]) ? 1 : 0;
    else shown[line] = hits[lane] > 0 ? 2 : gone != 0 ? 1 : 0;
  }

  async function whatIsAnAttack() {
    const x = 1504, y = 608;
    show(x, y);
    written = 2;
    setTargets();
    stats(units.TerranGhost).groundWeapon = grenade;
    stats(P1).researched[techs.StimPacks] = true;
    setLanes(x - 320, y, 160);
    // Yours, in a row: a Depot that burns, a Zergling that heals, one beside the target of your own Ghost, and one of the
    // computer's under your Defiler's Plague.
    const depot = make(P1, units.TerranSupplyDepot, x - 240, y);
    const zergling = make(P1, units.ZergZergling, x - 80, y);
    make(P1, SMALL, x + 80, y);
    make(P2, SMALL, x + 80, y - 40);
    make(P1, units.TerranGhost, x + 80, y - 130);
    const ill = make(P2, SMALL, x + 240, y);
    const defiler = make(P1, units.ZergDefiler, x + 240, y - 110);
    await wait(16);
    if (depot) depot.hp = 120;
    if (zergling) zergling.hp = 10;
    castAt(defiler, orders.CastPlague, ill, false);
    forget();
    measureFirst();
    await wait(120);
    measure();
    await wait(1);
    take(0, 0, false); take(1, 1, false); take(2, 2, false); take(3, 3, false);
    lostAt[1] = -lostAt[1];
    done = 1;
    await wait(24);
    clearUnits();
    await wait(6);
    // Storm and Irradiate on the computer's, one of yours beside what the ally's Ghost shoots at, and a Marine for the Stim.
    const stormed = make(P2, SMALL, x - 240, y), templar = make(P1, units.ProtossHighTemplar, x - 240, y - 110);
    const glowing = make(P2, SMALL, x - 80, y), vessel = make(P1, units.TerranScienceVessel, x - 80, y - 110);
    make(P1, SMALL, x + 80, y);
    make(P2, SMALL, x + 80, y - 40);
    make(P3, units.TerranGhost, x + 80, y - 130);
    const marine = make(P1, units.TerranMarine, x + 280, y);
    await wait(16);
    castAt(templar, orders.CastPsionicStorm, stormed, false);
    castAt(vessel, orders.CastIrradiate, glowing, true);
    forget();
    measureFirst();
    await wait(144);
    // (The events of the frame that is measured come after this program's turn in it.)
    measure();
    await wait(1);
    take(5, 0, true); take(6, 1, true); take(7, 2, true);
    done = 2;
    if (marine) {
      pick(marine);
      while (now[3] > 10) { await wait(1); measure(); }
      await wait(12);
      take(4, 3, false);
      done = 3;
    }
  }

  /* ── 3: two players on one boss ── */

  async function boss() {
    const x = 2304, y = 608;
    show(x, y);
    stats(BOSS).maxHp = BOSS_HP; stats(BOSS).armor = 0; stats(BOSS).speed = 0; stats(BOSS).groundWeapon = weapons.None; stats(BOSS).airWeapon = weapons.None;
    allied = stats(P1).allied[P3] && stats(P3).allied[P1];
    setLanes(x - 64, y, 128);
    const u = make(P2, BOSS, x, y);
    for (let i = 0; i < 8; i++) {
      make(P1, units.TerranMarine, x - 90 - 24 * (i % 2), y - 48 + 24 * Math.floor(i / 2));
      make(P3, units.TerranMarine, x + 90 + 24 * (i % 2), y - 48 + 24 * Math.floor(i / 2));
    }
    forget();
    let waited = 0;
    while (u && u.hp > 0 && waited < 960) { lost = BOSS_HP - u.hp; await wait(1); waited++; }
    if (!u || u.hp == 0) lost = BOSS_HP;
    await wait(12);
    shown[0] = lost == 0 ? 0 : byOne + byThree == 0 ? 2 : byOne + byThree == lost && allied ? 1 : 0;
    done = 1;
  }

  /* ── 4: who gets the kill ── */

  /** A Vulture hits a unit of the computer's, shoots again and is taken away while its shot is in the air. */
  async function goneShooter(x: number, y: number) {
    const mineWere = kills(P1, SMALL);
    killedHere[3] = 0; killedBy[3] = 0; hits[3] = 0;
    const target = make(P2, SMALL, x, y), vulture = make(P1, units.TerranVulture, x, y - 130);
    if (target) target.hp = 30;
    let waited = 0, was = 0;
    while (target && target.hp > 10 && waited < 120) { await wait(1); waited++; }
    if (vulture) was = vulture.cooldown;
    while (vulture && vulture.cooldown <= was && waited < 240) { was = vulture.cooldown; await wait(1); waited++; }
    if (vulture) vulture.remove();
    let inTheAir = false;
    if (target) inTheAir = target.hp > 0;
    waited = 0;
    while (target && target.hp > 0 && waited < 48) { await wait(1); waited++; }
    await wait(8);
    heardKills[3] = killedHere[3]; killers[3] = killedBy[3];
    tableKills[3] = kills(P1, SMALL) - mineWere;
    shown[5] = target || !inTheAir ? 0 : heardKills[3] == 0 ? 2 : heardKills[3] == 1 && killers[3] == 1 ? 1 : 0;
  }

  async function kill() {
    const x = 704, y = 1408;
    show(x, y);
    setTargets();
    setLanes(x - 320, y, 160);
    let depotsWere = kills(P1, units.TerranSupplyDepot), mineWere = kills(P1, SMALL), theirsWere = kills(P3, SMALL);
    const depot = make(P2, units.TerranSupplyDepot, x - 240, y);
    const hurt = make(P2, SMALL, x + 80, y), struck = make(P2, SMALL, x + 240, y);
    await wait(12);
    if (depot) depot.hp = 30;
    for (let i = 0; i < 3; i++) make(P1, units.TerranMarine, x - 270 + 30 * i, y - 80);
    forget();
    // Shot until it burns by itself, then left alone.
    while (depot && depot.hp > 15) await wait(1);
    for (const u of unitsOf(P1, { type: units.TerranMarine })) u.remove();
    if (hurt) hurt.damage(TOUGH, { by: P1 });
    if (struck) struck.kill({ by: P3 });
    await wait(8);
    tableKills[1] = kills(P1, SMALL) - mineWere;
    tableKills[2] = kills(P3, SMALL) - theirsWere;
    heardKills[1] = killedHere[2]; killers[1] = killedBy[2];
    heardKills[2] = killedHere[3]; killers[2] = killedBy[3];
    heardAt[1] = hits[2]; heardAt[2] = hits[3];
    // While the Depot burns: a unit a Vulture has hit once, and hits again when it is no longer there. No attacker
    // is left in the unit's record then: on.killed() goes by whose count of kills went up.
    await goneShooter(x + 240, y);
    let waited = 0;
    while (depot && depot.hp > 0 && waited < 480) { await wait(1); waited++; if (waited % 8 == 0) measure(); }
    await wait(8);
    tableKills[0] = kills(P1, units.TerranSupplyDepot) - depotsWere;
    heardKills[0] = killedHere[0]; killers[0] = killedBy[0];
    // A tank and a Goliath are two units each to the game, and the second has less than a point.
    const tank = make(P1, units.TerranSiegeTankSiegeMode, x - 80, y), goliath = make(P1, units.TerranGoliath, x + 80, y);
    await wait(16);
    for (const u of unitsOf(P1)) u.damage(1);
    await wait(16);
    after[0] = 0; after[1] = 0;
    if (tank) after[0] = tank.hp;
    if (goliath) after[1] = goliath.hp;
    shown[6] = after[0] == 149 && after[1] == 124 ? 1 : after[0] == 0 || after[1] == 0 ? 2 : 0;
    for (let i = 0; i < 3; i++) shown[i] = tableKills[i] == 0 && heardKills[i] == 0 ? 2 : tableKills[i] == 1 && heardKills[i] == 1 && killers[i] == (i == 2 ? 3 : 1) ? 1 : 0;
    shown[3] = heardAt[1] + heardAt[2] > 0 ? 2 : heardKills[1] + heardKills[2] > 0 ? 1 : 0;
    done = 1;
    await wait(48);

    // Beside Medics, who go on healing a unit in the frame it dies.
    done = 2;
    clearUnits();
    await wait(6);
    const marines = deaths(P1, units.TerranMarine) + deaths(P2, units.TerranMarine), medics = deaths(P1, units.TerranMedic) + deaths(P2, units.TerranMedic);
    for (let i = 0; i < 12; i++) {
      make(P1, units.TerranMarine, x - 64 - 24 * (i % 3), y - 36 + 24 * Math.floor(i / 3));
      make(P2, units.TerranMarine, x + 64 + 24 * (i % 3), y - 36 + 24 * Math.floor(i / 3));
    }
    for (let i = 0; i < 4; i++) { make(P1, units.TerranMedic, x - 144, y - 36 + 24 * i); make(P2, units.TerranMedic, x + 144, y - 36 + 24 * i); }
    forget();
    waited = 0;
    while (waited < 720 && countUnits(P1, units.TerranMarine) > 0 && countUnits(P2, units.TerranMarine) > 0) { await wait(1); waited++; }
    await cease();
    medicDeaths = deaths(P1, units.TerranMedic) + deaths(P2, units.TerranMedic) - medics;
    gameDeaths = deaths(P1, units.TerranMarine) + deaths(P2, units.TerranMarine) - marines + medicDeaths;
    shown[4] = gameDeaths == 0 ? 0 : killsHeard == 0 ? 2 : killsHeard == gameDeaths ? 1 : 0;
    done = 3;
  }

  /* ── 5: weapons of the map's own ── */

  /** Until each of these lanes was hit, or four seconds; keeps what the first hit took by the hit points. */
  async function firstShots(count: number, most: number) {
    let waited = 0, seen = 0;
    for (let i = 0; i < count; i++) before[i] = 0;
    while (waited < most && seen < count) {
      await wait(1);
      waited++;
      measure();
      for (let i = 0; i < count; i++) if (before[i] == 0 && now[i] < was[i]) { before[i] = was[i] - now[i]; seen++; }
    }
  }

  async function ownWeapons() {
    const x = 1520, y = 1408;
    show(x, y);
    written = 5;
    setTargets();
    stats(units.ProtossPhotonCannon).groundWeapon = cannonShot;
    stats(units.ZergSunkenColony).groundWeapon = sunkenShot;
    stats(units.ZergSporeColony).airWeapon = sporeShot;
    stats(AIR).maxHp = TOUGH; stats(AIR).armor = 0; stats(AIR).speed = 0; stats(AIR).regenerates = false;
    stats(units.TerranMissileTurret).groundWeapon = turretShot;
    stats(units.JimRaynorMarine).groundWeapon = shell;
    stats(units.SamirDuranGhost).groundWeapon = upgraded;
    stats(P1).upgrades[upgrades.TerranShipWeapons] = 2;
    setLanes(x - 320, y, 160);
    make(P1, units.ProtossPylon, x - 304, y - 128);
    make(P1, units.ProtossPhotonCannon, x - 240, y - 128);
    make(P1, units.ZergSunkenColony, x - 80, y - 128);
    make(P1, units.ZergSporeColony, x + 80, y - 128);
    make(P1, units.TerranMissileTurret, x + 240, y - 128);
    for (let i = 0; i < 4; i++) { if (i == 2) make(P2, AIR, x + 80, y); else make(P2, SMALL, x - 240 + 160 * i, y); }
    await wait(2);
    forget();
    measureFirst();
    await firstShots(4, 240);
    // (The event of a frame comes after this program has had its turn in it.)
    await wait(1);
    for (let i = 0; i < 4; i++) shown[i] = before[i] == 0 ? 2 : firstHit[i] == 21 + i && near(before[i], 21 + i, 1) ? 1 : 0;
    done = 1;
    await wait(72);
  }
  async function ownWeapons2() {
    const x = 1520, y = 1408;
    // The towers' lines stay: what is heard now goes into lanes further on.
    clearUnits();
    await wait(6);
    setLanes(x - 640, y, 80);
    for (let i = 4; i < LANES; i++) { was[i] = 0; hits[i] = 0; firstHit[i] = 0; }
    // (The target in lane 5, the computer's beside it in 6 and yours in 4, within 50 pixels of it all the same.)
    make(P2, SMALL, x - 200, y);
    make(P2, SMALL, x - 156, y);
    make(P1, SMALL, x - 244, y);
    make(P1, units.JimRaynorMarine, x - 200, y - 96);
    make(P2, SMALL, x + 40, y);
    make(P1, units.SamirDuranGhost, x + 40, y - 80);
    make(P2, SMALL, x + 280, y);
    make(P3, units.SamirDuranGhost, x + 280, y - 80);
    let waited = 0;
    while (waited < 200 && (firstHit[5] == 0 || firstHit[8] == 0 || firstHit[11] == 0)) { await wait(1); waited++; }
    let own = 0;
    for (const u of unitsOf(P1, { type: SMALL })) own = TOUGH - u.hp;
    after[0] = firstHit[5]; after[1] = firstHit[6]; after[2] = own; after[3] = firstHit[8]; after[4] = firstHit[11];
    shown[4] = after[0] == 0 || after[1] == 0 ? 2 : after[0] == 40 && after[1] == 40 && own == 0 ? 1 : 0;
    shown[5] = after[3] == 16 ? 1 : after[3] == 10 ? 2 : 0;
    shown[6] = after[4] == 10 ? 1 : after[4] == 16 ? 2 : 0;
    done = 2;
  }

  /* ── 6: projectiles ── */

  async function projectiles() {
    const x = 2304, y = 1408;
    show(x, y);
    setTargets();
    SHOOTERS.forEach((type, i) => { stats(type).groundWeapon = LOOKS[i]; stats(type).acquisitionRange = 6; });
    setLanes(x - 288, y + 48, 96);
    while (done < 3) {
      clearUnits();
      PAGES.forEach((page, p) => { if (done == p) page.forEach((w, i) => { stats(LOOKS[i]).projectile = w; }); });
      await wait(6);
      SHOOTERS.forEach((type, i) => { make(P1, type, x - 240 + 96 * i, y - 96); make(P2, SMALL, x - 240 + 96 * i, y + 48); });
      forget();
      let waited = 0;
      while (waited < 216) {
        await wait(1);
        waited++;
        for (let i = 0; i < 6; i++) shots[i] = hits[i];
      }
      if (done == 2) break;
      done++;
    }
    done = 3;
    // The last page goes on, to look at.
    while (true) { await wait(1); for (let i = 0; i < 6; i++) shots[i] = hits[i]; }
  }

  /* ── 7: the damage table ── */

  async function table() {
    const x = 700, y = 2200;
    show(x, y);
    setTargets();
    stats(units.AlexeiStukovGhost).groundWeapon = piercing;
    setLanes(x - 300, y, 200);
    while (done < 8) {
      if (done == 4) {
        written = 7;
        damageTable.normal.small = 200; damageTable.normal.medium = 100; damageTable.normal.large = 50;
        damageTable.explosive.small = 50; damageTable.explosive.medium = 200; damageTable.explosive.large = 100;
        damageTable.concussive.small = 100; damageTable.concussive.medium = 50; damageTable.concussive.large = 200;
        damageTable.ignoreArmor.small = 300; damageTable.ignoreArmor.medium = 200; damageTable.ignoreArmor.large = 400;
      }
      clearUnits();
      await wait(4);
      const gun = done % 4;
      make(P2, SMALL, x - 200, y); make(P2, MEDIUM, x, y); make(P2, LARGE, x + 200, y);
      GUNS.forEach((type, i) => { if (gun == i) for (let k = 0; k < 3; k++) make(P1, type, x - 200 + 200 * k, y - 64); });
      await wait(1);
      forget();
      let waited = 0;
      while (waited < 200 && (hits[0] == 0 || hits[1] == 0 || hits[2] == 0)) { await wait(1); waited++; }
      for (let k = 0; k < 3; k++) if (done < 4) before[3 * gun + k] = firstHit[k]; else after[3 * gun + k] = firstHit[k];
      if (done >= 4) {
        let same = 0, right = 0;
        for (let k = 0; k < 3; k++) {
          const i = 3 * gun + k;
          if (after[i] == before[i]) same++;
          if (after[i] == EXPECT_AFTER[i] && before[i] == EXPECT_BEFORE[i]) right++;
        }
        shown[gun] = right == 3 ? 1 : same == 3 && before[3 * gun] > 0 ? 2 : 0;
      }
      done++;
      await wait(24);
    }
  }

  /* ── 8: how long a frame lasts ── */

  let clock = 0;
  /** Milliseconds since it was last asked. (The computer's clock is kept as minus the milliseconds.) */
  function elapsedMs(): number {
    const read = deaths(cell(CLOCK), NO_TYPE);
    const ms = clock - read;
    clock = read;
    return ms;
  }

  async function largestFight() {
    const x = 2000, y = 2200;
    show(x, y);
    elapsedMs();
    let sum = 0;
    for (let i = 0; i < 96; i++) { await wait(1); const ms = elapsedMs(); sum += ms; if (ms > quietMost) quietMost = ms; }
    quietMs = Math.floor(sum / 96);
    hasClock = sum > 0;
    done = 1;
    let killsWere = countKills();
    const start = makeArmies(x, y, 8, 19);
    forget();
    sum = 0;
    while (fightFrames < 720 && countUnits(P1, units.TerranMarine) > 0 && countUnits(P2, units.TerranMarine) > 0) {
      await wait(1);
      fightFrames++;
      const ms = elapsedMs();
      sum += ms;
      if (ms > fightMost) fightMost = ms;
      // (The text is drawn again seldom: what it costs is not the fight's.)
      if (fightFrames % 48 == 0) { left = countUnits(P1, units.TerranMarine) + countUnits(P2, units.TerranMarine); heardSoFar = allHits; fightMs = Math.floor(sum / fightFrames); done = 2; }
    }
    fightMs = Math.floor(sum / fightFrames);
    done = 2;
    await cease();
    lost = start - armies();
    heardSoFar = allHits;
    gameKills = countKills() - killsWere;
    shown[0] = lost == 0 ? 0 : allPoints == 0 ? 2 : allPoints == lost ? 1 : 0;
    shown[1] = gameKills == 0 ? 0 : blows == 0 ? 2 : blows == gameKills && killsHeard == gameKills ? 1 : 0;
    done = 3;
  }

  /* ── 9: the table left as the map wrote it, for the game after ── */

  async function leaveIt() {
    const x = 2560, y = 2700;
    show(x, y);
    setTargets();
    written = 9;
    damageTable.normal.small = 300;
    setLanes(x - 80, y, 160);
    make(P2, SMALL, x, y);
    make(P1, units.TerranMarine, x, y - 64);
    forget();
    let waited = 0;
    while (waited < 200 && hits[0] == 0) { await wait(1); waited++; }
    shown[0] = firstHit[0] == 18 ? 1 : firstHit[0] == 6 ? 2 : 0;
    done = 1;
  }

  async function runStop() {
    if (at > 0) {
      await wait(BEFORE_A_STOP);
      begun = true;
    }
    if (at == 1) await largeFight();
    else if (at == 2) await whatIsAnAttack();
    else if (at == 3) await boss();
    else if (at == 4) await kill();
    else if (at == 5) { await ownWeapons(); await ownWeapons2(); }
    else if (at == 6) await projectiles();
    else if (at == 7) await table();
    else if (at == 8) await largestFight();
    else if (at == 9) await leaveIt();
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
      laneWidth = 0;
      lost = 0; left = 0; gameKills = 0; isPicked = true;
      quietMost = 0; fightMost = 0; fightFrames = 0; hasClock = true; heardSoFar = 0;
      for (let i = 0; i < 12; i++) { shown[i] = 0; before[i] = 0; after[i] = 0; }
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour" });

/** The lifted game, null in the simulator, which has no fights. */
interface Game { m: DataView; u8: Uint8Array; over: boolean; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
/** How far each stop gets by itself, and the frames it may take. */
const LAST = [0, 1, 3, 1, 3, 2, 3, 8, 3, 1];
/** Presses N and runs the stop to its end; gives the lines that were there last. The Stim Pack of stop 2 is the game's own routine for it. */
function runStop(sim: Sim, stop: number): string[] {
  const g = gameOf(sim)!, from = sim.printed().length;
  sim.press("N");
  for (let i = 0; i < 180; i++) {
    // (The lifted game has no clock: at stop 8 the test is it, 42 milliseconds a frame and one frame of 90 in the fight.)
    if (stop == 8) for (let k = 0; k < 8; k++) { sim.frames(1); g.m.setInt32(CLOCK, g.m.getInt32(CLOCK, true) - (i == 25 && k == 0 ? 90 : 42), true); }
    else sim.frames(8);
    const { begun, done } = sim.program("tour");
    if (stop == 2 && done == 2) for (const u of sim.units({ type: units.TerranMarine })) g.call(0x4554a0, { eax: 0x59cca8 + 336 * (u as unknown as { slot: number }).slot });
    if (begun && done >= LAST[stop]) break;
  }
  sim.frames(4);
  return sim.printed().slice(from).map((l) => l.trim());
}
/** What each stop has to have said at its end: a part of a line each. The numbers a fight leaves to chance are not among them. */
const SAID: string[][] = [
  [], ["and", "own count of kills", "Your kill score"],
  ["Burning", "Regeneration (2 gained): 2, 0", "Your own fire", "Plague", "112 in 8", "Irradiate", "by Player 3", "30 lost, 0 heard"],
  ["Together, expect 1500: 1500"],
  ["burnt down: 1, Player 1, 1", "by Player 1: 1, Player 1, 1", "by Player 3: 1, Player 3, 1", "as attacks, expect 0: 0", "shot lands: 1, Player 1, 1", "expect 149, 124: 149, 124", "on.killed, expect"],
  ["expect 21: 21, 21", "expect 22: 22, 22", "expect 23: 23, 23", "expect 24: 24, 24", "target 40, beside it 40, yours 0", "expect 16: yours 16", "expect 10: Player 3's 10"],
  [], ["6 6 6 (6 6 6), then 12 6 3 (12 6 3)", "5 8 10 (5 8 10), then 5 20 10 (5 20 10)", "20 10 5 (20 10 5), then 20 10 40 (20 10 40)", "10 10 10 (10 10 10), then 30 20 40 (30 20 40)"],
  ["expect the two the same", "count of kills"], ["expect 18: 18"],
];
const BAD = /NO EFFECT|not clear|HEARD, WRONG|NOT ALLIED|not found|EUD|TrigScript:/;

test("all nine stops in a row, each to its end: every verdict is works", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20);
  for (let stop = 1; stop <= STOPS; stop++) {
    const lines = runStop(sim, stop), works = lines.filter((l) => l.endsWith("works")), is = (what: unknown) => `stop ${stop}: ${what}`;
    expect(is(lines.filter((l) => BAD.test(l)).join())).toBe(is(""));
    expect(is(SAID[stop].filter((said) => !works.some((l) => l.includes(said))).join())).toBe(is(""));
    expect(is(works.length)).toBe(is(SAID[stop].length));
    // (Longer than this and Remastered goes on in a second line, past the eleven it shows.)
    expect(is(lines.filter((l) => l.length > 76).join())).toBe(is(""));
    const { byOne, byThree, shots, quietMs, quietMost, fightMs, fightMost } = sim.program("tour");
    if (stop == 3) expect([byOne > 0, byThree > 0, byOne + byThree]).toEqual([true, true, 1500]);
    if (stop == 6) expect(Math.min(...(shots as number[])) > 0).toBe(true);
    if (stop == 8) expect([quietMs, quietMost, fightMs, fightMost]).toEqual([42, 42, 42, 90]);
    expect(is(g.over)).toBe(is(false));
  }
});

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 9`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(9);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
});

/** The game's tables a stop writes and puts back: the damage table, Player 1's level of the ship weapons and his Stim Packs. */
const tablesOf = (g: Game) => [...Array.from({ length: 25 }, (_, i) => g.m.getUint32(0x515b84 + 4 * i, true)), g.u8[0x58d2b0 + 9], g.u8[0x58cf44]].join();
test("a stop's first two seconds write no table, and leaving it puts them back", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20);
  const were = tablesOf(g);
  // Frames until each has written its own; the others are passed in their first second.
  const wrote = [0, 0, 60, 0, 0, 60, 0, 420, 0, 60];
  for (let stop = 1; stop <= STOPS; stop++) {
    sim.press("N").frames(40);
    expect(`${stop} ${tablesOf(g)}`).toBe(`${stop} ${were}`);
    if (!wrote[stop]) continue;
    sim.frames(wrote[stop]);
    expect(`${stop} ${tablesOf(g) == were}`).toBe(`${stop} false`);
    sim.press("R").frames(10);
    expect(`${stop} ${tablesOf(g)}`).toBe(`${stop} ${were}`);
  }
});

// A verdict says the other thing when the game does.
test("the damage table and the upgrade taken away again: NO EFFECT", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20);
  const said = (stop: number, frames: number, undo: () => void) => {
    const from = sim.printed().length;
    sim.press("N");
    for (let i = 0; i < frames; i++) { sim.frames(1); undo(); }
    return sim.printed().slice(from).filter((l) => l.includes("NO EFFECT")).map((l) => l.split(/[:,]/)[0]).join();
  };
  for (let i = 1; i < 5; i++) sim.press("N").frames(12);
  expect(said(5, 300, () => { g.u8[0x58d2b0 + 9] = 0; })).toBe("Upgrade at 2");
  sim.press("N").frames(12);
  const row = Array.from({ length: 25 }, (_, i) => g.m.getUint32(0x515b84 + 4 * i, true));
  expect(said(7, 520, () => row.forEach((v, i) => g.m.setUint32(0x515b84 + 4 * i, v, true)))).toBe("Marine,Hydralisk,Vulture,Stukov");
});
test("an attacker put into what is none: HEARD, WRONG", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20).press("N").frames(12).press("N");
  for (let i = 0; i < 230; i++) {
    sim.frames(1);
    for (const u of sim.units({ owner: P1, type: SMALL })) g.u8[UNIT_TABLE + UNIT_BYTES * (u as unknown as { slot: number }).slot + 0x90] = 1;
  }
  expect(sim.printed().filter((l) => l.includes("HEARD, WRONG")).map((l) => l.split(" (")[0]).join()).toBe("Your own fire");
});
