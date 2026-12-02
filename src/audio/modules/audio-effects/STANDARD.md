# Audio effects standard

What every audio effect (kind `effect`) follows on top of the
[Module Design Standard](../MODULE_DESIGN_STANDARD.md) (MDS). The MDS's manifest, parameters, axes,
versioning, presets, validation and checklist apply unchanged; this file only adds what is true of
audio effects alone.

---

## 1. The Output section, and the One family

- **Effects end with the standard Output section**, `outputGroup()` from `src/audio/modules/sections.ts`:
  Dry/wet over Level as two small knobs, Level filling from 0 dB and reading signed with its unit
  after the value (`display: 'db'`, "+2.5 dB"). A unit always reads after the value, never in the
  caption. Override a field per module
  (`outputGroup({ mix: false, trim: { step: 0.5 } })`) instead of writing the section out.
- **One exception: one-knob modules skip the Output section.** A manifest with `category: 'one'`
  (the One family: One Compressor, One Saturator, One Reverb) has a single group that is only its hero, Amount,
  untitled, and no Dry/wet or Level: everything else, the level included, is automatic, and Amount
  0 is the input bit for bit. The picker groups the category; the panel's header shows the One
  badge in the kind glyph's place, and its screen may draw a small picture (`scene`) instead of a
  plot. They live in `audio-effects/one/<module>/`.
- **A second exception: the Utility has no Output section** (Bruna, GUI turns 2–4, 2026-10-08). It is
  arithmetic on the two channels, and Dry/wet would make its controls lie: Ø L at 50 % cancels the
  left, Mute at 50 % is −6 dB, Width 0 at 50 % isn't mono. Its own Output group (Gain −∞ … +24 dB,
  Balance, Mute, DC) is the level: Gain is a wider output Level. A module that is plain level and routing
  arithmetic may follow it; anything that colours the sound keeps Dry/wet + Level.
- **A third exception: the Limiter has no Output section** (Bruna, 2026-10-26). Its Ceiling is its
  output level (as in the Waves L2 / L3 and Pro-L, whose only output control is the ceiling), and a
  Dry/wet would let unlimited peaks past it. A brickwall's output is its ceiling: the One Limiter
  follows the One rule above.
- **The One knob is bipolar: −100 … +100, default 0** (Bruna, 2026-10-05). 0 is the bypass, bit
  for bit. **Each side has its own character**, not one sound turned up in two directions: for
  example, a One Flanger's positive side is a resonant jet sweep (positive feedback) and its negative
  side is hollow and metallic (negative feedback). An axis then gives two sounds from one mapping,
  with the neutral point at the centre. The spec names both characters, says what Amount moves on
  each side (§3 of a One spec), and its tooltip describes both. Each side grows from the shared
  0, so a sweep through the centre doesn't click. Applies to every new One module (Echo, Flanger,
  Phaser, Auto-panner, Chorus, Reverb) and to the shipped ones since v2: One Compressor (Glue
  right, Lift left: parallel compression) and One Saturator (Warm right, Tube left). Their right
  side keeps its v1 sound; v2 is a major because the default moved to 0 and racks store only
  changed values, so its `migrate` writes v1's default into a rack that never moved the knob.

## 1.1 The LFO: one of the Orbiter's nine, the no-jump way

- **An effect has no LFO of its own** (Tremolo, Auto-panner, Chorus, Phaser, Flanger, Vibrato, the
  Multimode Filter's). Its LFO section is `lfoGroup` (MDS §3): the input menu (which LFO, of the
  dimensions that exist; a new slot reads its place's, dimension n's X), the tab's hexagon (the connection's on/off), the
  shared LFO's rate in, Rate, Shape and Depth in place, then the effect's own Amount (its hero, often
  named Depth, so the shared one reads "LFO depth") and its extras (Spread, Phase, Spin). Turning
  the LFO's controls turns it for every axis and module reading it.
- **It reads the LFO the no-jump way** (`syn.glide` / `syn.glideAt`, MDS §4.1): never landed at a
  Play or a seek, bent there at most ±½ of its speed. A gain or a delay time never jumps, so the
  click tests of each effect hold at Play, a seek, a stop, a rate jump, an input switch and the
  connection switched off. Neutral is still bit-exact: Amount 0, Dry/wet 0 or the connection off.
- **A One module keeps its fixed rates**, the no-jump way too: `syn.glideHz(hz)` (free, its speed
  glided, landing on its seconds only on its first sample; when a room's seconds take over it is
  pulled onto the room's phase, ±½ of its speed at most, until it meets it, then runs free again: a
  turn of Amount changes its speed only) and `syn.glideBeats(n, d)` (on the beat). No LFO section.
- **A swept delay read** (Chorus, Flanger, Vibrato, the One Chorus and Flanger) reads through the
  line's slew (`psmd.lineN` / `psch.line`, slope under 0.9 sample a sample): a square at full depth
  or a fast deep sweep lags the asked sweep instead of running the read backwards.
- **The screen draws the LFO the effect reads** (`connectionLfo`, `lfoCyclesAt`): its Shape at its
  Depth and rate.
- The Frequency and Pitch shifters' phasors are audio-rate shifts, not LFOs: they stay their own.

## 2. In the Visual step

- **Every effect gets a device module in the Visual step** with nothing to build: its Panel 2D comes
  from its screen (MDS "Where a module lives", §13).
- **Declare its `scene`** from the visual design standard's group table: a filter or an EQ offers
  `brightness`, a saturator or a crusher `grit`, a reverb `space`. A reverb also sets
  `wetExport: true`: its scene reads a meter on the wet path. An effect no group covers (a
  compressor, a delay) declares `scene: null`: its Panel 2D is its picture.

## 3. On a Moon, on a World

- **A Moon is a parallel return**: whatever an effect there passes dry is heard twice, once on the
  World side and once on the Moon's. So **an effect with the standard Dry/wet (`mix`) starts at
  100 % on a Moon**: when the Studio adds one to a Moon, or moves one there, it writes `mix: 100`
  into the slot; moved off a Moon, `mix` goes back to its default if it still reads 100. A Studio
  rule keyed on the Output section's `mix`, so no manifest line per module; the player can still
  turn it down.
- **A World is an insert, and an effect is heard as soon as it is added** (Bruna, 2026-10-07): an
  effect whose Dry/wet rests at 0 % in its manifest (the Reverb, the Delay, the Chorus, the Flanger,
  the Phaser, the Frequency shifter) **starts at 50 % on a World**. The same Studio rule as the
  Moon's (`placementParams`, `sections.ts`): it writes `mix: 50` into the slot when the module is
  added to a World, so the manifest default, the .dsp and a Star stay at 0 %. An effect that rests at
  100 % with neutral controls (the Saturator, the Compressor) is not touched: its bypass is its
  controls, not its Dry/wet.
- A module without Dry/wet that must still turn wet on a Moon reads its placement through a
  `context` control (MDS §3): the One Reverb's `wetOnly` drops its dry there as the effect comes in (over Amount's first 5 %,
  `wetOnly·min(1, m/m0)`). **At Amount 0 it is a bypass on a Moon too, never a cut** (2026-10-09):
  a unit behind it in the Moon's chain must still hear the signal; the doubled dry at 0 is a parallel
  return's normal bypass.
- **A neutral setting is a bypass on a Moon, never a cut.** An effect whose engaged side still holds
  the dry (the Waveshaper: the input plus its harmonics) follows the same law as the One Reverb, on
  `Amount × Dry/wet`. The Pitch shifter's dry follows the unit: it passes while neither side is
  shifted. The Vibrato holds no dry once engaged and both sides engage together, so it has no context
  control: its own crossfade to the dry at Depth 0 is the bypass. The Flanger and the Frequency shifter
  leave the band under their Low cut out of a Moon's return only while Dry/wet is above 0 % (a glided
  switch: a held blend of the input and its high band would notch at the cut); the Phaser's crossover
  is out at Dry/wet 0 % once it has left through 20 Hz. In all three the band is back about 0.2 s
  after the knob is turned to 0 (the knob's own smoothing, then the switch).
  `tests/audio/modules/moonCatalog.test.ts` holds every effect in the catalog to this.
- **A Utility alone on a Moon returns a copy of the send** (it has no Dry/wet and no context control:
  a `wetOnly` would silence the return when it follows a reverb there, whose output *is* the wet). At
  its defaults that doubles the World, about +6 dB on a correlated sound; a parallel mono'd or
  bass-mono'd copy is a real use, and after a reverb it shapes the return. Proposed, not yet decided.
- **The Moon's send at 0 keeps the tail**: it stops what goes in, and the return stays connected, so
  a reverb rings out. An empty Moon still returns nothing. Bypass (MDS §6.1) cuts a tail like any
  slot's: Freeze or the send keep it.

