// TrigScript 4, step 1: what is worked out once and in its order — a unit written and given, a power, a row and its
// column, a loop's test that asks the game — and functions of the script's handed over by their names.
//   npx tsx scripts/test-game.mts probes/game-once.ts "fixtures/maps/(4)Crescent Moon.scx"
import { test, expect, program, sleep, frames, createUnit, first, unitsOf, units, setResources, minerals, setDeaths, deaths, random, start, P1, P2, P3, P4, type Player, type Location, type Unit } from "trigscript";
const H = 1 as Location, O = units.ZergOverlord, W = units.TerranWraith, GHOST = units.TerranGhost;

program(async () => {
  await sleep(frames(3)); createUnit(P1, W, 1, H); createUnit(P2, W, 1, H); await sleep(frames(2));
  const less = (createUnit(P3, O, 1, H)!.hp -= 30), more = createUnit(P3, O, 1, H)!.hp++;
  let v = first({ owner: P1, type: W });
  const swap = (n: number) => { v = first({ owner: P2, type: W }); return n; };
  if (v) v.hp = swap(5);
  const one = first({ owner: P1, type: W })?.hp ?? 0, two = first({ owner: P2, type: W })?.hp ?? 0;
  let k = 3; const g = (n: number) => { k += n; return k; };
  const square = k * 1000 + g(1) ** 2; k = 3; let n = 0; if (k < 0 && g(1) ** 2 > 3) n = 1; n = k;
  let i = 0; const t = [[i, 1], [3, 4]]; const nx = () => { i++; return i; };
  const cell = t[i][nx()]; i = 0; const next = t[nx()][i];
  await sleep(frames(300));
}, { name: "order" });
test("a unit, a power and a cell, once and in order", (sim) => {
  sim.frames(14); const p = sim.program("order");
  expect([p.less, p.more, sim.count(P3, O), p.one, p.two, p.square, p.n, p.cell, p.next].join()).toBe("170,200,2,5,120,3016,3,1,4");
});

program(async () => {
  let t = 0, spent = 0, turned = 0, hurt = 0, drew = 0, dead = 0, last = 0; await sleep(frames(3)); setResources(P4, "set", 350, "ore");
  while (minerals(P4) >= 100 && t < 50) { setResources(P4, "subtract", 100, "ore"); t++; } spent = t;
  t = 0; setResources(P4, "set", 350, "ore"); while (t < 50 && minerals(P4) >= 100) { setResources(P4, "subtract", 100, "ore"); t++; } turned = t;
  t = 0; const u = createUnit(P4, O, 1, H); if (u) { u.hp = 30; while (u.hp > 5 && t < 40) { u.hp -= 5; t++; } } hurt = t;
  t = 0; while (random() && t < 200) t++; drew = t < 200 ? 1 : 0;
  setDeaths(P4, GHOST, "set", 5); t = 0; while (deaths(P4, GHOST) > 0 && t < 50) { setDeaths(P4, GHOST, "subtract", 1); t++; } dead = t;
  t = 0; setResources(P4, "set", 250, "ore"); do { setResources(P4, "subtract", 50, "ore"); t++; } while (minerals(P4) >= 100 && t < 50); last = t;
  await sleep(frames(300));
}, { name: "asks" });
test("a loop's test asks the game every turn", (sim) => { sim.frames(14); const p = sim.program("asks"); expect([p.spent, p.turned, p.hurt, p.drew, p.dead, p.last].join()).toBe("3,3,5,1,5,4"); });

function pay(n: number) { return setResources(P1, "add", n, "ore"); }
const big = (n: number) => n > minerals(P1) - 13;
const times = (n: number) => n * minerals(P1);
const sum = (a: number, b: number) => a + b * minerals(P1);
const make = (p: Player) => createUnit(p, units.TerranValkyrie, 1, H);
const room = (p: Player) => createUnit(p, units.TerranValkyrie, 1, H) !== null;
const kept = (p: Player) => { const u = createUnit(p, units.TerranValkyrie, 1, H); return u; };
program(async () => {
  await sleep(frames(3)); setResources(P1, "set", 0, "ore"); [6, 7].forEach(pay); await sleep(frames(2));
  const xs = [1, 2, 3], some = xs.filter(big).length, all = xs.map(times).join(","), total = xs.reduce(sum, 1);
  [P1, P2].forEach(make); const ready = [P1, P2].filter(room).length; kept(P1);
  await sleep(frames(300));
}, { name: "names" });
test("functions handed over by name", (sim) => { sim.frames(14); const p = sim.program("names"); expect([p.some, p.all, p.total, p.ready, sim.count(P1, units.TerranValkyrie), sim.count(P2, units.TerranValkyrie)].join()).toBe("3,13,26,39,79,2,3,2"); });

const ITEMS: { name: string; cost: number; tax: number; tag?: string; sale?: boolean; spots: number[] }[] = [{ name: "Sword", cost: 5, tax: 50, sale: true, spots: [1, 2, 3] }, { name: "Shield", cost: 7, tax: 70, spots: [4] }, { name: "Bow", cost: 9, tax: 90, sale: false, spots: [5, 6] }];
const bill = (it: { cost: number; tax: number }) => it.cost + it.tax;
class Hero { constructor(public it: { cost: number }) {} }
program(async () => {
  let j = 0, tags = "", sales = 0, unset = 0, walked = 0, mixed = 0; await sleep(frames(3));
  const one = bill(ITEMS[j++]), copy = { ...ITEMS[j++] }, both = copy.cost + copy.tax, steps = j;
  j = 0; for (const s of ITEMS[j++].spots) walked = walked * 10 + s; const row = ITEMS[j++].spots, long = row.length + j * 10;
  j = 0; const h = new Hero(ITEMS[j]); j = 1; const worth = h.it.cost;
  for (let k = 0; k < 40; k++) { const it = ITEMS[random(3)]; if (it.cost * 10 !== it.tax) mixed++; if (bill(ITEMS[random(3)]) % 11 !== 0) mixed++; }
  let low = 5; const cheap = ITEMS.find((x) => x.cost < low); let none = 0; if (cheap) none = 1;
  let zero = 0, later = 0;
  for (let i = zero; i < 3; i++) {
    tags += ITEMS[i].tag ?? "-"; if (ITEMS[i].sale ?? true) sales = sales * 10 + i + 1; const sale = ITEMS[i].sale; if (sale === undefined) unset = unset * 10 + i + 1;
    const it = ITEMS[i]; start(async () => { await sleep(frames(1 + i)); for (const s of it.spots) later = later * 10 + s; });
  }
  await sleep(frames(300));
}, { name: "rows" });
test("a row of a table, one row whatever its place does", (sim) => {
  sim.frames(20); const p = sim.program("rows");
  expect([p.one, p.both, p.steps, p.walked, p.long, p.worth, p.mixed, p.none, p.tags, p.sales, p.unset, p.later].join()).toBe("55,77,2,123,21,5,0,0,---,12,2,123456");
});
