import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getSettings, getWaitlistEntry } from "@/lib/scheduling";
import { hhmm, longDate } from "@/lib/format";
import WaitlistActions from "./waitlist-actions";
import ShopHeader from "../../shop-header";

export const dynamic = "force-dynamic";

export default async function WaitlistPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ start?: string; staff?: string }>;
}) {
  const { token } = await params;
  const { start, staff } = await searchParams;
  const entry = await getWaitlistEntry(sql, token);
  if (!entry) notFound();
  const s = await getSettings(sql);
  const tz = s.time_zone;
  const [service] = await sql<{ name: string }[]>`SELECT name FROM services WHERE id = ${entry.service_id}`;
  const dayLabel = longDate(`${entry.day}T12:00:00Z`, tz);
  const offer = start && staff && !Number.isNaN(Date.parse(start)) ? { start, staffId: Number(staff) } : null;

  return (
    <main className="shell">
      <ShopHeader name={s.business_name} sub="רשימת המתנה" />

      {entry.status === "waiting" && offer ? (
        <>
          <p className="status-line good">התפנה תור! מי שלוחץ ראשון מקבל אותו.</p>
          <article className="ticket">
            <div className="ticket-head">
              <div className="ticket-time">{hhmm(offer.start, tz)}</div>
              <div className="ticket-date">{longDate(offer.start, tz)}</div>
            </div>
            <dl>
              <dt>שירות</dt>
              <dd>{service?.name}</dd>
              <dt>על שם</dt>
              <dd>{entry.name}</dd>
            </dl>
          </article>
          <WaitlistActions token={token} offer={offer} />
        </>
      ) : entry.status === "waiting" ? (
        <>
          <article className="ticket">
            <div className="ticket-head">
              <div className="ticket-date">רשימת המתנה ל{dayLabel}</div>
            </div>
            <dl>
              <dt>בין השעות</dt>
              <dd dir="ltr" style={{ textAlign: "right" }}>
                {entry.from_time}–{entry.to_time}
              </dd>
              <dt>שירות</dt>
              <dd>{service?.name}</dd>
            </dl>
          </article>
          <p className="hint" style={{ marginBottom: 14 }}>
            ברגע שמתפנה תור מתאים נשלח הודעה בוואטסאפ.
          </p>
          <WaitlistActions token={token} offer={null} />
        </>
      ) : (
        <>
          <p className="status-line">
            {entry.status === "booked"
              ? "כבר קיבלת תור דרך רשימת ההמתנה."
              : "ההרשמה לרשימת ההמתנה כבר לא פעילה."}
          </p>
          <a className="btn" href="/">
            קביעת תור
          </a>
        </>
      )}
    </main>
  );
}
