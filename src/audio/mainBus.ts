/**
 * @file src/audio/mainBus.ts
 * @description The voice's Moon and Star (rack v2): the parallel bus and the main bus, between the
 * World's last stage and the OUT fader.
 *
 * ```
 * World dimensions' sends ──→ Moon inputs (I · II · III) → Moon stages → Moon level ─┐
 * World ─→ World level ──────────────────────── Σ ─────────────────────────────────────┘
 *                                               ▼
 *                                   Star stages (the main chain) → out (→ OUT fader)
 * ```
 *
 * The Moon and the Star are one thing twice: a body bus, the body's dimensions wired in stages
 * (serial between stages, parallel within one; the Star's each taking 1/n of its shared input, as the
 * World's, the Moon's each hearing its own input whole). A dimension runs the stage its module chain
 * gives it (`attach`), its Channel included for the Moon; the bus only wires. The mixer is
 * the Star's one fixed part, the Main mix: the Star's inputs, the World's level and the Moon's (each a
 * group of its body's dimensions).
 *
 * At rest (no Moon, an empty Star, the mixer at its defaults) the bus is a pass-through: the World
 * sounds exactly as it did without it. The Moon hears only what the World dimensions send it (their
 * Channels, `dimensionStrip.ts`), into one input per Moon dimension (`moonInput`): kept
 * for the voice's life, across a Moon taken away and given back, and linked to its dimension while
 * that dimension is on, whatever stage it runs in (a later one sums it with the stage before). A Moon returns nothing while no dimension of
 * it holds a module. A send at Off stops only what goes in, so a tail rings out (a reverb's). Every
 * rewire fades the bus it touches (ROUTE_FADE_S), so nothing clicks.
 *
 * Framework-free: it speaks plain Web Audio nodes, made by the context it is given.
 */
import { parallelTrimDb, routableStages, sameRouting, type DimensionRouting } from './dimensionRouting';
import { DIMENSION_IDS, STAR_MIXER_LEVELS, STAR_MIXER_SWITCHES, type StarMixerLevel, type StarMixerSwitch, type VisualInput } from '../rack/constants';

/** The bodies a bus carries: the World is the voice's own dimensions, before it. */
export const BUS_BODIES = Object.freeze(['moon', 'star'] as const);
export type BusBody = (typeof BUS_BODIES)[number];

/**
 * A Moon or Star dimension as the voice's modules surface names it (`moon:I`), beside the World's
 * engine dimension ids, so chains, values, bypass, meters and screens work for every body alike.
 */
export const busDimensionId = (body: BusBody, dimension: string): string => `${body}:${dimension}`;

/**
 * Every Moon and Star dimension id (`moon:I` … `star:III`). Their axes and toggles live in the voice's
 * parameter manager beside the World's, but they are never the World's dimensions: the keys, MIDI
 * dimension switching and the selector walk the World's alone; rooms share all three bodies.
 */
export const BUS_DIMENSION_IDS: readonly string[] = Object.freeze(
  BUS_BODIES.flatMap((body) => DIMENSION_IDS.map((dimension) => busDimensionId(body, dimension))),
);

/** Whether `id` names a Moon or Star dimension rather than one of the World's. */
export const isBusDimensionId = (id: unknown): boolean => typeof id === 'string' && BUS_DIMENSION_IDS.includes(id);

/** The body and dimension of a `moon:I` id; null for a World (engine) dimension id. */
/** The body a voice dimension sits on: a Moon's or the Star's by its id, else the World's. */
export const bodyOfDimension = (id: string): BusBody | 'world' => parseBusDimensionId(id)?.body ?? 'world';

export function parseBusDimensionId(id: string): { body: BusBody; dimension: string } | null {
  const at = id.indexOf(':');
  if (at < 0) return null;
  const body = id.slice(0, at);
  const dimension = id.slice(at + 1);
  return (BUS_BODIES as readonly string[]).includes(body) && dimension ? { body: body as BusBody, dimension } : null;
}

/** The mixer as it runs (`STAR_MIXER_PARAMS`): levels in dB, and each body's Mute and Solo, Off / On. */
export type MixerValues = Record<StarMixerLevel, number> & Record<StarMixerSwitch, 'off' | 'on'>;

/** A level at or below this is off (silence), as the knob's floor reads. */
export const MIXER_FLOOR_DB = -60;

export const MIXER_DEFAULTS: Readonly<MixerValues> = Object.freeze({
  worldLevel: 0, moonLevel: -3, worldMute: 'off', worldSolo: 'off', moonMute: 'off', moonSolo: 'off',
});

/** A level knob's gain: off at the floor. */
export const levelGain = (db: number): number => (!Number.isFinite(db) || db <= MIXER_FLOOR_DB ? 0 : 10 ** (db / 20));

/** A pan knob (−50 L … +50 R, the Moon channel's) as a StereoPannerNode reads it. */
export const panValue = (pan: number): number => Math.min(1, Math.max(-1, (Number.isFinite(pan) ? pan : 0) / 50));

/** The values the mixer runs from the stored (sparse) ones. */
export function mixerValues(params: Partial<Record<keyof MixerValues, unknown>> | null | undefined): MixerValues {
  const out: MixerValues = { ...MIXER_DEFAULTS };
  for (const key of STAR_MIXER_LEVELS) {
    const value = Number(params?.[key]);
    if (params?.[key] !== undefined && Number.isFinite(value)) out[key] = value;
  }
  for (const key of STAR_MIXER_SWITCHES) {
    const value = params?.[key];
    if (value === 'on' || value === 'off') out[key] = value;
  }
  return out;
}

/** Whether a Channel Solo is on in each body (one of its routed dimensions soloed). */
export type ChannelSolo = Readonly<{ world: boolean; moon: boolean }>;
export const NO_CHANNEL_SOLO: ChannelSolo = Object.freeze({ world: false, moon: false });

/**
 * Each body's gain into the mix, 0 … 1: its level, silent while muted, and silent while a Solo is on
 * elsewhere and none in it, as a DAW solos in place. A body is soloed by its Main mix Solo or by a
 * Channel Solo on one of its dimensions. A soloed World dimension keeps the Moon (its share there, the
 * World's own gates holding back the other sends); the World's Main mix Solo plays it dry. A soloed Moon
 * plays its return alone: the World is silent here, its sends still feed the Moon. Both soloed sound
 * as neither. Mute wins.
 */
export function mixerGains(mixer: MixerValues, channel: ChannelSolo = NO_CHANNEL_SOLO): { world: number; moon: number } {
  const soloed = { world: mixer.worldSolo === 'on' || channel.world, moon: mixer.moonSolo === 'on' || channel.moon };
  const anySolo = soloed.world || soloed.moon;
  // A World Channel Solo keeps the Moon, unless the World's Main mix Solo asks for it dry.
  const kept = { world: soloed.world, moon: soloed.moon || (channel.world && mixer.worldSolo !== 'on') };
  const heard = (body: 'world' | 'moon') => mixer[`${body}Mute`] !== 'on' && (!anySolo || kept[body]);
  return {
    world: heard('world') ? levelGain(mixer.worldLevel) : 0,
    moon: heard('moon') ? levelGain(mixer.moonLevel) : 0,
  };
}

/** How long a level change glides, in seconds (a knob turn never zips). */
export const LEVEL_GLIDE_S = 0.02;
/** How long a rewire fades each way, in seconds. */
export const ROUTE_FADE_S = 0.02;

/** A stage of a dimension's chain: what the bus wires between the dimension's input and the next. */
export interface BusStage {
  input: AudioNode;
  output: AudioNode;
}

/** What the bus needs of an audio context. */
export interface MainBusContext {
  createGain(): GainNode;
  createStereoPanner(): StereoPannerNode;
  readonly currentTime: number;
  readonly state?: string;
}

const connect = (from: AudioNode, to: AudioNode) => from.connect(to);
const disconnect = (from: AudioNode, to?: AudioNode) => {
  try {
    if (to) from.disconnect(to);
    else from.disconnect();
  } catch { /* not connected */ }
};

/**
 * One body's dimensions, wired in stages between `input` and `output`. `ownInput`: each dimension's
 * own input instead of the shared one (the Moon's), into it wherever it runs.
 */
function createBodyBus(context: MainBusContext, { passThroughWhenEmpty, ownInput }: { passThroughWhenEmpty: boolean; ownInput?: (id: string) => AudioNode }) {
  const input = context.createGain();
  const output = context.createGain();
  /** Per dimension: its input trim (the parallel 1/n; 1 on own inputs) and the stage it runs, and how many modules. */
  const dimensions = new Map<string, { trim: GainNode; stage: BusStage | null; modules: number }>();
  let routing: DimensionRouting = [];
  /** The edges this bus made, to undo on the next wiring (only its own: probes on a stage stay). */
  let edges: [AudioNode, AudioNode][] = [];

  const dimension = (id: string) => {
    let entry = dimensions.get(id);
    if (!entry) {
      entry = { trim: context.createGain(), stage: null, modules: 0 };
      dimensions.set(id, entry);
    }
    return entry;
  };

  /** Whether anything in the path holds a module (an empty Moon returns nothing). */
  const hasModules = () =>
    routableStages(routing, (id) => dimensions.has(id)).some((stage) => stage.some((id) => (dimensions.get(id)?.modules ?? 0) > 0));

  function wire() {
    for (const [from, to] of edges) disconnect(from, to);
    edges = [];
    const link = (from: AudioNode, to: AudioNode) => {
      connect(from, to);
      edges.push([from, to]);
    };
    const ids = routableStages(routing, (id) => dimensions.has(id));
    const stages = ids.map((stage) => stage.map((id) => dimensions.get(id)!));
    if (!stages.length || (!passThroughWhenEmpty && !hasModules())) {
      if (passThroughWhenEmpty) link(input, output);
      return;
    }
    // Each dimension's own path: its trim, then its chain's stage (none yet: straight through).
    const ends = new Map<(typeof stages)[number][number], AudioNode>();
    for (const stage of stages) {
      for (const entry of stage) {
        // A shared input split n ways (the Star's) takes 1/n each; the Moon's own inputs are set by the
        // sends, and its Channels' Levels balance the returns.
        entry.trim.gain.value = ownInput ? 1 : 10 ** (parallelTrimDb(stage.length) / 20);
        if (entry.stage) {
          link(entry.trim, entry.stage.input);
          ends.set(entry, entry.stage.output);
        } else {
          ends.set(entry, entry.trim);
        }
      }
    }
    // A body with its own inputs (the Moon) takes each into its dimension, whatever the stage: a
    // later one sums it with what the stage before gives it.
    if (ownInput) stages.forEach((stage, s) => stage.forEach((entry, i) => link(ownInput(ids[s][i]), entry.trim)));
    else stages[0].forEach((entry) => link(input, entry.trim));
    for (let i = 0; i < stages.length - 1; i += 1) {
      for (const from of stages[i]) for (const to of stages[i + 1]) link(ends.get(from)!, to.trim);
    }
    stages[stages.length - 1].forEach((entry) => link(ends.get(entry)!, output));
  }

  return {
    input,
    output,
    /** Run `stage` in dimension `id` (null: straight through), holding `modules` modules. */
    attach(id: string, stage: BusStage | null, modules: number) {
      const entry = dimension(id);
      const changed = entry.stage !== stage || (entry.modules > 0) !== (modules > 0);
      entry.stage = stage;
      entry.modules = modules;
      return changed;
    },
    /** Stages of this body's dimension ids; a dimension no stage holds is out of the path. */
    setRouting(next: DimensionRouting) {
      const same = sameRouting(routing, next);
      routing = next.map((stage) => [...stage]);
      routing.flat().forEach(dimension);
      return !same;
    },
    wire,
    /** Whether the bus sounds at all: false for an empty Moon. */
    sounds: () => passThroughWhenEmpty || hasModules(),
    dispose() {
      for (const [from, to] of edges) disconnect(from, to);
      edges = [];
      for (const entry of dimensions.values()) disconnect(entry.trim);
      disconnect(input);
      disconnect(output);
    },
  };
}

export type MainBus = ReturnType<typeof createMainBus>;

/**
 * The voice's Moon, mixer and Star. Connect the World's last stage to `input` and `output` to the
 * OUT fader. The Moon is built only once asked for (`setMoon`); without it the Moon side is silent.
 */
export function createMainBus(context: MainBusContext) {
  const input = context.createGain();
  const worldLevel = context.createGain();
  const moonLevel = context.createGain();
  /** Where a soloed Moon dimension before the last stage returns, past the muted ones after it. */
  const moonDirect = context.createGain();
  const sum = context.createGain();
  // What the rewires fade: the Moon's return and the Star's output.
  const moonFade = context.createGain();
  const starFade = context.createGain();
  const output = context.createGain();

  const star = createBodyBus(context, { passThroughWhenEmpty: true });
  let moon: ReturnType<typeof createBodyBus> | null = null;
  /** One input per Moon dimension, made on first ask and kept for the voice's life (see the file's head). */
  const moonInputs = new Map<string, GainNode>();
  const moonInput = (dimension: string): GainNode => {
    let node = moonInputs.get(dimension);
    if (!node) {
      node = context.createGain();
      moonInputs.set(dimension, node);
    }
    return node;
  };
  let mixer: MixerValues = { ...MIXER_DEFAULTS };
  let channelSolo: ChannelSolo = NO_CHANNEL_SOLO;
  /** Whether the Moon's branch is connected now (it isn't with no Moon or an empty one). */
  let moonWired = false;
  /** A Moon on its way out (fading): a Moon asked for again meanwhile cancels it. */
  let leaving = false;
  /**
   * What each Moon dimension runs and how the Moon is wired, kept while there is no Moon (a chain can
   * land before its Moon does), so a Moon made later starts with them.
   */
  const moonStages = new Map<string, { stage: BusStage | null; modules: number }>();
  let moonRouting: DimensionRouting = [];

  connect(input, worldLevel);
  connect(worldLevel, sum);
  connect(moonDirect, moonLevel);
  connect(moonLevel, moonFade);
  connect(moonFade, sum);
  connect(sum, star.input);
  connect(star.output, starFade);
  connect(starFade, output);

  const glide = (param: AudioParam, value: number, seconds = LEVEL_GLIDE_S) => {
    const at = context.currentTime;
    if (context.state !== 'running') {
      param.cancelScheduledValues?.(at);
      param.value = value;
      return;
    }
    param.cancelScheduledValues(at);
    param.setValueAtTime(param.value, at);
    param.linearRampToValueAtTime(value, at + seconds);
  };

  function applyMixer() {
    const gains = mixerGains(mixer, channelSolo);
    glide(worldLevel.gain, gains.world);
    glide(moonLevel.gain, gains.moon);
  }
  applyMixer();

  /** The Moon's return in or out (its dimensions are linked to their inputs by its own wiring). */
  function wireMoon() {
    if (moon) disconnect(moon.output, moonLevel);
    moonWired = false;
    if (!moon || !moon.sounds()) return;
    connect(moon.output, moonLevel);
    moonWired = true;
  }

  /** Each side's rewires in flight: a newer one on the same side overtakes an older one. */
  const generations = new Map<GainNode, number>();
  /**
   * Rewire one side while its fade holds it silent: fade out, rewire, fade back. Immediate while the
   * context isn't running. A newer rewire of the same side overtaking this one mid-fade does it all
   * (each rewire applies everything asked for so far); the other side's never cancels it.
   */
  async function faded(gain: GainNode, rewire: () => void): Promise<boolean> {
    const mine = (generations.get(gain) ?? 0) + 1;
    generations.set(gain, mine);
    if (context.state === 'running') {
      glide(gain.gain, 0, ROUTE_FADE_S);
      await new Promise((done) => setTimeout(done, ROUTE_FADE_S * 1000 + 5));
      if (mine !== generations.get(gain)) return false;
    }
    rewire();
    glide(gain.gain, 1, ROUTE_FADE_S);
    return true;
  }

  // A Moon on its way out leaves in whichever rewire of its side lands (a routing or a chain change
  // asked in the same breath must not keep it); one asked for again first stays (`leaving` false).
  const rewireMoon = () => faded(moonFade, () => {
    if (leaving && moon) {
      const gone = moon;
      leaving = false;
      moon = null;
      wireMoon();
      gone.dispose();
      return;
    }
    moon?.wire();
    wireMoon();
  });
  const rewireStar = () => faded(starFade, () => star.wire());

  star.wire();

  const busOf = (body: BusBody) => (body === 'star' ? star : moon);

  /**
   * Where each body group is heard, for the visual modules that react to it: the World as it enters the
   * sum (after its level), the Moon as it enters the sum (after its level and fade), the Star at the
   * bus output (everything, as heard). The same nodes for the bus's life; a probe on one only reads.
   */
  const taps: Readonly<Record<VisualInput, AudioNode>> = Object.freeze({ world: worldLevel, moon: moonFade, star: output });

  return {
    input,
    output,
    taps,
    /** The mixer's values (sparse is fine: the rest keep theirs); each glides. */
    setMixer(values: Partial<MixerValues>) {
      mixer = { ...mixer, ...mixerValues({ ...mixer, ...values }) };
      applyMixer();
    },
    /** Whether a Channel Solo is on in a body (`gateStrips`): the mixer solos that body in place. */
    setChannelSolo(body: keyof ChannelSolo, on: boolean) {
      if (channelSolo[body] === on) return;
      channelSolo = { ...channelSolo, [body]: on };
      applyMixer();
    },
    /** Give the voice a Moon (or take it away, `present` false). */
    setMoon(present: boolean) {
      if (!present) {
        if (!moon || leaving) return;
        leaving = true;
        void rewireMoon();
        return;
      }
      const cancelled = leaving;
      leaving = false;
      if (!moon) {
        moon = createBodyBus(context, { passThroughWhenEmpty: false, ownInput: moonInput });
        for (const [dimension, { stage, modules }] of moonStages) moon.attach(dimension, stage, modules);
        moon.setRouting(moonRouting);
        void rewireMoon();
        return;
      }
      if (cancelled) void rewireMoon();
    },
    hasMoon: () => !!moon,
    /**
     * Where a World dimension's send to Moon dimension `dimension` (`I` · `II` · `III`) goes in: the
     * same node for the voice's life, heard while that dimension is on, whatever stage it runs in.
     */
    moonInput,
    /** Whether the Moon's branch is connected now. */
    moonSounds: () => moonWired,
    /** The Moon's return, for a soloed Moon dimension heard past the stages after it (its Channel's direct way). */
    moonDirect,
    /**
     * Run a chain's stage in a Moon or Star dimension (null: straight through), holding `modules`
     * modules. Rewires (fading) only when what is wired changes.
     */
    attach(body: BusBody, dimension: string, stage: BusStage | null, modules: number) {
      if (body === 'moon') moonStages.set(dimension, { stage, modules });
      const bus = busOf(body);
      if (!bus?.attach(dimension, stage, modules)) return Promise.resolve(false);
      return body === 'star' ? rewireStar() : rewireMoon();
    },
    /** How a body's dimensions are wired: stages of its dimension ids (`I`, `II`, `III`). */
    setRouting(body: BusBody, stages: DimensionRouting) {
      if (body === 'moon') moonRouting = stages.map((stage) => [...stage]);
      const bus = busOf(body);
      if (!bus?.setRouting(stages)) return Promise.resolve(false);
      return body === 'star' ? rewireStar() : rewireMoon();
    },
    dispose() {
      // Every fade in flight is overtaken: none rewires a disposed graph.
      for (const gain of generations.keys()) generations.set(gain, (generations.get(gain) ?? 0) + 1);
      star.dispose();
      moon?.dispose();
      moon = null;
      for (const node of [input, worldLevel, moonLevel, moonDirect, sum, moonFade, starFade, output, ...moonInputs.values()]) disconnect(node);
    },
  };
}
