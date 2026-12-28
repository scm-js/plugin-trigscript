// ledger: step 11, takes
// Damage whose kill is a player's, one known or in a variable: `u.damage(3, { by: P1 })`.
program(() => {
  let who: Player = P1;
  if (countUnits(P2, units.TerranMarine) > 0) who = P2;
  for (const u of unitsOf(P8)) {
    u.damage(3, { by: P1 });
    u.damage(3, { by: who });
  }
});
