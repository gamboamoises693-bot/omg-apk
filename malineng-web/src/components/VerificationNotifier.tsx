"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BadgeCheck, RotateCw } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { notifyNew } from "@/lib/notifyPrefs";
import { tsToMillis } from "@/lib/format";
import { Modal } from "@/components/ui";

/** Results older than this are not announced (people verified long ago get no popup). */
const RECENT_MS = 14 * 24 * 3600e3;

const seenKey = (uid: string, status: string, at: number) => `malineng-verify-seen-${uid}-${status}-${at}`;
const wasSeen = (key: string): boolean => {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};

/**
 * Mounted once in the app shell. Tells a resident the result of their verification:
 * - a phone notification when it is verified or rejected while the app is open, and
 * - a popup the next time they open the app (once per result).
 */
export function VerificationNotifier() {
  const { user, verification, isStaff } = useAuth();
  const last = useRef<string | null>(null);
  const [, setTick] = useState(0);

  const status = verification?.status ?? "";
  const at = tsToMillis(verification?.reviewedAt);

  // Phone notification for a change seen while the app is open (not for the state found at startup).
  useEffect(() => {
    if (!user || isStaff) return;
    const now = `${status}:${at}`;
    if (last.current === null) {
      last.current = now;
      return;
    }
    if (last.current === now) return;
    last.current = now;
    if (status === "verified") notifyNew("verify", "✅ Verified na ang account mo", "Makikita mo na ang Barangay ID mo sa Home.", `verify:${user.uid}:${at}`, "/");
    if (status === "rejected") notifyNew("verify", "Kailangang ulitin ang selfie", verification?.reason || "Buksan ang app para makita ang dahilan.", `verify:${user.uid}:${at}`, "/verify");
  }, [user, isStaff, status, at, verification?.reason]);

  if (!user || isStaff || !verification || (status !== "verified" && status !== "rejected") || !at || Date.now() - at > RECENT_MS) return null;
  const key = seenKey(user.uid, status, at);
  if (wasSeen(key)) return null;
  const close = () => {
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* storage blocked: it may show again next time */
    }
    setTick((n) => n + 1);
  };

  const ok = status === "verified";
  return (
    <Modal open onClose={close} title={ok ? "Verified ka na!" : "Kailangang ulitin ang selfie"}>
      <div className="space-y-3 text-center">
        {ok ? <BadgeCheck className="mx-auto h-10 w-10 text-brand" aria-hidden /> : <RotateCw className="mx-auto h-10 w-10 text-red-700" aria-hidden />}
        {ok ? (
          <p className="text-sm text-gray-700">Verified na ang account mo ng Barangay Malineng. Makikita mo na ang <b>Barangay ID</b> mo na may QR sa Home.</p>
        ) : (
          <p className="text-sm text-gray-700">
            Hindi natanggap ang selfie mo.{verification.reason ? <> Dahilan: <b>{verification.reason}</b>.</> : null} Pindutin ang Ulitin para magpadala ulit.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Link href={ok ? "/barangay-id" : "/verify"} onClick={close} className="rounded-xl border border-gray-200 py-2.5 text-sm font-bold text-brand">{ok ? "Tingnan ang ID" : "Ulitin"}</Link>
          <button onClick={close} className="rounded-xl bg-brand py-2.5 text-sm font-bold text-white active:bg-brand-dark">Sige</button>
        </div>
      </div>
    </Modal>
  );
}
