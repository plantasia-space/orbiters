# Module Design Standard (MDS)

A common structure for building the modules that go into an Orbiter's racks: instruments,
generators, MIDI effects and audio effects (the sound rack), and the scene modules of the visual rack. It is the v2 successor of the Effect Design Standard (EDS). Follow it every
time you create or change a module. If a module can't follow it, fix the standard first rather than
working around it.

**The general standard and one per category.** This file is what every module follows, whatever
it is. What is true of one category alone lives in that category's standard, next to its modules,
and adds to this one (never contradicts it):
- the [instruments standard](instruments/STANDARD.md) (`kind: 'instrument'`): head instruments, the host renderer, what a `notes` instrument
  must have, how its keys are named;
- the [MIDI effects standard](midi-effects/STANDARD.md) (`kind: 'generator'` and `'midi'`): the note lanes, patterns, taps, rooms, bypass and the
  Orbiter's tonality;
- the [audio effects standard](audio-effects/STANDARD.md) (`kind: 'effect'`): the Output section and the One family.

A rule that holds for every kind belongs here; a rule for one kind belongs in its standard.

**Companion documents:**
- **The rack format** (`src/rack/`): how a dimension's racks, their slots and its axes are stored.
- **The visual design standard** (`src/visual/visual_design_standard.md`): how a module's sound
  becomes visible.
- **The module design laws** ([MODULE_DESIGN_LAWS.md](MODULE_DESIGN_LAWS.md)): how a module is drawn,
  its panel, knob sizes, screen rails and what each place holds. It is the design source; each law
  says whether it is built yet.

### Where a module lives

Every sound module sits in a slot of a dimension's sound rack, and every dimension belongs to one
body. What the dimension looks like sits beside it, in its visual rack. The record below is the
rack format's shape:

```
orbiterSession (the rack record, one schemaVersion)
├── look               ← the Orbiter's look: the Panel 2D, tied across bodies and dimensions
└── bodies: world / moon / star
    ├── routing (+ the Moon's send, the Star's mixer)   ← body-level sound
    └── dimensions: I / II / III
        ├── axes + toggles     ← shared: a mapping names a sound slot or a visual slot, by its id
        ├── sound.rack         ← sound modules, in signal order
        │   └── slot { slotId, moduleId, moduleVersion, params }
        └── visual             ← the Visual step
            ├── look?          ← this dimension's own Panel, when untied
            ├── rack           ← visual modules (3D effects), independent of the sound rack
            │   └── slot { slotId, moduleId, moduleVersion, on, params, input?, react?, stopped?, suggestedBy?, link? }
            ├── devices        ← each sound module's Panel 2D, by its slotId
            │   └── { panel: { on, show } }
            └── auto?          ← Auto visuals, stored only when off
```

- **The Visual step holds** (the visual design standard): the **Panel** (2D: theme, fonts, colours),
  whose state is the look; each sound module's **Panel 2D** (what play shows while an
  axis moves the module: its screen or its mapping line); and the dimension's **visual rack**: 3D
  effects (and the World's Ring) as independent visual modules the author adds, removes, moves and maps.
- **Nothing to build per sound module.** Every device's Panel 2D starts on · Screen (the rack format's
  default); a module without a screen (`hasScreen`) shows its mapping line instead. Its `scene` names
  the group whose visual module it **suggests**: with the dimension's Auto visuals on, adding the sound
  module adds that visual module too. Nothing ties them afterwards.
- A module's manifest says which kind of rack it belongs to: `domain: 'sound' | 'visual'` (§3). A
  sound module's format is this standard's; a visual module's is the visual design standard's.
- A sound slot and a visual slot share one model: sparse `params`, axis mappings by slot id +
  parameter key, and capabilities (§12). A visual slot's id reads `<body>.<dimension>.visual.<n>`
  (`world.I.visual.1`); no sound slot id ever ends that way.
- Slot ids read `<body>.<dimension>.sound.<n>` (`world.I.sound.1`), minted by the record and kept
  for life, so a mapping keeps naming its module when the module moves.
- Granularity is the editor's, not the storage's: the record always stores per dimension, and an
  edit that applies to a whole body copies into each of its dimensions.

---

## 0. What changed from the EDS, in one table

| EDS (Tone effects) | MDS (rack modules) |
| -- | -- |
| A module is `manifest.js` + a JS `factory.js` built on Tone | A module is **`manifest.ts` plus exactly one renderer**, filed by kind: a `.dsp` (`render: 'faust'`, one engine runs every such module), or, for an instrument only, `host.ts` (`render: 'host'`, §4.2). |
| One rack input per effect (`inputParam`, `userParamSpec`) | A module exposes **parameters**. The dimension's **axes** (x, y, z) drive them through mappings stored in the rack. |
| `valueRange` / `initialRange` / `equilibrium` / `segments` per module | Removed from the module. `min / equilibrium / max` and the curves live on the **axis mapping**. |
| "Modules" = preset-like variants inside an effect | Removed. A variant is a **preset** (a saved set of parameter values). |
| Smoothing in JS (`Tone.Signal`, `rampTo`) | Smoothing **in the `.dsp`** (`si.smoo` and similar), so the edit and play runtimes can't drift. |
| `control.mode`: `audio-param` / `hybrid` / `discrete` | Per parameter: **`reactivity: 'live' | 'structural'`** |
| `dimensionId: 'EW::I'` | Removed. Where a module sits is the rack's business. |
| Versioning: semver, `vN/` folders, `latest.js` | **Kept** (§5), plus a mandatory `migrate` on every major bump. |

What stays exactly as it was: declarative first, UI ≠ audio, one folder per version, `latest`,
authoring deprecation, and "declare only real behaviour, never no-op stubs".

---

## 1. Core principles

- **Declarative first.** A module's manifest declares its whole public surface and its renderer.
  The Studio renders its panel from the manifest generically: nothing panel-specific is hard-coded
  per module.
- **One source of truth for sound.** A module has exactly one renderer, never both:
  - `render: 'faust'`: the `.dsp` is the module. The same source compiles into the per-module unit
    for the edit runtime and the composed voice for the play runtime.
  - `render: 'host'` (instruments only, §4.2): the typed factory in `host.ts` is the module. It
    creates one unit per instrument slot, the same in both runtimes.

  Anything that shapes sound (smoothing, curves, internal compensation) lives in that renderer and
  nowhere else.
- **UI ≠ audio.** Knobs, MIDI, sensors and axes set *targets*; the renderer moves toward them
  smoothly (a `.dsp` in its source, a host unit in its own code). Never write a parameter every
  animation frame unless the renderer absorbs those writes without clicks.
- **Parameters are the surface; axes are the rack's.** A module declares what can be controlled. It
  never decides which axis controls it or how far. That belongs to the dimension's axis mappings, so
  one module can serve any dimension, any body and any preset.
- **Absent is free, bypassed is not.** A module missing from the rack at compile time costs nothing.
  A module present but set to "zero" still runs at full price.
  - Never promise "at 0 this compiles out" for a live parameter.
  - If something should cost nothing when unused, make it a **structural** parameter or a separate
    module.
- **Deterministic.** Same manifest + same renderer + same stored parameter values (and, for an
  instrument, the same transport events and playback policy) → the same sound, in both runtimes, on
  every device. In a room, every live write that changes what is heard goes through the room, or is
  refused there.
- **Versioned.** Every manifest carries a semver `version`. Stored racks and presets always load, or
  say clearly why they can't (§5).

---

## 2. File layout

Modules are sorted by **kind**, because that is what an author and a listener care about. How a
module is built (FAUST today, possibly native WebAssembly tomorrow) is an implementation detail
kept in `engines/`.

```
src/audio/modules/
  MODULE_DESIGN_STANDARD.md      // this file: what every module follows
  README.md                      // the map of this folder
  instruments/                   // kind 'instrument': generators, players, synths
    STANDARD.md                  // the instruments standard
  audio-effects/                 // kind 'effect': filters, reverbs, delays, dynamics
    STANDARD.md                  // the audio effects standard
  midi-effects/                  // kinds 'generator' and 'midi': they make or change notes
    STANDARD.md                  // the MIDI effects standard
    <module-id>/                 // e.g. audio-effects/filter/
      v1/
        manifest.ts              // MODULE_MANIFEST: the declarative "what" (§3)
        <moduleName>.dsp         // render 'faust': the "how" (§4.1)
        host.ts                  // render 'host' (instruments only): used instead of a .dsp, never beside one (§4.2)
        index.ts                 // exports the module definition (§9)
        screen.ts                // optional: the panel screen's props, a mirror of the renderer pinned to it by a test
      v2/                        // only when a breaking major ships
        manifest.ts
        <moduleName>.dsp         // exactly one of .dsp or host.ts
        migrate.ts               // REQUIRED in every major after v1 (§5)
        index.ts
      latest.ts                  // re-exports the active major
      SPEC.md                    // optional: the module's public design notes
  engines/
    faust/                       // host, compiler, and build output (generated/)
  schema.ts                      // the manifest and definition types, and their validation (§3, §10)
  sections.ts                    // standard sections every module shares (the Output group, the LFO connection)
  registry.ts                    // one active version per module id; resolves stored versions (§5)
  capabilities.ts                // every parameter in one line of words for agents (§12)
  panel.ts                       // the Studio panel's props, from the definition alone (§1)
```

**Everything here is TypeScript**, tests included; the only JavaScript is the FAUST build's output in
`engines/faust/generated/`, each file with its `.d.ts`. `tests/audio/modules/typescriptOnly.test.ts`
fails on any other `.js` under `src/audio/modules/`, `src/rack/` or their tests. ESLint lints the
TypeScript too (typescript-eslint), including the rule against Tone's module-scope singletons.

**Next door, not in here:**
- `src/rack/` is the stored rack format. It never imports a module; it asks the registry for each
  module's kind.

**The FAUST build** (`npm run faust:build`) collects every `<kind>/<module>/v<N>/*.dsp` and writes
the artifacts into `engines/faust/generated/` and the block diagrams into `docs/faust-diagrams/`. `.dsp` file names must be unique across all
modules. Host-rendered modules are not build inputs.

**Why the renderer sits beside its manifest:** a version folder is then the whole module at that
version. Keeping an old major is keeping its folder, and deleting one removes nothing else.

**Host-rendered instruments** ship `host.ts` in place of a `.dsp`, only on the conditions of the
[instruments standard](instruments/STANDARD.md) §2.1.

**The one exception to "no per-module JS":** the throwaway `faustTestGain` keeps a `legacyRack.ts`
that wears the module as an old Tone-rack effect, so the FAUST harness can run until the edit runtime
builds voices from the rack description. It is derived from the manifest and dies with the module.

---

## 3. The manifest

The manifest is the declarative "what", with no logic. Everything the Studio panel, the validator,
the axis mapper and the compiler need comes from here.

```ts
// src/audio/modules/audio-effects/filter/v1/manifest.ts
import { freezeManifest, type ModuleManifest } from '../../../schema';

// One literal, checked against the manifest type (a misspelled or mistyped field fails tsc), then
// frozen all the way down.
export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.filter',                 // stable forever; stored in every rack slot as moduleId
  version: '1.0.0',                // semver; stored as moduleVersion (§5)
  domain: 'sound',                 // which rack it goes in: 'sound' | 'visual' (see "Where a module lives")
  kind: 'effect',                  // 'generator' | 'midi' | 'instrument' | 'effect' (drives sound rack legality; no other kinds)
  type: 'Multimode filter',        // the real type, always shown
  label: 'Veil',                   // optional fantasy name, shown beside the type

  groups: [                       // display order
    {
      id: 'tone',
      caption: 'Tone',
      // optional enum: icon toggles at the top of the group
      enum: {
        param: 'mode',
        options: [
          { value: 'lowpass', icon: 'lp', caption: 'Low-pass' },
          { value: 'highpass', icon: 'hp', caption: 'High-pass' },
          { value: 'bandpass', icon: 'bp', caption: 'Band-pass' },
        ],
      },
      params: [
        {
          key: 'cutoff',             // stored in slot.params and named by axis mappings; never a FAUST path
          caption: 'Cutoff',
          unit: 'Hz',
          type: 'float',             // 'float' | 'int' | 'enum' | 'text'
          min: 20, max: 20000, default: 1200,
          step: 1, precision: 0,
          curve: 'exp',              // the parameter's natural domain: 'lin' | 'exp' | 'log' | 'symlog'
          display: null,             // optional formatter id, e.g. 'pan-lcr', 'db', 'ms'
          reactivity: 'live',        // 'live' = runs in the unit, axis-mappable
          description: 'Where the filter bites.',  // optional: one line for describe() (§12)
        },
        {
          key: 'mode',
          caption: 'Mode',
          type: 'enum', default: 'lowpass',
          reactivity: 'structural',  // 'structural' = recompiles the voice, never axis-mappable
        },
      ],
    },
  ],

  scene: 'brightness',             // the scene group whose visual module it suggests, or null
  wetExport: false,                // true when that group's modules export a wet meter (space)

  render: 'faust',                 // 'faust' | 'host' (instruments only): exactly one renderer (§4)
  dsp: {                           // render 'faust' only
    file: 'filter.dsp',
    // param key → the control's label inside the .dsp. The compiler adds the per-slot group
    // prefix; a manifest never contains a full compiled path.
    controls: { cutoff: 'cutoff', mode: 'mode' },
  },
  // optional, render 'faust' only: .dsp controls the engine sets from where the slot sits (below)
  // context: [{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }],
} satisfies ModuleManifest);
```

**Rules:**
- **Every parameter has a `default`.** The rack stores only what the author changed, so the manifest
  default *is* the value everywhere else.
- **`key`s are forever within a major version.** Renaming or removing one is a breaking change (§5).
- **`live` parameters** are axis-mappable. A new mapping starts at the parameter's `mapping`
  suggestion (§3.1); any field it leaves out falls back to `min → default → max` with `lin` curves.
- **Every `live` parameter carries a `mapping`** (§3.1). The SPEC proposes it, the manifest
  transcribes it.
- **`structural` parameters** (enum modes of three or more options, buffer sizes, anything that
  changes the DSP graph; never an on/off switch, §6.1) are never mappable. They change on explicit
  edits only.
- **Types.** `float` and `int` need `min < max`, a `default` between them and an optional `step`
  above 0; an `int`'s values are all whole numbers. `exp` and `log` curves need `min > 0`.
  `symlog` (a symmetric log about 0, for a range across or from 0: a frequency shift's ±5 kHz) needs
  a `knee` in the parameter's unit instead; its knob is fine within the knee and measures its detent
  and marks along the turn. It is a parameter curve only, never a mapping's.
- **`enum` parameters** take their options from their group's `enum` (one per group), and their
  `default` is one of them. They carry no `min`, `max`, `step` or `curve`, and are never
  axis-mapped, even when `live`. Each option shows an `icon` (a shared glyph), a short `text`, or
  both: a numeric mode shows its glyph and its number (Slope: the curve and "24").
- **`domain`** says which of a dimension's racks the module belongs to. This format is the sound
  modules' (the kinds below and the `.dsp`); `validateManifest` refuses `'visual'`, and a scene module
  validates with its own format (`src/visual/modules/schema.ts`, the visual design standard).
- **`bodies`** (optional, absent = every body) lists the bodies a module is offered on, each once,
  known ones only: `bodies: ['world', 'star']` keeps the Limiter off a Moon (its look-ahead would comb
  with the World). The picker leaves it out there, an add or a replace there is refused (`wrongBody`,
  with why), and a stored rack that has one there anyway loads it **bypassed**, never dropped
  (`offeredOn`, `notOfferedWords` in `schema.ts`). The module's rule, never a Studio special case.
- **`scene`** is the scene group (`SCENE_GROUPS`, from the visual design standard's group table) whose
  visual module the module suggests (Auto visuals), or `null`. An audio device's only (an instrument or an
  effect); pick the group by what the module *is* (a filter is `brightness` whatever it is called).
  **`wetExport`** is `true` exactly when that group's modules export a wet meter (`space`);
  the validator refuses it otherwise. Declare the group even before a visual module of it exists: it is
  suggested once one does.
- **`kind`** must be accurate. The sound rack's legality rules depend on it:
  - instruments go only in the World's first stage, one in each of its dimensions (instruments
    standard §1);
  - a generator and MIDI effects go only before a `notes` instrument, the generator first: a World
    head runs `[generator] → MIDI effects → instrument → up to three effects` (MIDI effects
    standard §1);
  - the Moon and the Star take effects only;
  - a sound rack holds at most three **audio effects** and eleven **MIDI effects**; the generator and
    the instrument don't count against either;
  - every World and Moon rack ends with its one **Channel** (§4.5), which counts against nothing and
    can't be removed, moved or bypassed; a Star rack holds none;
  - a Star rack may hold one **Body axes** (§4.5), at its head, which counts against nothing;
  - the Star's dimension I runs first and alone: it shows the Main mix, which is ahead of every Star
    dimension.
- **`render`** is required: `'faust'`, `'host'` (instruments), `'player'` (generators) or `'engine'` (effects, §4.5).
  - `'faust'` needs the manifest's `dsp` and a compiled artifact in the definition.
  - `'host'` needs `kind: 'instrument'`, has no manifest `dsp`, and needs the host factory in the
    definition (§9).
- **A host manifest is still complete.** Every value that is stored, shown, mapped, toggled or set
  by a capability is a manifest parameter. The backend that runs, decoded audio, device policy, room
  authority, the transport's position and lock state are runtime facts, never parameters.
- **Requirements and locks are different things.** A host factory's pure `requirement(values)`
  says what the stored values need before the playback policy is chosen. A running unit's `locks()`
  says what the backend that actually started can do. A requirement never claims that start-up
  succeeded.
- **There are only four kinds.** The Star's mixer is a fixed part of the Star (`STAR_MIXER` in
  `src/rack/constants.ts`), not a module, and the Star's main sound rack is ordinary effects.
- **Each parameter gets the control that fits it** (`control`, default `'knob'`), not the habit:
  `'knob'` for continuous sweeps, `'stepped'` (a knob with a dot per position) for up to 32
  positions, `'box'` (a number box) for long discrete ranges and set-and-forget values,
  `'slider'` / `'vslider'` for levels, `'knob-s'` (the small knob) for the Output section, `'keys'`
  (one octave of Keys showing a scale) for an int 12-bit mask of semitones above a root (the
  definition's `keys` says what it shows; editable, a press flips a note, never the root). An enum
  has no control: it is its group's buttons.
- **Displays** (`display`) read a value their way: `'db'` and `'signed'` ("+5 st", a true minus),
  `'percent'`, `'hz'`, `'note'` (a MIDI note, C3 = 60: "C-2" … "G8") and `'pitch-class'` ("C" … "B").
- **`when`** shows a control only while enums of the module hold some of their options. With a
  `slot` its place is kept (Pitch's two Transpose knobs); without one the control frees its place
  (Scale's Root while it follows). A group enum takes a `when` too, and `cols` (its buttons in a
  grid, Snap's 2 × 2) and, as a menu, `maxRows` (the list scrolls after them).
- **`mappable: false`** keeps a live parameter off the axes when it has no "off" and wraps round
  (Scale's Root); it suggests no mapping.
- **`stack: true`** puts a group's controls in one knob-wide column (a stepped knob over a number
  box), so a compact group stays one knob wide.
- **Effects end with the standard Output section; the One family skips it.** See the
  [audio effects standard](audio-effects/STANDARD.md) §1.
- **A module has no LFO of its own: it reads one of the Orbiter's nine** (the bank, 1cX … 3cZ: one label everywhere).
  The standard LFO section sits beside Output in `sections.ts`: `lfoGroup({ own, hero })` (one tab,
  its hexagon the connection's on/off) or `lfoConnection({ prefix, title })` for a page of a larger
  group (an instrument's two). Its tab names the slot, then the bank LFO plugged into it (`LFO 1 · 1cX`, one-slot `LFO · 1cX`): the slot ("LFO 1") and the LFO ("1cX", as its input menu and the Cosmic hexagon name it) are two things, never mixed. Only a module picks an LFO: a World axis has no input, its Cosmic column IS its own LFO (dimension I's Y = 1cY), mapped directly. A matrix's LFO column does the same (`lfoSource(value, name, prefix)`). Its parameters are the connection's: `<prefix>Input`
  (which LFO, live, never axis-mapped; a new slot reads its place's: dimension n, X, then Y)
  and `<prefix>On`. **Only the LFOs of the dimensions that exist are on offer** (the dimensions of the Orbiter's
  body with the most, World, Moon or Star; all of one dimension: 1cX, 1cY, 1cZ). A stored input on a dimension that doesn't exist is never rewritten: the
  connection reads its place's LFO until that dimension exists again, in the panel, the screen and
  the unit alike (`effectiveInput` in `lfoBankModel.ts`, `readInput` / `heardValue` in `sections.ts`). The LFO's rate in, rate, Shape and Depth are shown in place as `bank:` keys and
  turn that LFO for every axis and module reading it; the module keeps its own Amount (after the
  LFO's Depth) and its extras (Spread, Phase, Spin). In the .dsp an instrument reads `syn.bank(input)`
  and an effect the no-jump form `syn.glide` / `syn.glideAt` (§4.1, `ps_synth.lib`). What stays a
  module's own: a One module's fixed rates (`syn.glideHz`, `syn.glideBeats`) and the fixed 5.5 Hz
  Vibrato of the instruments (a wheel's gesture, not an LFO section).
- **`fold: true`** makes a group fold to a 34 px column, folded at first, for controls an author
  reaches for less often (Granular's included player). The column keeps the axis letters of its
  mapped controls, so a mapping is never hidden.
- **`envelope: { stages: [attack, decay, sustain, release], curves: [attack, decay, release] }`**
  draws four of a group's live number parameters as an ADSR envelope (the design library's
  `ModuleEnvelope`) above its knobs (`place: 'side'` beside them). They stay ordinary parameters:
  each keeps its default, its mapping and its number box. A time stage with `curve: 'exp'` travels
  on its log scale. **Every envelope has its curves** (the validator refuses one without): three
  live % parameters, −100 … 100, default 0 (straight, so a new envelope sounds as before), from
  `instruments/synthEnvelope.ts` `envelopeCurves()`. + is fast at the start, − slow. The panel
  draws each as a hollow handle in the middle of its segment (drag across to bend, double-click to
  straighten, filled once bent); the engine plays them with `ps_synth.lib` `adsr` (never
  `en.adsr`), the same quadratic as the lib's `curveShape`, so what you see is what sounds.
- **`width`** fixes a group's width in px when its contents shouldn't set it (room for a hint), and
  the definition's **`hints`** give a group one short line under its choices while it returns text
  (the Subtractive Synth's Mod wheel on LFO).
- **A `text` parameter** is a short string the author writes (a kit pad's name, `maxLength` 1 … 64):
  live, stored in `slot.params` and carried by presets, a capability like any parameter, never on
  an axis or a toggle, no `.dsp` control; an empty value reads as its `default` (`textValue`).
- **A structural number parameter** (an instrument's voice count) locks with its padlock while a
  voice plays, as a structural choice does.
- **`assets`** names what a module plays besides its parameters: an id of content kept elsewhere,
  never a URL, so moving storage never touches a saved rack. Each is `{ key, kind, caption,
  default }` (kinds: `sampleInstrument`, `builtin:<library>/<instrument>`). The rack slot stores
  them sparse in `slot.assets` by key, beside `params` (absent = the default); an asset is never on
  an axis or a toggle and never play state; a preset carries it. An instrument only. The Sampler's
  `instrument` is the first: its panel header shows it as a button (the design library's
  `ModulePanel` `asset`), its list is `InstrumentPicker`, and the voice loads it into the running
  unit (instruments standard §3.7).
- **Placement and `context`.** Where a slot sits is its **placement** (`Placement` in `schema.ts`):
  its `body` (`world` · `moon` · `star`), its `dimension` (`I` · `II` · `III`), its `stage` in the
  body's routing (0 … stages − 1, stages run in series), the `stageWidth` of that stage (1 in series,
  2–3 in parallel, each fed at 1/n). The
  engine derives it from the rack and the routing it wires (`modules/placement.ts`); it is **never
  stored**. A module whose sound depends on it declares **context controls**: `context: [{ key,
  from, values }]`, each a `.dsp` control the engine sets from one placement field (`values` maps the
  field's value, as text, to what the control receives; a value it doesn't name sends 0). They are
  **not parameters**: no group, panel, `slot.params`, capability, axis, toggle or preset, and a
  context key is never a parameter key. The engine writes them when a unit is built and again
  whenever the placement can have changed (a slot moved, a routing rewired); the
  `.dsp` glides them like a switch (§6.1). The One Reverb's `wetOnly` is the first. The Studio reads
  the placement too (the Moon rule of the audio effects standard), and a screen gets the `body`
  through its panel context.
- **Monitor controls** (`monitor: true` on a parameter): a switch for listening while you set
  something, never part of the sound you keep: a Utility's Audition (only what Bass mono keeps in the
  middle) and its Solo M / Solo S. Unlike a context control it **is** a parameter (a group, a `.dsp`
  control, a panel button, a tooltip), but the Studio sets it on the **running unit only**
  (`modules.setMonitor`): never in `slot.params` (`rack.setModuleParam` refuses it), a preset (dropped on
  apply), an axis or a toggle (never mappable or toggleable), and never in an export. So it is off on
  every load: an Orbiter saved while auditioning still plays its whole sound. The voice keeps it on its
  slot while the rack hands the chain again, forgets it when the slot goes or another module takes
  its place, and puts every monitor back to rest when the Studio's modules close (`modules.clearMonitors`). Live, its default the neutral value, no `mapping`. A module whose monitor turns its sound
  into something partial says so in the tooltip ("Not saved").
- **`when` shows a control while each named enum holds one of its values; a list of such conditions
  shows it while any one holds** (the Utility's Bass mono: in Mid/Side, or in Stereo with two
  channels and Mono off). A control that can't act in the current setting is hidden this way, never
  greyed.
- **`modeGrid: n` on a group** lays its switches in n equal columns filling the group (the design
  library's `ModulePanel` `modeGrid`): a set of buttons takes a cell per option, a toggle or a menu
  one, and a hidden switch frees its cells.
- **The panel's groups sit in one row and never wrap**, on a phone too: a module wider than the
  panel scales down to fit. Keep a module to three groups so it reads at 340 px unscaled; a folded
  group doesn't count.

---

### 3.1 The suggested mapping

A parameter's `mapping` is where an axis mapping of it starts, so a new mapping already sounds
right before anyone shapes it:

```ts
mapping: { min, equilibrium, max, curveLow, curveHigh }   // any field may be left out
```

An axis runs from −180° (`min`) through 0° at rest (`equilibrium`) to +180° (`max`). The values sit
inside the parameter's range; they may run either way, and both ends may sit on the same side of
the equilibrium.

- **At rest, no effect.** `equilibrium` is where the parameter does nothing: a drive at 0 dB, a
  resolution at 24 bit, a resonance or a dry/wet at 0, a low-pass open at 20 kHz, a high-pass at
  20 Hz, a gain at 0 dB. So mapping a parameter never changes the sound until the axis moves.
- **Each side its own.** −180° and +180° do something different, even slightly: a milder and a
  harsher crush (`8 ← 24 → 3` bit), a small and a big drive (`12 ← 0 → 36` dB), a cut and a boost
  of different sizes (`−9 ← 0 → +12` dB). Never mirror one side on the other.
- **No "off" value** (a rate, a time, an EQ band's frequency or Q: they matter only once something
  else is up): rest on the default and move around it, again differently each way.
- **Curves follow the ear.** The mapping moves the parameter in its own unit (Hz, dB, bits), so a
  frequency, rate or time needs `exp` or `log` to sweep evenly. `curveLow` shapes `min → equilibrium`
  and `curveHigh` shapes `equilibrium → max`. Moving away from the equilibrium, `exp` on the low half
  and `log` on the high half change fast first; the other way round, slow first.
- **When an enum changes what "no effect" is** (a cutoff: open at the top on a low-pass, at the
  bottom on a high-pass), `byOption` lays per-option fields over the others. The option is the
  slot's value when the mapping is made:

```ts
mapping: {
  min: 150, max: 3000, curveLow: 'exp', curveHigh: 'exp',     // band-pass, notch: rest on the default
  byOption: {
    param: 'type',
    options: {
      lp: { min: 400, equilibrium: 20000, max: 80, curveLow: 'exp', curveHigh: 'log' },
      hp: { min: 150, equilibrium: 20, max: 2000, curveLow: 'log', curveHigh: 'exp' },
    },
  },
},
```

- **The standard Output section** brings its own: Dry/wet `50 ← 0 → 100` %, Level `−12 ← 0 → +6` dB.
  A module that puts another parameter in Dry/wet's place gives it its own `mapping`.
- **In the SPEC,** the parameter table has a *mapping* column: `min ← equilibrium → max` and the
  two curves, with a word on what each side does.

---

## 4. Renderers

Every module has exactly one renderer, chosen by its manifest's `render`.

### 4.1 The `.dsp` (`render: 'faust'`)

- **Label every control with its param key.** For example
  `hslider("cutoff", 1200, 20, 20000, 1)`, with `min`, `max`, `default` and `step` equal to the
  manifest's. An `enum` parameter is a numeric control holding the option's index
  (`0 … options − 1`, step 1, the default option's index as init). A mismatch fails validation (§10).
- **Smooth in the source.** Put `si.smoo` or an equivalent on every `live` control that would click.
  The host never smooths; both runtimes inherit the DSP's smoothing, so they can't drift.
  In float32, `si.smoo` stalls about 1e-4 short of its target, so a control that promises an
  exact value (a mix at exactly 100 %, a gain at exactly 0) snaps to its target once within
  0.1 % (see `bitcrusher.dsp`).
- **No math calls in the per-sample loop.** WebAssembly has no `pow`, `exp`, `log`, `tan`, `tanh` or
  `sin`: each one is a call out to JavaScript, and per sample they dominate a module's cost. FAUST
  works out anything that depends only on controls once per block, so smooth the *result*, not the
  control: `hslider(…) : ba.db2linear : -(1) : si.smoo : +(1)` (the offset from unity starts at 0,
  so the default stays exact), or a coefficient like `tan(…) : si.smoo`. FAUST also rewrites
  `x * x` as `pow(x, 2)`; write a per-sample square as `x * max(x, lowerBound)`. Saturate with a
  rational curve rather than `ma.tanh`. A log or exp that must run per sample (a compressor's gain
  computer) uses `ps_mixbus.lib`'s `lin2db` / `db2lin`, arithmetic only. The `filters`,
  `bitcrusher` and `compressor` sources show these, and the audio benchmark
  (`npm run bench:audio`) shows what they save.
- **The parameter's curve belongs to the DSP.** If `cutoff` is exponential, the `.dsp` receives Hz
  and works in Hz. The axis mapping's curves only shape how an axis travels between
  `min / equilibrium / max`.
- **An LFO is the bank's, read from `ps_synth.lib`.** The nine definitions reach every unit as hidden
  `[ps_lfo:<i>.<field>]` controls the musical-time feed writes (never parameters). An instrument
  reads `syn.bank(lfoInput)`: lands on the transport at Play or a jump, as its notes do. An effect
  reads the no-jump form: `syn.glide(lfoInput)` gives one phasor pulled onto where the LFO is (τ
  0.25 s, never past ±½ of its speed, landed only on the unit's first sample) and
  `syn.glideAt(lfoInput, phase, cycle, speed)` its Shape at its Depth, so a Play, a seek or a new
  rate bends a delay time or a gain, never jumps it. A second reader (a Spread, a Phase) is `trail`,
  a speed that must stay the LFO's own (the Multimode's Spin) `glideRate`. Pass these signals on
  wires (`trackOf`, `glideAtOf`): a definition passed as an argument is copied at every use and the
  compile takes minutes. A swept delay read goes through the line's slew (`psmd.lineN`,
  `psch.line`): it never runs backwards.
- **Channel convention:**
  - effects are stereo in, stereo out;
  - instruments are 0 in, stereo out;
  - generators and MIDI effects are note lanes in, note lanes out; a notes instrument is lanes in,
    stereo out (MIDI effects standard §1).
- **Headroom and levels** follow the engine's gain rail. A module doesn't add its own output trim
  unless the SPEC asks for one.
- **Keep the source composable.** No global state, and no assumptions about being the only unit in
  the program: modules are composed per slot.
- Put `declare name` and `declare version` in the source, and keep the version equal to the
  manifest's.

### 4.2 The host renderer (`render: 'host'`, instruments only)

Moved to the [instruments standard](instruments/STANDARD.md) §2.2.

### 4.3 Head instruments: the World generates

Moved to the [instruments standard](instruments/STANDARD.md) §1.

### 4.4 Notes

Notes are processed at audio rate, never as main-thread data. The rules moved to the category
standards:
- the lanes, the composer, the note layer's players, the lane budget, patterns, seeded randomness,
  the engine's tagged controls, taps, rooms and bypass: the [MIDI effects standard](midi-effects/STANDARD.md);
- what a `notes` instrument must have (FAUST's names, the notes kit, the mod wheel, modulators, the
  cost budget per note voice, stealing, its room exceptions): the [instruments standard](instruments/STANDARD.md) §3.

### 4.5 The engine's own gains (`render: 'engine'`, effects only)

An effect whose sound must leave the chain, the **Channel**, has no `.dsp`: the engine wires it in
Web Audio gains after the dimension's chain (`audio/dimensionStrip.ts`). One module, two faces, as the
panel context's `body` decides: the **World channel** (Level, Solo, a send per Moon dimension that is
on, Pre/Post), its sends out to each Moon dimension whatever its stage (`mainBus.ts`); the **Moon
channel** (Level, Pan, Solo), closing each Moon dimension's stage in the bus, its Solo the World's rule
inside the Moon (a soloed earlier dimension returns by `moonDirect`). It is a module everywhere else:
its values are `slot.params`, the panel draws it from its manifest, axes, toggles and capabilities reach
it like any slot's; `moduleInserts` skips it, and a Moon dimension holding only its Channel counts as
empty. The rack keeps exactly one last in each World and Moon dimension (`CHANNEL_SLOT`); the Studio
refuses to remove, move or bypass it and hides its power button. Where its controls show, its group
title and its panel name ("World channel", "Moon channel") follow the context (`placed`, `titles`,
`named`: `body`, `moonDimensions`).

**Body axes** (`BODY_AXES_SLOT`) is the other engine-rendered module, and makes no sound at all: a Star
dimension's knob for each axis of every World and Moon dimension that is on, so that dimension's X Y Z
can drive them (a Star mapping onto `world.I` / `moon.II`, parameter `x|y|z`). Its manifest lists all
eighteen knobs; the drawer shows those of the dimensions that are on. A knob reads and turns the axis
where the voice keeps it, so the slot stores nothing. One at most per Star dimension, at its head; taken
out, its dimension's mappings onto the bodies' axes go with it. No power, no meter, no preset.

---

## 5. Versioning and up-versioning

This keeps the EDS rules, adapted to modules.

- **Semver on every manifest.** A change to `scene` or `wetExport` bumps nothing: neither touches
  the sound or a stored value.
  - `PATCH`: bug fix, same sound intent.
  - `MINOR`: additive and backward compatible. New parameters may be added, each with a `default`.
    None are removed, renamed or rescaled.
  - `MAJOR`: anything that breaks stored values, whether a parameter is renamed, removed or
    rescaled, or its meaning changes.
- **Storage.** Every rack slot persists `moduleId` and `moduleVersion`, and so does every module
  preset.
- **Loading** (`registry.ts`):
  - An exact or **same-major** version resolves to the active version: `exact`, `upgraded` (older),
    or `newer` (a later minor than this build knows; it loads and its extra values stay in the slot).
  - An **older major** runs the new major's `migrate` and reports `migrated`. A `migrate` that
    throws leaves the module missing, with the reason.
  - With **no path** (unknown id, or a newer major than this build knows), the module is reported
    missing. The Studio shows it clearly, and it is never dropped silently. A missing or `null`
    version counts as unknown.
- **Shipping a change:**
  - **Patch or minor:** bump `version` in `vN/manifest.ts` and the `.dsp` `declare`. Keep `latest.ts`
    where it is.
  - **Major:** add `v(N+1)/` with manifest, `.dsp`, `index.ts` and a **required**
    `migrate.ts`, then point `latest.ts` at it. There is no down-convert.
- **`migrate(params, fromVersion) → { params, renames }`** rewrites the stored values. `renames` maps
  old keys to new ones so the rack can rewrite the axis mappings that name them. A mapping to a
  parameter that no longer exists is dropped, and the Studio says so.
- **One exception, while no Orbiter is released:** a change that removes keys may ship as a minor bump
  in place, the removed keys dropped, with no new major folder and no `migrate` (the move of every
  module's own LFO onto the Orbiter's bank did this: stored racks keep the old keys, unread).
- **Keep old major folders** as long as stored racks or presets may reference them. Remove a folder
  only after every stored record has moved forward, either by being re-saved or by a backend pass.
- **Saves always write the active version.** Loading an upgraded or migrated module marks the rack
  as changed, so records move forward on their next save.
- **Compiled audio** is keyed by the migrated rack plus the FAUST version and compile flags. An
  upgrade invalidates the cache instead of mixing old and new.

### Authoring deprecation

This is kept from the EDS unchanged: version compatibility and authoring visibility are separate
concerns.

- A deprecated module **must still load** for existing Orbiters and presets.
- It **must not** appear in pickers for new slots.
- If an Orbiter already uses it, the Studio **may** show it as a "Legacy" option in that slot so the
  Orbiter stays editable.
- Mark it in the definition with `authoring: { deprecated: true, legacyLabel: 'Legacy' }`.
- Deprecation alone never requires a major bump.

---

## 6. Parameters and axes

- **How a mapping reaches a parameter.** A dimension's x / y / z axes each hold an ordered list of
  mappings `{ module: slotId, parameter: key, min, equilibrium, max, curveLow, curveHigh }`.
  - At the axis value `0.5`, the parameter sits at `equilibrium`.
  - `0 → 0.5` travels `min → equilibrium`, shaped by `curveLow`.
  - `0.5 → 1` travels `equilibrium → max`, shaped by `curveHigh`.
- **`equilibrium` must be the parameter's true neutral point for that mapping** (EDS rule, kept):
  where it has no effect (§3.1). Both ends may sit on the same side of it (a drive adds either way).
- **One parameter, at most one axis.** Within a body, a parameter can't be claimed twice. The Studio
  refuses a second claim, or offers to move it.
- **Only `live` parameters** can be mapped.
- **A module never declares mappings.** There are no built-in axis presets inside a module. A useful
  starting mapping is a **body preset**. A parameter's `mapping` (§3.1) only suggests how it
  responds once someone maps it; it never picks an axis.

### 6.1 Switches and toggles

A toggle is the on/off counterpart of an axis: one press flips a set of switches.

- **What a toggle can drive.** Two kinds of switch are toggle-mappable:
  - an `enum` parameter with **exactly two options** (off and on) and **`reactivity: 'live'`**;
  - a module's **bypass** (its power), named `bypass` in a toggle mapping: toggle on takes the module
    out of its rack. No parameter may use the key `bypass`.
- **A toggle-mappable switch must be live.** What it switches keeps running either way, and the
  change is click-free: a short crossfade or gate in the `.dsp` (§4), never a recompile. A
  `structural` switch can't be mapped to a toggle.
- **Every on/off switch of a module is live, so every one is toggle-mappable.** A band's on, an
  LFO or envelope's on, a two-way choice of slope, circuit or character: each is a two-option
  `enum` with `reactivity: 'live'`, and its `.dsp` runs both sides and glides from one to the other
  (a 5 ms one-pole, `si.smooth(ba.tau2pole(0.005))`, snapped to its end where an exact value is
  promised). Never a structural switch, never a `select2` that steps. The tests hold every module in
  the catalog to this.
- **One exception: an optional section's own switch.** A section that must cost nothing while off
  (Axis Notes' Random) is switched by a structural two-option `enum` that is a **program constant**
  (`program: { constant, values }`, §1 "absent is free"): off, its code is not in the composed program
  at all. Turning it on rebuilds the head, so it is not toggle-mappable; the controls inside it follow
  this section. A section the host plays rather than the .dsp (Axis Notes' Expression) needs no
  exception: its switch is live and its values are `host` ones (below), so off simply writes nothing.
- **What a player touches is live; a choice made only in the editor panel is built in or out.**
  Anything a player can touch while playing (a screen control, an axis, a toggle) is live: the
  program reads it and it costs whether used or not. A choice made **only in the panel** (never
  mapped, never toggled, no screen control sets it, not a continuous value) is a structural `enum`
  that is a **program constant**: the program is built with only the chosen option, so the others
  cost nothing. A change rebuilds the head, as Voices and Unison do (ringing notes finish, held keys
  strike again); a new combination compiles in the page the first time, a release builds its own.
  A screen's double-tap reset resets knobs only, never these choices. The load meter counts only
  what is built (`moduleLoad.ts`). Anything later put on a screen or made mappable becomes live again.
  A release's recipe takes at most eight program constants a module (Unison counts): past that, the
  choices that save the least stay live.
- **`host` values** are live parameters the host plays instead of the .dsp: the definition's
  `expression` reads them and writes the instrument's engine controls (mod wheel, pressure, bend).
  They are axis-mapped, stored and carried by presets like any other, and have no .dsp control.
- **Enums with more than two options are not toggle-mappable** (for now).
- **One switch, at most one toggle**, like a parameter and an axis. The Studio refuses a second claim.
- **A switch driven by a toggle is locked on its module's panel**: the toggle owns it.
- **At rest a toggle is off**, and each switch it drives shows its panel value.
- **A mapping says which state "toggle on" sets.** The inverse is allowed: a toggle can turn a
  switch off as easily as on.

---

### 6.2 Following the Orbiter's tonality

Moved to the [MIDI effects standard](midi-effects/STANDARD.md) §9.

## 7. Defaults precedence

1. **The manifest param `default`.** This is the only place defaults live.
2. **`slot.params`** in the rack: only what the author changed. Loading a module preset copies its
   values here.
3. **Axis mappings,** at run time, move the `live` parameters they claim around the stored value.

There are no module-level `fixed` params and no `settings` layer. If a value never changes, it is a
constant in the `.dsp`.

---

## 8. Presets

A **module preset** is exactly a `slot.params` (and its `slot.assets`, when the module has any) plus
`moduleId`, `moduleVersion` and a name, in the shared preset file format. Presets follow the record's path, the same levels for both domains: a
module, a dimension's rack (sound or visual), a whole dimension (both racks and its axes), a body,
the whole record. The rack format spec describes that format.

- Loading copies values in and never links to the preset.
- A preset from an older version goes through the same `migrate` as a stored rack (§5).

---

## 9. The module definition (API contract)

`vN/index.ts` exports one definition. The registry indexes it; nothing else imports module folders
directly.

```ts
// The real types are exported from schema.ts; this is their shape.
interface DefinitionBase {
  id: string;
  version: string;
  kind: 'generator' | 'midi' | 'instrument' | 'effect';
  manifest: ModuleManifest;          // §3
  migrate?: (params, fromVersion) => { params, renames };   // required when version major > 1
  authoring?: { deprecated?: boolean; legacyLabel?: string };
  screen?(values, { bypassed?, onParamChange?, onParamCommit? }): ModuleScreenProps;  // screen.ts (§2)
  formats?: Record<string, (value: number) => string>;  // parameters that read their own way
  sides?: Record<string, (value: number) => string>;    // the word after a caption ("Low-pass")
  track?: boolean;  // its screen draws the voice's track and the grains its unit sounds (edit runtime)
  picture?: boolean;  // its screen is a picture (scene), as a MIDI effect's
  keys?: Record<string, (values, context) => KeysView>;      // what a 'keys' control shows
  flashes?: Record<string, (values, context) => boolean>;   // a group's light after its title (Pitch's Range)
  hints?: Record<string, (values, context) => string>;      // a group's line under its choices ('' = none)
  alsoSets?: Record<string, (option, values) => values>;    // values a choice sets with it (User copies the scale shown)
  routeNote?(values, context, note): note | null;           // a MIDI effect's main-thread mirror, { key, vel } (MIDI effects standard §6)
  readings?: string[];                                       // render 'faust': bargraphs the edit runtime reads for the screen
  keymap?(values, context): Keymap;                         // a notes instrument's keys: pitches or a named kit (instruments standard §4)
}

// render 'faust': the compiled .dsp, from engines/faust/generated/ (typed by its .d.ts)
interface FaustModuleDefinition extends DefinitionBase { dsp: FaustArtifact; host?: never }

// render 'host': an instrument whose renderer is host.ts (instruments standard §2)
interface HostInstrumentDefinition extends DefinitionBase { kind: 'instrument'; host: HostInstrumentFactory; dsp?: never }

type ModuleDefinition = FaustModuleDefinition | HostInstrumentDefinition;

interface HostInstrumentFactory {
  /** Pure: what these stored values need of the playback policy, before it is chosen. */
  requirement(values: ParamValues): 'none' | 'buffered';
  /** Builds a unit from stored values: a restore, so it proposes nothing to the transport. */
  createUnit(ports: HostInstrumentPorts, values: ParamValues): InstrumentUnit;
}

interface HostInstrumentPorts {
  audio: InstrumentAudioPort;          // the audio context
  transport: InstrumentTransportPort;  // follow state, ratio, tempo, drift trim; proposeTempo (instruments standard §1)
  source: InstrumentSourcePort;        // the voice's track as the unit plays it: the backend that
                                       // actually runs, rate, direction, pitch, character, routing
}

interface InstrumentUnit {
  readonly output: AudioNode;          // after its own level, into its head dimension only
  setParam(key: string, value: ParamValue): void;
  /** Stored values for a kept unit (an undo, a document swap, a remote edit): a restore, proposes nothing. */
  restore(values: ParamValues): void;
  setBypass(bypass: number): void;     // its power: 0 playing … 1 silent, a fade
  /** Read after start-up and again after any backend swap. */
  locks(): Readonly<Record<string, { reason: string; unlock?: 'load-full-track' }>>;
  dispose(): void;
}
```

The ports expose only what an instrument needs: never the audio engine, a store, the room client
or app state.

A screen's `context` (the panel context) carries the slot's `body` (its placement, §3), so a picture
can say what changes there; a One Reverb on a Moon draws its sound hollow.

Declare only real behaviour. An optional member that is missing means "none", so never ship no-op
stubs to complete the surface.

### 9.1 Disposal: a removed unit leaves nothing running

A voice comes and goes many times in a session (a collection stage swapped, a room joined). What its
units leave behind adds up, and on a phone it lands on the audio thread. `dispose()` is final:

- **A worklet node ends, it is not only disconnected.** The browser frees an `AudioWorkletNode` only
  when its processor's `process()` returns `false` and nothing references the node. A disconnected
  node whose processor keeps returning `true` lives for the page and keeps running every block,
  WASM memory included. FAUST units end through `disposeFaustNode` (`destroy`: the runtime closes the
  port and `compute()` returns `false`); never a bare `disconnect()`. Third-party worklets need the
  same end added: the time-stretch engine gets a `dispose` through its overlay
  (`src/audio/playback/stretchOverlay.ts`), and the player calls it.
- **Callbacks come off the node first.** Until the browser collects it, the node holds whatever was
  hung on it (`port.onmessage`, `onGrains`, an update callback), and each of those holds its player
  and so the whole voice. Clear them synchronously, then end the processor.
- **Nothing a voice registers outlives it.** A listener on `window` or `document`, a subscription to a
  page-wide singleton, or a module-level variable set from a voice's setup is removed in that
  voice's dispose. Bind page listeners with the voice's `AbortSignal` (`voiceLifetime` in
  `orbitersApp.ts`). A handler kept for the whole page is a module function, never a closure made
  inside a voice's setup: a closure keeps that setup's whole scope (its engine, its world) alive.
- **Check it, don't assume it.** Tag a voice's objects, remove the voice, collect garbage and look
  for a path from a root (the recipe is in the agent notes on FAUST performance, "Leaks").

---

## 10. Validation

**At load** (`createModuleRegistry` in `registry.ts`), every definition goes through
`validateDefinition` (`schema.ts`). An invalid module is refused and reported missing, never
half-loaded. The checks:
- the manifest's schema (§3);
- the manifest names a `domain`, and today it is `sound`;
- the definition agrees with its manifest (`id`, `version`, `kind`);
- a major later than v1 has a `migrate`, and v1 has none;
- `render` is `'faust'`, `'host'`, `'player'` or `'engine'`;
- a FAUST module has the manifest's `dsp` and the definition's `dsp`, no `host`, and its compiled
  `.dsp` matches the manifest (`engines/faust/dspBinding.ts`): every param's control exists with the
  manifest's range, default and step; no control is left unbound; the `.dsp` `declare version`
  equals the manifest's; each `context` control exists in the `.dsp` (so it is bound), and no
  context key is a parameter key, names an unknown placement field or maps to a non-number;
- a host module is a sound instrument with neither manifest nor definition `dsp`, and a host factory
  with `requirement` and `createUnit`;
- a `notes` instrument has its `polyphony` and the kit of the instruments standard §3.2 (envelope, Velocity, Mono, Legato,
  Glide); `mono` and `legato` bind no .dsp control.

For FAUST modules the binding is read from the compiled artifact's own metadata, so it checks what
the unit really exposes. Host modules run contract tests on their factory and a started unit
instead: a stereo output, locks only for their own keys, a clean `dispose`. The tests run these
checks on every committed module.

**At build** (`npm run faust:build`): today it compiles and rejects duplicate `.dsp` names. Running
`validateDefinition` there too is still to come, so a mismatch fails the build rather than the
tests.

---

## 11. Checklist: creating a module

1. **SPEC first.** Write `SPEC.md` before any code: sound intent, the parameter table (key,
   caption, unit, range, default, curve, live or structural, and for each live one its suggested
   mapping `min ← equilibrium → max` with curves, §3.1; every on/off switch live, §6.1), what
   "neutral" means for each parameter,
   CPU budget, and sources or references.
2. **Scaffold** `src/audio/modules/<kind>/<id>/v1/` with `manifest.ts`, exactly one renderer
   (`<name>.dsp`, or `host.ts` for a host instrument) and `index.ts`, plus `latest.ts`. Pick the kind
   folder by what the module *is*.
3. **Manifest:** transcribe the SPEC table and set `render`. Every parameter gets a `default` and a
   `reactivity`; every live one its `mapping`.
4. **Renderer:**
   - FAUST: label controls with the param keys, match the ranges, and smooth the live ones in the
     source.
   - Host: the typed factory, a pure `requirement`, locks from the backend that actually runs,
     click-free live writes, the narrow ports only, and a complete `dispose`.
5. **Build or contract-test:** run **`npm run faust:build`** and check the generated artifact and the
   block diagram; for a host instrument, run its contract tests.
6. **Module embed:** play it at `embed.html?embed=module&module=<id>&dev=1`. This is the same
   `orbiters/modules` chain and frame the hosted `/embed/module` route uses, not a separate renderer.
   A generator or MIDI effect needs an instrument (for example `module=arpeggiator,sampler`).
   Dev-only Tone / Hits, Compact / Medium / Full and Defaults replace the retired module harness.
   Sweep every live parameter for clicks, flip every switch while it
   plays (none may click), and check neutral values and the extremes. Map each live parameter to an
   axis and turn it both ways: at rest nothing changes, and each side does what the SPEC says. A host
   instrument also goes through every transport event, a backend swap, a preferred backend that fails
   to start (its locks must then describe the backend that runs), and disposal.
7. **Register** its definition with the registry, and confirm it appears in the picker for the right rack
   (its `domain`), bodies and positions (its `kind`).
8. **Rack round-trip:** put it in a dimension's rack, map an axis to one live parameter, save and reload. The
   values and the mapping must come back identical.
9. **Head check** (instruments): run it in one, two and three parallel World head dimensions: one
   unit per head dimension, one shared transport, each output in its own dimension only, one playback
   policy, and no instrument ever assumed where the rack stores none.
10. **Measure** its cost in the audio benchmark and note it in the SPEC.
11. **Visual step:** declare its `scene` (or `null`) and, for a group that reads a meter, `wetExport`.
    Open the Visual step: its device module shows at Compact and Full, and its Panel 2D works in play
    (§13).
12. **Hints (§13):** every control the module shows has a tooltip saying what it does. Turn the
    tooltips on (More menu → Tooltips, or `t`) and hover each one, in the drawer and on its surface.
13. **User docs (§13):** its page on docs.plantasia.space is written or updated, and the feature
    inventory row points at it.

Steps 11 to 13 are the last before it ships: a module is not done, and not published, without
them.

**Changing a module later:** decide patch, minor or major using §5 *before* editing. A major means a
new folder and a `migrate.ts`, never an edit in place.

---

## 12. Capabilities: every parameter, for free

A module has no capability code. Every parameter is set through the Studio's one capability for it,
`rack.setModuleParam` (`{ body, dimension, slotId, key, value }`), which holds the value to the
manifest (range, options, monitor controls, the lane budget) for every caller alike: the Studio UI,
an agent or MCP. So a module is controllable the moment it ships.

What an agent reads about a parameter comes from the manifest alone too: `describeParam`
(`capabilities.ts`) gives its caption, range or options, unit, default and cost, plus the parameter's
own `description`, and `modules.describe` lists a module's parameters a page at a time. One tool per
parameter would be thousands of tools: an assistant's tool list is sent with every request, so it
stays small and parameters are looked up when needed.

An asset (§3) is set through `rack.setAsset`.

---

## 13. Done means: hints, user docs and the Visual step

A module leaves development with what a player needs to use it alone, from its first version. These
are the last steps of the checklist (§11, 11–13): nothing ships without them.

**The Visual step.** An instrument's or effect's device module shows in the Visual step at Compact and
Full; its Panel 2D shows it in play (Screen or Mapping) while an axis moves it; and the visual module
it suggests, when one renders its group, arrives with it while Auto visuals is on. A generator or MIDI
effect suggests none.

**Motion.** Module screens draw at one frame rate, set by the graphics tier and never by a module:
LOW / MID / HIGH = 15 / 24 / 30 fps (`src/config/performance.ts`, `pictureFrame`; the screens' feeds
are read at it, `usePictureFrameMs`). A picture that draws a periodic motion (a sweep, a pan, an LFO)
follows the real rate up to the **ceiling, fps ÷ 8** (1.9 / 3 / 3.75 Hz: about eight frames a cycle
still read as motion) and holds at the ceiling above it, so a faster rate never looks slower; above it
the picture says so (both ends of the travel shown faintly, the readout names the real rate).
`screenKit`'s `drawnPhase` does this from the unit's `lfo` reading; `motionCeilingHz` is the ceiling.
A new rate is taken up on release (`settledRate`, ~0.3 s), so dragging Rate never makes a picture
race. Motion only while sound plays; none at rest. `prefers-reduced-motion` does not hold a module
screen: its motion is a reading of the sound (like a meter), not decoration, so it stays at the
sound's own speed. Decoration (the landing's figures and drawings) slows under it instead.

**Hints.** Every control a module shows has a tooltip that says what it does, through the app's
control tooltips (the More menu's Tooltips switch; the drawer and the play UI both register with
it). A tooltip tells what the control *does*, not its name again ("Accent: the pads play, and set
steps, at full velocity", not "Accent").
- A control drawn from the manifest takes its text from the parameter's `description` (§3), so every
  parameter's `description` is written for a player: what it does, in a sentence.
- A control a module's own editor draws (pads, modes, actions, menus) carries its hint as
  `data-hint`, which the tooltips read before the control's name. Never a native `title`: the
  browser would show its own popup over the app's.
- A control that does nothing in the current mode says where it works ("Accent works in Steps,
  Tunings and Voices").

**User docs.** The module has its page under the Orbiters docs (docs.plantasia.space,
`docs/03-orbiters/`), written for a player, not a developer: what it is for, its modes or sections,
what each control does, how it maps (axes and toggles, MIDI), and what it does in a room. The
feature inventory row points at the page. A change to how a module is played updates its page in the
same change.

## 14. The screen's format: one box, 1.5 to 3:1

> The drawer's layout, the knob sizes and the screen's rails and places are laws in
> [MODULE_DESIGN_LAWS.md](MODULE_DESIGN_LAWS.md). Where this section and a law differ, the law wins.

Every module screen is drawn for one box: play's monitor box (`layoutMonitor`, `MONITOR_LIMITS`),
landscape, its width 1.5 to 3 times its height, the same box for every screen on the monitor. A screen
is designed for that box first; nothing it shows may depend on a squarer one.

**The plot.** The box less the words: the label row above and the readouts row under take 40 px
together, the plot keeps the rest. Measured with six modules on the monitor:

| Device | Box | Plot | Half width (scene units) |
|---|---|---|---|
| Phone | 359 × 135 px | 359 × 95 px | 2.0 |
| Phone, landscape | 219 × 124 px | 219 × 84 px | 1.4 |
| Tablet | 213 × 142 px | 213 × 102 px | 1.1 |
| Desktop | 374 × 145 px | 374 × 105 px | 1.9 |

So a scene (plot height 1, x from −half to half) is drawn for **half 1.1 to 2.0** with its words, and
**0.75 to 1.5** without them.

**What stays.** The picture's object (the machine the module is drawn as) keeps its size in plot
heights and stands in the middle, inside ±0.7, so it fits the narrowest box whole. It scales with the
plot's height, never with its width, and it is never stretched.

**What grows with width.** Only what runs along an axis: time (repeats, steps, a sweep's travel), a
spectrum, a rail or deck the object stands on. These reach to ±(half − 0.08) and take more marks, never
thicker ones, as the box widens.

**Readouts.** The screen's own label and readout rows: a value is never drawn inside the picture (no
numerals, no engraved words). The picture shows the value by what the object does; the readout names
it.

**Without words** (`textless`, a plot under `plotWithWords`, 64 px): the label and readouts go. The
picture alone still says the module's state: the lit accent is on the part that carries its main value
(Dry/wet, the time, the cut).

**Small** (`compact`, a box under `compactUnder`, 120 px, and any `unit` under 90 px): fine detail
(screws, ticks, ribs) is left out; parts, their tones and the accent stay.

**Cost.** Items of the same look share one path (ModuleScreen), so a screen costs one element per
look, not per part. A screen keeps to about 20 looks, paints them from the back (deck, structure, the
part that moves, the accent), builds its still geometry once per width and redraws only what moves,
on the central clock (§13, Motion).

**Generators** stand at the head of a column in their own picture, square at the box's height (135 to
145 px), the rest of the box empty; a Drum Sequencer draws its screen across the box.

**The Drum Sequencer's screen** (the lib's `DrumSequencerScreen`, in the drawer's screen column and
across play's box) is the playing beat's step grid with a control in each corner: the beats at the top
left (eight tiles, the playing one lit, the one waiting blinking; a bank switch under them turns the
page of eight), Swing's meter at the bottom left, the FX 1 and FX 2 strips down the right rail. A tap
on a cell sets or clears its hit, a tap on a voice's name mutes it. Its left rail is at least 70 px, so
the tiles stay 12 px across.

**The drawer rule.** In the drawer, every module's screen is a column left of its groups, by one rule
(`modulePanelProps` sets it for any module with a screen): no module sets its own width, a square
column, a strip above the groups or groups under its screen. The screen has no frame line: its fill
alone sets it apart.

- The screen takes the drawer's full height at every stop (Compact, Medium, Full).
- Its width is 1.5 × that height. The controls keep their room because the panel is as wide as the
  screen and its controls together: the screen never squeezes them, and is never cut back to them
  (a cut at the controls' width made Utility square and three more nearly so).
- The controls stand beside it, Output at the right end.
- The bigger the drawer, the bigger the screen, and every screen is landscape. A rule where a bigger
  drawer gives a smaller screen is wrong.

**The rails and their places.** Every screen with a figure has a rail on each side (laws 4 and 5),
by one helper, `figureBox` in `screenKit.ts`: each rail is `RAIL` (0.3 plot heights) and at least
`RAIL_MIN_PX` (60 px) wide, the figure centred between them. No screen places its figure, its number
or its meter by hand.

- **The number** (the dot digits, `screenNumeral`): at the top of the left rail, its three digits
  spanning the rail less `EDGE_PX` (8 px) on each side. Lit cells only; longer text shrinks to that
  width. It shows the module's primary (the 88 px knob), or a count, which is read-only.
- **The meter** (the half-ring needle, `screenMeter`): at the foot of the left rail, the rail's width.
  Dry/wet, or the module's second amount, or nothing. Muted ticks, the needle in the ink, the pivot
  in the accent; muted needle and pivot when the value isn't heard (dry, off).
- **The right rail:** a vertical ladder (a reading) centred in it, when the screen has one
  (`ladderX`); otherwise free.
- **The manifest names the parameter behind each place**, `screen: { topLeft, bottomLeft }`.
- **The figure** keeps its size and may run under a rail, never over a part drawn there; what runs
  along an axis (a ruler, a time line) may pass under the rails. A scattered decoration stays clear of
  the rail's parts (`clearOfRails`).
- **No rails** on screens whose graph or editor is the value, the channel tools, and FM (law 4 lists
  them).

At the drawer's stops (240 / 328 / 368 px) the screen is about 300 × 200, 435 × 290 and 500 × 330 px.
Its picture is drawn for that 1.5:1 box as for play's (figures by height, what runs along an axis
takes the width). Play keeps its own box (above).

---

## Not decided yet

- **How the Star's mixer is built.** It is decided that it is a fixed part of the Star, not a module
  kind (§3). Whether its DSP is written in this same format, as an internal module that never appears
  in a picker, is decided with the Star's main process.
