import { HDate, Locale, ParshaEvent, getHolidaysOnDate, getSedra } from '@hebcal/core';
import { IN_ISRAEL } from './config';
import { ymdToHebcalDate, type YMD } from './time';

export interface HeaderInfo {
  /** e.g. "ג׳ טבת תשפ״ז" (prefixed "ליל" after sunset) */
  hebrewHe: string;
  /** e.g. "3 Tevet 5787" */
  hebrewEn: string;
  parshaEn: string;
  parshaHe: string;
  /** Today's holiday / Rosh Chodesh / Chanukah, '' if none */
  holiday: string;
}

/**
 * Header calendar info. The Hebrew date (and the parsha it implies) switches at Shkiah, as on
 * a printed luach; holidays follow hebcal's civil-day semantics (e.g. "Chanukah: 3 Candles"
 * is shown on the day those candles are lit that evening).
 */
export function getHeaderInfo(today: YMD, afterShkiah: boolean): HeaderInfo {
  const civilHd = new HDate(ymdToHebcalDate(today));
  const hd = afterShkiah ? civilHd.next() : civilHd;

  const hebrewHe = (afterShkiah ? 'ליל ' : '') + hd.renderGematriya(true);
  const hebrewEn = `${hd.getDate()} ${hd.getMonthName()} ${hd.getFullYear()}`;

  const sedra = getSedra(hd.getFullYear(), IN_ISRAEL).lookup(hd);
  let parshaEn: string;
  let parshaHe: string;
  if (sedra.chag) {
    parshaEn = `Shabbat: ${Locale.gettext(sedra.parsha[0], 'en')}`;
    parshaHe = Locale.gettext(sedra.parsha[0], 'he-x-NoNikud');
  } else {
    const ev = new ParshaEvent(sedra);
    parshaEn = ev.render('en');
    parshaHe = ev.render('he-x-NoNikud');
  }

  const holidays = getHolidaysOnDate(civilHd, IN_ISRAEL) ?? [];
  const holiday = holidays.length ? holidays[0].render('en') : '';

  return { hebrewHe, hebrewEn, parshaEn, parshaHe, holiday };
}
