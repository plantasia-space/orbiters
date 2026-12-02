// One running Granular (MODULE_DESIGN_STANDARD.md §4.2): an included audio player plays the voice's
// track, and grains read from the same track are crossfaded with it inside the time-stretch engine.
// The player is composed, not copied: speed, pitch, character, level and power are its unit's, so the
// track's rate still has one writer. This unit adds only the grains.

import type { ParamValue, ParamValues } from '../../../../../rack/types';
import type { GrainSettings, HostInstrumentPorts, InstrumentUnit } from '../../../instrumentHost';
import { listParams } from '../../../schema';
import { createAudioPlayerUnit, engineSemitones, snapSpeed } from '../../audioPlayer/v1/unit';
import { GRAIN_KEYS, granularLocks } from './locks';
import { MODULE_MANIFEST } from './manifest';

const DEFAULTS: Readonly<Record<string, ParamValue>> = Object.freeze(
  Object.fromEntries(listParams(MODULE_MANIFEST).map(({ param }) => [param.key, param.default])),
);
const GRAINS = new Set<string>(GRAIN_KEYS);

const num = (value: ParamValue | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The pitch the included player plays the track at: the grains start from it, so they follow the track. */
function playerSemitones(values: ParamValues): number {
  const stored = num(values.speed, 100);
  const speed = values.stretch === 'tape' && values.quantize === 'on' ? snapSpeed(stored) : stored;
  return engineSemitones(values, Math.abs(speed) / 100);
}

/** The keys of the included player that move its pitch, so the grains' too. */
const PITCH_KEYS = new Set(['speed', 'stretch', 'quantize', 'pitch']);

/** The stored values in the renderer's units. */
export function grainSettings(values: ParamValues): GrainSettings {
  return {
    mix: num(values.mix, 75) / 100,
    density: num(values.grainDensity, 12),
    sizeSec: num(values.grainSize, 120) / 1000,
    // Grain Pitch adds on top of the player's.
    semitones: num(values.grainPitch, 0) + playerSemitones(values),
    shape: num(values.grainShape, 50) / 100,
    hold: values.grainHold === 'hold' ? 1 : 0,
    position: num(values.grainPosition, 50) / 100,
    spraySec: num(values.grainSpray, 40) / 1000,
    seek: num(values.grainSeek, 0),
    reverse: num(values.grainReverse, 0) / 100,
    spread: num(values.grainSpread, 30) / 100,
  };
}

export function createGranularUnit(ports: HostInstrumentPorts, stored: ParamValues): InstrumentUnit {
  const { source } = ports;
  const values: Record<string, ParamValue> = { ...DEFAULTS, ...stored };
  const player = createAudioPlayerUnit(ports, values);
  // Grains are parameters, not sound to smooth: each grain takes them at birth and keeps them.
  const applyGrains = () => source.setGrains(grainSettings(values));
  applyGrains();
  // A new backend (a reload, a fallback) starts with no grains: they are sent again.
  const offSource = source.subscribe(applyGrains);

  return {
    output: player.output,
    setParam(key, value) {
      if (!GRAINS.has(key)) {
        const before = PITCH_KEYS.has(key) ? playerSemitones(values) : 0;
        values[key] = value;
        player.setParam(key, value);
        // Only a move of the player's pitch reaches the grains (a Speed under Stretch doesn't).
        if (PITCH_KEYS.has(key) && playerSemitones(values) !== before) applyGrains();
        return;
      }
      if (values[key] === value) return;
      values[key] = value;
      applyGrains();
    },
    restore(next) {
      for (const key of Object.keys(values)) delete values[key];
      Object.assign(values, DEFAULTS, next);
      player.restore(next);
      applyGrains();
    },
    setBypass: (bypass) => player.setBypass(bypass),
    locks: () => granularLocks(source.backend(), { speedPinned: source.speedPinned() }),
    dispose() {
      offSource();
      source.setGrains(null);
      player.dispose();
    },
  };
}
