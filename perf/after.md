# Performance After-Fix — Aish Kodesh Zmanim Board

- **Generated**: 2026-12-16T22:44:09.930Z
- **Target URL**: `http://localhost:4173/Zmanim-AishKodesh/`
- **Viewport**: `1280×800` (DPR 1)
- **CPU Throttle**: `6×` via CDP `Emulation.setCPUThrottlingRate`
- **Runtime**: Node `v22.23.5`, Chromium `159.0.8154.6`
- **Network mocks**: Open-Meteo weather mocked deterministically (`17.6 °C`, WMO `2`); Run B stubs Spotify locally; Run C allows live Spotify network.
- **Measurement hygiene**: The 60s real-time runs use CDP `Tracing` + `Performance.getMetrics` **without** V8 sampling profiler active (sampling interrupts under 6× CPU throttle inflate `TaskDuration` by ~20–30×). Function-level V8 CPU profiles are captured in a separate isolated pass (Section 4.4).

## 1. Production Bundle Size (`dist/`)

| File | Raw | Gzip (`zlib.gzipSync`) |
|---|---:|---:|
| `assets/index-BvPT8iCJ.js` | 226,887 B (221.57 KiB) | 77,518 B (75.70 KiB) |
| `assets/index-DbWxBQR0.css` | 24,884 B (24.30 KiB) | 5,591 B (5.46 KiB) |
| **JS subtotal** | **226,887 B (221.57 KiB)** | **77,518 B (75.70 KiB)** |
| **CSS subtotal** | **24,884 B (24.30 KiB)** | **5,591 B (5.46 KiB)** |
| **JS + CSS total** | **251,771 B (245.87 KiB)** | **83,109 B (81.16 KiB)** |

Supplementary precached shell & data files:

| File | Raw | Gzip |
|---|---:|---:|
| `index.html` | 22,201 B (21.68 KiB) | 5,310 B (5.19 KiB) |
| `sw.js` | 2,318 B (2.26 KiB) | 1,132 B (1.11 KiB) |
| `manifest.webmanifest` | 994 B (0.97 KiB) | 407 B (0.40 KiB) |
| `shuls/aish-kodesh.json` | 39,700 B (38.77 KiB) | 2,584 B (2.52 KiB) |
| `shuls/index.json` | 163 B (0.16 KiB) | 132 B (0.13 KiB) |

## 2. 60-Second Real-Time CDP Traces (1280×800, 6× CPU Throttle)

### Side-by-Side Summary

| Run | Task (ms) | Busy % | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Paints | TimerFires | Post-GC Heap | DOM Nodes | Listeners |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Run A: Board mode (60s) | 135.20 | 0.225% | 17.90 | 8.45 | 2.09 | 2 | 4 | 4 | 5 | 2.15 MB | 1440 | 40 |
| Run B: Music mode — local Spotify stub (60s) | 115.90 | 0.193% | 10.21 | 8.37 | 3.55 | 2 | 2 | 4 | 2 | 2.50 MB | 1435 | 40 |
| Run C: Music mode — REAL Spotify embed (60s) | 177.15 | 0.295% | 9.67 | 7.22 | 3.29 | 2 | 2 | 4 | 3 | 11.71 MB | 3327 | 499 |

### Run A: Board mode (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.00 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim-AishKodesh/sw.js`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 135.20 ms | 0.225% (27.04 ms/tick) |
| ScriptDuration | 17.90 ms | 0.030% (3.58 ms/tick) |
| LayoutDuration | 8.45 ms | 0.014% |
| RecalcStyleDuration | 2.09 ms | 0.003% |
| LayoutCount | 2 | 0.400 / tick |
| RecalcStyleCount | 4 | 0.800 / tick |
| Paint (trace count) | 4 | 0.800 / tick |
| TimerFire (trace count) | 5 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 2.17 MB → 2.16 MB → **2.15 MB** | Δ post-GC: -18.3 KiB |
| DOM Nodes (before → post-GC) | 1440 → **1440** | Δ 0 |
| JSEventListeners / Documents / Frames | 40 / 1 / 1 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 427 | 155.78 | 0.365 | 16.09 |
| `TimerFire` | 5 | 23.35 | 4.670 | 12.31 |
| `FunctionCall` | 5 | 17.92 | 3.583 | 10.93 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 4 | 2.11 | 0.527 | 0.97 |
| `Layout` | 2 | 8.38 | 4.191 | 4.81 |
| `PrePaint` | 6 | 8.04 | 1.340 | 2.33 |
| `Paint` | 4 | 6.50 | 1.626 | 2.70 |
| `CompositeLayers` | 8 | 10.77 | 1.346 | 2.69 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 47.61 | 11.901 | 12.00 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

`FunctionCall` attribution by origin: **board-app** 5× (17.92 ms) | **spotify** 0× (0.00 ms) | **other/native** 0× (0.00 ms).

Top trace `FunctionCall` entries:
- `P2` [board-app] (`index-BvPT8iCJ.js:1`): 4×, 17.84 ms total (max 10.93 ms)
- `(anonymous)` [board-app] (`?at=2026-12-13T10%3A29%3A30%2B02%3A00:293`): 1×, 0.08 ms total (max 0.08 ms)

### Run B: Music mode — local Spotify stub (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.06 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Music state**: stage=`player`, next minyan=**Mincha Gedola** (1:20PM), minyan countdown `2h 50m` → `2h 49m`
- **Spotify embed**: **STUBBED (1 local stub requests)**; 0 Spotify request(s) during the 60s trace (iframe rendered in-process — included in main CDP metrics)
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim-AishKodesh/sw.js`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 115.90 ms | 0.193% (57.95 ms/tick) |
| ScriptDuration | 10.21 ms | 0.017% (5.11 ms/tick) |
| LayoutDuration | 8.37 ms | 0.014% |
| RecalcStyleDuration | 3.55 ms | 0.006% |
| LayoutCount | 2 | 1.000 / tick |
| RecalcStyleCount | 2 | 1.000 / tick |
| Paint (trace count) | 4 | 2.000 / tick |
| TimerFire (trace count) | 2 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 2.53 MB → 2.51 MB → **2.50 MB** | Δ post-GC: -26.1 KiB |
| DOM Nodes (before → post-GC) | 1435 → **1435** | Δ 0 |
| JSEventListeners / Documents / Frames | 40 / 2 / 2 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 430 | 134.34 | 0.312 | 18.35 |
| `TimerFire` | 2 | 11.18 | 5.588 | 8.65 |
| `FunctionCall` | 2 | 10.22 | 5.109 | 7.76 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 2 | 3.55 | 1.776 | 2.46 |
| `Layout` | 2 | 7.38 | 3.690 | 3.99 |
| `PrePaint` | 3 | 3.61 | 1.204 | 2.64 |
| `Paint` | 4 | 9.04 | 2.260 | 2.92 |
| `CompositeLayers` | 4 | 4.35 | 1.087 | 1.78 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 58.76 | 14.690 | 15.07 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

`FunctionCall` attribution by origin: **board-app** 2× (10.22 ms) | **spotify** 0× (0.00 ms) | **other/native** 0× (0.00 ms).

Top trace `FunctionCall` entries:
- `P2` [board-app] (`index-BvPT8iCJ.js:1`): 2×, 10.22 ms total (max 7.76 ms)

### Run C: Music mode — REAL Spotify embed (60s)

- **Simulated start**: `2026-12-13T10:29:30+02:00` (wall window: `60.06 s`, 6× CPU throttle)
- **Board state**: `10:29AM` → `10:30AM` | UP NEXT: **Chatzot** (11:34AM), countdown `1h 4m` → `1h 3m` | Weather: `18°`
- **Music state**: stage=`player`, next minyan=**Mincha Gedola** (1:20PM), minyan countdown `2h 50m` → `2h 49m`
- **Spotify embed**: **LOADED (HTTP 200, 31 Spotify requests)** (~829.5 KiB Content-Length logged), initial load settle: 19233 ms; 0 Spotify request(s) during the 60s trace (iframe rendered in-process — included in main CDP metrics)
- **Weather mock**: 1 total request(s) (0 during the 60s trace)
- **Active workers**: `service_worker`: `http://localhost:4173/Zmanim-AishKodesh/sw.js`, `worker`: `blob:https://open.spotify.com/d8fd0c19-290e-4c70-8958-20ea43554ec9`
- **Console errors**: 0

#### Main-Thread CDP Metrics (`Performance.getMetrics` deltas)

| Metric | Value | % of 60s / Per-Tick |
|---|---:|---:|
| TaskDuration (busy time) | 177.15 ms | 0.295% (59.05 ms/tick) |
| ScriptDuration | 9.67 ms | 0.016% (3.22 ms/tick) |
| LayoutDuration | 7.22 ms | 0.012% |
| RecalcStyleDuration | 3.29 ms | 0.005% |
| LayoutCount | 2 | 0.667 / tick |
| RecalcStyleCount | 2 | 0.667 / tick |
| Paint (trace count) | 4 | 1.333 / tick |
| TimerFire (trace count) | 3 | — |
| JSHeapUsedSize (before → pre-GC → post-GC) | 11.72 MB → 11.72 MB → **11.71 MB** | Δ post-GC: -19.6 KiB |
| DOM Nodes (before → post-GC) | 3327 → **3327** | Δ 0 |
| JSEventListeners / Documents / Frames | 499 / 3 / 2 | — |

#### CDP Trace Event Breakdown

| Trace Event | Count | Total (ms) | Mean (ms) | Max (ms) |
|---|---:|---:|---:|---:|
| `RunTask` | 680 | 202.41 | 0.298 | 33.72 |
| `TimerFire` | 3 | 12.99 | 4.331 | 6.98 |
| `FunctionCall` | 3 | 9.69 | 3.230 | 5.15 |
| `EvaluateScript` | 0 | 0.00 | 0.000 | 0.00 |
| `UpdateLayoutTree` | 2 | 3.85 | 1.923 | 1.97 |
| `Layout` | 2 | 7.17 | 3.583 | 4.17 |
| `PrePaint` | 3 | 4.06 | 1.355 | 2.56 |
| `Paint` | 4 | 7.64 | 1.909 | 1.95 |
| `CompositeLayers` | 4 | 13.67 | 3.417 | 6.26 |
| `MinorGC` | 0 | 0.00 | 0.000 | 0.00 |
| `MajorGC` | 4 | 104.96 | 26.239 | 31.42 |
| `ResourceSendRequest` | 0 | 0.00 | 0.000 | 0.00 |

`FunctionCall` attribution by origin: **board-app** 2× (7.89 ms) | **spotify** 1× (1.80 ms) | **other/native** 0× (0.00 ms).

Top trace `FunctionCall` entries:
- `P2` [board-app] (`index-BvPT8iCJ.js:1`): 2×, 7.89 ms total (max 5.15 ms)
- `r` [spotify] (`_app-8ca7b2e6abdc3464.js:2`): 1×, 1.80 ms total (max 1.80 ms)

## 3. Hidden-Page Check (15s Real-Time, `document.hidden === true`)

_Emulated via configurable `document.hidden` / `document.visibilityState` getters + dispatched `visibilitychange` (headless Chromium does not occlude background tabs). Verified `hidden=true` (`hidden`) during measurement and clean restore to `visible` afterwards._

| Metric | Value over 15s while hidden |
|---|---:|
| `TimerFire` count | **1** (0.07 / s) |
| `FunctionCall` count | 1 |
| `TaskDuration` | 10.59 ms |
| `ScriptDuration` | 0.09 ms |
| `LayoutCount` / `RecalcStyleCount` / `Paint` | 0 / 0 / 0 |

## 4. 10 Simulated Minutes Run (Board Mode, `page.clock`, 6× CPU Throttle)

- **Simulated window**: `2026-12-13T09:49:00+02:00` → +10 min (Bet Shemesh, 2026-12-13). Starts at **Sof Zman Tefillah** (9:53AM, `3m 59s` — `< 1h` regime), crosses the real zman boundary at **09:53 AM** into **Chatzot** (11:34 AM — `>= 1h` regime).
- **Note on minute batching**: `page.clock.runFor(60_000)` runs all 60 JS timer ticks per minute before yielding to the compositor, so `TaskDuration`/`ScriptDuration` capture all 60 ticks + 1 full `refresh()`, while per-tick rendering (`Layout`/`RecalcStyle`/`Paint`) is isolated with real compositor flushes in Section 4.2 below.

### 4.1 Minute-by-Minute Metrics (`page.clock.runFor(60_000)` × 10)

| Min | End Clock | Regime | UP NEXT (End) | Task (ms) | Script (ms) | Layout (ms) | Style (ms) | Layouts | Styles | Post-GC Heap | DOM Nodes |
|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 9:50AM | < 1h | Sof Zman Tefillah (`3m 0s`) | 68.19 | 1.74 | 10.67 | 1.76 | 4 | 4 | 2.27 MB | 1440 |
| 2 | 9:51AM | < 1h | Sof Zman Tefillah (`2m 0s`) | 65.38 | 0.08 | 8.58 | 1.25 | 4 | 4 | 2.28 MB | 1440 |
| 3 | 9:52AM | < 1h | Sof Zman Tefillah (`1m 0s`) | 101.37 | 4.00 | 21.49 | 4.13 | 6 | 6 | 2.30 MB | 1440 |
| 4 | 9:53AM | rollover (<1h -> >=1h) | Chatzot (`1h 41m`) | 127.01 | 0.12 | 26.18 | 5.48 | 7 | 7 | 2.30 MB | 1440 |
| 5 | 9:54AM | >= 1h | Chatzot (`1h 40m`) | 45.61 | 0.02 | 7.28 | 0.49 | 2 | 2 | 2.31 MB | 1440 |
| 6 | 9:55AM | >= 1h | Chatzot (`1h 39m`) | 37.56 | 0.01 | 3.65 | 3.71 | 2 | 2 | 2.31 MB | 1440 |
| 7 | 9:56AM | >= 1h | Chatzot (`1h 38m`) | 35.63 | 0.01 | 5.41 | 1.15 | 2 | 2 | 2.33 MB | 1440 |
| 8 | 9:57AM | >= 1h | Chatzot (`1h 37m`) | 43.04 | 0.05 | 6.58 | 0.78 | 2 | 3 | 2.35 MB | 1440 |
| 9 | 9:58AM | >= 1h | Chatzot (`1h 36m`) | 34.21 | 0.01 | 7.30 | 1.35 | 2 | 2 | 2.35 MB | 1440 |
| 10 | 9:59AM | >= 1h | Chatzot (`1h 35m`) | 40.15 | 0.59 | 4.92 | 0.98 | 2 | 3 | 2.35 MB | 1440 |
| **Total** | — | 10 min | — | **598.14** | **6.64** | **102.06** | **21.07** | **33** | **35** | Δ **80.5 KiB** | Δ **0** |

Per-regime minute averages:
- **`< 1h` minutes (3)**: Task 78.31 ms/min, Script 1.94 ms/min, Layout 13.58 ms/min, Style 2.38 ms/min
- **Zman rollover minute (1)**: Task 127.01 ms/min, Script 0.12 ms/min, Layout 26.18 ms/min, Style 5.48 ms/min
- **`>= 1h` minutes (6)**: Task 39.37 ms/min, Script 0.12 ms/min, Layout 5.86 ms/min, Style 1.41 ms/min

### 4.2 Isolated Per-Tick Micro-Benchmarks (Frame-Flushed Between Ticks)

| Scenario | Ticks | Transition | Task / tick | Script / tick | Layout / tick | Style / tick | Layouts / tick | Styles / tick | Paints / tick |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 10 ticks in < 1h (no minute boundary) | 10 | `9:49AM (Sof Zman Tefillah 3m 49s)` → `9:49AM (Sof Zman Tefillah 3m 40s)` | 15.80 ms | 0.17 ms | 2.96 ms | 0.54 ms | **0.90** | **0.90** | **1.80** |
| 10 ticks in >= 1h (no minute boundary) | 10 | `9:54AM (Chatzot 1h 39m)` → `9:54AM (Chatzot 1h 39m)` | 4.13 ms | 0.00 ms | 0.00 ms | 0.18 ms | **0.00** | **0.10** | **0.00** |
| Minute-boundary tick (>= 1h) | 2 | `9:54AM (Chatzot 1h 39m)` → `9:55AM (Chatzot 1h 39m)` | 16.70 ms | 0.01 ms | 1.55 ms | 1.21 ms | **0.50** | **0.50** | **1.00** |
| Zman-rollover tick (Sof Zman Tefillah -> Chatzot) | 2 | `9:52AM (Sof Zman Tefillah 1s)` → `9:53AM (Chatzot 1h 41m)` | 24.53 ms | 1.29 ms | 5.25 ms | 2.12 ms | **0.50** | **0.50** | **1.00** |

### 4.3 30-Minute Weather Refresh Check

- **Requests**: 1 at boot → 1 after 10 min → **2** after crossing +30 min (**CONFIRMED triggered**).
- **30-min boundary window cost (25s sim span incl. fetch + `renderWeather`)**: Task 39.08 ms, Script 0.02 ms, LayoutCount 2, RecalcStyleCount 2.

### 4.4 Isolated V8 CPU Function Hotspots (10 Simulated Minutes, 200 µs Sampling)

_Captured in a dedicated pass outside the 60s traces so profiler sampling does not perturb `TaskDuration`._

#### Board mode (10 simulated minutes)

| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |
|---|---|---:|---:|---:|---|
| `_callFirstTimer` | (native) | 4.99 | 176.25 | 6 | `timerFound`, `_takeFirstTimer` |
| `_runTo` | (native) | 0.00 | 176.04 | 0 | `_callFirstTimer` |
| `P2` | `index-BvPT8iCJ.js:1:215694` | 3.83 | 146.71 | 6 | `renderCountdown` |
| `A2` | `index-BvPT8iCJ.js:1:213545` | 6.45 | 74.63 | 4 | `renderClock`, `renderList`, `renderArc`, `renderHero` |
| `F2` | `index-BvPT8iCJ.js:1:215971` | 2.98 | 45.61 | 6 | `globalObject.<computed>` |
| `globalObject.<computed>` | (native) | 0.00 | 41.73 | 0 | `setTimeout` |
| `setTimeout` | (native) | 1.33 | 41.73 | 2 | `addTimer` |
| `addTimer` | (native) | 40.41 | 40.41 | 42 | — |
| `renderCountdown` | `index-BvPT8iCJ.js:1:208383` | 6.01 | 22.60 | 8 | — |
| `Z` | `index-BvPT8iCJ.js:1:203112` | 20.50 | 20.50 | 22 | — |
| `timerFound` | (native) | 0.00 | 19.33 | 0 | `postTask` |
| `postTask` | (native) | 0.00 | 19.33 | 0 | `postMessage` |
| `postMessage` | (native) | 19.33 | 19.33 | 16 | — |
| `value` | (native) | 16.38 | 16.38 | 15 | — |
| `M2` | `index-BvPT8iCJ.js:1:214734` | 0.17 | 15.85 | 1 | `renderCard` |

#### Music mode — local stub (10 simulated minutes)

| Function | Location | Self (ms) | Total (ms) | Samples | Named Callees |
|---|---|---:|---:|---:|---|
| `_runTo` | (native) | 2.58 | 130.70 | 4 | `_callFirstTimer` |
| `_callFirstTimer` | (native) | 8.07 | 128.42 | 8 | `_takeFirstTimer`, `timerFound` |
| `P2` | `index-BvPT8iCJ.js:1:215694` | 7.01 | 103.49 | 8 | `renderCountdown`, `renderMinyanCountdown` |
| `A2` | `index-BvPT8iCJ.js:1:213545` | 5.75 | 48.85 | 4 | `renderClock`, `renderHero`, `renderWeather`, `fitHeroHebrew`, `applyTheme` |
| `F2` | `index-BvPT8iCJ.js:1:215971` | 1.59 | 33.64 | 4 | `globalObject.<computed>` |
| `globalObject.<computed>` | (native) | 0.00 | 31.98 | 0 | `setTimeout` |
| `setTimeout` | (native) | 0.00 | 31.98 | 0 | `addTimer` |
| `addTimer` | (native) | 31.98 | 31.98 | 38 | — |
| `(anonymous)` | (native) | 0.12 | 24.39 | 1 | `evaluate` |
| `evaluate` | (native) | 1.06 | 24.27 | 3 | — |
| `(anonymous)` | (native) | 2.76 | 23.21 | 3 | `runFor` |
| `runFor` | (native) | 0.07 | 20.45 | 1 | `_runWithDisabledRealTimeSync` |
| `_runWithDisabledRealTimeSync` | (native) | 0.00 | 20.38 | 0 | — |
| `(anonymous)` | (native) | 0.86 | 20.38 | 1 | `_runTo` |
| `Z` | `index-BvPT8iCJ.js:1:203112` | 16.04 | 16.04 | 16 | — |

## 5. Key Baseline Findings & Hot Spots

1. **Board mode steady-state (60s, `>= 1h` regime crossing 10:30 minute boundary, 6× CPU throttle)**: **135.20 ms** total main-thread task time (**0.225%** CPU), Script 17.90 ms, Layout 8.45 ms, Style 2.09 ms, **5** `TimerFire` wakeups, **2** layouts, **4** style recalcs, **4** paints, post-GC heap **2.15 MB**, **1440** DOM nodes.
2. **Per-second tick cost (`< 1h` vs `>= 1h`)**: In `< 1h` (countdown seconds ticking), each 1s tick causes **0.90 layouts, 0.90 style recalcs, 1.80 paints** (15.80 ms/tick). In `>= 1h` (between minute boundaries), `setText` no-op skipping avoids DOM writes → **0.00 layouts, 0.10 style recalcs, 0.00 paints** (4.13 ms/tick), while the 1s `setTimeout` still wakes every second.
3. **Minute-boundary & zman-rollover `refresh()`**: Minute boundary costs **33.40 ms** over 2 ticks (1 layouts, 1 style recalcs, 2 paints); zman rollover (`Sof Zman Tefillah` → `Chatzot`) costs **49.07 ms** (1 layouts, 1 style recalcs, 2 paints).
4. **Hidden-page behavior**: While `document.hidden === true`, the tick loop is **paused** (**1** `TimerFire` in 15s — one-shot boot watchdog only; 0.09 ms script / 10.59 ms task time, 0/0/0 layout/style/paint).
5. **Music mode (stub vs real Spotify embed)**: Music mode with local stub uses **115.90 ms** task time / **2.50 MB** heap / **1435** DOM nodes (2 layouts, 2 styles). With the **real Spotify embed** (LOADED (HTTP 200, 31 Spotify requests)), total renderer load rises to **177.15 ms** task time (+61.25 ms vs stub), **11.71 MB** heap (+9.20 MB), **3327** DOM nodes (+1892), **499** listeners, plus a Spotify Web Worker.
6. **10-minute stability**: Across 10 simulated minutes (600 ticks + 10 minute refreshes + 1 zman rollover), post-GC heap delta is **80.5 KiB** and DOM node delta is **0** (zero DOM growth).
