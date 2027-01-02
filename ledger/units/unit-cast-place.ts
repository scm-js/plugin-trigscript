// ledger: step 10, takes
// A spell cast at a place: a point in pixels, worked out in the game, and the middle of a location.
program(() => {
  const templar = first({ owner: P1, type: units.ProtossHighTemplar }), foe = first({ owner: P2 });
  if (templar && foe) templar.cast(techs.PsionicStorm, foe.x + 32, foe.y);
  for (const arbiter of unitsOf(P1, { type: units.ProtossArbiter })) arbiter.cast(techs.Recall, 1 as Location);
});
