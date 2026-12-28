// ledger: step 6, takes
// What a weapon's hit does: `stats(w).effect = "splash"`, with the radii it reaches.
program(() => {
  stats(weapons.GaussRifle).effect = "splash";
  stats(weapons.GaussRifle).splash = [10, 20, 30];
});
