/**
 * The module embed's input and sources: values from a URL are checked against the module before any
 * reaches a unit, the reader's file is decoded only if it is audio, and each kind of module offers the
 * sounds it can be heard on.
 */
import { describe, it, expect, vi } from 'vitest';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import { listParams, type ModuleDefinition } from '../../src/audio/modules/schema';
import { AudioFileError, MAX_FILE_BYTES, decodeAudioFile, moduleLaneShare, openingValues } from '../../src/embed/module/embedInput';
import { noteSource, openingSource, sourcesFor, PERCUSSION_KIT, SAMPLER_ID } from '../../src/embed/module/sources';
import { trackPeaks } from '../../src/embed/module/trackSource';

const module = (id: string): ModuleDefinition => {
  const definition = MODULE_CATALOG.get(id);
  if (!definition) throw new Error(`no ${id} in the catalog`);
  return definition;
};

describe('openingValues', () => {
  const reverb = module('ps.oneReverb').manifest;
  const delay = module('ps.delay').manifest;

  it('opens at the defaults: a module loads as a bypass', () => {
    const values = openingValues(reverb, {});
    for (const { param } of listParams(reverb)) expect(values[param.key]).toBe(param.default);
  });

  it('takes a number inside its range', () => {
    expect(openingValues(reverb, { amount: '60' }).amount).toBe(60);
  });

  it('clamps a number to its range and drops what is not one', () => {
    const amount = listParams(reverb).find(({ param }) => param.key === 'amount')!.param as { min: number; max: number; default: number };
    expect(openingValues(reverb, { amount: '1e9' }).amount).toBe(amount.max);
    expect(openingValues(reverb, { amount: '-1e9' }).amount).toBe(amount.min);
    expect(openingValues(reverb, { amount: 'loud' }).amount).toBe(amount.default);
  });

  it('takes an enum only as one of its options, and ignores keys the module has not', () => {
    const enumParam = listParams(delay).find(({ param }) => param.type === 'enum')!.param;
    expect(openingValues(delay, { [enumParam.key]: 'not-an-option' })[enumParam.key]).toBe(enumParam.default);
    expect(openingValues(delay, { nope: '1' })).not.toHaveProperty('nope');
  });
});

describe('the lane budget: an echo in front of the source instrument', () => {
  const noteEcho = module('ps.noteEcho');

  it('works out the share as the Studio dock does (the piano Sampler at its 6 voices)', () => {
    for (const id of sourcesFor(noteEcho)) expect(moduleLaneShare(noteEcho, noteSource(noteEcho, id as 'piano')?.instrument)).toBe(6);
    expect(moduleLaneShare(noteEcho, { moduleId: SAMPLER_ID, params: { polyphony: 4 } })).toBe(4);
  });

  it('holds Repeats to what fits the instrument, as the Studio panel does', () => {
    // 8 voices × (Repeats + 1) lanes ≤ 16: one repeat.
    expect(openingValues(noteEcho.manifest, { repeats: '3' }, 8).repeats).toBe(1);
    expect(openingValues(noteEcho.manifest, { repeats: '3' }, 4).repeats).toBe(3);
    expect(openingValues(noteEcho.manifest, { repeats: '3' }).repeats).toBe(3);
  });

  it('leaves a module that adds no lanes alone', () => {
    expect(moduleLaneShare(module('ps.velocity'), { moduleId: SAMPLER_ID, params: {} })).toBeNull();
    expect(moduleLaneShare(noteEcho, null)).toBeNull();
  });
});

describe('decodeAudioFile', () => {
  const buffer = {} as AudioBuffer;
  const createBuffer = (channels: number, length: number, sampleRate: number) =>
    ({ numberOfChannels: channels, length, sampleRate, copyToChannel: () => {} }) as unknown as AudioBuffer;
  const context = () => ({ sampleRate: 48000, createBuffer, decodeAudioData: vi.fn(async () => buffer) });
  const refusing = () => ({ sampleRate: 48000, createBuffer, decodeAudioData: vi.fn(async (): Promise<AudioBuffer> => { throw new Error('EncodingError'); }) });
  const file = (name: string, type: string, size = 1000, bytes = new ArrayBuffer(8)) => ({ name, type, size, arrayBuffer: async () => bytes });

  /** A 16-bit mono AIFF of `frames` silent frames at 44.1 kHz; AIFF-C with `compression`. */
  const aiff = (frames: number, compression?: string) => {
    const commBytes = compression ? 22 : 18;
    const out = new Uint8Array(12 + 8 + commBytes + 16 + frames * 2);
    const view = new DataView(out.buffer);
    const ascii = (at: number, text: string) => [...text].forEach((ch, i) => (out[at + i] = ch.charCodeAt(0)));
    ascii(0, 'FORM');
    view.setUint32(4, out.length - 8);
    ascii(8, compression ? 'AIFC' : 'AIFF');
    ascii(12, 'COMM');
    view.setUint32(16, commBytes);
    view.setUint16(20, 1);
    view.setUint32(22, frames);
    view.setUint16(26, 16);
    out.set([0x40, 0x0e, 0xac, 0x44], 28); // 44100 as an 80-bit extended float
    if (compression) ascii(38, compression);
    const ssnd = 20 + commBytes;
    ascii(ssnd, 'SSND');
    view.setUint32(ssnd + 4, 8 + frames * 2);
    return out.buffer;
  };

  it('decodes an audio file in the page', async () => {
    const ctx = context();
    await expect(decodeAudioFile(file('a.wav', 'audio/wav'), ctx)).resolves.toBe(buffer);
    expect(ctx.decodeAudioData).toHaveBeenCalledOnce();
  });

  it('takes an audio file by its extension when the browser gives no type', async () => {
    await expect(decodeAudioFile(file('take.flac', ''), context())).resolves.toBe(buffer);
  });

  it('refuses what is not audio, or too big, before reading it', async () => {
    const ctx = context();
    await expect(decodeAudioFile(file('notes.pdf', 'application/pdf'), ctx)).rejects.toMatchObject({ code: 'not-audio' });
    await expect(decodeAudioFile(file('a.wav', 'audio/wav', MAX_FILE_BYTES + 1), ctx)).rejects.toMatchObject({ code: 'too-big' });
    expect(ctx.decodeAudioData).not.toHaveBeenCalled();
  });

  it('says so when the browser cannot decode it', async () => {
    const error = await decodeAudioFile(file('a.mp3', 'audio/mpeg'), refusing()).catch((e) => e);
    expect(error).toBeInstanceOf(AudioFileError);
    expect(error.code).toBe('undecodable');
  });

  it('decodes an AIFF the browser cannot read', async () => {
    const decoded = await decodeAudioFile(file('take.aif', '', 1000, aiff(64)), refusing());
    expect(decoded.numberOfChannels).toBe(1);
    expect(decoded.length).toBe(64);
  });

  it('names a compressed AIFF-C apart from a file nothing can read', async () => {
    const error = await decodeAudioFile(file('take.aifc', '', 1000, aiff(64, 'ima4')), refusing()).catch((e) => e);
    expect(error.code).toBe('compressed');
  });
});

describe('sources', () => {
  it('offers an audio effect three built-in sounds and the reader\'s file', () => {
    expect(sourcesFor(module('ps.oneReverb'))).toEqual(['piano', 'drums', 'pad', 'file']);
  });

  it('offers MIDI modules and notes instruments no file: they work on notes', () => {
    for (const id of ['ps.noteEcho', 'ps.arpeggiator', 'ps.sampler', 'ps.subtractive']) {
      expect(sourcesFor(module(id))).not.toContain('file');
      expect(sourcesFor(module(id)).length).toBeGreaterThan(0);
    }
  });

  it('offers the shared frame endpoints to track and player-rendered modules', () => {
    expect(sourcesFor(module('ps.granular'))).toEqual(['track', 'file']);
    expect(sourcesFor(module('ps.drumSequencer'))).toEqual(['piano', 'pad']);
    expect(sourcesFor(null)).toEqual([]);
  });

  it('plays the Audio player on its built-in track or the reader\'s file, never on notes', () => {
    const player = module('ps.trackPlayer');
    expect(sourcesFor(player)).toEqual(['track', 'file']);
    expect(openingSource(player, null)).toBe('track');
    expect(noteSource(player, 'track')).toBeNull();
  });

  it('plays the drums on the Sampler\'s percussion kit, every note on one of its keys', () => {
    const drums = noteSource(module('ps.delay'), 'drums')!;
    expect(drums.instrument).toMatchObject({ moduleId: SAMPLER_ID, assets: { instrument: PERCUSSION_KIT } });
    for (const note of drums.clip!.notes) expect([36, 37, 38, 39, 40, 42]).toContain(note.pitch);
  });

  it('plays a MIDI effect in front of the source instrument, and an instrument on its own', () => {
    expect(noteSource(module('ps.noteEcho'), 'piano')!.instrument.moduleId).toBe(SAMPLER_ID);
    expect(noteSource(module('ps.subtractive'), 'chords')!.instrument.moduleId).toBe('ps.subtractive');
  });

  it('lets a step sequencer make its own notes, and gives an arpeggiator chords to hold', () => {
    expect(noteSource(module('ps.stepSequencer'), 'piano')!.clip).toBeNull();
    const held = noteSource(module('ps.arpeggiator'), 'piano')!.clip!.notes;
    expect(new Set(held.map((n) => n.start)).size).toBeLessThan(held.length);
  });

  it('keeps every clip note inside its loop', () => {
    for (const id of ['piano', 'drums', 'pad'] as const) {
      const { clip } = noteSource(module('ps.delay'), id)!;
      for (const note of clip!.notes) expect(note.start + note.length).toBeLessThanOrEqual(clip!.loopStart + clip!.loopLength);
    }
  });

  it('opens on the sound the URL asked for when the module offers it, else its first', () => {
    expect(openingSource(module('ps.delay'), 'drums')).toBe('drums');
    expect(openingSource(module('ps.noteEcho'), 'drums')).toBe('piano');
    expect(openingSource(module('ps.delay'), null)).toBe('piano');
  });
});

describe('trackPeaks', () => {
  it('draws the track as its loudest sample per part, 0 … 1', () => {
    const left = new Float32Array([0, 0.5, 0, 0, 0.25, 0, 0, 0]);
    const right = new Float32Array([0, 0, 0, -1, 0, 0, 0, 0.1]);
    const buffer = { numberOfChannels: 2, length: 8, getChannelData: (index: number) => (index ? right : left) } as unknown as AudioBuffer;
    trackPeaks(buffer, 4).forEach((peak, index) => expect(peak).toBeCloseTo([0.5, 1, 0.25, 0.1][index], 6));
  });
});
