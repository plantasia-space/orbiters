# Perf — 94858a60 (uncommitted changes) · gate

2026-09-25T14:10:58.765Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":16,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4036.7,"averageLatencyMs":20,"maximumLatencyMs":23.3}

| scenario | cpu | frame p95 ms | frame max ms | dropped /s | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.dock-closed | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-closed | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-0 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| edit.dock-open.modules-0 | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-open.modules-1 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| edit.dock-open.modules-1 | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-3 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 59 |
| edit.dock-open.modules-3 | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.sweep.mappings-0 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.04 | 1380.19 | 0 | 0 | – | 65 |
| edit.sweep.mappings-0 | 4× | 16.8 | 33.4 | 1.74 | 0 | 0 | – | 0 | 291.94 | 1342.92 | 0 | 0 | – | 71 |
| edit.sweep.mappings-3 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.11 | 1560.57 | 79.92 | 0 | – | 75 |
| edit.sweep.mappings-3 | 4× | 50 | 66.6 | 22.91 | 0 | 0 | – | 0 | 133.03 | 691.74 | 36.81 | 0 | – | 84 |
| edit.sweep.mappings-9 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.02 | 1560.1 | 277.3 | 0 | – | 87 |
| edit.sweep.mappings-9 | 4× | 50.1 | 83.4 | 21.73 | 88.16 | 1.62 | – | 0 | 109.9 | 571.46 | 109.66 | 0 | – | 89 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.05 | 1380.23 | 277.64 | 0 | – | 79 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 299.57 | 1379.77 | 277.69 | 0 | – | 66 |
| edit.knob-drag.modules-3 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | 11.5 | 12.49 | 0 | 0 | 29.39 | 0 | – | 76 |
| edit.knob-drag.modules-3 | 4× | 33.3 | 33.4 | 5.7 | 0 | 0 | 13 | 8.31 | 0 | 0 | 19.55 | 0 | – | 75 |
| edit.dock-resize.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | 15 | 1.47 | 0 | 0 | 0 | 0 | – | 73 |
| edit.dock-resize.modules-3 | 4× | 83.3 | 150 | 10.43 | 701.98 | 122.28 | 15.4 | 0.96 | 0 | 0 | 0 | 0 | – | 82 |
| edit.playing.sweep.mappings-9 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.09 | 1560.45 | 277.98 | 0 | – | 83 |
| edit.playing.sweep.mappings-9 | 4× | 66.7 | 83.3 | 19.66 | 226.98 | 4.28 | – | 0 | 99.53 | 517.56 | 99.04 | 0 | – | 84 |
| play.stopped | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.stopped | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| play.playing | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| play.playing | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 67 |
| play.playing.sweep | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 300.01 | 1020.04 | 0 | 0 | – | 63 |
| play.playing.sweep | 4× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.18 | 1020.6 | 0 | 0 | – | 72 |
| play.playing.lfo | 1× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 299.82 | 1019.54 | 0 | 0 | – | 87 |
| play.playing.lfo | 4× | 16.7 | 16.8 | 0 | 0 | 0 | – | 0 | 299.72 | 1019.06 | 0 | 0 | – | 79 |
