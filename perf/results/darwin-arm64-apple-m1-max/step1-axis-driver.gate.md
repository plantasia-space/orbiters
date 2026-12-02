# Perf — 3b23db1b (uncommitted changes) · gate

2026-09-25T13:44:23.569Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":16,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":20,"maximumLatencyMs":23.3}

| scenario | cpu | frame p95 ms | frame max ms | dropped /s | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.dock-closed | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-closed | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-0 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-open.modules-0 | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-1 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-1 | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-open.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 60 |
| edit.dock-open.modules-3 | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.sweep.mappings-0 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.06 | 1380.26 | 0 | 0 | – | 64 |
| edit.sweep.mappings-0 | 4× | 50.1 | 66.7 | 25.93 | 0 | 0 | – | 0 | 140.68 | 647.13 | 0 | 0 | – | 85 |
| edit.sweep.mappings-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.12 | 1560.61 | 79.95 | 0 | – | 87 |
| edit.sweep.mappings-3 | 4× | 83.3 | 83.4 | 14.99 | 24.32 | 137.26 | – | 0 | 76.16 | 396.04 | 23.21 | 0 | – | 94 |
| edit.sweep.mappings-9 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.05 | 1560.26 | 277.13 | 0 | – | 74 |
| edit.sweep.mappings-9 | 4× | 83.4 | 100.1 | 13.04 | 12.49 | 227.56 | – | 0 | 66.4 | 345.27 | 68.57 | 0 | – | 87 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 299.55 | 1377.93 | 277.67 | 0 | – | 65 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.08 | 1380.37 | 277.96 | 0 | – | 77 |
| edit.knob-drag.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | 10.9 | 12.54 | 0 | 0 | 29.51 | 0 | – | 75 |
| edit.knob-drag.modules-3 | 4× | 33.4 | 50 | 11.21 | 0 | 0 | 11.7 | 8.22 | 0 | 0 | 19.35 | 0 | – | 80 |
| edit.dock-resize.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | 15.1 | 1.46 | 0 | 0 | 0 | 0 | – | 78 |
| edit.dock-resize.modules-3 | 4× | 83.4 | 150 | 9.94 | 707.47 | 153.33 | 18.6 | 0.92 | 0 | 0 | 0 | 0 | – | 91 |
| edit.playing.sweep.mappings-9 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.12 | 1560.61 | 277.04 | 0 | – | 80 |
| edit.playing.sweep.mappings-9 | 4× | 83.4 | 100 | 14.44 | 0 | 151.81 | – | 0 | 73.38 | 381.57 | 73.86 | 0 | – | 63 |
| play.stopped | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.stopped | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 67 |
| play.playing | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| play.playing | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| play.playing.sweep | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.06 | 1020.22 | 0 | 0 | – | 63 |
| play.playing.sweep | 4× | 16.7 | 66.7 | 0 | 0 | 0 | – | 0 | 300.11 | 1020.37 | 0 | 0 | – | 78 |
| play.playing.lfo | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 299.82 | 1019.49 | 0 | 0 | – | 70 |
| play.playing.lfo | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 299.81 | 1019.34 | 0 | 0 | – | 89 |
