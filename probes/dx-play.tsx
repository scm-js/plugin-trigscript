// What the rounds after 4.8.0 changed and only the game itself can answer (docs/v4-plan.md), to play in Remastered before the
// release: a tank or a Goliath given away with its guns, effects that reach the guns, whose kill a shot is that outlives its
// shooter, the totals kill({ by }) writes, made texts outside the chat area, an async handler of 60 tasks at once,
// every(seconds(1)), and a player's newest unit given away. Eight stops after a page that waits. N goes on, B back, R runs the
// stop again. A stop does nothing in its first two seconds. The newest unit is the last stop on purpose: give() writes the head of
// a player's list of units there, which Remastered does nothing with, and what follows of it must not reach another stop.
//
//   npx tsx probes/lib/combat-play-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript DX play" npx tsx scripts/build-fixture.mts probes/dx-play.tsx fixtures/eud/trigscript-dx-play.scx fixtures/eud/combat-play-base.scx
//
// Its tests (every stop run through in the lifted 1.16.1 game, its verdicts read; the simulator has no fights):
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/dx-play.tsx fixtures/eud/combat-play-base.scx
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, on, start, until, sleep, seconds, nextFrame, frames, always, trigger, setAllianceStatus, centerLocation, centerView, reserveLocation, createUnit, countUnits, unitsOf, unitsAt, select, deaths, setDeaths, kills, kill as killed, killUnit, killUnitAt, stats, ui, print, transmission, setMissionObjectives, leaderboardKills, units, orders, weapons, P1, P2, P3, test, expect, type Player, type Unit, type UnitType, type Sim } from "trigscript";
import { every } from "trigscript/timers";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made");
const AREA = reserveLocation("where a stop looks");
const BACK = reserveLocation("where one fell");
const STOPS = 8;
/** How long a stop waits before it does anything: the time to press N again, past a stop that ends the game. */
const BEFORE_A_STOP = 48;

// Player 3 is your ally, Player 2 the enemy of both.
trigger(P1, [always()], [setAllianceStatus(P2, "enemy"), setAllianceStatus(P3, "ally")]);
trigger(P2, [always()], [setAllianceStatus(P1, "enemy"), setAllianceStatus(P3, "enemy")]);
trigger(P3, [always()], [setAllianceStatus(P1, "ally"), setAllianceStatus(P2, "enemy")]);

// Targets: they stand still and carry nothing. MEDIUM is stop 6's alone.
const SMALL = units.TerranCivilian, MEDIUM = units.SarahKerriganGhost, LARGE = units.GuiMontagFirebat;
const TANK = units.TerranSiegeTankTankMode, SIEGED = units.TerranSiegeTankSiegeMode, GOLIATH = units.TerranGoliath, MARINE = units.TerranMarine;
const TOUGH = 4000;
const LANES = 8;

// A dword of the game's memory is a player's deaths of unit 0, counted from the deaths table on.
const NO_TYPE = 0 as UnitType;
const DEATHS = 0x58a364;
const cell = (address: number) => ((address - DEATHS) / 4) as Player;
/** Minus the computer's clock in milliseconds. */
const CLOCK = 0x51ce8c;
const SELECTED = 0x6284b8;
// The unit table, 336 bytes a unit. A write at a place worked out in the game is a Set Deaths of a type: 48 bytes a type, so
// seven types are a unit, and 32 units lie within the game's 228.
const UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336;
const RUNS = Array.from({ length: 53 }, (_, i) => 1668 - 32 * i);

const TITLES = [
  "a tank and a Goliath given away", "effects reach the guns", "whose kill is a shot in the air", "kills a script counts",
  "texts made in the game", "60 kills at once, a task for each", "every second", "your newest unit given away",
];
// Stop 5's long texts say how long they are: "40" stands at the 40th letter, and so on.
const ruler = (to: number) => Array.from({ length: to / 20 }, (_, i) => `${String(20 * (i + 1)).padStart(19, "-")} `).join("");
const R180 = ruler(180), R200 = ruler(200);

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));

  /** The stop the tour is at, 0 for the page it opens with. */
  let at = 0;
  let made = false;
  /** Whether the stop has begun, and how far it has got: a line shows once its number is in. */
  let begun = false, done = 0;
  /** What the lines show: 1 as it should be, 2 wrong, 0 neither. */
  const shown = [0, 0, 0, 0, 0, 0, 0, 0];
  /** Set while the panel of lines is off, for the texts of stop 5. */
  let quiet = false;

  /* ── What the events say ── */

  let laneX = 0, laneY = 0, laneWidth = 0;
  const hits = Array.from({ length: LANES }, () => 0), last = Array.from({ length: LANES }, () => 0);
  const killedHere = Array.from({ length: LANES }, () => 0), killedBy = Array.from({ length: LANES }, () => 0);
  /** Whose the hits should be, and how many were another's. */
  let whose: Player = P1, strange = 0;
  const heardFor = [0, 0, 0, 0, 0, 0, 0, 0];

  /** The lane a place is in, -1 for none. */
  function laneOf(x: number, y: number): number {
    if (laneWidth == 0 || y < laneY - 16 || y > laneY + 16 || x < laneX) return -1;
    const i = Math.floor((x - laneX) / laneWidth);
    return i < LANES ? i : -1;
  }
  on.attacked((u, amount, by) => {
    const i = laneOf(u.x, u.y);
    if (i >= 0) { hits[i] += 1; last[i] = amount; if (by != whose) strange++; }
  });
  on.killed((u, by) => {
    heardFor[by] += 1;
    const i = laneOf(u.x, u.y);
    if (i >= 0) { killedHere[i] += 1; killedBy[i] = by + 1; }
  });
  function forget() {
    for (let i = 0; i < LANES; i++) { hits[i] = 0; last[i] = 0; killedHere[i] = 0; killedBy[i] = 0; heardFor[i] = 0; }
    strange = 0;
  }
  function setLanes(x: number, y: number, width: number) { laneX = x; laneY = y; laneWidth = width; }

  /* ── 6: a task for each kill ── */

  let started = 0, finished = 0, mixed = 0, waiting = 0, mostWaiting = 0, sums = 0;
  const paid = [0, 0, 0, 0, 0, 0, 0, 0];
  on.killed({ owner: P2, type: MEDIUM }, async (u, by) => {
    started++;
    const mine = started, x = u.x, y = u.y;
    let sum = 0;
    for (let i = 0; i < 4; i++) { if (i == 2) continue; sum += mine * i; }
    waiting++;
    if (waiting > mostWaiting) mostWaiting = waiting;
    await sleep(frames(20 + mine % 7));
    // One of the killer's own stands where it fell.
    centerLocation(BACK, x, y, 64, 64);
    createUnit(by, MARINE, 1, BACK);
    if (by == P1) sum += 1000; else sum += 3000;
    await sleep(frames(12));
    if (sum != 4 * mine + (by == P1 ? 1000 : 3000) || u.x != x || u.y != y) mixed++;
    sums += mine;
    paid[by] += 1;
    waiting--;
    finished++;
    // (30 for each of the two players. The room is laid out for eight: at 64 the map is 22 MB in the game's memory, not 18.6.)
  }, { max: 32 });

  /* ── What the stops found ── */

  let looped = 0, counted = 0, loopedAfter = 0, siegeHit = 0, siegeHits = 0, isSieged = false, mostCooldown = 0, isFound = true;
  const before = [0, 0, 0, 0], during = [0, 0, 0, 0], after = [0, 0, 0, 0];
  const credit = [0, 0], creditCount = [0, 0], otherCount = [0, 0], heard = [0, 0, 0], game = [0, 0, 0];
  const total = [0, 0, 0, 0, 0, 0];
  let theBoard = 0, round = 0, ticks = 0, tickMs = 0, tickFrames = 0, run = 0, slowest = 0, stood = 0;
  const yours = [0, 0, 0, 0], theirs = [0, 0, 0, 0];

  const verdict = (shows: number) => shows == 1 ? "\x07works" : shows == 2 ? "\x06WRONG" : "\x03not clear";

  // Eleven lines at the most: the stop's title, nine of its own, and the keys. Off while stop 5 shows its texts.
  start(async () => {
    while (true) {
      const board = ui.lines(P1, () => (
        <>
          <line color="yellow">{at == 0 ? "TrigScript DX play: 8 stops" : `STOP ${at} of 8: ${TITLES[at - 1]}`}</line>
          {at == 0 && <>
            <line>Start the recording, then press N. Each stop runs by itself.</line>
            <line>Wait for "Done, N goes on" before the next N.</line>
            <line>Only stop 5 needs your eyes, and the menu (F10).</line>
          </>}
          {at > 0 && !begun && <line>Begins in two seconds. N now goes past it.</line>}
          {begun && at == 1 && <>
            <line>A tank, a sieged tank, a Goliath: yours, then given to Player 3</line>
            {done > 0 && <line>One unit each, expect 3, 3: the loop {looped}, the game {counted}  {verdict(shown[0])}</line>}
            {done > 1 && <line>Player 3 has, expect 3: {loopedAfter}  {verdict(shown[1])}</line>}
            {done > 0 && <line>Tank: {before[0]} hits for you{done > 1 ? `, then ${after[0]} for Player 3  ${verdict(shown[2])}` : ""}</line>}
            {done > 0 && <line>Sieged tank: {before[1]} hits for you{done > 1 ? `, then ${after[1]} for Player 3  ${verdict(shown[3])}` : ""}</line>}
            {done > 0 && <line>Goliath: {before[2]} hits for you{done > 1 ? `, then ${after[2]} for Player 3  ${verdict(shown[4])}` : ""}</line>}
            {done > 1 && <line>{done > 2 ? `The tank sieged since, expect 70 a hit: ${siegeHit}, ${siegeHits} hits  ${verdict(shown[5])}` : "Now the tank on the left sieges."}</line>}
          </>}
          {begun && at == 2 && <>
            <line>Hits in five seconds: before, with it, and after it</line>
            {done > 0 && <line>Tank, Lockdown (expect 3 or 4, 0, 3 or 4): {before[0]}, {during[0]}, {after[0]}  {verdict(shown[0])}</line>}
            {done > 0 && <line>Goliath, Stim Pack (5 or 6, 9 to 12, 5 or 6): {before[1]}, {during[1]}, {after[1]}  {verdict(shown[1])}</line>}
            {done > 0 && <line>Goliath, cooldown 250 (5 or 6, 0, 5 or 6): {before[2]}, {during[2]}, {after[2]}  {verdict(shown[2])}</line>}
            {done > 0 && <line>The tank's cooldown read, at its highest, expect 37 to 39: {mostCooldown}  {verdict(shown[3])}</line>}
          </>}
          {begun && at == 3 && <>
            <line>A Vulture is gone before its shot lands; another had hit first</line>
            {done > 0 && <line>Yours, after Player 3's: Player {credit[0]}, the game {creditCount[0]} and {otherCount[0]} (1, 1 and 0)  {verdict(shown[0])}</line>}
            {done > 1 && <line>Player 3's, after yours: Player {credit[1]}, the game {creditCount[1]} and {otherCount[1]} (3, 1 and 0)  {verdict(shown[1])}</line>}
            {done > 1 && <line>Vultures: 10 of yours and 10 of Player 3's against 20</line>}
            {done > 2 && <line>Kills heard, for 1, 2 and 3: {heard[0]}, {heard[1]}, {heard[2]}</line>}
            {done > 2 && <line>The game's count, the same: {game[0]}, {game[1]}, {game[2]}  {verdict(shown[2])}</line>}
          </>}
          {begun && at == 4 && <>
            <line>Two Zerglings, a Depot and a Barracks, killed in your name</line>
            {done > 0 && <line>Men, expect 2: {total[0]}   Buildings, 2: {total[1]}   Factories, 1: {total[2]}  {verdict(shown[0])}</line>}
            {done > 0 && <line>Any unit, expect 4: {total[3]}  {verdict(shown[1])}</line>}
            {done > 0 && <line>The computer lost, expect 2 men, 2 buildings: {total[4]}, {total[5]}  {verdict(shown[2])}</line>}
            {done > 1 && <line>Your Marine shot one more: men 3, any 5: {before[0]}, {before[1]}  {verdict(shown[3])}</line>}
            {done > 1 && <line>The game's condition, a factory killed: no before, yes now  {verdict(shown[4])}</line>}
            {done > 1 && <line>At the leaderboard your number has to be {theBoard}. Is it?</line>}
          </>}
          {begun && at == 5 && <>
            <line>Four texts were made here, number {round} in each. What the sheet asks:</line>
            <line>1 the centre line   2 the transmissions   3 the leaderboard's title</line>
            <line>4 the name of the selected Civilian, in the panel below</line>
            <line>5 F10, then the mission objectives: open and close them now</line>
          </>}
          {begun && at == 6 && <>
            <line>60 killed in 12 frames, half for you and half for Player 3</line>
            <line>Tasks started: {started}   waiting: {waiting}   finished: {finished}</line>
            {done > 0 && <line>Finished, expect 60: {finished}, at once at the most {mostWaiting}  {verdict(shown[0])}</line>}
            {done > 0 && <line>For you 30, for Player 3 30: {paid[0]}, {paid[2]}   sum 1830: {sums}  {verdict(shown[1])}</line>}
            {done > 0 && <line>Tasks that mixed up their numbers, expect 0: {mixed}  {verdict(shown[2])}</line>}
            {done > 0 && <line>Marines where they fell, expect 60: {stood}  {verdict(shown[3])}</line>}
            {done > 0 && <line>The longest frame, about 42 at Fastest: {slowest} ms</line>}
          </>}
          {begun && at == 7 && <>
            <line>every(seconds(1)), ten times. Ticks: {ticks}</line>
            {done > 0 && <line>Frames, expect 240 or 241: {tickFrames}  {verdict(shown[0])}</line>}
            {done > 0 && <line>By the computer's clock, about 10080 ms at Fastest: {tickMs}  {verdict(shown[1])}</line>}
          </>}
          {begun && at == 8 && <>
            <line>5 Marines of yours, 3 of Player 3's; your newest goes to him</line>
            {done > 0 && <line>Yours, his (expect 4, 4): {yours[0]}, {theirs[0]}  {verdict(shown[0])}</line>}
            {done > 1 && <line>One of yours killed (3, 4): {yours[1]}, {theirs[1]}  {verdict(shown[1])}</line>}
            {done > 2 && <line>All of yours killed (0, 4): {yours[2]}, {theirs[2]}  {verdict(shown[2])}</line>}
            {done > 3 && <line>All of his killed (0, 0): {yours[3]}, {theirs[3]}  {verdict(shown[3])}</line>}
            {done > 3 && <line color="yellow">That was the last stop. Leave the game (F10).</line>}
          </>}
          <line color="yellow">{at == 0 ? "N begins" : "N next stop   B back   R again"}{isFound ? "" : "   (the tank was not found)"}{begun && isDone() ? "   \x07Done, N goes on" : ""}</line>
        </>
      ));
      await until(() => quiet);
      board.cancel();
      await until(() => !quiet);
    }
  });

  /** Whether the stop has shown all it has. */
  function isDone(): boolean {
    if (at == 1 || at == 3) return done > 2;
    if (at == 4) return done > 1;
    if (at == 8) return done > 3;
    return done > 0;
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

  let clock = 0;
  /** Milliseconds since it was last asked. (The computer's clock is kept as minus the milliseconds.) */
  function elapsedMs(): number {
    const read = deaths(cell(CLOCK), NO_TYPE);
    const ms = clock - read;
    clock = read;
    return ms;
  }

  /* ── 1: a tank and a Goliath given away ── */

  /** The order Sieging written into a unit of Player 3's, as his own command would leave it. */
  function siege(place: number) {
    RUNS.forEach((from) => {
      // (The dword holds the owner, 2 for Player 3, the order and the order's state, at its start.)
      if (place >= from && place < from + 32) setDeaths(cell(UNIT_TABLE + UNIT_BYTES * from + 0x4c), (7 * (place - from)) as UnitType, "set", orders.Sieging * 256 + 2);
    });
  }

  async function giveGuns() {
    const x = 704, y = 608;
    show(x, y);
    setTargets();
    setLanes(x - 384, y, 256);
    centerLocation(AREA, x, y - 96, 800, 288);
    // One of each player's stands outside, before and after: what is given is nobody's first unit here (stop 8 asks about that).
    make(P3, SMALL, x, y + 420);
    for (let i = 0; i < 3; i++) make(P2, LARGE, x - 256 + 256 * i, y);
    const tank = make(P1, TANK, x - 256, y - 160);
    make(P1, SIEGED, x, y - 160);
    make(P1, GOLIATH, x + 256, y - 150);
    make(P1, SMALL, x + 64, y + 420);
    await wait(4);
    let place = 0;
    if (tank) { select(P1, tank); place = Math.floor((deaths(cell(SELECTED), NO_TYPE) - UNIT_TABLE) / UNIT_BYTES); } else isFound = false;
    for (const u of unitsAt(AREA, { owner: P1 })) looped++;
    counted = countUnits(P1, units.AnyUnit, AREA);
    whose = P1;
    forget();
    await wait(130);
    for (let i = 0; i < 3; i++) before[i] = hits[i];
    const ofOthers = strange;
    shown[0] = looped == 3 && counted == 3 ? 1 : 2;
    done = 1;
    for (const u of unitsAt(AREA, { owner: P1 })) u.give(P3);
    await wait(4);
    whose = P3;
    forget();
    await wait(130);
    for (const u of unitsAt(AREA, { owner: P3 })) loopedAfter++;
    for (let i = 0; i < 3; i++) {
      after[i] = hits[i];
      shown[2 + i] = before[i] == 0 || ofOthers > 0 ? 0 : after[i] == 0 || strange > 0 ? 2 : 1;
    }
    shown[1] = loopedAfter == 3 && countUnits(P3, units.AnyUnit, AREA) == 3 && countUnits(P1, units.AnyUnit, AREA) == 0 ? 1 : 2;
    done = 2;
    if (isFound) siege(place);
    await wait(80);
    forget();
    await wait(170);
    if (tank) isSieged = tank.type == SIEGED;
    siegeHit = last[0]; siegeHits = hits[0];
    shown[5] = !isSieged ? 0 : siegeHits > 0 && siegeHit == 70 && strange == 0 ? 1 : 2;
    done = 3;
  }

  /* ── 2: effects reach the guns ── */

  async function effects() {
    const x = 1504, y = 608;
    show(x, y);
    setTargets();
    setLanes(x - 384, y, 256);
    for (let i = 0; i < 3; i++) make(P2, LARGE, x - 256 + 256 * i, y);
    const tank = make(P1, TANK, x - 256, y - 160), quick = make(P1, GOLIATH, x, y - 150), held = make(P1, GOLIATH, x + 256, y - 150);
    whose = P1;
    await wait(48);
    forget();
    for (let i = 0; i < 120; i++) { await wait(1); if (tank) if (tank.cooldown > mostCooldown) mostCooldown = tank.cooldown; }
    for (let i = 0; i < 3; i++) before[i] = hits[i];
    if (tank) tank.lockdown = 100;
    if (quick) quick.stim = 100;
    if (held) held.cooldown = 250;
    await wait(2);
    forget();
    await wait(120);
    for (let i = 0; i < 3; i++) during[i] = hits[i];
    if (tank) tank.lockdown = 0;
    if (quick) quick.stim = 0;
    if (held) held.cooldown = 0;
    await wait(8);
    forget();
    await wait(120);
    for (let i = 0; i < 3; i++) after[i] = hits[i];
    shown[0] = before[0] == 0 ? 0 : during[0] == 0 && after[0] > 0 ? 1 : 2;
    shown[1] = before[1] == 0 ? 0 : 2 * during[1] >= 3 * before[1] && after[1] < during[1] && after[1] > 0 ? 1 : 2;
    shown[2] = before[2] == 0 ? 0 : during[2] == 0 && after[2] > 0 ? 1 : 2;
    shown[3] = mostCooldown >= 30 && mostCooldown <= 40 ? 1 : 2;
    done = 1;
  }

  /* ── 3: whose kill ── */

  /** A Marine of one player's hits a unit; a Vulture of the other's shoots at it and is taken away while its shot is in the air. */
  async function goneShooter(lane: number, x: number, y: number, by: Player, first: Player) {
    const target = make(P2, SMALL, x, y), marine = make(first, MARINE, x + 90, y - 40);
    let waited = 0;
    while (target && target.hp == TOUGH && waited < 120) { await wait(1); waited++; }
    if (marine) marine.remove();
    await wait(8);
    if (target) target.hp = 15;
    const mineWere = kills(by, SMALL), othersWere = kills(first, SMALL);
    const vulture = make(by, units.TerranVulture, x, y - 140);
    waited = 0;
    while (vulture && vulture.cooldown == 0 && waited < 120) { await wait(1); waited++; }
    if (vulture) vulture.remove();
    let inTheAir = false;
    if (target) inTheAir = target.hp > 0;
    waited = 0;
    while (target && target.hp > 0 && waited < 48) { await wait(1); waited++; }
    await wait(8);
    credit[lane] = killedBy[lane];
    creditCount[lane] = kills(by, SMALL) - mineWere;
    otherCount[lane] = kills(first, SMALL) - othersWere;
    shown[lane] = target || !inTheAir ? 0 : credit[lane] == by + 1 && killedHere[lane] == 1 && creditCount[lane] == 1 && otherCount[lane] == 0 ? 1 : 2;
  }

  async function credits() {
    const x = 2304, y = 608;
    show(x, y);
    setTargets();
    setLanes(x - 384, y, 384);
    forget();
    await goneShooter(0, x - 192, y, P1, P3);
    done = 1;
    await goneShooter(1, x + 192, y, P3, P1);
    done = 2;
    await wait(24);
    clearUnits();
    await wait(6);
    const were1 = kills(P1, units.Men), were2 = kills(P2, units.Men), were3 = kills(P3, units.Men);
    for (let c = 0; c < 2; c++) for (let r = 0; r < 5; r++) {
      make(P1, units.TerranVulture, x - 90 - 36 * c, y - 180 + 36 * r);
      make(P3, units.TerranVulture, x - 90 - 36 * c, y + 36 * r);
      make(P2, units.TerranVulture, x + 90 + 36 * c, y - 180 + 36 * r);
      make(P2, units.TerranVulture, x + 90 + 36 * c, y + 36 * r);
    }
    forget();
    let waited = 0;
    while (waited < 600 && countUnits(P2, units.TerranVulture) > 0 && countUnits(P1, units.TerranVulture) + countUnits(P3, units.TerranVulture) > 0) { await wait(1); waited++; }
    // Whoever is left cannot be hurt, and the shots in the air and the last deaths come in.
    for (const u of unitsOf(P1)) u.invincible = true;
    for (const u of unitsOf(P2)) u.invincible = true;
    for (const u of unitsOf(P3)) u.invincible = true;
    await wait(48);
    heard[0] = heardFor[0]; heard[1] = heardFor[1]; heard[2] = heardFor[2];
    game[0] = kills(P1, units.Men) - were1; game[1] = kills(P2, units.Men) - were2; game[2] = kills(P3, units.Men) - were3;
    shown[2] = game[0] + game[1] + game[2] == 0 ? 0 : heard[0] == game[0] && heard[1] == game[1] && heard[2] == game[2] ? 1 : 2;
    done = 3;
  }

  /* ── 4: the totals ── */

  async function totals() {
    const x = 704, y = 1408;
    show(x, y);
    const men = kills(P1, units.Men), buildings = kills(P1, units.Buildings), factories = kills(P1, units.Factories), any = kills(P1, units.AnyUnit);
    const lostMen = deaths(P2, units.Men), lostBuildings = deaths(P2, units.Buildings);
    const a = make(P2, units.ZergZergling, x - 200, y - 40), b = make(P2, units.ZergZergling, x - 140, y - 40), depot = make(P2, units.TerranSupplyDepot, x, y), barracks = make(P2, units.TerranBarracks, x + 200, y);
    leaderboardKills("Killed by", units.AnyUnit);
    let saysBefore = false;
    if (killed(P1, units.Factories, ">=", 1)) saysBefore = true;
    await wait(36);
    if (a) a.kill({ by: P1 });
    if (b) b.damage(100, { by: P1 });
    if (depot) depot.kill({ by: P1 });
    if (barracks) barracks.damage(5000, { by: P1 });
    await wait(12);
    total[0] = kills(P1, units.Men) - men; total[1] = kills(P1, units.Buildings) - buildings; total[2] = kills(P1, units.Factories) - factories; total[3] = kills(P1, units.AnyUnit) - any;
    total[4] = deaths(P2, units.Men) - lostMen; total[5] = deaths(P2, units.Buildings) - lostBuildings;
    shown[0] = total[0] == 2 && total[1] == 2 && total[2] == 1 ? 1 : 2;
    shown[1] = total[3] == 4 ? 1 : 2;
    shown[2] = total[4] == 2 && total[5] == 2 ? 1 : 2;
    done = 1;
    // And one the game counts itself, on top.
    const prey = make(P2, units.ZergLarva, x - 170, y + 90), last_ = make(P2, units.ZergZergling, x - 170, y - 40);
    if (prey) prey.remove();
    if (last_) last_.hp = 5;
    make(P1, MARINE, x - 100, y - 100);
    let waited = 0;
    while (last_ && last_.hp > 0 && waited < 200) { await wait(1); waited++; }
    await wait(12);
    before[0] = kills(P1, units.Men) - men; before[1] = kills(P1, units.AnyUnit) - any;
    theBoard = any + before[1];
    shown[3] = before[0] == 3 && before[1] == 5 ? 1 : 2;
    let saysAfter = false;
    if (killed(P1, units.Factories, ">=", 1)) saysAfter = true;
    shown[4] = saysBefore == (factories > 0) && saysAfter ? 1 : 2;
    done = 2;
  }

  /* ── 5: made texts ── */

  async function texts() {
    const x = 1504, y = 1408;
    show(x, y);
    round++;
    quiet = true;
    const civilian = make(P1, SMALL, x, y - 60);
    make(P1, MARINE, x + 60, y - 60);
    await wait(4);
    stats(SMALL).name = `시민 Civilian no. ${round}`;
    if (civilian) select(P1, civilian);
    setMissionObjectives(`목표 Objectives no. ${round}\n${R180}\n한글 끝 END ${round}`);
    leaderboardKills(`킬 Kills no. ${round}`, units.AnyUnit);
    print(`STOP 5: texts made in the game, no. ${round}`);
    print(`At the centre: a short line, "가운데 Centre no. ${round}"`);
    print(`가운데 Centre no. ${round}`, { position: "center" });
    await wait(120);
    print(`At the centre: a line of 216 bytes, "끝 END ${round}" at its end`);
    print(`${R200}한글 끝 END ${round}`, { position: "center" });
    await wait(168);
    print("A transmission, short:");
    transmission(`통신 Transmission no. ${round}`, MARINE, SPOT, "set", 0, "sound\\glue\\mousedown2.wav", 0);
    await wait(120);
    print(`A transmission of 229 bytes, "끝 END ${round}" at its end:`);
    transmission(`통신 no. ${round} ${R200}한글 끝 END ${round}`, MARINE, SPOT, "set", 0, "sound\\glue\\mousedown2.wav", 0);
    await wait(192);
    quiet = false;
    done = 1;
  }

  /* ── 6: 60 kills at once ── */

  async function burst() {
    const x = 2304, y = 1408;
    show(x, y);
    setTargets();
    centerLocation(AREA, x, y - 70, 620, 280);
    started = 0; finished = 0; mixed = 0; waiting = 0; mostWaiting = 0; sums = 0; paid[0] = 0; paid[2] = 0;
    for (let c = 0; c < 12; c++) for (let r = 0; r < 5; r++) make(P2, MEDIUM, x - 242 + 44 * c, y - 158 + 44 * r);
    await wait(48);
    elapsedMs();
    let waited = 0, n = 0;
    while (waited < 90 && (finished < 60 || waited < 60)) {
      if (waited < 12) {
        let taken = 0;
        for (const u of unitsAt(AREA, { owner: P2, type: MEDIUM })) {
          if (taken == 5) break;
          if (n % 2 == 0) u.kill({ by: P1 }); else u.kill({ by: P3 });
          n++;
          taken++;
        }
      }
      await wait(1);
      waited++;
      const ms = elapsedMs();
      if (ms > slowest) slowest = ms;
    }
    stood = countUnits(P1, MARINE, AREA) + countUnits(P3, MARINE, AREA);
    shown[0] = finished == 60 && started == 60 && waiting == 0 && mostWaiting == 60 ? 1 : 2;
    shown[1] = paid[0] == 30 && paid[2] == 30 && sums == 1830 ? 1 : 2;
    shown[2] = mixed == 0 && finished > 0 ? 1 : 2;
    shown[3] = stood == 60 ? 1 : 2;
    done = 1;
  }

  /* ── 7: every second ── */

  async function everySecond() {
    ticks = 0;
    const mine = ++run;
    elapsedMs();
    // (Stopped with the stop: a tick of a run before is not counted.)
    every(seconds(1), () => { if (mine == run) ticks++; }, 10);
    let waited = 0;
    while (ticks < 10 && waited < 400) { await wait(1); waited++; }
    tickMs = elapsedMs();
    tickFrames = waited;
    shown[0] = ticks == 10 && waited >= 239 && waited <= 241 ? 1 : 2;
    shown[1] = tickMs >= 9700 && tickMs <= 10600 ? 1 : 0;
    done = 1;
  }

  /* ── 8: the newest unit given away ── */

  function countBoth(i: number) {
    yours[i] = 0; theirs[i] = 0;
    for (const u of unitsOf(P1, { type: MARINE })) yours[i] += 1;
    for (const u of unitsOf(P3, { type: MARINE })) theirs[i] += 1;
  }

  async function giveNewest() {
    const x = 704, y = 2200;
    show(x, y);
    centerLocation(AREA, x, y, 640, 320);
    for (let i = 0; i < 3; i++) make(P3, MARINE, x + 60 + 50 * i, y);
    for (let i = 0; i < 4; i++) make(P1, MARINE, x - 60 - 50 * i, y);
    const newest = make(P1, MARINE, x, y - 60);
    await wait(36);
    if (newest) newest.give(P3);
    await wait(36);
    countBoth(0);
    shown[0] = yours[0] == 4 && theirs[0] == 4 ? 1 : 2;
    done = 1;
    await wait(24);
    killUnitAt(P1, MARINE, 1, AREA);
    await wait(36);
    countBoth(1);
    shown[1] = yours[1] == 3 && theirs[1] == 4 ? 1 : 2;
    done = 2;
    await wait(24);
    killUnit(P1, MARINE);
    await wait(36);
    countBoth(2);
    shown[2] = yours[2] == 0 && theirs[2] == 4 ? 1 : 2;
    done = 3;
    await wait(24);
    killUnit(P3, MARINE);
    await wait(36);
    countBoth(3);
    shown[3] = yours[3] == 0 && theirs[3] == 0 ? 1 : 2;
    done = 4;
  }

  async function runStop() {
    if (at > 0) {
      await wait(BEFORE_A_STOP);
      begun = true;
    }
    if (at == 1) await giveGuns();
    else if (at == 2) await effects();
    else if (at == 3) await credits();
    else if (at == 4) await totals();
    else if (at == 5) await texts();
    else if (at == 6) await burst();
    else if (at == 7) await everySecond();
    else if (at == 8) await giveNewest();
    // What it found stays on the screen until a key is pressed.
    while (true) await wait(1);
  }

  while (true) {
    try {
      await runStop();
    } catch {
      const by = step;
      step = -1;
      if (made) clearUnits();
      begun = false;
      quiet = false;
      done = 0;
      laneWidth = 0;
      run++;
      looped = 0; counted = 0; loopedAfter = 0; isSieged = false; isFound = true; mostCooldown = 0; slowest = 0;
      for (let i = 0; i < 8; i++) shown[i] = 0;
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour" });

/** The lifted game, null in the simulator, which has no fights. */
interface Game { m: DataView; u8: Uint8Array; over: boolean }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;
/** How far each stop gets by itself, and how many verdicts it gives. */
const LAST = [0, 3, 1, 3, 2, 1, 1, 1, 4], VERDICTS = [0, 6, 4, 3, 5, 0, 4, 2, 4];
/** Presses N and runs the stop to its end; gives the lines it said. (The lifted game has no clock: the test is it, 42 milliseconds a frame.) */
function runStop(sim: Sim, stop: number, each?: () => void): string[] {
  const g = gameOf(sim)!, from = sim.printed().length;
  sim.press("N");
  for (let i = 0; i < 1800; i++) {
    sim.frames(1);
    each?.();
    g.m.setInt32(CLOCK, g.m.getInt32(CLOCK, true) - 42, true);
    const { at, begun, done } = sim.program("tour");
    if (at == stop && begun && done >= LAST[stop]) break;
  }
  sim.frames(6);
  return sim.printed().slice(from).map((l) => l.trim());
}
const BAD = /WRONG|not clear|not found|EUD|TrigScript:/;

/** What the texts of stop 5 are to be: the ends say whether anything was cut. */
const TEXTS = ["Centre no. 1", "END 1", "Transmission no. 1"];

test("all eight stops in a row, each to its end: every verdict is works", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20);
  for (let stop = 1; stop <= STOPS; stop++) {
    const lines = runStop(sim, stop), is = (what: unknown) => `stop ${stop}: ${what}`;
    expect(is(lines.filter((l) => BAD.test(l)).join())).toBe(is(""));
    expect(is(new Set(lines.filter((l) => l.endsWith("works")).map((l) => l.replace(/[\d:].*/, ""))).size >= Math.min(VERDICTS[stop], 2))).toBe(is(true));
    const { shown } = sim.program("tour");
    expect(is((shown as number[]).join(""))).toBe(is("1".repeat(VERDICTS[stop]).padEnd(8, "0")));
    // (Longer than this and Remastered goes on in a second line, past the eleven it shows. Stop 5's texts are meant to be long.)
    if (stop == 5) for (const text of TEXTS) expect(is(lines.some((l) => l.endsWith(text)))).toBe(is(true));
    else expect(is(lines.filter((l) => l.length > 76).join())).toBe(is(""));
    expect(is(g.over)).toBe(is(false));
  }
});

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 8`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(8);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
  // Stop 5 left while its texts show: the panel comes back.
  for (let i = 3; i <= 5; i++) sim.press("N").frames(20);
  sim.frames(200).press("N").frames(40); isAt(6);
});

// A verdict says WRONG when the game does something else. Each test runs up to its stop, then does to the game's memory what a
// game without the feature would have there.
const upTo = (sim: Sim, stop: number) => { sim.frames(20); for (let i = 1; i < stop; i++) sim.press("N").frames(12); };
const wrongs = (lines: string[]) => new Set(lines.filter((l) => l.includes("WRONG")).map((l) => l.split(/[:,(]/)[0].trim()));
const at = (u: { slot?: number } | unknown) => UNIT_TABLE + UNIT_BYTES * (u as { slot: number }).slot;
/** Where the guns of a unit are: their record's address, from the hull's pointer to it. */
const gunsOf = (g: Game, hull: number) => g.m.getUint32(hull + 0x70, true);

test("guns that fall silent for the new owner: WRONG at stop 1", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  upTo(sim, 1);
  // (What is given away here is nobody's first unit, before and after: that is stop 8's.)
  let isHead = false;
  const said = wrongs(runStop(sim, 1, () => {
    if ((sim.program("tour").done as number) > 0) for (const p of [0, 2]) { const first = g.m.getUint32(0x6283f8 + 4 * p, true); if (g.m.getUint16(first + 0x64, true) != SMALL) isHead = true; }
    for (const type of [TANK, SIEGED, GOLIATH]) for (const u of sim.units({ owner: P3, type })) { const guns = gunsOf(g, at(u)); if (guns) g.u8[guns + 0x55] = 50; } }));
  expect([...said].sort().join()).toBe("Goliath,Sieged tank,Tank,The tank sieged since");
  expect(isHead).toBe(false);
});
test("the effects kept from the guns: WRONG at stop 2", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  upTo(sim, 2);
  const said = wrongs(runStop(sim, 2, () => {
    for (const type of [TANK, GOLIATH]) for (const u of sim.units({ owner: P1, type })) { const guns = gunsOf(g, at(u)); if (!guns) continue; g.u8[guns + 0x115] = 0; g.u8[guns + 0x117] = 0; if (g.u8[guns + 0x55] > 60) g.u8[guns + 0x55] = 0; }
  }));
  expect([...said].join()).toBe("Tank,Goliath");
});
test("the totals of kills not written: WRONG at stop 4", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  upTo(sim, 4);
  const said = wrongs(runStop(sim, 4, () => { for (const table of [0x581ea4, 0x581ff4, 0x582114]) g.m.setUint32(table, 0, true); }));
  expect([...said].join()).toBe("Men,Any unit,Your Marine shot one more,The game's condition");
});

// Remastered keeps its own heads of the players' lists of units and does nothing with a write of them (data/allowlist.json,
// 0x6283f8): here they are put back after the frame of the give, which is as near to it as the 1.16.1 game comes.
test("the heads of the lists not written: WRONG at stop 8", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  upTo(sim, 8);
  const heads = () => [0, 2].map((p) => g.m.getUint32(0x6283f8 + 4 * p, true));
  let were = heads(), isPut = false;
  const said = wrongs(runStop(sim, 8, () => {
    const now = heads();
    if (!isPut && now[0] != were[0] && sim.count(P3, MARINE) == 4) { isPut = true; g.m.setUint32(0x6283f8, were[0], true); g.m.setUint32(0x628400, were[1], true); }
    else were = now;
  }));
  expect(isPut).toBe(true);
  expect([...said].join()).toBe("All of yours killed,All of his killed");
});
