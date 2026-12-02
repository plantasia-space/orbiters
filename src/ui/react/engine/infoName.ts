/**
 * @file src/ui/react/engine/infoName.ts
 * @description The name an info view leads with (its first row: the track's, the Orbiter's), or ''
 * while it is missing. One reader for every surface that names what plays.
 */
import { MISSING_VALUE } from '../../../api/dataManager/placeholders';
import type { EngineInfo } from './engineTypes';

export function infoName(info: EngineInfo, mode: 'track' | 'orbiter'): string {
  const value = String((info.getTags(mode)[0] as { value?: unknown } | undefined)?.value ?? '');
  return value === MISSING_VALUE ? '' : value;
}
