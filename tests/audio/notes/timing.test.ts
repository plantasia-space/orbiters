import { describe, expect, it } from 'vitest';
import { EFFECT_RATES, FIRST_BEAT_VALUE, NOTE_VALUES, drumDraw, euclidOnset, noteValueAt, noteValueIndex, roomDraw, roomSeed } from '../../../src/audio/notes/timing';
import { euclidVelocity } from '../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { MODULE_MANIFEST as ARPEGGIATOR_MANIFEST } from '../../../src/audio/modules/midi-effects/arpeggiator/v1/manifest';
import { MODULE_MANIFEST as NOTE_ECHO_MANIFEST } from '../../../src/audio/modules/midi-effects/noteEcho/v1/manifest';
import { MODULE_MANIFEST as NOTE_LENGTH_MANIFEST } from '../../../src/audio/modules/midi-effects/noteLength/v1/manifest';
import { listParams, type NumberParam } from '../../../src/audio/modules/schema';

/** FNV-1a over a list of whole numbers: one number standing for a long pattern. */
const fingerprint = (xs: readonly number[]) => {
  let h = 0x811c9dc5;
  for (const x of xs) h = Math.imul(h ^ (x | 0), 0x01000193) >>> 0;
  return h >>> 0;
};

describe('the shared timing: the patterns as they played before they moved here', () => {
  // The fingerprints were taken from steps.ts' Euclid, drums.ts' draw and Euclid, and noteMath's
  // draw before the three moved into one module: the same inputs give the same patterns, bit for bit.
  it('the room draw and seed', () => {
    const draws: number[] = [];
    const seeds: number[] = [];
    for (const room of [0, 1, 7, 123456, -5, 2 ** 31 - 1]) {
      for (const slot of [0, 3, 65539, 131072]) {
        for (let s = 0; s < 512; s += 1) {
          draws.push(Math.floor(roomDraw(room, slot, s) * 65536));
          seeds.push(roomSeed(room, slot, s));
        }
      }
    }
    expect(fingerprint(draws)).toBe(237945211);
    expect(fingerprint(seeds)).toBe(3730817403);
  });

  it('the drums\' draw', () => {
    const draws: number[] = [];
    for (const seed of [0, 1, 99, 0xdeadbeef]) {
      for (const slot of [0, 12345, 0x10001]) {
        for (const voice of [0, 5, 31]) {
          for (let s = 0; s < 300; s += 1) for (const salt of [1, 4, 8]) draws.push(Math.floor(drumDraw(seed, slot, voice, s * 977, salt) * 2 ** 32));
        }
      }
    }
    expect(fingerprint(draws)).toBe(2855539680);
  });

  it('Euclid over loops of 1 … 32, and the drums\' live Euclid with its mutations', () => {
    const onsets: number[] = [];
    for (let length = 1; length <= 32; length += 1) {
      for (let hits = 0; hits <= length; hits += 1) {
        for (let rotate = -3; rotate < 20; rotate += 1) for (let p = 0; p < length; p += 1) onsets.push(euclidOnset(p, length, hits, rotate) ? 1 : 0);
      }
    }
    expect(fingerprint(onsets)).toBe(696624433);
    const velocities: number[] = [];
    for (let hits = 0; hits <= 16; hits += 1) {
      for (let rotate = 0; rotate < 16; rotate += 1) {
        for (const mutate of [0, 0.3, 1]) {
          for (let bar = 0; bar < 4; bar += 1) {
            for (let j = 0; j < 16; j += 1) velocities.push(euclidVelocity({ voice: 2, hits, rotate, chance: 100, mutate }, bar, j, 4242, 77));
          }
        }
      }
    }
    expect(fingerprint(velocities)).toBe(4868929);
  });
});

describe('the shared note values', () => {
  // The Arpeggiator's own table before it moved to the shared one; Note Echo and Note Length read it.
  const OLD_ARP = ['1/2', '1/4D', '1/4', '1/8D', '1/4T', '1/8', '1/16D', '1/8T', '1/16', '1/16T', '1/32', '1/32T'];

  it('every old Arpeggiator index names the same note value, n / d beats, at its new index', () => {
    const old = [[2, 1], [3, 2], [1, 1], [3, 4], [2, 3], [1, 2], [3, 8], [1, 3], [1, 4], [1, 6], [1, 8], [1, 12]];
    OLD_ARP.forEach((id, i) => {
      const value = NOTE_VALUES[noteValueIndex(id)];
      expect([value.n, value.d], id).toEqual(old[i]);
      expect(value.bars).toBeUndefined();
    });
  });

  it('the Arpeggiator, Note Echo and Note Length reach the values from 1/2 down, 1/2T now among them, with the defaults they had', () => {
    const range = (manifest: Parameters<typeof listParams>[0]) => {
      const rate = listParams(manifest).find(({ param }) => param.key === 'rate')!.param as NumberParam;
      return { ids: NOTE_VALUES.slice(Number(rate.min), Number(rate.max) + 1).map((v) => v.id), fallback: NOTE_VALUES[Number(rate.default)].id };
    };
    const ids = NOTE_VALUES.slice(FIRST_BEAT_VALUE).map((v) => v.id);
    expect(ids.filter((id) => id !== '1/2T')).toEqual(OLD_ARP);
    expect(range(ARPEGGIATOR_MANIFEST)).toEqual({ ids, fallback: '1/16' });
    expect(range(NOTE_ECHO_MANIFEST)).toEqual({ ids, fallback: '1/8D' });
    expect(range(NOTE_LENGTH_MANIFEST)).toEqual({ ids, fallback: '1/16' });
  });

  it('the audio effects keep their twelve values, in their order', () => {
    expect(EFFECT_RATES.map((v) => v.id)).toEqual(OLD_ARP);
  });

  it('a stored index reads its value, rounded and kept in the table; a missing one reads the fallback', () => {
    expect(noteValueAt(13).id).toBe('1/16');
    expect(noteValueAt(12.6).id).toBe('1/16');
    expect(noteValueAt(-4).id).toBe('8bar');
    expect(noteValueAt(99).id).toBe('1/32T');
    expect(noteValueAt(undefined).id).toBe('1/16');
    expect(noteValueAt('', noteValueIndex('1/8D')).id).toBe('1/8D');
  });
});
