import { describe, expect, it } from "vitest";
import { computeSlots, mergeIntervals, subtractIntervals } from "@/lib/availability";
import { displayPhone, normalizeIsraeliPhone } from "@/lib/phone";
import { addDays, localDateOf, localTimeOf, localToInstant, weekdayOf } from "@/lib/time";

const M = 60_000;
const h = (hh: number, mm = 0) => (hh * 60 + mm) * M;

describe("intervals", () => {
  it("merges overlapping and adjacent", () => {
    expect(mergeIntervals([{ start: 5, end: 10 }, { start: 0, end: 5 }, { start: 20, end: 30 }])).toEqual([
      { start: 0, end: 10 },
      { start: 20, end: 30 },
    ]);
  });
  it("subtracts busy blocks", () => {
    expect(subtractIntervals({ start: 0, end: 100 }, [{ start: 10, end: 20 }, { start: 90, end: 200 }])).toEqual([
      { start: 0, end: 10 },
      { start: 20, end: 90 },
    ]);
  });
});

describe("computeSlots", () => {
  const base = { stepMin: 15, earliest: 0 };

  it("fills a free block on the step grid, respecting duration", () => {
    const slots = computeSlots({ ...base, workBlocks: [{ start: h(9), end: h(10) }], busy: [], durationMin: 30 });
    expect(slots).toEqual([h(9), h(9, 15), h(9, 30)]);
  });

  it("offers a slot exactly when an off-grid appointment ends", () => {
    const slots = computeSlots({
      ...base,
      workBlocks: [{ start: h(9), end: h(11) }],
      busy: [{ start: h(9), end: h(9, 20) }],
      durationMin: 30,
    });
    expect(slots[0]).toBe(h(9, 20));
    expect(slots).toContain(h(9, 30));
    expect(slots).not.toContain(h(9));
  });

  it("never overlaps busy time", () => {
    const busy = [{ start: h(10), end: h(10, 30) }];
    const slots = computeSlots({ ...base, workBlocks: [{ start: h(9), end: h(12) }], busy, durationMin: 30 });
    for (const s of slots) expect(s + 30 * M <= h(10) || s >= h(10, 30)).toBe(true);
    expect(slots).toContain(h(9, 30));
    expect(slots).not.toContain(h(9, 45));
  });

  it("respects the earliest bookable time and aligns to the grid", () => {
    const slots = computeSlots({
      ...base,
      earliest: h(9, 7),
      workBlocks: [{ start: h(9), end: h(10) }],
      busy: [],
      durationMin: 15,
    });
    expect(slots[0]).toBe(h(9, 15));
  });

  it("returns nothing when the service doesn't fit", () => {
    expect(computeSlots({ ...base, workBlocks: [{ start: h(9), end: h(9, 20) }], busy: [], durationMin: 30 })).toEqual([]);
  });
});

describe("time", () => {
  it("converts Jerusalem wall clock in winter (UTC+2) and summer (UTC+3)", () => {
    expect(localToInstant("2026-12-06", "09:00", "Asia/Jerusalem").toISOString()).toBe("2026-12-06T07:00:00.000Z");
    expect(localToInstant("2027-07-01", "09:00", "Asia/Jerusalem").toISOString()).toBe("2027-07-01T06:00:00.000Z");
  });
  it("round-trips local date/time", () => {
    const d = localToInstant("2026-12-31", "23:45", "Asia/Jerusalem");
    expect(localDateOf(d, "Asia/Jerusalem")).toBe("2026-12-31");
    expect(localTimeOf(d, "Asia/Jerusalem")).toBe("23:45");
  });
  it("weekday and date math", () => {
    expect(weekdayOf("2026-12-06")).toBe(0); // Sunday
    expect(weekdayOf("2026-12-12")).toBe(6); // Saturday
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("phone", () => {
  it.each([
    ["050-123-4567", "+972501234567"],
    ["0501234567", "+972501234567"],
    ["+972 50 123 4567", "+972501234567"],
    ["972501234567", "+972501234567"],
    ["+972 050 1234567", "+972501234567"],
    ["03-1234567", "+97231234567"],
  ])("normalizes %s", (input, out) => expect(normalizeIsraeliPhone(input)).toBe(out));

  it.each(["", "12345", "050123", "+1 415 555 1234", "0601234567"])("rejects %s", (input) =>
    expect(normalizeIsraeliPhone(input)).toBeNull(),
  );

  it("displays", () => expect(displayPhone("+972501234567")).toBe("050-1234567"));
});
