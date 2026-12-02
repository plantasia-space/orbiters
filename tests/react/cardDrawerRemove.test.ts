// @vitest-environment jsdom
/**
 * The card rail's "Remove from collection" — the contextual action on a card in the
 * multi-orbiter view (right-click on desktop, long-press on touch; Radix's ContextMenu answers both,
 * so there is one menu, not two surfaces).
 *
 * These guard the parts that decide whether a user can manage the collection from here at all: the item
 * appears only when the app supplied a remove handler (i.e. this viewer may EDIT the collection), it
 * calls back with the card's source voiceId, and a card with no entity page still gets a menu when the
 * only thing on it is the removal — that card used to get no menu at all.
 */
import React from 'react';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';

// The design lib's ContextMenu, mocked OPEN: the menu's content renders inline so the item can be
// found and selected without driving a real right-click through Radix's portal + pointer machinery.
vi.mock('plantasia.space-design/react', () => {
  const passthrough = ({ children, ...props }: Loose) => React.createElement('div', props, children);
  return {
    Badge: passthrough,
    OfficialMark: passthrough,
    Button: ({ children, onClick, ...props }: Loose) => React.createElement('button', { ...props, onClick }, children),
    ContextMenu: passthrough,
    ContextMenuContent: passthrough,
    ContextMenuItem: ({ children, onSelect, variant, ...props }: Loose) =>
      React.createElement(
        'button',
        { ...props, type: 'button', 'data-variant': variant ?? 'default', onClick: () => onSelect?.() },
        children,
      ),
    ContextMenuLabel: passthrough,
    ContextMenuSeparator: () => React.createElement('hr'),
    ContextMenuTrigger: passthrough,
    FourCornerCard: passthrough,
  };
});

vi.mock('plantasia.space-design/icons', () => ({
  Icon: (props: Loose) => React.createElement('span', props),
  IconProvider: ({ children }: Loose) => React.createElement(React.Fragment, null, children),
}));

import { CardDrawer } from '../../src/ui/react/studio/multiStage/CardDrawer';
import { initI18n } from '../../src/i18n/index';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const ENTRY = {
  voiceId: 'citem-1',
  itemId: 'citem-1',
  // The app stamps this per card — it is what decides whether the action is offered at all.
  removable: true,
  trackId: 'track-abc',
  entityType: 'track',
  title: 'Skysounds 3 IX',
  subtitle: 'Bruna Guarnieri',
  image: null,
};

const NOOP = () => {};

function baseProps(overrides: Loose = {}) {
  return {
    open: true,
    entries: [ENTRY],
    onCardPointerDown: NOOP,
    registerCardRef: NOOP,
    registerEndRef: NOOP,
    registerScrollRef: NOOP,
    onRequestClose: NOOP,
    ...overrides,
  };
}

let container: Loose = null;
let root: Loose = null;

async function render(props: Loose) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(CardDrawer, props));
    await Promise.resolve();
  });
}

/** The rendered menu item whose text is the given label, or null. */
function findItem(label: string) {
  return [...document.querySelectorAll('button')].find((node) => node.textContent?.includes(label)) ?? null;
}

beforeAll(async () => {
  // Real translations, not the empty strings an uninitialised i18next returns — the menu item IS its
  // label, so asserting on the rendered text also proves the new keys exist in the bundle.
  await initI18n();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia =
    window.matchMedia ||
    ((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe('CardDrawer — remove from collection', () => {
  it('offers the action and calls back with the card source voiceId', async () => {
    const onRemoveEntry = vi.fn();
    await render(baseProps({ onRemoveEntry }));

    const item = findItem('Remove from collection');
    expect(item).toBeTruthy();

    await act(async () => item!.click());
    expect(onRemoveEntry).toHaveBeenCalledTimes(1);
    expect(onRemoveEntry).toHaveBeenCalledWith('citem-1');
  });

  it("uses the library's destructive variant, not a hand-rolled colour", async () => {
    // The lib variant carries the tinted focus background as well as the red ink; an inline colour
    // would leave red text on the default accent fill when the item is hovered or keyboard-focused.
    await render(baseProps({ onRemoveEntry: vi.fn() }));
    expect(findItem('Remove from collection')!.getAttribute('data-variant')).toBe('destructive');
  });

  it('offers no removal for a card the app marked un-removable', async () => {
    // e.g. a collection card with no item id behind it: nothing the write could take out. Showing the
    // action would only ever produce an error.
    await render(baseProps({ entries: [{ ...ENTRY, itemId: null, removable: false }], onRemoveEntry: vi.fn() }));
    expect(findItem('Remove from collection')).toBeNull();
    expect(findItem('Open Audio Page')).toBeTruthy();
  });

  it('says "Remove from queue" when the rail is the queue, not a collection', async () => {
    // Same action, different list — and each label is its own whole phrase, so the rail is told which
    // key to use rather than interpolating a noun.
    await render(baseProps({ onRemoveEntry: vi.fn(), removeEntryLabelKey: 'studio.menu.removeFromQueue' }));
    expect(findItem('Remove from queue')).toBeTruthy();
    expect(findItem('Remove from collection')).toBeNull();
  });

  it('offers NO removal without a handler — a viewer who cannot edit sees no delete at all', async () => {
    await render(baseProps());
    expect(findItem('Remove from collection')).toBeNull();
    // The entity's own page is still offered: withholding the edit action withholds only that.
    expect(findItem('Open Audio Page')).toBeTruthy();
  });

  it('still opens a menu for a card with no entity page, when removal is the only action', async () => {
    // An entry of an unknown kind has no site page, and used to get no context menu whatsoever. It is
    // still a collection item, so it must remain removable from the one view that lists the collection.
    const onRemoveEntry = vi.fn();
    await render(
      baseProps({
        entries: [{ ...ENTRY, entityType: 'unknown-kind', trackId: null }],
        onRemoveEntry,
      }),
    );

    expect(findItem('Open Audio Page')).toBeNull();
    const item = findItem('Remove from collection');
    expect(item).toBeTruthy();
    await act(async () => item!.click());
    expect(onRemoveEntry).toHaveBeenCalledWith('citem-1');
  });
});
