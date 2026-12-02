import { describe, expect, it, vi } from 'vitest';

import { createStudioSession } from '../../src/ui/react/studio/session/studioSession';
import { moonFixtureRack } from '../fixtures/moonFixtureRack';
import { docWithBodies } from '../fixtures/withBodies';

describe('preset rack loads in a Studio session', () => {
  it('replace the complete rack as one undoable edit', () => {
    const session = createStudioSession({ initialDoc: docWithBodies('Preset test'), persist: vi.fn() });
    const before = session.getDoc().rack;
    const next = structuredClone(before);
    next.mixer.params.moonLevel = -12;

    session.replaceRack(next);
    expect(session.getDoc().rack.mixer.params.moonLevel).toBe(-12);
    expect(session.view.getSnapshot().undoRedo.canUndo).toBe(true);

    session.undo();
    expect(session.getDoc().rack).toEqual(before);
    session.redo();
    expect(session.getDoc().rack.mixer.params.moonLevel).toBe(-12);
  });

  it('refuses a rack with an unsupported schema', () => {
    const session = createStudioSession({ initialDoc: docWithBodies('Preset test'), persist: vi.fn() });
    expect(() => session.replaceRack({ schemaVersion: 99, bodies: {} } as never)).toThrow(/invalidRack/);
    expect(session.view.getSnapshot().undoRedo.canUndo).toBe(false);
  });

  it('refuses a rack that breaks a rule no single edit could break', () => {
    const session = createStudioSession({ initialDoc: docWithBodies('Preset test'), persist: vi.fn() });
    const next = moonFixtureRack();
    // A sound module in a visual rack: it holds visual modules only.
    const sound = next.bodies.moon!.dimensions[0].sound.rack[0];
    next.bodies.world.dimensions[0].visual = {
      rack: [{ slotId: 'world.I.visual.1', moduleId: sound.moduleId, moduleVersion: sound.moduleVersion, on: true, params: {} }],
      panels: [],
    };
    // The refusal names the rule and where, for the words the preset dialog shows.
    expect(() => session.replaceRack(next)).toThrow(/rackStructure:MODULE_WRONG_DOMAIN@bodies\.world\.dimensions\[0\]\S* \S+ is a sound module/);
    expect(session.view.getSnapshot().undoRedo.canUndo).toBe(false);
  });

  it('never leaves a body picked that the loaded rack does not have', () => {
    const session = createStudioSession({ initialDoc: { ...docWithBodies('Preset test'), rack: moonFixtureRack() }, persist: vi.fn() });
    session.selectBody('moon');
    const moonless = { ...moonFixtureRack(), bodies: { ...moonFixtureRack().bodies, moon: null } };
    session.replaceRack(moonless);
    expect(session.view.getSnapshot().stage.body).toBe('world');
    session.undo();
    session.selectBody('moon');
    session.redo();
    expect(session.view.getSnapshot().stage.body).toBe('world');
  });
});
