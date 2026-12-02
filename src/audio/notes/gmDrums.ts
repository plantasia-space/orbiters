// General MIDI's percussion keys: GM Level 1 (35 … 81) and the keys GM Level 2 adds (27 … 34,
// 82 … 87), the map MIDI 2.0's Default Drum Note Map profile keeps. A kit that declares
// `layout: 'gm-drums'` (keyNames.ts) takes these names for every key it doesn't name itself. Each
// carries the standard's name and a short one (six characters at most) for a pad.

const GM_DRUMS: readonly (readonly [number, string, string])[] = [
  [27, 'High Q', 'HighQ'], [28, 'Slap', 'Slap'], [29, 'Scratch Push', 'ScrPsh'], [30, 'Scratch Pull', 'ScrPul'],
  [31, 'Sticks', 'Sticks'], [32, 'Square Click', 'SqClik'], [33, 'Metronome Click', 'MtClik'], [34, 'Metronome Bell', 'MtBell'],
  [35, 'Acoustic Bass Drum', 'Kick 2'], [36, 'Bass Drum 1', 'Kick'], [37, 'Side Stick', 'Rim'], [38, 'Acoustic Snare', 'Snare'],
  [39, 'Hand Clap', 'Clap'], [40, 'Electric Snare', 'ElSnr'], [41, 'Low Floor Tom', 'FlrLo'], [42, 'Closed Hi-Hat', 'HhTite'],
  [43, 'High Floor Tom', 'FlrHi'], [44, 'Pedal Hi-Hat', 'HhPedl'], [45, 'Low Tom', 'TomLo'], [46, 'Open Hi-Hat', 'HhOpen'],
  [47, 'Low-Mid Tom', 'TomMid'], [48, 'Hi-Mid Tom', 'TomHM'], [49, 'Crash Cymbal 1', 'Crash'], [50, 'High Tom', 'TomHi'],
  [51, 'Ride Cymbal 1', 'Ride'], [52, 'Chinese Cymbal', 'China'], [53, 'Ride Bell', 'RdBell'], [54, 'Tambourine', 'Tamb'],
  [55, 'Splash Cymbal', 'Splash'], [56, 'Cowbell', 'Cowbel'], [57, 'Crash Cymbal 2', 'Crash2'], [58, 'Vibraslap', 'Vibra'],
  [59, 'Ride Cymbal 2', 'Ride 2'], [60, 'Hi Bongo', 'BngHi'], [61, 'Low Bongo', 'BngLo'], [62, 'Mute Hi Conga', 'CngMut'],
  [63, 'Open Hi Conga', 'CngHi'], [64, 'Low Conga', 'CngLo'], [65, 'High Timbale', 'TimbHi'], [66, 'Low Timbale', 'TimbLo'],
  [67, 'High Agogo', 'AgoHi'], [68, 'Low Agogo', 'AgoLo'], [69, 'Cabasa', 'Cabasa'], [70, 'Maracas', 'Maraca'],
  [71, 'Short Whistle', 'WhisSh'], [72, 'Long Whistle', 'WhisLg'], [73, 'Short Guiro', 'GuiSh'], [74, 'Long Guiro', 'GuiLg'],
  [75, 'Claves', 'Clave'], [76, 'Hi Wood Block', 'BlkHi'], [77, 'Low Wood Block', 'BlkLo'], [78, 'Mute Cuica', 'CuiMut'],
  [79, 'Open Cuica', 'CuiOpn'], [80, 'Mute Triangle', 'TriMut'], [81, 'Open Triangle', 'TriOpn'],
  [82, 'Shaker', 'Shaker'], [83, 'Jingle Bell', 'Jingle'], [84, 'Belltree', 'BlTree'], [85, 'Castanets', 'Castan'],
  [86, 'Mute Surdo', 'SrdMut'], [87, 'Open Surdo', 'SrdOpn'],
];

/** A GM percussion key's name and pad name, by key; absent outside 27 … 87. */
export const GM_DRUM_NAMES: ReadonlyMap<number, { readonly name: string; readonly short: string }> = new Map(
  GM_DRUMS.map(([key, name, short]) => [key, Object.freeze({ name, short })]),
);
