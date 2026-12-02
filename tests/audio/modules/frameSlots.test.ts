import { expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { chainSlots, checkChain } from '../../../src/modules/chain';
import { implicitFrameSlots } from '../../../src/embed/module/frameSlots';
import { noteSource, sourcesFor } from '../../../src/embed/module/sources';

it('validates every legacy note module with every offered source at setup', () => {
  for (const definition of MODULE_CATALOG.list()) {
    if (definition.kind !== 'midi' && definition.kind !== 'generator') continue;
    for (const source of sourcesFor(definition)) {
      expect(() => implicitFrameSlots(chainSlots([definition.id]), definition, source), `${definition.id}/${source}`).not.toThrow();
    }
  }
});

it('fits the legacy chord audition without repairing an explicit chain or mutating its input', () => {
  const definition = MODULE_CATALOG.get('ps.chord')!;
  const slots = chainSlots(['chord']);
  for (const source of ['piano', 'chords'] as const) {
    expect(() => checkChain([...slots, { slotId: 'source', ...noteSource(definition, source)!.instrument }])).toThrow();
    const fitted = implicitFrameSlots(slots, definition, source);
    expect(fitted[0].params?.notes).toBe(2);
    expect(slots[0].params?.notes).toBe(3);
  }
});
