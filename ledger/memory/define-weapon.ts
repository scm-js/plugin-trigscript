// ledger: step 6, takes
// A weapon of the map's own, a copy of one of the game's with some of its numbers changed: `defineWeapon({ from, … })`.
const heavy = defineWeapon({ from: weapons.STSPhotonCannon, damage: 5, cooldown: 30, splash: [30, 60, 90] });
program(() => {
  stats(units.ProtossPhotonCannon).groundWeapon = heavy;
});
