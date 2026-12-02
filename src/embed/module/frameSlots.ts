import type { ChainSlot } from '../../modules/chain';
import { checkChain } from '../../modules/chain';
import type { ModuleDefinition } from '../../audio/modules/schema';
import { moduleLaneShare, openingValues } from './embedInput';
import { noteSource, type SourceId } from './sources';

/** Legacy one-module auditions have a fixed source instrument, not an imported explicit chain. */
export function implicitFrameSlots(slots: readonly ChainSlot[], definition: ModuleDefinition, source: SourceId): ChainSlot[] {
  if (slots.length !== 1) throw new Error('An implicit audition requires one note module');
  const sound = noteSource(definition, source);
  if (!sound) throw new Error('Unsupported note source');
  const params = openingValues(definition.manifest,
    Object.fromEntries(Object.entries(slots[0].params ?? {}).map(([key, value]) => [key, String(value)])),
    moduleLaneShare(definition, sound.instrument));
  const fitted = [{ ...slots[0], params }, { slotId: 'source', ...sound.instrument }];
  checkChain(fitted);
  return fitted;
}
