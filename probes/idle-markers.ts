// trigscript/workers markIdleWorkers() and u.morphingInto, a probe to play in Remastered (docs/v4-plan.md, "Idle workers
// marked, and what a unit is morphing into"). Five stops, N goes to the next: the marker, no light around it, a flyer
// over the worker, a real scan beside the markers, and what a morphing unit reads.
//
// It says by itself how many Scanner Sweeps are on the map (0 but for a Comsat's), and "WRONG" in red when the Scanner
// Sweep's own values are not the game's between passes, or when a unit that isn't morphing reads a type.
//
//   scmjs map new fixtures/eud/idle-markers-blank.scx --size 96x96 --tileset jungle --players 2
//   npx tsx probes/lib/idle-markers-base.mts fixtures/eud/idle-markers-blank.scx fixtures/eud/idle-markers-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript idle workers" npx tsx scripts/build-fixture.mts probes/idle-markers.ts fixtures/eud/trigscript-idle-workers.scx fixtures/eud/idle-markers-base.scx
import { program, on, print, centerLocation, centerView, reserveLocation, setResources, nextFrame, sleep, frames, allUnits, unitsOf, stats, techs, units, P1, type Unit } from "trigscript";
import { markIdleWorkers } from "trigscript/workers";

markIdleWorkers();

const VIEW = reserveLocation("the view");
const STOPS = 5;

function showStop(stop: number) {
  if (stop == 1) {
    centerLocation(VIEW, 544, 400);
    print("\x041 of 5: the marker");
    print("SCV, Probe and Drone: a light above each, growing and shrinking.");
    print("The computer's SCV on the right: no light.");
    print("H (Hold Position), mining or the Dropship: the light goes.");
    print("S (Stop): it comes back.");
  } else if (stop == 2) {
    centerLocation(VIEW, 2016, 480);
    print("\x042 of 5: no extra light on the map");
    print("Left an idle SCV, right a Marine. They see equally far.");
    print("Both lit circles are the same size, and nothing flashes for 10 seconds.");
  } else if (stop == 3) {
    centerLocation(VIEW, 560, 1536);
    print("\x043 of 5: a Drone under an Overlord");
    print("Its light may be hidden by the Overlord. The SCV beside it has one.");
    print("Nothing piles up here, and the count below stays 0.");
  } else if (stop == 4) {
    centerLocation(VIEW, 1520, 1536);
    print("\x044 of 5: a real scan");
    print("Use the Comsat Station: scan the dark on the right, then the SCV.");
    print("Each scan looks and lights as it always does. The count goes up, then back to 0.");
  } else {
    centerLocation(VIEW, 1584, 2528);
    print("\x045 of 5: what a unit is morphing into");
    print("Morph a Larva, a Hydralisk (Lurker), a Mutalisk, then the Hatchery (Lair).");
    print("Each says at once what it becomes. Also train a Marine.");
  }
  centerView(VIEW);
}

function sayType(what: number, unit: Unit) {
  const into = unit.morphingInto;
  const becomes =
    into == units.ZergDrone ? "a Drone"
    : into == units.ZergOverlord ? "an Overlord"
    : into == units.ZergZergling ? "Zerglings"
    : into == units.ZergHydralisk ? "a Hydralisk"
    : into == units.ZergMutalisk ? "a Mutalisk"
    : into == units.ZergScourge ? "Scourges"
    : into == units.ZergLurker ? "a Lurker"
    : into == units.ZergGuardian ? "a Guardian"
    : into == units.ZergDevourer ? "a Devourer"
    : into == units.ZergLair ? "a Lair"
    : into == units.ZergHive ? "a Hive"
    : into == units.None ? "nothing"
    : "another unit";
  if (what == 1) {
    print(`\x07Egg: becomes ${becomes}`);
  } else if (what == 2) {
    print(`\x07Lurker Egg: becomes ${becomes}`);
  } else if (what == 3) {
    print(`\x07Cocoon: becomes ${becomes}`);
  } else {
    print(`\x07Zerg building: becomes ${becomes}`);
  }
}

function countMarines(): number {
  let count = 0;
  for (const marine of unitsOf(P1, { type: units.TerranMarine })) {
    count++;
  }
  return count;
}

program(async () => {
  setResources(P1, "set", 5000, "oreAndGas");
  stats(P1).researched[techs.LurkerAspect] = true;
  for (const comsat of unitsOf(P1, { type: units.TerranComsatStation })) {
    comsat.energy = 200;
  }

  let stop = 1;
  on.key("N", () => {
    stop = stop % STOPS + 1;
    showStop(stop);
  }, { from: P1 });

  on.morphed(units.ZergEgg, (egg) => { sayType(1, egg); });
  on.morphed(units.LurkerEgg, (egg) => { sayType(2, egg); });
  on.morphed(units.MutaliskCocoon, (cocoon) => { sayType(3, cocoon); });

  await sleep(frames(4));
  showStop(1);
  print("\x04Press N for the next stop.");
}, { name: "tour" });

program(async () => {
  // Past the frames in which the map starts.
  await sleep(frames(8));
  const sight = stats(units.ScannerSweep).sight;
  const maxHp = stats(units.ScannerSweep).maxHp;
  let counted = -1;
  let isBuildingMorphing = false;
  let marines = countMarines();
  let hasSaidWrong = false;

  while (true) {
    let scanners = 0;
    for (const scanner of allUnits({ type: units.ScannerSweep })) {
      scanners++;
    }
    if (scanners != counted) {
      counted = scanners;
      print(`Scanner Sweeps on the map: ${scanners}`);
    }

    if (!hasSaidWrong && (stats(units.ScannerSweep).sight != sight || stats(units.ScannerSweep).maxHp != maxHp || sight != 10)) {
      hasSaidWrong = true;
      print(`\x06WRONG: Scanner Sweep sight ${stats(units.ScannerSweep).sight}, hit points ${stats(units.ScannerSweep).maxHp}`);
    }

    let isMorphing = false;
    for (const hatchery of unitsOf(P1, { type: units.ZergHatchery })) {
      if (hatchery.morphingInto != units.None) {
        isMorphing = true;
        if (!isBuildingMorphing) {
          sayType(4, hatchery);
        }
      }
    }
    isBuildingMorphing = isMorphing;

    let barracksReads = 0;
    for (const barracks of unitsOf(P1, { type: units.TerranBarracks })) {
      if (barracks.morphingInto != units.None) {
        barracksReads++;
      }
    }
    if (barracksReads > 0 && !hasSaidWrong) {
      hasSaidWrong = true;
      print("\x06WRONG: the Barracks reads as morphing");
    }
    const marinesNow = countMarines();
    if (marinesNow > marines) {
      print("\x07A Marine is trained, and the Barracks never read as morphing");
    }
    marines = marinesNow;

    await nextFrame();
  }
}, { name: "watch" });
