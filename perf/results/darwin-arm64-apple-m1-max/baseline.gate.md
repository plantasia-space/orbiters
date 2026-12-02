# Perf — 8b0f5267 · gate

2026-09-25T13:06:54.196Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":16,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":20,"maximumLatencyMs":23.3}

| scenario | cpu | frame p95 ms | frame max ms | dropped /s | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.dock-closed | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-closed | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-0 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| edit.dock-open.modules-0 | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-1 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| edit.dock-open.modules-1 | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-3 | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 60 |
| edit.sweep.mappings-0 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.09 | 1380.4 | 0 | 0 | – | 75 |
| edit.sweep.mappings-0 | 4× | 50 | 66.6 | 25.97 | 0 | 0 | – | 0 | 131.05 | 602.85 | 0 | 0 | – | 69 |
| edit.sweep.mappings-3 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.06 | 1380.26 | 79.93 | 0 | – | 73 |
| edit.sweep.mappings-3 | 4× | 83.3 | 83.4 | 14.36 | 774.4 | 174.19 | – | 0 | 73 | 335.79 | 22.71 | 0 | – | 97 |
| edit.sweep.mappings-9 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.12 | 1380.54 | 278.08 | 0 | – | 89 |
| edit.sweep.mappings-9 | 4× | 83.4 | 100 | 13.37 | 809.28 | 213.35 | – | 0 | 68.08 | 313.18 | 70.03 | 0 | – | 77 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300 | 1200.02 | 0 | 0 | – | 68 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.05 | 1200.2 | 0 | 0 | – | 66 |
| edit.knob-drag.modules-3 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | 14.5 | 12.75 | 0 | 0 | 30.01 | 0 | – | 79 |
| edit.knob-drag.modules-3 | 4× | 33.3 | 50 | 6.72 | 0 | 0 | 7.9 | 10.33 | 0 | 0 | 24.92 | 0 | – | 89 |
| edit.dock-resize.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | 14 | 1.48 | 0 | 0 | 0 | 0 | – | 84 |
| edit.dock-resize.modules-3 | 4× | 83.3 | 183.3 | 10.31 | 699.08 | 129.33 | 16.2 | 0.95 | 0 | 0 | 0 | 0 | – | 72 |
| edit.playing.sweep.mappings-9 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.02 | 1380.09 | 278.11 | 0 | – | 84 |
| edit.playing.sweep.mappings-9 | 4× | 83.4 | 100 | 14.09 | 799.8 | 176.57 | – | 0 | 71.9 | 330.75 | 72.88 | 0 | – | 76 |
| play.stopped | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.stopped | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.playing | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| play.playing | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| play.playing.sweep | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 299.92 | 1019.74 | 0 | 0 | – | 64 |
| play.playing.sweep | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.07 | 1020.25 | 0 | 0 | – | 72 |
| play.playing.lfo | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 299.81 | 1019.34 | 0 | 0 | – | 77 |
| play.playing.lfo | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 299.72 | 1019.49 | 0 | 0 | – | 77 |
