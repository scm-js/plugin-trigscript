/**
 * The game's orders, one per orders.dat id: what a unit is doing (`u.orderId`) and what `on.order(…)` listens for. The
 * names are the community's, as BWAPI and scm-sim give them; the name tables offer them as identifiers (`orders.Move`).
 */
export const ORDER_NAMES: readonly string[] = [
  "Die", "Stop", "Guard", "PlayerGuard", "TurretGuard", "BunkerGuard", "Move", "ReaverStop", "Attack1", "Attack2", "AttackUnit",
  "AttackFixedRange", "AttackTile", "Hover", "AttackMove", "InfestedCommandCenter", "UnusedNothing", "UnusedPowerup", "TowerGuard",
  "TowerAttack", "VultureMine", "StayInRange", "TurretAttack", "Nothing", "Unused24", "DroneStartBuild", "DroneBuild", "CastInfestation",
  "MoveToInfest", "InfestingCommandCenter", "PlaceBuilding", "PlaceProtossBuilding", "CreateProtossBuilding", "ConstructingBuilding", "Repair",
  "MoveToRepair", "PlaceAddon", "BuildAddon", "Train", "RallyPointUnit", "RallyPointTile", "ZergBirth", "ZergUnitMorph", "ZergBuildingMorph",
  "IncompleteBuilding", "IncompleteMorphing", "BuildNydusExit", "EnterNydusCanal", "IncompleteWarping", "Follow", "Carrier", "ReaverCarrierMove",
  "CarrierStop", "CarrierAttack", "CarrierMoveToAttack", "CarrierIgnore2", "CarrierFight", "CarrierHoldPosition", "Reaver", "ReaverAttack",
  "ReaverMoveToAttack", "ReaverFight", "ReaverHoldPosition", "TrainFighter", "InterceptorAttack", "ScarabAttack", "RechargeShieldsUnit",
  "RechargeShieldsBattery", "ShieldBattery", "InterceptorReturn", "DroneLand", "BuildingLand", "BuildingLiftOff", "DroneLiftOff", "LiftingOff",
  "ResearchTech", "Upgrade", "Larva", "SpawningLarva", "Harvest1", "Harvest2", "MoveToGas", "WaitForGas", "HarvestGas", "ReturnGas",
  "MoveToMinerals", "WaitForMinerals", "MiningMinerals", "Harvest3", "Harvest4", "ReturnMinerals", "Interrupted", "EnterTransport", "PickupIdle",
  "PickupTransport", "PickupBunker", "Pickup4", "PowerupIdle", "Sieging", "Unsieging", "WatchTarget", "InitCreepGrowth", "SpreadCreep",
  "StoppingCreepGrowth", "GuardianAspect", "ArchonWarp", "CompletingArchonSummon", "HoldPosition", "QueenHoldPosition", "Cloak", "Decloak",
  "Unload", "MoveUnload", "FireYamatoGun", "MoveToFireYamatoGun", "CastLockdown", "Burrowing", "Burrowed", "Unburrowing", "CastDarkSwarm",
  "CastParasite", "CastSpawnBroodlings", "CastEMPShockwave", "NukeWait", "NukeTrain", "NukeLaunch", "NukePaint", "NukeUnit",
  "CastNuclearStrike", "NukeTrack", "InitializeArbiter", "CloakNearbyUnits", "PlaceMine", "RightClickAction", "SuicideUnit", "SuicideLocation",
  "SuicideHoldPosition", "CastRecall", "Teleport", "CastScannerSweep", "Scanner", "CastDefensiveMatrix", "CastPsionicStorm", "CastIrradiate",
  "CastPlague", "CastConsume", "CastEnsnare", "CastStasisField", "CastHallucination", "Hallucination2", "ResetCollision", "ResetHarvestCollision",
  "Patrol", "CTFCOPInit", "CTFCOPStarted", "CTFCOP2", "ComputerAI", "AtkMoveEP", "HarassMove", "AIPatrol", "GuardPost", "RescuePassive",
  "Neutral", "ComputerReturn", "InitializePsiProvider", "SelfDestructing", "Critter", "HiddenGun", "OpenDoor", "CloseDoor", "HideTrap",
  "RevealTrap", "EnableDoodad", "DisableDoodad", "WarpIn", "Medic", "MedicHeal", "HealMove", "MedicHoldPosition", "MedicHealToIdle",
  "CastRestoration", "CastDisruptionWeb", "CastMindControl", "DarkArchonMeld", "CastFeedback", "CastOpticalFlare", "CastMaelstrom", "JunkYardDog", "Fatal",
];

/** The orders a unit is given by `u.order(…)` and the Order action: move, patrol, attack (an attack-move). */
export const ORDER_OF_VERB: Readonly<Record<"move" | "patrol" | "attack", number>> = { move: 6, patrol: 152, attack: 14 };

/** The workers `u.gather(…)` sends: SCV, Drone, Probe. */
export const GATHER_WORKERS: readonly number[] = [7, 41, 64];
/** What `u.gather(…)` makes a worker's order, by its target's type, as a right-click on it does: MoveToMinerals for a mineral field, MoveToGas for a gas building. */
export const GATHER_ORDERS: readonly { order: number; targets: readonly number[] }[] = [
  { order: 85, targets: [176, 177, 178] },
  { order: 81, targets: [110, 149, 157] },
];

/**
 * The unit types whose animations have a cast: any of them casts any spell, whoever's it is. A spell waits for that
 * animation to fire it, and a type without one runs other data as its animation: the energy is gone, the unit hangs and
 * its picture is anything (docs/v4-plan.md, "Every spell from a script"). So no other type is ever given a spell's order.
 */
export const CAST_ANIMATION: readonly number[] = [1, 9, 12, 16, 22, 27, 28, 29, 34, 45, 46, 49, 51, 52, 60, 61, 63, 67, 71, 74, 75, 79, 86, 87, 98, 99, 100, 102, 104];

/**
 * What `u.cast()` casts, by technology: the order it gives, the energy it takes in the game as it comes (a map may change
 * it, and what is asked is the game's own table, `stats(tech).energy`), and what it is given. `at`: a unit alone; a place,
 * where a unit is one too and the spell follows it ("place"); a place the game takes no unit for, so a unit's own place
 * is written ("spot"); a place to walk to, which no unit is ("ground"). `casters`: the types that cast it, where they are
 * not `CAST_ANIMATION`. `notSelf`: cast at the caster itself it harms the caster. `walks`: the order ends at once where
 * the caster's player does not see the target and it is far, unless the caster is already on its way there.
 */
export interface CastSpell { tech: number; order: number; energy: number; at: "unit" | "place" | "spot" | "ground"; casters?: readonly number[]; notSelf?: true; walks?: true }
export const CASTS: readonly CastSpell[] = [
  { tech: 1, order: 115, energy: 100, at: "unit" }, // Lockdown
  { tech: 2, order: 122, energy: 100, at: "place" }, // EMP Shockwave
  { tech: 3, order: 132, energy: 0, at: "ground", casters: [2, 19] }, // Spider Mines: a Vulture's
  { tech: 4, order: 139, energy: 50, at: "spot", casters: [...CAST_ANIMATION, 107] }, // Scanner Sweep: a Comsat Station's too
  { tech: 6, order: 141, energy: 100, at: "unit", walks: true }, // Defensive Matrix
  { tech: 7, order: 143, energy: 75, at: "unit" }, // Irradiate
  { tech: 8, order: 113, energy: 150, at: "unit", notSelf: true }, // Yamato Gun
  { tech: 12, order: 27, energy: 0, at: "unit", casters: [45, 49] }, // Infestation: a Queen's
  { tech: 13, order: 121, energy: 150, at: "unit" }, // Spawn Broodlings
  { tech: 14, order: 119, energy: 100, at: "place" }, // Dark Swarm
  { tech: 15, order: 144, energy: 150, at: "place" }, // Plague
  { tech: 16, order: 145, energy: 0, at: "unit", notSelf: true }, // Consume
  { tech: 17, order: 146, energy: 75, at: "place" }, // Ensnare
  { tech: 18, order: 120, energy: 75, at: "unit" }, // Parasite
  { tech: 19, order: 142, energy: 75, at: "place" }, // Psionic Storm
  { tech: 20, order: 148, energy: 100, at: "unit", walks: true }, // Hallucination
  { tech: 21, order: 137, energy: 150, at: "place" }, // Recall
  { tech: 22, order: 147, energy: 100, at: "place" }, // Stasis Field
  { tech: 24, order: 180, energy: 50, at: "unit" }, // Restoration
  { tech: 25, order: 181, energy: 125, at: "place" }, // Disruption Web
  { tech: 27, order: 182, energy: 150, at: "unit", walks: true }, // Mind Control
  { tech: 29, order: 184, energy: 50, at: "unit", notSelf: true, walks: true }, // Feedback
  { tech: 30, order: 185, energy: 75, at: "unit" }, // Optical Flare
  { tech: 31, order: 186, energy: 100, at: "place" }, // Maelstrom
  { tech: 34, order: 176, energy: 1, at: "unit", casters: [34] }, // Healing: a Medic's
];
/** Where the game keeps the energy each technology takes, a word each. */
export const TECH_ENERGY = 0x656380;
/** Spider Mines (`CastSpell.at` "ground"): the types that lay them count theirs, and the edge of the map nearer than this takes none. */
export const MINE_EDGE = 32;
/** The orders of the spells an animation fires: paid as the order's state becomes 2. First and last of each run of them. */
export const ANIMATED_CASTS: readonly (readonly [number, number])[] = [[113, 113], [115, 115], [119, 122], [142, 147], [180, 181], [185, 186]];
/** Recall, paid as its state becomes 1: the units come 22 frames later. */
export const RECALL_ORDER = 137;
/**
 * The orders of a caster the game lets no order interrupt for the frame they last (status 0x1000), and would then let none interrupt
 * the cast written over them: an Arbiter's as it is made (InitializeArbiter), which a computer's goes back to every second or so, and
 * a Medic's as its heal ends (MedicHealToIdle).
 */
export const HELD_ORDERS: readonly number[] = [130, 179];
/** The order `u.stop()` gives, as the Stop button does. */
export const STOP_ORDER = 1;

/** How a cast of a technology is written, for a message: each of its forms. `u`: what the caster is called, `tech`: how the technology is written. */
export const castForms = (at: CastSpell["at"] | undefined, tech: string, u = "u"): string =>
  at === "unit" ? `${u}.cast(${tech}, target)` : at === "ground" ? `${u}.cast(${tech}, x, y), or ${u}.cast(${tech}, locations.Here)` : `${u}.cast(${tech}, target), ${u}.cast(${tech}, x, y) or ${u}.cast(${tech}, locations.Here)`;
/** Why `cast()` does not do a technology that is none of `CASTS`, and what to write where there is something. */
export const noSpell = (tech: number, name: string): string =>
  tech === 0 ? "Stim Packs are no spell cast at something: write u.stim = 37, and u.damage(10) for the hit points they take." : `${name} is no spell cast at something: cast() does not do it.`;
