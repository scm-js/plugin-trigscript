// ledger: step 11, takes
// The hits of one player on units of a type: `on.attacked({ owner: P8, type, by: P1 }, (u, amount) => …)`.
program(async () => {
  let dealt = 0;
  on.attacked({ owner: P8, type: units.ZergUltralisk, by: P1 }, (u, amount) => {
    dealt += amount;
    if (u.hp == 0) print(`${dealt}`);
  });
});
