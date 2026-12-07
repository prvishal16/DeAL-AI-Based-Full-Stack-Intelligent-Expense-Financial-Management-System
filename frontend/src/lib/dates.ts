import { DATE_LOCALE, TIME_ZONE } from './constants';
import type { DateFormat, ISODate, MonthKey, Period, WeekStart } from '../types';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
let activeDateFormat: DateFormat = 'locale';
let activeWeekStart: WeekStart = 'monday';
let activeTimeZone = TIME_ZONE;

export function setDateFormatMode(format: DateFormat): void {
  activeDateFormat = format;
}

export function setWeekStartMode(start: WeekStart): void {
  activeWeekStart = start;
}

export function weekStartMode(): WeekStart {
  return activeWeekStart;
}

export function setTimeZoneMode(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    activeTimeZone = timeZone;
  } catch {
    activeTimeZone = TIME_ZONE;
  }
}

export function timeZoneMode(): string {
  return activeTimeZone;
}

export function isValidISODate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [, y, m, d] = value.match(ISO_DATE)!;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return (
    date.getFullYear() === Number(y) &&
    date.getMonth() === Number(m) - 1 &&
    date.getDate() === Number(d)
  );
}

export function todayISO(date = new Date()): ISODate {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: activeTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return localISO(date);
  }
}

export function localISO(date: Date): ISODate {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function nowTimestamp(): string {
  return new Date().toISOString();
}

export function currentTime(): string {
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    timeZone: activeTimeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
}

export function parseISO(date: ISODate): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function formatDate(date: ISODate | undefined): string {
  if (!date || !isValidISODate(date)) return '—';
  const parsed = parseISO(date);
  if (activeDateFormat === 'iso') return date;
  if (activeDateFormat === 'dmy' || activeDateFormat === 'mdy') {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    return activeDateFormat === 'dmy' ? `${day}/${month}/${parsed.getFullYear()}` : `${month}/${day}/${parsed.getFullYear()}`;
  }
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

export function formatDateLong(date: ISODate): string {
  if (!isValidISODate(date)) return '—';
  const parsed = parseISO(date);
  const weekday = new Intl.DateTimeFormat(DATE_LOCALE, { weekday: 'short' }).format(parsed);
  if (activeDateFormat === 'iso') return `${weekday}, ${date}`;
  if (activeDateFormat === 'dmy' || activeDateFormat === 'mdy') {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    return `${weekday}, ${activeDateFormat === 'dmy' ? `${day}/${month}` : `${month}/${day}`}/${parsed.getFullYear()}`;
  }
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    weekday: 'short',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(parsed);
}

export function formatDateTime(isoTimestamp: string): string {
  try {
    const parsed = new Date(isoTimestamp);
    const time = new Intl.DateTimeFormat(DATE_LOCALE, {
      timeZone: activeTimeZone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
    const dateInZone = new Intl.DateTimeFormat('en-CA', {
      timeZone: activeTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
    return `${formatDate(dateInZone)}, ${time}`;
  } catch {
    return '—';
  }
}

export function monthOf(date: ISODate): MonthKey {
  return date.slice(0, 7);
}

export function isValidMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function monthLabel(month: MonthKey, short = false): string {
  if (!isValidMonthKey(month)) return month;
  const [y, m] = month.split('-').map(Number);
  const date = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    month: short ? 'short' : 'long',
    year: 'numeric',
  }).format(date);
}

export function monthShortLabel(month: MonthKey): string {
  if (!isValidMonthKey(month)) return month;
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(DATE_LOCALE, { month: 'short' }).format(new Date(y, m - 1, 1));
}

export function startOfMonth(month: MonthKey): ISODate {
  return `${month}-01`;
}

export function daysInMonth(month: MonthKey): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function endOfMonth(month: MonthKey): ISODate {
  return `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
}

export function monthRange(month: MonthKey): Period {
  return { start: startOfMonth(month), end: endOfMonth(month) };
}

export function currentMonth(): MonthKey {
  return monthOf(todayISO());
}

export function addMonthsToKey(month: MonthKey, delta: number): MonthKey {
  const [y, m] = month.split('-').map(Number);
  const date = new Date(y, m - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  const d = parseISO(date);
  d.setDate(d.getDate() + days);
  return localISO(d);
}

export function addMonthsClamped(date: ISODate, months: number): ISODate {
  const [y, m, day] = date.split('-').map(Number);
  const targetYear = y + Math.floor((m - 1 + months) / 12);
  const targetMonth = ((m - 1 + months) % 12) + 1;
  const maxDay = new Date(targetYear, targetMonth, 0).getDate();
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((parseISO(a).getTime() - parseISO(b).getTime()) / 86_400_000);
}

export function isBefore(a: ISODate, b: ISODate): boolean {
  return a < b;
}

export function isAfter(a: ISODate, b: ISODate): boolean {
  return a > b;
}

export function within(period: Period, date: ISODate): boolean {
  return date >= period.start && date <= period.end;
}

export function lastNMonths(n: number, endMonth = currentMonth()): MonthKey[] {
  const result: MonthKey[] = [];
  for (let i = n - 1; i >= 0; i -= 1) result.push(addMonthsToKey(endMonth, -i));
  return result;
}

export function dayOfMonth(date: ISODate): number {
  return Number(date.slice(8, 10));
}

export function currentDayOfMonth(): number {
  return dayOfMonth(todayISO());
}

export function monthsBetween(startMonth: MonthKey, endMonth: MonthKey): number {
  const [sy, sm] = startMonth.split('-').map(Number);
  const [ey, em] = endMonth.split('-').map(Number);
  return (ey - sy) * 12 + (em - sm);
}

export function formatDuration(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days > 0) return `in ${days} days`;
  return `${Math.abs(days)} days ago`;
}

export function germanToISO(input: string, fallbackYear?: number): ISODate | null {
  const match = input.match(/(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{2,4})/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  if (fallbackYear && match[3].length < 4) year = fallbackYear;
  const padded = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidISODate(padded) ? padded : null;
}

export function yearOf(date: ISODate): number {
  return Number(date.slice(0, 4));
}

export function weekdayShort(date: ISODate): string {
  return new Intl.DateTimeFormat(DATE_LOCALE, { weekday: 'short' }).format(parseISO(date));
}

export function isoWeek(date: ISODate): number {
  const d = parseISO(date);
  const target = new Date(d.valueOf());
  const dayNr = (d.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNr + 3);
  const firstThursday = new Date(target.getFullYear(), 0, 4);
  const diff = target.getTime() - firstThursday.getTime();
  return 1 + Math.round(diff / (7 * 86_400_000));
}

export function rangeFromPreset(preset: 'month' | 'quarter' | 'year' | 'last30' | 'all', ref = todayISO()): Period {
  const today = ref;
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));
  if (preset === 'month') return monthRange(month);
  if (preset === 'last30') return { start: addDays(today, -29), end: today };
  if (preset === 'quarter') {
    const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
    const startMonth = `${year}-${String(q * 3 + 1).padStart(2, '0')}`;
    const endMonth = `${year}-${String(q * 3 + 3).padStart(2, '0')}`;
    return { start: startOfMonth(startMonth), end: endOfMonth(endMonth) };
  }
  if (preset === 'year') return { start: `${year}-01-01`, end: `${year}-12-31` };
  return { start: '1970-01-01', end: today };
}
