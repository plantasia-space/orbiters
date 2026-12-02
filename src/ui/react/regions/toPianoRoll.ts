/**
 * @file src/ui/react/regions/toPianoRoll.ts
 * @description To piano roll, one action for every generator (Step Sequencer, Drum Sequencer,
 * Arpeggiator, Latent Space): an icon in its header, just left of its power, wherever the module shows (the
 * Studio drawer's panel, play's monitor, the Playback tab), drawn with the library's ModuleHeaderButton.
 *
 * A press reads what the generator plays then (one pass of its pattern, from its own model, as
 * `stepsClip`, `drumsClip`, `arpClip`, `latentClips` work it out), writes each clip into a new clip of
 * its dimension (`withSentClip`: the first empty place, named after the generator and the saved pattern
 * it plays, playing), sets the
 * generator Idle so the piano roll plays the same notes, and opens that clip in the piano roll, to edit
 * by hand. Undo brings it back.
 */
import * as React from 'react';
import type { Clip, ParamValues } from '../../../rack/types';
import type { Tonality } from '../../../sync/tonality';
import { withSentClip } from '../../../rack/clipSet';
import { drumPatternOf } from '../../../rack/slotPattern';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { listParams } from '../../../audio/modules/schema';
import { slotIsOff } from '../../../audio/modules/power';
import { notesRoomSeed } from '../../../audio/notes/notesRoom';
import { latentClips } from '../../../audio/models/latentPlayer';
import { stepNow, stepsClip } from '../../../audio/modules/midi-effects/stepSequencer/v1/steps';
import { arpClip, stepNow as arpStepNow } from '../../../audio/modules/midi-effects/arpeggiator/v1/arp';
import { DEFAULT_PATTERN, drumParams, drumProgram, drumsClip, slotNumber } from '../../../audio/modules/midi-effects/drumSequencer/v1/drums';
import { modelOf, unitOf } from '../../../audio/modules/midi-effects/latentGenerator/v1/loop';
import { MODULE_MANIFEST as LATENT_GENERATOR_MANIFEST } from '../../../audio/modules/midi-effects/latentGenerator/v1/manifest';
import { voiceTargets } from './LatentModelMenu';
import { latentSpotsOf, spotAt } from './latentSpots';
import { stepsUiKey } from './stepsUi';
import { isStepPatterns, playingPattern } from '../../../rack/stepPatterns';
import { playsNotes, sendsVoices } from './clockSources';
import { readGeneratorTime } from './screenFeeds';
import { useStageSlots } from './stageSlots';
import { useEngineDeck, useEngineDims, useEngineModules, useEngineVoiceId, useEnginePanels } from '../engine/EngineContext';
import { openInPianoRoll } from './pianoRollOpen';
import type { EngineModuleSlot, EngineModules } from '../engine/engineTypes';

/** The undo turn a send's clip writes share: a voices model's several dimensions are one step. */
const SEND_TURN = 'to-piano-roll';
const LATENT = LATENT_GENERATOR_MANIFEST.id;

/** What the header's button takes: the library's ModuleHeaderButton's props, ModulePanel's `powerAction`. */
export interface PianoRollAction {
  icon: string;
  label: string;
  hint: string;
  onPress: () => void;
  disabled: boolean;
}

/** What a generator's clips are worked from at the press. */
interface SendInput {
  values: ParamValues;
  slot: EngineModuleSlot;
  dimensionId: string;
  modules: EngineModules;
  voice: string | null;
  tonality: Tonality;
}

/** The slot's values: the module's defaults, then what the slot holds. */
function valuesOf(slot: EngineModuleSlot): ParamValues {
  const definition = MODULE_CATALOG.get(slot.moduleId);
  return {
    ...(definition ? Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default as number | string])) : {}),
    ...(slot.params as ParamValues | undefined),
  };
}

/** The module's place in its chain, as the composer numbers it (half of its draws' seed). */
const chainIndex = (modules: EngineModules, dimensionId: string, slotId: string) =>
  Math.max(0, (modules.getChains()[dimensionId] ?? []).findIndex((x) => x.slotId === slotId));

const own = (dimensionId: string, clip: Clip | null): ReadonlyMap<string, Clip> | null => (clip ? new Map([[dimensionId, clip]]) : null);

/**
 * Each generator's clip name and its pass, by module. `saved`: the number of the saved pattern it plays
 * (a Step Sequencer's stored pattern, a Drum Sequencer's beat, a Latent Space Spot), which joins the
 * clip's name (`short` then, to fit the 12 characters a clip name takes); null when it plays none.
 */
interface Source {
  name: string;
  short?: string;
  saved?: (input: SendInput) => number | null;
  clips: (input: SendInput) => ReadonlyMap<string, Clip> | null;
}

const SOURCES: Readonly<Record<string, Source>> = {
  'ps.stepSequencer': {
    name: 'Steps',
    saved: ({ slot }) => {
      const n = playingPattern(slot.params as ParamValues | undefined);
      const set = isStepPatterns(slot.pattern) ? slot.pattern : null;
      return set?.patterns[n - 1] ? n : null;
    },
    clips: ({ values, slot, dimensionId, modules, voice, tonality }) => {
      const time = readGeneratorTime(modules, dimensionId, voice, slot.slotId);
      const context = { tonality, room: notesRoomSeed(), slot: chainIndex(modules, dimensionId, slot.slotId), running: !!time?.running, lowestHeld: time?.lowestHeld ?? null };
      return own(dimensionId, stepsClip(values, stepNow(time, Number(values.rate)).s, context, time?.bar));
    },
  },
  'ps.arpeggiator': {
    name: 'Arpeggiator',
    clips: ({ values, slot, dimensionId, modules, voice, tonality }) => {
      const time = readGeneratorTime(modules, dimensionId, voice, slot.slotId);
      const held = (time?.held ?? []).map((note, lane) => ({ lane, key: note.key, vel: note.vel }));
      const context = { held, tonality, room: notesRoomSeed(), slot: chainIndex(modules, dimensionId, slot.slotId), bar: time?.bar };
      return own(dimensionId, arpClip(values, arpStepNow(time, values.rate).s, context));
    },
  },
  'ps.drumSequencer': {
    name: 'Drums',
    saved: ({ values, slot }) => {
      const n = Math.round(Number(values.beat)) || 1;
      return drumPatternOf(slot.pattern)?.beats[n - 1]?.hits.length ? n : null;
    },
    clips: ({ values, slot, dimensionId, modules }) => {
      const params = drumParams(values);
      const program = drumProgram(drumPatternOf(slot.pattern) ?? DEFAULT_PATTERN, params.pads);
      const s = Math.floor((modules.musicalTime()?.beats ?? 0) * 4 + 1e-9);
      // The mutes in force, as the player reads them back (a latched one waits for its bar).
      const reading = modules.drumsReading(dimensionId);
      const muted = reading ? (v: number) => ((reading.mutes >>> v) & 1) === 1 : undefined;
      return own(dimensionId, drumsClip(program, params, s, { seed: notesRoomSeed(), slot: slotNumber(slot.slotId), muted }));
    },
  },
  [LATENT]: {
    name: 'Latent Space',
    short: 'Latent',
    saved: ({ values, slot, dimensionId, voice }) => {
      const at = spotAt(latentSpotsOf(stepsUiKey(voice, dimensionId, slot.slotId)).spots, { x: Math.round(unitOf(values.x) * 100), y: Math.round(unitOf(values.y) * 100), z: Math.round(unitOf(values.z) * 100) });
      return at >= 0 ? at + 1 : null;
    },
    clips: ({ values, dimensionId, modules }) => {
      const reading = modules.latentReading(dimensionId);
      if (reading?.state !== 'ready') return null;
      // A voices model's: only where its voices play, as its routes read them.
      const chains = modules.getChains();
      const sends = Object.entries(chains).flatMap(([dimension, chain]) => {
        const voices = sendsVoices(chain) ? modules.latentReading(dimension)?.voices : undefined;
        return voices ? [{ dimension, to: voices.flatMap((v) => (v.to ? [v.to] : [])) }] : [];
      });
      const targets = voiceTargets(chains, dimensionId, sends);
      const plays = (numeral: string) => targets.some((t) => t.numeral === numeral && !t.why);
      return latentClips(reading, values, modelOf(values), dimensionId, plays);
    },
  },
};

/**
 * The header's To piano roll for a module in `dimensionId`, or null when it has none (not a generator,
 * or nothing plays its notes there).
 */
export function useToPianoRoll(dimensionId: string | null | undefined, slot: EngineModuleSlot | null | undefined): PianoRollAction | null {
  const modules = useEngineModules();
  const slots = useStageSlots();
  const deck = useEngineDeck();
  const voice = useEngineVoiceId();
  const dims = useEngineDims();
  const panels = useEnginePanels();
  const source = slot ? SOURCES[slot.moduleId] : undefined;
  const latest = React.useRef(slot);
  latest.current = slot;
  const onPress = React.useCallback(() => {
    const now = latest.current;
    if (!source || !now || !dimensionId) return;
    const input: SendInput = { values: valuesOf(now), slot: now, dimensionId, modules, voice, tonality: deck.read().tonality };
    // Only clips with notes: an empty pattern sends nothing, and the generator keeps playing.
    const clips = [...(source.clips(input) ?? [])].filter(([, clip]) => clip.notes.length);
    if (!clips.length) return;
    // Into the clip set the rack keeps in the Studio, the voice's in play: the same place in both.
    // Several dimensions (a voices model's) are one turn: one undo step for their clips.
    const saved = source.saved?.(input) ?? null;
    const name = saved === null ? source.name : `${source.short ?? source.name} ${saved}`;
    const places = clips.map(([at, clip], i) => {
      const next = withSentClip(modules.getClips(at), clip, name);
      if (slots?.setClips) slots.setClips(at, next, i === clips.length - 1, false, SEND_TURN);
      else modules.editClips(at, next);
      return [at, next.playing ?? 0] as const;
    });
    modules.setBypass(dimensionId, now.slotId, 1);
    // The piano roll opens on the clip it made: the generator's own dimension's, else the first.
    const [at, place] = places.find(([d]) => d === dimensionId) ?? places[0];
    openInPianoRoll({ modules, dims, panels, voiceId: voice }, at, place);
  }, [source, dimensionId, modules, slots, deck, voice, dims, panels]);
  if (!source || !slot || !dimensionId) return null;
  // Latent Space's voices can play in other dimensions; every other generator needs a piano roll here.
  if (slot.moduleId !== LATENT && !playsNotes(modules.getChains()[dimensionId] ?? [])) return null;
  return {
    icon: 'module-piano-roll',
    label: 'To piano roll',
    hint: 'To piano roll: what this generator plays goes into a new piano roll clip, and the generator turns off so the clip plays the same notes, to edit by hand. Undo takes the clip back; the power turns the generator on again.',
    onPress,
    disabled: slotIsOff(slot),
  };
}
