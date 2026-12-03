/** Client-safe display helpers (no Node APIs). */

const DAY_LETTERS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

export function hhmm(iso: string | Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    new Date(iso),
  );
}

/** For 'YYYY-MM-DD' local dates. */
export function dayParts(date: string, today: string) {
  const [y, m, d] = date.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const label =
    date === today ? "היום" : date === addDaysStr(today, 1) ? "מחר" : `יום ${DAY_LETTERS[wd]}`;
  return { label, day: d, month: m, weekday: wd };
}

export function addDaysStr(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function longDate(iso: string | Date, tz: string): string {
  return new Intl.DateTimeFormat("he-IL", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(
    new Date(iso),
  );
}

export function localDate(iso: string | Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  );
}

export function period(time: string): string {
  if (time < "12:00") return "בוקר";
  if (time < "17:00") return "צהריים";
  return "ערב";
}
