// ledger: step 5, takes
// The action Wait, in a trigger of the script's beside a program: a program itself waits with sleep().
trigger(P1, [always()], [wait(500), displayText("half a second")]);
program(() => {
  print("beside it");
});
