import { BillingCycle } from '../types';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function getLocalISOTimestamp(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}`;
}

export function getLocalDateString(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  return `${yyyy}-${mm}-${dd}`;
}

export function getYearMonthString(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

export function shiftYearMonth(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return getYearMonthString(d);
}

export function formatYearMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${y}年${m}月`;
}

export function formatDateGroupLabel(dateStr: string): string {
  const today = getLocalDateString(new Date());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = getLocalDateString(yesterdayDate);

  if (dateStr === today) return '今天';
  if (dateStr === yesterday) return '昨天';

  const [, m, d] = dateStr.split('-').map(Number);
  const parsed = new Date(`${dateStr}T00:00:00`);
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const wd = weekdays[parsed.getDay()] ?? '';
  return `${m}/${d} (${wd})`;
}

export function formatTimeShort(isoTimestamp: string): string {
  if (!isoTimestamp || isoTimestamp.length < 16) return '';
  return isoTimestamp.slice(11, 16);
}

export function getDaysUntil(dateStr: string): number {
  const todayStr = getLocalDateString(new Date());
  const todayMs = new Date(`${todayStr}T00:00:00`).getTime();
  const targetMs = new Date(`${dateStr}T00:00:00`).getTime();
  if (Number.isNaN(targetMs)) return 0;
  return Math.round((targetMs - todayMs) / (1000 * 60 * 60 * 24));
}

export function advanceBillingDate(dateStr: string, cycle: BillingCycle): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return getLocalDateString(new Date());
  }
  const [year, month, day] = parts;
  const targetYear = cycle === 'yearly' ? year + 1 : year;
  const targetMonthIndex = cycle === 'monthly' ? month : month - 1; // 0-indexed next month or same month next year
  // Clamp day to the last day of target month (e.g., Jan 31 -> Feb 28)
  const lastDayOfTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  const nextDate = new Date(targetYear, targetMonthIndex, clampedDay);
  return getLocalDateString(nextDate);
}

export function addDaysToToday(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return getLocalDateString(d);
}

export function getLast7DaysStrings(): string[] {
  const list: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    list.push(getLocalDateString(d));
  }
  return list;
}

export function isValidDateString(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const parsed = new Date(y, m - 1, d);
  return (
    parsed.getFullYear() === y &&
    parsed.getMonth() === m - 1 &&
    parsed.getDate() === d
  );
}
