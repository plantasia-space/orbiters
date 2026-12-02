// The driven targets a driver test needs: a slot of a fake chain, and any other kind it brings.
import { createDrivenTargets, slotKind, type DrivenKinds, type SlotHost } from '../../../src/audio/modules/drivenTargets';

const nothing = { of: () => undefined };

export function targetsOf(slots: SlotHost, others: Partial<DrivenKinds> = {}) {
  return createDrivenTargets({ slot: slotKind(slots), visual: nothing, mixer: nothing, bodyAxis: nothing, transport: nothing, ...others });
}
