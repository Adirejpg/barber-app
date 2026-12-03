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
- **Notifications:** for now the free `wa_link` mode: messages queue in the barber's outbox on /admin and he sends each with one tap from his own WhatsApp. Later: WhatsApp Cloud API (about $0.005/message in Israel, about $10/mo), SMS fallback.
- **Stack:** Next.js 15 (App Router, server actions), TypeScript, Postgres via `postgres`, plain SQL migrations, plain CSS. Deploy: Vercel + Neon (or Supabase), Vercel Cron for daily reminders.
- **UI:** Hebrew, RTL, mobile-first. Bottle-green + brass palette, Secular One + Assistant via @fontsource, big slot "shop board".

## Defaults
15-min slot step, 21 days horizon, 30 min minimum notice, no customer cancel within 60 min.
Seed: 1 barber, 4 services, Sun–Thu 09–13 & 14–20, Fri 08:30–14, Sat closed.

## Deployed (test, free plans)
- https://barber-app-adire4800-3523.vercel.app (barber: /admin). Vercel Hobby + Neon free (Frankfurt). Every push to `main` deploys.
- Migrations + seed run on each Vercel build (`vercel-build` script); both are idempotent.
- Going live with real customers counts as commercial use: Vercel Pro ($20/mo) or a small VPS (~$5/mo).

## Roadmap (next)
1. WhatsApp Cloud API provider in `src/lib/notify.ts` + SMS fallback. Start Meta template approval early (takes days).
2. Phone verification (OTP) on first booking.
3. Admin screens: services, working hours, time off/holidays (Israeli holidays, short Fridays), customer notes.
4. Reminder reply buttons (confirm/cancel) via WhatsApp webhook.
5. Rate limiting on login and public actions; admin PIN 6+ digits.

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
