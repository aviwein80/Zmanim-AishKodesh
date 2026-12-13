import { describe, expect, it } from 'vitest';
import { getHeaderInfo } from '../src/calendar';

const ymd = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
};
const holiday = (iso: string) => getHeaderInfo(ymd(iso), false).holiday;

describe('header holiday line', () => {
  it('keeps the Chanukah count on Rosh Chodesh Tevet', () => {
    expect(holiday('2026-12-10')).toBe('Chanukah: 7 Candles · Rosh Chodesh Tevet');
    expect(holiday('2026-12-11')).toBe('Chanukah: 8 Candles · Rosh Chodesh Tevet');
  });

  it('leads with Erev Pesach, not Ta’anit Bechorot', () => {
    expect(holiday('2027-04-21')).toBe('Erev Pesach · Ta’anit Bechorot');
  });

  it('hides optional customs (BeHaB, Yom Kippur Katan) and minor modern days', () => {
    expect(holiday('2026-10-19')).toBe(''); // Ta'anit BeHaB
    expect(holiday('2027-01-07')).toBe(''); // Yom Kippur Katan
    expect(holiday('2027-02-07')).toBe('Rosh Chodesh Adar I'); // + Family Day
  });

  it('shows ordinary single holidays unchanged', () => {
    expect(holiday('2026-12-08')).toBe('Chanukah: 5 Candles');
    expect(holiday('2026-12-13')).toBe('');
    expect(holiday('2027-03-22')).toBe('Erev Purim · Ta’anit Esther');
  });
});

describe('header parsha line', () => {
  it('does not repeat "Shabbat" for Shabbat Chol HaMoed', () => {
    const info = getHeaderInfo(ymd('2027-04-24'), false);
    expect(info.parshaEn).not.toMatch(/Shabbat.*Shabbat/);
    expect(info.parshaEn).toContain('Shabbat');
  });

  it('switches the Hebrew date at Shkiah with the ליל prefix', () => {
    const day = getHeaderInfo(ymd('2026-12-13'), false);
    const night = getHeaderInfo(ymd('2026-12-13'), true);
    expect(day.hebrewEn).toBe('3 Tevet 5787');
    expect(night.hebrewEn).toBe('4 Tevet 5787');
    expect(night.hebrewHe.startsWith('ליל ')).toBe(true);
  });
});
