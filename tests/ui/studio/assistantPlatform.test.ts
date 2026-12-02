/**
 * Orchidea's platform set in the Studio: its tools beside the Studio's in one catalog, and one undo
 * per request across a Studio edit and a platform write (a star): both back, or neither.
 */
import { describe, expect, it, vi } from 'vitest';
import { buildToolList, type PlatformHost } from 'plantasia.space-orchidea/assistant';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { studioAssistantRegistry } from '../../../src/ui/react/studio/assistant/assistantCapabilities';
import { createStudioPlatform, platformLink } from '../../../src/ui/react/studio/assistant/studioPlatform';
import { startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

const ID = 'a'.repeat(24);
const orchidea = { source: 'orchidea' } as const;

const session = () =>
  createStudioSession({ initialDoc: { ...docWithBodies('Before'), rack: withBodies(startingRack()) }, persist: vi.fn() });

/** The stars routes, in memory. */
function stars() {
  const starred = new Set<string>();
  const request: PlatformHost['request'] = async (path) => {
    if (path.startsWith('/v1/me/stars')) return { ok: true, status: 200, data: { stars: [...starred].map((targetId) => ({ targetType: 'track', targetId })) } };
    if (path === '/v1/stars/toggle') {
      if (starred.has(ID)) starred.delete(ID);
      else starred.add(ID);
      return { ok: true, status: 200, data: { starred: starred.has(ID) } };
    }
    return { ok: false, status: 404, data: {} };
  };
  return { starred, request };
}

function setup() {
  const s = session();
  const site = stars();
  const platform = createStudioPlatform({ request: site.request });
  const history = platform.history(s.assistantHistory);
  const request = async (requestId: string) => {
    history.begin({ requestId });
    await s.capabilities.invoke('orbiter.rename', { name: 'After' }, orchidea);
    await platform.registry.invoke('star.set', { type: 'track', id: ID, starred: true }, orchidea);
    history.end({ requestId, status: 'done' });
  };
  return { s, site, platform, history, request };
}

describe('the platform set in the Studio', () => {
  it('sits in the catalog beside the Studio tools, help pages once (the shared ones)', () => {
    const s = session();
    const list = buildToolList([studioAssistantRegistry(s.capabilities), createStudioPlatform().registry]);
    expect(list.skipped).toEqual([]);
    const names = list.tools.map((tool) => tool.name);
    for (const name of ['docs_read', 'plans_catalog', 'site_search', 'library_list', 'star_set', 'collection_create']) expect(names).toContain(name);
    expect(names.filter((name) => name === 'docs_read')).toHaveLength(1);
    for (const tool of list.tools) expect(tool.label, tool.name).toBeTruthy();
  });

  it('undoes a request’s Orbiter edit and its star together', async () => {
    const { s, site, history, request } = setup();
    await request('r1');
    expect(s.getDoc().name).toBe('After');
    expect(site.starred.has(ID)).toBe(true);
    await history.undoGroup!('r1');
    expect(s.getDoc().name).toBe('Before');
    expect(site.starred.has(ID)).toBe(false);
  });

  it('refuses the whole undo while a later edit is in the way, and the star stays', async () => {
    const { s, site, history, request } = setup();
    await request('r1');
    s.capabilities.invokeSync('orbiter.rename', { name: 'Mine' }, { source: 'ui' });
    await expect(history.undoGroup!('r1')).rejects.toMatchObject({ code: 'NOT_NEWEST' });
    expect(s.getDoc().name).toBe('Mine');
    expect(site.starred.has(ID)).toBe(true);
  });

  it('a request that only starred is undone by its reverse alone', async () => {
    const { site, platform, history } = setup();
    history.begin({ requestId: 'r1' });
    await platform.registry.invoke('star.set', { type: 'track', id: ID, starred: true }, orchidea);
    history.end({ requestId: 'r1', status: 'done' });
    await history.undoGroup!('r1');
    expect(site.starred.has(ID)).toBe(false);
  });

  it('links an item to its page on the site, a collection too; no link without the site', () => {
    vi.stubEnv('VITE_ROOT_BASE', 'https://plantasia.space');
    expect(platformLink('track', ID)).toMatch(new RegExp(`^https://plantasia.space/[a-z]{2}/audio/${ID}$`));
    expect(platformLink('world', ID)).toMatch(new RegExp(`/entangled-world/${ID}$`));
    expect(platformLink('collection', ID)).toMatch(new RegExp(`/collection/${ID}$`));
    expect(platformLink('person', ID)).toBeUndefined();
    vi.stubEnv('VITE_ROOT_BASE', '');
    expect(platformLink('track', ID)).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it('never archives the Orbiter open in the Studio', async () => {
    const platform = createStudioPlatform({ request: stars().request, isOpen: (kind, id) => kind === 'orbiter' && id === ID });
    await expect(platform.registry.invoke('entity.archive', { type: 'orbiter', id: ID.toUpperCase() }, orchidea)).rejects.toMatchObject({ code: 'PRECHECK_FAILED', reason: 'OPEN_HERE' });
  });

  it('a request with nothing left on either side keeps its refusal', async () => {
    const { history, request } = setup();
    await request('r1');
    await history.undoGroup!('r1');
    await expect(history.undoGroup!('r1')).rejects.toMatchObject({ code: 'NOTHING_TO_UNDO' });
  });
});
