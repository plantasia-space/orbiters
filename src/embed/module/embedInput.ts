/**
 * What the module embed takes from outside: the values it opens at (from its URL) and the reader's
 * own audio file. Both are checked here, so nothing unchecked reaches a unit.
 */
import { enumOptions, findParam, isNumberParam, listParams, type ModuleDefinition, type ModuleManifest, type ParamValues } from '../../audio/modules/schema';
import { laneShares } from '../../audio/modules/laneBudget';
import { laneMost } from '../../audio/modules/panel';
import type { NoteSource } from './sources';
import { AiffError, decodeAudio, type DecodeContext } from 'entangled-worlds-orbiters-shared/audio';

/**
 * The module's lane share in front of the source's instrument, as the Studio's dock works it out for
 * a head (`laneShares`): what an echo's Repeats may multiply. Null when the module adds no lanes.
 */
export function moduleLaneShare(definition: ModuleDefinition, instrument: NoteSource['instrument'] | null | undefined): number | null {
  if (!instrument) return null;
  const shares = laneShares([
    { slotId: 'module', moduleId: definition.id },
    { slotId: 'source', moduleId: instrument.moduleId, params: instrument.params },
  ]);
  return shares.module ?? null;
}

/**
 * The values the module opens at: its defaults (it loads as a bypass, as everywhere), with each URL
 * value that names a parameter and fits it. A number is clamped to its range (an int rounded); an
 * enum takes only one of its options. Anything else is dropped, and the default stays. With a
 * `laneShare` (see `moduleLaneShare`), a lanes-out value is held to what fits, as the panel holds it.
 */
export function openingValues(manifest: ModuleManifest, set: Readonly<Record<string, string>>, laneShare: number | null = null): ParamValues {
  const values: ParamValues = Object.fromEntries(listParams(manifest).map(({ param }) => [param.key, param.default]));
  for (const [key, text] of Object.entries(set)) {
    const param = findParam(manifest, key);
    if (!param) continue;
    if (param.type === 'enum') {
      if (enumOptions(manifest, key).some((option) => option.value === text)) values[key] = text;
      continue;
    }
    if (param.type === 'text') {
      values[key] = text.slice(0, param.maxLength);
      continue;
    }
    const number = Number(text);
    if (!Number.isFinite(number)) continue;
    const clamped = Math.min(param.max, Math.max(param.min, number));
    values[key] = param.type === 'int' ? Math.round(clamped) : clamped;
  }
  const most = laneMost(manifest.lanesOut, laneShare);
  const lanesKey = typeof manifest.lanesOut === 'object' ? manifest.lanesOut.param : null;
  const lanesParam = lanesKey ? findParam(manifest, lanesKey) : null;
  if (most !== null && isNumberParam(lanesParam) && Number(values[lanesParam.key]) > most) {
    values[lanesParam.key] = Math.max(lanesParam.min, most);
  }
  return values;
}

/** The largest file the embed decodes: past this, decoding it in a page costs more than a try is worth. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export class AudioFileError extends Error {
  constructor(readonly code: 'not-audio' | 'too-big' | 'undecodable' | 'compressed') {
    super(code);
    this.name = 'AudioFileError';
  }
}

const AUDIO_EXTENSION = /\.(wav|wave|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff|aifc|webm)$/i;

/** The picker's filter. The extensions are named because Firefox's `audio/*` leaves AIFF out. */
export const FILE_ACCEPT = 'audio/*,.wav,.wave,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.aif,.aiff,.aifc,.webm';

/**
 * Decode the reader's file in the page, at the context's rate. The file never leaves the machine:
 * it is read here and handed to the context, nothing else. An AIFF the browser cannot read is
 * decoded by ours; a compressed AIFF-C has no PCM to read and is `'compressed'`.
 */
export async function decodeAudioFile(
  file: Pick<File, 'name' | 'type' | 'size' | 'arrayBuffer'>,
  context: DecodeContext,
): Promise<AudioBuffer> {
  if (!file.type.startsWith('audio/') && !AUDIO_EXTENSION.test(file.name)) throw new AudioFileError('not-audio');
  if (file.size > MAX_FILE_BYTES) throw new AudioFileError('too-big');
  try {
    return await decodeAudio(context, await file.arrayBuffer(), file.name);
  } catch (error) {
    throw new AudioFileError(error instanceof AiffError && error.code === 'compressed' ? 'compressed' : 'undecodable');
  }
}
