// ledger: step 7, takes
// A player the program holds against `CurrentPlayer`, in a program for several players: true in the run of that player.
program(() => {
  let p: Player = P2;
  if (p === CurrentPlayer) print(`${name(CurrentPlayer)} is next`);
}, { owner: [P1, P2] });
