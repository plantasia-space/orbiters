// This app against the platform's legal register. The register is kept by the backend (served at
// `GET /v1/legal/register`) and lists every key an app keeps on a person's device: storage keys,
// caches, databases, folders. The Privacy Policy is built from it. This check fails when the app
// writes a key the register does not list. The fix is to add the key to the register
// (apps: [APP]), never to loosen the check.
//
// What it can and cannot see. It reads the source for the calls that put something on the device
// (`setItem`, `caches.open`, `indexedDB.open`, a `cacheName:`, an OPFS folder, a `…DB_NAME`
// constant, a `createDeviceBag(…)`) and reads the key from the call: a string, a template, or a
// named constant. A bag (`config/deviceStorage`) is ONE browser entry holding many names, so the
// key is the bag's name; a `setItem` on a bag (a receiver named `…Bag` / `bag`) writes a name
// inside it, not a key of its own, and is not counted. Every other `setItem` still is. A key it
// cannot read (built by a function, handed in as an argument) fails the check until the file is
// declared in HANDED below with the keys it writes. Keys written by a dependency are not in this
// source at all: they are declared in LIBRARY. A write through a helper that this search does not
// know is not seen; when you add such a helper, add its call to WRITES.
//
// Where the register is read from:
//   LEGAL_REGISTER_DIR   a folder with device-storage.json (a checkout of the backend)
//   LEGAL_REGISTER_URL   an address; default: the development API
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// ---- This app --------------------------------------------------------------------------------

const APP = 'orbiters';

// Files whose write takes a key the search cannot read, with the keys they write.
const HANDED: Record<string, string[]> = {
  // The bag writes the name it was created with: read from the `createDeviceBag(…)` calls.
  'src/config/deviceBag.ts': [],
  'src/offline/offlineLibrary.ts': ['orbiters-models-v1', 'orbiters-samples-v1'],
  'src/room/identity.ts': ['__orbitersStorageProbe__'],
};

// Keys written by the packages this app uses, with the package.
const LIBRARY: Record<string, string> = {
  'orchidea.openTurn.{app}': 'plantasia.space-orchidea',
  'orchidea.costDetails.{app}': 'plantasia.space-orchidea',
  'orchidea.askedRating': 'plantasia.space-orchidea',
  'ps.shortcutCatalogue': 'entangled-worlds-orbiters-shared',
  'workbox-precache-v2-{scope}': 'workbox-precaching',
  'workbox-expiration': 'workbox-expiration',
};

// Writes that are not something the app keeps on the device, each with its reason.
const EXEMPT: Record<string, string> = {
  __orbitersStorageProbe__: 'Tests that storage works; removed in the same call.',
};

// ---- The check -------------------------------------------------------------------------------

const ROOT = process.cwd();
const DEV_API = 'https://dev-api.plantasia.space/v1/legal/register';

type StorageRow = { keys: string[]; kind: string; apps: string[] };

/** The register's rows, or `null` when there is no network to read them over. */
async function loadStorageRows(): Promise<{ source: string; rows: StorageRow[] } | null> {
  const dir = process.env.LEGAL_REGISTER_DIR;
  if (dir) {
    const file = join(dir, 'device-storage.json');
    if (!existsSync(file)) throw new Error(`LEGAL_REGISTER_DIR has no device-storage.json: ${dir}`);
    return { source: dir, rows: (JSON.parse(readFileSync(file, 'utf8')) as { storage: StorageRow[] }).storage };
  }
  const url = process.env.LEGAL_REGISTER_URL ?? DEV_API;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    return null;
  }
  if (res.status !== 200) throw new Error(`could not read the legal register at ${url} (${res.status})`);
  const body = (await res.json()) as { register: { deviceStorage: StorageRow[] } };
  return { source: url, rows: body.register.deviceStorage };
}

/** `{ file, text }` of every source file of the app, read once. */
function walk(dir: string): { file: string; text: string }[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const child = `${dir}/${name}`;
    if (statSync(join(ROOT, child)).isDirectory()) return walk(child);
    if (!/\.(ts|tsx)$/.test(name) || /\.(test|spec|d)\.tsx?$/.test(name)) return [];
    return [{ file: child, text: readFileSync(join(ROOT, child), 'utf8') }];
  });
}
const SOURCES = walk('src');

/** A key as the register writes it: every changing part (`${…}` or `{…}`) becomes `{}`. */
const shape = (key: string) => key.replace(/\$\{[^}]*\}/g, '{}').replace(/\{[^}]*\}/g, '{}');

const DECLARED = /\bconst\s+([A-Z][A-Z0-9_]*)\s*(?::[^=\n]+)?=\s*(?:(["'`])((?:(?!\2).)+)\2|([A-Z][A-Z0-9_]*)\s*;)/g;
type Constant = { value?: string; alias?: string };

/** The CONSTANT_CASE string constants one file declares: name → value, or → the constant it copies. */
function constantsOf(text: string): Map<string, Constant> {
  const found = new Map<string, Constant>();
  for (const [, name, , value, alias] of text.matchAll(DECLARED)) {
    if (!found.has(name)) found.set(name, value !== undefined ? { value } : { alias });
  }
  return found;
}
const CONSTANTS = new Map(SOURCES.map(({ file, text }) => [file, constantsOf(text)]));

/**
 * The value of a constant: the one this file declares, else the one other files declare (an
 * import) when they all agree. A name that means different keys in different files
 * (`STORAGE_KEY`) is not guessed.
 */
function resolve(name: string, file: string, depth = 0): string | null {
  if (depth > 4) return null;
  let hit = CONSTANTS.get(file)?.get(name);
  if (!hit) {
    const elsewhere = [...CONSTANTS.values()].map((consts) => consts.get(name)).filter((c): c is Constant => !!c);
    const same = elsewhere.every((c) => c.value === elsewhere[0].value && c.alias === elsewhere[0].alias);
    if (elsewhere.length === 0 || !same) return null;
    hit = elsewhere[0];
  }
  if (hit.alias) return resolve(hit.alias, file, depth + 1);
  return fill(hit.value as string, file, depth + 1);
}

/** A template with its `${CONSTANT}` parts filled in; any other `${…}` stays a changing part. */
function fill(template: string, file: string, depth = 0): string {
  return template.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (whole, inner: string) => resolve(inner, file, depth) ?? whole);
}

// A call that puts something on the device, then the argument that names it.
const WRITES =
  /(?:\.setItem\(|\bcaches\.open\(|\bindexedDB\.open\(|\.getDirectoryHandle\(|\bcacheName:)\s*(?:(["'`])((?:(?!\1).)+)\1\s*[,)}\n]|([^,)\n]+))/g;
// An IndexedDB database opened through a helper: its name is a constant called …DB_NAME.
const DB_NAME = /DB_NAME$/;
// A device bag: one Web Storage entry, named by its second argument.
const BAGS = /\bcreateDeviceBag\(\s*(["'])(?:local|session)\1\s*,\s*(?:(["'`])((?:(?!\2).)+)\2|([A-Z][A-Z0-9_]*))\s*[,)]/g;
// What a `setItem` is called on when it writes a name inside a bag.
const ON_BAG = /(?:\b\w*Bag|\bbag)\??$/;

/** Every key the app writes to the device (with the file), and the files with a key that cannot be read. */
function keysWritten() {
  const keys = new Map<string, string>();
  const unreadable: string[] = [];
  for (const { file, text } of SOURCES) {
    for (const match of text.matchAll(WRITES)) {
      const [, , literal, other] = match;
      if (match[0].startsWith('.setItem(') && ON_BAG.test(text.slice(Math.max(0, (match.index ?? 0) - 64), match.index))) continue;
      const name = other?.trim();
      let value: string | null = null;
      if (literal !== undefined) value = fill(literal, file);
      else if (name && /^[A-Z][A-Z0-9_]*$/.test(name)) value = resolve(name, file);
      if (value) keys.set(shape(value), file);
      else if (!(file in HANDED) && !unreadable.includes(file)) unreadable.push(file);
    }
    for (const [, , , literal, constant] of text.matchAll(BAGS)) {
      const value = literal !== undefined ? fill(literal, file) : resolve(constant, file);
      if (value) keys.set(shape(value), file);
      else if (!unreadable.includes(file)) unreadable.push(file);
    }
    for (const name of (CONSTANTS.get(file) as Map<string, Constant>).keys()) {
      const value = DB_NAME.test(name) ? resolve(name, file) : null;
      if (value) keys.set(shape(value), file);
    }
  }
  for (const [file, handed] of Object.entries(HANDED)) for (const key of handed) keys.set(shape(key), file);
  for (const [key, pkg] of Object.entries(LIBRARY)) keys.set(shape(key), pkg);
  return { keys, unreadable };
}

/** Whether the register lists `key`: the same key, or `key` is the fixed start of a listed one. */
function isListed(key: string, listed: string[]): boolean {
  return listed.some((l) => l === key || (l.startsWith(key) && /^(\{\}[:._-]?)+$/.test(l.slice(key.length))));
}

describe('legal register: what this app keeps on the device', async () => {
  const register = await loadStorageRows();
  // No network and no local copy: nothing to compare against. Said out loud, not passed silently.
  if (!register) {
    it.skip('could not reach the legal register (offline): set LEGAL_REGISTER_DIR to check', () => {});
    return;
  }
  const listed = register.rows.filter((row) => row.apps.includes(APP)).flatMap((row) => row.keys.map(shape));
  const { keys, unreadable } = keysWritten();

  it(`reads the register (${register.source})`, () => {
    expect(listed.length).toBeGreaterThan(0);
  });

  it('can read the key of every write', () => {
    // A key built by a function or handed in as an argument: name it with a CONSTANT, or declare
    // the file in HANDED with the keys it writes.
    expect(unreadable).toEqual([]);
    expect(Object.keys(HANDED).filter((file) => !SOURCES.some((s) => s.file === file))).toEqual([]);
    expect(keys.size).toBeGreaterThan(0);
  });

  it('writes no key that the register does not list', () => {
    // New key: add it to the register's device-storage.json (apps: [APP]).
    expect([...keys].filter(([key]) => !(key in EXEMPT) && !isListed(key, listed))).toEqual([]);
  });
});
