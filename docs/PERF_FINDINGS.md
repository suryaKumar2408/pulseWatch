# Landing page performance findings

## Baseline trace

Captured in Chrome through the DevTools Protocol at 1440 × 900 with 4× CPU
throttling. The page was scrolled from top to bottom in 120 steps over six
seconds. Trace events and `longtask` entries were collected during the run.

- Frame intervals: p95 **33.4 ms**, maximum **50.1 ms**; **15.4%** exceeded
  24 ms.
- Long tasks: maximum **1,122 ms**.

The five largest contributors in the trace were:

| Contributor | Measured activity | Finding |
| --- | ---: | --- |
| Three.js fiber frame loop | 5,694.9 ms across 1,616 `FunctionCall` events; longest event 58.0 ms | The continuously rendered WebGL scene consumed the largest share of script time. |
| ScrollTrigger | 217.4 ms across 909 `FunctionCall` events | Pin/scrub updates were active throughout the scroll. |
| GSAP | 154.5 ms across 495 `FunctionCall` events | The scroll-linked timeline and reveal animations added per-frame work. |
| Lenis | 90.9 ms across 374 `FunctionCall` events | Smooth scrolling ran another animation/update loop alongside native scroll. |
| Backdrop scene component | 47.1 ms across 374 `FunctionCall` events | Scene hooks were called on the same cadence as the WebGL renderer. |

These are baseline measurements from the trace, before any changes.

## Changes made

| Baseline cause | Change |
| --- | --- |
| Three.js fiber frame loop and backdrop scene | Removed the scene, canvas, store, fallback graphic, scene tests, and their source files. |
| ScrollTrigger pin/scrub | Replaced the pinned story timeline with three IntersectionObservers that update `data-step`; the existing cards transition on transform and opacity. |
| GSAP reveal/timeline work | Removed the scroll animation module and its runtime dependency. |
| Lenis smooth-scroll loop | Removed Lenis and use native scrolling. |
| Backdrop scene component callbacks | Removed with the scene; no animation frame runs for the backdrop. |
| Repeated scroll/pointer work | Scroll and pointer listeners are passive; hero and feature tilt write CSS variables instead of setting React state. |
| Below-fold work | Added `content-visibility: auto` with intrinsic sizes to below-fold landing sections. |
| Ripple overlay drawing | Retained the existing overlay; capped DPR at 1.25, rendered at half resolution, gated pointer ripples during and 150 ms after scrolling, and kept its animation frame loop limited to active ripples. |

The requested Playwright scroll test now records **16.8 ms p95** and **2.01%**
frames over 24 ms at 4× CPU, with a **54 ms** longest task. Without throttling,
it records **16.8 ms p95** and **3.15%** frames over 24 ms. Both runs pass the
specified limits; see [PERFORMANCE_UI.md](./PERFORMANCE_UI.md).
