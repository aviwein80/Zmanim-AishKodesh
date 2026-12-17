# Aish Kodesh Zmanim Board — project notes for Claude

Offline-first PWA that runs 24/7 as a wall board on an old ~2 GB RAM landscape tablet
(target viewports **800×480**, **1024×600**, and **1280×800**). Default location: Bet Shemesh, Israel; any city
worldwide can be chosen in Settings (26 offline presets, one-time geolocation, city search).

**Phase 2** of the Zmanim Board: seeded from `aviwein80/Zmanim1` `main` (v1), plus offline-first **shul
davening times** (first shul: Aish Kodesh, Ramat Bet Shemesh) under the UP NEXT card, and **Music mode**
(a Spotify player beside a slim zmanim column).

## Hard constraints (do not violate)
- **Ultra-low RAM.** Vite + vanilla TypeScript + plain CSS only. No frameworks, no web fonts,
  no animation libraries, no CSS animations/transitions on always-visible elements.
- **Zero leaks over 24/7 uptime.** All DOM nodes are created once at startup and only mutated
  afterwards (`textContent`, attributes, classes). Every timer is a single stored handle that is
  cleared before it is re-armed. Event listeners are attached once (delegation), never per render.
  No iframes exist anywhere in the app.
- **100% offline zmanim.** Zmanim, Hebrew date, parsha and candle lighting are computed on-device
  with `@hebcal/core`. The network is only used for weather (optional), the optional location
  lookup/search in Settings, opening Spotify in a separate browser window, and app updates. Shul times are static JSON files of the app itself
  (`public/shuls/`), precached by the service worker like the rest of the shell.
- **No paid / keyed APIs.** Weather = Open-Meteo (free, no key), cached in `localStorage` scoped to
  the location's lat/lon. City search = Open-Meteo Geocoding; "my location" names the fix with
  BigDataCloud's free client reverse geocoder + Open-Meteo `timezone=auto`; all fall back offline.
- **Liveliness without cost.** Sky tint, arc glow/stars/fill, the UP NEXT progress bar and weather
  icons change only via attributes/classes/`transform`; no rAF loops, no transitions/animations
  (the verifier asserts zero computed animations/transitions).
- **Repo:** personal repo `aviwein80/Zmanim-AishKodesh` only (never push to `Zmanim1`, the v1 base).
  GitHub Pages base path is `/Zmanim-AishKodesh/` (`vite.config.ts` `BASE`, manifest `id`).
- **Same origin as Zmanim1** (`aviwein80.github.io`): localStorage keys (`aishkodesh-board:*`) and the SW
  cache prefix (`aishkodesh-board-`) must stay distinct from v1's `zmanim-board*`, or each app's service
  worker deletes the other's caches and they share settings.
- **Old engines.** Supported floor is Chromium/WebView **73** (build target `chrome73`; `?.`/`??` are
  lowered). Keep CSS working there: no flex `gap` (use sibling margins), no `inset`, and give every
  `min()`/`clamp()` a plain fallback declaration first. `src/polyfills.ts` (first import) adds
  `String.prototype.replaceAll` for hebcal. BigInt (temporal-polyfill) makes Chrome 67 a hard floor.

## Architecture (`src/`)
| File | Role |
|---|---|
| `config.ts` | Timing constants (overlay 7 s, shul overlay 18 s, settings idle, weather, lookup + shul fetch timeouts, shul retry, daily reload, Spotify close poll 2 s, status note 5 s) |
| `location.ts` | **Pure.** `BoardLocation` `{ name, lat, lon, tzid, il, defaultCandleOffset }`, 26 `PRESETS` (Bet Shemesh first = default), validation (`parseLocation`, IANA check, \|lat\| ≤ 64), `localStorage` persistence. Candle default: 40 Jerusalem/Bet Shemesh, 20 rest of Israel, 18 diaspora |
| `lookup.ts` | One-time `getCurrentPosition` (never `watchPosition`) + reverse name/timezone; Open-Meteo city search (6 results). One AbortController/timer; calm `LookupError` messages; pure parsers are unit-tested |
| `time.ts` | Timezone-safe helpers; display timezone = the selected city (`setBoardTimeZone`), `civilDate(instant, tz)`, `zonedInstant()`, `formatTimeIn()` (shul times in the shul's zone); `formatCountdown()` → `1h 22m` / `22m 59s` / `45s` (never `22:59`); `formatCountdownMinutes()` → `1h 12m` / `12m` (minyanim); `Intl` formatters cached per zone |
| `zmanim.ts` | **Pure.** `makePlace()`; `computeDay(ymd, candle, place, night)` → 13–16 zmanim (MGA rows carry a 72-min `alt`; optional Rabbeinu Tam + Chatzot HaLayla; zmanim that never occur at high latitude are dropped); `getBoardState()` → next zman, `prevTime` (progress bar) and rollover; `getSolarWindow()` for the arc; small bounded day cache keyed by place + options |
| `sky.ts` | **Pure.** Five auto-theme sky phases from the day's displayed zmanim: dawn (Alot→Netz), morning (→Chatzot), afternoon (→Plag), golden (→Tzeit), night (Tzeit→Alot) |
| `arc.ts` | **Pure.** Piecewise-linear arc progress (Netz 0 → Chatzot 0.5 → Shkiah 1; Shkiah 0 → Chatzot HaLayla 0.5 → Netz 1) and SVG point math |
| `calendar.ts` | Hebrew date (switches at Shkiah, "ליל" prefix), parsha + holidays on the Israel or diaspora schedule (`il`), today's holiday (ranked; BeHaB / Yom Kippur Katan / minor customs hidden; two significant events joined with " · ") |
| `music.ts` | **Pure** (apart from `clearLegacyMusicStorage()`). Constants (`SPOTIFY_URL`, `SPOTIFY_WINDOW_NAME`, `LEGACY_MUSIC_KEY`), `spotifyPopupRect()` / `spotifyPopupFeatures()` (right 2/3 popup geometry from `screen.avail*`, no `noopener`/`noreferrer`), and boot cleanup of the retired `aishkodesh-board:music:v1` key |
| `settings.ts` | `localStorage` settings: theme, 12h/24h, candle offset 40/20/18 (first run = the location's default; choosing a city resets it to that city's default), arc placement, `rabbeinuTam` / `chatzotLayla` (both ON by default), `shulMode` `'1'` (default) / `'2'` |
| `weather.ts` | Open-Meteo fetch every 30 min when online, `AbortController` timeout, cache scoped to lat/lon (another city's reading is never shown), `setLocation()` refetches; WMO code → colour SVG icon |
| `wakelock.ts` | Screen Wake Lock with re-acquire on visibility; graceful no-op when unsupported |
| `ui.ts` | Builds the DOM once, then pure "set if changed" renderers. Layout: header (Hebrew date, Gregorian date, parsha, colour weather icon + temp with the active city under it, labelled ≥ 44 px **Spotify** button `#spotify-btn`, gear); left column, top to bottom = live clock (`#clock`, largest text on screen, plain ink), the compact warm-tinted UP NEXT card (`#hero`: badge + Hebrew name on one line, name, accent-coloured time, MGA 72 line, progress bar, countdown, corner arc with sun glow / moon + stars / filled trail), then the shul card(s) (`#shuls`, fills the rest); right column = list (16 rows max, no scrolling). Slim Spotify view adds `#minyan` + large **✕ Close Spotify** (`#spotify-close`). Settings sheet = Location column + Display column; `setView()` sets `<html data-view>`; `fitHeroHebrew()` hides the Hebrew zman name in Music mode when it does not fit (one layout read per full refresh); `showSpotifyNote()` / `hideSpotifyNote()` manage the self-dismissing status toast |
| `shul.ts` | **Pure.** Shul JSON validation (`parseShulSchedule`, `parseShulIndex`), parsha-week matching (`findWeek`: hebcal parsha of the coming Shabbat, checked by date), `shulDay()` (weekday / Friday / Shabbat / special day; "netz" entries resolved from computed sunrise), bounded `ShulDayCache`, `getShulCard()` / `getShulOverlay()` views, `shulRows()` text for the DOM, `getNextMinyan()` + `minyanNote()` (Music mode) |
| `shul-service.ts` | Loads `shuls/index.json` + the first two shul files once (one AbortController, `SHUL_TIMEOUT_MS`), retries every 15 min on failure and on `online`; per-slot state loading / empty / error / ready |
| `shul-ui.ts` | Shul card(s) + expanded shul card: fixed row pools (8 per card, 9 per overlay column) created once; layouts `list` (1 Shul), `grid` (Friday/Shabbat), `compact` (2 Shuls); `msg` / `placeholder` states; Music mode's slim `#minyan` card (`renderMinyan()` per refresh, `renderMinyanCountdown()` per second) |
| `main.ts` | Bootstrap + one self-aligning 1 s `setTimeout` loop; full refresh only on minute/zman boundaries or when the clock jumps backwards; Spotify side-window open/close + single 2 s `popup.closed` poll timer |
| `polyfills.ts` | Must stay the first import of `main.ts` |
| `sw/sw-template.js` | Service worker template; `vite.config.ts` injects the precache list (every `dist/` file, incl. `shuls/*.json`) + content hash at build, so a new shul JSON = a new SW = a new cache. Only intercepts same-origin `GET` requests under `BASE` |
| `public/shuls/` | `index.json` (`[{ id, name, hebrewName, city, file }]`) + one schedule JSON per shul (`aish-kodesh.json`, generated — never hand-edit) |
| `scripts/lib/aishkodesh-parse.mjs` | **Pure** sheet parser + validator (plain ESM JS, `@ts-check`, types in `.d.mts`), shared by the update script and Vitest |
| `scripts/update-aishkodesh.mjs` | Downloads `condensed.pdf`, `pdftotext -layout` + `pdfinfo`, reads netz offsets from the shul's `times.html`, parses, validates, writes the JSON only if it changed and passed (`--check`, `--pdf`, `--text`, `--title`) |

Zmanim definitions (hebcal) follow **MyZmanim (Beit Shemesh)**: Alot 16.1° (`alotHaShachar`), Misheyakir 11.5°,
Netz/Shkiah sea-level, GRA = sunrise→sunset, Tzeit 8.5°. MGA Shema/Tefillah show two opinions in one row:
main = **MGA 16.1°** (`sofZmanShmaMGA16Point1` / `sofZmanTfillaMGA16Point1`), secondary = **72 min** fixed
(`sofZmanShmaMGA` / `sofZmanTfillaMGA`), carried as `Zman.alt`. The secondary is display-only (row tag, hero and
overlay line); next zman, countdown, past dimming and sort use the main time only. Mincha Gedola = the **later** of
Chatzot + 30 min and hebcal `minchaGedola()` (half a seasonal hour) — MyZmanim "Lechumra"; in winter it is always
Chatzot + 30. Display rounding, as MyZmanim: Misheyakir, Netz, Mincha Gedola, Mincha Ketana, Plag and Tzeit round
**up**; everything else (Alot, both MGA opinions, GRA, Chatzot, Shkiah, candles) rounds **down**. Countdowns/past-state
use the same rounded instant. Alot rounds down every day, including minor fasts.
Candle lighting: hebcal's calendar decides *whether* (Friday + Erev Yom Tov, Israel/diaspora), we compute
floor(Shkiah) − offset ourselves (hebcal silently swaps 18 for its Israeli city default). "From Tzeit"
cases use our exact Tzeit rounded up (hebcal's own event is rounded to the *nearest* minute) and sort right after Tzeit.
Night zmanim (optional): **Rabbeinu Tam** = Shkiah + 72 min, rounded **up**; **Chatzot HaLayla** = hebcal
`chatzotNight()` of the *next* date (midpoint of Shkiah → next Netz), rounded **down**. After Tzeit the board counts
down to Rabbeinu Tam, then Chatzot HaLayla, then rolls to tomorrow's Alot. Chatzot HaLayla can fall after civil
midnight (Israel summer ≈ 00:41): until it passes, `getBoardState()` keeps showing the previous day's list.
All times are computed and displayed in the selected location's timezone regardless of the device timezone.

## Shul davening times
**Schedule JSON** (`public/shuls/<id>.json`, `src/shul.ts` types): metadata (`sourceUrl`, `updatedAt`, `seasonTitle`,
`validFrom`, `validThrough`, `location` = the shul's lat/lon/tz/il, `notes`), `weeks` keyed by the hebcal parsha name of
the week's Shabbat (Sunday → Shabbat; `start`, `shabbatDate`, `weekday[]`, `erevShabbat[]`, `shabbat[]`, `marked`,
`markedDates`, `sheet` = values kept for reference only) and `specialDays` (e.g. `asara-btevet`, `2026-12-20`, whose
entries replace those roles that day and inherit the rest, e.g. Maariv). Entry: `{ role, label, he, time: "HH:MM" | "netz",
offsetMin?, days? (0 = Sun … 5 = Fri), flagged?, reason?, marked?, note? }`. Times are wall-clock in the shul's zone.

**Aish Kodesh sheet semantics** (confirmed against the shul's weekly `times.html`):
- Weekday "נץ" = the netz minyan's *start*: ceil(sunrise) − 32 min (Shabbat: −50, already printed as a time on the
  sheet). Offsets are read from `times.html` each run ("Weekdays: 32 mins. before neitz; Shabbat: 50 …").
- "7:00\6:50" = 6:50 Monday & Thursday (Torah reading), 7:00 the other weekdays incl. Friday.
- "**" = Rosh Chodesh / Chanukah week: Shacharit may differ on those days. Only the starred times are marked, only on
  hebcal's Rosh Chodesh / Chanukah dates (`markedDates`); the board shows "**" + a note, never a guessed time.
- "קבלת שבת" column = Mincha Erev Shabbat (shown as "Kabbalat Shabbat"); Friday also keeps weekday Shacharit and
  Mincha Gedola 13:20. The sheet's own shkiah / sof zman columns differ from the board's MyZmanim rules → not shown.

**Parser / validation** (`buildSchedule`): bidi-stripped `pdftotext -layout` → 16 columns located by character centres of
the full rows (a special-day row maps to the nearest centres) → header words present, every cell HH:MM, parsha rows
match hebcal's consecutive parshiyot (Israel schedule, title's Hebrew year), special rows known (`SPECIAL_DAYS`),
each day's minyanim in order. A season-trend check per column (fixed / tracks netz / tracks shkiah, whichever fits best)
flags values > 20 min off trend: **flagged** values stay in the JSON (`flagged: true`) but are shown as "check", never
as a time or as next (Winter 5787: Ki Tisa Shabbat Mincha 14:45). More than 4 flags = the layout moved → fail.
Any error → exit 1, nothing written. `mergeSchedules` keeps still-current weeks of the old sheet when next season's
sheet is posted early; `sameSchedule` ignores `updatedAt`, so an unchanged sheet never commits.

**Card** (left column, under UP NEXT): Sun–Thu = the next 4 minyanim across today → the next 2 days ("Tomorrow" tags),
first highlighted with `in 1h 12m` / `in 12m`; Friday (all day) and Shabbat until its last minyan = Kabbalat Shabbat +
every Shabbat minyan in a two-column grid with the countdown in the header; outside the sheet = calm "Schedule out of
date" / "not started yet". Same 12h/24h setting; a shul in another zone than the board says "· local time".
Tap = expanded card: all of today + this Shabbat (on Shabbat: tomorrow), notes for flagged / "**", footer
"Updated <date> · season · Source"; closes after 18 s, on ✕, Escape or a tap outside (not inside).
**2 Shuls** (Settings → Shul display): two compact cards (next 2 each), each opens its own expanded card; with one
shul in `index.json` the second slot shows "Second shul slot ready". Test fixture: `tests/fixtures/shuls-two/`.
**Adding a shul**: add its JSON (same schema) to `public/shuls/` and an entry to `index.json`; only the first two
entries are shown.

**Weekly update** (`.github/workflows/update-shul-times.yml`): Sundays 04:23 UTC + manual dispatch; installs
poppler-utils, runs the update script; only if the JSON changed: `npm test && npm run build`, commit `public/shuls/`
to `main` as github-actions[bot], then dispatch `deploy.yml` via REST (a push made with `GITHUB_TOKEN` starts no other
workflow; needs `actions: write`). A failed parse fails the run (GitHub emails the owner) and the last good JSON stays
live. GitHub disables scheduled workflows in public repos after 60 days without repo activity — re-enable it under
Actions if the sheet has not changed for a while. Date-specific tests use the frozen fixture
`tests/fixtures/aishkodesh-condensed.txt` (winter 5787), so they keep passing after the live JSON moves on.

## Music mode
**Open:** the labelled **Spotify** button (`#spotify-btn`, ≥ 44 px) in the header opens full Spotify (`https://open.spotify.com`) directly inside the tap handler via `window.open(url, 'aishkodesh-spotify', features)`, where `features` sets `popup=yes` plus `left`, `top`, `width`, `height` covering the right two-thirds of `screen.availLeft/availTop/availWidth/availHeight` (falling back to 0 when `availLeft`/`availTop` are missing; Windows display scaling is already applied in CSS/DIP screen coordinates). Never pass `noopener` or `noreferrer` (either drops the window reference). Because Spotify runs in the same browser profile (`--user-data-dir`), signing in once persists across restarts. A second tap on **Spotify** while the popup is open brings it forward (`popup.focus()`) without navigating away.
**Layout** (`<html data-view="music">`, CSS only — the board's own nodes are reused; zero `<iframe>` anywhere): `.main` becomes `1fr / 2fr`. Left third, top to bottom: live clock (still the largest time, ≥ 1.4× UP NEXT and minyan: `min(6rem, 7.4vw, 14vh)`), the UP NEXT card (badge, Hebrew name only if it fits, name, warm time, `IN 1h 22m` countdown; arc, progress bar and MGA 72 line are hidden), `#minyan` (next Aish Kodesh minyan, slot 0 only), and a large **✕ Close Spotify** button (`#spotify-close`, ≥ 48 px tall). Right two-thirds (`#spotify-space`) sits behind the Spotify popup window and shows a calm "Spotify is open" + **Show Spotify** focus button if the board window is tapped to front.
**Next minyan** (`getNextMinyan`): chronologically next non-flagged minyan across today + 2 days from the same `shulDay()` resolution as the cards, so Friday shows its own Shacharit / Mincha Gedola before Kabbalat Shabbat (the main card's Friday grid shows Shabbat times all day — deliberate difference). Tags: '' today, "Tomorrow", "Shabbat". Note line: context ("Vayigash week", "Erev Shabbat …", "Shabbat …", "Asara B'Tevet · Fast", "· local time"), the short "**" note, and a skipped flagged value ("Mincha: sheet says 14:45 — check with the shul."). Out of season → "Schedule out of date" / "not started yet". Its countdown uses `formatCountdown()` (seconds under an hour) on the 1 s tick, like UP NEXT. Tap = expanded shul card.
**Close & recovery:** tapping **✕ Close Spotify** calls `popup.close()`, stops the poll timer, and restores the full board. While the slim view is showing, one stored 2 s timer (`SPOTIFY_POLL_MS`) checks `popup.closed` and returns to the full board if Spotify was closed another way (e.g. its own ✕ or Alt+F4); the timer is stopped whenever leaving the slim view.
**Offline, blocked, reload:** if `navigator.onLine` is false, nothing is opened — the board stays full and shows a self-dismissing note (`"Spotify needs internet"`). If `window.open` returns `null` (blocked), the board stays full and shows a short self-dismissing note. Reloads always return to the full board (the Spotify view is never persisted, and `window.open` is never called on boot; a surviving Spotify window stays open and is reused by target name on the next tap). On boot, `clearLegacyMusicStorage()` deletes the retired `aishkodesh-board:music:v1` key if present. The 03:00 daily reload is skipped while the Spotify view is showing.

## Tablet launch flags
Use **`--app=<url> --start-fullscreen`** with a dedicated **`--user-data-dir`** (do **not** use `--kiosk` or `--start-maximized`). The Spotify popup **is positioned cleanly over the right two-thirds** beside the visible slim left column — no fullscreen fallback is needed.

**Recommended command lines (Windows):**
```bat
REM Microsoft Edge (pre-installed on Windows)
"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --app=https://aviwein80.github.io/Zmanim-AishKodesh/ --start-fullscreen --user-data-dir="%LOCALAPPDATA%\ZmanimBoard\EdgeProfile" --no-first-run --no-default-browser-check

REM Google Chrome
"C:\Program Files\Google\Chrome\Application\chrome.exe" --app=https://aviwein80.github.io/Zmanim-AishKodesh/ --start-fullscreen --user-data-dir="%LOCALAPPDATA%\ZmanimBoard\ChromeProfile" --no-first-run --no-default-browser-check
```

**Why these flags work (empirical Windows evidence):**
Tested on GitHub Actions `windows-latest` (Windows Server 2025 / Windows 11 core `10.0.26100`, display `1024×768`, work area `0,0 1024×720`) with Microsoft Edge `158.0.4370.61` and Google Chrome `158.0.8127.108`, measuring Win32 `GetWindowRect`, screenshots, cross-origin `window.open(..., 'aishkodesh-spotify', 'popup=yes,left=341,top=0,width=683,height=720')`, nested OAuth popups, `popup.close()`, and profile persistence across restart:

| Browser & flags | Board `GetWindowRect` | Popup `GetWindowRect` | Sign-in persists | Verdict |
|---|---|---|---|---|
| **Edge `--app=<url> --start-fullscreen`** | `0,0,1024,768` (`1024×768`, no chrome/taskbar) | **`341,0,1024,720` (`683×720`)** — flush right of slim 1/3; slim titlebar, no URL bar | **Yes** (same `--user-data-dir`) | **Recommended** |
| **Chrome `--app=<url> --start-fullscreen`** | `0,0,1024,768` (`1024×768`, no chrome/taskbar) | **`341,0,1024,720` (`683×720`)** — flush right of slim 1/3; slim titlebar, no URL bar | **Yes** (same `--user-data-dir`) | **Recommended** |
| Edge `--kiosk <url> --edge-kiosk-type=fullscreen` | `0,0,1024,768` (forced **InPrivate**) | `0,0,1024,768` — opens as a fullscreen tab inside the kiosk window, covering the entire board | **No** (InPrivate wipes sign-in on restart) | **Reject** |
| Chrome `--kiosk <url>` | `0,0,1024,768` | `325,0,1024,720` (`699×720`) — shifts 16 px onto the slim column and adds a URL bar (`646 px` inner height vs `681 px` in `--app`) | Yes | Inferior to `--app --start-fullscreen` |
| Edge & Chrome `--app=<url> --start-maximized` | `-8,-8,1032,728` (maximized) | **`-8,-8,1032,728` (`1040×736`)** — `--start-maximized` forces every `window.open` popup maximized, covering the slim column and `✕ Close Spotify` | Yes | **Reject** |

**Additional verified details for `--app=<url> --start-fullscreen`:**
- Popups from the board's own origin are allowed on direct user tap (`window.open` returns a live handle).
- Nested OAuth sign-in popups opened from inside the Spotify popup (`window.open` on a click) also open normally (`420×480`, not blocked).
- Tapping **✕ Close Spotify** on the slim left column closes the popup (`popup.closed` → `true`) and immediately returns the board window to foreground fullscreen (`0,0,1024,768`, taskbar hidden again). While the non-fullscreen popup window is active, Windows temporarily displays the taskbar along the bottom; the board itself stays fullscreen behind it.

## Runtime behaviour worth knowing
- `?at=<ISO with offset>` simulates another moment (clock keeps running), e.g. `?at=2026-12-18T15:50:00%2B02:00`.
  Used by tests and the browser verifier; never needed in production.
- Service worker is cache-first for the app shell; a new deploy is picked up on the next navigation.
  `main.ts` reloads once a day at 03:00 Jerusalem time (only when SW-controlled, uptime > 6 h) as a
  memory-hygiene safety net, which also applies pending updates. It runs from `tick()`, outside
  `refresh()`, so a render bug cannot block it. If the first SW install failed, registration is
  retried on `online` and hourly. SW cache lookups use `ignoreVary` (Vary: Origin hosts).
- The settings sheet closes itself after 60 s idle; the tap-to-enlarge card after 7 s.
- An inline watchdog in `index.html` shows a "browser too old" notice if the module never starts.
- Kiosk/bookmark URL must end with a slash (`…/Zmanim-AishKodesh/`); without it the page is outside the SW scope.
- Settings live in `localStorage` key `aishkodesh-board:settings:v1`; location in `aishkodesh-board:location:v1`;
  weather cache in `aishkodesh-board:weather:v1` (with lat/lon; ignored for any other place).
  The retired `aishkodesh-board:music:v1` key from the old embed mode is deleted on boot and never written.
  SW caches are `aishkodesh-board-<hash>`.
- The shul card renders inside `refresh()` (minute / zman boundaries) in its own try/catch; the shul overlay re-renders
  there too. The daily reload is skipped while either overlay or the Spotify side-window view is showing.
- The auto theme sets `data-theme` (light/dark) plus `data-sky` (5 phases) on `<html>`; manual Light/Dark
  remove `data-sky`. Phases flip only at zman times, which are already refresh boundaries.
- Playwright for `verify:browser` is not a dependency (use a global install / `npx playwright install chromium`).

## Verification (run before every commit)
```bash
npm ci
npm run build            # tsc --noEmit + vite build — must be zero errors
npm test                 # Vitest: zmanim (GRA+MGA, rollover, from-Tzeit edge), night zmanim + midnight rollover,
                         # worldwide presets (Israel vs diaspora, NY/London timezones, London June), location +
                         # weather-cache scoping, lookup parsers, sky phases, settings, header calendar, arc math,
                         # shul sheet parser (19 parshiyot, Asara B'Tevet, ** weeks, Ki Tisa flag, broken-sheet
                         # failures), parsha-week matching, netz resolution, weekday/Friday/Shabbat/fast-day cards,
                         # out of date, 1 vs 2 shuls, expanded card, Spotify side-window geometry + features +
                         # legacy storage cleanup, Music-mode next minyan
npm run preview &        # http://localhost:4173/Zmanim-AishKodesh/
npm run verify:browser   # Playwright (global install): 800x480 + 1024x600 + 1280x800 overflow in auto-12h / light-12h /
                         # dark-24h, live clock ≥ 1.4× the UP NEXT time, human countdown format,
                         # overlay open + 7 s auto-dismiss, network drop + in-place reload,
                         # offline restart (SW fetches blocked too), Erev Shabbat 16 rows, Tzeit → Rabbeinu Tam →
                         # Chatzot HaLayla (live), 5 sky phases, New York + offline reload, search, geolocation,
                         # left column clock → UP NEXT → shul card, shul card weekday / Friday+Shabbat grid /
                         # Asara B'Tevet / Ki Tisa "check" / out of date, expanded shul card (fits, 18 s dismiss,
                         # ✕ / tap outside), 2 Shuls (placeholder + fixture shul), shul card offline from the SW
                         # cache, zero CSS animations, zero console errors (weather/geocoding APIs are mocked);
                         # Spotify side-window mode (window.open stubbed with an init script): labelled ≥ 44 px
                         # Spotify header button, no Music link box in Settings, legacy key deleted on boot,
                         # popup opens only on tap with open.spotify.com + 'aishkodesh-spotify' + 1/3-2/3 geometry
                         # (no noopener/noreferrer), second tap focuses existing popup, slim column zero overflow
                         # at 9 moments × 3 variants with large ✕ Close Spotify button, clock ≥ 1.4× UP NEXT +
                         # minyan, minyan card content, 1 s countdowns, ✕ Close Spotify calls close() and restores
                         # board, external close restores board within ~2 s, blocked popup note, offline note
                         # ("Spotify needs internet", opens nothing), reload returns to full board, zero iframes,
                         # both overlays. VERIFY_ONLY=music runs just the Spotify pass.
npm run update:shul -- --check   # live sheet: download + parse + validate, writes nothing (needs poppler-utils)
```

## Deploy
`.github/workflows/deploy.yml` builds, tests and deploys `dist/` to GitHub Pages on push to `main` (and on
workflow_dispatch, which the weekly shul update uses).
One-time repo settings, in this order: **Settings → General → Default branch: `main`** (the
`github-pages` environment only allows the default branch to deploy), then
**Settings → Pages → Source: GitHub Actions**. Set the manifest `id` (`/Zmanim-AishKodesh/`) before the first
install on the tablet — changing it later orphans the installed app.
