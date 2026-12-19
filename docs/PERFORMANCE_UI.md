# Landing page performance

## Production JavaScript

Production build: `npm.cmd --prefix frontend run build` (Vite 8.4.2). Sizes
are Vite-reported gzip sizes.

| Chunk | Gzip |
| --- | ---: |
| Shared app entry | 107.89 kB |
| Landing page | 7.81 kB |
| Deferred cursor ripple overlay | 3.39 kB |

The 3D scene, smooth-scroll code, and their dependencies are not in the landing
bundle.

## Scroll test

Command: `node scripts\perf-scroll.mjs`

The test opens the landing route at 1440 × 900, applies 4× CPU throttling via
CDP, scrolls from top to bottom in 120 steps over six seconds, and records
animation-frame intervals and long tasks. It repeats without throttling.

| CPU | Frames | p95 frame interval | Frames over 24 ms | Longest task | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| 4× | 349 | 16.8 ms | 2.01% | 54 ms | Pass |
| Unthrottled | 349 | 16.8 ms | 3.15% | 0 ms | Pass |

Both runs reached the bottom. The throttled run stayed below the 24 ms p95,
5% dropped-frame, and 100 ms long-task limits. The unthrottled run stayed
below the 17 ms p95 limit. Scroll capture duration was 6,004 ms at 4× and
6,003 ms unthrottled.
