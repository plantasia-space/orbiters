# Audio benchmark

Regenerate with `npm run bench:audio`. Written by the run — do not hand-edit.

- **Machine** — Apple M1 Max, 10 cores, 32 GB, darwin 23.6.0 (arm64)
- **Browser** — Google Chrome 154.0.8037.97
- **Sample rate** — 44100 Hz, render quantum 128 frames
- **Track** — 30 s synthetic stereo, buffered — one full-track chunk, as the mobile path uploads it
- **Per case** — 10 s of audio × 5 passes, after one discarded warm-up
- **Automation** — 30 parameter writes per second per effect, scheduled on the audio thread
- **Worst case the graph permits** — 9 simultaneous effects per voice (3 dimension stages × 3 axes × 1 module)
- **Run at** — 2026-10-05T17:19:52.314Z

`cost` is CPU seconds spent per second of audio produced. **1.00 means one full core, which is the underrun edge.** Lower is better.

## Implementations

| implementation | status | what it is |
| --- | --- | --- |
| **Tone.js** | measured | Tone's own processors at the compiled modules' working points: the reference. |
| **The app's own JavaScript DSP** | measured | Hand-written DSP that never came from Tone. Its fate is a separate decision from the catalogue port. |
| **FAUST** | measured | Compiled DSP: the modules the app ships. |
| **FAUST voice (play mode)** | measured | The same compiled modules, each dimension stage composed into one program and one AudioWorklet. |

## By subject

Where more than one implementation provides the same subject, they are compared
directly — same track, same chain, same automation, same run.

| subject | implementation | method | cost (median) | min | max | net of floor |
| --- | --- | --- | --- | --- | --- | --- |
| `bitcrusher` | tone | graph | 0.0118 | 0.0118 | 0.0122 | 0.0059 |
| `bitcrusher` | faust | graph | 0.0086 | 0.0084 | 0.0086 | 0.0027 |
| `bitcrusher` | faust-voice | graph | 0.0101 | 0.0089 | 0.0108 | 0.0043 |
| `compressor` | tone | graph | 0.0084 | 0.0082 | 0.0089 | 0.0026 |
| `compressor` | faust | graph | 0.0266 | 0.0253 | 0.0279 | 0.0207 |
| `compressor` | faust-voice | graph | 0.028 | 0.0259 | 0.035 | 0.0222 |
| `filter` | tone | graph | 0.0071 | 0.007 | 0.0083 | 0.0013 |
| `filter` | faust | graph | 0.009 | 0.009 | 0.0094 | 0.0032 |
| `filter` | faust-voice | graph | 0.0107 | 0.0097 | 0.0119 | 0.0048 |
| `stage` | tone | graph | 0.017 | 0.0162 | 0.0177 | 0.0112 |
| `stage` | faust | graph | 0.0312 | 0.0307 | 0.0326 | 0.0253 |
| `stage` | faust-voice | graph | 0.035 | 0.0326 | 0.0389 | 0.0291 |
| `worst` | tone | graph | 0.0343 | 0.033 | 0.0353 | 0.0284 |
| `worst` | faust | graph | 0.0823 | 0.0787 | 0.107 | 0.0764 |
| `worst` | faust-voice | graph | 0.0798 | 0.0791 | 0.0946 | 0.0739 |
| `orbiters3` | tone | graph | 0.0374 | 0.0367 | 0.0398 | 0.0199 |
| `orbiters3` | faust | graph | 0.1066 | 0.0936 | 0.1201 | 0.089 |
| `orbiters3` | faust-voice | graph | 0.0942 | 0.0886 | 0.0973 | 0.0766 |
| `grains · Grains 0 % · 1 orbiter` | app-js | kernel | 0.0001 | 0.0001 | 0.0003 | — |
| `grains · 12 /s × 120 ms · 1 orbiter` | app-js | kernel | 0.0008 | 0.0007 | 0.0012 | — |
| `grains · 50 /s × 120 ms · 1 orbiter` | app-js | kernel | 0.0018 | 0.0017 | 0.0023 | — |
| `grains · pool of 20 · 1 orbiter` | app-js | kernel | 0.0048 | 0.0047 | 0.0052 | — |
| `grains · Grains 0 % · 3 orbiters` | app-js | kernel | 0.0002 | 0.0001 | 0.0003 | — |
| `grains · 12 /s × 120 ms · 3 orbiters` | app-js | kernel | 0.0022 | 0.0019 | 0.0026 | — |
| `grains · 50 /s × 120 ms · 3 orbiters` | app-js | kernel | 0.0055 | 0.0049 | 0.0056 | — |
| `grains · pool of 20 · 3 orbiters` | app-js | kernel | 0.0142 | 0.0139 | 0.0146 | — |
| `notes8.noteTest` | faust-voice | graph | 0.0117 | 0.0115 | 0.0124 | 0.0058 |
| `notes8.arpeggiator` | faust-voice | graph | 0.052 | 0.0494 | 0.055 | 0.0461 |
| `notes8.arpeggiator-shuffle` | faust-voice | graph | 0.0524 | 0.0514 | 0.054 | 0.0465 |
| `notes8.benchSynth` | faust-voice | graph | 0.1426 | 0.1418 | 0.1527 | 0.1367 |
| `notes8.arpeggiator-benchSynth` | faust-voice | graph | 0.1891 | 0.1852 | 0.1907 | 0.1833 |
| `notes8.arpeggiator-benchSynth-x9` | faust-voice | graph | 1.7628 | 1.703 | 1.8039 | 1.7101 |
| `notes8.subtractive` | faust-voice | graph | 0.0627 | 0.0623 | 0.0651 | 0.0568 |
| `notes8.arpeggiator-subtractive` | faust-voice | graph | 0.1027 | 0.1015 | 0.1053 | 0.0968 |
| `notes8.arpeggiator-subtractive-x2` | faust-voice | graph | 0.2059 | 0.1987 | 0.2267 | 0.1942 |
| `notes8.arpeggiator-subtractive-x3` | faust-voice | graph | 0.3127 | 0.3048 | 0.3382 | 0.2951 |
| `notes8.arpeggiator-subtractive-x9` | faust-voice | graph | 0.9731 | 0.9261 | 1.0237 | 0.9204 |
| `notes8.sampler` | faust-voice | graph | 0.0301 | 0.029 | 0.0318 | 0.0242 |
| `notes8.arpeggiator-sampler` | faust-voice | graph | 0.0703 | 0.0688 | 0.0706 | 0.0644 |
| `notes8.arpeggiator-sampler-loop` | faust-voice | graph | 0.0707 | 0.0699 | 0.0714 | 0.0648 |
| `notes8.arpeggiator-sampler-x9` | faust-voice | graph | 0.6146 | 0.6067 | 0.6206 | 0.5619 |
| `notes16.noteTest` | faust-voice | graph | 0.0149 | 0.0149 | 0.015 | 0.009 |
| `notes16.arpeggiator` | faust-voice | graph | 0.0708 | 0.0698 | 0.072 | 0.0649 |
| `notes16.arpeggiator-shuffle` | faust-voice | graph | 0.0752 | 0.0743 | 0.0766 | 0.0694 |
| `notes16.benchSynth` | faust-voice | graph | 0.2917 | 0.2847 | 0.2936 | 0.2859 |
| `notes16.arpeggiator-benchSynth` | faust-voice | graph | 0.3406 | 0.3368 | 0.3459 | 0.3347 |
| `notes16.arpeggiator-benchSynth-x9` | faust-voice | graph | 3.0283 | 2.9904 | 3.3067 | 2.9755 |
| `notes16.subtractive` | faust-voice | graph | 0.11 | 0.1059 | 0.1157 | 0.1042 |
| `notes16.arpeggiator-subtractive` | faust-voice | graph | 0.1694 | 0.1634 | 0.1843 | 0.1635 |
| `notes16.arpeggiator-subtractive-x2` | faust-voice | graph | 0.3407 | 0.3213 | 0.4319 | 0.329 |
| `notes16.arpeggiator-subtractive-x3` | faust-voice | graph | 0.6185 | 0.506 | 0.6428 | 0.601 |
| `notes16.arpeggiator-subtractive-x9` | faust-voice | graph | 1.4206 | 1.3908 | 1.5694 | 1.3678 |
| `notes16.sampler` | faust-voice | graph | 0.0442 | 0.0436 | 0.047 | 0.0384 |
| `notes16.arpeggiator-sampler` | faust-voice | graph | 0.0991 | 0.0963 | 0.1033 | 0.0932 |
| `notes16.arpeggiator-sampler-loop` | faust-voice | graph | 0.098 | 0.0958 | 0.1052 | 0.0921 |
| `notes16.arpeggiator-sampler-x9` | faust-voice | graph | 0.9104 | 0.8731 | 0.9197 | 0.8576 |
| `mainBus` | none | graph | 0.0062 | 0.0062 | 0.0066 | 0.0004 |
| `mainBus` | none | graph | 0.0064 | 0.0062 | 0.0077 | 0.0006 |
| `mainBus` | none | graph | 0.0068 | 0.0067 | 0.0069 | 0.0009 |
| `mainBus` | none | graph | 0.007 | 0.0067 | 0.0072 | 0.0012 |

Floor (playback with no effects): **0.0059**.

**`bitcrusher`** — 
faust is 1.38× cheaper than tone.

**`compressor`** — 
tone is 3.32× cheaper than faust-voice.

**`filter`** — 
tone is 1.5× cheaper than faust-voice.

**`stage`** — 
tone is 2.06× cheaper than faust-voice.

**`worst`** — 
tone is 2.4× cheaper than faust.

**`orbiters3`** — 
tone is 2.85× cheaper than faust.

## Every case

| case | method | cost (median) | min | max | what it measures |
| --- | --- | --- | --- | --- | --- |
| `floor` | graph | 0.0059 | 0.0055 | 0.006 | One voice, no effects, no dimension stages. The cost of playback itself, and the baseline every effect cost is measured against. |
| `tone.bitcrusher` | graph | 0.0118 | 0.0118 | 0.0122 | One voice with a single BitCrusher — AudioWorklet running per-sample JavaScript. |
| `tone.compressor` | graph | 0.0084 | 0.0082 | 0.0089 | One voice with a single Compressor — native processor. |
| `tone.filter` | graph | 0.0071 | 0.007 | 0.0083 | One voice with a single Biquad Filter — native processor. |
| `tone.stage` | graph | 0.017 | 0.0162 | 0.0177 | One dimension stage fully populated: 3 effects in series. |
| `tone.worst` | graph | 0.0343 | 0.033 | 0.0353 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `tone.orbiters3` | graph | 0.0374 | 0.0367 | 0.0398 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `app-js.grains.idle.x1` | kernel | 0.0001 | 0.0001 | 0.0003 | The early-out: Granular present, the track only. |
| `app-js.grains.d12.x1` | kernel | 0.0008 | 0.0007 | 0.0012 | The defaults, all grains. |
| `app-js.grains.cap.x1` | kernel | 0.0018 | 0.0017 | 0.0023 | At the overlap cap (6). |
| `app-js.grains.stress.x1` | kernel | 0.0048 | 0.0047 | 0.0052 | Cap lifted: the pool full, pitch ×2, half the grains reversed. |
| `app-js.grains.idle.x3` | kernel | 0.0002 | 0.0001 | 0.0003 | The early-out: Granular present, the track only. |
| `app-js.grains.d12.x3` | kernel | 0.0022 | 0.0019 | 0.0026 | The defaults, all grains. |
| `app-js.grains.cap.x3` | kernel | 0.0055 | 0.0049 | 0.0056 | At the overlap cap (6). |
| `app-js.grains.stress.x3` | kernel | 0.0142 | 0.0139 | 0.0146 | Cap lifted: the pool full, pitch ×2, half the grains reversed. |
| `faust.bitcrusher` | graph | 0.0086 | 0.0084 | 0.0086 | One voice with a single Bitcrusher — compiled FAUST in an AudioWorklet. |
| `faust.compressor` | graph | 0.0266 | 0.0253 | 0.0279 | One voice with a single Compressor — compiled FAUST in an AudioWorklet. |
| `faust.filter` | graph | 0.009 | 0.009 | 0.0094 | One voice with a single Filters — compiled FAUST in an AudioWorklet. |
| `faust.stage` | graph | 0.0312 | 0.0307 | 0.0326 | One dimension stage fully populated: 3 effects in series. |
| `faust.worst` | graph | 0.0823 | 0.0787 | 0.107 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `faust.orbiters3` | graph | 0.1066 | 0.0936 | 0.1201 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `faust-voice.bitcrusher` | graph | 0.0101 | 0.0089 | 0.0108 | One voice with a single Bitcrusher — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.compressor` | graph | 0.028 | 0.0259 | 0.035 | One voice with a single Compressor — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.filter` | graph | 0.0107 | 0.0097 | 0.0119 | One voice with a single Filters — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.stage` | graph | 0.035 | 0.0326 | 0.0389 | One dimension stage fully populated: 3 effects in series. |
| `faust-voice.worst` | graph | 0.0798 | 0.0791 | 0.0946 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `faust-voice.orbiters3` | graph | 0.0942 | 0.0886 | 0.0973 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `faust-voice.notes8.noteTest` | graph | 0.0117 | 0.0115 | 0.0124 | A 8-lane note head: noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator` | graph | 0.052 | 0.0494 | 0.055 | A 8-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-shuffle` | graph | 0.0524 | 0.0514 | 0.054 | A 8-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.benchSynth` | graph | 0.1426 | 0.1418 | 0.1527 | A 8-lane note head: benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-benchSynth` | graph | 0.1891 | 0.1852 | 0.1907 | A 8-lane note head: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-benchSynth-x9` | graph | 1.7628 | 1.703 | 1.8039 | 9 8-lane note heads: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.subtractive` | graph | 0.0627 | 0.0623 | 0.0651 | A 8-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive` | graph | 0.1027 | 0.1015 | 0.1053 | A 8-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x2` | graph | 0.2059 | 0.1987 | 0.2267 | 2 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x3` | graph | 0.3127 | 0.3048 | 0.3382 | 3 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x9` | graph | 0.9731 | 0.9261 | 1.0237 | 9 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.sampler` | graph | 0.0301 | 0.029 | 0.0318 | A 8-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler` | graph | 0.0703 | 0.0688 | 0.0706 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-loop` | graph | 0.0707 | 0.0699 | 0.0714 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-x9` | graph | 0.6146 | 0.6067 | 0.6206 | 9 8-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteTest` | graph | 0.0149 | 0.0149 | 0.015 | A 16-lane note head: noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator` | graph | 0.0708 | 0.0698 | 0.072 | A 16-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-shuffle` | graph | 0.0752 | 0.0743 | 0.0766 | A 16-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.benchSynth` | graph | 0.2917 | 0.2847 | 0.2936 | A 16-lane note head: benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-benchSynth` | graph | 0.3406 | 0.3368 | 0.3459 | A 16-lane note head: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-benchSynth-x9` | graph | 3.0283 | 2.9904 | 3.3067 | 9 16-lane note heads: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.subtractive` | graph | 0.11 | 0.1059 | 0.1157 | A 16-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive` | graph | 0.1694 | 0.1634 | 0.1843 | A 16-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x2` | graph | 0.3407 | 0.3213 | 0.4319 | 2 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x3` | graph | 0.6185 | 0.506 | 0.6428 | 3 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x9` | graph | 1.4206 | 1.3908 | 1.5694 | 9 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.sampler` | graph | 0.0442 | 0.0436 | 0.047 | A 16-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler` | graph | 0.0991 | 0.0963 | 0.1033 | A 16-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler-loop` | graph | 0.098 | 0.0958 | 0.1052 | A 16-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler-x9` | graph | 0.9104 | 0.8731 | 0.9197 | 9 16-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `mainBus.noMoon` | graph | 0.0062 | 0.0062 | 0.0066 | The main bus with no Moon and an empty Star: the mixer only. |
| `mainBus.emptyMoon` | graph | 0.0064 | 0.0062 | 0.0077 | The main bus with an empty Moon: its branch stays disconnected. |
| `mainBus.moonSend0` | graph | 0.0068 | 0.0067 | 0.0069 | A Moon holding one stage (a plain gain), its send at 0: the return stays wired for a tail. |
| `mainBus.moonSend1` | graph | 0.007 | 0.0067 | 0.0072 | The same Moon at full send, for comparison. |

Every number here is a FLOOR: offline rendering runs the real processors but leaves out
the OS audio callback and the main-thread work feeding the graph. See `bench/README.md`
for what that does and does not let you conclude.

## Module graph per case

### `floor`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.24888

```
Player
  → Gain(normalization)
  → Gain(input level)
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `tone.bitcrusher`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.11954

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | BitCrusher | AudioWorklet running per-sample JavaScript | bits 8 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → tone:bitcrusher[x] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `tone.compressor`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.12601

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| y | Compressor | native processor | threshold -24, ratio 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → tone:compressor[y] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `tone.filter`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.11256

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| z | Biquad Filter | native processor | frequency 2000, Q 2 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → tone:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `tone.stage`

Voices 1 · effects per voice 3 · automated parameters 3 · output RMS 0.11866

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | BitCrusher | AudioWorklet running per-sample JavaScript | bits 8 |
| y | Compressor | native processor | threshold -24, ratio 4 |
| z | Biquad Filter | native processor | frequency 2000, Q 2 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → tone:bitcrusher[x] → tone:compressor[y] → tone:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `tone.worst`

Voices 1 · effects per voice 9 · automated parameters 9 · output RMS 0.07816

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | BitCrusher | AudioWorklet running per-sample JavaScript | bits 8 |
| y | Compressor | native processor | threshold -24, ratio 4 |
| z | Biquad Filter | native processor | frequency 2000, Q 2 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → tone:bitcrusher[x] → tone:compressor[y] → tone:filter[z] → Channel(deck panner) → Gain(stage out)}
  → EW::II{Gain(-1dB stage trim) → tone:bitcrusher[x] → tone:compressor[y] → tone:filter[z] → Channel(deck panner) → Gain(stage out)}
  → EW::III{Gain(-1dB stage trim) → tone:bitcrusher[x] → tone:compressor[y] → tone:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `tone.orbiters3`

Voices 3 · effects per voice 3 · automated parameters 9 · output RMS 0.35596

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | BitCrusher | AudioWorklet running per-sample JavaScript | bits 8 |
| y | Compressor | native processor | threshold -24, ratio 4 |
| z | Biquad Filter | native processor | frequency 2000, Q 2 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → tone:bitcrusher[x] → tone:compressor[y] → tone:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Meter
  → → shared mix bus
```

### `app-js.grains.idle.x1`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 0
}
```

### `app-js.grains.d12.x1`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 1,
  "density": 12,
  "sizeSec": 0.12
}
```

### `app-js.grains.cap.x1`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 1,
  "density": 50,
  "sizeSec": 0.12
}
```

### `app-js.grains.stress.x1`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 1,
  "density": 80,
  "sizeSec": 0.5,
  "semitones": 12,
  "reverse": 0.5
}
```

### `app-js.grains.idle.x3`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 0
}
```

### `app-js.grains.d12.x3`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 1,
  "density": 12,
  "sizeSec": 0.12
}
```

### `app-js.grains.cap.x3`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 1,
  "density": 50,
  "sizeSec": 0.12
}
```

### `app-js.grains.stress.x3`

Kernel call · 3445 quanta of 128 frames · grain pool 20

```
{
  "mix": 1,
  "density": 80,
  "sizeSec": 0.5,
  "semitones": 12,
  "reverse": 0.5
}
```

### `faust.bitcrusher`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.11936

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.compressor`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.05893

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:compressor[y] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.filter`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.12103

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.stage`

Voices 1 · effects per voice 3 · automated parameters 2 · output RMS 0.05981

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.worst`

Voices 1 · effects per voice 9 · automated parameters 6 · output RMS 0.03224

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Channel(deck panner) → Gain(stage out)}
  → EW::II{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Channel(deck panner) → Gain(stage out)}
  → EW::III{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.orbiters3`

Voices 3 · effects per voice 3 · automated parameters 6 · output RMS 0.17944

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Meter
  → → shared mix bus
```

### `faust-voice.bitcrusher`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.11936

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x]} → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.compressor`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.05893

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{compressor[y]} → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.filter`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.12103

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{filter[z]} → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.stage`

Voices 1 · effects per voice 3 · automated parameters 2 · output RMS 0.05981

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.worst`

Voices 1 · effects per voice 9 · automated parameters 6 · output RMS 0.03224

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Channel(deck panner) → Gain(stage out)}
  → EW::II{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Channel(deck panner) → Gain(stage out)}
  → EW::III{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.orbiters3`

Voices 3 · effects per voice 3 · automated parameters 6 · output RMS 0.17944

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Channel(deck panner) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Meter
  → → shared mix bus
```

### `faust-voice.notes8.noteTest`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.18202

```
8 note lanes
  → noteTest
  → out
```

### `faust-voice.notes8.arpeggiator`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11447

```
8 note lanes
  → arpeggiator
  → noteTest
  → out
```

### `faust-voice.notes8.arpeggiator-shuffle`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11394

```
8 note lanes
  → arpeggiator
  → noteTest
  → out
```

### `faust-voice.notes8.benchSynth`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.08746

```
8 note lanes
  → benchSynth
  → out
```

### `faust-voice.notes8.arpeggiator-benchSynth`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.06302

```
8 note lanes
  → arpeggiator
  → benchSynth
  → out
```

### `faust-voice.notes8.arpeggiator-benchSynth-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 0.56721

```
8 note lanes
  → arpeggiator
  → benchSynth
  → out
```

### `faust-voice.notes8.subtractive`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.22223

```
8 note lanes
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11196

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive-x2`

Voices 2 · effects per voice 1 · automated parameters 0 · output RMS 0.22392

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive-x3`

Voices 3 · effects per voice 1 · automated parameters 0 · output RMS 0.33587

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 1.00762

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.sampler`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.05309

```
8 note lanes
  → sampler
  → out
```

### `faust-voice.notes8.arpeggiator-sampler`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.05218

```
8 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes8.arpeggiator-sampler-loop`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.04729

```
8 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes8.arpeggiator-sampler-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 0.4696

```
8 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes16.noteTest`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.18202

```
16 note lanes
  → noteTest
  → out
```

### `faust-voice.notes16.arpeggiator`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11447

```
16 note lanes
  → arpeggiator
  → noteTest
  → out
```

### `faust-voice.notes16.arpeggiator-shuffle`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11394

```
16 note lanes
  → arpeggiator
  → noteTest
  → out
```

### `faust-voice.notes16.benchSynth`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.08746

```
16 note lanes
  → benchSynth
  → out
```

### `faust-voice.notes16.arpeggiator-benchSynth`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.06302

```
16 note lanes
  → arpeggiator
  → benchSynth
  → out
```

### `faust-voice.notes16.arpeggiator-benchSynth-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 0.56721

```
16 note lanes
  → arpeggiator
  → benchSynth
  → out
```

### `faust-voice.notes16.subtractive`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.22223

```
16 note lanes
  → subtractive
  → out
```

### `faust-voice.notes16.arpeggiator-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11196

```
16 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes16.arpeggiator-subtractive-x2`

Voices 2 · effects per voice 1 · automated parameters 0 · output RMS 0.22392

```
16 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes16.arpeggiator-subtractive-x3`

Voices 3 · effects per voice 1 · automated parameters 0 · output RMS 0.33587

```
16 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes16.arpeggiator-subtractive-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 1.00762

```
16 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes16.sampler`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.05309

```
16 note lanes
  → sampler
  → out
```

### `faust-voice.notes16.arpeggiator-sampler`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.05218

```
16 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes16.arpeggiator-sampler-loop`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.04729

```
16 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes16.arpeggiator-sampler-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 0.4696

```
16 note lanes
  → arpeggiator
  → sampler
  → out
```

### `mainBus.noMoon`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.24888

```
Player
  → Gain(normalization)
  → Gain(input level)
  → MainBus{no Moon}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `mainBus.emptyMoon`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.24888

```
Player
  → Gain(normalization)
  → Gain(input level)
  → MainBus{empty Moon}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `mainBus.moonSend0`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.24888

```
Player
  → Gain(normalization)
  → Gain(input level)
  → MainBus{Moon stage, send 0}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `mainBus.moonSend1`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.42493

```
Player
  → Gain(normalization)
  → Gain(input level)
  → MainBus{Moon stage, send 1}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

