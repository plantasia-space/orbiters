/**
 * The files a released Orbiter plays from beyond its release record, and where each one lives.
 *
 * Its notes chains play compiled files the server stored at release (`release.metadata.programs`),
 * and its Samplers play the samples their instruments are made of (`release.metadata.samples`). The
 * addresses are kept here, once, for both sides that need them: the players that fetch them and the
 * download that stores them. Light on purpose: the download reaches this without the audio engine.
 */
import { readReleasedPrograms } from 'entangled-worlds-orbiters-shared/faust';
import { HEAD_RUNTIME_VERSION } from '../audio/modules/engines/faust/headRuntime';
import { pinnedSampleHashes } from '../audio/samples/samplePins';
import { resolveApiBase } from '../api/httpClient';
import { getHerbariumBase } from '../utils/cdnAssets';

function apiBase(): string | null {
  const base = resolveApiBase();
  return typeof base === 'string' && base.trim() ? base.trim().replace(/\/+$/, '') : null;
}

/**
 * A compiled file's address: public and unchanging. Read straight from herbarium, where the server
 * stores it (`orbiter-programs/<sources>/<key>.json` in the public bucket), so no program passes
 * through the API. The API's own route answers when no herbarium base is configured. Null with neither.
 */
export function programFileUrl(sources: string, key: string): string | null {
  const path = `orbiter-programs/${encodeURIComponent(sources)}/${encodeURIComponent(key)}`;
  const herbarium = getHerbariumBase();
  if (herbarium) return `${herbarium}/${path}.json`;
  const base = apiBase();
  return base ? `${base}/${path}` : null;
}

/** Where a page asks for a release's compiled files to be built again for its runtime. Null with no API configured. */
export function programsRefreshUrl(orbiterId: string, version: number): string | null {
  const base = apiBase();
  return base ? `${base}/orbiters/${encodeURIComponent(orbiterId)}/releases/${encodeURIComponent(String(version))}/programs/refresh` : null;
}

/** Where a sample's signed URL is asked for (as JSON). Null with no API configured. */
export function sampleFileUrl(hash: string): string | null {
  const base = apiBase();
  return base ? `${base}/samples/files/${encodeURIComponent(hash)}` : null;
}

/** A built-in library's manifest (its live version). Null with no API configured. */
export function sampleLibraryUrl(library: string): string | null {
  const base = apiBase();
  return base ? `${base}/samples/libraries/builtin/${encodeURIComponent(library)}` : null;
}

/** Where a generator model file's signed URL is asked for (as JSON). Null with no API configured. */
export function modelFileUrl(hash: string): string | null {
  const base = apiBase();
  return base ? `${base}/models/files/${encodeURIComponent(hash)}` : null;
}

/** The Latent Generator's own store of the model files (and the runtime) it has run, by name on this origin. */
export const PLAYED_MODELS_STORE = 'orbiters-models-v1';
export const playedModelKey = (name: string) => new URL(`/__models/${name}`, globalThis.location?.href ?? 'http://localhost/').href;

/** The Sampler's own store of samples it has played, by hash on this origin. */
export const PLAYED_SAMPLES_STORE = 'orbiters-samples-v1';
export const playedSampleKey = (hash: string) => new URL(`/__samples/${hash}`, globalThis.location?.href ?? 'http://localhost/').href;

/**
 * Every program a release names that this app can play (built for its runtime), as `{ sources, key }`,
 * each once.
 */
export function releaseProgramFiles(value: unknown): Array<{ sources: string; key: string }> {
  const programs = readReleasedPrograms(value);
  if (!programs || programs.runtime !== HEAD_RUNTIME_VERSION) return [];
  const keys = new Set<string>();
  for (const head of Object.values(programs.heads)) {
    keys.add(head.instrument);
    if (head.notes) keys.add(head.notes);
  }
  return [...keys].map((key) => ({ sources: programs.sources, key }));
}

/** One sample a release plays: its hash, and about what its file weighs (for the size check). */
export interface ReleaseSample { hash: string; estimatedBytes: number }

/**
 * Every sample a release's pinned instruments play, each once, with an estimate of its file: the
 * sound as 16-bit PCM (the zone's frames and the instrument's channels give it exactly) and a little
 * for the container. A FLAC of these is usually about half that, so the estimate leans high — enough
 * that the check before a download does not wave through a collection that then fills up partway,
 * without charging three times over. The cap during the download is still the hard limit.
 */
export function releaseSamples(samples: unknown): ReleaseSample[] {
  const bound = new Map<string, number>();
  for (const pin of Object.values(samples && typeof samples === 'object' ? samples as Record<string, unknown> : {})) {
    const instrument = (pin as { instrument?: { channels?: number; zones?: Array<{ sample?: string; frames?: number }> } } | null)?.instrument;
    const channels = Number(instrument?.channels) || 2;
    for (const zone of instrument?.zones ?? []) {
      if (typeof zone?.sample !== 'string' || !zone.sample) continue;
      const bytes = Math.max(0, Number(zone.frames) || 0) * channels * 2 + 8 * 1024;
      bound.set(zone.sample, Math.max(bound.get(zone.sample) ?? 0, bytes));
    }
  }
  // Only what the pins validate as pins: the same reading the player makes.
  const valid = new Set(pinnedSampleHashes(samples));
  return [...bound].filter(([hash]) => valid.has(hash)).map(([hash, estimatedBytes]) => ({ hash, estimatedBytes }));
}
