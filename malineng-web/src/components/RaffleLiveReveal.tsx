"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Trophy, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { roundsOf, useMyEntry, useRaffle, type PublicRound } from "@/lib/raffle";
import { tsToMillis } from "@/lib/format";

/**
 * Live draw on every phone. When a round is drawn, everyone who has the app open sees the same reveal:
 * a red LIVE badge, the entry code "rolling" for about 2 seconds, then the winner(s).
 * - Only rounds drawn in the last few minutes are shown (an old result never pops up), once per device.
 * - Not on the admin pages: the person drawing already sees the draw there.
 * - Reduce Motion: no rolling, the winners show at once.
 * The draw itself is unchanged: the rolling is only a show of the result that was already saved.
 */

const FRESH_MS = 3 * 60_000;
const ROLL_MS = 2400;
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const seenKey = (r: PublicRound) => `malineng-raffle-live-${r.round}-${tsToMillis(r.drawnAt)}`;
function wasSeen(r: PublicRound): boolean {
  try {
    return localStorage.getItem(seenKey(r)) === "1";
  } catch {
    return false;
  }
}
function markSeen(r: PublicRound): void {
  try {
    localStorage.setItem(seenKey(r), "1");
  } catch {
    /* storage blocked: it may show again */
  }
}
const randomChar = () => CHARS[Math.floor(Math.random() * CHARS.length)];

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** The winner's code settles one character at a time, left to right. */
function useRolling(target: string, active: boolean): { text: string; done: boolean } {
  const [text, setText] = useState(active ? "" : target);
  const [done, setDone] = useState(!active);
  useEffect(() => {
    if (!active) {
      setText(target);
      setDone(true);
      return;
    }
    setDone(false);
    const start = Date.now();
    const prefix = target.startsWith("MG-") ? "MG-" : "";
    const body = target.slice(prefix.length);
    const timer = window.setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / ROLL_MS);
      const fixed = Math.floor(t * body.length);
      setText(prefix + body.slice(0, fixed) + Array.from({ length: body.length - fixed }, randomChar).join(""));
      if (t >= 1) {
        window.clearInterval(timer);
        setText(target);
        setDone(true);
      }
    }, 70);
    return () => window.clearInterval(timer);
  }, [target, active]);
  return { text, done };
}

function Reveal({ r, totalRounds, myCode, onClose }: { r: PublicRound; totalRounds: number; myCode?: string; onClose: () => void }) {
  const [animate] = useState(() => !reducedMotion());
  const first = r.winners[0];
  const { text, done } = useRolling(first?.code ?? "", animate);
  const major = r.type === "maj";
  const mine = !!myCode && r.winners.some((w) => w.code === myCode);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label={`Live na bunutan: ${major ? "MAJOR PRIZE" : r.name}`} className="fixed inset-0 z-[200] flex flex-col overflow-y-auto text-white" style={{ background: "radial-gradient(circle at 50% 25%, #123f7a, #0b2b57 70%)" }}>
      <div className="flex h-1.5 shrink-0" aria-hidden>
        <div className="flex-1 bg-[#0038a8]" />
        <div className="flex-1 bg-[#ce1126]" />
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-6 pt-4">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 rounded-full bg-red-700 px-3 py-1 text-xs font-extrabold tracking-wider">
            <span className="h-2 w-2 rounded-full bg-white motion-safe:animate-pulse" aria-hidden /> LIVE NA BUNUTAN
          </span>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Isara" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 active:bg-white/25">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="mt-6 text-center">
          <p className="text-sm opacity-80">Round {r.round}{totalRounds ? ` ng ${totalRounds}` : ""}</p>
          <p className="mt-1 text-sm font-extrabold tracking-[0.2em] text-gold">{major ? "MAJOR PRIZE" : r.name.toUpperCase()}</p>
          <p className="mt-1 text-3xl font-black">{r.winners.length === 1 ? first?.prize : `${r.winners.length} na mananalo`}</p>
          <p className="mt-1 text-sm opacity-80">{r.total} ang kasali · {r.manual ? "binunot nang mano-mano" : "random na pinili ng app"}</p>
        </div>

        <div className="mt-6 rounded-3xl p-1" style={{ background: "linear-gradient(#e3c25a, #d4af37)" }}>
          <div className="flex min-h-[11rem] flex-col items-center justify-center gap-1 rounded-[1.35rem] px-4 py-5 text-center" style={{ background: "#ffffff", color: "#0b2b57" }} aria-live="polite">
            {!done ? (
              <>
                <p className="text-xs font-extrabold tracking-[0.18em]" style={{ color: "#4b5563" }}>BINUBUNOT…</p>
                <p className="font-mono text-3xl font-black tabular-nums">{text}</p>
              </>
            ) : (
              <div className="motion-safe:animate-reveal-pop">
                <p className="text-xs font-extrabold tracking-[0.18em]" style={{ color: "#047857" }}>{r.winners.length > 1 ? "MGA NANALO" : "NANALO"}</p>
                <ul className="mt-1 space-y-2">
                  {r.winners.map((w, i) => (
                    <li key={i} className={w.code === myCode ? "rounded-2xl px-2 py-1 ring-2 ring-brand" : ""} style={w.code === myCode ? { background: "#f7ebc3" } : undefined}>
                      <p className={`${r.winners.length > 1 ? "text-2xl" : "text-4xl"} font-black`}>{w.label}{w.code === myCode ? " (ikaw!)" : ""}</p>
                      <p className="text-sm" style={{ color: "#374151" }}>{w.purok || "Malineng"} · {w.code}{r.winners.length > 1 ? ` · ${w.prize}` : ""}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        {done && mine && (
          <p className="mt-4 rounded-2xl p-3 text-center text-sm font-bold" style={{ background: "#f7ebc3", color: "#3B2E05" }}>
            <Trophy className="mr-1 inline h-4 w-4" aria-hidden /> Panalo ka! Makikita mo ang QR mo sa Raffle. Dalhin ito at ang valid ID sa Barangay Hall.
          </p>
        )}

        <div className="mt-auto grid gap-2 pt-6">
          {done && mine ? (
            <Link href="/raffle" onClick={onClose} className="flex min-h-[3rem] items-center justify-center rounded-2xl font-extrabold" style={{ background: "linear-gradient(#e3c25a, #d4af37)", color: "#0b2b57" }}>Tingnan ang QR ko</Link>
          ) : null}
          <button type="button" onClick={onClose} className="min-h-[3rem] rounded-2xl bg-white/15 font-bold active:bg-white/25">
            {done ? "Sige" : "Isara"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Mounted once in the app shell. */
export function RaffleLiveReveal() {
  const { user } = useAuth();
  const pathname = usePathname() ?? "";
  const { config, rounds, loaded } = useRaffle();
  const entry = useMyEntry(user?.uid);
  const [queue, setQueue] = useState<PublicRound[]>([]);
  const known = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!loaded || !config?.enabled) return;
    const fresh = (r: PublicRound) => Date.now() - tsToMillis(r.drawnAt) < FRESH_MS && !wasSeen(r);
    if (known.current === null) {
      // First look: only a round drawn a moment ago (the person opened the app during the draw).
      known.current = new Set(rounds.map((r) => r.id));
      const latest = rounds[rounds.length - 1];
      if (latest && fresh(latest)) setQueue([latest]);
      return;
    }
    const added = rounds.filter((r) => !known.current!.has(r.id));
    added.forEach((r) => known.current!.add(r.id));
    const show = added.filter(fresh);
    if (show.length) setQueue((q) => [...q, ...show]);
  }, [rounds, loaded, config?.enabled]);

  const current = queue[0];
  if (!current || pathname.startsWith("/admin")) return null;
  const close = () => {
    markSeen(current);
    setQueue((q) => q.slice(1));
  };
  return <Reveal key={current.id} r={current} totalRounds={roundsOf(config).length} myCode={entry?.code} onClose={close} />;
}
