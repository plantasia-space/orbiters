/**
 * @file src/ui/react/studio/assistant/soundCheck.ts
 * @description Whether the Orbiter can be heard now, as `rack.validate` tells an assistant after a
 * build: a World dimension that plays (an instrument with something to play: a track, a sequencer or
 * a clip with notes), not silenced in its Channel or the Main mix, and the transport running. Each
 * problem names where it is and what fixes it, so the assistant fixes it or tells the person (the
 * transport is the person's: "press play").
 *
 * Pure: the rack and the transport's state in, plain words out. The silencing rules are the
 * diagrams' own (`routingStateOf`), the instrument's need the manifest's (`plays`).
 */
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { stripValues } from '../../../../audio/dimensionStrip';
import { OFF_DB } from '../../../../audio/modules/audio-effects/channel/latest';
import { playingClip } from '../../../../rack/clipSet';
import { normalizeDrumPattern } from '../../../../rack/drumPattern';
import { isChannel } from '../../../../rack/constants';
import { routingStateOf } from '../dimensions/routingState';
import { bodyOf, clipsOf, rackOf, type DimensionId, type Rack } from '../rack/stageRack';
import { resolvePlays } from '../stage/stageCapabilities';

/** Generators that play notes on their own while the transport runs (the arpeggiator needs notes first). */
const MAKES_NOTES = new Set(['ps.stepSequencer', 'ps.drumSequencer', 'ps.latentGenerator', 'ps.axisNotes']);

export interface SoundCheck {
  /** Something would sound now. */
  plays: boolean;
  /** What keeps it silent, each with where and the fix. */
  problems: string[];
}

type Slot = ReturnType<typeof rackOf>[number];

const nameOf = (slot: Slot) => MODULE_CATALOG.get(slot.moduleId)?.manifest.type ?? slot.moduleId;

/** A Drum Sequencer whose beat that plays holds no hit (absent pattern = its default beat, which has some). */
function emptyBeat(slot: Slot): boolean {
  if (slot.moduleId !== 'ps.drumSequencer' || !slot.pattern) return false;
  const beats = normalizeDrumPattern(slot.pattern).beats;
  const n = Number(slot.params?.beat ?? 1) - 1;
  return !(beats[n]?.hits.length);
}

/** Why one head dimension's instrument has nothing to play, or null when it has. */
function sourceProblem(rack: Rack, id: DimensionId, slots: readonly Slot[], instrument: Slot): string | null {
  if (resolvePlays(instrument.moduleId, instrument.moduleVersion) === 'track') return null;
  const where = `world ${id}`;
  const makers = slots.filter((slot) => MAKES_NOTES.has(slot.moduleId));
  if (makers.some((slot) => !emptyBeat(slot))) return null;
  const clip = playingClip(clipsOf(rack, 'world', id));
  if (clip?.notes.some((note) => !note.muted)) return null;
  if (makers.length) {
    return `emptyBeat at ${where}: the ${nameOf(makers[0])}'s beat has no steps on; set some, or add notes to a clip with rack.setClip`;
  }
  return `noNotes at ${where}: the ${nameOf(instrument)} has nothing to play; add notes with rack.setClip (a looping phrase) or a sequencer before it, or tell the person to play it from keys or MIDI`;
}

/** @param playing whether the transport runs; null when the Studio's voice is not there to say. */
export function soundCheck(rack: Rack, playing: boolean | null): SoundCheck {
  const problems: string[] = [];
  const world = bodyOf(rack, 'world');
  const state = routingStateOf(rack);
  // Only the first stage's dimensions hold instruments (the rack rules).
  const heads = ((world?.routing.stages[0] ?? []) as readonly DimensionId[]);
  let sounding = 0;
  let instruments = 0;
  for (const id of heads) {
    const slots = rackOf(rack, 'world', id);
    const instrument = slots.find((slot) => MODULE_CATALOG.resolveKind(slot.moduleId, slot.moduleVersion) === 'instrument');
    if (!instrument) continue;
    instruments += 1;
    const source = sourceProblem(rack, id, slots, instrument);
    if (source) {
      problems.push(source);
      continue;
    }
    if (state.world[id].state === 'muted') {
      problems.push(`muted at world ${id}: its Mute is on or a Solo elsewhere silences it; turn it off with rack.setMixSwitch`);
      continue;
    }
    if (stripValues(slots.find(isChannel)?.params).level <= OFF_DB) {
      problems.push(`levelOff at world ${id}: its Channel level is off; raise it with rack.setMixerParam`);
      continue;
    }
    sounding += 1;
  }
  if (!instruments) problems.push('noInstrument at world: no World dimension holds an instrument; add one with rack.addModule');
  if (sounding && state.mix.world === 'muted') {
    problems.push("mixMuted at world: the World is muted in the Main mix (or a Solo elsewhere silences it); turn it off with rack.setMixSwitch");
    sounding = 0;
  }
  // The transport is the person's to start: no tool presses play.
  if (sounding && playing === false) problems.push('transportStopped: everything is ready, but the transport is stopped; tell the person to press play');
  return { plays: sounding > 0 && playing !== false, problems };
}
