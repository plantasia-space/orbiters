# Perf — e1203487 (uncommitted changes) · diag

2026-09-25T16:20:16.450Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":26.9,"maximumLatencyMs":64.1}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB | UI commits /s | UI render ms/s | dock commits /s | panel commits /s | RO callbacks /s | RO ms/s | MO callbacks /s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-0 | 4× | 16.7 | 33.4 | 59.64 | 0 | 0 | 0 | – | 0 | 298.37 | 1372.51 | 0 | 0 | – | 62 | 59.67 | 58.64 | 59.67 | 0 | 0 | 0 | 0 |
| edit.sweep.mappings-9 | 4× | 33.4 | 50.1 | 35.29 | 65.5 | 0 | 0 | – | 0 | 177.68 | 923.94 | 169.29 | 0 | – | 80 | 70.83 | 208.08 | 70.83 | 67.36 | 0 | 0 | 0 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.8 | 116.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.13 | 1380.61 | 277.98 | 0 | – | 65 | 60.03 | 35.83 | 0 | 0 | 0 | 0 | 0 |
