import { NextResponse, type NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { getDaySlots, getSettings } from "@/lib/scheduling";
import { addDays, localDateOf, localTimeOf, weekdayOf } from "@/lib/time";

export const dynamic = "force-dynamic";

/**
 * Every bookable slot for the whole booking horizon in one response, so
 * switching days in the UI is instant.
 * GET /api/availability?service=1&staff=2   (staff optional = any barber)
 */
export async function GET(req: NextRequest) {
  const serviceId = Number(req.nextUrl.searchParams.get("service"));
  const staffParam = req.nextUrl.searchParams.get("staff");
  const staffId = staffParam ? Number(staffParam) : null;
  if (!Number.isInteger(serviceId) || serviceId <= 0) {
    return NextResponse.json({ error: "service is required" }, { status: 400 });
  }

  const s = await getSettings(sql);
  const now = new Date();
  const today = localDateOf(now, s.time_zone);
  // Latest closing time per weekday, to tell "closed" and "day is over" apart from "full".
  const hours = await sql<{ weekday: number; close: string }[]>`
    SELECT wh.weekday, to_char(max(wh.end_time), 'HH24:MI') AS close
    FROM working_hours wh JOIN staff st ON st.id = wh.staff_id
    JOIN staff_services ss ON ss.staff_id = st.id AND ss.service_id = ${serviceId}
    WHERE st.active ${staffId ? sql`AND st.id = ${staffId}` : sql``}
    GROUP BY wh.weekday`;
  const nowTime = localTimeOf(now, s.time_zone);
  const days = [];
  for (let i = 0; i <= s.booking_horizon_days; i++) {
    const date = addDays(today, i);
    const slots = await getDaySlots(sql, { serviceId, staffId, date, now });
    const close = hours.find((h) => h.weekday === weekdayOf(date))?.close;
    const state = slots.length ? "open" : !close ? "closed" : date === today && nowTime >= close ? "over" : "full";
    days.push({ date, state, slots: slots.map((x) => ({ start: x.start.toISOString(), staffIds: x.staffIds })) });
  }
  return NextResponse.json({ timeZone: s.time_zone, days }, { headers: { "Cache-Control": "no-store" } });
}
