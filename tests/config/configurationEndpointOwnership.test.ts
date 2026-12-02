/**
 * A registry can only ever list what registered. It cannot notice a fifth module quietly fetching a
 * configuration endpoint on its own — and one that does is a read the mirror never sees, which
 * means a value that vanishes offline and nothing on disk that would have kept it.
 *
 * So the rule is enforced statically instead of remembered. Exactly one module may name each
 * per-user configuration endpoint; everything else goes through it.
 *
 * If this fails because a new module legitimately owns a new endpoint, add it to `OWNERS` — with a
 * read that answers in outcome terms and mirrors what it finds. If it fails because a read was
 * added somewhere convenient, move the read instead.
 *
 * What counts as "naming" it is the path inside a single- or double-quoted string, which is how a
 * request path is written. Backticks are left out on purpose: prose all over this codebase refers
 * to these endpoints in `code spans`, and a rule that fired on those would train people to route
 * around it.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = new URL('../../src/', import.meta.url).pathname;

/** endpoint path → the one module allowed to name it. */
const OWNERS: Record<string, string[]> = {
  '/me/users/configurations/midi-learn': ['api/midiLearnService.ts'],
  '/me/users/configurations/track-settings': ['api/trackUserSettingsService.ts'],
  '/me/users/configurations/collection-arrangement': ['api/collectionArrangementService.ts'],
  '/me/users/configurations/play-snapshots': ['api/playSnapshotService.ts'],
  // The account settings endpoint is not mirrored yet — its three consumers resolve synchronously
  // at boot with precedence rules of their own, which an async read cannot stand in for. It is
  // listed all the same, so a fourth caller has to be a deliberate addition here rather than an
  // ordinary-looking import.
  '/me/users/settings': ['api/settingsApi.ts'],
};

function everySourceFile(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      everySourceFile(path, found);
    } else if (/\.(js|jsx|ts|tsx)$/.test(name)) {
      found.push(path);
    }
  }
  return found;
}

describe('who may talk to a per-user configuration endpoint', () => {
  it.each(Object.entries(OWNERS))('%s is named only by its owner', (endpoint, owners) => {
    const named = new RegExp(`['"]${endpoint.replace(/[/-]/g, '\\$&')}`);
    const offenders = everySourceFile(SRC)
      .filter((path) => named.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path).split('\\').join('/'))
      .filter((path) => !owners.includes(path));

    expect(offenders).toEqual([]);
  });
});
