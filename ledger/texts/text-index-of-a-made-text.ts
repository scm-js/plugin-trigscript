// ledger: step 8, takes
// A text made while the game runs looked for in one known when the map is built, and in one of a few: a character's
// place in an alphabet, `"0123456789".indexOf(s[i])`, `includes`, `startsWith` and `endsWith`.
program(() => {
  let n = 0;
  while (n < 12) n += 5;
  const s = `${n}xy`;
  let sum = 0;
  for (const ch of s) sum = sum * 10 + "0123456789".indexOf(ch) + 1;
  const name = n > 10 ? "sixty" : "forty";
  print(`${sum} ${"0123456789".includes(s[2])} ${name.indexOf(s.slice(2), 1)} ${name.startsWith(s)} ${name.endsWith(s[3])}`);
});
