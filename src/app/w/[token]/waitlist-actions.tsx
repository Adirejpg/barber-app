"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { claimAction, leaveWaitlistAction } from "../../actions";

export default function WaitlistActions({
  token,
  offer,
}: {
  token: string;
  offer: { start: string; staffId: number } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function claim() {
    if (!offer) return;
    setBusy(true);
    setError(null);
    const res = await claimAction(token, offer.start, offer.staffId);
    if (res.ok) {
      router.push(`/m/${res.data.token}?new=1`);
      return;
    }
    setBusy(false);
    setError(res.error);
  }

  async function leave() {
    setBusy(true);
    const res = await leaveWaitlistAction(token);
    setBusy(false);
    if (res.ok) router.replace(`/w/${token}`);
    else setError(res.error);
  }

  return (
    <div className="stack">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {offer && !error && (
        <button className="btn pop" disabled={busy} onClick={claim}>
          {busy ? "רגע…" : "אני לוקח/ת את התור"}
        </button>
      )}
      <button className="btn btn-quiet" disabled={busy} onClick={leave}>
        הסירו אותי מרשימת ההמתנה
      </button>
    </div>
  );
}
