// probe-players: {"0":{"type":0,"race":5,"force":0},"1":{"type":0,"race":5,"force":0},"3":{"type":6,"race":1,"force":0},"5":{"type":5,"race":0,"force":1}}
// TrigScript 4.6, a probe to play in Remastered: does `u.moveTarget` read there, and does a worker right-clicked onto
// a gas building going up from right beside it always start when the building finishes (stdlib/workers.ts,
// autoMining(); docs/v4-plan.md, "A worker right-clicked from beside the building")?
//
// The human is Player 4 with a Command Center, a Nexus and a Hatchery, four workers and four geysers each; nobody is
// in slot 1 (the base map is made by probes/lib/gas-wait-base.mts). Two kinds of line:
//   "Probe stands by its gas building going up; move target: that building"   (or "another unit", or "nothing")
//     when a worker of Player 4's comes to a stand (its order becomes Guard) within 200 pixels of a gas building of
//     Player 4's that is not finished;
//   "Probe goes to gas (order before: 3)"
//     when a worker's order becomes MoveToGas from anything but a trip back from the gas;
//   "Probe: one look later its move target is that building"
//     when the worker of the last "nothing" or "another unit" line reads the building as its order becomes
//     PlayerGuard: it was right-clicked on the frame it came to a stand (stdlib/workers.ts says how that reads).
// No more than ten lines at once, and one more every eight frames after that.
//
//   npx tsx probes/lib/gas-wait-base.mts "fixtures/maps/(4)Crescent Moon.scx" fixtures/eud/gas-wait-base.scx
//   NO_BASES=1 MAP_NAME="TrigScript 4.6 gas wait (P4)" npx tsx scripts/build-fixture.mts probes/gas-wait.ts fixtures/eud/trigscript-4-6-gas-wait.scx fixtures/eud/gas-wait-base.scx
import { program, on, print, setResources, sleep, frames, seconds, unitsOf, units, orders, P4, type Unit } from "trigscript";
import { autoMining } from "trigscript/workers";

autoMining();

// How near a gas building going up a worker that comes to a stand is reported.
const NEAR = 200;
const MOST_LINES = 10;

function isUnfinished(building: Unit): boolean {
  return building.buildTime != 0 || building.orderId == orders.IncompleteWarping;
}

// The gas building of Player 4's still going up that the worker stands by, or none.
function unfinishedGasBuildingBy(worker: Unit): Unit | null {
  for (const building of unitsOf(P4, { type: units.TerranRefinery })) {
    if (isUnfinished(building) && worker.distanceTo(building) <= NEAR) {
      return building;
    }
  }
  for (const building of unitsOf(P4, { type: units.ProtossAssimilator })) {
    if (isUnfinished(building) && worker.distanceTo(building) <= NEAR) {
      return building;
    }
  }
  for (const building of unitsOf(P4, { type: units.ZergExtractor })) {
    if (isUnfinished(building) && worker.distanceTo(building) <= NEAR) {
      return building;
    }
  }
  return null;
}

program(async () => {
  let lines = 0;
  // The worker whose line last said its movement was not aimed at the building, until its order changes again.
  let stoodUnsent: Unit | null = null;

  on.order((unit, currentOrder, previousOrder) => {
    if (unit.owner != P4) {
      return;
    }
    const isScv = unit.type == units.TerranSCV;
    const isProbe = unit.type == units.ProtossProbe;
    const isDrone = unit.type == units.ZergDrone;
    if (!isScv && !isProbe && !isDrone) {
      return;
    }

    if (currentOrder == orders.Guard) {
      const building = unfinishedGasBuildingBy(unit);
      if (building && lines < MOST_LINES) {
        lines++;
        const sentAt = unit.moveTarget;
        if (sentAt) {
          if (sentAt == building) {
            if (isScv) print("SCV stands by its gas building going up; move target: that building");
            if (isProbe) print("Probe stands by its gas building going up; move target: that building");
            if (isDrone) print("Drone stands by its gas building going up; move target: that building");
          } else {
            stoodUnsent = unit;
            if (isScv) print("SCV stands by its gas building going up; move target: another unit");
            if (isProbe) print("Probe stands by its gas building going up; move target: another unit");
            if (isDrone) print("Drone stands by its gas building going up; move target: another unit");
          }
        } else {
          stoodUnsent = unit;
          if (isScv) print("SCV stands by its gas building going up; move target: nothing");
          if (isProbe) print("Probe stands by its gas building going up; move target: nothing");
          if (isDrone) print("Drone stands by its gas building going up; move target: nothing");
        }
      }
    } else if (stoodUnsent) {
      if (stoodUnsent == unit) {
        stoodUnsent = null;
        if (currentOrder == orders.PlayerGuard) {
          const building = unfinishedGasBuildingBy(unit);
          if (building && lines < MOST_LINES) {
            if (unit.moveTarget == building) {
              lines++;
              if (isScv) print("SCV: one look later its move target is that building");
              if (isProbe) print("Probe: one look later its move target is that building");
              if (isDrone) print("Drone: one look later its move target is that building");
            }
          }
        }
      }
    }

    if (currentOrder == orders.MoveToGas && previousOrder != orders.ReturnGas && lines < MOST_LINES) {
      lines++;
      if (isScv) print(`SCV goes to gas (order before: ${previousOrder})`);
      if (isProbe) print(`Probe goes to gas (order before: ${previousOrder})`);
      if (isDrone) print(`Drone goes to gas (order before: ${previousOrder})`);
    }
  });

  setResources(P4, "set", 5000, "ore");
  setResources(P4, "set", 5000, "gas");
  await sleep(seconds(1));
  print("gas wait test 1 (TrigScript 4.6, moveTarget): you are Player 4, nobody is Player 1");
  print("place a gas building, then right-click the same worker straight back onto it");

  while (true) {
    await sleep(frames(8));
    if (lines > 0) {
      lines--;
    }
  }
}, { owner: P4 });
