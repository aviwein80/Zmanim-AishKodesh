import type { TimeFormat } from './time';
import { CANDLE_OPTIONS, type CandleMins } from './zmanim';

export type ThemeSetting = 'auto' | 'light' | 'dark';
export type ArcPlacement = 'corner' | 'background' | 'off';
/** Shul davening card(s): one full-width card, or two compact side-by-side cards. */
export type ShulMode = '1' | '2';

export interface Settings {
  theme: ThemeSetting;
  timeFormat: TimeFormat;
  /** Defaults to the location's own offset when a location is chosen; the user can override. */
  candleMins: CandleMins;
  arc: ArcPlacement;
  /** Tzeit Rabbeinu Tam (Shkiah + 72 min) row */
  rabbeinuTam: boolean;
  /** Chatzot HaLayla row */
  chatzotLayla: boolean;
  shulMode: ShulMode;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  theme: 'auto',
  timeFormat: '12h',
  candleMins: 40,
  arc: 'corner',
  rabbeinuTam: true,
  chatzotLayla: true,
  shulMode: '1',
};

const KEY = 'aishkodesh-board:settings:v1';

const THEMES: readonly ThemeSetting[] = ['auto', 'light', 'dark'];
const FORMATS: readonly TimeFormat[] = ['12h', '24h'];
const ARCS: readonly ArcPlacement[] = ['corner', 'background', 'off'];
const SHUL_MODES: readonly ShulMode[] = ['1', '2'];

function pick<T>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Booleans are stored as true/false; the settings buttons send "on"/"off". */
function flag(value: unknown, fallback: boolean): boolean {
  if (value === true || value === 'on') return true;
  if (value === false || value === 'off') return false;
  return fallback;
}

/** Parse + validate untrusted stored settings; unknown or invalid fields fall back to defaults. */
export function parseSettings(raw: unknown): Settings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    theme: pick(THEMES, o.theme, DEFAULT_SETTINGS.theme),
    timeFormat: pick(FORMATS, o.timeFormat, DEFAULT_SETTINGS.timeFormat),
    candleMins: pick(CANDLE_OPTIONS, Number(o.candleMins), DEFAULT_SETTINGS.candleMins),
    arc: pick(ARCS, o.arc, DEFAULT_SETTINGS.arc),
    rabbeinuTam: flag(o.rabbeinuTam, DEFAULT_SETTINGS.rabbeinuTam),
    chatzotLayla: flag(o.chatzotLayla, DEFAULT_SETTINGS.chatzotLayla),
    shulMode: pick(SHUL_MODES, o.shulMode === undefined ? undefined : String(o.shulMode), DEFAULT_SETTINGS.shulMode),
  };
}

/** Stored settings; on first run the candle offset is the location's own default (40 / 20 / 18). */
export function loadSettings(locationCandleMins?: number): Settings {
  let raw: unknown = null;
  try {
    const s = localStorage.getItem(KEY);
    raw = s ? JSON.parse(s) : null;
  } catch {
    /* corrupt or unavailable storage: defaults */
  }
  return parseSettings(raw ?? (locationCandleMins ? { candleMins: locationCandleMins } : null));
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full / disabled: settings stay in memory for this session */
  }
}

/** The value a settings button shows as pressed ("on"/"off" for the toggles). */
export function settingValue(s: Settings, key: keyof Settings): string {
  const v = s[key];
  return typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v);
}

/** Apply one UI change (data-setting / data-value from a button). Returns null if invalid. */
export function withSetting(s: Settings, key: string, value: string): Settings | null {
  if (!(key in DEFAULT_SETTINGS)) return null;
  const next = parseSettings({ ...s, [key]: value });
  const changed = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).some((k) => next[k] !== s[k]);
  return changed ? next : null;
}
