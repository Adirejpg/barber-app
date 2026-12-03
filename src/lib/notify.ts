import type { Tx } from "./db";

/**
 * Outbound customer messages. Every message is also logged to the
 * `notifications` table, which doubles as an audit trail for the barber.
 *
 * Providers:
 *  - console: prints to the server log (development)
 *  - wa_link: free, manual. Messages wait in the barber's outbox on /admin and
 *    are sent from his own WhatsApp with one tap (wa.me link with the text filled in).
 *    Messages the customer already saw on screen are logged as "skipped".
 *  - whatsapp: TODO — WhatsApp Cloud API with pre-approved templates
 */
export interface Message {
  kind: "confirmation" | "reminder" | "cancellation" | "waitlist_offer" | "waitlist_joined";
  toPhone: string;
  body: string;
  customerId?: number | null;
  appointmentId?: number | null;
  /** The customer triggered this and already saw the result on screen. */
  seenByCustomer?: boolean;
}

export type NotificationStatus = "sent" | "failed" | "pending" | "skipped";

/** Returns the status to log; throwing means "failed". */
type Provider = (m: Message) => Promise<NotificationStatus>;

const providers: Record<string, Provider> = {
  console: async (m) => {
    if (process.env.NODE_ENV !== "test") console.log(`[notify:${m.kind}] -> ${m.toPhone}\n${m.body}\n`);
    return "sent";
  },
  wa_link: async (m) => (m.seenByCustomer ? "skipped" : "pending"),
};

/** wa.me link that opens WhatsApp with the message already typed. */
export function waLink(phone: string, body?: string): string {
  const base = `https://wa.me/${phone.replace(/\D/g, "")}`;
  return body ? `${base}?text=${encodeURIComponent(body)}` : base;
}

export function appUrl(): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = process.env.APP_URL ?? (vercel ? `https://${vercel}` : "http://localhost:3000");
  return url.replace(/\/$/, "");
}

export async function send(sql: Tx, m: Message): Promise<void> {
  const channel = process.env.NOTIFY_PROVIDER ?? "console";
  const provider = providers[channel];
  let status: NotificationStatus = "sent";
  if (!provider) {
    status = "failed";
    console.error(`notify: unknown provider "${channel}"`);
  } else {
    try {
      status = await provider(m);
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
