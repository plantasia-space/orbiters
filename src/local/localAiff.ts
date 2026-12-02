/**
 * @file src/local/localAiff.ts
 * @description AIFF in the local library: which dropped files this browser cannot play, and the
 * WAV copy that replaces them once the person agrees.
 *
 * Chrome and Firefox cannot decode AIFF (Safari can). AIFF is the same uncompressed PCM as WAV in
 * a different container, so the shared package rewrites it as a WAV with the same samples, and
 * that WAV is what the library keeps, plays and analyses. The person's own file is never touched.
 *
 * Asked once per drop, before anything is imported (the rail's dialog); a browser that plays AIFF
 * itself is never asked. The WAV is made by the background copy job, one file at a time, and
 * lives in this browser's private storage on every platform — the desktop shell too, which
 * otherwise reads the real file, because the real file is the one its Chromium cannot play. Until
 * it lands the card plays the AIFF itself, through the shared package's own decoder.
 */
import { AiffError, aiffToWav, canDecodeAiffNatively, isAiff, readAiffInfo, type DecodeContext } from 'entangled-worlds-orbiters-shared/audio';
import { fileExtension, readRefBytes, type FileRef } from './localFileAccess';

const AIFF_EXTENSIONS = new Set(['aif', 'aiff', 'aifc']);
const AIFF_TYPES = new Set(['audio/aiff', 'audio/x-aiff', 'audio/aifc', 'audio/x-aifc']);

/** Whether this browser needs our WAV copy for AIFF at all (the answer is remembered by the
 *  shared package for the page's life). */
async function browserNeedsCopy(): Promise<boolean> {
  if (typeof OfflineAudioContext === 'undefined') return false;
  try {
    return !(await canDecodeAiffNatively(new OfflineAudioContext(1, 1, 44100) as unknown as DecodeContext));
  } catch {
    return false;
  }
}

/** The cheap test, by name or type: only these are opened to check their first bytes. */
function mightBeAiff(ref: FileRef): boolean {
  return AIFF_EXTENSIONS.has(fileExtension(ref.name)) || AIFF_TYPES.has(String(ref.mimeType || '').toLowerCase());
}

/** How far into a file its format chunk is looked for: past a name or ID3 chunk, short of the audio. */
const HEADER_BYTES = 64 * 1024;

type AiffKind = 'pcm' | 'compressed' | null;

async function aiffKindOf(ref: FileRef): Promise<AiffKind> {
  // A desktop path with no File behind it (the shell's pickers) can only be read whole, over IPC;
  // the name is judged instead, and a compressed one is found when its copy is made.
  if (ref.kind === 'path' && !ref.file) return 'pcm';
  try {
    const blob = await readRefBytes(ref);
    const head = new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer());
    if (!isAiff(head)) return null;
    // Only the header is here, so a file cut short is expected; a compressed one is known already.
    readAiffInfo(head);
    return 'pcm';
  } catch (error) {
    if (error instanceof AiffError) return error.code === 'compressed' ? 'compressed' : 'pcm';
    // Unreadable here is the import's to report, not this question's.
    return null;
  }
}

export interface AiffScan {
  /** AIFF this browser needs a WAV copy of: what the person is asked about. */
  ask: FileRef[];
  /** Compressed AIFF-C: nothing to copy and nothing to ask, only to say it can't be played. */
  compressed: FileRef[];
}

/**
 * The drop's AIFF files (by their bytes) that this browser cannot play. `alreadyPlayable` filters
 * out files the library already holds and can reach, which need nothing.
 */
export async function scanAiffRefs(refs: FileRef[], alreadyPlayable: (ref: FileRef) => boolean): Promise<AiffScan> {
  const candidates = refs.filter((ref) => mightBeAiff(ref) && !alreadyPlayable(ref));
  if (!candidates.length || !(await browserNeedsCopy())) return { ask: [], compressed: [] };
  const kinds = await Promise.all(candidates.map(aiffKindOf));
  return {
    ask: candidates.filter((_, i) => kinds[i] === 'pcm'),
    compressed: candidates.filter((_, i) => kinds[i] === 'compressed'),
  };
}

/**
 * The WAV copy of an AIFF ref, for the vault. Rejects with `AiffError` (code `'compressed'` for
 * AIFF-C with no PCM in it) when there is nothing to rewrite.
 */
export async function aiffWavCopyOf(ref: FileRef): Promise<Blob> {
  const blob = await readRefBytes(ref);
  const wav = aiffToWav(new Uint8Array(await blob.arrayBuffer()));
  return new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
}
