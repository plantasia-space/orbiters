// @vitest-environment jsdom
/**
 * The chat rail comes back the way it was left.
 *
 * The open flag is cached in module scope and read from storage once, at load — so a "reload" here
 * has to be a real module re-import, not a function call. `vi.resetModules()` plus a fresh dynamic
 * import is the only thing that reproduces the bug this guards: the tab rejoins a room that is
 * already playing, `room:started` has long since fired and will not fire again, and the module
 * simply re-initialises to whatever its arrival default is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prefsBag } from '../../src/config/deviceStorage';

const STORAGE_KEY = 'orbiters:room-chat-open';

/** Load the module as a freshly-booted tab would — a page reload, in other words. */
async function reload() {
  vi.resetModules();
  return import('../../src/room/chat/chatPanelState');
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('what a reload restores', () => {
  it('opens on a first arrival, when the device remembers nothing', async () => {
    const chat = await reload();
    expect(chat.isChatPanelOpen()).toBe(true);
  });

  it('keeps a closed rail closed', async () => {
    const first = await reload();
    first.setChatPanelOpen(false);
    expect(prefsBag.getItem(STORAGE_KEY)).toBe('false');

    const second = await reload();
    expect(second.isChatPanelOpen()).toBe(false);
  });

  it('keeps an open rail open', async () => {
    const first = await reload();
    first.setChatPanelOpen(false);
    first.setChatPanelOpen(true);

    const second = await reload();
    expect(second.isChatPanelOpen()).toBe(true);
  });

  it('remembers the close the room client makes when play starts', async () => {
    // The same call `roomClient` makes in its `room:started` handler — not the player's press, and
    // remembered exactly the same way. This is the case the bug was actually about.
    const first = await reload();
    first.setChatPanelOpen(false);

    const second = await reload();
    expect(second.isChatPanelOpen()).toBe(false);
  });

  it('remembers a toggle, whichever way it went', async () => {
    const first = await reload();
    first.toggleChatPanel();
    expect(first.isChatPanelOpen()).toBe(false);

    const second = await reload();
    expect(second.isChatPanelOpen()).toBe(false);
  });
});

describe('arriving where chat has no way back in', () => {
  /**
   * The rail hides its own trigger; the only bubble lives in the score bar, which mounts only for a
   * room that is playing AND scored. So restoring a remembered "closed" onto a waiting screen — or
   * onto a room with no score — would leave chat with no way in at all.
   */
  it('forces the rail open even when the device remembers it closed', async () => {
    const first = await reload();
    first.setChatPanelOpen(false);

    const second = await reload();
    expect(second.isChatPanelOpen()).toBe(false);
    second.openChatPanelWithoutRemembering();
    expect(second.isChatPanelOpen()).toBe(true);
  });

  it('does not overwrite the memory — the screen is answering, not the player', async () => {
    const first = await reload();
    first.setChatPanelOpen(false);

    const second = await reload();
    second.openChatPanelWithoutRemembering();
    expect(prefsBag.getItem(STORAGE_KEY)).toBe('false');
  });

  it('leaves an already-open rail alone', async () => {
    const chat = await reload();
    let calls = 0;
    chat.subscribeChatPanel(() => {
      calls += 1;
    });
    chat.openChatPanelWithoutRemembering();
    expect(chat.isChatPanelOpen()).toBe(true);
    expect(calls).toBe(0);
  });
});

describe('leaving one room for another, without a reload', () => {
  /**
   * The module is never re-imported here, so the value read at load is long gone — the teardown
   * forced it open for the waiting screen. Arriving somewhere chat CAN be reopened has to ask the
   * device again, or the rail sits open over the decks: the exact state this work set out to
   * remove, and the opposite of what a fresh tab does with the same stored value.
   */
  it('adopts the remembered value again on the next arrival', async () => {
    const chat = await reload();
    chat.setChatPanelOpen(false);
    chat.resetChatPanel();
    expect(chat.isChatPanelOpen()).toBe(true);

    chat.restoreChatPanelFromMemory();
    expect(chat.isChatPanelOpen()).toBe(false);
  });

  it('reopens when the device remembers open', async () => {
    const chat = await reload();
    chat.setChatPanelOpen(false);
    chat.setChatPanelOpen(true);
    chat.setChatPanelOpen(false);

    chat.restoreChatPanelFromMemory();
    expect(chat.isChatPanelOpen()).toBe(false);

    chat.setChatPanelOpen(true);
    chat.resetChatPanel();
    chat.restoreChatPanelFromMemory();
    expect(chat.isChatPanelOpen()).toBe(true);
  });

  it('says nothing to its subscribers when the memory already matches', async () => {
    const chat = await reload();
    let calls = 0;
    chat.subscribeChatPanel(() => {
      calls += 1;
    });
    chat.restoreChatPanelFromMemory();
    expect(calls).toBe(0);
  });
});

describe('room teardown', () => {
  it('reopens the rail for the next room, whose waiting screen has no bubble', async () => {
    const chat = await reload();
    chat.setChatPanelOpen(false);
    chat.resetChatPanel();
    expect(chat.isChatPanelOpen()).toBe(true);
  });

  it('does not overwrite what the player chose — a teardown is not them closing anything', async () => {
    const first = await reload();
    first.setChatPanelOpen(false);
    first.resetChatPanel();
    expect(prefsBag.getItem(STORAGE_KEY)).toBe('false');

    const second = await reload();
    expect(second.isChatPanelOpen()).toBe(false);
  });
});

describe('when the browser refuses storage', () => {
  it('still opens, rather than throwing on load', async () => {
    vi.spyOn(window.localStorage.__proto__, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const chat = await reload();
    expect(chat.isChatPanelOpen()).toBe(true);
  });

  /**
   * In an embed whose host blocks third-party site data, reaching for `window.localStorage` throws
   * before any method is called. This module is imported by the room client, so a throw here is not
   * a lost preference — it is the whole room failing to load.
   */
  it('survives the accessor itself throwing, not just its methods', async () => {
    const spy = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const chat = await reload();
    expect(chat.isChatPanelOpen()).toBe(true);
    expect(() => chat.setChatPanelOpen(false)).not.toThrow();
    expect(chat.isChatPanelOpen()).toBe(false);
    expect(() => chat.restoreChatPanelFromMemory()).not.toThrow();
    spy.mockRestore();
  });

  it('still closes, rather than throwing on the press', async () => {
    const chat = await reload();
    vi.spyOn(window.localStorage.__proto__, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => chat.setChatPanelOpen(false)).not.toThrow();
    expect(chat.isChatPanelOpen()).toBe(false);
  });
});

describe('the rest of the seam still behaves', () => {
  it('tells its subscribers when the rail moves, and stops when they leave', async () => {
    const chat = await reload();
    let calls = 0;
    const stop = chat.subscribeChatPanel(() => {
      calls += 1;
    });
    chat.setChatPanelOpen(false);
    expect(calls).toBe(1);
    // Already closed — nothing moved, so nobody is told.
    chat.setChatPanelOpen(false);
    expect(calls).toBe(1);
    stop();
    chat.setChatPanelOpen(true);
    expect(calls).toBe(1);
  });

  it('clears the unread count when the rail opens', async () => {
    const chat = await reload();
    chat.setChatPanelOpen(false);
    chat.setChatPanelUnread(3);
    expect(chat.chatPanelUnread()).toBe(3);
    chat.setChatPanelOpen(true);
    expect(chat.chatPanelUnread()).toBe(0);
  });

  it('does not carry the unread count across a reload — only the open flag persists', async () => {
    const first = await reload();
    first.setChatPanelOpen(false);
    first.setChatPanelUnread(5);

    const second = await reload();
    expect(second.chatPanelUnread()).toBe(0);
  });
});
