// ledger: step 6, takes
// A weapon of the map's own made from what a unit type attacks with, and another made from that one.
const rifle = defineWeapon({ from: units.TerranMarine, damage: 9 });
const long = defineWeapon({ from: rifle, range: 192 });
program(() => {
  stats(units.TerranMarine).groundWeapon = rifle;
  stats(units.TerranGhost).groundWeapon = long;
});
