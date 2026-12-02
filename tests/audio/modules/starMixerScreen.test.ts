// The Main mix's screen: World and Moon through their level knobs into Σ, on to the Star.
import { describe, expect, it } from 'vitest';
import { modulePanelProps } from '../../../src/audio/modules/panel';
import { STAR_MIXER_DEFINITION } from '../../../src/audio/modules/starMixer';
import { mainMixScreen, mixDbTxt, mixState, picture } from '../../../src/audio/modules/starMixerScreen';

describe('the Main mix screen', () => {
  it('draws each body through its level knob into Σ, on to the Star, the driving axis beside a value', () => {
    const words = (values: object, mappings = {}) => picture(mixState(values as never, { mappings } as never), 1.05).tags.map((t) => t.t);
    expect(words({ worldLevel: 0, moonLevel: -3 })).toEqual(['World', 'S', 'M', '0 dB', 'Moon', 'S', 'M', '−3 dB', 'Σ', 'Star']);
    expect(words({ worldLevel: -60, moonLevel: -60 })).toEqual(['World', 'S', 'M', 'Off', 'Moon', 'S', 'M', 'Off', 'Σ', 'Star']);
    expect(words({}, { moonLevel: { axis: 'X', range: [0, 1] } })).toContain('−3 dB · X');
    expect(picture(mixState({}), 1.05).knobs.map((k) => k.key)).toEqual(['worldLevel', 'moonLevel']);
  });

  it('turns its knobs where they are drawn, as the panel knobs write; driven, they read only; bypassed, they still turn', () => {
    const writes: [string, unknown][] = [];
    const sink = (key: string, value: unknown) => { writes.push([key, value]); };
    const frame = { half: 1.2, unit: 140 } as never;
    const sliders = (options: object) => { const s = mainMixScreen({}, options as never).sliders; return typeof s === 'function' ? s(frame) : []; };
    const live = sliders({ onParamChange: sink, onParamCommit: sink });
    expect(live.map((s) => s.id)).toEqual(['worldLevel', 'moonLevel']);
    live[0].onCommit!(1);
    expect(writes).toEqual([['worldLevel', 6]]);
    expect(sliders({ onParamCommit: sink, mappings: { moonLevel: { axis: 'X' } } }).map((s) => s.id)).toEqual(['worldLevel']);
    expect(sliders({ bypassed: true, onParamCommit: sink }).length).toBeGreaterThan(0);
  });

  it('draws each body\'s Solo and Mute, pressed where drawn; a toggle\'s switch reads only', () => {
    const writes: [string, unknown][] = [];
    const sink = (key: string, value: unknown) => { writes.push([key, value]); };
    const frame = { half: 1.2, unit: 140 } as never;
    const taps = (values: object, options: object = {}) => { const t = mainMixScreen(values as never, { onParamCommit: sink, ...options } as never).taps; return typeof t === 'function' ? t(frame) : []; };
    expect(taps({}).map((t) => t.label)).toEqual(['World solo on', 'World mute on', 'Moon solo on', 'Moon mute on']);
    taps({ moonMute: 'on' }).find((t) => t.label === 'Moon mute off')!.onTap();
    expect(writes).toEqual([['moonMute', 'off']]);
    expect(taps({}, { switches: { worldSolo: 'tX' } }).map((t) => t.label)).not.toContain('World solo on');
    // Soloed, the World is all Σ hears; muted wins.
    expect(mixState({ worldSolo: 'on' } as never).heard).toEqual({ world: true, moon: false });
    expect(mixState({ worldSolo: 'on', worldMute: 'on' } as never).heard).toEqual({ world: false, moon: false });
    expect(mixState({ worldSolo: 'on', moonSolo: 'on' } as never).heard).toEqual({ world: true, moon: true });
  });

  it('is the panel\'s screen, at the left, with both levels in its readout', () => {
    const panel = modulePanelProps(STAR_MIXER_DEFINITION, {}, {});
    expect(panel.name).toBe('Main mix');
    expect(panel.screenSide).toBe('left');
    expect(panel.groups[0].controls.map((c) => c.id)).toEqual(['worldLevel', 'moonLevel']);
    expect([panel.groups[0].modes].flat().map((m) => m?.id)).toEqual(['worldSolo', 'worldMute', 'moonSolo', 'moonMute']);
    expect(panel.groups[0].columns).toEqual([['worldSolo', 'worldMute', 'worldLevel'], ['moonSolo', 'moonMute', 'moonLevel']]);
    expect(mainMixScreen({ moonLevel: 6 }).readouts?.[0].value).toBe(`World ${mixDbTxt(0)} · Moon ${mixDbTxt(6)}`);
  });
});
