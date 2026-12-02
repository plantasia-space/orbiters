// The scene groups: the fixed sound→visual vocabulary (visual_design_standard.md, "Groups").
//
// A sound module suggests one group's 3D effect through its manifest's `scene`; a visual module
// belongs to one group. The group decides the cost tier. (`meter` is the sound side's: the wet meter a
// sound module of the group exports, `wetExport: true`; no visual module reads it.)

export const SCENE_GROUPS = Object.freeze([
  'granular', 'space', 'wobble', 'brightness', 'grit', 'position', 'pitch', 'time', 'ring', 'glow', 'lens',
] as const);
export type SceneGroup = (typeof SCENE_GROUPS)[number];

export interface SceneGroupSpec {
  /** The families it covers. */
  families: string;
  /** 0 = drives elements the scene already draws; 1 = its own pooled layer or pass. */
  tier: 0 | 1;
  /** The wet meter a sound module of this group exports, or null. */
  meter: 'wet' | null;
  /** The author adds it: no sound module suggests it (the World's Ring, the Glow, the Lens). */
  own?: true;
}

export const SCENE_GROUP_SPECS: Readonly<Record<SceneGroup, SceneGroupSpec>> = Object.freeze({
  granular: { families: 'granular', tier: 1, meter: null },
  space: { families: 'reverbs', tier: 0, meter: 'wet' },
  wobble: { families: 'chorus, phaser, tremolo, vibrato', tier: 0, meter: null },
  brightness: { families: 'filters, wah, EQ', tier: 0, meter: null },
  grit: { families: 'distortion, bitcrusher, saturation', tier: 1, meter: null },
  position: { families: 'panners, widener', tier: 0, meter: null },
  pitch: { families: 'pitch and frequency shifters', tier: 0, meter: null },
  time: { families: 'varispeed, stretch', tier: 0, meter: null },
  // No sound module suggests it: the World's scope ring, a module of its own.
  ring: { families: 'the scope ring', tier: 0, meter: null, own: true },
  // No sound module suggests it either: a halo the author adds to any body.
  glow: { families: 'the halo', tier: 0, meter: null, own: true },
  // Nor it: the camera's lens. Nothing is drawn, so it mounts on every preset.
  lens: { families: 'the camera lens', tier: 0, meter: null, own: true },
});
