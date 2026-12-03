import { afterAll, beforeEach } from "vitest";
import { sql } from "@/lib/db";

export { sql };

/** Fixed clock: Sunday 2026-12-06 08:00 Asia/Jerusalem (UTC+2). */
export const NOW = new Date("2026-12-06T06:00:00Z");
export const SUNDAY = "2026-12-06";
export const MONDAY = "2026-12-07";
export const SATURDAY = "2026-12-12";

/** Jerusalem wall-clock on a date in winter (UTC+2) -> Date. */
export const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+02:00`);

export interface Fixture {
  barberId: number;
  haircut: number; // 30 min
  beard: number; // 15 min
}

export async function resetDb(opts: { barbers?: number } = {}): Promise<Fixture & { barberIds: number[] }> {
  await sql`TRUNCATE notifications, waitlist_entries, appointments, customers, time_off,
            working_hours, staff_services, services, staff RESTART IDENTITY CASCADE`;
  await sql`UPDATE settings SET slot_step_min = 15, booking_horizon_days = 21,
            min_notice_min = 30, cancel_cutoff_min = 60, time_zone = 'Asia/Jerusalem'`;
  const [haircut] = await sql<{ id: number }[]>`
    INSERT INTO services (name, duration_min) VALUES ('תספורת', 30) RETURNING id`;
  const [beard] = await sql<{ id: number }[]>`
    INSERT INTO services (name, duration_min) VALUES ('זקן', 15) RETURNING id`;
  const barberIds: number[] = [];
  for (let i = 0; i < (opts.barbers ?? 1); i++) {
    const [b] = await sql<{ id: number }[]>`
      INSERT INTO staff (name, sort_order) VALUES (${"ספר " + (i + 1)}, ${i}) RETURNING id`;
    barberIds.push(b.id);
    await sql`INSERT INTO staff_services VALUES (${b.id}, ${haircut.id}), (${b.id}, ${beard.id})`;
    for (const wd of [0, 1, 2, 3, 4]) {
      await sql`INSERT INTO working_hours (staff_id, weekday, start_time, end_time) VALUES
        (${b.id}, ${wd}, '09:00', '13:00'), (${b.id}, ${wd}, '14:00', '20:00')`;
    }
    await sql`INSERT INTO working_hours (staff_id, weekday, start_time, end_time)
              VALUES (${b.id}, 5, '08:30', '14:00')`;
  }
  return { barberId: barberIds[0], barberIds, haircut: haircut.id, beard: beard.id };
}

export function useDb() {
  afterAll(async () => {
    await sql.end();
    globalThis.__sql = undefined;
  });
}

export const hhmm = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);

export { beforeEach };
