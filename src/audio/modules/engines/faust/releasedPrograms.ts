/**
 * A released Orbiter's finished head programs, as play mode takes them.
 *
 * At release the server composes, compiles and shrinks each head's programs (`headExport.ts`) and
 * files them by shape; the release keeps their keys (`release.metadata.programs`). Play mode asks
 * for a head's programs by those keys and plays them: no compiler in the page, no first-build wait.
 *
 * A program is played only when all of this holds, and otherwise the head is built as it always was
 * (compiled in the page where there is a compiler):
 * - the release names programs for exactly the shape this code composes now (the keys match);
 * - they were built for the runtime this app runs (`HEAD_RUNTIME_VERSION`);
 * - both arrive and are well formed.
 *
 * A released Orbiter keeps its sound: its programs are the ones it was released with, whatever a
 * module's source has become since. Two things replace them: a new release, and a raised
 * `HEAD_RUNTIME_VERSION`. Programs built for an older runtime cannot play here: the page compiles
 * the heads itself, and asks the platform once to build them again (`askForNewerPrograms`) from
 * the shapes the release kept and this build's recipes. The next listener plays those: the release's
 * modules as they are in this build, as the page compiled them. Each set of programs has keys of its
 * own, so a downloaded copy is never mistaken for another.
 *
 * A program a download stored is read from the device first: its key names the exact bytes, so the
 * stored copy is the right one with or without a connection, and a downloaded collection plays its
 * Orbiters offline.
 */
import { assertFaustArtifact, chainArtifacts, type FaustArtifact } from './faustArtifact';
import { buildHeadPrograms, readReleasedPrograms, type ReleasedHead, type ReleasedPrograms, type VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { HEAD_RUNTIME_VERSION } from './headRuntime';
import { readDownloadedFile } from '../../../../offline/downloadedFile';
import { programKey } from '../../../../offline/offlineKeys';
import { programFileUrl, programsRefreshUrl } from '../../../../offline/orbiterReleaseFiles';
import { SOURCES_FINGERPRINT } from './generated/sources-fingerprint.js';

export { readReleasedPrograms, type ReleasedHead, type ReleasedPrograms };

/** Where a program is filed; null when there is nowhere to ask. */
export type ProgramAddress = (sources: string, key: string) => string | null;

/** The platform's address for a program: public and unchanging, so it caches for good. */
export const programAddress: ProgramAddress = programFileUrl;

/** A program as a response holds it, or a throw a person can read. */
async function readProgram(response: Response, from: string): Promise<FaustArtifact> {
  if (!response.ok) throw new Error(`[releasedPrograms] ${from}: ${response.status}`);
  return assertFaustArtifact(await response.json() as FaustArtifact);
}

/** Programs on their way or in hand, by address: an instrument's is fetched once for every head that plays it. */
const fetched = new Map<string, Promise<FaustArtifact>>();

function program(sources: string, key: string, address: ProgramAddress, load: typeof fetch): Promise<FaustArtifact> {
  const url = address(sources, key);
  // Kept by its address, or by what it is when there is no address to ask (a downloaded copy can
  // still answer then).
  const id = url ?? `${sources}:${key}`;
  let pending = fetched.get(id);
  if (!pending) {
    pending = (async () => {
      // A downloaded copy first: it needs no address. One that will not read (cut short, or not a
      // program at all) is not an answer: the network's copy is, so a broken stored file never
      // shadows a good one.
      const stored = await readDownloadedFile(programKey({ sources, key }));
      if (stored) {
        try {
          return await readProgram(stored, url ?? id);
        } catch (error) {
          console.warn('[releasedPrograms] a downloaded program would not read; asking for it again', error);
        }
      }
      if (!url) throw new Error('[releasedPrograms] no API configured');
      return readProgram(await load(url), url);
    })();
    fetched.set(id, pending);
    // A failed download is not kept: the next head that asks tries again.
    pending.catch(() => { if (fetched.get(id) === pending) fetched.delete(id); });
  }
  return pending;
}

/**
 * The head `shape` composes, from the release's finished programs, or null when it has none that
 * fit (the caller then builds the head as it does without a release). Never throws.
 *
 * `shape`: the note modules in rack order, then the instrument (`noteHeads.ts`).
 */
export async function releasedHead(
  programs: ReleasedPrograms | null | undefined,
  shape: readonly VoiceSlot[],
  { address, load = fetch }: { address: ProgramAddress; load?: typeof fetch },
): Promise<FaustArtifact | null> {
  if (!programs || programs.runtime !== HEAD_RUNTIME_VERSION) return null;
  try {
    const composed = buildHeadPrograms(shape);
    const wanted = { notes: composed.notes?.key ?? null, instrument: composed.instrument.key };
    // By shape, not by dimension: the keys say what the programs are.
    const head = Object.values(programs.heads).find((candidate) => candidate.notes === wanted.notes && candidate.instrument === wanted.instrument);
    if (!head) return null;
    const instrument = await program(programs.sources, head.instrument, address, load);
    if (!head.notes) return instrument;
    return chainArtifacts(await program(programs.sources, head.notes, address, load), instrument);
  } catch (error) {
    console.warn('[releasedPrograms] the release\'s programs could not be played; building the head here', error);
    return null;
  }
}


/** The releases this page has asked to be built again, by `<orbiter>:<version>`: once each. */
const askedForNewer = new Set<string>();

/**
 * When a release's programs were built for an older runtime than this app runs, ask the platform,
 * once per page, to build them again for this one: this page compiles the heads itself, the next
 * listener gets them finished. The platform reads what to build from the release's own record; the
 * page names only its recipes file. True when it asked. Never throws, and nothing waits on it.
 */
export function askForNewerPrograms(
  release: { orbiterId?: unknown; version?: unknown; programs?: unknown } | null | undefined,
  { address = programsRefreshUrl, post = fetch }: { address?: typeof programsRefreshUrl; post?: typeof fetch } = {},
): boolean {
  const programs = readReleasedPrograms(release?.programs);
  const orbiterId = typeof release?.orbiterId === 'string' ? release.orbiterId : null;
  const version = Number(release?.version);
  if (!programs || programs.runtime >= HEAD_RUNTIME_VERSION || !orbiterId || !Number.isInteger(version) || version < 1) return false;
  const id = `${orbiterId}:${version}`;
  const url = address(orbiterId, version);
  if (!url || askedForNewer.has(id)) return false;
  askedForNewer.add(id);
  try {
    post(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fingerprint: SOURCES_FINGERPRINT }), keepalive: true,
    }).catch((error) => console.warn('[releasedPrograms] could not ask for newer programs', error));
  } catch (error) {
    console.warn('[releasedPrograms] could not ask for newer programs', error);
  }
  return true;
}
