# Instruments

Modules of kind `instrument`: they make sound (players, synths, samplers). A sound rack in the World's
first stage holds exactly one; a `notes` one may have a generator and MIDI effects before it. No other
sound rack may hold one.
Follow [STANDARD.md](STANDARD.md), the instruments standard, on top of
[../MODULE_DESIGN_STANDARD.md](../MODULE_DESIGN_STANDARD.md).

Every instrument declares what it plays (`plays` in its manifest):

- `track`: the Orbiter's track (Audio player, Granular). It ignores notes.
- `notes`: notes, through its note port (`NotesInstrumentUnit` in `../instrumentHost.ts`). Its DSP is
  `play(n)`: n note voices fed by lanes of FAUST's names, `gate` / `key` / `vel` (`ps_notes.lib`, MIDI effects
  standard §1); standalone, `nt.entry(N) : play(N)`. The note layer in the worklet
  (`../engines/faust/noteVoicesProcessor.ts`) allocates and steals lanes and lands every gate on its
  sample. It has a structural `polyphony` (1 … 16) and the kit every notes instrument has
  ([STANDARD.md](STANDARD.md) §3.2): the amplitude envelope, Velocity, Mono, Legato and Glide; the validator refuses one
  without. `noteTest/` is the smallest one: a test instrument, never in a picker.
