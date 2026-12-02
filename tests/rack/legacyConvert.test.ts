import { describe, expect, it } from 'vitest';
import type { AxisMapping, RackRecord } from '../../src/rack';
import { convertLegacySession, lookFromLegacy } from '../../src/rack/legacy';
import { LEGACY_EFFECTS, LEGACY_GRANULAR } from '../../src/rack/legacyEffects';
import { LEGACY_CATALOG } from '../../scripts/legacyCatalog';
import { rackReleaseIssues } from '../../src/ui/react/studio/stage/stageCapabilities';
import { listUnmappedKnobs, type Rack } from '../../src/ui/react/studio/rack/stageRack';

type Range = { min: number | null; max: number | null; equilibrium: number | null };
type Axis = [effectId: string | null, presetId: string | null, range: Range];
const r = (min: number, max: number, equilibrium = 0): Range => ({ min, max, equilibrium });
const EMPTY: Axis = [null, null, { min: null, max: null, equilibrium: null }];

const design = { colorPrimary: '#d33682', colorSecondary: '#2aa198', themeId: 'retro-arcade::light', fontFamily: 'spaceMono' };

/** An old-engine session: one deck, three dimensions of [x, y, z]. */
function session(dimensions: Axis[][]) {
  const keys = ['EW::I', 'EW::II', 'EW::III'];
  return {
    schemaVersion: 1,
    selection: { activeStackId: 'deck-i', activeDimensionId: 'EW::I' },
    stacks: {
      'deck-i': {
        id: 'deck-i', kind: 'deck', enabled: true,
        dimensions: Object.fromEntries(dimensions.map((axes, d) => [keys[d], {
          dimensionId: keys[d],
          design: { ...design },
          axes: Object.fromEntries(axes.map(([effectId, moduleId, range], a) => [['x', 'y', 'z'][a], {
            modules: [{ effectId, effectVersion: '1.0.0', moduleId, inputParamId: 'inputParam', range, controlNormalized: 0.5 }],
          }])),
        }])),
      },
    },
  };
}

const look = lookFromLegacy({ design });
const convert = (dimensions: Axis[][]) => {
  const result = convertLegacySession(session(dimensions), look, LEGACY_CATALOG);
  if (!result) throw new Error('not converted');
  return result;
};
const world = (record: RackRecord) => record.bodies.world;
const find = (mappings: AxisMapping[], parameter: string) => mappings.find((m) => m.parameter === parameter);

// The layout most Orbiters released on the old engine shared.
const TYPICAL: Axis[][] = [
  [['tone.tempoPitch', 'tempoFine', r(-16, 16)], ['tone.autofilter', 'square', r(20, 100, 22)], ['tone.biquadFilter', 'highpass', r(18000, 18000, 20)]],
  [['tone.biquadFilter', 'lowpass', r(20, 8000, 20000)], ['tone.chorus', 'deep', r(10, 100)], ['tone.phaser', 'slow', r(30, 40)]],
  [['tone.bitcrusher', 'grit', r(20, 70)], ['tone.pingpongdelay', '8n', r(40, 90)], ['tone.reverb', 'mid', r(20, 80)]],
];

describe('old-engine sessions as rack records', () => {
  it('converts the typical layout into a record the release gate accepts', () => {
    const { record, report } = convert(TYPICAL);
    expect(rackReleaseIssues(record as Rack)).toEqual([]);
    const [I, II, III] = world(record).dimensions;
    expect(I.sound.rack.map((s) => s.moduleId)).toEqual(['ps.trackPlayer', 'ps.multimodeFilter', 'ps.multimodeFilter', 'ps.channel']);
    expect(II.sound.rack.map((s) => s.moduleId)).toEqual(['ps.multimodeFilter', 'ps.chorus', 'ps.phaser', 'ps.channel']);
    expect(III.sound.rack.map((s) => s.moduleId)).toEqual(['ps.bitcrusher', 'ps.delay', 'ps.reverb', 'ps.channel']);
    expect(world(record).routing.stages).toEqual([['I'], ['II'], ['III']]);
    // Tempo Fine: ±16 % of speed around 100, on tape.
    expect(find(I.axes.x.mappings, 'speed')).toMatchObject({ module: 'world.I.sound.1', min: 84, equilibrium: 100, max: 116 });
    expect(I.sound.rack[0].params).toMatchObject({ stretch: 'tape', speed: 100 });
    // The ping-pong delay keeps its eighth note; its axis drives Mix and Feedback on the module's own
    // ranges: dry at rest, clearly heard at each end.
    expect(III.sound.rack[1].params).toMatchObject({ sync: 'on', pingPong: 'on', rate: 5, mix: 0 });
    expect(find(III.axes.y.mappings, 'mix')).toMatchObject({ min: 50, equilibrium: 0, max: 100 });
    // The Bitcrusher rests clean (24 bits) and crushes towards each end.
    expect(find(III.axes.x.mappings, 'resolution')).toMatchObject({ equilibrium: 24, min: 8, max: 3 });
    // The lowpass rests open and closes towards each end.
    expect(find(II.axes.x.mappings, 'cutoff')).toMatchObject({ min: 400, equilibrium: 20000, max: 80 });
    // Each World dimension keeps the Ring, in the Orbiter's second colour; the look is the Panel it showed.
    expect(I.visual.rack[0]).toMatchObject({ moduleId: 'ps.ring', params: { color: '#2aa198' } });
    expect(record.look.panel.theme).toBe('retro-arcade::light');
    // The World alone, as a new Orbiter starts: no Moon or Star until the author adds one.
    expect(record.bodies.moon).toBeNull();
    expect(record.bodies.star).toBeNull();
    expect(report.off).toEqual([]);
    expect(report.axes.find((a) => a.dimension === 'II' && a.axis === 'y')?.dropped).toEqual(['frequency', 'delayTime']);
  });

  it('brings the visual side: each dimension\'s Ring as it drew, and the visual module each sound suggests', () => {
    const rings = [{ ringColor: '#ffffff', ringAmplitudeMultiplier: 3.7, ringRadiusMultiplier: 0.35 }, { ringColor: '#2b00ff' }, { ringEnabled: false }];
    const s = session(TYPICAL);
    Object.values(s.stacks['deck-i'].dimensions).forEach((dimension, d) => Object.assign(dimension.design, rings[d]));
    const result = convertLegacySession(s, look, LEGACY_CATALOG)!;
    expect(rackReleaseIssues(result.record as Rack)).toEqual([]);
    const [I, II, III] = world(result.record).dimensions;
    // The Ring reacts to the World's sound, in the dimension's own colour, swing and size; its
    // Amplitude rides the dimension's first axis that drives sound.
    expect(I.visual.rack[0]).toMatchObject({ moduleId: 'ps.ring', input: 'world', params: { color: '#ffffff', amplitude: 3.7, radius: 0.35 } });
    expect(find(I.axes.x.mappings, 'amplitude')).toMatchObject({ module: I.visual.rack[0].slotId, min: 0, equilibrium: 3.7 });
    expect(II.visual.rack[0].params).toMatchObject({ color: '#2b00ff', amplitude: 1 });
    expect(III.visual.rack.some((v) => v.moduleId === 'ps.ring')).toBe(false);
    // Auto visuals: the Bitcrusher brings Lo-fi, its Amount on its sound's axis; the Reverb brings no Blur.
    const loFi = III.visual.rack.find((v) => v.moduleId === 'ps.loFi')!;
    expect(loFi).toMatchObject({ suggestedBy: III.sound.rack[0].slotId, input: 'world' });
    expect(III.axes.x.mappings.find((m) => m.module === loFi.slotId && m.parameter === 'amount')).toMatchObject({ min: 50, equilibrium: 0, max: 100 });
    expect(loFi.params.amount).toBe(0);
    expect(III.visual.rack.some((v) => v.moduleId === 'ps.blur')).toBe(false);
  });

  it('converts every preset of the table without a release issue', () => {
    const axes: Axis[] = Object.entries(LEGACY_EFFECTS).flatMap(([effectId, effect]) => Object.keys(effect.presets).map((preset): Axis => [effectId, preset, r(-50, 50)]));
    for (let i = 0; i < axes.length; i += 9) {
      const chunk = [...axes.slice(i, i + 9), ...Array(9).fill(EMPTY)].slice(0, 9);
      const { record, report } = convert([chunk.slice(0, 3), chunk.slice(3, 6), chunk.slice(6, 9)]);
      expect(rackReleaseIssues(record as Rack)).toEqual([]);
      for (const entry of report.axes.filter((a) => a.from)) expect(entry.to).not.toBeNull();
      // Every mapping moves something, and rests where its module has no effect.
      for (const dimension of world(record).dimensions) {
        for (const axis of Object.values(dimension.axes)) for (const m of axis.mappings) expect(m.min !== m.equilibrium || m.max !== m.equilibrium).toBe(true);
      }
    }
  });

  it('folds the old granular engine onto World I, its Granular in place of the audio player', () => {
    const g = (aspect: string): Axis => ['granular', aspect, r(-100, 100)];
    const { record, report } = convert([
      [['tone.tempoPitch', 'speedReverseTape', r(-100, 100)], g('position'), g('spray')],
      [g('grains'), g('size'), g('direction')],
      [EMPTY, EMPTY, g('seek')],
    ]);
    expect(rackReleaseIssues(record as Rack)).toEqual([]);
    const [I, II, III] = world(record).dimensions;
    expect(I.sound.rack[0].moduleId).toBe(LEGACY_GRANULAR.moduleId);
    expect([II.enabled, III.enabled]).toEqual([false, false]);
    expect(report.off).toEqual(['II', 'III']);
    // A dimension switched off shows nothing.
    expect([II.visual.rack, III.visual.rack]).toEqual([[], []]);
    const sound = (mappings: AxisMapping[]) => mappings.filter((m) => m.module === I.sound.rack[0].slotId).map((m) => m.parameter);
    expect(sound(I.axes.x.mappings)).toEqual(['speed', 'grainDensity']);
    expect(sound(I.axes.y.mappings)).toEqual(['mix', 'grainPosition', 'grainSize']);
    expect(sound(I.axes.z.mappings)).toEqual(['grainSpray', 'grainReverse', 'grainSeek']);
    // Granular brings its Grain disk, drawing its own grains.
    expect(I.visual.rack.find((v) => v.moduleId === 'ps.grainDisk')).toMatchObject({ link: I.sound.rack[0].slotId });
    // The grains are heard at rest (the instrument's default Mix), whatever axis moves.
    expect(I.sound.rack[0].params.mix).toBe(75);
    expect(find(I.axes.y.mappings, 'mix')).toMatchObject({ min: 0, equilibrium: 75, max: 100 });
    // Speed & Reverse: reverse at one end, 3× at the other (clamped into Speed's range).
    expect(find(I.axes.x.mappings, 'speed')).toMatchObject({ min: -100, equilibrium: 100, max: 300 });
    expect(report.axes.find((a) => a.dimension === 'III' && a.axis === 'z')?.notes).toContain('folded onto World I Z');
  });

  it('gives a knob the old Orbiter left empty another parameter of its dimension\'s modules, resting where the sound is', () => {
    const { record, report } = convert([[['tone.tempoPitch', 'tempoFine', r(-16, 16)], EMPTY, EMPTY], [['tone.chorus', 'deep', r(-50, 50)], EMPTY, EMPTY], [EMPTY, EMPTY, EMPTY]]);
    const [I, II] = world(record).dimensions;
    const chorus = II.sound.rack[0];
    // World II's empty knobs move the Chorus's next parameters no axis drives; World I's, its only
    // module, the head.
    expect(report.filled).toEqual([
      { dimension: 'I', axis: 'y', module: 'ps.trackPlayer', parameter: 'formant' },
      { dimension: 'I', axis: 'z', module: 'ps.trackPlayer', parameter: 'tonality' },
      { dimension: 'II', axis: 'y', module: 'ps.chorus', parameter: 'feedback' },
      { dimension: 'II', axis: 'z', module: 'ps.chorus', parameter: 'width' },
    ]);
    expect(II.axes.y.mappings).toEqual([expect.objectContaining({ module: chorus.slotId, parameter: 'feedback' })]);
    // Never the Ring: a knob that only moves a picture is a knob that does nothing you hear.
    for (const d of [I, II]) for (const axis of ['x', 'y', 'z'] as const) {
      expect(d.axes[axis].mappings.some((m) => d.sound.rack.some((s) => s.slotId === m.module))).toBe(true);
    }
    // Each knob takes the parameter's designed mapping as it is, and the module rests at its centre.
    for (const key of ['feedback', 'width']) {
      const m = find([...II.axes.y.mappings, ...II.axes.z.mappings], key)!;
      expect(m).toEqual(expect.objectContaining(LEGACY_CATALOG.suggest('ps.chorus', key, chorus.params)));
      expect(chorus.params[key]).toBe(m.equilibrium);
      expect(m.min !== m.equilibrium || m.max !== m.equilibrium).toBe(true);
    }
    expect(listUnmappedKnobs(record as Rack)).toEqual([]);
    expect(rackReleaseIssues(record as Rack)).toEqual([]);
  });

  it('fills the knobs before the visuals, so a World I with only its head still moves its Ring', () => {
    const { record } = convert([[EMPTY, EMPTY, EMPTY], [EMPTY, EMPTY, EMPTY], [EMPTY, EMPTY, EMPTY]]);
    const [I] = world(record).dimensions;
    const ring = I.visual.rack.find((v) => v.moduleId === 'ps.ring')!;
    expect(I.axes.x.mappings.some((m) => m.module === ring.slotId && m.parameter === 'amplitude')).toBe(true);
  });

  it('fills an Orbiter that had its Ring off, which no longer waits on a visual knob', () => {
    const s = session([[['tone.chorus', 'deep', r(-50, 50)], EMPTY, EMPTY]]);
    s.stacks['deck-i'].dimensions['EW::I'].design = { ...design, ringEnabled: false } as typeof design;
    const { record, report } = convertLegacySession(s, look, LEGACY_CATALOG)!;
    expect(world(record).dimensions[0].visual.rack.some((v) => v.moduleId === 'ps.ring')).toBe(false);
    expect(report.filled.map((k) => k.axis)).toEqual(['y', 'z']);
    expect(listUnmappedKnobs(record as Rack)).toEqual([]);
  });

  it('takes the head last: the dimension\'s effects first, and the head only where it is the only module', () => {
    const { report } = convert([[EMPTY, EMPTY, EMPTY], [['tone.chorus', 'deep', r(-50, 50)], ['tone.reverb', 'mid', r(20, 80)], EMPTY], [EMPTY, EMPTY, EMPTY]]);
    expect(report.filled.filter((k) => k.dimension === 'II').map((k) => k.module)).toEqual(['ps.chorus']);
    expect(report.filled.filter((k) => k.dimension === 'I').map((k) => k.module)).toEqual(['ps.trackPlayer', 'ps.trackPlayer', 'ps.trackPlayer']);
  });

  it('moves a dimension up into an empty one before it', () => {
    const { record, report } = convert([
      [['tone.tempoPitch', 'tempoWide', r(-100, 100)], EMPTY, EMPTY],
      [EMPTY, EMPTY, EMPTY],
      [['tone.pingpongdelay', '16n', r(50, 100)], EMPTY, EMPTY],
    ]);
    const [, II] = world(record).dimensions;
    expect(world(record).dimensions.map((d) => d.enabled)).toEqual([true, true, false]);
    expect(II.sound.rack.map((s) => s.moduleId)).toEqual(['ps.delay', 'ps.channel']);
    expect(II.axes.x.mappings[0].module).toBe(II.sound.rack[0].slotId);
    expect(report.off).toEqual(['III']);
    expect(report.axes.find((a) => a.dimension === 'III' && a.axis === 'x')?.notes).toContain('moved to World II');
    expect(rackReleaseIssues(record as Rack)).toEqual([]);
  });

  it('lists every module an axis held after the one the old engine played', () => {
    const s = session([[['tone.chorus', 'deep', r(-50, 50)], EMPTY, EMPTY]]);
    (s.stacks['deck-i'].dimensions['EW::I'].axes.x.modules as unknown[]).push({ effectId: 'tone.reverb', moduleId: 'mid' });
    expect(convertLegacySession(s, look, LEGACY_CATALOG)!.report.axes[0].dropped).toEqual(['tone.reverb/mid', 'frequency', 'delayTime']);
  });

  it('drops what it does not know, and reads only old sessions', () => {
    const { report } = convert([[['tone.unknown', 'x', r(-50, 50)], EMPTY, EMPTY]]);
    expect(report.axes[0]).toMatchObject({ from: 'tone.unknown/x', to: null, dropped: ['tone.unknown/x'] });
    expect(convertLegacySession({ schemaVersion: 7, bodies: {} }, look, LEGACY_CATALOG)).toBeNull();
  });
});
