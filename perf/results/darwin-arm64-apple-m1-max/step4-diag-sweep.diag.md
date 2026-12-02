# Perf — e1203487 · diag

2026-09-25T15:54:08.101Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":26.8,"maximumLatencyMs":64.6}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB | UI commits /s | UI render ms/s | dock commits /s | panel commits /s | RO callbacks /s | RO ms/s | MO callbacks /s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-0 | 4× | 16.7 | 33.4 | 59.62 | 0 | 0 | 0 | – | 0 | 299.02 | 1375.5 | 0 | 0 | – | 68 | 59.8 | 55.03 | 59.8 | 0 | 0 | 0 | 0 |
| edit.sweep.mappings-9 | 4× | 50.1 | 66.7 | 24.88 | 99 | 0 | 0 | – | 0 | 124.44 | 647.08 | 122.71 | 0 | – | 77 | 49.78 | 150.61 | 49.78 | 47.56 | 0 | 0 | 0 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.7 | 16.8 | 59.79 | 0 | 0 | 0 | – | 0 | 300.18 | 1380.85 | 277.26 | 0 | – | 64 | 60.04 | 34.08 | 0 | 0 | 0 | 0 | 0 |
