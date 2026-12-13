// Types for the plain-JS sheet parser (used by the weekly Node script and by the Vitest suites).
// Schedules are JSON-shaped; tests read them loosely.

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Schedule = any;

export interface SheetFlag {
  week: string;
  key: string;
  value: string;
  reason: string;
}

export interface BuildOptions {
  title?: string;
  sourceModified?: string | null;
  now?: Date;
  netzOffsets?: { weekday: number; shabbat: number };
  updatedAt?: string;
}

export interface BuildResult {
  schedule: Schedule | null;
  errors: string[];
  warnings: string[];
  flags: SheetFlag[];
  summary: Record<string, unknown>;
}

export const SCHEMA_VERSION: number;
export const SHUL: Readonly<{
  id: string;
  name: string;
  hebrewName: string;
  city: string;
  sourceUrl: string;
  weeklyUrl: string;
  location: { lat: number; lon: number; tzid: string; il: boolean };
}>;
export const DEFAULT_NETZ_OFFSETS: Readonly<{ weekday: number; shabbat: number }>;
export const TREND_TOLERANCE_MIN: number;
export const MAX_FLAGS: number;

export function cleanLine(line: string): string;
export function normalizeHebrew(s: string): string;
export function normalizeTime(raw: string): string | null;
export function toMinutes(hhmm: string): number;
export function parseLayout(text: string): { rows: { name: string; full: boolean; cells: (string | null)[] }[]; errors: string[] };
export function parseShacharitCell(
  cell: string,
  netzOffset: number,
  opts?: { split?: boolean },
): { entries: Schedule[]; marked: boolean; errors: string[] };
export function seasonFromTitle(title: string): { year: number | null; season: string | null };
export function buildSchedule(text: string, opts?: BuildOptions): BuildResult;
export function parseNetzNote(html: string): { weekday: number; shabbat: number } | null;
export function sameSchedule(a: Schedule, b: Schedule): boolean;
export function mergeSchedules(prev: Schedule, next: Schedule, todayIso: string): Schedule;
export function formatSchedule(schedule: Schedule): string;
