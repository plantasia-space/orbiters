// Rack description — the stored format of an Orbiter: its look, and per body, per dimension, a sound
// rack of modules, the visual part of each of them, and the axes and toggles that drive both.
//
// Everything under src/rack/ is PURE: no imports outside this folder, no Tone, no DOM,
// no Constants cache. It is the contract both runtimes (edit graph, FAUST play unit)
// and the backend release compile build from, so it must stay movable into
// entangled-worlds-orbiters-shared unchanged. Keep it that way.

/** The version written into every record. Bump it (and add a forward migration) on any shape change. */
export const RACK_SCHEMA_VERSION = 7;

/** The three bodies of an Orbiter, in signal order: World → (each dimension's sends) → Moon → both into the Star. */
export const BODY_KEYS = Object.freeze(['world', 'moon', 'star'] as const);
export type BodyKey = (typeof BODY_KEYS)[number];

/** Dimension ids, in order. A body carries 1–3 of them, always a prefix of this list. */
export const DIMENSION_IDS = Object.freeze(['I', 'II', 'III'] as const);
export type DimensionId = (typeof DIMENSION_IDS)[number];
/** The World's dimensions as the engine and ParameterManager key them (`EW::I` …). */
export const WORLD_DIMENSION_KEYS: readonly string[] = Object.freeze(DIMENSION_IDS.map((id) => `EW::${id}`));

/** A voice's World dimension id (`EW::II`) as the rack's (`II`); null for anything else. */
export function worldDimensionOf(id: unknown): DimensionId | null {
  const index = typeof id === 'string' ? WORLD_DIMENSION_KEYS.indexOf(id) : -1;
  return index >= 0 ? DIMENSION_IDS[index] : null;
}

/** Each body's short name in a dimension's tag. */
const BODY_TAG: Readonly<Record<BodyKey, string>> = { world: 'EW', moon: 'MOON', star: 'STAR' };

/** A dimension as the drawer, the surfaces and the clips name it, body first: "EW:II", "MOON:I", "STAR:III". */
export const dimensionTag = (body: BodyKey, id: DimensionId): string => `${BODY_TAG[body]}:${id}`;

/**
 * The two domains a module belongs to (its manifest's `domain`): a sound module sits in a dimension's
 * sound rack, in signal order; a visual module in its visual rack (`dimension.visual.rack`).
 */
export const DOMAINS = Object.freeze(['sound', 'visual'] as const);
export type Domain = (typeof DOMAINS)[number];

/** A clip's notes, at most (a saved Orbiter stays small). */
export const MAX_CLIP_NOTES = 4096;
/** How far a clip may reach, in beats: 1 024 bars of 4/4. */
export const MAX_CLIP_BEATS = 4096;
/** A new clip's loop: four bars of 4/4 from the start. */
export const DEFAULT_CLIP_LOOP = Object.freeze({ loopStart: 0, loopLength: 16 });
/** A dimension's clip set: how many places it has. */
export const CLIP_PLACES = 16;
/** A dimension's clip set: its notes, at most, over every place (a full set stays playable and can be sent). */
export const MAX_CLIP_SET_NOTES = 16384;
/** A clip's name, at most. */
export const MAX_CLIP_NAME = 12;

/**
 * A World sound rack holds at least one module (a Moon's or the Star's may be empty). A rack holds at
 * most three effects. A head rack's note chain sits in front of its effects
 * and doesn't count: a World head runs [generator] → MIDI effects → instrument → up to three effects.
 */
export const MIN_SOUND_RACK_LENGTH = 1;
export const MAX_RACK_LENGTH = 3;
/** The most MIDI effects a head rack holds, after its generator and before its instrument. */
export const MAX_MIDI_EFFECTS = 11;
/**
 * The most note lanes reaching an instrument: its note voices. The instrument's polyphony is how many
 * notes enter the chain; a MIDI module that adds notes (a chord, an echo) multiplies its lanes, and
 * a chain that expands past this is refused.
 */
export { MAX_NOTE_LANES } from 'entangled-worlds-orbiters-shared/faust';
/** The most slots a sound rack can hold: a generator, the MIDI effects, an instrument and MAX_RACK_LENGTH effects. */
export const MAX_SOUND_RACK_SLOTS = 1 + MAX_MIDI_EFFECTS + 1 + MAX_RACK_LENGTH;

/**
 * The audio player: the instrument every Orbiter played before racks named their instruments. A
 * record from then (schema 3) gets one in front of each head dimension's effects when it is read
 * (migrate.ts); nothing else in this folder names a module.
 */
export const AUDIO_PLAYER_SLOT = Object.freeze({ moduleId: 'ps.trackPlayer', moduleVersion: '1.0.0' });

/**
 * The Channel, one module with two faces: the World channel (Level, Solo and a send per Moon dimension,
 * taken Pre or Post Level) and the Moon channel (Level, Pan, Solo). Every World and Moon dimension's
 * rack ends with exactly one; the Star holds none. It can't be removed,
 * moved or bypassed: it is the rack's shape, not the author's choice, so the normalizer keeps it there
 * (the one module it adds on its own), and the second module this folder names.
 */
export const CHANNEL_SLOT = Object.freeze({ moduleId: 'ps.channel', moduleVersion: '1.0.0' });

/** The Moon dimensions a World Channel can send to, and the Channel's parameter for each (`sendI`). */
export const SEND_DIMENSIONS = Object.freeze(['I', 'II', 'III'] as const);
export const sendKey = (dimension: string): string => `send${dimension}`;
/** Whether `slot` is a World or Moon dimension's Channel. */
export const isChannel = (slot: { moduleId?: unknown } | null | undefined): boolean =>
  slot?.moduleId === CHANNEL_SLOT.moduleId;

/**
 * Body axes: a Star dimension's knobs for every axis of the World's and the Moon's dimensions that are on,
 * so that dimension's X, Y and Z can drive them (a Star mapping onto `world.I` / `moon.II`, parameter
 * `x|y|z`). One at most per Star dimension, none elsewhere. It holds no values and makes no sound (the
 * engine runs no unit for it): it is where those mappings are made, and taking it out takes them with it.
 */
export const BODY_AXES_SLOT = Object.freeze({ moduleId: 'ps.bodyAxes', moduleVersion: '1.0.0' });
/** Whether `slot` is a Star dimension's Body axes. */
export const isBodyAxes = (slot: { moduleId?: unknown } | null | undefined): boolean =>
  slot?.moduleId === BODY_AXES_SLOT.moduleId;

/** The three axes of a dimension. Each one drives an ordered list of parameter mappings. */
export const AXIS_KEYS = Object.freeze(['x', 'y', 'z'] as const);
export type AxisKey = (typeof AXIS_KEYS)[number];

/**
 * The LFO bank: nine LFOs at the Orbiter level, LFO 1 X … 3 Z. LFO `<n><a>` is dimension n's, axis a's
 * own: the World's axis a in dimension n always reads it (an axis has no input), and any module in
 * any body may read any of them. Only the LFOs of the dimensions that exist (the body with the most) are on offer; a
 * module's input stored on one that doesn't is kept, and read as its place's until it exists again. Stored by id.
 */
export const LFO_IDS = Object.freeze(['1x', '1y', '1z', '2x', '2y', '2z', '3x', '3y', '3z'] as const);
export type LfoId = (typeof LFO_IDS)[number];

/**
 * Where an LFO's rate comes from: its own Hz, the tempo (a Beats rate), or a body of the World (the
 * planet's value, ×2 per octave). Append-only: the voice keeps the index.
 */
export const LFO_RATE_INS = Object.freeze(['hz', 'beats', 'minimumCosmicLfo', 'stellarLuminosityLsun', 'frequencyCpd', 'mass'] as const);
export type LfoRateIn = (typeof LFO_RATE_INS)[number];
/** An LFO's Hz, from one cycle in about 17 minutes to 21 a second. */
export const LFO_HZ_MIN = 0.001;
export const LFO_HZ_MAX = 21;
/** How far a planet's rate steps each way, in octaves (×½ / ×2). */
export const LFO_MAX_OCTAVES = 15;
/** A Beats rate is stored by its name (`1/4`, `1/8D`, `2 bars`): at most this long. */
export const LFO_BEATS_MAX_LENGTH = 16;
/** An LFO no one changed: the World's Cosmic LFO rate (Hz when the World has none), a sine at full depth. */
export const DEFAULT_LFO_DEFINITION = Object.freeze({
  rateIn: 'minimumCosmicLfo' as LfoRateIn,
  hz: 0.01,
  beats: '1/4',
  octave: 0,
  shape: 0,
  depth: 1,
});
/** An axis's Offset at rest: the middle of its travel (rack units, 0 … 1). */
export const DEFAULT_LFO_OFFSET = 0.5;

/** The longest name an axis or a toggle takes (its letter comes first: "X · Cuts"). */
export const NAME_MAX_LENGTH = 24;

/**
 * What a device's Panel shows in play: its screen, or its mapping lines (axis · parameter · value
 * between min and max). A device without a screen shows its lines either way.
 */
export const PANEL_SHOWS = Object.freeze(['screen', 'mapping'] as const);
export type PanelShow = (typeof PANEL_SHOWS)[number];
/**
 * Play shows a dimension's Panels in a grid of three columns and two rows, so at most six are on at
 * once: a seventh comes on only once another goes off.
 */
export const PANEL_COLUMNS = 3;
export const PANEL_ROWS = 2;
export const MAX_PANELS_ON = PANEL_COLUMNS * PANEL_ROWS;

/**
 * A visual slot's id: `<body>.<dimension>.visual.<n>` (`world.I.visual.1`), minted by the normalizer.
 * Every visual slot id ends this way and no sound slot id does, so a mapping's `module` always means
 * one thing: a mapping names a visual slot by its id, as it names a sound slot.
 */
const VISUAL_SLOT_ID = /\.visual\.\d+$/;
export const isVisualSlotId = (id: unknown): id is string => typeof id === 'string' && VISUAL_SLOT_ID.test(id);
/** Where a dimension's visual slot ids are minted (`world.I.visual`). */
export const visualScope = (body: string, dimensionId: string): string => `${body}.${dimensionId}.visual`;

/** A dimension's visual rack holds at most three modules, as its sound rack holds three effects. */
export const MAX_VISUAL_RACK_LENGTH = 3;

/**
 * The sound a visual module reacts to: its Input. One analysis per body group, three at most: the
 * World's dimensions summed (before the Star), the Moon's bus, and the Star (the main mix, everything).
 * A slot with none follows its knobs and axes only.
 */
export const VISUAL_INPUTS = Object.freeze(['world', 'moon', 'star'] as const);
export type VisualInput = (typeof VISUAL_INPUTS)[number];

/**
 * The Grain disk: the one visual module that draws its instrument's own events (grains), so it holds a
 * link to that instrument in place of an Input. A record from before visual racks kept it as its
 * Granular's scene: the migration names it to give it that link (migrate.ts), the third module this
 * folder names.
 */
export const GRAIN_DISK_ID = 'ps.grainDisk';

/**
 * The Ring (the scope ring around the World): a visual module a World dimension's visual rack holds
 * when the author wants it, with its knobs (amplitude, radius, tilt) and its own colour. A record from
 * before visual racks kept one Ring in its look: the migration names the module to give each World
 * dimension whose Ring was on its slot (migrate.ts), the fourth module this folder names.
 */
export const RING_SLOT = Object.freeze({ moduleId: 'ps.ring', moduleVersion: '1.0.0' });

/** The three colours a look sets (`--color1/2/3`): primary, secondary, accent C. */
export const LOOK_COLORS = Object.freeze(['primary', 'secondary', 'highlight'] as const);
export type LookColor = (typeof LOOK_COLORS)[number];
/** The two fonts a look sets, by font catalog id: title and body. */
export const LOOK_FONTS = Object.freeze(['title', 'body'] as const);
export type LookFont = (typeof LOOK_FONTS)[number];

/**
 * The lines of X/Y/Z on/off toggles a dimension may carry under its knobs: at most four (twelve
 * toggles). A dimension stores the lines it uses, one by default; the voice, the room and MIDI are
 * ready for all four, so another line needs only its place on screen.
 */
export const MAX_TOGGLE_LINES = 4;

/**
 * The switch a toggle maps to take a module out of its rack and put it back: its bypass. It names
 * no manifest parameter (a module's parameters may never use this key).
 */
export const MODULE_BYPASS = 'bypass';

export const CURVES = Object.freeze(['lin', 'exp', 'log'] as const);
export type Curve = (typeof CURVES)[number];
export const DEFAULT_CURVE: Curve = 'lin';
/**
 * A parameter's own curve, its knob's taper: the mapping curves plus `symlog`, a symmetric log about
 * 0 with a knee (a frequency shift: fine within ±10 Hz, kHz at the ends; one-sided on a range from
 * 0). Its own list, so a mapping can't take `symlog`: the axis mapping's shape reads only the three.
 */
export const PARAM_CURVES = Object.freeze([...CURVES, 'symlog'] as const);
export type ParamCurve = (typeof PARAM_CURVES)[number];

/**
 * Sound module kinds, in the only order a sound rack may hold them:
 * [generator?] → midi* → instrument → effect*. A generator makes notes on the clock (a step
 * sequencer, an arpeggiator); a MIDI effect changes the notes that pass. Both work on note lanes.
 */
export const MODULE_KINDS = Object.freeze(['generator', 'midi', 'instrument', 'effect'] as const);
export type ModuleKind = (typeof MODULE_KINDS)[number];

/**
 * The Star is the main bus: a body like the others (its sound racks effects-only, their input the
 * world+moon mix) plus the one thing every Star has — the mixer. The mixer is the only fixed surface;
 * which main effects run, and in what order, is the author's rack. An Orbiter with no main
 * processing is a Star whose sound racks are empty.
 */
export const STAR_MIXER = 'mixer';
/** The mixer's levels (dB) and its switches (Off / On), each body's. */
export const STAR_MIXER_LEVELS = Object.freeze(['worldLevel', 'moonLevel'] as const);
export const STAR_MIXER_SWITCHES = Object.freeze(['worldMute', 'worldSolo', 'moonMute', 'moonSolo'] as const);
export const STAR_MIXER_PARAMS = Object.freeze([...STAR_MIXER_LEVELS, ...STAR_MIXER_SWITCHES] as const);
export type StarMixerLevel = (typeof STAR_MIXER_LEVELS)[number];
export type StarMixerSwitch = (typeof STAR_MIXER_SWITCHES)[number];
export type StarMixerParam = (typeof STAR_MIXER_PARAMS)[number];
/** The Main mix's Moon values: they need a Moon (kept with it, refused without it). */
export const MOON_MIXER_PARAMS = Object.freeze(['moonLevel', 'moonMute', 'moonSolo'] as const);
export const isMoonMixerParam = (key: string): boolean => (MOON_MIXER_PARAMS as readonly string[]).includes(key);

/**
 * The voice's transport as a toggle target: what no module holds, the deck's own switches (a toggle
 * flips them on any body's dimension, whatever instrument the chain holds): play (off is pause), stop
 * (on stops; off does nothing) and loop. Sync and warp are not here: warp is saved with the track, so a
 * toggle written during a performance would leave it changed. Toggle only: they have no
 * range for an axis to drive. One toggle in the whole record may flip each (the voice has one deck).
 */
export const TRANSPORT_TARGET = 'transport';
export const TRANSPORT_SWITCHES = Object.freeze(['play', 'stop', 'loop', 'rec'] as const);
export type TransportSwitch = (typeof TRANSPORT_SWITCHES)[number];

/** The Star's sound racks may be empty (no main processing); the World's may not. */
export const MIN_STAR_SOUND_RACK_LENGTH = 0;

/**
 * The Moon's sound racks may be empty too: a Moon with no effect anywhere returns nothing,
 * so the Orbiter a new one starts from can carry a Moon that changes nothing until the author adds one.
 */
export const MIN_MOON_SOUND_RACK_LENGTH = 0;

/** Bodies whose axes the Star may drive ("Star → body axes → parameters"). */
export const STAR_AXIS_TARGET_BODIES = Object.freeze(['world', 'moon'] as const);
export type StarAxisTargetBody = (typeof STAR_AXIS_TARGET_BODIES)[number];

/** Is `value` one of `list`? A type guard, so a checked string narrows to the list's members. */
export function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value);
}

export function parseBodyAxisRef(ref: unknown): { body: StarAxisTargetBody; dimensionId: DimensionId } | null {
  if (typeof ref !== 'string') return null;
  const dot = ref.indexOf('.');
  if (dot <= 0) return null;
  const body = ref.slice(0, dot);
  const dimensionId = ref.slice(dot + 1);
  if (!isOneOf(STAR_AXIS_TARGET_BODIES, body) || !isOneOf(DIMENSION_IDS, dimensionId)) return null;
  return { body, dimensionId };
}

// What the Orbiter plays in (`RackPlay`): a key and scale, a tempo, a launch grid.
/** Pitch classes in an octave: a key's root is one of them, 0 = C (as sync/tonality.ts). */
export const PLAY_PITCH_CLASSES = 12;
/** What a scale id looks like (the ids are sync/tonality.ts SCALES' keys). */
export const PLAY_SCALE_ID = /^[A-Za-z0-9]{1,32}$/;
/** What a launch grid's name looks like: 'none', bars ('2bar'), a note value ('1/16', '1/8T'). The
 *  pickers' names (sync/launchGridNames.ts) all have this shape (a test says so); one a newer build
 *  adds is kept too, and a build that doesn't know it plays its default grid. */
export const PLAY_LAUNCH_GRID_NAME = /^(none|[1-9]\d?bar|1\/[1-9]\d{0,2}T?)$/;
