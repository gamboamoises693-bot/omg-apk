"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FieldPath, collection, getCountFromServer, getDocs, limit, query, where } from "firebase/firestore";
import { CheckCircle2, Gift, PackageCheck } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { ayudaDateLabel, ayudaFor, ayudaVisible, ayudaWho, timeLabel, useSeniorAyuda } from "@/lib/seniorAyuda";

/** Milliseconds from now until a local date + HH:MM. */
const at = (date: string, hhmm: string) => new Date(`${date}T${/^\d{2}:\d{2}$/.test(hhmm) ? hhmm : "00:00"}:00`).getTime();

/**
 * Home card for the senior ayuda (grocery package): what, when, where, what to bring and a countdown.
 * A senior whose account is linked to the registry also sees whether they are on the list or already got it;
 * officers see how many have received it.
 */
export function SeniorAyudaCard() {
  const { cfg } = useSeniorAyuda();
  const { user, isOfficer } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  const [mine, setMine] = useState<{ eligible: boolean; got: boolean; osca: string; purok: string } | null>(null);
  const [claimed, setClaimed] = useState<number | null>(null);
  const visible = ayudaVisible(cfg);

  useEffect(() => {
    if (!visible) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [visible]);

  // The signed-in senior's own registry record (the rules let a person read the record linked to their account).
  useEffect(() => {
    setMine(null);
    if (!visible || !user) return;
    getDocs(query(collection(db, "sectorMembers"), where("userId", "==", user.uid), limit(1)))
      .then((snap) => {
        const d = snap.docs[0]?.data() as { sectors?: string[]; sex?: string; purok?: string; idNumber?: string; ayuda?: Record<string, boolean> } | undefined;
        if (!d) return;
        setMine({ eligible: ayudaFor(cfg, { sectors: d.sectors ?? [], sex: d.sex, purok: d.purok }), got: !!d.ayuda?.[cfg.date], osca: d.idNumber ?? "", purok: d.purok ?? "" });
      })
      .catch(() => setMine(null));
  }, [visible, user, cfg]);

  // Officers: how many have received it (a count, not the list).
  useEffect(() => {
    setClaimed(null);
    if (!visible || !isOfficer) return;
    getCountFromServer(query(collection(db, "sectorMembers"), where(new FieldPath("ayuda", cfg.date), "==", true)))
      .then((s) => setClaimed(s.data().count))
      .catch(() => setClaimed(null));
  }, [visible, isOfficer, cfg.date]);

  if (!visible) return null;

  const startMs = at(cfg.date, cfg.start || "00:00");
  const endMs = cfg.end ? at(cfg.date, cfg.end) : at(cfg.date, "23:59");
  const left = Math.max(0, startMs - now);
  const phase = now < startMs ? "soon" : now <= endMs ? "now" : "done";
  const parts = [Math.floor(left / 86_400_000), Math.floor(left / 3_600_000) % 24, Math.floor(left / 60_000) % 60, Math.floor(left / 1000) % 60];
  const time = [timeLabel(cfg.start), timeLabel(cfg.end)].filter(Boolean).join(" – ");

  return (
    <section className="sa-card mt-3" aria-label={`Pamaskong Handog ng Barangay: ${cfg.item}`}>
      <div className="sa-inner">
        <div className="flex items-center justify-between gap-2">
          <span className="sa-kicker flex items-center gap-1.5"><Gift className="h-3.5 w-3.5" aria-hidden /> Pamaskong Handog ng Barangay</span>
          <span className={`sa-chip ${phase === "now" ? "sa-chip-now" : phase === "done" ? "sa-chip-done" : ""}`}>{phase === "now" ? "NGAYON NA" : phase === "done" ? "TAPOS NA" : "PAPARATING"}</span>
        </div>
        <p className="mt-1 text-[1.2rem] font-extrabold leading-tight">{cfg.item}</p>

        <dl className="sa-facts">
          <dt>Kailan</dt>
          <dd>{ayudaDateLabel(cfg.date)}{time ? `, ${time}` : ""}</dd>
          {cfg.place && (<><dt>Saan</dt><dd>{cfg.place}</dd></>)}
          {cfg.bring && (<><dt>Dalhin</dt><dd>{cfg.bring}</dd></>)}
          <dt>Para sa</dt>
          <dd>{ayudaWho(cfg)}</dd>
        </dl>

        {phase === "soon" && (
          <div className="mt-3 grid grid-cols-4 gap-1.5 text-center" aria-label="Bilang bago ang pamimigay">
            {["araw", "oras", "minuto", "segundo"].map((l, i) => (
              <div key={l} className="sa-tick">
                <span className="block font-mono text-[1.15rem] font-bold tabular-nums">{String(parts[i]).padStart(2, "0")}</span>
                <span className="block text-[0.6rem] opacity-75">{l}</span>
              </div>
            ))}
          </div>
        )}

        {mine && mine.eligible && (
          <p className="sa-mine">
            {mine.got ? <PackageCheck className="h-5 w-5 shrink-0" aria-hidden /> : <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />}
            <span>
              <b>{mine.got ? "Natanggap mo na ang Pamaskong Handog." : "Kasama ka sa listahan."}</b>
              {(mine.osca || mine.purok) && <span className="block text-[0.75rem] opacity-80">{[mine.osca ? `OSCA ${mine.osca}` : "", mine.purok].filter(Boolean).join(" · ")}</span>}
            </span>
          </p>
        )}

        {isOfficer && claimed !== null && (
          <Link href="/admin/#sektor" className="mt-3 flex items-center justify-between text-[0.78rem] font-bold underline-offset-2 hover:underline">
            <span>Nakatanggap na: {claimed}</span>
            <span className="opacity-70">Buksan ang listahan ›</span>
          </Link>
        )}
        {!mine && !isOfficer && <p className="mt-3 text-[0.75rem] opacity-80">May kilala kang senior na walang phone? Pakisabi sa kanila.</p>}
      </div>
    </section>
  );
}
