/**
 * How demanding an Orbiter's sound is, as a guide to whether it plays smoothly on low and mid-range
 * devices: a static weight per module, summed over everything loaded. Not CPU use and never measured live.
 *
 * One weight is one Filters module. The weights are measured by `scripts/measure-module-weights.ts`:
 * every module in the program the app builds for it, timed in CPU time (one weight ≈ 0.2 % of an M1
 * Max core). Each weight is the highest of its readings, so the table reads a whole Orbiter 15 … 25 %
 * above its measured cost (two note Orbiters checked, October 2026); the Sampler and the Wavetable
 * Synth are measured on silent data, a floor for a playing voice. FAUST computes every
 * branch every sample, so a module's cost does not move with its knobs, and an instrument costs every
 * voice it runs whether or not a key is down. Both are why a table is enough.
 */
import { MODULE_CATALOG } from './catalog';
import { findParam } from './schema';
import { loadStep, type LoadStep } from './loadSteps';
import { MAX_NOTE_LANES } from '../../rack/constants';
import { noteLanes } from './laneBudget';
import type { RackSlot } from '../../rack/types';

/** What each option of a choice built in or out adds: parameter → option → the extra (none at the default). */
type Options = Readonly<Record<string, Readonly<Record<string, number>>>>;

/**
 * An effect: one number. An instrument: its fixed part plus a voice each, and a unison copy past the first
 * a voice each; where its choices are built in or out, a voice is its cost at the defaults plus what each
 * chosen option adds, once a voice (`options`) or once each unison copy (`copyOptions`, the oscillators').
 * A note module: a lane each.
 */
type Weight = number
  | { fixed: number; perVoice: number; perCopy?: number; options?: Options; copyOptions?: Options }
  | { fixed?: number; perLane: number };

const WEIGHTS: Readonly<Record<string, Weight>> = Object.freeze({
  // Effects: the worst of four working points, and never under an earlier reading (a phone's among them).
  'ps.bitcrusher': 0.4,
  'ps.filters': 1,
  'ps.delay': 1.6,
  'ps.stereoWidener': 2.3,
  'ps.utility': 2.2,
  'ps.pitchShifter': 2.4,
  'ps.oneEcho': 2.6,
  'ps.oneLimiter': 2.6,
  'ps.oneChorus': 3,
  'ps.tremolo': 3.1,
  'ps.vibrato': 3.3,
  'ps.oneFlanger': 3.5,
  'ps.limiter': 3.5,
  'ps.compressor': 3.6,
  'ps.reverb': 3.6,
  'ps.oneAutoPanner': 3.9,
  'ps.oneReverb': 4.6,
  'ps.oneSaturator': 4.9,
  'ps.autoPanner': 4.8,
  'ps.saturator': 5.3,
  'ps.oneCompressor': 5.5,
  'ps.frequencyShifter': 5.7,
  'ps.flanger': 5.8,
  'ps.chorus': 6.9,
  'ps.onePhaser': 6.9,
  'ps.waveshaper': 7.6,
  'ps.multimodeFilter': 8.3,
  'ps.phaser': 8.5,
  'ps.parametricEq': 11.2,
  // The engine's own gain stage.
  'ps.channel': 0.5,
  // Body axes runs nothing: its knobs turn the bodies' axes.
  'ps.bodyAxes': 0,
  // Notes instruments: fixed part + a voice each (+ a unison copy past the first, a voice each). The
  // Sampler and the Wavetable Synth are measured on silent data: a floor for a playing voice.
  'ps.sampler': { fixed: 5, perVoice: 1.3 },
  'ps.subtractive': { fixed: 5.8, perVoice: 2 },
  'ps.fm': { fixed: 5.9, perVoice: 2.3 },
  // Scaled from a run beside the Subtractive (its own 1.14 % + 0.38 % a voice there).
  'ps.sid': { fixed: 9.1, perVoice: 2.5 },
  'ps.hybridDrumSynth': { fixed: 1.3, perVoice: 3.1 },
  'ps.analogDrumSynth': { fixed: 2.4, perVoice: 3.4 },
  'ps.pitchedPercussion': { fixed: 3.8, perVoice: 4.1 },
  // Only its chosen effects are built; the four cost alike, so one weight holds for every pair.
  'ps.wavetable': { fixed: 9.6, perVoice: 3.8, perCopy: 0.6 },
  // At its defaults, plus what each chosen option adds to a voice (measured at 8 voices).
  'ps.analog': {
    fixed: 10, perVoice: 4.2, perCopy: 0.7,
    options: {
      loop: { adr: 0.15, adrr: 0.15 }, a2Loop: { adr: 0.15, adrr: 0.15 }, f1Loop: { adr: 0.15, adrr: 0.15 }, f2Loop: { adr: 0.15, adrr: 0.15 },
      f1Type: { notch: 0.15, formant: 0.15 }, f2Type: { notch: 0.15, formant: 0.15 },
    },
    copyOptions: { o2Mode: { sync: 0.75, am: 0.1 } },
  },
  // Host instruments and players: a fixed part.
  'ps.trackPlayer': 1,
  'ps.granular': 2,
  'ps.drumSequencer': 1,
  // Its loop plays as a clip does; the model runs in a worker, off the audio thread.
  'ps.latentGenerator': 0.5,
  // Note modules: a lane going out each (Axis Notes with Random on, its heavier program).
  'ps.arpeggiator': { perLane: 1.2 },
  'ps.axisNotes': { perLane: 1.2 },
  'ps.velocity': { perLane: 0.9 },
  'ps.stepSequencer': { perLane: 0.7 },
  'ps.noteLength': { perLane: 0.7 },
  'ps.chord': { perLane: 0.6 },
  'ps.random': { perLane: 0.6 },
  'ps.noteEcho': { perLane: 0.4 },
  'ps.scale': { perLane: 0.3 },
  'ps.pitch': { perLane: 0.2 },
  'ps.midiMonitor': { perLane: 0.2 },
});

/** The Orbiter's playback itself (player, gains, limiter) and the Star's mixer. */
const FLOOR = 3.5;
/** Each dimension's stage runs as one worklet; its own cost, once, however many modules it holds. */
const STAGE = 1.5;

type Slot = Pick<RackSlot, 'moduleId'> & Partial<Pick<RackSlot, 'moduleVersion' | 'params' | 'slotId'>>;

/** What a slot does with notes at its values; a slot with no version is read at the active one. */
const notesOf = (slot: Slot) => MODULE_CATALOG.resolveNotes(
  slot.moduleId, slot.moduleVersion ?? MODULE_CATALOG.get(slot.moduleId)?.version ?? null, slot.params ?? {},
);

type Notes = ReturnType<typeof notesOf>;

/** The polyphony an instrument plays, at its values. */
const voicesOf = (notes: Notes): number => (notes && 'polyphony' in notes ? notes.polyphony : 1);

/** The unison copies an instrument's voice runs: the program constant its Unison sets, at its values. */
function copiesOf(slot: Slot, notes: Notes): number {
  const unison = findParam(MODULE_CATALOG.get(slot.moduleId)?.manifest, 'unison');
  const constant = unison && 'program' in unison ? unison.program?.constant : undefined;
  return notes && 'constants' in notes && constant ? notes.constants?.[constant] ?? 1 : 1;
}

/** What the options a slot is built with add: each choice's stored option (its default when unset). */
function optionsOf(slot: Slot, options: Options | undefined): number {
  if (!options) return 0;
  const manifest = MODULE_CATALOG.get(slot.moduleId)?.manifest;
  return Object.entries(options).reduce((sum, [key, extra]) => {
    const stored = slot.params?.[key];
    const option = typeof stored === 'string' ? stored : String(findParam(manifest, key)?.default ?? '');
    return sum + (extra[option] ?? 0);
  }, 0);
}

/**
 * One slot's weight, given its lanes: a note module's lanes going out (a Chord's three notes a lane
 * in are three), or an instrument's voices (its Voices times every module in front that adds notes).
 */
export function slotWeight(slot: Slot, lanes?: number): number {
  const weight = WEIGHTS[slot.moduleId];
  if (weight === undefined) return 0;
  if (typeof weight === 'number') return weight;
  if ('perVoice' in weight) {
    const notes = notesOf(slot);
    const copies = copiesOf(slot, notes);
    const copy = optionsOf(slot, weight.copyOptions);
    // The oscillators' options are paid by every copy: the first with the voice, the rest with each copy.
    const voice = weight.perVoice + optionsOf(slot, weight.options) + copy + ((weight.perCopy ?? 0) + copy) * (copies - 1);
    return weight.fixed + voice * (lanes ?? voicesOf(notes));
  }
  return (weight.fixed ?? 0) + weight.perLane * (lanes ?? MAX_NOTE_LANES / 2);
}

/** Every module id that has a weight: the test that no module is left out reads this. */
export function weighedModules(): readonly string[] {
  return Object.keys(WEIGHTS);
}

interface BodyLike { dimensions: readonly { id?: string; enabled: boolean; sound: { rack: readonly RackSlot[] } }[] }
export interface RackLike { bodies: Partial<Record<'world' | 'moon' | 'star', BodyLike | null>> }

export interface LoadPart {
  moduleId: string;
  /** Slots of that module counted into `weight`. */
  count: number;
  weight: number;
}

/** One slot's share: where it is and what it weighs. */
export interface SlotLoad {
  body: 'world' | 'moon' | 'star';
  dimensionId: string;
  slotId: string;
  moduleId: string;
  weight: number;
}

export interface OrbiterLoad {
  total: number;
  step: LoadStep;
  /** The modules, heaviest first. */
  parts: LoadPart[];
  /** Each slot that weighs anything, heaviest first: what to lighten. */
  slots: SlotLoad[];
  /** Sum of the parts: what their shares are taken of. */
  modules: number;
}

/** The whole Orbiter's load: every enabled dimension of every body, and the fixed parts. */
export function orbiterLoad(rack: RackLike | null | undefined): OrbiterLoad {
  const byModule = new Map<string, LoadPart>();
  const bySlot: SlotLoad[] = [];
  let stages = 0;
  for (const [bodyKey, body] of Object.entries(rack?.bodies ?? {}) as [SlotLoad['body'], BodyLike | null][]) {
    for (const dimension of body?.dimensions ?? []) {
      if (!dimension.enabled || !dimension.sound.rack.length) continue;
      stages += 1;
      const slots = dimension.sound.rack;
      // Lanes through the head: the instrument's voices, times each module in front that adds notes.
      // A note module is weighed by the lanes it puts out, the instrument by the lanes reaching it (a voice each).
      const plays = noteLanes(slots) !== null;
      let lanes = 1;
      const at = slots.findIndex((slot) => MODULE_CATALOG.get(slot.moduleId)?.kind === 'instrument');
      const voices = at >= 0 ? voicesOf(notesOf(slots[at])) : 1;
      slots.forEach((slot, index) => {
        const kind = MODULE_CATALOG.get(slot.moduleId)?.kind;
        // Only the modules in front of the instrument put notes through it.
        const isNote = (kind === 'generator' || kind === 'midi') && at >= 0 && index < at;
        if (isNote) {
          const notes = notesOf(slot);
          if (notes && 'lanesPerLane' in notes) lanes *= notes.lanesPerLane;
        }
        const weight = slotWeight(slot, plays && (isNote || index === at) ? voices * lanes : undefined);
        const part = byModule.get(slot.moduleId) ?? { moduleId: slot.moduleId, count: 0, weight: 0 };
        part.count += 1;
        part.weight += weight;
        byModule.set(slot.moduleId, part);
        if (weight > 0) bySlot.push({ body: bodyKey, dimensionId: dimension.id ?? '', slotId: slot.slotId, moduleId: slot.moduleId, weight });
      });
    }
  }
  const parts = [...byModule.values()].sort((a, b) => b.weight - a.weight);
  const modules = parts.reduce((sum, part) => sum + part.weight, 0);
  const total = FLOOR + stages * STAGE + modules;
  return { total, step: loadStep(total), parts, slots: bySlot.sort((a, b) => b.weight - a.weight), modules };
}
