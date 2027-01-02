# The TrigScript IR

What a `program(() => { … })` body means, written down as data. The compiler's front end
(`compiler/structured.ts`) turns the TypeScript into this, the backend (`compiler/backend/`,
the map of our own) lays it out into the map when it is saved, and `compiler/simulateIr.ts`
interprets it for Simulate and the tests. Until TrigScript 4's step 17 a second backend read it
too — `python/trigscript.py`, which lowered it to eudplib — and the IR carried a version number
for the two to agree on; now the front end, the backend and the simulator ship together, and
there is none. The history, for what each addition was: **26** a `graph` statement, a loop the
emitter had lowered for the Python side to make as it was (gone with the Python); **25** value
ranges; **24** (23 had no `held` on a variable, and no function kept as a value used a variable of the block it was written in; 22 had nothing only one computer knows: no `syncSend`, no `select`, no `selected` unit and no `sync` input; 21 had no errors: no `try`, `throw` or `uncaught`, no `errors` on a program, and a stack that ran out ended the program; 20 had no functions as values: no `fn` on a `const`, and every variable a function used was declared before the function was first called; 19 had no fixed numbers: no `fixed` on a variable, an array, a `const` or a printed number, and no `fmul`, `fdiv`, `sqrt` or `atan2`; 18 had only two kinds of event: a `unitLoop`'s `source` was `created` or `died`, with no `was` and no `event`; 17 had no events: no `source` on a `unitLoop` and no `listen` on a `start`; 16 had no `buildText`, no `built` and no `char` part: a text was made whole or not at all; 15 had no tasks: no `start`, `cancel`, `running`, and no `task` on a declaration; 14 had no `parallel`: nothing ran beside a program's body; 13 had no text in the cells of an array: no `textAt`, `storeText`, `releaseText`; 12 had no texts: a text was the parts of a `print` and nothing else; 11 had no `slice` and no `through`: every array was cells of its own; 10 had no recursion: no `recursive`, no `saves`, and the heap's top set aside for a stack nothing used; 9 had no functions that are called: every `call` carried a body of its own; 8 had no `unitAt` / `unitPart`, so no array could hold a unit; 7 had no arrays that grow; 6 had no arrays; 5 had unsigned numbers only, the two-sided reading of `+` and `−`, no `>>>` and no `unsigned` anywhere; 4 had no input, no `centerLocation`, and one `variable` on an action where 5 has a list; 3 had no units and no tables; 2 had no reads, no `random(n)`, no bitwise operators
and no `print`; 1 had the map's string indices in the records and a `cyclesPerSecond` on
the program, for the death-counter backend 3.0 removed). The types
are in `compiler/ir.ts`; this is the reference for anyone reading the lowering or writing
another.

## What is settled before the IR

Everything TypeScript-specific is gone by the time a program reaches the IR:

- Build-time values are evaluated. `bring(P1, units.Marine, base, ">=", 1)` is a
  condition record; `waves[2].count` is a number; a `const` computed when the script is
  built is its value.
- Records (`let p = { lives: 3, alive: true }`) are a variable per field, named
  `p.lives`, `p.alive`.
- A function used once is inlined at its call as a `call` node holding the body, with
  parameter copies where the function assigns a parameter or the caller's variable may change
  under it, and a result variable when it returns something. `return` inside the body writes the result and leaves. A function
  used more than once is, when it can be, one of `Program.functions`, and its `call` nodes
  name it (`fn`) in place of carrying a body — see *Functions that are called*.
- `for` loops whose start, bound and step are known, and `for…of` over a known list,
  are unrolled into an `unrolled` node: the body once per value.
- `if (false)` and `while (false)` are pruned; `if (true)` keeps only its then side.
- `once()` / `rose()` are `edge` expressions, a latch each; the copies of a handler for each player share one by its
  number (`latch`) where what it asks is surely the same whoever he is (nothing the handler reads of the game but a unit's own hit points, shields, type and owner), the copies of a `finally` always do, and a task has its own; `random()` is a `random` expression;
  `clamp(a, lo, hi)` is `min(max(a, lo), hi)`.
- What a read reads is known: `minerals(P1)` and `deaths(P1, unit)` arrive as `read`
  nodes with the player, the unit and the location as numbers. `isHuman(p)` is a
  comparison of the slot's byte with 2, `hasLeft(p)` of the left flag with 1.
- Which units a loop or a pick looks at is known: the type, the owner and the location of
  a filter are numbers. `stats(units.TerranMarine).minerals` is a cell of the game's
  tables with its address worked out; a value known when the script was built is already
  scaled to what the cell stores.
- A text is in parts: a template literal, a `+` of texts and the `name()` / `color()`
  marks inside any string are taken apart into written text, number expressions, names
  and colours. A text with none of those stays the `text` of a Display Text action.

What is *not* settled is anything the lowering decides: what a temporary is, how a
`sleep` parks the program, how a per-player program finds its players.

## Programs

```
Program { name?, owner, owners, perPlayer, always?, first?, arrays: ArrayDecl[], sharedVars?: { decl: VarDecl, start }[], functions?: FuncDecl[], errors?: { thrown, message, names }, body: Stmt[], at }
```

`owner` is the first player slot among the owners (what a simulation runs the program
as); `owners` every player group the program was declared for — slots 0–7, All Players
(17) or a force (18–21), which the lowering resolves to the map's human and computer
players; `perPlayer` whether each player has variables of their own; `always` that the
script gave no owner, so the program runs as Player 1 whether or not Player 1 is in the game
(one whose owner is named runs only while that player is in it). A program runs every
frame; `sleep`'s `cycles` counts frames and its `ms` is twenty-four frames a second.

Every node carries `at: { file, line, column }`, 1-based, and most statements a `label`,
the statement as the source has it ("L12: while (x < 3)"), for a log or a debugger.

## Variables

```
VarDecl { id, name, kind: "number" | "boolean" | "unit" | "text", text?: "id" | "made", shared, across?, bits?: 8 | 16, unsigned?, temp?, task?, held?, at }
```

`id` is unique within the program (`name#n`); `name` is the source's. `shared` is a
`shared(…)` variable (one cell for every player's run). `bits` is a `u8` /
`u16` annotation, `unsigned` a `u32`; with neither a number is signed. `temp` marks a backend's scratch value that dies with its statement (a
call's result). A variable exists from its `declare` statement on; a backend allocates
storage in that order. A `unit` variable holds a unit of the game or none; its `declare`,
a parameter's `init` and a `return` carry a unit expression (below). A `text` variable
is kept the way `text` says (*Texts*, below). `task` marks a variable of a task's body (*Tasks*,
below): it has a cell for each slot of that `start`, within each player's row in a per-player program.
`held` (since version 24) marks a variable that holds a reference the closures count (*Closures*, below): its own
`declare` reads it first, to let go of what it held, so before it was ever declared it reads 0 — what a backend's cell
holds anyway.

## Arrays

```
ArrayDecl { id, name, kind: "number" | "boolean", length, shared, across?, start?: number[], bits?: 8 | 16, unsigned?, values?: number[], dynamic?, table?, slice?, through?, task?, at }
```

`Program.arrays` lists every array of the program, those of inlined functions included, so a
backend allocates them before anything runs: `length` cells, known when the script was built;
twelve rows of that in a per-player program unless `shared`. A cell is typed as a variable is
(`bits`, `unsigned`). `values` marks a list the script computed when it was built and a program
indexes with a value of its own — `const price = [50, 100, 150]; price[level]` — which is in the
map as it loads, is one for every player, and is never stored into (the front end refuses it; a
boolean list arrives as 1s and 0s). One `ArrayDecl` per list, however often it is read. A
`const` list the body *stores* into is an ordinary array (`hoist.ts` finds the stores first).

### Shared ones

No statement declares a variable or a list made with `shared(…)`. A variable is in the program's `sharedVars` with what it
starts as; a list has its cells in `ArrayDecl.start`; both in the script's numbers, a `fixed` as its fraction. They are set
once, before the first program runs, and by nothing after. `across` marks one declared at the top of a file: every program
that names it lists it, under one id (`score#shared1`), and it is one cell for all of them, so what a program finds out about
its own stores says nothing of the value it reads. Its kind is what its declaration says: a program storing a fraction does
not make it `fixed`. The variables of an error in flight are `shared` too, and declared in the body like any other.

A map of our own makes each such variable a list of one cell (`compiler/backend/shared.ts`), read where it is used.

An array is declared by `declareArray`, which sets its cells, and used through `element` (a
number or a boolean, by the array's kind — as with `var`, the shape alone does not say) and
`store`. An index is any number expression. **Past either end a read is 0 (false) and a store
does nothing**; the index is read from 0 up, so one below zero is past the end. A constant
index is checked when the script is built and is an error; the interpreter records the rest in
`faults`, since in the game they pass without a word. An array handed to a function is the
same array (the parameter is bound to it, as a record's is). `for (const x of xs)` arrives as a
`for` over a hidden index with `x` declared from the cell at the top of the body.

### Arrays that grow, and the heap

`dynamic` marks an array something pushes to, pops from or sets the length of (`hoist.ts` finds those
before the body is walked; one that is pushed to only through a function's parameter is found when the
front end meets the push, so a backend goes by the flag in `Program.arrays`, never by the nodes). Its
`length` is only how many cells it starts with. Its cells are a block of **the heap**: 16 384 cells
(`HEAP_CELLS`) every program's growing arrays share, handed out in powers of two, four at least. The
array itself is a handle — where its block is (0: none yet), the cells in use, the block's room and its
size class — a cell each, or a row of twelve each in a per-player program.

`table` says that the array is one of those a `Map` or a `Set` over any number is kept in, and the
script's name for it, for a message about it.

- `push` at a full block takes a block twice the size, copies the cells over and gives the old one back;
  a block given back waits in its size's list for whoever wants that size next (its first cell links the
  next), and new ground is taken from the bottom of the heap up. Nothing splits or joins blocks. When
  there is no block to take, nothing is pushed and the game says so once, in red; the interpreter
  records a fault. `compiler/simulateIr.ts` counts blocks exactly as the backend (`compiler/backend/heap.ts`)
  hands them out, so both run out at the same push — a probe expects the same number from each.
- `declareArray` of a growing array first gives back the block the handle holds. So an array declared in
  a loop, or in a function called again, holds one block at a time, and what the heap can lose is bounded
  by the number of declarations; there is no other freeing and no collector.
- Reads and stores are bounded by the cells in use. `store` at exactly the length is a push, as
  `xs[xs.length] = v` is in JavaScript; farther out is past the end. `pop` of an empty array is 0
  (`xs.pop() ?? d` arrives as a `ternary` on the length). `setLength` only cuts.
- `length` of an array that does not grow never reaches a backend: `numbers.ts` makes it a constant on
  its final pass, when every push has been met.
- **Where the backend keeps an array's cells.** Blocks are counted and handed out as above, but a growing
  array's cells are not the heap's dwords: they are a region of cell triggers as long as the heap (a cell every 72
  bytes, which a read jumps into; `compiler/backend/heap.ts`); the dwords are left to texts, whose copies need bytes. A
  block that moves is copied a cell at a time. Past `CELL_HEAP_MOST` (65 536) heap cells, 72 bytes a cell is too much
  memory and arrays keep the dwords, read a bit at a time, as before. A variable whose every store is a constant or
  itself plus or minus one, read anywhere else only as a value, keeps its offset into such cells beside it, so a read
  or a store at it costs a few triggers whatever the array's length; and inside `for (…; i < xs.length; …)` whose body
  changes no length, calls nothing and does not wait, `xs[i]` is not checked again, and another growing array at `i`
  is checked once on the way in. None of this is in the IR: the simulator counts blocks and bounds as it always did.
- The heap is the arrays' alone. Until version 11 its top was set aside for recursion's stack, growing down
  towards the blocks; the stack is an array of its own now (*Recursion*, below), so that how deep a
  function may go does not depend on what the arrays hold at that moment.
- **Records, units and keyed tables are not nodes either.** An array of records is an array a field
  (`waves.count`, `waves.delay`), a record of one a front-end binding of cells, so `waves[i].count` is an `element`
  and `w.delay = 9` a `store`. An array of units is three arrays of numbers — `squad (ptr)`, `(epd)`, `(uid)` —
  filled from `unitPart` and read back through `unitAt`; a unit is put into a temporary first, so it is found once
  and not three times. A `Record` / `Map` / `Set` keyed by an id of the game is an array with a cell an id, a `Map`
  or a `Set` with one of booleans beside it for which keys were set and a count; a loop over one is a `for` over
  every id with the body under an `if`. A list of the script indexed by a value of the program — numbers, booleans
  or records — is an array with `values`.
- `fill`, `includes` and `indexOf` are not nodes: the front end writes them as a loop, the last two as a
  `call` of its own making with the loop as its body.

### Arrays inside arrays

Since version 12 an `ArrayDecl` may be a way to another's cells instead of cells of its own. Both forms are
positioned by a variable of the program, which the front end sets before the array is used; neither is ever in a
frame's `saves`, and a `slice` is never declared.

- `slice: { of, offset }` — a **window**: `length` cells of the array `of`, from cell `offset` (a variable's id).
  It is a row of an array of arrays whose rows are all one length, which the front end keeps as one flat array
  (`grid[y][x]` with nothing else asked of the row never makes a window: it is `element(flat, y * width + x)`, the
  index −1 when `x` is past the row, which reads 0 and stores nothing as any index past an end does). Past its own
  end a window reads 0 and stores nothing, so a row never reaches into the next; what it is a window on keeps its
  own ends, width and row a player. It cannot grow.
- `through: { ptr, len, room, k, index }` — an array that grows **inside** another: its handle is cell `index`
  (a variable's id) of four arrays of numbers the outer one keeps, a handle a row. It is `dynamic`, and every
  statement and expression of a growing array works on it; the lowering reads and writes the handle's fields
  through the four arrays where a growing array of its own has four cells. `declareArray` of it with nothing gives
  its block back and leaves the row empty — which is how the front end keeps the rule that *what holds the handle
  owns the block*: before a row goes (popped, cut off by `length =`, the outer array declared again) it is declared
  empty. A row kept in a `const` is that *place* of the outer array, not a block, so nothing dangles: past the
  outer's end it reads nothing, and a row pushed there later is what it is then.

## Statements

| Kind | Fields | Meaning |
| --- | --- | --- |
| `declare` | `decl`, `init`, `failed?` | The variable exists from here, holding `init` (a number or boolean expression). `failed` means the initializer did not compile — reported already — and the variable is left unset. |
| `assign` | `target`, `value` | `target = value` for a number. `x += y` and `x++` arrive as `x = x + y`, `x = x + 1`. |
| `declareArray` | `array`, `init?` or `fill?` | The array's cells are set, here and now: `init` a value a cell (every value is evaluated before any is stored), `fill` one value for all of them. |
| `push` | `array`, `value` | One more cell at the end of an array that grows. |
| `pop` | `array` | `xs.pop();` with its value unused. |
| `setLength` | `array`, `value` | `xs.length = n`: cut to n cells; an n above the length changes nothing. |
| `store` | `array`, `index`, `value` | `hp[i] = value`; `hp[i] += v` arrives as a store of `hp[i] + v`. The index is evaluated, then the value, as JavaScript does; nothing is stored past either end. |
| `assignBool` | `target`, `value` | `target = value` for a boolean. |
| `assignUnit` | `target`, `value` | `target = value` for a unit variable. |
| `unitLoop` | `decl`, `filter`, `source?`, `was?`, `event?`, `body` | `for (const u of unitsAt(…))`: the body once for every unit the filter matches, oldest first — the game's unit table from slot 0 and then from 1699 downwards, stopping once every unit in use has been met — within the frame (the compiler refuses a `sleep` inside). `decl` is the unit of the turn; `break` and `continue` are the loop's. With `source` (`on.created` / `on.died`, since version 18; `killed`, `ordered`, `morphed` since 19; `attacked`) the units are this frame's events pass's instead, `was` a number variable set at each turn and `event` a filter of the event's own (*Events*, below). The guns of a hull (a Goliath's, a Siege Tank's: records of the table of their own, each pointing at the other at +0x70) are passed over unless the filter's type is theirs. |
| `unitWrite` | `unit`, `field`, `value` | `u.hp = 40`, `u.invincible = true`. Nothing happens when the unit is none or gone. Hit points at 0 kill. |
| `unitDo` | `unit`, `verb` | `{ do: "kill", by? }`, `{ do: "remove" }`, `{ do: "give", to }`, `{ do: "order", order, target }` (a location), `{ do: "damage", amount, percent, by? }`, `{ do: "heal", amount, percent }`, `{ do: "locate", location }`, `{ do: "gather", target }` (an SCV, Drone or Probe sent to a mineral field or a gas building: the order MoveToMinerals or MoveToGas, its state 0 and its target written; anything else either way round is left alone), `{ do: "cast", tech, target }`, `{ do: "cast", tech, x, y }` and `{ do: "cast", tech, location }` (a spell of `compiler/orders.ts` `CASTS`, at a unit, at a point in pixels or at the middle of a location: its order, state 0, and where it is aimed, `+0x58` and `+0x5C`, written; left alone are a caster of a type that does not cast it, one without the energy the technology's cell asks, one whose last spell is paid and on its way, one already at this very cast, a Vulture without mines, and a target gone, loaded or, for some, the caster itself; a point is brought inside the map), `{ do: "stop" }` (the order Stop, its state 0). These three write the order into the unit, so a unit that is burrowed or loaded (status bits 0x10 and 0x40), which the player has no command for, is left alone. `by`, a player known when the script is built or a number expression, is whose kill it is when the unit dies: its last attacker, and one more in the tables of kills and deaths; a player's own unit is nobody's. Nothing happens when the unit is none or gone; an amount and a `by` are evaluated either way. |
| `tableWrite` | `cell`, `value`, `scaled?`, `boolean?` | A cell of the game's tables. `value` is a number expression, a boolean one (`boolean`), or `{ kind: "text", text }` for a name. `scaled`: the number is already what the cell stores. |
| `memoryWrite` | `address`, `value`, `width` (1, 2 or 4) | `memory.u8[address] = value`, `u16` and `u32`: the low bits of `value` at a 1.16.1 address, the rest of the dword left alone. The low bits of an address that is no multiple of the width are ignored. |
| `copyCells` | `cells` | Cells of the game's tables copied into others as they are, one after another, through one routine a byte at a time (`{ from, to, low? }`; `low` is how many of the lower bytes are copied, the rest set to 0). Only `defineWeapon()`'s own program has it (`compiler/weapons.ts`), which is marked `first`: its turn comes before every other program's. |
| `if` | `cond`, `then`, `else?` | As it reads. |
| `while` | `cond?`, `body` | `cond` absent means `while (true)`, or a condition known true when the script was built. |
| `do` | `body`, `cond`, `condLabel` | `do { … } while (cond)`. |
| `for` | `cond?`, `update`, `body` | A loop over a variable; its init statements precede the node. `continue` runs `update`. |
| `unrolled` | `iterations: Stmt[][]` | A loop unrolled when the script was built: each list is the body for one value, in order. `break` leaves the whole thing; `continue` moves to the next list. |
| `switch` | `value`, `cases: { value, body }[]` | Cases tested in order; `value` null is `default`, `NaN` a case whose value could not be read (no test, still fallen into). Bodies fall through unless they `break`. |
| `break`, `continue` | | Of the nearest loop (`break` also of a `switch`). |
| `return` | `value?` | Inside a `call` body: writes the result and leaves the call. |
| `sleep` | `ms?`, `cycles?` | Park the program: a duration in milliseconds, or in frames (`cycles`). `cycles: 1` goes on in the very next frame. Inside a `parallel` branch it parks that branch alone. |
| `parallel` | `mode`, `branches` | `await Promise.all([…])` (`all`) or `await Promise.race([…])` / `Promise.any` (`race`). Each branch is a coroutine of its own with its own place to go on from and its own wait: started here, in order, in this frame; then, every frame the program is at this statement, each branch that has not ended goes on, in order. The program goes on past it in the frame the last branch ends (`all`) or the first (`race`, which leaves the others where they are: they never run again). A branch is never left by `break`, `continue` or `return`. Not inside a called function, a `unitLoop` or a `textLoop`. Since version 15. |
| `start` | `task`, `max`, `call`, `handle?`, `listen?` | `start(wave(n))`, `void wave(n)`: a task that runs beside what started it (*Tasks*, below). `call` is the async function's body inlined, its `params` copies of this start's arguments, worked out here; the body runs in the task. `handle` takes the task's number, or 0 when every slot was running. Since version 16. `listen` (`{ source }` or `{ inputs }`, since version 18): a listener's start (*Events*, below). `quiet`: nothing is said when every slot is running (an async `on.attacked` handler's). |
| `cancel` | `task` (a number) | `t.cancel()`: the task stops where it is; nothing happens for a number that is no running task's. Since version 16. |
| `buildText` | `buffer`, `parts`, `reset?` | The parts written onto the end of buffer `buffer` — emptied first when `reset` — which a `built` reads back (*Texts put together a piece at a time*, below). Since version 17. |
| `print` | `parts`, `to`, `position` | Text with values in it. `parts` are `{ kind: "text", text }`, `{ kind: "number", expr, unsigned? }` (its digits, with a minus sign when it is below zero and not `unsigned`), `{ kind: "name", player }` and `{ kind: "color", player }` (the colour code of the player's colour), a player being a slot or 13 for the current player. `to` is who sees it: a slot, 13, All Players (17) or a force (18–21). `position` is `chat` or `center`, the line the game's own errors use. Every number is evaluated before anything is shown. |
| `action` | `record`, `variables?` | A trigger action. Each of `variables` names a field of the record that takes an expression's value: `{ field, bits: 8, 16 or 32, name, expr }` — the unit count of `createUnit` and friends is an 8-bit field, a unit type a 16-bit one (the lowering stops it at 228), an amount with a modifier a 32-bit one. Version 4 had one, as `variable`. |
| `centerLocation` | `location`, `x`, `y` | Centre a location (1-based) on a point of the map in pixels, its size kept. |
| `syncSend` | `slot`, `player`, `value` | `sync()`'s first half: on every computer, the `sync` input of `slot` from `player` cleared to 0; on `player`'s own computer `value` + 1 (0 … 1 048 574 + 1) put where MSQC's `val` sends it from. `value` may read what only that computer knows. Since version 23. |
| `select` | `player`, `units` | On `player`'s own computer: its selection becomes the units still there (up to 12), the panel told it changed, and a Select command of them queued, which every computer runs. Nothing on the others. Since version 23. |
| `call` | `call` | A function as a statement (its result, if any, unused): inlined, or with `fn` called. |
| `block` | `body` | Scoping only. |
| `try` | `body`, `catch` | `body` runs; an error thrown inside it stops it there and `catch` runs (*Errors*, below). Since version 22. |
| `throw` | `rethrow?` | The error in flight goes to the nearest `try` around this statement, out of the called functions it is in. Since version 22. |
| `uncaught` | | The error in flight reached the end of a program, a task or a handler: said in red, and given up. Since version 22. |
| `remark` | `text`, `short?` | A word for the editor about the line: a loop unrolled when the script was applied. |

### Events

`on.created`, `on.died`, `on.killed`, `on.order`, `on.morphed`, `on.attacked`, `on.chat` and `on.key` are each a `start` with `max` 1 and `listen`, whose body is
`while (true) { sleep 1; … }`: the first turn, in the frame it is started in, only waits, so a listener hands
on what happens from the next frame. What it hands on is a `unitLoop` with a `source`, or for a typed line or
a key an `if` on the `input` for each player it listens to, unrolled (the player is a value of the script in
each copy). A handler that is not async is inlined there; an async one is a `start` of its own each time, its
`params` copies of what it is handed. Once a listener has begun, the lowering may skip its turn in a frame
nothing it listens for happened (`listen.source`: the pass found none of those; `listen.inputs`: none
arrived), since such a turn does nothing; the simulator gives it every turn. A listener written at the top of
a file is a program of its own (owner Player 1, not per player) whose body is that one `start`.

The **events pass** runs once a frame before the programs, when the IR has a `unitLoop` with a `source`. It
walks two of the game's lists (1.16.1's addresses: the visible units at 0x628430 and the dying ones at
0x62842C). The visible list is walked from its head along "next": it links a record in just behind its head,
so the records linked in since the pass before lie between the head and the record that was behind it then.
The dying list is walked whole, along "next" and then "previous" from the record its address gives, since
Remastered's EUD layer gives the list's other end there. A cell for each unit
slot holds the uniqueness byte of the unit last seen in it, and once that unit's death has been handed on,
one more: a unit on the visible list whose cell is not its byte came on (`created`); a unit on the dying
list whose cell is its byte has died or been removed (`died`), and is handed on once. A unit made and gone
between two passes, a turret, a scanner sweep and a unit that never left its transport are neither. The guns of a Goliath, a Siege Tank and the like are no `created`,
`ordered` or `morphed` unless the listener names their type. When the
head and the record behind it are both as the pass before left them, the visible walk is passed by; when that
record has left the list, the walk goes to the end. At most 512 of each a frame; the rest come in the next.

A `created` turn is a unit still on the map (one gone since the pass is passed over); a `died` turn is the
dying record, whose fields read as the unit was when it died — its slot is not given to another unit before
the next frame's dying pass — and the front end only reads its fields. Units made in one
frame come in the order they were made (in the game, those in places nothing was in before);
the order of a frame's deaths is the dying list's, which is not the same in the two games.

The other three sources (version 19):

- `killed`: the `died` turns whose record has less than one hit point (+0x08 is under 256: a Medic that was healing
  the unit gives it 200 in the frame it dies all the same) and one of the eight players as the
  last whose attack hurt the unit (+0x90, a byte; 8 when none has). That is what a death in a fight leaves; Kill
  Unit, Remove Unit, a program's `kill()` and a unit that went down with its transport leave the hit points and,
  unless the unit was hurt before, 8. `was` is that player. In a map the pass first holds the byte against the game's
  own counts of kills, which it keeps a copy of (`credited` in `backend/units.ts`): where the count of the player it names did not go up
  and another's did, that one is written into the record. The units of a type whose counts the map itself writes — a `setMemory()` of the script's or a
  trigger's to 0x5878A4 and on — are left as they are, and so are all in a map that moves the current player's pointer (0x6509B0) itself. An attack whose unit is gone when it lands leaves no player there. `event.by`: only the units that player killed (13,
  the current player). The front end copies the handler for each of the eight killers when it takes the killer,
  so that it is a value of the script in each copy.
- `ordered` and `morphed`: when the IR has either, the pass first walks the whole visible list and holds each
  unit's order byte (+0x4D) and type (its low byte) against a table of its own, a cell a slot as the uniqueness
  cells are. A unit whose cell differs and whose slot was seen before this pass is handed on, `was` the cell's old
  value; a unit not seen before only has its cells set. So an order or a type held for less than a frame is not
  seen, and a unit's first order is not a change. `event.order` (`ordered`): only the units whose order is now that
  one. This walk costs about 100 conditions and actions a unit on the map every frame for one of the two, 140 for
  both (lifted game, 2026-10-17).

`attacked`: the units another player's attack reached since the pass before and that have less than they had. The
game writes the attacker's player into +0x90 at every such attack and never takes it back, so the pass does: it
writes 8 once it has read it. `was` is what the unit lost, in whole points rounded up — hit points, and shields of a
type that has them — and the player times `ATTACK_BY` (0x2000000) above it. `event.by`: only the hits of that player.

- The pass runs ahead of every program, also of those before the listener's, and a program's own write of hit points
  or shields is told to it: neither hides a hit, nor is one.
- Every listener is handed every unit of the list, also one the hit or a listener before killed; such a unit's
  fields read as it died, and what is written to it does nothing. In a program the tasks that listen for attacks have
  their turn before the others, so a unit's last hit is heard before its death.
- A unit a trigger of the script kills or removes in the frame it was hit is on the list. One a program killed or removed is
  hit no more as it dies.
- A unit that dies of a hit without an attacker is `killed` by the last player who hit it before, as the game's byte says, and by
  nobody when none had; the simulator does the same. But a shot whose unit is gone when it lands is its owner's kill: the game counts
  it (0x5878A4), and a map's pass goes by the count (*`killed`*, above). A test's `sim.hit()` without `by` is counted for nobody.
- What burning takes in a frame is no hit. A building with less than a point left is given its last attacker back, for
  the game reads the byte again when it burns down and makes the kill that player's.
- With 512 on the list the units left are left as they are, their attackers with them, for the next frame.
- In the simulator nothing fights: `World.attacked` is the game's mark, and a test's `sim.hit()` and `sim.kill()` set it.
- A map with it watches all the kinds of event with one walk of 1,700 triggers, six conditions and two actions each,
  420 bytes apart: about 100 ns a unit, 13 µs more for a unit hit, and 0.99 MB of the game's memory (lifted game,
  2026-12-28).

### Tasks

Each `start` statement is a body of its own — a loop unrolled when the script is built has one
for each turn — numbered from 1 in the order the front end meets them (`task`; one inside
another's body comes after it), with `max` slots. A slot is a row of the cells of everything
the body declares (`VarDecl.task`, `ArrayDecl.task`), plus its place to go on from, its wait,
its generation and the frame it last had its turn in. A `start` works its arguments out, takes
the lowest free slot — one more generation, its parameters set, its place the body's start —
and gives `slot | task << 8 | generation << 16`. With every slot running nothing starts, and
the game says so once.

Each frame, after the program's own turn (whether it slept, waited or ended), every running
task goes on until it sleeps, waits or ends: by `task`, then by slot. A task started during
that turn has its first turn in the same frame — the slots are gone through again until none
was started. Tasks run on after the program has ended. A task's body may read the program's
variables, but not those of a task it was started from (the front end refuses that), and a
`sleep`, an `await` or a `parallel` in it is the task's own.

What a task is handed is its own from the start on. An instance made again while tasks run is
kept by reference, so what the task has is its number, counted as held until another task takes
the slot. Where only the task has it, its own fields are copied, and an instance in one of them is
handed over in turn: one made once is shared, not copied. A record nothing writes to, an instance nothing else sees, a unit, a text and what an
async arrow reads of the loop or the function around the `start`, through the local functions it
reaches as well, are parameters, one for each value. A variable the task shares with the code
around it is kept as one of a closure's is (*Functions as values*), one for each time that code runs.
The front end refuses the rest at its line, when it is made again each time the `start` runs: a
record whose fields change, an array, a text used after the `start` too, or an instance of a class
that cannot be kept by reference. "Change" is looked for in all of the script's files, through every
type the object may be written through.

## Expressions

Numbers (`NumExpr`):

| Kind | Fields |
| --- | --- |
| `const` | `value` (a whole number); `fixed` (the raw cell of a 16.16 number); `fn` (the number is a function's, *Functions as values*) |
| `var` | `id` |
| `element` | `array`, `index` — a cell of an array of numbers; 0 past either end |
| `length` | `array` — the cells in use of an array that grows |
| `unitPart` | `unit`, `part: ptr | epd | uid` — one of the three numbers a unit is kept as: where it is in the game's unit table (0 for none), the same as an EPD, and the slot's uniqueness byte (as it sits in its dword, masked 0xFF00) as it was when the unit was taken. Typed a `u32`: bits to keep, never a number to reckon with |
| `pop` | `array` — the last cell, which the array then no longer has; 0 when it is empty |
| `unary` | `op: "-"`, `expr` |
| `binary` | `op: + - * / % & | ^ << >> >>>`, `left`, `right`, `unsigned?` (on `/` and `%`) |
| `read` | `read` — a value of the game, taken when the expression is evaluated (below) |
| `randomInt` | `bound` — a whole number from 0 to `bound` − 1, fresh at every evaluation; 0 when `bound` is 0 |
| `unitField` | `unit`, `field`, `none` — a number of a unit; 0 when the unit is none or gone, or 255 with `none`, which asks whose a unit is (0 is Player 1) |
| `unitDistance` | `from`, `to` — how far apart two units are as the game measures a range: the gaps between their boxes (each its type's dimensions in units.dat around its centre) along x and y, made one length by the game's `xy_length`; 0 when either is none or gone |
| `tableRead` | `cell` — a cell of the game's tables in the script's units (stored ÷ `scale`, rounded down); a flag reads 1 or 0 |
| `memoryRead` | `address`, `width` (1, 2 or 4) — `memory.u8[address]`, `u16` and `u32`: what the game's memory holds at a 1.16.1 address, never below zero in a comparison; the low bits of an address that is no multiple of the width are ignored |
| `input` | `input` — what a player did, as it reached every computer (below): a key, a click and a typed line read 1 on their frame, the mouse its place on the map |
| `ternary` | `cond`, `whenTrue`, `whenFalse` |
| `intrinsic` | `name: min | max | abs`, `args`, `unsigned?` (on `min` and `max`) |
| `call` | `call` (its result is the value) |

Booleans (`BoolExpr`):

| Kind | Fields |
| --- | --- |
| `const` | `value` |
| `cond` | `record` — a trigger condition, fields known |
| `var` | `id` of a boolean variable |
| `element` | `array`, `index` — a cell of an array of booleans; false past either end |
| `pop` | `array` — of an array of booleans; false when it is empty |
| `test` | `expr` — a number tested `!= 0` |
| `compare` | `op: < <= > >= == !=`, `left`, `right`, `unsigned?: true | "left" | "right"` |
| `and`, `or` | `items` |
| `not` | `expr` |
| `random` | a coin toss, fresh at every evaluation |
| `unitAlive` | `unit` — `if (target)`: there is a unit and it is still on the map |
| `running` | `task` (a number) — `t.running`: the task that number stands for has not ended or been cancelled |
| `unitSame` | `left`, `right` — both name one unit of the game (none is never the same as anything) |
| `unitFlag` | `unit`, `flag: hallucinated | cloaked | burrowed | invincible | underAttack | speedUpgrade | hasTarget | inTransport | opticalFlare`; false when the unit is none or gone |
| `edge` | `edge: rose | once`, `cond`, `latch?` (every `edge` with the same one has the one latch). One in the later part of an `and`/`or`, or on a side of a `ternary`, is asked only when that part is |
| `ternary` | `cond`, `whenTrue`, `whenFalse` |
| `call` | `call` (its boolean result) |

`a == b` between booleans arrives expanded: `(a && b) || (!a && !b)`.

A `Call`:

```
Call { name?, at, label, params: { decl, init, label }[], result?: { decl, kind }, body: Stmt[] }
```

`params` are the parameters bound by copy (the function assigns them, or something changes the
caller's variable while they may still be read: the call itself, or what runs while it waits), each a
variable initialised from the argument; any other parameter is the caller's own variable, already
substituted in the body. A call that waits and is handed a reference has its parameters as `declare`
statements at the head of its body instead. `result` is the variable `return` writes.

### Functions that are called

```
FuncDecl { id, name, params: VarDecl[], result?: { decl, kind }, body: Stmt[], at }
Call     { …, fn: "twice#12", params: { decl, init, label }[], result?, body: [] }
```

Since version 10. A `Call` with `fn` runs the body of that one of `Program.functions`
instead of a body of its own. Its `params` are the function's parameters, in order, each
with this call's argument: **every `init` is worked out first, then every parameter is
set**, since an argument may be a call of the same function (`add(add(1, 2), 3)`). Then the
body runs; a `return` in it writes the function's `result.decl` and leaves; the call copies
that into its own `result.decl`, which is what the expression around it reads. (The
interpreter writes the call's result directly; the two cannot be told apart.) A function's
parameters, result and locals are variables like any other — a row a player in a per-player
program — declared once with the function, which is why a function is a program's own and
never shared between programs.

What the front end guarantees of a function in the list: it never sleeps (so it can be a
plain subroutine: the lowering makes it an `EUDFunc` of no arguments over the program's own
cells), it holds no `edge` (a latch belongs to a place in the source, and an inlined body
is a place each), and at least two calls that are part of the program name it — a function
left with one is inlined there again before the IR is handed on. Since version 11 it may
reach itself through its calls (*Recursion*, next). An array parameter is not a parameter in the IR at all: which array
it is was settled when the script was built, so the body names that array, and a function
handed two different arrays is two `FuncDecl`s of one name.

A `remark` first in a function's body is the hint for its line (*called ×3*); one first in
the program's body the hint for a function inlined more than once, with the reason.

Every pass that walks a program walks `bodiesOf(program)` — the body, then each function's
— and `programDeclarations(program)` lists the functions' variables with the rest.

### Functions as values

Since version 21. A function a program keeps — in a variable, a cell, a field, a `Map`, what
another function returns — is a number: a `const` with `fn`, the id of the `FuncDecl` it runs.
The numbers start at 1, so 0 is no function (`undefined`). A function the front end knows when
the script is built — handed to a parameter, kept in a `const` — is never a number: its calls
are calls of its body, inlined or called as any function's.

A call through a number is a `Call` of a *dispatcher*, a function the front end made for each
shape of call (what it is handed, in order, and what it gives): its first parameter is the
number, the rest are the call's arguments, and its body is a `switch` on the number with a
case for each function kept as a value whose shape fits, each calling that function and, when
the call gives something, returning it. A number no case has (0) does nothing and gives 0. The
`fn` marks are how the front end knows which functions to give cases: one whose number
nothing reachable holds is left out.

A dispatcher is lowered where it is first called, and with it every function among its cases,
which may be before a variable one of them uses is declared — a field of an instance the
program makes later. A backend makes a variable where it is first used, and its `declare`
then sets that one.

### Closures

Since version 24, a function kept as a value may use variables of the function or the block it was written in.
Nothing of it is new to a backend: it is arrays and statements the front end writes (`compiler/closures.ts`).

- **An environment** is a row of a pool of arrays the program has (1 023 rows): a variable a kept function uses is a
  cell of an array of its own at that row, and the block it is declared in makes a row each time it runs (a `declare`
  of a variable holding the row, the value of a call of `(make an environment)`). The `let` of a `for` gets a new row,
  a copy of the last, at the end of each turn, as JavaScript makes one.
- **A closure** is a row too: the function's number and the row it was made in. Its value is the row, 1 to 1 023; a
  function that keeps nothing is `1 048 576` plus its id, as before but moved out of the pool's way. A dispatcher
  starts by taking a row apart — the function to run and, as that function's last parameter, its environment — and a
  function reaches the variables it keeps through that parameter, a `parent` cell for each scope further out.
- **Counting.** Each row has a count of what holds it — variables (`held`), cells of arrays, environments around
  another — kept by the statements that store into those (one more for the new value, one fewer for the old). A row
  whose count reaches 0 is queued, and the program's next `sleep` gives back every queued row still at 0, with what it
  held. A closure only just made, on its way into a variable, is never given back under it. Parameters and a call's
  result are not counted: they live no longer than the call. A function that calls itself may not declare a variable
  a kept function uses.

### Recursion

```
FuncDecl { …, recursive: true }
Call     { …, fn, saves: { vars: string[], arrays: string[], within: "fill" } }
```

Since version 11. A function's cells are the program's own, one of each, so a function that
comes back into itself would write over what its outer run still needs. `recursion.ts` — a
pass over the IR, after the numbers are typed and the program has been checked as the
script wrote it — finds the functions on a cycle of the call graph (Tarjan's components
over `Call.fn`; a self-edge counts), marks them `recursive`, and makes three things true of
each. A function off every cycle, and the program's body, are left exactly as they were.

- **A call that may come back is a statement of its own**: `{ kind: "call" }` with a
  `Call` whose `fn` is of the same cycle, never inside an expression. `fib(n - 1) +
  fib(n - 2)` is two call statements and an addition of their `result.decl`s. A backend
  computes an expression through temporaries no frame knows of, so nothing may be half
  computed when such a call is made. What JavaScript evaluates before the call is evaluated
  before it still: an operand to the left of one is declared into a temporary first
  (`(kept)#r…`), unless it is a constant or a variable of the function's own, which comes
  back with the frame. `c ? f(x) : 0` becomes an `if` around an assignment (`(chosen)`),
  `a && f(x)` a chain of `if`s over one boolean (`(so far)`), and a loop whose condition holds
  such a call a `while` without a condition whose body begins by working the condition out
  and leaving on it — a `do` through a `(first turn)` flag, so that `continue` still comes to
  the check. An inlined call whose body holds such a call is taken out the same way, whole.
- **Such a call says what to keep** — `saves`. `vars`: every variable of the function it is
  in (parameters, locals, the parameters and results of what is inlined in it, other calls'
  results, the temporaries above) but this call's own result and the made texts of an inlined
  call that holds no such call, which are done with where it ends. `arrays`: the growing arrays
  declared in the function. A local function in `Program.functions` names the variables of the function it is
  written in: a call of it leaves those out (they are the same run's), and a call it makes that runs the other
  function anew lists them. `within`: the function's name, for the words of an overflow. A
  backend, in this order: works out every argument; puts on the stack where the function
  returns to, the `vars` (a cell each, three for a unit or a made text) and the `arrays`' handles (four
  cells each), and sets those handles to "no block"; sets the parameters; runs the body;
  gives back to the heap the block each of the `arrays`' handles now holds — the inner
  run's — and takes everything back; copies the result. A variable the lowering has not met
  a declaration of yet has no cell and is skipped: it is set before it is read.
- **An array declared in a recursive function grows** (`dynamic`), whatever it was, so that
  a run has its own by keeping a handle and not the cells.

The stack is one array for every program and every player — such a function never sleeps,
so nothing is on it when a frame ends — of as many frames of the largest `saves` in the file
as the depth allows: the IR file's `stack`, written only when the map's script settings
differ from `STACK_DEPTH` (1 024) and something recurses. What is counted is calls, not
cells: a `saves` call met at that depth says so in the game (*stack overflow in fill, line
12*), empties the stack and ends the program for good (for that player, in a per-player
program); the interpreter records a fault at the same call and ends the program the same
way. Arrays whose handles were on the stack then keep their blocks: the heap loses them.

The lowering cannot use an `EUDFunc` for these — it keeps one return address, and is not
there to be called until its body is whole — so a recursive function is triggers of its own
in a scope apart, ended by a trigger whose next-trigger field is the return address; the
address is kept a second time in a variable, since a frame can write a variable out in two
triggers and reading the field back would cost thirty. The interpreter runs the body of a
`saves` call apart from its caller (`ProgramRun.drive`), because a thousand calls deep
would otherwise be ten thousand frames of JavaScript's own stack.

What cannot recurse: a function that sleeps or holds an `edge` (it is not a called function
at all, and the front end says so when the inlined copies reach sixteen deep), and a
`unitLoop` holding a `saves` call (the scan's place in the unit table is the lowering's
own), nor a `textLoop` holding one, for the same reason. A function that calls itself on
every path is an error too.

**Texts in a frame.** A function that calls itself may hold texts. A made text among a
call's `vars` is three cells of the frame — where it is, its block, its length — and once
they are on the stack the variable holds *no block* for the length of the call, as an
array's handle does, so that the inner run's first text gives nothing of the outer run's
back. When the call returns, the block the inner run left in the variable goes back to the
heap, and then the three cells are the outer run's again. A text kept as its id is one
cell, as a number is. The pass takes a call that may come back out of a text as it does
out of any expression: a `textCall` of such a call becomes the call as a statement and a
`textVar` of its result (looked at, so copied where it is kept — the result keeps its
block until the next return, as it always does), and the numbers, conditions and texts
inside a text are rewritten in place.

**A text through a called function.** A `FuncDecl`'s parameter or result may be a `text`.
A call works every argument out first; a text argument is a copy of its own by then (what
it is made from may be the parameter itself). Setting the parameter gives back what it held
from the call before. The function's result moves to the call's own result variable, from
where a `textCall` takes it; a text result is not reset when a call starts.

### Errors

```
Program { …, errors: { thrown: "(error thrown)#…", message: "(error message)#…", names: "(error classes)#…" } }
Stmt    { kind: "try", body, catch } | { kind: "throw", rethrow? } | { kind: "uncaught" }
```

Since version 22. A program that throws or catches anything has `errors`: two of its variables, both `shared` and
declared at the start of its body, that hold the error *in flight* between a `throw` and the catch that takes it.
`thrown` is the code of its class — 0 when nothing is in flight; 1 `Error`, 2 `RangeError`, 3 `TypeError`; 16 and up
the program's own classes, in the order the front end met them — and `message` its message, a made text. `names` is
an array of texts, the classes' names by code, which `uncaught` says. No error is ever in flight across a frame, so
one of each serves every player and every task. A class's own fields (`need` of `class OutOfGold extends Error`) go
through variables of the program the front end makes, one for each name and kind; a backend knows only the two.

- **`throw`** jumps to the nearest `try`'s `catch` in the body being lowered. Inside a called function with no `try`
  around it, it jumps to the function's end: the function returns at once, the error still in flight. A call of a
  function that may come back so — one that throws, calls itself, or calls one that may — is followed by a look at
  `thrown`, and on anything but 0 it goes on in the same way, before its result is used. The statements before a
  `throw` are the front end's: the message, the fields, and `thrown` last. `rethrow`: the error is one a catch
  took, thrown on, so the line it came from stays the first throw's.
- **`try`**: the first statements of `catch` are the front end's — copies of what the body reads (`e.message`,
  `e.name`, a field, the code for `instanceof`), then `thrown` set to 0 — so an error thrown and caught inside the
  catch changes none of them. `break`, `continue` and `return` leave a `try`'s body as they leave a block.
- **`finally`** is not in the IR. The front end copies it before every `break`, `continue` and `return` that leaves
  the try, after the try, and inside a `try` around the whole whose catch puts the error in flight aside, runs the
  finally, puts it back and throws on (`rethrow`). A copy that may throw sets `(left the try)` first, and the `catch` of
  every `try` it stands in and leaves begins by throwing that error on.
- **A stack that runs out** (*Recursion*) is a `RangeError`, "Maximum call stack size exceeded", thrown where the call
  is, before anything of it is kept, when the program has `errors`. Without them it ends the program as before.
- **`uncaught`**: the front end puts the program's body and every task's body inside a `try` whose catch is this, and
  each handler of an event that runs within the frame inside one of its own. It says the error in red — the class's
  name, the message and the line it was thrown at, as the game's own faults are said — and sets `thrown` to 0. A
  program or a task then ends; a listener goes on, only that turn of the handler given up.

**`taskHandle`** (a number) is the number of the task it runs in, as `start` gave it, or 0 in the program's own turn.
The front end keeps a task's error by it, so that an `await` of the task throws it (arrays named `(task errors …)`, a
cell for each slot of each start).

A `parallel` branch that throws leaves its statement, and the branches still running stop where they are, as a
race's losers do. A task's error never reaches what started it.

## Texts

A text is a value, kept one of two ways, a variable at a time (`VarDecl.text`):

- `id` — the variable only ever receives texts known when the script was built, so it is one
  cell holding the text's id in the *built* map's string table (0 for the empty text, which
  the table does not hold). The front end decides this by reading the body: the first value
  and every `=` to the variable have an id, and nothing `+=`s it.
- `made` — three cells: where the text's bytes are (UTF-8, ended by a 0), the block of the
  heap it owns (0: none — the bytes are a string of the table), and its length in
  characters. A block is the heap's (*Arrays that grow*): its first cell is its size class,
  the bytes follow four to a cell, so a text of `b` bytes takes a block of at least
  `b / 4 + 2` cells (whole division). The most a made text holds is `TEXT_BYTES`, 1 023.

```
TextExpr =
  | { kind: "text", text }                              one written in the script
  | { kind: "textVar", id }
  | { kind: "textOf", array, index, asked?, at }        a cell of an ArrayDecl with `texts`
  | { kind: "textAt", addr, block, chars, index, asked?, at }   a made text kept in cell `index` of three arrays
  | { kind: "template", parts, at, label }              made: the parts one after another
  | { kind: "textTernary", cond, whenTrue, whenFalse, at, label }
  | { kind: "textSlice", of, start?, end?, one?, at, label }  characters start … end − 1; `one`: the one there, no text where there is none (`s[i]`)
  | { kind: "textPad", of, side: "start" | "end", width, with, at, label }
  | { kind: "textRepeat", of, count, at, label }
  | { kind: "textCall", call }                          a call whose result is a text
  | { kind: "built", buffer }                           what a buffer of buildText holds (version 17)
```

The first three, and a `textTernary` between such, *have an id* whatever happens in the
game (`textHasId`); everything else is made. A backend works a text out either as its id —
where only an id will do: an `id` variable, an action's text — or as a text that is
somewhere. An `ArrayDecl` with `texts` is a list of texts the script has; its `values` are
places in that list, and a lowering puts the texts' ids in the cells instead.

**Who owns a block.** A variable's text is only looked at by whatever reads it. Any other
made value owns its block until something takes it: a `declare`, an `assignText`, a
`return` or a parameter's `init` keeps the block (a variable's text is copied into a block
of the same size class first); anything that only uses the value — a comparison, a
`print`, a larger template, an action — gives the block back once it has. The variable's
old block goes back *after* the new value is worked out, since it may be made from the
old one (`s += "!"`). A `textTernary` that is not between two ids copies a variable's
text, so its value always owns. A `textCall` takes the text out of the call's result
variable, which then holds no block. A `text` result is not reset when a call starts: it
keeps its block until the next `return` puts another in it. Both backends take and give
blocks in this order, so they run out of heap at the same text; then the text is empty,
and the game says so once in red where Simulate records a fault.

**A text in the cells of arrays** (version 14) is what lets a row of an array of records
hold one. The three cells of a `made` variable are cells of three arrays instead — `addr`,
`block`, `chars`, all at one `index` — and a `textAt` reads them as a variable's are read:
looked at, never owned by the value, cells that were never given a text (0) the empty text.
Nothing but `storeText` and `releaseText` writes such cells as a text; the front end moves
them as the plain numbers they are (a sort, a pop), which moves the text with its block, and
says who owns what: before a row goes it emits a `releaseText` for each text it holds, and
where a row is copied (`filter`) it zeroes the copy's three cells and `storeText`s the
original's `textAt` into them, which makes the copy a block of its own. In the simulator
the number in the cells is a key to the text, so that what moves the numbers moves it.

**No text at all** (`undefined`, `null`) is a value of its own, the constant `NO_TEXT` in a `text`. It is what a
`textAt` gives of a cell that was never given a text or is past the end, a `textOf` past the end, and a `one` past the
text. A `textCompare` with it asks whether there is a text: it equals itself alone and comes before every other, the
empty text too, so `> ""` is "there are characters in it". Shown, measured or put in another text it is the empty one.
Whether the two are told apart is one thing for the whole map (`asksForText`): only where some program compares with
`NO_TEXT`, compares a text whose type says that it may be none (`none` on the `textCompare`), or gives undefined
itself (`told`). In any other map none is the empty text and nothing is spent on it. In the build a made text that is
none has no bytes and −1 for its characters. `asked` on a `textOf` or a `textAt` says that the script asks whether
there is one: a place past the end is no mistake then.

Every operand is worked out before anything is written, in the order written. A variable's
text used as an operand is copied when a later operand holds a call, which may give that
variable another text.

| Node | Fields | Meaning |
| --- | --- | --- |
| `assignText` | `target`, `value` | `s = v`, `s += v` (the front end writes the template) |
| `storeText` | `addr`, `block`, `chars`, `index`, `value` | the same into cell `index` of three arrays: `value` is worked out first, then the block the cells held goes back, then the cells take the text — a copy of one that was only looked at |
| `releaseText` | `block`, `index` | the block cell `index` of `block` names goes back to the heap, and the cell is 0 |
| `textLoop` | `decl`, `of`, `body` | `for (const ch of s)`: the text — a copy of a variable's — walked once, `decl` a made text of one character each turn; no `sleep` inside |
| `textLength` | `of` | a number: characters (code points), not bytes |
| `textIndexOf` | `of`, `find`, `from?` | a number: the place in characters of the first match at or after `from`, −1 for none; an empty `find` is found at `from`, or at the end when `from` is past it |
| `textCode` | `of`, `index` | a number: the character's code point, −1 past either end |
| `textCompare` | `op`, `left`, `right`, `none?` | a condition: by the bytes, which is by code point; two ids compare as numbers under `==` and `!=` |
| `textTest` | `test: startsWith | endsWith | includes`, `of`, `find` | a condition |

A `print`'s and a `template`'s parts gain `{ kind: "value", text }`. An `action` may carry
`text`, the program's text for its text field: an id goes into the action; a made text is
written over a string the build keeps for that *kind* of field (255 bytes:
`TEXT_FIELD_BYTES`) — the objectives, a leaderboard's label, a transmission — just before
the action runs, because the game reads such a string again whenever it draws. The front end
lets a made text into those actions only. A `tableWrite` of a unit type's name takes a
`TextExpr`: an id is written as it is, a made text goes over a string kept for that unit
type. In a map of our own `backend/texts.ts` does this: the text is made as any other, cut
to 255 bytes at the end of a character, and copied into a block of 256 (one for the
objectives and one for the labels in each player's run, one for each Transmission written in
the script, one for each unit type), which the statement then names: `shows`. A text of
written pieces and numbers alone keeps the action's own template, and shows whole. A `print`
at the centre whose text the line's template does not hold (a made text, a name, one that may
be past the line's `CENTRE_TEXT_BYTES`, 217) is made the same way and carries `fill`, the
statements that copy it into the game's line, run on the viewers' own computers. The places a `textSlice` is given are inside 0 … the length
already: the front end counts from the end and clamps.

### Texts put together a piece at a time

Version 17, for JSX (TrigScript 4, S2). A JSX text has conditions and loops in it, so it
cannot be one `template`; made as templates joined with `+` it would be copied whole at every
piece. Instead it has a **buffer** of its own, named by `buffer` (`jsx L<line>#<n>`): `BUILD_BYTES`
(2 047) bytes and where the writing has got to, one for the whole game. A `buildText` with
`reset` starts it empty; every other `buildText` writes its parts at the end; `built` is the
text there, only looked at — whatever keeps it takes a copy, since the buffer is built again
the next time the same JSX runs. A buffer is used up within the frame it is built in: the
front end never lets an `await` come between a JSX text's first `buildText` and its use. Past
`BUILD_BYTES` the text is cut, never inside a character, and the game says so once in red
where Simulate records a fault.

Parts gain `{ kind: "char", expr }`: one byte, the number's low eight bits — a colour code
the program chooses (`<cell color={board[i]} />`). 0 writes nothing. Simulate's log drops it,
as it drops a player's colour.

`ui.lines(player, view)` is a `start` whose body loops: when a flag of the program says the
view is stale, or 24 frames after it was last shown, it builds the view and prints `built`.
The flag is a variable declared first in the program body, set; after every statement anywhere
in the program (its tasks and its functions too) that writes a variable or an array the view
reads, the front end adds `flag = 1` (`views.ts`). A view that reads the game — units, input,
`random`, the game's tables, a function that is called — is built every frame.

## Units

Units (`UnitExpr`):

| Kind | Fields |
| --- | --- |
| `unitNull` | none |
| `unitVar` | `id` of a unit variable |
| `unitAt` | `ptr`, `epd`, `uid` — the unit three numbers name, which `unitPart` gave of one and the program kept in cells of its own. None when `ptr` is 0; re-checked before use like any kept unit |
| `pick` | `by: first | nearest | random`, `filter`, `near?`, `mouse?`, `within?` — one of the units the filter matches: the first in that order (the oldest), the nearest to the centre of location `near` by \|dx\| + \|dy\| (the first of equals), or one drawn at random; none when nothing matches. With `mouse` (a player: a slot, or 13) in place of `near`, the nearest to that player's mouse and no farther from it than `within` pixels |
| `call` | `call` whose result is a unit |
| `selected` | `index` — the unit in that slot of this computer's selection (0 is the one the panel shows), or none. Differs from one computer to the next. Since version 23 |
| `unitOrderTarget` | `unit` — the unit `unit`'s order is aimed at (the one it follows, attacks or mines), or none when the order is aimed at a place or at nothing |
| `unitMoveTarget` | `unit` — the unit `unit` was last sent toward by an order at a unit (the pointer of its movement, +0x14 of its record), or none. The game keeps it when the order ends and `unitOrderTarget` is none again, and clears it on the unit's next command. Measured in the lifted game for a worker sent at a building (2026-12-01); not yet played in Remastered |

```
UnitFilter { type?, owner?, at? }
```

`type` is a units.dat id, or 230 Men, 231 Buildings, 232 Factories (units.dat's group
flags, as a trigger counts them); `owner` a slot or 13; `at` a 1-based location whose box
holds the unit's centre, edges included. An absent part matches all, and a unit that is
dying matches nothing. Number fields: `hp` (whole points, a started point counting, as
the game shows it), `maxHp`, `shields`, `maxShields`, `energy`, `owner`, `type`, `x`, `y`,
`kills`, `orderId`, `orderTargetX`, `orderTargetY` (where the order is aimed, in pixels), `orderState`, `queuedOrders` (the orders waiting behind it that the game counts: those with a button), `morphingInto` (what an Egg, a Lurker Egg, a Cocoon or a morphing building becomes: the first build queue entry, read only under the orders ZergUnitMorph, ZergBuildingMorph and IncompleteMorphing, since a building training a unit and a worker sent to build use the entry too; 228, `units.None`, otherwise), `cooldown`, `resources`, the timers `stim` `ensnare` `plague`
`lockdown` `maelstrom` `irradiate` `stasis`, and `acidSpores` (the stacks, 0–9). A written value stops at what the game's
cell holds: 255 for a byte (kills, cooldown, timers, energy points), 65 535 for
resources, 2²⁴ − 1 hit points.

Of a hull with guns, `cooldown` is the guns' (the hull's is always 0), and a write of `cooldown`, `stim`, `ensnare`, `lockdown`,
`stasis`, `maelstrom` and `hallucinated`, a `give` and a `stop` are done to both: it is the guns that fire, at their own rate, while nothing
disables them, and for their own owner. `orderTarget` and `hasTarget` are the hull's, and the guns' where the hull's order is aimed at no unit: it fires as it drives. The rest is the hull's alone.

A unit variable is a pointer into the game's unit table with the slot's uniqueness byte
beside it: the game reuses a dead unit's slot, so the lowering checks before every use
that the slot has a sprite, its order is not "die" and the byte is the one taken with the
pointer. The unit of a `unitLoop`'s turn is there by construction and is not checked.

## Tables

```
TableCell { name, base, stride, index, key?, width: 1 | 2 | 4 | "bit", bit?, scale?, player?, special? }
```

The cell is at `base + index × stride + key`; `player` means `index` 13 is the current
player. Stored = value × `scale`. A written value stops at what `width` holds. `special`
cells have a routine of their own: `speed` (the type's flingy, read from units.dat when
the line runs, is switched to table control and given the speed, an acceleration of a
seventeenth of it and the braking distance v² / 2a), `color` (the units' palette entry
and the minimap's, 0x60 bytes on), `name` (the text becomes a string of the built map and
its id is written). `compiler/tables.ts` is the list of fields, each one played in
Remastered by Magenta's probes.

## Reads

```
{ source: "condition", record }                       what a comparing condition compares
{ source: "player", fact: "race" | "slot" | "left" | "self", player }
{ source: "supply", of: "used" | "max" | "provided", race: 0 | 1 | 2 | null, player }
```

A `condition` read carries the condition's own record with "at least 0" in it — Deaths,
Kill, Bring, Command, Accumulate, Score, Opponents, Countdown Timer, Elapsed Time (both
in *game* seconds, sixteen frames each, so about one and a half to a second of `sleep`) — and
means exactly what that condition would be asked: a group of players is the group's
figure, a unit class what the condition counts. The lowering reads the game's table
where one holds the value (a single player's deaths, kills, ore, gas) and otherwise
searches with the condition, "at least" a bit at a time from the top; either way the
result is the number for which "exactly n" would hold. `player` reads are bytes of the
player tables: race 0 Zerg, 1 Terran, 2 Protoss; slot 0 empty, 1 computer, 2 human, 3
rescuable, 7 neutral — a computer of a Use Map Settings game is 5 in the game's table (the
probe read that) and arrives as 1. `left` is 1 once a player the map's settings have as a
human or a computer is gone (slots 0–7), asked as eudplib's `f_playerexist` asks, from the
player's trigger list: the byte table at 0x581D62 reads 0 for a player who is there, but
nobody has watched it change. `self` is no byte of the game's: it is the number of the player
itself, with 13 the one the program runs for (`by === CurrentPlayer`, and `lives[CurrentPlayer]` of a
list with no cell 13). Only a program for several players has it, and the own build, which lays each
player's run out by itself, writes that player's number in its place (`backend/own.ts`, `asPlayer`).
`supply` is as the top
bar shows it — the tables hold half supplies, so used is rounded up and the others down —
for one race, or for the race the player plays (`race` null), 0 when the slot plays none.
In these two `player` is a slot or 13, the player the program is running as.

## Input

```
{ source: "key", key, player }                          1 on the frame the press arrives
{ source: "click", button: "left" | "right" | "middle", player }
{ source: "mouse", axis: "x" | "y", player }            map pixels
{ source: "chat", pattern, capture: number | null, player }
{ source: "sync", slot, player }                        what syncSend sent from player's computer, + 1, on the frame it arrives; 0 or 0xFFFFFFFF otherwise
```

What a player does happens on one computer; two euddraft plugins the build adds bring it to
all of them in step, and the IR file's top-level `input` is what they are set up from
(`compiler/input.ts`):

```
input: {
  keys: string[], buttons: string[],          what is asked for, each once; an index is the cell's number
  chats: { pattern, segments, captures }[],   a typed line is the first of these it fits, in this order
  unitNames?: [lowerCaseName, unitType][],    only when a pattern reads a unit's name
  qcLocation,                                 the 0-based location slot MSQC keeps for itself
  mouseBase                                   the 1-based number of the first of eight locations MSQC keeps the mice in, or null
  syncs?                                      how many sync slots, numbered across the build; MSQC sends tsin_sync<i> into tsin_sync<i>_in
}
```

`player` is a slot (0–7) or 13. A `chat` with `capture` null is 1 on the frame a line
fitting `pattern` arrives from that player; with a number, that capture's value on that
frame and 0 otherwise. A pattern's `segments` are its written text (strings, matched
exactly) and its captures (their index); a capture is `{ name, kind: "number" }` (digits,
stopping at 1 048 575), `{ kind: "word", words }` (its place in the list) or
`{ kind: "unit" }` (a unit type by name, the rest of the line); words and names match
whatever the capitals. The whole line has to fit.

The build's plugin sections, in the order they run (`buildPlugins`): **chatEvent**, with no
messages of its own — it only finds the line the local player typed and leaves its address
and length; **trigscript**, which before the triggers matches that line against the patterns
on the computer it was typed on, into a number for the pattern and up to three values;
**MSQC**, which sends those, the keys (`KeyDown(K); NotTyping`: the frame a key goes down; `KeyPress` is every frame it is down, and a tap is two or three) and the clicks
(`MouseDown(B)`) to every computer as the player they came from, and keeps each human's
mouse in a location; **eudTurbo**. Every cell is an `EUDArray(12)` or an `EUDVariable` the
lowering registers by name (`tsin_key0`, `tsin_chat_in`, …), which is how the other two
plugins' settings reach them: no death counter, switch or string of the map is used. MSQC
clears its cells every frame, so an input lasts the frame it arrives in. It makes its
command units of one unit type (58, the Valkyrie) owned by Player 12, which the map must
leave alone.

A map of our own (`compiler/backend/input.ts`, TrigScript 4, step 12) carries the same
inputs itself, with no plugin: the `input` reads become reads of cells the map's receive
pass fills before the programs' turns, from a ring of hidden carrier units a human player
(a Select and a Move to a point each send, the point the value), and a send pass after the
programs' turns (`Program.after`) queues what this computer's player did. Keys and clicks
travel as a state that is sent when it changes and paid out a frame at a time; the mouse
as a point of its own; `syncSend` leaves its value for the send pass. A typed line is read
from the game's text lines on the computer it was typed on, matched there against the
patterns, and sent as the pattern's number and its values. The trip is two frames in the
lifted game.

## Numbers

32 bits. A `number` reads them signed, −2³¹ to 2³¹ − 1; a `u32` (`VarDecl.unsigned`) from 0 up.
`+ − ×`, `& | ^` and `<<` give the same bits whichever way they are read, so neither backend
ever works a type out: `compiler/numbers.ts` does, once, over the IR the front end emitted,
and writes into each operation that cares which reading it takes. The lowering and the
interpreter agree on every case:

- `+`, `−`, `×` and unary minus wrap at 32 bits.
- `/` and `%`: signed unless `unsigned` — towards zero, the remainder with the dividend's
  sign (eudplib's `f_div_towards_zero`); `unsigned`, both sides from 0 up. A constant
  divisor is never 0 (the compiler checks); a variable divisor that is 0 in the game gives 0.
- `>>` keeps the sign of what it shifts, `>>>` fills with zeros (`numbers.ts` turns the `>>`
  of a `u32` into `>>>`). A count of 32 or more — read from 0 up, so a count below zero too —
  leaves 0, or −1 for the `>>` of a number below zero.
- `min` / `max` compare signed unless `unsigned`; `abs` is of a signed number (of a `u32` it
  is removed).
- A comparison: `unsigned` absent, both sides signed; `true`, both from 0 up — also written
  when neither side *can* be below zero, which comes to the same and costs the lowering
  nothing, where a signed order costs an addition a side (the top bit flipped); `"left"` /
  `"right"`, that side is a `u32` and the other signed, compared exactly: a number below
  zero is smaller than any `u32`. `==` and `!=` of two like sides compare the bits.
- Stored into a variable, the 32 bits are kept; a `u8` / `u16` stops at its maximum, read
  from 0 up. **Nothing below zero reaches a store that would misread it**: into a `u8` /
  `u16`, a unit's field, a table's cell, an action's variable field, `damage` / `heal`,
  `centerLocation` and `random(n)`'s bound, `numbers.ts` has wrapped a signed value in
  `max(v, 0)` unless it can see that it is never below zero — a constant, a read, a unit's
  field, an input, a `u8` / `u16`, `x & m`, `x % n`, `x / n` and `x >> n` of such, or a
  variable into which only such values are ever stored. A backend's stores are therefore
  what they were in version 5: from 0 up, stopping at the top.
- There are no casts by the time a backend sees the program: `u32(x)`, `i32(x)` and
  `x >>> 0` say how bits are read, and `numbers.ts` removes them once the operations around
  them are marked. (A `cast` node exists in `compiler/ir.ts` between the front end and that
  pass; a backend that met one would pass its `expr` through.)
- A `number` and a `u32` in one piece of arithmetic never arrive: that is a compile error.
- An action's variable `modifier` (a unit count) means that many units: the lowering does
  the action once for each, so 0 is none and 300 is 300.
- A `switch` compares bits: a case of −1 is 0xFFFFFFFF.
- **Ranges** (version 25). Any number may carry `range: [lo, hi]`: `compiler/ranges.ts` found its
  signed reading never below `lo` nor above `hi`. A backend may use it to take only the bits a
  value can have — the backend does for a product by a constant, a quotient and a
  remainder by a constant or by a variable, a shift, and a `min` / `max` / `abs` one side of
  which always wins — and may ignore it. The same pass reads a comparison whose sides are
  never below zero as `unsigned`, and turns one whose ranges settle it (wherever it is met,
  its sides doing nothing but give a value) into a constant: the program means what it did.

## Records

`ActionRecord` and `ConditionRecord` are the map's own trigger records, as
`vendor/triggers.ts` names their fields. Inside the compiler an action's `text` and
`wav` hold *local* string ids (into the compile's `strings`); the build interns the text
itself into the built map's string table (`compiler/backend/build.ts`), so a program's
strings never enter the map the user edits — or keeps a number where the script named an
index of the map's own.
