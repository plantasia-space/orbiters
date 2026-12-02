# Perf — a9c1561f · gate

2026-09-26T16:00:42.323Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":16,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":20.1,"maximumLatencyMs":24.1}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | swap p95 ms | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-9 | 1× | 16.7 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.12 | 1560.61 | 440.16 | – | 0 | – | 79 |
| edit.sweep.mappings-9 | 4× | 33.5 | 50.1 | 31.04 | 86.3 | 0 | 0 | – | 0 | 155.18 | 806.92 | 242.62 | – | 0 | – | 77 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.7 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.14 | 1380.64 | 441.7 | – | 0 | – | 75 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.7 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.13 | 1380.61 | 440.36 | – | 0 | – | 79 |
| edit.knob-drag.modules-3 | 1× | 16.7 | 16.8 | 59.89 | 0 | 0 | 0 | 13.5 | 12.52 | 0 | 0 | 29.45 | – | 0 | – | 78 |
| edit.knob-drag.modules-3 | 4× | 16.7 | 49.9 | 59.8 | 0.2 | 0 | 0 | 10.3 | 12.03 | 0 | 0 | 28.31 | – | 0 | – | 100 |
| play.stopped | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 58 |
| play.stopped | 4× | 16.8 | 16.8 | 59.7 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 67 |
| play.playing | 1× | 16.8 | 16.8 | 59.75 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 68 |
| play.playing | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 58 |
| play.playing.sweep | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.03 | 1020.09 | 0 | – | 0 | – | 72 |
| play.playing.sweep | 4× | 16.7 | 16.8 | 59.81 | 0 | 0 | 0 | – | 0 | 300.22 | 1020.75 | 0 | – | 0 | – | 66 |
| play.playing.lfo | 1× | 16.7 | 16.8 | 59.87 | 0 | 0 | 0 | – | 0 | 299.54 | 1020.78 | 0 | – | 0 | – | 87 |
| play.playing.lfo | 4× | 16.8 | 16.8 | 59.79 | 0 | 0 | 0 | – | 0 | 299.82 | 1019.39 | 0 | – | 0 | – | 82 |
