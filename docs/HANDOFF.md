# Context handoff: Barber appointment app

Carried over from the original planning chat so the context lives with the code.
`CLAUDE.md` holds the architecture and domain rules; this file holds the *why* and the roadmap.

## Goal
An app for the barber to manage customers, appointments and cancellations.

## Requirements
- Customers book themselves.
- Waitlist: when someone cancels, waiting customers are offered the slot.
- One barber today, must support 2+.
- **No payments** until explicitly decided otherwise. Prices are shown only.
- **Top priority: frictionless** for customers and for the barber. When in doubt, fewer taps over more features.

## Decisions
- **No native app.** Web link (Instagram bio, WhatsApp, QR at the shop). No install, account or password; the phone number is the identity. The barber uses the same site as a PWA.
- **Customer flow:** service → time → name + phone → done. Returning customers skip details (localStorage). Every message carries a personal link to cancel, reschedule or add to calendar.
- **Waitlist:** customer picks a day + time window. A freed slot is messaged to all matching waiters at once; first tap wins (atomic), others get "already taken" and stay listed.
- **Notifications:** WhatsApp Cloud API (pre-approved templates), SMS fallback. Currently a `console` provider.
- **Stack:** Next.js 15 (App Router, server actions), TypeScript, Postgres via `postgres`, plain SQL migrations, plain CSS. Deploy: Vercel + Neon (or Supabase), Vercel Cron for daily reminders.
- **UI:** Hebrew, RTL, mobile-first. Bottle-green + brass palette, Secular One + Assistant via @fontsource, big slot "shop board".

## Defaults
15-min slot step, 21 days horizon, 30 min minimum notice, no customer cancel within 60 min.
Seed: 1 barber, 4 services, Sun–Thu 09–13 & 14–20, Fri 08:30–14, Sat closed.

## Roadmap (next)
1. Test deploy to Vercel + Neon (create Neon via Vercel Storage so `DATABASE_URL` never goes through chat).
2. WhatsApp Cloud API provider in `src/lib/notify.ts` + SMS fallback. Start Meta template approval early (takes days).
3. Phone verification (OTP) on first booking.
4. Admin screens: services, working hours, time off/holidays (Israeli holidays, short Fridays), customer notes.
5. Reminder reply buttons (confirm/cancel) via WhatsApp webhook.
6. Rate limiting on login and public actions; admin PIN 6+ digits.

## Local setup (Linux/WSL)
Known issues hit: port 5432 taken by a system Postgres, Node 18 too old (needs 22), `DATABASE_URL is not set` (fixed in a289757).

```bash
git pull
nvm install 22 && nvm use 22
docker rm -f barber-db
docker run -d --name barber-db -e POSTGRES_USER=barber -e POSTGRES_PASSWORD=barber -e POSTGRES_DB=barber -p 5433:5432 postgres:16
cp .env.example .env.local   # set ADMIN_PIN, SESSION_SECRET (16+ chars)
rm -rf node_modules && npm install
npm run db:migrate && npm run db:seed && npm run dev
```
Booking: http://localhost:3000 · Barber: http://localhost:3000/admin · Messages print in the `npm run dev` terminal.

Status at handoff: unknown whether the local setup works on the user's laptop.
