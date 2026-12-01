"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { IdCard, LogIn, RotateCw, ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { roleLabel } from "@/lib/activity";
import { formatDate } from "@/lib/format";
import { Avatar } from "@/components/Avatar";

/**
 * The resident's own Barangay ID on Home (front: photo, name, ID number, QR; tap to flip for the details).
 * Visitors get a login card, and residents who are not verified yet get a card that sends them to /verify.
 * The full, printable ID stays on /barangay-id.
 */
export function HomeIdCard() {
  const { user, profile, loading, isVerified, isStaff } = useAuth();
  const [qr, setQr] = useState("");
  const [back, setBack] = useState(false);
  // The full selfie (sharp). The tiny faceThumb (about 96 px) looks blurred at this size on a phone screen.
  const [selfie, setSelfie] = useState("");
  // Flip in two halves (narrow, swap the face, widen). Flat 2D only: a card kept in 3D looks blurred on Android.
  const [turning, setTurning] = useState<"" | "out" | "in">("");
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const flip = () => {
    if (turning) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setBack((b) => !b);
    setTurning("out");
    timers.current.push(
      window.setTimeout(() => {
        setBack((b) => !b);
        setTurning("in");
      }, 170),
      window.setTimeout(() => setTurning(""), 340),
    );
  };

  // The QR is made on this phone only (it links to the ID check page for this account).
  useEffect(() => {
    if (!user || !isVerified) return;
    QRCode.toDataURL(`${window.location.origin}/id-check/?u=${user.uid}`, { margin: 1, width: 240, errorCorrectionLevel: "M" }).then(setQr, () => setQr(""));
  }, [user, isVerified]);

  useEffect(() => {
    if (!user || !isVerified) return;
    getDoc(doc(db, "verifications", user.uid))
      .then((d) => setSelfie((d.data()?.selfie as string) ?? ""))
      .catch(() => setSelfie(""));
  }, [user, isVerified]);

  if (loading) return <div className="hid-empty h-40" aria-hidden />;

  if (!user || !profile) {
    return (
      <div className="hid-empty">
        <p className="hid-kicker">Barangay ID</p>
        <p className="mt-1 text-[1.05rem] font-extrabold">Mag-login para makita ang Barangay ID mo</p>
        <p className="mt-1 text-[0.8rem] opacity-80">Libre ito para sa mga verified na taga-Malineng, may QR para ma-check.</p>
        <Link href="/login" className="hid-btn mt-3"><LogIn className="h-4 w-4" aria-hidden /> Mag-login</Link>
      </div>
    );
  }

  if (!isVerified) {
    return (
      <div className="hid-empty">
        <p className="hid-kicker">Barangay ID</p>
        <p className="mt-1 text-[1.05rem] font-extrabold">Wala ka pang Barangay ID</p>
        <p className="mt-1 text-[0.8rem] opacity-80">Magpa-verify ng account (selfie) para makuha ang ID mo na may QR.</p>
        <Link href="/verify" className="hid-btn mt-3"><ShieldCheck className="h-4 w-4" aria-hidden /> I-verify ang account ko</Link>
      </div>
    );
  }

  const photo = selfie || (isStaff ? profile.photoURL : undefined) || profile.faceThumb || profile.photoURL;
  const role = profile.role !== "resident" ? roleLabel(profile.role, profile.position) : "";

  return (
    <div className="hid-scene">
      <button
        type="button"
        onClick={flip}
        aria-pressed={back}
        aria-label={back ? "Ipakita ang harap ng Barangay ID" : "Ipakita ang likod ng Barangay ID"}
        className={`hid-card ${turning === "out" ? "hid-turn-out" : turning === "in" ? "hid-turn-in" : ""}`}
      >
        {/* Front */}
        {!back && (
        <span className="hid-face">
          <span className="flex items-center justify-between gap-2">
            <span className="hid-kicker truncate">Republika ng Pilipinas · Barangay Malineng</span>
            <span className="hid-chip">✓ VERIFIED</span>
          </span>
          <span className="mt-3 flex gap-3">
            <span className="hid-photo">
              <Avatar name={profile.fullName} photo={photo} size="h-full w-full" textClass="text-xl" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col justify-between text-left">
              <span>
                <span className="hid-label">Resident ID</span>
                <span className="hid-no">{profile.idNo || "Buksan para makuha"}</span>
              </span>
              <span>
                <span className="block truncate text-[1.1rem] font-extrabold uppercase leading-tight">{profile.fullName}</span>
                <span className="mt-0.5 block truncate text-[0.74rem] opacity-80">{[profile.purok, profile.birthday ? formatDate(profile.birthday) : ""].filter(Boolean).join(" · ")}</span>
                {role && <span className="hid-role">{role}</span>}
              </span>
            </span>
            {qr && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt="" className="hid-qr" />
            )}
          </span>
          <span className="mt-2.5 flex items-center justify-between text-[0.7rem] opacity-75">
            <span>Pindutin para baliktarin</span>
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
          </span>
        </span>
        )}

        {/* Back */}
        {back && (
        <span className="hid-face">
          <span className="hid-kicker">Detalye</span>
          <span className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-left">
            <Detail label="Purok" value={profile.purok} />
            <Detail label="Kaarawan" value={profile.birthday ? formatDate(profile.birthday) : ""} />
            <Detail label="Kasarian" value={profile.sex} />
            <Detail label="Civil status" value={profile.civilStatus} />
          </span>
          <span className="mt-2 block text-left text-[0.72rem] opacity-80">Ipakita ang QR sa tanod, health center o munisipyo para ma-check kung totoo ang ID.</span>
          <span className="mt-auto flex items-center justify-between text-[0.7rem] opacity-75">
            <span>Pindutin para bumalik sa harap</span>
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
          </span>
        </span>
        )}
      </button>
      <Link href="/barangay-id" className="hid-open"><IdCard className="h-4 w-4" aria-hidden /> Buksan ang buong ID (print / save)</Link>
    </div>
  );
}

function Detail({ label, value }: { label: string; value?: string }) {
  return (
    <span className="min-w-0">
      <span className="hid-label">{label}</span>
      <span className="block truncate text-[0.88rem] font-bold">{value || "—"}</span>
    </span>
  );
}
