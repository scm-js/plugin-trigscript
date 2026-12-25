// ledger: step 10, takes
// The unit a unit was last sent toward by an order at a unit, or none: `u.moveTarget`.
program(() => {
  const u = first({ owner: P1 });
  if (u) {
    const sentAt = u.moveTarget;
    if (sentAt) print(`sent at a unit of type ${sentAt.type}`);
  }
});
