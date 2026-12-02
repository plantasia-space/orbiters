/**
 * The assistant's history in the Studio: every write of one request joins one undo step, the
 * request undoes in one step while it is the newest, and a later change keeps it from undoing
 * something else.
 */
import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../../src/ui/react/studio/session/studioSession';
import { startingRack } from '../../../src/ui/react/studio/rack/stageRack';
import { withBodies, docWithBodies } from '../../fixtures/withBodies';

const session = () =>
  createStudioSession({ initialDoc: { ...docWithBodies('Before'), rack: withBodies(startingRack()) }, persist: vi.fn() });

const assistantRename = (s: ReturnType<typeof session>, name: string) =>
  s.capabilities.invoke('orbiter.rename', { name }, { source: 'orchidea' });

describe('one assistant request is one undo step', () => {
  it('joins every write of a request and undoes them together', async () => {
    const s = session();
    s.assistantHistory.begin({ requestId: 'r1' });
    await assistantRename(s, 'One');
    await assistantRename(s, 'Two');
    await assistantRename(s, 'Three');
    s.assistantHistory.end({ requestId: 'r1', status: 'done' });
    expect(s.getDoc().name).toBe('Three');

    await s.assistantHistory.undoGroup('r1');
    expect(s.getDoc().name).toBe('Before');
    expect(s.view.getSnapshot().undoRedo.canUndo).toBe(false);
    // Redo brings the whole request back.
    s.redo();
    expect(s.getDoc().name).toBe('Three');
  });

  it('a request that wrote nothing leaves no step and cannot be undone', async () => {
    const s = session();
    s.assistantHistory.begin({ requestId: 'r1' });
    s.assistantHistory.end({ requestId: 'r1', status: 'done' });
    expect(s.view.getSnapshot().undoRedo.canUndo).toBe(false);
    expect(() => s.assistantHistory.undoGroup('r1')).toThrow(expect.objectContaining({ code: 'NOTHING_TO_UNDO' }));
  });

  it('a later change keeps the request from undoing, and nothing moves', async () => {
    const s = session();
    s.assistantHistory.begin({ requestId: 'r1' });
    await assistantRename(s, 'Assistant');
    s.assistantHistory.end({ requestId: 'r1', status: 'done' });
    s.rename('Mine');
    expect(() => s.assistantHistory.undoGroup('r1')).toThrow(expect.objectContaining({ code: 'NOT_NEWEST' }));
    expect(s.getDoc().name).toBe('Mine');
  });

  it('writes outside a request keep a step each', async () => {
    const s = session();
    s.rename('A');
    s.rename('B');
    s.undo();
    expect(s.getDoc().name).toBe('A');
  });

  it("the person's own edit during a request keeps its own step", async () => {
    const s = session();
    s.assistantHistory.begin({ requestId: 'r1' });
    await assistantRename(s, 'Assistant');
    s.rename('Mine');
    s.assistantHistory.end({ requestId: 'r1', status: 'done' });
    s.undo();
    expect(s.getDoc().name).toBe('Assistant');
  });

  it('a request still undoes after a plain undo and redo', async () => {
    const s = session();
    s.assistantHistory.begin({ requestId: 'r1' });
    await assistantRename(s, 'Assistant');
    s.assistantHistory.end({ requestId: 'r1', status: 'done' });
    s.undo();
    s.redo();
    expect(s.getDoc().name).toBe('Assistant');
    await s.assistantHistory.undoGroup('r1');
    expect(s.getDoc().name).toBe('Before');
  });

  it('loading another document closes an open request', async () => {
    const s = session();
    const gen = s.docGeneration();
    s.assistantHistory.begin({ requestId: 'r1' });
    s.hydrate({ ...docWithBodies('Other'), rack: withBodies(startingRack()) });
    expect(s.docGeneration()).not.toBe(gen);
    await assistantRename(s, 'Late');
    s.assistantHistory.end({ requestId: 'r1', status: 'cancelled' });
    expect(() => s.assistantHistory.undoGroup('r1')).toThrow(expect.objectContaining({ code: 'NOTHING_TO_UNDO' }));
  });
});

