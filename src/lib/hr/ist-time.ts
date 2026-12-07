export const IST_OFFSET_MS = 330 * 60 * 1000;

export interface IstTimeParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hours: number; // 0-23
  minutes: number; // 0-59
  seconds: number; // 0-59
  dateKey: string; // YYYY-MM-DD
}

export interface IstDayBounds {
  dateKey: string;
  dbDate: Date; // YYYY-MM-DDT00:00:00.000Z for @db.Date columns
  istStartUtc: Date; // 00:00:00.000 IST in UTC
  istEndUtc: Date; // 23:59:59.999 IST in UTC
}

/**
 * Builds a UTC Date representing a wall-clock time in IST (UTC+05:30),
 * completely independent of the Node process timezone (e.g. UTC on Vercel).
 */
export function makeIstDate(
  year: number,
  month1Based: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0
): Date {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month1Based) ||
    !Number.isInteger(day) ||
    month1Based < 1 ||
    month1Based > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return new Date(NaN);
  }

  const utcMs = Date.UTC(year, month1Based - 1, day, hour, minute, second);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month1Based - 1 ||
    check.getUTCDate() !== day
  ) {
    return new Date(NaN);
  }

  return new Date(utcMs - IST_OFFSET_MS);
}

/**
 * Extracts IST (Asia/Kolkata) wall-clock calendar and time parts from any Date.
 */
export function getIstTimeParts(date: Date = new Date()): IstTimeParts {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const seconds = shifted.getUTCSeconds();

  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, hours, minutes, seconds, dateKey };
}

/**
 * Returns the canonical IST calendar date string ("YYYY-MM-DD") for a Date.
 */
export function getIstDateKey(date: Date = new Date()): string {
  return getIstTimeParts(date).dateKey;
}

/**
 * Computes canonical `@db.Date` key and UTC boundaries for an IST calendar day.
 */
export function getIstDayBounds(dateInput: Date | string): IstDayBounds {
  let year: number;
  let month: number;
  let day: number;

  if (typeof dateInput === "string") {
    const trimmed = dateInput.trim();
    const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (ymdMatch) {
      year = Number(ymdMatch[1]);
      month = Number(ymdMatch[2]);
      day = Number(ymdMatch[3]);
    } else {
      const parsed = new Date(trimmed);
      if (isNaN(parsed.getTime())) {
        const fallback = getIstTimeParts(new Date());
        year = fallback.year;
        month = fallback.month;
        day = fallback.day;
      } else {
        const parts = getIstTimeParts(parsed);
        year = parts.year;
        month = parts.month;
        day = parts.day;
      }
    }
  } else {
    const parts = getIstTimeParts(dateInput);
    year = parts.year;
    month = parts.month;
    day = parts.day;
  }

  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const dbDate = new Date(Date.UTC(year, month - 1, day));
  const istStartUtc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
  const istEndUtc = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - IST_OFFSET_MS);

  return { dateKey, dbDate, istStartUtc, istEndUtc };
}

export function formatIstTime(date: Date | string): string {
  return new Date(date).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}
