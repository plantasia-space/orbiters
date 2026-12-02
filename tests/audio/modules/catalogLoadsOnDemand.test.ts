/**
 * A module no rack runs costs its description only: every FAUST module in the catalog fetches its
 * compiled program on first use (`loadWasm`), none carries it inline. An inline program rides in the
 * code every session loads before anything plays, whether or not the session runs that module.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';

describe('the module catalog', () => {
  it('carries no compiled program inline', () => {
    const inline = MODULE_CATALOG.list()
      .filter((definition) => typeof (definition as { dsp?: { wasmBase64?: unknown } }).dsp?.wasmBase64 === 'string')
      .map((definition) => definition.id);
    expect(MODULE_CATALOG.list().length).toBeGreaterThan(20);
    expect(inline).toEqual([]);
  });
});
