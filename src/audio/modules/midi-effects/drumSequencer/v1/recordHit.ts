/**
 * A hit played into a Drum Sequencer while it records: where it lands in its pattern. One rule for a
 * pad struck on its surface and a note played into it from anywhere (a MIDI keyboard, keys), so both
 * write the same pattern.
 */
import { drumBeat, drumBeatSteps, withDrumCell } from 'plantasia.space-design/react/module-components';
import type { DrumPattern, ParamValues } from '../../../../../rack/types';
import { MAX_VOICES } from '../../../../../rack/drumPattern';
import { DEFAULT_PATTERN, voiceKey } from './drums';

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** The pads a kit shows (8 or 16): a voice past twice that plays nothing. */
const padsOf = (values: ParamValues) => (Number(values.pads) <= 8 ? 8 : 16);

/** The voice a note strikes: the first of the shown pads keyed to it, or -1. */
export function drumVoiceOf(values: ParamValues, pitch: number): number {
  const pads = padsOf(values);
  for (let v = 0; v < Math.min(MAX_VOICES, 2 * pads); v += 1) if (Number(values[voiceKey('note', v)]) === pitch) return v;
  return -1;
}

/**
 * `pattern` (none yet: the default beats) with a hit at `heard` (steps from beat 0, as heard), in the
 * beat that sounds: its step, how far off it (the offset), the strike's velocity and the tune it
 * played. `sounding` is the beat the player plays now (its reading), when known.
 */
export function withHeardHit(
  given: DrumPattern | undefined, values: ParamValues, sounding: number | undefined,
  heard: number, voice: number, strike: number, tune: number, ratchet = 1,
): DrumPattern {
  const pattern = given ?? DEFAULT_PATTERN;
  const nowBeat = Math.round(Number(values.beat)) || 1;
  const nowAt = Number(values.beatAt) || 0;
  const before: [number, number] = [Math.round(Number(values.beatPrev)) || 1, Number(values.beatPrevAt) || 0];
  // Which beat was heard: the new one once the player plays it (inside a loop a switch waits for the
  // wrap, its anchor behind the playhead) and the hit is heard past its anchor; else the one before.
  // A hit heard just before a switch (or a wrap) lands in the beat it was heard in.
  const switched = sounding !== undefined ? sounding === nowBeat : true;
  const [number, at] = switched && heard >= nowAt ? [nowBeat, nowAt] : before;
  const length = drumBeatSteps(drumBeat(pattern, number - 1));
  const where = mod(heard - at, length);
  const step = Math.round(where);
  const offset = Math.max(-50, Math.min(50, Math.round((where - step) * 100)));
  return withDrumCell(pattern, number - 1, voice, mod(step, length), [voice, mod(step, length), strike, 100, ratchet, offset, tune]);
}
