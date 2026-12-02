# Perf — 12ce2140 (uncommitted changes) · gate

2026-10-15T15:42:06.669Z · darwin-arm64-apple-m1-max · Chrome/155.0.8059.41 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":5006,"averageLatencyMs":28.1,"maximumLatencyMs":29.7}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | swap p95 ms | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-9 | 1× | 16.8 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 286.21 | 1006.58 | 434.25 | – | 0 | – | 90 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 286.62 | 1005.69 | 435.43 | – | 0 | – | 75 |
| edit.knob-drag.modules-3 | 1× | 16.8 | 16.8 | 59.92 | 0 | 0 | 0 | 13.7 | 6.92 | 33.79 | 33.79 | 17.13 | – | 0 | – | 79 |
| edit.playing.sweep.mappings-9 | 1× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 286.15 | 1006.38 | 433.83 | – | 0 | – | 83 |
| edit.playing.sweep.filters | 1× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 286.17 | 1006.45 | 455.78 | – | 0 | – | 78 |
| edit.playing.filters | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 73 |
| play.monitor.playing.lfo | 1× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 186.94 | 906.71 | 267.66 | – | 0 | – | 81 |
| play.monitor.playing.axis-drag | 1× | 16.8 | 16.8 | 59.88 | 0 | 0 | 0 | 14.8 | 7.07 | 41.6 | 155.22 | 12.26 | – | 0 | – | 80 |
| play.monitor.playing.sweep | 1× | 16.7 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 289.99 | 1010.33 | 437.86 | – | 0 | – | 79 |
