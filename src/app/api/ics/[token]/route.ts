import { sql } from "@/lib/db";
import { getAppointmentByToken, getSettings } from "@/lib/scheduling";
import { appUrl } from "@/lib/notify";

export const dynamic = "force-dynamic";

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");

/** "Add to calendar" — a single-event .ics file. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const a = await getAppointmentByToken(sql, token);
  if (!a || a.status !== "booked") return new Response("Not found", { status: 404 });
  const s = await getSettings(sql);
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//barber-app//HE",
    "BEGIN:VEVENT",
    `UID:appt-${a.id}@barber-app`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(a.start)}`,
    `DTEND:${stamp(a.end)}`,
    `SUMMARY:${esc(`${a.service_name} – ${s.business_name}`)}`,
    `DESCRIPTION:${esc(`לשינוי או ביטול: ${appUrl()}/m/${token}`)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    "DESCRIPTION:תור לספר",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="appointment.ics"`,
    },
  });
}
