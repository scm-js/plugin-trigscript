// ledger: step 7, takes
// `for…of` over `entries()` of a list the script has, each turn taken apart, and the loop left early.
const TOWERS = [{ name: "Bunker", cost: 100 }, { name: "Turret", cost: 75 }, { name: "Tank", cost: 150 }];
program(() => {
  for (const [i, { name, cost }] of TOWERS.entries()) {
    if (cost > 140) break;
    print(`${i} ${name} ${cost}`);
  }
});
