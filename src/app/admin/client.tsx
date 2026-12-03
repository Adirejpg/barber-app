"use client";

import { useActionState, useState, useTransition } from "react";
import {
  cancelApptAction,
  loginAction,
  markMessageAction,
  remindedAction,
  setStatusAction,
  walkInAction,
} from "./actions";

export function LoginForm() {
  const [error, action, pending] = useActionState(loginAction, null);
  return (
    <form action={action}>
      <div className="field">
        <label htmlFor="pin">קוד כניסה</label>
        <input id="pin" name="pin" className="input" type="password" inputMode="numeric" autoComplete="current-password" autoFocus />
        <p className="hint">מקלידים פעם אחת, והטלפון נשאר מחובר.</p>
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn" disabled={pending}>
        {pending ? "רגע…" : "כניסה"}
      </button>
    </form>
  );
}

export function AppointmentActions({
  id,
  status,
  phone,
  reminder,
}: {
  id: number;
  status: string;
  phone: string | null;
  /** Ready reminder for an upcoming booking: the WhatsApp chip opens with it typed in. */
  reminder?: { href: string; body: string; sent: boolean } | null;
}) {
  const [pending, start] = useTransition();
  const wa = phone ? `https://wa.me/${phone.replace(/\D/g, "")}` : null;
  return (
    <div className="appt-actions" aria-busy={pending}>
      {phone && (
        <a className="chip" href={`tel:${phone}`}>
          חיוג
        </a>
      )}
      {reminder ? (
        <a
          className={`chip ${reminder.sent ? "" : "wa"}`}
          href={reminder.href}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            if (!reminder.sent) start(() => remindedAction(id, reminder.body));
          }}
        >
          {reminder.sent ? "✓ תזכורת נשלחה" : "שליחת תזכורת"}
        </a>
      ) : (
        wa && (
          <a className="chip" href={wa} target="_blank" rel="noreferrer">
            וואטסאפ
          </a>
        )
      )}
      {status === "booked" && (
        <>
          <button className="chip" disabled={pending} onClick={() => start(() => setStatusAction(id, "no_show"))}>
            לא הגיע
          </button>
          <button
            className="chip danger"
            disabled={pending}
            onClick={() => {
              if (confirm("לבטל את התור? הלקוח יקבל הודעה, והשעה תוצע לרשימת ההמתנה.")) {
                start(() => cancelApptAction(id));
              }
            }}
          >
            ביטול
          </button>
        </>
      )}
      {(status === "no_show" || status === "completed") && (
        <button className="chip" disabled={pending} onClick={() => start(() => setStatusAction(id, "booked"))}>
          החזרה
        </button>
      )}
    </div>
  );
}

export function WalkInForm({
  date,
  defaultTime,
  services,
  staff,
}: {
  date: string;
  defaultTime: string;
  services: { id: number; name: string; duration_min: number }[];
  staff: { id: number; name: string }[];
}) {
  const [result, action, pending] = useActionState(walkInAction, null);
  return (
    <details className="walkin" open={result !== null && result !== "ok"}>
      <summary>הוספת תור או לקוח מזדמן</summary>
      <form action={action} key={result === "ok" ? Date.now() : "form"}>
        <input type="hidden" name="date" value={date} />
        <div className="row">
          <div className="field">
            <label htmlFor="wi-time">שעה</label>
            <input id="wi-time" name="time" type="time" className="input" defaultValue={defaultTime} required />
          </div>
          <div className="field">
            <label htmlFor="wi-service">שירות</label>
            <select id="wi-service" name="service" className="input">
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {staff.length > 1 ? (
          <div className="field">
            <label htmlFor="wi-staff">ספר</label>
            <select id="wi-staff" name="staff" className="input">
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <input type="hidden" name="staff" value={staff[0]?.id} />
        )}
        <div className="field">
          <label htmlFor="wi-name">שם</label>
          <input id="wi-name" name="name" className="input" required />
        </div>
        <div className="field">
          <label htmlFor="wi-phone">טלפון (לא חובה)</label>
          <input id="wi-phone" name="phone" type="tel" inputMode="tel" className="input" />
          <p className="hint">עם טלפון הלקוח יקבל אישור ותזכורת.</p>
        </div>
        {result && result !== "ok" && <p className="error">{result}</p>}
        <button className="btn" disabled={pending} style={{ marginBottom: 12 }}>
          {pending ? "רגע…" : "הוספת התור"}
        </button>
      </form>
    </details>
  );
}

const KIND_LABEL: Record<string, string> = {
  confirmation: "אישור תור",
  reminder: "תזכורת למחר",
  cancellation: "ביטול תור",
  waitlist_offer: "התפנה תור",
  waitlist_joined: "רשימת המתנה",
};

export interface OutboxRow {
  id: number;
  kind: string;
  name: string | null;
  phoneDisplay: string;
  body: string;
  href: string;
}

/** Messages waiting to be sent from the barber's own WhatsApp: one tap each. */
export function Outbox({ items }: { items: OutboxRow[] }) {
  const [gone, setGone] = useState<number[]>([]);
  const [, start] = useTransition();
  const visible = items.filter((m) => !gone.includes(m.id));
  if (visible.length === 0) return null;
  const mark = (id: number, status: "sent" | "skipped") => {
    setGone((g) => [...g, id]);
    start(() => markMessageAction(id, status));
  };
  return (
    <section className="outbox" aria-labelledby="outbox-title">
      <h2 id="outbox-title" className="outbox-title">
        הודעות לשליחה <span className="outbox-count">{visible.length}</span>
      </h2>
      {visible.map((m) => (
        <div key={m.id} className="outbox-item">
          <div className="outbox-head">
            <strong>{m.name ?? "לקוח"}</strong>
            <span className="flag">{KIND_LABEL[m.kind] ?? m.kind}</span>
          </div>
          <p className="outbox-body">{m.body}</p>
          <div className="appt-actions">
            <a className="chip wa" href={m.href} target="_blank" rel="noreferrer" onClick={() => mark(m.id, "sent")}>
              שליחה בוואטסאפ · <span dir="ltr">{m.phoneDisplay}</span>
            </a>
            <button className="chip" onClick={() => mark(m.id, "skipped")}>
              דילוג
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
