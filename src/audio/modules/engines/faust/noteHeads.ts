/**
 * A voice's note heads: in each head dimension whose instrument plays notes, its generator, MIDI
 * effects and instrument run as one notes unit, the one the note router plays.
 *
 * - An instrument alone runs its committed artifact, while its polyphony is the artifact's. With a
 *   generator or MIDI effect before it, or another polyphony, the head is one program composed and
 *   compiled in the browser (`noteHead.ts`, loaded only then), kept by shape: a value or a bypass never
 *   recompiles. Without the compiler, an instrument alone falls back to its artifact.
 * - A value or a bypass set while a head compiles is kept, and the head starts with it. A change of shape rebuilds (`rebuildNotesUnit`):
 *   every lane of the old program is released, and the keys still down strike again in the new one.
 * - Each head plays into its dimension's chain, where the audio effects after the instrument run.
 * - A generator steps on the voice's transport (`musicalTime`), and draws with the room's seed.
 * - A module that follows the Orbiter's tonality reads the voice's (`tonality`, then `setTonality`).
 * - The piano roll's clip plays into the head's entry (`setClip`), like keys: every generator and MIDI
 *   effect in front of the instrument plays it (an arpeggiator arpeggiates its notes, a step sequencer
 *   is transposed by them). A Drum Sequencer or a Latent Generator plays beside the chain, so the clip
 *   plays along with it.
 * - A kit (`notesMode: 'kit'`) gets its pads from its definition (`kit(values)`): sent whole to its unit
 *   whenever one of the values they read changes (once per task, however many changed), so the note
 *   layer writes them into the lanes it strikes.
 * - A generator whose Rate follows another dimension's hits (its `clock`) gets that dimension's Drum
 *   Sequencer: its beats, values and power go to this head's unit too, which counts the hits (`setClock`).
 *   With no such source (none there, the dimension off), it steps on its note value.
 * - A generator the note layer plays (a Drum Sequencer, `render: 'player'`) is no part of the
 *   program: its beats, values and power go to the unit's player, so an instrument with one in front
 *   keeps its committed artifact. A Latent Generator's values go to its player on the main thread
 *   (`latentPlayer.ts`), which decodes its loop and hands it to the unit. A voices model's other voices
 *   go to the dimensions they are sent to (`setSent`) and play there as that unit's Latent loop, on the
 *   sender's clock, unless a module that makes its own notes leads it (the lowest-numbered sender
 *   wins a dimension two send to); its piano roll plays along, as it does with a generator.
 */
import type { ParamValue, ParamValues, SlotPattern } from '../../../../rack/types';
import { drumPatternOf } from '../../../../rack/slotPattern';
import {
  isFaustDefinition, isKitManifest, isDrumsPlayerDefinition, LEGATO_KEY, MONO_KEY, findParam, programConstants, releaseKeys, slotNotes,
  type FaustModuleDefinition, type ModuleDefinition, type PlayerModuleDefinition,
} from '../../schema';
import { registerFaustModule, warmFaustModule, type FaustContext } from './faustHost';
import type { FaustArtifact, FaustUiItem } from './faustArtifact';
import { withFixedControls, type FixedSlot } from './fixedControls';
import { controlValue } from './moduleInserts';
import { heardValue, lfoInputDefaults, dimensionPlace } from '../../sections';
import { dimensionCount } from '../../../../input/lfoBankModel';
import type { MusicalTimeFeed } from './musicalTimeFeed';
import { LATENT_CLOCK_SLOT } from './clockPlayer';
import { createFaustNotesUnit, rebuildNotesUnit, type ClockReading, type ClockSlot, type ClockSourceSlot, type DrumsSlot, type FaustNotesUnit } from './notesUnit';
import { dimensionNumeral, parseClock, walksOn, type ClockLanes } from '../../../notes/clock';
import { STEP_SEQUENCER_ID } from '../../../../rack/stepPatterns';
import { RESTARTS } from '../../midi-effects/arpeggiator/v1/arp';
import { noteValueAt } from '../../../notes/timing';
import { DEFAULT_PATTERN } from '../../midi-effects/drumSequencer/v1/drums';
import type { ClipProgram } from './clipPlayer';
import { voiceCacheKey, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { laneAddresses } from './noteVoicesProcessor';
import { clearHeadBuild, setHeadBuild } from './headBuilds';
import { noteHoldsChanged, noteTargetsChanged } from '../../../notes/noteTargets';
import { DEFAULT_TONALITY, type Tonality } from '../../../../sync/tonality';
import { SAMPLES_OPTION, WAVETABLES_URL, soundfileOf } from './samplesProcessor';
import { WAVETABLE_FLOATS, wavetableFloats, wavetablesMessage } from '../../../wavetables/load';
import { instrumentMessage } from '../../../samples/instrumentData';
import {
  BUDGET_FLOATS, instrumentEntry, instrumentFloats, loadInstrument, longestZoneSeconds, type LibraryInstrument,
} from '../../../samples/sampleLibrary';
import { clearInstrumentLoad, instrumentHeld, setInstrumentHeld, setInstrumentLoad, type InstrumentHeld } from '../../../samples/instrumentLoads';
import { LatentPlayer, type SentVoices } from '../../../models/latentPlayer';
import { OWNS_NOTES } from '../../midi-effects/latentGenerator/v1/loop';
import { DIMENSION_IDS } from '../../../../rack/constants';
import type { LatentReading } from '../../schema';
import { slotIsOff } from '../../power';

/** A rack slot as the engine gets it. `bypass` runs 0 (playing) to 1 (bypassed). */
export interface NoteHeadSlot {
  slotId: string;
  moduleId: string;
  params?: ParamValues;
  bypass?: number;
  /** A Drum Sequencer's beats (absent: its default beat). */
  pattern?: SlotPattern;
  /** What it plays besides its values (a Sampler's instrument), by the manifest's asset key; absent = the default. */
  assets?: Record<string, string>;
}

export interface NoteHeadsOptions {
  /** The audio context, asked for when a head is built. */
  context(): FaustContext;
  resolve(moduleId: string): ModuleDefinition | null | undefined;
  musicalTime?: MusicalTimeFeed | null;
  /** Plug a head's output into its dimension's chain (nothing when the dimension has none yet). */
  connect(output: AudioNode, dimensionId: string): void;
  /** The tonality the voice plays in now (Deck.tonality): a head starts in it. */
  tonality?: () => Tonality;
  /**
   * Where a note module's expression goes (a definition's `expression`, Axis Notes' mod wheel and
   * pressure): the note router, which owns a dimension's wheels. Without it, straight to the head's note port.
   */
  expression?: (dimensionId: string, value: { mod: number; pressure: number } | null) => void;
  /**
   * The finished program of a head of this shape, when the voice plays a release that carries one
   * (`releasedPrograms.ts`); null builds the head here. Never rejects.
   */
  released?: (shape: readonly VoiceSlot[]) => Promise<FaustArtifact | null>;
  /** Whose heads these are (the voice's id, null for a page's only Orbiter): where a head compiling shows (`headBuilds.ts`). */
  owner?: () => string | null;
  /**
   * The controls of a head built from the release's program that stay fixed while it plays
   * (`fixedControls.ts`): they leave its AudioParams. Absent (the Studio), or null: none.
   */
  fixedControls?: (placed: readonly FixedSlot[], ui: readonly FaustUiItem[]) => ReadonlySet<string> | null;
}

export interface NoteHeads {
  /**
   * Run the note head of a dimension's slots, or stop the one it had when its instrument plays no
   * notes. True once this head runs; false when there is none, or a newer sync overtook this one.
   */
  sync(dimensionId: string, slots: readonly NoteHeadSlot[]): Promise<boolean>;
  /** A value for one of a head's slots. False when no head runs that slot. */
  setParam(dimensionId: string, slotId: string, key: string, value: ParamValue): boolean;
  /**
   * Some of a note module's values, in force together from beat `atBeat` (a pattern switch on the
   * launch grid); null takes back the write still waiting. The slot's kept values are not changed:
   * whoever asked writes them once `done` says the values are in force. False when no head runs the
   * slot (nothing sounds, so nothing waits).
   */
  launch(dimensionId: string, slotId: string, values: ParamValues | null, atBeat?: number, done?: (inForce?: boolean) => void): boolean;
  setBypass(dimensionId: string, slotId: string, bypass: number): boolean;
  /** The note port of a dimension's head, or null. */
  target(dimensionId: string): FaustNotesUnit | null;
  /** The sound leaving a head's instrument (its slot's output, for the meter after it), or null. */
  outputOf(dimensionId: string, slotId: string): AudioNode | null;
  /** Does a released key stay held in this dimension: a generator there has its Hold (`latch`) on, and plays? */
  holds(dimensionId: string): boolean;
  targets(): FaustNotesUnit[];
  /** Plug every head into its dimension again (the chains were rewired). */
  rewire(): void;
  /** The voice's tonality changed: every head plays in it from its next note. */
  setTonality(tonality: Tonality): void;
  /** How many dimensions exist (the body with the most): an LFO input of one that doesn't is heard as the slot's dimension's LFO. */
  setLfoDimensions(dimensions: number): void;
  /** A dimension's clip (null: none). Kept across rebuilds; it plays into the head's entry, through any generator. */
  setClip(dimensionId: string, clip: ClipProgram | null): void;
  /**
   * A launch: `clip` takes a dimension's clip's place from beat `atBeat` on (null: a stop), on the sample.
   * `done` once it is in force (then it is the dimension's clip), false when let go unmade (another launch,
   * taken back, or the head gone). A head rebuilt meanwhile is handed it again. False: no head runs there.
   */
  swapClip(dimensionId: string, clip: ClipProgram | null, atBeat: number, done?: (inForce?: boolean, fromBeat?: number) => void): boolean;
  /** A dimension's launch waiting, taken back (one made meanwhile is undone: the clip in force is handed again). */
  cancelClipSwap(dimensionId: string): void;
  /** A clocked note module's last hit (its step), or null when it steps on its note value. Display only. */
  clockReading(dimensionId: string, slotId: string): ClockReading | null;
  /** What a dimension's Latent Generator plays now and how its model stands, or null with none running. Display only. */
  latentReading(dimensionId: string): LatentReading | null;
  /** A Drum Sequencer's beats changed (null: back to its default beat). False when no head runs that slot. */
  setPattern(dimensionId: string, slotId: string, pattern: SlotPattern | null): boolean;
  /** A slot's asset (a Sampler's instrument): loaded and swapped in under the running head. False when no head runs that slot. */
  setAsset(dimensionId: string, slotId: string, key: string, ref: string): boolean;
  /**
   * The counts the heads' note modules carry into a room (Velocity's notes per pitch class), by
   * dimension and slot: what a room's join snapshot holds.
   */
  carried(): Record<string, Record<string, number[]>>;
  /**
   * A join snapshot's counts for a slot: they replace its own a moment later (CARRY_SETTLE_MS), once
   * the snapshot's held notes have struck and been counted, or once its head runs. The room asks it
   * once per join: a later snapshot never overwrites counts already playing.
   */
  carry(dimensionId: string, slotId: string, counts: readonly number[]): void;
  dispose(): void;
}

interface Placed {
  slot: NoteHeadSlot;
  definition: FaustModuleDefinition;
}

/** A generator the note layer plays, leading the head. */
interface PlayerPlaced {
  slot: NoteHeadSlot;
  definition: PlayerModuleDefinition;
}

/** A head as asked: its program's slots, and the player in front of them (or none). */
interface Ask {
  placed: Placed[];
  player: PlayerPlaced | null;
  /**
   * Another generator the note layer plays (a Latent Generator, its loop decoded on the main thread),
   * or none. The clip plays along with it, as with a player.
   */
  generator: NoteHeadSlot | null;
}

/** A Sampler heading the note head: its instrument, and what its node was built to hold. */
interface HeadSamples {
  slotId: string;
  ref: string;
  floats: number;
  /** The instrument in the node, once one landed. */
  entry: LibraryInstrument | null;
  /** Rises on every load: a load overtaken by a newer one is dropped. */
  generation: number;
}

interface Head extends Ask {
  key: string;
  /** Its dimension: where its modules' LFO inputs read the bank from. */
  dimensionId: string;
  unit: FaustNotesUnit;
  samples: HeadSamples | null;
  /** A Wavetable Synth heads it: its node holds the built-in tables. */
  wavetables: boolean;
  /** A kit's pads are to be sent again (a value they read changed). */
  kitDirty?: boolean;
  /** Its Latent Generator's player, while one leads it. */
  latent?: LatentPlayer | null;
  /** The voices another dimension's voices model plays here, as last sent to its unit (undefined: never sent; the player builds a new clip only when it changed). */
  received?: ClipProgram | null;
}

const LATENT_GENERATOR_ID = 'ps.latentGenerator';

/** Dimensions in the Orbiter's order (I, II, III): the lower one wins a dimension two voices models send to. */
const rank = (dimension: string): number => {
  const i = (DIMENSION_IDS as readonly string[]).indexOf(dimensionNumeral(dimension));
  return i < 0 ? DIMENSION_IDS.length : i;
};
const byRank = (a: string, b: string) => rank(a) - rank(b) || a.localeCompare(b);

/** A dimension takes another's voices unless a module that makes its own notes leads it (`OWNS_NOTES`). */
const takesVoices = (ask: Ask): boolean => !ask.player && !ask.generator && !ask.placed.some(({ definition }) => OWNS_NOTES.has(definition.manifest.id));

/** A kit's lane-written parameters, by definition (`dsp.lanes`): looked up on every write. */
const laneKeys = new WeakMap<FaustModuleDefinition, ReadonlySet<string>>();
const lanesOf = (definition: FaustModuleDefinition): ReadonlySet<string> => {
  let keys = laneKeys.get(definition);
  if (!keys) laneKeys.set(definition, (keys = new Set(definition.manifest.dsp.lanes ?? [])));
  return keys;
};

/** The sample-instrument asset of a head's instrument: its key and the reference the slot plays. */
function samplesOf({ placed }: Ask): { slotId: string; ref: string } | null {
  const { slot, definition } = placed[placed.length - 1];
  const asset = definition.manifest.assets?.find((a) => a.kind === 'sampleInstrument');
  return asset ? { slotId: slot.slotId, ref: slot.assets?.[asset.key] ?? asset.default } : null;
}

/** Does the head's instrument read the built-in wavetables (a Wavetable Synth)? */
function readsWavetables({ placed }: Ask): boolean {
  const { definition } = placed[placed.length - 1];
  return isFaustDefinition(definition) && soundfileOf(definition.dsp.dspMeta?.ui as never) === WAVETABLES_URL;
}

/** A one-shot voice sounds on after its note-off to the end of its zone: the allocator keeps it busy. */
function voiceTail(head: Head): number {
  const { slot } = head.placed[head.placed.length - 1];
  return head.samples?.entry && slot.params?.oneShot === 'on' ? longestZoneSeconds(head.samples.entry) : 0;
}

const NOTE_KINDS = new Set(['generator', 'midi']);
/**
 * Counts carried into a head are set this long after it starts or the snapshot lands: the notes
 * struck again then (a snapshot's held notes, a rebuild's) are counted, and an old program has
 * reported its last counts (the worklet posts them every few blocks).
 */
const CARRY_SETTLE_MS = 250;
/** A join snapshot's counts wait this long for their head; a head built later reads on from its own. */
const CARRY_WAIT_MS = 20000;
/** The release a head is assumed to have when its instrument names none (the envelopes' default). */
const DEFAULT_RELEASE_MS = 200;

/**
 * The slots a dimension's note head is made of, in rack order: its note modules, then its instrument;
 * and the player generator before them, if one leads.
 */
function placeHead(slots: readonly NoteHeadSlot[], resolve: NoteHeadsOptions['resolve']): Ask | null {
  const placed: Placed[] = [];
  let player: PlayerPlaced | null = null;
  let generator: NoteHeadSlot | null = null;
  for (const slot of slots) {
    const definition = resolve(slot.moduleId);
    if (definition && isDrumsPlayerDefinition(definition)) {
      player ??= { slot: { ...slot }, definition };
      continue;
    }
    if (definition?.manifest.render === 'player') {
      generator ??= { ...slot };
      continue;
    }
    if (!definition || !isFaustDefinition(definition)) continue;
    if (NOTE_KINDS.has(definition.kind)) placed.push({ slot: { ...slot }, definition });
    else if (definition.kind === 'instrument') {
      return definition.manifest.plays === 'notes' ? { placed: [...placed, { slot: { ...slot }, definition }], player, generator } : null;
    }
  }
  return null;
}

/** What the unit's player is handed for a Drum Sequencer slot. */
const drumsOf = (player: PlayerPlaced | null): DrumsSlot | null => (player ? {
  slotId: player.slot.slotId,
  pattern: drumPatternOf(player.slot.pattern) ?? DEFAULT_PATTERN,
  values: player.slot.params ?? {},
  bypass: slotIsOff(player.slot),
} : null);

const voiceSlotOf = ({ slot, definition }: Placed): VoiceSlot => ({
  dspFileName: definition.manifest.dsp.file,
  notes: slotNotes(definition.manifest, slot.params ?? {}),
});

/**
 * The shape of the note head these slots make (its note modules in rack order, then its instrument),
 * or null when they make none: what the head's programs are composed from and keyed by. A release
 * sends it, so the programs compiled for it are the ones play mode asks for.
 */
export function headShape(slots: readonly NoteHeadSlot[], resolve: NoteHeadsOptions['resolve']): VoiceSlot[] | null {
  return placeHead(slots, resolve)?.placed.map(voiceSlotOf) ?? null;
}

/** An instrument's program constants as stored are the ones its committed artifact was built with. */
const sameConstants = (slot: VoiceSlot, definition: FaustModuleDefinition) => {
  const stored = slot.notes?.kind === 'instrument' ? slot.notes.constants ?? {} : {};
  const built = programConstants(definition.manifest);
  return Object.entries(built).every(([name, value]) => stored[name] === value);
};

/** How many note voices an instrument's committed artifact plays. */
const committedLanes = (definition: FaustModuleDefinition) => laneAddresses(definition.dsp.dspMeta?.ui as never)?.length ?? 0;

export function createNoteHeads({ context, resolve, musicalTime = null, connect, tonality = () => DEFAULT_TONALITY, released, expression, owner = () => null, fixedControls }: NoteHeadsOptions): NoteHeads {
  const heads = new Map<string, Head>();
  /** The slots each dimension last asked for, with every value since: what a head compiling starts with. */
  const wanted = new Map<string, Ask>();
  /** Rises on every sync of a dimension: a compile that lands after a newer sync is dropped. */
  const generations = new Map<string, number>();
  /** The slots each dimension was last asked to play: what a head is built again from. */
  const asked = new Map<string, readonly NoteHeadSlot[]>();
  /** Shapes whose released program failed here: built in the page from then on. */
  const refused = new Set<string>();
  /** Shapes whose released program failed with its fixed controls: it plays as released from then on. */
  const plainOnly = new Set<string>();
  /** Each released shape's fixed controls, once worked out. */
  const fixedOf = new Map<string, ReadonlySet<string> | null>();
  /** Each dimension's clip, whatever its head is doing. */
  const clips = new Map<string, ClipProgram>();
  /** Each dimension's launch waiting for its beat. */
  const swaps = new Map<string, { clip: ClipProgram | null; atBeat: number; done?: (inForce?: boolean, fromBeat?: number) => void }>();
  /** Hand a head's unit its dimension's launch waiting: made, it becomes the dimension's clip. */
  const sendSwap = (dimensionId: string, unit: FaustNotesUnit): void => {
    const entry = swaps.get(dimensionId);
    if (!entry) return;
    unit.swapClip(entry.clip, entry.atBeat, (inForce = true, fromBeat = entry.atBeat) => {
      // Let go (the unit was rebuilt: the new one has it): nothing to say.
      if (!inForce) return;
      // Made: in force now. Made after a newer launch took its place, it plays until that one is made.
      if (swaps.get(dimensionId) === entry) swaps.delete(dimensionId);
      const { clip } = entry;
      // Made on a transport loop's wrap, it plays from the loop's start: kept so, as the worklet has it.
      if (clip) clips.set(dimensionId, fromBeat === entry.atBeat ? clip : { ...clip, origin: { beat: fromBeat, start: clip.origin?.start ?? 0 } });
      else clips.delete(dimensionId);
      followed(dimensionId);
      entry.done?.(true, fromBeat);
    });
  };
  /** A dimension's launch let go unmade: whoever asked may ask again. */
  const letSwapGo = (dimensionId: string): void => {
    const entry = swaps.get(dimensionId);
    if (!entry) return;
    swaps.delete(dimensionId);
    entry.done?.(false);
  };
  /** Counts handed in for a slot whose head doesn't run yet, by dimension and slot, with when. */
  const carries = new Map<string, Map<string, { counts: readonly number[]; at: number }>>();
  const clock = () => (typeof performance === 'undefined' ? Date.now() : performance.now());
  /** Counts set on a head once what is struck at its start (held notes, a rebuild's) has been counted. */
  const settle = (dimensionId: string, head: Head, apply: () => void) => setTimeout(() => {
    if (!disposed && heads.get(dimensionId) === head) apply();
  }, CARRY_SETTLE_MS);
  /** A Latent Generator leading the head: its player follows the slot (made the first time), else none. */
  const updateLatent = (dimensionId: string, head: Head) => {
    const slot = head.generator?.moduleId === LATENT_GENERATOR_ID ? head.generator : null;
    if (!slot) {
      if (head.latent) {
        head.latent.dispose();
        head.latent = null;
        head.received = undefined;
      }
      playReceived(dimensionId, head);
      return;
    }
    if (!head.latent) {
      // Voices another dimension sent here stop: its own generator plays now (its loop when it has one).
      // (a head built anew in the same sync has sent none yet: what latentClips holds says it too).
      // Only `sync` gets here, and it runs `syncClocks` next: the followers hear it then.
      if (head.received || latentClips.get(dimensionId)) {
        latentClips.set(dimensionId, null);
        head.unit.setLatent(null);
      }
      head.latent = new LatentPlayer(latentSink(head), tonality(), dimensionId);
      head.received = undefined;
    }
    head.latent.update(slot.params, slotIsOff(slot));
    // The dimensions it sends voices to play at its Rate, on its clock: theirs again.
    const rhythm = `${slot.params?.rate ?? ''}|${slot.params?.clock ?? ''}|${slot.params?.model ?? ''}`;
    if (rhythm !== latentRhythms.get(dimensionId)) {
      latentRhythms.set(dimensionId, rhythm);
      if (sentVoices.has(dimensionId)) syncClocks();
    }
  };
  /** Each voices model's voices for other dimensions: by the dimension sending them, then by where they play. */
  const sentVoices = new Map<string, ReadonlyMap<string, SentVoices>>();
  /** Who plays voices into a dimension: the lowest-numbered dimension sending there, while it takes voices. */
  /** Each dimension voices are sent to, and the lowest-numbered sender: worked out in `setSent`, read on every clock pass. */
  const winners = new Map<string, string>();
  const rankSenders = () => {
    winners.clear();
    sentVoices.forEach((sent, from) => sent.forEach((_, to) => {
      const was = winners.get(to);
      if (to !== from && (!was || byRank(from, was) < 0)) winners.set(to, from);
    }));
  };
  const senderOf = (dimensionId: string, ask: Ask | undefined = heads.get(dimensionId)): string | null =>
    (ask && takesVoices(ask) ? winners.get(dimensionId) ?? null : null);
  const receivedBy = (dimensionId: string, ask?: Ask): SentVoices | null => {
    const from = senderOf(dimensionId, ask);
    return from ? sentVoices.get(from)?.get(dimensionId) ?? null : null;
  };
  /** The voices a dimension plays of another's model to its unit (its own Latent Generator plays its own). A head being built is passed in: it isn't in `heads` yet. */
  function playReceived(dimensionId: string, head: Head | undefined = heads.get(dimensionId)): void {
    if (disposed || !head || head.latent) return;
    const clip = receivedBy(dimensionId, head)?.clip ?? null;
    if (clip === (head.received ?? null)) return;
    head.received = clip;
    latentClips.set(dimensionId, clip);
    head.unit.setLatent(clip);
    followed(dimensionId);
  }
  /** Each Latent Generator's Rate, clock and model as last seen. */
  const latentRhythms = new Map<string, string>();
  /** Each dimension's Latent loop as its player last sent it (a follower's clock plays it too). */
  const latentClips = new Map<string, ClipProgram | null>();
  /** Where a head's Latent Generator sends its loop: the head's unit, and the clocks that follow it. */
  const latentSink = (head: Head) => ({
    setLatent(clip: ClipProgram | null) {
      latentClips.set(head.dimensionId, clip);
      head.unit.setLatent(clip);
      followed(head.dimensionId);
    },
    /** A voices model's voices for other dimensions: each plays where it is sent (if that dimension takes voices). */
    setSent(sent: ReadonlyMap<string, SentVoices>) {
      if (disposed) return;
      const was = sentVoices.get(head.dimensionId);
      if (sent.size) sentVoices.set(head.dimensionId, sent);
      else sentVoices.delete(head.dimensionId);
      rankSenders();
      const touched = new Set([...(was?.keys() ?? []), ...sent.keys()]);
      touched.forEach((dimensionId) => playReceived(dimensionId));
      // Who plays where changed: the clocks again. A new loop alone reaches its followers through
      // playReceived (`followed`).
      const before = [...(was?.keys() ?? [])].sort().join(',');
      const after = [...sent.keys()].sort().join(',');
      if (before !== after) syncClocks();
    },
  });
  /**
   * What a head plays of its dimension's clip: all of it, along with a player or a generator the note
   * layer plays (they sit outside the chain: the clip's notes reach the instrument as theirs do).
   */
  const clipFor = (dimensionId: string): ClipProgram | null => clips.get(dimensionId) ?? null;
  let disposed = false;
  /** How many dimensions exist (the body with the most; all until the engine says). */
  let lfoDimensions = dimensionCount(null);

  const instrumentIndex = (head: Head) => head.placed.length - 1;

  /**
   * What a dimension leads with, for these lanes: its Drum Sequencer (by voice), else its Latent loop,
   * else its Step Sequencer (every note). None: it has no source, or its generator follows a clock
   * itself (no chains).
   */
  function sourceOf(dimensionId: string, lanes: ClockLanes): ClockSourceSlot | null {
    const ask = wanted.get(dimensionId);
    if (!ask) return null;
    if (ask.player) return lanes === 'notes' ? null : { kind: 'drums', drums: drumsOf(ask.player)! };
    if (ask.generator?.moduleId === LATENT_GENERATOR_ID) {
      const latent = heads.get(dimensionId)?.latent;
      // Percussion leads by lane, a melody with every note: lanes picked on the other kind are no source.
      const drums = latent?.reading.loop ? latent.reading.loop.kind === 'drums' : ask.generator.params?.kind === 'drums';
      if (parseClock(ask.generator.params?.clock) || (lanes !== 'notes' && !drums)) return null;
      return { kind: 'clip', clip: latentClips.get(dimensionId) ?? null };
    }
    // Another dimension's voices played here lead as they play: on that one's clock (a clocked one leads none).
    const from = senderOf(dimensionId, ask);
    if (from) {
      const sent = sentVoices.get(from)?.get(dimensionId);
      if (parseClock(heads.get(from)?.latent?.clockValues().clock) || (lanes !== 'notes' && !sent?.drums)) return null;
      return { kind: 'clip', clip: latentClips.get(dimensionId) ?? null };
    }
    const index = ask.placed.findIndex(({ definition }) => definition.manifest.id === STEP_SEQUENCER_ID);
    if (index >= 0) {
      const { slot } = ask.placed[index];
      if (lanes !== 'notes' || parseClock(slot.params?.clock)) return null;
      return { kind: 'steps', values: slot.params ?? {}, slot: index, bypass: slotIsOff(slot) };
    }
    return null;
  }

  /** A clock for a Rate set to `values` in `dimensionId`: its source in another dimension, or null. */
  function clockFor(dimensionId: string, values: Readonly<Record<string, unknown>> | undefined): ClockSlot | null {
    const choice = parseClock(values?.clock);
    if (!choice || choice.dimension === dimensionId) return null;
    const source = sourceOf(choice.dimension, choice.lanes);
    if (!source) return null;
    const bar = musicalTime?.current()?.bar ?? { n: 4, d: 1 };
    const value = noteValueAt(values?.rate);
    // A figure that starts again on a line (the Arpeggiator's Restart) counts from that line's first hit.
    const restart = RESTARTS.find((r) => r.id === values?.restart);
    const windowBeats = restart ? restart.beats || (restart.bars * bar.n) / bar.d : 0;
    return {
      dimension: choice.dimension, source, lanes: choice.lanes, fallbackBeats: value.bars ? (value.bars * bar.n) / bar.d : value.n / value.d, windowBeats,
      gate: choice.mode === 'gate',
    };
  }

  /** The clock of a head's note module (a FAUST slot), or null. */
  function clockOf(head: Head, index: number): ClockSlot | null {
    const { slot, definition } = head.placed[index];
    const clock = findParam(definition.manifest, 'clock') ? clockFor(head.dimensionId, slot.params) : null;
    // Stepping on hits, a Step Sequencer walks its steps that are on: every hit plays a note.
    return clock && !clock.gate && definition.manifest.id === STEP_SEQUENCER_ID ? { ...clock, walk: slot.params ?? {} } : clock;
  }

  /** The values a head's Latent loop steps by: its own Latent Generator's, or the one's whose voices it plays. */
  const latentValuesOf = (head: Head): Readonly<Record<string, unknown>> | undefined => {
    if (head.generator?.moduleId === LATENT_GENERATOR_ID) return head.latent?.clockValues() ?? head.generator.params;
    const from = senderOf(head.dimensionId);
    return from ? heads.get(from)?.latent?.clockValues() : undefined;
  };
  /** The clock of a head's Latent loop (the note layer's own player), or null. */
  const latentClockOf = (head: Head): ClockSlot | null => {
    const values = latentValuesOf(head);
    return values ? clockFor(head.dimensionId, values) : null;
  };

  /** A clock and its source's data to a unit's slot. */
  function applyClock(unit: FaustNotesUnit, index: number, clock: ClockSlot | null): void {
    unit.setClock(index, clock);
    const source = clock?.source;
    if (!source) return;
    if (source.kind === 'drums') {
      unit.setClockValues(index, source.drums.values);
      unit.setClockPattern(index, source.drums.pattern);
      unit.setClockBypass(index, source.drums.bypass);
    } else if (source.kind === 'steps') {
      unit.setClockValues(index, source.values);
      unit.setClockBypass(index, source.bypass);
    } else unit.setClockClip(index, source.clip);
  }

  /** Every head's clocks as the dimensions stand now: a source come, gone or changed reaches its followers. */
  function syncClocks(): void {
    heads.forEach((head) => {
      head.placed.forEach((_, index) => applyClock(head.unit, index, clockOf(head, index)));
      applyClock(head.unit, LATENT_CLOCK_SLOT, latentClockOf(head));
    });
  }

  /** A head's slot that can lead other dimensions' clocks: its Step Sequencer. */
  const leads = ([head, index]: [Head, number]) => head.placed[index]?.definition.manifest.id === STEP_SEQUENCER_ID;

  /** A dimension's source changed (a value, its power, its clip or loop): its followers' clocks again. */
  function followed(dimensionId: string): void {
    if (disposed) return;
    for (const [head, index] of following(dimensionId)) applyClock(head.unit, index, index === LATENT_CLOCK_SLOT ? latentClockOf(head) : clockOf(head, index));
  }

  // A new meter moves a bar-long note value's span: the clocks again (unchanged ones cost nothing).
  let clockBar = '';
  const stopClockMeter = musicalTime?.subscribe?.(() => {
    const bar = musicalTime.current()?.bar;
    const key = bar ? `${bar.n}/${bar.d}` : '';
    if (key === clockBar) return;
    clockBar = key;
    if (!disposed) syncClocks();
  }) ?? (() => {});

  /** The heads whose clocks follow this dimension: their unit and slot. */
  function followers(dimensionId: string): Array<[FaustNotesUnit, number]> {
    return following(dimensionId).map(([head, index]) => [head.unit, index]);
  }

  /** The heads' slots whose Rate follows this dimension: a note module's, or a Latent Generator's (`LATENT_CLOCK_SLOT`). */
  function following(dimensionId: string): Array<[Head, number]> {
    const found: Array<[Head, number]> = [];
    heads.forEach((head) => {
      if (head.dimensionId === dimensionId) return;
      head.placed.forEach(({ slot }, index) => {
        if (parseClock(slot.params?.clock)?.dimension === dimensionId) found.push([head, index]);
      });
      // Its Latent loop: its own generator's Rate, or the sender's whose voices it plays.
      if (parseClock(latentValuesOf(head)?.clock)?.dimension === dimensionId) found.push([head, LATENT_CLOCK_SLOT]);
    });
    return found;
  }

  /** A kit's pads to its unit, now (the unit compares, so the same pads again cost nothing). */
  function kitNow(head: Head): void {
    const { slot, definition } = head.placed[instrumentIndex(head)];
    if (definition.kit) head.unit.setKit(definition.kit(slot.params ?? {}, { sampleRate: Number(context().sampleRate) || 48000 }));
  }

  /** A kit's pads, sent once the current task's values are all in (an axis moves several at once). */
  function sendKit(head: Head): void {
    if (head.kitDirty) return;
    head.kitDirty = true;
    queueMicrotask(() => {
      head.kitDirty = false;
      if (!disposed) kitNow(head);
    });
  }

  /** The instrument controls each head's note modules play now (their `expression`), or null for none: what goes back to rest. */
  const playing = new WeakMap<Head, { mod: number; pressure: number } | null>();

  /**
   * A note module's expression (Axis Notes' mod wheel and pressure) on its head's instrument: worked
   * from the slot's values on every write, so it moves with an axis as the module's other values do,
   * and sent only when it changes. Nothing while it says null or the slot is bypassed; the controls go
   * back to rest once when it turns so.
   */
  function playExpression(head: Head, index: number): void {
    const { slot, definition } = head.placed[index];
    if (!definition.expression) return;
    const next = slotIsOff(slot) ? null : definition.expression(slot.params ?? {});
    const was = playing.get(head) ?? null;
    if (next === was || (next && was && next.mod === was.mod && next.pressure === was.pressure)) return;
    playing.set(head, next);
    if (expression) expression(head.dimensionId, next);
    else head.unit.setExpression({ ...(next ?? { mod: 0, pressure: 0 }) });
  }

  function write(head: Head, index: number, key: string, value: ParamValue): void {
    const { definition } = head.placed[index];
    if (definition.expression) playExpression(head, index);
    const instrument = index === instrumentIndex(head);
    // A kit's pad values reach its lanes through the note layer.
    if (instrument && lanesOf(definition).has(key)) {
      sendKit(head);
      return;
    }
    // No control: a parameter that shapes the program (polyphony), which a sync rebuilds; or the
    // instrument's Mono and Legato, which its unit hands to the note layer by key.
    const label = definition.manifest.dsp.controls[key] ?? (instrument && (key === MONO_KEY || key === LEGATO_KEY) ? key : undefined);
    if (!label) return;
    // An LFO input is heard as the LFO it reads in the head's dimension (`heardValue`); any other value
    // (most writes, an axis's every move) goes as it is.
    const heard = lfoInputDefaults(definition.manifest).has(key)
      ? heardValue(definition.manifest, key, value, { dimensions: lfoDimensions, place: dimensionPlace(head.dimensionId) })
      : value;
    const next = Number(controlValue(definition.manifest, key, heard));
    if (!Number.isFinite(next)) return;
    if (instrument) head.unit.setParam(label, next);
    else head.unit.setSlotParam(index, label, next);
    // A kit's pads may read its own controls too (a kit-wide Decay sets every pad's busy time): sent
    // again, and the unit drops pads that didn't change.
    if (instrument && isKitManifest(definition.manifest)) sendKit(head);
    if (instrument && key === 'oneShot') head.unit.setVoiceTail(voiceTail(head));
  }

  function bypass(head: Head, index: number, level: number): void {
    // The instrument fades (and releases every note); a note module's bypass is a switch in the
    // note domain, taking effect from the next note (ps_notes.lib).
    if (index === instrumentIndex(head)) head.unit.setBypass(level);
    else head.unit.setSlotParam(index, 'bypass', level >= 0.5 ? 1 : 0);
  }

  function applyAll(head: Head): void {
    // A kit's pads go first, at once: a strike must never reach a kit that has none yet. Its pad
    // values are in them, so they aren't written (and the kit computed) again one by one.
    const { definition } = head.placed[instrumentIndex(head)];
    const kit = isKitManifest(definition.manifest);
    if (kit) kitNow(head);
    head.placed.forEach(({ slot }, index) => {
      Object.entries(slot.params ?? {}).forEach(([key, value]) => {
        if (kit && index === instrumentIndex(head) && lanesOf(definition).has(key)) return;
        write(head, index, key, value);
      });
      bypass(head, index, Number(slot.bypass) || 0);
    });
  }

  /** The longest of the instrument's release times (a second amp's counts too). */
  function releaseSeconds(head: Head): number {
    const { slot, definition } = head.placed[instrumentIndex(head)];
    // A kit's strikes ring on after it goes, up to their longest.
    if (isKitManifest(definition.manifest)) return head.unit.kitRing();
    const longest = Math.max(...releaseKeys(definition.manifest).map((key) => {
      const stored = Number(slot.params?.[key]);
      const param = findParam(definition.manifest, key);
      return Number.isFinite(stored) ? stored : param?.type === 'float' ? param.default : DEFAULT_RELEASE_MS;
    }));
    return (Number.isFinite(longest) ? longest : DEFAULT_RELEASE_MS) / 1000;
  }

  function plug(dimensionId: string, head: Head): void {
    try { head.unit.output.disconnect(); } catch { /* not connected yet */ }
    connect(head.unit.output, dimensionId);
  }

  /**
   * Load the head's instrument and swap it in. One that doesn't fit the node rebuilds the head with
   * room for it. Every step says where it is (`instrumentLoads`), so the panel shows it.
   */
  function loadSamples(dimensionId: string, head: Head): void {
    const samples = head.samples;
    if (!samples) return;
    samples.generation += 1;
    const { generation, ref, slotId } = samples;
    const current = () => !disposed && heads.get(dimensionId) === head && samples.generation === generation;
    const retry = () => { if (heads.get(dimensionId) === head) loadSamples(dimensionId, head); };
    const rate = Number(context().sampleRate ?? 48000);
    setInstrumentLoad(dimensionId, slotId, { state: 'loading', ref, progress: 0 }, retry);
    // What was drawn before this instrument, once this one is drawn (undefined until then).
    let shown: InstrumentHeld | null | undefined;
    void (async () => {
      try {
        const entry = await instrumentEntry(ref);
        if (!current()) return;
        if (instrumentFloats(entry, rate) > samples.floats) {
          // A new node with room for it, built from the latest ask (every value and asset since).
          const ask = wanted.get(dimensionId);
          const slots = ask ? [...(ask.player ? [ask.player.slot] : []), ...ask.placed.map(({ slot }) => slot)] : null;
          const built = slots ? await sync(dimensionId, slots, true) : false;
          if (!built && current()) setInstrumentLoad(dimensionId, slotId, { state: 'failed', ref, note: 'the voice couldn\'t make room for it' });
          return;
        }
        const loaded = await loadInstrument(ref, rate, (progress) => {
          if (current()) setInstrumentLoad(dimensionId, slotId, { state: 'loading', ref, progress });
        });
        if (!current()) return;
        // Every file in, decoded: the screen draws it now, before the node has it (the node answers
        // only once audio runs). `ready` still waits for the node: what plays it (an embed) waits on that.
        shown = instrumentHeld(dimensionId, slotId);
        setInstrumentHeld(dimensionId, slotId, { ref, entry, peaks: loaded.peaks });
        // The old instrument's notes end; the node fades them out as it swaps.
        head.unit.allNotesOff();
        const error = await head.unit.loadSamples(instrumentMessage(ref, loaded.zones, rate, entry.keymap.kind !== 'kit'));
        if (!current()) return;
        if (error) throw new Error(error);
        samples.entry = entry;
        // A kit's keys are sounds: a note's tune moves the sound's pitch, never the key.
        head.unit.setTuned(entry.keymap.kind === 'kit');
        head.unit.setVoiceTail(voiceTail(head));
        setInstrumentLoad(dimensionId, slotId, { state: 'ready', ref });
      } catch (error) {
        if (!current()) return;
        // The node kept the instrument before: so does what draws it.
        if (shown) setInstrumentHeld(dimensionId, slotId, shown);
        setInstrumentLoad(dimensionId, slotId, { state: 'failed', ref, note: error instanceof Error ? error.message : String(error) });
      }
    })();
  }

  /**
   * Put the built-in tables into a Wavetable Synth's node: fetched once for every head, sent once a
   * node. The node plays silence until they land (a failed fetch is tried again by the next build).
   */
  function loadWavetables(dimensionId: string, head: Head): void {
    if (!head.wavetables) return;
    const rate = Number(context().sampleRate ?? 48000);
    void wavetableFloats()
      // A copy each node: the message's floats are transferred to the node, the cached set stays whole.
      .then((audio) => (!disposed && heads.get(dimensionId) === head ? head.unit.loadSamples(wavetablesMessage(audio.slice(), rate)) : null))
      .then((error) => { if (error) throw new Error(error); })
      .catch((error) => console.warn('[noteHeads] the wavetables did not load', error));
  }

  /** Stop a dimension's head: its notes run their release, then it goes. */
  function drop(dimensionId: string): void {
    noteHoldsChanged();
    const head = heads.get(dimensionId);
    if (!head) return;
    heads.delete(dimensionId);
    letSwapGo(dimensionId);
    head.latent?.dispose();
    // What it played of a Latent loop (its own, or voices another dimension sent it) leads no clock now.
    latentClips.delete(dimensionId);
    if (head.samples) clearInstrumentLoad(dimensionId, head.samples.slotId);
    // Its Drum Sequencer stops at once; its notes run their release (a kit's strikes ring out).
    head.unit.retire();
    noteTargetsChanged();
    setTimeout(() => head.unit.dispose(), Math.ceil(releaseSeconds(head) * 1000) + 50);
  }

  /** A slot of an ask, the player's and the generator's included. */
  const slotIn = (ask: Ask | undefined, slotId: string): NoteHeadSlot | undefined =>
    (ask?.player?.slot.slotId === slotId ? ask.player.slot
      : ask?.generator?.slotId === slotId ? ask.generator
        : ask?.placed.find(({ slot }) => slot.slotId === slotId)?.slot);

  /** Keep a value on the dimension's last ask (and on the running head's copy, when it is that ask). */
  const keep = (dimensionId: string, slotId: string, change: (slot: NoteHeadSlot) => void): boolean => {
    const asked = slotIn(wanted.get(dimensionId), slotId);
    const running = slotIn(heads.get(dimensionId), slotId);
    if (asked) change(asked);
    if (running && running !== asked) change(running);
    return !!(asked || running);
  };

  /** The latch parameter of a slot of the dimension's last ask, if its module has one. */
  const latchOf = (dimensionId: string, slotId: string): string | undefined =>
    wanted.get(dimensionId)?.placed.find(({ slot }) => slot.slotId === slotId)?.definition.manifest.latch;

  /** The running head whose player is this slot. */
  const playerHead = (dimensionId: string, slotId: string): Head | null => {
    const head = heads.get(dimensionId);
    return head?.player?.slot.slotId === slotId ? head : null;
  };

  const headSlot = (dimensionId: string, slotId: string): [Head, number] | null => {
    const head = heads.get(dimensionId);
    const index = head ? head.placed.findIndex(({ slot }) => slot.slotId === slotId) : -1;
    return head && index >= 0 ? [head, index] : null;
  };

  /** Run a dimension's head; `rebuild` builds a new unit even for the same shape (an instrument that needs more room). */
  async function sync(dimensionId: string, slots: readonly NoteHeadSlot[], rebuild = false): Promise<boolean> {
      const generation = (generations.get(dimensionId) ?? 0) + 1;
      generations.set(dimensionId, generation);
      // A newer ask takes the dimension: an older compile no longer shows; this one shows until its head is in place.
      clearHeadBuild(owner(), dimensionId);
      try {
      asked.set(dimensionId, slots);
      const ask = placeHead(slots, resolve);
      if (!ask) {
        wanted.delete(dimensionId);
        asked.delete(dimensionId);
        drop(dimensionId);
        syncClocks();
        return false;
      }
      const { placed } = ask;
      wanted.set(dimensionId, ask);
      noteHoldsChanged();
      const shape = placed.map(voiceSlotOf);
      const key = voiceCacheKey(shape);
      const current = heads.get(dimensionId);
      const wantSamples = samplesOf(ask);
      if (current && current.key === key && !rebuild) {
        current.placed = placed;
        current.player = ask.player;
        current.generator = ask.generator;
        applyAll(current);
        if (wantSamples && current.samples && wantSamples.ref !== current.samples.ref) {
          current.samples.ref = wantSamples.ref;
          loadSamples(dimensionId, current);
        }
        current.unit.setDrums(drumsOf(ask.player));
        current.unit.setClip(clipFor(dimensionId));
        updateLatent(dimensionId, current);
        syncClocks();
        return true;
      }
      const lone = placed[0].definition;
      const polyphony = shape[0].notes?.kind === 'instrument' ? shape[0].notes.polyphony : 0;
      // The committed artifact is built at the instrument's default constants (unison Off).
      let composed = placed.length > 1 || polyphony !== committedLanes(lone) || !sameConstants(shape[0], lone);
      let unit: FaustNotesUnit;
      // A composed program in hand, and the context it was built on: a failure past that point, with
      // the context alive, is the program's (not a closed context's), so it is not kept.
      let programInHand = false;
      // The head is a release's finished program: one that fails is built in the page instead, once.
      let fromRelease = false;
      // It runs with its fixed controls out of its AudioParams (`fixedControls.ts`).
      let withFixed = false;
      let audioContext: FaustContext | null = null;
      let samples: HeadSamples | null = null;
      const wavetables = readsWavetables(ask);
      try {
        audioContext = context();
        if (wantSamples) {
          // The node holds the instrument it is built for: its size from the library's manifest (no
          // sample needed yet), or the budget when the manifest can't be read now.
          const rate = Number(audioContext.sampleRate ?? 48000);
          const floats = await instrumentEntry(wantSamples.ref).then((entry) => instrumentFloats(entry, rate), () => BUDGET_FLOATS);
          samples = { ...wantSamples, floats, entry: null, generation: 0 };
        }
        let artifact: FaustArtifact;
        // A release's finished program first, for every head (an instrument alone too: a release keeps
        // its sound, whatever the instrument's own program has become since): no compiler loaded,
        // nothing built here. One that does not register is left, and the head is built as without a release.
        const finished = released && !refused.has(key) ? await released(shape) : null;
        // What nothing in play can move leaves the AudioParams: the same program, registered with its list
        // (only that one: a registration evaluates the runtime on the audio thread). Once that failed for
        // this shape, or the list can't be read, the program plays as released.
        let fixed: ReadonlySet<string> | null = null;
        if (finished && !plainOnly.has(key)) {
          try {
            // Decided once per shape: it depends only on the release's rack and the program.
            if (!fixedOf.has(key)) fixedOf.set(key, fixedControls?.(placed, finished.dspMeta.ui ?? []) ?? null);
            fixed = fixedOf.get(key) ?? null;
          } catch (error) {
            console.warn('[noteHeads] could not tell which controls stay fixed; the program plays as released', error);
          }
        }
        const register = (program: FaustArtifact) => registerFaustModule(audioContext!, program).then(() => true, (error) => {
          console.warn('[noteHeads] the release\'s program did not register', error);
          return false;
        });
        let candidate = finished && fixed?.size ? withFixedControls(finished, fixed) : finished;
        let ready = candidate ? await register(candidate) : false;
        if (!ready && candidate && candidate !== finished) {
          plainOnly.add(key);
          candidate = finished;
          ready = await register(finished!);
        }
        if (ready) {
          artifact = candidate!;
          withFixed = candidate !== finished;
          // A released program is always a composed one: its instrument's controls sit under its slot.
          composed = true;
          fromRelease = true;
        } else if (composed) {
          // A real compile (seconds the first time a chain is used) shows on its modules' panels.
          try {
            artifact = await (await import('./noteHead')).compileNoteHead(shape, () => {
              if (generations.get(dimensionId) === generation) setHeadBuild(owner(), dimensionId, generation, placed.map(({ slot }) => slot.slotId));
            });
          } catch (error) {
            // No compiler (a production build): an instrument alone still plays, at its own polyphony.
            if (placed.length > 1) throw error;
            console.warn('[noteHeads] polyphony needs the browser compiler; playing the instrument as built', error);
            composed = false;
            artifact = lone.dsp;
          }
        } else {
          artifact = lone.dsp;
        }
        // Only a program compiled here is kept on the device, so only that one is forgotten when it fails.
        programInHand = composed && !ready;
        await registerFaustModule(audioContext, artifact);
        // Compiled here before its node exists: the audio thread runs it warm, and the others play on.
        await warmFaustModule(audioContext, artifact, () => !disposed && generations.get(dimensionId) === generation);
        if (disposed || generations.get(dimensionId) !== generation) return false;
        unit = createFaustNotesUnit({
          context: audioContext,
          artifact,
          dimension: dimensionId,
          instrumentSlot: composed ? placed.length - 1 : undefined,
          musicalTime,
          tonality: tonality(),
          releaseKeys: releaseKeys(placed[placed.length - 1].definition.manifest),
          // A processor that cannot be built says so only after its node exists: the head is then
          // already in place and silent. Built again, in the page this time.
          ...(fromRelease ? { onProcessorError: () => {
            if (disposed || heads.get(dimensionId)?.unit !== unit) return;
            console.warn(`[noteHeads] the release's program failed in its processor; ${withFixed ? 'playing it as released' : 'building the head here'}`);
            (withFixed ? plainOnly : refused).add(key);
            void sync(dimensionId, asked.get(dimensionId) ?? slots, true);
          } } : {}),
          ...(samples ? { processorOptions: { [SAMPLES_OPTION]: { floats: samples.floats } } } : {}),
          ...(wavetables ? { processorOptions: { [SAMPLES_OPTION]: { floats: WAVETABLE_FLOATS } } } : {}),
        });
      } catch (error) {
        if (fromRelease && !refused.has(key) && audioContext?.state !== 'closed') {
          console.warn(`[noteHeads] the release's program did not build; ${withFixed ? 'playing it as released' : 'building the head here'}`, error);
          (withFixed ? plainOnly : refused).add(key);
          return generations.get(dimensionId) === generation ? sync(dimensionId, slots, rebuild) : false;
        }
        console.warn('[noteHeads] the note head did not build; the dimension keeps what it had', error);
        // A composed program that failed to build is not kept: the next try compiles it afresh.
        const closed = audioContext?.state === 'closed';
        if (programInHand && !closed) void import('./noteHead').then(({ forgetNoteHead }) => forgetNoteHead(shape)).catch(() => {});
        return false;
      }
      // Every value set while it compiled: the latest ask for this shape.
      const latest = wanted.get(dimensionId) ?? ask;
      // The Latent Generator's player goes on with the new unit: what it decoded plays on.
      const head: Head = { key, dimensionId, placed: latest.placed, player: latest.player, generator: latest.generator, unit, samples, wavetables, latent: current?.latent ?? null };
      if (current) current.latent = null;
      head.latent?.bind(latentSink(head));
      // The latest ask's instrument (it may have changed while the head built).
      const latestSamples = samplesOf(latest);
      if (samples && latestSamples) samples.ref = latestSamples.ref;
      applyAll(head);
      // The counts its modules carry read on: a join snapshot's waiting for it, else the old
      // program's. Set once what the start strikes again (held notes) has been counted here, and
      // the old program has reported its last.
      const waiting = carries.get(dimensionId);
      carries.delete(dimensionId);
      const old = current;
      settle(dimensionId, head, () => {
        const before = old ? old.unit.carried() : {};
        head.placed.forEach(({ slot }, index) => {
          const kept = waiting?.get(slot.slotId);
          const was = old ? old.placed.findIndex((p) => p.slot.slotId === slot.slotId) : -1;
          const counts = kept && clock() - kept.at < CARRY_WAIT_MS ? kept.counts : was >= 0 ? before[was] : undefined;
          if (counts) unit.carry(index, counts);
        });
      });
      unit.setDrums(drumsOf(head.player));
      unit.setClip(clipFor(dimensionId));
      sendSwap(dimensionId, unit);
      updateLatent(dimensionId, head);
      if (current) rebuildNotesUnit(current.unit, unit, releaseSeconds(current));
      heads.set(dimensionId, head);
      head.placed.forEach((_, index) => playExpression(head, index));
      plug(dimensionId, head);
      noteTargetsChanged();
      loadSamples(dimensionId, head);
      loadWavetables(dimensionId, head);
      syncClocks();
      return true;
      } finally {
        clearHeadBuild(owner(), dimensionId, generation);
      }
  }

  return {
    sync: (dimensionId, slots) => sync(dimensionId, slots),

    setParam(dimensionId, slotId, key, value) {
      const asked = keep(dimensionId, slotId, (slot) => { slot.params = { ...(slot.params ?? {}), [key]: value }; });
      const drums = playerHead(dimensionId, slotId);
      if (drums) {
        drums.unit.setDrumValues({ [key]: value });
        for (const [unit, index] of followers(dimensionId)) unit.setClockValues(index, { [key]: value });
        return true;
      }
      const head = heads.get(dimensionId);
      if (head?.generator?.slotId === slotId) {
        updateLatent(dimensionId, head);
        // Its Rate picks a source or a note value: its clock follows.
        if (key === 'clock' || key === 'rate') syncClocks();
        return true;
      }
      const found = headSlot(dimensionId, slotId);
      if (found) write(found[0], found[1], key, value);
      // A Rate that picks a source or a note value (or a Restart line): its clock follows; a leading
      // Step Sequencer's edit reaches its followers. Nothing else in a head can move a clock.
      if (found && (key === 'clock' || key === 'rate' || key === 'restart')) syncClocks();
      else if (found && leads(found)) {
        followed(dimensionId);
        // A following Step Sequencer: which of its steps are on moves its clock's walk.
        if (walksOn(key)) applyClock(found[0].unit, found[1], clockOf(found[0], found[1]));
      }
      if (latchOf(dimensionId, slotId) === key) noteHoldsChanged();
      return asked || !!found;
    },

    launch(dimensionId, slotId, values, atBeat = 0, done) {
      const found = headSlot(dimensionId, slotId);
      if (!found) return false;
      const [head, index] = found;
      if (!values) {
        head.unit.launchSlot(index, null);
        return true;
      }
      const { manifest } = head.placed[index].definition;
      const writes: Record<string, number> = {};
      Object.entries(values).forEach(([key, value]) => {
        const label = manifest.dsp.controls[key];
        const next = Number(controlValue(manifest, key, value));
        if (label && Number.isFinite(next)) writes[label] = next;
      });
      head.unit.launchSlot(index, writes, atBeat, done);
      return true;
    },

    setBypass(dimensionId, slotId, level) {
      const asked = keep(dimensionId, slotId, (slot) => { slot.bypass = level; });
      const drums = playerHead(dimensionId, slotId);
      if (drums) {
        drums.unit.setDrumBypass(level >= 0.5);
        for (const [unit, index] of followers(dimensionId)) unit.setClockBypass(index, level >= 0.5);
        return true;
      }
      // A generator the main thread decodes (its bypass kept above, on the ask and the running head):
      // off, its loop stops; the clip plays either way.
      const head = heads.get(dimensionId);
      if (head?.generator?.slotId === slotId) {
        updateLatent(dimensionId, head);
        return true;
      }
      const found = headSlot(dimensionId, slotId);
      if (found) {
        bypass(found[0], found[1], level);
        playExpression(found[0], found[1]);
        if (leads(found)) followed(dimensionId);
      }
      if (latchOf(dimensionId, slotId)) noteHoldsChanged();
      return asked || !!found;
    },

    holds: (dimensionId) => (wanted.get(dimensionId)?.placed ?? []).some(({ slot, definition }) => {
      const latch = definition.manifest.latch;
      return !!latch && slot.params?.[latch] === 'on' && !(slotIsOff(slot));
    }),

    target: (dimensionId) => heads.get(dimensionId)?.unit ?? null,
    outputOf: (dimensionId, slotId) => {
      const head = heads.get(dimensionId);
      return head && head.placed[head.placed.length - 1]?.slot.slotId === slotId ? head.unit.output : null;
    },
    targets: () => [...heads.values()].map((head) => head.unit),

    rewire() {
      heads.forEach((head, dimensionId) => plug(dimensionId, head));
    },

    setTonality(next) {
      heads.forEach((head) => {
        head.unit.setTonality(next);
        head.latent?.setTonality(next);
      });
    },

    latentReading: (dimensionId) => heads.get(dimensionId)?.latent?.reading ?? null,

    clockReading(dimensionId, slotId) {
      // The Latent Generator's clock is the head's own (no FAUST slot).
      const head = heads.get(dimensionId);
      if (head?.generator?.slotId === slotId) return head.unit.clockReading(LATENT_CLOCK_SLOT);
      const found = headSlot(dimensionId, slotId);
      return found ? found[0].unit.clockReading(found[1]) : null;
    },

    setClip(dimensionId, clip) {
      if (clip) clips.set(dimensionId, clip);
      else clips.delete(dimensionId);
      const head = heads.get(dimensionId);
      if (head) head.unit.setClip(clipFor(dimensionId));
      followed(dimensionId);
    },

    swapClip(dimensionId, clip, atBeat, done) {
      const head = heads.get(dimensionId);
      if (!head) return false;
      const was = swaps.get(dimensionId);
      swaps.set(dimensionId, { clip, atBeat, done });
      was?.done?.(false);
      sendSwap(dimensionId, head.unit);
      return true;
    },

    cancelClipSwap(dimensionId) {
      if (!swaps.delete(dimensionId)) return;
      const unit = heads.get(dimensionId)?.unit;
      unit?.cancelClipSwap();
      // Made already in the worklet (its answer still on its way): the clip in force goes back.
      unit?.setClip(clipFor(dimensionId));
    },

    setPattern(dimensionId, slotId, pattern) {
      const asked = keep(dimensionId, slotId, (slot) => { slot.pattern = pattern ?? undefined; });
      const beats = drumPatternOf(pattern) ?? DEFAULT_PATTERN;
      if (playerHead(dimensionId, slotId)) {
        playerHead(dimensionId, slotId)!.unit.setDrumPattern(beats);
        for (const [unit, index] of followers(dimensionId)) unit.setClockPattern(index, beats);
      }
      return asked;
    },

    setAsset(dimensionId, slotId, key, ref) {
      const asked = keep(dimensionId, slotId, (slot) => { slot.assets = { ...(slot.assets ?? {}), [key]: ref }; });
      const head = heads.get(dimensionId);
      if (head?.samples?.slotId === slotId && head.samples.ref !== ref) {
        head.samples.ref = ref;
        loadSamples(dimensionId, head);
      }
      return asked;
    },

    carried() {
      const all: Record<string, Record<string, number[]>> = {};
      heads.forEach((head, dimensionId) => {
        Object.entries(head.unit.carried()).forEach(([index, counts]) => {
          const slotId = head.placed[Number(index)]?.slot.slotId;
          if (slotId) (all[dimensionId] ??= {})[slotId] = [...counts];
        });
      });
      return all;
    },

    carry(dimensionId, slotId, counts) {
      const found = headSlot(dimensionId, slotId);
      if (found) {
        const [head] = found;
        settle(dimensionId, head, () => {
          const index = head.placed.findIndex(({ slot }) => slot.slotId === slotId);
          if (index >= 0) head.unit.carry(index, counts);
        });
        return;
      }
      if (!carries.has(dimensionId)) carries.set(dimensionId, new Map());
      carries.get(dimensionId)!.set(slotId, { counts: [...counts], at: clock() });
    },

    setLfoDimensions(dimensions) {
      const next = dimensionCount(dimensions);
      if (next === lfoDimensions) return;
      lfoDimensions = next;
      // Every LFO input again, as read now (an unset one is its default, which the unit started on).
      for (const head of heads.values()) {
        head.placed.forEach(({ slot, definition }, index) => {
          for (const [key, fallback] of lfoInputDefaults(definition.manifest)) write(head, index, key, slot.params?.[key] ?? fallback);
        });
      }
    },

    dispose() {
      disposed = true;
      stopClockMeter();
      // A compile still running shows no more: these heads are gone.
      generations.forEach((_, dimensionId) => clearHeadBuild(owner(), dimensionId));
      carries.clear();
      wanted.clear();
      clips.clear();
      [...swaps.keys()].forEach(letSwapGo);
      heads.forEach((head, dimensionId) => {
        if (head.samples) clearInstrumentLoad(dimensionId, head.samples.slotId);
        head.latent?.dispose();
        head.unit.dispose();
      });
      heads.clear();
    },
  };
}
