import type { TimeFormat } from './time';
import { CANDLE_OPTIONS, type CandleMins } from './zmanim';

export type ThemeSetting = 'auto' | 'light' | 'dark';
export type ArcPlacement = 'corner' | 'background' | 'off';

export interface Settings {
  theme: ThemeSetting;
  timeFormat: TimeFormat;
  candleMins: CandleMins;
  arc: ArcPlacement;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  theme: 'auto',
  timeFormat: '12h',
  candleMins: 40,
  arc: 'corner',
};

const KEY = 'zmanim-board:settings:v1';

const THEMES: readonly ThemeSetting[] = ['auto', 'light', 'dark'];
const FORMATS: readonly TimeFormat[] = ['12h', '24h'];
const ARCS: readonly ArcPlacement[] = ['corner', 'background', 'off'];

function pick<T>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Parse + validate untrusted stored settings; unknown or invalid fields fall back to defaults. */
export function parseSettings(raw: unknown): Settings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    theme: pick(THEMES, o.theme, DEFAULT_SETTINGS.theme),
    timeFormat: pick(FORMATS, o.timeFormat, DEFAULT_SETTINGS.timeFormat),
    candleMins: pick(CANDLE_OPTIONS, Number(o.candleMins), DEFAULT_SETTINGS.candleMins),
    arc: pick(ARCS, o.arc, DEFAULT_SETTINGS.arc),
  };
}

export function loadSettings(): Settings {
  try {
    const s = localStorage.getItem(KEY);
    return parseSettings(s ? JSON.parse(s) : null);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full / disabled: settings stay in memory for this session */
  }
}

/** Apply one UI change (data-setting / data-value from a button). Returns null if invalid. */
export function withSetting(s: Settings, key: string, value: string): Settings | null {
  const next = parseSettings({ ...s, [key]: value });
  const changed =
    next.theme !== s.theme ||
    next.timeFormat !== s.timeFormat ||
    next.candleMins !== s.candleMins ||
    next.arc !== s.arc;
  return changed ? next : null;
}
