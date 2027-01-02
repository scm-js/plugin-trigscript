// A map's own command card buttons, a probe to play in Remastered (docs/v4-plan.md, "What the game lets a map do" for the
// powers it stands on). Four stops, after a page that waits: N goes to the next, B back, R runs the stop again. A stop
// touches nothing in its first two seconds, and leaving one puts back what it wrote in the game's tables, and removes its
// units: a stop that ends the game can be passed. It says "works" only where the map's own number shows it; what only a
// person can see is asked in probes/answers/card-buttons.txt.
//
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/card-buttons-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/card-buttons-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript card buttons" npx tsx scripts/build-fixture.mts probes/card-buttons.tsx fixtures/eud/trigscript-card-buttons.scx fixtures/eud/card-buttons-base.scx
//
// Its tests, which read the card's own controls back from the lifted 1.16.1 game:
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/card-buttons.tsx fixtures/eud/card-buttons-base.scx
import { program, on, sleep, nextFrame, frames, centerLocation, centerView, reserveLocation, createUnit, unitsOf, first, select, local, deaths, setDeaths, ui, units, orders, P1, P2, test, expect, type Player, type Unit, type UnitType } from "trigscript";

const VIEW = reserveLocation("the view");
const SPOT = reserveLocation("where a unit is made");
const STOPS = 4;

// A dword of the game's memory is a player's deaths of unit 0, counted from the deaths table on.
const NO_TYPE = 0 as UnitType;
const cell = (address: number) => ((address - 0x58a364) / 4) as Player;

/**
 * The map's own memory: 2 KB inside a string of the base map's (probes/lib/card-buttons-base.mts), full of tildes until
 * something is written there.
 */
const ROOM = 0x19196400, TILDES = 0x7e7e7e7e;

// The button sets, 12 bytes each: how many buttons, where they are, and a set to go with it. A button is 20 bytes: its
// place and icon, the routine that says whether it shows, the one a click runs, a value for each, and its two texts (lit,
// grey). A unit's set is a number at +0x94, and begins as its type's. The two sets taken here are those of Schezar's
// turret (18) and of Duke's (24): no buttons are in them, and a turret is never selected.
const BUTTON_SETS = 0x5187e8;
const OWN_SET = units.AlanSchezarTurret as number, GREY_SET = 24;
const setAt = (set: number) => BUTTON_SETS + 12 * set;
/** The set the card shows on this computer. Another number written here makes the game draw the card again. */
const CARD = 0x68c14c, NO_CARD = 228;

// The routines named, all of them ones Remastered knows (it looks each up in a list of its own, and empties a set that
// names any other). Shows always; shows as a technology does, grey while it is not researched; Stop, Move, Attack.
const ALWAYS = 0x4282d0, AS_TECH = 0x4294e0, STOP = 0x4233f0, MOVE = 0x424440, ATTACK = 0x424380;
/** EMP Shockwave, which nobody here researches: a button that shows as it does is grey. Restoration costs 50 energy. */
const EMP = 2, RESTORATION = 24;
/** The place in the card (1 to 9), the picture, the condition and its value, the action and its value, the text lit and grey. */
const button = (place: number, icon: number, condition: number, asked: number, action: number, value: number, text: number, grey: number) =>
  [place + icon * 65536, condition, action, asked + value * 65536, text + grey * 65536];

// The game's texts (stat_txt.tbl): a count, then where each text begins, 16 bits a text, counted from the table's start.
// Remastered keeps 64,864 bytes for the table; the English one ends at 40,290, and the rest is zeros. The map's texts go
// near the end of that room, and the names of four units that cannot be seen here (turrets) are pointed at them.
const TEXTS = 0x19184660, TEXTS_AT = 0x6d1238, TEXT_ROOM = 0xf000;
const COMET = 5, VIEW_TEXT = 7, NOVA = 19, NOVA_GREY = 25;
/** A text's bytes as dwords, a zero after the last. Of a lit button's text the first letter is its key, the second byte what stands below it (0 nothing, 3 a technology's energy). */
const dwords = (text: string) => Array.from({ length: Math.floor(text.length / 4) + 1 }, (_, i) =>
  [0, 1, 2, 3].reduce((sum, k) => sum + (4 * i + k < text.length ? text.charCodeAt(4 * i + k) : 0) * 256 ** k, 0));
const OWN_TEXTS = [
  { id: COMET, at: 0, text: dwords("c\0\x03C\x01omet Strike\nA text of this map's own") },
  { id: VIEW_TEXT, at: 64, text: dwords("v\0\x03V\x01iew, seconds:  0000") },
  { id: NOVA, at: 128, text: dwords("x\x03\x03X\x01 Nova\nDestroys every SCV near") },
  { id: NOVA_GREY, at: 192, text: dwords("Nova\nNeeds 50 energy") },
];
/** The four digits of the View button's text. */
const DIGITS = TEXTS + TEXT_ROOM + 64 + 20;
/** The dwords that say where the four texts begin: each holds two texts' places, and the one changed is the upper half. */
const PLACES = OWN_TEXTS.map(({ id }) => TEXTS + 2 * id - 2);
const SETS = [setAt(OWN_SET), setAt(OWN_SET) + 4, setAt(GREY_SET), setAt(GREY_SET) + 4];

/** EMP Shockwave's own texts: lit, its key E, which nothing on a High Templar's card has; and grey, where it is researched. */
const EMP_TEXT = 341, EMP_GREY = 351;
/**
 * The cards: the game's texts for the first stop's (665 Stop, 664 Move, 666 Attack) and the third's, the map's own for the
 * others'. So the third stop can be played where the map's own texts end the game, or find no room.
 */
const OWN_BUTTONS = [button(6, 275, ALWAYS, 0, STOP, 0, 665, 0), button(8, 228, ALWAYS, 0, MOVE, 0, 664, 0), button(9, 230, ALWAYS, 0, ATTACK, 0, 666, 0)];
const OWN_WORDS = [button(7, 275, ALWAYS, 0, STOP, 0, COMET, 0), button(8, 242, ALWAYS, 0, STOP, 0, VIEW_TEXT, 0)];
const LIT = [button(7, 275, ALWAYS, 0, STOP, RESTORATION, EMP_TEXT, EMP_GREY)];
const GREY = [button(7, 275, AS_TECH, EMP, STOP, RESTORATION, EMP_TEXT, EMP_GREY)];
const NOVA_LIT = [button(7, 275, ALWAYS, 0, STOP, RESTORATION, NOVA, NOVA_GREY)];
const NOVA_SHUT = [button(7, 275, AS_TECH, EMP, STOP, RESTORATION, NOVA, NOVA_GREY)];
/** The grey card's buttons, after the lit one's in the map's memory. */
const GREY_ROOM = ROOM + 256;

/** How long a stop waits before it reads or writes anything: the time to press N again, past a stop that ends the game. */
const BEFORE_A_STOP = 48;
/** Frames in which a key and the Stop it sent belong together: a key and a command each reach the script some frames late. */
const TOGETHER = 20, LOST = 72, LONG_AGO = 1000;
const OWN = 0;

// The unit table, 336 bytes a unit. A program's unit is not a number a script can have, but the first of the selected
// units is one in memory. A write at a place worked out in the game is a Set Deaths of a type: 48 bytes a type, so
// seven types are a unit, and 32 units lie within the game's 228. The few units a stop makes are among the last 64.
const UNIT_TABLE = 0x59cca8, UNIT_BYTES = 336, SELECTED = 0x6284b8;
const RUNS = [1668, 1636];
const field = (place: number, offset: number) => cell(UNIT_TABLE + UNIT_BYTES * place + offset);

/** Selects a unit, and gives its place in the unit table. (The one select() of the script: the build writes out each.) */
function pick(u: Unit): number {
  select(P1, u);
  return Math.floor((deaths(cell(SELECTED), NO_TYPE) - UNIT_TABLE) / UNIT_BYTES);
}

/**
 * Whether that place is this unit's, and a write there reaches it: a point of energy written, and read from the unit.
 * An address read back wrong is nobody's, or another unit's.
 */
function reaches(place: number, u: Unit): boolean {
  const had = u.energy;
  RUNS.forEach((from) => {
    // (The energy is the upper 16 bits of the dword at +0xA0, in 256ths.)
    if (place >= from && place < from + 32) setDeaths(field(from, 0xa0), (7 * (place - from)) as UnitType, "add", 256 * 65536);
  });
  return u.energy == had + 1;
}

/** The unit's set of buttons: the lower 16 bits of its dword at +0x94, moved by the difference so that the rest stays. */
function changeSet(place: number, was: number, now: number) {
  RUNS.forEach((from) => {
    if (place >= from && place < from + 32) {
      if (now > was) setDeaths(field(from, 0x94), (7 * (place - from)) as UnitType, "add", now - was);
      else setDeaths(field(from, 0x94), (7 * (place - from)) as UnitType, "subtract", was - now);
    }
  });
}

const TITLES = ["buttons in the map's own memory", "the map's own texts and keys", "a button made grey", "an ability of the map's own"];
const WAYS = ["the unit gets another set", "the button changed, the card told", "the button changed, the card not told"];

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));

  /** The stop the tour is at, 0 for the page it opens with. */
  let at = 0;
  /** What is in the game's tables now that the map wrote, and what was there before. */
  let areSetsWritten = false, areTextsWritten = false;
  const setsBefore = SETS.map(() => 0), placesBefore = PLACES.map(() => 0);
  /** The end of the room for texts was seen empty: a second look would find the map's own. */
  let isRoomSeen = false;
  /** The map's own memory was seen where it should be. */
  let isMemorySeen = false;

  /** A set of the game's made the map's own buttons. */
  function writeSet(set: number, count: number, room: number) {
    if (!areSetsWritten) SETS.forEach((address, i) => { setsBefore[i] = deaths(cell(address), NO_TYPE); });
    areSetsWritten = true;
    if (set == OWN_SET) { setDeaths(cell(SETS[0]), NO_TYPE, "set", count); setDeaths(cell(SETS[1]), NO_TYPE, "set", room); }
    else { setDeaths(cell(SETS[2]), NO_TYPE, "set", count); setDeaths(cell(SETS[3]), NO_TYPE, "set", room); }
  }

  /** The map's four texts put into the game's table. False: the table is not where Remastered keeps it, or has no room. */
  function writeTexts(): boolean {
    const isThere = deaths(cell(TEXTS_AT), NO_TYPE) == TEXTS;
    if (!isThere) return false;
    if (!isRoomSeen && (deaths(cell(TEXTS + TEXT_ROOM - 4), NO_TYPE) != 0 || deaths(cell(TEXTS + TEXT_ROOM), NO_TYPE) != 0 || deaths(cell(TEXTS + TEXT_ROOM + 256), NO_TYPE) != 0)) return false;
    isRoomSeen = true;
    OWN_TEXTS.forEach(({ at: place, text }) => text.forEach((value, i) => setDeaths(cell(TEXTS + TEXT_ROOM + place + 4 * i), NO_TYPE, "set", value)));
    PLACES.forEach((address, i) => {
      placesBefore[i] = deaths(cell(address), NO_TYPE);
      // (In two steps: a place past 32,767 makes the whole dword negative, and a negative number worked out in the game is set as 0.)
      setDeaths(cell(address), NO_TYPE, "set", placesBefore[i] & 0xffff);
      setDeaths(cell(address), NO_TYPE, "add", (TEXT_ROOM + OWN_TEXTS[i].at - 65536) * 65536);
    });
    areTextsWritten = true;
    return true;
  }

  /** What the stop wrote in the game's tables, as it was. Nothing is written when it had written nothing. */
  function putBack() {
    if (areSetsWritten) SETS.forEach((address, i) => { setDeaths(cell(address), NO_TYPE, "set", setsBefore[i]); });
    if (areTextsWritten) PLACES.forEach((address, i) => { setDeaths(cell(address), NO_TYPE, "set", placesBefore[i]); });
    areSetsWritten = false;
    areTextsWritten = false;
  }

  /** Whether the stop has made any unit. */
  let made = false;
  function clearUnits() {
    for (const u of unitsOf(P1)) u.remove();
    for (const u of unitsOf(P2)) u.remove();
    made = false;
  }

  /** The place in the unit table of the unit written to, on the screen beside the keys. */
  let lastPlace = 0;
  /** Whether the stop has begun, its first two seconds over; and how far it has got. */
  let begun = false, done = 0;
  /** Why a stop was not tried: 1 the unit was not found in memory, 2 the map's own memory, 3 the room for texts. */
  let missing = 0;
  /** The set the card shows; how many frames after the change that was looked at, and first was the map's (-1: not yet). */
  let card = 0, cardFrames = 0, cardTaken = -1;
  /** Commands the unit took: Stop while it stood, Move, Attack. */
  let stops = 0, moves = 0, attacks = 0;
  /** Of those Stops, the ones that may have come from the unit's own card, before the map's was up. */
  let early = 0;
  /** Frames since each key was pressed and since the last Stop; what they came to. */
  let sinceC = LONG_AGO, sinceV = LONG_AGO, sinceStop = LONG_AGO;
  let byC = 0, byV = 0, byMouse = 0, lost = 0;
  let seconds = 0;
  /** Stop 3: the way shown, and whether the button is grey now; E and Stop while it was, and the presses no Stop followed. */
  let way = 0, isGrey = false, greyPresses = 0, greyStops = 0, sinceE = LONG_AGO, quietPresses = 0;
  let energy = 0, novas = 0, destroyed = 0;

  const count = (n: number, one: string, more: string) => `${n} ${n == 1 ? one : more}`;

  // Nine lines at the most: the stop's title, seven of its own, and the keys.
  ui.lines(P1, () => (
    <>
      <line color="yellow">{at == 0 ? "TrigScript card buttons: 4 stops" : `STOP ${at} of 4: ${TITLES[at - 1]}`}</line>
      {at == 0 && <>
        <line>Start the recording, then press N.</line>
        <line>The sheet says what to look at and what to press.</line>
        <line>B from here goes to stop 4.</line>
      </>}
      {at > 0 && !begun && <line>Begins in two seconds. N now goes past it, with nothing changed.</line>}
      {begun && missing > 0 && <line color="red">Not tried: {missing == 1 ? "the script did not find the unit in memory. Press R." : missing == 2 ? "the map's own memory is not where it should be." : "no room was found among the game's texts."}</line>}
      {begun && at == 1 && missing == 0 && <>
        <line>The first 3 seconds: a Marine's own buttons.</line>
        {done > 0 && <line>{cardTaken >= 0 ? `The card took the map's set, ${cardTaken} frames after the change.` : `Not yet, the card shows set ${card}: click the Marine again.`}</line>}
        {done > 0 && <line>Are there three buttons now: a storm, Move, Attack?</line>}
        {done > 0 && <line>Let it stand. Click the storm: it is the Stop button. Press S.</line>}
        {done > 0 && <line>Then try Move (M) and Attack (A) on the ground.</line>}
        {done > 0 && <line>Commands that came: Move {moves}, Attack {attacks}, Stop {stops - early}{stops > early ? "  \x07works" : ""}</line>}
        {done > 0 && <line>Then click the other Marine: are its buttons a Marine's own?</line>}
      </>}
      {begun && at == 2 && missing == 0 && done > 0 && <>
        <line>Two buttons, with texts this map wrote. Point at each and read.</line>
        <line>The second one's text should count with this: {seconds}</line>
        <line>Let it stand. Press C, wait, press V, wait, then click one.</line>
        <line>Stop by C: {byC}{byC > 0 ? "  \x07works" : ""}</line>
        <line>Stop by V: {byV}{byV > 0 ? "  \x07works" : ""}</line>
        <line>Stop by the mouse: {byMouse}</line>
        {lost > 0 && <line color="red">C or V was pressed and no Stop came: {count(lost, "time", "times")}</line>}
      </>}
      {begun && at == 3 && missing == 0 && done > 0 && <>
        {way < 3 && <line>Rest the pointer on the button and watch it, and its text.</line>}
        {way < 3 && <line color="yellow">Way {way + 1} of 3: {WAYS[way]}</line>}
        {way < 3 && <line>It should be {isGrey ? "\x05GREY" : "\x07LIT"} now</line>}
        {way == 3 && <line>{isGrey ? "Now it is GREY, and stays so. Press E again, then click it." : "Now it is LIT. Press E."}</line>}
        {way == 3 && <line>Lit: Stop came {count(stops, "time", "times")}{stops > 0 && cardTaken >= 0 ? "  \x07works" : ""}</line>}
        {isGrey && way == 3 && <line>Grey: E pressed {count(greyPresses, "time", "times")}, Stop came {count(greyStops, "time", "times")}{greyStops > 0 ? "  \x06NOT SHUT" : quietPresses > 0 ? "  \x07works" : ""}</line>}
      </>}
      {begun && at == 4 && missing == 0 && done > 0 && <>
        <line>Nova costs 50 energy. Press X, or click it.</line>
        <line>Energy {energy}: the button should be {isGrey ? "\x05GREY" : "\x07LIT"}</line>
        <line>Novas: {novas}, SCVs destroyed: {destroyed}{novas > 0 && destroyed > 0 && cardTaken >= 0 ? "  \x07works" : ""}</line>
        <line>Use it twice: then it is grey. Press X then, and wait until it is lit.</line>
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

  /** How far a key moves the tour: 1 on, STOPS - 1 back, 0 the same stop again; -1 while none was pressed. */
  let step = -1;
  on.key("N", () => { step = 1; }, { from: P1 });
  on.key("B", () => { step = STOPS - 1; }, { from: P1 });
  on.key("R", () => { step = 0; }, { from: P1 });
  on.key("C", () => { sinceC = 0; }, { from: P1 });
  on.key("V", () => { sinceV = 0; }, { from: P1 });
  on.key("E", () => { if (isGrey && way == 3) { greyPresses++; sinceE = 0; } }, { from: P1 });

  /** Waits so many frames; a key ends the stop from wherever it is. */
  async function wait(count: number) {
    let waited = 0;
    while (waited < count) {
      await nextFrame();
      if (step >= 0) throw new Error("a key");
      waited++;
    }
  }

  /** The unit's buttons written into the map's memory, and its set made theirs. False: something is not where it should be. */
  async function begin(unit: Unit, own: number): Promise<boolean> {
    lastPlace = pick(unit);
    await wait(72);
    if (!reaches(lastPlace, unit)) missing = 1;
    else if (!isMemorySeen && deaths(cell(ROOM), NO_TYPE) != TILDES) missing = 2;
    if (missing > 0) return false;
    isMemorySeen = true;
    if (at == 1) OWN_BUTTONS.forEach((b, i) => b.forEach((value, k) => setDeaths(cell(ROOM + 20 * i + 4 * k), NO_TYPE, "set", value)));
    else if (at == 3) {
      LIT.forEach((b) => b.forEach((value, k) => setDeaths(cell(ROOM + 4 * k), NO_TYPE, "set", value)));
      GREY.forEach((b) => b.forEach((value, k) => setDeaths(cell(GREY_ROOM + 4 * k), NO_TYPE, "set", value)));
    } else {
      if (!writeTexts()) { missing = 3; return false; }
      if (at == 2) OWN_WORDS.forEach((b, i) => b.forEach((value, k) => setDeaths(cell(ROOM + 20 * i + 4 * k), NO_TYPE, "set", value)));
      else {
        NOVA_LIT.forEach((b) => b.forEach((value, k) => setDeaths(cell(ROOM + 4 * k), NO_TYPE, "set", value)));
        NOVA_SHUT.forEach((b) => b.forEach((value, k) => setDeaths(cell(GREY_ROOM + 4 * k), NO_TYPE, "set", value)));
      }
    }
    if (at >= 3) writeSet(GREY_SET, GREY.length, GREY_ROOM);
    writeSet(OWN_SET, at == 1 ? OWN_BUTTONS.length : at == 2 ? OWN_WORDS.length : LIT.length, ROOM);
    changeSet(lastPlace, own, OWN_SET);
    return true;
  }

  let order = 0;
  /** One frame of the unit's orders and of the keys. True when it was told to stop while it stood. */
  function look(unit: Unit): boolean {
    // (A unit told to stop takes up Guard for a frame, and then stands guard as before; one that arrives does too, but comes from Move.)
    const now = unit.orderId, isStop = order == orders.PlayerGuard && now == orders.Guard;
    if (now != order) {
      if (now == orders.Move) moves++;
      if (now == orders.AttackMove) attacks++;
      order = now;
    }
    if (isStop) { stops++; sinceStop = 0; }
    if (sinceStop == TOGETHER) {
      // (A key pressed longer before the Stop than that did not send it: C that did nothing, and then V.)
      if (sinceC <= 2 * TOGETHER) { byC++; sinceC = LONG_AGO; }
      else if (sinceV <= 2 * TOGETHER) { byV++; sinceV = LONG_AGO; }
      else byMouse++;
    }
    if (sinceC == LOST || sinceV == LOST) lost++;
    if (sinceC == LOST) sinceC = LONG_AGO;
    if (sinceV == LOST) sinceV = LONG_AGO;
    if (sinceC < LONG_AGO) sinceC++;
    if (sinceV < LONG_AGO) sinceV++;
    if (sinceStop < LONG_AGO) sinceStop++;
    return isStop;
  }

  /** One frame of the card. True once it has shown the map's set for so long that no command of the unit's own card is on its way. */
  function lookAtCard(): boolean {
    cardFrames++;
    card = local.card.buttonSet;
    if (cardTaken < 0 && card == OWN_SET) cardTaken = cardFrames;
    return cardTaken >= 0 && cardFrames >= cardTaken + TOGETHER;
  }

  /* ── 1: button records in the map's memory ── */

  async function ownButtons() {
    const x = 400, y = 1000;
    show(x, y);
    make(OWN, units.TerranMarine, x - 32, y);
    await wait(12);
    const marine = first({ owner: P1, type: units.TerranMarine });
    make(OWN, units.TerranMarine, x - 32, y + 80);
    if (marine) {
      if (await begin(marine, units.TerranMarine)) {
        done = 1;
        while (true) {
          await wait(1);
          const isOwnCard = lookAtCard();
          if (look(marine) && !isOwnCard) early++;
        }
      }
    }
  }

  /* ── 2: texts and keys of the map's own ── */

  async function ownTexts() {
    const x = 1200, y = 1000;
    show(x, y);
    make(OWN, units.TerranMarine, x - 32, y);
    await wait(12);
    const marine = first({ owner: P1, type: units.TerranMarine });
    if (marine) {
      if (await begin(marine, units.TerranMarine)) {
        done = 1;
        let frame = 0;
        while (true) {
          await wait(1);
          look(marine);
          frame++;
          if (frame == 24) {
            frame = 0;
            seconds++;
            setDeaths(cell(DIGITS), NO_TYPE, "set", 0x30303030 + Math.floor(seconds / 1000) % 10 + Math.floor(seconds / 100) % 10 * 256 + Math.floor(seconds / 10) % 10 * 65536 + seconds % 10 * 16777216);
          }
        }
      }
    }
  }

  /* ── 3: grey, three ways ── */

  /** The button greyed or lit: 0 by the unit's set, 1 by its record and the card told, 2 by its record alone. */
  function setGrey(how: number, grey: boolean) {
    isGrey = grey;
    if (how == 0) {
      if (grey) changeSet(lastPlace, OWN_SET, GREY_SET); else changeSet(lastPlace, GREY_SET, OWN_SET);
    } else {
      if (grey) { setDeaths(cell(ROOM + 4), NO_TYPE, "set", GREY[0][1]); setDeaths(cell(ROOM + 12), NO_TYPE, "set", GREY[0][3]); }
      else { setDeaths(cell(ROOM + 4), NO_TYPE, "set", LIT[0][1]); setDeaths(cell(ROOM + 12), NO_TYPE, "set", LIT[0][3]); }
      // (Remastered takes the records over only when the table of sets, or a button of the game's, is written.)
      setDeaths(cell(setAt(OWN_SET) + 4), NO_TYPE, "set", ROOM);
      if (how == 1) setDeaths(cell(CARD), NO_TYPE, "set", NO_CARD);
    }
  }

  async function greyButton() {
    const x = 2000, y = 1000;
    show(x, y);
    make(OWN, units.ProtossHighTemplar, x - 32, y);
    await wait(12);
    const templar = first({ owner: P1, type: units.ProtossHighTemplar });
    if (templar) {
      if (await begin(templar, units.ProtossHighTemplar)) {
        done = 1;
        await wait(48);
        while (way < 3) {
          for (let turn = 0; turn < 4; turn++) {
            setGrey(way, turn % 2 == 0);
            await wait(48);
          }
          way++;
        }
        // Lit until E has stopped it, then grey for good.
        order = templar.orderId;
        stops = 0;
        setGrey(1, false);
        while (stops == 0) { await wait(1); lookAtCard(); look(templar); }
        await wait(24);
        greyPresses = 0;
        setGrey(0, true);
        order = templar.orderId;
        while (true) {
          await wait(1);
          lookAtCard();
          if (look(templar)) { stops--; greyStops++; }
          if (sinceE < LONG_AGO) sinceE++;
          // (Only with the grey card up: E does nothing either where the unit is not selected.)
          if (sinceE == TOGETHER && card == GREY_SET) quietPresses++;
        }
      }
    }
  }

  /* ── 4: Stop, noticed by the script ── */

  async function ownAbility() {
    const x = 2700, y = 1000;
    show(x, y);
    make(OWN, units.ProtossHighTemplar, x, y);
    await wait(12);
    const templar = first({ owner: P1, type: units.ProtossHighTemplar });
    if (templar) {
      if (await begin(templar, units.ProtossHighTemplar)) {
        templar.energy = 110;
        done = 1;
        let frame = 0, empty = 90;
        while (true) {
          await wait(1);
          lookAtCard();
          // (SCVs of the computer's all round it, again three seconds after the last were destroyed.)
          if (empty >= 72) {
            empty = 0;
            for (let i = 0; i < 6; i++) make(1, units.TerranSCV, x - 96 + i % 3 * 96, y + (i < 3 ? -96 : 96));
          } else if (empty > 0) empty++;
          if (look(templar) && !isGrey) {
            templar.energy = templar.energy - 50;
            novas++;
            for (const u of unitsOf(P2)) { u.kill(); destroyed++; }
            empty = 1;
          }
          frame++;
          // (Never more than 80 again: each nova from the second on leaves the button grey for some seconds.)
          if (frame % 6 == 0 && templar.energy < 80) templar.energy = templar.energy + 1;
          energy = templar.energy;
          if (energy < 50 && !isGrey) setGrey(0, true);
          if (energy >= 50 && isGrey) setGrey(0, false);
        }
      }
    }
  }

  async function runStop() {
    if (at > 0) {
      await wait(BEFORE_A_STOP);
      begun = true;
    }
    if (at == 1) await ownButtons();
    else if (at == 2) await ownTexts();
    else if (at == 3) await greyButton();
    else if (at == 4) await ownAbility();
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
      putBack();
      begun = false;
      done = 0;
      missing = 0;
      lastPlace = 0;
      card = 0;
      cardFrames = 0;
      cardTaken = -1;
      stops = 0; moves = 0; attacks = 0; early = 0;
      sinceC = LONG_AGO; sinceV = LONG_AGO; sinceStop = LONG_AGO;
      byC = 0; byV = 0; byMouse = 0; lost = 0;
      seconds = 0;
      way = 0; isGrey = false; greyPresses = 0; greyStops = 0; sinceE = LONG_AGO; quietPresses = 0;
      energy = 0; novas = 0; destroyed = 0;
      order = 0;
      if (at == 0) at = by == STOPS - 1 ? STOPS : 1;
      else at = (at - 1 + by) % STOPS + 1;
      await sleep(frames(6));
    }
  }
}, { name: "tour" });

/** The lifted game's memory and its routines, null in the simulator, which has units and keys and no command card. */
interface Game { m: DataView; call(address: number, registers: Record<string, number>, args?: number[]): number }
const gameOf = (sim: unknown) => { const g = (sim as { game?: Partial<Game> }).game; return g?.m && g.call ? g as Game : null; };
const d = (g: Game, at: number) => g.m.getUint32(at, true), w = (g: Game, at: number) => g.m.getUint16(at, true);
/** The game's table of texts moved to where Remastered has it, with zeros after it: 1.16.1 has it where its memory had room. */
function placeTexts(g: Game) {
  const from = d(g, TEXTS_AT), size = w(g, from + 2 * 1547) + 64;
  for (let i = 0; i < 0xfc00; i++) g.m.setUint8(TEXTS + i, i < size ? g.m.getUint8(from + i) : 0);
  g.m.setUint32(TEXTS_AT, TEXTS, true);
}
/** One unit in the panel, as a click on it leaves the computer that clicked. */
function click(g: Game, unit: number) {
  for (const at of [0x597208, 0x597248, SELECTED]) g.m.setUint32(at, unit, true);
  g.m.setUint8(0x59723d, 1);
}
interface Shown { place: number; icon: number; lit: boolean; record: number; action: number; key: string; below: number; text: string }
/** Where a text of the game's table begins; and a text from an address to its end. */
const textAt = (g: Game, id: number) => d(g, TEXTS_AT) + w(g, d(g, TEXTS_AT) + 2 * id);
const read = (g: Game, at: number) => { let out = ""; for (let c = g.m.getUint8(at); c; c = g.m.getUint8(++at)) out += String.fromCharCode(c); return out; };
/** The command card the game has drawn, from its own controls: the game's own routine brings it up to date first, as every picture does. */
function shown(g: Game): Shown[] {
  g.call(0x4599a0, {}, []);
  const out: Shown[] = [], dialog = d(g, 0x68c148);
  for (let c = d(g, dialog + 0x42); c; c = d(g, c)) {
    const record = d(g, c + 0x26);
    // (0x08 of the control's flags: it is seen. 0x02: it is shut.)
    if (!record || !(d(g, c + 0x18) & 8)) continue;
    const lit = !(d(g, c + 0x18) & 2), at = textAt(g, w(g, record + (lit ? 16 : 18)));
    out.push({ place: w(g, c + 0x20), icon: w(g, c + 0x24), lit, record, action: d(g, record + 8),
      key: lit ? String.fromCharCode(g.m.getUint8(at)) : "", below: lit ? g.m.getUint8(at + 1) : 0, text: read(g, lit ? at + 2 : at) });
  }
  return out;
}
const briefly = (buttons: Shown[]) => buttons.map((b) => `${b.place}:${b.icon}${b.lit ? "" : " grey"}`).join();
/** Runs the routine of the lit button at a place, as a click or its key does. */
const press = (g: Game, place: number) => { const b = shown(g).find((x) => x.place == place); if (b?.lit) g.call(b.action, { ecx: 0, edx: 0 }); };
/** What a stop writes in the game's own tables. */
const tables = (g: Game) => [...SETS, ...PLACES].map((at) => d(g, at).toString(16)).join();
const last = (sim: { printed(): string[] }, start: string) => sim.printed().filter((line) => line.startsWith(start)).pop() ?? "";

test("N, B and R move the tour, round both ends", (sim) => {
  const isAt = (stop: number) => expect(sim.printed().filter((line) => line.includes("STOP ")).pop() ?? "").toContain(`STOP ${stop} of 4`);
  sim.frames(20);
  sim.press("N").frames(20); isAt(1);
  sim.press("B").frames(20); isAt(4);
  sim.press("N").frames(20); isAt(1);
  sim.press("N").frames(20); isAt(2);
  sim.press("R").frames(20); isAt(2);
});
test("no stop says works where there is no card", (sim) => {
  if (gameOf(sim)) return;
  sim.frames(20);
  for (let i = 0; i < STOPS; i++) sim.press("N").frames(500);
  expect(sim.printed().filter((line) => line.includes("works")).join()).toBe("");
});
test("stop 1: the card draws the map's own records, and only that Marine's", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  sim.frames(20).press("N").frames(100);
  const marine = d(g, SELECTED);
  click(g, marine);
  expect(briefly(shown(g))).toBe("1:228,2:229,3:230,4:254,5:255,7:237 grey");
  for (let i = 0; i < 10; i++) { shown(g); sim.frames(10); }
  expect(briefly(shown(g))).toBe("6:275,8:228,9:230");
  expect(shown(g).map((b) => b.record - ROOM).join()).toBe("0,20,40");
  expect(shown(g).map((b) => b.key).join()).toBe("s,m,a");
  expect(w(g, marine + 0x94)).toBe(OWN_SET);
  expect(sim.printed().some((line) => /^The card took the map's set, \d+ frames after the change\.$/.test(line))).toBe(true);
  for (let i = 0; i < 3; i++) { press(g, 6); sim.frames(30); }
  expect(sim.printed().some((line) => line.includes("Commands that came: Move 0, Attack 0, Stop 3  works"))).toBe(true);
  // The other Marine: the one unit beside it in the table of units.
  const other = [marine - UNIT_BYTES, marine + UNIT_BYTES].find((u) => w(g, u + 0x64) == 0 && d(g, u + 0x0c) != 0)!;
  click(g, other);
  expect(briefly(shown(g))).toBe("1:228,2:229,3:230,4:254,5:255,7:237 grey");
  click(g, marine);
  expect(briefly(shown(g))).toBe("6:275,8:228,9:230");
});
test("stop 2: the texts and the keys are the map's own, and no other text changed", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  placeTexts(g);
  const others = () => Array.from({ length: 1546 }, (_, i) => i + 1).filter((id) => !OWN_TEXTS.some((t) => t.id == id)).map((id) => read(g, textAt(g, id))).join("|");
  const was = others();
  sim.frames(20).press("N").frames(12).press("N").frames(260);
  click(g, d(g, SELECTED));
  const two = shown(g);
  expect(two.map((b) => `${b.place} ${b.key} ${b.below} ${b.text}`).join("|")).toBe("7 c 0 \x03C\x01omet Strike\nA text of this map's own|8 v 0 \x03V\x01iew, seconds:  0004");
  expect(last(sim, "The second one's text")).toContain("this: 4");
  expect(others() == was).toBe(true);
  // C with the Stop it sends, V with none, and a click.
  sim.press("C"); press(g, 7);
  sim.frames(60);
  expect(last(sim, "Stop by C:")).toBe("Stop by C: 1  works");
  sim.press("V").frames(100);
  expect(last(sim, "C or V was pressed")).toBe("C or V was pressed and no Stop came: 1 time");
  press(g, 8);
  sim.frames(60);
  expect(last(sim, "Stop by the mouse:")).toBe("Stop by the mouse: 1");
  expect(last(sim, "Stop by V:")).toBe("Stop by V: 0");
});
test("stop 2: a key that did nothing takes no later Stop for its own", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  placeTexts(g);
  sim.frames(20).press("N").frames(12).press("N").frames(260);
  click(g, d(g, SELECTED));
  shown(g);
  sim.press("C").frames(40);
  sim.press("V"); press(g, 8);
  sim.frames(80);
  expect(last(sim, "Stop by C:")).toBe("Stop by C: 0");
  expect(last(sim, "Stop by V:")).toBe("Stop by V: 1  works");
  expect(last(sim, "C or V was pressed")).toBe("C or V was pressed and no Stop came: 1 time");
});
test("stop 3: grey and lit again, by each way", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  // (The game's texts are where 1.16.1 has them, not in Remastered's place: this stop asks nothing of them.)
  sim.frames(20).press("N").frames(12).press("N").frames(12).press("N").frames(12);
  while (!last(sim, "Way 1")) sim.frames(1);
  click(g, d(g, SELECTED));
  const seen: string[] = [], said: string[] = [];
  for (let way = 0; way < 3; way++) {
    while (!last(sim, `Way ${way + 1}`)) sim.frames(1);
    if (way == 0) while (last(sim, "It should be") != "It should be GREY now") sim.frames(1);
    sim.frames(20);
    const follows: string[] = [];
    for (let turn = 0; turn < 4; turn++) { follows.push(briefly(shown(g))); said.push(last(sim, "It should be")); if (turn < 3) sim.frames(48); }
    seen.push(follows.join("/"));
  }
  expect(said.map((line) => line.includes("GREY") ? "g" : "l").join("")).toBe("glglglglglgl");
  // (The third is the button changed with the card not told: 1.16.1 leaves the card as it was.)
  expect(seen.join()).toBe("7:275 grey/7:275/7:275 grey/7:275,7:275 grey/7:275/7:275 grey/7:275,7:275/7:275/7:275/7:275");
  while (!last(sim, "Now it is LIT")) sim.frames(1);
  const lit = shown(g)[0];
  expect(`${lit.key} ${lit.below} ${lit.text}`).toBe("e 3 Activate \x03E\x01MP Shockwave");
  sim.press("E"); press(g, 7);
  while (!last(sim, "Now it is GREY")) sim.frames(1);
  sim.frames(10);
  expect(shown(g).map((b) => `${b.place} ${b.lit} ${b.text}`).join()).toBe("7 false EMP Shockwave:\n   Research at Science Facility");
  sim.press("E"); press(g, 7);
  sim.frames(10);
  expect(last(sim, "Grey:")).toBe("Grey: E pressed 1 time, Stop came 0 times");
  sim.frames(20);
  expect(last(sim, "Lit:")).toBe("Lit: Stop came 1 time  works");
  expect(last(sim, "Grey:")).toBe("Grey: E pressed 1 time, Stop came 0 times  works");
});
test("stop 4: the Stop an own button sends is a nova, and the button follows the energy", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  placeTexts(g);
  sim.frames(20).press("B").frames(200);
  const templar = d(g, SELECTED);
  click(g, templar);
  expect(briefly(shown(g))).toBe("7:275");
  press(g, 7); sim.frames(20);
  expect(last(sim, "Novas:")).toBe("Novas: 1, SCVs destroyed: 6  works");
  sim.frames(70); press(g, 7); sim.frames(10);
  expect(last(sim, "Novas:")).toBe("Novas: 2, SCVs destroyed: 12  works");
  expect(shown(g).map((b) => `${b.place} ${b.lit} ${b.text}`).join()).toBe("7 false Nova\nNeeds 50 energy");
  // (Told to stop all the same, by a command and not by the button: nothing comes of it.)
  g.call(STOP, { ecx: 0, edx: 0 }); sim.frames(10);
  expect(last(sim, "Novas:")).toBe("Novas: 2, SCVs destroyed: 12  works");
  sim.frames(170);
  expect(briefly(shown(g))).toBe("7:275");
});
test("the first page and a stop's first second write nothing, and leaving a stop puts back what it wrote", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  placeTexts(g);
  sim.frames(20);
  // (A bit of each dword turned: one that is put back though nothing wrote it loses the bit.)
  for (const at of [...SETS, ...PLACES]) g.m.setUint32(at, (d(g, at) ^ 4) >>> 0, true);
  const was = tables(g);
  for (const key of ["N", "R", "N", "N", "N", "N", "B"] as const) { sim.press(key).frames(24); expect(tables(g)).toBe(was); }
  sim.press("N").frames(12);
  for (let stop = 1; stop <= STOPS; stop++) {
    sim.frames(200);
    const now = tables(g).split(","), before = was.split(",");
    expect(`${stop}: ${now.filter((v, i) => v != before[i]).length}`).toBe(`${stop}: ${[2, 6, 4, 8][stop - 1]}`);
    sim.press("N").frames(12);
    expect(tables(g)).toBe(was);
  }
});
test("a stop that finds nothing where it should be says so, and writes no table", (sim) => {
  const g = gameOf(sim);
  if (!g) return;
  // (The game's own place for its texts: not Remastered's.)
  const was = tables(g);
  sim.frames(20).press("N").frames(12).press("N").frames(300);
  expect(last(sim, "Not tried")).toBe("Not tried: no room was found among the game's texts.");
  expect(tables(g)).toBe(was);
});
