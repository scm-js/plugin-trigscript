// What only the lifted 1.16.1 game had said of u.give() (docs/v4-plan.md, "Scripts that were silently wrong"), to play in
// Remastered: the game's own counts of units, countUnits() and command() without a location, and the supply go with a unit that is
// given away. Four stops after a page that waits. N goes on, B back, R runs the stop again. A stop does nothing in its first two
// seconds. It says "works" or "FAILED" by the map's own numbers; what the top bar shows is for the recording, and the map says
// what it has to be. What is asked of a person is in probes/answers/give-play.txt.
//
//   npx tsx probes/lib/combat-play-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/combat-play-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript give units" npx tsx scripts/build-fixture.mts probes/give-play.tsx fixtures/eud/trigscript-give-play.scx fixtures/eud/combat-play-base.scx
//
// Its tests (every stop run through in the lifted 1.16.1 game, which also tells what its top bar shows; the simulator has neither
// supply nor fights, and runs the tour):
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/give-play.tsx fixtures/eud/combat-play-base.scx
// probe-players: {"2":{"type":5,"race":1,"force":0}}
import { program, on, sleep, nextFrame, frames, always, trigger, setAllianceStatus, centerLocation, centerView, reserveLocation, createUnit, countUnits, unitsOf, select, supply, setResources, local, stats, memory, ui, units, orders, races, weapons, P1, P2, P3, test, expect, type Player, type Sim, type Unit, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made");
const STOPS = 4;
/** How long a stop waits before it does anything: the time to press N again, past a stop that ends the game. */
const BEFORE_A_STOP = 48;
/** Frames something stays as it is, for the top bar to be read in the recording. */
const TO_SEE = 96;

// Player 3 is your ally and gets the units, Player 2 the enemy of both.
trigger(P1, [always()], [setAllianceStatus(P2, "enemy"), setAllianceStatus(P3, "ally")]);
trigger(P2, [always()], [setAllianceStatus(P1, "enemy"), setAllianceStatus(P3, "enemy")]);
trigger(P3, [always()], [setAllianceStatus(P1, "ally"), setAllianceStatus(P2, "enemy")]);

const MARINE = units.TerranMarine, TANK = units.TerranSiegeTankTankMode, GOLIATH = units.TerranGoliath, BUNKER = units.TerranBunker, DROPSHIP = units.TerranDropship;
const DEPOT = units.TerranSupplyDepot, OVERLORD = units.ZergOverlord, PYLON = units.ProtossPylon, BARRACKS = units.TerranBarracks;
/** One of yours that stands by, for its sight: the units of Player 3 are in the fog without it. It takes no supply, and no line counts it. */
const WATCHER = units.TerranCivilian;
/** Stop 3's targets: they stand still, hold much and have nothing to shoot with. */
const TARGET = units.GuiMontagFirebat, TOUGH = 4000;

/** What is given at stop 1: 3, 7 and 5 supply, and a Barracks for the game's count of buildings. */
const MIX: readonly (readonly [UnitType, number])[] = [
  [units.ZergZergling, 4], [units.ZergHydralisk, 1], [MARINE, 3], [TANK, 1], [GOLIATH, 1], [units.ProtossZealot, 2], [units.ProtossProbe, 1], [BARRACKS, 1],
];
/** What is given at stop 4: 2, 4 and 4 supply. */
const FEW: readonly (readonly [UnitType, number])[] = [[units.ZergHydralisk, 2], [MARINE, 4], [units.ProtossZealot, 2]];
/** Every type a line counts. */
const COUNTED = [units.ZergZergling, units.ZergHydralisk, MARINE, TANK, GOLIATH, units.ProtossZealot, units.ProtossProbe, BARRACKS, BUNKER, DROPSHIP];

// The game's tables: units by type and player, 48 bytes a type, with the unfinished ones and without; supply in use, in
// halves, 144 bytes a race. Read as they are, a count that went below 0 is a number past four thousand million.
const ALL = 0x582324, FINISHED = 0x584de4, PROVIDED = 0x582144, IN_USE = 0x582174, CLASSES = 0x581de4;
// A unit's record: the next one, its player, its order and the order's state, the unit the order is aimed at, its type, a hull's gun.
const FIRST_UNIT = 0x628430, NEXT = 0x04, OWNER = 0x4c, ORDER = 0x4d, STATE = 0x4e, AIMED_AT = 0x5c, TYPE = 0x64, GUN = 0x70;

const TITLES = ["units of all three races", "room for one more Marine", "guns, and who sits inside", "given units die"];

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));

  /** The stop the tour is at, 0 for the page it opens with. */
  let at = 0;
  let made = false;
  /** Whether the stop has begun, and how far it has got: a line shows once its number is in. */
  let begun = false, done = 0;
  /** What the lines show: 1 as it should be, 2 not, 0 not known yet. */
  const shown = [0, 0, 0, 0, 0];
  /** What the top bar has to show now: in use and the most, for each race. A race with none to give it room is not there. */
  const top = [0, 0, 0, 0, 0, 0];

  /* ── What a player has: by the game's counts, by a walk over the units, and his supply ── */

  let game = 0, walk = 0, differ = 0, zerg = 0, terran = 0, protoss = 0;
  function look(p: Player) {
    game = 0; walk = 0; differ = 0;
    COUNTED.forEach((type) => {
      let here = 0, there = 0;
      // (Asked of each by its name: a count is of a player known when the map is built.)
      if (p == P1) { here = countUnits(P1, type); for (const u of unitsOf(P1, { type })) there++; }
      else { here = countUnits(P3, type); for (const u of unitsOf(P3, { type })) there++; }
      if (here != there) differ++;
      game += here;
      walk += there;
    });
    if (p == P1) { zerg = supply(P1, "used", races.Zerg); terran = supply(P1, "used", races.Terran); protoss = supply(P1, "used", races.Protoss); }
    else { zerg = supply(P3, "used", races.Zerg); terran = supply(P3, "used", races.Terran); protoss = supply(P3, "used", races.Protoss); }
  }
  /** Whether what was looked at is so many units and so much supply, by either count. */
  const isSo = (n: number, z: number, t: number, p: number) => game == n && walk == n && differ == 0 && zerg == z && terran == t && protoss == p;

  const yours = Array.from({ length: 4 }, () => 0), walked = Array.from({ length: 4 }, () => 0), his = Array.from({ length: 4 }, () => 0), hisWalked = Array.from({ length: 4 }, () => 0);
  const yourZ = [0, 0, 0, 0], yourT = [0, 0, 0, 0], yourP = [0, 0, 0, 0], hisZ = [0, 0, 0, 0], hisT = [0, 0, 0, 0], hisP = [0, 0, 0, 0];
  /** Both players looked at and kept as line `i`. True: you have so much, and Player 3 so much. */
  function keep(i: number, n: number, z: number, t: number, p: number, n3: number, z3: number, t3: number, p3: number): boolean {
    look(P1);
    yours[i] = game; walked[i] = walk; yourZ[i] = zerg; yourT[i] = terran; yourP[i] = protoss;
    const first = isSo(n, z, t, p);
    look(P3);
    his[i] = game; hisWalked[i] = walk; hisZ[i] = zerg; hisT[i] = terran; hisP[i] = protoss;
    return first && isSo(n3, z3, t3, p3);
  }
  let men = 0, buildings = 0;
  let isWaitingForM = false, isAstray = false, presses = 0, trained = 0, supplied = 0, trainedLast = 0;
  const before = [0, 0, 0], after = [0, 0, 0];
  /** Whose the guns of his Tank and his Goliath are, 3 for Player 3. */
  const guns = [0, 0];
  /** The largest number in the game's tables for these types and the supply, when all should be gone. */
  let largest = 0;
  let isLoaded = true;

  const verdict = (shows: number) => shows == 1 ? "\x07works" : shows == 2 ? "\x06FAILED" : "";

  // Eleven lines at the most: the stop's title, nine of its own, and the keys.
  ui.lines(P1, () => (
    <>
      <line color="yellow">{at == 0 ? "TrigScript give units: 4 stops" : `STOP ${at} of 4: ${TITLES[at - 1]}`}</line>
      {at == 0 && <>
        <line>Start the recording, then press N.</line>
        <line>Units go from you to Player 3 and back. Watch the top right.</line>
        <line>Wait for "Done, N goes on" before the next N.</line>
      </>}
      {at > 0 && !begun && <line>Begins in two seconds. N now goes past it.</line>}
      {begun && at != 3 && top[1] + top[3] + top[5] > 0 && <line color="yellow">Top right must be:{top[1] > 0 ? `  Zerg ${top[0]}/${top[1]}` : ""}{top[3] > 0 ? `  Terran ${top[2]}/${top[3]}` : ""}{top[5] > 0 ? `  Protoss ${top[4]}/${top[5]}` : ""}</line>}
      {begun && at == 1 && <>
        <line>14 units. "The game" is its own count, "loop" a walk over the units.</line>
        {done > 0 && <line>Yours: the game {yours[0]}, loop {walked[0]}, supply {yourZ[0]} {yourT[0]} {yourP[0]}  {verdict(shown[0])}</line>}
        {done > 1 && <line>Given, yours: the game {yours[1]}, loop {walked[1]}, supply {yourZ[1]} {yourT[1]} {yourP[1]}</line>}
        {done > 1 && <line>Player 3: the game {his[1]}, loop {hisWalked[1]}, supply {hisZ[1]} {hisT[1]} {hisP[1]}  {verdict(shown[1])}</line>}
        {done > 1 && <line>His men and buildings, expect 13 and 1: {men} and {buildings}  {verdict(shown[2])}</line>}
        {done > 2 && <line>Back, yours: the game {yours[2]}, loop {walked[2]}, supply {yourZ[2]} {yourT[2]} {yourP[2]}</line>}
        {done > 2 && <line>Player 3: the game {his[2]}, loop {hisWalked[2]}, supply {hisZ[2]} {hisT[2]} {hisP[2]}  {verdict(shown[3])}</line>}
      </>}
      {begun && at == 2 && <>
        <line>The Barracks is selected. Press M when a line says so.</line>
        <line>1. 8 Marines and one Depot: no room. {done > 0 ? `Trained: ${trained}  ${verdict(shown[0])}` : isWaitingForM ? "\x03Press M now" : ""}</line>
        {(done > 1 || (done == 1 && isWaitingForM)) && <line>2. A Depot, an Overlord, a Pylon given to you. {done > 1 ? `Trained: ${supplied}  ${verdict(shown[1])}` : "\x03Press M now"}</line>}
        {(done > 2 || (done == 2 && isWaitingForM)) && <line>3. A Depot, an Overlord, a Pylon given away. {done > 2 ? `Trained: ${trainedLast}  ${verdict(shown[2])}` : "\x03Press M now"}</line>}
        {isWaitingForM && isAstray && <line color="red">The Barracks is not selected. Click it, then press M.</line>}
      </>}
      {begun && at == 3 && <>
        <line>{done == 0 ? "Two Marines go into the Bunker. All shoot, yours." : "Tank, Goliath and Bunker are Player 3's now."}</line>
        {!isLoaded && <line color="red">The Marines did not get into the Bunker. Press R.</line>}
        {done > 0 && <line>Tank: {before[0]} hits yours{done > 1 ? `, then ${after[0]} of Player 3's, the gun Player ${guns[0]}'s  ${verdict(shown[0])}` : ""}</line>}
        {done > 0 && <line>Goliath: {before[1]} hits yours{done > 1 ? `, then ${after[1]} of Player 3's, the gun Player ${guns[1]}'s  ${verdict(shown[1])}` : ""}</line>}
        {done > 0 && <line>Marines inside: {before[2]} hits yours{done > 1 ? `, then ${after[2]}, still yours  ${verdict(shown[2])}` : ""}</line>}
        {done > 1 && <line>Yours, expect 2 (the Marines): the game {yours[0]}, loop {walked[0]}, supply {yourT[0]}</line>}
        {done > 1 && <line>Player 3's, expect 3: the game {his[0]}, loop {hisWalked[0]}, supply {hisT[0]}  {verdict(shown[3])}</line>}
        {done > 2 && <line>Bunker gone, 2 Marines out, yours: the game {yours[1]}, loop {walked[1]}  {verdict(shown[4])}</line>}
      </>}
      {begun && at == 4 && <>
        {done == 0 && <line>8 units of Player 3's become yours, and are killed.</line>}
        {done > 0 && <line>8 given to you: the game {yours[0]}, loop {walked[0]}, supply {yourZ[0]} {yourT[0]} {yourP[0]}  {verdict(shown[0])}</line>}
        {done > 1 && <line>Killed: the game {yours[1]}, loop {walked[1]}, supply {yourZ[1]} {yourT[1]} {yourP[1]}  {verdict(shown[1])}</line>}
        {done > 2 && <line>8 given to Player 3, removed: yours {yours[2]}, his {his[2]}, supply {hisZ[2]} {hisT[2]} {hisP[2]}  {verdict(shown[2])}</line>}
        {done > 2 && <line>{isLoaded ? "Two Marines of yours in a Dropship of Player 3's" : "\x06The Marines did not get into the Dropship. Press R."}</line>}
        {done > 3 && <line>Shot down: yours {yours[3]}, his {his[3]}, supply {yourT[3]} and {hisT[3]}  {verdict(shown[3])}</line>}
        {done > 3 && <line>The largest number left in the game's tables, expect 0: {largest}  {verdict(shown[4])}</line>}
      </>}
      <line color="yellow">{at == 0 ? "N begins" : "N next stop   B back   R again"}{begun && isDone() ? "   \x07Done, N goes on" : ""}</line>
    </>
  ));

  /** Whether the stop has shown all it has. */
  function isDone(): boolean { return done == (at == 4 ? 4 : 3); }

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
  function setTop(z: number, zMost: number, t: number, tMost: number, p: number, pMost: number) { top[0] = z; top[1] = zMost; top[2] = t; top[3] = tMost; top[4] = p; top[5] = pMost; }
  /** A Depot, an Overlord and a Pylon of one player's. */
  function makeRoom(owner: Player, x: number, y: number) {
    make(owner, OVERLORD, x - 96, y);
    make(owner, DEPOT, x, y);
    make(owner, PYLON, x + 96, y);
  }

  /** How far a key moves the tour: 1 on, STOPS - 1 back, 0 the same stop again; -1 while none was pressed. */
  let step = -1;
  on.key("N", () => { step = 1; }, { from: P1 });
  on.key("B", () => { step = STOPS - 1; }, { from: P1 });
  on.key("R", () => { step = 0; }, { from: P1 });
  // (With another unit selected M is no order to train.)
  on.key("M", () => { if (isWaitingForM) { if (local.card.buttonSet == BARRACKS) { presses++; isAstray = false; } else isAstray = true; } }, { from: P1 });

  /** Waits so many frames; a key ends the stop from wherever it is. */
  async function wait(count: number) {
    let waited = 0;
    while (waited < count) {
      await nextFrame();
      if (step >= 0) throw new Error("a key");
      waited++;
    }
  }

  /* ── 1: units of each race, there and back ── */

  async function thereAndBack() {
    const x = 704, y = 608;
    show(x, y);
    make(P1, WATCHER, x - 150, y + 130);
    make(P1, WATCHER, x + 150, y + 130);
    makeRoom(P1, x + 180, y - 20);
    setTop(3, 8, 7, 8, 5, 8);
    let n = 0;
    MIX.forEach(([type, many]) => {
      for (let i = 0; i < many; i++) {
        if (type == BARRACKS) make(P1, type, x - 220, y - 20); else make(P1, type, x - 280 + 45 * n, y + 75);
        n++;
      }
    });
    await wait(12);
    shown[0] = keep(0, 14, 3, 7, 5, 0, 0, 0, 0) ? 1 : 2;
    done = 1;
    await wait(TO_SEE);
    MIX.forEach(([type]) => { for (const u of unitsOf(P1, { type })) u.give(P3); });
    setTop(0, 8, 0, 8, 0, 8);
    await wait(6);
    shown[1] = keep(1, 0, 0, 0, 0, 14, 3, 7, 5) ? 1 : 2;
    men = countUnits(P3, units.Men); buildings = countUnits(P3, units.Buildings);
    shown[2] = men == 13 && buildings == 1 ? 1 : 2;
    done = 2;
    await wait(TO_SEE);
    MIX.forEach(([type]) => { for (const u of unitsOf(P3, { type })) u.give(P1); });
    setTop(3, 8, 7, 8, 5, 8);
    await wait(6);
    shown[3] = keep(2, 14, 3, 7, 5, 0, 0, 0, 0) && countUnits(P3, units.Men) == 0 && countUnits(P3, units.Buildings) == 0 ? 1 : 2;
    done = 3;
  }

  /* ── 2: supply that matters ── */

  /**
   * Waits for M, or for a click on the button that was taken up, and then two seconds: a Marine takes his supply when he is begun. Gives how many were.
   * There is ore for one Marine, and only while it waits: M pressed early, or more than once, trains no other.
   */
  async function askForM(): Promise<number> {
    const had = supply(P1, "used");
    presses = 0;
    isAstray = false;
    setResources(P1, "set", 50, "ore");
    isWaitingForM = true;
    while (presses == 0 && supply(P1, "used") == had) await wait(1);
    for (let i = 0; i < 48 && supply(P1, "used") == had; i++) await wait(1);
    isWaitingForM = false;
    setResources(P1, "set", 0, "ore");
    return supply(P1, "used") - had;
  }

  async function room() {
    const x = 1504, y = 608;
    show(x, y);
    stats(MARINE).buildTime = 2;
    setResources(P1, "set", 0, "ore");
    make(P1, WATCHER, x + 150, y + 130);
    const own = make(P1, DEPOT, x - 250, y - 20);
    const barracks = make(P1, BARRACKS, x - 90, y - 20);
    for (let i = 0; i < 8; i++) make(P1, MARINE, x - 260 + 40 * i, y + 75);
    makeRoom(P3, x + 180, y - 20);
    setTop(0, 0, 8, 8, 0, 0);
    await wait(12);
    if (barracks) select(P1, barracks);
    await wait(12);
    trained = await askForM();
    shown[0] = trained == 0 && supply(P1, "provided") == 8 && countUnits(P1, MARINE) == 8 ? 1 : 2;
    done = 1;
    await wait(36);
    for (const u of unitsOf(P3)) u.give(P1);
    setTop(0, 8, 8, 16, 0, 8);
    await wait(6);
    const isRoom = supply(P1, "provided") == 16 && supply(P1, "provided", races.Zerg) == 8 && supply(P1, "provided", races.Protoss) == 8
      && supply(P3, "provided") + supply(P3, "provided", races.Zerg) + supply(P3, "provided", races.Protoss) == 0;
    supplied = await askForM();
    setTop(0, 8, 9, 16, 0, 8);
    shown[1] = isRoom && supplied == 1 ? 1 : 2;
    done = 2;
    // Until he is out. (He is not when there was none to train: what follows says so.)
    await wait(72);
    for (const u of unitsOf(P1, { type: OVERLORD })) u.give(P3);
    for (const u of unitsOf(P1, { type: PYLON })) u.give(P3);
    if (own) own.give(P3);
    setTop(0, 0, 9, 8, 0, 0);
    await wait(6);
    trainedLast = await askForM();
    shown[2] = trainedLast == 0 && countUnits(P1, MARINE) == 9 && supply(P1, "provided") == 8 && supply(P1, "provided", races.Zerg) + supply(P1, "provided", races.Protoss) == 0
      && supply(P3, "provided") == 8 && supply(P3, "provided", races.Zerg) == 8 && supply(P3, "provided", races.Protoss) == 8 ? 1 : 2;
    done = 3;
  }

  /* ── 3: guns, and who sits inside ── */

  let laneX = 0, laneY = 0, areGiven = false;
  const hits = [0, 0, 0];
  on.attacked((u, amount, by) => {
    if (laneX == 0 || u.y < laneY - 16) return;
    if (!areGiven) {
      // All yours: each shoots at the target below it.
      const lane = Math.floor((u.x - laneX) / 256);
      if (lane >= 0 && lane <= 2 && by == P1) hits[lane] += 1;
    } else if (by == P1) hits[2] += 1;
    else if (by == P3) {
      // His Tank and his Goliath choose among the three targets, as a computer's units do, and may take the same one. What a hit
      // takes tells them apart: 15 the Tank's, 12 the Goliath's, 27 both in one frame.
      if (amount >= 14) hits[0] += 1;
      if (amount < 14 || amount > 24) hits[1] += 1;
    }
  });

  /** Your Marines sent into a transport or a Bunker of yours, as a right click on it does. True once both sit inside. */
  async function load(type: UnitType): Promise<boolean> {
    let u = memory.u32[FIRST_UNIT], into = 0;
    for (let i = 0; i < 1700 && u != 0 && into == 0; i++) {
      if (memory.u16[u + TYPE] == type && memory.u8[u + OWNER] == P1) into = u;
      u = memory.u32[u + NEXT];
    }
    if (into == 0) return false;
    u = memory.u32[FIRST_UNIT];
    for (let i = 0; i < 1700 && u != 0; i++) {
      if (memory.u16[u + TYPE] == MARINE && memory.u8[u + OWNER] == P1) {
        memory.u32[u + AIMED_AT] = into;
        memory.u8[u + STATE] = 0;
        memory.u8[u + ORDER] = orders.EnterTransport;
      }
      u = memory.u32[u + NEXT];
    }
    for (let i = 0; i < 240; i++) {
      await wait(1);
      let inside = 0;
      for (const m of unitsOf(P1, { type: MARINE })) if (m.inTransport) inside++;
      if (inside == 2) return true;
    }
    return false;
  }

  /** The player a gun belongs to, as he is numbered on the screen; 0 when Player 3 has no such hull. A gun is a unit of its own, and one left to you would shoot on while you see the target. */
  function gunOf(type: UnitType): number {
    let u = memory.u32[FIRST_UNIT], whose = 0;
    for (let i = 0; i < 1700 && u != 0 && whose == 0; i++) {
      if (memory.u16[u + TYPE] == type && memory.u8[u + OWNER] == P3) whose = memory.u8[memory.u32[u + GUN] + OWNER] + 1;
      u = memory.u32[u + NEXT];
    }
    return whose;
  }

  async function shootOn() {
    const x = 2304, y = 608;
    show(x, y);
    stats(TARGET).maxHp = TOUGH; stats(TARGET).armor = 0; stats(TARGET).speed = 0; stats(TARGET).groundWeapon = weapons.None; stats(TARGET).airWeapon = weapons.None;
    // (The Marines in a Bunker of Player 3's shoot only at what you see: this one has to see their target.)
    make(P1, WATCHER, x + 128, y - 130);
    make(P1, WATCHER, x - 128, y - 130);
    make(P1, BUNKER, x + 256, y - 120);
    for (let i = 0; i < 2; i++) make(P1, MARINE, x + 180 + 150 * i, y - 60);
    await wait(6);
    isLoaded = await load(BUNKER);
    if (!isLoaded) return;
    make(P1, TANK, x - 256, y - 110);
    make(P1, GOLIATH, x, y - 100);
    for (let i = 0; i < 3; i++) make(P2, TARGET, x - 256 + 256 * i, y + 40);
    areGiven = false;
    laneX = x - 384; laneY = y + 40;
    for (let i = 0; i < 3; i++) hits[i] = 0;
    await wait(130);
    for (let i = 0; i < 3; i++) before[i] = hits[i];
    for (const u of unitsOf(P1, { type: TANK })) u.give(P3);
    for (const u of unitsOf(P1, { type: GOLIATH })) u.give(P3);
    for (const u of unitsOf(P1, { type: BUNKER })) u.give(P3);
    done = 1;
    // (What was in the air is through.)
    await wait(8);
    areGiven = true;
    for (let i = 0; i < 3; i++) hits[i] = 0;
    await wait(130);
    guns[0] = gunOf(TANK); guns[1] = gunOf(GOLIATH);
    for (let i = 0; i < 3; i++) { after[i] = hits[i]; shown[i] = before[i] > 0 && after[i] > 0 && (i == 2 || guns[i] == 3) ? 1 : 2; }
    shown[3] = keep(0, 2, 0, 2, 0, 3, 0, 4, 0) ? 1 : 2;
    done = 2;
    await wait(48);
    for (const u of unitsOf(P2)) u.remove();
    for (const u of unitsOf(P3, { type: BUNKER })) u.kill();
    await wait(36);
    let outside = 0;
    for (const m of unitsOf(P1, { type: MARINE })) if (!m.inTransport) outside++;
    shown[4] = keep(1, 2, 0, 2, 0, 2, 0, 4, 0) && outside == 2 ? 1 : 2;
    done = 3;
  }

  /* ── 4: given units die ── */

  function makeFew(owner: Player, x: number, y: number) {
    let n = 0;
    FEW.forEach(([type, many]) => { for (let i = 0; i < many; i++) { make(owner, type, x - 200 + 50 * n, y); n++; } });
  }

  async function deaths() {
    const x = 704, y = 1408;
    show(x, y);
    make(P1, WATCHER, x - 120, y + 130);
    make(P1, WATCHER, x + 120, y + 130);
    makeRoom(P1, x + 180, y - 20);
    makeFew(P3, x, y + 75);
    setTop(0, 8, 0, 8, 0, 8);
    await wait(48);
    FEW.forEach(([type]) => { for (const u of unitsOf(P3, { type })) u.give(P1); });
    setTop(2, 8, 4, 8, 4, 8);
    await wait(6);
    shown[0] = keep(0, 8, 2, 4, 4, 0, 0, 0, 0) ? 1 : 2;
    done = 1;
    await wait(TO_SEE);
    FEW.forEach(([type]) => { for (const u of unitsOf(P1, { type })) u.kill(); });
    setTop(0, 8, 0, 8, 0, 8);
    await wait(36);
    shown[1] = keep(1, 0, 0, 0, 0, 0, 0, 0, 0) ? 1 : 2;
    done = 2;
    await wait(TO_SEE);
    makeFew(P1, x, y + 75);
    setTop(2, 8, 4, 8, 4, 8);
    await wait(36);
    FEW.forEach(([type]) => { for (const u of unitsOf(P1, { type })) u.give(P3); });
    setTop(0, 8, 0, 8, 0, 8);
    await wait(12);
    for (const u of unitsOf(P3)) u.remove();
    await wait(12);
    shown[2] = keep(2, 0, 0, 0, 0, 0, 0, 0, 0) ? 1 : 2;
    make(P1, DROPSHIP, x - 200, y - 20);
    for (let i = 0; i < 2; i++) make(P1, MARINE, x - 220 + 50 * i, y + 40);
    setTop(0, 8, 4, 8, 0, 8);
    await wait(6);
    isLoaded = await load(DROPSHIP);
    for (const u of unitsOf(P1, { type: DROPSHIP })) u.give(P3);
    setTop(0, 8, 2, 8, 0, 8);
    await wait(6);
    // (Two Marines of yours, 2 supply; one Dropship of his, 2 supply.)
    const isApart = keep(3, 2, 0, 2, 0, 1, 0, 2, 0);
    done = 3;
    if (!isLoaded) return;
    await wait(TO_SEE);
    for (const u of unitsOf(P3, { type: DROPSHIP })) u.kill();
    setTop(0, 8, 0, 8, 0, 8);
    await wait(36);
    shown[3] = keep(3, 0, 0, 0, 0, 0, 0, 0, 0) && isApart ? 1 : 2;
    largest = 0;
    [P1, P3].forEach((p) => {
      COUNTED.forEach((type) => { for (const table of [ALL, FINISHED]) { const n = memory.u32[table + 48 * type + 4 * p]; if (n > largest) largest = n; } });
      for (const race of [0, 1, 2]) { const n = memory.u32[IN_USE + 144 * race + 4 * p]; if (n > largest) largest = n; }
    });
    shown[4] = largest == 0 ? 1 : 2;
    done = 4;
  }

  async function runStop() {
    if (at > 0) {
      await wait(BEFORE_A_STOP);
      begun = true;
    }
    if (at == 1) await thereAndBack();
    else if (at == 2) await room();
    else if (at == 3) await shootOn();
    else if (at == 4) await deaths();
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
      done = 0;
      laneX = 0;
      isWaitingForM = false; isAstray = false; presses = 0; trained = 0; supplied = 0; trainedLast = 0; isLoaded = true; largest = 0;
      for (let i = 0; i < 5; i++) shown[i] = 0;
      setTop(0, 0, 0, 0, 0, 0);
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour" });

/** The lifted game, null in the simulator, which has no supply and no fights. */
interface Game { m: DataView; u8: Uint8Array; over: boolean; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: Sim) => (sim as unknown as { game?: Game }).game ?? null;

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 4`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(4);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
});

const d = (g: Game, place: number) => g.m.getUint32(place, true);
/** One unit in the panel, as a click on it leaves the computer that clicked. */
function click(g: Game, unit: number) {
  for (const place of [0x597208, 0x597248, 0x6284b8]) g.m.setUint32(place, unit, true);
  g.u8[0x59723d] = 1;
}
/** The card brought up to date, as every picture of the game does, and its first button pressed: a Barracks trains a Marine. */
function train(g: Game) {
  g.call(0x4599a0, {}, []);
  for (let c = d(g, d(g, 0x68c148) + 0x42); c; c = d(g, c)) {
    const record = d(g, c + 0x26);
    if (record && g.m.getUint16(c + 0x20, true) == 1) { g.call(d(g, record + 8), { ecx: g.m.getUint16(record + 14, true), edx: 0 }); return; }
  }
}
/** What the game's own routine writes at the top right: "Zerg 3/8  Terran 7/8", from its controls. */
function topBar(g: Game): string {
  const dialog = d(g, 0x68c234);
  g.call(0x4e5640, { ecx: dialog });
  const out: string[] = [];
  for (let c = d(g, dialog + 0x42); c; c = d(g, c)) {
    const icon = g.m.getUint16(c + 0x24, true);
    // (Seen; its picture 4, 5 or 6 the supply of a race.)
    if (!(d(g, c + 0x18) & 8) || icon < 4 || icon > 6 || !d(g, c + 0x14)) continue;
    let text = "";
    for (let i = d(g, c + 0x14); g.u8[i]; i++) if (g.u8[i] >= 32) text += String.fromCharCode(g.u8[i]);
    out.push(`${["Zerg", "Terran", "Protoss"][icon - 4]} ${text}`);
  }
  return out.join("  ");
}

const UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336;
const addressOf = (u: unknown) => UNIT_TABLE + UNIT_BYTES * (u as { slot: number }).slot;
const RACES = ["Zerg", "Terran", "Protoss"];
/** How far each stop gets by itself, and how many verdicts it gives. */
const DONE = [0, 3, 3, 3, 4], VERDICTS = [0, 4, 3, 5, 5];
/** Presses N and runs the stop to its end, M pressed where a line asks for it: the lines it said, where the top bar was not as they say, and which units could not be seen. */
function runStop(sim: Sim, stop: number, each?: () => void): { lines: string[]; bars: string[]; hidden: string[] } {
  const g = gameOf(sim)!, from = sim.printed().length, bars = new Set<string>(), hidden = new Set<string>();
  let asked = 0, was = "", since = 0;
  sim.press("N");
  for (let i = 0; i < 1800; i++) {
    sim.frames(1);
    each?.();
    const { at, begun, done, isWaitingForM, top } = sim.program("tour") as { at: number; begun: boolean; done: number; isWaitingForM: boolean; top: number[] };
    if (isWaitingForM && ++asked == 24) { click(g, addressOf(sim.units({ owner: P1, type: BARRACKS })[0])); train(g); sim.press("M"); }
    if (!isWaitingForM) asked = 0;
    const said = RACES.map((race, r) => ({ race, r })).filter(({ r }) => top[2 * r + 1] > 0).map(({ race, r }) => `${race} ${top[2 * r]}/${top[2 * r + 1]}`).join("  ");
    since = said == was ? since + 1 : 0;
    was = said;
    // (Ten frames after a change of what it must be. The Marine of stop 2 is begun while the line before still stands.)
    if (begun && since >= 10 && !isWaitingForM && topBar(g) != said) bars.add(`${topBar(g)}, not ${said}`);
    if (begun) for (const u of sim.units({ owner: P3 })) if (!(d(g, addressOf(u) + 0xe4) & 1)) hidden.add(`${u.type}`);
    if (at == stop && begun && done >= DONE[stop]) break;
  }
  sim.frames(6);
  return { lines: sim.printed().slice(from).map((l) => l.trim()), bars: [...bars], hidden: [...hidden] };
}

test("all four stops in a row, each to its end: every verdict is works, and the top bar shows what the lines say", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20);
  for (let stop = 1; stop <= STOPS; stop++) {
    const { lines, bars, hidden } = runStop(sim, stop), is = (what: unknown) => `stop ${stop}: ${what}`;
    expect(is(lines.filter((l) => /FAILED|did not|not selected|TrigScript:/.test(l)).join())).toBe(is(""));
    expect(is((sim.program("tour").shown as number[]).join(""))).toBe(is("1".repeat(VERDICTS[stop]).padEnd(5, "0")));
    expect(is(bars.join("; "))).toBe(is(""));
    expect(is(hidden.join())).toBe(is(""));
    // (Longer than this and Remastered goes on in a second line, past the eleven it shows.)
    expect(is(lines.filter((l) => l.length > 76).join())).toBe(is(""));
    expect(is(g.over)).toBe(is(false));
  }
});

test("stop 1 gives 14 units to Player 3 and takes them back", (sim) => {
  const of = (p: Player) => COUNTED.reduce((n, type) => n + sim.count(p, type), 0), until = (n: number) => { for (let i = 0; i < 400 && (sim.program("tour").done as number) < n; i++) sim.frames(1); };
  sim.frames(20).press("N");
  until(1); expect(`${of(P1)} ${of(P3)}`).toBe("14 0");
  until(2); expect(`${of(P1)} ${of(P3)}`).toBe("0 14");
  until(3); expect(`${of(P1)} ${of(P3)}`).toBe("14 0");
});
// As in 4.9, whose give() left the game's counts and the supply where they were: here they are put back after the frame of a give.
test("counts that stay behind: FAILED at every stop", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  const TABLES = [[CLASSES, 0x300], [PROVIDED, 3 * 144], [ALL, 228 * 48], [FINISHED, 228 * 48]];
  const copy = () => TABLES.map(([from, bytes]) => g.u8.slice(from, from + bytes)), owners = () => [P1, P3].map((p) => sim.units({ owner: p }).length);
  let was = copy(), had = owners(), gives: string[] = [];
  const behind = () => {
    const now = owners();
    if (now[1] != had[1] && now[0] + now[1] == had[0] + had[1]) { gives.push(`${sim.program("tour").at}:${sim.program("tour").done}`); TABLES.forEach(([from], i) => g.u8.set(was[i], from)); }
    was = copy(); had = now;
  };
  sim.frames(20);
  const shown: string[] = [];
  for (let stop = 1; stop <= STOPS; stop++) { runStop(sim, stop, behind); shown.push((sim.program("tour").shown as number[]).join("")); }
  // (By stop and by how far it was. The Dropship goes in the frame its second Marine is hidden in, and is passed over here.)
  expect(gives.join()).toBe("1:1,1:2,2:1,2:2,3:1,4:0,4:2");
  // (1 works, 2 FAILED, 0 no verdict. What was made and never given is counted as it should be, and the guns at stop 3 are in no count. Stop 4 begins with what the three before it left behind.)
  expect(shown.join()).toBe("12210,12200,11122,22222");
});
test("M pressed with another unit selected is not taken for the Barracks' answer", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20).press("N").frames(12).press("N").frames(100);
  click(g, addressOf(sim.units({ owner: P1, type: MARINE })[0]));
  g.call(0x4599a0, {}, []);
  sim.press("M").frames(80);
  expect(sim.printed().some((line) => line.includes("The Barracks is not selected."))).toBe(true);
  expect(sim.program("tour").done).toBe(0);
});
test("M pressed all the time trains one Marine, and stop 2 says works", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20).press("N").frames(12).press("N").frames(80);
  for (let i = 0; i < 90 && (sim.program("tour").done as number) < 3; i++) {
    click(g, addressOf(sim.units({ owner: P1, type: BARRACKS })[0]));
    train(g);
    sim.press("M").frames(5);
  }
  expect((sim.program("tour").shown as number[]).join("")).toBe("11100");
  expect(sim.count(P1, MARINE)).toBe(9);
});
// Player 3's Tank shoots at the Goliath's target in about two of five: the line has to say works all the same.
test("stop 3 ten times over: works, whichever target Player 3's guns take", (sim) => {
  if (!gameOf(sim)) return;
  sim.frames(20).press("N").frames(12).press("N").frames(12).press("N").frames(12);
  const shown: string[] = [];
  for (let n = 0; n < 10; n++) {
    sim.press("R").frames(3 + (7 * n) % 11);
    for (let i = 0; i < 900 && !(sim.program("tour").begun && (sim.program("tour").done as number) >= 3); i++) sim.frames(1);
    shown.push((sim.program("tour").shown as number[]).join(""));
  }
  expect(shown.join()).toBe(Array.from({ length: 10 }, () => "11111").join());
});
