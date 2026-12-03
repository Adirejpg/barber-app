import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BookingError,
  barberBook,
  bookAppointment,
  cancelById,
  cancelByToken,
  claimWaitlistOffer,
  getAgenda,
  getDaySlots,
  getOutbox,
  getWaitlistEntry,
  joinWaitlist,
  markNotification,
  markReminded,
  reminderText,
  rescheduleByToken,
  sendReminders,
  setAppointmentStatus,
} from "@/lib/scheduling";
import { waLink } from "@/lib/notify";
import { MONDAY, NOW, SATURDAY, SUNDAY, at, beforeEach, hhmm, resetDb, sql, useDb, type Fixture } from "./helpers";

useDb();

let fx: Fixture & { barberIds: number[] };
beforeEach(async () => {
  fx = await resetDb();
});

const book = (start: Date, phone = "0501111111", name = "דני", serviceId = fx.haircut) =>
  bookAppointment({ serviceId, start, name, phone, now: NOW });

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(BookingError);
  await p.catch((e: BookingError) => expect(e.code).toBe(code));
}

describe("availability", () => {
  it("follows working hours, lunch break and closed Saturday", async () => {
    const slots = (await getDaySlots(sql, { serviceId: fx.haircut, date: MONDAY, now: NOW })).map((s) => hhmm(s.start));
    expect(slots[0]).toBe("09:00");
    expect(slots).toContain("12:30");
    expect(slots).not.toContain("12:45"); // would run into lunch
    expect(slots).not.toContain("13:30");
    expect(slots).toContain("14:00");
    expect(slots.at(-1)).toBe("19:30");
    expect(await getDaySlots(sql, { serviceId: fx.haircut, date: SATURDAY, now: NOW })).toEqual([]);
  });

  it("applies minimum notice on today", async () => {
    const now = at(SUNDAY, "10:05");
    const slots = (await getDaySlots(sql, { serviceId: fx.haircut, date: SUNDAY, now })).map((s) => hhmm(s.start));
    expect(slots[0]).toBe("10:45"); // 10:05 + 30 min notice, next grid point
  });

  it("excludes time off", async () => {
    await sql`INSERT INTO time_off (staff_id, during)
              VALUES (${fx.barberId}, tstzrange(${at(MONDAY, "09:00")}, ${at(MONDAY, "11:00")}))`;
    const slots = (await getDaySlots(sql, { serviceId: fx.haircut, date: MONDAY, now: NOW })).map((s) => hhmm(s.start));
    expect(slots[0]).toBe("11:00");
  });

  it("returns nothing beyond the booking horizon", async () => {
    expect(await getDaySlots(sql, { serviceId: fx.haircut, date: "2027-02-01", now: NOW })).toEqual([]);
  });
});

describe("booking", () => {
  it("books a slot, removes it from availability and logs a confirmation", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    expect(appt.manageToken).toHaveLength(22);
    const slots = (await getDaySlots(sql, { serviceId: fx.haircut, date: MONDAY, now: NOW })).map((s) => hhmm(s.start));
    expect(slots).not.toContain("10:00");
    expect(slots).not.toContain("09:45");
    expect(slots).toContain("10:30");
    const [n] = await sql`SELECT kind, to_phone FROM notifications`;
    expect(n).toMatchObject({ kind: "confirmation", to_phone: "+972501111111" });
  });

  it("refuses a slot that is taken or off-schedule", async () => {
    await book(at(MONDAY, "10:00"));
    await expectCode(book(at(MONDAY, "10:15"), "0502222222"), "slot_unavailable");
    await expectCode(book(at(MONDAY, "13:15"), "0502222222"), "slot_unavailable"); // lunch
    await expectCode(book(at(MONDAY, "10:07"), "0502222222"), "slot_unavailable"); // off grid
  });

  it("only one of two simultaneous bookings for the same slot wins", async () => {
    const results = await Promise.allSettled([
      book(at(MONDAY, "11:00"), "0501111111"),
      book(at(MONDAY, "11:00"), "0502222222"),
      book(at(MONDAY, "11:00"), "0503333333"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM appointments WHERE status = 'booked'`;
    expect(n).toBe(1);
  });

  it("validates phone and name", async () => {
    await expectCode(book(at(MONDAY, "10:00"), "123"), "invalid_input");
    await expectCode(book(at(MONDAY, "10:00"), "0501111111", "  "), "invalid_input");
  });

  it("reuses the customer record by phone", async () => {
    await book(at(MONDAY, "10:00"), "050-111-1111", "דני");
    await book(at(MONDAY, "15:00"), "+972501111111", "דניאל");
    const rows = await sql`SELECT name FROM customers`;
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("דניאל");
  });

  it("stops a customer from double-booking themselves", async () => {
    await book(at(MONDAY, "10:00"));
    fx = { ...fx };
    // second barber would be free, but same customer overlaps
    const [b2] = await sql`INSERT INTO staff (name) VALUES ('שני') RETURNING id`;
    await sql`INSERT INTO staff_services VALUES (${b2.id}, ${fx.haircut})`;
    await sql`INSERT INTO working_hours (staff_id, weekday, start_time, end_time) VALUES (${b2.id}, 1, '09:00', '13:00')`;
    await expectCode(book(at(MONDAY, "10:00")), "customer_overlap");
  });
});

describe("multiple barbers", () => {
  it("'any barber' spreads bookings and fills both chairs", async () => {
    fx = await resetDb({ barbers: 2 });
    const a = await book(at(MONDAY, "10:00"), "0501111111");
    const b = await book(at(MONDAY, "10:00"), "0502222222");
    expect(new Set([a.staffId, b.staffId]).size).toBe(2);
    await expectCode(book(at(MONDAY, "10:00"), "0503333333"), "slot_unavailable");
  });
});

describe("cancel & reschedule", () => {
  it("customer cancels with the link; slot comes back", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    await cancelByToken(appt.manageToken, { now: NOW });
    const slots = (await getDaySlots(sql, { serviceId: fx.haircut, date: MONDAY, now: NOW })).map((s) => hhmm(s.start));
    expect(slots).toContain("10:00");
    await expectCode(cancelByToken(appt.manageToken, { now: NOW }), "already_cancelled");
  });

  it("enforces the cancellation cutoff for customers but not for the barber", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    await expectCode(cancelByToken(appt.manageToken, { now: at(MONDAY, "09:30") }), "too_late");
    await cancelById(appt.id, { now: at(MONDAY, "09:30") });
  });

  it("reschedules atomically, including to an overlapping time", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    const moved = await rescheduleByToken(appt.manageToken, at(MONDAY, "10:15"), { now: NOW });
    expect(hhmm(moved.start)).toBe("10:15");
    const rows = await sql`SELECT status FROM appointments ORDER BY id`;
    expect(rows.map((r) => r.status)).toEqual(["cancelled", "booked"]);
  });

  it("failed reschedule keeps the original appointment", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    await book(at(MONDAY, "11:00"), "0502222222");
    await expectCode(rescheduleByToken(appt.manageToken, at(MONDAY, "11:00"), { now: NOW }), "slot_unavailable");
    const [row] = await sql`SELECT status FROM appointments WHERE id = ${appt.id}`;
    expect(row.status).toBe("booked");
  });
});

describe("waitlist", () => {
  it("offers a freed slot to everyone matching; first tap wins, others stay on the list", async () => {
    const a = await book(at(MONDAY, "10:00"), "0501111111");
    const b = await joinWaitlist({
      serviceId: fx.haircut, date: MONDAY, fromTime: "09:30", toTime: "11:00", name: "בני", phone: "0502222222",
    });
    const c = await joinWaitlist({
      serviceId: fx.haircut, date: MONDAY, fromTime: "10:00", toTime: "10:00", name: "גדי", phone: "0503333333",
    });
    const d = await joinWaitlist({
      serviceId: fx.haircut, date: MONDAY, fromTime: "15:00", toTime: "18:00", name: "דוד", phone: "0504444444",
    });

    await cancelByToken(a.manageToken, { now: NOW });
    const offers = await sql`SELECT to_phone, body FROM notifications WHERE kind = 'waitlist_offer' ORDER BY id`;
    expect(offers.map((o) => o.to_phone)).toEqual(["+972502222222", "+972503333333"]); // not דוד (wrong window)

    const won = await claimWaitlistOffer(c.token, at(MONDAY, "10:00"), fx.barberId, { now: NOW });
    expect(won.customerId).not.toBeNull();
    expect((await getWaitlistEntry(sql, c.token))!.status).toBe("booked");

    await expectCode(claimWaitlistOffer(b.token, at(MONDAY, "10:00"), fx.barberId, { now: NOW }), "slot_unavailable");
    expect((await getWaitlistEntry(sql, b.token))!.status).toBe("waiting");
    expect((await getWaitlistEntry(sql, d.token))!.status).toBe("waiting");
  });

  it("one active entry per customer per day (re-joining updates it)", async () => {
    const one = await joinWaitlist({ serviceId: fx.haircut, date: MONDAY, fromTime: "09:00", toTime: "10:00", name: "א", phone: "0501111111" });
    const two = await joinWaitlist({ serviceId: fx.beard, date: MONDAY, fromTime: "12:00", toTime: "13:00", name: "א", phone: "0501111111" });
    expect(two.token).toBe(one.token);
    const rows = await sql`SELECT service_id FROM waitlist_entries`;
    expect(rows).toEqual([{ service_id: fx.beard }]);
  });
});

describe("barber tools", () => {
  it("books walk-ins outside the grid but never double-books", async () => {
    await barberBook({ serviceId: fx.haircut, staffId: fx.barberId, start: at(MONDAY, "13:10"), name: "מזדמן" });
    await expectCode(
      barberBook({ serviceId: fx.haircut, staffId: fx.barberId, start: at(MONDAY, "13:20"), name: "עוד אחד" }),
      "slot_unavailable",
    );
    const agenda = await getAgenda(sql, MONDAY);
    expect(agenda.map((a) => a.customer_name)).toEqual(["מזדמן"]);
  });

  it("tracks no-shows reversibly", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    await setAppointmentStatus(appt.id, "no_show");
    await setAppointmentStatus(appt.id, "no_show");
    let [c] = await sql`SELECT no_show_count FROM customers`;
    expect(c.no_show_count).toBe(1);
    await setAppointmentStatus(appt.id, "completed");
    [c] = await sql`SELECT no_show_count FROM customers`;
    expect(c.no_show_count).toBe(0);
  });

  it("sends reminders once", async () => {
    await book(at(MONDAY, "10:00"), "0501111111");
    await book(at(MONDAY, "15:00"), "0502222222");
    expect(await sendReminders(MONDAY)).toBe(2);
    expect(await sendReminders(MONDAY)).toBe(0);
  });
});

describe("wa_link outbox (manual WhatsApp)", () => {
  beforeEach(() => {
    vi.stubEnv("NOTIFY_PROVIDER", "wa_link");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const statuses = async () =>
    Object.fromEntries(
      (await sql<{ kind: string; status: string }[]>`SELECT kind, status FROM notifications ORDER BY id`).map(
        (r, i) => [`${i}:${r.kind}`, r.status],
      ),
    );

  it("skips what the customer saw on screen, queues what the barber must send", async () => {
    const a = await book(at(MONDAY, "10:00"), "0501111111"); // customer books: skipped
    await joinWaitlist({ serviceId: fx.haircut, date: MONDAY, fromTime: "09:00", toTime: "11:00", name: "בני", phone: "0502222222" }); // skipped
    await cancelByToken(a.manageToken, { now: NOW }); // customer cancels: skipped; offer to בני: pending
    const b = await book(at(MONDAY, "15:00"), "0503333333");
    await cancelById(b.id); // barber cancels: pending
    await barberBook({ serviceId: fx.haircut, staffId: fx.barberId, start: at(MONDAY, "17:00"), name: "טל", phone: "0504444444" }); // pending
    await sendReminders(MONDAY); // pending

    expect(await statuses()).toEqual({
      "0:confirmation": "skipped",
      "1:waitlist_joined": "skipped",
      "2:cancellation": "skipped",
      "3:waitlist_offer": "pending",
      "4:confirmation": "skipped",
      "5:cancellation": "pending",
      "6:confirmation": "pending",
      "7:reminder": "pending",
    });

    const outbox = await getOutbox();
    expect(outbox.map((m) => m.kind)).toEqual(["waitlist_offer", "cancellation", "confirmation", "reminder"]);
    expect(outbox[0].customer_name).toBe("בני");

    await markNotification(outbox[0].id, "sent");
    await markNotification(outbox[1].id, "skipped");
    expect((await getOutbox()).map((m) => m.kind)).toEqual(["confirmation", "reminder"]);
  });

  it("builds a wa.me link with the text filled in", () => {
    expect(waLink("+972501234567", "שלום\nתור מחר")).toBe(
      "https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D%0A%D7%AA%D7%95%D7%A8%20%D7%9E%D7%97%D7%A8",
    );
  });
});

describe("manual reminders", () => {
  it("words the reminder relative to today and links to the booking", async () => {
    const appt = await book(at(MONDAY, "10:00"));
    const [a] = await getAgenda(sql, MONDAY);
    const s = { business_name: "המספרה", time_zone: "Asia/Jerusalem" };
    expect(reminderText(a, s, NOW)).toMatch(/^תזכורת: מחר יש לך תור בהמספרה, /);
    expect(reminderText(a, s, at(MONDAY, "08:00"))).toMatch(/^תזכורת: היום יש לך תור/);
    expect(reminderText(a, s, at("2026-12-04", "08:00"))).toMatch(/^תזכורת: יש לך תור/);
    expect(reminderText(a, s, NOW)).toContain(`/m/${appt.manageToken}`);
  });

  it("a reminder sent by hand stops the evening run from sending another", async () => {
    vi.stubEnv("NOTIFY_PROVIDER", "wa_link");
    try {
      const a = await book(at(MONDAY, "10:00"), "0501111111");
      await book(at(MONDAY, "15:00"), "0502222222");
      await markReminded(a.id, "תזכורת");
      expect(await sendReminders(MONDAY)).toBe(1); // only the other customer
      const rows = await sql`SELECT to_phone, status FROM notifications WHERE kind = 'reminder' ORDER BY id`;
      expect(rows).toEqual([
        { to_phone: "+972501111111", status: "sent" },
        { to_phone: "+972502222222", status: "pending" },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
