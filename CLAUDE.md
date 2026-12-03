# Barber app — project guide

Booking app for a neighborhood barbershop in Israel. Customers book through a
public link (no app install, no account). The barber runs his day from `/admin`,
installed as a PWA on his phone.

## Guiding principle: frictionless
- Customer: service → time → name/phone → done. Returning customers skip the
  form (saved in localStorage). Every message carries a link to manage the booking.
- Barber: everything one tap from the today view. Never make him fill a form
  that the system could fill.
- When choosing between "more features" and "fewer taps", pick fewer taps.

## Stack
- Next.js 15 (App Router, server actions), TypeScript, plain CSS (`src/app/globals.css`)
- Postgres via `postgres` (porsager). Plain SQL migrations in `db/migrations/`.
- Deploy target: Vercel + Neon/Supabase. Daily cron in `vercel.json`.
- Hebrew, RTL (`<html dir="rtl">`). Fonts self-hosted via @fontsource.

## Commands
```
npm run dev          # local dev on :3000 (needs .env.local, see .env.example)
npm test             # vitest; uses TEST_DATABASE_URL (default barber_test), schema rebuilt each run
npm run typecheck
npm run build
npm run db:migrate   # applies db/migrations/*.sql in order (forward-only)
npm run db:seed      # one barber, 4 services, Sun–Thu 9–13 & 14–20, Fri 8:30–14
```

## Domain rules (do not break)
- **Time**: store `timestamptz`; the business zone is `settings.time_zone`
  (Asia/Jerusalem). Convert wall-clock ↔ instant only through `src/lib/time.ts`.
  Never use the server's local zone.
- **No double-booking** is enforced by the DB: `appointments.no_overlap`
  exclusion constraint on `(staff_id, during)` where `status = 'booked'`.
  Map Postgres `23P01` to `BookingError("slot_unavailable")`.
- **Multi-barber ready**: everything is keyed by `staff_id`. With one active
  barber the UI hides the barber picker; "any barber" balances by daily load.
- Working hours are wall-clock blocks per weekday; several blocks = breaks.
  Time off is a `tstzrange` in `time_off`.
- Slots: grid of `slot_step_min` from block start, plus a slot right where a
  gap opens (so off-grid service lengths don't leave dead gaps).
- Customers can cancel/reschedule via `/m/[token]` until `cancel_cutoff_min`
  before; the barber has no cutoff. Reschedule is atomic (old freed only if new succeeds).
- **Waitlist**: one active entry per customer per day. When a slot frees,
  *every* matching entry is messaged at once; first to claim wins (atomic
  booking). Losers stay on the list.
- Barber bookings (`barberBook`) may ignore hours/grid but never the overlap constraint.
- Phone numbers are normalized to E.164 (`+972…`) by `src/lib/phone.ts`; phone is the customer identity.
- **No payments** in the app until the owner says otherwise. Prices are display-only.
- Every outbound message goes through `src/lib/notify.ts` and is logged in `notifications`.
  A failed send must never fail a booking.
- `NOTIFY_PROVIDER=wa_link` (free, used in production for now): messages are logged as
  `pending` and shown in the barber's outbox at the top of `/admin`; one tap opens his own
  WhatsApp with the text filled in (wa.me) and marks it `sent`. Messages the customer
  triggered and already saw on screen (`seenByCustomer`) are logged as `skipped`.
  Each upcoming booking on the agenda also has a "send reminder" chip that opens WhatsApp
  with `reminderText()` typed in; tapping it calls `markReminded()` so the evening cron
  won't queue a second reminder.

## Layout
- `src/lib/availability.ts` — pure slot math (unit-tested)
- `src/lib/scheduling.ts` — all booking/waitlist/reminder logic (DB-tested)
- `src/app/page.tsx` + `booking-flow.tsx` — customer booking
- `src/app/m/[token]` manage booking · `src/app/w/[token]` waitlist / claim offer
- `src/app/admin` — barber today view (PIN → signed cookie, `src/lib/auth.ts`)
- `src/app/api/availability` — whole horizon in one response
- `src/app/api/cron/daily` — reminders for tomorrow + expire waitlist (Bearer `CRON_SECRET`)

## Not done yet (next steps)
- WhatsApp Cloud API provider in `notify.ts` (templates need Meta approval) + SMS fallback;
  switching is just `NOTIFY_PROVIDER=whatsapp` once built (wa_link is the free stopgap)
- OTP verification of the phone number on first booking
- Admin screens for services, working hours, time off, holidays, customer notes
- Reminder reply buttons (confirm/cancel) via WhatsApp webhook
- Rate limiting on login and public actions
