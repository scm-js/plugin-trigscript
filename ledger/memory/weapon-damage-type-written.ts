// ledger: step 6, takes
// A weapon's damage type by its word, and one of two by what the game holds.
program(() => {
  stats(weapons.GaussRifle).damageType = "explosive";
  stats(weapons.C10CanisterRifle).damageType = minerals(P1) > 50 ? "concussive" : "ignoreArmor";
});
