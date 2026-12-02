import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CUSTOM_CAPTURE_MAX,
  CUSTOM_CAPTURE_MIN,
  customCaptureId,
  getCaptureFormatMeta,
  getLastCustomCaptureId,
  normalizeCaptureAspect,
  parseCustomCaptureId,
  setCaptureAspect,
} from '../../src/export/captureSettings';

describe('custom capture sizes', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('clamps and evens a custom size into a canonical id', () => {
    expect(customCaptureId(1000, 700)).toBe('1000:700');
    expect(customCaptureId(999, 701)).toBe('1000:702');
    expect(customCaptureId(10, 99999)).toBe(`${CUSTOM_CAPTURE_MIN}:${CUSTOM_CAPTURE_MAX}`);
    expect(customCaptureId('', 500)).toBe(`${CUSTOM_CAPTURE_MIN}:500`);
  });

  it('resolves a custom id to its exact pixel size', () => {
    expect(normalizeCaptureAspect('1000:700')).toBe('1000:700');
    expect(getCaptureFormatMeta('1000:700')).toEqual({ id: '1000:700', width: 1000, height: 700 });
  });

  it('rejects odd, out-of-range or malformed ids and keeps presets', () => {
    for (const bad of ['1001:700', '100:700', '5000:700', '1000x700', ' 1000:700', '1000:']) {
      expect(parseCustomCaptureId(bad)).toBeNull();
      expect(normalizeCaptureAspect(bad)).toBe('16:9');
    }
    expect(parseCustomCaptureId('16:9')).toBeNull();
    expect(getCaptureFormatMeta('9:16')).toMatchObject({ width: 1080, height: 1920 });
  });

  it('remembers the last custom size after a preset is picked', () => {
    const items = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        get length() { return items.size; },
        key: (i: number) => [...items.keys()][i] ?? null,
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, String(value)),
        removeItem: (key: string) => void items.delete(key),
        clear: () => items.clear(),
      },
      dispatchEvent: () => true,
      addEventListener() {},
      removeEventListener() {},
    });
    setCaptureAspect('1000:700');
    setCaptureAspect('9:16');
    expect(getLastCustomCaptureId()).toBe('1000:700');
  });
});
