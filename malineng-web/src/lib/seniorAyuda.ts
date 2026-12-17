"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { todayISO } from "@/lib/format";

/**
 * The senior ayuda shown on Home (e.g. a grocery package), set up in Admin → Senior / PWD / Solo.
 * Stored in settings/seniorAyuda (everyone can read it). Who already received it is kept on each registry record
 * as sectorMembers/{id}.ayuda[<date>] = true, so every distribution keeps its own history.
 */
export interface SeniorAyuda {
  /** Optional: when off, nothing shows on Home. */
  show: boolean;
  /** What is given, e.g. "Grocery package". */
  item: string;
  /** YYYY-MM-DD. Also the id of this distribution. */
  date: string;
  /** HH:MM (24 h), "" when not set. */
  start: string;
  end: string;
  place: string;
  bring: string;
  /** "" = all seniors, else only "Lalaki" or "Babae". */
  sex: "" | "Lalaki" | "Babae";
  /** Empty = every purok. */
  puroks: string[];
  /** Hide from Home once the day is over. */
  autoHide: boolean;
}

export const DEFAULT_SENIOR_AYUDA: SeniorAyuda = {
  show: false,
  item: "Grocery package",
  date: "",
  start: "08:00",
  end: "12:00",
  place: "Barangay Hall",
  bring: "OSCA ID o Barangay ID",
  sex: "",
  puroks: [],
  autoHide: true,
};

export function useSeniorAyuda(): { cfg: SeniorAyuda; loading: boolean } {
  const [cfg, setCfg] = useState<SeniorAyuda>(DEFAULT_SENIOR_AYUDA);
  const [loading, setLoading] = useState(true);
  useEffect(
    () =>
      onSnapshot(
        doc(db, "settings", "seniorAyuda"),
        (snap) => {
          const d = (snap.data() ?? {}) as Partial<SeniorAyuda>;
          setCfg({ ...DEFAULT_SENIOR_AYUDA, ...d, puroks: Array.isArray(d.puroks) ? d.puroks : [] });
          setLoading(false);
        },
        () => setLoading(false),
      ),
    [],
  );
  return { cfg, loading };
}

/** Shown on Home now: switched on, has a date, and (with auto-hide) the day is not over yet. */
export function ayudaVisible(cfg: SeniorAyuda): boolean {
  return cfg.show && !!cfg.date && (!cfg.autoHide || cfg.date >= todayISO());
}

/** Whether a registry record is one of the seniors this ayuda is for. */
export function ayudaFor(cfg: SeniorAyuda, m: { sectors: string[]; sex?: string; purok?: string }): boolean {
  if (!m.sectors.includes("Senior")) return false;
  if (cfg.sex && m.sex !== cfg.sex) return false;
  if (cfg.puroks.length > 0 && !cfg.puroks.includes(m.purok ?? "")) return false;
  return true;
}

/** "Dis 20 (Sab)" */
export function ayudaDateLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("fil-PH", { month: "short", day: "numeric", weekday: "short" });
}

/** "8:00 AM" from "08:00" */
export function timeLabel(hhmm: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** Who it is for, in words. */
export function ayudaWho(cfg: SeniorAyuda): string {
  const who = cfg.sex === "Lalaki" ? "Mga lolo (lalaking senior)" : cfg.sex === "Babae" ? "Mga lola (babaeng senior)" : "Lahat ng senior (60 pataas)";
  return cfg.puroks.length ? `${who}, ${cfg.puroks.join(", ")}` : who;
}
