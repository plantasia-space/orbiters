# Instruments standard

What every instrument (kind `instrument`) follows on top of the
[Module Design Standard](../MODULE_DESIGN_STANDARD.md) (MDS): where instruments sit, the two ways
one is rendered, what a `notes` instrument must have, and how it names its keys. The MDS's manifest, parameters, axes,
versioning, presets, validation and checklist apply unchanged; this file only adds what is true of
instruments alone. The note lanes that feed a `notes` instrument are the
[MIDI effects standard](../midi-effects/STANDARD.md)'s.

---

## 1. Head instruments: the World generates

The World's first routing stage is its **head stage**. Each enabled dimension in it is a generator
and holds exactly one instrument. A World dimension in a later stage receives sound and is
effects-only, and so is every Moon and Star dimension. So an Orbiter has one to three instruments,
always in the World:

```text
the transport ─┬─→ [notes] → instrument I   → dimension I effects   ─┐
               ├─→ [notes] → instrument II  → dimension II effects  ─┼─→ next stage → Moon, Star
               └─→ [notes] → instrument III → dimension III effects ─┘

[notes] = [generator] → MIDI effects, before a `notes` instrument only (MIDI effects standard §1)
```

- **One transport per voice, one unit per head dimension.** Each unit's output enters only its own
  dimension. No single source is fanned into every head dimension.
- **Stored explicitly.** Every valid rack names its instruments. Runtime code never reads a missing
  instrument as an audio player; racks from before instruments existed are upgraded once when they
  are read (the rack format's migration) and saved with explicit audio player slots from then on.
- **One policy per voice.** What the instruments' stored values require is combined, the voice
  resolves its playback policy once, and every track-playing unit gets the same one. Locks are then
  read from each running unit, per slot and parameter.
- **Tempo proposals: the last write wins.** With warp on, an audio player's speed proposes the
  voice's tempo through the transport, exactly as separate voices already move a shared tempo: move
  one and every synced player follows it; move another and the first follows. Only writes that
  arrive together need a rule, and there the earlier dimension (I, then II, then III) wins.
  Restoring a rack, adding a slot, subscribing an axis or replaying a stored value never proposes a
  tempo.
- **The rate of an audio player:**

  ```text
  following the transport:  rate = follow ratio × residual × (1 + drift trim)
  not following:            rate = |speed| × (1 + drift trim)
  ```

  While following, the unit's speed has already moved the tempo, so only the part the tempo's range
  refused (the residual) is applied locally. Direction is carried apart, and reverse turns drift
  correction off for that unit.
- **Rooms.** Every audible live write goes through the voice's normal path: in a room it is accepted
  and shared by the room, or refused. A host unit never applies a local-only write that competes.

---

## 2. Host-rendered instruments

### 2.1 When an instrument may be host-rendered

**Host-rendered instruments.** Some instruments are JavaScript at heart: the audio player streams,
decodes and time-stretches with its own WebAssembly engine. Such a module ships `host.ts` in place of
a `.dsp`, and only when all of this holds:
- its manifest says `domain: 'sound'`, `kind: 'instrument'` and `render: 'host'`;
- it has no `.dsp`, no manifest `dsp` binding and no compiled FAUST artifact;
- `host.ts` exports the typed factory of MDS §9, and every value an author controls is a manifest
  parameter;
- its factory receives only the narrow audio, transport, source and sink ports of MDS §9, never the
  audio engine, the room client, a store or an untyped context;
- it reports what stored values require before the playback policy is chosen, and its locks from
  the backend that actually started;
- it owns and disposes every node, subscription and backend it creates.

A host renderer is never an insert between FAUST modules: MIDI effects come before an instrument and
audio effects after its output (§1).

### 2.2 The host renderer (`render: 'host'`)

- A host unit is an instrument: no audio in, stereo out. Its `output` connects only to the input of
  its own head dimension (§1).
- **It smooths its own live parameters.** Every audible live write that would click is smoothed in
  the unit, the same way in the edit and the play runtime.
- **It shares what can be shared.** A voice-scoped source service shares the immutable parts of a
  track: the download, the decode, the decoded buffer and its analysis. Everything that moves is the
  unit's own: its renderer, position, rate, pitch processing and parameter state. A live stream
  renderer (a media element) is never shared between units, since each unit plays at its own speed.
- **It follows the transport, it doesn't own it.** Play, stop, seek, the loop, warp, the launch grid
  and the tempo belong to the voice's transport. The unit hears them through its transport port.
- **It doesn't choose its playback policy.** The voice resolves streamed or buffered once and hands
  the result to every unit that plays the track, so a voice never mixes the two.
- **One rate writer per unit.** The unit writes its playback rate in one place; direction is kept
  apart from the rate's size, and reverse playback applies no drift correction.
- **`dispose()` is final:** afterwards the unit holds no node, subscription, decoded-asset lease or
  worklet registration. A worklet it owns ends (its processor returns `false`), with its callbacks
  cleared first: MDS §9.1.

---

## 3. Notes instruments

A `notes` instrument plays the lanes that reach it (MIDI effects standard §1): `play(n)`, one note
voice per lane.

### 3.1 FAUST's names, never its bindings

**FAUST's names, never its bindings.**

- A note voice takes `freq` (Hz), `gain` (0 … 1 from velocity) and `gate`; `key` and `vel` replace
  `freq` and `gain` when the instrument does its own tuning or velocity curve. FAUST's libraries
  (`en.adsr` …) then fit directly.
- Pitch bend is smoothed with `si.polySmooth`, not `si.smoo`, so a reused note voice never sweeps.
- **No `[midi:…]` metadata in a module's `.dsp`,** and no FAUST `nvoices`. MIDI bound straight into
  the DSP would bypass `MIDIController`, the mappings, the axes and the room. Notes arrive through our
  note port; polyphony is ours, in the DSP.

### 3.2 The notes kit

**Every notes instrument has** (the validator refuses one without any of them, `NOTES_KIT`):

- **an amplitude envelope:** `attack`, `decay`, `sustain`, `release`, plus **`velocity`** (how much
  velocity moves level, a float 0 … 100 %). Live and axis-mappable like any parameter; a change
  reaches notes already sounding. More envelopes (filter, pitch) are the instrument's SPEC's. Every
  envelope also has its three curves (`attackCurve`, `decayCurve`, `releaseCurve`; MDS §3), played
  by `syn.adsr` (`ps_synth.lib`).
  Velocity is `nt.velocity(amount, vel)` (`ps_notes.lib`), one curve for every instrument: level =
  (vel / 127)² at 100 %, every note full at 0 %, and vel 0 silent at any amount (a steal fades that
  way).
- **`polyphony`:** an int, **1 … 16, default 8**, `structural` (it rebuilds the voice, never
  axis-mappable).
- **`mono` and `legato`:** live Off / On enums, the note layer's (`noteVoices.ts`), so they have
  **no .dsp control**: the unit hands them to the allocator. Mono plays one note on lane 0 with
  last-note priority: a new note retargets the lane (no steal, no fade) and its off returns to the
  newest note still held. Legato keeps the gate up across a retarget, so the envelope runs on;
  without it the gate drops for one frame and the note strikes again. A legato note keeps the level
  it joined. Either switch acts from the next note on; turning Mono off silences the notes held under
  the sounding one until a rebuild, which strikes every key still down.
- **`glide`:** a live float from 0 (off), in ms: `nt.glide(time, gate, key)` slides the key to a new
  value (≈ 95 % in that time) only while the gate stays up, so it glides between legato notes and
  never on a strike. A key that may sit between whole notes goes to **`nt.hzf`** (two table cells,
  joined), never `nt.hz`.
- **A note voice stays busy until its release ends,** not until its note-off.

### 3.3 The modulation matrix and modulators

**What the player sends** reaches an instrument through three controls, the engine's, never
parameters: `bend` tagged `ps_notes:bend` (semitones over the engine's ±2: a matrix reads it `/ 2`,
as −1 … 1), `mod` tagged `ps_notes:mod` (the mod wheel, 0 … 1) and `pressure` tagged
`ps_notes:pressure` (channel pressure, 0 … 1; key pressure is not carried).

**The modulation matrix** (Bruna, 2026-10-11; it replaces the per-destination wheel knobs, whose
"LFO" one read backwards). An instrument with a matrix has no Mod wheel section, no LFO amount per
destination, and no velocity or key amount outside it, but the kit's `velocity` and an envelope's
amount to its own target (`envAmount`, `f1Env`). The kit instruments (§3.8) have no matrix and keep
their built-in bend. `instruments/matrix.ts` builds the group; the pilot is the Subtractive synth.

- **Two tabs in one folding Matrix group:** Modulation (the instrument's own envelopes and LFOs
  across; left out by an instrument with none) and MIDI (**Vel · Key · PB · Press · Mod · Rand**, the
  same six in every instrument). Targets down, an amount in each cell. No source or destination menu.
- **A cell is a parameter**, `m_<source>_<target>`: −100 … 100 %, 0 when nothing is routed, live,
  mappable. ±100 % is the row's full scale, the same in every instrument: **12 semitones** for a
  pitch, **5 octaves** for a cutoff (so Key → Cutoff at 100 % is exact key tracking), **1 semitone**
  for Vibrato, **100 %** of the knob's travel for the rest.
- **Additive:** a target is its knob plus the sum of its cells, clamped to its range. Level (and a
  target with no knob, such as the FM synth's Timbre) is × max(0, 1 + sum).
- **Pitch bend is a cell:** no built-in bend. PB → Pitch rests at 100 / 6 % (2 semitones), written
  `16.6667` in the manifest (`BEND_PITCH_DEFAULT`) and the .dsp alike.
- **Three standard rows,** in the MIDI tab only: **Vibrato** (the instrument's fixed 5.5 Hz sine;
  Mod → Vibrato rests at 50 %, so the wheel does something on a fresh instrument), **Level** (the
  note's level, after `velocity`), and a row per **LFO**: each LFO has an **Amount** knob (100 %)
  that scales every cell of its column, and its row adds to it. "The wheel brings the LFO in" is
  Amount 0 % with Mod → LFO at 100 %. An LFO's row is one value for the instrument, so it takes
  PB, Press and Mod only: its Vel, Key and Rand cells do not exist.
- **The Wavetable has no Vibrato and no Level row** (its approved set list): its two LFO connections
  and its Gain rows do that work. It is the one exception.
- **A set list per instrument:** its SPEC lists the controls that can become a row, and Bruna
  approves it. Every listed row's cells exist in the .dsp whether shown or not. A tab opens with the
  instrument's few base rows (`always`) and every row that has an amount; touching a row's own
  control (`of`) while the Matrix is open brings it in. Which rows show is the panel's, never saved.
- **In the .dsp:** `own(d)` is a target's Vel, Key and Rand cells, summed per note inside the voice;
  `wide(d)` is bend, pressure, the wheel and the LFOs, summed once per instrument and routed into the
  voices as wires (§3.4). The full scale is folded into the smoothed amount. No compares.
- **Cost** is the cells that exist, never the ones assigned (FAUST has no branches). Measured when
  the six instruments were converted (Node, eight voices held, % of a core a voice): Subtractive
  1.00 → 1.01, Sampler 0.28 → 0.33, FM 0.52 → 0.58, Wavetable 1.18 → 1.22, Pitched percussion
  0.73 → 0.87 (seven rows on a struck voice), Analog 1.35 → 1.55 (fifteen rows, a resonance and a
  pulse width per note). Rows are chosen, not maximized.
- **Older racks:** a version that moves amounts into the matrix has a `migrate` (`toMatrix`,
  `toCell`) that returns `renames` and `scales`, so a mapping follows its control into its cell.
  An amount that took its target down from full (a tremolo, a wheel's swell, a velocity amount)
  becomes the cell with the same shape, and the target's knob takes the part held back; where there
  is no knob to take it, the instrument's `migrate` says what changes.

**The Voice section is one narrow column** (Bruna, 2026-10-11) in an instrument whose Voice group
holds only these: Mono and Legato as buttons on top, then Glide as a small knob, Voices as a number
box at the bottom (`stack: true`, `modeGrid: 1`, Glide `control: 'knob-s'`, the parameters in that
order). **Glide is a small knob in every instrument,** never a knob in one and a number in another.
The library draws such a column's knob small and close (a narrow column), so the Voice section is
never the tallest: opening it changes no height and never costs the screen its room, down to the
smallest dock.
A Voice with more in it (the Wavetable's unison) lays its switches and its controls two by two
(`modeGrid: 2`, `rows: 2`), not in one long row. The Analog's Voice is a tab of its Patch.

**Modulators: the Orbiter's LFO bank.** An instrument has no LFO of its own. Each LFO it reads is a
connection to one of the Orbiter's nine (1cX … 3cZ, `src/input/lfoBank.ts` on the main thread),
built by `lfoGroup` or, for a page of a larger group (an instrument's LFO 1 and LFO 2),
`lfoConnection` (`sections.ts`, MDS §3): `<prefix>Input` (which LFO, of the dimensions that exist; a new
slot reads its place's, dimension n's X then Y, and a preset's input does not travel: the slot's place
wins; one stored on a dimension that doesn't exist reads the place's until it does),
`<prefix>On` (the tab's hexagon) and the instrument's own Amount. The LFO's rate in (Hz, a body of the
World at its octave, Beats), Rate, Shape and Depth show in place as `bank:` keys: turning them turns
that LFO for every axis and module reading it, so the instrument's LFO page reads Rate · Shape ·
Depth · Amount, and Amount is after the LFO's Depth.

In the .dsp, `syn.bank(input)` (`ps_synth.lib`, −1 … 1 at its Depth) reads it from 45 hidden
`[ps_lfo:<i>.<field>]` controls the musical-time feed writes. Shape 0 … 1 scans six stops: sine,
triangle, ramp up, square, ramp down, random (held a cycle, drawn by `nt.draw` on the LFO's own
slot, so an axis and a module draw the same values), a blend of two neighbours between them; a
square's edges, a ramp's drop and a random step take 4 ms, so no stop clicks. A free LFO counts
seconds, not beats: alone from where the transport last started or jumped, in a room the room's
(§3.6); it is pulled onto them and lands there at Play or a jump (an instrument's notes start on
it). A Beats LFO keeps the transport's beat (`LFO_RATES`, the one table, in `src/sync/lfoClock.ts`
and `rateN` / `rateD` in `ps_synth.lib`). The main thread's axes compute the same nine
(`lfoClock.ts`), so an axis and an instrument on one LFO move together.

**What stays an instrument's own:** the fixed 5.5 Hz Vibrato (`syn.lfo(0, 5.5, 1, 1, 0, 0, SLOT)`), a
gesture of the wheel and pressure through the matrix's Vibrato row, not an LFO section.

### 3.4 The cost budget per note voice

**The cost budget per note voice.** FAUST computes every note voice every sample, sounding or not,
so a notes instrument's cost is its per-voice cost times its polyphony, whatever is played. The worst
case to hold it to is three Orbiters with notes in all three dimensions: nine heads. Measured on an
M1 Max (Node CPU time, the app's own compile and worklet runtime; `bench/browser/benchSynth.dsp`, a
reference subtractive voice):

| One note voice | % of a core |
| -- | -- |
| `noteTest` (a saw, an envelope) | 0.13 … 0.2 |
| oscillators (saw, square, sub, noise) + amp envelope, glide, Velocity | ≈ 0.6 |
| … + a four-pole ladder at a fixed cutoff | ≈ 0.85 |
| … + the cutoff moving every sample (envelope, key, velocity) | ≈ 2.7 |

In Chrome (`npm run bench:audio`, rows `benchSynth`): 1.8 % per voice alone, 2.3 % behind the
Arpeggiator; nine heads of it at 8 voices are 163 % of a core, at 16 voices 345 %. Nine such heads
can't run. **The budget a notes instrument's SPEC is held to: ≤ 1 % of an M1 Max core per note
voice in `bench:audio`, with a generator in front** (nine heads × 8 voices ≈ 72 %; the 2016 MacBook
Pro, not measured yet, will be well past that at 16). The moving cutoff is what breaks it: its `tan` curve and the ladder's per-sample coefficients
(≈ 1.9 % of the 2.7). A synth computes its filter coefficients at a lower rate, or from tables over
the modulation, and measures the result (`ps-orbiters-faust-performance`).

The Subtractive Synth (`instruments/subtractive/`) does it with tables: the ladder's one-pole gain
from a table over the normalized frequency (`ps_filters.lib` holds the shared curves and stages). In
`bench:audio`: 0.67 % per voice alone at 8 voices, 0.89 % behind the Arpeggiator at 16; nine heads at
8 voices 76 %. Every signal an instrument computes once (its LFO, the wheel's factors) reaches the
note voices as wires routed into `voice`, never named inside it: named, it is expanded once per voice
at compile time (26 s at 8 voices, against 0.9 s routed).

### 3.4.1 A stopped head sleeps: what an instrument owes it

Every head shares one audio thread, so a stopped Orbiter must cost nothing. The worklet's note layer
(`noteVoicesProcessor.ts`) stops running a head's DSP once the transport is stopped, no lane is held,
no one-shot or pad is still within its length, and its output has been below −100 dB for 0.5 s. A
port message wakes it; a release time, a mode or the LFO bank posted alone does not. An instrument
keeps this working only if:

- **It sounds only from its lanes.** No oscillator, noise, drift or self-oscillating filter reaches the
  output while no gate is up: everything that makes sound sits before the amp envelope.
- **Its amp envelope ends at exact 0** (`ps_synth.lib`'s `adsr` does). A DC blocker after it is fine;
  a reverb or feedback inside the voice after the envelope keeps the head awake for as long as it rings.
- **Anything that plays past its key-up says how long.** A one-shot sample gives its length to the
  unit (`setVoiceTail`); a kit's pads carry their busy time. Otherwise a sample with silence inside
  it sleeps half-way and is never heard.
- **Nothing makes a stopped head sound except a message.** An AudioParam moved while it sleeps is read
  on the next block it runs, never before: a control that should start a sound by itself (a drone, a
  freewheeling generator) needs a port message, or the head stays silent.

A head is also **warmed before its node is built**: its compiled programs run ~200 blocks on the main
thread (`headWarmup.ts`, through `faustHost.warmFaustModule`), so the audio thread never compiles them
while other Orbiters play. Every path that builds a note head goes through `noteHeads.ts`, which does
it; a new path that builds one must too. Programs that read a soundfile (the Sampler, the Wavetable
Synth) are not warmed: their memory is the worklet runtime's.

### 3.5 Stealing

**Stealing,** when every note voice is busy, in this order (`src/audio/notes/noteVoices.ts`):

1. the same pitch is retriggered on its own note voice;
2. a free note voice, the one silent longest;
3. the oldest note voice already in release;
4. the oldest held note voice.

A stolen note voice fades (≈ 5 ms) before the new note strikes it: never a hard cut.

### 3.6 Rooms: an instrument's documented exceptions

**Rooms: an instrument's documented exceptions.** Notes, every LFO of the bank and Random draws are
the same on every peer: a bank LFO's definition is a routed parameter of the Orbiter (every peer
holds the same nine), a free one counts the room's session seconds, lands on their phase on its first
sample and when the room's seconds take over (a late joiner too) and is pulled onto it after, so a
change of rate bends it there and never jumps; a random stop draws from the room's seed. Two things an instrument may make that are not, and say so in their SPEC:

- **Noise** is a timbre, not a choice: each note voice has its own sequence (uncorrelated with the
  others), not sample-identical between peers. Never `nt.draw` per sample.
- **A sampler's round robin** is drawn from the room's seed with the key and the strike's sixteenth
  on the transport, never a counter: a note struck right on a sixteenth's boundary can land on
  either side on two peers and pick another round robin (a timbre, not a choice).

Bend and the mod wheel don't travel to the room yet (`roomNotes.ts` carries notes only): they change
what the local player hears.

---

## 4. Key names

Every surface that shows a note (a generator's voices, the piano roll's key column, Keys, a MIDI
effect's screen) names it the same way, from one source: the instrument the note reaches says what
its keys are, and `src/audio/notes/keyNames.ts` names each key by it. No generator or surface keeps
its own list of names.

- **A `notes` instrument declares its keys with its definition's `keymap(values, context)`**, a pure
  function of its stored values (MDS §9), like `routeNote`:

  ```ts
  interface Keymap {
    kind: 'pitched' | 'kit';            // pitches, or a set of sounds each on its key
    range?: readonly [number, number];  // the keys that sound; absent: all 128
    keys?: readonly { key: number; name?: string; short?: string }[];  // a kit's keys, in pad order: the only ones that sound
    layout?: 'gm-drums';                // GM's drum keys: GM names fill the gaps; listing no keys, every GM key in range sounds
  }
  ```

  With no `keymap` the instrument is pitched across every key: a synth needs nothing. The validator
  refuses a `keymap` on anything but a `notes` instrument.
- **The key is the identity.** A name is attached to the MIDI key that plays it, so what a surface
  shows and what routing plays can't disagree. A changed sample keeps its key and changes its name.
- **Derived, never stored.** The names come from the rack (the instrument and its values), so every
  peer of a room reads the same ones, and nothing is added to the rack or to play state.
- **A key is named as it lands** (`keyNamer`): followed through every MIDI effect after its source
  that isn't bypassed (each one's `routeNote`, so every MIDI effect has one), to the first `notes`
  instrument, and named by that instrument's keymap:

  | The key reaches | It reads |
  | -- | -- |
  | a pitched instrument, or none yet | its note name, C3 = 60 ("C1", "F♯2"); silent outside `range` |
  | a kit key with a name | that name; `short` (six characters at most) on a pad |
  | a kit key without one, on a `gm-drums` kit that GM names (a listed key; or any GM key in `range` when the kit lists none) | General MIDI's name (`gmDrums.ts`: GM1 and GM2, 27 … 87) |
  | a kit key without either | "Voice n", n its place in `keys` |
  | no key of the kit | its note name, silent |
  | nothing: a MIDI effect drops it | its note name, silent |

- **General MIDI only when the instrument says so.** A generator never assumes a GM kit; an
  instrument laid out as one declares `layout: 'gm-drums'` and gets GM's names for the keys it
  doesn't name itself.
- **Who reads it.** `useKeyNames` (`src/ui/react/regions/useKeyNames.ts`) over the voice's chain:
  the Drum Sequencer's voices (each voice's note, from its slot), and the piano roll and Keys, whose
  notes enter at the head. A piano roll row or a key is the key it sends, so those two show a kit's
  names on its keys and keep note names everywhere else; the piano roll opens folded to the kit's
  keys and the notes in use. The design library takes the names as props (`keyNames`, `kitKeys`) and
  reads every other key the same way: one `noteName`, C3 = 60.
- **Where names come from.** A sampler reads them from its instrument file (SFZ's
  `<control> label_keyN=Snare`), and writes them into the SFZs it ships. The shape follows MIDNAM's
  note name lists, CLAP's note-name extension and VST3's per-program pitch names: names belong to the
  instrument's current sound, keyed by MIDI note.

---

## 3.7 Sample instruments

A `notes` instrument that plays recorded sounds (the Sampler) reads them through FAUST's
`soundfile`, loaded by our worklet layer (`engines/faust/samplesProcessor.ts`), never by faustwasm:

- **The instrument is data.** One soundfile holds it: parts 0 … 254 its zones, part 255 the tables
  that pick a zone (key · 128 + velocity → the zone set's first zone and its round robins; each
  zone's root and gain). Changing the instrument is new memory under the same program: nothing
  recompiles.
- **Capacity first.** The library's manifest gives the instrument's size before any sample arrives;
  the node grows its memory once, at construction. One that doesn't fit gets a new node.
- **Silence first.** The node plays its own silent soundfile until an instrument lands (faustwasm
  never clears an empty one).
- **An atomic swap.** The output fades (≈ 5 ms), the DSP points at the silence, the samples and tables
  are copied a slice a block, the DSP points at them, every voice is cleared, and the node says
  `ready`. The swap runs on the audio thread: while the context is suspended it waits.
- **Libraries** (`src/audio/samples/`): read from the API, never from a bucket. `GET
  /samples/libraries` lists the published ones, `GET /samples/libraries/builtin/<id>` is a library's
  manifest, `GET /samples/files/<hash>` a redirect to a short signed URL (every sample is private).
  Each sample is a FLAC named by its content hash, kept on the device in Cache Storage by hash, and
  decoded at the context's rate. Libraries are made in the dashboard (Sample libraries): an SFZ
  upload is cut on the server (mono, within 24 MB decoded per head, ≤ 255 zones, the SFZ opcodes
  the Sampler reads) and published. A released Orbiter plays the instruments its release pinned
  (`samplePins.ts`); the Studio follows each library's latest published version.
- **A kit's key names** come from its library's manifest (the SFZ's `label_keyN`), through the
  definition's `keymap`, which gets the slot's assets.

## 3.8 Kit instruments

A drum instrument plays **pads on fixed keys**, not pitches: `notesMode: 'kit'` on its manifest. Both
drum kits play this way, the same note-layer code (`noteVoices.ts`, `noteVoicesProcessor.ts`).

- **The kit variant of the notes kit.** A kit is held to `velocity` and `polyphony` only: its
  envelopes are its pads' own, one-shot, and mono, legato and glide have no meaning.
- **A shared pool of lanes.** `polyphony` lanes (1 … 16, default 8) take any pad; stealing keeps
  §3.5's order (the oldest ring goes first). **A pad is mono:** its key retriggers its own lane, struck
  again from where it rings, so a roll never clicks.
- **The pads are the definition's:** `kit(values)` lists each sounding pad's key, the values its strike
  writes into its lane (by lane control), how long a strike keeps the lane busy (its whole ring) and its
  choke group. A key that is no pad never reaches a lane. The engine sends the list whenever a value it
  reads changes.
- **Pad values are lane values.** The `.dsp`'s pad set is per lane: controls `<name><lane>` tagged
  `ps_notes:lane`, in the instrument (never in the entry's `lanes` group). The note layer writes the
  pad's values into the lane on the strike's frame, before `key`, `vel` and `gate`, and to every lane
  ringing that pad when one changes; the `.dsp` smooths them, so a change glides. The manifest's
  `dsp.lanes` names the parameters that reach the `.dsp` only this way: they have no control of their
  own. A MIDI effect that adds lanes puts copy c of entry lane i at c · n + i, so the note layer writes
  entry lane i's pad into every instrument lane j ≡ i (mod n): an echo of a kick is a kick. The values
  are the pad's when the write lands (a strike delayed by a steal's fade takes a pad changed meanwhile).
  Name lane controls in letters only before the lane number (`bExcLo3`, never `bExcP03`): the trailing
  digits are the lane.
- **A pad new to its lane starts clean.** A strike whose pad isn't the one the lane played last (a
  steal, a lane a choke freed) writes `fresh<lane>` = 1 (0 otherwise), when the `.dsp` has that
  control: the instrument clears what still rings there (the Hybrid's modes), since 5 ms of fade
  leaves a third of the old ring and snapped coefficients only re-tune it.
- **One-shot:** a strike is a one-frame gate; note-offs do nothing (a Drum Sequencer's Gate has no
  effect on a kit). The lane frees itself when the pad's busy time has run.
- **Choke groups:** a strike fades every other lane playing a pad of its group, through the steal's
  5 ms `vel` fade (`nt.velocity` makes vel 0 silent). Open and closed hat share one.
- **Forced stops** (a panic, a bypass) fade every lane; a pad made Empty while it rings fades too.
  Nothing is held, so a rebuild strikes nothing again; the old program takes no more strikes and rings
  out its tails (the longest pad's busy time, at most 10 s) before it goes.
- **Screens:** the worklet reports every strike (a Drum Sequencer's too) back to the unit, which counts
  a pad sounding for its busy time: what a kit screen lights.
- **Pad names and a body of its own:** a kit may name its pads with `text` parameters (`nameNN`),
  which its `keymap` reads, so every surface names the author's pads; and its definition may carry
  `kitBody` (the pads, Kit and Sound sections by key), drawn by the library's `DrumSynthModule` in place
  of groups (the Analog Drum Synth's). With a screen too, the body draws it in place of its pad
  buttons, and the picked pad is the host's (`pages.pad`), shared by the screen's taps and the Sound
  mode.
- **Mutes on the screen:** a kit's pads may have mutes (`muteNN`, pattern parameters in an
  `onScreen` group, listed in `dsp.lanes`). `kit(values)` leaves a muted pad out, so its key reaches
  no lane: it takes no voice and chokes nothing. The Analog Drum Synth's: Shift-tap or hold a ring.
- **Stereo by pad pan:** a kit is the one instrument whose width is its own (each pad's pan).
- **Headroom is measured, not assumed:** start the lane sum at `1/√8`, then strike the default kit's
  busiest pads together (kick, snare, open hat, crash) and lower it until they peak under −1 dBFS. The
  Hybrid Drum Synth measured +2.8 dBFS at 1/√8 and keeps 0.225.
- **Known limit:** the copies a lane-adding effect makes (an echo, a chord) play the pad their entry
  lane struck last: a lane restruck by another pad before its echo plays turns that echo into the new
  pad. Pads per copy (keyed derived lanes) come later.

## 5. In the Visual step

Every instrument gets a device module in the Visual step, like an effect: its Panel 2D from its screen,
and its Scene 3D when it declares a `scene` (MDS §3, the visual design standard's group table). Granular
offers `granular`; an instrument whose sound no group covers declares `scene: null`.
