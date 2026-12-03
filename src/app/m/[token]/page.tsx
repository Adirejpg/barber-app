import { notFound } from "next/navigation";
import { sql } from "@/lib/db";
import { getAppointmentByToken, getSettings } from "@/lib/scheduling";
import { hhmm, longDate } from "@/lib/format";
import ManageActions from "./manage-actions";
import ShopHeader from "../../shop-header";

export const dynamic = "force-dynamic";

export default async function ManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ new?: string }>;
}) {
  const { token } = await params;
  const { new: isNew } = await searchParams;
  const a = await getAppointmentByToken(sql, token);
  if (!a) notFound();
  const s = await getSettings(sql);
  const tz = s.time_zone;
  const now = Date.now();
  const past = a.end.getTime() < now;
  const canChange = a.status === "booked" && a.start.getTime() - now >= s.cancel_cutoff_min * 60_000;

  return (
    <main className="shell">
      <ShopHeader name={s.business_name} />

      {a.status === "booked" && isNew && (
        <div className="success pop" role="status">
          <span className="success-check" aria-hidden="true">✓</span>
          <div>
            <strong>התור נקבע!</strong>
            <p>שמרו את הדף או הוסיפו ליומן. מכאן אפשר לשנות או לבטל.</p>
          </div>
        </div>
      )}
      {a.status === "cancelled" && <p className="status-line bad">התור הזה בוטל.</p>}
      {a.status === "no_show" && <p className="status-line bad">התור הזה סומן כלא הגעה.</p>}

      <article className={`ticket ${a.status === "cancelled" ? "cancelled" : ""}`}>
        <div className="ticket-head">
          <div className="ticket-time">{hhmm(a.start, tz)}</div>
          <div className="ticket-date">{longDate(a.start, tz)}</div>
        </div>
        <dl>
          <dt>שירות</dt>
          <dd>
            {a.service_name} · {a.duration_min} דק׳
          </dd>
          <dt>אצל</dt>
          <dd>{a.staff_name}</dd>
          <dt>על שם</dt>
          <dd>{a.customer_name}</dd>
          {a.price_display && (
            <>
              <dt>מחיר</dt>
              <dd>{a.price_display} (משלמים במקום)</dd>
            </>
          )}
        </dl>
      </article>

      {a.status === "booked" && !past && (
        <ManageActions token={token} canChange={canChange} cutoffMin={s.cancel_cutoff_min} />
      )}
      {(a.status !== "booked" || past) && (
        <a className="btn" href="/">
          קביעת תור חדש
        </a>
      )}
    </main>
  );
}
