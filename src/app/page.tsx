import { sql } from "@/lib/db";
import { getAppointmentByToken, getSettings } from "@/lib/scheduling";
import { localDateOf } from "@/lib/time";
import BookingFlow from "./booking-flow";
import ShopHeader from "./shop-header";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ reschedule?: string }> }) {
  const { reschedule } = await searchParams;
  const settings = await getSettings(sql);
  const services = await sql<{ id: number; name: string; duration_min: number; price_display: string | null }[]>`
    SELECT id, name, duration_min, price_display FROM services WHERE active ORDER BY sort_order, id`;
  const staff = await sql<{ id: number; name: string }[]>`
    SELECT id, name FROM staff WHERE active ORDER BY sort_order, id`;

  let rescheduling: { token: string; serviceId: number; staffId: number; start: string } | null = null;
  if (reschedule) {
    const a = await getAppointmentByToken(sql, reschedule);
    if (a && a.status === "booked") {
      rescheduling = { token: reschedule, serviceId: a.service_id, staffId: a.staff_id, start: a.start.toISOString() };
    }
  }

  return (
    <main className="shell">
      <ShopHeader
        name={settings.business_name}
        sub={rescheduling ? "בחירת שעה חדשה לתור שלך" : "קביעת תור בכמה שניות"}
      />
      <BookingFlow
        services={services}
        staff={staff}
        timeZone={settings.time_zone}
        today={localDateOf(new Date(), settings.time_zone)}
        rescheduling={rescheduling}
      />
    </main>
  );
}
