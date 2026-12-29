// ledger: step 11, takes
// A kill that is a player's: `u.kill({ by: P1 })`.
program(() => {
  for (const u of unitsOf(P8, { type: units.ZergZergling })) u.kill({ by: P1 });
});
