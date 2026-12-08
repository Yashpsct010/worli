const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns a Date shifted so its UTC fields represent IST (UTC+5:30).
 * Use getUTCFullYear(), getUTCMonth(), getUTCDate(), getUTCHours(), getUTCMinutes(), getUTCDay()
 * on the returned Date to read IST wall-clock components regardless of host timezone.
 */
export function toISTWallClock(date: Date = new Date()): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

/**
 * Formats a Date as YYYY-MM-DD in IST (Asia/Kolkata).
 */
export function getISTDateString(date: Date = new Date()): string {
  const ist = toISTWallClock(date);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds N calendar days to a YYYY-MM-DD date string.
 */
export function addDaysIST(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Parses "HH:MM" into minutes since midnight (0..1439).
 */
export function parseHHMMToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) {
    throw new Error(`Invalid HH:MM time format: ${hhmm}`);
  }
  return h * 60 + m;
}

/**
 * Returns minutes since midnight in IST for a given Date.
 */
export function getISTMinutesOfDay(date: Date = new Date()): number {
  const ist = toISTWallClock(date);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/**
 * Returns true if current IST time is at or after the nightly order cutoff (default 20:00).
 */
export function isAfterCutoffIST(cutoffHHMM: string = '20:00', now: Date = new Date()): boolean {
  return getISTMinutesOfDay(now) >= parseHHMMToMinutes(cutoffHHMM);
}

/**
 * Returns true if current IST time is at or after the morning rider lockout (default 07:00).
 */
export function isAfterLockoutIST(lockoutHHMM: string = '07:00', now: Date = new Date()): boolean {
  return getISTMinutesOfDay(now) >= parseHHMMToMinutes(lockoutHHMM);
}

/**
 * Returns the earliest delivery date (YYYY-MM-DD in IST) that can still be modified:
 * - Before cutoff: tomorrow (D + 1)
 * - At/after cutoff: day after tomorrow (D + 2)
 */
export function getEarliestEditableDateIST(cutoffHHMM: string = '20:00', now: Date = new Date()): string {
  const today = getISTDateString(now);
  return isAfterCutoffIST(cutoffHHMM, now) ? addDaysIST(today, 2) : addDaysIST(today, 1);
}

/**
 * Checks whether a target YYYY-MM-DD delivery date is locked for edits at `now`.
 */
export function isDeliveryDateLocked(
  targetDateStr: string,
  cutoffHHMM: string = '20:00',
  now: Date = new Date()
): boolean {
  const earliest = getEarliestEditableDateIST(cutoffHHMM, now);
  return targetDateStr < earliest;
}

/**
 * Day of week (0 = Sun .. 6 = Sat) for a YYYY-MM-DD date string.
 */
export function getDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Difference in whole calendar days between two YYYY-MM-DD strings (b - a).
 */
export function diffDaysIST(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const msA = Date.UTC(ay, am - 1, ad);
  const msB = Date.UTC(by, bm - 1, bd);
  return Math.round((msB - msA) / 86400000);
}

export interface SubscriptionScheduleInput {
  frequency: string;
  weekdays: string | number[];
  startDate: string;
  pausedFrom?: string | null;
  pausedTo?: string | null;
  status: string;
}

/**
 * Determines whether a subscription is scheduled to deliver on `dateStr` (ignoring overrides).
 */
export function doesSubscriptionDeliverOnDate(
  sub: SubscriptionScheduleInput,
  dateStr: string
): boolean {
  if (sub.status !== 'ACTIVE') return false;
  if (dateStr < sub.startDate) return false;
  if (sub.pausedFrom && sub.pausedTo && dateStr >= sub.pausedFrom && dateStr <= sub.pausedTo) {
    return false;
  }

  if (sub.frequency === 'DAILY') {
    return true;
  }
  if (sub.frequency === 'ALTERNATE_DAYS') {
    const diff = diffDaysIST(sub.startDate, dateStr);
    return diff >= 0 && diff % 2 === 0;
  }
  if (sub.frequency === 'WEEKDAYS') {
    const days: number[] = Array.isArray(sub.weekdays)
      ? sub.weekdays
      : JSON.parse(sub.weekdays || '[]');
    return days.includes(getDayOfWeek(dateStr));
  }
  return false;
}
