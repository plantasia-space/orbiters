/**
 * @file src/ui/react/regions/SamplerSurface.tsx
 * @description A sample instrument module's own surface (the Sampler's): the instrument list, to pick
 * what it plays while playing. In the Studio the pick goes into the rack it saves; in play into the
 * running voice for the session, and in a room to every peer (refused unless the player holds the
 * Orbiter). Each device loads the instrument itself: until it has, it stays silent there.
 */
import { useMemo } from 'react';

import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { SamplerInstrumentList, sampleAssetOf, useAssetView } from '../studio/sound/SamplerInstrument';
import { useAssetWrite, useGenerator } from './generatorSlot';

export function SamplerSurface({ slotId }: { slotId: string | null }) {
  const target = useGenerator(slotId);
  const slot = target?.slot;
  const sample = useMemo(() => (slot ? sampleAssetOf(MODULE_CATALOG.get(slot.moduleId) ?? undefined, slot.assets) : null), [slot]);
  const view = useAssetView(target?.dimensionId, target?.slot.slotId ?? '', !!sample);
  const write = useAssetWrite(target);
  if (!target || !sample) return null;
  return (
    <div className="orbiters-react-ui__instrument-surface">
      <SamplerInstrumentList
        current={sample.ref}
        view={view}
        dimensionId={target.dimensionId}
        slotId={target.slot.slotId}
        onPick={(ref) => write(sample.key, ref)}
        style={{ maxWidth: 'none', height: '100%' }}
      />
    </div>
  );
}
