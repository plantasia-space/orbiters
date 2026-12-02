// @vitest-environment jsdom
/**
 * The rail card of a file on this machine: the same card as a hosted track plus the `local` badge,
 * and the designed missing / analysing / waiting treatments.
 */
import React from 'react';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';

vi.mock('plantasia.space-design/react', () => {
  const passthrough = ({ children, ...props }: Loose) => React.createElement('div', props, children);
  return { Badge: passthrough, OfficialMark: passthrough };
});
vi.mock('plantasia.space-design/icons', () => ({
  Icon: (props: Loose) => React.createElement('span', props),
}));

import { StationTrackCard } from '../../src/ui/react/studio/multiStage/StationTrackCard';
import { initI18n } from '../../src/i18n/index';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const base = { voiceId: 'local:1', trackId: 'local:1', entityType: 'track', title: 'bruna_take_04.wav', subtitle: '~/Music/field-takes', image: null, bootable: true };

let container: Loose;
let root: Loose;

beforeAll(async () => {
  await initI18n();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function render(entry: Loose) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(StationTrackCard, { entry })));
  return container;
}

describe('a local rail card', () => {
  it('shows the local badge beside the type badge', () => {
    const el = render({ ...base, local: { status: 'ready', percent: null, folder: '~/Music', path: null, durationSec: 3 } });
    expect(el.textContent).toContain('Audio');
    expect(el.textContent).toContain('local');
    expect(el.textContent).not.toContain('missing');
  });

  it('shows the percentage while analysing, with the bottom bar', () => {
    const el = render({ ...base, local: { status: 'analysing', percent: 38, folder: null, path: null, durationSec: null } });
    expect(el.textContent).toContain('38 %');
    const bar = [...el.querySelectorAll('div')].find((d) => d.style.width === '38%');
    expect(bar).toBeTruthy();
  });

  it('dims a missing card, drops the local badge and says missing', () => {
    const el = render({ ...base, local: { status: 'missing', percent: null, folder: '~/Music', path: null, durationSec: 3 } });
    expect(el.textContent).toContain('missing');
    expect(el.textContent).not.toMatch(/\blocal\b/);
    expect(el.firstElementChild!.style.opacity).toBe('0.42');
  });

  it('dims a card waiting for permission but keeps it a local card', () => {
    const el = render({ ...base, local: { status: 'permission', percent: null, folder: null, path: null, durationSec: 3 } });
    expect(el.textContent).toContain('waiting for permission');
    expect(el.textContent).toContain('local');
    expect(el.firstElementChild!.style.opacity).toBe('0.42');
  });
});
