/**
 * The slots a player keeps snapshots in: they are the signed-in player's snapshots of an Orbiter,
 * shown by every voice that plays it, read from the platform when first asked for and written there
 * in the order they were saved, each for the person who saved it.
 */
import { describe, expect, it, vi } from 'vitest';
import { createSnapshotShelves, type SnapshotStorage } from '../../src/input/snapshotSlots';
import { SNAPSHOT_SLOT_COUNT, type PlaySnapshot } from '../../src/input/playSnapshot';
import type { SaveOutcome, SnapshotsRead, StoredSnapshot } from '../../src/api/playSnapshotService';
import { configurationEpoch, resetConfigurationMirror } from '../../src/config/configurationMirror';

const A = '0123456789abcdef01230aaa';
const B = '0123456789abcdef01230bbb';
const at = (x: number): PlaySnapshot => ({ version: 1, dims: { 'EW::I': { x } } });
const NONE = Array(SNAPSHOT_SLOT_COUNT).fill(null);
/** What each slot holds, as the axis value the test saved (null for an empty slot). */
const xs = (slots: { list(): ReadonlyArray<{ snapshot: PlaySnapshot } | null> }) => slots.list().map((kept) => (kept ? kept.snapshot.dims['EW::I'].x : null));
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
const found = (snapshots: StoredSnapshot[]): SnapshotsRead => ({ authoritative: true, snapshots });
const UNREACHED: SnapshotsRead = { authoritative: false, snapshots: null };

/** A platform whose answers the test lets through by hand. */
function platform() {
  const reads: Array<{ orbiterId: string; answer: (read: SnapshotsRead) => Promise<void> }> = [];
  const saves: Array<{ args: [string, number, PlaySnapshot, number, (string | null)?]; land: (outcome?: SaveOutcome) => Promise<void> }> = [];
  const storage: SnapshotStorage = {
    read: vi.fn((orbiterId: string) => new Promise<SnapshotsRead>((resolve) => {
      reads.push({ orbiterId, answer: async (read) => { resolve(read); await settle(); } });
    })),
    save: vi.fn((orbiterId: string, slot: number, snapshot: PlaySnapshot, epoch: number, name?: string | null) => new Promise<SaveOutcome>((resolve) => {
      saves.push({ args: [orbiterId, slot, snapshot, epoch, name], land: async (outcome = 'saved') => { resolve(outcome); await settle(); } });
    })),
  };
  return { storage, reads, saves, shelves: createSnapshotShelves(storage) };
}

describe('snapshot slots', () => {
  it('are read when the player first asks for them, and fill with what they saved of the Orbiter', async () => {
    const { shelves, reads, storage } = platform();
    const slots = shelves.open();
    const changed = vi.fn();
    slots.subscribe(changed);
    slots.follow(A);
    expect(storage.read).not.toHaveBeenCalled();
    slots.load();
    await reads[0].answer(found([{ slot: 1, snapshot: at(10), name: null }, { slot: 9, snapshot: at(99), name: null }]));
    expect(xs(slots).slice(0, 4)).toEqual([null, 10, null, null]);
    slots.load();
    expect(storage.read).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalled();
  });

  it('are one Orbiter\'s: every voice playing it shows the same ones', async () => {
    const { shelves, reads, storage } = platform();
    const one = shelves.open();
    const two = shelves.open();
    const seen = vi.fn();
    two.subscribe(seen);
    one.follow(A);
    two.follow(A);
    one.load();
    two.load();
    expect(storage.read).toHaveBeenCalledTimes(1);
    await reads[0].answer(found([]));
    one.set(2, at(30));
    expect(xs(two)[2]).toBe(30);
    expect(seen).toHaveBeenCalled();
    two.close();
    seen.mockClear();
    one.set(3, at(40));
    expect(seen).not.toHaveBeenCalled();
  });

  it('write saves to the platform in the order they were made, for the person who made them', async () => {
    const { shelves, saves, storage } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.set(0, at(1));
    slots.set(0, at(2));
    await settle();
    // The second save waits for the first to land: the platform can never end on the older one.
    expect(saves.map((s) => s.args)).toEqual([[A, 0, at(1), configurationEpoch(), undefined]]);
    await saves[0].land();
    expect(saves.map((s) => s.args[2])).toEqual([at(1), at(2)]);
    expect(storage.save).toHaveBeenCalledTimes(2);
  });

  it('send a save at once, even before a read, and keep it over what the read finds', async () => {
    const { shelves, reads, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.set(0, at(1));
    await settle();
    expect(saves).toHaveLength(1);
    slots.load();
    await reads[0].answer(found([{ slot: 0, snapshot: at(50), name: null }, { slot: 3, snapshot: at(60), name: null }]));
    expect(xs(slots).slice(0, 4)).toEqual([1, null, null, 60]);
  });

  it('send again a save the platform did not take, the next time the slots are asked for', async () => {
    const { shelves, reads, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(found([]));
    slots.set(1, at(2));
    await settle();
    await saves[0].land('unavailable');
    expect(xs(slots)[1]).toBe(2);
    slots.load();
    await settle();
    expect(saves.map((s) => s.args[1])).toEqual([1, 1]);
    await saves[1].land('saved');
    slots.load();
    await settle();
    expect(saves).toHaveLength(2);
  });

  it('ask the platform again after a read it did not answer, and show the copy kept offline meanwhile', async () => {
    const { shelves, reads, storage } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer({ authoritative: false, snapshots: [{ slot: 2, snapshot: at(20), name: null }] });
    expect(xs(slots)[2]).toBe(20);
    slots.load();
    expect(storage.read).toHaveBeenCalledTimes(2);
    await reads[1].answer(UNREACHED);
    expect(xs(slots)[2]).toBe(20);
  });

  it('show the other Orbiter\'s once another has loaded, read at once when the player has asked before', async () => {
    const { shelves, reads } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(found([{ slot: 0, snapshot: at(1), name: null }]));
    slots.follow(B);
    expect(xs(slots)).toEqual(NONE);
    expect(reads[1].orbiterId).toBe(B);
    await reads[1].answer(found([{ slot: 1, snapshot: at(20), name: null }]));
    expect(xs(slots).slice(0, 4)).toEqual([null, 20, null, null]);
  });

  it('are the session\'s own without a stored Orbiter, and start again on every load', () => {
    const { shelves, storage } = platform();
    const slots = shelves.open();
    slots.follow('draft');
    slots.set(0, at(1));
    slots.load();
    expect(xs(slots)[0]).toBe(1);
    expect(xs(shelves.open())).toEqual(NONE);
    slots.follow(null);
    expect(xs(slots)).toEqual(NONE);
    slots.set(0, at(2));
    slots.follow(null);
    expect(xs(slots)).toEqual(NONE);
    expect(storage.read).not.toHaveBeenCalled();
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('never show one player the slots another left on the same Orbiter', async () => {
    const { shelves, reads } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(found([{ slot: 0, snapshot: at(1), name: null }]));
    expect(xs(slots)[0]).toBe(1);
    resetConfigurationMirror();
    expect(xs(slots)).toEqual(NONE);
    await reads[1].answer(found([{ slot: 1, snapshot: at(7), name: null }]));
    expect(xs(slots).slice(0, 4)).toEqual([null, 7, null, null]);
  });

  it('never send one player\'s queued save as the next player\'s', async () => {
    const { shelves, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    const before = configurationEpoch();
    slots.set(0, at(1));
    slots.set(1, at(2));
    await settle();
    resetConfigurationMirror();
    await saves[0].land();
    // The second save still goes out for the person who made it, and the storage refuses it then.
    expect(saves[1].args[3]).toBe(before);
  });

  it('send for whoever signs in what nobody was signed in to save', async () => {
    const { shelves, reads, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(UNREACHED);
    slots.set(2, at(5));
    await settle();
    await saves[0].land('unauthorized');
    resetConfigurationMirror();
    await settle();
    expect(saves[1].args).toEqual([A, 2, at(5), configurationEpoch(), undefined]);
    expect(xs(slots)[2]).toBe(5);
    await reads[1].answer(found([{ slot: 2, snapshot: at(9), name: null }, { slot: 3, snapshot: at(3), name: null }]));
    expect(xs(slots).slice(0, 4)).toEqual([null, null, 5, 3]);
  });

  it('send for whoever signs in a guest\'s save still on its way when they did', async () => {
    const { shelves, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.set(1, at(4));
    await settle();
    resetConfigurationMirror();
    await saves[0].land('unauthorized');
    expect(saves[1].args).toEqual([A, 1, at(4), configurationEpoch(), undefined]);
    expect(xs(slots)[1]).toBe(4);
  });

  it('never ask again what only a sign-in can take, nor what the platform refused for good', async () => {
    const { shelves, reads, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(found([]));
    slots.set(0, at(1));
    slots.set(1, at(2));
    await settle();
    await saves[0].land('unauthorized');
    await saves[1].land('refused');
    slots.load();
    await settle();
    expect(saves).toHaveLength(2);
    // Both stay the session's.
    expect(xs(slots).slice(0, 2)).toEqual([1, 2]);
  });

  it('forget an Orbiter nobody shows any more', async () => {
    const { shelves, reads, storage } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(found([{ slot: 0, snapshot: at(1), name: null }]));
    slots.follow(B);
    slots.follow(A);
    // A new shelf: asked again (the platform service answers from its memo).
    expect(storage.read).toHaveBeenCalledTimes(3);
  });

  it('keep a name with a slot, send it, and keep it when the slot is stored again', async () => {
    const { shelves, reads, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.load();
    await reads[0].answer(found([{ slot: 4, snapshot: at(4), name: 'Drop' }]));
    expect(slots.list()[4]?.name).toBe('Drop');
    // Only a slot that holds one takes a name.
    slots.rename(5, 'Nothing');
    expect(slots.list()[5]).toBeNull();
    slots.rename(4, '  Breakdown  ');
    expect(slots.list()[4]?.name).toBe('Breakdown');
    await settle();
    expect(saves[0].args).toEqual([A, 4, at(4), configurationEpoch(), 'Breakdown']);
    await saves[0].land();
    slots.set(4, at(40));
    await settle();
    // A store says nothing of the name: the platform keeps the one it has, and so does the slot.
    expect(saves[1].args).toEqual([A, 4, at(40), configurationEpoch(), undefined]);
    expect(slots.list()[4]?.name).toBe('Breakdown');
    await saves[1].land();
    slots.rename(4, '   ');
    expect(slots.list()[4]?.name).toBeNull();
    await settle();
    expect(saves[2].args[4]).toBeNull();
  });

  it('resolve a load once the read has settled', async () => {
    const { shelves, reads } = platform();
    const slots = shelves.open();
    slots.follow(A);
    let loaded = false;
    void slots.load().then(() => { loaded = true; });
    await settle();
    expect(loaded).toBe(false);
    await reads[0].answer(found([{ slot: 9, snapshot: at(90), name: null }]));
    expect(loaded).toBe(true);
    expect(xs(slots)[9]).toBe(90);
  });

  it('never carry to the next person a save refused because a sign-in had run out', async () => {
    const { shelves, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.set(1, at(4));
    await settle();
    await saves[0].land('expired');
    resetConfigurationMirror();
    await settle();
    expect(saves).toHaveLength(1);
  });

  it('keep the platform\'s name for a slot stored before any read, and never clear it', async () => {
    const { shelves, reads, saves } = platform();
    const slots = shelves.open();
    slots.follow(A);
    slots.set(0, at(1));
    await settle();
    expect(saves[0].args[4]).toBeUndefined();
    await saves[0].land('unavailable');
    slots.load();
    await reads[0].answer(found([{ slot: 0, snapshot: at(50), name: 'Verse' }]));
    // The snapshot stored here, the name the platform holds.
    expect(xs(slots)[0]).toBe(1);
    expect(slots.list()[0]?.name).toBe('Verse');
    await settle();
    // Sent again without a name: the platform keeps "Verse".
    expect(saves[1].args[4]).toBeUndefined();
  });

  it('hold one glide time, between none and the longest a recall travels', () => {
    const { shelves } = platform();
    const slots = shelves.open();
    const changed = vi.fn();
    slots.subscribe(changed);
    slots.setGlideSec(-1);
    expect(changed).not.toHaveBeenCalled();
    slots.setGlideSec(2.5);
    slots.setGlideSec(2.5);
    expect(shelves.open().glideSec()).toBe(2.5);
    slots.setGlideSec(600);
    expect(slots.glideSec()).toBe(60);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
