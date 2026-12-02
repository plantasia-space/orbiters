# Perf — 12ce2140 (uncommitted changes) · gate

2026-10-15T15:30:29.336Z · darwin-arm64-apple-m1-max · Chrome/155.0.8059.41 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4001.8,"averageLatencyMs":28.1,"maximumLatencyMs":29.7}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | swap p95 ms | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.playing.filters | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 65 |
| play.monitor.playing.lfo | 1× | 16.8 | 33.3 | 59.7 | 0 | 0 | 0 | – | 0 | 186.89 | 906.48 | 267.6 | – | 0 | – | 72 |
