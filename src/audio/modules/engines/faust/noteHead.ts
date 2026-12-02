/**
 * A head rack's note chain as one unit: its generator and MIDI effects and its `notes` instrument,
 * composed into one program (`voiceProgram.ts`) and compiled in the browser (`faustCompiler.ts`).
 *
 * Notes travel between them as lanes, three signals a note, and 16 lanes are 48 channels: more than
 * a Web Audio connection carries. So the note chain is never a row of nodes; it is one, and the
 * audio effects after the instrument stay nodes of their own. An instrument with nothing before it
 * keeps its committed artifact and never loads the compiler.
 *
 * A compiled head is kept by shape (the cache key covers the modules, their order and their lane
 * counts), so a knob turn never recompiles. Only the last few shapes are kept: enough to step back
 * and forth through an edit (or undo it) without compiling again, never a session's worth.
 *
 * It is also kept on the device (Cache Storage), by shape and by a stamp of every FAUST source and
 * the compile options: the next load of an Orbiter with that chain takes it from there, with no
 * compile (0.6 s at 8 lanes, 2.5 s at 16 on an M1) and no libfaust download (5.4 MB). A kept program
 * is played only if the program this code would compose now is the one it was built from, so a
 * change to a module, a library or the composer is never met by a stale one. A kept program that
 * fails to build a node is forgotten (`forgetNoteHead`). Without storage (a private window, a full
 * quota) it compiles, as it always did.
 */
import { COMPILE_OPTIONS, compileVoiceArtifact, type VoiceArtifact } from './faustCompiler';
import { assertFaustArtifact } from './faustArtifact';
import { buildVoiceProgram, voiceCacheKey, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { DSP_LIBRARIES, DSP_SOURCES, FAUSTWASM_VERSION } from './generated/dsp-sources.js';

const KEEP = 4;
/** By cache key, the most recently used last. */
const compiled = new Map<string, Promise<VoiceArtifact>>();

/** On the device: its store, and how many shapes it keeps (a program is 20 … 100 kB). */
const STORE = 'orbiters-note-heads-v1';
const STORED = 8;

let sourcesStamp: string | null = null;
/** Every FAUST source and library, the compile options and the compiler's version, hashed (FNV-1a): a change to any is another program. */
function stamp(): string {
  if (sourcesStamp) return sourcesStamp;
  const text = JSON.stringify([DSP_SOURCES, DSP_LIBRARIES, COMPILE_OPTIONS, FAUSTWASM_VERSION]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  sourcesStamp = (hash >>> 0).toString(36);
  return sourcesStamp;
}

const storeOpen = () => (typeof caches === 'undefined' ? null : caches.open(STORE));
/** A same-origin address it is filed under: never fetched, only matched. */
const addressOf = (key: string) => new URL(`/__note-heads/${stamp()}/${encodeURIComponent(key)}`, globalThis.location?.href ?? 'https://localhost/').href;

const voiceNameOf = (key: string) => `psNotes_${key}`;

/** Writes on their way, by key: a forget waits for them, so a late write never brings a forgotten program back. */
const writes = new Map<string, Promise<void>>();

async function storedHead(key: string, slots: readonly VoiceSlot[]): Promise<VoiceArtifact | null> {
  try {
    const store = await storeOpen();
    const hit = store ? await store.match(addressOf(key)) : undefined;
    if (!hit) return null;
    const filed = hit.clone();
    const artifact = assertFaustArtifact(await hit.json() as VoiceArtifact);
    // Built from the program this code composes now, or not played: the composer may have changed.
    if (artifact.cacheKey !== key || artifact.source !== buildVoiceProgram({ voiceName: voiceNameOf(key), slots })) return null;
    // Filed again as it was (no re-serialising), so the shapes in use stay and the ones not opened for a while go first.
    storeHead(key, filed);
    return artifact;
  } catch {
    return null;
  }
}

/** File a program (fire and forget; `writes` keeps it in order with a forget). */
function storeHead(key: string, body: Response): void {
  const write = (writes.get(key) ?? Promise.resolve()).then(async () => {
    try {
      const store = await storeOpen();
      if (!store) return;
      await store.put(addressOf(key), body);
      // The newest eight stay, whatever app version filed them: two versions open at once (an old tab,
      // a new deploy) share the store rather than clearing each other's, and old stamps age out.
      const kept = await store.keys();
      await Promise.all(kept.slice(0, Math.max(0, kept.length - STORED)).map((request) => store.delete(request)));
    } catch {
      // Storage is a convenience: without it the next load compiles.
    }
  });
  writes.set(key, write);
  void write.then(() => { if (writes.get(key) === write) writes.delete(key); });
}

/** A head that did not build a node: not kept, here or on the device, so the next try compiles. */
export async function forgetNoteHead(slots: readonly VoiceSlot[]): Promise<void> {
  const key = voiceCacheKey(slots);
  compiled.delete(key);
  await writes.get(key);
  try {
    await (await storeOpen())?.delete(addressOf(key));
  } catch {
    // Nothing kept, or no storage.
  }
}

/** Whether a pending head is a real compile, and who asks to hear when it turns out to be one. */
interface Hearing { compiling: boolean; waiting: Set<() => void> }
/** By pending head: an ask that joins one hears it too, whenever it joins. */
const hearings = new WeakMap<Promise<VoiceArtifact>, Hearing>();

async function storedOrCompiled(key: string, slots: readonly VoiceSlot[], hearing: Hearing): Promise<VoiceArtifact> {
  const kept = await storedHead(key, slots);
  if (kept) return kept;
  hearing.compiling = true;
  hearing.waiting.forEach((hear) => hear());
  hearing.waiting.clear();
  const artifact = await compileVoiceArtifact({ slots, sources: DSP_SOURCES, voiceName: voiceNameOf(key) });
  storeHead(key, new Response(JSON.stringify(artifact), { headers: { 'content-type': 'application/json' } }));
  return artifact;
}

/**
 * `slots`: the note modules in rack order, then the instrument, each with what it does with notes
 * (the registry's `resolveNotes`). The instrument's slot index in the result is `slots.length - 1`.
 * `onCompile` hears when the program is really compiled here (not taken from memory or the device),
 * so a host can show that it is getting ready.
 */
export function compileNoteHead(slots: readonly VoiceSlot[], onCompile?: () => void): Promise<VoiceArtifact> {
  if (slots[slots.length - 1]?.notes?.kind !== 'instrument') {
    throw new Error('[noteHead] a note head ends with its notes instrument');
  }
  const key = voiceCacheKey(slots);
  let pending = compiled.get(key);
  if (pending) {
    compiled.delete(key);
  } else {
    const hearing: Hearing = { compiling: false, waiting: new Set() };
    pending = storedOrCompiled(key, slots, hearing);
    hearings.set(pending, hearing);
    // A failed compile is not kept: the next edit tries again.
    pending.catch(() => { if (compiled.get(key) === pending) compiled.delete(key); });
    // Done, nobody waits any more (a joiner from now on gets the program at once).
    void pending.then(() => hearings.delete(pending!), () => hearings.delete(pending!));
  }
  const hearing = hearings.get(pending);
  if (hearing && onCompile) {
    if (hearing.compiling) onCompile();
    else hearing.waiting.add(onCompile);
  }
  compiled.set(key, pending);
  while (compiled.size > KEEP) compiled.delete(compiled.keys().next().value!);
  return pending;
}
