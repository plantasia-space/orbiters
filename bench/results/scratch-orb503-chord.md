# Audio benchmark

Regenerate with `npm run bench:audio`. Written by the run — do not hand-edit.

- **Machine** — Apple M1 Max, 10 cores, 32 GB, darwin 23.6.0 (arm64)
- **Browser** — Google Chrome 154.0.8037.98
- **Sample rate** — 44100 Hz, render quantum 128 frames
- **Track** — 30 s synthetic stereo, buffered — one full-track chunk, as the mobile path uploads it
- **Per case** — 10 s of audio × 5 passes, after one discarded warm-up
- **Automation** — 30 parameter writes per second per effect, scheduled on the audio thread
- **Worst case the graph permits** — 9 simultaneous effects per voice (3 dimension stages × 3 axes × 1 module)
- **Run at** — 2026-10-07T16:44:22.773Z

`cost` is CPU seconds spent per second of audio produced. **1.00 means one full core, which is the underrun edge.** Lower is better.

## Implementations

| implementation | status | what it is |
| --- | --- | --- |
| **Web Audio** | measured | The browser's own processors at the compiled modules' working points: the reference. |
| **The app's own JavaScript DSP** | measured | Hand-written DSP that never came from Tone. Its fate is a separate decision from the catalogue port. |
| **FAUST** | measured | Compiled DSP: the modules the app ships. |
| **FAUST voice (play mode)** | measured | The same compiled modules, each dimension stage composed into one program and one AudioWorklet. |

## By subject

Where more than one implementation provides the same subject, they are compared
directly — same track, same chain, same automation, same run.

| subject | implementation | method | cost (median) | min | max | net of floor |
| --- | --- | --- | --- | --- | --- | --- |
| `compressor` | native | graph | 0.0055 | 0.0053 | 0.0064 | 0.0028 |
| `compressor` | faust | graph | 0.0249 | 0.0236 | 0.0267 | 0.0221 |
| `compressor` | faust-voice | graph | 0.023 | 0.0227 | 0.0249 | 0.0202 |
| `filter` | native | graph | 0.0044 | 0.004 | 0.0045 | 0.0016 |
| `filter` | faust | graph | 0.0067 | 0.0063 | 0.009 | 0.0039 |
| `filter` | faust-voice | graph | 0.0065 | 0.0062 | 0.0066 | 0.0037 |
| `grains · Grains 0 % · 1 orbiter` | app-js | kernel | 0.0001 | 0.0001 | 0.0003 | — |
| `grains · 12 /s × 120 ms · 1 orbiter` | app-js | kernel | 0.0008 | 0.0007 | 0.0013 | — |
| `grains · 50 /s × 120 ms · 1 orbiter` | app-js | kernel | 0.0017 | 0.0017 | 0.0023 | — |
| `grains · pool of 20 · 1 orbiter` | app-js | kernel | 0.0047 | 0.0046 | 0.0055 | — |
| `grains · Grains 0 % · 3 orbiters` | app-js | kernel | 0.0001 | 0.0001 | 0.0003 | — |
| `grains · 12 /s × 120 ms · 3 orbiters` | app-js | kernel | 0.002 | 0.0018 | 0.0025 | — |
| `grains · 50 /s × 120 ms · 3 orbiters` | app-js | kernel | 0.005 | 0.0048 | 0.0054 | — |
| `grains · pool of 20 · 3 orbiters` | app-js | kernel | 0.0137 | 0.0135 | 0.0141 | — |
| `bitcrusher` | faust | graph | 0.0064 | 0.0055 | 0.0066 | 0.0037 |
| `bitcrusher` | faust-voice | graph | 0.0059 | 0.0053 | 0.0073 | 0.0031 |
| `stage` | faust | graph | 0.0309 | 0.0279 | 0.0346 | 0.0281 |
| `stage` | faust-voice | graph | 0.0314 | 0.0288 | 0.0338 | 0.0287 |
| `worst` | faust | graph | 0.085 | 0.0803 | 0.09 | 0.0822 |
| `worst` | faust-voice | graph | 0.086 | 0.0827 | 0.0878 | 0.0832 |
| `orbiters3` | faust | graph | 0.0851 | 0.0824 | 0.0909 | 0.0768 |
| `orbiters3` | faust-voice | graph | 0.095 | 0.0914 | 0.0987 | 0.0867 |
| `notes8.noteTest` | faust-voice | graph | 0.0088 | 0.0084 | 0.0095 | 0.006 |
| `notes8.arpeggiator` | faust-voice | graph | 0.0565 | 0.0495 | 0.0582 | 0.0538 |
| `notes8.arpeggiator-shuffle` | faust-voice | graph | 0.0491 | 0.0464 | 0.0528 | 0.0464 |
| `notes8.benchSynth` | faust-voice | graph | 0.1691 | 0.1455 | 0.2044 | 0.1664 |
| `notes8.arpeggiator-benchSynth` | faust-voice | graph | 0.1907 | 0.1893 | 0.2134 | 0.188 |
| `notes8.arpeggiator-benchSynth-x9` | faust-voice | graph | 1.6504 | 1.6471 | 1.692 | 1.6256 |
| `notes8.subtractive` | faust-voice | graph | 0.0574 | 0.0563 | 0.0654 | 0.0546 |
| `notes8.arpeggiator-subtractive` | faust-voice | graph | 0.0994 | 0.0973 | 0.1082 | 0.0966 |
| `notes8.arpeggiator-subtractive-x2` | faust-voice | graph | 0.2007 | 0.1924 | 0.221 | 0.1952 |
| `notes8.arpeggiator-subtractive-x3` | faust-voice | graph | 0.2981 | 0.2876 | 0.3069 | 0.2898 |
| `notes8.arpeggiator-subtractive-x9` | faust-voice | graph | 0.9157 | 0.9061 | 0.9958 | 0.8909 |
| `notes8.sampler` | faust-voice | graph | 0.026 | 0.0243 | 0.0333 | 0.0232 |
| `notes8.arpeggiator-sampler` | faust-voice | graph | 0.0638 | 0.0623 | 0.0661 | 0.061 |
| `notes8.arpeggiator-sampler-loop` | faust-voice | graph | 0.0707 | 0.0642 | 0.1094 | 0.0679 |
| `notes8.arpeggiator-sampler-x9` | faust-voice | graph | 0.6553 | 0.6293 | 0.7474 | 0.6304 |
| `notes8.noteEcho-subtractive` | faust-voice | graph | 0.0914 | 0.0856 | 0.0955 | 0.0886 |
| `notes8.noteEcho3-subtractive` | faust-voice | graph | 0.0883 | 0.0842 | 0.0992 | 0.0856 |
| `notes8.velocity-subtractive` | faust-voice | graph | 0.1027 | 0.0979 | 0.1092 | 0.1 |
| `notes8.chord2` | faust-voice | graph | 0.0455 | 0.044 | 0.0493 | 0.0428 |
| `notes8.chord4` | faust-voice | graph | 0.0443 | 0.0399 | 0.05 | 0.0415 |
| `notes8.chord4-inkey` | faust-voice | graph | 0.0478 | 0.0435 | 0.0501 | 0.045 |
| `notes8.chord4-subtractive` | faust-voice | graph | 0.1012 | 0.097 | 0.113 | 0.0984 |
| `notes8.chord4-inkey-subtractive` | faust-voice | graph | 0.0997 | 0.0945 | 0.1058 | 0.0969 |
| `notes16.noteTest` | faust-voice | graph | 0.0136 | 0.0135 | 0.016 | 0.0109 |
| `notes16.arpeggiator` | faust-voice | graph | 0.0795 | 0.0746 | 0.0807 | 0.0767 |
| `notes16.arpeggiator-shuffle` | faust-voice | graph | 0.0828 | 0.0751 | 0.0902 | 0.0801 |
| `notes16.benchSynth` | faust-voice | graph | 0.3586 | 0.3316 | 0.3848 | 0.3559 |
| `notes16.arpeggiator-benchSynth` | faust-voice | graph | 0.4311 | 0.3977 | 0.4702 | 0.4283 |
| `notes16.arpeggiator-benchSynth-x9` | faust-voice | graph | 3.4838 | 3.4372 | 3.678 | 3.459 |
| `notes16.subtractive` | faust-voice | graph | 0.1098 | 0.1047 | 0.1113 | 0.107 |
| `notes16.arpeggiator-subtractive` | faust-voice | graph | 0.1735 | 0.1698 | 0.1874 | 0.1708 |
| `notes16.arpeggiator-subtractive-x2` | faust-voice | graph | 0.3508 | 0.3284 | 0.4219 | 0.3453 |
| `notes16.arpeggiator-subtractive-x3` | faust-voice | graph | 0.5457 | 0.5011 | 0.6428 | 0.5374 |
| `notes16.arpeggiator-subtractive-x9` | faust-voice | graph | 1.6656 | 1.6012 | 1.7073 | 1.6407 |
| `notes16.sampler` | faust-voice | graph | 0.0455 | 0.0439 | 0.0496 | 0.0427 |
| `notes16.arpeggiator-sampler` | faust-voice | graph | 0.0999 | 0.0988 | 0.1007 | 0.0971 |
| `notes16.arpeggiator-sampler-loop` | faust-voice | graph | 0.1187 | 0.1138 | 0.1383 | 0.116 |
| `notes16.arpeggiator-sampler-x9` | faust-voice | graph | 0.9426 | 0.9216 | 1.0204 | 0.9177 |
| `notes16.noteEcho-subtractive` | faust-voice | graph | 0.1309 | 0.1282 | 0.1407 | 0.1281 |
| `notes16.noteEcho3-subtractive` | faust-voice | graph | 0.1438 | 0.1344 | 0.1559 | 0.141 |
| `notes16.velocity-subtractive` | faust-voice | graph | 0.1504 | 0.1484 | 0.1568 | 0.1477 |
| `notes16.chord2` | faust-voice | graph | 0.0558 | 0.0552 | 0.0578 | 0.053 |
| `notes16.chord4` | faust-voice | graph | 0.0575 | 0.054 | 0.0742 | 0.0547 |
| `notes16.chord4-inkey` | faust-voice | graph | 0.0555 | 0.0551 | 0.0586 | 0.0528 |
| `notes16.chord4-subtractive` | faust-voice | graph | 0.1549 | 0.1504 | 0.1637 | 0.1521 |
| `notes16.chord4-inkey-subtractive` | faust-voice | graph | 0.1545 | 0.1523 | 0.1568 | 0.1517 |
| `mainBus` | none | graph | 0.0033 | 0.0032 | 0.0036 | 0.0006 |
| `mainBus` | none | graph | 0.0034 | 0.0032 | 0.0035 | 0.0007 |
| `mainBus` | none | graph | 0.004 | 0.0039 | 0.0043 | 0.0013 |
| `mainBus` | none | graph | 0.0039 | 0.0038 | 0.0041 | 0.0012 |

Floor (playback with no effects): **0.0028**.

**`compressor`** — 
native is 4.5× cheaper than faust.

**`filter`** — 
native is 1.53× cheaper than faust.

**`bitcrusher`** — 
faust-voice is 1.09× cheaper than faust.

**`stage`** — 
faust is 1.02× cheaper than faust-voice.

**`worst`** — 
faust is 1.01× cheaper than faust-voice.

**`orbiters3`** — 
faust is 1.12× cheaper than faust-voice.

## Every case

| case | method | cost (median) | min | max | what it measures |
| --- | --- | --- | --- | --- | --- |
| `floor` | graph | 0.0028 | 0.0026 | 0.0032 | One voice, no effects, no dimension stages. The cost of playback itself, and the baseline every effect cost is measured against. |
| `native.compressor` | graph | 0.0055 | 0.0053 | 0.0064 | One voice with a single DynamicsCompressor — native processor. |
| `native.filter` | graph | 0.0044 | 0.004 | 0.0045 | One voice with a single Biquad Filter — native processor. |
| `app-js.grains.idle.x1` | kernel | 0.0001 | 0.0001 | 0.0003 | The early-out: Granular present, the track only. |
| `app-js.grains.d12.x1` | kernel | 0.0008 | 0.0007 | 0.0013 | The defaults, all grains. |
| `app-js.grains.cap.x1` | kernel | 0.0017 | 0.0017 | 0.0023 | At the overlap cap (6). |
| `app-js.grains.stress.x1` | kernel | 0.0047 | 0.0046 | 0.0055 | Cap lifted: the pool full, pitch ×2, half the grains reversed. |
| `app-js.grains.idle.x3` | kernel | 0.0001 | 0.0001 | 0.0003 | The early-out: Granular present, the track only. |
| `app-js.grains.d12.x3` | kernel | 0.002 | 0.0018 | 0.0025 | The defaults, all grains. |
| `app-js.grains.cap.x3` | kernel | 0.005 | 0.0048 | 0.0054 | At the overlap cap (6). |
| `app-js.grains.stress.x3` | kernel | 0.0137 | 0.0135 | 0.0141 | Cap lifted: the pool full, pitch ×2, half the grains reversed. |
| `faust.bitcrusher` | graph | 0.0064 | 0.0055 | 0.0066 | One voice with a single Bitcrusher — compiled FAUST in an AudioWorklet. |
| `faust.compressor` | graph | 0.0249 | 0.0236 | 0.0267 | One voice with a single Compressor — compiled FAUST in an AudioWorklet. |
| `faust.filter` | graph | 0.0067 | 0.0063 | 0.009 | One voice with a single Filters — compiled FAUST in an AudioWorklet. |
| `faust.stage` | graph | 0.0309 | 0.0279 | 0.0346 | One dimension stage fully populated: 3 effects in series. |
| `faust.worst` | graph | 0.085 | 0.0803 | 0.09 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `faust.orbiters3` | graph | 0.0851 | 0.0824 | 0.0909 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `faust-voice.bitcrusher` | graph | 0.0059 | 0.0053 | 0.0073 | One voice with a single Bitcrusher — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.compressor` | graph | 0.023 | 0.0227 | 0.0249 | One voice with a single Compressor — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.filter` | graph | 0.0065 | 0.0062 | 0.0066 | One voice with a single Filters — compiled FAUST, the stage composed into one AudioWorklet. |
| `faust-voice.stage` | graph | 0.0314 | 0.0288 | 0.0338 | One dimension stage fully populated: 3 effects in series. |
| `faust-voice.worst` | graph | 0.086 | 0.0827 | 0.0878 | All 3 dimension stages audible and full — 9 effects in series, the most one voice can carry. |
| `faust-voice.orbiters3` | graph | 0.095 | 0.0914 | 0.0987 | Three orbiters, each with a full dimension stage, summed into one bus and one shared limiter. |
| `faust-voice.notes8.noteTest` | graph | 0.0088 | 0.0084 | 0.0095 | A 8-lane note head: noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator` | graph | 0.0565 | 0.0495 | 0.0582 | A 8-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-shuffle` | graph | 0.0491 | 0.0464 | 0.0528 | A 8-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.benchSynth` | graph | 0.1691 | 0.1455 | 0.2044 | A 8-lane note head: benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-benchSynth` | graph | 0.1907 | 0.1893 | 0.2134 | A 8-lane note head: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-benchSynth-x9` | graph | 1.6504 | 1.6471 | 1.692 | 9 8-lane note heads: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.subtractive` | graph | 0.0574 | 0.0563 | 0.0654 | A 8-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive` | graph | 0.0994 | 0.0973 | 0.1082 | A 8-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x2` | graph | 0.2007 | 0.1924 | 0.221 | 2 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x3` | graph | 0.2981 | 0.2876 | 0.3069 | 3 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-subtractive-x9` | graph | 0.9157 | 0.9061 | 0.9958 | 9 8-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.sampler` | graph | 0.026 | 0.0243 | 0.0333 | A 8-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler` | graph | 0.0638 | 0.0623 | 0.0661 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-loop` | graph | 0.0707 | 0.0642 | 0.1094 | A 8-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.arpeggiator-sampler-x9` | graph | 0.6553 | 0.6293 | 0.7474 | 9 8-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.noteEcho-subtractive` | graph | 0.0914 | 0.0856 | 0.0955 | A 8-lane note head: noteEchox2 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.noteEcho3-subtractive` | graph | 0.0883 | 0.0842 | 0.0992 | A 8-lane note head: noteEchox4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.velocity-subtractive` | graph | 0.1027 | 0.0979 | 0.1092 | A 8-lane note head: velocity → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.chord2` | graph | 0.0455 | 0.044 | 0.0493 | A 8-lane note head: chordx2 → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.chord4` | graph | 0.0443 | 0.0399 | 0.05 | A 8-lane note head: chordx4 → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.chord4-inkey` | graph | 0.0478 | 0.0435 | 0.0501 | A 8-lane note head: chordx4 → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.chord4-subtractive` | graph | 0.1012 | 0.097 | 0.113 | A 8-lane note head: chordx4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes8.chord4-inkey-subtractive` | graph | 0.0997 | 0.0945 | 0.1058 | A 8-lane note head: chordx4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteTest` | graph | 0.0136 | 0.0135 | 0.016 | A 16-lane note head: noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator` | graph | 0.0795 | 0.0746 | 0.0807 | A 16-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-shuffle` | graph | 0.0828 | 0.0751 | 0.0902 | A 16-lane note head: arpeggiator → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.benchSynth` | graph | 0.3586 | 0.3316 | 0.3848 | A 16-lane note head: benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-benchSynth` | graph | 0.4311 | 0.3977 | 0.4702 | A 16-lane note head: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-benchSynth-x9` | graph | 3.4838 | 3.4372 | 3.678 | 9 16-lane note heads: arpeggiator → benchSynth, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.subtractive` | graph | 0.1098 | 0.1047 | 0.1113 | A 16-lane note head: subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive` | graph | 0.1735 | 0.1698 | 0.1874 | A 16-lane note head: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x2` | graph | 0.3508 | 0.3284 | 0.4219 | 2 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x3` | graph | 0.5457 | 0.5011 | 0.6428 | 3 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-subtractive-x9` | graph | 1.6656 | 1.6012 | 1.7073 | 9 16-lane note heads: arpeggiator → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.sampler` | graph | 0.0455 | 0.0439 | 0.0496 | A 16-lane note head: sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler` | graph | 0.0999 | 0.0988 | 0.1007 | A 16-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler-loop` | graph | 0.1187 | 0.1138 | 0.1383 | A 16-lane note head: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.arpeggiator-sampler-x9` | graph | 0.9426 | 0.9216 | 1.0204 | 9 16-lane note heads: arpeggiator → sampler, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteEcho-subtractive` | graph | 0.1309 | 0.1282 | 0.1407 | A 16-lane note head: noteEchox2 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.noteEcho3-subtractive` | graph | 0.1438 | 0.1344 | 0.1559 | A 16-lane note head: noteEchox4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.velocity-subtractive` | graph | 0.1504 | 0.1484 | 0.1568 | A 16-lane note head: velocity → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.chord2` | graph | 0.0558 | 0.0552 | 0.0578 | A 16-lane note head: chordx2 → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.chord4` | graph | 0.0575 | 0.054 | 0.0742 | A 16-lane note head: chordx4 → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.chord4-inkey` | graph | 0.0555 | 0.0551 | 0.0586 | A 16-lane note head: chordx4 → noteTest, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.chord4-subtractive` | graph | 0.1549 | 0.1504 | 0.1637 | A 16-lane note head: chordx4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `faust-voice.notes16.chord4-inkey-subtractive` | graph | 0.1545 | 0.1523 | 0.1568 | A 16-lane note head: chordx4 → subtractive, 4 keys held, the transport running at 120 BPM. |
| `mainBus.noMoon` | graph | 0.0033 | 0.0032 | 0.0036 | The main bus with no Moon and an empty Star: the mixer only. |
| `mainBus.emptyMoon` | graph | 0.0034 | 0.0032 | 0.0035 | The main bus with an empty Moon: its branch stays disconnected. |
| `mainBus.moonSend0` | graph | 0.004 | 0.0039 | 0.0043 | A Moon holding one stage (a plain gain), its send at 0: the return stays wired for a tail. |
| `mainBus.moonSend1` | graph | 0.0039 | 0.0038 | 0.0041 | The same Moon at full send, for comparison. |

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

### `native.compressor`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.23378

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| y | DynamicsCompressor | native processor | threshold -24, ratio 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → native:compressor[y] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `native.filter`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.20527

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| z | Biquad Filter | native processor | frequency 2000, Q 2 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → native:filter[z] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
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

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.22121

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.compressor`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.10921

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:compressor[y] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.filter`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.20992

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:filter[z] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.stage`

Voices 1 · effects per voice 3 · automated parameters 2 · output RMS 0.10371

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.worst`

Voices 1 · effects per voice 9 · automated parameters 6 · output RMS 0.08118

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Gain(deck channel) → Gain(stage out)}
  → EW::II{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Gain(deck channel) → Gain(stage out)}
  → EW::III{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust.orbiters3`

Voices 3 · effects per voice 3 · automated parameters 6 · output RMS 0.31111

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST in an AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST in an AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST in an AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust:bitcrusher[x] → faust:compressor[y] → faust:filter[z] → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Meter
  → → shared mix bus
```

### `faust-voice.bitcrusher`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.22121

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x]} → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.compressor`

Voices 1 · effects per voice 1 · automated parameters 1 · output RMS 0.10921

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{compressor[y]} → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.filter`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.20992

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{filter[z]} → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.stage`

Voices 1 · effects per voice 3 · automated parameters 2 · output RMS 0.10371

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.worst`

Voices 1 · effects per voice 9 · automated parameters 6 · output RMS 0.08118

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Gain(deck channel) → Gain(stage out)}
  → EW::II{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Gain(deck channel) → Gain(stage out)}
  → EW::III{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Gain(deck channel) → Gain(stage out)}
  → Gain(body level)
  → Gain(-0.5dB master)
  → Limiter(-1dB)
  → Meter
  → Destination
```

### `faust-voice.orbiters3`

Voices 3 · effects per voice 3 · automated parameters 6 · output RMS 0.31111

| axis | effect | cost class | working point |
| --- | --- | --- | --- |
| x | Bitcrusher | compiled FAUST, the stage composed into one AudioWorklet | resolution 8, downsample 4 |
| y | Compressor | compiled FAUST, the stage composed into one AudioWorklet | threshold -24, ratio 4 |
| z | Filters | compiled FAUST, the stage composed into one AudioWorklet | position 0.3, resonance 0.4 |

```
Player
  → Gain(normalization)
  → Gain(input level)
  → EW::I{Gain(-1dB stage trim) → faust-voice:{bitcrusher[x] : compressor[y] : filter[z]} → Gain(deck channel) → Gain(stage out)}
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

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.00141

```
8 note lanes
  → velocity
  → subtractive
  → out
```

### `faust-voice.notes8.chord2`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.3069

```
8 note lanes
  → chordx2
  → noteTest
  → out
```

### `faust-voice.notes8.chord4`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.22035

```
8 note lanes
  → chordx4
  → noteTest
  → out
```

### `faust-voice.notes8.chord4-inkey`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.23328

```
8 note lanes
  → chordx4
  → noteTest
  → out
```

### `faust-voice.notes8.chord4-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.26454

```
8 note lanes
  → chordx4
  → subtractive
  → out
```

### `faust-voice.notes8.chord4-inkey-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.32075

```
8 note lanes
  → chordx4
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

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.00141

```
16 note lanes
  → velocity
  → subtractive
  → out
```

### `faust-voice.notes16.chord2`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.3069

```
16 note lanes
  → chordx2
  → noteTest
  → out
```

### `faust-voice.notes16.chord4`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.30609

```
16 note lanes
  → chordx4
  → noteTest
  → out
```

### `faust-voice.notes16.chord4-inkey`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.36989

```
16 note lanes
  → chordx4
  → noteTest
  → out
```

### `faust-voice.notes16.chord4-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.33477

```
16 note lanes
  → chordx4
  → subtractive
  → out
```

### `faust-voice.notes16.chord4-inkey-subtractive`

Voices 1 · effects per voice 1 · automated parameters 0 · output RMS 0.38265

```
16 note lanes
  → chordx4
  → subtractive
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

