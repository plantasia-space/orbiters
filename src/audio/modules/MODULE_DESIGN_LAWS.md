# Module Design Laws

How a module looks in the drawer and on the monitor: its panel, its knobs and its screen. The
[Module Design Standard](MODULE_DESIGN_STANDARD.md) says how a module is built. This file says how it
is drawn. Every module follows both.

**What holds for every module card, sound or not, lives in the design library**: the drawer's sizes
and stops, the screen column, sections in rows and columns, and the knob sizes are the library's
[module design laws](https://github.com/plantasia-space/plantasia.space-design/blob/main/docs/MODULE-DESIGN.md)
(`docs/MODULE-DESIGN.md`), and Entangled Worlds' Studio draws its cards by them too. This file keeps
what is about sound modules: which module has which primary, the screens' rails and places, and the
measurements per module.

**This file and the library's laws are the design source.** Earlier design pages kept outside the code diverged from it and
are retired for module design. Don't build from them, and don't copy a rule from them unless the rule
is written here first.

Each law states its numbers and its status:
- **Built:** the code does it today.
- **Approved:** decided, not built yet. Build it before changing what it touches.

Where §14 of the standard and a law differ, the law wins once it is built.

---

## How a law is made

1. **Measure.** Open the modules harness
   (`harnesses/modules-harness.html?g=<audio|midi|instruments>&h=<compact|medium|full>&w=desktop`) in
   Chrome and measure every module the law touches. Never estimate one stop from another.
2. **Mock on real panels.** Change the live panel in the page (DOM only) and screenshot before and
   after. Sketches alone hide problems: the first two-row mock showed a wider gap between rows than
   between columns, and a three-high column that overflowed.
3. **Approve one law at a time**, then write it here with its numbers and exceptions.
4. **Build**: the library's `ModulePanel` for panel laws, `screenKit.ts` for screen laws. Then mark it
   Built.

---

## 1. The drawer: a screen column beside the controls (Built)

- The library's law 2: every screen a column left of the sections, 1.5 × the drawer's height.
  `modulePanelProps` sets `screenSide: 'left'` for every module with a screen; no module sets its own
  width.

## 2. Sections in rows and columns (Built)

- The packing (order, stacking, Output last, folded strips, dividers, grow vs stack) is the
  library's law 3.
- **Heights.** Use the library's own `naturalHeight` with a small margin. Sums of child heights run a
  few px low, which is why Velocity's three-high column overflowed in the mock.
- **Measured (15 Oct, real heights in Chrome):**
  - Full stacks on Auto-panner, Chorus, Compressor, Delay, Filters, Flanger, Frequency shifter,
    Phaser, Utility, Arpeggiator, Chord, Note echo, Note length, Pitch, Scale, Step sequencer,
    Velocity, Granular, Hybrid drum, Pitched percussion and Audio player.
  - Too tall to stack: Bitcrusher, Reverb, Multimode filter, Random.
  - Compact stacks nothing.
  - No module overflows at any stop. The Analog drum synth's body sizes its knobs from what a tile
    really takes (the knob, then about 40 px of caption and value); at Compact its rows sit 4 px
    apart, so its knobs stay at 39 px.

## 3. Knob sizes (Built)

The sizes (88 primary, 64 secondary, 38 trim and floor, the same at every stop) are the library's
law 4. `knob-m` (48), grown knobs (56), `knobsGrow` and `fill` sizing (28–112 px) are retired.
Which control takes which role, per sound module:

- **Primaries** where there was none: Bitcrusher Resolution, Arpeggiator Rate, Chord Notes, Note echo
  Repeats, Note length Time, Pitch Transpose, Random Chance, Scale Transpose, Velocity Drive.
  Frequency shifter keeps one (Shift); Feedback becomes 64.
- **No primary:**
  - Parametric EQ: its bands are equal.
  - Utility, the Channel and the Star's mixer: equal levels; their readouts carry the values.
  - The editors: Step sequencer, MIDI monitor, Drum sequencer.
  - Synths whose main body is a table or a kit: Analog, FM, Subtractive, Sampler, Wavetable,
    Pitched percussion, Hybrid drum.
- **Channel** (the Moon's and the World's) and the **Main mix**: a channel strip's order, on the screen's
  wire and in the panel alike: Solo and Mute first (they decide what leaves at all, sends included),
  then Level, then Pan. In the panel, S over M, Level at 64 (Pan at 64 beside it on a Moon), then
  Pre/Post and the sends at 38; on the Main mix each body's S and M above its level. On the screen, Level
  and Pan are one size on every strip. Built with the group's `columns`.
- **Body axes:** the World's block and the Moon's side by side, each with X Y Z across and a row per
  dimension that is on (`rows`), compass-rose knobs at 64 where their rows fit the drawer and 38 where
  they don't (`axisKnobFor`), each block under its body's rail glyph.
- **Utility** (and Scale's Snap): the switches at the left, the knobs at their right, at every stop
  (`modesBeside`), so the knobs keep their size in the smallest drawer.
- **Parametric EQ:** the Band title is hidden at Compact (`titleWhenRoom`); the screen's label names
  the band.
- **Analog drum synth:** its screen stands in place of the pad buttons, at the drawer screens'
  1.5 : 1 (the column's height less the picked pad's name line under it).

## 4. The screen's rails (Built)

- **Two rails.** The plot has a rail on each side, of equal width: **0.3 plot heights, at least 60
  px**. That is 87, 76 and 60 px at Full, Medium and Compact.
- **The figure is centred** between the rails, on the box's centre, by one helper (`figureBox` in
  `screenKit.ts`). No screen places its figure by hand.
- **The figure keeps its size** (inside ±0.7 plot heights, scaled by height; §14) and may run under
  the rails. It never covers a rail part that is drawn. What runs along an axis (a ruler, a time line)
  may pass under the rails.
- **A rail's parts fill its width.** The number's three digits span the rail less 8 px on each side,
  about half today's size: a 6.5 px cell at Full. The half-ring meter takes the rail's full width.
- **A vertical part is centred in its rail**: Analog's level ladder and the One modules' ladders.
- **No rails** on screens whose graph or editor is the value, and on two-part screens:
  - plots along an axis: Bitcrusher, Parametric EQ,
    Velocity, Note length, Arpeggiator, Subtractive;
  - editors and monitors: Step sequencer, MIDI monitor;
  - channel tools: Utility, Channel.
- **Axis Notes has no rails** (19 Oct): its columns are the value. One keyboard column a voice on one
  pitch axis; a tap on a column picks the voice the screen edits (the panel's Ranges tab follows), its
  Low and High notes are two line handles across the axis, the dot in its column's middle moves the whole
  range, and its velocity and length ranges are the corners, in the label and readouts rows.
- **The Drum sequencer has rails** (15 Oct): its beats and Swing on the left, its FX 1 and FX 2 strips on
  the right, its step grid between them. The left rail is at least 70 px so eight beat tiles fit.
- **The Analog drum synth has rails**: the kit's Tune (the number) and Decay (the meter) on the left,
  Tone and Drive as ladders on the right. A drag **stays** where it is let go; Shift held as it is let
  go, or on a phone a tap then a drag, makes it **momentary**: it glides back, as an effect strip does
  (the manifest's `screen.momentary`; 16 Oct, swapped from springing back by default). Between them
  its sixteen pads, each its own wave round a ring: a tap plays and picks the pad, a Shift-tap or a
  hold mutes it.
- **The FM synth has rails** (16 Oct): Algorithm (the number) and Feedback (the meter) on the left,
  Timbre decay and Release as ladders on the right. Between them one picture: the wiring, and the
  sound fanning out of Out, one line per partial (higher partials higher, louder ones longer), fading
  with the note's release. A ring is a handle: up or down sets its Level, sideways steps its Ratio
  (A: its Ratio only), its name and both values above it while it is held.
- **The Hybrid drum synth has rails** (16 Oct): the kit's Tune (the number) and Decay (the meter) on
  the left, the kit's Tone and High-pass as ladders on the right, momentary as the Analog's are (the
  manifest's `screen.momentary`). Between them its honeycomb: each hexagon holds its pad's instrument
  drawn, and a hit ripples the hexagon's edge with the pad's sound (the noise fades first, the body
  rings on). A tap plays and picks the pad, a Shift-tap or a press held still mutes it, a press that
  slides onto another pad swaps their sounds.

## 5. What each place holds (Built)

| Place | Holds | Interaction zone |
|---|---|---|
| Label row, left | the name of what the picture shows | — |
| Label row, right | the state: on, off, dry, held | — |
| Left rail, top | **the number**: the primary value (the 88 px knob) | 1 |
| Left rail, bottom | **the meter**: Dry/wet, or the module's second amount, or nothing | 2 |
| Right rail, top | a vertical ladder (a reading) when the screen has one; otherwise free | 3, kept for later |
| Right rail, bottom | free | 4, kept for later |
| Centre | the figure | 5: two axes per object |
| Readouts row | the next values in words. Never one a rail already shows. | — |

- **The manifest names the parameter behind each zone**, for example
  `screen: { topLeft: 'feedback', bottomLeft: 'mix' }`. Interactive screens, a later step, wire the gestures
  to these zones; this law only fixes where each value lives.
- **Zones never overlap.** The figure may run under a rail; a zone is its place's box.
- **A counted number is a reading.** When the number counts notes or echoes (Chord, Note echo,
  Arpeggiator), it names no parameter and stays read-only.
- **The One series has one control, its number.** Every One screen's number is Amount, signed, on the
  knob's range (−100 … 100), dragged from the left rail's top (`screen: { topLeft: 'amount', single:
  true }`). Its corners take that place alone: the label row shows Amount and its value, and the
  state word and the readouts stay empty. The rest of the screen is the figure and its readings.
- **Changes from today.** Delay, Reverb, Chorus, Flanger, Phaser and Frequency shifter show their
  primary as the number instead of Dry/wet, and Dry/wet moves to the meter. Scale shows Transpose.
  Chord's level ladder moves to the right rail.

## 5b. Ranges in a panel: one way round (Built, 19 Oct)

- **A Low/High pair is one row:** the Low box, the axis mappings' range slider in its two-point form
  (`ArrowRange points={2}`), the High box. Never one pair in a row and another stacked High over Low.
- **The boxes have one fixed width** (34 px, four characters: "2.75", "C#4", "1/16", "127"), so a value
  gaining a digit never resizes the slider.
- **The slider monitors:** an accent tick where the value the range drives stands now (the note a voice
  plays, named over the tick), from the definition's `liveRanges`.
- **Log values ride a log slider** (a length in steps), as their knobs do.
- Built as the `range` cell of `ModuleRows` (a table row's cell `{ low, high }` in the manifest); a
  row may hide by a `when`.

## 6. Already standard on every screen (Built)

- **One number and one meter**, the same on every screen (`screenNumeral`, `screenMeter` in
  `screenKit.ts`), at the top and the foot of the left rail (law 4).
- **Colours** only through the screen's inks.
- **Motion** only from the standard clocks (§13).
- **Cost:** about 20 looks per screen, one path per look. Never raise a test's path budget.
- **The box and the figure:** §14 of the standard (play's box, the figure by height, what grows with
  width).
