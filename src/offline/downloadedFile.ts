/**
 * A downloaded file's bytes, read straight out of the download bucket.
 *
 * For what the page fetches itself and never changes under its name: a released Orbiter's compiled
 * module files and its Sampler samples. Their keys name the exact bytes (`offlineKeys.ts`), so a
 * stored copy is always the right answer, online or not — the loaders ask here first and only go to
 * the network when nothing was downloaded.
 *
 * Not through the service worker on purpose. A sample arrives by a signed URL that is different
 * every time, so there is no URL for a worker to answer; and the worker only falls back to stored
 * copies once a page has told it its bindings, which a cold offline boot cannot promise at the
 * moment a voice asks for its instrument.
 */
import { toCacheRequestUrl } from './offlineKeys';
import { openAudioBucket } from '../audio/playback/audioCacheStore';

/**
 * The stored response for one logical key, or null when it is not here (or the store will not open:
 * the caller's network path is the answer then, not an error).
 *
 * Opened through the store's own gate every time, never held: it waits for the store to know whose
 * bytes these are, it is closed while the store's ledger is stalled, and a handle kept across a
 * clear — in this page or another — would go on answering from a bucket that no longer exists.
 */
export async function readDownloadedFile(identityKey: string | null): Promise<Response | null> {
  const requestUrl = toCacheRequestUrl(identityKey);
  if (!requestUrl || typeof caches === 'undefined') return null;
  try {
    const bucket = await openAudioBucket();
    return (bucket && (await bucket.match(requestUrl))) || null;
  } catch {
    return null;
  }
}
