// @vitest-environment node
// The audio player's picture screen (a plant with a tape or a stretch head): what each state draws, and its cost.
import { describe, it, expect } from 'vitest';
import type { ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { audioPlayerModule } from '../../../src/audio/modules/instruments/audioPlayer/v1';
import { sinkLocks } from '../../../src/audio/modules/instruments/audioPlayer/v1/locks';
import { audioPlayerScreen, audioPlayerScene } from '../../../src/audio/modules/instruments/audioPlayer/v1/screen';
import type { ModuleScreenOptions, ParamValues, TrackReading } from '../../../src/audio/modules/schema';

/**
 * What a scene costs: its items, and the paths they merge into. The design library draws items of the
 * same look as one path, with these defaults (ModuleScreen's scenePaths, which it doesn't export).
 */
function sceneCost(scene: readonly ModuleScreenSceneItem[]): { items: number; paths: number } {
  const looks = new Set(scene.map((x) => {
    const ink = x.ink ?? 'fg';
    const fill = x.fill ?? 'none';
    return [ink, fill, x.w ?? 1, x.op ?? (ink === 'muted' ? 0.4 : 1), x.fillOp ?? (fill === 'muted' ? 0.3 : 1), x.dash ?? '', x.fade?.join(',') ?? ''].join('|');
  }));
  return { items: scene.length, paths: looks.size };
}

/** A 240 px panel's half-width, and a wide one's. */
const HALF = [1.05, 2.6];
const reading = (playheadSec: number, nowSec = 3): TrackReading => ({ durationSec: 180, playheadSec, pointerSec: null, nowSec, grains: [] });
const playing = (playheadSec = 12, nowSec = 3): ModuleScreenOptions => ({ playing: true, track: { wave: null, reading: reading(playheadSec, nowSec) } });
const accentItems = (scene: readonly ModuleScreenSceneItem[]) => scene.filter((x) => x.ink === 'accent' && x.pts);

describe('the audio player picture screen', () => {
  it('is the definition\'s screen, a picture reading the track', () => {
    expect(audioPlayerModule.screen).toBe(audioPlayerScreen);
    expect(audioPlayerModule.picture).toBe(true);
    expect(audioPlayerModule.track).toBe(true);
  });

  it('says in technical words what it shows: its title, state and readouts', () => {
    const tape = audioPlayerScreen({ speed: 150, stretch: 'tape' });
    const stretch = audioPlayerScreen({ speed: 150, stretch: 'stretch', pitch: 3 });
    expect(tape.label).toBe('Speed → pitch');
    expect(stretch.label).toBe('Speed → pitch');
    expect(tape.stateLabel).toBe('Tape · speed and pitch together');
    expect(tape.readouts).toEqual([{ label: 'Speed', value: '150 %', tone: 'accent' }, { label: 'Pitch', value: '+7.02 st' }]);
    expect(stretch.readouts?.[1]).toEqual({ label: 'Pitch', value: '+3.00 st' });
    expect(tape.markers).toBeUndefined();
  });

  it('wears the cassette for the tape a stream plays, whatever the switch says', () => {
    // The cassette's hubs are accent rings; the pod has none.
    const hubs = (scene: readonly ModuleScreenSceneItem[]) => scene.filter((x) => x.close && x.ink === 'accent').length;
    expect(hubs(audioPlayerScene({ speed: 100, stretch: 'stretch' }, {}, 2.6))).toBe(0);
    expect(hubs(audioPlayerScene({ speed: 100, stretch: 'tape' }, {}, 2.6))).toBe(2);
    expect(hubs(audioPlayerScene({ speed: 100, stretch: 'stretch' }, { locks: sinkLocks('stream') }, 2.6))).toBe(2);
  });

  it('raises the head with the pitch heard, an octave each way at most', () => {
    // The stem's top is the neck, 0.15 under the head's centre.
    const neck = (values: ParamValues) => {
      const stem = audioPlayerScene(values, {}, 2.6).find((x) => x.curve && !x.close)!;
      return stem.pts![stem.pts!.length - 1][1];
    };
    const at = neck({ speed: 100, stretch: 'tape' });
    expect(neck({ speed: 200, stretch: 'tape' })).toBeGreaterThan(at);
    expect(neck({ speed: 50, stretch: 'tape' })).toBeLessThan(at);
    expect(neck({ speed: 400, stretch: 'tape' })).toBeCloseTo(neck({ speed: 200, stretch: 'tape' }), 6);
    // Stretch: Speed leaves it, Pitch moves it.
    expect(neck({ speed: 300, stretch: 'stretch', pitch: 0 })).toBeCloseTo(at, 6);
    expect(neck({ speed: 100, stretch: 'stretch', pitch: 5 })).toBeGreaterThan(at);
  });

  it('stands a semitone comb beside the head with Quantize, the step it sits on lit', () => {
    const off = audioPlayerScene({ speed: 100, stretch: 'stretch', pitch: 4 }, {}, 2.6);
    const on = audioPlayerScene({ speed: 100, stretch: 'stretch', pitch: 4, quantize: 'on' }, {}, 2.6);
    expect(on.length - off.length).toBe(28);
    expect(on.filter((x) => x.ink === 'accent' && x.w === 1.2 && x.pts?.length === 2)).toHaveLength(1);
  });

  it('holds still where it paused, and moves only while it plays', () => {
    const values = { speed: 100, stretch: 'tape' };
    const rest = audioPlayerScene(values, { track: { wave: null, reading: reading(12, 3) } }, 2.6);
    // Paused, the clock runs on and the picture doesn't; it shows where the track stopped.
    expect(audioPlayerScene(values, { track: { wave: null, reading: reading(12, 9) } }, 2.6)).toEqual(rest);
    expect(audioPlayerScene(values, { track: { wave: null, reading: reading(40, 3) } }, 2.6)).not.toEqual(rest);
    expect(audioPlayerScene(values, playing(12, 3), 2.6)).not.toEqual(audioPlayerScene(values, playing(13, 4), 2.6));
    // A stop: the numeral goes faint and the head's light goes out.
    const stop = audioPlayerScene({ speed: 0, stretch: 'tape' }, playing(), 2.6);
    expect(stop.some((x) => x.rect && x.fill === 'accent' && x.fillOp === undefined && x.ink === 'none' && (x.rect[2] - x.rect[0]) > 0.05)).toBe(false);
  });

  it('shows the comb only where the unit snaps', () => {
    const comb = (values: ParamValues, options: ModuleScreenOptions = {}) => audioPlayerScene(values, options, 2.6).length;
    const plain = comb({ speed: 100, stretch: 'stretch', quantize: 'off' }, { locks: sinkLocks('buffer') });
    // A plain buffer plays tape without snapping: no comb, whatever Quantize says.
    expect(comb({ speed: 100, stretch: 'stretch', quantize: 'on' }, { locks: sinkLocks('buffer') })).toBe(plain);
    // A stream stored as Tape with Quantize is snapped: the comb stands.
    expect(comb({ speed: 100, stretch: 'tape', quantize: 'on' }, { locks: sinkLocks('stream') }) - comb({ speed: 100, stretch: 'tape' }, { locks: sinkLocks('stream') })).toBe(28);
  });

  it('keeps the leaf under the head at the lowest pitch', () => {
    const scene = audioPlayerScene({ speed: 50, stretch: 'tape' }, {}, 2.6);
    const leaf = scene.find((x) => x.curve && x.close)!;
    const shell = scene.find((x) => x.close && !x.curve && x.ink === 'fg' && x.w === 1.2)!;
    expect(Math.max(...leaf.pts!.map((p) => p[1]))).toBeLessThan(Math.min(...shell.pts!.map((p) => p[1])));
  });

  it('runs the ground the other way in reverse', () => {
    // The grass line's first tuft, as long as none wraps between the two reads.
    const tuft = (playheadSec: number) => accentItems(audioPlayerScene({ speed: -100, stretch: 'stretch' }, playing(playheadSec), 2.6))[1].pts![0][0];
    // The playhead goes back in reverse, so the tufts move right.
    expect(tuft(11.99)).toBeGreaterThan(tuft(12));
  });

  it('reads the real track inside the pod when its peaks are in', () => {
    const quiet = audioPlayerScene({ speed: 100, stretch: 'stretch' }, { playing: true, track: { wave: Array(100).fill(0.02), reading: reading(12) } }, 2.6);
    const loud = audioPlayerScene({ speed: 100, stretch: 'stretch' }, { playing: true, track: { wave: Array(100).fill(1), reading: reading(12) } }, 2.6);
    const swing = (scene: readonly ModuleScreenSceneItem[]) => {
      const line = scene.find((x) => x.ink === 'accent' && x.pts && x.pts.length === 49)!;
      const ys = line.pts!.map((p) => p[1]);
      return Math.max(...ys) - Math.min(...ys);
    };
    expect(swing(loud)).toBeGreaterThan(swing(quiet) * 10);
  });

  it('stays inside the screen at every width', () => {
    for (const half of [...HALF, 1.4]) {
      const xs = audioPlayerScene({ speed: -100, stretch: 'tape', quantize: 'on' }, playing(), half)
        .flatMap((x) => [...(x.pts ?? []), ...(x.c ? [x.c] : []), ...(x.rect ? [[x.rect[0], 0], [x.rect[2], 0]] as const : [])].map((p) => p[0]));
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(-half);
      expect(Math.max(...xs)).toBeLessThanOrEqual(half);
    }
  });

  it('reads a stream below 0 % as the stop it plays', () => {
    const screen = audioPlayerScene({ speed: -100, stretch: 'stretch' }, { locks: sinkLocks('stream'), ...playing() }, 2.6);
    expect(screen.some((x) => x.rect && x.fill === 'accent' && x.rect[2] - x.rect[0] > 0.05)).toBe(false);
    expect(audioPlayerScene({ speed: 0, stretch: 'stretch' }, { locks: sinkLocks('stream'), ...playing() }, 2.6)).toEqual(screen);
  });

  it('stays inside the picture budget in every state', () => {
    const states: Array<[string, ParamValues, ModuleScreenOptions]> = [
      ['tape', { speed: 150, stretch: 'tape' }, playing()],
      ['stretch', { speed: 150, stretch: 'stretch', pitch: 5 }, playing()],
      ['tape quantize', { speed: 200, stretch: 'tape', quantize: 'on' }, playing()],
      ['stretch quantize', { speed: 100, stretch: 'stretch', pitch: -7, quantize: 'on' }, playing()],
      ['stretch stop', { speed: 0, stretch: 'stretch' }, {}],
      ['tape at rest', { speed: 100, stretch: 'tape' }, {}],
      ['reverse', { speed: -100, stretch: 'stretch' }, playing()],
      ['tape stop', { speed: 0, stretch: 'tape' }, {}],
      ['tape stop quantize', { speed: 0, stretch: 'tape', quantize: 'on' }, {}],
      // The dearest: four glyphs, the cassette and the comb.
      ['reverse tape quantize', { speed: -100, stretch: 'tape', quantize: 'on' }, playing()],
    ];
    for (const half of HALF) {
      for (const [name, values, options] of states) {
        const cost = sceneCost(audioPlayerScene(values, options, half));
        expect({ name, half, paths: cost.paths <= 12 }).toEqual({ name, half, paths: true });
        expect({ name, half, items: cost.items <= 120 }).toEqual({ name, half, items: true });
      }
    }
  });
});
