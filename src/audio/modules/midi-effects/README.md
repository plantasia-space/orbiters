# MIDI effects and generators

Modules of kind `midi` (they change the notes that pass: Pitch, Scale, Velocity…) and `generator`
(they make notes on the clock: Melodic Steps, Arpeggiator…). Both are FAUST on note lanes, before a
`notes` instrument: `[generator] → MIDI effects → instrument`, never after it and never in a Moon or
Star sound rack. Follow [STANDARD.md](STANDARD.md), the MIDI
effects standard, on top of [../MODULE_DESIGN_STANDARD.md](../MODULE_DESIGN_STANDARD.md).

`scale/` (Scale: snaps notes to a scale, the Orbiter's or its own) and `pitch/` (Pitch: moves notes by
semitones or degrees of the Orbiter's tonality, inside a range) are the first product MIDI effects;
`noteEcho/` (Note Echo: each note played again after a delay, adding a lane per repeat) and
`velocity/` (Velocity: each note's velocity through a curve, with a random spread every peer draws
alike) follow.
Their note arithmetic lives in `../engines/faust/lib/ps_notes.lib`, mirrored for their screens in
`src/audio/notes/noteMath.ts`.

`stepSequencer/` (Ephemeris · Step Sequencer) is the first product generator: 32 steps in five lanes,
each looping over its own length, on the transport's beat; its pattern is edited on the instrument
surface (`ui/react/regions/StepsSurface.tsx`), and `v1/steps.ts` is its arithmetic on the main thread.

`axisNotes/` (Axis Notes) turns three inputs, Pitch, Velocity and Length, into notes on the grid: a note
each time the Pitch input moves onto a new one, up to three voices with their own ranges, Random compiled
out while off and Expression (mod wheel, pressure, Slide) played by the host; `v1/notes.ts` is its
arithmetic on the main thread.

`noteTestTranspose/` is the test MIDI effect and `noteTestArp/` the test generator: they prove the
chain, and a room's same steps on every peer. Neither appears in a picker; a development build offers
them behind `?noteModules=1` (`../devNoteModules.ts`).
