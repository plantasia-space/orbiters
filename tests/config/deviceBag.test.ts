// The device bag: one browser entry holding many names, moving the old single entries in once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeviceBag } from '../../src/config/deviceBag';

/** A Web Storage stand-in with the API the bag uses. */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}

let local: Storage;
let session: Storage;

beforeEach(() => {
  local = memoryStorage();
  session = memoryStorage();
  vi.stubGlobal('window', { localStorage: local, sessionStorage: session });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const stored = (storage: Storage, name: string) => JSON.parse(storage.getItem(name) ?? 'null');

describe('device bag', () => {
  it('keeps every name inside one entry of its own storage', () => {
    const bag = createDeviceBag('session', 'test.tab');
    bag.setItem('a', '1');
    bag.setItem('b', '2');
    expect(bag.getItem('a')).toBe('1');
    expect(bag.getItem('missing')).toBeNull();
    expect(stored(session, 'test.tab')).toEqual({ a: '1', b: '2' });
    expect(local.length).toBe(0);
  });

  it('moves its old names in once and deletes them', () => {
    local.setItem('oldA', 'x');
    local.setItem('unrelated', 'keep');
    const bag = createDeviceBag('local', 'test.prefs', { legacy: ['oldA', 'oldB'] });
    expect(bag.getItem('oldA')).toBe('x');
    expect(bag.getItem('oldB')).toBeNull();
    expect(local.getItem('oldA')).toBeNull();
    expect(local.getItem('unrelated')).toBe('keep');
    expect(stored(local, 'test.prefs')).toEqual({ oldA: 'x' });
  });

  it('lets an old entry that is still there win: a tab on the previous build wrote it', () => {
    local.setItem('test.prefs', JSON.stringify({ oldA: 'bag' }));
    local.setItem('oldA', 'newer');
    const bag = createDeviceBag('local', 'test.prefs', { legacy: ['oldA'] });
    expect(bag.getItem('oldA')).toBe('newer');
    expect(local.getItem('oldA')).toBeNull();
  });

  it('moves the names of a prefix family, and only those', () => {
    session.setItem('fam:1:a', '1');
    session.setItem('fam:2:b', '1');
    session.setItem('family', 'not mine');
    const bag = createDeviceBag('session', 'test.tab', { legacyPrefixes: ['fam:'] });
    expect(bag.keys().sort()).toEqual(['fam:1:a', 'fam:2:b']);
    expect(session.getItem('fam:1:a')).toBeNull();
    expect(session.getItem('family')).toBe('not mine');
  });

  it('removes a name, and the entry itself once it is empty', () => {
    const bag = createDeviceBag('local', 'test.prefs');
    bag.setItem('a', '1');
    bag.setItem('b', '2');
    bag.removeItem('a');
    expect(bag.keys()).toEqual(['b']);
    bag.removeItem('b');
    bag.removeItem('never');
    expect(bag.keys()).toEqual([]);
    expect(local.getItem('test.prefs')).toBeNull();
  });

  it('reads a damaged entry as empty', () => {
    local.setItem('test.prefs', '{not json');
    const bag = createDeviceBag('local', 'test.prefs');
    expect(bag.getItem('a')).toBeNull();
    bag.setItem('a', '1');
    expect(bag.getItem('a')).toBe('1');
  });

  it('keeps values in memory for the page when storage throws, and never throws itself', () => {
    const blocked = {
      get localStorage(): Storage { throw new Error('SecurityError'); },
      get sessionStorage(): Storage { throw new Error('SecurityError'); },
    };
    vi.stubGlobal('window', blocked);
    const bag = createDeviceBag('local', 'test.prefs', { legacy: ['oldA'], legacyPrefixes: ['fam:'] });
    expect(bag.getItem('a')).toBeNull();
    bag.setItem('a', '1');
    expect(bag.getItem('a')).toBe('1');
    expect(bag.keys()).toEqual(['a']);
    bag.removeItem('a');
    expect(bag.getItem('a')).toBeNull();
  });

  it('keeps values in memory when a write fails (quota)', () => {
    const bag = createDeviceBag('local', 'test.prefs');
    const full = vi.spyOn(local, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
    const reads = vi.spyOn(local, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    bag.setItem('a', '1');
    expect(bag.getItem('a')).toBe('1');
    full.mockRestore();
    reads.mockRestore();
  });

  it('holds nothing on the server, so one request never sees another', () => {
    vi.unstubAllGlobals();
    expect(typeof window).toBe('undefined');
    const bag = createDeviceBag('local', 'test.prefs');
    bag.setItem('a', '1');
    expect(bag.getItem('a')).toBeNull();
    expect(bag.keys()).toEqual([]);
  });
});
