/**
 * `memory.u8`, `u16` and `u32` at addresses worked out in the game (B7), played by itself in Remastered: every line says
 * what it got, what it should be, and ok or WRONG. Everything written is put back, but the Marine's price.
 */
let wrong = shared(0);
const check = (what: string, got: number, want: number) => {
  if (got == want) print(`${what}: ${got} ok`);
  else { wrong++; print(`${what}: ${got} WRONG, should be ${want}`); }
};
program(async () => {
  await sleep(seconds(3));
  // Bytes, words and dwords of one place, through an address in a variable.
  let base = 0x657000, i = 0;
  const old = memory.u32[0x657000], old2 = memory.u32[0x657004];
  while (i < 8) { memory.u8[base + i] = 17 * i; i++; }
  i = 3;
  const byte = memory.u8[base + i], dword = memory.u32[base], word = memory.u16[base + 6];
  memory.u16[base + 2] = 0x1ffff; memory.u16[base + 4] += 1;
  const kept = i32(memory.u32[base]), added = memory.u16[0x657004];
  memory.u32[base] = old; memory.u32[base + 4] = old2;
  check("1 a byte", byte, 51); check("2 a dword", dword, 857870592); check("3 a word", word, 30566);
  check("4 a word written", kept, -61184); check("5 a word added to", added, 21829);
  await sleep(seconds(3));
  // A cell stats() has a word for, both ways.
  let m = 0;
  check("6 a Marine's price read", memory.u16[0x663888 + 2 * m], stats(units.TerranMarine).minerals);
  memory.u16[0x663888 + 2 * m] = 75;
  check("7 a Marine's price written", stats(units.TerranMarine).minerals, 75);
  // Twenty dwords of the deaths table, among them the ones a trigger names groups of players by.
  i = 10; while (i < 30) { memory.u32[0x58a364 + 4 * i] = i; i++; }
  const ghosts = deaths(P2, units.TerranGhost), far = memory.u32[0x58a364 + 4 * (i - 4)];
  i = 10; while (i < 30) { memory.u32[0x58a364 + 4 * i] = 0; i++; }
  check("8 deaths", ghosts, 13); check("9 deaths further on", far, 26);
  // A pointer of the game's: the first unit's record.
  const first = memory.u32[0x628430];
  if (first != 0) check("10 the first unit's type below 228", memory.u16[first + 0x64] < 228 ? 1 : 0, 1);
  else { wrong++; print("10 WRONG: no first unit"); }
  await sleep(seconds(2));
  if (wrong == 0) print("Done: all ten ok"); else print(`Done: ${wrong} WRONG`);
});
