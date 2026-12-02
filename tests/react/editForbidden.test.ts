// @vitest-environment jsdom
/**
 * The page that opens instead of the editor: the platform's own "private" wording (en + es, as
 * root's entity state page words it) and the way back to play mode. The design lib is mocked to
 * plain elements.
 */
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

vi.mock('plantasia.space-design/react', () => ({
  StatePage: ({ icon, title, description, actions }: Loose) =>
    React.createElement('div', null, icon, React.createElement('h3', null, title), React.createElement('p', null, description), actions),
  Button: ({ children, onClick }: Loose) => React.createElement('button', { onClick }, children),
}));
vi.mock('plantasia.space-design/icons', () => ({
  Icon: ({ name }: Loose) => React.createElement('i', { 'data-icon': name }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let i18n: Loose;
let EditForbidden: Loose;
let container: Loose;
let root: Loose;

beforeAll(async () => {
  i18n = await import('../../src/i18n/index');
  await i18n.initI18n();
  ({ EditForbidden } = await import('../../src/ui/react/studio/shell/EditForbidden'));
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

async function render(lang: Loose, props: Loose = {}) {
  await i18n.changeLanguage(lang);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(EditForbidden, props)));
  return container;
}

describe('the edit-forbidden page', () => {
  const buttons = (el: Loose) => [...el.querySelectorAll('button')].map((b) => b.textContent);

  it.each([
    ['en', 'Orbiter Not Found', "The orbiter you're looking for doesn't exist or you don't have permission to edit it.", ['Go Back', 'Create New Orbiter']],
    ['es', 'Orbitador No Encontrado', 'El orbitador que buscas no existe o no tienes permiso para editarlo.', ['Volver', 'Crear Nuevo Orbitador']],
  ])('says it in %s, in the words the main site uses for any entity', async (lang, title, description, actions) => {
    const el = await render(lang);
    expect(el.querySelector('h3')?.textContent).toBe(title);
    expect(el.querySelector('p')?.textContent).toBe(description);
    expect(el.querySelector('[data-icon="orbiter"]')).toBeTruthy();
    expect(buttons(el)).toEqual(actions);
  });

  it.each([
    ['en', 'Login'],
    ['es', 'Iniciar sesión'],
  ])('offers a signed-out viewer the app’s own sign-in in %s', async (lang, login) => {
    const el = await render(lang, { signIn: true });
    expect(buttons(el)).toContain(login);
  });
});
