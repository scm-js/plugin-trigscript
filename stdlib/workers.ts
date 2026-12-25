/**
 * Workers that go to work: the standard library's "trigscript/workers" (TrigScript 4).
 *
 *   import { autoMining } from "trigscript/workers";
 *
 *   autoMining();   // at the top of the script, once: on for the whole game
 *
 *   import { markIdleWorkers } from "trigscript/workers";
 *
 *   markIdleWorkers();   // likewise: a pulsing Optical Flare above every idle worker. SINGLE-PLAYER ONLY
 *
 * With auto-mining on, a human player's new SCV, Probe or Drone whose producer's rally point is on a mineral patch
 * starts mining that patch, instead of walking there and standing. One rallied to the player's own finished gas
 * building (Refinery, Extractor, Assimilator) starts gathering gas from it. Anywhere else — the ground, a bare geyser,
 * another player's gas building, a patch mined out — it walks to the rally point as it always does. A worker rallied to,
 * or right-clicked on, the player's own gas building still being built waits there, and starts gathering when the
 * building finishes, unless the player has given it another order since or stopped it on the way. Computer players'
 * workers and those a trigger makes (Create Unit) are left alone, and a busy patch or gas building is the game's to
 * sort out, as when the player right-clicks it.
 *
 * Played in StarCraft: Remastered (2026-11-07 and 2026-11-08): SCVs, Probes and Drones rallied to minerals and to gas
 * all went to work. How it sees a new worker, from `map trace` (2026-11-07): an SCV comes out of training with its
 * order changing from Nothing, and a Drone from ZergBirth, on the frame the rally is applied (a Probe was not traced;
 * in play it went to work as an SCV does). A rally on a patch gives the worker Move to the patch's exact centre with no target; one on a building gives
 * Follow with the building as the target. `gather()` then gives the order a right-click would: MoveToMinerals or
 * MoveToGas.
 *
 * A gas building still being built, played in StarCraft: Remastered (2026-11-27, a Refinery, an Extractor and an
 * Assimilator; SCVs, Probes and Drones, rallied and right-clicked): the worker follows the building, and once within
 * 96 pixels of it the game ends the order and the worker stands (Guard, then PlayerGuard). An Assimilator's build time
 * reaches 0 while it is still warping in (IncompleteWarping), and a worker sent to gather then gives up.
 *
 * A worker right-clicked from beside the building, measured in the lifted 1.16.1 game (2026-12-01) after a play in
 * Remastered the same day in which the Probe that had placed an Assimilator never started: within 96 pixels the game
 * ends Follow the first time it runs the order, and when the worker's order timer is 0 or 1 at the click that is
 * within one frame, between two looks of the program. The program then reads PlayerGuard, Guard, PlayerGuard and no
 * Follow. The Probe that had just placed an Assimilator missed on 15 of 46 click frames, an SCV 5 pixels from a
 * Refinery on 4 of 21, a Drone on 5 of 21, and a Probe 236 pixels away on none. What tells such a worker from one
 * that only stands there is the unit its movement was last aimed at (`moveTarget`): on the look that reads Guard it
 * is the building for a worker sent at it, whether Follow was read or not, and nothing for the worker that placed
 * the building and was not clicked back, for one right-clicked onto the ground beside it and for one stopped (35
 * runs). It is kept until the worker's next command, except that an SCV beside a Refinery is pushed aside by the SCV
 * building it and loses it 3 to 12 looks later, so it says who was sent and the distance still says who is waiting.
 * A worker clicked on the frame it comes to a stand from a walk reads Move, Guard, Guard, PlayerGuard: its Follow ran
 * between the two looks that read Guard, the first with no unit for its movement and the second with the building, so
 * the order is asked again as it becomes PlayerGuard (an SCV walked to a geyser's side and clicked 38 frames after
 * the Refinery appeared, of 16 click frames tried).
 *
 * `moveTarget` played in StarCraft: Remastered (2026-12-02, the gas-wait probe map, nobody in slot 1): it reads there
 * what 1.16.1 reads, the building after a right-click onto it and nothing for the worker that placed it, one walked
 * beside it or one right-clicked onto the ground. The Probe that placed an Assimilator and was right-clicked straight
 * back, a second Probe beside it, three SCVs and three Drones all started when their building finished; none of the
 * workers that were not sent at it did.
 *
 * It is one program for the whole map, with no owner, so it runs whichever players are in the game.
 */
import { program, on, nextFrame, sleep, frames, isHuman, allUnits, unitsOf, units, orders, setMemory, centerLocation, reserveLocation, createUnit, CurrentPlayer, AllPlayers, P1, P2, P3, P4, P5, P6, P7, P8, type Order, type Unit, type UnitType } from "trigscript";

function ownerIsHuman(worker: Unit): boolean {
  const owner = worker.owner;
  if (owner == P1) {
    return isHuman(P1);
  }
  if (owner == P2) {
    return isHuman(P2);
  }
  if (owner == P3) {
    return isHuman(P3);
  }
  if (owner == P4) {
    return isHuman(P4);
  }
  if (owner == P5) {
    return isHuman(P5);
  }
  if (owner == P6) {
    return isHuman(P6);
  }
  if (owner == P7) {
    return isHuman(P7);
  }
  if (owner == P8) {
    return isHuman(P8);
  }
  return false;
}

function isWorker(unit: Unit): boolean {
  return unit.type == units.TerranSCV || unit.type == units.ProtossProbe || unit.type == units.ZergDrone;
}

function isGasBuilding(unit: Unit): boolean {
  return unit.type == units.TerranRefinery || unit.type == units.ProtossAssimilator || unit.type == units.ZergExtractor;
}

// A Protoss building's build time reaches 0 while it is still warping in, and a worker sent to it then gives up.
function isFinished(building: Unit): boolean {
  return building.buildTime == 0 && building.orderId != orders.IncompleteWarping;
}

function isUnfinishedGasBuildingOf(worker: Unit, gasBuilding: Unit): boolean {
  return isGasBuilding(gasBuilding) && gasBuilding.owner == worker.owner && !isFinished(gasBuilding);
}

// How far from the building a worker that stands is still taken to be waiting for it. The game ends Follow within 96
// pixels of a building; the rest is room for the workers beside it to push it about.
const WAITING_REACH = 128;

// A worker that reaches the building it follows stands: Follow, then Guard, then PlayerGuard. One the player stops on
// the way stands too, with nothing else to tell the two apart, so a worker standing farther off is not waiting. (The
// unit its movement was aimed at does not serve here: a worker pushed aside while it waits loses it.)
function isWaitingAt(worker: Unit, gasBuilding: Unit): boolean {
  const order = worker.orderId;
  if (order == orders.Follow) {
    return worker.orderTarget == gasBuilding;
  }
  if (order == orders.Guard || order == orders.PlayerGuard) {
    return worker.distanceTo(gasBuilding) <= WAITING_REACH;
  }
  return false;
}

// The unit a worker was sent at, read as its order changes. On its way it follows that unit. Sent from beside the
// unit, its Follow ends before the program looks, and the first order read is Guard: the order's target is gone by
// then, and the unit its movement was aimed at is still there. Sent on the very frame it comes to a stand, it reads
// Guard before the click and Guard after it, which is no change of order, and PlayerGuard is the first change heard.
function unitSentAt(worker: Unit, order: Order): Unit | null {
  if (order == orders.Follow) {
    return worker.orderTarget;
  }
  if (order == orders.Guard || order == orders.PlayerGuard) {
    return worker.moveTarget;
  }
  return null;
}

function gatherFromRally(worker: Unit) {
  if (!ownerIsHuman(worker)) {
    return;
  }

  if (worker.orderId == orders.Follow) {
    const gasBuilding = worker.orderTarget;
    if (gasBuilding) {
      const isOwnFinishedGasBuilding = isGasBuilding(gasBuilding) && gasBuilding.owner == worker.owner && isFinished(gasBuilding);
      if (isOwnFinishedGasBuilding) {
        worker.gather(gasBuilding);
      }
    }
    return;
  }

  if (worker.orderId != orders.Move || worker.hasTarget) {
    return;
  }

  const x = worker.orderTargetX;
  const y = worker.orderTargetY;

  for (const patch of allUnits({ type: units.MineralFieldType1 })) {
    if (patch.x == x && patch.y == y) {
      worker.gather(patch);
      return;
    }
  }
  for (const patch of allUnits({ type: units.MineralFieldType2 })) {
    if (patch.x == x && patch.y == y) {
      worker.gather(patch);
      return;
    }
  }
  for (const patch of allUnits({ type: units.MineralFieldType3 })) {
    if (patch.x == x && patch.y == y) {
      worker.gather(patch);
      return;
    }
  }
}

let programBuilt = false;

/**
 * Turn auto-mining on for the whole game: every human player's new SCV, Probe or Drone rallied to a mineral patch or
 * the player's own finished gas building starts gathering from it, and one sent to the player's own gas building still
 * being built starts when it finishes. Called at the top of a script: it makes a program,
 * and programs are made when the map is built, so a call inside a program is an error. A call after the first adds
 * nothing.
 */
export function autoMining() {
  if (programBuilt) {
    return;
  }
  programBuilt = true;

  program(async () => {
    const waitingWorkers: Unit[] = [];
    const awaitedGasBuildings: Unit[] = [];

    on.order((unit, currentOrder, previousOrder) => {
      const isSentOrStands = currentOrder == orders.Follow || currentOrder == orders.Guard || currentOrder == orders.PlayerGuard;
      if (isSentOrStands && isWorker(unit)) {
        const sentAt = unitSentAt(unit, currentOrder);
        if (sentAt) {
          if (isUnfinishedGasBuildingOf(unit, sentAt) && ownerIsHuman(unit)) {
            // A worker heard in Follow is heard again as it comes to a stand, in Guard and then in PlayerGuard: one
            // entry for a worker and a building.
            let isListed = false;
            for (let i = 0; i < waitingWorkers.length; i++) {
              if (waitingWorkers[i] == unit && awaitedGasBuildings[i] == sentAt) {
                isListed = true;
              }
            }
            if (!isListed) {
              waitingWorkers.push(unit);
              awaitedGasBuildings.push(sentAt);
            }
          }
        }
      }

      if (unit.type == units.ZergDrone) {
        if (previousOrder == orders.ZergBirth) {
          gatherFromRally(unit);
        }
      } else if (previousOrder == orders.Nothing) {
        const isScvOrProbe = unit.type == units.TerranSCV || unit.type == units.ProtossProbe;
        if (isScvOrProbe) {
          gatherFromRally(unit);
        }
      }
    });

    while (true) {
      for (let i = waitingWorkers.length - 1; i >= 0; i--) {
        const worker = waitingWorkers[i];
        const gasBuilding = awaitedGasBuildings[i];

        // A kept unit that has died reads as nothing, whatever took its place since: a worker with no order is not
        // waiting, and a building of no type is not a gas building. Either ends the wait.
        if (isWaitingAt(worker, gasBuilding) && isGasBuilding(gasBuilding)) {
          if (!isFinished(gasBuilding)) {
            continue;
          }
          worker.gather(gasBuilding);
        }

        waitingWorkers.splice(i, 1);
        awaitedGasBuildings.splice(i, 1);
      }
      await nextFrame();
    }
  });
}

const MARKER_SPOT = reserveLocation("workers: where an idle worker's marker is drawn");

function isIdle(worker: Unit): boolean {
  return (worker.orderId == orders.PlayerGuard || worker.orderId == orders.Guard) && !worker.inTransport;
}

// A Scanner Sweep's iscript makes sprite 380 the moment it is created. For the length of a pass, sprite 380 shows an
// Optical Flare Hit image (976 Small, 977 Medium, 978 Large), and those run iscript 250 (`playfram 0; wait 2; end`), so
// each marker is gone 2 frames later. The pulse steps Small, Medium, Large, Medium.
function patchScannerSparkToMarker(pulseStep: number) {
  // sprites.dat image of sprite 380 (low half; sprite 381's stock image in the high half).
  if (pulseStep == 0) {
    setMemory(0x666458, "set", 0x2E603D0);
  } else if (pulseStep == 2) {
    setMemory(0x666458, "set", 0x2E603D2);
  } else {
    setMemory(0x666458, "set", 0x2E603D1);
  }
  // images.dat iscript of images 976, 977 and 978.
  setMemory(0x66FB88, "set", 250);
  setMemory(0x66FB8C, "set", 250);
  setMemory(0x66FB90, "set", 250);
  // units.dat sight range of the Scanner Sweep (unit 33, second byte) set to 0, so a marker reveals nothing.
  setMemory(0x663258, "set", 0x4090007);
}

function restoreScannerSpark() {
  setMemory(0x666458, "set", 0x2E60222);
  setMemory(0x66FB88, "set", 391);
  setMemory(0x66FB8C, "set", 391);
  setMemory(0x66FB90, "set", 391);
  setMemory(0x663258, "set", 0x4090A07);
}

function markIdle(workerType: UnitType, isPatched: boolean, pulseStep: number): boolean {
  for (const worker of unitsOf(CurrentPlayer, { type: workerType })) {
    if (!isIdle(worker)) {
      continue;
    }
    if (!isPatched) {
      patchScannerSparkToMarker(pulseStep);
      isPatched = true;
    }
    const markerX = worker.x;
    const markerY = worker.y - 24;
    centerLocation(MARKER_SPOT, markerX, markerY);
    createUnit(CurrentPlayer, units.ScannerSweep, 1, MARKER_SPOT);
    // Remove Unit At Location never finds a Scanner Sweep, and Remove Unit would take the player's real scans too.
    for (const scanner of unitsOf(CurrentPlayer, { type: units.ScannerSweep })) {
      if (scanner.x == markerX && scanner.y == markerY) {
        scanner.remove();
      }
    }
  }
  return isPatched;
}

let markerProgramBuilt = false;

/**
 * SINGLE-PLAYER ONLY: every player who can see a worker sees its marker, not only the worker's owner.
 *
 * Mark every human player's idle SCV, Probe and Drone (no order: standing, stopped or done with its work) with a
 * pulsing Optical Flare above it, for the whole game. Called at the top of a script: it makes a program, and programs are made when
 * the map is built, so a call inside a program is an error. A call after the first adds nothing.
 */
export function markIdleWorkers() {
  if (markerProgramBuilt) {
    return;
  }
  markerProgramBuilt = true;

  program(async () => {
    if (!isHuman(CurrentPlayer)) {
      return;
    }

    // Create Unit makes nothing of a type whose units.dat StarEdit availability lacks bit 2; the Scanner Sweep's has
    // none. The low half is unit 32's stock flags.
    setMemory(0x661558, "set", 0x201CF);

    let pulseStep = 0;
    while (true) {
      let isPatched = markIdle(units.TerranSCV, false, pulseStep);
      isPatched = markIdle(units.ProtossProbe, isPatched, pulseStep);
      isPatched = markIdle(units.ZergDrone, isPatched, pulseStep);
      if (isPatched) {
        restoreScannerSpark();
      }
      pulseStep = (pulseStep + 1) % 4;
      await sleep(frames(2));
    }
  }, { owner: AllPlayers });
}
