// ledger: step 11, takes
// Every hit on a unit, with what it took and the player: `on.attacked((u, amount, by) => …)`.
program(async () => {
  on.attacked((u, amount, by) => {
    if (by == P1) print(`${amount} points`);
  });
});
