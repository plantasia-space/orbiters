# Perf — 3873e5e3 (uncommitted changes) · gate

2026-10-15T17:13:34.357Z · darwin-arm64-apple-m1-max · Chrome/155.0.8059.41 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":3999,"averageLatencyMs":28,"maximumLatencyMs":29.7}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | swap p95 ms | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-9 | 1× | 16.8 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 286.16 | 1006.43 | 433.36 | – | 0 | – | 93 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.8 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 287.1 | 1007.22 | 435.11 | – | 0 | – | 73 |
| edit.playing.sweep.filters | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 286.12 | 1006.28 | 455.07 | – | 0 | – | 87 |
| play.monitor.playing.lfo | 1× | 16.8 | 100.1 | 59.71 | 0 | 0 | 0 | – | 0 | 186.87 | 906.39 | 267.32 | – | 3 | – | 83 |
| play.monitor.playing.axis-drag | 1× | 16.7 | 16.8 | 59.91 | 0 | 0 | 0 | 14.6 | 7.07 | 41.57 | 155.09 | 12.25 | – | 0 | – | 80 |
| play.monitor.playing.sweep | 1× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 290.13 | 1010.36 | 436.57 | – | 0 | – | 85 |
