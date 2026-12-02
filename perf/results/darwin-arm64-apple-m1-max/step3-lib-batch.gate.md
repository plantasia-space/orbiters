# Perf — 6c7e79af (uncommitted changes) · gate

2026-09-25T15:29:46.162Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":16,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":20.1,"maximumLatencyMs":24}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.dock-closed | 1× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 59 |
| edit.dock-closed | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-0 | 1× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-0 | 4× | 16.7 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-open.modules-1 | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-1 | 4× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-3 | 1× | 16.7 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-3 | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.sweep.mappings-0 | 1× | 16.8 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 300.09 | 1380.44 | 0 | 0 | – | 61 |
| edit.sweep.mappings-0 | 4× | 16.7 | 50 | 59.05 | 1.3 | 0 | 0 | – | 0 | 294.75 | 1357.65 | 0 | 0 | – | 73 |
| edit.sweep.mappings-3 | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.03 | 1560.14 | 79.46 | 0 | – | 67 |
| edit.sweep.mappings-3 | 4× | 50 | 50.1 | 30.11 | 84.7 | 0 | 0 | – | 0 | 151.77 | 789.22 | 41.44 | 0 | – | 75 |
| edit.sweep.mappings-9 | 1× | 16.8 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 300.09 | 1560.49 | 276.68 | 0 | – | 83 |
| edit.sweep.mappings-9 | 4× | 50.1 | 66.8 | 23.61 | 98.9 | 24.59 | 0 | – | 0 | 118.05 | 613.86 | 116.33 | 0 | – | 65 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.7 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.14 | 1380.64 | 277.87 | 0 | – | 68 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 299.89 | 1379.51 | 277.69 | 0 | – | 79 |
| edit.knob-drag.modules-3 | 1× | 16.7 | 16.8 | 59.88 | 0 | 0 | 0 | 14.4 | 12.67 | 0 | 0 | 29.82 | 0 | – | 75 |
| edit.knob-drag.modules-3 | 4× | 33.4 | 50.1 | 34.82 | 70.2 | 0 | 0 | 6.1 | 13.79 | 0 | 0 | 32.45 | 0 | – | 72 |
| edit.dock-resize.modules-3 | 1× | 16.7 | 16.8 | 59.88 | 0 | 0 | 0 | 15.2 | 1.47 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-resize.modules-3 | 4× | 83.4 | 183.3 | 25.65 | 37.5 | 714.48 | 183.6 | 19.4 | 0.87 | 0 | 0 | 0 | 0 | – | 85 |
| edit.playing.sweep.mappings-9 | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300 | 1560.03 | 277.1 | 0 | – | 78 |
| edit.playing.sweep.mappings-9 | 4× | 50.1 | 66.6 | 24.44 | 100 | 13.45 | 0.07 | – | 0 | 123.46 | 641.98 | 122.47 | 0 | – | 87 |
| play.stopped | 1× | 16.8 | 33.4 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.stopped | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 66 |
| play.playing | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| play.playing | 4× | 16.7 | 16.8 | 59.74 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 67 |
| play.playing.sweep | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 299.78 | 1019.26 | 0 | 0 | – | 62 |
| play.playing.sweep | 4× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 300.09 | 1020.32 | 0 | 0 | – | 66 |
| play.playing.lfo | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 299.83 | 1019.41 | 0 | 0 | – | 80 |
| play.playing.lfo | 4× | 16.7 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 299.54 | 1018.45 | 0 | 0 | – | 80 |
