// What a mapped transport button's stored mapping is, to put it back as it was when it moves.
import { describe, expect, it } from 'vitest';
import { storedTransportMapping } from '../../../src/ui/react/studio/stage/transportMapping';

const rack = {
  bodies: {
    world: {
      dimensions: [{
        id: 'I',
        toggles: [
          { x: { mappings: [{ module: 'w1', parameter: 'bypass' }] }, y: { mappings: [] }, z: { mappings: [] } },
          { x: { mappings: [] }, y: { mappings: [{ module: 'transport', parameter: 'loop', inverse: true }] }, z: { mappings: [] } },
        ],
      }],
    },
  },
};

describe('the stored mapping of a transport button', () => {
  it('reads its line and whether it inverts', () => {
    expect(storedTransportMapping(rack, { body: 'world', dimension: 'I', axis: 'y' }, 'loop')).toEqual({ line: 1, inverse: true });
  });

  it('is null where no toggle of that axis flips it', () => {
    expect(storedTransportMapping(rack, { body: 'world', dimension: 'I', axis: 'x' }, 'loop')).toBeNull();
    expect(storedTransportMapping(rack, { body: 'moon', dimension: 'I', axis: 'y' }, 'loop')).toBeNull();
    expect(storedTransportMapping(null, { body: 'world', dimension: 'I', axis: 'y' }, 'loop')).toBeNull();
  });
});
