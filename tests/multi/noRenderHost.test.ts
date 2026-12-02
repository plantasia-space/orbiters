// @vitest-environment jsdom
/**
 * The realm's host when there is nothing to host.
 *
 * The compositor was never only a renderer — a voice also asks it for the DOM cell it mounts its
 * interface into, and that interface is precisely what the audio-first mode leaves the person with.
 * So this has to keep handing out cells while owning no canvas, no renderer and no loop.
 */
import { describe, it, expect, vi } from 'vitest';
import { createNoRenderHost } from '../../src/multi/noRenderHost';

describe('the no-render host', () => {
  it('owns no canvas and no renderer', () => {
    const host = createNoRenderHost({ cellSource: { acquireCell: vi.fn() } });

    expect(host.renderer).toBeNull();
    expect(host.canvas).toBeNull();
  });

  it('still hands out cells, from the layout that owns them', () => {
    const cell = document.createElement('div');
    const acquireCell = vi.fn(() => cell);

    const host = createNoRenderHost({ cellSource: { acquireCell } });

    expect(host.createCell(1, 3)).toBe(cell);
    expect(acquireCell).toHaveBeenCalledWith(1, 3);
  });

  it('builds no DOM of its own, so a switch cannot take the interfaces down', () => {
    // The cells belong to the REALM, not to a host. A host is replaced on every switch and the
    // outgoing one is disposed — a host that owned cell DOM would remove the voices' whole
    // interfaces every time the mode was toggled, which is the one thing this mode must leave
    // standing. `renderHost` lends the cells through `cellSource`; see its `createRealmCellSource`.
    const host = createNoRenderHost({});

    expect(host.createCell(0, 4)).toBeNull();
    expect(document.querySelector('#multi-orbiter-grid')).toBeNull();

    host.dispose();
  });

  it('tracks voices, so a mismatched add and remove is still visible', () => {
    // Nothing draws them. But a caller should not have to know which host it is talking to, and a
    // leaked registration is the kind of thing that only shows up much later.
    const host = createNoRenderHost({ cellSource: { acquireCell: vi.fn() } });

    host.addVoice({ voiceId: 'a', cell: null, controller: null });
    host.addVoice({ voiceId: 'b', cell: null, controller: null });
    expect(host.voiceCount).toBe(2);

    host.removeVoice('a');
    expect(host.voiceCount).toBe(1);

    host.dispose();
    expect(host.voiceCount).toBe(0);
  });

  it('ignores registrations after disposal', () => {
    const host = createNoRenderHost({ cellSource: { acquireCell: vi.fn() } });
    host.dispose();

    host.addVoice({ voiceId: 'a', cell: null, controller: null });

    expect(host.voiceCount).toBe(0);
  });
});
