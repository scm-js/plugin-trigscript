// ledger: step 6, takes
// A percentage of the damage table, read: `damageTable.explosive.medium`.
program(() => {
  if (damageTable.explosive.medium < 100) damageTable.explosive.medium += 10;
});
