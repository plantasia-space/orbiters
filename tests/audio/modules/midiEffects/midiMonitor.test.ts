// @vitest-environment node
/**
 * The MIDI Monitor: its display model and screens (pure), its definition, and the one thing the module
 * must never get wrong, that notes pass through it untouched, rendered through the real note head.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import type * as FaustWasm from '@grame/faustwasm/dist/esm/index.js';
import { loadLibFaust } from '../../libFaust';

import { DSP_SOURCES, DSP_LIBRARIES } from '../../../../src/audio/modules/engines/faust/generated/dsp-sources.js';
import { buildVoiceProgram, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { collectParamAddresses, type FaustArtifact } from '../../../../src/audio/modules/engines/faust/faustArtifact';
import { NOTE_MESSAGE_TYPE } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';
import { BLOCK, createOfflineWorklet } from '../../notes/offlineWorklet';
import midiMonitorModule, { MIDI_MONITOR_MANIFEST } from '../../../../src/audio/modules/midi-effects/midiMonitor/latest';
import { CHORD_MANIFEST } from '../../../../src/audio/modules/midi-effects/chord/latest';
import {
  agoText, percentText, ccName, chordOf, eventsOf, newestOf, notesOf, rowOf, sourceText, windowOf,
} from '../../../../src/audio/modules/midi-effects/midiMonitor/v1/monitor';
import { keysScreen, logScreen, monitorScreen } from '../../../../src/audio/modules/midi-effects/midiMonitor/v1/screen';
import type { MessageTap, NoteTap, PanelContext } from '../../../../src/audio/modules/schema';
import { slotNotes, validateDefinition } from '../../../../src/audio/modules/schema';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { modulePanelProps } from '../../../../src/audio/modules/panel';

const SR = 48000;
const note = (k: number, v = 100, t = 0.2, rel?: number): NoteTap => ({ k, v, age: 1, t, ...(rel === undefined ? {} : { rel }) });

describe('MIDI Monitor: the definition', () => {
  it('is valid, in the catalogue, a MIDI effect that adds no lanes, and mirrors every note unchanged', () => {
    expect(validateDefinition(midiMonitorModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.midiMonitor')?.kind).toBe('midi');
    expect(slotNotes(MIDI_MONITOR_MANIFEST, {})).toEqual({ kind: 'midi', lanesPerLane: 1 });
    const routed = { key: 61, vel: 77 };
    expect(midiMonitorModule.routeNote({}, {}, routed)).toBe(routed);
  });

  it('has View and Freeze, live and toggle-mappable, the screen\'s Octave, and no Output section', () => {
    expect(MIDI_MONITOR_MANIFEST.groups.map((g) => g.id)).toEqual(['view', 'keys']);
    expect(MIDI_MONITOR_MANIFEST.groups[0].params.map((p) => [p.key, p.type, p.default, p.reactivity])).toEqual([
      ['view', 'enum', 'keys', 'live'], ['freeze', 'enum', 'off', 'live'],
    ]);
    // The octave is the screen's own, set by its arrows: never on the panel, never sent to the unit.
    expect(MIDI_MONITOR_MANIFEST.groups[1].onScreen).toBe(true);
    expect(MIDI_MONITOR_MANIFEST.groups[1].params.map((p) => [p.key, 'ui' in p && p.ui])).toEqual([['octave', true]]);
    expect(midiMonitorModule.readsMessages).toBe(true);
    expect(midiMonitorModule.notesReleased).toBe(true);
  });

  it('puts the screen on the left and the two pads in their own rows', () => {
    const panel = modulePanelProps(midiMonitorModule, { view: 'keys', freeze: 'off' }, {});
    expect(panel.screenSide).toBe('left');
    const [group] = panel.groups;
    expect(group.width).toBe(74);
    expect(Array.isArray(group.modes) ? group.modes : [group.modes]).toHaveLength(2);
  });
});

describe('MIDI Monitor: names', () => {
  const C = 60;
  it('names each of the 18 chords on C', () => {
    const cases: [string, number[]][] = [
      ['C maj', [0, 4, 7]], ['C min', [0, 3, 7]], ['C dim', [0, 3, 6]], ['C aug', [0, 4, 8]], ['C sus2', [0, 2, 7]], ['C sus4', [0, 5, 7]],
      ['C maj7', [0, 4, 7, 11]], ['C 7', [0, 4, 7, 10]], ['C min7', [0, 3, 7, 10]], ['C min maj7', [0, 3, 7, 11]], ['C dim7', [0, 3, 6, 9]],
      ['C min7♭5', [0, 3, 6, 10]], ['C 6', [0, 4, 7, 9]], ['C min6', [0, 3, 7, 9]], ['C add9', [0, 2, 4, 7]], ['C maj9', [0, 2, 4, 7, 11]],
      ['C 9', [0, 2, 4, 7, 10]], ['C min9', [0, 2, 3, 7, 10]],
    ];
    expect(cases).toHaveLength(18);
    cases.forEach(([name, steps]) => expect(chordOf(steps.map((s) => C + s))).toBe(name));
  });

  it('names a slash chord, two notes, one note, and no match', () => {
    expect(chordOf([52, 60, 67])).toBe('C maj / E');
    expect(chordOf([48, 55])).toBe('Perfect 5th');
    expect(chordOf([60, 72])).toBeNull();
    expect(chordOf([60, 67, 79])).toBe('Perfect 5th');
    expect(chordOf([60])).toBeNull();
    expect(chordOf([])).toBeNull();
    expect(chordOf([60, 61, 62])).toBe('—');
  });

  it('breaks a tie by the bass: C6 and A min7 are one set', () => {
    expect(chordOf([60, 64, 67, 69])).toBe('C 6');
    expect(chordOf([57, 60, 64, 67])).toBe('A min7');
  });

  it('names controllers and messages', () => {
    expect(ccName(1)).toBe('1 Mod wheel');
    expect(ccName(64)).toBe('64 Sustain');
    expect(ccName(23)).toBe('CC 23');
    expect(rowOf({ age: 0, kind: 'on', k: 60, v: 88 })).toEqual(['Note on', 'C3', '88']);
    expect(rowOf({ age: 0, kind: 'off', k: 60 })).toEqual(['Note off', 'C3', '']);
    expect(rowOf({ age: 0, kind: 'cc', cc: 74, value: 90 })).toEqual(['CC', '74 Cutoff', '90']);
    expect(rowOf({ age: 0, kind: 'bend', value: -0.5 })).toEqual(['Bend', '', '−50 %']);
    expect(rowOf({ age: 0, kind: 'touch', value: 40 })).toEqual(['Pressure', 'Channel', '40']);
    expect(rowOf({ age: 0, kind: 'touch', k: 62, value: 40 })).toEqual(['Pressure', 'D3', '40']);
  });

  it('says where a message came from, "—" when none matches', () => {
    expect(sourceText({ kind: 'device', name: 'KeyStep 37' })).toBe('KeyStep 37');
    expect(sourceText({ kind: 'device' })).toBe('MIDI device');
    expect(sourceText({ kind: 'keys' })).toBe('Keys');
    expect(sourceText({ kind: 'capability' })).toBe('Capability');
    expect(sourceText({ kind: 'module', name: 'Chord' })).toBe('Chord');
    expect(sourceText({ kind: 'clip' })).toBe('Clip');
    expect(sourceText({ kind: 'room', name: 'Sam' })).toBe('Room · Sam');
    expect(sourceText(undefined)).toBe('—');
  });

  it('never reads a bend as a signed zero', () => {
    expect([0.003, -0.003, 0, 0.5, -1].map(percentText)).toEqual(['0 %', '0 %', '0 %', '+50 %', '−100 %']);
  });

  it('reads an age', () => {
    expect([0, 0.04, 0.5, 9.94, 10, 42.4].map(agoText)).toEqual(['now', 'now', '0.5 s', '9.9 s', '10 s', '42 s']);
  });
});

describe('MIDI Monitor: what it reads', () => {
  it('shows the example before anything arrives, and the notes once they do', () => {
    const idle = notesOf({});
    expect(idle.live).toBe(false);
    expect(chordOf(idle.sounding.map((n) => n.k))).toBe('C maj7');
    const playing = notesOf({ notesIn: [note(60), note(64, 100, 0.3, 0.1)] });
    expect(playing).toMatchObject({ live: true });
    expect(playing.sounding.map((n) => n.k)).toEqual([60]);
    expect(playing.all).toHaveLength(2);
  });

  it('is live with messages and no notes, and with released notes only', () => {
    expect(notesOf({ events: [{ age: 1, kind: 'cc', cc: 1, value: 3 }] })).toMatchObject({ live: true, sounding: [] });
    // Once something has arrived, an empty record is silence, never the example again.
    expect(notesOf({ notesIn: [], events: [] })).toMatchObject({ live: true, sounding: [] });
    expect(notesOf({ notesIn: [note(60, 100, 1, 0.5)] })).toMatchObject({ live: true, sounding: [] });
  });

  it('takes the newest note, the highest when several arrive together, and none from nothing', () => {
    expect(newestOf([note(60, 100, 0.5), note(64, 100, 0.2), note(67, 100, 0.2)])!.k).toBe(67);
    expect(newestOf([])).toBeNull();
  });

  it('lists events newest first from context.events, or from the notes alone without them', () => {
    const events: MessageTap[] = [{ age: 2, kind: 'cc', cc: 1, value: 5 }, { age: 0.5, kind: 'on', k: 60, v: 90 }];
    expect(eventsOf({ events }).map((e) => e.age)).toEqual([0.5, 2]);
    const derived = eventsOf({ notesIn: [note(60, 100, 3, 1), note(62, 80, 0.4)] });
    expect(derived.map((e) => [e.kind, e.k, e.age])).toEqual([['on', 62, 0.4], ['off', 60, 1], ['on', 60, 3]]);
    expect(eventsOf({})).toEqual([]);
  });

  it('follows the notes with a window of 3 octaves, to 6', () => {
    expect(windowOf([])).toEqual([3, 3]);
    // The window is centred on the notes: middle C is in the middle octave of three.
    expect(windowOf([60])).toEqual([4, 3]);
    expect(windowOf([60, 62])).toEqual([4, 3]);
    const [first, count] = windowOf([24, 96]);
    expect(count).toBe(6);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first + count).toBeLessThanOrEqual(11);
    expect(windowOf([0, 127])[1]).toBe(6);
    // The top key (octave 10) is inside the window.
    const [top, topCount] = windowOf([127, 126, 125]);
    expect(top + topCount).toBe(11);
  });
});

describe('MIDI Monitor: the screens', () => {
  const FRAME = { half: 1.05, unit: 240 };
  const sceneOf = (screen: ReturnType<typeof keysScreen>) => (typeof screen.scene === 'function' ? screen.scene(FRAME) : screen.scene) ?? [];
  const tagsOf = (screen: ReturnType<typeof keysScreen>) => {
    const art = typeof screen.art === 'function' ? screen.art({ width: 440, height: 220 }) : screen.art;
    return art?.tags ?? [];
  };
  const contexts: [string, PanelContext | undefined][] = [
    ['no context', undefined],
    ['nothing arrived', {}],
    ['no notes, no events', { notesIn: [], events: [] }],
    ['released notes only', { notesIn: [note(60, 100, 1, 0.5)] }],
    ['a chord and controllers', { notesIn: [note(48), note(55), note(64)], events: [{ age: 0, kind: 'cc', cc: 64, value: 127, src: { kind: 'keys' } }], expression: { bend: -1, mod: 1 } }],
    ['an extreme range', { notesIn: [note(0), note(127)] }],
    ['events only', { events: [{ age: 0, kind: 'bend', value: 1 }, { age: 3, kind: 'touch', value: 9 }] }],
  ];

  it('never throw, in either view, frozen or not, bypassed or not', () => {
    for (const [, context] of contexts) {
      for (const view of ['keys', 'log']) {
        for (const freeze of ['off', 'on']) {
          for (const bypassed of [false, true]) {
            const screen = monitorScreen({ view, freeze }, { context, bypassed });
            expect(Array.isArray(sceneOf(screen))).toBe(true);
            expect(Array.isArray(tagsOf(screen))).toBe(true);
            expect(screen.readouts).toHaveLength(2);
          }
        }
      }
    }
  });

  it('Keys: names the octaves, draws every key, lights the held ones, and says what is sounding', () => {
    const screen = keysScreen({ view: 'keys', freeze: 'off' }, { context: { notesIn: [note(60, 127), note(64, 64), note(67, 100)] } });
    expect(screen.label).toBe('Keys');
    expect(screen.state).toBe('engaged');
    expect(screen.stateLabel).toBe('3 notes sounding');
    expect(screen.readouts?.map((r) => [r.label, r.value])).toEqual([['Note', 'G3 · 100'], ['Chord', 'C maj']]);
    const items = sceneOf(screen);
    // 3 octaves: 21 white and 15 black keys, then two meters (a track each, the bend's centre mark and no fill).
    expect(items.filter((i) => i.fill === 'accent' && i.ink === 'bg')).toHaveLength(3);
    expect(tagsOf(screen).map((t) => t.t)).toEqual(expect.arrayContaining(['C2', 'C3', 'C4', 'Bend', 'Mod', 'C2 – B4', 'Sustain']));
  });

  it('Keys: the pedal lights while sustain is down, the arrows move the keys an octave, the Orbiter\'s scale is dotted', () => {
    const notesIn = [note(60, 100)];
    const down = keysScreen({ freeze: 'off' }, { context: { notesIn, expression: { bend: 0, mod: 0, sustain: true } } });
    expect(tagsOf(down).find((t) => t.t === 'Sustain')?.accent).toBe(true);
    // The plate: lit and flatter while held, raised and unlit when free.
    const plate = (screen: typeof down) => sceneOf(screen).find((i) => i.pts?.length === 4 && i.close && (i.fill === 'accent' || (i.fill === 'fg' && i.fillOp === 0.75)))!;
    const up = keysScreen({ freeze: 'off' }, { context: { notesIn, expression: { bend: 0, mod: 0, sustain: false } } });
    const rise = (i: { pts?: readonly (readonly number[])[] }) => i.pts![1][1] - i.pts![0][1];
    expect(plate(down).fill).toBe('accent');
    expect(plate(up).fill).toBe('fg');
    expect(rise(plate(down))).toBeLessThan(rise(plate(up)));
    const onParamCommit = vi.fn();
    const shifted = keysScreen({ freeze: 'off', octave: 1 }, { context: { notesIn }, onParamCommit });
    expect(tagsOf(shifted).map((t) => t.t)).toContain('C3 – B5 · +1 oct');
    const taps = typeof shifted.taps === 'function' ? shifted.taps({ half: 1.6, unit: 100 }) : shifted.taps ?? [];
    expect(taps.map((t) => t.label)).toEqual(['Keys an octave down', 'Keys an octave up']);
    taps[0].onTap();
    expect(onParamCommit).toHaveBeenCalledWith('octave', 0);
    const dots = (tonality?: { root: number; scale: 'major' | null }) => sceneOf(keysScreen({ freeze: 'off' }, { context: { notesIn, tonality } }))
      .filter((i) => i.c && i.fill === 'accent' && i.ink === 'none').length;
    // C major over three octaves: seven a octave.
    expect(dots({ root: 0, scale: 'major' })).toBe(21);
    expect(dots({ root: 0, scale: null })).toBe(0);
    expect(tagsOf(keysScreen({ freeze: 'off' }, { context: { notesIn, tonality: { root: 0, scale: 'major' } } })).map((t) => t.t)).toContain('C major');
  });

  it('Keys: shows bend and mod from the router, and the last controller by name', () => {
    const screen = keysScreen({ view: 'keys', freeze: 'off' }, { context: {
      notesIn: [], expression: { bend: -0.5, mod: 0.25 },
      events: [{ age: 0.2, kind: 'cc', cc: 74, value: 99 }, { age: 4, kind: 'cc', cc: 64, value: 127 }],
    } });
    const words = tagsOf(screen).map((t) => t.t);
    expect(words).toEqual(expect.arrayContaining(['−50 %', '25 %', '74 Cutoff · 99']));
    expect(words).not.toContain('No CC yet');
    expect(words).not.toContain('64 Sustain · 127');
  });

  it('Keys: reads Silent with nothing sounding, an example with nothing arrived, and Frozen in front', () => {
    expect(keysScreen({ freeze: 'off' }, { context: { notesIn: [note(60, 100, 1, 0.5)] } }).stateLabel).toBe('Silent');
    expect(keysScreen({ freeze: 'off' }, {}).stateLabel).toBe('Example · C maj7');
    expect(keysScreen({ freeze: 'off' }, { context: { notesIn: [], events: [] } }).stateLabel).toBe('Silent');
    expect(keysScreen({ freeze: 'on' }, { context: { notesIn: [note(60)] } }).stateLabel).toBe('Frozen · 1 note sounding');
    expect(keysScreen({}, { bypassed: true }).stateLabel).toBe('Bypassed');
  });

  it('Log: lists newest first as Ago, Type, Data, Value, Source, twelve rows at most', () => {
    const events: MessageTap[] = Array.from({ length: 20 }, (_, i) => ({ age: i, kind: 'on' as const, k: 40 + i, v: 90, src: { kind: 'device' as const, name: 'KeyStep 37' } }));
    const screen = logScreen({ freeze: 'off' }, { context: { events } });
    const tags = tagsOf(screen);
    expect(tags.slice(0, 5).map((t) => t.t)).toEqual(['Ago', 'Type', 'Data', 'Value', 'Source']);
    expect(tags.slice(5, 10).map((t) => t.t)).toEqual(['now', 'Note on', 'E1', '90', 'KeyStep 37']);
    expect(tags).toHaveLength(5 + 12 * 5);
    expect(screen.stateLabel).toBe('12 messages');
  });

  it('Log: a note nobody started reads — as its source, and Frozen stops the accent on the newest row', () => {
    const events: MessageTap[] = [{ age: 0, kind: 'on', k: 60, v: 90 }];
    const live = tagsOf(logScreen({ freeze: 'off' }, { context: { events } }));
    expect(live.at(-1)).toMatchObject({ t: '—', accent: true });
    const frozen = tagsOf(logScreen({ freeze: 'on' }, { context: { events } }));
    expect(frozen.at(-1)).toMatchObject({ accent: false });
    expect(logScreen({ freeze: 'on' }, { context: { events } }).stateLabel).toBe('Frozen · 1 message');
  });

  it('Log: an empty record says so', () => {
    const screen = logScreen({}, {});
    expect(screen.stateLabel).toBe('Example · nothing has arrived');
    expect(tagsOf(screen).at(-1)!.t).toMatch(/lists here/);
  });
});

// ── the module passes notes untouched, in the real head ─────────────────────────────────────────

let compile: (source: string) => Promise<FaustArtifact>;
beforeAll(async () => {
  const fw = await import('@grame/faustwasm/dist/esm/index.js') as typeof FaustWasm;
  const libFaust = await loadLibFaust(fw);
  Object.entries(DSP_SOURCES).forEach(([file, source]) => libFaust.fs().writeFile(`/${file}`, source));
  Object.entries(DSP_LIBRARIES).forEach(([file, source]) => libFaust.fs().writeFile(`/usr/share/faust/${file}`, source));
  const compiler = new fw.FaustCompiler(libFaust);
  compile = async (source) => {
    const generator = new fw.FaustMonoDspGenerator();
    await generator.compile(compiler, 'psVoice', source, '-I / -ftz 2');
    const factory = generator.factory!;
    const dspMeta = JSON.parse(factory.json);
    return {
      processorName: factory.shaKey, dspName: 'psVoice', dspMeta, paramAddresses: collectParamAddresses(dspMeta.ui),
      wasmBase64: Buffer.from(factory.code).toString('base64'), sampleSize: 4,
    };
  };
}, 120000);

const monitor: VoiceSlot = { dspFileName: 'midiMonitor.dsp', notes: { kind: 'midi', lanesPerLane: 1 } };
const chord: VoiceSlot = { dspFileName: 'chord.dsp', notes: slotNotes(CHORD_MANIFEST, {})! };
const pitch: VoiceSlot = { dspFileName: 'pitch.dsp', notes: { kind: 'midi', lanesPerLane: 1 } };
const instrument: VoiceSlot = { dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: 4 } };

type Worklet = ReturnType<typeof createOfflineWorklet>;
const on = (w: Worklet, id: string, pitchKey: number, frame: number, velocity = 1) =>
  w.post({ type: NOTE_MESSAGE_TYPE, op: 'on', id, pitch: pitchKey, velocity, time: frame / SR, source: 'keys', dimension: 'I' });
const off = (w: Worklet, id: string, frame: number) => w.post({ type: NOTE_MESSAGE_TYPE, op: 'off', id, time: frame / SR });
const param = (w: Worklet, path: string, value: number, frame = 0) => w.post({ type: 'param', data: { path, value }, frame });

describe('MIDI Monitor: in the note head', () => {
  it('Chord → Monitor → Pitch renders the very samples Chord → Pitch renders, whatever View and Freeze hold', async () => {
    const [plain, watched] = await Promise.all([
      compile(buildVoiceProgram({ voiceName: 'psVoice', slots: [chord, pitch, instrument] })),
      compile(buildVoiceProgram({ voiceName: 'psVoice', slots: [chord, monitor, pitch, instrument] })),
    ]);
    const play = (artifact: FaustArtifact, pitchSlot: number, flips: boolean) => {
      const w = createOfflineWorklet(artifact, { sampleRate: SR });
      param(w, `/psVoice/s${pitchSlot}/semitones`, 5);
      if (flips) {
        // Both switches flipped before the notes, and again in the middle of them.
        param(w, '/psVoice/s1/view', 1);
        param(w, '/psVoice/s1/freeze', 1);
        param(w, '/psVoice/s1/view', 0, 4 * BLOCK);
        param(w, '/psVoice/s1/freeze', 0, 6 * BLOCK);
      }
      on(w, 'a', 60, 300, 0.8);
      on(w, 'b', 67, 5 * BLOCK + 17, 0.5);
      off(w, 'a', 9 * BLOCK);
      off(w, 'b', 12 * BLOCK);
      return w.render(24 * BLOCK);
    };
    const reference = play(plain, 1, false);
    const rendered = play(watched, 2, true);
    expect(reference[0].some((sample) => Math.abs(sample) > 0.01)).toBe(true);
    reference.forEach((channel, c) => expect(rendered[c].every((sample, i) => sample === channel[i])).toBe(true));
  }, 120000);

  it('puts the lanes out as they came in, gate, key and velocity, with the switches at either end', async () => {
    const [a, b] = await Promise.all([
      compile(`import("stdfaust.lib"); nt = library("ps_notes.lib"); process = nt.entry(4);`),
      compile(`import("stdfaust.lib"); nt = library("ps_notes.lib"); process = nt.chainEntry(4) : hgroup("s0", library("midiMonitor.dsp")[SLOT = 0;].notes(4)) : nt.toPlay(4);`),
    ]);
    const run = (artifact: FaustArtifact, view: number, freeze: number) => {
      const w = createOfflineWorklet(artifact, { sampleRate: SR });
      if (artifact === b) { param(w, '/psVoice/s0/view', view); param(w, '/psVoice/s0/freeze', freeze); }
      [0, 21, 60, 127].forEach((k, i) => on(w, `n${i}`, k, 200 + 50 * i, (i + 1) / 4));
      off(w, 'n1', 6 * BLOCK);
      return w.render(10 * BLOCK);
    };
    const bare = run(a, 0, 0);
    [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([view, freeze]) => {
      const out = run(b, view, freeze);
      expect(out).toHaveLength(bare.length);
      out.forEach((channel, c) => expect(channel.every((sample, i) => sample === bare[c][i])).toBe(true));
    });
  }, 120000);
});
