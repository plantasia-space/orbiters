import { QUANTIZE_PRESETS } from 'plantasia.space-design/react/timeline/quantize';

/**
 * Launch-grid options for the pickers. In a ROOM, 'none' is removed: a shared start or seek has to
 * name a boundary every client agrees on, so "no grid" cannot be honoured there — and an option the
 * app silently overrides is worse than one it doesn't offer. Solo keeps the full list.
 */
export function launchGridPresets(roomActive: boolean) {
  return roomActive ? QUANTIZE_PRESETS.filter((preset) => preset.id !== 'none') : QUANTIZE_PRESETS;
}
