# Audio effects

Modules of kind `effect`: they process sound. They follow the instrument in a World sound rack and make
up every Moon sound rack and the Star's main sound rack. `bitcrusher/` is the first real one. `faustTestGain/` is a throwaway that proves the FAUST
host and is replaced by the first real effect. `one/` holds the One family, one-knob effects with no
Output section (`category: 'one'`): one folder per module inside it, sharing the picture parts in
`one/scene.ts` and their DSP cores with the full modules in `engines/faust/lib/ps_mixbus.lib`.
Follow [STANDARD.md](STANDARD.md), the audio effects
standard, on top of [../MODULE_DESIGN_STANDARD.md](../MODULE_DESIGN_STANDARD.md).
