"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useWakeLock } from "@/client/hooks";
import { Button, Card } from "@/components/ui";

/** A QR code for the app's link, so people at your table can try it on their own phones. */
export default function ShareQr() {
  const [url, setUrl] = useState("");
  const [svg, setSvg] = useState("");
  const [big, setBig] = useState(false);
  useWakeLock(big);

  useEffect(() => {
    const u = window.location.origin;
    QRCode.toString(u, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1c1917", light: "#ffffff" } })
      .then((s) => {
        setUrl(u);
        setSvg(s);
      })
      .catch(() => setUrl(u));
  }, []);

  if (!url) return null;
  const host = url.replace(/^https?:\/\//, "");

  return (
    <>
      <Card className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Let others try it</p>
        <p className="text-sm text-stone-600">They scan, open it on their own phone, and use it as a visitor. Their contacts stay on their phone.</p>
        {svg ? (
          <button
            aria-label="Show the QR code full screen"
            className="mx-auto block w-48 rounded-2xl bg-white p-2 ring-1 ring-stone-200"
            onClick={() => setBig(true)}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : null}
        <p className="text-center text-sm font-semibold break-all">{host}</p>
        <Button variant="secondary" className="w-full" onClick={() => setBig(true)}>
          Show full screen for the table
        </Button>
      </Card>

      {big ? (
        <div
          role="dialog"
          aria-label="QR code"
          className="safe-top safe-bottom fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-white px-8 text-center"
          onClick={() => setBig(false)}
        >
          <div className="text-3xl font-extrabold tracking-tight">
            Who Was That<span className="text-coral-500">?</span>
          </div>
          <p className="text-lg text-stone-600">Scan to try it. Talk 15 seconds, the follow-up lands before goodbye.</p>
          <div className="w-full max-w-xs" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="text-xl font-bold break-all">{host}</p>
          <p className="text-sm text-stone-400">Tap anywhere to close</p>
        </div>
      ) : null}
    </>
  );
}
