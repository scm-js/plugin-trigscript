// ledger: step 11, takes
// What an Egg will hatch, read: `u.morphingInto`. Remastered, 2026-11-29: an Egg read on its on.morphed frame gave Drone, Overlord and Zergling; a Drone and a Hatchery gave units.None.
program(async () => {
  on.morphed(units.ZergEgg, (egg) => {
    if (egg.morphingInto == units.ZergOverlord) print("an Overlord");
  });
});
