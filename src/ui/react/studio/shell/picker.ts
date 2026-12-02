/**
 * Only a desktop focuses a picker's filter on open: a mouse or trackpad that hovers, on a screen wider
 * than a phone. On a phone, focusing it would raise the keyboard over the list (a phone can claim a
 * fine pointer, so its width rules it out too); there you pick from the list, and tap the filter to type.
 */
export const focusFilterOnOpen = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: fine) and (hover: hover) and (min-width: 641px)').matches;

/** A picker's filter keeps an item whose name (its first keyword) holds what was typed ("comp": Compressor). */
export const byName = (_value: string, search: string, keywords?: string[]) =>
  (keywords?.[0] ?? '').toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;
