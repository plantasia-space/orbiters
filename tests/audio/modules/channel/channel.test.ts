// The Channel as a module: a catalog effect the engine wires itself (no .dsp), whose panel
// shows a send per Moon dimension that is on, Pre/Post only with a Moon, laid out as its screen draws them.
import { describe, expect, it } from 'vitest';
import { validateDefinition, isEngineDefinition } from '../../../../src/audio/modules/schema';
import { modulePanelProps } from '../../../../src/audio/modules/panel';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { CHANNEL_SLOT } from '../../../../src/rack';
import mod, { dbTxt } from '../../../../src/audio/modules/audio-effects/channel/latest';
import { channelScreen, picture, stripState } from '../../../../src/audio/modules/audio-effects/channel/v1/screen';

const group = (moonDimensions?: string[], values = {}) => modulePanelProps(mod, values, moonDimensions ? { context: { moonDimensions } } : {}).groups[0];

describe('the Channel module', () => {
  it('is a valid catalog effect the engine renders, under the id the rack names', () => {
    expect(validateDefinition(mod)).toEqual({ ok: true, errors: [] });
    expect(MODULE_CATALOG.get(CHANNEL_SLOT.moduleId)).toBe(mod);
    expect(mod.version).toBe(CHANNEL_SLOT.moduleVersion);
    expect(isEngineDefinition(mod)).toBe(true);
  });

  it('refuses the engine render for anything but an effect, and a .dsp with it', () => {
    const codes = (manifest: object) => validateDefinition({ ...mod, kind: (manifest as { kind?: string }).kind ?? mod.kind, manifest: { ...mod.manifest, ...manifest } }).errors.map((e) => e.path);
    expect(codes({ kind: 'instrument', plays: 'track' })).toContain('render');
    expect(codes({ dsp: { file: 'x.dsp', controls: {} } })).toContain('dsp');
  });

  it('lays S over M, Level, then Pre/Post and the sends in one row, as the screen draws its wire; with no Moon only S, M and Level', () => {
    expect(group(['I', 'II']).controls.map((c) => c.id)).toEqual(['level', 'sendI', 'sendII']);
    expect(group(['I']).columns).toEqual([['solo', 'mute'], ['level'], ['pan'], ['tap'], ['sendI'], ['sendII'], ['sendIII']]);
    expect(group(['II']).controls.map((c) => c.id)).toEqual(['level', 'sendII']);
    const none = group([]);
    expect(none.title).toBe('Level');
    expect(none.controls.map((c) => c.id)).toEqual(['level']);
    expect([none.modes].flat().map((m) => m?.id)).toEqual(['solo', 'mute']);
    expect([group(['I']).modes].flat().map((m) => m?.id)).toEqual(['solo', 'mute', 'tap']);
    expect(group(['I']).title).toBe('Level and sends');
  });

  it('is the Moon channel on a Moon: Level, Pan, S and M, no sends, no Pre/Post, and named for its body', () => {
    const moon = modulePanelProps(mod, { pan: -20 }, { context: { body: 'moon', moonDimensions: ['I', 'II'] } });
    expect(moon.name).toBe('Moon channel');
    expect(moon.groups[0].title).toBe('Level and pan');
    expect(moon.groups[0].controls.map((c) => c.id)).toEqual(['level', 'pan']);
    expect(moon.groups[0].controls[1].format?.(-20)).toBe('L 20');
    expect([moon.groups[0].modes].flat().map((m) => m?.id)).toEqual(['solo', 'mute']);
    const world = modulePanelProps(mod, {}, { context: { body: 'world', moonDimensions: ['I'] } });
    expect(world.name).toBe('World channel');
    expect(world.groups[0].controls.map((c) => c.id)).toEqual(['level', 'sendI']);
  });

  it('reads whole dB, Off at the floor; every send starts Off', () => {
    expect([dbTxt(-60), dbTxt(0), dbTxt(3), dbTxt(-6)]).toEqual(['Off', '0 dB', '+3 dB', '−6 dB']);
    expect(group(['I']).controls[1]).toMatchObject({ id: 'sendI', value: -60 });
  });

  it('draws In → Solo → Mute → Level → Out, Level\'s value under its knob, and a send per Moon dimension tapped Pre or Post, its name and level beside it', () => {
    const words = (values: object, entries: string[]) => picture(stripState(values as never, entries), 1.05).tags.map((t) => t.t);
    expect(words({}, [])).toEqual(['In', 'Out', 'Solo', 'Mute', 'Level', '0 dB']);
    expect(words({ tap: 'pre', sendI: -6, level: -60 }, ['I'])).toEqual(['In', 'Out', 'Solo', 'Mute', 'Level', 'Off', 'Pre', 'Moon I −6 dB']);
  });

  it('draws the Moon channel In → Solo → Mute → Level → Pan → Out left to right on one wire, its knobs the World\'s size', () => {
    const tags = picture(stripState({ pan: 15 } as never, [], true), 1.05).tags;
    expect(tags.map((t) => t.t)).toEqual(['In', 'Out', 'Solo', 'Mute', 'Level', '0 dB', 'Pan', 'R 15']);
    // Each knob's value under it.
    expect(tags.find((t) => t.t === '0 dB')!.y).toBeLessThan(tags.find((t) => t.t === 'Level')!.y);
    const x = (t: string) => tags.find((tag) => tag.t === t)!.x;
    expect(x('Solo')).toBeLessThan(x('Mute'));
    expect(x('Mute')).toBeLessThan(x('Level'));
    expect(x('Level')).toBeLessThan(x('Pan'));
    expect(x('Pan')).toBeLessThan(x('Out'));
    const radius = (st: ReturnType<typeof stripState>) => picture(st, 1.05).knobs[0].r;
    expect(radius(stripState({} as never, [], true))).toBe(radius(stripState({} as never, ['I'])));
  });

  it('keeps the sends in lanes under the wire, Post after Level, Pre between Mute and Level, and the figure between 0.08 and 0.92', () => {
    const { tags, scene } = picture(stripState({ sendI: -6, sendII: -6, sendIII: -6 } as never, ['I', 'II', 'III']), 1.05);
    const at = (t: string) => tags.find((tag) => tag.t === t || tag.t.startsWith(`${t} `))!;
    expect(at('Moon I').y).toBeLessThan(at('Level').y);
    expect(at('Moon II').y).toBeLessThan(at('Moon I').y);
    expect(at('Moon III').y).toBeLessThan(at('Moon II').y);
    expect(at('Post').x).toBeGreaterThan(at('Level').x);
    const pre = picture(stripState({ tap: 'pre', sendI: -6 } as never, ['I']), 1.05).tags;
    const xOf = (t: string) => pre.find((tag) => tag.t === t)!.x;
    expect(xOf('Pre')).toBeGreaterThan(xOf('Mute'));
    expect(xOf('Pre')).toBeLessThan(xOf('Level'));
    const ys = scene.flatMap((it) => ('pts' in it && it.pts ? it.pts.map((p) => p[1]) : []));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0.08);
    expect(Math.max(...ys)).toBeLessThanOrEqual(0.92);
  });

  it('centres the whole figure, and draws its knobs as the panel does: Level\'s wedge from 6 o\'clock, Pan\'s from the top', () => {
    for (const entries of [[], ['I'], ['I', 'II', 'III']]) {
      const { tags, scene } = picture(stripState({} as never, entries), 1.05);
      const ys = scene.flatMap((it) => ('pts' in it && it.pts ? it.pts.map((p) => p[1]) : []));
      const top = Math.max(...tags.map((t) => t.y)) + 0.03;
      const bottom = Math.min(...ys, ...tags.map((t) => t.y - 0.03));
      expect((top + bottom) / 2).toBeCloseTo(0.5, 1);
    }
    const wedges = (st: ReturnType<typeof stripState>) => picture(st, 1.05).scene.filter((it) => it.fill === 'accent' && it.fillOp === 0.5);
    // Level at 0 dB: a wedge from the bottom, round past 9 o'clock; at Off none.
    const level = picture(stripState({ level: 0 }, []), 1.05).knobs[0];
    const [w] = wedges(stripState({ level: 0 }, []));
    expect(w.pts![1][0]).toBeCloseTo(level.c[0], 6);
    expect(w.pts![1][1]).toBeLessThan(level.c[1]);
    expect(wedges(stripState({ level: -60 }, []))).toHaveLength(0);
    // Pan centred: no wedge; panned right, one from 12 o'clock.
    expect(wedges(stripState({ level: -60, pan: 0 }, [], true))).toHaveLength(0);
    const [p] = wedges(stripState({ level: -60, pan: 20 }, [], true));
    expect(p.pts![1][1]).toBeGreaterThan(picture(stripState({ pan: 20 }, [], true), 1.05).knobs[1].c[1]);
  });

  it('is touched where it is drawn: each knob dragged, the hexagon flips Solo, the branch Pre · Post; no corners', () => {
    const writes: [string, unknown][] = [];
    const sink = (key: string, value: unknown) => { writes.push([key, value]); };
    const world = channelScreen({ sendI: -60 }, { context: { moonDimensions: ['I', 'II'] } as never, onParamChange: sink, onParamCommit: sink });
    expect(world.corners).toBeUndefined();
    expect(world.cornersInRows).toBeUndefined();
    const frame = { half: 1.2, unit: 140 } as never;
    const sliders = typeof world.sliders === 'function' ? world.sliders(frame) : [];
    expect(sliders.map((s) => s.label)).toEqual(['Level', 'Moon I', 'Moon II']);
    expect(sliders.every((s) => !!s.area)).toBe(true);
    // Up the plot's height-ish is the whole range, as a panel knob's 200 px.
    expect((sliders[0].to[1] - sliders[0].from[1]) * 140).toBeCloseTo(200, 6);
    sliders[1].onCommit!(1);
    const taps = typeof world.taps === 'function' ? world.taps(frame) : [];
    taps.forEach((tap) => tap.onTap());
    expect(writes).toEqual([['sendI', 6], ['solo', 'on'], ['mute', 'on'], ['tap', 'pre']]);
    const moonScreen = channelScreen({ pan: -10 }, { context: { body: 'moon' } as never, onParamCommit: sink });
    const moonSliders = typeof moonScreen.sliders === 'function' ? moonScreen.sliders(frame) : [];
    expect(moonSliders.map((s) => [s.label, s.value])).toEqual([['Level', '0 dB'], ['Pan', 'L 10']]);
    // A mapped knob is the axis's; bypassed, it reads only.
    const mapped = channelScreen({}, { context: { moonDimensions: ['I'] } as never, onParamCommit: sink, mappings: { level: { axis: 'x' } } });
    expect((typeof mapped.sliders === 'function' ? mapped.sliders(frame) : []).map((s) => s.id)).toEqual(['sendI']);
    const bypassed = channelScreen({}, { bypassed: true, onParamCommit: sink });
    expect(bypassed.taps).toBeUndefined();
    expect(typeof bypassed.sliders === 'function' ? bypassed.sliders(frame) : []).toEqual([]);
  });

  it('keeps every target clear of the next on a short plot: no send over another, none over Solo', () => {
    const screen = channelScreen({}, { context: { moonDimensions: ['I', 'II', 'III'] } as never, onParamCommit: () => {} });
    for (const unit of [60, 94, 150]) {
      const frame = { half: 1.2, unit } as never;
      const boxes = [
        ...(typeof screen.sliders === 'function' ? screen.sliders(frame) : []).map((s) => s.area!),
        ...(typeof screen.taps === 'function' ? screen.taps(frame) : []).map((t) => { const r = t.r! / unit; return [t.c[0] - r, t.c[1] - r, t.c[0] + r, t.c[1] + r] as const; }),
      ];
      const overlap = (a: readonly number[], b: readonly number[]) => a[0] < b[2] - 1e-9 && b[0] < a[2] - 1e-9 && a[1] < b[3] - 1e-9 && b[1] < a[3] - 1e-9;
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
    }
    // No target is smaller than the part it draws (Level's knob, at the narrowest plot).
    const narrow = channelScreen({}, { context: { moonDimensions: ['I'] } as never, onParamCommit: () => {} });
    const level = (typeof narrow.sliders === 'function' ? narrow.sliders({ half: 0.7, unit: 60 } as never) : [])[0];
    expect(level.area![2] - level.area![0]).toBeGreaterThanOrEqual(2 * 0.1 - 1e-9);
    // Solo held by an axis toggle is the toggle's: no press.
    const held = channelScreen({}, { onParamCommit: () => {}, switches: { solo: 'x' } });
    expect((typeof held.taps === 'function' ? held.taps({ half: 1.2, unit: 94 } as never) : []).map((t) => t.label)).not.toContain('Solo on');
  });
});
