import { LATITUDE, LONGITUDE, TZID, WEATHER_REFRESH_MS, WEATHER_TIMEOUT_MS } from './config';

export interface WeatherData {
  /** °C */
  temp: number;
  /** WMO weather code */
  code: number;
  isDay: boolean;
  /** When it was fetched (ms) */
  at: number;
}

const KEY = 'zmanim-board:weather:v1';
const URL =
  'https://api.open-meteo.com/v1/forecast' +
  `?latitude=${LATITUDE}&longitude=${LONGITUDE}` +
  '&current=temperature_2m,weather_code,is_day' +
  `&timezone=${encodeURIComponent(TZID)}`;

export function loadCachedWeather(): WeatherData | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<WeatherData>;
    if (typeof o.temp !== 'number' || typeof o.code !== 'number' || typeof o.at !== 'number') return null;
    return { temp: o.temp, code: o.code, isDay: Boolean(o.isDay), at: o.at };
  } catch {
    return null;
  }
}

function saveWeather(w: WeatherData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(w));
  } catch {
    /* ignore */
  }
}

/** Parse an Open-Meteo `current` response. */
export function parseOpenMeteo(json: unknown, at: number): WeatherData | null {
  const cur = (json as { current?: Record<string, unknown> } | null)?.current;
  if (!cur) return null;
  const temp = Number(cur.temperature_2m);
  const code = Number(cur.weather_code);
  if (!Number.isFinite(temp) || !Number.isFinite(code)) return null;
  return { temp, code, isDay: Number(cur.is_day) === 1, at };
}

/**
 * Free Open-Meteo weather, refreshed every 30 min while online. One timer, one in-flight
 * request (aborted on timeout), one `online` listener — nothing accumulates.
 */
export class WeatherService {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: AbortController | null = null;
  private data: WeatherData | null;
  private readonly onUpdate: (w: WeatherData | null) => void;

  constructor(onUpdate: (w: WeatherData | null) => void) {
    this.onUpdate = onUpdate;
    this.data = loadCachedWeather();
  }

  get current(): WeatherData | null {
    return this.data;
  }

  start(): void {
    this.onUpdate(this.data);
    window.addEventListener('online', this.handleOnline);
    this.schedule(this.isDue() ? 0 : WEATHER_REFRESH_MS - (Date.now() - this.data!.at));
  }

  /** Due when missing, old, or stamped in the future (saved while the clock was fast). */
  private isDue(): boolean {
    if (!this.data) return true;
    const age = Date.now() - this.data.at;
    return age < 0 || age >= WEATHER_REFRESH_MS;
  }

  private readonly handleOnline = (): void => {
    if (this.isDue() && !this.inFlight) this.schedule(0);
  };

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), Math.max(0, delay));
  }

  private async refresh(): Promise<void> {
    this.timer = undefined;
    // Skipping while offline also keeps the console free of network errors.
    if (!navigator.onLine || this.inFlight) {
      this.schedule(WEATHER_REFRESH_MS);
      return;
    }
    const ctrl = new AbortController();
    this.inFlight = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), WEATHER_TIMEOUT_MS);
    try {
      const res = await fetch(URL, { signal: ctrl.signal, cache: 'no-store' });
      if (res.ok) {
        const w = parseOpenMeteo(await res.json(), Date.now());
        if (w) {
          this.data = w;
          saveWeather(w);
          this.onUpdate(w);
        }
      }
    } catch {
      /* offline / aborted / bad JSON: keep showing the cached value */
    } finally {
      clearTimeout(timeout);
      this.inFlight = null;
      this.schedule(WEATHER_REFRESH_MS);
    }
  }
}

export interface WeatherLook {
  icon: 'sun' | 'moon' | 'partly' | 'partly-night' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';
  label: string;
}

/** WMO code → sprite icon + short label. */
export function describeWeather(code: number, isDay: boolean): WeatherLook {
  if (code === 0) return { icon: isDay ? 'sun' : 'moon', label: 'Clear' };
  if (code === 1 || code === 2) return { icon: isDay ? 'partly' : 'partly-night', label: code === 1 ? 'Mostly clear' : 'Partly cloudy' };
  if (code === 3) return { icon: 'cloud', label: 'Cloudy' };
  if (code === 45 || code === 48) return { icon: 'fog', label: 'Fog' };
  if (code >= 51 && code <= 57) return { icon: 'rain', label: 'Drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { icon: 'rain', label: 'Rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: 'snow', label: 'Snow' };
  if (code >= 95) return { icon: 'storm', label: 'Thunderstorm' };
  return { icon: 'cloud', label: '' };
}
