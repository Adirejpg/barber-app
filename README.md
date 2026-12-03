# Barber app

Appointment booking for a barbershop: customers book, cancel and reschedule from a
link (no app, no account), join a waitlist that fills cancellations automatically,
and get confirmations and day-before reminders. The barber manages his day from
his phone.

See [CLAUDE.md](CLAUDE.md) for architecture and domain rules.

## Run locally

```bash
cp .env.example .env.local        # set DATABASE_URL, ADMIN_PIN, SESSION_SECRET
npm install
npm run db:migrate && npm run db:seed
npm run dev
```

- Booking: http://localhost:3000
- Barber: http://localhost:3000/admin
- Messages are printed to the server log while `NOTIFY_PROVIDER=console`.

## Tests

```bash
createdb barber_test   # once
npm test
```

## Deploy (Vercel)

1. Create a Postgres database (Neon or Supabase) and run `npm run db:migrate` against it.
2. Import the repo in Vercel and set `DATABASE_URL`, `ADMIN_PIN`, `SESSION_SECRET`,
   `APP_URL`, `CRON_SECRET`, `NOTIFY_PROVIDER`.
3. The daily cron (`vercel.json`) sends tomorrow's reminders at 16:00 UTC (18:00/19:00 Israel time).
