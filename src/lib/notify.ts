import type { Tx } from "./db";

/**
 * Outbound customer messages. Every message is also logged to the
 * `notifications` table, which doubles as an audit trail for the barber.
 *
 * Providers:
 *  - console: prints to the server log (development)
 *  - whatsapp: TODO — WhatsApp Cloud API with pre-approved templates
 */
export interface Message {
  kind: "confirmation" | "reminder" | "cancellation" | "waitlist_offer" | "waitlist_joined";
  toPhone: string;
  body: string;
  customerId?: number | null;
  appointmentId?: number | null;
}

type Provider = (m: Message) => Promise<void>;

const providers: Record<string, Provider> = {
  console: async (m) => {
    if (process.env.NODE_ENV !== "test") console.log(`[notify:${m.kind}] -> ${m.toPhone}\n${m.body}\n`);
  },
};

export function appUrl(): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = process.env.APP_URL ?? (vercel ? `https://${vercel}` : "http://localhost:3000");
  return url.replace(/\/$/, "");
}

export async function send(sql: Tx, m: Message): Promise<void> {
  const channel = process.env.NOTIFY_PROVIDER ?? "console";
  const provider = providers[channel];
  let status = "sent";
  if (!provider) {
    status = "failed";
    console.error(`notify: unknown provider "${channel}"`);
  } else {
    try {
      await provider(m);
    } catch (e) {
      status = "failed";
      console.error("notify: send failed", e);
    }
  }
  // A failed message must never break a booking; it is logged and can be retried.
  await sql`
    INSERT INTO notifications (customer_id, appointment_id, kind, channel, to_phone, body, status)
    VALUES (${m.customerId ?? null}, ${m.appointmentId ?? null}, ${m.kind}, ${channel},
            ${m.toPhone}, ${m.body}, ${status})`;
}
