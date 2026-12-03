import { isBarber } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getAgenda, getOutbox, getSettings, reminderText } from "@/lib/scheduling";
import { waLink } from "@/lib/notify";
import { addDays, isLocalDate, localDateOf } from "@/lib/time";
import { displayPhone } from "@/lib/phone";
import { hhmm, longDate } from "@/lib/format";
import ShopHeader from "../shop-header";
import { AppointmentActions, LoginForm, Outbox, WalkInForm } from "./client";

export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  if (!(await isBarber())) {
    return (
      <main className="shell">
        <ShopHeader name="כניסה לספר" sub="ניהול התורים שלך" />
        <LoginForm />
      </main>
    );
  }

  const s = await getSettings(sql);
  const tz = s.time_zone;
  const now = new Date();
  const today = localDateOf(now, tz);
  const { date: q } = await searchParams;
  const date = isLocalDate(q) ? q : today;
  const agenda = await getAgenda(sql, date);
  const services = await sql<{ id: number; name: string; duration_min: number }[]>`
    SELECT id, name, duration_min FROM services WHERE active ORDER BY sort_order, id`;
  const staff = await sql<{ id: number; name: string }[]>`
    SELECT id, name FROM staff WHERE active ORDER BY sort_order, id`;

  const outbox = (await getOutbox(sql)).map((m) => ({
    id: m.id,
    kind: m.kind,
    name: m.customer_name,
    phoneDisplay: displayPhone(m.to_phone),
    body: m.body,
    href: waLink(m.to_phone, m.body),
  }));

  // Reminders already sent (by hand or the evening run): the chip shows a check instead.
  const remindedIds = new Set(
    (
      await sql<{ appointment_id: number }[]>`
        SELECT DISTINCT appointment_id FROM notifications
        WHERE kind = 'reminder' AND status = 'sent'
          AND appointment_id = ANY(${agenda.map((a) => a.id)})`
    ).map((r) => r.appointment_id),
  );

  const booked = agenda.filter((a) => a.status === "booked");
  const nextUp = date === today ? booked.find((a) => a.end > now) : undefined;
  const label = date === today ? "היום" : date === addDays(today, 1) ? "מחר" : longDate(`${date}T12:00:00Z`, tz);

  return (
    <main className="shell">
      <Outbox items={outbox} />
      <div className="agenda-head">
        <a className="nav-btn" href={`/admin?date=${addDays(date, -1)}`} aria-label="היום הקודם">
          ›
        </a>
        <div style={{ textAlign: "center" }}>
          <h1 className="agenda-date">{label}</h1>
          {date !== today && (
            <a href="/admin" className="link-btn">
              חזרה להיום
            </a>
          )}
        </div>
        <a className="nav-btn" href={`/admin?date=${addDays(date, 1)}`} aria-label="היום הבא">
          ‹
        </a>
      </div>

      <p className="summary-bar">
        <span>
          <strong>{booked.length}</strong> תורים
        </span>
        <span>
          <strong>{agenda.filter((a) => a.status === "completed").length}</strong> הגיעו
        </span>
        <span>
          <strong>{agenda.filter((a) => a.status === "no_show").length}</strong> לא הגיעו
        </span>
      </p>

      {agenda.length === 0 ? (
        <div className="empty">אין תורים ביום הזה עדיין.</div>
      ) : (
        <div className="agenda">
          {agenda.map((a, i) => {
            const prev = agenda[i - 1];
            const gapMin = prev ? Math.round((a.start.getTime() - prev.end.getTime()) / 60_000) : 0;
            const multi = staff.length > 1;
            return (
              <div key={a.id} style={{ display: "contents" }}>
                {gapMin >= 15 && (!multi || prev.staff_id === a.staff_id) && (
                  <div className="free-gap">{gapMin} דק׳ פנויות</div>
                )}
                <div
                  className={`appt ${a.id === nextUp?.id ? "next" : ""} ${a.status !== "booked" ? "dim" : ""}`}
                >
                  <div className="appt-time">
                    {hhmm(a.start, tz)}
                    <div className="appt-end">{hhmm(a.end, tz)}</div>
                  </div>
                  <div>
                    {a.id === nextUp?.id && <div className="next-label">הבא בתור</div>}
                    <div className="appt-name">
                      {a.customer_name}
                      {a.no_show_count > 0 && <span className="flag">{a.no_show_count} לא הגיע</span>}
                      {a.status === "completed" && <span className="flag ok">הגיע</span>}
                      {a.status === "no_show" && <span className="flag">לא הגיע</span>}
                    </div>
                    <div className="appt-meta">
                      {a.service_name}
                      {multi && ` · ${a.staff_name}`}
                      {a.phone && (
                        <>
                          {" · "}
                          <span dir="ltr">{displayPhone(a.phone)}</span>
                        </>
                      )}
                    </div>
                    {a.notes && <div className="appt-note">{a.notes}</div>}
                    <AppointmentActions
                      id={a.id}
                      status={a.status}
                      phone={a.phone}
                      reminder={
                        a.phone && a.status === "booked" && a.start > now
                          ? {
                              body: reminderText(a, s, now),
                              href: waLink(a.phone, reminderText(a, s, now)),
                              sent: remindedIds.has(a.id),
                            }
                          : null
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <WalkInForm
        date={date}
        defaultTime={date === today ? roundUp(hhmm(now, tz)) : "09:00"}
        services={services}
        staff={staff}
      />
    </main>
  );
}

function roundUp(hm: string): string {
  const [h, m] = hm.split(":").map(Number);
  const total = Math.min(Math.ceil((h * 60 + m) / 5) * 5, 23 * 60 + 55);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
