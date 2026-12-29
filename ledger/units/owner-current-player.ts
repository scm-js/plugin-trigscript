// ledger: step 8, takes
// Whose a unit is held against `CurrentPlayer`: nobody's when there is none, which a plain read of its owner has as Player 1's.
program(() => {
  if (first({ type: units.TerranMarine })?.owner === CurrentPlayer) print("mine");
}, { owner: [P1, P2] });
