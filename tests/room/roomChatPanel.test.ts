// @vitest-environment jsdom
/**
 * The room's wiring for the shared chat rail. The rail itself now lives in the design system, so
 * what this file guards is the SEAM: what the room hands the rail (messages with roles stamped on,
 * the backlog flag, own-id, the row-menu items and their gating, the muted footer) and what the
 * room does when the rail calls back (send, retry, unmute, block).
 *
 * The rail is stubbed to capture its props. Its own interaction behaviour — badge, peek, dock and
 * drag, open/close — belongs to the design system's tests, not to orbiters.
 */
import React from 'react';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatRailProps } from 'plantasia.space-design/react';

/** Props of the most recent ChatRail render. */
let railProps: ChatRailProps | null = null;

/** A parsed outbound frame, read field by field. */
type Frame = { type?: string; [key: string]: unknown };

/** What the plain-element stand-ins pass through to the DOM. */
type MockProps = { children?: React.ReactNode; [key: string]: unknown };

vi.mock('plantasia.space-design/react', () => {
  const passthrough = ({ children, ...props }: MockProps) => React.createElement('div', props, children);
  const button = ({ children, onClick, ...props }: MockProps & { onClick?: () => void }) =>
    React.createElement('button', { ...props, onClick }, children);
  const input = ({ onChange, onKeyDown, ...props }: MockProps & { onChange?: React.ChangeEventHandler<HTMLInputElement>; onKeyDown?: React.KeyboardEventHandler<HTMLInputElement> }) =>
    React.createElement('input', { ...props, onChange, onKeyDown });
  return {
    AlertDialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? React.createElement('div', null, children) : null),
    AlertDialogAction: button,
    AlertDialogCancel: button,
    AlertDialogContent: passthrough,
    AlertDialogDescription: passthrough,
    AlertDialogFooter: passthrough,
    AlertDialogHeader: passthrough,
    AlertDialogTitle: passthrough,
    Button: button,
    ChatRail: (props: ChatRailProps) => {
      railProps = props;
      return React.createElement('div', { 'data-chat-rail': true }, props.footer);
    },
    Checkbox: (props: MockProps) => React.createElement('input', { type: 'checkbox', ...props }),
    Dialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? React.createElement('div', null, children) : null),
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    Drawer: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? React.createElement('div', null, children) : null),
    DrawerContent: passthrough,
    DrawerDescription: passthrough,
    DrawerFooter: passthrough,
    DrawerHeader: passthrough,
    DrawerTitle: passthrough,
    Input: input,
    RadioGroup: passthrough,
    RadioGroupItem: (props: MockProps) => React.createElement('input', { type: 'radio', ...props }),
    useIsMobileNav: () => false,
  };
});

vi.mock('plantasia.space-design/styles.css', () => ({}));

const showToast = vi.fn();
vi.mock('../../src/core/AppNotifications', () => ({
  default: { showToast: (...args: unknown[]) => showToast(...args) },
}));

const moderation: {
  auth: { authToken: string | null; userId: string | null };
  identity: { displayName: string | null; userId: string | null };
  blocked: Set<string>;
} = {
  auth: { authToken: 'token-1', userId: 'user-me' },
  identity: { displayName: null, userId: null },
  blocked: new Set(),
};
vi.mock('../../src/room/chatModeration', () => ({
  fetchViewerBlockedUserIds: vi.fn(async () => moderation.blocked),
  blockUser: vi.fn(async () => ({ ok: true })),
  submitChatMessageReport: vi.fn(async () => ({ ok: true })),
  buildChatMessageSnapshot: vi.fn(() => ({})),
}));
vi.mock('../../src/auth/viewerAuth', () => ({
  resolveViewerAuth: vi.fn(async () => moderation.auth),
}));
const identityUpgradeListeners = new Set<(identity: { displayName: string | null; userId: string | null }) => void>();
vi.mock('../../src/room/authIdentity', () => ({
  resolveAuthRoomIdentity: vi.fn(async () => moderation.identity),
  onAuthRoomIdentityUpgrade: vi.fn((listener: (identity: { displayName: string | null; userId: string | null }) => void) => {
    identityUpgradeListeners.add(listener);
    return () => identityUpgradeListeners.delete(listener);
  }),
}));

import { createChatClient } from '../../src/room/chatClient';

type ChatClient = ReturnType<typeof createChatClient>;
import { roomStore } from '../../src/room/roomStore';

const ME = 'client-me';
let chat: ChatClient;
let sentRaw: Frame[];

vi.mock('../../src/room/roomClient', () => ({
  getRoomClient: () => ({ chat, clientId: ME, displayName: 'Me' }),
}));

import { mountRoomChatPanel } from '../../src/room/chat/mountRoomChatPanel';


function stamped(msgId: string, seq: number, text: string, clientId = 'client-peer', userId: string | null = null) {
  return {
    type: 'chat:message',
    roomId: 'r1',
    msgId,
    seq,
    serverTs: 1_000 + seq,
    text,
    from: { clientId, displayName: 'Peer', userId },
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

// ONE persistent root across the file (the mount is idempotent, like production). Each test gets a
// fresh chat store + room; the wiring re-reads both live, and leaving the room resets its state.
beforeEach(async () => {
  sentRaw = [];
  railProps = null;
  chat = createChatClient({ sendRaw: (m: object) => sentRaw.push(m as Frame), roomId: 'r1', getClientId: () => ME });
  moderation.auth = { authToken: 'token-1', userId: 'user-me' };
  moderation.identity = { displayName: null, userId: null };
  moderation.blocked = new Set();
  identityUpgradeListeners.clear();
  showToast.mockClear();
  await act(async () => {
    roomStore.update({ roomId: 'r1', phase: 'playing', peers: [] });
    mountRoomChatPanel();
  });
  await flush();
});

afterEach(async () => {
  await act(async () => {
    roomStore.reset();
  });
});

const byId = (id: string) => railProps!.messages.find((m) => m.id === id)!;

describe('room chat wiring', () => {
  it('mounts the rail only while a room is active', async () => {
    expect(document.querySelector('[data-chat-rail]')).toBeTruthy();
    await act(async () => {
      roomStore.reset();
    });
    expect(document.querySelector('[data-chat-rail]')).toBeNull();
  });

  it('hands the rail its own id and the write gate', () => {
    expect(railProps!.ownId).toBe(ME);
    expect(railProps!.canWrite).toBe(true);
  });

  it('gives the chat one way in and one place to be', () => {
    // The bubble in the room's chrome opens it and the panel hangs from that bubble, so the rail
    // draws no floating dock of its own and remembers no corner to drift to.
    expect(railProps!.hideTrigger).toBe(true);
    expect(railProps!.defaultCorner).toBe('top-right');
    expect(railProps!.storageKey).toBe(null);
    expect(typeof railProps!.onOpenChange).toBe('function');
  });

  it('maps store messages onto rail messages', async () => {
    await act(async () => {
      chat.receive(stamped('m1', 1, 'hello there'));
    });
    await flush();
    expect(byId('m1')).toMatchObject({
      text: 'hello there',
      authorId: 'client-peer',
      authorName: 'Peer',
      status: 'delivered',
    });
  });

  it('flags a backlog replay as history so the rail counts it without flashing it', async () => {
    await act(async () => {
      chat.applyBacklog([stamped('m2', 2, 'earlier')]);
      chat.receive(stamped('m3', 3, 'live'));
    });
    await flush();
    expect(byId('m2').history).toBe(true);
    expect(byId('m3').history).toBe(false);
  });

  it('stamps the room role onto each line, and KEEPS it after the sender leaves', async () => {
    await act(async () => {
      roomStore.update({
        peers: [
          { clientId: 'client-creator', displayName: 'Bruna', role: 'creator' },
          { clientId: 'client-player', displayName: 'Maar', role: 'player' },
        ],
      });
      chat.receive(stamped('m1', 1, 'welcome', 'client-creator'));
      chat.receive(stamped('m2', 2, 'beautiful', 'client-player'));
      chat.receive(stamped('m3', 3, 'watching', 'client-lurker'));
    });
    await flush();
    expect([byId('m1').role, byId('m2').role, byId('m3').role]).toEqual([
      'creator',
      'player',
      // Nobody we can place — the rail renders an unknown role as a spectator.
      null,
    ]);

    // The creator leaves. What they already said must not repaint.
    await act(async () => {
      roomStore.removePeer('client-creator');
    });
    await flush();
    expect(byId('m1').role).toBe('creator');
  });

  it('sends and retries through the chat store', async () => {
    await act(async () => {
      railProps!.onSend('hi room');
    });
    await flush();
    expect(sentRaw.some((m) => m.type === 'chat:message' && m.text === 'hi room')).toBe(true);
    const pending = railProps!.messages.find((m) => m.status === 'pending');
    expect(pending!.authorId).toBe(ME);
  });

  it('offers mute, report to a viewer who can moderate, and the sender profile', async () => {
    await act(async () => {
      chat.receive(stamped('m1', 1, 'noisy', 'client-peer', 'user-them'));
    });
    await flush();
    const keys = railProps!.menuFor!(byId('m1')).map((i) => i.key);
    expect(keys).toEqual(['mute', 'report', 'profile']);

    // A message from an account-less sender has no profile to open.
    await act(async () => {
      chat.receive(stamped('m2', 2, 'guest', 'client-guest'));
    });
    await flush();
    expect(railProps!.menuFor!(byId('m2')).map((i) => i.key)).toEqual(['mute', 'report']);
  });

  it('never offers your own profile', async () => {
    await act(async () => {
      chat.receive(stamped('m1', 1, 'mine', 'client-other', 'user-me'));
    });
    await flush();
    expect(railProps!.menuFor!(byId('m1')).map((i) => i.key)).not.toContain('profile');
  });

  // When no bearer resolves (the token mint is down) the session-cookie room identity is what
  // says "signed in" — the report affordance and self-recognition must survive on it alone.
  it('keeps moderation and self-recognition when only the session identity is signed in', async () => {
    moderation.auth = { authToken: null, userId: null };
    moderation.identity = { displayName: 'Me', userId: 'user-me' };
    // Leave and re-enter the room so the viewer effect re-resolves under the new auth outcome.
    await act(async () => {
      roomStore.reset();
    });
    await act(async () => {
      roomStore.update({ roomId: 'r1', phase: 'playing', peers: [] });
    });
    await flush();
    await act(async () => {
      chat.receive(stamped('m1', 1, 'noisy', 'client-peer', 'user-them'));
      chat.receive(stamped('m2', 2, 'mine', 'client-other', 'user-me'));
    });
    await flush();
    expect(railProps!.menuFor!(byId('m1')).map((i) => i.key)).toContain('report');
    expect(railProps!.menuFor!(byId('m2')).map((i) => i.key)).not.toContain('profile');
  });

  // The identity lookup can lose its bounded race at join and land AFTER the viewer snapshot —
  // the upgrade announcement must still unlock moderation for the already-open panel.
  it('unlocks moderation when the identity upgrades after the snapshot settled guest', async () => {
    moderation.auth = { authToken: null, userId: null };
    moderation.identity = { displayName: null, userId: null };
    await act(async () => {
      roomStore.reset();
    });
    await act(async () => {
      roomStore.update({ roomId: 'r1', phase: 'playing', peers: [] });
    });
    await flush();
    await act(async () => {
      chat.receive(stamped('m1', 1, 'noisy', 'client-peer', 'user-them'));
    });
    await flush();
    expect(railProps!.menuFor!(byId('m1')).map((i) => i.key)).not.toContain('report');

    await act(async () => {
      for (const listener of identityUpgradeListeners) {
        listener({ displayName: 'Me', userId: 'user-me' });
      }
    });
    await flush();
    expect(railProps!.menuFor!(byId('m1')).map((i) => i.key)).toContain('report');
  });

  // Blocking is a platform-wide decision; it belongs on the profile, not one click deep in a row.
  it('never offers to block from a chat row', async () => {
    await act(async () => {
      chat.receive(stamped('m1', 1, 'noisy', 'client-peer', 'user-them'));
    });
    await flush();
    expect(railProps!.menuFor!(byId('m1')).map((i) => i.key)).not.toContain('block');
  });

  it('mute hides the sender and the footer restores them', async () => {
    await act(async () => {
      chat.receive(stamped('m1', 1, 'noisy'));
    });
    await flush();
    await act(async () => {
      railProps!.menuFor!(byId('m1')).find((i) => i.key === 'mute')!.onSelect();
    });
    await flush();
    expect(railProps!.messages).toHaveLength(0);
    expect(document.querySelector('[data-chat-rail]')!.textContent).toContain('1 message muted');
    await act(async () => {
      document.querySelector<HTMLElement>('[data-room-chat-unmute-all]')!.click();
    });
    await flush();
    expect(railProps!.messages).toHaveLength(1);
  });

  it('the viewer block set fetched at room join hides a blocked sender’s messages', async () => {
    // Re-enter the room so the block-set effect re-runs with the new set.
    moderation.blocked = new Set(['user-bad']);
    await act(async () => {
      roomStore.reset();
    });
    await act(async () => {
      roomStore.update({ roomId: 'r1', phase: 'playing' });
    });
    await flush();
    await act(async () => {
      chat.receive(stamped('m1', 1, 'you cannot see me', 'client-bad', 'user-bad'));
      chat.receive(stamped('m2', 2, 'visible', 'client-ok', 'user-ok'));
    });
    await flush();
    expect(railProps!.messages.map((m) => m.text)).toEqual(['visible']);
  });
});
