// @vitest-environment jsdom
// (the load side imports Constants.js, which reads `navigator` at import time)
//
// The Orbiter's session as the Studio saves it (the rack record) loads back unchanged through the
// loader's session hydration; an older session (the classic editor's stacks) is not read.
import { describe, it, expect } from 'vitest';
import { applyOrbiterSessionHydration } from '../../src/api/dataManager/assembler';
import { normalizeRack } from '../../src/rack/index';
import type { RackRecord } from '../../src/rack/index';
import { makeRack } from './fixtures';

/** The orbiter record session hydration writes into. */
interface HydratedOrbiter {
  rack?: RackRecord | null;
  stacks?: unknown;
}

describe('rack v2 save → load round-trip', () => {
  it('loads the rack from the session the Studio saved, as the backend stored it', () => {
    const rack = normalizeRack(makeRack())!;
    const stored = JSON.parse(JSON.stringify(rack));
    const orbiter: HydratedOrbiter = {};
    applyOrbiterSessionHydration(orbiter, stored);
    expect(orbiter.rack).toEqual(rack);
    expect(orbiter.stacks).toBeUndefined();
  });

  it('reads no rack, and no stacks, from a session whose rack cannot be read', () => {
    const { schemaVersion: _drop, ...unversioned } = normalizeRack(makeRack())!;
    const orbiter: HydratedOrbiter = {};
    applyOrbiterSessionHydration(orbiter, unversioned);
    expect(orbiter.rack).toBeNull();
    expect(orbiter.stacks).toBeUndefined();
  });

  it('reads nothing from an older session: its stacks are not the format', () => {
    const orbiter: HydratedOrbiter = {};
    applyOrbiterSessionHydration(orbiter, { schemaVersion: 1, stacks: { 'deck-i': { id: 'deck-i', dimensions: {} } }, selection: {} });
    expect(orbiter).toEqual({});
  });
});
