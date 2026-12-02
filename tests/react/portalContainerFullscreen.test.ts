// @vitest-environment jsdom
/**
 * PortalContainerProvider — where the orbiter's chrome portal container LIVES.
 *
 * A browser paints only the fullscreen element's subtree, so a body-level container is invisible
 * while a feed cell is fullscreen: the keypad (and the menus/tooltips/dialogs) rendered perfectly
 * and showed up nowhere. The container therefore follows the fullscreen element. What's deterministic
 * here — and what regressed — is that placement decision and its lifecycle; the actual painting is
 * verified in-browser.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { EngineProvider } from '../../src/ui/react/engine/EngineContext';
import { PortalContainerProvider } from '../../src/ui/react/PortalContainerProvider';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const VOICE = 'voice-a';

/** Stand in for the browser's read-only `document.fullscreenElement`, then fire the event the
 *  provider listens to — exactly the pair a real fullscreen transition delivers. */
function setFullscreenElement(el: Loose) {
  Object.defineProperty(document, 'fullscreenElement', { value: el, configurable: true });
  act(() => {
    document.dispatchEvent(new Event('fullscreenchange'));
  });
}

/** The voice's React host, inside its cell — the containment the provider tests for. */
function mountCellWithHost(voiceId: string) {
  const cell = document.createElement('div');
  cell.className = 'multi-orbiter-cell';
  const host = document.createElement('div');
  host.id = `orbiters-react-ui-root-${voiceId}`;
  cell.appendChild(host);
  document.body.appendChild(cell);
  return cell;
}

function mountProvider(voiceId: string) {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(createElement(EngineProvider, { value: { voiceId } } as never, createElement(PortalContainerProvider, null))));
  return root;
}

function portalScope() {
  return document.querySelector('.orbiters-portal-scope');
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
  document.body.innerHTML = '';
});

describe('PortalContainerProvider — the container follows the fullscreen element', () => {
  it('mounts on <body> when nothing is fullscreen', () => {
    mountCellWithHost(VOICE);
    const root = mountProvider(VOICE);

    expect(portalScope()?.parentElement).toBe(document.body);

    act(() => root.unmount());
  });

  it('moves INTO the fullscreen cell that owns this voice, and back to <body> on exit', () => {
    const cell = mountCellWithHost(VOICE);
    const root = mountProvider(VOICE);

    setFullscreenElement(cell);
    expect(portalScope()?.parentElement).toBe(cell);

    setFullscreenElement(null);
    expect(portalScope()?.parentElement).toBe(document.body);

    act(() => root.unmount());
  });

  it('keeps the SAME element across the move, so anything already portalled survives', () => {
    const cell = mountCellWithHost(VOICE);
    const root = mountProvider(VOICE);

    const before = portalScope();
    const marker = document.createElement('span');
    before!.appendChild(marker);

    setFullscreenElement(cell);

    expect(portalScope()).toBe(before);
    expect(marker.isConnected).toBe(true);
    expect(marker.parentElement).toBe(before);

    act(() => root.unmount());
  });

  it('stays on <body> when a DIFFERENT voice’s cell is the one fullscreen', () => {
    mountCellWithHost(VOICE);
    const otherCell = mountCellWithHost('voice-b');
    const root = mountProvider(VOICE);

    setFullscreenElement(otherCell);
    expect(portalScope()?.parentElement).toBe(document.body);

    act(() => root.unmount());
  });

  it('stays on <body> when the WHOLE page is fullscreen (single-orbiter documentElement)', () => {
    mountCellWithHost(VOICE);
    const root = mountProvider(VOICE);

    // body is already inside the painted subtree — nothing to move.
    setFullscreenElement(document.documentElement);
    expect(portalScope()?.parentElement).toBe(document.body);

    act(() => root.unmount());
  });

  it('removes the container and its fullscreen listener on unmount', () => {
    const cell = mountCellWithHost(VOICE);
    const root = mountProvider(VOICE);
    const el = portalScope();

    act(() => root.unmount());

    expect(portalScope()).toBeNull();
    expect(el!.isConnected).toBe(false);

    // A late transition must not resurrect the detached container.
    setFullscreenElement(cell);
    expect(cell.querySelector('.orbiters-portal-scope')).toBeNull();
  });
});
