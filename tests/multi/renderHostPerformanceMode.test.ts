// @vitest-environment jsdom
/**
 * The realm follows the app's performance preference — by not existing.
 *
 * A single orbiter owns its renderer and its loop, so it applies the mode itself. A voice in a
 * collection or a room owns neither: one renderer and one rAF loop serve every voice, so only the
 * realm can switch them without one voice deciding for its siblings. With the mode on there is no
 * compositor at all — not a compositor drawing more cheaply, and not an idle one — which is why this
 * seam builds one host or the other rather than passing a flag down.
 *
 * A room was where the old cost was largest, so it is where this matters most.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const createSharedViewportCompositor = vi.fn();
vi.mock('entangled-worlds-orbiters-shared/render', () => ({
  createViewportCompositor: (opts: Loose) => createSharedViewportCompositor(opts),
}));

let createViewportCompositor: Loose;
let performanceMode: Loose;

beforeEach(async () => {
  vi.resetModules();
  createSharedViewportCompositor.mockReset();
  window.localStorage.clear();
  // Toggling writes the preference back onto the url, so a test that toggles would otherwise leave
  // `performance=1` in the address bar for the next one to boot from.
  window.history.replaceState({}, '', '/orbiter');
  ({ createViewportCompositor } = await import('../../src/multi/renderHost'));
  performanceMode = await import('../../src/config/performanceMode');
  performanceMode.__resetPerformanceModeForTests();
});

/** A fresh fake for every build, so a rebuild can be told apart from the first one. */
function fakeCompositors() {
  const built: Loose[] = [];
  createSharedViewportCompositor.mockImplementation((opts: Loose = {}) => {
    const compositor = {
      renderer: { id: `renderer-${built.length}` },
      canvas: { id: `canvas-${built.length}` },
      // Delegates, exactly as the real one does when it is given a `cellSource` — the realm always
      // gives it one now, so the compositor never builds or removes cell DOM.
      createCell: vi.fn((index, total) => opts.cellSource?.acquireCell(index, total) ?? null),
      addVoice: vi.fn(),
      removeVoice: vi.fn(),
      renderOnce: vi.fn(),
      setPerformanceMode: vi.fn(),
      dispose: vi.fn(),
    };
    built.push(compositor);
    return compositor;
  });
  return built;
}

const cellSource = { acquireCell: vi.fn(() => document.createElement('div')) };

/** The realm's switch is asynchronous now — it awaits its voices before touching the renderer. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('booting a realm', () => {
  it('builds NO compositor when the preference is already on', () => {
    fakeCompositors();
    performanceMode.setPerformanceModeEnabled(true);

    const host = createViewportCompositor({ cellSource });

    expect(createSharedViewportCompositor).not.toHaveBeenCalled();
    expect(host.renderer).toBeNull();
    expect(host.canvas).toBeNull();
  });

  it("resolves this device's remembered preference before the realm is built", () => {
    // A realm is created BEFORE any voice exists, and voices are what normally resolve the
    // preference. A device that simply remembers the mode from last time never announces it, so
    // without resolving here the realm would build a compositor and run a loop for voices that are
    // all about to give up their 3D — the cost absent in exactly the case it was asked for.
    window.localStorage.setItem('performanceMode', '1');
    fakeCompositors();

    const host = createViewportCompositor({ cellSource });

    expect(createSharedViewportCompositor).not.toHaveBeenCalled();
    expect(host.renderer).toBeNull();
  });

  it('builds a real compositor when the preference is off', () => {
    const built = fakeCompositors();

    const host = createViewportCompositor({ cellSource });

    expect(built).toHaveLength(1);
    expect(host.renderer).toBe(built[0].renderer);
    // Off has to mean untouched: the same compositor draws the Entangled Worlds feed embeds, which
    // never mention the mode.
    expect(createSharedViewportCompositor.mock.calls[0][0].performanceMode).toBe(false);
  });

  it('still hands out cells with no compositor, because the 2D interface is what is left', () => {
    fakeCompositors();
    performanceMode.setPerformanceModeEnabled(true);
    const host = createViewportCompositor({ cellSource });

    host.createCell(0, 2);

    expect(cellSource.acquireCell).toHaveBeenCalledWith(0, 2);
  });
});

describe('toggling a live realm', () => {
  it('keeps the voices CELLS across a switch, in both directions', async () => {
    // The cells carry the voices' whole 2D interface — the thing this mode exists to leave standing.
    // They belong to the realm, so the host being replaced must not take them with it. When the host
    // owned them, toggling the boot that supplies no cells of its own blanked the entire realm.
    fakeCompositors();
    const host = createViewportCompositor();
    const cell = host.createCell(0, 2);
    expect(cell.isConnected).toBe(true);

    performanceMode.setPerformanceModeEnabled(true);
    await flush();
    expect(cell.isConnected).toBe(true);

    performanceMode.setPerformanceModeEnabled(false);
    await flush();
    expect(cell.isConnected).toBe(true);

    // Torn down with the REALM, though — nothing is left behind on the page.
    host.dispose();
    expect(cell.isConnected).toBe(false);
  });

  it('an off-then-on burst leaves the realm with a renderer, not without one', async () => {
    // Going off AWAITS the voices, and a switch back on completes inside that gap. Unguarded, the
    // resumed first swap disposes the compositor the second one just built — the preference then
    // says the 3D is on while the realm has no renderer and no loop at all.
    const built = fakeCompositors();
    let release: Loose;
    const sceneProfile = { apply: vi.fn(() => new Promise((r) => { release = r; })) };
    const controller = { setSceneProfile: vi.fn() };
    const host = createViewportCompositor({ cellSource });
    host.addVoice({ voiceId: 'v1', cell: document.createElement('div'), controller, sceneProfile });

    performanceMode.setPerformanceModeEnabled(true);   // starts, then parks on the voice
    performanceMode.setPerformanceModeEnabled(false);  // overtakes it and builds a new compositor
    await flush();
    release();                                          // the superseded swap resumes
    await flush();

    expect(host.renderer).toBe(built[built.length - 1].renderer);
    expect(built[built.length - 1].dispose).not.toHaveBeenCalled();
  });

  it('takes back a cell it built when the voice leaves', async () => {
    // The compositor never removes a cell it did not build, so a realm that lays out its own cells
    // has to reclaim them — otherwise a room that adds and removes voices accumulates empty tiles.
    fakeCompositors();
    const host = createViewportCompositor();
    const cell = host.createCell(0, 2);
    host.addVoice({ voiceId: 'v1', cell, controller: { setSceneProfile: vi.fn() } });
    expect(cell.isConnected).toBe(true);

    host.removeVoice('v1');

    expect(cell.isConnected).toBe(false);
  });

  it("never takes back a cell it was LENT", async () => {
    // A collection's stages are React's; the layout re-fills the slot itself.
    fakeCompositors();
    const lent = document.createElement('div');
    document.body.appendChild(lent);
    const host = createViewportCompositor({ cellSource: { acquireCell: () => lent } });
    host.addVoice({ voiceId: 'v1', cell: lent, controller: { setSceneProfile: vi.fn() } });

    host.removeVoice('v1');

    expect(lent.isConnected).toBe(true);
  });

  it('disposes the compositor when the mode goes on', async () => {
    const built = fakeCompositors();
    createViewportCompositor({ cellSource });

    performanceMode.setPerformanceModeEnabled(true);
    await flush();

    expect(built[0].dispose).toHaveBeenCalledTimes(1);
  });

  it('waits for the voices to SHED their contents before destroying the renderer', async () => {
    // Each voice releases its planet, moons and sky through the renderer, so the renderer has to
    // still be alive while it happens. A subscription cannot promise to finish first; awaiting can.
    const built = fakeCompositors();
    const order: Loose[] = [];
    const host = createViewportCompositor({ cellSource });
    built[0].dispose.mockImplementation(() => order.push('compositor:disposed'));
    const controller = {
      setSceneProfile: vi.fn((profile) => order.push(`voice:${profile}`)),
    };
    const sceneProfile = {
      apply: vi.fn(async () => {
        // Contents shedding is asynchronous — that is the whole hazard.
        await new Promise((r) => setTimeout(r, 5));
        order.push('voice:shed');
      }),
    };
    host.addVoice({ voiceId: 'v1', cell: document.createElement('div'), controller, sceneProfile });

    performanceMode.setPerformanceModeEnabled(true);
    await flush();

    expect(sceneProfile.apply).toHaveBeenCalledWith(true);
    expect(order).toEqual(['voice:shed', 'voice:off', 'compositor:disposed']);
  });

  it('builds a NEW compositor when the mode goes off, and hands it to the voices', async () => {
    const built = fakeCompositors();
    const host = createViewportCompositor({ cellSource });
    const controller = { setSceneProfile: vi.fn() };
    host.addVoice({ voiceId: 'v1', cell: document.createElement('div'), controller });

    performanceMode.setPerformanceModeEnabled(true);
    await flush();
    performanceMode.setPerformanceModeEnabled(false);
    await flush();

    expect(built).toHaveLength(2);
    expect(host.renderer).toBe(built[1].renderer);
    // The voice is pointed at the renderer that now exists, never the one that was destroyed.
    expect(controller.setSceneProfile).toHaveBeenLastCalledWith('full', {
      sharedRenderer: built[1].renderer,
    });
  });

  it('re-registers the voices with the new host, so they are drawn again', async () => {
    const built = fakeCompositors();
    const host = createViewportCompositor({ cellSource });
    const cell = document.createElement('div');
    host.addVoice({ voiceId: 'v1', cell, controller: { setSceneProfile: vi.fn() } });

    performanceMode.setPerformanceModeEnabled(true);
    await flush();
    performanceMode.setPerformanceModeEnabled(false);
    await flush();

    expect(built[1].addVoice).toHaveBeenCalledWith(
      expect.objectContaining({ voiceId: 'v1', cell }),
    );
  });

  it('does not re-register a voice that was removed while the mode was on', async () => {
    const built = fakeCompositors();
    const host = createViewportCompositor({ cellSource });
    host.addVoice({ voiceId: 'v1', cell: document.createElement('div'), controller: { setSceneProfile: vi.fn() } });

    performanceMode.setPerformanceModeEnabled(true);
    await flush();
    host.removeVoice('v1');
    performanceMode.setPerformanceModeEnabled(false);
    await flush();

    expect(built[1].addVoice).not.toHaveBeenCalled();
  });
});

describe('tearing a realm down', () => {
  it('stops listening when the realm is disposed', async () => {
    const built = fakeCompositors();
    const host = createViewportCompositor({ cellSource });

    host.dispose();
    expect(built[0].dispose).toHaveBeenCalledTimes(1);

    // The preference module's listener set outlives any one realm. A closed room that stayed
    // subscribed would hold the compositor, its renderer and every voice it was drawing.
    performanceMode.setPerformanceModeEnabled(true);
    await flush();
    expect(built).toHaveLength(1);
  });

  it('reports no renderer once disposed, so nothing draws into a dead realm', () => {
    fakeCompositors();
    const host = createViewportCompositor({ cellSource });

    host.dispose();

    expect(host.renderer).toBeNull();
  });
});
