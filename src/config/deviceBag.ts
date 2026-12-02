// One browser entry per kind of thing the app keeps, instead of one name per setting.
//
// A bag is ONE localStorage (or sessionStorage) entry holding a JSON object of strings. It speaks
// the Storage subset every caller already uses (`getItem` / `setItem` / `removeItem`), so a call site
// changes only the object it talks to, and a zustand `persist` store can take it through
// `createJSONStorage(() => bag)`. The names inside a bag are the old browser names, unchanged.
//
// No one loses a setting: the first time a bag is touched on a page, every old name it now holds
// (`legacy`, plus any name starting with one of `legacyPrefixes`) is moved in and the old entry is
// deleted. An old entry that is still there is always the newer one (old entries are deleted as
// they move, so one that reappears was written by a tab still running the previous build), so it wins.
//
// Every touch of storage sits in a try: a storage-blocked profile (Safari private mode, a sandboxed
// frame) throws on access, and then the bag keeps its values in memory for the life of the page —
// the same "works this session, forgotten next time" the single names had. On the server a bag
// holds nothing.

type StoreKind = 'local' | 'session';

export type DeviceBag = {
  /** The one browser entry the bag is kept in (what a `storage` event names). */
  readonly name: string;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Every name the bag holds, for the callers that clear a family of names by prefix. */
  keys(): string[];
};

type BagOptions = {
  /** Old browser names this bag replaces. */
  legacy?: readonly string[];
  /** Old browser names with a changing part, by their fixed start. */
  legacyPrefixes?: readonly string[];
};

function storageOf(kind: StoreKind): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function createDeviceBag(kind: StoreKind, name: string, options: BagOptions = {}): DeviceBag {
  let memory: Record<string, string> = {};
  // Set when the browser refused a write (quota, a zero-quota private mode): from then on this page
  // reads its own copy, so what it just wrote is not lost behind the older stored entry.
  let refused = false;
  let migrated = false;

  const read = (): Record<string, string> => {
    // On the server there is no browser: nothing is kept, so one request can never see another's.
    if (typeof window === 'undefined') return {};
    const store = storageOf(kind);
    if (!store) return memory;
    if (refused) return memory;
    try {
      const raw = store.getItem(name);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    } catch {
      return memory;
    }
  };

  const write = (values: Record<string, string>) => {
    if (typeof window === 'undefined') return;
    memory = values;
    const store = storageOf(kind);
    if (!store) return;
    try {
      if (Object.keys(values).length === 0) store.removeItem(name);
      else store.setItem(name, JSON.stringify(values));
      refused = false;
    } catch {
      refused = true;
      /* quota or blocked: `memory` still holds it for this page */
    }
  };

  const migrate = () => {
    if (migrated) return;
    migrated = true;
    const store = storageOf(kind);
    if (!store) return;
    try {
      const old = new Set(options.legacy ?? []);
      const prefixes = options.legacyPrefixes ?? [];
      if (prefixes.length > 0) {
        for (let i = 0; i < store.length; i += 1) {
          const key = store.key(i);
          if (key && key !== name && prefixes.some((p) => key.startsWith(p))) old.add(key);
        }
      }
      if (old.size === 0) return;
      const values = read();
      let changed = false;
      for (const key of old) {
        const value = store.getItem(key);
        if (value === null) continue;
        values[key] = value;
        store.removeItem(key);
        changed = true;
      }
      if (changed) write(values);
    } catch {
      /* blocked storage: nothing to move */
    }
  };

  return {
    name,
    getItem(key) {
      migrate();
      const values = read();
      return key in values ? values[key] : null;
    },
    setItem(key, value) {
      migrate();
      const values = read();
      values[key] = String(value);
      write(values);
    },
    removeItem(key) {
      migrate();
      const values = read();
      if (!(key in values)) return;
      delete values[key];
      write(values);
    },
    keys() {
      migrate();
      return Object.keys(read());
    },
  };
}
