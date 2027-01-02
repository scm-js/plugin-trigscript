// Every spell cast() knows, cast from a script in the lifted game: at a unit, and at a point and a location where the
// spell takes a place, its effect looked for and its price counted; then the casts that must do nothing, or no harm.
//   scmjs map new fixtures/eud/game-powers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/game-powers-base.mts fixtures/eud/game-powers-blank.scx fixtures/eud/game-cast-base.scx comsat
//   NO_BASES=1 npx tsx scripts/test-game.mts probes/game-cast.ts fixtures/eud/game-cast-base.scx
// The simulator gives the order and casts nothing: there only the tests pass that look for no spell.
import { test, describe, expect, program, resources, setResources, reserveLocation, centerLocation, countUnits, createUnit, frames, memory, on, sleep, unitsOf, first, nextFrame, units, techs, orders, P1, P2, type Location, type Player, type Sim, type SimUnit, type Tech, type Unit, type UnitType } from "trigscript";

const CASTER = reserveLocation("the caster"), TARGET = reserveLocation("its target"), FAR = reserveLocation("a target far off"), ABOVE = reserveLocation("beside the two");
const AT = { x: 700, y: 1000 }, NEAR = { x: 830, y: 1000 }, AWAY = { x: 1900, y: 1000 };

const AT_UNIT = [techs.Lockdown, techs.DefensiveMatrix, techs.Irradiate, techs.YamatoGun, techs.SpawnBroodlings, techs.Consume, techs.Parasite, techs.Hallucination, techs.Restoration, techs.MindControl, techs.Feedback, techs.OpticalFlare, techs.Infestation, techs.Healing] as const;
const AT_PLACE = [techs.EMPShockwave, techs.DarkSwarm, techs.Plague, techs.Ensnare, techs.PsionicStorm, techs.Recall, techs.StasisField, techs.DisruptionWeb, techs.Maelstrom, techs.ScannerSweep] as const;

/** How a test asks for a cast: Player 1's ore says the spell and how, his gas for how many frames. */
const UNIT = 0, POINT = 1, LOCATION = 2, OUTSIDE = 3, ITSELF = 4, NEXT = 5, AGAIN = 6, COMSAT = 7;

program(async () => {
  centerLocation(CASTER, AT.x, AT.y, 64, 64);
  centerLocation(TARGET, NEAR.x, NEAR.y, 64, 64);
  centerLocation(FAR, AWAY.x, AWAY.y, 64, 64);
  centerLocation(ABOVE, AT.x, AT.y - 200, 64, 64);
  let c: Unit | null = null, t: Unit | null = null;
  let spell = 0, how = 0, left = 0, energy = 0, paid = 0, times = 0;
  // What was ever seen on the target.
  let lockdown = false, irradiate = false, plague = false, ensnare = false, stasis = false, maelstrom = false, flare = false, matrix = false, swept = false;
  while (true) {
    const asked = resources(P1, "ore");
    if (asked > 0) {
      spell = Math.floor(asked / 8); how = asked % 8; left = resources(P1, "gas");
      setResources(P1, "set", 0, "ore"); setResources(P1, "set", 0, "gas");
      if (how != AGAIN) { c = first({ owner: P1, at: CASTER }); t = first({ at: TARGET }); if (!t) t = first({ at: FAR }); }
      if (how == COMSAT) c = first({ owner: P1, type: units.TerranComsatStation });
      if (c) { if (spell != techs.Healing) c.energy = 200; energy = c.energy; }
      // (A Command Center badly hurt is what a Queen infests, and an SCV hurt what a Medic heals.)
      if (t && spell == techs.Infestation) t.hp = 600;
      if (t && spell == techs.Healing) t.hp = 20;
    }
    if (c) {
      // (More than half a point a frame is a price, not the trickle of energy.)
      if (c.energy < energy) { paid += energy - c.energy; times += 1; }
      energy = c.energy;
    }
    if (c && left > 0) {
      left -= 1;
      if (how == COMSAT) c.cast(techs.ScannerSweep, TARGET);
      if ((how == UNIT || how == AGAIN) && t) {
        for (const tech of AT_UNIT) if (spell == tech) c.cast(tech, t);
        for (const tech of AT_PLACE) if (spell == tech) c.cast(tech, t);
      }
      if (how == POINT) { for (const tech of AT_PLACE) if (spell == tech) c.cast(tech, NEAR.x, NEAR.y); if (spell == techs.SpiderMines) c.cast(techs.SpiderMines, NEAR.x, NEAR.y); }
      if (how == LOCATION) { for (const tech of AT_PLACE) if (spell == tech) c.cast(tech, TARGET); if (spell == techs.SpiderMines) c.cast(techs.SpiderMines, TARGET); }
      if (how == OUTSIDE) { if (spell == techs.PsionicStorm) c.cast(techs.PsionicStorm, c.x - 9000, c.y); if (spell == techs.SpiderMines) c.cast(techs.SpiderMines, -50, c.y); }
      // (Beside the last one: no mine is laid on another.)
      if (how == NEXT && spell == techs.SpiderMines) c.cast(techs.SpiderMines, NEAR.x + 64 * countUnits(P1, units.SpiderMine), NEAR.y);
      if (how == ITSELF) for (const tech of AT_UNIT) if (spell == tech) c.cast(tech, c);
    }
    if (first({ type: units.ScannerSweep })) swept = true;
    if (t) {
      if (t.lockdown > 0) lockdown = true;
      if (t.irradiate > 0) irradiate = true;
      if (t.plague > 0) plague = true;
      if (t.ensnare > 0) ensnare = true;
      if (t.stasis > 0) stasis = true;
      if (t.maelstrom > 0) maelstrom = true;
      if (t.opticalFlare) flare = true;
      if (t.matrix > 0) matrix = true;
    }
    await nextFrame();
  }
}, { owner: P1, name: "caster" });

/**
 * What no script can ask for yet, by the game's own orders written into a unit: Player 2's ore says what. A unit is found
 * in the game's table by its place on the map and its type.
 */
const BURROW = 1, BOARD = 2, TAKEN = 3, NEWBORN = 4, CUT_SHORT = 5, HEALED = 6, HELD = 7, DRY = 8, DRY_LEFT = 9;
const TABLE = 0x59cca8, SIZE = 336;
function addressOf(u: Unit): number {
  const at = u.x + u.y * 65536;
  let a = TABLE;
  while (a < TABLE + SIZE * 1700) {
    if (memory.u32[a + 0x28] == at && (memory.u32[a + 0x64] & 0xffff) == u.type) return a;
    a += SIZE;
  }
  return 0;
}
function order(u: Unit, id: number, at: number) {
  const a = addressOf(u);
  if (a == 0) return;
  memory.u32[a + 0x5c] = at;
  memory.u32[a + 0x4c] = (memory.u32[a + 0x4c] & 0xff) | (id * 256);
}
program(async () => {
  let again = 0, began = 0, held = false, dry = 0;
  while (true) {
    const what = resources(P2, "ore"), wait = resources(P2, "gas");
    if (what > 0) {
      setResources(P2, "set", 0, "ore"); setResources(P2, "set", 0, "gas");
      const c = first({ owner: P1, at: CASTER }), t = first({ at: TARGET });
      if (what == BURROW && c) order(c, orders.Burrowing, 0);
      if (what == BOARD && c && t) order(c, orders.EnterTransport, addressOf(t));
      if (what == TAKEN && c && t) for (const ship of unitsOf(t.owner, { type: units.TerranDropship })) order(t, orders.EnterTransport, addressOf(ship));
      if (what == NEWBORN && t) {
        const made = createUnit(P1, units.ProtossArbiter, 1, CASTER);
        if (made) { made.energy = 200; made.cast(techs.StasisField, t); }
        again = 400;
      }
      // (One cast, in the frame after her heal has ended, which no order may interrupt.)
      if (what == HEALED && c && t) {
        c.energy = 200; t.hp = 20;
        while (c.orderId != orders.MedicHealToIdle) await nextFrame();
        t.plague = 100; c.cast(techs.Restoration, t); began = c.orderId;
      }
      // (A caster in a Stasis Field, at a target far off.)
      const field = first({ owner: P2, type: units.ProtossArbiter }), away = first({ at: FAR });
      if (what == HELD && c && away && field) {
        field.energy = 200; field.cast(techs.StasisField, c);
        while (c.stasis == 0) await nextFrame();
        c.energy = 200; c.cast(techs.DefensiveMatrix, away);
        began = c.orderId; await sleep(frames(200)); held = c.stasis > 0;
      }
      // (A caster without the energy, sent off, and asked every frame all the same.)
      if ((what == DRY || what == DRY_LEFT) && c) { c.energy = 1; c.order("move", FAR); dry = what == DRY ? 200 : 0; }
      const dark = first({ owner: P1, type: units.ProtossDarkArchon });
      if (what == CUT_SHORT && c && t && dark) {
        // (Once to have her face that way, and once more with the Maelstrom on its way to her.)
        c.energy = 200; c.cast(techs.Ensnare, t);
        await sleep(frames(60));
        dark.energy = 200; dark.cast(techs.Maelstrom, c);
        for (let i = 0; i < wait; i++) await nextFrame();
        c.energy = 200; c.cast(techs.Ensnare, t);
      }
    }
    if (dry > 0) { dry -= 1; first({ owner: P1, type: units.ProtossHighTemplar })?.cast(techs.PsionicStorm, FAR); }
    if (again > 0) { again -= 1; if (again == 0) for (const a of unitsOf(P1, { type: units.ProtossArbiter })) { a.energy = 200; a.cast(techs.Recall, a.x + 600, a.y); } }
    await nextFrame();
  }
}, { owner: P1, name: "hand" });
program(async () => {
  let heard = 0;
  on.order(units.ProtossHighTemplar, orders.CastPsionicStorm, () => { heard += 1; });
}, { owner: P1, name: "ear" });
const hand = (sim: Sim, what: number, wait = 0) => { sim.setResources(P2, wait, "gas"); sim.setResources(P2, what, "ore"); };

const seen = (sim: Sim) => sim.program("caster") as Record<"lockdown" | "irradiate" | "plague" | "ensnare" | "stasis" | "maelstrom" | "flare" | "matrix" | "swept", boolean> & { paid: number; times: number };
const ask = (sim: Sim, tech: Tech, how: number, frames = 1) => { sim.setResources(P1, frames, "gas"); sim.setResources(P1, tech * 8 + how, "ore"); };

/** A spell, who casts it at what, whose that is, and what shows that it was cast. */
interface Case { tech: Tech; name: string; caster: UnitType; target: UnitType; of: Player; price: number; done: (sim: Sim, t: SimUnit, c: SimUnit) => unknown }
const swarm = (type: UnitType) => (sim: Sim) => sim.units({ type }).length > 0;
const unitCases: Case[] = [
  { tech: techs.Lockdown, name: "Lockdown", caster: units.TerranGhost, target: units.TerranDropship, of: P2, price: 100, done: (sim) => seen(sim).lockdown },
  { tech: techs.DefensiveMatrix, name: "Defensive Matrix", caster: units.TerranScienceVessel, target: units.TerranMarine, of: P1, price: 100, done: (sim) => seen(sim).matrix },
  { tech: techs.Irradiate, name: "Irradiate", caster: units.TerranScienceVessel, target: units.ZergUltralisk, of: P2, price: 75, done: (sim) => seen(sim).irradiate },
  { tech: techs.YamatoGun, name: "Yamato Gun", caster: units.TerranBattlecruiser, target: units.TerranCommandCenter, of: P2, price: 150, done: (_, t) => t.hp < 1300 },
  { tech: techs.SpawnBroodlings, name: "Spawn Broodlings", caster: units.ZergQueen, target: units.TerranMedic, of: P2, price: 150, done: (sim, t) => !t.alive && sim.count(P1, units.ZergBroodling) === 2 },
  { tech: techs.Consume, name: "Consume", caster: units.ZergDefiler, target: units.ZergZergling, of: P1, price: 0, done: (_, t) => !t.alive },
  { tech: techs.Parasite, name: "Parasite", caster: units.ZergQueen, target: units.TerranDropship, of: P2, price: 75, done: (sim, _, c) => seen(sim).paid >= 75 && c.orderId !== orders.CastParasite },
  { tech: techs.Hallucination, name: "Hallucination", caster: units.ProtossHighTemplar, target: units.TerranMarine, of: P1, price: 100, done: (sim) => sim.units({ type: units.TerranMarine }).filter((u) => u.hallucinated).length === 2 },
  { tech: techs.Restoration, name: "Restoration", caster: units.TerranMedic, target: units.TerranMarine, of: P1, price: 50, done: (sim, _, c) => seen(sim).paid >= 50 && c.orderId !== orders.CastRestoration },
  { tech: techs.MindControl, name: "Mind Control", caster: units.ProtossDarkArchon, target: units.TerranDropship, of: P2, price: 150, done: (_, t) => t.owner === 0 },
  { tech: techs.Feedback, name: "Feedback", caster: units.ProtossDarkArchon, target: units.TerranScienceVessel, of: P2, price: 50, done: (_, t) => t.energy < 10 && t.hp < 200 },
  { tech: techs.OpticalFlare, name: "Optical Flare", caster: units.TerranMedic, target: units.TerranDropship, of: P2, price: 75, done: (sim) => seen(sim).flare },
  { tech: techs.Infestation, name: "Infestation", caster: units.ZergQueen, target: units.TerranCommandCenter, of: P2, price: 0, done: (_, t) => t.type === units.ZergInfestedCommandCenter && t.owner === 0 },
  { tech: techs.Healing, name: "Healing", caster: units.TerranMedic, target: units.TerranSCV, of: P1, price: 0, done: (_, t) => t.hp > 40 },
];
const placeCases: Case[] = [
  { tech: techs.EMPShockwave, name: "EMP Shockwave", caster: units.TerranScienceVessel, target: units.ProtossZealot, of: P2, price: 100, done: (_, t) => t.shields < 10 },
  { tech: techs.DarkSwarm, name: "Dark Swarm", caster: units.ZergDefiler, target: units.TerranMedic, of: P2, price: 100, done: swarm(units.DarkSwarm) },
  { tech: techs.Plague, name: "Plague", caster: units.ZergDefiler, target: units.ZergOverlord, of: P2, price: 150, done: (sim) => seen(sim).plague },
  { tech: techs.Ensnare, name: "Ensnare", caster: units.ZergQueen, target: units.ZergUltralisk, of: P2, price: 75, done: (sim) => seen(sim).ensnare },
  { tech: techs.PsionicStorm, name: "Psionic Storm", caster: units.ProtossHighTemplar, target: units.ZergOverlord, of: P2, price: 75, done: (_, t) => t.hp < 190 },
  { tech: techs.Recall, name: "Recall", caster: units.ProtossArbiter, target: units.TerranMedic, of: P1, price: 150, done: (_, t) => t.alive && t.x < NEAR.x - 40 },
  { tech: techs.StasisField, name: "Stasis Field", caster: units.ProtossArbiter, target: units.TerranMedic, of: P2, price: 100, done: (sim) => seen(sim).stasis },
  { tech: techs.DisruptionWeb, name: "Disruption Web", caster: units.ProtossCorsair, target: units.TerranCommandCenter, of: P2, price: 125, done: swarm(units.DisruptionWeb) },
  { tech: techs.Maelstrom, name: "Maelstrom", caster: units.ProtossDarkArchon, target: units.TerranMedic, of: P2, price: 100, done: (sim) => seen(sim).maelstrom },
  { tech: techs.ScannerSweep, name: "Scanner Sweep", caster: units.ProtossHighTemplar, target: units.TerranMedic, of: P2, price: 50, done: (sim) => seen(sim).swept },
];

/** The two of them set down, and the caster let come to itself (a Dark Archon takes no cast in its first 20 frames). */
function set(sim: Sim, caster: UnitType, target: UnitType | null, of: Player = P2, at: Location = TARGET): [SimUnit, SimUnit] {
  sim.frames(3);
  const [c] = sim.place(P1, caster, CASTER);
  const t = target === null ? c : sim.place(of, target, at)[0];
  sim.frames(30);
  return [c, t];
}

describe("the order", () => {
  test("a storm is written into the Templar: its order, and on.order() hears it", (sim) => {
    const [c] = set(sim, units.ProtossHighTemplar, units.TerranMedic);
    ask(sim, techs.PsionicStorm, POINT);
    sim.frames(2);
    expect([c.orderId, sim.program("ear").heard]).toEqual([orders.CastPsionicStorm, 1]);
  });
});

/** Cast once, seen to, and its price paid once (`price`; the game's own trickle of energy gives a point or so back). */
function works(sim: Sim, k: Case, how: number, at: Location = TARGET, most = 400) {
  const [c, t] = set(sim, k.caster, k.target, k.of, at);
  ask(sim, k.tech, how);
  sim.frames(2);
  sim.until(() => k.done(sim, t, c), most);
  sim.frames(40);
  const { paid } = seen(sim);
  // (Healing takes a little energy for each point it gives back.)
  if (k.tech !== techs.Healing) expect([k.name, paid >= k.price - 1 && paid <= k.price + 1]).toEqual([k.name, true]);
}

describe("at a unit", () => { for (const k of [...unitCases, ...placeCases]) test(k.name, (sim) => works(sim, k, UNIT)); });
describe("at a point", () => { for (const k of placeCases) test(k.name, (sim) => works(sim, k, POINT)); });
describe("at a location", () => { for (const k of placeCases) test(k.name, (sim) => works(sim, k, LOCATION)); });

test("a Scanner Sweep from a Comsat Station, as far off as it likes", (sim) => {
  sim.frames(3);
  ask(sim, techs.ScannerSweep, COMSAT);
  sim.until(() => seen(sim).swept, 60);
  sim.frames(40);
  // (What Player 1 sees of the place now, which no unit of his is near.)
  expect(sim.fog(P1, { x: 25, y: 30, width: 2, height: 2 })).toEqual(["##", "##"]);
  expect([sim.count(P1, units.TerranComsatStation), seen(sim).paid >= 49 && seen(sim).paid <= 51]).toEqual([1, true]);
});

describe("mines", () => {
  const mines = (sim: Sim) => sim.count(P1, units.SpiderMine);
  for (const [name, how] of [["a point", POINT], ["a location", LOCATION]] as const) test(`laid at ${name}, asked for every frame`, (sim) => {
    const [c] = set(sim, units.TerranVulture, null);
    ask(sim, techs.SpiderMines, how, 400);
    sim.until(() => mines(sim) > 0, 400);
    expect(c.alive).toBe(true);
  });
  test("three are laid, one beside the other, and no more, asked for every frame", (sim) => {
    set(sim, units.TerranVulture, null);
    ask(sim, techs.SpiderMines, NEXT, 1500);
    sim.frames(1500);
    expect(mines(sim)).toBe(3);
  });
  test("outside the map: the Vulture goes to its edge and lays one there", (sim) => {
    const [c] = set(sim, units.TerranVulture, null);
    ask(sim, techs.SpiderMines, OUTSIDE);
    sim.until(() => mines(sim) > 0, 900);
    expect([c.alive, c.x < 100]).toEqual([true, true]);
  });
});

describe("what it leaves alone", () => {
  const nothing = (sim: Sim, c: SimUnit, tech: Tech, how: number) => {
    sim.frames(2);
    const order = c.orderId, hp = c.hp;
    ask(sim, tech, how, 100);
    sim.frames(150);
    expect([c.alive, c.orderId === order, c.hp >= hp, seen(sim).paid]).toEqual([true, true, true, 0]);
  };
  test("a Marine, asked for a storm every frame", (sim) => { const [c] = set(sim, units.TerranMarine, null); nothing(sim, c, techs.PsionicStorm, POINT); });
  test("an Overlord, asked for a Dark Swarm every frame", (sim) => { const [c] = set(sim, units.ZergOverlord, null); nothing(sim, c, techs.DarkSwarm, POINT); });
  test("a Ghost asked to infest, and a Ghost asked to heal", (sim) => {
    const [c] = set(sim, units.TerranGhost, units.TerranSCV, P1);
    nothing(sim, c, techs.Infestation, UNIT); nothing(sim, c, techs.Healing, UNIT);
  });
  for (const [tech, caster, name] of [[techs.Consume, units.ZergDefiler, "Consume"], [techs.Feedback, units.ProtossDarkArchon, "Feedback"], [techs.YamatoGun, units.TerranBattlecruiser, "the Yamato Gun"]] as const)
    test(`a caster aiming ${name} at itself`, (sim) => { const [c] = set(sim, caster, null); nothing(sim, c, tech, ITSELF); });
  test("a Zergling, asked for Plague every frame", (sim) => { const [c] = set(sim, units.ZergZergling, units.TerranMedic); nothing(sim, c, techs.Plague, UNIT); });
  test("a target that is dead: the Templar keeps its energy", (sim) => {
    const [c, t] = set(sim, units.ProtossHighTemplar, units.TerranMedic);
    sim.kill(t); ask(sim, techs.PsionicStorm, UNIT, 60);
    sim.frames(100);
    expect([c.orderId === orders.CastPsionicStorm, seen(sim).paid]).toEqual([false, 0]);
  });
});

describe("what stands in its way", () => {
  // (Each of them asked for every frame: nothing paid, and the unit does as it did.)
  const still = (sim: Sim, c: SimUnit, tech: Tech, how: number) => {
    ask(sim, tech, how, 200);
    sim.frames(200);
    expect([c.alive, seen(sim).paid]).toEqual([true, 0]);
  };
  test("a Defiler that is burrowed stays as it is", (sim) => {
    const [c] = set(sim, units.ZergDefiler, units.TerranMedic);
    hand(sim, BURROW); sim.until(() => c.burrowed, 200); sim.frames(40);
    const was = c.orderId;
    still(sim, c, techs.Plague, POINT); still(sim, c, techs.DarkSwarm, UNIT);
    expect([c.burrowed, c.orderId]).toEqual([true, was]);
  });
  test("a Templar loaded in a Dropship stays as it is", (sim) => {
    const [c] = set(sim, units.ProtossHighTemplar, units.TerranDropship, P1);
    hand(sim, BOARD); sim.until(() => c.inTransport, 400);
    const was = c.orderId;
    still(sim, c, techs.PsionicStorm, POINT);
    expect([c.inTransport, c.orderId]).toEqual([true, was]);
  });
  test("a target loaded in a Dropship: the Templar stands where it stood", (sim) => {
    sim.frames(3);
    sim.place(P1, units.TerranDropship, FAR);
    const [c, t] = set(sim, units.ProtossHighTemplar, units.TerranMedic, P1);
    ask(sim, techs.Healing, UNIT); // (Nothing: a Templar heals nobody. It is how the program comes to hold the two.)
    hand(sim, TAKEN); sim.until(() => t.inTransport, 1500);
    const x = c.x;
    still(sim, c, techs.PsionicStorm, AGAIN); still(sim, c, techs.ScannerSweep, AGAIN); still(sim, c, techs.Hallucination, AGAIN);
    expect([t.inTransport, c.x === x]).toEqual([true, true]);
  });
  test("an Arbiter in the frame it is made casts, and takes the next cast too", (sim) => {
    sim.frames(3);
    const [t] = sim.place(P2, units.TerranMedic, TARGET), [far] = sim.place(P1, units.TerranSCV, CASTER);
    sim.frames(30);
    sim.move(far, { x: AT.x + 600, y: AT.y });
    hand(sim, NEWBORN);
    sim.frames(40);
    const [arbiter] = sim.units({ type: units.ProtossArbiter });
    const first = arbiter.energy;
    sim.frames(480);
    expect([t.alive, first < 110, arbiter.energy < 70, Math.abs(far.x - arbiter.x) < 150]).toEqual([true, true, true, true]);
  });
  // (One that lands in the few frames her animation takes cuts it short: she stands in that order for good.)
  test.each([[7, 8], [8, 7], [8, 8], [0, 3]] as [number, number][])("a Queen who casts as a Maelstrom comes down on her takes the next cast too (%d, %d)", (sim, pause, wait) => {
    sim.frames(3);
    sim.place(P1, units.ProtossDarkArchon, ABOVE);
    sim.frames(40);
    const [c] = set(sim, units.ZergQueen, null);
    sim.place(P2, units.ZergOverlord, TARGET);
    sim.frames(5 + pause);
    hand(sim, CUT_SHORT, wait);
    sim.frames(560);
    stuck.push(c.orderId === orders.CastEnsnare);
    ask(sim, techs.Ensnare, POINT);
    sim.until(() => seen(sim).paid >= 74, 400);
    sim.frames(60);
    expect([c.alive, c.orderId === orders.CastEnsnare]).toEqual([true, false]);
  });
  test("(some of those Queens did stand there)", () => expect(stuck).toContain(true));
});
const stuck: boolean[] = [];

describe("what the unit was doing", () => {
  const hands = (sim: Sim) => sim.program("hand") as { began: number; held: boolean };
  test("a Medic asked as her heal ends casts, once", (sim) => {
    const [c] = set(sim, units.TerranMedic, units.TerranMarine, P1);
    hand(sim, HEALED);
    sim.until(() => hands(sim).began > 0, 600);
    const had = c.energy;
    sim.frames(60);
    expect([hands(sim).began, had - c.energy > 40, had - c.energy < 60, c.orderId === orders.CastRestoration]).toEqual([orders.CastRestoration, true, true, false]);
  });
  test("a Science Vessel in a Stasis Field, asked for a Matrix far off, stays where it is", (sim) => {
    sim.frames(3);
    const [field] = sim.place(P2, units.ProtossArbiter, ABOVE);
    sim.place(P1, units.TerranMarine, FAR);
    sim.frames(40);
    const [c] = set(sim, units.TerranScienceVessel, null), x = c.x;
    hand(sim, HELD);
    sim.until(() => hands(sim).began > 0, 300);
    sim.frames(210);
    expect([field.alive, hands(sim).began, hands(sim).held, c.x - x]).toEqual([true, orders.CastDefensiveMatrix, true, 0]);
  });
  test("a Templar without the energy walks on, asked for a storm every frame", (sim) => {
    const walked = [DRY_LEFT, DRY].map((what) => {
      const [c] = set(sim, units.ProtossHighTemplar, null), x = c.x;
      hand(sim, what);
      sim.frames(200);
      const far = c.x - x;
      sim.kill(c); sim.frames(40);
      return far;
    });
    expect([walked[0] > 300, Math.abs(walked[1] - walked[0]) < 30]).toEqual([true, true]);
  });
});

describe("every frame", () => {
  // (Paid as often as it is cast: every price with the effect it bought. Energy for two.)
  for (const k of [placeCases[4], placeCases[3]]) test(`${k.name}, 200 energy: two of them, no more paid`, (sim) => {
    const [, t] = set(sim, k.caster, k.target, k.of);
    ask(sim, k.tech, POINT, 300);
    sim.frames(300);
    expect([k.name, seen(sim).times, seen(sim).paid >= 2 * k.price - 2 && seen(sim).paid <= 2 * k.price + 2]).toEqual([k.name, 2, true]);
    // (Two storms, at 14 points a turn, eight turns each: what one alone cannot do to an Overlord.)
    if (k.tech === techs.PsionicStorm) expect(t.hp < 200 - 112).toBe(true);
  });
  test("Infestation", (sim) => {
    const k = unitCases[12], [, t] = set(sim, k.caster, k.target, k.of);
    ask(sim, k.tech, UNIT, 400);
    sim.until(() => t.type === units.ZergInfestedCommandCenter, 400);
    expect(t.owner).toBe(0);
  });
  test("Recall", (sim) => {
    const k = placeCases[5], [, t] = set(sim, k.caster, k.target, k.of);
    ask(sim, k.tech, UNIT, 200);
    sim.until(() => t.x < NEAR.x - 40, 300);
    sim.frames(100);
    expect([seen(sim).times, seen(sim).paid >= 149 && seen(sim).paid <= 151]).toEqual([1, true]);
  });
});

describe("far off, where Player 1 sees nothing", () => {
  for (const i of [0, 3, 8, 9, 10]) test(`${unitCases[i].name}: the caster walks there`, (sim) => works(sim, { ...unitCases[i], of: i === 0 || i === 3 ? P2 : unitCases[i].of }, UNIT, FAR, 1500));
});

describe("a place outside the map", () => {
  test("the Templar goes to the edge, and its storm is there", (sim) => {
    const [c] = set(sim, units.ProtossHighTemplar, null);
    ask(sim, techs.PsionicStorm, OUTSIDE);
    sim.until(() => seen(sim).paid > 0, 1500);
    sim.frames(60);
    expect([c.alive, c.orderId === orders.CastPsionicStorm, c.x < 400]).toEqual([true, false, true]);
  });
});
