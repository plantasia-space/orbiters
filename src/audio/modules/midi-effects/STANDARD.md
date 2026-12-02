# MIDI effects and generators standard

What every generator (kind `generator`) and MIDI effect (kind `midi`) follows on top of the
[Module Design Standard](../MODULE_DESIGN_STANDARD.md) (MDS): how notes travel, what a note module
may make of them, and how it stays the same on every peer of a room. The MDS's manifest, parameters,
axes, versioning, presets, validation and checklist apply unchanged. What the `notes` instrument at
the end of the chain must have is the [instruments standard](../instruments/STANDARD.md)'s.

---

## 1. The note pipeline

Notes are processed at audio rate, never as main-thread data. A note becomes signals in the engine,
and every generator, MIDI effect and notes instrument is FAUST working on them, so the sample clock
times every note. The main thread only delivers live input, stamped with the time it should sound.

**Lanes** (`engines/faust/lib/ps_notes.lib`). One note travels as one lane of three signals, FAUST's
raw names: `gate` (1 while held), `key` (the MIDI note number) and `vel` (0 … 127). n lanes are 3n
signals, lane by lane. **Between the note modules a lane has a fourth signal, `beat`**: the beat the
note started on, in ticks of 1/24 beat, wrapped like the transport (a generator's step, or the beat its
player stamped it with). A generator sets it for the notes it makes (`nt.stepTick`); every other module
passes it with its note, or keeps the beat of the note a copy came from (a chord's notes, an echo's
repeats). It holds between notes, as `key` does.

- **`entry(n)`** is where notes come in: n lanes of controls that the worklet's note layer writes on
  their own samples (`engines/faust/noteVoicesProcessor.ts`). A composed voice has one, at its head;
  in front of note modules it is **`chainEntry(n)`**, the same with each lane's `beat`, and
  **`toPlay(n)`** drops the beats before the instrument, which always takes three signals a lane.
- **A generator or MIDI effect** defines **`notes(n)`**: n four-signal lanes in, n × k out, k its manifest's
  `lanesOut` (absent = 1). The first n lanes out are the notes that came in, as it changed them;
  lanes it adds follow (copy c of lane i at c · n + i). A key moves only on a rising gate, so a turn
  of a knob never bends a note that is sounding, and a release keeps its pitch.
- **A notes instrument** defines **`play(n)`**: n lanes in, stereo out, one note voice per lane, and
  `process = nt.entry(N) : play(N)` standalone. A note voice's level never depends on n: fixed
  headroom per voice, so polyphony or a chord effect never makes a lone note quieter. The audio effects after it run once per dimension,
  not once per note.
- **The composer** (`voiceProgram.ts` in the shared package's `./faust`) writes a head rack as
  `nt.chainEntry(polyphony) : [each note module in its bypass] : nt.toPlay(lanes) : play(lanes)`: the lane count is fixed at
  compile time and flows through the chain, so the instrument has as many note voices as lanes reach
  it. `notes(n)` is told only n: a module whose `lanesOut` follows a parameter also gets `LANES_OUT`,
  its lanes out per lane in, from the composer (`library("noteEcho.dsp")[SLOT = 0; LANES_OUT = 4;]`). A test MIDI effect (`midi-effects/noteTestTranspose/`), a test generator
  (`midi-effects/noteTestArp/`) and a test instrument (`instruments/noteTest/`) prove the path;
  none is in a picker, and a development build offers them behind `?noteModules=1`
  (`devNoteModules.ts`).
- **The engine** runs a head rack as one notes unit (`engines/faust/noteHeads.ts`): the instrument
  alone on its committed artifact; with note modules before it, composed and compiled in the browser
  (`noteHead.ts`), kept by shape. The note router plays it.
- **One exception: a generator whose pattern is too large for parameters plays from the note layer**
  (`render: 'player'`, the Drum Sequencer: 32 beats × 32 voices × 128 steps). It has no `.dsp` and no
  place in the composed program; its player (`engines/faust/drumPlayer.ts`, beside the piano roll's
  `clipPlayer.ts`) maps each block's beats to steps and strikes the hits that land in it, each on its
  own frame, as notes entering at the head, so every MIDI effect after it still applies. What strikes
  is a function of the beat, the pattern (the slot's `pattern`, sent when it changes), the parameters
  and the room's seed; only its mutes latch, on the Orbiter's launch grid. Cost, per block, not per
  sample: its densest beat (32 voices on every step, ratchet ×4, both strips on) is 0.24 … 0.49 % of
  an M1 Max core; zero when stopped, bypassed or absent. With one in front, an instrument keeps its
  committed artifact.

## 2. The lane budget

**The lane budget.** The instrument's `polyphony` is how many notes enter its chain; each generator or
MIDI effect multiplies them by its `lanesOut`. The lanes reaching the instrument are its note voices,
**16 at most**: a 4-note chord effect on polyphony 4 uses all 16. The rack validator refuses more
(`LANE_BUDGET`), and the Studio's picker shows the module greyed, saying why. A head rack holds at
most one generator and eleven MIDI effects.

- **Program constants** reach a note module too (`SlotNotes.constants`, from its `program` parameters):
  the composer passes them with `SLOT` (`library("axisNotes.dsp")[SLOT = 0; RANDOM = 1;]`), and they are
  part of the head's cache and release keys. An optional section switched this way costs nothing while
  off (MDS §6.1). The committed artifact is built with the section in, so every control binds.
- **`lanesOut`** is a number, or `{ param, add }`: a structural int parameter of the module plus a
  constant (a chord's size; an echo's repeats + 1). A module that adds no notes leaves it out.

**Lane fitting: the Studio adapts the instrument instead of refusing the module.** Adding a module
that adds notes, or raising its `lanesOut` parameter (Chord's Notes, Note Echo's Repeats), when the
head would pass the budget lowers the instrument's `polyphony` to the most that fits, ⌊16 ÷ (the
chain's multiplier × the instrument's unison copies)⌋, in the same edit (`fitVoices`, `audio/modules/laneBudget.ts`): one rack change,
so one validation, one recompile, one undo step and one room update. The module's screen says so
(`context.lanes.was`: "Voices 8 → 5"). So a lanes-out knob is limited only by what one voice leaves
(`fittedLaneShares`).

- **Lowering** the parameter, or removing the module, leaves Voices where they are.
- **Unison copies count** (a Wavetable Synth's Unison): each note voice runs that many, so the budget
  is lanes × copies (`budgetLanes`), the one count the Studio's rules, fitting and the validator use.
- **The instrument's own `polyphony`** (or Unison) typed past the budget is still refused: fitting
  moves Voices down, never a chord or an echo.
- **A module preset loaded into one slot is an edit**, so it is fitted the same way, whichever module
  it is for: an instrument preset that brings back more Voices, or a chord or echo preset that adds
  notes. The screen says "Voices 6 → 5" and the assistant is told (`loadedRack` returns the fit).
  When not even one voice fits, the load is refused.
- **A rack that arrives whole** (an import, a body or Orbiter preset) and is over the budget is
  refused by the validator, never repaired: fitting is the Studio's edit, not a load-time fix.
- The module embed's instrument is fixed, so there a lanes-out knob keeps the limit its voices leave
  (`laneShares`).

## 3. Patterns

**A note module stores its pattern as parameters.** A fixed-size pattern (Melodic Steps' steps, a drum
grid, an echo's mutes per repeat) is parameters flagged **`pattern: true`**, on a generator or a MIDI
effect alike: live, so an edit plays at once with no recompile, but never axis-mapped or toggled, so
the pickers stay clean. Presets carry them like any parameter. A pattern parameter suggests no
mapping. Its group says where it is edited: on the instrument surface (`surface`), or by taps on the
module's own screen (`onScreen`: Note Echo's mutes on its picture); neither shows on the panel.

## 4. Seeded randomness

**Randomness is seeded,** never `no.noise` (its sequence depends on when an instance started).
`nt.draw(SLOT, step)` returns [0, 1) from **(room, slot, step)** in integer arithmetic: `room` is a
hidden control (`ps_notes:room`), 0 alone, a number from the room's id in a room (the engine writes it), `SLOT` the module's place in the rack, which the composer
passes, and `step` the step it is on (from `ps_time.lib`). Every peer draws the same numbers.

**A draw per note** (Random, Velocity's Random) is `nt.noteDraw(SLOT, beat, key)`: from the beat the
note started on (the lane's fourth signal) and its key. So a note draws the same on every peer
whenever and in whatever order it reached it, and nothing has to be carried into a room. A key struck
again on the tick it was last struck on (the transport stopped, a trill) is stamped a tick on by the
router that stamps it (`noteRouter.ts`, `nextKeyTick` in `noteVoices.ts`), per destination, so the room
hears that stamp and it still draws afresh; the note layer does the same for its own players' rolls
and ratchets (`beatOf`), which are alike on every peer. Struck again means within one tick of
real time of that key's last strike (any time while the transport stands); a loop's next pass plays a
note as before. Note Echo's repeat c starts on its note's beat moved c · (2^20 + 1) ticks, never a whole number
of beats, so each repeat draws apart. A head program built before notes carried beats is refused by
the runtime version (`HEAD_RUNTIME_VERSION` 3) and built in the page instead.

## 5. The engine's tagged controls

The one state a note module may keep, a running count (Random's Alternate walk: the notes it has
seen), is the engine's too: `nt.carry(i)` puts it out as a hidden bargraph and takes a hidden offset in, both tagged
`ps_notes:carry`. The notes unit reports the counts, a deck's join snapshot carries them (by
dimension and slot), a joiner sets them before its first note, and a head rebuilt for a new shape
reads on from the old program's. A count already moving is the room's: a later snapshot never
overwrites it. A count is the last resort: a peer that missed a note stays one behind until a reload,
so anything that can be a function of the note's beat is (§4). The walk is shared code in
`ps_notes.lib`: `nt.walked(n)` adds the carried count after the lanes, `nt.walkedPlace` how many
notes came before a lane's.


**The engine's own controls are tagged.** The lanes of the entry (`ps_notes:lane`), the room's seed
(`ps_notes:room`), the tonality (`ps_notes:tonality`, §9), pitch bend (`ps_notes:bend`), the mod
wheel (`ps_notes:mod`), the panic count (`ps_notes:panic`, below) and the
transport (`ps_time:*`) are written by the engine, never bound to a parameter; the validator knows them by the tag. `polyphony` and a
`lanesOut` parameter shape the compiled program, so they have no control either.

**The panic count.** A panic (every all-off: the keys' panic, an instrument's bypass) only drops the
entry's gates, so it can't reach a note a module holds past its key-up. `nt.panic` is a hidden count
the worklet's note layer raises on the sample of every all-off (`noteVoicesProcessor.ts`); a module that
holds notes (Note Length's lengthened and latched notes) releases them on `nt.panicked`, the sample it
changes. A rebuilt program starts silent and needs none.

**A module plays only while the transport runs.** A generator's steps and an effect's own notes
(repeats, arpeggios) are gated on `tm.running`: a stopped head with no note held then has nothing of
its own to make, and the note layer stops running it (instruments standard §3.4.1). Notes played into a
stopped head (keys, bodies) still pass through. A module that must make notes while stopped can't come
from the DSP: it sends them from the main thread, as notes or a clip, and each message wakes the head.

## 6. Every module sees the notes that reach it

**Every module sees the notes that reach it**, display only, as in a DAW: MIDI in, the keys and the
piano roll's clip enter the head, and each generator or MIDI effect hands on what it makes. The
composer puts a tap (`ps_notes:tap`, a hidden bargraph per lane) after every generator and MIDI effect;
the worklet's note layer reads them after each block and posts what changed (`ps-taps`), and the notes
unit keeps the notes at each place (`hopNotes`). The entry has no tap: the main thread knows what it
sends in (`recentNotes`, the clip's notes reported back). So the dock's meter after a note module
shows its real output (an arpeggio too), a MIDI effect's screen reads the notes from the tap before
it in `context.notesIn` (each note's key, velocity and seconds since it began; with the definition's
`notesReleased`, held notes and those let go in the last 4 s too, each with `rel`, seconds since its
key-up) / `history` / `tonality`
/ `tempo`, and, with `readsNotesOut` on its definition, the notes it lets out from the tap after it in
`context.notesOut` (a module that decides on its own, as Random's draws, shows what it did by comparing
the two; only those pay for the second read), and an instrument's screen follows what reaches the
instrument. Without a tap (a head not built yet), the Studio runs the head's notes through each MIDI
effect's `routeNote`, the main-thread mirror of its .dsp (a test holds the two equal on every key):
a note in (`{ key, vel }`), the note it plays as out, or null when dropped. A mirror never schedules
notes: an echo's repeats exist only in time, and the tap after it shows them.
The taps cost 0–5 % of a head (measured, `ps-orbiters-faust-performance`). A screen that draws a
picture sets the definition's `picture`.

**Naming the notes a module makes.** A generator's voices, and every screen that names a key, read
it from the instrument the key reaches (instruments standard §4, `keyNamer`), never from a list of
their own: a drum pad reads "Snare" before a kit that names it and "D1" before a synth.

## 7. Rooms

**Rooms: a generator is a function of the step and the held set.** In a room only live input travels
(`src/room/roomNotes.ts`): each note stamped with the beat on the voice's grid, grant-checked, played at
once on every peer. What a generator or MIDI effect makes of it is made on every peer, never sent. So:

- What a step plays depends only on the step (`ps_time.lib`) and the lanes' gates and keys at that
  moment: never on when a gate rose, or on the order notes arrived. A running counter only as carried
  state (§5), counted in an order every peer sees alike (Random's walk: one player's notes reach every
  peer in the order played), and only where nothing else will do. Then a peer
  that hears a note late matches from its first step after the note arrives, and a late joiner (struck
  with the held notes from the deck's snapshot) from its next step. The test arpeggiator
  (`midi-effects/noteTestArp/`) is the model; `tests/audio/notes/notesInRooms.test.ts` the proof.
- Order by pitch, or by lane, is safe. Which lane carries a note is the note layer's choice and may
  differ between peers; what sounds may not.
- **A note's beat converges** (the lane's fourth signal, §1): a live note travels with the beat its
  player stamped it with (the note-on's `beat`; the router stamps every note it plays, and the room
  sends that same stamp), a clip's or a Drum Sequencer's note with the beat it was struck for, a
  generator's with its step. So anything numbered by it is the same on every peer. Time *from* a
  note's start still follows each peer's own note: a module timed that way **may** be offered in a
  room when it does (Note Echo: a late peer hears the dry note and its repeats late by the same
  amount, never drifting against each other).
- Random draws come from `nt.draw` (room, slot, step) or `nt.noteDraw` (room, slot, the note's beat,
  its entry), never from anything local.
- **Edits travel as the cause** (`src/room/roomSlots.ts`): a player's edit of a module while playing
  is one message per rack slot (`/voice/<id>/slot/<dimension>/<slotId>`, `{ values?, pattern?, beats?,
  assets?, bypass? }`), a clip one per dimension. Every receiver fits it through the module's model
  (manifest ranges, the pattern normalizers) before it reaches the audio. What the edit sets in motion
  is made on every peer: a pattern switch names its pattern and beat (`patternNext`, `patternAt`) and
  each peer's launcher makes it on that beat; a Drum Sequencer's beat switch, mute and strips carry
  their step (`beatAt`, `muteAt`, `fx1At`), and in a room a mute always does, since a plain tap would
  latch on each peer's own next boundary. A module that waits for a boundary of its own must write
  where it lands, never leave it to each peer.
- **A late joiner** loads the saved Orbiter and is handed only what the room changed (the deck's
  snapshot, `edits`); a Drum Sequencer's beats travel as the hits that changed.
- **Expression** (bend, mod wheel, pressure) travels like an axis, thinned to 30 a second.
- **A module's own expression** (a definition's `expression`, Axis Notes' mod wheel, pressure and
  Slide) is worked on every peer from the slot's values, written to its dimension's note port by the
  note heads on every value change, and never travels itself. Last move wins against a keyboard wheel.

## 8. Bypass

**Bypass happens in the note domain.** A generator's or MIDI effect's bypass (the `bypass` switch the
composer puts in its slot) acts from the next note on: each lane latches it when a note begins on it,
coming in or made by the module (a generator's step), so a note already sounding ends as it began. Bypassed, the notes that came in pass unchanged
and the lanes the module added are released. Bypassing the instrument is the usual audio fade, and
releases every note.

---

## 9. Following the Orbiter's tonality

Each Orbiter plays in one tonality, a root and a scale (`src/sync/tonality.ts`, and the "Tonality"
section of the sync design standard). A module that plays in a key (Pitch by degrees, Random, Arpeggiator,
Scale, Melodic Steps) takes it through one standard parameter, so every such module behaves the same:

- **`followTonality`**, labelled **"Follow the Orbiter's tonality"**: a switch, **on by default**.
  - **On:** the module plays in the tonality its player plays in right now (`Deck.tonality`). That
    is the Orbiter's own, with what its key and scale sync take from the session. The module's own root and scale are
    hidden.
  - **Off:** the module plays in its own `root` (0 = C … 11 = B) and `scale` (the ids in
    `SCALES`, or none). A module that has no use of its own for them may leave them out and not
    offer the switch.
- **The tonality reaches the unit as data, never as a mapping.** The notes unit writes it into two
  hidden controls tagged `ps_notes:tonality` (`nt.tonalityRoot`, 0 … 11, and `nt.tonalityMask`, the
  scale as 12 bits of semitones above the root, no scale = 4095), when the head starts and whenever
  `Deck.tonality` changes. A note already sounding keeps its key; the next one plays in the new
  tonality. The scales by index live in the generated `ps_scales.lib` (from `SCALES`). No axis drives it, and
  it is not a preset value: a preset stores the switch, not the tonality.
- **No scale means only the key.** Degrees then fall on the chromatic scale above the root.
- **Keys highlights the notes of the same tonality** (its `scale` prop takes `tonalityIntervals`).

## 10. In the Visual step: Panel 2D only

Generators and MIDI effects get a device module in the Visual step with its Panel 2D half only: their
screen (or mapping line) shows in play while an axis moves them, as for any module. They make no
sound, so they offer no Scene 3D: they always declare `scene: null` (the validator refuses a scene on
them).
