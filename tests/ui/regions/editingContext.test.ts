import { describe, expect, it } from 'vitest';

import { editingContext } from '../../../src/ui/react/regions/editingContext';

describe('editingContext', () => {
  it('names a World, a Moon and the Star dimension by body and numeral', () => {
    expect(editingContext('EW::I')?.text).toBe('EW:I');
    expect(editingContext('moon:II')?.text).toBe('MOON:II');
    expect(editingContext('star:III')?.text).toBe('STAR:III');
  });
  it('carries the body glyph and names nothing for an id that is no dimension', () => {
    expect(editingContext('EW::II')?.icon).toBeTruthy();
    expect(editingContext('EW::IV')).toBeNull();
    expect(editingContext('X::I')).toBeNull();
    expect(editingContext('EW::I')?.icon).toBe(editingContext('EW::III')?.icon);
    expect(editingContext(null)).toBeNull();
  });
});
