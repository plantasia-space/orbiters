import { describe, expect, it, vi } from 'vitest';

import { createStudioSession, emptyStudioDoc } from '../../../src/ui/react/studio/session/studioSession';

function setup() {
  const persist = vi.fn(async () => {});
  const session = createStudioSession({ initialDoc: emptyStudioDoc('Moss'), persist });
  return { session, persist };
}

describe('a description being typed', () => {
  it('is in the document, and saved, before the field is left', async () => {
    const { session, persist } = setup();
    session.describe('a', 'preview');
    session.describe('a slow', 'preview');
    expect(session.getDoc().description).toBe('a slow');
    await session.save({ manual: true });
    expect(persist).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'a slow' }));
  });

  it('undoes the whole edit in one step once the field is left', () => {
    const { session } = setup();
    for (const text of ['a', 'a s', 'a slow drone ']) session.describe(text, 'preview');
    session.describe('a slow drone', 'commit');
    expect(session.getDoc().description).toBe('a slow drone');
    session.undo();
    expect(session.getDoc().description).toBe('');
  });

  it('starts a new undo step for the next edit', () => {
    const { session } = setup();
    session.describe('one', 'preview');
    session.describe('one', 'commit');
    session.describe('one two', 'preview');
    session.describe('one two', 'commit');
    session.undo();
    expect(session.getDoc().description).toBe('one');
  });

  it('another edit in the middle of typing takes its own step', () => {
    const { session } = setup();
    session.describe('one', 'preview');
    session.rename('Lichen');
    session.describe('one two', 'preview');
    session.undo();
    expect(session.getDoc().description).toBe('one');
    expect(session.getDoc().name).toBe('Lichen');
  });
});
