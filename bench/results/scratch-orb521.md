# Audio benchmark

Regenerate with `npm run bench:audio`. Written by the run — do not hand-edit.

- **Machine** — Apple M1 Max, 10 cores, 32 GB, darwin 23.6.0 (arm64)
- **Browser** — Google Chrome 154.0.8037.97
- **Sample rate** — 44100 Hz, render quantum 128 frames
- **Track** — 30 s synthetic stereo, buffered — one full-track chunk, as the mobile path uploads it
- **Per case** — 10 s of audio × 5 passes, after one discarded warm-up
- **Automation** — 30 parameter writes per second per effect, scheduled on the audio thread
- **Worst case the graph permits** — 9 simultaneous effects per voice (3 dimension stages × 3 axes × 1 module)
- **Run at** — 2026-10-05T17:44:38.980Z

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
| `bitcrusher` | tone | graph | 0.0133 | 0.0122 | 0.0138 | 0.0077 |
| `bitcrusher` | faust | graph | 0.0084 | 0.0082 | 0.0085 | 0.0028 |
| `bitcrusher` | faust-voice | graph | 0.0089 | 0.0088 | 0.0094 | 0.0033 |
| `compressor` | tone | graph | 0.0084 | 0.0082 | 0.0088 | 0.0028 |
| `compressor` | faust | graph | 0.0273 | 0.0262 | 0.0341 | 0.0216 |
| `compressor` | faust-voice | graph | 0.0276 | 0.0261 | 0.028 | 0.022 |
| `filter` | tone | graph | 0.0072 | 0.0069 | 0.0085 | 0.0015 |
| `filter` | faust | graph | 0.0094 | 0.0092 | 0.0117 | 0.0038 |
| `filter` | faust-voice | graph | 0.0107 | 0.01 | 0.0109 | 0.0051 |
| `stage` | tone | graph | 0.0163 | 0.0155 | 0.0164 | 0.0106 |
| `stage` | faust | graph | 0.0389 | 0.0336 | 0.0472 | 0.0333 |
| `stage` | faust-voice | graph | 0.0394 | 0.0338 | 0.0673 | 0.0337 |
| `worst` | tone | graph | 0.0342 | 0.0326 | 0.0344 | 0.0285 |
| `worst` | faust | graph | 0.0905 | 0.0864 | 0.0925 | 0.0849 |
| `worst` | faust-voice | graph | 0.0894 | 0.0882 | 0.0988 | 0.0837 |
| `orbiters3` | tone | graph | 0.0348 | 0.0344 | 0.0387 | 0.0179 |
| `orbiters3` | faust | graph | 0.0875 | 0.0843 | 0.0921 | 0.0706 |
| `orbiters3` | faust-voice | graph | 0.1035 | 0.0966 | 0.1119 | 0.0866 |
| `grains · Grains 0 % · 1 orbiter` | app-js | kernel | 0.0001 | 0.0001 | 0.0004 | — |
| `grains · 12 /s × 120 ms · 1 orbiter` | app-js | kernel | 0.0008 | 0.0007 | 0.0013 | — |
| `grains · 50 /s × 120 ms · 1 orbiter` | app-js | kernel | 0.0018 | 0.0017 | 0.0022 | — |
| `grains · pool of 20 · 1 orbiter` | app-js | kernel | 0.0049 | 0.0046 | 0.0052 | — |
| `grains · Grains 0 % · 3 orbiters` | app-js | kernel | 0.0001 | 0.0001 | 0.0003 | — |
| `grains · 12 /s × 120 ms · 3 orbiters` | app-js | kernel | 0.002 | 0.0018 | 0.0025 | — |
| `grains · 50 /s × 120 ms · 3 orbiters` | app-js | kernel | 0.005 | 0.0048 | 0.0053 | — |
| `grains · pool of 20 · 3 orbiters` | app-js | kernel | 0.0149 | 0.0137 | 0.017 | — |
| `notes8.noteTest` | faust-voice | graph | 0.0122 | 0.0116 | 0.0133 | 0.0066 |
| `notes8.arpeggiator` | faust-voice | graph | 0.0552 | 0.0533 | 0.0653 | 0.0496 |
| `notes8.arpeggiator-shuffle` | faust-voice | graph | 0.0619 | 0.058 | 0.0706 | 0.0563 |
| `notes8.benchSynth` | faust-voice | graph | 0.1658 | 0.1605 | 0.1883 | 0.1602 |
| `notes8.arpeggiator-benchSynth` | faust-voice | graph | 0.2117 | 0.2091 | 0.2177 | 0.2061 |
| `notes8.arpeggiator-benchSynth-x9` | faust-voice | graph | 1.7511 | 1.6987 | 1.8468 | 1.7004 |
| `notes8.subtractive` | faust-voice | graph | 0.0635 | 0.0621 | 0.0666 | 0.0579 |
| `notes8.arpeggiator-subtractive` | faust-voice | graph | 0.1011 | 0.0999 | 0.1014 | 0.0955 |
| `notes8.arpeggiator-subtractive-x2` | faust-voice | graph | 0.2037 | 0.1982 | 0.2099 | 0.1925 |
| `notes8.arpeggiator-subtractive-x3` | faust-voice | graph | 0.3125 | 0.3029 | 0.3274 | 0.2956 |
| `notes8.arpeggiator-subtractive-x9` | faust-voice | graph | 0.9242 | 0.9109 | 1.0285 | 0.8735 |
| `notes8.sampler` | faust-voice | graph | 0.0299 | 0.0296 | 0.0305 | 0.0243 |
| `notes8.arpeggiator-sampler` | faust-voice | graph | 0.0673 | 0.0658 | 0.0707 | 0.0617 |
| `notes8.arpeggiator-sampler-loop` | faust-voice | graph | 0.0781 | 0.0714 | 0.0956 | 0.0725 |
| `notes8.arpeggiator-sampler-x9` | faust-voice | graph | 0.6267 | 0.6002 | 0.6664 | 0.576 |
| `notes8.noteEcho-subtractive` | faust-voice | graph | 0.079 | 0.0766 | 0.0832 | 0.0734 |
| `notes8.noteEcho3-subtractive` | faust-voice | graph | 0.0831 | 0.0809 | 0.0863 | 0.0775 |
| `notes8.velocity-subtractive` | faust-voice | graph | 0.0885 | 0.088 | 0.0902 | 0.0828 |
| `notes16.noteTest` | faust-voice | graph | 0.0151 | 0.0148 | 0.0168 | 0.0095 |
| `notes16.arpeggiator` | faust-voice | graph | 0.072 | 0.0701 | 0.0774 | 0.0664 |
| `notes16.arpeggiator-shuffle` | faust-voice | graph | 0.0744 | 0.072 | 0.0784 | 0.0687 |
| `notes16.benchSynth` | faust-voice | graph | 0.294 | 0.2875 | 0.3131 | 0.2883 |
| `notes16.arpeggiator-benchSynth` | faust-voice | graph | 0.3594 | 0.3536 | 0.3724 | 0.3538 |
| `notes16.arpeggiator-benchSynth-x9` | faust-voice | graph | 3.3861 | 3.2972 | 3.673 | 3.3354 |
| `notes16.subtractive` | faust-voice | graph | 0.1107 | 0.1061 | 0.1147 | 0.105 |
| `notes16.arpeggiator-subtractive` | faust-voice | graph | 0.1664 | 0.1661 | 0.1695 | 0.1608 |
| `notes16.arpeggiator-subtractive-x2` | faust-voice | graph | 0.3327 | 0.3306 | 0.3353 | 0.3215 |
| `notes16.arpeggiator-subtractive-x3` | faust-voice | graph | 0.5071 | 0.4983 | 0.535 | 0.4902 |
| `notes16.arpeggiator-subtractive-x9` | faust-voice | graph | 1.5139 | 1.4715 | 1.6002 | 1.4632 |
| `notes16.sampler` | faust-voice | graph | 0.05 | 0.0485 | 0.054 | 0.0444 |
| `notes16.arpeggiator-sampler` | faust-voice | graph | 0.1124 | 0.1073 | 0.1177 | 0.1068 |
| `notes16.arpeggiator-sampler-loop` | faust-voice | graph | 0.1071 | 0.104 | 0.1135 | 0.1015 |
| `notes16.arpeggiator-sampler-x9` | faust-voice | graph | 0.9153 | 0.9044 | 0.9307 | 0.8647 |
| `notes16.noteEcho-subtractive` | faust-voice | graph | 0.1313 | 0.1299 | 0.1413 | 0.1257 |
| `notes16.noteEcho3-subtractive` | faust-voice | graph | 0.1393 | 0.1361 | 0.1438 | 0.1337 |
| `notes16.velocity-subtractive` | faust-voice | graph | 0.1507 | 0.1494 | 0.1538 | 0.145 |

Floor (playback with no effects): **0.0056**.

**`bitcrusher`** — 
faust is 1.58× cheaper than tone.

**`compressor`** — 
tone is 3.29× cheaper than faust-voice.

**`filter`** — 
tone is 1.5× cheaper than faust-voice.

**`stage`** — 
tone is 2.42× cheaper than faust-voice.

**`worst`** — 
tone is 2.65× cheaper than faust.

**`orbiters3`** — 
tone is 2.98× cheaper than faust-voice.

## Every case

| case | method | cost (median) | min | max | what it measures |
| --- | --- | --- | --- | --- | --- |
| `floor` | graph | 0.0056 | 0.0054 | 0.0068 | One voice, no effects, no dimension stages. The cost of playback itself, and the baseline every effect cost is measured against. |
| `tone.bitcrusher` | graph | 0.0133 | 0.0122 | 0.0138 | One voice with a single BitCrusher — AudioWorklet running per-sample JavaScript. |
| `tone.compressor` | graph | 0.0084 | 0.0082 | 0.0088 | One voice with a single Compressor — native processor. |
| `tone.filter` | graph | 0.0072 | 0.0069 | 0.0085 | One voice with a single Biquad Filter — native processor. |
| `tone.stage` | graph | 0.0163 | 0.0155 | 0.0164 | One dimension stage fully populated: 3 effects in series. |
| `tone.worst` | graph | 0.0342 | 0.0326 | 0.0344 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `tone.orbiters3` | graph | 0.0348 | 0.0344 | 0.0387 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `app-js.grains.idle.x1` | kernel | 0.0001 | 0.0001 | 0.0004 | The early-out: Granular present, the track only. |
| `app-js.grains.d12.x1` | kernel | 0.0008 | 0.0007 | 0.0013 | The defaults, all grains. |
| `app-js.grains.cap.x1` | kernel | 0.0018 | 0.0017 | 0.0022 | At the overlap cap (6). |
| `app-js.grains.stress.x1` | kernel | 0.0049 | 0.0046 | 0.0052 | Cap lifted: the pool full, pitch ×2, half the grains reversed. |
| `app-js.grains.idle.x3` | kernel | 0.0001 | 0.0001 | 0.0003 | The early-out: Granular present, the track only. |
| `app-js.grains.d12.x3` | kernel | 0.002 | 0.0018 | 0.0025 | The defaults, all grains. |
| `app-js.grains.cap.x3` | kernel | 0.005 | 0.0048 | 0.0053 | At the overlap cap (6). |
| `app-js.grains.stress.x3` | kernel | 0.0149 | 0.0137 | 0.017 | Cap lifted: the pool full, pitch ×2, half the grains reversed. |
| `faust.bitcrusher` | graph | 0.0084 | 0.0082 | 0.0085 | One voice with a single Bitcrusher — compiled FAUST in an AudioWorklet. |
| `faust.compressor` | graph | 0.0273 | 0.0262 | 0.0341 | One voice with a single Compressor — compiled FAUST in an AudioWorklet. |
| `faust.filter` | graph | 0.0094 | 0.0092 | 0.0117 | One voice with a single Filters — compiled FAUST in an AudioWorklet. |
| `faust.stage` | graph | 0.0389 | 0.0336 | 0.0472 | One dimension stage fully populated: 3 effects in series. |
| `faust.worst` | graph | 0.0905 | 0.0864 | 0.0925 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `faust.orbiters3` | graph | 0.0875 | 0.0843 | 0.0921 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `faust-voice.bitcrusher` | graph | 0.0089 | 0.0088 | 0.0094 | One voice with a single Bitcrusher — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.compressor` | graph | 0.0276 | 0.0261 | 0.028 | One voice with a single Compressor — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.filter` | graph | 0.0107 | 0.01 | 0.0109 | One voice with a single Filters — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.stage` | graph | 0.0394 | 0.0338 | 0.0673 | One dimension stage fully populated: 3 effects in series. |
| `faust-voice.worst` | graph | 0.0894 | 0.0882 | 0.0988 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `faust-voice.orbiters3` | graph | 0.1035 | 0.0966 | 0.1119 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `faust-voice.notes8.noteTest` | graph | 0.0122 | 0.0116 | 0.0133 | A 8-lane note head: noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator` | graph | 0.0552 | 0.0533 | 0.0653 | A 8-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-shuffle` | graph | 0.0619 | 0.058 | 0.0706 | A 8-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.benchSynth` | graph | 0.1658 | 0.1605 | 0.1883 | A 8-lane note head: benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-benchSynth` | graph | 0.2117 | 0.2091 | 0.2177 | A 8-lane note head: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-benchSynth-x9` | graph | 1.7511 | 1.6987 | 1.8468 | 9 8-lane note heads: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.subtractive` | graph | 0.0635 | 0.0621 | 0.0666 | A 8-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive` | graph | 0.1011 | 0.0999 | 0.1014 | A 8-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x2` | graph | 0.2037 | 0.1982 | 0.2099 | 2 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x3` | graph | 0.3125 | 0.3029 | 0.3274 | 3 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x9` | graph | 0.9242 | 0.9109 | 1.0285 | 9 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.sampler` | graph | 0.0299 | 0.0296 | 0.0305 | A 8-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler` | graph | 0.0673 | 0.0658 | 0.0707 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-loop` | graph | 0.0781 | 0.0714 | 0.0956 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-x9` | graph | 0.6267 | 0.6002 | 0.6664 | 9 8-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.noteEcho-subtractive` | graph | 0.079 | 0.0766 | 0.0832 | A 8-lane note head: noteEchox2 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.noteEcho3-subtractive` | graph | 0.0831 | 0.0809 | 0.0863 | A 8-lane note head: noteEchox4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.velocity-subtractive` | graph | 0.0885 | 0.088 | 0.0902 | A 8-lane note head: velocity → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteTest` | graph | 0.0151 | 0.0148 | 0.0168 | A 16-lane note head: noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator` | graph | 0.072 | 0.0701 | 0.0774 | A 16-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-shuffle` | graph | 0.0744 | 0.072 | 0.0784 | A 16-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.benchSynth` | graph | 0.294 | 0.2875 | 0.3131 | A 16-lane note head: benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-benchSynth` | graph | 0.3594 | 0.3536 | 0.3724 | A 16-lane note head: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-benchSynth-x9` | graph | 3.3861 | 3.2972 | 3.673 | 9 16-lane note heads: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.subtractive` | graph | 0.1107 | 0.1061 | 0.1147 | A 16-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive` | graph | 0.1664 | 0.1661 | 0.1695 | A 16-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x2` | graph | 0.3327 | 0.3306 | 0.3353 | 2 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x3` | graph | 0.5071 | 0.4983 | 0.535 | 3 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x9` | graph | 1.5139 | 1.4715 | 1.6002 | 9 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.sampler` | graph | 0.05 | 0.0485 | 0.054 | A 16-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler` | graph | 0.1124 | 0.1073 | 0.1177 | A 16-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler-loop` | graph | 0.1071 | 0.104 | 0.1135 | A 16-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler-x9` | graph | 0.9153 | 0.9044 | 0.9307 | 9 16-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteEcho-subtractive` | graph | 0.1313 | 0.1299 | 0.1413 | A 16-lane note head: noteEchox2 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteEcho3-subtractive` | graph | 0.1393 | 0.1361 | 0.1438 | A 16-lane note head: noteEchox4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.velocity-subtractive` | graph | 0.1507 | 0.1494 | 0.1538 | A 16-lane note head: velocity → subtractive, 4 keys held, the transport running at 120 BPM. |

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

### `faust-voice.notes8.noteEcho-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.22223

```
8 note lanes
  → noteEchox2
  → subtractive
  → out
```

### `faust-voice.notes8.noteEcho3-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.20002

```
8 note lanes
  → noteEchox4
  → subtractive
  → out
```

### `faust-voice.notes8.velocity-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.2948

```
8 note lanes
  → velocity
  → subtractive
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

### `faust-voice.notes16.noteEcho-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.22223

```
16 note lanes
  → noteEchox2
  → subtractive
  → out
```

### `faust-voice.notes16.noteEcho3-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.32

```
16 note lanes
  → noteEchox4
  → subtractive
  → out
```

### `faust-voice.notes16.velocity-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.2948

```
16 note lanes
  → velocity
  → subtractive
  → out
```

