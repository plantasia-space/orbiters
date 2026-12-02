import { MODULE_MANIFEST as V1_MANIFEST } from '../v1/manifest';
import { keepOldDefault } from '../../migrate';

/**
 * v1 → v2: the knob went bipolar (−100 … +100) and its default moved to 0, the bypass. A stored
 * Amount keeps its sound (v2's right side is v1's); an absent one becomes v1's default, so a rack
 * that never moved the knob doesn't fall silent.
 */
export const migrate = keepOldDefault(V1_MANIFEST, 'amount');
