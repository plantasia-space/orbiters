import { describe, expect, it } from 'vitest';
import { DOCK_MIN_SIZE } from 'plantasia.space-design/react/module-components';
import { createStudioSession, emptyStudioDoc } from '../../../src/ui/react/studio/session/studioSession';

describe('Studio dock size', () => {
  it('opens at its smallest on every screen', () => {
    const session = createStudioSession({ initialDoc: emptyStudioDoc('Moss'), persist: () => {} });
    expect(session.view.getSnapshot().dockSize).toBe(DOCK_MIN_SIZE);
  });
});
