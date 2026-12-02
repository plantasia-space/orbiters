# Modules

Everything that can sit in an Orbiter's sound rack, sorted by **what it is**, not by how it is built.

| Folder | Kind | What goes here |
| -- | -- | -- |
| `instruments/` | `instrument` | Makes sound: generators, players, synths (granular, the audio player, …). Only in the World's first stage. |
| `audio-effects/` | `effect` | Processes sound: filters, reverbs, delays, dynamics, … Anywhere in a sound rack after the instrument, and in every Moon and Star chain. |
| `midi-effects/` | `midi` | Processes notes and events before an instrument (arpeggiators, …). |
| `engines/` | — | Not modules: the code that runs them (today `faust/`: host, compiler, generated artifacts). |

Each module is one folder, one sub-folder per version (`v1/`, `v2/`, …) plus `latest.ts`.
How to build one: [MODULE_DESIGN_STANDARD.md](MODULE_DESIGN_STANDARD.md).

