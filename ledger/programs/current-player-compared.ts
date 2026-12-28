// ledger: step 7, takes
// A player the program holds against `CurrentPlayer`, and `CurrentPlayer` as a number, in a program for several players.
program(() => {
  let p: Player = P2;
  if (p === CurrentPlayer) print(`player ${CurrentPlayer + 1}`);
}, { owner: [P1, P2] });
