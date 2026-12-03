/**
 * Booking domain logic: availability, booking, cancelling, rescheduling,
 * waitlist and reminders. Every function takes the `sql` handle explicitly
 * so it can run inside a caller's transaction and in tests.
 */
import { randomBytes } from "node:crypto";
import { computeSlots, type Interval } from "./availability";
import { EXCLUSION_VIOLATION, pgCode, sql as defaultSql, type Tx } from "./db";
import { appUrl, send } from "./notify";
import { normalizeIsraeliPhone } from "./phone";
import {
  addDays,
  formatHebrewDateTime,
  isLocalDate,
  localDateOf,
  localTimeOf,
  localToInstant,
  weekdayOf,
  type LocalDate,
} from "./time";

const MIN = 60_000;

// ---------------------------------------------------------------- types

export interface Settings {
  business_name: string;
  time_zone: string;
  slot_step_min: number;
  booking_horizon_days: number;
  min_notice_min: number;
  cancel_cutoff_min: number;
}

export interface Slot {
  start: Date;
  /** Staff members free at this time, in preference order. */
  staffIds: number[];
}

export type BookingErrorCode =
  | "invalid_input"
  | "slot_unavailable"
  | "customer_overlap"
  | "not_found"
  | "too_late"
  | "already_cancelled";

export class BookingError extends Error {
  constructor(
    public code: BookingErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface BookedAppointment {
  id: number;
  manageToken: string;
  staffId: number;
  serviceId: number;
  customerId: number | null;
  start: Date;
  end: Date;
}

export const newToken = () => randomBytes(16).toString("base64url");

// ---------------------------------------------------------------- settings

export async function getSettings(sql: Tx = defaultSql): Promise<Settings> {
  const [s] = await sql<Settings[]>`
    SELECT business_name, time_zone, slot_step_min, booking_horizon_days,
           min_notice_min, cancel_cutoff_min
    FROM settings`;
  return s;
}

// ---------------------------------------------------------------- availability

interface DaySlotsQuery {
  serviceId: number;
  date: LocalDate;
  /** Restrict to one barber; omit for "any available". */
  staffId?: number | null;
  now?: Date;
  /** Skip horizon/notice rules (barber bookings). */
  ignoreBookingWindow?: boolean;
}

/** Bookable slots for a service on a local date, merged across barbers. */
export async function getDaySlots(sql: Tx, q: DaySlotsQuery): Promise<Slot[]> {
  const s = await getSettings(sql);
  const tz = s.time_zone;
  const now = q.now ?? new Date();
  if (!isLocalDate(q.date)) return [];

  const today = localDateOf(now, tz);
  if (!q.ignoreBookingWindow && (q.date < today || q.date > addDays(today, s.booking_horizon_days))) {
    return [];
  }

  const [service] = await sql<{ duration_min: number }[]>`
    SELECT duration_min FROM services WHERE id = ${q.serviceId} AND active`;
  if (!service) return [];

  const staff = await sql<{ id: number }[]>`
    SELECT st.id FROM staff st
    JOIN staff_services ss ON ss.staff_id = st.id
    WHERE ss.service_id = ${q.serviceId} AND st.active
      ${q.staffId ? sql`AND st.id = ${q.staffId}` : sql``}
    ORDER BY st.sort_order, st.id`;
  if (staff.length === 0) return [];
  const staffIds = staff.map((r) => r.id);

  const dayStart = localToInstant(q.date, "00:00", tz);
  const dayEnd = localToInstant(addDays(q.date, 1), "00:00", tz);

  const hours = await sql<{ staff_id: number; start_time: string; end_time: string }[]>`
    SELECT staff_id, start_time::text, end_time::text FROM working_hours
    WHERE weekday = ${weekdayOf(q.date)} AND staff_id IN ${sql(staffIds)}`;

  const busy = await sql<{ staff_id: number; s: Date; e: Date }[]>`
    SELECT staff_id, lower(during) AS s, upper(during) AS e FROM appointments
    WHERE status = 'booked' AND staff_id IN ${sql(staffIds)}
      AND during && tstzrange(${dayStart}, ${dayEnd})
    UNION ALL
    SELECT staff_id, COALESCE(lower(during), ${dayStart}), COALESCE(upper(during), ${dayEnd})
    FROM time_off
    WHERE staff_id IN ${sql(staffIds)} AND during && tstzrange(${dayStart}, ${dayEnd})`;

  const step = s.slot_step_min * MIN;
  const earliest = q.ignoreBookingWindow
    ? 0
    : Math.ceil((now.getTime() + s.min_notice_min * MIN) / MIN) * MIN;

  const byStart = new Map<number, number[]>();
  for (const id of staffIds) {
    const workBlocks: Interval[] = hours
      .filter((h) => h.staff_id === id)
      .map((h) => ({
        start: localToInstant(q.date, h.start_time, tz).getTime(),
        end: localToInstant(q.date, h.end_time, tz).getTime(),
      }));
    const staffBusy = busy
      .filter((b) => b.staff_id === id)
      .map((b) => ({ start: b.s.getTime(), end: b.e.getTime() }));
    const starts = computeSlots({
      workBlocks,
      busy: staffBusy,
      durationMin: service.duration_min,
      stepMin: step / MIN,
      earliest,
    });
    for (const t of starts) byStart.set(t, [...(byStart.get(t) ?? []), id]);
  }

  return [...byStart.entries()]
    .sort(([a], [b]) => a - b)
    .map(([t, ids]) => ({ start: new Date(t), staffIds: ids }));
}

/** The next `days` local dates with at least one free slot flag. */
export async function getAvailableDays(
  sql: Tx,
  q: { serviceId: number; staffId?: number | null; days?: number; now?: Date },
): Promise<{ date: LocalDate; slots: number }[]> {
  const s = await getSettings(sql);
  const now = q.now ?? new Date();
  const today = localDateOf(now, s.time_zone);
  const days = Math.min(q.days ?? s.booking_horizon_days, s.booking_horizon_days);
  const out: { date: LocalDate; slots: number }[] = [];
  for (let i = 0; i <= days; i++) {
    const date = addDays(today, i);
    const slots = await getDaySlots(sql, { serviceId: q.serviceId, staffId: q.staffId, date, now });
    out.push({ date, slots: slots.length });
  }
  return out;
}

// ---------------------------------------------------------------- customers

export async function upsertCustomer(sql: Tx, name: string, phoneRaw: string): Promise<number> {
  const phone = normalizeIsraeliPhone(phoneRaw);
  const cleanName = name.trim().slice(0, 80);
  if (!phone) throw new BookingError("invalid_input", "מספר הטלפון לא תקין");
  if (!cleanName) throw new BookingError("invalid_input", "חסר שם");
  const [c] = await sql<{ id: number }[]>`
    INSERT INTO customers (phone, name) VALUES (${phone}, ${cleanName})
    ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name
    RETURNING id`;
  return c.id;
}

// ---------------------------------------------------------------- booking

interface BookInput {
  serviceId: number;
  start: Date;
  staffId?: number | null;
  name: string;
  phone: string;
  source?: "online" | "waitlist";
  now?: Date;
}

/** Customer-facing booking. Validates the slot against live availability. */
async function bookInTx(tx: Tx, input: BookInput & { customerId?: number }): Promise<BookedAppointment> {
  const s = await getSettings(tx);
  if (!(input.start instanceof Date) || Number.isNaN(input.start.getTime())) {
    throw new BookingError("invalid_input", "שעה לא תקינה");
  }
  const customerId = input.customerId ?? (await upsertCustomer(tx, input.name, input.phone));
  const date = localDateOf(input.start, s.time_zone);

  const slots = await getDaySlots(tx, {
    serviceId: input.serviceId,
    staffId: input.staffId,
    date,
    now: input.now,
  });
  const slot = slots.find((x) => x.start.getTime() === input.start.getTime());
  if (!slot) throw new BookingError("slot_unavailable", "התור הזה כבר נתפס, בחרו שעה אחרת");

  // "Any barber": balance the day by picking whoever has the fewest bookings.
  let staffId = slot.staffIds[0];
  if (slot.staffIds.length > 1) {
    const dayStart = localToInstant(date, "00:00", s.time_zone);
    const dayEnd = localToInstant(addDays(date, 1), "00:00", s.time_zone);
    const loads = await tx<{ staff_id: number; n: number }[]>`
      SELECT staff_id, count(*)::int AS n FROM appointments
      WHERE status = 'booked' AND during && tstzrange(${dayStart}, ${dayEnd})
        AND staff_id IN ${tx(slot.staffIds)}
      GROUP BY staff_id`;
    const load = (id: number) => loads.find((l) => l.staff_id === id)?.n ?? 0;
    staffId = [...slot.staffIds].sort((a, b) => load(a) - load(b))[0];
  }

  const [service] = await tx<{ duration_min: number }[]>`
    SELECT duration_min FROM services WHERE id = ${input.serviceId}`;
  const end = new Date(input.start.getTime() + service.duration_min * MIN);

  const [clash] = await tx`
    SELECT 1 FROM appointments
    WHERE customer_id = ${customerId} AND status = 'booked'
      AND during && tstzrange(${input.start}, ${end})`;
  if (clash) throw new BookingError("customer_overlap", "כבר יש לך תור בשעה הזו");

  const token = newToken();
  const [row] = await tx<{ id: number }[]>`
    INSERT INTO appointments (staff_id, service_id, customer_id, during, source, manage_token)
    VALUES (${staffId}, ${input.serviceId}, ${customerId}, tstzrange(${input.start}, ${end}),
            ${input.source ?? "online"}, ${token})
    RETURNING id`;

  return {
    id: row.id,
    manageToken: token,
    staffId,
    serviceId: input.serviceId,
    customerId,
    start: input.start,
    end,
  };
}

function mapDbError(e: unknown): never {
  if (pgCode(e) === EXCLUSION_VIOLATION) {
    throw new BookingError("slot_unavailable", "התור הזה כבר נתפס, בחרו שעה אחרת");
  }
  throw e;
}

export async function bookAppointment(
  input: BookInput,
  sql: Tx = defaultSql,
): Promise<BookedAppointment> {
  let appt: BookedAppointment;
  try {
    appt = await (sql as typeof defaultSql).begin((tx) => bookInTx(tx, input));
  } catch (e) {
    if (e instanceof BookingError) throw e;
    mapDbError(e);
  }
  await sendConfirmation(sql, appt.id, "התור נקבע!", { seenByCustomer: true });
  return appt;
}

// ---------------------------------------------------------------- lookups

export interface AppointmentView {
  id: number;
  status: "booked" | "cancelled" | "no_show" | "completed";
  start: Date;
  end: Date;
  staff_id: number;
  staff_name: string;
  service_id: number;
  service_name: string;
  duration_min: number;
  price_display: string | null;
  customer_id: number | null;
  customer_name: string;
  phone: string | null;
  notes: string | null;
  no_show_count: number;
  source: string;
  manage_token: string;
}

const appointmentSelect = (sql: Tx) => sql`
  SELECT a.id, a.status, lower(a.during) AS start, upper(a.during) AS end,
         a.staff_id, st.name AS staff_name, a.service_id, sv.name AS service_name,
         sv.duration_min, sv.price_display, a.customer_id,
         COALESCE(c.name, a.guest_name) AS customer_name, c.phone, c.notes,
         COALESCE(c.no_show_count, 0) AS no_show_count, a.source, a.manage_token
  FROM appointments a
  JOIN staff st ON st.id = a.staff_id
  JOIN services sv ON sv.id = a.service_id
  LEFT JOIN customers c ON c.id = a.customer_id`;

export async function getAppointmentByToken(sql: Tx, token: string): Promise<AppointmentView | null> {
  const [a] = await sql<AppointmentView[]>`${appointmentSelect(sql)} WHERE a.manage_token = ${token}`;
  return a ?? null;
}

export async function getAppointmentById(sql: Tx, id: number): Promise<AppointmentView | null> {
  const [a] = await sql<AppointmentView[]>`${appointmentSelect(sql)} WHERE a.id = ${id}`;
  return a ?? null;
}

/** Barber's agenda for a local date (all statuses except cancelled). */
export async function getAgenda(sql: Tx, date: LocalDate): Promise<AppointmentView[]> {
  const s = await getSettings(sql);
  const dayStart = localToInstant(date, "00:00", s.time_zone);
  const dayEnd = localToInstant(addDays(date, 1), "00:00", s.time_zone);
  return sql<AppointmentView[]>`${appointmentSelect(sql)}
    WHERE a.status <> 'cancelled' AND a.during && tstzrange(${dayStart}, ${dayEnd})
    ORDER BY lower(a.during), st.sort_order`;
}

// ---------------------------------------------------------------- cancel / reschedule

export async function cancelByToken(
  token: string,
  opts: { now?: Date } = {},
  sql: Tx = defaultSql,
): Promise<AppointmentView> {
  const s = await getSettings(sql);
  const now = opts.now ?? new Date();
  const appt = await getAppointmentByToken(sql, token);
  if (!appt) throw new BookingError("not_found", "התור לא נמצא");
  if (appt.status !== "booked") throw new BookingError("already_cancelled", "התור כבר בוטל");
  if (appt.start.getTime() - now.getTime() < s.cancel_cutoff_min * MIN) {
    throw new BookingError(
      "too_late",
      `אי אפשר לבטל פחות מ-${s.cancel_cutoff_min} דקות לפני התור. צרו קשר עם הספר.`,
    );
  }
  return cancelAppointment(sql, appt, { notifyCustomer: true, byCustomer: true, now });
}

/** Barber-side cancel; no cutoff. */
export async function cancelById(
  id: number,
  opts: { notifyCustomer?: boolean; now?: Date } = {},
  sql: Tx = defaultSql,
): Promise<AppointmentView> {
  const appt = await getAppointmentById(sql, id);
  if (!appt) throw new BookingError("not_found", "התור לא נמצא");
  if (appt.status !== "booked") throw new BookingError("already_cancelled", "התור כבר בוטל");
  return cancelAppointment(sql, appt, { notifyCustomer: opts.notifyCustomer ?? true, now: opts.now });
}

async function cancelAppointment(
  sql: Tx,
  appt: AppointmentView,
  opts: { notifyCustomer: boolean; byCustomer?: boolean; now?: Date },
): Promise<AppointmentView> {
  const updated = await sql`
    UPDATE appointments SET status = 'cancelled', cancelled_at = now()
    WHERE id = ${appt.id} AND status = 'booked' RETURNING id`;
  if (updated.length === 0) throw new BookingError("already_cancelled", "התור כבר בוטל");

  const s = await getSettings(sql);
  if (opts.notifyCustomer && appt.phone) {
    await send(sql, {
      kind: "cancellation",
      toPhone: appt.phone,
      customerId: appt.customer_id,
      appointmentId: appt.id,
      seenByCustomer: opts.byCustomer ?? false,
      body: `התור שלך ב${s.business_name} ל${formatHebrewDateTime(appt.start, s.time_zone)} בוטל.\nלקביעת תור חדש: ${appUrl()}`,
    });
  }
  await offerFreedSlot(sql, { staffId: appt.staff_id, start: appt.start, end: appt.end, now: opts.now });
  return { ...appt, status: "cancelled" };
}

/** Moves an appointment to a new start time atomically (old slot is freed only if the new one succeeds). */
export async function rescheduleByToken(
  token: string,
  newStart: Date,
  opts: { now?: Date } = {},
  sql: Tx = defaultSql,
): Promise<BookedAppointment> {
  const s = await getSettings(sql);
  const now = opts.now ?? new Date();
  const old = await getAppointmentByToken(sql, token);
  if (!old || old.customer_id === null) throw new BookingError("not_found", "התור לא נמצא");
  if (old.status !== "booked") throw new BookingError("already_cancelled", "התור כבר בוטל");
  if (old.start.getTime() - now.getTime() < s.cancel_cutoff_min * MIN) {
    throw new BookingError("too_late", "כבר מאוחר מדי לשנות את התור. צרו קשר עם הספר.");
  }

  let appt: BookedAppointment;
  try {
    appt = await (sql as typeof defaultSql).begin(async (tx) => {
      await tx`UPDATE appointments SET status = 'cancelled', cancelled_at = now() WHERE id = ${old.id}`;
      return bookInTx(tx, {
        serviceId: old.service_id,
        start: newStart,
        staffId: old.staff_id,
        name: old.customer_name,
        phone: old.phone!,
        customerId: old.customer_id!,
        now,
      });
    });
  } catch (e) {
    if (e instanceof BookingError) throw e;
    mapDbError(e);
  }
  await sendConfirmation(sql, appt.id, "התור שלך עודכן", { seenByCustomer: true });
  await offerFreedSlot(sql, { staffId: old.staff_id, start: old.start, end: old.end, now });
  return appt;
}

// ---------------------------------------------------------------- barber actions

export async function setAppointmentStatus(
  id: number,
  status: "booked" | "no_show" | "completed",
  sql: Tx = defaultSql,
): Promise<void> {
  try {
    await (sql as typeof defaultSql).begin(async (tx) => {
      const [prev] = await tx<{ status: string; customer_id: number | null }[]>`
        SELECT status, customer_id FROM appointments WHERE id = ${id} FOR UPDATE`;
      if (!prev) throw new BookingError("not_found", "התור לא נמצא");
      if (prev.status === "cancelled") throw new BookingError("already_cancelled", "התור כבר בוטל");
      await tx`UPDATE appointments SET status = ${status} WHERE id = ${id}`;
      const delta = (status === "no_show" ? 1 : 0) - (prev.status === "no_show" ? 1 : 0);
      if (delta !== 0 && prev.customer_id) {
        await tx`UPDATE customers SET no_show_count = GREATEST(0, no_show_count + ${delta})
                 WHERE id = ${prev.customer_id}`;
      }
    });
  } catch (e) {
    if (e instanceof BookingError) throw e;
    mapDbError(e);
  }
}

/**
 * Barber books for someone (phone call, walk-in). Bypasses working hours and
 * the slot grid — the barber is in charge — but never allows double-booking.
 */
export async function barberBook(
  input: { serviceId: number; staffId: number; start: Date; name: string; phone?: string },
  sql: Tx = defaultSql,
): Promise<BookedAppointment> {
  const name = input.name.trim();
  if (!name) throw new BookingError("invalid_input", "חסר שם");
  let appt: BookedAppointment;
  try {
    appt = await (sql as typeof defaultSql).begin(async (tx) => {
      const customerId = input.phone?.trim() ? await upsertCustomer(tx, name, input.phone) : null;
      const [service] = await tx<{ duration_min: number }[]>`
        SELECT duration_min FROM services WHERE id = ${input.serviceId}`;
      if (!service) throw new BookingError("invalid_input", "שירות לא קיים");
      const end = new Date(input.start.getTime() + service.duration_min * MIN);
      const token = newToken();
      const [row] = await tx<{ id: number }[]>`
        INSERT INTO appointments (staff_id, service_id, customer_id, guest_name, during, source, manage_token)
        VALUES (${input.staffId}, ${input.serviceId}, ${customerId}, ${customerId ? null : name},
                tstzrange(${input.start}, ${end}), 'barber', ${token})
        RETURNING id`;
      return {
        id: row.id,
        manageToken: token,
        staffId: input.staffId,
        serviceId: input.serviceId,
        customerId,
        start: input.start,
        end,
      };
    });
  } catch (e) {
    if (e instanceof BookingError) throw e;
    mapDbError(e);
  }
  if (appt.customerId) await sendConfirmation(sql, appt.id);
  return appt;
}

// ---------------------------------------------------------------- waitlist

export interface WaitlistInput {
  serviceId: number;
  date: LocalDate;
  fromTime: string; // 'HH:MM'
  toTime: string; // latest acceptable start
  staffId?: number | null;
  name: string;
  phone: string;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function joinWaitlist(input: WaitlistInput, sql: Tx = defaultSql): Promise<{ token: string }> {
  if (!isLocalDate(input.date) || !TIME_RE.test(input.fromTime) || !TIME_RE.test(input.toTime)) {
    throw new BookingError("invalid_input", "פרטים לא תקינים");
  }
  if (input.toTime < input.fromTime) throw new BookingError("invalid_input", "טווח השעות לא תקין");
  const s = await getSettings(sql);

  const { token, phone } = await (sql as typeof defaultSql).begin(async (tx) => {
    const customerId = await upsertCustomer(tx, input.name, input.phone);
    const [row] = await tx<{ token: string; phone: string }[]>`
      INSERT INTO waitlist_entries (customer_id, service_id, staff_id, day, from_time, to_time, token)
      VALUES (${customerId}, ${input.serviceId}, ${input.staffId ?? null}, ${input.date},
              ${input.fromTime}, ${input.toTime}, ${newToken()})
      ON CONFLICT (customer_id, day) WHERE status = 'waiting'
      DO UPDATE SET service_id = EXCLUDED.service_id, staff_id = EXCLUDED.staff_id,
                    from_time = EXCLUDED.from_time, to_time = EXCLUDED.to_time
      RETURNING token, (SELECT phone FROM customers WHERE id = ${customerId}) AS phone`;
    return row;
  });

  const dateLabel = new Intl.DateTimeFormat("he-IL", {
    timeZone: s.time_zone,
    weekday: "long",
    day: "numeric",
    month: "numeric",
  }).format(localToInstant(input.date, "12:00", s.time_zone));
  await send(sql, {
    kind: "waitlist_joined",
    toPhone: phone,
    seenByCustomer: true,
    body: `נרשמת לרשימת ההמתנה ל${dateLabel} בין ${input.fromTime} ל-${input.toTime}. נשלח הודעה ברגע שמתפנה תור.\nלהסרה: ${appUrl()}/w/${token}`,
  });
  return { token };
}

interface WaitlistEntry {
  id: number;
  customer_id: number;
  service_id: number;
  staff_id: number | null;
  day: LocalDate;
  from_time: string;
  to_time: string;
  status: string;
  token: string;
  phone: string;
  name: string;
}

export async function getWaitlistEntry(sql: Tx, token: string): Promise<WaitlistEntry | null> {
  const [e] = await sql<WaitlistEntry[]>`
    SELECT w.id, w.customer_id, w.service_id, w.staff_id, w.day,
           to_char(w.from_time, 'HH24:MI') AS from_time, to_char(w.to_time, 'HH24:MI') AS to_time,
           w.status, w.token, c.phone, c.name
    FROM waitlist_entries w JOIN customers c ON c.id = w.customer_id
    WHERE w.token = ${token}`;
  return e ?? null;
}

export interface WaitlistOffer {
  entryId: number;
  phone: string;
  start: Date;
  staffId: number;
  url: string;
}

/**
 * Called whenever a slot frees up. Every waiting customer whose day/time
 * window and service fit the freed time gets a link at the same moment;
 * the first to tap gets it (the booking itself is atomic).
 */
export async function offerFreedSlot(
  sql: Tx,
  freed: { staffId: number; start: Date; end: Date; now?: Date },
): Promise<WaitlistOffer[]> {
  const s = await getSettings(sql);
  const tz = s.time_zone;
  const date = localDateOf(freed.start, tz);
  const entries = await sql<WaitlistEntry[]>`
    SELECT w.id, w.customer_id, w.service_id, w.staff_id, w.day,
           to_char(w.from_time, 'HH24:MI') AS from_time, to_char(w.to_time, 'HH24:MI') AS to_time,
           w.status, w.token, c.phone, c.name
    FROM waitlist_entries w JOIN customers c ON c.id = w.customer_id
    WHERE w.status = 'waiting' AND w.day = ${date}
      AND (w.staff_id IS NULL OR w.staff_id = ${freed.staffId})
    ORDER BY w.created_at`;

  const offers: WaitlistOffer[] = [];
  for (const e of entries) {
    const slots = await getDaySlots(sql, {
      serviceId: e.service_id,
      staffId: freed.staffId,
      date,
      now: freed.now,
    });
    const slot = slots.find((x) => {
      const t = x.start.getTime();
      const hhmm = localTimeOf(x.start, tz);
      return (
        t >= freed.start.getTime() && t < freed.end.getTime() && hhmm >= e.from_time && hhmm <= e.to_time
      );
    });
    if (!slot) continue;
    const url = `${appUrl()}/w/${e.token}?start=${encodeURIComponent(slot.start.toISOString())}&staff=${freed.staffId}`;
    await sql`UPDATE waitlist_entries SET last_offered_at = now() WHERE id = ${e.id}`;
    await send(sql, {
      kind: "waitlist_offer",
      toPhone: e.phone,
      customerId: e.customer_id,
      body: `התפנה תור ב${s.business_name}! ${formatHebrewDateTime(slot.start, tz)}.\nמי שלוחץ ראשון מקבל: ${url}`,
    });
    offers.push({ entryId: e.id, phone: e.phone, start: slot.start, staffId: freed.staffId, url });
  }
  return offers;
}

/** Waitlisted customer taps the offer link. No form — we already know who they are. */
export async function claimWaitlistOffer(
  token: string,
  start: Date,
  staffId: number,
  opts: { now?: Date } = {},
  sql: Tx = defaultSql,
): Promise<BookedAppointment> {
  const s = await getSettings(sql);
  const entry = await getWaitlistEntry(sql, token);
  if (!entry || entry.status !== "waiting") throw new BookingError("not_found", "ההרשמה לא פעילה");
  if (entry.staff_id && entry.staff_id !== staffId) throw new BookingError("invalid_input", "פרטים לא תקינים");
  if (localDateOf(start, s.time_zone) !== entry.day) throw new BookingError("invalid_input", "פרטים לא תקינים");

  let appt: BookedAppointment;
  try {
    appt = await (sql as typeof defaultSql).begin(async (tx) => {
      const booked = await bookInTx(tx, {
        serviceId: entry.service_id,
        start,
        staffId,
        name: entry.name,
        phone: entry.phone,
        customerId: entry.customer_id,
        source: "waitlist",
        now: opts.now,
      });
      await tx`UPDATE waitlist_entries SET status = 'booked' WHERE id = ${entry.id}`;
      return booked;
    });
  } catch (e) {
    if (e instanceof BookingError && e.code === "slot_unavailable") {
      throw new BookingError("slot_unavailable", "מישהו הקדים אותך 😕 את/ה עדיין ברשימת ההמתנה.");
    }
    if (e instanceof BookingError) throw e;
    mapDbError(e);
  }
  await sendConfirmation(sql, appt.id, "התור נקבע!", { seenByCustomer: true });
  return appt;
}

export async function leaveWaitlist(token: string, sql: Tx = defaultSql): Promise<boolean> {
  const r = await sql`UPDATE waitlist_entries SET status = 'cancelled'
                      WHERE token = ${token} AND status = 'waiting' RETURNING id`;
  return r.length > 0;
}

// ---------------------------------------------------------------- messages & cron

async function sendConfirmation(
  sql: Tx,
  appointmentId: number,
  title = "התור נקבע!",
  opts: { seenByCustomer?: boolean } = {},
) {
  const a = await getAppointmentById(sql, appointmentId);
  if (!a?.phone) return;
  const s = await getSettings(sql);
  await send(sql, {
    kind: "confirmation",
    toPhone: a.phone,
    customerId: a.customer_id,
    appointmentId: a.id,
    seenByCustomer: opts.seenByCustomer ?? false,
    body: `${title} ✂️\n${a.service_name} ב${s.business_name}, ${formatHebrewDateTime(a.start, s.time_zone)}.\nלשינוי או ביטול: ${appUrl()}/m/${a.manage_token}`,
  });
}

/** Sends the day-before reminder for every booked appointment on `date`. Idempotent. */
export async function sendReminders(date: LocalDate, sql: Tx = defaultSql): Promise<number> {
  const s = await getSettings(sql);
  const dayStart = localToInstant(date, "00:00", s.time_zone);
  const dayEnd = localToInstant(addDays(date, 1), "00:00", s.time_zone);
  const due = await sql<{ id: number }[]>`
    UPDATE appointments SET reminder_sent_at = now()
    WHERE status = 'booked' AND reminder_sent_at IS NULL AND customer_id IS NOT NULL
      AND lower(during) >= ${dayStart} AND lower(during) < ${dayEnd}
    RETURNING id`;
  for (const { id } of due) {
    const a = await getAppointmentById(sql, id);
    if (!a?.phone) continue;
    await send(sql, {
      kind: "reminder",
      toPhone: a.phone,
      customerId: a.customer_id,
      appointmentId: a.id,
      body: reminderText(a, s, localToInstant(addDays(date, -1), "12:00", s.time_zone)),
    });
  }
  return due.length;
}

/** The reminder message, worded "today"/"tomorrow" relative to `now`. */
export function reminderText(
  a: Pick<AppointmentView, "start" | "manage_token">,
  s: Pick<Settings, "business_name" | "time_zone">,
  now = new Date(),
): string {
  const day = localDateOf(a.start, s.time_zone);
  const today = localDateOf(now, s.time_zone);
  const when = day === today ? "היום " : day === addDays(today, 1) ? "מחר " : "";
  return (
    `תזכורת: ${when}יש לך תור ב${s.business_name}, ${formatHebrewDateTime(a.start, s.time_zone)} ✂️\n` +
    `לא מגיע/ה? בטל/י כאן כדי לפנות את התור למישהו אחר: ${appUrl()}/m/${a.manage_token}`
  );
}

/**
 * The barber sent a reminder by hand (WhatsApp chip on the agenda).
 * Logs it and stops the evening run from queueing a second one.
 */
export async function markReminded(id: number, body: string, sql: Tx = defaultSql): Promise<void> {
  const [a] = await sql<{ customer_id: number | null; phone: string | null }[]>`
    UPDATE appointments a SET reminder_sent_at = coalesce(a.reminder_sent_at, now())
    FROM customers c
    WHERE a.id = ${id} AND a.status = 'booked' AND c.id = a.customer_id
    RETURNING a.customer_id, c.phone`;
  if (!a?.phone) return;
  await sql`UPDATE notifications SET status = 'sent'
            WHERE appointment_id = ${id} AND kind = 'reminder' AND status = 'pending'`;
  await sql`INSERT INTO notifications (customer_id, appointment_id, kind, channel, to_phone, body, status)
            VALUES (${a.customer_id}, ${id}, 'reminder', 'wa_link', ${a.phone}, ${body}, 'sent')`;
}

export async function expireWaitlist(now = new Date(), sql: Tx = defaultSql): Promise<number> {
  const s = await getSettings(sql);
  const today = localDateOf(now, s.time_zone);
  const r = await sql`UPDATE waitlist_entries SET status = 'expired'
                      WHERE status = 'waiting' AND day < ${today} RETURNING id`;
  return r.length;
}

// ---------------------------------------------------------------- outbox (wa_link)

export interface OutboxItem {
  id: number;
  kind: string;
  to_phone: string;
  body: string;
  customer_name: string | null;
  created_at: Date;
}

/** Messages waiting for the barber to send by hand. Older than 3 days is stale. */
export async function getOutbox(sql: Tx = defaultSql): Promise<OutboxItem[]> {
  return sql<OutboxItem[]>`
    SELECT n.id, n.kind, n.to_phone, n.body, c.name AS customer_name, n.created_at
    FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id
    WHERE n.status = 'pending' AND n.created_at > now() - interval '3 days'
    ORDER BY n.created_at, n.id`;
}

export async function markNotification(
  id: number,
  status: "sent" | "skipped",
  sql: Tx = defaultSql,
): Promise<void> {
  await sql`UPDATE notifications SET status = ${status} WHERE id = ${id} AND status = 'pending'`;
}
