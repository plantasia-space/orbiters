// @vitest-environment node
/**
 * The Sampler outside the audio thread: its manifest and definition, the asset a rack slot stores
 * (and a preset carries), the tables an instrument becomes, and the screen's states.
 */
import { describe, it, expect } from 'vitest';
import samplerModule, { SAMPLER_MANIFEST, DEFAULT_INSTRUMENT } from '../../../../src/audio/modules/instruments/sampler/latest';
import { validateDefinition, validateManifest } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { createPanelMemo, modulePanelProps } from '../../../../src/audio/modules/panel';
import { normalizeRack } from '../../../../src/rack/index';
import { applyModulePreset, createModulePreset, parsePreset, serializePreset } from '../../../../src/presets';
import { instrumentMessage } from '../../../../src/audio/samples/instrumentData';
import { GAINS_AT, ROOTS_AT, TABLE_CELLS } from '../../../../src/audio/modules/engines/faust/samplesProcessor';
import { parseInstrumentRef } from '../../../../src/audio/samples/sampleLibrary';
import { rhizomeScreen as rhizome, zoneAt } from '../../../../src/audio/modules/instruments/sampler/v3/screen';
import type { ModuleScreenArt, ModuleScreenMarker } from 'plantasia.space-design/react/module-components';
import type { LibraryInstrument } from '../../../../src/audio/samples/sampleLibrary';
import { makeRack } from '../../../rack/fixtures';

/** The Sampler draws its art as a drawing, never from the plot's size: read it as one. */
const rhizomeScreen = (...args: Parameters<typeof rhizome>) => {
  const screen = rhizome(...args);
  return { ...screen, art: screen.art as ModuleScreenArt | null | undefined };
};

const zone = (lokey: number, hikey: number, root: number, over: Partial<LibraryInstrument['zones'][number]> = {}) => ({
  sample: `${root}.flac`, lokey, hikey, root, lovel: 0, hivel: 127, rr: 0, rrCount: 1, gain: 0, frames: 48000, rate: 48000, source: 's', licence: 'CC0-1.0', ...over,
});
const ENTRY: LibraryInstrument = {
  id: 'test', name: 'Test', from: 'Test', tags: [], channels: 1, bytes: 0, layers: 1, roundRobins: 1, keymap: { kind: 'pitched' },
  zones: [zone(0, 59, 48), zone(60, 127, 72)],
};

describe('Sampler: the module', () => {
  it('is a valid notes instrument in the catalog, with its instrument as an asset', () => {
    expect(validateDefinition(samplerModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.sampler')).toBe(samplerModule);
    expect(SAMPLER_MANIFEST.assets).toEqual([{ key: 'instrument', kind: 'sampleInstrument', caption: 'Instrument', default: DEFAULT_INSTRUMENT }]);
    expect(parseInstrumentRef(DEFAULT_INSTRUMENT)).toEqual({ source: 'builtin', library: 'vcsl', instrument: 'kawai-grand' });
  });

  it('draws the amp envelope with its three curves, none of them a knob', () => {
    const amp = modulePanelProps(samplerModule, { attackCurve: 40 }).groups.find((g) => g.id === 'amp')!;
    expect(amp.envelope?.curves?.map((c) => [c.id, c.value])).toEqual([['attackCurve', 40], ['decayCurve', 0], ['releaseCurve', 0]]);
    expect(amp.controls.map((c) => c.id)).toEqual(['velocity', 'level']);
  });

  it('refuses an asset whose key is a parameter\'s, or on a module that is no instrument', () => {
    const clash = { ...SAMPLER_MANIFEST, assets: [{ key: 'start', kind: 'sampleInstrument', caption: 'x', default: DEFAULT_INSTRUMENT }] };
    expect(validateManifest(clash).ok).toBe(false);
    const effect = { ...SAMPLER_MANIFEST, kind: 'effect', plays: undefined };
    expect(validateManifest(effect).errors.some((e) => e.path === 'assets')).toBe(true);
  });

  it('a rack slot keeps its assets, sparse and sorted; a reference that can\'t be one is dropped', () => {
    const raw = makeRack() as unknown as { bodies: { world: { dimensions: Array<{ sound: { rack: Array<Record<string, unknown>> } }> } } };
    const slots = raw.bodies.world.dimensions[0].sound.rack;
    slots[1].assets = { instrument: 'builtin:vcsl/marimba' };
    slots[2].assets = { instrument: 'https://example.com/x.flac' };
    const rack = normalizeRack(raw)!;
    const [, kept, dropped] = rack.bodies.world.dimensions[0].sound.rack;
    expect(kept.assets).toEqual({ instrument: 'builtin:vcsl/marimba' });
    expect(dropped.assets).toBeUndefined();
    expect(normalizeRack(rack)).toEqual(rack);
  });

  it('a module preset carries its instrument, and replaces the slot\'s', () => {
    const slot = { slotId: 's', moduleId: 'ps.sampler', moduleVersion: '1.0.0', params: { oneShot: 'on' }, assets: { instrument: 'builtin:vcsl/percussion-kit' } };
    const preset = createModulePreset('Kit', slot, '2026-10-03T00:00:00.000Z');
    expect(parsePreset(serializePreset(preset))).toEqual(preset);
    const onto = { slotId: 't', moduleId: 'ps.sampler', moduleVersion: '1.0.0', params: {}, assets: { instrument: 'builtin:vcsl/marimba' } };
    expect(applyModulePreset(onto, preset, MODULE_CATALOG).assets).toEqual({ instrument: 'builtin:vcsl/percussion-kit' });
    const plain = createModulePreset('Plain', { ...slot, assets: undefined }, '2026-10-03T00:00:00.000Z');
    expect(applyModulePreset(onto, plain, MODULE_CATALOG).assets).toBeUndefined();
  });
});

describe('Sampler: an instrument as the node takes it', () => {
  it('lays the zones out one after the other, with the zone sets on their keys and layers', () => {
    const audio = (n: number) => new Float32Array(n).fill(n);
    const message = instrumentMessage('x', [
      { lokey: 60, hikey: 61, lovel: 64, hivel: 127, root: 60, gain: -6, rr: 0, audio: audio(3) },
      { lokey: 60, hikey: 61, lovel: 0, hivel: 63, root: 60, gain: 0, rr: 1, audio: audio(4) },
      { lokey: 60, hikey: 61, lovel: 0, hivel: 63, root: 60.5, gain: 0, rr: 0, audio: audio(5) },
    ], 48000);
    // Sorted by key, layer, round robin: the soft layer's two round robins first, then the loud one.
    expect([...message.lengths]).toEqual([5, 4, 3]);
    expect([...message.starts]).toEqual([0, 5, 9]);
    expect(message.tables.length).toBe(TABLE_CELLS);
    expect(message.tables[60 * 128 + 10]).toBe(2 * 256 + 0);
    expect(message.tables[61 * 128 + 100]).toBe(1 * 256 + 2);
    expect(message.tables[62 * 128 + 100]).toBe(0);
    expect(message.tables[ROOTS_AT + 0]).toBe(60.5);
    expect(message.tables[GAINS_AT + 2]).toBeCloseTo(10 ** (-6 / 20), 6);
  });

  it('stretched (a pitched instrument), every key plays: under the range its lowest zone, over it its highest, layer by layer', () => {
    const audio = new Float32Array(4);
    const zones = [
      { lokey: 60, hikey: 61, lovel: 0, hivel: 63, root: 60, gain: 0, rr: 0, audio },
      { lokey: 60, hikey: 61, lovel: 64, hivel: 127, root: 60, gain: 0, rr: 0, audio },
      { lokey: 62, hikey: 64, lovel: 0, hivel: 127, root: 63, gain: 0, rr: 0, audio },
    ];
    const kept = instrumentMessage('x', zones, 48000);
    expect(kept.tables[0 * 128 + 10]).toBe(0);
    expect(kept.tables[127 * 128 + 10]).toBe(0);
    const { tables } = instrumentMessage('x', zones, 48000, true);
    expect(tables[0 * 128 + 10]).toBe(tables[60 * 128 + 10]);
    expect(tables[59 * 128 + 100]).toBe(tables[60 * 128 + 100]);
    expect(tables[0 * 128 + 10]).not.toBe(tables[0 * 128 + 100]);
    expect(tables[127 * 128 + 10]).toBe(tables[64 * 128 + 10]);
    expect(tables[62 * 128 + 10]).toBe(1 * 256 + 2);
  });

  it('stretched, a gap inside the range plays its nearest recorded key (the lower one on a tie)', () => {
    const audio = new Float32Array(4);
    const at = (key: number) => ({ lokey: key, hikey: key, lovel: 0, hivel: 127, root: key, gain: 0, rr: 0, audio });
    const { tables } = instrumentMessage('x', [at(60), at(64), at(67)], 48000, true);
    expect(tables[61 * 128 + 50]).toBe(tables[60 * 128 + 50]);
    expect(tables[62 * 128 + 50]).toBe(tables[60 * 128 + 50]);
    expect(tables[63 * 128 + 50]).toBe(tables[64 * 128 + 50]);
    expect(tables[66 * 128 + 50]).toBe(tables[67 * 128 + 50]);
  });
});

describe('Sampler: the screen', () => {
  const held = { ref: 'builtin:t/test', entry: ENTRY, peaks: ENTRY.zones.map(() => ({ peaks: new Float32Array(256).fill(0.5), seconds: 1 })) };

  const asset = { load: { state: 'ready' as const, ref: held.ref }, held };

  it('a tap on a zone\'s node plays that zone at its root (its lowest key when the root lies outside it)', () => {
    const played: [number, number][] = [];
    const screen = rhizomeScreen({}, { asset, onAudition: (key, velocity) => played.push([key, velocity]) });
    const taps = typeof screen.taps === 'function' ? screen.taps({ half: 0.75, unit: 200 } as never) : [];
    expect(taps.map((t) => t.label)).toEqual(['Play C2', 'Play C4']);
    taps.forEach((t) => t.onTap!());
    expect(played).toEqual([[48, 0.8], [72, 0.8]]);
    // Each tap stands on its node: across the plot, the art's 0 … 1000 put in scene units.
    const art = screen.art!;
    expect(taps[0].c[0]).toBeCloseTo(-0.75 + art.nodes![0].x * 1.5);
    expect(taps[0].c[1]).toBeCloseTo((200 + 3 - art.nodes![0].y * 206) / 200);
    expect(rhizomeScreen({}, { asset, bypassed: true, onAudition: () => {} }).taps).toBeUndefined();
  });

  it('keeps its loading words where the controls\' captions stand, until it is in', () => {
    const loading = rhizomeScreen({}, { asset: { load: { state: 'loading', ref: held.ref, progress: 0.4 }, held: null } });
    expect(loading.corners).toMatchObject({ topRight: { value: 'Loading · silent until ready' }, bottomLeft: { label: 'Loading', value: '40 %' } });
    const failed = rhizomeScreen({}, { asset: { load: { state: 'failed', ref: held.ref, note: 'no network' }, held: null } });
    expect(failed.corners).toMatchObject({ topRight: { value: 'Couldn\'t load' }, bottomLeft: { value: 'no network' } });
  });

  it('says it is loading, silent until ready (in a room, that the room plays on), and why a load failed', () => {
    const loading = rhizomeScreen({}, { asset: { load: { state: 'loading', ref: held.ref, progress: 0.4 }, held: null } });
    expect(loading.stateLabel).toBe('Loading · silent until ready');
    expect(loading.readouts?.[0]).toEqual({ label: 'Loading', value: '40 %', tone: 'accent' });
    expect(loading.spans).toEqual([{ from: 0, to: 0.4, y0: -0.06, y1: 0.06 }]);
    expect(rhizomeScreen({}, { asset: { load: { state: 'loading', ref: held.ref, progress: 0.4 }, held: null, inRoom: true } }).stateLabel)
      .toBe('Loading on this device · the room plays on');
    expect(rhizomeScreen({}, { asset: { load: { state: 'failed', ref: held.ref, note: 'no network' }, held: null } }).readouts).toEqual([{ value: 'no network' }]);
  });

  it('draws the zone nearest C4 with Start and End as named handles, the loop bar and its mesh while looping', () => {
    const still = rhizomeScreen({}, { asset });
    expect(still.stateLabel).toBe('As recorded');
    expect((still.markers as readonly ModuleScreenMarker[] | undefined)?.map((m) => ('tag' in m ? m.tag : null))).toEqual(['Start', 'End']);
    expect(still.readouts?.[0]).toEqual({ label: 'Zone', value: 'C3–G8 · root C4', tone: 'accent' });
    expect(still.art?.body).toMatch(/^M/);
    expect(still.art?.strong).toBe('');
    const looping = rhizomeScreen({ loop: 'on', start: 10, end: 90, loopStart: 50 }, { asset });
    expect((looping.markers as readonly ModuleScreenMarker[] | undefined)?.map((m) => ('tag' in m ? m.tag : null))).toEqual(['Start', 'End', 'Loop']);
    expect(looping.spans).toEqual([{ from: 0.5, to: 0.9, y0: 1.0, y1: 1.12 }]);
    expect(looping.art?.strong).toMatch(/^M/);
    // Outside Start … End the strands are faint.
    expect(looping.art?.faint?.length).toBeGreaterThan(still.art!.faint!.length);
  });

  it('every zone is a node at its pitch, the struck one large, octaves labelled; a kit names its sounds', () => {
    const art = rhizomeScreen({}, { asset }).art!;
    expect(art.nodes?.map((n) => n.r)).toEqual([1.6, 3]);
    expect(art.tags?.map((t) => t.t)).toEqual(['C-2', 'C-1', 'C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8']);
    const kit: LibraryInstrument = { ...ENTRY, keymap: { kind: 'kit', keys: [{ key: 36, name: 'Kick' }, { key: 38, name: 'Snare' }] }, zones: [zone(36, 36, 36), zone(38, 38, 38)] };
    const kitHeld = { ref: 'builtin:t/kit', entry: kit, peaks: kit.zones.map(() => held.peaks[0]) };
    const kitArt = rhizomeScreen({}, { asset: { load: { state: 'ready', ref: kitHeld.ref }, held: kitHeld } }).art!;
    expect(kitArt.tags?.map((t) => [t.t, !!t.accent])).toEqual([['Kick', false], ['Snare', true]]);
  });

  it('each sounding voice threads up from its zone to where it reads, the newest solid, its dot fading with the envelope', () => {
    const voices = [{ t: 0.2, off: null, key: 40 }, { t: 0.1, off: null, key: 80 }];
    const screen = rhizomeScreen({}, { asset, playing: true, context: { voices } });
    expect(screen.readouts?.[0].value).toBe('C3–G8 · root C4');
    expect(screen.readouts?.[1].value).toBe('1.00 s · 2 voices');
    expect(screen.art?.accent).toMatch(/^M/);
    expect(screen.art?.accentSoft).toMatch(/^M/);
    // A dot on the wave per voice (at 0.1 s × the pitch ratio of a 1 s zone), and a mark on its node.
    const dots = screen.art!.dots!;
    expect(dots).toHaveLength(4);
    expect(dots[1].x).toBeCloseTo(0.1 * 2 ** ((80 - 72) / 12), 5);
    // Released long ago: gone.
    const gone = rhizomeScreen({}, { asset, playing: true, context: { voices: [{ t: 5, off: 1, key: 40 }] } });
    expect(gone.art?.dots).toEqual([]);
    // Live notes on a stopped transport draw too; bypassed, none.
    expect(rhizomeScreen({}, { asset, context: { voices } }).art?.dots).toEqual(screen.art?.dots);
    expect(rhizomeScreen({}, { asset, bypassed: true, context: { voices } }).art?.dots).toEqual([]);
  });

  it('a failed load never names the instrument held before it', () => {
    expect(rhizomeScreen({}, { asset: { load: { state: 'failed', ref: 'builtin:t/other', note: 'gone' }, held } }).label).toBe('Rhizome');
  });

  it('a short hit between two strands still draws: each strand takes the loudest bucket under it', () => {
    const peaks = new Float32Array(4096);
    peaks[2050] = 1;
    const spike = { ...held, peaks: [{ peaks, seconds: 1 }, { peaks, seconds: 1 }] };
    const art = rhizomeScreen({}, { asset: { load: { state: 'ready', ref: held.ref }, held: spike } }).art!;
    expect(art.body).toMatch(/^M/);
  });

  it('a soft note reads its own velocity layer', () => {
    const layered: LibraryInstrument = { ...ENTRY, zones: [zone(0, 127, 60, { hivel: 63, frames: 24000 }), zone(0, 127, 60, { lovel: 64 })] };
    const both = { ref: 'builtin:t/l', entry: layered, peaks: [{ peaks: new Float32Array(256).fill(0.5), seconds: 0.5 }, { peaks: new Float32Array(256).fill(0.5), seconds: 1 }] };
    const at = (vel: number) => rhizomeScreen({}, { asset: { load: { state: 'ready', ref: both.ref }, held: both }, playing: true, context: { voices: [{ t: 0.3, off: null, key: 60, vel }] } }).art!.dots![0].x;
    expect(at(0.2)).toBeCloseTo(0.6, 5);
    expect(at(0.9)).toBeCloseTo(0.3, 5);
  });

  it('a crowded kit names only the sound struck', () => {
    const keys = Array.from({ length: 12 }, (_, i) => ({ key: 36 + i, name: `Pad ${i}` }));
    const kit: LibraryInstrument = { ...ENTRY, keymap: { kind: 'kit', keys }, zones: keys.map(({ key }) => zone(key, key, key)) };
    const kitHeld = { ref: 'builtin:t/k', entry: kit, peaks: kit.zones.map(() => held.peaks[0]) };
    const tags = rhizomeScreen({}, { asset: { load: { state: 'ready', ref: kitHeld.ref }, held: kitHeld } }).art!.tags!;
    expect(tags.map((t) => t.t)).toEqual(['Pad 11']);
  });

  it('a strike shows its own zone', () => {
    expect(zoneAt(ENTRY, 40)).toBe(0);
    expect(zoneAt(ENTRY, 80)).toBe(1);
  });
});

describe('Sampler: the matrix on the panel', () => {
  const memo = createPanelMemo();
  const build = (values: Record<string, number | string> = {}) => modulePanelProps(samplerModule, values, { memo, onParamChange: () => {} });
  const matrixOf = (props: ReturnType<typeof build>) => props.groups.find((g) => g.id === 'matrix')!;
  const rows = (props: ReturnType<typeof build>, tab: number) => matrixOf(props).pages![tab].table!.rows.map((row) => row.label);
  const touch = (props: ReturnType<typeof build>, group: string, id: string, value: number) => {
    const found = props.groups.find((g) => g.id === group)!;
    [...found.controls, ...(found.pages ?? []).flatMap((page) => page.controls)].find((c) => c.id === id)!.onValueChange!(value);
  };

  it('has two tabs, Modulation and MIDI, and no Mod wheel section', () => {
    expect(matrixOf(build()).pages!.map((page) => page.title)).toEqual(['Modulation', 'MIDI']);
    expect(build().groups.map((g) => g.id)).toEqual(['sample', 'amp', 'lfo', 'matrix', 'voice']);
  });

  it('opens short, and shows every row that has an amount', () => {
    expect(rows(build(), 0)).toEqual(['Pitch']);
    // The wheel's vibrato rests at 50 %, so its row is in use from the start.
    expect(rows(build(), 1)).toEqual(['Pitch', 'Vibrato']);
    expect(rows(build({ m_lfo_level: 30 }), 0)).toEqual(['Pitch', 'Level']);
    expect(rows(build({ m_wheel_vibrato: 0, m_wheel_lfo: 40 }), 1)).toEqual(['Pitch', 'LFO']);
  });

  it('brings Level and the LFO\'s row in from their knobs while the Matrix is open', () => {
    matrixOf(build()).onOpenChange!(true);
    touch(build(), 'amp', 'level', -3);
    touch(build(), 'lfo', 'lfoAmount', 80);
    expect(rows(build({ level: -3, lfoAmount: 80 }), 1)).toEqual(['Pitch', 'Level', 'Vibrato', 'LFO']);
    expect(rows(build({ level: -3, lfoAmount: 80 }), 0)).toEqual(['Pitch', 'Level']);
  });
});
