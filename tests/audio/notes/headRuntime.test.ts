// @vitest-environment node
/**
 * The runtime contract's number, and what it stands for.
 *
 * A released Orbiter plays programs compiled when it was released, under the worklet layer of
 * whatever build a listener loads later. `HEAD_RUNTIME_VERSION` is what tells the two apart: play
 * mode refuses a program built for another number and builds the head in the page instead.
 * Forgetting to raise it would let an old program run under a layer it was not built for, and play wrong.
 *
 * So the number is kept beside a fingerprint of the worklet layer: every file bundled into the
 * runtime (the note voices, the note modules in front of the instrument, the transport, the `pow`
 * helper), as the build writes it into `generated/_runtime.js`.
 *
 * When this fails, the layer changed. Either an older program still plays under it exactly as it
 * did (store the new fingerprint, keep the number), or it does not (raise the number, then store).
 */
import { describe, it, expect } from 'vitest';
import { FAUST_WORKLET_RUNTIME } from '../../../src/audio/modules/engines/faust/generated/_runtime.js';
import { HEAD_RUNTIME_VERSION } from '../../../src/audio/modules/engines/faust/headRuntime';

describe('the head runtime version', () => {
  it('moves with the worklet layer it stands for', () => {
    const layer = /\/\/ sources-sha256: ([0-9a-f]{64})/.exec(FAUST_WORKLET_RUNTIME)?.[1];
    expect({ version: HEAD_RUNTIME_VERSION, layer }).toEqual({
      version: 3,
      layer: '00fd6492a116503254cbc4a435689d83ee74df9a8350ff4c5f1884727e4a1a60',
    });
  });
});
