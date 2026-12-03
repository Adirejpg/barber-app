/**
 * Normalizes an Israeli phone number to E.164 (+972XXXXXXXXX).
 * Accepts "050-123-4567", "0501234567", "+972 50 123 4567", "972501234567".
 * Returns null when the input doesn't look like a valid Israeli number.
 */
export function normalizeIsraeliPhone(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  let national: string;
  if (digits.startsWith("972")) national = digits.slice(3);
  else if (digits.startsWith("0")) national = digits.slice(1);
  else return null;
  if (national.startsWith("0")) national = national.slice(1); // "+972 050..." typo
  // Mobile: 5X + 7 digits (9 total). Landline: 2/3/4/8/9 + 7 digits (8 total). VoIP 7X: 9 total.
  if (/^5\d{8}$/.test(national) || /^7\d{8}$/.test(national) || /^[23489]\d{7}$/.test(national)) {
    return `+972${national}`;
  }
  return null;
}

/** "+972501234567" -> "050-1234567" for display. */
export function displayPhone(e164: string): string {
  if (!e164.startsWith("+972")) return e164;
  const n = "0" + e164.slice(4);
  return n.length === 10 ? `${n.slice(0, 3)}-${n.slice(3)}` : `${n.slice(0, 2)}-${n.slice(2)}`;
}
