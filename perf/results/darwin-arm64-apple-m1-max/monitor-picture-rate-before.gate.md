# Perf — 12ce2140 (uncommitted changes) · gate

2026-10-15T14:51:07.839Z · darwin-arm64-apple-m1-max · Chrome/155.0.8059.41 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4010.5,"averageLatencyMs":28.1,"maximumLatencyMs":29.7}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | swap p95 ms | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-9 | 1× | 16.8 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 286.17 | 1006.45 | 433.02 | – | 0 | – | 87 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 287.09 | 1007.2 | 435.99 | – | 0 | – | 73 |
| edit.playing.sweep.mappings-9 | 1× | 16.8 | 16.8 | 59.8 | 0 | 0 | 0 | – | 0 | 285.91 | 1005.55 | 433.97 | – | 0 | – | 94 |
| edit.playing.sweep.filters | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 286.12 | 1006.28 | 454.95 | – | 0 | – | 82 |
| edit.playing.filters | 1× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 80 |
| play.monitor.playing.lfo | 1× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 187.4 | 908.71 | 268 | – | 0 | – | 77 |
| play.monitor.playing.sweep | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 290.1 | 1010.23 | 436.99 | – | 0 | – | 80 |
