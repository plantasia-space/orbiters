/**
 * The information menu lists only the views with something to show: an Orbiter playing on its own
 * has no audio, so no audio view.
 */
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/i18n/index', () => ({ getT: () => (key: string) => key }));

import { buildInfoTags } from '../../../src/api/dataManager/placeholders';
import { shownInfoModes, type InfoMode } from '../../../src/ui/react/regions/infoPanelStore';

const orbiter = { orbiterId: 'o1', orbiterName: 'Rosa', metadata: { orbiterName: 'Rosa' } };
const world = { worldId: 'w1', metadata: { artName: 'A World' } };
const track = { trackId: 't1', trackName: 'Rain on Tin', metadata: {} };

const shown = (tags: Record<string, unknown[]>) => shownInfoModes((mode: InfoMode) => tags[mode] ?? []);

describe('the information views shown', () => {
  it('leave the audio out for an Orbiter with no audio', () => {
    const modes = shown(buildInfoTags(null, orbiter, world));
    expect(modes).toContain('monitor');
    expect(modes).toContain('orbiter');
    expect(modes).not.toContain('track');
  });

  it('list the audio once one plays', () => {
    expect(shown(buildInfoTags(track, orbiter, world))).toContain('track');
  });

  it('keep the monitor when nothing else has rows', () => {
    expect(shownInfoModes(() => [])).toEqual(['monitor']);
  });
});
