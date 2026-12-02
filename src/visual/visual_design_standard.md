# Visual design standard — the fixed sound→visual vocabulary

Companion to `src/audio/modules/MODULE_DESIGN_STANDARD.md`. That standard governs how a module
drives what it sounds like; this document governs how audio state becomes visible.

Visuals come in through the Studio's **Visual** step, driven by the same axes through the parameter
manager as sound. The first generation of effect visuals was bound to the old Tone effect rack and
was deleted with it; what stays is the vocabulary below, and the fx harness that prototyped it.

## Where visuals live: the visual rack

Each dimension of each body has a **visual rack** beside its sound rack ("Where a module lives" in
`src/audio/modules/MODULE_DESIGN_STANDARD.md`; the stored shape is the rack format's, `src/rack/`:
`dimension.visual.rack`). A 3D effect is an **independent visual module**: the author adds it, removes
it, moves it and maps it, like a sound module. It is never the half of a sound device.

| Part | What it sets | Stored as |
|---|---|---|
| **Panel** (2D) | Theme (sets fonts + colours) · title and body fonts · primary, secondary, accent C, each following the theme or its own | the look |
| **Device Panel** (2D) | One per sound module of the sound rack, in its order: on/off, then Screen or Mapping — what play shows while an axis moves the device | the device's entry, by its sound slot id |
| **Visual modules** (3D) | The dimension's visual rack: up to three modules, each with its standard head and its own knobs. The World's **Ring** is one of them | `visual.rack`, each slot by its own id |

- **The look is tied by default.** One look (the Panel) for every body and dimension; a dimension
  can untie and keep its own. The I / II / III numerals always use the tied title font.
- **A visual slot has its own id** (`<body>.<dimension>.visual.<n>`, e.g. `world.I.visual.1`). A
  mapping names it by that id, exactly as it names a sound slot; no sound slot id ever reads as one.
  The mapping leaves with the visual slot, never with a sound module.
- **It draws on its dimension's body** (the World, the Moon or the Star). A frame effect (Lo-fi)
  changes the voice's whole frame from any dimension.
- **Nothing ties a visual module to a sound module.** Removing a sound module leaves every visual
  module (and its mappings) in place, and the reverse. Edits to either rack are their own capabilities
  and undo steps (`visual.add` · `remove` · `move` · `replace` · `set` · `setAuto`).

### The standard head of every visual module

| Control | Values | Meaning |
|---|---|---|
| **On** | switch | Off costs nothing: it is not mounted. |
| **Input** (the card names it Sound input) | None · World · Moon · Star | The sound it reacts to. None: it follows its knobs and axes only. |
| **React** (the card names it Sensitivity) | 0–100 % | How much the Input's level moves what shows. 0: the Input is not read. |
| **Amount** | 0–100 % | How much of the effect. A knob of the module (`amount`), mappable. |
| **Stopped** | switch, off by default | On: it shows while nothing plays (a look). Off: the transport gates it. |

**One equation for what shows:**

```
shown = amount × (1 − react + react × level) × gate
level = the Input's level, 0…1 (0 with no Input, for a Moon the Orbiter has not, for silence)
gate  = 1 with Stopped on, else the transport, eased (in 0.12 s, out 0.4 s)
```

React 0 (or no Input): the module shows at its Amount, whatever plays. React 100 %: it shows only as
loud as its Input. The slot stores `input`, `react` and `stopped` sparsely (absent = none, 0, off).
The runtime hands a module everything but its Amount as `frame.presence`.

### The three inputs

Audio reaches a visual module through three standard inputs only: one analysis per body group, shared
by every module that listens, alive only while a mounted module with React above 0 reads it.

| Input | What it hears | Tapped at (`audio/mainBus.ts`, the taps' one owner) |
|---|---|---|
| **World** | the sum of the World's dimensions, before the Star | after the World's level, as it enters the sum |
| **Moon** | the Moon's bus | after the Moon's level and fade, as it enters the sum |
| **Star** | the main mix: everything | the bus output, as heard |

Each gives the frame the same small reading, eased, 0…1: `level`, `left`, `right` (`frame.audio`).
Never a tap per module, never a tap per sound slot. Spectrum bands (`low` · `mid` · `high`) cost a
4096-point FFT each: they are added when a module needs them, not before. A voice with no main bus
reads the World (and so the Star) at its output and no Moon; a rebuilt engine re-taps on the next frame.

### Suggested, not tied: Auto visuals

A sound module's manifest names a scene group (`scene: 'grit'`): it **suggests** that group's first
visual module. Each dimension has an **Auto visuals** switch (on by default, stored only when off):

- **On:** adding a sound module also adds the visual module it suggests to the same dimension (while
  its visual rack has room), on, at its designed look, with Input = its body's group and React at the
  module's designed value. The slot remembers the sound slot (`suggestedBy`). A later mapping of that
  sound module to an axis also maps the visual slot's Amount to the same axis, in the same undo step,
  when the slot is on and its Amount is on no axis yet.
- **Off:** nothing is added or mapped by itself.

It acts at the moment of adding and of mapping, never later: switching it on adds nothing for modules
already there. `suggestedBy` is a memory, not a tie: removing the sound module clears the field and
keeps the visual module; removing the visual module is final (a later mapping never brings it back); a
full visual rack adds nothing.

### Three kinds of visual module

| Kind | How it arrives | Where its card is | How it leaves |
|---|---|---|---|
| **Independent** | the author adds it from the picker | the visual rack | the author removes it |
| **Suggested** | Auto visuals adds it with the sound module that suggests it; from then on it is independent | the visual rack | the author removes it; it outlives its sound module |
| **Embedded** | with its instrument, always | the Scene 3D half of its instrument's card | with its instrument; on its own it is switched off, never removed |

### Embedded modules

A visual module may draw one instrument's own events, which no bus analysis carries (the Grain disk:
real grains). It declares it in its manifest (`link: 'grains'`), and it is **embedded** in that
instrument: one module, two halves (Panel 2D and Scene 3D) on one card, each with its own switch.

- **It comes and goes with its instrument**: it arrives with it whatever Auto visuals says, and leaves
  with it, taking the mappings of its knobs along. It is not in the picker, and is not added, removed,
  moved or replaced on its own (`visual.add` takes it only for an instrument that has none, named by
  `link`).
- **It is stored as a visual slot** of the dimension's rack whose `link` names its instrument's sound
  slot, so its knobs are mapped by its own slot id like any visual module's. It takes none of the
  rack's three places.
  That link is the one thing that says embedded, and the record keeps it true when it is read
  (`normalizeVisual`): only the embedded module carries one, one per sound slot, and an embedded
  module without its instrument is dropped.
- **Its card's power** switches both halves in one step (`visual.setPanel` with `scene`), on while
  either is; each half also has its own switch.
- **Its presence** is its instrument's Dry/wet × bypass × the gate; its preview is drawn from that
  instrument's params. It has no Input and no React.

It is the exception, never the default way to react.

### Defaults are the experience

Most people never open the Visual step, so a visual's defaults are designed, not neutral (the opposite
of a sound module, which loads as a bypass). A visual module arrives **on**, at its **designed look**
(its defaults), and every knob's `mapping` is a designed sweep that **rests on the designed look**
(`equilibrium` = its default), so an axis at rest shows the look and moving it sweeps around it.

## Visual modules

A visual module's manifest (`src/visual/modules/schema.ts`, `validateSceneManifest`):

```ts
{
  id: 'ps.loFi', version: '1.0.0',        // stored in the visual slot, like a sound slot's
  domain: 'visual', kind: 'scene',
  type: 'Lo-fi',                          // what it is, always shown
  group: 'grit',                          // its family: what a sound module's suggestion names, and its cost tier
  react: 60,                              // React's designed value when it is suggested (absent = 0)
  // link: 'grains',                      // a linked module only (then no react)
  exposes: ['amount', 'crush', 'blocks', 'grey'], // the knobs its card shows (absent = all)
  groups: [{ id: 'main', caption: 'Frame', params: [/* amount + its own knobs */] }],
}
```

- **What it reads:** its own knobs (`frame.scene`), `frame.presence`, and its Input's reading
  (`frame.audio`). A linked module also reads its instrument's params (`frame.device`) and events
  (`frame.grains`). Nothing else: never a sound device's params, never a control module.
- **Its knobs:** `amount` plus as many of its own as it needs, every one a live float with a `mapping`,
  so X/Y/Z axes map them like sound knobs; Amount 0 shows nothing. A module may have more knobs than
  its card shows: `exposes` names the ones on the card, the rest stay mappable in its full view. A
  `hint` is the one line on its card.
- **No sound fields:** no `render`, `.dsp`, `scene` or `wetExport`. Its cost tier comes from its group.
- **Its preview** is its card's screen: one shared mini renderer (`previewStage.ts`) draws a still of
  the module being touched; the low graphics preset shows stills too. Never one renderer per card. The
  preview and the production layer render the same module. The preview has no sound: it hears a full
  Input, and a linked module gives a `preview(frame)` that fills the frame's events from its
  instrument's params.

The modules: **Lo-fi** (`ps.loFi`, grit: Amount · Crush · Blocks · Clip · Fold · Grey; to follow a
Saturator, map the same axis to its Drive and to Clip), the **Grain disk** (`ps.grainDisk`, the embedded
module, to its Granular), the **Glow**, the **Blur**, the **Lens** and the **Ring**.

### The Glow

A soft halo around the body (`ps.glow`): one summoned sprite, sized from the body's radius, so it draws
the same on a World, a Moon or the Star. The author adds it to a dimension's visual rack when wanted;
no sound module suggests it (its group, `glow`, is its own, like the Ring's). Its knobs are Amount (how
bright; 0 shows nothing) and Size (how far it reaches), mapped by that dimension's axes. Tier 0: it
mounts on every graphics preset, its texture is built once at mount, and a halo too faint to see is
not drawn.

### The Blur

The room the body sits in, let go (`ps.blur`): the sky around the body smears outward and the stars
pull into streaks, and the body itself stays sharp. It is the picture the reverbs had before visual
modules, ported as it was. It is the space group's module: a Reverb or a One Reverb suggests it (Auto
visuals adds it with one), and the author can add it alone, on any body. It reads no reverb.

- **It breathes with the sound.** It arrives with its Sound input on its body and Sensitivity at
  100 %, so it shows only as loud as that sound and nothing in silence. It follows the level up quickly
  (0.08 s) and lets it go slowly (0.9 s), and takes more to wake than to sleep.
- **It owns no scene object**: it is a channel of the voice's frame pass (`scene/framePass.ts`), like
  Lo-fi, so the two compose in one shader and one draw. The blur starts at the body's own edge, measured
  on the screen at each draw, and its samples are spent only on the sky around it.
- **A World's rim glow breathes with it**, from the value it had when found, put back exactly at rest,
  when the Blur goes, and when a rebuild replaces the glow. Several Blurs share it by the deepest.
- **Its knobs:** Amount (how much; 0 shows nothing), Room (the room's size: small smears a little, long
  lets go completely) and Reach (how far out from the body the blur takes to build).
- **At rest it costs nothing**: the frame is drawn straight. It mounts on every graphics preset and
  spends fewer blur samples on a lower one (6 · 10 · 14).

### The Lens

The voice's camera lens (`ps.lens`): nothing is drawn. The author adds it to a dimension's visual rack
when wanted, on any body; no sound module suggests it (its group, `lens`, is its own) and it reads no
panner or widener.

- **It owns the camera's projection and nothing else.** Where the camera is and what it looks at stay
  the scene's, so the two run on the same frame. Each voice has its own camera, so a Lens never reaches
  a sibling Orbiter's view: it behaves the same solo and with several Orbiters in view.
- **Its knobs:** Width (the field of view: below 0 the lens closes and the world looms, above it the
  lens opens and the world pulls back), Shift (the picture slides to one side) and Amount (scales both).
  Width and Shift rest at 0, the scene's own lens: the Lens shows only once a knob or an axis moves it.
- **At rest the lens is the scene's own**, written back exactly and then left alone: no cost per frame.
  It follows its knobs with no easing of its own, so it is at rest the moment they are.
- **A voice has one lens** (`scene/lensHandle.ts`): its Lens modules compose by the strongest Width and
  the strongest Shift, and the last to go puts it back.
- Its swing is gentler on the low graphics preset (a small screen held close takes a big one badly).
  While the camera frames the Star, the framing reads the field of view, so Width there changes the
  perspective more than the size.
- **Motion restraint holds:** it changes the lens, never the camera's rotation or the orbits' speed.

### The Ring

The scope ring around the World is a visual module (`ps.ring`): the author adds it to a World
dimension's visual rack when wanted, and removes it like any other. A new Orbiter starts with no
visual module at all, the Ring included; an Orbiter saved before racks keeps the Ring its Worlds drew.

- **World only** (`bodies: ['world']` in its manifest): a Moon's or the Star's rack refuses it.
- **Its knobs** are its slot's: Amount (how far the sound moves it), Amplitude, Radius, Tilt (the ring
  alone; the moons stay at 15°), mapped by that dimension's axes like any knob. Its **colour** is the
  look's primary unless it has its own (`color: true` in its manifest: a hex string beside its values,
  which no axis maps). That colour is the Ring's in the scene only: its card keeps the Studio's
  colours, like every module's.
- **It draws while its dimension is on show.** A voice has one Ring; each World dimension may hold its
  own module. The one of the dimension on show draws (the dimension picked, or, while the Studio shows
  a Moon or the Star, the one play is on); a dimension without one shows no Ring. The runtime tells a
  module so (`frame.showing`), and the modules share the Ring through one handle
  (`scene/ringHandle.ts`), so it never has two owners.
- **Its power is its slot's**, like any module's. It mounts on every graphics preset (tier 0);
  performance mode, which gives up the 3D altogether, takes it down with the rest.
- **Presence scales its swing, never whether it is there.** Stopped, it rests as a still circle in the
  Studio, as it always has; in play the Ring itself hides while nothing plays.
- **Before racks carried it**, the Ring was the look's (one for the record, a dimension could untie its
  own) and a mapping named it `ring`. Reading such a record gives every World dimension whose Ring was
  on its module, with its values and colour, and its knob mappings name that slot. A voice with no rack
  record at all keeps the Ring every World drew.

## Principles

1. **One vocabulary, engine-level, module-agnostic.** Visuals bind to an effect's merged
   engine/param state and its events — never to control modules. Whichever module or input
   drives `grainSize`, a grain always renders with the same lifetime and scale response.
   Users learn one sound→visual language, once.
2. **Vocabulary is per semantic group, not per effect.** All reverbs share the space/air visual,
   all filters the brightness visual, and so on (8 groups; the delays have no Scene, their Panel 2D
   is their picture). A family may
   carry a small parameter-level accent (a phaser's bright band sweeping the ring), and a family can be
   promoted to its own look when its identity demands it — granular's disk is the precedent.
3. **Blended metaphor: space provides the form, plants the behaviour.** Every look is a space
   object behaving like a living thing — rings tremble like leaves in wind, a body blooms
   open as a filter opens. Restraint rule: a little
   wonder, never a light show ("not too trippy, but a little").
4. **Modulate the world first (cost tiers).** Tier 0 = drive elements the scene already draws
   (body material, cloud shell, rings, moons, playhead satellite) via uniforms, colors, and
   transforms — zero new draw calls. Tier 1 = a dedicated pooled layer (instanced sprites,
   shader-animated), justified only by an event-rich engine. The heavier an effect's *audio*
   cost, the cheaper its visual must be: a reverb already spends the phone's budget,
   so its visual is pure tier 0.
5. **Summoned canvas — no world misses out.** A group's visual prefers the world elements the
   planet actually has (the world's own shell carries the mist).
   When the element is absent, the effect *summons* an ephemeral stand-in — a fainter mist for a
   world without a sky — visual-only,
   disposed with the effect, never persisted into the world's data. Summoned stand-ins look
   ghostly/translucent so a world's real features stay distinguishable. Never substitute a
   *different* element (mist never borrows the rings) — the vocabulary's shape is fixed;
   only its materiality changes.
6. **Honest signals, measured not simulated.** A visual that reacts reads a real level: its
   Input, one of the three body-group analyses (precedent: the oscilloscope ring reads the voice's
   master meter every frame). An analysis is an audio-graph cost and is counted: three at most per
   voice, none while nothing listens.
7. **Per-orbiter elements only.** The vocabulary binds to elements owned by the voice.
   World-shared canvas (scene fog, background, global lights) is out of contract — behavior
   must be identical solo and in a shared multi-orbiter scene, with no attribution ambiguity.
8. **One equation for presence.** `amount × (1 − react + react × level) × gate`: a module shows
   at its Amount, as far as its React lets its Input's level move it, and gates on the transport
   unless its slot shows while stopped. At rest (presence or Amount 0) the visual is absent.

## Runtime rules

In code: `src/visual/scene/` — `runtime.ts` (one per voice, built with its scene in `orbitersApp.ts`,
fed by the voice's `modules.setScenes` with each dimension's visual rack), `cost.ts` (the one
resolver), `catalog.ts` (the visual modules this build offers; a group may hold several, a suggestion
names its first), `bodyCanvas.ts` (one canvas per body: a module draws on its dimension's body, the
World, the Moon or the Star; the World also lends its elements by name), `framePass.ts` (the voice's
one frame pass: frame effects compose in it by the strongest of each kind, so their order in the rack
does not change the picture), `ringHandle.ts` and `lensHandle.ts` (the voice's one Ring and its one
camera lens, each shared by the modules that hold it) and `previewStage.ts` (the Studio's one shared preview renderer). A visual
slot's knobs reach the runtime through the voice's axis driver: a mapping onto its slot id resolves its
parameter in the visual catalog. The host lends the runtime the three inputs (`input(source)`: the
engine's `createInputTap`, a stereo peak on the main bus's tap of that group).

- **Budget.** At most three visual slots per dimension, and at most six mounted per voice (the first in
  rack order). Stills are drawn for cards on screen only.
- **Lifecycle: create on demand, dispose when idle.** Nothing exists until the effect does;
  full teardown (geometry, materials, callbacks, meters) when it goes away.
- **One loop.** No layer owns a RAF. The scene controller drives every layer's `update` with
  one clamped `{nowSec, dtSec}` clock; when the scene pauses, layers pause for free.
- **No per-frame allocation.** Event spawns write into pre-allocated attributes; per-frame
  work is reading params/meters and setting a handful of uniforms.
- **A visual can never break the audio.** Listener and meter errors are swallowed at the
  seam; the audio scheduler must not observe the visual layer at all.

## Enablement — two layers, one resolver

Effect visuals are decoration over the audio truth, so they must be cheap to turn down and
possible to turn off. Two layers, resolved in one place:

1. **Automatic (ships first): the graphics preset drives quality.** The scene already
   resolves a low/mid/high preset (`src/config/performance.ts`, `?graphics=` override).
   Every group's tunables — pool sizes, trail ghost counts, generated texture
   sizes, and whether a tier-1 layer mounts at all — derive from that preset. No layer reads
   the preset directly: one policy resolver maps preset → per-group settings, and layers
   receive their settings at mount.
2. **Manual (seam only, no UI yet): a future user preference.** The same resolver accepts a
   preference input — off/on overall, possibly per group; the shape is undecided — that
   gates mounting before quality is even considered. A settings surface only ever touches
   the resolver, never the layers. Performance mode is the first such preference: with it on,
   no effect visual mounts.

## Group specs

The vocabulary: a sound module's `scene` names one of these groups (`SCENE_GROUPS` /
`SCENE_GROUP_SPECS` in `src/visual/sceneGroups.ts`, which mirror this table's tier) as its suggestion,
and a visual module belongs to one. The Binding column is the group's design intent: under the
independent model a module realises it with its own knobs (mapped by the author) and its Input's
level, never by reading a sound device. The Meter column is the sound side's: the wet meter a sound
module of the group exports (`wetExport`); no visual module reads it.

| Group (families) | Canvas elements (summoned if absent) | Binding | Tier | Meter |
|---|---|---|---|---|
| `granular` — granular | dedicated accretion-disk layer | grain spawn events + merged params | 1 | no (engine events) |
| `space` — reverbs | the voice's frame (a post pass) + the World's rim glow | the Blur: its Input's level lets the room go, so the sky smears, the stars streak and the body stays sharp | 0 | yes, wet |
| `wobble` — chorus, phaser, tremolo, vibrato | rings, body | rate → sway frequency, depth → amplitude; leaves-in-wind behaviour; phaser accent → a bright band sweeping the ring at the rate | 0 | no (state) |
| `brightness` — filters, wah, EQ | body material | cutoff → dawn/dusk terminator; closed = dimmed to silhouette, open = bloom | 0 | no (state) |
| `grit` — distortion, bitcrusher, saturation | the voice's whole FRAME (a post pass) | drive → the picture goes lo-fi: pixelate + colour reduction + ordered (Bayer) dither. The dirt crushes the IMAGE, not a surface — the world is not weathered, it is badly reproduced. Pass-through at zero drive; while dirty, the drawn frame is copied once and drawn back through one full-screen pass (the voice's frame pass, `scene/framePass.ts`), held only while a frame effect is mounted | 1 | no (state) |
| `position` — panners, widener | body/rings transform | pan → lateral lean (phototropism); width → the ring splits into a ghostly stereo pair drifting apart | 0 | no (state) |
| `pitch` — pitch/frequency shifters | body/disk hue | shift down → redshift, up → blueshift | 0 | no (state) |
| `time` — varispeed, stretch | trail ghosts along the moons' paths | star trails (long exposure): slowing below 1× smears the moons into fading trails — time changes how motion is *seen*, never the motion itself; crisp at and above 1× | 0 | no (state) |
| `ring` — the scope ring (no sound module suggests it) | the World's ring | the voice's waveform drawn as a ring; its knobs set its swing, size and tilt | 0 | no |
| `glow` — the halo (no sound module suggests it) | a summoned sprite around the body | its knobs set how bright and how wide | 0 | no |
| `lens` — the camera lens (no sound module suggests it) | the voice's camera projection | its knobs open, close and slide the view | 0 | no |

**Motion restraint (learned from the time prototype):** rotation and orbital speed are not
available as visual channels — the worlds already orbit and the camera already moves, so
speeding or reversing that motion overloads the one channel the scene uses constantly.
Sway (wobble) passes because it is a small oscillation on top, not a change to the flow.

## Adding or changing a group

Declare in this table and in `SCENE_GROUP_SPECS` (same tier): the group's families, its canvas
elements (and what the summoned stand-in looks like when the world lacks them), its design intent and
the cost tier. A prototype rig and the production layer must render the same module (no parallel
implementations).
