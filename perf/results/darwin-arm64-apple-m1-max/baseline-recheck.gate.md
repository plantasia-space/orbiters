# Perf — 8b0f5267 (uncommitted changes) · gate

2026-09-25T13:12:17.635Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":20.1,"maximumLatencyMs":24.3}

| scenario | cpu | frame p95 ms | frame max ms | dropped /s | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-0 | 1× | 16.8 | 16.8 | 0 | 0 | 0 | – | 0 | 300.06 | 1380.3 | 0 | 0 | – | 83 |
| edit.sweep.mappings-0 | 4× | 50.1 | 50.1 | 27.13 | 0 | 0 | – | 0 | 139.63 | 642.28 | 0 | 0 | – | 80 |
| edit.knob-drag.modules-3 | 1× | 16.7 | 16.8 | 0 | 0 | 0 | 14.4 | 12.74 | 0 | 0 | 29.98 | 0 | – | 81 |
| edit.knob-drag.modules-3 | 4× | 33.4 | 50.1 | 7.35 | 0 | 0 | 7.7 | 10.56 | 0 | 0 | 24.92 | 0 | – | 97 |
| edit.dock-resize.modules-3 | 1× | 16.7 | 33.3 | 0 | 0 | 0 | 14.3 | 1.48 | 0 | 0 | 0 | 0 | – | 88 |
| edit.dock-resize.modules-3 | 4× | 83.3 | 183.3 | 10.01 | 702.08 | 142.85 | 16.9 | 0.92 | 0 | 0 | 0 | 0 | – | 70 |
