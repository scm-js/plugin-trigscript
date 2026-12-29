// ledger: step 11, takes
// A handler that waits, a task for each hit, the player a value of the game: `on.attacked(async (u, amount, by) => …, { max: 8 })`.
program(async () => {
  on.attacked({ owner: P8 }, async (u, amount, by) => {
    await sleep(seconds(1));
    u.damage(amount, { by });
  }, { max: 8 });
});
