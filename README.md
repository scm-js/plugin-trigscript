# TrigScript

TrigScript is a plugin for [scmJS](https://github.com/scm-js/scm-js), the browser-based
StarCraft: Brood War map editor. It lets you write a map's triggers in TypeScript. The
files are kept inside the map.

A script can make two kinds of things:

| | `trigger()` | `program()` |
| --- | --- | --- |
| What it makes | Ordinary triggers in the map's trigger list | Code that runs inside the game |
| Plays on | Every version of StarCraft | StarCraft: Remastered only |

Each `trigger()` call records one trigger. The code around the calls runs when the script
is applied, so loops, helpers, arrays and classes can write many triggers at once.

Code inside `program(() => { … })` runs in the game. It has variables, arrays, text,
functions, classes, loops, `sleep` and `await`. TrigScript builds programs into the map
when you save. That takes a second or two for most scripts and needs nothing else installed.

The code is checked as you type against the open map. `locations.`, `units.`, `switches.`
and `players.` complete to what the map has, and a location passed where a unit type
belongs is a type error.

## Documentation

The guides are on the scmJS documentation site:

| Guide | What is in it |
| --- | --- |
| [TrigScript](https://docs.scmjs.dev/trigscript/) | A quick start, triggers and programs, examples, Simulate and tests, the workspace, troubleshooting |
| [TrigScript language](https://docs.scmjs.dev/trigscript-language/) | Everything a program can use, and where it differs from TypeScript |
| [TrigScript library](https://docs.scmjs.dev/trigscript-library/) | The standard library's modules, and libraries from other plugins |
| [Coming from eudplib](https://docs.scmjs.dev/trigscript/coming-from-eudplib/) | eudplib and epScript ideas mapped to TrigScript, for map makers who use euddraft |

Their sources are `docs/trigscript.md`, `docs/trigscript-language.md` and
`docs/trigscript-library.md` in [scm-js/scm-js](https://github.com/scm-js/scm-js). Changes
to the guides go there. The editor's tests compile every example in them against the
TrigScript version the editor ships.

## Install

TrigScript ships with scmJS and is on from the start. **Triggers ▸ TrigScript…** is there
as soon as a map is open. To turn it off, use **Plugins ▸ Manage Plugins…**.

To run a different version or a fork, paste the repository's address into **Plugins ▸
Manage Plugins…** and press **Add**:

```
https://github.com/scm-js/plugin-trigscript
```

To pin a version, add a tag: `github:scm-js/plugin-trigscript@v4.9.0`.

The first time the TrigScript window opens, it downloads the code editor (Monaco),
TypeScript and the standard library's declarations from jsDelivr. So it needs an internet
connection once. The browser caches them, and the desktop app uses that cache when it is
offline.

## Getting started

**Triggers ▸ TrigScript…** opens the map's script in a window laid out like VS Code, with
the same keys. **Triggers ▸ TrigScript beside the map** opens it in a panel over the map
instead. The script starts in `main.ts`.

This trigger makes Player 1 win when a unit reaches a location named `Beacon`:

```ts
trigger(P1, [
  bring(P1, units.AnyUnit, locations.Beacon, ">=", 1),
], [
  displayText("You found the beacon."),
  victory(),
]);
```

The buttons right of the tabs run the script:

| Button | Key | What it does |
| --- | --- | --- |
| **Apply** | Ctrl+Shift+B | Puts the script's triggers into the map's trigger list, without saving |
| **Play** | F5 | Applies the script, builds the map as Save would, and starts it with Test Map |
| **Simulate** | Ctrl+F5 | Runs the script for 20 seconds of game time in a simulator built into the editor |

The panel under the code (Ctrl+J) has **Problems**, **Output**, **Simulate**, **Test
Results** and **Settings**. F1 opens the command palette.

Edits are saved into the map as you type, and Ctrl+S saves the map from the TrigScript
window too. The [workspace guide](https://docs.scmjs.dev/trigscript/the-workspace/) describes
the window in full.

### Saving

Saving the map applies the script. So do **Tools ▸ Test Map** and any export:

1. The script runs.
2. Its `trigger()` records go into the trigger list as one block. The block replaces the
   one from the last apply, or is added at the end the first time.
3. Its programs are built into the file being written.

The map you keep editing does not hold the build's output. If the script has an error, the
map is still saved with the triggers from the last script that compiled, and a notice
names the file and line.

The Trigger Editor shows the script's triggers with a `script` badge and does not let you
edit them. If one is edited some other way, the block becomes *stale*, and saving stops
applying the script until you choose **Apply** or **Append instead**. **Import the Map's
Triggers** (under **…**) turns the map's hand-made triggers into script. See [Triggers
edited by hand](https://docs.scmjs.dev/trigscript/the-workspace/#triggers-edited-by-hand).

If a script uses something TrigScript cannot build yet, Problems shows an error on that line
that says what to write instead, and the script's tests do not run until it is changed. If you
save anyway, the map is saved without its programs, and a notice says so.

The script's files live in the map archive under `trigscript\` (`trigscript\main.ts`,
`trigscript\build.json` and so on), so they travel with the `.scx`. The Save dialog lists
them with a tick each, so a copy for release can leave the source out.

### Simulate and tests

**Simulate** runs the script for 480 frames, which is 20 seconds at Fastest. It lists each
action with its frame and source line, and each program variable's final value. It also
lists the mistakes the game ignores, such as a read past the end of an array.

The simulator starts from the map's placed units, locations and players. Nothing in it
walks, fights or is built over time, so no unit dies unless the script or a test kills it.

A script can carry its own tests. They use [Vitest](https://vitest.dev)'s names, imported
from `"trigscript"`, and run in the simulator after every change that compiles. They never
run in the game and add nothing to the map. Put them in a file whose name ends in
`.test.ts`, or beside the code they test.

```ts
import { test, expect, program, createUnit, killUnitAt, countUnits, print, sleep, frames, P1, P2, units, locations } from "trigscript";

// A Marine on the beacon calls the next wave, each bigger than the last.
program(() => {
  let wave = 0;
  while (true) {
    if (countUnits(P1, units.TerranMarine, locations.Beacon) > 0) {
      wave += 1;
      createUnit(P2, units.ZergZergling, wave * 4, locations.Spawn);
      print(`Wave ${wave}`);
      killUnitAt(P1, units.TerranMarine, "All", locations.Beacon);
    }
    sleep(frames(1));
  }
}, { name: "waves" });

test("the second wave is bigger", (sim) => {
  sim.place(P1, units.TerranMarine, locations.Beacon);
  sim.until(() => sim.program("waves").wave === 1);
  sim.place(P1, units.TerranMarine, locations.Beacon);
  sim.until(() => sim.program("waves").wave === 2);
  expect(sim.count(P2, units.ZergZergling, locations.Spawn)).toBe(12);
  expect(sim).toHavePrinted("Wave 2");
});
```

Each test gets `sim`, a fresh copy of the simulated world:

| `sim.` | |
| --- | --- |
| `place(player, type, at, count?)`, `kill(unit, by?)`, `hit(unit, amount, { by })`, `remove(unit)`, `give(unit, to)`, `move(unit, to)` | Change the world. `place` returns the units it made. |
| `frames(n)`, `seconds(n)`, `until(() => …, most?)`, `frame` | Let time pass. `until` fails the test if `most` frames (2400 by default) pass first. |
| `setResources(player, amount, "ore")` | Give a player so much ore, or `"gas"`. Everybody starts with 0. |
| `press(key)`, `click(button)`, `type(line)`, `moveMouse(x, y)` | Act as a player. A player may be given as the last argument. |
| `count(player, type, at?)`, `units(filter?)`, `resources(player)`, `deaths(player, type)`, `kills(player, type)`, `switch(n)`, `location(n)` | Read the world. |
| `program(name?, player?)` | A program's variables, by their names in the source. |
| `printed(player?)`, `events`, `faults` | What was shown, everything that happened, and what went wrong. |

`expect` has `toBe`, `toEqual`, `not`, `toBeTruthy` / `toBeFalsy`, `toBeNull`,
`toBeDefined` / `toBeUndefined`, the four comparisons, `toContain`, `toHaveLength`,
`toMatch` and `toThrow`. It also has `expect(sim).toHavePrinted(text)` and
`expect(sim).toHaveFaulted(/pattern/)`. A fault the test did not expect fails it.

`random()` is seeded the same for every test; `sim.seed(n)` changes that. On a map with no
player settings, the world has one player, and `test(name, { as: P2 }, (sim) => { … })`
picks which.

With **Settings ▸ Tests ▸ A failing test refuses the build** on, a failing test stops
Save, Test Map and exports from applying the script. The [Testing and
Simulate](https://docs.scmjs.dev/trigscript/testing-and-simulate/) guide has more.

## Upgrading an older script

A script from an older version does what it did, apart from the changes below. They are listed
by the version that made them. A map you have already saved stays as it is until you save it
again.

**4.10.** Most of this turns scripts that quietly did the wrong thing into ones that work, or
into an error that says what to write. Look at Problems after the update.

New: `u.cast()` casts every spell that is cast at something, where it was a Medic's Restoration
alone. It takes a unit, a point in pixels, or a location.

```ts
program(() => {
  const templar = first({ owner: P1, type: units.ProtossHighTemplar }), target = first({ owner: P2 });
  if (templar && target) templar.cast(techs.PsionicStorm, target); // follows the unit
  const vessel = first({ owner: P1, type: units.TerranScienceVessel });
  if (vessel) vessel.cast(techs.EMPShockwave, vessel.x + 64, vessel.y); // at a point
  const arbiter = first({ owner: P1, type: units.ProtossArbiter });
  if (arbiter) arbiter.cast(techs.Recall, locations.Base); // at the middle of a location
});
```

- Nothing need be researched. The spell takes its usual energy, and the caster walks into range. A
  caster without the energy is left at what it was doing. At a target the spell does not take, the
  game drops the cast: nothing is paid, but the caster has lost the order it had, so ask first what
  the target is.
- Any unit that casts a spell of its own in the game casts all of them, heroes too, and so does a
  Dark Templar. Scanner Sweep is also a Comsat Station's, which casts nothing else. Only a Queen infests, only a Medic
  heals, and only a Vulture lays mines, as many as it carries. For any other unit nothing happens.
- A loop may cast every frame. A spell that is paid and not yet fired is left to fire, so each one
  is paid once, and the next follows as soon as there is energy for it. `u.cooldown` holds that one
  back, but not for Defensive Matrix, Hallucination, Mind Control, Feedback, Recall, Scanner Sweep,
  Infestation, Healing and Spider Mines, which do not ask it. Cast those on a condition of your own:
  `if (marine.matrix === 0) vessel.cast(techs.DefensiveMatrix, marine);`.
- A caster held by Stasis Field, Lockdown or Maelstrom stays where it is, and casts when it is free.
  Defensive Matrix, Hallucination, Mind Control and Feedback at a target far out of sight are
  dropped then: cast them again.
- A mine needs free ground. Where a unit, a building or another mine is, the Vulture waits beside
  it until `u.stop()`: lay the next one a little further on.
- A storm hurts your own units too. A Dark Archon takes no cast for about 20 frames after it is
  made. A computer player's caster, with an AI script or without, refuses Stasis Field and Plague at
  a bare place: give it a unit.
- Stim Packs, Siege Mode, Burrowing, the cloaks, Lurker Aspect and the two merges are not cast at
  something, and are an error. For Stim Packs write `u.stim = 37; u.damage(10);`.
- `on.order()` hears a cast as it hears a player's. Simulate gives the order and casts nothing, and
  takes a unit whose energy nobody gave to have enough: run the tests in the game to see the spell.

What works now:

- `lives[CurrentPlayer]` is that player's own cell in every list: also in one that grows
  (`push()`, `lives = […]`) and in one that nothing changes, `START[CurrentPlayer]` with
  `const START = [10, 20]`. In a list of 14 cells or more it used to be cell 13.
- `let turn = shared(P1)` holds a player, so `turn === CurrentPlayer` is true for that player.
- A record with a name stays the same record in a task when the list changes:
  `const boss = foes[1]; start(burn(boss)); foes.shift();`.
- `u.give()` moves the game's own counts with the unit: `countUnits()` and `command()` without a
  location, and the supply. What a transport, a Bunker or a Carrier has inside stays with its old
  player.
- After a `select()`, the units the player selects by hand take his orders, and `local.selected` and
  `local.selectionCount` know them. In Remastered a group used to read as its first unit. In a map
  that reads the players' keys, mouse or typed lines, once the unit that `select()` chose was gone,
  the next mouse click or key took the orders away from whatever the player had selected. Save a
  map that uses `select()` again.
- A `select()` while the player has other units selected by hand no longer ends the game, or loses a
  chosen unit, when one of those dies, is removed or given away, enters a transport or changes its
  type. While they hold the left mouse button down, or a unit of theirs is about to go, the panel
  waits.
  One frame is left in which it can still happen, the one after the `select()`: to a unit lost to
  Irradiate, to burning down, to Mind Control or to an Archon merge, to one that begins to morph, and
  with a click that begins and ends in that frame, with Shift or on the chosen units themselves.
- Known limit, as before: after a `select()` a right click does nothing while none of the units the
  player last selected by hand is alive, or when that was another player's unit. That is so at the
  start of a game, and when a hero they had clicked has died and the script selects the new one. The
  game does not send the order. Its buttons and keys work, such as Move and then a click on the
  ground, and so does a right click once the player has clicked one of their own units.
- A unit that `select()` chose and the player then selected by hand can die in a fight. Before, the
  game could take another unit out of the selection for it, or break.
- After a `select()` the slots at `0x6284B8` hold the chosen units until the end of that frame, and
  then the player's own again, if they had any selected by hand. A script that reads them itself has
  to do so in the frame of the `select()`. In Remastered a slot that held none then reads 0, also
  when the player selects more units later; the panel's copy at `0x597208` has them all.
  `local.selected` and `local.selectionCount` are right at any time.
- `switch` over a value that is missing takes `case undefined` or `case null`, in the map as in
  Simulate. The map no longer takes it for the number 0.
- A list that a `forEach` fills in a loop is filled each time.
- `while (t.running) t.cancel();` ends. It used to freeze the map.
- `who.damage(await n())`, `who.hp = await n()` and the rest reach the unit that `who` was when the
  line began. In the map they reached another one where another task changed `who` during the wait.

Errors now:

- A record handed to a task by its place, `start(burn(foes[1]))`, where the list may change while
  the task runs. Give it a name first: `const boss = foes[1]; start(burn(boss))`. In a loop or a
  function, make the records instances of a class, which a task keeps. The same goes for a record
  that a task takes from the list itself and uses after a wait.
- A change to something made outside the program, between two calls of a function that reads it:
  `show(); heal(HERO); show();`. Both calls showed the same value. Make `HERO` inside the
  program. This also goes for a list of numbers or a `Map` that is handed to a function.
- `const c = t.cur`, used after `t.cur` was given another record: `c` had become the new one. Take a
  copy first, `const c = { ...t.cur }`.
- `t.cur = a`, where `t.cur` or `a` is changed and the other is read after that. The map holds two
  records there, and TypeScript one. Write `t.cur = { ...a }` for a copy, or keep one name.
- `[a, b].sort(…)` and `[a, b].filter(…)` of records with names, where a record is changed through
  one and read through the other. Make the list first, `const all = [{ … }, { … }]`, take
  `const a = all[0]`, and sort or filter `all`.
- A fraction as the `by` of `u.kill()` or `u.damage()`. The kill went to another player.
- `while (true)` without a `sleep()` whose `break` asks only what nothing in the loop changes, such
  as `minerals(P1) > 50`. It froze the game. `while (random(4) !== 2) {}` is allowed now.
- `START[CurrentPlayer]` and `CFG.host === CurrentPlayer` in a `trigger()`. Write a trigger for
  each player: `for (const p of [P1, P2]) trigger(p, …)`.

Marked in the editor, without an error:

- `once()` and `rose()` in a task that is started again, in an `async` handler, or in a loop over a
  generator with more than one `yield`. They do not begin anew there. Use a variable: made in the
  task for once in each task, made outside it for once in all.
- `CurrentPlayer` compared with a count, or used as a key of a `Map<number, …>`. He is 13 there.
- `Math.floor(n * rate)` with a rate like 0.7 in a variable. A program holds such a number a little
  too small or too large, so the result can be one off. Keep the rate in percent:
  `Math.floor(n * percent / 100)`.
- `print("")`, which shows nothing in the game. Write `print(" ")` for an empty line.

A test may need a change: Simulate and `sim.printed()` no longer list an empty text, because the
game shows none.

**4.9.** Most of these are mistakes put right. A script that worked around one may need a
change. Look at Problems first. What used to compile and is an error now is mostly in the list
"Errors now", further down. Most of the changes listed before it give no error.

`CurrentPlayer` in a program:

- `by === CurrentPlayer` and `u.owner === CurrentPlayer` are now true for the player the
  program is running for. They were never true before, so what stood behind such an `if`
  now happens, and what stood behind `!==` no longer does for that player.
- The same goes for a player the script names (`CurrentPlayer === HOST` with
  `const HOST = P1`), for a function that compares players (`isMe(P1)`,
  `isHost(CurrentPlayer)`), and for `CurrentPlayer` kept in a variable, a field or a list.
- `TEAM.includes(CurrentPlayer)`, `BONUS.get(CurrentPlayer)` and `switch (CurrentPlayer)` find
  that player. So does a record by player, `BONUS[CurrentPlayer]` with
  `const BONUS: Record<Player, number> = { [P1]: 5, [P2]: 7 }`. Outside the program the type can
  be left out.
- `lives[CurrentPlayer]`, in a list the program changes, is now that player's own cell. It was
  refused. A list of texts used to give no text there; now it needs a cell for every player the
  program runs for. Since 4.10 that goes for every list, see above.
- An empty queue, a key a `Map` does not have and a place past the end of a list give no player,
  which is never equal to `CurrentPlayer`, even for Player 1. `ORDER[turn] === CurrentPlayer` is
  false once `turn` is past the end.
- In a few places the comparison can still be false for Player 1: a number worked out from a
  player, `(ORDER[i] - 1) as Player`, the keys of a `Map` in a `for…of`, and a list of players
  whose entries the program moves about. The editor marks such a line "false for Player 1" and
  says what to write.
- As a number, `CurrentPlayer` is still 13: `CurrentPlayer + 1` is 14, and the editor says so
  beside the line.

`once()` and `rose()`:

- In an `on.killed()` handler that takes `by`, `once(…)` is now true once, whoever `by` is. It
  used to be true once for each player. `rose()` follows the same rule.
- It is still once for each player where the condition asks about `by`, as in
  `once(score[by] >= 10)`.
- It is also still once for each player where the condition reads the game, with `countUnits()`,
  `deaths()`, `minerals()` or `stats()`, or reads anything of a unit but its hit points,
  shields, type and owner. The editor marks such a line "for each player". For once in the whole
  game, keep a variable outside the handler:
  `if (!done && countUnits(P3, units.AnyUnit) === 0) { done = true; … }`.
- After a call of a function that may stop the handler with an error nobody catches, it is once
  for each player too, and the line is marked. Catch the error, and it is once for all.
- In an `async` handler, `once()` can come again while the task of an earlier event still waits.
  The editor marks it since 4.10.
- Behind `&&` or `||`, as in `wave === 2 && once(t >= 5)`, they are now asked only when the
  first part lets them be. Before, the game could use up the one time while `wave` was still 1,
  and the line never came.
- In a `finally`, they now come once, however the `try` is left. They used to come once for
  each `return`, `break` or error that left it.

Conditions:

- `let there = bring(…)` now keeps the answer it got. It used to be asked again at each use.
  `const there = bring(…)` is still asked where it is used. To keep the answer in a `const`,
  write `const there: boolean = bring(…)`.
- `[a, b].every((c) => c)` over conditions now asks the game. It used to be true always.
- A condition in a text shows `true` or `false`. It used to show `[object Object]`.
- For a parameter that may be left out, `when?: Condition`, ask `when === undefined`. `!when`
  is refused, because it could also mean that the condition does not hold.

Units, keys and entries that are missing:

- `u?.owner == P1` is now false when there is no unit, and so are `u?.type == units.TerranMarine`,
  `u?.hp == 0` and `u?.cloaked === false`. They used to be true.
- `${u?.hp}` of a unit that is not there prints `undefined`, as in JavaScript. It used to print
  0. Write `${u?.hp ?? 0}`.
- `switch (m.get(k))` goes to `case undefined`, or to the default, for a key that was never set.
  It used to take `case 0`.
- A look-up kept in a name can be asked about: with `const x = PRICE[i]`, `x ?? 9` is 9 and
  `x === undefined` is true for an entry the table does not have. A missing number that you do
  not ask about still counts as 0, so `x < 1` is true for it.

Records and lists:

- A name for a record of a list stays with that record when the list changes. After
  `const f = foes[1]; foes.shift();`, `f` is the same foe. It used to be whatever stood at that
  place by then. For the place, write `foes[1]` again.
- A function that takes a record out of a list and gives it back, such as
  `const take = (i: number) => { const f = queue[i]; queue.splice(i, 1); return f; }`, gives
  that record. After two calls, both names used to be one and the same record.
- A second name is the same record, also after the record left its list:

  ```ts
  const foes = [{ id: 1, hp: 5 }, { id: 2, hp: 9 }];
  const boss = foes.find((f) => f.id === 2);
  if (boss) {
    foes.splice(foes.findIndex((f) => f.id === 2), 1);
    const target = boss;
    target.hp = 30;
    print(`${boss.hp}`); // 30
  }
  ```

  A record with a name, `const boss = foes[1]; start(burn(boss))`, is the same record in a task
  too. Where the compiler cannot keep it, that is an error since 4.10. You can always hand the
  task something that tells the record apart, and look it up after each wait:

  ```ts
  program(async () => {
    const foes = [{ id: 1, hp: 5 }, { id: 2, hp: 9 }, { id: 3, hp: 20 }];
    async function burn(id: number) {
      await sleep(seconds(1));
      const f = foes.find((x) => x.id === id);
      if (f) f.hp -= 1;
    }
    start(burn(2));
    foes.shift();
  });
  ```

- `filter()` of records gives the records themselves, and `c ? a : b` one of the two.
  `for (const f of foes.filter((x) => x.hp < 5)) f.hp = 5` now heals the foes in the list. It
  used to change copies. That also holds for `heal(foes.filter(…))`,
  `foes.filter(…).forEach(hurt)`, a list that a function gives, `foes.slice(0, 2)`, `[...foes]`
  and `foes.toSorted(…)`. For a copy, write `{ ...f }`, and `{ ...f, pos: { ...f.pos } }` for a
  record with another one in it.
- After `foes.shift()` or anything else that moves the records, a filtered list made before it
  holds copies. You can still read both lists. Changing a record of the filtered list is then an
  error, and so is changing one in `foes` and reading the filtered list after it.
- A row that is a list or a pair, such as `grid[1]` or the `at` of a record, can be in one place
  only. In TypeScript `const l = [grid[0]]`, `l.push(grid[0])`, `{ at: grid[0] }`,
  `grid[1] = grid[0]` and `grid.filter(…)` hold the row itself. In the map each holds a copy. You
  can read that copy. Changing one of the two and reading the other after it gave the old value,
  and is an error now:
  - If you want a copy, write `[...grid[0]]`.
  - If you want the row itself, keep its place. After
    `const big = grid.map((_, i) => i).filter((i) => grid[i][0] > 2)`, write `grid[big[0]][1]++`.
  - To change some rows of `grid`, go over `grid` itself:
    `for (const r of grid) if (r[0] > 2) r[1]++`.

  Changing a row where it is works as before: `grid[y][x]++`, `const r = grid[y]; r[1]++`, and a
  function that is handed `grid[y]`. Of a list made outside the program, `const row = GRID[0]` is
  a copy too.
- The compiler can refuse such a script although nothing is wrong with it. It goes by the name of
  a field: with `{ stats: [1, 1], weapon: SHOP[0].stats }` in a list, a change of `stats` counts as
  one of the `stats` in `SHOP` too. Write `weapon: [...SHOP[0].stats]`.
- `const r = grid[0]` is the first place of `grid`. If another row may be there by now, after
  `grid.sort(…)`, `grid.pop()` or `grid[i] = …`, using `r` is an error. To read the row that was
  there, take a copy first: `const r = [...grid[0]]`. To change the row, write its place again:
  `grid[0][1]++`.
- What a function does to the records of your list is now done each time the program comes to it.
  Under an `if` or in a loop it could be done once, when the map was built. Examples are
  `heal(best(foes), 1)` inside another function, `each(foes, (f) => hurt(f, 1))`, `hurt(a, 1)`
  after `const [a] = foes` or `const { hero } = setup()`, and a function that sorts the list it
  is handed.
- `for (const { hp } of foes)` now also visits what is pushed to `foes` inside the loop, as
  `for (const f of foes)` did.
- `foes.forEach(…)` no longer goes on past the end when its function takes records out.
- `list.find(…) ?? new Node(1)` now makes the new one when nothing was found.
- `COST[mode]` reads the `mode` of that moment, also when a function or a handler changed it.

Numbers:

- `Math.ceil(a / b)` and `Math.round(a / b)` of whole numbers are exact: `Math.ceil(7 / 3)` is 3
  for variables too, where it was 2.
- `Math.floor(gold * 1.1)`, and `ceil`, `round` and `trunc` of a whole number times or over a
  constant of up to four decimals, are exact and no longer wrong above 32,767. The constant is
  taken as written: `Math.ceil(n * 0.07)` is 7 for 100, where JavaScript gives 8.
- `hp / max * 100` is still 0 for 30 of 80, because the division is whole. The editor now marks
  the line "whole division". Write `hp * 100 / max`.

Events:

- `on.killed()` now hears kills of units that a Medic was healing, so a script that counts
  kills may count more.
- `on.killed()` names the right player when a shot lands after the unit that fired it is gone.
  The kill used to go to whoever hit the unit before, or was not heard. For a unit type whose
  kill counts the script or the map writes itself, it still goes to the last one to hit.
- `on.created()`, `on.order()` and `on.morphed()` no longer hand on the turret of a Goliath or a
  Siege Tank as a second unit. A listener that names the turret's own type still gets it.
- `on.killed()`, `on.died()` and `on.created()` could come up to 18 frames late after a unit had
  changed owner. They no longer do.

Units and `stats()`:

- A Goliath or a Siege Tank is one unit in `unitsOf()`, `unitsAt()`, `allUnits()`, `first()`,
  `nearest()`, `randomUnit()` and `underMouse()`. Its turret used to be a second one, so a script
  that counts units may count fewer. If yours halved the number or skipped the turret, take that
  out. A filter that names the turret's type, such as `units.GoliathTurret`, still finds it.
- `u.give()`, `u.stop()`, and writing `cooldown`, `stim`, `ensnare`, `lockdown`, `stasis`,
  `maelstrom` or `hallucinated` now reach the turret too. A tank given away used to stop firing.
  `u.cooldown` of one is its turret's, where it was always 0, and `u.orderTarget` and
  `u.hasTarget` also know what the turret fires at while the unit drives.
- A unit that `select()` chose leaves the selection when it dies or is removed. The panel and
  `local.selected` used to go on to the next unit made in its place.
- `u.damage()` and `u.hp -= 1` in a loop over a player's units no longer destroy Goliaths and
  Siege Tanks.
- `u.shields` and `u.maxShields` are 0 for a unit type without shields. They used to read
  100.
- `stats(units.TerranGoliath).groundWeapon`, and the same for `airWeapon` and Siege Tanks, is
  now the weapon the unit fires. Writing it used to do nothing.
- `stats(…).sight` takes 0 to 11 tiles, because more ends the game. A larger number in the script
  is an error, and one the program works out is cut to 11.

The language:

- A `return` in the program itself now ends the program in the game, as it always did in
  Simulate. The game used to run it again every frame, from its start or from its last `sleep`
  or `await`. For code that should run again, write a loop with a `sleep`.
- A `return` that ends a program now runs the `finally` blocks around it first.
- An error thrown inside a `finally`, while a `return`, `break` or `continue` leaves the `try`,
  goes on to the code around it. The `catch` of the same `try` used to take it, and the
  `finally` ran twice.
- After `break` or `continue` in a loop over a list written in the script, a later test could go
  by a wrong value: `if (total > 20)` held for a total of 15. In
  `for (const { n } of WAVES)` they ended the whole program. Both are right now.
- `after(3, () => k++)` now counts in the game. A function kept for later whose body is one
  expression used to do nothing there.
- `xs[random(3)] += 1` reads and writes the same place. It used to draw twice.
- In `${hurt(3)} ${strongest(foes).name}`, `strongest(foes)` is now asked after `hurt(3)`, as in
  JavaScript. The same goes for `hurt(3) > 0 && strongest(foes).hp === 2`, for
  `${foe.hp} ${hurt(foe, 2).hp}`, and for a call in a loop's test, `for (…; next().id < 3; …)`.
  Such a call could be made too early, or only once.
- What you hand to a function is worked out from left to right, before the function runs.
  `show(queue.shift()!, queue.length)` gives the length without the one taken out, and
  `while (pay(players[turn]))` asks each time for the player whose turn it is. With lists of
  records these were errors.
- In a `switch` over a text that is known when the map is built, only the matching case changes
  your records. A function called in another case used to change them too.
- `for (const v of LIST.values())` inside another loop goes through the list every time. It used
  to do so only the first time.
- A text made longer, or a list popped, inside `if (unit)` could come out wrong in the game when
  the same block went on to read the unit. It is right now.

Errors now, where the script used to compile and did something else, or nothing:

- An action, a condition or `print()` outside every `program()` and `trigger()`. Nothing ran it.
- A name used as a yes or no: `if (switches.Door)`, `n === 1 || 2`. Write
  `switchIs(switches.Door, "set")` and `n === 1 || n === 2`.
- A location, a unit type or a player where a number of units goes, as when two arguments of
  `createUnit()` are swapped.
- A length of time, a function or an action in a text.
- A program that changes a list, a `Map` or a `Set` made outside it. `queue.pop()` gave the same
  value every time. Make the list inside the program. For numbers that several programs use,
  write `shared([…])`.
- A record or an instance made outside the program and changed by a function, as in `heal(HERO)`
  or `heal(FOES[1], 1)`, under an `if`, in a loop, in a method of a class, or in a function that
  is called more than once and also prints or does something else in the game. It can also be an
  error where the call is made once, in a program that moves the records of a list or keeps
  instances in its records. Such a change could be made once, when the map was built, whatever
  the game did. Make the record inside the program. A `Map` of records cannot be made there: use
  a list, and `find()`.
- A record of a list made outside, changed through a second name or a copy: `const l = FOES`,
  `FOES.filter(…)`, `FOES.slice(…)` or `[...FOES]`. It is an error where `FOES` is used elsewhere
  or the copy is made more than once, because `FOES` kept what it had. Make `FOES` inside the
  program.
- A list of records inside a record that the program changes, such as
  `const st = { gold: 0, foes: [{ hp: 3 }] }`. Some changes were made once, when the map was
  built. Give the list a name of its own, `const foes = [{ hp: 3 }]`.
- `CurrentPlayer` compared at the top of the file, where nobody knows who that is, also with a
  player out of a record, `CFG.host === CurrentPlayer`. Compare inside the program, or name the
  player. A function that only makes a `trigger()` for the player it is given can still be handed
  `CurrentPlayer`, also where it notes in a list who was there (`seen[p] = true`).
- A function that keeps a list of the players it was asked about, made outside the program, and
  is asked with `CurrentPlayer`. Which place is that player's is known only in the game. Make
  the list and the function inside the program, or name the player.
- `do { … } while (who === CurrentPlayer)`, where nothing in the loop changes `who` or waits. It
  can be true now, and would freeze the game.
- `isMe(by) ? "add" : "set"` as a modifier, where `isMe` asks about `CurrentPlayer` and is
  written inside the program. It always took `"set"`. Write an `if` with a line for each, or
  move `isMe` to the top of the file.
- The list in a record, such as `foe.log`, used after `foes.shift()`, `foes.pop()` or anything else
  that may have taken `foe` out of its list. The list goes with the row. Use it before that line.
  `foe.hp` still works.
- A record or a list inside a copied record, changed after the copy was made. After
  `const old = { ...foe }`, `old.pos` and `foe.pos` are one record in TypeScript, and two in the
  map. Write `{ ...foe, pos: { ...foe.pos } }`, or `log: [...foe.log]` for a list. A copy in a
  `const` whose `pos` you never use, as in `foe.hp < old.hp`, is fine.
- Two names for one record that the compiler cannot keep the same, such as `b = a` between two
  variables when a field of `a` changes later. Copy it, `b = { ...a }`, or keep one name. The same
  goes for `const m = c ? a : b` between two records that are not in one list, when a field
  changes. Between two of one list, `c ? foes[0] : foes[1]`, `m` is the record itself.
- `[a, b].filter((c) => c)` over conditions. It kept both, whatever the game said.
- What the map cannot hold: `wait()` in a program (write `sleep()`), a program owned by Players 9
  to 12, a text over 217 bytes at the centre of the screen. Such a script passed its tests, and
  the map was then saved without its programs. Anything else TrigScript cannot build is an error
  at its line in the same way.
- More than 100,000 statements in a program once its fixed loops and its calls are written out,
  or more than 400,000 triggers in the map. Loop over a variable, as in
  `let i = 0; while (i < n) { …; i++; }`, or give the task a smaller `max`.

New, and a reason to take a workaround out:

- `on.attacked()` runs when another player's attack hurts a unit. A loop that compared hit
  points every frame to find a hit can go. A unit killed by `u.damage(5, { by: P1 })` or
  `u.kill({ by: P1 })` is that player's kill. See
  [Combat](https://docs.scmjs.dev/trigscript-language/combat/).
- A text put together in the game, such as `` `Kill ${n}` ``, can be a mission objective, a
  leaderboard's label, a transmission, a unit type's name or the line at the centre of the
  screen.
- A list can be given whole: `deck = []`, `foes = foes.filter((f) => f.hp > 0)`,
  `foes = [...foes, { id: 4, hp: 2 }]`. `pop()`, `shift()`, `at()` and `find()` give records.
  Instances can be compared and looked up.
- A list whose records the program changes can do more of what other lists can:
  `` foes.map((f) => `${f.name} ${f.hp}`).join(", ") ``,
  `foes.map((f) => ({ name: f.name, half: f.hp / 2 }))`,
  `foes.reduce((a, b) => (b.hp > a.hp ? b : a))`, `foes.keys()`, and functions of your own such as
  `const weak = (l: Foe[]) => l.filter((f) => f.hp < 5)` in `heal(weak(foes)[0])`.
- A list or a record written in the call, `fight([{ hp: 3 }])`, is a new one at each call, and the
  function may change it.
- `const l = [a, b]` takes records that have names, and the program may change them through `l`.
  Go on with `l` after that. Changing a record in `l` and then reading `a` is an error.
- A record of a list can be kept in another one, `{ boss: foes[1], turn: 0 }` or
  `{ pos: foes[1].pos }`, as long as the records of `foes` stay where they are and the field keeps
  the record it was given.
- `includes()` and `indexOf()` take a variable on a list at the top of the file, and work on
  lists of units. `for (const [i, v] of list.entries())` works.
- `while (queue.length)` and `while (n--)` work. A function that reads the game,
  `const alive = () => countUnits(P1, units.Men) > 0`, can be called like any other, and
  `until(() => bring(…))` takes a condition.
- A variable of a number, a text, a boolean, a unit or a player needs no first value:
  `let n: number;`. `let leader = P1` may be given another player later.
- `every()` and `after()` take a time as `sleep()` does: `every(seconds(10), …)`.
- `PRICE[u.type] ?? 1`, over a table written in the script, compiles, and gives 1 for a type the
  table does not have. `rows.find(…)?.cost ?? 50` works where it stands.
- A handler that waits makes a much smaller map, and compiles faster.

Simulate and tests follow the game in more places, so a test may need another number:

- `on.created()` gets the units of one frame in the order they were made. `killUnitAt()`,
  `giveUnits()` and the like with a count take units from left to right, as the game does.
- `u.damage({ percent: 10 })` and `modifyHitPoints()` with a percentage keep the part of a point
  the game keeps. A unit killed by Players 9 to 12 is nobody's kill.
- A count of units in a variable that is 0 does nothing. `countUnits()` and `bring()` take a unit
  that touches the edge of the location, while `unitsAt()` goes by its centre.
- `sim.program("name").speed` of a number with a fraction is that number, 0.5 and not 32768. A
  name the program does not have is an error that lists the names it has.
- In tests run in the game, `sim.count()`, `sim.units()` and `sim.kills()` work with
  `units.AnyUnit`, `units.Men`, `units.Buildings` and `units.Factories`, and `sim.units()` gives
  the oldest unit first.
- `sim.faults` no longer tells of `queue.shift()!`, or of a place past the end of a list, in a
  program that runs for Player 1 and compares the player it gave with `CurrentPlayer`. What the
  program does is the same.

**4.0.** Programs no longer need eudplib. TrigScript builds them itself when you save. The
eudplib plugin is no longer required, and a map that used it keeps working.

**3.10.** Test (F5) is now Play (F5), because "test" now means the script's own tests.

**3.9.** A `forEach` whose function only made actions used to build into nothing, and now
works. A function handed a text written in the script (`say("hello")`) is now compiled
once and called, where it used to be copied into each call. What it shows is the same.

**3.5.** A `number` is signed. Before, a program's numbers stopped at zero, so `3 - 10`
stored 0. Now it is −7.

- A value that relied on stopping at 0 now goes below it. Declare it a `u8` or `u16`, which
  still stop (`let lives: u8 = 3`), or write `Math.max(lives - 1, 0)`.
- A constant above 2,147,483,647 in a plain variable is an error. Declare the variable a
  `u32`.
- `/` rounds towards zero, and `%` takes the sign of the number divided.
- `>>>` is its own operator, and `>>` of a negative number keeps its sign.

**3.4.** `sleep(frames(1))` continues on the next frame. Before, the built map waited one
frame longer than asked after every `sleep`, so a script that relied on that runs a little
faster.

**3.3.** `Unit` now means a unit on the map, and a unit type is a `UnitType`. Change
annotations such as `(u: Unit) => createUnit(P1, u, 1, at)` to `u: UnitType`.
`units.AnyUnit`, `units.Men`, `units.Buildings` and `units.Factories` were off by one
before. Build the script again to fix a map made with them.

**3.0.** The old way of building programs, which ran on every version of the game, was
removed.

- A map with a `program()` needs StarCraft: Remastered. `trigger()` is unchanged.
- There is no Build button, no target switch and no `-eud.scx` file. Saving builds.
- A game loop needs a `sleep()`. `while (true) { … }` alone is an error that says where to
  put `sleep(frames(1))`, and since 4.10 so is one whose `break` can never come.
- `sleep(seconds(n))` is 24 frames a second, and `cycles(n)` means frames.
- The `comments` and `variableUnits` options of `program()` are gone.
- The first Apply of a 2.x map replaces its block with the script's `trigger()` records
  alone.

For a map that must run programs on 1.16.1, install version 2.6.1:
`github:scm-js/plugin-trigscript@v2.6.1`.

## For other plugins

### Commands

Another plugin can use the script through `api.commands.run`. Plugins start in no fixed
order, so check `api.commands.has` first, or listen for the `"commands"` event. A `source`
argument is either the text of `main.ts` or an object of every file by path.

| Command | Returns or does |
| --- | --- |
| `trigscript.state()` | `{ files, source, manifest, block, stale, edited, unbuilt, programs, libraries }`. `block` is where the script's triggers sit, or null when they were edited by hand. `programs` is how many programs the last apply had; any at all means the saved map needs Remastered. Null with no map. |
| `trigscript.declarations({ compact? })` | The generated `.d.ts` the script is checked against. `compact` is a shorter version for a language model. |
| `trigscript.compile(source)` | A promise of a `CompileResult`: `ok`, `diagnostics`, the `trigger()` records and their source lines, the `programs` and their `variables`, the programs as IR, and `refs`, every `locations.X` / `switches.X` the files mention. A newer compile cancels an unfinished one, which rejects with `CompileSuperseded`. |
| `trigscript.build(source, { takeOver?, replaceStale? })` | Apply: compile, and if there are no errors write the block and store the files. Resolves to `{ compiled, block, refused?, replaced? }`. `refused` is `"errors"`, `"closed"`, `"switched"` or `"changed"`. `replaceStale` replaces a stale block, and `takeOver` replaces the whole trigger list. Not undoable. |
| `trigscript.print(triggers, { imports?, header? })` | Trigger records written as `trigger()` calls. |
| `trigscript.simulate(triggers, cycles, { player? })` | `{ cycles, events, switches }` from the trigger interpreter. |
| `trigscript.libraries()` | Each library the map keeps a copy of or a plugin provides: `{ id, label, version, provided, update }`. |
| `trigscript.updateLibraries(ids?)` | Replaces the map's copies of these libraries (by default, all with a newer version) and returns the ids it updated. |
| `trigscript.triggerAt(file, line)` | The index of the trigger a source line made, or null. |
| `trigscript.open({ file?, line? })` | Opens the TrigScript window at a file and line. |

The scmjs.dev plugin's *Write Triggers…* uses these.

### Building with TrigScript

A plugin that needs code in the map can write it as TrigScript programs and hand them to
TrigScript's build. The service is `trigscript.build`. Its types are in `contract.d.ts` in
this repository; copy it and import it with `import type`.

```typescript
import type { TrigScriptBuildService } from "./vendor/trigscript";
api.services.watch<TrigScriptBuildService>("trigscript.build", (build) => {
  mine?.dispose();
  mine = build?.contribute({
    id: "magenta", label: "Magenta",
    applies: () => rowsNeedingCode() > 0,
    collect: async () => ({ files: { "magenta/main.ts": renderRows() }, entries: ["magenta/main.ts"] }),
  }) ?? null;
});
```

On Save, Test Map and exports, TrigScript compiles every contribution with the map's own
script and builds all the programs into the saved map at once. Contributed programs come
after the script's.

- The files go under a folder named after the plugin, so they cannot replace the map's
  own. They are never stored in the map archive.
- A contribution may hold only programs. A `trigger()` in one fails the build.
- `check(files, entries)` compiles the files against the open map without building, and
  returns the problems and how many programs there are.
- `onBuild` reports how each build went. On a failure, `from` names the contribution.

Magenta builds its rows this way.

### Providing a library

A plugin can give scripts a library to import. See [Libraries from other
plugins](https://docs.scmjs.dev/trigscript-library/libraries-from-other-plugins/) for how
map makers use one. A plugin provides one through version 2 or later of the same service:

```typescript
api.services.watch<TrigScriptBuildService>("trigscript.build", (build, info) => {
  held?.dispose();
  held = build && (info?.version ?? 1) >= 2
    ? build.provideLibrary({ id: "waves", label: "Waves", version: "1.0.0", modules: { "index.ts": INDEX, "spawn.ts": SPAWN } })
    : null;
});
```

- The id is what scripts import the library by. It uses lower-case letters, digits and
  `-`, and starts with a letter. `trigscript` is taken. A second library with the same id
  replaces the first.
- A module's name ends in `.ts` (or `.tsx` for JSX) and may include folders
  (`ai/waves.ts`). It imports the library's other modules by relative path (`./spawn`),
  other libraries by id, and `"trigscript"` and the standard library as a script does.
  Test files are refused.
- The version is shown beside the map's copy. Change it with every release, so maps with
  an older copy are offered the update.

A plugin cannot import a `.ts` file as text, so the modules are passed as strings.
[`examples/library`](examples/library) is a complete library plugin to copy. Its TrigScript
is in `lib/`, `node embed.mjs` writes it into `modules.ts`, and `plugin.ts` provides it. It
installs as it is from `github:scm-js/plugin-trigscript/examples/library`.

## In other editors

The command line's `scmjs lsp` serves the same checks to editors other than the
TrigScript window: VS Code, Neovim, Helix and any editor with a Language Server Protocol
client. Unpack a map with `scmjs map unpack`, open its `trigscript/` folder, and the
errors, completions, hovers and go to definition are the ones the window has, against
that map's names. The command line guide's
[TrigScript in your text editor](https://docs.scmjs.dev/cli/for-developers/#trigscript-in-your-text-editor)
has the setup for each editor. `editors/vscode/` is a small VS Code extension that starts
the server.

The language behind it is `language.ts`, `ScriptLanguage`: a TypeScript language service
over the script laid out as the compiler lays it out, with the compiler's check for the
errors. `check()` is quick enough to run while somebody types. `refusal()` then says whether
the programs can be built, which can take as long again, so call it after a longer pause. It
takes TypeScript as an argument and touches no files, so anything that can hand it the
script's files and the map's names can use it.

## Development

```sh
npm install
npm run typecheck   # tsc over the plugin and its tests, against @scm-js/plugin-api
npm test            # vitest
npm run build       # dist/plugin.js, dist/compiler.js, dist/testing.js and the rest
npm run bundle      # Monaco and lib.d.ts into dist/
```

The main parts:

| | |
| --- | --- |
| `plugin.ts` | Activation: the menu items, the claim on the generated block, the commands. |
| `service.ts` | What the plugin does to the map: applying the script, and its part in saving. |
| `editor.ts` | The TrigScript window, with Monaco. |
| `tree.ts` | Files as folders, and moves that rewrite imports. |
| `testState.ts` | What the window shows of the test results. |
| `monaco.ts` | Loads Monaco from `dist/` on jsDelivr, at the tag `DIST_TAG` names. |
| `language.ts` | The language for other editors: errors, completions, hovers, definitions and outlines as plain data, for `scmjs lsp`. |
| `compile.ts` | Compiles in a worker, so an endless loop in a script can be stopped. |
| `script.ts` | The files, the block and its manifest: hashing, finding the block, staleness. |
| `ko.ts`, `i18n.ts` | The Korean translation of the window. `tests/ko.test.ts` keeps it in step with the source. |
| `compiler/` | The language: the generated declarations, the runtime, the compiler, the simulators, and in `backend/` the build of the programs into a map. [`docs/compiler.md`](docs/compiler.md) walks through it and [`docs/ir.md`](docs/ir.md) describes the IR. |
| `vendor/` | Tables copied from the editor: the trigger record layout, the condition and action definitions, unit and flag names, the text trigger format. Copy them again when the editor changes them. |
| `tests/` | vitest. `readme.test.ts` compiles every `ts` example in this file and runs its tests. |

Some notes for working on it:

- To load Monaco from a local server while developing, set the browser's
  `scmjs.plugin.trigscript.monacoDist` storage key to, for example,
  `"http://localhost:3000/dist"`.
- After a Monaco update, or a change to `bundle/lib.mjs`, run `npm run bundle`, commit `dist/`, tag
  `monaco-<version>-<n>`, and move `DIST_TAG` in `monaco.ts` to the new tag.
- Commit `dist/plugin.js` and `dist/compiler.js` before tagging a release. The copy of
  TrigScript compiled into the editor loads `dist/compiler.js` for its compile worker.
- `dist/testing.js` is for other repositories' tests. It parses and runs trigger text, and
  compiles a script. Add a devDependency on a tag's tarball
  (`https://github.com/scm-js/plugin-trigscript/archive/refs/tags/v4.9.0.tar.gz`), then
  `import { parseTriggers, Simulation } from "scmjs-plugin-trigscript/testing"`.
- Copies of Blizzard's maps in `fixtures/maps/` (gitignored) let the tests check that every
  trigger turns into script and back into the same record.
