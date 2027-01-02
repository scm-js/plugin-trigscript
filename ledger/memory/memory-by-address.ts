// ledger: step 5, takes
// The game's memory by its address, `memory.u8`, `u16` and `u32`: an address known when the script is built, and one
// the program works out.
program(() => {
  let at = 0x657000;
  memory.u32[0x657000] = 0x01020304;
  memory.u8[at + 1] = memory.u8[at] + 1;
  memory.u16[at + 2] += 5;
  if (memory.u8[0x657003] > 0) print(`${memory.u32[at]}`);
});
