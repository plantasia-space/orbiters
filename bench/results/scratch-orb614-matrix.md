# Audio benchmark

Regenerate with `npm run bench:audio`. Written by the run — do not hand-edit.

- **Machine** — Apple M1 Max, 10 cores, 32 GB, darwin 23.6.0 (arm64)
- **Browser** — Google Chrome 154.0.8037.98
- **Sample rate** — 44100 Hz, render quantum 128 frames
- **Track** — 30 s synthetic stereo, buffered — one full-track chunk, as the mobile path uploads it
- **Per case** — 10 s of audio × 5 passes, after one discarded warm-up
- **Automation** — 30 parameter writes per second per effect, scheduled on the audio thread
- **Worst case the graph permits** — 9 simultaneous effects per voice (3 dimension stages × 3 axes × 1 module)
- **Run at** — 2026-10-12T19:56:42.127Z

`cost` is CPU seconds spent per second of audio produced. **1.00 means one full core, which is the underrun edge.** Lower is better.

## Implementations

| implementation | status | what it is |
| --- | --- | --- |
| **Web Audio** | measured | The browser's own processors at the compiled modules' working points: the reference. |
| **The app's own JavaScript DSP** | measured | Hand-written DSP that never came from Tone. Its fate is a separate decision from the catalogue port. |
| **FAUST** | measured | Compiled DSP: the modules the app ships. |
| **FAUST voice (play mode)** | measured | The same compiled modules, each dimension stage composed into one program and one AudioWorklet. |

## By subject

Only one implementation is measured so far, so there is nothing to compare yet.
A second one appears in this table automatically once it provides the same subjects.

| subject | implementation | method | cost (median) | min | max | net of floor |
| --- | --- | --- | --- | --- | --- | --- |
| `notes8.subtractive` | faust-voice | graph | 0.0471 | 0.0467 | 0.0493 | 0.0446 |
| `notes8.arpeggiator-subtractive` | faust-voice | graph | 0.0823 | 0.0805 | 0.0844 | 0.0797 |
| `notes8.arpeggiator-subtractive-x2` | faust-voice | graph | 0.1642 | 0.162 | 0.1661 | 0.1591 |
| `notes8.arpeggiator-subtractive-x3` | faust-voice | graph | 0.2473 | 0.2448 | 0.2539 | 0.2397 |
| `notes8.arpeggiator-subtractive-x9` | faust-voice | graph | 0.7573 | 0.745 | 0.8167 | 0.7344 |
| `notes8.fm` | faust-voice | graph | 0.0581 | 0.0558 | 0.0588 | 0.0555 |
| `notes8.arpeggiator-fm` | faust-voice | graph | 0.0945 | 0.0929 | 0.0964 | 0.0919 |
| `notes8.arpeggiator-fm-full` | faust-voice | graph | 0.0973 | 0.0909 | 0.1037 | 0.0948 |
| `notes8.arpeggiator-fm-alg8-full` | faust-voice | graph | 0.0958 | 0.0933 | 0.1011 | 0.0933 |
| `notes8.arpeggiator-fm-x9` | faust-voice | graph | 0.8473 | 0.8321 | 0.867 | 0.8245 |
| `notes8.analog` | faust-voice | graph | 0.1384 | 0.1363 | 0.1398 | 0.1358 |
| `notes8.arpeggiator-analog` | faust-voice | graph | 0.1715 | 0.166 | 0.176 | 0.169 |
| `notes8.arpeggiator-analog-full` | faust-voice | graph | 0.1709 | 0.1668 | 0.1769 | 0.1684 |
| `notes8.arpeggiator-analog-ring` | faust-voice | graph | 0.1721 | 0.1644 | 0.1749 | 0.1695 |
| `notes8.arpeggiator-analog-x9` | faust-voice | graph | 1.5619 | 1.5353 | 1.5704 | 1.539 |
| `notes8.wavetable` | faust-voice | graph | 0.1133 | 0.1115 | 0.1151 | 0.1108 |
| `notes8.arpeggiator-wavetable` | faust-voice | graph | 0.1522 | 0.1495 | 0.1544 | 0.1497 |
| `notes8.arpeggiator-wavetable-full` | faust-voice | graph | 0.1535 | 0.1521 | 0.1562 | 0.151 |
| `notes8.arpeggiator-wavetable-grid` | faust-voice | graph | 0.15 | 0.1455 | 0.1534 | 0.1475 |
| `notes8.arpeggiator-wavetable-u2` | faust-voice | graph | 0.1634 | 0.1598 | 0.167 | 0.1608 |
| `notes8.arpeggiator-wavetable-u4` | faust-voice | graph | 0.1339 | 0.1273 | 0.1401 | 0.1314 |
| `notes8.arpeggiator-wavetable-x9` | faust-voice | graph | 1.3687 | 1.3608 | 1.3891 | 1.3459 |
| `notes8.sampler` | faust-voice | graph | 0.0308 | 0.0291 | 0.033 | 0.0283 |
| `notes8.arpeggiator-sampler` | faust-voice | graph | 0.064 | 0.0605 | 0.0649 | 0.0615 |
| `notes8.arpeggiator-sampler-loop` | faust-voice | graph | 0.0647 | 0.0619 | 0.0664 | 0.0622 |
| `notes8.arpeggiator-sampler-x9` | faust-voice | graph | 0.5845 | 0.5671 | 0.5897 | 0.5617 |
| `notes8.pitchedPercussion` | faust-voice | graph | 0.0661 | 0.062 | 0.0682 | 0.0635 |
| `notes8.arpeggiator-pitchedPercussion` | faust-voice | graph | 0.0975 | 0.0966 | 0.1012 | 0.0949 |
| `notes8.arpeggiator-pitchedPercussion-x9` | faust-voice | graph | 0.8267 | 0.8173 | 0.8751 | 0.8039 |

Floor (playback with no effects): **0.0025**.

## Every case

| case | method | cost (median) | min | max | what it measures |
| --- | --- | --- | --- | --- | --- |
| `floor` | graph | 0.0025 | 0.0025 | 0.0027 | One voice, no effects, no dimension stages. The cost of playback itself, and the baseline every effect cost is measured against. |
| `faust-voice.notes8.subtractive` | graph | 0.0471 | 0.0467 | 0.0493 | A 8-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive` | graph | 0.0823 | 0.0805 | 0.0844 | A 8-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x2` | graph | 0.1642 | 0.162 | 0.1661 | 2 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x3` | graph | 0.2473 | 0.2448 | 0.2539 | 3 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x9` | graph | 0.7573 | 0.745 | 0.8167 | 9 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.fm` | graph | 0.0581 | 0.0558 | 0.0588 | A 8-lane note head: fm, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-fm` | graph | 0.0945 | 0.0929 | 0.0964 | A 8-lane note head: arpeggiator → fm, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-fm-full` | graph | 0.0973 | 0.0909 | 0.1037 | A 8-lane note head: arpeggiator → fm, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-fm-alg8-full` | graph | 0.0958 | 0.0933 | 0.1011 | A 8-lane note head: arpeggiator → fm, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-fm-x9` | graph | 0.8473 | 0.8321 | 0.867 | 9 8-lane note heads: arpeggiator → fm, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.analog` | graph | 0.1384 | 0.1363 | 0.1398 | A 8-lane note head: analog, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-analog` | graph | 0.1715 | 0.166 | 0.176 | A 8-lane note head: arpeggiator → analog, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-analog-full` | graph | 0.1709 | 0.1668 | 0.1769 | A 8-lane note head: arpeggiator → analog, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-analog-ring` | graph | 0.1721 | 0.1644 | 0.1749 | A 8-lane note head: arpeggiator → analog, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-analog-x9` | graph | 1.5619 | 1.5353 | 1.5704 | 9 8-lane note heads: arpeggiator → analog, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.wavetable` | graph | 0.1133 | 0.1115 | 0.1151 | A 8-lane note head: wavetable, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-wavetable` | graph | 0.1522 | 0.1495 | 0.1544 | A 8-lane note head: arpeggiator → wavetable, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-wavetable-full` | graph | 0.1535 | 0.1521 | 0.1562 | A 8-lane note head: arpeggiator → wavetable, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-wavetable-grid` | graph | 0.15 | 0.1455 | 0.1534 | A 8-lane note head: arpeggiator → wavetable, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-wavetable-u2` | graph | 0.1634 | 0.1598 | 0.167 | A 8-lane note head: arpeggiator → wavetableU2, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-wavetable-u4` | graph | 0.1339 | 0.1273 | 0.1401 | A 8-lane note head: arpeggiator → wavetableU4, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-wavetable-x9` | graph | 1.3687 | 1.3608 | 1.3891 | 9 8-lane note heads: arpeggiator → wavetable, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.sampler` | graph | 0.0308 | 0.0291 | 0.033 | A 8-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler` | graph | 0.064 | 0.0605 | 0.0649 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-loop` | graph | 0.0647 | 0.0619 | 0.0664 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-x9` | graph | 0.5845 | 0.5671 | 0.5897 | 9 8-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.pitchedPercussion` | graph | 0.0661 | 0.062 | 0.0682 | A 8-lane note head: pitchedPercussion, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-pitchedPercussion` | graph | 0.0975 | 0.0966 | 0.1012 | A 8-lane note head: arpeggiator → pitchedPercussion, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-pitchedPercussion-x9` | graph | 0.8267 | 0.8173 | 0.8751 | 9 8-lane note heads: arpeggiator → pitchedPercussion, 4 keys held, the transport running at 120 BPM. |

## Not measured

- **Web Audio — chain cases** — only 2 of 3 axes are provided, so stage, worst and orbiters3 are not comparable with a fully populated chain and were not run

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

### `faust-voice.notes8.subtractive`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.22223

```
8 note lanes
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11262

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive-x2`

Voices 2 · effects per voice 1 · automated parameters 0 · output RMS 0.22524

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive-x3`

Voices 3 · effects per voice 1 · automated parameters 0 · output RMS 0.33785

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.arpeggiator-subtractive-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 1.01356

```
8 note lanes
  → arpeggiator
  → subtractive
  → out
```

### `faust-voice.notes8.fm`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.31927

```
8 note lanes
  → fm
  → out
```

### `faust-voice.notes8.arpeggiator-fm`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.16234

```
8 note lanes
  → arpeggiator
  → fm
  → out
```

### `faust-voice.notes8.arpeggiator-fm-full`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.16248

```
8 note lanes
  → arpeggiator
  → fm
  → out
```

### `faust-voice.notes8.arpeggiator-fm-alg8-full`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.19213

```
8 note lanes
  → arpeggiator
  → fm
  → out
```

### `faust-voice.notes8.arpeggiator-fm-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 1.4611

```
8 note lanes
  → arpeggiator
  → fm
  → out
```

### `faust-voice.notes8.analog`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.25832

```
8 note lanes
  → analog
  → out
```

### `faust-voice.notes8.arpeggiator-analog`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.13028

```
8 note lanes
  → arpeggiator
  → analog
  → out
```

### `faust-voice.notes8.arpeggiator-analog-full`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.14682

```
8 note lanes
  → arpeggiator
  → analog
  → out
```

### `faust-voice.notes8.arpeggiator-analog-ring`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.13895

```
8 note lanes
  → arpeggiator
  → analog
  → out
```

### `faust-voice.notes8.arpeggiator-analog-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 1.17251

```
8 note lanes
  → arpeggiator
  → analog
  → out
```

### `faust-voice.notes8.wavetable`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.15591

```
8 note lanes
  → wavetable
  → out
```

### `faust-voice.notes8.arpeggiator-wavetable`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.07921

```
8 note lanes
  → arpeggiator
  → wavetable
  → out
```

### `faust-voice.notes8.arpeggiator-wavetable-full`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.1429

```
8 note lanes
  → arpeggiator
  → wavetable
  → out
```

### `faust-voice.notes8.arpeggiator-wavetable-grid`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.14683

```
8 note lanes
  → arpeggiator
  → wavetable
  → out
```

### `faust-voice.notes8.arpeggiator-wavetable-u2`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.06136

```
8 note lanes
  → arpeggiator
  → wavetableU2
  → out
```

### `faust-voice.notes8.arpeggiator-wavetable-u4`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.02401

```
8 note lanes
  → arpeggiator
  → wavetableU4
  → out
```

### `faust-voice.notes8.arpeggiator-wavetable-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 0.71291

```
8 note lanes
  → arpeggiator
  → wavetable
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

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.05217

```
8 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes8.arpeggiator-sampler-loop`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.05254

```
8 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes8.arpeggiator-sampler-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 0.46957

```
8 note lanes
  → arpeggiator
  → sampler
  → out
```

### `faust-voice.notes8.pitchedPercussion`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.02254

```
8 note lanes
  → pitchedPercussion
  → out
```

### `faust-voice.notes8.arpeggiator-pitchedPercussion`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.11977

```
8 note lanes
  → arpeggiator
  → pitchedPercussion
  → out
```

### `faust-voice.notes8.arpeggiator-pitchedPercussion-x9`

Voices 9 · effects per voice 1 · automated parameters 0 · output RMS 1.07789

```
8 note lanes
  → arpeggiator
  → pitchedPercussion
  → out
```

