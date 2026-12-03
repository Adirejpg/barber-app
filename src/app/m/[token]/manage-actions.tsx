"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cancelAction } from "../../actions";

export default function ManageActions({
  token,
  canChange,
  cutoffMin,
}: {
  token: string;
  canChange: boolean;
  cutoffMin: number;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    const res = await cancelAction(token);
    setBusy(false);
    if (res.ok) router.replace(`/m/${token}`);
    else setError(res.error);
  }

  return (
    <div className="stack">
      <a className="btn btn-quiet" href={`/api/ics/${token}`}>
        הוספה ליומן
      </a>
      {canChange ? (
        <>
          <a className="btn btn-quiet" href={`/?reschedule=${token}`}>
            שינוי שעה
          </a>
          {!confirming ? (
            <button className="btn btn-danger" onClick={() => setConfirming(true)}>
              ביטול התור
            </button>
          ) : (
            <div className="empty" style={{ borderStyle: "solid" }}>
              <p>לבטל את התור? השעה תתפנה ללקוח אחר.</p>
              <div className="row">
                <button className="btn btn-danger" disabled={busy} onClick={cancel}>
                  {busy ? "רגע…" : "כן, לבטל"}
                </button>
                <button className="btn btn-quiet" disabled={busy} onClick={() => setConfirming(false)}>
                  להשאיר
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="notice">פחות מ-{cutoffMin} דקות לפני התור כבר אי אפשר לשנות כאן. צרו קשר עם הספר.</p>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
