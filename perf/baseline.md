# Performance Baseline — Aish Kodesh Zmanim Board

- **Generated**: 2026-12-16T22:25:39.010Z
- **Target URL**: `http://localhost:4173/Zmanim-AishKodesh/`
- **Viewport**: `1280×800` (DPR 1)
- **CPU Throttle**: `6×` via CDP `Emulation.setCPUThrottlingRate`
- **Runtime**: Node `v22.23.5`, Chromium `159.0.8154.6`
- **Network mocks**: Open-Meteo weather mocked deterministically (`17.6 °C`, WMO `2`); Run B stubs Spotify locally; Run C allows live Spotify network.
- **Measurement hygiene**: The 60s real-time runs use CDP `Tracing` + `Performance.getMetrics` **without** V8 sampling profiler active (sampling interrupts under 6× CPU throttle inflate `TaskDuration` by ~20–30×). Function-level V8 CPU profiles are captured in a separate isolated pass (Section 4.4).

## 1. Production Bundle Size (`dist/`)

| File | Raw | Gzip (`zlib.gzipSync`) |
|---|---:|---:|
| `assets/index-BPGcCMtp.js` | 224,423 B (219.16 KiB) | 76,764 B (74.96 KiB) |
| `assets/index-CqOqRzm3.css` | 24,876 B (24.29 KiB) | 5,583 B (5.45 KiB) |
| **JS subtotal** | **224,423 B (219.16 KiB)** | **76,764 B (74.96 KiB)** |
| **CSS subtotal** | **24,876 B (24.29 KiB)** | **5,583 B (5.45 KiB)** |
| **JS + CSS total** | **249,299 B (243.46 KiB)** | **82,347 B (80.42 KiB)** |

Supplementary precached shell & data files:

| File | Raw | Gzip |
|---|---:|---:|
| `index.html` | 22,201 B (21.68 KiB) | 5,309 B (5.18 KiB) |
| `sw.js` | 2,318 B (2.26 KiB) | 1,132 B (1.11 KiB) |
| `manifest.webmanifest` | 994 B (0.97 KiB) | 407 B (0.40 KiB) |
| `shuls/aish-kodesh.json` | 39,700 B (38.77 KiB) | 2,584 B (2.52 KiB) |
| `shuls/index.json` | 163 B (0.16 KiB) | 132 B (0.13 KiB) |

## 2. 60-Second Real-Time CDP Traces (1280×800, 6× CPU Throttle)

### Side-by-Side Summary

| Run | Task (ms) | Busy % | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Paints | TimerFires | Post-GC Heap | DOM Nodes | Listeners |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Run A: Board mode (60s) | 243.88 | 0.406% | 59.05 | 9.69 | 4.81 | 2 | 4 | 4 | 61 | 2.15 MB | 1440 | 38 |
| Run B: Music mode — local Spotify stub (60s) | 225.96 | 0.376% | 54.90 | 8.32 | 1.81 | 2 | 2 | 4 | 61 | 2.52 MB | 1487 | 38 |
| Run C: Music mode — REAL Spotify embed (60s) | 273.20 | 0.455% | 55.43 | 6.93 | 0.72 | 2 | 2 | 4 | 61 | 11.73 MB | 3379 | 497 |

### Run A: Board mode (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.00 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim-AishKodesh/sw.js`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 243.88 ms | 0.406% (4.00 ms/tick) |
| ScriptDuration | 59.05 ms | 0.098% (0.97 ms/tick) |
| LayoutDuration | 9.69 ms | 0.016% |
| RecalcStyleDuration | 4.81 ms | 0.008% |
| LayoutCount | 2 | 0.033 / tick |
| RecalcStyleCount | 4 | 0.066 / tick |
| Paint (trace count) | 4 | 0.066 / tick |
| TimerFire (trace count) | 61 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 2.17 MB → 2.16 MB → **2.15 MB** | Δ post-GC: -18.8 KiB |
| DOM Nodes (before → post-GC) | 1440 → **1440** | Δ 0 |
| JSEventListeners / Documents / Frames | 38 / 1 / 1 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 633 | 264.99 | 0.419 | 17.49 |
| `TimerFire` | 61 | 93.19 | 1.528 | 9.66 |
| `FunctionCall` | 61 | 59.53 | 0.976 | 9.58 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 4 | 5.54 | 1.385 | 2.32 |
| `Layout` | 2 | 7.88 | 3.942 | 4.14 |
| `PrePaint` | 6 | 5.61 | 0.936 | 2.01 |
| `Paint` | 4 | 6.39 | 1.598 | 2.37 |
| `CompositeLayers` | 8 | 11.45 | 1.431 | 2.76 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 49.90 | 12.474 | 14.45 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

`FunctionCall` attribution by origin: **board-app** 61× (59.53 ms) | **spotify** 0× (0.00 ms) | **other/native** 0× (0.00 ms).

Top trace `FunctionCall` entries:
- `j2` [board-app] (`index-BPGcCMtp.js:1`): 60×, 59.45 ms total (max 9.58 ms)
- `(anonymous)` [board-app] (`?at=2026-12-13T10%3A29%3A30%2B02%3A00:293`): 1×, 0.08 ms total (max 0.08 ms)

### Run B: Music mode — local Spotify stub (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.05 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Music state**: stage=`player`, next minyan=**Mincha Gedola** (1:20PM), minyan countdown `2h 50m` → `2h 49m`
- **Spotify embed**: **STUBBED (1 local stub requests)**; 0 Spotify request(s) during the 60s trace (iframe rendered in-process — included in main CDP metrics)
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim-AishKodesh/sw.js`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 225.96 ms | 0.376% (3.70 ms/tick) |
| ScriptDuration | 54.90 ms | 0.091% (0.90 ms/tick) |
| LayoutDuration | 8.32 ms | 0.014% |
| RecalcStyleDuration | 1.81 ms | 0.003% |
| LayoutCount | 2 | 0.033 / tick |
| RecalcStyleCount | 2 | 0.033 / tick |
| Paint (trace count) | 4 | 0.066 / tick |
| TimerFire (trace count) | 61 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 2.54 MB → 2.54 MB → **2.52 MB** | Δ post-GC: -13.1 KiB |
| DOM Nodes (before → post-GC) | 1487 → **1487** | Δ 0 |
| JSEventListeners / Documents / Frames | 38 / 2 / 2 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 537 | 242.98 | 0.452 | 15.42 |
| `TimerFire` | 61 | 100.37 | 1.645 | 15.38 |
| `FunctionCall` | 61 | 61.64 | 1.010 | 13.74 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 2 | 1.81 | 0.907 | 1.73 |
| `Layout` | 2 | 8.25 | 4.124 | 4.91 |
| `PrePaint` | 3 | 1.58 | 0.526 | 1.40 |
| `Paint` | 4 | 7.95 | 1.987 | 2.16 |
| `CompositeLayers` | 4 | 4.56 | 1.141 | 2.10 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 47.12 | 11.781 | 13.90 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

`FunctionCall` attribution by origin: **board-app** 61× (61.64 ms) | **spotify** 0× (0.00 ms) | **other/native** 0× (0.00 ms).

Top trace `FunctionCall` entries:
- `j2` [board-app] (`index-BPGcCMtp.js:1`): 60×, 61.55 ms total (max 13.74 ms)
- `(anonymous)` [board-app] (`?at=2026-12-13T10%3A29%3A30%2B02%3A00:293`): 1×, 0.09 ms total (max 0.09 ms)

### Run C: Music mode — REAL Spotify embed (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.01 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Music state**: stage=`player`, next minyan=**Mincha Gedola** (1:20PM), minyan countdown `2h 50m` → `2h 49m`
- **Spotify embed**: **LOADED (HTTP 200, 31 Spotify requests)** (~829.5 KiB Content-Length logged), initial load settle: 9192 ms; 0 Spotify request(s) during the 60s trace (iframe rendered in-process — included in main CDP metrics)
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim-AishKodesh/sw.js`, `worker`: `blob:https://open.spotify.com/dc399695-72d3-4264-9bb2-17ca47cc7f95`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 273.20 ms | 0.455% (4.48 ms/tick) |
| ScriptDuration | 55.43 ms | 0.092% (0.91 ms/tick) |
| LayoutDuration | 6.93 ms | 0.012% |
| RecalcStyleDuration | 0.72 ms | 0.001% |
| LayoutCount | 2 | 0.033 / tick |
| RecalcStyleCount | 2 | 0.033 / tick |
| Paint (trace count) | 4 | 0.066 / tick |
| TimerFire (trace count) | 61 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 11.74 MB → 11.75 MB → **11.73 MB** | Δ post-GC: -11.6 KiB |
| DOM Nodes (before → post-GC) | 3379 → **3379** | Δ 0 |
| JSEventListeners / Documents / Frames | 497 / 3 / 2 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 812 | 298.25 | 0.367 | 27.83 |
| `TimerFire` | 61 | 96.61 | 1.584 | 14.95 |
| `FunctionCall` | 61 | 66.86 | 1.096 | 14.82 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 2 | 0.72 | 0.362 | 0.61 |
| `Layout` | 2 | 6.86 | 3.432 | 3.60 |
| `PrePaint` | 3 | 2.82 | 0.939 | 1.48 |
| `Paint` | 4 | 6.46 | 1.615 | 2.64 |
| `CompositeLayers` | 4 | 11.79 | 2.949 | 6.43 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 94.34 | 23.585 | 27.73 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

`FunctionCall` attribution by origin: **board-app** 60× (66.77 ms) | **spotify** 1× (0.10 ms) | **other/native** 0× (0.00 ms).

Top trace `FunctionCall` entries:
- `j2` [board-app] (`index-BPGcCMtp.js:1`): 60×, 66.77 ms total (max 14.82 ms)
- `r` [spotify] (`_app-8ca7b2e6abdc3464.js:2`): 1×, 0.10 ms total (max 0.10 ms)

## 3. Hidden-Page Check (15s Real-Time, `document.hidden === true`)

_Emulated via configurable `document.hidden` / `document.visibilityState` getters + dispatched `visibilitychange` (headless Chromium does not occlude background tabs). Verified `hidden=true` (`hidden`) during measurement and clean restore to `visible` afterwards._

| Metric | Value over 15s while hidden |
|---|---:|
| `TimerFire` count | **16** (1.07 / s) |
| `FunctionCall` count | 16 |
| `TaskDuration` | 66.70 ms |
| `ScriptDuration` | 16.50 ms |
| `LayoutCount` / `RecalcStyleCount` / `Paint` | 0 / 1 / 0 |

## 4. 10 Simulated Minutes Run (Board Mode, `page.clock`, 6× CPU Throttle)

- **Simulated window**: `2026-12-13T09:49:00+02:00` → +10 min (Bet Shemesh, 2026-12-13). Starts at **Sof Zman Tefillah** (9:53AM, `3m 59s` — `< 1h` regime), crosses the real zman boundary at **09:53 AM** into **Chatzot** (11:34 AM — `>= 1h` regime).
- **Note on minute batching**: `page.clock.runFor(60_000)` runs all 60 JS timer ticks per minute before yielding to the compositor, so `TaskDuration`/`ScriptDuration` capture all 60 ticks + 1 full `refresh()`, while per-tick rendering (`Layout`/`RecalcStyle`/`Paint`) is isolated with real compositor flushes in Section 4.2 below.

### 4.1 Minute-by-Minute Metrics (`page.clock.runFor(60_000)` × 10)

| Min | End Clock | Regime | UP NEXT (End) | Task (ms) | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Post-GC Heap | DOM Nodes |
|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 9:50AM | < 1h | Sof Zman Tefillah (`3m 0s`) | 67.63 | 1.97 | 10.79 | 1.79 | 4 | 4 | 2.26 MB | 1440 |
| 2 | 9:51AM | < 1h | Sof Zman Tefillah (`2m 0s`) | 58.42 | 0.09 | 8.08 | 2.74 | 3 | 3 | 2.27 MB | 1440 |
| 3 | 9:52AM | < 1h | Sof Zman Tefillah (`1m 0s`) | 61.62 | 0.07 | 7.97 | 0.24 | 3 | 3 | 2.29 MB | 1440 |
| 4 | 9:53AM | rollover (<1h -> >=1h) | Chatzot (`1h 41m`) | 59.67 | 0.10 | 11.51 | 1.67 | 3 | 3 | 2.30 MB | 1440 |
| 5 | 9:54AM | >= 1h | Chatzot (`1h 40m`) | 46.27 | 0.06 | 5.55 | 1.29 | 2 | 2 | 2.30 MB | 1440 |
| 6 | 9:55AM | >= 1h | Chatzot (`1h 39m`) | 48.02 | 0.07 | 5.71 | 0.96 | 2 | 2 | 2.31 MB | 1440 |
| 7 | 9:56AM | >= 1h | Chatzot (`1h 38m`) | 56.99 | 1.68 | 7.64 | 0.26 | 2 | 3 | 2.33 MB | 1440 |
| 8 | 9:57AM | >= 1h | Chatzot (`1h 37m`) | 52.34 | 0.06 | 4.52 | 1.95 | 2 | 3 | 2.34 MB | 1440 |
| 9 | 9:58AM | >= 1h | Chatzot (`1h 36m`) | 58.32 | 0.15 | 4.45 | 1.95 | 2 | 4 | 2.37 MB | 1440 |
| 10 | 9:59AM | >= 1h | Chatzot (`1h 35m`) | 42.82 | 0.04 | 6.19 | 0.20 | 2 | 2 | 2.37 MB | 1440 |
| **Total** | — | 10 min | — | **552.11** | **4.29** | **72.42** | **13.05** | **25** | **29** | Δ **111.5 KiB** | Δ **0** |

Per-regime minute averages:
- **`< 1h` minutes (3)**: Task 62.56 ms/min, Script 0.71 ms/min, Layout 8.95 ms/min, Style 1.59 ms/min
- **Zman rollover minute (1)**: Task 59.67 ms/min, Script 0.10 ms/min, Layout 11.51 ms/min, Style 1.67 ms/min
- **`>= 1h` minutes (6)**: Task 50.79 ms/min, Script 0.34 ms/min, Layout 5.68 ms/min, Style 1.10 ms/min

### 4.2 Isolated Per-Tick Micro-Benchmarks (Frame-Flushed Between Ticks)

| Scenario | Ticks | Transition | Task / tick | Script / tick | Layout / tick | Style / tick | Layouts / tick | Styles / tick | Paints / tick |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 10 ticks in < 1h (no minute boundary) | 10 | `9:49AM (Sof Zman Tefillah 3m 49s)` → `9:49AM (Sof Zman Tefillah 3m 40s)` | 14.95 ms | 0.01 ms | 3.02 ms | 0.99 ms | **0.90** | **0.90** | **1.80** |
| 10 ticks in >= 1h (no minute boundary) | 10 | `9:54AM (Chatzot 1h 39m)` → `9:54AM (Chatzot 1h 39m)` | 4.49 ms | 0.16 ms | 0.00 ms | 0.01 ms | **0.00** | **0.10** | **0.00** |
| Minute-boundary tick (>= 1h) | 2 | `9:54AM (Chatzot 1h 39m)` → `9:55AM (Chatzot 1h 39m)` | 17.92 ms | 0.00 ms | 2.76 ms | 0.97 ms | **0.50** | **0.50** | **1.00** |
| Zman-rollover tick (Sof Zman Tefillah -> Chatzot) | 2 | `9:52AM (Sof Zman Tefillah 1s)` → `9:53AM (Chatzot 1h 41m)` | 20.81 ms | 0.02 ms | 4.83 ms | 2.60 ms | **0.50** | **0.50** | **1.00** |

### 4.3 30-Minute Weather Refresh Check

- **Requests**: 1 at boot → 1 after 10 min → **2** after crossing +30 min (**CONFIRMED triggered**).
- **30-min boundary window cost (25s sim span incl. fetch + `renderWeather`)**: Task 42.47 ms, Script 0.07 ms, LayoutCount 2, RecalcStyleCount 2.

### 4.4 Isolated V8 CPU Function Hotspots (10 Simulated Minutes, 200 µs Sampling)

_Captured in a dedicated pass outside the 60s traces so profiler sampling does not perturb `TaskDuration`._

#### Board mode (10 simulated minutes)

| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |
|---|---|---:|---:|---:|---|
| `_runTo` | (native) | 9.44 | 226.81 | 8 | `_callFirstTimer` |
| `_callFirstTimer` | (native) | 17.28 | 218.96 | 16 | `_takeFirstTimer`, `timerFound` |
| `j2` | `index-BPGcCMtp.js:1:213557` | 9.17 | 164.37 | 11 | `renderCountdown` |
| `D2` | `index-BPGcCMtp.js:1:211532` | 2.71 | 68.54 | 5 | `renderList`, `fitHeroHebrew`, `applyTheme`, `renderArc`, `renderClock`, `renderWeather`, `renderHero` |
| `M2` | `index-BPGcCMtp.js:1:213778` | 3.38 | 54.83 | 4 | `globalObject.<computed>` |
| `globalObject.<computed>` | (native) | 0.00 | 51.28 | 0 | `setTimeout` |
| `setTimeout` | (native) | 1.35 | 51.28 | 4 | `addTimer` |
| `addTimer` | (native) | 49.93 | 49.93 | 58 | — |
| `renderCountdown` | `index-BPGcCMtp.js:1:206780` | 15.10 | 29.42 | 11 | — |
| `timerFound` | (native) | 0.00 | 28.72 | 0 | `postTask` |
| `postTask` | (native) | 8.74 | 28.72 | 10 | `postMessage` |
| `postMessage` | (native) | 19.98 | 19.98 | 25 | — |
| `Z` | `index-BPGcCMtp.js:1:201578` | 14.38 | 14.38 | 15 | — |
| `renderList` | `index-BPGcCMtp.js:1:205967` | 4.19 | 13.78 | 6 | `toggle` |
| `(anonymous)` | (native) | 0.00 | 13.35 | 0 | `evaluate` |

#### Music mode — local stub (10 simulated minutes)

| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |
|---|---|---:|---:|---:|---|
| `_runTo` | (native) | 6.48 | 299.36 | 9 | `_callFirstTimer` |
| `_callFirstTimer` | (native) | 7.60 | 290.69 | 9 | `timerFound`, `_takeFirstTimer`, `renderMinyanCountdown`, `_advanceNow` |
| `j2` | `index-BPGcCMtp.js:1:213557` | 5.98 | 237.69 | 7 | `renderCountdown`, `renderMinyanCountdown` |
| `D2` | `index-BPGcCMtp.js:1:211532` | 7.13 | 116.80 | 7 | `renderList`, `fitHeroHebrew`, `renderClock`, `renderArc`, `renderWeather`, `renderHero` |
| `M2` | `index-BPGcCMtp.js:1:213778` | 5.03 | 84.28 | 5 | `globalObject.<computed>` |
| `globalObject.<computed>` | (native) | 3.41 | 76.90 | 3 | `setTimeout`, `clearTimeout` |
| `setTimeout` | (native) | 1.95 | 73.08 | 2 | `addTimer` |
| `addTimer` | (native) | 71.13 | 71.13 | 61 | — |
| `timerFound` | (native) | 1.49 | 35.73 | 1 | `postTask` |
| `fitHeroHebrew` | `index-BPGcCMtp.js:1:207241` | 35.67 | 35.67 | 29 | — |
| `postTask` | (native) | 0.33 | 34.24 | 1 | `postMessage` |
| `postMessage` | (native) | 33.92 | 33.92 | 38 | — |
| `value` | (native) | 26.85 | 26.85 | 23 | — |
| `renderCountdown` | `index-BPGcCMtp.js:1:206780` | 7.62 | 24.90 | 7 | — |
| `(anonymous)` | (native) | 1.04 | 20.75 | 1 | `evaluate` |

## 5. Key Baseline Findings & Hot Spots

1. **Board mode steady-state (60s, `>= 1h` regime crossing 10:30 minute boundary, 6× CPU throttle)**: **243.88 ms** total main-thread task time (**0.406%** CPU), Script 59.05 ms, Layout 9.69 ms, Style 4.81 ms, **61** `TimerFire` wakeups, **2** layouts, **4** style recalcs, **4** paints, post-GC heap **2.15 MB**, **1440** DOM nodes.
2. **Per-second tick cost (`< 1h` vs `>= 1h`)**: In `< 1h` (countdown seconds ticking), each 1s tick causes **0.90 layouts, 0.90 style recalcs, 1.80 paints** (14.95 ms/tick). In `>= 1h` (between minute boundaries), `setText` no-op skipping avoids DOM writes → **0.00 layouts, 0.10 style recalcs, 0.00 paints** (4.49 ms/tick), while the 1s `setTimeout` still wakes every second.
3. **Minute-boundary & zman-rollover `refresh()`**: Minute boundary costs **35.84 ms** over 2 ticks (1 layouts, 1 style recalcs, 2 paints); zman rollover (`Sof Zman Tefillah` → `Chatzot`) costs **41.62 ms** (1 layouts, 1 style recalcs, 2 paints).
4. **Hidden-page behavior**: While `document.hidden === true`, the 1s `tick()` loop **keeps firing** (**16** `TimerFire` wakeups in 15s, 66.70 ms task time) because `visibilitychange` only refreshes on returning to `visible` and does not pause timers while hidden.
5. **Music mode (stub vs real Spotify embed)**: Music mode with local stub uses **225.96 ms** task time / **2.52 MB** heap / **1487** DOM nodes (2 layouts, 2 styles). With the **real Spotify embed** (LOADED (HTTP 200, 31 Spotify requests)), total renderer load rises to **273.20 ms** task time (+47.24 ms vs stub), **11.73 MB** heap (+9.20 MB), **3379** DOM nodes (+1892), **497** listeners, plus a Spotify Web Worker.
6. **10-minute stability**: Across 10 simulated minutes (600 ticks + 10 minute refreshes + 1 zman rollover), post-GC heap delta is **111.5 KiB** and DOM node delta is **0** (zero DOM growth).
