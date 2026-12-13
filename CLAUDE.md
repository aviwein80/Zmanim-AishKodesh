# Zmanim Board — project notes for Claude

Offline-first PWA that runs 24/7 as a wall board on an old ~2 GB RAM landscape tablet
(target viewports **800×480** and **1024×600**). Default location: Bet Shemesh, Israel.

## Hard constraints (do not violate)
- **Ultra-low RAM.** Vite + vanilla TypeScript + plain CSS only. No frameworks, no web fonts,
  no animation libraries, no CSS animations/transitions on always-visible elements.
- **Zero leaks over 24/7 uptime.** All DOM nodes are created once at startup and only mutated
  afterwards (`textContent`, attributes, classes). Every timer is a single stored handle that is
  cleared before it is re-armed. Event listeners are attached once (delegation), never per render.
- **100% offline zmanim.** Zmanim, Hebrew date, parsha and candle lighting are computed on-device
  with `@hebcal/core`. The network is only used for weather (optional) and app updates.
- **No paid / keyed APIs.** Weather = Open-Meteo (free, no key), cached in `localStorage`.
- **Repo:** personal repo `aviwein80/Zmanim1` only. GitHub Pages base path is `/Zmanim1/`.

## Architecture (`src/`)
| File | Role |
|---|---|
| `config.ts` | Location (Bet Shemesh 31.7470, 34.9881, `Asia/Jerusalem`, `il: true`) and constants |
| `time.ts` | Timezone-safe helpers (civil date in Asia/Jerusalem, formatting, countdowns); cached `Intl` formatters |
| `zmanim.ts` | **Pure.** `computeDay()` → 13–14 zmanim; `getBoardState()` → next zman + rollover after Tzeit; `getSolarWindow()` for the arc; small bounded day cache |
| `arc.ts` | **Pure.** Piecewise-linear arc progress (Netz 0 → Chatzot 0.5 → Shkiah 1; Shkiah 0 → Chatzot HaLayla 0.5 → Netz 1) and SVG point math |
| `calendar.ts` | Hebrew date (switches at Shkiah, "ליל" prefix), parsha (Israel schedule), today's holiday |
| `settings.ts` | `localStorage` settings: theme, 12h/24h, candle offset 40/20, arc placement |
| `weather.ts` | Open-Meteo fetch every 30 min when online, `AbortController` timeout, cache + stale display |
| `wakelock.ts` | Screen Wake Lock with re-acquire on visibility; graceful no-op when unsupported |
| `ui.ts` | Builds the DOM once, then pure "set if changed" renderers |
| `main.ts` | Bootstrap + one self-aligning 1 s `setTimeout` loop; full refresh only on minute/zman boundaries |
| `sw/sw-template.js` | Service worker template; `vite.config.ts` injects the precache list + content hash at build |

Zmanim definitions (hebcal): Alot 16.1°, Misheyakir 11.5°, Netz/Shkiah sea-level, GRA = sunrise→sunset,
MGA = 72 min fixed (`sofZmanShmaMGA`), Tzeit 8.5°. Display rounding is stringent: "earliest" zmanim round
**up**, "latest" zmanim round **down**; countdowns/past-state use the same rounded instant.
Candle lighting comes from hebcal's calendar (Friday + Erev Yom Tov; after-Tzeit cases are labelled).
All times are computed for `Asia/Jerusalem` regardless of the device timezone.

## Runtime behaviour worth knowing
- `?at=<ISO with offset>` simulates another moment (clock keeps running), e.g. `?at=2026-12-18T15:50:00%2B02:00`.
  Used by tests and the browser verifier; never needed in production.
- Service worker is cache-first for the app shell; a new deploy is picked up on the next navigation.
  `main.ts` reloads once a day at 03:00 Jerusalem time (only when SW-controlled, uptime > 6 h) as a
  memory-hygiene safety net, which also applies pending updates.
- Settings live in `localStorage` key `zmanim-board:settings:v1`; weather cache in `zmanim-board:weather:v1`.
- Playwright for `verify:browser` is not a dependency (use a global install / `npx playwright install chromium`).

## Verification (run before every commit)
```bash
npm ci
npm run build            # tsc --noEmit + vite build — must be zero errors
npm test                 # Vitest: zmanim (GRA+MGA, rollover) and arc math
npm run preview &        # http://localhost:4173/Zmanim1/
npm run verify:browser   # Playwright (global install): 800x480 + 1024x600 overflow, hero size,
                         # overlay open + 7 s auto-dismiss, offline restart, zero console errors
```

## Deploy
`.github/workflows/deploy.yml` builds, tests and deploys `dist/` to GitHub Pages on push to `main`.
One-time repo setting: **Settings → Pages → Source: GitHub Actions**.
