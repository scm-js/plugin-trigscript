// ledger: step 7, takes
// `lives[CurrentPlayer]` of a list every program shares, read and written: the cell of the player the program runs for.
let lives = shared([3, 3]);
program(() => {
  lives[CurrentPlayer] -= 1;
  print(`${lives[CurrentPlayer]}`);
}, { owner: [P1, P2] });
