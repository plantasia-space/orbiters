/**
 * A stepped musical parameter (a rate) reaches the assistant by the names its panel shows, never as a
 * bare index it has to turn into a note value itself.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { findParam } from '../../../src/audio/modules/schema';
import { stepNames } from '../../../src/ui/react/studio/assistant/assistantCapabilities';

const named = (moduleId: string, key: string) => {
  const definition = MODULE_CATALOG.list({ includeDeprecated: true }).find((d) => d.id.toLowerCase().includes(moduleId));
  if (!definition) throw new Error(`no ${moduleId}`);
  return { id: definition.id, line: stepNames(definition.id, findParam(definition.manifest, key)!) };
};

describe('rates by name', () => {
  it("lists every musical rate's steps", () => {
    const lines: string[] = [];
    for (const definition of MODULE_CATALOG.list({ includeDeprecated: true })) {
      const rate = findParam(definition.manifest, 'rate');
      if (rate?.type !== 'int') continue;
      const line = stepNames(definition.id, rate);
      lines.push(`${definition.id}: ${line}`);
      expect(line, definition.id).not.toBeNull();
    }
    expect(lines.length).toBeGreaterThan(3);
  });

  it("the arpeggiator's 1/16 is a named step", () => {
    const { line } = named('arpeggiator', 'rate');
    expect(line).toMatch(/\d+=1\/16(,|$)/);
  });
});
