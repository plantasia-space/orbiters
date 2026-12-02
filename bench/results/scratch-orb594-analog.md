# Audio benchmark

Regenerate with `npm run bench:audio`. Written by the run — do not hand-edit.

- **Machine** — Apple M1 Max, 10 cores, 32 GB, darwin 23.6.0 (arm64)
- **Browser** — Google Chrome 154.0.8037.98
- **Sample rate** — 44100 Hz, render quantum 128 frames
- **Track** — 30 s synthetic stereo, buffered — one full-track chunk, as the mobile path uploads it
- **Per case** — 10 s of audio × 5 passes, after one discarded warm-up
- **Automation** — 30 parameter writes per second per effect, scheduled on the audio thread
- **Worst case the graph permits** — 9 simultaneous effects per voice (3 dimension stages × 3 axes × 1 module)
- **Run at** — 2026-10-08T19:44:18.191Z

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
| `notes8.subtractive` | faust-voice | graph | 0.0631 | 0.0628 | 0.0652 | 0.0605 |
| `notes8.drums-hybridDrumSynth` | faust-voice | graph | 0.0352 | 0.0346 | 0.0387 | 0.0327 |
| `notes8.drums-analogDrumSynth` | faust-voice | graph | 0.1047 | 0.1007 | 0.117 | 0.1021 |
| `notes8.drums-analogDrumSynth-heavy` | faust-voice | graph | 0.1031 | 0.1025 | 0.1085 | 0.1006 |
| `notes8.drums-analogDrumSynth-x9` | faust-voice | graph | 0.883 | 0.8723 | 0.9395 | 0.8597 |
| `notes16.subtractive` | faust-voice | graph | 0.1106 | 0.1084 | 0.1157 | 0.108 |
| `notes16.drums-hybridDrumSynth` | faust-voice | graph | 0.0711 | 0.0692 | 0.08 | 0.0686 |
| `notes16.drums-analogDrumSynth` | faust-voice | graph | 0.205 | 0.1995 | 0.2379 | 0.2025 |
| `notes16.drums-analogDrumSynth-heavy` | faust-voice | graph | 0.1962 | 0.1939 | 0.2106 | 0.1936 |
| `notes16.drums-analogDrumSynth-x9` | faust-voice | graph | 1.6839 | 1.6804 | 1.739 | 1.6607 |

Floor (playback with no effects): **0.0026**.

## Every case

| case | method | cost (median) | min | max | what it measures |
| --- | --- | --- | --- | --- | --- |
| `floor` | graph | 0.0026 | 0.0025 | 0.0027 | One voice, no effects, no dimension stages. The cost of playback itself, and the baseline every effect cost is measured against. |
| `faust-voice.notes8.subtractive` | graph | 0.0631 | 0.0628 | 0.0652 | A 8-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.drums-hybridDrumSynth` | graph | 0.0352 | 0.0346 | 0.0387 | A 8-lane note head: Drum Sequencer → hybridDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes8.drums-analogDrumSynth` | graph | 0.1047 | 0.1007 | 0.117 | A 8-lane note head: Drum Sequencer → analogDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes8.drums-analogDrumSynth-heavy` | graph | 0.1031 | 0.1025 | 0.1085 | A 8-lane note head: Drum Sequencer → analogDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes8.drums-analogDrumSynth-x9` | graph | 0.883 | 0.8723 | 0.9395 | 9 8-lane note heads: Drum Sequencer → analogDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes16.subtractive` | graph | 0.1106 | 0.1084 | 0.1157 | A 16-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.drums-hybridDrumSynth` | graph | 0.0711 | 0.0692 | 0.08 | A 16-lane note head: Drum Sequencer → hybridDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes16.drums-analogDrumSynth` | graph | 0.205 | 0.1995 | 0.2379 | A 16-lane note head: Drum Sequencer → analogDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes16.drums-analogDrumSynth-heavy` | graph | 0.1962 | 0.1939 | 0.2106 | A 16-lane note head: Drum Sequencer → analogDrumSynth, its default beat, the transport running at 120 BPM. |
| `faust-voice.notes16.drums-analogDrumSynth-x9` | graph | 1.6839 | 1.6804 | 1.739 | 9 16-lane note heads: Drum Sequencer → analogDrumSynth, its default beat, the transport running at 120 BPM. |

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

### `faust-voice.notes8.drums-hybridDrumSynth`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.0198

```
8 note lanes
  → hybridDrumSynth
  → out
```

### `faust-voice.notes8.drums-analogDrumSynth`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.02792

```
8 note lanes
  → analogDrumSynth
  → out
```

### `faust-voice.notes8.drums-analogDrumSynth-heavy`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.06043

```
8 note lanes
  → analogDrumSynth
  → out
```

### `faust-voice.notes8.drums-analogDrumSynth-x9`

Voices 9 · effects per voice 0 · automated parameters 0 · output RMS 0.25124

```
8 note lanes
  → analogDrumSynth
  → out
```

### `faust-voice.notes16.subtractive`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.22223

```
16 note lanes
  → subtractive
  → out
```

### `faust-voice.notes16.drums-hybridDrumSynth`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.01951

```
16 note lanes
  → hybridDrumSynth
  → out
```

### `faust-voice.notes16.drums-analogDrumSynth`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.02798

```
16 note lanes
  → analogDrumSynth
  → out
```

### `faust-voice.notes16.drums-analogDrumSynth-heavy`

Voices 1 · effects per voice 0 · automated parameters 0 · output RMS 0.06043

```
16 note lanes
  → analogDrumSynth
  → out
```

### `faust-voice.notes16.drums-analogDrumSynth-x9`

Voices 9 · effects per voice 0 · automated parameters 0 · output RMS 0.25185

```
16 note lanes
  → analogDrumSynth
  → out
```

