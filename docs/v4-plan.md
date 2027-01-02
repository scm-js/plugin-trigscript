# TrigScript 4 — the plan

Written 2026-10-15. Status: Part A built (A0–A5, each with its *As built*), and Remastered's
emulator read from a dump (*R0*, 2026-10-16); Part B steered by three showpiece maps
(*Showpieces*, 2026-10-16), B1 and B2 built (2026-10-16/17), and an EUD error code taken back to its line
(*EUD error code to line*, 2026-10-17); a fourth showpiece, Bad Apple, with fog of war found to work as a
framebuffer in the lifted game (*S4*, 2026-10-17); B6, fixed numbers and Math, built with a fifth showpiece, a
raycaster in the fog (*S5*, 2026-10-17); B3, functions as values, and B4, `try` / `catch` / `throw`, built
(2026-10-17); closures over locals, and the text and array methods a program was missing, built (*Closures and the
missing methods*, 2026-10-17); JSX components, functions from any file and the first two libraries, `trigscript/ui` and
`trigscript/screen`, with Snake as their showpiece (*Components, functions from any file, and the first libraries*,
2026-10-17); generics and `timers`, `signals`, `random` and `math` (*timers, signals, random and math, and generics*, 2026-10-17); a sweep of what is still missing, B9, references and values, and generators finished with `trigscript/cutscene` (*What is still missing*, *B9*, *Generators finished*, 2026-10-18). The question it answers: now that there is a
lifted copy of the game's own code (scm-sim's exact engine) beside eudplib, what does
TrigScript become if it uses the game itself as its checker, and how far can the language
go towards the TypeScript people actually write.

The plan has three parts, in the order they would be built:

- **A. The game as the checker.** Tests, the address check, desyncs, costs and the
  debugger, run in the lifted game instead of (or beside) the simulator.
- **B. The language.** `async`/`await`, events, function values, `try`/`catch`,
  `Local<T>` and `sync()`, fixed-point numbers, typed memory.
- **C. The game, pushed.** What a map can do with that language, one probe at a time.

A comes first because it makes every later slice cheaper to check: most of what a probe
answers today, the lifted game answers in the editor. It cannot answer everything (see
*What the lifted game cannot tell us*), so probes stay, fewer and narrower.

## Where 3.12 stands

TrigScript 3.12 compiles a `program()` to an IR, `python/trigscript.py` lowers the IR
with eudplib inside the eudplib plugin, and Save writes the built map. The language has
signed numbers, arrays and a heap, records, `Map`/`Set`, strings, classes, called
functions, recursion, callbacks, `Unit` objects, input through MSQC and chatEvent, and
`test()` blocks run by `compiler/simulateIr.ts` on the game's trigger schedule.

Two costs have stayed with every slice since 3.0:

1. **Each slice that touches the game has a probe the user plays by hand.** The probe's
   lines say "(expect …)" and a person reads them in the game. Sixteen probes so far.
2. **The simulator is a model.** It answers what it was written to answer. A read it
   does not model gives 0, and 9½ made that visible rather than fixing it.

## What scm-sim changes

scm-sim's exact engine is StarCraft 1.16.1's executable and storm.dll lifted from x86 to
TypeScript (`src/exact/`, the generated module under `data/lifted/`, never committed).
What is already measured there, and what this plan leans on:

- It plays maps as well as replays: single player, UMS, the game's own computers, and
  several people seated on one game instance (`src/exact/net.ts`). Node runs 2,200–4,100
  frames a second; a start takes 0.7 s.
- The whole of its state is one `DataView` at the game's own addresses (`LiftedGame.m`).
  Reading a variable of a built map is a read at an address.
- Snapshots cost about 45 ms and 0.6 MB each, and `rewind.ts` seeks backwards from the
  nearest one. That is time travel, already built for the replay viewer.
- Routines can be hooked by address when the module is generated (`liftgame.py --hook`),
  as the two sound routines are, and any routine can be called between turns
  (`L.callAt`), as the placement check is.
- Trigger text, countdown and outcome are read from memory (`ExactLiveEngine.triggerView`).
- **EUD, measured 2026-10-12:** extended-player Deaths *reads* work; `SetDeaths` *writes*
  past the table are refused by 1.16.1's own bounds check. So an eudplib-built map,
  which writes past the table from its first frame, does not run in the lifted game as
  it stands. Lifting that check is the first job (slice 0).

### What the lifted game cannot tell us

The lifted game is 1.16.1. TrigScript programs build for Remastered, whose EUD support
is an emulation of 1.16.1's memory, not the memory itself. The two differ in ways we
have already met:

| Probe | 1.16.1 meaning | Remastered |
| --- | --- | --- |
| Magenta 6, I | a unit's position written | ~~ends the game~~ — the dump probe (R0) wrote it alone: the game goes on, nothing moves |
| Magenta 10, 1–3 | the tile buffer written through the MTXM pointer | nothing changes on screen |
| Magenta 10, 4 | sprite image flags (tint) | ends the game |
| Magenta 6, J K | a unit's own top speed | no effect; only the type's table counts |
| Magenta 6, Y H | the cloak status flags | no visible cloak |
| Magenta 5, 9 | the game speed written | no effect |
| Magenta 7 | a key held | Remastered sends one event a press, no key-up |

Remastered's executable is packed and encrypted on disk, so its emulation table cannot
be read from the file. The user agreed on 2026-10-15 that Remastered may be taken
through Ghidra to settle rules the compiler needs, provided none of it ships. The way in
would be a dump of the running process, once it has unpacked itself, read in Ghidra; the
rules found go into the allowlist with "Remastered, disassembled" as their evidence, and
a probe still confirms each family before a library offers it. That was done on
2026-10-16 (*R0* below): the allowlist now knows, for every address, whether Remastered
lets a read or a write through, and a probe is needed only to learn what the game *does*
with it. The lifted game tells us **what an address means and what the triggers did with
it**; the dump tells us **whether Remastered allows it**; a played probe tells us **what it
looks like**. Part A turns that split
into a file (the allowlist) and a check, so the gap is seen at the line that falls into
it rather than in a game that ends.

## Principles

1. **It is TypeScript** (unchanged from the Remastered plan). A construct valid in
   TypeScript with a sensible meaning in the game works; one without says why and what
   to write instead.
2. **The simulator is the fast path; the game is the judge.** Every test still runs in
   the simulator on each compile. *Run in the game* runs the same tests in the lifted
   game. When the two disagree, that is a bug in one of them, and the Testing view says
   both answers.
3. **The allowlist is a file of facts with sources.** Every address a built map touches
   is on it with the probe and date that showed it working in Remastered, or the build
   says so at the line. An `unsafe` block can go past it, with a reason the author writes.
4. **A desync is a compile error where it can be, a test failure where it cannot.**
5. **Only verified facts ship** (unchanged). A new family of addresses still gets a probe
   the user plays; the lifted game shrinks what the probe has to ask.
6. **The engine stays behind the plugin edge.** The engine is a separate work (the
   decision of 2026-10-12): TrigScript never vendors or imports it. TrigScript uses
   `scm-sim.engine` when that plugin is installed and the person's own copy of the game is
   there, and works as 3.12 does when it is not. CI has neither, so engine tests skip
   there, as the game-data suites in scm-js do.

## Part A — the game as the checker

### A0. Spike: a built map runs in the lifted game

What it has to show, in order:

1. **A lifted game that lets EUD writes through.** The bounds check is code, and the
   lifted code is TypeScript, so patching bytes in memory changes nothing. (As built, the
   routine is replaced at run time; no second build was needed.)
2. **eudplib's output loads in 1.16.1.** Things to check: the CHK version the build
   writes, `STRx` against `STR`, anything eudplib does only for Remastered. If 1.16.1
   refuses the map, can a load-time rewrite (as scm-sim does for 1.21 replays) fix it?
3. **eudTurbo holds.** It writes the countdown to 0 after each pass; 1.16.1 sets it to 30
   before running the pass, so every frame should run (verified for 3.12's schedule).
4. **The probes run headless.** `probes/spike.ts` first, then the other fifteen. Their
   printed lines are read from `triggerView` and checked against their own "(expect …)"
   text. A probe that has no input steps can then run without a person.

Done when: every probe without input steps prints what it expects in the lifted game, and
each one that does not has a written reason (a 1.16.1/Remastered difference, or a bug).

Size: 2–4 days, most of it in scm-sim. **No release.**

**As built (2026-10-15, one day; scm-sim branch `eud-spike`, uncommitted).** Every probe
runs headless in the lifted game and says what it expected.

- **No second build of the module.** The lifted module keeps a table of the routines
  reached through a pointer, and `setEntry` replaces one at run time. The trigger loop
  reaches the Deaths condition (0x42CB60) and the Set Deaths action (0x4C6CC0) that way, so
  `src/exact/eud.ts` replaces those two and nothing is regenerated. Replays and Test Map
  never see the replacements.
- **The scenario.** eudplib writes `VER` 206, `STRx`, and an eight-byte section of
  negative length at the end. `classicScenario` writes `VER` 205, turns `STRx` into a `STR`
  of the same size with every byte past the header in place, and drops the last section.
- **Where the strings are.** eudplib counts on Remastered keeping the strings section at
  0x191943C8. Its payload is relocated against that address, and it reads string offsets
  from the four-byte table there. The game reads a two-byte table from wherever 0x5993D4
  points. `placeStrings` puts the `STRx` bytes at 0x191943C8 and a two-byte table for the
  game just below them, both pointing at the same text. Then a text eudplib writes in place
  is the text the game shows. Two layouts that seemed simpler were each wrong in one half:
  table strings came out empty under one, made texts under the other.
- **The mask rule** (Remastered's `'SC'` records, which eudplib uses everywhere). The field
  is `value & mask` and the number is `number & mask`. Set To writes the field, Add adds to
  it and drops the carry, Subtract stops at 0. A condition compares `value & mask` with the
  unmasked number. Two eudplib tricks fix this rule, and `tests/exact-eud.test.ts` holds
  both: its divide-by-four (Subtract 3 << t under 7 << t) and its text decoding (Add a key
  under 0xAA, then under 0x55, which is an exclusive or). The first rule I tried added the
  unmasked number, and every made text came out scrambled.
- **Results.** All 15 probes were rebuilt with the 3.12 compiler and run for 3,000 frames,
  1–5 s each. The runner (`scripts/exact-eud.ts`) checks every "(expect …)" by its numbers:
  **137 hold**. Of the 9 it flags, 7 hold when read by hand and 2 are one wrong
  expectation (both below). It leaves 12 lines for a person, those with words in the
  expectation (a name, "about 21"); all 12 read right. Not one address fell outside the
  machine.
- **Read by hand, and right:** numbers I, reads E and input A put words between the value
  and the bracket. The input probe stops after A, because nobody presses its keys.
- **One expectation is wrong, and the lifted game found it:** units K expects F's Marine at
  15 as the weakest of the Men. But the Zergling handed over at H is a Man too, and the
  Marines hurt it to 5 during G. A person found a first version of the same mistake on
  2026-09-18; the fix made then was never replayed.
- **Not checked headless:** made texts in the objectives, a leaderboard label and a unit
  name (strings L, M, O). The game shows them, but the runner reads only the text lines.
  Anything that needs a person (the input probe, "select a Marine") is not checked either.
- **Found on the way:** scm-sim's reader of the game's text lines missed a line identical
  to the one it overwrote ("Tick" each second, once the 13-line ring had gone round). It
  now counts the slots the ring moved over as new. That was a bug in Test Map in Browser
  too.

### A1. The address tracer and the allowlist (4.0.0)

**Tracing.** Hook the routines that run a trigger's conditions and actions. On entry, the
hook reads the condition or action record and works out the address it touches; for the
Deaths family, that is the table's base plus 4 × (player + 12 × unit). It records read or
write, the address, the frame and the trigger's own address. This costs a hook call per
condition, not a check per memory access.

**Back to the line.** A trigger address has to become an IR node, and then a line.
Candidate: `trigscript.py` records, per IR node, the eudplib objects it made; after the
build eudplib gives each object its address (`GetObjectAddr`), and the build returns a
table `{ start, end, at }` beside the map. Addresses that eudplib's own runtime touches
(the triggers rewriting each other's next pointers) are kept as their own kind, which
Remastered is known to allow.

**The allowlist.** `data/allowlist.json` in this repository: address ranges, read and/or
write, what the range is (from the disassembly), and the evidence (`"magenta 10, key 4,
2026-09-15: ends the game"`). It is filled first from Magenta's played probes and the 16
TrigScript probes, so it starts with what is already known.

**The check.** *Run in the game* traces every address the run touches and holds each one
against the allowlist:

- on the list, allowed: nothing said;
- on the list, refused: an error at the line ("Remastered ends the game on this write:
  Magenta probe 6, key I");
- not on the list: a warning at the line ("not seen in Remastered: needs a probe"). The
  map still builds.

The trace only sees code the run reached, so the check is only as complete as the tests'
coverage. A1 therefore also shows coverage: lines that ran in the game, lines that did not.

Ships as 4.0.0, the first version with *Run in the game*, because it adds a whole mode.

**As built (2026-10-15, under Node; the editor's half comes with A2).** One command does it:
`npx tsx scripts/game-check.mts probes/units.ts`. It builds the script, plays it in the lifted
game with nobody at it, prints the probe's own checks, then lists each access Remastered was
seen to refuse or ignore, or has never been seen to do, by line.

- **Back to the line** works as the candidate said, without touching eudplib.
  `python/trigscript.py`, when the build sets `triggerMap`, wraps `RawTrigger.__init__`,
  `Lowering.statement` and `EUDFuncN._create_func_body`, so every trigger is tagged with
  the statement being lowered (or the eudplib function whose body it is). It also wraps
  eudplib's module-level `_construct_payload` to log where each tagged trigger landed:
  offset, conditions, actions, origin, 400 a line. The runner turns those offsets into the
  address of every condition and action record (the payload sits at the end of `STRx`), and
  the hooks already see each record's address. Triggers eudplib made at its own import, and
  its variables (trigger-shaped, but not `RawTrigger`s), are put down as "eudplib". Only
  eudplib's start code in the scenario's own TRIG stays unnamed.
- **The trace** (`scm-sim scripts/exact-eud.ts --trace`) is one row per origin, dword and
  direction, with the union of the masks, so a check is byte by byte. A run of the units
  probe has 42,815 rows.
- **The allowlist** (`data/allowlist.json`, made by `scripts/allowlist.mts`, 191 entries)
  has three sources:
  - Magenta's catalogue: 73 entries, a verified yes counts as allowed.
  - Three failures seen in the game: unit position write ends the game; cloak bits and game
    speed writes are ignored.
  - The traces of the 15 played probes: 115 runs of bytes, the unit table folded into one
    entry per field. Each probe passed in Remastered, so what its build touches was
    allowed there. The traces come from today's builds, not the ones played, so this is
    evidence by family of address, and a probe played again settles a new one.

  The map's own memory (strings and payload) is always allowed. eudplib's walk of the
  game's heap (its trigger lists) is allowed; a line of the script in the heap is not seen.
- **What it showed with Magenta's catalogue alone** (an allowlist built without the
  probes): nearly every line of every probe touches something Magenta never verified.
  Examples are 0x6509B0 (eudplib's current-player trick, written around every action that
  takes a player), the trigger lists at 0x51A284, and unit-table fields read by unit
  loops. So the played probes are the larger part of the evidence. The check names each
  such line, and an unseen field of the unit table is one finding however many units the
  loop read.
- **Not yet:** the check sees only what the run reached (no coverage view yet), and runs only
  under Node. The editor needs scm-sim's `run` (A2) before it can show a finding at its line.
- **Found on the way:** `spawnSync` keeps 1 MB of a child's output by default, and
  plugin-eudplib's `build-map.mts` exits before a long log has gone down its pipe. It now
  writes the log to `EUDPLIB_LOG_FILE` when asked, and `build-fixture.mts` reads it from
  there.

### A2. Tests in the game (4.0.0, with A1)

`test()` blocks run in the lifted game as well as the simulator.

- **A test becomes a program.** The test body, with its world set-up, is compiled into a
  test copy of the map as one more program, and its assertions record into an array the
  runner reads from memory when the run ends. So the test runs with the game's own
  trigger schedule, unit table and rules, and no new mechanism is needed inside the game.
- **Input.** `sim.type` becomes the text a chat command carries; `sim.click` becomes the
  game commands a click sends; `sim.press` becomes a write of the key state the local
  machine reads (MSQC reads keys locally). All three need checking against what MSQC
  actually reads.
- **What the Testing view shows.** Each test gets two marks, simulator and game. When
  they differ, the view says both answers, at the frame they parted.
- **Where it runs.** In the editor through `scm-sim.engine`; the service needs a new
  method, roughly `run(map, { frames, seat, inputs, watch, trace })`, which means
  contract version 2. Locally from a terminal: `npm run test:game` in this repository,
  using `data/lifted/` when it is on the machine.

A headless run draws nothing, and is allowed from any copy that unlocks the editor
(decided 2026-10-15, see *Open decisions*).

**As built (2026-10-16).** One part of the design above was wrong and was not built: a test does
*not* become a program. A test is synchronous JavaScript that steps frames and reads between them
(`until(() => …)` among it), which cannot be compiled into triggers ahead of time. Instead the test
stays JavaScript and is handed a world backed by the game, and it runs where the game is.

- **`GameSim`** (`compiler/gameSim.ts`) has `TestSim`'s surface over a small synchronous
  `GameHandle`. scm-sim supplies the handle (`src/exact/testGame.ts`), and TrigScript never imports
  the engine.
  - Every read is the game's memory.
  - `place`, `kill`, `remove`, `give` and `move` are the game's own trigger actions, run between
    frames as a player's trigger would run them, through a scratch location (255; 254 for a
    destination) whose twenty bytes are put back afterwards.
  - `kill` is a fight, as `TestSim` has it: the game's death-counting routine (0x488AF0) is called
    first, so `by` gets the kill.
  - A typed line is the game's own chat command (0x5C). chatEvent reads it from the text lines as
    in play, and MSQC sends it on.
  - A key and a mouse button are the local machine's memory (0x596A18, 0x6CDDC0), held for one
    frame.
  - `program()` reads a program's variables where the build put them (below). Not yet: what
    another player was shown.
- **The same tests, twice.** `TestRunOptions.makeWorld` hands each test a world other than the
  simulator's. A compile also returns the script as JavaScript (`CompileResult.modules`).
  `compiler/gameTests.ts`, bundled as `dist/gametest.js` (198 KB, no TypeScript in it), runs those
  modules again beside the game, registers the tests and runs each with a `GameSim`. The game is
  put back to frame 0 before each test.
- **Where it runs.**
  - Under Node: `npx tsx scripts/test-game.mts <script.ts>` prints each test's game and simulator
    marks side by side.
  - In the editor: **Run All Tests in the Game** in the Testing view and the palette. It builds
    the map as Save does, exports it whole (a bare `.chk` has no room for what the build steps
    make), and hands it, with `gametest.js`'s text and the modules, to scm-sim's analysis page
    through the plugin's new `test()` (contract unchanged in version; `status().tests`). The page
    reads the scenario out of the map, starts it in a worker of its own with EUD let through,
    loads the module from its text and answers with the report. Each test then shows a second
    mark, "game", which turns red when the two disagree. Nothing is drawn, so under the decision
    of 2026-10-15 any copy of the game that unlocks the editor is enough.
- **Traps met.**
  - eudplib keeps the map's locations scrambled until its first frames put them right (by frame 2
    on a probe's map). So an action at frame 0 goes through a scratch location given the map's
    real bounds, read from the game once (`readLocations`), with the elevation flags cleared,
    since scrambled flags keep units out of a location.
  - The game's snapshot covers only the pages it had mapped at the start. eudplib's payload lies
    outside them, so a reset left eudplib's variables and its self-rewriting triggers as the last
    test left them, and typed lines and keys went unanswered from the second test on. The handle
    now keeps that range itself.
- **What the first run found:** a simulator bug. Kill Unit, Kill Unit At Location, a unit's
  `kill()` and hit points written down to 0 all counted a death in the simulator. The game counts
  none of them, and the editor's trigger reference, checked in the real game, says the same of
  Kill Unit. Fixed in the simulator (`World.gone(…, fought)`), with three tests corrected to the
  game's rule.
- **Checked:**
  - `probes/game-tests.ts` (time, a typed line, a key; units placed, killed, given and moved)
    passes in the game and in the simulator under Node, and through scm-sim's analysis page in
    headless Chromium (3.3 s, game start included).
  - plugin-scm-sim's bridge has two new tests.
  - **End to end in a built editor (2026-10-16):** scm-js `main` built under `/editor/` and
    served by scm-sim's dev server beside its analysis page, with the local TrigScript and
    scm-sim plugin builds in place of the released ones, driven in headless Chromium:
    1. The probe map is opened and the script written into it.
    2. **Run all tests in the game** is clicked.
    3. eudplib asks for its one-time runtime and gets it, then builds the 721 KB map in 3.7 s.
    4. The status bar says "In the game: 4 of 5 tests passed. The simulator disagrees on 1
       test." That came about 9 seconds after the click.

    The fifth test reads `sim.program()`, which the game could not answer yet, and it showed as
    meant: a ringed red mark beside the simulator's green one, and the game's reason on its own
    line in Test Results. The game's mark sits beside the simulator's icon rather than at the
    row's end, where a narrow sidebar cut it off in the first run.
- **`sim.program()` in the game (2026-10-16).**
  - The build says where every variable is when asked (the `variableMap` setting, which
    **Run All Tests in the Game** and `scripts/test-game.mts` set). Once eudplib has laid the
    payload out, the lowering works out each cell's address, and it prints them once
    `initialize_payload` has placed the payload at the end of STRx (0x191943C8 plus the
    section's length): a `TRIGSCRIPT-VARS` line, then a `TRIGSCRIPT-PROGRAM` line a program.
    The editor keeps these lines out of Output.
  - `compiler/gameVariables.ts` reads them, and reads a program's variables out of the game's
    memory by the same rules as the simulator's lookup. That covers numbers (signed, `u8`/`u16`,
    `u32`), booleans, texts of the table and texts that are made, units (null once the slot's
    uniqueness byte has moved on), fixed and growing arrays, records and lists of records, and a
    per-player program's row by player.
  - Two differences, both because the game has every cell from the start. A variable not yet
    declared reads as its zero. Of two declarations with one name, the later in the source wins.
    A list inside a list and a row of a grid are not read.
  - Traps: an `EUDArray` is a proxy of its data's EPD, not of its address (relocation mode 1, so
    `4·offset + 0x58A364`). eudplib works addresses out only while it writes the payload, so the
    lowering sets that phase again for as long as it reads them.
  - Checked: `probes/game-program.ts` (every kind above, a unit, a per-player program by player)
    passes in the game and in the simulator under Node, and so does `probes/game-tests.ts`. In a
    built editor the five tests of the end-to-end run now pass in the game: "In the game: 5 of 5
    tests passed.", about 10 seconds after the click.
  - plugin-scm-sim released 0.9.0 with the Replay view's zoom in the meantime, so `test()`
    ships in 0.10, and TrigScript's message now asks for that.

### A3. The desync detector (4.1.0)

Run two to eight copies of the game seated as different local players
(`seatPlayers`, local-player words set per copy, as `net.ts` does for multiplayer), feed
them identical turns, and hash each game's state every frame. At the first frame the
hashes differ, report the frame, the last traced trigger in each copy, and its line.

A test can ask for it: `test("shop", { players: 4 }, …)`. The Testing view then shows
"desync at frame 312, line 48: the copies took different branches here".

To check first: UMS with several people on one instance (melee is measured, UMS is not).

**As built (2026-10-16, under Node and in the editor).** The check was already done:
scm-sim's `tests/exact-net-ums` plays two people on one instance in UMS. Two parts of the design
above changed. The option is a list (`{ players: [P1, P2] }`), because a test's inputs name the
player anyway. And the hash is not the game's own.

- **Copies.** scm-sim `src/exact/copies.ts`, `copyWorker.ts` and `copiesNode.ts`: one worker
  thread a copy (one game a process), each seated as a different person, 0.9 GB each.
  - Each turn, inside the game's own request for every player's turn (`TurnFeed.exchange`), the
    copies trade what their games queued, over a SharedArrayBuffer barrier. Every machine's
    commands reach every game in the same turn, as on a real network. Before this, `TurnFeed` sent
    only the checksum command, so a typed line or MSQC's commands from the map's own code went
    nowhere.
  - After every frame the copies also trade what each was shown, so `printed(P2)` reads the same
    at every copy.
- **The digest.** One FNV word per 256-byte block of the memory every machine must hold alike:
  units, deaths, kills, resources, supply, switches, locations, the seed.
  - The game's 0x37 checksum command does not do: it is built at 0x47CC50 from a ring at
    0x65EB30, filled at 0x47CFC0, and hashed at 0x47CF10. Depending on a mode byte (0x65FBF0) it
    hashes the units on some turns and the resources, seed and frame on others. It always folds
    in a rolling chunk of the map's tile flags. It never hashes death counts. And it mixes in the
    local player (0x47CF93), so machines that agree send different bytes. Measured: deaths, ore,
    hit points, position, the seed and a switch changed at frame 40 left 80 turns of it as they
    were.
  - Two unit fields are each machine's own, found by copies in step that disagreed, and left
    out:
    - +0x87, the under-attack alert's quiet time (0x48EB30 when the owner is 0x512684, then
      0x48EAE0);
    - +0x8A and +0x8B, the minimap blink (0x48F230, 0x45F08B).
  - eudplib's payload is **watched, not compared**. chatEvent's line and the unit MSQC selects
    for this computer's player differ on purpose, from frame 2 of every map that reads input. So
    a payload difference is noted with its frame, and is reported only once what the game holds
    splits.
  - The strings are never digested: TrigScript's made text for one player is written on that
    player's computer only (`IsUserCP`).
- **The report.** At the first turn the digests differ, every copy runs the same detail rounds and
  reports the same thing:
  - the dwords, named (unit slot and field, deaths of a unit for a player);
  - each copy's lines that wrote them that turn;
  - each copy's lines that read the local machine's memory (0x512684, the keys, the mouse, the
    screen);
  - the script's variables that had come apart before, named from the build's variable map.

  In the test it fails the test at that frame, in every copy alike: "the players' games stopped
  agreeing at frame 5: deaths of unit 7 for P1 is 1 at P1's computer, 0 at P2's computer. At P1's
  computer: line 12 wrote …".
- **TrigScript.**
  - `test(…, { players: [P1, P2] }, …)` runs in one copy for each player. `press`, `click`,
    `type` and `moveMouse` with a player act at that player's copy; with none, at the first
    player's.
  - A one-game run lists such a test as skipped ("runs as a copy of the game for each").
  - `scripts/test-game.mts` builds the map again with those slots open to people
    (build-fixture's `PEOPLE=0,1`), then runs them through `runCopies` with
    `dist/gametest.js`'s `drive`.
- **Measured.**
  - `probes/game-players.ts`: a key and a line from P2's computer reach P1's, and a text made for
    P2 is seen at P2's only. 3/3 pass in two copies with no desync, beside the one-computer test.
  - scm-sim `tests/exact-copies`: a classic EUD trigger on 0x512684 splits two copies at its
    first pass, and both name the trigger.
  - A 3000-frame fight with a computer player stays in step with 2 and with 4 copies (8 s,
    3.5 GB for four).
- **The editor.** "Run All Tests in the Game" runs a test of several players through the scm-sim
  plugin's `testCopies`. The analysis page runs one copy each in workers of its own
  (`web/copyWorker.ts`, sharing `src/exact/copy.ts` with Node), and the reports merge into one
  mark (`compiler/gameCopies.ts`). The build is asked for its trigger map beside the variable
  map, so a desync names lines.
  - The copies need SharedArrayBuffer, so the page must be cross-origin isolated. COOP/COEP
    cannot do it: the page is a frame inside the editor, isolation needs the top-level page too,
    and COOP `same-origin` on the editor cuts scmjs.dev's sign-in popup off from the editor
    (it posts back through `window.opener`).
  - `Document-Isolation-Policy: isolate-and-credentialless` isolates the one document instead:
    `/play/analyse.html`, sent by the site's worker (cloudflare-link-previews
    `ISOLATED_PLAY_PAGES`) and by the dev server. Chromium 137 on; elsewhere, or without the
    header, the tests are marked not run, and the mark says why.
  - Measured in headless Chromium 153 (`web/smoke-copies.mjs`, then a built editor):
    - the editor stays as it is;
    - `postMessage`, OPFS and the moments BroadcastChannel cross the boundary;
    - replay analysis, pathing and measure still pass under the header;
    - 4/4 tests in the game from the Testing view, three of them as two copies (11 s).
- **Not done.**
  - Dwords that come apart later in a payload block already watched are not reported.
  - `sim.place` and the other actions between frames run at every copy, as a trigger for that
    player would.

### A4. What a frame costs (4.1.0)

From A1's hooks: conditions and actions run per frame, by IR node and by line. Lifted
wall time is not the game's, so the count is the measure. The editor shows it per line
like the existing hints ("~1,200 actions a frame"), and as a graph over a test's run.

Open: what count, on what machine, actually lags Remastered. A probe with a dial (run
k × 1,000 actions a frame, the user says when it stutters) gives the first number.

**As built (2026-10-16, under Node and in the editor; the dial not yet played).**

- **The count.** scm-sim `src/exact/cost.ts`. The game runs a trigger's conditions at 0x489200 and its actions at
  0x489130, each through a table of routines by type: conditions at 0x515A98, actions at 0x512800, the record in
  ecx. Those routines are reached by pointer. `installCost` therefore wraps every one of them with a count, after
  `installEud`, so the two EUD routines are counted too. It also wraps the engine's own stand-ins behind import
  cells (Center View and Minimap Ping, from `live.ts`).
  - What is not counted: a switched-off condition and an empty slot cost nothing, because the game calls nothing
    for them.
  - What is counted every time: an action that waits (Wait, Transmission) is counted on every frame it runs, as
    the game does the work every frame.
  - A check: on the units probe the tap's Deaths and Set Deaths totals agree with `EudTap`'s.
- **Records to lines.** A group function turns a record into its line, through the build's map of triggers (A1).
  `CARRY` puts a record under the line that ran just before it in the frame. eudplib's variables, its functions
  and the triggers no statement made are carried. A variable is a trigger the line's triggers jump through, so a
  line's work includes the variables it touches. Measured on `for (…) { x += 1; }`, one turn of the loop is:
  - the compare: 21;
  - `i++`: 9;
  - `x += 1`: 9 (7 of its own and 2 in the variable).

  That is 39 conditions and actions a turn.
- **What is apart from the lines (`TestCost.other`).** Records carried before any line in a frame, and records
  outside the payload, count under no line:
  - eudplib's start, once: about 82–89 thousand at frame 2 on any map, mostly payload set-up reached from the
    scenario's own TRIG;
  - eudplib's work at the top of every frame: about 580 a frame on the game-tests probe (payloadMain, ReceiveQC
    for MSQC, RunTrigTrigger), more than that probe's own lines (about 225).

  Without this split, eudplib's start was every test's peak.
- **Where it shows.**
  - `scripts/exact-eud.ts` prints the totals and the costliest origins, and writes them with `--cost=`.
    `scripts/game-check.mts` passes `--cost` through.
  - The test handle carries the tap. It is paused for a test's own actions between frames, and cleared on
    `reset()`.
  - `GameSim.cost()` reads it after each test, so `TestResult.cost` holds a series a frame and the lines by their
    peak.
  - `scripts/test-game.mts` prints each test's average, peak and three costliest lines. The copies of A3 count too.
    A merged result keeps the first copy's.
  - The editor:
    - A line that ran 10,000 or more in one frame of any test gets a hint at its end, such as "31k a frame". The
      note names the test and frame.
    - The hint shows only while the file's text is what was measured.
    - Test Results shows a "cost" row (average and peak), a graph of the frames and the three costliest lines.
- **Measured.**
  - The units probe peaks at 103,639 in one frame (frame 842): three unit-loop lines of about 30 thousand each.
  - The game-tests probe runs about 225 a frame of its own.
  - **End to end in a built editor:** a program with `for (let i = 0; i < 200; i++) { x += 1; }` every frame and
    two tests. The status bar said "In the game: 2 of 2 tests passed." about 8 s after the click. Test Results
    showed:
    - the cost row: "1,834 conditions and actions a frame on average, 1,837 at the most (frame 49)";
    - the graph;
    - the line at 1,800 a frame.

    The line's hint read "1.8k a frame" after "unrolled ×200", the same numbers as under Node. A loop with bounds
    known at build time is unrolled, so it costs 9 a turn (only `x += 1`), not 39. The graph's colour first used a
    token the editor does not have (`--accent`); it now uses `--teal`.
- **The dial.** `probes/frame-cost.ts` climbs a ladder by itself, one step every 10 game seconds. Keys: W up,
  Q down, E holds. The steps aim at 1, 2, 5, 10, 20, 50, 100, 200, 500 and 1,000 thousand a frame. Measured in the
  lifted game (`--cost`), each step lands at its target plus about 630 (eudplib's own and the program's).
  1,004,714 at the top.
  - Built to `fixtures/eud/frame-cost.scx` and copied to the Remastered maps folder (`TrigScript/`).
  - **Played in Remastered (2026-10-16, single player, Fastest):**
    - steps 1–9, up to 500 thousand a frame: no visible effect;
    - step 10, a million: the screen flickers slightly, enough to distract, and the game does not slow.

    So the budget is 500 thousand a frame, about 12,800 turns of a plain loop. The editor's hint starts at 10,000 a
    line (2% of it). The cost row and the hint's note give a count as a share of the 500 thousand.
    - Steps 11 and 12 were added (2 and 5 million; measured 2,000,640 and 5,000,643) and played the same day:
      - 2 million: the flicker, no slowing;
      - 5 million: the game slows.
    - The machine: AMD Ryzen 9 7900X (12 cores, 4.7 GHz), a fast one. A slower computer reaches each step sooner,
      so the budget stays at 500 thousand and the note says it was a fast computer. Remastered 1.23.10.13515.

### A5. The debugger in the game (4.2.0)

9½'s debugger gets a second backend.

- **Variables** are read from memory: the build's address table (A1) knows where each
  `EUDVariable` and array lives.
- **Back as well as forward.** `rewind.ts` keeps a snapshot every N frames; a step back
  restores the nearest snapshot and plays forward to the frame.
- **Watchpoints.** "Stop when this changes" compares a dword once a frame, which is cheap.
- **The game beside the code.** scm-sim renders the frame the debugger stands at.

**As built (2026-10-16, under Node; the editor end to end below).** There was no first backend: 9½ was never
built, and 3.11.0 became the Korean release. So this is the debugger itself, with the game as its only backend.
It also does not stop a running game. A test is synchronous JavaScript and a frame is the game's trigger loop run
to its end, so neither can pause in the middle. Instead the test runs once with everything it did written down,
and the debugger walks the record.

- **The record** (`compiler/gameDebug.ts`, `RecordingHandle`). It wraps the host's test handle for one test, and
  writes down each frame of the run:
  - *Steps.* scm-sim's cost tap now also says each record as it runs (`CostTap.trace`), with the line A4's grouping
    gives it. Records of one line in a row make one step. A loop's turns come out as its lines over and over.
  - *Writes.* `EudTap.listen` now says what a dword held before. Every dword of the script's memory a step changed
    is kept with its value before and after. "The script's memory" is the start of `STRx` to the end of the payload:
    variables, arrays, the heap, made texts and the string table. With both values, a step back puts writes back,
    so it is as quick as a step forward.
  - *What no record said.* At each frame's end the memory is compared with the record's copy. A difference becomes
    the frame's last step ("the game itself"), so the copy cannot drift. None has turned up on the probes.
  - *The test's line* that asked for the frame. This is read from V8's call sites, not from stack text: under Node
    with source maps, formatting a stack every frame cost ten times what the game did. That took a 216-frame
    record from 4.6 s to 0.5 s.
  - *What was shown* on the text lines.
- **Pictures.** These stay on the host's side and are never sent with the record:
  - The handle can now keep the game and put it back (`keep()` / `restore()`): the engine's snapshot plus the
    payload range it does not cover.
  - A game is kept every 48 frames, and when the kept games pass 256 MB, half go and the spacing doubles.
  - `GameSim` now tells the handle of its own writes between frames (`wrote()`: keys, the mouse, a scratch
    location, hit points), and the recorder keeps those with the test's actions, typed lines and calls.
  - A picture of frame F is then the nearest kept game, those things done again at their frames, and the frames
    played. Mid-frame it is the frame before's end.
  - The analysis page holds the run in a session (`scmjs.sim.debug`, `picture`; the plugin's `debug()`). The
    viewer page starts the same map the same way and draws a kept game put back over it (`scmjs.view.debug`,
    `show`). It refuses one whose frame-0 state differs.
- **The walk** (`compiler/debugModel.ts`, `DebugCursor`):
  - a line or a frame, either way;
  - continue to a breakpoint or a watched variable's change, either way;
  - the variables at the cursor, read as `sim.program()` reads them, over the record's copy of the memory;
  - what each line wrote in the frame so far.
- **In the workspace** (`debugger.ts`):
  - *Starting.* *Debug this test in the game* is on each test's row in Testing, and *Debug Test at Cursor* is in
    the palette and the editor's menu. A failed test opens at its failure.
  - *The Debug view* has a bar of controls, a timeline (the frames' cost, breakpoint hits in red, shown text in
    gold; click or drag), the variables (changes in gold, an eye to watch one), the frame's steps, and the game
    with its text lines.
  - *The editor* shows breakpoints in the margin (F9 or a click), the line about to run and the test's line lit,
    and beside each line run in the frame, the values it wrote.
  - *Keys:* F5 and F6 continue forwards and back; F10 and F11 step a line and a frame, with Shift for back;
    Shift+F5 stops.
  - The marks show only while the script is the text that was run.
- **Found on the way:** the build's variable map crashed on any program with a loop over units (`LoopUnit` has no
  `decl`). Fixed in `trigscript.py`. The units probe could not run in the game before this.
- **Measured** (under Node, `scripts/debug-game.mts`, `probes/game-debug.ts`): recording costs about 2.5 ms a
  frame, kept games included.

  | Test | Frames | Steps | Writes | Record | Time |
  | --- | --- | --- | --- | --- | --- |
  | waves | 216 | 268 | 121,213 | 1.7 MB | 536 ms |
  | the failing test | 146 | 183 | 96,936 | 1.4 MB | 349 ms |

  Most writes are eudplib's own. A picture takes 45 ms (played on from the last) to 110 ms (from a kept game).
  At six frames of each test, both ways, the picture's memory was what the record said, and the variables read
  from each agreed.
- **End to end in a built editor (2026-10-16).** scm-js `main` was built under `/editor/` with scm-sim's dev server
  beside it and the local plugin builds, on `probes/game-debug.ts`.
  - *Debugging the failing test* took about 11 s from the click (the eudplib build was 3.4 s of it) and opened at
    frame 146: "failed: expected 0, got 5".
  - *Keys:* every key moved the cursor as it should. F6 with `wave` watched stopped at "wave changed: 2 → 3", then
    at "1 → 2".
  - *Breakpoints:* a click in the margin set one, and F5 stopped before its line.
  - *The picture* was drawn in the game column. The two workers' frame-0 states matched.
  - *Picture latency:* 210–250 ms a move, 60 ms of it the debounce.
  - *Fixed in that run:*
    - The view's frame was made inside a detached box and never loaded. It now lives in an overlay over the game
      column.
    - The keys stopped after a click in the view or the timeline.
    - The panel is now made 340 px tall for a session.
    - A second backwards continue on a watched variable stood still.
    - A passing test opened on frame 1, where no line runs.
  - *Seen:* the simulator and the game disagree on this test (6 Zerglings at Home against 5). That is the kind of
    finding A2 was for.
- **Not done:**
  - The picture's camera stays where the viewer put it first.
  - A test of several players. The debugger runs one game.
  - Units are known only by their slot: the record keeps the script's memory, not the unit table.
  - Conditional breakpoints, hover values, a call stack. The stack's frames are cells too, so the record has
    them, but nothing reads them yet.
  - On a copy that may only watch (StarEdit's download), there is no picture: a picture of a map's run is the map
    played. Everything else works.

### R0. Remastered's emulator, read from a dump (2026-10-16)

Asked for on 2026-10-16 ("start with the Remastered dump"), before B1, so that the
allowlist stops saying "not known" for most of the game.

- **The dump.** Remastered 1.23.10.13515, the 64-bit executable, in a single-player game
  on an EUD map. A small read-only dumper (Windows Python, `ReadProcessMemory`) wrote the
  executable's image and every readable region of the heap (2 GB). Its code section is
  encrypted on disk and plain in memory. The dump, the tools and everything read from it
  stay in a private folder outside every repository.
- **What Remastered's EUD support is.** An emulator object, reached from one global,
  holding a tree of 12,290 *regions*: each a 1.16.1 address range, a class (34 of them,
  each with its own read and write) and the game's own object behind it. The Deaths
  condition and the Set Deaths action look the address up; a dword in no region, or one
  whose class refuses it, ends the game. The object tables (1,700 units, 2,500 sprites,
  5,000 images, 100 bullets, the order queue) are a region per object. Writes are checked
  before the class sees them: unaligned dwords are split, a flag makes a region's writes
  accepted and dropped, and the mask is applied as A0 found by trying
  (`(old & ~mask) | (op(old & mask, value & mask) & mask)`).
- **Run, not read.** Rather than read 34 classes of decompiled code, the emulator itself was
  run under Unicorn from the dump: the image at its own address, heap pages mapped from the
  dump when touched, the game's main thread block for its thread-local data, and Windows
  stood in for (locks, the heap; the one other call is `GetKeyState`, for the keyboard
  region). Every dword of every region (the object tables sampled at four objects) was read
  and then written through Remastered's own entry points, and the memory before and after
  compared: 1,581,605 dwords in 20 minutes. A write lands in **the game's own object**, in
  **memory the emulator keeps beside it** (read back, never used by the game), or nowhere.
- **Pointers are typed.** A unit's pointer fields (+0x00, +0x04, +0x14, +0x5C order target,
  +0x68 … +0x11C) take the address of a unit and set the game's real pointer; +0x0C takes a
  sprite. Anything else written there is kept beside the game. So "make this unit target
  that one" works through memory.
- **Fields that end the game when read:** unit +0x74, +0x78, +0x88, +0xB0–0xBC, +0xF0,
  +0xF4, +0x100, +0x108, +0x10C, +0x130–0x148; and most of the block from 0x6D1200.
  Writes to the terrain buffers behind the tile pointers are dropped, as Magenta probe 10
  found by playing.
- **The probe** (`probes/remastered-dump.py`, played 2026-10-16) took Magenta's `nudge`
  apart: A, B (a unit's X, then Y) and C (its sprite's X and Y) went through with nothing
  seen to move; D (a read of unit +0x74) ended the game, as the dump said, with "EUD ERROR:
  0xFFA632E3", which is 0x0059CD1C with its bits flipped. **The error code is the refused
  address**, so a line can be named from it. Probe 6's "a position write ends the game"
  was wrong; what ended it is not known.
- **In the allowlist.** `data/remastered.json` (1,285 entries: addresses, widths, verdicts,
  notes; no code or bytes of the game) is the fourth source of `scripts/allowlist.mts`,
  each entry `from: "dump"`. What was played wins over it byte by byte; where they differ
  it is "played: ignored, dump: allowed" (the write reaches the game and nothing visible
  happens), never the other way. An address no region covers is `outside`: the game ends.
  The units probe's trace now has no finding at all, where before most unit fields were
  "not known". `verdictOf` indexes entries by 256-byte block (190 ms for 42,745 rows).
- **Still open:** the keyboard region (filled from Windows on each read, so local by
  construction); images, bullets and orders were sampled at objects not in use; the
  error-code-to-line feature; the dump is one build, so a Remastered patch means a new dump
  (the tools take an hour end to end). Ghidra's project of the dump exists for B7's struct
  names.

## Part B — the language

Each slice states what changes in the IR, the simulator and the Python, and has a probe.
After A2, a probe without input steps also runs headless, and the user plays only what
needs Remastered's answer.

### B1. `async` / `await` (4.3.0)

The biggest change to the model since 3.0. Today a `sleep()` may only stand in a
program's own body or in an inlined function; a called function never sleeps.

```ts
async function wave(n: number) {
  createUnit(P8, units.ZergZergling, n * 4, locations.Gate);
  await until(() => countUnits(P8, units.ZergZergling) === 0);
  print(`Wave ${n} cleared`);
}

program(async () => {
  for (let n = 1; n <= 10; n++) {
    const done = await Promise.race([wave(n), sleep(seconds(90)).then(() => false)]);
    if (done === false) defeat();
  }
});
```

- **A task** is a frame record on the heap (its locals, and which `await` it is parked at)
  plus a resume point. The lowering is the one 3.0 uses for a program's top-level
  `sleep`, a switch on the resume point, applied to every `async` function.
- **The scheduler** keeps the live tasks in a list on the heap, and each frame runs every
  ready one until it awaits or ends. A `program()` is a task, so its meaning does not
  change.
- **What can be awaited:** `sleep(…)`, `until(() => condition)`, any `async` call,
  `Promise.all`, `Promise.race`, `Promise.any`.
- **Generators** (`function*`, `yield`) use the same machinery, for wave scripts and
  for anything that hands out one step at a time.
- **Recursion with `await`** — the frame is already on the heap, so the recursion stack
  of slice 8 may not be needed for an async function. To decide while building.
- **Errors:** `sleep()` outside an `async` function stays an error, with a fix that adds
  `async`. An `async` function that never awaits is a hint.

Open: whether `Promise.race` cancels the tasks that lost. JavaScript does not cancel
them, and a wave that keeps running after its race was lost is rarely what the author
meant. See *Open decisions*.

**As built, first part (2026-10-16, under Node and in the lifted game; branch `b1-async`).**
The design above was built in a smaller form. No task lives on the heap: every task is
known when the script is built, so its place and its wait are two cells, like a program's.

- **An async function is inlined where it is awaited.** A function that sleeps has been
  inlined since 3.0, so `await wave(n)` puts `wave`'s body in the program. Where it waits,
  the program waits. `await f()` reads as `f()` in the front end. The type checker's
  awaited type gives a call's kind, so `Promise<number>` is a number. An async function is
  never one called copy.
- **`until(test)`** is `while (!test()) sleep(frames(1))`. It asks once at once, then once
  a frame, and goes on in the frame the answer is true. A condition (`until(bring(…))`)
  is taken as it is. No new IR.
- **`Promise.all` / `race` / `any`** are the one new statement, `parallel` (IR 15). Each
  item is a branch, and each branch is a coroutine of its own: its state and wait cells
  (rows of twelve in a per-player program), its own jump table, and its own frame end. A
  branch's `sleep` parks that branch alone. The program waits at the statement through a
  resume point of its own, and the statement *is* that point: the first frame falls into
  it and later frames jump to it. There, each branch that has not ended goes on, in
  order. `all` goes on when every branch has ended. `race` goes on at the first one, and
  the others are set to "ended". `any` is a race, since nothing in a program fails. An
  item may be an async call, `sleep()`, `until()`, another `Promise.all` / `race`, an
  async arrow called where it is written, or any of these with `.then(() => value)`.
  `const v = await Promise.race([…])` keeps the winner's value: each branch sets a
  variable as it ends, and only the winner gets to the end.
- **The lowering.** `python/trigscript.py` gained a `Coroutine` (state, wait, resume points,
  frame end). The program's frame is the first coroutine, and a branch is another, lowered
  with the same code. The simulator runs each branch as a generator of its own and hands
  up any body run apart (recursion) from inside a branch.
- **What is said.** In an async function, a promise nothing awaits is an error that names
  the `await` to write. Without async, an async call says to make the program async.
  `sleep()` on its own in a program that is not async still pauses, as in 3.x. A race
  whose value is kept and has a branch without one says to add `.then(() => …)`.
  `Promise.all` has no value yet. `await` inside a loop over units or a text is refused,
  as `sleep` is.
- **Checked.** `tests/async.test.ts` (12) and two eudplib build fixtures (`tasks`,
  `tasksPerPlayer`). `probes/game-async.ts` runs in the lifted game and in the simulator,
  and both pass all three tests at the same frames: the branches side by side, `until()`
  in the frame its answer turns, a race's value and its losers stopped, and a wave whose
  Zerglings the test kills. Cost: a waiting `Promise.all` of two branches is about 60
  conditions and actions a frame.
- **Decided while building, confirmed by the user (2026-10-16):** a race's losers stop where they
  are. JavaScript does not cancel them, but here a branch is a fixed pair of cells, so a
  race met again in a loop could not run a second copy beside the first. Stopping is also
  what the plan's own example means. (Open decisions, below.)
- **Not yet** in the first part: starting a task and leaving it running, generators,
  `const [a, b] = await Promise.all(…)`, async methods, a parameter for `.then`'s
  function, recursion through `await`, the hint for an async function that never awaits.
  All but recursion are the second part, below.

**As built, second part (2026-10-16, under Node and in the lifted game; branch `b1-tasks`).**

- **Tasks: `start()`, not `spawn()`.** Scripts already call their own wave functions
  `spawn` (the guide's examples do, and so do the tests), so the library's name is
  `start`: `start(wave(3))`, `start(async () => { … })`, and `void wave(3)` as JavaScript
  leaves a promise nobody keeps. A bare `wave(3);` in an async function stays an error,
  which now names both `await` and `start()`.
- **No heap after all.** A task is not a frame on the heap. Each `start` is a body of its
  own, inlined once, with `max` slots (16 unless `{ max }` says, up to 255). A slot is a row
  of everything the body declares (`VarDecl.task`, `ArrayDecl.task` in IR 16), the same
  rows a per-player program has, one level down. In a per-player program they are rows
  within each player's. The arguments are worked out at the start, and the parameters
  are always copies, never the caller's variables. A start with every slot running starts
  nothing, and the game says so once.
- **When a task runs.** It starts in the frame it is started in, once the program has
  given the frame back. After that it goes on every frame after the program's turn, by
  start and then by slot, and it runs on after the program ends. A task started during
  the tasks' turn gets its first turn in the same frame: the slots are gone through
  again. Each start keeps a count of its running tasks, so a start with none costs a few
  conditions a frame, and the slots after the last running one are not looked at. That
  took the probe from about 7,700 conditions and actions a frame to about 1,000.
- **A Task.** `start()` gives a number:
  `slot | start << 8 | generation << 16`. `t.running`, `t.cancel()` and `await t` work
  through it, and a number of a slot that has been taken again finds nothing. A task
  that cancels itself stops at its next wait.
- **What is refused.** A task that reads a variable of the task it was started from is
  refused, because which of that task's copies it would find is not settled. So is a task
  closing over a variable that the loop around the `start()` changes (JavaScript gives
  each turn its own). A function that starts a task is never one called copy. A function
  that starts itself, directly or round about, is the inline limit's error, and the
  message now says to write it as a loop.
- **Generators** are walked by `for…of` (`for await` for an `async function*`). The
  generator's body is inlined, and at each `yield` sits a copy of the loop's body. The
  loop variable is what was yielded: a value the script knows stays one, as in an
  unrolled loop, and anything else goes in a variable of that turn. `continue` goes on
  after the yield, and `break` leaves the generator. A generator kept in a `const` and
  stepped with `.next()` is not supported, nor is `yield*` or a `return` in the loop's
  body. Each says so.
- **The rest.** `const [a, , c] = await Promise.all([…])` gives each name its item's
  value, set as the item ends. `.then((k) => …)` is handed what the promise gives. A
  class may have async methods. An async function that never awaits gets a hint on its
  name. Unrelated, but met on the way: a loop that has a `break` or a `return` in it is
  no longer reported as freezing the game.
- **Recursion through `await`: decided, not built.** An async function that waits keeps
  its place where it waits, one place for each copy, so a call of itself would need the
  whole chain of places kept and brought back. A loop does the same job, and the error
  says so.
- **Checked.** `tests/tasks.test.ts` (15) and three eudplib build fixtures (`started`,
  `startedPerPlayer`, `generators`). `probes/game-tasks.ts` (4) and
  `probes/game-generators.ts` (3) pass in the lifted game and in the simulator at the
  same frames. Every older game probe still passes.

### Classes from any file (built 2026-10-16, between B1 and B2)

Asked for while S2's Tetris grew a library (`probes/lib/unit-screen.ts`): a class declared at
the top of any of the script's files is the program's wherever a program makes an instance of
it, with no `game()` around it, and stays an ordinary class when the script is built
(`const AT_BUILD = new V(21).double()` beside `new V(n)` in a program).

- **Planned as a game function is** (`hoist.ts#planClass`): its parameters and variables are
  the game's, and what its field values and bodies compute when the script is built is
  hoisted. The emitter adds `__class(C, { at, pos, hoisted })` after each such class, so the
  run hands its own file's values — its imports, its constants — to the lowering.
- **In a program**, a script class is never hoisted (`new C(1)` is an instance, whatever its
  arguments). Before the program's first statement the lowering declares every script class
  the program names, the ones they name and extend, and those of the `game()` functions it
  calls — their static fields — then walks their bodies in their own files.
- **Errors wait for use:** a class only ever used when the script is built reports nothing.
- **The rules of a program's class still hold:** an array field has its first value where it
  is declared, a field holds no build-time object, and an action's player and location are
  known when the script is built — so the unit screen takes them with each `draw(board, look)`.
- Checked: same file, another file with its own imports, `extends` across files with a static
  field, a class used at build time and in a program, errors only where used; Tetris's
  `UnitScreen` follows the board in the lifted game as the function did.

### B2. Events (4.4.0)

```ts
on.created(units.TerranMarine, (u) => { u.energy = 50; });
on.died({ owner: P8 }, async (u) => { await sleep(frames(24)); createUnit(P8, u.type, 1, locations.Spawn); });
on.order(units.ProtossHighTemplar, orders.CastPsionicStorm, (u) => …);
on.chat("-give {n}", (p, { n }) => …);
```

- **created**: eudplib's `EUDLoopNewCUnit` walks the units made since the last frame.
- **died**: a unit is kept in a table by the identity 8½'s unit keys already use (pointer
  plus the slot's use count, which the leftovers probe showed holding in the game) and is
  found gone when its slot no longer matches. Who killed it: scm-sim's analysis found a
  killer's kill count rises one frame before the victim leaves the lists, which may give
  `u.killedBy` on the same rule. That needs its own check.
- **order**: compares each unit's order with the last frame's; the cost is a scan, and the
  hint says so.
- A handler is a task (B1), so it may await.

**As built, first part (2026-10-16, under Node and in the lifted game; branch `b2-events`).** `on.created`,
`on.died`, `on.chat` and `on.key`; `on.order` and who killed a unit are the second part.

```ts
on.created(units.ZergZergling, (u) => { u.energy = 50; });
on.died({ owner: P8 }, async (u) => { await sleep(seconds(2)); createUnit(P8, u.type, 1, locations.Spawn); });
on.chat("-give {n}", (p, { n }) => setResources(p, "add", n, "ore"));
on.key("F2", (p) => print("Help", { to: p }), { from: P1 });
```

- **A listener is a task.** Each `on.…` is a `start` of one slot whose body is `while (true) { sleep 1; … }`,
  inside an async program, as `ui.lines` is; it gives a Task, so `cancel()` stops it. The first turn only waits:
  a listener hands on what happens from the next frame, as a JavaScript listener added now hears nothing from
  before. A handler that is not async is inlined in the loop; an async one is a `start` of its own each time
  (`{ max }`, 16 unless said), its parameters copies of what it was handed.
- **Where the units come from: the frame's events pass**, once a frame before the programs. It walks two of the
  game's lists from their heads, the visible units (0x628430) and the dying ones (0x62842C). The reader's spec
  `scm-sim docs/specs/unit-lists.md` says every list links a record in just behind its head, so what came in
  since the pass before lies between the head and the record that was behind it then: the walk is as long as
  what happened, and a frame where nothing did costs three conditions a list. A table of a cell for each unit slot,
  336 bytes apart as the slots are (eudplib's EUDLoopNewUnit keeps its marks that way), holds the uniqueness byte of
  the unit seen in the slot, and one more once its death has been handed on. Nothing of the game is written.
- **Remastered's dying list runs the other way (Ghidra, 2026-10-17).** Its kill routine unlinks the unit from the
  visible list (img+0xe77fc8 head, +0xe78078 tail) and links it into the dying list with the same link-in routine
  (img+0x1956a0: the record goes behind the first pointer it is given), passing img+0xe78080 as the end it links
  behind and img+0xe77fd0 as the other; the free step unlinks it the same way round. The EUD emulator maps 1.16.1's
  0x62842C to img+0xe77fd0 (traced under Unicorn: the region handler 0x2e1e50 reads that global), so a map reading
  the dying list's "head" gets Remastered's far end, whose "next" is 0, and 1.16.1's 0x59CC98 (where Remastered's
  linking end would be) is not readable. A walk along "next" from 0x62842C would see one death a frame. The visible
  list maps the right way (0x628430 → img+0xe77fc8, linked behind it); unit +0x00 / +0x04 map to Remastered's
  +0x00 / +0x08, previous and next, the same as 1.16.1. (The hidden and sweep lists are mapped the other way round
  too: 0x628428 and 0x628434, tails in 1.16.1, give Remastered's linking ends.) So the dying list is walked whole,
  both ways from the record at 0x62842C, every frame it is not empty; the cell says which records are new deaths.
  A record stays on it until its sprite is gone: 14 frames for a Zergling, and 200 of them cost about 21k a frame
  for those frames. The order a frame's deaths are handed on in is the list's, so it differs between the games.
- **What counts.** A unit that comes onto the visible list for the first time is made: made by an action or a
  program, trained (when it comes out, not when it is queued), placed by a test; a unit in a transport is made when
  it first comes out, and unloading it again is nothing new. A unit on the dying list that was seen is dead,
  killed or removed (both go through the dying list; Remove Unit releases the sprite at once), handed on once. So
  every unit `on.created` hands on gets one `on.died`, and a turret, a scanner sweep, a unit made and gone between
  two passes, or one that never left its transport is neither. A unit that turns into another — an egg hatching, a
  Drone becoming a building, a Siege Tank sieging — is the same unit: it was made once, as what it was then.
- **What a handler is handed.** `on.created`: the Unit. `on.died`: a `DeadUnit` record, `{ type, owner, x, y }`,
  read from the dying record as the unit died (the slot is not given to another unit before the next dying pass),
  and only the fields the handler reads; what the filter says for certain is a value of the script, so
  `on.died({ owner: P8 }, (u) => createUnit(u.owner, …))` has its player known. `on.chat` / `on.key`: the player,
  a value of the script in each of eight unrolled copies (P1 … P8, or `{ from }`, or CurrentPlayer in a program for
  several players), so an action can be for them; `on.chat` also the pattern's values, as `chatted()` gives them.
- **What it costs** (lifted game, Binary Burghs): a frame where nothing happened, about 46 conditions and actions for
  the pass and a listener, 2 more for each other listener; about 100 for each unit made and 80 for each death. Two
  things made it so: the task runner passes a listener's whole start by when it has nothing to hand on and no task
  that has not had its first turn (`start.listen` in IR 18; a skipped turn would have done nothing), and the pass
  passes the visible list's walk by when its head and the record behind it are as it left them (the dying list costs
  three conditions when empty, about 100 a record otherwise). Before either, two idle
  listeners cost about 1,240 a frame. `on.chat` and `on.key` for all eight players idle at about 1,290, where the
  same polled with `chatted()` / `keyPressed()` in a loop costs about 1,730.
- **Simulator.** The same pass over its world's units: a unit is seen at the first pass it is alive at, its death
  found by the first pass after, each list latest first; units made in one frame come in the order they were made.
- **Found on the way:** the build-time evaluator had no object literals, so `print(t, { to: p })` with `p` known
  failed; and a record's known field (`u.owner` above) was not a value. Both are fixed. The lifted game's
  `sim.printed()` folds a text shown twice in one frame (its text-line reader); the probe counts the actions.
- **Checked.** `tests/events.test.ts` (7), eudplib fixtures `events` and `eventsPerPlayer`, `probes/game-events.ts`
  (4) and `probes/events.ts` (3) in the lifted game and the simulator, at the same frames; every older game probe
  still passes. **Probe for Remastered:** `Maps/TrigScript/trigscript-b2-events.scx` with its answer sheet: whether
  every death reaches `on.died` in Remastered (rebuilt 2026-10-17 with the walk both ways), a trained SCV, unloading, 200 made and killed in a frame, and chat and a key in a multiplayer game. Not played yet.
- **Played in Remastered, 2026-10-17** (multiplayer, alone): every step passes but the key. A: three "made 0".
  B: three "died 0 at x, y" near the base, then three "back" and three new Marines, each "made 0". C: two Firebats
  made and removed, "died 32" twice. D: "made 7" when the SCV came out, not when queued (loading not tried: nothing
  to load). E: "E: made 200, died 200", no stutter. F: `-give 100` gave 100 and printed "gave 100" to the player.
  F2 moved the camera (the game's own key) and said nothing; a second probe (Q, F2–F5, F7, F9, each through
  `on.key`, and F2 through `keyPressed`) heard only Q, F7 and F9. So F2–F5 join F6 as keys Remastered keeps: they
  are not a `Key`, and the examples use F7. F1, F10–F12 not played.
**As built, second part (2026-10-17, branch `b2-events-2`).** `on.killed`, `on.order`, `on.morphed`, and a listener
at the top of a script; IR 19.

```ts
on.killed({ owner: P8 }, (u, by) => setResources(by, "add", 25, "ore"));   // the killer, a player the action can be for
on.order(units.ProtossHighTemplar, orders.CastPsionicStorm, (u) => print("Storm!"));
on.morphed(units.TerranSiegeTankSiegeMode, (u, was) => print(`sieged from ${was}`));
on.died(units.TerranMarine, (u) => print("Marine down"));                 // at the top of the file: listens from the start
```

- **Who killed a unit: the dying record says.** Measured in the lifted game first (a fight, Kill Unit, Remove Unit,
  marines inside a dropship killed by trigger, a marine hurt and later killed by trigger): a death in a fight leaves
  hit points 0 and the killer's player at +0x90 (lastAttackingPlayer, as BWAPI and scm-sim name it); Kill Unit leaves
  the hit points and +0x90 as they were (8 when nobody ever hurt the unit); Remove Unit the same with the sprite gone.
  So `on.killed` is the `died` turns with hp 0 and +0x90 below 8, the killer read from +0x90. The plan's other way
  (the killer's kill count rising a frame before) is not needed. A unit a program damages to death (`u.damage`)
  with an earlier attacker would count for that attacker: not seen yet, said here.
- **`removed` is not built: the game does not tell.** A Remove Unit and a unit killed inside a transport leave the
  same record — no sprite, hit points as they were, +0x90 untouched; 336 bytes compared, nothing else differs but
  timers. A flag that is wrong for a hero dying in a dropship is worse than none, so `on.killed` takes its place:
  "died in a fight" is what a map maker asking "was it removed?" usually wants. An Archon's partner leaves the same
  way (one High Templar turns into the Archon in its own slot, the other goes without a sprite).
- **The killer as a value of the script.** `setResources(by, …)` needs its player when the map is built, so a handler
  that takes `by` is copied for each of the eight killers (`if (was == p)`), as `on.chat` is for each typer; with
  `{ by: P1 }` in the filter it is known and not copied. First found when the eudplib fixture refused `setResources(by,
  …)`: the obvious way to reward a killer did not compile.
- **Orders and morphs: one walk of the visible list.** A unit's order byte and type are compared every frame with a
  table of the events pass's own (a cell a slot, as the uniqueness cells). The type is the same unit changing in
  place, measured in the lifted game: a Siege Tank goes 5 → 30 in its slot at the frame it finishes turning (order 98,
  Sieging, the frame before); one High Templar of two becomes the Archon in its slot. `on.order` hands the unit, the
  order it took up and the one it had (`{ order }` in the filter, or the plan's three-argument form); `on.morphed` the
  unit and the type it was, its filter on the new type. Each verb's order, from the lifted game: `move` 6 (Move),
  `patrol` 152, `attack` 14 (AttackMove); the simulator sets them. New units take up Guard (2) then PlayerGuard (3)
  in the game, which `on.order` hears; their first order is not a change.
- **What the walk costs** (lifted game, about 115 units, idle): 178 conditions and actions a frame without it; one
  of `on.order` / `on.morphed` about 11,000 (≈ 95 a unit), both about 16,000 (≈ 140). First built at 16,000 / 21,000:
  reading the uniqueness byte only when something changed, and the type as its low byte, took a third off. The
  pointer chase is about half of what is left. A hint on the line says it.
- **Listeners at the top of a script.** `on.…(…)` as a statement at the top of a file is planned as a program whose
  body is that statement (a block made around it, `hoist.ts#planListener`), and the transformer replaces it with
  `__listen(descriptor)`: a program of its own, owner Player 1, listening from the start.
- **Handlers return what they like.** The declarations had `=> void | Promise<void>`, which refuses `(p) =>
  setResources(…)` (an expression body that gives an action) — the examples in the declarations were written that
  way. Now `=> void`, which an async function also is.
- **`orders`**: a name table (`orders.Move`, `orders.CastPsionicStorm`; the community's names, as BWAPI and scm-sim
  have them), the `Order` brand, and `u.orderId` an `Order`. Typed chat patterns (`{n}` a number, `{u:unit}` a unit
  type, `{k:ore|gas}` the word's place) were already in part 1, from `chatted()`.
- **Tests:** `sim.morph(unit, type)` for the simulator (the lifted game turns a unit into another type only through
  a player's command, which a test cannot give yet: `GameSim.morph` says so); `GameSim.kill(unit, by)` now leaves the
  record a fight does (hp 0, +0x90 = by), so `on.killed` hears it in both.
- **Checked.** `tests/events.test.ts` (12), eudplib fixture `eventsMore` (three programs, two at the top of the
  file), `probes/game-events-2.ts` (3) in the lifted game and the simulator at the same frames, every older game
  probe; `game-check` of the Remastered probe: 0 accesses that end the game. **Probe for Remastered:**
  `Maps/TrigScript/trigscript-b2-events-2.scx` with its answer sheet — a fight (killer both ways), a program's kill,
  Psionic Storm (order and kills), an Archon, a Siege Tank both ways, a Drone into a Hatchery and a Larva into an
  egg into a Drone, a move order, 300 Overlords with the walk on. **Played in Remastered, 2026-10-17, A and B:** the fight said "killed 37 by P1" for each of the four Zerglings and gave 25 minerals each (75 after three, 100 after four), and for the one Marine that fell "killed 0 by P2" and the top-of-file listener's "top: Marine down"; the program's two Firebat kills said "died 32" twice and no "killed". So Remastered's dying record has hit points 0 and the killer at +0x90 after a fight, as 1.16.1's does. C and D (same day): "Storm!" when a Templar began casting (on.order, CastPsionicStorm); merging the Archon said "died 67" and "morphed 67 -> 68" while it was still summoning — the type changes when the merge starts; the tank said "morphed 5 -> 30" sieging and "morphed 30 -> 5" unsieging. The storm, played again on Zerglings of the player's own (the computer's had been made out of sight): every unit it killed — eight Zerglings, two Marines, both Templar — was handed to `on.died` and none to `on.killed`, minerals unchanged. **Friendly fire leaves no killer:** the lifted game with a storm cast through player commands gives the computer's Zerglings hp 0 and +0x90 = P1, the player's own hp 0 and +0x90 = 8 (one bitten first by a computer Zergling: 1). The game keeps no attacker for a unit its own player hurts, as it counts no kill for it (scm-sim's T-30). So `on.killed` hears a unit killed by another player; the simulator's `kill(u, owner)` and `GameSim.kill(u, owner)` now leave no killer either, and the declarations say so. E, first half (first build): `-zerg` made the two Drones, and a Drone told to mutate into a Hatchery said "morphed 41 -> 131" as it began. On the first build `-storm`'s computer Zerglings went to Away, past the edge of what the player could see (they are made there in the lifted game; not looked for in Remastered); the second build's Player 12 Zerglings at Home were not seen, whether made or not unknown. Rest of E, F, G (same day): a Larva into a Drone said "morphed 35 -> 36" when it became an egg and "morphed 36 -> 41" when it hatched (an Overlord egg "36 -> 42"); a Marine told to move said "move from 3". G: no lag, but `-many` made only about 23 of its 300 Overlords — Remastered said "WARNING: Unit unplaceable! (Zerg Overlord)" for the rest, as the lifted game does not (it put 168 in a 64-pixel box): Remastered keeps a created air unit inside the location, and Home was full. So the walk with ~60 units on the map; 300 not played. **Every event of the second part works in Remastered** but the storm on an enemy, which the lifted game covers.
- **Not yet:** a morph in a test in the lifted game (scm-sim's test handle would take a player's command); `on.order`
  only for units of the filter's types (skip the order read for the rest: cheaper, but a unit that morphs into a
  watched type would bring a stale order once); whether a program's `u.damage()` to 0 credits an earlier attacker.

### B3. Function values (4.5.0)

```ts
const effects: ((u: Unit) => void)[] = [heal, slow, (u) => { u.hp -= 10; }];
effects[random(effects.length)](target);
```

- A function value is a number, a function id. A call through it is a switch on the id
  (or `EUDTypedFuncPtr`, which eudplib 0.81 has; the build may choose).
- **What a closure captures:** a `const` captured by value is exactly JavaScript, since
  it cannot change. A captured `let` is the hard part: there is no garbage collector, and
  the heap's rule is "the holder owns the block". Proposed: a `let` may be captured only by
  a function that does not outlive the frame it was made in (passed down, never stored);
  otherwise an error that says to make it `const` or a field. See *Open decisions*.
- This also gives 8½'s callbacks a way to work when they are not inlined: a callback
  passed through two functions.

**As built (2026-10-17).** Two kinds of function value, chosen by what the build knows, so that what costs nothing
stays free:

```ts
function twice(f: () => void) { f(); f(); }
twice(() => { n++; });                         // known when built: inlined, nothing kept
let state: () => void = idle;                  // kept: a number, and a call through it a switch
function idle() { ticks++; if (ticks == 3) state = busy; }
const handlers: ((p: number) => void)[] = [];
handlers.push((p) => { gold += p; });
for (const h of handlers) h(5);
```

- **Known when the script is built: no value at all.** An arrow handed to a parameter, a function named by its name, a
  `const f = (x) => …`, a parameter handed one — a call of it is a call of its body, inlined or called as any
  function's (`Binding` kind `fn`). A function that is called and takes a function is one copy for each function it is
  handed, as it is one for each array. Such a function sees every variable where it was written, a function's own
  included, since it can only run while that function does. `compose(f, g)` and `adder(3)` return functions whose
  captured `f`, `g`, `k` are known, so each is a function of its own with them folded in.
- **Kept: a number.** In a `let`, a cell of an array, a field (of a record or an instance: `b.onClick = () => …`), a
  `Map`, a function's result, a side of `?:`. Its number is the id of a function the build makes of it (one copy,
  parameters as variables, walked once the program's body has been, so `let state = idle` before `function idle()`
  sees `state`). A call through a number is a call of a **dispatcher**, one for each shape of call — its parameters'
  kinds in order and its result — whose body is a `switch` on the number over every function kept as a value that fits.
  0 is `undefined`: `f?.()`, `if (f)`, `f !== undefined`. No new IR kind; IR 21 adds `fn` to a `const`, which is how
  only the functions whose numbers the program can reach become cases.
- **What a kept function may use from outside it:** the program's own variables (one cell each, for good), values the
  script knows, and other functions known when built — checked as the body is walked (`Scope.watch`), with the variable
  named in the error. A variable of the function or block it was written in is refused, `const` too, where the plan
  proposed allowing a `const` by value: one by value needs somewhere to keep the value per function made, and that is an
  environment on the heap with an owner (see *Open decisions*). A `for` with bounds the build knows is unrolled, so
  `for (let i = 0; i < 3; i++) hs.push(() => i)` works, each function with its own `i`.
- **Not kept as a value:** an `async` function or a generator (call it where it is written, or `start()` it), one that
  takes an array or a record (it is a copy an array), one that sleeps or holds a `rose()` / `once()`.
- **Python lowering:** a dispatcher is lowered where it is first called, with every function among its cases, which can
  come before a variable one of them uses is declared (the instance a later line makes); the lowering now makes a
  variable where it is first used (`Lowering.early`), and its `declare` sets that one. Found by the lifted game, not by
  the simulator, which makes its variables as it goes.

Cost: a call through a number is a chain of compares, one a case before the one it takes (the state machine with its
loop: five calls in 515 conditions and actions). A jump table when the cases are many is for later. **Checked:**
`tests/function-values.test.ts` (24: each body also run as JavaScript and the prints compared, and the refusals);
`probes/game-function-values.ts`, six tests, the same lines from the lifted game and the simulator; game-check: no
access Remastered ends the game for. Found on the way: `flatMap` and the other methods a program does not have now say
so instead of "A call's arguments must be known…"; an optional function parameter left out folds `g?.()` and `if (g)`.

### B4. `try` / `catch` / `throw` (4.5.0, with B3)

- `throw` unwinds the frames on the heap, task frames and recursion frames both, to the
  nearest `catch`.
- The faults the game reports today (out of memory, recursion too deep, an index out of
  range) become thrown `RangeError`s that a program can catch. When nothing catches one,
  it is said in red, as now.
- `finally` runs on every way out, `await` included.

**As built (2026-10-17, IR 22).** What a script throws is an error, and everything else is what JavaScript does with one:

```ts
class OutOfGold extends Error { constructor(public need: number) { super(`need ${need} more`); } }
function buy(cost: number) { if (cost > gold) throw new OutOfGold(cost - gold); gold -= cost; }
try { buy(price); }
catch (e) { if (e instanceof OutOfGold) print(`${e.message} (${e.need})`); else throw e; }
finally { busy = false; }
```

- **What is thrown:** `new Error(…)`, `new RangeError(…)`, `new TypeError(…)`, an instance of a class that extends one of
  them (made where it is thrown or earlier), or what a catch took (`throw e`). Anything else is refused at the `throw`,
  saying so. A class of error has a `message` and a `name` (the `name` it gives itself, else what it extends gives, as
  JavaScript has it) and fields of its own: numbers, booleans, units and texts.
- **In flight:** an error between its `throw` and its catch is two shared variables of the program (`Program.errors`:
  its class's code, its message) and one more for each field name and kind any class has. Nothing is in flight across a
  frame, so one set serves every player and every task. The codes: 1 `Error`, 2 `RangeError`, 3 `TypeError`, 16 and up
  the program's own classes.
- **`catch (e)`:** `e` is a record whose fields are made as the body reads them — `e.message`, `e.name`, `e.need` — each a
  copy taken at the catch's start, so an error thrown and caught inside the catch changes none of them. `e instanceof
  OutOfGold` is a test of the code against that class and every class that extends it, filled in once the program has
  been walked and every class that is thrown is known. `` `${e}` `` and `String(e)` are "RangeError: too far", or the name
  alone with no message. `catch { }` takes nothing. A caught error handed to a function that is inlined is itself.
- **Through functions:** inlined, a throw is a jump to the catch. A called function returns at once with the error in
  flight, and a call of one that may (it throws, it calls itself, it calls one that may) is followed by a look at the
  code. Recursion needs nothing of its own: each frame comes back as on a return, and the look goes on up.
- **`finally`** is not in the IR. It is copied before each `break`, `continue` and `return` that leaves the try (a
  `return`'s value worked out first, as JavaScript does), after the try, and into a `try` around the whole that puts the
  error in flight aside, runs the finally, puts it back and throws on. A finally that would `return`, `break` or
  `continue` out of itself is refused: one copy of it runs on an error's way, where there is nowhere to go.
- **What nothing catches** is said in red, as the game's faults are — "TrigScript: uncaught OutOfGold: need 20 more, line
  12." — and in the simulator a fault at the throw's line. A program or a task then ends, as an async function does in
  JavaScript; a handler of an event that runs within the frame gives up that turn only, and the listener goes on.
- **Waiting:** a try may span `await` and `sleep`. An error in a branch of `Promise.all` / `race` leaves the statement,
  and the other branches stop where they are, as a race's losers do. A task's error never reaches what started it.
- **A stack that runs out** is a `RangeError`, "Maximum call stack size exceeded", which a catch takes — when the program
  throws or catches anything; one that does neither stops, as in 3.x. The other faults stay as they were: an index past
  either end is not an error in JavaScript either, and a heap that runs out is said once and the push does nothing.
- **Unwinding what is held:** a loop over a text gives the copy it walks back to the heap, and a loop over a `Map` or a
  `Set` counts itself out, on an error's way as on a `break`.
- **Generators:** a `break` out of a `for…of` over one runs the generator's finally blocks, as `return()` does. The loop's
  body is walked where the `yield` is, inside the generator's `try`, so an error of the body is put aside there, the
  generator leaves through its finally blocks, and the error is thrown on after the loop: the generator's own catch never
  takes it (it did, before this was found).
- **A caught error's methods and getters:** `e.describe()`, `e.short`. Every class `e` may be (what `instanceof` narrowed
  it to, and what extends that) is asked for the member; when they share one it is inlined with `this` the caught error,
  and when one overrides it each is, behind a test of the code.
- **`e.stack`:** "OutOfGold: need 20 more\n    at main.ts:12:5", made at each `throw` of a new error, and only when some
  catch reads a stack. A stack that runs out leaves the last one there (the lowering throws it, not the front end).
- **`await t` of a task that ended on an error throws it**, and so does `Promise.all` over tasks. Each slot of each
  start keeps the error its task ended on, beside the task's number (IR `taskHandle`), in arrays a cell a slot. A task
  that fails while something awaits it says nothing in red; one that fails while nothing does is said, as an unhandled
  rejection is in a browser, and an `await` of it later still throws.

Cost (lifted game, 100 a frame): a throw caught in the same body, about 37 conditions and actions; a `try` around calls
of a function that may throw, about 19, plus the look after each call; a `try` / `finally` that nothing leaves, about 18.
**Checked:** `tests/errors.test.ts` (40, each body also run as JavaScript and the prints compared, and the refusals; a
leak test that fails without the unwinding); `eud-build` fixture `errors` through eudplib; `probes/game-errors.ts`, six
tests (seven since: generators, methods, `await t`), the same lines from the lifted game and the simulator, among them
4 800 errors out of loops that hold something, and the stack run out at 1 024; game-check: no access Remastered ends the game for. The probes of B1–B3 and B6 still pass.

**Not yet:** an error kept in a variable, an array or a field (`last = e`, `errors.push(e)`): an error would be a new
kind of value in every kind of storage — its class, its message and every field of every class — for little a map does
with one; `new Error(m, { cause })`, refused, saying to put what it needs in a field (a cause is an error inside an
error, which the same storage would need); a throw while a text
is being put together (`${made()}${fails()}`) does not give back the block of a text made for an earlier part, in the
game or the simulator (both lose the same block, so they still run out at the same text).

### B5. `Local<T>` and `sync()` (4.6.0)

Some values are true only on one machine: the local player, where its screen is, what it
has selected, what it is typing. TrigScript gives none of them out today; all input goes
through MSQC, which sends it to every machine. B5 offers them, typed so that a desync
cannot compile:

```ts
const sel = localSelection();            // Local<Unit[]>
centerView(sel[0]);                      // fine: the camera is the local machine's own
units.push(...sel);                      // error: a local value cannot change the game
const picked = await sync(sel[0]);       // Unit, the same on every machine, a few frames later
```

- **The check** is a taint pass over the IR. `Local` reaches what only the local machine
  sees (the camera, text shown to the current player, a sound for one player) and nothing
  that changes the game state for all: a store into a shared variable, an action's target,
  a condition of a branch that does either.
- **`sync()`** sends the value as a game command, as chatEvent's numbers already go
  through MSQC's `val`, and resolves when every machine has it. It is `async` by nature,
  which is why B5 comes after B1.
- **What can be local:** each read needs its address from the disassembly and a probe in
  Remastered. A3 checks the taint pass's answers in practice.

**Probed (2026-10-17), before building.** First a correction to the above: the mouse is not a B5 value.
`mouse(p)`, `clicked(p, button)` and `underMouse(p)` have reached every machine through MSQC since 3.4, and
`keyHeld` since S2, so S3's aim and movement need nothing from B5. What is left is what only one machine knows:
its camera, its selection, the local player, and the cursor on the screen without the trip to the others.

The dump of Remastered's emulator (R0, read in Ghidra) says what each of those reads, and
`probes/local-reads.ts` + `.py` was played four times, in single player and in a multiplayer game hosted alone:

| Value | Remastered's emulator | Played |
| --- | --- | --- |
| Local player `0x512684` | the real local player number; a write is kept in a copy beside the game | 0 |
| Camera `0x62848C` / `0x6284A8` | the real camera, read by the drawing code; writes ignored | follows scrolling. The view is **853** wide in Remastered graphics (16:9) and **640** in Classic: the camera stops at 2219 and 2432 on a 3072-wide map |
| Mouse `0x6CDDC4` | Remastered's input record | screen pixels ÷ 3 at 2560 × 1440, so 853 × 480 in widescreen, not 640 × 480. A write changes what the game thinks (the cursor's icon, what MSQC sends) until the mouse moves; the drawn cursor does not move |
| Buttons `0x6CDDC0` | live | left 2, right 8, middle 32 |
| Selection `0x6284B8` | the local selection, read as 1.16.1 unit addresses; a write of a unit's address puts the real unit in the slot | read: right. Written: the circles and the panel stay where they were (the panel's copy is refreshed only when the game's "selection changed" flag is set: 1.16.1 `0x4C38B0`, Remastered `+0x400100`), but orders go to the written unit |
| A click's trip through MSQC | — | 5 to 6 frames, single player and multiplayer alone alike; a game between machines adds its turns |

**Why orders followed a written selection, and why it is safe.** Both games keep the local selection apart from
the one each player's orders run over (`0x6284E8 + player × 48`, which every machine holds alike and only a Select
command changes): 1.16.1's walk over a command's units, `0x49A850`, reads it, as does Remastered's `+0x3D8800`. A
right-click is sent with no units (1.16.1 `0x4563A0`), and 1.16.1 sends a Select only where the selection is set by
the player (`0x4C0860`, seven callers). What sent the written Marine was **MSQC**: each time it carries input it
saves the local selection from `0x6284B8`, selects its own Valkyrie, and puts the saved units back with a real
Select command (`RestoreSelUnits`). The probe's line for the selection every machine holds showed the Marine the
frame after F8, before any click. With MSQC in the map a written selection is sent to everyone; without it, the
write stays on the one machine and orders go to the old selection everywhere. Neither splits the game. So
`select(player, units)` is possible: write the local selection, send a Select command as MSQC does, and set the
flag that refreshes the circles and the panel.

**As built, first part (2026-10-17, IR 23, branch `b5-local`).** Differs from the above in these ways:

- **The values:** `local.player`, `local.camera.{x,y}` and `local.mouse.{x,y}` (on the screen), each a cell read as
  `memory`'s are (`memory.ts`: `LOCAL_FIELDS`), typed `Local<number>`. `Local<T>` is only a name for `T`: TypeScript
  loses a mark at the first sum, so the check is the compiler's, as planned. The selection waits for the second part.
- **The check** (`compiler/local.ts`) is a pass over each program's IR, gone round until nothing more is found. A cell
  — variable, array, text buffer, parameter, a function's result — given a Local value is Local, and so is a cell
  assigned under a test of one. Refused, at the line and naming where the value came from (`k (from local.camera.x)`):
  an action that is not only shown (Play WAV, Display Text, Center View, Minimap Ping and the objectives are), a unit
  changed or ordered, a location moved, a table of the game written; and under a test of one, waiting, starting or
  cancelling a task, throwing, `sync()`, and a random draw (each draw moves the game's random numbers on — also
  `local.mouse.x > 3 && random()`, where whether it is drawn depends on one). Leaving early is not refused: a loop,
  a switch, a function or the program that a `break`, `continue` or `return` under a Local test leaves on some
  computers only is walked again as a whole under the test, and what it does after is said where it does it. A called
  function run under a test is walked as if all of it were. A `memory(address, …)` condition on a local address
  counts. Not followed: the made texts' heap (a Local text may be longer on one computer).
- **`await sync(player, value)`**: `syncSend` clears the slot's arrival on every computer and, on the player's own
  (`f_getuserplayerid()`), puts value + 1 where MSQC's `val` sends it from; the program then waits a frame at a time
  until a value from 1 to 1 048 575 has arrived (MSQC's cell reads 0xFFFFFFFF on a frame with nothing: the first
  build waited for "not 0" and ended at once with 0, found by the lifted game), or the player is no person or has
  left (0). Only where it is assigned, in an async program. Slots are numbered across the build; the Python clears
  the sent cell after MSQC has sent it.
- **Checked:** `tests/local.test.ts` (30), an eudplib build fixture, `probes/game-local.ts` in the lifted game and
  the simulator, and `probes/game-local-players.ts` in two copies kept in step: each computer shows its own camera,
  P2's synced mouse reaches both, and the copies agree every frame. A deliberate leak through a `memory()` condition
  (before the check followed one) split the copies at frame 2, the detector naming the line that read the screen
  position — so the passing test is worth something.
- **The simulator** reads a program's local values at the computer of the player it runs for, and a `sync()`'s value
  at the sender's; an arrival lasts one frame, as MSQC's cell does. Tests gained `moveCamera(x, y, player?)`.
  `GameSim.moveMouse` wrote the mouse's y at 0x6CDDC6; the game keeps x and y in 32 bits each from the screen's corner
  (0x6CDDC4, 0x6CDDC8), now written so.
- **Played (2026-10-17, recording 21.11.18.13):** `probes/local-ui.tsx`, a live panel and Q / W sending a place with
  `sync()`. It works in Remastered: the panel follows the mouse every frame, MSQC's copy of the mouse trails it while
  it moves (779 against 666) and catches up when it stops; Q put a Marine at the screen's top left corner (64, 2688
  with the camera at 0, 2624) and W one under the cursor, each "sent in 6 frames" for two sync()s in a row. Hosted as a
  multiplayer game alone (21.12.36.14): the same, "sent in 12 frames" — about 6 a sync() against 3 in single player,
  the multiplayer game's turns. Found by it: two sync()s in a row read their values 6 frames apart, so a moving
  mouse's x and y come from two different places. A point wants both sent on the same frame.

**As built, second part (2026-10-17).**

- **`const [x, y] = await sync(P1, a, b)`**: up to four values, read and sent on the same frame, each caught on the
  frame it arrives (MSQC's cell holds an arrival for that frame only, so a value that comes first is kept while the
  others are waited for). One trip for a point, and one point.
- **`local.selected`**: the unit in slot 0 of this computer's selection, the one the panel shows — a `Unit`, so its
  fields read as any unit's, and re-checked before use like any kept unit (its uniqueness byte taken when read). A
  new kind of unit in the IR, `selected`. **`local.selectionCount`**: the slots that hold one. Both Local: `u.kill()`
  of the selected unit is refused, showing its hit points is not.
- **`select(player, units)`**, a unit or up to twelve written out. On the player's computer: the twelve slots written,
  the panel's flag set — 0x59723C, which Remastered's emulator backs with `+0x10A4450`, the flag its panel refresh
  (`+0x400100`) tests before copying the selection into the panel — and a Select command of the units' tags (place
  + 1, uniqueness byte << 11) queued, as MSQC's `RestoreSelUnits` does. Since it travels as a command, every
  computer runs it alike: it is allowed under a Local test, and of Local units. In the lifted game it selects, and
  two copies with P2 selecting stay in step.
- Found on the way: a field of the selected unit was worked out when the script was built (the build-time
  evaluator read `.type` off the marker object); it now stops there. `u?.type ?? -1` on a unit, and `if (a && b)` of
  two units, are not supported — older than B5.
- **To play:** `probes/local-select.tsx`: a live panel of the selection; S selects the Command Center, D the unit
  under the cursor; W walks the Marines to the cursor with one `sync()` of x and y. What playing answers: whether the
  circles follow a select() (nothing in the code says they do), whether the panel does, and who obeys a right-click.
- **Played (2026-10-17, single player, recording 21.35.21.15):** the panel at the top followed every click and drag;
  S with nothing selected made the bottom panel show the Command Center, D the Marine under the cursor (then the
  Command Center), each at once — the flag at 0x59723C works. **The selection circles do not follow**: no circle
  under the unit select() chose (the green swirl in the recording is the cursor's hover). W walked the Marines to the
  cursor, "sent in 3 frames (x and y together)", half of the two sync()s in a row of the first map. Hosted as a
  multiplayer game alone (21.38.15.16): with a Marine selected by hand, S turned the bottom panel to the Command
  Center, and the S key itself then went to the Command Center's buttons ("Not enough minerals", its Build SCV) — the
  command card follows too; right-clicks on the ground after it moved no Marine (the order went to the Command
  Center); the Marine kept its circle and its bar. W: "sent in 6 frames (x and y together)", half of the 12 of two in
  a row. So select() moves the panel, the buttons and the orders, in single player and in multiplayer; not the circles.

### B6. `fixed` and `Math` (4.7.0)

- `fixed` is a 16.16 number with `+ - * /` and comparisons; mixing it with `number`
  converts as TypeScript would round.
- `Math.sin`, `Math.cos`, `Math.atan2` work on the game's 256 directions. The tables are
  computed at build time from the formula, and A2 checks them against the game's own
  table. `Math.sqrt` and `Math.hypot` use an integer square root.
- Movement uses the actions Remastered allows: a location centred on a point and Move
  Unit to it. A unit's position is never written; that ends the game.

**As built (2026-10-17).** Differs from the above in four ways, each for the TypeScript people write:

- **A number is fixed when a fraction is stored into it**, not only when declared so: `let x = 1.5`, `x += 0.25`,
  `const d = Math.cos(a)`. `numbers.ts` finds which variables, arrays, parameters and results are fixed by going over
  the program until no more turn fixed (as it finds the never-below-zero ones), and remembers the line that made each
  one fixed for the error that names it. `fixed` (the type, and `fixed(x)`) says so before anything does; a value typed
  `fixed` is fixed even when whole (`fixed(2)`, a parameter). `u8` / `u16` / `u32` stay whole: a fraction into one is
  an error.
- **Whole numbers still divide as whole numbers**: `7 / 2` is 3, as since 3.5; `7 / fixed(2)` is 3.5. Mixing converts as
  TypeScript computes (`<< 16`, a constant times 65 536), except that a fixed number times or divided by a whole one is
  the raw cell's own `*` / `/`. Where only a whole number goes (an index, a count, a place, a shift, a unit's field) a
  fixed one is an error naming `Math.floor` / `round` / `trunc`; `x | 0` is `Math.trunc`.
- **Angles are radians**, as in JavaScript, not the game's 256 directions: `Math.sin(Math.PI / 6)` is 0.5. `sin` /
  `cos` read a table of 4 096 cells and `atan2` one of 1 025, each between its cells, added to the program by
  `numbers.ts`, so the game and the simulator read the same numbers: within 1/65 536 of JavaScript's. `tan`, `atan`,
  `hypot`, `sqrt` (of a whole number, the root is still fixed, so `Math.hypot` of distances in pixels does not
  overflow), `floor` / `ceil` / `round` / `trunc`, `abs` / `min` / `max`.
- **Printed as a decimal**, up to four places without trailing zeros (`${x}` of 1.25 is "1.25").

IR 20: `VarDecl.fixed`, `ArrayDecl.fixed`, `const.fixed` (the raw cell), the intrinsics `fmul` / `fdiv` / `sqrt` /
`atan2` / `sin` / `cos`, a printed number's `fixed`. A product and a quotient are rounded towards zero through the
magnitudes, wrapping at 32 bits, in Python (`fixed_fns()`: the four 16-bit partial products; eudplib's division then
sixteen bits one at a time) and in `compiler/fixedMath.ts` alike. In the lifted game, conditions and actions:
multiply 461, divide 562, `sqrt` 1 068, `sin` 856, `atan2` 960, a fixed times a whole number 164. **Checked:**
`probes/game-fixed.ts` (six tests: the same lines printed by the lifted game and the simulator), `tests/fixed.test.ts`
(16). Found on the way, fixed in the language: a switch over a value known when the script is built keeps the case that
applies (was an error); `??` `||` `&&` and the comparisons fold over known values; a `const` of a game function set from
a known parameter is a value; an optional parameter left out is `undefined`, and `xs !== undefined` of an array given is
known; `x * 2^n` is a shift in the lowering (`w * 32` cost 144, `w << 5` 30).

### B7. Typed memory (4.8.0)

```ts
unsafe("the guard's cooldown, read for the HUD; probe 23", () => {
  const cd = memory.unit(u).groundWeaponCooldown;   // u8, at +0x…
});
```

- The declarations for `memory.unit`, `memory.player`, `memory.sprite` and the others
  are generated from the disassembly's structs, with each field's comment and its
  allowlist state ("read: probe 12", "write: not seen", "write: ends the game").
- Reading a field that is on the allowlist needs no `unsafe`. Writing one, or reading one
  that is not on it, needs `unsafe` with a reason, and the reason is shown in the
  map-requirements view (3.12).
- This is the door the crazy tier walks through, so it comes after the allowlist and the
  tracer are settled.

**Started 2026-10-17, steered by S4** (the user: "a fog screen library for awesome DX —
developer experience first, enjoyable and easy to use"). Bad Apple in TrigScript is the
first program that needs memory the language has no word for (the vision countdown), so B7
starts from what it needs, and the fog screen (Part C) is built on it in the same slice.
What a map maker should write:

```tsx
import { program, fog, playSound, nextFrame, P1 } from "trigscript";
import badApple from "./bad-apple.webm";   // B8: frames at the game's rate, as fog pictures
import song from "./bad-apple.ogg";        // put in the map's archive

program(async () => {
  fog.reveal(P1);                         // light the whole board once: dark is fog from now on
  playSound(song);
  for (const frame of badApple) {         // one frame of video a game frame
    fog.draw(P1, frame);
    await nextFrame();
  }
});
```

and, for anything drawn while the game runs (the raycaster's columns, a radar, a ripple):

```ts
program(async () => {
  while (true) {
    for (let i = 0; i < 8; i++) fog.light(P1, cx + dx[i], cy + dy[i], 3);   // this frame only
    await nextFrame();
  }
});
```

- **The model is a canvas cleared every frame**: what a program lights this frame is what
  shows this frame, and nothing else needs saying. The library's machinery is the
  compiler's: a map that uses `fog` gets the countdown written after every trigger pass
  and the brushes' sight ranges set every frame. The unit types the brushes are made of are
  heroes no ordinary map places (Remastered takes a sight write a frame late, so each size
  is a type of its own), and a free location is taken from the top of the first 63, as
  input does — the map maker never chooses either. A map that places or makes one of those
  heroes gets an error that says which and why.
- **Coordinates are tiles**, because fog is kept per tile, and a size is a sight range,
  1 to 11; the hover shows each size's shape (the game's own masks, lopsided by a row).
- `fog.draw(player, picture)` draws a picture made when the script is built:
  `fog.picture(["..##..", ".####.", "######"])` from rows of text, an imported image or a
  video's frames (B8). The encoder is `bad-apple-encode.mts`'s, moved into the compiler.
- **Memory** (`memory.vision.countdown` and the rest) is the general door the library walks
  through: fields from a list like `tables.ts`, each with Remastered's verdict from R0 and
  the played probes in its hover; a read-only field is `readonly` in the declarations, so a
  write is a type error before anything is built.

The order: the `memory` list and its lowering (a cell with no index, through the table
read and write that exist) → `fog.light`, the canvas machinery and `fog.reveal` → pictures
from text → B8's imports (an image, then a video, decoded in the editor where the script is
built; the plugin's 4 MB limit on data files is planned for) → Bad Apple written as above,
then its lyrics with S2's JSX and the never-seen opening.

**As built, first part (2026-10-17).** `memory` (`compiler/memory.ts`: vision.countdown,
game.frame, map.width/height, each with Remastered's verdict in its hover; a namespace merged
with the trigger level's `memory()` condition) and **the standard library**: modules of
TrigScript shipped with the compiler, `stdlib/<name>.ts`, embedded by `npm run embed`, joining
a script's files only when imported as `"trigscript/<name>"` (the compiler maps the path, the
linker runs it, Monaco reads it). `trigscript/fog` is the first: `light`, `draw`, `picture`,
`reveal` and a canvas program of its own. What it needed of the language, each general:
`reserveLocation(why)`, `nextFrame()`, `centerLocation(…, width, height)`, a `const` of a game
cell kept in the program, an `if` on two constants compiled to its live side. In the lifted
game every size lights its mask exactly, a picture and a disc draw where asked, `reveal`
explores every tile, ~280 conditions and actions a frame for the probe (`probes/fog-lib.ts`).
Found: Arcturus Mengsk's and Gerard DuGalle's Battlecruisers and Raszagal cannot be made by
a trigger; the brushes are Kukulza ×2, Yggdrasill, Magellan, Gantrithor, Hyperion, Norad II,
Tom Kazansky, Danimoth, Mojo and Artanis. Not yet: played in Remastered with the heroes; an
error when a map places one of them; `import` of a video (B8, built: see B8's As built).

**As built, any address (2027-01-01).** `memory.u32[address]`, `memory.u16` and `memory.u8`, the address known when the
script is built or worked out in the game. `unsafe("…")`, sketched above, is not built and will not be: the user's choice is
full control, with warnings that stop nothing. What is refused has no meaning at all (an address with a fraction, a fixed
one that is no multiple of the width).

- *Semantics* are a typed array's: the low bits of a value are kept, nothing stops at 0 or at the top as `stats()` does.
  An address worked out in the game that is no multiple of the width is the multiple below it; the simulator says so.
- *Signs.* A dword counts as never below zero, as `deaths()` does, which keeps a comparison at a fixed address one condition.
  `i32(memory.u32[a])` is the signed number, also of a variable, a list's cell or a function's result the dword went through.
  (`i32(…)` of a dword the game holds was lost with the cast, for `deaths()` too, and compared unsigned: fixed in
  `numbers.ts`, `wide`.)
- *Found in review (2027-01-01), older than this and fixed with it:* a `?:` beside a value read through the current player ran
  the side it did not pick; `deaths()` and `stats()` were refused as a list's element or an index.
- *Lowering* (`backend/units.ts`, `memoryAt`, `memoryWrite`). A fixed address is a Deaths or a Set Deaths in place, a
  byte or a word by its mask; the dwords 12 to 26 of the deaths table go by another unit's row. A worked-out one goes
  through the current player, as a unit's fields do, in a routine shared by all reads of a width. Where the two low bits are
  known (`TABLE + 4 * i`, `pointer + 8 * i + 2`), the address is made a dword's number without a division; otherwise it is split in
  the routine, and a byte or a word tries its places.
- *Simulator.* One store for raw addresses, `stats()`, `bounds()`, deaths, `memory()` and `setMemory()`. What nobody
  wrote reads 0, with a note.
- *Played in Remastered* (2027-01-01, recording 20.22.05, one player; `probes/raw-memory.ts`, filled in at
  `probes/answers/raw-memory.txt`): all eleven lines word for word as in the lifted game, "Done: all ten ok".
- *Warnings* (`memoryWarning.ts`) on a fixed address: Remastered ends the game there, takes no write, or has not been
  seen to; the value is this computer's own. A write of a `local` value to shared memory is a warning too.
- *Checked:* `tests/raw-memory.test.ts` (simulator against the built map), and a probe in the lifted game.

Open: `Math.round(x / n)` and `Math.floor(x * 1.5)` of a dword from 2^31 up (`deaths()` too) take it as never below zero where
`/` and `Math.ceil` take it as signed, so they disagree without `i32()` or `u32()`; making them agree costs triggers in scripts
that exist. `deaths()` and `stats()` in a list
that is taken apart or looped over where it is written (`for (const v of [deaths(P1, u), deaths(P2, u)])`) are read where each is
used, so a change in between shows; raw memory in such a list is read where the list is written. (Reading all of them early was
tried and taken back: lists of units, `mouse()` and `chatted()` and rows were refused, and short loops cost 4 to 16 times the triggers.)
The guide text (scm-js's `docs/trigscript-language.md`, *The game's tables and memory*, once its
pin has this); a value read from one computer's own memory is warned of where it is read and not
followed from there, as `local.*` is; `stats()` fields with more than one cell (a speed, a name, a splash) and raw addresses do not
see each other in the simulator.

### B8. Built from the game (4.9.0)

Tables a map could not afford to compute while it runs, computed by running the lifted
game when the map is built:

- `ground.distance(a, b)` and `ground.region(x, y)`, from the game's own regions for this
  map (Walkability already reads them out of the lifted engine).
- Anything else a function of the map: `atBuild(() => …)` runs in the lifted game at build
  time and its result becomes a constant table.

Cost: map size. The hint says how many bytes each table adds.

**As built, first part: imported videos (2026-10-17).** Started with what S4 needed rather than the game's tables:
a video a script imports, and the tables made from it when the script is built.

```ts
import { fog } from "trigscript/fog";
import badApple from "./bad-apple.video";

program(async () => {
  fog.reveal(P1);
  await nextFrame();
  playWav("staredit\\wav\\badapple.ogg", 0);
  await fog.play(P1, badApple);          // or fog.light(P1, x, y, badApple, frame) each frame
});
```

- **The `.video` file** (`compiler/media.ts`) is one of the script's files, kept in the map with the others: the
  frames the editor decoded, a tile a pixel, ink or not, a frame for every frame of the game (42 ms, Fastest). The
  source video is not kept: what the build reads is the same on every computer, whichever browser or codec decoded it.
  One line of JSON, the frames compressed as JBIG compresses a fax — LZMA's binary range coder, the odds from 11 tiles
  around each (six of this frame, five of the frame before). Bad Apple, 5,216 frames of 128 × 96: **559 KB** of text,
  where runs of tiles were 2.1 MB; read back in 0.7 s, every tile exact. `import x from "./x.video"` is typed by a
  `declare module "*.video"` (a `Video`: sizes, length, `frameMs`, `seconds`, `frame(i)` as rows of text); the
  linker hands the value over, kept while the file's text is the same. A `.video` is no TypeScript: the compiler,
  Monaco and the archive keep it beside the code (and `.tsx` files, which the archive dropped on reopening since 2.0,
  are kept now too).
- **`cover(picture, shapes)`** (`compiler/cover.ts`), new in the language: the brushes whose union is a picture's ink,
  each a shape on ink only, greedy, largest gain first. Lazy greedy over one candidate a tile — the largest shape that
  fits there (the game's sight ranges nest, so a smaller one on the same tile never gains more; found by halves, a fit
  tested a row at a time on prefix sums), candidates a larger fitting neighbour holds dropped, gains kept as prefix
  sums of covered tiles. **2.6 ms a 128 × 96 frame**, where S4's encoder took 130. Ink thinner than any shape gets the
  smallest shape placed, of every place it covers the tile from, inside the picture and on the fewest dark tiles:
  0.36% of Bad Apple's tiles lit that are dark, where it was 0.80%. Of a video, every frame's brushes, worked out once
  while the file and the shapes stay the same (Bad Apple: 11.6 s the first compile, 285 ms after). `fog.picture` is
  `cover` now.
- **The fog library** draws a video: `fog.light(player, x, y, video, frame)` reads the frame's brushes out of two
  tables made when the script is built (a word a brush, `x | y << 8 | size << 16`, and where each frame starts), so a
  frame can be a variable; `fog.play(player, video, x?, y?)` is `game(async …)`, a frame each game frame.
- **Tables a program only reads** may hold 1,048,576 entries (4,096 before), and the IR carries one of 256 or more
  packed — base64 of the narrowest little-endian width (1–4 bytes) — which the lowering widens back with slices and
  puts in the map as one `Db` (`EUDArray(_from=EPD(Db(…)))`, no Python list of a value at a time). Bad Apple's IR is
  2.77 MB, within the eudplib plugin's 4 MB of data.
- **Language:** `"key" in value` folds when the value is known when the script is built (TypeScript's other way of
  narrowing a union of objects; `fog.light` tells a picture from a video so). The map's sounds are a name table,
  `sounds.BadApple` (the Sound Editor's list, by file name or path), and a WAV argument takes one.
- **Import Video…** (`videoImport.ts`, the Explorer's camera button, the More menu, the palette, or a video or picture
  dropped on the Explorer): a preview frame, the size in tiles (the map's width, the video's shape), the threshold, which
  parts are ink, the name. A picture becomes a `.ts` file of rows of text — editable, what `fog.picture` takes. Clicking
  a `.video` opens a viewer: play or scrub, the tiles or **as the fog draws it** (the brushes `cover` makes, tiles off
  the video in red, brushes a frame).
- **Decoding** (`videoDecode.ts`): the file taken apart — WebM and Matroska (EBML), MP4 and QuickTime (boxes, with
  composition offsets and the edit list for B-frames) — its samples handed to WebCodecs' `VideoDecoder`, every frame
  with its own time; each game frame takes the video's frame nearest its time, as ffmpeg's fps filter does. Bad Apple
  (AV1 in WebM) in **12 s** in the editor, 3.3 tiles a frame off the source frame nearest in time (ffmpeg's import:
  24.9). Where that cannot be done, the video plays in an element and frames not shown are sought. Found on the way,
  in a busy editor page in headless Chromium: the browser shows 7.5 frames a second, `requestVideoFrameCallback`'s
  `mediaTime` names an earlier frame than the element holds when the callback draws it (`VideoFrame.timestamp` and
  `.duration` are the frame's own), and a seek takes 66 ms — the first three ways tried came out 300 tiles a frame off.
- **Under Node:** `scripts/import-video.mts` makes a `.video` with ffmpeg; `scripts/script-files.mts` follows imports
  of videos.

**Checked:** `tests/media.test.ts` (the format both ways and cut short, `cover` exact on ink a shape wide and a thin
line kept inside, the library's shapes the same as `compiler/fogShapes.ts`, packing at each width, a script playing a
video whose tables light what `cover` meant frame by frame, a missing file, sounds, `.tsx` and `.video` in the
archive); `tests/video-decode.test.ts` (H.264 with B-frames in MP4, MOV and MKV, HEVC, VP8, VP9, AV1 in WebM and MP4,
made by ffmpeg on the spot). **In the lifted game** (`probes/bad-apple.ts`, built with `scripts/build-fixture.mts` on
S4's white board): all 5,176 frames from the first with ink equal their cover, nothing lit off the board, 0.49% of
tiles off the video (S4's hand-written map: 1.17%); 54k conditions and actions a frame on average, 151k at most — about
twice the hand-written eudplib, within the 500k budget. **In the editor** (headless Chromium, the local build):
Import Video… on the real file, the script's "Cannot find ./bad-apple.video" gone after it, 0 problems, the viewer.
**Played in Remastered (2026-10-17): it works**, and felt in time to the player. `trigscript-b8-bad-apple.scx`,
Classic graphics: the countdown lines 24 frames (1.008 s) apart, the picture on time after it, matching the source at
0.998 with no drift over 3:39. The recording put the song 0.7 s ahead of the picture throughout; the map plays both on
frame 241 (the simulator and the lifted game agree), and that recording's audio track is 0.86 s shorter than its
video, both said to start at 0 — the recorder's, not the map's. **Not yet:** grey levels and colour (a
renderer that needs them — the raycaster's textures — will say which); the game's own tables (`ground.distance`,
`atBuild`), the rest of B8.

**Images (built 2026-10-19, the build-time half).** A picture can now be kept as pixels rather than as ink: Import
Video… on a picture asks how to keep it — pixels in colour or in grey (an `.image` file), or rows of ink to edit (the
`.ts` as before) — and `import logo from "./logo.image"` gives an `Image` worked on when the script is built:
`width`, `height`, `color`, `transparent`, `grey/rgb/alpha(x, y)`, `crop`, `scale` (each pixel the average of what it
covers, colour weighted by alpha; a block of itself growing by a whole number), `flip`, `rotate`, `invert`, and at the
end `threshold(level, { ink })` (rows for `fog.picture`) or `tones(n)` (rows of digits for a library's own renderer).
A pixel under half opaque is never ink. Nothing reaches the game but what the script makes of it.
- **The file** (`compiler/image.ts`): one line of JSON, 1 to 1024 pixels each way, planes grey or green / red − green /
  blue − green, then alpha if any pixel is less than opaque; each plane predicted pixel by pixel by JPEG-LS's median
  edge detector, the miss coded with LZMA's range coder (now `compiler/rangeCoder.ts`, shared with `.video`) under odds
  chosen by how busy the neighbourhood is. Real pictures at 128 and 256 pixels came back exact and 15–40% smaller than
  PNG at its strongest, both in base64. The decoded pixels are kept, not the PNG or JPEG, for the reason a video's are.
- **The editor:** the dialog's preview shows the pixels (in grey when grey is chosen); its size defaults to the
  picture's own, 256 the longer way at most, 1024 at most typed. An `.image` in the Explorer has its own icon and hover;
  clicking it opens a viewer — the image, or a threshold as the fog draws it (brushes, tiles off in red) with the
  `fog.picture(logo.threshold(…))` line that makes it — from the same `Image` the build has.
- **Left out:** a dither. Floyd–Steinberg made 4,066 brushes of a 256 × 192 logo (the game creates about 950 in a
  frame), and scattered single tiles are thinner than the smallest sight shape, so the fog cannot draw them.
- **Halftone instead** (`image.halftone(cellWidth, cellHeight = width + 1, { diffuse })`): the fog's own way of
  showing grey. Each cell gets one brush or none — the fog's shapes that fit, the largest a tile past the cell so
  neighbours run together into white, moved in from the picture's edges, never past them — chosen by the light it
  adds that nothing lit before (spill into a neighbour counts for the cell that made it), what it misses diffused
  to the next cells; `diffuse: false` is an even grid. The rows carry their brushes and `fog.picture` draws those, so
  it is a brush a cell at most (covering the union again took a fifth to a half more where discs merge). Two first
  tries were worse: mixing "lit whole" cells with discs made ragged ink at 2.4 brushes a cell, and choosing by the
  cell's own share alone came out 10% light where discs spilled into cells already chosen.
- **The third tone, answered without a play:** whether a map can mark tiles never seen again (black, below fog grey).
  Remastered's own EUD emulator run on the dump (scm-sim-reader `remastered/probe.py`): 0x6D1260 reads 0xAF1080 and
  is writable, but reads at that address give 0 and writes change only the emulator's cache — the fog tile array is
  not the map's to write in Remastered. Two tones it is.
- **Probe built** (`probes/halftone.ts`, pictures from `probes/lib/halftone-gen.mts`, base map
  `probes/lib/raycaster-map.mts` with `MAP_NAME`): A ramps at 4 × 5, 6 × 7, 8 × 9 diffused; B the same even; C a lit
  ball in two tones and five halftones; D five pre-rendered walks of the raycaster's maze with walls greyer by distance
  and side (whole, 4 diffused / even, 6 diffused / even; at most 558 brushes a frame). Played once in Classic and once
  in Remastered graphics: does Remastered's blur melt the dots into grey, which cell size, and do diffused dots
  shimmer when the picture moves.
- **Played 2026-10-19** (one round, F5 switching graphics, recording 11.06.27.24; minimap crops Classic 388 wide at
  (338, 1040), Remastered 386 at (17, 1042) in 2560 × 1440): everything drew where built in both. **Classic:** dots,
  sharp — tile to tile 9–13 apart — though a diffused ramp's averages climb steadily (108 → 164). **Remastered: the
  dots melt** (tile to tile about 2) and a diffused ramp climbs 73 → 93; the ball at 6 × 7 undiffused reads as real
  shading. But Remastered's minimap has a third of Classic's contrast — lit 97 against fog 71, Classic 169 against
  104 — so every grey there is dim. Undiffused ramps show steps (in Remastered not even climbing evenly); diffused
  leaves a dot texture at 4 × 5 in Remastered. Walks: walls read as grey in Remastered, near against far faintly.
  Open: shimmer while walking, and whether to use it in the raycaster — the player's eye. The player: the two-tone ball still
  looks best; D2's dots are distracting, D4 better but not great.
- **Remastered's minimap, surveyed** (`probes/tile-survey.ts`, `probes/lib/tile-survey-map.mts`: six tilesets, 88 tiles
  each lit and in fog; recording 11.37.09.25, minimap at (18, 1041), 3.03 pixels a tile). Remastered draws a tile on
  the minimap as its art's average — the art's average luminance and the minimap's agree at 0.96–0.99 in every
  tileset — and draws fog as **0.64 of lit, for every tile**: the contrast's ratio is fixed, only brightness can be
  chosen. The brightest is **Ice snow** (tile 66, group 4, walkable): lit 130, fog 82, a gap of 48 — the board we used,
  Badlands 23778, is lit 86, fog 57, a gap of 29 there (its art averages 71; 1.16.1 takes one bright pixel of it). The
  best of the other tilesets: gaps 39–40. So a fog map for Remastered graphics wants snow (two thirds more contrast),
  one for Classic graphics Badlands 23778 — Classic's minimap is still the sharper and wider (169 against 104).
- **Snow played in Remastered** (recording 11.54.03.26: raycaster, halftone probe, Bad Apple, built with `BOARD=snow`
  / `BA_TILE=66`): lit 129, fog 82, as surveyed. The fine grate texture the earlier Remastered recording showed was
  Badlands 23778's own HD art; snow is smooth. Diffused ramps climb 86 → 125 (twice Badlands' range), still smooth;
  halftone dots show as soft blobs; the walk at 4 × 5 undiffused reads most like shading. Outlines and silhouettes
  clean and soft-edged.
- **Not yet:** the runtime half — an image as a table a program reads while the game runs (textures, sprites, a level
  painted as a picture) — waits for the lowering work on `backend-limits`.

**Checked:** `tests/image.test.ts` (the format both ways — grey, colour, transparency, noise, one pixel — cut short,
too big, kept in the archive; every operation on a known picture; a script importing one, drawing it in the fog, a type
mistake and a build-time mistake each said on their line). **In the editor** (headless Chromium, the local build): a
PNG dropped on the Explorer, each way of keeping it previewed, imported, a script using it 0 problems, the viewer.

### Sounds: the probe (played 2026-10-19)

Wanted: sound effects and music from a program. Before the language: what StarCraft: Remastered does with sounds a
program plays (`probes/sound-probe.ts`; its sounds made by `probes/lib/sound-probe-map.mts`, each a tone or click of
its own so the audio says which played and when). Played, two rounds, recording 12.22.41.27; measured from its audio
(48 kHz, digital silence between sounds, so a start is read to the sample). Both rounds agree to the sample.

- **Timing.** A sound starts on a 21.3 ms grid — 1 024 samples at 48 kHz, the mixer's buffer — so up to one buffer
  after its frame (12–14 ms standard deviation); the spacing over time is exact (6 frames: 252.2 ms on average).
  One every frame plays every time (60 of 60). Good enough for music at game speeds; not for sub-buffer flams.
- **The WAV list.** A sound named by no WAV slot starts on the same grid as a listed one, the first time too: no
  loading delay. The list is for the editor, not for timing.
- **Again is another.** Playing a sound that is still playing starts a second copy beside it; there is no restart,
  and no action stops a sound — a note's length is the file's.
- **Voices.** 32 different sounds at once, all heard to their ends: none cut, none dropped.
- **Copies add.** Eight copies in one frame are exactly eight times as loud — summed, no limiter: a library keeps its
  own headroom.
- **Loudness kept.** A tone written at a quarter of another comes out at exactly a quarter: a gain made when the
  script is built is the gain heard.
- **Formats.** 8- and 16-bit PCM at 11, 22, 44 (stereo) and 48 kHz, IMA ADPCM and Ogg Vorbis all play; **Ogg Opus
  is silent.** Programs are Remastered-only, so Vorbis is open to them; IMA ADPCM is a quarter of 16-bit PCM and
  simple to write in the editor, where no Vorbis encoder is at hand.

So the music library can fire notes per frame (42 ms on Fastest) from pitched copies made at build, overlapping
freely within 32 voices, each note's length and loudness baked into its file.

### Sounds: layer 2, a script's own sounds (built 2026-10-19)

- **`.sound` files** (`compiler/sound.ts`): Import Video… on any sound file the browser decodes makes one — mono IMA
  ADPCM at 11, 22 or 44 kHz, the coding the game's own sounds use, kept as decoded (`soundImport.ts`: an offline
  render does the resampling and the mix to mono; a waveform, Play and Stop). Up to ten minutes.
- **`Clip`, when the script is built**: `trim`, `gain`, `fade`, `reverse`, `pitch` (a sampler's: faster and higher),
  `then`, `mix`, `repeat`, `seconds`, `rate`, `peak`; `tone(pitch | "A4", seconds, { wave, volume })` (square and
  saw rounded off by PolyBLEP, so nothing folds back past half the rate), `noise`, `silence`.
- **Into the map**: `playWav(clip)` puts the clip in the archive as `staredit\wav\trigscript-<hash>.wav` when the
  script is built, once however often it is played (the runtime's text argument takes a clip, so a program and a
  trigger both do); Apply writes them and takes out the ones no longer played (`script.ts` `withSounds`).
- **ADPCM or 16-bit.** The sound demo (`probes/sound-demo.ts`, played 2026-10-19: "very nice, though C is a bit harsh
  at the end of each note"): ADPCM codes each sample as a step from the last, and a square wave's jumps came back
  at 12–17 dB of fidelity, heard as harsh; a plucked string's pitched notes at 18–24 dB sounded clean, and noise at
  11–15 dB fine (the error is lost in it). So a clip goes in as 16-bit PCM when it is a tone (it repeats itself,
  `periodicity` ≥ 0.5) and ADPCM would keep it under 18 dB; otherwise ADPCM, a quarter of the size. The demo: 17
  ADPCM, 6 16-bit (the square notes), 217 KB.
- **A gap for the music library:** `if (clip)` on a value known when the script is built (a rest as null in an
  unrolled loop) is taken as a game condition and refused; the demo plays a short silence for a rest instead.

### Sounds: layer 3, "trigscript/music" (built 2026-10-19)

- **Instruments**, when the script is built: `music.sampler(clip, root)` (every note the recording played faster or
  slower), `music.synth({ wave, volume, attack, decay, sustain, release })` (a tone through `Clip.envelope`, new),
  `music.kit({ k: kick, s: snare, … })` (a clip a letter). `instrument.note("C6", 0.1)` is a clip on its own — a sound
  effect from an instrument. Notes are remembered, so a note played twice is one clip and one file.
- **Patterns**: steps a word each — a note's name starts it, `+` joins a chord, `-` holds, `.` rests, `|` is for the
  eye; a kit's step is its letters. `music.song({ bpm, steps }, ...tracks)` works it all out: a step is a whole number
  of frames, so the tempo is the nearest that fits (`song.bpm`); the song is two tables — the frame each note starts on
  and which clip it is — and its clips. More than 32 notes at once is refused, at the step it happens.
- **Playing**: `music.play(song)` reads the tables while the game runs: sleep to the next note's frame, then the clip
  by its number — a test a clip, unrolled over the song's clips, which stay values of the build (a clip is no value a
  program holds). `music.loop(song)` repeats it; `start()` puts either beside the program. `music.render(song)` mixes
  the song into one clip when the script is built (`mixdown`, new): exact timing, one sound, but its size — a tonal mix
  goes in as 16-bit (Ode to Joy's 19 seconds: 832 KB).
- **The language**: \`if (clip)\` on a value of the build is decided at build — null or undefined false, any other
  object true, as in JavaScript — after every kind of the game's own (a condition, a read, a table, input) is tried.
- **Checked**: `tests/music.test.ts` — tempo rounding, holds, chords, a kit, the voice limit, a bad note, playback on
  the right frames in the simulator, a render. **Demo** `probes/music-demo.ts` (Ode to Joy, four tracks, 33 clips,
  1.1 MB, about 285 conditions and actions a frame): lifted game clean. **Played 2026-10-19** (recording 13.07.38.31):
  note by note against the same song mixed at build, onset by onset (34 of them): 7.8 ms apart on average (sd), 16 at
  most, no drift over the song; equally loud second by second; a hit every 589.5 ms for the 588 written.

### Sounds: step 1 of the quality work, the format and the master (built 2026-10-19)

The user's direction after the music demo: make the instruments and the sound good enough for a showpiece — an
arrangement of Korobeiniki (the folk song is in the public domain; the Tetris arrangements and look are not, so the
parts around the melody are our own). Step 1 is what every later step sounds through: the file the map gets, the rate
a mix is made at, two channels, and a limiter. Steps after it: the instruments themselves (filters, detune, FM,
reverb, delay, drive), song structure, music that follows the game.

- **Ogg Vorbis** (`compiler/vorbis.ts`): libvorbis + libogg compiled to WebAssembly by wasm-media-encoders 0.7.0 (MIT;
  BSD), its `ogg.wasm` copied to `dist/vorbis.wasm` by the build with a LEGAL file; our own glue, a few calls into its
  exports, instantiated synchronously (the package's JavaScript carries both its encoders inline and only
  instantiates asynchronously). A clip a program plays that lasts 2 seconds or more goes in as Ogg Vorbis at
  quality 5; a shorter one stays a WAV (they start on their frame — Ogg's start is not measured yet), as does an
  untouched import (its own ADPCM), one made `wav()`, and any clip a `trigger()` plays (1.16.1 plays those triggers and
  no Ogg). The fixed stream serial makes the file the same for the same samples — in Node and in the browser alike.
- **Encoded only for a build.** A compile names an Ogg clip by a hash of its samples; the compile worker encodes it
  when the request says `sounds` (Apply, `service.build`), fetching `dist/vorbis.wasm` once, and keeps 32 encoded files
  by name. A check as the user types leaves the name alone and does not send the samples back. `withSounds` refuses a
  sound with no bytes that the map does not already hold. Three minutes of two channels encode in about 1.5 s.
- **Two channels**: `Clip.channels`, `pan(position)` (a balance, so 0 is the clip as it was), `mono()`; a mix, a join
  or a mixdown with a two-channel part is two channels. A short two-channel clip is 16-bit WAV. Tracks take
  `{ pan, volume }`, each clip a track plays made once.
- **Resampling** by a windowed sinc (Blackman, 16 each side, cutoff at the lower rate's half) in place of straight
  lines, which dulled the top and folded a pitched-up note's harmonics back down (a 3 kHz sine an octave up: images
  under 0.2 % now).
- **The limiter** (`Clip.limit`, `normalize`): look-ahead 5 ms (the lowest need over the next 5 ms, averaged over 5 ms,
  so the gain is down smoothly before the peak and never above what it needs), release 0.1 s, the two sides together.
  Ceiling −1.5 dB: Ogg Vorbis comes back up to a dB louder at its peaks (a song limited to −1 dB decoded at −0.16 dB;
  at −1.5 dB, −0.45).
- **`music.render(song, { rate, limit })`**: the notes made again at 44 100 Hz (a song's own clips, for play, stay at
  22 050), through the limiter unless `limit: false`.
- **Measured** on `probes/korobeiniki-ab.ts` (32 s, seven tracks; A as before: 22 050 Hz, one channel, ADPCM WAV,
  turned down to fit; B: 44 100 Hz, panned, limited, Ogg): above 11 kHz A has nothing (−56 dB), B −36 dB; B's sides
  (L − R) −27 dB; B 2.1 dB louder at the same peak; A 355 KB, B 559 KB. Compile with both renders 1.1 s, encode 0.3 s.
  Lifted game clean (0 ending, A at frame 98, B at 930). Headless Chromium through the real compile worker: a check
  returns the name only, a build the Ogg (558 554 bytes, as Node), a second build from the cache.
- **Played 2026-10-19** (recording 13.59.06.34): A at 6.771 s, B at 41.715 s, A again at 76.659 s — 34.944 s apart
  both times, the 832 frames written: the Ogg starts as the WAV does and costs the game no time. B as heard against
  the file: 31.9 dB over all 32 s (the recording's AAC; the WAV A came back at 24.5), the worst 100 ms 19.5 dB — no
  dropout; L − R follows the file's at 0.996; peaks back at 0.97 of full scale (the whole 1.08×, the peaks 1.00–1.05×:
  something after the game rounds the top off gently) — no clipping.
- **Found on the way:** `ranges.ts` read `process.env` in the browser's worker, where there is none — every program
  failed to compile in the editor. Guarded (its own commit).

### Sounds: step 2, the instruments and the effects (built 2026-10-19)

User after step 1's A/B: "B sounds way better, go for step 2".

- **Effects** (`compiler/dsp.ts`, as `Clip` methods): `filter` — a trapezoidal state-variable filter (lowpass, highpass,
  bandpass, notch; cutoff a number or [seconds, hertz] points swept log-linearly; resonance 0 … 1) and cookbook
  biquads (lowshelf, highshelf, peak); `drive(dB)` — tanh at twice the rate; `delay` — feedback with a lowpass in the
  loop, ping-pong; `reverb` — a plate after Dattorro (four diffusers, a figure-eight tank with modulated allpasses,
  seven taps a side: L/R correlation 0.00); `chorus`; `compress` (soft knee, linked). Measured: the 1 kHz lowpass
  −3.1 dB at its cutoff, the +6 dB shelf +5.9, plucks within 0.1 cent.
- **Sources**: `tone` takes [seconds, pitch] points (glides) and `voices`/`detune`/`width` (supersaw, two channels);
  `fm()` two operators, index points, feedback; `pluck()` Karplus–Strong, tuned by a fractional delay.
- **The library**: `music.synth` gets a filter with its own envelope (octaves above the cutoff), unison, drive, glide;
  `music.fmSynth`, `music.strings`; `music.presets` (supersaw, pad, bass, acid, lead, chip, keys, bell, pluck) and
  `music.drums()` (k s c h o t r, 44.1 kHz) written in TrigScript itself on the public API. Tracks take `fx` (on the
  whole part in `render`, on each note in `play`) and `reverb` (a send); `render` takes `reverb` (the shared room) and
  `master`. A song's bar is a whole number of frames, a step need not be (sixteenths at 143 bpm are 2.5): `play` puts
  a note on its nearest frame (the mixer's own grid is 21 ms). The 32-voice limit moved from `song()` to `play` (the
  note tables are made when first read; a getter that refuses is a build error now — `structured.ts`'s `readField`).
- **Lazy clips.** The first arrangement took 8 s to compile, every check as the user types: a check reruns the whole
  script, renders and all. A cache by recipe did not help — the song's intermediate parts are ~125M samples against a
  32M budget, so LRU thrashed and the second compile missed everything. What fixed it: a clip knows its length,
  channels and recipe key at once and works its samples out only when asked (`peak`, a build's file). A check
  (`CompileOptions.sounds: false`, the worker's default without `sounds`) names each clip's file by its key — with an
  `ENGINE` tag so changed DSP never keeps a map's old bytes — and makes no sample. Reverb and echo tails are formulas
  (a plate's: 1.24 / −ln decay s) so lengths need no samples. Clips made the same way are one object (a weak-reference
  map). Hot loops are plain loops (typed-array `map()` and a closure a sample were most of the 8 s). Builds get 60 s.
- **Measured** (`probes/korobeiniki.ts`: 34 bars, nine tracks, intro / A1 / A2 / break / A3 / outro, 63 s; A = step 1's
  mix): check 0.6 s cold, 0.4 warm in Node; headless Chromium worker check 1.1 s, build 3.6 s, re-check after an edit
  0.26 s, second build 0.24 s, the Ogg bytes as Node's. Stems balanced by LUFS (supersaw +6 dB, bell −6, keys −3, …);
  the mix −11.8 LUFS (A −10.9), sections −22 → −12.5 → −12 → −13.5 → −11.8, peak −0.27 dB decoded; 1.25 MB Ogg. Lifted
  game clean. Map 1.8 MB.
- **Found on the way:** the key hash's second half could go negative (`b ^ (b >>> 15)` is signed), putting a minus
  in a file's name that `isBuiltSound` would not know — fixed, and every name of 200 checked.
- **Played 2026-10-19** (recording 16.08.43.37): A at 4.894 s, B at 39.859 s — 34.965 s apart. B as heard against the
  file: the same level within 0.2 dB, second by second; no drift over 63 s (the best lag 0 samples in every 10 s);
  27 dB below 6 kHz and 8.5 dB above it (hats and air, 14% of the energy: the recording's AAC, A's sparser top came back
  at 31.9 dB as before), the worst second 14 dB — no dropout; L − R follows the file's at 0.990; peaks 0.94 — no
  clipping; the tail down to the recording's floor (−95 dB). User: "b sounds pretty sick yeah, maybe too strong/loud on
  the beat/drums but thats stylistic complaints only" — the kit goes down in the showpiece's mix (step 5), not here.

### Sounds: step 3, writing a song (built 2026-10-19)

User after step 2: "go for step 3". Nothing here makes a new sound beyond three clips; it is all for writing songs.

- **Patterns.** "@" after a step's notes or letters says how loud ("C4+E4@0.6", "kh@1.3"; 0 to 4). `transpose`,
  `stretch` (eighths written as sixteenths), `repeat`, `beat` (a kit's bar from the steps each letter plays on).
- **Chords.** `chord("E", 3, 1)` → "G#3+B3+E4": 23 kinds ("m", "7", "maj7", "m7b5", "sus4", "add9", …), inversions,
  "C/E" over another bass. `over(chord, template)` draws a chord's notes by number (1 the lowest, past the last round
  again an octave up, ^ and _ an octave either way): an arpeggio, a bass line, a comp. `chords(progression, template,
  { octave, lead })` a template a chord; `lead` turns each chord to the inversion whose notes move least from the one
  before — "Am E Dm C" comes out as step 2's hand-written voicings.
- **Sections.** `part(instrument, how heard)`, `section(bars, { part: pattern }, { name, fx, volume })`,
  `arrange(options, parts, ...sections)`. A pattern shorter than its section plays again until it is full (it must
  divide it); a part a section does not name rests; `section.with({ lead: null, saw: tune })` is the section changed.
  `song.sections` says where each is (bar, frame) — for step 4's stems and the visualizer. A section's `fx` take its
  length (`{ seconds, bars, bar }`) for their points; its notes are mixed apart from the section's start, tails and
  all, and through them, before the part's own fx — so `render` only: `play` refuses a song with them, in words. A
  section's `volume` is a velocity, so it plays either way.
- **Swing**: every second step `swing` of a step late; a note runs to its swung end step.
- **Between sections**: `riser(seconds)` (noise through a resonant band opening, a detuned saw rising), `impact()`,
  the kit's crash (`x`), `pump(beat)` (a part ducking on each beat, as under a kick), `bars(bpm, n)` — seconds of n
  bars as a song plays them, for a riser's length.
- **Proof.** Step 2's arrangement written again with `arrange` (`probes/korobeiniki-form.ts`, A) gives the same Ogg to
  the byte (`trigscript-120f8d218410588b.ogg`): a song of sections is a song of tracks, the same recipes.
- **B** (73 s, 40 bars): intro (filters opening) / verse / build (riser, snare roll in crescendo, half a bar of
  silence) / drop (four on the floor, impact, pumping) / break / the last verse a tone up / outro (the pad closing).
  The kit at 0.6 for the user's "maybe too strong/loud on the beat/drums": before the master the drums are 2 LU under
  everything else together (in A they matched it). Sections before the master −21 / −13.7 / −13.3 / −12.5 / −15.3 /
  −12.4 / −15.8 LUFS; through a gentler master (threshold −12) −18.5 / −12.9 / −11.4 / −11.5 / −13.3 / −11.4 / −15.7,
  −12.1 in all, peak −0.57 dB. The check 0.8 s. Lifted game clean. Map 2.7 MB.

- **Played 2026-10-19** (recording 16.56.34.39): A at 7.631 s, B at 73.488 s — 65.857 s apart, the 1,568 frames
  the program waits (A's 1,496 and 72). B against the file: the same level within 0.3 dB second by second; the lag
  −34 samples at every 10 s, so no drift over 71 s; 27 dB below 6 kHz, 9.5 above (the recording's AAC, as before); the
  worst second 12.9 dB — no dropout; L − R follows the file's at 0.990; peaks 0.94 — no clipping; the outro's tail
  followed down to −79 dB, under the recording's floor after. User: "B sounds amazing".
- **MIDI** (3e669dc). Import Video… takes a `.mid`: `compiler/notes.ts` reads formats 0 and 1 (running status, a
  note struck again ending the first, the first tempo, the time signature as quarter notes a bar, names, programs,
  channel 10 the drums) into a `.notes` file of the script — a note four numbers in 960ths of a beat, the MIDI file not
  kept. Clicking one shows a roll, a colour a track, and plays it roughly (a sine a note). `music.midi(notes, parts,
  { steps, bpm, swing, drums })` makes a song of the tracks `parts` names (by name, or place from 0): notes to the
  nearest step, velocity / 100 as "@" in twentieths, overlapping notes split into voices (a note joins a chord struck
  with it, of its length and velocity, else the first voice free), a kit's letters by General MIDI number. Windows'
  own town.mid (11 tracks, 2,121 notes, never committed): check 0.7 s, build 3.2 s. The dialog and the viewer are
  type-checked, not yet run in a browser.
- **The limiter judged by its samples let the wave between them over** — found with town.mid, decoded at 0.99. The
  limited PCM's samples peaked at −2.0 dB and its true peak at −0.4: the overshoot was ours, not Vorbis's. `limit` now
  takes each sample's need from its true peak (windowed sinc, 16 a side, each eighth of a sample; computed only near
  samples over half the ceiling), the ceiling back at −1.5 dB: true peaks −1.5, decoded sample peaks −0.7 (town),
  −0.9 (step 2's mix), −1.1 (step 3's B). 8 a side under-read a wave near 22 kHz by 0.4 dB. `ENGINE` is "sound 3": a
  file's name says how it was made, and a map keeps a file whose name it has, so a change in what a method does must
  change it. The map played for step 3 was built before this (edb73ee).

### Sounds: step 4, music that follows the game (built 2026-10-19)

User after step 3 ("B sounds amazing"): "go for step 4".

- **What the game allows.** No sound stops; a sound starts on the mixer's 21.3 ms grid after its frame; 32 at once,
  added with no limiter. So the unit is a bar: `music.stems(song, { layers, tail, quality, peak, stingers })` cuts a
  song of sections into a clip a bar a layer — the notes that start in the bar with their releases, echoes and reverb
  (each bar its own reverb from its own sends), so a bar overlaps what follows whatever follows it. A bar the same as
  another is the same clip. A bar under a section's effects is mixed where it falls in the whole section, then cut out,
  so a sweep or a pump is where it was.
- **Tails.** A bar's clip keeps `tail` (2 s) after its last note ends, faded over the last second — the bars after
  cover the rest; a layer's last bar keeps all of it (the outro rings out). From the bar line instead of the last note
  cut the build's four-bar riser before its top (−3.7 dB of highs): measured, fixed. 3 s → 2 s: 7.2 → 6.5 MB.
- **Level.** The game adds the clips up, so there is no master compressor or limiter over them: `together(parts)`
  (sound.ts, new) turns every bar down by one gain until the song played through stays under 0.84 between samples,
  worked out when a build needs it. Played through, every layer on: −16.3 LUFS, sample peak −1.9 dB, true −1.2 (B was
  −12.1 through its master). Baking the master's gain curve into each bar would make it as loud, but a bar played twice
  would then be two files, and a check must name files without samples — not done.
- **Size.** `Clip.ogg(quality)` (new): Ogg Vorbis at its own quality, however short. Bars at 4 (70% of 5's bytes, by
  ffmpeg's encoder on 20 of them). Korobeiniki, 40 bars × 4 layers: 114 distinct clips, all Ogg, 5.4 MB (8.0 MB before
  the section-effect bars stopped running to their section's end and the tails were cut). The bass bars, 1.7 s, are
  the first short Oggs a map plays: the recording says whether they start on time.
- **Faithful.** Every bar summed at its time against the continuous render (no master) scaled by one gain: the
  samples differ (10 dB: chorus and the plate's modulation start again each bar) but lows, mids and highs match second
  by second within 0–0.5 / −0.1–1.0 / 0–1.5 dB (the highs the bars' master shelf, +1.5 dB at 9 kHz).
- **The game side.** `class Band` (made inside the program; fields the game holds: section, bar, count, at, next/now,
  loop, on[8], stung, playing; `go`, `queue`, `mute`, `unmute`, `sting`, `stop`) and `conduct(stems, band)`, a task
  sleeping a bar at a time: on the bar line a pending section, then each layer's clip by unrolled test (a clip is no
  value a program holds — `const c = s.bars[k][b][l]` in game code is refused; written inline it folds), the stinger,
  then on, wrapping a section or the song. Simulated in the tests: jump, mute, stinger, loop at the bar lines.
- **Probe** `probes/korobeiniki-band.ts` (step 3's B as stems, 4 layers; keys 1–7 sections, D B H M layers, L loop,
  Space crash): build 18 s, map 5.6 MB, check 1.1 s, lifted game clean.

- **Played 2026-10-19** (recording 17.53.58.41; the untouched pass from 3.180 s, then keys). Each bar's start
  against the bars summed at exact times, by correlation of its first 0.35 s (all 40 clear, 0.53–1.00): 0, 5.3, 10.6,
  16.0 ms and round again — the mixer's 21.3 ms grid (1,024 samples at 48 kHz): a bar is 78.75 of its buffers, so each
  bar lands a quarter later in one and every fourth wraps; mean 9.1, sd 7.3, never more than one buffer. The frames
  themselves are steady. A bar of 32 frames (1,344 ms, 63 buffers) would land the same each time, but only at 48 kHz
  — the grid is the player's device's. The level: 60 s within 0.05 dB of the file, seconds within 0.7 dB; the
  untouched pass peaked at 0.824 (the file 0.831). **The bass bars — the first short Oggs — start on the grid as the
  rest do** (lows: lag 5.3 / 10.7 ms, correlation 1.00), but alone in the intro the lows came 2.3–2.4 dB under the
  file with the same shape: **the game plays an Ogg of one channel 2.4 dB quieter** (step 1's one-channel WAV came at
  its level). Fixed: an Ogg always goes in with two channels ("stereo" in its name). **Steered, it reached 0.998 once**
  (144.3 s, a riser then the drop's hit): the stinger, crash + impact, played at its own level over the drop. Fixed:
  `together(…, { over })` leaves room for a clip that may play on top at any of its times and turns it down with the
  rest; `stems` passes the stingers at every bar line. With that stinger the song went to −19.0 LUFS; the probe's is
  now the crash alone at 0.7: −16.6 LUFS, the worst bar line with a crash 0.811. Rebuilt the map (5.6 MB).

- **User after the second play: "it felt great - waiting for the next bar line took a bit too long imo if
  sometime important happens but it wasnt bad".** A sound cannot be stopped, so a change cannot land mid-piece (the
  piece's remaining beats would sound over the new section). Two answers: `conduct` now wakes every beat and plays a
  stinger on the next one (≤ 0.42 s at 143); `stems({ every })` cuts every few beats (a number dividing the bar's;
  its frames whole) — `Band.piece` / `beat`, `Stems.pieces` / `every` / `waits`, `Song.beats`. Korobeiniki: bars 114
  files, 5.5 MB, 13 sounds at once; half bars 190, 7.4 MB, 20 (12 left of 32), build 18 s. The half-bar map is
  Maps/TrigScript/trigscript-korobeiniki-halfbar.scx beside the bar one.

### Sounds: how to make the Korobeiniki work again (2026-10-19)

User after the half-bar map: "half bars is fine … map size isnt a problem. we're going for polish and wow factor.
make sure we know how to reproduce this track and work". Half bars (`every: 2`) are the choice for the showpiece. The
showpiece (step 5: the falling-block game restyled, the music following it, the visualizer) waits until the language
work is done.

**The track.** Korobeiniki is a Russian folk song in the public domain: the melody only is the folk song's; the bass,
chords, arpeggios, counter-lines, drums and form are ours. Never Hirokazu Tanaka's Game Boy bass or countermelody or
any official arrangement; no "Tetris" in a map's or video's name (a description may say "the Tetris theme"); no
official Tetris look (a 10 × 20 well, the official pieces or colours — Tetris Holding v. Xio). The StarCraft race-theme
remix is only for a video: never committed, never in the registry or on scmjs.dev, no download linked.

| Probe (`probes/`) | What it is | Its sheet (`probes/answers/`) |
| --- | --- | --- |
| `korobeiniki-ab.ts` | step 1: the same notes before (22 kHz mono WAV) and after (44.1 kHz stereo, limiter, Ogg) | `korobeiniki-ab.txt` |
| `korobeiniki.ts` | step 2: A = step 1's mix, B = the first arrangement (presets, drums, effects; 34 bars, 63 s) | `korobeiniki.txt` |
| `korobeiniki-form.ts` | step 3: A = step 2's B as sections; B = **the track** (40 bars, 73 s: intro, verse, build, drop, break, last verse a tone up, outro) | `korobeiniki-form.txt` |
| `korobeiniki-band.ts` | step 4: the track cut in half bars, four layers, steered by keys (1–7, D B H M, L, Space) | `korobeiniki-band.txt` (`-bars.txt`: the whole-bar build) |

**Making a map** (a scm-js checkout beside this one with its tileset data, and plugin-eudplib, as for every probe):

    npx tsx probes/lib/raycaster-map.mts fixtures/eud/sound-base.scx            # the base map, once
    npx tsx scripts/build-fixture.mts probes/korobeiniki-band.ts fixtures/eud/korobeiniki-band.scx fixtures/eud/sound-base.scx
    SCM_SIM_DIR=../scm-sim-eud npx tsx scripts/game-check.mts probes/korobeiniki-band.ts --frames=3800 fixtures/eud/sound-base.scx

and it goes in Remastered's maps folder, `TrigScript/`, with its sheet. Played as a multiplayer game, alone, the
game's music off, recorded.

**The sounds as the map gets them**, to listen to or compare: `npx tsx scripts/sound-dump.mts <probe> <folder>` (the
names alone: `--check`). The song as the game plays it piece by piece, every layer on:
`--append 'program(async () => { playWav(st.playthrough.ogg(5), 0); });'` on the band probe — the largest file.
A file's name says how it was made (`ENGINE` in sound.ts); since the true-peak limiter ("sound 3") the names differ
from the ones the recordings of steps 1–3 heard, and the bytes a little.

**A recording checked:** `npx tsx scripts/recording-check.mts <recording.mp4> <ref.ogg>…` finds each reference after
the one before and says where it starts, how far after the last (in frames), the level against the file second by
second, the lag at every 10 s (drift), how close below and above 6 kHz, the worst second, L − R, peaks;
`--pieces=0.84` (half bars at 143) adds each piece's start against the playthrough. What the recordings gave is under
each step above; the recorder's AAC is what blurs the top (7–10 dB above 6 kHz), not the game.

### Closures and the missing methods (built 2026-10-17)

The language gaps a TypeScript programmer meets first, after B3–B5, closed before the libraries (`screen`, `ui`):

```ts
function makeCounter() { let count = 0; return () => ++count; }
const hs: (() => number)[] = [];
for (let i = 0; i < n; i++) hs.push(() => i);          // one i for each turn, as JavaScript has it
function counter() { let c = 0; return { inc: () => { c++; }, get: () => c }; }

const [cmd, who, amount] = line.trim().split(" ");
if (cmd == "-give" && !isNaN(parseInt(amount))) give(parseInt(who), parseInt(amount));
queue.push(x); const next = queue.shift() ?? -1; xs.splice(i, 1); xs.at(-1);
```

**Closures over locals** (`compiler/closures.ts`, IR 24). B3 refused a kept function that used a variable of the
block it was written in; the open decision above chose between "`let` only when the closure does not outlive its
frame" and reference-counted environments. Built: environments, counted.
- *What is kept where.* A variable a kept function uses is a cell of an array of its own at a row of a pool (1 023 rows
  a program, a player's own in a per-player program); the block it is declared in makes a row each time it runs, its
  parent the row around it. A closure is a row too: the function and the row it was made in. A function that keeps
  nothing is `FN_BASE` (2²⁰) plus its id, as B3's numbers were, moved out of the pool's way; a dispatcher takes a
  closure apart and hands the function its environment as a last parameter.
- *Which variables.* Found by walking the program once: the B3 watch, which refused, now records the declaration, and
  the program is walked again with those kept in environments (`compiler.ts`, up to five walks; only the last one's
  errors are said). Nothing is kept that no kept function uses: a function known when built (an arrow handed down,
  `xs.forEach(…)`) costs what it did.
- *Lifetime.* Counted, deferred: every store into a place that may hold a reference (found to a fixed point from
  what `make` gives) holds the new one and lets go of the old; a row at 0 is queued, and the program's next wait gives
  back what is still at 0 there. So a closure only just made, on its way into a variable, is never let go of under it,
  and one made and dropped in the same frame costs no sweep of its own. Parameters and results are not counted.
- *JavaScript's semantics, checked against it:* the function and its closures share the variable (a write either side
  is seen by the other); two closures of one run share it (`{ inc, get }`); a copy of a closure is the same closure
  (`a === b`); the `let` of a `for` is copied into a new environment at the end of each turn, before the update.
- *Not yet:* a function that calls itself may not declare a variable a kept function uses (its variables go on the
  stack, where nothing counts them); an array or a record of the function kept by a closure (copy it into the program,
  or into fields); more than 1 023 alive at once (said once, and the new one does nothing).
- *Cost, lifted game:* a variable-index read is about 70 conditions and actions, a write 15. A turn that makes an
  environment and a closure, calls it and lets go of the one before: about 1 700 (2 800 before the counting was made
  to read one cell where it read three). Found on the way, for every program: `xs[i] = xs[i] + n` (`xs[i] += n`) now
  lowers to the game's own Add (`EUDArray.iadditem`), nothing read — 85 down to about 25.

**Also found missing, and built:** `++n`, `n--`, `n = v`, `n += v` used as values (`return ++count`, `ids[k++] = id`,
`while (n-- > 0)`), as a call inlined where the expression is, so `&&` and `?:` run it only when JavaScript would; a
function may give a record it makes (`return { inc, get }`, `() => ({ x, y })`), inlined where it is called, as an
instance already could; `join` of an array is worked out where it is used (it was worked out before the statement it
was in, so `${xs.unshift(5)} ${xs.join()}` read the array too early).

**Texts:** `trim` / `trimStart` / `trimEnd`, `replace` / `replaceAll` (a text to find; an empty one matches before
every character, as JavaScript's), `toUpperCase` / `toLowerCase` (A–Z only; Korean is left as it is), `lastIndexOf`,
`split(sep, limit?)` (an array of texts, taken apart with `const [a, b] = …`, indexed, looped over), `parseInt(s,
radix?)`, `Number(s)`, `Number.parseInt`. A number of a program is never NaN, so `isNaN(parseInt(s))` /
`Number.isNaN(Number(s))` is compiled as "has no number at its start", and `isNaN` of anything else is refused with
that said. Regular expressions and `replace` with a function are refused.

**Arrays:** `shift` (a value, or `?? other` for an empty one), `unshift` (gives the new length), `splice(start,
deleteCount?, ...items)` standing on its own, `at(i)` (from the end below zero; `?? other` past either end), `lastIndexOf`,
`join` of numbers and booleans — on arrays of numbers, booleans, texts, records and units. One routine (`spliceRows`)
moves rows for all of them: the rows taken out give their blocks back, the rest move up or down a cell a column, and
the new rows are emptied before they are filled, so a text or an inner array that moved is never given back twice.
A `const` array that only these change is the program's (`hoist.ts`), not a list of the script.

**Checked:** `tests/closures.test.ts` (20) and `tests/text-array-methods.test.ts` (20), each body also run as
JavaScript and the prints compared; `tests/function-values.test.ts`'s two refusals are now working examples. In the
lifted game and the simulator, the same lines: `probes/game-closures.ts` (6: counters, a turn's own `i`, shared
variables, closures inside closures, handlers fired frames later, 3 000 made and let go of across 30 frames with the
kept ones still there) and `probes/game-text-arrays.ts` (4).

### Components, functions from any file, and the first libraries: ui and screen (built 2026-10-17)

The libraries the language was missing, and what they needed of it first.

**Language, found missing while writing them:**
- *JSX components.* `<Meter label="HP" value={hp} max={100} />`: a function of your own as an element. Its props are a
  record of the attributes (an optional one left out is `undefined`, which `??` folds; `children` is the text between
  the tags, typed `Children`), and its text is written into the text it stands in — its `<line>`s are lines there, as
  React has it, not a text pasted onto the line before. A component is a function declared in the program, a `const`
  arrow, a `game()` function, or (below) a function at the top of any file; its body is an expression or statements
  ending with the one `return <…/>`.
- *Functions from any file.* As classes from any file already were: a function declared at the top of a file — or a
  `const` arrow there — is called by a program with its own values without `game()`, planned as a game function is,
  its errors said only where a program uses it so. Called with values the script knows, it still runs when the script
  is built, whatever JavaScript it uses. Kept in an array or a record (`const fs = [a, b]`) it is the program's function
  as a value. Destructured parameters work for all of them.
- *A function declared in a block sees the block's variables* (it saw only the program's top).
- *What a function writes makes the array or record handed to it the program's:* `add(names, t)` where `add` pushes, a
  `const shop = { … }` that `choose(…, shop)` writes. And a `const` record written directly is the program's too, as a
  `const` array was (it said "declare it with let").
- *A record's text field is a made text when the record is handed to a function*, which may give it one.
- *JSX:* a colour worked out in the game by name (`color={i === sel ? "cyan" : "white"}`); `map` over an array of
  texts and over a list handed in as a prop.
- *The standard library may hold `.tsx` modules* (`STDLIB_EXT`).

**`trigscript/ui`** (`stdlib/ui.tsx`): `Meter` (a labelled bar, green / yellow / red by the share), `Panel` (a title
over its children), `MenuList` and `choose(player, count, menu)` (Up, Down, Enter; the state a record of yours that the
view shows), `DialogBox` and `say(player, box, speaker, text)` with `typewriter`, `LogLines` and `log(lines, text,
keep)`, `clock(frames)`, `thousands(n)`. One `ui.lines` a player, the components pieces of its view.

**`trigscript/screen`** (`stdlib/screen.tsx`): `Screen(x, y, width, height, cell?)` — `clear`, `set`, `get`, `rect`,
`line` (Bresenham), `blit(sprite(rows))`, `number` (3 × 5 digits) — and `present()`, which shows it on the map, and so
on the minimap, a pixel an Overlord of the colour's owner (P3 … P8 and P1), making and taking away only what changed
since the last time; `ScreenView` shows the same grid in the text lines. Generalises the Tetris probe's `UnitScreen`.

*Played and changed (2026-10-18, four rounds):* the board was invisible (other players' units under the fog of war:
`Screen.reveal(player)` makes Map Revealers over it) and the view showed twice (`ui.lines` now fills the eleven text
lines); then a 64 × 64 map of Space (`probes/lib/screen-map.mts`) so the board fills the minimap, the screen's owners in
the text colours' order, fixed arrays of 2 048 cells (the first frame 712k → 434k), Space rather than Enter (which opens
the chat). The minimap draws an Overlord as a dot with a gap round it; Overlords a tile apart do not fit (the game will
not place most of them), so `new Screen(…, "solid")` makes each pixel a Pylon, which the minimap draws as its two-tile
footprint: pixels side by side are one block, on buildable ground (`screen-map.mts --ground`). 320 Pylons on the grid
in the lifted game, none moved. Played (round 4): solid blocks on the minimap as expected, but on grey platform and with
the Protoss supply counter climbing; the user prefers the dots on Space, which stay the default.

**Showpiece: Snake** (`probes/snake.tsx`, `trigscript-snake.scx`): the board on the minimap with `screen`, the score,
a length meter and the game-over menu in the text lines with `ui`, the snake two arrays that `push` and `shift`. In the
lifted game: its test passes in both; about 14k conditions and actions a frame, 400k on the first (the screen's 768
cells pushed and the walls made — a fixed-size screen would cost less). Awaiting a play in Remastered.

**Checked:** `tests/ui.test.ts` (components, 4 more), `tests/script-functions.test.ts` (6), `tests/ui-kit.test.ts`
(5: the kit rendered, the meter's colour in the IR, the log, `choose` and `say` with keys pressed), `tests/screen.test.ts`
(4: drawing, digits, `present` making only what changed).

### timers, signals, random and math, and generics (built 2026-10-17)

Four modules of pure TrigScript, no probe needed, that the next showpieces lean on — and what the language needed first.

**Language:**
- *Generics.* A generic class's instance (`new Signal<number>()`) and a generic function at a call (`shuffle(names)`)
  are worked out with their type parameters standing for what they are there. The structured compiler's checker is
  wrapped so that a type it hands back that is a type parameter comes back as that type; the instance carries its type
  arguments (`typeArgs`) into its constructor and every method called on it; a call's are read from the checker's
  resolved signature (a parameter declared `T` or `T[]`); a function kept as a value inside a generic method is walked
  later with them; a generic function is a copy for each set of them. "A class of a program takes no type parameters"
  is gone.
- *A function handed to a task keeps what it uses*: a known function handed to `start(…)`'s call is kept as a value
  there, so its variables get an environment — `every(4, () => log += tag)` in a loop keeps each turn's `tag`, as a
  `setInterval` callback does — and the program holds it for the task's slot (an array a `start`, a cell a slot) until a
  later task takes the slot. A known function's environment is reached from where it was written, not from where its
  number is made (inside a game function, which sees nothing of the program).
- *A function of the script's own that uses the game* (`random`, a read, a wait, a print — itself or through another)
  is never run when the script is built, whatever its arguments (`hoist.ts#usesGame`): `range(2, 4)` drew at build.
- *A Task a function gives* (`every(…)`) is not a promise left unawaited.
- `v.rotate(a).x`: a field of the instance or record a call gives, the call made once a statement.
- A method that writes an array handed to it makes the array the program's, as a function already did; a class's text
  field written in its own methods (`this.value = v`) is a made text when the class is at the top of a file.

**`trigscript/timers`:** `every(period, fn, times?)` (handed the count), `after(delay, fn)` — tasks, so `cancel()` and
`running` — and `Cooldown` (`use()`, `ready()`, `left()`), `Countdown`, `Stopwatch`, `now()`, `SECOND` = 24.
**`trigscript/signals`:** `Signal<T>` — `on`, `once`, `off(id)` (the place reused), `emit`, `count`, `clear`.
**`trigscript/random`:** `chance`, `range`, `dice`, `pick<T>`, `weighted`, `shuffle<T>` on the game's synced random;
`Random(seed)`, xorshift, the same numbers as JavaScript's.
**`trigscript/math`:** `lerp`, `inverseLerp`, `remap`, `clamp01`, `approach`, `wrap`, `sign`, `distance`, `distanceSq`,
`manhattan`, `angleTo`, `radians` / `degrees`, `PI` / `TAU`, easing (`easeIn/Out/InOutQuad`, cubic, `easeOutBack`,
`smoothstep`), `Vec` (fixed `x`, `y`: `fromAngle`, `add`, `sub`, `scale`, `dot`, `length`, `normalized`, `angle`,
`rotate`, `distanceTo`, `lerp`).

**Checked:** `tests/generics.test.ts` (3, against JavaScript), `tests/stdlib-core.test.ts` (11; `Random` against the
same xorshift in JavaScript, easing within a hundredth), `tests/closures.test.ts` (+1, the task). In the lifted game and
the simulator, `probes/game-stdlib-core.ts` (4), about 4k conditions and actions a frame; the earlier probes and Snake
re-run, all passing.

### What is still missing: a sweep (2026-10-18)

Before more showpieces, about a hundred lines of the TypeScript people write were put through the compiler and the
simulator, each over values only the game has (`random(9)`), so that nothing was worked out when the script was built.
Control flow and syntax are nearly whole. What is left is mostly **what a value can be**.

**Refused:**
- *Instances as references.* An array or a variable of a base class or an interface holding more than one class
  (`const world: Entity[] = [new Bullet(), new Enemy()]`, `let x: Shape = c ? new Circle() : new Square()`); an instance
  that may be none (`target: Enemy | null`, `next: Node | null`); an array of instances inside an instance
  (`squad.members: Soldier[]`); a `Map` whose values are instances or records; an array of a union of records
  (`Event[]` with `kind: "hit" | "heal"`).
- *Records and instances as values.* `p = p.add(q)` ("a record is assigned field by field"), which makes `trigscript/math`'s
  `Vec` awkward; a `?:` that gives a record; `number | undefined`.
- *Generators and helpers.* `g.next()` by hand, a generator method, `yield*`, `[Symbol.iterator]`, a generator or an
  `async function` at the top of a file called with the program's values.
- *Small:* labelled `break` / `continue`; `sort()` of texts; `${flag}`; `String.fromCharCode`, `JSON.stringify` and
  `toFixed` of values of the game; `Object.keys` of a record of the program; `enum` inside `program()` (at the top of a
  file it works); `using`.

**Two faults found:** a function handed a value of the program that narrows with `typeof x === "string"` sends the
compiler into endless recursion ("Maximum call stack size exceeded"); `Date.now()` is the moment the script was built,
silently. *Both fixed:* `c ? a : b` (in a number, a text, a truth value, a colour, a record copied whole, a maybe) folds
a condition known when the script is built, as `if` did, so the side a narrowed argument does not take is never
compiled; and a variable of the program is read as its own kind whatever TypeScript narrowed its name to, which was the
loop. `Date.now()`, `new Date()`, `Math.random()` and `performance.now()` inside a program, or in a function of the
script's that a program calls, are refused with `elapsed()`, `memory.game.frame` or `random(n)` named instead; at the top
of a file they stay the build's (`tests/sweep-faults.test.ts`).

**Already working:** `enum` at the top of a file, `switch` on texts, unions of literal types as states, spread,
`extends` and `super`, getters and setters, statics, `#private`, tuples, `sort` with a comparison, `reduce`,
`Array.from`, async generators inside a program.

**In order of what the showpieces need:**
1. References and polymorphism (B9, below). *Built.*
2. Records and instances as values everywhere (B9, below). *Built.*
3. Generators finished, and async functions in libraries — with the cutscene library, which is written in them. *Built,
   but `g.next()` by hand (below).*
4. Abstractions over what a frame costs: `unroll`; a loop spread over frames by a budget (A4 knows each line's cost);
   fields packed into one cell and written with a mask; a view printed only when what it reads changed.
5. `using` for what a program holds for a while: a location (`reserveLocation`), a reveal, the camera.
6. The small ones and the two faults.

### B9. References and values

A showpiece with things in it — bullets, enemies, a tower and its targets — is a list of objects of several kinds, each
pointing at others. Until now an instance was its fields' variables, its class known when the script is built: cheap
(a field is a variable) and enough for one of each, but not for a list of kinds, a pointer that may be none, or a
variable that is one object now and another later.

**References.** A class the program keeps *by reference* has its instances in one table for the program: rows of the
pool the closures already keep (`closures.ts`), counted the same way, a column for each field.
- *A reference is the row*, 1 to 1 023; none (`null`, `undefined`) is 0. `x === y` compares rows; `if (x)`, `x?.hp`,
  `x ?? y` ask whether it is 0.
- *The columns* are shared between classes by field name and kind, so a field of an interface is one column whatever
  class the row is, and reading it needs no question of the class. A field of a unit is three columns, a text three, an
  array that grows four, as a row of an array of records already has them; the row is the same binding, so a method, a
  getter, a setter and a field's text or array work on it as they do on a row of an array.
- *The class of a row* is kept in the pool's function column. A method called through a reference whose class could be
  several asks it: one case for each class that gives the method its own body (one where they all share it), each the
  method with `this` that class. `instanceof` is the same question.
- *Which classes are kept so* is found by walking the program, as the closures' environments are: a class goes by
  reference when the program needs it to — a variable or a field that may be none, a variable given another instance, an
  array or a variable of a type more than one class fits, an array of instances inside an instance, a `Map` of them —
  and the program is walked again. Every other class stays as it was, its fields variables; nothing gets slower that
  does not need to.
- *Lifetime* is the closures': every place that holds a reference counts it, a row nothing holds is queued, and the next
  wait gives back what is still at nothing — what it held let go of too (its references, its texts, its arrays). Rows
  that hold each other in a ring are never given back (no collector looks for rings); said in the guide.
- *A method of a class kept by reference* is called, not copied, from its second call on: `this` is a number, so the
  method is one function for every instance — and a method that calls itself on another row (a list walked, a tree) is
  recursion as any function's is.
- *Through none:* a field of none reads 0, and a write to one does nothing (JavaScript would throw).

**Values.** A `let` record or instance of a class that is not kept by reference may be given another whole: `p =
p.add(q)`, `r = c ? a : b`, `r = { x: 1, y: 2 }` copy the fields. A copy is what JavaScript does only while nothing else
names the same fields, so a `const q = p` of such a `p` is a copy too, and a class whose instances are both given whole
and changed field by field where another name shares them goes by reference instead. `number | undefined` (and
`boolean | undefined`) is the value and a flag beside it: `=== undefined`, `??`, `!` and narrowing read them;
`xs.find(…)` gives one.

**As built (2026-10-18).** No new IR: the object table is arrays and statements the front end writes, as the closures'
pool is (`compiler/closures.ts`, `structured.ts` *References* and *Records and instances as values*).
- *Which classes.* `refs` is carried from walk to walk as `boxed` is (`compiler.ts`, up to seven walks). A class joins
  where the program would otherwise be refused: an array or a variable of a type more than one class fits or that may be
  none, a field that may be none or is an array of instances, a variable given another instance (of a class something
  changes in place), a function giving one instance or another, a `Map` of instances, a `Set` of them, an instance kept in
  a variable pushed to an array of instances. With it come the classes that fit it. Which classes a type may be is the
  checker's assignability over every class of the script's files (`instanceClasses`), so an interface fits whatever has
  its members.
- *A reference is a number.* `kindOf` says "number" for a type every class of which is kept by reference, as it does for
  a function (B3), so variables, arrays, parameters, results, `Map` values, `Set` keys, task arguments and fields of other
  rows hold one with nothing of their own. Where it is used as an object — a field, a method, `instanceof`, `?.` — it is a
  row binding (`refRow`): `rowOf` over the table, the place the number, the classes it may be beside it.
- *A call through a reference* of one class, or of several sharing the member, is that member's; of several with bodies of
  their own, a call whose body is a `switch` on the row's class (`virtualCall`), a case for each body. A method called
  twice is a called function whose last parameter is `this`, a number, one copy for the classes it may be; so a method
  that calls itself on other rows (`left.sum()`) is recursion's. Constructors stay copies at each `new`. Methods of a class
  at the top of a file may now be called functions too (they were always copies).
- *The table.* A column a field name and kind, shared between classes (`hp` of a `Grunt` and of a `Boss` is one array);
  two kinds under one name are said. 1 023 rows, the closures' own: a closure, an environment and an object are rows of
  one pool, each class a number in its function column (from 2²²). `new` takes a row (`make(class, 0)`) and runs the
  constructor on it under one test that there was one; a field's first value is stored with nothing let go of.
- *Counting* is the closures'. Two changes for every program: only a variable that a wait may come between its
  declaration and a use is counted (a loop's `const e = enemies[i]`, and every local of a called function, need nothing:
  no row is given back while they are read), which also fixed a variable of an unrolled loop holding its last object for
  good; and the sweep asks a row's class once, then lets go of that class's references, gives back its texts' and arrays'
  blocks, and empties only the cells its constructor does not write.
- *None.* 0. A field of none reads 0; a write to one is skipped (a test before each, except on a row being made);
  `x?.f`, `x?.m()` and `x ?? y` ask first. JavaScript would throw a `TypeError`.
- *Values.* `p = …` of a `let` record, or of an instance of a class whose fields only its constructors write
  (`isValueClass`: no write of one of its fields outside a constructor in any file), stores a copy into its fields:
  of a record written there, an instance made there, what a call gives (copied first: it may be `p` itself), another
  record's fields; `c ? a : b` is an `if`. `const q = p` of a `p` given whole is a copy, and is said when a field of
  either is written (the two would no longer be one record). `const r = c ? a : b` is declared empty and filled. A class
  changed in place and given whole goes by reference instead.
- *A number or nothing* (`number | undefined`, `boolean | undefined`, `?:` fields): a variable, or a column, and a
  boolean beside it, `(there)`. `=== undefined` and `== null` read the flag; `=== 3` reads both; `if (x)` is there and not
  0; `x ?? d` a ternary; narrowed (`if (x !== undefined)`, `x!`) it is the number, and read where the checker says it may
  be nothing it is said. `find()` / `findLast()` of any list and a `Map`'s `get()` give one; a record written out may
  leave an optional field out.
- *An array of a union of records* (`Event[]`): a row holds every kind's fields, a field one kind has not got empty in
  its rows. Narrowed by `kind`, as TypeScript narrows, each reads its own.
- **Not yet:** rows that hold each other in a ring are never given back (no collector looks for rings); more than 1 023
  closures, environments and objects alive at once; an object made and dropped within one frame is given back only at the
  next wait, so a frame that makes more than 1 023 runs out; a function that returns `number | undefined` (only `find`,
  `get` and variables give one); a field of the same name and two kinds in two classes kept by reference.
- *Cost, lifted game:* a field through a reference is a cell read with a place worked out in the game, about 70; made and
  given back, an object costs about 530 conditions and actions (`make`, the counting when it is let go of, the sweep) — 100
  a frame is about 53 000. A class that needs no reference costs what it did.
- **Checked:** `tests/references.test.ts` (20) and `tests/values.test.ts` (19), each body also run as JavaScript and the
  prints compared; in the lifted game and the simulator, the same lines: `probes/game-references.ts` (5: one of several
  classes, a list made, walked and reversed, a tree summed by a method that calls itself, instances in an instance with a
  text and a `Map`, 3 000 made and given back across frames) and `probes/game-values.ts` (3). Five older tests that said
  a refusal now say what the program prints.

### Generators finished, async functions in libraries, and trigscript/cutscene (built 2026-10-18)

The third of the sweep's list, and the library it was for.

**Generators.** Still walked where the `for…of` is (the loop's body put where each `yield` is), now from anywhere one is
written: a generator at the top of a file, a generator method (`squad.alive()`, `this` the instance), and an instance's
`*[Symbol.iterator]()` (`for (const u of squad)`). `yield*` walks another generator there, or a list (`yield* [1, 2]`,
`yield* xs`); a `break` in the loop leaves both. A generator method of a reference that may be of several classes with
bodies of their own is refused (which one runs is the game's, and a generator is walked where it is written).
**Not yet:** `g.next()` by hand. A generator stepped by a program is a coroutine that runs a turn when it is asked, inside
the frame of whoever asks; the lowering has coroutines (a program, a `parallel` branch, a task) but none that another
calls and comes back from. That is a lowering of its own (a `resume` of a task's body, returning to its caller) and the
simulator's, kept for later; a task and `await until(…)` do what a hand-stepped generator is wanted for.

**Async functions in libraries.** A generator or an `async function` at the top of a file is a function of the script's
own now (`isScriptFunction`), called, awaited and started with the program's values, as `trigscript/timers` had to wrap
its own in `game()` before. `sleep(frames(n))` and `sleep(seconds(n))` of a number the game holds count down a frame at
a time (the next frame at the least, as `frames(0)` waits), which a scene's timings need.

**Found on the way:** a class from another file used only inside a function at the top of a file was never declared for
the program, so its methods were walked in the calling file and their variables not found — a fault since functions
from any file (B3's time); a parameter's default naming a constant of its file (`limit = 30 * SECOND`) was not worked out
for such functions or for methods; a unit variable the checker narrowed to `null` where it is tested was read as a
boolean.

**`trigscript/cutscene`** (`stdlib/cutscene.ts`), everything a trigger can do, a frame at a time:
- `Camera(x, y)`: `look(x, y)` (Center View on a location the library keeps), `pan(x, y, frames, ease)` (`"linear"`,
  `"in"`, `"out"`, `"inOut"`, `"back"`, from `trigscript/math`), `follow(unit, frames)`, `shake(frames, size)`. The camera
  of the player the program runs as.
- `walk(unit, x, y, near?, limit?)` and `charge(…)` (a Move or an Attack order to another location the library keeps,
  then waiting until the unit is within `near` pixels, gone, or `limit` frames have passed), `walkAll(units, x, y)`.
- `line(speaker, text, frames)`: the speaker's portrait talks and the words show in the middle of the screen.
- `play(player, start(scene()), key?)`: a scene started as a task, which the key (Escape) skips; it says whether it was.
- **Checked:** `tests/cutscene.test.ts` (4, simulator); `probes/game-cutscene.ts` (3) passes in the lifted game and the
  simulator — a Marine really walks there, the camera's place after a glide and a shake, Escape skipping a scene.
  `probes/cutscene.ts` → `Maps/TrigScript/trigscript-cutscene.scx` and its answers sheet: a scene (Raynor's line, four
  Marines walking with the camera following, a glide and a shake to the Zerg base, a circle round it turned by `Vec`
  given whole, back), then a list of `Effect`s of two classes (`Ping`, `Wave`) ticked every frame for twenty seconds — B9
  in a map. In the lifted game every step prints what the sheet expects; a frame costs about 5 000 at the most. Awaiting a
  play in Remastered. Seen there: the centre line ("Raynor: …") is read back from the game's memory more than once
  by the lifted game; whether Remastered shows it again is the sheet's question 10.

### A second sweep, and what is left (2026-10-18)

After B9 and the generators, about seventy-five more lines were put through the compiler and the simulator, again over
values only the game has. What B9 was for holds: a linked list built in a loop, a tree summed by recursion, an abstract
class and an interface over several classes in one array, `instanceof`, an array of instances inside an instance,
`Map<number, Enemy>`, `?.` and `??` on a reference, two-dimensional arrays, `sort` of instances with a comparison, and
`trigscript/math`'s `Vec` given back whole (`v = v.add(w).scale(2)`) all compile and run. Data is no longer what
stops a showpiece; what a frame costs is, and a handful of small refusals.

**One fault:** a function at the top of a file that makes an instance whose field starts as `random(5)`
(`class E { hp = random(5) }`, `function mk() { return new E() }`) was worked out when the script was built, and refused
there ("random() is a coin toss … use them inside program()"): asking whether a function uses the game did not look
into a constructor or the fields' first values.

**The small refusals** (the next slice):
- labelled `break` and `continue` (`outer: for …`, `continue outer`);
- rest parameters (`function sum(...xs: number[])`);
- a function of the script's giving back an array (one giving back a record works);
- a function in a `namespace`, and a function with overloads, taken for helpers of the build and refused when called with
  the program's values;
- `find()` on an array of instances (a reference that may be none, which B9 has, rather than "take findIndex");
- `Map` keyed by a text or a union of literal texts (`Map<"a" | "b", number>`): the keys are known when the script is
  built, so each is a number;
- a record of functions keyed by states, `Record<State, () => State>`, called as `table[state]()`;
- `sort()` of texts; `${flag}` and `String(flag)`; `enum` inside `program()`;
- `push` of a record that is one of a union's kinds chosen by `?:`.

**Not worth it:** `JSON.stringify`, `Object.keys` and `for…in` over a record of the program, `WeakMap`, tagged
templates. None of the showpieces wants them, and each needs a runtime of its own.

**As built (2026-10-18).** All of the list, and the fault; no IR change (still 24). `tests/small-gaps.test.ts` (simulator,
22) and `probes/game-small-gaps.ts` (4 tests, passing in the lifted game and the simulator, about 10 thousand a frame,
32 thousand at the most).
- *The fault:* asking whether a function uses the game now looks at what `new` runs (the fields' first values, the
  constructor, the base class's) and follows a method or an accessor of the script's classes.
- *Labelled jumps* are lowered without anything new reaching a backend. A jump to the loop it is directly in is a plain
  one. From deeper, it sets a flag of the label's (`(break outer)`, `(continue outer)`, made only when such a jump is
  there) and breaks out of where it is. After each loop or switch it leaves, the flag is tested: in the labelled loop's
  own body, the loop is broken or continued and the flag cleared; further in, it is broken out of again. Each jump goes
  through the `finally` blocks of its level, and through a generator's loop as a `break` there does. A label on a block
  is refused.
- *Rest parameters* were built in the inliner already; the plan of a script function refused them.
- *A function giving back an array*: the call's own array, bound to the caller's name (`instanceCall` with `list`); a
  `return` of one it made, one written out, or one it was handed, every return the same one. Made again each time the
  call runs, as any declaration in it is. `for (const x of evens(n))` and `evens(n).length` take it too.
- *Namespaces*: a function, a class or a const arrow in a `namespace` at the top of a file (as deep as they go) is the
  file's (`atTop`). An exported const of one is registered as `Geo.mk`, since it has no name of its own once compiled.
  *Overloads*: the declaration with the body is the one a call names.
- *`find()` of instances or records* gives the row at the place found and a flag beside it, as `chatted()` does (`if (t)`,
  `t ? t.hp : 0`, `t?.hp ?? -1`, `t === undefined`). That fixed a fault on the way: `x === undefined` of such a record, or
  of what `chatted()` found, was answered "no" when the script was built.
- *Texts of a union as keys*: a `Map` or a `Set` keyed by `"red" | "blue"` has a cell for each text, in the union's order;
  a text of the program becomes its place by comparisons, as a `switch` over texts does. A `for…of` over one is unrolled,
  its key a text known when built. Any text as a key is still refused.
- *A record at a text of a union* (`cost[state]`, `NAMES[team]`, `step[state]()`): each field under its test, as a value
  (number, function, text, boolean); a write (`=`, compound, `++`) walks the statement once for each field.
- *`sort()` of texts*: by their characters (the game compares bytes, which is JavaScript's order for ASCII), or by a
  function; stable; a row moves with the block it owns. `reverse()` too.
- *`${flag}`, `String(flag)`*: `"true"` or `"false"`.
- *`enum` inside a program*: made where the build-time parts run (a plan item of its own), so its members are values.
- *`push(c ? { … } : { … })`*: an `if` with a push on each side.

**Then, in order:**
1. **What a frame costs, as the language's** (the fourth of the first sweep's list). Snake's first frame is 434 thousand
   of the 500 thousand.
   - A loop spread over frames by a budget, `for await (const e of over(enemies, { cost: 50_000 }))`: A4 knows each
     line's cost, so the compiler knows where to stop and carry on the next frame; a program's start spread the same
     way, which is Snake's first frame.
   - Fields packed into one cell and written with a mask (`hp: bits<7>`): a field of a reference costs about 70 to read,
     and a bullet hell reads many.
   - A view printed only when what it reads changed: `computed()` and `effect()` over `Signal`, one rule for what the ui
     kit and the fog framebuffer each do their own way now.
   - A size per class (`@pool(512) class Bullet`): instances and closures share one pool of 1 024 rows (`CLOSURE_CAP`);
     a size of their own gives each kind its room and its sweep a known cost.
2. **`g.next()` by hand**: a coroutine that another calls and comes back from (the lowering set aside above). Behaviour
   trees, dialogue trees and Part C's computer players are written in them.
3. **`using`** for what a program holds for a while (a location, a reveal, the camera): try/`finally`, which B4 already
   copies per exit, and `Disposable` in the editor's library (esnext).
4. **Texts made in the game**: `String.fromCharCode`, `toFixed`, a number with thousands. Save codes (Part C) need the
   first.

### What Remastered charges (cost step 1, 2026-10-18)

A4 counts conditions and actions, and the dial put the budget at 500 thousand of them. But the dial's loop is the
cheapest kind of work there is, and A4's count is a number of records, not a time. Before making the language
cheaper, step 1 finds what each kind of record costs Remastered. Read in the Ghidra project (1.23.10.13515):

- **Every Deaths and Set Deaths of an EUD map goes through the emulator**, even one in the real deaths table: the
  handlers (+0x28AB30, +0x288240) take the emulator's way whenever the map is an EUD map (+0x105423C), with no fast
  path. Inside (+0x2E1450, +0x2E18F0): a one-entry cache of the last region read (+0x80) and another of the last
  written (+0x88), else a search of a tree (+0x2DA5A0), then the region's own read or write through its vtable.
- **The tree holds about 12,300 regions**: every unit (336 bytes), sprite, image and bullet is a region of its own.
  So a read of a field of another unit than the last always misses the cache, and so does a read of a payload
  variable between two reads of a unit.
- **A masked Set Deaths is a read and a write** (+0x2E7DB0); an unaligned one two of each (+0x2E7A20). A masked
  Deaths condition costs only an AND.
- **A trigger costs something of its own.** The walk (+0x41B350) finds each trigger through the caches or the tree
  (+0x2E1940) and reads its next pointer through the emulator (+0x2E4540), and checks the game's state (+0x33D7C0,
  five instructions) after each condition and action. A4 counts none of that: an empty trigger counts 0.
- The game speed table (0x5124D8, backed by image+0xDCF050) and 0x51CE8C (image+0x1067BE8) are regions the emulator
  reads and writes; whether the game paces its frames from that copy is a probe of its own, later.

**The probe** (`probes/frame-weights.py`, hand-written eudplib, beside `probes/frame-weights.ts`): 13 mixes, each 8
game seconds at 200 thousand and at 800 thousand records a frame, idle stretches between, 32 phases in all
(`python3 probes/frame-weights.py` prints them). It writes its phase and frame as deaths of Player 12 (units
220–222), which the profiler reads from the game's own deaths array. The mixes: the dial's loop as eudplib writes it;
payload Set Deaths 64, 8 and 1 to a trigger; empty triggers; payload Deaths conditions; Set Deaths in the deaths
table; alternating payload and deaths table (the write cache misses every time); masked Set Deaths; conditions on one
unit's fields, on 256 different units, and alternating one unit with the payload; Set Switch.

In the lifted game every mix lands on its design count (201,741 and 806,494 a frame; empty: 781 and 3,125 turns of
256 triggers, 1,807 and 6,494 records, the loop's own). game-check: 0 accesses Remastered ends the game on, 0
ignored, 0 never seen. One number from the count already: **eudplib's own loop is 13 records a turn; TrigScript's
lowering of the same loop is 39** — the first thing the cheaper lowering should match.

**The profiler** (scm-sim-reader `remastered/profile.py`, Windows Python, read-only, not shipped): every 50 ms each
thread's CPU cycles (QueryThreadCycleTime) with the probe's marks, and ~1,000 stack samples a second of the busiest
threads: the instruction pointer and the stack's words that point into StarCraft.exe. A return address of the walk
among them says which of its calls the thread was under. `remastered/profile_report.py` takes the profile, the
probe's table and the lifted count, and gives cycles a record for each mix (between its two amounts, and against
idle), the trigger's own cost and an action's (from 64 to a trigger against 1), and where the samples were. Checked
on a synthetic profile first.

**Played 2026-10-18** (single player, Fastest; Ryzen 9 7900X, TSC 4.58 GHz; 266,178 samples). The game thread
spends 5.4 ms of CPU a frame with no trigger work, the same in every idle phase from the first to the last. Every
phase held 42 ms a frame; the most any took was 20.6 ms of CPU (act1 at 800 thousand). Cost a record, from the slope
between the two amounts (against idle agrees within 3 cycles everywhere, so the cost is linear):

| Mix | ns a record | What it says |
| --- | ---: | --- |
| switch64 | 3.2 | Set Switch: an action outside the emulator costs a third of a Set Deaths |
| cond16 | 5.4 | a payload Deaths condition, 16 to a trigger |
| empty | 9.0 a trigger | the walk alone, per trigger |
| act64 / deaths64 | 9.8 | Set Deaths, cache held; the deaths table costs the same as the payload |
| act8 | 10.0 | |
| mask64 | 12.8 | a masked write: +3 ns |
| unitSame | 13.1 | a unit field, the same unit: the unit region's read costs +8 ns over a plain one |
| loop | 14.6 | eudplib's loop, 13 records (190 ns) a turn |
| unitAlt | 16.5 | |
| alt64 | 17.1 | Set Deaths changing region every time: +7 ns, a quarter of the samples in the tree search |
| unitWalk | 17.5 | 256 different units: the tree search is a quarter of all samples |
| act1 | 18.3 | Set Deaths, 1 to a trigger |

From act1 against act64: **a trigger costs 8.6 ns of its own** (the empty triggers say 9.0), a Set Deaths 9.7 and a
Deaths condition 4.8. So a trigger with one action costs nearly twice what its action does, and eudplib's code is
mostly small triggers.

What the budget is, in time: the dial's 500 thousand loop records are 7.3 ms, its flicker at a million 14.6 ms, and
its slowdown between 2 and 5 million: with 5.4 ms of the game's own, 42 ms runs out at about 36 ms of trigger work
(2.5 million loop records), which fits. The flicker most likely comes from a drawn frame (16.7 ms at 60 Hz) missed
while a trigger pass holds the thread, so the smooth budget is about 7–11 ms of trigger work a frame on this
computer, and the hard one about 36 ms. A record count can't say either: 500 thousand records are 2.7 ms of
conditions or 9 ms of one-action triggers.

Asked afterwards, the player saw no flicker in any phase, the costliest 15 ms of trigger work (act1 at 800 thousand).
So the smooth budget on that computer is at least 15 ms; the dial's flicker at a million is not explained by its time
alone (TrigScript's loop records may cost more than eudplib's; not measured).

**As built: the weights in A4.**
- scm-sim's tap (`src/exact/cost.ts`) counts triggers. The lifted walk stores the trigger it stands at in 0x6509AC
  before running it, so each record says its trigger; a record whose slot is not past the last one's starts a new
  visit (a loop through one trigger). The triggers the walk passed without running anything (eudplib's jumps are
  empty triggers) are found by following next pointers from the trigger before, up to 4,096, and counted only when
  the chain reaches the record's trigger. Triggers before a frame's first record and after its last are not seen.
  On the probe every phase's count matches its design (the empty mix 201,815 a frame against ~201,700).
- The tap takes a `weigh` (`CostWeigh`: `trigger`, `record`, `reset`) and adds its nanoseconds by frame and by group
  beside the counts, with each group's costliest frame.
- TrigScript's `compiler/remasteredCost.ts`: `WEIGHTS` (the table above, as a model: trigger 8.6, Deaths condition
  4.8, Set Deaths 9.7, masked +3.0, a unit's field +7.5, a search +7.3, from one unit to the next +4.7, other actions
  3.1, other conditions counted as Deaths), `RegionMap` over `data/remastered-regions.json` (made from the dump by
  scm-sim-reader `remastered/regions.py`: 6 pools, units 1,700 × 336 among them, and 729 regions), and
  `RemasteredWeigh`, which keeps the two caches as the emulator does: a Deaths record's address (Current Player
  resolved, masks read), a trigger found through either cache, its next pointer read through the read cache before
  the next trigger.
- **Checked against the played run** (`scripts/weigh-map.mts` on the probe built with 4-frame phases): at 800
  thousand every mix is within 1.5–7.5% of what Remastered took; eudplib's loop, which no weight was fitted to,
  4% low. The model reads 0.2–0.5 ms low whenever there is work at all, an offset rather than a share.
- `gameTests.ts` sets a `RemasteredWeigh` on the host's tap where it has `weigh`; `CostLines.read` gives
  `TestCost.ms` (the script's milliseconds a frame, the rest apart, the peak) and `LineCost.ms`, lines in order of
  milliseconds. A host from before this change counts only, and everything shows counts as before.
- The editor: a line's hint is "2.7 ms a frame" from 0.3 ms (2% of 15 ms); the cost row says milliseconds on
  average and at the most as a share of the 15 ms, with the counts in its title; the graph is in milliseconds.
  `scripts/test-game.mts` prints the same. On Snake: the first frame's 440 thousand records are 6.5 ms, 1.4 ms a
  frame on average.
- Not yet in the editor's game: it runs scm-sim through plugin-scm-sim, which needs a build with the new tap.

### The cheaper lowering (2026-10-18)

With A4 in milliseconds, each change to the lowering is weighed before and after by **the lowering bench**:
`probes/lowering-bench.ts` runs one kind of statement a line, 100 times a frame, and `scripts/bench-lowering.mts`
builds it, weighs it by line in the lifted game and compares with `probes/lowering-bench.baseline.json` (the lowering
before this slice). `probes/game-lowering.ts` checks every new path in the game and the simulator.

Nanoseconds a turn, before → after:

| Line | Before | After | Records a turn, after |
| --- | ---: | ---: | ---: |
| `for (let i = 0; i < n; i++)`, the loop's own | 437 | 181 | 13 |
| `x += 1` | 134 | 18 | 1 |
| `x = y + z` | 177 | 124 | 8 |
| `k = (k + 1) & 15` | 360 | 40 | 2 |
| `x = cells[k]` | 897 | 376 | 27 |
| `x = cells[3]` | 653 | 130 | 8 |
| `cells[k] = y` | 157 | 204 | 15 |
| `cells[5] = y` | 62 | 62 | 4 |
| `if (y < z)`, both signed | 318 | 318 | 22 |
| `x = y * z` | 555 | 555 | 39 |
| one `for (const u of unitsOf(P1))`, a frame | 229 237 | 229 237 | 15 943 |

- **Adds in place.** `x = x + 1` was lowered as eudplib's `x + 1` (a copy into a temporary, the add) and a copy back:
  9 records and 4 triggers. A store whose value is the variable plus or minus something that only reads, and does not
  read the variable, is now eudplib's add where the variable is (it wraps, as numbers do); `x = y + e` is a copy and
  an add; `x = x & c` / `x | c` a masked write of the cell; and these nest, so `k = (k + 1) & 15` is an add and a
  mask on `k` itself.
- **A loop's counter is never below zero.** The number pass already knew which variables nothing puts below zero; an
  add put a variable out of it, as `wave += 1` wraps in the end. A `for` whose test is `i < e` (or `e > i`) and whose
  update adds 1 to `i` now keeps `i` in, when its other stores are never below zero and nothing in the loop's body or
  in a function stores into it: the update runs only after `i < e` held with that `i`, so `i + 1` is at most
  2 147 483 647. A comparison with one side never below zero is marked as reading it from 0 up, which it reads the
  same: `i < n` is `n >= 0` and `n > i` in one trigger, where it was an addition of 2^31 a side.
- **ANDs in one trigger.** `&&` of tests that do nothing was `EUDAnd`, a branch an item; it is one trigger's list of
  conditions, which the game ANDs. A negated one is a light bool set by one trigger and cleared by a second.
  `relation()` orders two variables with `>=` and `<=` too (eudplib does `<` and `>` only): `b - a`, which the game's
  Subtract stops at 0, is 0.
- **Cells of their own.** An array of up to 2 048 cells, and the rows of a per-player program and of a task's slots,
  are an `EUDVArray`: a cell is a variable of 72 bytes, which a read jumps to and which writes itself out. A read at a
  variable index is a jump by the index's bits; at a constant index two triggers. An `EUDArray` read takes the dword a
  bit at a time either way. A write at a variable index works the cell's address out by one trigger an index bit
  (`cell_write`; eudplib 0.81's `EUDVArray` has no add, and its own set is dearer). The map of variables says each
  row's `stride` (72, or 4), and the readers (`gameVariables.ts`, the debugger, the names in a desync or an EUD
  error) follow it.
- **A fault found on the way:** `a[i] -= v` used the game's Subtract, which stops at 0, where numbers wrap: `a[i] -= 5`
  of a 3 was 0 in the game and -2 in the simulator (`probes/game-lowering.ts` E and F failed on the lowering before).
  It is now the add of the negative, which wraps.

Not done here, and why:
- **A loop over the units** scans the 1 700 slots of the unit table, about 135 ns a slot, 229 µs a frame whatever the
  number of units. A condition on a unit's slot costs about 17 ns (the unit region's own read and the search), and a
  trigger cannot run again without a second one to put its next pointer back, so a scan has a floor near 30 µs. The
  game's lists of live units make the cost the units' own (eudplib's `f_cunitepdread_epd` follows them cheaply; the
  events pass already does), but they give the units in another order than the slots: a choice for the language.
- **The showpieces moved little** (weighed over 900 frames, before and after): Snake 1.73 → 1.69 ms a frame on
  average, Tetris 0.35 → 0.33, the raycaster 1.66 → 1.55, the units probe unchanged. Their costliest lines are not
  the bench's: Snake's HUD (`ui.lines`, its texts built again every frame) is 1.2 of its 1.7 ms; the raycaster's are
  fixed-point products and quotients and signed comparisons of values that can be below zero (`sideX < sideY`).
- `x * y` (555 ns), a signed comparison of two variables neither of which is known never below zero (318 ns), and a
  write at a variable index (204 ns, 157 into an `EUDArray`) are next.

### A view put together only when it changes (2026-10-18)

The cheaper lowering's showpiece check left Snake at 1.7 ms a frame, 1.2 of it under its `ui.lines` line. `views.ts`
already put a view together again only after a write to what it reads, but it gave up on a view that called a
function of the script's own and put that view together every frame: a call might read the game. Snake's view calls
`thousands()` twice, and a function called twice is kept as one rather than written out where it is called (a view
calling it once was followed, which is what hid this). In the simulator Snake's HUD was shown on 60 of 60 frames.

- **A call is followed into the function**: what the function reads of the program is what the view reads, its
  parameters and its own variables aside; a function that reads the game still makes the view one that does
  (`readsOf` with the program's functions, each worked out once, one that calls itself adding nothing while it is
  being worked out).
- **Shown again from the text it last put together.** The once-a-second showing, before the game's lines fade, put
  the view together again "in case". A followed view changes only when its flag is set, and a view that reads the
  game sets its flag every frame anyway, so the showing now prints the buffer as it is; counting the lines to fill
  moved into the putting together. In the lifted game the showing costs 6.9 thousand records, the putting together
  and showing 24 thousand, for a one-line view of two numbers.
- **Snake: 1.69 → 0.05 ms a frame on average** (900 frames weighed in the lifted game). What is left of it is the
  screen's `present()`, about 83 thousand records every move: it walks all the screen's pixels to find the changed
  ones.
- `probes/game-ui.tsx` checks the view in the game and the simulator; `tests/ui.test.ts` that a view calling kept
  functions is followed, and that one whose function reads the game is not. The lifted game does not tell a line
  shown again unchanged from the one before it, so the probe reads the texts in order with repeats taken out.

Found on the way: a line's cost in A4 takes in the eudplib work that runs after it with no line of its own (its
functions, its variables), so a task that runs every frame collects whatever follows it. `scripts/weigh-map.mts
--by-origin` weighs by each trigger's own origin instead, eudplib's functions among them, which is what showed that
the per-frame work was number-to-text and text functions.

### present() and arrays filled (2026-10-18)

What was left of Snake after the view was the screen's `present()`, which walked every pixel to find the changed ones
(about 83 thousand records a move). Drawing now lists each pixel it changes, with its place, through one private
`put()`; `present()` goes over the list and passes over a pixel drawn and drawn back, and falls back to every pixel
when more was drawn than the list holds (2 048). `new Array(n).fill(v)` on an array of cells wrote a cell at a time,
each working its address out a bit a trigger (~250 ns); `varray_fill` writes eight a trigger at addresses that move
on by themselves (~23 ns). Snake: 0.05 → 0.03 ms a frame, its first frame 7.58 → 4.61 ms.

### Fixed numbers, shifts, products by a constant, signed comparisons (2026-10-18)

Nanoseconds a turn on the bench, before → after:

| Line | Before | After |
| --- | ---: | ---: |
| `fr = fa * fb` (fixed) | 5 801 | 4 698 |
| `fr = fa / fb` | 8 976 | 7 384 |
| `Math.sqrt(fa)` | 15 218 | 10 130 |
| `fa * 3` | 1 697 | 569 |
| `Math.floor(fa)` | 518 | 252 |
| `z >> 2` | 695 | 308 |
| `y << 5` | 505 | 462 |
| `y < z`, both signed | 318 | 243 |
| `fa < fb` | 272 | 207 |
| `y * 12` (y is 3) | 555 | 597 |

- **Signed comparison of two variables**: `a < b` read from 0 up, turned over once for each side below zero, counted
  into a variable whose low bit is the answer (`signed_order`); no addition of 2^31 a side.
- **Shifts by a constant** (`shift_const`): a bit tested a trigger, its place in the result added; from the top, a
  group of eight bits none of which is set is jumped over; a short shift left is doublings.
- **A product by a constant**: eudplib's product goes over its first operand's bits and stops past the highest set,
  so the smaller of the two goes first, the constant by its distance from 0, the result negated after. It costs a
  comparison more when the variable was already the smaller (`y * 12` above), and saves most when it is large or
  below zero (`fa * 3`).
- **fmul**: the 16-bit halves are a masked copy and a shift, not divisions by 65 536; the products have their
  smaller side first.
- **fdiv** (`chain_fdiv`), for a divisor below 256.0: eudplib's division chain set up once and run for the whole part
  and twice more for eight bits of the fraction each; the same digits as the sixteen steps it replaces, which stay for
  larger divisors.
- **sqrt**: the input's bits read where they are instead of doubling it twice a step, and the fixed root kept as four
  times itself so a step's trial is one comparison.
- `probes/game-math.ts` checks every one of these over values the game gives (below zero, tiny, past the fixed range,
  divisors on both sides of 256, equal values) against the simulator's answers, in the lifted game.

The raycaster: 1.55 → 1.30 ms a frame on average, its costliest frame 3.09 → 2.58 ms (1.66 and 3.31 before the
cheaper lowering). A fixed product and quotient are still several microseconds: eudplib's own product and division
are the floor under them, and the raycaster does a few of each a column.

### A loop over units costs what the map holds (2026-10-18)

A loop over units, and a pick, walked the 1 700 places of the unit table every time: about 135 ns a place, 229 µs a
loop whatever the map held. Two ways to make it the units' cost were tried.

- **The players' lists**, built first: each player's list holds every unit of theirs from its making to its kill
  (those in transports, buildings and training, and subunits — what the table's walk found), latest first. In the game
  it ordered the units as the simulator could, but a step along a list reads a pointer, which eudplib does a bit at a
  time (`f_cunitepdread_epd`, about 82 records), and the step came to about 175 records a unit: better than the table
  only under about 100 units. Dropped.
- **The table, walked as the game hands its places out, stopping once every unit in use has been met** — as built.
  The game takes slot 0 first, then 1699 downwards, and a freed place goes in behind the next one handed out
  (scm-sim docs/specs/unit-lists.md, section 3), so the places in use lie at the top. The walk is slot 0, then 1699
  down, counting each place with a sprite against the count of records in use (0x6283F0), and stops at it. In a
  12 000-frame game of four in the lifted game, there were never more places with a sprite than records in use, and
  on one frame one fewer (a record in use whose sprite had gone): then the walk goes to the end, slower and still
  right. The order is the units oldest first, until a place freed is handed out again.
- **The simulator** hands places out the game's way (`World.free`), and its loops go oldest first (`World.living`): the
  game's order as long as no freed place has been handed out again. When the game frees a record, some frames after
  its unit is gone, is not something the simulator knows; a test that depends on the order of units made after
  others died can find the game's different. (The table's walk from slot 0 up differed from the simulator even
  without that.)
- **Cost**: the bench's loop 229 → 29 µs a frame; a loop over all 182 units of a map 34 µs, over 238 units 48 µs —
  about 0.2 µs a unit, the old cost only with the table nearly full. The units probe's costliest frame 1.48 → 1.08 ms.
- `probes/game-unit-order.ts` checks the order, a unit given away, a unit killed in the loop (its own and the next)
  and a unit made in it, in the game and the simulator. The guide, the README, the IR reference and the editor's
  *scans units* note say the order and the cost.

### What is next: arrays at their cost, cost in the language, the explorer (2026-10-18)

After the five cost slices the showpieces are well inside a frame: in the lifted game, weighed for Remastered, Snake
costs 0.04 ms a frame (4.5 ms on its first, the screen cleared and shown whole), Tetris 0.34 ms (8.4 ms on its first,
the view put together from nothing), the raycaster 1.30 ms (2.6 at the most). What a map that is heavy *because of
its data* pays was not yet weighed, so `probes/bullets-bench.ts` was written: 200 bullets in an array that grows,
each a record of five numbers, moved, bounced and aged every frame, nothing drawn.

| Line (a bullet) | ns | Records |
| --- | ---: | ---: |
| `b.x += b.dx` | 2 730 | 190 |
| `if (b.x >= 4000) b.dx = -3` | 1 185 | 83 |
| `if (b.life > 0) { b.life--; alive++; }` | 2 830 | 197 |

About 12 µs a bullet a frame, 2.4 ms for 200: the bookkeeping alone, before a bullet is drawn. The bench says why
(`probes/lowering-bench.ts` gained the lines):

| Line | ns | Records |
| --- | ---: | ---: |
| `x = cells[k]`, an array of a fixed length (cells of their own, #24) | 376 | 27 |
| `x = list[k]`, an array that grows | 1 128 | 78 |
| `list[k] = y` | 450 | 31 |
| `x = pts[j].x`, a field of an instance in an array | 340 | 24 |
| `for (const v of list) x += v`, a turn | 1 417 | 98 |

An array that grows (`const bullets: Bullet[] = []` and `push`, the way TypeScript is written) lives on the heap,
four bytes a cell, which the game can only read a bit at a time: 32 triggers a read, and a bounds check (a comparison
of two variables, 10 triggers) before each. A record in such an array is a growing array a field, so a bullet's line
reads two or three of them. Cells of their own (an EUDVArray, 72 bytes each, a variable the game jumps to) are read
by a jump worked out a bit of the index at a time, as many triggers as the index has bits, and written the same way.

**So the slice is, in order:**
1. **An index worked out once.** A cell's place is 72 × the index bytes past the first; a read or a write works that
   product out a bit at a time, for every access. A variable used as an index whose every assignment is a constant
   or a constant added (a loop's counter, `for…of`'s own) can carry the product beside it, kept by the same additions
   (`i++` is `off += 72`), and every read and write at it becomes the array's place plus the product: a few triggers
   whatever the length, and the same product serves every column of a record and every array the loop reads.
2. **Arrays that grow, in cells of their own.** A second heap for growing arrays of numbers (and the columns of
   records), its cells EUDVArray cells; texts stay on the heap of bytes, which their copies need. With 1, a read at a
   loop's index costs what a fixed array's does. Its size is a script setting beside the heap's, and each cell costs
   the map 72 bytes, so the setting says it.
3. **No bounds check at a `for…of`'s own index**, when the loop's body neither shortens the array nor calls what
   might: the loop has just compared the index with the length.
4. **`over(list, { per })`** in `trigscript/timers`: `for await (const b of over(bullets, { per: 50 }))`, a loop
   spread over frames, `per` elements a frame; `spread(n, { per })` the same over 0 … n − 1. Written as an async
   generator it compiles today; the library gives it a name, and A4's hint on a costly loop says the `per` that keeps
   it under a millisecond, from what a turn cost in the run.

**Weighed and set aside:**
- *Fields packed into one cell* (`bits<N>`). A field of an instance in an array is 340 ns to read; taking a field
  out of a packed cell is a shift right, about 300 ns for a byte, so two packed fields cost what two cells do. `u8`
  and `u16` already narrow what a store keeps. Only adding to several fields at once (four counters in a cell, one
  add) gains, and nothing written so far wants it.
- *A whole frame's start worked out when built*: Snake's and Tetris's first frames are the screen and the view
  made from nothing, inside the budget; the view's static parts could be made when built, later.

**After this slice, offered:** fast cells (a probe of Set Resources and Set Score for the neutral players against Set
Deaths, which Remastered sends through the emulator's region lookup); a division whose result is small worked out
as comparisons against thresholds computed when built (the raycaster's `Math.floor(HEIGHT / distance)`, 7 µs a
column, would be seven comparisons); the compiler explorer (the script beside its triggers, nanoseconds a line, from
the trigger map and A4's weights) and quick fixes from the cost hint; budgets in tests (`expect(frame).toCostUnder(ms(2))`);
the desync fuzzer, which waited for B5; per-unit behaviours over B2 and B9; then the language list above
(`g.next()`, `using`, texts made in the game) and the 4.0 release.

**As built (2026-10-18).** Steps 1–4; no IR change (still 24). Measured with the bench and `probes/bullets-bench.ts`
before and after, in the lifted game, weighed for Remastered.

- *Arrays that grow, in cells of their own* (`list_heap` in `python/trigscript.py`). Blocks are handed out exactly as
  before — the same allocator, the same count — so a text and an array still run out at the same push in the game and
  in the simulator, and the heap setting means what it did. What changed is where an array's cells are: an EUDVArray as
  long as the heap, made only when some array grows, beside the bytes texts keep. A block moving on a push is copied a
  cell at a time, both blocks walked by address (about 7 triggers a cell, where reading and writing at an index was 40).
  Costs: 72 bytes a cell while the map is played (1.2 MB at the default 16 384 cells; the Settings line says so), about
  22 KB of the saved file, which compresses the cells away. Past 65 536 heap cells (`CELL_HEAP_MOST`; the setting goes to
  a million) that would be too much memory, and arrays keep the heap's dwords as in 3.x: the probes pass both ways.
- *An index worked out once* (`Place`, `find_counters`). A number variable whose every store is a constant or itself
  plus or minus a constant, named nowhere else but in reads (not a call's result, not a function's saved frame, not a
  loop's own variable), and which indexes an array of cells, keeps two offsets beside it (72 bytes and 18 dwords a
  step) by the same stores: `i++` is one trigger with two adds more. A read at it is a jump to the array's first cell
  plus the offset (the offset's variable adds itself into its own next pointer); a write a Set Deaths whose
  destination is the first cell's plus the offset. A growing array keeps where its block starts, again when it moves.
  Per-player programs' variables are rows, and are left as they were.
- *No bounds check at a loop's own index* (`unchecked_loop`). For `for (…; i < xs.length; …)` at a counter, over a
  growing array, whose body has nothing that changes a length, calls, or waits (`lengths_fixed_in`), and stores nothing
  into `i`: a read or write of `xs[i]` is unchecked — the condition has just compared — and every other growing array
  the body reads or writes at `i` is checked once on the way in, its length against `xs`'s, into a flag the access
  tests instead of comparing two variables (a shorter array goes the checked way, so `b[i]` past `b`'s end still reads
  0 and a store at its length still pushes). A store at the index into the loop's own array cannot be a push there.
- *A push with room* is a write at where the next one goes, kept beside the block, and two adds; a push with none calls
  one function of the array's own (the heap's grow, the handle put back, the next place worked out again). Inlined
  whole at each push, a script that pushes in a loop the compiler unrolls came out 1.9 MB bigger; as a function, 0.3.
- *`over` and `spread`* in `trigscript/timers`, as async generators: the elements are the list's own, the length read
  as it goes, the next frame only between elements. The cost hint does not yet say a `per`: that wants a loop's turns a
  frame, and the cost tap counts by line.

| Line | Before | After |
| --- | ---: | ---: |
| `x = list[k]`, any index | 1 128 ns | 749 |
| `list[k] = y`, any index | 450 | 639 (the place worked out a bit at a time over 14 bits, where the heap's dword was 2 triggers) |
| a turn of `for (const v of list) x += v` | 1 417 | 564 |
| a turn of `for (let i = 0; i < m; i++) list[i] = y` (not the list's length: checked) | 829 | 625 |
| a turn of `for (let i = 0; i < m; i++) x += cells[i]`, 16 cells | 566 | 462 |
| a turn of `for (let i = 0; i < m; i++) cells[i] = y`, 16 cells | 394 | 404 (four bits of index were cheaper than the place's two variables; at 2 048 cells it is eleven) |
| bullets: `b.x += b.dx` | 2 730 | 410 |
| bullets: `if (b.life > 0) { b.life--; alive++; }` | 2 830 | 530 |
| bullets: 200 a frame, the loop | 2.38 ms | 0.44 ms |
| bullets: the frame that makes them (1 000 pushes) | 2.93 ms | 1.09 ms |
| bullets: the costliest frame | 6.60 ms | 3.26 ms |

`probes/game-arrays-cost.ts` (7 tests) checks every path in the game and the simulator: pushes past several block
sizes, other arrays read at a loop's index shorter and longer, loops that push and pop, `+=` in place, records in a
growing array, a counter counting down, an array declared again on each turn of a loop, shortened, and booleans;
`probes/game-stdlib-core.ts` gained `over` and `spread`.

**Left:** a write at an index that is not a counter (above); a counter in a per-player program; the hint's `per`.

### A division whose result is small, as comparisons (2026-10-18)

`Math.min(H, Math.floor(C / x))` — the raycaster's wall height, a bar's length from a distance — divides by a
variable, which the game does a bit at a time: 7.2 µs for a fixed quotient, 7.3 for a whole one. For `x` above zero
the quotient only falls as `x` grows and the `min` caps it, so the result is the largest `h` of 0 … H with
`x ≤ T(h)`: a tree of comparisons with constants, as deep as H has bits. `compiler/thresholds.ts`, called from the
final pass of `numbers.ts` on a `min` of a constant (1 … 256) and `fdiv(C, x) >> 16` (Math.floor), `(fdiv(C, x) + c) >> 16`
(Math.round, Math.ceil) or a whole `C / x`, `C` above zero and `x` a variable. No IR change: the tree is `ternary` and
`compare`.

- *Exact.* The thresholds are found with `fixedMath.ts` — the arithmetic the game does, which the simulator shares —
  and each is checked on both sides when built. Near zero `C × 65 536 / x` passes 31 bits and the game's quotient
  wraps (78 / 0.0023 is −31 683 in the game), so below the first `x` where it cannot (156 raw for 78), and at or below
  zero, the division is kept, behind one signed comparison. Past it, the tree's comparisons read `x` from 0 up: one
  condition each.
- *Cost* (the bench): `Math.min(78, Math.floor(78 / fa))` 7 213 → 805 ns; `Math.min(40, 1000 / y)` 7 335 → 786. The
  raycaster 1.30 → 1.15 ms a frame (peak 2.58 → 2.27), its height line out of the top ten.
- *Checked:* `tests/thresholds.test.ts` holds six shapes' trees against the division at every threshold's two sides,
  around zero and the wrap, and 20 000 divisors at random; `probes/game-thresholds.ts` prints each beside the division
  worked out without a `min` (`q < H ? q : H`), equal in the game and the simulator; the raycaster's tests pass on its
  board (they need the 128-wide map, `fixtures/eud/raycaster-base.scx`: on test-game's default 96-wide map the last ten
  columns are off the map, which once looked like a fault).

### Fast cells, the probe (2026-10-18, played the same day)

`probes/fast-cells.py` + `.ts`: the weights probe's schedule and marks (so `profile.py` and `profile_report.py` read it
unchanged) with its own mixes — the yardsticks again (`loop` first, act64, act1, cond16, switch64), then Set Resources
(ore, gas, a number set), Set Score (custom) on Player 9–12, Accumulate and Score conditions on them, Switch
conditions, and Player 1's own custom score (action and condition). Before the schedule it sets the cells and reads
them back by condition and through memory, on the screen. Map and answer sheet in `Maps/TrigScript/trigscript-fast-cells*`;
the lifted count of a PHASE=4 build in `fixtures/eud/fast-cells-short-cost.json`, the table beside it.

**The lifted game already says something:** 1.16.1 ignores Set Resources and Set Score for Player 9–12 (every value
reads back 0, by condition and in memory), as its Create Unit refuses those players; Player 1's and Player 8's custom
score read back right. Remastered allows Create Unit for them, so the played run decides; the fallback is the players'
own custom score, which nothing shows without a leaderboard.

**What it would give the language** (if they are as cheap as a switch, 3.2 ns against Set Deaths' 9.7): a counter or a
flag kept in such a cell is set, added to and compared with a constant without the emulator; a copy into one is a Set
Resources whose number a variable writes (the copy itself is a Set Deaths into the action). There is no copy out
short of reading it a bit at a time, so only what is compared with constants belongs there: loop counters against a
constant bound, states, countdowns.

**Played 2026-10-18** (single player, Fastest, the 7900X; `cells1/`; `profile_report.py` against the PHASE=4 lifted
count). No phase slowed: every one held 42 ms a frame at 800 thousand records. Nanoseconds a record:

| Mix | ns | Yardstick |
| --- | ---: | --- |
| Set Resources, ore / gas of P9–12, add | 4.19 / 3.68 | Set Deaths (act64) 9.47 |
| Set Resources, ore set to a number | 3.69 | |
| Set Score, custom, P9–12 / Player 1 | 3.84 / 4.16 | |
| Accumulate / Score (custom), P9–12 | 3.81 / 3.74 | Deaths condition (cond16) 6.20 |
| Score, Player 1's custom | 3.69 | |
| Switch condition / Set Switch | 3.01 / 3.31 | |

Derived again from act1 and act64: a trigger 8.27 ns (8.6 before), Set Deaths 9.34 (9.7), a Deaths condition 5.69
(4.8). So the tables outside the emulator are about 2.5 times cheaper an action and 1.6 times a condition — and the
neutral players' cost the same as Player 1's, whose custom score certainly holds (whether Remastered keeps the
neutral players' values was the screen's line, not in the profile).

**Set aside.** A trigger costs 8.6 ns before its records, and the lowering's statements are triggers: a counter's
`i++` kept in a custom score is 12.4 ns where it is 18.3, its comparison with a constant 3.7 where it is 4.8 — about 7
ns of a 181 ns loop turn, 4%, for at most twelve cells (eight if Remastered too refuses Players 9–12). Not worth a
second kind of variable. What the run did give: A4's weights for actions and conditions outside the emulator, which
were Set Switch's and a guess — `otherAction` 3.8, `otherCondition` 3.6 (was 4.8, a Deaths condition's) — so a
script's `trigger()` records and the classic backend's resources, scores and switches weigh what they cost.

### The limits, and a backend of our own (2026-10-19)

After the cost slices, the question was whether there is more to have, and whether eudplib is where it stops. What
cannot move, whatever writes the triggers:

- **Every Deaths and Set Deaths of an EUD map goes through the emulator** (above): a record costs 3–6 ns at the least,
  a Set Deaths 9.4. The game's own 5.4 ms a frame is beyond reach.
- **A trigger decides one bit.** It runs or it does not; so taking an n-bit value out of memory into a variable takes
  at least n triggers, and a 32-bit read is about 0.4 µs however it is written.
- **No code of our own runs.** The emulator lets a map at the regions it lists and no others, and the game's code is
  there only as copies that ignore writes. Getting past that would be an exploit of the game, which this plan does
  not do.

Where the lowering stands against that floor (Remastered's weights, the bench):

| Statement | Now | Floor, roughly |
| --- | ---: | ---: |
| `x += 1` | 18 ns | 15 |
| a loop's turn | 181 ns | eudplib's 190: the same |
| `x = cells[k]` | 376 ns | 200 |
| `list[k] = y`, any index | 639 ns | 200 |
| `fmul` | 4.7 µs | 0.5–1 |
| `fdiv` / `sqrt_fixed` | 7.4 / 10.1 µs | about 1 |

The simple statements are at the floor; what is far from it is everything that takes a number apart a bit at a time —
products, quotients, shifts, a read of memory, an index worked out from a variable — and everything that pays a trigger
for each action because the code is made of small triggers. eudplib is a library of macros written when 1.16.1's
measure was the number of records: each operation is emitted alone, with no view of the next, no idea how wide a value
is, and a jump as an empty trigger. Remastered charges a trigger 8.3 ns of its own, as much as the action in it.

**The order:**

1. **Two probes, cheap, that could change the rest.**
   - *Where Remastered decides a map is an EUD map* (the flag at +0x105423C), read in Ghidra, and the weights probe's
     yardsticks built as a map without EUD: if a map that is not EUD runs its triggers much cheaper, the classic backend
     (scripts that never touch memory) gains from staying classic, and a script could be told so.
   - *What Bring and Command cost* a unit in the location, in an EUD map: the game's own loop over units, one
     condition. If it is cheap per unit, a library can ask "is any bullet within this box" natively instead of in
     arithmetic.
2. **Value ranges.** The compiler works out the range of every number variable and expression it can (constants,
   loop counters, masks, `u8`/`u16`, comparisons that guard a branch, `Math.min`/`max`, `%` by a constant, what a
   field of the game holds), and the lowering takes only the bits the range has: a read, a product, a quotient, a shift,
   an index worked out from a variable. Nothing in the language changes; the bench says what it gave.
3. **A backend of our own, part 1.** Below eudplib's macros, not beside them: a trigger-level IR (triggers, conditions,
   actions, labels, values written into other records) that the lowering emits into and that is then scheduled and laid
   out before eudplib is handed the records:
   - *packing* independent actions of straight-line code into one trigger (up to 64 share one walk);
   - *laying code out* so the common path falls through rather than jumping through an empty trigger, and conditions
     sit in the trigger whose actions they guard;
   - *choosing* between lowerings of one statement by Remastered's weights, the same model A4 shows.
   Every change is held against the lifted game and the simulator, as the lowering's slices were: the same tests both
   ways, the bench before and after. The later parts — values kept in the actions that use them, a calling convention
   of our own, profile-guided layout from A4's runs, and eudplib's loader and layout replaced — wait for what part 1
   measures.

Not on the list: anything that runs outside the trigger walk, and threads (the game has one for triggers).

**The two probes, built and played (2026-10-19).** Read in Ghidra first (1.23.10.13515):
- *A map is an EUD map when it loads with one.* +0x358C0A goes over every trigger of the map (0x960 bytes apart) and
  +0x2E17E0 sets bit 1 of +0x105423C for a Deaths condition, bit 2 for a Set Deaths action, whose player is above 26 or
  is 12, or whose unit is above 232. Nothing sets it later. Without it the walk (+0x41B350) follows the game's own list
  of triggers, and Set Deaths (+0x288240) writes the deaths table straight — refusing a player above 8 or a unit above
  227 — so a map that is not EUD cannot reach past the deaths table at all. There is no mixing the two in one map.
- *Bring and Command never touch the emulator.* Both read a table of counts, a cell for each player and unit type (0x540
  bytes): Command copies the game's own counts into it (+0x28AF60); Bring counts the units in its location (+0x28BBD0).
  The table is kept while the queries stay of one kind and, for Bring, of one location number: it is thrown away at the
  start of every trigger pass (+0x41C007) and by the actions that kill or remove units (+0x28A960). **Writing a location's
  sides does not throw it away**: a Bring of a location moved that way since the last Bring of it reads the old counts
  (played: `probes/location-stale.py`, below). A library that moves a location to ask about a place must ask something
  else in between.
- `probes/classic-weights.mts` (no eudplib: the editor's own code writes 5,017 triggers) — blocks turned on by phase:
  16 conditions a trigger with the last failing, the same with 62 Set Deaths after, 62 Set Switch; marks as Player 8's
  deaths (a map that is not EUD writes none of Players 9–12), `remastered/profile.py --marks-player=8`. A pass comes
  every other frame (hyper triggers), as the lifted game shows.
- `probes/native-queries.py` (eudplib, the weights probe's schedule): Bring of one location (one scan a frame, the rest
  lookups), Command, Bring alternating two locations with 0, 16 and about 64 marines in them (a scan each time),
  Bring alternating with Command, and a location's four sides written and Bring of it, two in turn. 160 marines in
  boxes around Home; the lifted game finds 16, 16, 67 and 71 (the two big boxes take a few of each other's).

**Played (2026-10-19), Remastered 1.23.10.13515, the same computer as the weights.**
- *classic-weights* (`remastered/classic_report.py`, and the samples under the walk counted by phase): the game thread's
  own work moves by about 1 ms a pass from one idle phase to the next, as much as the probe's biggest block, so the
  fit is loose. The samples under the walk put a Set Deaths at about 5–7 ns (an EUD map's: 8.4 in the same session) and
  a Deaths condition at 7–10 ns, no cheaper than an EUD map's 5.4. A map that is not EUD saves perhaps a third on its
  actions and nothing on its conditions, and gives up every loop and every address: **nothing to win there.** Settled.
- *native-queries* (`profile_report.py … --short=4`), ns each:

  | Query | ns |
  | --- | ---: |
  | Bring of one location, asked again | 4.6 |
  | Command, asked again | 4.3 |
  | Deaths condition (the same run) | 5.4 |
  | Bring, a new location, nothing in it | 191 |
  | Bring, a new location, 16 marines | 1,582 |
  | Bring, a new location, about 64 marines | 2,450 |
  | Bring and Command in turn, one location (half of them a scan) | 808 |

  A query asked again is cheaper than a Deaths condition; a new location is a scan, 0.2–2.5 µs by what is in it, and
  turning from Bring to Command (or back) throws the table away too, as Ghidra said. For a library: ask one location
  many times in a row, all of its Commands together and all of its Brings together, and never alternate. The moving
  pair (four sides written, then Bring, two locations in turn) is a scan each time, 1.6 µs a Bring, as expected.
  Remastered's own counts match the lifted game's exactly (Home at 128 2512; same 16, empty 0 0, 16s 16 16, 64s 67 71,
  moving 16 16), so each row measured the boxes it says. (The moving pair is placed before the marines exist, so
  this line does not test staleness; the next probe does.)
- *location-stale* (`probes/location-stale.py`, no profiler: nine lines on the screen), Remastered the same as the
  lifted 1.16.1 game, line for line. In one pass, after a Bring of location L:
  - L's sides written (A to B, and B to A): the next Bring of L reads **the old counts**.
  - A unit made in L by Create Unit: **the old counts** too (the next frame sees it).
  - The Move Location action: fresh (not read in Ghidra; likely its search for the unit to centre on).
  - A Bring of another location, a Command, or a Remove Unit action in between: fresh. So does the next frame.
  For the backend: a library that writes a location's sides (every `at(x, y)` query) and then asks Bring must put a
  query of another location, or a Command, in between when L was asked earlier in the same pass and the answer must be
  new. The cheapest is a Command (about 30 ns, from the Bring-and-Command row; the next Bring of L is a scan either way). The same after
  making units in a location that is asked again.
  **TrigScript had this bug** (`probes/game-location-stale.ts`: `countUnits(P1, marine, spot)` after `centerLocation(spot,
  …)` printed `4 4 4 4,4,4,4,` in the lifted game where `4 0 4 4,0,4,0,` is right; the simulator, which keeps no such
  table, had it right, so the two disagreed). Fixed in the lowering: `centerLocation()`, `unit.locate()`, `unit.give()`
  and the actions Create Unit (with Properties), Move Unit and Give Units are followed by a Command (`forget_counts`).

### What Remastered offers past eudplib

Read in Ghidra (1.23.10.13515, 2026-10-19): the condition and action tables (+0xDAFB50, +0xDAF970), every handler,
the walk (+0x41B350) and the emulator's entry points. What eudplib does not use, by what it would give the backend:
1. **Registers the game keeps natively.** Set Deaths (+0x285410 → set +0x288240, add +0x2868F0, subtract +0x288E30)
   and the Deaths condition (+0x28A2C0 → +0x28AB30) take three unit columns apart *before* the EUD emulator: 230, 231
   and 232 (Men, Buildings, Factories) of Players 1–8 are tables in the game state (+0x2D84, +0x2ED4, +0x2FF4),
   written and read with no region found, no virtual call — 24 dwords. 229 (Any unit) reads Men plus Buildings: a
   sum in one condition; it is never written. Set Switch / Switch (+0x285600 / +0x28A1A0: bit operations on +0xEB50,
   256 bits) and Set Resources / Accumulate (+0x2859F0 / +0x289D50: ore and gas of Players 1–8, an add wrapping;
   "ore and gas" reads their sum) are native too. Everything else in an EUD map, the deaths table included, goes
   through the emulator (+0x2E18F0, +0x2E1450). For the emitter: a home (a dword conditions read as memory) can be
   one of these — a loop counter's add and its test both native. Not a place an action reads its number from (those
   are fields of our own triggers). Caveats: a player's Men, Buildings and Factories count their units' deaths — use
   a player that owns none (Player 8 in the probe); resources show in that player's own top bar; switches are the
   map's. The weights probe put Set Switch at 3.2 ns against Set Deaths' 9.7: the primitives probe weighs the rest.
2. **The walk passes a trigger marked done without looking at it.** A trigger whose flags (2376 bytes in) have bit 3
   set is skipped before its conditions (the flag a trigger without Preserve gets after it ran); bit 0 (conditions
   already held) makes it run its actions without testing them. A branch the emitter knows to be dead, or a block
   switched off and on by writing one dword, costs the walk alone.
3. **A mask costs nothing.** A masked Deaths / Set Deaths ("SC" at bytes 18–19 of the condition, 30–31 of the
   action, the mask where the location is) is the emulator's same path and an AND (+0x2E1890 sets it up per action).
   eudplib uses it already; the backend can test or set any bits of any dword in one record.
4. **A player group is a loop in one record.** All Players (17) runs the handler for each player in the game among
   1–8 and then always for 9–12 (+0x28A680); a force (18–21) for its members; Allies, Foes, Neutral Players (22–25)
   do nothing here. One Set Deaths writes each of them (consecutive dwords, 4 bytes apart); one Deaths condition
   compares their *sum*. Which players are in the game is the game's, so only 9–12 are certain: a write of four
   dwords in one action, a sum of four in one condition. Current Player (13) is the game's own variable
   (+0x10B0D34), eudplib's address register.
5. **What is not there.** No action copies a dword from one address to another, or writes more than one value: every
   way a value moves is eudplib's (a cell routed) or the emitter's (written where it is used). The emulator's
   subtract stops at 0 (+0x2E7A20), the native adds wrap. An unaligned write is two reads and two writes; an EPD's
   never is. The walk finds every trigger's region by address (+0x2E1940, a cache, then a tree): a program whose
   triggers sit in one region (the payload) stays in the cache.

`probes/primitives.py` (eudplib, the weights probe's schedule; `python3 probes/primitives.py --json` for the table)
weighs each against the EUD record it would replace — native Set Deaths, Set Switch, Set Resources, a masked Set
Deaths, All Players' Set Deaths; native Deaths, Any unit, Switch, Accumulate, a masked Deaths; the walk over empty
triggers and over done ones — and says on its first second what they do (the lifted game: `Native: men 1 wrap 1 sub
1 any 1 ore 1 all 3 sum 2 mask 1 done 0` — All Players reached Players 1 and 2, the two in the game). The lifted
game's counts: `primitives-short.scx` (PHASE 4) with `exact-eud.ts --cost`; played with
`python profile.py StarCraft.exe prims1`, read with `profile_report.py <dir> <table> <cost> --short=4` (the walk's
two mixes by their triggers a frame, which the cost's `triggers` has). To be played.

**Played (2026-10-19), Remastered 1.23.10.13515, `profile.py … prims1`.** The `Native:` line is the lifted game's
(`men 1 wrap 1 sub 1 any 1 ore 1 all 3 sum 2 mask 1 done 0`). Nanoseconds a record (`profile_report.py --short=4`):

| Record | ns | Against |
| --- | ---: | --- |
| Set Deaths, EUD (eudplib's) | 7.8 | |
| Set Deaths, Men / Buildings / Factories | 16.0 | twice the EUD one: the native path checks the game state |
| Set Switch | 4.4 | |
| **Set Resources** | **1.2** | a sixth of an EUD Set Deaths |
| Set Deaths, masked | 11.0 | a mask costs a write about 40% |
| Set Deaths of All Players | 35.4 | about 6 a dword written |
| Deaths, EUD | 5.2 | |
| Deaths, Men / Buildings / Factories | 3.6 | |
| Switch | 3.5 | |
| **Accumulate** | **0.85** | a sixth of an EUD Deaths |
| Deaths, masked | 4.8 | a mask costs a condition nothing |

The walk past a trigger whose "done" flag is set is about 43% of the walk past an empty one. So the native registers
worth having are **resources**, not the death columns the reading pointed to: a counter kept as a player's ore or gas
costs a sixth of an EUD cell to add to and to test. Only players not in the game can lend theirs (the top bar shows a
player's own), and adds wrap where the game's subtract stops at 0 — the emitter's places add negations anyway.
(`profile.py` stops itself now on this probe's magic too: it knew only the weights' before, and was stopped by hand.)

### Value ranges and the backend, as built

**As built: value ranges (2026-10-19).** `compiler/ranges.ts`, run after `numbers.ts`; IR 25 (`range` on a number).
- The range of every number variable is the union of what is stored into it, and 0 (a cell before its first store);
  facts from tests (`if (i < n)`, a loop's own test) hold until the variable is stored into, and are dropped at a wait,
  a call, a statement holding a call, the top of a loop for what it stores. A loop's counter whose only stores are its
  declaration and the update keeps its test's fact through waits and calls in the body (not in a task, whose slots
  share the code, nor a per-player program's shared variable). A variable something stores into behind the program's
  back — a task's handle, the error in flight, a loop's `was` — is any number. Ranges that still grow after eight
  passes go to their end on that side, then narrowing passes bring them back (`k = (k + 1) & 15` creeps one a pass).
- Arrays take a range only when nothing else reaches their cells: tables known when built, `u8` / `u16`, fixed arrays
  that are no window, row, text row or heap array.
- In the lowering (`python/trigscript.py`): a product by a constant of a side known 0 … top is a trigger a bit of top
  (`mul_bits`, where it beats eudplib's by the weights); a quotient or remainder by a constant (`div_bits`) or by a
  variable (`div_var_bits`: eudplib's chain, as many steps as the dividend has bits, started as soon as the next
  doubling would pass the dividend's top) when both sides are never below zero, and no zero check when the divisor's
  range says so; a shift moves only the bits a value has, and needs no group jumps under eight of them; eudplib's
  product takes the side with fewer bits first; `min` / `max` / `abs` one side of which always wins are that side.
- The pass also reads comparisons whose sides are never below zero as unsigned, and turns one the ranges settle into a
  constant when its sides do nothing but give a value, and wherever it is met.
- Checked: `tests/ranges.test.ts` (the shapes, and every game probe simulated with and without ranges: the same lines
  and faults — it found a task handle the pass had kept as 0), `probes/game-ranges.ts` 5/5 in the lifted game and the
  simulator, every game probe as before (game-debug's one failure is meant), vitest 1123.

| Line (values known 0 … 1023 and 0 … 63, not their values) | Before | After |
| --- | ---: | ---: |
| `sv * 12` | 721 ns | 243 |
| `sv * tv` | 1 080 | 700 |
| `sv / 3` | 1 094 | 302 |
| `sv % 10` | 1 067 | 275 |
| `1000 / (tv + 1)` | 7 026 | 1 751 |
| `sv / (tv + 1)` | 7 011 | 1 692 |
| `sv >> 2` | 327 | 217 |

The showpieces hardly move (raycaster 1.15 → 1.13 ms, snake's first frame 4.41 → 4.33, Tetris and the bullets the same):
their time is not in products and quotients of bounded values. Where it is, `scripts/trigger-shapes.mts` says:

| A frame of | ms | the walk alone | routing | data actions | failed bit tests |
| --- | ---: | ---: | ---: | ---: | ---: |
| bullets (200, moved and aged) | 0.46 | 30% | **51%** (next pointers 0.10, a cell's destination 0.07, its modifier 0.06) | 16% | 2% |
| raycaster | 1.37 | 36% | **35%** | 21% | 18% |

*Routing* is eudplib's way of reading a variable: a variable is a trigger of one action whose amount is its value, and a
read sets that action's destination and modifier and the trigger's next pointer — three Set Deaths — before the walk
goes through it. `x = y + z` is four triggers, 124 ns, of which the reading is two setups of three actions each. That is
the part a backend of our own takes first (below).

**As built: the backend, part 1 — routing decided once the program is whole (2026-10-19).** In `python/trigscript.py`
(*Static routing*), between eudplib's macros and its allocator; `staticRouting` "0" turns it off (`STATIC_ROUTING=0` in
build-fixture), `routingReport` says why each read inside a loop keeps its routing (`ROUTING_REPORT=1`).
- Every copy `SeqCompute` makes of a variable this file made (and everything eudplib does through it — `<<`, `+=`, a call's
  arguments; every eudplib module that took `SeqCompute` by name is pointed at the new one) is lowered as a *site*: what
  came before jumps to a Forward; behind it the setup trigger (the constant stores before it, then the routing of each
  cell, chained) and a bare way in (the constants alone). Everything else that asks a cell for a routing field — its
  vtable, its destination, its mask, its modifier — is recorded with where it was asked, and so is every request for
  its value's address that is not a condition's (a write). The array helpers that routed a value by hand (`cell_write`,
  `varray_write`) go through `SeqCompute` too.
- Code is lowered in *regions*: the loops of the IR, and code that runs apart — a coroutine (a program's body, a task, a
  branch), a function's body, a scope apart. A loop records whether it waits, the functions it calls, and whether it
  calls one whose body cannot be followed (a function that calls itself).
- At the end of `afterTriggerExec` each group goes in bare when every cell in it is one of: read at that one site and
  touched nowhere else — its routing written into eudplib's variable buffer as the map is built (`EUDVarBuffer.WritePayload`
  patched: next pointer at 72·i, destination at 340 + 72·i, modifier byte at 351 + 72·i); the only read inside some loop
  that nothing else in it (nor a function it calls, nor — when it waits — another coroutine) routes — its routing set
  once in triggers in front of the loop; read at several sites of a loop that never writes it — each site reads a copy
  of its own, routed for good, which the loop's way in fills. Otherwise the group keeps its setup, as eudplib had it.
- Checked: every game probe in the lifted game and the simulator (game-debug's one failure is meant), vitest.

| | Before | Routed for good | + loops (copies, hoisting) |
| --- | ---: | ---: | ---: |
| bench, one turn of every inner line | 53.1 µs | 51.3 | 49.6 |
| bench, the loops over arrays and units | 64.8 µs | 61.4 | 54.8 |
| a loop's own turn (`for (…; i < n; i++)`) | 181 ns | 108 | 108 |
| an empty loop's turn | 189 ns | 189 | 112 |
| raycaster, a frame | 1.13 ms | 1.08 | 1.06 |
| bullets, a frame | 0.46 ms | 0.44 | 0.44 |

The showpieces move little: what they spend is in two places routing cannot reach from outside. The bullets' fields are
read through `varray_read`, which works the place out at every access (part 2, *record loops*, below); the raycaster's
time is fixed-point arithmetic inside eudplib-made functions (`fdiv` 0.41 ms of its 1.06, eudplib's product 0.16, `fmul`
0.15), whose own variables eudplib shares between calls (part 3, *arithmetic of our own*).

**As built: the backend, part 2 — record loops (2026-10-19).** A `for` loop whose update is `i = i ± c` at a counter with a
place, and whose body is as `lengths_fixed_in` wants it (no wait, no call, no length changed, nothing stored into `i`),
reads and writes its arrays at `i` through registers of their own (`Cursors`): a read is a trigger whose own next
pointer is the cell's address, so it jumps straight into the cell (which writes itself out through eudplib's getter);
a write is an action whose own destination is the cell's value. Each register is set once on the way in (the array's
first cell plus the counter's place, out of the way of the loop's code, as static routing's are) and moved on by the
counter's step at the update — the counter, its place and every register in one trigger. `varray_read` and
`varray_write` worked the place out at every access: two variables routed into a jump or an action each time.
- Fixed arrays go through registers too, checked against their length unless the ranges prove the index inside.
- A loop over a growing array whose body reads other growing arrays at its counter tested a flag at every access (were
  they at least as long as its own when it began?). It is now *unswitched*: the flags are tested once on the way in, and
  a copy of the loop that knows them all true runs — the usual case, a record's fields grow together — or the copy that
  tests them. Each copy is a region of static routing of its own.
- A read that always happens fills its temporary whole, so it no longer starts from 0.
- `probes/game-cursors.ts`: records moved and aged, other lists longer and shorter at the counter, fixed arrays with the
  bound proved and not, steps of 2 and −1, `continue` / `break`, a loop inside reading at the outer counter — 4/4 in the
  lifted game and the simulator.

| bullets bench (200 records, moved, bounced, aged) | Before this work | Part 1 | Part 2 |
| --- | ---: | ---: | ---: |
| a frame | 0.46 ms | 0.44 | 0.20 |
| `b.x += b.dx`, a bullet | 410 ns | ~400 | 107 |

**What is next for the backend.** Parts 1 and 2 took routing away where a read's routing can be decided ahead. What is
left, in the order the measurements put it:
1. *A loop's test turned round.* eudplib's branch spends two triggers and two actions on the way its conditions hold
   and one trigger on the other; a loop's test holds on every turn but the last. Testing the opposite and leaving when
   it holds makes the way on one trigger whose condition fails (about 28 ns a turn on every loop with a comparison).
   *Tried 2026-10-19 and set aside:* the list loop gained (4.05 → 3.63 µs) but the empty loop (1.79 → 2.17), the array
   loop (4.70 → 5.08) and the bench's own turn (108 → 128 ns) lost — the opposite comparison reads its two sides another
   way (`floored_zero` where `<` used eudplib's own), which static routing then serves less well. It needs the
   comparison lowered so that both directions read their sides alike first.
2. *Arithmetic of our own* (part 3). **Built — below.**
3. *Values written where they are used* — the end of the road routing starts on. A variable is one action whose amount
   is its value, and every use of it elsewhere is a copy made by routing it there. In a block of straight-line code the
   uses are known when the map is built, so each value can live in the amount fields of the actions that use it: the
   producer's trigger has an action for each of them and writes them all when the walk passes it. `x = y + z` with x
   used three times is y's trigger setting three fields and z's adding to them — no setup, no routing, a trigger a
   producer. Copies for a loop's reads (part 1b) are the first case of it. Straight-line expressions first, then
   variables across a loop's turns, then the bit-serial arithmetic of 2 written that way.

**As built: the backend, part 3 — arithmetic of our own (2026-10-19).** Measured first (`scripts/trace-frame.mts`, frame
112 of the raycaster, each eudplib cell counted with the line that ran it): `fdiv` was 0.60 ms of the frame's 2.10, and
81% of it was copies — the doubled divisor written into two or six fields at each step of eudplib's division chain,
each a routed run of a variable (about 46 ns) — against 16% for the comparisons that do the dividing. A copy cannot be
made much cheaper (a value is in one action, so each place it goes is one run of that action), so the work is fewer of
them:
- *Cells of our own.* A trigger of one or more actions each adding its own amount to itself: one run doubles every
  number in it, nothing routes it, and conditions and actions elsewhere read and change the amounts where they are
  (`COND_VALUE`, `ACT_VALUE`, … in `python/trigscript.py`). A quotient, a remainder and the dividend's bits still to
  come are three actions of one trigger.
- *The divisor stays where it is.* Long division as on paper — the remainder doubled a step, the divisor taken away
  when it fits — so the divisor is copied into the one comparison and the one subtraction of a loop of four triggers
  (cells, the dividend's next bit, the test, the end), not into every step. `fdiv_vars`: 47 steps, the dividend's
  leading zeros run first by the cells alone (a step with nothing in it each). `fmul_vars`: the 16-bit halves,
  `ah × b + al × bh + al × bl / 65 536`, one loop of 16 steps reading bit 31 and bit 15 of a doubled `a`.
- *One side known when the map is built.* `c / x` (`make_const_fdiv`): where the divisor's top bit is (a search of
  comparisons) says how far down the known dividend the first step that can take the divisor away is, and what the
  remainder is there — a constant per leaf — so only the steps that make quotient bits run; the quotient carries a bit
  above it that reaches the top on the last step (the loop's end test). `x / c` and `x * c` (`fixed_by_const`): no
  copies at all — the doubled divisor is constants in the steps, and a product is each bit of `|x|` adding `c` times
  its place, split at the point so the rounding is the product's.
- Exact: `probes/game-fdiv.ts` (written by `scripts/gen-fixed-probe.mjs`) holds 960 results — `c / x`, `x / c`, `x * c`
  for six constants each and `x * y`, `x / y` over 32 × 12 values, at the edges (1, 2^31 − 1, −2^31, 0) — against the
  compiler's own arithmetic as literals: the same bits in the lifted game and the simulator. It found one: −2^31 / −2^31
  through fdiv's own way, which reads both as −2^31.

| Lowering bench, ns a turn | Before | After |
| --- | ---: | ---: |
| `fa * fb` | 4520 | 3027 |
| `fa / fb` | 7174 | 5116 |
| `fa * 0.66` | 4520 | 818 |
| `fa / 2.5` | 7174 | 1380 |
| `1 / fa` | 7174 | 1821 |
| `Math.floor(78 / fa)` | ~7400 | 2262 |

The raycaster: 1.06 → **0.77 ms** a frame on average, its costliest frame 2.10 → 1.51 (division 0.60 → 0.16, products
0.40 → 0.23). What is left in it: the fog library's drawing (0.56 ms, now the most), then the products of two variables
(`(mapX + 1 - x) * deltaX` — ranges cannot see that the left side is 0 … 1, which would halve it). Not done yet:
`Math.sqrt` (10.1 µs, the same treatment would apply), integer `*` and `/` of two variables (eudplib's still).

**Where a raycaster frame goes now** (`scripts/trigger-shapes.mts`, frames 10–120, 0.78 ms): the walk itself 39%; routing
still 0.19 ms (24%: next pointers 0.083, a cell's destination 0.052, its modifier 0.053); triggers whose conditions
failed 0.19 ms (25%). Routing is what values written where they are used takes away; the failed triggers and the walk
are the shape of eudplib's branches and jumps. Both are the emitter's.

### The fog library, faster

Measured first (`scripts/trace-frame.mts --wide`, frame 112 of the raycaster, every eudplib cell counted with the line
that ran it): the fog library was about 0.56 ms of the frame's 1.51, and a brush — 292 of them that frame — about 1.2 µs,
of which the unit made and taken away was 0.05. The rest was arithmetic around it:
- *the location's four sides*, each a temporary made and copied (`x - 16`, then `+ 32`, …): about 0.75 µs;
- *a product by 32* of a coordinate the game holds, `(top + r) * 32`, a test a bit (27 of them): about 0.4 µs — worked
  out again for every brush of a bar, for the column's x as much as for the row;
- *a `max(…, 0)`* the front end puts around every coordinate of a `centerLocation`: a signed comparison of two values
  and a branch, about 0.17 µs a coordinate;
- per column, `heights[i] >> 1` (a shift of 31 tests) worked out twice, and a pass over every column that a light
  outline — all of whose depths are 0 — has nothing to do in.

What changed, with nothing drawn differently:
- *Python* (`center_location`): a location of a size known when the script is built has its four sides written in one
  `SeqCompute`, the centre routed into the two sides that take it and the constants added where they land.
  `clamp_const`: a `min` / `max` against a constant is a copy and one or two triggers whose conditions compare with
  constants (signed and unsigned, at the edges: `probes/game-clamps.ts`). `forget_counts` (the Command after a
  location moves or units are made) only in a map whose programs ask Bring at all — the fog library asks none.
- *The library* (`stdlib/fog.ts`): brushes placed in pixels (`discPx`, `columnBarPx`), their products by 32 worked out
  once and stepped by adds — across a bar, across the columns, from a picture's or a video frame's corner; each
  column's half height clamped before the shift (the same number, the shift then has the clamp's few bits) and kept,
  with its pixels, for the passes after; the pass over the groups skipped when every depth is the least; the edge pass
  carrying the face and height before it rather than reading them again; a video word's row as `(w & 0xff00) >> 3`
  rather than `((w >> 8) & 255) * 32`.
- *Checked:* the fog board in the lifted game, hashed every frame for 70 frames of the raycaster (walking, turning, both
  inks), the same as the branch's base build on its own map; every game probe; the raycaster's two tests.

| | Before | After |
| --- | ---: | ---: |
| Raycaster, a frame on average | 0.77 ms | **0.60 ms** |
| Raycaster, its costliest frame (112) | 1.51 ms | 1.16 ms |
| The fog library in that frame | ~0.56 ms | ~0.27 ms |
| A brush of a bar | ~1.2 µs | ~0.25 µs |
| Bad Apple, a frame while it plays | 0.360 ms | 0.305 ms |

What is left in a brush is the four sides' routed copies (about 55 ns each): the emitter's, when a location's sides can
be places of the coordinates. Tried and set aside: shifts left by 5 as doublings (`shift_const`; about 66 ns a doubling
against 14 a bit tested, but the raycaster's coordinates have few bits set, and it came out 0.01 ms slower).

Two things found on the way, neither the library's: `compiler/ranges.ts` spread a list's values into `Math.min(…)`, which
overflows the stack for a video's table (Bad Apple did not build on this branch; now a loop, kept once a list); and the
raycaster's test of its first picture, "failing in the lifted game" with columns 32–41 undrawn, was being run on the
default map, 96 tiles wide — the board is 128, and those columns are off it. On its own map
(`fixtures/eud/raycaster-base.scx`, now said in the probe's header) both of its tests pass, before these changes and after.


### The emitter: a backend of our own, one statement kind at a time

Parts 1–3 changed what eudplib makes from inside it. From here the lowering itself moves: a TypeScript emitter that
lowers the IR to triggers and decides where every value lives, beside `python/trigscript.py` until it has taken all of
it, then the layout and the loader, then the input plugins — and then no Python at all.

**E1 — the graph, and the splice.** `compiler/backend/`:
- *The graph*: triggers (≤ 16 conditions, ≤ 64 actions, a label, where the walk goes next) whose conditions compare a
  dword with a number (a mask optional) and whose actions write one (set, add, subtract, a mask optional), plus the
  game's own records passed through. A dword is a game address, a field of one of the graph's triggers (a condition's
  or an action's number, an action's destination or modifier, a next pointer), or a variable of the Python side's,
  named by id. Labels resolve when the Python side makes the triggers.
- *The splice*: a statement the emitter takes becomes `{ kind: "graph", graph, original }` (IR 26). The Python side
  makes `graph`'s triggers where the statement was (a small materializer: labels to `Forward`s, variables to their
  cells' addresses, through `Lowering.var`); the simulator runs `original`. So every game probe holds the emitter
  against the IR's meaning — the lifted game running the graph, the simulator the statements it replaced.

**Values written where they are used** — what the emitter is for. A number has *places*: every amount field that
reads it (the number an action adds, sets or compares with), and a home that conditions read as memory. A write to the
number writes all of its places — a constant one action each (`i += 1` with i read in four places is one trigger of
five actions, where eudplib adds to i's cell and then routes the cell to each of the four, about 46 ns each). `x = y + z`
with x in three places is six actions — y set into each place, z added — and so y's places include those three
actions' amounts, which y's own writes keep. A comparison with a constant reads any place as memory; `x < y` reads x as
memory against y placed (less one) in the condition. In a straight-line block or a loop every place is known when the
map is built; where it is not — an element read at a variable index, a function's result, a per-player variable — a
value comes from a cell, routed once into its places, as now.

The order, each measured on the bench and the showpieces, each held by every game probe:
1. E1's graph, the materializer, the splice, the differential check (the simulator against the lifted game) wired in.
2. Numbers whose every write the emitter makes (a variable written only by taken statements, temporaries always):
   `declare`, `assign`, `if`, `while`, `for`, `break`, `continue` of numbers and their comparisons. Branches laid out
   as the emitter likes — the fall-through on the likely way, a failed condition costing 13.4 ns rather than a jump.
3. The rest of the numbers: arrays and records (part 2's registers), function calls (parameters written into the
   body's places; results through a cell), the arithmetic of part 3 as graph code.
4. The layout and the loader of our own (the payload, its relocation, the start), proved on the lifted game and the
   allowlist; then units, text and the input plugins; then the Python side goes, and Pyodide with it.

**As built: E1 and the start of E2 (2026-10-19).** `compiler/backend/graph.ts` (the triggers), `compiler/backend/emit.ts`
(the emitter), `Lowering.graph` in `python/trigscript.py` (the materializer), IR 26 (`graph`, `original`), on with
`CompileOptions.emitter` / `EMITTER=1` (`EMITTER_REPORT=1` says which loops it took and why it left the others).
- *Taken:* a `while`, `for` or `do` whose every statement is a number declared, set or added to from constants and
  variables (`+`, `-`, negation), `if` / `else` on comparisons (`and`, `or`, `!`, a number tested), `break`,
  `continue`, loops inside — of variables that are plain cells (not a per-player program's, not a task's, no `u8` /
  `u16`). A loop the front end unrolled (a known count) never reaches it; neither does anything with an element,
  a call, a product.
- *Places, signed:* a place holds the variable or its negation, plus a constant: the game's subtract stops at 0, so a
  variable is taken away by adding its negation, and every write is sets and adds. Comparisons read a home holding the
  variable plus 2^31 when signed (an unsigned comparison then), `x < y` of two variables reads y less one with a
  second condition keeping y off 0; a `u32` against a signed number is two comparisons (`plain`).
- *Copied variables:* a variable set from itself other than by adding (`x = y - x`), and the variables of a loop of
  reads (`x` from `y`, `y` from `x`: Fibonacci, a swap) would need places without end; their writes go to their
  cells alone and a copy (`Copy`, a routed read per place, as eudplib's) follows each write.
- *Layout:* a branch sets its own next pointer and the trigger it goes to puts it back; a loop's test is the way out,
  which fails on every turn but the last; every fall-through is said, so an empty trigger is dropped.
- *Checked:* `tests/emitter.test.ts` — 4000 random loops (nested, `break` / `continue` under random conditions,
  signed, unsigned and mixed comparisons at the edges, variables set from themselves and from each other) run as
  written and as their graphs by a small interpreter of the triggers: every variable the same. `probes/game-emitter.ts`
  in the lifted game against the simulator (which runs `original`).
- *Scaled places:* a place holds any constant times the variable plus a constant, so a product by a constant and a
  shift left by one are as linear as a sum: `g = g * 3 + 1` with g in four places is four sets of its multiples.
- *Tested once:* the part of a loop's test that reads nothing the loop writes is tested on the way in (a `u32`
  counter against a signed bound: the bound's sign).
- *Measured:* the bench's `for (let i = 0; i < m; i++) { }` of 16 turns 1793 → **659 ns** (874 before the test was
  split): a turn is one failed test and the counter's add, about 32 ns. Every game probe passes with the emitter on.
- *Islands:* a statement the emitter does not lower stays in a taken loop, lowered by the Python side where it is
  (`Trigger.island`): every variable is in its cell (a cell is always one of its places), and what the island may
  write — its own stores, its calls' results and parameters, what the functions it calls write — is copied back into
  the graph's places after it. Not an island: anything that leaves it (a `break` of a loop outside it, `return`), a
  wait, a `try`; an array read at a `for` loop's counter (the Python side's registers, part 2, are better there); a
  store of a variable some array is indexed by (the Python side keeps such a counter's offset beside it, `Place`,
  and steps it at each store it lowers). With islands the raycaster's column loop and four of Snake's loops are
  taken; every game probe still passes. The raycaster is no faster (0.78 ms against 0.77): its loop is mostly islands
  (the products, the quotients, the array stores), and the copies after them cost what the routing did. Islands are
  what lets the emitter take a loop at all; what it gains comes as more of a loop's statements become its own (E3).
- *Not the emitter's:* the raycaster's game test of its first picture (columns 32–41 not drawn by frame 6) fails at
  the branch's base too (45ac0d7) — the heights and faces it draws are the simulator's, number for number.

**As built: E3, more of a loop the emitter's own (2026-10-19, branch emitter-e3).** Measured first: with islands the
raycaster's column loop was taken but no faster (0.78 ms a frame against 0.77), its loop almost all islands — the
inner loop's `cellAt(mapX, mapY)` (a call of a function that reads a cell of the maze), `Math.floor`, the products and
quotients, the `?:` and abs of the steps, the stores. Each step below measured on the raycaster (average frame /
frame 112) and kept only once it paid.
- *Calls inlined.* A call of a function that is one `return` of a number — called by name, or (called once) carrying
  its body — is that expression with the parameters replaced by the arguments, where every argument is a sum the
  emitter lowers (`inlined`). The loop is rewritten before it is looked at; `original` stays as written.
- *Cells of lists known when the map is built, read where they are.* `CELLS[mapY * 16 + mapX]`: the index into a
  variable of the emitter's own (`own`, a dword of data, no cell on the Python side), the target set to 0, and a
  trigger a bit the list's values have between them — the index inside the list (read from 0 up, so below zero is
  past the end and reads 0) and that bit of the cell, the condition's *player field* (the EPD it reads) a place of the
  index times the cells' spacing plus the first cell's EPD (`Num`, `{ epdOf }`): 18 for the Python side's EUDVArray, 1
  for a list of PACK_FROM values or more, which goes packed (the Python side checks the spacing, `Graph.arrays`). The
  index condition comes first: the game stops at a trigger's first condition that fails, so a cell past the end is
  never read (the lifted game's memory check on a probe reading past both ends: nothing outside the map's own memory
  and what is known allowed). Only for lists whose values have 6 bits or fewer between them (a maze's 0–2: two
  triggers); a list with a number below 0 has 32, and is left to the Python side. A cell inside a sum is read into a
  variable of the emitter's own first. **The raycaster: 0.77 → 0.70 ms, 1.51 → 1.36** — the inner loop is the
  emitter's whole (91 µs of frame 112 where the call, its glue and eudplib's jumps were about 240).
- *Fixed-point products and quotients called from the graph.* `fmul` / `fdiv` of sums the emitter lowers call part
  3's functions (`fmul_vars`, `fdiv_vars`; with a constant above zero `fmul_by`, `fdiv_by` (c / x), `fdiv_by_const`):
  the arguments written into the function's parameter cells by the trigger before the call (each a place of what it
  reads), the call (`Trigger.call`) setting where the function goes back to and where its result goes — the target's
  cell, as eudplib's call writes a return straight into a dword — and the target copied after. A constant below 0 is
  left to the Python side (its quotient negated after is not the same bits at −2^31). Alone it was slower (0.72 /
  1.41): `mapX` was still an island (`Math.floor`), and copying it into the places that hold it times 65 536 (the
  fixed argument) went through eudplib's product by a constant (`_mulf`, 48 µs a frame). A copy times a power of two
  is a shift now (0.71 / 1.39), and then:
- *Shifts right by a constant.* `x >> k` / `x >>> k` of a sum: the sum into a variable of the emitter's own (or a
  variable alone, read in its cell), and a trigger a bit that comes down adding its new place's worth to every place
  of the target — so a place holding the result times 65 536 costs nothing more; for `>>` the sign bit adds its
  weight below 0. From the top eight bits a group, a group with none set jumped over. `Math.floor` of a fixed is this.
  **0.67 / 1.31.**
- *`?:`, `Math.abs`, `Math.min` / `max` rewritten* (`Rewriter`): `x = c ? a : b` is `if (c) x = a; else x = b`;
  `x = abs(e)` tests e's sign (abs of a product or quotient: the result's, in the target); min / max a comparison
  (unsigned where the IR says); such a value inside a sum or a comparison's side computed first into a variable of
  the emitter's own (`@t…`); a loop's test that needs one, computed at the top of each turn. A statement whose
  rewriting the emitter would not take whole stays as it was (an island cannot read the emitter's own variables).
  Alone it was slower again (0.71 / 1.38): `deltaX` — a call's result, then its abs — was copied into its six places
  twice a column, where the Python side routed it once a read.
- *Routed variables.* A variable whose writes each end in a copy (a call's result, one an island writes, one copied
  for a loop of reads) is instead read where it is used, when that is cheaper — its reads against its writes times its
  places, each weighed by how deep in the graph's loops it is (a loop inside counted four turns of the one outside):
  the dwords a trigger is about to read refreshed from the cell just before it. A write's reads are refreshed before
  its first action (`c = b - c` reads the c from before), and a write of the variable makes later reads in the same
  run of actions stale. A trigger with conditions that reads one is entered through its refreshes (`…in`), while the
  trigger keeps its label for the branch that sets its own next pointer. **0.67 / 1.31** — the rewritten statements
  cost what the islands did, and are the emitter's for what comes next.
- *Lines:* each trigger of a graph says the line of the statement it comes from (the map of triggers, the cost of a
  line), where all said the loop's line; writes of several statements in one trigger say the first's.
- *Found on the way:* the IR's serialization (`serializeIr`) passed a `graph` statement through as it was, so an
  island with text in it (a `print`) would have reached the Python side with the compile's local text ids — it maps
  `original` and every island now. `fixed_fns()` returned early whenever its table had anything in it, so a graph that
  made `fixed_vars()` first left `fdiv_vars` without the `fdiv` it falls back to: a build that failed (the bench, with
  the emitter on).

| With the emitter (`EMITTER=1`) against without | Without | With |
| --- | ---: | ---: |
| Raycaster, a frame on average | 0.77 ms | **0.67 ms** |
| Raycaster, its costliest frame (112) | 1.51 ms | **1.31 ms** |
| Bullets, a frame | 0.20 ms | 0.20 ms |
| Snake, a frame / its costliest (frame 2) | 0.07 / 4.17 ms | 0.07 / 4.00 ms |
| Tetris, a frame / its costliest | 0.34 / 8.11 ms | 0.34 / 8.09 ms |
| Lowering bench, all lines | 97.2 µs | 94.1 µs |
| `for (let i = 0; i < m; i++) { }`, 16 turns | 1793 ns | 659 ns |

With the emitter on, the bench takes its own loop, so its lines' costs are the graph's: lines whose writes share a
trigger with the line before them are counted there ("did not run"), and only the total compares. Checked:
`tests/emitter.test.ts`, 4000 random loops now with lists short and long (in and past their ends), calls of a
function that is a cell, fixed products and quotients, shifts right, `?:` / abs / min / max — run as written and as
their graphs, every variable the same; `probes/game-emitter.ts` A–I in the lifted game and the simulator; every game
probe with the emitter on and off. **Left off by default:** everything measured is as fast or faster and every probe
passes, but the lifted game is 1.16.1 with Remastered's EUD rules modelled — the emitter's reads through a
condition's player field and its calls into part 3's functions should be played in Remastered first (the emitter
probe as a map), and the cost-by-line report gives a shared trigger's cost to its first line.

**Played in Remastered and switched on (2026-10-19).** `probes/game-emitter.ts`, built with the emitter (all 11 of its
loops taken), played in Remastered 1.23.10.13515: its nine lines (A–I) are the lifted game's, number for number — the
cells of a known list read through a condition's player field and the fixed products and quotients called straight
from the graph included. The emitter is now on by default; `emitter: false` / `EMITTER=0` turns it off. The lowering
bench built with it off at first (a trigger of the emitter's may hold several lines' work, and the count gave it to
the first); since the next paragraph's per-action lines it builds with it on. With both of today's branches the
raycaster is 0.50 ms a frame (0.60 with the emitter off; 1.13 when this section began).

**The emitter owns more of the loop (2026-10-19, branch emitter-e4).** What was added, each checked by the fuzz test
(4000 random loops, every kind below in them, the interpreter modelling each exactly), by `probes/game-emitter.ts` (a
tenth section, J) and `probes/game-fdiv.ts` (two more groups) in the lifted game and the simulator, and by every
`probes/game-*.ts` with the emitter on and off:

- *Stores.* `a[i] = v` into an array the program writes (EUDVArray, 72-byte cells, at most 2048) is one trigger: a
  guard on the index, and a Set Deaths whose destination is a place of the index (× 18 dwords plus the array) and whose
  number a place of the value. A counter that indexes an array has its byte and dword offsets (the ones the Python side
  keeps beside it) as places too, so a loop with `heights[col] = …` no longer leaves the counter to the Python side.
- *Values computed once.* A shift by a constant, a fixed product or quotient, or a list's cell, that reads nothing the
  loop writes, is computed ahead of the loop (352 of the fuzz's loops; the raycaster's per-column constants).
- *Masks.* A comparison of `x & K` against a constant is a masked condition; an ordered signed one with the sign bit in
  K is split in two by the sign.
- *The reciprocal natively.* `c / x` with a constant c (part 3's `fdiv_by`) is the emitter's own: the shifts picked
  per top bit of |x| from a tree of jumps, the loop's cells routed straight into the result's place; x's zero and
  sign handled; a quotient past 31 bits goes on to the Python side's function as before.
- *Integer `/` and `%` of two variables* on the Python side: a 31-step loop of the program's own cells (`udivmod_vars`,
  both quotient and remainder sent out in one run), eudplib's `f_div` only for a dividend at 2^31 or more. Signs as
  JavaScript's: the quotient towards zero, the remainder the dividend's sign.
- *`switch`, loops the front end unrolled, booleans.* A switch is tests of its value and its bodies one after the
  other (a break ends it, a continue is the loop's); a boolean is a cell of 1 or 0.
- *Reads by a jump into the cell.* A cell of an array the program writes, or of a list too wide to read a bit at a
  time (wider than 6 bits, fewer than 256 cells), at an index the loop computes: eudplib's getter pointed at a scratch
  cell and back, then a trigger whose next pointer is a place of the index (× 72 plus the array's address). The jump
  lands on the cell's trigger, which writes its value to the scratch cell and returns. This is eudplib's own way of
  reading an EUDVArray, driven from the graph instead of through a call.
- *Shifts and copies by value ranges.* A shift of a number value ranges know is never below zero tests only the bits
  it can have; a variable a statement left to the Python side stores is copied into the emitter's places with its
  multiples worked out over only its bits.
- *Each action's line.* A trigger of the emitter's carries the line of each of its actions (the trigger map's fifth
  column); the cost by line splits a trigger's time by its actions. So the bench builds as a build does, emitter on.

Numbers, the lifted game's weights. The raycaster on its base map: 0.50 → 0.47 ms a frame (0.60 with the emitter off);
its frame 112, 963 → 899 µs. Line 97's floors 43.6 → 14.4 µs; the faces store 25.4 → 1.0 µs. What is left of that
frame is the fixed products (`fmul_vars`, about 230 µs) and the reciprocals (about 160 µs). Bullets 0.20, snake 0.07,
tetris 0.33 ms: unchanged, their time is in statements the emitter leaves (a sleep or a return in the loop, unit loops)
or in eudplib's library code. The bench (`probes/lowering-bench.ts`, its baseline saved again with the emitter on):
all lines 93 387 ns off, 90 559 ns on; by line, with the emitter on: an array store 172 → 23 ns, a product by a
constant 492 → 18, a shift left 421 → 10, a record field written 136 → 23, an empty loop 1 793 → 659, the reciprocal
1 821 → 1 513. An integer quotient of two variables, 7 189 → 3 402 ns either way (the Python side's new loop).

Set aside:

- *`Math.sqrt` natively.* Each step compares two variables, which a condition cannot do; done as the reciprocal is,
  about twice as fast at best, and no showpiece has it in a hot loop.
- *The fixed product natively.* Built (the bits of `fmul_vars` as the emitter's triggers, its cell routed into the
  result), exact on 751 fuzz loops and on game-fdiv's 384 pairs. The raycaster went 0.47 → 0.51 ms: making the
  magnitudes and halves as the emitter's own variables costs more than the call it replaces. Taken out.
- *Mask lines.* `k = (k + 1) & 15` is still 301 ns with the emitter on against 40 off: the mask is the Python
  side's, and its result is copied back into the emitter's places.

Nothing here needs a new trick in Remastered: a store is a Set Deaths whose destination another action wrote (what
every routed read already is), and a read by a jump is eudplib's EUDVArray getter. Still, game-emitter with its J is
built into the maps folder as `trigscript-emitter-2.scx`, its answer sheet beside it. **Played (2026-10-19):** its ten
lines (A–J) in Remastered are the lifted game's, number for number — the stores and the reads by a jump included.

### Our own layout and start-up

The second step past eudplib: a map made with no eudplib and no Python, for a program the emitter lowers whole.

**What eudplib does to start a map** (read in `~/.cache/eudplib-src`, `maprw/injector/`):
- *Where the payload is.* Remastered keeps the string section at 0x191943C8, so eudplib appends its payload to the
  strings (`STRx`) and relocates every pointer in it when the map is built (`payload_init.py`: `payload_offset` is
  0x191943C8 plus the strings' length). Nothing is relocated in the game. (Its in-game relocator,
  `payload_reloc.py`, is the other mode, not the default.)
- *Stage 1, in TRIG.* A few of the game's own triggers per player: the current player (0x6509B0) set to the EPD of
  the player's list's last node (0x51A284 + 12 × player), its 30 address bits read into a scratch death count, the
  current player made the EPD of that node's next pointer, and that pointer set to the payload. A Set Deaths through
  0x6509B0 is out of range, so the map is an EUD map when it loads. The map's own triggers are turned off for a while.
- *Stage 3, in the payload* (`inj_finalizer.py`): the next pointer put back, the map's locations put back (eudplib
  scrambles MRGN against copying), the map's triggers' flags flipped back on and inline code dispatched, then every
  player's list re-linked to a runner of its own — first node in the payload, last node ending at the list's own end
  `~(0x51A280 + 12 × player + 4)` — and the main loop run once a game tick (0x57F23C changed). eudTurbo sets the game's
  wait between passes (0x6509A0) to 0 every pass, so triggers run every frame.

**The minimum, as built** (`compiler/backend/layout.ts`, `scripts/build-own.mts`): stage 1 for the program's owner
only (63 triggers, run once each); then the payload, at a fixed address after the strings:
- `@wake` heads the owner's list on every pass: "the game's tick is at least W → go to R". W and R are fields of its
  own condition and action. First W is 0 and R the start.
- `@init`, once: the owner's list made the payload alone (first `@wake`, last `@stop`, as eudplib's runner is linked),
  the current player set to the owner.
- the program's graph (`emitBody`: the whole body the emitter's — a print of a known text is the game's Display Text;
  a loop the front end unrolled is laid out a turn at a time; a variable's copy, which the Python side routes
  elsewhere, is a trigger a bit adding into its places).
- `sleep(frames(n))`: W set to the game's tick (0x57F23C, read a bit at a time) plus n, R to the statement after, and
  the pass ends; there `@wake`'s next pointer is put back. The program's end sets W to a tick never reached.
- `@stop`: 0x6509A0 set to 0 (eudTurbo's write), then the list's end.
No relocation, no scrambling, no flags to flip (the map has no triggers of its own), no inline code.

**Results** (`probes/own-loader.ts`: loops of numbers checking themselves, sleeps, a loop across frames):
- The lifted game prints its eight lines at frames 2, 2, 6, 6, 10, 10, 15, 15 — the frames the same script built
  through eudplib prints them at. Every access is one Remastered allows (`scripts/game-check.mts`: 72 distinct, 63 of
  them the map's own memory, none ending the game, none never seen).
- Built in **0.7 s** (compile 0.45 s, the emitter 0.01 s, the map 0.3 s) against 5.3 s through eudplib (in Node, its
  Python native; the editor's build also loads Pyodide).
- In the game: the start costs 0.004 ms against eudplib's 1.07 ms (its start-up, frame 2: 82 068 records); a frame
  while the program runs 1.3 µs against 5.1; a frame once it has ended 2 records against 170 (eudplib's own work
  every frame, about 4 µs).
- **Played in Remastered (2026-10-19):** `trigscript-own-loader.scx` printed all eight lines, every one "ok" — the
  first TrigScript map Remastered has run with no eudplib in it. Quitting was clean: the recording ends on the Single
  Player menu, no error — the end of a game, when the owner's list still holds nodes outside the game's heap, is fine.
- Not yet (as of 2026-10-19; every one of these has since landed, the map's own triggers as step 13): anything the
  emitter leaves to the Python side (texts with values, units, arrays it does not read, calls, tasks, per-player
  programs, `trigger()` records of the map's own), and the map's own triggers alongside (eudplib's stage 3 keeps them;
  ours drops them). The probe map is `trigscript-own-loader.scx` in the Maps folder: played in
  Remastered, it says whether the start-up holds there — and whether the end of a game does, the one moment where a
  list holding nodes outside the game's heap could matter (eudplib's lists hold them too).

### Past eudplib: the machine the measurements describe (2026-10-19)

After the own loader played, the question was what comes next to leave eudplib entirely, and what more there is to
have once the backend is ours. eudplib takes the trigger walk for a slow processor with memory and gives it macros,
each lowered without seeing the next. What the probes measured is another machine, and a backend written for it does
better than a port of eudplib's:

- *Code is data.* Every condition's number, every action's number and destination, every next pointer is a dword
  another action can write. The emitter's places are this.
- *A next pointer is a jump that costs nothing,* and since the own loader the walk is a list the program owns.
- *A trigger is a bundle:* up to 16 conditions that must all hold, the first that fails ending the test (a mask free),
  then up to 64 actions.
- *The emulator remembers one region:* an access in another region than the last costs about 7 ns more (the weights).
- *Some records never reach the emulator:* resources (Set 1.2 ns, Accumulate 0.85), switches (4.4 / 3.5), Bring and
  Command asked again (4.6 / 4.3).
- *The machine has an exact copy:* the lifted game, and Remastered's emulator under Unicorn (`remastered/probe.py`),
  so a trick is checked before anyone plays it.

None of what follows runs code of our own or reaches past what the emulator lists: the rule of "The limits" holds.

**Ideas, by what they would give.** Each wants a bench or a probe before it is built; a number called a guess is one.

*Speed:*
1. **Branches as places.** A boolean that changes seldom makes every `if` on it a next pointer: `else + b · (then −
   else)`, a place with a scale, which the emitter keeps already. Cases laid out a fixed stride apart make
   `switch (state)` the place `first + stride · state`. A state machine's dispatch, an `if (hardMode)` in a loop, cost
   no condition; today a switch is a test a case. The rule that weighs a variable's places against its reads decides.
2. **The walk as the scheduler.** A task asleep, or a handler with nothing to do, is not in the list: it costs nothing,
   where today each branch's wait is tested every frame. A timer wheel (list heads, one stepped each frame) links a
   sleeper back on the frame it wakes; a signal links its handlers in when it fires. `@wake` is the first of these. It
   is what would make a coroutine for each of 1,700 units affordable.
3. **The start worked out when built.** Run the program in the lifted game until it first reads what the build cannot
   know (input, a unit, the tick), and put its own memory as it is then into the map, the walk starting there. Only the
   payload's cells, nothing of the game's. Most of Tetris's 8 ms and Snake's 4 ms first frames should go; a table a
   program builds is free. (Set aside on 2026-10-18 as one map's matter; with the fixed layout it is general.)
4. **Tables instead of bits.** A read by a jump reaches a cell in a few triggers, and value ranges know domains: a pure
   function of a small range becomes a table built with the map (the cost model against the map's size); a number as
   text a table of 1,000 three-digit dwords written into the text (eudplib's `f_dbstr_print` divides by ten up to ten
   times, each a bit at a time); a product of bounded numbers two reads, by quarter squares (ab = ⌊(a+b)²/4⌋ −
   ⌊(a−b)²/4⌋). The raycaster's frame 112 is about 230 µs of fixed products and 160 of reciprocals out of 899. A
   guess: ten times faster or more on bounded operands.
5. **A superoptimizer, offline.** The machine is small and known: search for the cheapest records under Remastered's
   weights for shifts, var < var, abs / min / max, signs, the fixed product and quotient, sqrt, the digits — short
   ones enumerated, longer ones by stochastic search — each checked exhaustively at 8 bits and at 32 by the graph
   interpreter and z3 (`z3-solver`, wasm). What it finds becomes rules of the emitter.
6. **Scheduling.** The hot path falling through; loops pipelined (a turn's first actions in the trigger of the turn
   before's last); accesses grouped by region; Bring and Command grouped by location and kind (4.3 ns asked again,
   0.2–2.5 µs a scan); counts from runs in the lifted game as the profile.
7. **Effects read from both games.** For every condition and action handler of 1.16.1 and Remastered: what it reads,
   writes and throws away (Bring's table), and whether it goes through the emulator — a table the compiler loads. The
   stale Bring was found by a probe; reading the handlers would have found it. Scheduling (6) may move an action past
   another only when their effects do not meet.
8. **Storage by cost, as registers are given out.** Hot values into the cheapest storage the map allows: resources of
   a player who can never be in the game (the map's slots say), switches, the payload's cells, the game's memory.
   Probe too: Highest / Lowest Score of the custom score, an argmax over players in one condition.
9. **Bitboards.** A grid of booleans as rows of 32 bits: whether a falling piece fits is four masked conditions, the
   shift for its column chosen by a jump. Not the `bits<N>` packing set aside on 2026-10-18 (taking numbers out of a
   cell): testing bits, where the mask is free.

*Language:*
10. **Signals made of places.** A signal's readers are its places (texts, conditions, branch pointers), its effects
    linked into the walk when it changes (2): a view costs nothing on a frame where nothing changed, by how it is made
    rather than by comparing.
11. **Units with behaviours, and entities.** `u.behave(async function* () { … })`, a coroutine a unit, keyed by its
    slot, in the walk only while awake; `world.query(Pos, Vel)` over columns of cells with counter offsets (what took
    the bullets from 2.38 to 0.44 ms).
12. **Precision and units as types.** `Fixed<8>`, `Num<0, 4095>` given to value ranges, choosing table arithmetic (4);
    pixels, tiles and frames told apart.
13. **Input of our own.** MSQC carries a value of about 20 bits through selection commands (a typed line at most
    three). Read the command dispatch of both games for the command that carries the most bits to every machine and
    does nothing else; typed channels on it (`channel<{ x: u16, y: u16 }>()`), changes only, a budget a turn; the chat
    read from the local buffer instead of chatEvent. Held first on the lifted game's play with two seated (21,394 of
    21,394 frames on a real replay). The last of the euddraft plugins.

*Tools:*
14. **A real game's replay, debugged.** A replay of a game played in Remastered, run in the lifted game with the map of
    triggers: A5's scrubbing, the cost by line and EUD errors at their lines on what really happened, several players
    included, and the counts (6) from real play. A spike first: does an EUD map's replay from Remastered run true in
    the lifted game?
15. **Edits while it runs.** Nothing is relocated: rebuild, compare the payloads, write the triggers that changed into
    the lifted game between frames, carry the variables over by name (A2's variable map).
16. **The compiler explorer.** The script beside its graph, nanoseconds by line and by action, a variable's places
    shown, `EMITTER_REPORT`'s reasons as quick fixes.
17. **Random programs.** Whole programs made at random (as Csmith does C), run in the simulator and in the lifted game
    built both ways, the game's state compared every frame (A3), a failure cut down to the smallest. The emitter's
    4,000 random loops, for everything: what makes deleting the Python side safe.
18. **A map's triggers as TrigScript.** Any UMS map's triggers opened as a script (Preserve as a loop, a switch's
    patterns as a state machine) that builds back. Classic triggers only.

**The way off eudplib.** Each step held the same way — the script built both ways says the same at the same frames in
the lifted game, and the probe plays the same in Remastered — and each better than eudplib's way, not a copy of it.
The list had nine steps until the audit of 2026-10-19 ("The way off eudplib, audited", after the arrays section)
found what they left out; where a step moved, its old number is given.

1. Calls ✓ (#35), and recursion ✓ (#37).
2. Texts with numbers in them ✓ (#38). Texts as values moved to 8.
3. Arrays of a fixed length ✓ (#39). Arrays that grow moved to 9.
4. **Numbers** ✓ (all 59 of the ledger's rows). Part 1: products, quotients and remainders — "Products and quotients
   on our own backend"; part 2: bits and shifts by a value — "Bits and shifts on our own backend"; part 3: fixed
   products, quotients and printing — "Numbers with a fraction on our own backend"; part 4: random numbers — "Random
   numbers on our own backend"; part 5: `sqrt`, `sin`, `cos`, `atan2`, `u8` and `u16` — "Square roots, sines and
   small numbers on our own backend".
   A product, a quotient and a remainder of two values and by a constant, signed and `u32`; `&` `|` `^`
   as values; a shift by a value; `trunc`. Fixed point: `fmul`, `fdiv`, `c / x` (the emitter's reciprocal exists),
   `sqrt`, `sin`, `cos`, `atan2` (`tan` and `hypot` come down to these). `u8` and `u16` variables (saturating
   `bits`). Random numbers: `random()`, `randomInt`, seeded as `f_randomize` seeds them (the Randomize switch), each
   draw a product (`f_dwrand`). A fixed number printed. eudplib's `f_mul`, `f_div`, the bit functions and `f_dwrand`,
   each beaten.
5. **The game's conditions and actions** (new). Part 1 ✓: every condition and action with its fields known when the map
   is built, laid out as the game's record — "The game's conditions and actions on our own backend"; `memory()` and
   `setMemory()` at an address known when built came with it (from 6). Part 2 ✓: fields from values and texts made
   while the game runs — "Fields from values on our own backend". Part 3 ✓: the game's numbers read as values —
   "The game read as a value on our own backend". Part 4 ✓: locations moved, prints to other players, `rose` and
   `once` — "Locations, players and latches on our own backend". Prints at the centre of the screen ✓ (same section). Wait is
   refused on purpose: step 5 is done but for it. A trigger record of any condition and any action in the graph and the
   layout — they encoded three before: the Memory condition, Set Deaths and Display Text. Fields filled from values
   (`action.variables`), action texts (transmissions, objectives, leaderboards). Every condition in a test and as a
   value (ore, deaths, score, kills, Bring, Command, the countdown; the Python side's bit search), the players' facts
   (race, slot, human, left) and supply; `rose` and `once`. A print to a group — each player in turn, as the Python
   side does — and at the centre. Sounds: Play WAV with the clips in the archive, the music library. Locations:
   `centerLocation`, the reserved locations, the scratch location an order goes through.
6. **The game's memory** ✓ (all 50 of the ledger's rows: "The game's tables on our own backend"). `stats()` tables read and written (the speed, colour and name cells included),
   `memory.vision`, `memory.game`, `memory.map`, `memory()` and `setMemory()`. What the fog library, the raycaster and
   Bad Apple stand on.
7. **Programs, owners and players** ✓ (the ledger's rows but a program owned by Player 12, refused on purpose:
   "Programs, owners and players on our own backend").
   Several `program()`s in a map — a top-level `on.*` is a program of its own, and `trigscript/fog` adds one. Owners
   checked against the map's slots and forces, as the Python side's `owner_slots`. Per-player programs. The walk linked
   into every player's list with a once-a-tick guard, as eudplib's runner is, so an empty slot or a player who leaves
   does not stop the other players' programs (a program whose owner leaves stops, as the Python side's does) — both
   played, the leaver in a game of two.
8. **Texts as values** (was half of 2). Part 1 ✓: texts known when built, chosen while the game runs — "Texts known
   when built on our own backend". Part 2 ✓: texts made while the game runs — "Texts made while the game runs on our
   own backend". Part 3 ✓: JSX (`buildText`), a player's name and colour in a print, texts in arrays and records —
   "JSX, names and arrays of texts on our own backend".
   Text variables and arrays; compared, searched, measured, repeated, split and
   joined; templates and JSX made while the game runs; `name()` and `color()` in a print; `ui.lines`.
9. **Arrays that grow, and what stands on the heap** (was half of 3) ✓ — "Arrays that grow, and what stands on the
   heap, on our own backend". `push`, `pop`, a length set, `through`, `Map`
   and `Set`, a task's arrays, an array in a function that calls itself (the front end makes every one of those
   growing today, a fixed length too); closures over locals and reference classes (`held`, the pool of 1,024 cells);
   signals, which stand on both. (A task's arrays are step 11's, with the tasks.)
10. **Units** (was 5) ✓ — "Units on our own backend". Every unit value, unit loops, fields, flags, writes and verbs,
    picks, `select()` and the game command it sends (the events' rows are step 11's, `underMouse`'s step 12's); the
    queries scheduled (ideas 6, 7) still to come.
11. **Tasks, `async` and errors** (was 6; errors new). Part 1 ✓: `try`, `catch`, `finally`, `throw`, `uncaught`, a
    program's `errors`, the error classes — "Errors on our own backend". Part 2 ✓: `start`, `cancel`, `running`,
    `Promise.all`/`race`/`any`, `every`, `after`, a task's error awaited — "Tasks on our own backend". Part 3 ✓: the
    `on.*` handlers and the pass that finds what they are handed — "Unit events on our own backend".
12. **Input** (was 7; idea 13). Keys, clicks, the mouse, typed lines, sync channels, the `local.*` reads and the user's
    player id. The test harness types and presses through chatEvent's and MSQC's addresses (`GameSim`): it moves with
    them, and the map stops needing what MSQC takes (a location, the Valkyrie's entry, Player 12's units).
13. **The map's own triggers** (was 8) ✓ — "The map's own triggers on our own backend" (all 13 of the ledger's rows).
    The map's TRIG section and the script's `trigger()` records laid out as the game's own nodes in the payload, a copy
    a player, each player's run in turn before the programs, as eudplib's build runs them; `hyperTriggers()` records
    left out, the map's triggers running every frame as it is.
14. **The build in the editor** ✓ (new; "The build in the editor (2026-10-23)" below). A build step of the plugin's own for Save, Test Map and export; the CHK and the
    archive written in the plugin (mopaq bundled, or an addition to the plugin API); eudplib's fixes to the map
    (MTXM's null tiles, a desync by its source's account; UNIT flags; UNIx/UPGx/TECx defaults); the script's settings
    (stack depth, heap) passed; a refusal shown as a Problem while the script is typed, naming what it refuses; the
    changeover (below); Magenta and TrigScript in one map; the payload's size (triggers stacked as eudplib stacks
    its objects: done early, below; what is left is the routing, a trigger a place).
15. **The tools on maps of our own** ✓ (new; "The tools on maps of our own (2026-10-23)" below). The trigger map and the variable map from the layout, in the rows scm-sim
    reads — A1 to A5, Find an EUD Error, cost by line, the desync detector and `sim.program()` name lines with them;
    `build-fixture` moved onto the own build (the `trigger()` records, Home/Away/Pixel, PEOPLE, the settings);
    the allowlist's evidence traced again; the lowering bench's baseline anew; a built map tested end to end in CI.
16. **The gate before the Python goes** ✓ ("The gate before the Python goes (2026-10-23)" below). With it goes the second build every step is held against. Before:
    random whole programs (idea 17) built our way and run in the lifted game against the simulator; every probe and
    showpiece built our way and played again in Remastered; the simulator's model (`docs/ir.md`: the Python lowering's
    today) moved to the own backend.
17. **Deleted** ✓ ("The Python goes (2026-10-25)" below): `python/trigscript.py` (7,113 lines), its embedding
    (`embed-python.mts`, whose stdlib half stays as `embed-stdlib.mts`), the IR's hand-off to Python (`serializeIr`,
    `packTable`, `IR_VERSION`, the `graph` statement and the emitter's hybrid mode), the `requires` of plugin-eudplib,
    and the copy in four repositories that says a map is built by eudplib (this one, scm-js, plugin-eudplib; the
    registry's description follows the next release).

### Calls on our own backend (2026-10-19)

A map of our own refuses every call the front end did not reduce to one `return` (`emitBody`). What a call is in a
graph that holds the whole program:

- **Arguments into the callee's places.** A parameter is a variable of the function; its places are the dwords of the
  function's triggers that read it. A call writes each argument into every place of its parameter, as any write does —
  in one trigger for all of them, where eudplib's call sets each argument's cell and the body routes it again.
- **Back by a next pointer.** A function ends at a trigger of its own whose next pointer the call sets to the trigger
  after it, in the same trigger as the arguments, before it goes to the function's first. (eudplib's EUDFunc goes
  back the same way.)
- **The result through its places.** `return e` writes the function's result variable; the call copies it into its
  own (the IR's `Call.result`), whose places are where it is read. So the result variable's places are the actions of
  every call's copy: a return writes them all, and each call's copy reads its own. The more calls of a function, the
  more actions at its return — the rule that weighs places against reads applies as to any variable.
- **Calls in expressions** made statements first (the rewriter): `x = a + f(b)` is `f(b)` into its copy, then
  `x = a + copy`; a value to the left of a call that the function may write is first taken into a variable of the
  emitter's own, so the order is JavaScript's. A call in a later part of `&&` / `||` is not taken (it may not run).
- **Inlined calls** (a function called once, or one the front end cannot call): the body where the call is, `return`
  writing the call's result and going to its end.
- **Not yet:** a function that calls itself (its variables and where it goes back to, kept on a stack around the call:
  the eudplib side's `Saves`, for a later part), and calls inside the eudplib build's loops (still islands there).

Checked by the emitter's random programs with functions (a test of their own beside the random loops), and by
`probes/own-calls.ts`, built through eudplib and as a map of our own: the same lines at the same frames in the lifted
game, then played in Remastered.

**As built (2026-10-19, branch `calls`).** `compiler/backend/emit.ts`: `Scope.call` / `function` / `returned` (what
is taken), `Emitter.call` / `ret` / `functions` (the layout), the rewriter's calls (`Rewriter.call`, `before`, `each`,
and `&&` / `||` with a call in a later part as `if`s on a variable of the emitter's own); `emitBody` rewrites each
function's body once, the first time a call reaches it (`bodyOf`), and a function's number kept as a value is a plain
number there (`plainFns`: the dispatcher's call lays the function out). Calls in the eudplib build's loops are islands
as before.
- *The first measure was worse than eudplib's:* the frame of two hundred calls (`probes/own-calls.ts`, H) cost
  0.63 ms as a map of our own against 0.17 through eudplib. Places multiplied across calls: `pick`'s result had a place
  in every call's copy (14), each of those actions read the parameters (so `x` had 30 places), and the counter passed
  as `x` had as many again — a call wrote about 145 records. And a copy in a map of our own was a trigger a bit.
- *A called function's result in its cell alone* (`Emitter.results`): each call reads it from there, so a return
  writes one or two actions and a parameter has the places of the body only.
- *Copies routed in a map of our own* (`layout.ts`, `expandCopies`): a variable that is copied keeps its value in the
  number of the one action of a trigger of its own (Set Deaths, add), 72 bytes apart and overlapped as eudplib's
  EUDVariable is; a copy into a place sets the place to its constant, points that action at it and goes through, about
  50 ns a place against half a microsecond a copy. A multiple other than 1 is still filled a bit at a time.
- *A loop of reads broken once:* calls make one whenever what a function gives back reaches its own parameter
  (`pick(a, pick(b, c))`, `i = next(i)`); the eudplib build's loops copy every variable of such a loop, a map of our own
  copies the one whose writes are fewest (weighed by the loops around them) and looks at the rest again. Copies in
  `own-calls`: 21 → 2.
- *Numbers* (lifted game, Remastered's weights): the frame of two hundred calls 0.63 → 0.29 → **0.11 ms** (eudplib
  0.17); `own-loader`'s payload 636 → 484 KB (its copies routed).
- *Found on the way, both builds:* a loop's `a && b` test was split by `writtenIn`, which saw assignments and
  declarations only, so a part that a boolean set from a test or a call in the loop changed was tested once on the way
  in (`while (i < 10 && go) { i++; go = i < 5; }` ran ten turns); the split now uses everything the loop may write.
  *The eudplib build:* `y = a + bump()` read `a` after `bump()` changed it — the Python side read a variable where the
  arithmetic ran — so a value left of a call is copied first (`Lowering.nums`: binary operators, comparisons, min /
  max, fixed functions). `probes/own-calls.ts` C was WRONG through eudplib before.
- *Checked:* `tests/emitter.test.ts` — 3000 random programs with functions (calls as statements, in sums and
  comparisons, in a later part of `&&` / `||`, as arguments of calls, in loops' tests; inlined calls; returns from
  inside ifs and loops) run as written and as their graphs, every variable the same; about 430 of them laid out and run
  from the payload's bytes as the game walks triggers (`runOwn`: the routed cells and their overlap included); the
  loop split, which fails without the fix. `probes/own-calls.ts`: its nine lines the same at the same frames built
  both ways, every one ok; game-check: 327 accesses, none ending the game. Every game probe with the emitter on.
- *Not yet:* a function that calls itself (a stack of our own); calls inside the eudplib build's loops; the eudplib
  build's loops breaking a loop of reads once (to be measured there: its copies are routed reads already); a call in
  a `do` loop's test.
- **Played in Remastered (2026-10-19):** `trigscript-own-calls.scx` printed all ten lines, every one "ok", in the
  lifted game's groups (3, then 5, 7 and 10 lines about four frames apart: frames 2, 6, 10 and 14), no error, no
  stutter seen. The first map of ours with routed copies: Remastered runs the overlapped cell triggers as the lifted
  game does.

### Recursion on our own backend (2026-10-19)

The meaning is the Python side's (slice 8): a call that may come back into the function it is in (`Call.saves`, which
the front end makes a statement of its own) keeps that function's variables and where it goes back to around the
call, and takes them back after; past the depth the script's settings allow (1024 by default, counted in calls over
every function) the program says so in red — `TrigScript: stack overflow in f, line n - 1024 calls deep. The program
has stopped.` — and stops for good. What a map of our own does with it:

- **A stack of cell triggers.** The cells are the routed copies' (72 bytes apart, overlapped, one action that adds
  its number where its destination says and goes where its next pointer says). Keeping a frame is one trigger, a Set
  Deaths a variable, its destination a place of the stack's `sp` and its number a place of the variable; taking a
  cell back is a trigger that sets a scratch cell to 0, points the stack cell at it and back, and goes there (its own
  next pointer a place of `sp`), and the scratch cell then goes into every place of the variable. eudplib's build
  reads a cell back a bit at a time (`f_dwread_epd`, about 35 triggers).
- **Where a function goes back to**, for one that calls itself, is a variable whose places are the next pointer of
  the trigger it ends at and each store that keeps it; every call of the function sets them all to its own label (a
  `label` item, expanded once every place is known). The frame of a call keeps the calling function's, as the Python
  side's does — with two functions that call each other they differ.
- **A stack for each function.** One for them all gave `sp` a place at every call of every function that calls
  itself — 107 in the probe — and each call wrote them all twice; a stack of its own keeps a function's `sp` to its
  own calls. The depth that runs out is still one count for them all.
- **Only what is read again.** `saves` lists every variable of the function, on purpose; a map of our own keeps no
  more of it than some way on from the call reads before writing (`liveAfterCalls`, worked backwards over the
  function's statements: loops until nothing more comes in, `break`, `continue`, a `return` from its value and where
  it goes — an inlined call's goes on after the call). A call that may come back takes back what it keeps, its own
  parameters among them, so it writes only its result as far as the function is concerned. `fib` keeps two cells a
  call instead of three.

| `probes/own-recursion.ts`, frame 10 (`fib(18)`: 8361 calls; `down(1000)`) | ms |
| --- | ---: |
| One stack | 32.05 |
| A stack for each function | 17.78 |
| Only what is read again | 13.06 |
| Where it goes back to written by each call, not copied before each store | **11.64** |
| Through eudplib | 26.06 |

Going past the depth (frame 14, 1024 calls): 0.25 ms against eudplib's 0.51. Payload 1.87 MB (the stacks: 72 bytes a
cell, the depth times each function's largest frame).

Checked: the random programs with functions now with functions that call themselves (a depth given that goes down
each call, one or two calls of itself a statement each with the front end's `saves`, inside loops and ifs): 1500 in
the suite (644 with a stack) as written, as graphs and a fifth of them from the laid-out bytes; 14,000 once (`EMITTER_SEEDS`,
in pieces side by side; a program the evaluator runs past a hundred thousand statements is set aside — functions
calling themselves from inside each other's loops multiply into hundreds of millions of calls, which the interpreters of
the test would take minutes over; the test fails past a few in a hundred). They found
two mistakes of the liveness before it was right (an inlined call's `return` taken as leaving the function; a call
that may come back taken as writing its parameters). `probes/own-recursion.ts` (fib, two functions calling each
other, a loop around the call, parameters handed on crossed, a thousand deep, fib(18), past the depth): its lines the
same at the same frames built both ways, every one ok, the overflow line in red and nothing after it.

- **Played in Remastered (2026-10-19):** `trigscript-own-recursion.scx` printed all nine lines word for word, A–F
  "ok", in the lifted game's groups (3, 5, 7, 9 lines; game frames 2, 6, 10, 14 over 333 ms), the overflow line red
  and nothing after it; no stutter seen on the frame of about 9,400 calls. Remastered runs the stacks of cell triggers
  as the lifted game does.

Not yet: an array declared in a function that calls itself (its handle on the stack), units and texts kept on it.

### Texts with numbers in them, on our own backend (2026-10-19)

Step 2 of the way off eudplib. eudplib's build makes a number into text by dividing it by ten for each digit, a bit
at a time, and writes the text a byte at a time through a cursor (a read of the dword, then a write). The proposal
was a table of 1,000 three-digit cells; working it out, the table only saves the last step — a number still has to be
cut into groups of three, a division by 1,000 — and the harder part is where the digits go: a number's width changes
from print to print, so everything after it moves a byte, and the game writes whole dwords. What was built instead:

- **A template for each print**, laid out when the map is built: its text, and for each number a field of 12 bytes
  on a dword's start, the room before the number filled with 0x0D — a carriage return, which StarCraft draws as
  nothing; eudplib pads its strings with it, and its own prints carry it around every number (the lifted game's text
  lines through eudplib: `A: \r0\r\r\r, \r\r7…`). Nothing in a text ever moves. A byte from a value (a colour from JSX)
  is one byte of the template, 0x0D for a 0.
- **One routine writes a number into a field**, shared by every print: the field set to 0x0D; the number's size (a
  signed one's sign apart); how many digits, by comparisons with powers of ten (four at most); then for each digit
  from the first a trigger each for 8, 4, 2 and 1 times its power of ten, which takes that much from the size and
  adds it to the digit's byte when the size holds it. The '0's and the minus sign go in with the trigger the
  comparisons land on. About four triggers a digit.
- **A print** hands each number to the routine, copies its three dwords into the field (routed, as any copy), sets
  its bytes, and shows the template with Display Text. The template is a string of the map's: a placeholder three
  bytes longer, the template written in it from its first dword's start and the string's offset moved there
  (`scripts/build-own.mts`) — among the map's own strings, since 1.16.1's table names only the first 64 KB of them.
- **The values in JavaScript's order**, worked out before a later value's call (the rewriter).

| `probes/own-print.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| One text, one number (frame 6) | 0.001 ms | 0.013 ms |
| A hundred texts of two numbers (frame 13) | **0.133 ms** | 2.411 ms |

Checked: the random programs print now (words, one of them Korean, numbers signed and `u32`, bytes from values): about
9,600 texts in the suite compared byte for byte with what JavaScript makes of them (less the 0x0D), as graphs and from
the laid-out bytes, and in the programs with functions that call themselves. `probes/own-print.ts`: its twenty lines
the same at the same frames built both ways, once the 0x0D are taken out of both; game-check: 178 accesses, none ending
the game.

- **Played in Remastered (2026-10-19):** `trigscript-own-print.scx` printed every line word for word as the lifted
  game — the Korean too — with nothing drawn where the 0x0D are, in Remastered's graphics and, after F5, in Classic's.

Not yet: a fixed number printed (`3.25`), a player's name or colour, a text of the program's; `position: "center"`.

### Arrays on our own backend (2026-10-19)

Step 3 of the way off eudplib, its first half: arrays of a fixed length — of numbers and of booleans, windows on them
(a grid's rows), lists known when the map is built — in a map of our own. Growing arrays, the heap, are the second.

- **A region of cell triggers for each array**, laid out after the triggers as the stacks are: eudplib's EUDVArray's
  cells, 72 bytes apart and overlapped, each cell's number at +348. A window is its array from an offset.
- **A store is one action** — Set Deaths, its destination a place of the index (the first cell's EPD plus 18 a cell),
  its number a place of the value — under a condition that the index is inside the array, read from 0 up.
- **A read into a variable is a jump into the cell**: one trigger points the cell's action at the variable and its
  next pointer back, and goes to it — the three a place of the index — and the cell adds its number in. Straight into
  the variable when it has no other place; otherwise into a scratch cell copied into its places.
- **A read in a test is a condition**: the cell against a constant, read through the condition's player field, which
  is a place of the index — `if (!seen[n])` is one trigger. A signed comparison is the ranges of bits it holds for: one
  or two conditions, or two triggers either side of the sign. The index is tested inside first, in the same trigger or
  one before it, so a cell past the end is never read (the game stops at the first condition that fails); outside, a
  cell reads 0, as on the Python side.
- **What the value ranges know** (`compiler/ranges.ts`, as the Python side takes it): an index known to be inside is
  not tested, and a store then shares its trigger with the writes after it — `while (m < 2000) { big[m] = true; m +=
  n; }` is two triggers a turn: the loop's test, and one with the store, the add and the index's places. A read moved
  ahead of what decides whether it runs (a later part of `&&` or `||`, a value worked out once ahead of a loop) is
  tested still, since a range known from those parts does not hold there.
- **The index's own places**: the store's destination, the jump's fields and the condition's player field are places
  of the index variable itself, kept by each write of it. A variable whose places would pass a trigger's worth (64)
  is copied by the plan instead, and read where it is used; the fields then read a variable of the emitter's own
  written just before. That is for the few that need it: along a run of variables each set from the one before
  (values that functions give back, in the random programs with functions that call themselves), places multiplied
  into the thousands — copies into 4,600 places at a call's way back, the test of those programs taking 100 s.

Fixed on the way: `==` and `!=` compare the 32 bits as they are, signed or not — `x == 0` is one condition on the
variable's own cell, where it was two on a copy with the sign moved; a trigger that does nothing is dropped; a cell
read before a call that stores into its array reads what was there, as JavaScript does (`a[i] + f()` read `f`'s
store before); a part of a loop's test that reads a cell is tested every turn (it was tested once on the way in when
nothing else in it changed, and the loop ran on past it).

| `probes/own-arrays.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| Stores and reads at an index, a grid's rows (frame 2) | 0.010 ms | 1.085 ms |
| Past the ends; a sieve of booleans to 200 (frame 6) | 0.055 ms | 0.200 ms |
| A function reading an array; a sieve to 2000 (frame 14) | **0.581 ms** | 2.541 ms |
| Reads in order; cells in tests (frame 18) | 0.004 ms | 0.015 ms |

Frame 14 came to 1.665 ms first: every index went through a copy of its own, and a cell in a test was read into a
variable — four triggers a turn of the sieve's inner loop, eleven of the outer. 0.770 ms with the ranges, the index's
own places and the read straight in; 0.581 ms with the test as a condition: two triggers a turn of the inner loop,
three of the outer.

Checked: random programs with arrays of numbers and of booleans, stored at and read in values and tests, in loops,
functions and functions that call themselves — as written, as graphs and from the laid-out bytes, every other one with
the value ranges a run of it shows (about 4,500 indexes); `probes/own-arrays.ts`: its twelve lines the same at the
same frames built both ways, every one ok; game-check: 4,731 accesses, none ending the game; the calls, recursion,
print and own-loader probes still all ok, recursion's frame 11.53 ms (11.64 before). The suite: 1231 pass.

- **Played in Remastered (2026-10-19):** `trigscript-own-arrays.scx` printed all twelve lines word for word as the
  lifted game, in its groups four game frames apart, every one ok; the group of the two sieves came 150 ms after the
  one before (the others 150 to 183 ms), no stutter seen.

Not yet: arrays that grow (`push`, `pop`, a length set: the heap), arrays of texts, `u8` and `u16` arrays, a task's
arrays; numbers (step 4) — the probe's first store was `board[i] = i * i + 1`, refused.

### The way off eudplib, audited (2026-10-19)

Step 4 was found by accident: the arrays probe's `i * i + 1` was refused, and the probe was changed to fit. So the
list was checked against everything the Python side does, from four sides:

- **The probes.** Every program of the 93 probes given to the own emitter, then each of its statements and expressions
  alone, every refusal counted by what refused it.
- **One feature at a time.** About 230 scripts of a feature each, compiled and given to `emitBody`.
- **The code.** The IR, kind by kind, against `emit.ts` and `python/trigscript.py`; eudplib's own machinery (its
  injector, euddraft's driver and plugins, `fixmapdata`); the euddraft plugins the input uses.
- **Everything that reads a build.** The editor's build, the tools of Part A, the scripts, the tests, CI, scm-sim, and
  the other repositories that mention eudplib.

**What a map of our own takes today.** Numbers added, subtracted, multiplied and shifted by a constant, compared,
`min`, `max`, `abs`; booleans; arrays of a fixed length; calls and recursion; a print of known text and whole numbers to
the current player; sleeps; loops; and what the front end turns into those — classes, records, generators, labels,
sorting, callbacks, function values, `await` of a function, `until`. Twelve of the 93 probes build: the five own-backend
probes and seven measurement probes. No showpiece does.

**What the nine steps left out** — steps 5, 6, 7 and 14 to 16 now, and parts of 4, 8, 9 and 11:

- *The game itself.* The graph and the layout can hold three kinds of record. Every other action is refused — Create
  Unit (5,992 statements across the probes), Remove Unit, Set Resources, Play WAV (312), Center View, Talking Portrait,
  Transmission, Minimap Ping, the countdown, leaderboards, objectives — and every read of the game: ore, deaths, Bring,
  kills, a player's slot, race or leaving. Random numbers too. No step named any of it; units (old 5) covered only
  unit values.
- *The game's memory.* `stats()` tables, `memory.*`, `local.*`: what the fog library, the raycaster and Bad Apple
  write.
- *Locations.* `centerLocation`, the reserved ones, the scratch location an order goes through.
- *Fixed point past `+` and `-`.* `fmul` (23 statements), `fdiv` (81), `sqrt`, `sin`, `cos`: old step 4 named only
  whole numbers.
- *Errors.* `try`, `throw`, `uncaught`.
- *Programs and players.* 27 of the 93 probes have more than one program, and `trigscript/fog` adds one to any script
  that imports it; `build-own` takes one. The start-up links the owner's list only (`layout.ts`): an empty owner slot
  never starts the program, and an owner who leaves may stop it. eudplib links a runner into every player's list.
- *The build and the tools.* No build step in the editor (`build-own` is a script that imports the editor's code from
  a checkout, and the plugin API cannot write the archive); no sounds in the archive; none of eudplib's fixes to the
  map; Magenta and TrigScript cannot share a map (two payloads at one address, two links of the lists); A1 to A5,
  Find an EUD Error and the test harness read the variable and trigger maps only the Python build writes; no built map
  is tested in CI; and once the Python is deleted, nothing is left to build the second way and compare against.
  (Step 14 made the build step, on the scenario's bytes alone — the editor writes the archive — with eudplib's fixes,
  the sounds from the apply, and a map with Magenta's triggers sent through eudplib; the tools and CI are step 15.)

**Wrong without a word — made refusals with this audit.** `print(…, { to })` was shown to the program's owner
whoever it was for (`Scope` never read `to`; the Python side sets each player of the group current in turn): a text
for anyone else is refused now (`tests/emitter.test.ts`). `trigger()` records were dropped by `build-own`, which
clears the map's triggers: refused now.

**Why the arithmetic stayed hidden.** Most refusals read `a assign it does not lower (no reason given), line N`:
`Scope.test()` drops the reasons `bool()` gives, `lowers()` and `withCells()` give none, and `why ||=` keeps an
earlier reason that is not the one. `a * b`, `a / 4`, `random(6)` and `minerals(P1)` were all refused in the same
words. Step 14 asks for a refusal that names what it refuses; the ledger (below) asks for it to be right. Since the
ledger, a refusal names the first part of the statement that the emitter never takes (`unlowered` in `emit.ts`) and
its line — "a product of two values, line 51", "the action Set Resources, line 10", "a write of unit.sight, line 550",
"a unit's hp" — and falls back on the checks' own reason, now kept statement by statement.

**Smaller things**, to fix inside the step that meets them:
- A boolean `?:` is refused, with constants on both sides too (`Rewriter.cond` has no case for it).
- A call in a `do` loop's test is refused.
- `emitBody` does not try a crowded branch again with copies, as `emitLoop` does.
- "An array read at the loop's counter", a rule for eudplib's loops, refuses code of our own too.
- `build-own` passes no stack depth, so the refusal that says to lower it cannot be followed.
- Arrays and stacks past 65,536 cells.

**Which showpiece waits on which step.** Tetris: 4 (random), 5 (Remove Unit), 11, 12. Snake: the same and 8 (JSX
made in the game). The raycaster: 4 (fixed point, `sin`, `cos`), 5 (`centerLocation`), 6, 7 (the fog's program), 12.
Bad Apple: 5, 6, 7, as the fog library. The bullets: 5 (a death count read), 9. The cutscene: 5, 8, 9, 10, 11, 12.

**Decisions it asks for:**
- *The changeover.* Build our own way wherever the emitter takes the whole script, and through eudplib elsewhere,
  saying which in Output — from step 14 on; or switch nothing until step 13. The first gives map makers the speed early
  and needs a script's refusals shown while it is typed, so that a map does not change builds without anyone seeing.
- *Protection.* eudplib scrambles the locations, shuffles its payload and adds an ISOM section of negative length;
  ours does none of it. Keep none of it, or some?
- *Magenta.* It keeps plugin-eudplib alive. Until it builds on the own layout, a map with both could have TrigScript's
  program built into Magenta's eudplib build, or refuse the pair.

**The ledger, so the list stays whole.** Built before step 4: see the next section.

### The ledger (2026-10-19)

`ledger/` holds a script for each feature of the language and the library — 849 of them, in folders by area — whose
first line says which step of the way off eudplib makes it a map of our own's, and whether a map of our own takes it
today, in the words of its refusal:

    // ledger: step 4, refused: a product of two values
    // ledger: step 1, takes

`tests/ledger.test.ts` compiles each one as the editor does and gives it to `emitOwn` (`compiler/backend/own.ts`, the
checks `build-own` makes, now shared); it fails when a first line no longer says what happens, and when a kind of the IR
(129, less six that never survive the front end), a name a script has from the library, a member of `on`, `ui`,
`memory`, `local`, a unit, a set of units or a task, or an export of a module of the standard library (340 names in
all) is in no script. When a step lands, `npx tsx scripts/ledger.mts --write` writes the first lines anew and the diff
is the step's account; `npx tsx scripts/ledger.mts` prints the table, `--check <files>` looks at a few, `--missing`
lists what no script reaches. A step is done when its scripts say so.

| Step | Taken today |
| --- | ---: |
| 0 The start | 158 of 158 |
| 1 Calls and recursion | 33 of 33 |
| 2 Texts with numbers | 6 of 6 |
| 3 Arrays of a fixed length | 54 of 54 |
| 4 Numbers | 59 of 59 |
| 5 The game's conditions and actions | 197 of 198 |
| 6 The game's memory | 50 of 50 |
| 7 Programs, owners and players | 27 of 28 |
| 8 Texts as values | 48 of 48 |
| 9 Arrays that grow, the heap | 27 of 27 |
| 10 Units | 99 of 99 |
| 11 Tasks, `async` and errors | 50 of 50 |
| 12 Input | 0 of 26 |
| 13 The map's own triggers | 0 of 13 |

(Step 5 has 195 rows since two of step 6's — `memory()` and `setMemory()` at an address known when built — came with
its part 1.) Every step called done is: a `?:` of two booleans (step 0), the last, is taken since step 5's part 1 — the
side its test picks worked out under an `if` (`Rewriter.cond`). (A cell read at a shifted index, `xs[a >> 1]`, the other
one, is taken since step 4's part 4.) Every script a map of our own takes was also run
from its laid-out bytes against the simulator — the numbers, arrays, texts and language scripts, and about forty edge
cases besides (signs of `>>`, `u32` printed and compared, wrap-around, reads past the ends, negative indexes): all
printed the same. The README's reference to the language predates TrigScript 4 (it says `try` and `async` are missing):
the ledger is the list it can be written again from at 4.0.

**Found while writing it**, in the front end — both builds — unless said:

*Fixed with the ledger:*
- A field or flag read straight off a pick was worked out when the script was built, as `undefined`:
  `` print(`${first(…)?.hp}`) `` printed "undefined", `if (first(…)?.cloaked)` was nothing at all, and
  `n = first(…)?.hp ?? 5` was `n = 5`. Now a read of the game's, as `u.hp` is (`tests/units.test.ts`); a `??` after
  it is a compile error, as after `u?.hp` (below).
- The action `order(…)` did not compile inside a program: `on.order`'s name was taken for it, and its arguments were
  never worked out (`tests/events.test.ts`).
- `music.loop(song)` never compiled — the loop showed no wait of its own (`tests/music.test.ts`).
- A map of our own refused a print to the owner named by its slot (`{ to: P1 }` in P1's program), and took a program
  owned by P9 to P12, whose triggers the game does not run — refused now (to be confirmed in the game).

*Fixed after it (both builds):*
- A function that keeps a state — one changing a variable declared outside it, a closure's, or a field of `this`
  outside a constructor, itself or through another function of the script's — was worked out when the script was
  built, once where its call was written: `` const next = counter(); while (…) print(`${next()}`) `` printed
  1, 1, 1 for 1, 2, 3 (`hoist.ts` `keepsState`). Now a call of it is the program's: a closure made in the program runs
  in the game (`ledger/language/closure-keeps-a-count.ts`), and one made when the script was built, a method of an
  instance made then, or a function writing a `let` or a record of the script's is refused, as the write written in
  the program is (`tests/script-functions.test.ts`). A cache filled by a method (`films.set(…)`) is no assignment, and
  a function handed to `forEach` writing its own function's variables is that function's business: both are still
  worked out when built. Three calls written one after the other used to come out right; they are refused now too.
  Not caught: a state changed only through a method (`log.push(…)`, `counts.set(…)` on something of the script's) — a
  cache does the same, and the two cannot be told apart from the code.
- `order(…, orders.Move)` made an Order action of modifier 6 (orders.dat's number), where the action knows move,
  patrol and attack (0, 1, 2). orders.Move, orders.Patrol and orders.AttackMove are now those three, and any other of
  `orders.*` a type error — `orders.Die` and `orders.Stop`, 0 and 1, were taken for move and patrol
  (`tests/events.test.ts`). A raw number is a second signature, the action's own.

*Open:*
- The developer experience round (built 2026-12-29, the section of that name). Nothing of it was played in Remastered, and the editor's marks were not looked at in a browser. What is left is silent,
  or refused with what to write. The scripts quoted were run again on 2026-12-31, nearly all of them, in JavaScript, in the simulator and on the built map.
  *Silently wrong, known and left by the round of 2027-01-01* (the section *Scripts that were silently wrong*). The built map does what the simulator does in all of them, and 4.9.0 does the same.
  - *A `start()` in a choice starts both*: `const t = n > 2 ? start(a()) : start(b());`, also as `t = …`. An `if` with a `start()` on each side is right.
  - *A list made by `map()` from a list that shares rows with a third*: `const H = B.map((u) => ({ cfg: u }))`, then `H.map((h) => ({ c: h.cfg }))`, with a row of `B` changed.
  - *Two rows that are given one record* (`foes[1].pos = foes[0].pos`), and the change goes through a row that a helper picked in a loop.
  - *A record given to another instance by a method*: `boss.take(mobs[0].stat)` with `take(s) { this.stat = s; }`, then `mobs[0].stat.str = 1`, and a getter of `boss` that reads `this.stat`.
  - *A task beside another in `Promise.all()` moves the rows*: `await Promise.all([burn(foes[1]), drop()])`, records and instances alike.
  - *A `Map` from outside, changed by a helper that names it itself*, under a test: done once, when the map is built. A cache is written the same way.
  - *`Math.floor()` of a whole division below zero*: `Math.floor(n * 70 / 100)` with `n` at -15 gives -10, and -11 in JavaScript.
  - *A loop that never ends in a function called inside an expression* is not looked at, and freezes the game: `print(`${f(k)}`)`.
  - *`CurrentPlayer` as a place in `slice()`, `splice()` and `fill()`*, and in `A[b ? CurrentPlayer : P1]`, is 13, with no mark.
  *Silently not JavaScript's, older, all as on 4.8.0:*
  - *A list behind a function in an object that a call gave*: `const mk = (l: number[][]) => ({ get: () => l })`, and `const c = mk(P).get(); c[0][0] += 5` is refused where `P` is read after it. So is `mk(P).get()[0][0] += 5`, and `bump(mk(P).get()[0])` is right.
  - *Copies of records.* A record put into a row, `rows.push({ pos })`, `[{ pos }, …]` and `out.push({ id: f.id, pos: f.pos })`, or into an instance that goes into a list (`us.push(new U(pos))`), is a copy, where TypeScript
    shares it. (Given to a field, `t.cur = pos`, it is refused where that shows.) A list or a pair in its place is refused. `let l = v` between two names of one row, given again later, does not see the row changed as `q[k].hp`. In
    random scripts with long chains of names, about one in a hundred that build says something else than JavaScript, nearly always where a record inside a row (`f.pos`) was given anew or rows changed
    places under several names.
  - *The order of tasks.* A started task begins when the program next waits, and JavaScript's at once: what it reads before its first wait can be changed by then.
  - *A missing value nobody asks about* is 0, false or "" (`x < 1`, `x === 0`, and once it went through a Map or a list). To know it everywhere every number would carry a second one.
  - *Rounding.* A product of fixed numbers past 32,767 wraps, with no mark where the numbers are known. A rate such as `fixed(1) / 3` gets no mark either.
  - *A list of players the program changes itself*, whose cells it gives each other (`order[i] = order[i + 1]`), still says no for Player 1. The line is marked, but not where two entries are exchanged by way of a variable.
  - *`CurrentPlayer` in a `trigger()`* compared by way of a field of an instance (`CFG.host === this.p`) is still answered no for everybody. In a program it is right.
  - *A number worked out from nobody.* In a program of another player than Player 1, `(ORDER[i] + 1) as Player` past the end of `ORDER` can be equal to him, where JavaScript has NaN.
  *Refused, and could be built:* `[...foes, x]` and `foes.concat(more)` into a `const`; `const ys = xs`; a second name for a record in a `let` that is given another later, where a field changes; a
  list that already stands given another list's `filter()`; a function that gives a record or null other than by `return rows.find(…)`; a function that gives one of two rows,
  `(l) => (l[0].hp > l[1].hp ? l[0] : l[1])` or `l.find(…) ?? l[0]`; `heal(c ? foes[0] : foes[1])` without a name for it first, and `heal(foes.find(…) ?? foes[0])`; `let l = pick()` where the function
  may give none and `l` is given another later; a list of records inside a record that the program changes, `const st = { gold: 0, foes: [{ … }] }` or `{ gold: 0, foes }` (the message says to give the
  list a name of its own); in an argument the function changes: a choice of two records written out, a list whose records have texts in a list (`tags: ["a"]`) changed under an `if`, a list of numbers
  or a grid; a record as a parameter's default, `(m = { hp: 4 }) => …`, that the function changes in a loop; `{ n: q.length, ...q.pop()! }`; `R | null` as a class field; `[await f(), await g()]` of
  records; `while ((c = q.shift()))`; `on ||= x` and `n ||= 3`; a variable that is a number or a text; `T[mode].hp` of a record `T` whose fields are records; `(number | undefined)[]`; a Map or a Record of texts; `find()` on a
  list of texts; `map()` to texts that may be missing; `reduce()` to a new record; `map()` and `filter()` in a loop's condition; `[...ms.map(…), "x"]`; `ns.map(String)`; a function whose returns give
  different lists; a filtered list and the list it came from, both used and one of them changed after rows moved; `indexOf(v, from)`; `foes.indexOf(record)`; `pop()` of a record with an array in it; `filter()` of a grid that nothing changes, where the test asks a variable (`grid.filter((r) => r[0] > k)`);
  `COST[item]` with `item: string`; a `start` inside a task of several slots; a condition list gone through by a variable. `sync()` in a block that begins with a call of a function, `xs.pop()` or a
  `print()` of a made text: `input.ts` tells a list of statements by its first one and does not know these three.
  *Refused, and right on 4.8.0, some by luck:* a program's list whose records a function changes is the program's as soon as a change hangs on the game, and then `const [a, ...rest] = ms`,
  `const l = ms` as a second name and `add[m.name]` with a name that may be any text are refused, as they are for any list of the program's. A copy of a list made outside, changed in the program while
  the list itself is read elsewhere (`const l = FOES.filter(…); heal(l[0], 1); print(FOES[0].hp)`), a second name for it, and a copy written in the argument. A register of players asked with
  `CurrentPlayer`, for one owner too. A filtered list changed after the rows of the first one moved, also where the first is not read again. `if (f !== me)` between two records. And, from the last
  check:
  - *`HARD && up(ts[0])` with a known `HARD`*, where `up()` looks something up by a text (`ADD[t.name]`), or changes a record made outside (`HARD && heal(HERO)`). `if (HARD) up(…)` is right. `straight()`
    and `inTurn` could take `known && call` and `known || call` as an `if` with a known test.
  - *`const l = [a, b]` of records a function made*, then `l[0].hp--` and `b.hp` read: the check goes by type, so a change of any record in `l` counts as one of `b`. Where the place is a known number
    it could be compared.
  - *A function that changes something made outside, called more than once*, where it also prints or does something else in the game, and a method of a class that does it (`go() { heal(T.a); }`), called once too. A function that does
    nothing else may be called as often as one likes outside a loop and a test of the game (`give("a", 2); give("b", 3)`), and a known early `return`, `switch` or `? :` is no hindrance. The message says to make the thing
    inside the program, which a `Map` of records or with texts for keys cannot be: it could say to use a list and `find()`.
  - *A method of an object made outside, given a row of the program's list* (`kit.up(ms[0])`), once a copy of the list is changed (`const cp = ms.map((m) => ({ ...m })); cp[1].hp++`): the change of
    the copy counts as one of the list. And the message says to make `kit` inside the program, which is refused for a record with a function in it. A class or a function of its own works.
  - *A list made by `map()` in the argument of a function, behind `&&`*: `k > 1 && front([2, 5].map((v) => ({ hp: v }))) > 1` is `v is not a variable of the program`. With a name for the list first it
    is right.
  - *`each([a, b], (f) => { heal(f, 3); })` where `each()` also prints*, under an `if`, inside a function that is called twice, with a test of the game in the handler, or a handler that names `a` itself: `An argument must be known
    when the script is built`, with nothing about the `print()`. Called as a line of the program it is right.
  - *Rows that are lists or pairs* (the owner's decision, in the round's section), where the compiler cannot be sure: `grid.filter(…)` in a helper of one line, with the rows changed after it, also where that was worked out at
    build; a name for a row, or `c.at` of a record, used after a `pop()`, after a move under an `if`, or after `P[i] = …` at a place it does not know, though the row stayed; `[a, b] = [P[0], P[1]]` in a `const` and then a
    `pop()`; `{ n: 1, at: P[0].at }`, where the `at` of something else is changed and read.
  - *A copy `{ ...f }` whose pair or list is asked for after the one in `f` was changed*, also in a helper (`clone(f)`) and where the change comes before the copy in a loop. A few of them were right by the way they were built. Fields go by name here too.
  *Refused, with a message that does not help:* `const c = clone(a)` or `const c = make()`, and `c.hp--` in the program ("Declare it with let", which works, but not for `let w = clone(BASE)` with
  `BASE` made outside: "This call gave no record"; `let w = { ...BASE }` is right). `const st = { pos: fs[0].pos }` and then `fs.pop()`, which moves no other row. `hurt(st.foes)` as a statement where
  `hurt()` gives a number and `st` is known: "This statement produces number 2". `last(ms);` on its own, with nothing done to what it gives, as on 4.8.0.
  `const { at } = p; at[0] = 5` of a record written out ("This object is computed when the script is built"; `p.at[0] = 5` is right).
  *Limits:* 1,023 instances kept by reference, made in a function that is called with no wait between: the map and the simulator say so and new ones do nothing. A long loop of texts that never waits can
  use up the 16,384 cells, which the map says on the screen.
  *Size:* a loop over all units or over Men, and `randomUnit()` at many places, are 8 to 17% larger than before, and a small script that touches a unit's fields can be twice its size (0.04 MB for 0.02), for the walk to the
  turret. An async handler still has its code once for each of its `max` tasks: one body for all wants their variables in arrays, days. Programs are laid out twice.
  *Outside this repository:* scm-js's branch `trigscript-dx-guides` has `cli/src/lsp.ts` ask `language.refusal()` after a pause, and waits for the pin. Its language guide says of rows, `slice()` and a name after `pop()` what is no longer so.
  *For whoever changes this next:* a change in `outline.ts` wants a few hundred random programs with the sharing forced; `stdlib/timers.ts` has to keep its line numbers.
- Step 2 of the powers round, combat (built 2026-12-28, *Step 2 of the powers round: combat*; the faults of 4.8.0 that stood
  here are closed there and in *The developer experience round*). *Played in Remastered 2026-12-29:* the probe map that section lists. *Not played there:* the healing program above the listener,
  `on.killed()` or `on.created()` without `on.attacked()`, two computers and the replay. *Not run anywhere:* Bunkers and
  transports, attackers owned by Players 9 to 12 (8 is Player 9 and "nobody"), a player leaving, saved games, `defineWeapon()` with a
  mod's data set in a game (compile tests only).
  *Where Player 1 gets 4.8.0's "no" though he is the one:* a number that may be nobody's and has nothing beside it that says so is compared with 13 alone in a run for him
  (`nobody.ts`), and the line gets a hint, "false for Player 1", with what to write. Whether he is there now goes along through rows, `pop()`, `shift()`, `at()`, `find()` and `let q: R | null`. Left are a field
  that is not optional given a look-up (`{ who: queue[0] }`), `let [a, b] = [queue[0], queue[1]]`, two places of a list exchanged through a variable, a `let` or a field that is tested and then handed on
  (`if (boss.target !== undefined) chase(boss.target)`), `x!` handed on, the keys of a `Map<Player, …>` gone through, and a count of deaths read as a player. A field or a `let` could be given
  `there ? value : 255` where it is handed on: a day, and the bytes of such calls change.
  *`on.attacked()`:* a `trigger()` that gives units their points back every frame hides every hit, since triggers run before the
  pass (said in the hover; `modifyHitPoints()` in a program hides none). To hear them the pass would have to be the first trigger of
  the list, which the own build's start trigger is not: a day, and a new place for the map's own triggers. A hit whose attacker is
  gone when it lands (a Scourge, a missile in the air, a storm of a dead High Templar) leaves no player and is not heard; the kill is its owner's all the same. A unit given back as much as it
  lost within the frame, or more, was not hit as far as the pass sees, and regeneration can make an amount a point low.
  *Whose kill it was* is read from the game's own counts by type. Two units of one type dead in one frame can have their killers the wrong way round. A count that rises with no unit handed on (Spawn Broodlings) can be taken
  for a later death. The kills of Broodlings are not heard so, and types past 227, and those whose counts the map writes, go by the last to hit. `kill({ by })` does not raise the kill score, and the simulator's `kills()` does not
  see a `setMemory()` on the table.
  *`on.attacked()`, small:* a hit in the very frame a unit comes onto the map is not heard; half-point hits on a unit that regenerates are partly
  missed (1 of 659 in a bombardment of Protoss units); a hallucination attacking a burning building gives events of 1 point though it
  does no damage; a hit on a burning building can come out up to a point high; an attack that finishes a building with 20/256 of a point or less left is taken
  for burning (the kill is still credited); a handler that is not async and takes `by` is eight copies, as `on.killed()`'s is. `max` of an async one is one number for all until the handler prints to `by`, and one for each
  player from then on (the hover says so).
  *Left of 4.8.0's faults:* a unit with less than one point left that `killUnit()` or
  `removeUnit()` takes away is heard by `on.killed()` as the kill of whoever hit it last (the test is of whole points because a Medic heals a unit that is
  dying). The events of one frame come in the order of the game's list, which is not the order things happened in once a place in the unit table is used
  again (said in the hover of `on.attacked()`). `u.give()` of a unit that is first in its old or its new owner's
  list writes the head of that list (`0x6283f8 + 4 × player`), which the dump of Remastered says is kept beside the game. Played 2027-01-01 (`probes/dx-play.tsx`, stop 8): a player's newest unit given away, and `killUnit()` and the
  counts are right for both players after it. Why is not known. `u.give()` of a loaded transport leaves what is inside with the old owner, where the game's own Give Units hands it on, and a Carrier's interceptors and an add-on too.
  *Found when the guides were checked against 4.9 (2027-01-01), none of them new in 4.9 as far as known:*
  - *Wrong without a word:* a change of `amount` in `on.attacked()` does nothing.
  - *The simulator:* the timers of a unit (`ensnare`, `stim` …) do not count down. An async handler that is skipped because all its tasks wait leaves no line.
  - *Refused, though right:* changing `st.boss.hp` of `{ boss: foes[1] }` when `foes` is a `const` that nothing else changes (the README promises it). A function declared inside the program that gives `number | undefined`. `filter()` after the list was moved, when nothing moves after it.
  - *The message does not say what to write:* a second name for a list (`const b = a`), `flat()`, `find()` and the like on a list of texts, `delete`, `stats(p)` with a player in a variable, `select(P1, squad)` with a list in a variable, a function that gives a record or `null` through a variable, `print()` in a `trigger()`, `+s`, `u === boss` of a dead unit, and "playWav's wAV".
  *`sim.selectUnits()` in the lifted game* writes the slots and not the marks the game puts on a unit the player clicks, so a unit that dies stays in them, where the simulator lets go of it.
  *`select()` while the player has other units selected by hand, what is left* (the mend is at *The player's own units keep their places* under 4.10). In the frame between the chosen units' way into the slots and the player's own coming back, the old fault
  is there for a unit that goes without notice: Irradiate or burning down that kills in that very frame, Mind Control, an order to merge into an Archon that arrives then. With its place below the number chosen the game takes out another unit, which the next
  frame puts right; with a place past it, it breaks. A unit that changes its type breaks Remastered there too, past the number chosen (its code for the new mark, `img+0x1bea60`, run from the dump, reads the empty slot): what is foreseen waits, and a Larva, a Hydralisk or a Mutalisk whose
  order to morph arrives in that frame is not. So does a click with Shift on one of his own (`img+0x416e10`, run from the dump). The panel waits for the left button to go up, so it takes a click that begins and ends within the frame. Such a click on the very units that were chosen is not seen: they have
  marks then at places that are not theirs, and the end of one can take another out or break the game, until the player's click after it and past that. The same goes for a group called up by its key in that frame. With more than twelve units marked after a click in that frame, one that has no room in the slots must not
  die in the frame of the next click, and with twelve of his own and twelve others clicked not at all. No map can close any of it, since the marks go only through the game's own code for a selection, and the panel needs one drawing with the chosen units in the slots.
  Not built, and it would be larger: to keep the chosen units in the slots after the player's own, always. That makes an unseen click harmless. A script that chooses one unit after another would fill the twelve slots, and a click with Shift would add to all of them.
  For the user to decide, each way one of two cases loses: a click on all of his units that are left, in the same order, in the very frame another of them goes, is taken for the game's doing, and the chosen units stay. The game leaves the same slots and the same copy in both.
  Small: when the game lets go of a unit by itself that is there and not stopped (a Drone of a group that becomes a building), or adds one (the second Zergling of an egg that was selected), that counts as a click and ends the `select()`. A unit of another player's that was chosen gets the game's mark when vision or an alliance changes in that one
  frame (`img+0x1b2020`, run from the dump), which is a wrong selection for a moment and no crash. The circles and bars stay on the player's own units. With one unit selected by hand, a click on that one while the panel waits is not seen, and the `select()` goes on. A click with Shift adds to what the player had by hand (Remastered's
  own code, run from the dump). Not played in Remastered: three tanks that siege while the script chooses another unit again and again.
  *A right click after a `select()` does nothing while the player has nothing of his own selected by hand* (found in the play of 2027-01-02 09.12.10, as old as `select()`). The game's code for a right click (`0x4564E0`) first asks who owns the first unit of
  `0x59724C`, the list of what the player's own clicks last sent. A unit that dies leaves that list (`0x4BF8C0`). With it empty, or a unit of another player's first in it, no order is sent and no marker drawn, whatever the panel and the orders (`0x6284E8`) hold. So it is at the start of a game, before
  any click, and when a hero the player had clicked has died and the script selects the next one. A button and then a click on the ground (`0x46F5B0`) does not ask the list and sends its order. Both were run in the lifted 1.16.1 game (`probes/game-select-clicks.tsx`); in Remastered only the right click was seen, in round 6 of `probes/select-places-play.tsx`.
  Remastered keeps a write to the list beside the game, and it reads 0. The other ways in were read and not tried: a player's click or control group; and the game's own removal of a marked unit from the selection (`0x4C3B40`), which sends the rest, but needs a unit with a mark, and a map gets
  one only on another player's unit, with a change of vision, and has to have that unit go into the fog then. Not built, for the user to decide: that the map sends the right click itself. It would need the unit under the pointer, the edge of the console and the minimap, and it would draw no marker.
  *`select()`, small:* a click on the unit the player himself had clicked last, after a `select()` of another, sends nothing, since the game compares with what it sent last (`0x59724C`). Remastered's own code, run from the dump, does the same, and a map can
  neither read nor write that place there. In a map that reads input the message of the button's release puts the orders right. In one that reads none they stay with the unit `select()` chose, while the panel shows the clicked one, until the
  player selects something else. In the lifted 1.16.1 game `local.selected` and `local.selectionCount` are a frame late when the triggers run between a click and the drawing of the screen; Remastered makes the panel's copy in the click itself.
  The copies of a game that `test-game.mts` runs for a test of several players have the slots as 1.16.1 has them, and no screen, so that the panel's flag stays set and the chosen units are shown again each frame; the test in `probes/game-local-players.ts` does both by hand.
  *The input's state has all three mouse buttons in it* in every map that reads any input (`ownInputPlan`), also where the script asks for no click. So each click is two messages, one as the button goes down and one a frame after it goes up, each with a Select behind it. Left
  out where no script reads a click, they would save that, and three bits for keys. It changes the bytes of every map with input but those that read clicks.
  *`once()` in a handler with `by`* is still each player's, with the hint, in a loop over unit types, in a function that counts for itself (`function award() { total += 1; if (once(total >= 10)) … }`) and of a variable that the
  program's own loop sets under a `once()`. Of what a unit's hit points, shields, type and owner say it is one for all, whatever wrote them: that is meant (a boss's phase comes once), and nothing says it at the line. Everything else
  read of the game is each player's own.
  *`do { n++; } while (who === CurrentPlayer)`* with `who` never changed in the loop is refused, where 4.8.0 took it for "no" and
  went through once: it may be true now, and would then freeze the game.
  *`sim.faults`* no longer tells of a read past a list's end in a program one of whose players is Player 1, once the player read there is compared with `CurrentPlayer`
  (`const p = queue.shift()!; if (p === CurrentPlayer) …`). What the map does is the same. `orNobody` reads the cell only behind `index < length`; the simulator could record the fault on the other side of that question (two hours).
  *The simulator:* `stats()` of what the host does not give (cooldown, minimum range, factor, upgrade, sight, size, supply), the countdown, the scores, the opponents and the most and least of something read 0 or false, and say so. A unit a program kills keeps its
  numbers for 8 frames there and for 13 to 27 in the game. After deaths a loop can meet the units in another order than the game's. `sim.program()` does not show a field that is one unit, nor what a started or an async function
  declares.
  *The tools:* `ownWalk` does not know the conditions 2, 3 and 4 and the actions 12, 26 and 44; `scripts/test-game.mts` gives the units placed on the map 1 hit point in the simulator.
  *A two-player test* stops at "blocks of digest do not fit" when the map and its payload come to about 4 MB or more: `SLOT` in scm-sim's
  `src/exact/copies.ts`, 64 KB a copy, is to be 1 MB. *The ledger's test* needs about 900 scripts at 0.8 s each in one worker against a limit
  of 600 s: to be split as the random scripts are.
- Step 1 of the powers round, parts 1 and 2 (2026-12-27). *Still known at build:* the player and the location of a
  condition (`bring`, `countUnits`, `minerals(p)`), of `keyPressed(p)`, `isHuman(p)`, `stats(p)`, `underMouse(p)`,
  `u.give(p)`, `u.order(…, l)`, `print`'s `to` and an event's filter; a filter's `type`; `const mine = unitsOf(p)` and a
  filter kept in a variable. *createUnit()* of more than one gives nothing to keep, and its unit does not come out of a
  function kept in a record or a namespace (`Spawner.one(P1)`), an async function, or a default parameter: each says so.
- Step 1 of the powers round, part 3 (2026-12-27). *Columns not taken:* functions (`ITEMS[i].run()`), tuples
  (`[string, number][]`), lists of texts or records, a record some rows have not, texts with `name()` or `color()`.
  *Rows:* two compared (`it === ITEMS[0]`), one of two (`c ? ITEMS[a] : ITEMS[b]`), given by a getter, or `undefined` at
  first (`let best: Item | undefined`). `bag.push(ITEMS[i])` asks for a spread. *A program's own table* with an optional
  text or lists of different lengths is refused. *undefined and null* in a column are one thing. *A fixed number in a text
  that is kept* (`const s = `${rate}``) and *an empty list of records with a text that nothing uses* are refused by our
  build, as they were.
- Step 15's leftovers (2026-10-23). *Two bench lines slower* than the Python side's: REF_FIELD_WRITE 43 → 51 ns,
  DIV_CONST_R 261 → 293. *The allowlist* is not made anew from own-build traces (`scripts/allowlist.mts`); the
  probes' traces say nothing outside it is touched, which is what the list is for. *`game-check`'s line checks*
  hold only a line that says in brackets what it expects ("A: 7 30 (expect 7 30)", the lifted game's rule): the own
  probes say "ok" instead, so "0 as expected" — their answer sheets are what holds them.
  *A probe through eudplib* (`EUDPLIB=1`) still needs the plugin-eudplib checkout and the Python: step 16's gate is
  the last use of it.
- Step 14's leftovers (2026-10-23). *Magenta.* A map with Magenta's member goes through eudplib with TrigScript's
  programs in its build. Decided 2026-10-23: Magenta's build rows go on our backend too — a slice of its own after
  step 17 (*Magenta on our backend*, under *Open decisions*). *Protection.* Decided 2026-10-23: none. The own build
  scrambles nothing (eudplib's MRGN, shuffle and fake ISOM), and will not. *The fixes' lines.*
  "227 rows of UNIx at the defaults with settings left in: zeroed" is true of nearly every map StarEdit wrote (it
  fills the defaults in); the line could be quieter. *A refusal found at build only.* The apply's compile answers for
  the map as it was; a map whose players change after the apply (a slot made a computer, say) is built with the
  manifest's answer until the next apply — the step then throws and Save goes on without the programs, saying so.
  *The step's purpose.* `document.export` from a plugin builds too (the host runs the steps); nothing says which plugin
  asked. *Sounds.* A clip the apply wrote as a member is in the archive; a build after `withSounds` refused one is not
  reached (the apply throws first).
- Taken by the bug pass of 2026-10-23 (*The Open list's bug pass*, below): `new P(4).x`; `disabled()` and `preserve()`
  in a program; the false errors (`n++` as an index, a comparison as a boolean argument, a `switch` on a known text, an
  arrow's `this` in a method, `first(…)?.order(…)`, `u?.hp ?? 0`, `sleep(…).then(() => 7)`); `return` at the top of a
  program and the cutscene example; `~`, `**`, `Math.pow`, `Math.sign`, `Math.log2`, `fill(v, start, end)`; a
  condition kept in a `const` with `&&`; a build-time throw inside a `try`; `rows[i].pop() ?? -1`; the emitter's
  fold of a masked scratch cell into a constant; `memory()` of the deaths table's cells 12 to 26.
- `displayText(text, false)` with `name()` or `color()` in the text is a print, and a print is always displayed: said
  as a remark since 2026-10-23 (a flag on the print IR would be the way to keep the `false`, in both backends).
- A `const HALF = 7 / 2` worked out when built is 3.5, a fixed number; the same `7 / 2` in the game is 3. (JavaScript's
  arithmetic when the script is built, the game's in the game: as documented, not a bug.)
- `command()` straight after `killUnit()` or `removeUnit()` still counts the units (the game counts them until the next
  frame) where the simulator does not; and two Transmissions, the second while the first one's time runs, hold the
  second until the program reaches it again (both builds; found writing `probes/own-fields.ts`, 2026-10-20).
- A condition kept in a `const` is asked where the `const` is used: `const there = bring(…); centerLocation(…); if
  (there)` asks Bring after the move (both builds; found writing `probes/own-locations.ts`).
- **Units on a map of our own (step 10), what is left:** a walk is about 2× eudplib's, not more: each condition that
  reads the record is a field the step moves on (10 ns a place), and a pick's result is one more (the emitter has no
  copy out of a variable's cell once that is not a place of it — to add). A loop over a player's units could walk that
  player's list where the order cannot show (a count, a sum, a write to each), at about 0.7 µs a unit against 0.1 µs a
  place of the table: worth it when the player holds few of the map's units, which is known only while the game runs.
  `nearest` is 0.30 ms to eudplib's 0.33 for 115 units in one cluster, where the box rejects none: each unit's x and y
  are read a bit at a time (32 triggers); reading only their high bytes first, to bound the distance, would halve it.
  The map is bigger (2.86 MB to 1.82): reads of fields outside loops could be the run time's functions, as the heap's
  are, and a loop's body is written up to three times (place 0, two places a turn).
- **Errors on a map of our own (step 11, part 1), what is left:** a call in a loop of a function that may throw is
  about eudplib's (W1, 0.18 ms to 0.21 for 300): the error costs it one action, but the call itself does not keep step
  1's lead (1.5×) — the argument is copied into each place of the parameter (here three: its cell, the home a signed
  comparison reads, the action that adds 1; about 170 ns), and the result is copied out (75 ns). Value ranges carried
  through calls would let a parameter never below zero be compared without a home; the result could be read where it
  is. A message is made only where it is read since 2026-11-08 (`errors.ts`, `lazyMessages`): a throw keeps which
  throw it is and its message's numbers, and the text is made before whatever reads it — a `catch` that reads
  `e.message` or lets `e` go on, an uncaught error said, a `finally` on the error's way, a task's error kept for its
  `await`. W2 went from 0.875 ms to 0.052 (8.7 µs a throw to 0.5, 55× eudplib's). A message known when built waits
  too: it was not cheap, each throw copying the text into every place of the message the program reads (W2 with
  "too big" for its message was 0.266 ms). C–D and W3, whose catches mostly read nothing, went from 0.080 ms to 0.067
  and from 0.095 to 0.087; a catch that reads the message pays for the call that makes it, under 1 µs (A–B 0.206 to
  0.207, the uncaught error said 0.022 to 0.023); the payload went from 1.14 MB to 1.15. In code only an error goes
  through, a signed comparison still reads its variable's home (the variable plus 2³¹), a place every write keeps. The
  map is bigger (1.52 MB to 1.05).
- **Tasks on a map of our own (step 11, part 2), what is left:** a start that can run while its tasks still run lays
  the task's body out once a slot (`max`, 16 unless said): the fastest at its turn, and small since a task's `catch`
  is laid out once (a 16-slot start's body is 9 triggers in the probe), but a large body grows the map sixteen times;
  one body with the slot's variables swapped in and out at each turn, as the Python side does, would be the way for a
  large one. Such a task's arrays, and a start inside it, are refused for now (they would be a slot's own). A called
  function that waits is refused in a program with tasks (it is laid out once, outside every coroutine). A task asleep
  is a condition that fails each frame (13 ns), one with nothing in it a trigger passed by as done: a timer wheel
  (idea 2) would make a sleeper cost nothing until its frame. "did not start" is said in red by the game, as the Python
  side's build says it, where the simulator notes a fault (both builds).
- **Unit events on a map of our own (step 11, part 3), what is left:** the watch is gated since 2026-10-23 ("The
  watch's gate", below) when neither orders nor types are watched; with `on.order` or `on.morphed` every place is still
  walked every frame (48–60 ns a place: 9.3 µs at 128 places, about 90 at the full table), and no cheap sign of an
  order or a type changed is known. The gate's holes, each a unit whose change the game's counts do not show (reported
  at the next frame the gate opens, or lost if its place is handed out again before that): a Zerg Egg, Cocoon or Lurker
  Egg dying while another unit's death is in progress (the counts leave the three out, and the dying list's head moves
  only when it was empty); a unit removed while hidden in a transport or a bunker (not counted). A frame on which a
  place is freed costs the watch and three reads (about 15 µs at 80 places): the place behind the head moves, and
  nothing else says so. The gate's numbers hold in Remastered (played 2026-10-23: the probe's events came on the frame).
  The handler reads a changed place's values a bit at a time, about 4 µs for a unit made: through the current player,
  pointed at the record once, instead of a copy of the record's EPD for every read. The 1,700 places are two triggers
  each; since 2026-12-28 the second holds two actions and not six (`Emitter.walk`; `probes/own-events.ts` 1.84 to 1.33 MB).
- **Input on a map of our own (step 12), what is left:** a carrier the map kills — a "Kill Unit for
  Player 12" of a map's own triggers would — is not made again (MSQC's QCDebug respawns; ours should watch one
  carrier a human a frame). Typed lines lean on the text ring's byte (0x640B58) moving with every line shown; if
  Remastered's emulator holds it still, the scan of the thirteen lines must run every frame instead (the mark after the
  colon keeps it right either way) — the probe settles it. Two lines typed in one frame keep the later one. The carriers stand at (64, 64): a `Bring` of the map's own triggers over a location at the
  corner counts them for the human. The passes' cost a frame is not weighed. A sync() value is at most 2^20 − 2 on
  any map of 64 by 64 or more, as before; on a smaller map the point carries fewer bits (18 on 32 by 32), and the
  value is cut to that. The emitter's fold of a sum of bit-slices of one read with a negative constant (above, "Found
  on the way") was the lone-place fold of a masked scratch cell, fixed 2026-10-23 (*The Open list's bug pass*).
- **The map's own triggers on a map of our own (step 13), what is left:** the order is eudplib's — every player's
  triggers, then the programs — and no other can be said yet (a program before the triggers would run from the first
  player's list, before their entry's chain: a word in `program()`'s options). A trigger for a player group the game
  gives no list (Players 9 to 12, Foes, Allies, Neutral, Non-Allied Victory Players) is in no list, as in the game,
  said as a build warning since 2026-10-23 (a notice in the editor and a line of the log). The map's own triggers'
  Comments are kept as the game keeps them (a Comment action in the payload: 32 bytes each). A map maker's own hyper
  triggers in the map's TRIG section are left out as the script's are, found by their shape (preserved, 32 or more
  `Wait(0)`s) — said in the build's line, and as a build warning since 2026-10-23. The chain's nodes are
  stacked as the graph's triggers are, 2,408 bytes a node only when full. Open in eudplib's build, found by the probe:
  it runs a trigger whose Disabled flag is set (the game does not), and with `hyperTriggers()` in the map it goes
  through the triggers every second frame (the game's own doing under eudTurbo, measured: a list with hyper triggers in
  it is held to every second frame).
- A `deaths(p, u)` read whose cell is 12 to 26 dwords into the deaths table (Player 2's Ghosts, Player 1's Vultures)
  cannot be asked by its EPD — the game reads the player group of that number instead (13 the current player, 17 all
  players, 18 to 21 the forces) — so a map of our own asks the game's own Deaths condition of that player and unit, the
  mask in its record (fixed in step 13, found by its probe: the read gave the current player's Marines). `memory()` and
  `setMemory()` of those fifteen dwords name the cell as the deaths of player e mod 12 of unit e div 12 since
  2026-10-23 — the front end's doing, so both builds and the simulator have it.
- A variable set from a constant less itself (`j = 1 - j`) is copied a bit at a time — 32 triggers, about 0.5 µs, where
  eudplib's is two actions: the game's subtract stops at 0, so the emitter copies a variable read times −1 (found
  weighing the errors probe, 2026-10-22).
- A map of our own: JSX inside a program was "made while the game runs" even when it held nothing of the program's —
  taken since step 8's part 3;
  (`Math.tan` and `Math.hypot`, refused as what they become, are taken since step 4's part 5; `a >> 0`, refused where
  `a >> 1` to `a >> 31` were taken, is the number itself since its part 2.)

### Products and quotients on our own backend (2026-10-20)

Step 4, part 1: `a * b` of two values, `a / b` and `a % b` of two values and by a constant, signed (towards zero, the
remainder with the dividend's sign) and `u32`, by 0 giving 0 as the simulator has it (`compiler/backend/emit.ts`,
`Emitter.product`, `divideByConst`, `divide`). Each is written where it is used, not called; the value ranges decide
how many bits it goes over.

- **A product** tests the side the ranges leave fewer bits a bit at a time, where it is (a masked condition, free in
  Remastered), and adds the other side for each bit set. When the tested side has 8 bits or fewer and the other side's
  multiples can be fields of their own — a variable the plan does not copy, or a scratch value with few bits — each bit
  is one trigger adding the other side times the bit (13 ns, 23 set). Otherwise Horner's way: the product so far
  doubles in one action whose number is its own destination, in a trigger that also moves its own next pointer on a
  trigger each time it runs, so it walks a run of bit triggers laid out one after another with nothing pointing it;
  the other side is added from one shared trigger (about 70 ns a bit) or a field per bit (46). A side below zero is its
  magnitude, the product negated as it comes out of the doubling trigger (its action pointed at a scratch cell and made
  a subtraction from `MAX`). eudplib's product routes its operand through a call twice a bit, about 95 ns.
- **A quotient or a remainder by a constant** is eudplib's chain by a constant, inlined: a trigger for each bit the
  quotient can have, as many as the ranges leave the dividend, groups of eight that cannot take anything jumped over;
  one chain for a dividend below zero and one for the rest, each gathering the answer with its sign in one scratch cell.
- **A quotient or a remainder of two values** is long division with the remainder (and the quotient) doubling in such a
  trigger: a step is the dividend's bit added, then one trigger shared by every step that takes the divisor away when it
  fits — the divisor set into its two fields once, whatever the number of steps. A dividend below zero is read as itself
  less 1, whose clear bits are its magnitude's set ones (a run of steps of its own). About 80 ns a step, as many as the
  dividend has bits; eudplib's division routes its divisor into two fields of each of 32 steps first, about 6.5 µs.
- **What the plan copies is routed, not kept.** A variable the plan copies into its places after each write (one set
  from itself times something, or from a product, a quotient or a cell jumped into: `Scope.heavy`), or a scratch value
  such a routine fills, would have every field holding a multiple of it filled a bit at a time at each write. So such
  an operand is routed into the routine's fields where the routine starts (56 ns a field, `setTo`, `routeFed`), and a
  multiple of it is never asked for.

Fixed on the way: a fill folded into a target with no other place (`apart` when the target is an operand, its scratch
cell's conditions and routes rewritten with its actions); a copy into fields holding multiples goes over only the bits
the value's range allows (`Copy.top`, now in a map of our own's layout too).

| `probes/own-numbers.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| 200 products of numbers the ranges cannot bound (frame 4) | **0.677 ms** | 0.943 ms |
| 200 quotients and remainders by constants (frame 6) | 0.526 ms | 0.730 ms |
| 200 quotients of two values (frame 8) | 0.825 ms | 1.175 ms |
| 200 remainders of two values (frame 10) | 0.727 ms | 1.148 ms |
| 200 products and quotients of small numbers (frame 12) | **0.514 ms** | 0.764 ms |

(After part 2's fill into the one field that reads a value; before it, 0.700, 0.572, 0.848, 0.750 and 0.514.)

The first versions were slower than eudplib's: 2.08 ms for the products, which had every operand's multiples as
places — a variable set from itself had them filled a bit at a time on every write (6 µs a turn). The table is after
the routed operands and Horner's way. Each frame also carries the probe's own `x = x * 1103515245 + 12345`, an
existing path that copies `x` a bit at a time into the multiples its uses keep: most of what is left in frames 4–10.

Checked: random programs with products, quotients and remainders of values and constants, signed and `u32`, with and
without the ranges a run shows (of the sides and the answers, about 9,600 sides), at every edge (`−2^31 / −1`, by 0,
divisors past 2^31) — as written, as graphs and from the laid-out bytes; the ledger's step 4 scripts against the
simulator; `probes/own-numbers.ts` built both ways, its ten lines the same at the same frames, every one ok.

Next for these (before they are as far past eudplib as arrays are): a divisor whose range is small (`b` in 1 … 13) jumps
into a chain by each constant (about 240 ns where the doubling takes 900, at a chain's size each); a variable set from
itself times a constant (the LCG above) worked out by a product into a scratch value instead of copied; a shared routine
when a program has many divisions (each written out is up to 75 triggers, 180 KB of the payload).

### Bits and shifts on our own backend (2026-10-20)

Step 4, part 2: `&` `|` `^` as values, with a constant and of two values, and shifts by a value (`Emitter.bits`,
`shiftLeft`, `shiftRight`).

- **Bits are masked writes.** The game works a masked Set Deaths on the bits under its mask alone — of the dword and of
  the number both, so an addition's carry past the mask is lost (scm-sim's `maskedWrite`; the tests' interpreters
  applied the mask after the addition and now do as the game does). So the left side is copied into a scratch cell
  and: `& k` sets k's clear bits to 0, `| k` its set bits to 1, `^ k` adds k to the even bits and to the odd bits apart
  (each sum's bit is the two bits' exclusive or) — two actions. Of two values the same: the right side is the number of
  `^`'s two additions, or the **mask** of `&`'s and `|`'s one write — an action's mask is a field like any number
  (`{ act, part: "mask" }`, the record's first dword), set from the right side as the routine starts, and for `&` its
  bits flipped by two masked additions of all ones. This is eudplib's own way for two variables (its `&` is this write,
  its `^` these additions), without the calls; a trigger a bit, built first, was 2.6× slower than eudplib.
- **A shift left by a value** is the number in a doubling trigger walked n times: runs of 16, 8, 4, 2 and 1 empty
  triggers, one for each bit of n, the doubling trigger going back into its run after each (about 37 ns a doubling).
  eudplib's is a loop of routed additions of the number to itself.
- **A shift right by a value** is Horner's way over the bits that stay: the answer doubling in a trigger that also
  counts, a trigger a bit from the top adding it when set, and one shared test ending the walk when the count reaches
  31 — 32 − n bits, about 69 ns each. `>>` of a number below zero works on its bits flipped and flips the answer as it
  comes out. eudplib's right shift by a value is 2^n by 32 comparisons and a whole division.
- **By 32 or more**, as TrigScript has it (the README's operators row; JavaScript shifts by the remainder): `<<` and
  `>>>` leave nothing, `>>` the sign — tested unless the ranges know the count below 32. The emitter's existing `x << k`
  by a constant took the count's remainder, and a count of 0 (`a >> 0`, refused before) is the number itself.
- **A value filled into the one field that reads it.** A product's, a quotient's or a mask's answer read by one write
  only (`sum += x & 0xff`) is worked in that write's number where it is, not copied there (56 ns): a variable of the
  emitter's own nothing reads at its cell has its scratch cell folded into its one other place.

| `probes/own-bits.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| 200 each of `& 0xff`, `\| 0x100`, `^ 0x5555` (frame 4) | **0.063 ms** | 0.146 ms |
| 200 each of `&`, `\|`, `^` of two values (frame 6) | **0.086 ms** | 0.217 ms |
| 200 each of `1 << n`, `x >> n`, `x >>> n` (frame 8) | **0.834 ms** | 2.399 ms |

Checked: random programs with `&` `|` `^` and shifts by values and constants (counts of 32 and more, below zero), at
the edges, with and without the ranges a run shows — as written, as graphs and from the laid-out bytes (2,995 of 3,000
taken: a shift by a constant of what the emitter does not take yet is refused); the ledger's scripts against the
simulator; `probes/own-bits.ts` built both ways, its lines the same at the same frames, every one ok.

### Numbers with a fraction on our own backend (2026-10-20)

Step 4, part 3: `fixed` (16.16) products and quotients, by a constant and of two values, a constant over a value, and
a fixed number printed (`Emitter.fixedByConst`, `fixedOverConst`, `fixedProduct`, `divide` with a fixed or constant
dividend, `fixedParts`). The answers are the simulator's (`compiler/fixedMath.ts`): towards zero, wrapping at 32 bits,
a quotient by 0 is 0.

- **By a constant** (`x * 1.5`): the magnitude's bits each add their share of the constant, split in two — the part
  above the point straight into the answer, the part below into a low cell whose bits 16 and up are added after — on
  two chains, one for each sign. eudplib's is its whole `f_mul` of two values and a shift.
- **Over a constant** (`x / 1.5`): the Python backend's `make_fdiv_by_const` written as triggers: the whole part a
  chain of comparisons, then sixteen rounds that shift the remainder in place.
- **Of two values** (`x * y`): a loop of sixteen steps in a doubling trigger — each step tests the top bit of one side,
  adds the other side's magnitude into the high part and its shifted half into the low, and the doubling trigger
  doubles both and counts. 64-bit work in 32-bit cells, the low half's top bits added into the answer at the end.
- **A quotient of two values** (`x / y`) and **a constant over a value** (`3 / x`) are the division of part 1 with
  sixteen more steps after the dividend's bits (the point); a constant dividend's bits are known when the map is
  built, so its steps are entered by the divisor's top bits four at a time, with what the remainder holds there
  preloaded.
- **A fixed number printed**: the sign, the whole part by the digits routine of step 2, and the point and four places
  below it, rounded half up as `fixedText` rounds them (10 000 carried into the whole part), the zeros at the end not
  shown. A trigger a bit for the places, and a trigger each for 8, 4, 2 and 1 times a place's power of ten. eudplib's
  build divides by 65 536, by 1 000, by 100 and by 10.

| `probes/own-fixed.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| 200 of `x * 1.5` (frame 4) | **0.179 ms** | 0.252 ms |
| 200 of `x / 1.5` (frame 6) | **0.290 ms** | 0.375 ms |
| 200 of `3 / x` (frame 8) | **0.348 ms** | 0.428 ms |
| 200 of `x * y` (frame 10) | **0.524 ms** | 0.677 ms |
| 200 of `x / y` (frame 12) | **0.693 ms** | 1.093 ms |
| nine fixed numbers printed (frame 12, past the quotients) | **0.015 ms** | 0.174 ms |

`sqrt`, `sin`, `cos` and `atan2` came in part 5.

### Random numbers on our own backend (2026-10-20)

Step 4, part 4: `random(n)`, `random()` and the `trigscript/random` library over them (`Emitter.randomNumber`).

- **The game's own random bits.** Set Switch to a random state is one draw of the game's generator — bit 7 of its
  15-bit number, the same on every machine (scm-sim, round seventeen). The routine draws into switch 256 and tests it
  with a masked condition where the game keeps the switches, a trigger each, and puts the switch back as it was.
- **Drawn, not divided.** random(n) draws the bits of n − 1 from its top bit down and draws again when they make n or
  more — fewer than two tries on average, never for a power of two — so every number below n is exactly as likely. A
  constant n's bits are known when the map is built; a value's top bit is found by a search of comparisons, and the
  draws entered there. random() is one bit, and a bound of 0 or 1 gives 0.
- eudplib seeds a generator of its own from a switch once (`f_randomize`) and then works each draw out with two
  products (`f_dwrand`) and a division by n (`f_div`), whose remainder leans a little towards the small numbers.
- An index that is more than a sum — a random number, a product, a shift — is now worked out into a variable first, so
  `pick(list)` and `xs[a >> 1]` (step 3's last refused row) are taken.

| `probes/own-random.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| bounds: 82 draws of `random(n)` (frame 2) | **0.045 ms** | 1.365 ms |
| 200 of `faces[random(6)] += 1` (frame 4) | **0.423 ms** | 1.226 ms |
| 200 of `random(j % 10 + 1)` (frame 6) | **0.257 ms** | 1.836 ms |
| 200 of `random()` (frame 8) | **0.063 ms** | 0.252 ms |

Checked: random programs with fixed products, quotients and fixed numbers printed, as graphs and from the laid-out
bytes; random numbers below constant and variable bounds drawn 400 times a value, each within a fifth of its share,
both ways; the ledger's fixed scripts against the simulator line for line, its random ones 200 times each way (the same
shares, within chance); `probes/own-fixed.ts` and `probes/own-random.ts` built both ways, every line ok.

### Square roots, sines and small numbers on our own backend (2026-10-20)

Step 4, part 5, its last: `Math.sqrt` of a fixed number and of a whole one, `Math.sin`, `Math.cos` and `Math.atan2`
(and what comes down to them: `tan`, `hypot`, `atan`, `trigscript/math`'s `distance`, `angleTo` and `Vec.length`), and
`u8` and `u16` variables and arrays. Step 4 is done: the ledger's 59 rows are all taken.

- **A square root without a variable amount** (`Emitter.squareRoot`). The Python side's `root4` compares the remainder
  with four times the root so far and takes it away — an amount that changes every step, which a trigger can only
  hold in a field something copies there. Here the root is kept at the place its bits end up (after s of K steps,
  r × 2^(K − s)), so it only ever gains a constant, and the remainder doubles instead, in a doubling trigger. Each
  step: the next two bits of the number added to the remainder at half its scale (two triggers testing them where the
  number is); one trigger shared by every step comparing the remainder with Q = ρ + 2^(K − s − 2) — its condition's
  number — and taking Q away — its action's; that trigger moves its own next pointer one trigger on when it took Q, into
  a pair laid out for each step, which adds the step's constants to the two copies of Q (and the bit to the root) and
  moves it on to the next step's pair. The remainder at half scale stays below 2^32 even for a whole number's root of
  31 bits. Steps whose bits are all clear are jumped over four at a time. About 120 ns a step while the number's bits
  come in, 100 after; eudplib's is about 280.
- **Sines and arc tangents as statements** (`Rewriter.sine`, `arcTangent`, `between`): the product by the scale, the
  cell's place and the way to the next by masks and a shift, the table's two cells read as any array's cells are, their
  difference times the fraction — a small product, the ranges say so — shifted down. The arc tangent's quotient of the
  smaller side over the larger is `divide`'s new `ratio`: 17 steps, not the 47 of a fixed quotient, since it is at most
  1. Past a table's end a read is 0, which is the arc tangents' rule and the sine table's first cell (sin 0).
- **`u8` and `u16`** are a cell each, as the Python side's are: every store into one stopped at its top, read from 0 up
  (`Rewriter.top`) — the front end already stops it at 0 — unless the value ranges keep it below.
- **Found on the way:** a whole number's square root below zero — read from 0 up, so the largest fixed number — had the
  value range 0, so `Math.sqrt(w) == …` was worked out the wrong way when the map was built, in both builds
  (`compiler/ranges.ts`; a test in `tests/fixed.test.ts`); and a shift whose count comes to a constant (`0 >>> (c - c)`)
  was refused (`linear` folds it now).

| `probes/own-math.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| 200 of `Math.sqrt(x)`, x fixed (frame 4) | **0.389 ms** | 1.348 ms |
| 200 of `Math.sqrt(n)`, n whole (frame 6) | **0.653 ms** | 3.672 ms |
| 200 of `Math.sin(x)` (frame 8) | **1.085 ms** | 2.261 ms |
| 200 of `Math.cos(x)` (frame 10) | **1.085 ms** | 2.261 ms |
| 200 of `Math.atan2(y, x)` (frame 12) | **1.343 ms** | 2.300 ms |

What is left to gain: a sine is still most of its time in copies — the cell's place into the five fields the two reads
test (0.9 µs), and two copies of 32 bits (0.9 µs each), since a cell read into a variable of the emitter's own cannot
be read negated — a table of the differences, or a read that gives a cell and the next at once, would take them away.
And each square root, sine and arc tangent is written where it is used (a square root about a hundred triggers, 240
KB): `probes/own-math.ts` is 9 MB. A routine shared by every use, as the digits are, is the next thing for code size.

Checked: random programs with square roots (fixed and whole), sines, cosines and arc tangents, `u8` and `u16`
variables and arrays, as graphs and from the laid-out bytes (3,000 of 3,000 taken); the ledger's scripts against the
simulator; `probes/own-math.ts` built both ways, every line ok — its edges: roots of 0, below zero, the largest, a
whole number from 2^30 up; angles on the axes and of (0, 0); sines at a turn.

### The game's conditions and actions on our own backend (2026-10-20)

Step 5, part 1: every condition and every action of the game's whose fields are known when the map is built — Bring,
Command, Accumulate, Switch, the clocks, Score, Opponents, Always and Never and the rest; Create Unit, Kill and Remove,
Give, Set Resources, Set Switch, the leaderboards, Transmission, Play WAV, Center View, Victory and the rest — taken by a
map of our own and laid out as the game's own record (`Cond.game`, `Act.record` in `compiler/backend/graph.ts`; the
layout writes the record as it is, the action's text and sound file put among the map's strings by `build-own`, and the
script's clips into the archive). `memory()` and `setMemory()` at an address known when built are a Deaths and a Set
Deaths whose player is the address's EPD: they came with it, from step 6. Wait is refused (it would hold the owner's
whole trigger list; `sleep` is the program's wait). Ledger: step 5 118 of 195 taken; the 77 left are fields from values
(34), the game read as a value (18), `centerLocation` (6), texts made or shown to others (7), the players' facts and
supply (7), Wait, `rose`, `once`.

- **Turned around in one condition** (`gameConds`): `!` of at least n is at most n − 1 (at least 0: never), at most n
  is at least n + 1, a switch set is cleared; Always and Never are known. Exactly, the Most and the Least have no
  opposite in one condition: the trigger that asks them sends the walk past the goto. eudplib's `EUDNot` is a trigger
  setting a flag and one testing it.
- **`&&` in one trigger.** A test whose every part fits in one trigger — up to 16 conditions — is one trigger that skips
  past the goto, where it was a branch a part (`Emitter.jump`); `||` turned around the same. This is general, as is the
  next: with the two, the numbers probes are 2–8% faster.
- **An `if` in one trigger** (`Emitter.guards`, `Proto.guarded`): no `else`, a body of actions of the game's and writes
  that read nothing but their own target (`n++`, `n = 3`), conditions that fit in one trigger — that trigger is the
  `if`: its conditions, then its actions, run when they hold. No branch and no put-back. The copies of a variable it
  writes, when the plan copies it, come after it whether the conditions held or not — they write back what the places
  hold when they did not.
- **Bring counted again.** Bring keeps the counts it found for a location until a query of another kind is asked:
  after an action that makes or moves units (Create Unit, with properties, Move Unit, Give Units), a program that asks
  Bring gets a trigger asking Command, as the Python side's `forget_counts`.

| `probes/own-game.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| The start and every check once (frame 2) | **0.003 ms** | 1.074 ms |
| 200 turns: Set Resources, `if` of 3 conditions → `n++`, Set Deaths (frame 4) | **0.020 ms** | 0.028 ms |
| 200 turns: `if (!deaths(…, "==", 5)) n++`, Set Deaths (frame 6) | **0.021 ms** | 0.038 ms |
| A frame with nothing to do | **0** | 0.004 ms |

Frame 4 was 0.029 ms (a tie) before `&&` in one trigger and the `if` in one trigger; the 200 turns are four triggers
each now — the loop's test, Set Resources, the guarded `if`, Set Deaths with `j++`. What is left there is the loop's
own test at its head, which every loop pays: a loop tested at its foot would save a trigger a turn.

Checked: `tests/ownGame.test.ts` (the records byte for byte, the conditions turned around, the `if` in one trigger,
Bring counted again); the emitter's random programs; every earlier `probes/own-*.ts` built and played again, every
line ok; `probes/own-game.ts` built both ways, the same lines at the same frames.

### Fields from values on our own backend (2026-10-20)

Step 5, part 2: an action of the game's whose fields come from values — a unit type, a count, an amount, a time, a
player or a location — and one whose text is made while the game runs (a Transmission, the objectives, a
leaderboard's label). Ledger: step 5 154 of 195; the 41 left are the game read as a value (19), `centerLocation` (6),
texts shown to other players than the owner (4) or at the centre (2), the players' facts and supply (7), Wait,
`rose`, `once`.

- **A field from a value is a place of its variable** (`Emitter.action`; `actPlaces` takes every part of an action
  now): the variable's writes keep it, so the action reads the field where it is and costs nothing more when it runs.
  eudplib copies the variable into the field before every run. The unit type, the action's kind and its count share a
  dword: the place's constant is what is not the value (the kind times 2^16, the count times 2^24). A value more than
  one variable times a constant plus a constant goes into a variable of the emitter's own first (`Rewriter.action`);
  the front end's `max(n, 0)` around an amount is dropped where the value ranges already know it (`settled`).
- **A unit count** is that many units, 0 or below none: the action done 255 at a time while more are left, then once
  with the rest, each half only where the count's range reaches it. A type and a count both from values are one
  variable of the emitter's own, the type plus the count times 2^24. A unit type is stopped at 228, as the Python
  side's is. 258 Scourges in one place: ours makes about 253 (two Create Units, the game spreading each one's units),
  eudplib's 50 to 100 (Create Unit of one, 258 times).
- **A text made while the game runs** fills a template of its own, as a print's does (`Emitter.template`, split out of
  `print`), and the action's text field names the template's string (`Act.textOf`): one for each place in the script,
  where the Python side keeps one string for each kind of field, so two Transmissions written apart share it.
- **The game's counts thrown away.** The game keeps one table of counts for Command and for Bring while the queries
  stay of one kind, throwing it away at the start of a pass, at a query of the other kind and in the actions that kill
  or remove units — not after Create Unit, Move Unit or Give Units. So `command()` after making units read the old
  count, in both builds (the Python side's `forget_counts` covers Bring alone). Now, in a program that asks Command,
  Bring or the Most/Least queries, such an action is followed in its own trigger by Kill Unit of Player 12's units of
  type 228, which no unit is (played in the lifted game: both count again after it, and Player 12's minerals stay).
  Part 1's Command trigger after it is gone.
- **A Transmission** holds the rest of its trigger until its time is over and marks itself started, so the game
  steps over it the next time the trigger is reached: in a loop, every other Transmission never showed (eudplib's
  too). Ours is the first action of a trigger of its own, and the trigger after it puts its flags and the trigger's
  current action back (`Emitter.transmission`, the fields `flags` and `current`): each one shows. A Transmission while
  another one's time runs is still held, as the game holds it — to undo that needs the players' wait timers, which no
  probe has found yet.
- **Found on the way** (`probes/own-fields.ts`): the game counts a unit killed or removed until the next frame — a
  `command()` straight after `killUnit()` still sees it, in both builds and the simulator does not; and the eleven text
  lines of a frame: a line printed past them is lost to `testGame`.

| `probes/own-fields.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| The start and every check (frame 2) | **0.004 ms** | 1.074 ms |
| 200 Set Deaths adding a counter (frame 4) | **0.014 ms** | 0.021 ms |
| 258 Scourges made and removed (frame 6) | **0.001 ms** | 0.059 ms |
| A frame with nothing to do | **0** | 0.004 ms |

The 200 adds are two triggers a turn: the loop's test, and the Set Deaths whose amount is a place of the counter, which
`j++` keeps. Lines C and D (a count of 3, 0 and −2; a type and a count, then a kill) and H (258 made) are WRONG in
eudplib's build: the old counts, and the Create Units of one.

Checked: `tests/ownGame.test.ts` (the places and what shares their dword, the count's halves by its range, the
Transmission's puts-back, the template); `probes/own-fields.ts` and `probes/own-game.ts` built both ways; a loop of
four Transmissions in the lifted game (ours shows each, eudplib's every other).

### The game read as a value on our own backend (2026-10-20)

Step 5, part 3: what a condition can be asked, read as a number — ore, gas, deaths, kills, a sum over a group,
units counted (Command, Bring), a score, the clocks, the opponents — and the players' race, slot and supply
(`Emitter.readGame`, `Rewriter.fact`). Ledger: step 5 179 of 195; the 16 left are `centerLocation` (6), texts shown to
other players than the owner (4) or at the centre (2), `hasLeft` (it needs the map's slots, which a map of our own
does not know until step 7), Wait, `rose`, `once`.

- **Where the game keeps it** — one player's deaths, kills, ore or gas, and `memory()` at an address known when built
  (a Deaths whose player is past the groups; with a mask, its bits alone) — the dword is read where it is, a masked
  condition a bit, entered at the highest group of eight bits it has: three tests (below 2^8, 2^16, 2^24) send the
  walk past the bits that are 0, so ore below 65 536 is read in 16. eudplib's `f_dwread_epd` reads 32.
- **Otherwise the condition is asked**, a bit at a time from the top: the condition's amount is a place of what is
  found so far plus the bit, so each bit is one trigger — its condition holding is the bit — whose action adds the
  bit to the places of the bits after it. 12 bits for a count of units, 4 for the opponents, 32 for the rest, as the
  Python side's.
- **A player's race and slot** are a byte of the player table: its eight bits of the dword, each added moved down into
  place. A computer's slot reads 5 in a Use Map Settings game, 1 in melee: both 1, as the Python side has it.
  **Supply** is its race's table (the player's own race read first when none is given), halved as the top bar shows
  it, half a supply in use counting as one.

| `probes/own-reads.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| The start and every read once (frame 2) | **0.025 ms** | 1.163 ms |
| 200 reads of ore below 2^16 (frame 4) | **0.129 ms** | 0.219 ms |
| 200 counts of units (frame 6) | **0.102 ms** | 0.418 ms |

- **A read compared with a value is the condition itself** (`Rewriter.asked`, `Emitter.condsOf`): `minerals(P1) >=
  cost` is Accumulate at least `cost`, the condition's amount a place of `cost` (`cond.amount`), and no read at all.
  `>` and `<` are at least one more, at most one less; turned around, one less or one more again, where the value's
  range keeps the amount inside 0 to 2^32 − 1 (else the trigger sends the walk past). The value never below zero, as
  the ranges know it: a count is never below zero, a value may be.

| | Own | eudplib |
| --- | ---: | ---: |
| 200 of `minerals(P1) >= j * 10` (frame 8) | **0.012 ms** | 0.248 ms |

Every line the same in both builds, supply included (4 of 10, at most 200; Zerg 2). What is left to gain: each read
is written where it is used — a 32-bit search about 32 triggers, `probes/own-reads.ts` 3.5 MB.

Checked: `tests/ownGame.test.ts` (the table read and its entries, the count asked in 12 bits, the race's byte and the
supply's table); `probes/own-reads.ts` built both ways, every line ok.

### Locations, players and latches on our own backend (2026-10-20)

Step 5, part 4. Ledger: step 5 195 of 198 — the two prints at the centre of the screen, and Wait, refused on purpose
(in a program it holds only its own trigger and takes the player's one wait from the Transmissions after it: a
program waits with `sleep()`). `hasLeft` and a print to a force moved to step 7: both need the map's slots.

- **`centerLocation`** (`Rewriter.centerLocation`): the four sides written where the game keeps them (MRGN), each a Set
  Deaths whose amount is a place of the side — the point less half the size, the far sides the near ones plus the
  size — after which the counts are thrown away (part 2's Kill Unit). Without a size the four sides are read first
  (part 3's reads) and the size kept. Actions whose fields are places now share a trigger while nothing but actions is
  in it, so the four are one. 200 moves: **0.036 ms**, eudplib's 0.061.
- **A print to another player** (P1–P8) or to All Players: Display Text with each player of the group the current
  player in turn, then the owner again — it shows on the computer of the player who is current, and on nobody's when
  nobody plays that slot, so All Players needs none of the map's settings (the Python side reads them). A force does.
  TrigScript's own warnings print to everyone: two scripts of step 9 (the pool of instances, `?.` through one) were
  refused for that alone, and are taken now — the same as the simulator.
- **`rose()` and `once()`**: a latch for each place in the script, a variable of the emitter's own (0 when the map
  starts): the value is the test and not the latch; then a rise's latch is the test, a once's the latch or the test.

- **A print at the centre of the screen**, as eudplib's `f_eprintln` (`Emitter.centre`): for each player it is for,
  with that player the current player, the game's "Cannot create more units" raised — Create Unit for the current
  player with the game's first free unit (0x628438) read, taken away and put back from a place of what was read —
  which shows the game's line of errors (the thirteenth text line, 0x640B60 + 218 × 12) at the centre; and, on that
  player's computer alone (the player at this computer, 0x512684), the text written into that line: the template is the
  line itself (`Graph.templates`' `at`), every dword of it written, then its numbers into their fields. The lifted game
  has the line as eudplib's does; Remastered is `probes/own-step5.ts`.

Found on the way (`probes/own-locations.ts`): a condition kept in a `const` (`const there = bring(…)`) is asked where
the `const` is used, not where it is written — in both builds; a boolean set by an `if` is the value at the time. And
eudplib's build misses a Command count after a Create Unit there again (part 2).

For Remastered: `probes/own-step5.ts` (with an answer sheet) — the centre print, three Transmissions in a loop, a print
to every player, counts straight after Create Unit, a location moved and units made in it; all as they should be in the
lifted game. Played in Remastered on 2026-10-20 (recording 09.33.15): every line right, the centre print centred with
no "Cannot create more units" text or sound, three Transmissions of three with the portrait, no EUD error.

Checked: `probes/own-locations.ts` built both ways, every line ok; prints to P1, P2 and All Players in the lifted game
(P2's not shown on Player 1's screen, as eudplib's); `rose`/`once` rising twice against the simulator.

### The game's tables on our own backend (2026-10-20)

Step 6: `stats()` tables read and written — unit types, weapons, upgrades, techs, players — and `memory.game`,
`memory.map`, `memory.vision`, the `local.*` reads (`Rewriter.tableRead`, `tableWrite`, `cellWrite`, `speed`). Every cell
is at an address known when the map is built (`base + key + index × stride`, a player's row the owner's for the
current player), so step 5's reads and actions are all it takes. Ledger: step 6 50 of 50, the five `local.*` reads of
step 12 among them (the front end keeps a value only one computer knows from the game's state, both builds alike).

- **A read** is its bits of the dword it is in, read where they are and moved down (part 3's reads, the group entry now
  on a masked field too: a word below 256 is read in 8 bits); a scaled field divided by its scale; a bit 0 or 1.
- **A write** is a Set Deaths into that dword, masked for a byte, a word or a bit (the mask in the record's location,
  'SC' in its last), its amount a place of the value — times the field's scale unless written so, stopped at its top. A
  constant `true` or `false` is the bit itself. A player's colour is its byte and the minimap's.
- **A name** known when built is its text's number among the map's strings (`Act.amountText`, laid out as the string
  is placed). A name made while the game runs is refused.
- **A top speed** is the unit type's flingy's, as the Python side writes it: the flingy read where the game keeps it,
  and the writes into its tables naming their dwords by a place of it — a dword's EPD the table's plus the flingy, plus
  half or a quarter of it for a word or a byte, whose place in its dword a test chooses. A constant speed's acceleration
  and halting distance are worked out when built (rounded as Python rounds, a half to the even one).

| `probes/own-memory.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| The start and every check (frame 2) | **0.025 ms** | 1.167 ms |
| 200 reads of a word of the unit table (frame 4) | **0.092 ms** | 0.140 ms |
| 200 writes of it from a value (frame 6) | **0.040 ms** | 0.188 ms |

Checked: `tests/ownGame.test.ts` (a byte of a player's row masked, a flag's bit, a scaled read); `probes/own-memory.ts`
built both ways, every line ok — speeds included, the flingy's four fields the same as eudplib's; a unit name's string
read back from the game ("Space Marine"); `local.*` the same in both builds.

### Programs, owners and players on our own backend (2026-10-20)

Step 7: every program of a script, each as every player it runs for (`compiler/backend/own.ts`, `layout.ts`). Ledger:
step 7 27 of 28 — the one left, a program owned by Player 12, refused on purpose as the Python side refuses it.

- **A run** is a program as one player runs it: one for a program owned by one player, as the first of its owners;
  one for each of its owners the map gives a human or a computer for a per-player program (a list of owners, All
  Players, a force — the Python side's `owner_slots`, `group_slots`). Each run's graph is the program's lowered with
  that player as the owner (the current player while it runs), its labels, scratch cells and data its own, its
  variables and arrays its own but for the `shared` ones, which are the program's (`renamed`). No player number is
  looked up while the game runs: a per-player program is copied for each player, where the Python side keeps a row a
  player and indexes it. Faster, and larger: the payload holds a copy for each player.
- **The runs** come one after another every frame, in the order of the programs and then of the slots: each run's
  `@wake` has, besides the tick it sleeps until, its player's list not empty (the list's first node below 2³¹; a player
  who has left, or a slot nobody took, has the list's end there) — the Python side's `f_playerexist` before a run.
  A program whose owner leaves stops, as the Python side's does; one whose owner was never there never starts.
- **The entry.** The game walks each player's list once a frame, P1's first, and empties a leaver's list by following
  its next pointers — measured in the lifted game: each node it reaches has its two pointers zeroed and is freed. So the
  start-up is now in every player's triggers (each player's first and last of them their own, the 61 between
  everybody's), and links the list's last node to that player's entry; the entry makes the list itself alone and sends
  the walk to its gate, which lets it into the runs only when every player before this one has an empty list. `@run`
  puts every entry's and gate's next pointer back at its list's end. The list a leaver's game empties is their entry
  alone: nothing any other player's walk needs is reachable from it. (eudplib's runner is linked the same way, with a
  check of the game's tick against a copy as its guard; the empty lists before are a guard that needs no copy.)
- **A print to a force or All Players** goes to the map's human and computer slots of it, each the current player in
  turn. **`hasLeft(p)`** is one condition, the list's first node exactly the list's end — 0 for a slot the map gives
  nobody.

| `probes/own-programs.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| The start: five runs of four programs (frame 2) | **0.008 ms** | 1.077 ms |
| A frame where every run sleeps (frames 3–14) | **under 0.001 ms** | 0.007 ms |
| `probes/fog-lib.ts`: the fog library's program beside the script's, a frame | **0.003 ms** | 0.007 ms |

Played in the lifted game: `probes/own-programs.ts` built both ways, the same lines at the same frames, every line ok
(Player 2 a computer: computers have a list, and their runs ran); `probes/fog-lib.ts` (`fixtures/eud/fog-base.scx`),
the map's tile flags the same in both builds every frame; `probes/own-leaver.ts` in a game of two people with either
leaving at frame 40 — each player's deaths the same in both builds at every frame: the leaver's runs stop, the other's
go on, `hasLeft(P1)` true from the next frame; at the leave the game touched the leaver's entry alone. The ledger's
step 7 scripts against the simulator: the same (those of the fog library and `CurrentPlayer`'s minerals stop at
actions the checker does not model, and were played instead).

Found on the way: a program whose first statement jumps — `let done = false` is a jump past the side that sets it
true — lost the jump in a map of our own: the graph's first trigger, empty but for its next pointer, was dropped as
empty triggers are, and the walk came in at the true side (`if (!done)` false at once). Fixed (`Emitter.graph`: the
first trigger is kept when it goes elsewhere than the one after it; `tests/emitter.test.ts`,
`ledger/language/boolean-declared-first.ts`); eudplib's build was right.

*Open:* `let total = shared(0)` in a per-player program is set to 0 again by each run's declaration, so a count the
runs add to in the same frame ends at 1, not the number of runs — in both builds and the simulator alike. Whether a
`shared` declaration should set its value once, at the first run, is a question of the language. (Settled with step 1 of the
powers round, 2026-12-27: once, as the game starts.)

### Texts known when built on our own backend (2026-10-20)

Step 8, part 1 (`compiler/backend/texts.ts`, a pass over each program's IR before the emitter). A text that is, whatever
happens in the game, one of a few the script wrote — a `?:` of texts, a list of them read at a value, a variable only
ever given such texts (`VarDecl.text` "id", now a number), a slice or a character of one at a value — is a number in a
map of our own: its place in the script's pool of texts. The pool goes into the map's strings one after another from the
next free one (`build-own`: `setString` appends), sorted as the simulator compares texts. Nothing of such a text is ever
copied, where eudplib's build copies its bytes into a buffer every time:

- **Printed alone**: Display Text of the string its number names — the action's text field from the value (step 5's
  fields from values), one action. Likewise an action's text (a transmission's).
- **In a printed text**: printed once for each text it can be under a test of which, when there are four ways or
  fewer; otherwise a `pick` part (new in `TextPart`, made only by this pass): a field as long as its longest text, and
  for each text — each run of places with the same text, for a table's — a test and the text's dwords set whole.
- **Compared**: as numbers, `===` and `<` alike (the pool is in the texts' order).
- **What a function of one gives** — its length, `includes` / `startsWith` / `endsWith`, `indexOf`, a character's
  number, a slice or a character: worked out when built for each text it can be (a test of which, for each), or, for
  a text known when built at a variable (`s[i]`, `s.slice(i, i + 4)`), a table of what it gives at each value of the
  variable — as far as it changes, within the variable's range — read at the variable held between its ends. A
  scratch variable the front end declared just before (`(index)` = `i + 4`) is seen through to the one it reads.

| `probes/own-texts.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| A–C: chosen texts printed, compared, measured, searched, sliced (frame 2) | **0.012 ms** | 1.309 ms |
| D–F: a switch on a text variable, many choices in a print, a transmission (frame 3) | **0.005 ms** | 0.145 ms |

Checked: `probes/own-texts.ts` built both ways, the same lines at the same frames, every line ok; the 18 rows the part
takes against the simulator, and edge cases besides (order, an index past either end, a negative start, the empty text,
characters of three bytes, a variable given another's texts): the same; `tests/ownGame.test.ts`.

### Texts made while the game runs on our own backend (2026-10-20)

Step 8, part 2 (`compiler/backend/texts.ts`, the same pass; the emitter's new reads and writes at an address that is a
value). A made text variable has a block of its own — a string of the map's, 1,280 bytes, so that a text printed alone
is Display Text of its block as it is, never copied — and its length in bytes and in characters beside it. Every block
is laid out once, its address set at the program's start.

- **Memory at a value's address** (the emitter, for this): a read of the dword at an EPD that is a value — a trigger a
  bit, each condition's player field a place of it, its bits moved down or up as they are read (`readAt`); a dword
  there compared with a constant in one condition (`cond.epd`); a write there is a Set Deaths whose player field is
  the value (step 5's fields from values). A variable read in many places and written often is kept in one cell and
  read where it is used (`VarDecl.routed`): a write of the cursor was one action a place, hundreds of them.
- **Made at one cursor** — a dword, a byte, the bytes and characters written — by the run time's functions, laid out
  once for the program and called: another text's dwords copied whole (at a dword's start; at any other byte each
  dword read once as two masked reads that put its bytes where they go in the two dwords it falls in: 32 triggers a
  dword either way), a number's digits, one byte, the ending 0 (the rest of its dword 0s, so a text compares dword by
  dword); a known text copied from a block that holds it. What a text needs made first — a call's result, a text read
  from — is made before it is begun, so one text is made at a time.
- **Calls**: a made text parameter is made into its block before the call; a `return` of a text makes it into the
  result's block (a call whose text cannot be made is refused whole — it gave an empty text once: "Time " for the
  clock). A function that calls itself keeps no made text around the call
  (refused, in words that say what to keep instead); one made and read within a statement is not kept, so not refused
  (2026-12-26: `if (s[k++] === "(")` in a parser).
- **Read**: the length is its variable; a character's number is its byte when it has a byte a character, else a walk;
  `indexOf`, `includes`, `startsWith`, `endsWith` and the order of two texts by the run time's functions; a made text
  the same as a known one is a condition a dword. In a `while`'s test, the loop asks it at the top of its body.
  *Since 2026-12-26, whatever each of the two texts is:* a made text looked for in a known one, or two of several
  known ones, was refused ("a search in a text"), as was one with a place worked out from two values and a function of
  one of more than sixteen texts. A known text is looked into in a block that holds it from the start (it was made at
  each search), one of several by tables of where each is and its lengths; `"0123456789abcdef".indexOf(ch)` reads a
  character's place from a table by its code (0.014 ms against 0.058 the long way, in the lifted game with Remastered's
  weights). `tests/text-search.test.ts` holds every pairing to JavaScript, the simulator and the built map.
  *In the script's order, since the same day:* what a text needs done first — a call that is handed or gives one, a
  search at a place a call gives — was done before the whole statement, so before what stands to its left, and on a
  side of a `?:`, `&&` or `||` that is not taken too. Now what stands to the left and may not wait is put in variables
  first, and what a side needs is done inside that side (`list` and `sides`, `backend/texts.ts`). The front end's own
  variables for a place in a text (`s[next()]`, `s.slice(i + 1)`) are worked out where they stand in a loop's test and
  in a statement that does something besides (`staysPut`, `structured.ts`): `while (s[i + 1] !== "x")` read the
  same character every turn.
  *What takes statements to work out, since the same day:* a list's text taken off (`names.pop()`, `names.shift()`,
  either with `?? other`), `names.at(i)`, and the pieces of a `split` read at once (`s.split(",")[i]`, `.length`) were
  worked out ahead of the statement, so once for a whole loop when they stood in its test (`while (names.pop() !==
  "a")`, `while (s.split(",").length > 2) s = s.slice(2)`), and on a side that is not taken. Now they are a call of
  their own where they stand (`ownCall`, `kept`), unless they are the first thing their statement does (`leads`); a
  `split` whose text, separator and limit nothing in the loop changes (`changes`) is still made once, before it. Any
  other method of the pieces in a loop's test (`s.split(",").some(…)`) is refused where the text may change.
  `s.at(-1)` with the number written out was always an empty text, and is the last character.
  *What the third review found, since the same day:* two conditions compared (`(s[k++] === ",") !== open`) were each
  worked out twice, so a side that does something did it once or twice; each is now worked out once, in order
  (`sameValue`, `eachOnce`), and `x === next()` of a number or nothing runs `next()` though there is none. The same
  fault with a call or `k++` on a side, and the key of `prices.get(key()) ?? 0`, was main's own. A text a call gives,
  to the left of a call that calls the function again, is made from what it was handed before the variables between
  changed (`settledText`, `recursion.ts`); where it reads them otherwise, the build refuses it in words. The place in
  `s.split(",")[next()]` is worked out where it stands. `s[i] ?? other`, and the same of a list's text (`names[i]`,
  `names.at(i)`, `titles[i]`) and of a piece of a `split`, gives the other text past either end, as `s.at(i) ?? other`
  did, however many `??` follow one another (`textOr`). The random programs compare conditions and read texts so too.
  *And the fourth:* in `a ?? names.pop() ?? other`, and on a side of a `?:` left of a `??`, the pop, the shift or the
  split is done only where it is reached (`textOr` asks about the link's own place, not the whole chain's). A row's number
  or nothing at a place that does something (`waves[i++].size === w`, `?? 9`, `const v = waves[next()].size`, handed to a
  function) works that place out once, for whether there is one and for the value (`bothOf`); so does a Map's value kept,
  `const v = m.get(next())`, which looks its key up once now. The number `xs.at(next()) ?? 0` is worked out where it
  stands, and may be a loop's test.
  Left open, the same in the simulator: a field or a Map read by a text (`cost[pick()]`) is worked out before what stands to its
  left and on a side that is not taken, which shows when the key is a call that counts; a text past the end kept in a
  variable first (`const c = s[i]; c ?? "x"`) was an empty text, not undefined (right since 2026-12-29).
  *Older faults found on the way, silent and the same on main, open:*
  - **A boolean or nothing is a boolean** (done 2026-12-29, *The developer experience round*): `seen?: boolean` holds no more than true or false, undefined being false, so
    `r.seen === false` is true of one left out and `r.seen === undefined` of a false one (`kindOf` answers before
    `maybeKind` is asked). To hold it as a number or nothing is held takes `heldMaybe` for variables and fields, and then
    what gives one as a value: `q && x`, a function's `boolean | undefined`, a parameter `on?: boolean`.
  - **A row taken whole at a place that does something** works the place out once a field: `const { x, y } = rows[i++]`,
    `{ ...rows[i++] }`, `r = rows[i++]`, `f(rows[i++])`. (`const r = rows[i++]` is right.) `placed` is where
    a record's fields would share one.
  - **Rows written out with calls in them** are worked out a column at a time: `[{ x: next(), y: next() }, { … }]` gives
    1 3 / 2 4; and `rows.push({ v, w: f() })` where `f` pushes to `rows` too mixes the two rows.
- **Made**: templates, `padStart` / `padEnd`, `repeat`, `slice` (of one byte a character: from the byte; else walked),
  `for … of` over its characters; the library's `trim`, case, `replace`, `parseInt`, `join`, `clock` and `thousands`,
  which stand on these.

| `probes/own-made-texts.ts` (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| A–B: a number made a text, compared, padded, repeated, a function's, the clock, thousands (frame 2) | **0.275 ms** | 1.391 ms |
| C: trimmed, in capitals, replaced, read back, searched (frame 3) | **1.291 ms** | 1.694 ms |
| D: walked, sliced, made a character more each time, joined (frame 4) | **0.540 ms** | 0.840 ms |

Size: 3,364 triggers and a 15 MB payload (390 KB as a file), against eudplib's 1.1 MB map: every trigger took its
2,408 bytes. Stacked (next section), 1.3 MB.

Checked: `probes/own-made-texts.ts` built both ways, the same lines at the same frames, every line ok; the 33 rows the
step takes against the simulator, and every row of the ledger that takes (422 the same; the others actions the walker
does not run, prints to a group counted once a player, random draws); `tests/emitter.test.ts` (memory at a value's
address; texts made, copied at every byte, read and ordered).

Found on the way: part 1's table of a known text at a variable chose its window around 0, so `"ABC…Z".slice(c - 97,
c - 96)` (the library's `toUpperCase`) read past it for every letter and gave "" — fixed: the window is where each part
of the numbers that moves as a line of the variable lands inside the text. A list written in a call's arguments
holding a value of the program, `[n, 2, 8].join(", ")`, is "A call's arguments must be known when the script is built"
in both builds — a gap of the front end's (closed 2026-10-22: *Arrays written where they are used*, below).

*Open:* a text cut at 1,023 bytes counts its characters as its bytes (the Python side counts them again); the message
the Python side shows once when a text is cut is not shown.

### JSX, names and arrays of texts on our own backend (2026-10-20)

Step 8, part 3 (`compiler/backend/texts.ts`), on part 2's run time. Step 8 is done: 46 of 46.

- **JSX:** a buffer (`buildText`, read as `built`) is a made text of its own, a block like a variable's. Put together
  from its start, or on from its end (the cursor at its bytes and characters); a component's buffer is copied into
  its parent's; a buffer printed alone is shown as it is.
- **A player's name and colour** in a print or a text: the name from the game's table of players (36 bytes a player
  at 0x57EEE0, the name 11 in, as eudplib's `PName` reads it). For a player known when built, its length is a
  condition a byte (where its first 0 is, no byte read), the first byte put alone and the rest copied a dword at a
  time; the current player's, a byte at a time. The colour: the first shade of the player's colour (8 bytes a player at
  0x581D76) and eudplib's table of the code nearest each colour of the palette (`_pcolor`).
- **Arrays of texts and texts in records:** the front end's three arrays of numbers (where each cell's text is, the
  block it owns, its length in characters) kept, each cell's text a block of its own laid out with the variables',
  its EPD in the first array once the array is declared, its length in bytes in the second. A store makes the text
  into the cell's block (through the scratch block when it reads the array); past the end, nothing. Up to 64 cells,
  of a fixed length (one that grows is step 9's).

**Through the current player** (part 2's run time made faster on the way, to beat eudplib's on every frame): a
condition's or an action's player field of 13 is the dword the game's current player (0x6509B0) is the EPD of, so one
write of the current player points every read and write after it there, and moving it on is an addition — eudplib's
`cp` reads and writes. A read at EPD 13 (`peek(k(13))`) and a Set Deaths for player 13 are that, with no change to
the emitter. Each function gives the current player back to the program's own (read once at its start) before it ends.

- **Copy:** each byte of a dword the cursor may be at has its own two pointers; the current player pointed at the text's
  dword, its bits read straight into a variable, pointed at the cursor's, written (two masked writes when the cursor is
  inside a dword). Each read had put the address into its 32 conditions' player fields, a routing each.
- **Known texts up to 256 bytes** (a block's room past its most): written, not copied — a function of the run time's
  for each text, one trigger for each byte of a dword the cursor may be at, the current player moved on a dword at each
  write, as eudplib writes a known text. Copied from a block, a known text was read as any made one.
- **The cursor read in few places.** A variable read in an action's field is pinned: copied into each such place at
  every write. Put, end and the known texts write through the current player, pointed at the cursor in one place each,
  so a write of the cursor costs 11 routings, not 19; a known text's function sets how far the cursor goes in a
  variable of its own and adds it once. Two traps on the way, each blowing the payload up several times: reading
  `CE − SE` (a variable read at −1 is filled a bit at a time, at every write of either), and one variable shared by
  every known text's function (copied into every one of them at each write).
- **Only the run time's variables a program reads are declared:** a program with no made text pays nothing at its
  start (own-leaver's start 0.005 → 0.003 ms).

| Lifted game, Remastered's weights | Part 2 | Now | eudplib |
| --- | ---: | ---: | ---: |
| `own-made-texts` frame 2 (made, padded, a function's, clock, thousands) | 0.275 ms | **0.151 ms** | 1.391 ms |
| `own-made-texts` frame 3 (trim, capitals, replace, read back, searched) | 1.291 ms | **0.714 ms** | 1.694 ms |
| `own-made-texts` frame 4 (walked, sliced, typed, joined) | 0.540 ms | **0.418 ms** | 0.840 ms |
| `own-jsx-texts` frame 2 (JSX with a number, a colour, a meter) | — | **0.069 ms** | 1.388 ms |
| `own-jsx-texts` frame 3 (two names and two colours) | — | **0.031 ms** | 0.130 ms |
| `own-jsx-texts` frame 4 (an array of texts, joined; records) | — | **0.190 ms** | 0.310 ms |

Size: the known texts' functions cost room — `own-made-texts` 1.45 MB of payload (stacked, part 2's was 1.33 MB);
copying every known text instead, 1.16 MB and frames of 0.204, 0.811 and 0.430 ms (`own-jsx-texts` 0.158, 0.074,
0.239), still under eudplib's everywhere.

Checked: `probes/own-jsx-texts.tsx` built both ways, the same lines and colour codes (eudplib pads with `\r`, which
draws nothing); the 13 rows against the simulator (8 the same, 5 the same but the colour codes the simulator's log
leaves out), every other row that takes as before (430 the same); the 20 `probes/own-*.ts` in the lifted game with the
free dwords filled with ones, the same lines; `tests/emitter.test.ts` (JSX, a name and a colour from the game's memory,
arrays of texts and records), its walker taking a player field of 13 as the current player.

*Played (2026-10-22):* `own-step8-known`, `-made`, `-made-filled` (the free dwords filled with ones) and `-jsx` in
Remastered, every line as written. A computer's name came out grey in one game: `probes/own-colours-check.ts`, built
both ways and played, showed Remastered dealing the players' colours afresh each game on the probe map (VER 206, COLR
0 1 2 3 4 8 6 7, no CRGB) — that game the computer was white, whose code draws almost as plain text — and both builds
printing every name in the colour dealt.

### Arrays written where they are used, and names and colours looked into (2026-10-22)

Two gaps of the front end, the same in both builds, closed:

- **An array written out where it is used** with a value of the program in it — `[n, 2, 8].join(", ")`,
  `[1, n].length`, `[n, 4].includes(15)`, `for (const x of [n, 1])` — was "must be known when the script is built". It
  is now an array of the program made where it is written, as `const xs = [n, 2, 8]` makes one (`isProgramLiteral`,
  `listHere` in `structured.ts`); so is a list a call makes looked into where it is made (`xs.map(f).join()`,
  `xs.slice(1).includes(7)`). `Math.min` / `Math.max` spread an array of fixed length (`Math.max(...xs)`); one that
  grows is refused, since an empty one is -Infinity, with the `reduce` that says what an empty one gives.
- **A text holding `name()` or `color()`, looked into** — `` `${color(P1)}`.length ``, `.charCodeAt(0)`, `=== "…"` — was
  worked out when the script was built, on the mark that stands for them there (U+E000, a letter, the player, U+E001):
  length 4, character 57344. The hoister now leaves anything that reads into such a text to the game (`readsMark` in
  `hoist.ts`), and the build-time evaluation does not look into one either; a text only carrying the mark along (a
  template, a `+`) is still put together where it is used. The simulator keeps a colour code as the character the game
  has (the slot's colour when nothing changes it: 8 red, 14 blue, …; `playerColor` to say otherwise), and a JSX
  colour likewise, so its lengths and its log agree with the game's.

Checked: `tests/text-array-methods.test.ts` (each against JavaScript, the colours against the game's codes),
`tests/emitter.test.ts` (both from our own map's bytes, a name and a colour from the game's memory), two rows of the
ledger (`arrays/written-where-used`, `texts/player-colour-as-a-value`); `probes/own-made-texts.ts` line D joins
`[n, 2, 8]` itself again.

### Arrays that grow, and what stands on the heap, on our own backend (2026-10-22)

Step 9 (`compiler/backend/heap.ts`, a pass of its own before the emitter; the emitter's reads, stores and places made
cheaper on the way). Step 9 is done: 27 of 27, with a row added for an array in a function that calls itself.

- **One heap for the map.** Every growing array's cells are a block of `@heap`, an array of a fixed length the emitter
  already lays out — a region of cell triggers as long as the script's heap setting (16,384 cells, 1.2 MB) — and its
  list of blocks given back, `@heap.free`, a head a size class. Blocks are handed out as the simulator counts them: a
  power of two of cells, four at the least, from the class's list (threaded through each block's first cell) or new
  ground from cell 1 up; so an array runs out at the same push in both, and the game says so once, as the Python side
  does. The heap is one for every program and every player's run of one: where new ground starts and whether running
  out was said are cells no program declares (`VarDecl.global`), read where they are used; the layout lays a region
  every run names out once.
- **An array is five numbers** of the program's: where its block starts, its length, its room, its block's class, and
  where its next cell goes (the block's start plus the length), which a push stores at and a pop reads at. A read is
  the heap's cell at the block's start plus the index, or its first cell — which nothing writes — past the length, so
  the test chooses where the read goes and the value goes straight to where it is used. A push with room is two
  triggers: the test, and the store with the length and the end moved on; one with none calls the array's own `more`,
  which calls its `grow`, which calls the run time's. A store inside the length is the cell; at it, a push. Declared
  again, an array gives its block back. A `u8[]` stops at its ends as a cell of the simulator's does.
- **Where its block starts is written in one place** (the array's `grow`) and read wherever a cell is, so it keeps a
  place in every field that reads it however many (`VarDecl.everywhere`); what `grow` gives back is kept in one cell
  each (`routed`), so that one write of it is one action, not one for every place every array keeps. Outside every
  loop, a read, a store and a push are calls of the array's own functions, so that the block's start has places only
  where it is hot.
- **Loops over an array.** `for (…; i < xs.length; …)` — `for…of` is that — whose body neither changes the length nor
  writes `i`, calls nothing and sleeps nowhere tests nothing at `xs[i]`; and when the step adds a constant, each cell
  at `i` is kept beside the counter (the block's start plus `i`, moved by the same additions), as eudplib keeps an
  offset beside a counter. Other arrays read at `i` — a record's fields — are weighed against `xs`'s length once on
  the way in: none shorter, the loop where they are as sure as `xs`; one shorter, the loop with theirs tested. Each
  version has a counter of its own, given back after, so that its steps write only its own places; a body that reads
  its counter only to index is a loop of the cell's place against where the array ends, with no counter at all. (So
  where the next cell goes is 0 for an array with no block: never above where its first cell is.)
- **Rows that grow** (`through`): the row's numbers taken from the outer arrays' cells at its index before what is done
  to it and put back after, the outer arrays themselves growing or not. **An array in a function that calls itself**:
  its numbers kept on the stack with the function's other variables around a call that may come back in, the array
  empty for the call, the block the inner call left given back after it.
- **Arrays of texts that grow** (`texts.ts`): each cell's text a block of a pool of 64 the size of a made text's, taken
  the first time a text is stored there and given back when the cell's text is let go of — popped, cut off, declared
  again; the pool is the payload's bytes, not a string of the map's (`data` on a template: the game's own table of
  strings names only its first 64 KB in 1.16.1). A cell's text in one side of a `?:` is read in that side.
- **Closures** (`held`): a variable a closure keeps is declared once, 0, as the program starts, and its declares are
  assignments — what a backend needs of it; the rest of closures is the front end's arrays and statements. Signals
  stand on both and are taken with them.

**The emitter, on the way** (every program, not only those with arrays that grow; the eudplib build's IR the same,
byte for byte, for all 112 probes):

- A variable written in a loop and read only outside it — a sum a print reads after the loop — is kept in its cell
  alone (routed), when its writes cost more across its places than refreshing them where they are read: not the
  program's emitter-made cells, nor what a called function names (its body is laid out outside the loops it is called
  from). `total += xs[i]` in a loop then reads the cell straight into the addition.
- A store's number holds a variable plus a constant itself (`xs[i] = xs[i] + 1` is no variable of its own for the
  sum), and a cell read goes straight into a field that adds a constant (its scratch cell starts at the constant). A
  store's value that is a sum of cells is stored as it is, and a cell at an index that is more than a sum read where it
  is. A variable of the emitter's own whose cell nothing reads is no place to fill: a read of a cell into a sum goes
  straight into the store's number.
- A copy of a variable that is never below zero and has a top (`VarDecl.top`) works out only the bits it can have.
- A trigger with no conditions that the walk only reaches by falling from one before it, with none either, is that
  one's actions after its own.
- A store of the cell itself plus a constant or a variable — `xs[i] += 1`, `hp[i] -= damage` — is that added to the
  cell where it is: one action, the cell not read.
- A variable a loop's body declares that nothing outside the loop reads — `for (const v of xs)`'s `v` — is folded as
  one of the emitter's own is (`VarDecl.scoped`): what is read into it goes straight to the one field that reads it, and
  its cell is left stale (step 15's map of variables is to say so).
- `emitBody` builds again when it is crowded: a write with more places than a trigger holds is copied after its reads,
  and an `if` in one trigger whose writes turned out not to fit is laid out as a branch (it was refused).

| `probes/own-growing-loops.ts`, 500 cells (lifted game, Remastered's weights) | Own | eudplib |
| --- | ---: | ---: |
| 500 pushes (frame 2) | **0.287 ms** | 1.504 ms |
| A: `for (i < xs.length) total += xs[i]` (frame 6) | **0.070 ms** | 0.115 ms |
| B: `for (const v of xs) total += v` (frame 10) | **0.079 ms** | 0.125 ms |
| C: `xs[i] = xs[i] + 1` at the loop's index (frame 14) | **0.033 ms** | 0.081 ms |
| 200 records pushed (frame 18) | **0.425 ms** | 0.789 ms |
| D: 200 records moved and aged, `for (const q of bs)` (frame 22) | **0.089 ms** | 0.126 ms |
| E: filtered in place, cut to its length (frame 26) | **0.618 ms** | 1.040 ms |

| `probes/own-growing.ts` | Own | eudplib |
| --- | ---: | ---: |
| A–B: pushes past several blocks, pops (frame 2) | **0.072 ms** | 1.189 ms |
| E–F: 500 arrays declared again, booleans, `u8` (frame 10) | **15.3 ms** | 30.2 ms |
| G–H: a `Map`, a `Set`, `filter`, `splice`, sorted (frame 14) | **0.532 ms** | 0.749 ms |
| I: a thousand pushes (frame 18) | **0.417 ms** | 0.795 ms |
| J: a thousand reads at an index that jumps about (frame 22) | **0.822 ms** | 0.969 ms |
| K: a thousand stores there (frame 26) | **0.719 ms** | 0.861 ms |
| L: a loop over a thousand, and pops to empty (frame 30) | **0.299 ms** | 1.010 ms |
| M: out of memory (frame 34) | **10.85 ms** | 30.85 ms |

| `probes/own-heap-values.ts` | Own | eudplib |
| --- | ---: | ---: |
| A: rows that grow (frame 2) | **0.469 ms** | 1.653 ms |
| B–C: arrays of texts that grow, given back, `split` (frame 6) | **10.0 ms** | 14.9 ms |
| D–E: closures; an array in a function that calls itself (frame 10) | **12.7 ms** | 14.9 ms |
| F: a signal (frame 14) | **0.021 ms** | 0.030 ms |
| G: a second program's array on the same heap (frame 22) | **0.219 ms** | 0.473 ms |

J and K are mostly `k = (k + 373) % 1000`: the index written from a remainder into the fields that hold multiples of
it, a bit at a time — the emitter's, not the array's (next: a remainder by a constant worked straight into its
target's places).

Arrays of a fixed length gained as much from the emitter's changes: `xs[i] = xs[i] + 1` over 500 cells 0.169 → 0.028 ms
(eudplib 0.213), a loop over three arrays of 200 as records 0.221 → 0.083 ms (eudplib 0.353). The other 22 own probes
print the same lines at the same frames, as fast or faster than before (`own-recursion`'s costliest frame 11.53 →
11.36 ms, `own-math`'s 1.343 → 1.329; `own-random` 124 → 67 KB).

Size: the heap is 1.2 MB of the payload wherever an array grows (eudplib's is the same). Beyond it, what the library
writes out where it is used — a `Map`'s, a `Set`'s, `splice`'s and `join`'s loops — copies variables bit by bit into
the fields that hold multiples of them: `own-growing` 3.41 MB against eudplib's 2.67, `own-heap-values` 7.5 against 3.8
(`own-growing-loops` 1.77 against 1.82).

Checked: the 27 rows against the simulator from their laid-out bytes, and every other row a map of our own takes (475
the same; the rest the game's own conditions and actions, which the walker does not run, and random draws);
`tests/emitter.test.ts` (pushes, pops, a length set, stores past the end, blocks given back, booleans and `u8`, a `Map`
and a `Set`, rows that grow, arrays of texts, closures, recursion, loops at a counter over arrays and records and a
shorter array, three programs running the one heap out where the simulator does); the three probes built both ways in
the lifted game, the same lines at the same frames; the 22 other own probes before and after; the IR the eudplib build
is made from, the same for all 112 probes as before.

- **Played in Remastered (2026-10-22):** `own-step9-growing`, `-loops` and `-heap` (built with `MAP_NAME`, so the lobby
  names each) printed every line word for word as the lifted game, in their groups four game frames apart; the
  out-of-memory line once, before M; the second program's line at game frame 22; no hitch seen on the 15 ms frames.

Found on the way, in both builds: a constant out of a `u8` / `u16` array's range — `bytes.push(300)`, `xs[i] = -9`,
`[300]` — was stored as its top (255 for −4, the simulator's `kept`), where the guide says below zero is 0 and a
variable's was already an error: now an error, "bytes is an array of u8 and each cell holds 0 … 255, not 300"
(`checkWidths` in `eud.ts`). And a `?:` with a cell of an array of texts in a side was refused in a map of our own.

*Open:* `rows[i].pop() ?? -1` is "Expected a number" in both builds (`ys.pop() ?? 0` of an array alone is taken); the
pool of blocks a run's arrays of texts take is 64 for each run, and runs out where the simulator, which counts texts
on the heap, does not. (The size, the remainders at J and K, and `q.x += q.dx`: the next section.)

### The emitter after step 9 (2026-10-22)

What step 9 left the emitter's, all for maps of our own only (the eudplib build's IR the same for every probe):

- **A remainder by a constant worked in the target itself** (`divideByConst`): a dividend never below zero and less
  than four times the divisor — a counter kept inside a ring, `k = (k + 13) % 50` — is written into every place of the
  target, then each step taken from every place where the target's cell holds that much: no scratch cell, and no copy
  of one into the fields that hold multiples of it, a bit at a time. `k = (k + 373) % 1000` is two triggers.
- **Two cells summed into a store:** `q.x += q.dx` — the cell plus another — is the other cell read straight into an
  addition to the cell.
- **A copy laid out once** (`expandCopies`, `layout.ts`): the same copy after several writes of a variable — the same
  places from the same cell — is one run of routings and bits after the graph, entered from each write with the place
  it goes back to set first: two triggers more a copy, every copy past the first a trigger instead of its expansion.
  (A refresh before a read is a copy of the places that read alone: one at each read, as before.)
- **An `if` whose test is a constant** — the library's `if (false)` around the branch of `splice` a call never takes —
  lays out the side it takes, alone.
- **Cells moved along an array** (`heap.ts`, `moved`): the library's loops that move cells by a gap — `splice`,
  `shift`, `unshift`, the three arrays of an array of texts at once — are the run time's `move`, walking the heap by
  where the cells are, one function for the map, when every cell they touch is inside each array (asked once on the
  way in); otherwise the loop as written, its reads and stores the arrays' own functions (a read past an end 0, a store
  at the length a push).

| Lifted game, Remastered's weights | Step 9 | Now | eudplib |
| --- | ---: | ---: | ---: |
| `own-growing` J: a thousand reads at `(k + 373) % 1000` | 0.822 ms | **0.352 ms** | 0.969 ms |
| `own-growing` K: a thousand stores there | 0.719 ms | **0.258 ms** | 0.861 ms |
| `own-growing-loops` D: 200 records moved and aged | 0.089 ms | **0.064 ms** | 0.126 ms |
| `own-heap-values`, the map | 7.47 MB | **5.91 MB** | 3.81 MB |
| `own-growing`, the map | 3.41 MB | **3.32 MB** | 2.67 MB |
| `own-made-texts`, the payload | 1.41 MB | **1.02 MB** | (the map 1.1 MB) |
| `own-jsx-texts`, the payload | 795 KB | **564 KB** | |

Every other frame of the three step 9 probes as before or faster; the 22 earlier own probes the same lines, as fast or
faster. Checked: `tests/emitter.test.ts` (a counter kept by a remainder, read and stored at; moves along arrays of
numbers, booleans and texts for `shift`, `unshift` and `splice`, both ways); every ledger script a map of our own takes,
against the simulator; the probes in the lifted game.

What is left of the size: the regions are cell triggers, 72 bytes a cell — the heap's 1.2 MB as eudplib's, the
closures' seven arrays of 1,024 cells (0.5 MB), and a function that calls itself's stack, as deep as the setting
(1,024 calls of `build`'s seven cells: 0.5 MB, where eudplib's stack is four bytes a cell, read a bit at a time). Of
the triggers, the copies a routed variable's reads refresh are a bit at a time into every field that holds a multiple
of it, one at each read: a cell for each multiple kept beside the variable would make them routings (to weigh: each
write a few actions more).

### Units on our own backend (2026-10-22)

Step 10 (`compiler/backend/units.ts`, a pass of its own before the heap's, as `texts.ts` and `heap.ts` are). Step 10 is
done: 99 of 99. A unit an event gives (`on.created` and the rest) is step 11's row, as the tasks that listen are; a pick
near the mouse (`underMouse`) is step 12's, with the input.

- **A unit is two numbers** of the program's: the EPD of its record in the unit table (0: none) — what a condition's
  player field and a Set Deaths' destination take as they are — and the uniqueness byte its place had when the unit was
  taken. A unit kept in a variable, an array or a call's parameter or result is both; one there by construction — a
  loop's turn, a pick in the statement that made it — is its EPD alone, and its byte is read only if it is kept.
  Before a kept unit is used, one trigger of four conditions asks that it is there still: the EPD, a sprite, an order
  other than Die, the same uniqueness byte (the Python side's `when_alive`).
- **A unit's numbers are read through the current player**, as eudplib reads: the pointer written once at the dword
  the number is in, the read's conditions on player 13, the pointer given back to the program's own player. A read in
  place would make each of its conditions — 24 for hit points — a place of the unit, which every write of the unit
  moves. Hit points and shields as the game shows them (a started point counts), energy a byte of its word, the most
  hit points and shields from units.dat at the unit's type. A flag is one condition where it is. A write is one masked
  Set Deaths, stopped at the field's top as the simulator stops it; hit points of 0 kill.
- **Verbs** as the Python side's: kill and remove are the order Die (remove with the user-action flag eudplib sets);
  damage and heal in the game's own 256ths, at 0 dead, up to the type's most; an order through a location made a box of
  four pixels around the unit for the one action and put back after; locate a location centred on the unit; give
  eudplib's `cgive` — the owner's byte, the unit out of its player's list and into the new one's after its first
  unit, the pointers read as EPDs (the two low bits left out). `select()`: on that player's computer, the selection's
  twelve slots and the panel's flag, and a Select command of the units' tags written a byte at a time into the game's
  queue of commands at its length, when it has room.
- **A loop or a pick walks the unit table** oldest first, as the Python side's `scan`: place 0, then 1,699 down. It
  walks down to the lowest place the game has ever handed out, a cell for the map (`UNIT_END`, a global as the heap's
  are): the game hands the places out from a list whose never-used places are always its end, in order (scm-sim's
  `docs/specs/unit-lists.md`, section 3), so that place only moves down, and each walk moves it past the places below
  it that are no longer all 0 (a sprite, a position or a uniqueness byte) — one trigger in a frame where nothing new
  was made. Nothing is counted on the way: eudplib's walk counts the units it meets against the game's count of
  places in use, a trigger and a read of the record at every place. A turn is the loop's test, the filter asked in one
  trigger — a sprite, the owner, the type, inside the location, with the order asked only of what it lets through —
  and the step down, laid out where the test is gone back to. Two places a turn when the body is small and no
  `continue` of its own reaches the loop: the test and the step are then paid once for two. Place 0 is a turn of its
  own ahead, read at its constant address (its `break` ends the walk, its `continue` goes on to the loop).
- **A pick:** the first unit stops the walk; the nearest asks each unit, through the current player, whether it is
  inside the box |dx|, |dy| < the nearest so far — one trigger — and measures only one inside (the box's sides and the
  centre kept in every place they are read, `everywhere`; what a measure writes kept in one cell each, `routed`, so
  that a unit's x is not copied into every place it reaches); one at random counts, draws and walks again.

| Lifted game, Remastered's weights (`probes/own-units.ts`, 193 units) | Ours | eudplib |
| --- | ---: | ---: |
| W1: every unit counted | **0.021 ms** | 0.040 ms |
| W2: a player's Marines among them counted | **0.024 ms** | 0.046 ms |
| W3: a pick that finds none, the whole table walked | **0.024 ms** | 0.044 ms |
| W4: every Zergling's hit points added up | **0.089 ms** | 0.293 ms |
| W5: the nearest Zergling (115, all in one cluster) | **0.298 ms** | 0.333 ms |
| C–D: a pick's fields read, a location on a unit, a loop in it | **0.085 ms** | 0.217 ms |
| E–F: writes, damage, heal, two units compared | **0.035 ms** | 0.075 ms |
| K–L: a function finding the weakest unit, eight random picks | **0.224 ms** | 0.497 ms |
| the map | 2.86 MB | 1.82 MB |

What a walk costs now, place by place: about 85 ns (every unit) to 105 ns (a filter of two) against eudplib's 190 to
230 — the filter's trigger (the record's first read in a trigger 19.6 ns, each more 12.3) and the step (each condition
that reads the record is a field the step moves on, 10 ns). What is left is in the ledger's *Open* list.

Checked: `tests/emitter.test.ts` ("a map of our own, units": loops with every filter, a `break` and a `continue`, fields
and flags, `first`, `nearest` and none, writes, damage and heal by points and by a share, kill, arrays and kept units —
the payload walked from its bytes over a unit table laid out as the game's, against the simulator); the probe both
ways in the lifted game, every line the same and "ok".

Played in Remastered (2026-10-22, recording 18.56.36): all 19 lines word for word and in order, W's counts the lifted
game's (193 units, 3 Marines, 115 Zerglings), T about 4.2 s after the first group; the Marine ordered away walks off, the
one given to Player 2 is shot by Player 1's own, two Marines are in the panel after `select()`, the walked Marine ends
at the right of the row; no hitch.

### Errors on our own backend (2026-10-22)

Step 11, part 1 (`compiler/backend/errors.ts`, a pass before the texts'; the emitter's `try`, `throw` and `handler`).
The ledger's rows of errors are taken, 12 of 12 (six added for what they did not reach: an error up through a function
that calls itself, a stack that runs out caught, `finally` on a `return`, a class's own field and `name`, `e.stack`, an
uncaught error thrown in a called function). The two rows of a task's error awaited wait for the tasks (part 2).

- **What the front end does already** (B4): before a `throw` it puts the error in flight — its class's code into
  `Program.errors.thrown`, its message into `message` — copies `finally` before every way out, and makes a program's
  body a `try` whose `catch` is `uncaught`. `errors.ts` writes out what the emitter would need texts for, before the
  texts are lowered: the line each error is thrown at into a variable of the program's (one thrown again keeps it),
  `uncaught` as the print the Python side makes ("TrigScript: uncaught RangeError: …, line N." in red, and the code
  back to 0), and for a program with a function that calls itself, a function that sets the RangeError of a stack
  that ran out.
- **A throw is a jump**: to the `catch` of the nearest `try` around it. In a called function with no `try` around it,
  out of the function: one that never calls itself goes out through a trigger of its own for errors, whose next
  pointer each call points at where an error goes from that call, in the trigger that sets where it goes back to — so
  nothing is looked at on the way back, where eudplib looks at the error in flight after every call of a function
  that may throw. When every call names the same place, that trigger is given it when the map is built, and the calls
  set nothing. A function that calls itself goes out from its end, as a `return` does: each call takes its frame back
  and then looks at the error in flight (a frame keeps what a `catch` after the call reads, too). A `try` costs
  nothing while nothing is thrown.
- **A stack that runs out throws a RangeError** ("Maximum call stack size exceeded", at the line of the call), as
  JavaScript, the simulator and the Python side's build do; a map of our own stopped the program there before, and
  still does in a program that neither throws nor catches.
- **What only an error goes through is cold**: statements that end in a `throw`, and a `catch`. What they read of a
  variable is refreshed from its cell just before it is read, as a routed variable's is, and is never a place of it
  that every write keeps. Without it, a message made from a parameter cost every call of the function an action and a
  copy (about 75 ns), and each throw wrote the error's code and its message's lengths into every place a `catch` read
  them from (about 90 actions a throw in the probe). The payload went from 1.88 MB to 1.21; a throw from 11.4 µs to 8.7.
  A loop is never cold, its test and its body: it may turn many times on an error's way too (`while (alive()) { … }`
  and a `throw` after it, the whole body of a program, laid out its reads refreshed at every turn before).

| Lifted game, Remastered's weights (`probes/own-errors.ts`) | Ours | eudplib |
| --- | ---: | ---: |
| A–B: a throw caught, classes told apart, messages made while the game runs | **0.211 ms** | 1.492 ms |
| C–D: thrown again, `finally`, out of called functions | **0.067 ms** | 0.125 ms |
| E–F: up through a function that calls itself; a stack run out at 1,024 calls, caught | **0.611 ms** | 2.412 ms |
| W1: 300 calls of a function that may throw, none thrown | **0.183 ms** | 0.208 ms |
| W2: 100 errors thrown in a called function, each caught (a number in the message) | **0.052 ms** | 2.846 ms |
| W3: an error up through 40 frames, four times | **0.087 ms** | 0.364 ms |
| W4: 200 turns through a `try` with a `finally`, one in two left by `continue` | **0.029 ms** | 0.058 ms |
| the uncaught error said | **0.023 ms** | 0.057 ms |
| the map | 1.52 MB | 1.05 MB |

W1 is where the call is, not the error: the error costs one action a call. C–D, W2 and W3 are since a message is made
where it is read (2026-11-08; 0.080, 0.875 and 0.095 ms before). What is left is in the ledger's *Open* list.

Checked: `tests/emitter.test.ts` ("a map of our own, errors": try and catch, the classes and a field, a rethrow and
`finally` on every way out, out of called functions and a function's own `try`, uncaught, through recursion and its
frames, the stack run out — and every one of the ledger's scripts of errors — the payload walked from its bytes against
the simulator); the 30 scripts of `tests/errors.test.ts` a map of our own takes, the same way (once, not kept as a
test); the probe both ways in the lifted game, every line the same at the same frame and "ok".

Played in Remastered (2026-10-22, recording 20.07.15): all 10 lines word for word and in order, the uncaught error in
red and nothing after it; the groups 2, 2, 4, 18 and 2 game frames apart, as in the lifted game — the frame a stack runs
out 1,024 calls deep and the frame of 100 throws among them; no hitch.

### Tasks on our own backend (2026-10-22)

Step 11, part 2 (`compiler/backend/emit.ts`: `planTasks`, the coroutines, `start`, `cancel`, `parallel`, `tasks()`, the
tasks' turn). The ledger's rows of tasks and of `Promise.all`, `race` and `any` are taken, 23 of them — 35 of step 11's
50; the 15 left are the `on.*` events, part 3.

- **A coroutine** is the program, a task's slot or a branch of a `Promise.all` or `race`: a trigger that wakes it —
  "the map's count of frames has reached W: go to R" — whose W and R its sleep writes. The program's is its run's
  `@wake`; a slot's and a branch's are triggers of their own, passed by as done while nothing runs in them (the walk
  skips a trigger whose done flag is set before its conditions, at about 40% of an empty trigger's cost).
- **The map's count of frames** (`@now`) is one more each pass (`@run`). A sleep copies it, plus its frames, into its
  wake: one copy, where the program's sleep read the game's tick a bit at a time (32 triggers, about 0.5 µs; now about
  70 ns, for every program).
- **The tasks' turn** follows the program's turn, and the program's wake when it does not hold: each start's slots in
  the order of the starts' numbers, as the simulator orders them; when a task can start one, round again while one
  was started, for it to have its first turn in this frame too. A task outlives its program.
- **A start** that can run only once — in no loop, nowhere twice, in no task of more than one slot — has one slot,
  always free when it runs: its arguments go straight into the task's parameters. One that can run while its tasks do
  has its `max` of slots, each with its own copy of the task's body and variables (the variables the simulator swaps):
  it finds the first free slot, says once in red that none was when all run, and the task's number is
  `slot | task << 8 | generation << 16`, as the Python side's. `running` is a number one slot's number is; `cancel`
  switches that slot off where it waits.
- **`Promise.all` and `race`**: each branch a coroutine with a trigger of its own, all due as the statement is
  reached and run in order; then the coroutine around sleeps a frame at a time and runs those still running, until
  all have ended — or one has, a race, which goes on from that branch's end with the others switched off.
- **A task's error**: the front end's `catch` around every task's body (the error noted in the slot for an `await` of
  it, or said) reads the task's number and nothing of the task's, and is laid out once, a function each task calls
  with its number; an uncaught error is said through one function too. A probe with two starts of sixteen slots was
  19.8 MB before, 1.37 MB after (eudplib's 2.05). An array of texts longer than 64 cells — the errors' messages, a
  cell a slot — takes a cell's block from the pool the first time it holds a text, as an array that grows does.
- **Found on the way:** a loop's test was split into what nothing in the loop writes, tested once on the way in — but
  while the loop sleeps a task may write it (`await t` is `while (t.running) sleep(1)`): a loop that sleeps tests its
  whole condition each turn. A slot's number is worked out from its generation into places, which only a write sets:
  the slot's variables are declared as the program starts.

| Lifted game, Remastered's weights (`probes/own-tasks.ts`), µs a frame | Ours | eudplib |
| --- | ---: | ---: |
| W1: sixteen tasks asleep, none waking | **0.7** | 40.2 |
| W2: sixteen tasks awake every frame, a little each | **3.9** | 90.4 |
| sixteen tasks started in one frame | **10.0** | 141.5 |
| W3: the program asleep a frame at a time (the sixteen asleep beside it) | **0.9** | 40.4 |
| W4: four branches of a `Promise.all`, each asleep a frame at a time | **1.0** | 41.0 |
| A: a task awaited, `running`, a task cancelled | **1.0** | 7.8 |
| F: a task's error caught where it is awaited | **20.7** | 55.2 |
| the first frame | **23.1** | 1,084.1 |
| the map | **1.37 MB** | 2.05 MB |

A task's turn costs about 0.2 µs (W2, less the frame around it) against eudplib's 3.1: its variables are its slot's
own, no swapping; a slot asleep 13 ns a frame, a free one less. What is left is in the ledger's *Open* list.

Checked: `tests/emitter.test.ts` ("a map of our own, tasks": every row of `ledger/tasks/`, `music.loop`, `ui.lines`, a
program for every player with tasks, and cancelling, slots and their numbers, a task started from a task earlier and
later in the turn, branches inside a task and a race inside a branch, errors in tasks — the payload walked from its
bytes frame after frame against the simulator, every text at its frame); the probe both ways in the lifted game, every
line the same at the same frame and "ok".

Played in Remastered (2026-10-22, recording 20.57.34): all 9 lines word for word and in order, "did not start" in red;
each group at the lifted game's frame (2, 14, 22, 29, 40, 43, 47, 75), the frames where 32 tasks start among them; no
hitch.

### Unit events on our own backend (2026-10-22)

Step 11, part 3 (`compiler/backend/units.ts`: the events pass's handler and the loops over what it found; the emitter's
`watch`; the pass before the run's `@wake` in the layout). The ledger's 15 rows of `on.*` are taken: step 11 is done,
50 of 50.

- **The map's events pass**, once for the map before every program's turn (laid out by the first program with events,
  for what all of them loop over), is a watch of the game's unit places: a trigger for each, whose conditions read the
  place's record where it is against what the trigger saw there last, its own conditions' numbers — the uniqueness
  byte, and as the events need them whether the unit is alive or its order, and its type. A place as it was is that
  one trigger: its conditions hold, and its two actions put the trigger before it back and go on to the next. One that
  changed goes to its stub (the record's EPD, where the trigger's numbers are, where to go on) and to the handler, laid
  out once: a unit of another uniqueness byte that is alive came on, the one seen alive and alive no more died, one
  that took up another order or turned into another type did; and what it sees now goes back into the trigger's
  numbers.
- **A place whose unit is dead or gone is watched by its uniqueness byte alone:** the handler writes 0 into the kind of
  the trigger's second condition, and the game reads no further (48 ns a place against 60 for one alive). Every unit
  dies through the order Die, its sprite still there, and the game hands a place's first unit a uniqueness byte above
  0, so the sprite is not watched.
- **The places are walked newest first**, as the simulator hands on the units it had seen before: from the place the
  game will hand out next (the boundary) up to place 1 699, then place 0. The game hands places out in that order and
  never-used ones last, so the boundary only moves down: when the handler sees it handed out, the walk starts at the
  next one from then on, and goes on from there in the same frame. So units made in one frame come in the order they
  were made where nothing was in their places before (the simulator always), and by their places where something was.
- **A listener** is a task that loops over what the pass found, as the front end writes it; a handler that waits starts
  a task for each unit it is handed. What was on the map before the first pass is not handed on: a listener sleeps a
  frame before it first looks (eudplib's build is the same).
- **Built first, the eudplib build's way:** walking the game's lists by their pointers. A record cost about 3.2 µs a
  frame against eudplib's 1.9 (the pointer read a bit at a time and copied into the places that read it): 46 units
  dying cost 146 µs a frame against 89, and `on.order` 221 against 164. It was replaced before the merge.
- **Found on the way:** an action whose number is a place is found by its index in its trigger, counted over the
  trigger's actions — a write before it in the same trigger moved it. A unit's place in a task's call (`start`) was
  rewritten as an expression, not as statements. An empty trigger whose next pointer is written must be kept.

| Lifted game, Remastered's weights, µs a frame (`probes/own-events.ts`; without `on.order` beside it) | Ours | eudplib |
| --- | ---: | ---: |
| nothing coming or going, `on.order` among the events | **7.2** | 164 |
| forty-six units dying, `on.order` among the events | **9.0** | 224 |
| forty units made / killed in a frame, `on.order` among the events | **227 / 228** | 506 / 528 |
| without `on.order`: forty-six units dying | **8.7** | 89 |
| without `on.order`: forty units made / killed in a frame | **188 / 180** | 248 / 392 |
| without `on.order`: nothing coming or going, about 80 places handed out | 6.7 | **5.1** |
| without `on.order`: the same, 128 places handed out | 9.3 | **5.2** |
| the first frame (the listeners started) | **249** | 1,272 |
| the map, `on.order` among the events / without | 1.96 / 1.84 MB | **1.78 / 1.27 MB** |

eudplib's build without `on.order` looks at its lists' heads alone when nothing comes on and nothing is dying: on such
a frame it is ahead, by 60 ns for each place the game has handed out (Open, below). Every other frame is ours.

Checked: `tests/emitter.test.ts` ("a map of our own, unit events": a unit table laid out as the game keeps it, changed
between frames — a unit handed out, an order taken up, a type changed, a unit dying in a fight, its place handed to
another — the payload walked from its bytes frame after frame, each line at its frame; a handler that waits, a task
each); `probes/own-events.ts` and the same without `on.order`, both ways in the lifted game, every line the same at
the same frame and "ok".

Played in Remastered (2026-10-22, recording 21.59.29, the lists' build): all 7 lines word for word and in order, each at
the lifted game's frame (2, 4, 6, 12, 15, 29); the Marines made and killed as the script says; no hitch.
Played again as merged, the watch (2026-10-22, recording 22.58.21, `own-step11-events-watch.scx`): the same 7 lines in
order at the same frames, to the video frame; the Marines made and killed as before; no hitch. (The lines would be the
same if Remastered read past a condition of kind 0, only slower: what a dead unit's place costs there is not measured
yet.)

### Input on our own backend (2026-10-23)

Step 12 (`compiler/backend/input.ts`, the emitter, the layout, `scripts/build-own.mts`): the keys, clicks, the mouse,
typed lines and `sync()` carried between the players' computers by the map itself, in place of chatEvent and MSQC.

**What the command dispatch says (the lifted game, 2026-10-23).** What a map can carry from one computer to all of
them is a game command: the game sends each player's commands to every computer in turns and runs them in step, so
whatever a command leaves in the game's memory is the same everywhere. Each command of the dispatch (0x05–0x5C,
`ledger-tables.md` §7) was queued in the lifted game and the memory diffed a frame later, for the trace it leaves and
what else it does:

- A queued command runs two frames later (one turn of latency alone); several queued in one frame run in that one
  turn, in order, before the frame's triggers — so a Select, an order and a Select putting the selection back all land
  together, and nothing of the player's can come between them.
- **Select** (0x09, up to 12 unit tags) writes the player's command selection (`0x6284E8 + 48 × player`, every
  computer's, readable in Remastered). Of units the player does not own only the first is kept, and none of them beside
  own units: a carrier has to be the sender's.
- **Hotkey** (0x13, set group g) copies that selection into the player's group (`0x57FE60 + 480 × player + 48 × g`,
  12 tags of 16 bits, readable and writable in Remastered). A carrier that clobbers a control group was weighed and
  put aside: it would have to be saved and put back around every send.
- **Right-click** (0x14) on a point does nothing to a unit whose dat entry has no right-click action — which is what
  MSQC's carrier has; MSQC's "right-click" is a **targeted Move** (0x15, order 6): the handler writes the point into
  each selected unit's order target (`+0x58`, read and write allowed in Remastered) that same frame, and the movement
  code copies it into the waypoint (`+0x10`, MSQC's cell) the frame after. The point is clamped to the map: x in
  `[1, W − 2]`, y in `[1, H − 34]` (W and H the map in pixels); a point outside the map is dropped. Two Moves to one
  unit in one turn leave only the last.
- **Minimap ping** (0x58) reaches only computers allied to the sender; **vision** (0x0D) and **alliance** (0x0E) are
  4 and 8 bits of players who are not there, and a turn keeps only the last; **chat** (0x5C) is 78 bytes and a line on
  everyone's screen. Nothing carries bits to every computer and does nothing else: the carrier is a unit, as MSQC's.

**The channel.** For each human player, a ring of hidden units of theirs — the carriers — and a cursor at each end.
A send is a Select of the next carrier and a Move to a point; the point is the value (`x − 1 + (W − 2) × (y − 1)`:
`B = floor(log2((W − 2)(H − 34)))` bits, 21 on a 64×64 map, 23 on 128×128, 25 on 256×256; MSQC's `val` is 22 on
128×128). A value arrives in the carrier's `+0x58`, 0 when nothing has (a sent x is never 0). Every computer, before
the programs' turns, reads each human's ring from its read cursor, takes what arrived in order, writes 0 back and
moves the cursor on; the sender keeps its write cursor and never has more in flight than the ring holds (its own
computer reads its ring like any other, so it sees what has landed). A turn that brings several frames' sends keeps
every one — MSQC's one carrier per value kept the last, which cost S2 its key presses and the Python side a bank of
held keys and a grace. Two rings: **points** (the mouse, raw, one send a frame when it moved) and **messages**,
each a header and then raw values the header counts: a **state** (one packet: a bit a key the programs read, then the
three mouse buttons; sent when it changed, paid out one a frame on arrival, so a key is held for as many frames as it
was down, and a press is the frame its bit came on), a **sync** (the slot, then the value), a **line** (the pattern, then
its captures). After a frame's sends the player's own selection (`0x6284B8`, this computer's) goes out as a Select, as
MSQC's `RestoreSelUnits` does, so their orders go on reaching their units.

**The carriers** are made at the first frame, on every computer alike: the chosen type's dat entry patched as MSQC's
(the Command Center's flingy so it cannot move, 1×1, no weapon, no sight, no right-click), the units created in
transit — hidden, and selectable — through a unit-properties slot the build writes, given to Player 12 so they are in
no human's list (no supply, score, Command or Bring of theirs), and their owner byte put back to the player's so a
Select and an order of that player reach them. Their records' EPDs and tags are kept in cells of the map's. The type
is the Valkyrie unless the map uses it, in which case the build takes the first type the map's units, triggers and
script never name. A carrier the map kills is made again.

**What the map gives up**, against MSQC's location, Valkyrie entry and Player 12 units: one unit-properties slot and
one unit type's dat entry (chosen so the map does not use it), the scratch location the own backend already keeps for
orders, and `ring × humans` hidden units of Player 12's (6 a human for messages, 6 more where the mouse is read) at
the map's top left corner. No location for the mouse: `mouse(p)` is a value.

**Reads on the sender's computer**, as MSQC's and chatEvent's: the key bytes (`0x596A18`) unless a line is being
typed (`0x68C144`), the buttons (`0x6CDDC0`), the mouse on the screen (`0x6CDDC4`) and the screen on the map
(`0x62848C`); a typed line from the text lines (`0x640B60`, the ring's position at `0x640B58`), the line beginning with
this computer's player's name, matched against the programs' patterns there and sent as its number and values. The
test harness (`GameSim`) already types through the game's chat command and writes keys and the mouse where the map
reads them: nothing of it moves. The simulator keeps its model (a value arrives the frame after); a built map's trip
is two frames in the lifted game where MSQC's was five.

**The passes.** The receive pass joins the events pass before the programs' turns; the send pass is a block of its own
after the last run's end (`Graph.after`, the layout's `@after`), so a `sync()` sent in a frame goes out that frame.
`syncSend` puts its value in a pending cell the send pass takes; `input` reads are reads of the map's cells; `select()`
and `local.selected` were step 12's too and are taken with it. `underMouse(p)` is the pick nearest to the point.

**As built, part 1 (2026-10-23, branch `input`).** `compiler/backend/input.ts` (the plan, the reads rewritten, the
receive and send passes, the carriers' first frame), the emitter's and the layout's `after` block (`Graph.after`,
`AFTER_END`), `units.ts` (`local.selected`; `underMouse()` as the pick nearest the kept mouse; every walk of the
table passing the carrier type over), `own.ts` (`OwnMap` from the build: the humans, the map in pixels, the slot, the
type), `scripts/build-own.mts` (the slot written in transit through the editor's own code; the type the Valkyrie
unless the map's units or triggers name it). Not yet in part 1: typed lines; a carrier the map kills is not made again.

- **Tests** (`tests/emitter.test.ts`, "a map of our own, input"): the harness plays the game's side — Give Units puts
  a human's carriers at the head of Player 12's list, the key bytes and the mouse are written where the map reads them,
  and what the send pass queued is read back as the game would run it two frames on. Keys go out the frame they
  change and arrive two frames on; a key held 3 frames is held 3 frames; the mouse goes out when it moves, on its own
  ring; a click is the frame the button came down; `sync()` resolves two frames on, two values together; a program
  for every player reads each player's own keys.
- **The lifted game** (`probes/own-input.ts`, keys, the mouse and clicks written at set frames by a runner): every
  line as the script says — `sync 0 1048574 12345 67890 ok` (the smallest and the largest value a point carries, exact),
  a press 2 frames after the key, "held 5 frames" for a key down 5 frames, the click at the pixel, a right-click on a
  Marine found and one on bare ground not, two 1-frame taps two presses. The same script through eudplib and MSQC: the
  sync 6 frames later than ours, "held 7 frames" for the 5 (the bank's grace), the click at 320,2864 for 300,2600 and
  "moved 2 times" for 4 (MSQC's mouse through its location), the two taps one press (the grace again).
- **Sizes and costs:** 12 carriers a human with the mouse read, 6 without; the probe's payload 2.14 MB (eudplib's
  0.8: the own build's size is step 14's business). The passes are not weighed yet.
- **Found on the way:** the emitter folds a sum whose terms are bit-slices of one read and a negative constant wrongly
  (`(v & 0xffff) − 1 + ((v >>> 16) − 1) × 1024` came out as `v_low − 65536 + …`: the constant's high half went into
  the sliced copy); the decode is written as separate steps, and the fault is in the Open list below.

**As built, part 2 — typed lines (2026-10-23, branch `input`).** A line is read where it was typed. The game shows every
line in its thirteen text lines (0x640B60, 218 bytes each) as `name:\x07 text`, and moves the byte at 0x640B58 on
with each (the next slot: 10 at the start of a game and wrapping at 11 in the lifted game — the modulus is not leaned
on, only the change). The send pass, on this computer's player's turn, reads that byte; when it has moved, it looks
through the thirteen lines for one beginning with the player's name and `:\x07 ` (the prefix read once at the first
frame from the player table, 0x57EEEB + 36p, into cells), copies the text after it into cells, swaps the two bytes
after the colon (chatEvent's mark: `name: \x07text` shows the same and is not found again), and matches the text
against the patterns in the order the programs read them: written text byte for byte, `{n}` as digits kept to what a
point carries, `{k:ore|gas}` by a hash of the word to the next space and `{u:unit}` by a hash of the rest of the line
(`h = h × 31 + byte`, capitals as small letters, as the Python side's) found among the unit names' hashes in rising
order by halves (a table of 455 names in cells with values, from the compile's `unitNames`). The first pattern that
fits the whole line is kept as a pending line, and goes as a *chat* message of the ring: a header (kind 2, the
pattern's number) and then its values, all or none (the ring needs room for every packet, and the queue too — the
packet's room check now covers the whole message, which the sync's needed as well). On arrival a pattern's flag is up
for a frame, and its values are in cells of its own, so `chatted()` is a cell read and `on.chat` the same test in a
loop. One matched line a frame is sent (a person types one at a time); the three addresses are read-allowed in
Remastered's emulator (0x640B58 "read back"), and the line's bytes write-allowed, so the mark is kept there too.

- **Tests:** "a typed line is matched where it was typed and arrives as its pattern and values, two frames on": the
  harness shows lines as the game does (the name "oracle", the ring's byte 10 wrapping at 11) — `-help`, `-give 5000
  gas`, `-spawn Terran Marine`, `-give 99999999 ORE` (1,048,575), `-spawn zerg zergling` (37), `-ping 7` through
  `on.chat`; `hello there`, `-give x ore` and `-spawn nothing of the kind` match nothing; fourteen more lines after the
  ring went round each arrive once.
- **The lifted game** (the probe's runner typing lines through the game's own chat command): both builds print the
  same eight lines on the same frames — ours and eudplib's chatEvent+MSQC alike, two frames after the line shows.
  The probe's payload 3.08 MB with the four patterns and the name table (2.14 without).
- The ledger: step 12's 5 chat rows and `on.chat` taken; **26 of 26**.

**Played in Remastered (2026-10-23, recording 10.29.27, single player).** Every line of the sheet as expected: the
sync corners, presses two frames on, clicks at the pixel (the corner click at 87,65), `underMouse()` a Marine and
the Command Center, `local.selected`, two quick taps two presses, the Marines moving on right-clicks with the
selection kept, no stray unit, no error — and every typed line: `-help`, `-give 42 gas`, `-spawn Terran Marine`,
`-ping 7` through `on.chat`, `hello there` nothing, `-give 99999999 ORE` as 1,048,575, `-spawn zerg zergling` as 37,
and thirteen more `-help` each answered at once as the text ring went round, the typed line showing unchanged after
the mark. So the text ring's byte moves in Remastered too. **One fault:** a hold of F7 of about a second gave "F7
pressed 2, held 17 frames before" during the hold — Remastered's key table drops a held key for one frame when the
key begins to repeat (MSQC's grace hid this). Fixed: the send pass keeps a bit up through one frame it reads down
when it was up the two frames before (`@in.raw1`, `@in.raw2`), so a release goes one frame late and a one-frame gap
is passed over; a tap of one frame is still one frame. The probe's "held 5 frames" reads 6 now; a hold of three
seconds is the re-test. A chat line stays on screen longer than a printed line in Remastered (older `-help` lines
stood alone while their answers had faded). **Re-test played (recording 10.44.13):** a hold of F7 one press and
"held 56 frames", two quick taps two presses, `-help` answered. Step 12 played out.


### The map's own triggers on our own backend (2026-10-23)

Step 13 (`compiler/backend/own.ts`: `OwnTrigger`, the records with the players whose lists hold a copy;
`compiler/backend/layout.ts`: the chains after each player's entry, the gate turned around; `scripts/build-own.mts`;
the start-up's current player). The ledger's 13 rows of `trigger()`, its options and `hyperTriggers()` are taken: step
13 is done, 13 of 13.

- **The map's own triggers are the game's own nodes in the payload.** The map's TRIG section (as the editor holds it
  before the script's records go in) and then the script's `trigger()` records, in order, each copied once for every
  player whose list the game would copy it into — the slots named, All Players, a force, among the players the map
  gives a human or a computer (a trigger for a player not in the game runs for nobody, as in the game). A copy is laid
  out as a node of the game's — its conditions and actions byte for byte as the TRIG section would hold them, its
  texts and sound files put among the map's strings, its execution flags as written — stacked as the graph's triggers
  are, and chained: the player's entry sends the walk to the first copy, each goes on to the next, the last to the
  player's gate. The game runs them as it runs a TRIG section's: a trigger that is not preserved is switched off once it
  has run, a Wait holds it in the player's wait slot and the walk goes on, a disabled trigger, condition or action is
  passed over. The TRIG section holds the start-up alone, as before.
- **In eudplib's order.** The gate is turned around: it lets the walk into the programs when every player *after* this
  one has an empty list, so the programs run from the last player's list still there — after every player's own
  triggers, as eudplib's build runs them (its RunTrigTrigger at the top of each frame, the programs after). Each
  player's copies run in their list's walk, so the current player is theirs; a copy of Player 2's that reads what
  Player 1's set in the same frame sees it.
- **Hyper triggers are left out.** A map of our own goes through its triggers every frame as it is (`@stop` sets the
  game's wait between passes to 0), and under that pass the game holds a list with hyper triggers in it to every second
  frame (measured in the lifted game with the probe's triggers as a plain classic map: passes on the odd frames, `Wait`
  counting 84 ms a pass; eudplib's build with `hyperTriggers()` in the map is held so too). The build's line says how
  many it left out.
- **Found on the way.** (1) The start-up left the current player at the EPD it wrote through, and the first frame's
  chain ran with it: the `Wait` took a wait slot that was nobody's and ended at the next pass. The start-up's last
  trigger now puts the current player back to the player whose list it is. (2) A `deaths(P2, units.TerranGhost)`
  read gave the current player's Marines: a deaths cell 12 to 26 dwords in is a player group's number as a player
  field (Open, above); such a cell is now asked as the game's own Deaths condition of that player and unit. (3)
  eudplib's build runs a trigger whose Disabled flag is set; the game does not (the classic map, the lifted game):
  ours follows the game.

| Lifted game, Remastered's weights (`probes/own-triggers.ts`: eight triggers of the map's own beside a program) | Ours | eudplib |
| --- | ---: | ---: |
| a quiet frame (the triggers walked, the program asleep) | **0.4 µs, 10 triggers** | 3.3 µs, 111 triggers |
| the first frame | **6 µs** | 1,082 µs |
| the map | 60 KB | **54 KB** |

Checked: `tests/ownGame.test.ts` ("a map of our own, the map's own triggers": the players a record is copied for;
each copy's bytes against `encodeTriggers` of the record, its flags, the chain's next pointers, the gate's conditions);
`tests/emitter.test.ts` (the same, walked from each player's entry frame after frame as the game walks the lists — a
trigger not preserved switched off after its run, Player 2's copy of an All Players trigger seeing the switch Player
1's set the same frame, the program after every player's triggers; a player not in the game left out); the ledger;
`probes/own-triggers.ts` both ways in the lifted game: every line "ok" and at the same frame as eudplib's build without
`hyperTriggers()` — but E, where eudplib runs the disabled trigger — and as the same triggers in a plain classic map.
Played in Remastered (2026-10-23, recording 12.37.25, `own-step13-triggers.scx`): all ten lines in order, each "ok";
the first two groups on screen as the view fades in, D 10 game frames after them, G one after D, A2 31 after D — the
lifted game's spacing to the frame; a clean quit. Remastered runs the payload's nodes as its TRIG section's: a Wait in
the player's slot, a trigger switched off after its run, a disabled condition passed over, a disabled trigger not run.

### The watch's gate (2026-10-23)

Step 11's one loss to eudplib closed (`compiler/backend/units.ts`: the handler marks what it found; `compiler/backend/emit.ts`,
`watch`: the gate and its numbers read again). When a program's events are `created`, `died` and `killed` alone — no
orders, no types, which change with nothing else of the game's to show for it — the watch of the unit places is passed
by on a frame when nothing can have come on or gone.

- **What the game shows, read first** (`~/trigscript-audit-2026-10-19/tools/step13/gate-research.mts`: a quiet map
  in the lifted game, units made, killed and removed through the engine's own actions, the game's data diffed frame by
  frame). A unit handed a place pops the head of the free list (0x628438); a place freed goes in *behind* the head, so
  the head does not move for it, and a pop after it can bring the head back — but not the place behind the head as
  well. A unit that starts to die or is removed is taken off its owner's count at once — 0x581DE4 + 4p units (men and
  every other unit but an Egg, a Cocoon and a Lurker Egg; incomplete ones too), 0x581F34 + 4p buildings (0x488CF6 in
  1.16.1, the score screen's "Units" and "Buildings"), 12 players each, Player 12's included — where the deaths table
  moves only for a death in a fight (not Kill Unit), the dying list's head (0x62842C) only from empty, the unit
  finder's count (0x66FF74) is not Remastered's to read, and the free count (0x6283F0) moves a frame late.
- **The gate**: four triggers before the walk, each a group of the numbers compared with what the watch last read —
  the head and the place behind it (two conditions, the second's player field the EPD of the head's next pointer); the
  units of players 1 to 6; of 7 to 12; the buildings — each holding going on to the next, the last to past the watch;
  one failing says which group and goes into the watch. About 0.25 µs when quiet.
- **Read again** after the walk, as far as the frame's changes reach: the head and the place behind it when a unit came
  on (`@ev.madeN`); the counts of each player the handler marked as having a unit come on or gone (`@ev.own`, a bit
  a player); when the gate opened and the handler found nothing (a place freed, a unit given to another player, a
  morph: `@ev.touch` 0), the group that failed alone. A number wrong only costs the next frames the watch — the gate
  holds only when every number is right — so the handler need not mirror the game's books; it marks owners and the
  reads do the rest. The handler watches whether a unit is alive whenever gated, listed or not.

| Lifted game, Remastered's weights, µs a frame (`probes/own-events.ts` without `on.order`, 80 places handed out) | Ours | eudplib | Ours before |
| --- | ---: | ---: | ---: |
| nothing coming or going (the whole frame, the listeners' tasks included) | **1.9** | 5.1 | 6.7 |
| of it the gate | **0.25** | | |
| a dead unit's place freed (the place behind the head moved: the watch and three reads) | 15 | 5.1 | 6.7 |
| the first frame (the listeners started, the gate's 27 numbers read) | 389 | 1,272 | 331 |

Every line of the probe at the same frame as before, both ways. Checked: `tests/emitter.test.ts` ("a map of our
own, unit events": a unit put in a place with neither the head nor a count moved is not seen until one moves; the head
and Player 1's count move as the game moves them and the unit is handed on). Played in Remastered (2026-10-23,
recording 12.42.11, `own-step11-events-gated.scx`): all six lines "ok", each group at the lifted game's frame spacing
(B two frames after A, C six after B, W fourteen after Weighed) — Remastered moves the free list's head and the counts
as 1.16.1 does, and the gate opens on the frame a unit comes on or dies.

### Triggers stacked (2026-10-20)

Brought forward from step 14 (`compiler/backend/layout.ts`). The game reads no more of a trigger's 2,408 bytes than
its next pointer, its conditions and actions, its flags and its current action — and, of the condition and the action
after the last, two dwords each: the game asks whether one is switched off (its flags) before whether it is the last
(its kind), in both loops (read in the lifted game's code; eudplib holds the whole condition and action after). The rest
is room for other triggers, as eudplib's allocator stacks its objects (`stack_objects`): each trigger goes at the first
place, from a little before where the last went (4,096 dwords), where none of the dwords it holds is another's; the
variables' and data's dwords go in the gaps; a list or a template, after everything.

- **Rows.** A doubling trigger walks a run of triggers by adding 2,408 to its next pointer, so those runs are laid out
  one after another (`Graph.rows`, the emitter names each; `checkGraph` refuses a walker pointed at a trigger in none,
  where the same trigger does not also move its addition aside to take its numbers out).
- **Cell triggers** (routed variables, arrays, stacks) held only their kinds' dwords; they now hold the flags' too. A
  cell's first condition's flags were the dword of the next action's kind of the cell five before (0), and its next
  action's flags the current action's dword of the cell 28 before (players' bytes, 0) — right by luck, and the data
  put in the gaps would have landed there.
- **Checked:** every dword nobody holds filled with ones (`LayoutInput.free`, `OWN_FREE` for `build-own`): the 20
  `probes/own-*.ts` in the lifted game print what they printed unstacked, at the same frames and costs; the emitter's
  tests run every payload so, the walker asking a condition's and an action's flags first as the game does (with the
  cells as they were, five of those tests fail). Remastered: `own-step8-made-filled.scx`, the made-texts probe filled so.

| Probe | Payload before | Stacked | File before | Stacked |
| --- | ---: | ---: | ---: | ---: |
| `own-made-texts` | 15.2 MB | **1.33 MB** | 391 KB | **188 KB** |
| `own-math` | 9.1 MB | **1.15 MB** | 259 KB | **154 KB** |
| `own-fixed` | 5.0 MB | **389 KB** | 147 KB | **87 KB** |
| `own-texts` | 2.3 MB | **229 KB** | 97 KB | **69 KB** |
| `own-recursion` | 1.9 MB | **915 KB** | 78 KB | **64 KB** |
| `own-game` | 479 KB | **28 KB** | 52 KB | **46 KB** |

eudplib's build of `own-made-texts`: 894 KB of strings in a 1.1 MB scenario, 121 KB as a file (ours: 1.38 MB of
strings, 1.65 MB scenario). What is left: about half the triggers are routing, a trigger for each place a variable is
copied into (3,219 places in that probe) — fewer places is the next saving.

### The build in the editor (2026-10-23)

Step 14: the map of our own is what Save, Test Map and an export write, from the editor, with no eudplib and no
Python — the plugin's own build step (`service.ts`, `buildOwn`; `compiler/backend/build.ts`, run in the compile
worker), registered with the host's `document.buildSteps.add` beside the `before` step that applies the script.

- **On the scenario's bytes alone.** The host hands a step the map as Save would write it and takes a bare scenario
  back, laying the file out itself with the user's save options and the map's members as they were — so the plugin
  writes no archive (mopaq stays a dev dependency) and reads the CHK out of the step's input with the host's
  `sections.chkOf` (plugin-api 1.61.0). `chk.ts` reads and writes what the build touches: the chunks (a negative
  length ends the reading, what follows is kept), the string table (STR read on as STRx — a Remastered file keeps its
  strings there — two strings alike sharing their bytes as the editor writes them), DIM, OWNR and FORC for who plays,
  UNIT and the triggers for the unit types a carrier must not be, UPRP and UPUS for the slot marked in transit. What
  `build-own.mts` did through the editor's code it now does through `buildOwnMap`, the same function (the probe script
  keeps the probe's preparation: a base each, the players, the name); the step-13 probe built both ways prints the
  same ten lines at the same frames in the lifted game, and its sections differ only by the fixes below.
- **The map's own triggers** come out of the input's TRIG: the hand triggers and the script's block as the apply
  ordered them (`compiled.triggers` is empty from the editor; a probe under Node still passes its records, which no
  list holds yet). Hyper triggers among them are left out, as step 13 has it.
- **eudplib's fixes** (`fixes.ts`, from `eudplib/core/mapdata/fixmapdata.py`): UNIT flags made to agree with the
  figures, UNIx/UPGx/TECx rows at the defaults zeroed, VER 206, a null tile made tile 1 (said as a warning, with where)
  — so a map built either way is the same map. Each says a line in Output when it changed anything.
- **The settings** reach the emitter: `emitOwn` takes `{ heapCells, stackDepth }` (`growingArrays`' cells, `emitBody`'s
  depth), and the step passes the script's. A stack past 65,536 cells is refused as before, now with a setting to
  follow.
- **A refusal while the script is typed.** `compileScript` takes `own` — who plays, the map's size — and answers
  `ownRefusal`: `emitOwn` run on a copy of the IR (its passes rewrite what they read), the first part it never takes
  with its line, and the file when it is not the entry file (`refusedAt` in `emit.ts`: ", line 12 of ai/waves.ts";
  the ledger's rows are one file each and read as before). The service passes it with every compile, so the editor
  shows it as a warning on the line in Problems ("build" in the source column) and Monaco, and the apply writes it
  into the manifest (`ownRefusal`).
- **The changeover**, as the audit proposed: TrigScript builds wherever the emitter takes the whole script, eudplib
  elsewhere. Both are decided off the manifest, so a save asks for free: the own step applies when the script has
  programs, the manifest holds no refusal and Magenta's member is not in the map; the eudplib contribution applies
  when the script has programs and the step does not. The status bar reads **built by TrigScript**, or eudplib's
  state with why underneath; Output gets the build's lines through the same events the library's builds send
  (`onBuild`, contributors `["trigscript"]`), so the editor's handler needed no second path.
- **The worker.** `buildInBackground` sends `{ build: OwnBuildInput }` to the compile worker, which answers with
  `buildOwnMap`'s outcome; a build is not superseded by a compile typed meanwhile, and supersedes none. A worker
  bundle without `buildOwnMap` (an older release's `dist/compiler.js`) says to update the plugin.
- **Seen in the editor** (headless, the plugin served from the worktree with the dist override): a program typed,
  Apply, Ctrl+S — the status bar **built by TrigScript**, Output "Built by TrigScript itself: 1 program laid out into
  the map, no eudplib" and the fixes' lines (71 placed units' flags, 227 UNIx rows, VER 206 from 205, STR to STRx,
  "93 triggers of the programs, payload 23594 bytes at 0x191954a8, 3 triggers of the map's own (6 copies), start-up 65
  triggers"), "Built 290 KB" and the file downloaded. Before the dist override the page ran the committed bundle and
  Save opened eudplib's install dialog: the loader takes a served plugin's `build` (dist/plugin.js), and the worker
  the release's compiler from the CDN unless `monacoDist` points it at the served `dist/`.
- **Tests:** `tests/own-build.test.ts` (a synthetic scenario in, the sections out: STRx with the pool and the payload,
  the start-up, the fixes, the map's triggers and hyper triggers, the input's slot, the script's records, the refusals
  with file and line, the settings' effect), `tests/service.test.ts` (the step applies and the contribution does not
  and the other way round, the manifest's refusal, Magenta's member, the events, no second compile), the suite 1,362
  green, the ledger unchanged.

### The tools on maps of our own (2026-10-23)

Step 15: everything that read a built map through the Python build's log reads a map of our own the same way, and
every probe is built our way by default.

- **The two maps from the layout** (`compiler/backend/maps.ts`, `buildOwnMap`'s `maps`): the trigger map — every
  trigger of the payload by rising offset from the string section's end, its conditions and actions counted off the
  bytes as the game counts them, the statement it was made for as "file:line:column", each action's own where a
  trigger of the emitter's holds several lines' work, nothing for a cell trigger, a route, a wake or the gate — and the
  variable map, a row a run (a per-player program's runs each with their owner, the run's renaming undone), each
  variable's cell out of the layout's `vars`: a unit its EPD and uniqueness byte (`epd`, the reader makes the address
  and the word), a made text its block's EPD and length, a text of the table its number in the pool (`textBase`, the
  reader adds it), an array that grows its handle's cells and the heap's region as `cells` (72 bytes a cell), a fixed
  array its region's value field, a list known when built its data. Said in the Python's own lines
  (`TRIGSCRIPT-MAP`/`-ROWS`/`-VARS`/`-PROGRAM`), so `readTriggerMap`, `readVariableMap`, `programVariables`, the cost
  by line, the desync detector, Find an EUD Error and the debugger are unchanged; the editor's build logs them under
  `withVariableMap`.
- **`build-fixture` on the own build.** The default now: the prepared map (players, a base each, Home/Away/Pixel, the
  script's records in TRIG, MAP_NAME, KEEP_TRIGGERS, STACK_DEPTH/HEAP_CELLS, OWN_FREE) through `buildOwnMap`, the maps
  beside it with TRIGGER_MAP/VARIABLE_MAP; `EUDPLIB=1` builds through plugin-eudplib as before (the second build a step
  is held against). The compile is without the emitter's graphs for the own path (they are the Python side's). So
  `test-game`, `game-check`, `debug-game`, `lifted-weigh` and `bench-lowering` run on maps of our own with nothing
  changed in them; `build-own.mts` is gone.
- **Held in the lifted game:** `probes/game-program.ts` (sim.program(): numbers, booleans, texts of the table, a
  record, arrays fixed and growing, a unit held, a per-player program by player) 3 of 3 in the game, after two faults
  the first run found — a text of the table read as its pool number (the reader needed `textBase`), a unit's
  uniqueness byte kept as the byte where eudplib keeps the word (`epd` shifts it); `probes/game-debug.ts` through
  `debug-game` ("every check held": the record against pictures of frames, variables agreeing); `game-check` on
  `own-triggers` and `game-emitter` with lines named by the map and the allowlist: 0 ending the game, 0 never seen —
  the evidence holds for our builds without the list being made anew.
- **The lowering bench's baseline anew** (`probes/lowering-bench.baseline.json`): all lines 42,936 ns against the
  Python side's 90,559 (−53 %); UNITS −56 %, LIST_WRITE −88 %, LIST_LOOP_WRITE −78 %, ARRAY_LOOP_WRITE −72 %,
  DIV_VAR_THRESHOLDS −70 %, LIST_READ −79 %. Slower: REF_FIELD_WRITE +20 % (43 → 51 ns), DIV_CONST_R +12 %
  (261 → 293): for the Open list.
- **End to end in CI** (`tests/ownWalk.ts`): the built file's STRx payload walked as the game walks the lists —
  each player's entry every frame, the current player theirs, Deaths and Set Deaths masked and not, Always, Never,
  Switch, Display Text read from the file's own string table — against the IR simulator's lines frame by frame, and the
  variables read back through the map with `programVariables` over the walked memory (a number, a growing array, a
  fixed array, a text of the table reassigned, a per-player program's by player). No lifted game needed: CI runs it.
- **Tests:** `tests/own-build.test.ts` +2 (the maps' rows and the lines read back; the walk), `tests/service.test.ts`
  (the maps logged under `withVariableMap`), `tests/game-variables.test.ts` as before.

### The Open list's bug pass (2026-10-23)

Between step 15 and step 16, the Open list's bugs (above, *The ledger* → *Open*), taken on branch `open-bugs`. Each
has a row in `tests/open-list.test.ts` (the bodies run in JavaScript too, and compared), and a ledger script where it
is a thing a script can say.

- **The emitter's fold.** `(v & 0xffff) − 1025` came out as v's low half under −1025's high half (0xFFFF0003 for
  v = 3): the plan's *lone place* fold puts a scratch cell straight into the one dword that takes it, and when that
  dword starts from a constant it turns every `set 0` act of the scratch cell into a set of the constant — the `&`'s
  own `set 0 under ~mask` among them, which then wrote the constant's bits under the mask. The fold is not made when a
  masked write works the scratch cell (`&`, `|`, `^` by a constant); the copy with the constant added is right. The
  test (`tests/emitter.test.ts`, "a sum of bit-slices of one read") has eight shapes of it.
- **`return` at the top of a program** ends it: the front end emits a `return` with no function around it, the emitter
  goes to the run's END (`Emitter.ret` with no frame), the Python side jumps to a label after the body (its top
  coroutine's `end`), and the simulator already ended the run. A value is refused: a program gives nothing back. (Before the
  program's first wait END was not enough: the run began again each frame. Since 2026-12-28 `ret` ends the run itself.)
- **The deaths table's cells 12 to 26.** `memory()` and `setMemory()` of a dword 12 to 26 dwords into the table name it
  as the deaths of player e mod 12 of unit e div 12 — the same cell — in the front end (`runtime.ts`, `deathsAt`), so
  both builds and the simulator have it; the game would have read the player group of that number.
- **Said now.** `disabled(…)` in a program is refused (a condition or an action); `preserve()` is a remark;
  `displayText(…, false)` with `name()` or `color()` in it is a remark (a print is always displayed). The build warns,
  as a notice in the editor and a line of the log, of hyper triggers of the map's own left out and of triggers for a
  player group the game runs no list for (`OwnBuild.warnings`, the service's `warning` event).
- **False errors.** `n++` as an index in a loop (`checkSleeps`'s `assigned` now follows calls inside expressions; the
  index is worked out before the value, as JavaScript has it); a comparison as a boolean argument; a `switch` on a text
  known when built (matched then); an arrow's `this` inside a method (the hoister leaves a function value with `this`
  in it to the program); `first(…)?.order(…)` (`libraryName` no longer takes a member of one of the library's
  interfaces — the unit's `order()` — for the library's `order()` action); `u?.hp ?? 0`; `sleep(…).then(() => 7)` as
  a value; `new P(4).x`; `const both = command(…) && bring(…)` (kept as the conditions, asked where tested);
  `rows[i].pop() ?? -1`; a build-time throw inside a `try` (the program's error, which the catch takes).
- **Against JavaScript.** `~a` (a ^ −1), `a ** n` and `Math.pow(a, n)` by a power known when built (products),
  `Math.sign` (two signed comparisons), `Math.log2` of a whole number (rounded down: five comparisons with powers of
  two, by halving; 0 for 0), `fill(v, start, end)` (`sliceEnd`'s bounds).
- **The library.** `first()` and `randomUnit()` take a set of units — `first(unitsAt(locations.Base, { owner: P1 }))`.
  The cutscene module's header example compiles as written (a test reads it): the walk the camera follows is
  `start(walk(…))`, a task, since a promise kept in a const and awaited later is not the language's.

Still open from the list: the step 10 to 15 leftovers (sizes and speeds), `j = 1 - j` copied a bit at a time, the
texts' 1,023-byte count, `shared(0)` set again by each run, `let total = shared(0)`, and P9 to P12 owners confirmed in
the game.

### The gate before the Python goes (2026-10-23)

Step 16, on branch `gate`. The idea 17 of Part D built: whole programs made at random, run every way there is, and
what they found, fixed. Then every probe built both ways and played in the lifted game, the last time the two builds
are held against each other; and the simulator's model named the backend's.

**Random whole programs** (`tests/randomScript.ts`). A script is drawn as a small tree — the program's variables, its
functions, statements and expressions of the language's core: numbers with every operator, booleans, texts known when
built and made in the game, arrays fixed and growing, a record, `if`, `for`, `while`, `do`, `switch`, `break` and
`continue`, calls and a function that calls itself, `try`, `throw` and `finally`, the deaths table and the switches,
`sleep` — and rendered twice from the one tree: as TrigScript, and as JavaScript whose own arithmetic (32 bits,
`Math.imul`, a quotient cut towards zero, a shift by 32 or more leaving nothing) says what the lines must be. Every
loop carries a guard, every index stays inside its array, a `throw` stands inside a `try`, and a program prints a line
at the end of each of its frames with its seed in it. Three programs to a script, so one compile holds three.

- **Four runs, the lines compared frame by frame.** JavaScript (`runJs`: each program a generator, `sleep` a yield,
  the programs resumed in order on the frame their sleep ends); the simulator; the map of our own built on the tests'
  synthetic scenario and walked from its bytes (`tests/ownWalk.ts`); and, with the game, the lifted game on the own
  build and on the eudplib build. `tests/random-scripts.test.ts` runs the first three over 60 seeds in CI
  (`RANDOM_SCRIPTS=n` for more, `RANDOM_SEED=n` for one, its source printed), about a second a seed;
  `scripts/random-scripts.mts` runs any range, adds the game (`--game`, `--eudplib`, a few programs to a map since the
  lifted game is 1.16.1 and its string table names 64 KB), and cuts a failing seed down to the smallest script that
  still fails the same way (`--reduce=SEED`: whole programs first, then a statement at a time out of every body, a
  compound statement replaced by its body, functions and declarations nothing names).
- **What the generator had to learn** about writing TypeScript that means what it says, each a false failure before it
  was a rule: `a < b … > (` reads as a generic call to TypeScript's parser whatever `a` is, so no `<` is ever written
  (the sides change places); two constants compared have "no overlap", and two constants in arithmetic are worked out
  when the script is built, so a side is always a variable; `x == 20` narrows `x` to 20 and a later `x != -77` has no
  overlap, so a constant compared for equality is `z + 20` with `z` a number the compiler cannot see (the deaths of a
  unit nothing sets); a text variable against a literal narrows it too, so texts are compared variable to variable or
  as a template of the variable; a divisor the compiler can see is 0 is a compile error, so divisors are `z` or made
  odd; `deaths()` is a u32; a `finally` cannot `break` out of its try; a function that calls itself only with less;
  `−(−2 147 483 648)` is a u32 literal. None of these is a bug of the language.

**Found and fixed, in the front end** — what the compiler worked out when the script was built, against what the
game computes (each the smallest script in `tests/gate.test.ts`):
- A condition of the game in a `?:`, a loop's bound or a text ternary was taken as *true*: `switchIs(…)` is a record
  when the script is built, an object, true to JavaScript. The evaluator (`structured.ts`) now treats a condition as a
  value of the game's — nothing is worked out over it — and the hoister (`hoist.ts`) never hoists a `?:` whole, so its
  sides are hoisted on their own and the condition is tested where it stands. (`if (cond)` was right all along.)
- `7 / 2` was 3.5 where the plan (B6) says 3: a quotient of two whole numbers known when built was JavaScript's.
  `wholeQuotient` / `wholeArithmetic` (`hoist.ts`, by the `fixed` and `u32` brands of the sides' types) now decide, in
  the evaluator and in every hoisted thunk (a helper emitted by the TypeScript factory around `+ − * /`, the shifts,
  unary minus and `Math.abs`): whole numbers add, subtract and multiply in 32 bits — `i + 2147483647` for i = 1 is
  −2 147 483 648, `65536 * 65536` is 0 — divide towards zero, shift by 32 or more to nothing, and `−x` and `Math.abs(x)`
  wrap; a `u32` from 0 up; a `fixed`, or a side with a fraction, as a fraction. Before, `n = Math.abs(i + 2147483647)`
  in an unrolled loop was a compile error ("not 2147483648") and `xs[i & 3] = Math.min(7, i << 1000000)` stored i.
- `xs[ys.pop() & 1] = ys.length ^ 255`: the index is worked out before the value, as JavaScript has it, when it holds a
  pop or the value calls (the call may change what the index reads); before, only an index with a call in it was.

**Found and fixed, in the map of our own:**
- A `do … while` whose test needs a value computed first — `(n1 + n2) >= (n2 | n0)`, a call, two made texts compared —
  was refused ("a do it does not lower"): the rewriter left such a test alone, since what it needs would have to run at
  a `continue` too. A `do` now carries `before` (IR): statements run before its test at every turn's end, where a
  `continue` lands; the emitter lays them out at the loop's continue label, and the texts pass puts a `do`'s and a
  `for`'s text work there (a `for`'s at the top of each turn, as a `while`'s).
- A cell at a masked index compared with a constant — `if (xs[n & 3] <= 26)`, in a `?:`, as a boolean argument — was
  refused ("a if it does not lower", "the value given to b"): `cellCompare` left the index under its mask, and a
  condition reads a cell at a variable plus a constant only. The index is a sum now. Nearly every index a random
  program writes is masked, which is why this was 49 of 100 seeds.
- A call among a print's parts clobbered the text: `print(\`s ${f(5)} ${t}\`)` with an `f` that makes a text showed
  the text alone. The parts were written at the program's one cursor from the first, and the call — hoisted later, by
  the emitter's rewriter — ran its own text through the same cursor. The texts pass now reads every part up to the last
  call ahead of the text (`ahead`): a number into a variable of its own, a text of the map's into a number of its own
  (its texts the variable's), a made text into a block of its own — in the parts' order, as JavaScript reads them, so
  `${t} ${f()} ${t}` with an `f` that changes `t` prints the old and the new. A text ternary's test is asked once,
  before the text is begun, and what the side it picks needs done first is done under it.

- A number of the game's compared with a constant below zero — `if (i32(deaths(P1, u)) >= -10)` — was asked of the
  game as the condition's own "at least 4 294 967 286": false. `asked` (the rewriter) now reads such a constant as the
  signed number it is and asks the numbers it holds for as bits, one or two runs of "at least" and "at most", as
  `cellCompare` reads a cell. (A linear sum's constant arrives from 0 up; its sign is in its top bit.)
- A text ternary whose sides came to one text — `f() ? t : t` — lost its test, and the call in it: a choice of one text
  was written as that text. Its test is asked now when it does something.
- A program's tasks died with its body: at its end the run's wake was set to never. The simulator and the Python side
  let a task run on ("a task that runs on after the program ends", `probes/game-tasks.ts`); the own build's wake now
  comes every frame and goes straight to the tasks' turn when the program started any — 4 of 4 in the lifted game.
- `sync()` inside an `if` or a loop was refused: the input pass lowered a `syncSend` only where it stood at the top of
  a list of statements, and left one inside a statement's body to the emitter, which does not take it. The pass walks
  every list of statements now. `probes/local-select.tsx` and `local-ui.tsx` build our way (to play: the pack below).

- **Tetris and Snake did not build our way.** Nobody had asked: the showpieces were played on their eudplib builds
  and the ledger holds the language a row at a time. Tetris's `if (cy >= 0 && board[cy * W + cx] !== 0) return false`
  was refused by the masked-index fix above — `cellCompare` sent every index through `sum`, and a condition reads a
  cell at one variable plus a constant, which `cy * W + cx` is not: an index is computed first now when it is masked or
  of more than one term, else read where it is. Snake (and `probes/game-ui.tsx`) call the ui library's `thousands()`
  twice in one line: a called function makes its text into *its own* result's block, one for the function, while each
  call site had a result of its own that nothing wrote (an inlined call's body writes the call's) — "a assign it does
  not lower" on the function's own statements. A call reads the function's block now, and the statement-level hoist
  copies what a call gave into a block of its own before a later call writes it again, so `${f(a)} and ${f(b)}` is
  right. Both showpieces build our way; the pack below plays them.

**What the lifted game taught about reading it** (scm-sim's `readText`): the game's text is a ring of thirteen
lines read once a frame, so of a frame that printed more only the last thirteen are seen, and a slot whose text is as
it was when last read, and that the pointer did not pass this frame, is not seen again; a template printed with values
carries `\r` where its padding was (Remastered draws nothing for it, as the walker drops it), and a dot in a pattern
does not match `\r`. `random-scripts.mts --game` runs the simulator's lines through the same ring before comparing,
and `gate-sweep.mts` compares the two builds' lines, both read the same way. And 1.16.1 names the first 64 KB of
strings: a few programs to a map.

**Left as it is, in the Open list:** a function that calls itself with a `finally` in it is refused ("the variable
(kept (error message)) of f, which calls itself"): the error kept across the `finally` is a text, which the stack of a
map of our own does not keep; a function whose every value is known when the script is built runs as JavaScript, with
JavaScript's arithmetic (`(f8 result) is a number … not 2147483648` where the game would wrap); the lifted game takes
about six programs to a map.

**The numbers.** The first run of 60 seeds failed 58; after the generator's rules, 93 of 100; after the `do` and the
masked-index fixes and the condition's, 21; after the print's, 14 — then 13, every one the regression of the print fix,
and 0. Seeds 1–100 all agree, 3,826 lines; 201–300 all agree, 4,511 lines; 301–400 (a sample never fixed against): all agree, 5,585 lines (two of its seeds found the last two bugs, the do loop's dropped text work and the shift count's parse). In the lifted game, both
builds: 30 seeds (90 programs, three to a map), 573 lines of each build read through the game's ring, every one among the simulator's lines in its order, and the own build's lines the same as eudplib's, line for line.

**Every probe, both builds** (`scripts/gate-sweep.mts`): each script under `probes/` built our way and through eudplib
by the command its header gives, each played for 300 frames by the lifted game with nobody at it, the lines compared
frame by frame; a `game-*.ts` probe runs its tests in the game on the own build instead. The table (the scratchpad's `sweep2.md`
and `sweep3.md` of 2026-10-23, 119 scripts) comes to:

| What | Scripts |
| --- | --- |
| Built both ways, played, the same lines | 78 — every `own-*` probe, the korobeiniki four, sound-demo, music-demo (its sound made first), local-reads/select/ui, classes, map, numbers, arrays, functions, recursion, reads, units, v3, inside, callbacks, spike, strings-spike, remastered-dump, tile-survey, ui-spike, ui-spike-2, frame-cost, the fog and measurement probes that print nothing |
| Built both ways, the same lines as far as the shorter run goes | local-ui, own-input (eudplib's run a line or two further in the frames) |
| Built both ways, lines differ by timing, ours earlier | cutscene ("B: 4 got there" at frame 204 against 221), own-step5 (a transmission's wait), own-triggers (B at frame 3 against 6: eudplib runs a trigger it should not) |
| Built both ways, lines differ because the game is random | tetris, snake (the board drawn from random pieces: played by hand, the pack) |
| Built both ways, eudplib's lines wrong | own-fields ("C: a unit count WRONG" from eudplib, ok from ours), key-held (eudplib prints garbage where ours prints "taps 0 let go 0") |
| Refused by the own build | leftovers (a function that calls itself and gives back a text), strings (a unit's name written from a made text) |
| Not built here | bad-apple, halftone, sound-probe (their video, image and base map are not on this disk). Built after 4.0 (2026-10-25): bad-apple was **refused** — its 657,477 brush words, 18 bits wide, laid out as cell triggers past the 65,536 — and is built since a list longer than 16,384 is read where it is (`readInPlace`), all 5,216 frames equal their cover in the lifted game, game-check clean; halftone builds |
| `game-*.ts` tests in the game on the own build, all passed | arrays-cost 7, async 3, clamps 2, cursors 4, emitter 10, errors 7, fdiv 7, fixed 6, function-values, generators 3, location-stale 2, math 4, program 3, ranges 5, short-circuit 1, small-gaps, stdlib-core 5, tasks 4 (after the fix above), thresholds 2, ui 1, unit-order 3, values 3, unit-pixels 1 |
| `game-*.ts` tests failing in the game on the own build | events, events-2, events-input, key-held, key-tap, local, local-players, players, tests, raycaster, cutscene, lowering — the harness's events and input on a map of our own (the Open list), to be looked at one by one in step 17; text-arrays past the lifted game's 64 KB of strings |

**The simulator's model.** `compiler/simulateIr.ts` and `docs/ir.md` named `python/trigscript.py` as the model the
interpreter follows — the heap's blocks, a made text's bytes, the stack's frames, a held key's grace, a number's 32
bits, an uncaught error said in red. Each names the backend's file now (`heap.ts`, `texts.ts`, `emit.ts`, `input.ts`,
`errors.ts`); the Python is named once, as what laid the same programs out until step 17. The README's account of the
build still says a program the own build does not take goes through eudplib, which is true until step 17 deletes it.

**Played, and what the first play found (2026-10-24).** The pack's Tetris, played in Remastered: every piece fell
where it appeared, no key moved or turned it, and the game ended on a stack in one column. Written into the lifted
game's key table the same way (the step 12 runner), the own build of `probes/own-input.ts` printed nothing after its
first line either — and the same probe built at the step 13 merge answered every key. The build in the editor (step 14)
took the unit-properties record over from `build-own.mts`, and `markInTransit` in `compiler/backend/chk.ts` wrote the
carriers' "in transit" state flag at byte 16 of the twenty-byte record, where the game reads it at byte 14 (the
valid-flags half was right). Every carrier since then was made in the open, an ordinary unit, and no point sent to one
came back: nothing of the players' input reached a program on any map built our way since step 14 — the step 12 and
13 plays in Remastered were of `build-own.mts` maps, step 14's played probe pressed no key, the suite's test of the
record asserted byte 16 too, and nothing in CI presses a key in the game. Byte 14 now, the test with it (and byte 16
clear). The step 12 probe prints every line again (sync, presses, held, clicks, the mouse, typed lines); Tetris drops
on Space and slides on A and D in the lifted game; and `game-key-tap` and `game-events-input` pass their tests in the
game on the own build — so the harness does reach the own build's carriers, and the row of failing `game-*.ts` tests
in the table above is largely this one fault (`game-key-held` reads 11 frames held where the simulator says 12: the
late release the send pass adds for Remastered's dropped frame, counted differently by the two; for step 17). The ten
pack maps that read input were rebuilt (own-input, input, events, cutscene, tetris, key-held, local-select, snake,
raycaster, local-ui); the other four are as they were.

**The second play found the second fault (2026-10-24).** The input probe, rebuilt and played: every key, click and
the mouse answered, and a typed `-help` did not. In the lifted game the same: the probe's typed lines (its third
program) and its per-player F7 (its fourth) heard nothing, while its keys (its second) did — and each of them alone,
or first, heard everything. The runs' naming: a run after the first gets every array and variable of its own,
`id#n`, but for what is the map's, and the input's arrays were not on that list (five of its globals were; the events'
pass keeps everything of its `@ev.` by prefix). So the second program that read input read `@in.pressed#1` and
`@in.chatf#1`, cells of its own that no pass wrote: on any map of our own, only the first program that read the
players' input ever heard it, since step 12 — the step 12 probe is one program, and so is every `game-*.ts` input
test. Every `@in.` id is the map's now, as `@ev.`; `tests/emitter.test.ts` holds a second program's reads to the
first one's cells. The input probe's lines, keys, typed lines and the per-player F7 all come in the lifted game, and
the pack's ten input maps were rebuilt once more. Of the `game-*.ts` tests failing in the game on 2026-10-23, `game-local`, `game-tests` and `game-cutscene` pass now with `key-tap` and `events-input`; still failing: `game-events` (one of four: a listener a player), `game-events-2` (on.killed and on.order counts: the action events, an A2 leftover), `game-lowering` (the C line), `game-key-held` (11 for 12), `game-local-players` (the harness itself) — step 17's list. (An hour of the day went to a `name(P1)` that printed nothing: the
lifted game's player is called "oracle", and the runner's filter dropped every line with that word in it.)

**The events map found two more (2026-10-24).** Played in Remastered: every "died" line read `died 0 at 0, 0`,
Firebats included, and the three "back" lines a handler prints two seconds after a death never came, though the
Marines it makes did. The lifted game said the same. *A died unit's fields:* a handler's unit is read through the
guard every unit read has — its place holds a sprite, an order other than Die, the uniqueness byte kept — and a
unit handed to a died handler has the order Die by definition, so every field of it read as 0 (the type filter, which
reads the record directly, was right: a Marine handler never fired for a Firebat). A read of a field now asks only
that the place holds the record (`present`: a sprite and the byte), as the simulator reads a died unit as it died;
`tests/emitter.test.ts` has a Firebat die at a place and the line say so. *A task's print while the program sleeps:*
the walk runs from the last player's list, and the game sets the current player to that player; the wake sets it to
the run's owner only when the program runs, and the tasks' turn comes while it sleeps too — from the wake's failing
side, and straight from a sleep's own pointer — so a text a task showed then went to the computer. A run with tasks
now has a node before its wake, `@cur`, that sets the current player to its owner every frame (one node a frame; a
run without tasks has none), and the test holds it there. Putting the set into the emitter's own node for the turn
lost the lines of the first sleep instead, for a reason not found; the node before the wake takes every path. With
both: the events map prints its made, died, back and E lines in the lifted game as the sheet asks; `game-tasks` 4 of
4 and `game-cutscene` 3 of 3 still; `game-events` and `game-events-2` fail as before, on the action counts the
harness has only from an eudplib build. The whole pack was rebuilt (every map with tasks or unit reads is touched).

**The pack, played out (2026-10-25).** Twelve of the fourteen play as their sheets ask on the build of our own, in
Remastered: tetris, snake, own-input, input, key-held, local-select, local-ui, events (every step, F included),
cutscene (the scene and the references), raycaster (Classic; the way out in 27 s), fog-lib (the disc and the heart
held), korobeiniki (A fit 1.000, B 0.995 against the files, no drift) and music-demo (the mixed song fit 0.999; the
note-by-note song follows it within 30 ms). ui-spike-2 was in the pack by mistake: its content was a hand-written
eudplib plugin, and built our way it says one line. One observation from the music demo for the sound library, not
the build: the note-by-note song is 2.5 dB quieter than the mixed one in every band, because a note's clip is a
mono WAV and Remastered plays a mono sound 2.4 dB quieter (the render is a stereo Ogg since ead7eab; the 2026-10-19
play, before that, had them equal) — short clips should go in with two channels too. Four faults the plays found
are fixed above; the gate's part 2 is done.

*Open:*
- Step 16's leftovers (2026-10-23). *A function that calls itself with a `finally`* in it, refused (a text on the
  stack); the generator leaves the shape out until then. *A function that calls itself and gives back a text* — the
  same stack — refused: `probes/leftovers.ts`'s `path()` ("a function that gives back a text (path)") builds through
  eudplib until it is taken, and step 17 must take it or change the probe. *The test harness on maps of our own:*
  `probes/events.ts` counts "Display Text Message —" action events, which `sim.events` has only from an eudplib build
  (0 of 3, 0 of 2 in the game, the lines themselves shown), and `probes/game-tests.ts`'s typed line and key (`sim.type`,
  `sim.press`) were thought to reach only the Python side's chatEvent and MSQC — they reach the own build's carriers too,
  once the record was right (2026-10-24, above); the action-event counts stay an A2 leftover for step 17 or the
  Magenta slice. `probes/game-text-arrays.ts` runs its strings past the
  lifted game's 64 KB. *The hoister's narrowing:* `let b = false; if (b) { f(b || x) }` is `never` to TypeScript (the
  variable narrowed to false, then nothing), and the error says "must be known when the script is built": right, badly
  worded. *The lifted game's eudplib build* prints the same lines as ours, so `--eudplib` is kept only until step 17.
  *Texts in records kept in an array that grows:* `probes/game-closures.ts` and `game-references.ts` were refused ("a
  assign it does not lower") — **fixed 2026-12-26**: a text given back read the length of an array of a fixed size, which
  has none; both pass in the lifted game. *The `game-*.ts` probes that fail in the lifted game on
  the own build* (the table above) are to be gone through one by one at the start of step 17: most drove the players'
  input, and the unit-properties record was the fault (2026-10-24); what is left after it is to be seen. *A text made inside a function that calls itself:* `t = \`${t}${f(d - 2)}\`` in `f` read `t` after the inner call
  in the simulator and in the map, before it in JavaScript ("zzz000" against "zzz0000"). Taken 2026-12-26
  (`settledText`, `recursion.ts`): what a text to the left of such a call is made from is put in numbers before it, and
  a text the call may change is made and kept — right in the simulator, refused by the build. The generator reads
  texts, their characters and slices in such a function; it assigns none there. *Build-time functions* run as JavaScript: a function whose
  arguments and reads are all known when the script is built is called then, and its body's arithmetic does not wrap
  (`i + 2147483647` inside it is 2 147 483 648, then an error naming the result). *The lifted game's strings:* 1.16.1
  names the first 64 KB, so `--game` puts three seeds (nine programs) to a map and says so when a map is past it.
  *`EUDPLIB=1`* went with the Python in step 17, as did `--eudplib` of `random-scripts.mts` and `gate-sweep.mts`. *A mono clip plays 2.4 dB quieter* than a stereo one in Remastered, and a note of the music library
  goes in as a mono WAV while the rendered song is a stereo Ogg: the short clips should go in with two channels too
  (the music demo's play, 2026-10-25).

### The Python goes (2026-10-25)

Step 17, branch `python-goes` off trigscript-4 (d25e975). What went: `python/trigscript.py` (7,113 lines) and
`compiler/generated/trigscriptPy.ts`; `scripts/embed-python.mts` (now `embed-stdlib.mts`, the standard library's half);
`compiler/eud.ts`'s `serializeIr`, `packTable` and `PACK_FROM` (the file is `check.ts`, `checkProgram` alone);
`IR_VERSION` and `Program.version`, and the `graph` statement (IR 26) with the emitter's whole hybrid mode — `emitLoop`,
`emitGraphs`, islands, copies on the way in as anything but a refusal, the fixed-point `call` triggers, `Scope.native`
(every path is the native one now; `island()` is `refuse()`, which notes why and goes on so that `emitBody` can name the
first part never taken); `vendor/eudplib.ts` and the service's `library()`, `watchLibrary()`, `collect()` and the
contribution to the library's build; the editor's library status item and its five states; the manifest's `ownRefusal`;
the MSQC and chatEvent plugin sections of `compiler/input.ts` (`inputPlugins`, `buildPlugins`, `INPUT_NAMES`, the
location the plan reserved and the "needs one free location among the map's first 63" error, which the own build never
needed — the plan says `mouse` now, and no slot); the `requires` of plugin-eudplib in `plugin.json`;
`tests/python.test.ts`, `tests/eud-build.test.ts`, `scripts/drive-eud.mjs`; `EUDPLIB=1` of `build-fixture.mts` and
`--eudplib` of `random-scripts.mts` and `gate-sweep.mts` (the sweep is every probe built and played, one column). 67
files, 9,896 lines out, 587 in.

**What the build does now.** The step applies to every script with programs (`hasPrograms`). One the emitter does not
take is a Problems warning on the line while typing ("The programs will not be built: TrigScript does not take this yet
(…). The map is saved without them.") and a failed step on save with the same reason, whose notice saves the rest
(*Save without it*). A map with Magenta's member is refused with the reason (`whyNotBuilt`): eudplib's build rebuilds
the strings section from its parsed strings, which would drop the payload behind them, and ours would drop eudplib's
the same way — neither order works until Magenta builds on our layout (the next slice, *Open decisions*). The debugger,
the cost view, the EUD-error lookup and the allowlist say "the build's own triggers" where they said "eudplib's own
work" (`STEP_BUILD`); a trigger map's origin for a trigger no line made is `""`.

**Found on the way: the editor had been building loops through eudplib since step 14.** `compile.ts` never passed
`emitter: false` — only the tests and `build-fixture.mts` did — so `emitGraphs` ran on every compile in the editor and
the own build was handed loops already turned into `graph` statements, which `emitBody` refused ("a graph in a statement
it cannot lower, line 3"). Every script with a plain numeric loop (`while (n < 12) n += 5`) had gone through eudplib
with a warning, in the editor alone; every map played since step 14 was built by `build-fixture.mts`, and so by the own
build, which is why nobody saw it. Gone with the hybrid: there is one lowering, and the editor's compile and the tests'
are the same compile.

**Also found.** *Lists read a bit at a time* were laid out 18 dwords apart (the EUDVArray's stride, for the Python
side's benefit): a dword a value now (`readTable`'s `stride = 1`), and the condition's player field a plain place of the
index. *A printed number's field* was 12 bytes whatever the number; a line of 24 one-digit numbers (`game-lowering`'s
C line, `${k < v ? 1 : 0}` × 24) was 290 bytes of template and the game's 218-byte text line cut it — the lifted game
showed "C: 110001 001101 01011". The field is now sized by the value ranges (`fieldWords`: 4 bytes up to four
characters, 8 up to eight, else 12), the routine's last dwords copied into it; the C line is about 100 bytes, and
the probe's eight tests pass in the game. *A copy that sent
no block* made scm-sim's `differences()` throw "Cannot read properties of undefined (reading 'buffer')" in a two-copy
test (`game-local-players`, "the harness itself" in the gate's table): guarded in scm-sim-eud (8852b7c), both tests
pass in the game.

**The `game-*.ts` tests in the lifted game, gone through** (the gate's list; `test-game.mts`, SCM_SIM_DIR=scm-sim-eud):
`game-tests`, `game-key-tap`, `game-events-input`, `game-local-players` (with the guard), `game-lowering` (with the
field sizes) pass. Left, each with what was learned:

- `game-events`, "a listener for each player: each sees its own" — the per-player program `each` (`on.created({ owner:
  CurrentPlayer, type: Overlord })`, `owner: [P1, P2]`) counts 0 in the game for P1 where the simulator counts 2; the
  other three tests of the file pass (the Overlords are made: the `events` program counts them). And a per-player
  program whose handler writes a variable the body then reads — `on.created(…, () => { mine++ })` followed by
  `print(\`mine ${mine}\`)` or `setDeaths(CurrentPlayer, …, mine)` — is *refused*, "a action it does not lower, line
  0": the refusal is in the events pass (`passStmt`, whose statements have no line), and the same body with one owner
  is taken. The probe's `each` program has no such read, so it built; the two are one fault to look into first in the
  events/per-player follow-up. The repro is five lines: `program(async () => { let mine = 0; on.created({ owner:
  CurrentPlayer, type: units.ZergOverlord }, () => { mine++; }); await sleep(frames(2)); print(\`mine ${mine}\`); },
  { owner: [P1, P2] })` — refused; with `owner: P1`, taken.
- `game-events-2`, on.killed (1 expected, 0) and on.order (6 expected, 0) in the game, the simulator right in both.
  Remastered's play of the pack's events map (2026-10-25, 12/14) exercised on.killed and on.order on an own build and
  was right, so what fails is the lifted 1.16.1 game or the harness's `sim.kill(a, P2)` (it writes +0x90 and calls
  COUNT_DEATH) and its orders, not the build. To be settled with a trace of the watch's reads in the lifted game.
- `game-key-held`, 12 expected (ten frames held and two more), 11 in the game. The build keeps a bit up for one frame
  it reads down when the two frames before were up (Remastered drops a held key for a frame as it begins to repeat), so
  a release goes one frame late; the simulator's `HELD_GRACE` is two frames, from the Python's day. The lifted game
  loses the second message of every hold, which is not Remastered's behaviour either. The key-held play's sheet
  (2026-10-24) has the tap and hold rows filled ("solid", one tap each) and the let-go rows blank, so Remastered has
  not said which number is right; a play that counts the frames after letting go decides it, then the simulator or the
  build follows.

**Open (added to the lists):** the per-player listener fault above; `sim.kill` / orders in the lifted game; the held
key's late frames; the Open list's refusals that still stand (a recursive text function, `unit.name` from a made text,
texts in records in growing arrays, a text made inside a recursive function) — each a compiler slice of its own, none
taken here; a key-pressing lifted-game test in CI (CI has no lifted game: the own-build tests walk the built map in
JavaScript, `tests/ownWalk.ts`, which carries no units, so the carriers cannot be modelled there — the game harness is
the only check of input, run by hand). The perf slice after this step (unit walks, lazy error messages) stands as
assessed on 2026-10-23.

### Magenta on our backend (2026-10-25): the design, and part A, the service

Decided 2026-10-25 (the user): *TrigScript is the library.* Magenta no longer builds anything itself; it writes its
rows as TrigScript source and contributes them to TrigScript's build, the way it contributed euddraft sections to
eudplib's. Branch `magenta-library` off trigscript-4 (6a4e53d).

**The service.** `trigscript.build` (`contract.d.ts` at the repository root, version 1; `plugin.ts` provides it, the
service is `ScriptService.buildService`): `contribute({ id, label, applies, collect })` — `collect` gives
`{ files, entries }`, TrigScript source by path under a folder named after the plugin (`magenta/main.ts`, so that no
file of a contribution can shadow the map's) and which of them run as entries; `onBuild` (the same events the editor
hears); `check(files, entries)` — the source compiled against the open map without building: TypeScript's and the
compiler's problems, a `trigger()` where only programs go, and what the own build refuses, each at its file and line,
for the contributor's own preflight. The build step applies when the map's script has programs *or* a contribution
applies. `buildOwn` collects what applies, compiles the map's script and the contributions' files together with
`CompileOptions.entries` (new: files that run as entries after the script's, in order, so their programs come after
the script's — `runModules`'s `then`, before the test files), and lays every program out in one build. A contribution
holds programs only — a `trigger()` in one fails the build, since nothing writes it into the trigger list — and may
import its own files and the standard library. A failure in a contribution is said in its name ("Magenta: …") and
the `failed` event's `from` is its id. The map's own script still guards the build with its tests when the settings
say so (its compile runs first, cached as before; the combined compile is a second, a few hundred milliseconds).
The Magenta refusal (step 17) stays for a Magenta that has *not* contributed — the one that builds through eudplib,
whose build would rewrite the strings section — and says "update Magenta"; a Magenta that contributes as "magenta"
lifts it. Tests: `service.test.ts` "what other plugins contribute to the build" (five), `script-structured.test.ts`
"entries another plugin contributes" (two). README: "Building with TrigScript" under *For other plugins*.

**What Magenta renders (part B, in plugin-magenta).** Its spec (`composePlugins`' `MagentaSpec`: hooks, scans, chat,
msqc, the map-wide options) becomes one TrigScript file, `magenta/main.ts`, from a pure `renderScript(spec, …)`: a
program for P1 that loops every frame — for each hook in list order, `if (deaths(flag) == 1) { … }` and the flag
cleared after the last hook of that flag; the chat and input cells set from `chatted()`, `keyPressed()`, `clicked()`,
`mouse()` and cleared at the next turn; the scans' cells written at the end of each turn. The verbs map onto the
language as it is: text → `print` with `${deaths(cell)}`, `name(P)`, `color(P)` and the `<HH>` control bytes as the
string's own; maths → `setDeaths(…, deaths(a) * deaths(b))`, `/`, `%`, `random(n)`; foreach → `for (const u of
allUnits({ owner, type, at }))` with `u.hp = …`, `u.kill()`, `u.remove()`, `u.invincible`, `u.give(P)`,
`u.locate(L)`, `u.order(…, L)`, the timers, `u.cooldown`, `u.resources`, `u.damage()` / `u.heal()`; count →
`allUnits(f).reduce`; read → `allUnits(f).find(() => true)?.field ?? 0`; pick → a loop keeping the best, or
`randomUnit(f)`, or `underMouse(P, { within })` for the nearest to a mouse; scan → `allUnits(f).some(u => u.hp <
v)` into the cell; setloc → `centerLocation(L, x + w / 2, y + h / 2, w, h)` with the size Magenta knows from the map
when the row keeps it; chat → `chatted(P, "-heal")` and `"-set {n}"`; keys and clicks → the language's own carriers
(no MSQC: no location, player or unit type taken; Magenta's preflight checks of those go); the camera → the cutscene
library's `Camera` following the location; a looped sound → the sound library. Players are `P1`…`P12` or a cast,
unit types and locations casts of their numbers, so the rendering needs no names.

**What the language lacks for a full rendering (part C, small additions here).** A location's bounds as values
(`left`, `top`, `right`, `bottom` — for *Move by dx, dy*, *keeping its size* when the location was moved in play,
and a mouse-over against a location that moves); unit writes for the remaining build time, the rank, the
hallucination and speed-upgrade flags and a defensive matrix, and a cooldown that sets the air and spell cooldowns
with the ground one; unit reads for `hasTarget`, `inTransport` and the current speed; a typed line's text after the
command (`{rest:text}`, for Magenta's `^…$` patterns). *noAirCollision* and *unlimiter* are code patches of
euddraft's plugins with no counterpart here: Magenta's Build dialog drops them, saying so.

**What changes for a Magenta map.** Rows run one frame later than through eudplib's hooks: the program runs after the
map's triggers (as the hooks did), but a scan or an input set at the end of a frame is what the *next* frame's triggers
see, and a scan reads the units before the game's tick between the frames. With a build row in the map the triggers
run every frame, whether or not *Run triggers every frame* is ticked (a program's map does). A map that holds both a
TrigScript script and Magenta's rows is built in one pass, in one layout, which is what the step 17 refusal was for.

**Parts.** A, this (built 2026-10-25). B, Magenta (built 2026-10-25, branch `trigscript-library` of plugin-magenta):
`src/model/trigscript.ts` renders the rows (`renderScript`, pure: the list of what it cannot take yet and what it took
in part), `src/ui/contribute.ts` contributes them (`applies` when the map has a row, a chat command, an input or an
option; `collect` refuses with the first unrenderable row's reason, which the save's notice shows), the Build dialog
is a preflight — the rows against the map, the unrenderable ones at their triggers, and the rendered file compiled by
TrigScript's `check` there and then — with the options kept and said to be not built yet; `requires:
plugin-trigscript`; the Python, the embedding, the eudplib contract, `composePlugins` and the build-freshness record
deleted; `tests/trigscript.test.ts` holds each kind's rendering and, with this repository beside it, compiles the
rendered file with the compiler and asks the own build (one program, taken). Magenta's `requires` resolves to
TrigScript's latest release, which has no service until 4.0 is tagged: the Magenta PR waits for that. C, the language
additions above, as B needs them (the camera, the bgm, *move by*, the mouse over a moving location, the verbs and
reads listed). D, Magenta's probe maps 6, 7, 10 and 11 (`scripts/make-probe-maps.mts`, which still builds through
eudplib from hand-written specs) redone on this build and played in Remastered, with answer sheets. Then plugin-eudplib
is required by nothing we ship.

**Part C, the language (built 2026-10-25, branch `magenta-language`).** `bounds(location)` is a record of four cells of
the game's location table (`memory.ts` `locationField`: 0x58DC60 + 20·(n−1) + {0, 4, 8, 12}, dwords), read and written
as `memory.*` cells are (`tableRead` / `tableWrite`, so `b.left += 32` is one write); `hoist.ts` knows `bounds(…).left`,
`b.left` with `const b = bounds(…)` and `const { left } = bounds(…)` as game cells, so the record is the script's and
every edge the program's; the IR simulator keeps the edges in its locations, which `centerLocation()` moves too. Units:
`buildTime` (+0xAC, a word), `rank` (+0x8E), `matrix` (+0x114; a write puts 250 points of matrix at +0x112 for frames
≥ 1 and 0 for 0), `speed` (+0x38, read only), the flags `speedUpgrade` (0x10000000, written), `hallucinated`
(0x40000000, now written too), `hasTarget` (+0x5C ≠ 0) and `inTransport` (0x40); `cooldown` wrote the three cooldowns
at once already, so Magenta's "ground only" note goes. Ledger: 14 rows (step 6 for the bounds, step 10 for the units),
all taken; `tests/emitter.test.ts` walks the own payload beside the simulator for every new field and for the bounds.
Left out, on purpose: `{rest:text}` chat capture (Magenta's `^…$` patterns stay unrendered), the status writes cloak /
noclip / cooldownUpgrade (a cloak write showed nothing; the others are not in the renderer's list), the camera and the
bgm (the renderer's: `centerView` each frame, and the sound library).

**Part C merged (#67), B merged (plugin-magenta#1), D built (2026-10-25, plugin-magenta PR `probe-maps-ts`).** The
renderer takes every row: hallucinate, the speed upgrade, a matrix, build time and rank writes, the has-target /
in-transport / speed / build-time reads; a slide by an offset, and every moved location, mouse-over and nearest pick
read `bounds()` in play; the camera is a gliding program of each human's own (`clamp((target − cam) / inertia, ±max)`,
`reserveLocation` + `centerView`), the music a per-human `playWav(path, ms); sleep(frames(len · 24))` loop. Probe maps
6, 7, 11 and a new 12 (the two options) are built by `scripts/make-probe-maps.mts --build` through this repository's
compiler and `buildOwnMap` (TRIGSCRIPT_DIR), each with an answer sheet, and ran 1,500 frames in the lifted game with
no access Remastered ends a game on; map 10 is gone (terrain rewrite and tint failed in Remastered and left Magenta's
model). Plays in Remastered decide: the matrix write (250 points at +0x112, timer at +0x114), the speed-upgrade and
hallucination flags, rank (+0x8E), build time (+0xAC), the in-transport and has-target reads, the camera's glide and
the loop's seams. Cost to look at: a map with any input carries ~6,800 triggers a frame (map 7), the input machinery's
— the perf slice's business. Open in C: `{rest:text}` chat capture; cloak / noclip / cooldownUpgrade writes. After the
plays: the 4.0 tag, Magenta's release on it, eudplib out of scm-js's defaults/registry/docs, the repository archived.

## Part C — the game, pushed

Each is a library over Part B, offered only after its probe. "Known" means a played probe
already says so.

| Idea | What it needs | Known |
| --- | --- | --- |
| Terrain as a framebuffer | tile buffer writes | **No.** Magenta 10: Remastered does not draw them. Dropped. (My first answer on 2026-10-15 proposed it; that was wrong.) |
| Fog of war as a framebuffer | the vision countdown `0x51CE98`, sight writes, Map Revealers made and removed in one pass | **Yes**: S4, Bad Apple played in Remastered (2026-10-17) |
| A raycaster in the fog | B6, `fog.columns` | in the lifted game and the simulator (S5, 2026-10-17); Remastered is the probe |
| Units moved freely every frame (bullet hell, orbits) | location + Move Unit, B6 for the paths | position writes end the game (Magenta 6); moving by action is ordinary, so the probe is how many a frame before it lags (A4's dial) |
| Panels of text: objectives, leaderboard label, unit names as live UI | made texts in those fields | **Yes**, the strings spike (2026-09-19): re-read every draw, written only on the target's machine |
| Custom command buttons | button set data in memory | works, own texts and keys too (played 2027-01-01) |
| Custom spells | B2's `on.order`, Magenta's damage/heal verb | partly: the verb is verified, the order watch is not |
| Save codes | strings, a checksum, `chatted()` | needs no new address; a probe for the round trip |
| Unit stats changed while the game runs | the type tables | Magenta-verified fields only |
| Computer players written in TrigScript | B1 tasks, unit orders through the scratch-box trick | the trick is verified (Magenta); a behaviour library is new |
| Camera work for one player | `centerView`, B5 | ordinary actions; B5 makes them safe |

## Showpieces

Added 2026-10-16, after Part A was built. Part A is tooling: it makes TrigScript right, and
a map maker sees little of it. What a map maker sees is what a map can do. So Part B is
steered by three demonstration maps, each a map someone would want to play, each built
from the slices it needs, in the order those slices come. A slice that no showpiece needs
waits behind one that does. Each showpiece is also a test: it runs in the lifted game
(A2) and in several copies (A3), its cost per frame is under the budget (A4), and it is
played in Remastered before it is shown to anyone.

### S1. Act out a cutscene

The map maker plays the scene in the editor's game: moves the units, sends them into the
fight, places the camera. TrigScript writes the script that plays it back.

```ts
// Written by Record Scene, 0:42 of play, 3 players' units, 61 orders.
export async function ambush() {
  centerView(locations.Ridge);
  order(group.raiders, "move", locations.Ford);
  await sleep(frames(96));
  order(group.raiders, "attack", locations.Camp);
  …
}
```

- **The recording** is scm-sim's: the person plays the map in the Replay view's game, and
  every command they give is a replay command with its frame. A cutscene is a replay of
  the person's own play.
- **Writing it back:** a trigger cannot give every command a player can. What it can give
  is the game's Order (move, patrol, attack) to a location, through the scratch-location
  trick Magenta verified, plus Create Unit, Center View and the transmission. A recorded
  command becomes the nearest of those; the rest (a spell, a build) are said at their
  line and left out. Units are named by groups the recorder makes (`group.raiders`), which
  are units found by type, owner and place when the scene starts.
- **Checking it:** the written script runs in the lifted game and the units' places are
  compared with the recording, frame by frame. The script will not match exactly (an order
  through a trigger lands on a trigger pass, a player's command on its turn), so the
  comparison has a tolerance, and the view shows where the two part.
- **Needs:** B1 (the script is an `async` function), B2 for "when the raiders arrive", and
  scm-sim's view taking commands from the editor (it plays the person's own copy: rendering,
  so the StarEdit rule applies).
- **Probe:** none of its own for the playback (only ordinary actions). Its probe is the
  scene played in Remastered beside the recording.

### S2. A live interface in the game's text

The objectives panel, the leaderboard's label and a unit type's name are re-read every
time the game draws them, and a made text can be written into them for one player (the
strings spike, 2026-09-19). That is a screen. S2 gives it a TypeScript way to be drawn:
JSX.

```tsx
ui.objectives(P1, () => (
  <panel>
    <line color="yellow">Wave {wave} of 10</line>
    <bar value={baseHp} max={1500} width={20} />
    {heroes.map((h) => <line>{h.name}: {h.kills} kills</line>)}
  </panel>
));
```

- **The compiler** reads the script as TSX. An element is a text built from its children;
  `<bar>` is characters in colour codes; `color` is the game's colour codes. Nothing of
  React runs in the game: the tree is lowered to a template (IR `template`), known parts at
  build time and the rest as values.
- **Redrawn when it changes:** the function is a reactive view. The compiler knows which
  variables it reads, and the lowering rewrites the text only on a frame when one of them
  changed, so a panel that is not changing costs a comparison a frame.
- **Needs:** 3.9's texts (built), B3 for `map` with a callback over an array that grows,
  and the made-text field writes (built). No new address.
- **Probe:** one, for how many characters and colour codes a panel holds before the game
  cuts it, and whether a rewrite every frame flickers.
- **Where it draws, first** (2026-10-16, started on S2 with a Tetris map as its target):
  the objectives panel is read again on every draw, but it is a dialog the player opens,
  and in a single-player game opening it may pause the game. A board the player watches
  while playing may belong in the text lines instead, which Remastered's emulator lets a
  map write (`0x640B60`, 13 lines of 218 bytes; the line pointer at `0x640B58` is kept
  beside the game). So the probe asks where before it asks how much:
  `probes/ui-spike.py` (hand-written eudplib, built beside `probes/ui-spike.ts`), steps
  A–I: how many text lines stay up, which cell characters line up (■ □ █ ▀ ▄ ░ ▓ ㅁ, a
  full-width space and more), which colour codes colour a cell, how many cells fit on a
  line, whether a line break in one Display Text makes several lines, a board redrawn every
  frame and every fourth frame, twenty rows in ten lines with half blocks, the lines'
  memory written with no action, a 22-row board in the open objectives with a clock in the
  leaderboard's label, and how much of that label shows. Run in the lifted game first: no
  address Remastered ends the game on, about 2.4k actions a frame on average and 82k at
  most (eudplib's start at frame 2). Copied to
  `Maps/TrigScript/trigscript-s2-ui-spike.scx`.

  **Played 2026-10-16** (A–G single player, H again hosted as multiplayer; Remastered at
  2560×1440, the bars measured in the screenshots):
  - **The board goes in the text lines.** 11 stay up (a header and ten rows). One Display
    Text with line breaks makes as many lines (E), so a board is one action. Redrawn every
    frame it neither flickers nor tears, and every fourth frame looks the same (F1, F2).
    Sixty cells still fit on one line (D).
  - **The lines are drawn from their memory, live** (G): text written into `0x640B60` with
    no action appeared and counted. But each line still fades on its own timer; a write
    changes the words, not how long the line stays. A Display Text restarts a line's timer.
  - **The objectives panel is out for anything live** (H): it pauses a single-player game,
    and in multiplayer the open panel is a picture taken when it opened (it said second 128
    at 137 and 146). It shows nine lines; past them the line breaks are lost and the rest
    runs together on one line. It is fine for a static text.
  - **The leaderboard's label** shows about 23 characters, then "..." (I). Live, as the
    strings spike found: a score or a level, not a board.
  - **Cells:** ■ □ ● are one width; ㅁ, the full-width space, Ｏ and ▒ are another (wider).
    █ ▀ ▄ ░ ▓ ▌ ▐ Ⅰ are not in the font and come out as narrow boxes, so half blocks are
    dead. Colour codes take no width.
  - **Colours:** 02 03 04 07 08 0E 0F 10 11 15 18 19 1B 1C 1D 1E 1F each draw a colour of
    their own (16 is 04's white; 01 takes the line's colour). **Grey sticks:** after 05,
    every later code on the line is ignored and the rest stays grey, so empty cells must not
    be grey. 06 was only seen after 05; a second round tests each code on a line of its own.

  **Second round played 2026-10-16** (`probes/ui-spike-2.*`): **only 05 sticks**; every
  other code lets later codes through, and 06 is red (as 08). A board made in the game and
  shown by one Display Text a frame draws right: orange piece, coloured stack. Empty cells:
  15 (brown) nearly vanishes over dirt, 18 (dark green) and 0E (blue) read on black, **1E
  (lavender) reads on black and over terrain and is no piece's colour**, so it is the
  default for an empty cell. How long a line lasts was not caught (under six seconds, from
  G), so a view that has not changed is still shown again once a second.

  So S2's first surface is `ui.lines(player, () => <…/>)`: the text lines, one Display
  Text a frame when the view's inputs changed (and again before the lines fade), ten rows
  under a header. The objectives and the label stay as plain made texts.

**As built (2026-10-16, IR 17).** JSX in a `.tsx` file (the entry may be `main.tsx`): the
compiler options say `jsx: react` with the factory `__jsx`, so TypeScript type-checks every
element against `JSX.IntrinsicElements` and a JSX expression is a `string`. The elements are
`<line color>` (a line of its own; a line break goes before each one but the first thing
written), `<span color>` (its colour comes back after it, lazily: the parent's next piece says
it again), `<cell color>` (■ in its colour; 0 or none is □ in lavender — a board's cell) and
`<bar value max width color>`. A colour is one of `textColors`' names (the codes the spike
measured) or a number of the program's. `{…}` is the program's value; `cond && …`, `?:` and
`.map((x, i) => …)` are its if and its loop — unrolled over a list the script has, so a board
drawn over `[...Array(10).keys()]` reads its cells at constant indices. Nothing in a text can
wait.

- **Lowering:** a JSX text is not a template. It has a buffer of its own (`buildText` writes
  parts at its end, `reset` empties it; `built` reads it), so a 100-cell board is written in
  place, never copied whole per piece. Parts gain `char`, a byte from a number. JSX is never
  hoisted (`hoist.ts#hasJsx`); outside a program `__jsx` makes the same text at build time
  (`compiler/jsx.ts`).
- **`ui.lines(player, () => …)`** is a task (`start`, one slot) that loops: built and printed
  when a flag says the view is stale or 24 frames after it was shown (the lines fade in under
  six seconds). `views.ts` declares the flag first in the program, finds what the view reads
  and sets the flag after every statement anywhere in the program that writes it. A view that
  reads the game is built every frame. It gives back the Task (`board.cancel()`).
- **Measured in the lifted game:** a static 10×10 board costs ~360 actions a frame when nothing
  changed, ~63k on a frame it is built and printed. Nothing Remastered refuses.
- **Found on the way:** the freeze check called `while (move(0, 1, 0)) {}` endless: a call in a
  loop's condition that writes what is outside it now counts as changing it. And, played
  (the user held D and the piece "moved in place"): **the Python lowering did not
  short-circuit `&&` / `||`** — every item's code ran before any was tested, so
  `keyPressed(P1, "W") && !move(0, 0, 1)` turned the piece every frame in the game and never
  in the simulator. Fixed (an item after the first that calls, pops or draws a random number is
  worked out inside the test of those before it); `probes/game-short-circuit.ts` fails on the
  old lowering in the lifted game and passes now. With it fixed, Tetris costs ~645 actions on
  a frame nothing moves, ~77k on one the board changes, 7.5k a frame on average.
- **Not yet:** components (`<Row />`: call a function in braces instead), `Array.from`, the
  per-cell cost (~600 actions: the colour byte and the glyph are copied in; a cell could be one
  dword), the editor's workspace knowing `.tsx`, guide and README (wait for 4.0).

**Held keys, played 2026-10-16** (`probes/key-held.tsx`, Remastered): a key held down reaches
the game on every frame it is down — the strip stays solid — and a tap is two or three frames
of it, counted as one press by `keyPressed` (MSQC's KeyDown since `b09f04d`). So `keyHeld()`
(MSQC's KeyPress, sent each frame) works today, for every player, through the same path as a
press: S3's movement needs no `Local<T>` and no `sync()`. Magenta probe 7's "one event a press,
no key-up" was its own setup; R0's `GetKeyState` reading agrees with what was played.

**Pixels made of units, played 2026-10-16** (`probes/unit-pixels.ts`, steps A–D; E not yet
reported). A board can be drawn with units on the map and the minimap:
- **Colours:** nine Overlords, P1 … P8 and P12, show nine colours on the minimap once the board
  is in sight (your own units are green there). Player 2 is a computer and its AI moved its
  Overlord a cell, so a board's owners are P1 and the empty slots P3 … P8 (P12 too: Remastered
  made it, the lifted game did not).
- **Vision:** Map Revealers of Player 1's lift the fog over the board. The lifted game never
  makes a Map Revealer — a gap in scm-sim, not the game.
- **The minimap merges neighbours:** units 64 pixels apart and of one owner join into one block,
  so a piece reads as a solid shape.
- **Overlords** sit on their cells on any ground. Science Vessels are wider than a cell and
  zigzag; Pylons, Flags and small items miss cells where the ground will not take them, and
  **Remastered prints "WARNING: Unit unplaceable! (Protoss Pylon) (1024,2304)" in the text lines
  for every Create Unit that fails** — so a unit board must never ask for a cell it cannot have,
  or it scribbles over a text board beside it.

### S3. A hero moved with the keys

W A S D move a hero, the mouse aims, a key casts. The map plays as an action game.

```ts
on.key("W", (p) => heroOf(p).order("move", ahead(heroOf(p), 64)));
const aim = await sync(localMouse());          // Local<Point> → Point, the same on every machine
```

- **Keys held:** Magenta 7 found that Remastered sends one event a press and no key-up, so
  "held" does not reach other machines today. R0 found that the keyboard region of
  Remastered's emulator calls `GetKeyState`: reading it gives the key's state on the local
  machine, now. That is a `Local<boolean>` (B5), and `sync()` makes it shared a few frames
  later.
- **Movement** is a location centred ahead of the hero and Order to it (positions are never
  written; Magenta 6 and R0). B6 gives the directions and distances.
- **Checking it:** A3 runs the map in two copies with keys held on one, and the copies must
  stay the same. That is the whole point of B5's type, shown working.
- **Needs:** B2 (`on.key`), B5 (`Local`, `sync`), B6 (directions).
- **Probe:** the first, before B5 is built: hold a key and read the keyboard region every
  frame in Remastered; then the same in a two-person game, to see each machine reads only
  its own.

### S4. Bad Apple

Added 2026-10-17. The shadow-play music video drawn by the game while the song plays, as the
renderer showpiece before a raycaster. It asks the questions a renderer has to answer —
where the game can draw, how fine, how much a frame costs — on a video that is mostly the
same from one frame to the next. A raycaster is the opposite (every column changes when the
player turns), so whatever S4 builds has to be cheap for a whole new frame too, and S4's
scene cuts are where that is measured.

**Where it draws.** Three surfaces, best first:

| Surface | Resolution | Known |
| --- | --- | --- |
| Fog of war, on the minimap | 128 × 96 on a 128 × 96 map, one tile a minimap pixel | works in the lifted game (below); Remastered's drawing of it is the probe |
| Units as pixels, on the minimap | ~40 × 30 filled (the 1,700-unit limit) | S2's unit-pixel probe; grey levels if Remastered's minimap takes custom colours (unknown) |
| Glyphs in the text lines | 11 rows × ~60 cells | S2, played; which glyphs exist is read from Remastered's font (below) |

#### Fog of war as a framebuffer

Found 2026-10-17 in the 1.16.1 decompile, OpenBW and the lifted game:

- **How the game keeps fog.** Each tile has a byte of "visible" bits and a byte of
  "explored" bits, a bit a player. A unit reveals at once when it is made or moves
  (`refresh_unit_vision`), and revealing only ever adds: nothing turns a tile dark again
  except a wipe. The wipe is in the frame step (`0x4D94B0`): a countdown at **`0x51CE98`**
  goes 100 → 0, and at 0 every tile's visible bits are cleared (`0x480880`) and every unit
  reveals again. Optical Flare sets the countdown to 1, so the game itself already
  asks for a wipe on the next frame.
- **Remastered's emulator allows `0x51CE98` both ways** (`data/remastered.json`, from R0),
  and units.dat's sight range (`0x663238`) both ways too; `stats(t).sight` is already in
  the language, played by Magenta.
- **The order of a frame** (`0x4D9670`): the frame step (countdown, wipe, units reveal)
  runs before the triggers, and the screen is drawn after both.

So a frame of video is painted like this, in one trigger pass:

1. for each brush: set the revealer's sight, centre a location on the brush, Create Unit a
   Map Revealer there (it reveals at once), Remove Unit it;
2. write 1 to the countdown.

The revealed tiles stay visible through the draw with no unit left on the map. The next
frame's step wipes them before the triggers paint the next picture, so nothing ghosts.
Tiles revealed once stay *explored*, so the picture is three-toned: never seen (black),
fog (dark) and visible (bright). The video opens on black, which is the never-seen board.

**Run in the lifted game** (`fog-spike`, scratch harness, 2026-10-17): the countdown is
seen at 99 … 0 every 100 frames untouched; written to 1, the next frame wipes. With two
brushes a frame (sight 2 and 4, the sight byte changed between the two Create Units) and
the positions alternating, every frame shows exactly that frame's two brushes visible and
the last frame's as fog. No ghost, no unit left alive.

**The brushes are the game's sight masks.** A Map Revealer is a flyer (units.dat flag
`0x4`), and air sight takes a path of its own (`reveal_sight_at`, in the air branch): it
leaves out the 3 × 3 core, so **sight 0 reveals nothing**, and every mask is a little
lopsided (one row more above the centre than below). Measured, in tiles: sight 1 = 3 × 4
(12), 2 = 28, 3 = 52, … 11 = 480. A ground unit's sight 0 is a plain 3 × 3, but ground
sight is cut by higher ground, and a revealer made ground (its flyer flag cleared before it
is made; `0x664080` is allowed) is untried.

**What a frame costs, worked out on test pictures** (128 × 96, greedy cover of the visible
pixels with masks that never touch a dark one):

| Picture | Brushes | Missed |
| --- | --- | --- |
| A dancer, black on white | 140 | 0.3% |
| An apple, black on white | 83 | 0.5% |
| "Bad Apple" in type | 143 | 0.5% |
| The dancer, white on black | 88 | 10% |

With five sight values (1, 2, 4, 8, 11) instead of all eleven it takes about 5% more
brushes. Thin *dark* detail is kept (fog fills the gaps between brushes: fingers 3 pixels
wide came out), thin *bright* detail under three tiles is lost. Bad Apple is mostly dark
figures on white, the case this surface draws best. For the white-on-dark scenes the
encoder may cover a few dark pixels next to a thin bright line, so it is drawn a pixel
too thick rather than not at all.

Every frame is drawn whole, so there is no diff to keep and a scene cut costs what any
frame costs. At ~150 brushes and some ten actions each (location, create, remove, a sight
write when the size changes), a frame is a few thousand actions against A4's budget of
500k. The data is ~3 bytes a brush (x, y, size): at most ~2.4 MB for 3:39 at 23.8 frames
a second before using what frames share. How big a map Remastered loads is not known.

**Read in Remastered's own code** (the Ghidra project `scr12310-full` and the R0 emulator,
2026-10-17; offsets from the image base):
- **The countdown write reaches the game.** The emulator's region for `0x51CE98` is backed
  by a real variable at `+0x1067C0C` (it held 20 in the dump), and Remastered's frame step
  (`+0x31C610`) is 1.16.1's line for line: 100 → 0, the flag, the wipe (`+0x3606C0`, the
  same OR of 0xFF into every tile). Optical Flare's routine still sets it to 1. The sight
  table is backed at `+0xE5A860` (Marine 7, Ghost 9, Vulture 8, Goliath 8).
- **The minimap draws fog a tile at a time, at once** (`+0x361980`): each tile's visible
  and explored bits against the local player's masks pick one of the remap tables at
  `+0xAD0200` (never seen, fog, visible), and the terrain's minimap colours go through it
  into the picture. No blur, no fading: the minimap shows the bits as they are when it is
  drawn.
- **Fog is in the multiplayer checksum** (`+0x3A0FF0` hashes one row of the tile array a
  frame). Painting is the same on every machine, so this is safe; a fog write made on one
  machine only would desync.
- Not found: the code that builds the main view's fog. The shaders have no fog shader;
  `mask.glsl` (black, alpha from a texture's red) and `blur.glsl` (a five-tap Gaussian) are
  the likely pair, which would give the soft edges, but whether it fades over time is the
  probe's to see.

**Open, for a probe in Remastered:**
- how the main view draws fog that changes every frame: at once or faded (fading would blur
  motion), and how soft the edges are;
- how often the minimap is redrawn, and how the three tones look on snow (Ice) against dark
  ground;
- whether a created Map Revealer lands on the location's centre (Remastered makes them;
  1.16.1 refuses: `lifted-create-unit-findings`), and whether a sight write between two
  Create Units in one pass holds as in the lifted game;
- how many brushes a frame before the game stutters (the unit-pixel probe made 80 a frame
  with no slowdown);
- a revealer made as a ground unit, for the 3 × 3 brush.

**The probe, built 2026-10-17** (`probes/fog-probe.ts` + `probes/fog-probe.py`, made by
`probes/lib/fog-gen.mts` on a 128 × 96 snow map from `probes/lib/fog-base-map.mts`; copied
to `Maps/TrigScript/trigscript-s4-fog-probe.scx` with an answers sheet). Steps A–H: a brush
jumping with the countdown written (A) and not (B), the eleven sizes (C), a brush sliding a
tile a frame (D), four pictures (E), a 72-frame animation (F), the dancer painted 1, 2, 4
and 8 times a frame (G), ground revealers beside air ones (H).

Run first in the lifted game with Overlords for the revealers (1.16.1 keeps no Map Revealer
a trigger makes), the tile array read every frame against the encoder's own picture:
**0 tiles differ** in every picture, every animation frame and at 8 paints a frame. A brush
centred on the last two rows or columns is moved inward to fit the map, so the encoder keeps
centres two tiles from the edge (the dancer then misses 58 tiles instead of 27). Ground at
sight 0 is a 3 × 3 (9 tiles), at sight 1 21 tiles.

Cost (A4's tap, conditions + actions a frame): a picture of 84–143 brushes 25k–42k; the
animation 41k on average, 48k at most; 8 paints a frame (~1,100 brushes) 322k, still under
the 500k budget. About 300 a brush read from the table, most of it `f_dwbreak` unpacking
x, y and size from one dword: a table of pixel positions laid out ready to copy is the first
thing to make cheaper. `game-check`: 0 accesses Remastered ends the game on, 0 ignored, 0
never seen.

**Played 2026-10-17** (Remastered, hosted as multiplayer alone, recorded at 2560 × 1440;
frames taken out of the recording and set beside the encoder's pictures):
- **The countdown write works.** A: the brush's old place drops to fog the frame it jumps;
  B, with the write left out, both places stay lit until the game's own wipe.
- **A sight write reaches the game a frame late.** Every brush of a pass came out at the
  size written last in the pass before: the sizes row (C) was eleven blobs of sight 11, and
  the dancer (E) lost her arms and legs to brushes of the largest size. A and D, one size a
  frame, were right. So the size can't change within a pass: round 2 gives each size a unit
  type of its own (eleven flyers, none with a sight upgrade), each type's sight written to
  the same value every frame.
- **The minimap is blurred** in Remastered graphics: soft round blobs, not tiles. The
  routine read in the code (`+0x361980`, 2 × 2 pixels a tile) is likely the Classic path;
  round 2 is played in both.
- **On the screen** fog over snow is a soft, only slightly darker grey; the strong contrast
  is never-seen black against lit snow, which can be had only once per tile.
- **"Cannot create more units."** at 8 paints a frame (~1,100 made and removed): a removed
  unit keeps its slot until the next frame. The lifted game agrees (round 2: from 959 a
  frame, not at 822). A picture needs 84–160.
- **No slowdown** at any step: the step texts stay on the same offset from game time.

**Round 2** (`probes/fog-probe-2.*`, `probes/lib/fog-gen-2.mts`, copied to
`Maps/TrigScript/trigscript-s4-fog-probe-2.scx` with an answers sheet): A again, the sizes
as eleven types (C), the pictures (E), the animation (F), ground Map Revealers at sight 0
in steps of their own (H), and 3 to 10 paints a frame for the unit cap (I). In the lifted
game: 0 tiles differ in C, E and F; the dancer costs 32k a frame (41k with the sight byte
written per brush); `game-check` clean.

**Round 2 played 2026-10-17**, once in each graphics mode (both recorded, minimaps set side
by side frame for frame):
- **One unit type per size works.** The sizes row grows left to right in both modes, and the
  pictures keep their thin parts: the dancer has her hair, both arms, the fingers and both
  legs; "Bad Apple" reads as type.
- **Classic graphics draws the minimap a tile a pixel, sharp** (the `+0x361980` routine);
  Remastered graphics blurs the same picture by a few tiles. Classic is the one that makes
  the video. A map cannot choose the mode, so the map says so when it starts.
- **Ground revealers work in Remastered:** the Map Revealer with its flyer flag cleared, at
  sight 0, drew 3 × 3 squares beside the air brushes' 3 × 4. (The flag write took effect
  within the pass, unlike the sight write.) A twelfth, finer brush.
- **"Cannot create more units."** from 7 paints a frame (959 made and removed), not at 6
  (822) — Remastered and the lifted game agree to the step. A picture needs 84–160.
- **Never-seen black is a third tone that runs out.** The first picture over a board that
  earlier steps had partly lit came out a patchwork: black where nothing had been lit yet,
  fog grey where something had. A video has to light the whole board once first (or use
  the black on purpose, once), so every figure is the same fog grey.
- **The camera's box is drawn on the minimap**, over the picture. The video's map needs room
  off the board to park the camera: a 128 × 128 map with the board in the top 96 rows keeps
  the minimap at a tile a pixel and puts the box below the picture.
- On the main view, fog over snow is a slightly darker grey in both modes, soft-edged in
  Remastered. The main view is not where the picture is.

So the renderer is settled: twelve brushes (a ground 3 × 3 and eleven flyer sizes, each its
own unit type, sights set every frame), made and removed in one pass, the countdown written
after it, the board lit once before the first picture, watched in Classic graphics.

**The video, built 2026-10-17** (the user: fetch one, put the song in the map). The PV
(YouTube FtutLA63Cp8, 480 × 360, 219.1 s) taken to 5,216 frames at the game's own rate
(`fps=1000/42`, area-averaged to 128 × 96, threshold at half); `probes/lib/bad-apple-encode.mts`
(a binary heap over every placement of twelve brushes — the ground 3 × 3 and the eleven air
shapes — then a 3 × 3 on every light tile still dark, so a thin light line is drawn a tile
thick rather than lost): 166 s on 20 processes, **117 brushes a frame on average, 386 at
most**, 0.74% of tiles off from the threshold picture, a table of 2.45 MB (1.34 MB gzipped;
only 19% of brushes carry over from the frame before as they are). `bad-apple-map.mts`
(128 × 128 snow, the song in the archive), `bad-apple-gen.mts` (the eudplib: the board lit once
at frame 2, ten seconds to switch to Classic, the song and the video from frame 240). The
table goes in as a data file (`EXTRA_FILE` in `build-fixture.mts`): a plugin's source may hold
512 KB, data files 4 MB in all — a limit a built-in video import has to plan around.

In the lifted game: **all 5,216 frames on the board exactly as encoded**, nothing lit below
it; 27.7k actions a frame on average, 90k at most; `game-check` clean (618,861 accesses, none
Remastered refuses). Maps: OGG song 4.4 MB, an 8-bit WAV fallback 6.3 MB. Not known until
played: whether Remastered loads a map this size, plays OGG from a map, and keeps the song in
time with the frames.

**Played 2026-10-17: it works.** The OGG map loads, the song plays, and the video runs on
the Classic minimap from start to end (the user's recording, 2560 × 1440). Measured by
correlating the board's brightness in the recording with the source frames, and the
recording's sound with the source song, over the whole run and in 25-second windows:
the picture follows the source with a correlation of 0.998; **the picture leads the sound
by 23 ms**, the same in every window to within one recorded frame — no drift over 3½
minutes, no stutter. Left as it is (half a game frame, below notice).

The weak point is contrast: fog over snow against lit snow is about 100 against 140 on the
minimap. The minimap's fog colours come from a remap table (1.16.1 `0x59C2C0`, four 256-byte
tables by visible / explored state, read by `0x4A3A40`; Remastered `+0xAD0200`), but the table
lies outside every region Remastered's emulator maps (a read ends the game). So contrast comes
from the terrain: the tile whose lit and fogged minimap colours lie furthest apart.

**The terrain survey (2026-10-17).** For each tileset a map whose tiles are every distinct
megatile once (1,346–4,668 of them), loaded in the lifted game; each tile's minimap colour
read from the buffer at `0x59C190`, its colour in each state through the tables at
`0x59C2C0` (state = visible × 2 + explored), and the tileset's palette. Our snow: lit 156,
fog 96 (the recording agreed). The best: **Badlands tile 23778** (and the same white in
Jungle and Twilight) — **lit 255, fog 104, never seen 4**, 2.5 times the difference. A board
can be one tile repeated: the game draws the tile ids the map holds. The whitest tiles are
not ground a unit stands on, so that board is drawn with the air brushes only
(`BA_AIR_ONLY=1`): 119 brushes a frame, 1.17% of tiles off instead of 0.74% (thin lines a
little thicker). Fully walkable tiles top out at a difference of 95. Built as
`trigscript-s4-bad-apple-white.scx`; in the lifted game all 5,216 frames exact, `game-check`
clean. Not yet played.

#### Glyphs in the text lines

Read from the install through kascade (2026-10-17). The text lines' shapes come from
`font/bl.ttf` ("BlizzardGlobal", TrueType, 512 units an em), the only font in the install
that fits every played fact (■ □ ● one width, ㅁ U+3000 Ｏ ▒ another, █ ▀ ▄ ░ ▓ ▌ ▐ Ⅰ
missing). The game's font sets (`+0x3484A0`, `+0x3466E0`) chain a Latin font first, then
bl.ttf; a Korean, Japanese or Chinese client puts Kostar, UDTypos or arud first instead.

| Advance | Glyphs |
| --- | --- |
| 427 | ■ □ ▣ ▤ ▥ ▦ ▧ ▨ ▩ ▼ ○ ● ◐ ◑ |
| 358 | ▲ △ ◆ ◈ |
| 393 | ▶ ▷ ◀ ◁ |
| 512 | ▽ ◇ ◎ ▒, box drawing U+2500–254B, arrows, U+3000, full-width forms, kana, CJK, Hangul jamo, 〓 ☆ |
| 461 | Hangul syllables |

- **No Braille** and no half or quarter blocks: ▒ is the only one of U+2580–259F.
- **A grey ramp at one width** (427, ink measured in the outlines): ○ 11%, □ 13%, ◐/◑ 18%,
  ▤ 19.5%, ▣ 20.5%, ▧ 22%, ▦ 24%, ● 25%, ▩ 27%, ■ 33%. Four levels: □ ▤ ▩ ■. ◐ ◑ split a cell
  left and right; nothing splits it top and bottom.
- The 427 shapes are small squares with a gap between them; ▒ and the box-drawing glyphs
  fill their whole 512 cell and join edge to edge.
- Six 427 cells (2,562) line up with five 512 cells (2,560).
- **A Korean client breaks the board:** Kostar draws the shapes and Hangul all at one width
  (900 of 1,000), so ■ and ㅁ come out the same width there.
- Not checked: which size the text lines use (font10 is the likely one), and how the
  widths round to pixels in the game. A probe line of ■▣■▣ over □□□□ answers both.

So the text lines can carry a four-level picture, but only 11 rows of it: the fog is the
picture, and the text lines are for lyrics and a small second copy.


#### Everything else that makes it look good

- **The sound.** 23.8 frames a second on Fastest against the video's 30: frames are chosen
  by time. Open: whether Remastered plays a 3:39 sound from a map (OGG or WAV) and how
  large; whether the frames keep time against it (under 500k actions they should); chunks
  restarted every few seconds as the fallback.
- **Every surface at once:** the video in fog on the minimap; the main view centred on the
  board, where the same fog is drawn with Remastered's soft edges; the lyrics in the
  transmission line, coloured word by word with S2's JSX; the time in the leaderboard
  label.
- **The encoding is most of the look:** frames blended before thresholding at 23.8 fps,
  the error spent on outlines (the silhouette's edge is what people recognise), brushes
  kept from one frame to the next where they still fit.
- **The music and the video are not ours.** The song is Alstroemeria Records', the video
  is Anira's. Fan remakes are a long tradition, but whether a map with the song in it goes
  on scmjs.dev or the registry is the user's decision; the video alone with the song
  played beside it is the safe form.

**Needs from the language:** a video imported at build time (`import video from
"./bad-apple.webm"` → a table of brushes, B8's machinery), typed memory for the countdown
(B7: `memory.vision.countdown`, allowed both ways by R0), and the lifted game's test of the
whole video read back from the tile array and held against the source frames (A2).

### S5. A raycaster in the fog

Added 2026-10-17, with B6. A 3D maze on the minimap, walked with W A S D: `probes/raycaster.ts`, the textbook DDA
raycaster (Lode Vandevenne's, a ray a column stepped from grid line to grid line) written as any TypeScript would
have it, fixed numbers for its fractions. 42 columns 3 tiles wide over 78 rows; under them the maze from above, three
tiles a cell, the player blinking on it; a way out that flickers; `I` switches between light walls on fog and dark
walls between a lit ceiling and floor.

**How it draws: `fog.columns(player, x, y, layout, heights, shaded?)`.** A brush every 3 × 4 tiles took 860 brushes a
frame in that maze, 1 008 at worst: past the game's limit of about 950 unit creations a frame. The columns are drawn
instead as rectangles whose covers the encoder works out when the script is built: a band across every column as deep
as the shallowest, a band a group of six as deep as that group's, and a bar a column for the rest, each half above
and below the middle (light ink) or below the top and above the bottom (dark ink). A cover a rectangle depth is a
table; a single column's bar is the smallest brush stacked, worked out rather than read. Shaded columns (the other
face of the walls, so corners show) are drawn hollow, lit a brush deep along their top and bottom edges: two brushes a
column. Lines across them at their quarters looked best but cost two dozen a column.

**Measured in the lifted game** (`scripts/fog-frames.mts`, which plays a map headless with keys held and writes the
fog as pictures): about 280 brushes a frame, 440 at worst over a walk through the level; 220k conditions and actions
a frame on average, 252k at most — the rays about 150k of it (four fixed multiplies and three divides a column, after
the ray's direction is stepped across the camera plane instead of computed a column at a time), the drawing the rest.
The tests hold the game's fog against a floating-point raycaster column by column (within a row) and pass in the game
and in the simulator, which now draws the fog of units a program set the sight of.

**Played (2026-10-17), three rounds.** Round 1: it works in Remastered. Its minimap changed 12 times a second, as
Bad Apple's recording does: Remastered redraws the fog on the minimap every other frame — so `fog.show(2)` keeps a
picture two frames and the raycaster draws every other one, half the work for the same picture. Round 2: panelled
faces (lit bands at the quarters) "look weird": combs. Six looks mocked up on the same views (solid, hollow,
panelled, outline, seams, floor lines); the user chose **outline** — every wall as its edges, top and bottom and a
column lit whole where one face meets another — now the default of `fog.columns` with its `faces` argument. Round 3
(outline, about 110k a frame): "it looks great", rendered cleanly throughout, and the way out was found in 22 s.

**Not yet:** Textures, sprites
(a monster drawn as a scaled picture in front of the walls), a floor with distance, more than one level.

### S7. Für Elise, the third Showcase (asked 2026-11-08)

The user: "for our next showcase trigscript map i want to show off the sound/music capabilities … Für Elise with a
cool visualizer … make it sound as awesome as possible". Showcase #3 (the raycaster becomes #4; the two run
alongside).

**Decided (the user, 2026-11-08):** the arc, not plain piano — A as an intimate solo piano; the stormy D-minor C
section turns into a full arrangement (strings, low brass, timpani) switched in with `Band`; the last A back to solo
piano in a big hall, ending on the soft final chord. Probes first: one for the sound, one for the visualizer's timing.

**Why the library needs work for a solo piano** (read 2026-11-08):
- `sampler()` takes one recording and pitches it everywhere — away from its root the notes sound sped up or slowed.
  `fmSynth` gives an electric piano, not a grand.
- `midi()` snaps every note to a step grid at the file's first tempo; velocity only changes loudness, not tone; no
  sustain pedal. A grid Für Elise sounds like a ringtone; the piece lives on rubato and pedalled arpeggios.
- Played note by note, a sound starts on a 42 ms frame plus the mixer's 21.3 ms grid (sd 7.8 ms against the same
  song pre-mixed). Under a band that is not heard; a lone piano's sixteenths (~115 ms) would wobble. So the piano is
  **rendered** (`render` / `stems`) and the visuals follow the note timeline known when the script is built.

**The plan:**
1. *Sound.* A multisampled instrument in `trigscript/music`: recordings across the keyboard, velocity layers (a soft
   note sounds soft, not just quieter), release samples, a sustain pedal with sympathetic resonance. A performance
   that is not a grid: notes at their own times and velocities, a tempo map (rubato), pedal. Sources: the Salamander
   Grand Piano V3 (Alexander Holm, CC-BY 3.0 — credit in the map description and the docs) and VSCO 2 Community
   Edition (Versilian Studios, CC0) for strings, brass and timpani. Both are additions every later map can use.
2. *Visualizer.* Minimap: notes falling onto a keyboard row that lights as each key sounds, coloured by hand (the
   Overlord colour board, `probes/lib/unit-screen.ts`). Main screen: StarCraft as the stage — a visible effect on each
   note (melody, the left hand's arpeggios across a terrain keyboard, big effects on the C section's chords).
3. Showcase build, recording, the Showcase entry in scm-js docs/trigscript.md — as Korobeiniki did.

**Rights (keep):** Beethoven's score is public domain; the transcription and the arrangement are ours, written from
the score — never an existing MIDI file or someone's arrangement. Samples only from the two libraries above (or
another with a licence that allows putting them in a map). Never a Blizzard sound. Nothing called "Für Elise" by
anyone else's name.

**Probes (2026-11-08):** branch `fur-elise` (sound: worktree ~/github/plugin-trigscript-fur-elise) and
`fur-elise-visual` (visualizer: worktree ~/github/plugin-trigscript-fur-elise-visual). Each records its results
below in its own subsection.

#### S7 sound probe (built 2026-11-08)

Branch `fur-elise`, three commits on the library and one on the probe; not played yet.

**The library gained:**
- *`.samples` files* (`compiler/samples.ts`): a sampled instrument among a script's files — recordings and zones as an
  SFZ instrument has them (keys, strengths, attack / release / pedal triggers, volume, amp_veltrack, ampeg_release,
  rt_decay, tune, keytrack, round robin, lorand/hirand), 16-bit coded without loss (fixed predictors and Rice codes,
  about a sixth of 16-bit in base64 for a piano's decaying notes). Decoded when a build first needs a recording; a
  check names everything by key without decoding. `scripts/make-samples.mts` makes one from an SFZ file or a folder
  named by note (`--keys --layers --seconds --octave --detect --pitch`). `samples(zones)` makes one in a script from
  its own clips (imported `.sound` files, say). In the full declarations only, not the compact one a language model
  reads (it would go over its third).
- *`music.sampled(set, options)`*: the recording nearest each key (moved at most to it), the one made at the note's
  strength; let go, 60 dB down over the zone's release and the release zones play (damper, string resonance, quieter
  the longer it was held). Instruments may `strike` at a velocity (a pattern's "@" picks the recording) and play a
  performance's notes `together`: the pedal holds what is let go and sounds itself, a re-struck key cuts the sound
  before, `resonance` adds sympathetic strings.
- *`music.perform(options, parts)`*: a score's notation a part at a time — lengths with dots and triplets, ties,
  rests, `@` velocities, staccato, accents, pp … ff and hairpins, `ped` / `*`, bar lines checked — at a tempo map
  ([bar, bpm] points), holds and seeded unevenness. It returns the timeline the visualizer needs: each note's `at`,
  `end`, `pitch`, `velocity`, `part`, `voice`, `bar`, `beat`, `frame`; `bars`; `pedal`. `music.render` mixes it (parts
  on one instrument played together, heard as the first of them) and takes `loudness` (LUFS before the limiter).
- *`Clip.lufs`, `loudness(lufs)`* (BS.1770-4; a clip of one channel measured as heard from both sides, as the game
  plays it) and *`Clip.resonance({ pedal })`* (a comb filter a string, A0 … E6). ENGINE stays "sound 3": no existing
  clip is made differently.

**The probe** (`probes/fur-elise-sound.ts`, sheet `probes/answers/fur-elise-sound.txt`, transcription
`probes/lib/fur-elise-score.ts` from the Breitkopf & Härtel complete edition on Wikimedia Commons; instruments by
`probes/lib/fur-elise-sound-gen.mts` from ~/github/samples, never committed): five rendered items, each announced —
1 the old single-sample sampler on the grid, 2 the Salamander grand on the grid (mf), 3 the A section played (tempo
map, dynamics, Beethoven's pedal marks, resonance 0.07, hall plate 0.84, 49 s), 4 the storm C1 … C17 with strings,
horns, trombones, tuba and timpani (32 s), 5 the theme's last bars into the storm (46 s). Map 3.5 MB, the five Oggs
3.36 MB (quality 6), the run 5,377 frames (3:46). Measured on the decoded files: −17.0 LUFS for 1–3, −15.1 for 4–5,
true peaks −1.4 … −6.5 dBTP; the limiter takes at most 2.5 dB off the theme's loudest notes (at −16 it took 5.7, so
−17), 4 dB off the storm's hits. The orchestra's parts balanced by measuring each alone. Lifted game (game-check,
5,800 frames): 0 ending, 0 never seen; the labels and items on the frames written. Instruments: piano 125 MB of
`.samples` (483 recordings, keys 28–91, 16 layers, 10 s), VSCO 2.1–15 MB each; a check 2.8 s, a build 18 s.

**Found on the way:** the first loudness read mono clips 3 dB low against the game (which plays one channel from
both sides); a re-struck key's release tail ran on under the new note (now cut); bar 11 marked mp stood 4 dB over the
rest and the limiter flattened it (now p with the melody note leaning).

**Open:** the user's ears — items 1–5 and the questions on the sheet (resonance amount, hall, balance, the change into
the storm). The editor cannot make a `.samples` file, and a map keeps a script's files: a 125 MB piano in the map is
out of the question — a sampled instrument wants to live outside the map (a library the plugin fetches, or the
user's disk) with only the renders inside. Velocity crossfades between layers and per-note release velocity are not
modelled. The C section's bars C6 and C16 were hard to read in the scan (C6's chord read as C4 F#4 A4 over D#2, a
diminished seventh to the E of C7; C16's bass as A2).

**Played 2026-11-09** (recording StarCraft 2026.11.09 - 05.02.42.14.mp4): the user, "sounds great". Measured against the
five files: each heard whole (fit 1.000), at the file's level (+0.7 dB), no drift, stereo kept, nothing at full scale;
the game's text shows the ü. The sheet's choices were not answered one by one, so the defaults stand: the orchestra in
the storm only, a smaller room for the first A and the hall for the last, −17 / −15 LUFS, all 16 piano layers.


#### S7 the full soundtrack (built 2026-11-09)

After the sound probe ("sounds great") and the visualizer probe (one long clip keeps time with the game, a steady
~95 ms; a clip a bar wanders −40 … +30 ms): the whole piece is one Ogg, the sections with their tails only a fallback.

- **The notes** (`probes/lib/fur-elise-score.ts`, from the same 1888 Breitkopf scan, every repeat taken): the A
  section (pickup, 1 … 7 and the first ending, 1 … 7 and the second, the middle part 9 … 21 with its first ending, and
  again), the F major episode B0 … B15 (B0 the second ending's C7; the tune with its grace notes as sixty-fourths; the
  thirty-second passage twice, the second as an echo; the E–D# back), the theme again, the bar of drumming A and the
  storm C1 … C17, the arpeggios in sixteenth triplets P1 … P3 (P3 an octave up, the score's 8va) and the chromatic
  run P4 … P5, the theme a last time and the held A. Read against the scan: bars 12 … 14 — the left hand ends bar 12
  on E4 and starts bar 13 on E5 (slurred, not tied: the probe had it tied), the right hand's E5 E6 between; bar 14's
  E5 an eighth on page 1 and the last A, a sixteenth on page 2 (each as printed).
- **Unsure, chosen by harmony:** B12's left-hand chord (read G#3+B3; two sharps printed, one placed oddly), B6's
  left hand (E3 A3 C4 A3, then D3+D4, F3), B8/B10's three sixteenth chords (F4+G4, E4+G4, D4+F4+G4), the left hand's
  A minor chord under the arpeggios (A3+C4+E4), and as before C6 and C16.
- **Played** as item 3 was, extended: the theme's tempo shape every time (a little calmer on its repeat and its last
  time), the episode lyrical and slowing into the theme, the storm as item 4, the arpeggios flowing, the last bars
  slowing to the A held in the pedal (the score lets it go short). The pedal as printed, plus the last A's.
- **The arc:** sections rendered apart with `music.excerpt` — A, B and the theme again in the smaller room (plate 0.7),
  the storm and the closing in the hall (0.84) — and added up at their times, each tail under what follows, so the room
  changes where the storm comes in without a seam. The piano's sections share one gain (`together(…, { lufs: −17 })`,
  kept as loud against one another as played); the storm at −15 alone; the whole limited once.
- **Output** (`probes/fur-elise.ts`; previews in Maps/TrigScript/fur-elise-sound-preview/full/): the whole piece
  3:33.4 (the music 3:19, then the held A's ring and the hall), −16.7 LUFS, true peak −1.3 dBTP decoded, 4.2 MB at
  quality 6; sections A 0:00 (frame 0) 76.1 s −17.4, B 1:07.8 (1,613) 33.1 s −16.8, the theme again 1:34.4 (2,248)
  41.1 s −16.2, the storm 2:07.1 (3,027) 35.6 s −15.1, the closing 2:32.9 (3,641) 60.5 s −17.3. A build 34 s.
- **The timeline** for the picture: `probes/lib/fur-elise-timeline.ts`, written by
  `probes/lib/fur-elise-timeline-gen.mts` from the soundtrack's own build — 1,340 notes `[at, end, pitch, velocity,
  part, voice, bar, beat, frame]` (parts: right, left, then the orchestra's), the sections with their frames, the bars,
  the pedal. A program imports it as data, no samples needed.
- **Library:** `music.excerpt(performance, from, to)` (a pedal down before an excerpt is down already there, without
  its sound twice); `together(parts, { lufs })`.
- The piano's `.samples` now spans keys 28 … 101 (557 recordings, 137 MB): P3 reaches E7.

**Open:** the user's ears on the whole. The storm's short-term loudness (−13 … −16) is barely over the theme's loudest
bars (−13.7): at the probe's −17 / −15 the climax is bigger in sound, not much in level — lower the piano to −18.5 if
it should stand out more.

#### S7 visualizer probe (built 2026-11-08)

Branch `fur-elise-visual`. The question: does a piano roll drawn by the game look good, and does it stay with the music
when the music is rendered and the picture is played back frame by frame?

**How it is made.** Everything is worked out when the script is built. `probes/lib/fur-elise-score.ts` is our own
transcription of the A section (bars 1–22 with both repeats, 45 bars, 34 s) and a passage of our own in the manner of the
D-minor C section (14 bars, 10 s: chords on every eighth over repeated low D's, a diminished arpeggio over repeated A's,
a last chord), played on a tempo that moves (downbeats 6% long, `rit` bars slowing to their end), so the notes are not
on a grid. Bars 12–14 (the octave E's before the theme returns) are from memory and must be checked against an edition.
The sound is a stand-in: `music.presets.keys` mixed at each note's time with `mixdown`, a plate reverb, one Ogg a part;
the storm adds a pad. `probes/lib/note-timeline.ts` (tested in `tests/note-timeline.test.ts`) puts notes on the game's
clock (`frameNotes`: nearest frame, at least one frame long, chords marked), fits the keyboard (`keyRange`, `keyX`),
works out a roll's cells at a frame (`rollCells`, falling or rising, a row standing for `step` frames) and turns pictures
into changes (`changesOver`). `probes/lib/fur-elise-run.ts` (tested in `tests/fur-elise-run.test.ts`) lays the parts
end to end, draws every frame's picture and flattens the changes into four tables (x, y, unit and old colour, new
colour; 78,861 changes over 2,451 frames, 1.5 MB of payload). The program only reads them: per frame, the clips that
start, the text, the changes (made, taken away, or handed to another player with Give Units), the effects.

**The screens** (`probes/lib/fur-elise-layout.ts`, base map `probes/lib/fur-elise-map.mts`, 128 × 128 Space Platform,
Map Revealers placed): the minimap roll is Korobeiniki's Overlord board, a cell two tiles, a column a key, D2–E6 (51 of
the 64 columns), 40 rows a row every two frames (3.4 s ahead), a two-row keyboard (every key above, the white keys'
fronts below). The main screen is a stage on Platform: 30 white keys 20 px apart with the black keys a row above,
falling notes 12 rows of 18 px, all Flag-looking Spider Mines (the S6 spike's pixel, made with units.dat's flingy
written around each Create Unit). Colours by owner, set with CRGB: P3 white keys, P4 indigo black keys, P5 gold right
hand, P6 cyan left hand, P7 red storm chords, P8 black; P2 the computer owns nothing. The sync lamp is a start-location
ring at the view's top left, white on every frame a note starts and black otherwise.

**The parts** (seconds from the start): T 2, six clicks 24 frames apart in one clip with the lamp; A1 9, the A section,
the stage falling a row a frame; A2 22, from bar 9 the stage falls a row every two frames; C-a 45, the storm, white
keys flashing red for two frames on each chord, a Disruption Web over each downbeat for 8 frames; C-b 50, explosions
(a Wraith made and killed on each downbeat, three Battlecruisers on the last two chords; their death sounds are
heard); S1 57, the theme twice (17 bars, 12 s) as one clip; S2 72, the same as a clip a bar, each bar's notes mixed from
the frame the bar starts in and played on that frame, so each note lands where S1 has it; V1 86, the theme with notes
rising from the keys; V2 93, the keys alone; the end at 102.

**Found on the way, in the lifted game:**
- A Spider Mine made where it would overlap another is put beside its place, and one taken away in the same frame still
  counts until the frame ends. Recolouring by Remove + Create at the same spot moved the new one; Give Units (the
  owner, so the colour, changes where the unit stands) does not. The layout keeps every two mines at least 16 px apart
  and rows 18 apart; a falling cell that would overlap one of its frame or the frame before waits a frame (the D#5 next
  to a departing E5 was the case that showed it). With that, every frame of the run in the lifted game holds exactly
  the worked-out picture (test "every frame of the run …", 2,470 frames).
- A Disruption Web made by Create Unit is refused by 1.16.1; Remastered is for the play. Wraiths and Battlecruisers are
  made (seen with the kill left out) and none is ever alive after its frame. Reading their deaths gave 0 — the build's
  variables live in the deaths table, so deaths are no check for this.
- A probe's module-level `sounds` collides with a name of the build (`Identifier 'sounds' has already been declared`).

**Cost** (A4's tap, lifted game): 8,775 conditions and actions a frame on average, 54,932 at the most (frame 1078, the
storm's flashes and chords: 193 changes in one frame) — 0.09 ms on average, 0.55 ms at the most by Remastered's weights,
of ~15 ms. `game-check`: 321,098 accesses, 0 ending the game, 0 ignored, 0 never seen. Units for the pictures: under 600
at once. Map 1.66 MB (the payload, 1.5 MB, compresses well; the rest is the Ogg clips).

**What to measure from the recording** (sheet `probes/answers/fur-elise-visual.txt`; Remastered graphics, music off,
sound effects on, the whole run): T, each click against the lamp turning white — the plain audio-to-picture delay;
A and S1, each attack in the audio against the lamp, over 34 s and 12 s — the delay and any drift within one long clip;
S2 against S1, the same notes, each bar on the mixer's grid on its own (0–21 ms bar to bar); the minimap's redraw rate
from the roll's movement. Bad Apple's picture led its sound by 23 ms with no drift over 3½ minutes; if the delay here is
steady, the Showcase can shift the picture by a frame to meet it.

**Open, for the user after the play:** falling (A1/A2) or rising (V1) or keys alone (V2); a row a frame or every other
frame on the main screen; red flashes and Disruption Webs (if Remastered makes them) for the storm, or explosions with
their sounds, or neither; whether the Flags read as a keyboard (the S6 rule: bright, saturated colours only); whether the
minimap roll is big enough to show in the video or the main screen carries it alone. Not built: a fog-board roll
(Remastered graphics blurs the fog minimap and it has two tones, no hands; the unit board played well for Korobeiniki),
hallucinations (a unit's hallucinated flag is not its tint) and spells by order (no Cast order from a trigger).

**Played 2026-11-09** (recording StarCraft 2026.11.09 - 05.14.55.15.mp4): the lobby shows the ü; everything draws as
built. The picture leads the sound by a steady ~95 ms (clicks −88 … −100 ms; the music 85–115 ms in every 3 s window,
no drift over the 35 s A clip), so the Showcase starts each clip ~2 frames before its picture. A clip a bar (S2) lands
−40 … +30 ms off the one clip (S1), bar to bar: one clip a section or one for the whole piece, never a clip a bar. No
Disruption Web in Remastered either. The explosions show on the downbeats.
**Chosen (the user, 2026-11-09):** falling notes; the main screen a row every other frame (A2); the storm with red
flashes on each chord and explosions on the big downbeats only (their game sounds heard).

#### S7 the showcase build (built 2026-11-09)

Branch `fur-elise-visual`, with `fur-elise` (the soundtrack) merged in. `probes/fur-elise-showcase.ts`, lobby "Für
Elise": the whole piece as one clip, started two frames before the picture's frame 0 (the probe's ~95 ms becomes
~11 ms), the picture played back from tables worked out when the script is built.

**Generic over the timeline.** The soundtrack will change (an arrangement in a style still to choose), so
`probes/lib/fur-elise-showcase-run.ts` takes everything from `probes/lib/fur-elise-timeline.ts` (made again by
`fur-elise-timeline-gen.mts`):
- *The hands:* parts "right" and "left" when there are, else the two pitched parts with the most notes (the higher the
  lead). Drum parts (by name: drum, kit, perc, kick, snare, hat, cymbal, clap) are drawn on no roll; they still weigh
  in the downbeats.
- *The keyboards:* `fitKeys` (in `probes/lib/note-timeline.ts`, tested) takes the window of keys that holds the most
  notes within a limit and moves the rest in by octaves. Main screen: at most 40 white keys, 16–20 px apart, the last at
  view x 830. Minimap: at most 64 keys, the map's columns of cells.
- *The loud sections:* those whose mean velocity is at least 1.25 times the piece's. There the lead's chords (two or
  more notes on one bar and beat) are red and the white keys flash red for two frames on each.
- *The explosions:* the downbeats of the loud sections weighed by the velocities struck on them, the three heaviest at
  least four bars apart; the heaviest gets three Battlecruisers across the stage, the others a Wraith over each lead
  note. For Für Elise that picks C16, C9 and C1, the three bars the score marks with an accent.
- *The end:* the end line 48 frames after the last note is let go, the tables 15 s past it; then the program stops
  and the game waits, the keyboard up.

**Für Elise as it is now** (the 3:33 soundtrack, a stand-in until the arrangement is chosen): the hands play A1 … E7, 68
keys. The main screen holds all of them: 40 white keys 16 px apart from view x 206 (the probe's 20 px would need
800); a Spider Mine is 15 px square, so 16 apart never overlap, and only A1 and B1 sit under where the text lines
show. The minimap's 64 columns take A1 … C7, so E7's run shows an octave down there. The orchestra (violins … timpani,
the storm only) is drawn on the minimap in violet, under the piano: the minimap then shows the storm as the full
arrangement it is, while the main screen stays a piano keyboard; the orchestra's notes on the stage's keys would light
keys the piano does not play. Colours by owner (CRGB): P3 white keys, P4 indigo black keys, P5 gold right hand, P6
cyan left hand, P7 red, P8 violet. The sync lamp is gone.

**Checked.** `tests/fur-elise-showcase-run.test.ts` (keyboards, hands, loud section, explosions, flashes, no overlapping
Flags, the changes rebuild the pictures); in the lifted game the test "every frame of the piece shows the picture
worked out" holds over all 5,180 frames, and none of the explosions' units outlives its frame. The text test reads the
end line by its ASCII part: the lifted game shows the map's UTF-8 as Latin-1 ("FÃ¼r"), where Remastered showed the ü in
the probe's lobby.

**Found on the way:**
- The soundtrack had to be importable without its probe's program: `probes/lib/fur-elise-soundtrack.ts` holds it now,
  `probes/fur-elise.ts` imports it (the same six clips by name, the timeline the same to the byte).
- A script that imports media (a `.samples`, `.sound`, …) could not run beside the game for its tests: the game host
  ran the modules without the media. `GameTestPayload.media` carries them now (`scripts/test-game.mts` passes them;
  `tests/game-media.test.ts`). The editor's host does not pass them yet.
- A module-level name `together` collides with the library's (as `sounds` did in the probe).

#### S7 the cinematic arrangement (built 2026-11-09)

The user on the straight soundtrack: "sounds okay but it takes awhile to get going, can we do a stylistic
arrangement?" and "some of the notes sound a bit sharp" (B3/C4/C#4 a semitone sharp: an SFZ region with no root, fixed
in e67671d). Chosen: a cinematic hybrid — piano, orchestra, big percussion, synth pulses — about 2:30.

- **The form** (`probes/lib/fur-elise-cinematic-score.ts`, the piano's notes the score's; frames at 42 ms):
  intro 0:00 (frame 0) — bars 1 … 8 on the piano alone, free in time, a drone creeping in, a riser made to end on the
  band's downbeat; band 0:12.7 (302) — the theme, its repeat and the middle part at 144 eighths a minute, steady, felt
  in 6/8; lift 0:48.9 (1165) — the F major episode as a breath, pulses at its thirty-seconds, the E–D# made a build
  (riser, tom fills, snare roll); storm 1:08.9 (1642) — the drumming A as a taiko pulse, then everything, the climax;
  breakdown 1:32.1 (2192) — the arpeggios and the run over a pumping pad; final 1:38.8 (2352) — the theme big, with
  its repeat and the middle part to bar 18; ending 2:13.9 (3189) — the band gone, bars 19 … 21 and the held A on the
  piano alone. The whole 2:36.5 (the music 2:22, then the hall).
- **The palette:** the Salamander piano as the lead throughout (a quick compressor on it; its ff chords stood 6 dB
  over everything's peaks); VSCO strings (spiccato ostinatos from each bar's chord, held strings, the probe's storm
  parts), horns, trombones and tuba (braams with the synth braam on the strong bars), timpani; a new VSCO percussion kit
  (gran cassa, bass drums, tenor drums, snare and roll, crash, suspended cymbal, gong) as taiko patterns over two bars;
  synths made in the script: braam, sub, pad (pumping a bar), pulses, supersaw in the climax, the library's kick,
  impacts, a sub drop, risers, a crash reversed. Each part's level set by measuring it alone in the storm against the
  piano at −13 LUFS.
- **Mixing:** each section rendered apart in the hall (the band's through a 2:1 bus), section faders (storm +1 dB,
  final −2), one gain for all (`together(…, { lufs })`), the whole limited once to 0.8. −14.0 LUFS integrated, true peak
  −1.4 dBTP decoded (the band section's clip −1.0). Short-term: intro −19, band −13 … −16, lift −15, storm −11 … −12,
  breakdown −16.5, final −14, ending −21. The limiter takes up to ~6 dB off the storm's biggest hits. 3.2 MB at q6.
- **Library and tools:** `music.hits` (one-shots in a performance), presets braam / pulse / sub, make-samples `--kit`,
  `scripts/tuning-check.mts` (a render against its timeline) and `scripts/samples-tuning.mts` (an instrument's zones);
  a sampled instrument's identity in every clip name made from it (no ENGINE bump).
- **Tuning:** the cinematic whole — 58 pitches checked, one flagged: the trombones' C#3, two notes under the storm's
  braam (its A1's fifth harmonic on C#3's second); rendered alone they are −1 cents. 11 pitches under 80 Hz (the sub)
  not judged. The straight soundtrack after the fix: 55 checked, none off. The instruments: the horn's G2, the tuba's
  F1, timpani 5's ff off, none of them played.
- **Timeline:** `probes/lib/fur-elise-cinematic-timeline.ts` (beside the straight one, which gained ROLES and HITS):
  3,644 notes, PARTS and ROLES (lead, accomp, strings, brass, bass, synth, pad, drum-low, drum-high, cymbal, impact,
  riser), SECTIONS with frames, BARS, PEDAL, HITS (100: impacts, and low drums and cymbals at velocity 110 or more,
  `[at, frame, strength, part]`). The render is `probes/lib/fur-elise-cinematic.ts` (importing it starts nothing);
  `probes/fur-elise-cinematic.ts` plays it.

**Open:** the user's ears. The final statement is dense (LRA 1.0) — a wall of sound by design, maybe too much; the
storm's hits are limited hard. Previews: Maps/TrigScript/fur-elise-sound-preview/cinematic/.


#### S7 the showcase on the cinematic arrangement (built 2026-11-09)

`fur-elise` merged again (the cinematic arrangement, the make-samples root-key fix). The showcase now plays the
cinematic arrangement by default; the straight piece stays buildable.

**One switch.** `probes/lib/fur-elise-showcase-choice.ts`: `SOUNDTRACK` ("cinematic" by default) picks the timeline,
and `probes/fur-elise-showcase.ts` picks the clip by it (`lib/fur-elise-cinematic.ts`'s `whole` or
`lib/fur-elise-soundtrack.ts`'s); only the clip played goes in the map. Built under Node, `FUR_ELISE=straight` picks
the other without an edit (the module reads `globalThis.process.env`; the editor has none, so the constant decides).
Both soundtrack modules are evaluated at every compile, which takes a check from ~6 s to ~37 s.

**By role, not by name.** The keyboards show the parts whose ROLES are "lead" (gold) and "accomp" (cyan); "drum-low",
"drum-high", "cymbal", "impact" and "riser" (a kit's key, not a note) are on no roll. Both keyboards are fitted to the
piano's notes (A1 … E7 on the main screen, 40 white keys 16 px apart; A1 … C7 on the minimap), the rest folded into
them by octaves.

**Bigger where the music is, the user's choices kept:**
- *The storm* (the section named "storm"; else the loud sections by velocity): the lead's chords red, the white keys
  flashing red for two frames on each (64 frames in all).
- *The big sections*, the storm and the final statement: the rest of the band (strings, brass, bass, synths, pads)
  falls on the minimap in violet under the piano. The intro, the band's first sections, the breakdown and the ending
  show the piano alone; the main screen shows only the piano throughout.
- *The low drums*: in the big sections, each taiko or timpani hit of strength 0.95 or more (HITS) turns the minimap
  keyboard's front row red for three frames (17 pulses). Nothing on the main screen: that stays the piano's.
- *Explosions*, from HITS: the impacts of strength 0.9 or more, the strongest first, at least 100 frames (4 s)
  apart — 7 moments, game time: 0:16.3 the band's first downbeat (Wraiths over the melody); 1:13.8 the storm's first
  impact (three Battlecruisers); 1:23.8 the storm's middle (0.99: Wraiths); 1:32.6 the storm's last (Battlecruisers);
  1:42.4 the final's first downbeat, the theme returning (Battlecruisers); 2:03.2 and 2:15.7 the final's big bars
  (Wraiths). Strength 1 gets Battlecruisers, the rest Wraiths. The taiko's own strokes (about 60 over 0.9) are left out:
  an explosion on each would be every bar. The straight piece has no impacts, so it keeps the downbeat-weight rule
  (C1, C9, C16).

**The maps.** Cinematic: 3.46 MB, 2:36.5 of sound (one Ogg, 3.2 MB), the tables to 2:40.7, the end line at 2:27.7;
payload 2.6 MB, 141,011 changes. Straight: 4.39 MB, as before.

**Checked.** `tests/fur-elise-showcase-run.test.ts` runs every check on both soundtracks (the switch through
`FUR_ELISE` and `vi.resetModules`). Tuning, on the maps' own Ogg (`scmjs map unpack`, then `scripts/tuning-check.mts`):
cinematic, 58 pitches, one off — the trombones' C#3 under the storm's braam, as the soundtrack's own check found;
straight, 55 pitches, none off (B3/C4 fixed). In the lifted game, "every frame of the piece shows the picture worked
out" holds on both (cinematic 3,825 frames, straight 5,180) and no explosion's unit outlives its frame. Cost
(cinematic): 9,781 conditions and actions a frame on average, 70,055 at the most (frame 1900, the storm with the
band and a flash) — 0.10 ms on average, 0.71 ms at the most of ~15 ms; straight as before, 0.55 ms. `game-check`
(cinematic): 572,099 accesses, 0 ending the game, 0 ignored, 0 never seen.

**Maps** (Maps/TrigScript): `trigscript-fur-elise.scx` the cinematic showcase, `trigscript-fur-elise-straight.scx` the
straight one, `trigscript-fur-elise-check.txt` (the explosions' times), `fur-elise-showcase-frames.png` (22 stills: two
a section and each explosion). Not played yet.

#### S7 the synth remix (built 2026-11-09)

The user on the cinematic version: "the background is overshadowing the melody … having it start with the piano and
going into a louder synth remix would be cool" — trance, 4/4. The diagnosis held: the piano shared its range with the
ostinatos, the supersaw doubling and the pads, and nothing made room for it. So the melody first, as a measured
requirement.

- **The form** (`probes/lib/fur-elise-remix-score.ts`; frames at 42 ms): intro 0:00 (0) — the piano alone, bars 1 … 8
  in 3/8, free, a quiet pad, a noise sweep and a crash reversed into …; drop 1 0:13.1 (312) — 128 a minute, 4/4: the
  theme reshaped as dance covers do (each 3/8 bar half a bar, the turn's pickup folded in: E D# E D# E B D C), twice,
  the middle part, the theme again; breakdown 1 0:41.2 (981) — the F major episode's tune on the piano over pads;
  build 1 0:48.7 (1160) — the E–D# over E, a snare roll, a riser, the suck-in; drop 2 0:56.2 (1338) — the storm: the
  drumming A as a sixteenth bass, its diminished chords as stabs, its line on the lead; breakdown 2 1:26.2 (2053) — the
  arpeggios on the piano; build 2 1:33.7 (2231) — the chromatic run, the E–D#; drop 3 1:41.2 (2410) — the theme in
  full; ending 2:12.4 (3153) — after a breath, bars 19 … 21 and the held A on the piano alone. 2:34.8 with the tail.
- **The palette:** the trance lead (seven saws, a glide, a dotted-eighth ping-pong) an octave over the piano, which
  doubles it as written, and a square lead an octave down in drops 2 and 3; plucked arpeggios and supersaw stabs,
  pads, rolling bass (lowpassed at 700 Hz) and sub, all pumped by the beat; the library's kick, clap, hats and snare;
  a VSCO crash, violas swelling into the drops, timpani in the storm; impacts, risers, sweeps.
- **Melody first:** each section mixed as four stems — the melody (lead, its lower octave, piano), the harmony (pads,
  stabs, arpeggios, strings, the piano's left hand: dipped −5 dB at 1.8 kHz and −3 at 3.5, ducked 6 dB by the melody's
  own envelope), the effects (crash, impacts, risers, clap, snare, open hats: dipped, ducked 6), the rhythm. The
  ducking keyed from the whole melody, so a section's tail goes down under the next one's melody too; sweeps and the
  suck-in high-passed above the melody's range. `scripts/lead-check.mts` (new) measures the melody against the rest in
  its range bar by bar: every one of 75 bars ≥ 6.9 dB; lowest / median per section — intro 7.7 / 14.1, drop 1 15.5 /
  18.3, breakdown 1 9.1 / 14.3, build 1 7.9 / 17.7, drop 2 10.3 / 16.2, breakdown 2 10.8 / 14.4, build 2 13.7 / 15.2,
  drop 3 10.4 / 15.5, ending 6.9 / 16.9. (Before: 17 bars under 6, the worst −11.8 — the suck-in, the tails, the crash.)
- **Loudness:** each section to its target, the whole limited once (to 0.8): −11.8 LUFS integrated; drops −11.1,
  −10.8, −11.0 (short-term −10.5 … −11); breakdowns −15, builds −13, intro and ending −20; true peak −1.3 dBTP decoded.
  The limiter takes at most 3.8 dB (drop 2), after the kick, the timpani and the storm bass's accents came down (5.4
  before). 3.5 MB at q6.
- **Library:** `Clip.duck(key)`, `render(…, { parts })`, presets trance / arp / stab, `music.sweep`.
- **Tuning:** 41 pitches checked, none off; 8 under 80 Hz not judged.
- **Timeline:** `probes/lib/fur-elise-remix-timeline.ts` — the three performances put together: PARTS, ROLES ("lead"
  for the piano's right hand and the lead synth, "lead-synth" its lower octave, "accomp" the left hand, "arp", "synth",
  "pad", "strings", "bass", drums, "cymbal", "impact", "riser"), SECTIONS with a kind (intro, drop, breakdown, build,
  ending), DROPS, HITS (drops' downbeats at strength 1), BARS (3/8 bars, then 4/4, then 3/8: BEAT is in each one's own
  beats). `probes/lib/fur-elise-remix.ts` renders, `probes/fur-elise-remix.ts` plays (M and R the stems).

**Open:** the user's ears: whether the lead is too far on top now (medians 15 … 18 dB in the drops), whether the 4/4
reshaping still reads as Für Elise, the drops' level.


#### S7 the showcase on the remix (built 2026-11-09)

The user approved the trance remix, so it is now the showcase's default: `SOUNDTRACK` in
`probes/lib/fur-elise-showcase-choice.ts` is "remix", and `FUR_ELISE=cinematic` or `FUR_ELISE=straight` still builds the
others. What a timeline does not say comes from a small `LOOK` per soundtrack there: which section is the storm (the
remix's "drop 2", as its score names it), which sections are big (the remix's drops and builds), and which roles the
main screen shows besides the piano (the remix's stabs, role "synth").

**How the remix looks.** Every part with the role "lead" (the piano's right hand and the trance lead that doubles it)
is gold and drawn on top, on both screens; the left hand is cyan. In the drops and builds the stabs fall on the main
screen in violet, and the rest of the band (arps, pads, strings, bass) falls on the minimap in violet. The intro, the
breakdowns and the ending show the piano alone. In the storm the stab chords are red and the white keys flash red on
each; the white keys also flash red for four frames on each drop's downbeat and each impact of strength 0.9 or more.
Explosions come from the drops' downbeats and the impacts, strongest first, 4 s apart: five moments, game time 0:16.7
(drop 1, three Battlecruisers), 0:59.8 (drop 2, the storm, five), 1:16.7 (an impact, Wraiths), 1:44.8 (drop 3, three),
2:14.8 (an impact, Wraiths). The 2-frame lead of the clip, the half-speed fall and the 16 px spacing are as before.
The cinematic and straight runs come out exactly as they did (the same changes and moments).

**The map.** 3.79 MB, 154.8 s of sound (one Ogg, 3.5 MB), the end line at 2:26, the tables to 2:39; payload 3.6 MB,
204,505 changes, at most about 500 units at once. Tuning on the map's own Ogg: 41 pitches, none off. In the lifted
game every one of its 3,786 frames holds the worked-out picture and no explosion's unit outlives its frame; 0.15 ms a
frame on average, 0.79 ms at the most (frame 2542, drop 3 with its stabs and the band); `game-check` 825,992 accesses,
0 ending the game, 0 ignored, 0 never seen. In Maps/TrigScript: `trigscript-fur-elise.scx` (the remix),
`trigscript-fur-elise-cinematic.scx`, `trigscript-fur-elise-straight.scx`, the check sheet and 24 stills. Not played yet.

**Played and published (2026-11-09).** The user played the remix map in Remastered ("looks great, we'll go with this
map"). In the recording (StarCraft 2026.11.09 - 13.28.00.01.mp4, 152.6 s) the clip starts at 4.79 s and matches the
map's Ogg at 1.000, 0 samples of drift at every 10 s. The video is https://www.youtube.com/watch?v=CFVdWwmngyw; the
editor's TrigScript guide has the Showcase entry, with the map to download. Open: the sampled instruments,
`music.perform` and the rest of S7's music library come to the editor with the next TrigScript release, and the
library guide describes them then; the editor cannot import a `.samples` file yet (a whole piano is 125–137 MB).

### Smaller things that show well

Each is small and makes the editor feel like it knows the game. They go in where a slice
passes near them.

| Idea | Built from | Where |
| --- | --- | --- |
| EUD error code to line: Remastered's "EUD ERROR: 0x…" is the refused address inverted (R0); the editor reads the code and points at the line that touches that address | the trigger map and trace (A1), R0 | built 2026-10-17, below |
| Typed chat patterns: `on.chat("-give {n}", (p, { n }) => …)` with `n: number` worked out by template literal types | B2 | built: `chatted()`'s patterns, which `on.chat` took over in B2 |
| A line's values over time beside it, as a small graph, from the debugger's recording | A5 | after A5's open items |
| Changes kept while the game runs: edit the script, rebuild, carry the variables over by name into a snapshot and go on | A2's variable map, scm-sim snapshots | after B1 (a task's place has to carry over too) |
| Fuzzing: random inputs on every seat at the lifted game's speed, looking for desyncs, games that end and failed expectations, then the smallest input that still fails | A2, A3 | after B5 |
| A memory field's hover says what Remastered does with it ("read: fine, from the dump; write: ends the game, probe 6") | R0, Ghidra structs (the analysis has to be run again) | B7 |

#### EUD error code to line (built 2026-10-17)

**Find an EUD Error…** (the palette and the More menu) asks for the code Remastered showed and answers with the
lines. In the editor it goes:

1. **The code is read.** "EUD ERROR: 0xFFA632E3", "0xFFA632E3" or "FFA632E3"; the address is the code's bits inverted
   (R0, the dump probe's step D: 0xFFA632E3 is 0x59CD1C).
2. **The address is named.** `compiler/eudError.ts` knows 1.16.1's unit table field by field (CUnit, slot and offset:
   "the unit table: slot 0 of 1,700, order queue head (+0x74)"), the deaths and kills tables by player and unit type,
   resources, switches, locations, the text lines, the local machine's keys and mouse, the current player, every
   `stats()` field, and else an allowlist entry's name. The allowlist's read and write verdicts and their evidence come
   with it (`dist/allowlist.json`, a copy the build makes, fetched the first time a code is looked up).
3. **The map is traced in the game.** Built as Save builds it, then `runGameTests` with two new payload fields:
   `play` (3,000 frames with nobody at it, before the tests) and `trace`. `EudTracer` listens on the host's EUD tap
   (scm-sim's `installEud`, which the page's test worker already gave the handle) and takes each access's line from
   the cost tap's `trace`, which is told of each record before it runs, with eudplib's variables and functions under
   the line that ran before them. So a unit field read inside `f_dwread_epd` is the line that called it. The rows come
   back in the report (`trace`, or `traceError` saying why not). **No scm-sim change was needed.**
4. **The lines are found.** Those that touched the very dword first. In the unit table, a unit sits in a different
   slot from game to game, so lines that touched the same field of another unit are found too, marked so. Accesses
   under no line (eudplib's start, its work at the top of a frame, the map's other triggers) are counted apart.
5. **They are shown** as an inlay at the end of each line ("EUD ERROR 0xFFA632E3", with what the line did and what
   Remastered does with it), in Problems (source "game"), in Output, and the cursor goes to the first. Like a line's
   cost, they stay only while the file is the text that was traced.

Under Node: `npx tsx scripts/test-game.mts <script.ts> --error=0x… [--frames=N]` runs the same path (the handle
given the EUD tap, `runGameTests` with `trace` and `play`).

**Checked:**
- `tests/eud-error.test.ts` (11): the code both ways; the names; matching exact, by field, outside the unit table,
  and a byte inside a dword; the allowlist's verdicts and `outside`; `EudTracer` over taps shaped like scm-sim's, with
  CARRY; `runGameTests` playing frames for a script with no tests; `traceError` when the host or build cannot.
- In the lifted game: `probes/units.ts --error=0xFFA62F5F` (slot 3's hit points) names lines 38 (`sum += u.hp`),
  42 (`u.hp = …`), 105 (`u.hp < least`) and the other hit point lines, all as "the same field of another unit",
  since no unit stood in slot 3. `probes/remastered-dump.ts --error=0xFFA632E3` names the place and the played
  evidence and finds no line: step D's read is the probe's hand-written eudplib, not a line of the script.

**Not checked:** the command in the editor itself, end to end (it needs the person's copy of the game on the
engine's page). **Found on the way:** A1's Node trace (`exact-eud.ts --trace`) keys rows by the raw origin, so
eudplib's functions are "fn:…", never a line; a unit field read through `f_dwread_epd` there looks like eudplib's
own. The tap's CARRY is what puts it on its line, which is why `--error` lives in `test-game.mts` and not in
`game-check.mts`. The same would sharpen A1's check (it currently reads those as eudplib's).

## Slices

| # | Slice | What it proves | Size |
| --- | --- | --- | --- |
| A0 | Spike: an eudplib map in the lifted game (scm-sim) | EUD writes through a hooked bounds check; 1.16.1 loads the built map; probes print their expectations headless | 2–4 days, no release |
| A1 + A2 | Address tracer, allowlist, tests in the game (4.0.0) | every address a run touches held against Remastered's known answers at the line; each test judged twice; coverage | 6–8 days, plus scm-sim's `run` (contract 2) |
| A3 + A4 | Desync detector, the cost of a frame (4.1.0) | several seated copies hashed every frame; actions per frame per line; the first lag number from a probe | 4–5 days, one probe (the dial) |
| A5 | The debugger in the game (4.2.0) | variables from memory, step back, watchpoints, the frame drawn | 3–4 days, no probe |
| B1 | `async` / `await`, generators (4.3.0) | tasks on the heap, a scheduler, `Promise.all`/`race`/`any`, `until()` | 6–8 days, probe |
| B2 | Events (4.4.0) | created / died / order / chat, handlers as tasks | 3–4 days, probe |
| B3 + B4 | Function values, `try` / `catch` (4.5.0) | calls through an id, the capture rule, unwinding through tasks | 5–6 days, probe |
| B5 | `Local<T>` and `sync()` (4.6.0) | the taint pass; local reads, each probed; A3 confirms | 4–5 days, probe per read |
| B6 | `fixed` and `Math` (4.7.0) | 16.16 arithmetic, the direction tables against the game's | 2–3 days, probe |
| B7 | Typed memory (4.8.0) | generated structs with allowlist states; `unsafe` with a reason | 3–4 days, no probe of its own |
| B8 | Built from the game (4.9.0) | ground distances and regions baked in; `atBuild` | 3 days, probe |
| C | Libraries, one probe each (4.10 on) | the table above | per idea |

Ship order for every release, as for 3.x: plugin commit and tag → scm-js pin, vendor,
guide and catalogue note → registry → ai-server prompt. Anything scm-sim needs (A0's
build, contract 2) ships first, then plugin-scm-sim, then TrigScript.

## Libraries from other plugins (built 2026-10-25)

The user (2026-10-25): "if someone makes another plugin they can offer libraries/etc people can import easily into
trigscript". Branch `libraries`.

**As built.** A library is TrigScript source, not JavaScript: a program's code is compiled, so a function of another
plugin's could never run in the game. A plugin provides one through `trigscript.build` (service version 2):
`provideLibrary({ id, label, version, modules })`, modules by path (`.ts`/`.tsx`, folders, no test files; the id lower
case, never `trigscript`). A script imports `"<id>/<module>"`, or `"<id>"` for `index`.

- *Compiler* (`compiler/libraries.ts`): `CompileOptions.libraries` by id; `libraryImports` follows the imports from the
  script's files (bare `<id>/…`, and relative ones inside a library) and only those modules join the files, at
  `__libraries__/<id>/…`, before the standard library's scan (a library may import `trigscript/…`). `paths` gets
  `<id>/*` and `<id>`; the linker resolves a bare specifier among `__libraries__/`; a missing library or module is
  TypeScript's "Cannot find module" plus a line saying where one comes from.
- *The map's copy* (`script.ts`): `trigscript\@libraries\<id>\` holds the whole library and `library.json`
  (label, version); "@" keeps it out of the script's own files (`pathOf`). Applying writes exactly the libraries the
  compile used (a library no longer imported goes); the manifest's `sourceHash` is `hashSources(files, libraries)`,
  which is `hashFiles` when there are none, so every older manifest still matches. A compile takes the map's copy
  first, then what a plugin provides: a map builds with its copy wherever it is opened, plugin or not.
- *Updates* never happen by themselves: the editor's notice (*Keep the map's copy* / *Update*) when a provided
  version differs; `updateLibraries` replaces the copy and the script reads as changed. Commands `trigscript.libraries`
  and `trigscript.updateLibraries`; `state()` lists the copies.
- *Editor*: each library's modules are Monaco extra libs at `node_modules/<id>/…` (completion, hovers, go to
  definition), refreshed when a plugin provides or withdraws one.
- *Example*: `examples/library` ("waves"), installable as `github:scm-js/plugin-trigscript/examples/library`.
- Played in the editor (dev server with this branch as the built-in TrigScript, the compiler bundle served
  locally): import → 0 problems and the library's hover; Apply; Save As → the archive holds
  `trigscript\@libraries\waves\…`; reopened with the example at 1.1.0 → the notice, *Update* → "Changes not
  applied"; reopened with the example not installed → 0 problems, still built.

**Open:**
- *A Libraries view* in the workspace: what is installed, what the map keeps, each module's exports with their doc
  comments, Update per library. Today only the notice and the two commands say it.
- *A library's cost* in the cost report, by library: a module with a `program()` costs every frame once imported.
- *Media in a library* (`.image`, `.sound`, `.video`, `.notes`): refused by the module path rule today; the compiler
  already takes them as script files, so it is the copy and `libraryImports` that would grow.
- *A template repository* to copy instead of `examples/library`, and a way for a library's own repository to run
  TrigScript's checks and tests on it (the compiler as a package, or `check()` from a script).
- *Libraries without a plugin* (a GitHub folder of `.ts` files read the same way as the map's copy): not started.
- *scm-js*: the guide's TrigScript page and `docs/plugins.md` say nothing of libraries until a release pins this.

## Workers, spells and a unit's orders (built 2026-11-11 to 14)

A contributor's work (mstephenhunt, PR #96, with issues #91 and #94), merged as it was and then changed in a
follow-up on `library-names-and-guards`.

- *Language:* `u.orderTarget` (a unit or null), `u.orderTargetX` / `orderTargetY`, `u.orderState`, `u.queuedOrders`,
  `u.acidSpores`, `u.opticalFlare`, `a.distanceTo(b)` (the game's `units_distance`: the gap between the two boxes,
  made one length by `xy_length`), `stats(P).allied[Q]`; the verbs `u.gather(target)` (MoveToMinerals / MoveToGas),
  `u.cast(techs.Restoration, target)` and `u.stop()`. The three verbs write the order, its state and its target into
  the unit; no command is sent. They leave a burrowed or loaded unit as it is (status bits 0x10 and 0x40).
- *Libraries:* `trigscript/workers` `autoMining()` (a new worker rallied to a mineral field or its player's finished gas
  building gathers from it) and `trigscript/spells` `autoRestore({ switch, keepEnergy })` (an idle Medic casts
  Restoration on the nearest afflicted friendly unit in range). Each makes a program, so each is called at the top of a
  script; inside a program it is the error #90 added.
- *Fixes:* `stats(P).researched` and `.upgrades` read Brood War's own rows (`0x58F140` by 20 from tech 24, `0x58F32C`
  by 15 from upgrade 46); before, `stats(P1).researched[techs.Restoration]` was Player 2's Stim Packs. The simulator's
  camera moves on Center View; `TestWorld.mapSize`.
- *Local reads:* `local.mouse.buttons`, `local.card.buttonSet`, `local.screen.width`.

**Open:**
- *`trigscript/card` and auto-restore's right-click toggle* are on the `card-right-click` branch, not on main. The
  card library finds which graphics are on by sending the view to the map's middle and back at the start, and its
  button positions were measured on one Mac. Before it comes back: play it on Windows, on a 4:3 and an ultrawide
  display, and on a map that is not square (the minimap check is for square maps only); with two people playing,
  each player's copy of the program handles every human's Medics, so one player's "off" does not hold; importing
  `trigscript/spells` reserved the card's location even with the toggle off.
- *Not played in Remastered yet:* `autoMining()` as the library (the same logic was played as a map's own script);
  the Brood War rows of `researched` and `upgrades`, read and written in a game; the auto-restore test map; the three
  verbs on a burrowed or loaded unit (the guard has emitter tests only).
- *A unit in stasis, under Lockdown or Maelstrom* is still written to by the three verbs. Expected, not traced: the
  game runs no orders for it, so the order waits until the unit wakes. `autoRestore()` passes over such a Medic.
- *Workers and casters are fixed types:* SCV, Drone, Probe; Medic. The game takes a worker from its units.dat flag, so
  a mod's own worker gets nothing from `gather()` or `autoMining()`. Proposed: read the flag.
- ~~*`cast()` is Restoration only.*~~ Built 2027-01-02: *Every spell from a script*, below.
- *The simulator's `local.card.buttonSet`* is the selection's type, which is the game's number for most units, not all.
- *scm-js:* the guides (PR #233 there) wait on a release with this; the command line's build does not pass `mapSize`
  to the test world yet, so its simulator takes a map to be 128 by 128.

### Workers waiting at a gas building still being built (2026-11-27/28)

mstephenhunt's PR #100, with a follow-up of ours. A human player's worker rallied to, or right-clicked on, its player's
own Refinery, Extractor or Assimilator that is still going up is kept in a list from the moment it takes up Follow on
the building, and is sent to gather when the building finishes, if it is still following or standing within 128 pixels
of it. Played by the author in Remastered with all three buildings and workers, rallied and right-clicked.

- *Finished* is build time 0 and not IncompleteWarping: an Assimilator's build time reaches 0 while it warps in, and a
  worker sent then gives up. The rally path asks the same, and that the building is a gas building at all.
- *Standing within reach:* the game ends Follow within 96 pixels of a building (`order_Follow`), and the worker stands
  (Guard, then PlayerGuard). A worker the player stops on the way stands too and no frame shows its Stop order, so the
  distance is what tells them apart; one stopped close to the building still goes. Not traced in the game: the
  distance check has simulator tests only.
- *The follow-up* put both libraries back to one program for the map (#100 made each a program for every player; see
  below for why not), dropped the list of the waiting workers' owners (a kept unit is checked by its uniqueness byte on
  every use), and added the tests.

**Open:**
- *A worker already following another unit and then sent to the building* keeps the order Follow, so `on.order()` does
  not hear it. Since 2026-12-01 (below) it is listed as it comes to a stand at the building; one still on its way when
  the building finishes is not.
- *Not played in Remastered:* the follow-up's distance check; a two-human game.

### A worker right-clicked from beside the building (2026-12-01)

Seen in a play in Remastered on 2026-12-01: the Probe that had just placed an Assimilator, right-clicked straight back
onto it, sometimes never started when it finished. Measured in the lifted 1.16.1 game the same day, with the building
placed by the game's own Build command and the right-click given as a player's command.

- *The cause:* within 96 pixels of the building the game ends Follow the first time it runs the order. When the
  worker's order timer (+0x54) is 0 or 1 at the click, that is one frame after the order is given, between two looks
  of the program: it reads PlayerGuard, Guard, PlayerGuard and no Follow, so `on.order()` never listed the worker. By
  click frame, counted from the frame the building appears: the Probe that placed an Assimilator missed on 15 of 46, an
  SCV 5 pixels from a Refinery on 4 of 21, a Drone 5 pixels from an Extractor on 5 of 21, a Probe 236 pixels away on 0
  of 21.
- *The field:* `u.moveTarget` (read only; `unitMoveTarget` in the IR), the unit pointer of the unit's movement, +0x14
  of its record, beside the order's at +0x5C. On the look that reads Guard the order's target and its position are
  already 0, and the movement's is still the building for a worker sent at it, whether Follow was read or not. It is 0
  for the worker that placed the building and was not clicked back, for one right-clicked onto the ground beside it
  and for one stopped. A Stop, Hold Position, Patrol, an attack-move, a Build and a move to the ground each cleared it.
  Left alone it was still there 690 frames later, except that an SCV beside a Refinery is pushed aside by the SCV
  building it and loses it 3 to 12 looks later.
- *The fix:* `autoMining()` also lists a worker whose order becomes Guard with `moveTarget` its player's own
  unfinished gas building, one entry for a worker and a building (a worker heard in Follow is heard again as it comes
  to a stand). Staying listed is as before, Follow at the building or standing within 128 pixels: the pushed SCV is
  why the field does not serve there.
- *Clicked on the frame it comes to a stand:* a worker that ends a walk and is right-clicked in the same frame reads
  Move, Guard (no unit for its movement), Guard (the building), PlayerGuard: its Follow ran between the two looks that
  read Guard, and Guard to Guard is no change of order. So the listener asks again as the order becomes PlayerGuard,
  where the movement still names the building. Found with the probe map: an SCV walked to a geyser's side and clicked
  38 frames after the Refinery appeared stood to the end, 1 of 16 click frames; with the second look, 0 of 16.
- *After, in the lifted game:* the same click frames, 0 missed of 46, 21, 21 and 21; every worker gathers when the
  building finishes. Not sent, as before: the worker that placed the building and was not clicked, one
  right-clicked onto the ground beside it (Probe, SCV, Drone), one stopped on the way. A worker stopped right beside
  the building still goes, as one heard in Follow always did.
- *Also measured:* an Assimilator's order is IncompleteWarping from its first frame until the frame its completed flag
  is set; its build time reads 0 for the 71 frames before. An SCV right-clicked onto its player's unfinished Refinery
  that nobody is building goes to ConstructingBuilding and builds it, with no Follow and no Guard. A program looks at
  the game every frame.

**Open:**
- *`moveTarget` in Remastered: PLAYED 2026-12-02* (`probes/gas-wait.ts`, recording 19.11.39). No EUD error; it reads
  the building after a right-click onto it and nothing for the placer, a worker walked beside it and a ground click,
  as 1.16.1 does. Started when the building finished: the Probe that placed Assimilator 4 and was right-clicked
  straight back plus a second Probe beside it (the case that failed on 12-01), three SCVs, three Drones; no worker
  that read nothing started. Only one clean Protoss case: one Probe placed all four Assimilators, each command
  undoing its earlier right-click. The probe map's "another unit" lines are its own: `unfinishedGasBuildingBy` takes
  the first unfinished building within 200 pixels, not the one the worker was sent at, and two Assimilators stood
  that close. The library compares with the unit the worker was sent at.
- *Several workers sent at once:* on the probe map, three SCVs, three Drones and four Probes right-clicked together
  all started, except one Probe of the four clicked 24 frames after the placement (at 60 and at 200 frames all four
  went). It was listed, came to a stand 88 pixels off on top of another Probe, and the game slid it away at 4 to 5
  pixels a frame with its order still PlayerGuard: ten frames later it was past 128 pixels and left the list, and it
  was back beside the building when that finished. The same with the library before this change. Not decided: a
  wider reach, or a worker's own time to settle before the distance counts.
- *Not measured:* the rally path from beside the building (a new worker whose producer stands within 96 pixels of
  it); a worker told to do something else with a queued (shift) command.
- *`isFinished` is early:* true 1 frame before a Refinery's completed flag and 8 frames before an Extractor's. Both
  gathered in every run (a Drone given the gather order 5 pixels off succeeds up to 12 frames early), so it is left.
- *A right-click on the ground at the very pixel the worker's movement was last aimed at* (where it stands after
  arriving) does not clear `moveTarget`, and the worker is listed again as it stops: it then goes when the building
  finishes. Any other pixel clears it (ten tried). Before this change the Move was read and the worker left alone.
- *The SCV that builds instead:* the scm-js guide's sentence on right-clicking a gas building still going up should
  say that an SCV right-clicked onto a Refinery nobody is building takes up building it.
- *scm-js:* the guides' lists of a unit's fields (`docs/trigscript.md`, `docs/trigscript-language.md`) do not have
  `moveTarget` yet; Remastered has answered, so they go with the 4.6.0 pin (scm-js #317).

### A program given no owner (2026-11-28)

Found by mstephenhunt (PR #100) on a copy of a campaign map with the human in slot 4 and nobody in slot 1:
`autoMining()` and `autoRestore()` did nothing. Their programs name no owner, so they ran as Player 1, and a run woke
only while its player was in the game. That held for any script's `program(() => { … })`, not only the libraries'.

- *Now:* a program given no owner is the map's own. It still runs as Player 1 (`CurrentPlayer`, where its texts go),
  and its run's `@wake` no longer asks whether Player 1's trigger list is empty (`Program.always`, `layout.ts`). A
  program whose owner is named, Player 1 included, runs only while that player is in the game, as before. The
  simulator does the same (`ownersOf`).
- *Why not a copy for each player in the libraries* (what #100 proposed): on a map of eight players the payload went
  from 1.6 MB to 16.5 MB for `autoMining()` and from 5.7 MB to 47.9 MB for `autoRestore()`. Both already handle every
  human player's units from one run.

**Open:**
- *Not played in Remastered:* a program with no owner on a map where Player 1 is not in the game. Tested on the built
  file walked as the game walks it (`tests/own-build.test.ts`) and in the simulator.
- *Texts of such a program go to Player 1,* so on that kind of map `print("…")` with no `to` shows to nobody. Not
  decided: a hint in Problems when the map's Player 1 is not a human, or the first human as the default.
- *The tasks of a run go on when its player leaves:* a failed `@wake` sends the walk to the run's tasks, so a
  listener started by a program owned by a player who has left still hears. Not decided whether that is wanted.
- *`scmjs map cost` on a map whose Player 1 slot is empty* fails before it runs (reported with #100, on 4.5.0 too).

### Idle workers marked, and what a unit is morphing into (2026-11-29, reworked 2026-12-25)

A contributor's work (mstephenhunt, PR #106), reworked on `idle-worker-marker` after its review.

- *Library:* `trigscript/workers` `markIdleWorkers()`: a pulsing light above every human player's idle SCV, Probe or
  Drone (PlayerGuard or Guard, not loaded). It is the graphic of Optical Flare's hit, drawn by sprite 380, which the
  game makes where a Scanner Sweep is created; the scanner itself is removed at once.
- *What the rework changed:* the tables it patches (the scanner's StarEdit availability, sprite 380's image, three
  iscripts, the scanner's sight and hit points) are read first and put back in the same pass; the PR wrote the stock
  values over them, a map's or a mod's own included, and left the availability changed. A marker lights nothing: the
  PR's scanners lit 404 tiles around one SCV, which alone sees 185. A scanner the game puts beside the spot (a flyer
  over the worker, the map's top edge) is removed too, told by its hit points: the PR left up to 82 on the map. One
  program for the map and not one a player: 451,330 bytes of payload against 1,729,894. The location is reserved by the call, so a map that only mines keeps
  all of its own. On a full map no marker is tried, since Create Unit writes "Cannot create more units." each time.
- *Sight:* the game works out what units see on one frame in 100 (the countdown at 0x51CE98), and a removed scanner is
  still there in the frame after. The program waits a frame when the next one is such a frame.
- *Language:* `u.morphingInto`, the type an Egg, a Lurker Egg, a Cocoon or a morphing building becomes, else
  `units.None` (228). The number is the first build queue entry (+0x98), which a building training a unit and a worker
  sent to build use too, so it is read only under the orders ZergUnitMorph, ZergBuildingMorph and IncompleteMorphing.
  By the order and not the type, so that a mod's own eggs are read as well. `createUnit(…, units.None, …)` is an error
  when the script is built.
- *Tested in the lifted 1.16.1 game* (`probes/game-idle-markers.ts`), beside the simulator, which has no fog.
- *Played in Remastered 2026-12-25* (`probes/idle-markers.ts`, measured in the recording): the light is on an idle SCV,
  Probe and Drone and not on the computer's SCV, goes while a worker moves or is in a Dropship, and has no gap in 8
  seconds at 120 frames a second. An idle SCV lights as much as a Marine, who sees as far, and the dark beside it did
  not change in 8 seconds. A Drone under an Overlord left no scanner. Two Comsat scans looked as usual, and the count
  went back to 0. Eggs read Drone and Zergling at once.

**Open:**
- *Not played in Remastered yet:* a Lurker Egg, a Cocoon and a Hatchery becoming a Lair read by `morphingInto`, a
  Barracks in training beside them, and the marker in Classic graphics. All but the last were run in the lifted game.
- *With `trigscript/fog`, or another script that writes the sight countdown,* a marker's scanner can light its
  surroundings for a moment.
- *Workers are fixed types here too,* as for `autoMining()` above.
- *scm-js:* the library guide and the language guide, with the release that has this.

### What the game lets a map do: a probe of eight powers, and a held key (2026-12-26, played 2026-12-28)

Before the language offers them, one map asks Remastered which of these work. `probes/game-powers.tsx`, base map
`probes/lib/game-powers-base.mts`, sheet `probes/answers/game-powers.txt`, built to
`fixtures/eud/trigscript-game-powers.scx` (lobby name "TrigScript game powers"). N, B and R move between the stops. The
tour takes about 8 minutes, 3 and a half of them by itself; a recording with a sentence is answer enough.

- *A stop that ends the game can be passed:* nothing of the game's tables is read or written in a stop's first two
  seconds, and leaving a stop puts back only what that stop wrote. (The first version put back every table at every
  key, so one refused address would have ended the game at the first N.) The probe's tests turn a bit in every dword of
  the tables and find it still turned.
- *"works" and "NO EFFECT"* are said only where the number is the power's own: weapon effects, the damage table, the
  timed life, the spells, the card's set at stop 5 (`0x68C14C`, looked at for as long as the stop lasts, since the card
  may be drawn again only at a click) and the milliseconds a frame. "not clear" is said where the number shows neither.
  Stops 6 and 7, a type's set and a button changed in place, have no verdict: reading back a number just written, or a
  Marine that stopped, is no evidence of what the card shows.
- *A unit's address* comes from the selection. Before a stop writes to the unit it adds a point of energy there and
  reads it from the unit, and says "Not tried" if it did not arrive.

What the lifted 1.16.1 game says, by the probe's own test:

- *Weapon effects* (`0x6566F8`, a byte a weapon), a rifle's hit: effect 2 hurts the shooter's own units beside the
  target (15 to the target, 17 to the enemy beside it, 36 to two SCVs), effect 3 spares them (15 / 17 / 0), 10
  ensnares and 4 locks down for no damage, 11 plagues, the shooter's own units too. The radii are `0x656888`,
  `0x6570C8` and `0x657780`.
- *The damage table:* the game reads `0x515B88 + 4 × (5 × damage type + size)`, so from `0x515B84` a type is 20
  bytes: its number, then independent, small, medium and large, 256 being all of the damage. Normal on large made 1024
  turns a Marine's hit on a Dropship from 5 to 20 and leaves a Medic's at 5.
- *Timed life* (unit `+0x110`, 16 bits): 240 written, gone after 240 frames, and no death is counted.
- *Spells by an order written into the caster* (`+0x58` the point, `+0x5C` the unit, `+0x4C` the order with its state
  0): all 16 work with nothing researched, and each takes its usual energy. The spells at a unit need the target's
  address in `+0x5C`. A Dark Archon takes no order until its birth is over, about 15 frames.
- *Buttons:* a unit's set is `+0x94`, 16 bits; the sets are at `0x5187E8`, 12 bytes each; a button is 20 bytes. A
  button of another type whose spell is not researched shows grey, one whose requirement fails is hidden. A
  Marine told to gather by the button's command ignores it: the order is checked against the unit, not its card.
  A Marine and a Firebat share the same six button records, so a button changed in place changes for both.
- *Milliseconds a frame* (`0x5124D8`, seven dwords by speed): written and put back. The lifted game has no clock.
- *A held key* (stop 9, no power but the question `game-key-held` left open): the game's own table of keys (`0x596A18`)
  beside `keyHeld()`, frame by frame. What `keyHeld()` adds to a hold is "still held after letting go" less "not held
  while it was down": 3 less 2, one frame, in the lifted game, where the simulator says two. Remastered's numbers say
  which of the two follows the other.

`scripts/game-check.mts`, on a copy that goes through all the stops by itself: no access that ends the game, none
unseen. The 12 ignored ones are `select()` writing the selection (`0x6284B8`), which it always does.

**Played in Remastered (2026-12-28, one player, a recording of all nine stops):** every power works, and nothing ended the
game.

- *Weapon effects:* 15/0/0, 15/17/36 and 15/17/0 as in 1.16.1; Ensnare, Lockdown and Plague (27/26/54) with their pictures.
- *Damage table:* 5, 5, 20, 5, 5.
- *Timed life:* gone after 240 frames with the Firebat's own explosion, no death counted, the Ghost beside it still there.
- *Spells:* 16 of 16, nothing researched, each at its usual energy.
- *One unit's button set (`+0x94`):* the card changed by itself, one frame after the write; the other Marine kept its own.
  Gather asks for a target and the Marine then ignores it (three tries, order still 3), without a message, as in 1.16.1.
- *A type's set:* the card changed by itself, EMP and Irradiate grey ("Research at Science Facility"), Stim Pack gone with
  the old set. Attack on the ground works.
- *A button changed in place:* Psionic Storm's picture and "Gather [G]", by itself. The Marine stopped three times: once with
  the mouse away from the card, so by a key, twice with the mouse on the button. G stopped it and S did nothing (the player's word):
  the key goes with the button's text, so a new text brings its own key and the old one is gone.
- *Milliseconds a frame:* 41, 83, 20, 42; the pace follows the table at once.
- *A held key,* five holds: held 7, 7, 6, 7, 6 frames after letting go, not held for the first 5, 6, 5, 5, 6. That is 2, 1, 1,
  2, 0 frames added to a hold, where the lifted game says 1 and the simulator 2. No gaps in the game's own table.

What follows for steps 2 and 3: a button of a custom ability must send a command its unit accepts, which the script then
notices (Stop is one); a borrowed button whose order the unit may not take does nothing.

**Open:**
- *A gap left by step 1, met while writing the guide for 4.8.0 (2026-12-28; the other, `lives[CurrentPlayer]`, is built:
  "`CurrentPlayer` compared, and as a place" below):* `minerals(p)`, `name(p)`, `print`'s `to`, a unit's `give`, `order` and
  `locate`, `centerLocation`, `keyPressed`, `mouse`, `select` and `isHuman` still want a fixed player or location.
- *Met while writing it, not fixed:* `centerLocation(l, x, y)` without a size cost 27 MB of payload in this program (73 KB
  against 6 KB in one of its own), and with a size next to nothing; each `select()` written out costs about 9 MB in this program
  (call one function); a text field of a table row picked by a variable is refused (`ROWS[i].name`); `deaths(p, type)` with a
  type picked in the game can be written and not read ("What to read must be known when the script is built"). The others
  met there are fixed (the next section).

### A map's own card buttons: a probe (2027-01-01, played the same day)

What step 3's custom buttons stand on. `probes/card-buttons.tsx`, base map `probes/lib/card-buttons-base.mts`, sheet with
the answers `probes/answers/card-buttons.txt`, built to `fixtures/eud/trigscript-card-buttons.scx`. Four stops; its nine
tests pass in the lifted 1.16.1 game and the simulator.

**Played in Remastered (one player, a recording of all four stops):** everything works, and nothing ended the game.

- *Buttons in the map's own memory:* three records of 20 bytes in a string of the map (`0x19196400`), in the set of a
  turret nobody can select (18), and one Marine's `+0x94` set to it. The card changed by itself one frame later, the
  other Marine kept its own. Stop, Move and Attack work by their keys (S, M, A), Stop by the mouse too.
- *The map's own texts and keys:* written into the spare room of the table Remastered keeps the game's texts in, from
  `0x19184660 + 0xF000`, with the names of four turrets pointed at them. Both lines show, the letter is yellow, its key
  works, and so does a click. A text that the script changes (a number that counts) is read only when the pointer comes
  on to the button: it stood still for two seconds under the pointer.
- *Grey and lit:* another set for the unit follows, and so does the button's record changed with the card told
  (`0x68C14C` set to 228). The record alone does not: the card stayed lit both times. Both change from one picture to
  the next, without a blink. The text under the pointer closes at a change and comes back, the right one, when the
  pointer leaves the button and returns. A grey button takes no key.
- *An ability by way of Stop:* five of five. The SCVs explode 0.35 to 0.4 seconds after the press, the button is grey
  0.3 seconds after it, and lit again at 50 energy. The 50 with the energy sign comes from a technology that costs it.
- *What a press is:* the probe notices Stop only by a standing unit's order (Player Guard for a frame, then Guard). When
  Stop was pressed while the unit walked, it stopped, and the probe did not count it (four at stop 1, one at stop 2).

What follows for custom buttons: swap the unit's set to grey a button, one set lit and one grey. Stop alone
cannot say which of two buttons was clicked, and noticed this way it misses a walking unit's, so abilities need a better
sign of the press.

**Open:**
- *Which of several buttons was pressed,* and a press while the unit walks: the next thing to find out for abilities.
- *Not seen in the play:* stop 1 a second time, after the tables were put back; X by itself (each Nova was made with the
  pointer on the button); a click on a grey button; the game in another language, where the table of texts may be longer
  than the English one and the room shorter; keys of the player's own; more than one player.
- *`setDeaths(…, "set", v)` with a `v` worked out in the game and 0x80000000 or more writes 0;* the probe writes such a
  number in two steps.

### Older faults found on the way (2026-12-26)

Found by the reviews of that day's four fixes, in code that was there before; `tests/one-side.test.ts` holds them.

- **A function written in a program that prints did nothing** when called with values known when the script is built
  (`const say = (s: string) => { print(s); }; say("xyz")`), with no error, in the simulator and the map alike: it was run
  at build time and its `print()`, which gives back nothing, was not seen as an action let go (`actsInGame`). A function
  at the top of a file was right (`usesGame`).
- **`c ? a : b` between texts did both sides' calls** in the map, and so did `&&` and `||` where the second part makes a
  text or takes one, and a `?:` between numbers whose side takes one: the texts pass made every text a statement needs
  before it (`hoist`). What a side needs is made under its test now. The simulator was right.
- **`NAMES[i]` past the end read the list's first text** in the map: a cell past the end is 0, the pool's first text.
  The empty text is in the pool (and first in it) when the index is not known to be inside.
- **Refused, now taken:** `if (a && b)` of two units; `if (i % 2)`, a number worked out as a condition; a unit variable in
  a task of `Promise.race` or `Promise.all`; `start()` of a function that waits, inside an `on.*` handler; a class's text
  field that starts known and is given a made text by the program; a text kept by a closure in a program that sleeps in
  a loop (above).
- **The simulator** kept a unit's most hit points and shields as they were when `stats(t).maxHp` was written.
- **A very large program** could overflow the compiler's stack where empty triggers are dropped (every trigger spread
  into one call's arguments); they are put back one at a time.
- *Open:* a script the own build refuses is only a warning in Problems, and its `test()`s, run in the simulator, still pass. (Since 2026-12-29 an
  error, and its tests do not run.)

### What a task is handed is its own (2026-12-26)

`start(life(cs[i]))` in a loop gave every task the last turn's instance, and with the instance pushed into an array as
well the own build refused it with "a if it does not lower".

- *The wrong value:* an instance is a set of the program's variables, or a row at an index, made again in the same
  cells at each turn. The task was handed those cells. Now the front end notes what each `start` hands over as itself,
  and once the program is walked (`checkTasks`) an instance made again has its class kept by reference; what nothing
  else can see change is copied into the task; a record whose fields change, an array and a variable used after the
  `start` too are refused at their line.
- *The refusal:* counting references gave a `start` without a handle a variable that was never declared (`closures.ts`).
- *Found on the way:* a text made in a task was one block for all of its slots, so three tasks each printed the last
  one's (silently, in the game only); a text could not be handed to a task by the own build at all; a reference in a
  task's own variable was not let go of; an array of numbers in an instance kept by reference read 0. All four fixed.
- *The test harness:* `sim.printed()` in the game showed a line printed three times in one frame as one, so the game
  and the simulator seemed to disagree. It now counts as many as any one computer showed.
- *Tested* in the simulator and in the lifted 1.16.1 game (`probes/game-task-arguments.ts`).

**The review's findings (second round, same day).** What the review of the first round found, and how each was taken:
- *A function in a field* of an instance handed over sent the compiler round in circles until it ran out of stack. The
  walk over what an instance holds stops at functions and at what it has seen.
- *What a task reads through a local function* (`const hit = () => c.hp--`, an `async function inner()` started by
  name) was still the last turn's. The local functions a task reaches are followed now, and bound over the task's own.
- *A variable the task shares with the code around it* (`left--` in the task, `left` read after) was refused. It is
  kept as a closure's variable is, one for each time that code runs. A loop's counter in a started arrow is copied.
- *An awaited number or text inside a template* kept what came before it in one place for all the slots: two tasks in
  the same expression at once, started a frame apart, printed each other's, in the game only. What crosses a wait is
  the slot's own now (`acrossWaits` in `ir.ts`), worked out from the finished statements.
- *A class that cannot be kept by reference* (a grid, a Map or a Set in a field) works as before when the instance is
  made once; made again for each start, it gets one error at the `start()` that says which field.
- *An instance written through another type of its fields* (`p: { x: number }`) counted as unchanging.
- *Older, found on the way:* `start(new Wave(n).run())` copied the constructor's arguments in place of the instance and
  every task had the last one (first round's); a function of a task's, called more than once, wrote to another
  slot's variable; a local function handed on by name from a function called twice was the first call's; a class kept by
  reference with a list of functions called nothing. All fixed.
- *Tested* in the simulator, on the own build's bytes with the lines each case must print written down, and in the
  lifted 1.16.1 game (`probes/game-task-functions.ts`).

**The review's findings (third round, same day).** What the review of the second round found:
- *An instance that holds a shared one* (`new Boss(game, i)`) had the shared one copied into its row, so each task
  added to a `game` of its own. What is made once is itself; what only the task has is taken apart, field by field;
  a field that may be shared and changes has its class kept by reference too. `cs.push(new C(shared))`, wrong on main
  with no task about, is right by the same rule. A *record* made elsewhere cannot go by reference: said at the `start()`.
- *Whether a field changes* was asked of the program's own file and of writes through the same type. All of the
  script's files are read now, destructuring and `for…of` targets among them, through any type the object may have.
- *A variable the task shares with the code around it* could not be handed on by its bare name (`dbl(v)`). It is read.
- *A `let` nothing assigns* is treated as a `const`.
- *`total += await f()` read `total` after the wait* in the own build, as on main. What is read before a wait in an
  expression is kept now: a variable, a cell, the place of a store, a text (`` `${s}${await name()}` ``, `s += …`).
- *Older, found on the way:* the place of a store is settled before its value, in the simulator as in the game;
  `s + name()` in the own build read `s` after the call; a text of the *program's* written in a task was one for each
  slot (the second round's, right on main); a class kept by reference with a text in it was refused by the own build in
  a program that waits ("a assign it does not lower"), and its texts' blocks were never given back
  (`game-closures` and `game-references` run in the own build now); a local function called both where it was written
  and from a kept function used one of the two's variables, or the last turn's.
- *Tested* in the simulator, on the own build's bytes, with 520 random programs of tasks against JavaScript, and in the
  lifted 1.16.1 game (`probes/game-task-shared.ts`).

**Fourth round: the place of a store, and a parameter by value.**
- *The place of a store* was still worked out after the value in the own build for a list that grows, a row's field, a
  list in a row and bytes, when the value calls or waits and the index is a bare variable (`xs[i] = f()`). It is settled
  first everywhere now, as in the simulator (`moves` in `emit.ts`, used by `heap.ts`).
- *A place that does something* (`names[i++] = …`, `cs[i++].v += 6`, `xs[i++]++`) was worked out twice for texts,
  numbers or nothing, and classes kept by reference; and `xs[f()] += 1` used as a value could read one cell and give
  another. Once now (`placeIndex`, `placed`).
- *A local function calling another one twice*, called from a kept one, failed in the build ("read before the body
  writes it"): the emitter put a function that is one `return` in its call's place although a function inside it reads
  the parameter by name. The same step gave `k` for `return ++k`, and the changed `q` for `g(q)` with `return f() + k`
  where `f` changes `q`. It asks for all three now (`named`, `moves`).
- *A parameter is the value handed over.* The front end gives each one a variable of its own, and `params.ts` takes it
  away again, once the whole program is walked, where nothing changes the caller's variable while the parameter may be
  read: what the call runs, and, if it waits, the tasks, branches and program beside it. An ordinary call is built as
  before.
- *An instance handed to a function that waits* (`await run(units[0])`, `await units[0].go()`) was not held while it
  did: given up meanwhile, its row went to the next instance made. It is held for as long as the call lasts.
- *Tested* against JavaScript in the simulator and on the own build's bytes (the forms of a store times what the value
  does, and random programs of calls and waits), and in the lifted 1.16.1 game (`probes/game-by-value.ts`).

**Fifth round: a function that runs again inside itself** (a review of the fourth, then random recursive programs against
JavaScript; all but the first two silently wrong on main too, in the build, the simulator or both).
- *The cell an update used as a value goes to* (`const left = (hp[i] -= dmg())`, `return memo[k] = …`) was kept for the
  walk of the whole program, so the same function walked inside its own right side took the outer one's. Kept for one
  walk of a body now (`enterBody`).
- *Functions that call each other* lost their parameters in the build: `savesOnly` (`texts.ts`) left them off the stack.
- *A parameter handed `q`* where the function it stands in changes `q` when it runs again (`q++; show(q)`) read the
  changed one: `params.ts` leaves out only that function's own variables now, not what else it writes.
- *A local function called twice in a function that calls itself* uses that one's variables, but a call of it put them
  back after (what it wrote was lost), and its own call of the outer function did not keep them. Who borrows what is
  worked out once (`borrowed`, `ir.ts`): a call of the local function leaves them as they are, and one that runs the
  outer one again keeps them. The same knowledge decides what stands to the left of such a call: `x + up()` reads `x` first.
- *An argument read from an array of the function's own* (`f(d - 1, xs[0])`) was read after the array had been put
  aside for the call, and was 0 (`aroundCall`, `heap.ts`).
- *The rest of a call's arguments* (`...a: number[]`) was filled before the whole statement: `up() * 10 + f(q)` read
  `q` too early, `while (f(q) > 0)` once. It is filled at the head of the call's body now.
- *Tested* with 2,200 random recursive programs, and in the lifted game (`probes/game-by-value.ts`).

**With all of the day's branches together,** two more of the same kind, wrong on main too:
- *A store whose value calls the function it stands in* (`kid[cnt] = build(d - 1)`) worked its place out after the
  call, in the simulator and the build (`recursion.ts`: the place first now).
- *A list that grows, written out with calls among its values* (`[id, next(), id]`) read a variable or a cell after the
  calls to its right, in the build only (`inTurn`, `heap.ts`).
- *Tested* with 497 more random recursive programs and 65 of texts, none wrong.

**Open:**
- *Scripts that were accepted can be refused now,* each right before only when every task ended before the next start:
  a record whose fields change (in any of the script's files, and one given whole again under the task), an array or a
  text used after the `start` too, or an instance with a grid, a Map, a Set or a changing record made elsewhere, made
  again for each start. (A kept function that reaches an array or a record of the block around it through a local
  function called there too is refused when that block runs more than once; it was wrong before.)
- *A text around a call that comes back* is still refused by the own build, a local function's use of the outer one's
  text included (`s += "x"; f(d - 1);` in one called twice): it keeps only numbers on the stack.
- *A made text is a block for each slot,* so a task with texts and the default `max` is a large one: `{ max: 4 }` helps.
- *The own build still refuses* a `start` inside a task of several slots, and an array declared in one.
- *A record made for one instance alone* and given to it through a `const` (`const at = { x, y }; bs.push(new Boss(i, at))`)
  is refused at the `start()`, though nothing else sees it; the message says it is made elsewhere. Was right on main.
- *A started class makes a larger map* when the code around the `start()` uses the instance too: its instances are rows of
  a table then, and each slot of the task reads them there. One small class is about 0.6 MB of the built map, a boss with
  a method or two 1.2 MB, and classes of one shape cost more together, since a call may be of any of them (6.6 MB for
  the largest measured, 0.4 MB on main; one of eight nested classes 7.5 MB). `{ max: 4 }` helps.
- *A task's local functions are a copy for each slot* too, and so is each function that calls one: `{ max: 4 }` helps there.
- *A row handed over beside a call that moves the index* (`show(us[turn], roll())`) is the one after the call, on main too.
- *A started task that slices a row's list*, `gr[k] = [gr[k].length, ...gr[1 - k]].slice(0, 6)`, stops the simulator
  ("read before it was declared"), on main too.
- *`switch (m.get(k))`* (right since 2026-12-29) takes `case 0` for a key that was never set, and a loop's test that calls a function giving an
  instance, `while (i < pick(1).l.length)`, calls it once, both on main too.
- *`this` handed on in a constructor* (`this.s = new S(this)`) gives S a copy: what is written through it is lost,
  silently, on main too. `w.s.w = w` after the `new` is right.
- *A row's array or record is a copy* (`us.push(new U(xs))`, `rows.push({ at: home })`): a later change of the one it was
  made from is not seen, silently, on main too.
- *Order, silent and older:* the values of a spread list written out come before the arguments to its left (`f(q, ...[q, nx()])`);
  an instance made inside a larger expression is made before the whole statement (`mk(3).up().v`).
- *`??` after a function that gives `string | undefined`* (right since 2026-12-29), or after `s[i]?.toUpperCase()`, gives an empty text, not the
  other one; `const x = c() ? xs.find(…) : …` searches before `c()` is asked; `unshift` and `splice` of a row whose field is
  `m.get(k)` are refused in words that say nothing.
- *Not played in Remastered.*

### The branch reviewed as a whole (2026-12-26)

Six reviews of everything above together, each finding run on main, on the branch and on the fix. No merge had lost
anything; most of what was wrong came from classes that go by reference because a task has one, which ordinary scripts
now meet.
- *Right before and wrong or refused on the branch:* a task's local function that calls one which is not the task's (each
  slot's copy renamed the other's parameters too: `ownNames`, `emit.ts`); a parameter that is one of the script's own texts
  (`knownTexts` read no call's arguments); `new Boss(this)`; `while (q.length) w += q.pop()!` of texts; `find()`, `{ hp } = m`
  and `for (const { id } of ms)` of a class by reference; a class nobody makes with the shape of one that is; a list of
  the script's texts, or a type parameter, in a started class; a class nothing writes beside a record with its fields;
  instances nested more than five deep (nine now).
- *Accepted and wrong:* the seventh variable a task shares with the loop around it (a program was walked again six times
  at most; there is no limit now, since each walk learns something), and `start(wave(++id, `${id}`))`, whose text was made
  before the `++id`.
- *Older:* `do … while (--left > 0)` round a recursive call; `break outer` in a function that calls itself;
  `rs[i] = { x: rs[i].y, y: rs[i].x }`, and `rs[i] = { ...rs[i], id: 9 }`, which lost the row's texts and lists (what a row
  gives itself is kept aside before the old one goes: `RowValues.ahead`); `gr[i] = [...gr[i], 9]`, `this.xs = this.xs.filter(…)`
  (`refill`); `xs.push(xs.length, xs.length)`; `paths[q].length` in a loop's test, worked out once before the loop;
  `m.get(k) === 0` of a key that was never set; a `print()` inside `NAMES.forEach(show)`; a walk of a text that the
  loop's body changes; `s.slice(1, -1)` of one of the script's texts; and a mistake in a function that calls itself, said
  after half a minute or never.
- *Tested* by `tests/started-tasks.test.ts` and `tests/values-in-order.test.ts`.

Then the branch with those fixes in was reviewed again, since they are changes to the same code. It found faults of its own:
- *Of the fixes, or of the branch:* `this.pos = this.pos.add(v)` in a started method gave another task's object (`assigned` and
  `lists`, `closures.ts`); a row literal with a call in it was worked out by the type's order, not the literal's
  (`RowValues.acts`, `asWritten`); a `u32` cell of a row's list was signed after another part of a line; the last cell of
  a row's list was refused by the build there; a table of one-line arrows, `run: () => print("…")`, was refused
  (`showsBack`, `hoist.ts`); `cs[n].take(roll())` in a loop's test, or right of `&&`, took its instance ahead of the
  statement; so did a list read through a function that gives an instance; `m.get(k)` against a known value was refused
  when that took a callback or was past 2 147 483 647; a loop only a task it starts could end was accepted, and froze;
  `start(new Wave(i).run())` in an unrolled loop was the first turn's instance each time (`madeHere`).
- *Older:* the same without a `start()`; a text in a row of an array of a fixed size written over by the next;
  `rs.push({ ...rs[rs.length - 1], id })`, whose list was empty; `const { x, y } = path[i++]`, which stepped `i` for each
  name; a loop refused though its test calls a function that ends it; `{ hp: HP, max: HP }` that changes refused; a
  character of one of several long texts; and lines a function shows while the script is built, lost without a word,
  refused now.
- *The size:* a cell's index is spread only over the bits the array's length needs (`most`, `emit.ts` and `layout.ts`), a slot has
  its own temporaries, and the rows given back share the queue's column: 35 MB is 6.6 MB, 2.9 MB is 1.2 MB, and a
  program that indexes its arrays is a little smaller than on main.
- *Checked:* 1,327 scripts of the reviewers on main and here: none that main had right is wrong or refused, apart from six
  whose actions main lost, which are done or refused now; 300 seeds of random programs; every game probe's tests in the
  lifted game, all right but two that fail on main as well (`game-key-held.ts`, and one of `game-debug.ts` meant to).

### Two fixes tried and left out (2026-12-26)

Their last reviews still found new silent wrong answers, so neither is here.

- **`CurrentPlayer` as a value, and questions about a name.** `CurrentPlayer` used as a number in a program is still 13
  (`CurrentPlayer + 1` is 14), whichever player the program runs for, and a question about `name(p)` or `color(p)` worked
  out when the script is built (`.length`, `=== "x"` in a function) is still answered of the mark that stands for it. Two
  ways were tried. Running the script's files again for each player gave functions that keep something the wrong turn.
  Working every build-time call out once and asking the game, or refusing, is the right shape; what was wrong with it
  was at its edges: a spread of an `any` list in `Math.max`, a `toString()` that keeps something, a name's iterator, and
  refusals of an innocent call beside a question about a name. Next time: refuse more, and look into less.
  *A third time (2026-12-28), and cut back.* On branch `combat` `CurrentPlayer` became the player's own number everywhere a program or a
  function of the script's compared it, counted with it, wrote it in a text or found a place by it. A pass over the source put a call around each such
  expression, which answered as the script was built or sent the expression to the game. Three reviews each repaired what the one before had found, and the last
  still had 61 of 236 new scripts give a wrong answer in silence that 4.8.0 had right, and ordinary tables and helpers refused. The reason is the shape and not the
  edges: a script may have written its tables, keys and sums for 13, a number does not say whether it came from `CurrentPlayer`, and every way JavaScript has of passing a
  value on (a rest parameter, `reduce()`, `join()`, a nested default) needs its own case or is wrong without a word. What is built instead only adds
  an answer where 4.8.0 had "no" or a refusal: *`CurrentPlayer` compared, and as a place*, below. The whole of the wide change is under the tag `combat-before-narrow`.
- **Telling a shared record from one made for an instance,** by following where each is made. It took a write through a
  type with one field more for no change, refused tables that hold a list nobody writes, and took 20 s to compile 40
  classes. The two items above it was for stay open.

## Step 1 of the powers round (2026-12-27)

The four things map makers were refused most in the four trial maps (`trigscript-step1-handoff`, 2026-12-26), in the
order agreed.

### Players and locations out of variables

- *Actions.* Every action's player and location may be a value of the program, as an amount and a unit type could:
  `createUnit(u.owner, units.ZergZergling, 1, SPOTS[i])`. The field's variable says which numbers it may hold
  (`ActionVariable.among`, `isAmong`): 0 to 26 for a player, the groups and `CurrentPlayer` with them, but not 12, which is
  none and whose deaths would be Player 1's of the next unit type; 1 to 255 for a location. With any other number the action is not done, and the simulator says so as a fault: the game would take a
  player past them for an address (a Set Deaths of player 27 writes past its table), and a location of 0 for the record
  before the table. The test is left out where the value ranges know the number is one. Such a number is not stopped at 0
  as an amount is: −1 is no player, not Player 1.
- *What a loop and a pick look for.* `unitsOf(p)`, `unitsAt(l)`, `{ owner: p, at: l }` in any query, and the place
  `nearest()` measures from. Each is worked out once, as the loop starts: the body may write the variable. 13 is the
  current player, a filter's location of 0 or 64 is everywhere, as the constants are; a group, or a number that is no
  player or location, matches no unit and is a fault in the simulator. In the IR the location out of a value is
  `UnitFilter.place`, not `at`: every walk over the IR passes a key called `at` over, as the place in the source, and a
  Local value in it went unnoticed until a test asked.
- *A player known at the call is still written in place.* A function whose parameter is an action's player used to be a
  copy a call, because it had to be; it is still, when the call that tries it as one function hands it a number known
  when the script is built (`knownAtCall`, `placedKnown`): the fog library's brushes would otherwise write the player
  into three actions a brush. A const of the function's worked out from such a parameter counts as one (`const p =
  OWN[i]`, `allKnown`): without that a function of this kind became one called function, 2 to 5 times the work. One given
  a player the game holds, or one that calls itself, is one function — but one that calls itself with everything known at
  the call, and holds a text or that call in a loop over units, which a call of itself cannot keep, stays a copy a call.
- *Checked:* 1,328 scripts of the reviewers on main and here, none different but two that main refused and that are
  right now.
- *Where it is tested:* `tests/ask-values.test.ts`, and `probes/game-ask-values.ts` in the lifted game.

**2. createUnit() gives the unit or null.** `const u = createUnit(P2, units.TerranGhost, 1, at); if (u) u.hp = 20;`,
`if (createUnit(…))`, `guard(createUnit(…))`, and the same of a function of the script's that returns one. As a statement,
in a list of actions and in `trigger()` it is the action it was.

- *What the build does.* The game takes the place at the head of its free list (0x628438) for a unit it makes. The head is
  read before the action, once everything the action takes is worked out (which may make a unit too); after it, the unit in
  that place is the one made if it lives: a sprite, an order other than Die. *Whether the head moved is not the test*:
  90 Reavers on one spot, and the game takes a place, finds no room and gives it back.
- *The type* is `(OneAction & Unit) | null` for a count of 1 written out, and `Action` for any other: two signatures, so
  that everything about more than one unit is what it was. `Action` is `OneAction | null`, for `const a: Action =
  createUnit(…)`; the price is that an interface cannot extend `Action` any more. A list TypeScript takes for one of units
  by what is first in it (`const out = [createUnit(…)]; out.push(displayText(…))`) is let through by the compile
  (`isListOfUnitsGivenAnAction`); Monaco underlines the push until the list says `Action[]`.
- *Which it is, a unit or an action,* is asked of where the call stands (`givesUnit`, hoist.ts): a unit where it is kept,
  tested, handed to a parameter that takes a unit, or a field is read of it. In a list without a type it is an action, as
  before: `const squad: (Unit | null)[] = [createUnit(…)]` says that it holds units. Whatever goes on with the unit runs in
  the game: an arrow or a list's callback that tests its createUnit() was worked out when the script was built, with an
  action for the unit, and made nothing without a word (`keepsUnit`, which `hoistable` asks of every function it meets).
  Outside a function it is an action and nothing else: a test of it is an error.
- *It is made where the program gets to it.* `ready && createUnit(…)` made its unit whether ready or not: the pass that
  makes numbers of units (`backend/units.ts`) put all a unit needs before the statement. What takes a call or a walk
  through the units is now worked out behind the `&&`, `||` or `?:` it stands after (`choice`), and what is written before
  a call is kept as it was (`inOrder`). The same was wrong for a script's function that gives a unit, and a pick behind an
  `&&` now costs its walk only when it is asked.
- *One unit for one player*: another count, or a group written out, is refused. A variable that holds a group gives the
  first unit made. As a statement, a function that only returns createUnit() is the action, for a group too.
- *The simulator* has room everywhere; a test's `sim.noRoom(at)` takes it away.
- *Where it is tested:* `tests/create-unit.test.ts`, and in the lifted game `probes/game-create-unit.ts`: 33 of 90 Reavers
  made and 57 null, every unit given the one made.

### A shared variable in our own build

`let total = shared(0)` in a program that runs for two players gave 11 in the game where the simulator said 22: each run
adds one, waits, adds ten. A run keeps what it last gave a variable at the places that read it and freshens them at its own
writes; another run's write never got there. Every version with our own build has it, 4.7.1 too. Found with the question of
part 4, which took it further: a shared variable is a cell of its own (*State shared between programs*). Shared arrays were
right but for those that grow, whose place and length are variables: those are refused now.

### Tables looked up by a value of the program

`const ITEMS = [{ name: "Sword", cost: 5, bonus: 3, spots: [1, 2] }, …]` above the program, and `ITEMS[i]` in it. Before,
only a column of whole numbers or booleans could be read; the rest was refused, and so was `const it = ITEMS[i]`.

- *A column is what its values are* (`recordTable`, `tableRow`, `tableColumn`): booleans, numbers (fixed when one has a
  fraction), texts (a union of them too), a record inside the row, a list of numbers or booleans. A column some rows have
  not is a value and whether there is one, as a variable of `number | undefined` is: `?? 4`, `if (it.note)`,
  `=== undefined`, a default in a pattern. A column that is none of these is refused where it is read, by name and with the
  reason; the rest of the table reads.
- *Lists of different lengths* lie in one flat table, each as wide as the longest, their lengths beside it. A row is a
  window (`ArrayDecl.slice`) whose length is a variable (`slice.length`). Lists of lists the script made (`GRID[i][j]`,
  `for (const x of JAGGED[i])`) are the same, and so are lists with nothing in some places.
- *In the map* a table with few bits is read where it lies and any other from cell triggers. A window always took the
  cells, so a table read both ways was laid out twice under one name, and each read the other's: a window on such a table is
  read in place now, its own length tested first.
- *Which row* a name has is settled as it is given: `const it = ITEMS[i]`, `const p = ITEMS[i].pos`, a pattern, a row a
  function gives, a row handed to a function that may move `i`. `let best = ITEMS[0]; … best = it` is the row's place, when
  everything it is given is a row of that table and no field of it is written.
- *Found on the way, wrong on main for the program's own records too, and right now:* `t?.hp === 5`, `if (t?.hp)` and
  `t?.name ?? "nobody"` read the first row when `find()` found none; `{ o = 4 }` of a field that was missing gave 0; a
  record taken out of a row (`const { pos } = T[i]`), a missing field taken out, and a row given by `(n) => T[n]` went with
  `i` afterwards. `const w = WAVES[i]` in a loop written out turn by turn was refused.
- *Where it is tested:* `tests/script-tables.test.ts` (each case as JavaScript, simulated and on a map of our own), and
  `probes/game-tables.ts` in the lifted game.

### Reviewed a second time (2026-12-27)

Four reviews of parts 1 to 3, each finding run on main, on the branch and on the repair: 44 held, 23 of them on main too.
What the scripts of the reviews showed is in `tests/script-tables.test.ts`, `tests/create-unit.test.ts`,
`probes/game-once.ts` and `probes/game-recursive.ts`.
- *A loop's test that asks the game* was asked once: `while (minerals(P1) >= 100 && t < 50)` went on to 50, whatever was
  spent (`split`, `backend/emit.ts`: a part of an `&&` that read no variable the loop writes was tested on the way in).
  Only a part made of variables and constants is, now. Every version with our own build has it, 4.7.1 too.
- *Once, and in order:* a row handed over, spread or taken apart (`bill(ITEMS[i++])`, `{ ...ITEMS[random(3)] }`), a list of
  a row (`for (const s of J[i++])`), the row before its column (`t[i][next()]`), a unit written and given
  (`(createUnit(…)!.hp -= 30)`), a power (`a && f() ** 2`), a unit before the amount it is given.
- *A function that calls itself* and holds a text, `try … finally` or a loop over units keeps a copy a call where it can,
  through other functions too, and says which of these it is where it cannot (`cannotKeep`).
- *createUnit()* is the action where the variable, the parameter or the function's type says so, in a `yield`, and in a
  function none of whose callers takes the unit (`callerWantsUnit`). A function handed over by its name
  (`[P1, P2].forEach(make)`, `xs.filter(ok)`) is walked in its own file, so what it asks of the game works.
- *Tables:* `find()` where the first column is a list; a field no row has; `??` on a boolean some rows have not, and a
  `const` of one (false was taken for nothing); a row given to a task in a loop; a Local index through a `const`; a row
  written to is refused in the front end, by name.

**Open:**
- *A record, a list or an instance a function gives* is made before the whole statement: behind `&&` or `?:` it is made
  though the program does not get there, and in a loop's test once. With a `createUnit()` in the function, units are made
  that were not asked for. On main too. Take it into a `const` under an `if`.
- *A list written out inside a larger expression* (`` `${g()} ${[k, 5].join("/")}` ``) is worked out before what is to its left, on
  main too.
- *A text of a row `find()` gives, kept in a `const`* (`const n = t?.n`; told apart since 2026-12-29), is the empty text for a row not found, and so is
  one that is empty.
- *A callback that asks for a unit, handed to a generic function of the script's,* is refused with "This function does not
  return a number"; `[1, 2].reduce((out, k) => [...out, displayText("w")], [createUnit(…)])` with "No overload matches" (write
  `reduce<Action[]>`).
- *For the release notes:* `const u = createUnit(…)` is a unit or null now, so a script that kept the action there and used
  it later makes its unit where the `const` stands.
- *A player out of a helper's `const`* (`const who = pick(i)`) does not count as known at the call, so the function is one
  that is called: right, and some conditions more a frame.

### State shared between programs (2026-12-27)

`let score = shared(0)` at the top of a file is one variable for every program. The rules, as the user settled them:

- *It starts once, as the game starts,* at a value known when the script is built. Neither a loop around the declaration nor
  another player's run puts it back; this goes for `shared()` in a program too, which used to be set again by each run.
- *A plain `let` at the top of a file* stays worked out when the script is built. A program that writes one is told to
  declare it `shared()`.
- *Order:* the programs in the order they are written, each one's players in slot order. A write is seen at once by what runs
  later in the frame, by what ran before it on the next.
- *What can be shared:* numbers, booleans and lists of them with a fixed number of places. No records, texts or units.

How it is built:

- *One declaration, one variable* (`sharedIn`, `sharedAtTop`, `declareShared` in `structured.ts`): however often a function
  that holds it is copied in, and under one id in every program for one at the top of a file. The body has no statement for
  it (`Program.sharedVars`, `ArrayDecl.start`; `docs/ir.md`).
- *Its kind is its declaration's.* The passes look at a program at a time, so what one stores must not change what another
  reads: a fraction stored into a whole one is an error that says to write `: fixed`, no range and no "never below zero" is
  worked out for it, a value only one computer knows is not stored into it at all, and a copy of it a call would do without
  is kept (`params.ts`).
- *In a map of our own* it is a region of one cell with its start in the map's data (`backend/shared.ts`), as the last pass
  before the emitter. In a program that runs once, one of the program's own stays a variable, set as the program starts.
- *When the script is built* it has no value: the transformer makes every use there `score.value`, which says so. Without
  that, `if (score)` would have been true of whatever stood for it.
- *A file is a scope of its own* with or without an import line (`filesAreModules`, and a function around it where it is
  run, `link.ts`): `score` is also a function of the library's, and `let score` was refused in the one case and stopped the
  run in the other. Only where a file with no import or export line declares types, and nothing is shared, do such files
  stay one scope: the others have the types from it, as they had before. With something shared they are told to export them.
- *Where it is tested:* `tests/shared.test.ts`; `probes/game-shared.ts` in the lifted game; and random programs that share
  variables, some of them run for two players, in `tests/random-scripts.test.ts` and `scripts/random-scripts.mts --shared`
  (400 seeds as JavaScript, in the simulator and from the map's bytes; 120 of them in the lifted game).

Reviewed twice (2026-12-27), each finding run on main, on the branch and on the repair. What held, and is right now:

- *A shared variable is no statement, and three passes looked for one:* a function that waits was handed the variable itself
  and not its value then (`settleCopies`), a `for` counting with one believed its own test after something else had moved it
  on (`ranges.ts`, which counts the places that store), and a start out of range of the declared type was let through
  (`badStart`). **A pass that finds variables by their `declare` must look at `program.sharedVars` too.**
- *Through a namespace import* `state["score"]` and `game.state.score` are the variable (`sharedNamed`); taking it out in a
  pattern is an error, and a function that uses one is to be imported by its name.
- *One declaration started at two values* (`shared(from)` in a function called with 10 and with 100) is an error; it kept
  the first one compiled.
- *A boolean after `ready = false; while (!ready) await …`* is what it is declared to be; TypeScript takes it for `never`
  from there on (`keepNarrowed`).
- *Found by the random programs, in every version with our own build, 4.7.1 too:* `s = 7 + a * b` in a loop, `s` read after
  it, was `a * b` alone when that is zero or below, and so for `/` and `%`. A product or a quotient worked out in the one
  field that reads it started from the constant, and one below zero is counted down from −1 (`fromConst`,
  `backend/emit.ts`; `tests/sums-below-zero.test.ts`).
- *In a test*, `sim.program("a").score` is the program's own `score` first, and of two files' the one the game's side gives.

**Open:**
- `for (const [i, v] of list.entries())` and `list = [3, 4]` of a list of the program were refused; both are taken since
  2026-12-29.
- `ready = false; await sleep(…); if (ready === true)` is TypeScript's own error (it has `ready` false there): `if (ready)`.
- A function that uses a shared variable is not called through a namespace import (`state.up()`): it is refused, by name.
- *For the release notes:* `shared(n)` with a value of the program, and `push()` to a shared list, are refused; a shared
  variable is no longer put back by each player's run or each turn of a loop. A `return` at the top of a program ends it in the game as it does in
  the simulator: before its first wait it ran the program again every frame. `on.created()` hands on the units of one frame in the simulator in the order they were made, as the game does.

### `CurrentPlayer` compared, and as a place (2026-12-28)

`CurrentPlayer` is 13 in a program, as it always was, and its type was `Player<13>` (`Player` since 2026-12-29). Two things are added, both where the value is lowered
(`structured.ts`, *CurrentPlayer in a program*). `tests/current-player.test.ts` holds them, `probes/game-current-player.ts` plays them.

- *Compared:* `==`, `===`, `!=` or `!==` between a player of the program and a constant 13 that is a player by its type asks whether he is 13 or the player
  the program runs for (`isCurrentPlayer`). It was false for that player himself. The type is that of the expression as it is written, so `i as Player` is a
  player and `p as number` a count, and a count compared with 13 is a count. A player known when the script is
  built is asked too where the program does the asking, as `by` is in a handler written out for each player (`knownOfPlayer`).
- *In a program for several, a known player's answer is not known as the script is built.* Where the line needs it (`p === CurrentPlayer ? "add" : "set"` as a modifier,
  `setAllianceStatus()`, `print()`'s `to`, a list of one of two lengths) the line, or the rest of the block when it declares something, is written once for each
  answer in an `if` (`eachWay`), at most `MAX_WAYS` tries for each outermost statement. A function kept as a value that needs it is refused.
- *Nobody is not Player 1, by whichever way he comes.* Every number such a comparison reads is followed through the IR of all the programs to where it is from (`nobody.ts`,
  run once after all of them are lowered, before anything else reads the IR). Where nobody may have come in as a 0 — through a `let … | undefined`, a field, `?:`, a function's result —
  a run for Player 1 compares with 13 alone, which is 4.8.0's answer, and the line gets a hint. A way that is forgotten there counts as nobody, so the fault it can have is 4.8.0's "no" and never a new "yes".
  It goes over the IR and changes only these comparisons.
- *How nobody is told apart:* the owner of no unit reads 0, so the question reads it with 255 for none (`unitField.none`). `pop()`, `at()`, a Map's `get()`, a place past
  a list's end and a key that a constant Map, a constant record or a record of the program's has not got give -1 (`orNobody`; `gaps` holds which cells of a table were
  set). A name given one of these has a variable beside it that says so (`who`), which goes with it into a function that asks. All of it only where Player 1 may be the one who asks.
- *A place:* a list, a record over players, a row of a grid, of records, of lists or of texts, `shared()` too, met at that same constant with no cell 13
  is met at the player's own cell (`ownPlace`). It was refused (a list of texts read past its end). One that has a cell 13 keeps it. One with no cell for a player the
  program is for is refused in a sentence, and one for a group wants 8.
- *Whose run it is* is a constant in a program for one player and the read `self` in one for several, which the own build writes each
  run's own number into (`asPlayer`).
- *A function given `CurrentPlayer`* for a parameter it compares or finds a place by is one of its own beside the one the other calls share
  (`askedOf`, `CURRENT_ARGUMENT`): in the shared one the parameter is a variable, and 13 in it a number like any other. No other function is
  run, called or copied differently. A function that asks before it reads (`p < 3 && lives[p]`), met with `CurrentPlayer` over a list with no cell for him, is the
  one the other calls share, as in 4.8.0.
- *A hint*, "CurrentPlayer is 13", stands beside a line of a program that counts with it or puts it in a text (`currentPlayerHints`), with what to write instead. None in
  `examples/`, `probes/`, `ledger/` and `stdlib/` gets one.
- *Checked* on the 3,499 written and random scripts of the reviews, each for P1, for P2 and for both, in the simulator, on the walked map, against
  4.8.0 and against plain JavaScript; none of them that compiled on 4.8.0 is refused. What they do is what 4.8.0's did but for 29 of the 10,497 programs, where a comparison
  is now JavaScript's answer (21 by what they print, 8 by the deaths they set); 169 programs that were refused are taken with JavaScript's answer, and three read
  a place past a list's end through a variable that holds 13 (the Open list). 200 random scripts written for the two rules,
  all as JavaScript has them. No file of `examples/`, `probes/` and `ledger/` builds another map than 4.8.0's for `CurrentPlayer` (which do, and why: *Checked* below). In the
  lifted 1.16.1 game (not Remastered) the probe, and a script of every kind of place and comparison for P1, for P2 and for both, agree with the simulator.
- *Checked again after the last review* (nobody, a known player's answer, a helper over a short list): 2,891 of those scripts on both trees, each for P1, for P2 and for
  both. None that compiled on 4.8.0 is refused, and a run differs only where it compares a player with `CurrentPlayer`, where a function
  that other players were given before is given him, and where a program returns before its first wait. The probe has a third test for them, played in the lifted 1.16.1 game (not Remastered).
- *Different from 4.8.0 beyond the rule's words,* each a read or write past a list's end there: a list of texts at `CurrentPlayer`, which 4.8.0 took and read as no
  text, and a function called with other players first and `CurrentPlayer` after (`b.take(P3); b.take(CurrentPlayer)`), which 4.8.0 took and gave 0.

## Step 2 of the powers round: combat (2026-12-28)

*Status: built, on branch `combat`.* Three slices (the event; weapons, table and `sim.hit()`; the faults of 4.8.0) and their
join. Everything below ran in the lifted 1.16.1 game. In Remastered only the effects 2, 3, 4, 10 and 11, the radii and one
cell of the damage table were played before (*What the game lets a map do*, above); the probe map was played there on 2026-12-29 (*A probe map before release*, below).

*Decided 2026-12-28 (the user):* the event is `on.attacked`; that a shared target credits one player is fine as long as it
is stated plainly; the faults of 4.8.0 found on the way go into the same version. The rest follows the recommendations: other
players' attacks only, no attacking unit, the six effect names, and `lives[CurrentPlayer]` in this version.

### `on.attacked(filter?, (u, amount, by) => …, options?)`

- *When:* once a unit a frame, in the frame of the loss, when hit points or shields went down *and* another player's attack
  reached the unit (an ally's too). The mark is `+0x90`, the last attacker's player: the pass reads it and sets it back to 8
  (nobody).
- *`amount`* is the whole points lost, rounded up, all attackers together. *`by`* is the last player to hit in that frame and
  is given all of it. Two players on one unit are shared out wrongly: real 135 / 209, credited 48 / 296 in the trial.
- *The killing blow* is handed over, before `on.killed` and `on.died` in the same program; between programs no order is
  promised. The unit is at 0 and stays there.
- *A program's own writes* move what the pass keeps: `hp`, `shields`, `damage()` and `heal()` that of the unit, `modifyHitPoints()` and
  `modifyShields()` that of every unit of their type, read again right after the action (`reread`).
- *A unit killed or removed by a program* is hit no more as it dies: `die` leaves the pass nothing it could lose, and after a
  `killUnit()` or `removeUnit()` of a program (`EV_SLEW`) none is heard of a unit that dies with a point or more. One a `trigger()`
  takes away in the frame it was hit was hit all the same: triggers run ahead of the pass.
- *One that dies of a hit without a mark* is given back its last attacker, for `on.killed()`; the game's kill counts have nobody for a `sim.hit()` without `by`, and the owner of a shot whose unit is gone. The
  simulator keeps him too (`SimUnit.lastBy`).
- *Not raised by* regeneration, Stim, burning, Plague's ticks, EMP, the owner's own fire, a morph (the new type's numbers are
  taken), or the script's own `damage()`, `heal()`, `hp =`, `shields =`. Storm and Irradiate raise it at each tick.
- *No attacking unit:* no field holds it, and the best guess was right 37 to 91% of the time. `on.attack` and a parameter
  `attacker` stay free for later.
- *The filter* is a unit filter and `{ by }`. A weapon or an attacking type in it, and an assignment to `amount`, get a
  sentence of their own.

*How (`backend/units.ts`, `attackedPass`; docs/ir.md, Events).* A map with a listener has its own watch: type, whole hit points,
whole shields (only types with the flag at `0x6647B0`) and `+0x90`, more conditions than a trigger of 220 bytes has room for.
Its triggers are 420 bytes apart (`Graph.even`, `EVEN_BYTES`), wherever they are laid out, so a program's own write finds
the kept number of a place by its distance from the first one's, whichever program comes first. The stubs hold only the place's
number, and the handler works out the rest once. Since 2026-12-28 the watch of the other events is laid out the same way
(`Emitter.walk`), its gate as it was. The pass is laid out by the first program of the script, ahead of every program's writes, and a
write of `hp` or `shields` moves the kept number. A list of 512 a frame; a unit past it is left unread and comes in the next frame.
A burning building keeps its last attacker, so the kill and the score stay his. A hit is told from burning by its size: burning
takes 20/256 of a point a frame, an attack 128 at least.

An async handler is written out once, with `by` as a value; one whose body needs a player known when the script is built
(`print`'s `to`) falls back to eight copies. A hit that finds every task waiting is let go.

**`u.damage(n, { by })`** and **`u.kill({ by })`** give the kill to that player, in `on.killed` and in the game's kill and death
tables. A player's own unit is nobody's kill, and the score is not touched. Damage passes shields, armor and the damage table by.
`by` may be a value of the program. An action whose player field is worked out must not come to 13 to 26: 13 is the
current player and up to 26 are groups, so the count goes through the current player pointer (`killedBy`).

### Weapons, the damage table and `sim.hit()`

**`stats(weapon)`:** `effect` (`"normal"` 1, `"splash"` 3, `"splashAll"` 2, `"ensnare"` 10, `"lockdown"` 4, `"plague"` 11),
`splash: [inner, middle, outer]`, `damageType`, `upgrade` (`0x6571D0`), `projectile`. By name only: 19, 20, 23 and 25 up end
the game. `stats(unit).acquisitionRange` is `0x662DB8`, in tiles.

- *`projectile`* copies flingy, behaviour, life, spin (`0x657888`) and the two offsets, and *not* the attack angle
  (`0x656990`): a copied 16 leaves a Photon Cannon silent.
- *Ensnare and plague* take the place of the damage and catch the owner's own units; plague never kills. A gun that slows
  and hurts is `u.ensnare = 6` in the event, not an effect.
- *A unit with a turret* (Goliath, Siege Tank): `groundWeapon` and `airWeapon` read and write the turret's, which is what fires.

**`defineWeapon({ from, … })`** at the top of a file, over the spare ids 110 and 117 to 129, so fourteen a map (with a mod's
data set, the ids that set leaves free). It is a copy of the game's own numbers, by one shared routine (`copyCells`) in a program of its
own that is laid out before the others (`Program.first`). It sets the target flags (`0x657998`) to ground and air, or a
Longbolt's splash does nothing to ground units, and the attack angle by the types that are given the weapon: 128 for Photon
Cannon, Sunken and Spore, the unit's own otherwise (a Marine at 128 shoots backwards). `splash` alone means the effect `"splash"`.

**`damageTable.<type>.<size>`** in percent, 0 to 10,000: 256 in the game is 100. Shields ignore it, armor comes off first,
and 0 still costs half a point a hit.

**`sim.hit(unit, amount, { by })`** lands one hit by the game's rules in both worlds: in the game its own routine (`0x479930`)
with a weapon that ignores armor and that cell of the table at 100 for the call, in the simulator `World.hit`, which counts in 256ths. An
attack by another player is marked in both, so `on.attacked()` hears the same amounts. A unit the script has not seen fails
the test with the line to write.

*Refused:* a copy of Mind Control (105) or Feedback (106) without an `effect` of its own: their effects 19 and 20, landed by a unit's
weapon, end the game (Feedback's hits nothing there). Given to a type as they are, `stats(units.X).groundWeapon = weapons.MindControl`, they get a
warning. With a data set the copy is looked at as the map starts and made `"normal"`. And a `from` whose
kind the types do not say (`defineWeapon` handed on as a value, `as any`), which was taken for a weapon's number.

*Said about what the game does without a word:* a weapon for a type seen never to fire one (79 types: a Supply Depot, a Civilian), a ground weapon
for a Spore Colony or a Scourge, an air weapon for a High Templar, a Defiler or an Unclean One (they do fire a ground weapon; 29 more types without an
attack could not be placed to be tried, and nothing is said of them), `range` past the type's `sight`, `damage` or `bonus` beside an effect that takes their place, `splash` radii without the effect and the other way round, a `factor` other than 1 or
2, `bonus` without an `upgrade`, `range` past the type's `acquisitionRange`, a fraction in `damageTable`, `airWeapon` alone on a type
that fires its ground weapon at air, a weapon a fixed tower cannot aim, one weapon on a tower and on a unit that turns, and an effect on a
melee weapon. Each armed type given a copy of its own weapon gets no warning (`tests/weapons.test.ts`).

*Seen in the lifted game:* a Missile Turret, a Valkyrie, a Corsair and a Devourer fire a `groundWeapon` at ground units; a Spore Colony and a Scourge
never do. A Glave Wurm's shot (`projectile`) bounces to two more units with a third and a ninth of the damage, whichever weapon has it. A Marine with sight 7 shoots 260 pixels far and not 290.

*The editor's simulator* starts `stats()` from the map's settings over the installed data (`startTables.ts`). What the host does
not give it reads 0, and a line says so: a weapon's cooldown, minimum range, factor and upgrade, a unit type's sight, size and supply.

### The faults of 4.8.0, closed here

- `CurrentPlayer` compared with a player or used as a place was 13: *`CurrentPlayer` compared, and as a place*, above. A handler's `by == CurrentPlayer`
  holds in an async one too (`tests/attacked.test.ts`).
- The first program with `on.killed` or `on.died` was refused when it is for each player.
- `on.killed` missed deaths beside Medics: a Medic goes on healing a unit in the frame it dies, so it has up to 204/256 of a point
  when it is looked at. It is now asked for less than one point (128 of 128 deaths heard in sixteen fights, 117 before).
- `u.shields` and `u.maxShields` read 100 on a type without shields; they are 0.
- A `stats()` field not yet written read 0 in the simulator without a word.
- `stats(units.TerranGoliath).groundWeapon` did nothing. The hovers of `factor`, `size` and `underAttack` were wrong.
- A `Map` or a growing array in a started async function is still refused, and named now, with its line.
- `break` or `continue` in `for (const { a } of KNOWN_LIST)` ended the program. `for (const [i, t] of LIST.entries())` works over
  a list of the script's.
- `u.damage(1)` in a loop over a player's units ended a Goliath or a Siege Tank whole: its guns are a unit of the game's of their own
  with 1/256 of a point. Damage does nothing to them now.
- `u.hp -= 1` in such a loop did the same, and does not now. `u.hp = 0` ends the Goliath, whose guns go with it.
- A loop over a known list written out turn by turn kept, after a `break` or a `continue`, what only the last turn knew of a variable, and a test after it could be settled wrongly as
  the map was built (`ranges.ts`). What holds after it is now what every way out of it left.
- `return` at the top of a program ran none of the `finally` blocks it left.
- `on.killed`, `on.died` and `on.created` could come 1 to 18 frames late after a unit had changed hands: two counts moved and only those of the players something was heard
  of were read again, so that a unit given to a player made up for one of his killed later. After the watch every group of the gate that does not hold is read again, in the same frame.
- A handler that waits was refused with "a branch with too many actions" when it put a unit's variable back to null under a condition: an `if` that does not fit one trigger is laid out as a
  branch, but the build found them one at a time, sixteen at the most, and there is one for each of the hundred tasks. It finds them all at once now, and the refusal, should it come, names the line.
- In the simulator `u.damage({ percent })` lost the parts of a point the game keeps, and a type without shields had them.
- An event's filter given a list, a key there is none of or a value of the wrong kind, and `stats()` of a weapon picked in the game,
  each have a sentence.

### Checked

The whole suite: 2,104 tests, the ledger's four with its 918 rows among them, none wrong. `probes/game-combat.ts` has the event, the weapons and the table in
one script, with a program that writes hit points every frame ahead of the listener and a test of two players: 8 of 8
in the lifted game. `probes/game-weapons.ts` 13 of 13, `probes/game-hits.ts` 12 of 12, `probes/game-current-player.ts` 4 of 4, `probes/game-attacked.ts` 8 of 8, `probes/game-nobody.ts` and `probes/game-nobody-kept.ts` 1 of 1 each; the other
probes as they were at 4.8.0. 240 seeds of random programs agree, and 200 random scripts of the events, six drives each. Held against Remastered's allowlist, `game-combat.ts` and the ten example
scripts the user approved touch nothing that ends the game and nothing unseen. In fights of eight kinds the event
heard what the units lost (2,421 of 2,417 points with Marines against Hydralisks; the script's sums cover two more frames).

A script that uses none of it builds the same map byte for byte: of 1,064 in `examples/`, `probes/` and `ledger/` 45 differ (48 since the review of 2026-12-29, below: two that mark idle workers write a sight range they worked out, and `own-random.ts` adds to a random place). 25 hear the
events of units, whose watch is laid out anew (`autoMining()` and `markIdleWorkers()` listen too), and are half a megabyte smaller in
memory. Twenty differ by a fault closed above: five call `u.damage()` and ten write `u.hp`, which now ask whether what dies is a turret (up to 6 KB more, before packing, for a write
in a small script), three read shields, `probes/own-units.ts` does all of it, and `ledger/language/return-at-the-top.ts` ends at its `return`.

*Four reviews (2026-12-28)* found 36 faults, by random scripts and by fights in the lifted game; what they changed is in the sections
above, and what they left is in the Open list. `probes/game-attacked.ts` holds what a program's own writes, a tank's guns and a unit
killed by the script do, in the game and the simulator alike.

*The repair of what the reviews' recheck found (2026-12-28).* `interface Array<T>`, `Unit` or `Map` in a script of one file adds to the library's again, as on 4.8.0:
files are modules only where they were. A script's own `damageTable` or `defineWeapon` beside a second file takes the place of the library's, whose
declaration is left out for it (`declarationsFor`). `once()` and `rose()` in a waiting `for` of an async handler are one a turn again. A list with a cell for
some players only gets one sentence, through a constant or a sum too. 200 random event scripts, 1,200 drives, hear the same in the lifted
1.16.1 game and the simulator (13 of the first 30 scripts did not).

*The last recheck (2026-12-28/29)* found 13 more, three of them wrong answers: the known list above, nobody taken for Player 1 through a `let`, and a constant table with holes asked past its last
key, which stopped the simulator. All 13 are mended, each with a test. No warning any more about the radii of a nuclear strike, EMP and the spells, or a High Templar's, a Defiler's and an Unclean One's
weapon. More than 256 lines of a script may need `CurrentPlayer`'s answer as the map is built. `defineWeapon()` with a value of the program inside a program says what to write.

*A review of the whole (2026-12-29)* found 14 more and the repair two; twelve and the two are mended, each with a test that failed before.
- *A function given a look-up of a player* (`f(S[n])`, `pay(gold, queue.shift()!)`) had the "nobody" of the call before it. `score[who === CurrentPlayer ? 0 : 1] += n` stopped the
  compiler, and an optional field compared with `CurrentPlayer` inside `+=` was "no" for Player 1. `const next = ready ? queue.shift()! : null` took from the queue though `ready` was false.
- *`once()` and `rose()` in the later part of `&&` or `||`* were asked in the map also when that part was not, and used up their one time; the simulator had it right. As old as `once()`.
- *`once()` in a handler that takes `by`* was once for each of the eight players, so a boss's phase began again for the next player who hit him. It is one for all, but
  where its question goes by the player (`once(score[by] >= 10)`). That is so of `on.killed()` too, which had eight on 4.8.0. (Narrowed since: below.)
- *`xs[random(3)] += 1`* drew twice, and read one place and wrote another (4.8.0 too). `PRICE[u.type] ?? 1` over a table of the script gave 0 for a key it has not (4.8.0 too).
- *`on.created()`* handed on the guns of a tank or a Goliath as a unit of their own (4.8.0 too). A listener that names their type still gets them.
- *A sight range over 11 tiles* ends the game as such a unit comes onto the map: refused where it is known, cut to 11 where the program works it out.
- *`sim.place()`* with a count gives the units back in the order they were made, in the game as in the simulator. The warning about a weapon's range knows that
  Schezar looks 8 tiles and that every weapon of Fenix's reaches 2 further.
- *Checked:* 2,720 random scripts (the reviewer's kind and one about these repairs), 5,720 runs for one player and for two, on both trees: the walked map and the simulator the same in each,
  none worse than on 4.8.0 and no wrong answer without its hint. The probes and the ten approved example scripts were run in the lifted 1.16.1 game (not Remastered).

*The last look at the whole (2026-12-29)* found 12 more. Seven are mended, each with a test that failed before; three as old as 4.8.0 are in the Open list, and two were sentences.
- *`once()` and `rose()` in a handler that takes `by`, once for all of them,* is now done only where it is sure to be the same question whoever he is (`goesBy` in `structured.ts`): numbers,
  the library's names and calls (what a call or a field reads of the game no longer: below), the unit handed on, a parameter that was given one of these, a variable that is given nothing else, and no condition around it or way out before it
  that asks about him. Anywhere else each player has his own, as on 4.8.0, and the line says so ("for each player") unless it plainly asks about him. Before, a pattern (`const { kills } = rec[by]`), a `let` set later and a
  loop over the other players were one for all and lost what 4.8.0 had; and a function that was handed `by` and never asks about him was once for each.
- *A handler that waits,* and a `start()` in one that does not, keeps what each task has seen, as on 4.8.0. The built map had one for all tasks, which the simulator did not show.
- *`c ? map.get(k) : list[i]`* asked whether there is an entry before it had looked for it, in any script that names `CurrentPlayer`: the simulator stopped and the map lost the entry.
- *What is worked out from a number that may be nobody's* (`Math.min(q[t], 7) as Player`) may be nobody's too, and so is any kind of number `nobody.ts` does not name: 4.8.0's "no" for Player 1, with the hint.
- *A unit the script itself finishes* with less than a point left is nobody's kill with `on.attacked()` in the map too.
- *A text made longer, or a list popped, under `if (unit)`* and then a field of the unit in the same block (4.8.0 too): the block was taken for an expression, its text came out
  empty or in pieces and its sum wrong, without a word (`isStmtList` in `units.ts`).
- *Checked:* 180 random scripts of players and look-ups, each for P1, P2, both and three owners, and 120 of events, on both trees: none worse than on 4.8.0, but for `on.killed()`'s once for all. 40 random event scripts,
  six drives each, in the lifted 1.16.1 game (not Remastered) and the simulator: 28 the same, 12 differ in the order of the events of one frame (the Open list). No file of 4.8.0's `examples/`, `probes/` and
  `ledger/` builds another map than before this look, so 48 still differ from 4.8.0's.

*The check of those repairs (2026-12-29)* found ten faults, some of them twice. The five that were new since 4.8.0 and gave a wrong answer without a word are mended by saying less, each with a test that failed before.
- *Nobody was Player 1* in `const { who } = ROWS[k]` of a constant table; in a name TypeScript still takes for `undefined`, a function having set it (`m.get(t) ?? last`); in `x!` of nobody handed to a
  function, a field, a closure, a list or a Map; in the keys of a Map or a Set; and in a count of deaths. A test of the script's is now believed only of a name that is given once, and what is read without its `there` counts as nobody (`surelyThere` in
  `structured.ts`, `bare` in `nobody.ts`): 4.8.0's "no" in a run for Player 1, with the hint.
- *`once()` and `rose()`* asked about a variable that a small function or a callback sets for some players only (`if (gold[by] >= 10) check(); if (once(rich)) …`) were one for all, and the others never had theirs. Set
  anywhere but in the handler itself, a program's body or a listener of another event, each player has his own again and the line says so. The hint no longer says that the question may differ, but that the compiler cannot tell.
- *Checked:* 5,374 chains of one to three steps that carry nobody or somebody to a comparison, for P1, P2 or both, held against what JavaScript prints: no wrong "yes" (362 before), and a "no" that should be "yes"
  only with its hint, but six that are 4.8.0's too. 390 random scripts, each for P1 and for both players: none worse than on 4.8.0. 900 random handlers: no `once()` that is one for all asks what goes by the player. The 44 short scripts of the findings, and the
  new tests of `probes/game-nobody.ts` and `probes/game-attacked.ts`, were run in the lifted 1.16.1 game (not Remastered). No file of 4.8.0's `examples/`, `probes/` and `ledger/` builds another map than
  before, so 48 still differ from 4.8.0's.

*The third check (2026-12-29)* found nine, four of them serious and new since 4.8.0. Each of those is mended with a test that failed before; four of the others are sentences, and one is in the Open list.
- *A `do … while (who === CurrentPlayer)`* whose answer is known to be no was refused in a program for Player 1, "never changes inside it": the comparison is two questions, and only one that was a plain `false`
  was let through. What `and`, `or` and `not` of known answers give is worked out now (`always` in `check.ts`).
- *Nobody kept in a unit's kills or energy, or read out of a message nobody sent,* was Player 1. A number of a unit's other than its owner, and what a message says, may be nobody's now (`nobody.ts`): 4.8.0's "no" for
  Player 1, with the hint. The cost: `u.kills = by` and then `u.kills as Player === CurrentPlayer` is "no" for him again.
- *Compiling* a handler with `by` and several `once()`s over variables that go by each other took up to 24 times as long as on 4.8.0. The places a variable is given a number are looked up once a file, and a question
  looks into each name once: as fast as 4.8.0 again.
- *`else if (once(…))` after another `once()`,* `once(A) || once(B)`, and one after a `return` under a `once()`, came for each player who hit the boss. A `once()` written in the handler itself is the same answer for all where
  it is one for all, so what goes by it can be too; `shareLatches` takes it back where the other turns out to be each player's. So `if (rose(A)) … else if (rose(B))` in `on.killed()` is one for all, where 4.8.0 had eight.
- *Sentences:* no hint "for each player" where the handler goes on for the program's own player alone (`if (by !== CurrentPlayer) return;`); a function with a `once()` in it is not said to be "inlined ×8, a call each" for the
  eight copies of a handler; a list that grows in a handler is not said to be in a function that is started; the hover of `max` says when it is for each player.
- *Checked:* 1,200 random handlers of nested `once()` and `rose()`, `else if`, `return`, loops and small functions, in the built map, against a model that works out by itself what goes by the player: the same lines in each.
  180 random scripts of `do … while` and `while` over players, each for P1, P2 and both, and 120 of whole small maps: none worse than on 4.8.0, no wrong answer without its hint, and no new refusal.
  1,235 scripts of the earlier checks build the map they built before, but for the ones these faults are about. The new tests of `probes/game-attacked.ts` and `probes/game-nobody-kept.ts`, the scripts of the findings and the ten
  approved examples were run in the lifted 1.16.1 game (not Remastered); the examples gave the numbers they gave before.
  No file of 4.8.0's `examples/`, `probes/` and `ledger/` builds another map than before, so 48 still differ from 4.8.0's.

*The closing review (2026-12-29)* found five. The two that were serious and new since 4.8.0 are mended by saying less, each with a test that failed before; the other three are in the Open list.
- *`once()` and `rose()`* of what the handler had just written into the game for the player (`centerLocation(SPOT, x[by], …); if (once(countUnits(P8, units.ZergZergling, SPOT) === 0))`, `setDeaths()` and `deaths()`,
  `setResources()` and `minerals()`, `stats()`, a unit's kills or energy) were one for all without a word, and the others never had theirs. What the handler reads of the game is each player's own now, with the hint, but for a
  unit's hit points, shields, type and owner (`ASKS_NOTHING` and `THE_UNITS_OWN` in `structured.ts`): so also where nothing in the script writes it, where 4.9 had meant to have one. What the program's body, or a listener of
  another event, has read into a variable is still one for all.
- *A number counted in the condition of a `while` or `do … while`* (`while (n++ < score[by])`) was taken for the same whoever he is. How often a loop goes round counts for what stands in its condition too.
- *Checked:* 3,156 random handlers of the reviewer's kinds against his model, with the decisions before the repair beside them: 26 of the `once()`s that were one for all are each player's own now, none the other way,
  and no `once()` that is one for all asks what goes by the player. His scripts by hand too, but for the uncaught throw of the Open list. The new test of `probes/game-attacked.ts`, the scripts of the findings, eleven probes and the ten approved
  examples were run in the lifted 1.16.1 game (not Remastered); the examples gave the numbers they gave before. No file of 4.8.0's `examples/`, `probes/` and `ledger/` builds another map than before, so 48 still differ from 4.8.0's.

*The second closing review (2026-12-29)* found four. The two that were serious and new since 4.8.0 are mended, each with a test that failed before; the other two are in the Open list.
- *The player of a row that is not there, read with `?.`* (`order.push(rows[t]?.who!)`, `start(tell(rows[t]?.who))`, a field, a Map, a small function that looks him up), was Player 1 in his run once he was kept or handed on, without a word.
  A field of a row counted as a place that is there, since JavaScript stops at `rows[t].who` without one; behind a `?.` it does not. Such a field may be nobody's now: 4.8.0's "no" for Player 1, with the hint.
- *Compiling* a handler of many stages (`switch (stage) { case 0: if (once(…)) { … stage = 1; } break; … }`) took 29 s with a hundred of them, where 4.8.0 takes less than one. Every place a variable is given a number went round
  every way out of the handler again, and at each through every case of the `switch`. A question goes round each once now (`standsBy` in `structured.ts`) and decides what it did before: about 2 s. The rest is in the Open list.
- *Checked:* 1,470 random handlers and 215 written by hand, on the compiler before the repair and after it: the same `once()`s are one for all, with the same hints and the same program. His ways to hand on a player who
  may not be there, and 190 more for P1 alone and for both, held against what JavaScript prints, in the simulator and the built map: none wrong. The script of the finding, eleven probes and the ten approved examples were
  run in the lifted 1.16.1 game (not Remastered); the examples gave the numbers they gave before. No file of 4.8.0's `examples/`, `probes/` and `ledger/` builds another map than before, so 48 still differ from 4.8.0's.

**Costs (Remastered's weights, not timed there):**

- *The other events' maps* are a third smaller since the watch is laid out as `on.attacked()`'s: with `on.killed()` alone 1.62 to 1.11 MB in memory and 118 to
  82 KB of map more, packed; `on.order()` alone 1.41 to 0.90 MB and 98 to 62 KB. A place that changed costs more: in 72 random scripts 0.048 to 0.049 ms a frame on average and
  0.55 to 0.61 at the most, 0.96 to 1.2 ms for a frame in which 44 units come onto the map. The same events in the same order in all 432 drives.

- *A listener:* a small script's map goes from 65 to 183 KB (the trial's 367), 1.0 MB in memory (2.5). Idle, 11 µs a frame for 104
  units and 69 µs for 704, about 100 ns a unit; 60 units fighting 45 to 62 µs a frame, 128 to 140 at worst; all 60 hurt in one frame 0.77 to
  0.81 ms, about 13 µs a hit. A frame in which 600 units come onto the map costs 5.6 ms.
- *`defineWeapon()`:* the first is 1 KB of map (the trial's 14), fourteen are 8 KB (209), run once in frame 2.
- *`u.damage()`* asks whether what dies is a turret: 3.5 KB of map before packing for the first call in a script.
- *Reading `u.shields`* looks at the type first: the ledger's script for it grew from 209 to 219 KB.
- *`by === CurrentPlayer`* is one comparison more than before, with a constant of each player's run.

**A probe map before release:** the reset of `+0x90` in a large fight (never played); two players on one boss; a healing
program above the listener; Storm, Irradiate, Plague, an ally's splash; a building burnt down; `damage` with `by` and the kill count; defined
weapons on Photon Cannon, Sunken, Spore, Missile Turret and a moving unit; a map with `on.killed()` or `on.created()` and no `on.attacked()`, whose
watch has a new layout too; every projectile; the whole damage table; a player's newest unit given away, his others counted after. Then
two computers to the end, the replay, a saved game, and an ordinary game straight after, for the damage table put back.
*Built (2026-12-28):* `probes/combat-play.tsx`, nine stops, with `probes/answers/combat-play.txt`. Its verdicts say
"works" in the lifted 1.16.1 game too. Built again on 2026-12-29 on the compiler after the last review, with two lines more at stop 4:
a Vulture taken away while its shot is in the air, and `damage(1)` to a sieged tank and a Goliath. Not in it: the healing program above the listener, a map with
`on.killed()` or `on.created()` and no `on.attacked()`, the saved game, and two computers.

**Played in Remastered (2026-12-29, one player, a recording of all nine stops, 5 min 19 s):** everything works, and nothing ended the game.

- *30 against 30:* 357 attacks, 2192 points heard and 2192 gone; last hits, `on.killed()`, `on.died()` and the game's count 53 each; kill score 2300 for 23.
- *Not attacks:* burning 9, regeneration 2, own fire 50, Plague 55, Stim Pack 30: none heard. *Attacks:* Storm 112 in 8, Irradiate 56 in 17, an
  ally's splash by Player 3.
- *"60 in 7, not clear"* at the ally's splash is the probe's own: a shot that lands in the frame the counting begins is gone from the hit points it starts
  from and is still heard. The lifted game says the same ("50 in 6, not clear") with that frame moved by 7, and "works" at the other 23 of 24.
  Moving the end of the count changes nothing. The count wants to begin a frame after the hit points are taken.
- *One boss, two players:* 696 and 804, together 1500. *Kills:* a Depot burnt down, `damage` and `kill` with `by`, a Vulture gone before its shot lands:
  1, the right player, 1 each; tank 149 and Goliath 124; 17 deaths of 17 beside Medics.
- *Own weapons:* 21, 22, 23, 24; splash 40, 40, 0; 16 with the upgrade and 10 without.
- *Projectiles:* all 18 fly at their targets with the picture of their name, by the recording's pictures; the sounds were not judged.
- *Damage table:* all 12 cells before and after as expected.
- *152 against 152:* 41 ms a frame and 47 the longest, with the fight and without; no picture stood longer than two of the video's 60 a second.
  7172 points and 7172, 173 kills and 173.
- *The next game has its own damage table again* (second recording, 11.37.32): the map left at stop 9 with 300 percent on small units, then a melee game in
  the same session. An SCV hit by another stood at 50 of 60, two hits of 5; with the map's table a hit takes 15.
- *Not seen:* the replay.

What is left is in the Open list (*The ledger* → *Open*).

## The developer experience round (2026-12-29)

*Status: built, PR #122, played in Remastered.* Four authors wrote the scripts a map maker would write, each a different kind, against the compiler as it was after step 2. They came back with 43 findings: scripts that were
right in TypeScript and did something else in the map, and refusals that did not say what to write. Seven items of the Open list went in with them: `once()` after a call that throws, a handler of 100 stages compiled slowly, the kill of a shot whose
shooter is gone, the turrets of tanks and Goliaths, a missing entry kept in a name, `once()` in a `finally`, and the compiler out of memory. Four rounds of repairs followed, each reviewed, then a mend of what the
last review found (49 findings), and four more passes over what was found after that (20, 9, 14 and 17 findings), most of it scripts that were right on 4.8.0 and had become wrong or refused. The last round (2026-12-31) took the 20 faults its check left and 14 more found on the way.

The rule in all of it: a script means what it means in JavaScript, or it is refused at its line with what to write instead. A wrong answer without a word is the worst of the three.

*The owner's decision of 2026-12-31, for rows that are lists or pairs* (`number[][]`, `[number, number][]`, and a list or a pair in a record): a change made through a second name or a copy is refused at its line, with what to write
instead, wherever the compiler cannot be sure that the result is JavaScript's. Direct changes keep working: `grid[y][x]++`, `for (const r of grid) r[1]++`, a helper handed `grid[i]`. A few scripts that were right on 4.8.0 are refused
by this, which is accepted. Between working and refusing, when in doubt, it refuses; and nothing clever is added to win such a script back.

- *Refused scripts are errors.* A script the build did not take was a warning, its tests passed, and the map was saved without its programs. `compileScript` now asks the build, and `refusals.ts` puts the build's reason as a sentence
  that says what to write. That takes about as long as the compile, so the editor shows the compiler's own errors first and asks after a pause of 400 ms in the typing. `ScriptLanguage` has it as two calls for the same reason, `check()` and `refusal()`.
- *First scripts* (`slips.ts`). An action outside every program, `if (switches.Door)`, `n === 1 || 2`, a function or a length of time in a text, a list made outside and changed by a program: TypeScript lets each of them pass, and none did what it says. They are errors
  now. `hp / max * 100` is right as whole numbers go, so it gets a hint.
- *`CurrentPlayer`.* He is asked about wherever the program looks for a player: `includes()`, `indexOf()`, the keys of a Map, a Set and a record, `switch`, a function that compares. Before, such a
  question was worked out for 13 when the script was built. Players in tables are typed `Player` without a number, so `ORDER[turn] === CurrentPlayer` is no longer an error of TypeScript's. At the top
  of the file nobody knows who he is, and it is refused there. That goes for a player out of a list or a record too (`CFG.host === CurrentPlayer`), unless `CurrentPlayer` may be in that list himself:
  then he is one of its entries, and is told from the others. Past the end of a list of players the script has written out there is nobody, kept as -1 (`orNobody`), where 0 was read, which is Player
  1's number. So `ORDER[turn] === CurrentPlayer`, a name or a field that was given it, and `rows[i]?.who`, handed on in any way, are right for Player 1 too, with no mark at the line. A number worked
  out from such a player (`(ORDER[i] + 1) as Player`) is compared as on 4.8.0, never equal to Player 1, and the line is marked.
- *What is missing* (`missing.ts`). `const x = PRICE[i]` has the type `number` and may be undefined. A name that is asked about (`??`, `=== undefined`) and may be missing is kept with whether it is there beside it; one nobody asks about stays the number alone, which
  costs nothing. Fields and texts have it too, a text as a value of its own (`NO_TEXT`), so "" is told from none.
- *Records* (`moved.ts`). A name for a row was a place, and after `shift()` or `splice()` it was another record. The uses of a name after its rows moved are found, and only a name that has any is made
  to follow, so the usual loop with a `splice()` at its end costs what it did. `filter()` keeps which rows it took, and so writes to the records themselves. So do `slice()`, `[...l]`, `toSorted()` and
  a list a function gives, by one rule (`rowsThemselves` in `structured.ts`): which rows they are is kept while they are only read and the rows stay where they are. Otherwise they are copies, and
  refused when a record is changed and the other list is still asked for a record. A function that is handed over by its name (`foes.filter(…).forEach(hurt)`) is looked into like one written there,
  and one that cannot be found counts as a change. A name for a row is followed through patterns (`const [a, b] = q`, `const { pos } = f`), through what a call gives (`take(t).hp = 8`, `act(weak())`), through a sort
  that goes by the row itself, and in a function that calls itself, which has to be handed a row by its name: `const row = weak(); act(row)`. A function may ask for fewer fields than the row has. `const m = c ? q[0] : q[1]` is the one row or the other, and a `let` that takes a row from a call and is given another later is
  which row it is (`rowVariable`). A function that picks a record in a loop, `let x: Foe | undefined; … return x!`, gives a copy: its fields may be asked, and anything else is refused. Instances go by
  reference and are given back when nothing holds them.
- *What a call is handed* is worked out from left to right and where the call stands (`atOnePlace` and `inTurn` in `structured.ts`), as in JavaScript. A row by a variable (`pay(ps[turn])`), one that
  is looked up (`foes.find(…)!`, `foes.at(i)!`), one that is taken out (`q.shift()!`), a record that is made, a row of a grid: each stays the one it was when its turn came, also in a loop's test,
  behind `&&`, in a text after `${++i}`, and in a function that calls itself. Before, `swap(foes[0], foes.find(…)!)` could look the second one up inside the function, after the first was changed.
- *Lists the script makes and a function changes* (`writtenAsBuilt` in `hoist.ts`). `heal(mobs[0], 5)` on `const mobs = [{ … }]` can be done while the map is built, which costs nothing in the game, or
  by the program. The body is walked line by line, a turn after the other of a loop that is written out, and what goes by such a list is worked out anew at each statement (`plan.anew`). So the change
  is made at build only where that is what the game does: the program comes to the call every time, its values are known, and what reads the list before the last change is known there too. A function
  that does something in the game as well, and is called once, as a line of its own, is walked where its call stands. Any other list is the program's. A line built for each side of "is he the player",
  and an attempt that comes to nothing, put the rows back as they were (`rowsNow`). Without the rule, some 110 of 4,300 scripts that are right on 4.8.0 would be refused, and a small map can be ten
  times as large.
- *A list or a record written in the argument*, `fight([{ hp: 3 }])` or `run({ hp: 3 })`, that the function changes is the program's and made at each call (`plan.madeAtCall`). Before, it was refused,
  or changed once, when the map was built, whether or not the program came to the change. Only where every change is a line the program always comes to, and the call is made once, is it still done at
  build. Instances go by reference and are not concerned.
- *Whose rows a function changes* (`rowsGiven` in `hoist.ts`). One walk says it, for what a call hands over and for what a helper does inside: through another helper (`heal(best(l), 1)`), a function
  that is handed over (`each(l, (m) => heal(m, 1))`), a pattern, a choice of two, a copy of the list, a sort in the helper. A way that is missed there is a change made once, when the map is built.
- *Lists from outside.* A copy (`FOES.filter(…)`, `[...FOES].sort(…)`, `FOES.slice(1)`), and a second name (`const l = FOES`), hold the records of `FOES` in TypeScript, and copies of them in the map.
  Changing them is refused where `FOES` is read anywhere else, or the copy is made more than once. Every way to such a record counts: `find()`, `at()`, a place, a loop, a helper that gives the row, a
  name or a `let` for it, a copy written in the argument. Elsewhere the copy is a list of the program's. A list that a helper fills the first time, pushes to and pops from in balance, or only notes
  in, is not one the program changes. It is one where what goes in depends on who asked first, also by way of another name, or where the helper says whether something was there. A register of players
  (`idx(p)` that pushes who is new) is refused with `CurrentPlayer`, whose place in it only the game knows.
- *Lists the program changes* (`structured.ts`). They do what a list known at build does, so a change somewhere in the script no longer takes `map()` or a helper away. `map()` to texts, and to records
  written out in its function, is the code of the `for…of` that pushes them. `reduce()` may give one of the rows. A function may give a list it filtered, sliced or sorted, or a row of one. `[a, b]` of
  rows of one list keeps which rows they are. `keys()` gives the places, in a loop asked anew each turn. Where such a list still cannot stand, the message names the line that changes it.
- *What a call gives, in its place* (`madeLate`, `comparedLate`). A record or a list that a call gives takes statements, and these went ahead of the whole statement. Behind something that does,
  `${add(3)} ${best(ms).name}`, they now stand in a call of their own, where the value is. A field known when the map is built, `rowOf(rows, P2)!.gold` with `rows` a table of the script's, is taken as
  that number beside whatever else the line asks (`askedWhole`).
- *A change that is made while the map is built* stands only where the program comes to it exactly once (`comesOnce` in `hoist.ts`), or where a function that does nothing else is called several times and each call comes once. Where the compiler goes through the program a second time, to follow a row or to keep a class by reference, such a change would be made again: a call that changes what was made before the program in a later pass is refused (`Handed` in `compiler.ts`). That goes for whatever was made outside and is reached by a call:
  `heal(M.get("a")!)`, an instance, `Object.values(T)`, what a function returns, a function kept in a table. Under an `if`, on a side of `&&`, `||` or `? :` the script does not know, in a loop, or in a function that
  does something in the game too and is called more than once, it is refused, and the message names what was made outside. Calls are followed for 1,000 steps (11 functions that each call the next twice are past it); beyond that it is refused. `const { hero } = setup()`, changed in the program, is made in the game. Of a `switch` on a known text only the case that applies is built: the others changed
  the records too.
- *Two names for one record* (`drift` in `moved.ts`). A `let` that names one record and then another counts every change made through it: `who.hp--`, `who["hp"]--`, a pattern, a function that gets it
  or gives it back, and a name taken from it (`const prev = cur`). `let target = boss`, with `boss` a row, is the row. `const l = [a, b]` takes records that have names, and is refused where one of them is changed and then read by its other name. A
  record inside a row kept in a field, `{ pos: foes[1].pos }`, is refused where the rows move or the row's `pos` is given another record. A row that a function takes out and gives,
  `const v = q[i]; q.splice(i, 1); return v;`, keeps what it left with, and is refused in a `let` that is a place in `q`.
- *A copy with something inside* (`sharedInCopies` in `structured.ts`). `{ ...f }` has a `pos` of its own here, and shares it in TypeScript. Where the `pos` of one is changed and the copy's is ever named, it is refused, also through a
  helper that copies and in `map()`. A snapshot in a `const` whose `hp` alone is read is accepted; one in a `let` or made by `map()` is not.
- *Rows that are lists or pairs* (`held.ts`), as decided above. A name (`const r = grid[i]`, a parameter, the variable of a loop) is the row's place, and a change through it is right. A row put into another list, a field, or another place of its list, by whatever way
  (a list written out, `push()`, `=`, `filter()`, `concat()`, a function or a method that does one of these) has cells of its own there. `Held` goes through the program in the order it runs, into each call
  anew, notes where a row is put, changed and read, and asks one question of every such place: may one of the two be changed and the other be read after? If so it is refused there.
  A list written out (`{ l: [a] }`) is asked about for the rows in it. A call `Held` has no rule for (`new Set(P)`, `Object.values(o)`, `flat()`, a function given back) counts as putting everything it was handed
  into what it gives, as far as the types allow. A name that got cells of its own from a list known at build (`const q = Q[0]`, `const ys = SRC`) counts as a second place. What a function changes at build
  (`bump(Q[0])`) is left out only where the row was put at build too.
  A copy that is only read, or was asked for (`[...row]`), is accepted. So is one changed where nobody asks for the other after it.
  A field goes by its name, of whatever record: `{ n: 1, at: P[0].at }` counts as sharing with every other `at`, and is refused where any `at` is changed and read after, though the two may be never compared. Its own are only those of
  `const me = { hp: 5, at: [1, 1] }` in a function, without a spread, `this` or a function in it, and only ever named as `me.…`.
  *A name after the rows moved* (`Held.movedOn`): refused where the row may have another in its place, or none: also after `pop()`, and under an `if`. A place written as a number, `P[0]`, is told from
  another, `P[1] = …`. *The list in a record's row*, `c.at` after `fs.shift()`, is refused where the row may have left (`mayTakeOut`); its numbers and texts are kept as before.
  A program that would be gone through past 150,000 places (a function that calls four others, eight deep) is refused if it puts such a row somewhere or names one. The largest in the tests has 11,000.
  `slice()`, `[...grid]`, `toSorted()`, `find()` and `at()` on such rows are refused, as before. A row handed to a function that is one `return` begins where the call says (`same(grid[i])[0]`).
- *`once()` and `finally`.* A `finally` is copied before every way out of its `try`. The copies share what a `once()` remembers (`sameLatches`), and an error thrown in one no longer comes to its own `catch`. A call that may throw uncaught makes the `once()`
  after it each player's own, with the hint.
- *Rounding* (`rounding.ts`). A quotient of whole numbers, or a whole number and a constant of up to four decimals, is rounded without a fixed number in between, which held 1.1 a little too small and nothing above 32,767.
- *Kills.* The byte with the last attacker does not know a shooter who is gone. The game's own counts of kills do (`0x5878A4`), so `on.killed()` goes by the count that rose (`credited` in `units.ts`), and by the last attacker only for a type whose
  counts the map writes itself.
- *Turrets.* A tank or a Goliath is one unit in every loop and pick. Leaving the turret out was built in step 2 and taken back, since `u.give()` then left it to the old owner. The writes and `give()` follow the hull to its turret (`+0x70`) now. `give()` is a
  function of its own for that: 40 of them take 2.05 MB, and 3.65 written out.
- *Memory* (`outline.ts`). What a handler with many waits repeats is written once and called. A program has a bound of 100,000 statements once written out, and a map one of 400,000 triggers, each with a refusal in place of a compiler that ends. (30,000 statements was tried
  first, and refused `probes/unit-pixels.ts`, which has 33,639.)
- *Made texts* go into objectives, leaderboard labels, transmissions, unit names and the centre line, each in a block of 256 bytes.
- *The simulator* has resources, takes units from left to right for a count, counts one that touches a location's edge, and gives fractions as fractions.

| | now | after step 2 | 4.8.0 |
| --- | --- | --- | --- |
| 100 stages with `once()` in a handler with `by`, compiled | 0.9 s | 2.5 s | 0.75 s |
| async `on.killed()` that keeps a unit from one kill to the next, in the game's memory | 4.5 MB | 24.5 MB | 25.0 MB |
| the same, compiled and built | 0.9 s | 21 s | 21 s |
| async `on.killed()` with three waits and `centerLocation()` | 3.6 MB | 30.2 MB | 30.7 MB |
| the smallest map with `on.killed()` | 1.20 MB | 1.11 MB | 1.62 MB |
| a loop that writes `u.cooldown` | 0.04 MB | 0.02 MB | 0.02 MB |

*Checked:* 3,331 scripts against the compiler after step 2: none that it built is refused, 2,181 build where 2,176 did, and their maps are 962 MB together, from 1,005. About 1,260 random programs in
the last mend. For these notes about 200 small scripts went through JavaScript, the simulator and the walked map, most of them on 4.8.0 too, and the probes `game-guns`, `game-attacked`,
`game-made-texts`, `game-shared-steps`, `game-current-player` and `game-once` passed in the lifted 1.16.1 game. Nothing was played in Remastered. After the last 20 findings: 131 tests fail on the
compiler before them and pass now, and about 1,400 random scripts that change rows showed no wrong answer (four faults they found were repaired). In the pass after that, three sets of tests, 45, 32
and 41, each fail on the compiler before it and pass now. 960 random scripts whose helpers change rows by a way round gave no wrong answer but for the empty text (Open). In the pass on what a call is
handed, 84 of the 112 tests of `tests/handed-over.test.ts` fail on the compiler before it, and 1,500 random scripts on that gave no wrong answer but for the empty text. 12,394 scripts were compared
with 4.8.0's compiler once more: of those right there, 4,297 are right, 45 are refused, and none has become wrong. Scripts of each pass went through the lifted 1.16.1 game: 69, 19, 116, 43 and 96, all
right. After the last 17 findings: 2,970 tests in all files but the emitter's, the random scripts', the ledger's and the text search's, 726 scripts of which none that is right on 4.8.0 was wrong or
refused, and one script in the lifted game. The checks of that pass left 20 faults, most of them found with random scripts whose rows are lists or pairs, or have several names.

The last round: of 583 ordinary scripts (shops, boards, waves, inventories) 488 are right and 95 refused, none wrong, where 17 were wrong before; one that was right before the whole round is refused (`nearest_free_slot`). Some 30,000 made scripts
on rows, names and copies were compared with the compiler before the last step, and none that was right or refused had become wrong. About 29 that had been right are refused now, those looked into by luck: a change under an `if` that never holds, or
two rows with the same number. All test files but the emitter's, the random scripts', the ledger's and the text search's passed. The scripts that are accepted now and were not before ran in the lifted 1.16.1 game, in three small scripts.

*Played in Remastered* (2027-01-01, `probes/dx-play.tsx`, filled in at `probes/answers/dx-play.txt`): eight stops, and the 27 verdicts that came up all say works. Tanks and Goliaths given away go on shooting for their new owner, effects reach the
guns, kills of shots that outlive their shooter and the totals of `kill({ by })` are the game's own, made texts are whole with Korean in them in the centre line, transmissions, a leaderboard, a unit's name and the objectives, 60 tasks at once
take no frame longer than 47 ms, ten seconds of `every()` are 241 frames, and a player's newest unit can be given away. Not seen: whether a tank that is given away and then sieges hits for 70 (it sieged; N was pressed before the line came).

*A unit `select()` chose that is gone* (found in that play, as old as `select()`). When it died or was removed the game took it out of what the orders go to and not out of this computer's selection (`0x6284B8`): the panel went on showing it, or
the next unit made in its place, and `local.selected` was that one. The cells `select()` writes are remembered now, a unit's place and its uniqueness byte, and a pass of the first program (`unselected` in `units.ts`) looks at them each
frame on every computer. One that is gone is taken out of the slots that still hold it, the ones after it move up, and the panel is told. What the player has clicked since is left alone. A map with `select()` is 16 to 50 KB larger for it, up to 80
with twelve units at once; of 3,331 scripts the 3,319 without it are the same byte for byte. `probes/game-select.tsx` has the cases, in the lifted 1.16.1 game and the simulator. Played in Remastered the same day (`probes/select-play.tsx`): the panel goes
empty a frame after the unit is gone, a group goes on with the others, and a Medic clicked by hand stays.

*What the player selects after a `select()`* (found in the play of the give map, 2027-01-02, as old as `select()`). Status: built, and played in Remastered 2027-01-02, all five rounds right. After `select(P1, barracks)` and the Barracks' end, a Marine the player clicked was in the
panel and took no right click: what the orders go to (`0x6284E8`) held it for two frames and was empty again. Remastered's own memory code, run from the dump (scm-sim-reader, `remastered/selection-shadow.py` and `selection-panel.py`), says why.
The address of a unit written to a slot of the selection (`0x6284B8 + 4i`) goes into the game. Anything else, 0 too, is kept beside the game and read back from then on, whatever the player selects, until a unit's address is written to that slot.
`select()` writes 0 to the slots after the chosen ones, and the pass above to all that are left empty. So a group dragged after it read as its first unit, and after the chosen unit's end every slot read 0. Each message of the input ends with
a Select of what the slots say, and that one emptied the orders. The message two frames after each click in that play, with no key pressed, is taken to be the mouse's button (from the code and a run in the lifted game; what that play sent was not read): a map that reads any input sends the state of all three buttons, when one goes down and a
frame after it goes up, and the game's own Select goes out as it goes up. The played script does the same in the lifted game: a click with no button pressed keeps the orders, and one with the button held for three frames loses them on the third frame after.

The mend is a pass before the other one (`reselected` in `units.ts`), only in maps with `select()`. The panel has a copy of the selection at `0x597208`, which the game makes itself from what it really has, when the flag at `0x59723C` is set. When
that flag is 0 and a slot reads 0 where the copy has a unit that is there, its address is written to the slot. It is the unit the game has there already, and the write ends the kept 0. Where the click comes so late that the copy is not made yet
when the triggers run, a message of that very frame still puts the orders back without the new units. So a slot given back has the send pass put the selection back once more in the same frame (`SELECT_AGAIN` in `input.ts`). That is 1.16.1's order of things, where the copy is made as the screen is drawn. Remastered makes it
in the click itself (`img+0x3d8e20`, run from the dump), so there the slot is right in the next frame, before any message, and the second Select changes nothing.

*A chosen unit the player has selected too, dying in a fight.* One that a missile kills has the order Die for a frame before the game takes it out of the selection, by its place in it. `unselected` took it out in that frame, and the game then took another one, or moved a
negative number of bytes. Before `reselected` only a unit in the first slot was found there. The mend of that day left a unit with the game's mark (bit 3 of its sprite's `+0x0E`) to the game and forgot it a frame later.
That mark can not be read in Remastered after all: its own memory code, run from the dump, gives 0 there always. So it held in the lifted 1.16.1 game only. What follows does without the mark.

*What it costs:* in an idle frame 1 trigger with nothing selected, 5 with one unit and 36 with twelve, and one more where the map reads input (2, 8 and 38 conditions and actions, and one more with input), the same for a `select()` of one and of twelve. The map's
scenario is 3 to 53 KB larger over the 13 scripts with `select()` in the probes and the ledger, mostly about 30; `select-play.tsx` is 204 KB as a file, from 201. The 1,086 others of the 1,099 scripts there come out as before, byte for byte where they build.
*Checked:* `scripts/test-game.mts` has the selection's slots as Remastered has them now, over the lifted 1.16.1 game (`keptSelection`; `SHADOW=0` leaves them as 1.16.1 has them), and the panel's copy made after each frame. With it the new tests of
`probes/game-select.tsx` fail on the compiler before the mend, with the orders empty as in the play, and pass now; the player's clicks go through the game's own code there. `tests/local.test.ts` has what the pass does in a built map.

The wait for a dying unit that the player selected too makes the same 13 maps 6 to 39 KB larger again, and costs an idle frame nothing. Its four fights in `probes/game-select.tsx` break the lifted game or lose a unit of the selection without it.

*The player's own units keep their places* (2027-01-02, as old as `select()`; `compiler/backend/selection.ts`, in the place of `unselected` and `reselected`, of which the three notes above are the history). Status: built, run in the lifted 1.16.1 game,
played in Remastered (below). The game marks each unit the player selects and keeps its place in the selection in its sprite. `select()` wrote over the slots and left the marks. When such a unit died, was removed or given away or went into a transport, the game took
out whatever stood at that place: a chosen unit, or, with the place past the end of the shorter selection, a move in memory of a negative length. Three units dragged, a `select()` of a fourth, the end of the third was enough. In the lifted 1.16.1 game that
is an access outside its memory; Remastered's own code for it (`img+0x1c3600`), run from the dump, asked for a move of -16 bytes and faulted.

A map cannot take the marks off in Remastered. So the slots go back to what the marks say. At the end of the frame of a `select()` the chosen units go into the slots and the panel's flag is set; the game draws and makes the panel's copy, its count and its
command card itself, which Remastered takes from no map. At the start of the next frame, ahead of the map's own triggers, the player's units are written back, each at its place. From then on the slots are not the selection: `local.selected`,
`local.selectionCount` and the Selects the map sends go by a list of its own. The player's next click goes through the game's own code with his old units in the slots, and takes every old mark off.
- Whether anything happened is asked of both, the panel's copy and the slots as they were left. The first build asked only the copy: a click on the very unit that was chosen, or the end of one of his own that left just the chosen ones, leaves it as it was. Then the map wrote its own slots over the new marks, and the end of the clicked unit broke the game; or the panel waited for ever for a unit that was gone.
- A click is told from a unit taken out by what is missing. When the slots are as they were left, in the same order, less units that are gone or were stopped this moment by Lockdown, Stasis Field or Maelstrom (the game lets go of those by itself, where the panel has more than one unit), the game took them out, and the chosen ones go back to the panel the same way. Anything else is a click and ends the `select()`.
- When the chosen ones are all gone, nothing is selected, as before, and a dead one leaves the list by its uniqueness byte.
- The chosen units do not go into the slots while one of the player's own has the order Die, is merging or is a step from its transport, or while it changes its type and its place would be empty (a tank that sieges or unsieges, an egg as it begins and hatches, a Drone at its building's place), or while the left mouse button is down: the panel waits, and the orders do not.
- A click in the one frame between is held like a `select()`, with the older units after it in the slots, since theirs are the marks the game has not taken off. Those that have no room there are remembered, the ones with the lowest places, and go into the slots after the next click. The slots never have fewer units than the highest place a mark may have.
- Where more units are chosen than the player had, the rest of them stand after his own in the slots. He may drag his own one and the other chosen ones, and a slot the map wrote 0 to goes on reading 0.
- A second `select()`, before or after the units are back, changes the list only. With nothing selected by hand the chosen units stay in the slots, as before: with empty ones the game would take a spell or a building to place off the mouse.
- Each computer does this for its own player. Only the Select command reaches the others.

*What it costs:* 7 conditions and actions in a frame before the first `select()`. In a small script that only says what is selected, all of it together: an idle frame with one unit chosen has 2,160 with nothing selected by hand, 2,330 with three units and 3,560 with twelve, where it was 1,500; with twelve of both 8,810, from 2,140.
The frame of the `select()` has 7,600 to 15,000 with one unit chosen and 23,700 with twelve of both, from 4,400 to 12,200. In Remastered's time the whole average of 60 frames is 0.07 ms a frame at the most. Of 1,102 scripts the 1,086 without
`select()` build to the same bytes. Of the 16 with it four small ones are 80 to 190 KB larger (`ledger/units/select-one.ts` as a file 56 KB, from 32), and the others 44 KB to 2.2 MB smaller (`select-play.tsx` 1.66 MB from 2.13), since the work is in routines and no longer written out at each `select()`.
*Checked:* in the lifted 1.16.1 game and the simulator, `probes/game-select-hand.tsx` (41 tests: three and twelve selected by hand with the game's own code for a click, then each one removed, killed, killed in a fight, given away or loaded, with keys, clicks and second `select()`s between),
`probes/game-select-triggers.tsx` (19: the map's own triggers doing it in the very next frame) and `probes/game-select-clicks.tsx` (64: clicks on the chosen units, close to a unit's end, with the button down and with more than twelve marked, units stopped, tanks that siege). On the compiler before all this, 35 of the first 39 fail, most by breaking the game, and of the last file
42 of 64 fail on the first build of the mend. Random games of clicks, `select()`s and losses against a model of the selection: 2 of 2,900 failed, one with a click on just the chosen units in the one frame, one where a unit without room died in the frame of a click. The order of writes, and the clicks and removals after it, were run in Remastered's
own code from the dump too, and hold there. `scripts/test-game.mts` makes the panel's copy in the game's own change of the selection now, as Remastered does, and fails where a unit changes its type with an empty slot at its place, which the lifted game lets pass.

*The player's own units, played in Remastered* (2027-01-02, recording 09.12.10): `probes/select-places-play.tsx`, six rounds (`probes/answers/select-places-play.txt`). The game did not end in any, where the compiler before breaks the lifted 1.16.1 game in round 3. The panel kept the Ghost as the
third, the first and the middle Marine went, and all three; it was empty after the clicked Ghost's death; and the right unit walked in rounds 1 to 5. In round 6, with all three Marines gone, the Ghost took no right click until the player had clicked it: the Open list has why. The map's own tests had missed that, since they put the right click's command in the queue themselves.

*Played in Remastered* (2027-01-02, recording 06.01.57): `probes/select-click-play.tsx`, five rounds of a click or a drag, K and a right click, each after a `select()` of another kind; the map says who walks (`probes/answers/select-click-play.txt`). One Marine walked where one was clicked and six of six where six were dragged, and the orders kept them through the button's messages and K's. The live line read the mouse's buttons there, 2 and 8, as they went down. Its tests click with the game's own code, the
mouse's button going down and up. All five rounds are right, and without the mend for what the player selects all five are wrong; with no button pressed, rounds 2 to 4, where K is the message.

A check that the compiler never reads a variable ahead of its declaration was built and taken out again. It caught one script of 14,000, which was refused for something else already, and it refused
loops over units that are right.

What is left is in the Open list (*The ledger* → *Open*).

## Scripts that were silently wrong (2027-01-01)

*Status: merged (#127). Of it, `u.give()`'s counts and supply are played in Remastered (2027-01-02, `probes/give-play.tsx`): right at all four stops, and the supply at the top right as the map says it must be. The rest is not played.* The Open list had a page of scripts that gave a wrong result without a word. Each was mended, or is refused with what to write, or is marked at its line. The rule of the
round before holds: when the compiler cannot be sure, it refuses.

- *Tasks and rows* (`moved.ts`). A record with a name that is handed to a task is followed as the list moves. One handed over by its place, `start(burn(foes[1]))`, is refused where anything that may run beside the task moves that list, and so
  is one that a task names itself and uses after a wait. It is let through where the task is over by then (`await t`, `t.cancel()`, `while (t.running) await nextFrame()`), with nothing that could pass that line by, and where the task only
  reads and changes the record before its first wait and the rows move a frame later. Instances are kept by reference in all of these.
- *`once()` and `rose()` in a task that is started again*, in an async handler, and in a loop over a generator with more than one `yield`, have a mark that says which variable to write (`sayTaskEdges`). Not under a flag that is set where the
  task starts and never set back.
- *Reads on both sides of a change* (`reads.ts`). `show(); heal(T.a, 2); show();` of something made outside is refused, as is a change through a parameter under a test or in a loop.
- *A record given to a field, and the name of one that was* (`given.ts`). It goes through the program in the order it runs, into the functions it calls, and refuses `c` after `const c = t.cur; t.cur = { … }`, and `t.cur = a` where one of the
  two is changed and the other read after. Places are followed through `shift()`, `splice()`, `sort()` and the like. Past 200,000 steps it says nothing. Where a task or an event may touch records of those types, turns of a loop count as one.
- *A list that has records of another* (`startedFromAnother` in `structured.ts`): `[a, b].sort(…)`, `mk(P).get()`, `T.map((u) => ({ cfg: u, level: 0 }))`. Refused where what the two share is changed in one and read in the other. Fields of
  the new rows' own, `level`, are free.
- *`CurrentPlayer`.* Every list is read at the player's own cell, with `[]` and `at()`. `shared(P1)` holds a player. As a number he is 13, and the line is marked. In a `trigger()` such a question is refused. A helper that is handed him may ask
  a list only where it filled the list itself, or where the line has a default of its own (`NAMES[p] ?? "You"`) and no helper fills the list. Beside a `program()` both hold only where the helper does nothing with the answer but make triggers.
- *Loops that freeze* (`leavesInVain` in `check.ts`). A loop that never sleeps, left only by tests that nothing in it can change, is refused. What an action changes is held against a picked unit by owner and type; a write to memory may change
  any. `while (t.running) t.cancel();` asked `t.running` once in the built map and froze it; it is asked each round now.
- *`u.give()`* moves the game's own counts: all and finished of the type, Men, Buildings and Factories, and the supply of each race. 36 kinds of unit agree with the lifted 1.16.1 game's own change of owner. It costs about 80 KB once in a map.
- *Smaller:* a list in an expression is filled where it stands; a `forEach` that writes a list in a loop comes each time; `case undefined` is the missing value and not 0; `Math.floor(n * rate)` with a rate that cannot be held exactly and
  `print("")` are marked; the simulator lists no empty text.

*Checked.* A review by four who did not write it compared about 7,300 random programs, the 3,331 scripts of the corpus and 60 whole maps with 4.9.0, and found no script that had become silently wrong. It found 21 places where a right script
was refused or the advice did not help. Those were mended, and each mend attacked by another reader. With all of it and raw memory together: 3,960 tests
and the ledger's 918 rows pass, the corpus has the same errors and marks as before the mends, and of 6,300 more random programs none that was right or refused had become wrong, but for loops that JavaScript would not end either. Fourteen that
are accepted now looked wrong at first: eight were cut off by the check's frame limit, and six differ only in when a started task begins (*The order of tasks*, Open).

*For the release notes:* a test that expects an empty text in `sim.printed()` needs a change.

*Refused, though right:* `await Promise.all([t, u])` is not taken as the end of two tasks; `t.cancel()` inside a function; a record handed on to an async helper that uses it before its own wait; `const c = t.cur; if (k > 5) t.cur = { … };`
where the test never holds; a function kept in a list before the change and called after it; a register by player (`done[p]`) that a program reads too, or that is a field or an argument, asked with `CurrentPlayer`; the same where some of its
cells are filled at the top; a player put into an instance by a method (`t.setOwner(CurrentPlayer)`) or by way of a `const`, compared in a `trigger()`; `START.at(k)` of a constant list; `(k > 0 ? A : B)[CurrentPlayer]`; `T[memory.u8[a]][1]` of a list of lists, without a name for the place first.

*Freezes still, and JavaScript's loop would not end either:* a loop that kills units until it finds one that is dead already.

## Every spell from a script (2027-01-02)

*Status: built, run in the lifted 1.16.1 game, and played in Remastered 2027-01-02, all six stops right.* `u.cast(tech, target)`, `u.cast(tech, x, y)` and `u.cast(tech, location)`: the 25 technologies that are cast at something, by any unit that has a cast animation.

- *What it writes* (`castAt` in `backend/units.ts`, the table in `orders.ts`): the spell's order with its state at 0, the place (`+0x58`) and the target (`+0x5C`, 0 for a place), as a player's command leaves them. Research is asked nowhere in the order, so nothing
  need be researched; range and what the spell takes are asked in it, and stay the game's. A point is brought inside the map. Scanner Sweep takes no unit, so its place is written; Spider Mines hang at a unit, so a unit is an error.
- *Who casts.* The game pays as the state becomes 2 and then waits for the caster's animation to fire the spell. 29 types have such an animation, and each of them finishes each spell. Any other type pays and hangs, with data of other kinds read as its
  picture, so no other type is ever given the order. Scanner Sweep, Spider Mines, Infestation and Healing have no such wait and have casters of their own.
- *Every frame.* An order written again after it is paid and before it fires loses the energy. So a caster is left where its order is one of these with state 2 and its animation at it (`+0x20`, 8) or done (`+0x4F`, 2), or is Recall from state 1.
  In state 2 with neither, a Stasis Field, a Maelstrom or a Lockdown has cut the animation short. Such a caster stands there for good, and a new cast frees it. Laying a mine and infesting never get past their start if begun anew each frame, so
  a caster already at this very cast (the same order and the same aim, state not 2) is left too.
- *The energy* is asked before the order is given (`+0xA2` against the technology's cell, `0x656380`, which a map may change). The game asks it too, but by then the order the unit had is gone: a Battlecruiser with 20 energy, asked for a Yamato Gun every
  frame, did 0 damage in 200 frames where it does 168 left alone, and a Templar sent off did not walk. At a target the spell does not take the same happens still, and is told (README, hover): what each spell takes is a table of its own, which the game keeps in code.
- *A far target nobody of its player sees.* Defensive Matrix, Hallucination, Mind Control and Feedback have no walking of their own there and end at once, unpaid. They walk if the caster is moving already, so its way (`+0x10`, `+0x18`) and the start of it (`+0x20`:
  1 set, 4 cleared) are written too where the target is more than 300 pixels off either way. Not for a caster with a Lockdown, a Stasis Field or a Maelstrom on it (`+0x117`, `+0x119`, `+0x124`): it set out in its Stasis Field, 938 pixels in 200 frames. It has the order alone.
- *An Arbiter as it is made* (order 130, status `0x1000`: no order may interrupt) kept the cast, and took no order after it. The bit is cleared with the cast. So it is for a Medic in the frame after her heal (order 179, `HELD_ORDERS`), where one cast was lost without a word.
  Any other order with that bit is left alone.
- *Left alone besides:* a caster burrowed or loaded, which hangs; a target dying or loaded; Consume, Feedback and the Yamato Gun at the caster itself; a Vulture with no mines, whose count would go round to 255.
- *The simulator* writes the same order under the same questions and casts nothing. It does not know a Vulture's mines, nor the energy of a unit nobody gave any: it takes the one to be there and the other to be enough, and says so at the line. A test run in the game does.
- *What looks through a program* goes by one list of a verb's operands now (`mapVerb` in `ir.ts`). Found with it: the `by` of `u.kill()` and `u.damage()` was passed over by the number types, so one with a fraction gave the kill to another player. It is an error now. And found in review: `who.damage(await f())`, `who.hp = await f()` and `who.cast(tech, x, await f())` read `who`, and `x`, after the wait,
  so another task's change of it went to another unit in the map (not in the simulator). `inOrder` keeps what comes before a call that is left standing (`apart`).
- *The middle of a location* is worked out in a routine of its own, from the location's number: 20 casts at 20 locations add 200 KB to a map, 20 at a unit 182 KB, one 51 KB (1,130 KB for the 20 when each read the four sides in place).

*Checked.* `probes/game-cast.ts`, 80 tests in the lifted game, all pass: each spell at a unit, and at a point and a location where it takes one, by what it does and by what it costs; two storms and no more out of 200 energy, asked for every frame; three mines and no fourth; the far
targets; a point 9,000 pixels outside the map; a burrowed and a loaded caster, a loaded and a dead target; an Arbiter in the frame it is made; a Queen caught by a Maelstrom as she casts; a Medic asked as her heal ends; a Science Vessel in a Stasis Field; a Templar without the energy. Payload and simulator are held against each other in `tests/emitter.test.ts`. A cast takes 250 to 450 records in the
frame it is asked for (0.005 to 0.007 ms in Remastered's time).

**Open:**
- *Played in Remastered* (2027-01-02, recording 06.34.44): `probes/cast-play.tsx`, its sheet `probes/answers/cast-play.txt`. All 25 technologies but Restoration's effect, which is seen only as paid: the 16 of 2026-12-28 again, now by
  `cast()`, and the Yamato Gun, Consume, Parasite, Optical Flare, Infestation, Healing, Spider Mines and Scanner Sweep for the first time; four spells by units that do not have them; two far targets out of sight; a cast asked for every frame; the
  Arbiter as it is made and the Medic as her heal ends, so the status bit (`+0xDC`, `0x1000`) is cleared there (Remastered's own memory code, run from the dump, says so too); four units that cast nothing. The pictures stay whole.
  *Not played:* a caster freed after its cast was cut short, and a caster held by Stasis Field or Lockdown that is given a far target.
- *What is no spell at something* has no word of its own yet: Siege Mode, Burrowing and the cloaks (the game sets a bit beside the order, and the way back is refused to a player who has not researched them), Lurker Aspect, the two merges, a nuclear strike. Stim Packs are written out.
- *A Vulture's mines* (`+0xC0`) cannot be read or given in a program but by `memory`.
- *A target the spell does not take* ends the cast unpaid, and with it the order the caster had: `ghost.cast(techs.Lockdown, marine)` every frame, and the Ghost shoots less (95 points in 300 frames for 127). To leave it alone as one without the energy is, the routine
  would ask what each spell takes (mechanical, organic, a building, invincible, in stasis, whose it is), which the game has in code and no table.
- *A caster held fast, at a target far out of sight:* the four spells with no walking of their own are dropped unpaid once it is free, as it did not set out. Cast every frame, the next one sends it.
- *A mine where something stands:* the Vulture is in PlaceMine beside it for good (600 frames beside a Marine, no mine), as is one asked for a second mine at the point of the first; `u.stop()` ends it. Free ground could be looked for, and is not.
- *`u.cooldown` holds 16 of the 25.* Defensive Matrix, Hallucination, Mind Control, Feedback, Recall, Scanner Sweep, Infestation, Healing and Spider Mines never ask it (`+0x57`). Asked every frame with 200 energy, Defensive Matrix is paid twice in two frames and Feedback four times in four.
- *A computer player's caster* refuses Stasis Field and Plague at a bare place, unpaid (run: a Defiler and an Arbiter made by Create Unit, no AI script in the map); at a unit it casts. Its AI pointer (`+0x134`) is there without a script too, and a map may not read it.
- *The energy a unit begins with* is not known to the simulator, and `u.energy` reads 0 there until somebody gives it some. A cast says so at its line; a program's own `if (u.energy >= 75)` is simply false in Simulate.
- *A target the caster cannot see where it stands* (cloaked, burrowed) is waited for without end, unpaid, as the game does with a player's own cast. `u.stop()` ends it. So is a caster that a Stasis Field holds: the cast begins when it wakes.
- *A caster made by a mod* is not among the 29.

## Work outside this repository

- **scm-sim:** the EUD-permitting module build (A0); the trigger hooks (A1); `run(…)` with
  seating, inputs, a trace and memory reads (A2, A3); UMS with several people on one
  instance (A3).
- **plugin-scm-sim:** contract version 2 for `run`; the `present` and `status()` answers
  saying whether the person's copy of the game allows a run.
- **plugin-eudplib:** the build returns the object address table (A1), if `trigscript.py`
  cannot get it on its own.
- **scm-js:** nothing until the guide pages; `docs/trigscript.md` gains *Run in the game*.

## Open decisions

- ~~Does a headless test run count as play?~~ Decided 2026-10-15 (the user: "headless
  test runs seem fine as long as theres no rendering"): a run in the game for tests,
  traces, desyncs and costs is allowed from any copy that unlocks the editor, provided
  nothing of the game is drawn. A5's "the game beside the code" draws, so it needs the
  person's own copy, as Test Map does.
- **Does `Promise.race` cancel the losers?** JavaScript: no. Proposed: no, as JavaScript,
  plus an explicit `task.cancel()` on what `start(…)` returns (built as `t.cancel()`). *Decided otherwise in B1's
  first part (2026-10-16), and confirmed by the user:* the losers stop, because a branch is
  a fixed pair of cells and a race met again cannot run beside its last run. A loser that
  should go on can be started with `start()` and raced as `await t` (built in B1's second
  part).
- **What a closure may capture.** Proposed above (B3): `const` by value, `let` only when
  the closure does not outlive its frame. The alternative is reference-counted
  environments: closer to JavaScript, more Python, and a new kind of fault.
  *Built (2026-10-17) narrower:* a function that does not outlive its frame (handed down) captures anything; one
  kept as a value captures only the program's own variables and values known when built. Capturing a local by value
  waits for an environment on the heap, owned the way a made text owns its block — `makeCounter()` returning
  `() => count++` over its own `let` needs that, and reference cells besides.
- **How a trigger becomes a line.** The candidate is the object address table (A1). If
  eudplib does not keep objects in one piece, the fallback is a marker action per IR node,
  which costs triggers.
- ~~Where the hook for the EUD bounds check lives.~~ Settled by A0 (2026-10-15): nowhere
  in the build. The two routines are replaced at run time through the module's table of
  routines reached by pointer, only in a run that asks for EUD.
- **The version number.** 4.0.0 for A1 + A2 because *Run in the game* is a new mode, or
  3.13 until the language changes in B1. Proposed: 4.0.0 at A1 + A2.
- ~~Map protection on the own build.~~ Decided 2026-10-23 (the user): none. eudplib scrambles MRGN, shuffles its
  payload and adds a fake ISOM; the own build does nothing of the kind, and will not.
- **Magenta on our backend.** Decided 2026-10-23 (the user): a map with Magenta's triggers in it goes on our backend
  too, not through eudplib. Magenta's build rows (text, maths, unit passes, checks, chat, keys, clicks) are expanded
  today by its euddraft plugins in Python; the slice lays them out as TrigScript programs on the own layout, after
  step 17. Since step 17 (2026-10-25) a map with Magenta's member is not built: the step refuses it with the reason
  (`whyNotBuilt`) and Magenta's own build runs alone, since eudplib's build rewrites the strings section the payload
  sits behind. The slice is next. *How, decided 2026-10-25 (the user): TrigScript is the library.* TrigScript provides a
  build service as eudplib did (`services.provide`, a `contribute` with an `applies` and a `collect`), Magenta requires
  plugin-trigscript and hands it its rows as IR, and both go through the one layout call on save; the Magenta refusal in
  the build step goes with it. Not a third library plugin holding the backend alone: the backend consumes TrigScript's
  IR and passes, and a split would drag the compiler along or put a second interface in front of it.
- **Programs on a mod's data set.** Open (C7 audit, 2026-11-08). With a data set other than the game's own in use (Help
  ▸ Game Data…; Cosmonarchy BW: 3,000 unit types, 1,001 weapons, 100 upgrades, 100 techs, GPTP plugins), 4.3.0 takes
  the script's unit, weapon, upgrade and tech names from the set (`compiler/names.ts`, `dataSetNamesOf`; identifiers by
  `scmjs mod header`'s rule, `compiler/dataSetNames.ts`) and a trigger may name any of the set's types. A program's
  unit walks and event filters take a type past the classes up to the set's count (`ScriptNames.unitTypes`; 65,536
  without a set), asked of the unit's 16-bit type word (`backend/units.ts`, `exactType`). Everything else at memory
  level stays the game's: the own backend's addresses (deaths `0x58a364` as 12 × 228, the unit table, units.dat and
  the rest `stats()` reaches, `TABLE_SIZE` 228/130/61/44), Men / Buildings / Factories in a filter (units.dat's group
  flags, a table of 228: a mod's type past it is read past the table's end), an action's unit type from a value
  (stopped at 228, `emit.ts`), a chat pattern's unit names (below 228), `world.ts`'s `inClass` by id range, and "tests
  in the game" (the engine's page plays
  the `.scx` with the game's own data; `engine.test` carries no data set). 4.3.0 says so: a warning on the first
  program in Problems and in the build's log, and a sentence after a run of the tests in the game. Not decided: a
  mod-aware backend — where a GPTP mod's `.datex` tables and its moved arrays are (per mod, from its plugin? from the
  set's files?), death counts for types past 227 (the game's table has 228 rows), classes
  and actions' unit types from values past 227, the trigger classes 228–232 for a mod whose units sit there, `stats()` past
  130/61/44 (the editor's `api.names.weapons()` / `upgrades()` / `techs()` list only those widths: the audit's
  "list widths" question), and tests in the game with the set (scm-sim's engine page would take the set as Test Map's
  `dataSet` does).

## Facts this plan leans on

- scm-sim, `src/exact/` (2026-10-12 to 14): lifted 1.16.1 with storm.dll; maps, replays,
  several people on one instance; 2,200–4,100 frames a second in Node; snapshots ~45 ms /
  0.6 MB; hooks by address at generation; `callAt` between turns; `triggerView`;
  extended Deaths reads work and writes are refused by 1.16.1's check.
- Remastered's executable is encrypted on disk and decrypted in memory; its EUD emulator was read from a dump of the running game and run under Unicorn (R0, 2026-10-16). Nothing of it ships: only addresses and verdicts, in `data/remastered.json`.
- Magenta's played probes 5–11 (2026-09-14/15): position, tint and image writes end the
  game; tile buffer writes are not drawn; per-unit speed and cloak flags do nothing; key
  hold does not exist; the scratch-box order trick and the damage/heal verb work.
- The strings spike (2026-09-19): objectives, leaderboard label, transmission line and
  unit type name show a made text and are re-read every draw.
- eudplib 0.81 (checked in the wheel 2026-10-15): `EUDFuncPtr`, `EUDTypedFuncPtr`,
  `EUDLoopNewUnit` / `EUDLoopNewCUnit`, `EUDLoopBullet`, `EUDLoopSprite`,
  `QueueGameCommand` and its select / right-click forms.
- TrigScript 3.12 (2026-10-16): the simulator keeps the game's trigger schedule;
  programs first run on frame 2; eudTurbo writes 0x6509A0 := 0 after the pass.
