import { TZDate } from "@date-fns/tz";

/** Local business date, 'YYYY-MM-DD'. */
export type LocalDate = string;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isLocalDate(s: unknown): s is LocalDate {
  return typeof s === "string" && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
}

function parts(date: LocalDate) {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
}

/** Converts a wall-clock time on a local date in `tz` to an absolute instant. DST-safe. */
export function localToInstant(date: LocalDate, time: string, tz: string): Date {
  const { y, m, d } = parts(date);
  const [hh, mm, ss = 0] = time.split(":").map(Number);
  return new Date(new TZDate(y, m - 1, d, hh, mm, ss, tz).getTime());
}

/** 0 = Sunday ... 6 = Saturday, for a local date. */
export function weekdayOf(date: LocalDate): number {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: LocalDate, n: number): LocalDate {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The local date of an instant in `tz`. */
export function localDateOf(instant: Date, tz: string): LocalDate {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** 'HH:MM' wall-clock time of an instant in `tz`. */
export function localTimeOf(instant: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
}

export function formatHebrewDate(instant: Date, tz: string): string {
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "numeric",
  }).format(instant);
}

export function formatHebrewDateTime(instant: Date, tz: string): string {
  return `${formatHebrewDate(instant, tz)} בשעה ${localTimeOf(instant, tz)}`;
}
