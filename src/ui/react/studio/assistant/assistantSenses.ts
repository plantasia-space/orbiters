/**
 * @file src/ui/react/studio/assistant/assistantSenses.ts
 * @description What an assistant reads of the Orbiter as it runs, never what it stores: its load
 * (`rack.load`, the Studio's load meter in numbers), its levels (`listen.levels`) and a slot's
 * spectrum (`listen.spectrum`). Each reading is taken when asked, over about a second, from probes
 * made for it and disposed after: nothing runs while nobody asks.
 *
 * The probes are the voice's own (the meters' level taps, a module screen's spectrum tap), handed to
 * the session by the Studio once its engine is there (`StudioEars`); without them a reading says so.
 */
import type { CapabilityDescriptor, JsonSchema } from 'plantasia.space-orchidea/capabilities';
import { orbiterLoad, type RackLike } from '../../../../audio/modules/moduleLoad';
import { LOAD_FULL } from '../../../../audio/modules/loadSteps';
import { createFrameSampler } from '../../../../visual/visualLoad';
import type { SceneClock } from '../../../../visual/scene/runtime';
import type { EngineScene, LevelTap, SpectrumTap } from '../../engine/engineTypes';
import { moduleName as nameOf } from './assistantCapabilities';
import { BODIES, DIMENSIONS, bodyOf, dimensionOf, rackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';

/** The voice's probes, as the Studio hands them over (`session.setEars`). */
export interface StudioEars {
  /** The voice's id for a body's dimension (the World's engine id, `moon:I` for the others); null where the voice has none. */
  dimensionId(body: BodyKey, dimension: DimensionId): string | null;
  level(dimensionId: string, slotId: string): LevelTap;
  dimensionLevel(dimensionId: string): LevelTap;
  bodyLevel(body: BodyKey): LevelTap;
  spectrum(dimensionId: string, slotId: string, frequencies: readonly number[]): SpectrumTap;
  scene: EngineScene;
  /** What of the Orbiter's key and tempo the audio playing leads now. */
  lead(): import('./assistantCapabilities').PlayLead;
  /** Whether the transport runs (a sound check's last question). */
  playing?(): boolean;
}

interface SensesHost {
  getRack: () => Rack;
  getEars: () => StudioEars | null;
  /** How long a reading listens (ms). */
  listenMs?: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Descriptor = CapabilityDescriptor<Record<string, unknown>, any>;

/** How long a reading listens, and how often within it a probe is read. */
const LISTEN_MS = 1000;
// The meters' probe holds the last ~5 ms: read about that often, so a short clip is not missed.
const READ_EVERY_MS = 5;
/** A visual reading needs 30 frames: two seconds reach them down to about 20 a second, the slow case it is for. */
const LOOK_MS = 2000;
/** The heaviest slots `rack.load` names. */
const HEAVIEST = 8;
/** Below this peak a probe heard nothing (−80 dB). */
const SILENT = 1e-4;
/** A peak at or past full scale. */
const CLIP = 1;
/** The spectrum's bands: octave centres, Hz. */
const BANDS = Object.freeze([63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);

const NO_EARS = 'The sound is not running in this Studio now, so it cannot be heard.';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const db = (linear: number) => (linear < SILENT ? -Infinity : Math.round(20 * Math.log10(linear) * 10) / 10);
const dbText = (value: number) => (Number.isFinite(value) ? `${value} dB` : 'silent');

const BODY_ARG: JsonSchema = { type: 'string', enum: [...BODIES] };
const DIMENSION_ARG: JsonSchema = { type: 'string', enum: [...DIMENSIONS] };

/** The voice's id for a dimension that is on; null for one switched off (it runs nothing). */
const voiceDimension = (rack: Rack, ears: StudioEars, body: BodyKey, dimension: DimensionId) =>
  (dimensionOf(rack, body, dimension) ? ears.dimensionId(body, dimension) : null);

/** One place to listen at: what it is called in a reading, and how to open its probe (only when listening). */
interface Place { name: string; open: () => LevelTap }

/** Where `listen.levels` listens: a slot; a dimension and each of its slots; a body and each of its dimensions; or every body and dimension. */
function placesOf(rack: Rack, ears: StudioEars, args: { body?: BodyKey; dimension?: DimensionId; slotId?: string }): Place[] | string {
  const { body, dimension, slotId } = args;
  if ((dimension || slotId) && !body) return 'needsBody';
  if (slotId && !dimension) return 'needsDimension';
  const dimensionPlaces = (b: BodyKey, d: DimensionId, withSlots: boolean): Place[] => {
    const id = voiceDimension(rack, ears, b, d);
    if (!id) return [];
    const slots = rackOf(rack, b, d);
    // The Star's dimensions have no strip of their own: what leaves their last slot.
    const last = slots[slots.length - 1];
    const own = b === 'star'
      ? (last ? [{ name: `${b} ${d}`, open: () => ears.level(id, last.slotId) }] : [])
      : [{ name: `${b} ${d}`, open: () => ears.dimensionLevel(id) }];
    // The Star's dimension is read at its last slot: listed with its slots, that slot already says it.
    if (withSlots && b === 'star') return slots.map((slot) => ({ name: `${slot.slotId} ${nameOf(slot.moduleId)}`, open: () => ears.level(id, slot.slotId) }));
    return withSlots ? [...own, ...slots.map((slot) => ({ name: `${slot.slotId} ${nameOf(slot.moduleId)}`, open: () => ears.level(id, slot.slotId) }))] : own;
  };
  const bodyPlaces = (b: BodyKey): Place[] => {
    const current = bodyOf(rack, b);
    if (!current) return [];
    // The Star's group tap is the whole bus's output, not the Star's own sound: it is heard by its dimensions.
    const own = b === 'star' ? [] : [{ name: b, open: () => ears.bodyLevel(b) }];
    return [...own, ...current.dimensions.filter((d) => d.enabled).flatMap((d) => dimensionPlaces(b, d.id as DimensionId, false))];
  };
  if (body && !bodyOf(rack, body)) return 'noBody';
  if (slotId) {
    if (!rackOf(rack, body!, dimension!).some((slot) => slot.slotId === slotId)) return 'noSlot';
    const id = voiceDimension(rack, ears, body!, dimension!);
    return id ? [{ name: `${slotId} ${nameOf(rackOf(rack, body!, dimension!).find((slot) => slot.slotId === slotId)!.moduleId)}`, open: () => ears.level(id, slotId) }] : 'dimensionOff';
  }
  if (dimension) return voiceDimension(rack, ears, body!, dimension) ? dimensionPlaces(body!, dimension, true) : 'dimensionOff';
  return body ? bodyPlaces(body) : BODIES.flatMap(bodyPlaces);
}

/** Each place's loudest peak, mean RMS and clipping over the window: the probes are read every few ms, then disposed. */
async function listen(places: readonly Place[], ms: number) {
  const heard = places.map(() => ({ peak: 0, squares: 0, reads: 0 }));
  const into = [0, 0, 0, 0];
  const taps: LevelTap[] = [];
  try {
    for (const place of places) taps.push(place.open());
    // By the clock, not by count: a throttled timer (a hidden tab) ends the window late, never many times over.
    const end = Date.now() + ms;
    do {
      taps.forEach((tap, i) => {
        into.fill(0);
        const reading = tap.read(into);
        if (!reading) return;
        const h = heard[i];
        h.peak = Math.max(h.peak, reading[0] ?? 0, reading[1] ?? 0);
        // Power, both sides: a mono signal reads the same.
        h.squares += ((reading[2] ?? 0) ** 2 + (reading[3] ?? 0) ** 2) / 2;
        h.reads += 1;
      });
      await wait(READ_EVERY_MS);
    } while (Date.now() < end);
  } finally {
    for (const tap of taps) tap.dispose();
  }
  return places.map((place, i) => {
    const { peak, squares, reads } = heard[i];
    const rms = reads ? Math.sqrt(squares / reads) : 0;
    return peak < SILENT
      ? `${place.name}: silent`
      : `${place.name}: peak ${dbText(db(peak))}, RMS ${dbText(db(rms))}${peak >= CLIP ? ', CLIPPING' : ''}`;
  });
}

/**
 * The visuals' load on this device, read over a short window on the scene's own frame clock; null while
 * it is not drawing. Frames only: the scene's one draw probe is the load meter's, never taken from it.
 */
async function lookAtVisuals(scene: EngineScene, ms: number) {
  const frames = scene.frames();
  if (!frames || document.hidden) return null;
  const sampler = createFrameSampler();
  const onFrame = (clock: SceneClock) => sampler.push(clock.dtSec * 1000, clock.nowSec * 1000);
  frames.addRenderCallback(onFrame);
  try {
    await wait(ms);
  } finally {
    frames.removeRenderCallback(onFrame);
  }
  const reading = sampler.read(performance.now());
  if (!reading) return null;
  const drawing = scene.drawing();
  return {
    load: Math.round(reading.total),
    step: reading.step,
    fps: reading.fps,
    slowFrameMs: Math.round(reading.slowFrameMs * 10) / 10,
    drawing: (drawing?.modules ?? []).map(nameOf),
  };
}

export function createAssistantSenses({ getRack, getEars, listenMs = LISTEN_MS }: SensesHost): Descriptor[] {
  return [
    {
      name: 'rack.load',
      kind: 'query',
      description: `How heavy the Orbiter's sound is, as the Studio's load meter reads it: \`load\` against the line where phones start to struggle (${LOAD_FULL}; past it "tooHeavy"), its step, and the heaviest slots (body dimension slotId module: weight) to lighten first, e.g. fewer Voices, a lighter module, a module off. Plus the visuals' load on this device while they draw (same scale), taken over about a second.`,
      inputSchema: { type: 'object', properties: {} },
      execute: async () => {
        const load = orbiterLoad(getRack() as unknown as RackLike);
        const scene = getEars()?.scene;
        const visuals = scene ? await lookAtVisuals(scene, Math.min(listenMs * 2, LOOK_MS)) : null;
        return {
          load: Math.round(load.total),
          line: LOAD_FULL,
          step: load.step,
          heaviest: load.slots.slice(0, HEAVIEST).map((slot) => `${slot.body} ${slot.dimensionId} ${slot.slotId} ${nameOf(slot.moduleId)}: ${Math.round(slot.weight * 10) / 10}`),
          visuals: visuals ?? 'not drawing now',
        };
      },
    },
    {
      name: 'listen.levels',
      kind: 'query',
      description: 'Listen for about a second and report peak and RMS (dB, 0 = full scale) and clipping: of one slot (body, dimension, slotId); of a dimension and each of its slots (body, dimension); of a body and each of its dimensions (body); or of every body and dimension (nothing). Only what is playing is heard: "silent" may mean the transport is stopped or the slot is off.',
      inputSchema: {
        type: 'object',
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, slotId: { type: 'string', minLength: 1 } },
      },
      precheck: (args: { body?: BodyKey; dimension?: DimensionId; slotId?: string }) => {
        const ears = getEars();
        if (!ears) return { ok: false, reason: 'notRunning' };
        const places = placesOf(getRack(), ears, args);
        return typeof places === 'string' ? { ok: false, reason: places } : { ok: true };
      },
      execute: async (args: { body?: BodyKey; dimension?: DimensionId; slotId?: string }) => {
        const ears = getEars();
        if (!ears) return NO_EARS;
        const places = placesOf(getRack(), ears, args);
        if (typeof places === 'string') throw new Error(places);
        return (await listen(places, listenMs)).join('\n');
      },
    },
    {
      name: 'listen.spectrum',
      kind: 'query',
      description: `Listen to one slot's output for about a second: its level in bands around ${BANDS.map((f) => (f >= 1000 ? `${f / 1000}k` : f)).join(', ')} Hz (dB, each band's loudest bin averaged over the second; the end bands are narrower) and a rough brightness (the centre of those levels, Hz: low is dark, high is bright).`,
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'slotId'],
        properties: { body: BODY_ARG, dimension: DIMENSION_ARG, slotId: { type: 'string', minLength: 1 } },
      },
      precheck: ({ body, dimension, slotId }: { body: BodyKey; dimension: DimensionId; slotId: string }) => {
        const ears = getEars();
        if (!ears) return { ok: false, reason: 'notRunning' };
        if (!rackOf(getRack(), body, dimension).some((slot) => slot.slotId === slotId)) return { ok: false, reason: 'noSlot' };
        return voiceDimension(getRack(), ears, body, dimension) ? { ok: true } : { ok: false, reason: 'dimensionOff' };
      },
      execute: async ({ body, dimension, slotId }: { body: BodyKey; dimension: DimensionId; slotId: string }) => {
        const ears = getEars();
        const id = ears && voiceDimension(getRack(), ears, body, dimension);
        if (!ears || !id) return NO_EARS;
        const tap = ears.spectrum(id, slotId, BANDS);
        // Power per band, summed over the window.
        const power = BANDS.map(() => 0);
        let reads = 0;
        try {
          const end = Date.now() + listenMs;
          do {
            const reading = tap.read();
            if (reading) {
              reading.forEach((level, i) => { power[i] += 10 ** (level / 10); });
              reads += 1;
            }
            await wait(READ_EVERY_MS * 4);
          } while (Date.now() < end);
        } finally {
          tap.dispose();
        }
        const mean = power.map((p) => (reads ? p / reads : 0));
        const total = mean.reduce((sum, p) => sum + p, 0);
        // −100 dB in every band is no sound at all.
        if (!reads || total < BANDS.length * 1e-10) return `${slotId}: silent`;
        const centre = mean.reduce((sum, p, i) => sum + p * BANDS[i], 0) / total;
        return {
          bands: BANDS.map((f, i) => `${f >= 1000 ? `${f / 1000}k` : f}: ${Math.round(10 * Math.log10(Math.max(mean[i], 1e-20)))}`).join(', '),
          brightnessHz: Math.round(centre),
        };
      },
    },
  ];
}
