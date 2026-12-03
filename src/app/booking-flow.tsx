"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { bookAction, joinWaitlistAction, rescheduleAction } from "./actions";
import { dayParts, hhmm, longDate, period } from "@/lib/format";

interface Service {
  id: number;
  name: string;
  duration_min: number;
  price_display: string | null;
}
interface Staff {
  id: number;
  name: string;
}
interface Day {
  date: string;
  state: "open" | "full" | "closed" | "over";
  slots: { start: string; staffIds: number[] }[];
}
interface Me {
  name: string;
  phone: string;
}

const ME_KEY = "barber.me";

function loadMe(): Me | null {
  try {
    const v = JSON.parse(localStorage.getItem(ME_KEY) ?? "null");
    return v?.name && v?.phone ? v : null;
  } catch {
    return null;
  }
}
function saveMe(me: Me) {
  try {
    localStorage.setItem(ME_KEY, JSON.stringify(me));
  } catch {
    /* private mode etc. — not critical */
  }
}

export default function BookingFlow(props: {
  services: Service[];
  staff: Staff[];
  timeZone: string;
  today: string;
  rescheduling: { token: string; serviceId: number; staffId: number; start: string } | null;
}) {
  const { services, staff, timeZone: tz, today, rescheduling } = props;
  const router = useRouter();
  const multiStaff = staff.length > 1;

  const [serviceId, setServiceId] = useState<number | null>(
    rescheduling?.serviceId ?? (services.length === 1 ? services[0].id : null),
  );
  // undefined = not chosen yet, null = "any barber"
  const [staffId, setStaffId] = useState<number | null | undefined>(
    rescheduling ? rescheduling.staffId : multiStaff ? undefined : null,
  );
  const [days, setDays] = useState<Day[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [editingMe, setEditingMe] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waitlistOpen, setWaitlistOpen] = useState(false);
  const timeRef = useRef<HTMLElement>(null);
  const detailsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const saved = loadMe();
    if (saved) {
      setMe(saved);
      setName(saved.name);
      setPhone(saved.phone);
    }
  }, []);

  const service = services.find((s) => s.id === serviceId) ?? null;
  const staffChosen = staffId !== undefined;

  // Load the whole horizon whenever service/barber changes.
  useEffect(() => {
    if (!serviceId || !staffChosen) return;
    let cancelled = false;
    setDays(null);
    setLoadError(false);
    setStart(null);
    const qs = new URLSearchParams({ service: String(serviceId) });
    if (staffId) qs.set("staff", String(staffId));
    fetch(`/api/availability?${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { days: Day[] }) => {
        if (cancelled) return;
        setDays(j.days);
        const keep = date && j.days.find((d) => d.date === date && d.slots.length);
        setDate(keep ? date : (j.days.find((d) => d.slots.length)?.date ?? j.days[0]?.date ?? null));
      })
      .catch(() => !cancelled && setLoadError(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, staffId, staffChosen]);

  const day = days?.find((d) => d.date === date) ?? null;
  const grouped = useMemo(() => {
    const out: { label: string; slots: Day["slots"] }[] = [];
    for (const s of day?.slots ?? []) {
      const label = period(hhmm(s.start, tz));
      if (out.at(-1)?.label !== label) out.push({ label, slots: [] });
      out.at(-1)!.slots.push(s);
    }
    return out;
  }, [day, tz]);

  function pickService(id: number) {
    setServiceId(id);
    setError(null);
    requestAnimationFrame(() => timeRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function pickSlot(iso: string) {
    setStart(iso);
    setError(null);
    setWaitlistOpen(false);
    if (!rescheduling && !me) {
      requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  const useSaved = me && !editingMe;
  const canSubmit = !!start && (rescheduling || useSaved || (name.trim() && phone.trim()));

  async function submit() {
    if (!start || !serviceId) return;
    setBusy(true);
    setError(null);
    const res = rescheduling
      ? await rescheduleAction(rescheduling.token, start)
      : await bookAction({
          serviceId,
          staffId: staffId ?? null,
          start,
          name: useSaved ? me!.name : name,
          phone: useSaved ? me!.phone : phone,
        });
    if (res.ok) {
      if (!rescheduling) saveMe(useSaved ? me! : { name: name.trim(), phone: phone.trim() });
      router.push(`/m/${res.data.token}?new=1`);
      return;
    }
    setBusy(false);
    setError(res.error);
    // Someone else got it: refresh availability so the board is truthful.
    if (res.error.includes("נתפס")) {
      setStart(null);
      const qs = new URLSearchParams({ service: String(serviceId) });
      if (staffId) qs.set("staff", String(staffId));
      fetch(`/api/availability?${qs}`)
        .then((r) => r.json())
        .then((j) => setDays(j.days))
        .catch(() => {});
    }
  }

  const step2Num = multiStaff && !rescheduling ? 3 : 2;

  return (
    <>
      {/* 1. Service */}
      {!rescheduling && (
        <section className={`step ${service ? "done" : ""}`} aria-labelledby="s-service">
          <h2 className="step-title" id="s-service">
            <span className="step-num">1</span>מה עושים?
          </h2>
          {service ? (
            <div className="step-summary">
              <span>
                <strong>{service.name}</strong> · {service.duration_min} דק׳
              </span>
              <button className="link-btn" onClick={() => setServiceId(null)}>
                שינוי
              </button>
            </div>
          ) : (
            <div className="choice-list">
              {services.map((s) => (
                <button key={s.id} className="choice" aria-pressed={false} onClick={() => pickService(s.id)}>
                  <span className="choice-main">
                    <span className="choice-name">{s.name}</span>
                    <span className="choice-meta">{s.duration_min} דק׳</span>
                  </span>
                  {s.price_display && <span className="price">{s.price_display}</span>}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 1b. Barber (only when there's more than one) */}
      {!rescheduling && multiStaff && service && (
        <section className={`step ${staffChosen ? "done" : ""}`} aria-labelledby="s-staff">
          <h2 className="step-title" id="s-staff">
            <span className="step-num">2</span>אצל מי?
          </h2>
          <div className="choice-list">
            {[{ id: null as number | null, name: "מי שפנוי ראשון" }, ...staff].map((s) => (
              <button
                key={s.id ?? "any"}
                className="choice"
                aria-pressed={staffId === s.id}
                onClick={() => setStaffId(s.id)}
              >
                <span className="choice-name">{s.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 2. Time */}
      {service && staffChosen && (
        <section className="step" ref={timeRef} aria-labelledby="s-time" style={{ scrollMarginTop: 16 }}>
          <h2 className="step-title" id="s-time">
            <span className="step-num">{rescheduling ? 1 : step2Num}</span>מתי נוח לך?
          </h2>

          {loadError && <p className="error">לא הצלחנו לטעון את השעות הפנויות. רעננו את הדף.</p>}
          {!days && !loadError && <p className="hint">טוען שעות פנויות…</p>}

          {days && (
            <>
              <div className="days" role="group" aria-label="בחירת יום">
                {days.map((d) => {
                  const p = dayParts(d.date, today);
                  return (
                    <button
                      key={d.date}
                      className="day"
                      aria-pressed={d.date === date}
                      aria-label={`${p.label} ${p.day}/${p.month}${d.slots.length ? "" : ", אין תורים"}`}
                      disabled={d.state === "closed" || d.state === "over"}
                      onClick={() => {
                        setDate(d.date);
                        setStart(null);
                        setWaitlistOpen(false);
                      }}
                    >
                      <span className="day-name">{p.label}</span>
                      <span className="day-num">{p.day}</span>
                      {d.state !== "open" && (
                        <span className="day-full">{{ full: "מלא", closed: "סגור", over: "הסתיים", open: "" }[d.state]}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {day && day.slots.length > 0 && (
                <div className="board" role="group" aria-label="בחירת שעה">
                  {grouped.map((g) => (
                    <div key={g.label} style={{ display: "contents" }}>
                      <div className="period">{g.label}</div>
                      {g.slots.map((s) => (
                        <button
                          key={s.start}
                          className="slot"
                          aria-pressed={s.start === start}
                          onClick={() => pickSlot(s.start)}
                        >
                          {hhmm(s.start, tz)}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {day && !rescheduling && (
                <div style={{ marginTop: 14 }}>
                  {day.state === "full" && !waitlistOpen && (
                    <div className="empty">
                      <p>אין תורים פנויים ב{longDate(`${day.date}T12:00:00Z`, tz)}.</p>
                      <button className="btn btn-quiet" onClick={() => setWaitlistOpen(true)}>
                        הודיעו לי אם מתפנה תור
                      </button>
                    </div>
                  )}
                  {day.slots.length > 0 && !waitlistOpen && (
                    <button className="link-btn" onClick={() => setWaitlistOpen(true)}>
                      אף שעה לא מתאימה? הודיעו לי אם מתפנה משהו
                    </button>
                  )}
                  {waitlistOpen && (
                    <WaitlistForm
                      date={day.date}
                      dateLabel={longDate(`${day.date}T12:00:00Z`, tz)}
                      serviceId={service.id}
                      staffId={staffId ?? null}
                      me={me}
                      onDone={(m) => {
                        saveMe(m);
                        setMe(m);
                      }}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* 3. Details */}
      {start && !rescheduling && (
        <section className="step" ref={detailsRef} aria-labelledby="s-details" style={{ scrollMarginTop: 16 }}>
          <h2 className="step-title" id="s-details">
            <span className="step-num">{step2Num + 1}</span>על שם מי?
          </h2>
          {useSaved ? (
            <div className="known-customer">
              <span>
                <strong>{me.name}</strong> · <span dir="ltr">{me.phone}</span>
              </span>
              <button className="link-btn" onClick={() => setEditingMe(true)}>
                זה לא אני
              </button>
            </div>
          ) : (
            <>
              <div className="field">
                <label htmlFor="name">שם</label>
                <input id="name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="phone">טלפון נייד</label>
                <input
                  id="phone"
                  className="input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="050-0000000"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
                <p className="hint">לכאן תגיע תזכורת בוואטסאפ לפני התור.</p>
              </div>
            </>
          )}
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {start && (
        <div className="sticky-cta">
          <div className="inner">
            <button className="btn pop" disabled={!canSubmit || busy} onClick={submit}>
              {busy
                ? "רגע…"
                : `${rescheduling ? "העברת התור ל" : "קביעת תור ל"}${longDate(start, tz).split(",")[0]} ב-${hhmm(start, tz)}`}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function WaitlistForm(props: {
  date: string;
  dateLabel: string;
  serviceId: number;
  staffId: number | null;
  me: Me | null;
  onDone: (me: Me) => void;
}) {
  const hours = Array.from({ length: 15 }, (_, i) => `${String(7 + i).padStart(2, "0")}:00`);
  const [from, setFrom] = useState("07:00");
  const [to, setTo] = useState("21:00");
  const [name, setName] = useState(props.me?.name ?? "");
  const [phone, setPhone] = useState(props.me?.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <p className="notice" role="status">
        נרשמת לרשימת ההמתנה ל{props.dateLabel}. ברגע שמתפנה תור מתאים תקבל/י הודעה בוואטסאפ, ומי שלוחץ ראשון מקבל אותו.
      </p>
    );
  }

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await joinWaitlistAction({
      serviceId: props.serviceId,
      staffId: props.staffId,
      date: props.date,
      fromTime: from,
      toTime: to,
      name,
      phone,
    });
    setBusy(false);
    if (res.ok) {
      props.onDone({ name: name.trim(), phone: phone.trim() });
      setDone(true);
    } else setError(res.error);
  }

  return (
    <div className="empty" style={{ borderStyle: "solid" }}>
      <p>
        <strong>רשימת המתנה ל{props.dateLabel}</strong>
      </p>
      <div className="row">
        <div className="field">
          <label htmlFor="wl-from">משעה</label>
          <select id="wl-from" className="input" value={from} onChange={(e) => {
              setFrom(e.target.value);
              if (to < e.target.value) setTo(e.target.value);
            }}>
            {hours.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="wl-to">עד שעה</label>
          <select id="wl-to" className="input" value={to} onChange={(e) => setTo(e.target.value)}>
            {hours.filter((h) => h >= from).map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </div>
      </div>
      {!props.me && (
        <>
          <div className="field">
            <label htmlFor="wl-name">שם</label>
            <input id="wl-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wl-phone">טלפון נייד</label>
            <input id="wl-phone" className="input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <button className="btn" disabled={busy || !name.trim() || !phone.trim()} onClick={submit}>
        {busy ? "רגע…" : "הודיעו לי"}
      </button>
    </div>
  );
}
